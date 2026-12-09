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

// 512x512 2x2 ground cover atlas painted at realistic outdoor sRGB albedo (instanceColor stays near white).
function makeGroundCoverAtlas(anisotropy) {
  const N = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const R = makeRng(431);
  g.clearRect(0, 0, N, N);

  // Q0 (Top-Left): Woodland fern fronds
  g.save();
  g.beginPath(); g.rect(0, 0, H, H); g.clip();
  for (let f = 0; f < 5; f++) {
    const a = -Math.PI * (0.20 + 0.60 * (f / 4)) + (R() - 0.5) * 0.12;
    const len = 172 + R() * 50;
    const x0 = H * 0.5 + (f - 2) * 10, y0 = H - 8;
    const x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len;
    g.strokeStyle = '#394d38';
    g.lineWidth = 3.0;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    for (let i = 2; i <= 15; i++) {
      const t = i / 16;
      const px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
      const span = Math.sin(t * Math.PI) * 32 + 6;
      for (const s of [-1, 1]) {
        const pa = a + s * 1.12;
        const sh = 0.76 + 0.34 * t + (R() - 0.5) * 0.14;
        g.fillStyle = `rgb(${Math.round(72 * sh)},${Math.round(108 * sh)},${Math.round(76 * sh)})`;
        g.beginPath();
        g.ellipse(px + Math.cos(pa) * span * 0.5, py + Math.sin(pa) * span * 0.5, span * 0.54, 4.8 * (1 - 0.35 * t), pa, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  g.restore();

  // Q1 (Top-Right): Woodland broadleaf shrub / forest herb
  g.save();
  g.translate(H, 0);
  g.beginPath(); g.rect(0, 0, H, H); g.clip();
  for (let st = 0; st < 4; st++) {
    const a = -Math.PI * (0.24 + 0.52 * (st / 3)) + (R() - 0.5) * 0.15;
    const len = 135 + R() * 64;
    const x0 = H * 0.5 + (st - 1.5) * 14, y0 = H - 6;
    const x1 = x0 + Math.cos(a) * len, y1 = y0 + Math.sin(a) * len;
    g.strokeStyle = '#4a3c2c';
    g.lineWidth = 2.8;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    for (let i = 1; i <= 7; i++) {
      const t = i / 7;
      const px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
      for (const s of [-1, 1]) {
        const la = a + s * (0.55 + 0.35 * R());
        const ll = (28 + 20 * R()) * (0.72 + 0.35 * t);
        const lw = ll * 0.52;
        g.save();
        g.translate(px, py); g.rotate(la);
        const warm = R() < 0.14;
        const sh = 0.78 + 0.34 * t;
        g.fillStyle = warm
          ? `rgb(${Math.round(92 * sh)},${Math.round(92 * sh)},${Math.round(64 * sh)})`
          : `rgb(${Math.round(68 * sh)},${Math.round(98 * sh)},${Math.round(68 * sh)})`;
        g.beginPath();
        g.moveTo(0, 0);
        g.bezierCurveTo(ll * 0.25, -lw, ll * 0.78, -lw * 0.7, ll, 0);
        g.bezierCurveTo(ll * 0.78, lw * 0.7, ll * 0.25, lw, 0, 0);
        g.closePath();
        g.fill();
        g.restore();
      }
    }
  }
  g.restore();

  // Q2 (Bottom-Left): Sparse wet fallen leaves & fine twigs (natural spacing, never a solid dark blotch!)
  g.save();
  g.translate(0, H);
  g.scale(0.5, 1);
  g.beginPath(); g.rect(0, 0, H, H); g.clip();
  for (let i = 0; i < 4; i++) {
    const x0 = 40 + R() * 170, y0 = 40 + R() * 170;
    const a = R() * Math.PI * 2, len = 45 + R() * 75;
    g.strokeStyle = `rgb(${Math.round(92 + R() * 32)},${Math.round(74 + R() * 26)},${Math.round(52 + R() * 20)})`;
    g.lineWidth = 2.4 + R() * 2.0;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(x0 + Math.cos(a) * len * 0.5 + (R() - 0.5) * 16, y0 + Math.sin(a) * len * 0.5 + (R() - 0.5) * 16, x0 + Math.cos(a) * len, y0 + Math.sin(a) * len);
    g.stroke();
  }
  for (let i = 0; i < 24; i++) {
    const rad = Math.sqrt(R()) * 98;
    const th = R() * Math.PI * 2;
    const lx = H * 0.5 + Math.cos(th) * rad;
    const ly = H * 0.5 + Math.sin(th) * rad;
    const la = R() * Math.PI * 2;
    const ll = 15 + R() * 18, lw = ll * (0.42 + 0.18 * R());
    g.save();
    g.translate(lx, ly); g.rotate(la);
    const kind = R();
    const col = kind < 0.48 ? [126, 86, 48] : kind < 0.78 ? [98, 72, 42] : [96, 108, 54];
    const br = 0.80 + 0.36 * R();
    g.fillStyle = `rgb(${Math.round(col[0] * br)},${Math.round(col[1] * br)},${Math.round(col[2] * br)})`;
    g.beginPath();
    g.moveTo(-ll * 0.5, 0);
    g.bezierCurveTo(-ll * 0.15, -lw, ll * 0.25, -lw * 0.8, ll * 0.5, 0);
    g.bezierCurveTo(ll * 0.25, lw * 0.8, -ll * 0.15, lw, -ll * 0.5, 0);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.restore();

  // The other half of the litter tile holds a low, irregular cushion of bank moss.
  g.save();
  g.translate(0.75 * H, 1.5 * H);
  for (let i = 0; i < 460; i++) {
    const a = R() * 2 * Math.PI, d = Math.sqrt(R());
    const x = Math.cos(a) * d * 47, y = Math.sin(a) * d * 87;
    const light = 0.70 + R() * 0.45 + 0.12 * Math.cos(a);
    g.fillStyle = `rgb(${Math.round(79 * light)},${Math.round(92 * light)},${Math.round(59 * light)})`;
    g.beginPath();
    g.ellipse(x, y, 2 + R() * 4, 4 + R() * 7, a, 0, 2 * Math.PI);
    g.fill();
  }
  g.restore();

  // Q3 (Bottom-Right): Fine woodland grass & dry sedge tufts
  g.save();
  g.translate(H, H);
  g.beginPath(); g.rect(0, 0, H, H); g.clip();
  for (let i = 0; i < 28; i++) {
    const x0 = H * 0.5 + (R() - 0.5) * 90;
    const y0 = H - 4;
    const lean = (R() - 0.5) * 155;
    const ht = 75 + R() * 135;
    const w = 4.2 + R() * 4.5;
    const dry = R() < 0.32;
    const sh = 0.78 + 0.36 * R();
    g.fillStyle = dry
      ? `rgb(${Math.round(146 * sh)},${Math.round(119 * sh)},${Math.round(77 * sh)})`
      : `rgb(${Math.round(81 * sh)},${Math.round(110 * sh)},${Math.round(74 * sh)})`;
    g.beginPath();
    g.moveTo(x0 - w, y0);
    g.quadraticCurveTo(x0 + lean * 0.45 - w * 0.4, y0 - ht * 0.6, x0 + lean, y0 - ht);
    g.quadraticCurveTo(x0 + lean * 0.45 + w * 0.4, y0 - ht * 0.6, x0 + w, y0);
    g.closePath();
    g.fill();
  }
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Organic multi-card curved foliage bush geometry normalized to y in [0, 1], radius ~0.68.
function makeHQBushGeometry(seed = 17) {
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
        const lx = (tx - 0.5) * w * (1 - 0.16 * ty * ty);
        const ly = ty * h;
        const lz = -bend * ty * ty * h + Math.abs(tx - 0.5) * 0.08 * w;
        v.set(lx, ly, lz).applyQuaternion(q);
        const wx = cx + v.x, wy = cy + v.y, wz = cz + v.z;
        pos.push(wx, wy, wz);
        n.set(wx * 1.05, Math.max(0.28, wy * 0.95 + 0.22), wz * 1.05).normalize();
        norm.push(n.x, n.y, n.z);
        uv.push(tx, ty);
        const ao = clamp(aoBase + 0.38 * ty + 0.18 * clamp(wy, 0, 1), 0.56, 1.08);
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

  // Organic feathered boreal woodland shrub: outward-arching skirt + irregular upward-fanning leafy crown (no smooth bowler-hat dome!).
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + (R() - 0.5) * 0.34;
    const rad = 0.14 + R() * 0.18;
    addSprig(
      Math.cos(a) * rad, 0.04 + R() * 0.08, Math.sin(a) * rad,
      a + Math.PI * 0.5 + (R() - 0.5) * 0.38,
      0.56 + R() * 0.38,
      (R() - 0.5) * 0.32,
      0.74 + R() * 0.22, 0.72 + R() * 0.24, 0.26, 0.62
    );
  }
  for (let i = 0; i < 14; i++) {
    const a = ((i + 0.5) / 14) * Math.PI * 2 + (R() - 0.5) * 0.36;
    const rad = 0.08 + R() * 0.16;
    addSprig(
      Math.cos(a) * rad, 0.18 + R() * 0.14, Math.sin(a) * rad,
      a + (R() - 0.5) * 0.48,
      0.34 + R() * 0.36,
      (R() - 0.5) * 0.30,
      0.70 + R() * 0.22, 0.76 + R() * 0.28, 0.22, 0.72
    );
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + R() * 0.52;
    const rad = R() * 0.12;
    addSprig(
      Math.cos(a) * rad, 0.32 + R() * 0.16, Math.sin(a) * rad,
      a,
      0.18 + R() * 0.38,
      (R() - 0.5) * 0.28,
      0.62 + R() * 0.20, 0.68 + R() * 0.30, 0.16, 0.82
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

// Gently beveled shoulders and broad, water-worn tops.
function makeHQRockGeometry(seed = 11) {
  const g = new THREE.SphereGeometry(1, 36, 26);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const R = makeRng(seed * 97 + 13);
  // 14 deterministic cleavage planes giving crisp natural granite ledges & overhangs
  const planes = [];
  for (let k = 0; k < 14; k++) {
    const th = R() * Math.PI * 2, ph = Math.acos(2 * R() - 1);
    const nx = Math.sin(ph) * Math.cos(th), ny = Math.cos(ph), nz = Math.sin(ph) * Math.sin(th);
    planes.push([nx, ny, nz, 0.74 + 0.28 * R()]);
  }
  const s1 = seed * 3.17, s2 = seed * 7.41, s3 = seed * 11.23;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const dir = v.normalize();
    // Soft-min plane carving produces authentic rock facets with organic weathered bevels
    let r = 1.05;
    for (let k = 0; k < planes.length; k++) {
      const [nx, ny, nz, d0] = planes[k];
      const dot = dir.x * nx + dir.y * ny + dir.z * nz;
      if (dot > 0.18) {
        const planeR = d0 / dot;
        // Smooth minimum between current radius and cleavage plane
        const h = clamp(0.5 + 0.5 * (r - planeR) / 0.12, 0, 1);
        r = r * (1 - h) + planeR * h - 0.12 * h * (1 - h);
      }
    }
    const n1 = fbm3(dir.x * 2.2 + s1, dir.y * 2.4 + s2, dir.z * 2.2 + s3);
    const crag = 1.0 - Math.abs(vnoise3(dir.x * 4.8 + s2, dir.y * 5.2 + s3, dir.z * 4.8 + s1) * 2 - 1);
    r *= 0.96 + 0.09 * n1 + 0.018 * crag * crag;
    const y = Math.tanh(1.5 * dir.y) * (dir.y < 0 ? 0.78 : 0.95);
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
        vHBNorm = normalize(hbNm * objectNormal);`);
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
          // Unified deep cool-boreal shrub foliage matching HQ spruce reflectance (compensating for dark BUSHES instanceColor so shrubs never crush to black!).
          diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.012, 0.018, 0.011)) * mix(vec3(1.08, 1.12, 0.98), vec3(1.42, 1.46, 1.24), smoothN);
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
  mat.customProgramCacheKey = () => prevKey + ':hq-rock-v1';
  mat.onBeforeCompile = function (sh, r) {
    prev.call(this, sh, r);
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
    sh.fragmentShader = `uniform sampler2D uRockNor, uRockRough;
uniform float uHQSnow, uHQWet;
varying vec3 vRockW, vRockN;
varying float vRockHeight;
` + sh.fragmentShader
      .replace('#include <lights_physical_fragment>', `{
        vec3 rn = normalize(vRockN);
        vec2 ruv = abs(rn.y) > 0.6 ? vRockW.xz * 0.95 : vec2(vRockW.x + vRockW.z, vRockW.y) * 0.95;
        vec3 rDetail = texture2D(uRockNor, ruv).xyz * 2.0 - 1.0;
        float rRough = texture2D(uRockRough, ruv).r;
        float mossWave = 0.5 + 0.5 * sin(vRockW.x * 2.9 + vRockW.z * 2.4) * cos(vRockW.z * 3.6 - vRockW.y * 4.1);
        float mossMask = smoothstep(0.58, 0.90, rn.y)
          * smoothstep(0.56, 0.85, mossWave * 0.7 + (1.0 - rRough) * 0.3);
        float waterline = 1.0 - smoothstep(-0.12, 0.18, vRockHeight + 0.08 * (rRough - 0.5));
        vec3 darkRock = vec3(0.15, 0.155, 0.152) * (0.65 + 0.55 * rRough);
        vec3 wetMoss = vec3(0.074, 0.083, 0.052) * (0.78 + 0.35 * mossWave);
        diffuseColor.rgb = mix(darkRock, wetMoss, mossMask * 0.38) * (1.0 - 0.38 * waterline);
        float capEdge = smoothstep(0.26, 0.64, rn.y + 0.22 * (mossWave - 0.45) + 0.14 * (rRough - 0.5));
        float snowCap = smoothstep(0.08, 0.78, uHQSnow) * capEdge;
        vec3 capCol = mix(vec3(0.76, 0.83, 0.94), vec3(0.96, 0.98, 1.0), smoothstep(0.42, 0.90, rn.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, capCol, snowCap);
        vec3 rkPerturb = mat3(viewMatrix) * (abs(rn.y) > 0.6 ? vec3(rDetail.x, 0.0, rDetail.y) : vec3(rDetail.x, rDetail.y, rDetail.x));
        normal = normalize(normal + mix(0.85, 0.30, snowCap) * (rkPerturb - normal * dot(normal, rkPerturb)));
        roughnessFactor = mix(0.66 + 0.28 * rRough, 0.36 + 0.22 * rRough, uHQWet);
        roughnessFactor = mix(roughnessFactor, 0.20 + 0.12 * rRough, waterline);
        roughnessFactor = mix(roughnessFactor, 0.62 + 0.18 * rRough, snowCap);
      }
      #include <lights_physical_fragment>`);
  };
  mat.needsUpdate = true;
}

function makeClusterGeo(quadrants, cards, radius, height, bend, seed, flat = false) {
  const R = makeRng(seed);
  const pos = [], norm = [], uv = [], col = [], idx = [];
  let vOff = 0;

  for (let i = 0; i < cards; i++) {
    const qIdx = quadrants[i % quadrants.length];
    const splitTile = qIdx === 2 || qIdx === 4;
    const u0 = qIdx === 4 ? 0.25 : (qIdx % 2) * 0.5, u1 = u0 + (splitTile ? 0.25 : 0.5);
    const v0 = qIdx < 2 ? 0.5 : 0.0, v1 = v0 + 0.5;

    const a = (i / cards) * Math.PI * 2 + (R() - 0.5) * 0.7;
    const ox = (R() - 0.5) * radius * 0.48;
    const oz = (R() - 0.5) * radius * 0.48;
    const w = radius * (0.78 + 0.44 * R());
    const h = height * (0.72 + 0.52 * R());

    if (flat) {
      const yaw = R() * Math.PI * 2;
      const ca = Math.cos(yaw), sa = Math.sin(yaw);
      const lift = 0.008 + R() * 0.014;
      const corners = [
        [-w * 0.5, lift * 0.3, -w * 0.5, u0, v0],
        [w * 0.5, lift * 0.5, -w * 0.5, u1, v0],
        [-w * 0.5, lift * 0.6, w * 0.5, u0, v1],
        [w * 0.5, lift * 0.2, w * 0.5, u1, v1],
      ];
      for (const [lx, ly, lz, cu, cv] of corners) {
        pos.push(ox + lx * ca - lz * sa, ly, oz + lx * sa + lz * ca);
        norm.push(0, 1, 0);
        uv.push(cu, cv);
        const br = 0.88 + 0.22 * R();
        col.push(br, br, br);
      }
      // Correct CCW upward-facing winding order (+Y normal) so leaves receive full sky IBL!
      idx.push(vOff, vOff + 2, vOff + 1, vOff + 1, vOff + 2, vOff + 3);
      vOff += 4;
    } else {
      const ca = Math.cos(a), sa = Math.sin(a);
      const lean = bend * (0.65 + 0.7 * R());
      const rows = [
        [-w * 0.5, 0.0, 0.0, u0, v0, 0.64],
        [w * 0.5, 0.0, 0.0, u1, v0, 0.64],
        [-w * 0.48, h * 0.52, lean * h * 0.35, u0, (v0 + v1) * 0.5, 0.88],
        [w * 0.48, h * 0.52, lean * h * 0.35, u1, (v0 + v1) * 0.5, 0.88],
        [-w * 0.42, h, lean * h, u0, v1, 1.04],
        [w * 0.42, h, lean * h, u1, v1, 1.04],
      ];
      for (const [lx, ly, lz, cu, cv, ao] of rows) {
        pos.push(ox + lx * ca - lz * sa, ly, oz + lx * sa + lz * ca);
        norm.push(sa * 0.20, 0.96, ca * 0.20);
        uv.push(cu, cv);
        col.push(ao, ao, ao);
      }
      idx.push(
        vOff, vOff + 1, vOff + 2, vOff + 1, vOff + 3, vOff + 2,
        vOff + 2, vOff + 3, vOff + 4, vOff + 3, vOff + 5, vOff + 4
      );
      vOff += 6;
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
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
    if (Math.hypot(x, z) > 32) continue;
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

function buildYardGroundCover(groundY, cover, envMap, layers) {
  const group = new THREE.Group();
  group.name = 'hq_yard_groundcover';
  const atlas = makeGroundCoverAtlas(4);
  const yardTerrain = window.cabin?.terrain;
  const distToStone = makeCobbleClearance(layers, yardTerrain?.pathClear ?? []);

  function makeFoliageMat(snowFadeStart, snowFadeEnd, key) {
    const m = new THREE.MeshStandardMaterial({
      map: atlas,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      roughness: 0.80,
      metalness: 0.0,
      vertexColors: true,
      envMap,
    });
    m.customProgramCacheKey = () => key;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uSnow = cover.uSnow;
      sh.uniforms.uWet = cover.uWet;
      sh.vertexShader = 'uniform float uSnow;\nvarying vec3 vGCW;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float snowSquash = smoothstep(${snowFadeStart.toFixed(2)}, ${snowFadeEnd.toFixed(2)}, uSnow);
          transformed.y *= mix(1.0, 0.08, snowSquash);
          vec4 gcWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            gcWp = instanceMatrix * gcWp;
          #endif
          vGCW = (modelMatrix * gcWp).xyz;`);
      sh.fragmentShader = 'uniform float uSnow, uWet;\nvarying vec3 vGCW;\n' + sh.fragmentShader
        .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
          // Prevent backface normal inversion on thin yard herbs & fallen leaves (fixes wet grazing white patches).
          {
            vec3 gcView = normalize(vViewPosition);
            vec3 gcUp = mat3(viewMatrix) * vec3(0.0, 1.0, 0.0);
            gcUp = normalize(gcUp + gcView * max(0.0, 0.35 - dot(gcUp, gcView)));
            normal = normalize(mix(normal, gcUp, 0.48));
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float gcHide = smoothstep(${snowFadeStart.toFixed(2)}, ${snowFadeEnd.toFixed(2)}, uSnow);
          if (gcHide > 0.92) discard;
          diffuseColor.rgb *= 1.0 - 0.24 * uWet;
          float frost = smoothstep(0.08, ${snowFadeStart.toFixed(2)}, uSnow) * 0.65;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.82, 0.92), frost);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(0.84, 0.58, uWet);`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
          material.specularColor = vec3(mix(0.012, 0.022, uWet));
          material.specularF90 = mix(0.22, 0.36, uWet);`);
    };
    return m;
  }

  const R = makeRng(2026);
  const o = new THREE.Object3D();
  const c = new THREE.Color();

  // Sample the creek by distance to the local water edge, on both sides of every bend.
  const banks = [], edges = [], roots = [];
  for (let x = -28; x <= 28; x++) for (let z = -28; z <= 28; z++) {
    if (Math.hypot(x, z) > 28) continue;
    const q = brookAt(x, z, 4);
    if (q.d - q.w > 0.05 && q.d - q.w < 1.4) banks.push([x, z]);
    const d = distToStone(x, z);
    if (d >= 0.52 && d < 1.9) edges.push([x, z]);
  }
  const treeXZ = yardTerrain?.TREE_XZ ?? [];
  for (let i = 0; i < treeXZ.length; i += 2) {
    const x = treeXZ[i] + terrain.ox, z = treeXZ[i + 1] + terrain.oz;
    if (Math.hypot(x, z) < 29) roots.push([x, z]);
  }

  const herbs = [], litter = [], moss = [];
  function scatter(points, total, anchors, spread, bankOnly = false) {
    if (anchors && !anchors.length) return;
    for (let tries = 0; points.length < total && tries < total * 30; tries++) {
      const [cx, cz] = anchors ? anchors[Math.floor(R() * anchors.length)] : [0, 0];
      const a = R() * 2 * Math.PI, d = spread * Math.sqrt(R());
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const r = Math.hypot(x, z);
      if (r < 2.6 || r > 28) continue;
      // Include the card footprint so tips and litter stay outside the worn earth and stones.
      const width = 0.42 + R() * 0.62, pad = width * 0.66;
      if (Math.abs(x) <= 2.35 + pad && Math.abs(z) <= 2.25 + pad) continue;
      if (x >= -3.4 - pad && x <= 2.8 + pad && z >= 2.0 - pad && z <= 7.2 + pad) continue;
      if (distToStone(x, z) < 0.52 + pad) continue;
      const q = brookAt(x, z, 4), margin = q.d - q.w;
      if (margin < pad || (bankOnly && margin > 1.4)) continue;
      const patch = vnoise3(x * 0.29 + 3.1, 0, z * 0.29 - 1.7);
      if (!anchors && R() > 0.12 + patch * patch) continue;
      const height = 0.24 + 0.66 * R() ** (bankOnly ? 0.78 : 1.32);
      points.push([x, z, width, height]);
    }
  }

  const footings = [[-2.6, -2], [2.6, -2], [-2.6, 0], [2.6, 0], [0, -2.7]];
  scatter(herbs, 90, footings, 1.5);
  scatter(herbs, herbs.length + 260, roots, 2.1);
  scatter(herbs, herbs.length + 240, edges, 0.85);
  scatter(herbs, herbs.length + 460, banks, 1.0, true);
  scatter(herbs, 1750, null, 28);
  scatter(litter, 860, null, 28);
  scatter(moss, 200, banks, 0.85, true);

  const herbMat = makeFoliageMat(0.24, 0.56, 'hq-yard-herbs-v3');
  const leafMat = makeFoliageMat(0.14, 0.38, 'hq-yard-leaves-v3');
  function plant(points, geometry, material, flat) {
    geometry.computeBoundingBox();
    const top = geometry.boundingBox.max.y;
    const positions = geometry.attributes.position;
    let radius = 0;
    for (let i = 0; i < positions.count; i++) {
      radius = Math.max(radius, Math.hypot(positions.getX(i), positions.getZ(i)));
    }
    const mesh = new THREE.InstancedMesh(geometry, material, points.length);
    points.forEach(([x, z, width, height], i) => {
      const wx = x - terrain.ox, wz = z - terrain.oz;
      const y = groundY + terrainH(wx, wz);
      o.position.set(x, y + (flat ? 0.009 : -0.012), z);
      o.rotation.set(0, R() * Math.PI * 2, 0);
      if (flat) {
        // Lay wet litter and moss along the bank slope instead of cutting through it.
        const dx = terrainH(wx + 0.15, wz) - terrainH(wx - 0.15, wz);
        const dz = terrainH(wx, wz + 0.15) - terrainH(wx, wz - 0.15);
        slopeNormal.set(-dx, 0.3, -dz).normalize();
        o.quaternion.premultiply(slopeRotation.setFromUnitVectors(up, slopeNormal));
      }
      const scale = width * 0.5 / radius;
      o.scale.set(scale, flat ? 1 : height / top, scale);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      c.setHSL(flat ? 0.10 : 0.23, 0.07 + R() * 0.08, 0.82 + R() * 0.18, THREE.SRGBColorSpace);
      mesh.setColorAt(i, c);
    });
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    mesh.layers.set(OUT_LAYER);
    group.add(mesh);
  }
  const up = new THREE.Vector3(0, 1, 0), slopeNormal = new THREE.Vector3(), slopeRotation = new THREE.Quaternion();
  // Separate clump silhouettes, sharing one atlas and one living-foliage material.
  const types = [[0, 0, 3], [3, 3, 3], [1, 1, 0]];
  types.forEach((tiles, i) => {
    plant(herbs.filter((_, j) => j % types.length === i),
      makeClusterGeo(tiles, 3, 0.44, 0.48, 0.32, 71 + i), herbMat, false);
  });
  plant(litter, makeClusterGeo([2], 1, 0.58, 0.03, 0, 93, true), leafMat, true);
  plant(moss, makeClusterGeo([4], 1, 0.52, 0.02, 0, 94, true), herbMat, true);

  group.layers.set(OUT_LAYER);
  scene.add(group);
  return { group, materials: [herbMat, leafMat] };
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
  mat.roughness = 0.74;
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
          float snowGrain = fract(sin(dot(floor(vFpW.xz * 48.0), vec2(127.1, 311.7))) * 43758.5453);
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
    roughness: 0.76,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    envMap,
  });
  mat.envMapIntensity = scene.environmentIntensity;
  mat.customProgramCacheKey = () => 'hq-snow-collar-v3';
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
        // Match exact cool blue-tinted winter ground snow + feathered outer alpha so boundary vanishes!
        diffuseColor.rgb = mix(vec3(0.68, 0.78, 0.93), vec3(0.90, 0.93, 0.98), smoothstep(0.18, 0.84, n * 0.65 + vCollarT * 0.35));
        diffuseColor.a = smoothstep(0.02, 0.58, vCollarT + 0.14 * (n - 0.5)) * smoothstep(0.18, 0.55, uSnow);`)
      .replace('#include <lights_physical_fragment>', `{
        vec3 cn = texture2D(uCollarNor, vCollarW.xz * 0.75).xyz * 2.0 - 1.0;
        vec3 cp = mat3(viewMatrix) * vec3(cn.x * 0.35, 0.0, cn.y * 0.35);
        normal = normalize(normal + 0.50 * (cp - normal * dot(normal, cp)));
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
    tint.setHex(0x2d3c2b);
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
      m.customProgramCacheKey = () => pk + ':hq-soft-roof-snow-v2';
      m.onBeforeCompile = function (sh, r) {
        if (prev) prev.call(this, sh, r);
        sh.uniforms.uRoofSnowNor = { value: textures.mud.nor_gl };
        sh.fragmentShader = 'uniform sampler2D uRoofSnowNor;\n' + sh.fragmentShader
          .replace('#include <lights_physical_fragment>', `{
            vec3 sn1 = texture2D(uRoofSnowNor, vSnowP * 0.52).xyz * 2.0 - 1.0;
            vec3 sn2 = texture2D(uRoofSnowNor, vSnowP * 1.45 + vec2(0.37, 0.61)).xyz * 2.0 - 1.0;
            vec2 grad = sn1.xy * 0.42 + sn2.xy * 0.20;
            vec3 sp = mat3(viewMatrix) * vec3(grad.x, 0.0, grad.y);
            normal = normalize(normal + 0.65 * (sp - normal * dot(normal, sp)));
            // Soft pillowy snow shading variation (icy blue troughs, luminous pale-white crests)
            float pillow = clamp(0.5 + 0.5 * (sn1.z * 0.6 + sin(vSnowP.x * 2.4 + vSnowP.y * 1.8) * 0.4), 0.0, 1.0);
            diffuseColor.rgb *= mix(vec3(0.84, 0.90, 1.04), vec3(1.16, 1.18, 1.24), pillow);
            roughnessFactor = mix(0.76, 0.54, pillow);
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

  const yard = buildYardGroundCover(groundY, cover, envMap, layers);
  if (exterior) for (const m of yard.materials) exterior.add(m);
  // Register yard groundcover & yardBoulder with OUTDOOR so Day-3 world shifts move them automatically (and align if already shifted!)
  if (Array.isArray(outdoor)) {
    yard.group.position.set(-terrain.ox, 0, -terrain.oz);
    yardBoulder.position.x -= terrain.ox;
    yardBoulder.position.z -= terrain.oz;
    outdoor.push(yard.group, yardBoulder);
  }

  const upgraded = new WeakSet();
  let lastScan = -Infinity;
  let bushCount = 0, rockCount = 0, printCount = 0;

  function isBushMesh(o) {
    if (!o.isInstancedMesh || !o.material) return false;
    const m = o.material;
    return !!(m.isMeshLambertMaterial && (m.customProgramCacheKey?.() === 'bush' || m.userData?.hqBushPatched));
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

  function scan(now, force = false) {
    if (!force && now - lastScan < 450) return;
    lastScan = now;
    scene.traverse(o => {
      if (!o.isMesh || upgraded.has(o)) return;
      if (isBushMesh(o)) {
        upgraded.add(o);
        o.geometry = bushGeo;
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
        o.castShadow = true;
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
      const atOrigin = Math.hypot(yard.group.position.x, yard.group.position.z) < 5;
      yard.group.visible = outdoors && atOrigin && cover.uSnow.value < 0.62;
      const blk = layers?.get?.('d2_block');
      if (blk) {
        const showSnowRing = cover.uSnow.value > 0.06;
        blk.traverse(o => { if (o.userData?.hqSnowRing && o.visible !== showSnowRing) o.visible = showSnowRing; });
      }
      if (roofWx?.sides && envMap) {
        for (const s of roofWx.sides) {
          if (s.pile?.material && s.pile.material.envMap !== envMap) {
            s.pile.material.envMap = envMap;
            s.pile.material.envMapIntensity = scene.environmentIntensity;
            s.pile.material.needsUpdate = true;
            if (exterior) exterior.add(s.pile.material);
          }
        }
      }
    },
    get stats() {
      return { hqBushCount: bushCount, hqRockCount: rockCount, hqPrintCount: printCount };
    },
  };
}

export { createHQWorldAssets };
