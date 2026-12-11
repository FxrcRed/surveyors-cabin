import * as THREE from 'three';
import { HQ_FADE_FRAG_DECL, HQ_FADE_VERT_DECL, makeDefaultFadeUniforms, makeSpruceAssets } from './hq-spruce-geometry.js';
import { FOG_LAYER, volfog } from './volfog.js';

const LIMIT = 4000;
const SLOT_LIMIT = 1500;
const R_INNER = 250;
const R_OUTER = 300;
const JITTER = 18;
const HIDE_MARGIN = 0.75;
const NEAR_KEEP = 42;
const FULL_HQ_CUTOFF = R_INNER - JITTER - HIDE_MARGIN;
const MAX_SWAP_RADIUS = R_OUTER + JITTER + 1.0;

const smoothstep = (edge0, edge1, x) => {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

function hashUint(ix, iz, salt = 0) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function hash01(ix, iz, salt = 0) {
  return hashUint(ix, iz, salt) / 4294967296;
}

// Compute each sub-tree stem offset and relative height for multi-stem clumps (pines.glb).
function extractClumpStems(liveParts) {
  const byAxes = new Map();
  for (const part of liveParts) {
    if (part.trunk) continue;
    const axes = part.geometry?.userData?.axes;
    if (!axes || axes.length <= 1 || byAxes.has(axes)) continue;
    const stems = axes.map(([x, z]) => ({ x, z, hi: 0 }));
    const pos = part.geometry.attributes?.position;
    if (pos) {
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
        let best = stems[0], bestD = Infinity;
        for (const s of stems) {
          const d = (px - s.x) ** 2 + (pz - s.z) ** 2;
          if (d < bestD) { bestD = d; best = s; }
        }
        if (py > best.hi) best.hi = py;
      }
    }
    const maxHi = Math.max(0.01, ...stems.map(s => s.hi || 1));
    byAxes.set(axes, stems.map(s => ({
      x: s.x,
      z: s.z,
      hScale: THREE.MathUtils.clamp((s.hi || maxHi) / maxHi, 0.58, 1.02),
      wScale: 0.82,
    })));
  }
  return byAxes;
}

// Patch cloned live forest materials (never shared with dead trees or landmark trunks)
// so original low-poly trees dither out strictly complementary to HQ spruces.
// NOTE: Three.js Material.clone() does NOT copy onBeforeCompile or customProgramCacheKey,
// so capture both hooks from origMat before cloning to preserve bark/crown shading.
function patchLowPolyMaterial(origMat, fadeUniforms, id) {
  const prevCompile = origMat.onBeforeCompile;
  const prevKey = origMat.customProgramCacheKey;
  const mat = origMat.clone();
  mat.onBeforeCompile = (sh, renderer) => {
    if (prevCompile) prevCompile.call(mat, sh, renderer);
    sh.uniforms.uHqEye = fadeUniforms.uHqEye;
    sh.uniforms.uHqShift = fadeUniforms.uHqShift;
    sh.uniforms.uHqBand = fadeUniforms.uHqBand;
    sh.uniforms.uHqFadeOn = { value: 1 };
    sh.vertexShader = HQ_FADE_VERT_DECL + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec2 hqLowRootXZ = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #ifdef USE_INSTANCING
          hqLowRootXZ = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #endif
        vHqFade = hqComputeFade(hqLowRootXZ);`);
    sh.fragmentShader = HQ_FADE_FRAG_DECL + sh.fragmentShader
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        if (vHqFade > 0.001 && (vHqFade >= 0.999 || hqIgn(gl_FragCoord.xy) < vHqFade)) discard;`);
  };
  mat.customProgramCacheKey = () => `${prevKey ? prevKey.call(mat) : ''}|hqLowFade`;
  // Scheme A: desktop HQ replaces all live conifers with procedural spruces across the
  // entire fog envelope, so never draw the legacy low-poly meshes (zero draw calls, zero pop-in).
  mat.visible = false;
  mat.needsUpdate = true;
  return mat;
}

export function computeGlobalBlend(eye, introState) {
  // Desktop HQ keeps procedural spruces active at all heights (intro fly-in,
  // first-person exploration, ending shots, and model-room aerial views) so
  // legacy low-poly conifers never pop in during camera animations.
  return 1;
}

// Chunking packs bark and crowns independently. Match the original planting
// transform across chunks, never the slot number or whichever LOD geometry is active.
export function createSpruceSwap(
  scene,
  liveParts,
  variants,
  onChanged,
  fadeUniforms = makeDefaultFadeUniforms(THREE),
  getIntroState = null,
) {
  const liveMaterials = new Map(liveParts.map(part => [part.material, part]));
  const sources = scene.children.filter(mesh => {
    if (mesh.name !== 'forest' || !mesh.isInstancedMesh) return false;
    if (liveMaterials.has(mesh.material)) return true;
    if (mesh.geometry?.userData?.hqSimpleConifer) {
      liveMaterials.set(mesh.material, { material: mesh.material, geometry: mesh.geometry, trunk: false });
      return true;
    }
    return false;
  });
  // walkCull uses these canonical rows when entering/leaving dense fog. Seed
  // them before the first substitution so a culled slot is never snapshotted.
  for (const mesh of sources) {
    mesh.userData.all ??= {
      m: mesh.instanceMatrix.array.slice(0, mesh.count * 16),
      c: mesh.instanceColor?.array.slice(0, mesh.count * 3),
      n: mesh.count,
    };
  }

  // Clone and patch live forest & nearTrunk materials with complementary screen-door
  // dither, leaving landmark trunks (d2_blaze, d3_spruce) and dead trees untouched.
  const patchedMaterials = new Map();
  let patchSeq = 0;
  function getPatchedMaterial(origMat) {
    if (!patchedMaterials.has(origMat)) {
      const patched = patchLowPolyMaterial(origMat, fadeUniforms, patchSeq++);
      patchedMaterials.set(origMat, patched);
      const part = liveMaterials.get(origMat);
      if (part) liveMaterials.set(patched, part);
    }
    return patchedMaterials.get(origMat);
  }
  for (const mesh of sources) mesh.material = getPatchedMaterial(mesh.material);
  for (const mesh of scene.children) {
    if (mesh.name === 'nearTrunk' && mesh.isInstancedMesh && liveMaterials.has(mesh.material)) {
      mesh.material = getPatchedMaterial(mesh.material);
    }
  }

  const clumpStems = extractClumpStems(liveParts);

  const meshes = variants.map(variant => {
    function makeMesh(part, name) {
      const geo = part.geometry.clone();
      const roots = new THREE.InstancedBufferAttribute(new Float32Array(SLOT_LIMIT * 2), 2);
      roots.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aHqRoot', roots);
      const mesh = new THREE.InstancedMesh(geo, part.material, SLOT_LIMIT);
      mesh.name = name;
      mesh.count = 0;
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.layers.set(5);
      mesh.layers.enable(FOG_LAYER);
      mesh.layers.enable(12);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (part.depthMaterial) mesh.customDepthMaterial = part.depthMaterial;
      scene.add(mesh);
      return { mesh, roots };
    }
    const trunkObj = makeMesh(variant.trunk, 'nearTrunk');
    const crownObj = makeMesh(variant.crown, 'hqSpruceBoughs');
    crownObj.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(SLOT_LIMIT * 3), 3);
    crownObj.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    return {
      trunk: trunkObj.mesh,
      trunkRoots: trunkObj.roots,
      crown: crownObj.mesh,
      crownRoots: crownObj.roots,
    };
  });

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const local = new THREE.Matrix4(), world = new THREE.Matrix4(), base = new THREE.Vector3();
  const stemOffset = new THREE.Matrix4(), jitterMat = new THREE.Matrix4();
  const jitterQuat = new THREE.Quaternion(), jitterEuler = new THREE.Euler(), jitterScale = new THREE.Vector3();
  const jitterPos = new THREE.Vector3();
  const lastEye = new THREE.Vector3(Infinity, 0, Infinity);
  const lastOrigin = new THREE.Matrix4();
  const view = new THREE.Frustum(), viewProjection = new THREE.Matrix4(), padBox = new THREE.Box3();
  const camFwd = new THREE.Vector3();
  const lastProjection = new THREE.Matrix4(), rotation = new THREE.Quaternion(), lastRotation = new THREE.Quaternion();
  const treeBounds = variants.map(({ trunk, crown }) => {
    for (const { geometry } of [trunk, crown]) if (!geometry.boundingBox) geometry.computeBoundingBox();
    return crown.geometry.boundingBox.clone().union(trunk.geometry.boundingBox);
  });
  let visibleOverflow = 0;
  let selected = new Map(), hidden = [], repacked = true;
  let sourceVersion = sources[0]?.instanceMatrix.version;
  let lastGlobalBlend = -1;
  let lastBlendMode = -1; // 0 = off, 1 = fading, 2 = full
  let lastActiveOuter = -1;

  function restore() {
    for (const { mesh, slot, matrix } of hidden) {
      mesh.setMatrixAt(slot, matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
    hidden = [];
  }

  let eligible = [];
  function nearby(eye, maxSwapRadius = MAX_SWAP_RADIUS) {
    // The retained matrices also represent the hidden rows while we find the
    // next selection. Only restore/resubmit batches when membership changes.
    const candidates = new Map();
    const maxR2 = maxSwapRadius * maxSwapRadius;
    function consider(mesh, slot, matrix) {
      world.multiplyMatrices(mesh.matrixWorld, matrix);
      base.setFromMatrixPosition(world);
      const distanceSq = (base.x - eye.x) ** 2 + (base.z - eye.z) ** 2;
      if (distanceSq > maxR2) return;
      const key = base.x + ',' + base.y + ',' + base.z;
      let tree = candidates.get(key);
      if (!tree) {
        const m = matrix.elements;
        const ix = Math.round(m[12] * 32), iz = Math.round(m[14] * 32);
        const variant = hashUint(ix, iz, 1) % variants.length;
        const box = treeBounds[variant].clone().applyMatrix4(world);
        tree = {
          key,
          distanceSq,
          distance: Math.sqrt(distanceSq),
          ix,
          iz,
          rootX: base.x,
          rootZ: base.z,
          box,
          visible: false,
          variant,
          world: world.clone(),
          parts: [],
          crown: null,
          stems: null,
        };
        candidates.set(key, tree);
      }
      const part = { mesh, slot, matrix: matrix.clone() };
      tree.parts.push(part);
      const info = liveMaterials.get(mesh.material);
      if (info && !info.trunk && mesh.instanceColor) {
        tree.crown = part;
        const axes = info.geometry?.userData?.axes;
        if (axes && clumpStems.has(axes)) tree.stems = clumpStems.get(axes);
      }
    }
    for (const mesh of sources) {
      if (!mesh.visible) continue;
      mesh.updateWorldMatrix(true, false);
      for (let slot = 0; slot < mesh.count; slot++) {
        if (!mesh.instanceMatrix.array[slot * 16 + 5]) continue;
        mesh.getMatrixAt(slot, local);
        consider(mesh, slot, local);
      }
    }
    for (const part of hidden) {
      if (part.mesh.visible) consider(part.mesh, part.slot, part.matrix);
    }

    return Array.from(candidates.values()).filter(tree => tree.crown);
  }

  function emitInstance(variantIdx, mat4, rootX, rootZ, tint) {
    const slot = meshes[variantIdx];
    const idx = slot.crown.count;
    if (idx >= SLOT_LIMIT) return false;
    slot.trunk.setMatrixAt(idx, mat4);
    slot.trunkRoots.setXY(idx, rootX, rootZ);
    slot.trunk.count = idx + 1;
    slot.crown.setColorAt(idx, tint);
    slot.crown.setMatrixAt(idx, mat4);
    slot.crownRoots.setXY(idx, rootX, rootZ);
    slot.crown.count = idx + 1;
    return true;
  }

  function applyTreeVariation(outMat, baseWorld, ix, iz, stemIdx) {
    const salt = stemIdx * 17;
    // Subtle organic trunk lean (±2.3 deg) and non-uniform aspect jitter, keeping
    // the base anchor exact so tree roots never drift off terrain or collision spots.
    const leanX = (hash01(ix, iz, 11 + salt) - 0.5) * 0.08;
    const leanZ = (hash01(ix, iz, 23 + salt) - 0.5) * 0.08;
    const yawDelta = stemIdx ? hash01(ix, iz, 31 + salt) * Math.PI * 2 : 0;
    const sx = 0.93 + 0.14 * hash01(ix, iz, 41 + salt);
    const sy = 0.93 + 0.15 * hash01(ix, iz, 53 + salt);
    const sz = 0.93 + 0.14 * hash01(ix, iz, 67 + salt);
    jitterEuler.set(leanX, yawDelta, leanZ, 'YXZ');
    jitterQuat.setFromEuler(jitterEuler);
    jitterScale.set(sx, sy, sz);
    jitterMat.compose(jitterPos.set(0, 0, 0), jitterQuat, jitterScale);
    outMat.multiplyMatrices(baseWorld, jitterMat);
    return outMat;
  }

  function update(eye, camera, force = false) {
    if (!sources.length) return false;
    const origin = sources[0];
    if (sourceVersion !== origin.instanceMatrix.version) {
      // walkCull has overwritten every source from the canonical arrays.
      // Old slot indices may now belong to different trees.
      hidden = [];
      repacked = true;
    }
    origin.updateWorldMatrix(true, false);
    const shifted = !lastOrigin.equals(origin.matrixWorld);

    // Scale the active HQ radius to the wide-screen corner fog envelope (just like walkCull)
    // so distant fogged-out trees never burn GPU triangles while corners stay fully populated.
    const fogFar = scene.fog?.far;
    let corner = 1.25;
    if (camera && camera.fov && camera.aspect) {
      const tanHalf = Math.tan(camera.fov * Math.PI / 360) / (camera.zoom || 1);
      corner = Math.hypot(1, tanHalf, tanHalf * camera.aspect);
    }
    const activeOuter = Number.isFinite(fogFar)
      ? THREE.MathUtils.clamp(fogFar * corner + 28, 128, R_OUTER)
      : R_OUTER;
    const activeInner = Number.isFinite(fogFar)
      ? Math.max(88, activeOuter - 40)
      : R_INNER;
    const activeCutoff = activeInner - JITTER - HIDE_MARGIN;
    const activeMaxRadius = activeOuter + JITTER + 1.0;

    const introState = getIntroState ? getIntroState() : null;
    const globalBlend = computeGlobalBlend(eye, introState);
    fadeUniforms.uHqEye.value.set(eye.x, eye.z);
    fadeUniforms.uHqShift.value.set(-origin.matrixWorld.elements[12], -origin.matrixWorld.elements[14]);
    fadeUniforms.uHqBand.value.set(activeInner, activeOuter, globalBlend, JITTER);
    lastGlobalBlend = globalBlend;

    const blendMode = globalBlend <= 0.001 ? 0 : globalBlend >= 0.999 ? 2 : 1;
    const modeChanged = blendMode !== lastBlendMode;
    const fogChanged = Math.abs(activeOuter - lastActiveOuter) >= (force ? 1e-3 : 6);

    // Fast path when HQ trees are completely off (e.g. intro aerial fly-over or high bird's-eye).
    if (blendMode === 0) {
      if (!modeChanged && !repacked && !shifted && !selected.size) return false;
      lastBlendMode = 0;
      repacked = false;
      restore();
      selected = new Map();
      eligible = [];
      visibleOverflow = 0;
      for (const slot of meshes) {
        slot.trunk.count = slot.crown.count = 0;
        slot.trunk.instanceMatrix.needsUpdate = true;
        slot.crown.instanceMatrix.needsUpdate = true;
      }
      lastEye.copy(eye);
      lastOrigin.copy(origin.matrixWorld);
      sourceVersion = origin.instanceMatrix.version;
      onChanged();
      return true;
    }

    if (camera) camera.getWorldQuaternion(rotation);
    const moved = lastEye.distanceToSquared(eye) >= (force ? 1e-10 : 4.0);
    const reframed = camera && (!camera.projectionMatrix.equals(lastProjection) ||
      rotation.angleTo(lastRotation) > (force ? 1e-6 : 0.06));
    if (!repacked && !shifted && !modeChanged && !fogChanged && !reframed && !moved) return false;
    if (camera) {
      lastProjection.copy(camera.projectionMatrix);
      lastRotation.copy(rotation);
      view.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      camera.getWorldDirection(camFwd);
    }
    if (repacked || shifted || modeChanged || fogChanged || moved) {
      eligible = nearby(eye, activeMaxRadius);
      lastEye.copy(eye);
      lastOrigin.copy(origin.matrixWorld);
      lastActiveOuter = activeOuter;
    }
    // Keep trees in the padded 3D frustum, near the camera, OR in the forward horizontal
    // reflection/shadow cone (so looking down at yard puddles never drops trees from the mirror pass).
    const fwdLen = Math.hypot(camFwd.x, camFwd.z);
    const fx = fwdLen > 1e-4 ? camFwd.x / fwdLen : 0;
    const fz = fwdLen > 1e-4 ? camFwd.z / fwdLen : -1;
    const cabX = introState?.cabinX ?? 0, cabZ = introState?.cabinZ ?? 0;
    const nearCabin = Math.hypot(eye.x - cabX, eye.z - cabZ) < 28;
    for (const tree of eligible) {
      let vis = !camera || view.intersectsBox(padBox.copy(tree.box).expandByScalar(10));
      if (!vis && nearCabin && tree.distance <= 96) {
        const dx = tree.rootX - eye.x, dz = tree.rootZ - eye.z;
        const d = Math.max(tree.distance, 1e-4);
        if ((dx * fx + dz * fz) / d > 0.15 || Math.hypot(tree.rootX - cabX, tree.rootZ - cabZ) <= 46) vis = true;
      }
      tree.visible = vis;
    }

    const active = camera
      ? eligible.filter(tree => tree.visible || tree.distance <= NEAR_KEEP)
      : eligible;
    const nearest = active
      .sort((a, b) => Number(b.visible) - Number(a.visible) || a.distanceSq - b.distanceSq)
      .slice(0, LIMIT);
    visibleOverflow = active.slice(LIMIT).filter(tree => tree.visible).length;

    const nextHideKey = tree => blendMode === 2 && tree.distance <= activeCutoff;
    if (!repacked && !shifted && !modeChanged && !fogChanged && nearest.length === selected.size &&
        nearest.every(tree => {
          const prev = selected.get(tree.key);
          return prev && prev.hidden === nextHideKey(tree);
        })) {
      return false;
    }

    lastBlendMode = blendMode;
    repacked = false;
    restore();
    selected = new Map();
    for (const slot of meshes) slot.trunk.count = slot.crown.count = 0;

    const tint = new THREE.Color();
    const instMat = new THREE.Matrix4();
    const stemWorld = new THREE.Matrix4();
    for (const tree of nearest) {
      tree.crown.mesh.getColorAt(tree.crown.slot, tint);
      if (tree.stems && tree.stems.length > 1) {
        for (let s = 0; s < tree.stems.length; s++) {
          const stem = tree.stems[s];
          stemOffset.makeTranslation(stem.x, 0, stem.z).scale(jitterScale.set(stem.wScale, stem.hScale, stem.wScale));
          stemWorld.multiplyMatrices(tree.world, stemOffset);
          applyTreeVariation(instMat, stemWorld, tree.ix, tree.iz, s + 1);
          const vIdx = hashUint(tree.ix, tree.iz, 7 + s * 19) % variants.length;
          emitInstance(vIdx, instMat, tree.rootX, tree.rootZ, tint);
        }
      } else {
        applyTreeVariation(instMat, tree.world, tree.ix, tree.iz, 0);
        emitInstance(tree.variant, instMat, tree.rootX, tree.rootZ, tint);
      }

      const hideLowPoly = nextHideKey(tree);
      tree.hidden = hideLowPoly;
      selected.set(tree.key, tree);
      if (hideLowPoly) {
        for (const part of tree.parts) {
          part.mesh.setMatrixAt(part.slot, zero);
          part.mesh.instanceMatrix.needsUpdate = true;
          hidden.push(part);
        }
      }
    }

    for (const slot of meshes) {
      const cnt = slot.crown.count;
      for (const mesh of [slot.trunk, slot.crown]) {
        if (cnt > 0) {
          mesh.instanceMatrix.clearUpdateRanges();
          mesh.instanceMatrix.addUpdateRange(0, cnt * 16);
          mesh.instanceMatrix.needsUpdate = true;
        }
        mesh.computeBoundingSphere();
      }
      if (cnt > 0) {
        slot.trunkRoots.clearUpdateRanges();
        slot.trunkRoots.addUpdateRange(0, cnt * 2);
        slot.trunkRoots.needsUpdate = true;
        slot.crownRoots.clearUpdateRanges();
        slot.crownRoots.addUpdateRange(0, cnt * 2);
        slot.crownRoots.needsUpdate = true;
        slot.crown.instanceColor.clearUpdateRanges();
        slot.crown.instanceColor.addUpdateRange(0, cnt * 3);
        slot.crown.instanceColor.needsUpdate = true;
      }
    }
    sourceVersion = origin.instanceMatrix.version;
    onChanged();
    return true;
  }

  return {
    update,
    meshes,
    fadeUniforms,
    get count() { return selected.size; },
    get visibleOverflow() { return visibleOverflow; },
    get introBlend() { return lastGlobalBlend < 0 ? 0 : lastGlobalBlend; },
  };
}

function setFogFoliage(crowns) {
  // r169 ignores customDepthMaterial in a regular scene.overrideMaterial pass.
  // Add the cutouts to the same depth buffer after the solid trunks and distant trees.
  const cutoutLayer = 13;
  const parts = crowns.map(mesh => ({ mesh, material: mesh.material }));
  volfog.drawFoliageDepth = (world, eye, renderer) => {
    const auto = renderer.autoClear, mask = eye.layers.mask, opaque = world.overrideMaterial;
    try {
      for (const { mesh } of parts) mesh.layers.disable(FOG_LAYER);
      renderer.render(world, eye);
      for (const { mesh } of parts) {
        mesh.layers.enable(cutoutLayer);
        mesh.material = mesh.customDepthMaterial;
      }
      world.overrideMaterial = null;
      eye.layers.set(cutoutLayer);
      renderer.autoClear = false;
      renderer.render(world, eye);
    } finally {
      for (const { mesh, material } of parts) {
        mesh.material = material;
        mesh.layers.disable(cutoutLayer);
        mesh.layers.enable(FOG_LAYER);
      }
      renderer.autoClear = auto;
      eye.layers.mask = mask;
      world.overrideMaterial = opaque;
    }
  };
  volfog.sunDirty = true;
  return mesh => {
    parts.push({ mesh, material: mesh.material });
    volfog.sunDirty = true;
  };
}

// The original crown remains the object in the gameplay picking list. Its
// child inherits the landmark's transform, including the Day 3 world shift.
function dressLandmark(group, crownAsset, registerDepth, liveParts) {
  const sources = group.children.filter(o => o.isInstancedMesh &&
    (o.userData.markTrunk === false || liveParts?.some(part => !part.trunk && part.material === o.material)));
  if (!sources.length || sources[0].children.some(o => o.name === 'hqLandmarkCrown')) return;
  const source = sources[0];
  const crown = new THREE.InstancedMesh(
    crownAsset.geometry,
    crownAsset.landmarkMaterial || crownAsset.material,
    source.count,
  );
  crown.name = 'hqLandmarkCrown';
  crown.instanceMatrix = source.instanceMatrix;
  crown.instanceColor = source.instanceColor;
  crown.customDepthMaterial = crownAsset.landmarkDepthMaterial || crownAsset.depthMaterial;
  crown.receiveShadow = source.receiveShadow;
  crown.layers.set(5);
  crown.layers.enable(FOG_LAYER);
  crown.layers.enable(12);
  crown.raycast = () => {};
  crown.userData.noHL = true;
  crown.computeBoundingSphere();
  source.add(crown);
  for (const part of sources) {
    part.material = part.material.clone();
    part.material.visible = false;
  }
  const trunk = group.children.find(o => o.userData.markTrunk);
  if (trunk) {
    trunk.layers.enable(FOG_LAYER);
    trunk.layers.enable(12);
  }
  registerDepth(crown);
}

// Audit that no unreplaced legacy pine crowns remain inside the full-HQ near-field
// zone when HQ trees are active. Distant trees beyond the near-field and intro
// aerial trees intentionally remain original low-poly.
function legacyCrownsInView(scene, camera, crownMaterials, fadeUniforms) {
  if (fadeUniforms && fadeUniforms.uHqBand.value.z < 0.999) return 0;
  camera.updateWorldMatrix(true, false);
  scene.updateMatrixWorld();
  const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const m = new THREE.Matrix4(), sphere = new THREE.Sphere(), pos = new THREE.Vector3();
  const activeCutoff = fadeUniforms
    ? Math.max(0, fadeUniforms.uHqBand.value.x - fadeUniforms.uHqBand.value.w - HIDE_MARGIN)
    : FULL_HQ_CUTOFF;
  const maxD2 = activeCutoff * activeCutoff;
  let count = 0;
  scene.traverseVisible(mesh => {
    if (!mesh.isInstancedMesh || !mesh.material.visible || !camera.layers.test(mesh.layers)) return;
    if (!crownMaterials.has(mesh.material) && mesh.userData.markTrunk !== false) return;
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      if (m.elements[5] === 0) continue;
      m.premultiply(mesh.matrixWorld);
      pos.setFromMatrixPosition(m);
      const dx = pos.x - camera.position.x, dz = pos.z - camera.position.z;
      if (dx * dx + dz * dz > maxD2) continue;
      if (view.intersectsSphere(sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(m))) count++;
    }
  });
  return count;
}

export function installHQTrees(scene, liveParts, snow, onChanged, getIntroState = null) {
  const fadeUniforms = makeDefaultFadeUniforms(THREE);
  const variants = makeSpruceAssets(THREE, snow, fadeUniforms);
  const swap = createSpruceSwap(scene, liveParts, variants, onChanged, fadeUniforms, getIntroState);
  const registerDepth = setFogFoliage(swap.meshes.map(pair => pair.crown));
  // Use the weathered/old-growth archetype (#1) for iconic landmark spruces so they feel stately.
  const landmarkAsset = variants[1]?.crown || variants[0].crown;
  swap.landmarkMaterial = landmarkAsset.landmarkMaterial || landmarkAsset.material;
  swap.addLandmark = group => dressLandmark(group, landmarkAsset, registerDepth, liveParts);

  const crownMaterials = new Set();
  for (const part of liveParts) if (!part.trunk) crownMaterials.add(part.material);
  for (const mesh of scene.children) {
    if (mesh.name === 'forest' && mesh.isInstancedMesh && mesh.instanceColor) {
      // Include the cloned+patched live crown materials in the near-field audit.
      if (liveParts.some(p => !p.trunk && p.geometry === mesh.geometry) || mesh.geometry?.userData?.hqSimpleConifer || mesh.material.customProgramCacheKey?.()?.includes('hqLowFade')) {
        crownMaterials.add(mesh.material);
      }
    }
  }
  swap.legacyCrownsInView = camera => legacyCrownsInView(scene, camera, crownMaterials, fadeUniforms);

  for (const group of scene.children) {
    if (['d2_blaze', 'd3_spruce', 'd2_scene'].includes(group.name)) swap.addLandmark(group);
  }
  return swap;
}
