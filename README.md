# Thugrats

A browser roguelite auto-shooter (Megabonk / Azeroth Survivors style) where every
hero is a baby with a criminal trope and one signature mechanic:

| Hero | Identity | Meter → Signature move |
| --- | --- | --- |
| **Lenny "Nickles"** | The Boss: money and crew | **Buy In**: gold fills toward a price; spend it for a permanent damage stack (price ×1.5 each time) |
| **Tiny Tony Two-Fists** | The Brawler: no guns, ever | **Rage** (+dmg) → **Berserk**: Meltdown stomps + 6 s of wall slams |
| **Boom-Boom Bianchi** | The Fuse | **Fuse** (chain links, +blast dmg) → **Big Red Button**: every charge on the map blows |
| **Lucy "The Ghost"** | The Assassin | **Shadow** (cashed Marks, +crit dmg) → **Vanish**: Cloak + strike every Marked thug |
| **Babyface Moretti** | The Professional | **Focus** (not getting hit, +crit) → **Deadeye**: 4 s of rapid guaranteed crits |
| **Professor Pudding** | The Mad Scientist | **Eureka** (status reactions) → **EUREKA!**: +50% Recharge, every reaction MEGA |
| **Vinnie "Wheels" Russo** | The Getaway Driver: speed is damage | **Momentum** (fills while moving, drains when you stop or get hit; +speed, +dodge at full) → **Sonic Boom**: a nova, then 5 s of Overdrive (full speed, contact damage) |

Each has 11–13 abilities, three 8-row talent trees and eight 5-piece gear sets (one per
map, each built around one of their abilities). The meter shows under your HP with what it's giving you right now; when it's full
it pulses **READY** and the signature move fires on its own (**Auto**, default) or when
you press **Ⓨ / F / ★** (**Manual**, set in the pause menu). The hideout's **Kit** tab
explains each hero: playstyle, meter, signature move, tips and good ability pairs.
Design notes: [docs/hero-identity.md](docs/hero-identity.md).

**Wheels** is built around moving. His level stat is +0.5% move speed, he has a **double
jump** (`airJumps` stat; Stunt Jump adds a third), and most of his damage scales with how
fast he's going (`pace`: (speed / 7)^0.8, ×0.6 standing still). His kit: Hubcap Toss
(boomerang), Shoulder Check (running into thugs), Stunt Jump (landing slams), Nitro,
Slipstream (fire trail), Oil Slick, Drift (sharp turns spray gravel), Afterimage, Tailwind,
Sideswipe, Tire Iron, Pit Crew (a mechanic that works faster with Momentum), Getaway Car
and Victory Lap (every full loop you run detonates). Talent trees: Momentum, Stunt,
Getaway. His sets live in `src/heroes/wheels/`. Move speed bonuses past +60% count half
(a soft cap in `src/game/stats.js`), so stacking speed can't run away. Online, the guest
gets its move speed in every snapshot (not just on change) so its prediction keeps up.

**Options (pause menu, saved with your settings):**
- **Ground effects: Show / Hide.** Hide stops the patches abilities leave on the ground (fire, gas, cement, slime, void...) from being drawn. They still slow, pull and burn exactly the same. It applies to patches cast from then on, so the ones already down fade out normally. Use it when a big area build (Det Cord's burning ground on every blast, say) drops the frame rate: stacked see-through patches are what cost frames on the GPU (at 2880×1800, ~200 overlapping fire patches took a frame from 6.5 ms to 80 ms), not their damage logic (about 1 ms a frame even at 5,000 zone hits a second).
- **Level-up cards: Instant / Stash.** In Stash mode, level-up cards wait instead of popping up, and a counter under the XP bar shows how many (`📦 12 upgrades stashed · G / Ⓧ`). Press **G** or **Ⓧ** (couch player 2: **Ⓧ** on their pad, or **U**) to open them all, back to back. Chest, boss and Black Market cards still come up right away. Each player has their own setting: couch players each get a row in the pause menu, and an online guest's setting goes to the host. Switching back to Instant opens any that are waiting.
- **Chest cards: Instant / Stash.** Same idea for chests: you still pay when you walk over one, but its loot pick waits in the same stash (🎁 tab). **G / Ⓧ** opens everything stashed. Switching one kind back to Instant opens only that kind.

**The HUD** is one plate at the bottom centre: a level medallion, HP with shield (light blue, after the HP fill), the hero's meter, XP with "N XP to level M", gold, next chest price (green when you can afford it), kills, contracts, and the five ability icons (hover one, or open the pause screen, for its upgrades). Stashed cards show as tabs on its top rim. The top left keeps the Crime Titans and co-op partners; top right the minimap. A map holds at most 8 chests (`MAX_CHESTS` in `src/game/run.js`): a new one pushes the oldest off.

Three.js (WebGL 2) + Vite. All art is procedural low-poly geometry, swappable for
Blender `.glb` files at runtime (see [public/models/README.md](public/models/README.md)).
Works on desktop and phones (portrait or landscape).

## Run

```bash
npm install
npm run dev
```

Abilities fire on their own; you move, turn the camera and jump.

| | Keyboard / mouse | Gamepad | Touch |
| --- | --- | --- | --- |
| Move | WASD / arrows | left stick | drag on the left part of the screen |
| Turn camera | Q / E, or drag the mouse | right stick | drag on the right part |
| Tilt camera (top-down ↔ third-person) | R / T, or drag the mouse up / down | right stick up / down | — |
| Zoom camera | mouse wheel, or − / = | LT in · RT out | — |
| Reset camera | C, or middle click | R3 | — |
| Jump | Space | A | JUMP button |
| Menus & cards | click, 1/2/3, R reroll, B banish | D-pad/stick + A, X reroll, Y banish, B back, LB/RB tabs | tap |
| Signature move (Manual mode) | F | Y | ★ button |
| Open stashed level-up cards (Stash mode) | G (couch P2: U) | X | — |
| Pause | Esc / P | Start | ❚❚ |

Jumping clears ground telegraphs and enemy shots if timed right, and lands you on
cars, dumpsters, crates, benches and slot machines, but it's not a safe spot: thugs hop
up after you (anything up to 1.8 m; small critters a bit less). Buildings and shipping
containers are too tall to hop. On maps with levels (The Heights, The Quarry, The Colosseum) you walk up ramps
and stairs onto decks and rooftops, walk under decks, and step off any ledge: there
is no fall damage. Shots are 3D: bullets leave from your height (downward shots from chest height,
so they clear the edge you stand on), tilt toward the thug they're flying at, only hit
thugs at their height and stop in walls, decks and ramps. On another level, abilities
only pick thugs you can actually see, so you never waste shots into the floor. Range
stays horizontal: being up high never shortens your reach.

**Camera tilt and zoom** (desktop / controller; touch keeps the fixed view). The camera orbits a point just ahead of
your hero: from ~74° (nearly top-down) to ~9° (over the shoulder), at ×0.4–×1.6 the default distance. Tilted low it
aims higher and further ahead, and pushes the fog back a little. If the camera would end up inside a building or the
ground it pulls in along its arm. Your tilt and zoom are saved with your settings.

**Camera see-through.** Two dithered cutouts keep the fight visible
(`src/game/seeThrough.js`):
- **Hero cylinder:** anything between the camera and your hero, low props included.
- **Area cutaway:** tall stuff (more than ~2 m above the floor you stand on) that
  hides the floor within ~7.5 m of you. That covers walls, roofs and the deck over
  your head. It clears on the camera's side and a little behind you. Decks clear in
  a full disc, so under the El you see the street all round.

Low cover next to you stays solid.

## Couch co-op (two players, one screen)

- **Add player 2:** plug in a second controller (press a button on it so the browser sees it). The hideout's **Play** tab shows **➕ Add player 2**. Pick player 2's hero (any unlocked hero except player 1's), then pick a map and difficulty as usual. **✖ Solo** takes player 2 out again. No second pad? Run `thugrats.p2()` in the console to get the button with player 2 on the keyboard.
- **Each hero is your own.** Player 2's hero uses its real save: talents, gear, start ability and planned build. At the end each hero gets its own hero XP, run log and gear drops. Rep is account-wide and paid once.
- **Controls.** Player 1: keyboard + first controller (also turns the camera, and pauses). Player 2: second controller, or the keyboard fallback:

| | Player 2 pad | Player 2 keyboard |
| --- | --- | --- |
| Move | left stick | I J K L |
| Jump | A | Right Shift |
| Signature (Manual) | Y | O |
| Cards: move highlight / pick | D-pad or stick left/right, A | J / L, Right Shift |
| Cards: reroll / banish | X / Y | U / O |

- **Level-ups:** XP is one shared pool and every hero levels together. Each player picks their own cards on their own panel at the same time; the game waits until everyone has picked.
- **Downed and revive:** at 0 HP a hero goes down (a ring on the floor). Stand next to them for 3 s to get them up at 30% HP, with 1 s of invulnerability. If everyone is down, the run ends.
- **Scaling:** with n heroes, thugs have ×(1 + 0.6·(n−1)) HP and spawn ×(1 + 0.35·(n−1)) as fast.
- **Camera:** frames every hero and zooms out as you spread (up to ×1.6); player 1 can still tilt and zoom, but not below ~26° or closer than fits the group. Past ~15 m apart, walking further from the group gets harder and stops at ~19 m, so nobody leaves the screen. The see-through cutout stays on player 1.

## Online co-op (2–4 players, over the internet)

No server and no accounts: browsers connect directly (WebRTC). Each friend plays on their own computer.

- **Host:** on the hideout's **Play** tab, pick your hero and press **🌐 Host online**. You get a **room code** (5 letters, e.g. `JTTHP`): send it to your friends (**Copy code** helps). When everyone shows up in the player list, click a map's difficulty to start.
- **Join:** pick your hero, press **🔑 Join**, type the code and press Enter. Upper or lower case and dashes are fine. You wait in the lobby until the host starts.
- **Each player brings their own hero:** your hero, talents, gear and planned build come from your own save. Two players can't take the same hero. At the end each player's own save gets their hero XP, run log, gear drops and Rep.
- **The host's unlocks pick the map:** the host chooses the map and difficulty from the maps the host's hero has unlocked.
- **Playing:** everything from couch co-op applies (shared XP, simultaneous picks, revives, scaling, tether). Your own hero moves the moment you press a key; teammates and thugs are drawn about 0.1 s behind the host. The menu doesn't pause an online game.
- **Disconnects:** if a guest drops or quits mid-run, their hero goes down. After 20 s it leaves the run and the thugs scale down to the players left. If the host leaves, every guest sees **Host left** and keeps the rewards earned so far (hero XP, Rep, gear drops). Rejoining a run in progress isn't supported yet: wait in the lobby for the next run.
- **Strict networks:** about 1 connection in 10 can't be made without a relay server, e.g. some office, school or mobile networks. The join tries twice, then says **couldn't connect**. If that happens, try another network (a phone hotspot often works).
- Dev: `thugrats.smoke({net: true})` (add `lag: true` for 120 ± 30 ms and 2% loss) and `thugrats.netTest()` test it all in one page; `thugrats.net.*` has the lobby helpers.

## Raids (challenge mode)

A raid is one long fight against a raid boss. There are two, on the hideout's **Play** tab under the maps: **⛓️ Raid: The Yard** (the Warden: stand and dodge) and **🚗 Raid: The Scrapyard** (the Snitch: a chase). Normal is always open; each harder difficulty opens once your hero has cleared any map on the one below it. Solo, couch co-op and online co-op all work (online: the host clicks the raid's difficulty, like a map's).

- **The Yard:** a round prison yard with high walls, smaller than the maps.
- **Farm (5:00):** busier than a map. More thugs and more often, by difficulty (×1 / 1.15 / 1.4 / 1.75 / 2.4 spawn rate and thugs kept up; up to 380 alive at once on Inferno, 340 elsewhere). Elites are 1.8× as common (plus a flat 1%, so they show up from the start), and a squad of elites (2, 3 from Nightmare, 4 on Inferno) comes in from the wall every ~36 s. Timed bosses come at 1:10, then every 1:20 (a map: 2:30 and 2:30), ×the difficulty's boss timer. No Crime Titans and no Contraband: the Black Market is shut. The timer at the top counts down to the boss (`☠ BOSS IN 4:12`).
- **The Warden wakes up:** every thug in the yard drops (with its loot), a shockwave warning fills around the drain, then **The Warden** climbs out. Solo HP: 100k on Normal, 329k Hard, 874k Nightmare, 2.55M Vendetta, 10.15M Inferno (100k × the difficulty's thug HP × 1 / 1.4 / 1.9 / 3 / 7), +120% per extra hero. That's a fight of a few minutes for a strong build on Inferno.
- **The fight:** three phases (ticks at 70% and 40% on the boss bar). Each phase opens with a Lockdown and brings faster, wider attacks. From phase 2, guards and dogs pour in from the walls. **The thugs never stop:** spawns start at 0.7× the farm's and climb with every phase (+0.3) and every second of the fight (+1 per 150 s), up to 2.2×. Encircling waves come every 40 s and elite squads every ~24 s (one more elite in phase 3). On Inferno the yard fills to the cap within a minute. Every attack is a ground warning in the Haze look that fills up before it hits. Hits take a share of your max HP (+8% per difficulty step), so dodging matters more than gear:
  - **Slams:** lines out from the boss (1, then fans of 3 and 5).
  - **Cones:** in front of it (front and back in phase 3).
  - **Shockwaves:** rings in two beats. Stand in a gap for the first beat, then step into a band that just went off before the second.
  - **Chasing puddles:** purple circles that follow a hero, stop for a moment, then burst. One per hero from phase 2.
  - **🔵 Lockdown (the big one):** the whole yard turns red except 2 blue safe zones (3 with 3+ heroes; bigger in co-op, smaller in phase 3). It goes off after 6.5 s. Anyone not standing in a blue zone takes 92% of their max HP. There's always a zone within reach of every hero.

- **Win or lose:** kill the raid boss and the raid is cleared (end screen **Raid Cleared!**). If everyone goes down, it's **Raid Failed**. A raid pays what any run pays (hero XP and Rep, a clear's bonus for a win) and records no map clear.
- **Raid loot (a clear only, `Raid.onEnd`):**
  - **A gear roll:** 20% / 40% / 60% / 80% / 100% by difficulty for one piece your hero doesn't own yet, from **any** of its sets (any map). It shows on the end screen and goes in the Gear tab. In co-op every hero rolls for itself.
  - **🧾 1 Marker:** the raid currency (a Marker is an IOU from the family). Account-wide, saved in `src/save.js` (`Save.markers`, `Save.addMarkers`), shown in the hideout's top bar, on the raid card and on the end screen. Couch co-op shares one save, so it's paid once; each online guest gets its own. Nothing spends Markers yet.
- **Tuning:** everything is at the top of `src/game/raid.js`: `RAID_BOSSES` (each raid boss's HP by difficulty, its lines) and `RAID`: farm length, HP per extra hero, phase thresholds, attack gaps, Lockdown timing and damage, the director (chaos, thug cap, elites, squads, timed bosses, waves, the fight's spawn ramp) and the loot (gear chance, Markers).
- **Online:** the host runs the boss. Guests see it as a mob, its attacks as telegraphs (each one carries its look, so the safe zones and the cut-out yard draw the same), and the raid state through the snapshot.
- Dev: `thugrats.raid.play(diff, hero, p2, map)` (map: `the_yard` or `the_scrapyard`), `thugrats.raid.skip(5)` (5 s before the boss wakes), `thugrats.raid.hurt(0.5)` (boss to 50% HP), `thugrats.raid.state`. `thugrats.raidLab({map, hero, diff, heroes, god, trace})` runs headless raids with a bot that dodges and finds the safe zones, and reports fight length, boss DPS and damage taken by attack. The bot plays a fresh profile (no gear or talents), so it's far weaker than a geared hero: `raidLab({hero: 'prof', god: true})` takes about 3 min on Normal and 15 min on Inferno (~11k DPS). A strong build (40–50k DPS) takes 3.5–4 min on Inferno. `thugrats.raidLab.online({map})` checks a host and a guest over the loopback.

### 🚗 The Scrapyard (the chase raid)

Same farm-then-boss structure, same director and loot as the Yard; a different arena, roster and boss.

- **The map** (`layouts.js the_scrapyard`, 112 m square inside a wall of crushed cars): the north half is the **upper yard**, 3.4 m up (too high to jump), reached by three ramps from the lot. Two **oil pits** are cut into it, with one ramp out of each and a catwalk over the west one. The crusher (8 m) stands on it. The south half is the lot: **car stacks** (5.4 m and 7.2 m) nobody but the Snitch gets up on, two raised corners with a ramp each, 3 m walls you have to go round, and low junk to hop. Thugs spawn on the raised floors too (`spawnTop`).
- **The thugs:** Junkyard Dogs, Trash Pandas (they climb walls), Scrappers, Hubcap Hurlers (ranged) and Repo Men (armoured). Timed boss: the Scrap Baron.
- **The Snitch** (`src/game/chaseBrain.js`, tuning in `CHASE`): he doesn't fight, he runs. Solo HP 60k on Normal, 197k Hard, 524k Nightmare, 1.53M Vendetta, 6.09M Inferno (60% of the Warden's: you spend half the fight chasing), +120% per extra hero.
  - **Running:** each leg he picks a spot about 16 m from the nearest hero, away from the crew, with some randomness. He runs it if he can walk it; if it's up a ledge, across a pit or onto a stack, he **leaps** (a short crouch, then an arc, with an amber landing circle; landing on you hurts). You take the ramps. Leaps come every 6.5 / 5 / 3.8 s by phase.
  - **Traps:** amber circles he drops behind him while he runs (every 2.6 / 1.9 / 1.4 s; three across his trail in phase 3). Step on one and it snaps (a red flash, 0.45 s): 22% of your max HP. Left alone it goes off by itself after 16 s.
  - **Panic:** get within 8 m and he sprints (×1.55 for 1.4 s) and drops a trap at your feet.
  - **Perches:** at the end of a leg (always on a tall stack) he may stop to throw **firebombs** (orange circles on you, 26%; at every hero in phase 3). If everyone's more than 30 m behind, he waits there and taunts until someone's within 18 m.
  - **Winded:** every 36 / 30 / 25 s he stops dead for 5 / 4.5 / 4 s and takes **+50% damage**. That's the window to burn him.
  - **Pinned:** stay on top of him for 1.3 s and he shoves (a red ring round him, 30%), then leaps clear.
  - **Phases** at 70% and 40%: he leaps to the highest spot in reach. Phase 2: he phones his crew (dogs and repo men round the heroes every 30 s, 24 s in phase 3). Phase 3: faster, more traps.
  - Slows and roots work on him at half strength.
- `raidLab({map: 'the_scrapyard', god: true})`: the bot (Lenny, no gear) wins on Normal in about 4 min at ~250 DPS. The same bot does ~440 DPS on the Warden (about 3:45), so chasing costs roughly half your damage uptime.

### Crews (summons)
Hired Goon, Made Men, Little Brother, Body Double and Robo-Nanny are **always on**: once
you own the ability its helpers stay out all run, and any helper you gain pops in right
away. Each starts with 1; Epic and Legendary rolls can add up to 3 more, and talents,
set bonuses and items can add more on top (a safety limit of 12 per ability only stops
runaway builds). Upgrades are Damage, Attack Speed and +1 helper. Recharge Rate from
anywhere makes helpers attack faster, and damage and crit apply as usual. Helpers take
turns at three target priorities (the thug nearest you, the strongest, the biggest pack)
and pick targets around you, so they stay close.

## The loop

- **Hideout (home screen):** your crew, hero level and XP, and tabs for **Play**
  (maps × difficulty), **Talents**, **Gear**, **Kit** and **Rep** (your Rep total, upgrades
  and run logs).
- **Saved builds (Kit tab):** three slots per hero. Each saves your talents, starting ability,
  planned build and the gear you're wearing (gear tiers stay with the pieces), under a name you
  can edit; its icon is the starting ability. They show under the hero in the crew list (on the
  stage on phones): one click switches to that hero with that build on. Loading over an unsaved
  setup can be undone from the Kit tab. Data: `hero.presets` in `src/save.js`.
- **Build planner (Kit tab):** every ability with how many learned talents feed it
  (learned / possible), its **essential talents** (⚡: one ability sets off another; the
  partner's icon lights up once learned) and the worn gear pieces / active set bonuses
  that feed it. Tap one for the full list. **★** makes it your starting ability (after
  your first ascension), **+ / −** adds it to or removes it from your build (up to 5),
  **Reset** clears it. Planned abilities glow with a bold yellow frame and a 🛠 BUILD tag
  when a level-up offers them, and are marked in the Play tab's starting-ability picker.
  Planning never changes what you're offered.
- **Progress is per hero:** every hero clears each map and difficulty on their own
  (clearing a map unlocks its next difficulty and the next map for that hero), so each
  hero farms their own gear sets from the start.
- **Five difficulties:** Normal, Hard, Nightmare, **Vendetta** and **Inferno**. Each one
  multiplies thug HP and damage, numbers, hero XP and the gear drop chance (×1, ×1.5,
  ×2, ×2.5, ×3). Thug HP: ×1 / 2.35 / 4.6 / 8.5 / 14.5. The top three add rules (hover a difficulty button to see them):
  - Nightmare: thugs 5% faster, 50% more elites.
  - Vendetta: thugs 12% faster, healing −40%, 2.2× elites, bosses 20% sooner, and elites
    drop a live grenade when they die (a telegraphed blast you have to walk out of).
  - Inferno: thugs 20% faster, healing −60%, 3× elites, bosses 35% sooner, the Feds at
    10:00, and elites plus 1 in 12 thugs drop grenades.
- **A run:** start with one ability. Mobs pour in from every side and walk at you.
  Kills drop XP gems and gold. Each level gives +3 max HP, +1% damage, +1 luck, the
  hero's own level stat (Lenny +2% gold, Tony +0.3% less damage taken, Boom +0.6% area,
  Ghost +0.3% crit chance, Babyface +1.5% crit damage, Prof +0.4% Recharge Rate) and
  three cards, each about a **different** ability: a new one (up to 5) or an upgrade
  to one you own. Levels past 25 get slower: each one costs 7% more per level over 25
  (level 35 ×1.7, 45 ×2.4; `xpFor` / `XP_LATE` in `src/game/run.js`), so late runs don't
  turn into picking cards back to back. Cards ignore input for 1 s after they pop up, so a stray click or
  jump mid-fight can't take one. Only the first card of a run of them is locked: a card set that comes up right after you pick
  (several level-ups at once, or a burst of stashed ones) can be taken straight away.
- **Rarity:** grey → green → blue → purple → orange (roll sizes ×1, 1.5, 2.2, 3, 4).
  **Luck** pushes rolls up. Every roll of a stat shrinks the more of it you already
  have, so an early purple is worth far more than a fifth grey. Whole-number upgrades
  (extra bullet, pierce, extra car...) are flat and only appear at higher tiers.
  Upgrades that no longer help (e.g. Frenzy recharge once it's up 100% of the time)
  stop being offered. "Recharge Rate" is how fast abilities come back.
- **Abilities that want a crowd** (The Big One, Ground Pound...) lower their demand
  the longer they've been ready, so they never sit idle.
- **Auras** (Make It Rain, Spinning Lariat, Shuriken Ring, Drone Swarm) are always
  on: no cooldown or duration, only damage, radius and how many things orbit. They hit
  every thug anywhere inside the radius (a faint circle on the ground shows it), at
  objects × laps per second (up to 8 hits a second per thug), so more orbiting things
  means faster hits. The objects spread over up to 3 rings to fill the area.
- **Dashes** are done by a shadow copy of your hero; you never lose control.
- **Cards** show the ability's kind (GUN · PROJECTILE, MELEE · AURA...) in the top
  left, so you can see what talents and Contraband boost it. A card that would max
  an upgrade or item gets a glowing **MAXED OUT** border.
- **Hover** any ability or item (HUD or pause screen) for everything about it: stats,
  every upgrade with its current total and cap, and what maxes it. Hovering an item,
  Contraband or upgrade card also glows the abilities it affects.
- **Desktop HUD:** abilities sit in columns with their modifiers listed under the icon,
  items run down the left side, and a live damage meter in the bottom right (the hatched
  end of each bar is overkill: damage past what the thug had left; procs one ability sets
  off in another get their own line, like "Throwing Knives (✴️ proc)") shows
  each source's total (since the last reset) and its DPS over the last 30 seconds.
- **Banish:** 3 per run, shared between abilities and items. Banishing rerolls the
  cards for free.
- **Caps:** chance-based items stop at 100% (dodge at 60%, crit at 400%) and luck at 150. A maxed
  item is retired from offers for free, without using a banish.
- **Lifesteal** comes from some talents (Frenzy, melee, crits, drones) and the Blood
  Money reputation; it heals at most 6% of max HP per second.
- **Items (7 slots):** 2 Rings, 1 Crime Title, 2 Reputations from loot, plus 2
  Contraband. On desktop they're listed down the left side with a short readout
  (`+72 LCK`, `+25% GUN RECHARGE / +1 GUN PIERCE`).
  - **Only useful items are offered:** an item that boosts a kind of ability (an
    ability-kind Title, the Mood Ring's area, the Ice Ring's recharge) only shows up if
    you hold a matching ability, or still have a free ability slot and a matching
    ability you could get.
  - **Overcrit:** crit chance can go past 100% (up to 400%). Every 100% over the first is
    another crit tier: 150% = always crit, plus 50% for a **double crit** (×1.5 more);
    a triple adds ×1.25, a quadruple ×1.125. Damage numbers go yellow → orange → red →
    purple as the tier climbs. Forced crits (Babyface's Focused shots, Ghost's Shadow
    Strike) stack with it.
  - **Every item grows with its level** so it has a place in some build:
    - Teething Ring: +damage per 100 max HP (health builds).
    - Omertà: +damage while any shield holds.
    - Untouchable: every dodge hits back and gives crit chance for 2s.
    - Blood Money: healing you can't use becomes a shield (up to 25% of max HP).
    - Feared: its damage bonus and slow grow, not just the radius.
    - Kingpin: elites, bosses and titans pay gold tribute when they die.
    - Arsonist: past 100% ignite chance, the extra goes into the burn.
    - Pinky Ring: keeps going to 400% crit for overcrit.
    - Loan Shark pays gold on 60% of its procs (it was the default pick in every run).
    - Made Man triggers at most once a second (0.25s off every cooldown per proc).
    - Street Cred: +1% damage per kill stack (30 stacks), above a Brass Knuckle roll.
  - **Jackpots** (🌟): Legendary only and already maxed, never in the normal pool. A
    Legendary item roll has a 15% chance to become one you don't hold, so luck digs
    them up. Weak early, run-breaking late: **Made for Life** (reputation: +1 luck and
    +1% damage, crit chance, crit damage and Recharge Rate per run level), **Rat King**
    (reputation: every kill gives +0.04% damage for the rest of the run, no cap) and
    **Double Down** (ring: every ability upgrade you pick is applied twice).
  - **Crime Titles** (one slot, so it's the build-defining pick): Kingpin, Hitman,
    Bagman (its damage cap grows with the item), Getaway Driver, Arsonist, plus one for
    each kind of ability: Drum Magazine (guns), Det Cord (explosives), Lead Pipe (melee),
    Spinning Top (auras), Bear Trap Spool, Rolodex, Sugar Cube, Chalk Outline, Nitro
    Can, Car Battery, Toe Tag, Hollow Tips, Grandpa's Grappa, Rat Poison (poison),
    Little League Arm (thrown) and Kevlar Onesie (defense).
  - **Chests** show up every ~45s and from elites (25%). They all cost gold: the price
    floats over them, rises gently each time, and the 📦 chip next to your gold shows
    it (green border: you can afford one, red: you can't). Unopened chests vanish after
    90s (the last 15s count down and blink).
  - Boss kills give a guaranteed loot pick. Picking an item you own levels it up.
    Reputations are always in the pool.
- **Contraband & the Black Market:** each map has a shady stall near the start ($ on
  the minimap). Killing a Crime Titan completes a contract (📜); the final titan gives
  **two**, to gear up for the Feds. Bring them to the stall and pick one of two
  Contraband per contract.
  - **Contraband supercharges one ability**, and you're only offered it for abilities
    you hold. Abilities you've levelled more (compared with your run level) come up
    more often.
  - Each Contraband is a big bundle of every upgrade that ability can roll (damage ×3 a
    common roll, other percentages ×2, extra bullets / pierce / bounces at their
    Legendary value, ignoring upgrade caps) plus a **twist**. Examples: Haymaker crits
    explode, every Ground Pound gets a free second one, Hit Contract kills recharge it,
    Bazooka rockets blow twice, Sniper crits blow a hole. Every ability of every hero
    has one (data/contraband.js).
  - Contraband has its own red rarity and stacks linearly: one you already hold doubles
    up (×3 triples it...). Once both slots are full, only more copies are offered.
- **Magnets** pull every gem and coin on the map to you. Every boss drops one, elites
  drop one 5% of the time and any thug about 1 in 800. Biscuit fetches magnets first.
- **Bosses** spawn every 2:30 at a pad shown on the minimap (30 s warning) and
  give a full level plus a guaranteed loot pick.
- **Titan loot card:** when a Crime Titan dies a card shows what it left: the gear piece
  it dropped, or that it didn't (and which pieces it still owes you).
- **Crime Titans (3 per map)** are summoned by standing in their altar's beam once their
  conditions are met (reach level X, bribe N gold, kill bosses, kill the other
  titans). Killing the **final Crime Titan** clears the map (the clear is banked on
  the spot).
- **Evac:** after the clear an evac chopper lands somewhere on the map (H on the
  minimap). Stand on its pad for 2 s to get out with **+25% hero XP and Rep**, or stay
  and see how far into the Feds you can last: overtime still earns XP and Rep, but
  dying (or quitting) forfeits the evac bonus. The clear and its gear are kept either way.
- At **12:00 the Feds arrive** (10:00 on Inferno): everything gets nastier every second.
- **Rep (account-wide):** every run earns Rep (time survived, bosses, titans, clears,
  difficulty). Spend it in the hideout's **Rep** tab: adopt **Biscuit the Bulldog**,
  who ignores walls and fetches magnets, gems and gold far outside your pickup range (upgrade his leash and
  speed), buy up to +50% run XP, +50% run gold and +20% move speed, and rank up
  **Family Training** without limit: +5% hero XP per rank for every hero (100 Rep,
  each rank 10% pricier than the last).
- **After the run:** hero XP → hero levels → talent points (one per level, 49 at
  level 50).
- **Ascension:** heroes cap at level 50. At 50 the hideout offers **Ascend**: back to
  level 1 with every talent kept, ✦ ascension level +1 and **+5 gear upgrade tokens**,
  and from then on you pick your **starting ability** in the Play tab. Levels after an
  ascension cost 40% of the first climb (`ASC_XP_MULT` in `src/save.js`). Overclocking
  is planned for ascension levels.
- **Talents:** 3 trees × 8 rows, about 93 ranks per hero, so 49 points means real
  choices. Rows 6–8 are **pairing talents** (🔗): one ability sets off another (Snub-Nose
  hits fire a free Typewriter burst, Racket pulses call a Drive-By...), so they only
  work in runs where you take both. Procs use the partner's own stats, so leveling the
  pair pays off twice, and their damage shows under the partner in the meter.
  Every tree has at least 15 broad ranks (generic stats, or a whole kind of ability)
  below the pairing rows, so you can reach them without taking talents for abilities
  your build doesn't use.
- **Gear (per hero):** five slots (Hat, Mittens, Bib, Diaper, Booties). Every hero has
  one 5-piece **set per map**, each built around ONE of their abilities (no two sets
  share one; about four abilities per hero have no set yet, so new maps bring new sets).
  The 2-piece boosts the ability, the 3-piece changes how it works, the 5-piece is a
  build-defining twist. A map's Crime
  Titans drop that map's pieces for the hero you're playing: on Normal titan 1 has a 25%
  chance at pieces 1–2, titan 2 25% at pieces 3–4, the final titan 35% at piece 5
  (always a piece you're missing). Harder difficulties multiply the chance: ×1.5 Hard,
  ×2 Nightmare, ×2.5 Vendetta, ×3 Inferno (25 / 37.5 / 50 / 62.5 / 75%, and the final
  titan's capped at 100%). Each piece gives its slot's stat plus damage to the set's
  focus. Wearing **2, 3 or 5** pieces of a set turns on its bonuses (mix 2 + 3 from two
  sets for both partial bonuses); the 5-piece bonus is a unique mechanic (golden
  bullets, human-cannonball goons, a free Ground Pound when you drop off a ledge...). Upgrade tokens raise a piece Common → Legendary, which
  scales its stats and, through the average rarity of the set, its set bonuses (up to ×2).
  The Gear tab is a grid of sets × slots; the Play tab shows which pieces each map's
  titans still owe you.

## Maps

160 × 160 arenas, each laid out by hand in `src/game/layouts.js`. The minimap is
north-up; your arrow points where you're walking and the faint wedge is the camera.
Elites have a crimson ring (crimson diamonds on the minimap); chests are gold boxes.

- **Little Italy:** a piazza with a fountain and café tables, rowhouse alleys under
  string lights, a church, a market street, curbside parking.
- **The Docks:** warehouses, a container maze (some stacked too high to jump), gantry
  cranes on the quay, piers out into the bay (the Admiral waits on one), fuel tanks
  and a fish market.
- **Casino Row:** the Strip with palm medians, neon casinos and valet lines, a fountain
  show, an open-air casino floor, a parking lot full of jumpable cars, a wedding
  chapel and giant dice.
- **Chinatown** (after Little Italy): a lantern avenue under two paifang gates, a
  night market, a temple garden with a pagoda and koi pond, tight shophouse alleys.
- **Coney Island** (after The Docks): roller coaster, Ferris wheel, carousel, bumper
  cars, the boardwalk with game booths, the beach and a pier.
- **The Heights** (after Coney Island): the levels map.
  - **The El:** an elevated train deck over the main street, with stairs on both sides.
  - **Half-built tower:** plywood and steel floors at 3.6 m and 7.2 m, linked by ramps.
  - **Rooftops:** they climb by fire escape and plank ramps to an 8 m roof with a water tower.
  - **Loading docks:** dock platforms you can hop onto, and a warehouse roof with stairs.
  - **Footbridge:** crosses a side street.

  Roster: pigeons (fly), hard hats, window washers (climb), transit cops, riveters
  (ranged), alley cats (climb), ironworkers. Boss: Inspector Plumb. Titans: Wrecking
  Ball Wanda (level 15), Union Boss Murphy (bribe 375), The Developer (final).

- **The Quarry** (after The Heights): islands round a pit.
  - Eight gravel **islands** 5 m up, split by deep cuts with sump water at their outer
    ends and joined by **rope bridges**.
  - A **pit** in the middle with a catwalk across it. The **haul ramp** on the south
    side is the only way back up.
  - **Shove** (`map.shove`): elite and boss hits knock you back hard (10 / 15 m/s), so
    fighting at an island edge can put you in the pit, and it's a walk back.
  - Spoil heaps, a crane and container stacks sit on the islands.

  Roster: rats, gravel rats, alley cats, blasters (ranged), K9s,
  quarrymen, riot cops. Boss: Foreman Gruff (the Shift Boss). Titans: Rocky Crusher (level 15), Dynamite
  Dot (bribe 375, summons blasters), Big Digger (final, down in the pit, summons
  quarrymen).
- **The Colosseum** (after Casino Row): a big sand arena where everything comes to you.
  - Thugs **spawn on a ring** around the arena (`map.spawnRing`) and pour in from every
    side.
  - Four tiers of seating step up to 4.8 m, with an aisle ramp on each side. The emperor's
    box and the crowd sit above them.
  - A raised dais in the centre. Pickups pull from **twice as far** (`map.pickupMul`).

  Roster: lions, gladiators, peanut vendors (ranged), net throwers (ranged), bouncers,
  praetorians. Boss: Mic Drop Mickey (the Ring Announcer). Titans: The Champ (level 15), Mama Leone
  (kill a boss first, summons lions), The Promoter (final, summons praetorians).

**Raised-floor maps** (`map.spawnTop`: The Quarry, The Colosseum):
- Most thugs, chests, markets, altars and the hero spawn on the floor at their spot
  (`world.standY`), and 75% of thugs spawn on your level.
- Thugs pulled back by the leash respawn on your level.
- The flow field treats a drop of more than 1.5 m as a wall, so thugs path round by the
  bridges and ramps instead of walking off into the pit.
- Props placed inside `world.onTop(h, fn)` stand on a raised floor.

**Levels** (`world.js` `deck` / `ramp` / `roof` / `block`):
- Colliders are solid from `y0` (0 for most) up to `h`.
- **Decks** have `y0 > 0`, so you can walk under them.
- **Ramps** slope along one axis, so `surf()` gives the height at a point.
- **Blocks and roofs** are solid platforms with a walkable top.
- `groundAt` returns the floor you stand on (stepping up to 0.45 m). `collide`
  ignores what you can step onto and decks you fit under. `ceilAt` stops jumps
  under a deck.
- Level pieces snap to the flow field's 2 m grid (even coordinates).

On the minimap, levels are drawn on top of the ground. Higher floors are lighter
with a dark edge. Ramps fade from dark (bottom) to light (top), with a chevron
pointing uphill. Thugs on a different level from you are dimmer dots.

**How mobs get to you** (`mobs.js`, `flow.js`):
- **Pathing:** they walk straight at you and hop low obstacles. When a wall is in
  the way, you're on another level, or they stop making progress, they follow a 3D
  flow field. Every 2 m cell has up to 3 floors (street, prop top, ramp, deck,
  roof), each with its headroom. Edges are worked out once from the static world:
  - **walk:** step onto the highest floor within 0.45 m, or 1.25 m along a ramp's slope.
  - **drop:** walk off any ledge.
  - **hop:** up to 1.8 m.

  A BFS from your floor gives every floor its distance, so thugs path up ramps and
  stairs to your deck, and drop off ledges to reach you below.
- **Charged high jump:** a thug stuck below your ledge (no route, or the way round
  is much longer than a jump) crouches for 0.85 s. A red circle marks where it will
  land, then it leaps up to 7.5 m onto your floor; landing in the circle hurts. At
  most 8 jumps are live at once. Bosses and titans do it too, with a bigger slam.
- **Climb** (`climb: true`: window washers, alley cats): scale the wall in front of
  them straight up, then step onto the top.
- **Fly** (`fly`: pigeons, seagulls): rise and dive to your level over everything.

Ranged thugs and boss barrages aim up or down at you. Boss telegraphs sit on the
floor at your level, so a deck is no safe spot. Loot lands on the floor the thug
died on.

## Lenny's kit (other heroes: `src/heroes/<id>/`)

| Ability | What it does |
| --- | --- |
| 🔫 Snub-Nose .38 (start) | Shoots the toughest thug in range |
| 😤 Frenzy | Fire-rate buff; all other cooldowns tick faster while it lasts |
| 💥 Hollow Point | Huge piercing slug at the biggest target |
| 🎻 Chicago Typewriter | Tommy-gun cone burst |
| 🤝 Protection Racket | Aura that shakes thugs down: slowed, take more damage, pay out coins |
| 😠 Make an Example | Wallops the toughest thug nearby; everyone around is terrified |
| 🪣 Cement Shoes | Roots, then slows an area |
| 🏏 Hired Goon | A bat-wielding cousin fights for a while (a favour) |
| 🕴️ Made Men | Two suited goons with pistols hang back and shoot |
| 🚗 Drive-By | Cousin Sal's sedan ploughs through a crowd (a favour) |
| 💸 Make It Rain | Always-on aura of orbiting cash |
| 📜 Hit Contract | Marks the biggest target; a sniper collects (a favour) |

**Buy In:** gold fills the meter toward a price (100, then ×1.5); spend it for a permanent
+8% damage stack (favours +12%). Chests and buy-ins compete for the same gold.
**Talents:** Trigger Man (guns → *Akimbo*, *Marked for Death*), Racketeering (buy-ins,
shakedowns and fear → *Untouchable*, *The Vig*), Family Business (the crew → *The
Godfather*, *Family Reunion*).
**Gear sets** (one ability each): The Don's Finest (Little Italy, Snub-Nose: golden
bullets), Dockworkers' Union (The Docks, Protection Racket), High Roller (Casino Row,
Make It Rain scales with gold), Tong Enforcer (Chinatown, Make an Example fires a ring
of bullets), Carnival Crew (Coney Island, Hired Goon: goons bat thugs into walls, and
the bodies they drop get fired at the next thug), Penthouse Suite (The Heights, Chicago
Typewriter fires faster from up high), Concrete Pour (The Quarry, Cement Shoes: thugs
that die in the cement are sealed in a block that bursts), Chariot Race (The Colosseum,
Drive-By: +1 car and a Victory Lap). Other heroes' Quarry / Colosseum sets: Rubble
Rouser (Bottle Smash) / Crowd Pleaser (Clap Back) for Tony; Blasting Crew (C4) / Grand
Finale (The Big One) for Boom-Boom; Gravel Pit (Caltrops) / Arena Duelist (Shadow Step)
for Lucy; Rock Salt (Sawed-Off) / Spotlight (Flashbang) for Babyface; Sinkhole (Pocket
Black Hole) / Bubble Dome (Cryo Field) for Professor Pudding. Wheels: Vespa Club (Hubcap Toss), Forklift
(Shoulder Check), Valet (Getaway Car), Dragon Boat (Drift), Bumper Car (Sideswipe),
Parkour (Stunt Jump), Dirt Track (Slipstream), Chariot (Victory Lap).

## Code map

```
src/
  main.js              renderer, screen switching, main loop, debug helpers
  assets/              model library (procedural + glTF override), baby rig, mobs, props
  data/                tiers (rarity + diminishing returns), mobs/bosses/titans, maps &
                       difficulties, run items, Contraband (per-ability supercharges),
                       gear framework (slots, sets, titan drops),
                       account (Rep) upgrades
  heroes/              hero registry, common.js (upgrade builders + cone/line/chain/nova helpers),
                       <hero>/{abilities,talents,gear}.js for lenny, tony, boom, ghost, babyface, prof
                       (gear.js = the hero's map sets, one per map)
  game/
    run.js             one run: director, titans, XP/gold, damage pipeline, rewards
    stats.js           loadout (talents + gear, pairing links/amps), per-frame stats, AbilityInst
    mobs.js            instanced mobs, spatial grid, AI (hop, high jump, climb, fly), targeting
    flow.js            3D flow field: floors per cell, walk/drop/hop edges, BFS from the hero
    seeThrough.js      dithered cutouts: hero cylinder + area cutaway (decks clear overhead)
    bossBrain.js       boss/titan mechanics → telegraphs.js (ground warnings: classic, haze, safe, lockdown looks)
    raid.js            raids: farm → raid boss (RaidBrain: phases, Lockdown safe zones), RAID / RAID_BOSSES tuning
    chaseBrain.js      the chase raid's boss (the Snitch): routes, leaps, traps, perches, CHASE tuning
    combat.js          bullets, lobs, zones, traps, cars, orbits, marks, goons
    world.js           arena drawing, levels (deck/ramp/roof/block), collision + floor queries
                       (indexed in an 8 m grid); layouts.js = one layout per map
    evac.js            the evac chopper after the final Crime Titan
    runlog.js          playtest recorder (scripts/runs-report.mjs summarises the logs)
    pickups.js, fx.js, player.js, pet.js, upgrades.js (card offers, banish)
  ui/                  home.js (hideout), hud.js (HUD, minimap, cards, end screen)
```

**Adding a hero:** make `src/heroes/<id>/` with abilities/talents/gear in the same
shape as Lenny's and add an entry to `HEROES` with a `look` for `buildBaby` (hats,
glasses, props...). Abilities are small objects with `base` stats, `upgrades`, a
`ready()` targeting check and a `fire()` that calls the run API (`shoot`, `lob`,
`explode`, `zone`, `car`, `orbit`, `mark`, `spawnGoon`, `hit`...).

## Playtest logs

Every run records a JSON log for balancing: each pick with what else was offered
(rarity, roll size, time, level), rerolls and banishes, damage per ability every 10 s,
final ability stats and upgrade history, items, damage taken by source, and how the
run ended (`evac`, `died`, `quit`) plus the build (git hash).

- With `npm run dev`, each log is written to `playtests/runs/` (git-ignored).
- `npm run runs` summarises them: every run, then per hero each ability's average
  damage share, upgrades taken, and **damage share per pick** (high = punching above
  its investment). Filter with `-- --hero babyface`, `--map the_docks`, `--last 10`.
- The browser also keeps the last 40 logs, including runs on the deployed site:
  `thugrats.exportRuns()` downloads them, and `npm run runs -- thugrats-runs-….json`
  reads the download.

## Debug (browser console)

```js
thugrats.play('the_docks', 1, 'ghost')   // start a run (map id, difficulty 0-4, hero id)
thugrats.god()                  // no damage this run
thugrats.xp(200)  thugrats.gold(500)  thugrats.time(120)  thugrats.ability('driveby')
thugrats.heroXp(1000)           // hero levels for talent testing (level 50 → Ascend)
thugrats.clear()                // count the map as cleared and call the evac chopper
thugrats.runs()  thugrats.exportRuns()   // playtest logs kept in this browser
thugrats.exportGLB('lenny')     // download a model for Blender
thugrats.Save.wipe()            // reset progress
thugrats.p2()                   // co-op without a second pad: "Add player 2" with player 2 on IJKL
thugrats.smoke({compare: true, coop: true})   // seeded headless runs vs. docs/coop-baseline.json
thugrats.smoke({specs: [{hero: 'tony', map: 'the_quarry', god: true}]})   // custom specs (net: true for online)
thugrats.raid.play(0)  thugrats.raid.skip(5)  thugrats.raid.hurt(0.4)   // raids (see Raids)
thugrats.raidLab({hero: 'prof', god: true})   // headless raid with a dodging bot: fight length, boss DPS
```
