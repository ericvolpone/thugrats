import { rand, TAU, pick } from '../util.js';
import { sfx } from '../audio.js';
import { Telegraphs } from './telegraphs.js';
import { Save } from '../save.js';
import { BOSSES } from '../data/mobs.js';
import { ChaseBrain, CHASE, chaseNodes } from './chaseBrain.js';

/**
 * Raids (a challenge mode, entered from the hideout's Play tab). A raid map (data/maps.js
 * RAID_MAPS) runs as a normal Run with `run.raid` set:
 *   farm    RAID.farm seconds of normal waves (XP, gold, chests); no Crime Titans, no Contraband
 *   awaken  the yard clears and the raid boss turns up
 *   boss    one big boss, three phases as its HP drops. Which one is the map's raidBoss (RAID_BOSSES):
 *           warden  (The Yard) RaidBrain: telegraphed AOEs to dodge, and the Lockdown (the whole
 *                   yard goes red except a couple of blue safe zones)
 *           snitch  (The Scrapyard) ChaseBrain (chaseBrain.js): he runs, leaps up ledges and over
 *                   pits, and drops traps behind him; you chase
 *   won     the boss is down: the run ends as a clear a few seconds later
 * Everything is decided on the host; online guests see the boss as a mob, its attacks as
 * telegraphs (snapshot tele table, with their look) and this state through runSlow `rd`.
 *
 * Rewards: a raid pays what any run pays (hero XP, Rep). A clear also pays raid loot
 * (Raid.onEnd): 1 Marker (account-wide raid currency, MARKER) and a roll (RAID.gearChance by
 * difficulty) for a gear piece the hero doesn't own yet, from any of the hero's sets.
 */
export const RAID = {
  farm: 300, // s before the boss wakes
  awaken: 4.5, // s of entrance
  hpPerSeat: 1.2, // raid boss HP × (1 + this per extra hero)
  // the Warden (RaidBrain)
  phases: [0.7, 0.4], // HP fractions where phase 2 and 3 start
  gap: [2.3, 1.8, 1.4], // s between attacks, by phase
  lockEvery: [48, 42, 34], // s between Lockdowns, by phase
  lockDelay: 6.5, // s from the warning to the hit
  lockHit: 0.92, // Lockdown: share of max HP outside a safe zone
  // the director (Run.updateDirector reads Raid.director()): busier than a map, wilder each difficulty
  chaos: [1, 1.15, 1.4, 1.75, 2.4], // × spawn rate and thugs kept up, by difficulty (both phases)
  cap: [340, 340, 340, 360, 380], // most thugs alive at once, by difficulty (a map's is 340; mobs.js draws 420 a model)
  elite: 1.8, // × elite chance; plus a flat +1% so elites show up from the start
  eliteEvery: [36, 24], // s between elite squads (farm, fight), × the difficulty's boss timer
  squad: [2, 2, 3, 3, 4], // elites per squad, by difficulty (+1 in phase 3)
  firstBoss: 70, // s to the first timed boss in the farm (a map's: 150), × the difficulty's boss timer
  bossEvery: 80, // s between timed bosses in the farm (a map's: 150), × the difficulty's boss timer
  waveEvery: [60, 40], // s between encircling waves (farm, fight)
  fightSpawn: [0.7, 0.3, 1 / 150, 2.2], // boss-fight spawn ×: start, + per phase after 1, + per second of fight, max
  // loot for a clear (Raid.onEnd)
  gearChance: [0.2, 0.4, 0.6, 0.8, 1], // chance of a gear piece the hero doesn't own yet, by difficulty
  markers: 1, // Markers per clear (once per save profile: couch co-op shares one)
};
/**
 * The raid bosses (a raid map's raidBoss). HP: hp × difficulty thug HP × hpDiff[difficulty] ×
 * (1 + RAID.hpPerSeat per extra hero). Lines: what the HUD and banners say.
 */
export const RAID_BOSSES = {
  warden: {
    boss: 'warden', kind: 'arena', phases: RAID.phases,
    hp: 100000, hpDiff: [1, 1.4, 1.9, 3, 7], // 100k / 329k / 874k / 2.55M / 10.15M solo
    stir: 'Something stirs in the drain…', soon: 'The Warden wakes up in', wake: ['THE WARDEN WAKES UP', 'RAID BOSS · Clear the middle!'], intro: 'RAID BOSS — dodge everything',
    farm: 'The Warden wakes in', fight: 'Dodge the red. <b style="color:#5ab8ff">LOCKDOWN</b>: stand in a <b style="color:#5ab8ff">blue zone</b> or get flattened.',
    card: 'big telegraphed attacks, three phases, and the Lockdown (stand in a blue zone). The thugs never stop coming.',
    lose: 'Learn the dance and come back.',
  },
  snitch: {
    boss: 'snitch', kind: 'chase', phases: CHASE.phases,
    hp: 60000, hpDiff: [1, 1.4, 1.9, 3, 7], // 60k / 197k / 524k / 1.53M / 6.09M solo: less than the Warden, he's harder to pin down
    stir: 'Somebody\'s been talking to the cops…', soon: 'The Snitch makes a run for it in', wake: ['THE SNITCH IS LOOSE', 'RAID BOSS · Run him down!'], intro: 'RAID BOSS — don\'t let him get away',
    farm: 'The Snitch runs in', fight: 'Chase him down. He leaps where you can\'t: <b>take the ramps</b>. Mind the <b style="color:#ffb020">amber traps</b>; hit him hard when he\'s <b>winded</b>.',
    card: 'he runs: leaps up ledges and over pits where you can\'t follow, drops traps behind him, throws firebombs from up high. Take the ramps and run him down.',
    lose: 'He got away with it. Cut him off next time.',
  },
};
/** A raid boss's solo HP on difficulty `di` (thug HP × `diffHp`). */
export const raidBossHp = (cfg, di, diffHp) => cfg.hp * diffHp * (cfg.hpDiff[di] ?? 1);
/** The raid currency: an IOU from the family. One per raid cleared, account-wide (Save.markers). */
export const MARKER = { icon: '🧾', one: 'Marker', many: 'Markers' };
export const markers = (n) => `${MARKER.icon} ${n} ${Math.abs(n) === 1 ? MARKER.one : MARKER.many}`;
const STATES = ['farm', 'awaken', 'boss', 'won'];
const RED = '#ff3a24', BLUE = '#3aa8ff', AMBER = '#ff9a1f';

export class Raid {
  constructor(run) {
    this.run = run;
    this.cfg = RAID_BOSSES[run.map.raidBoss ?? 'warden'] ?? RAID_BOSSES.warden;
    this.R = run.map.yard ?? 40;
    this.nodes = this.cfg.kind === 'chase' ? chaseNodes(run.world) : null; // where the Snitch can stand
    this.state = 'farm';
    this.phase = 0; // boss phase 1..3 (0 before the boss)
    this.boss = null;
    this.t = 0;
    this.fightT = 0; // s since the boss came out
    this.warned = new Set();
    // the farm's timed bosses come sooner and more often than on a map
    const db = run.diff.boss ?? 1, di = run.diffIndex;
    run.cfg.bossEvery = RAID.bossEvery;
    run.nextBoss = RAID.firstBoss * db;
    run.mobs.cap = RAID.cap[di] ?? 340;
    this.chaos = RAID.chaos[di] ?? 1;
    this.eliteT = RAID.eliteEvery[0] * db * 0.6;
  }

  get farmLeft() { return Math.max(0, RAID.farm - this.run.time); }
  /** Living, present heroes. */
  heroes() { return this.run.seats.filter((s) => !s.gone && !s.player.dead); }
  netState() { return [STATES.indexOf(this.state), this.phase]; }
  fromNet(d) { this.state = STATES[d[0]] ?? 'farm'; this.phase = d[1] ?? 0; }
  /**
   * What the director does this frame (Run.updateDirector): spawn × (0 = none: the boss waking,
   * or down), elite chance ×, s between encircling waves, and whether timed bosses come. Farm:
   * the difficulty's chaos. Fight: it keeps coming and speeds up with every phase and second.
   */
  director() {
    const st = this.state;
    if (st !== 'farm' && st !== 'boss') return { spawn: 0 };
    const [f0, fPh, fSec, fMax] = RAID.fightSpawn;
    const fight = st === 'boss' ? Math.min(fMax, f0 + fPh * (this.phase - 1) + fSec * this.fightT) : 1;
    return { spawn: this.chaos * fight, elite: RAID.elite, eliteAdd: 0.01, waveEvery: RAID.waveEvery[st === 'farm' ? 0 : 1], bosses: st === 'farm' };
  }

  /** Every so often a squad of elites comes in from the yard's edge (farm and fight). */
  eliteSquad() {
    const r = this.run, R = this.R;
    const n = (RAID.squad[r.diffIndex] ?? 2) + (this.phase >= 3 ? 1 : 0);
    if (r.mobs.alive + n > r.mobs.cap + 20) return;
    const roster = r.map.roster.filter((m) => m.from <= r.time / 60);
    const p = r.focusSeat().player, a0 = Math.atan2(p.x, p.z) + rand(-1, 1);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i - (n - 1) / 2) * 0.35, x = Math.sin(a) * (R - 4), z = Math.cos(a) * (R - 4);
      const [fx, fz] = r.world.freeSpot(x, z, 1);
      r.mobs.spawn(pick(roster.slice(-3)).mob, fx, fz, true);
      r.fx.burst(fx, 0.5, fz, '#ff3a24', 6, 3);
    }
  }

  /** Dev: skip to `left` seconds before the boss wakes (thugrats.raid.skip()). */
  skip(left = 5) {
    const r = this.run;
    if (this.state !== 'farm') return this.state;
    const dt = Math.max(0, RAID.farm - left - r.time);
    r.time += dt;
    r.nextWave += dt; r.nextBoss += dt;
    return this.state;
  }

  update(dt) {
    const r = this.run;
    if (this.state === 'farm') {
      const left = RAID.farm - r.time;
      for (const s of [60, 30, 10]) {
        if (left > s || this.warned.has(s)) continue;
        this.warned.add(s);
        if (s === 10) r.ui.banner(this.cfg.stir, 'Get ready', false);
        else r.toast(`🚨 ${this.cfg.soon} ${s}s. Grab what you can!`);
      }
      if (left <= 0) this.awaken();
    } else if (this.state === 'boss') this.fightT += dt;
    if (this.state === 'farm' || this.state === 'boss') {
      if ((this.eliteT -= dt) <= 0) {
        this.eliteT = RAID.eliteEvery[this.state === 'farm' ? 0 : 1] * (r.diff.boss ?? 1) * rand(0.85, 1.15);
        this.eliteSquad();
      }
    }
    if (this.state === 'awaken') {
      this.t -= dt;
      if (this.cfg.kind === 'chase') { if (Math.random() < dt * 8) r.fx.burstAt(this.at.x, this.at.y + 0.3, this.at.z, AMBER, 3, 3, 0.4); } else if (Math.random() < dt * 6) r.fx.ring(0, 0, rand(3, 9), AMBER, 0.5);
      if (this.t <= 0) this.spawnBoss();
    }
  }

  /** Farm's over: the yard clears, the drain glows, a shockwave warning around it. */
  awaken() {
    const r = this.run;
    this.state = 'awaken';
    this.t = RAID.awaken;
    r.bossWarn = null; // no timed boss in the middle of the raid
    r.ui.banner(...this.cfg.wake, true);
    sfx('titan');
    r.shake(0.6);
    // the yard goes quiet: every thug drops where it stands (and leaves its loot)
    for (const m of [...r.mobs.list]) if (!m.dead) r.kill(m, null);
    if (this.cfg.kind === 'chase') {
      // the Snitch pops out of a wreck a little way off (a raised spot if there's one), marked
      const p = r.focusSeat().player;
      const far = this.nodes.filter((n) => { const d = Math.hypot(n.x - p.x, n.z - p.z); return d > 16 && d < 28; });
      this.at = pick(far.filter((n) => n.y > 0).length ? far.filter((n) => n.y > 0) : far.length ? far : this.nodes);
      const t = r.telegraphs.add('circle', { x: this.at.x, z: this.at.z, y: this.at.y, r: 4, look: 'haze', color: AMBER }, RAID.awaken, () => r.fx.burstAt(this.at.x, this.at.y + 0.5, this.at.z, '#3a3834', 40, 7, 0.8));
      if (t) t.owner = this;
      return;
    }
    const t = r.telegraphs.add('circle', { x: 0, z: 0, r: 11, look: 'haze', color: RED }, RAID.awaken, (tt) => {
      this.hurtIn((p) => Telegraphs.contains(tt, p.x, p.z, p.radius * 0.6), 0.35);
      r.fx.explosion(0, 0, 9, AMBER);
      r.fx.ring(0, 0, 14, RED, 0.6);
    });
    if (t) t.owner = this;
  }

  spawnBoss() {
    const r = this.run;
    const chase = this.cfg.kind === 'chase', at = chase ? this.at : { x: 0, z: 0, y: 0 };
    const m = r.mobs.spawnBoss(this.cfg.boss, at.x, at.z);
    m.hp = m.maxHp = this.bossMaxHp();
    m.dmg = m.def.dmg * r.diff.dmg;
    m.raidBoss = true;
    m.spawnT = 0;
    m.facing = Math.atan2(r.player.x - at.x, r.player.z - at.z);
    if (chase) m.y = m.gy = at.y;
    m.brain = chase ? new ChaseBrain(r, m, this) : new RaidBrain(r, m, this);
    this.boss = m;
    this.state = 'boss';
    this.phase = 1;
    this.fightT = 0;
    this.eliteT = RAID.eliteEvery[1] * (r.diff.boss ?? 1) * 0.75;
    r.nextWave = r.time + RAID.waveEvery[1] * 0.5; // the first wave of the fight comes early
    r.ui.banner(m.def.name, this.cfg.intro, true);
    r.shake(0.9);
    sfx('titan');
    if (chase) { r.fx.burstAt(at.x, at.y + 1, at.z, '#3a3834', 60, 9, 0.9); return; }
    r.fx.ring(0, 0, 6, AMBER, 0.5);
    r.fx.ring(0, 0, 16, RED, 0.8);
    r.fx.burst(0, 1, 0, '#3a3834', 60, 9, 0.9);
  }

  /** The boss's HP: its hp × difficulty thug HP × hpDiff × (1 + hpPerSeat per extra hero). */
  bossMaxHp() {
    const r = this.run, n = Math.max(1, r.seats.filter((s) => !s.gone).length);
    return Math.round(raidBossHp(this.cfg, r.diffIndex, r.diff.hp) * (1 + RAID.hpPerSeat * (n - 1)));
  }
  get bossName() { return BOSSES[this.cfg.boss]?.name ?? 'The raid boss'; }

  /** Run.kill: the raid boss is down. */
  bossDown(m) {
    const r = this.run;
    if (this.state === 'won') return;
    this.state = 'won';
    r.bossKills++;
    r.clearedAt = r.time; // a raid win counts as a clear for the run's rewards (Run.end)
    r.telegraphs.clearFor(m);
    for (const o of [...r.mobs.list]) if (!o.dead && o !== m) r.kill(o, null);
    for (let i = 0; i < 30; i++) r.pickups.coin(m.x + rand(-4, 4), m.z + rand(-4, 4), 5, m.y);
    r.ui.banner('RAID CLEARED', `${m.def.name} is down!`, true);
    r.shake(0.8);
    sfx('victory');
    r.later(5, () => r.end('raid'));
  }

  /**
   * Run.end / endCoop, after the run's own rewards: raid loot for a clear. Every hero rolls for
   * a gear piece it doesn't own (added to its result's gear, so the end screen and an online
   * guest's profile get it) and every save profile gets RAID.markers Markers.
   */
  onEnd(result) {
    const r = this.run, won = this.state === 'won';
    const chance = RAID.gearChance[r.diffIndex] ?? 1;
    result.raid = { won, phase: this.phase, bossHp: this.boss ? Math.max(0, this.boss.hp / this.boss.maxHp) : 1, chance, markers: 0 };
    if (!won) return;
    const paid = new Set();
    r.seats.forEach((seat, i) => r.asSeat(seat, () => r.seatSave(seat, () => {
      const out = result.seats?.[i] ?? result;
      const roll = this.rollGear(chance);
      if (roll.piece) out.gear.push({ piece: roll.piece, set: roll.piece.set });
      const profile = seat.profile ?? 'real';
      out.markers = paid.has(profile) ? 0 : RAID.markers;
      if (out.markers) { paid.add(profile); Save.addMarkers(out.markers); }
      out.raidGear = { chance, piece: roll.piece, missing: roll.missing };
    })));
    result.raid.markers = result.seats?.[0]?.markers ?? result.markers;
    result.raid.gear = (result.seats?.[0] ?? result).raidGear;
  }

  /** The clear's gear roll for the active seat's hero: any piece of any of its sets it doesn't own. */
  rollGear(chance) {
    const r = this.run, id = r.hero.id;
    const missing = (r.hero.sets ?? []).flatMap((s) => s.pieceList).filter((p) => Save.gearTier(id, p.id) < 0);
    if (!missing.length || Math.random() >= chance) return { piece: null, missing: missing.length };
    const piece = pick(missing);
    Save.unlockGear(id, piece.id);
    return { piece, missing: missing.length - 1 };
  }

  /** Hurt every living hero for whom inside(player) holds by `pct` of their max HP (× difficulty). */
  hurtIn(inside, pct, src = this.boss) {
    const r = this.run, k = 1 + 0.08 * r.diffIndex;
    for (const s of r.seats) {
      const p = s.player;
      if (s.gone || p.dead || !inside(p)) continue;
      r.hurtPlayer(s.stats.maxHp * pct * k, src, s);
    }
  }
}

/**
 * The raid boss's AI (mobs.js calls update / reads busy, dash, pose like a BossBrain). It plods
 * after the nearest hero and works through a rotation of telegraphed attacks; Lockdowns and
 * adds come on their own timers. Damage is a share of each hero's max HP.
 */
const ROTATION = [
  ['slam', 'cone', 'rings', 'slam', 'puddle'],
  ['fan', 'rings', 'puddle', 'cone', 'slam', 'fan'],
  ['fan5', 'rings', 'puddle', 'cone2', 'fan', 'rings', 'puddle'],
];

export class RaidBrain {
  constructor(run, m, raid) {
    this.run = run;
    this.m = m;
    this.raid = raid;
    this.busyT = 2.4; // the entrance roar
    this.dash = null;
    this.pose = -0.5;
    this.phase = 1;
    this.gap = 1.5;
    this.step = 0;
    this.lockT = 16; // the first Lockdown comes early, so it gets learned while the boss is fresh
    this.addsT = 30;
  }

  get busy() { return this.busyT > 0; }

  update(dt) {
    const m = this.m, raid = this.raid;
    this.pose *= Math.exp(-5 * dt);
    this.chase(dt);
    const frac = m.hp / m.maxHp;
    const want = 1 + RAID.phases.filter((f) => frac < f).length;
    if (want > this.phase) return this.enterPhase(want);
    if (this.busyT > 0) { this.busyT -= dt; return; }
    this.lockT -= dt;
    if (this.lockT <= 0) {
      this.lockT = RAID.lockEvery[this.phase - 1];
      return this.lockdown();
    }
    if (this.phase >= 2 && (this.addsT -= dt) <= 0) {
      this.addsT = this.phase === 3 ? 26 : 32;
      this.adds();
    }
    this.gap -= dt;
    if (this.gap > 0 || !raid.heroes().length) return;
    const rot = ROTATION[this.phase - 1];
    this.cast(rot[this.step++ % rot.length]);
    this.gap = RAID.gap[this.phase - 1];
  }

  enterPhase(n) {
    const r = this.run;
    this.phase = n;
    this.raid.phase = n;
    this.step = 0;
    this.busyT = 1.6;
    this.pose = -0.6;
    this.lockT = 2.5; // a phase opens with a Lockdown
    this.addsT = 6;
    r.ui.banner(`PHASE ${n}`, n === 2 ? 'The Warden calls the guards' : 'The Warden is furious: faster, wider, more', true);
    r.shake(0.5);
    sfx('warn');
    r.fx.ring(this.m.x, this.m.z, 8, RED, 0.6);
  }

  /** A hero to aim at: the one it's chasing, or (spread) any living one. */
  target(spread = false) {
    const live = this.raid.heroes();
    if (!live.length) return this.run.player;
    return spread ? pick(live).player : (this.m.tgtP ?? live[0].player);
  }

  tele(shape, o, delay, pct, after) {
    const r = this.run;
    const t = r.telegraphs.add(shape, { look: 'haze', color: RED, ...o }, delay, (tt) => {
      if (pct) this.raid.hurtIn((p) => Telegraphs.contains(tt, p.x, p.z, p.radius * 0.6), pct, this.m);
      r.fx.telegraphPop(tt);
      after?.(tt);
    });
    if (t) t.owner = this.m;
    return t;
  }

  cast(kind) {
    const r = this.run, m = this.m;
    const p = this.target();
    const toP = Math.atan2(p.x - m.x, p.z - m.z);
    m.facing = toP;
    sfx('warn', 0.3);
    const P = this.phase;
    switch (kind) {
      case 'slam':
      case 'fan':
      case 'fan5': {
        // ground slams along lines out from the boss
        const n = kind === 'slam' ? 1 : kind === 'fan' ? 3 : 5, spread = kind === 'fan5' ? 0.42 : 0.55, d = 1.7 + n * 0.05;
        for (let i = 0; i < n; i++) {
          const a = toP + (i - (n - 1) / 2) * spread;
          this.tele('line', { x: m.x, z: m.z, angle: a, len: 36, width: n === 1 ? 5.5 : 4.4 }, d, 0.45, i === 0 ? () => { r.shake(0.35); this.pose = 0.6; } : null);
        }
        this.busyT = d;
        this.pose = -0.45;
        break;
      }
      case 'cone':
      case 'cone2': {
        const arc = P === 1 ? 100 : 115, len = 19;
        this.tele('cone', { x: m.x, z: m.z, angle: toP, len, arc }, 1.5, 0.4, () => { r.shake(0.3); this.pose = 0.6; });
        if (kind === 'cone2') this.tele('cone', { x: m.x, z: m.z, angle: toP + Math.PI, len, arc }, 1.5, 0.4);
        this.busyT = 1.5;
        this.pose = -0.4;
        break;
      }
      case 'rings': {
        // shockwaves out from the boss in two beats, checkerboard style: every other band warns
        // first; when they go off, the bands between them warn (short): step into one that just went
        const band = 6, n = 6, d0 = 1.7, d1 = 1.2, x = m.x, z = m.z;
        const second = () => {
          if (m.dead) return;
          for (let i = 1; i < n; i += 2) this.tele('donut', { x, z, inner: i * band, outer: (i + 1) * band, color: '#ff6a30' }, d1, 0.3, i === 1 ? () => r.shake(0.3) : null);
        };
        for (let i = 0; i < n; i += 2) this.tele('donut', { x, z, inner: i * band, outer: (i + 1) * band }, d0, 0.3, i === 0 ? () => { r.shake(0.3); second(); } : null);
        this.busyT = d0 + 0.2;
        this.pose = -0.5;
        break;
      }
      case 'puddle': {
        // a puddle that follows a hero, then stops for a moment and bursts: keep moving
        const targets = P === 1 ? [this.target(true)] : this.raid.heroes().map((s) => s.player);
        for (const q of targets) {
          const t = this.tele('circle', { x: q.x, z: q.z, r: P === 3 ? 3.8 : 3.3, color: '#c04cff' }, 4.6, 0.35, (tt) => r.fx.explosion(tt.x, tt.z, tt.r * 0.8, '#c04cff'));
          if (t) t.chase = { p: q, speed: 4.4, stop: 0.8 };
        }
        this.busyT = 0.8;
        this.pose = -0.3;
        break;
      }
      default: break;
    }
  }

  /** Move chasing puddles toward their hero (they stop STOP s before they burst). */
  chase(dt) {
    for (const t of this.run.telegraphs.list) {
      const c = t.chase;
      if (!c || t.owner !== this.m || t.delay - t.t < c.stop) continue;
      const dx = c.p.x - t.x, dz = c.p.z - t.z, d = Math.hypot(dx, dz);
      if (d < 0.05) continue;
      const k = Math.min(d, c.speed * dt) / d;
      t.x += dx * k;
      t.z += dz * k;
      t.g.position.x = t.x;
      t.g.position.z = t.z;
    }
  }

  /** Guards and dogs pour in from the yard's edge. */
  adds() {
    const r = this.run, R = this.raid.R;
    const n = this.phase === 3 ? 7 : 5;
    const a0 = rand(0, TAU);
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * TAU, x = Math.sin(a) * (R - 4), z = Math.cos(a) * (R - 4);
      const [fx, fz] = r.world.freeSpot(x, z, 1);
      r.mobs.spawn(i % 3 === 2 ? 'k9' : 'riot_cop', fx, fz, i === 0);
      r.fx.burst(fx, 0.5, fz, '#ffd23f', 6, 3);
    }
    r.toast('🚔 Guards incoming!');
  }

  /**
   * The signature mechanic: the whole yard turns red, a couple of blue safe zones appear,
   * and whoever isn't standing in one when it goes off takes RAID.lockHit of their max HP.
   */
  lockdown() {
    const r = this.run, raid = this.raid, R = raid.R;
    const live = raid.heroes();
    const nH = Math.max(1, r.seats.filter((s) => !s.gone).length);
    const count = nH >= 3 ? 3 : 2;
    const rad = (this.phase === 3 ? 3.0 : 3.5) + 0.4 * (nH - 1);
    // random spots, apart from each other and from the boss, with one within reach of every hero
    let spots = null, any = null;
    for (let tries = 0; tries < 80 && !spots; tries++) {
      const s = [];
      for (let i = 0; i < count; i++) {
        const a = rand(0, TAU), d = rand(7, R - 6);
        s.push([Math.sin(a) * d, Math.cos(a) * d]);
      }
      const apart = s.every((a, i) => s.every((b, j) => j <= i || Math.hypot(a[0] - b[0], a[1] - b[1]) > 14));
      const offBoss = s.every(([x, z]) => Math.hypot(x - this.m.x, z - this.m.z) > this.m.radius + rad + 2);
      const reach = live.every((h) => s.some(([x, z]) => Math.hypot(x - h.player.x, z - h.player.z) < 24 - tries * 0.1));
      if (apart && offBoss && (reach || tries > 60)) spots = s;
      if (apart) any ??= s;
    }
    spots ??= any ?? [[R * 0.4, 0], [-R * 0.4, 0]];
    const D = RAID.lockDelay;
    const zones = spots.map(([x, z]) => this.tele('circle', { x, z, r: rad, look: 'safe', color: BLUE }, D, 0));
    this.tele('circle', { x: 0, z: 0, r: R + 3, look: 'lockdown', color: RED }, D, 0, () => {
      raid.hurtIn((p) => !zones.some((zt) => zt && Telegraphs.contains(zt, p.x, p.z, p.radius * 0.2)), RAID.lockHit, this.m);
      r.fx.ring(0, 0, R, RED, 0.7);
      r.fx.ring(0, 0, R * 0.6, AMBER, 0.6);
      r.shake(0.8);
      sfx('boom');
      this.pose = 0.7;
    });
    r.ui.banner('LOCKDOWN!', 'Get in a blue zone!', true);
    sfx('titan', 0.6);
    this.busyT = D + 0.6;
    this.pose = -0.6;
    this.gap = 1.2;
  }
}
