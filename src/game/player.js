import * as THREE from 'three';
import { createHeroModel } from '../assets/models.js';
import { dampAngle } from '../util.js';

const _v = new THREE.Vector3();
const GRAVITY = 30;
const JUMP_V = 11.8; // apex ≈ 2.3m: clears mobs, lands on cars, dumpsters, crates

/** The hero in a run: movement, facing/aiming, model + animation. */
export class Player {
  constructor(run, hero) {
    this.run = run;
    this.hero = hero;
    this.model = createHeroModel(hero.model);
    this.root = this.model.root;
    this.root.scale.setScalar(1.15);
    run.scene.add(this.root);
    this.x = run.map.spawn?.[0] ?? 0;
    this.z = run.map.spawn?.[1] ?? 0;
    this.radius = 0.55;
    this.facing = 0;
    this.moveFacing = Math.PI; // last direction walked (minimap arrow)
    this.moving = false;
    this.aimT = 0;
    this.aimX = 0;
    this.aimZ = 0;
    this.recoil = 0;
    this.hurtT = 0;
    this.hp = 100;
    this.shield = 0;
    this.dead = false;
    this.smokeT = 0;
    // vertical: y = feet height, ground = surface under us
    this.y = run.world.standY(this.x, this.z); // spawns up on an island / tier stand on it
    this.vy = 0;
    this.ground = this.y;
    this.kx = 0; this.kz = 0; // knockback (shove maps)
    this.grounded = true;

    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.6, 14).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0.35, depthWrite: false }));
    shadow.position.y = 0.04;
    this.shadow = shadow;
    run.scene.add(shadow);
    // pickup radius indicator
    this.pickupRing = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.08, depthWrite: false }));
    this.pickupRing.position.y = 0.05;
    run.scene.add(this.pickupRing);
  }

  /** Turn to face (x,z) for `t` seconds (abilities call this when they shoot). */
  aim(x, z, t = 0.35) {
    this.aimX = x;
    this.aimZ = z;
    this.aimT = Math.max(this.aimT, t);
    this.recoil = 1;
  }

  muzzlePos() {
    const n = this.model.nodes.muzzle;
    if (n) {
      n.getWorldPosition(_v);
      return { x: _v.x, y: Math.max(0.4, _v.y), z: _v.z };
    }
    return { x: this.x + Math.sin(this.facing) * 0.5, y: this.y + 0.7, z: this.z + Math.cos(this.facing) * 0.5 };
  }

  /** move = world-space {x, z} direction (|v| <= 1), jump = pressed this frame. */
  update(dt, move, jump = false) {
    this.pose(dt, this.move(dt, move, jump));
  }

  /** Walk, jump / fall, turn: everything in update() but the model (online guests predict their own hero with it). Returns the stick magnitude. */
  move(dt, move, jump = false, fx = true) {
    const run = this.run;
    const sp = run.stats.speed;
    const mag = Math.hypot(move.x, move.z);
    this.moving = !this.dead && mag > 0.05;
    if (this.moving) {
      this.x += move.x * sp * dt;
      this.z += move.z * sp * dt;
    }
    if (this.kx || this.kz) {
      // knockback (shove maps): slides you a couple of metres, fading fast
      this.x += this.kx * dt;
      this.z += this.kz * dt;
      const kd = Math.exp(-6 * dt);
      this.kx *= kd; this.kz *= kd;
      if (Math.abs(this.kx) + Math.abs(this.kz) < 0.3) this.kx = this.kz = 0;
    }
    run.world.collide(this, this.radius, this.y);

    // jumping / falling / standing on props
    if (jump && this.grounded && !this.dead) {
      this.vy = JUMP_V;
      this.grounded = false;
      this.airJumps = 0;
      if (fx) run.fx.burstAt(this.x, this.y + 0.1, this.z, '#d8d2c8', 5, 2, 0.3, 0.7);
    } else if (jump && !this.grounded && !this.dead && (this.airJumps ?? 0) < (run.stats.airJumps ?? 0)) {
      // air jumps (Wheels' double jump, Stunt Jump talents): a fresh kick off nothing
      this.airJumps = (this.airJumps ?? 0) + 1;
      this.vy = Math.max(this.vy, JUMP_V * 0.92);
      this.lastAirJump = run.time;
      if (fx) { run.fx.burstAt(this.x, this.y + 0.2, this.z, '#9ae8ff', 8, 3, 0.3, 0.7); run.fx.ring(this.x, this.z, 0.9, '#9ae8ff', 0.2); }
    }
    const wasGrounded = this.grounded;
    this.vy -= GRAVITY * dt;
    this.y += this.vy * dt;
    // decks overhead: bump your head instead of jumping through them
    const ceil = run.world.ceilAt(this.x, this.z, this.y + 0.3);
    if (ceil < Infinity && this.y + 1.9 > ceil && this.vy > 0) { this.y = Math.max(this.ground, ceil - 1.9); this.vy = 0; }
    this.ground = run.world.groundAt(this.x, this.z, this.y);
    if (this.y <= this.ground || (wasGrounded && this.vy <= 0 && this.y - this.ground < 0.5)) {
      // land (no fall damage, ever), or stick to the floor walking down a ramp
      if (fx && !wasGrounded && this.vy < -6) run.fx.burstAt(this.x, this.ground + 0.1, this.z, '#d8d2c8', 6, 2.5, 0.3, 0.7);
      this.y = this.ground;
      this.vy = 0;
      this.grounded = true;
      this.airJumps = 0;
    } else if (this.y > this.ground + 0.05) {
      this.grounded = false;
    }
    this.aimT -= dt;
    this.recoil = Math.max(0, this.recoil - dt * 6);
    this.hurtT = Math.max(0, this.hurtT - dt * 3);
    let target = this.facing;
    if (this.aimT > 0) target = Math.atan2(this.aimX - this.x, this.aimZ - this.z);
    else if (this.moving) target = Math.atan2(move.x, move.z);
    if (this.moving) this.moveFacing = Math.atan2(move.x, move.z);
    this.facing = dampAngle(this.facing, target, this.aimT > 0 ? 22 : 12, dt);
    return mag;
  }

  /** Place the model, animate it, move the shadow / pickup ring, puff the cigar. Online guests call this alone (net/puppet.js). */
  pose(dt, mag) {
    const run = this.run;
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.y = this.facing;
    this.model.animator.update(dt, {
      move: this.moving && this.grounded ? Math.min(1, mag) : 0,
      aiming: this.aimT > 0,
      shoot: this.recoil,
      hurt: this.hurtT,
      dead: this.dead,
      air: !this.grounded,
    });
    this.shadow.position.set(this.x, this.ground + 0.04, this.z);
    this.shadow.scale.setScalar(Math.max(0.4, 1 - (this.y - this.ground) * 0.25));
    const pr = run.stats.pickup * (run.map.pickupMul ?? 1);
    this.pickupRing.position.set(this.x, this.ground + 0.05, this.z);
    this.pickupRing.scale.setScalar(pr);

    // cigar smoke
    this.smokeT -= dt;
    const tip = this.model.nodes.cigarTip;
    if (tip && this.smokeT <= 0) {
      this.smokeT = 0.35;
      tip.getWorldPosition(_v);
      run.fx.smokeAt(_v.x, _v.y + 0.05, _v.z);
    }
  }

  dispose() {
    this.run.scene.remove(this.root, this.shadow, this.pickupRing);
  }
}
