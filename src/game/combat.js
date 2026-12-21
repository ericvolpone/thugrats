import * as THREE from 'three';
import { propGeometry, MATS, createHeroModel } from '../assets/models.js';
import { zoneTexture, ZONE_LOOK } from './zoneTex.js';
import { styleZoneMaterial, ZU } from './zoneStyle.js';
import { rand, TAU, paint, C } from '../util.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sfx } from '../audio.js';
import { Save } from '../save.js';
import { crewSpeed } from '../heroes/common.js';
import { HOP_MAX } from './flow.js';
import { STEP } from './world.js';

const GOON_GRAVITY = 26;
const GOON_FAR = 18; // further than this from the hero: blink back to them
const GOON_STUCK = 2.2; // seconds without getting closer: blink back

const GOON_MODES = ['nearest', 'strongest', 'cluster'];

/**
 * Everything the hero's abilities put into the world: bullets, enemy shots,
 * lobbed throwables, ground zones, traps, drive-by cars, orbiting cash,
 * hit-contract marks and hired goons.
 */
const MAX_B = 500, MAX_E = 300, MAX_L = 60, MAX_O = 40;
/**
 * Is shot height y "above the floor" (a constant like 0.7) rather than an
 * absolute muzzle height, for a shooter standing on a floor at height f?
 * Floor-relative shot heights are always under 2.5; a muzzle is always above
 * the shooter's feet. On a low prop (f <= 2.5) the two can only be told apart
 * by comparing with the feet.
 */
const isRel = (y, f) => (f > 2.5 ? y < 2.5 : y < f + 0.3);
/** Most hits per second an aura / orbit lands on one thug. */
const AURA_MAX_RATE = 8;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/**
 * Aura models (full colour; instance colour stays white). `face`: point along the
 * orbit instead of tumbling. Every model is built around the origin, ~0.8m across.
 */
const AURA_MODELS = {
  cash() {
    const g = C('#3d8a4a'), g2 = C('#5fb06a'), band = C('#f2e6c4'), ink = C('#1f4f2a');
    const parts = [];
    for (let i = 0; i < 4; i++) parts.push(paint(new THREE.BoxGeometry(0.62, 0.06, 0.3).translate((i % 2) * 0.03 - 0.015, i * 0.065, (i % 3) * 0.02 - 0.02), i % 2 ? g : g2, 0.04));
    parts.push(paint(new THREE.BoxGeometry(0.14, 0.28, 0.32).translate(0, 0.1, 0), band, 0.02));
    parts.push(paint(new THREE.BoxGeometry(0.12, 0.01, 0.1).translate(0.2, 0.235, 0), ink, 0));
    parts.push(paint(new THREE.BoxGeometry(0.12, 0.01, 0.1).translate(-0.2, 0.235, 0), ink, 0));
    // a loose bill fluttering on top
    parts.push(paint(new THREE.BoxGeometry(0.6, 0.015, 0.28).rotateY(0.5).rotateZ(0.2).translate(0.05, 0.32, 0), g2, 0.03));
    return mergeGeometries(parts).translate(0, -0.12, 0);
  },
  glove() {
    const red = C('#d42a22'), dark = C('#8a1812'), white = C('#f4f0e6'), lace = C('#f2f2f2');
    return mergeGeometries([
      paint(new THREE.SphereGeometry(0.3, 12, 10).scale(1, 0.95, 1.15).translate(0, 0, 0.12), red, 0.04), // fist
      paint(new THREE.SphereGeometry(0.13, 10, 8).scale(1, 1, 1.5).translate(0.24, -0.05, 0.08), red, 0.04), // thumb
      paint(new THREE.BoxGeometry(0.42, 0.05, 0.2).translate(0, 0.27, 0.12), dark, 0.02), // knuckle seam
      paint(new THREE.CylinderGeometry(0.2, 0.22, 0.32, 12).rotateX(Math.PI / 2).translate(0, -0.02, -0.22), red, 0.04), // cuff
      paint(new THREE.CylinderGeometry(0.225, 0.225, 0.08, 12).rotateX(Math.PI / 2).translate(0, -0.02, -0.38), white, 0.02), // cuff band
      paint(new THREE.BoxGeometry(0.04, 0.03, 0.26).translate(0, 0.2, -0.22), lace, 0),
      paint(new THREE.BoxGeometry(0.16, 0.03, 0.03).translate(0, 0.2, -0.16), lace, 0),
      paint(new THREE.BoxGeometry(0.16, 0.03, 0.03).translate(0, 0.2, -0.27), lace, 0),
      // the string back to the hero
      paint(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 4).rotateX(Math.PI / 2).translate(0, 0, -0.85), C('#c8b088'), 0),
    ]); // +Z (the fist) points away from the hero
  },
  shuriken() {
    const steel = C('#c9d2dc'), edge = C('#f4f8ff'), dark = C('#3a3f4a');
    const parts = [paint(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 12), steel, 0.02), paint(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 8), dark, 0)];
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.ConeGeometry(0.11, 0.42, 3).rotateZ(-Math.PI / 2).scale(1, 0.25, 1).translate(0.3, 0, 0);
      parts.push(paint(blade.rotateY((i / 4) * TAU), (p) => (Math.hypot(p.x, p.z) > 0.36 ? edge : steel), 0.02));
    }
    return mergeGeometries(parts);
  },
  drone() {
    const body = C('#3a3f4a'), arm = C('#6a7080'), rotor = C('#c8d0dc'), cam = C('#111'), led = C('#ff3b3b'), led2 = C('#5dff9a');
    const parts = [
      paint(new THREE.BoxGeometry(0.28, 0.1, 0.34), body, 0.03),
      paint(new THREE.BoxGeometry(0.2, 0.05, 0.22).translate(0, 0.07, 0), C('#9aa4b4'), 0.02),
      paint(new THREE.SphereGeometry(0.07, 8, 6).translate(0, -0.07, 0.14), cam, 0),
      paint(new THREE.BoxGeometry(0.04, 0.04, 0.04).translate(0.08, 0.02, 0.18), led2, 0),
      paint(new THREE.BoxGeometry(0.04, 0.04, 0.04).translate(-0.08, 0.02, 0.18), led, 0),
    ];
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      parts.push(paint(new THREE.BoxGeometry(0.05, 0.04, 0.36).rotateY(Math.atan2(x, z)).translate(x * 0.13, 0, z * 0.13), arm, 0));
      parts.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 0.08, 6).translate(x * 0.25, 0.04, z * 0.25), body, 0));
      parts.push(paint(new THREE.CylinderGeometry(0.15, 0.15, 0.012, 14).translate(x * 0.25, 0.09, z * 0.25), rotor, 0.04));
      parts.push(paint(new THREE.BoxGeometry(0.3, 0.015, 0.03).rotateY(x * z * 0.6).translate(x * 0.25, 0.1, z * 0.25), C('#2a2a2a'), 0));
    }
    return mergeGeometries(parts).scale(1.5, 1.5, 1.5);
  },
};
const AURA_MOTION = { cash: 'tumble', glove: 'radial', shuriken: 'flat', drone: 'face' };

const LOB_COLORS = { grenade: '#4f7d2f', molotov: '#d9a441', cement: '#a9a49a', dynamite: '#c8281e', bottle: '#3a8f4a', pipe: '#8a8f99', pudding: '#e8b86b', gas: '#7fc24a', smoke: '#555a60', c4: '#e8e2cf', firework: '#ff4fa3', slime: '#7dff7a', knife: '#c9d2dc' };
const ZONE_COLORS = { fire: '#ff6a1a', cement: '#9c978c', gas: '#7fc24a', ice: '#8fd8ff', smoke: '#6b6f78', slime: '#62e05a', void: '#5a2a8a', glass: '#bfe8d0' };

export class Combat {
  constructor(run) {
    this.run = run;
    const scene = (this.scene = run.scene);
    const inst = (geo, mat, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.frustumCulled = false;
      m.count = 0;
      for (let i = 0; i < n; i++) m.setColorAt(i, _c.set(1, 1, 1));
      scene.add(m);
      return m;
    };
    this.bullets = [];
    this.bMesh = inst(new THREE.BoxGeometry(0.11, 0.11, 0.7), new THREE.MeshBasicMaterial(), MAX_B);
    this.eshots = [];
    this.eMesh = inst(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial(), MAX_E);
    this.lobs = [];
    this.lMesh = inst(new THREE.IcosahedronGeometry(0.24, 0), new THREE.MeshLambertMaterial({ flatShading: true }), MAX_L);
    this.orbits = [];
    this.oMesh = inst(paint(new THREE.BoxGeometry(0.7, 0.3, 0.45), C('#ffffff')), MATS.flat, MAX_O);
    this.auraMeshes = {}; // model -> InstancedMesh (made on first use)
    this.inst = inst;
    this.zones = [];
    this.traps = [];
    this.cars = [];
    this.marks = [];
    this.goons = [];
    this.decoys = []; // cardboard cut-outs thugs walk to and beat on instead of you
    this.decoyPool = [];
    this.shadows = []; // shadow copies of the hero that do dashes (the real hero stays put)
    this.shadowPool = [];
    this.shadowMat = new THREE.MeshBasicMaterial({ color: '#2a1840', transparent: true, opacity: 0.6, depthWrite: false });
    this.zoneGeo = new THREE.CircleGeometry(1, 28).rotateX(-Math.PI / 2);
    this.trapGeo = (() => {
      const parts = [];
      for (let i = 0; i < 3; i++) parts.push(paint(new THREE.CylinderGeometry(0.1, 0.1, 0.6, 6).rotateZ(Math.PI / 2).translate(0, 0.12 + (i === 2 ? 0.17 : 0), (i === 2 ? 0 : i - 0.5) * 0.2), C('#c8281e')));
      return parts;
    })();
  }

  // ── bullets ──
  /**
   * A bullet. Heights: callers pass y as "above the floor" (0.5–0.8) or as an
   * absolute muzzle height; a low y is lifted onto the floor it's fired from (the
   * hero's, or the thug's a proc fires from), so shots from a deck start on the
   * deck. Unless o.vy is given, the bullet tilts toward the middle of the first
   * thug along its line, so it can shoot down off a roof or up at one. It flies
   * in 3D: it only hits thugs at its height and dies inside walls and decks.
   */
  shoot(o) {
    if (this.bullets.length >= MAX_B) return;
    const s = Math.sin(o.angle), c = Math.cos(o.angle);
    let y = this.shotY(o.x, o.z, o.y ?? 0.7);
    const speed = o.speed, range = o.range ?? 18;
    let vy = o.vy ?? this.aimVy(o.x, o.z, y, s, c, range, speed);
    // shooting down off a deck: leave from chest height (where line of sight is checked
    // from) so the shot clears the edge you're standing on instead of clipping it
    const p = this.run.player;
    if (o.vy == null && vy < 0 && Math.hypot(o.x - p.x, o.z - p.z) < 2.5 && y < p.y + 1.1) {
      y = p.y + 1.1;
      vy = this.aimVy(o.x, o.z, y, s, c, range, speed);
    }
    this.bullets.push({
      x: o.x, z: o.z, y, vy, vx: s * speed, vz: c * speed, angle: o.angle, left: range, x0: o.x, z0: o.z, y0: y,
      dmg: o.dmg, pierce: o.pierce ?? 0, bounce: o.bounce ?? 0, size: o.size ?? 1, color: o.color ?? '#ffe38a',
      ability: o.ability, hit: new Set(), explode: o.explode, knock: o.knock ?? 0.8, speed, onHit: o.onHit, seat: this.run.seat,
    });
    this.run.net?.shot(this.bullets[this.bullets.length - 1]);
    this.run.fx.muzzleAt(o.x, y, o.z);
  }

  /** Absolute spawn height for a shot at (x, z) with height y (floor-relative if low). */
  shotY(x, z, y) {
    const p = this.run.player;
    if (Math.hypot(x - p.x, z - p.z) < 2.5) return isRel(y, p.y) ? p.y + y : y; // the hero's own shot
    // a proc fired from a thug: use that thug's floor
    let floor = null, bd = 1.2;
    this.run.mobs.each(x, z, 1.2, (m) => { const d = Math.hypot(m.x - x, m.z - z); if (d < bd) { bd = d; floor = m.y ?? 0; } });
    if (floor == null) floor = this.run.world.groundAt(x, z, p.y + 0.5);
    return isRel(y, floor) ? floor + y : y;
  }

  /** Vertical speed that takes a bullet from height y to the middle of the first thug along its line (0 if level). */
  aimVy(x, z, y, s, c, range, speed) {
    let best = null, bd = Infinity;
    this.run.mobs.each(x + s * range * 0.5, z + c * range * 0.5, range * 0.5 + 1, (m) => {
      if (m.dead) return;
      const dx = m.x - x, dz = m.z - z, along = dx * s + dz * c;
      if (along <= 0 || along > range) return;
      if (Math.abs(dx * c - dz * s) > (m.radius ?? 0.5) + 0.9) return;
      if (along < bd) { bd = along; best = m; }
    });
    if (!best) return 0;
    const dy = (best.y ?? 0) + (best.height ?? 1.8) * 0.5 - y;
    if (Math.abs(dy) < 0.6) return 0; // same level: fly flat like always
    return Math.max(-speed, Math.min(speed, dy / Math.max(0.05, bd / speed)));
  }

  enemyShot(o) {
    if (this.eshots.length >= MAX_E) return;
    this.eshots.push({ x: o.x, z: o.z, y: o.y ?? 1, vy: o.vy ?? 0, vx: Math.sin(o.angle) * o.speed, vz: Math.cos(o.angle) * o.speed, life: 4, dmg: o.dmg, color: o.color ?? '#fff', size: o.size ?? 0.25, src: o.src });
    this.run.net?.eshot(this.eshots[this.eshots.length - 1]);
  }

  /**
   * A thrown thing arcing from the hero (or o.x, o.z) to (tx, tz). It leaves from the thrower's
   * floor and comes down on the floor at the target (off a roof into the street, up onto a deck).
   */
  lob(o) {
    const p = this.run.player;
    if (this.lobs.length >= MAX_L) return o.onLand(o.tx, o.tz);
    const x0 = o.x ?? p.x, z0 = o.z ?? p.z;
    const fy0 = o.x == null ? p.ground ?? p.y : this.run.floorNear(x0, z0), fy1 = this.run.floorNear(o.tx, o.tz);
    this.lobs.push({ x0, z0, fy0, fy1, tx: o.tx, tz: o.tz, t: 0, dur: o.dur ?? 0.7, kind: o.kind, onLand: o.onLand, small: o.small, h: o.h ?? (o.small ? 1.5 : 3.2), color: o.color, seat: this.run.seat });
    this.run.net?.lob(this.lobs[this.lobs.length - 1]);
  }

  /** Height of lob l at progress k (0..1): hand height on the thrower's floor, down onto the target's. */
  lobY(l, k) {
    const a = (l.fy0 ?? 0) + 1, b = (l.fy1 ?? 0) + 0.2;
    return a + (b - a) * k + Math.sin(k * Math.PI) * l.h;
  }

  zone(o) {
    const color = o.color ?? ZONE_COLORS[o.kind] ?? '#888';
    const map = zoneTexture(o.kind);
    const mesh = new THREE.Mesh(this.zoneGeo, styleZoneMaterial(new THREE.MeshBasicMaterial({ color: map && o.kind === 'fire' ? '#ffffff' : color, map, transparent: true, opacity: 0.45, depthWrite: false }), color));
    // on maps with raised floors the patch lies on the level under it (the floor nearest the hero's height)
    const fy = this.run.floorNear(o.x, o.z);
    mesh.position.set(o.x, fy + 0.07 + (this.zoneY = ((this.zoneY ?? 0) + 0.002) % 0.02), o.z);
    mesh.rotation.y = rand(0, TAU);
    mesh.scale.setScalar(o.r);
    mesh.renderOrder = 1;
    // Ground effects off (pause menu): the zone works the same, it just isn't drawn. Read per
    // cast, so toggling it changes zones cast from then on (stacked transparent zones are what
    // costs frames: fill rate, not the damage logic)
    const hidden = !Save.groundFx();
    if (!hidden) this.scene.add(mesh);
    this.zones.push({ ...o, fy, t: 0, tick: 0, mesh, hidden, seat: this.run.seat });
  }

  trap(o) {
    const g = new THREE.Group();
    for (const geo of this.trapGeo) g.add(new THREE.Mesh(geo, MATS.flat));
    const fy = o.y ?? this.run.levelNear(o.x, o.z); // dropped by the hero: the level under it, not a thug's
    g.position.set(o.x, fy, o.z);
    g.rotation.y = rand(0, TAU);
    this.scene.add(g);
    this.traps.push({ ...o, fy, mesh: g, arm: 0.6, t: 0, seat: this.run.seat });
  }

  car(o) {
    const mesh = new THREE.Mesh(propGeometry('car'), MATS.flat);
    const s = Math.sin(o.angle), c = Math.cos(o.angle);
    const len = 30;
    const x0 = o.x - s * len, z0 = o.z - c * len;
    const fy = this.run.floorNear(o.x, o.z);
    mesh.position.set(x0, fy, z0);
    mesh.rotation.y = o.angle;
    this.scene.add(mesh);
    this.cars.push({ ...o, fy, mesh, x: x0, z: z0, vx: s * 42, vz: c * 42, left: len * 2, hit: new Set(), seat: this.run.seat });
    sfx('car', 0.2);
  }

  orbit(o) {
    this.orbits.push({ ...o, t: 0, angle: rand(0, TAU), hitT: new Map(), seat: this.run.seat });
  }

  /**
   * A shadow copy of the hero dashes from (x, z) along `angle` for `len` over
   * `dur` seconds, then fades. Used for charges so the player never loses control.
   * onStep(x, z, k) runs every frame with progress k (0..1).
   */
  shadow({ x, z, angle, len, dur = 0.28, onStep, color }) {
    let model = this.shadowPool.pop();
    if (!model) {
      model = createHeroModel(this.run.hero.model);
      model.root.scale.setScalar(1.15);
      model.root.traverse((o) => { if (o.isMesh) { o.material = this.shadowMat; o.renderOrder = 2; } });
    }
    model.root.visible = true;
    this.scene.add(model.root);
    this.shadows.push({ model, x0: x, z0: z, y: this.run.floorNear(x, z), angle, len, dur, t: 0, onStep, color: color ?? '#8a5ac8', seat: this.run.seat });
  }

  /**
   * A flat cardboard cut-out of the hero on a stand. Thugs within `lure` of it
   * walk over and beat on it instead of you (bosses don't fall for it). When its
   * time is up it explodes (onEnd).
   */
  decoy({ x, z, life, lure = 9, ability, onEnd }) {
    let d = this.decoyPool.pop();
    if (!d) {
      const g = new THREE.Group();
      const model = createHeroModel(this.run.hero.model);
      model.root.scale.set(1.15, 1.15, 0.12); // pressed flat: printed cardboard
      model.root.position.z = 0.08;
      g.add(model.root);
      const brown = C('#b88a52'), dark = C('#8a6234');
      const back = mergeGeometries([
        paint(new THREE.BoxGeometry(1.25, 1.75, 0.05).translate(0, 0.95, 0), brown, 0.06), // board behind the print
        paint(new THREE.BoxGeometry(0.08, 1.2, 0.7).rotateX(-0.5).translate(0, 0.55, -0.32), dark, 0.05), // easel leg
        paint(new THREE.BoxGeometry(1.3, 0.06, 0.5).translate(0, 0.03, -0.05), dark, 0.05), // base
      ]);
      g.add(new THREE.Mesh(back, MATS.flat));
      // a dashed ring shows how far it lures
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 48, 1).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: '#ffd98a', transparent: true, opacity: 0.35, depthWrite: false }));
      ring.position.y = 0.06;
      d = { g, ring };
    }
    const fy = this.run.levelNear(x, z);
    d.g.position.set(x, fy, z);
    d.g.rotation.set(0, Math.atan2(this.run.camera.position.x - x, this.run.camera.position.z - z), 0); // face the camera
    d.ring.position.set(x, fy + 0.06, z);
    d.ring.scale.setScalar(lure);
    this.scene.add(d.g, d.ring);
    Object.assign(d, { x, z, y: fy, life, lure, ability, onEnd, t: 0, hitT: 0, radius: 0.5, seat: this.run.seat });
    this.decoys.push(d);
    return d;
  }

  /** A thug landed a hit on a decoy: it wobbles and sheds cardboard. */
  hitDecoy(d) {
    d.hitT = 0.25;
    this.run.fx.burstAt(d.x, (d.y ?? 0) + 1, d.z, '#c8a060', 2, 2.5, 0.35, 0.8);
  }

  /** A faint disc on the ground showing how far an aura reaches (made on first use). */
  orbitDisc(o, p, R) {
    if (!o.disc) {
      const mat = new THREE.MeshBasicMaterial({ color: o.spark ?? o.color ?? '#ffffff', transparent: true, opacity: 0.1, depthWrite: false });
      o.disc = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 64), mat);
      o.disc.rotation.x = -Math.PI / 2;
      this.scene.add(o.disc);
    }
    o.disc.position.set(p.x, (p.ground ?? p.y ?? 0) + 0.06, p.z);
    o.disc.scale.setScalar(Math.max(0.01, R));
  }

  removeOrbitDisc(o) {
    if (!o.disc) return;
    this.scene.remove(o.disc);
    o.disc.geometry.dispose();
    o.disc.material.dispose();
    o.disc = null;
  }

  /** Keep an always-on aura (def.aura) spinning for ability `a`; its count/radius follow the ability's stats. */
  aura(a) {
    let o = this.orbits.find((q) => q.ability === a);
    if (!o) {
      o = { ...a.def.aura, ability: a, life: Infinity, aura: true, t: 0, angle: rand(0, TAU), hitT: new Map(), seat: this.run.seat };
      this.orbits.push(o);
    }
    o.count = a.stat('count');
    o.r = a.stat('area');
  }

  /** Height the objects of orbit / aura o circle at: chest height on its owner (seat). */
  orbitY(o) {
    const p = o.seat?.player ?? this.run.player;
    return (p.y ?? 0) + 0.8;
  }

  mark(mob, delay, cb) {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.07, 4, 16), new THREE.MeshBasicMaterial({ color: '#ff2020' }));
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 0.06), mesh.material);
    const cross2 = cross.clone();
    cross2.rotation.z = Math.PI / 2;
    mesh.add(cross, cross2);
    this.scene.add(mesh);
    this.marks.push({ mob, t: delay, cb, mesh, seat: this.run.seat });
  }

  spawnGoon(o) {
    if (this.goons.filter((g) => g.seat === this.run.seat).length >= 30) return null; // safety net against runaway builds
    const model = createHeroModel(o.model ?? 'goon');
    const p = this.run.player;
    const a = rand(0, TAU);
    // helpers take turns at three target priorities: near the hero, the strongest, the biggest pack
    const mine = this.goons.filter((q) => q.seat === this.run.seat && (q.crew || q.permanent)).length;
    const mode = o.mode ?? (o.permanent ? 'strongest' : GOON_MODES[mine % GOON_MODES.length]);
    const g = { ...o, model, mode, x: p.x + Math.sin(a) * 1.4, z: p.z + Math.cos(a) * 1.4, facing: 0, atkT: 0.3, swing: 0, target: null, retarget: 0, popT: 0, seat: this.run.seat, y: 0, vy: 0, grounded: true, hopCd: 0, losT: 0, flowT: 0, progT: 0.5, lastD: Infinity, stuckT: 0 };
    g.y = this.run.world.groundAt(g.x, g.z, p.y ?? 0);
    g.size = o.permanent ? 1.3 : 0.95; // the Godfather is the big one
    model.root.scale.setScalar(0.01); // pops in (see updateGoons)
    model.root.position.set(g.x, g.y, g.z);
    this.scene.add(model.root);
    this.goons.push(g);
    this.run.fx.burstAt(g.x, g.y + 0.6, g.z, '#ffffff', 14, 3);
    this.run.fx.ring?.(g.x, g.z, 1.2, '#ffffff', 0.35);
    return g;
  }

  // ── update ──
  update(dt) {
    const run = this.run;
    const mobs = run.mobs;
    const home = run.seat; // bullets, zones, orbits... switch to their owner's seat; enemy things use this one

    // player bullets
    let n = 0;
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      run.useSeat(b.seat);
      // fast bullets move in sub-steps so they can't tunnel through small mobs
      const subs = Math.max(1, Math.ceil((b.speed * dt) / 0.7));
      let dead = false;
      for (let sub = 0; sub < subs && !dead; sub++) {
      const h = dt / subs;
      b.x += b.vx * h;
      b.z += b.vz * h;
      b.y += b.vy * h;
      b.left -= b.speed * h;
      dead = b.left <= 0 || b.y < 0 || run.world.solidAt(b.x, b.z, 0, b.y);
      if (!dead) {
        const r = 0.25 * b.size;
        mobs.each(b.x, b.z, r, (m) => {
          if (dead || b.hit.has(m.id)) return;
          // only thugs at the bullet's height (a shot along a deck doesn't hit the street below)
          const mh = m.height ?? 1.8;
          if (Math.abs(b.y - ((m.y ?? 0) + mh * 0.5)) > mh * 0.5 + 0.6) return;
          b.hit.add(m.id);
          b.vy = 0; // pierce on at the height it hit
          run.hit(m, b.dmg, b.ability, { knock: b.knock, fromX: b.x - b.vx, fromZ: b.z - b.vz });
          if (b.explode) run.explode(b.x, b.z, b.explode.r, b.dmg * b.explode.dmg, b.ability, { small: true, color: b.explode.color, y: m.y });
          b.onHit?.(m, b);
          if (b.pierce > 0) { b.pierce--; return; }
          if (b.bounce > 0) {
            b.bounce--;
            let best = null, bd = 64;
            mobs.each(b.x, b.z, 8, (o) => {
              if (b.hit.has(o.id)) return;
              const d = (o.x - b.x) ** 2 + (o.z - b.z) ** 2;
              if (d < bd) { bd = d; best = o; }
            });
            if (best) {
              b.angle = Math.atan2(best.x - b.x, best.z - b.z);
              b.vx = Math.sin(b.angle) * b.speed;
              b.vz = Math.cos(b.angle) * b.speed;
              b.vy = this.aimVy(b.x, b.z, b.y, Math.sin(b.angle), Math.cos(b.angle), 10, b.speed);
              b.left = 10;
              return;
            }
          }
          dead = true;
        });
      }
      }
      if (dead) { if (b.nid != null) run.net?.shotEnd(b); this.bullets[i] = this.bullets[this.bullets.length - 1]; this.bullets.pop(); continue; }
      _e.set(0, b.angle, 0);
      _q.setFromEuler(_e);
      _m.compose(_v.set(b.x, b.y, b.z), _q, _s.set(b.size, b.size, b.size * (b.size > 1.5 ? 1.6 : 1)));
      this.bMesh.setMatrixAt(n, _m);
      this.bMesh.setColorAt(n, _c.set(b.color));
      n++;
    }
    this.bMesh.count = n;
    this.bMesh.instanceMatrix.needsUpdate = true;
    this.bMesh.instanceColor.needsUpdate = true;

    // enemy shots
    run.useSeat(home);
    const multi = run.seats.length > 1;
    n = 0;
    for (let i = this.eshots.length - 1; i >= 0; i--) {
      const s = this.eshots[i];
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      s.y = Math.max(0.2, s.y + s.vy * dt); // aimed up at a hero on a deck (or down from one)
      s.life -= dt;
      let dead = s.life <= 0 || run.world.solidAt(s.x, s.z, 0, s.y);
      // vertical overlap: jump over shots, but standing on a car doesn't make you safe
      if (!dead) {
        for (const st of run.seats) {
          const p = st.player;
          if (multi && p.dead) continue;
          if (Math.abs(s.y - (p.y + 0.6)) < 1.1 + s.size && Math.hypot(s.x - p.x, s.z - p.z) < p.radius + s.size) {
            run.hurtPlayer(s.dmg, s.src, st);
            dead = true;
            break;
          }
        }
      }
      if (dead) { this.eshots[i] = this.eshots[this.eshots.length - 1]; this.eshots.pop(); continue; }
      const pulse = s.size * (1 + Math.sin(run.time * 20 + i) * 0.15);
      _m.makeScale(pulse, pulse, pulse).setPosition(s.x, s.y, s.z);
      this.eMesh.setMatrixAt(n, _m);
      this.eMesh.setColorAt(n, _c.set(s.color));
      n++;
    }
    this.eMesh.count = n;
    this.eMesh.instanceMatrix.needsUpdate = true;
    this.eMesh.instanceColor.needsUpdate = true;

    // lobbed throwables
    n = 0;
    for (let i = this.lobs.length - 1; i >= 0; i--) {
      const l = this.lobs[i];
      run.useSeat(l.seat);
      l.t += dt;
      const k = Math.min(1, l.t / l.dur);
      const x = l.x0 + (l.tx - l.x0) * k, z = l.z0 + (l.tz - l.z0) * k;
      const y = this.lobY(l, k);
      if (k >= 1) {
        this.lobs.splice(i, 1);
        l.onLand(l.tx, l.tz);
        continue;
      }
      _e.set(l.t * 9, l.t * 5, 0);
      _q.setFromEuler(_e);
      const sc = l.small ? 0.6 : 1;
      _m.compose(_v.set(x, y, z), _q, _s.set(sc, sc * (l.kind === 'molotov' ? 1.8 : 1), sc));
      this.lMesh.setMatrixAt(n, _m);
      this.lMesh.setColorAt(n, _c.set(l.color ?? LOB_COLORS[l.kind] ?? '#888'));
      n++;
      if (l.kind === 'molotov' && Math.random() < 0.5) run.fx.burstAt(x, y, z, '#ff9a2a', 1, 0.5, 0.25, 0.6, 0);
    }
    this.lMesh.count = n;
    this.lMesh.instanceMatrix.needsUpdate = true;
    this.lMesh.instanceColor.needsUpdate = true;

    // zones
    ZU.uTime.value = run.time;
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const zn = this.zones[i];
      run.useSeat(zn.seat);
      zn.t += dt;
      const fade = Math.min(1, (zn.life - zn.t) / 0.4);
      const look = zn.hidden ? null : ZONE_LOOK[zn.kind];
      const base = zn.mesh.material.map ? 0.88 : 0.4;
      zn.mesh.material.opacity = base * fade + (zn.kind === 'fire' ? Math.sin(run.time * 18 + i) * 0.08 : 0);
      if (look) {
        zn.mesh.rotation.y += look.spin * dt;
        // splat in, then a slow breathing wobble for gooey stuff
        const grow = look.splat ? Math.min(1, 0.55 + zn.t * 4) : Math.min(1, 0.3 + zn.t * 3);
        const wob = zn.kind === 'slime' ? 1 + Math.sin(run.time * 4 + i) * 0.025 : 1;
        zn.mesh.scale.set(zn.r * grow * wob, 1, zn.r * grow / wob);
        if (look.bubble && Math.random() < dt * 5 * zn.r) {
          const a = rand(0, TAU), r = Math.sqrt(Math.random()) * zn.r * 0.9;
          run.fx.burstAt(zn.x + Math.sin(a) * r, zn.fy + 0.15, zn.z + Math.cos(a) * r, zn.mesh.material.color.getStyle(), 2, 1.2, 0.35, 0.8, 6);
        }
        if (look.puff && Math.random() < dt * 3 * zn.r) {
          const a = rand(0, TAU), r = Math.sqrt(Math.random()) * zn.r * 0.8;
          run.fx.burstAt(zn.x + Math.sin(a) * r, zn.fy + 0.4, zn.z + Math.cos(a) * r, zn.mesh.material.color.getStyle(), 1, 0.6, 1.1, 2.2, -1.2);
        }
        if (look.inward && Math.random() < dt * 10) {
          const a = rand(0, TAU);
          run.fx.burstAt(zn.x + Math.sin(a) * zn.r, zn.fy + 0.3, zn.z + Math.cos(a) * zn.r, '#c08cff', 1, 0.3, 0.5, 0.8, 0);
        }
      }
      if (zn.slow) mobs.each(zn.x, zn.z, zn.r, (m) => { m.zoneSlow = Math.max(m.zoneSlow, m.tier >= 2 ? zn.slow * 0.4 : zn.slow); }, zn.fy);
      if (zn.pull) mobs.each(zn.x, zn.z, zn.r, (m) => {
        if (m.tier >= 2) return;
        const dx = zn.x - m.x, dz = zn.z - m.z, d = Math.hypot(dx, dz) || 1;
        if (d > 0.6) { m.x += (dx / d) * zn.pull * dt * (m.tier ? 0.4 : 1); m.z += (dz / d) * zn.pull * dt * (m.tier ? 0.4 : 1); }
      }, zn.fy);
      if (zn.follow) { zn.x = run.player.x; zn.z = run.player.z; zn.fy = run.player.ground; zn.mesh.position.set(zn.x, zn.fy + 0.07, zn.z); }
      zn.onTick?.(zn, dt);
      if (zn.dps) {
        zn.tick -= dt;
        if (zn.tick <= 0) {
          zn.tick = 0.5;
          mobs.each(zn.x, zn.z, zn.r, (m) => run.hit(m, zn.dps * 0.5, zn.ability, { noCrit: true, isBurn: zn.kind === 'fire', color: zn.kind === 'fire' ? '#ff9a3d' : '#cfe' }), zn.fy);
        }
        if (zn.kind === 'fire' && !zn.hidden && Math.random() < dt * 14 * zn.r) {
          const a = rand(0, TAU), r = Math.sqrt(Math.random()) * zn.r;
          run.fx.burstAt(zn.x + Math.sin(a) * r, zn.fy + 0.2, zn.z + Math.cos(a) * r, Math.random() < 0.5 ? '#ff7a1a' : '#ffd23f', 1, 1.2, 0.5, 1, -3);
        }
      }
      if (zn.t >= zn.life) { this.scene.remove(zn.mesh); zn.mesh.material.dispose(); this.zones.splice(i, 1); }
    }

    // traps
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const t = this.traps[i];
      run.useSeat(t.seat);
      if (!t) continue; // a trigger (chain reactions) can remove other traps mid-loop
      t.t += dt;
      t.arm -= dt;
      t.mesh.position.y = t.fy + Math.abs(Math.sin(t.t * 6)) * 0.05;
      if (Math.random() < dt * 8) run.fx.burstAt(t.x, t.fy + 0.45, t.z, '#ffd23f', 1, 1, 0.3, 0.5, 0);
      if (t.arm <= 0 && mobs.count(t.x, t.z, t.trigger, t.fy) > 0) {
        this.scene.remove(t.mesh);
        this.traps.splice(i, 1);
        if (run.stats.trapRoot) for (const m of mobs.near(t.x, t.z, t.trigger * 2.2, t.fy)) m.rootT = Math.max(m.rootT, m.tier >= 2 ? 0.25 : run.stats.trapRoot);
        t.onTrigger(t.x, t.z);
      }
    }

    // cars
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      run.useSeat(c.seat);
      c.x += c.vx * dt;
      c.z += c.vz * dt;
      c.left -= Math.hypot(c.vx, c.vz) * dt;
      c.mesh.position.set(c.x, c.fy + Math.abs(Math.sin(c.left)) * 0.06, c.z);
      mobs.each(c.x, c.z, c.width * 0.75, (m) => {
        if (c.hit.has(m.id)) return;
        c.hit.add(m.id);
        // fling sideways off the hood
        const side = Math.sign((m.x - c.x) * c.vz - (m.z - c.z) * c.vx) || 1;
        run.hit(m, c.dmg, c.ability, { knock: 10, fromX: m.x - c.vz * side, fromZ: m.z + c.vx * side });
      }, c.fy);
      if (Math.random() < 0.5) run.fx.burstAt(c.x - c.vx * 0.05, c.fy + 0.3, c.z - c.vz * 0.05, '#777', 1, 1, 0.5, 1.2, -1);
      if (c.left <= 0) {
        if (run.stats.nitro && c.ability) run.explode(c.x - c.vx * 0.4, c.z - c.vz * 0.4, 3.2, c.dmg * run.stats.nitro, c.ability);
        this.scene.remove(c.mesh);
        this.cars.splice(i, 1);
      }
    }

    // orbits / auras (cash, gloves, stars, drones; plain boxes for anything else).
    // Damage covers the whole disc: every thug within the radius is hit on a tick
    // whose rate is the number of objects × revolutions per second (as if each
    // object swept past it once per lap), capped at AURA_MAX_RATE hits/s per thug.
    // The objects are spread over 1–3 rings so the art matches the area.
    n = 0;
    const used = {};
    for (let i = this.orbits.length - 1; i >= 0; i--) {
      const o = this.orbits[i];
      run.useSeat(o.seat);
      const p = run.player; // an orbit circles its owner
      o.t += dt;
      o.angle += dt * 3.6;
      if (o.t >= o.life) { this.removeOrbitDisc(o); this.orbits.splice(i, 1); continue; }
      const grow = o.aura ? Math.min(1, o.t * 2) : Math.min(1, o.t * 4, (o.life - o.t) * 4);
      const dmg = o.ability.stat('damage');
      const spin = o.spin ?? 3.6;
      o.angle += dt * (spin - 3.6);
      const R = o.r * grow;
      o.acc = (o.acc ?? 0) + dt * Math.min(AURA_MAX_RATE, (o.count * Math.abs(spin)) / TAU);
      if (o.acc >= 1) {
        o.acc = Math.min(o.acc - 1, 1); // never bank more than one extra tick
        mobs.each(p.x, p.z, R + 0.4, (m) => {
          if (m.dead) return;
          run.hit(m, dmg, o.ability, { knock: (o.knock ?? 3) * 0.35, fromX: p.x, fromZ: p.z });
          o.onHit?.(m);
        }, p.y); // an aura circles at its owner's height
      }
      if (o.aura) this.orbitDisc(o, p, R);
      const rings = o.count >= 7 ? 3 : o.count >= 3 ? 2 : 1;
      let mesh = this.oMesh, motion = 'tumble';
      if (o.model && AURA_MODELS[o.model]) {
        mesh = this.auraMeshes[o.model] ??= this.inst(AURA_MODELS[o.model](), MATS.flat, MAX_O);
        motion = AURA_MOTION[o.model];
      }
      for (let k = 0; k < o.count; k++) {
        // ring ri (outer first) at 100% / ~65% / ~35% of the radius, each ring offset so they don't line up
        const ri = k % rings, perRing = Math.ceil((o.count - ri) / rings), j = Math.floor(k / rings);
        const rr = rings === 1 ? R : R * (1 - (ri / rings) * 0.95);
        const a = o.angle * (ri % 2 ? -0.8 : 1) + (j / perRing) * TAU + ri * 0.9;
        const x = p.x + Math.sin(a) * rr, z = p.z + Math.cos(a) * rr;
        const c = used[mesh.uuid] ?? 0;
        if (c < MAX_O) {
          const bob = Math.sin(run.time * 5 + k) * 0.15;
          if (motion === 'face') _e.set(Math.sin(run.time * 3 + k) * 0.15, a + (spin >= 0 ? Math.PI / 2 : -Math.PI / 2), Math.sign(spin) * -0.35, 'YXZ');
          else if (motion === 'radial') _e.set(0.1, a, Math.sin(run.time * 6 + k) * 0.2);
          else if (motion === 'flat') _e.set(0.25, run.time * 14 + k, 0);
          else _e.set(0, a + run.time * 4, 0.3);
          _q.setFromEuler(_e);
          _e.order = 'XYZ';
          _m.compose(_v.set(x, p.y + (motion === 'flat' ? 0.9 : 0.8) + bob, z), _q, _s.set(grow, grow, grow));
          if (mesh === this.oMesh) mesh.setColorAt(c, _c.set(o.color ?? '#3da35a'));
          mesh.setMatrixAt(c, _m);
          used[mesh.uuid] = c + 1;
        }
        if (Math.random() < dt * 3) run.fx.burstAt(x, p.y + 0.8, z, o.spark ?? '#7be495', 1, 1.5, 0.6, 0.7, 2);
      }
    }
    for (const mesh of [this.oMesh, ...Object.values(this.auraMeshes)]) {
      mesh.count = used[mesh.uuid] ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    // cardboard decoys
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      run.useSeat(d.seat);
      d.t += dt;
      d.hitT = Math.max(0, d.hitT - dt);
      d.g.rotation.z = d.hitT > 0 ? Math.sin(d.t * 50) * 0.12 : 0;
      d.ring.material.opacity = 0.2 + 0.15 * Math.sin(d.t * 4);
      if (d.t >= d.life) {
        this.scene.remove(d.g, d.ring);
        this.decoys.splice(i, 1);
        this.decoyPool.push(d);
        d.onEnd?.(d);
      }
    }

    // hit-contract marks
    for (let i = this.marks.length - 1; i >= 0; i--) {
      const mk = this.marks[i];
      run.useSeat(mk.seat);
      mk.t -= dt;
      const m = mk.mob;
      mk.mesh.position.set(m.x, (m.y ?? 0) + m.height + 0.8, m.z);
      mk.mesh.rotation.set(-0.9, 0, run.time * 3);
      mk.mesh.scale.setScalar(1 + Math.max(0, mk.t) * 0.8);
      if (mk.t <= 0 || m.dead) {
        this.scene.remove(mk.mesh);
        this.marks.splice(i, 1);
        if (mk.t <= 0) mk.cb();
      }
    }

    this.updateGoons(dt);
  }

  updateGoons(dt) {
    const run = this.run;
    for (let i = this.goons.length - 1; i >= 0; i--) {
      const g = this.goons[i];
      run.useSeat(g.seat);
      const p = run.player; // goons follow their owner
      if (!g.permanent) {
        g.life -= dt;
        if (g.life <= 0) {
          run.fx.burstAt(g.x, g.y + 0.6, g.z, '#ffffff', 10, 3);
          this.scene.remove(g.model.root);
          this.goons.splice(i, 1);
          continue;
        }
      }
      // pop-in: grow from nothing with a little overshoot
      if (g.popT < 1) {
        g.popT = Math.min(1, g.popT + dt * 3.5);
        const k = g.popT, s = k < 0.7 ? k / 0.7 * 1.15 : 1.15 - (k - 0.7) / 0.3 * 0.15;
        g.model.root.scale.setScalar(g.size * Math.max(0.01, s));
      }
      // pick targets around the hero (not around themselves) so they don't wander off; re-pick twice a second
      g.retarget -= dt;
      const leash = (g.seek ?? 10) + 2;
      if (!g.target || g.target.dead || g.retarget <= 0 || Math.hypot(g.target.x - p.x, g.target.z - p.z) > leash + 2) {
        g.retarget = 0.5;
        g.target = run.mobs.target(p.x, p.z, leash, g.mode ?? 'nearest');
      }
      let tx, tz, moving = false;
      if (g.target) { tx = g.target.x; tz = g.target.z; } else {
        const side = (i % 2 ? 1 : -1) * 1.8;
        tx = p.x + Math.cos(p.facing) * side - Math.sin(p.facing) * 1.5;
        tz = p.z - Math.sin(p.facing) * side - Math.cos(p.facing) * 1.5;
      }
      const dx = tx - g.x, dz = tz - g.z, d = Math.hypot(dx, dz);
      const reach = g.target ? g.target.radius + (g.reach ?? 0.9) : 0.6;
      if (d > reach) {
        const sp = (g.speed ?? 7.5) * Math.min(1, d / 2); // Pit Crew keeps up with Wheels
        let nx = dx / d, nz = dz / d, flowHop = false;
        const flow = run.mobs.flow, hd = Math.hypot(p.x - g.x, p.z - g.z);
        // a wall in the way, or a different level: follow the mobs' flow field (it leads to the hero,
        // and targets are always picked near the hero), then go straight in once the line is clear
        g.losT -= dt;
        if (g.losT <= 0) {
          g.losT = 0.3;
          const ty = g.target ? (g.target.y ?? 0) : (p.y ?? 0);
          if (Math.abs(ty - g.y) > 1.2 || flow.blockedLine(g.x, g.z, tx, tz, g.y)) g.flowT = Math.max(g.flowT, 0.6);
        }
        // pinned (barely moving and not getting closer): walk the field for a while; still stuck
        // after that: blink back. While walking the field, progress is measured along it (going
        // round a building first gets further away). A target that runs off isn't "stuck": the
        // helper is moving, so it keeps chasing straight at it.
        g.progT -= dt;
        if (g.progT <= 0) {
          g.progT = 0.5;
          const moved = Math.hypot(g.x - (g.px ?? g.x), g.z - (g.pz ?? g.z));
          g.px = g.x; g.pz = g.z;
          const along = g.flowT > 0 && g.seat === run.seats[0] ? flow.stepsFrom(g.x, g.z, g.y) : -1;
          const onField = along >= 0 && along < 0xffff;
          const prog = onField ? along * 2 + 1000 : d; // two metres a step; offset keeps the two scales apart
          const pinned = onField ? prog > g.lastD - 0.3 : moved < 0.25 * sp * 0.5 && d > g.lastD - 0.3;
          if (pinned && Math.abs(prog - g.lastD) < 500) { g.flowT = Math.max(g.flowT, 2); g.stuckT += 0.5; } else g.stuckT = 0;
          g.lastD = prog;
        }
        if (g.flowT > 0) {
          g.flowT -= dt;
          // the field leads to seat 0's hero; other seats' crews lean on the blink below
          const f = g.seat === run.seats[0] && hd > 2.5 ? flow.dir(g.x, g.z, g.y) : null;
          if (f) { nx = f.x; nz = f.z; flowHop = f.hop; }
        }
        // hop onto / over low props in the way, like the thugs do
        g.hopCd -= dt;
        if (g.grounded && g.hopCd <= 0) {
          const ax = g.x + nx * 1.1, az = g.z + nz * 1.1;
          const top = run.world.groundAt(ax, az, g.y, HOP_MAX);
          if ((top > g.y + STEP - 0.1 || (flowHop && top > g.y + 0.2)) && (flowHop || !run.world.rampAt(ax, az))) {
            g.vy = Math.sqrt(2 * GOON_GRAVITY * (top - g.y + 0.45));
            g.grounded = false;
            g.hopCd = 0.6;
          }
        }
        g.x += nx * sp * dt;
        g.z += nz * sp * dt;
        moving = true;
      } else if (!g.target && Math.abs((p.y ?? 0) - g.y) > 1.5) g.stuckT += dt; // next to the hero but on another level: no way up found
      else { g.stuckT = 0; g.lastD = d; }
      // lost: too far from the hero, or stuck on something: pop back in beside them
      if (g.stuckT >= GOON_STUCK || Math.hypot(p.x - g.x, p.z - g.z) > GOON_FAR) {
        run.fx.burstAt(g.x, g.y + 0.6, g.z, '#ffffff', 8, 3);
        const a = rand(0, TAU);
        g.x = p.x + Math.sin(a) * 1.4; g.z = p.z + Math.cos(a) * 1.4;
        g.y = run.world.groundAt(g.x, g.z, p.y ?? 0); g.vy = 0; g.grounded = true;
        g.stuckT = 0; g.flowT = 0; g.lastD = Infinity; g.popT = 0;
        g.model.root.scale.setScalar(0.01);
        run.fx.burstAt(g.x, g.y + 0.6, g.z, '#ffffff', 10, 3);
      }
      if (d > 0.1) g.facing = Math.atan2(dx, dz);
      g.atkT -= dt;
      g.swing = Math.max(0, g.swing - dt * 4);
      if (g.target && d <= reach + 0.2 && g.atkT <= 0) {
        // The Godfather (Lenny capstone) leads the crew: +25% attack speed, +20% damage while he's out
        const don = g.crew && run.flags.godfather && this.goons.some((o) => o.permanent && o.seat === g.seat);
        const src = g.ability ?? (g.permanent ? run.abilityById('goon') : null); // the Don rides Hired Goon's upgrades
        const speed = (src?.def.crew ? crewSpeed(src) : 1 + (src?.inc?.rate ?? 0)) + (don ? 0.25 : 0);
        g.atkT = (g.rate ?? 0.65) / speed;
        g.swing = 1;
        const dmg = g.permanent ? 24 * run.stats.dmg * (1 + (run.abilityById('goon')?.inc.damage ?? 0)) : g.ability.stat('damage') * (don ? 1.2 : 1);
        if (g.onAttack) g.onAttack(g, g.target, dmg);
        else if (g.permanent) {
          // the Don's swing cleaves everything around his target
          const src = { def: { id: 'godfather', tags: [] } }, t = g.target;
          run.mobs.each(t.x, t.z, 1.8, (m) => { if (!m.dead) run.hit(m, dmg, src, { knock: 4, fromX: g.x, fromZ: g.z }); }, t.y);
        }
        else run.hit(g.target, dmg, g.ability, { knock: 4, fromX: g.x, fromZ: g.z });
      }
      // stick to the floor (ramps), or fall / land on whatever is under us
      const gy = run.world.groundAt(g.x, g.z, g.y);
      if (g.grounded && g.vy <= 0 && g.y - gy < 0.5) g.y = gy;
      else {
        g.vy -= GOON_GRAVITY * dt;
        g.y += g.vy * dt;
        if (g.y <= gy) { g.y = gy; g.vy = 0; g.grounded = true; } else g.grounded = false;
      }
      run.world.collide(g, 0.4, g.y);
      g.model.root.position.set(g.x, g.y, g.z);
      g.model.root.rotation.y = g.facing;
      g.model.animator.update(dt, { move: moving ? 1 : 0, aiming: g.swing > 0, shoot: g.swing, hurt: 0, dead: false });
    }

    // shadow dashes: run out, linger a moment, fade
    for (let i = this.shadows.length - 1; i >= 0; i--) {
      const sh = this.shadows[i];
      run.useSeat(sh.seat);
      sh.t += dt;
      const k = Math.min(1, sh.t / sh.dur);
      const e = 1 - (1 - k) * (1 - k);
      const x = sh.x0 + Math.sin(sh.angle) * sh.len * e, z = sh.z0 + Math.cos(sh.angle) * sh.len * e;
      if (k < 1) sh.onStep?.(x, z, k);
      const root = sh.model.root;
      root.position.set(x, sh.y ?? 0, z);
      root.rotation.y = sh.angle;
      sh.model.animator.update(dt, { move: k < 1 ? 1 : 0, aiming: false, shoot: 0, hurt: 0, dead: false, air: false });
      if (Math.random() < dt * 40 && k < 1) run.fx.burstAt(x, (sh.y ?? 0) + 0.6, z, sh.color, 1, 1.5, 0.4, 0.8, 1);
      if (sh.t > sh.dur + 0.25) {
        this.scene.remove(root);
        this.shadowPool.push(sh.model);
        this.shadows.splice(i, 1);
      }
    }
    // the material is shared, so fade it by the youngest live shadow
    if (this.shadows.length) {
      const age = Math.min(...this.shadows.map((sh) => Math.max(0, sh.t - sh.dur) / 0.25));
      this.shadowMat.opacity = 0.6 * (1 - age);
    }
  }

  dispose() {
    for (const k of ['bMesh', 'eMesh', 'lMesh', 'oMesh']) this.scene.remove(this[k]);
    for (const m of Object.values(this.auraMeshes)) this.scene.remove(m);
    for (const o of this.orbits) this.removeOrbitDisc(o);
    for (const z of this.zones) this.scene.remove(z.mesh);
    for (const d of this.decoys) this.scene.remove(d.g, d.ring);
    for (const t of this.traps) this.scene.remove(t.mesh);
    for (const c of this.cars) this.scene.remove(c.mesh);
    for (const m of this.marks) this.scene.remove(m.mesh);
    for (const g of this.goons) this.scene.remove(g.model.root);
    for (const sh of this.shadows) this.scene.remove(sh.model.root);
  }
}
