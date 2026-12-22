# Age of Knockout

A browser RTS in the spirit of Age of Empires I (1997), played as a 32-player knockout bracket of 1v1 matches
against AI. Five rounds, each a different game type: Standard (conquest), Death Match, Regicide, Wonder Race,
Capture the Relics. Lose once and you're out.

Or play **Kingdom Conquest**, a standalone round against three AI civilizations: kill kings to capture entire empires.

**Play it in the browser: https://ggrocco.github.io/age_of_knockout/**

![A Bronze Age base in Wonder Race on rolling, lit terrain: mud-brick houses, towers, a market and a Wonder 91% built under scaffolding, with the resource chips in the top bar](docs/screenshots/wonder.jpg)

## Run

```
npm install
npm start                       # node serve.js, then open http://localhost:8000/
npm test                        # simulation, rounds, bot, bracket, data and render-model tests
npm run lint                    # ESLint
node test/bot-sim.js 12         # bot-vs-bot termination check, 12 seeds x 5 rounds
node test/bot-sim.js 12 medium,medium islands   # the same on island maps
node test/kingdom-sim.js 12     # four civilizations, both map settings
node scripts/train-bot.js       # retrain the learned opponent from the scripted bot (about 16 minutes on 4 cores)
node scripts/pace-check.js 3    # how well each tier holds its strength band against stand-in players
```

No build step: plain ES modules, with three.js loaded through the import map in `index.html`.
The development server listens on `127.0.0.1:8000` by default. Set `PORT` (or pass a port to `serve.js`) to change the
port; set `HOST` only when your preview proxy requires a different listening interface.
For hardware render measurements, start the dev server and open `http://localhost:8000/test/tools/render-audit.html?quality=high`. The diagnostic reports CPU and asynchronous GPU timings, restores your saved graphics preference, and is excluded from the nginx image.

## Gameplay stats

Optional [Google Analytics 4](https://analytics.google.com/) records game-page visits and three gameplay events:
`match_started`, `match_five_minutes` and `match_finished`. The public Measurement ID is configured in the
`ga-measurement-id` meta tag in `index.html`; an empty ID disables tracking. It uses the free standard GA4
service, with no server or API key to maintain.

Players choose **Allow stats** or **No thanks** on their first visit. Google is not contacted until they allow
stats. Their choice is saved in this browser and can be changed through **Usage stats** in the main menu.
Analytics cookies recognize returning browsers; Google signals and advertising features are disabled. Declining
later stops collection across open game tabs and removes this game's analytics cookies. No gameplay events from
before consent are sent.

Tracking only runs on the published `ggrocco.github.io/age_of_knockout/` game. Local/preview sites, automated
browsers, autoplay, auto-tournaments and watch mode are excluded. Open the game with `?stats=off` once in each
browser you use for testing to exclude your own activity on later visits; `?stats=on` reverses that choice.

Five minutes means visible, unpaused human play within one match, independent of the speed multiplier. A finish
means reaching a result (including resignation), or the player's elimination in Kingdom Conquest; leaving for
the menu or closing the page does not count as a finish. Each match and milestone counts once. The event totals
are match counts, not unique players; GA4's user reports estimate the audience. Counts begin after deployment
and can miss visitors who decline or block analytics.

The integration supplies page URLs and referring pages with query strings/fragments removed, plus fixed event
names. It sends no names, saved games, map seeds or game-player identifiers; GA4 collects its normal browser/session
data after consent. See [how Google uses data](https://policies.google.com/technologies/partner-sites).

In GA4, use **Realtime** to verify collection, then **Reports → Engagement → Events** to see the gameplay events
([standard reports can take 24–48 hours](https://support.google.com/analytics/answer/11198161)). Compare
`match_started` with `match_five_minutes` and `match_finished` to see whether visitors stay to play.
These events need no custom dimensions. Turn off **Enhanced measurement** for
the Web data stream to keep collection focused on page visits and these gameplay events.

## Featured challenge

Choose **Play the Challenge** to start **River Regicide** on a fixed Rivers map against an Easy opponent.
You have 25 minutes of game time to defeat the enemy king and keep yours alive. The result screen shows your
time and offers **Retry same map** and **Copy challenge link**. Everyone who follows that link gets the same setup.

## How a tournament works

![Main menu: the River Regicide featured challenge on top, the Play panel (Begin Tournament, Kingdom Conquest) beside Customize matches (difficulty, map, time-limit slider), with five quick-match tiles below](docs/screenshots/menu.jpg)

Under **Customize matches**, pick a **difficulty** and set the **Time limit** slider. Press **Begin Tournament**, or jump straight into one
game type with a **Quick match** tile. Both choices are saved in this browser. The keyboard and mouse (or touch)
controls are under **Controls** at the bottom of the menu.
The difficulty sets the opponent for each of your five rounds:

| Level | Round 1 | Round 2 | Round 3 | Round 4 | Round 5 |
| --- | --- | --- | --- | --- | --- |
| Relaxed | relaxed | relaxed | easy | easy | medium |
| Normal | easy | easy | medium | medium | hard |
| Hard | medium | medium | hard | hard | hard |

The opponent you play is a **learned bot**: a small neural network trained by imitating the scripted bot (see
[The learned opponent](#the-learned-opponent)). Easy, medium and hard opponents **grow with you**: each keeps its
empire's strength at a share of yours, and speeds up or slows down every 10 seconds to stay there:

| Opponent | Its strength, as a share of yours |
| --- | --- |
| easy | 75-85% |
| medium | 90-105% |
| hard | 105-130% |

Strength is what an empire is worth in resources: its stockpile plus everything it has built, trained, researched and
aged into (at cost), counted from the start of the match. Losing units and buildings lowers it. The bracket shows each
opponent's share, and the result card shows the share it ended at. The opponent gets there by working faster or slower
(gathering, building, training, research and age-ups) and by aiming for a bigger or smaller economy and army, and while
it is more than 10 points above its band it starts no new attack (unless you have no Town Center left: then it
finishes the match). Battles still decide matches: an opponent that loses
its army and villagers drops below its band, and a player far stronger than the hard bot can still outgrow it.
Relaxed opponents work at half your speed and wait 30 minutes, and until the Bronze Age, before attacking.
Easy opponents keep a smaller army than medium and hard ones, but put their economy into reaching the next age and
quickly replace lost villagers. From the Bronze Age on every opponent climbs first: once it has half its army, its
upgrades, the rest of its army and its ships only spend what leaves the next age-up affordable, so a long war doesn't
keep it in the Bronze or Iron Age.
Medium and hard opponents change their attack plan from one wave to the next, so no single defence answers them all:
a **raid** (an early, smaller party that goes for your villagers and the buildings they work from, fights off the
soldiers that come at it, and pulls back home once it stops getting kills or loses half its men, while the soldiers
trained meanwhile stay home on guard), a **siege** (a bigger, later wave that knocks down your Towers first, then the
buildings that train units), a **pincer** (half the army swings round the side of your base and comes in from there)
or a straight **assault** on your army. The plan is never the same twice in a row, and differs from match to match.
Whatever the plan, a wave forms up first: the army gathers just outside its base, walks out as one group and gathers
again short of yours before it attacks, so it arrives together instead of one soldier at a time. It never sets out while
its own base is under attack, pulls back home when the fight around it turns clearly against it, and is called home
when a big attack hits its base. Its defenders chase your raiders only while they threaten its base or villagers: once
they run home, the defenders turn back instead of following them into your base. Across the sea, a wave is the soldiers that set out: only they are ferried over (those
trained meanwhile wait for the next one), and the wave is over once most of them are lost, once none has got across
for four minutes, or once those ashore stop making kills; then the next wave comes with another plan. A wave too big to
cross in one trip lands on a beach out of your Towers' reach and gathers there until it is all across (90 seconds at
most, or until you come at it), then attacks together instead of one boatload at a time. A wave with
nothing in sight goes back to the buildings of yours it has seen, a Dock included, and then searches: its soldiers fan
out to the places it has not seen for longest, and across the sea, once your island is searched out, it sails on to
the island where you are left. It keeps searching until the match is won. Its villagers run home from your soldiers
and stay off that work while they are about, and any villager you kill is trained again: near the population limit its
soldiers leave the room for them. On an island map, once its own island has no gold or stone left for the next age-up,
it sends a few villagers by Transport Ship to the islands nobody starts on (the central island is rich in both), never
without an escort of two or three soldiers: they put up a Storage Pit and gather there while the escort fights off your soldiers,
and sail home when it runs dry or you come in more strength than the escort can hold.

![Round 1 bracket: the rules, time limit and map, you against Ramses, the other first-round pairings, and the later rounds still to play](docs/screenshots/bracket.jpg)

Before each round the bracket shows the rules, the time limit and your opponent. **Back to menu** returns to the
main menu before round 1; from round 2 on the button reads **Leave tournament** and asks to confirm, since leaving
loses your progress. The other matches in each round are
played out by bots in a background Worker so the progress screen stays responsive. If the Worker cannot run or is
stopped (a phone may suspend it), the remaining matches are played on the page instead, with the same results; if the
round still cannot be finished, **Try again** replays it without losing your result.

| Round | Game type | Goal |
| --- | --- | --- |
| 1 | Standard Game | Destroy all enemy units and buildings |
| 2 | Death Match | Start in the Iron Age with 20,000 of every resource; destroy the enemy |
| 3 | Regicide | Kill the enemy king, protect yours |
| 4 | Wonder Race | Build a Wonder (Bronze Age) and keep it standing for 3 minutes |
| 5 | Capture the Relics | Hold all 5 relics in your Town Center for 3 minutes |

**Time limits.** The slider applies to quick matches and all five of your tournament rounds, in every mode and
difficulty, including Relaxed.

| Slider value | Match time limit |
| --- | --- |
| **25** (default) | 25 minutes of game time |
| **1–120** | Choose a limit in one-minute steps, up to 2 hours |
| **0** | No time limit |

If no one wins before a finite limit, the higher score wins. Speed controls change how quickly game time passes;
pausing stops the clock, which shows elapsed / limit. The Quick buttons and bracket show your chosen limit before
you play. On desktop, hover or keyboard-focus a Quick button, a bracket round heading, or the in-game objective or
clock for a card with the mode's goal, time limit and scoring.

At **0**, the clock shows `elapsed / ∞`, and normal victory conditions, Wonder/relic countdowns and resigning still
end a match. A saved choice from the former No time limit checkbox becomes 0. Off-screen AI bracket matches keep
their finite mode/difficulty limits so the bracket always resolves.

## Kingdom Conquest

Press **Kingdom Conquest · 4 teams**, or open `?mode=kingdoms`. You play Blue against Red, Green and Yellow,
starting in Stone Age. The existing Rivers / Islands and time-limit settings apply. Difficulty selects three
relaxed, medium (Normal), or hard opponents; `&opp=easy` also works. The five-round tournament keeps its original rules.

Kill a civilization's king to inherit its surviving units, buildings, resources, explored land, territory, and production
queues, including civilizations it already conquered. The higher completed age and both sides' researched upgrades
are kept, without stacking duplicate bonuses. Damaged assets retain their health fraction. Existing armies survive
above the population limit, but new training must wait until there is room.

Your king has **250 HP**, ten times a villager, and automatically walks into the nearest reachable, completed friendly
castle. While sheltered he cannot act or take damage. Destroying or deleting the castle releases him alive with his
remaining health; he can then shelter in another castle. Inaccessible castles provide no protection, and a king aboard
a sunken transport dies, awarding his empire to the team that sank it.

Every completed building claims dry land within **eight orthogonal ground steps** of its footprint. Claims stop at
water, including shallows; the nearest building wins overlaps and equally distant opposing claims remain neutral.
The standings show territory tiles, percentage of all dry land, and each king's health/protection. Territory colors
appear on the minimap within explored land and follow fog shading.

The last surviving civilization wins. At the deadline, most territory wins; the existing game score breaks territory
ties, and an exact remaining tie is a draw. Choose **0** on the time slider for unlimited conquest. If your king falls,
choose **Spectate** to watch the remaining teams with full visibility, or **Back to menu**. Spectators cannot issue
commands. Resigning eliminates your civilization without awarding its assets to an opponent.

Four-player maps use quarter-turn symmetry and equivalent starting resources. Rivers connects all four starts by
land crossings; Islands has four home islands and a contested central island. Resource replenishment also uses
four-way groups. Blue, Red, Green and Yellow can be previewed in both the building/unit gallery and the Age Ladder.

## Playing

![Stone Age village on hilly ground by the shore, with the Town Center selected: the HUD offers Villager, Advance: Tool and Delete](docs/screenshots/village.jpg)

You start in the Stone Age (Death Match: Iron Age) with a Town Center and a few villagers on a 112-tile map, at a random point on a ring
around the centre (the opponent mirrors you). Gather food, wood, gold and stone, build houses for population, and
**advance through nine eras**: Stone, Tool, Bronze, Iron, Medieval, Age of Sail, Industrial, Modern and AI Future.
Each era unlocks units and buildings and changes how your buildings look. To advance you need a Town Center and
**two finished buildings of your current era**, as in AoE1, and every era but the last has exactly two of its own:

| Leaving | Build both of |
| --- | --- |
| Stone | two of House, Granary, Storage Pit, Barracks |
| Tool | two of Archery Range, Stable, Market |
| Bronze | Government Center and Temple |
| Iron | Academy and Siege Workshop |
| Medieval | Castle and University |
| Age of Sail | Arsenal and Trading Company |
| Industrial | Factory and Railway Station |
| Modern | Power Plant and Airfield |

The new gate buildings each research one upgrade: Sacred Harvest (Temple, food +20%), Phalanx Drill (Academy, infantry
+20 HP), Torsion Engines (Siege Workshop, siege +10 attack), Masonry (University, stone +25%), Bayonets (Arsenal, ranged
foot units +2 melee armor), Colonial Trade (Trading Company, gold +20%), Railways (Railway Station, every unit 10% faster; the station also trains the Armored Train),
Electrification (Power Plant, all gathering +10%) and Air Support (Airfield, Tanks, Armored Trains and siege +30 HP). The Airfield also trains the Combat Drone once you reach AI Future. Farms, Mines,
Docks, Towers, Walls and the Wonder never count. On a phone, selecting the Town Center lists the buildings that still
count towards the next era, with a tick on those already finished, and the Advance tile shows how many are still
missing. Soldiers trained in an earlier era take on
the current one's look too: uniforms and weapon finish change, horses give way to motorbikes and hoverbikes, and
catapults and trebuchets become mortars and rocket batteries from the Age of Sail on. Villagers, the King and ships keep one look.
Each era also raises the population limit that houses can reach: 50 in the Stone Age, then 65, 80, 100, 120, 140, 160,
180 and 200 in AI Future (each house adds 4, the Town Center 10).
Farms grow with the eras too: a Farm holds 400 food in the Stone Age, then 500, 600, 750, 900, 1050, 1250, 1500 and
1800 in AI Future, and villagers work it faster (normal speed in Stone, up to 2.4x in AI Future). When you advance,
every Farm you already have grows to the new size and keeps its share of food left.

### Food economy

![Two sheep walking while a deer stops to graze](docs/screenshots/roaming-animals.webp)

Gather **sheep** close to the Town Center for short drop-off trips. **Deer** are farther out and provide food
50% faster than **berries** while villagers are gathering. Both animals walk between grazing spots. Give a gather
order once and your villagers will follow the animal until they reach it. The carcass stays there and starts
losing food after 20 seconds. Concentrate your villagers on one animal at a time. Berries keep until harvested.
Villagers bring food back to a Town Center or Granary. Fishing Ships bring their catch to a Dock, and depleted shoals
return after two minutes.

Build **Farms** near a drop-off before the nearby food runs out. Select a finished Farm and turn on **Auto-reseed**
to refill each of your Farms in place for 60 wood when it runs out. The setting starts off each match, and a depleted
Farm disappears if you cannot pay. When you need food immediately, select your finished **Market** and buy 100 food for
130 gold.

![Industrial Age Death Match base: brick houses with chimneys, a factory, a railway station and red-brick towers, with five-digit stockpiles in the top bar](docs/screenshots/deathmatch.jpg)

**Towers and walls** get stronger when you advance: every existing tower and wall section re-scales to your current
era, and the tower's weapon changes with it (arrows, cannon, machine guns, beams). Draw a wall by dragging its line (on touch: tap
where it starts, tap where it ends, then press Place); an enemy army with no way round it attacks the wall to break through.
Walls may run right up to the map's edge (other buildings keep one tile off it), so a line can close the gap along the
border. No building or wall may be placed where it would shut in a small pocket of open ground (under 25 tiles), so a
villager can never get stuck between buildings; the ghost shows such a tile red. A walled base is far bigger than that.
The opponent puts a short wall line in front of each of its towers, on the side facing you, so attackers walk round it
under fire or stop to break it; it never walls in its own base, and it rebuilds lost sections. It also repairs damaged
buildings, finishes foundations its builders left, and rebuilds a lost Town Center.

**Mines and rocky ground.** The map has grey rocky ground: gold veins (yellow flecks) and quarries (grey).
From the Tool Age a villager can build a **Mine** (100 wood, 50 stone) on one; only rocky ground will take it. Right-click
the finished Mine with villagers and they dig gold or stone from it, carrying it to the nearest Storage Pit or Town Center.
Every Mine on a patch draws on the patch's one shared reserve (the inspect line reads "Gold left N"). When the reserve
runs dry the Mines collapse, the ground turns back to grass, and a fresh pair of patches of that kind appears elsewhere
on the map, one for each side, each holding a third of what the emptied patch started with. The rocky ground thins out:
once that third would be under 400 no new pair appears, and at most 8 gold and 4 stone patches exist at once. Loose gold and stone piles run out too: when a kind drops below a quarter of its starting
total, new mirrored piles appear (a block for each side, away from both bases and the centre). The opponent digs Mines on
its own half of the map when its piles run low.

**Maps.** The menu's Map setting (saved, like the time limit; `?map=` overrides it) picks the map for quick matches and
the whole tournament, the bracket's other matches included:

- **Rivers** (default): the river map below, where soldiers can always walk to the enemy.
- **Islands**: each side starts on its own island, and a third island in the middle holds the relics and rich gold
  and stone. No ground joins them: build a Dock and Transport Ships to attack, fetch relics or claim the centre. Every
  home island holds enough wood, gold and stone (with Farms for food) to advance at least four Ages, to the Medieval
  Age, without leaving it.

**Water and ships.** On a river map a river runs between the two bases, from edge to edge, opening into a lake
past each ford, and each player has a home bay off it, a short walk from the Town Center. There is always a way to
attack on foot: soldiers wade the light-blue **shallows** over the centre (where the relics are) and at a ford on each
side, and only deep water stops them. From the Stone Age a villager can build a **Dock** (100 wood) on deep water
against the shore; it trains the ships, which sail the deep water and the shallows of the whole river, so the two home
fleets can meet:

| Ship | Age | Cost | Role |
| --- | --- | --- | --- |
| Fishing Ship | Stone | 75 wood | Fishes the shoals in the bays and the river, lands the catch at a Dock; a fished-out shoal comes back after two minutes |
| War Galley | Bronze | 135 wood, 30 gold | Oared warship, shoots arrows |
| Transport Ship | Bronze | 150 wood | Carries 8 soldiers or villagers; unarmed |
| Frigate | Age of Sail | 200 wood, 100 gold | Cannon broadsides that splash and batter buildings by the water |
| Destroyer | Modern | 150 wood, 200 gold | Fast, armoured, long-ranged guns that splash |

A ship can hit anything within its range of the water, ships first; soldiers on the bank can only hit a ship with ranged
attacks, but a ship in the shallows can be attacked by anyone, and Towers shoot ships too. Ships alone don't keep a
beaten side in the game (a Dock does). The opponent builds a Dock in its bay (never on a pond: only on water of 200 tiles or more), fishes from the Stone Age, and keeps a
small fleet that answers yours and patrols to your bay during its attacks.

**Transport Ships.** Right-click your Transport Ship with soldiers or villagers selected (tap it on a phone) and they
walk to it and board; it sails to the shore nearest them if it is out at sea. With it selected, right-click the far
shore to land everyone there (they walk on to the spot you clicked), or press **Unload** to land them on the nearest
shore. Or just order soldiers or villagers to a spot on another island (right-click it, or the minimap): your free
Transport Ships (the selected ones, else the nearest empty ones) come to the nearest shore, take them across a boatload
at a time, land them in formation and go back for the rest until everyone is over. Passengers are out of sight and can't be attacked, but if the ship sinks everyone aboard is lost; a relic they
carried washes up on the nearest land. A relic carrier landed at home takes the relic on to a Town Center. On an island
map the opponent ferries its attack waves to your island and sends squads to fetch the relics from the centre.

### Audio

The original score, *River Song (Reeds at Dawn)*, loops during matches and pauses with the game. A match opened from a
direct link waits for a tap, click or keypress before playing audio. Switch **Music** and **Effects** independently
under **Customize matches → Audio** or in **Settings** (the top-right menu on a phone). This browser remembers
both choices. A low horn warns of attacks, and a fanfare marks a new age.

The score pairs plucked strings and recorders with frame drum and darbuka. Instrument recordings come from
the [Versilian Community Sample Library](https://github.com/sgossner/VCSL) and
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE), both released under CC0.

### Controls (desktop)

Left click / drag select (double-click: all of a type) · right click move / gather / build / repair / attack / fetch relic (with Fishing Ships selected, a right click on the water near a shoal fishes it) ·
WASD or arrows pan, wheel zooms · `.` or the round button above the minimap (badge = count) next idle villager or Fishing Ship, `H` Town Center · hold Space and drag
with the left mouse button to pan · Esc pauses and resumes (a Paused dialog stops everything, working villagers
included; during a building placement Esc cancels it instead) · click the minimap to jump. Select villagers to get the build menu, select a building to train units or advance the Age.

Villagers automatically deselect only after a successful gathering order: food, wood, gold or stone, including
Farms and Mines. Moving, building, wall placement and other orders keep them selected. Failed orders and villagers
that receive no task also keep their selection. Hold Shift on desktop to place several buildings or wall lines;
other unit types stay selected after orders.

**Workers spread out.** Villagers and Fishing Ships look for separate spots to gather and deliver resources.
Villagers do the same when approaching a building to construct or repair it. They can still pass each other or
share a spot when access is tight, so a single open tile is enough to keep working.

**Villagers go back to work.** Order a villager that is gathering or building to build something else and, once the
new building is done, it returns to what it was doing: the unfinished building first (several interruptions unwind
newest first), then the tree, mine, berries or farm it was working. A Farm or Mine it builds becomes its job at the end
of that chain instead, as in AoE. Move, attack or gather orders replace the whole chain.

**Repair a building:** select villagers and right-click (tap on touch) one of your finished, damaged buildings. They
put its HP back as fast as they would build it; full repair costs half the building's cost, paid as the HP goes back on,
and they stop when a resource it costs runs out. Selecting a damaged building shows what a full repair would cost.
Like a build, a repair returns the villager to the job it interrupted. A damaged building trains units and researches
at its share of full HP (a Barracks at 60% HP works at 60% speed, never below 25%); the info panel shows the slowdown,
and repairing brings it back to full speed.

**Cancel training:** select the building; the info panel shows its queue as unit icons, the one in training first with
a progress bar. Click one to take it out of the queue, the one in training included: its full cost comes back and its
population place is freed. Right-click a unit's tile to take the last one of that unit out of the queue (Shift +
right-click: up to five), the mirror of clicking (Shift-clicking: five) to queue it.

**Delete a building:** select it and click **Delete**, or press **Delete / Backspace**. A confirmation dialog names
the building and pauses the match. Choose **Cancel** (or press **Esc**) to keep it, or **Delete building** to remove
it without a refund; queued training and research are lost. Closing the dialog restores your previous pause state.

**Group moves:** several units sent to one spot (right click on the ground or the minimap, or a tap on touch) spread out
around it in a block facing the way they march, one unit per tile: melee fighters in the front rows, then ranged units,
siege, and villagers at the back.

### Controls (phone / touch)

<img src="docs/screenshots/phone.jpg" alt="Phone portrait layout: two-row top bar with labeled resources, Age, population and clock, minimap top right, round action buttons and the Town Center panel training a Villager" width="260" align="right">

Tap your unit or building to select it; with a selection, tap a target to order it (ground = move, enemy = attack,
tree/mine/farm = gather, fish (or the water within about a tile and a half of a shoal) = fish with Fishing Ships, own Transport Ship = board, unfinished building = help build, damaged building = repair, relic = pick up).
Villagers deselect after a successful food, wood, gold or stone gathering order, leaving the next tap free to select
or inspect something else. Moving, building and other tasks keep villagers selected.
One finger drags the map, two fingers pinch-zoom and pan.

**Selecting a group:** hold a finger still for a moment (a green ring appears under it), then drag a box around the
units; a quick drag still pans. A box that catches none of your units leaves the selection as it was. Double-tap a unit
to select every unit of that type on screen.

Round buttons: next idle villager or Fishing Ship (badge = count), Town Center, box select (the next drag draws a box,
then the button turns itself off). The panel at the bottom
shows what is selected; its **&#x2715;** deselects, and it hides when nothing is selected. A building's panel shows its
training queue: tap a unit there to cancel it, for a full refund. Building placement: tap or drag
to position the ghost, then press Place. The menu button (top right) has pause, speed, graphics, battery saver, full screen, install,
resign and quit.

The top bar shows labeled resources with icons and larger counters, followed by the Age (a green arrow while advancing),
population (red when full: build a House or advance) and the match clock. In portrait it takes two rows: resources first,
then Age, population and clock; landscape keeps them in one row. Large resource totals use compact notation (for example,
20k), with the exact total in the accessible label.

**Full screen:** on Android (and on iPads and desktops) the main menu and the in-game menu have a **Play full screen**
button. For the whole screen with no browser bars at all, install the game as an app (below).

The **Delete** tile opens the same **Cancel / Delete building** confirmation as desktop, including for unfinished
buildings, towers and walls.

Both orientations are supported; use `?touch=1` to force the touch layout on a desktop browser.

<br clear="right">

### Install on your phone (full screen, no browser bars)

Added to the Home Screen, the game opens like an app: full screen, no address bar or toolbar. No web page can add itself
to the Home Screen on an iPhone, so there it takes the steps below. On Android, Chrome may offer its own install prompt:
when it does, the menus show an **Install app** button that opens it in one tap. Otherwise, **Install as an app** in the
main menu (on a phone) or the in-game menu opens this same guide, with a tab for each browser.

If you added the game to an iPhone Home Screen before November 2026 and a dark strip runs along the bottom of the
screen, remove the icon and add it again: iOS keeps the status-bar style an app was installed with.

**iPhone, Safari:** Share, then **Add to Home Screen**, then **Add**.

![Four steps on an iPhone in Safari: tap Share in the toolbar, tap Add to Home Screen, tap Add, open Knockout from the Home Screen](docs/screenshots/install-iphone-safari.png)

**iPhone, Chrome:** the Share button at the right of the address bar, then **Add to Home Screen**, then **Add**.

![Four steps on an iPhone in Chrome: tap Share in the address bar, tap Add to Home Screen, tap Add, open Knockout from the Home Screen](docs/screenshots/install-iphone-chrome.png)

**Android, Chrome:** the &#8942; menu, then **Add to Home screen** (or **Install app**), then **Install**.

![Four steps on Android in Chrome: tap the three-dot menu, tap Add to Home screen, tap Install, open Knockout from the home screen](docs/screenshots/install-android.png)

On an iPhone the installed game keeps its own settings, separate from the browser's.

## Buildings and units by era

![buildings.html: Government Center, Temple, Wonder and Academy rendered in every era from Bronze to AI Future, with what each trains and researches](docs/screenshots/gallery.jpg)

Open `http://localhost:8000/buildings.html` to see every building in every era, rendered with the game's own
models. Under each era it lists what the building trains by then and any upgrade it can start researching in that
era, with what the upgrade does. Switch Blue/Red team and Fit/True scale; click a building to orbit it or see it under construction. The page
reads `src/data`, so new eras and buildings appear on reload.

Choose **Units**, or open `http://localhost:8000/buildings.html?view=units`, to compare villagers, fighters,
cavalry, siege engines and ships across all nine eras. Each row shows the same unit in its owner's era from its
unlock onward, with training location and base stats. Blue/Red and Fit/True scale also work for units.
Click a unit to orbit it and preview walking/sailing, attacks, or a villager chopping wood. The King retains its
royal appearance. The Age Ladder's **Unit Evolution** link opens this view.

## Age Ladder

![ages.html: the Stone to Medieval Ages with the buildings (the Dock among them, from the Stone Age) and units each one brings](docs/screenshots/age-ladder.jpg)

[Open the Age Ladder](https://ggrocco.github.io/age_of_knockout/ages.html) (or `http://localhost:8000/ages.html`) to see
every Age side by side: the buildings and units it brings, rendered with the game's own models; which buildings you
need to leave it and what advancing costs; its upgrades; and what grows by itself on arrival (population limit, Farms,
Towers, Walls). Tap a building, unit or upgrade to trace everything its building trains and researches across the Ages.
Below the map, a chart prices each age-up (research plus the cheapest gate buildings) and a list shows where the
ladder trips players, checked against the data on every load. Like the buildings page, it reads `src/data`, so changes
show up on reload.

## How it's built

```mermaid
flowchart LR
  subgraph Browser
    input["src/ui input<br/>(mouse, keys, touch)"]
    view["src/render<br/>Three.js view"]
    hud["src/ui HUD"]
  end
  bot["src/ai/bot.js"]
  cmds["src/sim/commands.js<br/>execute()"]
  sim["src/sim game.js<br/>deterministic · seeded RNG · 20 ticks/s"]
  rounds["src/rounds<br/>win checks · time caps"]
  data[("src/data<br/>units · buildings · ages · techs · defences")]
  tour["src/tournament<br/>bracket + headless runner"]

  input --> cmds
  bot --> cmds
  cmds --> sim
  data --> sim
  sim --> rounds
  sim -. reads state .-> view
  sim -. reads state .-> hud
  tour --> sim
```

The player and the bot change the game only through `commands.js`. The simulation in `src/sim` has no DOM and a
seeded RNG, so the same match runs headlessly in tests, in `test/bot-sim.js` and for the other bracket matches. The renderer and HUD only read its state.

- `src/sim`: game state, unit orders, A* pathfinding, fog of war, towers and walls, map generation.
- `src/rounds`: the five game types, their win checks, time caps and score tiebreak.
- `src/ai`: the scripted bot (relaxed / easy / medium / hard; it also plays your side with `&autoplay=1` and every
  off-screen bracket match) and, in `src/ai/learned`, the learned opponent you play and its adaptive pacer.
- `src/tournament`: the 32-player bracket and headless match runner.
- `src/render`, `src/ui`, `src/main.js`: Three.js view, per-era building designs (`src/render/arch`), HUD, input
  and tournament flow.
- `src/data`: unit, building, age, tech and defence tables. Unit combat and cost stats are checked against
  openage's AoE1 manual data; buildings, age-up costs, techs, towers/walls and AI Future content are approximations
  or invented. See `src/data/README.md` for every deviation from AoE1.

### The learned opponent

The opponent you play (`src/ai/learned`) is a small neural network (157 inputs, two hidden layers of 96, about 27,000
weights in the 149 KB `src/ai/learned/model.js`; pure JavaScript, 0.04 ms a decision) trained to play like the
scripted bot in `src/ai/bot.js`:

- **What it decides**: every think (every half second to two seconds, by tier) it makes the bot's big decisions:
  train a villager, build a House, which buildings to put up (Barracks, Market, Towers, the era's gate buildings, a
  Castle, a Wonder...), save for and start the next age-up, train soldiers and which kind (the counter to what it sees),
  how to split villagers between food, wood, gold and stone, when to launch an attack wave and when to pull back. Where
  to put a building, which unit attacks what, ferrying and running from danger stay the scripted bot's code.
- **What it sees**: its economy, buildings, army, age and goals, the enemy units and buildings in sight, and its own
  attack in progress, with the attack and retreat rules' own yes/no parts (the wave is ready, the army is big enough,
  home is under attack, the wave is losing, has stalled or has lost half its soldiers) (`src/ai/learned/features.js`).
- **How it was trained** (`node scripts/train-bot.js`): the scripted bot played hundreds of headless matches of every
  round, map and tier, with its economy and army goals and its speed varied (a quarter of them an hour long, so it also
  sees the later Ages at war), and every decision it made was recorded next to what it saw. The network learned to
  copy those decisions (behaviour cloning). Then it played, while the scripted rules said what they would have done in
  the positions it got into; those were added and it was trained again, four times (DAgger), so it also learned to
  recover from its own mistakes: in the first two rounds against the scripted bot, in the last two against itself, in
  every round and in a training-only Age Race (no attacks, the first to reach AI Future wins) that takes it through
  every Age. The scripted rules always give the answer, so this widens what the network has seen; it does not make it
  play better than the scripted bot. A full run takes about 16 minutes on 4 cores: about 12 minutes of matches (one per
  core at a time) and 4 of training, which uses every core too. The same options give the same model on any number of
  cores.
- **How well it learned**: on matches it never trained on, its decisions match the scripted rules' 99.88% of the time
  (99.85% in positions it played into itself). Against the scripted bot of its own tier it won 21 of 40 matches, with
  both sides reaching about the same ages.
- **Attack and retreat** (`node scripts/wave-check.js`, 60 matches against the scripted bot): the scripted rules agree
  with every wave it launches, and it launches on the same think they would (it used to be 70% of them, 6 thinks late).
  They agree with all of its pull-backs (was 56%), and when they call a retreat it pulls back at once (it used to be 14
  thinks late, 6 of 28 retreats were never made, and 73 soldiers were lost meanwhile; now 2).
- **Difficulty** (`src/ai/learned/pacer.js`): every 10 seconds the opponent compares its strength with yours and
  works faster or slower, and aims for a bigger or smaller economy and army, to stay in its tier's band.

To watch the neural net play a level, open `?round=1&opp=hard&watch=1&speed=4` (any `opp` level, any round, or
`?mode=kingdoms&opp=medium&watch=1` for three nets at once): Red is the net and Blue the scripted bot it measures its
strength against.

The scripted bot still plays the off-screen bracket matches and your side with `&autoplay=1`. `node scripts/pace-check.js 3`
plays the learned opponent of each tier against scripted stand-ins of different strengths and prints how much of the
time it stayed in its band.

## Rendering

The Three.js view uses warm directional lighting, filtered shadows, sky reflections, textured wood/stone/metal,
wind-blown trees, bushes and grass, and reflective water with animated ripples, shifting light and foam along sandy banks.
Pale shallows mark walkable crossings. Worn paths around the starting settlements, wildflowers and shoreline rushes
are decorative and have no effect on movement.

Map seeds also shape rolling hills and valleys. Units follow the slopes, towns start in level clearings and buildings
on hillsides have stone retaining walls. Elevation is visual only. It leaves buildable tiles, travel times, sight
and combat unchanged. Water and walkable river crossings stay level.

High and Ultra add ambient
occlusion for depth around buildings, foliage and units. Every era has its own building designs, from hide tents and
thatch through mud brick, terracotta tile, castles, colonial whitewash, industrial brick and modern concrete to AI Future
glass. Units have articulated equipment, including separate drone, mech and railgun models for AI Future, and fighters
from earlier eras are redrawn in their owner's current era. These are
original procedural models (no image or model files), not Age of Empires assets.

Choose **Settings → Graphics quality** on desktop, or open the top-right menu on a phone. Changes apply without
restarting the match and are saved in this browser. The default is **High**; try High on an iPhone 17 Pro and Ultra
on an M2 Max, then adjust for frame rate and battery use. These are starting recommendations, not measured
performance guarantees on those devices. Use `&quality=balanced|high|ultra` to override the saved preference.

**Settings → Battery saver** draws 30 frames a second instead of 60, which roughly halves the graphics work on any
preset. Motion is less smooth, but the game runs at the same speed. It is off by default and saved in this browser.

| Preset | Maximum pixel ratio / rendered pixels | Shadow map | Ambient occlusion | Bloom | Grass clumps | Particles |
| --- | --- | --- | --- | --- | --- | --- |
| Balanced | 1.5 / 2 million | 1024 | Off | Off | 2,500 | Half as many, up to 600 at once |
| High | 3 / 4 million | 2048 | Half resolution, 12 samples | Off | 8,000 | Up to 1,500 at once |
| Ultra | 3 / 8 million | 4096 | Three-quarter resolution, 24 samples | Three-eighths resolution | 14,000 | Up to 2,500 at once |

High and Ultra render at native resolution on 3× phones when the pixel budget allows it, avoiding enlargement of a
lower-resolution canvas. Larger screens still obey the same pixel budgets; Balanced retains its lower resolution.

Lights glow: fire and braziers, lamp lenses, muzzle flashes and the AI Future's cyan and magenta neon give off their
own light, so they stay bright in shadow. On Ultra a bloom pass adds a halo around them (sun glints on gold and
chrome can sparkle a little too). On an M2 Max it costs about 7 ms a frame at Ultra (16.5 ms instead of 9.5) and
would cost about 3 ms at High, so Balanced and High keep the lights a little brighter without the halo.

Battles leave marks: a building below half health burns, with more fire and black smoke the more it is damaged; a
destroyed building goes up in fire, smoke and flying debris; a killed soldier leaves a puff of dust; and cavalry and
siege engines raise dust as they move (infantry a little, villagers and ships none).
Villagers scatter wood chips or mineral flakes on the downstroke when chopping trees or mining.

No extra assets, network downloads, or build step are needed. Geometry is shared between models, every model is
drawn through one batched mesh, and grass, rushes and wildflowers share one instanced draw. Vegetation respects fog
and building/resource footprints. Model surfaces sample a shared 3D grain texture. Water reuses a 128×128 texture
for wave slopes, height and underwater light patterns, with the shoreline stored in the ground texture's alpha channel.
Float render-target support is checked before enabling sky reflections and ambient occlusion; direct
rendering remains available. `test/render-models.test.js` checks every unit and building era for valid geometry and
animation transforms, and `test/graphics-quality.test.js` covers preference handling, pixel budgets and the
rendering fallback. Shaders, picking, lighting and visual quality are checked in a browser.

Static model and contact-shadow transforms stay on the GPU until they change. Building flags, machinery, smoke and drone rotors use vertex-shader animation; terrain textures are baked on the GPU at match start and repainted there when ore patches change. Paused and result screens redraw at 10 FPS, while camera and selection changes remain responsive. Pausing freezes the animation clock. The simulation remains deterministic JavaScript at 20 ticks per second.

## URL parameters

| Param | Effect |
| --- | --- |
| `?challenge=river-regicide` | Start the featured 25-minute Regicide challenge on a fixed Rivers map against an Easy opponent |
| `?mode=kingdoms` | Start standalone four-team Kingdom Conquest; `opp` sets all three opponents |
| `?round=1..5` | Start that round as a quick match, skipping the menus |
| `&opp=relaxed\|easy\|medium\|hard` | Opponent for `?round=` (default `medium`); easy, medium and hard keep 75-85%, 90-105% and 105-130% of your strength |
| `&seed=N` | Replay a map; without it every match gets a fresh map and start position |
| `?map=rivers\|islands` | Map type, overriding the saved menu pick (default Rivers) |
| `&speed=N` | Game speed multiplier |
| `&autoplay=1` | A bot plays your side; `&bot=easy\|medium\|hard` sets its difficulty (default `hard`) |
| `&watch=1` | Watch bots play every side (implies `autoplay`): no fog, every unit shown, no orders; the top bar names who plays each side (neural net or scripted bot, its level, Age and population, and the net's strength as a share of Blue's) |
| `?autotour=1` | Whole tournament on autopilot |
| `?level=relaxed\|normal\|hard` | Tournament difficulty, overriding the saved menu pick |
| `?timeLimit=0..120` | Override the saved time limit in whole minutes; 0 = unlimited, default 25 |
| `?noTimeLimit=1\|0` | Legacy override: 1 = unlimited, 0 = 25 minutes; `timeLimit` takes precedence |
| `?touch=1` | Force the touch layout |
| `?stats=off\|on` | Exclude/include this browser in optional GA4 stats; saved across visits, separate from the player's consent choice |
| `&fps=N` | Frame cap, overriding Battery saver (default 60, or 30 with Battery saver on; redraws at 10 FPS while paused or on the result card, with immediate camera/selection updates) |
| `&quality=balanced\|high\|ultra` | Graphics preset |

`window.__app` exposes the live game for debugging. Try `?round=1&seed=1` for the starting village,
`?round=2&seed=3&autoplay=1&speed=8` to watch two bots race through the eras, and `?round=3&seed=1&touch=1` for the
phone layout.

For a custom deadline, use `?round=1&timeLimit=60` for a one-hour quick match or `?round=1&timeLimit=0` for no limit.
For four-team play, try `?mode=kingdoms&seed=3`, or add `&map=islands&autoplay=1` to watch four bots.

## Deploy (Docker)

```
docker compose up -d --build     # nginx image on http://localhost:8080/ (AOE_PORT=9000 to change)
```

The image is static files only (`index.html`, `buildings.html`, `ages.html`, `styles.css`, `favicon.svg`, `manifest.webmanifest`, `icons/`, `src/`, the two
three.js folders the import map uses) behind nginx, with a healthcheck. Plain `docker build -t aoe-knockout .`
builds the same image.

## Deploy (GitHub Pages)

`.github/workflows/pages.yml` publishes the game to https://ggrocco.github.io/age_of_knockout/ on every push to `main` (or
by hand from the Actions tab). It runs `npm test`, assembles the same files as the nginx image (`scripts/build-site.sh`),
checks they start in Chromium, Firefox and WebKit (`test/tools/browser-smoke.js`) and deploys them with GitHub's Pages
actions, so a build that does not start in a browser is never published. One-time setup: **Settings > Pages > Source: GitHub Actions** (the repository must be public,
or on a plan that allows Pages for private repositories). Pages caches files for 10 minutes, so the workflow serves
`styles.css` and `src/` from `v/<content hash>/`, as the Docker image does; a new deploy reaches players within
about 10 minutes and never mixes old and new modules.

## CI (GitHub Actions)

`.github/workflows/ci.yml` runs on every pull request and every push to `main`:

- **Tests**: `npm test` and the `test/bot-sim.js 12` bot-vs-bot check.
- **Browser**: `test/tools/browser-smoke.js` loads the site exactly as Pages serves it (sub-path and all) in Chromium,
  Firefox and WebKit (Safari's engine). It plays into a tournament round, wins it so the bracket is simulated in the
  Worker, starts a quick match, Kingdom Conquest, an islands map and the touch layout, opens both design pages, and
  fails on any console error, uncaught error or missing file. Locally:
  `bash scripts/build-site.sh _site && node test/tools/browser-smoke.js _site chromium`.
- **Lint**: `npm run lint` (ESLint, `eslint.config.js`).
- **Security**: `npm audit` (fails on moderate or worse) and `npm audit signatures`; on pull requests, GitHub's
  dependency review blocks newly added vulnerable dependencies.

`.github/workflows/codeql.yml` runs CodeQL security analysis on the JavaScript and the workflow files on the same
events and once a week; findings show under **Security > Code scanning**.

## CI (Jenkins)

`Jenkinsfile` runs the unit tests (JUnit report), `test/bot-sim.js 12`, then builds the nginx image and smoke-tests
it (page, CSS, JS and both three.js import-map paths served with the right content type). Everything runs in Docker,
so the agent needs only the docker CLI with a reachable daemon (e.g. Jenkins in a container with
`/var/run/docker.sock` mounted and the docker CLI installed) and the JUnit plugin. Nothing is pushed or deployed.
Same tests without Jenkins:

```
docker build --target test -t aoe-knockout-test . && docker run --rm aoe-knockout-test
```

## Contributing

Issues, ideas and pull requests are welcome and much appreciated! Age of Knockout is a one-person project made just
for fun, so please expect slow replies and reviews. Contributor and agent notes are in `AGENTS.md`.

## Status

Rules, AI and bracket are covered by headless tests and bot-vs-bot runs; the renderer and UI were checked with
browser screenshots and scripted events. Feel, balance and fidelity to the original have not been judged by a human
player. `progress.md` records rulings, known gaps and deferred issues; design specs and plans are in
`docs/superpowers/`. Contributor and agent notes are in `AGENTS.md`.

Villagers and ships update their appearance when their owner advances: civilian workwear and safety gear, sailing craft, powered vessels and AI Future hulls. Their roles and stats stay the same. Fishing Ships are the first boats available; transports and warships follow in Bronze.
