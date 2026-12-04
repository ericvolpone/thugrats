/**
 * Online co-op, host side: the host runs the real multi-seat Run. Each guest is one
 * more seat whose input is a NetInput fed by the guest's `in` messages; the host sends
 * `begin` once, then `snap` (snapshot + one-shot events) ~15 times a second.
 *
 * Messages (guest → host):
 *   in      [q, wx, wz, held, nA, nX, nY, nL, nR]   ~30/s. (wx, wz): the move direction in
 *           WORLD space ×100 (camera-independent), held: button bits (BTN), n*: how many
 *           times each button has been pressed so far (edge counters: no press is lost).
 *   pick    {n, i}   take card i of choice n (i = -1: skip for gold)
 *   reroll  {n}      reroll choice n
 *   banish  {n}      toggle banish mode on choice n
 *   resync  {}       the guest's snapshot stream broke: send a key frame next
 * Host → guests: `begin` {map, diff, seed, host, rate, seats: [{i, peer, heroId, name}]}, `snap` (snapshot.js).
 */
import { heroById } from '../heroes/index.js';
import { Save } from '../save.js';
import { setSfxTap } from '../audio.js';
import { SnapshotEncoder } from './snapshot.js';

/** Buttons, in the order of the `in` counters; held bits are 1 << index. */
export const BTN = { a: 0, x: 1, y: 2, l: 3, r: 4 };
const NB = 5;
const IDLE_FRAMES = 45; // no input for ~1.5 s at 30 fps: stand still

/** A remote seat's controls: the same shape as SeatInput (move / jump / signature / blockJump / menu). */
export class NetInput {
  constructor(run) {
    this.run = run;
    this.wx = 0; this.wz = 0; this.held = 0;
    this.cnt = new Array(NB).fill(0);
    this.used = new Array(NB).fill(0);
    this.edge = new Set();
    this.q = -1;
    this.idle = 0;
    this.heldDir = null;
    this.n = 0; // messages applied
  }
  apply(d) {
    if (!Array.isArray(d) || !(d[0] > this.q)) return; // stale / out of order
    this.q = d[0];
    let x = (+d[1] || 0) / 100, z = (+d[2] || 0) / 100;
    const m = Math.hypot(x, z);
    if (m > 1) { x /= m; z /= m; }
    this.wx = x; this.wz = z;
    this.held = d[3] | 0;
    for (let i = 0; i < NB; i++) this.cnt[i] = Math.max(this.cnt[i], d[4 + i] | 0);
    this.idle = 0;
    this.n++;
  }
  /** Once per frame: at most one press per button becomes this frame's edge (the rest wait a frame). */
  poll() {
    this.edge.clear();
    for (let i = 0; i < NB; i++) if (this.cnt[i] > this.used[i]) { this.edge.add(i); this.used[i]++; }
    if (++this.idle > IDLE_FRAMES) { this.wx = 0; this.wz = 0; this.held = 0; }
  }
  /** Screen-relative stick, as the Run expects: undo the host camera's yaw (the Run turns it back). */
  move() {
    const sy = Math.sin(this.run.camYaw), cy = Math.cos(this.run.camYaw);
    return { x: this.wx * cy - this.wz * sy, y: -this.wx * sy - this.wz * cy };
  }
  jump() { return this.edge.has(BTN.a); }
  signature() { return this.edge.has(BTN.y); }
  blockJump() { this.edge.delete(BTN.a); }
  menu(dt) {
    const d = this.edge.has(BTN.l) ? -1 : this.edge.has(BTN.r) ? 1 : 0;
    return { dir: d, a: this.edge.has(BTN.a), x: this.edge.has(BTN.x), y: this.edge.has(BTN.y) };
  }
}

/** A guest's seat, built from the profile it sent (its own hero's save slice), like smoke.js addSeatTo. */
export function addRemoteSeat(run, { id, heroId, profile }) {
  const hero = heroById(heroId);
  if (!hero) throw new Error(`net: no hero "${heroId}"`);
  const restore = Save.sandbox(profile);
  try {
    const seat = run.addSeat(hero, { input: new NetInput(run) });
    seat.profile = profile; // rewards go to the guest's profile, never the host's save
    seat.peer = id;
    seat.remote = true; // the host's HUD shows "Guest picking…" instead of its cards
    return seat;
  } finally { restore(); }
}

export class NetHost {
  /**
   * players: lobby.start().players ([{id, heroId, profile, host?, name?}]); the host's own
   * entry is seat 0 (already in the run). Adds a seat per guest and sends `begin`.
   */
  static start(run, t, players, { mapId, diff, seed = (Date.now() % 1e9) | 0, rate = 15, log = true } = {}) {
    const net = new NetHost(run, t, { rate, log });
    for (const p of players) {
      if (p.host || p.id === t.id) { net.seatOf.set(p.id, run.seats[0]); run.seats[0].peer = p.id; continue; }
      net.seatOf.set(p.id, addRemoteSeat(run, p));
    }
    net.begin = {
      map: mapId ?? run.map.id, diff: diff ?? run.diffIndex, seed, host: t.id, rate,
      seats: run.seats.map((s) => ({ i: s.index, peer: s.peer ?? null, heroId: s.hero.id, name: players.find((p) => p.id === s.peer)?.name ?? s.hero.name })),
    };
    net.guests().forEach((id) => t.send('begin', net.begin, id));
    if (log) console.log('[net] host: online run started', net.begin);
    return net;
  }

  constructor(run, t, { rate = 15, log = true } = {}) {
    this.run = run;
    this.t = t;
    this.rate = rate;
    this.log = log;
    this.seatOf = new Map(); // peer id -> seat
    this.enc = new SnapshotEncoder(run);
    this.events = [];
    this.sfxSeen = new Set();
    this.acc = 0;
    this.level = run.level;
    this.stats = { snaps: 0, bytes: 0, maxSnap: 0, events: 0, picks: 0, rerolls: 0, banishes: 0, inputs: 0, resyncs: 0, secs: [], peakSec: 0 };
    this.win = { t: 0, bytes: 0 };
    this.logT = 0;
    this.offs = [];
    const on = (type, fn) => this.offs.push(t.on(type, (d, from) => { const s = this.seatOf.get(from); if (s && s.index > 0) fn(d ?? {}, s); }));
    on('in', (d, s) => { s.input?.apply?.(d); this.stats.inputs++; });
    on('resync', () => { this.enc.keyNext = true; this.stats.resyncs++; }); // a guest lost its place: the next snapshot is a key frame
    on('pick', (d, s) => this.act(s, d, () => {
      const c = s.choice, card = d.i >= 0 ? c.cards[d.i] : null;
      if (d.i >= 0 && !card) return;
      this.run.choose(card, s);
      if (s.choice !== c) this.stats.picks++;
    }));
    on('reroll', (d, s) => this.act(s, d, () => { this.run.reroll(false, s); this.stats.rerolls++; }));
    on('banish', (d, s) => this.act(s, d, () => { this.run.toggleBanish(s); this.stats.banishes++; }));
    // one-shot events: toasts and banners through the run's UI, sounds through the sfx tap
    const ui = run.ui, net = this;
    this.ui = ui;
    run.ui = new Proxy(ui, {
      get(o, k) {
        if (k === 'toast') return (msg) => { net.event('t', String(msg)); return o.toast(msg); };
        if (k === 'banner') return (a, b, big) => { net.event('b', String(a ?? ''), String(b ?? ''), big ? 1 : 0); return o.banner(a, b, big); };
        return o[k];
      },
    });
    setSfxTap((name) => { if (!this.sfxSeen.has(name)) { this.sfxSeen.add(name); this.event('s', this.enc.str(name)); } });
    run.net = this;
  }

  guests() { return [...this.seatOf].filter(([, s]) => s.index > 0).map(([id]) => id); }
  /** A pick-screen action for choice n (ignored if that card set has gone: a late or repeated message). */
  act(s, d, fn) {
    if (!s.choice || this.enc.choiceId(s.choice) !== d.n) return;
    this.run.asSeat(s, fn);
  }

  /** Queue a one-shot event for the next snapshot: [code, ...args] (codes: docs/coop-phase2.md). */
  event(code, ...args) { this.events.push([code, ...args]); }
  /** fx one-shots (fx.js): positions in dm, colours interned. See EVENTS in docs/coop-phase2.md. */
  fx(code, ...a) {
    const d = (v) => Math.round((v ?? 0) * 10), c = (v) => this.enc.str(v ?? ''), h = (v) => Math.round((v ?? 0) * 100);
    switch (code) {
      case 'n': return this.event('n', d(a[0]), d(a[1]), d(a[2]), typeof a[3] === 'number' ? Math.round(a[3]) : String(a[3]), c(a[4]), a[5]); // x y z val colour big
      case 'x': return this.event('x', d(a[0]), d(a[1]), d(a[2]), c(a[3])); // x z r colour
      case 'r': return this.event('r', d(a[0]), d(a[1]), d(a[2]), c(a[3]), h(a[4])); // x z r colour life
      case 'm': return this.event('m', d(a[0]), d(a[1]), d(a[2]), d(a[3]), c(a[4]), h(a[5]), h(a[6]), d(a[7])); // x0 z0 x1 z1 colour width life y
      case 'a': return this.event('a', d(a[0]), d(a[1]), h(a[2]), d(a[3]), h(a[4]), c(a[5]), h(a[6])); // x z angle r half colour life
      default: return undefined;
    }
  }
  /** A hero's bullet (combat.shoot): the guest flies it straight for `left` metres. */
  shot(b) {
    const d = (v) => Math.round(v * 10);
    this.event('B', d(b.x), d(b.y), d(b.z), d(b.vx), d(b.vy), d(b.vz), d(b.left), Math.round(b.size * 100), this.enc.str(b.color), b.seat?.index ?? 0);
  }
  eshot(e) {
    const d = (v) => Math.round(v * 10);
    this.event('E', d(e.x), d(e.y), d(e.z), d(e.vx), d(e.vy), d(e.vz), Math.round(e.size * 100), this.enc.str(e.color));
  }
  lob(l) {
    const d = (v) => Math.round(v * 10);
    this.event('L', d(l.x0), d(l.z0), d(l.tx), d(l.tz), Math.round(l.dur * 100), d(l.h), this.enc.str(l.kind ?? ''), this.enc.str(l.color ?? ''), l.small ? 1 : 0);
  }

  /** From the host loop, every frame (real dt; also while paused, so guests see their cards). */
  tick(dt) {
    const r = this.run;
    if (r.level !== this.level) { this.level = r.level; this.event('u', r.level); }
    this.acc += dt;
    this.win.t += dt;
    if (this.win.t >= 1) {
      this.stats.secs.push(this.win.bytes);
      this.stats.peakSec = Math.max(this.stats.peakSec, this.win.bytes / this.win.t);
      this.win = { t: 0, bytes: 0 };
    }
    if (this.acc < 1 / this.rate) return;
    this.acc %= 1 / this.rate;
    const msg = this.enc.encode(this.events);
    this.stats.events += this.events.length;
    this.events = [];
    this.sfxSeen.clear();
    const size = JSON.stringify(msg).length + 4; // + the {t:'snap'} wrapper, roughly
    this.stats.snaps++;
    this.stats.bytes += size;
    this.stats.maxSnap = Math.max(this.stats.maxSnap, size);
    this.win.bytes += size;
    this.lastMsg = msg;
    for (const id of this.guests()) this.t.send('snap', msg, id);
    if (this.log && (this.logT += 1 / this.rate) >= 5) {
      this.logT = 0;
      const b = this.bandwidth();
      console.log(`[net] host: ${b.snaps} snaps, avg ${b.avgSnap} B, ${b.kbs} KB/s per guest (peak ${b.peakKbs}), ${r.mobs.list.length} mobs, ${this.stats.events} events`);
    }
  }

  /**
   * The run ended (Run.endCoop): each guest gets `end` with the shared summary, every seat's
   * rewards (hero / gear by id), its own sandboxed profile after seatSave (its hero's entry
   * now holds the XP, run count and gear) and the run log built for it.
   */
  sendEnd(res) {
    const r = this.run;
    const seats = (res.seats ?? []).map((st) => ({
      seat: st.seat, hero: st.hero.id, heroXp: st.heroXp, levels: st.levels, before: st.before, after: st.after, rep: st.rep,
      gear: st.gear.map((g) => g.piece.id), dmgBy: st.dmgBy, overBy: st.overBy, downs: st.downs, revives: st.revives, down: st.down,
    }));
    const base = {
      victory: res.victory, outcome: res.outcome, evac: res.evac, overtime: res.overtime, time: res.time, kills: res.kills, level: res.level,
      gold: res.gold, titanKills: r.titanKills, seats,
    };
    for (const [id, s] of this.seatOf) {
      if (s.index === 0) continue;
      this.t.send('end', { ...base, me: s.index, profile: s.profile, log: s.lastLog ?? null }, id);
    }
    this.stats.ends = (this.stats.ends ?? 0) + 1;
  }

  bandwidth() {
    const s = this.stats, secs = s.secs.length || 1;
    const tot = s.secs.reduce((a, b) => a + b, 0);
    return { snaps: s.snaps, avgSnap: Math.round(s.bytes / Math.max(1, s.snaps)), maxSnap: s.maxSnap, kbs: Math.round(tot / secs / 102.4) / 10, peakKbs: Math.round(s.peakSec / 102.4) / 10 };
  }

  close() {
    this.offs.splice(0).forEach((f) => f());
    setSfxTap(null);
    if (this.run.net === this) { this.run.net = null; this.run.ui = this.ui; }
  }
}
