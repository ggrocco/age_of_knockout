import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { roundById } from '../src/rounds/index.js';
import { createBot, matchOptions } from '../src/ai/bot.js';
import { createOpponent } from '../src/ai/learned/opponent.js';
import { watchSides, sideName, watchSidesHtml, watchResult, lineupText } from '../src/ui/watch.js';

// The ?watch=1 line-up main.js builds: the scripted bot on Blue, the learned opponent (paced against Blue) on Red.
const watchedMatch = (tier = 'hard') => {
  const game = createGame({ seed: 3, rules: roundById('conquest'), ...matchOptions(['hard', tier]) });
  const bots = [Object.assign(createBot(game, 0, 'hard'), { pid: 0 }), Object.assign(createOpponent(game, 1, tier, { rival: 0 }), { pid: 1 })];
  return { game, sides: watchSides(bots) };
};

test('watch sides name who plays each side and the paced strength', () => {
  const { game, sides } = watchedMatch('medium');
  assert.deepEqual(sides.map(side => [side.pid, side.learned, side.tier, !!side.pacer]), [[0, false, 'hard', false], [1, true, 'medium', true]]);
  assert.equal(sideName(sides[0]), 'Scripted bot Hard');
  assert.equal(sideName(sides[1], true), 'Net Medium');
  const html = watchSidesHtml(game, sides);
  assert.match(html, /<b>Blue<\/b><span>Scripted bot Hard<\/span><small>Stone Age · \d+\/\d+<\/small>/);
  assert.match(html, /<b>Red<\/b><span>Neural net Medium<\/span><small>Stone Age · \d+\/\d+ · 100% of Blue<\/small>/);
  assert.match(watchSidesHtml(game, sides, true), /<span>Net Medium<\/span><small>Stone · \d+\/\d+ · 100%<\/small>/);
  assert.equal(lineupText(sides), 'Scripted bot Hard vs Neural net Medium');
  assert.equal(lineupText([sides[0], sides[1], { ...sides[1], pid: 2 }, { ...sides[1], pid: 3 }], true), 'Script Hard vs 3 Net Medium');
  // Four sides on the phone (Kingdom Conquest): team and Age only.
  const kingdoms = createGame({ seed: 3, rules: roundById('kingdoms'), ...matchOptions(['hard', 'medium', 'medium', 'medium']) });
  const four = [0, 1, 2, 3].map(pid => ({ ...sides[pid ? 1 : 0], pid }));
  assert.equal((watchSidesHtml(kingdoms, four, true).match(/<b>\w+<\/b><small>Stone<\/small>/g) || []).length, 4);
  assert.doesNotMatch(watchSidesHtml(kingdoms, four, true), /<\/b><span>|· \d+%/);
  game.players[1].defeated = true;
  assert.match(watchSidesHtml(game, sides), /class="watch-side fallen"[^>]*>.*<small>Fallen<\/small>/);
});

test('the watched result is told from neither side', () => {
  const { sides } = watchedMatch();
  assert.deepEqual(watchResult({ winner: 1, reason: 'regicide' }, sides),
    { title: 'Red wins', reason: 'Red slew the Blue King.', lineup: 'Blue: Scripted bot Hard &middot; Red: Neural net Hard' });
  assert.equal(watchResult({ winner: 0, reason: 'resigned' }, sides).reason, 'Red resigned.');
  assert.equal(watchResult({ winner: 0, reason: 'time cap' }, sides, () => 'Time ran out; decided on score.').reason,
    'Time ran out; decided on score.');
  assert.equal(watchResult({ winner: null, reason: 'mutual destruction' }, sides).title, 'Draw');
});
