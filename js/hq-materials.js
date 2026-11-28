import * as THREE from 'three';
import { roomEnvironment } from './core.js';
import { porchLookup } from './hq-porch.js';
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
        normal = normalize(mix(normal, weatheredN, exterior));
        float timberTone = clamp(0.98 + 2.0 * (grain - 0.13) + 1.7 * (broadGrain - 0.13), 0.66, 1.52);
        diffuseColor.rgb *= mix(1.0, timberTone, exterior * ${end ? '0.55' : '1.0'});
        float stain = ${roof ? '0.24 * coarsePore' : '(0.10 + 0.32 * (1.0 - smoothstep(0.12, 1.15, soilH))) * coarsePore'};
        diffuseColor.rgb *= 1.0 - exterior * stain * vec3(0.80, 0.70, 0.87);
        roughnessFactor = mix(roughnessFactor, 0.38 + 0.48 * groove, exterior * 0.64);
        roughnessFactor = mix(roughnessFactor, mix(${roof ? '0.20, 0.57' : end ? '0.16, 0.56' : '0.085, 0.49'}, groove), film);
        #include <lights_physical_fragment>
        // The source GLB has IOR 1 on these woods. Water has F0 about 0.0204.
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
        reflectedLight.indirectDiffuse *= 1.0 - exterior * crevice * (0.24 + 0.20 * coarsePore);
        float seam = ${role === 'log' ? 'smoothstep(0.48, 0.92, abs(inNy))' : '0.0'};
        float contact = (1.0 - smoothstep(0.0, 0.33, soilH)) * (1.0 - inK);
        reflectedLight.indirectDiffuse *= 1.0 - 0.12 * seam * (1.0 - inK) - 0.22 * contact;`);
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
        float mudMix = yard * ${cobbles ? '0.14' : '0.86'};
        vec3 mudColor = textureGrad(uMudColor, mudUV, mudDx, mudDy).rgb * (0.82 + 0.34 * macro);
        float cavity = mix(0.79, 1.0, smoothstep(0.25, 0.58, h));
        float wetRim = (1.0 - smoothstep(0.0, 0.055, shore)) * (1.0 - pud) * uWet;
        diffuseColor.rgb = mix(diffuseColor.rgb, mudColor * cavity * (1.0 - 0.46 * uWet), mudMix);
        diffuseColor.rgb *= 1.0 - 0.33 * wetRim * mudMix;
        float grit = textureGrad(uMudRough, mudUV, mudDx, mudDy).r;
        roughnessFactor = mix(roughnessFactor, mix(0.55 + 0.40 * grit, 0.27 + 0.25 * grit + 0.05 * (loam.x - 0.5) + 0.025 * (sand.x - 0.5), uWet), mudMix);
        vec3 rip3 =`)
      .replace('normal = normalize(normal + ripN', `
        float apron = yard * (1.0 - sn);
        vec3 texN = textureGrad(uMudNormal, mudUV, mudDx, mudDy).xyz * 2.0 - 1.0;
        vec2 slope = 0.55 * texN.xy + 0.30 * (loam.yz * fineTurn) + 0.15 * (sand.yz * turn);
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

export { installMaterials, loadHQTextures };

