import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash01(v) {
  const s = Math.sin(v * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

function loadTex(loader, path, { srgb = false, repeat = [1, 1], anisotropy = 8 } = {}) {
  const t = loader.load(path);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

// Keep every BufferGeometry strictly compatible before mergeGeometries (non-indexed, position+normal+uv+optional color).
function prepGeo(geo, withColor = false) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  if (withColor && !g.attributes.color) {
    const c = new Float32Array(n * 3);
    c.fill(1);
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(withColor && key === 'color')) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeSafe(list, withColor = false) {
  return mergeGeometries(list.map(g => prepGeo(g, withColor)), false);
}

function paintGeo(geo, r, g, b) {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = g;
    col[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

// High-detail organic shoreline granite boulder geometry (angular fractured Scandinavian rock silhouette).
function makeBoulderGeo(seed, detail = 2) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n1 = Math.sin(v.x * 2.4 + seed) * Math.cos(v.y * 2.1 - seed * 0.7) * Math.sin(v.z * 2.6 + seed * 1.3);
    const ridge = Math.abs(Math.sin(v.x * 3.8 - v.z * 2.9 + seed * 0.5)) * 0.16;
    const n2 = hash01(Math.round(v.x * 100) * 0.071 + Math.round(v.y * 100) * 0.033 + Math.round(v.z * 100) * 0.057 + seed);
    const flatBottom = v.y < -0.22 ? 0.76 : 1.0;
    const scale = (0.80 + 0.24 * n1 + ridge + 0.13 * (n2 - 0.5)) * flatBottom;
    p.setXYZ(i, v.x * scale, v.y * scale * 0.74, v.z * scale);
  }
  g.computeVertexNormals();
  return g;
}

// Shared custom shader enhancement for dock timber, pilings, boat & props:
// - Dark wet waterline band + subtle olive moss near lake level
// - Authentic damp Nordic wood sheen on top faces under cool overcast light
// - Local 2700K warm oil-lantern lighting (zero global PointLight slots)
// - Natural top-face snow accumulation synced with cover.uSnow (sheltered beneath cargo roof)
function enhanceDockMaterial(mat, key, sharedU, {
  waterline = 1.0,
  moss = 0.7,
  wetDark = 0.52,
  snowAmt = 1.0,
  wetRough = 0.20,
  deckGloss = 0.72,
  shelterMask = false,
} = {}) {
  const dkP1 = new THREE.Vector4(waterline, moss, 1.0 - wetDark, snowAmt);
  const dkP2 = new THREE.Vector4(wetRough, deckGloss, shelterMask ? 1.0 : 0.0, 0.0);
  mat.customProgramCacheKey = () => 'dock-b3v2-shared';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sharedU);
    sh.uniforms.uDkP1 = { value: dkP1 };
    sh.uniforms.uDkP2 = { value: dkP2 };
    sh.vertexShader = 'varying vec3 vDkW, vDkN;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec4 dkwp = vec4(transformed, 1.0);
        mat3 dknm = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          dkwp = instanceMatrix * dkwp;
          dknm = dknm * mat3(instanceMatrix);
        #endif
        vDkW = (modelMatrix * dkwp).xyz;
        vDkN = normalize(dknm * objectNormal);
      }`
    );
    sh.fragmentShader = `uniform float uWaterY, uSnow, uWet, uDockLanPow;
uniform vec3 uDockLanPos, uDockRoof;
uniform mat4 uDockInverse;
uniform vec2 uDockHalfSpan;
uniform float uDockSlope;
uniform vec4 uDkP1, uDkP2;
varying vec3 vDkW, vDkN;
float dkH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dkN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dkH(i), dkH(i + vec2(1.0, 0.0)), f.x), mix(dkH(i + vec2(0.0, 1.0)), dkH(i + vec2(1.0, 1.0)), f.x), f.y); }
` + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 dwn = normalize(vDkN);
        float hAbove = vDkW.y - uWaterY;
        float wn = dkN(vDkW.xz * 2.2 + vec2(vDkW.y * 3.1, 0.0));
        float wn2 = dkN(vDkW.xz * 0.55 + vec2(1.7, 4.3));
        float wetBand = uDkP1.x * (1.0 - smoothstep(-0.08, 0.44 + 0.14 * wn, hAbove));
        float dampPatch = smoothstep(0.35, 0.85, wn2) * mix(0.28, 0.62, uWet) * smoothstep(0.45, 0.9, dwn.y);
        diffuseColor.rgb *= mix(1.0, uDkP1.z, clamp(wetBand + dampPatch * 0.42, 0.0, 0.82));
        float mossZone = uDkP1.y * (1.0 - smoothstep(0.02, 0.28 + 0.12 * wn, abs(hAbove - 0.09))) * smoothstep(0.30, 0.76, wn) * (1.0 - smoothstep(0.15, 0.55, uSnow));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.068, 0.028), mossZone * 0.75);
        vec3 roofP = (uDockInverse * vec4(vDkW, 1.0)).xyz - uDockRoof;
        vec2 inside = 1.0 - smoothstep(uDockHalfSpan - 0.045, uDockHalfSpan + 0.045, abs(roofP.xz));
        float underRoof = uDkP2.z * inside.x * inside.y * step(roofP.y, roofP.z * uDockSlope);
        float snNoise = dkN(vDkW.xz * 5.2 + vDkW.y * 2.5);
        float snCap = uDkP1.w * (1.0 - underRoof * 0.92) * uSnow * smoothstep(0.46, 0.78, dwn.y + 0.18 * (snNoise - 0.5));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.80, 0.86), snCap * 0.88);
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        vec3 dwnR = normalize(vDkN);
        float hAboveR = vDkW.y - uWaterY;
        float wnR = dkN(vDkW.xz * 1.45);
        float wetBandR = uDkP1.x * (1.0 - smoothstep(-0.08, 0.42 + 0.12 * wnR, hAboveR));
        float deckSheen = uDkP2.y * smoothstep(0.55, 0.95, dwnR.y) * mix(0.42, 0.88, uWet) * (0.35 + 0.65 * wnR);
        roughnessFactor = mix(roughnessFactor, uDkP2.x, clamp(max(wetBandR * 0.88, deckSheen), 0.0, 0.90));
        roughnessFactor = mix(roughnessFactor, 0.88, uSnow * smoothstep(0.55, 0.85, dwnR.y));
      }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      {
        if (uDockLanPow > 0.005) {
          vec3 toLan = uDockLanPos - vDkW;
          float dist = length(toLan);
          float atten = 1.0 / (1.0 + 0.19 * dist * dist);
          float fade = 1.0 - smoothstep(7.5, 15.0, dist);
          vec3 lDir = toLan / max(dist, 0.05);
          vec3 wN = normalize(vDkN);
          float ndl = max(0.0, dot(wN, lDir) * 0.78 + 0.22);
          vec3 warmCol = vec3(1.0, 0.54, 0.17) * (uDockLanPow * atten * fade * 2.85);
          reflectedLight.directDiffuse += material.diffuseColor * warmCol * ndl;
          vec3 vDir = normalize(cameraPosition - vDkW);
          vec3 halfV = normalize(lDir + vDir);
          float specPow = mix(52.0, 10.0, material.roughness);
          float spec = pow(max(0.0, dot(wN, halfV)), specPow) * (1.0 - material.roughness * 0.70) * 0.68;
          reflectedLight.directSpecular += warmCol * spec * max(0.0, dot(wN, lDir));
        }
      }`);
  };
  return mat;
}

// Shoreline mossy granite boulder material: AI boulder PBR + vivid boreal olive moss + slick wet waterline + lantern spill.
function makeBoulderMaterial(texSet, sharedU) {
  const mat = new THREE.MeshStandardMaterial({
    map: texSet.diff,
    normalMap: texSet.nor,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: texSet.rough,
    roughness: 0.88,
    metalness: 0.02,
    color: 0xd8d5ce,
  });
  mat.customProgramCacheKey = () => 'dock-b3v2-boulder';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sharedU);
    sh.vertexShader = 'varying vec3 vBkW, vBkN;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec4 bkwp = vec4(transformed, 1.0);
        mat3 bknm = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          bkwp = instanceMatrix * bkwp;
          bknm = bknm * mat3(instanceMatrix);
        #endif
        vBkW = (modelMatrix * bkwp).xyz;
        vBkN = normalize(bknm * objectNormal);
      }`
    );
    sh.fragmentShader = `uniform float uWaterY, uSnow, uWet, uDockLanPow;
uniform vec3 uDockLanPos;
varying vec3 vBkW, vBkN;
float bkH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bkN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bkH(i), bkH(i + vec2(1.0, 0.0)), f.x), mix(bkH(i + vec2(0.0, 1.0)), bkH(i + vec2(1.0, 1.0)), f.x), f.y); }
` + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec3 n = normalize(vBkN);
        float hAbove = vBkW.y - uWaterY;
        float mn = 0.6 * bkN(vBkW.xz * 1.45 + vBkW.y * 1.1) + 0.4 * bkN(vBkW.xz * 3.8);
        float wetRim = 1.0 - smoothstep(-0.04, 0.30 + 0.10 * mn, hAbove);
        // Dark slick wet stone near lake water, richly contrasted weathered granite crown above
        diffuseColor.rgb *= mix(0.92, 0.24, clamp(wetRim + uWet * 0.26, 0.0, 0.82));
        // Natural boreal olive-moss cap on upper boulder faces (rich velvety dark moss contrast like S4!)
        float mossCap = smoothstep(0.34, 0.78, n.y + 0.26 * (mn - 0.5)) * smoothstep(0.22, 0.70, mn) * smoothstep(0.06, 0.24, hAbove) * (1.0 - smoothstep(0.12, 0.55, uSnow));
        vec3 mossCol = mix(vec3(0.048, 0.068, 0.024), vec3(0.105, 0.132, 0.044), mn);
        diffuseColor.rgb = mix(diffuseColor.rgb, mossCol, mossCap * 0.82);
        // Snow dusting in winter
        float snCap = uSnow * smoothstep(0.48, 0.82, n.y + 0.15 * (mn - 0.5)) * smoothstep(0.04, 0.18, hAbove);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.81, 0.87), snCap * 0.85);
      }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      {
        vec3 nR = normalize(vBkN);
        float hAboveR = vBkW.y - uWaterY;
        float wetRimR = 1.0 - smoothstep(-0.04, 0.28, hAboveR);
        roughnessFactor = mix(roughnessFactor, 0.13, wetRimR * 0.92);
        roughnessFactor = mix(roughnessFactor, 0.88, uSnow * smoothstep(0.5, 0.85, nR.y));
      }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      {
        if (uDockLanPow > 0.005) {
          vec3 toLan = uDockLanPos - vBkW;
          float dist = length(toLan);
          float atten = 1.0 / (1.0 + 0.22 * dist * dist);
          float fade = 1.0 - smoothstep(6.0, 15.0, dist);
          vec3 lDir = toLan / max(dist, 0.05);
          float ndl = max(0.0, dot(normalize(vBkN), lDir) * 0.75 + 0.25);
          reflectedLight.directDiffuse += material.diffuseColor * vec3(1.0, 0.50, 0.16) * (uDockLanPow * atten * fade * 1.9 * ndl);
        }
      }`);
  };
  return mat;
}

// Create soft warm glow sprite canvas for the dock storm lantern.
function makeLanternHalo() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  gr.addColorStop(0.0, 'rgba(255, 228, 160, 0.95)');
  gr.addColorStop(0.22, 'rgba(255, 168, 72, 0.48)');
  gr.addColorStop(0.55, 'rgba(220, 110, 35, 0.12)');
  gr.addColorStop(1.0, 'rgba(180, 75, 15, 0.0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({
    map: t,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    opacity: 0.75,
  });
}

/**
 * Build Option B3: Enlarged rugged L-shaped timber pier, minimal cargo rain-roof with warm lantern,
 * 6.8m Nordic transom-stern clinker workboat, and lush mossy-boulder/reed/fern shoreline transition.
 */
export function buildDockB3({
  scene,
  renderer,
  hqRequested,
  p0,
  d,
  ts,
  wy,
  DW,
  cover,
  shoreR,
  lakeInfo,
  OUTDOOR,
  WATER,
}) {
  const [lx, lz, lr] = lakeInfo;
  const R = makeRng(319);
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);

  const planksTex = {
    diff: loadTex(loader, 'textures/dock/planks_diff.jpg', { srgb: true, repeat: [1, 1], anisotropy: aniso }),
    nor: loadTex(loader, 'textures/dock/planks_nor.jpg', { srgb: false, repeat: [1, 1], anisotropy: aniso }),
    rough: loadTex(loader, 'textures/dock/planks_rough.jpg', { srgb: false, repeat: [1, 1], anisotropy: aniso }),
  };
  const boulderTex = {
    diff: loadTex(loader, 'textures/dock/boulder_diff.jpg', { srgb: true, repeat: [1.3, 1.3], anisotropy: aniso }),
    nor: loadTex(loader, 'textures/dock/boulder_nor.jpg', { srgb: false, repeat: [1.3, 1.3], anisotropy: aniso }),
    rough: loadTex(loader, 'textures/dock/boulder_rough.jpg', { srgb: false, repeat: [1.3, 1.3], anisotropy: aniso }),
  };
  const boatTex = {
    diff: loadTex(loader, 'textures/dock/boat_diff.jpg', { srgb: true, repeat: [1, 1], anisotropy: aniso }),
    nor: loadTex(loader, 'textures/dock/boat_nor.jpg', { srgb: false, repeat: [1, 1], anisotropy: aniso }),
    rough: loadTex(loader, 'textures/dock/boat_rough.jpg', { srgb: false, repeat: [1, 1], anisotropy: aniso }),
  };

  const dock = new THREE.Group();
  dock.name = 'dock';
  dock.position.set(p0.x + d.x * ts, 0, p0.y + d.y * ts);
  dock.rotation.y = -Math.atan2(d.y, d.x);

  const deckY = wy + 0.64;
  const stageY = wy + 0.28;

  const sharedU = {
    uWaterY: { value: wy },
    uSnow: cover.uSnow,
    uWet: cover.uWet,
    uDockLanPos: { value: new THREE.Vector3() },
    uDockLanPow: { value: 1.0 },
    uDockOrigin: { value: new THREE.Vector2(dock.position.x, dock.position.z) },
    uDockDir: { value: new THREE.Vector2(d.x, d.y) },
    uDockInverse: { value: new THREE.Matrix4() },
  };

  // Materials (vertexColors on planks gives authentic per-board weathering variation like B3!)
  const plankMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: planksTex.diff,
    normalMap: planksTex.nor,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: planksTex.rough,
    roughness: 0.80,
    metalness: 0.03,
    color: 0xf2eae0,
    vertexColors: true,
  }), 'planks', sharedU, { waterline: 0.85, moss: 0.45, wetDark: 0.36, snowAmt: 1.0, wetRough: 0.19, deckGloss: 0.78, shelterMask: true });

  const roofMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: planksTex.diff,
    normalMap: planksTex.nor,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: planksTex.rough,
    roughness: 0.86,
    metalness: 0.02,
    color: 0x827970,
    vertexColors: true,
  }), 'roof', sharedU, { waterline: 0.0, moss: 0.22, wetDark: 0.42, snowAmt: 1.0, wetRough: 0.24, deckGloss: 0.65, shelterMask: false });

  const logMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: DW.bark.map || planksTex.diff,
    normalMap: planksTex.nor,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: planksTex.rough,
    roughness: 0.90,
    metalness: 0.02,
    color: 0xa49483,
  }), 'logs', sharedU, { waterline: 1.0, moss: 0.98, wetDark: 0.56, snowAmt: 0.65, wetRough: 0.18, deckGloss: 0.35, shelterMask: true });

  const endMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: DW.end.map || planksTex.diff,
    roughness: 0.90,
    color: 0xb6a58f,
  }), 'end', sharedU, { waterline: 0.5, moss: 0.3, wetDark: 0.42, snowAmt: 0.95, wetRough: 0.32, deckGloss: 0.25, shelterMask: true });

  const ropeMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    color: 0x9b8667,
    roughness: 0.96,
    metalness: 0.0,
  }), 'rope', sharedU, { waterline: 0.6, moss: 0.1, wetDark: 0.38, snowAmt: 0.4, wetRough: 0.60, deckGloss: 0.10, shelterMask: true });

  const ironMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    color: 0x2a2724,
    roughness: 0.52,
    metalness: 0.72,
  }), 'iron', sharedU, { waterline: 0.4, moss: 0.0, wetDark: 0.25, snowAmt: 0.3, wetRough: 0.30, deckGloss: 0.20, shelterMask: true });

  const crateMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: planksTex.diff,
    normalMap: planksTex.nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: planksTex.rough,
    roughness: 0.86,
    color: 0xcab292,
  }), 'crates', sharedU, { waterline: 0.0, moss: 0.0, wetDark: 0.26, snowAmt: 0.7, wetRough: 0.42, deckGloss: 0.25, shelterMask: true });

  const tarpMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    color: 0x5c574b,
    roughness: 0.90,
    metalness: 0.0,
  }), 'tarp', sharedU, { waterline: 0.3, moss: 0.0, wetDark: 0.32, snowAmt: 0.5, wetRough: 0.42, deckGloss: 0.20, shelterMask: false });

  const boatHullMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: boatTex.diff,
    normalMap: boatTex.nor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: boatTex.rough,
    roughness: 0.80,
    metalness: 0.02,
    color: hqRequested ? 0xf1e8dc : 0xded0bc,
    side: THREE.DoubleSide,
  }), 'boat-hull', sharedU, { waterline: 1.0, moss: 0.55, wetDark: 0.48, snowAmt: 0.55, wetRough: 0.20, deckGloss: 0.45, shelterMask: false });

  const boatTrimMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: boatTex.diff,
    normalMap: boatTex.nor,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughness: 0.82,
    color: hqRequested ? 0xfff6e8 : 0xcab79e,
  }), 'boat-trim', sharedU, { waterline: 0.65, moss: 0.2, wetDark: 0.36, snowAmt: 0.75, wetRough: 0.26, deckGloss: 0.42, shelterMask: false });

  const oarMat = enhanceDockMaterial(new THREE.MeshStandardMaterial({
    map: planksTex.diff,
    roughness: 0.80,
    color: hqRequested ? 0xfff9e9 : 0xe8d9bc,
  }), 'oars', sharedU, { waterline: 0.0, moss: 0.0, wetDark: 0.20, snowAmt: 0.5, wetRough: 0.36, deckGloss: 0.32, shelterMask: false });

  if (hqRequested) {
    boatTrimMat.color.multiplyScalar(1.64);
    oarMat.color.multiplyScalar(1.92);
  }
  const boulderMat = makeBoulderMaterial(boulderTex, sharedU);

  const planks = [], logs = [], logCaps = [], roofGeos = [], crateGeos = [], ironGeos = [], ropeGeos = [];
  const up = new THREE.Vector3(0, 1, 0);

  const addLog = (a, b, r0, r1 = r0, seg = 9, withCap = false) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), v = B.clone().sub(A);
    const len = v.length();
    if (len < 0.01) return;
    const dir = v.clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
    const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, withCap);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 1.2, uv.getY(i) * (len * 0.45));
    g.applyQuaternion(q);
    g.translate((A.x + B.x) * 0.5, (A.y + B.y) * 0.5, (A.z + B.z) * 0.5);
    logs.push(g);
    if (withCap) {
      const cap = new THREE.CircleGeometry(r1 * 0.99, seg);
      cap.rotateX(-Math.PI / 2);
      cap.applyQuaternion(q);
      cap.translate(B.x, B.y, B.z);
      logCaps.push(cap);
    }
  };

  // Rough-sawn weathered plank with per-board randomized vertex color (weathered silver-grey to dark damp pine)
  const addPlank = (cx, cy, cz, lx, ly, lz, { rx = 0, ry = 0, rz = 0, isPatch = false, into = null } = {}) => {
    const g = new THREE.BoxGeometry(lx, ly, lz);
    const uv = g.attributes.uv;
    const strip = Math.floor(R() * 8) / 8;
    const uOff = R() * 0.6;
    const uScale = Math.max(0.28, Math.max(lx, lz) / 3.4);
    const vScale = Math.min(0.11, Math.min(lx, lz) / 2.6);
    const flip = R() < 0.5 ? 1 : -1;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      if (lz >= lx) uv.setXY(i, uOff + (flip > 0 ? v : 1 - v) * uScale, strip + u * vScale);
      else uv.setXY(i, uOff + (flip > 0 ? u : 1 - u) * uScale, strip + v * vScale);
    }
    if (rx) g.rotateX(rx);
    if (rz) g.rotateZ(rz);
    if (ry) g.rotateY(ry);
    g.translate(cx, cy, cz);
    // Individual board tone jitter (distinct weathered plank contrast like B3)
    const lum = isPatch ? (0.64 + R() * 0.18) : (0.78 + R() * 0.36);
    const warm = (R() - 0.5) * 0.12;
    paintGeo(g, lum * (1 + warm), lum, lum * (1 - warm * 0.8));
    if (into) into.push(g);
    else planks.push(g);
  };

  const addPostCoils = (px, pz, yTop, postR, turns = 4) => {
    for (let i = 0; i < turns; i++) {
      const t = new THREE.TorusGeometry(postR + 0.017, 0.019, 6, 14);
      t.rotateX(Math.PI / 2 + (R() - 0.5) * 0.08);
      t.rotateZ((R() - 0.5) * 0.08);
      t.translate(px, yTop - 0.14 - i * 0.036, pz);
      ropeGeos.push(t);
    }
  };

  // =========================================================================
  // 1. ENLARGED RUGGED L-SHAPED TIMBER PIER (OPTION B3)
  // =========================================================================
  const layDeckSection = (x0, x1, z0, z1, yTop, crosswise = true) => {
    const spanZ = z1 - z0, spanX = x1 - x0;
    if (crosswise) {
      for (let x = x0 + 0.14; x < x1 - 0.06;) {
        const w = 0.23 + R() * 0.09;
        const gap = 0.022 + R() * 0.018;
        const len = spanZ + (R() - 0.5) * 0.12;
        const zMid = (z0 + z1) * 0.5 + (R() - 0.5) * 0.05;
        if (len > 3.9) {
          const split = z0 + spanZ * (0.36 + R() * 0.28);
          const l1 = split - z0 - 0.015, l2 = z1 - split - 0.015;
          addPlank(x, yTop - 0.035 + (R() - 0.5) * 0.016, z0 + l1 * 0.5, w, 0.07, l1, {
            rx: (R() - 0.5) * 0.014, ry: (R() - 0.5) * 0.016, rz: (R() - 0.5) * 0.014, isPatch: R() < 0.24,
          });
          addPlank(x, yTop - 0.035 + (R() - 0.5) * 0.016, split + 0.015 + l2 * 0.5, w, 0.07, l2, {
            rx: (R() - 0.5) * 0.014, ry: (R() - 0.5) * 0.016, rz: (R() - 0.5) * 0.014, isPatch: R() < 0.24,
          });
        } else {
          addPlank(x, yTop - 0.035 + (R() - 0.5) * 0.016, zMid, w, 0.07, len, {
            rx: (R() - 0.5) * 0.014, ry: (R() - 0.5) * 0.016, rz: (R() - 0.5) * 0.014, isPatch: R() < 0.22,
          });
        }
        x += w + gap;
      }
    } else {
      for (let z = z0 + 0.14; z < z1 - 0.06;) {
        const w = 0.24 + R() * 0.08;
        const gap = 0.024 + R() * 0.016;
        const len = spanX + (R() - 0.5) * 0.10;
        addPlank((x0 + x1) * 0.5 + (R() - 0.5) * 0.04, yTop - 0.035 + (R() - 0.5) * 0.015, z, len, 0.07, w, {
          rx: (R() - 0.5) * 0.014, ry: (R() - 0.5) * 0.014, rz: (R() - 0.5) * 0.014, isPatch: R() < 0.24,
        });
        z += w + gap;
      }
    }
  };

  layDeckSection(-4.2, 5.2, -1.35, 1.35, deckY, true);
  layDeckSection(5.2, 14.6, -1.35, 2.25, deckY, true);
  layDeckSection(14.6, 19.6, -3.85, 2.25, deckY, false);

  const beamY = deckY - 0.15;
  for (const z of [-1.15, 0.0, 1.15]) addLog([-4.1, beamY, z], [19.4, beamY, z], 0.095, 0.092, 7);
  addLog([5.2, beamY, 2.02], [19.4, beamY, 2.02], 0.095, 0.092, 7);
  for (const z of [-2.45, -3.62]) addLog([14.6, beamY, z], [19.4, beamY, z], 0.095, 0.092, 7);

  const addPiling = (x, z, tallAbove = 0, rBase = 0.135) => {
    const r = rBase + (R() - 0.5) * 0.022;
    const tiltX = (R() - 0.5) * 0.05, tiltZ = (R() - 0.5) * 0.05;
    const topY = tallAbove > 0 ? deckY + tallAbove : deckY - 0.08;
    addLog([x - tiltX, wy - 2.1, z - tiltZ], [x + tiltX * 0.4, topY, z + tiltZ * 0.4], r * 1.12, r * 0.94, 9, tallAbove > 0);
  };

  const rowXs1 = [-3.9, -1.7, 0.6, 2.9, 5.2];
  for (let i = 0; i < rowXs1.length; i++) {
    const x = rowXs1[i];
    const tall = i === 0 ? 0.46 : i === rowXs1.length - 1 ? 0.68 : 0.48 + R() * 0.12;
    addPiling(x, -1.28, tall, 0.13);
    addPiling(x, 1.28, tall, 0.13);
    addLog([x, beamY - 0.09, -1.32], [x, beamY - 0.09, 1.32], 0.085, 0.082, 7);
  }

  const rowXs2 = [7.6, 10.0, 12.4, 14.6];
  for (let i = 0; i < rowXs2.length; i++) {
    const x = rowXs2[i];
    addPiling(x, -1.28, i === 1 || i === 3 ? 0.62 : 0.0, 0.14);
    addPiling(x, 0.45, 0.0, 0.13);
    addPiling(x, 2.16, i === 0 || i === 2 || i === 3 ? 0.76 : 0.55, 0.15);
    addLog([x, beamY - 0.09, -1.32], [x, beamY - 0.09, 2.20], 0.09, 0.085, 7);
  }
  addPiling(5.25, 2.16, 0.84, 0.16);
  addLog([5.2, beamY - 0.09, 1.2], [5.2, beamY - 0.09, 2.20], 0.088, 0.085, 7);

  // Tuck outer end pilings cleanly beneath plank overhang (no floating beam overhang)
  const rowXs3 = [17.1, 19.4];
  for (let i = 0; i < rowXs3.length; i++) {
    const x = rowXs3[i];
    const zs = [-3.72, -1.9, 0.2, 2.12];
    for (let j = 0; j < zs.length; j++) {
      const z = zs[j];
      const isEdge = i === 1 && (j === 0 || j === 3);
      addPiling(x, z, isEdge ? 0.72 : 0.0, 0.145);
    }
    addLog([x, beamY - 0.09, -3.78], [x, beamY - 0.09, 2.18], 0.092, 0.088, 7);
  }
  addPiling(14.65, -3.72, 0.64, 0.145);
  addLog([14.6, beamY - 0.09, -3.78], [14.6, beamY - 0.09, -1.32], 0.09, 0.086, 7);

  // Low water-level boarding catwalk along inner berth (+Z side)
  for (const zc of [2.46, 2.72, 2.96]) {
    addPlank(9.5, stageY - 0.03, zc, 8.2, 0.06, 0.23, { rz: (R() - 0.5) * 0.008, isPatch: R() < 0.25 });
  }
  for (const x of [5.8, 8.2, 10.8, 13.3]) {
    addLog([x, wy - 1.9, 2.92], [x, stageY - 0.05, 2.92], 0.105, 0.092, 8);
    addLog([x, stageY - 0.09, 2.12], [x, stageY - 0.09, 3.02], 0.072, 0.070, 7);
  }
  addLog([5.6, stageY - 0.10, 2.84], [13.5, stageY - 0.10, 2.84], 0.068, 0.068, 7);

  // =========================================================================
  // 2. MINIMALIST CARGO RAIN-ROOF OVERHANG (OPTION B3)
  // =========================================================================
  const shX0 = 16.1, shX1 = 19.0, shZ0 = -3.40, shZ1 = -1.10;
  const hFront = 2.16, hBack = 1.72;
  const postTopZ1 = deckY + hFront, postTopZ0 = deckY + hBack;

  addLog([shX0, deckY - 0.05, shZ1], [shX0, postTopZ1, shZ1], 0.105, 0.095, 8);
  addLog([shX1, deckY - 0.05, shZ1], [shX1, postTopZ1, shZ1], 0.105, 0.095, 8);
  addLog([shX0, deckY - 0.05, shZ0], [shX0, postTopZ0, shZ0], 0.105, 0.095, 8);
  addLog([shX1, deckY - 0.05, shZ0], [shX1, postTopZ0, shZ0], 0.105, 0.095, 8);

  addLog([shX0 - 0.35, postTopZ1, shZ1], [shX1 + 0.35, postTopZ1, shZ1], 0.082, 0.078, 7);
  addLog([shX0 - 0.35, postTopZ0, shZ0], [shX1 + 0.35, postTopZ0, shZ0], 0.082, 0.078, 7);
  for (const [px, sx] of [[shX0, 1], [shX1, -1]]) {
    addLog([px, postTopZ1 - 0.56, shZ1], [px + sx * 0.54, postTopZ1 - 0.02, shZ1], 0.055, 0.052, 6);
    addLog([px, postTopZ0 - 0.48, shZ0], [px + sx * 0.48, postTopZ0 - 0.02, shZ0], 0.052, 0.050, 6);
    addLog([px, postTopZ1 - 0.48, shZ1], [px, postTopZ1 - 0.12, shZ1 - 0.45], 0.052, 0.050, 6);
  }

  const roofPitch = Math.atan2(hFront - hBack, shZ1 - shZ0);
  const roofSpanZ = (shZ1 - shZ0) / Math.cos(roofPitch) + 0.78;
  const roofCenterX = (shX0 + shX1) * 0.5;
  const roofCenterZ = (shZ0 + shZ1) * 0.5;
  const roofCenterY = deckY + (hFront + hBack) * 0.5 + 0.11;

  for (let i = 0; i < 6; i++) {
    const rx = shX0 - 0.15 + (i / 5) * (shX1 - shX0 + 0.30);
    const zA = shZ1 + 0.34, zB = shZ0 - 0.34;
    const yA = postTopZ1 + 0.04 + Math.tan(roofPitch) * 0.34;
    const yB = postTopZ0 + 0.04 - Math.tan(roofPitch) * 0.34;
    addLog([rx, yA, zA], [rx, yB, zB], 0.046, 0.044, 6);
  }
  const roofW = (shX1 - shX0) + 0.88;
  const nBoards = 10;
  for (let i = 0; i < nBoards; i++) {
    const t = (i + 0.5) / nBoards - 0.5;
    const localZ = t * roofSpanZ;
    const worldZ = roofCenterZ + localZ * Math.cos(roofPitch);
    const worldY = roofCenterY + localZ * Math.sin(roofPitch) + (i % 2) * 0.012;
    addPlank(roofCenterX + (R() - 0.5) * 0.05, worldY, worldZ, roofW + (R() - 0.5) * 0.08, 0.045, roofSpanZ / nBoards + 0.03, {
      rx: -roofPitch + (R() - 0.5) * 0.012,
      ry: (R() - 0.5) * 0.012,
      into: roofGeos,
    });
  }

  sharedU.uDockRoof = { value: new THREE.Vector3(roofCenterX, roofCenterY, roofCenterZ) };
  sharedU.uDockHalfSpan = { value: new THREE.Vector2(roofW / 2, roofSpanZ * Math.cos(roofPitch) / 2) };
  sharedU.uDockSlope = { value: Math.tan(roofPitch) };

  // =========================================================================
  // 3. CARGO PROPS (CRATES, BARREL, ROPE, LANTERN)
  // =========================================================================
  const addCrate = (cx, cz, sx, sy, sz, yaw = 0, baseY = deckY) => {
    const parts = [];
    parts.push(new THREE.BoxGeometry(sx - 0.04, sy - 0.04, sz - 0.04));
    const bt = 0.045;
    for (const dx of [-1, 1]) for (const dz of [-1, 1]) {
      parts.push(new THREE.BoxGeometry(bt, sy, bt).translate(dx * (sx * 0.5 - bt * 0.5), 0, dz * (sz * 0.5 - bt * 0.5)));
    }
    for (const dy of [-1, 1]) {
      for (const dz of [-1, 1]) parts.push(new THREE.BoxGeometry(sx, bt, bt).translate(0, dy * (sy * 0.5 - bt * 0.5), dz * (sz * 0.5 - bt * 0.5)));
      for (const dx of [-1, 1]) parts.push(new THREE.BoxGeometry(bt, bt, sz).translate(dx * (sx * 0.5 - bt * 0.5), dy * (sy * 0.5 - bt * 0.5), 0));
    }
    const diagLen = Math.hypot(sx - bt * 2, sy - bt * 2);
    const diagAng = Math.atan2(sy - bt * 2, sx - bt * 2);
    for (const dz of [-1, 1]) {
      parts.push(new THREE.BoxGeometry(diagLen, 0.05, 0.02).rotateZ(diagAng).translate(0, 0, dz * (sz * 0.5 - 0.015)));
    }
    const mg = mergeSafe(parts);
    mg.rotateY(yaw);
    mg.translate(cx, baseY + sy * 0.5, cz);
    crateGeos.push(mg);
  };

  addCrate(16.95, -2.30, 0.86, 0.62, 0.68, 0.14);
  addCrate(17.88, -2.36, 0.78, 0.56, 0.66, -0.09);
  addCrate(16.95, -2.30, 0.78, 0.52, 0.64, 0.14, deckY + 0.62);

  {
    const bx = 18.62, bz = -1.85, bh = 0.82;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, y = t * bh;
      const r = 0.24 + 0.055 * Math.sin(t * Math.PI);
      pts.push(new THREE.Vector2(r, y));
    }
    crateGeos.push(new THREE.LatheGeometry(pts, 14).translate(bx, deckY, bz));
    crateGeos.push(new THREE.CircleGeometry(0.24, 14).rotateX(-Math.PI / 2).translate(bx, deckY + bh - 0.02, bz));
    for (const fy of [0.14, 0.34, 0.64, 0.76]) {
      const r = 0.245 + 0.055 * Math.sin(fy / bh * Math.PI);
      ironGeos.push(new THREE.CylinderGeometry(r, r, 0.032, 14, 1, true).translate(bx, deckY + fy, bz));
    }
  }

  {
    const rx = 15.85, rz = -0.52;
    for (let i = 0; i < 6; i++) {
      const rr = 0.11 + i * 0.038;
      ropeGeos.push(new THREE.TorusGeometry(rr, 0.018, 6, 18).rotateX(Math.PI / 2).translate(rx, deckY + 0.018 + (i % 2) * 0.008, rz));
    }
  }

  // Hanging 2700K Storm Oil Lantern
  const lanX = 18.18, lanZ = shZ1 - 0.12, lanY = postTopZ1 - 0.42;
  const lanternAnchor = new THREE.Object3D();
  lanternAnchor.position.set(lanX, lanY, lanZ);
  dock.add(lanternAnchor);

  ironGeos.push(new THREE.CylinderGeometry(0.008, 0.008, 0.28, 6).translate(lanX, postTopZ1 - 0.14, lanZ));
  ironGeos.push(new THREE.ConeGeometry(0.115, 0.09, 10).translate(lanX, lanY + 0.145, lanZ));
  ironGeos.push(new THREE.CylinderGeometry(0.088, 0.10, 0.07, 10).translate(lanX, lanY - 0.125, lanZ));
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + 0.4;
    ironGeos.push(new THREE.CylinderGeometry(0.006, 0.006, 0.22, 5).translate(lanX + Math.cos(a) * 0.082, lanY, lanZ + Math.sin(a) * 0.082));
  }
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xffd28a,
    emissive: 0xff9d3b,
    emissiveIntensity: 3.4,
    roughness: 0.25,
    metalness: 0.0,
    transparent: true,
    opacity: 0.92,
  });
  glassMat.userData.lampGlass = true;
  const glassMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.060, 0.18, 12), glassMat);
  glassMesh.position.set(lanX, lanY, lanZ);
  glassMesh.name = 'dock_lantern_glass';
  dock.add(glassMesh);

  const flameMesh = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8).scale(0.85, 1.45, 0.85), new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
  flameMesh.position.set(lanX, lanY - 0.01, lanZ);
  dock.add(flameMesh);

  const haloSprite = new THREE.Sprite(makeLanternHalo());
  haloSprite.position.set(lanX, lanY, lanZ);
  haloSprite.scale.set(1.2, 1.2, 1.0);
  haloSprite.raycast = () => {}; // Halo glow never intercepts raycasts (prevents Sprite.raycast null-camera crash)
  dock.add(haloSprite);

  // =========================================================================
  // 4. LARGE 6.8M NORDIC CLINKER-BUILT TRANSOM WORKBOAT
  // =========================================================================
  const HL = 3.42, BM = 1.08, HT = 0.78, NST = 8, NU = 48, WATERLINE_LOCAL = 0.27, FLOOR_Y = 0.38;

  const hullAt = (u, v) => {
    const bowT = Math.max(0, u);
    const sternT = Math.max(0, -u);
    const keel = 0.06 + 0.20 * (bowT ** 3.2) + 0.14 * (sternT ** 2.6);
    const sheer = HT + 0.36 * (bowT ** 2.5) + 0.16 * (sternT ** 2.1);
    const y = keel + (sheer - keel) * v;
    let longW;
    if (u >= 0) longW = Math.pow(Math.max(0, 1 - Math.pow(u, 2.1)), 0.78);
    else longW = 0.46 + 0.54 * Math.pow(Math.max(0, 1 - Math.pow(-u, 2.2)), 0.82);
    const flare = Math.pow(Math.sin(Math.min(1, v) * Math.PI * 0.5), 0.62) * (0.92 + 0.14 * v);
    const xFlare = u * HL * (1 + (u > 0 ? 0.065 * v * (bowT ** 2.5) : 0.025 * v * (sternT ** 2)));
    return [xFlare, y, BM * longW * flare];
  };

  const widthAt = (u, yTarget) => {
    const p0 = hullAt(u, 0), p1 = hullAt(u, 1);
    const v = THREE.MathUtils.clamp((yTarget - p0[1]) / Math.max(0.05, p1[1] - p0[1]), 0, 1);
    return hullAt(u, v)[2];
  };

  const strakes = [], bTrim = [], bSeats = [], bOars = [], bTarp = [], bRope = [];

  for (const sg of [-1, 1]) {
    for (let i = 0; i < NST; i++) {
      const pos = [], uv = [], idx = [];
      for (let k = 0; k <= NU; k++) {
        const u = -1.0 + 2.0 * (k / NU);
        // Independent underside normals keep the 22 mm clinker lip crisp.
        for (const r of [-1, 0, 0, 1]) {
          const p = hullAt(u, (i + Math.max(0, r)) / NST);
          const lap = r === 0 ? 0.022 * Math.min(1, p[2] * 5.0, (1 + u) * 12) : 0.0;
          const py = Math.max(p[1], WATERLINE_LOCAL - 0.02);
          pos.push(p[0], py, sg * (p[2] + lap));
          uv.push((u + 1.0) * 1.45, (i + (r < 0 ? -0.045 : r * 0.85)) / NST);
        }
      }
      for (let k = 0; k < NU; k++) for (let face = i ? 0 : 1; face < 2; face++) {
        const a = k * 4 + face * 2, b = a + 1, c = a + 4, d2 = a + 5;
        if (sg > 0) idx.push(a, c, b, b, c, d2);
        else idx.push(a, b, c, b, d2, c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      strakes.push(g);
    }
  }

  // Transom stern + external rudder & tiller
  {
    const pos = [], uv = [], idx = [];
    const segV = 8;
    for (let i = 0; i <= segV; i++) {
      const v = i / segV, p = hullAt(-1.0, v), py = Math.max(p[1], WATERLINE_LOCAL - 0.02);
      pos.push(p[0], py, -p[2], p[0], py, p[2]);
      uv.push(0, v, 0.6, v);
    }
    for (let i = 0; i < segV; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    tg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    tg.setIndex(idx);
    tg.computeVertexNormals();
    strakes.push(tg);
    const topP = hullAt(-1.0, 1.0);
    bTrim.push(new THREE.BoxGeometry(0.09, 0.075, topP[2] * 2.04).translate(topP[0], topP[1] + 0.01, 0));

    const pBot = hullAt(-1.0, 0.1), rx = topP[0] - 0.04;
    bTrim.push(new THREE.BoxGeometry(0.34, 0.74, 0.06).translate(rx - 0.15, pBot[1] + 0.34, 0));
    bTrim.push(new THREE.BoxGeometry(0.09, 0.96, 0.08).translate(rx - 0.03, pBot[1] + 0.48, 0));
    bTrim.push(new THREE.CylinderGeometry(0.024, 0.032, 0.90, 7).rotateZ(Math.PI / 2 - 0.14).translate(rx + 0.38, topP[1] + 0.13, 0));
  }

  const addBoatTube = (pts, r, segs = 24, radSeg = 6, into = bTrim) => {
    into.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), segs, r, radSeg));
  };

  for (const sg of [-1, 1]) {
    const rail = [];
    for (let k = 0; k <= 34; k++) {
      const p = hullAt(-1.0 + 2.0 * (k / 34), 1.0);
      rail.push([p[0], p[1] + 0.016, sg * (p[2] + 0.022)]);
    }
    addBoatTube(rail, 0.042, 48, 6);
    for (const uLock of [-0.08, 0.24]) {
      const pl = hullAt(uLock, 1.0);
      bTrim.push(new THREE.BoxGeometry(0.16, 0.055, 0.05).translate(pl[0], pl[1] + 0.045, sg * pl[2]));
    }
  }
  {
    const st = [];
    for (let j = 0; j <= 10; j++) {
      const p = hullAt(1.0, j / 10);
      st.push([p[0] + 0.03, Math.max(p[1] + j * 0.012, WATERLINE_LOCAL - 0.01), 0]);
    }
    addBoatTube(st, 0.048, 14, 6);
  }

  for (let j = 0; j < 11; j++) {
    const u = -0.84 + (1.64 * j) / 10;
    const pts = [];
    for (let i = 0; i <= 7; i++) { const p = hullAt(u, 1 - i / 7); pts.push([p[0], Math.max(p[1], FLOOR_Y - 0.02) + 0.018, 0.94 * p[2]]); }
    for (let i = 1; i <= 7; i++) { const p = hullAt(u, i / 7); pts.push([p[0], Math.max(p[1], FLOOR_Y - 0.02) + 0.018, -0.94 * p[2]]); }
    addBoatTube(pts, 0.028, 22, 5);
  }

  // Solid opaque inner floorboard seal (+Y CCW winding — strictly visible from above, hides flat lake plane!)
  {
    const pos = [], uv = [], idx = [];
    for (let k = 0; k <= 28; k++) {
      const u = -0.97 + 1.91 * (k / 28), w = widthAt(u, FLOOR_Y) * 0.985;
      for (const s of [-1, 1]) { pos.push(u * HL, FLOOR_Y, s * w); uv.push((u + 1) * 1.4, s * 0.5 + 0.5); }
    }
    for (let k = 0; k < 28; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    fg.setIndex(idx);
    fg.computeVertexNormals();
    bSeats.push(fg);
    // Raised slatted wooden duckboards on top of sealed floor for crisp 3D planking lines from aerial views
    for (const zOff of [-0.52, -0.34, -0.17, 0.0, 0.17, 0.34, 0.52]) {
      const halfSpan = Math.max(0.45, (1.0 - Math.abs(zOff) * 0.85) * 2.65);
      bSeats.push(new THREE.BoxGeometry(halfSpan * 2.0, 0.036, 0.138).translate(-0.18, FLOOR_Y + 0.022, zOff));
    }
  }

  // Short wooden bow foredeck (+Y CCW winding!) + stern seat bench + 3 wide thwarts
  {
    const pos = [], uv = [], idx = [];
    const yDeck = HT + 0.14;
    for (let k = 0; k <= 8; k++) {
      const u = 0.66 + 0.32 * (k / 8), p = hullAt(u, 0.92);
      for (const s of [-1, 1]) { pos.push(p[0], Math.min(p[1], yDeck + (u - 0.66) * 0.45), s * p[2] * 0.97); uv.push((u - 0.66) * 2.5, s * 0.5 + 0.5); }
    }
    for (let k = 0; k < 8; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    dg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    dg.setIndex(idx);
    dg.computeVertexNormals();
    bSeats.push(dg);
  }
  for (const [u, bw, by] of [[-0.86, 0.42, 0.66], [-0.36, 0.30, 0.64], [0.12, 0.30, 0.65], [0.50, 0.28, 0.68]]) {
    const w = widthAt(u, by) * 2.0 * 0.96;
    bSeats.push(new THREE.BoxGeometry(bw, 0.048, w).translate(u * HL, by, 0));
  }

  const addOar = (x0, y0, z0, x1, y1, z1) => {
    const A = new THREE.Vector3(x0, y0, z0), B = new THREE.Vector3(x1, y1, z1);
    const v = B.clone().sub(A), len = v.length(), dir = v.clone().normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
    const shaft = new THREE.CylinderGeometry(0.025, 0.032, len, 7);
    shaft.applyQuaternion(q);
    shaft.translate((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    bOars.push(shaft);
    const blade = new THREE.BoxGeometry(0.16, 0.72, 0.018);
    blade.applyQuaternion(q);
    blade.translate(B.x + dir.x * 0.30, B.y + dir.y * 0.30, B.z + dir.z * 0.30);
    bOars.push(blade);
  };
  addOar(1.75, 0.738, 0.36, -1.55, 0.689, -0.32);
  for (const [x, seatTop] of [[-0.36 * HL, 0.664], [0.12 * HL, 0.674]]) {
    const z = -0.44 + (1.55 - x) * 0.62 / 3.27, h = 0.782 - seatTop;
    bSeats.push(new THREE.BoxGeometry(0.10, h, 0.105).translate(x, seatTop + h / 2, z));
  }
  addOar(1.55, 0.811, -0.44, -1.72, 0.811, 0.18);

  bTarp.push(new THREE.CylinderGeometry(0.18, 0.17, 0.94, 10).rotateZ(Math.PI / 2).rotateY(0.28).translate(-0.22, FLOOR_Y + 0.17, -0.18));
  bTarp.push(new THREE.BoxGeometry(0.54, 0.28, 0.44).rotateY(-0.18).translate(0.95, FLOOR_Y + 0.14, 0.14));
  for (let i = 0; i < 4; i++) {
    bRope.push(new THREE.TorusGeometry(0.11 + i * 0.032, 0.015, 5, 14).rotateX(Math.PI / 2).translate(-2.05, FLOOR_Y + 0.018, 0.18));
  }

  const boat = new THREE.Group();
  boat.name = 'boat';
  for (const [gs, mat] of [
    [strakes, boatHullMat],
    [bTrim, boatTrimMat],
    [bSeats, boatTrimMat],
    [bOars, oarMat],
    [bTarp, tarpMat],
    [bRope, ropeMat],
  ]) {
    const m = new THREE.Mesh(mergeSafe(gs), mat);
    m.castShadow = m.receiveShadow = true;
    boat.add(m);
  }

  // Natural angled mooring in inner L-berth so stern rudder & open hull read crisply like B3
  const boatLocalPos = new THREE.Vector3(10.35, wy - WATERLINE_LOCAL, 4.42);
  const boatLocalYaw = 0.14;
  const boatToDock = (bx, by, bz) => {
    const c = Math.cos(boatLocalYaw), s = Math.sin(boatLocalYaw);
    return new THREE.Vector3(
      boatLocalPos.x + bx * c + bz * s,
      boatLocalPos.y + by,
      boatLocalPos.z - bx * s + bz * c
    );
  };

  const moorings = [
    { px: 5.25, pz: 2.16, topY: deckY + 0.84, r: 0.15, bLocal: new THREE.Vector3(-HL * 0.90, HT + 0.14, -0.45), sag: 0.26 },
    { px: 14.6, pz: 2.16, topY: deckY + 0.76, r: 0.14, bLocal: new THREE.Vector3(HL * 0.94, HT + 0.34, 0.0), sag: 0.22 },
  ];
  for (const mr of moorings) {
    addPostCoils(mr.px, mr.pz, mr.topY, mr.r, 4);
  }
  addPostCoils(10.0, 2.16, deckY + 0.55, 0.14, 3);

  // Live catenary mooring rope builder: updates in-place as the boat gently heaves & rolls (zero per-frame GC).
  const ROPE_SEGS = 18, ROPE_SIDES = 6, ROPE_RAD = 0.019;
  function makeLiveRope(mat) {
    const verts = (ROPE_SEGS + 1) * ROPE_SIDES;
    const pos = new Float32Array(verts * 3);
    const nor = new Float32Array(verts * 3);
    const idx = [];
    for (let i = 0; i < ROPE_SEGS; i++) {
      for (let s = 0; s < ROPE_SIDES; s++) {
        const a = i * ROPE_SIDES + s;
        const b = i * ROPE_SIDES + ((s + 1) % ROPE_SIDES);
        const c = (i + 1) * ROPE_SIDES + s;
        const d = (i + 1) * ROPE_SIDES + ((s + 1) % ROPE_SIDES);
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  for (const [gs, mat, useCol] of [
    [planks, plankMat, true],
    [roofGeos, roofMat, true],
    [logs, logMat, false],
    [logCaps, endMat, false],
    [crateGeos, crateMat, false],
    [ironGeos, ironMat, false],
    [ropeGeos, ropeMat, false],
  ]) {
    if (!gs.length) continue;
    const mesh = new THREE.Mesh(mergeSafe(gs, useCol), mat);
    mesh.castShadow = mesh.receiveShadow = true;
    dock.add(mesh);
  }

  const liveRopes = moorings.map(mr => {
    const mesh = makeLiveRope(ropeMat);
    dock.add(mesh);
    return {
      mesh,
      aLocal: new THREE.Vector3(mr.px, mr.topY - 0.18, mr.pz),
      bLocal: mr.bLocal,
      sag: mr.sag,
    };
  });

  scene.add(dock);
  dock.updateMatrixWorld(true);
  const boatBasePos = boatLocalPos.clone().applyMatrix4(dock.matrixWorld);
  boatBasePos.y = wy - WATERLINE_LOCAL;
  const boatBaseYaw = dock.rotation.y + boatLocalYaw;
  boat.position.copy(boatBasePos);
  boat.rotation.y = boatBaseYaw;
  scene.add(boat);

  // =========================================================================
  // 5. SHORELINE OVERHAUL (SLOPING DAMP BANK + GRAND MOSSY GRANITE BOULDERS + REEDS + FERNS)
  // =========================================================================
  const shoreGroup = new THREE.Group();
  shoreGroup.name = 'dock_shore_overhaul';

  const dockToWorld = (lx0, ly0, lz0) => new THREE.Vector3(lx0, ly0, lz0).applyMatrix4(dock.matrixWorld);
  const lakeKAt = (wx, wz) => {
    const u = (wx - lx) / 1.35, v = -(wz - lz) / 0.85, a = Math.atan2(v, u);
    return Math.hypot(u, v) / (lr * shoreR(a));
  };

  const bGeos = [makeBoulderGeo(11, 2), makeBoulderGeo(29, 2), makeBoulderGeo(53, 2)];
  const bMatrices = [[], [], []];
  const bColors = [[], [], []];
  const dummy = new THREE.Object3D();
  const tmpCol = new THREE.Color();

  const pushBoulder = (wx, wyPos, wz, sx, sy, sz, yaw = R() * 6.28, rx = 0, rz = 0, tintHex = null, rng = R) => {
    const idx = Math.floor(rng() * 3);
    dummy.position.set(wx, wyPos, wz);
    dummy.rotation.set(rx, yaw, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    bMatrices[idx].push(dummy.matrix.clone());
    if (tintHex != null) tmpCol.setHex(tintHex);
    else tmpCol.setHSL(0.08 + rng() * 0.05, 0.05 + rng() * 0.08, 0.80 + rng() * 0.20, THREE.SRGBColorSpace);
    bColors[idx].push(tmpCol.clone());
  };

  // A. Rough stone threshold slabs meeting the cobblestone forest path at x = -4.4 .. -5.6
  for (const [lx0, lz0, sx, sy, sz, yaw] of [
    [-4.55, 0.0, 0.95, 0.24, 1.25, 0.06],
    [-4.62, -1.02, 0.78, 0.20, 0.88, -0.15],
    [-4.58, 1.02, 0.78, 0.21, 0.88, 0.22],
    [-5.45, -0.35, 0.72, 0.16, 0.82, -0.08],
    [-5.38, 0.56, 0.66, 0.15, 0.74, 0.31],
  ]) {
    const wp = dockToWorld(lx0, wy + 0.04, lz0);
    pushBoulder(wp.x, wy + 0.02, wp.z, sx, sy, sz, dock.rotation.y + yaw, 0, 0, 0xbab7b0);
  }

  // B. Monumental Nordic mossy granite boulder clusters along shore flanks & shallow cove (B3 scale!)
  const heroBoulders = [
    // Left shoreline headland (-Z, iconic big mossy boulders beside path & cove in B3!)
    [-5.2, -3.4, 1.85, 1.38, 1.55],
    [-3.8, -2.5, 1.05, 0.74, 0.96],
    [-1.6, -4.4, 2.25, 1.52, 1.88],
    [0.5, -5.2, 1.48, 0.96, 1.32],
    [-0.4, -3.1, 0.92, 0.62, 0.85],
    [2.4, -6.8, 2.35, 1.45, 1.92],
    [4.2, -8.5, 1.72, 1.05, 1.48],
    [1.8, -9.2, 1.25, 0.78, 1.12],
    [-6.4, -6.8, 2.05, 1.36, 1.72],
    [-8.2, -4.6, 1.65, 1.12, 1.40],
    // Right shoreline flank (+Z, foreground framing rocks & headland)
    [-4.5, 3.2, 1.75, 1.24, 1.50],
    [-2.7, 2.4, 0.98, 0.66, 0.88],
    [-1.4, 4.6, 1.95, 1.28, 1.65],
    [0.8, 6.0, 1.52, 0.92, 1.34],
    [2.4, 8.0, 2.10, 1.32, 1.75],
    [-4.2, 6.4, 1.60, 1.08, 1.38],
    [-7.0, 4.2, 1.85, 1.22, 1.52],
    // Half-submerged shallow water stepping boulders peeking through dark reflective lake
    [1.4, -2.6, 0.74, 0.44, 0.68],
    [3.2, -4.0, 0.96, 0.52, 0.82],
    [5.4, -5.8, 1.08, 0.58, 0.92],
    [7.2, -7.4, 0.88, 0.46, 0.78],
    [0.8, 3.2, 0.68, 0.40, 0.62],
    [2.7, 4.6, 0.84, 0.46, 0.74],
    [4.6, 6.4, 0.92, 0.48, 0.80],
  ];
  for (const [lx0, lz0, sx, sy, sz] of heroBoulders) {
    const wp = dockToWorld(lx0, wy, lz0);
    const k = lakeKAt(wp.x, wp.z);
    const sink = k < 1.0 ? -sy * 0.26 : -sy * 0.14;
    pushBoulder(wp.x, wy + sink, wp.z, sx, sy, sz, R() * 6.28, (R() - 0.5) * 0.20, (R() - 0.5) * 0.20);
  }

  // C. Natural scatter of wet shore cobbles & shallow-water stones (+/- 24m shore band)
  for (let i = 0; i < 210; i++) {
    const side = R() < 0.52 ? -1 : 1;
    const zOff = side * (1.8 + Math.pow(R(), 1.22) * 21.0);
    const xOff = -8.5 + R() * 16.5;
    // Keep clear of the pier footprint and boat berth (extended onto shore to x = -4.5)
    if (xOff > -4.5 && xOff < 20.5 && zOff > -4.2 && zOff < 6.4) continue;
    const wp = dockToWorld(xOff, wy, zOff);
    const k = lakeKAt(wp.x, wp.z);
    if (k < 0.90 || k > 1.12) continue;
    const isPebble = R() < 0.58;
    const sz = isPebble ? (0.15 + R() * 0.26) : (0.38 + R() * 0.65);
    const sy = sz * (0.45 + R() * 0.28);
    const yPos = k < 0.995 ? wy - sy * 0.34 : wy - sy * 0.18;
    pushBoulder(wp.x, yPos, wp.z, sz * (0.85 + R() * 0.5), sy, sz * (0.85 + R() * 0.5), R() * 6.28, (R() - 0.5) * 0.28, (R() - 0.5) * 0.28);
  }

  // Continue the broken granite outcrops inland behind the reeds. Reuse the three
  // existing instance batches and keep the seeded reed/fern layout unchanged.
  if (hqRequested) {
    const bankRng = makeRng(643);
    for (const [cx, cz] of [[-5, -19], [1, -24], [-6, -28], [5, -33], [-2, -37], [11, -42]]) {
      for (let j = 0; j < 4; j++) {
        const wp = dockToWorld(cx + (bankRng() - 0.5) * 3.8, wy, cz + (bankRng() - 0.5) * 2.4);
        const k = lakeKAt(wp.x, wp.z);
        if (k < 1.01 || k > 1.3) continue;
        const size = j === 0 ? 0.85 + 0.5 * bankRng() : 0.25 + 0.46 * bankRng();
        const height = size * (0.48 + 0.31 * bankRng());
        pushBoulder(wp.x, wy - 0.18 * height, wp.z, size, height, 0.78 * size,
          bankRng() * Math.PI, 0.26 * (bankRng() - 0.5), 0.26 * (bankRng() - 0.5), null, bankRng);
      }
    }
  }

  for (let idx = 0; idx < 3; idx++) {
    const mats = bMatrices[idx];
    if (!mats.length) continue;
    const im = new THREE.InstancedMesh(bGeos[idx], boulderMat, mats.length);
    im.name = `dock_boulders_${idx}`;
    for (let i = 0; i < mats.length; i++) {
      im.setMatrixAt(i, mats[i]);
      im.setColorAt(i, bColors[idx][i]);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = im.receiveShadow = true;
    shoreGroup.add(im);
  }

  // D. Organic 3-segment arching northern sedge/rush tufts with real blended normals (no flat triangular cards!)
  const makeBladeTuft = (nb, wBase, leanMin, leanMax, hMin, hMax) => {
    const g = new THREE.BufferGeometry();
    const tp = [], tc = [], tn = [];
    for (let b = 0; b < nb; b++) {
      const a = (b / nb) * Math.PI * 2 + hash01(b * 3.7) * 0.72;
      const lean = leanMin + (leanMax - leanMin) * hash01(b * 5.3);
      const h = hMin + (hMax - hMin) * hash01(b * 1.9);
      const w0 = wBase * (0.72 + 0.52 * hash01(b * 7.1));
      const offR = 0.02 + 0.09 * hash01(b * 11.3);
      const cx = Math.cos(a), sz = Math.sin(a);
      const sx = -sz, sZ = cx; // blade width axis
      const bx = cx * offR, bz = sz * offR;
      // 3-segment arching curve with natural droop near tip
      const p0x = bx, p0y = 0, p0z = bz;
      const p1x = bx + cx * lean * 0.22, p1y = h * 0.36, p1z = bz + sz * lean * 0.22;
      const p2x = bx + cx * lean * 0.58, p2y = h * 0.72, p2z = bz + sz * lean * 0.58;
      const p3x = bx + cx * lean * 1.05, p3y = h * 0.94, p3z = bz + sz * lean * 1.05;
      const w1 = w0 * 0.78, w2 = w0 * 0.44;
      const pushQuad = (ax, ay, az, wa, bx2, by2, bz2, wb, ca, cb, nx, ny, nz) => {
        tp.push(
          ax - sx * wa, ay, az - sZ * wa,  ax + sx * wa, ay, az + sZ * wa,  bx2 + sx * wb, by2, bz2 + sZ * wb,
          ax - sx * wa, ay, az - sZ * wa,  bx2 + sx * wb, by2, bz2 + sZ * wb,  bx2 - sx * wb, by2, bz2 - sZ * wb
        );
        tc.push(ca, ca, ca, ca, ca, ca, cb, cb, cb, ca, ca, ca, cb, cb, cb, cb, cb, cb);
        for (let v = 0; v < 6; v++) tn.push(nx, ny, nz);
      };
      // Blended outward+upward normals so light wraps naturally around each tuft
      const n1l = Math.hypot(cx * 0.65, 0.76, sz * 0.65);
      const n2l = Math.hypot(cx * 0.48, 0.88, sz * 0.48);
      pushQuad(p0x, p0y, p0z, w0, p1x, p1y, p1z, w1, 0.16, 0.46, cx * 0.65 / n1l, 0.76 / n1l, sz * 0.65 / n1l);
      pushQuad(p1x, p1y, p1z, w1, p2x, p2y, p2z, w2, 0.46, 0.80, cx * 0.48 / n2l, 0.88 / n2l, sz * 0.48 / n2l);
      tp.push(
        p2x - sx * w2, p2y, p2z - sZ * w2,  p2x + sx * w2, p2y, p2z + sZ * w2,  p3x, p3y, p3z
      );
      tc.push(0.80, 0.80, 0.80, 0.80, 0.80, 0.80, 1.0, 1.0, 1.0);
      for (let v = 0; v < 3; v++) tn.push(cx * 0.25, 0.96, sz * 0.25);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(tn, 3));
    return g;
  };

  const reedMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // Tall golden-brown water reeds
  const reedCenters = [
    [-2.4, -3.4, 2.4, 34],
    [0.2, -3.8, 2.8, 42],
    [2.8, -5.4, 3.2, 48],
    [5.0, -7.8, 3.6, 52],
    [-4.6, -5.6, 2.8, 32],
    [-2.6, 3.4, 2.4, 32],
    [-0.6, 4.8, 2.8, 38],
    [1.8, 6.6, 3.2, 44],
    [-4.0, 6.8, 2.8, 32],
  ];
  const reedList = [];
  for (const [cx, cz, rad, count] of reedCenters) {
    for (let i = 0; i < count; i++) {
      const ang = R() * Math.PI * 2, rr = Math.sqrt(R()) * rad;
      const lx0 = cx + Math.cos(ang) * rr, lz0 = cz + Math.sin(ang) * rr;
      if (lx0 > -4.5 && lx0 < 20.5 && lz0 > -4.0 && lz0 < 6.4) continue;
      const wp = dockToWorld(lx0, wy, lz0);
      const k = lakeKAt(wp.x, wp.z);
      if (k < 0.925 || k > 1.085) continue;
      const h = 0.78 + R() * 1.05;
      const w = h * (0.58 + R() * 0.35);
      reedList.push({ x: wp.x, z: wp.z, w, h });
    }
  }
  if (reedList.length) {
    const reedGeo = makeBladeTuft(8, 0.017, 0.16, 0.36, 0.34, 0.72);
    let reeds = reedGeo;
    if (hqRequested) {
      const stems = [reedGeo], rand = makeRng(975);
      for (let i = 0; i < 5; i++) {
        const a = i * 2.4, h = 0.65 + rand() * 0.37, lean = 0.06 + rand() * 0.18;
        const point = t => new THREE.Vector3(Math.cos(a) * (0.045 + t * lean), h * t, Math.sin(a) * (0.045 + t * lean));
        const stalk = (lo, hi, top, bottom, shade) => {
          const start = point(lo), end = point(hi), dir = end.clone().sub(start);
          const geo = new THREE.CylinderGeometry(top, bottom, dir.length(), 5, 1, true);
          geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()));
          geo.translate(...start.lerp(end, 0.5).toArray());
          stems.push(paintGeo(geo, shade, shade * 0.88, shade * 0.68));
        };
        stalk(0, 1, 0.004, 0.009, 1.4);
        if (i === 0) {
          stalk(0.87, 1, 0.024, 0.013, 2.3);
          stalk(1, 1.055, 0.002, 0.024, 2.7);
        }
        for (const t of [0.35, 0.64]) {
          const base = point(t), yaw = a + (t < 0.5 ? -1 : 1) * rand() * 2.4;
          const leaf = new THREE.BufferGeometry();
          leaf.setAttribute('position', new THREE.Float32BufferAttribute([
            0, 0, -0.006, 0, 0, 0.006, 0.11, 0.14, -0.018, 0.11, 0.15, 0.018,
            0.22, 0.17, -0.008, 0.22, 0.18, 0.012, 0.32, 0.12 - rand() * 0.17, 0.04,
          ], 3));
          leaf.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6]);
          leaf.computeVertexNormals();
          leaf.rotateY(yaw).translate(...base.toArray());
          stems.push(paintGeo(leaf, 1.28, 1.22, 0.93));
        }
      }
      reeds = mergeSafe(stems, true);
    }
    const reedIm = new THREE.InstancedMesh(reeds, reedMat, reedList.length);
    reedIm.name = 'dock_shore_reeds';
    for (let i = 0; i < reedList.length; i++) {
      const r = reedList[i];
      dummy.position.set(r.x, wy - 0.08, r.z);
      dummy.rotation.set((R() - 0.5) * 0.16, R() * 6.28, (R() - 0.5) * 0.16);
      dummy.scale.set(r.w, r.h, r.w);
      dummy.updateMatrix();
      reedIm.setMatrixAt(i, dummy.matrix);
      if (R() < 0.42) tmpCol.setHSL(0.21 + R() * 0.06, 0.26 + R() * 0.12, 0.16 + R() * 0.08, THREE.SRGBColorSpace);
      else tmpCol.setHSL(0.10 + R() * 0.04, 0.34 + R() * 0.12, 0.22 + R() * 0.09, THREE.SRGBColorSpace);
      reedIm.setColorAt(i, tmpCol);
    }
    reedIm.instanceMatrix.needsUpdate = true;
    if (reedIm.instanceColor) reedIm.instanceColor.needsUpdate = true;
    reedIm.receiveShadow = true;
    shoreGroup.add(reedIm);
  }

  // Low dark-green shore fern / sedge tufts nestled around the land-side boulders & path edge
  const fernList = [];
  for (let i = 0; i < 140; i++) {
    const side = R() < 0.5 ? -1 : 1;
    const lx0 = -9.5 + R() * 10.5;
    const lz0 = side * (1.7 + Math.pow(R(), 1.15) * 12.5);
    const wp = dockToWorld(lx0, wy, lz0);
    const k = lakeKAt(wp.x, wp.z);
    if (k < 1.005 || k > 1.15) continue;
    const s = 0.45 + R() * 0.65;
    fernList.push({ x: wp.x, z: wp.z, s });
  }
  if (fernList.length) {
    const fernIm = new THREE.InstancedMesh(makeBladeTuft(9, 0.075, 0.45, 0.82, 0.35, 0.65), reedMat, fernList.length);
    fernIm.name = 'dock_shore_ferns';
    for (let i = 0; i < fernList.length; i++) {
      const f = fernList[i];
      dummy.position.set(f.x, wy + 0.04, f.z);
      dummy.rotation.set((R() - 0.5) * 0.14, R() * 6.28, (R() - 0.5) * 0.14);
      dummy.scale.set(f.s, f.s * 0.85, f.s);
      dummy.updateMatrix();
      fernIm.setMatrixAt(i, dummy.matrix);
      tmpCol.setHSL(0.24 + R() * 0.07, 0.30 + R() * 0.14, 0.18 + R() * 0.09, THREE.SRGBColorSpace);
      fernIm.setColorAt(i, tmpCol);
    }
    fernIm.instanceMatrix.needsUpdate = true;
    if (fernIm.instanceColor) fernIm.instanceColor.needsUpdate = true;
    fernIm.receiveShadow = true;
    shoreGroup.add(fernIm);
  }

  scene.add(shoreGroup);

  WATER.dock = [dock.position.x, dock.position.z];
  WATER.dockDir = [d.x, d.y];
  WATER.dockLantern = { pos: sharedU.uDockLanPos, pow: sharedU.uDockLanPow };
  OUTDOOR.push(dock, boat, shoreGroup);

  // Calibrated B3 hero framing for Model Viewer ("Lake Dock / 码头"):
  // Frames cobblestone forest path entering on upper-left, mossy boulders & reeds on left cove,
  // rugged L-pier, 6.8m workboat in foreground berth, and lit cargo overhang on upper-right!
  const heroCamPos = dockToWorld(2.2, wy + 5.6, 15.8);
  const heroCamTgt = dockToWorld(9.8, wy + 1.05, 0.2);
  WATER.dockView = {
    pos: [heroCamPos.x, heroCamPos.y, heroCamPos.z],
    tgt: [heroCamTgt.x, heroCamTgt.y, heroCamTgt.z],
  };

  const dockInv = sharedU.uDockInverse.value;
  const rEndW = new THREE.Vector3(), rEndL = new THREE.Vector3();
  const rPt = new THREE.Vector3(), rNext = new THREE.Vector3(), rTan = new THREE.Vector3();
  const rSide = new THREE.Vector3(), rUp = new THREE.Vector3(), rWorldUp = new THREE.Vector3(0, 1, 0);
  const boatCurPos = new THREE.Vector3();
  let lastRopeT = -999;

  function update(nowSec, nightK = 0.3) {
    dock.updateMatrixWorld(false);
    sharedU.uDockOrigin.value.set(dock.position.x, dock.position.z);
    lanternAnchor.getWorldPosition(sharedU.uDockLanPos.value);
    dockInv.copy(dock.matrixWorld).invert();
    const flick = 1.0 + 0.055 * Math.sin(nowSec * 6.3) + 0.035 * Math.sin(nowSec * 14.7 + 1.1);
    const basePow = THREE.MathUtils.lerp(0.90, 1.65, THREE.MathUtils.clamp(nightK, 0, 1));
    sharedU.uDockLanPow.value = basePow * flick;
    glassMat.emissiveIntensity = (3.0 + 1.8 * nightK) * flick;
    haloSprite.material.opacity = THREE.MathUtils.clamp(0.45 + 0.42 * nightK, 0.35, 0.90) * flick;
    const hs = (1.1 + 0.45 * nightK) * (0.97 + 0.04 * flick);
    haloSprite.scale.set(hs, hs, 1.0);

    // Constrained Nordic lake micro-buoyancy (cm-scale heave + gentle pitch/roll synced with time)
    const heave = 0.015 * Math.sin(nowSec * 1.15) + 0.008 * Math.sin(nowSec * 1.92 + 1.3);
    const pitch = 0.0065 * Math.sin(nowSec * 0.94 + 0.6);
    const roll = 0.0135 * Math.sin(nowSec * 1.38 + 2.1) + 0.005 * Math.cos(nowSec * 2.15);
    const yawSway = 0.0035 * Math.sin(nowSec * 0.62);
    boatCurPos.copy(boatLocalPos).applyMatrix4(dock.matrixWorld);
    boat.position.set(boatCurPos.x, wy - WATERLINE_LOCAL + heave, boatCurPos.z);
    boat.rotation.set(pitch, dock.rotation.y + boatLocalYaw + yawSway, roll);

    // Update live catenary mooring ropes between dock bollards and moving boat tie-points
    if (Math.abs(nowSec - lastRopeT) > 0.025) {
      lastRopeT = nowSec;
      boat.updateMatrixWorld(true);
      for (const lr of liveRopes) {
        rEndW.copy(lr.bLocal).applyMatrix4(boat.matrixWorld);
        rEndL.copy(rEndW).applyMatrix4(dockInv);
        const posArr = lr.mesh.geometry.attributes.position.array;
        const norArr = lr.mesh.geometry.attributes.normal.array;
        const slack = Math.max(0.10, lr.sag - heave * 0.8);
        for (let i = 0; i <= ROPE_SEGS; i++) {
          const t = i / ROPE_SEGS;
          const sagY = 4.0 * t * (1.0 - t) * slack;
          rPt.lerpVectors(lr.aLocal, rEndL, t);
          rPt.y -= sagY;
          const t2 = Math.min(1.0, (i + 0.5) / ROPE_SEGS);
          rNext.lerpVectors(lr.aLocal, rEndL, t2);
          rNext.y -= 4.0 * t2 * (1.0 - t2) * slack;
          if (i === ROPE_SEGS) {
            const t0 = (i - 0.5) / ROPE_SEGS;
            rNext.lerpVectors(lr.aLocal, rEndL, t0);
            rNext.y -= 4.0 * t0 * (1.0 - t0) * slack;
            rTan.subVectors(rPt, rNext).normalize();
          } else {
            rTan.subVectors(rNext, rPt).normalize();
          }
          rSide.crossVectors(rTan, rWorldUp);
          if (rSide.lengthSq() < 1e-4) rSide.set(1, 0, 0);
          else rSide.normalize();
          rUp.crossVectors(rSide, rTan).normalize();
          for (let s = 0; s < ROPE_SIDES; s++) {
            const ang = (s / ROPE_SIDES) * Math.PI * 2;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const nx = rSide.x * ca + rUp.x * sa;
            const ny = rSide.y * ca + rUp.y * sa;
            const nz = rSide.z * ca + rUp.z * sa;
            const o = (i * ROPE_SIDES + s) * 3;
            posArr[o] = rPt.x + nx * ROPE_RAD;
            posArr[o + 1] = rPt.y + ny * ROPE_RAD;
            posArr[o + 2] = rPt.z + nz * ROPE_RAD;
            norArr[o] = nx;
            norArr[o + 1] = ny;
            norArr[o + 2] = nz;
          }
        }
        lr.mesh.geometry.attributes.position.needsUpdate = true;
        lr.mesh.geometry.attributes.normal.needsUpdate = true;
      }
    }
  }

  update(0, 0.3);
  return { dock, boat, shoreGroup, update, sharedU };
}
