import * as THREE from 'three';
import { scene, renderer } from './core.js';
import { wallU } from './time-of-day.js';
import { retirePorchHalo } from './interact.js';

const RANGE = 9;
const shellLayer = /^(roof$|log_|door_wood$|doghouse_(frame|dark)|base_floor_interior$)/;
export const porchLookup = `
uniform samplerCube uPorchDepth;
uniform vec3 uPorchPos;
uniform float uPorchPower, uPorchShadow;
float porchVisibility(vec3 delta, float bias) {
  float d = length(delta);
  if (uPorchShadow < 0.5 || d < 0.04 || d > ${RANGE.toFixed(1)}) return 1.0;
  float hit = textureCube(uPorchDepth, delta).r * ${RANGE.toFixed(1)};
  float edge = 0.022 + 0.028 * smoothstep(0.6, 5.0, d);
  return smoothstep(d - bias - edge, d - bias, hit);
}
float porchVisibilitySoft(vec3 delta, vec3 wN, float bias) {
  float d0 = length(delta);
  if (uPorchShadow < 0.5 || d0 < 0.04 || d0 > ${RANGE.toFixed(1)}) return 1.0;
  vec3 dir0 = delta / d0;
  float ndotl = dot(wN, -dir0);
  if (ndotl <= 0.0) return 1.0;
  float slope = sqrt(max(0.0, 1.0 - ndotl * ndotl));
  vec3 offDelta = delta + wN * clamp(0.006 + (0.008 + 0.018 * slope) * (d0 / 2.5), 0.006, 0.045);
  float d = length(offDelta);
  vec3 dir = offDelta / max(d, 1e-4);
  vec3 up = abs(dir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 tx = normalize(cross(up, dir)), ty = cross(dir, tx);
  float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float ca = cos(ang), sa = sin(ang);
  vec3 r1 = tx * ca + ty * sa, r2 = -tx * sa + ty * ca;
  float spread = mix(0.010, 0.0055, smoothstep(0.8, 5.5, d));
  float edge = 0.018 + 0.024 * smoothstep(0.6, 5.0, d);
  float sum = smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir).r * ${RANGE.toFixed(1)}) * 0.20;
  vec3 d1 = (r1 + r2) * 0.70710678, d2 = (r1 - r2) * 0.70710678;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir + r1 * spread).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir - r1 * spread).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir + r2 * spread).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir - r2 * spread).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir + d1 * (spread * 0.58)).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir - d1 * (spread * 0.58)).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir + d2 * (spread * 0.58)).r * ${RANGE.toFixed(1)}) * 0.10;
  sum += smoothstep(d - bias - edge, d - bias, textureCube(uPorchDepth, dir - d2 * (spread * 0.58)).r * ${RANGE.toFixed(1)}) * 0.10;
  return sum;
}`;

function shown(object) {
  for (; object && object !== scene; object = object.parent) if (!object.visible) return false;
  return object === scene;
}

// Private draw list shares geometry and actor skeletons. Main-camera cull spheres,
// the renderer's native shadow state and the tracked light count stay independent.
export function makePorch({ layers, people }, rainNight) {
  const light = layers.get('entry_porch_lamp').children.find(o => o.isPointLight);
  const baseReach = light.distance;
  const entry = layers.get('ceiling_light_entry')?.children.find(o => o.isPointLight);
  // trackLight stores room ID in multiples of 16. The lower nibble has a
  // spare bit above all physical decay exponents used here (2). Decode on
  // every HQ lit material so even a plain material sees the original falloff.
  const pointInfo = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  if (!chunk.includes('pointLight.decay -= 16.0 * rLR;') || !chunk.includes(pointInfo))
    throw new Error('Porch identity requires the r169 room-light decoder');
  THREE.ShaderChunk.lights_fragment_begin = chunk.replace(pointInfo, `bool isEntryPorch = pointLight.decay >= 8.0;
        pointLight.decay -= isEntryPorch ? 8.0 : 0.0;
        ` + pointInfo + `
        if (isEntryPorch) {
          vec3 delta = pointLight.position - geometryPosition;
          float d2 = dot(delta, delta);
          // Finite lantern size softens the near-wall hotspot. The farther wood
          // and trunks still receive the warm point light with distance falloff.
          float broad = smoothstep(3.5, 8.5, pointLight.distance);
          directLight.color *= mix(1.0, 1.55 * d2 / (0.28 + d2), broad);
        }`);
  light.userData.decay0 = 8 + (light.userData.decay0 ?? (light.decay % 16));
  retirePorchHalo(light);
  light.color.setHex(0xffbb78);
  const target = new THREE.WebGLCubeRenderTarget(512, { format: THREE.RedFormat, type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const eye = new THREE.CubeCamera(0.02, RANGE, target);
  const uniforms = {
    uRainNight: rainNight, uPorchAtmo: { value: 0 }, uMist: { value: 0 }, uTwilight: { value: 0 },
    uLanternPos: { value: new THREE.Vector3() }, uLanternPower: { value: 0 }, uLanternAtmo: { value: 0 },
    uPorchDepth: { value: target.texture }, uPorchPos: { value: new THREE.Vector3() },
    uPorchPower: { value: 0 }, uPorchShadow: { value: 0 }, uDoorSpill: { value: 0 },
  };
  const distanceMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, uniforms: { uPorchPos: uniforms.uPorchPos },
    vertexShader: `#include <common>
      #include <skinning_pars_vertex>
      varying vec3 worldP;
      void main() {
        #include <begin_vertex>
        #include <skinbase_vertex>
        #include <skinning_vertex>
        worldP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldP, 1.0);
      }`,
    fragmentShader: `uniform vec3 uPorchPos; varying vec3 worldP;
      void main(){ gl_FragColor = vec4(vec3(min(1.0,length(worldP-uPorchPos)/${RANGE.toFixed(1)})),1.0); }`
  });
  const capDistanceMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, uniforms: { uPorchPos: uniforms.uPorchPos },
    vertexShader: distanceMat.vertexShader,
    fragmentShader: `uniform vec3 uPorchPos; varying vec3 worldP;
      void main(){
        // Keep the lantern top hood shading the eave above, but never let its
        // thin wire cage or bottom pan cast a hard black disc/spokes onto snow.
        if (worldP.y < uPorchPos.y + 0.03) discard;
        gl_FragColor = vec4(vec3(min(1.0,length(worldP-uPorchPos)/${RANGE.toFixed(1)})),1.0);
      }`
  });
  const casters = new THREE.Scene();
  casters.background = new THREE.Color(1, 1, 1);
  const members = [], bones = new Map(), actorPos = new THREE.Vector3();
  function add(source, actor, mat = distanceMat) {
    if (!source.isMesh || source.isInstancedMesh || source.material?.transparent) return;
    const proxy = source.isSkinnedMesh ? new THREE.SkinnedMesh(source.geometry, mat)
      : new THREE.Mesh(source.geometry, mat);
    if (source.isSkinnedMesh) {
      proxy.skeleton = source.skeleton;
      proxy.bindMatrix.copy(source.bindMatrix);
      for (const bone of source.skeleton.bones) if (!bones.has(bone)) bones.set(bone, { actor, last: new THREE.Matrix4() });
    }
    proxy.matrixAutoUpdate = false;
    proxy.matrixWorldAutoUpdate = false;
    // Keep the original static bound. innerCull can swap a source bound while
    // the mirrored eye or a cubemap face still needs the same wall.
    proxy.frustumCulled = !actor;
    if (!actor) {
      if (!source.geometry.boundingSphere) source.geometry.computeBoundingSphere();
      proxy.boundingSphere = source.geometry.boundingSphere.clone();
    }
    proxy.visible = false;
    casters.add(proxy);
    members.push({ source, proxy, actor });
  }
  for (const [name, group] of layers) if (shellLayer.test(name)) group.traverse(o => add(o, null));
  // This GLB merges the porch bracket, cap and posts into one metal mesh.
  // Cast only the upper hood/bracket so the bottom pan & thin posts do not stamp a dark ring on snow.
  light.parent.traverse(o => { if (o.material?.name === 'mat_doghouse_dark') add(o, null, capDistanceMat); });
  const actors = Array.from(people.values(), p => ({ root: p.root, near: false, posing: false }));
  for (const actor of actors) actor.root.traverse(o => add(o, actor));
  function matMoved(a, b, eps = 0.045) {
    const ae = a.elements, be = b.elements;
    for (let i = 0; i < 16; i++) if (Math.abs(ae[i] - be[i]) > eps) return true;
    return false;
  }
  let dirty = true, next = 0, renders = 0;
  function update(now, tier, warm = false, capture = false) {
    const pos = uniforms.uPorchPos.value;
    light.getWorldPosition(pos);
    const power = shown(light) ? light.intensity : 0;
    const spread = THREE.MathUtils.smoothstep(uniforms.uPorchAtmo.value, 0, 0.024);
    const mistReach = THREE.MathUtils.lerp(baseReach, 7.5, spread);
    light.distance = THREE.MathUtils.lerp(mistReach, RANGE, rainNight.value);
    uniforms.uPorchPower.value = power;
    uniforms.uDoorSpill.value = wallU.x * Math.min(2.8, 0.50 * power + (entry && shown(entry) ? entry.intensity * 0.62 : 0));
    uniforms.uPorchShadow.value = tier < 3 && (power > 0 || warm) ? 1 : 0;
    if (!uniforms.uPorchShadow.value || (!warm && !capture && now < next)) return;
    let geomDirty = !eye.position.equals(pos);
    dirty ||= geomDirty;
    for (const actor of actors) {
      actor.posing = false;
      actor.root.getWorldPosition(actorPos);
      actor.near = shown(actor.root) && pos.distanceToSquared(actorPos) < 36;
      if (actor.near || warm) actor.root.updateWorldMatrix(true, true);
    }
    let actorDirty = false;
    for (const { source, proxy, actor } of members) {
      const visible = actor && warm || ((!actor || actor.near) && shown(source) && source.material.visible &&
        (source.layers.isEnabled(0) || source.layers.isEnabled(5)));
      if (proxy.visible !== !!visible) { dirty = true; if (actor) actorDirty = true; else geomDirty = true; proxy.visible = !!visible; }
      if (!visible) continue;
      source.updateWorldMatrix(true, false);
      if (!proxy.matrixWorld.equals(source.matrixWorld)) {
        dirty = true;
        if (actor) actorDirty = true; else geomDirty = true;
        proxy.matrixWorld.copy(source.matrixWorld);
      }
      if (source.isSkinnedMesh) {
        actor.posing = true;
        // SkinnedMesh.updateMatrixWorld updates bindMatrixInverse even for detached
        // meshes. The proxies use the exact source bind transform on every face.
        proxy.bindMode = source.bindMode;
        proxy.bindMatrix.copy(source.bindMatrix);
        proxy.bindMatrixInverse.copy(source.bindMatrixInverse);
      }
    }
    for (const [bone, state] of bones) if (state.actor.posing && matMoved(state.last, bone.matrixWorld, 0.045)) {
      state.last.copy(bone.matrixWorld); dirty = true; actorDirty = true;
    }
    next = now + (tier === 0 ? (geomDirty ? 0 : actorDirty ? 95 : 10) : [0, 150, 300][tier]);
    if (!dirty && !warm) return;
    eye.position.copy(pos);
    const pending = renderer.shadowMap.needsUpdate;
    try {
      renderer.shadowMap.needsUpdate = false;
      eye.update(renderer, casters);
      renders++;
      dirty = false;
    } finally { renderer.shadowMap.needsUpdate = pending; }
  }
  return { uniforms, update, invalidate() { dirty = true; next = -Infinity; }, get renders() { return renders; } };
}
