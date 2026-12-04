/**
 * Online co-op, guest side. Hears `begin` (onBegin: main.js builds a Puppet run), decodes
 * every `snap` into a SnapshotDecoder (the puppet, if any, draws it), hears `end`, logs
 * sizes, and sends input / picks to the host.
 */
import { SnapshotDecoder } from './snapshot.js';
import { BTN } from './host.js';

export class NetGuest {
  constructor(t, { hostId = null, log = true } = {}) {
    this.t = t;
    this.hostId = hostId;
    this.log = log;
    this.dec = new SnapshotDecoder();
    this.begin = null;
    this.seat = null; // my seat index
    this.q = 0;
    this.cnt = new Array(5).fill(0);
    this.held = 0;
    this.stats = { snaps: 0, bytes: 0, events: 0, maxSnap: 0, firstT: null, lastT: null };
    this.lastLog = 0;
    this.onSnap = null; // (msg, events) => void
    this.wx = 0; this.wz = 0; // the move I last sent (the puppet predicts my hero with it)
    this.hostLeft = false;
    this.offs = [
      t.on('bye', (d, from) => this.lost(from)), // the host closed its tab
      t.onPeer(null, (id) => this.lost(id)), // ... or dropped
      t.on('begin', (d, from) => {
        this.hostId ??= from;
        if (from !== this.hostId) return;
        t.send('in', [-1, 0, 0, 0, ...this.cnt], from); // got it (the host re-sends begin until it hears from us)
        if (this.begin && this.begin.seed === d.seed && !this.end) return; // a re-send of this run's begin
        if (this.begin) { this.dec = new SnapshotDecoder(); this.resyncAsked = false; } // a new run in the same lobby
        this.begin = d;
        this.end = null;
        this.seat = d.seats.find((s) => s.peer === t.id)?.i ?? null;
        if (log) console.log(`[net] guest: online run begins: ${d.map}, difficulty ${d.diff}, my seat ${this.seat}`, d);
        this.onBegin?.(d);
      }),
      // the run is over: my summary, my profile after the host's seatSave, my run log
      t.on('end', (d, from) => {
        if (from !== this.hostId) return;
        t.send('endok', {}, from);
        if (this.end && this.end.time === d.time) return; // a re-send
        this.end = d;
        if (log) console.log(`[net] guest: run over (${d.outcome})`);
        this.puppet?.finish(d);
      }),
      t.on('snap', (d, from) => {
        if (from !== this.hostId) return;
        const ev = this.dec.decode(d);
        // broken stream: ask for a key frame, and ask again every 8 snapshots in case the ask was lost
        if (ev === null) { if (!this.resyncAsked || ++this.brokenN % 8 === 0) { this.resyncAsked = true; this.t.send('resync', {}, this.hostId); } return; }
        this.brokenN = 0;
        this.resyncAsked = false;
        const size = JSON.stringify(d).length + 4;
        const s = this.stats, now = typeof performance !== 'undefined' ? performance.now() : 0;
        s.snaps++; s.bytes += size; s.events += ev.length; s.maxSnap = Math.max(s.maxSnap, size);
        s.firstT ??= now; s.lastT = now;
        this.onSnap?.(d, ev);
        this.puppet?.onSnap(d, ev);
        if (log && now - this.lastLog > 5000) {
          this.lastLog = now;
          const secs = Math.max(0.001, (s.lastT - s.firstT) / 1000);
          const me = this.me();
          console.log(`[net] guest: snap #${d.q} ${size} B (avg ${Math.round(s.bytes / s.snaps)} B, ${(s.bytes / secs / 1024).toFixed(1)} KB/s), ${this.dec.state.mobs.size} mobs, ${ev.length} events; me: ${me ? `${me.hero} (${me.x.toFixed(1)}, ${me.z.toFixed(1)}) hp ${me.hp}/${me.maxHp}` : '-'}`);
        }
      }),
    ];
  }

  /** The host is gone: the puppet ends the run with the rewards so far. */
  lost(id) {
    if (id == null || id !== this.hostId || this.hostLeft) return;
    this.hostLeft = true;
    if (this.log) console.log('[net] guest: the host left');
    this.puppet?.hostLeft();
  }

  /** My seat as the last snapshot has it. */
  me() { return this.seat == null ? null : this.dec.seats().find((s) => s.i === this.seat) ?? null; }
  /** My open card choice (seatSlow.ch), or null. */
  choice() { return this.dec.seat[this.seat]?.ch ?? null; }

  /** Send the controls: (wx, wz) world-space move direction, held buttons {a, x, y, l, r}. */
  input(wx, wz, held = {}) {
    let h = 0;
    for (const [k, i] of Object.entries(BTN)) {
      const on = !!held[k];
      if (on && !(this.held & (1 << i))) this.cnt[i]++; // a new press
      if (on) h |= 1 << i;
    }
    this.held = h;
    const ix = Math.round(wx * 100), iz = Math.round(wz * 100);
    let x = ix / 100, z = iz / 100;
    const m = Math.hypot(x, z);
    if (m > 1) { x /= m; z /= m; }
    this.wx = x; this.wz = z; // exactly what the host will apply
    this.t.send('in', [this.q++, ix, iz, h, ...this.cnt], this.hostId);
  }
  /** One tap of a button (counted even if it falls between two input messages). */
  press(k) { this.cnt[BTN[k]]++; }

  pick(i) { const c = this.choice(); if (c) this.t.send('pick', { n: c.n, i }, this.hostId); }
  reroll() { const c = this.choice(); if (c) this.t.send('reroll', { n: c.n }, this.hostId); }
  banish() { const c = this.choice(); if (c) this.t.send('banish', { n: c.n }, this.hostId); }

  /** Dev: walk in a slow circle at 30/s (hop every 3 s) so the host sees this guest's hero move. Returns stop(). */
  fakeInput(on = true) {
    clearInterval(this.fake);
    this.fake = null;
    if (!on) { this.input(0, 0); return null; }
    let k = 0;
    this.fake = setInterval(() => {
      k++;
      const a = k / 30 * 0.8;
      if (k % 90 === 0) this.press('a');
      this.input(Math.sin(a), Math.cos(a));
    }, 1000 / 30);
    return () => this.fakeInput(false);
  }

  close() { this.fakeInput(false); this.offs.splice(0).forEach((f) => f()); }
}
