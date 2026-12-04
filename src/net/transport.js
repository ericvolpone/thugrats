/**
 * Online co-op transport: a tiny message bus between peers in one room.
 *
 *   t.id                      this peer's id
 *   t.peers                   Set of connected peer ids (not including us)
 *   t.send(type, data, to?)   to one peer id (or an array of ids); everyone when omitted
 *   t.on(type, fn)            fn(data, fromId); returns an unsubscribe
 *   t.onPeer(join, leave)     join(id) / leave(id); returns an unsubscribe
 *   t.close()                 leave the room
 *
 * Two implementations:
 *   - trystero(roomId):  WebRTC data channels, signalled through Trystero's public
 *     Nostr relays (no server). Loaded on demand so solo never downloads it.
 *   - loopbackHub(opts): any number of endpoints in one page, with optional
 *     delay / jitter / loss, for deterministic tests (no internet).
 */

const APP_ID = 'thugrats.online.v1';

/** Shared plumbing: handlers per type, peer join/leave listeners. */
function makeBase() {
  const handlers = new Map();
  const peerFns = new Set();
  const t = {
    id: null,
    peers: new Set(),
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
      return () => handlers.get(type)?.delete(fn);
    },
    onPeer(join, leave) {
      const pair = { join, leave };
      peerFns.add(pair);
      for (const id of t.peers) join?.(id); // late listeners still hear who's here
      return () => peerFns.delete(pair);
    },
  };
  const deliver = (type, data, from) => {
    for (const fn of handlers.get(type) ?? []) {
      try { fn(data, from); } catch (e) { console.error(`[net] handler "${type}"`, e); }
    }
  };
  const join = (id) => {
    if (t.peers.has(id)) return;
    t.peers.add(id);
    for (const p of [...peerFns]) p.join?.(id);
  };
  const leave = (id) => {
    if (!t.peers.delete(id)) return;
    for (const p of [...peerFns]) p.leave?.(id);
  };
  return { t, deliver, join, leave };
}

/**
 * Real transport. Resolves once we have our own peer id (signalling may still be
 * finding the others: watch onPeer).
 */
export async function trystero(roomId, { appId = APP_ID } = {}) {
  const { joinRoom } = await import('trystero');
  const room = joinRoom({ appId, identity: 'none' }, roomId);
  const { t, deliver, join, leave } = makeBase();
  const msg = room.makeAction('m');
  msg.onMessage((m, ctx) => { if (m && typeof m.t === 'string') deliver(m.t, m.d, ctx.peerId); });
  room.onPeerJoin(({ peerId }) => join(peerId));
  room.onPeerLeave(({ peerId }) => leave(peerId));
  room.onError?.((e) => { console.warn('[net] trystero', e?.code ?? e, e?.message ?? '', e); t.onError?.(e); });
  t.id = (await room.getSelf()).peerId;
  t.kind = 'trystero';
  t.send = (type, data, to) => {
    const target = to == null ? undefined : to;
    msg.send({ t: type, d: data }, target ? { target } : undefined).catch((e) => console.warn('[net] send', type, e?.message ?? e));
  };
  t.close = () => { for (const id of [...t.peers]) leave(id); room.leave(); };
  t.room = room; // escape hatch for debugging (room.ping(id) etc.)
  return t;
}

/**
 * In-memory hub: hub.endpoint(id?) makes a transport; every endpoint sees every other.
 * delay/jitter in ms, loss 0..1; a seeded RNG keeps runs repeatable. With delay 0 and
 * no jitter, messages are delivered on the next microtask, in send order.
 * hub.flush() resolves once everything in flight has been delivered.
 */
export function loopbackHub({ delay = 0, jitter = 0, loss = 0, seed = 1, manual = false } = {}) {
  let a = seed | 0;
  const rnd = () => { // mulberry32
    a = (a + 0x6D2B79F5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const eps = new Map(); // id -> {t, deliver, join, leave}
  let inFlight = 0, n = 0;
  const waiters = [];
  const settle = () => { if (inFlight === 0) waiters.splice(0).forEach((f) => f()); };
  // manual: a virtual clock (hub.tick(ms) delivers what's due), so sim-speed tests stay deterministic
  let now = 0, seq = 0;
  const queue = []; // manual: {at, n, run}
  const lastAt = new Map(); // 'from>to' -> delivery time: one pair's messages stay in order (an ordered RTCDataChannel)
  const later = (fn, pair) => {
    inFlight++;
    const run = () => { inFlight--; try { fn(); } finally { settle(); } };
    let ms = delay + (jitter ? (rnd() * 2 - 1) * jitter : 0);
    const base = manual ? now : performance.now();
    if (pair) { ms = Math.max(ms, (lastAt.get(pair) ?? 0) - base); lastAt.set(pair, base + ms); }
    if (manual) { queue.push({ at: now + Math.max(0, ms), n: seq++, run }); return; }
    if (ms <= 0) queueMicrotask(run); else setTimeout(run, ms);
  };
  const hub = {
    stats: { sent: 0, lost: 0, bytes: 0 },
    endpoint(id = `lb${++n}`) {
      const ep = makeBase();
      const { t } = ep;
      t.id = id;
      t.kind = 'loopback';
      eps.set(id, ep);
      t.send = (type, data, to) => {
        if (!eps.has(id)) return;
        const json = JSON.stringify(data ?? null); // what goes over the wire (catches non-serialisable data)
        const targets = to == null ? [...t.peers] : [].concat(to);
        for (const dst of targets) {
          hub.stats.sent++; hub.stats.bytes += json.length + type.length;
          if (loss && rnd() < loss) { hub.stats.lost++; continue; }
          later(() => { if (eps.get(dst)?.t.peers.has(id)) eps.get(dst).deliver(type, JSON.parse(json), id); }, `${id}>${dst}`);
        }
      };
      t.close = () => {
        if (!eps.delete(id)) return;
        for (const other of [...t.peers]) { ep.leave(other); later(() => eps.get(other)?.leave(id)); }
      };
      // everyone already here meets the newcomer (after the usual delay, like a real handshake)
      for (const [oid, other] of eps) if (oid !== id) later(() => { if (eps.has(id) && eps.has(oid)) { ep.join(oid); other.join(id); } });
      return t;
    },
    /** Drop an endpoint without it saying goodbye (a closed tab): peers just see it leave. */
    kill(id) { eps.get(id)?.t.close(); },
    flush() { return new Promise((r) => { waiters.push(r); settle(); }); },
    /** manual: advance the virtual clock by ms and deliver everything due, in time order. */
    tick(ms) {
      now += ms;
      for (;;) {
        let k = -1;
        for (let i = 0; i < queue.length; i++) if (queue[i].at <= now && (k < 0 || queue[i].at < queue[k].at || (queue[i].at === queue[k].at && queue[i].n < queue[k].n))) k = i;
        if (k < 0) break;
        queue.splice(k, 1)[0].run();
      }
    },
    get now() { return now; },
  };
  return hub;
}
