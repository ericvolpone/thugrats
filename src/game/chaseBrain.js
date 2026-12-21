import { rand, pick } from '../util.js';
import { sfx } from '../audio.js';
import { Telegraphs } from './telegraphs.js';
import { STEP } from './world.js';

/**
 * The chase raid's boss (the Snitch, data/maps.js the_scrapyard). He doesn't fight: he runs.
 * Every leg he picks a spot away from the heroes and either runs there (if he can walk it) or
 * leaps there: up a ledge, onto a car stack, across a pit. Heroes have to go round by the ramps.
 * Behind him he drops traps (amber circles that snap when a hero steps in, or go off on their
 * own when the fuse runs out). Up high he stops to throw firebombs. Get close and he panics:
 * a sprint and a trap at your feet. Pin him and he shoves you off and leaps away. Every so often
 * he's winded and stands still, taking extra damage.
 *
 * mobs.js calls update() (decisions) then drive() (moves him: it owns x, y, z while `drive`
 * exists, so the usual chase / hop / melee code never runs for him). Everything is on the host;
 * guests see him through the snapshot (x, y, z) and his traps as telegraphs.
 */
export const CHASE = {
  phases: [0.7, 0.4], // HP fractions where phase 2 and 3 start
  speed: [4.5, 4.9, 5.3], // run speed by phase (× the difficulty's thug speed); heroes run 6–7
  sprint: 1.55, sprintT: 1.4, // panic: × speed for this long
  panicR: 8, panicCd: [3.6, 3.0, 2.4], // a hero this close (m) sets him off; s between panics
  leg: [10, 28], // m: how far each leg of his route goes
  keep: 16, // m from the nearest hero he likes to end a leg (he kites, he doesn't vanish)
  wait: 30, // m: everyone further than this, he stops and taunts until someone's within waitTo (or waitMax s)
  waitTo: 18, waitMax: 8,
  leapCd: [6.5, 5, 3.8], // s between leaps, by phase
  leapAt: 0.4, // s of crouch before he leaps
  leapHit: 0.18, // landing on a hero: share of max HP
  trapEvery: [2.6, 1.9, 1.4], // s between traps while he runs, by phase
  trapR: [2.0, 2.2, 2.4],
  trapLife: 16, // s before a trap goes off by itself
  trapArm: 0.6, // s before a fresh trap can be set off
  trapFuse: 0.45, // s from the snap to the hit
  trapHit: 0.22,
  trapMax: 26,
  perch: [4.5, 4, 3.4], // s he stays up high, throwing
  perchChance: 0.4, // chance he stops to throw at the end of a leg (always on a tall stack)
  throwEvery: [1.5, 1.2, 0.95],
  throwHit: 0.26,
  windedEvery: [36, 30, 25], // s between breathers, by phase
  windedT: [5, 4.5, 4], // s he stands still
  vuln: 0.5, // extra damage he takes while winded
  cornerR: 2.4, cornerT: 1.3, shoveHit: 0.3, // a hero hugging him this long: a shove and a leap away
  addsEvery: [0, 30, 24], adds: [0, 5, 7], // his crew (phase 2+)
};
const AMBER = '#ffb020', RED = '#ff3a24', FIRE = '#ff6a1a';
const G = 26;

/** Spots he can stand (every 6 m): on the street, down a pit, or up on a raised floor with room. */
export function chaseNodes(world) {
  const out = [], L = world.half - 8;
  for (let x = -L; x <= L; x += 6) {
    for (let z = -L; z <= L; z += 6) {
      if (world.ceilAt(x, z, 0) < Infinity) continue; // not under a deck
      const y = world.standY(x, z);
      if (y > 0 ? world.freeTopAt(x, z, 1.6) : world.freeAt(x, z, 1.6)) out.push({ x, z, y });
    }
  }
  return out;
}

export class ChaseBrain {
  constructor(run, m, raid) {
    this.run = run;
    this.m = m;
    this.raid = raid;
    this.nodes = raid.nodes ?? chaseNodes(run.world);
    this.mode = 'roar';
    this.t = 1.8;
    this.phase = 1;
    this.pose = -0.5;
    this.dash = null;
    this.air = false; // mid-leap (mobs.js: no wall push)
    this.goal = null;
    this.recent = [];
    this.leap = null;
    this.vy = 0;
    this.leapCd = 2;
    this.trapT = 1;
    this.panicCd = 0;
    this.sprintT = 0;
    this.windT = CHASE.windedEvery[0];
    this.addsT = 0;
    this.cornerT = 0;
    this.throwT = 0;
    this.progT = 1;
    this.progD = Infinity;
    this.traps = [];
    this.stats = { leaps: 0, traps: 0, snaps: 0, perches: 0, winded: 0, shoves: 0, panics: 0 };
  }

  get busy() { return true; } // never walks or swings on its own (drive moves him)
  get P() { return this.phase - 1; }

  /** The nearest living hero: {p, d (horizontal), dy}. */
  nearest() {
    const m = this.m;
    let best = null, bd = Infinity;
    for (const s of this.raid.heroes()) {
      const d = Math.hypot(s.player.x - m.x, s.player.z - m.z);
      if (d < bd) { bd = d; best = s.player; }
    }
    return best ? { p: best, d: bd, dy: best.y - m.y } : null;
  }

  update(dt) {
    const m = this.m;
    this.pose *= Math.exp(-5 * dt);
    const want = 1 + CHASE.phases.filter((f) => m.hp / m.maxHp < f).length;
    if (want > this.phase && !this.air) return this.enterPhase(want);
    this.leapCd -= dt;
    this.panicCd -= dt;
    this.sprintT -= dt;
    this.checkTraps();
    if (this.mode === 'roar' || this.mode === 'winded' || this.mode === 'shove') {
      this.t -= dt;
      if (this.mode === 'winded' && Math.random() < dt * 3) this.run.fx.burstAt(m.x, m.y + m.height * 0.8, m.z, '#e8e8e8', 2, 1.5, 0.6, 0.8, -2);
      if (this.t <= 0) this.flee(this.mode === 'shove');
      return;
    }
    if (this.mode === 'crouch' || this.mode === 'leap') return;
    if ((this.windT -= dt) <= 0) return this.winded();
    if (this.phase >= 2 && (this.addsT -= dt) <= 0) {
      this.addsT = CHASE.addsEvery[this.P];
      this.callCrew();
    }
    const near = this.nearest();
    if (near) {
      // pinned: a hero right on him for a while gets shoved off, and he leaps away
      if (near.d < m.radius + CHASE.cornerR && Math.abs(near.dy) < 1.5) {
        if ((this.cornerT += dt) > CHASE.cornerT) return this.shove();
      } else this.cornerT = Math.max(0, this.cornerT - dt * 0.5);
      // a hero closing in: he panics (a sprint, and a trap where he stood)
      if (near.d < CHASE.panicR && this.panicCd <= 0) {
        this.panicCd = CHASE.panicCd[this.P];
        this.sprintT = CHASE.sprintT;
        this.stats.panics++;
        this.dropTrap();
        if (this.mode === 'perch') return this.flee();
      }
    }
    if (this.mode === 'perch') {
      if (near) m.facing = Math.atan2(near.p.x - m.x, near.p.z - m.z);
      if ((this.throwT -= dt) <= 0) {
        this.throwT = CHASE.throwEvery[this.P];
        this.firebomb();
      }
      if ((this.t -= dt) <= 0 || (this.waiting && near && near.d < CHASE.waitTo)) { this.waiting = false; this.flee(); }
      return;
    }
    if (this.mode === 'run' && (this.trapT -= dt) <= 0) {
      this.trapT = CHASE.trapEvery[this.P] * rand(0.8, 1.2);
      this.dropTrap();
    }
  }

  /** Moves him (mobs.js calls this instead of its own movement). */
  drive(dt) {
    const m = this.m;
    if (this.mode === 'crouch') {
      if ((this.t -= dt) <= 0) this.launch();
      return this.settle(dt);
    }
    if (this.mode === 'leap') {
      const L = this.leap;
      L.t = Math.min(1, L.t + dt / L.dur);
      const k = L.t;
      m.x = L.x0 + (L.x1 - L.x0) * k;
      m.z = L.z0 + (L.z1 - L.z0) * k;
      m.y = L.y0 + (L.y1 - L.y0) * k + L.bump * 4 * k * (1 - k);
      if (k >= 1) this.land();
      return;
    }
    if (this.mode !== 'run' || !this.goal) return this.settle(dt);
    const g = this.goal, dx = g.x - m.x, dz = g.z - m.z, d = Math.hypot(dx, dz);
    if (d < 1.2) return this.arrive();
    // slows and roots work on him, at half strength
    let k = 1;
    if (m.slowT > 0) k *= 1 - (m.slow ?? 0) * 0.5;
    if (m.zoneSlow) k *= 1 - m.zoneSlow * 0.5;
    if (m.rootT > 0) k *= 0.5;
    const sp = CHASE.speed[this.P] * (this.run.diff.speed ?? 1) * (this.sprintT > 0 ? CHASE.sprint : 1) * k;
    const st = Math.min(d, sp * dt);
    m.x += (dx / d) * st;
    m.z += (dz / d) * st;
    m.facing = Math.atan2(dx, dz);
    this.settle(dt);
    // no headway (a wall, a crowd of thugs, a hero in the way): leap for it
    if ((this.progT -= dt) <= 0) {
      this.progT = 1;
      if (d > this.progD - 0.6) {
        if (this.leapCd <= 0.5 * CHASE.leapCd[this.P]) this.crouch(g);
        else this.flee();
      }
      this.progD = d;
    }
  }

  /** Walk the floor: step up what a walker can, fall off what's under him. */
  settle(dt) {
    const m = this.m, g = this.run.world.groundAt(m.x, m.z, m.y);
    if (m.y > g + 0.05) {
      this.vy -= G * dt;
      m.y += this.vy * dt;
      if (m.y <= g) { m.y = g; this.vy = 0; }
    } else { m.y = g; this.vy = 0; }
    m.gy = m.y;
    m.grounded = true;
  }

  /** Can he walk straight from a to b (no ledge or wall higher than a step; drops are fine)? */
  walkable(a, b) {
    const w = this.run.world, dx = b.x - a.x, dz = b.z - a.z, n = Math.ceil(Math.hypot(dx, dz) / 0.8);
    let y = a.y;
    for (let i = 1; i <= n; i++) {
      const x = a.x + (dx * i) / n, z = a.z + (dz * i) / n;
      if (w.solidAt(x, z, 0.9, y + STEP)) return false;
      y = w.groundAt(x, z, y);
    }
    return Math.abs(y - b.y) < 0.5;
  }

  /**
   * Next leg: a spot CHASE.leg away, away from the heroes (with some randomness, never the last
   * few he used). He runs it if he can; if not (it's up a ledge, over a pit, behind a stack) and his
   * leap is ready, he leaps it, and he likes those: that's what makes you go round.
   */
  flee(forceLeap = false) {
    const m = this.m, hs = this.raid.heroes().map((s) => s.player);
    const here = { x: m.x, z: m.z, y: m.y };
    let cx = m.x, cz = m.z;
    if (hs.length) { cx = hs.reduce((a, p) => a + p.x, 0) / hs.length; cz = hs.reduce((a, p) => a + p.z, 0) / hs.length; }
    const ax = m.x - cx, az = m.z - cz, al = Math.hypot(ax, az) || 1;
    const [l0, l1] = forceLeap ? [16, 32] : CHASE.leg;
    const cand = [];
    for (const n of this.nodes) {
      const d = Math.hypot(n.x - m.x, n.z - m.z);
      if (d < l0 || d > l1 || this.recent.includes(n)) continue;
      let dh = 99;
      for (const p of hs) dh = Math.min(dh, Math.hypot(p.x - n.x, p.z - n.z));
      // he kites: a spot about CHASE.keep from the nearest hero (never right by one), away from them, a bit random
      let s = 20 - Math.abs(Math.min(dh, 40) - CHASE.keep) * 1.2 + rand(0, 8) + (((n.x - m.x) * ax + (n.z - m.z) * az) / (d * al)) * 5;
      if (dh < 8) s -= 30;
      cand.push({ n, s, d });
    }
    cand.sort((a, b) => b.s - a.s);
    let pickN = null, how = 'run', best = -Infinity;
    for (const c of cand.slice(0, 10)) {
      const walk = !forceLeap && this.walkable(here, c.n);
      if (!walk && this.leapCd > 0 && !forceLeap) continue;
      const s = c.s + (walk ? 0 : c.n.y > m.y + 1 ? 9 : 5);
      if (s > best) { best = s; pickN = c.n; how = walk ? 'run' : 'leap'; }
    }
    if (!pickN) {
      // boxed in: anywhere in reach, by leap
      pickN = pick(this.nodes.filter((n) => Math.hypot(n.x - m.x, n.z - m.z) < 30)) ?? pick(this.nodes);
      how = 'leap';
    }
    this.recent.push(pickN);
    if (this.recent.length > 6) this.recent.shift();
    if (how === 'leap') return this.crouch(pickN);
    this.goal = pickN;
    this.mode = 'run';
    this.progT = 1;
    this.progD = Infinity;
  }

  arrive() {
    const g = this.goal;
    this.goal = null;
    const tall = g.y > 4.5;
    const near = this.nearest();
    if (near && near.d > CHASE.wait) {
      // they've lost him: he waits (and throws) till someone gets close
      this.mode = 'perch';
      this.t = CHASE.waitMax;
      this.waiting = true;
      this.throwT = 0.8;
      this.stats.waits = (this.stats.waits ?? 0) + 1;
      return;
    }
    if (tall || (Math.random() < CHASE.perchChance && near && near.d < 28)) {
      this.mode = 'perch';
      this.t = CHASE.perch[this.P] * (tall ? 1.25 : 1);
      this.throwT = 0.5;
      this.stats.perches++;
      this.pose = -0.3;
      return;
    }
    this.flee();
  }

  /** A crouch (readable), then the leap. The landing spot is telegraphed. */
  crouch(n) {
    const m = this.m;
    this.mode = 'crouch';
    this.t = CHASE.leapAt;
    this.goal = n;
    this.pose = -0.6;
    m.facing = Math.atan2(n.x - m.x, n.z - m.z);
  }

  launch() {
    const m = this.m, n = this.goal, w = this.run.world;
    const x0 = m.x, z0 = m.z, y0 = m.y, d = Math.hypot(n.x - x0, n.z - z0);
    // high enough to clear everything on the way (stacks, deck rails), 2 m at least
    let bump = 2;
    for (let i = 1; i < 12; i++) {
      const k = i / 12, top = w.topAt(x0 + (n.x - x0) * k, z0 + (n.z - z0) * k);
      if (top > 40) continue; // (the wall)
      const base = y0 + (n.y - y0) * k;
      bump = Math.max(bump, (top + 1.2 - base) / (4 * k * (1 - k)));
    }
    const dur = 0.55 + d / 22 + Math.min(0.5, bump * 0.04);
    this.leap = { x0, z0, y0, x1: n.x, z1: n.z, y1: n.y, bump: Math.min(bump, 14), t: 0, dur };
    this.mode = 'leap';
    this.air = true;
    this.leapCd = CHASE.leapCd[this.P];
    this.stats.leaps++;
    this.pose = 0.5;
    const r = this.run;
    const tele = r.telegraphs.add('circle', { x: n.x, z: n.z, y: n.y, r: m.radius + 1.4, color: AMBER }, dur, (tt) => {
      this.raid.hurtIn((p) => Math.abs(p.y - n.y) < 1.5 && Telegraphs.contains(tt, p.x, p.z, p.radius * 0.5), CHASE.leapHit, m);
      r.fx.burstAt(n.x, n.y + 0.2, n.z, '#d8d2c8', 16, 5, 0.4, 0.9);
      r.shake(0.15);
    });
    if (tele) tele.owner = m;
    r.fx.burstAt(x0, y0 + 0.2, z0, '#d8d2c8', 10, 4, 0.35, 0.8);
    sfx('frenzy', 0.2);
  }

  land() {
    const m = this.m, L = this.leap;
    m.x = L.x1; m.z = L.z1; m.y = m.gy = L.y1;
    this.leap = null;
    this.air = false;
    this.vy = 0;
    this.pose = -0.4;
    this.arrive();
  }

  /** Breather: he stops dead for a few seconds and takes extra damage (run.hit reads m.vuln). */
  winded() {
    const m = this.m, r = this.run;
    this.mode = 'winded';
    this.t = CHASE.windedT[this.P];
    this.windT = CHASE.windedEvery[this.P];
    this.goal = null;
    m.vuln = CHASE.vuln;
    m.vulnUntil = r.time + this.t;
    this.pose = 0.5;
    this.stats.winded++;
    r.ui.banner('WINDED!', `${m.def.name} stops for breath: +${Math.round(CHASE.vuln * 100)}% damage. Get him!`, false);
    sfx('warn', 0.3);
  }

  /** Pinned: a shockwave round him, then he leaps clear. */
  shove() {
    const m = this.m, r = this.run;
    this.mode = 'shove';
    this.t = 0.85;
    this.cornerT = 0;
    this.goal = null;
    this.stats.shoves++;
    this.pose = -0.6;
    const t = r.telegraphs.add('circle', { x: m.x, z: m.z, y: m.y, r: m.radius + 5, look: 'haze', color: RED }, 0.75, (tt) => {
      this.raid.hurtIn((p) => Math.abs(p.y - m.y) < 2 && Telegraphs.contains(tt, p.x, p.z, p.radius * 0.5), CHASE.shoveHit, m);
      r.fx.burstAt(m.x, m.y + 0.3, m.z, '#d8d2c8', 20, 7, 0.4, 1);
      r.shake(0.3);
      sfx('boom', 0.2);
    });
    if (t) t.owner = m;
    this.leapCd = 0;
  }

  /** A trap where he stands (phase 3: three across his trail). */
  dropTrap() {
    const m = this.m;
    const offs = this.phase >= 3 ? [-2.6, 0, 2.6] : [0];
    const a = m.facing + Math.PI / 2;
    for (const o of offs) {
      const x = m.x + Math.sin(a) * o, z = m.z + Math.cos(a) * o;
      const y = this.run.world.groundAt(x, z, m.y + 0.3);
      if (Math.abs(y - m.y) > 0.5) continue; // off the edge of his floor
      this.trap(x, z, y);
    }
  }

  trap(x, z, y) {
    const r = this.run, T = r.telegraphs;
    while (this.traps.length >= CHASE.trapMax) {
      const old = this.traps.shift(), i = T.list.indexOf(old);
      if (i >= 0) T.remove(i);
    }
    const t = T.add('circle', { x, z, y, r: CHASE.trapR[this.P], color: AMBER }, CHASE.trapLife, (tt) => this.blow(tt));
    if (!t) return;
    t.owner = this.m;
    t.trap = true;
    this.traps.push(t);
    this.stats.traps++;
  }

  /** A trap goes off (its fuse ran out, or it snapped): everyone on it is hit. */
  blow(tt) {
    const r = this.run;
    this.raid.hurtIn((p) => Math.abs(p.y - tt.y) < 1.5 && Telegraphs.contains(tt, p.x, p.z, p.radius * 0.5), CHASE.trapHit, this.m);
    r.fx.burstAt(tt.x, tt.y + 0.3, tt.z, AMBER, 14, 5, 0.4, 1);
    r.fx.burstAt(tt.x, tt.y + 0.3, tt.z, '#444', 6, 2.5, 0.7, 1.4, 2);
    sfx('boom', 0.15);
  }

  /** Armed traps snap when a hero steps on them: the amber circle turns into a short red one. */
  checkTraps() {
    const T = this.run.telegraphs, hs = this.raid.heroes();
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const t = this.traps[i], at = T.list.indexOf(t);
      if (at < 0) { this.traps.splice(i, 1); continue; }
      if (t.t < CHASE.trapArm) continue;
      if (!hs.some((s) => Math.abs(s.player.y - t.y) < 1.5 && Telegraphs.contains(t, s.player.x, s.player.z, s.player.radius * 0.3))) continue;
      this.traps.splice(i, 1);
      T.remove(at);
      this.stats.snaps++;
      const snap = T.add('circle', { x: t.x, z: t.z, y: t.y, r: t.r, color: RED }, CHASE.trapFuse, (tt) => this.blow(tt));
      if (snap) snap.owner = this.m;
      sfx('click', 0.05);
    }
  }

  /** Up high: a firebomb at a hero (phase 3: at every hero). */
  firebomb() {
    const r = this.run, m = this.m;
    const live = this.raid.heroes();
    if (!live.length) return;
    const targets = this.phase >= 3 ? live : [pick(live)];
    for (const s of targets) {
      const p = s.player;
      const t = r.telegraphs.add('circle', { x: p.x, z: p.z, r: 3.2, look: 'haze', color: FIRE }, 1.35, (tt) => {
        this.raid.hurtIn((q) => Math.abs(q.y - (tt.y ?? 0)) < 1.6 && Telegraphs.contains(tt, q.x, q.z, q.radius * 0.5), CHASE.throwHit, m);
        r.fx.burstAt(tt.x, (tt.y ?? 0) + 0.3, tt.z, FIRE, 18, 5, 0.5, 1.1);
      });
      if (t) t.owner = m;
    }
    this.pose = 0.5;
    sfx('warn', 0.3);
  }

  /** Phase 2+: he phones his crew. They turn up round the heroes. */
  callCrew() {
    const r = this.run, live = this.raid.heroes();
    if (!live.length) return;
    const n = CHASE.adds[this.P];
    for (let i = 0; i < n; i++) {
      const p = live[i % live.length].player;
      const [x, z] = r.spawnPoint(rand(0, Math.PI * 2), p, true);
      const mm = r.mobs.spawn(i % 3 === 2 ? 'repo_man' : 'junk_dog', x, z, i === 0);
      r.fx.burstAt(x, (mm?.y ?? 0) + 0.5, z, '#ffd23f', 6, 3);
    }
    r.toast(`📞 ${this.m.def.name} called his crew!`);
  }

  enterPhase(n) {
    const r = this.run, m = this.m;
    this.phase = n;
    this.raid.phase = n;
    this.addsT = 5;
    this.windT = Math.min(this.windT, CHASE.windedEvery[this.P]);
    r.ui.banner(`PHASE ${n}`, n === 2 ? `${m.def.name} is on the phone: here comes his crew` : `${m.def.name} is desperate: faster, more traps`, true);
    r.shake(0.4);
    sfx('warn');
    // off he goes: the highest spot in reach
    this.mode = 'run';
    const high = this.nodes.filter((o) => Math.hypot(o.x - m.x, o.z - m.z) < 30 && Math.hypot(o.x - m.x, o.z - m.z) > 8).sort((a, b) => b.y - a.y)[0];
    if (high) this.crouch(high); else this.flee(true);
  }
}
