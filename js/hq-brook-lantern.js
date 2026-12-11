import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { scene, camera, renderer } from './core.js';

const OUT_LAYER = 5;

function toNonIdx(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function makeRng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// High-detail wooden water wheel matching exact radius (0.70m) & 8-paddle angles of BROOK.wheel.
function buildDetailedWheelGeometry(r = 0.70) {
  const parts = [];
  const segs = 24;

  for (const side of [-0.185, 0.185]) {
    for (let i = 0; i < segs; i++) {
      const a = ((i + 0.5) / segs) * Math.PI * 2;
      const chord = 2 * (r - 0.045) * Math.sin(Math.PI / segs) * 1.03;
      const block = new THREE.BoxGeometry(0.058, 0.084, chord);
      block.translate(side, r - 0.045, 0);
      block.rotateX(a);
      parts.push(toNonIdx(block));
    }
    const innerRim = new THREE.TorusGeometry(r - 0.115, 0.022, 6, 24).rotateY(Math.PI / 2).translate(side, 0, 0);
    parts.push(toNonIdx(innerRim));
  }

  for (let j = 0; j < 8; j++) {
    const a = (j / 8) * Math.PI * 2;
    for (const py of [-0.072, 0.072]) {
      const plank = new THREE.BoxGeometry(0.41, 0.138, 0.036);
      plank.translate(0, r - 0.12 + py, 0);
      plank.rotateX(a);
      parts.push(toNonIdx(plank));
    }
    for (const s of [-0.155, 0.155]) {
      const gus = new THREE.BoxGeometry(0.032, 0.25, 0.058);
      gus.translate(s, r - 0.12, -0.015);
      gus.rotateX(a);
      parts.push(toNonIdx(gus));
    }
    for (const side of [-0.175, 0.175]) {
      const spoke = new THREE.BoxGeometry(0.048, r - 0.08, 0.054);
      spoke.translate(side, (r - 0.08) * 0.5, 0);
      spoke.rotateX(a + Math.PI / 8);
      parts.push(toNonIdx(spoke));
    }
  }

  parts.push(toNonIdx(new THREE.CylinderGeometry(0.118, 0.118, 0.48, 12).rotateZ(Math.PI / 2)));
  for (const s of [-0.21, 0.21]) {
    parts.push(toNonIdx(new THREE.CylinderGeometry(0.134, 0.134, 0.048, 12).rotateZ(Math.PI / 2).translate(s, 0, 0)));
  }

  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

// High-resolution 512x512 weathered wool blanket texture + soft woven normal map (zero blocky pixels!).
function makeWoolClothTextures() {
  const N = 512;
  const R = makeRng(613);
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');

  // Deep aged madder/oxblood wool base
  g.fillStyle = '#5a1915';
  g.fillRect(0, 0, N, N);

  // Soft painterly organic weathering, darkened damp creases & worn pale-taupe wool patches
  for (let i = 0; i < 90; i++) {
    const x = R() * N, y = R() * N, rad = 28 + R() * 95;
    const kind = R();
    const col = kind < 0.45 ? '30,8,7' : kind < 0.78 ? '115,34,26' : '150,126,112';
    const alpha = kind < 0.45 ? 0.24 : kind < 0.78 ? 0.18 : 0.16;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, `rgba(${col},${alpha})`);
    gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  // Fine woven herringbone/twill threads (1px soft lines -> crisp close-up fabric, never blocky!)
  for (let i = 0; i < N; i += 2) {
    const a1 = 0.06 + 0.06 * Math.sin(i * 0.17);
    g.strokeStyle = i % 4 === 0 ? `rgba(22,6,5,${a1 + 0.06})` : `rgba(175,85,68,${a1})`;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, i); g.lineTo(N, i); g.stroke();
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, N); g.stroke();
  }
  // Subtle dark worn plaid band near edges
  g.fillStyle = 'rgba(26,7,6,0.22)';
  g.fillRect(0, N * 0.16, N, 14);
  g.fillRect(0, N * 0.80, N, 14);
  g.fillRect(N * 0.18, 0, 12, N);
  g.fillRect(N * 0.78, 0, 12, N);

  const diffTex = new THREE.CanvasTexture(c);
  diffTex.colorSpace = THREE.SRGBColorSpace;
  diffTex.anisotropy = 8;
  diffTex.needsUpdate = true;
  return diffTex;
}

// Build a draped folded red wool cloth that CONFORMS EXACTLY to the crate lid + battens and
// hangs smoothly down over the front & right crate sides with natural gravity folds (ZERO floating or clipping!).
function buildCrateDrapedCloth(sx, topY, hs, cover, textures, envMap) {
  const tex = makeWoolClothTextures();

  // Crate top sits at topY + 0.030; battens run along X at z = -0.26 and z = +0.26 with top at topY + 0.070.
  // Place cloth spanning X in [sx - 0.04, sx + 0.48] (wrapping over right edge at sx + 0.44)
  // and Z in [-0.14, +0.46] (crossing front batten at z=0.26 and draping down the front wall past z=0.42!).
  const segX = 28, segZ = 34;
  const clothW = 0.46, clothL = 0.62;
  const geo = new THREE.PlaneGeometry(clothW, clothL, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  // Cloth local origin placed at (cx0, 0, cz0) in host local space
  const cx0 = sx + hs * 0.22;
  const cz0 = 0.16;
  const lidTop = topY + 0.032;
  const lidEdgeZ = 0.425;
  const lidEdgeX = sx + hs * 0.445;

  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    // Local offsets on the cloth sheet
    const lx = p.getX(i), lz = p.getZ(i);
    // Slight organic irregular cloth border
    const u = lx / (clothW * 0.5), v = lz / (clothL * 0.5);
    let wx = cx0 + lx + 0.012 * Math.sin(v * 5.2 + 0.6);
    let wz = cz0 + lz + 0.010 * Math.cos(u * 4.4 - 0.4);

    // Exact conforming surface height over crate lid + front batten (z in [0.22, 0.30], height +0.044) with generous clearance
    const overFrontBatten = Math.exp(-Math.pow((wz - 0.26) / 0.082, 2)) * 0.062;
    const overBackBatten = Math.exp(-Math.pow((wz + 0.26) / 0.082, 2)) * 0.062;
    const battenBump = Math.max(overFrontBatten, overBackBatten);

    // Natural pinched cloth folds running gently lengthwise along Z
    const foldWave = (0.015 * Math.sin(u * 9.5 + v * 1.4) + 0.008 * Math.cos(u * 17.0 - v * 2.2)) * (0.45 + 0.55 * (1 - Math.abs(u) * 0.5));
    let wy = lidTop + battenBump + 0.012 + Math.max(0, foldWave);

    // Smooth gravity drape down over front edge (wz > lidEdgeZ)
    if (wz > lidEdgeZ) {
      const drop = wz - lidEdgeZ;
      const rad = 0.028;
      if (drop < rad * Math.PI * 0.5) {
        const ang = drop / rad;
        wz = lidEdgeZ + Math.sin(ang) * rad;
        wy = wy - rad * (1 - Math.cos(ang));
      } else {
        const straight = drop - rad * Math.PI * 0.5;
        wz = lidEdgeZ + rad + 0.006 * Math.sin(u * 10.0) * Math.min(1, straight * 6);
        wy = wy - rad - straight * 1.15;
      }
    }
    // Smooth gravity drape down over right edge if overhanging
    const overRight = hs * (wx - lidEdgeX);
    if (overRight > 0) {
      const rad = 0.024;
      wx = lidEdgeX + hs * Math.min(overRight, rad);
      wy -= overRight * 1.05;
    }

    p.setXYZ(i, wx, wy, wz);
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.DoubleSide,
    envMap,
  });
  mat.envMapIntensity = scene.environmentIntensity;
  mat.customProgramCacheKey = () => 'hq-crate-cloth-v4';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = cover.uSnow;
    sh.uniforms.uClothNor = { value: textures.wood.nor_gl };
    sh.vertexShader = 'varying vec3 vCCW, vCCN;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCCW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vCCN = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = `uniform float uSnow;
uniform sampler2D uClothNor;
varying vec3 vCCW, vCCN;
float ccHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float ccN(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(ccHash(i),ccHash(i+vec2(1,0)),f.x),mix(ccHash(i+vec2(0,1)),ccHash(i+vec2(1,1)),f.x),f.y);}
` + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          // Heavy dead-matte weathered madder-red wool blanket: rich dark fold crevices + delicate fine frost rime
          // on highest ridges only (ZERO blotchy white marble or glossy plastic sheen!).
          vec2 uvC = vMapUv * 14.0;
          float micro = ccN(vMapUv * 68.0) * 0.65 + ccN(vMapUv * 140.0) * 0.35;
          float weave = 0.5 + 0.5 * sin(vMapUv.x * 240.0) * sin(vMapUv.y * 240.0);
          float up = clamp(normalize(vCCN).y, 0.0, 1.0);
          float foldAO = mix(0.54, 1.04, smoothstep(0.15, 0.88, up));
          diffuseColor.rgb *= vec3(0.84, 0.72, 0.68) * foldAO * (0.88 + 0.22 * weave);
          float rimDust = smoothstep(0.74, 0.97, up) * smoothstep(0.56, 0.90, micro) * smoothstep(0.25, 0.85, uSnow);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.78, 0.84), rimDust * 0.24);
        }`)
      .replace('#include <lights_physical_fragment>', `{
        vec3 cn = texture2D(uClothNor, vMapUv * 6.0).xyz * 2.0 - 1.0;
        vec3 cp = mat3(viewMatrix) * vec3(cn.x, 0.0, cn.y);
        normal = normalize(normal + 0.16 * (cp - normal * dot(normal, cp)));
        roughnessFactor = 0.98;
      }
      #include <lights_physical_fragment>
      // Crush dielectric F0 on wool fibers so close lantern never creates plastic highlights
      material.specularColor = vec3(0.008);
      material.specularF90 = 0.18;`);
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.noHL = true;
  mesh.raycast = () => {};
  mesh.layers.set(OUT_LAYER);
  return { mesh, mat };
}

// Fix brook_soil (the inner creek bank strip): bind outdoor sky probe envMap so it NEVER reflects bright warm
// indoor RoomEnvironment at night (which caused the glaring flat beige ribbon!), match surrounding terrain snow
// color & relief seamlessly across the outer edge, and add dark icy frozen slush right along the water lip.
// IMPORTANT: Never patch brook_bank (it shares ground.material / base_forest_leaves_02 which sits at 12 samplers!).
function enhanceBrookSoil(brookGroup, cover, textures, porch, envMap, exterior) {
  const forestFloor = brookGroup.getObjectByName('brook_bank').material;
  brookGroup.traverse(o => {
    if (!o.isMesh || !o.material) return;
    // Ensure ALL non-ground brook meshes (brook_soil, d2_rag, crate, wheel, etc.) use the sky envMap
    for (const mat of [].concat(o.material)) {
      if (mat?.isMeshStandardMaterial && o.name !== 'brook_water' && mat !== forestFloor && envMap && mat.envMap !== envMap) {
        mat.envMap = envMap;
        mat.envMapIntensity = scene.environmentIntensity;
        mat.needsUpdate = true;
        if (exterior) exterior.add(mat);
      }
    }
    if (o.name !== 'brook_soil' || o.material.userData?.hqSoilPatched) return;
    o.material.userData.hqSoilPatched = true;
    // Draw the same forest material underneath the silt. Its UVs, wetness, snow and
    // lighting then match the adjoining bank exactly at either irregular strip edge.
    const floor = new THREE.Mesh(o.geometry, forestFloor);
    floor.name = 'brook_soil_underlay';
    floor.userData.noHL = true;
    floor.receiveShadow = true;
    floor.layers.set(OUT_LAYER);
    floor.raycast = () => {};
    brookGroup.add(floor);
    const edge = o.geometry.getAttribute('aE'), ix = o.geometry.index.array;
    // Each strip triangle connects adjacent rows, even when the winding is reversed.
    const columns = Math.max(ix[0], ix[1], ix[2]) - Math.min(ix[0], ix[1], ix[2]);
    const fade = new Float32Array(edge.count);
    for (let start = 0; start < edge.count; start += columns) {
      for (let j = 0; j < columns; j++) {
        const lip = edge.getX(start + (j < columns / 2 ? 0 : columns - 1));
        fade[start + j] = (edge.getX(start + j) + 0.24) / (lip + 0.24);
      }
    }
    o.geometry.setAttribute('aSoilFade', new THREE.BufferAttribute(fade, 1));
    const mat = o.material;
    mat.transparent = true;
    mat.depthWrite = false;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;
    const prev = mat.onBeforeCompile;
    const prevKey = mat.customProgramCacheKey?.() || 'soil';
    mat.customProgramCacheKey = () => prevKey + ':hq-brook-soil-v6';
    mat.onBeforeCompile = function (sh, r) {
      if (prev) prev.call(this, sh, r);
      sh.uniforms.uSoilColor = { value: textures.mud.diff };
      sh.uniforms.uSoilNor = { value: textures.mud.nor_gl };
      sh.uniforms.uSoilRough = { value: textures.mud.rough };
      sh.uniforms.uSoilSnow = cover.uSnow;
      sh.uniforms.uSoilWet = cover.uWet;
      sh.vertexShader = 'attribute float aSoilFade; varying float vSoilFade; varying vec3 vBsW;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vBsW = transformed;
          vSoilFade = aSoilFade;`);
      sh.fragmentShader = `uniform sampler2D uSoilColor, uSoilNor, uSoilRough;
uniform float uSoilSnow, uSoilWet;
varying vec3 vBsW; varying float vSoilFade;
vec2 bsHalfUV(vec2 uv, float halfIdx) {
  vec2 f = fract(uv);
  return vec2((halfIdx + 0.0625 + f.x * 0.875) * 0.5, 0.0625 + f.y * 0.875);
}
vec2 bsHalfGrad(vec2 g) {
  vec2 s = g * vec2(0.4375, 0.875);
  float l = length(s);
  return l > 0.028 ? s * (0.028 / l) : s;
}
` + sh.fragmentShader
        .replace('#include <lights_physical_fragment>', `{
          // Match exact 2x1 Nordic forest floor UV tiling (left: wet needles/silt, right: cushion moss) so brook_soil continues the forest floor!
          mat2 sTurn = mat2(0.8, 0.6, -0.6, 0.8);
          mat2 sFine = mat2(0.28, -0.96, 0.96, 0.28);
          vec2 sUVraw = vBsW.xz / 1.55;
          vec2 sUV2raw = sTurn * sUVraw * 0.61 + vec2(0.31, 0.73);
          vec2 mUVraw = sFine * (vBsW.xz / 1.78) + vec2(0.19, 0.43);
          vec2 sUV = bsHalfUV(sUVraw, 0.0), sUV2 = bsHalfUV(sUV2raw, 0.0), mUV = bsHalfUV(mUVraw, 1.0);
          vec2 g1x = bsHalfGrad(dFdx(sUVraw)), g1y = bsHalfGrad(dFdy(sUVraw));
          vec2 g2x = bsHalfGrad(dFdx(sUV2raw)), g2y = bsHalfGrad(dFdy(sUV2raw));
          vec2 gmx = bsHalfGrad(dFdx(mUVraw)), gmy = bsHalfGrad(dFdy(mUVraw));
          float wSnow = smoothstep(0.15, 0.72, uSoilSnow);
          float nBreak = 0.5 + 0.5 * sin(vBsW.x * 2.1 + vBsW.z * 1.7) * cos(vBsW.z * 3.1 - vBsW.x * 2.3);
          float nFine = 0.5 + 0.5 * sin(vBsW.x * 7.4 - vBsW.z * 6.1) * cos(vBsW.z * 8.9 + vBsW.x * 5.3);
          float upperBlend = smoothstep(0.06 + 0.10 * nFine, 0.90 + 0.10 * nBreak, vSoilFade);
          diffuseColor.a *= 1.0 - upperBlend;
          float altW = mix(0.22, 0.60, nBreak);
          vec3 needScan = mix(textureGrad(uSoilColor, sUV, g1x, g1y).rgb, textureGrad(uSoilColor, sUV2, g2x, g2y).rgb, altW) * (0.86 + 0.28 * nBreak);
          vec3 mossScan = textureGrad(uSoilColor, mUV, gmx, gmy).rgb * (0.84 + 0.30 * nFine);
          vec3 sNorN = mix(textureGrad(uSoilNor, sUV, g1x, g1y).xyz * 2.0 - 1.0, textureGrad(uSoilNor, sUV2, g2x, g2y).xyz * 2.0 - 1.0, altW);
          vec3 sNorM = textureGrad(uSoilNor, mUV, gmx, gmy).xyz * 2.0 - 1.0;
          float sRN = mix(textureGrad(uSoilRough, sUV, g1x, g1y).r, textureGrad(uSoilRough, sUV2, g2x, g2y).r, altW);
          float sRM = textureGrad(uSoilRough, mUV, gmx, gmy).r;
          float waterEdge = 1.0 - smoothstep(-0.02, 0.14 + 0.12 * nBreak, vE);
          float bankMoss = smoothstep(0.22, 0.76, nBreak * 0.58 + nFine * 0.42) * smoothstep(0.08, 0.55, upperBlend) * (1.0 - waterEdge);
          vec3 sNor = mix(sNorN, sNorM, bankMoss);
          float sR = mix(sRN, sRM, bankMoss);
          // All-weather organic bank transition: dark wet silt/pebbles near water -> Nordic needle litter & cushion moss on upper bank.
          float dryK = 1.0 - wSnow;
          if (dryK > 0.001) {
            vec3 darkEarth = needScan * vec3(0.84, 0.77, 0.70);
            float bsMLuma = dot(mossScan, vec3(0.2126, 0.7152, 0.0722));
            vec3 mutedBsMoss = mix(vec3(bsMLuma), mossScan, 0.60);
            vec3 mossTone = mix(vec3(0.98, 0.88, 0.68), vec3(1.24, 0.94, 0.54), smoothstep(0.18, 0.85, nBreak * 0.65 + nFine * 0.35));
            vec3 deepMoss = mutedBsMoss * mossTone;
            vec3 forestMatch = mix(darkEarth, deepMoss, bankMoss);
            vec3 wetSilt = needScan * vec3(0.46, 0.41, 0.35) * 0.56;
            vec3 bankCol = mix(darkEarth * 0.78, wetSilt, waterEdge * 0.86);
            bankCol = mix(bankCol, forestMatch, upperBlend * 0.94);
            bankCol *= 1.0 - 0.30 * uSoilWet * (1.0 - 0.25 * waterEdge);
            diffuseColor.rgb = mix(diffuseColor.rgb, bankCol, dryK * 0.96);
          }
          // Match exact cool snow crest/trough modulation of wetGround so brook_soil blends invisibly into brook_bank!
          vec3 snowMatch = mix(vec3(0.80, 0.89, 1.02), vec3(1.12, 1.14, 1.17), smoothstep(0.18, 0.82, nBreak * 0.65 + sR * 0.35));
          diffuseColor.rgb *= mix(vec3(1.0), snowMatch, wSnow * (1.0 - waterEdge));
          vec3 wetSlush = mix(vec3(0.055, 0.068, 0.095), vec3(0.20, 0.25, 0.34), sR * nBreak);
          diffuseColor.rgb = mix(diffuseColor.rgb, wetSlush, waterEdge * wSnow * 0.82);
          vec3 sp = mat3(viewMatrix) * vec3(sNor.x * 0.62, 0.0, sNor.y * 0.62);
          normal = normalize(normal + 0.82 * (sp - normal * dot(normal, sp)));
          // Keep non-snow banks authentic matte/damp soil (0.50..0.90), NEVER glossy concrete!
          float wetSoilR = mix(0.76 + 0.16 * sR, 0.46 + 0.20 * sR, max(waterEdge * 0.75, uSoilWet * 0.55));
          roughnessFactor = mix(wetSoilR, mix(0.56 + 0.24 * sR, 0.24 + 0.18 * sR, waterEdge), wSnow);
        }
        #include <lights_physical_fragment>
        material.specularColor = mix(material.specularColor, vec3(0.036), smoothstep(0.15, 0.72, uSoilSnow));`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        // Suppress bright sky-probe grazing glare on tilted damp soil banks so they read as dark earth, not grey concrete.
        reflectedLight.indirectSpecular *= mix(0.26, 1.0, smoothstep(0.15, 0.72, uSoilSnow));`);
    };
    mat.needsUpdate = true;
  });
}

// Seat the stones on the actual bank triangles, including after a Day-3 world shift.
function addBrookEdgeRocks(brookGroup, rockGeo, cover, textures, envMap, exterior) {
  const brook = window.__brook;
  if (!rockGeo || !brook?.pts?.length || !brook.bed?.length || brookGroup.userData.hqEdgeRocks) return;
  const R = makeRng(307);

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.52,
    metalness: 0,
    envMap,
  });
  rockMat.customProgramCacheKey = () => 'hq-brook-shore-rock-v3';
  rockMat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = cover.uSnow;
    sh.uniforms.uRNor = { value: textures.mud.nor_gl };
    sh.vertexShader = 'varying vec3 vERW, vERN;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wp = instanceMatrix * vec4(transformed, 1.0);
        vERW = wp.xyz;
        vERN = inverseTransformDirection(transformedNormal, viewMatrix);`);
    sh.fragmentShader = 'uniform float uSnow;\nuniform sampler2D uRNor;\nvarying vec3 vERW, vERN;\n' + sh.fragmentShader
      .replace('#include <lights_physical_fragment>', `{
        vec3 n = normalize(vERN);
        vec2 erUV = fract(vERW.xz * 1.1);
        vec2 erAtlasUV = vec2((0.0625 + erUV.x * 0.875) * 0.5, 0.0625 + erUV.y * 0.875);
        vec2 erGx = dFdx(vERW.xz * 1.1) * vec2(0.4375, 0.875);
        vec2 erGy = dFdy(vERW.xz * 1.1) * vec2(0.4375, 0.875);
        vec3 dn = textureGrad(uRNor, erAtlasUV, clamp(erGx, -0.025, 0.025), clamp(erGy, -0.025, 0.025)).xyz * 2.0 - 1.0;
        float wetEdge = 1.0 - smoothstep(-0.1, 0.55, n.y);
        float mossCap = smoothstep(0.52, 0.88, n.y + 0.18 * dn.y) * smoothstep(0.25, 0.72, 0.5 + 0.5 * sin(vERW.x * 3.1 + vERW.z * 2.7)) * (1.0 - smoothstep(0.12, 0.55, uSnow));
        float snowCap = smoothstep(0.48, 0.86, n.y + 0.14 * dn.x) * smoothstep(0.18, 0.82, uSnow);
        vec3 baseCol = diffuseColor.rgb * (0.79 + 0.18 * dn.y - 0.19 * wetEdge);
        float erHue = 0.5 + 0.5 * sin(vERW.x * 2.1 - vERW.z * 1.8);
        vec3 erMoss = mix(vec3(0.098, 0.104, 0.056), vec3(0.152, 0.114, 0.048), erHue);
        baseCol = mix(baseCol, erMoss * (0.78 + 0.35 * dn.y), mossCap * 0.62);
        float erSnG = 0.5 + 0.5 * sin(vERW.x * 28.0 + vERW.z * 24.0) * cos(vERW.z * 32.0 - vERW.x * 20.0);
        diffuseColor.rgb = mix(baseCol, vec3(0.68, 0.73, 0.80) * (0.92 + 0.12 * erSnG), snowCap);
        vec3 rp = mat3(viewMatrix) * vec3(dn.x, 0.0, dn.y);
        normal = normalize(normal + mix(0.32, 0.56, snowCap) * (rp - normal * dot(normal, rp)));
        roughnessFactor = mix(mix(mix(0.56, 0.24, wetEdge), 0.86, mossCap), 0.88, snowCap);
      }
      #include <lights_physical_fragment>`);
  };
  if (exterior) exterior.add(rockMat);

  const pts = brook.pts, crossing = pts.findIndex(p => p[2] >= brook.sc);
  const im = new THREE.InstancedMesh(rockGeo, rockMat, 340);
  im.name = 'hq_brook_shore_stones';
  const stone = new THREE.Object3D(), tint = new THREE.Color();
  const colors = [0x474c50, 0x524d47, 0x5e5346, 0x3d4247, 0x625b52, 0x4b4642];
  const ray = new THREE.Raycaster();
  ray.layers.set(OUT_LAYER);
  ray.firstHitOnly = true;
  ray.ray.direction.set(0, -1, 0);
  brookGroup.updateWorldMatrix(true, true);
  let count = 0;
  for (const side of [-1, 1]) {
    // 60 rocky gravel pockets on each bank + 110 nested pebbles for authentic wet Nordic cobble edges.
    const extras = new Uint8Array(60);
    for (let i = 0; i < 110; i++) extras[Math.floor(R() * extras.length)]++;
    for (let j = 0; j < extras.length; j++) {
      const row = j < 26 ? 2 + (j + R()) / 26 * (pts.length - 10)
        : crossing - 22 + (j - 26 + R()) / 34 * 56;
      const offset = -0.22 + 1.05 * R();
      for (let k = 0; k <= extras[j]; k++) {
        if (count >= 340) break;
        const at = THREE.MathUtils.clamp(row + (k ? (R() - 0.5) * 1.55 : 0), 1, pts.length - 2);
        const i = Math.floor(at), f = at - i, a = pts[i], b = pts[i + 1];
        const along = col => THREE.MathUtils.lerp(a[col], b[col], f);
        const radius = k ? 0.055 + 0.115 * R() : 0.16 + 0.36 * R() ** 2;
        const edge = offset + (k ? (R() - 0.5) * 0.72 : 0);
        const d = side * (along(3) + (Math.abs(along(2) - brook.sc) < 1.5 ? Math.max(edge, radius) : edge));
        const x = along(0) + along(6) * d, z = along(1) - along(5) * d;
        brookGroup.localToWorld(ray.ray.origin.set(x, 32, z));
        const hit = ray.intersectObjects(brook.bed, false)[0];
        if (!hit) continue;
        stone.position.copy(brookGroup.worldToLocal(hit.point));
        const height = radius * (0.30 + 0.34 * R());
        stone.position.y -= height * (0.28 + 0.22 * R());
        stone.rotation.set((R() - 0.5) * 0.32, R() * Math.PI * 2, (R() - 0.5) * 0.25);
        stone.scale.set(radius * (1.0 + 0.38 * R()), height, radius * (0.66 + 0.42 * R()));
        stone.updateMatrix();
        im.setMatrixAt(count, stone.matrix);
        im.setColorAt(count++, tint.setHex(colors[Math.floor(R() * colors.length)]));
      }
    }
  }
  im.count = count;
  im.computeBoundingSphere();
  im.castShadow = false;
  im.receiveShadow = true;
  im.userData.noHL = true;
  im.raycast = () => {};
  im.layers.set(OUT_LAYER);
  brookGroup.add(im);
  brookGroup.userData.hqEdgeRocks = true;
}

// Build detailed individual-plank crate lid, battens, corner trim, iron bands, conforming red wool cloth & bank rocks.
function buildDetailedCrateOverlays(brookGroup, wheel, woodMat, cover, textures, porch, envMap, exterior, rockGeo) {
  const host = wheel.parent;
  if (!host || host.userData.hqBrookUpgraded) return false;
  host.userData.hqBrookUpgraded = true;

  // 1) Replace water wheel geometry with our detailed multi-part wheel & enable shadow casting!
  wheel.geometry = buildDetailedWheelGeometry(0.70);
  wheel.castShadow = true;
  wheel.receiveShadow = true;

  // 2) Blend the silt into the forest floor and embed stones along both banks.
  enhanceBrookSoil(brookGroup, cover, textures, porch, envMap, exterior);
  addBrookEdgeRocks(brookGroup, rockGeo, cover, textures, envMap, exterior);

  const staticMesh = host.children.find(c => c.isMesh && c !== wheel && c.material === wheel.material);
  if (!staticMesh) return true;
  staticMesh.castShadow = true;
  staticMesh.receiveShadow = true;

  const posAttr = staticMesh.geometry.attributes.position;
  let maxAbsX = 0, hs = 1;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    if (Math.abs(x) > maxAbsX) { maxAbsX = Math.abs(x); hs = Math.sign(x) || 1; }
  }
  const sx = hs * (maxAbsX - 0.44);
  let topY = -Infinity, botY = Infinity;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i);
    if (Math.abs(x - sx) < 0.48 && Math.abs(z) < 0.48) {
      if (y > topY) topY = y;
      if (y < botY) botY = y;
    }
  }
  if (!isFinite(topY)) return true;

  const crateParts = [];
  const ironParts = [];

  // Weathered planked lid boards with 9mm deep gaps & subtle uneven board thickness
  const nBoards = 6;
  const lidW = 0.88, lidD = 0.84;
  const bw = (lidW - (nBoards - 1) * 0.009) / nBoards;
  for (let i = 0; i < nBoards; i++) {
    const bx = sx - lidW * 0.5 + bw * 0.5 + i * (bw + 0.009);
    const tiltH = ((i % 2) - 0.5) * 0.005;
    const b = new THREE.BoxGeometry(bw, 0.036, lidD);
    b.translate(bx, topY + 0.012 + tiltH, 0);
    crateParts.push(toNonIdx(b));
  }
  // Two iconic weathered transverse battens across crate lid
  for (const bz of [-0.26, 0.26]) {
    const batten = new THREE.BoxGeometry(lidW + 0.03, 0.044, 0.078);
    batten.translate(sx, topY + 0.048, bz);
    crateParts.push(toNonIdx(batten));
    for (const nx of [-0.34, 0.0, 0.34]) {
      const nail = new THREE.CylinderGeometry(0.010, 0.010, 0.012, 6);
      nail.translate(sx + nx, topY + 0.072, bz);
      ironParts.push(toNonIdx(nail));
    }
  }
  const wallH = Math.max(0.45, topY - botY - 0.04);
  const wallMidY = topY - wallH * 0.5 - 0.02;
  for (const cx of [-0.36, 0.36]) {
    for (const cz of [-0.32, 0.32]) {
      const post = new THREE.BoxGeometry(0.068, wallH + 0.04, 0.068);
      post.translate(sx + cx, wallMidY, cz);
      crateParts.push(toNonIdx(post));
    }
  }
  const rows = 4;
  const rh = wallH / rows;
  for (let r = 0; r < rows; r++) {
    const ry = botY + (r + 0.5) * rh;
    for (const sz of [-0.325, 0.325]) {
      const slat = new THREE.BoxGeometry(0.72, rh - 0.014, 0.026);
      slat.translate(sx, ry, sz);
      crateParts.push(toNonIdx(slat));
    }
    for (const ex of [-0.365, 0.365]) {
      const slat = new THREE.BoxGeometry(0.026, rh - 0.014, 0.64);
      slat.translate(sx + ex, ry, 0);
      crateParts.push(toNonIdx(slat));
    }
  }
  const ay = wheel.position.y;
  const postX = hs * (Math.abs(sx) - 1.15);
  ironParts.push(toNonIdx(new THREE.BoxGeometry(0.16, 0.09, 0.16).translate(postX, ay + 0.02, 0)));
  ironParts.push(toNonIdx(new THREE.CylinderGeometry(0.062, 0.062, 0.20, 10).rotateZ(Math.PI / 2).translate(postX, ay, 0)));

  const crateMesh = new THREE.Mesh(mergeGeometries(crateParts, false), woodMat);
  crateMesh.name = 'hq_generator_crate';
  crateMesh.castShadow = true;
  crateMesh.receiveShadow = true;
  crateMesh.userData.noHL = true;
  crateMesh.raycast = () => {};
  crateMesh.layers.set(OUT_LAYER);
  host.add(crateMesh);

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x353436,
    roughness: 0.52,
    metalness: 0.72,
    envMap,
  });
  const ironMesh = new THREE.Mesh(mergeGeometries(ironParts, false), ironMat);
  ironMesh.name = 'hq_generator_iron';
  ironMesh.castShadow = true;
  ironMesh.receiveShadow = true;
  ironMesh.userData.noHL = true;
  ironMesh.raycast = () => {};
  ironMesh.layers.set(OUT_LAYER);
  host.add(ironMesh);
  if (exterior) exterior.add(ironMat);

  // 3) Conforming high-res draped wool cloth over the crate top-right & front wall
  const cloth = buildCrateDrapedCloth(sx, topY, hs, cover, textures, envMap);
  host.add(cloth.mesh);
  if (exterior) exterior.add(cloth.mat);

  // 4) Enable shadow casting on overhead power cable & build an exact-path shadow proxy from __brookWire.pts
  // so the 2048 spot shadow map ALWAYS rasterizes the foreground cable's crisp shadow across the snow!
  scene.traverse(o => {
    if (o.isMesh && o.geometry?.type === 'TubeGeometry') {
      o.castShadow = true;
    }
  });
  const wirePts = window.__brookWire?.pts;
  const proxyParts = [];
  if (wirePts && wirePts.length >= 2) {
    const spans = Math.min(wirePts.length - 1, 3);
    for (let i = 0; i < spans; i++) {
      const a = wirePts[i].clone(), b = wirePts[i + 1].clone();
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= Math.min(0.45, a.distanceTo(b) * 0.032);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      proxyParts.push(toNonIdx(new THREE.TubeGeometry(curve, 24, 0.026, 6, false)));
    }
  } else if (window.__brook?.wireA) {
    const wireStart = window.__brook.wireA.clone();
    const wireEnd = new THREE.Vector3(2.25, 2.75, 1.55);
    const mid = wireStart.clone().lerp(wireEnd, 0.5);
    mid.y -= 0.45;
    proxyParts.push(toNonIdx(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(wireStart, mid, wireEnd), 24, 0.026, 6, false)));
  }
  if (proxyParts.length) {
    const shadowWireMat = new THREE.MeshStandardMaterial({ color: 0x1a191a, roughness: 0.8, colorWrite: false, depthWrite: false });
    const shadowWire = new THREE.Mesh(mergeGeometries(proxyParts, false), shadowWireMat);
    shadowWire.name = 'hq_wire_shadow_proxy';
    shadowWire.castShadow = true;
    shadowWire.receiveShadow = false;
    shadowWire.raycast = () => {};
    shadowWire.layers.set(OUT_LAYER);
    brookGroup.updateWorldMatrix(true, false);
    shadowWire.applyMatrix4(brookGroup.matrixWorld.clone().invert());
    brookGroup.add(shadowWire);
  }

  return true;
}

// Enhance snowFx particles in desktop HQ: warm golden lantern illumination out to 8.2m + soft glowing bokeh flakes.
function enhanceSnowParticles(porch) {
  let patched = false;
  scene.traverse(o => {
    if (!o.isPoints || !o.material?.isShaderMaterial || !o.material.uniforms?.uLamp) return;
    if (o.material.userData?.hqSnowPatched) { patched = true; return; }
    o.material.userData.hqSnowPatched = true;
    const m = o.material;
    m.uniforms.uHqLanPos = porch.uLanternPos;
    m.uniforms.uHqLanPow = porch.uLanternPower;
    m.uniforms.uHqPorchPos = porch.uPorchPos;
    m.uniforms.uHqPorchPow = porch.uPorchPower;
    m.vertexShader = 'uniform vec3 uHqLanPos, uHqPorchPos;\nuniform float uHqLanPow, uHqPorchPow;\nvarying float vWarm, vFlakeSeed;\n' + m.vertexShader
      .replace('vL = vec3(0.0);', 'vL = vec3(0.0);\n        vWarm = 0.0;\n        vFlakeSeed = aSeed.w;')
      .replace(/\}\s*$/, `        if (uHqLanPow > 0.01) {
          float dl2 = distance(p, uHqLanPos);
          float q2 = clamp(1.0 - pow(dl2 / 8.5, 2.2), 0.0, 1.0);
          float glow = uHqLanPow * q2 * q2 / max(dl2 * dl2 * 0.36, 0.22);
          vL = max(vL, vec3(2.15, 1.24, 0.42) * glow);
          vWarm = max(vWarm, clamp(glow * 0.90, 0.0, 1.0));
        }
        if (uHqPorchPow > 0.01) {
          float dp2 = distance(p, uHqPorchPos);
          float qp2 = clamp(1.0 - pow(dp2 / 7.0, 2.2), 0.0, 1.0);
          float pg = uHqPorchPow * qp2 * qp2 / max(dp2 * dp2 * 0.55, 0.35);
          vL += vec3(1.25, 0.72, 0.26) * pg;
          vWarm = max(vWarm, clamp(pg * 0.65, 0.0, 1.0));
        }
        gl_PointSize = min(uScale * (0.022 + 0.020 * aSeed.w + 0.012 * vWarm) / max(d, 0.1), 15.0);
        vA *= smoothstep(0.7, 2.0, d);
      }`);
    m.fragmentShader = 'varying float vWarm, vFlakeSeed;\n' + m.fragmentShader
      .replace('a *= smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5));', `
        vec2 pc = gl_PointCoord - 0.5;
        float pr = length(pc);
        float core = smoothstep(0.50, 0.06, pr);
        float ang = atan(pc.y, pc.x) + vFlakeSeed * 6.283;
        float star = 0.85 + 0.32 * cos(ang * 6.0) * smoothstep(0.08, 0.32, pr);
        a *= core * mix(1.0, star, vWarm * 0.80) * (0.68 + 0.32 * vWarm);`);
    m.needsUpdate = true;
    patched = true;
  });
  return patched;
}

// Enhance handheld entry_lantern mesh: mark glass as lampGlass so interact.js caps emissive at 0.16 (never 2.5 white block!)
// and tint the glass warm translucent amber so the flickering candle flame glows clearly inside.
function enhanceHandheldLantern(layers) {
  const lan = layers?.get?.('entry_lantern');
  if (!lan || lan.userData.hqLanternPolished) return;
  lan.userData.hqLanternPolished = true;
  lan.traverse(o => {
    if (!o.isMesh || !o.material) return;
    const m = o.material;
    const n = m.name || '';
    if (/glass|globe|pane/i.test(n) || m.userData?.lampGlass || (m.transparent && m.opacity < 0.98) || (m.userData?.glow && !/flame|wick|bulb/i.test(n))) {
      m.userData.lampGlass = true;
      m.transparent = true;
      m.opacity = 0.24;
      m.roughness = 0.14;
      m.color?.setHex(0xd69648);
      if (m.emissive) { m.emissive.setHex(0xd47822); m.emissiveIntensity = Math.min(m.emissiveIntensity || 0.16, 0.18); }
      m.needsUpdate = true;
    } else if (/wax|candle/i.test(n)) {
      m.color?.setHex(0xc4a472);
      if (m.emissive) { m.emissive.setHex(0x884410); m.emissiveIntensity = 0.18; }
      m.needsUpdate = true;
    } else if (/flame|wick|bulb/i.test(n) && m.emissive) {
      m.emissive.setHex(0xffb444);
      m.emissiveIntensity = 1.85;
      m.needsUpdate = true;
    }
  });
}

// Create desktop HQ handheld lantern 2048 shadow-casting SpotLight (idle cost = 0!).
function createLanternShadowSystem(porch, cover, textures, envMap, exterior, layers, rockGeo) {
  const spot = new THREE.SpotLight(0xffa442, 0, 16.0, 1.34, 0.56, 1.50);
  spot.castShadow = true;
  spot.shadow.autoUpdate = false;
  spot.shadow.needsUpdate = false;
  spot.shadow.mapSize.set(2048, 2048);
  spot.shadow.camera.near = 0.22;
  spot.shadow.camera.far = 16.0;
  spot.shadow.bias = -0.00035;
  spot.shadow.normalBias = 0.010;
  spot.shadow.radius = 1.8;
  spot.layers.enableAll();
  scene.add(spot);
  scene.add(spot.target);

  const lastPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  const lastDir = new THREE.Vector3();
  const curDir = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  let brookDone = false;
  let snowDone = false;
  let shadowRenders = 0;

  enhanceHandheldLantern(layers);

  function update(outdoors, now, capture, warm) {
    if (!snowDone) snowDone = enhanceSnowParticles(porch);
    if (!brookDone && window.__brook?.wheel && window.__brook?.group) {
      brookDone = buildDetailedCrateOverlays(
        window.__brook.group,
        window.__brook.wheel,
        window.__brook.wheel.material,
        cover,
        textures,
        porch,
        envMap,
        exterior,
        rockGeo
      );
    }

    const lanPow = outdoors ? (porch.uLanternPower?.value ?? 0) : 0;
    if (lanPow > 0.02) {
      spot.position.copy(porch.uLanternPos.value);
      camera.getWorldDirection(curDir);
      targetPos.copy(spot.position).addScaledVector(curDir, 4.6);
      targetPos.y = Math.min(targetPos.y - 0.72, spot.position.y - 0.48);
      spot.target.position.copy(targetPos);
      spot.target.updateMatrixWorld();

      spot.intensity = Math.min(lanPow * 3.4, 14.5);

      const moved = spot.position.distanceToSquared(lastPos) > 0.0004 || curDir.angleTo(lastDir) > 0.015;
      if (moved || capture || warm) {
        lastPos.copy(spot.position);
        lastDir.copy(curDir);
        spot.shadow.needsUpdate = true;
        renderer.shadowMap.needsUpdate = true;
        shadowRenders++;
      }
    } else if (spot.intensity !== 0) {
      spot.intensity = 0;
      spot.shadow.needsUpdate = false;
      lastPos.set(Infinity, Infinity, Infinity);
    }
  }

  return {
    update,
    get stats() { return { lanternShadowActive: spot.intensity > 0, lanternShadowRenders: shadowRenders, brookHQ: brookDone }; },
  };
}

export { createLanternShadowSystem };
