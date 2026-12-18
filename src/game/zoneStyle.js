import * as THREE from 'three';

/**
 * How ground zones (fire, gas, slime, cement, smoke, void, ice, glass) are drawn.
 * Every zone material shares these uniforms, so switching style is instant.
 *   0 Classic  – the painted textures as they were
 *   1 Soft     – lighter, see-through middle, feathered edge, no hard rim
 *   2 Wisps    – drifting noise (smoke / heat haze), no painted detail
 *   3 Stain    – a muted mark on the ground, like a decal
 *   4 Edge     – faint fill, soft glowing edge that breathes
 *   5 Haze     – Wisps inside a thin glowing edge (the default)
 */
export const ZONE_STYLES = ['Classic', 'Soft', 'Wisps', 'Stain', 'Edge', 'Haze'];
export const ZU = { uStyle: { value: 5 }, uTime: { value: 0 } };

export function setZoneStyle(i) {
  ZU.uStyle.value = Math.max(0, Math.min(ZONE_STYLES.length - 1, i | 0));
}

/** Patch a zone's MeshBasicMaterial; `tint` is the zone's colour (fire's material colour is white). */
export function styleZoneMaterial(mat, tint) {
  const uTint = { value: new THREE.Color(tint) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uStyle = ZU.uStyle;
    sh.uniforms.uTime = ZU.uTime;
    sh.uniforms.uTint = uTint;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vZuv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvZuv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vZuv;
uniform int uStyle; uniform float uTime; uniform vec3 uTint;
float zh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float zn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(zh(i), zh(i+vec2(1,0)), f.x), mix(zh(i+vec2(0,1)), zh(i+vec2(1,1)), f.x), f.y); }
float zfbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * zn(p); p *= 2.03; a *= 0.5; } return v; }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
{
  vec2 c = vZuv - 0.5; float r = length(c) * 2.0;           // 0 centre .. 1 edge
  float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float body = diffuseColor.a;                                 // painted shape (wobbly rim)
  float feather = 1.0 - smoothstep(0.72, 0.96, r);             // hides the painted rim line
  if (uStyle == 1) {
    diffuseColor.rgb = mix(diffuseColor.rgb, uTint * (0.75 + 0.5 * lum), 0.55);
    diffuseColor.a = body * feather * (0.3 + 0.45 * smoothstep(0.1, 0.9, r)) * 0.75;
  } else if (uStyle == 2 || uStyle == 5) {
    vec2 p = c * 5.0;
    float n = zfbm(p + vec2(uTime * 0.35, -uTime * 0.22)) * 0.65 + zfbm(p * 1.7 - vec2(uTime * 0.18, uTime * 0.3)) * 0.35;
    float fall = 1.0 - smoothstep(0.45, 1.0, r);
    diffuseColor.rgb = uTint * (0.8 + 0.8 * n);
    diffuseColor.a = (0.12 + 0.75 * smoothstep(0.25, 0.7, n)) * fall * opacity;
    if (uStyle == 5) {
      // a thin glowing edge marks exactly where the zone ends
      float edge = smoothstep(0.88, 0.94, r) * (1.0 - smoothstep(0.95, 0.995, r));
      float pulse = 0.85 + 0.15 * sin(uTime * 3.0);
      diffuseColor.a = (0.12 + 0.75 * smoothstep(0.25, 0.7, n)) * (1.0 - smoothstep(0.55, 0.92, r)) * opacity;
      diffuseColor.rgb = mix(diffuseColor.rgb, uTint * 1.35 + 0.12, edge);
      diffuseColor.a = max(diffuseColor.a, edge * 0.8 * pulse * opacity);
    }
  } else if (uStyle == 3) {
    vec3 muted = mix(vec3(lum), uTint, 0.5) * 0.75;
    diffuseColor.rgb = mix(uTint * 0.55, muted, 0.6);
    diffuseColor.a = body * (1.0 - smoothstep(0.6, 0.98, r)) * (0.5 + 0.2 * lum) * 0.8;
  } else if (uStyle == 4) {
    float edge = smoothstep(0.62, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r));
    float pulse = 0.8 + 0.2 * sin(uTime * 3.0);
    float fill = 0.12 + 0.1 * lum;
    diffuseColor.rgb = mix(uTint * 0.9, uTint * 1.4 + 0.15, edge);
    diffuseColor.a = (fill * (1.0 - smoothstep(0.85, 1.0, r)) + edge * 0.75 * pulse) * opacity;
  }
}`);
  };
  mat.customProgramCacheKey = () => 'zoneStyle';
  return mat;
}
