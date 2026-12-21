import * as THREE from 'three';
import './assets/mobModels.js';
import './assets/props.js';
import { loadManifest, exportHeroGLB } from './assets/models.js';
import { heroById } from './heroes/index.js';
import { mapById } from './data/maps.js';
import { Input, SeatInput } from './input.js';
import { storedRuns, exportRuns } from './game/runlog.js';
import { Evac } from './game/evac.js';
import { Run } from './game/run.js';
import { Hud } from './ui/hud.js';
import { HomeScreen } from './ui/home.js';
import { PadNav } from './ui/padnav.js';
import { Save } from './save.js';
import { IS_TOUCH, LITE } from './device.js';

document.body.classList.toggle('touch', IS_TOUCH);

const renderer = new THREE.WebGLRenderer({ antialias: !LITE, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, LITE ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.domElement.id = 'game';
document.body.prepend(renderer.domElement);

await loadManifest();

const input = new Input();
const fade = document.getElementById('fade');
const fadeTo = (v) => new Promise((r) => { fade.style.opacity = v; setTimeout(r, 360); });
let busy = false;
async function transition(fn) {
  if (busy) return;
  busy = true;
  await fadeTo(1);
  await fn();
  resize();
  await fadeTo(0);
  busy = false;
}

let run = null;
let last = null; // {heroId, mapId, diff}

const hud = new Hud({
  onHome: () => transition(goHome),
  onRetry: () => transition(() => (last.net ? goHome() : startRun(last.heroId, last.mapId, last.diff, last.p2))),
});

const home = new HomeScreen({
  onPlay: (heroId, mapId, diff, p2) => transition(() => startRun(heroId, mapId, diff, p2)),
});

// online co-op host (docs/coop-phase2.md): a difficulty button in the lobby starts a run with a seat per guest
home.onNetStart = (state, mapId, diff) => transition(async () => {
  const L = home.lobby;
  const me = state.players.find((p) => p.host);
  startRun(me.heroId, mapId, diff);
  last.net = true;
  const { NetHost } = await import('./net/host.js');
  NetHost.start(run, L.t, state.players, { mapId, diff });
  renderer.compile(run.scene, run.camera); // the guests' heroes too
});

// online co-op guest (docs/coop-phase2.md, session 3): the host's `begin` switches into a puppet run
home.onNetBegin = (guest) => transition(async () => {
  const { Puppet } = await import('./net/puppet.js');
  run?.puppet?.close();
  run?.dispose();
  home.hide();
  last = { net: true };
  run = Puppet.create(guest, { input, ui: hud.api });
  run.puppet.onQuit = () => transition(goHome);
  run.puppet.onSaved = (heroId) => { const L = home.lobby; if (L?.role === 'guest') L.pickHero(heroId); };
  hud.attach(run);
  input.setTouchEnabled(true);
  active = 'run';
  renderer.compile(run.scene, run.camera);
});

function startRun(heroId, mapId, diff, p2 = null) {
  run?.dispose();
  last = { heroId, mapId, diff, p2 };
  home.hide();
  run = new Run({ hero: heroById(heroId), map: mapById(mapId), diff, input, ui: hud.api });
  // couch co-op: player 2 = second pad (or IJKL keys) on their hero's real save; P1 keeps keyboard + first pad
  input.padSlot = p2 ? 0 : null;
  if (p2) {
    const s2 = run.addSeat(heroById(p2), { input: new SeatInput(input, 1) });
    s2.stashOn = Save.stash(1);
    s2.stashChest = Save.stashChest(1);
  }
  hud.attach(run);
  input.setTouchEnabled(true);
  active = 'run';
  renderer.compile(run.scene, run.camera);
}

function goHome() {
  run?.net?.close();
  run?.puppet?.close(); // an online guest stays in the lobby for the host's next run
  run?.dispose();
  run = null;
  hud.detach();
  input.setTouchEnabled(false);
  input.padSlot = null;
  home.show();
  active = 'home';
}

let active = 'home';
home.show();

const padNav = new PadNav({
  input,
  getRun: () => run,
  onPause: () => { if (active === 'run' && run && !run.ended && !run.picking) hud.togglePause(); },
  onBack: (layer) => { if (layer === 'pause') hud.togglePause(false); else if (layer === 'home') home.back(); },
});

function resize() {
  if (!innerWidth || !innerHeight) return;
  renderer.setSize(innerWidth, innerHeight);
  const aspect = innerWidth / innerHeight;
  home.resize(aspect);
  run?.resize(aspect);
}
addEventListener('resize', resize);
window.visualViewport?.addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 300));
resize();

document.getElementById('loading').remove();
fadeTo(0);

let prev = performance.now();
let lastLoop = prev; // when the animation loop last ran
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - prev) / 1000);
  prev = now;
  lastLoop = now;
  frame(dt);
});

// Online runs keep going when the browser stops the animation loop (a hidden tab, a minimised window), which
// would freeze the host's game for everyone and stop a guest's input and acks. During an online run a worker's
// timer (not throttled like the page's) checks ~30 times a second; if the loop has stalled it steps the game
// without drawing. Solo and couch co-op never start it.
const online = () => active === 'run' && run && (run.net || run.puppet);
let bgTicker = null;
function syncBackground() {
  if (online()) {
    if (bgTicker) return;
    bgTicker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33);'], { type: 'text/javascript' })));
    bgTicker.onmessage = () => {
      if (!online()) return syncBackground();
      const now = performance.now();
      if (now - lastLoop < 150) return; // the animation loop is running: it does the stepping
      let left = Math.min(0.25, (now - prev) / 1000); // catch up a late tick, but never a huge jump
      prev = now;
      while (left > 1e-4) { const dt = Math.min(0.05, left); frame(dt, false); left -= dt; }
    };
  } else if (bgTicker) {
    bgTicker.terminate();
    bgTicker = null;
  }
}
document.addEventListener('visibilitychange', syncBackground);
setInterval(syncBackground, 1000); // starts / stops with online runs (also one that starts in a hidden tab)

/** One frame of the game (the animation loop; thugrats.step() runs it by hand in a throttled background tab). */
function frame(dt, draw = true) {
  if (run) for (const s of run.seats) s.input?.poll?.(); // co-op seats' pads / keys, once per frame
  padNav.update(dt, active === 'run');
  if (active === 'run' && run) {
    run.update(busy ? 0 : dt);
    run.net?.tick(busy ? 0 : dt); // online host: snapshots + events to the guests
    hud.update(dt);
    if (draw) renderer.render(run.scene, run.camera);
  } else {
    home.update(dt);
    if (draw) renderer.render(home.scene, home.camera);
  }
  input.endFrame();
}

// Debug helpers: thugrats.xp(500), thugrats.time(300), thugrats.gold(500) ...
window.thugrats = {
  renderer, Save,
  get run() { return run; },
  exportGLB: exportHeroGLB,
  heroXp: (n, hero = home.heroId) => { Save.addHeroXp(hero, n); home.render(); },
  xp: (n) => run?.addXp(n, true),
  gold: (n) => run?.addGold(n, true),
  time: (s) => { if (run) { run.time += s; run.nextWave = Math.max(run.nextWave, run.time + 5); } },
  ability: (id) => run?.addAbility(run.hero.abilities.find((a) => a.id === id)),
  god: () => { if (run) run.hurtPlayer = () => {}; },
  home,                                   // the hideout screen
  runs: () => storedRuns(),               // run logs kept in this browser
  exportRuns: () => exportRuns(),         // download them as one JSON file
  raid: { // raids (game/raid.js): play(diff, hero, p2, map) starts one (the_yard / the_scrapyard); skip(5) jumps to 5 s before the boss wakes
    play: (diff = 0, hero = home.heroId, p2 = null, map = 'the_yard') => transition(() => startRun(hero, map, diff, p2)),
    skip: (left = 5) => run?.raid?.skip(left) ?? 'not a raid',
    get state() { return run?.raid ? { state: run.raid.state, phase: run.raid.phase, farmLeft: Math.round(run.raid.farmLeft), bossHp: run.raid.boss ? Math.round(run.raid.boss.hp) : null, mode: run.raid.boss?.brain?.mode, stats: run.raid.boss?.brain?.stats } : null; },
    hurt: (frac = 0.5) => { const b = run?.raid?.boss; if (b && !b.dead) { b.hp = Math.max(1, b.maxHp * frac); } return b?.hp; }, // dev: set the boss to a share of its HP
  },
  clear: () => { if (run && run.clearedAt == null) { run.clearedAt = run.time; run.evac = new Evac(run); } }, // skip to the evac
  touch: IS_TOUCH,
  step: (secs = 1, dt = 1 / 60) => { for (let i = Math.round(secs / dt); i > 0; i--) frame(dt); return run?.time ?? null; }, // dev: run frames by hand (hidden tabs throttle the loop)
  // AOE look picker: a run with every ground zone laid out around you and buttons to switch styles live
  aoe: async (mapId = 'little_italy') => {
    const { ZONE_STYLES, setZoneStyle, ZU } = await import('./game/zoneStyle.js');
    if (!run) { window.thugrats.play(mapId); await new Promise((r) => setTimeout(r, 1500)); }
    if (!run) return 'no run';
    run.hurtPlayer = () => {};
    const p = run.player, kinds = ['fire', 'gas', 'slime', 'cement', 'smoke', 'void', 'ice', 'glass'];
    kinds.forEach((kind, i) => {
      const a = (i / kinds.length) * Math.PI * 2;
      run.combat.zone({ x: p.x + Math.sin(a) * 7, z: p.z + Math.cos(a) * 7, r: kind === 'void' ? 3.2 : 2.6, kind, life: 1e9, dps: kind === 'fire' ? 1 : 0 });
    });
    document.getElementById('aoe-pick')?.remove();
    const box = document.createElement('div');
    box.id = 'aoe-pick';
    box.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;display:flex;gap:6px;background:#000a;padding:8px;border-radius:10px;font:600 14px system-ui';
    const paint = () => [...box.children].forEach((b, j) => { b.style.background = j === ZU.uStyle.value ? '#ffd23f' : '#333'; b.style.color = j === ZU.uStyle.value ? '#000' : '#fff'; });
    ZONE_STYLES.forEach((name, i) => {
      const b = document.createElement('button');
      b.textContent = `${i + 1}. ${name}`;
      b.style.cssText = 'border:0;border-radius:6px;padding:6px 10px;cursor:pointer';
      b.onclick = () => { setZoneStyle(i); paint(); };
      box.append(b);
    });
    document.body.append(box);
    paint();
    return ZONE_STYLES;
  },
  raidLab: Object.assign((opts) => import('./dev/raidLab.js').then((m) => m.raidLab(opts)), { // headless raid runs with a dodging bot (dev)
    online: (opts) => import('./dev/raidLab.js').then((m) => m.raidOnline(opts)), // host + one puppet guest over the loopback
  }),
  balance: (opts) => import('./dev/balance.js').then((m) => m.balance(opts)), // per-ability damage lab (dev)
  smoke: (opts) => import('./dev/smoke.js').then((m) => m.smoke(opts)), // seeded headless runs (docs/coop-phase1.md)
  levels: (opts) => import('./dev/levels.js').then((m) => m.levels(opts)), // 3D check: spawns, loot and shots on every floor of every map (dev)
  play: (mapId = 'little_italy', diff = 0, hero = home.heroId, p2 = null) => transition(() => startRun(hero, mapId, diff, p2)),
  // couch co-op without a second pad: offer "Add player 2" on the Play tab (player 2 on IJKL / Right Shift / O / U)
  p2: (on = true) => { home.p2Keys = on; home.render(); return on; },
  // online co-op (docs/coop-phase2.md): the same lobby as the Play tab's Host online / Join
  net: {
    host: () => home.netGo(() => home.netLib().then(({ Lobby }) => Lobby.host({ heroId: home.heroId }))).then(() => home.lobby?.code),
    join: (code) => home.netGo(() => home.netLib().then(({ Lobby }) => Lobby.join(code, { heroId: home.heroId }))).then(() => home.lobby?.status ?? home.netError),
    lobby: () => { const L = home.lobby; if (!L) return null; console.table(L.players); return { role: L.role, code: L.code, status: L.status, error: L.error, selfId: L.selfId, players: L.players }; },
    start: () => home.lobby?.start(),
    leave: () => home.netLeave(),
    hero: (id) => home.setHero(id),
    host_: () => run?.net ?? null,                       // the NetHost of an online run (host)
    guest: () => home.netGuest ?? null,                   // the NetGuest (guest)
    bw: () => run?.net?.bandwidth() ?? null,              // host: bytes per second per guest
    end: (outcome = 'quit') => { if (run?.net) run.end(outcome); return run?.result ?? null; }, // host: end the online run now (every guest gets its summary)
    puppet: () => run?.puppet ?? null,                    // guest: the puppet run's Puppet (stats, frames)
    predict: (on = true) => { if (run?.puppet) run.puppet.predictOn = !!on; return run?.puppet?.pstats ?? 'not a guest'; }, // guest: prediction on / off (compare the feel)
    fakeInput: (on = true) => (home.netGuest ? (home.netGuest.fakeInput(on), on) : 'not a guest'), // guest: walk in a circle
  },
  netTest: (opts) => import('./net/netTest.js').then((m) => m.netTest(opts)), // lobby over the in-memory loopback
};
// dev: print the run's seats (co-op heroes) and which one is active
if (import.meta.env.DEV) {
  // co-op test: a second hero next to seat 0 (fresh profile, start ability); {mirror: true} copies seat 0's stick
  window.thugrats.addSeat = (heroId, opts) => import('./dev/smoke.js').then((m) => m.addSeatTo(run, heroId, opts));
  window.thugrats.seats = () => {
    if (!run) return console.log('no run'), [];
    const rows = run.seats.map((s) => ({ ...s.summary(), active: s === run.seat }));
    console.table(rows);
    return run.seats;
  };
}
