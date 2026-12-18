import { surf, STEP } from './world.js';

/**
 * Flow field toward the player for ground mobs, in 3D. The arena is cut into
 * 2m cells and every cell gets up to LAYERS floors ("nodes"): the ground, a low
 * prop top, a ramp, a deck, a rooftop... each with the headroom above it.
 * Edges between neighbouring cells are worked out once from the static world:
 *   walk — you step onto the highest floor within STEP (ramps, flat ground,
 *          and stepping or falling off a ledge: going down is always allowed)
 *   hop  — a floor up to HOP_MAX higher (low props, kerbs, loading docks)
 * and need room for a body. A BFS from the player's floor gives every node its
 * step distance; a mob walks toward the neighbour with the smallest distance
 * (dir), hopping when that edge is a hop. Rebuilt when the player changes floor
 * node (at most every REBUILD seconds).
 *
 * Mobs only follow the field when walking straight at the player isn't working
 * (a wall in the way, the player on another level, or no progress for a while);
 * see MobManager.update. Floors the field can't reach are what the mobs' charged
 * high jump, climbing and flying are for.
 */
export const HOP_MAX = 1.8;
const CELL = 2;
const LAYERS = 3;
const FIT = 1.5; // headroom a mob needs
const REBUILD = 0.3;
const FAR = 0xffff;
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export class FlowField {
  constructor(world) {
    this.world = world;
    this.half = world.half;
    // islands (map.spawnTop): a long drop between you and the hero counts as a wall (go round by the bridge)
    this.gaps = !!world.map.spawnTop;
    const n = (this.n = Math.ceil((this.half * 2) / CELL));
    const N = n * n;
    this.cnt = new Uint8Array(N);
    this.nh = new Float32Array(N * LAYERS); // floor height
    this.nc = new Float32Array(N * LAYERS); // headroom top (underside of what's above)
    this.nr = new Uint8Array(N * LAYERS); // ramp floor: 1 = slopes along x, 2 = along z (walk up it lengthwise)
    this.dist = new Uint16Array(N * LAYERS).fill(FAR);
    this.queue = new Int32Array(N * LAYERS);
    this.walk = new Int32Array(N * LAYERS * 8).fill(-1);
    this.hop = new Int32Array(N * LAYERS * 8).fill(-1);
    this.pn = -1;
    this.t = 0;
    this.out = { x: 0, z: 0, hop: false, d: FAR };
    this.buildNodes();
    this.buildEdges();
  }

  buildNodes() {
    const { world, n, cnt, nh, nc, nr } = this;
    const iv = [];
    for (let cz = 0; cz < n; cz++) {
      for (let cx = 0; cx < n; cx++) {
        const c = cz * n + cx;
        const x = (cx + 0.5) * CELL - this.half, z = (cz + 0.5) * CELL - this.half;
        if (Math.abs(x) > this.half - 1.5 || Math.abs(z) > this.half - 1.5) continue;
        iv.length = 0;
        const cell = world.cellAt(x, z);
        for (const r of cell.rects) {
          // walkable level pieces are exact; walls and props get a little padding
          // floors (snapped to this 2m grid by world.js) are exact; walls and props get a little padding
          const pad = r.kind === 'deck' || r.kind === 'ramp' || r.kind === 'roof' ? 0 : 0.4;
          if (!(x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad)) continue;
          const top = r.ramp ? surf(r, Math.max(r.x0, Math.min(x, r.x1)), Math.max(r.z0, Math.min(z, r.z1))) : r.h;
          iv.push([r.y0 ?? 0, top, r.ramp ? (r.ramp.axis === 'x' ? 1 : 2) : 0]);
        }
        for (const o of cell.circles) {
          const pad = o.h > HOP_MAX ? 0.4 : 0;
          if ((x - o.x) ** 2 + (z - o.z) ** 2 < (o.r + pad) ** 2) iv.push([0, o.h, 0]);
        }
        iv.sort((a, b) => a[0] - b[0]);
        // merge overlapping solid intervals; a floor sits on top of each one (and on the ground)
        const merged = [];
        for (const [lo, hi, rp] of iv) {
          const last = merged[merged.length - 1];
          if (last && lo <= last[1] + 0.05) { if (hi >= last[1]) { last[2] = hi > last[1] ? rp : last[2] || rp; last[1] = hi; } }
          else merged.push([lo, hi, rp]);
        }
        let k = 0;
        const add = (h, ceil, rp) => {
          if (k >= LAYERS || ceil - h < FIT || h > 40) return;
          nh[c * LAYERS + k] = h;
          nc[c * LAYERS + k] = ceil;
          nr[c * LAYERS + k] = rp;
          k++;
        };
        if (!merged.length || merged[0][0] > 0.05) add(0, merged.length ? merged[0][0] : Infinity, 0);
        for (let i = 0; i < merged.length; i++) add(merged[i][1], i + 1 < merged.length ? merged[i + 1][0] : Infinity, merged[i][2]);
        cnt[c] = k;
      }
    }
  }

  /** Floor node in cell c that something arriving at height y lands on (highest within `up`, with room). */
  land(c, y, up) {
    const { cnt, nh, nc } = this;
    let best = -1;
    for (let k = 0; k < cnt[c]; k++) {
      const i = c * LAYERS + k, h = nh[i];
      if (h <= y + up && (best < 0 || h > nh[best])) best = i;
    }
    if (best < 0) return -1;
    return nc[best] >= Math.max(y, nh[best]) + FIT ? best : -1;
  }

  buildEdges() {
    const { n, cnt, nh, nc, nr, walk, hop } = this;
    const inCount = new Int32Array(n * n * LAYERS + 1);
    for (let c = 0; c < n * n; c++) {
      const cx = c % n, cz = (c / n) | 0;
      for (let k = 0; k < cnt[c]; k++) {
        const a = c * LAYERS + k, ha = nh[a];
        for (let d = 0; d < 8; d++) {
          const nx = cx + NB[d][0], nz = cz + NB[d][1];
          if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
          const j = nz * n + nx;
          if (d >= 4) {
            // diagonals only when both sides are open at about this height (no corner cutting)
            const s1 = this.land(cz * n + nx, ha, STEP), s2 = this.land(nz * n + cx, ha, STEP);
            if (s1 < 0 || s2 < 0 || ha - nh[s1] > 0.6 || ha - nh[s2] > 0.6) continue;
          }
          let w = this.land(j, ha, STEP);
          // along a ramp the floor climbs ~1m per cell: that's still a walk (its sides are walls)
          const ax = d < 2 ? 1 : d < 4 ? 2 : 0;
          const wr = ax ? this.land(j, ha, 1.25) : -1;
          if (wr >= 0 && wr !== w && (nr[a] === ax || nr[wr] === ax)) w = wr;
          if (w >= 0) { walk[a * 8 + d] = w; inCount[w]++; }
          const hpn = this.land(j, ha, HOP_MAX);
          if (hpn >= 0 && hpn !== w && nh[hpn] > ha + STEP && nc[a] >= nh[hpn] + 1.2) { hop[a * 8 + d] = hpn; inCount[hpn]++; }
        }
      }
    }
    // reverse adjacency (CSR) so the BFS can walk edges backwards from the player
    const N = n * n * LAYERS;
    this.inStart = new Int32Array(N + 1);
    for (let i = 0; i < N; i++) this.inStart[i + 1] = this.inStart[i] + inCount[i];
    this.inFrom = new Int32Array(this.inStart[N]);
    const fill = this.inStart.slice(0, N);
    for (let a = 0; a < N; a++) {
      for (let d = 0; d < 8; d++) {
        const w = walk[a * 8 + d], h = hop[a * 8 + d];
        if (w >= 0) this.inFrom[fill[w]++] = a;
        if (h >= 0) this.inFrom[fill[h]++] = a;
      }
    }
  }

  cellOf(x, z) {
    const cx = Math.floor((x + this.half) / CELL), cz = Math.floor((z + this.half) / CELL);
    if (cx < 0 || cz < 0 || cx >= this.n || cz >= this.n) return -1;
    return cz * this.n + cx;
  }

  /** Floor node under something standing at (x, y, z): the highest floor at or just above its feet. */
  nodeAt(x, z, y) {
    const c = this.cellOf(x, z);
    if (c < 0 || !this.cnt[c]) return -1;
    let best = -1, low = -1;
    for (let k = 0; k < this.cnt[c]; k++) {
      const i = c * LAYERS + k;
      if (this.nh[i] <= y + 0.6 && (best < 0 || this.nh[i] > this.nh[best])) best = i;
      if (low < 0 || this.nh[i] < this.nh[low]) low = i;
    }
    return best >= 0 ? best : low;
  }

  /** Is there no floor at about height y here (a wall, or nothing you can walk or hop onto)? */
  isWall(x, z, y = 0) {
    const c = this.cellOf(x, z);
    return c < 0 || this.land(c, y, HOP_MAX) < 0;
  }

  update(dt, px, pz, py = 0) {
    this.t -= dt;
    const s = this.nodeAt(px, pz, py);
    if (s < 0 || s === this.pn || this.t > 0) return;
    this.pn = s;
    this.t = REBUILD;
    const { dist, queue, inStart, inFrom } = this;
    dist.fill(FAR);
    let head = 0, tail = 0;
    dist[s] = 0;
    queue[tail++] = s;
    while (head < tail) {
      const b = queue[head++], d = dist[b] + 1;
      for (let e = inStart[b]; e < inStart[b + 1]; e++) {
        const a = inFrom[e];
        if (dist[a] <= d) continue;
        dist[a] = d;
        queue[tail++] = a;
      }
    }
  }

  /** Steps from (x, y, z) to the player along the field (FAR = can't get there). */
  stepsFrom(x, z, y) {
    const a = this.nodeAt(x, z, y);
    return a < 0 ? FAR : this.dist[a];
  }

  /**
   * Where to walk from (x, y, z) toward the player: a shared {x, z, hop, d}
   * (unit direction, whether that step is a hop, steps left) or null if unknown.
   */
  dir(x, z, y = 0) {
    const a = this.nodeAt(x, z, y);
    if (a < 0) return null;
    const { dist, walk, hop } = this;
    let best = dist[a], bn = -1, bh = false;
    for (let d = 0; d < 8; d++) {
      const w = walk[a * 8 + d], h = hop[a * 8 + d];
      if (w >= 0 && dist[w] < best) { best = dist[w]; bn = w; bh = false; }
      if (h >= 0 && dist[h] < best) { best = dist[h]; bn = h; bh = true; }
    }
    if (bn < 0 || best === FAR) return null;
    const c = (bn / LAYERS) | 0;
    const tx = ((c % this.n) + 0.5) * CELL - this.half, tz = (((c / this.n) | 0) + 0.5) * CELL - this.half;
    const dx = tx - x, dz = tz - z, l = Math.hypot(dx, dz) || 1;
    const o = this.out;
    o.x = dx / l; o.z = dz / l; o.hop = bh; o.d = dist[a];
    return o;
  }

  /** Is there a wall (at height y) on the straight line between two points? */
  blockedLine(x0, z0, x1, z1, y = 0) {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.ceil(d / (CELL * 0.75));
    for (let i = 1; i < steps; i++) {
      const k = i / steps;
      const x = x0 + (x1 - x0) * k, z = z0 + (z1 - z0) * k;
      if (this.isWall(x, z, y)) return true;
      if (this.gaps && y > 1.5) {
        const l = this.land(this.cellOf(x, z), y, HOP_MAX);
        if (l >= 0 && this.nh[l] < y - 1.5) return true;
      }
    }
    return false;
  }
}

export { FAR as FLOW_FAR };
