import * as THREE from 'three';
import { mobGeometry, MATS } from '../assets/models.js';
import { MOBS, BOSSES } from '../data/mobs.js';
import { BossBrain } from './bossBrain.js';
import { TAU, rand } from '../util.js';
import { FlowField, HOP_MAX, FLOW_FAR } from './flow.js';
import { STEP } from './world.js';

/**
 * All enemies. Regular + elite mobs of a type share one InstancedMesh (one draw
 * call per type); bosses and titans get their own mesh. Tiers:
 *   0 regular · 1 elite · 2 boss · 3 titan
 * A uniform grid (rebuilt each frame) answers "who is near X" quickly.
 */
const CELL = 4;
const CAP = 420;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const ELITE_TINT = new THREE.Color(1.3, 0.75, 0.85);
const RING_ELITE = new THREE.Color('#ff3b6b');
const RING_BOSS = new THREE.Color('#ff9a1f');
const WHITE = new THREE.Color(1, 1, 1);
const GRAVITY = 26;
/** Charged high jump: wind-up, highest ledge it reaches, how many can be winding up at once. */
const HJ_WIND = 0.85;
const HJ_MAX = 7.5;
const HJ_LIVE = 8;

export const TIER_NAMES = ['Thug', 'Elite', 'Boss', 'Crime Titan'];

let nextId = 1;

/**
 * Is mob m on the level of floor y, for an area effect lying on that floor? Its feet are no more
 * than a hop above it (on a car, mid-hop, up a stair) and its body reaches down to it (a flyer
 * swooping, the top of a stair below). A thug on a deck 5 m up, or in the street under one, isn't.
 */
export function reaches(m, y) {
  const my = m.y ?? 0;
  return my <= y + 1.6 && my + (m.height ?? 1.8) + (m.def?.fly ?? 0) >= y - 0.3;
}

export class MobManager {
  constructor(run) {
    this.run = run;
    this.scene = run.scene;
    this.list = [];
    this.batches = new Map(); // model -> {mesh, n}
    this.grid = new Map();
    this.cap = 340;
    this.flow = new FlowField(run.world); // path around buildings and up ramps (flow.js)
    this.hjLive = 0; // high jumps winding up or in the air
    this.hjCd = 0;

    const blobGeo = new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2);
    this.blobs = new THREE.InstancedMesh(blobGeo, new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.3, depthWrite: false }), CAP + 40);
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.scene.add(this.blobs);

    const ringGeo = new THREE.TorusGeometry(1, 0.08, 4, 18).rotateX(Math.PI / 2);
    this.rings = new THREE.InstancedMesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#ffffff' }), 80);
    this.rings.frustumCulled = false;
    this.scene.add(this.rings);
  }

  batch(model) {
    let b = this.batches.get(model);
    if (!b) {
      const mesh = new THREE.InstancedMesh(mobGeometry(model), MATS.flat, CAP);
      mesh.frustumCulled = false;
      mesh.count = 0;
      for (let i = 0; i < CAP; i++) mesh.setColorAt(i, WHITE);
      this.scene.add(mesh);
      b = { mesh, n: 0 };
      this.batches.set(model, b);
    }
    return b;
  }

  /** Warm up instanced meshes for a roster so the first spawn doesn't hitch. */
  prepare(ids) {
    for (const id of ids) this.batch(MOBS[id].model);
  }

  get alive() {
    let n = 0;
    for (const m of this.list) if (!m.dead && m.tier < 2) n++;
    return n;
  }

  /** Spawn a regular/elite mob (tier 0/1). */
  spawn(typeId, x, z, elite = false) {
    const def = MOBS[typeId];
    const sc = this.run.mobScale();
    const hp = def.hp * sc.hp * (elite ? 7 : 1);
    const m = this.make({
      def, typeId, tier: elite ? 1 : 0, x, z, hp,
      dmg: def.dmg * sc.dmg * (elite ? 1.6 : 1),
      speed: def.speed * (elite ? 0.92 : 1) * rand(0.92, 1.08) * (this.run.diff.speed ?? 1),
      radius: def.radius * (elite ? 1.45 : 1),
      scale: elite ? 1.45 : 1,
      xp: def.xp * (elite ? 6 : 1) * sc.xp,
    });
    m.y = m.gy = this.run.spawnY(x, z); // up on an island / tier (map.spawnTop), else the street
    if (!elite) this.batch(def.model);
    else this.batch(def.model);
    return m;
  }

  /** Spawn a boss (tier 2) or titan (tier 3) from data/mobs.js BOSSES. */
  spawnBoss(bossId, x, z, titanCfg = null) {
    const def = BOSSES[bossId];
    const sc = this.run.mobScale(true);
    const tier = def.titan ? 3 : 2;
    const m = this.make({
      def, typeId: bossId, tier, x, z, hp: def.hp * sc.hp, dmg: def.dmg * sc.dmg,
      speed: def.speed, radius: def.radius, scale: def.scale, xp: 0,
    });
    m.boss = def;
    m.titanCfg = titanCfg;
    m.y = m.gy = this.run.world.standY(x, z); // boss pads and altars up on a block / roof / island: on its top
    m.mesh = new THREE.Mesh(mobGeometry(def.model), MATS.flat);
    m.mesh.scale.setScalar(def.scale);
    this.scene.add(m.mesh);
    m.brain = new BossBrain(this.run, m);
    return m;
  }

  make(o) {
    const m = {
      id: nextId++, ...o, maxHp: o.hp, vx: 0, vz: 0, kx: 0, kz: 0,
      facing: rand(0, TAU), atkT: rand(0.3, 1), wind: 0, windKind: null, rangedT: rand(0.5, 2),
      slowT: 0, slow: 0, rootT: 0, burnT: 0, burnDps: 0, burnTick: 0, flash: 0, spawnT: 0,
      dead: false, deathT: 0, phase: rand(0, TAU), zoneSlow: 0, fear: false, armor: o.def.armor ?? 0,
      y: 0, vy: 0, grounded: true, hopCd: 0, flowT: 0, losT: rand(0, 0.3), progT: rand(0, 0.6), lastD: Infinity,
      gy: 0, stuckT: 0, hj: null, climb: 0,
      height: (o.def.h ?? 1.8) * (o.scale ?? 1),
    };
    this.list.push(m);
    return m;
  }

  // ── spatial queries ─────────────────────────────────────────
  key(cx, cz) { return (cx + 2048) * 4096 + (cz + 2048); }

  rebuildGrid() {
    for (const arr of this.grid.values()) arr.length = 0;
    for (const m of this.list) {
      if (m.dead) continue;
      const k = this.key(Math.floor(m.x / CELL), Math.floor(m.z / CELL));
      let arr = this.grid.get(k);
      if (!arr) { arr = []; this.grid.set(k, arr); }
      arr.push(m);
    }
  }

  /**
   * Calls fn(m) for every live mob whose body overlaps the circle (x, z, r). y (a floor height):
   * only mobs on that floor's level (see reaches); null = any height (targeting, line of fire).
   */
  each(x, z, r, fn, y = null) {
    if (y != null && !this.run.world.levels) y = null; // flat maps: everything is on the street
    const pad = 3; // biggest radius we care about
    const c0x = Math.floor((x - r - pad) / CELL), c1x = Math.floor((x + r + pad) / CELL);
    const c0z = Math.floor((z - r - pad) / CELL), c1z = Math.floor((z + r + pad) / CELL);
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const arr = this.grid.get(this.key(cx, cz));
        if (!arr) continue;
        for (const m of arr) {
          if (m.dead) continue;
          const dx = m.x - x, dz = m.z - z, rr = r + m.radius;
          if (dx * dx + dz * dz <= rr * rr && (y == null || reaches(m, y))) fn(m);
        }
      }
    }
  }

  /**
   * Live mobs within r of (x, z) on the floor y (default: the floor there, Run.floorNear: the
   * hero's, the thug's, the level). Area hits, splashes and "anyone near?" checks use this, so a
   * blast on a deck doesn't reach the street below. Pass y = null for any height.
   */
  near(x, z, r, y = this.floorAt(x, z)) {
    const out = [];
    this.each(x, z, r, (m) => out.push(m), y);
    return out;
  }

  count(x, z, r, y = this.floorAt(x, z)) {
    let n = 0;
    this.each(x, z, r, () => n++, y);
    return n;
  }

  floorAt(x, z) {
    return this.run.world.levels ? this.run.floorNear(x, z) : null;
  }

  /** 'strongest' ranks by tier only (boss > elite > regular); closest wins within a tier. */
  static priority(m) {
    return m.tier;
  }

  /** Candidates in range sorted: strongest (tier, then closest) or nearest. */
  candidates(x, z, range, mode) {
    const out = [];
    const p = this.run.player;
    const fromHero = Math.abs(x - p.x) < 1 && Math.abs(z - p.z) < 1;
    for (const m of this.list) {
      if (m.dead || m.spawnT < 0.5) continue;
      const dx = m.x - x, dz = m.z - z;
      // range is horizontal: standing on a roof never shortens your reach
      const d2 = dx * dx + dz * dz;
      if (d2 > range * range) continue;
      // on another level (a deck above, the street below): only thugs the hero can see
      if (fromHero && Math.abs((m.y ?? 0) - p.y) > 1 && !this.heroSees(m)) continue;
      m._d2 = d2;
      out.push(m);
    }
    if (mode === 'nearest') out.sort((a, b) => a._d2 - b._d2);
    else out.sort((a, b) => MobManager.priority(b) - MobManager.priority(a) || a._d2 - b._d2);
    return out;
  }

  /**
   * Line of sight from the hero's chest to a thug's middle: sampled every
   * 0.6m against walls, decks and ramps (world.solidAt at that height).
   * Cached per thug for 0.25s; only asked about thugs on another level.
   */
  heroSees(m) {
    const run = this.run, p = run.player;
    if (m._seeT > run.time && m._seeP === p) return m._see;
    const ax = p.x, ay = p.y + 1.1, az = p.z;
    const bx = m.x, by = (m.y ?? 0) + (m.height ?? 1.8) * 0.5, bz = m.z;
    const steps = Math.ceil(Math.hypot(bx - ax, by - ay, bz - az) / 0.6);
    let see = true;
    for (let i = 1; i < steps; i++) {
      const k = i / steps;
      if (run.world.solidAt(ax + (bx - ax) * k, az + (bz - az) * k, 0, ay + (by - ay) * k)) { see = false; break; }
    }
    m._see = see;
    m._seeT = run.time + 0.25;
    m._seeP = p;
    return see;
  }

  /**
   * Best single target. mode: 'strongest' (bosses > elites > regular, then closest),
   * 'nearest', 'cluster' (the mob with the most others around it; bosses win ties).
   */
  target(x, z, range, mode = 'strongest') {
    if (mode === 'cluster') {
      const c = this.candidates(x, z, range, 'nearest');
      if (!c.length) return null;
      let best = null, bestN = -1;
      const step = Math.max(1, Math.floor(c.length / 40));
      for (let i = 0; i < c.length; i += step) {
        const n = this.count(c[i].x, c[i].z, 3) + c[i].tier * 3;
        if (n > bestN) { bestN = n; best = c[i]; }
      }
      return best;
    }
    return this.candidates(x, z, range, mode)[0] ?? null;
  }

  targets(x, z, range, n, mode = 'strongest') {
    return this.candidates(x, z, range, mode).slice(0, n);
  }

  // ── simulation ─────────────────────────────────────────────
  update(dt) {
    const run = this.run;
    const p0 = run.player; // seat 0: the flow field leads to this hero
    const multi = run.seats.length > 1;
    const s0 = run.stats; // solo: the hero's stats (fear: co-op uses the nearest hero's)
    const decoys = run.combat.decoys;
    this.rebuildGrid();
    const world = run.world;
    this.flow.update(dt, p0.x, p0.z, p0.grounded ? p0.y : p0.ground);
    this.hjCd -= dt;

    for (const m of this.list) {
      if (m.dead) { m.deathT += dt; continue; }
      m.spawnT = Math.min(1, m.spawnT + dt * 3);
      m.flash = Math.max(0, m.flash - dt * 6);
      m.phase += dt * (m.speed * 1.6);

      // status
      if (m.burnT > 0) {
        m.burnT -= dt;
        m.burnTick -= dt;
        if (m.burnTick <= 0) {
          m.burnTick = 0.5;
          run.asSeat(m.burnSeat, () => run.hit(m, m.burnDps * 0.5, null, { isBurn: true, noCrit: true, color: '#ff8a3d' }));
          if (m.dead) continue;
        }
      }
      m.rootT -= dt;
      m.slowT -= dt;
      // co-op: go after the nearest living hero
      const p = multi ? run.nearestPlayer(m.x, m.z) : p0;
      m.tgtP = p;
      const pdist = Math.hypot(p.x - m.x, p.z - m.z) || 0.001;
      const fs = multi ? p.seat.stats : s0;
      m.fear = fs.fearRadius > 0 && pdist < fs.fearRadius + m.radius;
      if (m.brain) m.brain.update(dt, pdist);
      // a boss that moves itself (the chase raid's Snitch: game/chaseBrain.js): none of the walking below
      if (m.brain?.drive) { m.brain.drive(dt); m.zoneSlow = 0; continue; }

      // chase the player, or a cardboard decoy that's closer (bosses aren't fooled)
      let tgt = p;
      if (m.tier < 2 && decoys.length) {
        let best = Infinity;
        for (const d of decoys) {
          const dd = Math.hypot(d.x - m.x, d.z - m.z);
          if (dd < d.lure && dd < best) { best = dd; tgt = d; }
        }
      }
      const dx = tgt.x - m.x, dz = tgt.z - m.z;
      const dist = tgt === p ? pdist : Math.hypot(dx, dz) || 0.001;

      // movement
      let sp = m.speed;
      if (m.slowT > 0) sp *= 1 - m.slow;
      if (m.zoneSlow) sp *= 1 - m.zoneSlow;
      if (m.fear) sp *= 1 - (fs.fearSlow || 0.3);
      if (m.rootT > 0 || m.wind > 0 || m.brain?.busy) sp = 0;
      const touch = m.radius + tgt.radius;
      let want = 1;
      const r = m.def.ranged;
      if (r && dist < r.keep) want = dist < r.keep * 0.7 ? -0.6 : 0;
      if (dist < touch + 0.05) want = 0;
      let nx = dx / dist, nz = dz / dist;
      const fly = m.def.fly;
      // the floor the target stands on: another level means path up/down, jump, climb or fly
      const tgtY = tgt === p ? (p.grounded ? p.y : p.ground) : 0;
      const dy = tgtY - m.y;
      const level = tgt === p && Math.abs(dy) > 1.2;
      if (level && !fly && !r && want <= 0) want = 1; // under or over the hero: don't stand there swinging
      let flowHop = false;
      if (!fly && want > 0 && (dist > 2.5 || level) && !m.hj && !m.climb) {
        // walls in the way (buildings, containers, anything too tall to hop), the hero
        // on another level, or no progress for a while: follow the flow field (flow.js)
        m.losT -= dt;
        if (m.losT <= 0) {
          m.losT = 0.3;
          if (tgt === p && (level || this.flow.blockedLine(m.x, m.z, p.x, p.z, m.y))) m.flowT = Math.max(m.flowT, 0.6);
          // stuck below the hero: no route up, or the way round is much longer than a jump
          if (level && dy > HOP_MAX - 0.2 && dist < 10) {
            const steps = this.flow.stepsFrom(m.x, m.z, m.y);
            m.stuck = steps === FLOW_FAR || steps > dist * 0.5 + 12;
          } else m.stuck = false;
        }
        m.progT -= dt;
        if (m.progT <= 0) {
          m.progT = 1;
          if (tgt === p && m.rootT <= 0 && sp > 0.5 && dist > m.lastD - 0.4) { m.flowT = Math.max(m.flowT, 3); if (level && dy > 0) m.stuck = true; }
          m.lastD = dist;
        }
        if (m.flowT > 0 && tgt === p && p === p0) {
          m.flowT -= dt;
          const f = this.flow.dir(m.x, m.z, m.y);
          if (f) { nx = f.x; nz = f.z; flowHop = f.hop; }
        }
      }
      if (!fly) {
        m.stuckT = m.stuck && level && dy > 0 ? m.stuckT + dt : Math.max(0, m.stuckT - dt * 2);
        if (m.stuckT > (m.def.climb ? 0.4 : 1.1) && m.grounded && !m.hj && !m.climb && sp > 0) {
          const look = m.radius + 0.6;
          // climbers scale the wall in front of them; anyone else (or a climber with a deck overhead) jumps
          if (m.def.climb && world.topAt(m.x + nx * look, m.z + nz * look) > m.y + 1 && world.ceilAt(m.x, m.z, m.y + 0.3) > tgtY + 1) m.climb = 6;
          else this.startHighJump(m, tgtY, dist);
        }
      }
      // hop onto / over low props (cars, crates, fences, docks) in the way, or up to the player
      if (!fly && !m.hj && !m.climb) {
        m.hopCd -= dt;
        if (m.grounded && m.hopCd <= 0 && sp > 0 && (want > 0 || (tgt === p && p.y > m.y + 0.4 && dist < touch + 1.6))) {
          const look = m.radius + 0.7;
          const ax = m.x + nx * look, az = m.z + nz * look;
          const cap = m.height < 1 ? HOP_MAX * 0.75 : HOP_MAX; // rats and dogs hop lower
          const top = world.groundAt(ax, az, m.y, cap);
          if ((top > m.y + STEP - 0.1 || (flowHop && top > m.y + 0.2)) && (flowHop || !world.rampAt(ax, az))) {
            m.vy = Math.sqrt(2 * GRAVITY * (top - m.y + 0.45));
            m.grounded = false;
            m.hopCd = 0.6;
          }
        }
      }
      m.vx = nx * sp * want;
      m.vz = nz * sp * want;
      if (m.brain?.dash) { m.vx = m.brain.dash.vx; m.vz = m.brain.dash.vz; }
      if (m.hj) {
        // charged high jump: crouch (telegraphed), then straight up and over onto the ledge
        const j = m.hj;
        m.vx = m.vz = 0;
        if (j.wind > 0) {
          j.wind -= dt;
          if (j.wind <= 0) {
            m.vy = Math.sqrt(2 * GRAVITY * Math.max(0.5, j.ly - m.y + 1.1));
            m.grounded = false;
            run.fx.burstAt(m.x, m.y + 0.1, m.z, '#d8d2c8', 8, 3, 0.35, 0.8);
          }
        } else if (m.y > j.ly + 0.2) {
          const hx = j.lx - m.x, hz = j.lz - m.z, hd = Math.hypot(hx, hz);
          if (hd > 0.05) { const st = Math.min(hd, j.hs * dt); m.x += (hx / hd) * st; m.z += (hz / hd) * st; }
        }
      } else if (m.climb) {
        // climbers go straight up whatever they're pressed against, then step onto the top
        m.climb = Math.max(0, m.climb - dt);
        m.vx = nx * sp * 0.6;
        m.vz = nz * sp * 0.6;
        m.vy = 0;
        m.grounded = false;
        const look = m.radius + 0.6;
        const wall = world.topAt(m.x + nx * look, m.z + nz * look);
        const under = world.groundAt(m.x, m.z, m.y);
        if (under > m.y - 0.6 && under > 0.3) { m.y = Math.max(m.y, under); m.climb = 0; } // over the lip: step on
        else if (wall < m.y + 0.2 || m.y > tgtY + 0.5 || world.ceilAt(m.x, m.z, m.y + 0.2) < m.y + m.height || !level) m.climb = 0;
        else m.y += 3.4 * dt;
      }
      m.x += (m.vx + m.kx) * dt;
      m.z += (m.vz + m.kz) * dt;
      if (fly) {
        // flyers rise and dive to the hero's level
        const wy = Math.max(tgtY, 0);
        m.y += Math.max(-6 * dt, Math.min(5 * dt, (wy - m.y) * Math.min(1, dt * 2.5)));
        m.gy = world.groundAt(m.x, m.z, m.y);
      } else if (!m.climb) {
        // stick to the floor (ramps), or fall / land on whatever is under us. No fall damage.
        const g = world.groundAt(m.x, m.z, m.y);
        if (m.grounded && m.vy <= 0 && m.y - g < 0.5) m.y = g;
        else {
          m.vy -= GRAVITY * dt;
          if (m.vy > 0) { const c = world.ceilAt(m.x, m.z, m.y + 0.3); if (m.y + m.height > c) m.vy = 0; }
          m.y += m.vy * dt;
          if (m.y <= g) {
            m.y = g; m.vy = 0; m.grounded = true;
            if (m.hj && m.hj.wind <= 0) this.endHighJump(m);
          } else m.grounded = false;
        }
        m.gy = m.y;
        // maps with raised floors: shoved (or spawned) into the side of a tier / island? pop up onto its top
        if (run.map.spawnTop && m.y < 0.1 && m.grounded && world.solidAt(m.x, m.z, 0)) { const sy = world.standY(m.x, m.z); if (sy > 0) m.y = m.gy = sy; }
      }
      const kd = Math.exp(-8 * dt);
      m.kx *= kd;
      m.kz *= kd;
      if (!m.brain?.busy || m.brain?.dash) {
        const tf = m.brain?.dash ? Math.atan2(m.vx, m.vz) : Math.atan2(nx, nz);
        let d = tf - m.facing;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        m.facing += d * Math.min(1, dt * 8);
      }
      m.zoneSlow = 0;

      // melee
      m.atkT -= dt;
      if (m.wind > 0) {
        m.wind -= dt;
        if (m.wind <= 0) {
          if (m.windKind === 'melee') {
            // reach is measured from where the mob stands (it may have hopped up onto a car too)
            if (tgt !== p) { if (dist <= touch + (m.def.reach ?? 0.5) + 0.4) run.combat.hitDecoy(tgt); }
            else if (Math.hypot(p.x - m.x, p.z - m.z) <= touch + (m.def.reach ?? 0.5) + 0.4 && p.y - m.y <= m.height * 0.85 + (m.def.fly ?? 0) && m.y - p.y < 1.2) run.hurtPlayer(m.dmg, m, p.seat);
          } else if (m.windKind === 'ranged') {
            this.fireRanged(m);
          }
          m.windKind = null;
        }
      } else if (m.rootT <= 0 && !m.brain?.busy) {
        if (dist <= touch + (m.def.reach ?? 0.5) && m.atkT <= 0) {
          m.wind = 0.28;
          m.windKind = 'melee';
          m.atkT = m.def.atkCd ?? 1.2;
        } else if (r && tgt === p && dist <= r.range && (m.rangedT -= dt) <= 0) {
          m.wind = 0.4;
          m.windKind = 'ranged';
          m.rangedT = r.cd * rand(0.85, 1.2);
        }
      }

      // leash: stragglers far behind get recycled back into the fight
      if (m.tier < 2 && pdist > 62) {
        const a = Math.atan2(p.x - m.x, p.z - m.z) + Math.PI + rand(-0.6, 0.6);
        const [sx, sz] = run.spawnPoint(a, p, true); // around the hero it was chasing (on its level)
        m.x = sx;
        m.z = sz;
        m.spawnT = 0;
        m.y = run.spawnY(sx, sz); m.vy = 0; m.grounded = true; m.flowT = 0; m.climb = 0; m.stuckT = 0;
        if (m.hj) this.endHighJump(m);
      }
    }

    // separation (push overlapping mobs apart) + keep out of the player + obstacles
    for (const m of this.list) {
      if (m.dead) continue;
      if (!m.def.fly) {
        this.each(m.x, m.z, m.radius, (o) => {
          if (o === m || Math.abs(o.y - m.y) > 1.2) return;
          const dx = m.x - o.x, dz = m.z - o.z;
          const d = Math.hypot(dx, dz) || 0.01;
          const overlap = m.radius + o.radius - d;
          if (overlap <= 0) return;
          const wm = m.tier >= 2 ? 0.05 : o.tier >= 2 ? 0.95 : 0.5;
          m.x += (dx / d) * overlap * wm;
          m.z += (dz / d) * overlap * wm;
        });
        const bx = m.x, bz = m.z;
        if (!(m.hj && m.hj.wind <= 0) && !m.brain?.air) world.collide(m, m.radius, m.y, m.height); // mid-leap: sail over the lip
        // wall slam: a thug knocked hard into a wall (m.slam set by an ability) takes damage
        if (m.slam && !m.dead) {
          if (m.slam.until < run.time) m.slam = null;
          else if ((bx !== m.x || bz !== m.z) && Math.hypot(m.kx, m.kz) > 2.5) {
            const s = m.slam;
            m.slam = null;
            m.kx = m.kz = 0;
            run.fx.burst(m.x, 0.8, m.z, '#d8d2c8', 10, 4, 0.35);
            run.shake(0.08);
            run.hit(m, s.dmg, s.ability, { noCrit: false, color: '#ffb0a0', slam: true });
            s.onSlam?.(m);
          }
        }
      }
      for (const st of run.seats) {
        const p = st.player;
        if (multi && p.dead) continue;
        const dx = m.x - p.x, dz = m.z - p.z;
        const d = Math.hypot(dx, dz) || 0.01;
        const min = m.radius + p.radius;
        if (d < min && Math.abs(p.y - m.y) < m.height * 0.7) {
          m.x = p.x + (dx / d) * min;
          m.z = p.z + (dz / d) * min;
        }
      }
    }

    // remove finished corpses
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i];
      if (m.dead && m.hj) this.endHighJump(m);
      if (m.dead && m.deathT > 0.4) {
        if (m.mesh) { this.scene.remove(m.mesh); }
        this.list[i] = this.list[this.list.length - 1];
        this.list.pop();
      }
    }
    this.draw();
  }

  /**
   * Telegraphed charged high jump onto the hero's ledge: a warning circle where
   * it will land, a crouch, then a leap. Landing on the hero hurts.
   */
  startHighJump(m, ly, dist) {
    const p = m.tgtP ?? this.run.player, w = this.run.world;
    if (this.hjLive >= HJ_LIVE || this.hjCd > 0 || m.rootT > 0 || m.brain?.busy) return;
    if (ly - m.y > HJ_MAX || dist > 10) return;
    if (w.ceilAt(m.x, m.z, m.y + 0.3) < ly + 2) return; // a deck overhead: can't jump from here
    // land on the hero's floor, a step short of the hero
    const d = dist || 1, back = Math.min(1.6, d * 0.5);
    let lx = p.x - ((p.x - m.x) / d) * back, lz = p.z - ((p.z - m.z) / d) * back;
    if (Math.abs(w.groundAt(lx, lz, ly + 0.3) - ly) > 0.4) { lx = p.x; lz = p.z; }
    const boss = m.tier >= 2;
    const wind = boss ? 1.2 : HJ_WIND;
    // flight above the ledge ≈ 2·√(2·0.9/g); move over the lip in that time
    const air = 2 * Math.sqrt(1.8 / GRAVITY) + Math.sqrt(2 * Math.max(0.5, ly - m.y + 1.1) / GRAVITY) * 0.2;
    const hd = Math.hypot(lx - m.x, lz - m.z);
    const r = boss ? m.radius + 1.6 : 1.3;
    const run = this.run;
    const tele = run.telegraphs.add('circle', { x: lx, z: lz, r, y: ly }, wind + air + 0.25, (tt) => {
      if (m.dead) return;
      run.hurtIn((pp) => Math.abs(pp.y - ly) < 1.4 && run.telegraphs.constructor.contains(tt, pp.x, pp.z, pp.radius * 0.5), m.dmg * (boss ? 1 : 0.6), m);
      run.fx.burstAt(lx, ly + 0.15, lz, '#d8d2c8', boss ? 16 : 8, boss ? 5 : 3, 0.35, 0.8);
      if (boss) run.shake(0.12);
    });
    if (tele) tele.owner = m;
    m.hj = { wind, lx, lz, ly, hs: Math.max(5, hd / Math.max(0.25, air * 0.8)), tele };
    m.stuckT = 0;
    m.stuck = false;
    this.hjLive++;
    this.hjCd = 0.12;
  }

  endHighJump(m) {
    if (!m.hj) return;
    m.hj = null;
    this.hjLive = Math.max(0, this.hjLive - 1);
    m.flowT = 0;
    m.lastD = Infinity;
  }

  fireRanged(m) {
    const p = m.tgtP ?? this.run.player;
    const r = m.def.ranged;
    const n = r.spread ?? 1;
    const base = Math.atan2(p.x - m.x, p.z - m.z);
    for (let i = 0; i < n; i++) {
      const a = base + (i - (n - 1) / 2) * 0.22;
      const y0 = m.y + (m.def.fly ?? 0) + 1.1 * m.scale, dh = Math.hypot(p.x - m.x, p.z - m.z) || 1;
      this.run.enemyShot({ x: m.x, z: m.z, y: y0, vy: Math.max(-12, Math.min(12, ((p.y + 0.8 - y0) * r.speed) / dh)), angle: a, speed: r.speed, dmg: r.dmg * this.run.mobScale().dmg * (m.tier === 1 ? 1.5 : 1), color: r.color, size: r.size, src: m });
    }
  }

  draw() {
    for (const b of this.batches.values()) b.n = 0;
    let blobs = 0, rings = 0;
    const t = this.run.time;
    for (const m of this.list) {
      const deathK = m.dead ? Math.min(1, m.deathT / 0.35) : 0;
      const grow = m.spawnT < 1 ? 0.3 + 0.7 * m.spawnT : 1;
      const crouch = m.hj && m.hj.wind > 0 ? 1 + 0.35 * Math.min(1, 1 - m.hj.wind / HJ_WIND) : 1;
      const squash = (1 + m.flash * 0.18) * crouch;
      const sc = m.scale * grow * (1 - deathK * 0.6);
      const walk = Math.hypot(m.vx, m.vz) > 0.2 ? 1 : 0;
      const sway = Math.sin(m.phase) * 0.1 * walk;
      let pitch = 0;
      if (m.wind > 0) pitch = m.windKind === 'melee' ? -0.25 : -0.15; // lean back on wind-up
      else if (m.atkT > (m.def.atkCd ?? 1) - 0.15) pitch = 0.45; // lunge
      if (m.brain?.pose) pitch = m.brain.pose;
      pitch += deathK * 1.4;
      const fly = m.def.fly ? m.def.fly + Math.sin(m.phase * 1.7) * 0.15 : 0;
      const bob = Math.abs(Math.sin(m.phase)) * 0.06 * walk * m.scale;
      _e.set(pitch, m.facing, sway);
      _q.setFromEuler(_e);
      _p.set(m.x, (m.y ?? 0) + fly + bob - deathK * 0.3, m.z);
      _s.set(sc / squash ** 0.5, sc * squash ** -0.5 * (m.flash > 0 ? 0.9 : 1), sc / squash ** 0.5);
      _m.compose(_p, _q, _s);

      if (m.mesh) {
        m.mesh.matrixAutoUpdate = false;
        m.mesh.matrix.copy(_m);
      } else {
        const b = this.batch(m.def.model);
        if (b.n >= CAP) continue;
        b.mesh.setMatrixAt(b.n, _m);
        _c.copy(m.tier === 1 ? ELITE_TINT : WHITE);
        if (m.burnT > 0) _c.lerp(new THREE.Color(1.4, 0.6, 0.3), 0.35 + 0.2 * Math.sin(t * 20));
        if (m.rootT > 0 || m.slowT > 0) _c.lerp(new THREE.Color(0.6, 0.65, 0.75), 0.5);
        if (m.tintUntil > t) _c.lerp(m.tintColor, 0.45); // status tint (heroes/common.js tint())
        if (m.flash > 0) _c.lerp(new THREE.Color(3, 3, 3), Math.min(1, m.flash));
        b.mesh.setColorAt(b.n, _c);
        b.n++;
      }
      if (!m.dead && blobs < CAP + 40) {
        const r = m.radius * 1.15 * grow;
        _m.makeScale(r, 1, r).setPosition(m.x, m.gy + 0.03, m.z);
        this.blobs.setMatrixAt(blobs++, _m);
      }
      if (!m.dead && m.tier >= 1 && rings < 80) {
        const r = m.radius * 1.25 + Math.sin(t * 4) * 0.05;
        _m.makeScale(r, 1, r).setPosition(m.x, m.gy + 0.08, m.z);
        this.rings.setColorAt(rings, m.tier === 1 ? RING_ELITE : RING_BOSS);
        this.rings.setMatrixAt(rings++, _m);
      }
    }
    for (const b of this.batches.values()) {
      b.mesh.count = b.n;
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
    }
    this.blobs.count = blobs;
    this.blobs.instanceMatrix.needsUpdate = true;
    this.rings.count = rings;
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const b of this.batches.values()) this.scene.remove(b.mesh);
    for (const m of this.list) if (m.mesh) this.scene.remove(m.mesh);
    this.scene.remove(this.blobs, this.rings);
  }
}
