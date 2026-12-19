import * as THREE from 'three';
import { MATS } from '../assets/models.js';

/**
 * See-through cutout, two parts, both dithered (no transparency sorting):
 *  1. hero cylinder — anything between the camera and the hero, inside a soft
 *     cylinder along the camera → hero line (low props included).
 *  2. area cutaway — tall stuff (more than ~2m above the floor the hero stands
 *     on: walls, roofs, the deck over your head) whose line of sight from the
 *     camera lands on the hero's floor within uA metres of the hero, on the
 *     camera's side or just behind. So you see the fight around you, not just
 *     yourself, including when you're under a deck. Low cover near you stays.
 * Decks get a variant (seeThroughMaterial(true)): flat slabs over your head
 * clear in a full disc around the hero, so under the El you see the street on
 * every side, not just toward the camera.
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
  // area cutaway: where does the camera's ray through this fragment meet the hero's floor?
  float above = vSeeWorld.y - uFloor;
  if (above > 1.6 && uCam.y > vSeeWorld.y + 0.05) {
    float s = (uCam.y - uFloor) / (uCam.y - vSeeWorld.y);
    vec2 q = uCam.xz + (vSeeWorld.xz - uCam.xz) * s;
    float dq = length(q - uTarget.xz);
    vec2 toCam = normalize(uCam.xz - uTarget.xz);
    float side = dot(vSeeWorld.xz - uTarget.xz, toCam); // > 0: between hero and camera
    float a = (1.0 - smoothstep(uA * 0.6, uA, dq))
            * smoothstep(1.6, 2.6, above)
            * smoothstep(-3.5, -1.5, side);
#ifdef SEE_OVERHEAD
    // a deck over your head: clear it all round you
    float dh = length(vSeeWorld.xz - uTarget.xz);
    a = max(a, (1.0 - smoothstep(uA * 0.6, uA, dh)) * smoothstep(1.6, 2.6, above));
#endif
    fade = max(fade, a * 0.97);
  }
  if (fade > seeBayer(gl_FragCoord.xy)) discard;
}`);
  };
  material.customProgramCacheKey = () => `thugrats-see-through-${key}`;
  return material;
}

/** Point the cutout at the hero (call after the camera moves). */
export function setSeeThrough(camera, x, y, z, camDist = 1, floor = 0) {
  uniforms.uCam.value.copy(camera.position);
  uniforms.uTarget.value.set(x, y, z);
  uniforms.uR.value = 3.2 * camDist;
  uniforms.uA.value = 7.5 * camDist;
  uniforms.uFloor.value = floor;
}
