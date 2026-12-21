/**
 * 3D consistency check: every map, every hero, headless (fresh in-memory profile, seeded).
 *
 *   await thugrats.levels()                       all maps + all heroes, logs a table, returns {ok, fails, rows}
 *   await thugrats.levels({maps: ['the_quarry']}) some maps
 *   await thugrats.levels({heroes: ['prof']})     some heroes (projectile part)
 *   await thugrats.levels({part: 'spawn'})        one part: 'spawn' | 'loot' | 'shots'
 *
 * Parts (asserts):
 *  - spawn: with the hero parked on each floor of the map (street, decks, roofs, islands, tiers),
 *    spawn points, encircling waves, boss pads and leash respawns put thugs on a floor, never inside a
 *    solid; then ~25 s of simulation where no walker stays inside a collider for over 0.5 s.
 *  - loot: thugs killed on each floor drop gems, coins, specials and chests on that floor (or, for
 *    coins scattered off a ledge, on the floor below), never inside a solid; drops that don't come
 *    from a kill (an ability's coin, a raid payout) land on their source's floor too.
 *  - shots: each hero, parked up on a raised floor with every ability, fires bullets / lobs / auras /
 *    traps / decoys / ground effects that start near its own height (not down at y = 0).
 *  - height: on every map with decks over a street, area damage (a fire zone, a blast, a trap, a
 *    drive-by car, an aura) on one floor hits the thug on that floor and not the one right above or
 *    below it.
 */
import { heroById, HEROES } from '../heroes/index.js';
import { MAPS, RAID_MAPS, mapById } from '../data/maps.js';
import { Run } from '../game/run.js';
import { Save } from '../save.js';
import { silenceSfx } from '../audio.js';
import { freshProfile, stubUi } from './smoke.js';
import { STEP } from '../game/world.js';

const DT = 1 / 30;
const idle = () => ({ move: () => ({ x: 0, y: 0 }), turn: () => 0, jump: () => false, signature: () => false });
const nextFrame = () => new Promise((res) => setTimeout(res, 0));
const r2 = (v) => Math.round(v * 100) / 100;

function seeded(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Run fn(run) in a fresh headless run (sandboxed save, seeded Math.random, sounds off). */
async function withRun(heroId, mapId, seed, fn) {
  const restore = Save.sandbox(freshProfile());
  const real = Math.random;
  silenceSfx(true);
  let r = null;
  try {
    Math.random = seeded(seed);
    r = new Run({ hero: heroById(heroId), map: mapById(mapId), diff: 0, input: idle(), ui: stubUi() });
    r.hurtPlayer = () => {};
    r.end = () => { r.ended = true; };
    r.openNextChoice = r.openSeatChoices = () => {}; // no level-up cards in the way
    return await fn(r, () => { Math.random = real; }, () => { Math.random = seeded(seed + 1); });
  } finally {
    Math.random = real;
    silenceSfx(false);
    try { r?.dispose(); } catch { /* */ }
    restore();
  }
}

/** Every floor of the map: [{x, z, y}] sampled on a grid (street where it's open, each raised floor's top). */
export function floors(w, step = 6) {
  const out = [], lim = w.half - 4;
  for (let x = -lim; x <= lim; x += step) {
    for (let z = -lim; z <= lim; z += step) {
      if (w.freeAt(x, z, 0.6)) out.push({ x, z, y: 0 });
      if (!w.levels) continue;
      // every level surface (deck, roof, block, ramp) at this point that something can stand on
      const tops = new Set();
      for (const r of w.cellAt(x, z).rects) {
        if (r.kind !== 'deck' && r.kind !== 'roof' && r.kind !== 'ramp') continue;
        if (!(x > r.x0 + 0.6 && x < r.x1 - 0.6 && z > r.z0 + 0.6 && z < r.z1 - 0.6)) continue;
        const y = w.levelAt(x, z, 99) >= r.h - 0.01 ? r.h : w.levelAt(x, z, r.h);
        if (y > 0.3) tops.add(Math.round(y * 100) / 100);
      }
      for (const y of tops) if (!w.solidAt(x, z, 0.5, y + 0.3) && !w.circles.some((c) => c.h > y + 0.3 && Math.hypot(c.x - x, c.z - z) < c.r + 0.6)) out.push({ x, z, y });
    }
  }
  return out;
}

/** Floors to park the hero on: a spread over every distinct height. */
function heroSpots(w, n = 6) {
  const all = floors(w, 8), by = new Map();
  for (const f of all) {
    const k = Math.round(f.y * 2) / 2;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(f);
  }
  const out = [];
  for (const list of by.values()) for (let i = 0; i < Math.min(n, list.length); i++) out.push(list[Math.floor((i + 0.5) * list.length / Math.min(n, list.length))]);
  return out;
}

function park(r, p, f) {
  p.x = f.x; p.z = f.z; p.y = p.ground = f.y; p.vy = 0; p.grounded = true;
}

/** Inside a solid, or below the floor it should stand on? (a body's middle inside a collider) */
function buried(w, m) {
  const y = m.y ?? 0;
  return w.solidAt(m.x, m.z, 0, y + STEP + 0.05) && w.solidAt(m.x, m.z, 0, y + 1);
}

// ── spawn ─────────────────────────────────────────────────────────────────
async function checkSpawn(mapId, fails) {
  const add = (what) => fails.push({ map: mapId, part: 'spawn', what });
  await withRun('lenny', mapId, 11, async (r) => {
    const w = r.world, p = r.player, mob = r.map.roster[0].mob;
    let n = 0;
    const spots = heroSpots(w);
    for (const f of spots) {
      park(r, p, f);
      for (let i = 0; i < 30; i++) {
        const [x, z] = r.spawnPoint();
        const m = r.mobs.spawn(mob, x, z);
        n++;
        if (buried(w, m) || Math.abs(x) > w.half - 1 || Math.abs(z) > w.half - 1) add(`spawnPoint (${r2(x)}, ${r2(z)}) y ${r2(m.y)} inside a solid (hero on y ${f.y} at ${f.x},${f.z})`);
        m.dead = true;
        const [lx, lz] = r.spawnPoint(Math.random() * 6.28, p, true);
        const lm = r.mobs.spawn(mob, lx, lz);
        lm.y = r.map.spawnTop || w.levels ? r.spawnY(lx, lz, p) : 0;
        if (buried(w, lm)) add(`leash respawn (${r2(lx)}, ${r2(lz)}) y ${r2(lm.y)} inside a solid`);
        lm.dead = true;
      }
      // encircling wave
      for (const [x, z] of r.wavePoints?.(24, p) ?? []) {
        const m = r.mobs.spawn(mob, x, z);
        if (buried(w, m)) add(`wave (${r2(x)}, ${r2(z)}) y ${r2(m.y)} inside a solid`);
        m.dead = true;
      }
      r.mobs.list = r.mobs.list.filter((m) => !m.dead);
    }
    // boss pads and titan altars
    for (const [x, z] of r.map.bossSpawns ?? []) {
      const m = r.mobs.spawnBoss(r.map.bosses[0], x, z);
      if (buried(w, m)) add(`boss pad (${x}, ${z}) y ${r2(m.y)} inside a solid`);
      r.mobs.remove?.(m);
    }
    // walk: park the hero up high, let the spawner run, nobody may stay inside a wall
    const high = spots.reduce((a, b) => (b.y > a.y ? b : a), spots[0]);
    const lowSpot = spots.find((s) => s.y === 0) ?? spots[0];
    for (const f of [high, lowSpot]) {
      for (const m of r.mobs.list) m.dead = true;
      park(r, p, f);
      r.time = Math.max(r.time, 240); // a busy minute
      const inside = new Map();
      let worst = 0, who = null;
      for (let s = 0; s < 25 / DT; s++) {
        r.update(DT);
        if (s % 3) continue;
        for (const m of r.mobs.list) {
          if (m.dead || m.def.fly || m.hj || m.climb || !m.grounded) { inside.delete(m); continue; }
          if (buried(w, m)) {
            const t = (inside.get(m) ?? 0) + DT * 3;
            inside.set(m, t);
            if (t > worst) { worst = t; who = `${m.typeId} at (${r2(m.x)}, ${r2(m.z)}) y ${r2(m.y)}`; }
          } else inside.delete(m);
        }
        if (s % 300 === 0) await nextFrame();
      }
      if (worst > 0.5) add(`walker stuck inside a solid for ${r2(worst)} s (hero on y ${f.y}): ${who}`);
    }
    return n;
  });
}

// ── loot ──────────────────────────────────────────────────────────────────
async function checkLoot(mapId, fails) {
  const add = (what) => fails.push({ map: mapId, part: 'loot', what });
  await withRun('lenny', mapId, 12, async (r) => {
    const w = r.world, P = r.pickups, mob = r.map.roster[0].mob;
    const spots = floors(w, 9).filter((f, i) => f.y > 0 || i % 3 === 0);
    const onFloor = (o, y0, what, strict) => {
      const y = o.cy ?? o.y ?? 0;
      if (w.solidAt(o.x, o.z, 0, y + 0.2)) return add(`${what} at (${r2(o.x)}, ${r2(o.z)}) y ${r2(y)} inside a solid (source floor ${y0})`);
      if (y > 0.05 && Math.abs(w.levelAt(o.x, o.z, y + 0.1) - y) > 0.05) return add(`${what} at (${r2(o.x)}, ${r2(o.z)}) floats at y ${r2(y)} (floor there ${r2(w.levelAt(o.x, o.z, y + 0.1))})`);
      if (strict ? Math.abs(y - y0) > 0.3 : y > y0 + STEP + 0.05) add(`${what} at (${r2(o.x)}, ${r2(o.z)}) y ${r2(y)}, source floor ${y0}`);
    };
    for (const f of spots) {
      // a stale dropY from a thug killed somewhere else must not matter
      P.dropY = f.y > 0 ? 0 : 9;
      const g0 = P.gems.length, c0 = P.coins.length, s0 = P.specials.length, h0 = P.chests.length;
      const m = r.mobs.spawn(mob, f.x, f.z, true); // elite: gem + 5 coins
      m.y = m.gy = f.y;
      r.kill(m);
      P.special('heal', f.x, f.z, f.y);
      r.dropChest(f.x, f.z, f.y);
      for (const g of P.gems.slice(g0)) onFloor(g, f.y, 'gem', true);
      for (const c of P.coins.slice(c0)) onFloor(c, f.y, 'coin', false);
      for (const s of P.specials.slice(s0)) onFloor(s, f.y, 'special', true);
      for (const c of P.chests.slice(Math.min(h0, P.chests.length - 1))) onFloor(c, f.y, 'chest', true);
      // not from a kill: an ability's coin off a thug standing here
      P.dropY = f.y > 0 ? 0 : 9;
      const c1 = P.coins.length;
      P.coin(f.x, f.z, 1, f.y);
      for (const c of P.coins.slice(c1)) onFloor(c, f.y, 'ability coin', false);
      if (P.gems.length > 300) { for (const g of P.gems) g.mesh && r.scene.remove(g.mesh); P.gems.length = 0; }
      if (P.coins.length > 300) P.coins.length = 0;
    }
  });
}

// ── height ────────────────────────────────────────────────────────────────
async function checkHeight(mapId, fails) {
  const add = (what) => fails.push({ map: mapId, part: 'height', what });
  await withRun('lenny', mapId, 14, async (r) => {
    const w = r.world, p = r.player, C = r.combat, a = r.abilities[0];
    // a spot with a deck over an open street: both floors free right there and 4 m along x
    const all = floors(w, 2), key = (f) => `${f.x},${f.z}`;
    const street = new Set(all.filter((f) => f.y === 0).map(key));
    const decks = all.filter((f) => f.y > 2.5 && street.has(key(f)) && w.ceilAt(f.x, f.z, 0.3) < f.y);
    const spot = decks.find((f) => decks.some((g) => g.x === f.x + 4 && g.z === f.z && g.y === f.y) && decks.some((g) => g.x === f.x - 4 && g.z === f.z && g.y === f.y));
    if (!spot) return; // no deck over a street on this map
    const mob = r.map.roster[0].mob;
    r.spawnAcc = -1e9;
    const pair = () => {
      for (const m of r.mobs.list) m.dead = true;
      r.mobs.list = r.mobs.list.filter((m) => !m.dead);
      const mk = (y) => { const m = r.mobs.spawn(mob, spot.x, spot.z); m.y = m.gy = m.pinY = y; m.hp = m.maxHp = 1e9; m.rootT = 1e9; m.speed = 0; return m; };
      return { up: mk(spot.y), down: mk(0) };
    };
    const hurt = (m) => m.hp < m.maxHp;
    const step = (s) => { for (let i = 0; i < s / DT; i++) { p.x = spot.x - 4; p.z = spot.z; r.update(DT); for (const m of r.mobs.list) { m.x = spot.x; m.z = spot.z; m.y = m.gy = m.pinY ?? m.y; m.vy = 0; m.grounded = true; m.hj = null; m.climb = 0; } } };
    for (const [floor, name] of [[spot.y, 'deck'], [0, 'street']]) {
      park(r, p, { x: spot.x - 4, z: spot.z, y: floor });
      const expect = (what, mm) => {
        const [mine, other] = floor > 0 ? [mm.up, mm.down] : [mm.down, mm.up];
        if (!hurt(mine)) add(`${what} on the ${name} missed the thug on its own floor`);
        if (hurt(other)) add(`${what} on the ${name} hit the thug on the other floor (y ${r2(other.y)})`);
      };
      let mm = pair(); r.mobs.rebuildGrid();
      C.zone({ x: spot.x, z: spot.z, r: 2.5, life: 1.2, dps: 1000, kind: 'fire', ability: a }); step(1.3); expect('fire zone', mm);
      mm = pair(); r.mobs.rebuildGrid();
      r.explode(spot.x, spot.z, 3, 1000, a); expect('blast', mm);
      // a trap triggered only by the thug on the other floor stays armed
      mm = pair(); (floor > 0 ? mm.up : mm.down).dead = true; r.mobs.rebuildGrid();
      let fired = false;
      C.trap({ x: spot.x, z: spot.z, trigger: 1.6, ability: a, onTrigger: () => { fired = true; } }); step(1.2);
      if (fired) add(`trap on the ${name} went off for a thug on the other floor`);
      C.traps.length = 0;
      // drive-by car along the floor, through the spot
      mm = pair(); r.mobs.rebuildGrid();
      park(r, p, { x: spot.x - 4, z: spot.z, y: floor });
      C.car({ x: spot.x, z: spot.z, angle: Math.PI / 2, width: 2.4, dmg: 1000, ability: a }); step(1.6); expect('car', mm);
      // an aura round the hero standing on the spot
      mm = pair(); r.mobs.rebuildGrid();
      const o = { ability: a, life: 1.2, r: 2, count: 4, t: 0, angle: 0, hitT: new Map(), seat: r.seat };
      C.orbits.push(o);
      for (let i = 0; i < 1.3 / DT; i++) { park(r, p, { x: spot.x, z: spot.z, y: floor }); r.update(DT); for (const m of r.mobs.list) { m.x = spot.x + 1; m.z = spot.z; m.y = m.gy = m.pinY ?? m.y; m.vy = 0; m.grounded = true; m.hj = null; m.climb = 0; } }
      C.orbits.splice(C.orbits.indexOf(o), 1);
      expect('aura', mm);
    }
  });
}

// ── shots ─────────────────────────────────────────────────────────────────
async function checkShots(heroId, mapId, fails, counts) {
  const add = (what) => fails.push({ map: mapId, hero: heroId, part: 'shots', what });
  await withRun(heroId, mapId, 13, async (r) => {
    const w = r.world, p = r.player, C = r.combat, F = r.fx;
    // the biggest raised floor
    const spots = floors(w, 4).filter((f) => f.y > 2.5);
    if (!spots.length) return add('no raised floor to test from');
    const by = new Map();
    for (const f of spots) { const k = `${f.y}`; by.set(k, (by.get(k) ?? 0) + 1); }
    const yTop = +[...by.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const mine = spots.filter((f) => f.y === yTop);
    // middle of the largest patch: the spot with the most same-height neighbours
    let home = mine[0], best = -1;
    for (const f of mine) { const k = mine.filter((g) => Math.hypot(g.x - f.x, g.z - f.z) < 11).length; if (k > best) { best = k; home = f; } }
    park(r, p, home);
    for (const def of r.hero.abilities) r.addAbility(def);
    for (const a of r.abilities) a.cd = 0;
    const mob = r.map.roster[0].mob;
    const feed = () => {
      // keep thugs around the hero on the same floor
      const near = mine.filter((g) => { const d = Math.hypot(g.x - home.x, g.z - home.z); return d > 3 && d < 11; });
      while (r.mobs.list.filter((m) => !m.dead).length < 14 && near.length) {
        const g = near[Math.floor(Math.random() * near.length)];
        const m = r.mobs.spawn(mob, g.x, g.z);
        m.y = m.gy = home.y; m.hp = m.maxHp = 1e6; m.speed = 0.01;
      }
    };
    const seen = { bullet: 0, lob: 0, orbit: 0, trap: 0, decoy: 0, zone: 0, fx: 0 };
    const bad = new Map();
    const flag = (kind, y) => { const k = `${kind} starts at y ${r2(y)}`; if (!bad.has(kind)) bad.set(kind, k); };
    const lo = home.y - 0.25, hi = home.y + 3.2;
    const nearHero = (x, z) => Math.hypot(x - p.x, z - p.z) < 2.6;
    // under the floor at that spot (below the hero's floor is fine on the stairs beside a deck)
    const sunk = (x, z, y) => y < lo && y < w.levelAt(x, z, home.y + 0.3) - 0.05;
    const seenB = new WeakSet(), seenL = new WeakSet(), seenT = new WeakSet(), seenD = new WeakSet(), seenZ = new WeakSet(), seenF = new WeakSet();
    r.spawnAcc = -1e9; // no natural spawns: just ours
    for (let s = 0; s < 12 / DT; s++) {
      feed();
      park(r, p, home);
      r.update(DT);
      for (const b of C.bullets) if (!seenB.has(b)) { seenB.add(b); if (b.x0 != null && nearHero(b.x0, b.z0)) { seen.bullet++; if (b.y0 < lo || b.y0 > hi) flag('bullet', b.y0); } }
      for (const l of C.lobs) if (!seenL.has(l)) {
        seenL.add(l);
        if (!nearHero(l.x0, l.z0)) continue;
        seen.lob++;
        const y = C.lobY ? C.lobY(l, 0) : 1;
        if (y < lo || y > hi) flag('lob', y);
      }
      for (const t of C.traps) if (!seenT.has(t)) { seenT.add(t); seen.trap++; const y = t.mesh.position.y; if (Math.abs(y - w.levelAt(t.x, t.z, home.y + 0.3)) > 0.3 && nearHero(t.x, t.z)) flag('trap', y); }
      for (const d of C.decoys) if (!seenD.has(d)) { seenD.add(d); seen.decoy++; if (nearHero(d.x, d.z) && sunk(d.x, d.z, d.g.position.y)) flag('decoy', d.g.position.y); }
      for (const z of C.zones) if (!seenZ.has(z)) { seenZ.add(z); if (nearHero(z.x, z.z)) { seen.zone++; if (sunk(z.x, z.z, z.mesh.position.y)) flag('zone', z.mesh.position.y); } }
      // auras: every drawn orbiting object near the hero's height
      for (const o of C.orbits) {
        seen.orbit++;
        const y = C.orbitY ? C.orbitY(o) : 0.8;
        if (y < lo || y > hi) flag('aura', y);
      }
      // effects drawn around the hero (rings, arcs, flashes): on its floor, not under it
      for (const list of [F.rings, F.flashes, F.tracers]) for (const e of list) {
        if (seenF.has(e)) continue;
        seenF.add(e);
        const m = e.mesh;
        if (!nearHero(m.position.x, m.position.z) || m.geometry?.parameters?.height === 30 || Math.abs(m.rotation.x) > 0.01) continue; // sky tracers, sloped beams
        seen.fx++;
        if (sunk(m.position.x, m.position.z, m.position.y)) flag('effect', m.position.y);
      }
      if (s % 120 === 0) await nextFrame();
    }
    for (const v of bad.values()) add(`${v} (hero on y ${home.y})`);
    seen.orbit = Math.min(1, seen.orbit); // (per frame: just whether there was one)
    counts.push({ hero: heroId, map: mapId, y: home.y, ...seen });
    return seen;
  });
}

export async function levels(opts = {}) {
  const t0 = performance.now();
  const maps = opts.maps ?? [...MAPS, ...RAID_MAPS].map((m) => m.id);
  const heroes = opts.heroes ?? HEROES.map((h) => h.id);
  const parts = opts.part ? [opts.part] : ['spawn', 'loot', 'height', 'shots'];
  const fails = [], counts = [];
  for (const id of maps) {
    try {
      if (parts.includes('spawn')) await checkSpawn(id, fails);
      if (parts.includes('loot')) await checkLoot(id, fails);
      if (parts.includes('height')) await checkHeight(id, fails);
    } catch (e) { fails.push({ map: id, part: 'error', what: `${e.message}` }); console.error('[levels]', id, e); }
    await nextFrame();
  }
  if (parts.includes('shots')) {
    const shotMaps = opts.shotMaps ?? ['the_quarry', 'the_heights'];
    for (const h of heroes) for (const m of shotMaps) {
      try { await checkShots(h, m, fails, counts); } catch (e) { fails.push({ map: m, hero: h, part: 'error', what: e.message }); console.error('[levels]', h, m, e); }
      await nextFrame();
    }
  }
  // collapse repeats: one row per (map, hero, part, first words)
  const rows = new Map();
  for (const f of fails) {
    const key = `${f.map}|${f.hero ?? ''}|${f.part}|${f.what.split(' (')[0].split(' at ')[0]}`;
    const row = rows.get(key);
    if (row) row.n++; else rows.set(key, { map: f.map, hero: f.hero ?? '', part: f.part, n: 1, example: f.what });
  }
  const table = [...rows.values()];
  if (table.length) console.table(table); else console.log('[levels] all clear');
  if (opts.counts) console.table(counts);
  return { ok: fails.length === 0, fails: fails.length, rows: table, ...(opts.counts ? { counts } : {}), secs: Math.round((performance.now() - t0) / 100) / 10 };
}
