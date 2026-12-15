import * as THREE from 'three';
import { camera, renderer, scene } from './core.js';
import { roomOf } from './time-of-day.js';
import { replaceContactHost } from './interact.js';

// Each atlas row stores six radial-depth faces for one indoor light (slot 0 = stove fire,
// slots 1..7 = up to seven active indoor fixtures including the handheld lantern indoors).
// Always uses a single sampler2D (zero extra fragment samplers).
const COLS = 6, ROWS = 8, RANGE = 5;
const axes = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const ups = [[0,-1,0],[0,-1,0],[0,0,1],[0,-1,0],[0,-1,0],[0,-1,0]];
ups[3] = [0,0,-1];

export const interiorLookup = `
uniform sampler2D uInteriorDepth;
uniform vec4 uInteriorSlots[${ROWS}];
uniform int uInteriorTaps;
uniform float uInteriorFace, uInteriorSlotSize, uInteriorWeight;
// The point is inside a closed iron box. Outside the box a ray can only
// escape through the front opening, including when the cached slot is cold.
float fireboxAperture(vec3 p) {
  vec3 stPos = uInteriorSlots[0].xyz;
  vec3 d = p - stPos;
  if(all(greaterThan(p,vec3(1.13,.13,-1.62))) && all(lessThan(p,vec3(1.67,.87,-1.19)))) return 1.;
  if(d.z<=0. || p.z< -1.19) return 0.;
  vec2 aperture = stPos.xy + d.xy * ((-1.19 - stPos.z) / d.z);
  float distOut = max(0., p.z - (-1.19));
  float pen = .02 + .085 * distOut;
  vec2 rim = smoothstep(vec2(1.295,.435) - pen, vec2(1.295,.435) + pen, aperture)
    * (1. - smoothstep(vec2(1.605,.795) - pen, vec2(1.605,.795) + pen, aperture));
  return rim.x * rim.y;
}
float interiorBilinear(vec2 origin, vec2 px, float len, float bias) {
  vec2 c = clamp(px - 0.5, vec2(0.0), vec2(uInteriorFace - 1.001));
  vec2 i0 = floor(c), fr = c - i0;
  // The clamp leaves one neighbour in the same face on both axes.
  ivec2 base = ivec2(origin + i0);
  vec4 depth4 = 5.0 * vec4(texelFetch(uInteriorDepth,base,0).r,
    texelFetch(uInteriorDepth,base+ivec2(1,0),0).r,
    texelFetch(uInteriorDepth,base+ivec2(0,1),0).r,
    texelFetch(uInteriorDepth,base+ivec2(1,1),0).r);
  float edge = 0.007 + 0.004 * len;
  vec4 s = smoothstep(len - bias - edge, len - bias + 0.002, depth4);
  return mix(mix(s.x,s.y,fr.x),mix(s.z,s.w,fr.x),fr.y);
}
float interiorVisibility(vec3 p, vec3 wN, vec4 slot) {
  if (slot.w < 0.0) return 1.0;
  vec3 rawD = p - slot.xyz;
  float rawLen = length(rawD);
  if (rawLen < 0.035 || rawLen >= 5.0) return 1.0;
  vec3 dir0 = rawD / rawLen;
  float ndotl = dot(wN, -dir0);
  float slope = sqrt(max(0.0, 1.0 - ndotl * ndotl));
  float major0 = max(abs(rawD.x), max(abs(rawD.y), abs(rawD.z)));
  float texelW = (2.0 * major0) / max(uInteriorFace, 1.0);
  // Receiver normal offset removes grazing shadow acne on narrow bathroom planks/basin
  // while staying thin (~4-8mm) on directly lit faces so 1.8cm cabinet doors block cleanly.
  vec3 sp = p + wN * clamp(0.003 + texelW * (0.45 + 1.15 * slope), 0.003, 0.036);
  vec3 d = sp - slot.xyz, a = abs(d);
  float len = length(d);
  if (len < 0.03 || len >= 5.0) return 1.0;
  float f; vec2 uv;
  if (a.x >= a.y && a.x >= a.z) {
    f = d.x > 0.0 ? 0.0 : 1.0; uv = vec2(d.x > 0.0 ? -d.z : d.z, -d.y) / a.x;
  } else if (a.y >= a.z) {
    f = d.y > 0.0 ? 2.0 : 3.0; uv = vec2(d.x, d.y > 0.0 ? d.z : -d.z) / a.y;
  } else {
    f = d.z > 0.0 ? 4.0 : 5.0; uv = vec2(d.z > 0.0 ? d.x : -d.x, -d.y) / a.z;
  }
  vec2 origin = vec2(f * uInteriorSlotSize, slot.w * uInteriorSlotSize);
  vec2 px = (0.5 + 0.5 * uv) * uInteriorFace;
  float bias = 0.005 + 0.0035 * len;
  float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float ca = cos(ang), sa = sin(ang);
  mat2 rot = mat2(ca, -sa, sa, ca);
  float rad = clamp(0.85 + 0.55 * (rawLen / 2.5), 0.85, 1.65) * (uInteriorFace / 512.0);
  vec2 offset = rot * vec2(.70,.30) * rad;
  float sum = 0.;
  for(int t=0;t<uInteriorTaps;t++){
    sum += interiorBilinear(origin,px+offset,len,bias);
    offset = vec2(-offset.y,offset.x);
  }
  return mix(1.0, sum / float(uInteriorTaps), uInteriorWeight);
}
float interiorLampVisibility(vec3 p, vec3 wN, vec3 lightPos) {
  vec4 matched = vec4(0.0, 0.0, 0.0, -1.0);
  float aperture = 1.0;
  if (distance(lightPos, uInteriorSlots[0].xyz) < 0.03) {
    matched = uInteriorSlots[0];
    aperture = fireboxAperture(p);
  } else {
    for (int s = 1; s < ${ROWS}; s++) {
      if (uInteriorSlots[s].w >= 0.0 && distance(lightPos, uInteriorSlots[s].xyz) < 0.03) {
        matched = uInteriorSlots[s];
        break;
      }
    }
  }
  return matched.w >= 0.0 ? aperture * interiorVisibility(p, wN, matched) : aperture;
}`;

function matMoved(a, b, eps = 0.015) {
  const ae = a.elements, be = b.elements;
  for (let i = 0; i < 16; i++) if (Math.abs(ae[i] - be[i]) > eps) return true;
  return false;
}

function shown(o, cameraHidden = null) {
  for (; o && o !== scene; o = o.parent) if (!o.visible && o !== cameraHidden) return false;
  return o === scene;
}

function makeLinearContactMat(depth = 0.38) {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / (N / 2) - 1, v = (j + 0.5) / (N / 2) - 1;
    const r = Math.min(1, Math.hypot(u, v));
    const t = Math.max(0, 1 - r);
    const g = Math.round(255 * (1 - depth * t * t * (3 - 2 * t)));
    const p = (j * N + i) * 4;
    data[p] = data[p + 1] = data[p + 2] = g; data[p + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false,
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor
  });
}

// The loader merges each layer by material. Recover the support regions
// from actual low vertices via spatial clustering, so three-legged stools never
// split a centered leg across quadrants and patches follow splayed legs cleanly.
function makeContacts(model, layers, people = null) {
  const legacy = model.getObjectByName('contact_shadow');
  if (!legacy) return () => {};
  // Legacy contact shadows use an sRGB canvas texture; switch to linear space
  // when rendering into the HQ linear HDR buffer so shadows do not crush black.
  for (const cname of ['contact_shadow', 'contact_shadow_round']) {
    const obj = model.getObjectByName(cname);
    if (obj?.material?.map && obj.material.map.colorSpace === THREE.SRGBColorSpace) {
      obj.material.map.colorSpace = THREE.NoColorSpace;
      obj.material.map.needsUpdate = true;
    }
  }
  const floor = [];
  for (const [name, group] of layers) {
    if (/^(floor_interior$|base_floor_interior$|deck_(raised|lower|toilet)_|loft_deck$|living_rug$|loft_rug$|entry_doormat$)/.test(name))
      group.traverse(o => { if (o.isMesh) floor.push(o); });
  }
  if (!floor.length) return () => {};
  const feet = [], v = new THREE.Vector3(), mid = new THREE.Vector3();
  for (const name of ['dining_stool_1','dining_stool_2','entry_bench_stool','loft_bed','living_coffee_table','stove_iron_body','loft_bedside_table']) {
    const host = layers.get(name);
    if (!host) continue;
    const bounds = new THREE.Box3().setFromObject(host);
    bounds.getCenter(mid);
    const lowPts = [];
    host.traverse(o => {
      if (!o.isMesh || o.isInstancedMesh) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (v.y <= bounds.min.y + .025) lowPts.push(v.clone());
      }
    });
    if (!lowPts.length) continue;
    const clusters = [];
    for (const pt of lowPts) {
      let target = null;
      for (const c of clusters) {
        if (pt.x >= c.min.x - .13 && pt.x <= c.max.x + .13 && pt.z >= c.min.z - .13 && pt.z <= c.max.z + .13) {
          if (!target) { target = c; c.expandByPoint(pt); }
          else { target.union(c); c.makeEmpty(); }
        }
      }
      if (!target) clusters.push(new THREE.Box3().expandByPoint(pt));
    }
    const parts = clusters.filter(b => !b.isEmpty());
    if (!parts.length) continue;
    const support = { host, replaced: false };
    const singleBase = parts.length === 1;
    for (const b of parts) {
      const point = host.worldToLocal(b.getCenter(new THREE.Vector3()).setY(bounds.min.y));
      const width = singleBase ? b.max.x - b.min.x + .18 : Math.min(.42, b.max.x - b.min.x + .13);
      const length = singleBase ? b.max.z - b.min.z + .18 : Math.min(.42, b.max.z - b.min.z + .13);
      feet.push({ support, point, width, length, last: new THREE.Matrix4(), visible: null });
    }
  }
  const actorRoots = people ? Array.from(people.values(), p => p?.root).filter(Boolean) : [];
  if (!feet.length && !actorRoots.length) return () => {};
  const batch = feet.length ? new THREE.InstancedMesh(legacy.geometry, makeLinearContactMat(0.38), feet.length) : null;
  if (batch) {
    batch.name = 'hq_support_contacts'; batch.raycast = () => {}; batch.frustumCulled = false;
    model.add(batch);
  }
  const actorBatch = actorRoots.length ? new THREE.InstancedMesh(legacy.geometry, makeLinearContactMat(0.42), actorRoots.length) : null;
  if (actorBatch) {
    actorBatch.name = 'hq_actor_contacts'; actorBatch.raycast = () => {}; actorBatch.frustumCulled = false;
    model.add(actorBatch);
  }
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  const matrix = new THREE.Matrix4(), inverse = new THREE.Matrix4(), actorPos = new THREE.Vector3();
  ray.firstHitOnly = true; ray.far = .18;
  let next = 0, actorNext = 0;
  return (now, force) => {
    inverse.copy(model.matrixWorld).invert();
    if (batch && (force || now >= next)) {
      next = now + 125;
      ray.far = .18;
      feet.forEach((foot, i) => {
        const { support, point } = foot, host = support.host;
        host.updateWorldMatrix(true, false);
        const visible = shown(host);
        if (!force && foot.visible === visible && foot.last.equals(host.matrixWorld)) return;
        foot.last.copy(host.matrixWorld); foot.visible = visible;
        v.copy(point).applyMatrix4(host.matrixWorld); v.y += .12;
        ray.set(v, down);
        const hit = visible && ray.intersectObjects(floor, false).find(h => shown(h.object) && h.object.material.visible);
        matrix.makeScale(0, 0, 0);
        if (hit && hit.distance >= .055) {
          matrix.makeScale(foot.width, 1, foot.length).setPosition(v.x, hit.point.y + .002, v.z).premultiply(inverse);
          if (!support.replaced) {
            replaceContactHost(host);
            support.replaced = true;
          }
        }
        batch.setMatrixAt(i, matrix); batch.instanceMatrix.needsUpdate = true;
      });
    }
    if (actorBatch && (force || now >= actorNext)) {
      actorNext = now + 45;
      ray.far = .36;
      actorRoots.forEach((root, i) => {
        root.updateWorldMatrix(true, false);
        root.getWorldPosition(actorPos);
        const indoors = shown(root) && Math.abs(actorPos.x) < 1.85 && Math.abs(actorPos.z) < 1.85 && actorPos.y < 4.2;
        matrix.makeScale(0, 0, 0);
        if (indoors) {
          v.set(actorPos.x, actorPos.y + .18, actorPos.z);
          ray.set(v, down);
          const hit = ray.intersectObjects(floor, false).find(h => shown(h.object) && h.object.material.visible);
          if (hit && hit.distance >= .04 && hit.distance <= .32) {
            matrix.makeScale(.62, 1, .62).setPosition(actorPos.x, hit.point.y + .0025, actorPos.z).premultiply(inverse);
          }
        }
        actorBatch.setMatrixAt(i, matrix);
        actorBatch.instanceMatrix.needsUpdate = true;
      });
    }
  };
}

const EXCLUDE_CASTER_LAYER = /^(ceiling_light_|wall_lamp$|entry_lantern$|entry_porch_lamp$|contact_shadow|hq_support_contacts|hq_actor_contacts|stove_fire$|base_box|path_|ground|terrain|water|brook|lake|river|forest|snow|roof_snow|entry_boots|wall_shotgun|wall_utensil_rack|wall_tapestry|wall_antlers|loft_coat_hooks)/;

// Permanently static downstairs/shell architectural layers (never toggled, picked up, sliced, or lifted).
const STATIC_CASTER_LAYER = /^(interior_partition|interior_platform|doghouse_frame|doghouse_dark|log_|floor_interior$|base_floor_interior$|deck_(raised|lower|toilet)_|stove_iron$|stove_iron_body|stove_wall_thimble|stove_firebox|stove_reservoir$|entry_toilet_room|entry_toilet$|entry_washstand$|entry_tp_holder|entry_towel_rack|entry_boot_tray|entry_doormat|entry_shelf|entry_sawdust_bucket|entry_cleaning_tools|entry_umbrella_stand|dry_sink$|sink_water_bucket$|sink_slop_pail|wall_pot_rail|wall_dish_rack|living_bookcase|living_sofa|living_coffee_table|living_rug|firewood_)/;

// Merge multiple depth-only caster geometries into one position+index BufferGeometry in a target space.
function mergeDepthGeometries(entries) {
  let totalVerts = 0, totalIndices = 0;
  for (const { geo } of entries) {
    const pos = geo.attributes.position;
    totalVerts += pos.count;
    totalIndices += geo.index ? geo.index.count : pos.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
  const v = new THREE.Vector3();
  let vOff = 0, iOff = 0;
  for (const { geo, matrix } of entries) {
    const pos = geo.attributes.position, count = pos.count;
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, i);
      if (matrix) v.applyMatrix4(matrix);
      const dst = (vOff + i) * 3;
      positions[dst] = v.x;
      positions[dst + 1] = v.y;
      positions[dst + 2] = v.z;
    }
    if (geo.index) {
      const idx = geo.index.array;
      for (let i = 0; i < idx.length; i++) indices[iOff + i] = idx[i] + vOff;
      iOff += idx.length;
    } else {
      for (let i = 0; i < count; i++) indices[iOff + i] = vOff + i;
      iOff += count;
    }
    vOff += count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

export function makeInterior({ layers, model, toggles, cameraHiddenNoren, people = null }) {
  const gl = renderer.getContext();
  const maxTex = typeof gl?.getParameter === 'function' ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 4096;
  const FACE = maxTex >= 4096 ? 512 : 384;
  const slotVecs = Array.from({ length: ROWS }, (_, i) =>
    i === 0 ? new THREE.Vector4(1.4, .62, -1.3, -1) : new THREE.Vector4(0, 0, 0, -1));
  const uniforms = {
    uInteriorDepth: { value: null },
    uInteriorTaps: { value: 4 },
    uInteriorFace: { value: FACE },
    uInteriorWeight: { value: 1 },
    uInteriorSlotSize: { value: FACE },
    uStovePower: { value: 0 },
    uInteriorSlots: { value: slotVecs },
    // Backwards-compatible aliases kept for diagnostics/tests
    uStoveSlot: { value: slotVecs[0] },
    uRoomSlot: { value: slotVecs[1] }
  };
  const stats = {
    interiorFaces: 0, interiorStoveReady: false, interiorKey: null,
    interiorActiveSlots: 0, interiorChangedCaster: null, interiorFaceSize: FACE
  };
  const contacts = makeContacts(model, layers, people);
  contacts(0, true);
  const lightOf = group => group?.children.find(o => o.isPointLight);
  const fire = lightOf(layers.get('stove_fire'));
  if (fire) fire.userData.fillK = 0;
  const fireDoor = toggles?.get('stove_door');
  const lamps = [...layers]
    .filter(([name]) => /^(hall_pendant_|ceiling_light_|wall_lamp$|entry_lantern$)/.test(name))
    .map(([name, g]) => ({ name, light: lightOf(g), movable: name === 'entry_lantern' }))
    .filter(x => x.light);

  const target = new THREE.WebGLRenderTarget(FACE * COLS, FACE * ROWS, {
    format: THREE.RedFormat, type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false
  });
  const old = renderer.getRenderTarget();
  let available = false;
  try {
    renderer.setRenderTarget(target);
    available = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  } finally { renderer.setRenderTarget(old); }
  if (!available) {
    target.dispose();
    return {
      uniforms, stats,
      update(now) { contacts(now, false); uniforms.uStovePower.value = fire && shown(fire) ? fire.intensity : 0; },
      invalidate() {}
    };
  }
  target.scissorTest = true;
  uniforms.uInteriorDepth.value = target.texture;
  const eye = new THREE.PerspectiveCamera(90, 1, .015, RANGE);
  const origin = { value: new THREE.Vector3() }, aim = new THREE.Vector3();
  const depth = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, uniforms: { origin },
    vertexShader: `varying vec3 p;
      void main(){vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: `varying vec3 p;uniform vec3 origin;
      void main(){gl_FragColor=vec4(vec3(min(1.,length(p-origin)/5.)),1.);}`
  });
  const skinDepth = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, toneMapped: false, uniforms: { origin },
    vertexShader: `#include <common>
      #include <skinning_pars_vertex>
      varying vec3 p;
      void main() {
        #include <begin_vertex>
        #include <skinbase_vertex>
        #include <skinning_vertex>
        vec4 w = modelMatrix * vec4(transformed, 1.0);
        p = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `varying vec3 p;uniform vec3 origin;
      void main(){gl_FragColor=vec4(vec3(min(1.,length(p-origin)/5.)),1.);}`
  });

  const casters = new THREE.Scene(), members = [], bones = [];
  casters.background = new THREE.Color(1, 1, 1);
  model.updateWorldMatrix(true, true);
  const modelInv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  const staticEntries = [];
  const parentBuckets = new Map();
  model.traverse(source => {
    if (!source.isMesh || source.isInstancedMesh || source.isSkinnedMesh) return;
    const layerName = source.parent?.name || '';
    if (!layerName || EXCLUDE_CASTER_LAYER.test(layerName) || EXCLUDE_CASTER_LAYER.test(source.name)) return;
    const m = source.material;
    if (!m?.isMeshStandardMaterial || m.transparent || m.transmission > 0 || m.userData.hqStoveGlass ||
      /glass|bulb|flame|fire_(core|mid|outer)|embers|halo/i.test(m.name || '')) return;
    const cloth = layerName === 'entry_noren';
    const isStaticShell = !cloth && source.matrixAutoUpdate !== false && STATIC_CASTER_LAYER.test(layerName) &&
      !toggles?.has(layerName) && shown(source) && m.visible && (source.layers.isEnabled(0) || source.layers.isEnabled(5));
    if (isStaticShell) {
      staticEntries.push({
        geo: source.geometry,
        matrix: new THREE.Matrix4().multiplyMatrices(modelInv, source.matrixWorld)
      });
      return;
    }
    if (!cloth && source.matrixAutoUpdate !== false && source.parent) {
      let bucket = parentBuckets.get(source.parent);
      if (!bucket) { bucket = []; parentBuckets.set(source.parent, bucket); }
      bucket.push(source);
      return;
    }
    const proxy = new THREE.Mesh(cloth ? source.geometry.clone() : source.geometry, depth);
    if (!source.geometry.boundingSphere) source.geometry.computeBoundingSphere();
    proxy.boundingSphere = source.geometry.boundingSphere.clone();
    proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
    casters.add(proxy);
    members.push({ source, proxy, cloth, actor: null, batched: null });
  });
  if (staticEntries.length) {
    const mergedGeo = mergeDepthGeometries(staticEntries);
    const proxy = new THREE.Mesh(mergedGeo, depth);
    proxy.boundingSphere = mergedGeo.boundingSphere.clone();
    proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
    casters.add(proxy);
    members.push({ source: model, proxy, cloth: false, actor: null, batched: 'static' });
  }
  const parentInv = new THREE.Matrix4();
  for (const [parent, sources] of parentBuckets) {
    if (sources.length > 1) {
      parentInv.copy(parent.matrixWorld).invert();
      const mergedGeo = mergeDepthGeometries(sources.map(s => ({
        geo: s.geometry,
        matrix: new THREE.Matrix4().multiplyMatrices(parentInv, s.matrixWorld)
      })));
      const proxy = new THREE.Mesh(mergedGeo, depth);
      proxy.boundingSphere = mergedGeo.boundingSphere.clone();
      proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
      casters.add(proxy);
      members.push({ source: parent, proxy, cloth: false, actor: null, batched: sources });
    } else {
      const source = sources[0];
      const proxy = new THREE.Mesh(source.geometry, depth);
      if (!source.geometry.boundingSphere) source.geometry.computeBoundingSphere();
      proxy.boundingSphere = source.geometry.boundingSphere.clone();
      proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
      casters.add(proxy);
      members.push({ source, proxy, cloth: false, actor: null, batched: null });
    }
  }

  const actors = people ? Array.from(people.values(), p => ({ root: p?.root, inside: false, posing: false })).filter(a => a.root) : [];
  const boneSet = new Set();
  for (const actor of actors) {
    actor.root.traverse(source => {
      if (!source.isMesh || source.isInstancedMesh || source.material?.transparent) return;
      const proxy = source.isSkinnedMesh
        ? new THREE.SkinnedMesh(source.geometry, skinDepth)
        : new THREE.Mesh(source.geometry, depth);
      if (source.isSkinnedMesh) {
        proxy.skeleton = source.skeleton;
        proxy.bindMatrix.copy(source.bindMatrix);
        for (const bone of source.skeleton.bones) {
          if (!boneSet.has(bone)) { boneSet.add(bone); bones.push({ bone, actor }); }
        }
      }
      proxy.matrixAutoUpdate = proxy.matrixWorldAutoUpdate = false;
      proxy.frustumCulled = false;
      proxy.visible = false;
      casters.add(proxy);
      members.push({ source, proxy, cloth: false, actor, batched: null });
    });
  }
  stats.interiorCasterDraws = casters.children.length;

  // Single-source-of-truth caster revision: sync meshes & actor skeletons once per check,
  // then every active light slot compares its cached revision in O(1).
  const casterChecks = members.map(() => ({ matrix: new THREE.Matrix4(), version: -1, on: false }));
  const boneChecks = bones.map(() => new THREE.Matrix4());
  let sceneRev = 0, nextCasterCheck = 0;

  // Slot bookkeeping: each slot owns a dedicated atlas row (in tier 0 all 8 rows are usable;
  // in tier 1 progressive mode row 7 is reserved as an atomic scratch row so slots 0..6 never sample half-rendered faces).
  const slots = slotVecs.map((uniform, i) => ({
    index: i, uniform, row: i, light: null, name: null, pos: new THREE.Vector3(),
    rev: -1, dirty: true
  }));

  let job = null, scratchRow = ROWS - 1, rrCursor = 0, primaryLamp = null, oldSize = 0, active = false;
  let lastDoor = fireDoor?.k, doorSettlesAt = 0;
  const location = new THREE.Vector3(), actorPos = new THREE.Vector3();

  function rankLamps(limit) {
    const scored = [];
    const camRoom = roomOf(camera.position);
    for (const lamp of lamps) {
      if (!lamp.light.intensity || !shown(lamp.light)) continue;
      lamp.light.getWorldPosition(location);
      if (lamp.movable && (Math.abs(location.x) > 1.85 || Math.abs(location.z) > 1.85 || location.y > 4.2)) continue;
      const isWallFocus = lamp.name === 'wall_lamp' && camRoom === 0;
      const weight = (roomOf(location) === camRoom ? 2.2 : 1.0)
        * (lamp === primaryLamp ? 1.35 : 1.0)
        * (isWallFocus ? 1.5 : 1.0);
      const score = (roomOf(location) === camRoom ? 100 : 0) + weight * lamp.light.intensity / (.6 + location.distanceToSquared(camera.position));
      scored.push({ lamp, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(s => s.lamp);
  }

  function invalidate() {
    job = null;
    for (let i = 0; i < slots.length; i++) {
      slots[i].row = i;
      slots[i].rev = -1;
      slots[i].dirty = true;
      slots[i].uniform.w = -1;
    }
    scratchRow = ROWS - 1;
    rrCursor = 0;
    nextCasterCheck = 0;
  }

  function syncCasters(now, force, warm, fullQuality) {
    if (!force && !warm && now < nextCasterCheck) return false;
    nextCasterCheck = now + 140;
    for (const actor of actors) {
      actor.posing = false;
      actor.root.getWorldPosition(actorPos);
      actor.inside = shown(actor.root) && Math.abs(actorPos.x) < 2.15 && Math.abs(actorPos.z) < 2.15 && actorPos.y < 4.35;
      if (actor.inside || warm) actor.root.updateWorldMatrix(true, true);
    }
    let changed = false, geomChanged = false;
    const hidden = cameraHiddenNoren?.();
    for (let i = 0; i < members.length; i++) {
      const { source, proxy, cloth, actor, batched } = members[i], state = casterChecks[i];
      let on;
      if (actor) {
        on = actor.inside && shown(source) && source.material.visible;
      } else if (batched === 'static') {
        on = shown(source, hidden);
      } else if (batched) {
        on = shown(source, hidden) && batched.some(s => s.visible && s.material.visible && (s.layers.isEnabled(0) || s.layers.isEnabled(5)));
      } else {
        on = shown(source, hidden) && source.material.visible && (source.layers.isEnabled(0) || source.layers.isEnabled(5));
      }
      if (on) source.updateWorldMatrix(true, false);
      const version = batched ? 0 : source.geometry.attributes.position.version;
      if (state.on !== on || (on && (!state.matrix.equals(source.matrixWorld) || state.version !== version))) {
        changed = true;
        if (!actor) geomChanged = true;
        stats.interiorChangedCaster = actor ? 'person' : (source.parent?.name || source.name);
      }
      state.on = proxy.visible = on;
      if (on) {
        state.matrix.copy(source.matrixWorld);
        proxy.matrixWorld.copy(state.matrix);
        if (!batched && source.isSkinnedMesh) {
          actor.posing = true;
          proxy.bindMode = source.bindMode;
          proxy.bindMatrix.copy(source.bindMatrix);
          proxy.bindMatrixInverse.copy(source.bindMatrixInverse);
        }
        if (cloth && proxy.userData.positionVersion !== version) {
          const pos = proxy.geometry.attributes.position;
          pos.copyArray(source.geometry.attributes.position.array);
          pos.needsUpdate = true;
          proxy.userData.positionVersion = version;
        }
        state.version = version;
      }
    }
    for (let i = 0; i < bones.length; i++) {
      const { bone, actor } = bones[i];
      if (!actor.posing) continue;
      if (matMoved(boneChecks[i], bone.matrixWorld, 0.045)) {
        boneChecks[i].copy(bone.matrixWorld);
        changed = true;
        stats.interiorChangedCaster = 'person';
      }
    }
    if (changed) {
      sceneRev++;
      if (fullQuality && geomChanged) nextCasterCheck = 0;
    }
    return changed;
  }

  function prepare(slot, light, fullQuality) {
    light.getWorldPosition(location);
    const relocated = slot.light !== light || slot.pos.distanceToSquared(location) > 1e-6;
    const needsRender = slot.dirty || relocated || slot.rev !== sceneRev;
    if (!needsRender) return false;
    slot.pos.copy(location);
    slot.light = light;
    slot.dirty = false;
    slot.rev = sceneRev;
    const targetRow = fullQuality ? slot.row : scratchRow;
    const previousRow = (!relocated && !fullQuality && slot.index > 0) ? slot.uniform.w : (fullQuality ? slot.row : -1);
    slot.uniform.set(location.x, location.y, location.z, previousRow);
    job = { slot, face: 0, row: targetRow, swapScratch: !fullQuality };
    origin.value.copy(location);
    return true;
  }

  function face(size) {
    const { slot, row } = job, i = job.face++;
    eye.position.copy(slot.pos); eye.up.fromArray(ups[i]);
    eye.lookAt(aim.fromArray(axes[i]).add(eye.position));
    target.viewport.set(i * FACE, row * FACE, size, size);
    target.scissor.copy(target.viewport);
    renderer.setRenderTarget(target);
    renderer.render(casters, eye);
    stats.interiorFaces++;
    if (job.face === 6) {
      if (job.swapScratch) {
        const prevRow = slot.row;
        slot.row = row;
        scratchRow = prevRow;
      }
      slot.uniform.w = slot.row;
      job = null;
    }
  }

  const opening = new THREE.Box3(new THREE.Vector3(-.55,0,1.78),new THREE.Vector3(.55,2.16,2.04));
  const portalFrustum = new THREE.Frustum(), portalMatrix = new THREE.Matrix4();
  function update(now, tier, force = false, warm = false, casterMotion = false) {
    const p = camera.position;
    uniforms.uStovePower.value = fire && shown(fire) ? fire.intensity : 0;
    const inside = Math.max(Math.abs(p.x), Math.abs(p.z)) < 1.95 && p.y < 4.4 - .72 * Math.abs(p.x);
    // Preserve the atlas across the threshold, including while looking back
    // from the porch. Fade to the analytic room masks only beyond the opening.
    let weight = inside || warm ? 1 : 0;
    if (!weight && p.z > 1.75 && model.visible) {
      const d = opening.distanceToPoint(p);
      weight = 1 - THREE.MathUtils.smoothstep(d,.55,1.35);
      if (d < 20 && toggles?.get('door_wood')?.k < 1) {
        camera.updateMatrixWorld();
        portalFrustum.setFromProjectionMatrix(portalMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
        if (portalFrustum.intersectsBox(opening)) weight = 1 - THREE.MathUtils.smoothstep(d,12,20);
      }
    }
    uniforms.uInteriorWeight.value = weight;
    if (weight > 0) contacts(now, force || warm);
    if (!weight || !model.visible) {
      if (active) invalidate();
      active = false;
      stats.interiorStoveReady = false;
      stats.interiorKey = null;
      stats.interiorActiveSlots = 0;
      return;
    }
    active = true;
    const size = tier === 0 ? FACE : FACE / 2;
    if (size !== oldSize) {
      invalidate();
      oldSize = size;
      uniforms.uInteriorFace.value = size;
      stats.interiorFaceSize = size;
    }
    const maxLampSlots = [ROWS - 1, ROWS - 2, 3, 2][tier];
    const ranked = rankLamps(maxLampSlots);
    primaryLamp = ranked[0] || null;
    const doorMoved = fireDoor && fireDoor.k !== lastDoor;
    if (doorMoved) {
      lastDoor = fireDoor.k;
      if (tier !== 0) doorSettlesAt = now + 80;
    }
    const stoveActive = fire && (fire.intensity > 0 || warm) && (tier === 0 || force || warm || now >= doorSettlesAt);

    // Preserve slot affinity for already-bound lamps so turning another lamp on/off does not thrash cached rows.
    const desired = new Array(ROWS).fill(null);
    desired[0] = stoveActive ? { name: 'stove_fire', light: fire } : null;
    const remaining = new Set(ranked);
    if (primaryLamp) {
      desired[1] = primaryLamp;
      remaining.delete(primaryLamp);
    }
    for (let s = 2; s <= maxLampSlots; s++) {
      const prev = slots[s].light;
      const match = [...remaining].find(x => x.light === prev);
      if (match) { desired[s] = match; remaining.delete(match); }
    }
    for (let s = 2; s <= maxLampSlots; s++) {
      if (!desired[s] && remaining.size) {
        const nextLamp = remaining.values().next().value;
        desired[s] = nextLamp;
        remaining.delete(nextLamp);
      }
    }

    if ((force || warm) && job) {
      job.slot.dirty = true;
      job.slot.rev = -1;
      job = null;
    }
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i], entry = desired[i];
      if (entry && slot.light === entry.light) { slot.name = entry.name; continue; }
      if (job?.slot === slot) job = null;
      slot.light = null;
      slot.name = entry ? entry.name : null;
      slot.dirty = true;
      slot.rev = -1;
      slot.uniform.w = -1;
    }

    const fullQuality = tier === 0;
    const checkNow = force || warm || (fullQuality && (doorMoved || (casterMotion && stats.interiorChangedCaster !== 'person')));
    const anySlotNeedsInit = desired.some((entry, i) => entry && slots[i].dirty);
    // Freeze caster poses while a multi-frame progressive job is mid-cube so all 6 faces match one instant.
    if (fullQuality || force || warm || !job) {
      syncCasters(now, checkNow || anySlotNeedsInit, warm, fullQuality);
    }

    const previous = renderer.getRenderTarget(), pending = renderer.shadowMap.needsUpdate;
    try {
      renderer.shadowMap.needsUpdate = false;
      if (fullQuality || force || warm) {
        for (let n = 0; n < slots.length; n++) {
          const entry = desired[n];
          if (entry && prepare(slots[n], entry.light, true)) {
            while (job) face(size);
          }
        }
      } else {
        if (!job) {
          // Priority 1: bootstrap any active slot that does not yet have a valid row (prevents starvation under tier 1 motion).
          // Priority 2: round-robin refresh stale slots so slot 0 never monopolizes progressive updates.
          let picked = -1;
          for (let k = 0; k < slots.length; k++) {
            const idx = (rrCursor + k) % slots.length;
            if (desired[idx] && slots[idx].uniform.w < 0 && prepare(slots[idx], desired[idx].light, false)) {
              picked = idx; break;
            }
          }
          if (picked < 0) {
            for (let k = 0; k < slots.length; k++) {
              const idx = (rrCursor + k) % slots.length;
              if (desired[idx] && prepare(slots[idx], desired[idx].light, false)) {
                picked = idx; break;
              }
            }
          }
          if (picked >= 0) rrCursor = (picked + 1) % slots.length;
        }
        if (job) face(size);
      }
    } finally {
      renderer.setRenderTarget(previous);
      renderer.shadowMap.needsUpdate = pending;
    }
    stats.interiorStoveReady = slots[0].uniform.w >= 0;
    stats.interiorKey = slots[1].uniform.w >= 0 ? primaryLamp?.name || null : null;
    stats.interiorActiveSlots = slots.reduce((acc, s) => acc + (s.uniform.w >= 0 ? 1 : 0), 0);
  }
  return { uniforms, stats, update, invalidate };
}
