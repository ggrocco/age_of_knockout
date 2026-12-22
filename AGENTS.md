# AGENTS.md

Guidance for coding agents (Claude Code, Codex, Cursor, etc.) working in this repository. `CLAUDE.md` imports this
file and adds only Claude-specific tooling notes; put shared guidance here so the two cannot drift.

## Commands

No build step or bundler. Plain ES modules, linted with ESLint (`eslint.config.js`); three.js is resolved by the
import map in `index.html` straight from `node_modules`.

```
npm install
npm start                                   # node serve.js, then open http://localhost:8000/
npm test                                    # node --test test/*.test.js
npm run lint                                # eslint . (CI fails on any error)
node --test test/econ.test.js               # single test file
node --test --test-name-pattern="<name>" test/*.test.js   # single test
node test/bot-sim.js 12                     # bot-vs-bot termination check (12 seeds x 5 rounds)
node test/bot-sim.js 12 medium,medium islands   # the same on island maps (transports and ferries)
node test/bot-sim.js 4 medium,hard rivers learned   # the same with the learned opponent on both sides
node test/kingdom-sim.js 12                 # four bots, both map types (optional third arg: rivers or islands)
node test/era-reach.js 12 deathmatch        # measurement, not a test: how far bots climb the eras
node test/era-reach.js 4 conquest 60 islands   # the same in 60-minute matches (how far they climb at war)
node scripts/train-bot.js                   # retrain src/ai/learned/model.js from the scripted bot (~16 min on 4 cores, ~4 of it training)
node scripts/train-bot.js --threads 2       # the same model on fewer training threads (default: every core)
node scripts/train-bot.js --quick --out /tmp/m.js   # a two-minute run that checks the training pipeline
node scripts/pace-check.js 3                # measurement: how well each tier holds its band vs stand-in players
node scripts/wave-check.js 60               # measurement: the net's wave launches and pull-backs vs the scripted rules
node test/tools/phone-shots.js              # iPhone screenshots into phone-shots/ (needs npm start; see below)
bash scripts/build-site.sh _site            # assemble the GitHub Pages site (what pages.yml deploys) into _site/
node test/tools/browser-smoke.js _site chromium   # browser smoke test of that site (CI: chromium,firefox,webkit)
docker compose up -d --build                # nginx image, served on :8080
docker build --target test -t aoe-knockout-test . && docker run --rm aoe-knockout-test   # tests in Docker
```

`node test/tools/fingerprint.js > before.json` hashes the whole sim state through 21 bot-vs-bot matches and every
model in its animation poses (`sim` or `models` runs one half). Run it before and after a refactor and diff the two:
any difference is a behaviour change.

`node test/tools/hash-buildings.js > test/fixtures/kept-buildings.json` regenerates the fixture that pins the
"kept" building looks byte for byte. Only regenerate it when you mean to change one of those looks; a failing
`arch.test.js` hash is otherwise a regression.

## URL parameters

| Param | Effect |
| --- | --- |
| Audio (saved preference) | Independent Music and Effects switches in Customize matches and the in-game settings. Both default on. |
| `?challenge=river-regicide` | Featured Regicide challenge with a fixed Rivers seed, Easy opponent and 25-minute deadline. Complete it by defeating the enemy king while yours survives. |
| `?mode=kingdoms` | Standalone four-team Kingdom Conquest; `opp` sets all three opponents |
| `?round=1..5` | Skip the menus, start that round as a quick match |
| `&opp=relaxed\|easy\|medium\|hard` | Opponent bot for `?round=` (default `medium`); easy, medium and hard keep 75-85%, 90-105% and 105-130% of your strength |
| `&seed=N` | Replay a map; omitted = random map and start position |
| `?map=rivers\|islands` | Map type for quick matches and tournaments (else the saved menu pick, else Rivers) |
| `&speed=N` | Game speed multiplier |
| `&autoplay=1` | A bot plays your side; `&bot=easy\|medium\|hard` sets it (default `hard`) |
| `&watch=1` | Spectate a bots-only match (implies `autoplay`): fog off, every unit shown, no orders, top bar names who plays each side and its tier (`src/ui/watch.js`); the learned opponent plays Red at `opp` |
| `?autotour=1` | Whole tournament on autopilot, clicking through every screen |
| `?level=relaxed\|normal\|hard` | Tournament difficulty (else the saved menu pick, else Normal) |
| `?timeLimit=0..120` | Override the saved time limit in whole minutes; 0 = unlimited, default 25 |
| `?noTimeLimit=1\|0` | Legacy override: 1 = unlimited, 0 = 25 minutes; `timeLimit` takes precedence |
| `?touch=1` | Force the phone/touch layout |
| `?stats=off\|on` | Exclude/include this browser in optional GA4 stats; saved across visits, separate from player consent, with local/automated/bot-only runs always excluded |
| `&fps=N` | Frame cap, overriding the saved Battery saver setting (default 60, or 30 with Battery saver on; `src/frame-rate.js`; redraws at 10 FPS while paused/results, immediate camera/selection updates) |
| `&quality=balanced\|high\|ultra` | Override the saved graphics preset |
| `buildings.html?team=1&scale=true` | Design page: red team, true scale |
| `buildings.html?view=units` | Unit evolution gallery: every unit across the eras, with close-up action previews; team and scale controls also apply |
| `ages.html?team=1` | Age Ladder page, red team models |

`window.__app` exposes the live app; `window.__app.match.game` is the running sim.

Villagers deselect only after successful gathering orders (food, wood, gold or stone, including Farms and Mines)
on desktop and touch. Moving (including minimap orders), building/wall placement and all other tasks keep villagers
selected. Failed orders and villagers skipped by a partial group order preserve selection; desktop Shift-placement
keeps placement active for further foundations.
Other unit types stay selected. `issueOrder` inside `src/ui/input.js` applies this input-only selection rule.

Touch group selection: a one-finger drag pans, but a finger held still for `HOLD_MS` (300 ms, measured by the touch
events' own `timeStamp`, so a slow frame cannot turn a quick pan into a box) before it moves draws a selection box; a
ring shows under the held finger. The box button arms a single box and then turns itself off. A touch box that catches
none of the player's things keeps the current selection.

Training queues: the `cancel` command takes one entry out of an own building's queue (index, default the last; with
`unit`, refused if the entry there is another unit) for a full refund and its population place. The info panel draws
the queue with `queueHtml` (`src/ui/tips.js`): newest first in the markup, laid out oldest first by CSS, with
`data-cancel` counted from the end, so an entry keeps its node when the unit in training comes out and a tap never
lands on its neighbour. Right-click (Shift: five) on a unit's tile cancels the last of that unit (desktop only).

Sheep, deer and berries use the same gather control. Villagers follow roaming animals until harvesting starts.
A finished Farm's Auto-reseed tile toggles a player-wide setting.
A finished Market's Buy Food tile exchanges 130 gold for 100 food. The bot uses the same commands.

New units prefer separate spawn tiles. For gathering, drop-off, construction and repair, `approachWork` in
`src/sim/orders.js` uses friendly destinations and worker paths to spread workers out. These preferences never
block a path. A crowded job with only one accessible tile still works.

Building deletion (Delete tile and Delete/Backspace shortcuts) always opens an explicit Cancel/Delete dialog on
desktop and touch. The match pauses while it is open and restores its previous pause state on close. The shared
`requestBuildingDeletion` in `src/ui/input.js` rechecks the match and target before issuing the delete command.

## Architecture

A 32-player knockout bracket of 1v1 AoE1-style RTS matches vs AI: five rounds (Standard Game, Death Match,
Regicide, Wonder Race, Capture the Relics), nine eras (Stone to AI Future), on a 112-tile map.

- `src/sim`: the game itself, **deterministic, no DOM, seeded RNG, 20 ticks/s**. `createGame` (`game.js`) owns all
  state (entities/units/buildings/resources/relics Maps, occupancy grid). The player and the bot both act only through
  `commands.js` `execute`; per-unit behaviour is in `orders.js`. Also `map.js` (180-degree symmetric map, ring starts,
  the river with its shallows, estuaries and home bays, fish), `path.js` (A*, on land or, for ships, on water), `formation.js` (where each unit of a group move stands: fighters in front, one tile each), `vision.js` (fog), `defence.js` (tower shooting, walls, breaching, re-scaling on age-up),
  `ore.js` (ore patch state and `patchAt`, Mine draws on a patch's shared reserve, exhaustion and patch respawn, loose
  gold/stone pile respawn, all from the seeded `game.oreRng`), `animals.js` (mirrored walks, tile occupancy and
  carcass decay), `fish.js` (a fished-out shoal returns on its own tile
  after two minutes). Keep it DOM-free and deterministic so the headless
  runner and tests work.
  - Tiles: 0 land, 1 deep water, 2 gold vein, 3 quarry, 4 shallows. Soldiers walk everything but deep water; ships
    (units with `naval`) sail deep water and shallows only (`passable` in `util.js`). Only plain land takes buildings,
    except the Mine (ore) and the Dock (deep water against the shore). `orders.js` `canHit` says whether a unit can ever
    get a target of the other layer in range (from `game.toWater` / `game.toLand`, fixed per map); `aggro`, `doAttack`
    and the bot use it, so no soldier path-searches the whole map for a ship it can never reach. Ships don't count
    towards staying in the game (`isEliminated`), a Dock does.
  - `map.tiles` is no longer fixed after generation: ore patches (tiles 2 gold vein, 3 quarry) appear and revert to
    land (0) during play. Whatever changes `map.tiles` must bump `game.terrainVersion`; the terrain (`render/terrain.js`)
    and the minimap (`render/minimap.js`) compare it with the version they last drew and repaint when it moves on.
- `src/rounds/index.js`: per-round rules. `check(game)` returns null or `{winner, reason}`; rounds have a tick cap
  plus a score tiebreak (`scoreOf`). The menu's time-limit slider sets human matches to 0–120 minutes (default 25),
  with 0 setting `capTicks: Infinity`; off-screen bracket matches keep finite mode/difficulty caps so resolution
  always terminates. `src/time-limit.js` reads the saved/URL preference and preserves the former checkbox choice.
  Kingdom Conquest (`KINGDOMS`) is registered separately from the five-entry `ROUNDS` tournament array. It requests
  four players; `src/sim/kingdoms.js` owns inheritance, sheltering and territory. `RACE` (Age Race: `peaceful`, no
  bot waves, the first to AI Future wins) is a training-only round, in neither the tournament nor the menus. Its result may have `winner: null`
  for a draw. `createGame` and `generateMap` still default to two players; the four-player map branch is in
  `src/sim/map-four.js`. `node test/kingdom-sim.js 12` exercises four bots on both maps. Captured population may
  exceed the age ceiling; do not delete captured units or treat that overflow as a sim invariant failure.
- `src/ai/bot.js`: the bot, tiers `relaxed`/`easy`/`medium`/`hard`. It is given the enemy start location. `relaxed`
  waits 30 minutes and Bronze Age before attacking and plays at half speed via `createGame({ workRate })`. Medium and
  hard (`vary` in `DIFF`) give each attack wave one of the `STRATEGIES` (assault, raid, siege, pincer), drawn from the
  bot's own seeded RNG (never the game's) and never the previous wave's plan; easy and relaxed always assault. A land
  wave first marches (`bot.march`: a rally point by home, then a staging point short of the enemy base), ends early
  when the fight turns against it (`power`), and is recalled by a big attack on home (`defendHome`); out of a wave,
  soldiers past `LEASH` tiles from home walk back unless they are on (or fighting something on) its ground (`leash`),
  so defenders never chase a raid into the enemy base; villagers flee
  enemy soldiers (`flee`/`hiding`), and soldiers leave pop room for lost villagers. Docks only go on water bodies of
  `OPEN_WATER` tiles (`bigWater`), never ponds; `test/bot-survival.test.js` covers all of this. From the Bronze Age on
  (`CLIMB_FIRST`) every tier plays `ageFirst` (easy from the start): research, the second half of the army and the ships
  only spend what leaves the next age-up affordable, so a bot at war still climbs. Over the sea a wave is the soldiers
  that set out (`bot.party`, the only ones ferried); it ends when two in three are lost, when none is across or at sea
  and no ferry has sailed for `OVERSEA_LAND`, or when those ashore stop getting kills (`OVERSEA_STALL`), and none sets
  out without a Transport Ship. A wave too big to cross in one trip lands at a beachhead out of the Towers' reach
  (`BEACH_RANGE`, `findBeach`) and gathers there (`stageAshore`) until it is all across, `STAGE_WAIT` has passed or the
  enemy comes at it, then attacks together. Waves go for enemy buildings they remember (`seenBuildings`) before sweeping the map
  blind, and soldiers can target a Dock from its shore (`landsOf`). With its Town Center lost, a new one's cost is kept
  out of all other spending (`rebuildingTc`) and gatherers are moved to what it lacks; `test/war-climb.test.js` covers
  these. With nothing in sight and nothing remembered, a wave searches (`seenAt`, `search`): each soldier goes to the
  spot on its land not seen for longest, the army fanned out, the enemy base first; over the sea, once the enemy island
  is searched out, it sails on to the island where the enemy is left (`waveDest`). Expeditions (`EXPEDITION_KINDS`):
  when the next age-up is short of gold or stone the explored home island can no longer give, a crew of 3-6 villagers
  sails to a known pile on an island nobody starts on (or an unexplored one), puts up a Storage Pit and gathers there
  (`workAbroad`), and comes home when it runs dry or enemies stronger than its escort come; up to `ESCORT` free home
  soldiers sail with it (it waits until at least `ESCORT_MIN` are free), guard it (`guardCrews`, out of the waves) and
  come home with it; home villagers are not sent
  to a kind the island has run out of. `test/expedition.test.js` covers expeditions and searching. Also
  drives `?autoplay`. It uses every building, unit, upgrade and command: wall screens in front of its towers (never
  sealing its own ground: `keepsGroundOpen`), repair, re-staffing or deleting abandoned foundations, cancelling the
  training queue of a building about to fall (`saveQueues`: under `FALLING_HP` with enemy fighters at hand), a rebuilt Town
  Center, a Dock with Fishing Ships and a fleet of the newest warship, and Transport Ship ferries (`ferryWork`: attack
  waves to an enemy across the sea, relic squads to the central island, relic carriers home). Soldiers only get orders
  for targets on their own land mass (`landMasses`). `test/ai.test.js` checks a lone bot climbs to AI Future within an
  hour; `test/naval.test.js` checks its navy and ferries.
- `src/ai/learned`: the opponent the human plays (`opponent.js` `createOpponent`, used by `src/main.js` for every bot
  but player 0; off-screen bracket matches and `?autoplay`'s player 0 stay scripted). A neural net (`mlp.js`, pure JS,
  weights in the generated `model.js`) makes the bot's macro decisions each think: the yes/no `INTENTS` and
  `BUILD_INTENTS`, the counter-pick and the villager split. `createBot(game, pid, tier, { policy })` asks
  `policy.plan(observation)` at the start of `think()` and carries the decisions out in `learnedThink` with the scripted
  bot's own placement, targeting, ferrying and defence code; with no policy, `think()` is the scripted bot unchanged.
  The net is trained by imitation (`scripts/train-bot.js`, `train.js`; on every core through `scripts/train-pool.js`:
  each batch is cut into 16-row shards whose gradients are added in shard order, so any thread count gives the same
  net bit for bit, `test/train-pool.test.js`): `teacherIntents` in `bot.js` states the
  scripted rules' decision for the think's start state (the labels), `features.js` the inputs, then DAgger rounds
  label the states the net itself plays into: a curriculum, first against the scripted bot, then net against net, in
  every round and the Age Race, a quarter of the matches an hour long. The labels always come from the scripted rules.
  The attack and retreat rules' own yes/no parts (`situation()` works out `ready`, `losing`, `stalled`, `halved` for
  both the labels and the features) are inputs too; `scripts/wave-check.js` measures those two decisions in play.
  The scripted size goals (villagers, army, wave; `goals.js`) and work rate
  are varied during training, so the same net plays a bigger or smaller empire. `pacer.js`: Easy, Medium and Hard
  opponents keep `statusOf` (stockpile plus everything built, trained, researched and aged into, at cost, from the start)
  at `BANDS` of the human's (75-85%, 90-105%, 105-130%) by setting their own `workRate` and goals every 10 s, and set
  `bot.holdFire` (no new wave) while more than 10 points above it and the human still has a Town Center. Relaxed
  keeps its fixed half speed. `test/learned-bot.test.js` checks the labels against the scripted bot's actual commands,
  the net, clean matches and the band.
- `src/tournament`: `bracket.js` (bracket, `LEVELS` = each difficulty's five-round opponent ramp) and a headless
  match runner (`sim.js`) used by tests and `test/bot-sim.js`. Browser bracket resolution uses the same runner in a
  module Worker (`worker.js`, managed by `async-sim.js`); no live match state crosses threads.
- `src/render`, `src/ui`, `src/main.js`: Three.js view, HUD, desktop + touch input, tournament flow. Reads sim state;
  never mutates it except via commands.
  - The touch header separates resources and status in portrait and uses one row in landscape. Its `--hud-height`
    (82px portrait, 52px landscape, plus safe-area padding) also anchors the objective, minimap, standings and command panel.
  - Every mesh using `MODEL_MATERIAL` is drawn through one `BatchedMesh` (`render/batch.js`). Layer-1 proxies retain
    picking and CPU pose updates; stationary resource proxies stay outside the scene hierarchy. Unchanged matrices
    are cached, and contact shadows use stable `InstancedMesh` slots. `render/cosmetics.js` animates building effects
    and drones in the beauty, shadow and AO shaders; the gallery keeps CPU animation. `terrain-bake.js` bakes the
    procedural ground texture on the GPU at startup and after ore-patch changes. Pausing freezes animation time. A new model part only needs `MODEL_MATERIAL` to be batched.
  - Building looks: `render/arch/index.js` picks a design per (building, era). `DESIGNS` has one module per era
    (`arch/stone.js` … `arch/future.js`, built with `arch/kit.js`); `KEPT` lists older looks that stay byte-identical
    (pinned by `test/fixtures/kept-buildings.json`); anything else falls back to `arch/legacy.js` coloured by the
    era palette in `render/styles.js` (`ERA_STYLE`). `buildingStyle` in `models.js` is only that palette's key.
    The nine gate buildings (Temple to Airfield) are drawn once for every era by `arch/gates.js`, whose `block()` room
    takes the era's style; `index.js` merges them into `DESIGNS`.
  - Unit looks: a unit is drawn in its owner's era once that is past its own (`unitEra` in `render/era-units.js`);
    the view rebuilds units, like buildings, when the owner ages up. `eraSpec` gives humanoids the era's helmet,
    uniform and weapon finish (a colour remap on the arm parts, via `new B(map)`); cavalry ride horses, then motorbikes
    (Modern) and hoverbikes (AI Future); the Catapult and Trebuchet become a mortar and a rocket battery from the Age of
    Sail on, and guns and the Tank take the era's finish (hovering in AI Future). Villagers use civilian workwear per era; ships use era-ships.js for later-era hulls and equipment. Only the King keeps one look.
  - Graphics presets (Balanced/High/Ultra) live in `render/quality.js`. Light-source colours (fire, embers, lamp
    lenses, muzzle-flash cores, AI Future neon; the `GLOW` set in `render/materials.js`) are surface kind 5 and emit.
    On Ultra `render/lighting.js` adds a three-pass bloom after SSAO (`GlowPass`: bright-pass and shrink, then a
    two-pass blur, added by the output pass) that picks pixels by their brightest HDR channel;
    `setGlowBloom` makes lights emit harder only when that pass runs. A new light-coloured part only needs one of
    those colours.
  - `render/particles.js`: fire and smoke on buildings below half health, a burst when a building or unit leaves
    `game.entities` (the view's sync), and dust under moving cavalry, siege and infantry, all one instanced draw.
    Particles are written once when born (ring buffer, `preset.particles` budget) and moved by the vertex shader;
    premultiplied blending draws additive fire and alpha smoke together. Render only, so it may use `Math.random`.
- `src/gallery`: the `buildings.html` design page (each cell also lists what the building trains and the upgrades it
  gains in that era). `rows.js` (DOM-free, tested) builds the building × era grid and the unit × era view (`?view=units`) from
  the data tables; `main.js` renders each cell with the game's own models under the game's light rig, so new eras and
  buildings appear on reload with no page edits.
- `src/ladder`: the `ages.html` Age Ladder page (published at https://ggrocco.github.io/age_of_knockout/ages.html): per
  Age, the buildings and units it brings (rendered through `src/gallery/stage.js`, the render stage it shares with
  `buildings.html`), the gate buildings and cost to advance, upgrades, what grows on arrival, the price of each age-up and
  the evolution problems the data shows. `model.js` is DOM-free and tested (`test/ladder.test.js`); each finding is a
  check on the data, so it drops off the page once fixed.
- `src/data`: unit/building/age/tech/defence tables. Unit combat and cost stats are checked against openage's AoE1
  manual data; buildings, Slinger, Spearman, age-up costs, techs, towers/walls and all AI Future content are
  **unverified or invented approximations**. `src/data/README.md` records every deviation from AoE1.

Tests cover the sim, rounds, bot, bracket, data tables, render-model geometry, gallery rows, the Age Ladder model and pure input helpers
headlessly (Node test runner). The DOM, HUD, browser event handling, shaders and visual quality have no automated tests.

## When you change X, also update Y

- New or changed URL param, control, or game rule the player sees: `README.md` and the table above.
- Import map or static assets in `index.html` / `buildings.html` / `ages.html`, or a new page: the `Dockerfile` `COPY` lines, the smoke-test
  paths in `Jenkinsfile` and `scripts/build-site.sh` (the Pages site; a new page also wants a check in
  `test/tools/browser-smoke.js`).
- Any building, building stat, upgrade (tech), trained unit, era or building look: the `buildings.html` design page,
  and the `ages.html` Age Ladder for anything about Ages (unlocks, gates, age-up costs, what grows on arrival).
  It reads the data tables, so new rows and cells appear on their own, but a new kind of fact (as "Trains" and
  "New upgrade" once were) has to be added to `src/gallery/rows.js` and `src/gallery/main.js`. Always open the page in
  the browser and check the change shows there, even when no gallery file changed.
- A deliberate change to a `KEPT` building look: regenerate `test/fixtures/kept-buildings.json` (command above).
- A deviation from AoE1 (stat, rule, tech-tree placement): `src/data/README.md` and `progress.md`.
- A ruling, known gap or deferred minor issue: append it to `progress.md`.
- Any new unit, building, upgrade, command or game mechanic: teach the bot (`src/ai/bot.js`) to use it in the same
  change, and prove it with a test or a `test/bot-sim.js` run that shows the bot actually does (the bot is the
  opponent in every match and plays every bracket match, so content it ignores is content the game never uses).
- A change to the scripted bot's macro rules (what `teacherIntents` mirrors: villagers, Houses, the buildings it puts
  up, age-ups, saving, army, waves), to `teacherIntents` itself or to `src/ai/learned/features.js`: keep
  `teacherIntents` in step with `think()` (`test/learned-bot.test.js` checks it) and retrain the learned opponent
  (`node scripts/train-bot.js`), or the human keeps playing the old behaviour. A feature change without retraining
  fails loudly (`shippedModel` compares the feature names); the opponent then falls back to the scripted bot.

## Testing in the browser (required)

`npm test` is headless: it checks model geometry and pure UI/input helpers, but does not exercise the browser DOM,
HUD, event handling, shaders, `src/main.js`, `styles.css` or `index.html`.
**Always verify your change in a real browser before calling it done**, not just when it is "UI work". A sim/data
change that adds or alters something the player can see or click (a unit, building, age, HUD label, round rule) also
needs a browser check that it appears and works. Run `npm test` too, but it is not a substitute.

1. Start the dev server (`npm start`, port 8000; Claude Code: see `CLAUDE.md`) and open `http://localhost:8000/?...`.
2. Screenshot the actual thing you changed, look at it, and check the console (it must be free of errors). If
   nothing on screen changed, suspect a stale module cache and hard-reload before debugging. If several checkouts or
   worktrees exist, confirm the port serves yours (e.g. `curl` a changed file and diff it).
3. In your final message, say what you verified in the browser and what you could not.

Shortcuts:

- Skip the menus: `?round=3&opp=easy&seed=1`. Fast-forward with `&speed=8`; `&autoplay=1` lets the bot play your
  side to reach later ages and bigger armies.
- Jump to state instead of playing there, from the console:
  `const p = __app.match.game.players[0]; p.age = 'future'; p.res = {food: 9999, wood: 9999, gold: 9999, stone: 9999};`
  then use the real UI (train, build, age-up button) and read the HUD.
- Phone layout: `?touch=1` at 402x874 and 874x402. Touch input needs dispatched `TouchEvent`s.
- **Check the iPhone layout after every change**, not only phone work (the owner plays on an iPhone from the Home
  Screen): with the server running, `node test/tools/phone-shots.js` writes four screenshots to `phone-shots/`
  (Safari portrait, Home Screen portrait, the short iOS 26 Home Screen viewport, landscape) with the iPhone's safe-area
  insets faked, and exits non-zero on a console error or a control cut off by the screen or the build strip. Open every
  PNG and look at it; pass a URL as the second argument to shoot another round or state.
- Whole flow: `?autotour=1` should reach a champion/eliminated screen with no console errors.

## Deployment

`Dockerfile` copies only `index.html`, `buildings.html`, `ages.html`, `styles.css`, `favicon.svg`, `manifest.webmanifest`, `icons/`, `src/` and the two three.js
folders the import map references (`node_modules/three/build`, `.../examples/jsm`) into nginx. Its `test` stage
(node, runs `test/`) must stay before the nginx stage, which has to remain the last (default) target.

`Jenkinsfile` builds the `test` target, runs the unit tests (JUnit to `reports/junit.xml`) and `bot-sim.js 12` in
it, then builds the nginx image and smoke-tests it from inside the container. It only needs the docker CLI on the
agent; it never pushes or deploys.

`.github/workflows/pages.yml` deploys the same file set to GitHub Pages (https://ggrocco.github.io/age_of_knockout/) on
every push to `main`, after `npm test`. `scripts/build-site.sh` assembles the site, and `test/tools/browser-smoke.js`
must pass on it before it is uploaded. Pages serves from a `/age_of_knockout/` sub-path, so page and module URLs must
stay relative.

`.github/workflows/ci.yml` runs on every pull request and push to `main`: `npm test` plus `bot-sim.js 12` and its
learned run (`bot-sim.js 4 medium,hard rivers learned`), the browser smoke test (`browser-smoke.js` on the assembled
Pages site in Chromium, Firefox and WebKit: menu, a won tournament round with the bracket simulated in the Worker, quick
match, Kingdom Conquest, islands, touch layout, both design pages, and the no-WebGL message; it fails on any console
error, uncaught error or missing file), `npm run lint`, `npm audit` (fails at moderate or above) with `npm audit
signatures`, and on pull requests GitHub's dependency review.
The `browser` job (and the Pages build job) run in the `mcr.microsoft.com/playwright:v<version>-noble` container, whose
tag must equal the exact `playwright` version in `package.json`: bump the two together.
`.github/workflows/codeql.yml` runs CodeQL (`security-extended`) on the JavaScript and the workflows, on the same events
and weekly. Keep `npm run lint` clean before pushing; the sim/AI/rounds/data/tournament folders are linted without
browser globals, so a `window` or `document` there is a lint error.

## Project docs

- `docs/superpowers/{specs,plans}`: design specs and implementation plans.
- `progress.md`: the running ledger of rulings, known gaps and deferred minor issues. Check it before assuming
  something is a bug.
- `src/data/README.md`: data sources and every deviation from AoE1.
- `docs/screenshots/`: README images (`graphics-evolution-preview.png` is an older five-age preview, no longer
  referenced). `shots/` holds early screenshots from the first build and is out of date.
