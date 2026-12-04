/**
 * Tiny byte codec for snapshots: unsigned / zigzag varints, then base64 so the
 * bytes ride inside the transport's JSON messages ({t, d}).
 */
export class Writer {
  constructor(n = 4096) { this.b = new Uint8Array(n); this.n = 0; }
  room(k) {
    if (this.n + k <= this.b.length) return;
    const nb = new Uint8Array(Math.max(this.b.length * 2, this.n + k));
    nb.set(this.b.subarray(0, this.n));
    this.b = nb;
  }
  /** Unsigned varint (7 bits per byte). */
  uv(v) {
    this.room(5);
    v >>>= 0;
    while (v >= 0x80) { this.b[this.n++] = (v & 0x7f) | 0x80; v >>>= 7; }
    this.b[this.n++] = v;
  }
  /** Signed varint (zigzag): small magnitudes, either sign, take one byte. */
  sv(v) { this.uv((v << 1) ^ (v >> 31)); }
  bytes() { return this.b.subarray(0, this.n); }
}

export class Reader {
  constructor(bytes) { this.b = bytes; this.i = 0; }
  uv() {
    let v = 0, s = 0, c;
    do { c = this.b[this.i++]; v |= (c & 0x7f) << s; s += 7; } while (c & 0x80);
    return v >>> 0;
  }
  sv() { const u = this.uv(); return (u >>> 1) ^ -(u & 1); }
  get done() { return this.i >= this.b.length; }
}

export function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromB64(str) {
  const s = atob(str);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
