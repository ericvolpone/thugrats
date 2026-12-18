import * as THREE from 'three';

/**
 * Ground warnings for boss/titan mechanics. A dim area shows the danger zone
 * and a brighter fill grows until it resolves; then onResolve() runs.
 * Shapes: circle {x,z,r} · donut {x,z,inner,outer} · cone {x,z,angle,len,arc}
 * · line {x,z,angle,len,width}. Angles: 0 = +Z, atan2(dx, dz) convention.
 */
// One material per telegraph: soft glowing rim, faint hazard stripes, a fill
// that sweeps out as it charges, a fast pulse in the last moments and a hot
// flash when it goes off. uv is planar for discs/rings/cones; for lines u runs
// across the width and v along the length.
const VERT = `varying vec2 vUv; varying vec2 vW; void main() { vUv = uv; vW = (modelMatrix * vec4(position, 1.0)).xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAG = `
uniform vec3 uColor; uniform float uK; uniform float uTime; uniform float uFlash; uniform float uInner; uniform float uLine; uniform float uAlpha;
uniform float uLook; uniform vec4 uHoles[MAX_HOLES];
varying vec2 vUv; varying vec2 vW;
float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(th(i), th(i+vec2(1,0)), f.x), mix(th(i+vec2(0,1)), th(i+vec2(1,1)), f.x), f.y); }
float tfbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * tn(p); p *= 2.03; a *= 0.5; } return v; }
void main() {
  float r, edge, fillD;
  if (uLine > 0.5) {
    float across = abs(vUv.x - 0.5) * 2.0;
    r = across;
    edge = max(smoothstep(0.7, 1.0, across), smoothstep(0.93, 1.0, vUv.y));
    fillD = vUv.y;
  } else {
    r = length(vUv - 0.5) * 2.0;
    float span = max(0.0001, 1.0 - uInner);
    float t = clamp((r - uInner) / span, 0.0, 1.0);
    edge = smoothstep(0.72, 1.0, t) + (uInner > 0.0 ? 1.0 - smoothstep(0.0, 0.12, t) : 0.0);
    fillD = t;
  }
  float late = smoothstep(0.75, 1.0, uK);
  float pulse = late * (0.5 + 0.5 * sin(uTime * 28.0));
  float filled = 1.0 - smoothstep(uK - 0.04, uK, fillD);
  float front = (1.0 - smoothstep(0.0, 0.06, abs(fillD - uK))) * step(0.02, uK);
  vec3 col; float a;
  if (uLook < 0.5) {
    // Classic: hazard stripes, a thick rim
    float stripes = step(0.5, fract((vUv.x + vUv.y) * 14.0 - uTime * 1.5)) * 0.08;
    a = 0.14 + stripes + edge * (0.55 + 0.35 * pulse) + filled * (0.22 + 0.18 * late) + front * 0.5;
    col = mix(uColor, vec3(1.0, 0.85, 0.5), front * 0.6 + pulse * 0.25 * edge);
  } else {
    // Haze (zoneStyle.js style 5): drifting wisps inside a thin glowing edge; the wisps thicken as it fills
    vec2 p = vW * 0.32;
    float n = tfbm(p + vec2(uTime * 0.35, -uTime * 0.22)) * 0.65 + tfbm(p * 1.7 - vec2(uTime * 0.18, uTime * 0.3)) * 0.35;
    float wisp = smoothstep(0.25, 0.7, n);
    float thin = uLine > 0.5
      ? max(smoothstep(0.9, 0.96, r) * (1.0 - smoothstep(0.985, 1.0, r)), smoothstep(0.975, 0.99, vUv.y))
      : smoothstep(0.93, 0.965, fillD) * (1.0 - smoothstep(0.985, 1.0, fillD)) + (uInner > 0.0 ? 1.0 - smoothstep(0.0, 0.03, fillD) : 0.0);
    bool safe = uLook > 1.5 && uLook < 2.5;
    float breathe = 0.85 + 0.15 * sin(uTime * 3.0);
    col = uColor * (0.8 + 0.8 * n);
    a = (0.08 + 0.16 * wisp) + filled * (0.22 + 0.42 * wisp + 0.12 * late) + front * 0.45;
    a = max(a, thin * (safe ? 1.0 : 0.85) * (safe ? breathe : 0.8 + 0.2 * pulse));
    col = mix(col, uColor * 1.35 + 0.15, thin);
    if (!safe) col = mix(col, vec3(1.0, 0.85, 0.5), front * 0.5 + pulse * 0.2 * thin);
    else col = mix(col, vec3(0.85, 0.95, 1.0), front * 0.4);
  }
  vec3 fc = uLook > 1.5 && uLook < 2.5 ? uColor * 1.6 + 0.3 : vec3(1.0, 0.97, 0.85);
  col = mix(col, fc, uFlash);
  a = mix(a, 0.9 - 0.3 * r, uFlash);
  // Lockdown: the safe zones are cut out of it
  for (int i = 0; i < MAX_HOLES; i++) {
    vec4 h = uHoles[i];
    if (h.w > 0.5 && distance(vW, h.xy) < h.z) a = 0.0;
  }
  gl_FragColor = vec4(col, a * uAlpha);
}`;

const FLASH_T = 0.22;
const MAX_HOLES = 4;
/** Looks: classic (stripes) · haze (zoneStyle Haze: wisps + a thin glowing edge) · safe (a blue haze zone to stand in) · lockdown (haze with every safe zone cut out). */
export const TELE_LOOKS = ['classic', 'haze', 'safe', 'lockdown'];

export class Telegraphs {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
    this.flashes = [];
    this.time = 0;
  }

  material(shape, o) {
    return new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, defines: { MAX_HOLES }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(o.color ?? '#ff3a24') }, uK: { value: 0 }, uTime: { value: 0 }, uFlash: { value: 0 }, uAlpha: { value: 1 },
        uInner: { value: shape === 'donut' ? o.inner / o.outer : 0 }, uLine: { value: shape === 'line' ? 1 : 0 },
        uLook: { value: Math.max(0, TELE_LOOKS.indexOf(o.look ?? 'classic')) },
        uHoles: { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) },
      },
    });
  }

  add(shape, o, delay, onResolve) {
    let geo;
    switch (shape) {
      case 'circle': geo = new THREE.CircleGeometry(o.r, Math.max(48, Math.min(160, Math.round(o.r * 3)))); break;
      case 'donut': geo = new THREE.RingGeometry(o.inner, o.outer, 64); break;
      case 'cone': {
        const arc = (o.arc * Math.PI) / 180;
        geo = new THREE.CircleGeometry(o.len, 32, -arc / 2, arc);
        break;
      }
      case 'line': geo = new THREE.PlaneGeometry(o.width, o.len).translate(0, o.len / 2, 0); break;
      default: return null;
    }
    geo.rotateX(-Math.PI / 2);
    // after rotateX, the +Y extent becomes -Z; flip so it extends toward +Z
    if (shape === 'line') geo.rotateY(Math.PI);
    const mat = this.material(shape, o);
    const g = new THREE.Mesh(geo, mat);
    // on the floor it's cast on: o.y, else the surface under it at the hero's level (Run sets floorAt)
    if (o.y == null) o.y = this.floorAt?.(o.x, o.z) ?? 0;
    g.position.set(o.x, o.y + 0.07, o.z);
    if (shape === 'cone') g.rotation.y = o.angle - Math.PI / 2;
    if (shape === 'line') g.rotation.y = o.angle;
    g.renderOrder = o.look === 'safe' ? 3 : 2;
    this.scene.add(g);
    const t = { shape, ...o, delay, t: 0, g, mat, geo, onResolve };
    this.list.push(t);
    this.layout(t);
    return t;
  }

  layout(t) {
    const u = t.mat.uniforms;
    u.uK.value = Math.min(1, t.t / t.delay);
    u.uTime.value = this.time;
  }

  /** Is point (x,z) with radius pad inside telegraph t? */
  static contains(t, x, z, pad = 0) {
    const dx = x - t.x, dz = z - t.z;
    const d = Math.hypot(dx, dz);
    switch (t.shape) {
      case 'circle': return d <= t.r + pad;
      case 'donut': return d >= t.inner - pad * 0.5 && d <= t.outer + pad;
      case 'cone': {
        if (d > t.len + pad) return false;
        if (d < 1) return true;
        let da = Math.atan2(dx, dz) - t.angle;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        return Math.abs(da) <= (t.arc * Math.PI) / 360 + pad / Math.max(1, d);
      }
      case 'line': {
        const s = Math.sin(t.angle), c = Math.cos(t.angle);
        const along = dx * s + dz * c;
        const perp = Math.abs(dx * c - dz * s);
        return along >= -pad && along <= t.len + pad && perp <= t.width / 2 + pad;
      }
      default: return false;
    }
  }

  update(dt) {
    this.time += dt;
    // lockdowns: cut out every safe zone that's up (host and online guests alike: no link needs sending)
    if (this.list.some((t) => t.look === 'lockdown')) {
      const safe = this.list.filter((t) => t.look === 'safe' && t.shape === 'circle');
      for (const t of this.list) {
        if (t.look !== 'lockdown') continue;
        t.mat.uniforms.uHoles.value.forEach((v, i) => { const s = safe[i]; if (s) v.set(s.g.position.x, s.g.position.z, s.r, 1); else v.set(0, 0, 0, 0); });
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i];
      t.t += dt;
      this.layout(t);
      if (t.t >= t.delay) {
        t.onResolve?.(t);
        this.remove(i, true);
      }
    }
    // the moment it hits: a hot flash that pops slightly outward and fades
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt;
      const k = f.t / FLASH_T;
      const u = f.mat.uniforms;
      u.uFlash.value = 1;
      u.uAlpha.value = Math.max(0, 1 - k) ** 1.5;
      u.uTime.value = this.time;
      f.g.position.y = (f.y ?? 0) + 0.09;
      f.g.scale.setScalar(1 + k * 0.06);
      if (f.t >= FLASH_T) {
        this.scene.remove(f.g);
        f.geo.dispose();
        f.mat.dispose();
        this.flashes.splice(i, 1);
      }
    }
  }

  remove(i, flash = false) {
    const t = this.list[i];
    this.list.splice(i, 1);
    if (flash) { this.flashes.push({ g: t.g, geo: t.geo, mat: t.mat, t: 0, y: t.y }); return; }
    this.scene.remove(t.g);
    t.geo.dispose();
    t.mat.dispose();
  }

  clearFor(owner) {
    for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].owner === owner) this.remove(i);
  }

  dispose() {
    while (this.list.length) this.remove(0);
    for (const f of this.flashes) { this.scene.remove(f.g); f.geo.dispose(); f.mat.dispose(); }
    this.flashes = [];
  }
}
