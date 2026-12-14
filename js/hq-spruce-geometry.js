// Procedural boreal spruce archetypes with a 2x2 needle-spray atlas and
// complementary screen-door cross-fade hooks shared with live forest trees.
// Local coordinates are in tree heights (y in [0, 1]).

function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvas(w, h) {
  const image = document.createElement('canvas');
  image.width = w;
  image.height = h;
  return image;
}

function line(ctx, x, y, x1, y1, width, style) {
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

// Shared complementary screen-door cross-fade GLSL used identically by HQ spruces
// (keep when ign < vHqFade) and original low-poly forest trees (keep when ign >= vHqFade).
export const HQ_FADE_VERT_DECL = `
uniform vec2 uHqEye;
uniform vec2 uHqShift;
uniform vec4 uHqBand;
uniform float uHqFadeOn;
varying float vHqFade;
float hqHash2(vec2 p) {
  vec2 q = fract(p * vec2(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}
float hqComputeFade(vec2 worldXZ) {
  if (uHqFadeOn < 0.5) return 1.0;
  float globalBlend = uHqBand.z;
  if (globalBlend <= 0.001) return 0.0;
  vec2 idXZ = floor((worldXZ + uHqShift) * 2.0 + 0.5) * 0.5;
  float h1 = hqHash2(idXZ);
  float h2 = hqHash2(idXZ + vec2(17.3, 41.7));
  float d = length(worldXZ - uHqEye) + (h1 - 0.5) * 2.0 * uHqBand.w;
  float distFade = 1.0 - smoothstep(uHqBand.x, uHqBand.y, d);
  if (globalBlend >= 0.999) return distFade;
  float stagger = h2 * 0.84;
  float introWave = smoothstep(stagger, stagger + 0.16, globalBlend);
  return distFade * introWave;
}
`;

export const HQ_FADE_FRAG_DECL = `
varying float vHqFade;
float hqIgn(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;

export function makeDefaultFadeUniforms(THREE) {
  return {
    uHqEye: { value: new THREE.Vector2(0, 0) },
    uHqShift: { value: new THREE.Vector2(0, 0) },
    // x = R_INNER, y = R_OUTER, z = globalBlend (0..1), w = jitter (m)
    uHqBand: { value: new THREE.Vector4(250, 300, 1, 18) },
    uWindTime: { value: 0 },
  };
}

// Build coverage-preserving mipmaps so thin spruce needles stay crisp at distance
// without puffing into solid blobs or shimmering away.
function buildCoverageMipmaps(image, S, cutoff = Math.ceil(255 * 0.36)) {
  const srcCtx = image.getContext('2d', { willReadFrequently: true });
  const base = srcCtx.getImageData(0, 0, S, S).data;
  let hits = 0;
  for (let i = 3; i < base.length; i += 4) if (base[i] >= cutoff) hits++;
  const coverage = hits / (S * S);
  const mipmaps = [image];
  for (let size = S / 2; size >= 1; size /= 2) {
    const mip = canvas(size, size), m = mip.getContext('2d', { willReadFrequently: true });
    m.imageSmoothingQuality = 'high';
    m.drawImage(image, 0, 0, size, size);
    const pixels = m.getImageData(0, 0, size, size), data = pixels.data;
    const hist = new Uint32Array(256);
    for (let i = 3; i < data.length; i += 4) hist[data[i]]++;
    let threshold = 255, n = hist[255];
    while (threshold > 1 && n < coverage * size * size) n += hist[--threshold];
    const gain = Math.min(1.55, (cutoff + 1) / Math.max(1, threshold));
    for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, data[i] * gain);
    m.putImageData(pixels, 0, 0);
    mipmaps.push(mip);
  }
  return mipmaps;
}

// 2x2 atlas (1024x1024) of four distinct neutral-albedo Norway spruce bough sprays.
// Loads the studio botanical alpha WebP (textures/hq/spruce_boughs.webp, desktop HQ only)
// while providing an instant neutral-value procedural fallback for zero pop-in on frame 0.
function needleTexture(T) {
  const S = 1024, H = 512;
  const image = canvas(S, S), ctx = image.getContext('2d', { willReadFrequently: true });

  // Neutral grayscale needle shades so CROWNS instanceColor defines the true hue
  // with zero linear-space green*green chroma squaring even during initial fallback.
  const neutralShades = ['#626260', '#797a77', '#929490', '#abada8', '#c4c6c1', '#dadcd7'];

  function drawFallbackTile(ox, oy, styleIdx, seed) {
    const random = seeded(seed);
    const weathered = styleIdx === 1;
    const spire = styleIdx === 3;
    const axis = t => ox + 256 + (weathered ? 12 : 8) * Math.sin(t * 5.0 + styleIdx);

    function shoot(x, y, dx, dy, scale) {
      const length = Math.hypot(dx, dy);
      if (length < 1) return;
      const ux = dx / length, uy = dy / length;
      line(ctx, x, y, x + dx, y + dy, 2.0 * scale, '#7c6a58');
      const step = 2.6 * scale;
      const count = Math.ceil(length / step);
      for (let i = 0; i < count; i++) {
        for (const side of [-1, 1]) {
          if (random() < (weathered ? 0.16 : 0.08)) continue;
          const t = (i + random()) / count;
          const n = (5.4 + 6.4 * random()) * scale * (1.06 - 0.30 * t);
          const ahead = n * (0.44 + 0.42 * random());
          const px = x + t * dx, py = y + t * dy;
          const shade = Math.min(5, Math.max(0, Math.floor(t * 3.2 + random() * 2.4)));
          line(ctx, px, py, px + ux * ahead - side * uy * n, py + uy * ahead + side * ux * n,
            (1.4 + random() * 0.9) * scale, neutralShades[shade]);
        }
      }
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox + 10, oy + 10, H - 20, H - 20);
    ctx.clip();
    for (let i = 0; i < 20; i++) {
      const t = i / 20;
      line(ctx, axis(t), oy + 498 - t * 472, axis(t + 1 / 20), oy + 498 - (t + 1 / 20) * 472,
        6.5 * (1 - t) + 1.2, '#786654');
    }
    const pairs = weathered ? 14 : spire ? 16 : 17;
    const maxW = spire ? 148 : 196;
    for (const side of [-1, 1]) {
      for (let j = 0; j < pairs; j++) {
        const t = (j + 0.18 + 0.58 * random()) / (pairs + 0.6);
        const x = axis(t), y = oy + 490 - t * 458;
        const width = maxW * Math.pow(1 - t * 0.86, spire ? 0.80 : 0.58) * (0.74 + 0.36 * random());
        const dx = side * width;
        const dy = -width * (spire ? 0.48 + random() * 0.34 : 0.24 + random() * 0.40);
        shoot(x, y, dx, dy, 0.96);
      }
    }
    ctx.restore();
  }

  drawFallbackTile(0, 0, 0, 90541);
  drawFallbackTile(H, 0, 1, 41809);
  drawFallbackTile(0, H, 2, 73127);
  drawFallbackTile(H, H, 3, 25913);

  const texture = new T.CanvasTexture(image);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = false;
  texture.mipmaps = buildCoverageMipmaps(image, S);
  texture.needsUpdate = true;

  // Upgrade seamlessly to the studio botanical 2x2 Norway spruce WebP atlas once decoded.
  if (typeof Image !== 'undefined') {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      ctx.clearRect(0, 0, S, S);
      ctx.drawImage(img, 0, 0, S, S);
      texture.mipmaps = buildCoverageMipmaps(image, S);
      texture.needsUpdate = true;
    };
    img.src = 'textures/hq/spruce_boughs.webp';
  }
  return texture;
}

// Deep damp Scandinavian charcoal-brown scaly spruce bark with pale sage-grey lichen patches.
function barkTexture(T) {
  const W = 256, H = 512;
  const image = canvas(W, H), ctx = image.getContext('2d'), random = seeded(2048);
  ctx.fillStyle = '#38312b';
  ctx.fillRect(0, 0, W, H);
  // Broad dark vertical bark furrows and weathered charcoal-brown plates
  for (let i = 0; i < 2400; i++) {
    const x = random() * W, y = random() * H, dx = (random() - 0.5) * 4.5;
    const dy = 8 + 34 * random();
    const u = random();
    const color = u < 0.38 ? '#211c18' : u < 0.72 ? '#453c34' : u < 0.90 ? '#5c5247' : '#2d2823';
    for (const offset of [0, -H]) line(ctx, x, y + offset, x + dx, y + dy + offset, 0.9 + random() * 2.8, color);
  }
  // Scaly horizontal plate cracks
  for (let i = 0; i < 650; i++) {
    const x = random() * W, y = random() * H, w = 4 + random() * 11;
    line(ctx, x, y, x + w, y + (random() - 0.5) * 2.5, 0.8 + random() * 1.2, '#1b1714');
  }
  // Fine speckled irregular Nordic crustose lichen clusters (crisp 1-3px organic flecks, never smooth polka-dot ovals!)
  for (let i = 0; i < 65; i++) {
    const cx = random() * W, cy = random() * H;
    const grains = 6 + Math.floor(random() * 10);
    const spread = 4 + random() * 8;
    for (let g = 0; g < grains; g++) {
      const x = cx + (random() - 0.5) * spread * 1.4;
      const y = cy + (random() - 0.5) * spread * 1.8;
      const rx = 0.8 + random() * 2.0, ry = 0.9 + random() * 2.4;
      const shade = 0.72 + 0.30 * random();
      ctx.fillStyle = `rgba(${Math.round(126 * shade)},${Math.round(138 * shade)},${Math.round(122 * shade)},${(0.14 + 0.24 * random()).toFixed(2)})`;
      for (const ox of [0, -W, W]) for (const oy of [0, -H, H]) {
        if (x + ox < -6 || x + ox > W + 6 || y + oy < -6 || y + oy > H + 6) continue;
        ctx.fillRect(x + ox, y + oy, rx, ry);
      }
    }
  }
  const texture = new T.CanvasTexture(image);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(2, 6);
  texture.anisotropy = 4;
  return texture;
}

// Eight boreal spruce habits with natural feathered bough proportions and lighter GPU triangle budgets.
const ARCHETYPES = [
  // 0: Classic full northern spruce
  { seed: 9057, tiers: 17, baseH: 0.11, span: 0.315, taper: 0.74, widthK: 1.04, liftBase: -0.22, archBase: 0.15,
    bendX: 0.009, bendZ: 0.006, bendFreq: 4.8, asym: 0.11, windA: 0.4, drop: 0.06, trunkR: 0.031, crownTop: 0.058, pool: [0, 2, 0, 2, 1] },
  // 1: Old-growth lush layered skirt (also used for landmark spruces)
  { seed: 1019, tiers: 18, baseH: 0.10, span: 0.305, taper: 0.69, widthK: 1.02, liftBase: -0.25, archBase: 0.17,
    bendX: 0.012, bendZ: -0.007, bendFreq: 3.9, asym: 0.13, windA: 1.8, drop: 0.05, trunkR: 0.034, crownTop: 0.060, pool: [0, 2, 0, 1] },
  // 2: Tall interior timber spruce (moderate bare base, airy layered mid-crown)
  { seed: 3271, tiers: 16, baseH: 0.18, span: 0.320, taper: 0.71, widthK: 1.06, liftBase: -0.19, archBase: 0.14,
    bendX: -0.011, bendZ: 0.009, bendFreq: 5.2, asym: 0.12, windA: 2.9, drop: 0.08, trunkR: 0.032, crownTop: 0.056, pool: [0, 2, 1, 2] },
  // 3: Wind-swept asymmetric spruce
  { seed: 5843, tiers: 16, baseH: 0.13, span: 0.315, taper: 0.74, widthK: 1.02, liftBase: -0.24, archBase: 0.16,
    bendX: 0.022, bendZ: 0.011, bendFreq: 2.8, asym: 0.25, windA: 0.7, drop: 0.09, trunkR: 0.030, crownTop: 0.056, pool: [0, 2, 1, 0] },
  // 4: Weathered mature spruce (gentle silhouette notches, natural woody breaks)
  { seed: 7417, tiers: 16, baseH: 0.16, span: 0.330, taper: 0.70, widthK: 1.06, liftBase: -0.26, archBase: 0.18,
    bendX: -0.016, bendZ: -0.012, bendFreq: 4.3, asym: 0.17, windA: 4.1, drop: 0.10, trunkR: 0.033, crownTop: 0.060, pool: [2, 1, 0, 2] },
  // 5: Dense low-skirted young spruce (full feathered silhouette)
  { seed: 2633, tiers: 18, baseH: 0.09, span: 0.340, taper: 0.65, widthK: 1.10, liftBase: -0.20, archBase: 0.14,
    bendX: 0.006, bendZ: -0.005, bendFreq: 5.5, asym: 0.08, windA: 5.2, drop: 0.04, trunkR: 0.030, crownTop: 0.064, pool: [2, 0, 2, 0] },
  // 6: Slender alpine spruce (crisp narrow spire)
  { seed: 8191, tiers: 17, baseH: 0.17, span: 0.275, taper: 0.82, widthK: 0.96, liftBase: -0.18, archBase: 0.13,
    bendX: 0.008, bendZ: 0.010, bendFreq: 6.1, asym: 0.10, windA: 3.4, drop: 0.07, trunkR: 0.027, crownTop: 0.052, pool: [0, 3, 2, 0] },
  // 7: Broad-shouldered mature spruce (full sweeping boughs)
  { seed: 4481, tiers: 16, baseH: 0.12, span: 0.345, taper: 0.64, widthK: 1.08, liftBase: -0.23, archBase: 0.16,
    bendX: -0.014, bendZ: 0.014, bendFreq: 3.4, asym: 0.16, windA: 2.1, drop: 0.08, trunkR: 0.032, crownTop: 0.064, pool: [0, 2, 2, 1] },
];

// Map local bough UV (u, v in 0..1) into one of the four 2x2 atlas tiles with safe border padding.
function atlasUV(tile, u, v, flipU) {
  const col = tile & 1, row = (tile >> 1) & 1;
  const su = flipU ? 1 - u : u;
  // Canvas row 0 is top (GL v in 0.5..1.0); row 1 is bottom (GL v in 0.0..0.5).
  const u0 = col * 0.5 + 0.016, v0 = (1 - row) * 0.5 + 0.016;
  return [u0 + su * 0.468, v0 + v * 0.468];
}

function geometry(T, spec, shapeIdx) {
  const random = seeded(spec.seed);
  // Build unified indexed trunk geometry: main fluted stem + 4-6 ground-hugging buttress roots + lower deadwood twigs (0 extra draw calls).
  const stemCyl = new T.CylinderGeometry(0.0014, spec.trunkR, 1, 8, 6, true);
  const sp = stemCyl.attributes.position;
  const sn = stemCyl.attributes.normal;
  const su = stemCyl.attributes.uv;
  const bendX = h => spec.bendX * h * (0.45 + 0.55 * Math.sin(spec.bendFreq * h + shapeIdx));
  const bendZ = h => spec.bendZ * h * (0.45 + 0.55 * Math.cos(spec.bendFreq * 0.85 * h + shapeIdx * 1.3));

  const rootCount = 4 + (shapeIdx % 3); // 4..6 flared roots per archetype
  const rootAngles = Array.from({ length: rootCount }, (_, k) =>
    (k / rootCount) * Math.PI * 2 + (random() - 0.5) * 0.52 + shapeIdx * 0.41);

  const tPos = [], tNorm = [], tUv = [], tCol = [], tIdx = [];
  for (let i = 0; i < sp.count; i++) {
    const ox = sp.getX(i), h = Math.max(0, sp.getY(i) + 0.5), oz = sp.getZ(i);
    const a = Math.atan2(oz, ox);
    let flute = 0;
    for (let k = 0; k < rootAngles.length; k++) {
      const da = Math.atan2(Math.sin(a - rootAngles[k]), Math.cos(a - rootAngles[k]));
      flute += Math.exp(-da * da * 5.8);
    }
    const baseK = Math.pow(1 - h, 6.5);
    const rootScale = 1 + baseK * (0.34 + 0.56 * flute);
    tPos.push(ox * rootScale + bendX(h), h, oz * rootScale + bendZ(h));
    tNorm.push(sn.getX(i), sn.getY(i), sn.getZ(i));
    tUv.push(su.getX(i), su.getY(i));
    // Vertex color packing: R = root/base moss mask, G = lichen zone, B = grounding AO
    const mossBase = T.MathUtils.clamp((1 - T.MathUtils.smoothstep(h, 0.01, 0.10)) * (0.58 + 0.42 * Math.min(1, flute)), 0, 1);
    const lichenZone = T.MathUtils.smoothstep(h, 0.07, 0.22) * (1 - T.MathUtils.smoothstep(h, 0.52, 0.78));
    const baseAO = 0.58 + 0.42 * T.MathUtils.smoothstep(h, 0.0, 0.065);
    tCol.push(mossBase, lichenZone, baseAO);
  }
  const stemIdx = stemCyl.index.array;
  for (let i = 0; i < stemIdx.length; i++) tIdx.push(stemIdx[i]);

  // 1) 4-6 ground-hugging rounded mossy buttress roots radiating outward (strictly y >= 0 for boundingBox.min.y === 0!)
  const rootSegs = 4;
  for (let k = 0; k < rootAngles.length; k++) {
    const ang = rootAngles[k];
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = -sa, rz = ca; // lateral right vector
    const rLen = spec.trunkR * (3.0 + 1.55 * random());
    const rH0 = spec.trunkR * (1.25 + 0.45 * random());
    const rW0 = spec.trunkR * (0.64 + 0.24 * random());
    const curveLat = (random() - 0.5) * rLen * 0.52;
    const startV = tPos.length / 3;
    for (let s = 0; s <= rootSegs; s++) {
      const t = s / rootSegs;
      const dist = spec.trunkR * 0.48 + t * rLen;
      const lat = Math.sin(t * Math.PI) * curveLat;
      const cx = bendX(0.02) + ca * dist + rx * lat;
      const cz = bendZ(0.02) + sa * dist + rz * lat;
      // Low rounded arching root crawling organically across the forest floor
      const spineH = Math.max(0.0, rH0 * Math.pow(1 - t, 1.85) + 0.009 * Math.sin(t * Math.PI));
      const halfW = rW0 * (1 - 0.70 * t);
      const pts3 = [
        [cx - rx * halfW, 0.0, cz - rz * halfW, -rx * 0.65 + ca * 0.15, 0.62, -rz * 0.65 + sa * 0.15, 0.0, 0.68, 0.62],
        [cx, spineH, cz, ca * 0.16, 0.98, sa * 0.16, 0.5, 0.98 * (1 - 0.14 * t), 0.84 + 0.16 * (1 - t)],
        [cx + rx * halfW, 0.0, cz + rz * halfW, rx * 0.65 + ca * 0.15, 0.62, rz * 0.65 + sa * 0.15, 1.0, 0.68, 0.62],
      ];
      for (const [px, py, pz, nx, ny, nz, uVal, mossV, aoV] of pts3) {
        const nl = Math.hypot(nx, ny, nz) || 1;
        tPos.push(px, Math.max(0.0, py), pz);
        tNorm.push(nx / nl, ny / nl, nz / nl);
        tUv.push(uVal, t * 0.45);
        tCol.push(mossV, 0.0, aoV);
      }
      if (s > 0) {
        const prev = startV + (s - 1) * 3, cur = startV + s * 3;
        tIdx.push(prev, cur, prev + 1, prev + 1, cur, cur + 1);
        tIdx.push(prev + 1, cur + 1, prev + 2, prev + 2, cur + 1, cur + 2);
      }
    }
  }

  // 2) Fine gnarled lower bare-stem deadwood twigs scaled to the lower crown skirt (0 extra draw calls)
  const deadCount = 6 + (shapeIdx % 3);
  for (let d = 0; d < deadCount; d++) {
    const frac = (d + 0.25 + 0.5 * random()) / deadCount;
    const h0 = 0.065 + frac * Math.max(0.05, spec.baseH - 0.035);
    if (h0 < 0.055 || h0 > spec.baseH + 0.03) continue;
    const ang = d * 2.39996 + shapeIdx * 1.1 + (random() - 0.5) * 0.65;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = -sa, rz = ca;
    const stemR = spec.trunkR * (1 - h0 * 0.65);
    const bLen = (0.062 + 0.068 * random()) * (0.72 + 0.45 * frac);
    const droop = -0.014 - 0.018 * random();
    const r0 = Math.max(0.0014, stemR * (0.088 + 0.048 * random()));
    const r1 = r0 * 0.20;
    const bx0 = bendX(h0) + ca * stemR * 0.72, bz0 = bendZ(h0) + sa * stemR * 0.72;
    const midBend = (random() - 0.5) * bLen * 0.30;
    const startV = tPos.length / 3;
    const segs = 2;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const rad = r0 + (r1 - r0) * t;
      const cx = bx0 + ca * bLen * t + rx * Math.sin(t * Math.PI) * midBend;
      const cz = bz0 + sa * bLen * t + rz * Math.sin(t * Math.PI) * midBend;
      const cy = Math.max(0.02, h0 + droop * t + 0.011 * Math.sin(t * Math.PI * 1.3) * t);
      for (let j = 0; j < 3; j++) {
        const a3 = (j / 3) * Math.PI * 2;
        const ny = Math.sin(a3), nr = Math.cos(a3);
        const nx = rx * nr, nz = rz * nr;
        tPos.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
        tNorm.push(nx, ny, nz);
        tUv.push(j / 3, t * 0.35);
        tCol.push(0.04, 0.14, 0.80);
      }
      if (s > 0) {
        const prev = startV + (s - 1) * 3, cur = startV + s * 3;
        for (let j = 0; j < 3; j++) {
          const jn = (j + 1) % 3;
          tIdx.push(prev + j, cur + j, prev + jn, prev + jn, cur + j, cur + jn);
        }
      }
    }
  }

  const trunk = new T.BufferGeometry();
  trunk.setIndex(tIdx);
  trunk.setAttribute('position', new T.Float32BufferAttribute(tPos, 3));
  trunk.setAttribute('normal', new T.Float32BufferAttribute(tNorm, 3));
  trunk.setAttribute('uv', new T.Float32BufferAttribute(tUv, 2));
  trunk.setAttribute('color', new T.Float32BufferAttribute(tCol, 3));
  trunk.computeVertexNormals();

  const pos = [], norm = [], uv = [], colors = [], exposure = [], indices = [];
  const tiers = spec.tiers;
  const topH = 0.935;
  for (let tier = 0; tier < tiers; tier++) {
    const frac = tier / (tiers - 1);
    const h = spec.baseH + (topH - spec.baseH) * frac + 0.020 * (random() - 0.5);
    // Fewer, less rigid spokes per whorl break the mechanical star-wheel look from above
    // while reducing triangle and alpha-overdraw cost on the GPU.
    const branches = Math.max(3, Math.round(6.1 - 2.4 * frac) + (random() < 0.22 ? 1 : 0));
    const phase = 2.39996 * tier + 1.15 * random();
    const mature = 1 - T.MathUtils.smoothstep(h, 0.58, 0.86);
    const spread = 1 + 0.22 * mature;
    for (let b = 0; b < branches; b++) {
      // Natural branch dropout creates organic breathing gaps and silhouette notches.
      if (tier > 0 && tier < tiers - 2 && random() < spec.drop) continue;
      const angle = phase + 2 * Math.PI * (b + 0.52 * (random() - 0.5)) / branches;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const windFactor = 1 + spec.asym * Math.cos(angle - spec.windA);
      const baseY = h + 0.020 * (random() - 0.5);
      const env = Math.pow(Math.max(0.03, 1 - h), spec.taper);
      const len = spec.span * env * windFactor * (0.72 + 0.44 * random());
      // Proportioned to the botanical 2x2 Norway spruce sprays (feathered silhouette, never fat origami blades).
      const width = len * (0.48 + 0.14 * random()) * spec.widthK;
      const lift = spec.liftBase + 0.78 * h + 0.20 * (random() - 0.5);
      const twist = (random() - 0.5) * 0.30;
      const arch = spec.archBase + 0.14 * random();
      // Gentle secondary drape (18-30 deg) gives airy 3D spruce volume without harsh X-folded paper seams.
      const underTilt = (random() < 0.5 ? 1 : -1) * (0.32 + 0.22 * random());
      const tile = h > 0.74 ? (random() < 0.72 ? 3 : 0) : spec.pool[Math.floor(random() * spec.pool.length)];
      const flipU = random() < 0.5;
      // Per-bough botanical role: avoid averaging everything into one muddy mid-tone.
      // Give each bough a crisp identity within the same tree — fresh sage-olive outer
      // growth, earthy olive-spruce body, or distinct warm ochre/russet weathered boughs.
      const boughVal = 0.86 + 0.28 * random();
      const clusterWave = 0.5 + 0.5 * Math.sin(angle * 1.7 + h * 7.8 + shapeIdx * 2.1);
      const dryChance = 0.22 + 0.22 * (1 - h) + 0.14 * clusterWave;
      let boughWarmth;
      if (random() < dryChance) {
        // Distinctly weathered golden-ochre / dry russet bough cluster
        boughWarmth = 0.74 + 0.26 * random();
      } else if (random() < 0.45 + 0.30 * h) {
        // Fresh living sage-olive / muted moss-spruce bough
        boughWarmth = 0.04 + 0.22 * random();
      } else {
        // Natural warm-olive transitional bough
        boughWarmth = 0.34 + 0.24 * random();
      }

      for (let layer = 0; layer < 2; layer++) {
        // Secondary layer is offset in yaw & length to create lush organic overlapping needle clusters
        // rather than symmetric double-bladed fins.
        const segments = 2, start = pos.length / 3;
        const yLayerOff = layer ? -0.018 * len : 0.0;
        const angleOff = layer ? (random() < 0.5 ? 1 : -1) * (0.18 + 0.18 * random()) : 0.0;
        const lenScale = layer ? (0.80 + 0.14 * random()) : 1.0;
        const ldx = Math.cos(angle + angleOff), ldz = Math.sin(angle + angleOff);
        for (let j = 0; j <= segments; j++) {
          const t = j / segments;
          const reach = (layer ? 0.06 + 0.90 * t : 0.02 + 0.98 * t) * lenScale;
          const radial = reach * len * spread;
          // Authentic Norway spruce swoop: gentle mid-span droop with a soft upturned needle-tip flare.
          const swoop = -arch * (1 + 0.12 * mature) * Math.sin(Math.PI * Math.min(1, t * 0.92)) + 0.042 * t * t;
          const y = baseY + yLayerOff + len * (lift * reach + swoop);
          const tilt = twist + (layer ? underTilt : -0.08 + 0.16 * t);
          for (const side of [-1, 1]) {
            const tipTaper = 1.0 - 0.18 * Math.pow(t, 2.0);
            const w = width * spread * (layer ? 0.86 : 1.0) * (0.90 + 0.10 * Math.sin(t * Math.PI)) * tipTaper * side;
            const px = bendX(h) + ldx * radial - ldz * w * Math.cos(tilt);
            const py = Math.min(0.995, y + w * Math.sin(tilt));
            const pz = bendZ(h) + ldz * radial + ldx * w * Math.cos(tilt);
            pos.push(px, py, pz);
            // Soft hemispherical canopy normal reads naturally from both high aerial and ground eye-level.
            const nx = ldx * 0.72 - ldz * 0.18 * side;
            const ny = (layer ? 0.46 : 0.64) + 0.24 * reach;
            const nz = ldz * 0.72 + ldx * 0.18 * side;
            const nl = Math.hypot(nx, ny, nz) || 1;
            norm.push(nx / nl, ny / nl, nz / nl);
            const [au, av] = atlasUV(tile, (side + 1) * 0.5, t, flipU);
            uv.push(au, av);
            const ao = (layer ? 0.60 : 0.74) + 0.30 * reach + 0.10 * h;
            const v = T.MathUtils.clamp(ao * boughVal, 0.42, 1.25);
            // Pack botanical channels into vertex color:
            // R = ao/value, G = per-bough warmth (sage-olive -> ochre/russet), B = outer tip reach (inner core -> fresh tip)
            const tipReach = T.MathUtils.clamp((layer ? 0.18 : 0.32) + 0.72 * t + 0.14 * h, 0, 1);
            const warmV = T.MathUtils.clamp(boughWarmth + (layer ? 0.08 : -0.06) * (1 - t), 0, 1);
            colors.push(v, warmV, tipReach);
            exposure.push((layer ? 0.60 : 0.84) * (0.46 + 0.54 * reach));
          }
          if (j) {
            const a = start + 2 * (j - 1);
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
    }
  }

  // Soft graduated crown apex (4 crossed leader sprays instead of a bare vertical antenna).
  const apexCount = 4;
  for (let k = 0; k < apexCount; k++) {
    const a = pos.length / 3;
    const angle = shapeIdx * 1.13 + k * (Math.PI / apexCount) + (random() - 0.5) * 0.28;
    const h0 = 0.875 + 0.025 * (k % 2);
    const h1 = k === 0 ? 1.0 : 0.968 + 0.030 * random();
    const w0 = spec.crownTop * (0.85 + 0.30 * random());
    const w1 = w0 * 0.32;
    const flipU = k % 2 === 1;
    for (const t of [0, 1]) {
      const h = h0 + (h1 - h0) * t;
      const wBase = w0 + (w1 - w0) * t;
      for (const side of [-1, 1]) {
        const w = wBase * side;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        pos.push(bendX(h) + w * ca, h, bendZ(h) + w * sa);
        const nx = ca * side * 0.48, ny = 0.82, nz = sa * side * 0.48;
        const nl = Math.hypot(nx, ny, nz) || 1;
        norm.push(nx / nl, ny / nl, nz / nl);
        const [au, av] = atlasUV(3, (side + 1) * 0.5, t, flipU);
        uv.push(au, av);
        colors.push(0.94, 0.24 + 0.28 * ((k % 2) * 0.5 + 0.25), 0.72 + 0.26 * t);
        exposure.push(0.72 + 0.16 * t);
      }
    }
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  // Set the skirt height from the lowest draped needle card, including its rolled edge.
  // An affine remap keeps the individual arches intact and the leader at unit height.
  let lowest = 1;
  for (let i = 1; i < pos.length; i += 3) lowest = Math.min(lowest, pos[i]);
  const scaleY = (1 - spec.baseH) / (1 - lowest);
  for (let i = 1; i < pos.length; i += 3) pos[i] = 1 - (1 - pos[i]) * scaleY;

  const crown = new T.BufferGeometry();
  crown.setIndex(indices);
  for (const [name, data, stride] of [
    ['position', pos, 3],
    ['normal', norm, 3],
    ['uv', uv, 2],
    ['color', colors, 3],
    ['spruceExposure', exposure, 1],
  ]) {
    crown.setAttribute(name, new T.Float32BufferAttribute(data, stride));
  }
  crown.computeBoundingBox();
  crown.computeBoundingSphere();
  trunk.computeBoundingBox();
  trunk.computeBoundingSphere();
  return { trunk, crown };
}

function attachSpruceFade(material, fadeUniforms, fadeOn, cacheKey, extraCompile) {
  material.onBeforeCompile = sh => {
    sh.uniforms.uHqEye = fadeUniforms.uHqEye;
    sh.uniforms.uHqShift = fadeUniforms.uHqShift;
    sh.uniforms.uHqBand = fadeUniforms.uHqBand;
    sh.uniforms.uHqFadeOn = { value: fadeOn ? 1 : 0 };
    const rootExpr = fadeOn ? 'aHqRoot' : '(modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz';
    sh.vertexShader = (fadeOn ? 'attribute vec2 aHqRoot;\n' : '') + HQ_FADE_VERT_DECL + sh.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vHqFade = hqComputeFade(${rootExpr});`);
    sh.fragmentShader = HQ_FADE_FRAG_DECL + sh.fragmentShader
      .replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        if (vHqFade < 0.999 && (vHqFade <= 0.001 || hqIgn(gl_FragCoord.xy) >= vHqFade)) discard;`);
    if (extraCompile) extraCompile(sh, rootExpr);
  };
  material.customProgramCacheKey = () => cacheKey;
}

export function makeSpruceAssets(THREE, snow, fadeUniforms = makeDefaultFadeUniforms(THREE)) {
  const bark = barkTexture(THREE), map = needleTexture(THREE);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: bark,
    bumpMap: bark,
    bumpScale: 0.022,
    roughness: 0.92,
    vertexColors: true,
  });
  attachSpruceFade(trunkMat, fadeUniforms, true, 'hq-spruce-trunk-v2', (sh) => {
    sh.uniforms.uTrunkSnow = snow;
    sh.vertexShader = 'varying vec3 vTrPack, vTrW, vTrN;\n' + sh.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        vTrPack = color.rgb;
        vColor.rgb = vec3(1.0);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 trWp = vec4(transformed, 1.0);
        mat3 trNm = mat3(modelMatrix);
        #ifdef USE_INSTANCING
          trWp = instanceMatrix * trWp;
          trNm = trNm * mat3(instanceMatrix);
        #endif
        vTrW = (modelMatrix * trWp).xyz;
        vTrN = normalize(trNm * objectNormal);`);
    sh.fragmentShader = 'uniform float uTrunkSnow;\nvarying vec3 vTrPack, vTrW, vTrN;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 tn = normalize(vTrN);
          float mNoise = 0.5 + 0.5 * sin(vTrW.x * 4.3 + vTrW.z * 3.7) * cos(vTrW.y * 5.2 - vTrW.x * 2.9);
          float fineN = 0.5 + 0.5 * sin(vTrW.x * 13.5 - vTrW.z * 11.8 + vTrW.y * 9.4);
          // Earthy Nordic moss blanketing upward-facing flared roots & lower bark collars (muted olive-peat -> golden-olive -> dry russet, never saturated emerald!)
          float mossAmt = smoothstep(0.18, 0.72, vTrPack.r * (0.78 + 0.42 * mNoise) + smoothstep(0.28, 0.85, tn.y) * vTrPack.r * 0.45);
          float mossHue = 0.5 + 0.5 * sin(vTrW.x * 1.8 - vTrW.z * 2.1);
          vec3 rootMoss = mix(vec3(0.056, 0.058, 0.030), mix(vec3(0.124, 0.118, 0.048), vec3(0.134, 0.092, 0.042), smoothstep(0.42, 0.90, mossHue)), mNoise * 0.65 + fineN * 0.35);
          // Subtle pale sage-grey Nordic crustose lichen on damp mid-stem bark
          float lichenAmt = vTrPack.g * smoothstep(0.68, 0.90, mNoise * 0.58 + fineN * 0.42) * (1.0 - mossAmt);
          vec3 barkCol = mix(diffuseColor.rgb * (0.86 + 0.24 * fineN), vec3(0.14, 0.16, 0.135), lichenAmt * 0.52);
          vec3 col = mix(barkCol, rootMoss, mossAmt * 0.90) * vTrPack.b;
          // Winter snow resting on flared root tops and clinging lightly to bark ridges
          float rootSnow = smoothstep(0.18, 0.82, uTrunkSnow) * smoothstep(0.32, 0.80, tn.y + 0.22 * (mNoise - 0.45)) * smoothstep(0.15, 0.65, vTrPack.r);
          vec3 snowCol = mix(vec3(0.76, 0.82, 0.89), vec3(0.92, 0.95, 0.98), smoothstep(0.42, 0.90, tn.y));
          diffuseColor.rgb = mix(col, snowCol, rootSnow * 0.92);
        }`);
  });

  const cutout = { map, side: THREE.DoubleSide, alphaTest: 0.36 };
  const makeCrownMat = fadeOn => {
    const mat = new THREE.MeshStandardMaterial({
      ...cutout,
      bumpMap: map,
      bumpScale: 0.0020,
      vertexColors: true,
      roughness: 0.92,
    });
    attachSpruceFade(mat, fadeUniforms, fadeOn, fadeOn ? 'hq-spruce-crown-v4' : 'hq-spruce-landmark-crown-v4', (sh, rootExpr) => {
      sh.uniforms.uSpruceSnow = snow;
      sh.uniforms.uWindTime = fadeUniforms.uWindTime || { value: 0 };
      sh.vertexShader = 'uniform float uSpruceSnow, uWindTime; attribute float spruceExposure; varying float vSpruceExposure; varying float vSpruceSnowVar; varying float vSpruceH; varying vec3 vSpruceW; varying vec3 vSpruceN; varying vec4 vSpruceBio;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vSpruceH = clamp(transformed.y, 0.0, 1.0);
          // Plump heavy winter snow volume puffing upward-facing outer bough clusters gently without extra geometry.
          float puff = smoothstep(0.25, 0.95, uSpruceSnow) * smoothstep(0.35, 0.92, spruceExposure);
          transformed.y += 0.011 * puff;
          // Restrained Nordic wind sway (<=2 deg at spire, 4-7s slow period, roots strictly locked).
          vec2 windRoot = (${rootExpr});
          float windPh = dot(windRoot, vec2(0.17, 0.23));
          float sway = (sin(uWindTime * 1.15 + windPh) * 0.65 + sin(uWindTime * 0.72 + windPh * 1.7 + 1.3) * 0.35);
          float bend = pow(vSpruceH, 1.85) * 0.022;
          transformed.x += sway * bend;
          transformed.z += cos(uWindTime * 0.92 + windPh * 1.3) * bend * 0.55;
          vec4 spW = vec4(transformed, 1.0);
          mat3 spNm = mat3(modelMatrix);
          #ifdef USE_INSTANCING
            spW = instanceMatrix * spW;
            spNm = spNm * mat3(instanceMatrix);
          #endif
          vSpruceW = (modelMatrix * spW).xyz;
          vSpruceN = normalize(spNm * objectNormal);`)
        .replace('#include <color_vertex>', `#include <color_vertex>
          vSpruceExposure = spruceExposure;
          vec2 idXZ = floor((${rootExpr} + uHqShift) * 2.0 + 0.5) * 0.5;
          float treeR1 = hqHash2(idXZ + vec2(3.1, 9.7));
          float treeR2 = hqHash2(idXZ + vec2(29.3, 13.1));
          vSpruceSnowVar = 0.86 + 0.28 * treeR2;
          float valShift = 0.88 + 0.24 * treeR2;
          float hShade = mix(0.80, 1.12, smoothstep(0.06, 0.92, position.y));
          // Pass packed botanical channels: x = boughWarmth, y = tipReach, z = treeWarmBias, w = treeSageBias
          float treeWarm = 0.30 + 0.42 * treeR1;
          float treeBright = 1.0;
          #ifdef USE_INSTANCING_COLOR
            vec3 instCol = instanceColor.rgb;
            float instLuma = dot(instCol, vec3(0.2126, 0.7152, 0.0722));
            // Use CROWNS instanceColor to steer each tree's warm-vs-olive balance and brightness
            // without collapsing the entire tree into a single flat monochrome tint.
            float rgRatio = (instCol.r - instCol.g * 0.86) / max(instLuma, 0.015);
            treeWarm = clamp(0.46 + rgRatio * 0.90 + (treeR1 - 0.5) * 0.18, 0.18, 0.82);
            treeBright = clamp(0.86 + instLuma * 2.10, 0.88, 1.24);
          #endif
          vSpruceBio = vec4(color.g, color.b, treeWarm, treeR1);
          float vAo = color.r * valShift * hShade * treeBright;
          vColor.rgb = vec3(vAo);`);
      sh.fragmentShader = 'uniform float uSpruceSnow; varying float vSpruceExposure; varying float vSpruceSnowVar; varying float vSpruceH; varying vec3 vSpruceW; varying vec3 vSpruceN; varying vec4 vSpruceBio;\n' + sh.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            // Multi-toned boreal spruce foliage: every individual tree weaves together
            // deep muted pine-umber inner boughs, earthy olive-spruce mid-crown, pale misty
            // sage-olive outer needle tips, and distinct warm ochre/russet weathered bough
            // clusters (zero cold spinach green and zero single-color paint-dipped trees).
            float needlePercep = sqrt(max(sampledDiffuseColor.g, 0.0));
            float wN1 = 0.5 + 0.5 * sin(vSpruceW.x * 1.15 + vSpruceW.z * 1.05 + vSpruceBio.w * 6.28) * cos(vSpruceW.y * 1.25 - vSpruceW.x * 0.95);
            float wN2 = 0.5 + 0.5 * sin(vSpruceW.x * 4.2 - vSpruceW.y * 3.5 + vSpruceW.z * 3.8);
            float pillowNoise = wN1 * 0.64 + wN2 * 0.36;

            // Preserve natural warm-brown woody twigs inside the bough atlas while tinting needles.
            float woodMask = smoothstep(0.010, 0.050, sampledDiffuseColor.r - sampledDiffuseColor.b);

            float boughWarm = vSpruceBio.x;
            float tipReach = vSpruceBio.y;
            float treeWarm = vSpruceBio.z;

            // Opus Nordic spruce palette: cold damp boreal blue-green (#2C3A31), restrained dark pine core,
            // zero autumnal orange/yellow wash; only subtle dark weathered inner twigs.
            vec3 coreUmber = vec3(0.055, 0.082, 0.072);  // deep damp boreal pine interior (#141D1A)
            vec3 midOlive  = vec3(0.115, 0.175, 0.148);  // cold Nordic spruce body (#23332C)
            vec3 tipSage   = vec3(0.185, 0.258, 0.222);  // cool misty spruce needle tips (#2F4138)
            vec3 dryOchre  = vec3(0.225, 0.215, 0.145);  // muted damp olive-brown inner boughs
            vec3 dryRusset = vec3(0.195, 0.155, 0.105);  // subtle dark weathered spruce shadow

            float outerK = clamp(tipReach * 0.68 + vSpruceExposure * 0.22 + vSpruceH * 0.24 - 0.16, 0.0, 1.0);
            vec3 liveNeedle = mix(coreUmber, midOlive, smoothstep(0.08, 0.54, outerK));
            liveNeedle = mix(liveNeedle, tipSage, smoothstep(0.50, 0.94, outerK) * (0.58 + 0.42 * wN2));

            float warmDrive = boughWarm * 0.72 + wN1 * 0.28 + (treeWarm - 0.5) * 0.28;
            float ochreAmt = smoothstep(0.56, 0.84, warmDrive);
            float russetAmt = smoothstep(0.78, 0.98, warmDrive + (1.0 - vSpruceH) * 0.12);
            vec3 weatheredCol = mix(dryOchre, dryRusset, russetAmt * 0.75);
            weatheredCol *= mix(0.82, 1.04, smoothstep(0.12, 0.88, tipReach));
            vec3 needlePalette = mix(liveNeedle, weatheredCol, ochreAmt * 0.26);

            // Let upper spire & outer sky-facing shoots retain subtle fresh sage highlights even on warm trees.
            float crownFresh = smoothstep(0.62, 0.96, vSpruceH * 0.52 + tipReach * 0.48) * (1.0 - ochreAmt * 0.55);
            needlePalette = mix(needlePalette, tipSage, crownFresh * 0.40);

            // Fine dappled needle-spray contrast.
            float crownPatch = smoothstep(0.16, 0.86, wN1 * 0.62 + wN2 * 0.38);
            needlePalette *= mix(vec3(0.86, 0.85, 0.82), vec3(1.12, 1.11, 1.05), crownPatch * (0.35 + 0.65 * vSpruceExposure));

            vec3 twigCol = vec3(0.28, 0.21, 0.145);
            vec3 finalPalette = mix(needlePalette, twigCol, woodMask * 0.72);
            diffuseColor.rgb *= finalPalette * mix(0.86, 1.14, vSpruceH * 0.48 + vSpruceExposure * 0.52);

            float upFace = smoothstep(0.15, 0.85, normalize(vSpruceN).y);
            float tipMask = smoothstep(0.32, 0.78, needlePercep);
            float heavySnow = smoothstep(0.15, 0.92, uSpruceSnow);
            // Keep shadowed inner/lower evergreen needles deep muted spruce while outer upward tips carry snow pillows!
            float snowDrive = heavySnow * vSpruceSnowVar * (vSpruceExposure * 0.72 + upFace * 0.32 + tipMask * 0.42 + pillowNoise * 0.36 - 0.22);
            float snowCover = smoothstep(0.42, 0.82, snowDrive);
            diffuseColor.rgb *= mix(vec3(1.0), vec3(0.72, 0.74, 0.73), heavySnow * (1.0 - snowCover) * 0.45);
            // Calm polar-night cool slate-white snow pillows.
            vec3 snowShadow = vec3(0.56, 0.63, 0.70);
            vec3 snowLight = vec3(0.92, 0.95, 0.98);
            vec3 snowTint = mix(snowShadow, snowLight, smoothstep(0.22, 0.86, vSpruceExposure * 0.50 + upFace * 0.26 + pillowNoise * 0.40));
            diffuseColor.rgb = mix(diffuseColor.rgb, snowTint, snowCover * 0.92);
          }`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          // Balanced sky bounce + wet-needle grazing skylight sheen (keeps rainy night spruce needles readable) + restrained backlit translucency.
          float boughSnowLift = smoothstep(0.30, 0.92, uSpruceSnow) * smoothstep(0.52, 0.95, vSpruceExposure);
          reflectedLight.indirectDiffuse *= 1.24 + 0.24 * vSpruceExposure + 0.22 * boughSnowLift;
          vec3 spView = normalize(vViewPosition);
          float spRim = pow(1.0 - abs(dot(spView, normalize(normal))), 2.2);
          reflectedLight.indirectSpecular += vec3(0.024, 0.034, 0.042) * spRim * (0.45 + 0.55 * vSpruceExposure) * (1.0 - 0.75 * boughSnowLift);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.045, 0.068, 0.064) * (0.35 + 0.65 * vSpruceExposure) * (1.0 - 0.70 * boughSnowLift);
          #if NUM_DIR_LIGHTS > 0
            float backLit = pow(clamp(dot(spView, -directionalLights[0].direction), 0.0, 1.0), 3.4);
            reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * vec3(0.45, 0.72, 0.52)
              * backLit * (0.16 + 0.22 * vSpruceExposure) * (1.0 - 0.85 * boughSnowLift);
          #endif`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor *= mix(1.0, 0.90, sampledDiffuseColor.g);`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
          material.specularColor = vec3(0.012);
          material.specularF90 = 0.28;`);
    });
    return mat;
  };

  const crownMat = makeCrownMat(true);
  const landmarkCrownMat = makeCrownMat(false);

  const depthMaterial = new THREE.MeshDepthMaterial({ ...cutout, depthPacking: THREE.RGBADepthPacking });
  attachSpruceFade(depthMaterial, fadeUniforms, true, 'hq-spruce-depth');
  const landmarkDepthMaterial = new THREE.MeshDepthMaterial({ ...cutout, depthPacking: THREE.RGBADepthPacking });

  const variants = ARCHETYPES.map((spec, shapeIdx) => {
    const g = geometry(THREE, spec, shapeIdx);
    return {
      trunk: { geometry: g.trunk, material: trunkMat },
      crown: {
        geometry: g.crown,
        material: crownMat,
        depthMaterial,
        landmarkMaterial: landmarkCrownMat,
        landmarkDepthMaterial,
      },
    };
  });
  return variants;
}
