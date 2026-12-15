import * as THREE from 'three';
import { scene } from './core.js';
import { brookAt, terrain, terrainH } from './terrain.js';

const OUT_LAYER = 5;
const clamp = THREE.MathUtils.clamp;

function makeRng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x, y, z) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz), n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz), n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1), n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1), n111 = hash3(ix + 1, iy + 1, iz + 1);
  const nx00 = n000 + (n100 - n000) * ux, nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux, nx11 = n011 + (n111 - n011) * ux;
  return (nx00 + (nx10 - nx00) * uy) * (1 - uz) + (nx01 + (nx11 - nx01) * uy) * uz;
}

function fbm3(x, y, z) {
  let v = 0, a = 0.52, f = 1;
  for (let i = 0; i < 4; i++) {
    v += a * vnoise3(x * f, y * f, z * f);
    f *= 2.08;
    a *= 0.48;
  }
  return v;
}

// 512x512 crisp woodland shrub sprig atlas.
// Gray-green leaves retain the per-instance woodland tint.
function makeShrubTexture(anisotropy) {
  const N = 512;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const R = makeRng(907);
  g.clearRect(0, 0, N, N);

  function drawTwig(x0, y0, ang, len, w, depth) {
    const x1 = x0 + Math.cos(ang) * len;
    const y1 = y0 + Math.sin(ang) * len;
    g.strokeStyle = depth === 0 ? '#655d55' : '#797166';
    g.lineWidth = w;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo((x0 + x1) * 0.5 + (R() - 0.5) * 14, (y0 + y1) * 0.5 + (R() - 0.5) * 14, x1, y1);
    g.stroke();

    const leaves = depth === 0 ? 20 : 15;
    for (let i = 1; i <= leaves; i++) {
      const t = i / leaves;
      const lx = x0 + (x1 - x0) * t;
      const ly = y0 + (y1 - y0) * t;
      for (const side of [-1, 1]) {
        if (R() < 0.12) continue;
        const la = ang + side * (0.40 + 0.54 * R()) + (R() - 0.5) * 0.25;
        const ll = (depth === 0 ? 38 : 29) * (0.60 + 0.56 * (1 - 0.30 * t)) * (0.82 + 0.38 * R());
        const lw = ll * (0.38 + 0.16 * R());
        g.save();
        g.translate(lx, ly);
        g.rotate(la);
        const shade = 0.76 + 0.24 * t + (R() - 0.5) * 0.16;
        const r = Math.round(157 * shade + (R() - 0.5) * 12);
        const gr = Math.round(169 * shade + (R() - 0.5) * 12);
        const b = Math.round(151 * shade + (R() - 0.5) * 10);
        g.fillStyle = `rgb(${r},${gr},${b})`;
        g.beginPath();
        g.moveTo(0, 0);
        g.bezierCurveTo(ll * 0.32, -lw, ll * 0.74, -lw * 0.75, ll, 0);
        g.bezierCurveTo(ll * 0.74, lw * 0.75, ll * 0.32, lw, 0, 0);
        g.closePath();
        g.fill();
        g.strokeStyle = 'rgba(145,155,139,0.18)';
        g.lineWidth = 1.0;
        g.beginPath();
        g.moveTo(2, 0);
        g.lineTo(ll * 0.85, 0);
        g.stroke();
        g.restore();
      }
    }
    if (depth < 1) {
      for (let k = 0; k < 5; k++) {
        const t = 0.18 + k * 0.16;
        const side = k % 2 === 0 ? -1 : 1;
        drawTwig(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ang + side * (0.48 + 0.24 * R()), len * (0.50 - 0.04 * k), w * 0.65, depth + 1);
      }
    }
  }

  drawTwig(N * 0.50, N * 0.96, -Math.PI * 0.50, N * 0.82, 6.0, 0);
  drawTwig(N * 0.48, N * 0.92, -Math.PI * 0.68, N * 0.68, 4.5, 0);
  drawTwig(N * 0.52, N * 0.92, -Math.PI * 0.32, N * 0.68, 4.5, 0);

  for (let i = 0; i < 180; i++) {
    const a = -Math.PI * (0.10 + 0.80 * R());
    const rad = N * (0.14 + 0.37 * Math.sqrt(R()));
    const x = N * 0.5 + Math.cos(a) * rad * 1.15;
    const y = N * 0.82 + Math.sin(a) * rad * 1.25;
    if (x < 16 || x > N - 16 || y < 16 || y > N - 16) continue;
    const la = a + (R() - 0.5) * 0.9;
    const ll = 12 + 16 * R();
    const s = 0.78 + 0.22 * R();
    g.strokeStyle = `rgb(${Math.round(148 * s)},${Math.round(161 * s)},${Math.round(145 * s)})`;
    g.lineWidth = 2.6 + R() * 2.2;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(la) * ll, y + Math.sin(la) * ll);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Lightweight open Nordic bilberry/understory shrub (y in [0, 0.68]) — airy & low so sightlines stay open.
function makeHQBushGeometry(seed = 17, low = false) {
  const R = makeRng(seed);
  const pos = [], norm = [], uv = [], col = [], idx = [];
  let vOff = 0;

  function addSprig(cx, cy, cz, yaw, pitch, roll, w, h, bend, aoBase) {
    const segY = 3, segX = 2;
    const euler = new THREE.Euler(pitch, yaw, roll, 'YXZ');
    const q = new THREE.Quaternion().setFromEuler(euler);
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    for (let iy = 0; iy <= segY; iy++) {
      const ty = iy / segY;
      for (let ix = 0; ix <= segX; ix++) {
        const tx = ix / segX;
        const lx = (tx - 0.5) * w * (1 - 0.22 * ty * ty);
        const ly = ty * h;
        const lz = -bend * ty * ty * h + Math.abs(tx - 0.5) * 0.08 * w;
        v.set(lx, ly, lz).applyQuaternion(q);
        const wx = cx + v.x, wy = cy + v.y, wz = cz + v.z;
        pos.push(wx, wy, wz);
        n.set(wx * 1.05, Math.max(0.34, wy * 0.95 + 0.28), wz * 1.05).normalize();
        norm.push(n.x, n.y, n.z);
        uv.push(tx, ty);
        const ao = clamp(aoBase + 0.34 * ty + 0.16 * clamp(wy, 0, 1), 0.62, 1.08);
        col.push(ao, ao, ao);
      }
    }
    const stride = segX + 1;
    for (let iy = 0; iy < segY; iy++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = vOff + iy * stride + ix;
        const b = a + 1, c0 = a + stride, d = c0 + 1;
        idx.push(a, b, c0, b, d, c0);
      }
    }
    vOff += (segY + 1) * (segX + 1);
  }

  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + (R() - 0.5) * 0.42;
    const rad = 0.10 + R() * 0.14;
    addSprig(
      Math.cos(a) * rad, 0.02 + R() * 0.05, Math.sin(a) * rad,
      a + Math.PI * 0.5 + (R() - 0.5) * 0.44,
      (low ? 0.86 : 0.66) + R() * 0.36,
      (R() - 0.5) * 0.30,
      0.56 + R() * 0.18, 0.52 + R() * 0.18, 0.28, 0.68
    );
  }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2 + (R() - 0.5) * 0.45;
    const rad = 0.04 + R() * 0.10;
    addSprig(
      Math.cos(a) * rad, 0.10 + R() * 0.08, Math.sin(a) * rad,
      a + (R() - 0.5) * 0.48,
      (low ? 0.58 : 0.32) + R() * 0.38,
      (R() - 0.5) * 0.28,
      0.48 + R() * 0.16, (low ? 0.36 : 0.50) + R() * 0.18, 0.20, 0.78
    );
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// Craggy weathered Scandinavian granite boulder with crisp cleavage ledges & flat-grounded base.
function makeHQRockGeometry(seed = 11) {
  const g = new THREE.SphereGeometry(1, 14, 10);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const R = makeRng(seed * 97 + 13);
  // 16 cleavage planes with tighter bevels so boulders read as angular Nordic granite, never smooth grey eggs.
  const planes = [];
  for (let k = 0; k < 16; k++) {
    const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1);
    const nx = Math.sin(ph) * Math.cos(th), ny = Math.cos(ph), nz = Math.sin(ph) * Math.sin(th);
    planes.push([nx, ny, nz, 0.68 + 0.30 * R()]);
  }
  const s1 = seed * 3.17, s2 = seed * 7.41, s3 = seed * 11.23;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const dir = v.normalize();
    let r = 1.08;
    for (let k = 0; k < planes.length; k++) {
      const [nx, ny, nz, d0] = planes[k];
      const dot = dir.x * nx + dir.y * ny + dir.z * nz;
      if (dot > 0.16) {
        const planeR = d0 / dot;
        const h = clamp(0.5 + 0.5 * (r - planeR) / 0.055, 0, 1);
        r = r * (1 - h) + planeR * h - 0.055 * h * (1 - h);
      }
    }
    const n1 = fbm3(dir.x * 2.5 + s1, dir.y * 2.7 + s2, dir.z * 2.5 + s3);
    const crag = 1.0 - Math.abs(vnoise3(dir.x * 5.6 + s2, dir.y * 6.0 + s3, dir.z * 5.6 + s1) * 2 - 1);
    r *= 0.90 + 0.16 * n1 + 0.042 * crag * crag;
    const y = Math.tanh(1.65 * dir.y) * (dir.y < 0 ? 0.72 : 0.96);
    p.setXYZ(i, dir.x * r, y * r, dir.z * r);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

function makeHQBushMaterial(shrubTex, cover, envMap) {
  const mat = new THREE.MeshStandardMaterial({
    map: shrubTex,
    alphaTest: 0.26,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.0,
    vertexColors: true,
    envMap,
  });
  mat.userData.hqBushReplaced = true;
  mat.customProgramCacheKey = () => 'hq-bush-foliage-v2';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = cover.uSnow;
    sh.uniforms.uWet = cover.uWet;
    sh.vertexShader = 'varying vec3 vHBWorld, vHBNorm;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 hbWp = vec4(transformed, 1.0);
        mat3 hbNm = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          hbWp = instanceMatrix * hbWp;
          hbNm = hbNm * mat3(instanceMatrix);
        #endif
        vHBWorld = (modelMatrix * hbWp).xyz;
        vHBNorm = normalize(transpose(inverse(hbNm)) * objectNormal);`);
    sh.fragmentShader = 'uniform float uSnow, uWet;\nvarying vec3 vHBWorld, vHBNorm;\n' + sh.fragmentShader
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        // Keep two-sided bush normals facing the viewer hemisphere (NEVER invert backfaces behind the view ray,
        // which previously forced dotNV -> 0 and F90 = 1.0 white sky glare in rain!).
        {
          vec3 hbView = normalize(vViewPosition);
          vec3 hbTarget = mat3(viewMatrix) * normalize(vHBNorm);
          hbTarget = normalize(hbTarget + hbView * max(0.0, 0.38 - dot(hbTarget, hbView)));
          normal = normalize(mix(normal, hbTarget, 0.52));
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 wn = normalize(vHBNorm);
          float smoothN = 0.5 + 0.5 * sin(vHBWorld.x * 3.8 + vHBWorld.z * 3.2) * cos(vHBWorld.y * 4.4 - vHBWorld.x * 2.7);
          float fineN = 0.5 + 0.5 * sin(vHBWorld.x * 11.2 - vHBWorld.z * 9.5 + vHBWorld.y * 8.1);
          // Varied Nordic shrub foliage: muted earthy olive-sage, warm lichen-gold tips & autumn bronze leaves (zero cold spinach green!)
          float shHue = 0.5 + 0.5 * sin(vHBWorld.x * 1.4 - vHBWorld.z * 1.7);
          vec3 shrubTone = mix(vec3(1.02, 0.98, 0.80), vec3(1.42, 1.18, 0.74), smoothstep(0.18, 0.86, smoothN * 0.55 + shHue * 0.45));
          diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.014, 0.016, 0.010)) * shrubTone;
          diffuseColor.rgb *= 1.0 - 0.20 * uWet;
          // Soft puffy snow pillows resting ONLY on rounded upward-facing dome tops (rich dark pine green underneath!)
          float domeTop = smoothstep(0.50, 0.92, wn.y + 0.22 * (smoothN - 0.52) + 0.10 * (fineN - 0.5));
          float pillowBreak = smoothstep(0.28, 0.78, smoothN * 0.62 + fineN * 0.38);
          float snowCov = smoothstep(0.16, 0.88, uSnow) * domeTop * (0.38 + 0.62 * pillowBreak);
          vec3 snowCol = mix(vec3(0.66, 0.75, 0.89), vec3(0.86, 0.90, 0.96), smoothstep(0.42, 0.92, wn.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, clamp(snowCov * 0.84, 0.0, 0.78));
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        {
          float leafVar = 0.5 + 0.5 * sin(vHBWorld.x * 14.0 + vHBWorld.z * 11.0);
          roughnessFactor = mix(0.84 + 0.08 * leafVar, 0.62 + 0.12 * leafVar, uWet);
          roughnessFactor = mix(roughnessFactor, 0.74, smoothstep(0.15, 0.85, uSnow) * smoothstep(0.15, 0.72, normalize(vHBNorm).y));
        }`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        // Waxy boreal leaves have low dielectric grazing reflection (prevents wet white-card glare!).
        material.specularColor = vec3(mix(0.012, 0.020, uWet));
        material.specularF90 = mix(0.22, 0.36, uWet);`);
  };
  return mat;
}

function enhanceRockMaterial(mat, cover, textures, envMap) {
  if (!mat || mat.userData?.hqRockPatched) return;
  mat.userData.hqRockPatched = true;
  mat.flatShading = false;
  mat.roughness = 0.86;
  if (envMap) mat.envMap = envMap;

  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => prevKey + ':hq-rock-v2';
  mat.onBeforeCompile = function (sh, r) {
    prev.call(this, sh, r);
    sh.uniforms.uRockColor = { value: textures.mud.diff };
    sh.uniforms.uRockNor = { value: textures.mud.nor_gl };
    sh.uniforms.uRockRough = { value: textures.mud.rough };
    sh.uniforms.uHQSnow = cover.uSnow;
    sh.uniforms.uHQWet = cover.uWet;
    sh.vertexShader = 'varying vec3 vRockW, vRockN; varying float vRockHeight;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 rkWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          rkWp = instanceMatrix * rkWp;
        #endif
        vRockW = (modelMatrix * rkWp).xyz;
        vRockHeight = transformed.y;
        vRockN = inverseTransformDirection(transformedNormal, viewMatrix);`);
    sh.fragmentShader = `uniform sampler2D uRockColor, uRockNor, uRockRough;
uniform float uHQSnow, uHQWet;
varying vec3 vRockW, vRockN;
varying float vRockHeight;
vec2 rkHalfUV(vec2 uv, float halfIdx) {
  vec2 f = fract(uv);
  return vec2((halfIdx + 0.0625 + f.x * 0.875) * 0.5, 0.0625 + f.y * 0.875);
}
vec2 rkHalfGrad(vec2 g) {
  vec2 s = g * vec2(0.4375, 0.875);
  float l = length(s);
  return l > 0.028 ? s * (0.028 / l) : s;
}
` + sh.fragmentShader
      .replace('#include <lights_physical_fragment>', `{
        vec3 rn = normalize(vRockN);
        vec2 rawUV = abs(rn.y) > 0.55 ? vRockW.xz * 0.82 : vec2(vRockW.x + vRockW.z, vRockW.y) * 0.82;
        vec2 rkGx = rkHalfGrad(dFdx(rawUV)), rkGy = rkHalfGrad(dFdy(rawUV));
        vec2 stoneUV = rkHalfUV(rawUV, 0.0);
        vec2 mossUV = rkHalfUV(rawUV * 0.92 + vec2(0.27, 0.19), 1.0);
        vec3 rDetail = textureGrad(uRockNor, stoneUV, rkGx, rkGy).xyz * 2.0 - 1.0;
        vec3 mDetail = textureGrad(uRockNor, mossUV, rkGx, rkGy).xyz * 2.0 - 1.0;
        float rRough = textureGrad(uRockRough, stoneUV, rkGx, rkGy).r;
        vec3 mossTex = textureGrad(uRockColor, mossUV, rkGx, rkGy).rgb;
        float mossWave = 0.5 + 0.5 * sin(vRockW.x * 2.4 + vRockW.z * 2.1) * cos(vRockW.z * 3.1 - vRockW.y * 3.6);
        float fineWave = 0.5 + 0.5 * sin(vRockW.x * 6.8 - vRockW.z * 5.9 + vRockW.y * 4.4);
        float graniteCrack = smoothstep(0.18, 0.78, rRough * 0.65 + (0.5 + 0.5 * rDetail.x) * 0.35);
        float grainVar = 0.5 + 0.5 * sin(vRockW.x * 19.0 - vRockW.z * 17.0 + vRockW.y * 14.0 + rDetail.y * 3.2);
        // Thick velvety Nordic moss cap draping organically over upper granite shoulders & overhangs
        float mossMask = smoothstep(0.24, 0.68, rn.y + 0.28 * (mossWave - 0.36) + 0.14 * (fineWave - 0.5))
          * smoothstep(-0.42, 0.08, vRockHeight);
        float baseAO = smoothstep(-0.82, 0.14, vRockHeight);
        float waterline = 1.0 - smoothstep(-0.22, 0.18, vRockHeight + 0.08 * (rRough - 0.5));
        // Authentic dark wet Nordic granite calibrated to linear space (0.032..0.095, NEVER bright chalky grey!)
        vec3 coldGranite = vec3(0.056, 0.062, 0.066) * (0.56 + 0.76 * rRough + 0.22 * (grainVar - 0.5)) * mix(0.62, 1.12, graniteCrack);
        coldGranite *= 1.0 - 0.30 * uHQWet;
        // Subtle pale sage-grey crustose granite lichen patches on exposed vertical faces
        float lichen = smoothstep(0.68, 0.90, fineWave * 0.58 + grainVar * 0.42) * (1.0 - mossMask) * smoothstep(-0.25, 0.52, rn.y);
        coldGranite = mix(coldGranite, vec3(0.115, 0.132, 0.118), lichen * 0.52);
        float rkMossHue = 0.5 + 0.5 * sin(vRockW.x * 1.6 - vRockW.z * 1.9);
        // Desaturate green moss scan slightly so green*green multiplication never produces dark spinach green!
        float rkMLuma = dot(mossTex, vec3(0.2126, 0.7152, 0.0722));
        vec3 rkBaseMoss = mix(vec3(rkMLuma), mossTex, 0.62);
        vec3 rkMossTone = mix(vec3(0.98, 0.88, 0.68), vec3(1.26, 0.96, 0.54), smoothstep(0.18, 0.85, mossWave * 0.55 + rkMossHue * 0.45));
        vec3 thickMoss = rkBaseMoss * rkMossTone * (0.78 + 0.38 * mossWave) * (1.0 - 0.22 * uHQWet);
        diffuseColor.rgb = mix(coldGranite, thickMoss, mossMask * 0.94) * mix(0.46, 1.02, baseAO) * (1.0 - 0.28 * waterline);
        float capEdge = smoothstep(0.26, 0.64, rn.y + 0.22 * (mossWave - 0.45) + 0.14 * (rRough - 0.5));
        float snowCap = smoothstep(0.08, 0.78, uHQSnow) * capEdge;
        float capGrain = 0.5 + 0.5 * sin(vRockW.x * 29.0 + vRockW.z * 25.0) * cos(vRockW.z * 34.0 - vRockW.x * 21.0);
        vec3 capCol = mix(vec3(0.75, 0.81, 0.88), vec3(0.96, 0.98, 1.0), smoothstep(0.42, 0.90, rn.y)) * (0.92 + 0.12 * capGrain);
        diffuseColor.rgb = mix(diffuseColor.rgb, capCol, snowCap);
        vec3 useNor = mix(rDetail * 1.35, mDetail * 1.15, mossMask * 0.78);
        vec3 rkPerturb = mat3(viewMatrix) * (abs(rn.y) > 0.55 ? vec3(useNor.x, 0.0, useNor.y) : vec3(useNor.x, useNor.y, useNor.x));
        normal = normalize(normal + mix(1.15, 0.62, snowCap) * (rkPerturb - normal * dot(normal, rkPerturb)));
        float rockRough = mix(0.70 + 0.22 * rRough, 0.36 + 0.24 * rRough, uHQWet);
        rockRough = mix(rockRough, 0.22 + 0.12 * rRough, waterline);
        roughnessFactor = mix(rockRough, 0.88 + 0.08 * fineWave, mossMask * 0.92);
        roughnessFactor = mix(roughnessFactor, 0.82 + 0.12 * rRough, snowCap);
      }
      #include <lights_physical_fragment>
      material.specularColor = mix(material.specularColor, vec3(0.018), 1.0 - smoothstep(0.15, 0.75, uHQSnow));`);
  };
  mat.needsUpdate = true;
}

// =========================================================================
// M2: 3D Nordic Woodland Micro-Terrain (Moss Hummocks, Mossy Stumps, Fallen Logs, Boulders)
// =========================================================================

// Organic multi-cushion 3D moss hummock cluster (normalized y in [-0.14, 1], radius ~1).
// Sculpted with 3-5 overlapping eccentric pillow lobes & micro-tuft relief so it NEVER reads as a smooth dome!
function makeMossHummockGeometry(seed = 101) {
  const R = makeRng(seed);
  const g = new THREE.SphereGeometry(1, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const p = g.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const lobes = [];
  const lobeN = 3 + Math.floor(R() * 3);
  for (let k = 0; k < lobeN; k++) {
    const a = (k / lobeN) * Math.PI * 2 + (R() - 0.5) * 0.85;
    const rad = 0.20 + R() * 0.44;
    lobes.push([Math.cos(a) * rad, Math.sin(a) * rad, 0.34 + R() * 0.30, 0.42 + R() * 0.48]);
  }
  const s1 = seed * 2.13, s2 = seed * 5.71;
  const aspectX = 0.86 + R() * 0.46;
  const aspectZ = 0.86 + R() * 0.46;

  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const rHor = Math.hypot(x, z);
    const a = Math.atan2(z, x);
    // Scalloped organic moss-carpet footprint
    const footWarp = 1.0 + 0.22 * Math.sin(a * 2.0 + seed) + 0.16 * Math.cos(a * 3.0 - seed * 0.7)
      + 0.10 * Math.sin(a * 5.0 + seed * 1.4) + 0.10 * (vnoise3(x * 3.0 + s1, 0, z * 3.0 + s2) - 0.5);
    x *= footWarp * aspectX;
    z *= footWarp * aspectZ;

    let h = Math.max(0, y);
    const dome = Math.pow(h, 0.92);
    // Smooth-max overlapping cushion pillows creating genuine clefts between moss mounds
    let subMax = 0, subSum = 0;
    for (const [lx, lz, lr, lh] of lobes) {
      const d2 = ((x - lx) ** 2 + (z - lz) ** 2) / (lr * lr);
      const val = lh * Math.exp(-d2 * 2.1);
      subMax = Math.max(subMax, val);
      subSum += val;
    }
    const cleft = clamp(subMax / Math.max(subSum, 0.001), 0.35, 1.0);
    const nBroad = fbm3(x * 2.2 + s1, 0.4, z * 2.2 + s2);
    const nFine = vnoise3(x * 6.4 - s2, 1.3, z * 6.4 + s1);
    let fy;
    if (y < 0.02) {
      const sink = -0.14 * (1 - clamp((y + 0.25) / 0.27, 0, 1));
      fy = sink - 0.04;
      x *= 1.08;
      z *= 1.08;
    } else {
      fy = (dome * 0.44 + subMax * 0.62 * (1 - rHor * 0.30)) * (0.72 + 0.48 * nBroad) + 0.11 * (nFine - 0.5) * h;
      fy = Math.max(0.0, fy);
    }
    p.setXYZ(i, x, fy, z);

    const hNorm = clamp((fy + 0.02) / 0.78, 0, 1);
    const tuft = clamp(0.32 + 0.52 * nBroad + 0.26 * (nFine - 0.5) - 0.24 * (1 - cleft), 0, 1);
    cols[i * 3] = hNorm;
    cols[i * 3 + 1] = tuft;
    cols[i * 3 + 2] = clamp(cleft, 0.35, 1.0);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// Velvety Nordic cushion-moss hummock material reusing mud 2x1 atlas (0 extra textures, 3 samplers total).
function makeMossHummockMaterial(cover, textures, envMap) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.90,
    metalness: 0.0,
    vertexColors: true,
    envMap,
  });
  mat.customProgramCacheKey = () => 'hq-nordic-hummock-v1';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRainNight = cover.uRainNight;
    sh.uniforms.uHmColor = { value: textures.mud.diff };
    sh.uniforms.uHmNor = { value: textures.mud.nor_gl };
    sh.uniforms.uHmRough = { value: textures.mud.rough };
    sh.uniforms.uSnow = cover.uSnow;
    sh.uniforms.uWet = cover.uWet;
    sh.vertexShader = 'varying vec3 vHmLocal, vHmW, vHmN, vHmPack;\n' + sh.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        vHmPack = color.rgb;
        vColor.rgb = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = instanceColor.rgb;
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 hmLp = vec4(transformed, 1.0);
        mat3 hmNm = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          hmLp = instanceMatrix * hmLp;
          hmNm = hmNm * transpose(inverse(mat3(instanceMatrix)));
        #endif
        vHmLocal = hmLp.xyz;
        vHmW = (modelMatrix * hmLp).xyz;
        vHmN = normalize(hmNm * objectNormal);`);
    sh.fragmentShader = `uniform float uRainNight;
uniform sampler2D uHmColor, uHmNor, uHmRough;
uniform float uSnow, uWet;
varying vec3 vHmLocal, vHmW, vHmN, vHmPack;
vec2 hmHalfUV(vec2 uv, float halfIdx) {
  vec2 f = fract(uv);
  return vec2((halfIdx + 0.0625 + f.x * 0.875) * 0.5, 0.0625 + f.y * 0.875);
}
vec2 hmHalfGrad(vec2 g) {
  vec2 s = g * vec2(0.4375, 0.875);
  float l = length(s);
  return l > 0.028 ? s * (0.028 / l) : s;
}
` + sh.fragmentShader
      .replace('#include <lights_physical_fragment>', `{
        vec3 wn = normalize(vHmN);
        vec2 rawUV = vHmLocal.xz / 1.42;
        vec2 hmGx = hmHalfGrad(dFdx(rawUV)), hmGy = hmHalfGrad(dFdy(rawUV));
        vec2 mUV = hmHalfUV(rawUV, 1.0);
        vec2 nUV = hmHalfUV(rawUV * 1.08 + vec2(0.31, 0.17), 0.0);
        vec3 mossTex = textureGrad(uHmColor, mUV, hmGx, hmGy).rgb;
        vec3 needTex = textureGrad(uHmColor, nUV, hmGx, hmGy).rgb;
        vec3 mNor = textureGrad(uHmNor, mUV, hmGx, hmGy).xyz * 2.0 - 1.0;
        float mRough = textureGrad(uHmRough, mUV, hmGx, hmGy).r;
        float hNorm = vHmPack.r;
        float tuft = vHmPack.g;
        float macro = 0.5 + 0.5 * sin(vHmLocal.x * 1.9 + vHmLocal.z * 1.6) * cos(vHmLocal.z * 2.7 - vHmLocal.x * 2.2);
        float microHue = 0.5 + 0.5 * sin(vHmLocal.x * 5.1 - vHmLocal.z * 4.3) * cos(vHmLocal.z * 6.4 + vHmLocal.x * 3.7);
        // Ground-hugging base transition + tucked spruce needles inside pillow clefts so mounds grow out of the floor
        float skirtMoss = smoothstep(0.06, 0.42, hNorm + 0.18 * (macro - 0.5) + 0.14 * (vHmPack.b - 0.7));
        vec3 needleCol = needTex * vec3(0.92, 0.80, 0.68) * (1.0 - 0.30 * uWet);
        // Tame mossTex chroma before tinting so green*green squaring NEVER creates artificial dark emerald/spinach green!
        float mLuma = dot(mossTex, vec3(0.2126, 0.7152, 0.0722));
        vec3 mutedMoss = mix(vec3(mLuma), mossTex, 0.58);
        // Earthy Nordic woodland moss palette: muted sage-olive, warm golden-olive sphagnum & dry ochre-russet peat streaks.
        vec3 mossTone = mix(vec3(0.98, 0.88, 0.68), vec3(1.24, 0.98, 0.58), smoothstep(0.18, 0.84, macro * 0.60 + microHue * 0.40));
        float dryTip = smoothstep(0.48, 0.92, hNorm * 0.55 + microHue * 0.45) * smoothstep(0.36, 0.84, macro);
        mossTone = mix(mossTone, vec3(1.18, 0.92, 0.58), dryTip * 0.42);
        vec3 mossCol = mutedMoss * mossTone * (0.76 + 0.44 * tuft) * (1.0 - 0.22 * uWet);
        // Apply per-instance olive / golden-moss / russet-peat tonal variation
        mossCol *= diffuseColor.rgb;
        float cleftAO = mix(0.66, 1.04, vHmPack.b);
        float baseAO = mix(0.54, 1.05, smoothstep(0.0, 0.46, hNorm)) * cleftAO;
        // Gentle velvety moss sheen on sky-facing crown tips (never chalky or neon!)
        float viewGraz = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.4);
        mossCol *= 1.0 + 0.14 * viewGraz * smoothstep(0.35, 0.90, wn.y);
        vec3 col = mix(needleCol, mossCol, skirtMoss) * baseAO;
        // Seamless winter snow cover with crisp crystalline powder micro-grain (never smooth blurry clay!).
        float deepSnow = smoothstep(0.55, 0.95, uSnow);
        float snMask = max(
          smoothstep(0.10, 0.78, uSnow) * smoothstep(0.12, 0.68, wn.y + 0.22 * (macro - 0.45) + 0.24 * hNorm),
          deepSnow * 0.98
        );
        float snGrain = 0.5 + 0.5 * sin(vHmLocal.x * 23.0 + vHmLocal.z * 19.0) * cos(vHmLocal.z * 29.0 - vHmLocal.x * 17.0);
        float snFine = 0.5 + 0.5 * sin(vHmLocal.x * 53.0 - vHmLocal.z * 47.0);
        vec3 snowCol = mix(vec3(0.73, 0.79, 0.86), vec3(0.96, 0.98, 1.0), smoothstep(0.14, 0.88, wn.y * 0.65 + hNorm * 0.25 + snGrain * 0.20));
        snowCol *= 0.91 + 0.14 * (snGrain * 0.65 + snFine * 0.35);
        diffuseColor.rgb = mix(col, snowCol, snMask);
        vec2 snMicroNor = mNor.xy * 0.75 + vec2(sin(vHmLocal.x * 31.0 + vHmLocal.z * 27.0), cos(vHmLocal.z * 35.0 - vHmLocal.x * 23.0)) * 0.24;
        vec3 usePerturb = mix(vec3(mNor.x * 0.85, 0.0, mNor.y * 0.85), vec3(snMicroNor.x * 0.72, 0.0, snMicroNor.y * 0.72), snMask);
        vec3 hmPerturb = mat3(viewMatrix) * usePerturb;
        normal = normalize(normal + mix(1.05, 0.74, snMask) * (hmPerturb - normal * dot(normal, hmPerturb)));
        roughnessFactor = mix(mix(0.74 + 0.18 * mRough, 0.88 + 0.08 * mRough, skirtMoss), 0.84 + 0.12 * mRough, snMask);
      }
      #include <lights_physical_fragment>
      material.specularColor = mix(material.specularColor, vec3(0.014), 1.0 - smoothstep(0.15, 0.75, uSnow));`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      float hmSky = uRainNight*uWet*(1.-smoothstep(.02,.22,uSnow))
        * smoothstep(-.24,.83,inverseTransformDirection(normal,viewMatrix).y);
      float hmRim = pow(1.-clamp(dot(normal,geometryViewDir),0.,1.),2.);
      reflectedLight.indirectDiffuse += material.diffuseColor * vec3(.066,.092,.128)*hmSky;
      reflectedLight.indirectSpecular += vec3(.006,.010,.015)*hmSky*hmRim*(.24+.54*vHmPack.g);`);
  };
  return mat;
}

// 3D rotting Nordic spruce stump with buttress roots, jagged broken crown & thick moss shoulder.
function makeMossyStumpGeometry(seed = 211) {
  const R = makeRng(seed);
  const radSeg = 22, hSeg = 10;
  const g = new THREE.CylinderGeometry(0.42, 0.62, 1.0, radSeg, hSeg, false);
  g.translate(0, 0.44, 0); // bottom extends to -0.06 so roots tuck cleanly into ground
  const p = g.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const rootCount = 5 + Math.floor(R() * 2);
  const rootPhases = Array.from({ length: rootCount }, (_, k) => (k / rootCount) * Math.PI * 2 + (R() - 0.5) * 0.45);
  const breakTiltX = (R() - 0.5) * 0.28, breakTiltZ = (R() - 0.5) * 0.28;
  const s1 = seed * 3.1, s2 = seed * 6.7;

  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const r = Math.hypot(x, z);
    const a = Math.atan2(z, x);
    const t = clamp((y + 0.06) / 1.0, 0, 1);

    // Buttress root flutes flaring strongly near ground (t < 0.55)
    let rootFlare = 0;
    for (let k = 0; k < rootPhases.length; k++) {
      const da = Math.atan2(Math.sin(a - rootPhases[k]), Math.cos(a - rootPhases[k]));
      rootFlare += Math.exp(-da * da * 5.2);
    }
    const baseExpand = Math.pow(1 - t, 1.85);
    const barkFurrow = 0.06 * Math.sin(a * 11.0 + y * 5.0 + seed) + 0.05 * (vnoise3(x * 4.5 + s1, y * 4.0, z * 4.5 + s2) - 0.5);
    const scaleR = 1.0 + baseExpand * (0.42 + 0.58 * rootFlare) + barkFurrow;

    // Jagged weathered top fracture + subtle hollow rot basin in center of top cap
    const isTopCap = y > 0.92;
    let ny = y;
    if (t > 0.72) {
      const topW = (t - 0.72) / 0.28;
      const jag = 0.14 * Math.sin(a * 3.0 + seed) + 0.09 * Math.cos(a * 5.0 - seed * 1.4) + breakTiltX * x + breakTiltZ * z;
      ny += jag * topW;
      if (isTopCap && r < 0.36) {
        ny -= (0.36 - r) * 0.45; // rotted hollow center
      }
    }
    if (y < -0.02) {
      ny -= 0.08; // bury base cap cleanly
    }

    x *= scaleR;
    z *= scaleR;
    p.setXYZ(i, x, ny, z);

    // R = moss coverage (heavy on root backs, stump shoulders & rotted rim), G = bark furrow contrast, B = base AO
    const mossCap = clamp(
      (isTopCap ? 0.85 : 0.0) +
      baseExpand * clamp(rootFlare * 0.95, 0, 1) * 0.92 +
      smoothstepJS(0.65, 0.95, t) * 0.52 +
      (vnoise3(x * 3.2 + s2, ny * 3.5, z * 3.2 + s1) - 0.42) * 0.55,
      0, 1
    );
    cols[i * 3] = mossCap;
    cols[i * 3 + 1] = clamp(0.5 + barkFurrow * 5.5, 0, 1);
    cols[i * 3 + 2] = clamp(0.55 + 0.45 * smoothstepJS(0.0, 0.38, t), 0.45, 1.0);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

function smoothstepJS(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// 3D moss-draped fallen spruce log resting on the forest floor (along local X, length ~3.4m, radius ~0.22m).
function makeFallenLogGeometry(seed = 313) {
  const R = makeRng(seed);
  const len = 3.2 + R() * 0.8;
  const rThick = 0.21 + R() * 0.06;
  const rThin = 0.13 + R() * 0.04;
  const g = new THREE.CylinderGeometry(rThin, rThick, len, 16, 18, false);
  g.rotateZ(-Math.PI / 2); // thick end at -X, thin end at +X
  const p = g.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const curveAmp = (R() - 0.5) * 0.28;
  const s1 = seed * 2.7, s2 = seed * 5.3;

  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const u = x / len + 0.5; // 0..1 along trunk
    const a = Math.atan2(z, y);
    const furrow = 1.0 + 0.08 * Math.sin(a * 7.0 + x * 2.2 + seed) + 0.07 * (vnoise3(x * 2.1 + s1, y * 5.0, z * 5.0 + s2) - 0.5);
    const knot = 0.055 * Math.exp(-((u - 0.35) ** 2) * 38.0) * Math.max(0, Math.cos(a - 0.8))
      + 0.045 * Math.exp(-((u - 0.72) ** 2) * 44.0) * Math.max(0, Math.cos(a + 1.2));
    // Slight natural bow & splintered uneven ends
    const bowZ = curveAmp * Math.sin(u * Math.PI);
    const bowY = 0.04 * Math.sin(u * Math.PI * 1.4 + seed);
    let nx = x;
    if (Math.abs(x) > len * 0.47) {
      nx += Math.sign(x) * (0.08 * Math.sin(a * 3.0 + seed) + 0.05 * Math.cos(a * 5.0));
    }
    const ny = y * (furrow + knot) + bowY + rThick * 0.62;
    const nz = z * (furrow + knot) + bowZ;
    p.setXYZ(i, nx, ny, nz);

    const upFace = clamp(y / Math.max(rThin, Math.hypot(y, z)), -1, 1);
    const mossOnTop = clamp(
      smoothstepJS(0.12, 0.72, upFace + 0.28 * (vnoise3(x * 1.7 + s2, 0.5, z * 3.5 + s1) - 0.45)),
      0, 1
    );
    const endMask = 1.0 - smoothstepJS(len * 0.46, len * 0.50, Math.abs(x));
    cols[i * 3] = mossOnTop * endMask;
    cols[i * 3 + 1] = clamp(0.45 + (furrow - 1.0) * 5.0, 0, 1);
    cols[i * 3 + 2] = clamp(0.50 + 0.50 * smoothstepJS(-rThick * 0.4, rThick * 0.6, y), 0.42, 1.0);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

// Weathered dark rotting spruce bark + lush velvety cushion moss top material (reuses wood + mud atlases, 4 samplers total).
function makeMossyWoodMaterial(cover, textures, envMap) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
    vertexColors: true,
    envMap,
  });
  mat.customProgramCacheKey = () => 'hq-nordic-mossy-wood-v1';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uWdDiff = { value: textures.wood.diff };
    sh.uniforms.uWdNor = { value: textures.wood.nor_gl };
    sh.uniforms.uMsDiff = { value: textures.mud.diff };
    sh.uniforms.uRainNight = cover.uRainNight;
    sh.uniforms.uMsNor = { value: textures.mud.nor_gl };
    sh.uniforms.uSnow = cover.uSnow;
    sh.uniforms.uWet = cover.uWet;
    sh.vertexShader = 'varying vec3 vMwLocal, vMwN, vMwPack;\n' + sh.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        vMwPack = color.rgb;
        vColor.rgb = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb = instanceColor.rgb;
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 mwLp = vec4(transformed, 1.0);
        mat3 mwNm = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          mwLp = instanceMatrix * mwLp;
          mwNm = mwNm * transpose(inverse(mat3(instanceMatrix)));
        #endif
        vMwLocal = mwLp.xyz;
        vMwN = normalize(mwNm * objectNormal);`);
    sh.fragmentShader = `uniform float uRainNight;
uniform sampler2D uWdDiff, uWdNor, uMsDiff, uMsNor;
uniform float uSnow, uWet;
varying vec3 vMwLocal, vMwN, vMwPack;
vec2 mwMossUV(vec2 uv) {
  vec2 f = fract(uv);
  return vec2((1.0 + 0.0625 + f.x * 0.875) * 0.5, 0.0625 + f.y * 0.875);
}
vec2 mwMossGrad(vec2 g) {
  vec2 s = g * vec2(0.4375, 0.875);
  float l = length(s);
  return l > 0.028 ? s * (0.028 / l) : s;
}
` + sh.fragmentShader
      .replace('#include <lights_physical_fragment>', `{
        vec3 wn = normalize(vMwN);
        vec2 barkUV = abs(wn.y) > 0.65 ? vMwLocal.xz * 1.45 : vec2((vMwLocal.x + vMwLocal.z) * 1.35, vMwLocal.y * 1.55);
        vec3 woodTex = texture2D(uWdDiff, barkUV).rgb;
        vec3 woodNor = texture2D(uWdNor, barkUV).xyz * 2.0 - 1.0;
        vec2 rawMUV = vMwLocal.xz / 1.15;
        vec2 mGx = mwMossGrad(dFdx(rawMUV)), mGy = mwMossGrad(dFdy(rawMUV));
        vec2 mUV = mwMossUV(rawMUV);
        vec3 mossTex = textureGrad(uMsDiff, mUV, mGx, mGy).rgb;
        vec3 mossNor = textureGrad(uMsNor, mUV, mGx, mGy).xyz * 2.0 - 1.0;
        float nBreak = 0.5 + 0.5 * sin(vMwLocal.x * 3.3 + vMwLocal.z * 2.8) * cos(vMwLocal.z * 4.1 - vMwLocal.y * 5.2);
        // Weathered damp Nordic spruce heartwood & rotting bark (readable grey-brown timber grain, never crushed black!)
        vec3 darkBark = woodTex * vec3(0.92, 0.78, 0.64) * (0.64 + 0.58 * vMwPack.g) * (1.0 - 0.24 * uWet);
        // Plush varied Nordic cushion moss blanketing top ridges & root backs (deep forest green -> olive-yellow -> dry russet)
        float mossMask = smoothstep(0.20, 0.68, vMwPack.r * 0.74 + smoothstep(0.25, 0.78, wn.y) * 0.48 + 0.22 * (nBreak - 0.5));
        float mwHue = 0.5 + 0.5 * sin(vMwLocal.x * 1.7 - vMwLocal.z * 2.1);
        float mwLuma = dot(mossTex, vec3(0.2126, 0.7152, 0.0722));
        vec3 mwBaseMoss = mix(vec3(mwLuma), mossTex, 0.60);
        vec3 mwMossTone = mix(vec3(0.98, 0.88, 0.68), vec3(1.26, 0.96, 0.54), smoothstep(0.20, 0.86, nBreak * 0.52 + mwHue * 0.48));
        vec3 thickMoss = mwBaseMoss * mwMossTone * (0.82 + 0.34 * nBreak) * (1.0 - 0.20 * uWet);
        vec3 col = mix(darkBark, thickMoss, mossMask) * diffuseColor.rgb * vMwPack.b;
        float snMask = smoothstep(0.12, 0.80, uSnow) * smoothstep(0.18, 0.70, wn.y + 0.24 * (nBreak - 0.42));
        float mwSnG = 0.5 + 0.5 * sin(vMwLocal.x * 27.0 + vMwLocal.z * 23.0) * cos(vMwLocal.z * 31.0 - vMwLocal.x * 19.0);
        vec3 snowCol = mix(vec3(0.74, 0.79, 0.85), vec3(0.95, 0.97, 0.99), smoothstep(0.32, 0.88, wn.y)) * (0.92 + 0.12 * mwSnG);
        diffuseColor.rgb = mix(col * mix(1.0, 1.35, smoothstep(0.45, 0.95, uSnow)), snowCol, snMask);
        vec3 useNor = mix(woodNor, mossNor, mossMask);
        vec3 wp = mat3(viewMatrix) * (abs(wn.y) > 0.6 ? vec3(useNor.x * 0.75, 0.0, useNor.y * 0.75) : vec3(useNor.x * 0.75, useNor.y * 0.62, useNor.x * 0.75));
        normal = normalize(normal + mix(0.88, 0.58, snMask) * (wp - normal * dot(normal, wp)));
        roughnessFactor = mix(mix(mix(0.82, 0.40, uWet), 0.90, mossMask), 0.85, snMask);
      }
      #include <lights_physical_fragment>`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
      {
        float skyFacing = smoothstep(-.12,.76,inverseTransformDirection(normal,viewMatrix).y);
        float damp = uRainNight*uWet*(1.-smoothstep(.02,.22,uSnow))*skyFacing;
        float rim = pow(1.-clamp(dot(normal,geometryViewDir),0.,1.),3.);
        reflectedLight.indirectDiffuse += material.diffuseColor * vec3(.095,.125,.19)*damp;
        reflectedLight.indirectSpecular += vec3(.011,.018,.031)*damp*(.06+.65*rim)*(1.-.7*vMwPack.r);
      }`);
  };
  return mat;
}

// Use the actual stone bounds at the door and the width of the cobble ribbon beyond it.
function makeCobbleClearance(layers, path) {
  const boxes = [];
  const stoneLayer = layers?.get('base_path_stone');
  stoneLayer?.traverse(o => {
    if (o.isMesh) boxes.push(new THREE.Box3().setFromObject(o));
  });
  const core = layers?.get('path_core');
  let halfWidth = 0.58;
  if (core) {
    const box = new THREE.Box3().setFromObject(core);
    boxes.push(box);
    halfWidth = (box.max.x - box.min.x) * 0.5;
  }
  const segments = [];
  for (let i = 1; i < path.length; i++) {
    const [x, z] = path[i - 1], [endX, endZ] = path[i];
    if (Math.hypot(x, z) > 72) continue;
    const dx = endX - x, dz = endZ - z;
    segments.push([x, z, dx, dz, dx * dx + dz * dz || 1]);
  }
  // Allow for the renderer's irregular edge and its transparent feather.
  const ribbonRadius = halfWidth * 1.2 + 0.30;
  return (x, z) => {
    let best = Infinity;
    for (const box of boxes) {
      best = Math.min(best, Math.hypot(Math.max(box.min.x - x, 0, x - box.max.x),
        Math.max(box.min.z - z, 0, z - box.max.z)));
    }
    let pathSq = Infinity;
    for (const [px, pz, dx, dz, lenSq] of segments) {
      const t = clamp(((x - px) * dx + (z - pz) * dz) / lenSq, 0, 1);
      pathSq = Math.min(pathSq, (x - px - t * dx) ** 2 + (z - pz - t * dz) ** 2);
    }
    return Math.min(best, Math.sqrt(pathSq) - ribbonRadius);
  };
}

function makePolylineClearance(pts, maxR = 72) {
  const segs = [];
  for (let i = 1; i < pts.length; i++) {
    const [x, z] = pts[i - 1], [ex, ez] = pts[i];
    if (Math.hypot(x, z) > maxR) continue;
    const dx = ex - x, dz = ez - z;
    segs.push([x, z, dx, dz, dx * dx + dz * dz || 1]);
  }
  return (x, z) => {
    let bestSq = Infinity;
    for (const [px, pz, dx, dz, lenSq] of segs) {
      const t = clamp(((x - px) * dx + (z - pz) * dz) / lenSq, 0, 1);
      bestSq = Math.min(bestSq, (x - px - t * dx) ** 2 + (z - pz - t * dz) ** 2);
    }
    return Math.sqrt(bestSq);
  };
}

// Low-poly 3D fallen spruce twig & broken branch cluster (4-5 criss-crossing deadwood sticks -> 1 draw call).
function makeFallenTwigsGeometry(seed = 809) {
  const R = makeRng(seed);
  const pos = [], norm = [], col = [], idx = [];
  let vOff = 0;

  function addStick(x0, z0, yaw, len, r0, r1, lift, bend) {
    const segs = 4, sides = 5;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const along = (t - 0.5) * len;
      const lat = Math.sin(t * Math.PI) * bend;
      const cx = x0 + ca * along - sa * lat;
      const cz = z0 + sa * along + ca * lat;
      const cy = Math.max(0.008, lift + Math.sin(t * Math.PI) * 0.022 + (t - 0.5) * 0.014);
      const rad = r0 + (r1 - r0) * t;
      for (let j = 0; j < sides; j++) {
        const a = (j / sides) * Math.PI * 2;
        const ny = Math.sin(a), nr = Math.cos(a);
        const nx = -sa * nr, nz = ca * nr;
        pos.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
        norm.push(nx, ny, nz);
        // Low moss mask (0.08..0.22) so twigs read clearly as crisp brown deadwood over needles & moss
        col.push(0.10 + 0.10 * Math.max(0, ny), 0.58 + 0.28 * t, 0.85);
      }
    }
    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < sides; j++) {
        const jn = (j + 1) % sides;
        const a = vOff + i * sides + j, b = vOff + i * sides + jn;
        const c0 = a + sides, d = b + sides;
        idx.push(a, c0, b, b, c0, d);
      }
    }
    vOff += (segs + 1) * sides;
  }

  for (let k = 0; k < 5; k++) {
    const ox = (R() - 0.5) * 0.72, oz = (R() - 0.5) * 0.72;
    const yaw = R() * Math.PI * 2;
    const len = 0.34 + R() * 0.58;
    const r0 = 0.012 + R() * 0.015;
    addStick(ox, oz, yaw, len, r0, r0 * 0.45, 0.012 + R() * 0.02, (R() - 0.5) * 0.09);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

// Build M2 3D Nordic woodland micro-terrain: mossy hummocks (out to 64m), mossy stumps, fallen logs, twigs & granite boulders.
// Zero 2D paper grass or giant ferns! Strictly respects cabin apron, cobble path, trail, brook water & Day-2 landmarks.
function buildNordicMicroTerrain(groundY, cover, textures, envMap, layers, rockGeo, rockMat) {
  const group = new THREE.Group();
  group.name = 'hq_nordic_microterrain';

  const yardTerrain = window.cabin?.terrain;
  const pathPts = yardTerrain?.pathClear ?? [];
  const trailPts = yardTerrain?.trailClear ?? [];
  const treeXZ = yardTerrain?.TREE_XZ ?? [];
  const distToStone = makeCobbleClearance(layers, pathPts);
  const distToTrail = makePolylineClearance(trailPts, 72);

  const R = makeRng(202612);
  const hummockMat = makeMossHummockMaterial(cover, textures, envMap);
  const woodMat = makeMossyWoodMaterial(cover, textures, envMap);
  const hummockGeos = [makeMossHummockGeometry(101), makeMossHummockGeometry(203), makeMossHummockGeometry(307)];
  const stumpGeos = [makeMossyStumpGeometry(411), makeMossyStumpGeometry(523)];
  const logGeos = [makeFallenLogGeometry(619), makeFallenLogGeometry(733)];
  const twigGeo = makeFallenTwigsGeometry(809);

  // Gather ecological anchors in home-cabin coordinates (offset applied via group.position)
  const banks = [], pathEdges = [], roots = [];
  for (let x = -48; x <= 48; x += 1.5) for (let z = -48; z <= 48; z += 1.5) {
    const r = Math.hypot(x, z);
    if (r > 52) continue;
    const q = brookAt(x, z, 5);
    if (q.k > 0.05 && q.d - q.w > 0.10 && q.d - q.w < 2.6) banks.push([x, z]);
    const dp = distToStone(x, z);
    if (dp >= 0.35 && dp < 3.4 && r > 4.6 && r < 52) pathEdges.push([x, z]);
  }
  for (let i = 0; i < treeXZ.length; i += 2) {
    const x = treeXZ[i] + terrain.ox, z = treeXZ[i + 1] + terrain.oz;
    if (Math.hypot(x, z) < 62) roots.push([x, z]);
  }

  // Clearance helper: keeps cabin, south apron, path, trail, brook water & Day-2 chopping block completely clear.
  function spotOk(x, z, radius, { allowNearPath = false, allowNearApron = false, minBrook = 0.25, minTrail = 1.30 } = {}) {
    const r = Math.hypot(x, z);
    if (r < 3.0 || r > 65) return false;
    // Cabin footprint
    if (Math.abs(x) < 2.50 + radius && Math.abs(z) < 2.40 + radius) return false;
    // South entry apron (chopping block at ~[1.7, 5.4], door swing & rain mirror)
    const apPad = allowNearApron ? radius * 0.38 : radius + 0.30;
    if (x > -2.9 - apPad && x < 2.7 + apPad && z > 1.8 && z < 7.2 + apPad) return false;
    // Cobble path & entry steps
    const pathPad = allowNearPath ? 0.12 + radius * 0.48 : 0.40 + radius * 0.82;
    if (distToStone(x, z) < pathPad) return false;
    // Forest trail (keep walking corridor & Day-2/3 tracks unobstructed)
    if (distToTrail(x, z) < minTrail + radius * 0.65) return false;
    // Brook water channel (keep water & stepping stones clear)
    const q = brookAt(x, z, 5);
    if (q.k > 0.02 && q.d - q.w < minBrook + radius * 0.40) return false;
    return true;
  }

  function nearTree(x, z, minD) {
    const m2 = minD * minD;
    for (let i = 0; i < treeXZ.length; i += 2) {
      const dx = (treeXZ[i] + terrain.ox) - x, dz = (treeXZ[i + 1] + terrain.oz) - z;
      if (dx * dx + dz * dz < m2) return true;
    }
    return false;
  }

  // 1) 3D Moss Hummocks (~1680 instances forming rolling multi-pillow moss carpets out to 64m)
  const hummocks = [];
  function addHummock(x, z, rad, h) {
    hummocks.push([x, z, rad, h, R() * Math.PI * 2, Math.floor(R() * hummockGeos.length)]);
  }
  function scatterHummocks(total, anchors, spread, rMin, rMax, hMin, hMax, opts = {}) {
    if (anchors && !anchors.length) return;
    let added = 0;
    for (let tries = 0; added < total && tries < total * 24; tries++) {
      let x, z;
      if (anchors) {
        const [cx, cz] = anchors[Math.floor(R() * anchors.length)];
        const a = R() * Math.PI * 2, d = (opts.minOff || 0) + spread * Math.sqrt(R());
        x = cx + Math.cos(a) * d;
        z = cz + Math.sin(a) * d;
      } else {
        const a = R() * Math.PI * 2;
        const r0 = opts.r0 ?? 6, r1 = opts.r1 ?? 64;
        const d = Math.sqrt(r0 * r0 + (r1 * r1 - r0 * r0) * R());
        x = Math.cos(a) * d;
        z = Math.sin(a) * d;
      }
      const rad = rMin + (rMax - rMin) * R();
      if (!spotOk(x, z, rad, { allowNearPath: !!opts.nearPath, allowNearApron: !!opts.nearApron, minBrook: opts.minBrook ?? 0.18, minTrail: opts.minTrail ?? 1.20 })) continue;
      if (!anchors) {
        const cl = vnoise3(x * 0.16 + 2.3, 0, z * 0.16 - 4.1);
        if (R() > 0.28 + cl * 0.85) continue;
      }
      const h = hMin + (hMax - hMin) * Math.pow(R(), 1.15);
      addHummock(x, z, rad, h);
      added++;
      // Snuggle 1-2 smaller companion pillows around every larger mound so mounds read as organic rolling beds!
      const buddies = rad > 0.70 ? (R() < 0.68 ? (R() < 0.45 ? 2 : 1) : 0) : 0;
      for (let b = 0; b < buddies && added < total; b++) {
        const ca = R() * Math.PI * 2, cd = rad * (0.55 + 0.40 * R());
        const sx = x + Math.cos(ca) * cd, sz = z + Math.sin(ca) * cd;
        const sr = rad * (0.45 + 0.34 * R());
        if (spotOk(sx, sz, sr, { allowNearPath: !!opts.nearPath, allowNearApron: !!opts.nearApron, minBrook: opts.minBrook ?? 0.18, minTrail: opts.minTrail ?? 1.20 })) {
          addHummock(sx, sz, sr, h * (0.52 + 0.38 * R()));
          added++;
        }
      }
    }
  }

  // Framing foreground moss hummock clusters along south cobble yard edge (mirrors concept 01 pillows!)
  const yardFraming = [
    [-2.2, 9.0, 1.08, 0.28], [-3.5, 9.4, 1.32, 0.34], [-1.5, 10.4, 0.82, 0.22], [-2.8, 10.6, 1.15, 0.30],
    [-4.8, 8.0, 1.20, 0.32], [-5.4, 6.2, 1.05, 0.26], [-4.2, 4.4, 0.88, 0.20], [-6.2, 7.6, 1.28, 0.34],
    [2.1, 9.2, 1.10, 0.28], [3.4, 9.8, 1.38, 0.36], [1.7, 10.6, 0.80, 0.22], [2.9, 10.9, 1.22, 0.32],
    [4.6, 8.4, 1.20, 0.30], [5.4, 6.6, 1.12, 0.28], [4.5, 4.2, 0.94, 0.22], [5.9, 9.4, 1.26, 0.34],
    [-4.8, -1.6, 1.15, 0.30], [4.5, -1.4, 1.12, 0.28],
  ];
  for (const [fx, fz, fr, fh] of yardFraming) {
    if (spotOk(fx, fz, fr * 0.65, { allowNearPath: true, allowNearApron: true, minBrook: 0.15 })) {
      addHummock(fx, fz, fr, fh);
    }
  }

  // Ecological distribution extending smoothly from yard to 64m (eliminates 28m cutoff!)
  scatterHummocks(360, roots, 2.0, 0.62, 1.48, 0.15, 0.36, { minOff: 0.36, nearPath: true });
  scatterHummocks(240, pathEdges, 1.55, 0.54, 1.32, 0.14, 0.33, { nearPath: true });
  scatterHummocks(260, banks, 1.45, 0.55, 1.35, 0.16, 0.38, { minBrook: 0.10 });
  scatterHummocks(460, null, 0, 0.72, 1.62, 0.16, 0.40, { r0: 6, r1: 36, nearPath: true });
  scatterHummocks(360, null, 0, 1.10, 2.40, 0.22, 0.48, { r0: 32, r1: 64 });

  // 2) Mossy Rotting Stumps (~36 instances: hero accents in yard edge, forest floor, brook bank & path edge)
  const stumps = [];
  const heroStumps = [
    [-12.6, 0.5, 1.05, 0.86, 0.8],   // Forest floor left-midground hero stump (concept 02!)
    [-15.2, -2.4, 0.88, 0.72, 2.1],  // Forest floor deeper stump
    [9.4, 8.6, 0.92, 0.76, 1.9],     // Brook left-foreground mossy stump (concept 03!)
    [12.8, 7.2, 0.84, 0.68, 0.6],    // Brook right bank stump (concept 03)
    [5.2, 22.8, 0.90, 0.74, 0.5],    // Forest path right shoulder stump (concept 04!)
    [-5.6, 2.8, 0.76, 0.60, 2.9],    // Yard left forest edge stump
  ];
  for (const [sx, sz, rad, h, yaw] of heroStumps) {
    if (spotOk(sx, sz, rad * 0.55, { allowNearPath: true, minBrook: 0.22, minTrail: 1.7 }) && !nearTree(sx, sz, 0.85)) {
      stumps.push([sx, sz, rad, h, yaw, stumps.length % stumpGeos.length]);
    }
  }
  for (let tries = 0; stumps.length < 36 && tries < 650; tries++) {
    const a = R() * Math.PI * 2;
    const d = 6.5 + Math.sqrt(R()) * 44;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const rad = 0.58 + R() * 0.44;
    if (!spotOk(x, z, rad + 0.28, { minBrook: 0.32, minTrail: 1.9 })) continue;
    if (nearTree(x, z, 1.20)) continue;
    if (stumps.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < 4.2)) continue;
    stumps.push([x, z, rad, 0.48 + R() * 0.46, R() * Math.PI * 2, Math.floor(R() * stumpGeos.length)]);
  }

  // 3) Moss-Draped Fallen Logs (~26 instances: yard right edge, brook bank, forest floor & path edge)
  const logs = [];
  const heroLogs = [
    [4.6, 2.3, 0.82, 0.24],          // Cabin yard right side fallen log (concept 01!)
    [13.0, 5.2, 0.92, -0.32],        // Brook far right bank fallen log (concept 03!)
    [6.6, 25.4, 0.95, 0.16],         // Forest path right forest fallen log (concept 04!)
    [-14.2, -3.6, 1.02, 0.58],       // Forest floor depth fallen log (concept 02)
  ];
  for (const [lx, lz, sc, yaw] of heroLogs) {
    if (spotOk(lx, lz, 0.95 * sc, { allowNearApron: true, minBrook: 0.38, minTrail: 2.0 }) && !nearTree(lx, lz, 0.90)) {
      logs.push([lx, lz, sc, yaw, logs.length % logGeos.length]);
    }
  }
  for (let tries = 0; logs.length < 26 && tries < 650; tries++) {
    const a = R() * Math.PI * 2;
    const d = 7.5 + Math.sqrt(R()) * 44;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const sc = 0.72 + R() * 0.48;
    if (!spotOk(x, z, 1.35 * sc, { minBrook: 0.48, minTrail: 2.4 })) continue;
    if (nearTree(x, z, 1.40)) continue;
    if (logs.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < 6.0)) continue;
    logs.push([x, z, sc, R() * Math.PI * 2, Math.floor(R() * logGeos.length)]);
  }

  // 4) Upgraded Moss-Capped Nordic Granite Boulders (~70 instances across yard, forest floor, brook banks & path)
  const boulders = [];
  const heroBoulders = [
    [-5.6, 0.7, 1.02, 0.64, 0.88, 0.6],   // Yard left mossy boulder (concept 01!)
    [5.3, 6.2, 0.94, 0.56, 0.82, 2.1],    // Yard right mossy boulder (concept 01!)
    [-13.8, -0.4, 1.12, 0.68, 0.92, 1.2], // Forest floor left-midground mossy boulder (concept 02!)
    [7.4, 7.2, 0.90, 0.54, 0.80, 0.4],    // Brook bank left boulder (concept 03)
    [12.8, 9.8, 0.86, 0.52, 0.78, 2.6],   // Brook bank right boulder (concept 03)
    [7.4, 28.6, 1.10, 0.66, 0.94, 1.7],   // Forest path mossy boulders tucked naturally in right forest (concept 04!)
    [9.2, 31.4, 1.24, 0.72, 1.06, 0.9],   // Forest path deeper boulder
  ];
  for (const [bx, bz, sx, sy, sz, yaw] of heroBoulders) {
    if (spotOk(bx, bz, Math.max(sx, sz) * 0.70, { allowNearPath: true, allowNearApron: true, minBrook: 0.24, minTrail: 1.8 })) {
      boulders.push([bx, bz, sx, sy, sz, yaw]);
    }
  }
  for (let tries = 0; boulders.length < 70 && tries < 950; tries++) {
    const useBank = boulders.length < 24 && banks.length && R() < 0.45;
    let x, z;
    if (useBank) {
      const [cx, cz] = banks[Math.floor(R() * banks.length)];
      const a = R() * Math.PI * 2, d = 0.4 + R() * 2.2;
      x = cx + Math.cos(a) * d; z = cz + Math.sin(a) * d;
    } else {
      const a = R() * Math.PI * 2, d = 7.0 + Math.sqrt(R()) * 48;
      x = Math.cos(a) * d; z = Math.sin(a) * d;
    }
    const base = 0.44 + Math.pow(R(), 1.60) * 0.98;
    const sx = base * (0.9 + 0.35 * R()), sy = base * (0.44 + 0.22 * R()), sz = base * (0.85 + 0.35 * R());
    if (!spotOk(x, z, Math.max(sx, sz) * 0.9, { minBrook: useBank ? 0.18 : 0.45, minTrail: 2.1 })) continue;
    if (nearTree(x, z, 1.25)) continue;
    if (boulders.some(([ox, oz]) => Math.hypot(ox - x, oz - z) < 2.2)) continue;
    boulders.push([x, z, sx, sy, sz, R() * Math.PI * 2]);
    // Companion smaller stone nested beside larger boulder
    if (boulders.length < 70 && base > 0.72 && R() < 0.45) {
      const ca = R() * Math.PI * 2, cd = base * 1.12;
      const cx = x + Math.cos(ca) * cd, cz = z + Math.sin(ca) * cd;
      const cSc = base * (0.40 + 0.24 * R());
      if (spotOk(cx, cz, cSc, { minBrook: 0.18, minTrail: 1.8 })) {
        boulders.push([cx, cz, cSc * 1.1, cSc * 0.52, cSc * 0.95, R() * Math.PI * 2]);
      }
    }
  }

  // 5) 3D Scattered Fallen Spruce Twigs (~360 clusters -> 1 draw call, gives authentic close-up forest floor debris!)
  const twigs = [];
  for (let tries = 0; twigs.length < 360 && tries < 2400; tries++) {
    const nearYard = twigs.length < 150;
    const a = R() * Math.PI * 2;
    const d = nearYard ? (3.4 + Math.sqrt(R()) * 14.0) : (10.0 + Math.sqrt(R()) * 28.0);
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(x) < 2.4 && Math.abs(z) < 2.3) continue;
    if (distToStone(x, z) < 0.25) continue;
    const q = brookAt(x, z, 5);
    if (q.k > 0.02 && q.d - q.w < 0.72) continue;
    // Keep bare door threshold clear while allowing crisp twigs along yard edges & pine needle carpets
    if (x > -2.4 && x < 2.2 && z > 2.0 && z < 6.4 && R() < 0.82) continue;
    twigs.push([x, z, 0.75 + R() * 0.75, R() * Math.PI * 2]);
  }

  // Helper to orient an object cleanly to terrain slope in home-cabin coordinates
  const up = new THREE.Vector3(0, 1, 0), slopeN = new THREE.Vector3(), slopeQ = new THREE.Quaternion(), yawQ = new THREE.Quaternion();
  const o = new THREE.Object3D(), tint = new THREE.Color();
  const homeH = (x, z) => terrainH(x - terrain.ox, z - terrain.oz);
  function alignSlope(x, z, yaw, tiltWeight = 0.85) {
    const dx = homeH(x + 0.35, z) - homeH(x - 0.35, z);
    const dz = homeH(x, z + 0.35) - homeH(x, z - 0.35);
    slopeN.set(-dx * tiltWeight, 0.70, -dz * tiltWeight).normalize();
    slopeQ.setFromUnitVectors(up, slopeN);
    yawQ.setFromAxisAngle(up, yaw);
    o.quaternion.copy(slopeQ).multiply(yawQ);
  }

  // Instantiate Moss Hummocks (3 variant InstancedMeshes -> 3 draw calls total)
  const hummockBuckets = hummockGeos.map(() => []);
  for (const item of hummocks) hummockBuckets[item[5]].push(item);
  hummockBuckets.forEach((list, idx) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(hummockGeos[idx], hummockMat, list.length);
    im.name = `hq_moss_hummocks_${idx}`;
    list.forEach(([x, z, rad, h, yaw], i) => {
      const y = groundY + homeH(x, z);
      o.position.set(x, y - 0.032, z);
      alignSlope(x, z, yaw, 0.92);
      o.scale.set(rad, h, rad * (0.86 + 0.28 * R()));
      o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
      // Earthy Nordic woodland moss palette: muted sage-olive, warm olive-moss, golden-ochre sphagnum & dry russet peat (zero dark spinach green!).
      const br = 0.78 + 0.34 * R();
      const tone = R();
      if (tone < 0.26) {
        tint.setRGB(br * 0.98, br * 0.94, br * 0.78, THREE.SRGBColorSpace); // muted sage-olive moss
      } else if (tone < 0.54) {
        tint.setRGB(br * 1.08, br * 0.98, br * 0.72, THREE.SRGBColorSpace); // warm olive-moss
      } else if (tone < 0.80) {
        tint.setRGB(br * 1.14, br * 0.98, br * 0.64, THREE.SRGBColorSpace); // golden-olive sphagnum
      } else {
        tint.setRGB(br * 1.06, br * 0.90, br * 0.64, THREE.SRGBColorSpace); // muted khaki-peat dry moss
      }
      im.setColorAt(i, tint);
    });
    im.computeBoundingSphere();
    im.receiveShadow = true;
    im.castShadow = false;
    im.raycast = () => {};
    im.layers.set(OUT_LAYER);
    group.add(im);
  });

  // Instantiate Mossy Stumps
  const stumpBuckets = stumpGeos.map(() => []);
  for (const item of stumps) stumpBuckets[item[5]].push(item);
  stumpBuckets.forEach((list, idx) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(stumpGeos[idx], woodMat, list.length);
    im.name = `hq_mossy_stumps_${idx}`;
    list.forEach(([x, z, rad, h, yaw], i) => {
      const y = groundY + homeH(x, z);
      o.position.set(x, y - 0.03, z);
      alignSlope(x, z, yaw, 0.35);
      o.scale.set(rad, h, rad * (0.92 + 0.16 * R()));
      o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
      const br = 0.88 + 0.24 * R();
      tint.setRGB(br, br, br * 0.96, THREE.SRGBColorSpace);
      im.setColorAt(i, tint);
    });
    im.computeBoundingSphere();
    im.castShadow = true;
    im.receiveShadow = true;
    im.raycast = () => {};
    im.layers.set(OUT_LAYER);
    group.add(im);
  });

  // Instantiate Fallen Logs
  const logBuckets = logGeos.map(() => []);
  for (const item of logs) logBuckets[item[4]].push(item);
  logBuckets.forEach((list, idx) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(logGeos[idx], woodMat, list.length);
    im.name = `hq_fallen_logs_${idx}`;
    list.forEach(([x, z, sc, yaw], i) => {
      const y = groundY + homeH(x, z);
      o.position.set(x, y - 0.04, z);
      alignSlope(x, z, yaw, 0.78);
      o.scale.set(sc, sc * (0.92 + 0.16 * R()), sc * (0.94 + 0.14 * R()));
      o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
      const br = 0.88 + 0.24 * R();
      tint.setRGB(br, br * 0.98, br * 0.94, THREE.SRGBColorSpace);
      im.setColorAt(i, tint);
    });
    im.computeBoundingSphere();
    im.castShadow = true;
    im.receiveShadow = true;
    im.raycast = () => {};
    im.layers.set(OUT_LAYER);
    group.add(im);
  });

  // Instantiate 3D Fallen Twigs (buried beneath deep winter snow when uSnow > 0.38!)
  let twigMesh = null;
  if (twigs.length) {
    const tIM = new THREE.InstancedMesh(twigGeo, woodMat, twigs.length);
    tIM.name = 'hq_fallen_twigs';
    twigs.forEach(([x, z, sc, yaw], i) => {
      const y = groundY + homeH(x, z);
      o.position.set(x, y, z);
      alignSlope(x, z, yaw, 0.95);
      o.scale.set(sc, sc * 0.9, sc);
      o.updateMatrix();
      tIM.setMatrixAt(i, o.matrix);
      const br = 0.78 + 0.34 * R();
      tint.setRGB(br * 1.04, br * 0.96, br * 0.86, THREE.SRGBColorSpace);
      tIM.setColorAt(i, tint);
    });
    tIM.computeBoundingSphere();
    tIM.receiveShadow = true;
    tIM.castShadow = false;
    tIM.raycast = () => {};
    tIM.layers.set(OUT_LAYER);
    group.add(tIM);
    twigMesh = tIM;
  }

  // Instantiate Mossy Granite Boulders
  if (boulders.length) {
    const bIM = new THREE.InstancedMesh(rockGeo, rockMat, boulders.length);
    bIM.name = 'hq_nordic_boulders';
    boulders.forEach(([x, z, sx, sy, sz, yaw], i) => {
      const y = groundY + homeH(x, z);
      o.position.set(x, y + sy * 0.12, z);
      alignSlope(x, z, yaw, 0.55);
      o.scale.set(sx, sy, sz);
      o.updateMatrix();
      bIM.setMatrixAt(i, o.matrix);
      const br = 0.84 + 0.26 * R();
      tint.setRGB(br * 0.96, br, br * 1.02, THREE.SRGBColorSpace);
      bIM.setColorAt(i, tint);
    });
    bIM.computeBoundingSphere();
    bIM.castShadow = true;
    bIM.receiveShadow = true;
    bIM.raycast = () => {};
    bIM.layers.set(OUT_LAYER);
    group.add(bIM);
  }

  group.layers.set(OUT_LAYER);
  scene.add(group);
  return {
    group,
    twigMesh,
    materials: [hummockMat, woodMat],
    counts: { hummocks: hummocks.length, stumps: stumps.length, logs: logs.length, boulders: boulders.length, twigs: twigs.length },
  };
}

// Build a true 3D sculpted snow footprint mesh (raised displaced snow rim + depressed boot/paw cavity).
// Outer skirt sits cleanly on ground (y=0.001) so it NEVER z-fights or clips beneath flat terrain,
// while the raised rim (+2.8cm) and deep blue-shadowed cavity create real parallax from low FP angles.
function make3DFootprintGeometry(kind) {
  const smin = (a, b, k) => {
    const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
    return b * (1 - h) + a * h - k * h * (1 - h);
  };
  const ell = (x, y, cx, cy, rx, ry) => Math.hypot((x - cx) / rx, (y - cy) / ry) - 1;

  let w, l, sx, sz, rimH, distFn;
  if (kind === 'boot') {
    w = 0.27; l = 0.45; sx = 16; sz = 24; rimH = 0.044;
    distFn = (x, y) => {
      const fore = ell(x, y, 0, -0.22, 0.48, 0.42);
      const heel = ell(x, y, 0, 0.38, 0.39, 0.26);
      return smin(fore, heel, 0.35);
    };
  } else if (kind === 'hind') {
    w = 0.15; l = 0.25; sx = 12; sz = 16; rimH = 0.026;
    distFn = (x, y) => {
      let d = ell(x, y, 0, 0.18, 0.28, 0.44);
      for (const tx of [-0.36, -0.12, 0.12, 0.36]) {
        d = smin(d, ell(x, y, tx, -0.40 + Math.abs(tx) * 0.25, 0.14, 0.14), 0.22);
      }
      return d;
    };
  } else {
    w = 0.12; l = 0.12; sx = 10; sz = 10; rimH = 0.020;
    distFn = (x, y) => {
      let d = ell(x, y, 0, 0.08, 0.38, 0.40);
      for (const tx of [-0.22, 0.22]) d = smin(d, ell(x, y, tx, -0.38, 0.18, 0.18), 0.22);
      return d;
    };
  }

  const g = new THREE.PlaneGeometry(w, l, sx, sz);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const cols = new Float32Array(p.count * 3);
  const ss = THREE.MathUtils.smoothstep;

  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i), pz = p.getZ(i);
    // Normalized [-1, 1] space
    const nx = px / (w * 0.5), nz = pz / (l * 0.5);
    const edgeFade = (1 - ss(Math.hypot(nx, nz), 0.72, 0.98));
    const d = distFn(nx, nz);
    const grain = (vnoise3(nx * 5.2 + 1.3, 0, nz * 5.2 - 2.7) - 0.5) * 0.14;
    // Cavity depth (1 deep inside sole, 0 outside)
    const cavity = 1 - ss(d + grain * 0.4, -0.28, 0.08);
    // Raised compressed snow bank around perimeter (peaking around d = 0.18..0.30)
    const rim = Math.exp(-Math.pow((d - 0.20 + grain * 0.35) / 0.19, 2)) * edgeFade;
    const height = (rim * rimH * (0.85 + 0.30 * vnoise3(nx * 7.5, 1.2, nz * 7.5))) + (1 - cavity) * 0.004 * edgeFade;
    p.setY(i, Math.max(0.001, height));
    // Encode cavity depth (R), rim crest (G), outer fade alpha (B) in vertex color
    const alpha = clamp(Math.max(cavity, rim * 1.15) * edgeFade * 1.35, 0, 1);
    cols[i * 3] = cavity;
    cols[i * 3 + 1] = rim;
    cols[i * 3 + 2] = alpha;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  g.computeBoundingBox();
  g.userData.hq3DPrint = true;
  return g;
}

function upgradeFootprintMaterial(mat, cover, envMap) {
  if (!mat || mat.userData?.hqPrintUpgraded) return;
  mat.userData.hqPrintUpgraded = true;
  mat.map = null;
  mat.alphaMap = null;
  mat.normalMap = null;
  mat.vertexColors = true;
  mat.color.setHex(0xffffff);
  mat.roughness = 0.88;
  mat.metalness = 0.0;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.opacity = 1.0;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -4;
  if (envMap) mat.envMap = envMap;

  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.() || 'snow-pit';
  mat.customProgramCacheKey = () => prevKey + ':hq-3d-print-v1';
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.uPrintSnow = cover.uSnow;
    sh.vertexShader = 'varying vec3 vFpPack;\nvarying vec3 vFpW;\n' + sh.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        vFpPack = color.rgb;
        vColor.rgb = vec3(1.0);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 fpWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fpWp = instanceMatrix * fpWp;
        #endif
        vFpW = (modelMatrix * fpWp).xyz;`);
    sh.fragmentShader = 'varying vec3 vFpPack;\nvarying vec3 vFpW;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float cav = vFpPack.r;
          float rim = vFpPack.g;
          float mask = vFpPack.b;
          // Smooth fine powder snow crystal grain (replaces blocky 2cm floor() cells!)
          float snowGrain = 0.5 + 0.28 * sin(vFpW.x * 38.0 + vFpW.z * 31.0) * cos(vFpW.z * 43.0 - vFpW.x * 29.0)
            + 0.22 * sin(vFpW.x * 82.0 - vFpW.z * 74.0);
          // High-relief sculpted snow pit: seamless feathered outer rim, deep shadowed recessed sole & directional wall contrast!
          float wallSlope = clamp(dot(normalize(vNormal), normalize(vec3(0.35, 0.72, 0.60))), 0.0, 1.0);
          vec3 rimCol = vec3(0.90, 0.93, 0.98) * (0.94 + 0.10 * snowGrain);
          vec3 wallCol = mix(vec3(0.32, 0.42, 0.60), vec3(0.76, 0.82, 0.92), wallSlope);
          vec3 pitCol = vec3(0.24, 0.34, 0.52) * (0.85 + 0.22 * snowGrain);
          vec3 snowCol = mix(rimCol, wallCol, smoothstep(0.06, 0.48, cav));
          snowCol = mix(snowCol, pitCol, smoothstep(0.42, 0.92, cav));
          snowCol += vec3(0.065, 0.072, 0.085) * rim * (1.0 - cav) * wallSlope;
          diffuseColor.rgb = snowCol;
          // Feather outer rim gently so no bright ring decal edge appears; keep inner pit solid & crisp!
          float innerAlpha = smoothstep(0.05, 0.30, cav);
          float rimAlpha = smoothstep(0.26, 0.78, mask) * 0.72;
          diffuseColor.a = clamp(max(innerAlpha * 0.98, rimAlpha), 0.0, 0.98);
        }`);
  };
  mat.needsUpdate = true;
}

// Sculpted 3D snow drift collar hugging landmark spruce roots (transparent feathered outer skirt -> zero hard polygon edge!).
function makeSnowCollar(cover, textures, envMap, seed = 31) {
  const g = new THREE.CylinderGeometry(0.28, 1.38, 0.24, 32, 8, true);
  const p = g.attributes.position;
  const skirt = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = clamp((y + 0.12) / 0.24, 0, 1); // 0 at outer ground edge, 1 at trunk hug
    skirt[i] = t;
    const a = Math.atan2(z, x);
    const lobe = 0.80 + 0.22 * Math.sin(a * 3 + seed) + 0.14 * Math.cos(a * 5 - seed * 0.7);
    const smoothT = t * t * (3 - 2 * t);
    const ny = smoothT * 0.18 * (0.78 + 0.28 * vnoise3(x * 2.0 + seed, 0, z * 2.0));
    p.setXYZ(i, x * lobe, ny + 0.004, z * lobe);
  }
  g.setAttribute('aCollarT', new THREE.BufferAttribute(skirt, 1));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xdbe6f5,
    roughness: 0.88,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    envMap,
  });
  mat.envMapIntensity = scene.environmentIntensity;
  mat.customProgramCacheKey = () => 'hq-snow-collar-v4';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = cover.uSnow;
    sh.uniforms.uCollarNor = { value: textures.mud.nor_gl };
    sh.vertexShader = 'attribute float aCollarT;\nuniform float uSnow;\nvarying vec3 vCollarW;\nvarying float vCollarT;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vCollarT = aCollarT;
        transformed.y *= smoothstep(0.15, 0.75, uSnow);
        vCollarW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = 'uniform float uSnow;\nuniform sampler2D uCollarNor;\nvarying vec3 vCollarW;\nvarying float vCollarT;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (uSnow < 0.18) discard;
        float n = 0.5 + 0.5 * sin(vCollarW.x * 4.6 + vCollarW.z * 3.9) * cos(vCollarW.x * 2.7 - vCollarW.z * 5.4);
        float cGrain = 0.5 + 0.5 * sin(vCollarW.x * 28.0 + vCollarW.z * 24.0) * cos(vCollarW.z * 33.0 - vCollarW.x * 19.0);
        // Match powdery cool winter snow with crisp crystal grain + feathered outer alpha.
        diffuseColor.rgb = mix(vec3(0.68, 0.78, 0.93), vec3(0.92, 0.95, 0.99), smoothstep(0.18, 0.84, n * 0.65 + vCollarT * 0.35)) * (0.91 + 0.14 * cGrain);
        diffuseColor.a = smoothstep(0.02, 0.58, vCollarT + 0.14 * (n - 0.5)) * smoothstep(0.18, 0.55, uSnow);`)
      .replace('#include <lights_physical_fragment>', `{
        vec2 cRaw = fract(vCollarW.xz * 2.2);
        vec2 cUV = vec2((0.0625 + cRaw.x * 0.875) * 0.5, 0.0625 + cRaw.y * 0.875);
        vec3 cn = textureGrad(uCollarNor, cUV, clamp(dFdx(vCollarW.xz * 2.2) * vec2(0.4375, 0.875), -0.025, 0.025), clamp(dFdy(vCollarW.xz * 2.2) * vec2(0.4375, 0.875), -0.025, 0.025)).xyz * 2.0 - 1.0;
        vec3 cp = mat3(viewMatrix) * vec3(cn.x * 0.58, 0.0, cn.y * 0.58);
        normal = normalize(normal + 0.72 * (cp - normal * dot(normal, cp)));
        roughnessFactor = 0.86 + 0.10 * (1.0 - n);
      }
      #include <lights_physical_fragment>`);
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  mesh.layers.set(OUT_LAYER);
  return { mesh, mat };
}

// Enhance landmark spruce trunk bark (d2_blaze, d3_spruce) with crisp rugged furrows + sparse windblown frost specks.
function enhanceLandmarkBark(mat, cover, textures, envMap) {
  if (!mat || mat.userData?.hqLandmarkBark) return;
  mat.userData.hqLandmarkBark = true;
  if (envMap && mat.isMeshStandardMaterial) {
    mat.envMap = envMap;
    mat.envMapIntensity = scene.environmentIntensity;
  }
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey?.() || 'bark';
  mat.customProgramCacheKey = () => prevKey + ':hq-landmark-bark-v3';
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.uBarkNor = { value: textures.wood.nor_gl };
    sh.uniforms.uBarkSnow = cover.uSnow;
    sh.vertexShader = 'varying vec3 vLBW, vLBN;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLBW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vLBN = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = 'uniform sampler2D uBarkNor;\nuniform float uBarkSnow;\nvarying vec3 vLBW, vLBN;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 bUV = vec2(atan(vLBN.x, vLBN.z) * 1.15, vLBW.y * 1.45);
          vec3 bNor = texture2D(uBarkNor, bUV).xyz * 2.0 - 1.0;
          float fissure = clamp(0.5 - bNor.x * 1.05, 0.0, 1.0);
          float ridge = clamp(0.5 + bNor.y * 0.9, 0.0, 1.0);
          float micro = 0.5 + 0.5 * sin(bUV.x * 26.0 + bUV.y * 18.0) * cos(bUV.y * 34.0 - bUV.x * 14.0);
          // Deep textured boreal spruce bark with dark vertical cracks & warm scaly plates
          diffuseColor.rgb *= mix(0.38, 1.24, fissure) * (0.86 + 0.28 * micro);
          // Crisp windblown snow caught strictly in bark crevices/ledges (never a flat grey paint smear at the base!)
          float creviceFrost = smoothstep(0.60, 0.88, ridge * 0.62 + micro * 0.48) * smoothstep(0.20, 0.78, uBarkSnow);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.85, 0.93), creviceFrost * 0.52);
        }`);
  };
  mat.needsUpdate = true;
}

// Decorate the d2_blaze forest clearing with realistic mossy snow boulders + foreground frosty conifer shrubs
// (strictly non-interactive, OUT_LAYER, clear of trail & sightline to the red-white ribbon).
function decorateBlazeTrail(blazeGroup, groundY, rockGeo, rockMat, bushGeo, bushMat, cover, textures, envMap, exterior) {
  if (!blazeGroup || blazeGroup.userData.hqDecorated) return null;
  blazeGroup.userData.hqDecorated = true;
  blazeGroup.updateWorldMatrix(true, true);
  // Find the exact world XZ centroid of the trunk's base vertices so the snow collar hugs the stem dead-center!
  const trunkPos = new THREE.Vector3();
  let sumX = 0, sumZ = 0, cnt = 0;
  const v = new THREE.Vector3();
  blazeGroup.traverse(o => {
    if (!o.isMesh || !o.userData?.markTrunk || !o.geometry?.attributes?.position) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
      if (v.y < groundY + 1.2) { sumX += v.x; sumZ += v.z; cnt++; }
    }
  });
  if (cnt > 0) trunkPos.set(sumX / cnt, groundY, sumZ / cnt);
  else blazeGroup.getWorldPosition(trunkPos);

  const c = trunkPos;
  const len = Math.hypot(c.x, c.z) || 1;
  const fwd = new THREE.Vector3(c.x / len, 0, c.z / len);
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const baseY = groundY + terrainH(c.x, c.z);

  const deco = new THREE.Group();
  deco.name = 'hq_blaze_deco';

  // 1) Organic sculpted snow collar hugging the exact trunk base cleanly
  const collar = makeSnowCollar(cover, textures, envMap, 47);
  collar.mesh.position.set(c.x, baseY, c.z);
  collar.mesh.scale.set(1.26, 1.05, 1.26);
  deco.add(collar.mesh);
  if (exterior) exterior.add(collar.mat);

  // 2) Prominent smooth mossy snow-capped boulders framing the right side of the blazed spruce (matches target 04!)
  const boulderSpecs = [
    [1.68, -1.55, 1.12, 0.68, 0.94, 0.4],
    [2.52, -1.62, 0.78, 0.54, 0.72, 1.9],
    [1.22, -1.96, 0.60, 0.42, 0.56, 2.7],
    [2.16, -2.14, 0.38, 0.26, 0.36, 0.9],
    [3.15, 0.25, 0.88, 0.56, 0.78, 1.2],
    [3.75, -0.08, 0.46, 0.30, 0.42, 2.4],
  ];
  const bIM = new THREE.InstancedMesh(rockGeo, rockMat, boulderSpecs.length);
  const o = new THREE.Object3D();
  const tint = new THREE.Color();
  boulderSpecs.forEach(([ro, fo, sx, sy, sz, yaw], i) => {
    const wx = c.x + right.x * ro + fwd.x * fo;
    const wz = c.z + right.z * ro + fwd.z * fo;
    const wy = groundY + terrainH(wx, wz) + sy * 0.22;
    o.position.set(wx, wy, wz);
    o.rotation.set(0.08 * (i % 3 - 1), yaw, 0.06 * ((i + 1) % 3 - 1));
    o.scale.set(sx, sy, sz);
    o.updateMatrix();
    bIM.setMatrixAt(i, o.matrix);
    tint.setRGB(0.56, 0.60, 0.54, THREE.SRGBColorSpace);
    bIM.setColorAt(i, tint);
  });
  bIM.computeBoundingSphere();
  bIM.castShadow = true;
  bIM.receiveShadow = true;
  bIM.raycast = () => {};
  bIM.layers.set(OUT_LAYER);
  deco.add(bIM);

  // 3) Foreground frosted conifer shrub anchor at bottom-right of approach view (matches target 04!)
  const fgShrubSpecs = [
    [2.28, -3.45, 0.88, 0.66, 0.88, 0.5],
    [2.78, -3.12, 0.72, 0.56, 0.72, 2.1],
    [1.86, -3.62, 0.52, 0.42, 0.52, 3.8],
  ];
  const sIM = new THREE.InstancedMesh(bushGeo, bushMat, fgShrubSpecs.length);
  fgShrubSpecs.forEach(([ro, fo, sx, sy, sz, yaw], i) => {
    const wx = c.x + right.x * ro + fwd.x * fo;
    const wz = c.z + right.z * ro + fwd.z * fo;
    const wy = groundY + terrainH(wx, wz) - 0.06;
    o.position.set(wx, wy, wz);
    o.rotation.set(0, yaw, 0);
    o.scale.set(sx, sy, sz);
    o.updateMatrix();
    sIM.setMatrixAt(i, o.matrix);
    tint.setHex(0x464834);
    sIM.setColorAt(i, tint);
  });
  sIM.computeBoundingSphere();
  sIM.castShadow = true;
  sIM.receiveShadow = true;
  sIM.raycast = () => {};
  sIM.layers.set(OUT_LAYER);
  deco.add(sIM);

  deco.layers.set(OUT_LAYER);
  // Attach to blazeGroup in local space so Day-3 world shifts move blaze decorations seamlessly with the landmark!
  const invBlaze = blazeGroup.matrixWorld.clone().invert();
  deco.applyMatrix4(invBlaze);
  blazeGroup.add(deco);
  return deco;
}

// Sculpt soft, thick pillowy snow drifts on roof slabs without touching weather.js!
// Replaces weather.js's high-frequency regular washboard ripples with deep organic snow pillows & twilight sky luminosity.
function smoothRoofSnowSlabs(roofWx, textures, envMap, exterior) {
  if (!roofWx?.sides?.length || roofWx.hqSmoothed) return;
  roofWx.hqSmoothed = true;
  const F = roofWx.fit;
  const L = F.len, W = F.zL - 0.05;
  for (const S of roofWx.sides) {
    const o = S.base;
    if (o) {
      for (let i = 0; i < o.length; i += 3) {
        const x = o[i], y = o[i + 1], z = o[i + 2];
        if (y > 0.15) {
          // Generous thick pillowy snow drifts with soft organic swells & gently rolled eave overhang
          const swell1 = 0.22 * Math.sin(z * 1.15 + x * 0.75 + S.sg) * Math.cos(x * 1.05 - z * 0.55);
          const swell2 = 0.11 * Math.sin(z * 2.4 - x * 1.65 + 1.3 * S.sg);
          const eaveLip = 0.18 * Math.exp(-Math.pow((x - (L - 0.18)) / 0.22, 2));
          const drift = 1.08 + swell1 + swell2 + eaveLip;
          const edgeRound = Math.min(1, (L - x) * 4.0 + 0.42) * Math.min(1, x * 4.5 + 0.46) * Math.min(1, (W * 0.5 - Math.abs(z)) * 4.2 + 0.44);
          o[i + 1] = drift * edgeRound;
        }
      }
      S.built = -1; // Force weather.js fitSlab to recompute vertex positions & smooth normals on next frame
    }
    if (S.slab?.material && !S.slab.material.userData?.hqRoofSnow) {
      S.slab.material.userData.hqRoofSnow = true;
      const m = S.slab.material;
      if (envMap) { m.envMap = envMap; m.envMapIntensity = scene.environmentIntensity; if (exterior) exterior.add(m); }
      const prev = m.onBeforeCompile;
      const pk = m.customProgramCacheKey?.() || 'patchySnow';
      m.customProgramCacheKey = () => pk + ':hq-soft-roof-snow-v3';
      m.onBeforeCompile = function (sh, r) {
        if (prev) prev.call(this, sh, r);
        sh.uniforms.uRoofSnowNor = { value: textures.mud.nor_gl };
        sh.fragmentShader = 'uniform sampler2D uRoofSnowNor;\n' + sh.fragmentShader
          .replace('#include <lights_physical_fragment>', `{
            vec2 rf1 = fract(vSnowP * 0.52), rf2 = fract(vSnowP * 1.45 + vec2(0.37, 0.61));
            vec2 ru1 = vec2((0.0625 + rf1.x * 0.875) * 0.5, 0.0625 + rf1.y * 0.875);
            vec2 ru2 = vec2((0.0625 + rf2.x * 0.875) * 0.5, 0.0625 + rf2.y * 0.875);
            vec2 rg1x = clamp(dFdx(vSnowP * 0.52) * vec2(0.4375, 0.875), -0.025, 0.025);
            vec2 rg1y = clamp(dFdy(vSnowP * 0.52) * vec2(0.4375, 0.875), -0.025, 0.025);
            vec2 rg2x = clamp(dFdx(vSnowP * 1.45) * vec2(0.4375, 0.875), -0.025, 0.025);
            vec2 rg2y = clamp(dFdy(vSnowP * 1.45) * vec2(0.4375, 0.875), -0.025, 0.025);
            vec3 sn1 = textureGrad(uRoofSnowNor, ru1, rg1x, rg1y).xyz * 2.0 - 1.0;
            vec3 sn2 = textureGrad(uRoofSnowNor, ru2, rg2x, rg2y).xyz * 2.0 - 1.0;
            float rGrain = 0.5 + 0.5 * sin(vSnowP.x * 26.0 + vSnowP.y * 22.0) * cos(vSnowP.y * 31.0 - vSnowP.x * 19.0);
            vec2 grad = sn1.xy * 0.42 + sn2.xy * 0.34 + vec2(sin(vSnowP.x * 34.0), cos(vSnowP.y * 37.0)) * 0.14;
            vec3 sp = mat3(viewMatrix) * vec3(grad.x, 0.0, grad.y);
            normal = normalize(normal + 0.74 * (sp - normal * dot(normal, sp)));
            // Crisp dry powder snow shading variation (cool shaded troughs, powdery pale-white crests)
            float pillow = clamp(0.5 + 0.5 * (sn1.z * 0.6 + sin(vSnowP.x * 2.4 + vSnowP.y * 1.8) * 0.4), 0.0, 1.0);
            diffuseColor.rgb *= mix(vec3(0.84, 0.90, 1.04), vec3(1.14, 1.16, 1.20), pillow) * (0.92 + 0.12 * rGrain);
            roughnessFactor = mix(0.90, 0.80, pillow);
          }
          #include <lights_physical_fragment>
          material.specularColor = mix(material.specularColor, vec3(0.042), 0.65);`)
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
            // Cool moonlit-twilight sky lift & soft icy rim so thick roof snow never flattens into dark grey plastic!
            vec3 wUpN = normalize(inverseTransformDirection(normal, viewMatrix));
            float skyFace = smoothstep(0.10, 0.85, wUpN.y);
            float rimG = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 2.4);
            float snowDrift = 0.5 + 0.5 * sin(vSnowP.x * 2.2 - vSnowP.y * 1.6);
            reflectedLight.indirectDiffuse += material.diffuseColor * vec3(0.11, 0.145, 0.215) * skyFace * (0.72 + 0.48 * snowDrift) * max(0.35, envMapIntensity);
            reflectedLight.indirectSpecular += vec3(0.055, 0.072, 0.105) * rimG * skyFace * max(0.35, envMapIntensity);`);
      };
      m.needsUpdate = true;
    }
  }
}

// Clearly visible crystalline winter icicles hanging along the cabin roof eaves (bold clusters at front-left eave!).
function buildEaveIcicles(fit, cover, envMap) {
  if (!fit) return null;
  const R = makeRng(809);
  const g = new THREE.ConeGeometry(0.019, 1.0, 7).rotateX(Math.PI).translate(0, -0.5, 0);
  const pts = [];
  const ex = fit.ex - 0.02, z0 = fit.zc - fit.zL * 0.46, z1 = fit.zc + fit.zL * 0.46;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 14; i++) {
      if (R() < 0.28) continue;
      const t = (i + 0.15 + 0.7 * R()) / 14;
      const z = z0 + (z1 - z0) * t;
      const frontCluster = (side < 0 && z > z1 - 1.15) ? 1.45 : 1.0;
      const len = (0.11 + Math.pow(R(), 1.5) * 0.26) * frontCluster;
      const rad = (0.75 + R() * 0.55) * (frontCluster > 1 ? 1.1 : 1.0);
      pts.push([side * ex, fit.eaveY - 0.02, z, rad, len]);
    }
  }
  const mat = new THREE.MeshStandardMaterial({
    color: 0xdbe8f8,
    emissive: 0x2a3a52,
    emissiveIntensity: 0.10,
    roughness: 0.14,
    metalness: 0.08,
    transparent: true,
    opacity: 0.78,
    envMap,
  });
  mat.customProgramCacheKey = () => 'hq-icicles-v2';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSnow = cover.uSnow;
    sh.vertexShader = 'uniform float uSnow;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed *= smoothstep(0.42, 0.82, uSnow);');
    sh.fragmentShader = 'uniform float uSnow;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\nif (uSnow < 0.44) discard;');
  };
  const im = new THREE.InstancedMesh(g, mat, pts.length);
  const o = new THREE.Object3D();
  pts.forEach(([x, y, z, r, l], i) => {
    o.position.set(x, y, z);
    o.rotation.set(0, R() * 6.28, 0);
    o.scale.set(r, l, r);
    o.updateMatrix();
    im.setMatrixAt(i, o.matrix);
  });
  im.computeBoundingSphere();
  im.name = 'hq_eave_icicles';
  im.raycast = () => {};
  im.layers.set(OUT_LAYER);
  scene.add(im);
  return { mesh: im, mat };
}

// Lift the chopping block (d2_block) wood bark out of black silhouette AND fix its snowRing
// (which previously lacked exterior envMap and got wood-lift, turning into a glowing bright white ring!).
function enhanceChoppingBlock(layers, cover, textures, envMap, exterior) {
  const blk = layers?.get?.('d2_block');
  if (!blk || blk.userData.hqBlockPolished) return;
  blk.userData.hqBlockPolished = true;
  blk.traverse(o => {
    if (!o.isMesh || !o.material) return;
    // Detect snowRing(0.3) TorusGeometry at the base of d2_block — blend it cleanly into twilight ground snow!
    if (o.geometry?.type === 'TorusGeometry') {
      const snowM = o.material.clone();
      snowM.color.setRGB(0.68, 0.74, 0.84, THREE.SRGBColorSpace);
      snowM.roughness = 0.82;
      snowM.metalness = 0.0;
      if (envMap) {
        snowM.envMap = envMap;
        snowM.envMapIntensity = scene.environmentIntensity;
        if (exterior) exterior.add(snowM);
      }
      snowM.needsUpdate = true;
      o.material = snowM;
      o.userData.hqSnowRing = true;
      o.visible = cover.uSnow.value > 0.06;
      // Tuck snow ring softly into the snow plane so it reads as a gentle drift rather than a sharp cutout collar
      o.scale.set(1.06, 1.06, 0.36);
      o.position.y = -0.022;
      return;
    }
    for (const m of [].concat(o.material)) {
      if (!m?.isMeshStandardMaterial || m.userData?.hqBlockMat) continue;
      // Skip transparent wood-chip decal circle and any bright snow material
      if (m.transparent) {
        if (envMap && !m.envMap) { m.envMap = envMap; m.envMapIntensity = scene.environmentIntensity; if (exterior) exterior.add(m); }
        continue;
      }
      m.userData.hqBlockMat = true;
      if (envMap) { m.envMap = envMap; m.envMapIntensity = scene.environmentIntensity; if (exterior) exterior.add(m); }
      const prev = m.onBeforeCompile;
      const pk = m.customProgramCacheKey?.() || 'blk';
      m.customProgramCacheKey = () => pk + ':hq-block-v2';
      m.onBeforeCompile = function (sh, r) {
        if (prev) prev.call(this, sh, r);
        sh.uniforms.uBlkSnow = cover.uSnow;
        sh.uniforms.uBlkNor = { value: textures.wood.nor_gl };
        sh.vertexShader = 'varying vec3 vBlkW, vBlkN;\n' + sh.vertexShader
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            vBlkW = (modelMatrix * vec4(transformed, 1.0)).xyz;
            vBlkN = normalize(mat3(modelMatrix) * objectNormal);`);
        sh.fragmentShader = 'uniform float uBlkSnow;\nuniform sampler2D uBlkNor;\nvarying vec3 vBlkW, vBlkN;\n' + sh.fragmentShader
          .replace('#include <lights_physical_fragment>', `{
            vec3 bn = normalize(vBlkN);
            vec2 buv = abs(bn.y) > 0.6 ? vBlkW.xz * 2.2 : vec2(atan(bn.x, bn.z) * 0.9, vBlkW.y * 2.4);
            vec3 dn = texture2D(uBlkNor, buv).xyz * 2.0 - 1.0;
            float ridge = clamp(0.5 - dn.x * 0.8, 0.0, 1.0);
            diffuseColor.rgb *= mix(0.84, 1.28, ridge);
            float frost = smoothstep(0.35, 0.88, uBlkSnow) * smoothstep(0.52, 0.90, ridge) * (1.0 - smoothstep(0.32, 0.78, vBlkW.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.70, 0.82), frost * 0.34);
            vec3 bp = mat3(viewMatrix) * vec3(dn.x, dn.y * 0.4, dn.x);
            normal = normalize(normal + 0.85 * (bp - normal * dot(normal, bp)));
          }
          #include <lights_physical_fragment>`)
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
            // Subtle cool snow-bounce & warm porch rim on dark timber only (never brightens snow caps!)
            float rim = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 2.6);
            float woodOnly = 1.0 - smoothstep(0.35, 0.65, dot(material.diffuseColor, vec3(0.333)));
            reflectedLight.indirectDiffuse += material.diffuseColor * vec3(0.14, 0.18, 0.26) * woodOnly * smoothstep(0.15, 0.80, uBlkSnow);
            reflectedLight.indirectSpecular += vec3(0.12, 0.10, 0.09) * rim * woodOnly * smoothstep(0.15, 0.80, uBlkSnow);`);
      };
      m.needsUpdate = true;
    }
  });
}

// Bind sky probe envMap onto late-spawned outdoor props (d2_stake, d2_cairn, d2_scene logs, d2_blaze, d3_spruce)
// so NONE of them ever inherit the bright warm indoor RoomEnvironment at night or twilight!
function syncLateOutdoorEnvMaps(layers, envMap, exterior) {
  if (!layers || !envMap) return;
  for (const lname of ['d2_block', 'd2_stake', 'd2_blaze', 'd2_cairn', 'd2_scene', 'd3_spruce', 'd2_rag']) {
    const grp = layers.get?.(lname);
    if (!grp) continue;
    grp.traverse(o => {
      if (!o.isMesh || !o.material) return;
      for (const m of [].concat(o.material)) {
        if (!m?.isMeshStandardMaterial) continue;
        if (m.envMap !== envMap) {
          m.envMap = envMap;
          m.envMapIntensity = scene.environmentIntensity;
          m.needsUpdate = true;
          if (exterior) exterior.add(m);
        }
      }
    });
  }
}

function createHQWorldAssets({ groundY, cover, textures, envMap, exterior, layers, fit, roofWx, outdoor }) {
  const shrubTex = makeShrubTexture(4);
  const bushGeo = makeHQBushGeometry(17);
  const lowBushGeo = makeHQBushGeometry(39, true);
  bushGeo.userData.species = 'bush1';
  lowBushGeo.userData.species = 'bush3';
  const bushMat = makeHQBushMaterial(shrubTex, cover, envMap);
  const rockGeo = makeHQRockGeometry(23);
  const rockMatShared = new THREE.MeshStandardMaterial({ color: 0x77736c, roughness: 0.88, envMap });
  enhanceRockMaterial(rockMatShared, cover, textures, envMap);
  if (exterior) { exterior.add(bushMat); exterior.add(rockMatShared); }
  const icicles = buildEaveIcicles(fit, cover, envMap);
  if (icicles && exterior) exterior.add(icicles.mat);
  smoothRoofSnowSlabs(roofWx, textures, envMap, exterior);

  // Natural mossy snowy boulder tucked deep under the left-rear spruces (visible in Shot 08, never intruding on Shot 01 edge!)
  const yardBoulder = new THREE.Mesh(rockGeo, rockMatShared);
  yardBoulder.position.set(-8.2, groundY + terrainH(-8.2 - terrain.ox, -3.8 - terrain.oz) + 0.18, -3.8);
  yardBoulder.scale.set(0.66, 0.44, 0.58);
  yardBoulder.rotation.set(0.1, 0.8, -0.05);
  yardBoulder.castShadow = true;
  yardBoulder.receiveShadow = true;
  yardBoulder.raycast = () => {};
  yardBoulder.layers.set(OUT_LAYER);
  scene.add(yardBoulder);

  const printGeos = {
    boot: make3DFootprintGeometry('boot'),
    hind: make3DFootprintGeometry('hind'),
    fore: make3DFootprintGeometry('fore'),
  };

  const micro = buildNordicMicroTerrain(groundY, cover, textures, envMap, layers, rockGeo, rockMatShared);
  if (exterior) for (const m of micro.materials) exterior.add(m);
  // Register Nordic micro-terrain & yardBoulder with OUTDOOR so Day-3 world shifts move them automatically (and align if already shifted!)
  if (Array.isArray(outdoor)) {
    micro.group.position.set(-terrain.ox, 0, -terrain.oz);
    yardBoulder.position.x -= terrain.ox;
    yardBoulder.position.z -= terrain.oz;
    outdoor.push(micro.group, yardBoulder);
  }

  const upgraded = new WeakSet();
  let lastScan = -Infinity;
  let bushCount = 0, rockCount = 0, printCount = 0;

  function isBushMesh(o) {
    if (!o.isInstancedMesh || !o.material || o.material.userData?.hqBushReplaced) return false;
    const species = o.geometry.userData.species;
    return species === 'bush1' || species === 'bush3';
  }

  function isRockMesh(o) {
    if (!o.isMesh || !o.geometry || !o.material) return false;
    if (o.name === 'brook_rocks') return true;
    const m = o.material;
    if (Array.isArray(m)) return false;
    const count = o.geometry.attributes?.position?.count || 0;
    const isIcoLike = count > 0 && count <= 300 && o.geometry.type === 'IcosahedronGeometry';
    if (!isIcoLike) return false;
    if (o.parent?.name === 'd3_scene') return false;
    if (o.name === 'floor' || o.parent?.name === 'shore' || o.parent?.name === 'd2_cairn') return true;
    return false;
  }

  function isFootprintMesh(o) {
    if (!o.isInstancedMesh || !o.material || Array.isArray(o.material)) return false;
    if (o.geometry?.userData?.hq3DPrint) return false;
    const k = o.material.customProgramCacheKey?.() || '';
    return k.startsWith('snow-pit') || !!o.material.userData?.hqPrintUpgraded;
  }

  let lastSceneCount = -1, cachedBlk = null, cachedSnowRings = null, roofEnvSynced = false;
  function scan(now, force = false) {
    const childCount = scene.children.length;
    if (!force && childCount === lastSceneCount && now - lastScan < 2500) return;
    lastScan = now;
    lastSceneCount = childCount;
    scene.traverse(o => {
      if (!o.isMesh || upgraded.has(o)) return;
      if (isBushMesh(o)) {
        upgraded.add(o);
        o.geometry = o.geometry.userData.species === 'bush3' ? lowBushGeo : bushGeo;
        o.computeBoundingSphere();
        o.material = bushMat;
        o.castShadow = true;
        o.receiveShadow = true;
        o.layers.enable(12);
        bushCount += o.count || 1;
        return;
      }
      if (isRockMesh(o)) {
        upgraded.add(o);
        o.geometry = rockGeo;
        enhanceRockMaterial(o.material, cover, textures, envMap);
        if (exterior && o.material.isMeshStandardMaterial) exterior.add(o.material);
        o.castShadow = !(o.isInstancedMesh && (o.count || 0) > 40);
        o.receiveShadow = true;
        rockCount += o.isInstancedMesh ? (o.count || 1) : 1;
        return;
      }
      if (isFootprintMesh(o)) {
        upgraded.add(o);
        o.geometry.computeBoundingBox();
        const sz = o.geometry.boundingBox.getSize(new THREE.Vector3());
        const kind = sz.z > 0.24 ? 'boot' : sz.z > 0.10 ? 'hind' : 'fore';
        const nextGeo = printGeos[kind].clone();
        nextGeo.userData.hq3DPrint = true;
        // Preserve instanced attributes like snowBorn on fp_prints!
        for (const [attrName, attr] of Object.entries(o.geometry.attributes)) {
          if (attr.isInstancedBufferAttribute) nextGeo.setAttribute(attrName, attr);
        }
        o.geometry = nextGeo;
        upgradeFootprintMaterial(o.material, cover, envMap);
        if (exterior) exterior.add(o.material);
        o.receiveShadow = true;
        printCount += o.count || 1;
      }
    });

    // Upgrade landmark trunks (100% hit via markTrunk!) & decorate d2_blaze trail clearing once spawned
    for (const lname of ['d2_blaze', 'd3_spruce']) {
      const grp = layers?.get?.(lname);
      if (!grp) continue;
      grp.traverse(o => {
        if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
        const isTrunk = !!o.userData?.markTrunk || (!o.material.transparent && !(o.material.alphaTest > 0) && o.geometry?.type !== 'PlaneGeometry' && o.name !== 'd2_rag');
        if (isTrunk && (o.material.isMeshStandardMaterial || o.material.isMeshLambertMaterial)) {
          enhanceLandmarkBark(o.material, cover, textures, envMap);
          if (exterior && o.material.isMeshStandardMaterial) exterior.add(o.material);
        }
      });
      if (lname === 'd2_blaze') {
        decorateBlazeTrail(grp, groundY, rockGeo, rockMatShared, bushGeo, bushMat, cover, textures, envMap, exterior);
      }
    }
    enhanceChoppingBlock(layers, cover, textures, envMap, exterior);
    syncLateOutdoorEnvMaps(layers, envMap, exterior);
  }

  scan(performance.now(), true);

  return {
    scan,
    rockGeo,
    update(now, outdoors, capture, warm) {
      if (outdoors || warm || capture) {
        scan(now, capture || warm);
      }
      const atOrigin = Math.hypot(micro.group.position.x, micro.group.position.z) < 5;
      micro.group.visible = outdoors && atOrigin;
      if (micro.twigMesh) micro.twigMesh.visible = cover.uSnow.value < 0.38;
      const blk = layers?.get?.('d2_block');
      if (blk) {
        if (blk !== cachedBlk) {
          cachedBlk = blk;
          cachedSnowRings = [];
          blk.traverse(o => { if (o.userData?.hqSnowRing) cachedSnowRings.push(o); });
        }
        const showSnowRing = cover.uSnow.value > 0.06;
        for (let i = 0; i < cachedSnowRings.length; i++) {
          if (cachedSnowRings[i].visible !== showSnowRing) cachedSnowRings[i].visible = showSnowRing;
        }
      }
      if (!roofEnvSynced && roofWx?.sides && envMap) {
        let allBound = true;
        for (const s of roofWx.sides) {
          const mesh = s.pile;
          if (!mesh) { allBound = false; continue; }
          if (mesh.material && mesh.material.envMap !== envMap) {
            mesh.material.envMap = envMap;
            mesh.material.envMapIntensity = scene.environmentIntensity;
            mesh.material.needsUpdate = true;
            if (exterior) exterior.add(mesh.material);
          }
        }
        for (const mesh of [roofWx.door?.mound, roofWx.door?.mound2]) {
          if (!mesh) continue;
          if (mesh.material && mesh.material.envMap !== envMap) {
            mesh.material.envMap = envMap;
            mesh.material.envMapIntensity = scene.environmentIntensity;
            mesh.material.needsUpdate = true;
            if (exterior) exterior.add(mesh.material);
          }
        }
        if (allBound && roofWx.sides.length > 0) roofEnvSynced = true;
      }
    },
    get stats() {
      return {
        hqBushCount: bushCount,
        hqRockCount: rockCount,
        hqPrintCount: printCount,
        hqHummockCount: micro.counts.hummocks,
        hqStumpCount: micro.counts.stumps,
        hqLogCount: micro.counts.logs,
        hqBoulderCount: micro.counts.boulders,
      };
    },
  };
}

export { createHQWorldAssets };
