// Procedural boreal spruce archetypes with a 2x2 needle-spray atlas and
// complementary screen-door cross-fade hooks shared with live forest trees.
// Local coordinates are in tree heights (y in [0, 1]).

import { seeded, ARCHETYPES, geometry } from './spruce-mesh.js';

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
