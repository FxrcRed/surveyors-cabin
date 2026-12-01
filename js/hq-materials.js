import * as THREE from 'three';
import { roomEnvironment } from './core.js';
import { porchLookup } from './hq-porch.js';
import { interiorLookup } from './hq-interior.js';
import { rainFx } from './weather.js';

// Only called after the desktop gate and HDR framebuffer check have passed.
async function loadHQTextures(renderer) {
  const loader = new THREE.TextureLoader();
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const sets = { mud: {}, wood: {}, roof: {} };
  const jobs = [];
  async function load(set, name) {
    const path = 'textures/hq/' + set + '/' + name + '.jpg';
    const texture = await loader.loadAsync(path).catch(() => { throw new Error('Failed to load ' + path); });
    sets[set][name] = texture;
    await texture.image.decode();
    texture.colorSpace = name === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = anisotropy;
  }
  for (const set of Object.keys(sets)) {
    for (const name of ['diff', 'nor_gl', 'rough', set === 'mud' ? 'disp' : 'ao']) jobs.push(load(set, name));
  }
  const results = await Promise.allSettled(jobs);
  try {
    const failed = results.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    for (const maps of Object.values(sets)) for (const tex of Object.values(maps)) renderer.initTexture(tex);
    return sets;
  } catch (error) {
    for (const maps of Object.values(sets)) for (const tex of Object.values(maps)) tex.dispose();
    throw error;
  }
}

function extend(material, key, patch) {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    patch(shader);
  };
  material.customProgramCacheKey = () => previousKey + ':' + key;
  material.needsUpdate = true;
}

// Both atlases use r169's CubeUV layout, but their face resolutions differ.
// Parameterize the two lookup functions; retain the stock entry point for Three.
function mixedEnvironment(shader) {
  const atlas = THREE.ShaderChunk.cube_uv_reflection_fragment
    .replace('float mipInt )', 'float mipInt, vec3 layoutK )')
    .replace('float roughness ) {\n\t\tfloat mip = clamp', 'float roughness, vec3 layoutK ) {\n\t\tfloat mip = clamp')
    .replaceAll('CUBEUV_MAX_MIP', 'layoutK.x')
    .replaceAll('CUBEUV_TEXEL_WIDTH', 'layoutK.y')
    .replaceAll('CUBEUV_TEXEL_HEIGHT', 'layoutK.z')
    .replaceAll('sampleDir, mipInt )', 'sampleDir, mipInt, layoutK )')
    .replaceAll('sampleDir, mipInt + 1.0 )', 'sampleDir, mipInt + 1.0, layoutK )');
  const { width, height } = roomEnvironment.image;
  shader.uniforms.uRoomAtlas = { value: roomEnvironment };
  shader.uniforms.uRoomLayout = { value: new THREE.Vector3(Math.log2(height / 4), 1 / width, 1 / height) };
  shader.fragmentShader = shader.fragmentShader.replace('#include <cube_uv_reflection_fragment>', atlas + `
#ifdef ENVMAP_TYPE_CUBE_UV
uniform sampler2D uRoomAtlas;
uniform vec3 uRoomLayout;
float hqRoomMix;
vec4 textureCubeUV(sampler2D atlasMap, vec3 dir, float rough) {
  if (hqRoomMix >= 0.999) return textureCubeUV(uRoomAtlas, dir, rough, uRoomLayout);
  vec4 skyLight = textureCubeUV(atlasMap, dir, rough, vec3(CUBEUV_MAX_MIP, CUBEUV_TEXEL_WIDTH, CUBEUV_TEXEL_HEIGHT));
  if (hqRoomMix <= 0.001) return skyLight;
  return mix(skyLight, textureCubeUV(uRoomAtlas, dir, rough, uRoomLayout), hqRoomMix);
}
#endif`);
}

function wetWood(material, role, cover, fit, groundY, rainNight, maps) {
  extend(material, 'wet-shell-' + role, (sh) => {
    mixedEnvironment(sh);
    sh.uniforms.uRainNight = rainNight;
    sh.uniforms.uShellWet = cover.uWet;
    sh.uniforms.uEave = { value: new THREE.Vector4(fit.ex, fit.eaveY, fit.zc, fit.zL * 0.5) };
    sh.uniforms.uSoilY = { value: groundY };
    const roof = role === 'roof', end = role === 'end';
    Object.assign(sh.uniforms, { uGrainColor: { value: maps.diff }, uGrainNormal: { value: maps.nor_gl },
      uGrainRough: { value: maps.rough }, uGrainAO: { value: maps.ao } });
    sh.fragmentShader = `uniform float uShellWet, uSoilY, uRainNight;
uniform vec4 uEave;
uniform sampler2D uGrainColor, uGrainNormal, uGrainRough, uGrainAO;
vec3 grainNormal(vec3 eye, vec3 n, vec2 uv, vec3 detail, float strength) {
  vec3 a = cross(dFdy(eye), n), b = cross(n, dFdx(eye));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec3 t = a * dx.x + b * dy.x, v = a * dx.y + b * dy.y;
  float scale = inversesqrt(max(max(dot(t,t), dot(v,v)), 1e-20));
  return normalize(n * max(detail.z, 0.15) + strength * scale * (t * detail.x + v * detail.y));
}
` + sh.fragmentShader
      .replace('#include <lights_physical_fragment>', `
        hqRoomMix = inK;
        float belowEave = max(0.0, uEave.y - vInP.y);
        float inset = min(uEave.x - abs(vInP.x), uEave.w - abs(vInP.z - uEave.z));
        float spray = smoothstep(0.05, 1.05, belowEave * 0.62 - inset + ${end ? '0.38' : '0.08'});
        float soilH = vInP.y - uSoilY;
        float exterior = 1.0 - inK;
        float exposure = ${roof ? 'smoothstep(0.08, 0.58, inNy)' : '0.28 + 0.62 * spray + 0.10 * (1.0 - smoothstep(0.0, 0.80, soilH))'};
        float film = uShellWet * exposure * exterior;
        float weathering = mix(0.42, 1.0, max(uShellWet, uRainNight));
        // Both scans run along V. The cabin unwrap runs along U on the logs,
        // along V on door boards and down the slope on shingles.
        vec2 grainUV = ${role === 'log' ? 'vec2(-vMapUv.y, vMapUv.x)' : 'vMapUv'} * ${roof ? '0.85' : '0.70'};
        // Coarser scan features survive the oblique viewing angle. Roof weathering
        // crosses the individual mesh UV islands and follows the slope on both faces.
        vec2 macroUV = ${roof ? 'vec2(vInP.z, abs(vInP.x) * 1.18) * vec2(0.41, 0.29)' : 'grainUV * vec2(0.38, 0.30)'} + vec2(0.37, 0.61);
        float grain = dot(texture2D(uGrainColor, grainUV).rgb, vec3(0.2126, 0.7152, 0.0722));
        float broadGrain = dot(texture2D(uGrainColor, macroUV).rgb, vec3(0.2126, 0.7152, 0.0722));
        float pores = texture2D(uGrainAO, grainUV).r;
        float grainR = texture2D(uGrainRough, grainUV).r;
        // Roof roughness clusters near white and the wood scan near mid-gray.
        float coarsePore = 1.0 - smoothstep(${roof ? '0.06, 0.22' : '0.055, 0.19'}, broadGrain);
        float crevice = 1.0 - smoothstep(${roof ? '0.90, 0.99' : '0.66, 0.87'}, pores);
        float groove = clamp(0.48 * smoothstep(${roof ? '0.958, 0.992' : '0.485, 0.542'}, grainR)
          + 0.28 * crevice + 0.32 * coarsePore, 0.0, 1.0);
        vec3 detail = texture2D(uGrainNormal, grainUV).xyz * 2.0 - 1.0;
        vec3 broadDetail = texture2D(uGrainNormal, macroUV).xyz * 2.0 - 1.0;
        vec3 broadN = grainNormal(-vViewPosition, normal, macroUV, broadDetail, ${roof ? '1.65' : end ? '0.52' : '0.90'});
        vec3 fineN = grainNormal(-vViewPosition, normal, grainUV, detail, ${roof ? '2.25' : end ? '0.72' : '1.45'});
        vec3 weatheredN = normalize(fineN + broadN - normal * min(dot(broadN, normal), dot(fineN, normal)));
        normal = normalize(mix(normal, weatheredN, exterior * mix(0.60, 1.0, weathering)));
        ${role === 'log' || end ? 'normal = normalize(mix(normal, fineN, 0.87 * inK)); roughnessFactor = mix(roughnessFactor, 0.30 + 0.24 * groove, inK); diffuseColor.rgb *= 1.0 + inK * clamp((grain - broadGrain) * 0.32, -0.09, 0.09);' : ''}
        float timberTone = clamp(0.98 + 2.0 * (grain - 0.13) + 1.7 * (broadGrain - 0.13), 0.66, 1.52);
        // On dry wood keep the source albedo in the scan's deepest grooves.
        timberTone = mix(max(1.0, timberTone), timberTone, weathering);
        diffuseColor.rgb *= mix(1.0, timberTone, exterior * ${end ? '0.55' : '1.0'});
        float stain = ${roof ? '0.24 * coarsePore' : '(0.10 + 0.32 * (1.0 - smoothstep(0.12, 1.15, soilH))) * coarsePore'};
        diffuseColor.rgb *= 1.0 - exterior * weathering * stain * vec3(0.80, 0.70, 0.87);
        roughnessFactor = mix(roughnessFactor, 0.38 + 0.48 * groove, exterior * 0.64);
        roughnessFactor = mix(roughnessFactor, mix(${roof ? '0.20, 0.57' : end ? '0.16, 0.56' : '0.085, 0.49'}, groove), film);
        #include <lights_physical_fragment>
        // The source GLB has IOR 1 on these woods. Water has F0 about 0.0204.
        ${role === 'log' || end ? 'material.specularColor = mix(material.specularColor, max(vec3(0.032), material.specularColor), inK);' : ''}
        material.specularColor = mix(material.specularColor, vec3(0.0204), film);
        material.specularF90 = mix(material.specularF90, 1.0, film);`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        radiance *= 1.0 + ${roof ? '1.6' : end ? '0.35' : '2.6 * smoothstep(-0.15, 0.55, inNy)'} * uRainNight * film;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        ${role === 'log' ? 'reflectedLight.indirectDiffuse += material.diffuseColor * envMapIntensity * uRainNight * (1.0 - inK) * (0.65 + 0.40 * smoothstep(-0.7, 0.6, inNy));' : ''}
        ${roof ? `// At a grazing view the ridge reflects a broad patch of cloud.
        // Weight the lobe by grain roughness and keep the underside in shadow.
        vec3 cloudDir = mat3(viewMatrix) * normalize(vec3(-0.66, 0.70, -0.27));
        float cloudFace = max(0.0, dot(normal, cloudDir));
        float cloudLobe = pow(max(0.0, dot(normal, normalize(cloudDir + geometryViewDir))), 5.0);
        float skyFilm = uRainNight * film * cloudFace;
        reflectedLight.indirectDiffuse += skyFilm * material.diffuseColor * vec3(0.19, 0.22, 0.25);
        reflectedLight.indirectSpecular += skyFilm * cloudLobe * (1.0 - groove) * vec3(0.018, 0.023, 0.030);` : ''}
        reflectedLight.indirectDiffuse *= 1.0 - exterior * weathering * crevice * (0.24 + 0.20 * coarsePore);
        float seam = ${role === 'log' ? 'smoothstep(0.48, 0.92, abs(inNy))' : '0.0'};
        float contact = (1.0 - smoothstep(0.0, 0.33, soilH)) * (1.0 - inK);
        reflectedLight.indirectDiffuse *= 1.0 - weathering * (0.12 * seam * exterior + 0.22 * contact);`);
  });
}

function moonRim(material, role, fit, cover, rainNight) {
  extend(material, 'wet-rim-' + role, sh => {
    sh.uniforms.uRimWet = cover.uWet;
    sh.uniforms.uRimNight = rainNight;
    sh.uniforms.uRimBounds = { value: new THREE.Vector3(fit.ex, fit.zc, fit.zL * 0.5) };
    const exposure = role === 'log' ? '2.2 * smoothstep(0.02, 0.50, inNy) * (1.35 - groove)'
      : role === 'roof' ? '0.40 * (1.0 - groove) * smoothstep(0.1, 0.65, inNy)' : role === 'end' ? '0.56 * (1.28 - groove)' : role === 'door' ? '1.2 * (1.32 - groove)'
      : role === 'flue' ? 'smoothstep(2.8, 3.45, vInP.y)'
      : '0.42 * (1.0 - smoothstep(0.08, 0.30, min(abs(abs(vInP.x) - uRimBounds.x), abs(abs(vInP.z - uRimBounds.y) - uRimBounds.z))))';
    sh.fragmentShader = 'uniform float uRimWet, uRimNight; uniform vec3 uRimBounds;\n' + sh.fragmentShader
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        vec3 moonDir = mat3(viewMatrix) * normalize(vec3(-0.78, 0.53, -0.36));
        vec3 halfway = normalize(moonDir + geometryViewDir);
        float rim = pow(max(dot(normal, halfway), 0.0), 30.0) * max(dot(normal, moonDir), 0.0);
        reflectedLight.directSpecular += vec3(0.090, 0.102, 0.124) * rim * (${exposure})
          * uRimWet * uRimNight * (1.0 - inK);`);
  });
}

function wetGround(material, mirror, rainNight, maps) {
  const cobbles = material.name.startsWith('path_mossy_cobblestone');
  extend(material, cobbles ? 'wet-cobbles' : 'wet-yard', (sh) => {
    Object.assign(sh.uniforms, mirror, { uRainNight: rainNight, uMudColor: { value: maps.diff },
      uMudNormal: { value: maps.nor_gl }, uMudRough: { value: maps.rough }, uMudHeight: { value: maps.disp } });
    sh.vertexShader = 'varying vec3 vYardWorld;\n' + sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvYardWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = `varying vec3 vYardWorld;
uniform sampler2D uMirror;
uniform sampler2D uMudColor, uMudNormal, uMudRough, uMudHeight;
uniform mat4 uMirrorProjection;
uniform float uMirrorReady, uYardY, uRainNight;
` + sh.fragmentShader
      .replace('vec3 rip3 =', `float yard = (1.0 - smoothstep(10.0, 17.0, length(vYardWorld.xz)))
          * (1.0 - smoothstep(0.04, 0.28, abs(vYardWorld.y - uYardY)));
        // The apron drains diagonally from the porch toward the foreground.
        vec2 sillDelta = vYardWorld.xz - vec2(0.8, 2.2);
        float along = clamp(sillDelta.y, 0.0, 6.3);
        vec2 runoff = sillDelta - vec2(-1.14, 1.0) * along;
        mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
        float macro = cn(turn * vCovP / 4.7);
        mat2 fineTurn = mat2(0.28,-0.96,0.96,0.28);
        vec3 loam = cnd(fineTurn * vCovP * 2.3 + 5.8);
        vec3 sand = cnd(turn * vCovP * 9.1 + 1.7);
        vec2 mudUV = vCovP / 2.4;
        float basin = 1.0 - smoothstep(0.45, 2.15, length(runoff) + 0.5 * (macro - 0.5));
        // The central 80% of the source height field spans about 0.34..0.59.
        float waterLevel = -0.16 + uWet * (0.33 + 0.50 * cLow + 0.21 * basin)
          + 0.06 * (macro - 0.5) + 0.045 * (loam.x - 0.5) + 0.016 * (sand.x - 0.5) - ${cobbles ? '0.13' : '0.0'};
        // Trace the exposed relief toward the water plane. At grazing angles
        // a pebble can hide the water behind it. Submerged texels stay put.
        vec2 mudDx = dFdx(mudUV), mudDy = dFdy(mudUV);
        vec3 toEye = cameraPosition - vYardWorld;
        float relief = 0.045 * yard * uWet * ${cobbles ? '0.2' : '1.0'};
        vec2 rayUV = toEye.xz / max(0.02, max(toEye.y, 0.12 * length(toEye))) * (relief / 2.4);
        if (relief > 0.001 && toEye.y > 0.02) {
          float top = max(0.78, waterLevel), prevGap = 1.0, prevZ = top;
          for (int i = 0; i <= 3; i++) {
            float z = mix(top, waterLevel, float(i) / 3.0);
            vec2 probeUV = mudUV + (z - waterLevel) * rayUV;
            float gap = z - textureGrad(uMudHeight, probeUV, mudDx, mudDy).r;
            if (gap <= 0.0) {
              float hit = mix(prevZ, z, prevGap / max(prevGap - gap, 0.0001));
              mudUV += (hit - waterLevel) * rayUV;
              break;
            }
            prevGap = gap;
            prevZ = z;
          }
        }
        float h = textureGrad(uMudHeight, mudUV, mudDx, mudDy).r;
        float shore = h - waterLevel;
        float aa = 0.045 + 0.022 * loam.x + min(fwidth(shore) * 0.65, 0.035);
        pud = mix(pud, (1.0 - smoothstep(-aa, aa, shore)) * smoothstep(0.03, 0.14, uWet), yard);
        // The door opens at x=0 on the south wall. Keep dry wear close to its sill.
        vec2 stepOffset = (vYardWorld.xz - vec2(0.,2.35)) * vec2(1.15,.80);
        float wear = 1.0 - smoothstep(.32,1.38,length(stepOffset) + .32*(loam.x-.5));
        float mudMix = yard * mix(${cobbles ? '.08' : '.30'} * wear, ${cobbles ? '.14' : '.86'}, uWet);
        // Rotate and rescale the same scan. Transform its slopes back to yard axes.
        vec2 altUV = turn * mudUV * .57 + vec2(.31,.73);
        vec2 altDx = turn * mudDx * .57, altDy = turn * mudDy * .57;
        float altMix = mix(.18,.62,smoothstep(.22,.78,macro));
        vec3 mudColor = mix(textureGrad(uMudColor, mudUV, mudDx, mudDy).rgb,
          textureGrad(uMudColor, altUV, altDx, altDy).rgb, altMix) * (0.82 + 0.34 * macro);
        float cavity = mix(0.79, 1.0, smoothstep(0.25, 0.58, h));
        float wetRim = (1.0 - smoothstep(0.0, 0.055, shore)) * (1.0 - pud) * uWet;
        diffuseColor.rgb = mix(diffuseColor.rgb, mudColor * cavity * (1.0 - 0.46 * uWet), mudMix);
        diffuseColor.rgb *= 1.0 - 0.33 * wetRim * mudMix;
        float grit = mix(textureGrad(uMudRough, mudUV, mudDx, mudDy).r,
          textureGrad(uMudRough, altUV, altDx, altDy).r, altMix);
        roughnessFactor = mix(roughnessFactor, mix(0.55 + 0.40 * grit, 0.27 + 0.25 * grit + 0.05 * (loam.x - 0.5) + 0.025 * (sand.x - 0.5), uWet), mudMix);
        vec3 rip3 =`)
      .replace('normal = normalize(normal + ripN', `
        float apron = yard * (1.0 - sn);
        vec2 texSlope = mix(textureGrad(uMudNormal, mudUV, mudDx, mudDy).xy * 2.0 - 1.0,
          (textureGrad(uMudNormal, altUV, altDx, altDy).xy * 2.0 - 1.0) * turn, altMix);
        vec2 slope = 0.55 * texSlope + 0.30 * (loam.yz * fineTurn) + 0.15 * (sand.yz * turn);
        vec3 rockN = normalize(mat3(viewMatrix) * vec3(0.055 * slope.x, 1.0, 0.055 * slope.y));
        normal = normalize(mix(normal, rockN, mudMix * (1.0 - sn) * (1.0 - pud)));
        vec2 wave = cnd(turn * vCovP * 1.85 + vec2(0.15, -0.09) * uCovT).yz * turn;
        vec3 waterN = normalize(mat3(viewMatrix) * vec3(0.018 * wave.x * uRain, 1.0, 0.018 * wave.y * uRain));
        normal = normalize(mix(normal, waterN, pud * apron));
        float glints = uWet * apron * (1.0 - pud) * (1.0 - grit);
        normal = normalize(normal + ripN`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        float waterFilm = uWet * apron * mix(0.60, 1.0, pud);
        material.specularColor = mix(material.specularColor, vec3(0.0204), waterFilm);
        material.specularColor += vec3(0.007) * glints * uRainNight;
        material.specularF90 = mix(material.specularF90, 1.0, waterFilm);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        vec3 moon = mat3(viewMatrix) * normalize(vec3(-0.78, 0.53, -0.36));
        float gleam = pow(max(0.0, dot(normal, normalize(moon + geometryViewDir))), 48.0);
        reflectedLight.directSpecular += vec3(0.018, 0.020, 0.023) * gleam * glints * uRainNight;`)
      .replace('radiance = mix(radiance, iblIrradiance * RECIPROCAL_PI * (1.0 + 1.5 * rip), pud * (1.0 - sn));', `
        radiance *= 1.0 + 1.5 * uRainNight * uWet * apron;
        vec4 mp = uMirrorProjection * vec4(vYardWorld, 1.0);
        if (uMirrorReady * apron * pud > 0.001 && mp.w > 0.001) {
          vec2 uv = mp.xy / mp.w * 0.5 + 0.5;
          float nearWater = min(1.0, 3.0 / mp.w);
          uv += rip3.yz * 0.009 * nearWater;
          float rain = clamp(uRain, 0.0, 1.0);
          vec2 chop = cnd((turn * vCovP) * 6.2 + vec2(-0.22, 0.13) * uCovT).yz * turn;
          uv += (0.72 * wave + 0.28 * chop) * vec2(0.0068, 0.0025) * rain * nearWater;
          vec2 edge = min(uv, 1.0 - uv);
          float valid = smoothstep(0.002, 0.017, min(edge.x, edge.y));
          // RE_IndirectSpecular applies the dielectric Fresnel to incoming radiance once.
          // Wet facets spread a bright source across the streak. Keep a central
          // sample so individual ripples and dark gaps between the logs still read.
          vec2 spread = vec2(0.009, 0.0025) * rain * nearWater;
          vec3 reflection = 0.40 * texture2D(uMirror, uv).rgb
                          + 0.15 * texture2D(uMirror, uv - spread).rgb
                          + 0.15 * texture2D(uMirror, uv + spread).rgb;
          spread *= vec2(0.47, -1.0);
          reflection += 0.15 * texture2D(uMirror, uv - spread).rgb
                      + 0.15 * texture2D(uMirror, uv + spread).rgb;
          // Lift the actual warm facade and lamp returns. Dark silhouettes retain their contrast.
          float amber = smoothstep(0.015, 0.26, reflection.r - reflection.b);
          reflection *= 1.0 + 0.78 * uRainNight * amber;
          radiance = mix(radiance, reflection, pud * apron * valid);
        }`);
  });
}

function porchReceiver(material, uniforms) {
  extend(material, 'porch-direct', sh => {
    Object.assign(sh.uniforms, uniforms);
    // indoorShade already expanded this chunk. Stock yard materials still have the include.
    const lighting = sh.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
    sh.fragmentShader = porchLookup + '\nuniform float uDoorSpill;\n' + lighting
      .replace('float rOut =', `vec3 porchDelta = rP - uPorchPos;
        float porchVis = uPorchPower > 0.001 ? porchVisibility(porchDelta, 0.035) : 1.0;
        float rOut =`)
      .replace('rL = lightW( pointLight.position );', `rL = lightW( pointLight.position );
        if (isEntryPorch) directLight.color *= porchVis;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        // Bounce from the lit opening onto the actual sill and soil. The sill also draws in the mirror.
        vec2 sill = rP.xz - vec2(0.0, 2.02);
        float depth = max(sill.y, 0.0);
        float aperture = (1.0 - smoothstep(0.31, 0.65 + 0.31*depth, abs(sill.x)))
          * smoothstep(-0.38,-0.16,sill.y) * exp(-1.45*depth)
          * (1.0 - smoothstep(0.20,0.42,rP.y)) * max(0.0,inverseTransformDirection(normal,viewMatrix).y);
        reflectedLight.indirectDiffuse += vec3(1.0,0.43,0.15)*uDoorSpill*aperture*(0.08125+1.3125*material.diffuseColor);`);
  });
}

function lightRain(uniforms) {
  const m = rainFx.material;
  m.uniforms.uPorchPos = uniforms.uPorchPos;
  m.uniforms.uPorchPower = uniforms.uPorchPower;
  m.uniforms.uOpacity.value = 0.28;
  m.vertexShader = 'uniform vec3 uPorchPos; uniform float uPorchPower;\n' + m.vertexShader
    .replace('vL = vec3(0.0);','')
    .replace('kill = kill || d0', `vec3 toLamp = p - uPorchPos;
      float d2 = dot(toLamp,toLamp), fade = max(0.0, 1.0 - d2*d2/150.0625);
      vL = vec3(1.0,0.49,0.20) * uPorchPower * fade*fade / max(0.36,d2);
      kill = kill || d0`)
    .replace('if (kill) gl_Position', `vA *= (0.72 + 0.28*aSeed.w) * mix(1.0,0.60,float(gl_VertexID % 2));
        if (kill) gl_Position`);
  m.needsUpdate = true;
}

function installMaterials({ model, outdoor, receivers, cover, fit, groundY, atlas, mirror, porch, people, textures }) {
  lightRain(porch);
  const shadowReceivers = new Set();
  const exterior = new Set();
  const bind = (mat) => {
    if (!mat?.isMeshStandardMaterial || exterior.has(mat)) return;
    mat.envMap = atlas;
    mat.needsUpdate = true;
    exterior.add(mat);
  };
  const uniqueReceivers = new Set(receivers);
  const indoorMaterials = new Set();
  model.traverse(o => { if (o.isMesh) [].concat(o.material).forEach(m => indoorMaterials.add(m)); });
  const outdoorCopies = new Map();
  function outdoorMaterial(m) {
    if (!m?.isMeshStandardMaterial) return m;
    let result = m;
    if (indoorMaterials.has(m) && !uniqueReceivers.has(m)) {
      result = outdoorCopies.get(m);
      if (!result) {
        result = m.clone();
        result.onBeforeCompile = m.onBeforeCompile;
        const key = m.customProgramCacheKey();
        result.customProgramCacheKey = () => key;
        outdoorCopies.set(m, result);
      }
    }
    bind(result);
    return result;
  }
  for (const mat of uniqueReceivers) { bind(mat); wetGround(mat, mirror, porch.uRainNight, textures.mud); shadowReceivers.add(mat); }
  // These roots are explicitly owned by the outdoor world, including terrain,
  // path overlays, vegetation, dock and the brook. Interior materials inherit RoomEnvironment.
  for (const root of outdoor) root?.traverse(o => {
    if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(outdoorMaterial) : outdoorMaterial(o.material);
  });
  // Decouple interior fixtures that share exterior GLB materials (e.g. loft_ladder
  // sharing roof_ridge_mat2, washstand sharing rusty_metal_sheet / mat_doghouse_dark)
  // before exterior shell, rain-rim, and porch-direct hooks mutate them in place.
  const decoupled = new Map();
  function decoupleMat(m, newName) {
    if (!m?.isMeshStandardMaterial) return m;
    const cacheKey = m.uuid + ':' + newName;
    let copy = decoupled.get(cacheKey);
    if (!copy) {
      copy = m.clone();
      copy.name = newName;
      copy.onBeforeCompile = m.onBeforeCompile;
      const progKey = m.customProgramCacheKey();
      copy.customProgramCacheKey = () => progKey;
      decoupled.set(cacheKey, copy);
    }
    return copy;
  }
  model.traverse(o => {
    if (!o.isMesh) return;
    const layer = o.parent?.name || '';
    const remap = (m) => {
      if (!m?.isMeshStandardMaterial) return m;
      if (layer === 'loft_ladder' && /^roof_(shingle_|ridge_)/.test(m.name)) return decoupleMat(m, 'loft_ladder_wood');
      if (/^entry_washstand/.test(layer) && m.name.startsWith('rusty_metal_sheet')) return decoupleMat(m, 'washstand_painted_metal');
      if (layer && !/^(doghouse_|roof|door_|entry_porch|base_floor|log_)/.test(layer) && m.name === 'mat_doghouse_dark') return decoupleMat(m, 'interior_dark_trim');
      if (layer && !/^(take_skillet|take_pot|wall_pot_rail|stove_kettle)/.test(layer) && m.name === 'wall_cast_iron') return decoupleMat(m, 'hardware_cast_iron');
      return m;
    };
    o.material = Array.isArray(o.material) ? o.material.map(remap) : remap(o.material);
  });
  const patched = new Set();
  model.traverse(o => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      const role = /^log_wall_/.test(m.name) ? 'log' : /^log_end_rings_/.test(m.name) ? 'end'
        : /^roof_(shingle_|ridge_)/.test(m.name) ? 'roof' : /^door_(board_|wood(?:_|$))/.test(m.name) ? 'door' : '';
      // The flue shares its iron with the stove. The rim shader masks indoor
      // surfaces and only lights metal above the exterior pipe collar.
      const rim = role || (/^roof_deck_/.test(m.name) ? 'eave'
        : m.name.startsWith('rusty_metal_sheet_diff_2k_darkgrey') ? 'flue' : '');
      const doorBoard = /^door_board_/.test(m.name);
      const frame = /^(doghouse_frame|base_floor_interior)/.test(o.parent?.name);
      if (frame || role || /^(roof|door_wood|doghouse_dark)$/.test(o.parent?.name)) shadowReceivers.add(m);
      if (patched.has(m) || m.customProgramCacheKey() !== 'indoor') continue;
      const shell = /^(roof|door_wood|entry_porch_lamp)$/.test(o.parent?.name);
      if (!role && !shell && !frame && !rim && !doorBoard) continue;
      bind(m);
      if (role) wetWood(m, role, cover, fit, groundY, porch.uRainNight, role === 'roof' ? textures.roof : textures.wood);
      else extend(m, 'shell-env', sh => {
        mixedEnvironment(sh);
        sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_fragment>',
          'hqRoomMix = inK;\n#include <lights_physical_fragment>');
      });
      if (rim) moonRim(m, rim, fit, cover, porch.uRainNight);
      if (doorBoard) extend(m, 'door-bounce', sh => {
        sh.uniforms.uDoorBounce = porch.uDoorSpill;
        sh.fragmentShader = 'uniform float uDoorBounce;\n' + sh.fragmentShader
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
            // Warm return from the illuminated jamb and sill reveals the planks
            // on the side of the swinging leaf that faces away from the bulb.
            reflectedLight.indirectDiffuse += vec3(0.27, 0.15, 0.075) * material.diffuseColor
              * uDoorBounce / (1.0 + 0.45 * dot(rP.xz - vec2(0.4, 2.0), rP.xz - vec2(0.4, 2.0)));`);
      });
      patched.add(m);
    }
  });
  for (const { root } of people.values()) root.traverse(o => {
    if (o.isSkinnedMesh) for (const m of [].concat(o.material)) if (m.isMeshStandardMaterial) shadowReceivers.add(m);
  });
  for (const m of shadowReceivers) if (m.isMeshStandardMaterial) porchReceiver(m, porch);
  return exterior;
}

function installInteriorMaterials(model, uniforms, wood) {
  const done = new Set();
  model.traverse(o => {
    if (!o.isMesh) return;
    for (const m of [].concat(o.material)) {
      if (done.has(m) || !m.isMeshStandardMaterial || !m.customProgramCacheKey().startsWith('indoor')) continue;
      done.add(m);
      const n = m.name;
      const brass = n === 'stove_reservoir_brass';
      const stoveIron = n.startsWith('rusty_metal_sheet');
      const iron = /^(wall_cast_iron|pan_iron_greyblack|stove_kettle_steel_grey3|rusty_metal_sheet)/.test(n);
      const hardware = /^(kitchen_galvanized|pendant_charcoal_matte|washstand_painted_metal|hardware_cast_iron)/.test(n);
      const sinkFinish = /^(living_cabinet_oak_partitiontone|kitchen_enamel_|dry_sink_zinc)/.test(n);
      const shade = n === 'pendant_enamel_white';
      const enamel = /^(kitchen_enamel_|pendant_enamel_white)/.test(n);
      const cloth = /^(loft_bedding_|loft_mattress_|bed_quilt)/.test(n);
      const mergedCloth = cloth && !!o.geometry.getAttribute('clothRole');
      if (cloth && m.isMeshPhysicalMaterial) {
        m.sheen = .68;
        m.sheenColor.setRGB(.63, .54, .43);
        m.sheenRoughness = .76;
      }
      const boards = /^platform_wood_planks/.test(n);
      const furnitureWood = /^(dining_stool_|loft_desk_oak|interior_cabinet_wood)/.test(n);
      const matteWood = n.startsWith('dining_stool_');
      const stumpEnd = n.startsWith('log_slab_end_');
      const stone = n === 'floor_interior_grey_stone_warm';
      const flame = /^stove_fire_(core|mid|outer)$/.test(n);
      // Let the bright inner tongue show through the low-density outer gas.
      if (flame && n !== 'stove_fire_core') {
        m.transparent = true;
        m.depthWrite = false;
      }
      const splitWood = /^firewood_(side|end)_/.test(n);
      const wallLog = n.startsWith('log_wall_');
      const firewood = n.startsWith('firewood_side_');
      const rough = n.startsWith('kitchen_galvanized') ? .40 : n.startsWith('pendant_charcoal') ? .65
        : n === 'hardware_cast_iron' ? .54 : n === 'washstand_painted_metal' ? .58 : n.startsWith('rusty_metal_sheet') ? .72
        : shade ? .18 : enamel ? .26 : .34;
      const role = iron || hardware || enamel ? 'finish'+rough : boards?'board':furnitureWood?(matteWood?'wood-matte':'wood-satin'):stumpEnd?'stump-end':mergedCloth?'merged-linen':cloth?'linen':stone?'stone':flame?n:'receiver';
      const glowEmitter = m.userData.glow && !m.userData.lampGlass;
      extend(m,'interior-'+role+(shade?'-shade':'')+(sinkFinish?'-sink':'')+(splitWood?'-split':'')+(wallLog?'-wall':'')+(brass?'-brass':'')+(stoveIron?'-soot':'')+(firewood?'-fuel':'')+(n==='ceiling_light_bulb'?'-bulb':/^stove_embers/.test(n)?'-embers':glowEmitter?'-emitter':''),sh=>{
        Object.assign(sh.uniforms,uniforms);
        let f = interiorLookup+'\n'+sh.fragmentShader;
        f=f.replace('rL = lightW( pointLight.position );',`rL = lightW( pointLight.position );
          if(distance(rL,uStoveSlot.xyz)<.025) {
            directLight.color*=fireboxAperture(rP)*interiorVisibility(rP,uStoveSlot);
            ${stoveIron?'directLight.color*=.28;':''}
            ${firewood?'if(rP.y>.42 && rP.z< -1.18) directLight.color*=.036;':''}
          } else if(uRoomSlot.w>=0. && distance(rL,uRoomSlot.xyz)<.025) {
            directLight.color*=interiorVisibility(rP,uRoomSlot);
          }
          if(rL.y>1.80 && max(abs(rL.x),abs(rL.z))<1.8)
            directLight.color*=mix(vec3(1.),vec3(1.16,.83,.55),inK);
          ${wallLog?'if(rL.y>1.8 && max(abs(rL.x),abs(rL.z))<1.8) directLight.color*=1.-.34*inK*uCamIn;':''}`);
        // Add directional entry light to the room's indirect sky bounce.
        // Both sun and diffuse sky cross the thickness of the south wall.
        // roomPass traces the next partition from just inside the jamb.
        f=f.replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
          float entryTransmission(vec3 p,vec3 toSky){
            if(uWallDoor.x<=0. || p.z>=1.8 || toSky.z<=.001) return 0.;
            vec3 jamb=p+toSky*((1.79-p.z)/toSky.z);
            vec3 outer=p+toSky*((2.02-p.z)/toSky.z);
            float aperture=uWallDoor.x*doorRect(jamb)*doorRect(outer);
            float connection=roomV(12+int(roomId(p)));
            return aperture*roomPass(jamb,p-jamb,2.,vec4(0.,0.,connection,0.),vec2(0.));
          }`);
        f='uniform vec3 uEntrySky;\n'+f;
        f=f.replace('uWood * inK','uWood * inK * .50')
          .replace('getDirectionalLightInfo( directionalLight, directLight );',
            `getDirectionalLightInfo( directionalLight, directLight );
            if(inK>0.) directLight.color*=mix(1.,entryTransmission(rP,inverseTransformDirection(directLight.direction,viewMatrix)),inK);`)
          .replace('mix(1.0, uIndoor, inK)', 'mix(1.0, max(.018, .48*uIndoor), inK)')
          .replace('int fk =', `if(inK>0. && uWallDoor.x>0. && rP.z<1.8){
            vec3 skyPoint=vec3(0.,1.75,2.65), ray=rP-skyPoint;
            float entry=entryTransmission(rP,-ray);
            vec3 toSky=normalize(mat3(viewMatrix)*(-ray));
            reflectedLight.indirectDiffuse+=uEntrySky*material.diffuseColor*inK*rU*entry
              *max(0.,dot(normal,toSky))/(1.+.6*dot(ray,ray));
          }
          int fk =`);
        // Lamp radiosity follows room transmission, including in daytime kitchens.
        const dayBounce = sinkFinish ? 'vec3(.114,.091,.065)' : 'vec3(.055,.044,.032)';
        f=f.replace('uFill * (inK * rU', `mix(uFill,
          mix(vec3(.105,.070,.042),${dayBounce},smoothstep(.02,.18,uIndoor)),uCamIn) * (inK * max(.18,rU)`);
        if (wallLog) f=f.replace('int fk =', `reflectedLight.indirectDiffuse+=
          inK*uCamIn*rU*vec3(.032,.029,.027)*material.diffuseColor
            /(1.+2.*dot(rP-uStoveSlot.xyz,rP-uStoveSlot.xyz));
          int fk =`);
        if (splitWood) {
          f='uniform float uStovePower;\n'+f;
          f=f.replace('int fk =', `vec3 fuelOffset=rP-vec3(1.32,.16,-1.23);
            reflectedLight.indirectDiffuse+=inK*uCamIn*rU*min(2.,uStovePower)*vec3(.19,.087,.035)
              *material.diffuseColor/(1.+6.*dot(fuelOffset,fuelOffset));
            int fk =`);
        }
        let detail='';
        if(boards) {
          sh.uniforms.uIndoorGrain={value:wood.nor_gl};
          f='uniform sampler2D uIndoorGrain;\n'+f;
          detail=`vec2 uvWood=abs(inNy)>.55?vInP.xz:vec2(vInP.x+vInP.z,vInP.y);
            vec2 pores=texture2D(uIndoorGrain,uvWood*vec2(.8,1.6)).xy-.5;
            vec3 grainN=mat3(viewMatrix)*(abs(inNy)>.55?vec3(pores.x,0.,pores.y):vec3(pores.x,pores.y,pores.x));
            normal=normalize(normal+inK*1.05*(grainN-normal*dot(normal,grainN)));
            roughnessFactor=mix(roughnessFactor,.34+.19*pores.y,inK);`;
        } else if(furnitureWood) {
          detail=`roughnessFactor=mix(roughnessFactor,${matteWood?'.72':'.58'},inK);`;
        } else if(stumpEnd) {
          detail=`roughnessFactor=mix(roughnessFactor,.72,inK);`;
        } else if(iron||hardware||enamel||stone) {
          f=`float patinaHash(vec3 cell) {
            vec3 h=fract(cell*vec3(.1031,.1030,.0973));
            h+=dot(h,h.yxz+33.33);
            return fract((h.x+h.y)*h.z);
          }
          float patinaNoise(vec3 p) {
            vec3 cell=floor(p), t=fract(p);
            t=t*t*(3.-2.*t);
            const vec2 e=vec2(0.,1.);
            float low=mix(mix(patinaHash(cell),patinaHash(cell+e.yxx),t.x),
                          mix(patinaHash(cell+e.xyx),patinaHash(cell+e.yyx),t.x),t.y);
            float high=mix(mix(patinaHash(cell+e.xxy),patinaHash(cell+e.yxy),t.x),
                           mix(patinaHash(cell+e.xyy),patinaHash(cell+e.yyy),t.x),t.y);
            float footprint=max(length(dFdx(p)),length(dFdy(p)));
            return (2.*mix(low,high,t.z)-1.)*(1.-smoothstep(.45,1.2,footprint));
          }
          `+f;
          detail=`vec3 patinaP=vInP*${stoveIron?'28.':'16.'};
            const mat3 rotatePatina=mat3(.80,.60,0., -.48,.64,.60, .36,-.48,.80);
            float mottling=.68*patinaNoise(patinaP)+.32*patinaNoise(rotatePatina*patinaP*2.37+7.1);
            roughnessFactor=mix(roughnessFactor,${stone?'.81':rough.toFixed(2)}+${stoveIron?'.11':'.085'}*mottling,inK);
            ${iron?`diffuseColor.rgb*=1.+${stoveIron?'.13':'.26'}*inK*mottling;`:''}`;
        } else if(cloth) {
          if (mergedCloth) {
            sh.vertexShader='attribute float clothRole; varying float vClothRole;\n'+sh.vertexShader
              .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClothRole=clothRole;');
            f='varying float vClothRole;\n'+f;
          }
          detail=`vec2 textile=vec2(vInP.x+.36*vInP.y,vInP.z+.62*vInP.y);
            vec2 thread=textile*vec2(1500.,1740.);
            vec2 weave=sin(thread)*(1.-smoothstep(vec2(1.),vec2(3.14),fwidth(thread)));
            vec3 warp=mat3(viewMatrix)*vec3(1.,0.,0.);
            warp-=normal*dot(warp,normal);
            warp*=inversesqrt(max(.001,dot(warp,warp)));
            normal=normalize(normal+inK*.15*(warp*weave.x+cross(normal,warp)*weave.y));
            float slub=sin(212.*textile.x+sin(38.*textile.y))*sin(173.*textile.y);
            diffuseColor.rgb*=1.+inK*(.05*(weave.x+weave.y)+.025*slub);
            diffuseColor.rgb*=mix(vec3(1.),vec3(1.10,.97,.84),inK);
            roughnessFactor=mix(roughnessFactor,${mergedCloth?'.87-.15*vClothRole':'.85'},inK);`;
        }
        f=f.replace('#include <lights_physical_fragment>',detail+'\n#include <lights_physical_fragment>'+
          (iron||enamel||boards||(furnitureWood&&!matteWood)?`\nmaterial.specularColor=mix(material.specularColor,max(material.specularColor,vec3(${iron?'.038':boards||enamel?'.042':'.030'})),inK);`:''));
        const fill='reflectedLight.indirectSpecular *= inF;';
        if(enamel||cloth) f=f.replace(fill,`float roomLit=uFillR[int(roomId(rP))/3][int(roomId(rP))%3];
          reflectedLight.indirectSpecular *= max(inF, inK*roomLit*.30);`+
          (cloth && !m.isMeshPhysicalMaterial?`float grazing=pow(1.-clamp(dot(normal,geometryViewDir),0.,1.),3.);
          reflectedLight.indirectSpecular+=inK*grazing*${mergedCloth?'(.14+.18*vClothRole)':'.20'}*sqrt(max(material.diffuseColor,vec3(0.)))*
            (reflectedLight.directDiffuse+reflectedLight.indirectDiffuse);`:''));
        if (iron) {
          // Rough iron reflects the small patch of floor lit through the stove
          // opening. Confine this secondary return to metal close to that patch.
          f='uniform float uStovePower;\n'+f;
          f=f.replace('int fk =', `{ vec3 bounceDelta=vec3(1.39,.18,-.91)-rP;
            float bouncePower=${stoveIron?'.45*':''}inK*min(uStovePower,3.)/(1.+7.*dot(bounceDelta,bounceDelta));
            vec3 bounceDir=normalize(mat3(viewMatrix)*bounceDelta+vec3(1e-5));
            float wrap=max(0.,dot(normal,bounceDir));
            float rim=pow(1.-max(0.,dot(normal,geometryViewDir)),2.);
            reflectedLight.indirectDiffuse+=vec3(.085,.043,.019)*bouncePower*wrap*material.diffuseColor;
            float floorReflection=pow(max(0.,dot(reflect(-geometryViewDir,normal),bounceDir)),4.);
            reflectedLight.indirectSpecular+=vec3(.25,.105,.038)*bouncePower*wrap*rim*(1.+floorReflection);
            // The lit boards extend towards the viewer. Their broad reflection
            // also reaches the tank face turned away from the near edge.
            vec3 farFloor=normalize(mat3(viewMatrix)*(vec3(.82,.18,-.38)-rP));
            float lobe=pow(max(0.,dot(normal,normalize(farFloor+geometryViewDir))),4.);
            vec3 patina=clamp(9.*diffuseColor.rgb,vec3(.09),vec3(1.));
            vec2 castingUV=(abs(inNy)>.6?rP.xz:vec2(rP.x+rP.z,rP.y))*730.;
            vec3 hash=fract(floor(castingUV).xyx*vec3(.1031,.1030,.0973));
            hash+=dot(hash,hash.yzx+33.33);
            float grit=fract((hash.x+hash.y)*hash.z)-.5;
            patina*=1.+grit*(1.-smoothstep(.7,1.8,length(fwidth(castingUV))));
            reflectedLight.indirectSpecular+=vec3(.107,.076,.055)*bouncePower*(.22+lobe+.52*rim)*(.78+.10*mottling)*patina; }
            int fk =`);
        }
        if (brass) {
          f='uniform float uStovePower;\n'+f;
          f=f.replace('int fk =', `{ vec3 d=vec3(1.14,.27,-.86)-rP;
            float incident=inK*min(2.,uStovePower)*(1.-smoothstep(.55,1.05,length(d)));
            vec3 incoming=normalize(mat3(viewMatrix)*d);
            float facing=max(0.,dot(normal,incoming));
            float glint=pow(max(0.,dot(normal,normalize(incoming+geometryViewDir))),12.);
            reflectedLight.indirectSpecular+=vec3(.32,.175,.063)*incident*(.12*facing+.88*glint); }
            int fk =`);
        }
        if(flame) {
          f=f.replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
          float h=clamp((vInP.y-.50)/.29,0.,1.);
          float curl=sin(38.*vInP.x+24.*vInP.z+9.*h);
          totalEmissiveRadiance*=mix(vec3(1.35,1.20,.93),vec3(.93,.49,.24),h)*(.92+.15*curl);
          float body=abs(dot(normal,normalize(vViewPosition)));
          diffuseColor.a*=mix(.40,1.,smoothstep(0.,.65,body))*(1.-.38*h*h);
          diffuseColor.rgb*=.84+.13*curl;
          float hot=smoothstep(.05,.82,body)*(1.-smoothstep(.38,1.,h));
          totalEmissiveRadiance+=mix(vec3(.85,.13,.013),vec3(3.3,1.48,.41),hot)
            *${n==='stove_fire_outer'?'.65':n==='stove_fire_mid'?'1.0':'1.2'}*uCamIn*clamp(totalEmissiveRadiance.r*3.,0.,1.);
          diffuseColor.a*=.22+.73*hot;`)
          .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
            // Emitting gas does not have a bright, diffusely lit face.
            reflectedLight.directDiffuse*=0.035;
            reflectedLight.directSpecular*=0.02;`);
        }
        if (n === 'stove_fire_core') f=f.replace('#include <opaque_fragment>',
          'outgoingLight+=9.*totalEmissiveRadiance;\n#include <opaque_fragment>');
        if (n === 'stove_embers_glow') {
          f=f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
            reflectedLight.directDiffuse*=.065;
            reflectedLight.directSpecular*=.025;`);
          f='uniform float uStovePower;\n'+f;
          f=f.replace('#include <opaque_fragment>',
            'outgoingLight+=vec3(2.7,1.3,.68)*diffuseColor.rgb*min(2.,uStovePower)*(.68+.32*sin(106.*rP.x)*sin(94.*rP.z));\n#include <opaque_fragment>');
        }
        const emitter = flame || glowEmitter || /^stove_embers/.test(n);
        const emitterGain = n === 'ceiling_light_bulb' ? '0.85' : '3.5';
        if (emitter) f=f.replace('#include <opaque_fragment>',
          `outgoingLight+=${emitterGain}*totalEmissiveRadiance*inK;\n#include <opaque_fragment>`);
        else f=f.replace('#include <opaque_fragment>', `float litGrade=inK*uCamIn*clamp(uFillR[fk / 3][fk - fk / 3 * 3],0.,1.);
          outgoingLight*=mix(vec3(1.),vec3(.83,.76,.54),litGrade);
          float peak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
          outgoingLight*=mix(1.,min(1.,${cloth||n.startsWith('kitchen_enamel_')?'1.38':'2.75'}/max(peak,.001)),inK*uCamIn);
          #include <opaque_fragment>`);
        if (shade) f=f.replace('#include <opaque_fragment>', `float enamelPeak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
          outgoingLight*=mix(vec3(1.),vec3(1.,.84,.61)/(1.+enamelPeak/1.04),inK*uCamIn);
          #include <opaque_fragment>`);
        sh.fragmentShader=f;
      });
    }
  });
}
export { installMaterials, loadHQTextures, installInteriorMaterials };

