# Co-op, phase 1: several heroes in one run (no networking yet)

Goal: a run can hold 1–4 heroes ("seats"). Solo plays **exactly** as before.
Phase 2 (later) adds online play: the host runs the game, guests send controls and get snapshots.

## Ground rules for every session
- Work on the `coop` branch line (each session branches from the previous session's branch). Never merge into `main` — the user does that after playing.
- **Solo stays identical.** Anything co-op-only (shared picks, scaling, revives) only switches on when `run.seats.length > 1`.
- Keep scope tight: read only the files the step needs, use `grep` / `sed -n` ranges for big files (`run.js`, `combat.js`, `mobs.js`, hero `abilities.js`).
- End every session with the **smoke runs** (below), `npx vite build`, a short notes section appended to this file, and one commit.

## Smoke runs (built in session 1)
`thugrats.smoke()` in the dev build (`.claude/launch.json` → "thugrats", port 5174) runs a fixed set of headless runs and returns a table.
- **Seeded:** `Math.random` is swapped for a seeded PRNG during each run and restored after, fixed step `1/30`, card picks are deterministic (first planned card, else first card), choice locks cleared.
- **Set:** each of the 6 heroes once, spread over maps incl. The Heights, Normal plus one Vendetta run; about 4 sim-minutes each, hero made unkillable for half of them and mortal for the rest (so death still works).
- **Checks ("not fundamentally broken"):** no exceptions, kills > 0, hero levels up, gold and XP picked up, at least 2 abilities dealt damage, a titan spawned in the longer runs, mortal runs either survive or end cleanly.
- **Baseline:** results saved to `docs/coop-baseline.json`. `thugrats.smoke({compare: true})` flags any number that moved more than 10% from the baseline. Refactor sessions should land on (almost) the same numbers; if a session changes behaviour on purpose, it says so and re-records the baseline.
- The full talent / gear-set matrix is **not** part of phase 1 — that comes later.

## Key technique: the active seat
About 140 references to `run.player` live in hero ability code, where it means "the hero casting this". Instead of rewriting them all:
- A `Seat` holds one hero's personal state: `player` (the Player object), `hero`, `abilities`, `items`, `stats`, `loadout`, `flags`, `res`, `counters`, level/xp, its pending choice.
- `run.useSeat(seat)` points `run.player`, `run.abilities`, `run.stats`… at that seat. The run loops over seats, switching before each hero's update and ability updates.
- Anything that acts later (bullets, zones, summons, timers, procs, burn/poison ticks) remembers its `seat` when created and switches to it before it does damage or procs, so credit, crit, and talents use the right hero.
- With one seat, `useSeat` is called once and nothing else changes.

## Sessions

### 1. Smoke runs and baseline
- Branch `coop` from `main`. Copy this file in as `docs/coop-phase1.md`.
- Build `thugrats.smoke()` (e.g. `src/dev/smoke.js`, loaded only in dev or via the debug helper), record `docs/coop-baseline.json`, run it twice to confirm the seeded runs repeat exactly.
- No gameplay changes.

### 2. Seats (one-seat refactor)
- Add `Seat` and `run.seats`, move per-hero state onto it, add `run.useSeat`.
- Update loop: per-seat player and ability updates under `useSeat`.
- Deferred things capture `seat` (combat bullets/zones/orbits, summons, pet, procs/links, DoTs, item hooks in `data/items.js`, contraband twists).
- Smoke runs must match the baseline (exactly, or explain each difference).

### 3. The world sees every hero
- Thugs, bosses (`bossBrain.js`), telegraph hits, ranged mob shots: target the nearest living hero; `hurtPlayer(amount, src, seat)`.
- Pickups fly to the nearest hero; XP and gold are shared (one pool, every seat levels together); the pet follows its owner; evac counts heroes standing in the zone.
- Camera follows the local seat (later: frames all heroes).
- Dev helper `thugrats.addSeat(heroId)` spawns an AI-free second hero (stands still or mirrors seat 1's input) to test with.
- Smoke runs solo (match baseline) plus two 2-seat runs (no errors, both heroes deal damage).

### 4. Level-ups, downed heroes, scaling, HUD
- Level-up: every seat picks its own card at the same time; game stays paused until all have picked. Market / contraband per seat. Solo flow unchanged.
- Downed: at 0 HP a co-op hero goes down; a teammate standing next to them for 3s revives at 30% HP; everyone down ends the run. Solo death unchanged.
- Scaling by seat count (thug HP and spawn rate), only when seats > 1. Start: HP ×(1 + 0.6·(n−1)), spawns ×(1 + 0.35·(n−1)).
- HUD: small HP/level plate per other hero, damage meter per seat.
- End of run: each seat's XP, rep, gear drops and run log saved to its own hero.

### 5. Local couch co-op (the test bed for phase 2)
- Per-seat input: keyboard/first gamepad → seat 1, second gamepad → seat 2.
- Hideout: "Add player 2" on the Play tab when a second controller is connected, pick their hero.
- Camera frames all heroes (zoom out up to a limit, keep heroes on screen with a soft tether).
- Smoke runs solo + 2-seat; then the user plays both ways before merging to `main`.

## Session notes
(each session appends what it did, what changed in the baseline, and anything left over)

### Session 1: smoke runs and baseline (branch `claude/coop-4b0a2d`)
**Built**
- `src/dev/smoke.js`, loaded lazily via `thugrats.smoke(opts)` (in `src/main.js`). It runs 8 headless, seeded runs in about 7s and logs a `console.table` plus failed checks. It returns `{ok, fails, diffs, rows, results, json}`, which is also kept on `window.__smoke`.
  - `thugrats.smoke({compare: true})` flags any number, meter line, ability list or died flag that moved >10% from `docs/coop-baseline.json` (loaded via `import.meta.glob`, so a missing file is fine).
  - `thugrats.smoke({save: true})` re-records the baseline through a dev-server endpoint (`/__smoke` in `vite.config.js`). `{download: true}` downloads it instead. `{only: [i, …]}` runs a subset.
  - For debugging repeats: `{only: [0], trace: true}` gives the Math.random call count after each step. `{hist: [from, to]}` shows who made those calls (the game-side stack frames).
- The set: each hero at least once, over all 6 maps, The Heights twice. 7 runs on Normal plus Tony on Vendetta. Half unkillable (`hurtPlayer` stubbed, 300s, must spawn a Crime Titan), half mortal (240s, or 180s on Vendetta).
- Each run uses a fresh **in-memory profile**: no talents, gear, Rep upgrades or pet, with a fixed planned build per hero (`BUILDS`). This goes through the new `Save.sandbox(profile)`, which never writes, so smoke runs neither read nor touch the player's save. `run.end` is stubbed, so no hero XP, Rep or run log gets saved and no end screen shows.
- Bot input: it walks to a ready titan altar, else the nearest gem, coin or chest within 30u, else a slow circle. It steps away from thugs within 6u. When stuck for a second it sidesteps and hops. Card picks: the choice lock is cleared, then it takes the first card in the planned build, else the first card. Level-up, item, market and contraband choices all go through `run.choose`.
- No gameplay changes. Besides the harness: `Save.sandbox`, `silenceSfx()` in `audio.js` (smoke runs are silent), the `/__smoke` dev endpoint, and a second launch config `thugrats-coop` (port 5181) so this worktree doesn't fight over 5174.

**Nondeterminism found (fixed in the harness)**
1. Three.js `generateUUID()` draws 4 `Math.random()` values for every new Object3D, geometry, material and texture. Several shared caches are filled lazily on first use: mob/prop geometry (`models.js` geoCache), zone textures, the see-through world materials, and three's shared Sprite geometry. So the first one or two smoke passes after a page load took extra draws from the seeded stream and drifted. smoke() now builds those caches up front with the real `Math.random` (`warmCaches`). Verified: a cold page's first pass, a second pass and the saved baseline are byte-identical. **If a later session adds a new lazily-cached mesh, material or texture, add it to `warmCaches`**, or the first pass after a reload will drift. Use `{hist}` to find it.
2. `sfx()` reads `AudioContext.currentTime` (real time) and `Math.random`, so smoke silences it.
3. `performance.now()` is only used for the card pick lock, which the harness clears. Dates appear only in the run log, which isn't written.
- The seeded `Math.random` is swapped in only while a chunk of steps runs (600 steps), then restored before yielding to the browser. That way the hideout's own frame loop never takes seeded numbers.

**Baseline (docs/coop-baseline.json)**: all checks pass. The mortal runs die at roughly 50–215s, because a fresh level-1 profile has no talents or gear; they die cleanly. The Vendetta run dies at 51s.

### Session 2: one-seat refactor (branch `claude/coop-2-235522`)
**Built**
- `src/game/seat.js`: `Seat` plus `SEAT_KEYS`. `seatAccessors(Run)` turns every seat key into a getter/setter on `Run.prototype` that reads and writes `run.seat[k]`. So `run.player`, `run.stats = computeStats(run)` and the rest go to the active seat, and the ~140 `run.player` uses in hero code stay as they are.
- `run.seats = [seat0]`, `run.seat` is the active seat. `run.useSeat(seat)` switches and returns the previous seat; a missing seat is a no-op. `run.asSeat(seat, fn)` runs `fn` under that seat and switches back.
- Dev only: `thugrats.seats()` prints a table (hero, HP, position, abilities, items, resource, queue, active).

**Lives on a seat:** `hero`, `player` (with `player.seat` set), `abilities`, `items`, `abilItems`, `stats`, `loadout`, `flags`, `res`, `counters`, `buffs`, `leech`, `levelBonus`, `startId`, `rerolls`, `maxed`, `banished`, `banishes`, `runLinks` (contraband twists), `aliases` (procAlias cache), `sigLock`, `sigUses`, `queue`, `choice`.

**Stays on the run (shared):** world, scene, camera, mobs, combat lists, pickups, telegraphs, fx, timers, `time`, `level`/`xp`/`xpNext`, `gold`/`goldTotal`, kills, boss and titan counts, `contracts`, chests, the damage meter (`dmgBy`/`overBy`, keyed by ability id as before), `procDepth` (proc recursion guard), `paused`/`choiceHold`, `log` (RunLog), `gearDrops`, `pet` (it remembers its owner in `pet.seat`), the director and titans.

**Update loop** (`run.update`): `updateVitals` runs per seat (stats, regen, leech). Then timers. Then per-seat `player.update`; input drives seat 0 only, and other seats stand still. Then the pet runs under `pet.seat`. Then per-seat `updateHero` (buffs, abilities, item `tick`, resource meter, signature; the signature key counts for seat 0 only). Everything after that (director, titans, mobs, combat, pickups, camera) runs with seat 0 active, so camera and spawning still follow seat 0.

**Capture points** (each records `seat: run.seat` when created and switches back to it before it acts):
- `run.later` timers.
- Combat: bullets, lobs, zones, traps, cars, orbits and auras, shadows, decoys, marks, goons. `Combat.update` calls `run.useSeat(x.seat)` per entry. Orbits and goons now read their owner's `run.player` inside the loop. Enemy shots switch back to the home seat first.
- Burn/poison: `run.ignite` sets `m.burnSeat`, and `mobs.js` ticks the burn under `asSeat(m.burnSeat)`, so whoever lit it last owns it.
- Pet: `pet.seat`.
- `hurtPlayer(amount, src, seat?)` takes an optional victim seat and switches to it.
- Procs and links (`emit`, `runLinks`, contraband twist closures, `procAlias`), item hooks (`onHit`/`onKill`/`tick`/`stats`) and anything they spawn read the active seat. That seat is correct because every caller is a seat-captured thing above, or the per-seat loop.

**Verified:** `thugrats.smoke({compare: true})` gives ok, no fails, no diffs. The result JSON is byte-identical to `docs/coop-baseline.json`, which was not re-recorded. `npx vite build` passes. A live Ghost run on Little Italy, stepped 92 sim-seconds, had no errors (222 kills, level 6, 4 abilities dealing damage).

**Left for session 3**
- Mobs, bosses, telegraph hits (`deathGrenade`) and enemy shots still hit `run.player` = seat 0. Pass the victim seat to `hurtPlayer`.
- The director's spawn ring, chest drops, pickups/magnet, evac and camera all use seat 0.
- `openNextChoice` only looks at seat 0's queue. `addXp` pushes level cards to the active seat's queue and raises the active seat's `levelBonus`. When XP is shared, every seat needs its level bonus and a card.
- Item `onKill` hooks fire only for the killer's seat. Decide whether teammates' items (e.g. heal on kill) should see every kill.
- The damage meter is shared and keyed by ability id. Two seats with the same hero would merge lines, so key it by seat for the per-seat meter (session 4).
- `run.log`, `gearDrops` and `end()` are still single-hero.
- A new seat's `player.update` gets no input yet.

### Session 3: the world sees every hero (branch `claude/coop-3-e4f061`)
**Built** (everything co-op-only is behind `run.seats.length > 1`; solo takes the same code path with the same `Math.random` order)
- `run.js` helpers:
  - `nearestSeat(x, z)` / `nearestPlayer(x, z)`: the nearest living hero. With one seat it returns the seat directly, with no maths.
  - `focusSeat()`: who the director centres on. Solo, the hero. Co-op, a random living hero on each call (the only co-op-only `Math.random`).
  - `hurtIn(inside, dmg, src)`: an area hit hurts every living hero inside it.
  - `addSeat(hero, {input})`: a late-joining hero. It builds its loadout from the current save (callers sandbox a fresh profile), catches up on level bonuses, gets the start ability and stands next to seat 0.
- **Thugs:** each mob chases `run.nearestPlayer` (`m.tgtP`), and its melee goes to `hurtPlayer(…, p.seat)`. High-jump landings, ranged shots and the leash respawn aim at that hero. The keep-out push covers every hero. The `heroSees` cache is per hero.
  - The flow field still leads to seat 0, so thugs chasing another hero walk straight at them. A per-seat flow field is a later job if it matters.
- **Bosses:** casts aim at `m.tgtP`, dashes hit any hero, and telegraphs use `hurtIn`. `deathGrenade` and the high-jump telegraph also use `hurtIn`. **Enemy shots** hit the first living hero they overlap.
- **XP and gold:** one shared pool. `addXp` gives every seat its `levelBonus` bump, +3 HP and a level card.
  - Pickups fly to the hero that pulled them, else the nearest one. XP and gold gain, heal and magnet use the picker's stats.
  - Chests open for the hero standing on them (the item card goes to that seat). Any hero without a pending card can use the Black Market.
- **Choices:** `nextChoiceSeat()` serves the seats' queues in seat order. `openNextChoice(seat)` keeps the choosing seat active while paused, so cards, reroll and banish act on that hero. `choose()` switches back to seat 0.
  - Boss loot and chest items go to the killer or opener only.
- **Other systems:**
  - The pet already ran under `pet.seat`, so it follows its owner. Fetched pickups now fly to the owner.
  - The director's spawn ring, encircling waves and chest drops centre on `focusSeat()`.
  - Evac boards only when every living hero is on the pad, and the takeoff hides every hero.
  - The camera follows `seats[0]`.
  - A co-op run ends only when every hero is dead. A dead co-op hero just stays down until downed and revive arrive in session 4.
- **Input:** `seat.input` (not a seat key) is an Input-like object, `'mirror'` (copies seat 0's stick and jump) or null (stands still).
- **Dev:** `thugrats.addSeat(heroId, {mirror})` uses `addSeatTo` in `smoke.js`, which sandboxes a fresh profile around `run.addSeat`.

**onKill decision: killer's seat only (unchanged).** `kill()` runs under the killer's seat, so its items (and `emit('kill')` links) fire.
- Firing every seat's `onKill` on every kill would double kill-procs (heal-on-kill, every-Nth-kill counters, kill stacks) per extra hero. Each hero's build would then be balanced against the whole team's kill rate. With killer-only, kill items reward the hero who earns them, the same way `onHit` does.
- Shared things stay shared: XP and gold are pooled, so teammates still profit from every kill.

**Smoke**
- `thugrats.smoke({coop: true})` adds `COOP_RUNS`, and `{coop: 'only'}` runs just those. The coop runs are checks only: they are never written to the baseline or compared.
  - Lenny+Babyface, unkillable, Little Italy, 240s.
  - Tony+Prof, mortal, The Docks, 180s.
  - Seat 1 gets its own bot.
- Checks: no exceptions; every seat's abilities deal damage, it levels ≥2 times and it picks cards; the unkillable seats never die; in the mortal run seat 1 takes damage; and the run ends cleanly if everyone dies.
  - The time check allows 3%, because paused card steps use up step budget and two seats pick twice as many cards.
- The harness now picks cards with `BUILDS[r.hero.id]` (the choosing seat's plan). It reports seat 0 at the end.

**Verified**
- `thugrats.smoke({compare: true, coop: true})`: no diffs, and the solo result JSON is **byte-identical** to `docs/coop-baseline.json` (not re-recorded).
- Coop runs, both ok, repeating exactly after a cold reload:
  - Lenny+Babyface, 238.9s: 951 kills, level 15. Lenny 22.5k dmg, 15 picks; Babyface 42.0k dmg, 18 picks.
  - Tony+Prof, 179.1s: 599 kills, level 13, both alive. Tony 12.4k dmg, hurt 42; Prof 16.7k dmg, hurt 54.
- `npx vite build` passes.
- Live: `thugrats.play()` as Lenny, then `thugrats.addSeat('babyface', {mirror: true})`, stepped 90 sim-seconds with no errors. 209 kills, level 4, both seats picked cards and fired abilities.

**Left for session 4**
- Simultaneous picks: seats currently take turns, and while a seat picks, `run.player`/`run.stats` (and so the HUD) show that seat.
- Downed and revive: a dead co-op hero just stays down now. Thug HP and spawn scaling by seat count.
- Per-seat HUD plates. The damage meter is still keyed by ability id, so two copies of a hero merge.
- `run.log`, `gearDrops` and `end()` are still seat 0 only.
- Fear radius (`run.stats.fearRadius` in `mobs.update`) uses seat 0's stats.
- The signature only fires for seat 0 on Manual (`input.signature`). On Manual, seat 1's meter sits full.
- The flow field follows seat 0 only.

### Session 4: picks, downed heroes, scaling, HUD (branch `claude/coop-4-e72f0a`)
**Built** (all co-op-only behaviour is behind `run.seats.length > 1`; the solo path is unchanged and draws the same `Math.random` sequence)
- **Simultaneous picks.** `run.openSeatChoices()` gives every seat with a queued card its own `seat.choice` at once, downed heroes included. The game stays paused until no seat has a choice left (`run.picking`). A seat with more cards queued gets the next one as soon as it picks.
  - `reroll(free, seat)`, `toggleBanish(seat)` and `choose(card, seat)` take the seat they act for and run under `asSeat`. The active seat stays seat 0 the whole time, so the old "the choosing seat stays active" trick is gone in co-op.
  - Market and contraband were already per seat (each seat's own queue, offers and stash).
  - Solo keeps `nextChoiceSeat` / `openNextChoice` and the old screen.
  - UI: `hud.showChoices(run)` draws one panel per seat: hero name, colour, `(you)` on seat 0, and its own Reroll / Banish / Skip with its own pick lock. Seats that have picked show a slim "waiting for the crew" panel. Keyboard 1–3/R/B go to seat 0. Session 5's controllers just call the seat-taking methods. Screenshot: `coop-session4-picks.jpg` in the shared notes folder.
  - `main.js` and the pause toggle check `run.picking` instead of `run.choice`.
- **HUD reads seat 0.** `hud.update`, the tooltips, the ability highlight and the pause build go through `run.asSeat(run.seats[0], …)`, so the HUD never shows another seat.
- **Downed and revive.** At 0 HP a co-op hero goes down (`p.dead = true`, `p.downed = true`), so every existing dead check means thugs ignore it and it can't move, cast, regen or pick up. `run.knockDown(seat)` draws a floor ring the size of the revive range with a green arc. `run.updateRevives` fills the arc while a living teammate stands within `REVIVE_RANGE` (1.8m), and drains it at half speed otherwise. After `REVIVE_TIME` (3s), `run.revive(seat)` gets the hero up at `REVIVE_HP` (30%). Everyone down still ends the run (`end('died')`). Heroes whose rig has no death pose get tipped over.
- **Scaling.** `COOP_HP_PER_SEAT = 0.6` and `COOP_SPAWN_PER_SEAT = 0.35`, applied through `run.coopScale()`.
  - HP goes through `mobScale`, for regular thugs and bosses/titans alike (bosses would melt otherwise).
  - The spawn factor scales both the director's spawn rate and its alive-target. Scaling only the rate does little once the target is reached.
- **Fear** uses the stats of the hero the thug is chasing (`m.tgtP.seat.stats`). Solo still uses `run.stats`.
- **Manual signature per seat.** `updateHero` reads `seat.input.signature?.()`; seat 0 still reads `run.input`, and `'mirror'` copies seat 0's press. Session 5 only has to give seat 1 an input with `signature()`.
- **Per-seat state.**
  - `log` (RunLog) and `gearDrops` are now seat keys.
  - Each seat has `dmgBy` / `overBy`. Solo, these are the run's own objects. When the first extra seat joins, seat 0 gets a copy and `run.dmgBy` stays the total.
  - `runlog.js` and Tony's rage trickle read `run.seat.dmgBy`.
  - `seat.downs` / `seat.revives` count downs and revives. `seat.profile` holds a dev seat's in-memory save.
- **HUD.**
  - Teammate plates (`#coop-plates` under the resource bar): icon, name, HP. When downed they show `💀 DOWN` with a revive bar.
  - The damage meter keeps a meter per seat, with tabs (`#dm-tabs`) in co-op. Solo looks the same (seat 0's meter is the run's `dmgBy`).
- **End of run** (`endCoop`). Each seat, under its own save (`run.seatSave`: the real save, or a dev seat's sandboxed profile):
  - Gets its hero XP, run count and gear drops.
  - Gets a run log. The real save stores it; a dev seat's is built into `seat.lastLog` and never stored.
  - Titans roll gear per seat. Clears are recorded per seat.
  - Rep is account-wide, so it's paid once per save profile.
  - The end screen shows a card per hero. `result` keeps seat 0's fields at the top level plus `seats`.

**Smoke**
- The pick loop now picks for every seat with cards (solo: just seat 0, as before).
- New coop checks:
  - `simul > 0`: steps where two or more seats had cards up at the same time.
  - Scaling: `mobScale().hp` with every seat vs. with one seat = 1.6, and the spawn factor = 1.35.
  - In the mortal run, someone went down and someone got revived. If nobody is down by 60s, seat 1 is knocked down (`FORCE_DOWN_AT`), and the bots walk to a downed teammate.
- **Changed check:** "thugs hurt seat 1" became "thugs went for seat 1" (hits aimed at seat 1, counted in the unkillable run) plus "someone took damage" in the mortal run.
  - Why: with scaling and the per-seat meter, the mortal Tony+Prof bots spread out (up to 78m apart) and only about 10 hits land all run, all on Tony. That is run dynamics, not a targeting bug: in the long run thugs aim 14 hits at Babyface.
- Per-seat `dmg` now comes from `seat.dmgBy`. Before, it summed `run.dmgBy` by ability id, which merged same-hero seats.

**Verified**
- `thugrats.smoke({compare: true, coop: true})`: ok, no fails, no diffs. The solo result JSON is **byte-identical** to `docs/coop-baseline.json` (not re-recorded). The numbers repeat after a cold reload.
  - Lenny+Babyface, unkillable, 239.3s: 1315 kills, level 18, 17 simultaneous-pick steps, scale 1.6/1.35. Lenny 39.3k dmg, 19 picks; Babyface 120.9k dmg, 18 picks.
  - Tony+Prof, mortal, 179.5s: 811 kills, level 13, 12 simultaneous-pick steps. Prof was forced down at 60s and revived by Tony's bot; both alive at the end. Tony 25.4k dmg, hurt 177; Prof 24.7k dmg.
- `npx vite build` passes.
- Live run, no console errors: Lenny plus `thugrats.addSeat('babyface' | 'prof', {mirror: true})`.
  - The pick screen showed both heroes' cards. Picking for seat 1 first kept the game paused until seat 0 picked.
  - The plate showed HP, then `DOWN` with revive progress. The downed hero lay in the ring and was revived after 3s at 30% HP.
  - The meter tabs switch between the heroes' lines.
  - The end screen showed a card per hero. The dev seat's XP went to its sandbox profile, and the real save's Babyface entry was unchanged.

**Left for session 5**
- Per-seat controllers: give `seat.input` a real Input with `move/jump/signature`, and route pad buttons to `choose/reroll/toggleBanish(…, seat)`. Pad navigation (`padnav.js`) still only knows the shared `#choice-reroll` / `#choice-banish` buttons, which are hidden in co-op.
- Camera framing all heroes. The hideout's "Add player 2" button; the real seat 1 has no `profile`, so it already saves to the real save.
- The flow field still follows seat 0 only. Pickup magnet, evac and the rest already handle downed heroes as dead.
- Not done: brief invulnerability after a revive, and whether item `onKill`/heal effects should help downed teammates. Balance of the 0.6/0.35 constants is untested by hand.

### Session 5: local couch co-op (branch `claude/coop-5-382c24`)
**Built** (solo is unchanged: every new path needs a second seat)
- **Per-seat input** (`src/input.js`).
  - `Input.padSlot`: `null` reads every pad (solo, as before). In a co-op run it is `0`, so player 1 is the keyboard plus the first pad.
  - New `SeatInput(base, slot)` for seat 1+: pad `slot`, plus the keyboard fallback (IJKL move, Right Shift jump/A, O signature/Y, U reroll/X). It reads the main Input's key sets. It provides `move()`, `jump()`, `signature()`, `blockJump()` and `menu(dt)` (left/right with repeat, a/x/y edges). `poll()` runs once per frame in `main.js` before PadNav and the run.
- **Pick screen per controller** (`padnav.js` `coopPick`).
  - In co-op, while picking, each seat drives its own `.seat-pick[data-seat]` panel. Seat 0 uses the first pad (a pad-only `SeatInput`, slot 0); other seats use `seat.input.menu()`.
  - Left/right moves a `.pad-hl` highlight, A clicks the card (`choose(card, seat)`, which keeps the pick lock), X calls `reroll(false, seat)` and Y calls `toggleBanish(seat)`.
  - The generic focus navigation is off for the co-op pick layer. Start still can't pause mid-pick. Keyboard 1/2/3/R/B still go to seat 0.
- **Hideout "Add player 2"** (`home.js` `renderP2`).
  - The button shows on the Play tab when 2+ pads are connected (it re-renders on `gamepadconnected`/`disconnected`) or after `thugrats.p2()`.
  - Player 2 picks from the unlocked heroes except player 1's. Two of the same hero are not allowed, since they would share one save entry and one end-of-run payout. Choosing player 2's hero as player 1 clears player 2.
  - `onPlay(hero, map, diff, p2)` leads to `startRun`, which calls `run.addSeat(hero2, {input: new SeatInput(input, 1)})` with no `profile`, so it runs on the real save (talents, gear, start ability, build). "Run it back" keeps player 2.
- **Camera** (`run.updateCamera`). In co-op it centres on the mean of every hero, downed ones included (someone has to walk back to them), smoothed.
  - Zoom = `1 + max(0, spread − 8)/14`, capped at 1.6, eased. Spread is twice the furthest hero's distance from the centre.
  - The see-through cutout stays on seat 0. Its cylinder and area radius scale with the zoom, so player 2 is usually inside the cleared area, but a wall between the camera and player 2 can still hide them.
  - The solo math is unchanged: `zoom = 1`, the same target.
- **Soft tether** (`run.tether`). For a co-op hero with input, the part of its move that points away from the other heroes' centre is damped. It starts at 15 m and is fully removed at 19 m. Moving back or sideways is never limited. Live test: holding apart settled at 18.8 m, zoom 1.58, both heroes on screen.
- **Revive invulnerability.** `REVIVE_INVULN = 1`s (`p.invulnT`, ticked in `updateRevives`). `hurtPlayer` returns before the dodge roll while it's up, so solo's random sequence doesn't change.
- **Flow field for other seats:** not done. `FlowField` is one grid per target, and per-seat fields would double its update cost. Thugs on another level than seat 1 still path to seat 0's level, then go straight for their target. Worth doing in phase 2 if 3D maps feel bad in co-op.
- README: new "Couch co-op" section.

**Smoke** (`thugrats.smoke({compare: true, coop: true})`): ok, no fails, no diffs.
- Solo JSON is **byte-identical** to `docs/coop-baseline.json`, apart from the file's trailing newline.
- Lenny+Babyface (unkillable) is unchanged: 1315 kills, level 18, simul 17.
- Tony+Prof (mortal) moved slightly: 818 kills (was 811), Prof down twice and revived once, then down at the end with Tony alive. This is expected: the revive invulnerability and the tether change how the bots fight.

**Verified live** (keyboard fallback, through the hideout UI)
- `thugrats.p2()` showed "Add player 2". Player 2 picked Babyface and started Little Italy Normal: 2 seats, seat 1 = `SeatInput`, no sandbox profile, `padSlot = 0`.
- Holding A (P1) and L (P2): the camera zoomed out as they separated, and the tether held them at 18.8 m with both on screen. Screenshot: `coop-session5-camera.jpg` in the shared notes folder.
- Level-up: player 2 moved the highlight with L L and picked card 3 with Right Shift (only seat 1 changed). U rerolled seat 1 only. Player 1 picked with 1. Each seat cleared its own queue, then the game resumed. Screenshot: `coop-session5-picks.jpg`.
- Knock down and revive, then hit right away: no damage. Hit again 2.5 s later: damage taken.
- End screen: a card per hero. The real save's Babyface entry got +19 XP and 1 run.
- No console errors. `npx vite build` passes.
- Not tested with real controllers (no pads here). The pad paths read the same `navigator.getGamepads()` slots as the keyboard-tested paths.

**Ready for phase 2 (what networking hooks into)**
- **Seat input:** a guest is one more `seat.input` with `move()/jump()/signature()/menu()` (see `SeatInput`). A `NetInput` that replays received button states fits the same shape. Picks go through `run.choose(card, seat)`, `reroll(false, seat)` and `toggleBanish(seat)`, so they can be sent as messages.
- **State to snapshot:** `run.seats[*]` (player x/y/z/hp/downed, abilities with levels, items, stats inputs, choice), run-wide `time/level/xp/gold/kills`, `mobs` (position, hp, type), pickups, telegraphs, and `combat` bullets/zones (visual only for guests). The host stays authoritative; guests render.
- **Events:** `run.emit(name, ability, data)` (fire, hit, crit, kill, explode, hurt) plus `toast`/fx calls. These are the hooks to forward as one-shot events instead of snapshotting.
- Still per-machine: the camera (`updateCamera` frames every seat; a guest should frame its own seat, or the same group), the HUD (reads seat 0: make that "the local seat"), the save (`seatSave`: each machine saves its own hero).
