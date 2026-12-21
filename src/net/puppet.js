/**
 * Online co-op, guest side: the puppet run (docs/coop-phase2.md, session 3).
 *
 * A real Run (same map, world, scene, camera, HUD, a seat + Player model per hero) whose
 * update() is replaced by Puppet.update: no director, mob AI, damage, pickups, XP or
 * gameplay randomness. It draws the host's snapshots ~100 ms behind on a jitter buffer
 * (entities by id, interpolated between the two frames around the play clock), plays the
 * one-shot events when the play clock reaches their snapshot, drives the HUD from the
 * guest's own seat, sends the guest's controls and picks, and saves the end summary.
 *
 * Snapshots are only stored when they arrive (onSnap); every mesh is made in update(),
 * so a host simulating with a seeded Math.random in the same page (the net smoke) is
 * never disturbed by the puppet.
 */
import * as THREE from 'three';
import { Run, PICK_LOCK_MS, REVIVE_TIME } from '../game/run.js';
import { heroById } from '../heroes/index.js';
import { mapById } from '../data/maps.js';
import { MOBS, BOSSES } from '../data/mobs.js';
import { itemById } from '../data/items.js';
import { AbilityInst } from '../game/stats.js';
import { Evac } from '../game/evac.js';
import { createHeroModel, mobGeometry, propGeometry, MATS } from '../assets/models.js';
import { storeRunLog } from '../game/runlog.js';
import { Save } from '../save.js';
import { sfx, silenceSfx, sfxSilenced } from '../audio.js';
import { heroXpBonus, repForRun } from '../data/account.js';
import { TAU } from '../util.js';
import { SEAT_F, MOB_F } from './snapshot.js';
import { TELE_LOOKS } from '../game/telegraphs.js';

const DELAY = 0.1; // seconds behind the newest snapshot
const SNAP_DIST = 2; // prediction off by more than this (m): jump there instead of smoothing
const SMOOTH = 10; // 1/s: how fast a small prediction correction fades out
const HIST_MAX = 240; // input frames kept for replay (4 s at 60 fps)
const SEND_RATE = 30; // input messages per second
const TELE_SHAPES = ['circle', 'donut', 'cone', 'line'];
const GEM_COLORS = [[1, '#58c4ff'], [5, '#4fe07a'], [20, '#c06cff'], [80, '#ff9a1f']];
const SLOTS0 = () => ({ ring: [], title: [], rep: [], stash: [] });
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();

const lerp = (a, b, k) => a + (b - a) * k;
/** Angles in 1/256 turns (they may have wrapped past 0–255): the short way round, in radians. */
const ang = (a, b, k) => {
  const A = ((a % 256) + 256) % 256, B = ((b % 256) + 256) % 256;
  let d = B - A;
  if (d > 128) d -= 256; else if (d < -128) d += 256;
  return ((A + d * k) / 256) * TAU;
};
/** A blank in-memory save: the puppet's seats are built from it (no talents, pet or goons of the guest's own). */
const blankProfile = () => ({ v: 3, heroes: {}, clears: {}, rep: 0, repTotal: 0, account: {}, settings: { sfx: 0, music: 0, shake: false } });
const copyTable = (map) => { const o = new Map(); for (const [id, e] of map) o.set(id, { st: e.st, dy: e.dy.slice() }); return o; };

export class Puppet {
  /**
   * Build the puppet run for `guest` (a NetGuest that has heard `begin`).
   * opts: input (Input, or null when a bot drives the guest), ui (the HUD api),
   * headless (no sfx), saveProfile (smoke: save the end summary into this in-memory
   * profile instead of the real save), storeLog (keep the run log in this browser).
   */
  static create(guest, { input = null, ui, headless = false, saveProfile = null, storeLog = true } = {}) {
    const b = guest.begin;
    const restore = Save.sandbox(blankProfile());
    let run;
    try {
      run = new Run({ hero: heroById(b.seats[0].heroId), map: mapById(b.map), diff: b.diff, input, ui });
      for (const s of b.seats.slice(1)) run.addSeat(heroById(s.heroId));
    } finally { restore(); }
    run.localIndex = guest.seat ?? 0;
    run.useSeat(run.localSeat);
    run.puppet = new Puppet(run, guest, { input, headless, saveProfile, storeLog });
    return run;
  }

  constructor(run, guest, { input, headless, saveProfile, storeLog }) {
    Object.assign(this, { run, guest, input, headless, saveProfile, storeLog });
    this.frames = [];
    this.playT = null;
    this.clock = 0;
    this.mobById = new Map();
    this.teleById = new Map();
    this.objById = new Map();
    this.pickById = new Map();
    this.shots = []; this.eshots = []; this.lobs = [];
    this.shotById = new Map();
    this.flying = new Map(); // pickup id -> {x, z, y, sp}: gems / coins flying to a hero
    this.sendT = 0;
    this.choiceKey = '';
    this.lockUntil = 0;
    this.pending = null;
    this.lockMs = PICK_LOCK_MS; // the host's pick lock (the smoke sets 0)
    this.stats = { frames: 0, events: 0, played: 0, byCode: {}, errors: 0, maxBehind: 0, starved: 0, picks: 0, choices: 0 };
    this.onQuit = null;
    this.ended = false;
    // client-side prediction of my own hero (see predict / reconcile)
    this.pred = null; // {x, z}: where my inputs put me; the model is drawn at pred + off
    this.off = { x: 0, z: 0 };
    this.hist = []; // [{q, dt, x, z, y}]: my moves since the host's last ack
    this.jumps = 0;
    this.speed = 0; // my hero's move speed (seat slow JSON sp)
    this.predictOn = true; // dev: thugrats.net.predict(false) to feel the difference
    this.pstats = { corr: 0, sum: 0, max: 0, snaps: 0, over: 0 };
    guest.puppet = this;
    // the run's own end() (pause → Quit) leaves; the host's summary arrives through finish()
    run.end = () => { if (!run.ended) { run.ended = true; if (!this.ended) guest.t.send('quit', {}, guest.hostId); this.onQuit?.(); } }; // the host downs my seat
    run.chestCost = () => this.guest.dec.run?.cc ?? 0;
    for (const s of run.seats) { s.choice = null; s.queue = []; }
    if (guest.end) queueMicrotask(() => this.finish(guest.end));
  }

  get local() { return this.run.localSeat; }

  /** A decoded snapshot arrived (NetGuest): keep a copy for the jitter buffer. */
  onSnap(msg, events) {
    const st = this.guest.dec.state, rate = this.guest.begin?.rate ?? 15;
    this.frames.push({
      t: msg.q / rate, q: msg.q, run: st.run.get(0)?.dy.slice() ?? null,
      seats: copyTable(st.seats), mobs: copyTable(st.mobs), pickups: copyTable(st.pickups), tele: copyTable(st.tele), objs: copyTable(st.objs),
      ev: events, played: false,
    });
    if (this.frames.length > 40) this.frames.shift();
    this.stats.frames++;
    if (msg.c) this.cds = { at: this.clock, c: msg.c };
    if (msg.d) this.meters = msg.d;
    this.reconcile(msg.k?.[this.run.localIndex], st.seats.get(this.run.localIndex));
    this.stats.events += events.length;
  }

  update(dt) {
    const run = this.run;
    this.clock += dt;
    this.sendInput(dt);
    const F = this.frames;
    if (F.length) {
      // the play clock: DELAY behind the newest snapshot, nudged gently so jitter doesn't show
      const target = F[F.length - 1].t - DELAY;
      if (this.playT == null || Math.abs(target - this.playT) > 0.5) this.playT = target;
      else { this.playT += dt; this.playT += (target - this.playT) * Math.min(1, dt * 2); }
      this.stats.maxBehind = Math.max(this.stats.maxBehind, F[F.length - 1].t - this.playT);
      let ia = 0;
      for (let i = 0; i < F.length; i++) if (F[i].t <= this.playT) ia = i;
      if (ia > 0) F.splice(0, ia); // keep the frame we're leaving from
      const A = F[0], B = F[1] ?? F[0];
      this.shown = { a: A.q, b: B.q };
      if (!F[1] && this.playT > A.t) this.stats.starved++;
      const k = B === A ? 1 : Math.max(0, Math.min(1, (this.playT - A.t) / (B.t - A.t)));
      for (const f of F) {
        if (f.played || f.t > this.playT + 1e-6) continue;
        f.played = true;
        for (const e of f.ev) this.play(e);
      }
      this.applyRun(A, B, k);
      this.applySeats(A, B, k, dt);
      this.applyMobs(A, B, k, dt);
      this.applyPickups(A, B, k, dt);
      this.applyTele(B);
      this.applyObjs(A, B, k, dt);
    }
    this.flyShots(dt);
    this.applyChoice();
    this.syncStash(dt);
    run.telegraphs.update(dt);
    run.fx.update(dt);
    if (run.paused || run.ended) this.input?.camLook?.(0);
    else run.steerCamera(this.input, dt);
    run.useSeat(this.local);
    run.updateCamera(dt);
  }

  // ── controls ──────────────────────────────────────────────
  sendInput(dt) {
    const inp = this.input, g = this.guest;
    if (!inp || this.ended || this.run.ended) return;
    const picking = !!g.choice();
    if (!picking && inp.jump()) g.press('a');
    if (!picking && inp.signature?.()) g.press('y');
    if (!picking && inp.stash?.()) g.press('x'); // Stash Upgrades: open the stashed cards
    this.sendT += dt;
    const mv = picking || this.run.paused ? { x: 0, y: 0 } : inp.move();
    const sy = Math.sin(this.run.camYaw), cy = Math.cos(this.run.camYaw);
    const wx = mv.x * cy - mv.y * sy, wz = -mv.x * sy - mv.y * cy; // world space, as the host expects
    // 30/s, or at once when the stick changes (start / stop / turn), so the host hears it a frame sooner
    const changed = Math.abs(wx - g.wx) + Math.abs(wz - g.wz) > 0.15 || g.cnt[0] !== this.sentA;
    if (this.sendT < 1 / SEND_RATE && !(changed && this.sendT >= 0.012)) return;
    this.sendT = 0;
    this.sentA = g.cnt[0];
    g.input(wx, wz);
  }

  // ── run-wide state, titans, evac ───────────────────────────
  applyRun(A, B, k) {
    const r = this.run, a = A.run, b = B.run ?? a;
    if (b) {
      r.time = lerp(a?.[0] ?? b[0], b[0], k) / 10;
      [, r.level, r.xp, r.xpNext, r.gold, r.kills, r.contracts] = b;
    }
    const R = this.guest.dec.run;
    if (!R) return;
    r.fedsArrived = !!R.fed;
    r.nextWave = R.nw;
    r.bossKills = R.bk ?? r.bossKills;
    r.bossWarn = R.bw ? { x: R.bw[0] / 100, z: R.bw[1] / 100, at: R.bw[2] } : null;
    r.clearedAt = R.cl;
    if (R.rd && r.raid) r.raid.fromNet(R.rd);
    r.titanKills = 0;
    (R.ti ?? []).forEach(([state, stand], i) => {
      const t = r.titans[i];
      if (!t) return;
      t.state = state;
      t.stand = stand / 10;
      if (state === 'dead') r.titanKills++;
      const altar = r.world.altars?.[t.i];
      if (!altar) return;
      altar.beam.material.opacity = state === 'ready' ? 0.16 + Math.sin(r.time * 3) * 0.05 : state === 'active' ? 0.35 : 0;
      altar.fill.scale.setScalar(Math.max(0.001, t.stand / 1.5));
    });
    if (R.ev && !r.evac) {
      const mute = sfxSilenced();
      silenceSfx(true); // the host's own 'titan' sound arrives as an event
      let ev;
      try { ev = r.evac = new Evac(r); } finally { silenceSfx(mute); }
      [ev.x, ev.z] = [R.ev[1] / 100, R.ev[2] / 100];
      for (const o of [ev.pad, ev.fill, ev.beam, ev.heli, ev.sign]) o.position.set(ev.x, o.position.y, ev.z);
    }
    if (r.evac && R.ev) this.updateEvac(r.evac, R.ev);
    if (R.evq && !r.evacuating) {
      r.evacuating = true;
      for (const { player: p } of r.seats) { p.root.visible = false; p.shadow.visible = false; p.pickupRing.visible = false; }
    }
  }

  /** The chopper as the host has it (state, boarding), animated here. */
  updateEvac(ev, [state, , , board]) {
    const dt = 1 / 60;
    if (state !== ev.state && state === 'leaving') ev.leftAt = ev.t;
    ev.t += dt;
    ev.state = state;
    ev.board = board / 10;
    ev.rotor.rotation.y += dt * (state === 'gone' ? 0 : 22);
    ev.tail.rotation.x += dt * 30;
    if (state === 'inbound') {
      const e = 1 - Math.pow(1 - Math.min(1, ev.t / 9), 3);
      ev.heli.position.y = 26 * (1 - e);
      ev.sign.userData.set(`EVAC ${Math.max(1, Math.ceil(9 - ev.t))}`, '#f2c037');
    } else if (state === 'landed' || state === 'boarding') {
      ev.heli.position.y = 0;
      ev.sign.userData.set('EVAC', '#5dff9a');
      ev.fill.scale.setScalar(Math.max(0.001, ev.board / 3));
    } else {
      const u = ev.t - (ev.leftAt ?? ev.t);
      ev.heli.position.y = u * u * 3;
      ev.fill.visible = false;
      ev.sign.visible = false;
    }
    ev.beam.material.opacity = ev.landed ? 0.12 + Math.sin(ev.t * 3) * 0.05 : 0.06;
  }

  // ── heroes ────────────────────────────────────────────────
  applySeats(A, B, k, dt) {
    const r = this.run;
    for (const s of r.seats) {
      const e = B.seats.get(s.index);
      if (!e) continue;
      const a = A.seats.get(s.index) ?? e, p = s.player, d = e.dy;
      const f = d[7];
      const mine = s === this.local && this.predictable(f);
      if (!mine) {
        if (s === this.local) this.pred = null;
        p.x = lerp(a.dy[0], d[0], k) / 100;
        p.z = lerp(a.dy[1], d[1], k) / 100;
        p.y = lerp(a.dy[2], d[2], k) / 100;
        p.facing = ang(a.dy[3], d[3], k);
        p.moveFacing = ang(d[10], d[10], 1);
      }
      // move speed (the fast row: it changes with Wheels' Momentum, Nitro, buffs): the newest one, for prediction
      const spd = this.guest.dec.state.seats.get(s.index)?.dy[11] ?? d[11];
      if (spd) { s.stats.speed = spd / 100; if (s === this.local) this.speed = s.stats.speed; }
      if (s === this.local && d[4] < p.hp - 0.5 && !p.dead && this.frames.length) { r.ui.hurtFlash?.(); p.hurtT = 1; }
      p.hp = d[4];
      s.stats.maxHp = d[5] || s.stats.maxHp;
      p.shield = d[6];
      if (f & SEAT_F.aiming) p.aimT = Math.max(p.aimT, 0.05);
      if (mine) this.predict(dt, s, f & SEAT_F.aiming ? ang(a.dy[3], d[3], k) : null);
      else {
        p.moving = !!(f & SEAT_F.moving);
        p.grounded = !!(f & SEAT_F.grounded);
        p.ground = p.grounded ? p.y : r.world.groundAt(p.x, p.z, p.y);
      }
      const gone = !!(f & SEAT_F.gone);
      if (gone !== !!s.gone) { s.gone = gone; p.root.visible = p.shadow.visible = !gone; if (p.reviveRing) p.reviveRing.visible = false; }
      const downed = !!(f & SEAT_F.downed);
      if (downed && !p.downed) this.knockDown(s);
      if (!downed && p.downed) this.revive(s);
      p.dead = !!(f & SEAT_F.dead);
      s.reviveT = d[8] / 100;
      if (p.reviveRing?.visible) {
        p.reviveRing.position.set(p.x, p.ground + 0.07, p.z);
        p.reviveRing.userData.bar.geometry.setDrawRange(0, 6 * Math.round(48 * Math.min(1, s.reviveT / REVIVE_TIME)));
      }
      if (s.res) s.res.value = d[9];
      p.aimT -= dt;
      p.recoil = Math.max(0, p.recoil - dt * 6);
      p.hurtT = Math.max(0, p.hurtT - dt * 3);
      r.asSeat(s, () => p.pose(dt, p.moving ? 1 : 0));
      this.syncSlow(s);
      this.syncLive(s);
    }
  }

  /** Abilities, items, rerolls / banishes from the seat's slow JSON (only rebuilt when it changes). */
  syncSlow(s) {
    const S = this.guest.dec.seat[s.index];
    if (!S || S === s.netSlow) return;
    s.netSlow = S;
    this.run.asSeat(s, () => {
      const old = new Map(s.abilities.map((a) => [a.def.id, a]));
      s.abilities = (S.a ?? []).map(([id, lvl]) => {
        const def = s.hero.abilities.find((x) => x.id === id);
        if (!def) return null;
        const a = old.get(id) ?? new AbilityInst(def, this.run);
        a.level = lvl;
        return a;
      }).filter(Boolean);
      s.items = SLOTS0();
      for (const [id, tier, level, slot] of S.it ?? []) {
        const def = itemById(id);
        if (def && s.items[slot]) s.items[slot].push({ def, power: 0, level, tier, net: true });
      }
      s.abilItems = Object.values(s.items).flat().filter((i) => i.def.abil);
      s.rerolls = S.rr ?? s.rerolls;
      s.banishes = S.bn ?? s.banishes;
      s.downs = S.dn ?? s.downs;
    });
  }

  /** Cooldown sweeps (msg.c, ~5/s, counted down here in between), damage meter and item power (msg.d, ~1/s). */
  syncLive(s) {
    const c = this.cds?.c?.[s.index];
    if (c) {
      const el = this.clock - this.cds.at;
      s.abilities.forEach((a, i) => { if (c[i]) { a.cdMax = c[i][1] / 10 || a.cdMax; a.cd = Math.max(0, c[i][0] / 10 - el); } });
    }
    const m = this.meters?.[s.index];
    if (m && m !== s.netMeter) {
      s.netMeter = m;
      s.dmgBy = { ...m.d };
      s.overBy = { ...m.o };
      if (s === this.local) { this.run.dmgBy = s.dmgBy; this.run.overBy = s.overBy; }
      Object.values(s.items).flat().forEach((it, i) => { if (m.p?.[i] != null) { it.power = m.p[i]; it.net = false; } });
    }
  }

  // ── client-side prediction (my hero) ──────────────────────
  /** Predict while I'm up and walking (not downed, dead, gone or boarding the chopper). */
  predictable(f) {
    return this.predictOn && !(f & (SEAT_F.dead | SEAT_F.downed | SEAT_F.gone)) && !this.run.evacuating && !this.ended && this.speed > 0;
  }

  /**
   * Move my hero now with the move I last sent (exactly what the host applies), through the same
   * Player.move (world solids, ramps, decks, jump). The host's later word comes in reconcile().
   */
  predict(dt, s, aimFacing) {
    const p = s.player, g = this.guest, r = this.run;
    if (!this.pred) {
      const e = this.guest.dec.state.seats.get(s.index);
      this.pred = { x: e.dy[0] / 100, z: e.dy[1] / 100 };
      p.y = e.dy[2] / 100; p.vy = 0;
      this.off = { x: 0, z: 0 };
      this.hist = [];
      this.jumps = g.cnt[0];
    }
    const w = { x: g.wx, z: g.wz };
    const jump = g.cnt[0] > this.jumps;
    this.jumps = g.cnt[0];
    if (r.seats.length > 1) r.tether(s, w); // the host damps it too
    this.hist.push({ q: g.q - 1, dt, x: w.x, z: w.z, y: p.y });
    if (this.hist.length > HIST_MAX) this.hist.shift();
    p.x = this.pred.x; p.z = this.pred.z;
    const aimT = p.aimT;
    p.aimT = 0;
    s.stats.speed = this.speed;
    r.asSeat(s, () => p.move(dt, w, jump, !this.headless));
    p.aimT = aimT;
    if (aimFacing != null) p.facing = aimFacing; // shooting: face where the host aims
    this.pred.x = p.x; this.pred.z = p.z;
    const fade = Math.exp(-SMOOTH * dt);
    this.off.x *= fade; this.off.z *= fade;
    p.x += this.off.x; p.z += this.off.z; // drawn (and followed by the camera) here
  }

  /**
   * A snapshot with the host's ack [q, ms] for my input: start again from where the host had my
   * hero, replay what the host hasn't applied yet, and fade the difference out (or jump if far off).
   */
  reconcile(ack, e) {
    if (!this.pred || !Array.isArray(ack) || !e) return;
    const [aq, ams] = ack, H = this.hist;
    while (H.length && H[0].q < aq) H.shift();
    const o = { x: e.dy[0] / 100, z: e.dy[1] / 100 }, p = this.local.player, W = this.run.world, sp = this.speed;
    let skip = Math.max(0, ams / 1000); // the host has applied input aq for this long already
    for (const h of H) {
      let dt = h.dt;
      if (h.q === aq && skip > 0) { const cut = Math.min(dt, skip); skip -= cut; dt -= cut; if (dt <= 0) continue; }
      if (Math.hypot(h.x, h.z) > 0.05) { o.x += h.x * sp * dt; o.z += h.z * sp * dt; }
      W.collide(o, p.radius, h.y);
    }
    const dx = this.pred.x + this.off.x - o.x, dz = this.pred.z + this.off.z - o.z, err = Math.hypot(dx, dz);
    const ps = this.pstats;
    ps.corr++; ps.sum += err; ps.max = Math.max(ps.max, err);
    if (err > 0.5) ps.over++;
    this.pred.x = o.x; this.pred.z = o.z;
    if (err > SNAP_DIST) { this.off = { x: 0, z: 0 }; ps.snaps++; } else this.off = { x: dx, z: dz };
    const hy = e.dy[2] / 100;
    if (Math.abs(p.y - hy) > SNAP_DIST || ((e.dy[7] & SEAT_F.grounded) && p.grounded && Math.abs(p.y - hy) > 0.3)) { p.y = hy; p.vy = 0; }
  }

  knockDown(s) {
    const r = this.run, toast = r.toast;
    r.toast = () => {}; // the host's toast arrives as an event
    try { r.knockDown(s); } finally { r.toast = toast; }
    s.downs--; // counted from the snapshot (dn)
  }

  revive(s) {
    const p = s.player;
    p.downed = false;
    if (p.reviveRing) p.reviveRing.visible = false;
    p.root.rotation.x = 0;
    p.pickupRing.visible = true;
    this.run.fx.ring(p.x, p.z, 2.4, '#5dff9a', 0.6);
  }

  // ── thugs ─────────────────────────────────────────────────
  makeMob(id, e) {
    const r = this.run, type = this.guest.dec.str(e.st[0]), tier = e.st[1];
    const def = tier >= 2 ? BOSSES[type] : MOBS[type];
    if (!def) return null;
    const sc = r.mobScale(tier >= 2), d = e.dy;
    const m = r.mobs.make({
      def, typeId: type, tier, x: d[0] / 100, z: d[1] / 100, hp: def.raid ? r.raid?.bossMaxHp() ?? 1 : def.hp * sc.hp * (tier === 1 ? 7 : 1), dmg: 0, speed: def.speed,
      radius: def.radius * (tier === 1 ? 1.45 : 1), scale: e.st[2] / 100, xp: 0,
    });
    m.id = id;
    m.st = e.st;
    m.spawnT = 0;
    if (tier >= 2) {
      m.boss = def;
      m.mesh = new THREE.Mesh(mobGeometry(def.model), MATS.flat);
      m.mesh.scale.setScalar(def.scale);
      r.scene.add(m.mesh);
    }
    this.mobById.set(id, m);
    return m;
  }

  dropMob(id, m) {
    const list = this.run.mobs.list, i = list.indexOf(m);
    if (i >= 0) { list[i] = list[list.length - 1]; list.pop(); }
    if (m.mesh) this.run.scene.remove(m.mesh);
    this.mobById.delete(id);
  }

  applyMobs(A, B, k, dt) {
    for (const [id, m] of this.mobById) if (!B.mobs.has(id) || B.mobs.get(id).st !== m.st) this.dropMob(id, m);
    for (const [id, e] of B.mobs) {
      const m = this.mobById.get(id) ?? this.makeMob(id, e);
      if (!m) continue;
      const a = A.mobs.get(id) ?? e, d = e.dy;
      const x = lerp(a.dy[0], d[0], k) / 100, z = lerp(a.dy[1], d[1], k) / 100;
      if (dt > 0 && m.spawnT > 0) { m.vx = (x - m.x) / dt; m.vz = (z - m.z) / dt; }
      m.x = x; m.z = z;
      m.y = lerp(a.dy[2], d[2], k) / 100;
      m.gy = m.y;
      m.facing = ang(a.dy[3], d[3], k);
      if (Math.hypot(m.vx, m.vz) > 0.2) m.phase += dt * 9;
      m.spawnT = Math.min(1, m.spawnT + dt * 2.5);
      const f = d[5];
      m.burnT = f & MOB_F.burn ? 1 : 0;
      m.rootT = f & MOB_F.root ? 1 : 0;
      m.slowT = f & MOB_F.slow ? 1 : 0;
      m.fear = !!(f & MOB_F.fear);
      m.wind = f & MOB_F.windup ? 0.5 : 0;
      m.windKind = 'melee';
      m.flash = f & MOB_F.flash ? 1 : Math.max(0, m.flash - dt * 6);
      m.hp = (d[4] / 255) * m.maxHp;
      if ((f & MOB_F.dead) || d[4] === 0) {
        if (!m.dead) { m.dead = true; m.deathT = 0; }
        m.deathT += dt;
      }
    }
    this.run.mobs.draw();
  }

  // ── pickups ───────────────────────────────────────────────
  applyPickups(A, B, k, dt) {
    const r = this.run, P = r.pickups, dec = this.guest.dec;
    for (const [id, o] of this.pickById) {
      if (B.pickups.has(id)) continue;
      r.scene.remove(o.mesh, o.label);
      const arr = o.kind === 'chest' ? P.chests : P.specials, i = arr.indexOf(o);
      if (i >= 0) arr.splice(i, 1);
      this.pickById.delete(id);
    }
    const gems = [], coins = [];
    this.pt = (this.pt ?? 0) + dt;
    const t = this.pt, cost = r.chestCost();
    for (const [id, e] of B.pickups) {
      const a = A.pickups.get(id) ?? e, d = e.dy, kind = dec.str(e.st[0]);
      let x = lerp(a.dy[0], d[0], k) / 100, z = lerp(a.dy[1], d[1], k) / 100, y = lerp(a.dy[2], d[2], k) / 100;
      if (d[4] && (kind === 'gem' || kind === 'coin')) {
        // flying to a hero: the host said so once; move it here the way Pickups.update does
        let f = this.flying.get(id);
        if (!f) this.flying.set(id, f = { x, z, y, sp: 0 });
        f.seen = t;
        const q = r.seats[d[4] - 1]?.player;
        if (q) {
          const dx = q.x - f.x, dz = q.z - f.z, dd = Math.hypot(dx, dz);
          f.sp = Math.min(40, f.sp + dt * 45);
          const kk = Math.min(1, (f.sp * dt) / Math.max(0.01, dd));
          f.x += dx * kk; f.z += dz * kk; f.y += (q.y - f.y) * kk;
        }
        ({ x, z, y } = f);
      }
      if (kind === 'gem') { gems.push({ x, y, z, v: d[3], t: t + id }); continue; }
      if (kind === 'coin') { coins.push({ x, y, z, v: d[3], t: t + id }); continue; }
      let o = this.pickById.get(id);
      if (!o) {
        o = kind === 'chest' ? P.chest(x, z) : (P.special(kind, x, z, y), P.specials[P.specials.length - 1]);
        o.kind = kind;
        this.pickById.set(id, o);
      }
      o.x = x; o.z = z;
      if (kind === 'chest') {
        o.mesh.position.set(x, y + Math.abs(Math.sin(t * 2)) * 0.1, z);
        o.label.position.set(x, y + 2.2, z);
        o.label.userData.set(`${cost} 💰`, r.gold >= cost ? '#ffd23f' : '#ff8a7a');
      } else {
        o.mesh.position.set(x, y + 0.3 + Math.sin(t * 3) * 0.12, z);
        o.mesh.rotation.y = t * 1.5;
      }
    }
    for (const [id, f] of this.flying) if (f.seen !== t) this.flying.delete(id);
    P.gems = gems; P.coins = coins; // the minimap and HUD read these
    let n = 0;
    for (const g of gems) {
      const s = g.v >= 80 ? 1.9 : g.v >= 20 ? 1.5 : g.v >= 5 ? 1.2 : 1;
      _e.set(0, g.t * 2, 0);
      _q.setFromEuler(_e);
      _m.compose(_v.set(g.x, g.y + 0.45 + Math.sin(g.t * 3) * 0.1, g.z), _q, _s.set(s, s * 1.3, s));
      if (n >= P.gMesh.instanceMatrix.count) break;
      P.gMesh.setMatrixAt(n, _m);
      let col = GEM_COLORS[0][1];
      for (const [v, c] of GEM_COLORS) if (g.v >= v) col = c;
      P.gMesh.setColorAt(n++, _c.set(col));
    }
    P.gMesh.count = n;
    P.gMesh.instanceMatrix.needsUpdate = true;
    if (P.gMesh.instanceColor) P.gMesh.instanceColor.needsUpdate = true;
    n = 0;
    for (const c of coins) {
      if (n >= P.cMesh.instanceMatrix.count) break;
      _e.set(0, c.t * 4, 0);
      _q.setFromEuler(_e);
      const s = c.v >= 10 ? 1.6 : 1;
      _m.compose(_v.set(c.x, c.y + 0.4 + Math.sin(c.t * 3) * 0.08, c.z), _q, _s.set(s, s, s));
      P.cMesh.setMatrixAt(n++, _m);
    }
    P.cMesh.count = n;
    P.cMesh.instanceMatrix.needsUpdate = true;
    const mk = P.market, has = r.contracts > 0;
    mk.sign.userData.set(has ? `BLACK MARKET (${r.contracts})` : 'BLACK MARKET', has ? '#5dff9a' : '#c9b8e0', 'rgba(20,10,30,0.8)');
    mk.beam.material.opacity = has ? 0.13 + Math.sin(t * 3) * 0.05 : 0;
  }

  // ── telegraphs: made once by id; the fill timer runs here from their delay ──
  applyTele(B) {
    const T = this.run.telegraphs;
    for (const [id, t] of this.teleById) {
      if (B.tele.has(id)) continue;
      const i = T.list.indexOf(t);
      if (i >= 0) T.remove(i, t.t >= t.delay * 0.8); // resolved on the host (flash) or cancelled
      this.teleById.delete(id);
    }
    for (const [id, e] of B.tele) {
      let t = this.teleById.get(id);
      const [sh, a, b, angle, delay, col, look] = e.st, d = e.dy;
      if (!t) {
        if (this.teleById.has(id)) continue;
        const shape = TELE_SHAPES[sh];
        const o = { x: d[0] / 100, z: d[1] / 100, y: d[2] / 100, angle: angle / 100, color: this.guest.dec.str(col) || undefined, look: TELE_LOOKS[look] ?? 'classic' };
        if (shape === 'circle') o.r = a / 100;
        else if (shape === 'donut') { o.inner = a / 100; o.outer = b / 100; } else if (shape === 'cone') { o.len = a / 100; o.arc = b / 100; } else { o.width = a / 100; o.len = b / 100; }
        t = T.add(shape, o, Math.max(0.05, delay / 100));
        this.teleById.set(id, t);
        if (!t) continue;
      }
      if (t && T.list.includes(t)) { t.x = d[0] / 100; t.z = d[1] / 100; t.g.position.set(t.x, t.g.position.y, t.z); } // (raid puddles chase heroes)
    }
  }

  // ── persistent combat objects: zones, orbits / auras, traps, goons, decoys, cars, marks ──
  makeObj(e) {
    const r = this.run, C = r.combat, [cls, key, seat, size] = e.st, d = e.dy, x = d[0] / 100, z = d[1] / 100, kind = this.guest.dec.str(key);
    const o = { cls, seat, kind, size: size / 100 };
    switch (cls) {
      case 0: C.zone({ x, z, r: o.size, kind }); o.obj = C.zones.pop(); o.mesh = o.obj.mesh; break;
      case 2: C.trap({ x, z, kind }); o.obj = C.traps.pop(); o.mesh = o.obj.mesh; break;
      case 3: {
        o.model = createHeroModel('goon');
        o.mesh = o.model.root;
        o.mesh.scale.setScalar(1.15 * (o.size || 1));
        r.scene.add(o.mesh);
        break;
      }
      case 4: o.obj = C.decoy({ x, z, life: 1e9, lure: 9 }); C.decoys.pop(); o.mesh = o.obj.g; o.extra = o.obj.ring; break;
      case 5: o.mesh = new THREE.Mesh(propGeometry('car'), MATS.flat); r.scene.add(o.mesh); break;
      case 6: {
        o.mesh = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.07, 4, 16), new THREE.MeshBasicMaterial({ color: '#ff2020' }));
        o.mesh.rotation.x = -Math.PI / 2;
        r.scene.add(o.mesh);
        break;
      }
      default: break; // 1 orbit: drawn each frame
    }
    if (cls === 1) {
      const owner = r.seats[seat], def = owner?.hero.abilities.find((a) => a.id === kind);
      o.color = def?.aura?.color ?? def?.color ?? '#3da35a';
    }
    return o;
  }

  dropObj(id, o) {
    if (o.mesh) this.run.scene.remove(o.mesh);
    if (o.extra) this.run.scene.remove(o.extra);
    if (o.cls === 0) o.mesh.material.dispose();
    this.objById.delete(id);
  }

  applyObjs(A, B, k, dt) {
    for (const [id, o] of this.objById) if (!B.objs.has(id)) this.dropObj(id, o);
    const C = this.run.combat, oMesh = C.oMesh;
    let n = 0;
    for (const [id, e] of B.objs) {
      let o = this.objById.get(id);
      if (!o) { o = this.makeObj(e); this.objById.set(id, o); }
      const a = A.objs.get(id) ?? e, d = e.dy;
      const x = lerp(a.dy[0], d[0], k) / 100, z = lerp(a.dy[1], d[1], k) / 100, an = ang(a.dy[2], d[2], k);
      switch (o.cls) {
        case 0: o.mesh.position.x = x; o.mesh.position.z = z; break; // (y: its floor, found in Combat.zone)
        case 1: {
          // orbits circle their owner: the owner's interpolated hero is smoother than the sent centre
          const p = this.run.seats[o.seat]?.player, cx = p?.x ?? x, cz = p?.z ?? z, cnt = Math.max(1, d[3]), R = o.size || 1.6;
          for (let i = 0; i < cnt && n < oMesh.instanceMatrix.count; i++) {
            const t = an + (i / cnt) * TAU;
            _e.set(0, -t, 0);
            _q.setFromEuler(_e);
            _m.compose(_v.set(cx + Math.sin(t) * R, (p?.y ?? 0) + 0.9, cz + Math.cos(t) * R), _q, _s.set(0.8, 0.8, 0.8));
            oMesh.setMatrixAt(n, _m);
            oMesh.setColorAt(n++, _c.set(o.color));
          }
          break;
        }
        case 3: {
          const moved = Math.hypot(x - o.mesh.position.x, z - o.mesh.position.z) > dt * 0.3;
          o.mesh.position.set(x, this.run.floorNear(x, z), z);
          o.mesh.rotation.y = an;
          o.model.animator?.update(dt, { move: moved ? 1 : 0, aiming: false, shoot: d[3] ? 1 : 0, hurt: 0, dead: false, air: false });
          break;
        }
        case 4: { const f = o.obj.y ?? 0; o.mesh.position.set(x, f, z); o.extra.position.set(x, f + 0.06, z); break; } // (floor found where it was made)
        case 5: o.mesh.position.set(x, o.fy ??= this.run.floorNear(x, z), z); o.mesh.rotation.y = an; break;
        case 6: {
          const m = this.mobById.get(d[3]);
          o.mesh.position.set(m?.x ?? x, (m?.y ?? 0) + (m?.height ?? 1.8) + 0.4, m?.z ?? z);
          break;
        }
        default: break;
      }
    }
    oMesh.count = n;
    oMesh.instanceMatrix.needsUpdate = true;
    if (oMesh.instanceColor) oMesh.instanceColor.needsUpdate = true;
  }

  // ── one-shot events ───────────────────────────────────────
  play(e) {
    const r = this.run, fx = r.fx, S = (i) => this.guest.dec.str(i), dm = (v) => v / 10, c = e[0];
    this.stats.played++;
    this.stats.byCode[c] = (this.stats.byCode[c] ?? 0) + 1;
    try {
      switch (c) {
        case 'n': fx.number(dm(e[1]), dm(e[2]), dm(e[3]), e[4], S(e[5]) || '#fff', e[6] || false); break;
        case 'x': fx.explosion(dm(e[1]), dm(e[2]), dm(e[3]), S(e[4]) || undefined); break;
        case 'r': fx.ring(dm(e[1]), dm(e[2]), dm(e[3]), S(e[4]) || '#fff', e[5] / 100); break;
        case 'm': fx.beam(dm(e[1]), dm(e[2]), dm(e[3]), dm(e[4]), S(e[5]) || undefined, e[6] / 100, e[7] / 100, dm(e[8])); break;
        case 'a': fx.arc(dm(e[1]), dm(e[2]), e[3] / 100, dm(e[4]), e[5] / 100, S(e[6]) || undefined, e[7] / 100); break;
        case 'B': {
          const [x, y, z, vx, vy, vz, range, size, col, seat] = e.slice(1);
          if (this.shots.length < 500) {
            const b = { x: dm(x), y: dm(y), z: dm(z), vx: dm(vx), vy: dm(vy), vz: dm(vz), left: dm(range), size: size / 100, color: S(col) || '#ffd23f', angle: Math.atan2(vx, vz), id: e[11], trav: 0, stop: Infinity };
            this.shots.push(b);
            if (b.id != null) this.shotById.set(b.id, b);
          }
          const p = r.seats[seat]?.player;
          if (p) { p.recoil = 1; p.aimT = Math.max(p.aimT, 0.35); }
          break;
        }
        case 'E': {
          const [x, y, z, vx, vy, vz, size, col] = e.slice(1);
          if (this.eshots.length < 300) this.eshots.push({ x: dm(x), y: dm(y), z: dm(z), vx: dm(vx), vy: dm(vy), vz: dm(vz), size: size / 100, color: S(col) || '#ff4040', life: 4 });
          break;
        }
        case 'L': {
          const [x0, z0, tx, tz, dur, h, kind, col, small] = e.slice(1);
          if (this.lobs.length < 60) this.lobs.push({ x0: dm(x0), z0: dm(z0), tx: dm(tx), tz: dm(tz), fy0: r.floorNear(dm(x0), dm(z0)), fy1: r.floorNear(dm(tx), dm(tz)), dur: Math.max(0.05, dur / 100), h: dm(h), kind: S(kind), color: S(col) || '#888', small: !!small, t: 0 });
          break;
        }
        case 's': if (!this.headless) sfx(S(e[1]), 0); break; // the host already spaced them out
        case 'K': { const b = this.shotById.get(e[1]); if (b) b.stop = dm(e[2]); break; }
        case 'u': { const p = this.local.player; fx.ring(p.x, p.z, 2.5, '#ffd23f', 0.6); break; }
        case 't': r.ui.toast?.(e[1]); break;
        case 'b': r.ui.banner?.(e[1], e[2], !!e[3]); break;
        case 'k': { const m = this.mobById.get(e[1]); if (m) m.flash = 1; break; }
        default: break;
      }
    } catch (err) {
      this.stats.errors++;
      if (this.stats.errors < 5) console.warn('[net] puppet: event', e, err);
    }
  }

  /** Visual-only bullets, enemy shots and lobs, drawn into the Combat's instanced meshes. */
  flyShots(dt) {
    const C = this.run.combat;
    let n = 0;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const b = this.shots[i], sp = Math.hypot(b.vx, b.vy, b.vz);
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.left -= sp * dt; b.trav += sp * dt;
      if (b.left <= 0 || b.y < -1 || b.trav >= b.stop) { if (this.shotById.get(b.id) === b) this.shotById.delete(b.id); this.shots[i] = this.shots[this.shots.length - 1]; this.shots.pop(); continue; }
      _e.set(0, b.angle, 0);
      _q.setFromEuler(_e);
      _m.compose(_v.set(b.x, b.y, b.z), _q, _s.set(b.size, b.size, b.size * (b.size > 1.5 ? 1.6 : 1)));
      C.bMesh.setMatrixAt(n, _m);
      C.bMesh.setColorAt(n++, _c.set(b.color));
    }
    C.bMesh.count = n;
    C.bMesh.instanceMatrix.needsUpdate = true;
    if (C.bMesh.instanceColor) C.bMesh.instanceColor.needsUpdate = true;
    n = 0;
    for (let i = this.eshots.length - 1; i >= 0; i--) {
      const s = this.eshots[i];
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt; s.life -= dt;
      if (s.life <= 0 || s.y < 0) { this.eshots[i] = this.eshots[this.eshots.length - 1]; this.eshots.pop(); continue; }
      _m.makeScale(s.size, s.size, s.size).setPosition(s.x, s.y, s.z);
      C.eMesh.setMatrixAt(n, _m);
      C.eMesh.setColorAt(n++, _c.set(s.color));
    }
    C.eMesh.count = n;
    C.eMesh.instanceMatrix.needsUpdate = true;
    if (C.eMesh.instanceColor) C.eMesh.instanceColor.needsUpdate = true;
    n = 0;
    for (let i = this.lobs.length - 1; i >= 0; i--) {
      const l = this.lobs[i];
      l.t += dt;
      const k = Math.min(1, l.t / l.dur);
      if (k >= 1) { this.lobs.splice(i, 1); continue; }
      const x = l.x0 + (l.tx - l.x0) * k, z = l.z0 + (l.tz - l.z0) * k, y = this.run.combat.lobY(l, k);
      _e.set(l.t * 9, l.t * 5, 0);
      _q.setFromEuler(_e);
      const sc = l.small ? 0.6 : 1;
      _m.compose(_v.set(x, y, z), _q, _s.set(sc, sc * (l.kind === 'molotov' ? 1.8 : 1), sc));
      C.lMesh.setMatrixAt(n, _m);
      C.lMesh.setColorAt(n++, _c.set(l.color));
    }
    C.lMesh.count = n;
    C.lMesh.instanceMatrix.needsUpdate = true;
    if (C.lMesh.instanceColor) C.lMesh.instanceColor.needsUpdate = true;
  }

  // ── my card choice ────────────────────────────────────────
  /** My open card set (card views from the host), or null. */
  get choice() { return this.guest.choice(); }

  applyChoice() {
    const v = this.ended ? null : this.choice, s = this.local, key = v ? JSON.stringify(v) : '';
    if (this.pending && (!v || v.n !== this.pending.n)) this.pending = null;
    // a pick that arrived inside the host's pick lock is ignored there: send it again
    if (this.pending && performance.now() - this.pending.at > 600) { this.pending.at = performance.now(); this.send(this.pending); }
    if (key === this.choiceKey) return;
    const fresh = v && (!s.choice || s.choice.n !== v.n);
    this.choiceKey = key;
    s.choice = v;
    if (v) {
      // the next card right after a pick (a chain, like a burst of stashed cards): no pick lock
      if (fresh) { this.lockUntil = performance.now() - (this.lastPickAt ?? -1e9) < 1500 ? 0 : performance.now() + this.lockMs; this.stats.choices++; }
      this.run.ui.showNetChoice?.(v, this);
    } else this.run.ui.hideChoice?.();
  }

  /** Stash Upgrades: my setting lives in my save; tell the host until its snapshot agrees (messages can drop). */
  syncStash(dt) {
    if (this.ended) return;
    this.stashT = (this.stashT ?? 0) - dt;
    const me = this.guest.dec.seat[this.local.index];
    const want = (Save.stash(0) ? 1 : 0) | (Save.stashChest(0) ? 2 : 0);
    if (!me || (me.st ?? 0) === want || this.stashT > 0) return;
    this.stashT = 1;
    this.guest.t.send('stash', { on: !!(want & 1), chest: !!(want & 2) }, this.guest.hostId);
  }
  /** My cards waiting in the host's stash (HUD): {level, chest}. */
  stashCounts() {
    const m = this.guest.dec.seat[this.local.index];
    const chest = m?.sc ?? 0;
    return { level: (m?.sq ?? 0) - chest, chest };
  }

  /** The pick screen's buttons / keys / pad: k = 'pick' (with card i), 'skip', 'reroll', 'banish'. */
  act(k, i = -1) {
    const v = this.choice;
    if (!v) return false;
    if (k === 'pick' && !v.c[i]) return false;
    if ((k === 'pick' || k === 'skip') && performance.now() < this.lockUntil) return false;
    const a = { k: k === 'skip' ? 'pick' : k, n: v.n, i: k === 'pick' ? i : -1, at: performance.now() };
    this.send(a);
    if (a.k === 'pick') { this.pending = a; this.stats.picks++; this.lastPickAt = performance.now(); }
    return true;
  }

  send(a) {
    const t = this.guest.t, to = this.guest.hostId;
    if (a.k === 'pick') t.send('pick', { n: a.n, i: a.i }, to);
    else t.send(a.k, { n: a.n }, to);
  }

  // ── the end ───────────────────────────────────────────────
  /**
   * The host's `end`: save my hero's XP / run count / gear (the host's sandboxed copy of my
   * hero's entry), my Rep and my run log, then show the end screen.
   */
  finish(d) {
    if (this.ended) return;
    this.ended = true;
    const r = this.run;
    r.ended = true;
    this.choiceKey = '';
    this.local.choice = null;
    r.ui.hideChoice?.();
    const me = d.seats.find((s) => s.seat === d.me) ?? d.seats[0];
    const heroId = this.local.hero.id;
    const restore = this.saveProfile ? Save.sandbox(this.saveProfile) : null;
    try {
      Save.applyNetResult(heroId, d.profile?.heroes?.[heroId], me?.rep ?? 0, me?.markers ?? 0);
      if (d.log && this.storeLog && !this.saveProfile) storeRunLog(d.log);
    } catch (e) { console.warn('[net] guest: could not save the run', e); } finally { restore?.(); }
    this.saved = { heroId, xp: me?.heroXp, rep: me?.rep, gear: me?.gear, markers: me?.markers ?? 0, log: !!d.log };
    this.showEnd(d);
  }

  /**
   * The host left mid-run: pay my hero what the run has earned so far, worked out here with the
   * host's own formula (Run.endCoop) from the last snapshot: kills, time, bosses, titans, clear,
   * plus any gear the titans dropped for me (seat slow JSON gd). Rep as for a quit run.
   */
  hostLeft() {
    if (this.ended) return;
    this.ended = true;
    const r = this.run, s = this.local, heroId = s.hero.id, S = this.guest.dec.seat[s.index] ?? {};
    r.ended = true;
    this.local.choice = null;
    r.ui.hideChoice?.();
    r.ui.banner?.('📡 Host left', 'The run is over. Your rewards so far are saved.', true);
    const victory = this.guest.dec.run?.cl != null, mins = r.time / 60, d = r.diff;
    const restore = this.saveProfile ? Save.sandbox(this.saveProfile) : null;
    let me = null;
    try {
      const heroXp = Math.round((r.kills * 0.5 + mins * 25 + r.bossKills * 60 + r.titanKills * 150 + (victory ? 300 : 0)) * d.heroXp * (1 + heroXpBonus(Save.acct('hero_training'))));
      const before = Save.hero(heroId).level;
      const levels = Save.addHeroXp(heroId, heroXp);
      Save.recordRun(heroId, r.kills);
      for (const id of S.gd ?? []) Save.unlockGear(heroId, id);
      const rep = Math.round(repForRun({ minutes: mins, bossKills: r.bossKills, titanKills: r.titanKills, victory, diffIndex: r.diffIndex }));
      Save.addRep(rep);
      me = { seat: s.index, hero: heroId, heroXp, levels, before, after: before + levels, gear: S.gd ?? [], rep, dmgBy: s.dmgBy, overBy: s.overBy, downs: s.downs, revives: s.revives, down: !!s.player.dead };
    } catch (e) { console.warn('[net] guest: could not save the run', e); } finally { restore?.(); }
    this.saved = { heroId, xp: me?.heroXp, rep: me?.rep, gear: me?.gear, log: false, hostLeft: true };
    this.showEnd({
      victory, outcome: 'hostLeft', evac: false, overtime: 0, time: r.time, kills: r.kills, level: r.level, gold: r.gold, titanKills: r.titanKills,
      me: s.index, seats: me ? [me] : [],
    });
  }

  /** The co-op end screen from a summary (the host's `end`, or hostLeft's own). */
  showEnd(d) {
    const r = this.run, heroId = this.local.hero.id;
    this.onSaved?.(heroId); // main.js: re-send my profile to the lobby, so the host's next run has my new level / gear
    const gearOf = (hero, ids) => ids.map((id) => {
      for (const set of hero.sets ?? []) { const piece = set.pieceList.find((p) => p.id === id); if (piece) return { piece, set }; }
      return null;
    }).filter(Boolean);
    const seats = d.seats.map((st) => {
      const hero = heroById(st.hero);
      return { ...st, hero, gear: gearOf(hero, st.gear), dev: false };
    });
    const mine = seats.find((st) => st.seat === d.me) ?? seats[0] ?? {};
    r.titanKills = d.titanKills ?? r.titanKills;
    r.result = {
      victory: d.victory, outcome: d.outcome, evac: d.evac, overtime: d.overtime, time: d.time, kills: d.kills, level: d.level, gold: d.gold,
      rep: mine.rep, heroXp: mine.heroXp, levels: mine.levels, before: mine.before, after: mine.after, gear: mine.gear, dmgBy: mine.dmgBy, overBy: mine.overBy, seats,
      markers: mine.markers ?? 0, raid: d.raid ? { ...d.raid, markers: mine.markers ?? 0 } : null,
    };
    r.useSeat(this.local);
    r.ui.showEnd?.(r.result, r);
  }

  close() {
    if (this.guest.puppet === this) this.guest.puppet = null;
    if (this.input && !this.ended) this.guest.input(0, 0);
  }
}

