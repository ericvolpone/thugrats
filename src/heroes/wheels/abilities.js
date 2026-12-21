import { sfx } from '../../audio.js';
import { TAU, rand } from '../../util.js';
import { pctUp, scUp, addUp, DMG, CD, AREA, DUR, CREW_UPS, crew, permanentUptime, angleTo, cone, nova, chill, buff, slamOnWall, liveBoost, inZoneOf, boltFrom } from '../common.js';

/**
 * Vinnie "Wheels" Russo — the Getaway Driver. Never stops moving. See
 * heroes/lenny/abilities.js for the ability format.
 *
 * Speed is damage. pace(run) is how fast he's going right now compared to his base
 * speed (move speed items, Booties, Momentum, Nitro all count; standing still
 * counts for 60%). Most of his abilities multiply their damage by it, so his level
 * stat (+0.5% move speed) and every speed bonus are damage too.
 *
 * Meter — MOMENTUM (💨): fills while he runs, drains fast when he stops, and
 * getting hit knocks some out of him. Every point is +0.2% move speed (+20% at
 * 100); a full meter also gives +10% dodge. At 100 his signature, Sonic Boom,
 * goes off: a shockwave around him, then a few seconds of Overdrive where
 * everything he runs into gets hurt and his abilities recharge faster. The meter
 * empties and refills after Overdrive.
 *
 * Innate: one air jump (a double jump). Stunt Jump and the Stunt talents add more.
 *
 * Flags read here (talents / gear, all default off):
 *   wMoGain   +x Momentum gain          wCoast    Coasting ranks (drains later / slower)
 *   wMoSpeed  +x speed per Momentum point (on top of 0.2%)   wDemon  pace counts more (Speed Demon)
 *   wTough    getting hit costs x less Momentum   wDodge   +x dodge at full Momentum
 *   wKnock    +x contact knockback      wCheckEase  Shoulder Check needs x less Momentum
 *   wCheckSlam  Shoulder Check slams thugs into walls (x of its damage)
 *   wCheckBoom  Shoulder Check kills explode (x of its damage)
 *   wHubBounce  hubcaps fly out again after they come back   wRim  every 5th throw: a ring of x-damage hubcaps
 *   wDriftEase  Drift needs a gentler turn   wDriftFire  Drift leaves a ring of fire (x of its damage per second)
 *   wSwipeBack  Sideswipe's shadow comes back   wSwipeBump  Sideswipe hits knock thugs into neighbours (x of its damage)
 *   wStuntPct   Stunt Jump scales x more with drop height   wAirSlam  air jumps slam the ground under you (x of Stunt Jump)
 *   wKickOff  air jumps knock everything under you away (Kick Off)
 *   wTrailWide / wTrailSlow / wTrailBoom   Slipstream patches: wider / slow / pop at full Momentum
 *   wAfterburn  Slipstream is twice as wide during Nitro
 *   wCarTrail   Getaway Car leaves burning tyre tracks   wLapEase  Victory Lap needs less of a loop
 *   wLapVortex  Victory Lap leaves a vortex   wOverdrive  Overdrive lasts x s longer   wBoomHeal  Sonic Boom heals x of max HP
 */

export const BASE_SPEED = 7;
const MO_GAIN = 12.5; // Momentum per second of running at base speed (empty → full in 8s)
const MO_DRAIN = 45; // per second once he's been standing still a moment
const MO_SPEED = 0.002; // move speed per point (+20% at 100)
const MO_DODGE = 0.1; // dodge at a full meter

/** Momentum as 0..1 (0 if this isn't Wheels' meter). */
export const mo = (run) => (run.res?.id !== 'momentum' ? 0 : run.buffs.wheels_overdrive ? 1 : run.res.value / run.res.max); // Overdrive counts as full
/** Overdrive (Sonic Boom's fury) running? */
export const overdrive = (run) => !!run.buffs.wheels_overdrive;

/** How fast he's going vs his base speed: the damage multiplier for speed abilities. */
export function pace(run) {
  const s = Math.max(0.5, run.stats.speed / BASE_SPEED) ** (run.flags.wDemon ? 1.15 : 0.8);
  return run.player.moving ? s : s * 0.6;
}

// ── Momentum ────────────────────────────────────────────────────────────────

function moTick(run, dt) {
  const r = run.res, p = run.player, f = run.flags, c = run.counters;
  // the meter is speed (+ dodge when full); installed once
  if (!run.buffs._wheelsMo) {
    // the speed eases toward the meter (at most 60% of the bonus per second) instead of
    // jumping: no lurch when Overdrive ends, and online guests can predict it
    run.buffs._wheelsMo = {
      t: Infinity, max: Infinity, sm: 0, last: run.time,
      stats: (s, b, rr) => {
        const m = mo(rr), dt = Math.max(0, Math.min(0.1, rr.time - b.last));
        b.last = rr.time;
        b.sm += Math.max(-0.6 * dt, Math.min(0.6 * dt, m - b.sm));
        s.speedPct += b.sm * 100 * (MO_SPEED + (rr.flags.wMoSpeed ?? 0));
        if (m >= 1) s.dodge += MO_DODGE + (rr.flags.wDodge ?? 0);
      },
    };
  }
  if (overdrive(run)) {
    r.value = 0; // empty while Overdrive runs: it fills again after
    overdriveTick(run, dt);
  } else if (p.moving && !p.dead) {
    r.value = Math.min(r.max, r.value + dt * MO_GAIN * (run.stats.speed / BASE_SPEED) * (1 + (f.wMoGain ?? 0)));
    r.idle = 0;
  } else if (r.idle > 0.4 + 0.25 * (f.wCoast ?? 0)) {
    r.value = Math.max(0, r.value - dt * MO_DRAIN * (1 - 0.15 * (f.wCoast ?? 0)));
  }
  // getting hit knocks the wind out of him (taken from the run log, like Tony's Rage)
  let taken = 0;
  const log = run.log?.taken;
  if (log) for (const k in log) taken += log[k];
  const lost = taken - (c.wTaken ?? taken);
  c.wTaken = taken;
  if (lost > 0 && !overdrive(run)) r.value = Math.max(0, r.value - (4 + (lost / run.stats.maxHp) * 90) * (1 - (f.wTough ?? 0)));

  // movement bookkeeping the abilities read: distance run, how hard he's turning, landings
  const lx = c.wLx ?? p.x, lz = c.wLz ?? p.z;
  const step = Math.hypot(p.x - lx, p.z - lz);
  c.wLx = p.x; c.wLz = p.z;
  if (step < 3) { c.wDist = (c.wDist ?? 0) + step; c.wTrail = (c.wTrail ?? 0) + step; }
  // turning: heading change per second, smoothed (Drift)
  const h = p.moveFacing, lh = c.wHead ?? h;
  let dh = h - lh;
  dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  c.wHead = h;
  c.wTurn = (c.wTurn ?? 0) * Math.exp(-dt) + (p.moving ? Math.abs(dh) : 0); // ~1 = a 60° whip, or circling a lap every 6s
  // path samples for Victory Lap (every 0.1s, the last 7s)
  c.wPathT = (c.wPathT ?? 0) - dt;
  if (c.wPathT <= 0) {
    c.wPathT = 0.1;
    (c.wPath ??= []).push({ x: p.x, z: p.z, t: run.time });
    while (c.wPath.length && run.time - c.wPath[0].t > 7) c.wPath.shift();
  }
  // air time and landings (Stunt Jump)
  if (!p.grounded) {
    if (c.wAir == null) { c.wAir = run.time; c.wFrom = c.wFloor ?? p.y; }
    c.wPeak = Math.max(c.wPeak ?? p.y, p.y);
  } else {
    if (c.wAir != null) {
      const air = run.time - c.wAir, drop = Math.max(0, (c.wPeak ?? p.y) - p.y);
      if (air > 0.3) c.wLand = { x: p.x, z: p.z, t: run.time, drop, air };
      c.wAir = null; c.wPeak = null;
    }
    c.wFloor = p.y;
  }
  // air jumps: Kick Off / Parkour slam the ground under you
  if (p.lastAirJump && p.lastAirJump !== c.wAirJ) {
    c.wAirJ = p.lastAirJump;
    airJumped(run);
  }
  // a full meter streams speed lines off him
  if (mo(run) >= 1 && Math.random() < dt * 14) run.fx.burstAt(p.x + rand(-0.4, 0.4), p.y + rand(0.3, 1.2), p.z + rand(-0.4, 0.4), '#9ae8ff', 1, 1.5, 0.3, 0.6, 0);
}

function moBonus(run) {
  const m = overdrive(run) ? 1 : mo(run);
  const sp = Math.round(m * 100 * (MO_SPEED + (run.flags.wMoSpeed ?? 0)) * 100);
  return `+${sp}% speed${m >= 1 ? ` · +${Math.round((MO_DODGE + (run.flags.wDodge ?? 0)) * 100)}% dodge` : ''}`;
}

export const WHEELS_START = 'hubcap';

export const WHEELS_RESOURCE = {
  id: 'momentum', name: 'Momentum', icon: '💨', color: '#4fd2ff', max: 100, start: 0, decay: 0,
  desc: 'Momentum fills while Wheels runs and drains fast when he stops; getting hit knocks some out of him. '
    + 'Every point is +0.2% move speed (+20% at 100), and a full meter adds +10% dodge. '
    + 'At 100 he breaks the sound barrier: SONIC BOOM, then a few seconds of Overdrive.',
  label: (run) => (overdrive(run) ? `OVERDRIVE ${Math.ceil(run.buffs.wheels_overdrive.t)}s` : `${Math.floor(run.res.value)} / ${run.res.max}`),
  bonus: moBonus,
  tick: moTick,
};

// ── contact: running into thugs hurts THEM ─────────────────────────────────

/**
 * Hit everything Wheels is running into: thugs within `r` of him and not behind
 * his direction of travel. Knocks them aside (away from his path). onHit(m) per thug.
 */
function contact(run, a, { r, dmg, knock = 7, onHit, all = false }) {
  const p = run.player, f = run.flags;
  const sx = Math.sin(p.moveFacing), sz = Math.cos(p.moveFacing);
  let n = 0;
  for (const m of run.mobs.near(p.x, p.z, r + 0.6)) {
    if (m.dead) continue;
    const dx = m.x - p.x, dz = m.z - p.z, d = Math.hypot(dx, dz) || 1;
    if (d > r + m.radius) continue;
    if (!all && (dx * sx + dz * sz) / d < -0.6) continue; // right behind him
    if (Math.abs((m.y ?? 0) - p.y) > 1.6) continue; // a different level
    const k = knock * (1 + (f.wKnock ?? 0)) * (inZoneOf(run, m, 'oil_slick') && f.wSpinOut ? 1.5 : 1);
    // knock them off to the side of his path, and a little forward
    const side = dx * sz - dz * sx >= 0 ? 1 : -1;
    run.hit(m, dmg, a, { knock: k, fromX: m.x - (sz * side + sx * 0.6), fromZ: m.z - (-sx * side + sz * 0.6) });
    onHit?.(m);
    n++;
  }
  return n;
}

/** The air-jump extras: Kick Off and Parkour slam whatever is under him. */
function airJumped(run) {
  const f = run.flags, p = run.player;
  if (f.wKickOff) {
    const src = stand(run, 'kick_off', 'Kick Off', 40);
    nova(run, src, { r: 2.8, dmg: src.stat('damage') * pace(run), knock: 9, color: '#9ae8ff' });
  }
  const sj = f.wAirSlam && run.abilityById('stunt_jump');
  if (sj) {
    const g = run.world.groundAt(p.x, p.z, p.y);
    slamAt(run, sj, p.x, p.z, f.wAirSlam, Math.max(0, p.y - g));
  }
}

/** A Stunt Jump slam at (x, z): `mult` of its damage, bigger and harder for a bigger `drop`. */
function slamAt(run, a, x, z, mult = 1, drop = 0) {
  const per = 0.12 * (1 + (run.flags.wStuntPct ?? 0));
  const big = 1 + Math.min(8, drop) * per;
  const r = a.stat('area') * (1 + Math.min(8, drop) * 0.06);
  nova(run, a, { x, z, r, dmg: a.stat('damage') * big * mult * pace(run), knock: 9, root: 0.4, color: '#ffd27a' });
  run.fx.burst(x, 0.3, z, '#d8c8a8', Math.round(14 + drop * 3), 6);
  run.shake(Math.min(0.3, 0.1 + drop * 0.03));
  sfx('tantrum', 0.08);
}

/**
 * A stand-in "ability" for damage that isn't an owned ability (Kick Off, Sonic
 * Boom): stat() scales with run level and his stats, and its id credits the damage.
 */
function stand(run, id, name, damage, extra = {}) {
  run.wStand ??= {};
  if (!run.wStand[id]) {
    const def = { id, name, icon: '💨', tags: ['melee', 'aoe'], base: { damage, area: 1, ...extra } };
    run.wStand[id] = {
      def, run, level: 1, inc: {}, add: {},
      stat(k) {
        const b = def.base[k] ?? 0, s = run.stats;
        if (k === 'damage') return b * (1 + 0.05 * (run.level - 1)) * s.dmg;
        if (k === 'area') return b * (1 + s.area);
        return b;
      },
    };
  }
  return run.wStand[id];
}

/** Throw one hubcap at `ang`: out to range, then back toward him (a boomerang, two passes). */
function hubcapOut(run, a, x, z, ang, mult = 1, bounces = 0) {
  const range = a.stat('range'), speed = 22, dmg = a.stat('damage') * mult * pace(run);
  run.shoot({ x, z, y: 0.7, angle: ang, speed, dmg, range, pierce: a.stat('pierce'), size: 1.3, color: '#dfe6ee', ability: a, knock: 1.5 });
  run.later(range / speed, () => {
    const p = run.player;
    const ex = x + Math.sin(ang) * range, ez = z + Math.cos(ang) * range;
    const back = Math.atan2(p.x - ex, p.z - ez);
    run.shoot({ x: ex, z: ez, y: 0.7, angle: back, speed, dmg, range: Math.hypot(p.x - ex, p.z - ez), pierce: a.stat('pierce'), size: 1.3, color: '#dfe6ee', ability: a, knock: 1.5 });
    // Vespa Club: it flies out again
    if (bounces > 0) run.later(range / speed, () => hubcapOut(run, a, run.player.x, run.player.z, ang + rand(-0.4, 0.4), mult * 0.8, bounces - 1));
  });
}

/** Where his loop of the last few seconds closes around (Victory Lap), or null. */
function lapLoop(run, need) {
  const path = run.counters.wPath;
  if (!path || path.length < 20) return null;
  let cx = 0, cz = 0;
  for (const q of path) { cx += q.x; cz += q.z; }
  cx /= path.length; cz /= path.length;
  let wind = 0, rad = 0;
  for (let i = 1; i < path.length; i++) {
    const a0 = Math.atan2(path[i - 1].x - cx, path[i - 1].z - cz), a1 = Math.atan2(path[i].x - cx, path[i].z - cz);
    let d = a1 - a0;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    wind += d;
    rad += Math.hypot(path[i].x - cx, path[i].z - cz);
  }
  rad /= path.length - 1;
  if (Math.abs(wind) < need || rad < 2.2 || rad > 12) return null;
  return { x: cx, z: cz, r: rad };
}

export const WHEELS_ABILITIES = [
  {
    id: 'hubcap', name: 'Hubcap Toss', icon: '🛞', tags: ['thrown', 'projectile'],
    desc: 'Flings a hubcap at the nearest thug. It slices through a few of them, then comes back like a boomerang and hits them again. Hits harder the faster he\'s going.',
    base: { damage: 14, cooldown: 1.05, range: 10, pierce: 2, count: 1 },
    upgrades: [DMG, CD, addUp('count', 'Extra Hubcap', [0, 1, 1, 1, 1], null, 3), addUp('pierce', 'Pierce', [1, 1, 1, 2, 2], null, 6)],
    ready: (run, a) => run.mobs.target(run.player.x, run.player.z, a.stat('range'), 'nearest'),
    fire(run, a, t) {
      const p = run.player, n = a.stat('count'), base = angleTo(run, t);
      for (let i = 0; i < n; i++) hubcapOut(run, a, p.x, p.z, base + (i - (n - 1) / 2) * 0.35, 1, run.flags.wHubBounce ?? 0);
      // Vespa Club (5): every 5th throw, a whole ring of them
      if (run.flags.wRim && run.every('wRim', 5)) {
        for (let i = 0; i < 8; i++) hubcapOut(run, a, p.x, p.z, (i / 8) * TAU, run.flags.wRim);
        run.fx.ring(p.x, p.z, 2, '#dfe6ee', 0.35);
      }
      p.aim(t.x, t.z, 0.25);
      sfx('shot', 0.05);
    },
  },
  {
    id: 'shoulder_check', name: 'Shoulder Check', icon: '💥', tags: ['melee', 'contact'],
    desc: 'Once he has some Momentum (25+), anything he runs into, or that gets too close, takes a hit and gets bounced out of his way. Hits harder the faster he\'s going and the fuller his Momentum.',
    base: { damage: 20, cooldown: 0.25, area: 1.9 },
    upgrades: [DMG, pctUp('area', 'Shoulders', 15), pctUp('cooldown', 'Bounce Rate', 12)],
    ready(run, a) {
      const need = 25 - (run.flags.wCheckEase ?? 0);
      if (!run.player.moving || (mo(run) * 100 < need && !overdrive(run) && !run.buffs.nitro)) return null;
      return run.mobs.count(run.player.x, run.player.z, a.stat('area') + 0.9) > 0 || null;
    },
    fire(run, a) {
      const f = run.flags, dmg = a.stat('damage') * pace(run) * (0.6 + 0.6 * mo(run));
      const n = contact(run, a, { r: a.stat('area'), dmg, knock: 8, all: true, onHit: (m) => {
        if (f.wCheckSlam && !m.dead) slamOnWall(run, m, a, dmg * f.wCheckSlam, 0.5);
        if (f.wCheckBoom && m.dead && !m.wBoomed) {
          m.wBoomed = true;
          run.explode(m.x, m.z, 2.5, dmg * f.wCheckBoom, a, { small: true, noProc: true, color: '#ffb03a' });
        }
      } });
      if (!n) return false;
      run.fx.burst(run.player.x, 0.9, run.player.z, '#ffe0a0', 6 + n * 2, 4);
      sfx('hit', 0.05);
    },
  },
  {
    id: 'stunt_jump', name: 'Stunt Jump', icon: '🤸', tags: ['aoe', 'mobility'],
    desc: 'Gives him one more air jump (a triple jump). Whenever he lands from a jump or a drop, he slams the ground: everything around takes a hit and is knocked away. Bigger drops hit harder and wider.',
    base: { damage: 42, cooldown: 1.2, area: 3.6 },
    upgrades: [DMG, AREA, CD],
    // owning it: +1 air jump (a hidden buff, installed the first time it polls)
    ready(run, a) {
      if (!run.buffs._wheelsStunt) run.buffs._wheelsStunt = { t: Infinity, max: Infinity, stats: (s) => { s.airJumps += 1; } };
      const L = run.counters.wLand;
      return L && run.time - L.t < 0.25 && !L.used ? L : null;
    },
    fire(run, a, L) {
      L.used = true;
      slamAt(run, a, L.x, L.z, 1, L.drop);
    },
    slamAt, // for pairings and sets
  },
  {
    id: 'nitro', name: 'Nitro', icon: '🚀', tags: ['buff', 'mobility'],
    desc: 'Hits the nitro: a big burst of move speed, +25% dodge, Momentum fills twice as fast, and Shoulder Check works at any Momentum.',
    base: { cooldown: 12, duration: 3, power: 0.45 },
    upgrades: [DUR, scUp('power', 'Boost', 0.1, (v) => `+${Math.round(v * 100)}% speed`), CD],
    useless: permanentUptime,
    ready: (run, a) => run.player.moving && (run.crowd(a, 6, 5) || run.player.hp < run.stats.maxHp * 0.5),
    fire(run, a) {
      const pw = a.stat('power');
      buff(run, a, { fx: '#ff7a1a', stats: (s) => { s.speedPct += pw; s.dodge += 0.25; } });
      run.gainRes(15);
      const p = run.player;
      run.fx.burst(p.x, 0.4, p.z, '#ff9a3a', 18, 6);
      run.fx.ring(p.x, p.z, 2, '#ff7a1a', 0.35);
      sfx('frenzy', 0.1);
    },
  },
  {
    id: 'slipstream', name: 'Slipstream', icon: '🔥', tags: ['fire', 'trail'],
    desc: 'He runs so fast his sneakers smoke: he leaves a trail of burning skid marks that hurt anything chasing him. The faster he runs, the hotter they burn.',
    base: { damage: 12, cooldown: 0.2, area: 1.3, duration: 2.2 },
    upgrades: [DMG, DUR, AREA],
    ready: (run) => (run.player.moving && (run.counters.wTrail ?? 0) >= 1.7) || null,
    fire(run, a) {
      const p = run.player, f = run.flags;
      run.counters.wTrail = 0;
      const wide = (f.wTrailWide ?? 1) * (f.wAfterburn && run.buffs.nitro ? 2 : 1);
      const dps = a.stat('damage') * pace(run);
      const full = mo(run) >= 1 || overdrive(run);
      run.zone({ x: p.x, z: p.z, r: a.stat('area') * wide, life: a.stat('duration'), dps, slow: f.wTrailSlow ?? 0, kind: 'fire', ability: a,
        // Dirt Track (5): at full Momentum, the patch pops when it burns out
        onTick: f.wTrailBoom && full ? (zn) => { if (!zn.popped && zn.t > zn.life - 0.05) { zn.popped = true; run.explode(zn.x, zn.z, zn.r * 1.5, dps * f.wTrailBoom, a, { small: true, noProc: true }); } } : undefined });
    },
  },
  {
    id: 'oil_slick', name: 'Oil Slick', icon: '🛢️', tags: ['control', 'zone'],
    desc: 'Dumps a can of motor oil on the biggest crowd. Thugs in it slip around (slowed a lot), take damage, and keep spinning out: every second some of them fall over.',
    base: { damage: 10, cooldown: 6, area: 3.2, duration: 4, power: 0.55 },
    upgrades: [AREA, DUR, CD, DMG],
    ready: (run) => run.mobs.target(run.player.x, run.player.z, 9, 'cluster'),
    fire(run, a, t) {
      run.lob({ tx: t.x, tz: t.z, dur: 0.45, kind: 'bottle', onLand: (x, z) => {
        run.zone({ x, z, r: a.stat('area'), life: a.stat('duration'), dps: a.stat('damage'), slow: a.stat('power'), kind: 'slime', color: '#2a2234', ability: a,
          onTick: (zn, dt) => {
            zn.spin = (zn.spin ?? 0) - dt;
            if (zn.spin > 0) return;
            zn.spin = 1;
            run.mobs.each(zn.x, zn.z, zn.r, (m) => {
              if (m.tier >= 2 || Math.random() > 0.35) return;
              m.rootT = Math.max(m.rootT, 0.6);
              m.kx += rand(-4, 4); m.kz += rand(-4, 4);
            }, zn.fy);
          } });
        run.fx.burst(x, 0.3, z, '#3a3046', 12, 4);
        sfx('hit', 0.06);
      } });
    },
  },
  {
    id: 'drift', name: 'Drift', icon: '🌀', tags: ['melee', 'aoe'],
    desc: 'When he whips around a sharp turn (or keeps circling) with some Momentum, he drifts: a spray of gravel and sneaker rubber hits everything around him and knocks it back.',
    base: { damage: 30, cooldown: 1.1, area: 3.4 },
    upgrades: [DMG, AREA, CD],
    ready(run, a) {
      const need = run.flags.wDriftEase ? 0.6 : 0.85;
      if (!run.player.moving || (run.counters.wTurn ?? 0) < need || mo(run) < 0.3) return null;
      return run.mobs.count(run.player.x, run.player.z, a.stat('area')) > 0 || null;
    },
    fire(run, a) {
      const p = run.player, f = run.flags;
      run.counters.wTurn = 0;
      nova(run, a, { r: a.stat('area'), dmg: a.stat('damage') * pace(run), knock: 7, color: '#c8b8a0' });
      run.fx.burst(p.x, 0.3, p.z, '#b8a890', 20, 7);
      // Dragon Boat (5): a ring of fire where he drifted
      if (f.wDriftFire) {
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * TAU;
          run.zone({ x: p.x + Math.sin(ang) * a.stat('area') * 0.75, z: p.z + Math.cos(ang) * a.stat('area') * 0.75, r: 1.2, life: 2.5, dps: a.stat('damage') * f.wDriftFire, kind: 'fire', ability: a });
        }
      }
      sfx('hit', 0.08);
    },
  },
  {
    id: 'afterimage', name: 'Afterimage', icon: '👥', tags: ['projectile'],
    desc: 'Every 10m he runs, he leaves an afterimage behind: a blurry copy of him that stays put for a few seconds and flings hubcaps at the nearest thugs.',
    base: { damage: 5.5, cooldown: 0.3, duration: 3, range: 9, count: 1 },
    upgrades: [DMG, DUR, addUp('count', 'Extra Image', [0, 0, 1, 1, 1], null, 3)],
    ready: (run) => ((run.counters.wDist ?? 0) >= 10) || null,
    fire(run, a) {
      const p = run.player;
      run.counters.wDist = 0;
      const n = a.stat('count'), life = a.stat('duration');
      for (let i = 0; i < n; i++) {
        const ox = p.x + (i ? rand(-1.2, 1.2) : 0), oz = p.z + (i ? rand(-1.2, 1.2) : 0);
        run.combat.shadow({ x: ox, z: oz, angle: p.facing, len: 0.01, dur: life, color: '#9ae8ff' });
        let t = 0;
        const shoot = () => {
          t += 0.45;
          boltFrom(run, a, ox, oz, { dmg: a.stat('damage') * pace(run), range: a.stat('range'), color: '#bfefff', pierce: 1 });
          if (t < life) run.later(0.45, shoot);
        };
        run.later(0.2, shoot);
      }
    },
  },
  {
    id: 'tailwind', name: 'Tailwind', icon: '🌬️', tags: ['aura', 'control'],
    desc: 'He drags a gale around with him. +8% move speed while you own it, and thugs close to him are buffeted: slowed and hurt twice a second (more the faster he goes).',
    base: { damage: 6, cooldown: 0.5, area: 4.2, power: 0.3 },
    upgrades: [DMG, pctUp('area', 'Radius', 15), scUp('power', 'Headwind', 0.08, (v) => `${Math.round(v * 100)}% slow`)],
    ready(run, a) {
      if (!run.buffs._wheelsWind) run.buffs._wheelsWind = { t: Infinity, max: Infinity, stats: (s, b, rr) => { if (rr.abilityById('tailwind')) s.speedPct += 0.08; } };
      return run.mobs.count(run.player.x, run.player.z, a.stat('area')) > 0 || null;
    },
    fire(run, a) {
      const p = run.player, r = a.stat('area'), dmg = a.stat('damage') * pace(run), slow = Math.min(0.8, a.stat('power'));
      for (const m of run.mobs.near(p.x, p.z, r)) {
        chill(m, slow, 0.7);
        run.hit(m, dmg, a, { knock: 1.5 });
      }
      if (Math.random() < 0.5) run.fx.ring(p.x, p.z, r, '#cfefff', 0.25);
    },
  },
  {
    id: 'sideswipe', name: 'Sideswipe', icon: '💨', tags: ['melee'],
    desc: 'A blur of Wheels tears through the biggest crowd in a straight line and bowls everyone over. Above 70 Momentum it hits 50% harder.',
    base: { damage: 40, cooldown: 4, range: 10, area: 1.4 },
    upgrades: [DMG, CD, pctUp('range', 'Length', 15), AREA],
    ready: (run, a) => run.mobs.target(run.player.x, run.player.z, a.stat('range'), 'cluster'),
    fire(run, a, t) {
      const p = run.player, f = run.flags;
      const ang = angleTo(run, t), len = a.stat('range'), w = a.stat('area');
      const dmg = a.stat('damage') * pace(run) * (mo(run) >= 0.7 || overdrive(run) ? 1.5 : 1);
      a.swipeEnd = { x: p.x + Math.sin(ang) * len, z: p.z + Math.cos(ang) * len };
      const pass = (x0, z0, dir) => {
        const hit = new Set();
        run.combat.shadow({ x: x0, z: z0, angle: dir, len, dur: 0.22, color: '#4fd2ff', onStep: (x, z) => {
          for (const m of run.mobs.near(x, z, w + 0.8)) {
            if (hit.has(m.id) || m.dead) continue;
            hit.add(m.id);
            run.hit(m, dmg, a, { knock: 9, fromX: x - Math.sin(dir), fromZ: z - Math.cos(dir) });
            // Bumper Car (5): bounced thugs smack into the ones next to them
            if (f.wSwipeBump && !m.dead) for (const o of run.mobs.near(m.x, m.z, 1.8)) if (o !== m && !hit.has(o.id)) run.hit(o, dmg * f.wSwipeBump, a, { knock: 6, fromX: m.x, fromZ: m.z, noCrit: true });
          }
        } });
      };
      pass(p.x, p.z, ang);
      if (f.wSwipeBack) run.later(0.24, () => pass(a.swipeEnd.x, a.swipeEnd.z, ang + Math.PI));
      run.fx.beam(p.x, p.z, a.swipeEnd.x, a.swipeEnd.z, '#4fd2ff', w * 1.2, 0.25, 0.5);
      sfx('tantrum', 0.08);
    },
  },
  {
    id: 'tire_iron', name: 'Tire Iron', icon: '🔧', tags: ['melee'],
    desc: 'Swings a tire iron at whoever is closest as he goes past, hitting everything in front of him. Hits harder the faster he\'s going.',
    base: { damage: 24, cooldown: 0.8, area: 3.2, range: 4.4, count: 1 },
    upgrades: [DMG, pctUp('cooldown', 'Swing Speed', 12), AREA, addUp('count', 'Extra Swing', [0, 0, 0, 1, 1], null, 2)],
    ready: (run, a) => run.mobs.target(run.player.x, run.player.z, a.stat('range'), 'nearest'),
    fire(run, a, t) {
      const n = a.stat('count');
      for (let i = 0; i < n; i++) {
        run.later(i * 0.15, () => {
          if (t.dead) t = run.mobs.target(run.player.x, run.player.z, a.stat('range'), 'nearest') ?? t;
          cone(run, a, { angle: angleTo(run, t), r: a.stat('area'), half: 0.9, dmg: a.stat('damage') * pace(run), knock: 5, color: '#c8ccd4' });
          run.player.aim(t.x, t.z, 0.2);
          sfx('hit', 0.05);
        });
      }
    },
  },
  {
    id: 'pit_crew', name: 'Pit Crew', icon: '🧰', tags: ['summon'],
    desc: 'A little mechanic with a wrench rides along for the whole job and bonks thugs. The crew works faster the more Momentum he has (up to +50% attack speed).',
    crew: true,
    base: { damage: 15, cooldown: 4, count: 1, rate: 1 },
    upgrades: CREW_UPS('Mechanic'),
    ready: () => true,
    fire(run, a) {
      liveBoost(run, '_wheelsCrew', 'pit_crew', 'rate', (rr) => (overdrive(rr) ? 0.5 : mo(rr) * 0.5));
      crew(run, a, () => run.spawnGoon({ ability: a, life: Infinity, crew: true, model: 'wheels_crew', rate: 0.55, speed: 11 }));
    },
  },
  {
    id: 'getaway_car', name: 'Getaway Car', icon: '🚗', tags: ['vehicle'],
    desc: 'His ride screeches through the biggest crowd and runs everybody over.',
    base: { damage: 60, cooldown: 9, area: 1, count: 1 },
    upgrades: [DMG, CD, addUp('count', 'Extra Car', [0, 0, 1, 1, 1], null, 2), AREA],
    ready: (run) => run.mobs.target(run.player.x, run.player.z, 14, 'cluster'),
    fire(run, a, t) {
      const n = a.stat('count'), f = run.flags;
      for (let i = 0; i < n; i++) {
        run.later(i * 0.35, () => {
          const ang = rand(0, TAU), dmg = a.stat('damage') * pace(run);
          run.car({ x: t.x, z: t.z, angle: ang, dmg, width: 2.4 * a.stat('area'), ability: a });
          // Valet (5): burning tyre tracks along the car's path
          if (f.wCarTrail) {
            for (let d = -10; d <= 10; d += 2.5) {
              run.zone({ x: t.x + Math.sin(ang) * d, z: t.z + Math.cos(ang) * d, r: 1.3, life: 3, dps: dmg * f.wCarTrail, kind: 'fire', ability: a });
            }
          }
        });
      }
    },
  },
  {
    id: 'victory_lap', name: 'Victory Lap', icon: '🏁', tags: ['aoe'],
    desc: 'Run a full lap around a crowd (a loop 2–12m across, within 7s): when the loop closes, everything inside it is blown up. Bigger loops hit more thugs; the lap clock starts over after each one.',
    base: { damage: 100, cooldown: 2, area: 1 },
    upgrades: [DMG, AREA, CD],
    ready(run) {
      const L = lapLoop(run, TAU * (run.flags.wLapEase ? 0.68 : 0.85));
      if (!L || run.mobs.count(L.x, L.z, L.r) < 3) return null;
      return L;
    },
    fire(run, a, L) {
      run.counters.wPath = [];
      const r = L.r * a.stat('area');
      nova(run, a, { x: L.x, z: L.z, r, dmg: a.stat('damage') * pace(run), knock: 6, color: '#ffffff' });
      run.fx.ring(L.x, L.z, r * 0.6, '#111111', 0.5);
      run.fx.burst(L.x, 0.5, L.z, '#ffffff', 30, 8);
      // The Chariot (5): a vortex where the lap was
      if (run.flags.wLapVortex) run.zone({ x: L.x, z: L.z, r: r * 0.8, life: 4, dps: a.stat('damage') * run.flags.wLapVortex, pull: 4, kind: 'smoke', ability: a });
      run.shake(0.2);
      sfx('bigshot');
    },
  },
];

// ── signature: Sonic Boom ───────────────────────────────────────────────────

const OVERDRIVE_TIME = 5, OVERDRIVE_RATE = 0.3;

/** Overdrive: everything he runs into gets hurt (the Sonic Boom stand-in's damage), 5 times a second. */
function overdriveTick(run, dt) {
  const c = run.counters, p = run.player;
  c.wOdT = (c.wOdT ?? 0) - dt;
  if (Math.random() < dt * 30) run.fx.burstAt(p.x + rand(-0.5, 0.5), p.y + rand(0.2, 1.4), p.z + rand(-0.5, 0.5), '#4fd2ff', 1, 2.5, 0.4, 0.7, 0);
  if (c.wOdT > 0) return;
  c.wOdT = 0.2;
  const src = stand(run, 'sonic_boom', 'Sonic Boom', 90);
  contact(run, src, { r: 1.6, dmg: src.stat('damage') * 0.18 * pace(run), knock: 9, all: true });
}

export const WHEELS_SIGNATURE = {
  id: 'sonic_boom', name: 'Sonic Boom', icon: '💨',
  short: 'Shockwave + 5s of Overdrive',
  desc: `At full Momentum Wheels breaks the sound barrier: a shockwave around him that blasts everything away (hits harder the faster he's going). `
    + `Then ${OVERDRIVE_TIME}s of Overdrive: Momentum counts as full (+20% speed, +10% dodge), everything he touches gets hurt, `
    + `and all his abilities recharge 30% faster. The meter refills after Overdrive.`,
  keepMeter: true,
  ready: (run) => run.res?.id === 'momentum' && run.res.value >= run.res.max && !overdrive(run),
  fire(run) {
    const p = run.player, f = run.flags;
    const src = stand(run, 'sonic_boom', 'Sonic Boom', 90);
    const t = OVERDRIVE_TIME + (f.wOverdrive ?? 0);
    run.buffs.wheels_overdrive = { t, max: t, src: 'sonic_boom', fx: '#4fd2ff', rate: OVERDRIVE_RATE };
    run.res.value = 0;
    nova(run, src, { r: 7 * (1 + run.stats.area), dmg: src.stat('damage') * pace(run), knock: 14, root: 0.5, color: '#bfefff' });
    if (f.wBoomHeal) p.hp = Math.min(run.stats.maxHp, p.hp + run.stats.maxHp * f.wBoomHeal);
    run.fx.ring(p.x, p.z, 3.5, '#ffffff', 0.4);
    run.fx.ring(p.x, p.z, 7, '#4fd2ff', 0.6);
    run.fx.burst(p.x, 1, p.z, '#bfefff', 34, 10, 0.6, 1.2);
    run.shake(0.3);
    sfx('bigshot');
  },
};

export const WHEELS_OVERVIEW = {
  tagline: 'A toddler who never stops running. Speed is damage.',
  playstyle: 'Keep moving. Most of his abilities hit harder the faster he\'s going, and standing still cuts them to 60%. '
    + 'Run loops around crowds, whip around corners, jump off things and bounce thugs out of your way. '
    + 'Every bit of move speed you pick up (items, Booties, his level-up stat) is damage too.',
  meter: 'Momentum (💨, under your HP) fills while you run and drains fast when you stop; getting hit knocks some out of you. '
    + 'Every point is +0.2% move speed, and a full meter adds +10% dodge. At 100 Wheels goes SONIC BOOM: a shockwave, '
    + 'then 5s of Overdrive where everything you touch gets hurt and abilities recharge faster. '
    + 'In Auto mode it goes off by itself; in Manual mode press Y / F / ★ when the bar says READY.',
  tips: [
    'He can double jump (jump again in the air). Stunt Jump adds a third and slams the ground every time you land.',
    'Shoulder Check needs 25 Momentum: once you\'re rolling, run straight through the small fry.',
    'Victory Lap: run a full circle around a crowd and the whole loop blows up. Kiting in circles is the plan anyway.',
    'Drift fires on sharp turns: zig-zag through a crowd, or keep circling.',
  ],
  pairs: [
    { a: 'Slipstream', b: 'Victory Lap', why: 'Circling a crowd lays a ring of fire around it, then the lap closes and blows the middle up.' },
    { a: 'Shoulder Check', b: 'Oil Slick', why: 'Oiled thugs spin out, and the Spin Out talent makes your contact hits bounce them into each other.' },
    { a: 'Nitro', b: 'Shoulder Check', why: 'Nitro lets you bulldoze through crowds at any Momentum.' },
    { a: 'Stunt Jump', b: 'Drift', why: 'Jump, land in the middle of them, then whip around: slam, then a gravel spray.' },
  ],
};
