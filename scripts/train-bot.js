// Trains the learned bot policy (src/ai/learned/model.js) by imitating the scripted bot (src/ai/bot.js).
//
//   node scripts/train-bot.js                 # the full run (about 16 minutes on 4 cores, 4 of them training)
//   node scripts/train-bot.js --quick         # a small run to check the pipeline (a couple of minutes)
//   node scripts/train-bot.js --out path.js   # write the model somewhere else
//   node scripts/train-bot.js --evaluate src/ai/learned/model.js   # only play a trained model against the scripted bot
//   options: --matches N --valid N --dagger ROUNDS --dagger-matches N --eval N --epochs N --hidden 96,96
//            --seed N (default 2, the run of the shipped model)
//            --threads N (training threads, default every core; any count gives the same model)
//
// 1. Behaviour cloning: headless bot-vs-bot matches of every round, map type and tier, with the scripted bot's size
//    goals and work rate varied at random, record every think's features and the scripted rules' intents. A quarter of
//    them run to LONG_MATCH minutes instead of the round's 25, so the net also learns the later Ages at war (a human
//    may set a longer time limit, or none).
// 2. DAgger: the trained net plays while the scripted rules keep saying what they would have done; those thinks are
//    added and the net trained on. This teaches it the states its own mistakes lead to. A curriculum: in the first half of
//    the rounds the net plays the scripted bot, in the second half itself (every side a net), in every round, the
//    training-only Age Race (src/rounds/index.js RACE: no attacks, first to AI Future wins) among them, so its own
//    games through every Age are mixed into what it learns. The labels always come from the scripted rules: this widens
//    the positions the net has seen, it does not make it play better than the scripted bot.
// 3. Thresholds are tuned and the net is checked on held-out matches, then it plays the scripted bot of its own tier.
// Everything is seeded: the same options give the same model, on any number of threads. The matches run on one worker
// per core (train-worker.js), the training on a pool of threads with the main thread (train-pool.js).
import { Worker } from 'node:worker_threads';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { FEATURE_NAMES, FEATURE_COUNT } from '../src/ai/learned/features.js';
import { train, evaluate, mergeDatasets, BINARY, SHARE_KINDS } from '../src/ai/learned/train.js';
import { createPool } from './train-pool.js';
import { storeModel } from '../src/ai/learned/mlp.js';
import { COUNTERS } from '../src/ai/bot.js';
import { makeRng } from '../src/sim/rng.js';

const args = parseArgs(process.argv.slice(2));
const QUICK = !!args.quick;
const OPTS = {
  matches: +(args.matches ?? (QUICK ? 24 : 200)), valid: +(args.valid ?? (QUICK ? 6 : 30)),
  dagger: +(args.dagger ?? (QUICK ? 2 : 4)), daggerMatches: +(args['dagger-matches'] ?? (QUICK ? 12 : 90)),
  evalMatches: +(args.eval ?? (QUICK ? 6 : 40)), epochs: +(args.epochs ?? (QUICK ? 4 : 14)),
  hidden: String(args.hidden ?? '96,96').split(',').map(Number), seed: +(args.seed ?? 2),
  threads: Math.max(1, +(args.threads ?? availableParallelism())),
  out: args.out ?? fileURLToPath(new URL('../src/ai/learned/model.js', import.meta.url)),
};
const ROUNDS = ['conquest', 'deathmatch', 'regicide', 'wonder', 'relics', 'conquest', 'regicide', 'relics', 'kingdoms', 'race'];
const TIERS = ['relaxed', 'easy', 'easy', 'medium', 'medium', 'medium', 'hard', 'hard', 'hard'];
const LONG_MATCH = 60, LONG_SHARE = 0.25; // minutes; share of the training matches that long
const log = (...items) => console.log(new Date().toISOString().slice(11, 19), ...items);

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    if (!list[i].startsWith('--')) continue;
    const key = list[i].slice(2), value = list[i + 1];
    if (value === undefined || value.startsWith('--')) out[key] = true;
    else { out[key] = value; i++; }
  }
  return out;
}

// Match specs, drawn from a seeded stream: `count` matches with seeds from `seedBase`. kind: 'teacher' (scripted bots
// play and are recorded), 'dagger' (the net plays one side against the scripted bot, or with selfPlay every side, and is
// labelled) or 'eval' (net vs scripted bot).
function makeJobs(kind, count, seedBase, selfPlay = false) {
  const rng = makeRng(OPTS.seed * 1000003 + seedBase), pick = list => list[rng.int(list.length)], jobs = [];
  for (let i = 0; i < count; i++) {
    const round = kind === 'eval' ? ROUNDS[i % 5] : pick(ROUNDS), players = round === 'kingdoms' ? 4 : 2;
    const tier = pick(TIERS);
    const tiers = Array.from({ length: players }, () => kind === 'eval' ? tier : pick(TIERS));
    const varied = kind !== 'eval' && rng.next() < 0.6;
    const goals = tiers.map(() => varied ? 0.6 + 1.3 * rng.next() : 1);
    const workRate = kind !== 'eval' && rng.next() < 0.5 ? tiers.map(() => 0.4 + 1.2 * rng.next()) : null;
    const both = kind === 'dagger' && selfPlay;
    const learned = tiers.map((_, pid) => kind === 'teacher' ? false
      : kind === 'eval' ? pid === i % 2 : both || pid === i % players);
    // The Age Race keeps its own long cap (it ends at AI Future).
    const timeLimit = kind !== 'eval' && round !== 'race' && rng.next() < LONG_SHARE ? LONG_MATCH : undefined;
    jobs.push({
      id: `${kind}-${i}`, round, seed: seedBase + i, mapType: i % 2 ? 'islands' : 'rivers', tiers, goals, workRate,
      timeLimit, learned, record: kind !== 'eval', recordTeacher: kind === 'teacher', keep: 0.3, teacherShare: 0,
    });
  }
  return jobs;
}

// Runs the jobs on a pool of worker threads; resolves with the results in job order.
function runJobs(jobs, model = null) {
  const size = Math.max(1, Math.min(availableParallelism(), jobs.length));
  const modelKey = model ? Math.random() : null, results = new Array(jobs.length);
  let next = 0, done = 0;
  return new Promise((resolve, reject) => {
    if (!jobs.length) { resolve([]); return; }
    const workers = Array.from({ length: size }, () => new Worker(new URL('./train-worker.js', import.meta.url)));
    const feed = worker => {
      if (next >= jobs.length) return;
      const index = next++;
      worker.postMessage({ ...jobs[index], index, model, modelKey });
    };
    for (const worker of workers) {
      worker.on('message', result => {
        if (result.error) { reject(new Error(`${result.id}: ${result.error}`)); workers.forEach(w => w.terminate()); return; }
        results[jobs.findIndex(j => j.id === result.id)] = result;
        if (++done % Math.max(1, Math.ceil(jobs.length / 10)) === 0 || done === jobs.length) log(`  ${done}/${jobs.length} matches`);
        if (done === jobs.length) { workers.forEach(w => w.terminate()); resolve(results); }
        else feed(worker);
      });
      worker.on('error', reject);
      feed(worker);
    }
  });
}

const asDataset = results => mergeDatasets(results.map(r => ({ n: r.n, X: r.X, B: r.B, C: r.C, S: r.S, W: r.W })));

function headReport(report) {
  const rows = Object.entries(report.heads).map(([name, h]) =>
    `${name.padEnd(18)} acc ${(100 * h.accuracy).toFixed(1).padStart(5)}%  prec ${(100 * h.precision).toFixed(1).padStart(5)}%`
    + `  recall ${(100 * h.recall).toFixed(1).padStart(5)}%  positives ${h.positives}`);
  rows.push(`counter-pick       acc ${(100 * report.counter).toFixed(1)}%`, `villager split     mean abs error ${report.shares.toFixed(4)}`);
  return rows.join('\n');
}

// Net vs scripted bot of the same tier: wins, clean endings, the ages both reach.
function matchReport(results) {
  let wins = 0, decided = 0, clean = 0, ageGap = 0;
  const ages = ['stone', 'tool', 'bronze', 'iron', 'medieval', 'sail', 'industrial', 'modern', 'future'];
  for (const r of results) {
    const side = Math.max(0, r.learned ?? 0), other = side === 0 ? 1 : 0, m = r.match;
    if (m.ended && !m.errors.length && m.ticks <= m.cap + 50 && m.maxRejects <= 20) clean++;
    if (m.winner !== null) { decided++; if (m.winner === side) wins++; }
    ageGap += ages.indexOf(m.final[side]?.age) - ages.indexOf(m.final[other]?.age);
  }
  return { matches: results.length, clean, netWins: wins, decided, meanAgeLead: ageGap / (results.length || 1) };
}

async function main() {
  log('options', JSON.stringify({ ...OPTS, out: undefined }), `features ${FEATURE_COUNT}`);
  log(`behaviour cloning: ${OPTS.matches} + ${OPTS.valid} scripted matches`);
  const teacherTrain = asDataset(await runJobs(makeJobs('teacher', OPTS.matches, 10000)));
  const teacherValid = asDataset(await runJobs(makeJobs('teacher', OPTS.valid, 90000)));
  log(`rows: train ${teacherTrain.n}, held out ${teacherValid.n}`);
  // The training threads wait on Atomics (no CPU) while the matches run.
  const pool = OPTS.threads > 1 ? await createPool(OPTS.threads - 1) : null;
  const trainOpts = { hidden: OPTS.hidden, seed: OPTS.seed, batch: 256, pool, log: s => log(`  epoch ${s.epoch} loss ${s.loss.toFixed(4)}`
    + (s.valid ? ` held-out ${(100 * s.valid).toFixed(2)}%` : '')) };
  let net = train(teacherTrain, { ...trainOpts, epochs: OPTS.epochs, lr: 2e-3, valid: teacherValid });
  write(net, { stage: 'behaviour cloning' });
  let all = teacherTrain, daggerValid = null;
  for (let round = 1; round <= OPTS.dagger; round++) {
    const selfPlay = round > Math.ceil(OPTS.dagger / 2);
    log(`DAgger round ${round}: ${OPTS.daggerMatches} matches, the net against ${selfPlay ? 'itself' : 'the scripted bot'}`);
    const stored = storeModel(net, { features: FEATURE_NAMES });
    const jobs = makeJobs('dagger', OPTS.daggerMatches, 20000 + round * 1000, selfPlay);
    const results = await runJobs(jobs, stored);
    const held = results.filter((_, i) => i % 7 === 6), used = results.filter((_, i) => i % 7 !== 6);
    daggerValid = daggerValid ? mergeDatasets([daggerValid, asDataset(held)]) : asDataset(held);
    all = mergeDatasets([all, asDataset(used)]);
    log(`  rows now ${all.n} (+${used.reduce((s, r) => s + r.n, 0)}), net-visited held out ${daggerValid.n}`);
    log('  those matches:', JSON.stringify(matchReport(results.map((r, i) => ({ ...r, learned: jobs[i].learned.indexOf(true) })))));
    const valid = mergeDatasets([teacherValid, daggerValid]);
    net = train(all, { ...trainOpts, net, epochs: Math.max(2, Math.ceil(OPTS.epochs / 2)), lr: 1e-3, seed: OPTS.seed + round, valid });
    write(net, { stage: `DAgger round ${round}` });
  }
  await pool?.close();
  const scriptedReport = evaluate(net, teacherValid), visitedReport = daggerValid ? evaluate(net, daggerValid) : null;
  log(`held-out scripted matches (${scriptedReport.rows} thinks):\n${headReport(scriptedReport)}`);
  if (visitedReport) log(`held-out thinks the net played (${visitedReport.rows}):\n${headReport(visitedReport)}`);

  log(`evaluation: ${OPTS.evalMatches} matches, net vs the scripted bot of the same tier`);
  const evalJobs = makeJobs('eval', OPTS.evalMatches, 50000);
  const evalResults = await runJobs(evalJobs, storeModel(net, { features: FEATURE_NAMES }));
  const evalReport = matchReport(evalResults.map((r, i) => ({ ...r, learned: evalJobs[i].learned.indexOf(true) })));
  log('  ', JSON.stringify(evalReport));
  for (const [i, r] of evalResults.entries()) {
    const m = r.match;
    if (!m.ended || m.errors.length || m.maxRejects > 20) log('   unclean:', evalJobs[i].id, evalJobs[i].round, JSON.stringify(m));
  }

  const summary = {
    trainedOn: { thinks: all.n, scriptedMatches: OPTS.matches, daggerRounds: OPTS.dagger, daggerMatches: OPTS.daggerMatches },
    heldOutAgreement: +scriptedReport.overall.toFixed(4), netPlayedAgreement: visitedReport ? +visitedReport.overall.toFixed(4) : null,
    vsScripted: evalReport,
  };
  write(net, summary);
  log(`wrote ${OPTS.out}`);
}

// Writes the model file (also after each stage, so a crash later on keeps the work done).
function write(net, summary) {
  const stored = storeModel(net, {
    version: 1, features: FEATURE_NAMES, heads: { binary: BINARY, counter: COUNTERS, shares: SHARE_KINDS }, summary,
  });
  writeFileSync(OPTS.out, '// Generated by scripts/train-bot.js from the scripted bot\'s play; do not edit by hand.\n'
    + `// ${JSON.stringify(summary)}\n`
    + `export const MODEL = ${JSON.stringify(stored, null, 1)};\n`);
}

// --evaluate path/to/model.js: only the last step, for a model already trained.
async function evaluateOnly(path) {
  const { MODEL } = await import(new URL(path, `file://${process.cwd()}/`).href);
  log(`evaluation of ${path}: ${OPTS.evalMatches} matches, net vs the scripted bot of the same tier`);
  const jobs = makeJobs('eval', OPTS.evalMatches, 50000), results = await runJobs(jobs, MODEL);
  log('  ', JSON.stringify(matchReport(results.map((r, i) => ({ ...r, learned: jobs[i].learned.indexOf(true) })))));
}

(args.evaluate ? evaluateOnly(args.evaluate) : main()).catch(error => { console.error(error); process.exit(1); });
