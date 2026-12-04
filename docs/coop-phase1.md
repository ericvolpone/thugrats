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
