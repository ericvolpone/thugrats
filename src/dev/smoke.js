/**
 * Smoke runs: a fixed set of seeded, headless single-player runs that prove the
 * game isn't fundamentally broken, and a baseline to compare refactors against.
 *
 *   await thugrats.smoke()                 run the set, log a table, return {rows, results, json}
 *   await thugrats.smoke({compare: true})  ...and flag numbers that moved >10% from docs/coop-baseline.json
 *   await thugrats.smoke({save: true})     ...and write them to docs/coop-baseline.json (dev server only)
 *   await thugrats.smoke({download: true}) ...or download them as coop-baseline.json
 *   await thugrats.smoke({only: [0, 3]})   just some of the runs (by index)
 *   await thugrats.smoke({specs: [{hero: 'tony', hero2: 'prof', map: 'the_quarry', diff: 'normal', secs: 180, god: true, seed: 9}]})
 *                                          any runs you like (also with net: true, as NET_RUNS-style specs)
 *
 * Every run: Math.random is a seeded PRNG (swapped in only while the run steps,
 * restored in a finally), fixed step 1/30, a fresh in-memory profile (no talents,
 * gear or Rep upgrades; nothing is written to the real save), sounds off, a bot that
 * walks to ready Crime Titan altars / nearby pickups / a slow circle, and
 * deterministic card picks (first card in the planned build, else the first card).
 */
import { heroById } from '../heroes/index.js';
import { mapById, DIFFICULTIES } from '../data/maps.js';
import { Run } from '../game/run.js';
import { FlowField } from '../game/flow.js';
import { Save } from '../save.js';
import { silenceSfx } from '../audio.js';
import { mobGeometry, propGeometry } from '../assets/models.js';
import { MOBS, BOSSES } from '../data/mobs.js';
import { zoneTexture, ZONE_LOOK } from '../game/zoneTex.js';
import { seeThroughMaterial } from '../game/seeThrough.js';
import { Sprite } from 'three';
import { SEAT_F, MOB_F } from '../net/snapshot.js';

const baselineFile = import.meta.glob('../../docs/coop-baseline.json', { eager: true, import: 'default' });
const BASELINE = Object.values(baselineFile)[0] ?? null;

const DT = 1 / 30;
const CHUNK = 600; // steps between yields to the browser (Math.random is restored while yielded)
const TOL = 0.1;   // compare: flag anything that moved more than 10%

/** Planned builds (the start ability plus four), used for deterministic picks. */
export const BUILDS = {
  lenny: ['pistol', 'tommy', 'racket', 'goon', 'driveby'],
  tony: ['haymaker', 'ground_pound', 'bottle', 'lariat', 'folding_chair'],
  boom: ['dynamite_stick', 'pipe_bomb', 'napalm', 'firecrackers', 'rockets'],
  ghost: ['shadow_step', 'knives', 'poison_dart', 'caltrops', 'shuriken'],
  babyface: ['rifle', 'double_tap', 'ricochet', 'uzi', 'sawed_off'],
  prof: ['pudding_blaster', 'tesla', 'freeze_ray', 'acid_rain', 'drones'],
  wheels: ['hubcap', 'shoulder_check', 'slipstream', 'tire_iron', 'drift'],
};

const D = Object.fromEntries(DIFFICULTIES.map((d, i) => [d.id, i]));

/** The fixed set. god = hero can't be hurt; long = must see a Crime Titan spawn. */
export const SMOKE_RUNS = [
  { hero: 'lenny', map: 'little_italy', diff: 'normal', secs: 300, god: true, long: true, seed: 101 },
  { hero: 'ghost', map: 'the_docks', diff: 'normal', secs: 240, god: false, seed: 102 },
  { hero: 'boom', map: 'casino_row', diff: 'normal', secs: 300, god: true, long: true, seed: 103 },
  { hero: 'lenny', map: 'chinatown', diff: 'normal', secs: 240, god: false, seed: 104 },
  { hero: 'babyface', map: 'coney_island', diff: 'normal', secs: 300, god: true, long: true, seed: 105 },
  { hero: 'prof', map: 'the_heights', diff: 'normal', secs: 240, god: false, seed: 106 },
  { hero: 'ghost', map: 'the_heights', diff: 'normal', secs: 300, god: true, long: true, seed: 107 },
  { hero: 'tony', map: 'little_italy', diff: 'vendetta', secs: 180, god: false, seed: 108 },
];

/**
 * Co-op (session 3): 2-seat runs, checked but kept out of the solo baseline. Seat 1 gets its own bot.
 * Checks: no exceptions, every seat's abilities deal damage, every seat levels up and picks cards,
 * and in the mortal run thugs hurt seat 1 too.
 */
export const COOP_RUNS = [
  { hero: 'lenny', hero2: 'babyface', map: 'little_italy', diff: 'normal', secs: 240, god: true, seed: 201 },
  { hero: 'tony', hero2: 'prof', map: 'the_docks', diff: 'normal', secs: 180, god: false, seed: 202 },
];

/**
 * Online (phase 2, session 2): the host Run plus scripted fake guests over the loopback
 * (60 ± 20 ms, virtual clock). Each guest bot reads only its decoded snapshots and sends
 * input / picks as messages. Run with thugrats.smoke({net: true}) (only these runs).
 */
export const NET_RUNS = [
  { hero: 'lenny', guests: ['babyface'], map: 'little_italy', diff: 'normal', secs: 180, god: true, seed: 301 },
  // guest 3 closes its tab at 100 s (no goodbye): its seat goes down, then leaves the run 20 s later
  { hero: 'tony', guests: ['prof', 'boom', 'ghost'], map: 'the_docks', diff: 'normal', secs: 150, god: true, seed: 302, drop: { guest: 3, step: 3000 } },
  // the bandwidth stress case: 4 players on Inferno (×10 thug HP, so the streets fill up)
  { hero: 'lenny', guests: ['tony', 'boom', 'prof'], map: 'casino_row', diff: 'inferno', secs: 180, god: true, seed: 303, stress: true },
];
const NET_BUDGET = 30; // KB/s per guest

/** Add a seat to a live run with a fresh in-memory profile (no talents, gear or Rep upgrades). */
export function addSeatTo(run, heroId, { mirror = false, input = null } = {}) {
  const hero = heroById(heroId);
  if (!run || !hero) throw new Error(`addSeat: ${run ? `no hero "${heroId}"` : 'no run'}`);
  const profile = freshProfile();
  const restore = Save.sandbox(profile);
  try {
    const seat = run.addSeat(hero, { input: mirror ? 'mirror' : input });
    seat.profile = profile; // its end-of-run rewards go here, never to the real save
    return seat;
  } finally { restore(); }
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const freshProfile = () => ({
  v: 3, heroes: Object.fromEntries(Object.entries(BUILDS).map(([id, build]) => [id, {
    level: 1, xp: 0, peak: 1, asc: 0, tokens: 0, talents: {}, gear: {}, equip: {}, clears: {}, startAbility: null, build: [...build], runs: 0, bestKills: 0,
  }])),
  clears: {}, rep: 0, repTotal: 0, markers: 0, account: {}, settings: { sfx: 0, music: 0, shake: true },
});

const noop = () => {};
export const stubUi = () => new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : noop) });

/**
 * Maps with raised floors (map.spawnTop: islands, tiers): walking straight at a target up on
 * another island just drops you in the pit. The bot keeps its own flow field seeded at the
 * target (the mobs' pathing, flow.js) and follows it instead. Null = walk straight.
 */
export function levelRoute(st, world, px, pz, py, tx, tz) {
  if (!world.map.spawnTop || Math.hypot(tx - px, tz - pz) < 3) return null;
  st.ff ??= new FlowField(world);
  st.ff.t = 0;
  st.ff.update(1, tx, tz, world.standY(tx, tz));
  return st.ff.dir(px, pz, py);
}

/** Bot controls: walk to a ready titan altar, else the nearest pickup, else a slow circle,
 *  while stepping away from thugs that get close. Stuck against a wall for a second:
 *  sidestep (alternating sides) and hop for a moment. */
function botInput(getRun) {
  const st = { sx: 0, sz: 0, sampleT: 0, detourUntil: -1, side: 1, jump: false };
  const move = () => {
    const r = getRun();
    if (!r) return { x: 0, y: 0 };
    const p = r.player;
    let tx = null, tz = null;
    const t = r.titans.find((tt) => tt.state === 'ready');
    const down = r.seats.find((s) => s.player.downed && s !== r.seat); // co-op: go revive a teammate first
    if (down) { tx = down.player.x; tz = down.player.z; }
    else if (t) [tx, tz] = t.pos;
    else {
      let best = 30 * 30;
      for (const list of [r.pickups.gems, r.pickups.coins, r.pickups.chests]) {
        for (const g of list) {
          const d = (g.x - p.x) ** 2 + (g.z - p.z) ** 2;
          if (d < best) { best = d; tx = g.x; tz = g.z; }
        }
      }
      if (tx == null) { const a = r.time * 0.12; tx = Math.sin(a) * 25; tz = Math.cos(a) * 25; }
    }
    let dx = tx - p.x, dz = tz - p.z;
    let len = Math.hypot(dx, dz);
    if (len > 0.3) { dx /= len; dz /= len; } else { dx = 0; dz = 0; }
    const f = levelRoute(st, r.world, p.x, p.z, p.grounded ? p.y : p.ground, tx, tz);
    if (f) { dx = f.x; dz = f.z; }
    // stuck check, once a second
    if (r.time >= st.sampleT + 1) {
      if (len > 2 && Math.hypot(p.x - st.sx, p.z - st.sz) < 1 && r.time >= st.detourUntil) {
        st.detourUntil = r.time + 1.5;
        st.side = -st.side;
      }
      st.sx = p.x; st.sz = p.z; st.sampleT = r.time;
    }
    st.jump = r.time < st.detourUntil;
    if (st.jump) [dx, dz] = [-dz * st.side + dx * 0.3, dx * st.side + dz * 0.3];
    for (const m of r.mobs.list) {
      if (down) break; // reviving: stand your ground
      if (m.dead) continue;
      const ax = p.x - m.x, az = p.z - m.z, d2 = ax * ax + az * az;
      if (d2 > 36 || d2 < 1e-4) continue;
      const d = Math.sqrt(d2), w = (6 - d) / 6 / d;
      dx += ax * w * 1.5; dz += az * w * 1.5;
    }
    len = Math.hypot(dx, dz);
    if (len < 0.05) return { x: 0, y: 0 };
    dx /= len; dz /= len;
    // the Run turns screen-relative input by the camera yaw; this matrix is its own inverse
    const sy = Math.sin(r.camYaw), cy = Math.cos(r.camYaw);
    return { x: dx * cy - dz * sy, y: -dx * sy - dz * cy };
  };
  return { move, turn: () => 0, jump: () => st.jump, signature: () => false };
}

/** Co-op mortal run: if nobody has gone down by this time, seat 1 is knocked down (to test revives). */
const FORCE_DOWN_AT = 60;

export function pickCard(r, plan) {
  const cards = r.choice.cards ?? [];
  const idOf = (c) => (c.type === 'newAbility' ? c.def?.id : c.type === 'abilityUp' ? c.ability?.def?.id : null);
  return cards.find((c) => plan.includes(idOf(c))) ?? cards[0] ?? null;
}

/**
 * Three.js gives every new mesh / geometry / material / texture a UUID drawn from
 * Math.random. Shared caches (mob and prop geometry, zone textures, the see-through
 * world materials, three's own shared Sprite geometry) are built the
 * first time something needs them, so on the first runs after a page load those
 * draws would come out of the seeded stream and shift everything after them.
 * Build them all up front, with the real Math.random, before any seeded run.
 */
let warmed = false;
export function warmCaches() {
  if (warmed) return;
  warmed = true;
  const models = new Set(['pet_bulldog', ...Object.values(MOBS).map((d) => d.model), ...Object.values(BOSSES).map((d) => d.model)]);
  for (const id of models) { try { mobGeometry(id); } catch { /* not every def has its own model */ } }
  try { propGeometry('car'); } catch { /* none */ }
  for (const kind of Object.keys(ZONE_LOOK)) zoneTexture(kind);
  seeThroughMaterial(false);
  seeThroughMaterial(true);
  new Sprite(); // three builds the geometry all sprites share on the first one
}

const nextFrame = () => new Promise((res) => setTimeout(res, 0));

async function smokeRun(spec, opts = {}) {
  const hero = heroById(spec.hero);
  const seeded = mulberry32(spec.seed);
  let calls = 0;
  const trace = opts.trace ? [] : null; // debugging repeats: Math.random calls made by each step
  const hist = opts.hist ? {} : null;    // ...and who made calls number hist[0]..hist[1]
  const rng = () => {
    calls++;
    if (calls === opts.stackAt) console.log('[smoke] random call', calls, new Error().stack);
    if (hist && calls >= opts.hist[0] && calls <= opts.hist[1]) {
      const where = new Error().stack.split('\n').slice(2).filter((l) => l.includes('/src/') && !l.includes('/dev/smoke')).slice(0, 3)
        .map((l) => l.replace(/^\s*at /, '').replace(/https?:\/\/[^/]+\/|\?[^:]*/g, '')).join(' < ');
      hist[where] = (hist[where] ?? 0) + 1;
    }
    return seeded();
  };
  const realRandom = Math.random;
  const out = {
    name: `${spec.hero}${spec.hero2 ? `+${spec.hero2}` : ''}@${spec.map}/${spec.diff}${spec.god ? ' god' : ''}`,
    hero: spec.hero, map: spec.map, diff: spec.diff, god: spec.god, seed: spec.seed,
    secs: 0, died: false, ended: null, level: 1, kills: 0, gold: 0, xp: 0, bossKills: 0, titans: 0, abilities: [], dmg: {}, errors: [],
  };
  let r = null, xp = 0, picks = 0, steps = 0, diedAt = null;
  const seatPicks = [0, 0, 0, 0], seatHurt = [0, 0, 0, 0], seatHits = [0, 0, 0, 0];
  let simul = 0, forced = false;
  const restoreSave = Save.sandbox(freshProfile());
  silenceSfx(true);
  try {
    Math.random = rng;
    try {
      r = new Run({ hero, map: mapById(spec.map), diff: D[spec.diff], input: botInput(() => r), ui: stubUi() });
      if (spec.hero2) addSeatTo(r, spec.hero2, { input: botInput(() => r) });
      // unkillable: nothing lands, but co-op counts the hits aimed at each seat
      if (spec.god) r.hurtPlayer = spec.hero2 ? (a, src, seat) => { seatHits[(seat ?? r.seat).index]++; } : () => {};
      else if (spec.hero2) {
        // co-op: count damage taken per seat (the inner, already-switched call does the counting)
        const hurt = r.hurtPlayer.bind(r);
        r.hurtPlayer = (a, src, seat) => {
          if (seat && seat !== r.seat) return hurt(a, src, seat);
          const p = r.player, before = p.hp;
          if (!p.dead) seatHits[r.seat.index]++;
          hurt(a, src);
          seatHurt[r.seat.index] += Math.max(0, before - p.hp);
        };
      }
      // end without touching the save / run log / end screen
      r.end = (outcome = 'quit') => { if (!r.ended) { r.ended = true; out.ended = outcome; } };
      const addXp = r.addXp.bind(r);
      r.addXp = (v, raw = false) => { if (!raw) xp += v * r.stats.xpGain; addXp(v, raw); };
    } finally { Math.random = realRandom; }

    const total = Math.round(spec.secs / DT);
    while (steps < total && !r.ended && out.errors.length === 0) {
      Math.random = rng;
      try {
        for (let i = 0; i < CHUNK && steps < total && !r.ended; i++) {
          // every seat with cards picks (solo: just seat 0, as before); co-op: count the steps
          // where two or more heroes had cards up at the same time
          if (r.seats.filter((st) => st.choice).length > 1) simul++;
          for (const st of r.seats) {
            if (!st.choice) continue;
            st.choice.lockUntil = 0;
            st.choice.banishing = false;
            seatPicks[st.index]++;
            r.asSeat(st, () => r.choose(pickCard(r, BUILDS[r.hero.id]), st));
            picks++;
          }
          if (spec.hero2 && !spec.god && !forced && r.time >= FORCE_DOWN_AT) {
            forced = true;
            const s1 = r.seats[1];
            if (!r.seats.some((st) => st.downs) && !s1.player.dead) {
              r.asSeat(s1, () => { r.player.hp = 0; r.player.dead = true; r.knockDown(s1); });
              out.forcedDown = true;
            }
          }
          r.update(DT);
          steps++;
          trace?.push(calls);
          if (r.player.dead && diedAt == null) diedAt = r.time;
        }
      } catch (e) {
        out.errors.push(`${e.message} @${steps}`);
        console.error('[smoke]', out.name, e);
      } finally { Math.random = realRandom; }
      await nextFrame();
    }
  } catch (e) {
    out.errors.push(`setup: ${e.message}`);
    console.error('[smoke]', out.name, e);
  } finally {
    Math.random = realRandom;
    silenceSfx(false);
    restoreSave();
  }
  if (r) {
    r.useSeat(r.seats[0]); // report seat 0 (a stopped co-op run may be paused on seat 1's card)
    out.secs = Math.round(r.time * 10) / 10;
    out.died = !!r.player.dead;
    out.diedAt = diedAt == null ? null : Math.round(diedAt * 10) / 10;
    out.level = r.level;
    out.kills = r.kills;
    out.gold = Math.round(r.goldTotal);
    out.xp = Math.round(xp);
    out.bossKills = r.bossKills;
    out.titans = r.titans.filter((t) => t.state !== 'locked' && t.state !== 'ready').length;
    out.abilities = r.abilities.map((a) => a.def.id);
    out.dmg = Object.fromEntries(Object.entries(r.dmgBy).map(([k, v]) => [k, Math.round(v)]).sort((a, b) => b[1] - a[1]));
    out.picks = picks;
    if (spec.hero2) {
      out.simul = simul;
      // scaling: mobScale / the spawn rate with every seat vs. the same run with one
      const sc = r.coopScale(), seats = r.seats, hpN = r.mobScale().hp;
      r.seats = [seats[0]];
      const hp1 = r.mobScale().hp;
      r.seats = seats;
      out.scale = { hp: Math.round((hpN / hp1) * 1000) / 1000, spawn: sc.spawn };
      out.seats = r.seats.map((st) => ({
        hero: st.hero.id, dead: !!st.player.dead, downs: st.downs, revives: st.revives, picks: seatPicks[st.index], levels: st.levelBonus.luck,
        hurt: Math.round(seatHurt[st.index]), hits: seatHits[st.index], abilities: st.abilities.map((a) => a.def.id),
        dmg: Math.round(Object.values(st.dmgBy).reduce((t, v) => t + v, 0)),
      }));
    }
    if (trace) out.trace = trace;
    if (hist) out.hist = hist;
    try { r.dispose(); } catch (e) { out.errors.push(`dispose: ${e.message}`); }
  }
  out.fails = checks(spec, out);
  return out;
}

/** A fake guest's bot: the coop bot's rules, but it sees only its decoded snapshots. */
function guestBot(g, map, world) {
  const st = { sx: 0, sz: 0, sampleT: 0, detourUntil: -1, side: 1 };
  return () => {
    const me = g.me(), R = g.dec.runState();
    if (!me) return { x: 0, z: 0, jump: false };
    const time = R.time;
    let tx = null, tz = null;
    const down = g.dec.seats().find((s) => s.i !== me.i && (s.flags & SEAT_F.downed));
    const ti = (R.ti ?? []).findIndex((t) => t[0] === 'ready');
    if (down) { tx = down.x; tz = down.z; }
    else if (ti >= 0) [tx, tz] = map.titans[ti].pos;
    else {
      let best = 30 * 30;
      for (const p of g.dec.pickups()) {
        const d = (p.x - me.x) ** 2 + (p.z - me.z) ** 2;
        if (d < best) { best = d; tx = p.x; tz = p.z; }
      }
      if (tx == null) { const a = time * 0.12 + me.i; tx = Math.sin(a) * 25; tz = Math.cos(a) * 25; }
    }
    let dx = tx - me.x, dz = tz - me.z, len = Math.hypot(dx, dz);
    if (len > 0.3) { dx /= len; dz /= len; } else { dx = 0; dz = 0; }
    const f = world && levelRoute(st, world, me.x, me.z, me.y ?? 0, tx, tz);
    if (f) { dx = f.x; dz = f.z; }
    if (time >= st.sampleT + 1) {
      if (len > 2 && Math.hypot(me.x - st.sx, me.z - st.sz) < 1 && time >= st.detourUntil) { st.detourUntil = time + 1.5; st.side = -st.side; }
      st.sx = me.x; st.sz = me.z; st.sampleT = time;
    }
    const jump = time < st.detourUntil;
    if (jump) [dx, dz] = [-dz * st.side + dx * 0.3, dx * st.side + dz * 0.3];
    if (!down) {
      for (const m of g.dec.mobs()) {
        if (m.flags & MOB_F.dead) continue;
        const ax = me.x - m.x, az = me.z - m.z, d2 = ax * ax + az * az;
        if (d2 > 36 || d2 < 1e-4) continue;
        const d = Math.sqrt(d2), w = (6 - d) / 6 / d;
        dx += ax * w * 1.5; dz += az * w * 1.5;
      }
    }
    len = Math.hypot(dx, dz);
    return len < 0.05 ? { x: 0, z: 0, jump } : { x: dx / len, z: dz / len, jump };
  };
}

/** The card a guest bot takes, from the card views in its snapshot (first in the planned build, else the first). */
function pickView(cards, plan) {
  const i = cards.findIndex((c) => (c?.t === 'newAbility' || c?.t === 'abilityUp') && plan.includes(c.id));
  return i >= 0 ? i : cards.length ? 0 : -1;
}

async function netSmokeRun(spec, lag = null) {
  const { loopbackHub } = await import('../net/transport.js');
  const { NetHost } = await import('../net/host.js');
  const { NetGuest } = await import('../net/guest.js');
  const { Puppet } = await import('../net/puppet.js');
  const hero = heroById(spec.hero), map = mapById(spec.map);
  const seeded = mulberry32(spec.seed);
  const realRandom = Math.random;
  const out = {
    name: `${[spec.hero, ...spec.guests].join('+')}@${spec.map}/${spec.diff} net${lag ? ` lag ${lag.delay}±${lag.jitter} ${lag.loss * 100}%` : ''}`, lag, seed: spec.seed, secs: 0, level: 1, kills: 0, errors: [],
    mismatch: [], seats: [], peakMobs: 0, parts: { b: 0, eb: 0, e: 0, j: 0, s: 0, k: 0, c: 0, d: 0 },
  };
  const hub = loopbackHub({ delay: 60, jitter: 20, ...lag, manual: true, seed: spec.seed });
  const th = hub.endpoint('host');
  const gts = spec.guests.map((_, i) => hub.endpoint(`g${i + 1}`));
  hub.tick(500); // everyone meets
  let r = null, net = null, steps = 0;
  const guests = [], moved = [], lastPos = [], hits = [0, 0, 0, 0], sent = new Map();
  const acts = { reroll: 0, banish: 0, picksSent: 0 };
  // guest 1 also runs a real puppet Run (net/puppet.js) in this page, headless, saving into its own in-memory profile
  let pv = null;
  const pvOut = { samples: 0, mobsOff: 0, seatOff: 0, liveLag: 0, ui: { choices: 0, hides: 0, toasts: 0, banners: 0, end: null }, errors: [] };
  const guestSave = freshProfile();
  const realSave = JSON.stringify(Save.data);
  const pvUi = { view: null, showNetChoice(v) { this.view = v; pvOut.ui.choices++; }, hideChoice() { this.view = null; pvOut.ui.hides++; }, toast() { pvOut.ui.toasts++; }, banner() { pvOut.ui.banners++; }, showEnd(res) { pvOut.ui.end = res; }, hurtFlash() {}, loot() {}, showChoice() {}, showChoices() {} };
  const restoreSave = Save.sandbox(freshProfile());
  silenceSfx(true);
  try {
    Math.random = seeded;
    try {
      r = new Run({ hero, map, diff: D[spec.diff], input: botInput(() => r), ui: stubUi() });
      if (spec.god) r.hurtPlayer = (a, src, seat) => { hits[(seat ?? r.seat).index]++; };
      r.end = (outcome = 'quit') => { if (!r.ended) { r.ended = true; out.ended = outcome; } };
      const players = [{ id: 'host', heroId: spec.hero, host: true }, ...spec.guests.map((h, i) => ({ id: `g${i + 1}`, heroId: h, profile: freshProfile(), name: h }))];
      net = NetHost.start(r, th, players, { mapId: spec.map, diff: D[spec.diff], seed: spec.seed, log: false });
    } finally { Math.random = realRandom; }
    gts.forEach((t, gi) => {
      const g = new NetGuest(t, { hostId: 'host', log: false });
      g.bot = guestBot(g, map, r.world);
      g.plan = BUILDS[spec.guests[gi]];
      g.lastAct = -99;
      g.onSnap = (msg) => {
        // the decoded state must match what the host had when it sent this snapshot
        if (gi === 0) for (const k of Object.keys(out.parts)) if (msg[k]) out.parts[k] += JSON.stringify(msg[k]).length;
        const h = sent.get(msg.q);
        if (!h) return;
        if (g.dec.state.mobs.size !== h.mobs) out.mismatch.push(`q${msg.q} g${gi + 1}: ${g.dec.state.mobs.size} mobs, host ${h.mobs}`);
        if (g.dec.state.pickups.size !== h.pickups) out.mismatch.push(`q${msg.q} g${gi + 1}: ${g.dec.state.pickups.size} pickups, host ${h.pickups}`);
        for (const s of g.dec.seats()) {
          const [x, z, hp] = h.seats[s.i];
          if (Math.abs(s.x - x) > 0.006 || Math.abs(s.z - z) > 0.006 || s.hp !== hp) out.mismatch.push(`q${msg.q} g${gi + 1}: seat ${s.i} at ${s.x},${s.z} hp ${s.hp}, host ${x},${z} hp ${hp}`);
        }
        const R = g.dec.runState();
        if (R.kills !== h.kills || R.level !== h.level) out.mismatch.push(`q${msg.q} g${gi + 1}: kills/level ${R.kills}/${R.level}, host ${h.kills}/${h.level}`);
        if (out.mismatch.length > 20) out.mismatch.length = 20;
      };
      guests.push(g);
    });
    // the puppet against what the host sent: the frames it shows must have exactly the host's mobs, and my hero where / as hurt as the host had it
    const pvCheck = () => {
      const P = pv.puppet, sh = P.shown;
      if (!sh) return;
      const ha = sent.get(sh.a), hb = sent.get(sh.b);
      if (!ha || !hb) return;
      pvOut.samples++;
      const n = P.mobById.size;
      if (n !== hb.mobs && pvOut.mobsOff++ < 3) pvOut.errors.push(`q${sh.b}: puppet shows ${n} mobs, host sent ${hb.mobs}`);
      pvOut.liveLag = Math.max(pvOut.liveLag, Math.abs(n - r.mobs.list.length));
      const i = guests[0].seat, p = pv.seats[i].player, [ax, az] = ha.seats[i], [bx, bz, bhp] = hb.seats[i];
      if (P.pred) {
        // predicted: my hero runs ahead of the snapshots by about the round trip; check it against the host's live position
        const hp = r.seats[i].player, d = Math.hypot(P.pred.x - hp.x, P.pred.z - hp.z);
        pvOut.pred = pvOut.pred ?? { n: 0, sum: 0, max: 0 };
        pvOut.pred.n++; pvOut.pred.sum += d; pvOut.pred.max = Math.max(pvOut.pred.max, d);
        pvOut.pred.sp = (pvOut.pred.sp ?? 0) + P.speed; // the guest's move speed (errors grow with it)
        if (p.hp !== bhp && pvOut.seatOff++ < 3) pvOut.errors.push(`q${sh.b}: my hero hp ${p.hp}, host sent ${bhp}`);
        return;
      }
      // on the segment between the two frames it interpolates
      const vx = bx - ax, vz = bz - az, L = vx * vx + vz * vz, t = L ? Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.z - az) * vz) / L)) : 0;
      const off = Math.hypot(p.x - (ax + vx * t), p.z - (az + vz * t));
      if ((off > 0.05 || p.hp !== bhp) && pvOut.seatOff++ < 3) pvOut.errors.push(`q${sh.b}: my hero ${p.x.toFixed(2)},${p.z.toFixed(2)} hp ${p.hp}, host ${bx},${bz} hp ${bhp} (off ${off.toFixed(3)} m)`);
    };
    const total = Math.round(spec.secs / DT);
    while (steps < total && !r.ended && out.errors.length === 0) {
      Math.random = seeded;
      try {
        for (let i = 0; i < CHUNK && steps < total && !r.ended; i++) {
          for (const st of r.seats) {
            if (!st.choice) continue;
            st.choice.lockUntil = 0;
            if (st.index > 0) continue; // guests pick by message
            st.choice.banishing = false;
            r.asSeat(st, () => r.choose(pickCard(r, BUILDS[r.hero.id]), st));
          }
          for (const st of r.seats) st.input?.poll?.();
          r.update(DT);
          out.peakMobs = Math.max(out.peakMobs, r.mobs.list.length);
          const q = net.enc.q;
          net.tick(DT);
          if (net.enc.q !== q) {
            sent.set(q, {
              mobs: r.mobs.list.length, pickups: r.pickups.gems.length + r.pickups.coins.length + r.pickups.specials.length + r.pickups.chests.length,
              seats: r.seats.map((s) => [Math.round(s.player.x * 100) / 100, Math.round(s.player.z * 100) / 100, Math.ceil(s.player.hp)]), kills: r.kills, level: r.level,
            });
            sent.delete(q - 60);
          }
          r.seats.forEach((s, k) => {
            const p = s.player;
            if (lastPos[k]) moved[k] = (moved[k] ?? 0) + Math.hypot(p.x - lastPos[k][0], p.z - lastPos[k][1]);
            lastPos[k] = [p.x, p.z];
          });
          if (spec.drop && steps === spec.drop.step) hub.kill(`g${spec.drop.guest}`);
          if (steps === 900) guests[0].dec.q -= 3; // pretend guest 1 lost snapshots: it must ask for a key frame and recover
          // guests: input at 30/s, picks from their own card views (a reroll on the first card set, a banish toggle on the second)
          for (const g of guests) {
            const b = g.bot();
            g.input(b.x, b.z, { a: b.jump });
            // guest 1 reads its cards off its puppet's pick screen and answers through it (pick / reroll / banish messages)
            const viaPv = g === guests[0] && pv;
            const c = viaPv ? pvUi.view : g.choice();
            if (!c || steps - g.lastAct < 12) continue; // one action per ~0.4 s (a round trip plus a snapshot)
            g.lastAct = steps;
            const act = (k, i) => (viaPv ? pv.puppet.act(k, i) : k === 'pick' ? g.pick(i) : g[k]());
            if (acts.reroll === 0) { acts.reroll++; act('reroll'); continue; }
            if (acts.banish === 0) { acts.banish++; act('banish'); continue; }
            if (c.b) { acts.banish++; act('banish'); continue; } // banish mode is on: turn it back off
            act('pick', pickView(c.c, g.plan));
            acts.picksSent++;
          }
          hub.tick(DT * 1000);
          // the puppet: built once `begin` arrives, stepped like a frame, never inside the host's seeded randomness
          if (guests[0].begin) {
            Math.random = realRandom;
            try {
              if (!pv) {
                pv = Puppet.create(guests[0], { ui: pvUi, headless: true, saveProfile: guestSave });
                pv.puppet.lockMs = 0;
              }
              pv.update(DT);
              if (steps % 15 === 0) pvCheck();
            } catch (e) {
              pvOut.errors.push(`${e.message} @${steps}`);
              console.error('[smoke] puppet', e);
            } finally { Math.random = seeded; }
          }
          steps++;
        }
      } catch (e) {
        out.errors.push(`${e.message} @${steps}`);
        console.error('[smoke]', out.name, e);
      } finally { Math.random = realRandom; }
      await nextFrame();
    }
  } catch (e) {
    out.errors.push(`setup: ${e.message}`);
    console.error('[smoke]', out.name, e);
  } finally {
    Math.random = realRandom;
    silenceSfx(false);
    restoreSave();
  }
  if (r && net) {
    // end the run for real (every seat sandboxed: seat 0 gets a throwaway profile too), so each guest gets `end`
    const restoreEnd = Save.sandbox(freshProfile());
    try {
      r.seats[0].profile = freshProfile();
      r.ended = false;
      Run.prototype.end.call(r, out.ended ?? 'quit');
      for (let k = 0; k < 4; k++) { hub.tick(1000); net.tick(1.01); if (pv) { pv.update(DT); pv.update(DT); } } // end is re-sent until each guest says endok
    } catch (e) {
      out.errors.push(`end: ${e.message}`);
      console.error('[smoke] end', e);
    } finally { restoreEnd(); }
    r.useSeat(r.seats[0]);
    out.secs = Math.round(r.time * 10) / 10;
    out.level = r.level;
    out.kills = r.kills;
    out.bw = net.bandwidth();
    out.net = { ...net.stats, secs: undefined };
    out.acts = acts;
    if (spec.drop) {
      const s = r.seats[spec.drop.guest];
      out.drop = { left: s.left != null, gone: !!s.gone, hidden: !s.player.root.visible, scale: r.coopScale().hp, expect: r.coopScale.call({ seats: r.seats.slice(0, -1) }).hp };
    }
    out.guests = guests.map((g, gi) => ({ dropped: spec.drop?.guest === gi + 1, snaps: g.stats.snaps, events: g.stats.events, kb: Math.round(g.stats.bytes / 1024), seat: g.seat, mobs: g.dec.state.mobs.size }));
    out.hostMobs = r.mobs.list.length;
    out.seats = r.seats.map((s) => ({
      hero: s.hero.id, remote: s.index > 0, moved: Math.round(moved[s.index] ?? 0), levels: s.levelBonus.luck, hits: hits[s.index],
      inputs: s.input?.n ?? '-', abilities: s.abilities.map((a) => a.def.id).join(' '),
      dmg: Math.round(Object.values(s.dmgBy).reduce((t, v) => t + v, 0)),
    }));
    if (pv) {
      const P = pv.puppet, h = guestSave.heroes[spec.guests[0]];
      out.puppet = {
        ...pvOut, ui: { ...pvOut.ui, end: !!pvOut.ui.end }, frames: P.stats.frames, played: P.stats.played, evErrors: P.stats.errors,
        codes: Object.keys(P.stats.byCode).sort().join(''), picks: P.stats.picks, choices: P.stats.choices, maxBehind: Math.round(P.stats.maxBehind * 1000),
        mobs: P.mobById.size, saved: { runs: h?.runs, xp: h?.xp, level: h?.level, rep: guestSave.rep, heroXp: pvOut.ui.end?.heroXp, seats: pvOut.ui.end?.seats?.length },
        realSave: JSON.stringify(Save.data) === realSave,
        predict: (() => {
          const ps = P.pstats, lv = pvOut.pred;
          return { corrections: ps.corr, meanErr: +(ps.sum / Math.max(1, ps.corr)).toFixed(3), maxErr: +ps.max.toFixed(2), over50cm: ps.over, snaps: ps.snaps,
            liveMean: lv ? +(lv.sum / lv.n).toFixed(2) : null, liveMax: lv ? +lv.max.toFixed(2) : null, speed: lv ? +(lv.sp / lv.n).toFixed(2) : null };
        })(),
        lost: hub.stats.lost, resends: net.stats.resends ?? 0,
      };
      try { P.close(); pv.dispose(); } catch (e) { out.errors.push(`puppet dispose: ${e.message}`); }
    }
    try { net.close(); guests.forEach((g) => g.close()); r.dispose(); } catch (e) { out.errors.push(`dispose: ${e.message}`); }
  }
  out.fails = netChecks(spec, out);
  return out;
}

function netChecks(spec, o) {
  const f = [];
  if (o.errors.length) f.push(`exceptions: ${o.errors.join('; ')}`);
  if (!(o.kills > 0)) f.push('no kills');
  // (the run pauses while anyone picks a card; at 120 ms a pick's round trip is longer, so less game time passes)
  if (o.secs < spec.secs * (o.lag ? 0.75 : 0.97)) f.push(`stopped early at ${o.secs}s (${o.ended})`);
  for (const s of o.seats.filter((x) => x.remote)) {
    if (!(s.moved > 50)) f.push(`remote ${s.hero}: moved only ${s.moved} m`);
    if (!(s.dmg > 0)) f.push(`remote ${s.hero}: dealt no damage`);
    if (!(s.levels >= 2)) f.push(`remote ${s.hero}: levelled ${s.levels} times`);
    if (!(s.abilities.split(' ').length >= 2)) f.push(`remote ${s.hero}: no new abilities picked`);
  }
  if (!(o.net?.picks >= spec.guests.length)) f.push(`only ${o.net?.picks} picks by message`);
  if (!(o.net?.rerolls >= 1) || !(o.net?.banishes >= 2)) f.push(`reroll/banish messages: ${o.net?.rerolls}/${o.net?.banishes}`);
  if (spec.drop && !(o.drop?.left && o.drop.gone && o.drop.hidden && o.drop.scale === o.drop.expect)) f.push(`dropped guest: ${JSON.stringify(o.drop)}`);
  for (const g of (o.guests ?? []).filter((x) => !x.dropped)) {
    if (!(g.snaps >= o.secs * (o.lag ? 12 : 14))) f.push(`guest ${g.seat}: ${g.snaps} snapshots in ${o.secs}s`);
    if (!(g.events > 0)) f.push(`guest ${g.seat}: no events`);
    if (g.mobs !== o.hostMobs) f.push(`guest ${g.seat}: ${g.mobs} mobs at the end, host ${o.hostMobs}`);
  }
  const P = o.puppet;
  if (!P) f.push('no puppet run');
  else {
    if (P.errors.length) f.push(`puppet: ${P.errors.slice(0, 3).join('; ')}`);
    if (!(P.samples >= o.secs * 2)) f.push(`puppet: only ${P.samples} checks`);
    if (P.evErrors) f.push(`puppet: ${P.evErrors} event errors`);
    if (!/B/.test(P.codes) || !/n/.test(P.codes)) f.push(`puppet: events played ${P.codes}`);
    if (!(P.choices >= 3) || !(P.picks >= 3) || !(P.ui.hides >= 3)) f.push(`puppet pick screen: ${P.choices} card sets, ${P.picks} picks, ${P.ui.hides} closed`);
    if (!P.ui.end || !(P.saved.runs === 1) || !(P.saved.heroXp > 0) || !(P.saved.xp > 0 || P.saved.level > 1)) f.push(`puppet end: ${JSON.stringify(P.saved)}`);
    if (!P.realSave) f.push('the real save changed');
    if (P.maxBehind > 400) f.push(`puppet fell ${P.maxBehind} ms behind`);
  }
  if (o.lag ? !(o.net?.resyncs >= 1) : o.net?.resyncs !== 1) f.push(`resync: ${o.net?.resyncs} key frames asked for (expected ${o.lag ? '1+' : 1})`);
  const pr = P?.predict;
  if (P && !(pr?.corrections > o.secs * 10)) f.push(`prediction: only ${pr?.corrections} reconciles`);
  // the replayed host position vs what I was drawing: small on average, rarely over half a metre, jumps rare
  // with loss and jitter the host applies some inputs longer or shorter than I did: looser.
  // A few ms of timing off moves a fast hero further: limits scale with the guest's speed past 7 m/s (Wheels)
  const fast = Math.max(1, (pr?.speed ?? 7) / 7);
  if (pr && (pr.meanErr > (o.lag ? 0.25 : 0.15) * fast || pr.over50cm > pr.corrections * (o.lag ? 0.05 : 0.02) * fast || pr.snaps > 3)) f.push(`prediction off: ${JSON.stringify(pr)}`);
  if (o.mismatch.length) f.push(`decoded state differs: ${o.mismatch.slice(0, 3).join('; ')}`);
  // (with loss every lost snapshot costs a key frame: WebRTC data channels are reliable, so that's a stress test, not the budget)
  if (!(o.bw?.kbs < NET_BUDGET) || (!o.lag && !(o.bw?.peakKbs < NET_BUDGET))) f.push(`bandwidth ${o.bw?.kbs} KB/s (peak ${o.bw?.peakKbs})`);
  return f;
}

function checks(spec, o) {
  const f = [];
  if (o.errors.length) f.push(`exceptions: ${o.errors.join('; ')}`);
  if (!(o.kills > 0)) f.push('no kills');
  if (!(o.level >= 3)) f.push(`level ${o.level} < 3`);
  if (!(o.gold > 0)) f.push('no gold picked up');
  if (!(o.xp > 0)) f.push('no XP picked up');
  const dealt = Object.values(o.dmg).filter((v) => v > 0).length;
  if (dealt < 2) f.push(`only ${dealt} damage source(s)`);
  if (spec.long && !(o.titans > 0)) f.push('no Crime Titan spawned');
  if (spec.god && o.died) f.push('unkillable hero died');
  if (spec.hero2) {
    // co-op: the run ends only when every hero is down
    for (const st of o.seats ?? []) {
      if (!(st.dmg > 0)) f.push(`seat ${st.hero}: abilities dealt no damage`);
      if (!(st.levels >= 2)) f.push(`seat ${st.hero}: levelled ${st.levels} times`);
      if (!(st.picks > 0)) f.push(`seat ${st.hero}: picked no cards`);
      if (spec.god && st.dead) f.push(`seat ${st.hero}: unkillable hero died`);
    }
    // thugs go after seat 1 too (the long unkillable run counts the hits aimed at each seat;
    // the mortal run's bots spread out and only a handful of hits land, so it just needs some damage taken)
    if (spec.god && !(o.seats?.[1]?.hits > 0)) f.push('thugs never went for seat 1');
    if (!spec.god && !o.seats?.some((st) => st.hurt > 0)) f.push('thugs never hurt anyone');
    // session 4: simultaneous picks, downed + revived, scaling by seat count
    if (!(o.simul > 0)) f.push('no simultaneous picks');
    const n = o.seats?.length ?? 1;
    if (Math.abs(o.scale?.hp - (1 + 0.6 * (n - 1))) > 1e-3 || Math.abs(o.scale?.spawn - (1 + 0.35 * (n - 1))) > 1e-3) f.push(`scaling ${JSON.stringify(o.scale)}`);
    if (!spec.god && !o.seats?.some((st) => st.downs > 0)) f.push('nobody went down');
    if (!spec.god && !o.seats?.some((st) => st.revives > 0)) f.push('a downed hero was never revived');
    if (o.seats?.every((st) => st.dead) && o.ended !== 'died') f.push('everyone died but the run never ended');
    // paused card steps count toward the step budget, and two seats pick twice as many cards
    if (!o.seats?.every((st) => st.dead) && o.secs < spec.secs * 0.97) f.push(`stopped early at ${o.secs}s`);
    return f;
  }
  if (o.died && o.ended !== 'died') f.push('died but the run never ended');
  if (!o.died && o.secs < spec.secs - 1) f.push(`stopped early at ${o.secs}s`);
  return f;
}

const NUMS = ['secs', 'level', 'kills', 'gold', 'xp', 'bossKills', 'titans'];

/** Differences from the baseline: numbers moved >10%, flags flipped, abilities / meter lines changed. */
export function compareRuns(results, base = BASELINE) {
  if (!base) return ['no baseline (docs/coop-baseline.json) to compare with'];
  const diffs = [];
  const moved = (a, b) => Math.abs(a - b) > TOL * Math.max(Math.abs(a), Math.abs(b), 1);
  for (const o of results) {
    const b = base.results.find((x) => x.name === o.name && x.seed === o.seed);
    if (!b) { diffs.push(`${o.name}: not in the baseline`); continue; }
    for (const k of NUMS) if (moved(o[k], b[k])) diffs.push(`${o.name}: ${k} ${b[k]} → ${o[k]}`);
    if (o.died !== b.died) diffs.push(`${o.name}: died ${b.died} → ${o.died}`);
    const ab = (x) => [...x].sort().join(',');
    if (ab(o.abilities) !== ab(b.abilities)) diffs.push(`${o.name}: abilities ${b.abilities.join(',')} → ${o.abilities.join(',')}`);
    for (const k of new Set([...Object.keys(o.dmg), ...Object.keys(b.dmg)])) {
      if (moved(o.dmg[k] ?? 0, b.dmg[k] ?? 0)) diffs.push(`${o.name}: dmg[${k}] ${b.dmg[k] ?? '—'} → ${o.dmg[k] ?? '—'}`);
    }
  }
  return diffs;
}

export async function smoke(opts = {}) {
  const started = performance.now();
  warmCaches();
  // coop: true adds the 2-seat runs, coop: 'only' runs just those
  // specs: [...] runs just these (any map, e.g. {hero, hero2?, map: 'the_quarry', ...}); with net: true, net-run specs
  const set = opts.specs && !opts.net ? opts.specs : opts.coop === 'only' ? [] : SMOKE_RUNS.filter((_, i) => !opts.only || opts.only.includes(i));
  const results = [], coop = [];
  if (opts.net) {
    // online: just the net runs (host + fake guests over the loopback)
    const net = [];
    for (const spec of opts.specs ?? NET_RUNS) {
      // lag: true → a bad connection (120 ± 30 ms, 2% of messages lost); lag: {delay, jitter, loss} to pick
      const o = await netSmokeRun(spec, opts.lag === true ? { delay: 120, jitter: 30, loss: 0.02 } : opts.lag || null);
      net.push(o);
      console.log(`[smoke] ${o.name}: ${o.fails.length ? `FAIL ${o.fails.join(' | ')}` : 'ok'} · ${o.bw?.kbs} KB/s per guest (peak ${o.bw?.peakKbs}), avg snapshot ${o.bw?.avgSnap} B (max ${o.bw?.maxSnap}), ${o.net?.events} events, peak ${o.peakMobs} mobs; predict ${JSON.stringify(o.puppet?.predict)}, lost ${o.puppet?.lost}, resends ${o.puppet?.resends}, resyncs ${o.net?.resyncs}; KB by part ${JSON.stringify(Object.fromEntries(Object.entries(o.parts).map(([k, v]) => [k, Math.round(v / 1024)])))}`);
    }
    console.table(net.flatMap((o) => o.seats.map((st) => ({ run: o.name, secs: o.secs, kbs: o.bw?.kbs, peak: o.bw?.peakKbs, ...st, ok: o.fails.length ? '✗' : '✓' }))));
    const fails = net.flatMap((o) => o.fails.map((f) => `${o.name}: ${f}`));
    if (fails.length) console.error(`[smoke] ${fails.length} net check(s) FAILED\n${fails.join('\n')}`);
    else console.log('[smoke] all net checks passed');
    const report = { ok: !fails.length, fails, net, secs: Math.round((performance.now() - started) / 100) / 10 };
    window.__smoke = report;
    return report;
  }
  for (const spec of [...set, ...(opts.coop && !opts.specs ? COOP_RUNS : [])]) {
    const o = await smokeRun(spec, opts);
    (spec.hero2 ? coop : results).push(o);
    console.log(`[smoke] ${o.name}: ${o.fails.length ? `FAIL ${o.fails.join(' | ')}` : 'ok'}`);
  }
  if (coop.length) console.table(coop.flatMap((o) => o.seats.map((st) => ({ run: o.name, secs: o.secs, simul: o.simul, scaleHp: o.scale?.hp, forced: !!o.forcedDown, ...st, abilities: st.abilities.join(' '), ok: o.fails.length ? '✗' : '✓' }))));
  const rows = results.map((o) => ({
    run: o.name, secs: o.secs, died: o.died ? `@${o.diedAt}` : '', lvl: o.level, kills: o.kills, gold: o.gold, xp: o.xp,
    bosses: o.bossKills, titans: o.titans, abil: o.abilities.length, dmgLines: Object.keys(o.dmg).length,
    top: Object.entries(o.dmg).slice(0, 2).map(([k, v]) => `${k} ${v}`).join(', '), ok: o.fails.length ? '✗' : '✓',
  }));
  console.table(rows);
  const fails = [...results, ...coop].flatMap((o) => o.fails.map((f) => `${o.name}: ${f}`));
  if (fails.length) console.error(`[smoke] ${fails.length} check(s) FAILED\n${fails.join('\n')}`);
  else console.log('[smoke] all checks passed');
  let diffs = null;
  if (opts.compare && results.length) {
    diffs = compareRuns(results);
    if (diffs.length) console.warn(`[smoke] ${diffs.length} difference(s) from the baseline\n${diffs.join('\n')}`);
    else console.log('[smoke] matches the baseline (within 10%)');
  }
  const secs = Math.round((performance.now() - started) / 100) / 10;
  const json = JSON.stringify({ note: 'thugrats.smoke() baseline: see docs/coop-phase1.md', results }, null, 1);
  if (opts.save) {
    try {
      const res = await fetch('/__smoke', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json });
      console.log('[smoke] baseline saved', await res.json());
    } catch (e) { console.warn('[smoke] could not save the baseline (dev server only)', e); }
  }
  if (opts.download) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'coop-baseline.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const report = { ok: fails.length === 0 && !(diffs?.length), fails, diffs, rows, results, coop, json, secs };
  window.__smoke = report;
  return report;
}
