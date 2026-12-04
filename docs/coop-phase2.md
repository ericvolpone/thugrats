# Co-op, phase 2: online play

Goal: 2–4 friends play one run over the internet. **The host runs the real game** (the phase 1 multi-seat Run); guests send their controls and picks, and get snapshots plus one-shot events to draw. Solo and couch co-op stay exactly as they are.

Read `docs/coop-phase1.md` first, especially the Session 5 "Ready for phase 2" list (seat input shape, snapshot-able state, the event hooks).

## Decisions
- **No server.** The game stays a static GitHub Pages site. Peers connect directly over WebRTC data channels. Signalling uses **Trystero** (npm `trystero`, MIT), which finds peers through free public relays (Nostr by default), so there is nothing to host. Use the default Trystero strategy unless it proves unreliable; keep it behind our own small transport interface so it can be swapped (PeerJS, a Cloudflare worker) later.
- **Room codes.** Host makes a short code (e.g. 5 letters, no lookalikes); guests type it. App id namespaced to `thugrats`.
- **Strict networks.** About 1 in 10 connections can fail without a TURN relay. Phase 2 uses public STUN only and shows a clear "couldn't connect" message; a TURN relay is an optional later add.
- **Trust.** Friends-only. The host is authoritative for the run; each guest saves its own hero's rewards from the host's end-of-run summary. No anti-cheat.
- **Each player brings their own hero:** the guest sends its hero id plus its save's talents, gear, planned build (and whatever `addSeat` reads from the save) to the host, which builds the seat from that instead of the host's save.

## Ground rules for every session
- Branch from the previous session's branch (session 1 from `main`). Never merge to `main`; the user merges after playing.
- Solo and couch co-op stay identical: `thugrats.smoke({compare: true, coop: true})` must stay byte-identical / passing.
- **Transport interface** (`src/net/transport.js`): `{ id, peers, send(type, data, to?), on(type, fn), onPeer(join, leave), close() }`. Two implementations: Trystero (real) and an **in-memory loopback** (two or more endpoints in one page, with optional artificial delay, jitter and packet loss). All automated net tests use the loopback so they're deterministic and need no internet.
- Every session ends with: solo + coop smoke, a **net smoke** (`thugrats.smoke({net: true})`, built in session 2: host Run + guest puppet Run in one page over the loopback), `npx vite build`, notes appended here, one commit.
- Token-lean: grep / `sed -n` ranges; don't read big files whole.

## Sessions

### 1. Connection and lobby
- `src/net/transport.js` (interface + Trystero + loopback), `src/net/lobby.js`.
- Hideout Play tab: **Host online** (shows a room code, a player list, ping per guest, Start button for the host) and **Join** (enter code, pick your hero, wait in the lobby).
- On join, the guest sends `{name?, heroId, profile}` where profile is the slice of its save `addSeat` needs. Host shows each guest's hero; heroes can't repeat.
- Disconnect / leave handled in the lobby. Two real browser tabs on this machine must connect through Trystero (test in the browser pane with two tabs). No gameplay over the network yet: Start can just log the lobby state.

### 2. Host side: remote seats, snapshots, events
- Host Start: begins the run with one seat per guest, built from the guest's profile; each remote seat's `input` is a `NetInput` filled by the guest's input messages (~30/s: move vector, jump, signature, menu edges).
- Picks: guest sends `choose/reroll/banish` messages → `run.choose(card, seat)` etc.
- Snapshot encoder (~15/s): seats (pos, facing, hp, downed, level-up state/cards for that guest), mobs (id, type, pos, facing, hp fraction, status flags), pickups, telegraphs, persistent combat objects (zones, orbits, summons) by id; run-wide time/level/xp/gold/kills. Compact arrays with quantised numbers; log bytes/second and keep it under ~30 KB/s for 4 players on a busy wave.
- Events: forward `run.emit` hits/kills/explosions, damage numbers, toasts, sfx ids as one-shot messages (batched with the snapshot).
- Net smoke: host over loopback with a scripted fake guest (bot input), checks the remote seat plays like a couch seat, and measures bandwidth.

### 3. Guest side: puppet run
- A guest Run mode that **doesn't simulate**: no director, no mob AI, no damage. It creates/moves/removes meshes from snapshots, interpolating ~100ms behind, and plays events as fx/sound/numbers.
- Guest HUD and camera follow the guest's own seat (make HUD "local seat" instead of seat 0); the guest's pick screen shows only its cards and sends choices.
- End of run: host sends each guest its summary; the guest saves XP/Rep/gear/run log to its own hero.
- Net smoke: host + guest over the loopback in one page, 3 sim minutes; guest mirrors host's mob count and its hero's HP within tolerance; no errors.

### 4. Feel and robustness
- Client-side prediction for the guest's own hero movement (move locally, reconcile with the host's position) so walking feels instant.
- Latency testing with loopback delay/jitter/loss (e.g. 120 ms ± 30, 2% loss).
- Disconnects: guest drops → its seat goes down and is removed after a grace period; host leaves → guests see "Host left" and get their rewards so far. Rejoin is a nice-to-have.
- Up to 4 players; HUD plates and meter tabs for all.
- README "Online co-op" section. Then the user plays a real online run with a friend before merging.

## Session notes
(each session appends what it did, test results, and anything left over)

### Session 1: connection and lobby (branch `claude/online-1-e2e13b`)
**Built**
- `src/net/transport.js`: the interface `{id, peers, send(type, data, to?), on(type, fn), onPeer(join, leave), close()}`.
  - `trystero(roomId)` uses Trystero 0.27 (`npm i trystero`, default Nostr strategy). App id `thugrats.online.v1`, `identity: 'none'` so two tabs in one browser are two peers. All messages go over one action, `'m'`, as `{t, d}`. `t.room` is exposed for debugging.
  - `loopbackHub({delay, jitter, loss, seed})`: `hub.endpoint(id)`, `hub.kill(id)` (a closed tab, with no bye), `hub.flush()`, and `hub.stats` for msgs and bytes. Data is JSON round-tripped, as on the wire.
- `src/net/lobby.js`: `Lobby.host({heroId})` / `Lobby.join(code, {heroId})`, both with an optional `transport` factory (tests pass the loopback).
  - Room codes are 5 letters from `ACDEFHJKMNPRTWXY` (no lookalikes). `normalizeCode` accepts lower case, spaces and dashes.
  - Messages: `hello {heroId, profile, name}`, `reject {reason: 'hero'|'full', taken}`, `lobby {hostId, players}`, `ping/pong` (the host pings each guest every 2 s), `start`, `bye`.
  - The host rejects a duplicate hero and a 5th player. A rejected guest just picks another hero (`pickHero`, or click a hero in the roster or the lobby's Pick row).
  - The host can't switch to a guest's hero.
  - Guest statuses: `searching → joined | rejected | notFound (20 s) → started | hostLeft`.
- **Profile** (`profileFor(heroId)`) is a save-shaped slice that `Save.sandbox()` accepts: `{v, heroes: {[heroId]: Save.hero(id)}, account, ...}`.
  - That covers level, asc, talents, gear tiers, equip, build, startAbility, clears, plus account upgrades (`stats.js` reads `Save.acct` for run xp/gold/move speed, and `run.js` reads `pet`/`hero_training`).
  - **Session 2:** build a remote seat with `Save.sandbox(profile)` around `run.addSeat(...)`, then set `seat.profile = profile`, exactly like `addSeatTo` in `smoke.js`. `seatSave` then sandboxes rewards into it rather than into the host's save.
- Hideout Play tab (`home.js renderNet`):
  - **🌐 Host online** shows the code, the players (hero icon, name, ping, "(you)"), **▶ Start** (needs 2+ players), Leave and Copy code.
  - **🔑 Join** opens a code box (Enter joins); the guest then waits in the lobby.
  - While in a lobby the map list and couch-P2 row are hidden.
  - Ping updates patch the DOM in place: re-rendering every ping made buttons go stale mid-click.
  - Controller: every lobby button works with padnav. Typing the code still needs a keyboard (an on-screen letter pad is a later nicety).
- Start calls `lobby.start()`. It logs `{code, players + profiles}` and sends `start` to the guests, who show "The host started!". **Session 2:** hook `home.onNetStart(state)` to start the real run.
- Dev helpers: `thugrats.net.host()`, `.join(code)`, `.lobby()`, `.start()`, `.leave()`, `.hero(id)`, and `thugrats.netTest(opts)`.
- `.claude/launch.json` gains `thugrats-online` (port 5191) so these sessions don't fight over a port.

**Strategy:** default **Nostr** works. Two browser-pane tabs on this machine connect in about 1 s. The very first attempt in a fresh pane logged `peer-connect-failed` (SDP exchanged, ICE failed) and never joined; every attempt after a reload connected first time (5 of 5). In the pane STUN gave no srflx candidates, so on this machine it connected via local host/mDNS candidates. mqtt/torrent weren't needed and weren't tried; in 0.27 they're separate `@trystero-p2p/*` packages. Session 4: retry the join once on `peer-connect-failed` or `notFound`, and consider TURN for strict NATs.

**Tests**
- `thugrats.netTest()` uses the loopback and is **16/16 PASS**, both instant and with `{delay: 60, jitter: 30}`. It covers:
  - codes;
  - join and the player list;
  - ping;
  - the profile round trip: the host rebuilds the guest's loadout exactly from a profile that differs from its own save;
  - duplicate-hero rejection and re-pick;
  - the host can't take a guest's hero;
  - the 4-player cap;
  - leave;
  - a killed endpoint;
  - start reaching guests with profiles;
  - the host leaving.
- **Real Trystero, two tabs:**
  - Lenny host + Tony guest: the list agrees on both sides, ping 1–3 ms.
  - A guest joining as Lenny is rejected, picks Tony from the Pick row, and joins.
  - Start → guest shows started.
  - Guest Leave → dropped at once.
  - Host Leave → guest shows "The host left." at once.
  - A closed guest tab → dropped after about 11–12 s (Trystero's peer timeout). The `pagehide` bye didn't arrive when the browser pane closed a tab; it may help in real browsers.
  - Screenshots: `online-session1-lobby.png` in the side-session notes folder.
- `thugrats.smoke({compare: true, coop: true})`: ok, no fails, no diffs. The solo JSON is byte-identical to `docs/coop-baseline.json` (apart from the trailing newline).
- `npx vite build` passes. Trystero is its own chunk (`dist-*.js`, 156 kB / 57 kB gz), loaded only from `transport.js` via `lobby.js`. Both of those are dynamic imports from the Play tab buttons, and none of them are in the startup modulepreloads.

**Left for session 2:** `onNetStart` → host Run with remote seats from the lobby profiles, `NetInput`, pick messages, the snapshot/event stream, and `thugrats.smoke({net: true})`. Also decide map/difficulty selection for online runs (currently the host's Start has no map; suggest the host keeps the map list and a difficulty button doubles as Start while in a lobby).

### Session 2: host side, remote seats, snapshots, events (branch `claude/online-2-0a2ed9`)
**Built**
- **Starting an online run (Play tab, `home.js`).** While hosting, the map list stays visible and the lobby's ▶ Start button is gone. Any difficulty button starts the online run, using the host's hero unlocks. It needs at least one guest; with none it shows a hint and doesn't start. The couch-P2 row is hidden in a lobby. A guest sees "Waiting for host to pick a map", then "The host started the run!".
- **`home.onNetStart(state, mapId, diff)`** (`main.js`) calls `startRun` with the host's hero, then `NetHost.start(run, lobby.t, state.players, {mapId, diff})`. `goHome` calls `run.net.close()`. Retry on an online run goes home. The main loop calls `run.net?.tick(dt)` after `run.update`, also while paused, so guests still see their cards.
- **`src/net/host.js`.**
  - `addRemoteSeat` puts `Save.sandbox(profile)` around `run.addSeat(hero, {input: new NetInput(run)})`, then sets `seat.profile` and `seat.peer`.
  - Seat 0 is the host.
  - `run.net = netHost`. When it is null (solo and couch), every hook is a no-op.
- **`NetInput`** has the `SeatInput` shape: `move/jump/signature/blockJump/menu/poll`.
  - The guest sends its move direction in **world space**. `move()` undoes `run.camYaw`, because the Run turns the stick by the host camera's yaw, so the host turning its camera doesn't steer the guests.
  - Buttons are edge counters. `poll()` turns at most one pending press per button into this frame's edge, so no press is lost between messages.
  - After about 45 frames without input, the seat stands still.
- **`src/net/guest.js`** (no renderer yet). `NetGuest(t)` is created when you join a lobby (`home.netGuest`).
  - It decodes every `snap` into a `SnapshotDecoder` and logs size, KB/s, mob count and its own seat every 5 s.
  - It has `input(wx, wz, held)`, `press(k)`, `pick(i)`, `reroll()`, `banish()`, `me()` and `choice()`.
  - Dev helpers: `thugrats.net.fakeInput(on)` makes the guest walk in a circle and hop every 3 s. Also `thugrats.net.guest()`, `thugrats.net.host_()` (the NetHost) and `thugrats.net.bw()`.
- **Loopback (`transport.js`)**:
  - Each sender→receiver pair now **stays in order**, like an ordered RTCDataChannel. Before this, jitter reordered messages, which breaks delta snapshots.
  - `manual: true` adds a virtual clock (`hub.tick(ms)`, `hub.now`), so sim-speed tests are deterministic.
  - `netTest` is unchanged and still passes.

**Messages** (guest → host). The host acts only for the sender's own seat.
- `in`: `[q, wx, wz, held, nA, nX, nY, nL, nR]`, about 30/s.
  - `q` is a sequence number: stale or out-of-order messages are dropped.
  - `wx, wz` is the world-space move ×100. Its length is clamped to 1.
  - `held` is the button bits, `1 << BTN.*` with `BTN = {a: 0, x: 1, y: 2, l: 3, r: 4}`.
  - `n*` are the total presses so far.
  - A = jump / card confirm, Y = signature / banish on the pick screen, X = reroll, L/R = card left/right. Same meanings as `SeatInput`.
- `pick {n, i}`, `reroll {n}`, `banish {n}`:
  - `n` is the choice id from the snapshot (`S[seat].ch.n`). The host ignores the message if that card set is gone: a late or repeated click can't hit the next set.
  - `i = -1` skips for gold.
  - These call `run.choose(card, seat)`, `run.reroll(false, seat)` and `run.toggleBanish(seat)`. The real-time pick lock (`PICK_LOCK_MS`) still applies, so a guest pick that arrives too early is ignored: send it again.
- `resync {}`: the guest's stream broke. The next snapshot is a key frame.

**Host → guests**
- `begin {map, diff, seed, host, rate: 15, seats: [{i, peer, heroId, name}]}`, sent once.
- `snap`, about 15/s, broadcast: one encoder serves every guest.

**Snapshot layout** (`src/net/snapshot.js`; session 3 decodes it with `SnapshotDecoder`). `snap = {q, f?, b, j?, eb?, e?, s?}`:
- `q`: sequence number. `f: 1` marks a key frame: the first snapshot, and after a `resync`. There are no periodic key frames, because the channel is ordered and reliable.
- `s`: newly interned strings, `{index: string}`. Type keys, hero ids, colours, sfx names and zone kinds are sent once and referenced by index from then on.
- `b`: base64 of the binary tables, in this order: `run, seats, mobs, pickups, tele, objs`.
  - Each table: `uv reset` (1 = clear first), then
    - `uv nNew × [uv idΔ, sv static…, sv dynamic…]`;
    - `uv nUpd × [uv idΔ, uv mask, sv Δ for each set bit]`;
    - `uv nGone × [uv idΔ]`.
  - `uv` = unsigned LEB128 varint; `sv` = zigzag varint.
  - Ids are sorted ascending and delta-coded within each list (`p` restarts at 0 per list).
  - If an entity's static fields change, it is resent as new.
  - Units: positions in **cm**; angles in 1/256 of a turn (deltas may wrap past 0–255: take them mod 256).
  - Fields:
    - `run` (id 0): dyn `[time×10, level, xp, xpNext, gold, kills, contracts]`.
    - `seats` (id = seat index): static `[hero str]`; dyn `[x, z, y, facing, hp, maxHp, shield, flags, reviveT×100, res, moveFacing]`. Flags `SEAT_F`: dead 1, downed 2, moving 4, grounded 8, aiming 16.
    - `mobs` (id = `m.id`, which mobs already had): static `[type str, tier (0 thug, 1 elite, 2 boss, 3 Crime Titan), scale×100]`; dyn `[x, z, y, facing, hp/maxHp×255 (0 = dead), flags]`. Flags `MOB_F`: burn 1, root/frozen 2, slow 4, dead/dying 8, fear 16, windup 32, flash 64.
      - **Deadband:** x/z/y ±3 cm and facing ±4/256. The guest keeps the last value, so crowded thugs jiggling don't cost bytes.
      - A dying mob stays in the table with flag dead until its corpse is removed.
    - `pickups` (ids given by the encoder, a WeakMap): static `[kind str: gem | coin | chest | special kind]`; dyn `[x, z, y, value]`. Gems on the floor cost nothing after their first frame. Only pulled gems update.
    - `tele` (encoder ids): static `[shape (0 circle, 1 donut, 2 cone, 3 line), a, b, angle×100, delay×100, colour str]`; dyn `[x, z, y]`.
      - `a, b` (cm, or degrees×100 for a cone's arc): circle `r, 0`; donut `inner, outer`; cone `len, arc`; line `width, len`.
      - The guest runs the fill timer itself from `delay`.
    - `objs` (encoder ids): static `[cls, key str, seat, size cm]`; dyn `[x, z, angle, aux]`. The `cls` values are listed in `OBJ`:
      - 0 zone (key = kind, size = r);
      - 1 orbit/aura (key = ability id, x/z = owner, angle = orbit angle, aux = count, size = r);
      - 2 trap;
      - 3 goon/summon (key = ability id or `goon`, aux = swinging);
      - 4 decoy;
      - 5 car;
      - 6 mark (aux = mob id).
- `j`: slow JSON, **only when it changed**. Everything is included on a key frame.
  - `S: {[seat]: {a: [[abilityId, level]], it: [[itemId, tier, level, slot]], rr, bn, dn, ch}}`. `ch` is null, or `{n, k: kind, r: reason, b: banishing, c: [card views]}`.
    - A card view is `{t, tier, mx (maxes), ban (banishable now)}` plus fields by type:
      - `newAbility`: `id, n` (ability slot number);
      - `abilityUp`: `id, stat, tn (tier name), eff, lvl`;
      - `item`: `id, eff, was, lv`;
      - `gold`: `amount`.
    - The host sends the texts that depend on its run state. Icons, names and new-ability descriptions come from the guest's own static data. "Planned build" comes from the guest's own save.
  - `R: {p (paused), end, fed, nw (next wave), bw ([x, z, at] boss warning), ti ([[state, stand×10]] Crime Titans), cl (clearedAt), ev ([state, x, z, board×10] evac), cc (chest cost), evq (evacuating)}`.
- **Events.** Each is `[code, ...args]`, batched with the snapshot.
  - Events whose args are all numbers go in `eb`: base64 of `uv count × [uv code index in EV_CODES, uv nArgs, sv args]`. Text events go in `e` as JSON. `decode()` returns the binary ones first, then the text ones.
  - Positions in events are in **dm**.
  - Codes:
    - `n x y z val colour big`: damage number. Hits and crits travel as these; `big` is the crit tier.
    - `k mobId`: kill.
    - `x x z r colour`: explosion.
    - `r x z r colour life×100`: ring, e.g. level-up.
    - `m x0 z0 x1 z1 colour width×100 life×100 y`: beam.
    - `a x z angle×100 r half×100 colour life×100`: melee arc.
    - `B x y z vx vy vz range size×100 colour seat`: hero bullet. Velocities in dm/s.
    - `E x y z vx vy vz size×100 colour`: enemy shot.
    - `L x0 z0 tx tz dur×100 h kind colour small`: a lob.
    - `s sfx`: sound.
    - `u level`: team level-up.
    - `t text`: toast.
    - `b title sub big`: banner (boss, Crime Titan, Feds, signature, evac).
  - Colours, sfx names and kinds are string indexes.
  - Per-snapshot caps on cosmetic bursts: `n` 40, `B` 60, `E` 40, `r/m/a` 20 each. Extras are dropped.
- **Bullets travel as spawn events, not snapshot entries.** One event per shot (about 20 bytes) is far cheaper than resending every live bullet 15 times a second. The guest flies them straight for `range`. Hits show up as `n` and `k`, so pierce and bounce only need to look right.
- **Hooks at the source**, each a no-op when `run.net` is null and none touching `Math.random`:
  - `fx.number`, `explosion`, `ring`, `beam` and `arc`;
  - `combat.shoot`, `enemyShot` and `lob`;
  - `run.kill`;
  - an sfx tap (`setSfxTap` in `audio.js`).
  - Toasts and banners come from a Proxy that `NetHost` puts around `run.ui` and removes on close.

**Bandwidth.** Measured per guest by the net smoke, over 1 s sim windows. Host upload is this × the number of guests.
| run | avg | peak | avg snapshot | peak mobs |
|---|---|---|---|---|
| Lenny + Babyface, Little Italy Normal, 180 s | 4.7 KB/s | 15.0 KB/s | 313 B | 111 |
| 4 players, The Docks Normal, 150 s | 5.2 KB/s | 11.9 KB/s | 346 B | 65 |
| 4 players, Casino Row **Inferno**, 180 s (stress) | 11.5 KB/s | 18.4 KB/s | 759 B | 158 |

On the stress run the binary tables are about 75% of the bytes and the events about 25%. Before the deadband, binary events and dropping periodic key frames, the same Inferno run measured 22.6 KB/s average and 40.8 KB/s peak, with 304 mobs on screen (a different seed path). Mobs dominate. If 300+ thug waves need it, the next levers are:
- sending the binary natively through Trystero instead of base64 (−25%);
- updating far-off mobs at half rate.

**Tests**
- `thugrats.smoke({net: true})` runs only the net runs (`NET_RUNS`): the host Run plus 1 or 3 scripted guests over the loopback, with delay 60 ± 20 ms on the virtual clock.
  - Guest bots see only their decoded snapshots, using the coop bot's rules: revive, ready titan altar, pickups, a circle, and stepping away from thugs.
  - Guests send `in` at 30/s and pick from their card views by message.
  - **All 3 runs pass.**
- Checks:
  - every remote seat moved over 50 m (about 750–900 m), dealt damage, levelled 12–13 times and filled 5 ability slots through `pick` messages (13 / 39 / 52 picks);
  - a `reroll` and two `banish` toggles reached the host;
  - at least 14 snapshots per second;
  - events arrived;
  - for every snapshot, the decoded mob count, pickup count, seat x/z (cm), seat HP, kills and level equal the host's at send time (0 mismatches);
  - a forced stream break makes the guest ask for **one** key frame and recover;
  - average and peak stay under 30 KB/s;
  - no exceptions.
- `thugrats.smoke({compare: true, coop: true})`: ok, no fails, no diffs.
  - The solo JSON is **byte-identical** to `docs/coop-baseline.json`, apart from the trailing newline.
  - Coop is unchanged from session 5: Lenny+Babyface 1315 kills, level 18, simul 17; Tony+Prof 818 kills, Prof down twice and revived once.
- `thugrats.netTest()` passes, both instant and with `{delay: 60, jitter: 30}`.
- `npx vite build` passes. `host` (5.7 kB), `guest` (2.4 kB) and `snapshot` (9.5 kB) are their own lazy chunks. Note: the worktree needed `npm install`, because `trystero` wasn't in the main checkout's `node_modules`.
- **Live, two real tabs over Trystero:**
  - Lenny hosts (code JTTHP); the guest picks Tony and joins.
  - The guest's Play tab says "Waiting for host to pick a map". The host's tab still shows its 6 maps, with "▶ Pick a map and difficulty below…". The ▶ Start button and the P2 row are gone.
  - Clicking Little Italy → Normal starts a run on the host with 2 seats: seat 1 = Tony, with a `NetInput` and a sandboxed profile. `begin` reached the guest (seat 1).
  - With `thugrats.net.fakeInput()` on the guest, the host received about 30 `in` messages per second and 7 hop presses.
  - The browser pane was hidden, so the host's frame loop was throttled. Stepping the host's run by hand for 6 s showed Tony walking a 36 m circle that followed the guest's world-space input, while Lenny stood still.
  - The guest decoded all 141 snapshots in order (avg 131 B, 16 mobs, 68 events) and logged sizes every 5 s.
  - No console errors.

**Left for session 3:**
- The guest puppet run: build meshes from `dec.state.*`, interpolate about 100 ms behind, and play the events (fly `B`/`E`/`L`, numbers, fx, sfx, toasts, banners).
- HUD and camera on the guest's own seat. The pick screen from `S[seat].ch`, which sends `pick/reroll/banish` with `n`.
- The end-of-run summary to each guest, and the guest saving to its own hero. `seatSave` on the host already sandboxes into the guest's profile; that profile now needs sending back.
- The host's HUD still draws remote seats' pick panels. Clicking one picks for that guest, which is harmless but could be disabled.
- The guest's `begin` / `started` don't yet switch it out of the hideout.

**Left for session 4:** prediction, disconnects, and rate/LOD tuning if huge waves need it.

### Session 3: guest side, the puppet run (branch `claude/online-3-13125b`)
**Built**
- **Puppet run (`src/net/puppet.js`).** On `begin`, `home.onNetBegin` → `main.js` builds a puppet with `Puppet.create(guest, {input, ui})`. It is a real `Run`, built inside a blank `Save.sandbox`, so it has no talents, pet or goons of its own. Seats are added in the host's order, so every hero gets its own model, and `run.localIndex` is the guest's seat.
  - `Run.update` returns `this.puppet.update(dt)` when `run.puppet` is set. Nothing else simulates: no director, AI, damage, pickups logic or XP.
  - `run.end` is replaced: pause → Quit goes home.
  - `run.chestCost` reads `R.cc`.
- **Jitter buffer.** `onSnap` only copies the decoded tables into a frame (`t = q / rate`). Every mesh is made in `update()`, so a seeded host in the same page is never disturbed.
  - The play clock follows the newest frame minus 100 ms, nudged smoothly and snapped if it is off by more than 0.5 s.
  - Entities come from the frame after the play clock (B) and are interpolated from the frame before it (A). Angles take the short way round mod 256.
  - Events play when the play clock passes their snapshot.
- **Drawn from snapshots, by id:**
  - **Mobs:** `mobs.make()` and `mobs.draw()`, with the same models and instanced batches as the host. Bosses and titans get their own mesh, and boss bars use an hp estimate from `mobScale`. Elite tint and rings come from the tier. Burn, slow/root and flash come from the flags, and dead uses the death animation. Walk sway comes from the interpolated velocity.
  - **Pickups:** gems and coins in the host's instanced meshes, chests and specials through `pickups.chest/special` (chest label shows the cost), and the market sign.
  - **Telegraphs:** `telegraphs.add` once per id, with the fill timer run locally from `delay`. Removed with a flash when the host resolves them, without one when cancelled.
  - **Objects:**
    - zones (`combat.zone`, textured);
    - orbits/auras (boxes in `oMesh` around the owner's interpolated hero);
    - traps (`combat.trap`);
    - goons (the goon hero model, animated);
    - decoys (`combat.decoy`);
    - cars;
    - marks (a red ring over the marked mob).
  - **Seats:** x/z/y, facing, hp/maxHp/shield, moving/grounded/aiming, downed (the host's revive ring and progress) and the resource meter. `Player.pose(dt, mag)` is the tail of `Player.update`, split out with no behaviour change. Slow JSON gives abilities (`AbilityInst` with level), items (def/tier/level), rerolls, banishes and downs.
  - **Run:** time, level, xp, gold, kills, contracts, Feds, next wave, boss warning, titans (states, altar beams, `titanKills`), `bossKills` (new `R.bk`), cleared, and the evac chopper (animated from `R.ev`; players hidden on `evq`).
- **Events:**
  - `B/E/L` fly as visual-only shots in the Combat's own instanced meshes. The shooter's hero recoils and aims.
  - `n` damage numbers with crit size and colour; `x/r/m/a` fx.
  - `s` sfx (skipped when headless).
  - `u` level-up ring, `t` toasts, `b` banners, `k` a flash on the mob.
- **Local seat.** `run.localIndex` (0 unless online guest) and `run.localSeat`. The HUD reads `localSeat` everywhere:
  - update, tooltips, pause build, signature setting, damage source names, end screen;
  - plates show the others; the meter tab starts on the local seat; "(you)" marks the local seat.
  - The camera follows the local seat. The puppet doesn't do group framing.
  - Solo, couch and the host are unchanged (local seat 0).
- **Guest controls.** Stick → world space using the guest's own camera yaw, which it can turn. Sent at 30/s with jump/signature press counters, not while picking.
- **Guest pick screen.** `Puppet.applyChoice` calls `hud.showNetChoice(view, puppet)` whenever `S[seat].ch` changes. It draws the solo card layout from card views plus local data, and the planned-build tag comes from the guest's own save.
  - Cards, 1/2/3, R/B, the Reroll/Banish/Skip buttons and the pad all go through `puppet.act(k, i)` → `pick/reroll/banish` with `n`.
  - PadNav treats a puppet's pick screen as the solo one.
  - The local pick lock mirrors `PICK_LOCK_MS`. A pick still showing the same `n` after 600 ms is re-sent, so a pick inside the host's lock isn't lost.
- **Host HUD.** Remote seats (`seat.remote`) show a slim "⏳ Guest picking…" panel instead of clickable cards.
- **End of run.** `Run.endCoop` calls `net.sendEnd(result)`. Each guest gets `end`: the shared summary, every seat's rewards (hero and gear by id), `me`, its own sandboxed `profile` after `seatSave`, and its run `log`.
  - `Puppet.finish` saves with `Save.applyNetResult(heroId, profile.heroes[heroId], rep)`: my hero's entry as the host's `seatSave` left it, plus Rep. It stores the log with `storeRunLog`, split out of `RunLog.save`, then shows the co-op end screen.
  - `onSaved` re-sends `hello` with the fresh profile (`lobby.pickHero`), so the host's next run has the new level and gear.
  - Back to the Hideout and Run it back both go home and keep the lobby. The guest waits there, and the host's next `begin` starts a new puppet (the decoder resets on a new `begin`).
- **Dev helpers:**
  - `thugrats.net.end(outcome)` (host): ends the online run now.
  - `thugrats.net.puppet()` (guest).
  - `thugrats.step(secs, dt)`: runs the main loop's frame by hand, for throttled background tabs. `main.js`'s loop body is now `frame(dt)`.

**Tests**
- `thugrats.smoke({net: true})`: guest 1 of every net run is now a real headless puppet `Run` in the same page, stepped every host step outside the seeded `Math.random`. Its UI is a recording stub, and it saves into its own `freshProfile()`. **All 3 runs pass.**
  - Every 15 steps, the frame the puppet shows has exactly the host's mob count at send time: 0 mismatches over 359 / 299 / 359 checks. Against the host's live count, the lag peaks at 11 / 27 / 25 mobs, about 160 ms of spawns and deaths.
  - The guest's hero lies on the segment between the two frames it interpolates (within 5 cm) with the host's HP: 0 mismatches.
  - Events played: 7.3k / 10k / 35k, all codes `B E L a b k m n r s t u x`, 0 errors. It stayed at most 153 ms behind.
  - Pick-screen round trip: the stub's `showNetChoice` → `puppet.act` → host `run.choose` → the screen closes. That's 14 / 13 / 17 picks plus the reroll and banish toggles, with 13–17 card sets opened and closed.
  - At the end the host really ends (`Run.prototype.end`, seat 0 sandboxed too) → `end` → `finish`. The sandboxed guest profile has runs 1, hero XP 509 / 518 / 5026 (level 3 / 3 / 11) and Rep 10 / 5 / 6, and `JSON(Save.data)` is unchanged (the real save is never touched).
  - Bandwidth is unchanged: 4.7 / 5.2 / 11.5 KB/s.
- `thugrats.smoke({compare: true, coop: true})`: ok, no diffs.
  - The solo JSON is **byte-identical** to `docs/coop-baseline.json`.
  - Coop is unchanged: Lenny+Babyface 1315 kills, level 18, simul 17; Tony+Prof 818 kills.
- `thugrats.netTest()` passes, instant and `{delay: 60, jitter: 30}`. `npx vite build` passes; `puppet` is its own 18.8 kB lazy chunk.
- **Live, two real browser-pane tabs over Trystero.** The host is `localhost:5192` (Lenny) and the guest is `127.0.0.1:5192` (Tony): a different origin, so a separate save.
  - Room JMERA; the host clicked Little Italy → Normal. The guest switched into the puppet: seat 1, Tony's HUD and camera, Lenny's plate.
  - **Pick screen:** the guest showed Tony's three cards (Haymaker up / Little Brother / Folding Chair, reroll 2, banish 3). The host showed its own panel plus "⏳ Guest picking…" for Tony. A real key press `2` on the guest gave Tony `little_bro` on the host; `1` on the host took its card.
  - **Moving:** W held on the guest moved Tony 14.6 m north. The host had him at the same spot (3.3, −1.5) while Lenny stood still.
  - **Play:** about 2 minutes of play (106 s sim) with the guest walking a WASD square and picking with `1` from the keyboard. It reached level 10 with 445+ kills, all 5 of Tony's ability slots filled, Lenny downed with his revive ring showing on the guest, numbers, toasts and the boss warning. 0 event errors, 100 ms behind, 0 starved frames at 60 fps with 15.8 snapshots/s.
  - **End:** `thugrats.net.end()` showed the guest the co-op end screen (both heroes' XP and top damage, +4 Rep). The guest's own save went from Tony level 1 / 0 XP / 0 runs / Rep 0 / 0 logs to level 2 / 187 XP / 1 run / Rep 4 / 1 log, in `127.0.0.1` localStorage.
  - **After the run:** Back to the Hideout kept the lobby ("Waiting for the host to pick a map"). The host's next run switched the guest straight into a new puppet. After a third run the host's lobby held the guest's refreshed profile (runs 1 → 2).
  - No console errors in either tab.
  - **How the tabs were driven:** the browser pane was hidden. The fronted guest tab ran its own 60 fps loop. The background host tab ran about 2 animation frames/s, so it was driven by a MessageChannel loop calling `thugrats.step(dt)` with the real elapsed time. Note: early on I drove the guest tab too, which doubled its frames and made its play clock outrun the buffer (every frame starved). With the guest on its own loop: 0 starved.
  - Screenshots are in the shared notes folder: `online-session3-guest-picks.jpg`, `online-session3-host-guest-picking.jpg`, `online-session3-guest-fight.jpg`, `online-session3-guest-end.jpg`.

**Known visual gaps on the guest**
- **Not in the snapshot:**
  - The damage meter is empty: there is no per-seat `dmgBy` (the end screen has it from `end`).
  - No ability cooldown sweeps.
  - Item readouts (`short()`) are blank: no item power.
  - Pause-screen stats are a blank profile's (only max HP is real).
  - Banished names are missing on the pick screen.
- **Looks simplified:**
  - Bullets fly their full range: no stop on hit, no pierce or bounce, only straight lines.
  - Orbits are plain coloured boxes (not the cash, gloves or drone models), and there are no aura discs.
  - Goons all use the `goon` model.
  - Decoys use the active seat's hero print.
  - Dash shadows, heal and magnet burst fx and the molotov trail aren't sent.
  - Boss bar HP is an estimate from `mobScale` at first sight.
  - Explosions may play their sound twice (local fx sound plus the host's `s` event).
- The pause menu doesn't pause the host. Quit leaves the run, and the host keeps the guest's seat standing still (session 4: disconnects).
- Movement has the full round trip plus 100 ms delay: no prediction yet.

**Left for session 4**
- Client-side prediction and reconciliation for the guest's hero.
- Latency, jitter and loss tests on the loopback against the puppet (the net smoke already has the hooks: `P.shown`, `pvCheck`).
- Disconnects (guest quits mid-run → seat down/removed; host leaves → rewards so far).
- 4-player HUD polish: the meter needs per-seat `dmgBy` in the slow JSON at about 1/s.
- Rate/LOD tuning if needed. README "Online co-op".

### Session 4: feel and robustness (branch `claude/online-4-090f5a`)
**Built**
- **Client-side prediction (`puppet.js` `predict` / `reconcile`).**
  - The guest moves its own hero every frame through `Player.move`, the same code as the host. `Player.update` is now `pose(dt, move(...))`, with no behaviour change. `move` does walking, world solids, ramps, decks, jumping, gravity, turning and the co-op tether.
  - The guest predicts with the exact move it last sent. `NetGuest.input` keeps the quantised `wx/wz`, and a jump press is applied locally at once.
  - It keeps a history of `{q, dt, move, y}`. The host echoes `msg.k = per seat [last input q applied, ms it has been applied]`.
  - On each snapshot the guest restarts from the host's x/z, skips the part of input `q` the host has already applied, and replays the rest through `world.collide`. The difference fades out at 10/s, or snaps past 2 m. Vertical is local; y snaps only if it's off by more than 2 m, or by 0.3 m while both are grounded.
  - Prediction is off while downed, dead, gone or evacuating: the seat then interpolates like before. Teammates and mobs are still interpolated 100 ms behind.
  - Input goes out at 30/s, or at once when the stick or jump changes.
  - The move speed comes from seat slow JSON `sp`.
  - Dev: `thugrats.net.predict(false)` turns it off, to compare.
- **Reliability.**
  - Trystero's data channels are reliable and ordered, so on a real connection nothing is lost. The loopback's `loss` is a stress test.
  - Messages that must arrive are still confirmed:
    - `begin` is re-sent every 1 s until the guest's first `in` (the guest acks with `in [-1…]`);
    - `end` is re-sent until the guest answers `endok`;
    - picks were already re-sent after 600 ms while the same `n` is still open (session 3).
  - The guest drops duplicate `begin`s (same seed) and `end`s (same time).
  - A lost snapshot breaks the delta stream, so the guest asks for a key frame, and asks again every 8 snapshots in case that ask was lost.
  - **Key frames now carry every interned string.** Before this, a lost snapshot could lose a mob type for good.
- **Disconnects.**
  - **Guest drops** (`onPeer` leave, `bye` on tab close, or `quit` from its pause menu): `NetHost.dropped` sets `seat.left`, removes the input, knocks the hero down (no revive), and clears its open cards so nobody waits on them. The host gets a "📡 X lost connection" toast.
  - After 20 s, `removeSeat` sets `seat.gone`: the hero is hidden and dead, and no longer counts for `coopScale`, the tether centre or the camera framing. Its flag `SEAT_F.gone` (32) hides it on guests. `openSeatChoices` skips dropped seats, and the run carries on.
  - **Host leaves** (`onPeer` leave or `bye`): `Puppet.hostLeft` shows a "📡 Host left" banner, then pays my hero what the run earned so far, with the host's own `endCoop` formula, from the last snapshot (kills, time, bosses, titans, cleared) and my save's hero training. It counts the run, unlocks the titan gear dropped for me (`gd` in seat slow JSON) and adds quit-run Rep. Then it shows the co-op end screen with a "The host left…" line. There is no run log in this case.
  - **Join retry:** on `peer-connect-failed` (`t.onError`), or when no host answers in 10 s, `Lobby.retry` leaves the room and joins once more. It says `notFound` only 20 s after the retry. `home.js` rebuilds the NetGuest on the new transport.
  - The guest's pause menu is titled "Menu: online, the game keeps running!"
- **Visual gaps closed.**
  - The damage meter and overkill per seat, plus item power (`msg.d`, about 1/s). Item readouts and the pause build now show numbers.
  - Cooldown sweeps (`msg.c`, about 5/s, counted down locally in between).
  - Bullets stop on hit: `B` carries a bullet id. When a bullet dies early, the host sends `K id distance(dm)` (new code, appended to `EV_CODES`), and the guest's copy stops after that distance. Only for bullets that were actually sent (the 60/snapshot cap).
  - Sounds: the host's sfx tap passes `minGap` and spaces out its `s` events by it. The guest plays them with no extra gap. The evac's own `titan` sound is muted on the guest, since the host's arrives as an event. `fx.explosion` never played a sound, so I found no separate double-explosion sound.
- **Bandwidth levers** (needed: the extra ack traffic moves the loopback's jitter RNG, so the seeded stress run now takes a heavier path, up to 303 mobs, where 158 before).
  - **Flying gems and coins:** the pickup row gains `pull` (seat + 1). It is sent once; after that the host holds the row and the guest flies it with `Pickups.update`'s rule. A magnet used to cost 17 KB in one second, now 0.4 KB.
  - **Mob rate by distance:** full rate within 8 m (on either axis) of the nearest hero, half rate to 14 m, a third beyond (by id).
  - The host logs `peakParts`: the bytes per message part and per binary table in the peak second.

**Tests**
- `thugrats.smoke({net: true})`: **all 3 pass.**

  | run | KB/s | peak | peak mobs | reconciles | mean / max correction | over 50 cm | snaps |
  |---|---|---|---|---|---|---|---|
  | Lenny + Babyface | 4.3 | 9.5 | 97 | 2697 | 0.10 / 1.16 m | 1.3% | 0 |
  | 4p Docks, guest 3 drops at 100 s | 5.9 | 9.6 | 63 | 2246 | 0.10 / 0.98 m | 1.6% | 0 |
  | 4p Casino Inferno | 16.9 | 27.3 | 253 | 2696 | 0.08 / 0.91 m | 1.0% | 0 |

  - On the Docks run, the dropped seat is downed, then gone, hidden, and the scaling equals 3 seats. The run kept going (147 of 150 s).
  - The predicted hero is about 0.4 m from the host's *live* position on average. That is expected, because it runs one-way-latency ahead.
- `thugrats.smoke({net: true, lag: true})`, at 120 ± 30 ms with 2% of all messages lost: **all 3 pass.**
  - 4.8 / 8.0 / 16.4 KB/s. Prediction mean corrections were 0.15 / 0.13 / 0.04 m, with 0 snaps.
  - Picks still go through: 11 / 33 / 43. The guest saved its rewards every time (`end` resent until `endok`). The forced stream breaks recovered (56–144 key frames).
  - Looser thresholds under lag:
    - correction mean under 0.25 m and under 5% over 50 cm;
    - at least 12 snapshots/s;
    - game time at least 75%, because picks pause the run and take longer;
    - the peak isn't checked, since every lost snapshot costs a key frame (41 KB/s peak on Inferno).
- `thugrats.smoke({compare: true, coop: true})`: ok, no diffs. The solo JSON is **byte-identical** to `docs/coop-baseline.json`. Coop is unchanged: 1315 kills and level 18; 818 kills and level 13.
- `thugrats.netTest()` passes, instant and `{delay: 60, jitter: 30}`. `npx vite build` passes (puppet 23.6 kB, host 9.0 kB, snapshot 10.2 kB, guest 3.2 kB).
- **Live, real browser-pane tabs over Trystero** (host `localhost:5191`, guests `127.0.0.1:5191`). The host tab was stepped by a MessageChannel loop when hidden, and auto-picked its cards.
  - **Input → visible motion on the guest** (a real key event until the hero model moves 5 cm), 8 presses each, at about 1 ms ping: **prediction off 143–165 ms, on 4–16 ms**, one frame. Mean correction while on: 0.001 m. Over a real connection, "off" adds the round trip on top.
  - **Closing the host tab mid-run** (78 s in, no `bye`): the guest noticed after about 9 s (WebRTC timeout) and showed "Busted! … 📡 The host left". Tony went from level 1 / 0 XP / 0 runs to level 2 / 37 XP / 1 run (+157 hero XP), with Rep 0 → 3, in the guest's own save. The lobby status was `hostLeft`.
  - **Closing the guest tab mid-run:** the host noticed after about 8 s, Tony went down, and after 20 more seconds he was removed and hidden. The scaling went from HP ×1.6 / spawn ×1.35 to ×1 / ×1 (solo), and the run kept going. This test caught the stalled-picks bug, now fixed and covered by the smoke drop case.
  - **4 players (host + 3 guest tabs):** all joined in about 2 s. The fronted guest (Boom, seat 2) shows 3 teammate plates (Lenny, Tiny, Professor), 4 meter tabs, damage in every seat's meter, its camera on Boom, and 0 event errors.
  - Screenshots in the notes folder: `online-session4-guest-predicted.jpg`, `online-session4-host-left.jpg`, `online-session4-4players-guest.jpg`.

**Known limitations** (for playing with a friend)
- **No relay (TURN) server:** about 1 connection in 10 (strict office, school or mobile NATs) can't connect. The join retries once, then says it couldn't connect; try another network or a phone hotspot.
- **No rejoin:** a guest who drops is downed, then removed after 20 s. They can rejoin the lobby for the next run.
- **Disconnects take a few seconds to notice:** a closed tab is usually instant (`bye`), but a crash or network drop takes about 8–12 s (WebRTC timeout).
- **Host leaving:** guests keep XP, Rep and gear so far, but get no run log for that run.
- **The host's menu still pauses the whole game.** Only the guest's menu doesn't pause.
- **Your own hero is predicted; everything else is drawn about 0.1 s behind the host.** So a thug can seem to touch you a moment before or after the hit lands. Dashes, knockback or tether pulls the host applies show as short smooth corrections.
- **Simplified visuals still on guests:** orbits are plain boxes and there are no aura discs, all goons use one model, decoys use the guest's hero print, bullets don't pierce or bounce on screen, dash and heal fx aren't sent, and banished names are missing on the pick screen.
- **Bandwidth:** about 4–6 KB/s per guest on Normal and about 17 KB/s (peak about 27) on Inferno with 250–300 thugs. The host uploads that × the number of guests. Fine on home connections.

**Left for later:** a TURN relay option, rejoin mid-run, native binary snapshots (about −25%), model-accurate orbits and decoys, and a dropped guest's run log.
