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
  float stagger = h2 * 0.52;
  float introWave = smoothstep(stagger, stagger + 0.48, globalBlend);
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
    uHqBand: { value: new THREE.Vector4(46, 52, 1, 5) },
  };
}

// 2x2 atlas (1024x1024) of four distinct spruce spray drawings in one sampler:
// (0,0) lush sweeping bough, (1,0) gnarled weathered bough,
// (0,1) dense young feathery bough, (1,1) crisp upper spire/leader spray.
function needleTexture(T) {
  const S = 1024, H = 512;
  const image = canvas(S, S), ctx = image.getContext('2d', { willReadFrequently: true });

  // Rich dark boreal pine inner needles transitioning to softer sage tips so sub-twigs
  // show genuine depth and feathery open gaps rather than a solid uniform triangular card.
  const palettes = [
    ['#364833', '#495e43', '#5f7656', '#798e6b', '#93a47f', '#aeb994'],
    ['#32422f', '#45583f', '#5a6f52', '#748766', '#8d9c7a', '#a7b28e'],
    ['#3a4e36', '#4e6547', '#667e5b', '#809571', '#9aa984', '#b4bf9a'],
    ['#354632', '#485d42', '#5e7555', '#788d6a', '#91a27e', '#abb793'],
  ];

  function drawSprayTile(ox, oy, styleIdx, seed) {
    const random = seeded(seed);
    const foliage = palettes[styleIdx];
    const weathered = styleIdx === 1;
    const young = styleIdx === 2;
    const spire = styleIdx === 3;
    const bendAmp = weathered ? 18 : young ? 10 : 13;
    const bendFreq = weathered ? 6.2 : 4.8;
    const drift = weathered ? (random() < 0.5 ? -18 : 18) : 9;
    const axis = t => ox + 256 + bendAmp * Math.sin(t * bendFreq + styleIdx) + t * drift;

    function shoot(x, y, dx, dy, scale) {
      const length = Math.hypot(dx, dy);
      if (length < 1) return;
      const ux = dx / length, uy = dy / length;
      line(ctx, x, y, x + dx, y + dy, (weathered ? 2.6 : 2.1) * scale, weathered ? '#574632' : '#4f3f2d');
      const step = (weathered ? 3.2 : young ? 2.5 : 2.8) * scale;
      const count = Math.ceil(length / step);
      for (let i = 0; i < count; i++) {
        for (const side of [-1, 1]) {
          if (random() < (weathered ? 0.24 : 0.14)) continue;
          const t = (i + random()) / count;
          const n = (5.0 + 7.0 * random()) * scale * (young ? 1.10 : spire ? 0.90 : 1.0) * (1.08 - 0.36 * t);
          const ahead = n * (spire ? 0.58 + 0.42 * random() : 0.36 + 0.56 * random());
          const px = x + t * dx, py = y + t * dy;
          // Darker inner needles near the twig base, brighter tips along outer feathery edges
          const shade = Math.min(5, Math.max(0, Math.floor(t * 3.2 + random() * 2.6)));
          line(ctx, px, py, px + ux * ahead - side * uy * n, py + uy * ahead + side * ux * n,
            (1.25 + random() * 0.85) * scale, foliage[shade]);
        }
      }
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox + 8, oy + 8, H - 16, H - 16);
    ctx.clip();

    // Central woody stem (bottom v=0 to tip v=1 -> oy+502 up to oy+18)
    for (let i = 0; i < 24; i++) {
      const t = i / 24;
      line(ctx, axis(t), oy + 500 - t * 476, axis(t + 1 / 24), oy + 500 - (t + 1 / 24) * 476,
        (weathered ? 8.8 : 7.4) * (1 - t) + 1.2, '#4c3c2b');
    }

    // Irregular fingered sub-branches with organic gaps (never a straight-edged solid triangle!)
    const pairs = weathered ? 14 : young ? 18 : spire ? 16 : 16;
    const maxW = spire ? 154 : young ? 198 : weathered ? 186 : 192;
    for (const side of [-1, 1]) {
      for (let j = 0; j < pairs; j++) {
        // Intentional gaps between lateral shoot clusters break up the card silhouette organically
        if (j > 1 && j < pairs - 2 && random() < (weathered ? 0.28 : 0.16)) continue;
        const t = (j + 0.18 + 0.68 * random()) / (pairs + 0.8);
        const x = axis(t), y = oy + 490 - t * 458;
        // Scalloped width envelope (sinusoidal lobe modulation breaks up linear triangle edges!)
        const lobe = 0.62 + 0.38 * Math.sin(t * Math.PI * 3.8 + side * 1.4 + styleIdx);
        const width = maxW * Math.pow(1 - t * 0.92, spire ? 0.82 : young ? 0.56 : 0.64) * lobe * (0.58 + 0.54 * random());
        const dx = side * width;
        const dy = -width * (spire ? 0.46 + random() * 0.44 : 0.24 + random() * 0.52);
        shoot(x, y, dx, dy, young ? 1.08 : 1.02);
        const twigs = (young ? 3 : 2) + Math.floor(width / 28);
        for (let k = 1; k <= twigs; k++) {
          const f = (k - 0.32 * random()) / (twigs + 0.5);
          const len = (14 + 34 * (1 - f)) * (0.62 + 0.76 * random());
          const angle = Math.atan2(dy, dx) + side * (k % 2 ? -0.88 : 0.58);
          shoot(x + dx * f, y + dy * f, len * Math.cos(angle), len * Math.sin(angle), 0.90);
        }
      }
    }
    shoot(axis(0.88), oy + 68, (random() - 0.5) * 18, -48, spire ? 0.90 : 0.84);
    ctx.restore();
  }

  drawSprayTile(0, 0, 0, 90541);
  drawSprayTile(H, 0, 1, 41809);
  drawSprayTile(0, H, 2, 73127);
  drawSprayTile(H, H, 3, 25913);

  const texture = new T.CanvasTexture(image);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = false;
  texture.mipmaps = [image];

  // Preserve silhouette alpha coverage across mip levels without compounding.
  const cutoff = Math.ceil(255 * 0.40);
  const base = ctx.getImageData(0, 0, S, S).data;
  let hits = 0;
  for (let i = 3; i < base.length; i += 4) if (base[i] >= cutoff) hits++;
  const coverage = hits / (S * S);
  for (let size = S / 2; size >= 1; size /= 2) {
    const mip = canvas(size, size), m = mip.getContext('2d', { willReadFrequently: true });
    m.imageSmoothingQuality = 'high';
    m.drawImage(image, 0, 0, size, size);
    const pixels = m.getImageData(0, 0, size, size), data = pixels.data;
    const hist = new Uint32Array(256);
    for (let i = 3; i < data.length; i += 4) hist[data[i]]++;
    let threshold = 255, n = hist[255];
    while (threshold > 1 && n < coverage * size * size) n += hist[--threshold];
    const gain = (cutoff + 1) / threshold;
    for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, data[i] * gain);
    m.putImageData(pixels, 0, 0);
    texture.mipmaps.push(mip);
  }
  texture.needsUpdate = true;
  return texture;
}

function barkTexture(T) {
  const image = canvas(128, 256), ctx = image.getContext('2d'), random = seeded(2048);
  ctx.fillStyle = '#6d6157';
  ctx.fillRect(0, 0, 128, 256);
  for (let i = 0; i < 1500; i++) {
    const x = random() * 128, y = random() * 256, dx = random() * 3 - 1.5;
    const dy = 3 + 17 * random();
    const color = i % 3 ? '#50473d' : '#91816d';
    for (const offset of [0, -256]) line(ctx, x, y + offset, x + dx, y + dy + offset, 0.5 + random() * 1.8, color);
  }
  const texture = new T.CanvasTexture(image);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.repeat.set(2, 7);
  return texture;
}

// Eight distinct boreal spruce silhouettes so neighboring trees never look cloned,
// while respecting eye-level yard/trail clearance (baseH >= 0.22, span <= 0.275).
const ARCHETYPES = [
  // 0: Classic balanced northern spire
  { seed: 9057, tiers: 14, baseH: 0.24, span: 0.248, taper: 0.80, widthK: 0.98, liftBase: -0.38, archBase: 0.16,
    bendX: 0.009, bendZ: 0.006, bendFreq: 4.8, asym: 0.09, windA: 0.4, drop: 0.05, trunkR: 0.024, crownTop: 0.038, pool: [0, 2, 3] },
  // 1: Old-growth lush layered skirt (also used for landmark spruces — dense smaller boughs, zero giant flat cards)
  { seed: 1019, tiers: 18, baseH: 0.21, span: 0.230, taper: 0.72, widthK: 0.86, liftBase: -0.42, archBase: 0.19,
    bendX: 0.012, bendZ: -0.007, bendFreq: 3.9, asym: 0.12, windA: 1.8, drop: 0.05, trunkR: 0.026, crownTop: 0.044, pool: [0, 1, 2] },
  // 2: High-skirted interior forest giant (tall bare lower trunk)
  { seed: 3271, tiers: 12, baseH: 0.35, span: 0.256, taper: 0.74, widthK: 1.02, liftBase: -0.32, archBase: 0.15,
    bendX: -0.011, bendZ: 0.009, bendFreq: 5.2, asym: 0.11, windA: 2.9, drop: 0.10, trunkR: 0.025, crownTop: 0.042, pool: [0, 1, 3] },
  // 3: Wind-swept asymmetric spruce (curved trunk + leeward-biased boughs)
  { seed: 5843, tiers: 14, baseH: 0.26, span: 0.252, taper: 0.78, widthK: 0.96, liftBase: -0.40, archBase: 0.18,
    bendX: 0.025, bendZ: 0.012, bendFreq: 2.8, asym: 0.32, windA: 0.7, drop: 0.14, trunkR: 0.023, crownTop: 0.040, pool: [1, 0, 3] },
  // 4: Weathered & gapped old spruce (irregular tiers + broken-branch notches)
  { seed: 7417, tiers: 13, baseH: 0.29, span: 0.264, taper: 0.73, widthK: 1.00, liftBase: -0.44, archBase: 0.20,
    bendX: -0.018, bendZ: -0.014, bendFreq: 4.3, asym: 0.22, windA: 4.1, drop: 0.24, trunkR: 0.025, crownTop: 0.044, pool: [1, 1, 0] },
  // 5: Dense low-skirted full spruce (bushy lush silhouette)
  { seed: 2633, tiers: 15, baseH: 0.22, span: 0.266, taper: 0.68, widthK: 1.07, liftBase: -0.30, archBase: 0.14,
    bendX: 0.006, bendZ: -0.005, bendFreq: 5.5, asym: 0.07, windA: 5.2, drop: 0.02, trunkR: 0.022, crownTop: 0.050, pool: [2, 0, 2] },
  // 6: Slender alpine pole spruce (narrow crisp spire, upturned tips)
  { seed: 8191, tiers: 14, baseH: 0.31, span: 0.212, taper: 0.88, widthK: 0.92, liftBase: -0.24, archBase: 0.12,
    bendX: 0.008, bendZ: 0.010, bendFreq: 6.1, asym: 0.10, windA: 3.4, drop: 0.08, trunkR: 0.021, crownTop: 0.034, pool: [3, 0, 3] },
  // 7: Broad-shouldered irregular crown (fuller upper-mid body, S-curve)
  { seed: 4481, tiers: 13, baseH: 0.25, span: 0.268, taper: 0.64, widthK: 1.04, liftBase: -0.36, archBase: 0.17,
    bendX: -0.015, bendZ: 0.016, bendFreq: 3.4, asym: 0.21, windA: 2.1, drop: 0.15, trunkR: 0.025, crownTop: 0.052, pool: [0, 2, 1] },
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
  const trunk = new T.CylinderGeometry(0.0014, spec.trunkR, 1, 9, 6, true);
  const p = trunk.attributes.position;
  const bendX = h => spec.bendX * h * (0.45 + 0.55 * Math.sin(spec.bendFreq * h + shapeIdx));
  const bendZ = h => spec.bendZ * h * (0.45 + 0.55 * Math.cos(spec.bendFreq * 0.85 * h + shapeIdx * 1.3));
  for (let i = 0; i < p.count; i++) {
    const h = p.getY(i) + 0.5, angle = Math.atan2(p.getX(i), p.getZ(i));
    const root = 1 + 0.30 * Math.pow(1 - h, 8) + 0.095 * Math.sin(angle * 5 + 1.5 * h + shapeIdx);
    p.setXYZ(i, p.getX(i) * root + bendX(h), h, p.getZ(i) * root + bendZ(h));
  }
  trunk.computeVertexNormals();

  const pos = [], norm = [], uv = [], colors = [], exposure = [], indices = [];
  const tiers = spec.tiers;
  const topH = 0.935;
  for (let tier = 0; tier < tiers; tier++) {
    const frac = tier / (tiers - 1);
    const h = spec.baseH + (topH - spec.baseH) * frac + 0.016 * (random() - 0.5);
    const branches = 7 - Math.floor(2.4 * frac) + (random() < 0.35 ? 1 : 0);
    const phase = 2.39996 * tier + 0.9 * random();
    const mature = 1 - T.MathUtils.smoothstep(h, 0.62, 0.88);
    const spread = 1 + 0.24 * mature;
    for (let b = 0; b < branches; b++) {
      // Natural branch dropout creates silhouette notches instead of a sterile cone.
      if (tier > 0 && tier < tiers - 2 && random() < spec.drop) continue;
      const angle = phase + 2 * Math.PI * (b + 0.45 * (random() - 0.5)) / branches;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const windFactor = 1 + spec.asym * Math.cos(angle - spec.windA);
      const baseY = h + 0.020 * (random() - 0.5);
      const env = Math.pow(Math.max(0.02, 1 - h), spec.taper);
      const len = spec.span * env * windFactor * (0.68 + 0.44 * random());
      const width = len * (0.30 + 0.18 * random()) * spec.widthK;
      const lift = spec.liftBase + 0.84 * h + 0.20 * (random() - 0.5);
      const twist = (random() - 0.5) * 0.46;
      const arch = spec.archBase + 0.18 * random();
      const underTilt = (random() < 0.5 ? 1 : -1) * (0.28 + 0.24 * random());
      const tile = h > 0.76 ? 3 : spec.pool[Math.floor(random() * spec.pool.length)];
      const flipU = random() < 0.5;
      // Subtle per-bough organic tint so adjacent limbs read as separate foliage clusters.
      const boughWarm = 0.93 + 0.14 * random();
      const boughCool = 0.94 + 0.12 * random();

      for (let layer = 0; layer < 2; layer++) {
        // Both layers use 3 arched segments tucked smoothly together so there is NEVER a straight
        // vertical plane slicing a black intersecting seam line across snow-covered boughs!
        const segments = 3, start = pos.length / 3;
        const yLayerOff = layer ? -0.015 * len : 0.0;
        const angleOff = layer ? (random() - 0.5) * 0.18 : 0.0;
        const ldx = Math.cos(angle + angleOff), ldz = Math.sin(angle + angleOff);
        for (let j = 0; j <= segments; j++) {
          const t = j / segments;
          const reach = layer ? 0.12 + 0.82 * t : t;
          const radial = reach * len * spread;
          const y = baseY + yLayerOff + len * (lift * reach - arch * (1 + 0.14 * mature) * Math.sin(Math.PI * reach));
          const tilt = twist + (layer ? underTilt : -0.10 + 0.22 * t);
          for (const side of [-1, 1]) {
            const tipTaper = 1.0 - 0.44 * Math.pow(t, 2.0);
            const w = width * spread * (layer ? 0.74 + 0.06 * mature : 0.96) * (0.82 + 0.18 * Math.sin(t * Math.PI)) * tipTaper * side;
            const px = bendX(h) + ldx * radial - ldz * w * Math.cos(tilt);
            const py = Math.min(0.995, y + w * Math.sin(tilt));
            const pz = bendZ(h) + ldz * radial + ldx * w * Math.cos(tilt);
            pos.push(px, py, pz);
            // Smooth hemispherical crown normal eliminates hard flat-plane shading jumps between cards!
            const nx = ldx * 0.65 - ldz * 0.22 * side;
            const ny = (layer ? 0.54 : 0.76) + 0.22 * reach;
            const nz = ldz * 0.65 + ldx * 0.22 * side;
            const nl = Math.hypot(nx, ny, nz) || 1;
            norm.push(nx / nl, ny / nl, nz / nl);
            const [au, av] = atlasUV(tile, (side + 1) * 0.5, t, flipU);
            uv.push(au, av);
            const ao = (layer ? 0.48 : 0.58) + 0.36 * reach + 0.06 * h;
            colors.push(ao * 0.98 * boughWarm, ao * (0.99 + 0.03 * reach), ao * 0.93 * boughCool);
            exposure.push((layer ? 0.64 : 0.88) * (0.48 + 0.52 * reach));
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
    const w1 = w0 * 0.24;
    const flipU = k % 2 === 1;
    for (const t of [0, 1]) {
      const h = h0 + (h1 - h0) * t;
      const wBase = w0 + (w1 - w0) * t;
      for (const side of [-1, 1]) {
        const w = wBase * side;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        pos.push(bendX(h) + w * ca, h, bendZ(h) + w * sa);
        const nx = ca * side * 0.45, ny = 0.85, nz = sa * side * 0.45;
        const nl = Math.hypot(nx, ny, nz) || 1;
        norm.push(nx / nl, ny / nl, nz / nl);
        const [au, av] = atlasUV(3, (side + 1) * 0.5, t, flipU);
        uv.push(au, av);
        colors.push(0.86, 0.92, 0.84);
        exposure.push(0.72 + 0.16 * t);
      }
    }
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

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
  const trunkMat = new THREE.MeshStandardMaterial({ map: bark, bumpMap: bark, bumpScale: 0.012, roughness: 0.93 });
  attachSpruceFade(trunkMat, fadeUniforms, true, 'hq-spruce-trunk');

  const cutout = { map, side: THREE.DoubleSide, alphaTest: 0.40 };
  const makeCrownMat = fadeOn => {
    const mat = new THREE.MeshStandardMaterial({
      ...cutout,
      bumpMap: map,
      bumpScale: 0.0022,
      vertexColors: true,
      roughness: 0.87,
    });
    attachSpruceFade(mat, fadeUniforms, fadeOn, fadeOn ? 'hq-spruce-crown' : 'hq-spruce-landmark-crown', (sh, rootExpr) => {
      sh.uniforms.uSpruceSnow = snow;
      sh.vertexShader = 'attribute float spruceExposure; varying float vSpruceExposure; varying float vSpruceSnowVar; varying vec3 vSpruceW;\n' + sh.vertexShader
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec4 spW = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            spW = instanceMatrix * spW;
          #endif
          vSpruceW = (modelMatrix * spW).xyz;`)
        .replace('#include <color_vertex>', `#include <color_vertex>
          vSpruceExposure = spruceExposure;
          vec2 idXZ = floor((${rootExpr} + uHqShift) * 2.0 + 0.5) * 0.5;
          float treeR1 = hqHash2(idXZ + vec2(3.1, 9.7));
          float treeR2 = hqHash2(idXZ + vec2(29.3, 13.1));
          vSpruceSnowVar = 0.84 + 0.32 * treeR2;
          #ifdef USE_INSTANCING_COLOR
            vec3 palette = clamp(instanceColor.rgb * 1.52 + vec3(0.028, 0.034, 0.022), 0.0, 1.35);
            vec3 tempShift = mix(vec3(0.93, 0.99, 1.05), vec3(1.09, 1.01, 0.89), treeR1);
            float valShift = 0.91 + 0.20 * treeR2;
            vColor.rgb = color.rgb * mix(vec3(1.0), palette, 0.78) * tempShift * valShift;
          #endif`);
      sh.fragmentShader = 'uniform float uSpruceSnow; varying float vSpruceExposure; varying float vSpruceSnowVar; varying vec3 vSpruceW;\n' + sh.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            // Organic pillowy snow breakup across needle clusters so rich dark boreal pine greens
            // always breathe underneath the snow instead of turning bough cards into flat white triangles!
            float needlePercep = sqrt(max(sampledDiffuseColor.g, 0.0));
            float wN1 = 0.5 + 0.5 * sin(vSpruceW.x * 2.7 + vSpruceW.z * 2.3) * cos(vSpruceW.y * 3.1 - vSpruceW.x * 1.9);
            float wN2 = 0.5 + 0.5 * sin(vSpruceW.x * 7.4 - vSpruceW.y * 5.6 + vSpruceW.z * 6.2);
            float pillowNoise = wN1 * 0.62 + wN2 * 0.38;
            // Inner woody/dark needles stay green; only upper tips & pillow clusters hold thick snow
            float tipMask = smoothstep(0.30, 0.72, needlePercep);
            float snowDrive = uSpruceSnow * vSpruceSnowVar * (vSpruceExposure * 0.64 + tipMask * 0.44 + pillowNoise * 0.34 - 0.14);
            float snowCover = smoothstep(0.42, 0.86, snowDrive);
            // Deepen exposed evergreen pine undersides for authentic winter pine contrast
            diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.84, 0.72), uSpruceSnow * (1.0 - snowCover) * 0.55);
            vec3 snowShadow = vec3(0.64, 0.74, 0.88);
            vec3 snowLight = vec3(0.92, 0.95, 0.99);
            vec3 snowTint = mix(snowShadow, snowLight, smoothstep(0.22, 0.84, vSpruceExposure * 0.60 + pillowNoise * 0.45));
            diffuseColor.rgb = mix(diffuseColor.rgb, snowTint, snowCover * 0.90);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor *= mix(1.0, 0.78, sampledDiffuseColor.g);`);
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
