# Data tables

Unit **combat and cost stats** (HP, attack, range, train time, cost) are now verified against the
openage project's reverse-engineered AoE1 manual data
(`doc/reverse_engineering/unit_stats/unit_stats_aoe.csv`, "copied from the original game manual of
Age of Empires I"). Building stats, the Slinger, Spearman, age-up costs and all AI-Future content
have **no entry** in that source and remain **unverified approximations** from memory.

Ruling deviations from the spec's content list (recorded in `progress.md`):
- Farm added (food economy needs a renewable source).
- Unit spacing is approximate. Workers prefer open routes and separate places to stand, but units can still
  pass through one another or share the only accessible spot. The pathfinding costs are specific to this game.
- Wonder requires Bronze Age (spec's round setup starts players rich; original needs Iron).
- Catapult trains at the Government Center (no Siege Workshop in the subset).
- Kings are scenario-only and not trainable. Regicide retains its original 120 HP / 2 melee armor. Standalone
  **Kingdom Conquest** overrides kings to 250 HP and villager armor (0/0): ten times a villager's base durability.
  This mode's automatic castle shelter, empire inheritance, merged ages/technology, and eight-step building territory
  are invented rules. Completed buildings (including Farms, Mines, walls and coastal Docks) claim dry land; water and
  shallows stop expansion, and equal-distance opposing claims are neutral. The last civilization wins, or territory
  then existing score decides the deadline; exact ties draw. These rules do not change tournament Regicide.
  Captured assets retain health/food fractions and paid queue progress, completed research is unioned once, and
  inherited population may exceed the normal cap without permitting new training above that cap.
  Four-player maps and replenishment have quarter-turn symmetry; live ore caps double, and each new patch receives
  one sixth of an exhausted patch's initial reserve, keeping the quartet's total at the existing two-thirds decay.
- Human match deadlines are a game setting: 0–120 whole minutes (default 25 in every mode/difficulty); 0 disables
  the score deadline. This replaces the fixed 20/25/40-minute human caps and is not an AoE1-derived rule. Off-screen
  bracket matches retain those finite caps; Wonder and relic countdowns keep their normal durations.
- Opponent difficulty adapts to the human (`src/ai/learned/pacer.js`), unlike AoE1's fixed AI levels: an Easy,
  Medium or Hard opponent keeps its status (stockpile plus everything built, trained, researched and aged into, at cost,
  from the start) at 75-85%, 90-105% or 105-130% of the human's. It does so with its own work rate (0.25x to 2x: a
  handicap below 1 and a bonus above it, which AoE1's AI never gets) and its economy and army size goals (0.6x to
  1.6x). Relaxed keeps its fixed half-speed handicap; off-screen bracket matches are unchanged.
- The population ceiling rises with the age instead of AoE1's fixed 50: houses (+4) and Town Centers (+10) raise the
  cap up to `AGE_POP_LIMIT` in `ages.js` (Stone 50, Tool 65, Bronze 80, Iron 100, Medieval 120, Age of Sail 140,
  Industrial 160, Modern 180, AI Future 200). Not an AoE1 rule; the later eras have no AoE1 counterpart.
- A villager pulled off gathering or another build to construct something goes back to that job when it is done
  (unfinished buildings newest first, then its resource); AoE1 builders go idle after anything but a Farm. A finished
  Farm or Mine is still worked by its builder, after any unfinished buildings in the chain.
- **Repair** (`REPAIR_COST`, `repairCost` in `buildings.js`; `doRepair` in `src/sim/orders.js`, `repairBuilding` in
  `src/sim/game.js`): villagers put a finished building's lost HP back at the speed they would build it (one villager
  restores full HP in the build time, crews scale like construction), paying half the build cost for full HP, bit by bit
  and in proportion to the HP restored. When a resource the building costs runs out, the repair stops there. Rate and
  cost are invented (AoE2-style) and not checked against AoE1. Any finished building can be repaired except Farms and
  Mines, which right-click gathers instead (the `repair` command itself accepts them).
- **Damage slows production** (`workSpeed`, `DAMAGED_MIN_SPEED` in `buildings.js`): a damaged building trains and
  researches at `hp / maxHp` of its normal speed, never below 25%, back to full once repaired. Invented; AoE1 has no
  such rule. Repairing, Farm/Mine gathering, tower fire and the player-wide age-up are not slowed.
- The Wonder does not count toward the age-up building requirement (flagged `extra`, like the Farm): it is a
  victory building, so leaving Bronze needs only the Government Center.

## Deviations from the verified AoE1 unit stats

The stat pass kept the game's own age placements and a few balance choices rather than copying AoE1
exactly:
- **Unit age placements kept.** AoE1's manual puts e.g. the Horse Archer in Age IV (Iron); this game
  keeps it in Bronze, and keeps the Swordsman line in Iron and the Hoplite in Bronze. Only the
  combat/cost numbers were reconciled, not the tech-tree tier.
- **`swordsman` uses AoE1 *Legion* stats (160 HP / 13 atk).** The bronze Hoplite is authentically
  elite (120/17), so the iron unit was mapped to the top of the swordsman line (Legion) to stay
  relevant — tankier where the Hoplite hits harder — instead of becoming a downgrade.
- **Catapult range (9) kept as the one deviation.** AoE1's manual gives range 12; it stays 9 so the
  invented future **Railgun** (range 11) still out-ranges it. Attack (50 → 60) and cost (→ 180 wood /
  80 gold) were corrected to the manual values.
- **Swordsman cost kept at 60 food / 40 gold.** It uses AoE1 Legion's HP/attack/train time, but
  Legion's own cost (35 food / 15 gold) assumes the full AoE1 upgrade investment; the higher cost is
  kept so a 160-HP unit isn't dirt cheap before techs exist.
- **Spearman and Slinger are not AoE1 units** (no manual entry); left at their from-memory values.
- **Unit sight** largely kept at the from-memory values rather than AoE1 LOS, to avoid destabilising
  vision/aggro; only Scout (10 → 8) and the ranged units were nudged toward their LOS.
- **Reload times not reconciled.** The sim uses per-class attack cooldowns (archer 40 / siege 80 /
  other 30 ticks), not AoE1's per-unit reload times (e.g. Bowman 1.4 s = 28 ticks, Scout 0.9 s = 18,
  Catapult 5 s = 100). Kept class-based to preserve the cooldown model and its test; a known fidelity gap.
  Three invented era units override the class default with their own `cooldown`: the Machine Gunner (12 ticks, rapid
  fire), the Armored Train (20 ticks) and the Tank (40 ticks).

## Combat model (melee/pierce armor + attack type)

Units now carry `atkType` (`melee`/`pierce`), `marmor` (melee armor) and `parmor` (pierce armor)
instead of a single `armor`, matching the openage AoE1 damage model
(`doc/reverse_engineering/game_mechanics/damage.md`). Values come from the CSV's `Att. Type`,
`M. Arm` and `P. Arm` columns (e.g. Hoplite melee armor 5, Horse Archer pierce armor 2, and AoE1 siege
`Att. Type = M`, so Catapult deals *melee* damage). Damage is
`max(1, max(0, atk − matchingArmor) + bonusVsClass)`.

Deviations / designed choices (not 1:1 from the manual):
- **Buildings carry melee armor 3 / pierce armor 8**, replacing the old flat "buildings take 0.5×
  from non-siege" rule. Effect: archers (pierce) barely scratch buildings; melee and siege damage
  them normally. The uniform value is a game simplification (AoE1 varies armor per building/tower).
- **Spearman gets +8 attack vs cavalry.** The Spearman is not an AoE1 unit, so this anti-cavalry
  bonus is a game-design choice (it gives the game's own counter unit a role), recorded here.
- **Scout gets +5 attack vs infantry.** Sourced from AoE1's Cavalry line, whose manual entry reads
  "+5 attack vs. infantry" (the Scout is this game's only `cav`-class melee unit).
- The invented Future units get designed armor split values (Mech 5/3, Drone 0/1, Railgun 0/0) and
  attack types (Railgun = pierce), with no AoE1 source.

## Technologies (`techs.js`)

Researchable upgrades were added so the Market and Government Center (which previously only counted
toward age-up) have a purpose. The *mechanic* — research at a building, apply a global effect — is the
AoE1 model; the military tech names echo AoE1's Storage Pit / Government Center tiers. **openage's docs
do not contain a clean AoE1 tech tree**, so the specific costs, research times and placements are
game-tuned designed approximations, not sourced values:
- Storage Pit, at least one per era (weapons and armor for that era's units):
  - Stone: **Hide Armor** (+1 pierce armor, infantry and ranged foot units; echoes AoE1's Leather Armor).
  - Tool: **Bronze Weapons** (+2 attack, infantry/cavalry), **Bronze Shields** (+1 melee & +1 pierce armor,
    infantry).
  - Bronze: **Iron Weapons** (+2 more, requires Bronze Weapons), **Scale Barding** (+1 melee & +1 pierce armor,
    cavalry; echoes AoE1's Scale Armor for cavalry).
  - Iron: **Steel Weapons** (+2 more, requires Iron Weapons).
  - Medieval: **Plate Armor** (+2 melee & +1 pierce armor, infantry/cavalry).
  - Age of Sail: **Paper Cartridges** (+1 attack, ranged foot units: the `archer` class, which also holds
    Musketeers, Riflemen, Machine Gunners and Drones).
  - Industrial: **Rifled Barrels** (+1 more, requires Paper Cartridges).
  - Modern: **Composite Armor** (+2 melee & +2 pierce armor, Tanks).
  - AI Future: **Nanoweave Plating** (+1 melee & +2 pierce armor, infantry, cavalry, ranged foot units and Tanks).

  Steel Weapons onwards have no AoE1 counterpart: invented. Siege is never upgraded at the Storage Pit.
- Government Center: **Ballistics** (+1 range, archers & siege).
- Market: **Woodworking** (+25% wood gather), **Gold Mining** (+25% gold gather).

Costs are deliberately mixed across resources (not gold-only) so researching does not starve age-ups.
Effects apply once per unit (at spawn and when a tech completes for already-built units).

## Invented content (AI Future)

The **AI Future age** (the 5th age, after Iron) and the units **Combat Drone**, **Mech Walker** and
**Railgun** are invented for this game; they do not exist in the original Age of Empires I. Drones are
trained at the Airfield (a Modern Age building; the Archery Range until 2026-10-24), Mech Walkers at the Barracks and Railguns at the Government Center.
Their costs and stats are guesses like the rest of the table, as is the age-up cost (1200 food,
1200 gold, 300 stone, 60 s).

## Invented content (historical eras)

Four eras sit between Iron and AI Future: **Medieval Age, Age of Sail, Industrial Age, Modern Age**
(`ages.js`; the sail era is titled "Age of Sail", never "Sail Age"). Like AI Future they are not part of Age of
Empires I, and every number below is an invented, game-tuned approximation (spec:
`docs/superpowers/specs/2026-10-19-era-chain-design.md`).

- **Age-up costs** escalate from Iron: Medieval 1100 food / 200 wood / 900 gold (50 s), Age of Sail 1200/400/1000/100
  stone (55 s), Industrial 1400/400/1100/200 (60 s), Modern 1600/0/1300/300 (65 s). **AI Future was raised** from
  1200 food / 1200 gold / 300 stone (60 s) to 1800/1500/400 (70 s) so it stays the most expensive.
- **Units**: Knight (cavalry, Stable), Crossbowman (ranged, Archery Range), Trebuchet (siege, Castle) in Medieval;
  Musketeer (ranged, Barracks) and Cannon (siege, Castle) in the Age of Sail; Rifleman (ranged, Barracks) and Field
  Artillery (siege, Factory) and the Armored Train (armored, Railway Station) in Industrial; Machine Gunner (ranged, Barracks) and Tank in Modern. Gunpowder infantry use
  the `archer` class (ranged, pierce damage).
- **`armor` class** (label "Armored") holds only the Tank and the Armored Train, so the ancient class-based rules skip it: Bronze/Iron
  Weapons (inf/cav), Bronze Shields (inf) and the Spearman's +8 vs cavalry do not apply. Ballistics (+1 range,
  archer/siege) does apply to the new gunners and siege; the Railgun keeps the longest siege range.
- **Buildings**: the **Castle** (Medieval, 1200 HP, melee/pierce armor 6/10) trains Trebuchets and Cannons and is the
  building you need to leave the Medieval Age; the **Factory** (Industrial) trains Field Artillery and Tanks and is
  needed to leave the Industrial Age.

## Invented content (gate buildings)

AoE1 asks for two buildings of your current age to advance, but this game's tables gave Bronze, Medieval and Industrial
one each and Iron, Age of Sail and Modern none, so from Bronze on most age-ups had little or nothing to build. Nine
buildings were added so that every age but AI Future has exactly two of its own, and `ageUpNeed` is now 2 for every age
(`ageBuildings` in `sim/commands.js`; the Wonder, Farm, Mine, Tower and Wall still never count). All are invented,
game-tuned guesses; only the Temple, Academy and Siege Workshop exist in AoE1, where they are Bronze Age buildings (the
Academy trains Hoplites and the Siege Workshop siege there; here they train nothing).

| Age | Building | Cost (wood/gold/stone) | HP | Build | Upgrade (cost food/wood/gold, time) |
| --- | --- | --- | --- | --- | --- |
| Bronze | Temple | 150/0/50 | 400 | 45 s | Sacred Harvest: food gathering x1.2 (0/120/80, 40 s) |
| Iron | Academy | 175/50/0 | 450 | 50 s | Phalanx Drill: infantry +20 HP (120/0/80, 45 s) |
| Iron | Siege Workshop | 200/0/50 | 450 | 50 s | Torsion Engines: siege +10 attack (0/150/120, 50 s) |
| Medieval | University | 200/100/50 | 600 | 55 s | Masonry: stone gathering x1.25 (100/100/0, 40 s) |
| Age of Sail | Arsenal | 200/50/100 | 600 | 55 s | Bayonets: `archer` class +2 melee armor (150/0/120, 50 s) |
| Age of Sail | Trading Company | 250/100/0 | 500 | 55 s | Colonial Trade: gold gathering x1.2 (200/150/0, 45 s) |
| Industrial | Railway Station | 250/100/100 | 700 | 60 s | Railways: every unit's speed x1.1 (200/0/200, 55 s); trains the Armored Train |
| Modern | Power Plant | 200/150/150 | 800 | 60 s | Electrification: all gathering x1.1 (250/0/200, 55 s) |
| Modern | Airfield | 250/200/100 | 800 | 65 s | Air Support: `armor` and `siege` classes +30 HP (200/0/250, 60 s) |

Two new tech effect shapes support them: `hp` (adds to a unit's max HP and current HP) and `speedMul` (multiplies its
speed). Death Match still starts in the Iron Age, so both players now build an Academy and a Siege Workshop before
their first age-up.
- **Death Match** starts both players in the Iron Age (20000 of every resource), so it is the round where these eras
  are played.

## Invented content (Armored Train)

The **Armored Train** (Industrial Age, trained at the Railway Station) is invented; AoE1 has nothing like it. It is an
`armor`-class unit, so Composite Armor, Air Support and Nanoweave Plating reach it and the old infantry/cavalry weapon
and armor upgrades and the Spearman's bonus do not. Stats: 220 HP, 8 pierce attack every 20 ticks (8 damage per
second), range 6, armor 3 melee / 4 pierce, speed 1.3, sight 8, cost 120 food / 80 wood / 120 gold, 45 s. It arrives
an Age before the Tank and is weaker than it (Tank: 240 HP, 11 damage per second, 4/6 armor, speed 1.8) but fires
more often, so it suits clearing infantry. There are no rails: it drives over open ground like any other unit. Its
look follows the owner's era: a steam locomotive in Industrial, an olive-drab diesel in Modern, a hovering maglev in
AI Future.

## Invented content (defences)

The **Tower** and the **Wall** (`defences.js`, entries in `buildings.js`) are invented for this game; AoE1's own
towers and walls are not modelled and nothing here comes from the openage data. Every number is a game-tuned guess.

- **Era scaling.** `addBuilding` gives a new defence the stats of its owner's era (`defenceStats(type, owner age)`).
  When the owner advances, `refreshDefences` (`src/sim/defence.js`) upgrades every existing tower and wall of theirs in place:
  same HP fraction against the new `maxHp`, a tower takes the new attack fields, and an unfinished one keeps its build
  `progress` and finishes at the new `maxHp`. Ages before Tool (only reachable by
  calling `addBuilding` directly, since the `build` command needs the Tool Age) use the Tool row.
- **Tower**: 40 wood + 120 stone, 2x2, build time 40 s, sight 10, Tool Age. Armor is the default building 3 melee / 8 pierce.
  Sight 10 (not 8) so the range-9 Modern and AI Future towers can see, and so shoot, to their full range in every
  direction: vision is centred on `floor(centre)`, half a tile off the middle of the 2x2.
  The attack stats are copied onto the building entity (`atk`, `atkType`, `range`, `cooldown`, `splash` (0 when none),
  `bonus: null`, `cd: 0`) under the same names a unit uses, so the shooting code can reuse the unit damage helpers.

  | Era | HP | Attack | Range | Cooldown (ticks) | Splash |
  |---|---|---|---|---|---|
  | Tool | 125 | 3 pierce | 5 | 40 | none |
  | Bronze | 160 | 4 pierce | 6 | 40 | none |
  | Iron | 220 | 7 pierce | 7 | 40 | none |
  | Medieval | 280 | 9 pierce | 7 | 40 | none |
  | Age of Sail | 340 | 16 melee | 8 | 60 | 0.8 |
  | Industrial | 380 | 4 pierce | 7 | 12 | none |
  | Modern | 440 | 26 melee | 9 | 50 | 1.0 |
  | AI Future | 500 | 18 pierce | 9 | 20 | none |

- **Wall**: 5 stone per 1x1 segment, build time 6 s, sight 2, Tool Age, armor 4 melee / 10 pierce (arrows barely scratch it;
  melee and siege do the work). No gates. HP by era: Tool 120, Bronze 200, Iron 300, Medieval 400, Age of Sail 450,
  Industrial 500, Modern 650, AI Future 800.
  Placed as a line (`wall` command, from `lineTiles`: up to 64 tiles, snapped horizontal, vertical or diagonal): every free
  tile is paid for and placed in order, tiles you cannot build on (a tree, a building, another foundation, water, fog) are
  skipped without charge, and the line stops at the first segment you cannot pay for. An unfinished segment (foundation) does not block movement, it only
  reserves its tile; a finished one does, and a unit standing on it is moved to the nearest free tile.
  Walls (only) may stand on the map's outermost row and column, so a line can reach the edge and close it; every other
  building keeps one tile off it.
- **No pockets** (invented; AoE1 lets you trap units): no building or wall may be placed where it would cut off a region of
  open ground under `POCKET_TILES` = 25 tiles (`sealsPocket` in `sim/commands.js`; a wall foundation counts as the wall it
  becomes), so a unit can never be boxed in between buildings. Larger enclosures, like a walled base, are allowed.
- **`extra: true`** on both (like the Farm and Wonder): neither counts toward the age-up building requirement.
- **Elimination and score.** Neither trains units, so neither keeps a side alive (`isEliminated` ignores them). A finished Tower
  adds to the building score like any building; Wall segments do not, so spamming walls cannot win a time-cap tiebreak.
- The `hp` on the `BUILDINGS` entries is the Tool-era value (the build menu and tooltip still show it); the entity's `maxHp` is
  the era value above.

## Invented content (Farm eras)

AoE1's Farm holds a fixed amount (its Domestication / Plow / Irrigation techs add food per farm; not checked against the
openage data, and none of them is modelled). Here the Farm instead scales with its owner's era, like the Tower; every
number is a game-tuned guess (`FARM` in `farms.js`).

- `addBuilding` gives a new Farm its owner's era `amount` and sets `maxAmount` to it. When the owner advances,
  `refreshFarms` (`src/sim/game.js`) grows every Farm of theirs to the new capacity, keeping the fraction of food left
  (`amount / maxAmount`); an unfinished Farm is full, so it starts full.
- `rate` multiplies the food gather rate of a villager working a Farm (`orders.js`), read from the owner's era at gather
  time, so it needs no refresh. It stacks with `gatherMult` and `workRate`. Berries and Mines are not affected, and the
  carry load (10) is unchanged, so a faster Farm shortens the work part of each trip, not the walk.
- The Stone row keeps the Farm's old fixed 400 food at normal speed.

  | Era | Food held | Work speed |
  |---|---|---|
  | Stone | 400 | 1x |
  | Tool | 500 | 1.1x |
  | Bronze | 600 | 1.2x |
  | Iron | 750 | 1.3x |
  | Medieval | 900 | 1.4x |
  | Age of Sail | 1050 | 1.55x |
  | Industrial | 1250 | 1.75x |
  | Modern | 1500 | 2x |
  | AI Future | 1800 | 2.4x |

### Food sources and Market purchases

- Sheep and deer spawn symmetrically near each start on both map types. They graze between short walks on open land.
  Sheep stay within two tiles of their spawn and deer within 3.5. Villagers follow them until harvesting starts.
  Sheep hold 75 food and gather at 1.15× the berry rate. Deer hold 135 at 1.5×. After 20 seconds of grace from the
  first gathering tick, sheep and deer carcasses decay at 0.25 and 0.5 food per second, respectively. These values
  and the simplified harvesting behavior are specific to this game.
- Auto-reseed is a player-wide toggle on finished Farms. At depletion, it spends the normal Farm cost to refill
  the Farm to its current capacity in place and keep its gather orders. This is instant. With the toggle off or
  insufficient wood, the empty Farm is removed.
- Any finished Market can convert 130 gold to 100 food instantly at a fixed price. This action is separate from
  Market research and does not count as villager gathering.

## Invented content (ore patches and the Mine)

AoE1 has no Mines, no rocky ground and no resource respawn; all of this is invented for this game and every number is an
untuned placeholder. Nothing here comes from the openage data.

- **Ore patches** (`map.js`, `ore.js`): map tiles 2 (gold vein) and 3 (quarry), placed with their 180-degree mirror or not
  at all. Per map: one 4x3 gold patch 12-16 tiles from each start (reserve 1500), plus mid-map patches 20-34 tiles from
  the first start (two 5x4 gold, reserve 3000, and one 5x4 stone, reserve 2500), each ringed by 5 richer loose piles
  (1200 gold / 900 stone). Tile values are fixed (2 gold vein, 3 quarry); only patch ids come from a counter
  (`game.nextPatchId`), so a patch id is never reused.
- **Mine** (`buildings.js`): Tool Age, 100 wood + 50 stone, 2x2, build time 30 s, 150 HP, sight 3, `extra: true` (does not
  count toward an age-up), `ore: true` (it can only be placed on a patch tile of any kind). `gatherType` and `amount` are
  copied from the patch the Mine stands on, not the building table. Villagers gather from it like a Farm, but every Mine
  on a patch shares that patch's `reserve` (`drawFrom` in `ore.js`).
- **Exhaustion**: when a reserve reaches 0 every Mine and foundation on the patch is removed (a foundation is lost with no
  refund), its tiles revert to land, and a new mirrored pair of that kind spawns, each new patch holding
  `floor(startReserve / 3)` of the drained patch's starting reserve (the pair holds 2/3 of it, so the map thins out):
  home gold 1500 -> 500 -> none, mid gold 3000 -> 1000 -> none, quarry 2500 -> 833 -> none. No respawn when that third
  is under `RESPAWN_MIN` (400), and none past the kind's cap, `PATCH_CAP` = 8 gold and 4 stone patches alive (per kind,
  so gold can't crowd out the quarries).
- **Pile respawn** (`ore.js`): every 30 s, if a kind's loose piles hold under 25% of its starting total and 120 s have
  passed since the last respawn, a mirrored 2x2 block of piles appears on each side (800 gold / 600 stone each), more than
  13 tiles from either start and more than 8 from the map centre (the relic shallows), never on a loose relic, and
  only where a tile beside each block is reachable on foot from a Town Center (a 4-neighbour flood through land and ore
  ground, blocked by water, resources and buildings). Respawned patches also avoid loose relics.
- **Bot** (`ai/bot.js`): digs Mines only on patches in its own half that its villagers can reach (computed once on the
  bare map), when its loose piles of that kind run out.
- **Look** (`render/arch/mine.js`): the Mine varies by era to satisfy the architecture invariants (distinct per era, team
  colour, footprint, height cap); the wheel and the cart animate while it is finished.

## Invented content (water, the Dock and ships)

AoE1 has Docks and ships, but this game's water, rules and numbers are its own: invented, game-tuned approximations,
none checked against the openage data (deviations from AoE1 listed where there is a counterpart).

- **Map** (`map.js`, 112 tiles since 2026-10-29, was 96): a navigable river (5-7 tiles wide) runs edge to edge between
  the starts, through **shallows** (tile 4) over the centre (the relic spots, kept dry) and at a ford on each half;
  past each ford it opens into an estuary lake, and each player has a home bay, a channel from the river to a lake
  whose edge is 17-20 tiles from the start. 1-3 small ponds remain. About 9% of the map is water or shallows. Shallows
  are walked by soldiers and sailed by ships; nothing is built or placed on them. AoE1's shallows let land units cross
  but not ships.
- **Fish**: mirrored shoals of 300 food on open deep water (all eight neighbours wet, 3 tiles apart): 4 in each home
  bay, 3 in each estuary, up to 3 along each half of the river. AoE1 fish hold 250 (shore) to 400 (deep).
  A fished-out shoal comes back full (300) on the same tile 120 s after it was emptied (`fish.js`; it waits while a ship
  is on that tile), so fish never run out. Invented: AoE1 fish do not come back.
- **Dock** (`buildings.js`): Stone Age (as in AoE1), 100 wood, 3x3, 35 s, 600 HP, sight 6, `extra: true` (never counts
  toward an age-up), `naval: true`. It stands wholly on deep water with free ground and free water along its sides
  (`atShore` in `commands.js`). It trains every ship and takes only the Fishing Ships' food; villagers never drop there.
- **Ships** (`units.js`, `naval: true`): War Galley (Bronze, 135 wood 30 gold, 200 HP, 8 pierce, range 6, armour 0/3,
  speed 2.0; modelled on AoE1's War Galley), Fishing Ship (Stone, 75 wood, 75 HP, no attack, carries 15 a trip; AoE1's
  Fishing Boat is Stone Age, 50 wood), Frigate (Age of Sail, 200 wood 100 gold, 360 HP, 20 melee splash 0.8, range 7) and
  Destroyer (Modern, 150 wood 200 gold, 520 HP, 30 melee splash 1, range 8, speed 2.4). Warships are class `ship`
  ("Warship"); the Fishing Ship is `civ`. Cannon-armed ships use melee attacks, like the siege guns, so they hurt
  buildings. Ships keep one look in every era. No trade ships or ship upgrades yet.
- **Transport Ship** (`units.js`, `carries: 8`): Bronze Age, 150 wood, 150 HP, armour 0/4, speed 2.1, unarmed, class
  `transport`. AoE1 has a Light Transport (Tool Age, 5 aboard) and a Heavy Transport (Iron Age, 10): here there is one.
  Boarding (`board` command, `doBoard`): units walk to the transport (an idle one sails to the shore nearest them, or
  to one a boarder can walk to if they can't reach it) and go aboard, out of sight: they take no orders, can't be
  targeted and give no sight, but count for population and for staying in the game. Unloading (`unload`, `doUnload`):
  the transport sails to the water beside the shore nearest the target (ground walkable from the target when it is
  ground) and puts everyone on the free ground there; relic carriers go on to store their relic, the rest walk on to
  the target. A sunk transport kills everyone aboard (the attacker gets the kills); a relic aboard washes up on the
  nearest free land.
- **Island maps** (`map.js`, `mapType: 'islands'`, chosen in the menu or with `?map=islands`): open sea with a home
  island round each start (radius 20 +/- 4, wobbly coast) and a central island (radius 11.5 +/- 2.5, its own mirror
  image) holding the 5 relic spots and mirrored rich piles (4 x 1200 gold, 3 x 900 stone pairs). No shallows: no
  ground at all joins two islands (generation retries otherwise), lagoons cut off from the open sea are filled in, and
  each home island gets 4 extra woodlines (the sea takes the rest of the map's forests). Fish: up to 6 shoals off each
  home island, 2 round the centre. The home gold patch is there; the mid-map ore patches are not.
  Each home island must hold enough to climb four Ages (Stone to Medieval) without leaving it, with half again to
  spare, or generation tries another layout (`homeBudget` / `climbCost` in `map.js`, from the data tables): the four
  age-ups, the two cheapest gate buildings of each Age left, 20 villagers and their Houses, a Dock and a Transport Ship,
  and Farms (wood, at Stone Age capacity) for the food the berries don't cover. Today that is 4400 food, 1690 wood,
  2150 gold, 200 stone; a home island holds at least 1200 food (berries), 7100 wood, 4700 gold and 1800 stone.
- **Bot on islands**: before it has a Transport Ship it keeps only 6 soldiers (nobody can land before then), builds its
  Dock from the Stone Age (ahead of the age-up reserve) and its transports (`transports`: relaxed and
  easy 1, medium and hard 2) before any warship. Attack waves sail as one convoy to the shore nearest the enemy Town
  Center. In the relics round it sends a squad of up to 5 to the central island and ferries relic carriers home.
  On a river map none of this changes anything: everything is one land mass.
- **Reach** (`orders.js` `canHit`): a ship can target what lies within its range of open water; a soldier can target a
  ship within its range of walkable ground, so on deep water only ranged soldiers hit it, and in the shallows anyone
  can. Towers shoot ships like any unit. Ships never breach walls.
- **Elimination** (`rounds/index.js`): ships don't keep a side in the game (AoE1's last-boat hunts); a Dock does, as a
  building that trains units.
- **Bot**: from the Stone Age, once it has six free villagers and the next age-up stays affordable, it builds one Dock in
  its home bay (on its side, within 30 tiles, beside ground it can walk to), sending a villager to look if the bay is
  still unexplored. It trains the newest warship up to `fleet` (relaxed 1, easy 2, medium 3, hard 4; two more once it
  sees enemy ships) and, from the Stone Age, `fishers` Fishing Ships (2, 2, 3, 4). Warships attack the nearest target
  they can reach, enemy ships first; while a land wave is on, idle ones sail between the enemy's bay and their own Dock.
  It never sends soldiers after ships. The Wonder round skips the navy.

2026-10-30: Dock and Fishing Ship unlock in Stone, before Bronze transports and warships. Fishing Ship retains the invented 75 wood cost and existing stats. Era visuals now include civilian workwear and role-preserving ship designs; these do not change simulation stats.
