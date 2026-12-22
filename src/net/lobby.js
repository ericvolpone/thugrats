/**
 * Online co-op lobby on top of a transport (transport.js).
 *
 * Host: Lobby.host({heroId}) makes a room code and waits. Guest: Lobby.join(code, {heroId}).
 * Messages (type: data):
 *   hello  guest→host  {heroId, profile, name?}   (re-sent after picking another hero)
 *   reject host→guest  {reason: 'hero'|'full', taken: [heroId]}
 *   lobby  host→all    {hostId, players: [{id, heroId, name, ping, host?}]}
 *   ping / pong        {t}   host measures each guest every PING_EVERY ms
 *   start  host→all    {players}   (session 1: just logged)
 *   bye    any         {}    leaving on purpose (a closed tab is seen as a peer leave)
 *
 * The profile is a save-shaped slice ({v, heroes: {[heroId]: ...}, account, ...}) that
 * Save.sandbox() accepts, so the host can build the guest's seat with run.addSeat under it.
 */
import { Save } from '../save.js';

/** No lookalikes: no B/8, G/6, I/1/L, O/0/Q, S/5, Z/2, U/V. 16^5 ≈ 1M codes. */
export const CODE_ALPHABET = 'ACDEFHJKMNPRTWXY';
export const CODE_LEN = 5;
export const MAX_PLAYERS = 4;
const PING_EVERY = 2000;
const FIND_HOST_MS = 20000;

export function makeCode(rnd = Math.random) {
  let s = '';
  for (let i = 0; i < CODE_LEN; i++) s += CODE_ALPHABET[Math.floor(rnd() * CODE_ALPHABET.length)];
  return s;
}
/** Tidy what someone typed: upper case, spaces/dashes dropped. null if it can't be a code. */
export function normalizeCode(raw) {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if ([...s].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return s.length === CODE_LEN ? s : null;
}

/** The slice of this machine's save that run.addSeat / buildLoadout / computeStats read for one hero. */
export function profileFor(heroId) {
  const d = Save.data;
  return JSON.parse(JSON.stringify({
    v: d.v ?? 3,
    heroes: { [heroId]: Save.hero(heroId) }, // level, asc, talents, gear tiers, equip, build, startAbility, clears...
    account: d.account ?? {}, // account upgrades (move speed, run xp/gold, pet...)
    clears: {}, rep: 0, repTotal: 0,
    settings: { sfx: 0, music: 0, shake: false },
  }));
}

const peerName = (heroId) => heroId;

/**
 * A lobby. Listen with lobby.onChange(fn) (fn gets the lobby). Fields:
 *   role 'host'|'guest', code, selfId, status, players, error, heroId
 *   status: 'connecting' | 'open' (host) | 'searching' | 'joined' | 'rejected' | 'hostLeft' | 'notFound' | 'closed'
 */
export class Lobby {
  /** Host a lobby. opts.transport(code) → transport (default: Trystero). */
  static async host({ heroId, profile = profileFor(heroId), code = makeCode(), transport } = {}) {
    const l = new Lobby('host', code, heroId, profile);
    await l.connect(transport);
    return l;
  }
  static async join(code, { heroId, profile = profileFor(heroId), transport } = {}) {
    const c = normalizeCode(code);
    if (!c) throw new Error(`"${code}" isn't a room code (${CODE_LEN} letters)`);
    const l = new Lobby('guest', c, heroId, profile);
    await l.connect(transport);
    return l;
  }

  constructor(role, code, heroId, profile) {
    Object.assign(this, { role, code, heroId, profile, status: 'connecting', players: [], error: null, hostId: null, selfId: null, taken: [] });
    this.fns = new Set();
    this.offs = [];
    this.timers = [];
    this.guests = new Map(); // host: id -> {id, heroId, profile, name, ping}
  }
  onChange(fn) { this.fns.add(fn); return () => this.fns.delete(fn); }
  changed() { for (const fn of [...this.fns]) { try { fn(this); } catch (e) { console.error(e); } } }

  async connect(transport) {
    const mk = transport ?? (async (code) => (await import('./transport.js')).trystero(code));
    this.mk = mk;
    this.t = await mk(this.code);
    // a guest whose WebRTC handshake failed (seen once on a fresh browser) tries the whole join once more
    this.t.onError = (e) => { if (this.role === 'guest' && /peer-connect-failed/.test(e?.code ?? e?.message ?? '')) this.retry(); };
    this.selfId = this.t.id;
    const on = (type, fn) => this.offs.push(this.t.on(type, fn));
    if (this.role === 'host') {
      this.status = 'open';
      this.players = [{ id: this.selfId, heroId: this.heroId, name: peerName(this.heroId), ping: 0, host: true }];
      on('hello', (d, from) => this.onHello(d, from));
      on('pong', (d, from) => { const g = this.guests.get(from); if (g && d?.t) { g.ping = Math.round(performance.now() - d.t); this.broadcast(); } });
      on('bye', (_, from) => this.dropGuest(from));
      this.offs.push(this.t.onPeer(null, (id) => this.dropGuest(id)));
      const iv = setInterval(() => { for (const id of this.guests.keys()) this.t.send('ping', { t: performance.now() }, id); }, PING_EVERY);
      this.timers.push(() => clearInterval(iv));
    } else {
      this.status = 'searching';
      on('lobby', (d, from) => {
        if (this.hostId && from !== this.hostId) return;
        this.hostId = from;
        this.players = d.players;
        if (['searching', 'rejected', 'joined'].includes(this.status) && d.players.some((p) => p.id === this.selfId)) this.status = 'joined';
        this.changed();
      });
      on('reject', (d, from) => { this.hostId ??= from; this.status = 'rejected'; this.error = d.reason; this.taken = d.taken ?? []; this.changed(); });
      on('ping', (d, from) => this.t.send('pong', d, from));
      on('start', (d) => { this.status = 'started'; console.log('[net] host started the run', d); this.changed(); });
      on('bye', (_, from) => { if (from === this.hostId) this.hostGone(); });
      this.offs.push(this.t.onPeer(
        (id) => this.t.send('hello', this.hello(), id), // everyone here hears it; only the host answers
        (id) => { if (id === this.hostId) this.hostGone(); },
      ));
      const to = setTimeout(() => { if (this.status === 'searching' && !this.retried) this.retry(); else if (this.status === 'searching') { this.status = 'notFound'; this.error = 'No lobby with that code (or the connection was blocked).'; this.changed(); } }, this.retried ? FIND_HOST_MS : FIND_HOST_MS / 2);
      this.timers.push(() => clearTimeout(to));
    }
    // closing the tab: say bye so the others don't wait out the ~12 s WebRTC timeout
    if (typeof addEventListener === 'function' && this.t.kind !== 'loopback') {
      const bye = () => { try { this.t.send('bye', {}); } catch { /* closing */ } };
      addEventListener('pagehide', bye);
      this.timers.push(() => removeEventListener('pagehide', bye));
    }
    this.changed();
  }

  /** Guest: leave the room and join it again, once (a failed handshake, or no host found in time). */
  async retry() {
    if (this.retried || this.role !== 'guest' || this.status !== 'searching') return;
    this.retried = true;
    console.log('[net] lobby: no luck reaching the host, trying the join once more');
    this.offs.splice(0).forEach((f) => f());
    this.timers.splice(0).forEach((f) => f());
    try { this.t.close(); } catch { /* already gone */ }
    await this.connect(this.mk);
  }

  hello() { return { heroId: this.heroId, profile: this.profile, name: peerName(this.heroId) }; }

  // ---- host
  onHello(d, from) {
    if (!d?.heroId || !d.profile?.heroes?.[d.heroId]) return;
    const taken = this.players.filter((p) => p.id !== from).map((p) => p.heroId);
    if (!this.guests.has(from) && this.players.length >= MAX_PLAYERS) { this.t.send('reject', { reason: 'full', taken }, from); return; }
    if (taken.includes(d.heroId)) { this.t.send('reject', { reason: 'hero', taken }, from); return; }
    const g = this.guests.get(from) ?? { id: from, ping: null };
    Object.assign(g, { heroId: d.heroId, profile: d.profile, name: String(d.name ?? d.heroId).slice(0, 20) });
    this.guests.set(from, g);
    this.t.send('ping', { t: performance.now() }, from);
    this.broadcast();
  }
  dropGuest(id) { if (this.guests.delete(id)) this.broadcast(); }
  broadcast() {
    const me = this.players[0];
    this.players = [me, ...[...this.guests.values()].map(({ id, heroId, name, ping }) => ({ id, heroId, name, ping }))];
    this.t.send('lobby', { hostId: this.selfId, players: this.players });
    this.changed();
  }
  /** Host: change your own hero (refused if a guest has it). */
  setHero(heroId) {
    if (this.role === 'guest') return this.pickHero(heroId);
    if ([...this.guests.values()].some((g) => g.heroId === heroId)) return false;
    this.heroId = heroId;
    this.profile = profileFor(heroId);
    this.players[0] = { ...this.players[0], heroId, name: peerName(heroId) };
    this.broadcast();
    return true;
  }
  /** My hero's setup changed in the hideout (talents, gear, build...): the run should start with the new one. */
  refresh() {
    if (['hostLeft', 'closed', 'notFound'].includes(this.status)) return;
    if (this.role === 'guest') this.pickHero(this.heroId);
    else this.profile = profileFor(this.heroId);
  }
  /** Host: what session 2 starts the run from. */
  start() {
    const state = { code: this.code, players: this.players.map((p) => ({ ...p, profile: p.host ? this.profile : this.guests.get(p.id)?.profile })) };
    console.log('[net] start: lobby state', state);
    this.t.send('start', { players: this.players });
    return state;
  }

  // ---- guest
  /** Guest: (re)pick a hero, e.g. after a 'hero' rejection. */
  pickHero(heroId, profile = profileFor(heroId)) {
    this.heroId = heroId;
    this.profile = profile;
    this.error = null;
    if (this.status === 'rejected') this.status = 'searching';
    for (const id of this.hostId ? [this.hostId] : this.t.peers) this.t.send('hello', this.hello(), id);
    this.changed();
    return true;
  }
  hostGone() {
    if (['hostLeft', 'closed'].includes(this.status)) return;
    this.status = 'hostLeft';
    this.error = 'The host left.';
    this.changed();
  }

  /** Leave on purpose: tell the others, then close. */
  leave() {
    if (this.status === 'closed') return;
    try { this.t?.send('bye', {}); } catch { /* closing anyway */ }
    this.close();
  }
  close() {
    this.timers.splice(0).forEach((f) => f());
    this.offs.splice(0).forEach((f) => f());
    this.status = 'closed';
    // let the bye go out before the channels close
    const t = this.t;
    if (t?.kind === 'loopback') t.close(); else setTimeout(() => t?.close(), 150);
    this.changed();
    this.fns.clear();
  }
}
