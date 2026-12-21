import * as THREE from 'three';
import { World } from './world.js';
import { Player } from './player.js';
import { MobManager } from './mobs.js';
import { Combat } from './combat.js';
import { Pickups } from './pickups.js';
import { Pet } from './pet.js';
import { repForRun, heroXpBonus } from '../data/account.js';
import { FX } from './fx.js';
import { Telegraphs } from './telegraphs.js';
import { buildLoadout, computeStats, AbilityInst } from './stats.js';
import { TITAN_DROPS, GEAR_SLOTS } from '../data/gear.js';
import { levelOffers, itemOffers, contraOffers, itemGain, itemMaxed, banishKind, banishId } from './upgrades.js';
import { MOBS, BOSSES } from '../data/mobs.js';
import { DIFFICULTIES, MAP_DEFAULTS } from '../data/maps.js';
import { Save } from '../save.js';
import { IS_TOUCH } from '../device.js';
import { RunLog } from './runlog.js';
import { setSeeThrough } from './seeThrough.js';
import { Evac, EVAC_BONUS } from './evac.js';
import { Raid } from './raid.js';
import { sfx } from '../audio.js';
import { Seat, seatAccessors } from './seat.js';
import { rand, TAU, pick, weighted, clamp } from '../util.js';

/**
 * XP needed to go from in-run level L to L+1. Up to 25 it's the old curve; past 25 each level
 * costs 7% more per level over 25 (level 35: ×1.7, 45: ×2.4), so late runs, with their crowds
 * and +XP items, don't turn into picking cards back to back.
 */
export const XP_LATE = { from: 25, per: 0.07 };
export const xpFor = (L) => Math.round((6 + 6 * (L - 1) + 0.8 * (L - 1) ** 2) * (1 + XP_LATE.per * Math.max(0, L - XP_LATE.from)));

/**
 * One run on one map. Owns the scene and every system; abilities and items talk
 * to the world through the methods on this class (hit, explode, shoot, lob...).
 */
/** Damage number colours by crit tier: crit, double, triple, quadruple+. */
const CRIT_COLORS = ['#ffd23f', '#ff9a1f', '#ff3b3b', '#c45cff'];
const MAX_CHESTS = 8; // chests on the map at once (elites drop them late on; more would clutter)

/** How long level-up / loot cards ignore input after they appear. */
export const PICK_LOCK_MS = 1000;

/** Co-op (2+ seats) only: thug HP and spawn rate grow by these per extra hero. */
export const COOP_HP_PER_SEAT = 0.6;
export const COOP_SPAWN_PER_SEAT = 0.35;
/** Co-op downed heroes: a living teammate within REVIVE_RANGE (m) for REVIVE_TIME (s) gets them up at REVIVE_HP of max HP. */
export const REVIVE_RANGE = 1.8;
export const REVIVE_TIME = 3;
export const REVIVE_HP = 0.3;
/** Co-op: a revived hero can't be hurt for this long (s). */
export const REVIVE_INVULN = 1;
/** Co-op camera: zoom out from CAM_SPREAD0 m of hero spread at CAM_ZOOM_PER per m, up to CAM_ZOOM_MAX. */
const CAM_SPREAD0 = 8, CAM_ZOOM_PER = 1 / 14, CAM_ZOOM_MAX = 1.6;
/**
 * Player camera (desktop / controller; touch keeps the default): an orbit around a point just
 * ahead of the hero. Pitch = elevation of the camera above that point; the default (and the
 * old fixed camera) is atan(13.2 / 14) ≈ 43° at CAM_DIST0 ≈ 19 m. Low pitch is a third-person
 * view over the shoulder; zoom scales the distance. Couch co-op can't tilt as low (the frame
 * has to hold everyone) and never zooms in past what fits the group.
 */
export const CAM_PITCH0 = Math.atan2(13.2, 14), CAM_DIST0 = Math.hypot(13.2, 14);
const CAM_PITCH_MIN = 0.16, CAM_PITCH_MIN_COOP = 0.45, CAM_PITCH_MAX = 1.3; // ≈ 9° / 26° / 74°
const CAM_ZOOM_MIN = 0.4, CAM_ZOOM_UMAX = 1.6;
/** Co-op soft tether: past TETHER_SOFT m from the others, moving further away is damped, fully at TETHER_HARD. */
const TETHER_SOFT = 15, TETHER_HARD = 19;

export class Run {
  constructor({ hero, map, diff, input, ui }) {
    // seats: one per hero (co-op). The active seat's fields read as the run's own (seat.js).
    this.seats = [new Seat(0, hero)];
    this.seat = this.seats[0];
    this.map = map;
    this.diffIndex = diff;
    this.diff = DIFFICULTIES[diff];
    this.input = input;
    this.ui = ui;
    // the top difficulties bring the Feds in sooner
    this.cfg = { ...MAP_DEFAULTS, duration: (this.diff.feds ?? MAP_DEFAULTS.duration / 60) * 60 };

    const th = map.theme;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(th.sky);
    this.scene.fog = new THREE.Fog(th.fog, 38, 85);
    this.scene.add(new THREE.HemisphereLight(th.hemi[0], th.hemi[1], 1.9));
    const sun = new THREE.DirectionalLight(th.sun, 1.6);
    sun.position.set(-30, 50, 20);
    this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, 200);
    this.camDist = 1;
    this.camYaw = 0; // 0 = looking north (−Z)
    this.camY = 0;
    const cam = IS_TOUCH ? null : Save.cam(); // the player's tilt / zoom, kept between runs
    this.camPitch = clamp(cam?.pitch ?? CAM_PITCH0, CAM_PITCH_MIN, CAM_PITCH_MAX);
    this.camZoomU = clamp(cam?.zoom ?? 1, CAM_ZOOM_MIN, CAM_ZOOM_UMAX);
    this.camZoomS = this.camZoomU; // smoothed
    this.fogBase = [this.scene.fog.near, this.scene.fog.far];
    this.shakeAmt = 0;

    // state
    this.time = 0;
    this.level = 1;
    this.xp = 0;
    this.xpNext = xpFor(1);
    this.gold = 0;
    this.goldTotal = 0;
    this.kills = 0;
    this.bossKills = 0;
    this.titanKills = 0;
    this.chestsOpened = 0;
    this.contracts = 0; // completed Crime Titan contracts, spent at the Black Market
    this.timers = [];
    this.paused = false;
    this.ended = false;
    this.result = null;
    this.dmgBy = {};
    this.overBy = {}; // overkill: damage past what the thug had left (part of dmgBy)
    this.seat.dmgBy = this.dmgBy; // solo: the hero's own meter is the run's
    this.seat.overBy = this.overBy;
    this.fedsArrived = false;
    this.clearedAt = null; // run time the final Crime Titan died
    this.evac = null; // the chopper, once the map is cleared
    this.evacuating = false;
    this.log = new RunLog(this); // playtest recorder (runlog.js)
    this.gearDrops = []; // pieces dropped by Crime Titans this run
    this.procDepth = 0;
    this.localIndex = 0; // the seat this screen plays (HUD, camera): 0, except on an online guest
    this.puppet = null; // online guest: the Puppet (net/puppet.js) that draws the host's snapshots instead of simulating
    this.net = null; // online co-op host: NetHost (src/net/host.js), which forwards one-shot events to guests

    this.loadout = buildLoadout(hero);
    this.flags = { ...this.loadout.flags };

    this.world = new World(this.scene, map);
    this.fx = new FX(this);
    this.telegraphs = new Telegraphs(this.scene);
    this.player = new Player(this, hero);
    this.player.seat = this.seat;
    // telegraphs sit on the floor at the hero's level (a deck, a roof) unless told otherwise
    this.telegraphs.floorAt = (x, z) => this.world.levelAt(x, z, (this.player.grounded ? this.player.y : this.player.ground) + 0.5);
    this.mobs = new MobManager(this);
    this.mobs.prepare(map.roster.map((r) => r.mob));
    this.combat = new Combat(this);
    this.pickups = new Pickups(this);
    this.pet = Save.acct('pet') ? new Pet(this) : null; // follows (and fights for) seat 0
    this.stats = computeStats(this);
    this.player.hp = this.stats.maxHp;
    this.gold = this.stats.startGold;
    this.rerolls = this.stats.rerolls;

    // after the first ascension you pick your starting ability in the hideout
    const prof = Save.hero(hero.id);
    this.startId = (prof.asc > 0 && hero.abilities.some((a) => a.id === prof.startAbility && !a.noStart)) ? prof.startAbility : hero.start;
    this.addAbility(hero.abilities.find((a) => a.id === this.startId));
    if (this.flags.startFrenzy) this.addAbility(hero.abilities.find((a) => a.id === 'frenzy'));
    if (this.flags.godfather) this.combat.spawnGoon({ permanent: true, ability: null });

    // director
    this.spawnAcc = 0;
    this.nextWave = 60;
    this.nextBoss = this.cfg.firstBoss * (this.diff.boss ?? 1);
    this.bossWarn = null; // {x, z, t}
    this.nextChest = rand(...this.cfg.chestEvery) * 0.6;
    this.titans = map.titans.map((t, i) => ({ ...t, i, def: BOSSES[t.boss], state: 'locked', stand: 0, mob: null }));
    // raid maps (data/maps.js RAID_MAPS): farm, then a raid boss (game/raid.js); no Feds
    this.raid = map.raid ? new Raid(this) : null;
    if (this.raid) this.cfg.duration = Infinity;
    this.seats[0].stashChest = Save.stashChest(0);
    this.seats[0].stashOn = Save.stash(0); // Stash Upgrades (pause menu); couch P2 / online guests set theirs as they join
  }

  // ── accessors used by abilities/items ──────────────────────
  /** The seat this screen plays: seat 0 (solo, couch, online host) or the guest's own seat. */
  get localSeat() { return this.seats[this.localIndex] ?? this.seats[0]; }
  get traps() { return this.combat.traps; }
  get orbits() { return this.combat.orbits; }
  allItems() { return [...this.items.ring, ...this.items.title, ...this.items.rep, ...this.items.stash]; }
  findItem(id) { return this.allItems().find((i) => i.def.id === id); }
  abilityById(id) { return this.abilities.find((a) => a.def.id === id); }
  later(t, fn) { this.timers.push({ t, fn, seat: this.seat }); }
  /** Make `seat` the active one (run.player, run.stats... now mean that hero). Returns the previous seat. */
  useSeat(seat) {
    const prev = this.seat;
    if (seat) this.seat = seat;
    return prev;
  }
  /** Run fn with `seat` active, then switch back. A missing seat keeps the active one. */
  asSeat(seat, fn) {
    if (!seat || seat === this.seat) return fn();
    const prev = this.seat;
    this.seat = seat;
    try { return fn(); } finally { this.seat = prev; }
  }
  /** The living hero nearest to (x, z) (co-op); solo: always the one seat, no maths, no randomness. */
  nearestSeat(x, z) {
    const ss = this.seats;
    if (ss.length === 1) return ss[0];
    let best = null, bd = Infinity;
    for (const s of ss) {
      const p = s.player;
      if (p.dead) continue;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    return best ?? ss[0];
  }
  nearestPlayer(x, z) { return this.nearestSeat(x, z).player; }
  /** Who the director spawns around: solo the hero; co-op a random living hero (each call). */
  focusSeat() {
    if (this.seats.length === 1) return this.seats[0];
    const live = this.seats.filter((s) => !s.player.dead);
    return live.length ? pick(live) : this.seats[0];
  }
  /** Area hit (telegraph, grenade): hurt every living hero for whom `inside(player)` holds. */
  hurtIn(inside, dmg, src) {
    for (const s of this.seats) if (!s.player.dead && inside(s.player)) this.hurtPlayer(dmg, src, s);
  }
  /**
   * Co-op: add a hero mid-run (dev helper / smoke runs for now). Builds its loadout from the
   * CURRENT save profile (callers sandbox a fresh one), gives it the start ability and puts it
   * next to seat 0. input: an Input-like {move(), jump()}, 'mirror' (copies seat 0) or null (stands still).
   */
  addSeat(hero, { input = null } = {}) {
    const s0 = this.seats[0];
    if (s0.dmgBy === this.dmgBy) { // co-op from here: seat 0 gets its own meter (the run's stays the total)
      s0.dmgBy = { ...this.dmgBy };
      s0.overBy = { ...this.overBy };
    }
    const seat = new Seat(this.seats.length, hero);
    seat.input = input;
    this.seats.push(seat);
    const p0 = this.seats[0].player;
    this.asSeat(seat, () => {
      this.log = new RunLog(this);
      this.gearDrops = [];
      this.loadout = buildLoadout(hero);
      this.flags = { ...this.loadout.flags };
      this.player = new Player(this, hero);
      this.player.seat = seat;
      const [x, z] = this.world.freeSpot(p0.x + 1.6, p0.z, 0.8, p0.ground);
      Object.assign(this.player, { x, z, y: p0.ground, ground: p0.ground });
      this.stats = computeStats(this);
      this.player.hp = this.stats.maxHp;
      this.rerolls = this.stats.rerolls;
      // joining late: catch up on the levels the team already has (no cards for those)
      const ls = hero.levelStat;
      for (let l = 1; l < this.level; l++) {
        Object.assign(this.levelBonus, { hp: this.levelBonus.hp + 3, dmg: this.levelBonus.dmg + 0.01, luck: this.levelBonus.luck + 1 });
        if (ls) this.levelBonus.hero += ls.per;
      }
      this.stats = computeStats(this);
      this.player.hp = this.stats.maxHp;
      const prof = Save.hero(hero.id);
      this.startId = (prof.asc > 0 && hero.abilities.some((a) => a.id === prof.startAbility && !a.noStart)) ? prof.startAbility : hero.start;
      this.addAbility(hero.abilities.find((a) => a.id === this.startId));
    });
    return seat;
  }
  /** Run fn with `seat`'s save: the real one, or a dev-added seat's in-memory profile (never written). */
  seatSave(seat, fn) {
    const restore = seat.profile ? Save.sandbox(seat.profile) : null;
    try { return fn(); } finally { restore?.(); }
  }
  /** Is anyone choosing a card (the game is paused for it)? */
  get picking() { return this.seats.some((s) => s.choice); }
  /** Add to the hero's resource meter (Rage, Focus...). */
  gainRes(n) {
    const r = this.res;
    if (!r || n <= 0) return;
    r.value = Math.min(r.max, r.value + n);
    r.idle = 0;
  }
  /** Spend from the resource meter; false (nothing spent) if there isn't enough. */
  spendRes(n) {
    const r = this.res;
    if (!r || r.value < n) return false;
    r.value -= n;
    return true;
  }
  /** Is the hero's signature move ready? (hero.signature.ready, or a full meter) */
  sigReady() {
    const sig = this.hero.signature;
    if (!sig || !this.res || this.player.dead || this.sigLock > this.time) return false;
    return sig.ready ? sig.ready(this) : this.res.value >= this.res.max;
  }
  /**
   * Fire the hero's signature move (hero.signature.fire). By default it empties the
   * meter; signatures that manage the meter themselves set keepMeter.
   */
  useSignature() {
    if (!this.sigReady()) return false;
    const sig = this.hero.signature;
    this.sigLock = this.time + 0.6;
    if (!sig.keepMeter) this.res.value = 0;
    sig.fire(this);
    this.sigUses = (this.sigUses ?? 0) + 1;
    this.ui.banner(`${sig.icon} ${sig.name.toUpperCase()}!`, sig.short ?? '', false);
    this.log.push('signature', { id: sig.id });
    return true;
  }
  /** Count up a named counter; true every `n`th call (set bonuses like "every 10th shot"). */
  every(key, n) {
    const c = (this.counters[key] = (this.counters[key] ?? 0) + 1);
    return c % n === 0;
  }
  /**
   * Run the talent/gear pairings (loadout.links) for event `on` from ability `src`.
   * ev = {m, x, z, dmg, crit, r, tgt}. Procs can trigger other procs, two deep at most.
   */
  emit(on, src, ev) {
    if (this.procDepth > 1) return;
    this.emitList(this.loadout.links[on], src, ev);
    this.emitList(this.runLinks[on], src, ev);
  }

  emitList(list, src, ev) {
    if (!list.length) return;
    const id = src?.def?.id, tags = src?.def?.tags;
    for (const L of list) {
      if (L.from !== '*' && (L.from[0] === '#' ? !tags?.includes(L.from.slice(1)) : L.from !== id)) continue;
      if (L.next > this.time) continue;
      const partner = L.to ? this.abilityById(L.to) : null;
      if (L.to && !partner) continue;
      const ch = typeof L.chance === 'function' ? L.chance(this, ev) : L.chance;
      if (ch < 1 && Math.random() >= ch) continue;
      L.next = this.time + L.icd;
      ev.src = src;
      if (ev.m && ev.x == null) { ev.x = ev.m.x; ev.z = ev.m.z; ev.y = ev.m.y; }
      // a proc from ANOTHER ability gets its own damage-meter line ("Knives (✴️ proc)")
      const who = partner && src?.def && src.def.id !== partner.def.id ? this.procAlias(partner, src.def.id) : partner;
      this.procDepth++;
      try { L.proc(this, who, ev); } finally { this.procDepth--; }
    }
  }
  /**
   * The partner ability, wrapped so damage it deals (including bullets, zones
   * and traps it leaves behind) is credited to `<partner id><<source id>` in
   * the damage meter instead of to the partner. Everything else (stats,
   * cooldowns, counters) reads and writes the real ability.
   */
  procAlias(partner, srcId) {
    const key = `${partner.def.id}<${srcId}`;
    this.aliases ??= new Map();
    let a = this.aliases.get(key);
    if (!a || a.aliasOf !== partner) {
      a = new Proxy(partner, { get: (t, k) => (k === 'creditId' ? key : k === 'aliasOf' ? t : t[k]) });
      this.aliases.set(key, a);
    }
    return a;
  }

  /**
   * Crowd check for abilities that want a pack (`need` mobs within `r`). The
   * longer an ability has been off cooldown without firing, the fewer it wants
   * (down to a fifth after ~4s), so it never sits idle forever.
   */
  crowd(a, r, need) {
    const want = Math.max(1, Math.ceil(need * Math.max(0.2, 1 - (a?.wait ?? 0) / 5)));
    return this.mobs.count(this.player.x, this.player.z, r) >= want;
  }
  shake(a) { if (Save.settings().shake) this.shakeAmt = Math.max(this.shakeAmt, a); }
  toast(msg) { this.ui.toast(msg); }

  shoot(o) { this.combat.shoot(o); }

  /**
   * The floor a point in the fight belongs to (0 on flat maps): a hero's floor if one stands
   * there, else the nearest thug's, else the level under the hero's height (and if that's inside a
   * raised block, its top). Lobs, auras, traps, decoys, ground zones and FX sit on this, so on a
   * deck, roof or island they're drawn up there instead of down at y = 0.
   */
  floorNear(x, z) {
    const w = this.world;
    if (!w.levels) return 0;
    for (const s of this.seats) {
      const p = s.player;
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < 2.25) return p.ground ?? p.y ?? 0;
    }
    // the nearest thug; stacked thugs (one on a deck, one under it): the one nearer the hero's height
    const ref = this.player?.y ?? 0;
    let best = null, bd = Infinity;
    this.mobs.each(x, z, 1.2, (m) => {
      const d = (m.x - x) ** 2 + (m.z - z) ** 2 + 0.02 * ((m.y ?? 0) - ref) ** 2; // (a tie-break, not a preference)
      if (!m.dead && d < bd) { bd = d; best = m; }
    });
    if (best) return best.y ?? 0;
    return this.levelNear(x, z);
  }

  /** The level floor at (x, z) at or under the hero's height (a raised block's top if that's inside one): where the hero drops a trap or a decoy. */
  levelNear(x, z) {
    const w = this.world;
    if (!w.levels) return 0;
    const f = w.levelAt(x, z, (this.player?.y ?? 0) + 0.3);
    return w.solidAt(x, z, 0, f + 0.3) ? w.standY(x, z) : f;
  }

  /** Height y at (x, z) as drawn: low values are above floorNear (0.5 = half a metre up), higher ones absolute (see Combat.shotY). */
  liftY(x, z, y) {
    if (!this.world.levels) return y;
    const f = this.floorNear(x, z);
    return (f > 2.5 ? y < 2.5 : y < f + 0.3) ? f + y : y;
  }
  enemyShot(o) { this.combat.enemyShot(o); }
  lob(o) { this.combat.lob(o); }
  zone(o) { this.combat.zone(o); }
  trap(o) { this.combat.trap(o); }
  car(o) { this.combat.car(o); }
  orbit(o) { this.combat.orbit(o); }
  mark(m, d, cb) { this.combat.mark(m, d, cb); }
  spawnGoon(o) { return this.combat.spawnGoon(o); }

  /** Co-op scaling by seat count (×1 solo): thug HP and spawn rate. */
  coopScale() {
    const n = this.seats.length - this.seats.filter((s) => s.gone).length; // online: a dropped guest's seat stops counting
    if (n <= 1) return { hp: 1, spawn: 1 };
    return { hp: 1 + COOP_HP_PER_SEAT * (n - 1), spawn: 1 + COOP_SPAWN_PER_SEAT * (n - 1) };
  }

  mobScale(boss = false) {
    const co = this.seats.length > 1 ? this.coopScale().hp : 1;
    const tm = this.time / 60;
    const over = Math.max(0, (this.time - this.cfg.duration) / 60);
    const feds = 1 + over * 0.6 + over * over * 0.2;
    if (boss) return { hp: this.diff.hp * (1 + 0.1 * tm) * feds * co, dmg: this.diff.dmg * (1 + 0.05 * tm) * feds };
    return {
      hp: this.diff.hp * (1 + 0.12 * tm + 0.011 * tm * tm) * feds * co,
      dmg: this.diff.dmg * (1 + 0.07 * tm) * feds,
      xp: 1 + tm * 0.1,
    };
  }

  /**
   * Can a thug turn up at (x, z)? Inside the arena, standing on spawnY there, with no wall within
   * `pad` at body height. Every spawn path (ring, waves, leash, fallback) goes through this.
   */
  spawnOk(x, z, pad = 1, edge = 3) {
    const w = this.world, lim = w.half - edge;
    if (Math.abs(x) > lim || Math.abs(z) > lim) return false;
    return !w.solidAt(x, z, pad, this.spawnY(x, z) + 0.7); // (posts and lamps are circles: collide nudges a body out of those)
  }

  /**
   * Floor a thug that turns up at (x, z) stands on: the street, or on maps whose thugs turn up on
   * raised floors (map.spawnTop) the top of the block / island / tier the street there is inside.
   */
  spawnY(x, z) {
    return this.map.spawnTop ? this.world.standY(x, z) : 0;
  }

  /** Nearest spot to (x, z) where a thug can turn up (spiralling out), or null. */
  spawnNear(x, z, pad = 1) {
    if (this.spawnOk(x, z, pad)) return [x, z];
    for (let r = 1.5; r < 40; r += 1.5) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU + r;
        const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        if (this.spawnOk(px, pz, pad)) return [px, pz];
      }
    }
    return null;
  }

  /** The encircling wave: n points on a ring of radius rad round hero p, skipping walls. */
  wavePoints(n, p = this.focusSeat().player, rad = 22) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const x = p.x + Math.sin(a) * rad, z = p.z + Math.cos(a) * rad;
      if (Math.abs(x) < this.world.half - 2 && Math.abs(z) < this.world.half - 2 && this.spawnOk(x, z, 0.5, 2)) out.push([x, z]);
    }
    return out;
  }

  /** A point on the spawn ring around the player in direction `a`, kept inside the arena. */
  spawnPoint(a = rand(0, TAU), p = this.focusSeat().player, sameLevel = false) {
    const lim = this.world.half - 3, w = this.world, mp = this.map;
    // arenas (map.spawnRing): thugs pour in from the stands all round, wherever the hero is
    if (mp.spawnRing) {
      const [r0, r1] = mp.spawnRing;
      for (let tries = 0; tries < 8; tries++) {
        const r = rand(r0, r1), x = Math.sin(a) * r, z = Math.cos(a) * r;
        if (this.spawnOk(x, z, 0.6)) return [x, z];
        a += 0.5;
      }
    }
    // maps with floors up on levels (map.spawnTop): a raised island / rooftop is a fine place to turn up
    // Mostly on the hero's own level (an island, or down in the pit), so the fight finds them;
    // the rest anywhere (they climb, jump or path up). sameLevel: always (leash respawns).
    if (mp.spawnTop) {
      const py = p.grounded ? p.y : p.ground, level = sameLevel || rand(0, 1) < 0.75;
      for (let tries = 0; tries < 12; tries++) {
        const r = rand(27, 33);
        const x = clamp(p.x + Math.sin(a) * r, -lim, lim), z = clamp(p.z + Math.cos(a) * r, -lim, lim);
        const y = w.standY(x, z);
        if (this.spawnOk(x, z) && (!level || Math.abs(y - py) < 1)) return [x, z];
        a += 0.7;
      }
    }
    for (let tries = 0; tries < 8; tries++) {
      const r = rand(27, 33);
      const x = clamp(p.x + Math.sin(a) * r, -lim, lim);
      const z = clamp(p.z + Math.cos(a) * r, -lim, lim);
      if (this.spawnOk(x, z)) return [x, z];
      a += 0.7;
    }
    // nothing on the ring was open (a corner of the map, a wall of buildings): the nearest open spot
    // to a ring point, never a point inside a building
    const x = clamp(p.x + Math.sin(a) * 30, -lim, lim), z = clamp(p.z + Math.cos(a) * 30, -lim, lim);
    return this.spawnNear(x, z) ?? this.spawnNear(x, z, 0.3) ?? [p.x, p.z];
  }

  // ── abilities & items ──────────────────────────────────────
  addAbility(def) {
    if (!def || this.abilityById(def.id)) return;
    const a = new AbilityInst(def, this);
    this.abilities.push(a);
    this.log.ability(def);
    return a;
  }

  addItem(def, tier, gain) {
    const own = this.findItem(def.id);
    const g = gain ?? itemGain(def, own, tier, this);
    if (own) {
      own.power += g;
      own.level++;
      own.tier = Math.max(own.tier, tier);
    } else {
      const it = { def, power: g, level: 1, tier };
      this.items[def.slot].push(it);
      // Contraband twist: a proc on its own ability, scaled by how many copies you hold
      const tw = def.twist;
      if (tw) this.runLinks[tw.on].push({ from: def.ability, to: def.ability, chance: tw.chance, icd: tw.icd, next: 0, proc: (run, a, ev) => tw.fn(run, a, ev, it.power) });
    }
    this.abilItems = this.allItems().filter((i) => i.def.abil);
    this.stats = computeStats(this);
    if (def.jackpot) {
      this.maxed.add(def.id); // Jackpots arrive maxed
      this.toast(`🌟 JACKPOT! ${def.icon} ${def.name}`);
      sfx('victory', 0.6);
    } else if (itemMaxed(this, def, this.findItem(def.id))) {
      this.maxed.add(def.id);
      this.toast(`⭐ ${def.name} is maxed out and won't be offered again`);
    }
  }

  // ── combat pipeline ────────────────────────────────────────
  hit(m, base, ability, o = {}) {
    if (m.dead || base <= 0) return;
    const s = this.stats;
    let dmg = base;
    if (m.tier >= 1) dmg *= 1 + s.bigDmg;
    if (m.fear) dmg *= 1 + (s.fearDmg || 0.12);
    if (m.shrunkUntil > this.time) dmg *= 1 + m.shrunk;
    if (m.vulnUntil > this.time) dmg *= 1 + m.vuln; // a winded raid boss (chaseBrain.js)
    if (s.ctrlDmg && (m.rootT > 0 || m.slowT > 0)) dmg *= 1 + s.ctrlDmg;
    if (s.burnVuln && m.burnT > 0) dmg *= 1 + s.burnVuln;
    // Crit, then overcrit: every 100% of crit chance past the first is another
    // crit tier. 150% = always crit + 50% for a double crit (×1.5 more); a triple
    // adds ×1.25, a quadruple ×1.125...
    let critN = 0;
    if (!o.noCrit) {
      let c = s.crit + (ability?.def?.base?.crit ? ability.stat('crit') : 0);
      if (Math.random() < c) {
        critN = 1;
        dmg *= 1 + s.critDmg;
        for (let extra = 0.5; (c -= 1) > 0 && critN < 6 && Math.random() < c; extra /= 2) { critN++; dmg *= 1 + extra; }
      }
    }
    const crit = critN > 0;
    for (const f of this.loadout.amps) dmg *= 1 + f(this, m, ability);
    dmg *= 1 - (m.armor ?? 0);
    const hpLeft = Math.max(0, m.hp);
    m.hp -= dmg;
    m.flash = 1;
    // lifesteal (pooled; update() pays it out, at most 6% max HP per second)
    if (!o.isBurn) {
      const tags = ability?.def?.tags;
      const leech = s.lifesteal + (tags?.includes('melee') ? s.meleeLeech : 0) + (tags?.includes('aura') ? s.auraLeech : 0) + (crit ? s.critLeech : 0);
      if (leech > 0) this.leech += Math.min(dmg, m.hp + dmg) * leech;
    }
    const id = ability?.creditId ?? ability?.def?.id ?? (o.isBurn ? 'burn' : null);
    if (id) {
      this.dmgBy[id] = (this.dmgBy[id] ?? 0) + dmg;
      if (dmg > hpLeft) this.overBy[id] = (this.overBy[id] ?? 0) + dmg - hpLeft;
      const sb = this.seat.dmgBy;
      if (sb !== this.dmgBy) { // co-op: this hero's own meter too
        sb[id] = (sb[id] ?? 0) + dmg;
        if (dmg > hpLeft) this.seat.overBy[id] = (this.seat.overBy[id] ?? 0) + dmg - hpLeft;
      }
    }
    if (o.knock && m.tier < 2) {
      const fx = o.fromX ?? this.player.x, fz = o.fromZ ?? this.player.z;
      const dx = m.x - fx, dz = m.z - fz, d = Math.hypot(dx, dz) || 1;
      const k = o.knock / (m.tier === 1 ? 2.5 : 1);
      m.kx += (dx / d) * k;
      m.kz += (dz / d) * k;
    }
    this.fx.number(m.x, m.height * 0.9 + 0.3, m.z, dmg, crit ? CRIT_COLORS[Math.min(critN, CRIT_COLORS.length) - 1] : o.color ?? '#ffffff', critN);
    if (!o.isBurn) {
      for (const it of this.allItems()) it.def.onHit?.(this, it, m, { amount: dmg, crit, ability, isBurn: false });
      sfx('hit', 0.05);
    }
    // Hollow Tips: projectile hits sometimes burst
    if (s.projBurst && !o.burst && !o.isBurn && ability?.def?.tags?.includes('projectile') && Math.random() < s.projBurst) {
      for (const n of this.mobs.near(m.x, m.z, 1.8, m.y)) if (n !== m) this.hit(n, dmg * 0.6, ability, { burst: true, noCrit: true, knock: 1, fromX: m.x, fromZ: m.z });
      this.fx.explosion(m.x, m.z, 1.4, '#cfcfcf');
    }
    if (ability && !o.isBurn) {
      this.emit('hit', ability, { m, dmg, crit });
      if (crit) this.emit('crit', ability, { m, dmg, crit, critN });
    }
    if (m.hp <= 0) this.kill(m, ability);
  }

  ignite(m, total, dur) {
    m.burnDps = Math.max(m.burnDps * (m.burnT > 0 ? 1 : 0), (total / dur) * (1 + this.stats.burnDmg));
    m.burnT = Math.max(m.burnT, dur);
    m.burnSeat = this.seat; // burn / poison ticks credit (and use the stats of) whoever lit it last
  }

  explode(x, z, r, dmg, ability, o = {}) {
    if (this.flags.megaton) r *= 1.25;
    r *= 1 + this.stats.blastArea;
    if (this.stats.blastBurn && !o.small) this.zone({ x, z, r: r * 0.8, life: 2, dps: dmg * this.stats.blastBurn, kind: 'fire', ability });
    for (const m of this.mobs.near(x, z, r, o.y)) this.hit(m, dmg, ability, { knock: o.small ? 1 : 5, fromX: x, fromZ: z }); // (o.y: the blast's floor; default the floor there)
    this.fx.explosion(x, z, r, o.color);
    if (ability && !o.noProc) this.emit('explode', ability, { x, z, r, dmg, small: !!o.small });
    if (!o.small) {
      this.shake(0.18);
      sfx('boom', 0.06);
    }
    const shards = this.flags.shrapnel ?? 0;
    if (shards && !o.noShrapnel) {
      for (let i = 0; i < shards; i++) {
        this.combat.shoot({ x, z, y: 0.5, angle: rand(0, TAU), speed: 26, dmg: dmg * 0.3, range: 7, size: 0.7, color: '#cfcfcf', ability, kind: 'bullet' });
      }
    }
  }

  kill(m, ability) {
    if (m.dead) return;
    m.dead = true;
    this.net?.event('k', m.id);
    m.deathT = 0;
    this.kills++;
    sfx('kill', 0.04);
    this.fx.burst(m.x, 0.8, m.z, m.tier >= 2 ? '#ffd23f' : '#d8d2c8', m.tier >= 2 ? 40 : 6, m.tier >= 2 ? 8 : 4, 0.5);
    const def = m.def;
    if (this.diff.blast && m.tier <= 1 && (m.tier === 1 || (this.diff.blast > 1 && Math.random() < 1 / 12))) this.deathGrenade(m);
    this.pickups.dropY = m.y ?? 0; // loot lands on the floor the thug died on
    if (m.tier <= 1) {
      this.pickups.gem(m.x, m.z, Math.max(1, Math.round(m.xp)), m.y);
      const gc = def.gold * (m.tier === 1 ? 1 : 1);
      if (m.tier === 1) for (let i = 0; i < 5; i++) this.pickups.coin(m.x + rand(-1, 1), m.z + rand(-1, 1), 2, m.y);
      else if (Math.random() < gc) this.pickups.coin(m.x, m.z, 1, m.y);
      if (Math.random() < (m.tier === 1 ? 0.08 : 0.004)) this.pickups.special('heal', m.x, m.z, m.y);
      if (Math.random() < (m.tier === 1 ? 0.05 : 0.0012)) this.pickups.special('magnet', m.x, m.z, m.y);
      if (m.tier === 1 && Math.random() < 0.25) {
        const [x, z] = this.pickups.spot(m.x, m.z, m.y ?? 0, 1.4);
        this.dropChest(x, z, m.y ?? 0);
      }
    }
    if (m.tier === 2) {
      this.bossKills++;
      this.ui.banner(`${def.name} is down!`, 'Free level + loot');
      for (let i = 0; i < 12; i++) this.pickups.coin(m.x + rand(-2, 2), m.z + rand(-2, 2), 3, m.y);
      this.pickups.special('magnet', m.x + 1, m.z, m.y);
      this.addXp(this.xpNext - this.xp + 0.01, true);
      this.queue.push({ kind: 'item', minTier: 1, reason: `${def.name} dropped loot` });
      sfx('victory', 0.5);
    }
    if (m.raidBoss) this.raid.bossDown(m);
    else if (m.tier === 3) {
      this.titanKills++;
      const t = this.titans.find((tt) => tt.mob === m);
      if (t) {
        t.state = 'dead';
        this.world.altars[t.i].beam.material.opacity = 0;
      }
      for (let i = 0; i < 25; i++) this.pickups.coin(m.x + rand(-3, 3), m.z + rand(-3, 3), 4, m.y);
      // co-op: every hero rolls for their own set's piece; the loot card shows seat 0's roll
      const gear = !t ? null : this.seats.length === 1 ? this.rollGearDrop(t.i)
        : this.seats.map((s) => this.asSeat(s, () => this.seatSave(s, () => this.rollGearDrop(t.i))))[0];
      this.addXp(this.xpNext - this.xp + 0.01, true);
      // loot card: what the titan left (always shown, so you know the gear roll happened)
      this.ui.loot?.({ title: `${def.name} has fallen!`, gear, final: !!def.final, gold: def.final ? 100 : 140 });
      this.choiceHold = this.time + 2.5; // let the loot card show before the free level's cards
      if (def.final) {
        // the clear is banked now; the run goes on until you evacuate (or don't make it)
        this.clearedAt = this.time;
        if (this.seats.length === 1) Save.recordClear(this.hero.id, this.map.id, this.diffIndex);
        else for (const s of this.seats) this.seatSave(s, () => Save.recordClear(s.hero.id, this.map.id, this.diffIndex));
        this.contracts += 2; // two Contraband picks to gear up for the Feds
        this.pickups.market.open = true;
        this.toast('🚁 Get to the chopper (H on the minimap) to get out with a bonus. Or cash your 2 contracts at the Black Market ($) and see how long you last against the Feds.');
        sfx('victory');
        this.later(2.5, () => { if (!this.ended) this.evac = new Evac(this); });
      } else {
        this.contracts++;
        this.pickups.market.open = true;
        this.toast('📜 Contract complete! Take it to the Black Market ($ on the minimap) for Contraband.');
        for (let i = 0; i < 8; i++) this.pickups.coin(m.x + rand(-3, 3), m.z + rand(-3, 3), 5, m.y);
        sfx('victory');
      }
    }
    for (const it of this.allItems()) it.def.onKill?.(this, it, m);
    if (ability) this.emit('kill', ability, { m });
    const chain = this.flags.chainReaction ?? 0;
    if (chain && ability?.def?.tags?.includes('explosive') && m.tier < 2 && Math.random() < chain) {
      this.later(0.08, () => this.explode(m.x, m.z, 2.6, ability.stat('damage') * 0.5, ability, { noShrapnel: true }));
    }
  }

  /**
   * A Crime Titan died: maybe drop a missing piece of this hero's set for this map
   * (TITAN_DROPS). Returns {set, piece?, chance, missing[]} for the loot card.
   */
  rollGearDrop(titanIndex) {
    const rule = TITAN_DROPS[titanIndex];
    const set = this.hero.sets?.find((s) => s.map === this.map.id);
    if (!rule || !set) return null;
    const missing = rule.slots.map((i) => set.pieceList[i]).filter((p) => Save.gearTier(this.hero.id, p.id) < 0);
    // harder difficulties drop more often (Normal ×1 → Inferno ×3, capped at 100%)
    const chance = Math.min(1, rule.chance * (this.diff.gear ?? 1));
    const res = { set, chance, missing, piece: null };
    if (!missing.length || Math.random() >= chance) return res;
    const piece = pick(missing);
    Save.unlockGear(this.hero.id, piece.id);
    this.gearDrops.push(piece);
    res.piece = piece;
    res.missing = missing.filter((p) => p !== piece);
    sfx('levelup');
    return res;
  }

  /** Vendetta / Inferno: a dead thug drops a live grenade (a telegraphed blast you have to walk out of). */
  deathGrenade(m) {
    const r = m.tier === 1 ? 3.2 : 2.2, dmg = (m.dmg ?? 10) * (m.tier === 1 ? 1.4 : 1.1), x = m.x, z = m.z;
    this.telegraphs.add('circle', { x, z, r }, m.tier === 1 ? 1.3 : 1.1, (tt) => {
      this.hurtIn((p) => Math.abs(p.y - (tt.y ?? 0)) < 1.6 && this.telegraphs.constructor.contains(tt, p.x, p.z, p.radius * 0.6), dmg, null);
      this.fx.telegraphPop(tt);
      this.fx.explosion(x, z, r * 0.8, '#ff6a3a');
    });
  }

  hurtPlayer(amount, src, seat) {
    if (seat && seat !== this.seat) return this.asSeat(seat, () => this.hurtPlayer(amount, src));
    const p = this.player;
    if (p.dead || this.ended || this.evacuating || p.invulnT > 0) return;
    // shove maps (The Quarry): elites and bosses knock you back, maybe right off the edge
    if (this.map.shove && src && src.tier >= 1 && src.x != null && !src.dead) {
      const dx = p.x - src.x, dz = p.z - src.z, d = Math.hypot(dx, dz) || 1, k = src.tier >= 2 ? 15 : 10;
      p.kx = (dx / d) * k;
      p.kz = (dz / d) * k;
      this.fx.burstAt(p.x, p.y + 0.2, p.z, '#d8d2c8', 6, 3, 0.3, 0.7);
    }
    if (Math.random() < this.stats.dodge) {
      this.fx.number(p.x, 1.8, p.z, 'dodge', '#9ad8ff');
      for (const it of this.allItems()) it.def.onDodge?.(this, it, src);
      return;
    }
    let dmg = amount * (1 - this.stats.armor);
    for (const it of this.allItems()) if (it.def.onHurt) dmg = it.def.onHurt(this, it, dmg);
    if (p.shield > 0) {
      const a = Math.min(p.shield, dmg);
      p.shield -= a;
      dmg -= a;
    }
    const thorns = this.flags.thorns ?? 0;
    if (thorns && src && src.hp != null && !src.dead && amount > 0) this.hit(src, amount * thorns * this.stats.dmg, null, { noCrit: true, color: '#ffb0a0' });
    if (dmg <= 0) return;
    this.log.hurt(Math.min(dmg, p.hp), src);
    this.emit('hurt', null, { dmg, m: src?.hp != null ? src : null });
    p.hp -= dmg;
    p.hurtT = 1;
    this.fx.number(p.x, 1.9, p.z, dmg, '#ff5a5a');
    this.ui.hurtFlash();
    sfx('hurt', 0.15);
    if (p.hp <= 0) {
      p.hp = 0;
      p.dead = true;
      sfx('defeat');
      if (this.seats.length > 1) this.knockDown(this.seat);
      if (this.seats.every((s) => s.player.dead)) this.later(1.6, () => this.end('died'));
    }
  }

  /** Co-op: the active hero is down (dead flag set): thugs ignore it, it can't act, a teammate can revive it. */
  knockDown(seat) {
    const p = seat.player;
    p.downed = true;
    p.shield = 0;
    seat.reviveT = 0;
    seat.downs++;
    if (!p.reviveRing) {
      // a floor ring the size of the revive range, and a green arc that fills as a teammate revives
      const mat = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false });
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.RingGeometry(REVIVE_RANGE - 0.12, REVIVE_RANGE, 48), mat('#ff4a4a', 0.55));
      const bar = new THREE.Mesh(new THREE.RingGeometry(REVIVE_RANGE - 0.3, REVIVE_RANGE, 48), mat('#5dff9a', 0.85));
      bar.renderOrder = 2;
      g.add(base, bar);
      g.rotation.x = -Math.PI / 2;
      g.userData.bar = bar;
      this.scene.add(g);
      p.reviveRing = g;
    }
    p.reviveRing.visible = true;
    p.reviveRing.userData.bar.geometry.setDrawRange(0, 0);
    // lie down (heroes whose rig has no death pose of its own get tipped over)
    if (!p.model?.animator?.n?.hips && !p.model?.animator?.mixer) p.root.rotation.x = -1.3;
    p.pickupRing.visible = false;
    if (this.seats.some((s) => !s.player.dead)) this.toast(`💀 ${seat.hero.name} is down! Stand next to them for ${REVIVE_TIME}s to get them up.`);
  }

  /** Co-op: a living teammate standing in a downed hero's ring revives them; walking off drains the bar. */
  /** Co-op soft tether: damp the part of move `w` that takes `seat` further from the others' centre. */
  tether(seat, w) {
    const p = seat.player;
    let cx = 0, cz = 0, n = 0;
    for (const o of this.seats) if (o !== seat && !o.gone) { cx += o.player.x; cz += o.player.z; n++; }
    if (!n) return;
    const dx = p.x - cx / n, dz = p.z - cz / n, d = Math.hypot(dx, dz);
    if (d <= TETHER_SOFT) return;
    const ux = dx / d, uz = dz / d, along = w.x * ux + w.z * uz;
    if (along <= 0) return;
    const f = Math.min(1, (d - TETHER_SOFT) / (TETHER_HARD - TETHER_SOFT));
    w.x -= ux * along * f;
    w.z -= uz * along * f;
  }

  updateRevives(dt) {
    for (const s of this.seats) {
      const p = s.player;
      if (p.invulnT > 0) p.invulnT -= dt;
      if (!p.downed || s.left != null) continue; // online: a dropped guest can't be picked up
      const helper = this.seats.find((o) => o !== s && !o.player.dead
        && Math.hypot(o.player.x - p.x, o.player.z - p.z) < REVIVE_RANGE && Math.abs(o.player.y - p.y) < 2);
      s.reviveT = helper ? s.reviveT + dt : Math.max(0, s.reviveT - dt * 0.5);
      const ring = p.reviveRing;
      if (ring) {
        ring.position.set(p.x, p.ground + 0.07, p.z);
        ring.userData.bar.geometry.setDrawRange(0, 6 * Math.round(48 * Math.min(1, s.reviveT / REVIVE_TIME)));
      }
      if (s.reviveT >= REVIVE_TIME) this.revive(s);
    }
  }

  revive(seat) {
    const p = seat.player;
    if (!p.downed || this.ended) return;
    p.downed = false;
    p.dead = false;
    p.hp = Math.max(1, seat.stats.maxHp * REVIVE_HP);
    p.invulnT = REVIVE_INVULN;
    seat.reviveT = 0;
    seat.revives++;
    if (p.reviveRing) p.reviveRing.visible = false;
    p.root.rotation.x = 0;
    p.pickupRing.visible = true;
    this.fx.ring(p.x, p.z, 2.4, '#5dff9a', 0.6);
    sfx('levelup', 0.15);
    this.toast(`💚 ${seat.hero.name} is back up!`);
  }

  heal(v) {
    const p = this.player;
    if (p.dead) return;
    p.hp = Math.min(this.stats.maxHp, p.hp + v * (this.diff.heal ?? 1));
  }

  addGold(v, raw = false) {
    const g = raw ? v : Math.round(v * this.stats.goldGain * 10) / 10;
    this.gold += g;
    this.goldTotal += g;
  }

  addXp(v, raw = false) {
    this.xp += raw ? v : v * this.stats.xpGain;
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level++;
      this.xpNext = xpFor(this.level);
      // one shared pool: every seat levels together, each with its own bonus and card
      for (const seat of this.seats) {
        const lb = seat.levelBonus;
        lb.hp += 3;
        lb.dmg += 0.01;
        lb.luck += 1;
        const ls = seat.hero.levelStat;
        if (ls) lb.hero += ls.per;
        seat.player.hp += 3;
        (seat.stashOn ? seat.stashQ : seat.queue).push({ kind: 'level', reason: `Level ${this.level}!  +3 max HP, +1% damage, +1 luck${ls ? `, ${ls.text}` : ''}` });
      }
      sfx('levelup', 0.15);
      for (const seat of this.seats) this.fx.ring(seat.player.x, seat.player.z, 3, '#58c4ff', 0.5);
    }
  }

  /** A chest on the map. At most MAX_CHESTS at once: a new one pushes the oldest off (it crumbles). */
  dropChest(x, z, y = null) {
    const P = this.pickups;
    while (P.chests.length >= MAX_CHESTS) {
      let old = 0;
      for (let i = 1; i < P.chests.length; i++) if (P.chests[i].t > P.chests[old].t) old = i;
      const c = P.chests[old];
      this.fx.burst(c.x, 0.6, c.z, '#c8a060', 10, 3);
      P.scene.remove(c.mesh, c.label);
      P.chests.splice(old, 1);
    }
    return P.chest(x, z, y);
  }

  chestCost() {
    // every chest costs gold, so the price climbs gently: 20, 29, 40, 52, 66 ... ~200 by the 10th
    return Math.round((20 + 8 * this.chestsOpened + this.chestsOpened ** 2) * (1 - this.stats.chestDiscount));
  }

  tryOpenChest(c) {
    const cost = this.chestCost();
    if (this.gold < cost) {
      if (!c.warned || this.time - c.warned > 3) {
        c.warned = this.time;
        this.toast(`🔒 This chest costs ${cost} gold`);
      }
      return false;
    }
    this.gold -= cost;
    this.chestsOpened++;
    sfx('chest');
    this.fx.burst(c.x, 1, c.z, '#ffd23f', 24, 6);
    (this.seat.stashChest ? this.seat.stashQ : this.queue).push({ kind: 'item', minTier: 0, chest: true, reason: `Chest opened (${cost} gold)` });
    return true;
  }

  // ── choices (level-up / loot / black market) ───────────────
  offersFor(q) {
    if (q.kind === 'level') return levelOffers(this);
    if (q.kind === 'market') return contraOffers(this, 2);
    return itemOffers(this, 3, q.minTier ?? 0);
  }

  /** Spend a contract at the Black Market for one Contraband pick. */
  tryMarket() {
    if (this.contracts <= 0) return false;
    this.contracts--;
    sfx('chest');
    this.queue.push({ kind: 'market', reason: 'Black Market: supercharge one of your abilities. Contraband you already hold doubles up.' });
    return true;
  }

  /**
   * Stash Upgrades (per seat): on, level-up cards wait in seat.stashQ; off, any waiting ones come
   * up now. Online guests set theirs through the host ('stash' message).
   */
  setStash(seat, on, chest = false) {
    seat[chest ? 'stashChest' : 'stashOn'] = !!on;
    if (on) return;
    // switched off: that kind's waiting cards come up now, the other kind keeps waiting
    const out = seat.stashQ.filter((q) => !!q.chest === chest);
    if (!out.length) return;
    seat.stashQ = seat.stashQ.filter((q) => !!q.chest !== chest);
    seat.queue.push(...out);
  }
  /** Stashed cards by kind: {level, chest}. */
  stashCounts(seat) {
    const chest = seat.stashQ.filter((q) => q.chest).length;
    return { level: seat.stashQ.length - chest, chest };
  }
  /** Open every stashed level-up card: they come up back to back (no pick lock after the first). */
  burnStash(seat) {
    if (!seat.stashQ.length) return false;
    seat.queue.push(...seat.stashQ);
    seat.stashQ = [];
    return true;
  }
  /** The pick lock for a card set opening now: none if this hero just picked (the next card of a chain). */
  pickLock(seat) {
    const now = performance.now();
    return now - seat.lastPick < 400 ? 0 : now + PICK_LOCK_MS;
  }

  /** Solo: the seat whose card is up next (co-op uses openSeatChoices: everyone picks at once). */
  nextChoiceSeat() {
    if (this.seats.some((s) => s.choice)) return null;
    return this.seats.find((s) => s.queue.length && !s.player.dead) ?? null;
  }

  openNextChoice(seat = this.nextChoiceSeat()) {
    // solo: the one seat (co-op: openSeatChoices)
    this.useSeat(seat);
    const q = this.queue.shift();
    const cards = this.offersFor(q);
    this.choice = { ...q, cards, lockUntil: this.pickLock(seat) };
    this.paused = true;
    this.ui.showChoice(this.choice);
  }

  /**
   * Co-op: every seat with a pending card gets its own card set at once (downed heroes too);
   * the game stays paused until all of them have picked. Choice state lives on each seat
   * (seat.choice), and reroll / banish / choose take the seat they act for.
   */
  openSeatChoices() {
    let opened = false;
    for (const s of this.seats) {
      if (s.choice || !s.queue.length || (s.player.dead && !s.player.downed) || s.left != null) continue; // (online: a dropped guest picks nothing)
      this.asSeat(s, () => {
        const q = this.queue.shift();
        this.choice = { ...q, cards: this.offersFor(q), lockUntil: this.pickLock(s) };
      });
      opened = true;
    }
    if (!this.picking) return false;
    this.paused = true;
    if (opened) sfx('select', 0.05);
    this.ui.showChoices?.(this);
    return true;
  }

  /** Redraw the cards after a reroll / banish toggle. */
  refreshChoice(q) {
    if (this.seats.length > 1) this.ui.showChoices?.(this);
    else this.ui.showChoice(q);
  }

  reroll(free = false, seat) {
    if (seat && seat !== this.seat) return this.asSeat(seat, () => this.reroll(free, seat));
    if (!this.choice || (!free && this.rerolls <= 0) || this.choiceLocked()) return;
    if (!free) this.rerolls--;
    const q = this.choice;
    if (!free) this.log.push('reroll', { kind: q.kind, offered: q.cards.map((c) => this.log.card(c)) });
    q.cards = this.offersFor(q);
    q.banishing = false;
    this.refreshChoice(q);
  }

  /** Toggle banish mode: the next card clicked is banished instead of taken. */
  toggleBanish(seat) {
    if (seat && seat !== this.seat) return this.asSeat(seat, () => this.toggleBanish(seat));
    const q = this.choice;
    if (!q || this.choiceLocked()) return;
    if (this.banishes <= 0 && !q.banishing) return;
    q.banishing = !q.banishing;
    this.refreshChoice(q);
  }

  /** Remove a card's ability/item from every future offer this run, then reroll for free. */
  banish(card) {
    const kind = banishKind(card);
    if (!kind || this.banishes <= 0) return;
    this.banishes--;
    this.banished.add(banishId(card));
    this.log.push('banish', { kind: this.choice?.kind, card: this.log.card(card) });
    this.toast(`🚫 ${card.def?.name ?? card.ability.def.name} banished for this run`);
    sfx('select');
    this.reroll(true);
  }

  /** Cards can't be taken for a moment after they pop up (no accidental picks mid-fight). */
  choiceLocked() {
    return !!this.choice && performance.now() < (this.choice.lockUntil ?? 0);
  }

  choose(card, seat) {
    if (seat && seat !== this.seat) return this.asSeat(seat, () => this.choose(card, seat));
    if (this.choiceLocked()) return;
    if (card && this.choice?.banishing) return this.banish(card);
    this.log.pick(this.choice, card);
    if (!card) {
      this.addGold(10 + this.level * 2, true);
    } else if (card.type === 'newAbility') {
      this.addAbility(card.def);
    } else if (card.type === 'abilityUp') {
      card.ability.applyUpgrade(card.up, card.tier, card.gain);
      // Double Down (Jackpot): the same upgrade again, rolled fresh at the same rarity
      if (this.findItem('double_down') && card.ability.canOffer(card.up, card.tier)) card.ability.applyUpgrade(card.up, card.tier);
    } else if (card.type === 'item') {
      this.addItem(card.def, card.tier, card.gain);
    } else if (card.type === 'gold') {
      this.addGold(card.amount, true);
    }
    sfx('select');
    this.choice = null;
    this.seat.lastPick = performance.now();
    if (this.seats.length > 1) {
      // co-op: this hero's next card comes straight up; play resumes once every seat has picked
      if (this.time >= (this.choiceHold ?? 0) && this.openSeatChoices()) return;
      if (this.picking) return this.ui.showChoices?.(this);
      this.paused = false;
      this.ui.hideChoice();
      return;
    }
    this.paused = false;
    this.useSeat(this.seats[0]);
    this.ui.hideChoice();
  }

  // ── titans ────────────────────────────────────────────────
  titanCondText(t) {
    const c = t.cond, parts = [];
    if (c.level) parts.push({ ok: this.level >= c.level, text: `Reach level ${c.level}` });
    if (c.gold) parts.push({ ok: this.gold >= c.gold, text: `Bribe ${c.gold} gold` });
    if (c.bosses) parts.push({ ok: this.bossKills >= c.bosses, text: `Kill ${c.bosses} boss${c.bosses > 1 ? 'es' : ''}` });
    if (c.titans) parts.push({ ok: this.titanKills >= c.titans, text: `Defeat ${c.titans} Crime Titans` });
    return parts;
  }

  updateTitans(dt) {
    const p = this.player;
    for (const t of this.titans) {
      const altar = this.world.altars[t.i];
      if (t.state === 'locked' || t.state === 'ready') {
        const ok = this.titanCondText(t).every((c) => c.ok);
        if (ok && t.state === 'locked') {
          t.state = 'ready';
          this.toast(`🗿 ${t.def.name} can be summoned! Find the beam on the map.`);
        }
        if (!ok) t.state = 'locked';
        altar.beam.material.opacity = t.state === 'ready' ? 0.16 + Math.sin(this.time * 3) * 0.05 : 0;
        const inside = Math.hypot(p.x - t.pos[0], p.z - t.pos[1]) < 3;
        if (t.state === 'ready' && inside) {
          t.stand += dt;
          if (t.stand >= 1.5) this.summonTitan(t);
        } else {
          t.stand = Math.max(0, t.stand - dt * 2);
          if (inside && t.state === 'locked' && (!t.warned || this.time - t.warned > 4)) {
            t.warned = this.time;
            this.toast(`🗿 ${t.def.name}: ${this.titanCondText(t).filter((c) => !c.ok).map((c) => c.text).join(', ')}`);
          }
        }
        altar.fill.scale.setScalar(Math.max(0.001, t.stand / 1.5));
      }
    }
  }

  summonTitan(t) {
    if (t.cond.gold) this.gold -= t.cond.gold;
    t.state = 'active';
    t.stand = 0;
    this.world.altars[t.i].fill.scale.setScalar(0.001);
    this.world.altars[t.i].beam.material.opacity = 0.35;
    const a = Math.atan2(this.player.x - t.pos[0], this.player.z - t.pos[1]);
    t.mob = this.mobs.spawnBoss(t.boss, t.pos[0] - Math.sin(a) * 1, t.pos[1] - Math.cos(a) * 1, t);
    this.ui.banner(`${t.def.name}`, `CRIME TITAN — ${t.def.title}`, true);
    this.shake(0.5);
    sfx('titan');
  }

  // ── director ───────────────────────────────────────────────
  updateDirector(dt) {
    const tm = this.time / 60;
    const feds = this.time > this.cfg.duration;
    if (feds && !this.fedsArrived) {
      this.fedsArrived = true;
      this.ui.banner('THE FEDS HAVE ARRIVED', 'Everything hits harder every second. Finish the job!', true);
      sfx('titan');
    }
    const alive = this.mobs.alive;
    // co-op: more heroes, more thugs (both the spawn rate and how many it keeps alive)
    let co = this.seats.length > 1 ? this.coopScale().spawn : 1;
    // raids (Raid.director): busier than a map; none while the boss wakes or once it's down
    const rd = this.raid?.director();
    if (rd) { co *= rd.spawn; if (!rd.spawn) return; }
    const target = Math.min(this.mobs.cap, (18 + tm * 22) * this.diff.spawn * (feds ? 1.5 : 1) * co);
    const rate = (1.6 + tm * 1.15) * this.diff.spawn * (feds ? 2.5 : 1) * co;
    this.spawnAcc += dt * rate * (alive < target ? 1 : 0.1);
    const roster = this.map.roster.filter((r) => r.from <= tm);
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const r = weighted(roster);
      const elite = Math.random() < Math.min(0.12, (0.004 + tm * 0.0028) * (this.diff.elite ?? 1) * (rd?.elite ?? 1) + (rd?.eliteAdd ?? 0));
      const [x, z] = this.spawnPoint();
      const pack = !elite && Math.random() < 0.22 ? Math.floor(rand(3, 6)) : 1;
      for (let i = 0; i < pack; i++) this.mobs.spawn(r.mob, x + rand(-1.5, 1.5), z + rand(-1.5, 1.5), elite);
      if (elite && !this.seenElite) {
        this.seenElite = true;
        this.toast('💀 Elite thug (red ring): 7× HP, drops 10 gold and has a 25% chance to drop a chest');
      }
      this.spawnAcc -= pack - 1;
    }

    // encircling wave every minute
    if (this.time >= this.nextWave) {
      this.nextWave += rd?.waveEvery ?? 60;
      const r = roster[0];
      // raids: bigger waves (× the chaos), but never far past the thug cap
      let n = Math.min(70, Math.round((20 + tm * 4) * this.diff.spawn));
      if (rd) n = Math.max(0, Math.min(Math.round(n * rd.spawn), this.mobs.cap + 60 - alive));
      const p = this.focusSeat().player;
      for (const [x, z] of this.wavePoints(n, p)) this.mobs.spawn(r.mob, x, z, false);
      if (n) this.toast(`⚠️ They're surrounding you!`);
    }

    // bosses
    if (!this.bossWarn && this.time >= this.nextBoss - 30 && (!rd || rd.bosses)) {
      const [x, z] = pick(this.map.bossSpawns);
      this.bossWarn = { x, z, at: this.nextBoss };
      this.toast(`☠️ A boss arrives in 30s (check the minimap)`);
    }
    if (this.bossWarn && this.time >= this.bossWarn.at) {
      const id = pick(this.map.bosses);
      this.mobs.spawnBoss(id, this.bossWarn.x, this.bossWarn.z);
      this.ui.banner(BOSSES[id].name, `BOSS — ${BOSSES[id].title}`);
      sfx('warn');
      this.bossWarn = null;
      this.nextBoss += this.cfg.bossEvery * (this.diff.boss ?? 1);
    }

    // chests
    this.nextChest -= dt * this.stats.chestRate;
    if (this.nextChest <= 0) {
      this.nextChest = rand(...this.cfg.chestEvery);
      if (this.pickups.chests.length < 4) {
        const p = this.focusSeat().player;
        for (let tries = 0; tries < 10; tries++) {
          const a = rand(0, TAU), r = rand(22, 55);
          const x = clamp(p.x + Math.sin(a) * r, -this.world.half + 5, this.world.half - 5);
          const z = clamp(p.z + Math.cos(a) * r, -this.world.half + 5, this.world.half - 5);
          if (!this.world.freeAt(x, z, 2) && !(this.map.spawnTop && this.world.freeTopAt(x, z, 2))) continue;
          this.dropChest(x, z);
          this.toast('📦 A chest dropped somewhere nearby');
          break;
        }
      }
    }
  }

  // ── main loop ──────────────────────────────────────────────
  update(dt) {
    if (this.puppet) return this.puppet.update(dt); // online guest: no simulation, just the host's snapshots
    if (!this.paused && !this.ended && this.time >= (this.choiceHold ?? 0)) {
      if (this.seats.length > 1) this.openSeatChoices();
      else {
        const cs = this.nextChoiceSeat();
        if (cs) this.openNextChoice(cs);
      }
    }
    if (this.paused || this.ended) {
      this.input?.camLook?.(0); // drop tilt / zoom made while a menu was up
      this.updateCamera(0);
      return;
    }
    this.time += dt;
    const home = this.seats[0];
    for (const seat of this.seats) { this.useSeat(seat); this.updateVitals(dt); }
    this.useSeat(home);

    for (let i = this.timers.length - 1; i >= 0; i--) {
      const t = this.timers[i];
      t.t -= dt;
      if (t.t <= 0) {
        this.timers.splice(i, 1);
        this.asSeat(t.seat, t.fn);
      }
    }

    // camera-relative movement: forward = away from the camera (input drives seat 0 for now)
    this.steerCamera(this.input, dt);
    // other seats: their own input, 'mirror' (seat 0's stick and jump) or none (stand still)
    let mv0 = { x: 0, y: 0 }, jump0 = false;
    for (const seat of this.seats) {
      this.useSeat(seat);
      const p = this.player;
      const src = seat === home ? this.input : seat.input;
      const ctl = !!src && !p.dead;
      const mirror = src === 'mirror';
      const mv = !ctl ? { x: 0, y: 0 } : mirror ? mv0 : src.move();
      const sy = Math.sin(this.camYaw), cy = Math.cos(this.camYaw);
      const jump = ctl && (mirror ? jump0 : src.jump());
      if (seat === home) { mv0 = mv; jump0 = jump; }
      const w = { x: mv.x * cy - mv.y * sy, z: -mv.x * sy - mv.y * cy };
      if (this.seats.length > 1 && ctl) this.tether(seat, w);
      p.update(dt, w, jump);
    }
    if (this.seats.length > 1) this.updateRevives(dt);
    if (this.pet) this.asSeat(this.pet.seat, () => this.pet.update(dt));
    for (const seat of this.seats) { this.useSeat(seat); this.updateHero(dt); }
    this.useSeat(home);

    this.updateDirector(dt);
    this.updateTitans(dt);
    this.raid?.update(dt);
    this.mobs.update(dt);
    this.combat.update(dt);
    this.useSeat(home);
    this.telegraphs.update(dt);
    this.pickups.update(dt);
    this.evac?.update(dt);
    this.fx.update(dt);
    for (const seat of this.seats) this.asSeat(seat, () => this.log.update());
    this.updateCamera(dt);
  }

  /** Active seat: recompute stats, then regen + lifesteal payout. */
  updateVitals(dt) {
    this.stats = computeStats(this);
    const p = this.player;
    if (!p.dead) {
      const s = this.stats, hm = this.diff.heal ?? 1, leech = this.leech * hm, capped = Math.min(leech, s.maxHp * 0.06 * dt);
      const gain = s.regen * dt * hm + capped, room = s.maxHp - p.hp;
      p.hp = Math.min(s.maxHp, p.hp + gain);
      // Blood Money: healing you can't use (full HP, or over the per-second cap) tops up a shield
      if (s.overshield) {
        const over = leech - capped + Math.max(0, gain - room);
        if (over > 0) p.shield = Math.max(p.shield, Math.min(s.maxHp * 0.25, p.shield + over * 0.5));
      }
    }
  }

  /** Active seat: buffs, abilities, item ticks, resource meter and signature. */
  updateHero(dt) {
    const p = this.player;
    // buffs
    // buffs: {t, max, fx?, stats?(s, b), rate?, src?} — see computeStats
    for (const id in this.buffs) {
      const b = this.buffs[id];
      b.t -= dt;
      const col = b.fx ?? (id === 'frenzy' ? '#ff3b3b' : null);
      if (col && Math.random() < dt * 20) this.fx.burst(p.x, 0.5, p.z, col, 1, 2, 0.4, 0.7, -2);
      if (b.t <= 0) delete this.buffs[id];
    }

    // abilities
    if (!p.dead && !this.evacuating) {
      const power = this.buffs.frenzy?.power ?? 0;
      for (const a of this.abilities) {
        let rate = a.def.id === 'frenzy' ? 1 : a.def.id === 'pistol' ? 1 + power * 1.6 : 1 + power;
        for (const id in this.buffs) { const b = this.buffs[id]; if (b.rate && b.src !== a.def.id) rate += b.rate; }
        if (a.def.aura) { a.cd = 0; this.combat.aura(a); continue; }
        if (a.def.crew) {
          // always on: keep the crew at full size, and pulse 'fire' (pairings, set bonuses) every 4s
          a.cd = 0;
          a.def.fire(this, a, true);
          a.pulse = (a.pulse ?? 0.5) - dt;
          if (a.pulse <= 0) { a.pulse = 4; this.emit('fire', a, { tgt: true, x: p.x, z: p.z }); }
          continue;
        }
        if (a.cd > 0) {
          a.cd -= dt * rate;
          if (a.cd > 0) continue;
          a.cd = 0;
        }
        // off cooldown: look for a target ten times a second; `wait` = how long it has been ready
        a.wait += dt;
        a.poll -= dt;
        if (a.poll > 0) continue;
        a.poll = 0.1;
        const tgt = a.def.ready(this, a);
        if (!tgt || (Array.isArray(tgt) && !tgt.length)) continue;
        const r = a.def.fire(this, a, tgt);
        if (r === false) continue;
        this.emit('fire', a, { tgt, x: tgt?.x ?? tgt?.[0]?.x, z: tgt?.z ?? tgt?.[0]?.z });
        a.cdMax = a.stat('cooldown');
        a.cd = a.cdMax;
        a.refundLeft = a.cdMax * 0.5; // Contraband kill-refunds give back at most half a recharge per cast
        a.wait = 0;
      }
    }
    for (const it of this.allItems()) it.def.tick?.(this, it, dt);
    this.leech = 0;
    if (this.res) {
      const r = this.res;
      r.idle += dt;
      if (r.decay && r.idle > (r.decayDelay ?? 2) && !(this.hero.signature && this.sigReady() && Save.sigManual())) {
        r.value = Math.max(0, r.value - r.decay * dt); // a full meter waiting on a manual press doesn't drain
      }
      r.tick?.(this, dt);
      // signature move: on its own at a full meter (Auto), or on Y / F / ★ (Manual)
      // Manual: each seat's own input (seat 0: run.input; others: seat.input, bound per controller
      // in session 5; 'mirror' copies seat 0's press)
      const home = this.seat === this.seats[0], src = home ? this.input : this.seat.input;
      const press = src === 'mirror' ? this.sigPress0 : !!src?.signature?.();
      if (home) this.sigPress0 = press;
      if (this.hero.signature && this.sigReady() && (!Save.sigManual() || press)) this.useSignature();
    }
    // Stash Upgrades: G / Ⓧ opens the stashed cards (each seat's own input; 'mirror' seats don't)
    const src2 = this.seat === this.seats[0] ? this.input : this.seat.input;
    if (src2 !== 'mirror' && src2?.stash?.()) this.burnStash(this.seat);
  }

  /** Turn, tilt and zoom the camera from `input` (seat 0's, or an online guest's own); tilt / zoom are saved after a pause. */
  steerCamera(input, dt) {
    if (!input) return;
    this.camYaw += input.turn?.(dt) ?? 0;
    const l = input.camLook?.(dt);
    if (!l) return;
    const p0 = this.camPitch, z0 = this.camZoomU;
    if (l.reset) { this.camPitch = CAM_PITCH0; this.camZoomU = 1; }
    this.camPitch = clamp(this.camPitch + l.tilt, CAM_PITCH_MIN, CAM_PITCH_MAX);
    this.camZoomU = clamp(this.camZoomU * Math.exp(l.zoom), CAM_ZOOM_MIN, CAM_ZOOM_UMAX);
    if (this.camPitch !== p0 || this.camZoomU !== z0) this.camSaveT = 0.8;
    else if (this.camSaveT > 0 && (this.camSaveT -= dt) <= 0) Save.setCam({ pitch: this.camPitch, zoom: this.camZoomU });
  }

  updateCamera(dt) {
    const p = this.localSeat.player; // solo: the hero; co-op: frame every hero (downed ones too: someone has to get them up)
    let fx = p.x, fz = p.z, fy = p.ground + Math.max(0, p.y - p.ground) * 0.3;
    const couch = this.seats.length > 1 && !this.puppet; // an online guest follows its own hero
    let zoom = this.camZoomU, pitch = this.camPitch;
    if (couch) {
      const ps = this.seats.filter((s) => !s.gone).map((s) => s.player);
      fx = ps.reduce((a, q) => a + q.x, 0) / ps.length;
      fz = ps.reduce((a, q) => a + q.z, 0) / ps.length;
      fy = ps.reduce((a, q) => a + q.ground, 0) / ps.length;
      const spread = 2 * Math.max(...ps.map((q) => Math.hypot(q.x - fx, q.z - fz)));
      // what it takes to frame everyone (1 = the old default at CAM_SPREAD0); zooming in stops there
      const need = spread <= CAM_SPREAD0 ? Math.max(0.55, spread / CAM_SPREAD0) : Math.min(CAM_ZOOM_MAX, 1 + (spread - CAM_SPREAD0) * CAM_ZOOM_PER);
      zoom = Math.min(Math.max(zoom, need), Math.max(zoom, CAM_ZOOM_MAX));
      pitch = Math.max(pitch, CAM_PITCH_MIN_COOP);
      this.camFx ??= fx; this.camFz ??= fz;
      this.camFx += (fx - this.camFx) * Math.min(1, dt * 8);
      this.camFz += (fz - this.camFz) * Math.min(1, dt * 8);
      fx = this.camFx; fz = this.camFz;
    }
    this.camZoomS += (zoom - this.camZoomS) * Math.min(1, dt * (couch ? 3 : 10));
    this.camPitchS = (this.camPitchS ?? pitch) + (pitch - (this.camPitchS ?? pitch)) * Math.min(1, dt * 12);
    if (!dt) { this.camZoomS = zoom; this.camPitchS = pitch; } // paused / first frame: be there
    pitch = this.camPitchS;
    const k = this.camDist * this.camZoomS;
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 1.5);
    const s = this.shakeAmt;
    // follow the surface you're standing on, not every bit of jump height
    this.camY += (fy - this.camY) * Math.min(1, dt * 6);
    const sy = Math.sin(this.camYaw), cy = Math.cos(this.camYaw);
    // tilted low, aim higher and further ahead: the hero sits low in the frame, looking past them
    const low = clamp((CAM_PITCH0 - pitch) / (CAM_PITCH0 - CAM_PITCH_MIN), 0, 1);
    const ahead = 1.5 + 2.5 * low, ty = 0.8 + 1.0 * low + this.camY;
    const tx = fx - sy * ahead, tz = fz - cy * ahead;
    // keep the camera out of buildings and the ground: if it would sit inside one, tilt it up over
    // the roof (snaps up, eases back down); still blocked at the steepest tilt, slide it in toward the
    // hero's head. Walls between the camera and the hero are left to the see-through cutout.
    const want = CAM_DIST0 * k, w = this.world;
    const at = (pt) => [tx + sy * Math.cos(pt) * want, ty + Math.sin(pt) * want, tz + cy * Math.cos(pt) * want];
    let lift = 0, pull = 0;
    if (w) {
      for (let pt = pitch; ; pt = Math.min(CAM_PITCH_MAX, pt + 0.05)) {
        const [x, y, z] = at(pt);
        if (!w.camSolid(x, z, y)) { lift = pt - pitch; break; }
        if (pt >= CAM_PITCH_MAX) { lift = pt - pitch; pull = 1; break; }
      }
      this.camLift ??= 0;
      this.camLift += (lift - this.camLift) * (dt ? Math.min(1, dt * (lift > this.camLift ? 10 : 2.5)) : 1);
    }
    let [cx, cyy, cz] = at(pitch + (this.camLift ?? 0));
    if (pull) {
      const px = fx, py = this.camY + 1.6, pz = fz;
      for (let i = 1; i <= 16; i++) {
        const f = i / 16, x = cx + (px - cx) * f, y = cyy + (py - cyy) * f, z = cz + (pz - cz) * f;
        if (!w.camSolid(x, z, y) || i === 16) { pull = Math.min(f, 0.85); break; }
      }
      cx += (px - cx) * pull; cyy += (py - cyy) * pull; cz += (pz - cz) * pull;
    }
    this.camera.position.set(cx + rand(-s, s), cyy, cz + rand(-s, s));
    this.camera.lookAt(tx, ty, tz);
    // low angles see much further across the map: push the fog back a little (it's only uniforms)
    if (this.fogBase) {
      this.scene.fog.near = this.fogBase[0] + 12 * low;
      this.scene.fog.far = this.fogBase[1] + 30 * low;
    }
    // the cutout stays on seat 0 (always visible); zoomed out, it widens with the zoom
    setSeeThrough(this.camera, p.x, p.y + 1, p.z, k, p.ground, this.world.ceilAt(p.x, p.z, p.y + 0.3) < p.y + 8);
  }

  resize(aspect) {
    this.camera.aspect = aspect;
    // portrait phones: pull the camera back so you can see sideways
    this.camDist = aspect < 1 ? 1 + (1 - aspect) * 0.9 : 1;
    this.camera.updateProjectionMatrix();
  }

  // ── ending ─────────────────────────────────────────────────
  /** outcome: 'evac' (took the chopper) | 'died' | 'quit'. Clearing the map is what counts as a victory. */
  end(outcome = 'quit') {
    if (this.ended) return;
    this.ended = true;
    const victory = this.clearedAt != null;
    const evac = outcome === 'evac';
    const bonus = evac ? EVAC_BONUS : 1;
    const d = this.diff;
    const mins = this.time / 60;
    if (this.seats.length > 1) return this.endCoop(outcome, victory, evac, bonus);
    const heroXp = Math.round((this.kills * 0.5 + mins * 25 + this.bossKills * 60 + this.titanKills * 150 + (victory ? 300 : 0)) * d.heroXp * bonus * (1 + heroXpBonus(Save.acct('hero_training'))));
    const before = Save.hero(this.hero.id).level;
    const levels = Save.addHeroXp(this.hero.id, heroXp);
    Save.recordRun(this.hero.id, this.kills);
    const gear = this.gearDrops.map((piece) => ({ piece, set: piece.set }));
    const rep = Math.round(repForRun({ minutes: mins, bossKills: this.bossKills, titanKills: this.titanKills, victory, diffIndex: this.diffIndex }) * bonus);
    Save.addRep(rep);
    this.log.save(outcome);
    this.result = { victory, outcome, evac, overtime: victory ? this.time - this.clearedAt : 0, rep, heroXp, levels, before, after: before + levels, gear, time: this.time, kills: this.kills, level: this.level, gold: Math.round(this.goldTotal), dmgBy: this.dmgBy, overBy: this.overBy };
    this.raid?.onEnd(this.result);
    this.ui.showEnd(this.result, this);
  }

  /**
   * Co-op ending: every seat's hero gets its own hero XP, run count, gear drops and run log,
   * written to that hero's save entry (dev-added seats: their in-memory profile, nothing
   * written, no run log). Rep is account-wide, so it's paid once per save profile.
   */
  endCoop(outcome, victory, evac, bonus) {
    const d = this.diff;
    const mins = this.time / 60;
    const rep = Math.round(repForRun({ minutes: mins, bossKills: this.bossKills, titanKills: this.titanKills, victory, diffIndex: this.diffIndex }) * bonus);
    const paid = new Set();
    const seats = this.seats.map((seat) => this.asSeat(seat, () => this.seatSave(seat, () => {
      const id = this.hero.id;
      const heroXp = Math.round((this.kills * 0.5 + mins * 25 + this.bossKills * 60 + this.titanKills * 150 + (victory ? 300 : 0)) * d.heroXp * bonus * (1 + heroXpBonus(Save.acct('hero_training'))));
      const before = Save.hero(id).level;
      const levels = Save.addHeroXp(id, heroXp);
      Save.recordRun(id, this.kills);
      const gear = this.gearDrops.map((piece) => ({ piece, set: piece.set }));
      const profile = seat.profile ?? 'real';
      const gotRep = !paid.has(profile);
      if (gotRep) { paid.add(profile); Save.addRep(rep); }
      // the real save keeps a run log per hero; a dev seat's is built but not stored
      if (seat.profile) { try { seat.lastLog = this.log.build(outcome); } catch { /* dev only */ } } else this.log.save(outcome);
      return {
        seat: seat.index, hero: seat.hero, heroXp, levels, before, after: before + levels, gear, rep: gotRep ? rep : 0,
        dmgBy: seat.dmgBy, overBy: seat.overBy, downs: seat.downs, revives: seat.revives, down: !!seat.player.dead, dev: !!seat.profile,
      };
    })));
    const s0 = seats[0];
    this.result = {
      victory, outcome, evac, overtime: victory ? this.time - this.clearedAt : 0, rep: s0.rep, heroXp: s0.heroXp, levels: s0.levels, before: s0.before, after: s0.after,
      gear: s0.gear, time: this.time, kills: this.kills, level: this.level, gold: Math.round(this.goldTotal), dmgBy: s0.dmgBy, overBy: s0.overBy, seats,
    };
    for (const s of this.seats) s.choice = null;
    this.raid?.onEnd(this.result);
    this.net?.sendEnd(this.result); // online host: each guest gets its summary and its profile back
    this.ui.hideChoice();
    this.ui.showEnd(this.result, this);
  }

  dispose() {
    this.combat.dispose();
    this.mobs.dispose();
    this.pickups.dispose();
    this.fx.dispose();
    this.telegraphs.dispose();
    for (const s of this.seats) {
      s.player.dispose?.();
      const ring = s.player.reviveRing;
      if (ring) { this.scene.remove(ring); ring.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); }
    }
    this.pet?.dispose();
    this.evac?.dispose();
    this.world.dispose();
  }
}
seatAccessors(Run);
