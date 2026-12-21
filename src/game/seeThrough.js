import * as THREE from 'three';
import { MATS } from '../assets/models.js';

/**
 * See-through cutout, dithered (no transparency sorting). Only what actually blocks
 * the camera's view of the hero goes see-through:
 *  1. hero cylinder — anything between the camera and the hero, inside a soft
 *     cylinder along the camera → hero line (low props included), widening toward
 *     the hero so you see the ground round your feet. Nothing beyond the hero (the
 *     building you walked up to, with you between it and the camera) is touched.
 *  2. overhead — decks (seeThroughMaterial(true)) clear in a disc round the hero, but
 *     only while one really is over the hero's head (uOver: Run.updateCamera checks
 *     World.ceilAt), so under the El you see the street on every side.
 * Only the world's merged building/prop/deck meshes use this material; heroes,
 * mobs and the ground are untouched. Run.updateCamera feeds the uniforms every
 * frame (setSeeThrough).
 */
const uniforms = {
  uCam: { value: new THREE.Vector3() },
  uTarget: { value: new THREE.Vector3() },
  uR: { value: 2.4 },
  uA: { value: 8 },
  uFloor: { value: 0 },
  uOver: { value: 0 },
};

const materials = {};

/** The shared world material (a MATS.flat clone with the cutout patched in); overhead = deck variant. */
export function seeThroughMaterial(overhead = false) {
  const key = overhead ? 'deck' : 'world';
  if (materials[key]) return materials[key];
  const material = (materials[key] = MATS.flat.clone());
  if (overhead) material.defines = { ...(material.defines ?? {}), SEE_OVERHEAD: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeeWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSeeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vSeeWorld;
uniform vec3 uCam;
uniform vec3 uTarget;
uniform float uR;
uniform float uA;
uniform float uFloor;
uniform float uOver;
float seeBayer(vec2 p) {
  // 4x4 ordered dither, 0..1
  vec2 q = mod(floor(p), 4.0);
  float i = q.x + q.y * 4.0;
  float v = 0.0;
  if (i < 1.0) v = 0.0; else if (i < 2.0) v = 8.0; else if (i < 3.0) v = 2.0; else if (i < 4.0) v = 10.0;
  else if (i < 5.0) v = 12.0; else if (i < 6.0) v = 4.0; else if (i < 7.0) v = 14.0; else if (i < 8.0) v = 6.0;
  else if (i < 9.0) v = 3.0; else if (i < 10.0) v = 11.0; else if (i < 11.0) v = 1.0; else if (i < 12.0) v = 9.0;
  else if (i < 13.0) v = 15.0; else if (i < 14.0) v = 7.0; else if (i < 15.0) v = 13.0; else v = 5.0;
  return (v + 0.5) / 16.0;
}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{
  vec3 ab = uTarget - uCam;
  float L = length(ab);
  vec3 dir = ab / L;
  vec3 ap = vSeeWorld - uCam;
  float t = dot(ap, dir);
  float fade = 0.0;
  if (t > 0.0 && t < L - 0.8 && vSeeWorld.y > uFloor + 0.12) { // never the floor the hero stands on (low camera angles graze it)
    float d = length(ap - dir * t);
    float rr = uR * mix(0.55, 1.0, t / L);
    fade = 1.0 - smoothstep(rr * 0.45, rr, d);
  }
#ifdef SEE_OVERHEAD
  // the deck over your head (only while you're under one): clear it all round you
  if (uOver > 0.5) {
    float above = vSeeWorld.y - uFloor, dh = length(vSeeWorld.xz - uTarget.xz);
    fade = max(fade, (1.0 - smoothstep(uA * 0.6, uA, dh)) * smoothstep(1.6, 2.6, above) * 0.97);
  }
#endif
  if (fade > seeBayer(gl_FragCoord.xy)) discard;
}`);
  };
  material.customProgramCacheKey = () => `thugrats-see-through-${key}`;
  return material;
}

/** Point the cutout at the hero (call after the camera moves). over: a deck is over the hero's head. */
export function setSeeThrough(camera, x, y, z, camDist = 1, floor = 0, over = false) {
  uniforms.uCam.value.copy(camera.position);
  uniforms.uTarget.value.set(x, y, z);
  uniforms.uR.value = 3.2 * camDist;
  uniforms.uA.value = 7.5 * camDist;
  uniforms.uFloor.value = floor;
  uniforms.uOver.value = over ? 1 : 0;
}
