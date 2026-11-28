import * as THREE from 'three';
import { makeSpruceAssets } from './hq-spruce-geometry.js';
import { FOG_LAYER, volfog } from './volfog.js';

const LIMIT = 650;
const RADIUS = 95;

// Chunking packs bark and crowns independently. Match the original planting
// transform across chunks, never the slot number or whichever LOD geometry is active.
export function createSpruceSwap(scene, liveParts, variants, onChanged) {
  const liveMaterials = new Map(liveParts.map(part => [part.material, part]));
  for (const mesh of scene.children) if (mesh.name === 'forest' && mesh.geometry?.userData.hqSimpleConifer) {
    liveMaterials.set(mesh.material, { material: mesh.material, geometry: mesh.geometry, trunk: false });
  }
  const sources = scene.children.filter(mesh =>
    mesh.name === 'forest' && mesh.isInstancedMesh && liveMaterials.has(mesh.material));
  // walkCull uses these canonical rows when entering/leaving dense fog. Seed
  // them before the first substitution so a culled slot is never snapshotted.
  for (const mesh of sources) {
    mesh.userData.all ??= {
      m: mesh.instanceMatrix.array.slice(0, mesh.count * 16),
      c: mesh.instanceColor?.array.slice(0, mesh.count * 3),
      n: mesh.count
    };
  }
  const meshes = variants.map(variant => {
    function makeMesh(part, name) {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, LIMIT);
      mesh.name = name;
      mesh.count = 0;
      mesh.receiveShadow = true;
      mesh.layers.set(5);
      mesh.layers.enable(FOG_LAYER);
      mesh.layers.enable(12);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (part.depthMaterial) mesh.customDepthMaterial = part.depthMaterial;
      scene.add(mesh);
      return mesh;
    }
    const trunk = makeMesh(variant.trunk, 'nearTrunk');
    const crown = makeMesh(variant.crown, 'hqSpruceBoughs');
    crown.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(LIMIT * 3), 3);
    crown.instanceColor.setUsage(THREE.DynamicDrawUsage);
    return { trunk, crown };
  });

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const local = new THREE.Matrix4(), world = new THREE.Matrix4(), base = new THREE.Vector3();
  const lastEye = new THREE.Vector3(Infinity, 0, Infinity);
  const lastOrigin = new THREE.Matrix4();
  const view = new THREE.Frustum(), viewProjection = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4(), rotation = new THREE.Quaternion(), lastRotation = new THREE.Quaternion();
  const treeBounds = variants.map(({ trunk, crown }) => {
    for (const { geometry } of [trunk, crown]) if (!geometry.boundingBox) geometry.computeBoundingBox();
    return crown.geometry.boundingBox.clone().union(trunk.geometry.boundingBox);
  });
  let visibleOverflow = 0;
  let selected = new Map(), hidden = [], repacked = true;
  let sourceVersion = sources[0]?.instanceMatrix.version;

  function restore() {
    for (const { mesh, slot, matrix } of hidden) {
      mesh.setMatrixAt(slot, matrix);
      mesh.instanceMatrix.needsUpdate = true;
    }
    hidden = [];
  }

  let eligible = [];
  function nearby(eye) {
    // The retained matrices also represent the hidden rows while we find the
    // next selection. Only restore/resubmit batches when membership changes.
    const candidates = new Map();
    function consider(mesh, slot, matrix) {
      world.multiplyMatrices(mesh.matrixWorld, matrix);
      base.setFromMatrixPosition(world);
      const distance = (base.x - eye.x) ** 2 + (base.z - eye.z) ** 2;
      if (distance > RADIUS * RADIUS) return;
      const key = base.x + ',' + base.y + ',' + base.z;
      let tree = candidates.get(key);
      if (!tree) {
        const m = matrix.elements;
        const hash = Math.imul(Math.round(m[12] * 32), 73856093) ^ Math.imul(Math.round(m[14] * 32), 19349663);
        const variant = (hash >>> 0) % variants.length;
        const box = treeBounds[variant].clone().applyMatrix4(world);
        tree = { key, distance, box, visible: false, variant, world: world.clone(), parts: [], crown: null };
        candidates.set(key, tree);
      }
      const part = { mesh, slot, matrix: matrix.clone() };
      tree.parts.push(part);
      if (!liveMaterials.get(mesh.material).trunk && mesh.instanceColor) tree.crown = part;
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
    if (camera) camera.getWorldQuaternion(rotation);
    const moved = lastEye.distanceToSquared(eye) >= (force ? 1e-10 : 2.25);
    const reframed = camera && (!camera.projectionMatrix.equals(lastProjection) ||
      rotation.angleTo(lastRotation) > (force ? 1e-6 : 0.045));
    if (!repacked && !shifted && !reframed && !moved) return false;
    if (camera) {
      lastProjection.copy(camera.projectionMatrix);
      lastRotation.copy(rotation);
      view.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    if (repacked || shifted || moved) {
      eligible = nearby(eye);
      lastEye.copy(eye);
      lastOrigin.copy(origin.matrixWorld);
    }
    for (const tree of eligible) tree.visible = !!camera && view.intersectsBox(tree.box);

    const nearest = eligible.sort((a, b) => Number(b.visible) - Number(a.visible) || a.distance - b.distance).slice(0, LIMIT);
    visibleOverflow = eligible.slice(LIMIT).filter(tree => tree.visible).length;
    if (!repacked && !shifted && nearest.length === selected.size &&
        nearest.every(tree => selected.has(tree.key))) return false;
    repacked = false;
    restore();
    selected = new Map(nearest.map(tree => [tree.key, tree]));
    for (const { trunk, crown } of meshes) trunk.count = crown.count = 0;
    const tint = new THREE.Color();
    for (const tree of nearest) {
      const { trunk, crown } = meshes[tree.variant];
      trunk.setMatrixAt(trunk.count++, tree.world);
      tree.crown.mesh.getColorAt(tree.crown.slot, tint);
      crown.setColorAt(crown.count, tint);
      crown.setMatrixAt(crown.count++, tree.world);
      for (const part of tree.parts) {
        part.mesh.setMatrixAt(part.slot, zero);
        part.mesh.instanceMatrix.needsUpdate = true;
        hidden.push(part);
      }
    }
    for (const { trunk, crown } of meshes) {
      for (const mesh of [trunk, crown]) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
      crown.instanceColor.needsUpdate = true;
    }
    sourceVersion = origin.instanceMatrix.version;
    onChanged();
    return true;
  }

  return { update, meshes, get count() { return selected.size; }, get visibleOverflow() { return visibleOverflow; } };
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
  const crown = new THREE.InstancedMesh(crownAsset.geometry, crownAsset.material, source.count);
  crown.name = 'hqLandmarkCrown';
  crown.instanceMatrix = source.instanceMatrix;
  crown.instanceColor = source.instanceColor;
  crown.customDepthMaterial = crownAsset.depthMaterial;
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
// Opaque folded sprays retain their jagged outline in the single-material fog
// depth pass. The source material still supplies the original tint and snow.
function distantCrowns(parts) {
  const axes = parts[0].geometry.userData.axes || [[0, 0]];
  const stands = axes.map(([x, z]) => ({ x, z, radius: 0, lo: Infinity, hi: -Infinity }));
  for (const { geometry } of parts) {
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      let nearest, d = Infinity;
      for (const stand of stands) {
        const r = (x - stand.x) ** 2 + (z - stand.z) ** 2;
        if (r < d) { nearest = stand; d = r; }
      }
      nearest.radius = Math.max(nearest.radius, Math.sqrt(d));
      nearest.lo = Math.min(nearest.lo, y);
      nearest.hi = Math.max(nearest.hi, y);
    }
  }

  const buffers = parts.map(() => ({ p: [], rim: [] }));
  let seed = 19481;
  function random() { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; }
  const normal = new THREE.Vector3(), delta = new THREE.Vector3();
  for (const stand of stands) {
    const height = stand.hi - stand.lo;
    if (!(height > 0 && stand.radius > 0)) continue;
    // Each original clump axis keeps a separate crown. Autumn's two color
    // materials divide these sprays between them, without duplicating a canopy.
    const tiers = 9;
    for (let tier = 0; tier < tiers; tier++) {
      const phase = 2.40 * tier + 0.62 * random();
      for (let arm = 0; arm < 4; arm++) {
        const t = (tier + 0.30 + 0.35 * random()) / tiers;
        const a = phase + (arm + 0.35 * random()) * Math.PI * 0.5;
        const len = stand.radius * (0.82 + 0.18 * random()) * Math.pow(1 - t, 0.72);
        const spread = 0.34 + 0.13 * random();
        const y = stand.lo + (0.075 + t * 0.86) * height;
        function point(r, across, h) {
          return new THREE.Vector3(stand.x + len * (r * Math.cos(a) - across * Math.sin(a)), y + h * height,
            stand.z + len * (r * Math.sin(a) + across * Math.cos(a)));
        }
        const middle = tier === tiers - 1;
        const top = point(0.04, 0, middle ? (stand.hi - y) / height : 0.09 + 0.035 * random());
        const left = point(0.48, -spread, -0.03);
        const right = point(0.38, spread, -0.013);
        const tip = point(1, 0.10 * (random() - 0.5), -0.05 - 0.04 * random());
        const out = buffers[(tier + arm) % buffers.length];
        function face(b, c, d, opposite) {
          normal.subVectors(c, b).cross(delta.subVectors(d, b));
          const vertices = normal.dot(delta.subVectors(opposite, b)) > 0 ? [b,d,c] : [b,c,d];
          for (const v of vertices) {
            out.p.push(v.x, v.y, v.z);
            out.rim.push(Math.min(1, Math.hypot(v.x - stand.x, v.z - stand.z) / len));
          }
        }
        face(top,left,right,tip); face(top,right,tip,left);
        face(top,tip,left,right); face(left,tip,right,top);
      }
    }
  }
  return buffers.map(({ p, rim }) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geometry.setAttribute('aRim', new THREE.Float32BufferAttribute(rim, 1));
    geometry.userData.hqDistantSpruce = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  });
}

function installDistantCrowns(scene, liveParts, farLod) {
  const crowns = liveParts.filter(part => !part.trunk);
  for (const mesh of scene.children) if (mesh.name === 'forest' && mesh.geometry?.userData.hqSimpleConifer &&
      !crowns.some(part => part.material === mesh.material)) crowns.push({ geometry: mesh.geometry, material: mesh.material });
  const families = new Map(), byMaterial = new Map();
  for (const part of crowns) {
    const family = part.geometry.userData.axes || part.geometry;
    if (!families.has(family)) families.set(family, []);
    families.get(family).push(part);
  }
  for (const parts of families.values()) {
    const silhouettes = distantCrowns(parts);
    parts.forEach((part, i) => byMaterial.set(part.material, silhouettes[i]));
  }
  for (const mesh of scene.children) if (mesh.name === 'forest' && byMaterial.has(mesh.material)) {
    mesh.geometry = byMaterial.get(mesh.material);
    mesh.computeBoundingSphere();
  }
  // farLod swaps the geometry reference when an offscreen chunk changes range.
  for (const lod of farLod) if (byMaterial.has(lod.im.material)) {
    lod.hi = lod.lo = byMaterial.get(lod.im.material);
    lod.c = lod.im.boundingSphere.center;
    lod.r = lod.im.boundingSphere.radius;
  }
}

// Capture-only audit of actual submitted geometry, including late scene props.
function legacyCrownsInView(scene, camera, crownMaterials) {
  camera.updateWorldMatrix(true, false);
  scene.updateMatrixWorld();
  const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const m = new THREE.Matrix4(), sphere = new THREE.Sphere();
  let count = 0;
  scene.traverseVisible(mesh => {
    if (!mesh.isInstancedMesh || !mesh.material.visible || !camera.layers.test(mesh.layers) ||
        mesh.geometry.userData.hqDistantSpruce) return;
    if (!crownMaterials.has(mesh.material) && mesh.userData.markTrunk !== false &&
        !mesh.geometry.userData.hqSimpleConifer) return;
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    for (let i=0;i<mesh.count;i++) {
      mesh.getMatrixAt(i,m);
      if (m.elements[5] === 0) continue;
      m.premultiply(mesh.matrixWorld);
      if (view.intersectsSphere(sphere.copy(mesh.geometry.boundingSphere).applyMatrix4(m))) count++;
    }
  });
  return count;
}

export function installHQTrees(scene, liveParts, snow, onChanged, farLod = []) {
  const swap = createSpruceSwap(scene, liveParts, makeSpruceAssets(THREE, snow), onChanged);
  installDistantCrowns(scene, liveParts, farLod);
  const registerDepth = setFogFoliage(swap.meshes.map(pair => pair.crown));
  const crown = swap.meshes[0].crown;
  const landmarkAsset = { geometry: crown.geometry, material: crown.material, depthMaterial: crown.customDepthMaterial };
  swap.addLandmark = group => dressLandmark(group, landmarkAsset, registerDepth, liveParts);
  const crownMaterials = new Set(liveParts.filter(part=>!part.trunk).map(part=>part.material));
  swap.legacyCrownsInView = camera => legacyCrownsInView(scene,camera,crownMaterials);
  // Scene props also contain a small stand of independently planted saplings.
  for (const group of scene.children) {
    if (['d2_blaze','d3_spruce','d2_scene'].includes(group.name)) swap.addLandmark(group);
  }
  return swap;
}
