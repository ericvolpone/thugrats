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
