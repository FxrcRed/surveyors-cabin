// Local coordinates are in tree heights. Bough UVs run from the stem (v=0)
// to the growing tip (v=1) on both the hanging spray and its crossing card.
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

function needleTexture(T) {
  const image = canvas(512, 512), ctx = image.getContext('2d', { willReadFrequently: true });
  const random = seeded(90541);
  const foliage = ['#50624a', '#607452', '#70825c', '#788864', '#8b9770', '#9aa37c'];
  const axis = t => 250 + 10 * Math.sin(t * 5) + t * 9;

  function shoot(x, y, dx, dy, scale) {
    const length = Math.hypot(dx, dy), ux = dx / length, uy = dy / length;
    line(ctx, x, y, x + dx, y + dy, 2.1 * scale, '#766649');
    // Stagger needles on either side of the shoot. Bright terminal needles
    // and dark inner needles remain attached to visible woody branchlets.
    const count = Math.ceil(length / (2.5 * scale));
    for (let i = 0; i < count; i++) {
      for (const side of [-1, 1]) {
        const t = (i + random()) / count;
        const n = (5 + 6 * random()) * scale * (1.1 - 0.35 * t);
        const ahead = n * (0.40 + 0.53 * random());
        const px = x + t * dx, py = y + t * dy;
        const shade = Math.min(5, Math.floor(t * 1.9 + random() * 4.2));
        line(ctx, px, py, px + ux * ahead - side * uy * n, py + uy * ahead + side * ux * n,
          (1.25 + random() * 0.85) * scale, foliage[shade]);
      }
    }
  }

  for (let i = 0; i < 24; i++) {
    const t = i / 24;
    line(ctx, axis(t), 510 - t * 495, axis(t + 1 / 24), 510 - (t + 1 / 24) * 495,
      8.3 * (1 - t) + 1.2, '#6c5844');
  }
  for (const side of [-1, 1]) {
    for (let j = 0; j < 21; j++) {
      const t = (j + 0.26 + 0.62 * random()) / 22;
      const x = axis(t), y = 502 - t * 478;
      const width = 202 * Math.pow(1 - t, 0.61) * (0.62 + 0.36 * random());
      const dx = side * width, dy = -width * (0.30 + random() * 0.48);
      shoot(x, y, dx, dy, 1.05);
      const twigs = 3 + Math.floor(width / 21);
      for (let k = 1; k <= twigs; k++) {
        const f = (k - 0.4 * random()) / (twigs + 0.6);
        const len = (11 + 32 * (1 - f)) * (0.65 + 0.7 * random());
        const angle = Math.atan2(dy, dx) + side * (k % 2 ? -0.95 : 0.65);
        shoot(x + dx * f, y + dy * f, len * Math.cos(angle), len * Math.sin(angle), 0.92);
      }
    }
  }
  shoot(axis(.91), 56, 7, -46, 0.8);
  const texture = new T.CanvasTexture(image);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.generateMipmaps = false;
  texture.mipmaps = [image];

  // Keep the same silhouette coverage at the alpha cutoff after downsampling.
  // Derive each level from the unmodified image so compensation never compounds.
  const cutoff = Math.ceil(255 * 0.42);
  const base = ctx.getImageData(0, 0, 512, 512).data;
  let hits = 0;
  for (let i = 3; i < base.length; i += 4) if (base[i] >= cutoff) hits++;
  const coverage = hits / (512 * 512);
  for (let size = 256; size >= 1; size /= 2) {
    const mip = canvas(size, size), m = mip.getContext('2d', { willReadFrequently: true });
    m.imageSmoothingQuality = 'high';
    m.drawImage(image, 0, 0, size, size);
    const pixels = m.getImageData(0, 0, size, size), data = pixels.data;
    const hist = new Uint32Array(256);
    for (let i = 3; i < data.length; i += 4) hist[data[i]]++;
    let threshold = 255, n = hist[255];
    while (threshold > 1 && n < coverage * size * size) n += hist[--threshold];
    for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, data[i] * (cutoff + 1) / threshold);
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

function geometry(T, seed, shape) {
  const random = seeded(seed);
  const trunk = new T.CylinderGeometry(0.0012, 0.024, 1, 9, 6, true);
  const p = trunk.attributes.position;
  const bend = h => 0.010 * h * Math.sin(5 * h + shape);
  for (let i = 0; i < p.count; i++) {
    const h = p.getY(i) + 0.5, angle = Math.atan2(p.getX(i), p.getZ(i));
    const root = 1 + 0.28 * Math.pow(1 - h, 8) + 0.095 * Math.sin(angle * 5 + 1.5 * h);
    p.setXYZ(i, p.getX(i) * root + bend(h), h, p.getZ(i) * root);
  }
  trunk.computeVertexNormals();
  const pos = [], uv = [], colors = [], exposure = [], indices = [];
  const tiers = 13 + shape;
  for (let tier = 0; tier < tiers; tier++) {
    const h = 0.245 + 0.705 * tier / (tiers - 1) + 0.014 * (random() - 0.5);
    const branches = 7 - Math.floor(2.3 * tier / tiers) + (random() < 0.25 ? 1 : 0);
    const phase = 2.4 * tier + 0.65 * random();
    // Give the older lower and middle sprays more span, then taper into the leader.
    const mature = 1 - T.MathUtils.smoothstep(h, 0.66, 0.87);
    const spread = 1 + 0.31 * mature;
    for (let b = 0; b < branches; b++) {
      const angle = phase + 2 * Math.PI * (b + 0.40 * random()) / branches;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const baseY = h + 0.020 * (random() - 0.5);
      const len = (0.238 + 0.016 * shape) * Math.pow(1 - h, 0.81) * (0.69 + 0.39 * random());
      const width = len * (0.31 + 0.19 * random());
      const lift = -0.42 + 0.86 * h + 0.18 * (random() - 0.5);
      const twist = (random() - 0.5) * 0.6;
      const arch = 0.15 + 0.21 * random();
      const droop = 0.65 + 0.40 * random();
      for (let layer = 0; layer < 2; layer++) {
        // The main spray bends along three segments. A shorter, hanging
        // crossing spray gives volume when the main card is seen edge-on.
        const segments = layer ? 1 : 3, start = pos.length / 3;
        for (let j = 0; j <= segments; j++) {
          const t = j / segments;
          const reach = layer ? 0.16 + 0.78 * t : t;
          const radial = reach * len * spread;
          const y = baseY + len * (lift * reach - arch * (1 + 0.12 * mature) * Math.sin(Math.PI * reach));
          const tilt = twist + (layer ? droop : -0.15 + 0.28 * t);
          for (const side of [-1, 1]) {
            const w = width * spread * (layer ? 0.75 + 0.07 * mature : 1) * (0.82 + 0.18 * t) * side;
            pos.push(bend(h) + dx * radial - dz * w * Math.cos(tilt), y + w * Math.sin(tilt),
              dz * radial + dx * w * Math.cos(tilt));
            uv.push((side + 1) * 0.5, t);
            const ao = 0.48 + 0.45 * reach + 0.07 * h;
            colors.push(ao * 0.97, ao, ao * 0.95);
            exposure.push((layer ? 0.37 : 0.83) * (0.45 + 0.55 * reach));
          }
          if (j) {
            const a = start + 2 * (j - 1);
            indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
          }
        }
      }
    }
  }
  // Two upright shoots break the outline around the terminal leader.
  for (let k = 0; k < 2; k++) {
    const a = pos.length / 3, angle = shape + k * 1.72;
    for (const t of [0, 1]) {
      for (const side of [-1, 1]) {
        const h = 0.937 + 0.063 * t, w = (0.015 - 0.009 * t) * side;
        pos.push(bend(h) + w * Math.cos(angle), h, w * Math.sin(angle));
        uv.push((side + 1) * 0.5, t);
        colors.push(0.90,0.95,0.88);
        exposure.push(0.64);
      }
    }
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const crown = new T.BufferGeometry();
  crown.setIndex(indices);
  for (const [name, data, stride] of [['position', pos, 3], ['uv', uv, 2], ['color', colors, 3], ['spruceExposure', exposure, 1]]) {
    crown.setAttribute(name, new T.Float32BufferAttribute(data, stride));
  }
  crown.computeVertexNormals();
  crown.computeBoundingBox();
  crown.computeBoundingSphere();
  trunk.computeBoundingBox();
  trunk.computeBoundingSphere();
  return { trunk, crown };
}

export function makeSpruceAssets(THREE, snow) {
  const bark = barkTexture(THREE), map = needleTexture(THREE);
  const trunkMat = new THREE.MeshStandardMaterial({ map: bark, bumpMap: bark, bumpScale: 0.012, roughness: 0.93 });
  const cutout = { map, side: THREE.DoubleSide, alphaTest: 0.42 };
  const crownMat = new THREE.MeshStandardMaterial({ ...cutout, bumpMap: map, bumpScale: 0.002,
    vertexColors: true, roughness: 0.87 });
  crownMat.onBeforeCompile = sh => {
    sh.uniforms.uSpruceSnow = snow;
    sh.vertexShader = 'attribute float spruceExposure; varying float vSpruceExposure;\n' + sh.vertexShader
      .replace('#include <color_vertex>', `#include <color_vertex>
        vSpruceExposure = spruceExposure;
        #ifdef USE_INSTANCING_COLOR
          // The source palette encodes the full untextured crown color.
          vColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, 0.68);
        #endif`);
    sh.fragmentShader = 'uniform float uSpruceSnow; varying float vSpruceExposure;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float snowCover = smoothstep(0.18, 0.80, uSpruceSnow * (vSpruceExposure + sampledDiffuseColor.g));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74,0.79,0.83), snowCover * 0.92);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor *= mix(1.0, 0.78, sampledDiffuseColor.g);`);
  };
  const depthMaterial = new THREE.MeshDepthMaterial({ ...cutout, depthPacking: THREE.RGBADepthPacking });
  return [9057, 1019, 3271].map((seed, shape) => {
    const g = geometry(THREE, seed, shape);
    return { trunk: { geometry: g.trunk, material: trunkMat }, crown: { geometry: g.crown, material: crownMat, depthMaterial } };
  });
}
