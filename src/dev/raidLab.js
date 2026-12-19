/**
 * Raid lab (dev): headless raid runs (game/raid.js) with bots that farm, then dodge the boss's
 * telegraphs and run for a blue safe zone on each Lockdown. For checking the fight end to end
 * and tuning the boss's HP.
 *
 *   await thugrats.raidLab()                                   Lenny, Normal, solo
 *   await thugrats.raidLab({hero: 'tony', diff: 1, heroes: 2})  two heroes (the second one: Babyface)
 *   await thugrats.raidLab({dodge: false})                     a bot that ignores telegraphs (should lose)
 *   god: never hurt (fight length / the win)
 *   godFarm (default true): the bot can't be hurt until the boss is up (it farms badly)
 *
 * Nothing touches the real save. Returns {won, died, secs, level, bossAt, killedAt, fightSecs,
 * bossHp, dps, lockdowns, lockHits, hits, phases, seats}.
 */
import { heroById } from '../heroes/index.js';
import { mapById } from '../data/maps.js';
import { Run } from '../game/run.js';
import { Save } from '../save.js';
import { silenceSfx } from '../audio.js';
import { Telegraphs } from '../game/telegraphs.js';
import { RAID } from '../game/raid.js';
import { freshProfile, stubUi, warmCaches, addSeatTo, BUILDS, pickCard } from './smoke.js';

const DT = 1 / 30;
const PARTNERS = ['babyface', 'tony', 'prof', 'boom', 'ghost', 'lenny'];

/** Where is it safe to stand right now? Lower is better. */
function danger(r, x, z, pad) {
  let d = 0;
  const R = r.raid.R - 1.5;
  if (Math.hypot(x, z) > R) d += 50;
  if (r.world.solidAt(x, z, 0.6)) d += 50;
  for (const t of r.telegraphs.list) {
    if (t.look === 'safe') continue;
    if (t.look === 'lockdown') { d += r.telegraphs.list.some((s) => s.look === 'safe' && Telegraphs.contains(s, x, z, -0.6)) ? 0 : 40; continue; }
    if (Telegraphs.contains(t, x, z, pad)) d += 10 + 20 * Math.min(1, t.t / t.delay);
  }
  return d;
}

function raidBot(getRun, seatIndex, dodge) {
  const move = () => {
    const r = getRun();
    if (!r) return { x: 0, y: 0 };
    const p = r.seats[seatIndex].player, boss = r.raid?.boss;
    let gx, gz;
    // farm (and between attacks): pickups nearby, else orbit the middle / keep ~9 m from the boss
    let best = 20 * 20;
    for (const list of [r.pickups.gems, r.pickups.coins, r.pickups.chests]) {
      for (const g of list) {
        const d = (g.x - p.x) ** 2 + (g.z - p.z) ** 2;
        if (d < best) { best = d; gx = g.x; gz = g.z; }
      }
    }
    if (boss && !boss.dead) {
      const dx = p.x - boss.x, dz = p.z - boss.z, d = Math.hypot(dx, dz) || 1;
      const a = Math.atan2(dx, dz) + 0.4;
      gx = boss.x + Math.sin(a) * 9; gz = boss.z + Math.cos(a) * 9;
      if (d < 5) { gx = p.x + (dx / d) * 6; gz = p.z + (dz / d) * 6; }
    } else if (gx == null) { const a = r.time * 0.15 + seatIndex * 2; gx = Math.sin(a) * 20; gz = Math.cos(a) * 20; }
    if (dodge && r.raid) {
      const lock = r.telegraphs.list.find((t) => t.look === 'lockdown');
      if (lock) {
        // the nearest safe zone, then hold still in its middle
        let bz = null, bd = Infinity;
        for (const s of r.telegraphs.list) if (s.look === 'safe') { const d = Math.hypot(s.x - p.x, s.z - p.z); if (d < bd) { bd = d; bz = s; } }
        if (bz) { gx = bz.x; gz = bz.z; if (bd < 0.6) return { x: 0, y: 0 }; }
      } else if (danger(r, p.x, p.z, p.radius + 0.4) > 0) {
        // in a telegraph: the nearby spot with the least danger (ties: closest to the goal)
        let bs = Infinity;
        for (const rad of [2, 4, 6, 9]) {
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2, x = p.x + Math.sin(a) * rad, z = p.z + Math.cos(a) * rad;
            const s = danger(r, x, z, p.radius + 0.4) * 10 + rad * 0.5 + Math.hypot(x - gx, z - gz) * 0.05;
            if (s < bs) { bs = s; [gx, gz] = [x, z]; }
          }
        }
      }
    }
    let dx = gx - p.x, dz = gz - p.z;
    let len = Math.hypot(dx, dz);
    if (len > 0.3) { dx /= len; dz /= len; } else { dx = 0; dz = 0; }
    // step away from thugs that get close (not while running for a safe zone)
    if (!r.telegraphs.list.some((t) => t.look === 'lockdown')) {
      for (const m of r.mobs.list) {
        if (m.dead || m.raidBoss) continue;
        const ax = p.x - m.x, az = p.z - m.z, d2 = ax * ax + az * az;
        if (d2 > 36 || d2 < 1e-4) continue;
        const d = Math.sqrt(d2), w = (6 - d) / 6 / d;
        dx += ax * w * 1.5; dz += az * w * 1.5;
      }
    }
    len = Math.hypot(dx, dz);
    if (len < 0.05) return { x: 0, y: 0 };
    dx /= len; dz /= len;
    const sy = Math.sin(r.camYaw), cy = Math.cos(r.camYaw);
    return { x: dx * cy - dz * sy, y: -dx * sy - dz * cy };
  };
  return { move, turn: () => 0, jump: () => false, signature: () => false };
}

export async function raidLab({ hero = 'lenny', diff = 0, heroes = 1, dodge = true, godFarm = true, god = false, maxSecs = RAID.farm + 1500, log = true } = {}) {
  warmCaches();
  const restore = Save.sandbox(freshProfile());
  silenceSfx(true);
  const out = { hero, diff, heroes, dodge, won: false, died: false, errors: [], phases: {}, lockdowns: 0, lockHits: 0, hits: 0 };
  let r = null;
  try {
    r = new Run({ hero: heroById(hero), map: mapById('the_yard'), diff, input: raidBot(() => r, 0, dodge), ui: stubUi() });
    for (let i = 1; i < heroes; i++) addSeatTo(r, PARTNERS.filter((h) => h !== hero)[i - 1], { input: raidBot(() => r, i, dodge) });
    r.end = (outcome) => { if (!r.ended) { r.ended = true; out.ended = outcome; } };
    const hurt = r.hurtPlayer.bind(r);
    r.hurtPlayer = (a, src, seat) => {
      if (god || (godFarm && r.raid.state !== 'boss')) return undefined; // the bot can't farm well: unhittable until the boss is up
      if (src === r.raid?.boss && r.raid.state === 'boss') { out.hits++; if (a > (seat ?? r.seat).stats.maxHp * 0.8) out.lockHits++; }
      return hurt(a, src, seat);
    };
    // damage taken during the fight, by what dealt it (raid attacks by their share of max HP)
    out.taken = {};
    const KIND = { 0.45: 'slam', 0.4: 'cone', 0.3: 'rings', 0.35: 'puddle', [RAID.lockHit]: 'lockdown' };
    let kind = null;
    const hurtIn = r.raid.hurtIn.bind(r.raid);
    r.raid.hurtIn = (inside, pct, src) => { kind = KIND[pct] ?? `pct${pct}`; try { hurtIn(inside, pct, src); } finally { kind = null; } };
    const hurt2 = r.hurtPlayer;
    r.hurtPlayer = (a, src, seat) => {
      const st = seat ?? r.seat, before = st.player.hp;
      const res = hurt2(a, src, seat);
      if (r.raid.state === 'boss') { const k = kind ?? (src === r.raid.boss ? 'boss melee' : src ? 'thugs' : 'other'); out.taken[k] = Math.round((out.taken[k] ?? 0) + Math.max(0, before - st.player.hp)); }
      return res;
    };
    const add = r.telegraphs.add.bind(r.telegraphs);
    r.telegraphs.add = (shape, o, ...rest) => { if (o.look === 'lockdown') out.lockdowns++; return add(shape, o, ...rest); };
    let steps = 0, lastPhase = 0;
    while (!r.ended && r.time < maxSecs) {
      for (let i = 0; i < 600 && !r.ended; i++) {
        for (const st of r.seats) {
          if (!st.choice) continue;
          st.choice.lockUntil = 0;
          st.choice.banishing = false;
          r.asSeat(st, () => r.choose(pickCard(r, BUILDS[r.hero.id]), st));
        }
        r.update(DT);
        steps++;
        if (r.raid.state === 'boss' && out.bossAt == null) { out.bossAt = Math.round(r.time); out.level = r.level; out.bossHp = r.raid.boss.maxHp; }
        if (r.raid.phase !== lastPhase) { lastPhase = r.raid.phase; out.phases[lastPhase] = Math.round(r.time); }
        if (r.raid.state === 'won' && out.killedAt == null) out.killedAt = Math.round(r.time);
      }
      await new Promise((res) => setTimeout(res, 0));
    }
  } catch (e) {
    out.errors.push(e.message);
    console.error('[raidLab]', e);
  } finally {
    silenceSfx(false);
    restore();
  }
  if (r) {
    out.won = r.raid.state === 'won';
    out.died = r.seats.every((s) => s.player.dead);
    out.secs = Math.round(r.time);
    out.endLevel = r.level;
    out.fightSecs = out.bossAt != null ? (out.killedAt ?? out.secs) - out.bossAt : null;
    const b = r.raid.boss;
    out.bossLeft = b ? Math.round(Math.max(0, b.hp)) : null;
    out.dps = b && out.fightSecs ? Math.round((b.maxHp - Math.max(0, b.hp)) / out.fightSecs) : null;
    out.seats = r.seats.map((s) => ({ hero: s.hero.id, dead: !!s.player.dead, downs: s.downs, abilities: s.abilities.map((a) => a.def.id).join(' ') }));
    try { r.dispose(); } catch (e) { out.errors.push(`dispose: ${e.message}`); }
  }
  if (log) console.log('[raidLab]', JSON.stringify(out));
  return out;
}

/**
 * Online raid check: a host raid Run and one guest over the in-memory loopback, the guest
 * drawing a real (headless) Puppet. Skips the farm, waits for the boss, forces a Lockdown, then
 * kills the boss, and reports what the guest saw:
 *   await thugrats.raidLab.online()
 */
export async function raidOnline({ hero = 'lenny', guestHero = 'babyface', diff = 0 } = {}) {
  const { loopbackHub } = await import('../net/transport.js');
  const { NetHost } = await import('../net/host.js');
  const { NetGuest } = await import('../net/guest.js');
  const { Puppet } = await import('../net/puppet.js');
  warmCaches();
  const out = { errors: [], guest: {} };
  const hub = loopbackHub({ delay: 60, jitter: 20, manual: true, seed: 7 });
  const th = hub.endpoint('host'), tg = hub.endpoint('g1');
  hub.tick(500);
  const restore = Save.sandbox(freshProfile());
  silenceSfx(true);
  let r = null, net = null, pv = null, g = null;
  const ui = { banners: [], end: null };
  const pvUi = { showNetChoice() {}, hideChoice() {}, toast() {}, banner(a) { ui.banners.push(a); }, showEnd(res) { ui.end = res; }, hurtFlash() {}, loot() {}, showChoice() {}, showChoices() {} };
  const seen = { lockdown: false, safe: 0, holes: 0, bossHp: null, state: null, phase: null };
  try {
    r = new Run({ hero: heroById(hero), map: mapById('the_yard'), diff, input: raidBot(() => r, 0, true), ui: stubUi() });
    r.hurtPlayer = () => {};
    r.end = (o) => { if (!r.ended) { r.ended = true; out.ended = o; } };
    const players = [{ id: 'host', heroId: hero, host: true }, { id: 'g1', heroId: guestHero, profile: freshProfile(), name: guestHero }];
    net = NetHost.start(r, th, players, { mapId: 'the_yard', diff, seed: 7, log: false });
    g = new NetGuest(tg, { hostId: 'host', log: false });
    let steps = 0, forced = false, killed = false;
    const step = () => {
      // the host picks for every seat (this check is about the fight, not the card messages: smoke({net: true}) covers those)
      for (const st of r.seats) { if (st.choice) { st.choice.lockUntil = 0; st.choice.banishing = false; r.asSeat(st, () => r.choose(pickCard(r, BUILDS[r.hero.id]), st)); } }
      for (const st of r.seats) st.input?.poll?.();
      r.update(DT);
      net.tick(DT);
      g.input(0, 0);
      hub.tick(DT * 1000);
      if (g.begin && !pv) pv = Puppet.create(g, { ui: pvUi, headless: true, saveProfile: freshProfile() });
      if (pv) { pv.puppet.lockMs = 0; pv.update(DT); }
      steps++;
    };
    for (let i = 0; i < 60; i++) step();
    r.raid.skip(1);
    while (!r.ended && steps < 30 * 120) {
      step();
      if (r.raid.state === 'boss' && !forced && r.time > RAID.farm + 8) { forced = true; const B = r.raid.boss.brain; B.busyT = 0; B.lockT = 0; }
      const T = pv?.telegraphs.list ?? [];
      if (T.some((t) => t.look === 'lockdown')) {
        seen.lockdown = true;
        seen.safe = Math.max(seen.safe, T.filter((t) => t.look === 'safe').length);
        const L = T.find((t) => t.look === 'lockdown');
        seen.holes = Math.max(seen.holes, L.mat.uniforms.uHoles.value.filter((v) => v.w > 0).length);
      }
      const gb = pv?.mobs.list.find((m) => m.def.raid);
      if (gb) { seen.bossHp = Math.round(gb.maxHp); seen.state = pv.raid?.state; seen.phase = pv.raid?.phase; }
      if (seen.lockdown && !killed && !T.some((t) => t.look === 'lockdown')) { killed = true; r.raid.boss.hp = r.raid.boss.maxHp * 0.3; r.update(DT); r.raid.boss.hp = 1; }
      if (r.raid.state === 'won' && !out.wonAt) out.wonAt = Math.round(r.time);
      if (steps % 600 === 0) await new Promise((res) => setTimeout(res, 0));
    }
    // the real end (sandboxed), so the guest gets its summary
    r.seats[0].profile = freshProfile();
    r.ended = false;
    const restoreEnd = Save.sandbox(freshProfile());
    try { Run.prototype.end.call(r, out.ended ?? 'raid'); } finally { restoreEnd(); }
    for (let k = 0; k < 4; k++) { hub.tick(1000); net.tick(1.01); pv?.update(DT); pv?.update(DT); }
  } catch (e) {
    out.errors.push(e.message);
    console.error('[raidLab online]', e);
  } finally {
    silenceSfx(false);
    restore();
  }
  out.host = { state: r?.raid.state, bossMaxHp: r?.raid.boss?.maxHp, time: Math.round(r?.time ?? 0) };
  out.guest = { ...seen, banners: ui.banners, endVictory: ui.end?.victory ?? null, endOutcome: ui.end?.outcome ?? null };
  try { net?.close(); g?.close?.(); pv?.dispose(); r?.dispose(); } catch (e) { out.errors.push(`dispose: ${e.message}`); }
  console.log('[raidLab online]', JSON.stringify(out));
  return out;
}
raidLab.online = raidOnline;
