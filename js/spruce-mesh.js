export function seeded(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Eight boreal spruce habits with natural feathered bough proportions and lighter GPU triangle budgets.
export const ARCHETYPES = [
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
function atlasUV(tile, u, v, flipU, inset = 0.016) {
  const col = tile & 1, row = (tile >> 1) & 1;
  const su = flipU ? 1 - u : u;
  // Canvas row 0 is top (GL v in 0.5..1.0); row 1 is bottom (GL v in 0.0..0.5).
  const u0 = col * 0.5 + inset, v0 = (1 - row) * 0.5 + inset;
  return [u0 + su * (0.5 - 2 * inset), v0 + v * (0.5 - 2 * inset)];
}

export function geometry(T, spec, shapeIdx) {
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
        // Retain a central rib in lower whorls. The two wing angles vary
        // down each spray so an edge-on view still sees drooping needles.
        const rib = spec.drape && h < .42 && layer === 0;
        const cols = rib ? 3 : 2;
        for (let j = 0; j <= segments; j++) {
          const t = j / segments;
          const reach = (layer ? 0.06 + 0.90 * t : 0.02 + 0.98 * t) * lenScale;
          const radial = reach * len * spread;
          // Authentic Norway spruce swoop: gentle mid-span droop with a soft upturned needle-tip flare.
          const swoop = -arch * (1 + 0.12 * mature) * Math.sin(Math.PI * Math.min(1, t * 0.92)) + 0.042 * t * t;
          const y = baseY + yLayerOff + len * (lift * reach + swoop);
          const tilt = twist + (layer ? underTilt : -0.08 + 0.16 * t);
          for (const side of (rib ? [-1, 0, 1] : [-1, 1])) {
            const tipTaper = 1.0 - 0.18 * Math.pow(t, 2.0);
            const w = width * spread * (layer ? 0.86 : 1.0) * (0.90 + 0.10 * Math.sin(t * Math.PI)) * tipTaper * side;
            const px = bendX(h) + ldx * radial - ldz * w * Math.cos(tilt);
            const hang = rib ? (.22+.15*Math.sin(4.4*t+angle+shapeIdx)+.14*t)*Math.abs(w) : 0;
            const py = Math.min(0.995, y + w * Math.sin(tilt) - hang);
            const pz = bendZ(h) + ldz * radial + ldx * w * Math.cos(tilt);
            pos.push(px, py, pz);
            // Soft hemispherical canopy normal reads naturally from both high aerial and ground eye-level.
            const nx = ldx * 0.72 - ldz * 0.18 * side;
            const ny = (layer ? 0.46 : 0.64) + 0.24 * reach;
            const nz = ldz * 0.72 + ldx * 0.18 * side;
            const nl = Math.hypot(nx, ny, nz) || 1;
            norm.push(nx / nl, ny / nl, nz / nl);
            const [au, av] = atlasUV(tile, (side + 1) * 0.5, t, flipU, spec.inset);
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
          if (j) for(let s=0;s<cols-1;s++) {
            const a = start + cols * (j - 1) + s;
            indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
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
        const [au, av] = atlasUV(3, (side + 1) * 0.5, t, flipU, spec.inset);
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

