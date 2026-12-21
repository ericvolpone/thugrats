/**
 * Online co-op snapshots (host → guests, ~15/s). Layout: docs/coop-phase2.md, "Session 2".
 *
 * One message `snap` = {q, f?, b, j?, e?, s?}:
 *   q  sequence number
 *   f  1 on a key frame (every table resent in full): the first snapshot and after a guest's `resync`
 *   b  base64 of the binary tables, in order: run, seats, mobs, pickups, tele, objs
 *   j  slow JSON, only when it changed: {S: {[seat]: seatSlow}, R: runSlow}
 *   e  one-shot events with text (toasts, banners), as JSON arrays [code, ...args]
 *   eb base64 of the all-number events: uv count · [u8 code index in EV_CODES, uv nArgs, sv args...]
 *   s  new interned strings {index: string} (type keys, colours, ids, sfx names)
 *
 * A binary table is a delta against the previous snapshot (the channel is ordered and
 * reliable): u8 reset · uv nNew · [id Δ, static fields, dynamic fields] · uv nUpd ·
 * [id Δ, uv changed-mask, changed dynamic fields as deltas] · uv nGone · [id Δ].
 * All fields are zigzag varints of quantised ints; ids are delta-coded in ascending order.
 */
import { Writer, Reader, toB64, fromB64 } from './bin.js';
import { upgradeText } from '../game/stats.js';
import { TIERS } from '../data/tiers.js';
import { banishKind } from '../game/upgrades.js';
import { TELE_LOOKS } from '../game/telegraphs.js';

const TAU = Math.PI * 2;
const cm = (v) => Math.round((v ?? 0) * 100);
const ang8 = (a) => ((Math.round(((a ?? 0) / TAU) * 256) % 256) + 256) % 256;

/** Table field names (static first, then dynamic). Units: cm, angle /256 of a turn, hp /255, time ×100 / ×10. */
export const TABLES = {
  run: { st: [], dy: ['time10', 'level', 'xp', 'xpNext', 'gold', 'kills', 'contracts'] },
  seats: { st: ['hero'], dy: ['x', 'z', 'y', 'facing', 'hp', 'maxHp', 'shield', 'flags', 'revive100', 'res', 'moveFacing', 'speed100'] }, // speed: every frame (Wheels' Momentum changes it all the time; the guest predicts with it)
  // band: a deadband per dynamic field (crowded thugs jiggle a few cm and turn a few degrees every frame)
  mobs: { st: ['type', 'tier', 'scale100'], dy: ['x', 'z', 'y', 'facing', 'hp255', 'flags'], band: [3, 3, 3, 4, 0, 0] },
  pickups: { st: ['kind'], dy: ['x', 'z', 'y', 'v', 'pull'] }, // pull: seat + 1 it flies to (sent once; the guest flies it)
  tele: { st: ['shape', 'a', 'b', 'angle100', 'delay100', 'color', 'look'], dy: ['x', 'z', 'y'] }, // look: TELE_LOOKS index
  objs: { st: ['cls', 'key', 'seat', 'size'], dy: ['x', 'z', 'angle', 'aux'] },
};
const ORDER = ['run', 'seats', 'mobs', 'pickups', 'tele', 'objs'];
/** Event codes (docs/coop-phase2.md, "Events"). */
export const EV_CODES = ['n', 'k', 'x', 'r', 'm', 'a', 'B', 'E', 'L', 's', 'u', 't', 'b', 'K'];
/** Cosmetic events beyond this many per snapshot are dropped (a burst of numbers / bullets on a busy wave). */
const EV_CAP = { n: 40, B: 60, E: 40, r: 20, m: 20, a: 20 };
/** Seat flags. */
const NEAR = 8, FAR = 14; // m (on either axis) from the nearest hero: mob update rate full / half / third
export const SEAT_F = { dead: 1, downed: 2, moving: 4, grounded: 8, aiming: 16, gone: 32 };
/** Mob flags (tier 1 = elite, 2 = boss, 3 = Crime Titan is the static `tier`). */
export const MOB_F = { burn: 1, root: 2, slow: 4, dead: 8, fear: 16, windup: 32, flash: 64 };
/** objs.cls */
export const OBJ = ['zone', 'orbit', 'trap', 'goon', 'decoy', 'car', 'mark', 'lob'];
const TELE_SHAPES = ['circle', 'donut', 'cone', 'line'];

/** Host: one encoder per online run; snapshots are broadcast, so every guest shares it. */
export class SnapshotEncoder {
  constructor(run) {
    this.run = run;
    this.q = 0;
    this.last = Object.fromEntries(ORDER.map((k) => [k, new Map()])); // id -> {st, dy}
    this.strs = new Map();
    this.newStrs = null;
    this.ids = new WeakMap(); // pickups / telegraphs / combat objects have no ids: give them one
    this.nextId = 1;
    this.slow = { S: {}, R: '' };
    // key frames: the first snapshot, and when a guest asks (`resync`). The channel is ordered and
    // reliable, so periodic ones only cost bandwidth (a full frame on a busy wave is ~10 KB).
    this.keyNext = true;
  }

  str(s) {
    s = String(s ?? '');
    let i = this.strs.get(s);
    if (i == null) {
      i = this.strs.size;
      this.strs.set(s, i);
      (this.newStrs ??= {})[i] = s;
    }
    return i;
  }
  idOf(o) {
    let id = this.ids.get(o);
    if (!id) { id = this.nextId++; this.ids.set(o, id); }
    return id;
  }

  /** Current state of every table: {table: [[id, st[], dy[]], ...]}. */
  collect() {
    const r = this.run, out = {};
    out.run = [[0, [], [Math.round(r.time * 10), r.level, Math.round(r.xp), Math.round(r.xpNext), Math.floor(r.gold), r.kills, r.contracts]]];
    out.seats = r.seats.map((s) => {
      const p = s.player;
      const f = (p.dead ? SEAT_F.dead : 0) | (p.downed ? SEAT_F.downed : 0) | (p.moving ? SEAT_F.moving : 0) | (p.grounded ? SEAT_F.grounded : 0) | (p.aimT > 0 ? SEAT_F.aiming : 0) | (s.gone ? SEAT_F.gone : 0);
      return [s.index, [this.str(s.hero.id)], [cm(p.x), cm(p.z), cm(p.y), ang8(p.facing), Math.ceil(p.hp), Math.round(s.stats?.maxHp ?? 0), Math.round(p.shield ?? 0), f, Math.round((s.reviveT ?? 0) * 100), Math.round(s.res?.value ?? 0), ang8(p.moveFacing), Math.round((s.stats?.speed ?? 0) * 20) * 5]];
    });
    // thugs away from every hero update less often: full rate within NEAR m, half to FAR m, a third beyond (by id)
    this.hold = new Set();
    const heroes = r.seats.filter((s) => !s.gone).map((s) => s.player);
    out.mobs = r.mobs.list.map((m) => {
      let near = Infinity;
      for (const p of heroes) near = Math.min(near, Math.max(Math.abs(p.x - m.x), Math.abs(p.z - m.z)));
      if (near > NEAR && (m.id + this.q) % (near > FAR ? 3 : 2)) this.hold.add(m.id);
      const f = (m.burnT > 0 ? MOB_F.burn : 0) | (m.rootT > 0 ? MOB_F.root : 0) | (m.slowT > 0 ? MOB_F.slow : 0) | (m.dead ? MOB_F.dead : 0)
        | (m.fear ? MOB_F.fear : 0) | (m.wind > 0 ? MOB_F.windup : 0) | (m.flash > 0.5 ? MOB_F.flash : 0);
      return [m.id, [this.str(m.typeId), m.tier, Math.round((m.scale ?? 1) * 100)],
        [cm(m.x), cm(m.z), cm(m.y), ang8(m.facing), m.dead ? 0 : Math.max(1, Math.ceil((m.hp / m.maxHp) * 255)), f]];
    });
    const P = r.pickups, pk = [];
    this.holdP = new Set();
    const put = (o, kind, v = 0, y = o.y) => {
      const id = this.idOf(o), to = o.pull ? (o.seat?.index ?? 0) + 1 : 0;
      if (to && o.netPull === to) this.holdP.add(id); // already told the guest: it flies it itself
      o.netPull = to;
      pk.push([id, [this.str(kind)], [cm(o.x), cm(o.z), cm(y ?? 0), Math.round(v), to]]);
    };
    for (const g of P.gems) put(g, 'gem', g.v);
    for (const c of P.coins) put(c, 'coin', c.v);
    for (const s of P.specials) put(s, s.kind);
    for (const c of P.chests) put(c, 'chest', 0, c.cy ?? 0); // (up on a deck / island: its floor)
    out.pickups = pk;
    out.tele = r.telegraphs.list.map((t) => {
      const sh = TELE_SHAPES.indexOf(t.shape);
      const [a, b] = t.shape === 'circle' ? [t.r, 0] : t.shape === 'donut' ? [t.inner, t.outer] : t.shape === 'cone' ? [t.len, t.arc] : [t.width, t.len];
      return [this.idOf(t), [sh, cm(a), cm(b), Math.round((t.angle ?? 0) * 100), Math.round((t.delay ?? 0) * 100), this.str(t.color ?? ''), Math.max(0, TELE_LOOKS.indexOf(t.look ?? 'classic'))],
        [cm(t.g?.position.x ?? t.x), cm(t.g?.position.z ?? t.z), cm(t.y)]];
    });
    const C = r.combat, ob = [];
    const seatOf = (o) => o.seat?.index ?? 0;
    const add = (o, cls, key, size, x, z, angle, aux = 0) => ob.push([this.idOf(o), [cls, this.str(key), seatOf(o), cm(size)], [cm(x), cm(z), ang8(angle), Math.round(aux)]]);
    for (const o of C.zones) add(o, 0, o.kind, o.r, o.x, o.z, 0);
    for (const o of C.orbits) {
      const p = o.seat?.player ?? r.player;
      add(o, 1, o.ability?.def?.id ?? o.kind ?? '', o.r ?? 0, p.x, p.z, o.angle, o.count ?? 0);
    }
    for (const o of C.traps) add(o, 2, o.kind ?? o.ability?.def?.id ?? '', o.r ?? 0, o.x, o.z, o.mesh?.rotation.y ?? 0);
    for (const o of C.goons) add(o, 3, o.ability?.def?.id ?? 'goon', o.permanent ? 1.05 : 0.95, o.x, o.z, o.facing, o.swing > 0 ? 1 : 0);
    for (const o of C.decoys) add(o, 4, '', 0, o.x ?? o.g?.position.x, o.z ?? o.g?.position.z, o.g?.rotation.y ?? 0);
    for (const o of C.cars) add(o, 5, 'car', 0, o.x, o.z, o.angle);
    for (const o of C.marks) add(o, 6, '', 0, o.mob?.x, o.mob?.z, 0, o.mob?.id ?? 0);
    out.objs = ob;
    return out;
  }

  /** Seat data that changes rarely: abilities + levels, items, rerolls / banishes, the open card choice. */
  seatSlow(s) {
    const c = s.choice;
    return {
      a: s.abilities.map((a) => [a.def.id, a.level]),
      it: Object.entries(s.items).flatMap(([slot, list]) => list.map((i) => [i.def.id, i.tier ?? 0, i.level ?? 1, slot])),
      rr: s.rerolls, bn: s.banishes, dn: s.downs, gd: s.gearDrops.map((g) => g.id),
      st: (s.stashOn ? 1 : 0) | (s.stashChest ? 2 : 0), sq: s.stashQ.length, sc: s.stashQ.filter((q) => q.chest).length, // Stash: on (1 level-ups, 2 chests), cards waiting, of them chest cards
      ch: c ? { n: this.choiceId(c), k: c.kind, r: c.reason ?? '', b: !!c.banishing, c: this.run.asSeat(s, () => c.cards.map((card) => cardView(this.run, c, card))) } : null,
    };
  }
  choiceId(c) { return this.idOf(c); }

  runSlow() {
    const r = this.run, ev = r.evac;
    return {
      p: r.paused ? 1 : 0, end: r.ended ? (r.result?.outcome ?? 1) : 0, fed: r.fedsArrived ? 1 : 0, nw: Math.round(r.nextWave),
      bw: r.bossWarn ? [cm(r.bossWarn.x), cm(r.bossWarn.z), Math.round(r.bossWarn.at)] : null,
      ti: r.titans.map((t) => [t.state, Math.round((t.stand ?? 0) * 10)]), cl: r.clearedAt == null ? null : Math.round(r.clearedAt),
      ev: ev ? [ev.state, cm(ev.x), cm(ev.z), Math.round((ev.board ?? 0) * 10)] : null, cc: r.chestCost(), evq: r.evacuating ? 1 : 0, bk: r.bossKills,
      rd: r.raid ? r.raid.netState() : null, // raid: [state, boss phase] (game/raid.js)
    };
  }

  /** Build one snapshot message. events: the batch since the last one. */
  encode(events = []) {
    const full = this.keyNext;
    this.keyNext = false;
    const cur = this.collect();
    const w = new Writer();
    this.tbl = {};
    for (const k of ORDER) { const n0 = w.n; encodeTable(w, cur[k], this.last[k], full, TABLES[k].band, k === 'mobs' ? this.hold : k === 'pickups' ? this.holdP : null); this.tbl[k] = w.n - n0; }
    const msg = { q: this.q++, b: toB64(w.bytes()) };
    if (full) msg.f = 1;
    // slow JSON parts: only what changed (or everything on a key frame)
    const j = {};
    for (const s of this.run.seats) {
      const v = JSON.stringify(this.seatSlow(s));
      if (full || v !== this.slow.S[s.index]) { (j.S ??= {})[s.index] = JSON.parse(v); this.slow.S[s.index] = v; }
    }
    const R = JSON.stringify(this.runSlow());
    if (full || R !== this.slow.R) { j.R = JSON.parse(R); this.slow.R = R; }
    if (j.S || j.R) msg.j = j;
    if (events.length) {
      const bin = [], txt = [], seen = {};
      for (const e of events) {
        const cap = EV_CAP[e[0]];
        if (cap && (seen[e[0]] = (seen[e[0]] ?? 0) + 1) > cap) continue;
        (e.every((v, i) => i === 0 || Number.isInteger(v)) && EV_CODES.includes(e[0]) ? bin : txt).push(e);
      }
      if (bin.length) {
        const ew = new Writer(1024);
        ew.uv(bin.length);
        for (const e of bin) { ew.uv(EV_CODES.indexOf(e[0])); ew.uv(e.length - 1); for (let i = 1; i < e.length; i++) ew.sv(e[i]); }
        msg.eb = toB64(ew.bytes());
      }
      if (txt.length) msg.e = txt;
    }
    if (full && this.q > 1) { msg.s = Object.fromEntries([...this.strs].map(([s, i]) => [i, s])); this.newStrs = null; } // a guest that lost a snapshot may have missed some
    else if (this.newStrs) { msg.s = this.newStrs; this.newStrs = null; }
    return msg;
  }
}

function encodeTable(w, rows, last, full, band = null, hold = null) {
  w.uv(full ? 1 : 0);
  if (full) last.clear();
  rows.sort((a, b) => a[0] - b[0]);
  const fresh = [], upd = [], seen = new Set();
  for (const row of rows) {
    const [id, st, dy] = row;
    seen.add(id);
    const prev = last.get(id);
    if (!prev || prev.st.some((v, i) => v !== st[i])) { fresh.push(row); last.set(id, { st, dy }); continue; }
    if (hold?.has(id)) continue; // half rate this time: the guest keeps the last value
    let mask = 0;
    for (let i = 0; i < dy.length; i++) {
      if (dy[i] === prev.dy[i]) continue;
      let d = Math.abs(dy[i] - prev.dy[i]);
      if (i === 3 && band && d > 128) d = 256 - d; // facing wraps
      if (band?.[i] && d <= band[i]) dy[i] = prev.dy[i]; // within the deadband: the guest keeps the old value
      else mask |= 1 << i;
    }
    if (mask) { upd.push([id, mask, dy.map((v, i) => v - prev.dy[i])]); prev.dy = dy; }
  }
  const gone = [];
  for (const id of last.keys()) if (!seen.has(id)) gone.push(id);
  for (const id of gone) last.delete(id);
  let p = 0;
  w.uv(fresh.length);
  for (const [id, st, dy] of fresh) { w.uv(id - p); p = id; for (const v of st) w.sv(v); for (const v of dy) w.sv(v); }
  p = 0;
  w.uv(upd.length);
  for (const [id, mask, d] of upd) { w.uv(id - p); p = id; w.uv(mask); for (let i = 0; i < d.length; i++) if (mask & (1 << i)) w.sv(d[i]); }
  p = 0;
  gone.sort((a, b) => a - b);
  w.uv(gone.length);
  for (const id of gone) { w.uv(id - p); p = id; }
}

/** Guest: rebuilds the host's tables from the snapshot stream. state[table] = Map id -> {st, dy}. */
export class SnapshotDecoder {
  constructor() {
    this.state = Object.fromEntries(ORDER.map((k) => [k, new Map()]));
    this.strs = [];
    this.seat = {}; // seat index -> latest seatSlow
    this.run = null; // latest runSlow
    this.q = -1;
  }
  decode(msg) {
    if (msg.s) for (const [i, s] of Object.entries(msg.s)) this.strs[+i] = s;
    if (this.q >= 0 && msg.q !== this.q + 1 && !msg.f) {
      // a gap (should not happen on an ordered channel): ignore deltas until a key frame
      console.warn(`[net] snapshot ${msg.q} after ${this.q}: lost one, asking for a key frame`);
      this.broken = true;
    }
    if (this.broken && !msg.f) { this.q = msg.q; return null; }
    this.broken = false;
    this.q = msg.q;
    const rd = new Reader(fromB64(msg.b));
    for (const k of ORDER) decodeTable(rd, this.state[k], TABLES[k]);
    if (msg.j?.S) Object.assign(this.seat, msg.j.S);
    if (msg.j?.R) this.run = msg.j.R;
    const ev = [];
    if (msg.eb) {
      const er = new Reader(fromB64(msg.eb));
      for (let n = er.uv(); n > 0; n--) {
        const e = [EV_CODES[er.uv()]];
        for (let k = er.uv(); k > 0; k--) e.push(er.sv());
        ev.push(e);
      }
    }
    return msg.e ? ev.concat(msg.e) : ev;
  }
  /** Readable views (metres, radians) for tests and the session 3 puppet. */
  str(i) { return this.strs[i]; }
  mobs() {
    return [...this.state.mobs].map(([id, { st, dy }]) => ({ id, type: this.strs[st[0]], tier: st[1], scale: st[2] / 100, x: dy[0] / 100, z: dy[1] / 100, y: dy[2] / 100, facing: (dy[3] / 256) * TAU, hp: dy[4] / 255, flags: dy[5] }));
  }
  seats() {
    return [...this.state.seats].map(([i, { st, dy }]) => ({ i, hero: this.strs[st[0]], x: dy[0] / 100, z: dy[1] / 100, y: dy[2] / 100, facing: (dy[3] / 256) * TAU, hp: dy[4], maxHp: dy[5], shield: dy[6], flags: dy[7], revive: dy[8] / 100, res: dy[9], ...this.seat[i] }));
  }
  pickups() {
    return [...this.state.pickups].map(([id, { st, dy }]) => ({ id, kind: this.strs[st[0]], x: dy[0] / 100, z: dy[1] / 100, y: dy[2] / 100, v: dy[3] }));
  }
  runState() {
    const d = this.state.run.get(0)?.dy ?? [];
    return { time: d[0] / 10, level: d[1], xp: d[2], xpNext: d[3], gold: d[4], kills: d[5], contracts: d[6], ...this.run };
  }
}

function decodeTable(rd, map, def) {
  if (rd.uv()) map.clear();
  const ns = def.st.length, nd = def.dy.length;
  let p = 0;
  for (let n = rd.uv(); n > 0; n--) {
    p += rd.uv();
    const st = [], dy = [];
    for (let i = 0; i < ns; i++) st.push(rd.sv());
    for (let i = 0; i < nd; i++) dy.push(rd.sv());
    map.set(p, { st, dy });
  }
  p = 0;
  for (let n = rd.uv(); n > 0; n--) {
    p += rd.uv();
    const e = map.get(p), mask = rd.uv();
    for (let i = 0; i < nd; i++) if (mask & (1 << i)) { const d = rd.sv(); if (e) e.dy[i] += d; }
  }
  p = 0;
  for (let n = rd.uv(); n > 0; n--) { p += rd.uv(); map.delete(p); }
}

/**
 * What a guest needs to draw one card (run with the card's seat active). Static data
 * (icons, names, descriptions of new abilities) the guest has locally; the host sends
 * what depends on its run: current values, levels, item texts.
 */
export function cardView(r, c, card) {
  if (!card) return null;
  const v = { t: card.type, tier: card.tier ?? 0, mx: card.maxes ? 1 : 0, ban: c.banishing && banishKind(card) ? 1 : 0 };
  if (card.type === 'newAbility') Object.assign(v, { id: card.def.id, n: r.abilities.length + 1 });
  else if (card.type === 'abilityUp') {
    const a = card.ability, up = card.up;
    const have = up.kind === 'pct' ? (a.inc[up.stat] ?? 0) * 100 : (a.add[up.stat] ?? 0);
    const fmtTot = (x) => (up.fmt ? up.fmt(x) : up.kind === 'pct' ? `+${Math.round(x)}%` : `+${Math.round(x * 10) / 10}`);
    Object.assign(v, {
      id: a.def.id, stat: up.stat, tn: TIERS[card.tier ?? 0]?.name, eff: upgradeText(up, card.gain),
      lvl: have > 0 ? `${up.label}: ${fmtTot(have)} → ${fmtTot(have + card.gain)}` : `Lv ${a.level} → ${a.level + 1}`,
    });
  } else if (card.type === 'item') {
    const d = card.def, cur = card.owned?.power ?? 0;
    Object.assign(v, { id: d.id, eff: d.desc(cur + card.gain, r), was: card.owned ? d.desc(cur) : null, lv: card.owned ? card.owned.level + 1 : 0 });
  } else if (card.type === 'gold') v.amount = card.amount;
  return v;
}
