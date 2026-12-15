import * as THREE from 'three';
import { roomEnvironment } from './core.js';
import { porchLookup } from './hq-porch.js';
import { interiorLookup } from './hq-interior.js';
import { rainFx } from './weather.js';

// Pack mud.rough (R) and mud.disp (G) into one linear DataTexture so wetGround saves a sampler
// and stays strictly within the <= 12 fragment sampler budget alongside the handheld lantern shadow map.
function packRoughDisp(roughTex, dispTex, anisotropy) {
  const w = roughTex.image.width, h = roughTex.image.height;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(roughTex.image, 0, 0, w, h);
  const rData = g.getImageData(0, 0, w, h).data;
  g.drawImage(dispTex.image, 0, 0, w, h);
  const dData = g.getImageData(0, 0, w, h).data;
  const out = g.createImageData(w, h);
  const dst = out.data;
  for (let i = 0; i < dst.length; i += 4) {
    dst[i] = rData[i];
    dst[i + 1] = dData[i];
    dst[i + 2] = 0;
    dst[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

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
    sets.mud.roughDisp = packRoughDisp(sets.mud.rough, sets.mud.disp, anisotropy);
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
  vec4 envCol;
  if (hqRoomMix >= 0.999) {
    envCol = textureCubeUV(uRoomAtlas, dir, rough, uRoomLayout);
  } else {
    vec4 skyLight = textureCubeUV(atlasMap, dir, rough, vec3(CUBEUV_MAX_MIP, CUBEUV_TEXEL_WIDTH, CUBEUV_TEXEL_HEIGHT));
    envCol = hqRoomMix <= 0.001 ? skyLight : mix(skyLight, textureCubeUV(uRoomAtlas, dir, rough, uRoomLayout), hqRoomMix);
  }
  return envCol;
}
#endif`);
}

function wetWood(material, role, cover, fit, groundY, rainNight, maps, mist = { value: 0 }, twilight = { value: 0 }) {
  extend(material, 'wet-shell-' + role, (sh) => {
    mixedEnvironment(sh);
    sh.uniforms.uRainNight = rainNight;
    sh.uniforms.uShellWet = cover.uWet;
    sh.uniforms.uEave = { value: new THREE.Vector4(fit.ex, fit.eaveY, fit.zc, fit.zL * 0.5) };
    sh.uniforms.uSoilY = { value: groundY };
    const roof = role === 'roof', end = role === 'end', log = role === 'log';
    const board = role === 'door' && material.name.startsWith('door_board_');
    if (board) {
      sh.vertexShader = 'varying vec2 vDoorST;\n' + sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvDoorST=position.zy-vec2(1.90,.175);');
      sh.fragmentShader = 'varying vec2 vDoorST;\n' + sh.fragmentShader;
    }
    if (roof) { sh.uniforms.uMist = mist; sh.uniforms.uRoofSnow = cover.uSnow; }
    if (log || end) { sh.uniforms.uTwilight = twilight; sh.uniforms.uLogSnow = cover.uSnow; }
    Object.assign(sh.uniforms, { uGrainColor: { value: maps.diff }, uGrainNormal: { value: maps.nor_gl },
      uGrainRough: { value: maps.rough }, uGrainAO: { value: maps.ao } });
    sh.fragmentShader = `uniform float uShellWet, uSoilY, uRainNight;
${roof ? 'uniform float uMist, uRoofSnow;' : ''}
${log || end ? 'uniform float uTwilight, uLogSnow;' : ''}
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
        float coarsePore = 1.0 - smoothstep(${roof ? '0.035, 0.115' : '0.055, 0.19'}, broadGrain);
        float crevice = 1.0 - smoothstep(${roof ? '0.90, 0.99' : '0.66, 0.87'}, pores);
        float groove = clamp(0.48 * smoothstep(${roof ? '0.958, 0.992' : '0.485, 0.542'}, grainR)
          + 0.28 * crevice + 0.32 * coarsePore, 0.0, 1.0);
        vec3 detail = texture2D(uGrainNormal, grainUV).xyz * 2.0 - 1.0;
        vec3 broadDetail = texture2D(uGrainNormal, macroUV).xyz * 2.0 - 1.0;
        vec3 broadN = grainNormal(-vViewPosition, normal, macroUV, broadDetail, ${roof ? '1.15' : end ? '0.52' : '0.90'});
        vec3 fineN = grainNormal(-vViewPosition, normal, grainUV, detail, ${roof ? '1.55' : end ? '0.72' : '1.45'});
        vec3 weatheredN = normalize(fineN + broadN - normal * min(dot(broadN, normal), dot(fineN, normal)));
        ${roof ? `// Every shingle has a different UV origin. Use it to vary the wet sheen within each course.
        float shake = .5+.31*sin(9.7*vMapUv.y+3.1*vMapUv.x)+.19*cos(13.2*vMapUv.x-4.6*vMapUv.y);
        vec3 tilt = mat3(viewMatrix)*vec3(shake-.5,0.,grainR-.95+.27*sin(8.3*vMapUv.y));
        weatheredN = normalize(weatheredN + .25*film*tilt);` : ''}
        ${log ? `// Split the continuous cylindrical highlight into patches of bark and water tracks.
        float run = sin(35.*(vInP.x+vInP.z)+5.*vInP.y+3.*broadGrain);
        float peel = smoothstep(.25,.82,.42*coarsePore+.34*crevice+.24*groove+.19*run);
        film *= 1.-.79*peel;
        vec3 bark = mat3(viewMatrix)*vec3(.23*run,2.3*(broadGrain-.13),.23*run);
        weatheredN = normalize(weatheredN+.36*peel*(bark-normal*dot(normal,bark)));` : ''}
        normal = normalize(mix(normal, weatheredN, exterior * mix(0.60, 1.0, weathering)));
        ${role === 'log' || end ? 'normal = normalize(mix(normal, fineN, 0.97 * inK)); roughnessFactor = mix(roughnessFactor, 0.405 + 0.28 * groove, inK); diffuseColor.rgb *= 1.0 + inK * clamp((grain - broadGrain) * 0.60 - crevice * .085, -.19, .13);' : ''}
        float timberTone = clamp(0.98 + 2.0 * (grain - 0.13) + 1.7 * (broadGrain - 0.13), 0.66, 1.52);
        // On dry wood keep the source albedo in the scan's deepest grooves.
        timberTone = mix(max(1.0, timberTone), timberTone, weathering);
        diffuseColor.rgb *= mix(1.0, timberTone, exterior * ${end ? '0.55' : '1.0'});
        float stain = ${roof ? '0.20 * coarsePore' : '(0.14 + 0.38 * (1.0 - smoothstep(0.12, 1.25, soilH))) * coarsePore'};
        diffuseColor.rgb *= 1.0 - exterior * weathering * stain * ${roof ? 'vec3(0.88, 0.86, 0.84)' : 'vec3(0.82, 0.72, 0.88)'};
        ${roof ? `// Subtle dark weathered ridge lichen only in damp mist; keep shingles authentic warm weathered cedar brown.
        float roofMossWave = 0.5 + 0.5 * sin(vInP.z * 2.4 + vInP.x * 3.8) * cos(vInP.z * 5.1 - abs(vInP.x) * 3.2);
        float ridgeBias = smoothstep(3.55, 4.22, vInP.y);
        float roofMoss = exterior * uMist * smoothstep(0.62, 0.90, roofMossWave * 0.52 + ridgeBias * 0.52 + coarsePore * 0.14) * (1.0 - smoothstep(0.05, 0.35, uRoofSnow));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.052, 0.058, 0.036) * (0.78 + 0.40 * broadGrain), roofMoss * 0.18);` : ''}
        ${log ? `// Deepen damp misty log walls slightly so the warm porch lantern pool pops with cinematic contrast.
        float logCreviceDark = smoothstep(0.45, 0.88, abs(inNy));
        diffuseColor.rgb *= 1.0 - exterior * (0.14 * logCreviceDark + 0.12 * (1.0 - smoothstep(0.0, 0.55, soilH)));
        // Delicate windblown winter rime frost clinging sparsely to upper log ledges & weathered grain ridges
        float rimeEdge = smoothstep(0.42, 0.88, inNy) * smoothstep(0.32, 0.85, uLogSnow) * exterior;
        float rimeBreak = smoothstep(0.26, 0.78, broadGrain * 3.6 + (1.0 - groove) * 0.42) * (0.55 + 0.45 * sin(vInP.z * 9.5 + vInP.x * 7.2));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.77, 0.86), rimeEdge * rimeBreak * 0.28);` : ''}
        ${end ? `// Subtle frost dusting on top edges of exposed protruding log ends in winter snow.
        float endRime = smoothstep(0.38, 0.88, inNy) * smoothstep(0.35, 0.88, uLogSnow) * exterior * (1.0 - 0.55 * groove);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.78, 0.86), endRime * 0.24);` : ''}
        roughnessFactor = mix(roughnessFactor, ${roof ? '0.56 + 0.34 * groove' : '0.36 + 0.48 * groove'}, exterior * 0.68);
        roughnessFactor = mix(roughnessFactor, mix(${roof ? '0.12, 0.42' : end ? '0.16, 0.56' : '0.10, 0.39'}, groove), film);
        ${roof ? 'roughnessFactor += film*(.115+.24*shake);' : ''}
        ${log ? 'roughnessFactor = mix(roughnessFactor,.72,exterior*.62*peel);' : ''}
        ${end ? `// Preserve the cut's native ring scan. The kerf is porous even in rain.
        diffuseColor.rgb *= mix(vec3(1.),vec3(1.37,1.25,1.12),exterior);
        roughnessFactor = mix(roughnessFactor,.57+.15*groove,exterior);` : ''}
        ${board ? `// Authored open-leaf coordinates stay attached to the hinge through all door states.
        float splash = 1.-smoothstep(.025,.32,vDoorST.y-.14*groove-.05*sin(34.*vDoorST.x));
        float ironDrop = (vDoorST.y<.79?.37:1.43)-vDoorST.y;
        float runoff = smoothstep(-.008,.026,ironDrop)*(1.-smoothstep(.026,.25,ironDrop))
          * smoothstep(.20,.78,groove+.13*sin(vDoorST.x*77.));
        float grip = 1.-smoothstep(.025,.17,length((vDoorST-vec2(.877,.88))*vec2(1.,.66)));
        diffuseColor.rgb *= vec3(.73,.61,.49)*(1.-.47*splash-.21*runoff)*(1.+.27*grip);
        roughnessFactor = mix(roughnessFactor,.30,grip);
        roughnessFactor = mix(roughnessFactor,.64,.58*splash);` : ''}
        #include <lights_physical_fragment>
        // The source GLB has IOR 1 on these woods. Water has F0 about 0.0204.
        ${role === 'log' || end ? 'material.specularColor = mix(material.specularColor, vec3(0.021), inK);' : ''}
        material.specularColor = mix(material.specularColor, vec3(0.0204), film);
        material.specularF90 = mix(material.specularF90, 1.0, film);`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        radiance *= 1.0 + ${roof ? '.65' : end ? '0.35' : '1.35 * smoothstep(-0.15, 0.55, inNy)'} * uRainNight * film;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        ${role === 'log' ? `reflectedLight.indirectDiffuse += material.diffuseColor * envMapIntensity * uRainNight * (1.0 - inK) * (0.28 + 0.29 * smoothstep(-0.7, 0.6, inNy));
        float frostEdge = smoothstep(0.18, 0.82, inNy) * (1.0 - inK) * uTwilight;
        reflectedLight.indirectDiffuse += (material.diffuseColor * vec3(0.45, 0.52, 0.65) + vec3(0.014, 0.018, 0.026)) * frostEdge * (1.0 - 0.55 * groove);` : ''}
        ${roof ? `// At a grazing view the ridge reflects a broad patch of cloud.
        // Weight the lobe by grain roughness and keep the underside in shadow.
        vec3 cloudDir = mat3(viewMatrix) * normalize(vec3(-0.66, 0.70, -0.27));
        float cloudFace = max(0.0, dot(normal, cloudDir));
        float cloudLobe = pow(max(0.0, dot(normal, normalize(cloudDir + geometryViewDir))), 5.0);
        float grazing = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 1.7);
        float skyUp = smoothstep(0.08, 0.72, inNy);
        float mistRoof = uMist * exterior * exposure;
        reflectedLight.indirectDiffuse += (material.diffuseColor * vec3(0.28, 0.29, 0.30) + vec3(0.005, 0.005, 0.006))
          * mistRoof * skyUp * (1.0 - 0.56 * groove);
        reflectedLight.indirectSpecular += vec3(0.028, 0.030, 0.034)
          * mistRoof * (0.30 * skyUp + 0.62 * grazing) * (1.0 - 0.72 * groove);
        float skyFilm = uRainNight * film * cloudFace * (1.05-.45*shake);
        reflectedLight.indirectSpecular *= 1.-film*uRainNight*(.06+.60*shake);
        // Cloud bounce softens the exposed cut ends between the dark courses.
        reflectedLight.indirectDiffuse += vec3(.004,.006,.009) * uRainNight * uShellWet
          * exterior * (1.-skyUp) * smoothstep(-.65,-.10,inNy) * (.65+.55*shake);
        reflectedLight.indirectDiffuse += skyFilm * material.diffuseColor * vec3(0.19, 0.22, 0.25);
        reflectedLight.indirectSpecular += skyFilm * cloudLobe * (1.0 - groove) * vec3(0.018, 0.023, 0.030);` : ''}
        ${end ? `reflectedLight.indirectDiffuse += material.diffuseColor * envMapIntensity * exterior
          * (.29 + .23*uRainNight) * (1.-.12*crevice);` :
          'reflectedLight.indirectDiffuse *= 1.0 - exterior * weathering * crevice * (0.24 + 0.20 * coarsePore);'}
        // Wet, upward-facing facets reflect the open sky. Preserve the dark gaps below each course.
        float skyFacet = smoothstep(.02,.63,inNy) * (1.-.78*groove) * film * uRainNight;
        ${roof ? 'skyFacet *= .76-.51*shake;' : ''}
        float filmF = pow(1.-clamp(dot(normal,geometryViewDir),0.,1.),4.);
        reflectedLight.indirectSpecular += vec3(.065,.104,.167)*skyFacet*(.035+.74*filmF);
        float seam = ${role === 'log' ? 'smoothstep(0.42, 0.90, abs(inNy))' : '0.0'};
        float contact = (1.0 - smoothstep(0.0, 0.42, soilH)) * (1.0 - inK);
        reflectedLight.indirectDiffuse *= 1.0 - max(weathering, 0.65) * (0.28 * seam * exterior + 0.36 * contact);`);
  });
}

function moonRim(material, role, fit, cover, rainNight) {
  extend(material, 'wet-rim-' + role, sh => {
    sh.uniforms.uRimWet = cover.uWet;
    sh.uniforms.uRimNight = rainNight;
    sh.uniforms.uRimBounds = { value: new THREE.Vector3(fit.ex, fit.zc, fit.zL * 0.5) };
    const exposure = role === 'log' ? '1.35 * smoothstep(0.02, 0.50, inNy) * (1.35 - groove) * (1.-.8*peel)'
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

function wetGround(material, mirror, rainNight, maps, mist = { value: 0 }) {
  const cobbles = material.name.startsWith('path_mossy_cobblestone');
  extend(material, cobbles ? 'wet-cobbles-v2' : 'wet-yard-v2', (sh) => {
    Object.assign(sh.uniforms, mirror, { uMist: mist, uRainNight: rainNight, uMudColor: { value: maps.diff },
      uMudNormal: { value: maps.nor_gl }, uMudRoughDisp: { value: maps.roughDisp || maps.rough } });
    sh.vertexShader = 'varying vec3 vYardWorld;\n' + sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvYardWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = `varying vec3 vYardWorld;
uniform sampler2D uMirror;
uniform sampler2D uMudColor, uMudNormal, uMudRoughDisp;
uniform mat4 uMirrorProjection;
uniform float uMist, uMirrorReady, uYardY, uRainNight;
// 2x1 Nordic floor atlas (2048x1024): half 0 = wet spruce needles & twigs, half 1 = cushion moss.
// Each 1024x1024 half has an 896x896 seamless core + 64px wrap gutter on all 4 sides.
vec2 mudHalfUV(vec2 uv, float halfIdx) {
  vec2 f = fract(uv);
  return vec2((halfIdx + 0.0625 + f.x * 0.875) * 0.5, 0.0625 + f.y * 0.875);
}
vec2 mudHalfGrad(vec2 g) {
  vec2 s = g * vec2(0.4375, 0.875);
  float l = length(s);
  return l > 0.028 ? s * (0.028 / l) : s;
}
` + sh.fragmentShader
      .replace('vec3 rip3 =', `float yard = 1.0 - smoothstep(54.0, 92.0, length(vYardWorld.xz));
        float flatYard = (1.0 - smoothstep(10.0, 17.0, length(vYardWorld.xz)))
          * (1.0 - smoothstep(0.04, 0.28, abs(vYardWorld.y - uYardY)));
        // The apron drains diagonally from the porch toward the foreground.
        vec2 sillDelta = vYardWorld.xz - vec2(0.8, 2.2);
        float along = clamp(sillDelta.y, 0.0, 6.3);
        vec2 runoff = sillDelta - vec2(-1.14, 1.0) * along;
        mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
        mat2 fineTurn = mat2(0.28, -0.96, 0.96, 0.28);
        float macro = cn(turn * vCovP / 5.4);
        float macro2 = cn(fineTurn * vCovP / 2.35 + vec2(4.2, -1.9));
        vec3 loam = cnd(fineTurn * vCovP * 1.9 + 5.8);
        vec3 sand = cnd(turn * vCovP * 7.8 + 1.7);
        vec2 mudUV = vCovP / 1.55;
        vec2 mudDx = dFdx(mudUV), mudDy = dFdy(mudUV);
        vec2 mudGx = mudHalfGrad(mudDx), mudGy = mudHalfGrad(mudDy);
        float basin = 1.0 - smoothstep(0.18, 2.65, length(runoff) + 1.35 * (macro2 - 0.5));
        float waterLevel = -0.22 + uWet * (0.258 + 0.55 * cLow + 0.166 * basin)
          + 0.105 * (macro - 0.5) + 0.15 * (macro2 - 0.5)
          + 0.19 * (loam.x - 0.5) + 0.085 * (sand.x - 0.5) - ${cobbles ? '0.16' : '0.0'};
        // Trace exposed needle/soil relief toward the water plane for crisp puddle shorelines.
        vec3 toEye = cameraPosition - vYardWorld;
        float relief = 0.027 * flatYard * uWet * ${cobbles ? '0.2' : '1.0'};
        vec2 rayUV = toEye.xz / max(0.02, max(toEye.y, 0.12 * length(toEye))) * (relief / 2.4);
        if (relief > 0.001 && toEye.y > 0.02) {
          float top = max(0.78, waterLevel), prevGap = 1.0, prevZ = top;
          for (int i = 0; i <= 3; i++) {
            float z = mix(top, waterLevel, float(i) / 3.0);
            vec2 probeUV = mudHalfUV(mudUV + (z - waterLevel) * rayUV, 0.0);
            float gap = z - textureGrad(uMudRoughDisp, probeUV, mudGx, mudGy).g;
            if (gap <= 0.0) {
              float hit = mix(prevZ, z, prevGap / max(prevGap - gap, 0.0001));
              mudUV += (hit - waterLevel) * rayUV;
              break;
            }
            prevGap = gap;
            prevZ = z;
          }
        }
        vec2 nUV0 = mudHalfUV(mudUV, 0.0);
        vec2 altUV = turn * mudUV * 0.61 + vec2(0.31, 0.73);
        vec2 altDx = mudHalfGrad(turn * mudDx * 0.61), altDy = mudHalfGrad(turn * mudDy * 0.61);
        vec2 nUV1 = mudHalfUV(altUV, 0.0);
        float altMix = mix(0.20, 0.60, smoothstep(0.22, 0.78, macro));
        vec2 rdN0 = textureGrad(uMudRoughDisp, nUV0, mudGx, mudGy).rg;
        vec2 rdN1 = textureGrad(uMudRoughDisp, nUV1, altDx, altDy).rg;
        float hNeed = mix(rdN0.g, rdN1.g, altMix);
        float rNeed = mix(rdN0.r, rdN1.r, altMix);
        // Right half (1.0): lush velvety Nordic cushion moss tiled at independent angle & scale.
        vec2 mossUVRaw = fineTurn * (vCovP / 1.78) + vec2(0.19, 0.43);
        vec2 mossUV = mudHalfUV(mossUVRaw, 1.0);
        vec2 mossGx = mudHalfGrad(fineTurn * dFdx(vCovP / 1.78));
        vec2 mossGy = mudHalfGrad(fineTurn * dFdy(vCovP / 1.78));
        vec2 rdM = textureGrad(uMudRoughDisp, mossUV, mossGx, mossGy).rg;
        float hMoss = rdM.g;
        float rMoss = rdM.r;
        // Worn earth clearance immediately around the cabin walls and south entry apron.
        vec2 stepOffset = (vYardWorld.xz - vec2(0.0, 2.35)) * vec2(1.15, 0.80);
        float wear = 1.0 - smoothstep(0.32, 1.38, length(stepOffset) + 0.32 * (loam.x - 0.5));
        vec2 apronD = (vYardWorld.xz - vec2(0.0, 3.85)) * vec2(0.30, 0.28);
        float cabinFootprint = 1.0 - smoothstep(2.4, 4.4, length(vYardWorld.xz) + 0.7 * (macro2 - 0.5));
        float yardApron = max(cabinFootprint, 1.0 - smoothstep(0.68, 1.28, length(apronD) + 0.25 * (macro - 0.5)));
        // Multi-frequency organic woodland moss field (forest floor, tree skirts, path shoulders).
        vec2 mWarp = vCovP + 1.9 * vec2(macro - 0.5, macro2 - 0.5);
        float mossNoise = 0.50 * cn(turn * mWarp / 5.2 + vec2(2.1, -3.4))
          + 0.32 * cn(fineTurn * mWarp / 2.1 - vec2(1.3, 4.7))
          + 0.18 * loam.x;
        float forestDepth = smoothstep(3.2, 11.0, length(vYardWorld.xz));
        float mossBias = clamp((mossNoise - mix(0.46, 0.36, forestDepth)) * 2.05, 0.0, 1.0)
          * (1.0 - yardApron * 0.90);
        float h = mix(hNeed, hMoss, mossBias * 0.35);
        // Break up saturated runoff with exposed soil and small, disconnected pools.
        float reliefMask = .36*loam.x + .31*sand.x + .33*cn(turn*vCovP*3.9+2.5);
        float shore = max(mix(.45,h,.48) - waterLevel, .58*(.455-reliefMask)+.16*(h-.5));
        float aa = .014 + min(fwidth(shore)*.72,.061);
        pud = mix(pud, (1.0 - smoothstep(-aa, aa, shore)) * smoothstep(0.03, 0.14, uWet), flatYard);
        float pools = smoothstep(.59,.77,reliefMask+.16*(.5-h));
        pud = max(pud, .96 * pools * flatYard * smoothstep(.64,.98,uWet) * (1.-mossBias));
        mossBias *= 1.0 - pud * 0.85;
        // True height-blend: raised moss cushions emerge organically out of lower needle crevices.
        float hbA = hNeed + (1.0 - mossBias);
        float hbB = hMoss + mossBias;
        float hbMax = max(hbA, hbB) - 0.16;
        float wA = max(hbA - hbMax, 0.0);
        float wB = max(hbB - hbMax, 0.0);
        float mossW = wB / max(wA + wB, 0.0001);
        float mistSoil = uMist * (1.0 - smoothstep(0.02, 0.26, uSnow));
        float dampFactor = max(uWet, 0.92 * mistSoil);
        float mudMix = yard * mix(${cobbles ? '0.08 * wear' : '0.88'}, ${cobbles ? '0.28' : '0.96'}, dampFactor);
        vec3 needleScan = mix(textureGrad(uMudColor, nUV0, mudGx, mudGy).rgb,
          textureGrad(uMudColor, nUV1, altDx, altDy).rgb, altMix) * (0.86 + 0.28 * macro);
        vec3 mossScan = textureGrad(uMudColor, mossUV, mossGx, mossGy).rgb * (0.84 + 0.32 * macro2);
        vec3 mudColor = mix(needleScan, mossScan, mossW);
        float cavity = mix(0.68, 1.06, smoothstep(0.18, 0.76, mix(hNeed, hMoss, mossW)));
        float poolDepth = max(-shore,.08*pools*smoothstep(.64,.98,uWet));
        float clearWater = smoothstep(.0,.069,poolDepth);
        float wetRim = (1.0 - smoothstep(0.0, 0.047, shore)) * (1.0 - pud) * uWet * flatYard;
        ${cobbles
          ? `// Authentic damp weathered grey cobblestones with subtle dark humus & moss tucked strictly inside mortar seams.
        float cobLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        float cobSeam = 1.0 - smoothstep(0.022, 0.068, cobLuma);
        float cobTop = smoothstep(0.042, 0.115, cobLuma);
        diffuseColor.rgb *= mix(0.62, 1.20, cobTop);
        vec3 seamEarth = mix(needleScan * 0.42, mossScan * 0.52, smoothstep(0.32, 0.78, macro * 0.65 + macro2 * 0.35) * 0.72);
        diffuseColor.rgb = mix(diffuseColor.rgb, seamEarth * cavity, cobSeam * max(0.55, max(mudMix * 0.75, mistSoil * 0.55)));`
          : `// Dual-layer Nordic spruce floor: crisp damp brown needle litter/twigs + velvety cushion moss pillows.
        float nLum = dot(needleScan, vec3(0.30, 0.58, 0.12));
        vec3 crispNeedle = mix(needleScan * 0.78, needleScan * 1.32, smoothstep(0.035, 0.145, nLum));
        vec3 needleCol = crispNeedle * vec3(0.96, 0.84, 0.72) * (1.0 - 0.30 * uWet);
        // Slightly grey-brown compacted damp earth right on the worn apron in front of the cabin door.
        float apronTone = yardApron * (1.0 - 0.45 * mossW);
        vec3 wornEarth = vec3(dot(needleCol, vec3(0.30, 0.58, 0.12))) * vec3(1.16, 1.04, 0.90);
        needleCol = mix(needleCol, wornEarth, apronTone * 0.48);
        // Earthy Nordic moss hue variation: muted sage-olive -> warm olive-ochre sphagnum -> dry russet peat (zero dark spinach green!).
        float mossScanLuma = dot(mossScan, vec3(0.2126, 0.7152, 0.0722));
        vec3 mutedMossScan = mix(vec3(mossScanLuma), mossScan, 0.60);
        float mossHue = 0.55 * cn(turn * vCovP / 3.9 + vec2(7.3, -2.6)) + 0.45 * cn(fineTurn * vCovP / 1.45 - vec2(4.1, 6.2));
        float mossDry = cn(turn * vCovP / 2.2 + vec2(-5.4, 8.1));
        vec3 mossPalette = mossHue < 0.48
          ? mix(vec3(0.98, 0.88, 0.68), vec3(1.12, 0.96, 0.66), mossHue / 0.48)
          : mix(vec3(1.12, 0.96, 0.66), vec3(1.28, 0.92, 0.52), (mossHue - 0.48) / 0.52);
        mossPalette = mix(mossPalette, vec3(1.18, 0.82, 0.50), smoothstep(0.62, 0.90, mossDry) * 0.46);
        vec3 mossCol = mutedMossScan * mossPalette * (1.0 - 0.22 * uWet);
        vec3 nordicFloor = mix(needleCol, mossCol, mossW);
        // Ground cabin foundation walls solidly into damp earth.
        vec2 cabD = max(abs(vYardWorld.xz - vec2(0.0, 0.0)) - vec2(2.08, 2.08), vec2(0.0));
        float cabContact = 1.0 - smoothstep(0.0, 0.78, length(cabD));
        nordicFloor *= 1.0 - cabContact * (1.0 - smoothstep(0.05, 0.45, uSnow)) * 0.48;
        diffuseColor.rgb = mix(diffuseColor.rgb, nordicFloor * cavity, mudMix);`}
        diffuseColor.rgb *= 1.0 - 0.30 * wetRim * mudMix;
        float grit = mix(rNeed, rMoss, mossW);
        roughnessFactor = mix(roughnessFactor, mix(${cobbles ? '0.40 + 0.32 * grit + 0.26 * cobSeam' : 'mix(0.52 + 0.32 * rNeed, 0.82 + 0.14 * rMoss, mossW)'}, mix(0.36 + 0.28 * rNeed, 0.72 + 0.18 * rMoss, mossW) + 0.03 * (loam.x - 0.5), max(uWet, 0.45 * mistSoil)), ${cobbles ? 'max(mudMix, 0.65 * mistSoil)' : 'mudMix'});
        vec3 rip3 =`)
      .replace('normal = normalize(normal + ripN', `
        float apron = flatYard * (1.0 - sn);
        vec2 nSlope = mix(textureGrad(uMudNormal, nUV0, mudGx, mudGy).xy * 2.0 - 1.0,
          (textureGrad(uMudNormal, nUV1, altDx, altDy).xy * 2.0 - 1.0) * turn, altMix);
        vec2 mSlope = (textureGrad(uMudNormal, mossUV, mossGx, mossGy).xy * 2.0 - 1.0) * fineTurn;
        vec2 texSlope = mix(nSlope, mSlope, mossW);
        vec2 slope = 0.76 * texSlope + 0.16 * (loam.yz * fineTurn) + 0.08 * (sand.yz * turn);
        ${cobbles
          ? `// Emboss individual cobblestone relief normals from post-tone stone luma derivatives.
        float cobGx = dFdx(cobLuma) * 9.0, cobGy = dFdy(cobLuma) * 9.0;
        vec3 rockN = normalize(normal + vec3(-cobGx, -cobGy, 0.0) * (1.0 - sn) * 0.50 + mat3(viewMatrix) * vec3(0.10 * slope.x, 0.0, 0.10 * slope.y));
        normal = normalize(mix(normal, rockN, (0.70 + 0.22 * mistSoil) * (1.0 - sn) * (1.0 - pud)));`
          : `float reliefGain = mix(0.36, 0.74, max(uWet, 0.72 * mistSoil)) * mix(1.0, 0.85, mossW);
        vec3 rockN = normalize(mat3(viewMatrix) * vec3(reliefGain * slope.x, 1.0, reliefGain * slope.y));
        normal = normalize(mix(normal, rockN, mudMix * (1.0 - sn) * (1.0 - pud)));`}
        vec2 wave = cnd(turn * vCovP * 1.85 + vec2(0.15, -0.09) * uCovT).yz * turn;
        vec3 waterN = normalize(mat3(viewMatrix) * vec3(0.018 * wave.x * uRain, 1.0, 0.018 * wave.y * uRain));
        normal = normalize(mix(normal, waterN, pud * apron));
        // Override the shared groundCover finish *after* its rain-ring roughening.
        float soilWet = uWet * apron;
        float damp = 1. - smoothstep(.012,.205,shore+.052*(grit-.5));
        float soilRough = mix(mix(.55,.22,damp),.79,mossW);
        roughnessFactor = mix(roughnessFactor,soilRough,soilWet);
        roughnessFactor = mix(roughnessFactor,mix(.17,.038,clearWater)+.038*rip,pud*apron);
        diffuseColor.rgb = mix(diffuseColor.rgb,needleScan*vec3(.65,.48,.33),pud*apron*(1.-clearWater)*.53);
        diffuseColor.rgb *= 1. - soilWet * (.26 + mix(.37,.62,clearWater)*pud);
        ripN *= 1.-.55*clearWater*apron;
        float glints = soilWet * (1.-pud) * (1.-grit) * (1.-mossW) * (.4+1.6*damp);
        float snowCrest = 0.5, snowGrain = 0.5;
        if (sn > 0.005) {
          vec3 driftL = cnd(turn * vCovP * vec2(0.16, 0.42) + vec2(3.1, 1.7));
          vec3 driftM = cnd(fineTurn * vCovP * vec2(0.58, 1.65) + vec2(8.3, 2.4));
          vec3 driftF = cnd(vCovP * vec2(3.8, 4.4) + vec2(1.4, 6.2));
          // Fine crisp crystalline powder snow micro-grain & sastrugi ripples (reuses bound uMudNormal/uMudRoughDisp, 0 extra samplers!).
          vec2 snUvFine = vCovP * 2.1;
          vec2 snUvMicro = fineTurn * (vCovP * 7.2) + vec2(0.37, 0.71);
          vec2 snFineHalf = mudHalfUV(snUvFine, 0.0);
          vec2 snMicroHalf = mudHalfUV(snUvMicro, 0.0);
          vec2 snFineN = textureGrad(uMudNormal, snFineHalf, mudHalfGrad(dFdx(snUvFine)), mudHalfGrad(dFdy(snUvFine))).xy * 2.0 - 1.0;
          vec2 snMicroN = (textureGrad(uMudNormal, snMicroHalf, mudHalfGrad(dFdx(snUvMicro)), mudHalfGrad(dFdy(snUvMicro))).xy * 2.0 - 1.0) * fineTurn;
          float snMicroH = textureGrad(uMudRoughDisp, snMicroHalf, mudHalfGrad(dFdx(snUvMicro)), mudHalfGrad(dFdy(snUvMicro))).g;
          vec3 granC = cnd(vCovP * 32.0 + vec2(5.2, 11.4));
          vec3 granF = cnd(fineTurn * vCovP * 68.0 - vec2(2.7, 7.8));
          snowCrest = 0.46 * driftL.x + 0.30 * driftM.x + 0.14 * driftF.x + 0.10 * snMicroH;
          snowGrain = 0.48 * granC.x + 0.32 * granF.x + 0.20 * snMicroH;
          vec2 snowGrad = 0.56 * (driftL.yz * turn * vec2(0.16, 0.42))
                        + 0.42 * (driftM.yz * fineTurn * vec2(0.58, 1.65))
                        + 0.16 * (driftF.yz * vec2(3.8, 4.4))
                        + 0.18 * snFineN + 0.22 * snMicroN
                        + 0.048 * granC.yz + 0.036 * (granF.yz * fineTurn);
          vec3 hqSnowN = normalize(mat3(viewMatrix) * vec3(-snowGrad.x, 1.0, -snowGrad.y));
          ${cobbles
            ? `// Recessed trodden snow footpath leading to the cabin porch: compacted central trough & raised soft snow banks.
          float treadWave = 0.16 * sin(vYardWorld.z * 0.85 + 0.4) + 0.08 * cos(vYardWorld.z * 1.9);
          float treadX = vYardWorld.x - treadWave;
          float treadCore = exp(-pow(treadX / 0.44, 2.0));
          float treadBank = exp(-pow((abs(treadX) - 0.56) / 0.24, 2.0));
          float treadSlope = -sign(treadX) * exp(-pow((abs(treadX) - 0.38) / 0.22, 2.0)) * 0.55;
          vec3 treadN = normalize(mat3(viewMatrix) * vec3(-snowGrad.x + treadSlope, 1.0, -snowGrad.y + 0.14 * (loam.y - 0.5)));
          hqSnowN = normalize(mix(hqSnowN, treadN, smoothstep(0.30, 0.90, uSnow)));`
            : ''}
          normal = normalize(mix(normal, hqSnowN, sn * 0.96));
        }
        normal = normalize(normal + ripN`)
      .replace('#include <lights_physical_fragment>', `
        if (sn > 0.005) {
          // Crisp powdery Nordic snow relief: cool shaded wind troughs + fine matte crystal grain.
          float snowDetailMod = mix(0.92, 1.07, smoothstep(0.18, 0.84, snowGrain));
          vec3 snowTint = mix(vec3(0.84, 0.89, 0.95), vec3(1.12, 1.14, 1.16), smoothstep(0.14, 0.82, snowCrest)) * snowDetailMod;
          ${cobbles
            ? `float treadDepth = smoothstep(0.30, 0.92, uSnow);
          float treadWave2 = 0.16 * sin(vYardWorld.z * 0.85 + 0.4) + 0.08 * cos(vYardWorld.z * 1.9);
          float treadX2 = vYardWorld.x - treadWave2;
          float treadCore2 = exp(-pow(treadX2 / 0.44, 2.0));
          float treadBank2 = exp(-pow((abs(treadX2) - 0.56) / 0.24, 2.0));
          snowTint *= mix(1.0, 0.78 + 0.14 * loam.x, treadCore2 * treadDepth * 0.85);
          snowTint *= 1.0 + 0.10 * treadBank2 * treadDepth;`
            : ''}
          diffuseColor.rgb *= mix(vec3(1.0), snowTint, sn);
          roughnessFactor = mix(roughnessFactor, 0.80 + 0.15 * (1.0 - smoothstep(0.18, 0.82, snowGrain)), sn);
        }
        #include <lights_physical_fragment>
        // Bound the extra geometry roughness on resolved rain rings, leaving snow and dry ground alone.
        material.roughness = mix(material.roughness, min(.08,material.roughness), smoothstep(.90,1.,pud*apron)*clearWater);
        float waterFilm = uWet * apron * mix(0.18, 1.0, pud) * (1.0 - mossW * 0.85);
        material.specularColor = mix(material.specularColor, vec3(0.0204), waterFilm);
        material.specularColor = mix(material.specularColor, vec3(0.024), sn);
        material.specularColor += vec3(0.007) * glints * uRainNight;
        material.specularF90 = mix(material.specularF90, 1.0, max(pud * apron, sn * 0.42));`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float drySoil = (1.0 - smoothstep(0.0, 0.2, max(uWet, uSnow))) * (1.0 - pud);
        float mistGround = drySoil * uMist;
        float mistFresnel = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 2.6);
        ${cobbles
          ? `reflectedLight.indirectDiffuse += (material.diffuseColor * vec3(0.22, 0.23, 0.24) + vec3(0.003, 0.003, 0.004)) * mistGround * cavity;
        reflectedLight.indirectSpecular += vec3(0.012, 0.013, 0.015) * mistGround * mistFresnel * (1.0 - 0.55 * grit);`
          : `// Soft damp-needle overcast sky sheen (moss stays velvety matte, wet twigs/needles catch soft sky glint).
        float dampNeedleSheen = (1.0 - sn) * (1.0 - pud) * (1.0 - mossW * 0.85) * max(uWet, 0.35 * mistSoil);
        reflectedLight.indirectSpecular += vec3(0.006, 0.009, 0.013) * dampNeedleSheen * mistFresnel * (1.0 - 0.62 * rNeed) * envMapIntensity;
        vec3 mossLift = mix(vec3(0.17, 0.17, 0.14), vec3(0.23, 0.22, 0.17), mossW);
        reflectedLight.indirectDiffuse += (material.diffuseColor * mossLift + vec3(0.002, 0.002, 0.0015) * mossW) * mistGround * cavity;`}
        if (sn > 0.01) {
          float snowDist = length(toEye);
          float snowRim = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 3.0);
          reflectedLight.indirectSpecular += vec3(0.048, 0.060, 0.080) * sn * snowRim * (0.45 + 0.55 * snowCrest) * envMapIntensity;
          // Crisp 1-2px view-dependent ice-crystal pinpoint glints responding to both sky light and porch warmth.
          float sparkFade = (1.0 - smoothstep(1.8, 13.5, snowDist)) * sn;
          if (sparkFade > 0.001) {
            vec2 spPos = vYardWorld.xz * 108.0;
            float spFoot = 1.0 - smoothstep(0.75, 2.0, length(fwidth(spPos)));
            vec2 spCell = floor(spPos);
            vec2 spFrac = fract(spPos) - 0.5;
            float spDot = smoothstep(0.30, 0.04, length(spFrac));
            float hA = fract(sin(dot(spCell, vec2(127.1, 311.7))) * 43758.5453);
            float hB = fract(sin(dot(spCell + 19.3, vec2(269.5, 183.3))) * 43758.5453);
            vec3 crystalN = normalize(vec3(hA * 2.0 - 1.0, 1.15, hB * 2.0 - 1.0));
            vec3 viewW = normalize(toEye);
            float spSky = pow(max(0.0, dot(crystalN, normalize(viewW + vec3(0.20, 0.95, 0.20)))), 42.0);
            vec3 toPorch = vec3(0.65, 2.15, 2.25) - vYardWorld;
            float porchProx = 1.0 - smoothstep(1.2, 10.5, length(toPorch));
            float spWarm = pow(max(0.0, dot(crystalN, normalize(viewW + normalize(toPorch)))), 36.0) * porchProx;
            float spMask = step(0.76, fract(hA * 13.7 + hB * 7.3)) * spDot * spFoot;
            reflectedLight.directSpecular += (vec3(0.55, 0.66, 0.80) * spSky * max(0.32, envMapIntensity)
              + vec3(0.95, 0.72, 0.44) * spWarm * 0.85) * spMask * sparkFade * (0.45 + 0.55 * snowGrain);
          }
        }
        vec3 moon = mat3(viewMatrix) * normalize(vec3(-0.78, 0.53, -0.36));
        float gleam = pow(max(0.0, dot(normal, normalize(moon + geometryViewDir))), 48.0);
        reflectedLight.directSpecular += vec3(0.022, 0.026, 0.032) * gleam * glints * uRainNight;
        reflectedLight.indirectSpecular += vec3(0.014, 0.019, 0.026) * mistFresnel * uRainNight * uWet * apron * (1.0 - sn) * (.09 + .11 * pud);
        // Broad reflected cloud light on the textured litter between the specular pools.
        float soilSky = uRainNight * soilWet * (1.-pud) * cavity;
        float fleck = smoothstep(.41,.88,h+.18*slope.y+.09*loam.x);
        reflectedLight.indirectDiffuse += material.diffuseColor * vec3(.16,.21,.30)*soilSky;
        reflectedLight.indirectSpecular += vec3(.007,.011,.017)*soilSky*mistFresnel*(.22+.58*fleck+1.6*glints*damp);
        reflectedLight.indirectSpecular += vec3(.021,.032,.047)*soilSky*mistFresnel*pools*(1.-mossW);`)
      .replace('radiance = mix(radiance, iblIrradiance * RECIPROCAL_PI * (1.0 + 1.5 * rip), pud * (1.0 - sn));', `
        radiance *= mix(1.,mix(.34,1.12,pud),uRainNight*soilWet);
        vec4 mp = uMirrorProjection * vec4(vYardWorld, 1.0);
        float mirrorW = 0.0;
        if (uMirrorReady * apron * pud > 0.001 && mp.w > 0.001) {
          vec2 uv = mp.xy / mp.w * 0.5 + 0.5;
          float nearWater = min(1.0, 3.0 / mp.w);
          uv += rip3.yz * mix(.012,.006,clearWater) * nearWater;
          float rain = clamp(uRain, 0.0, 1.0);
          vec2 chop = cnd((turn * vCovP) * 6.2 + vec2(-0.22, 0.13) * uCovT).yz * turn;
          uv += (0.72 * wave + 0.28 * chop) * vec2(0.008, 0.007) * rain * nearWater;
          // Ripple slopes split the reflection of the compact lantern across adjacent facets.
          vec2 filmSlope = cnd(fineTurn*vCovP*20. + vec2(.72,-.58)*uCovT).yz * fineTurn;
          uv += (filmSlope+.42*sand.yz*turn) * vec2(.006,.014) * rain * nearWater * mix(.68,.12,clearWater);
          vec2 edge = min(uv, 1.0 - uv);
          float valid = smoothstep(0.002, 0.017, min(edge.x, edge.y));
          // RE_IndirectSpecular applies the dielectric Fresnel to incoming radiance once.
          // Wet facets spread a bright source across the streak. Keep a central
          // sample so individual ripples and dark gaps between the logs still read.
          vec2 spread = vec2(0.005, 0.0018) * rain * nearWater;
          vec3 reflection = 0.40 * texture2D(uMirror, uv).rgb
                          + 0.15 * texture2D(uMirror, uv - spread).rgb
                          + 0.15 * texture2D(uMirror, uv + spread).rgb;
          spread *= vec2(0.47, -1.0);
          reflection += 0.15 * texture2D(uMirror, uv - spread).rgb
                      + 0.15 * texture2D(uMirror, uv + spread).rgb;
          mirrorW = pud * apron * valid * mix(.58,1.,clearWater);
          radiance = mix(radiance, reflection, mirrorW);
        }
        float outerPud = pud * (1.0 - sn) * (1.0 - mirrorW);
        if (outerPud > 0.001) {
          // Subdued forest-canopy darkened reflection outside the planar mirror zone so distant puddles never glow bright grey.
          vec3 farPudRef = mix(iblIrradiance * RECIPROCAL_PI * (0.14 + 0.12 * rip), vec3(0.012, 0.016, 0.012), 0.62);
          radiance = mix(radiance, farPudRef, outerPud * 0.96);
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
        vec3 porchWN = normalize(inverseTransformDirection(normal, viewMatrix));
        float porchVis = uPorchPower > 0.001 ? porchVisibilitySoft(porchDelta, porchWN, 0.020) : 1.0;
        float rOut =`)
      .replace('rL = lightW( pointLight.position );', `rL = lightW( pointLight.position );
        if (isEntryPorch) {
          float pool = 1. - smoothstep(.7,3.7,length(porchDelta));
          directLight.color *= porchVis;
          directLight.color *= mix(vec3(.65,.57,.50),vec3(1.38,1.21,.98),pool);
        }`)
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

function enhanceBrookWater(material, porch) {
  if (material.userData?.hqBrookWaterPatched) return;
  material.userData.hqBrookWaterPatched = true;
  material.envMap = null;
  material.envMapIntensity = 0;
  extend(material, 'hq-brook-water', (sh) => {
    Object.assign(sh.uniforms, {
      uLanternPos: porch.uLanternPos,
      uLanternPower: porch.uLanternPower,
      uTwilight: porch.uTwilight,
    });
    sh.vertexShader = 'varying vec3 vBrookWorld;\n' + sh.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvBrookWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vBrookWorld;\nuniform vec3 uLanternPos;\nuniform float uLanternPower, uTwilight;\n' + sh.fragmentShader
      .replace('#include <fog_fragment>', `#include <fog_fragment>
      {
        // Domain-warped multi-scale capillary ripples for broken golden lantern reflections on dark winter water.
        vec2 capW = vec2(vB.x + (bend - 0.5) * 0.55, vB.y);
        mat2 capR = mat2(0.866, -0.5, 0.5, 0.866);
        vec2 capUV1 = vec2(capW.x * 5.2, capW.y * 2.4 - uT * 1.45);
        vec2 capUV2 = capR * vec2(capW.x * 11.5, capW.y * 6.2) - vec2(0.4, 2.3) * uT;
        float c0 = bF(capUV1) * 0.54 + bF(capUV2) * 0.46;
        float cx = bF(capUV1 + vec2(0.14, 0.0)) * 0.54 + bF(capUV2 + vec2(0.24, 0.0)) * 0.46;
        float cz = bF(capUV1 + vec2(0.0, 0.14)) * 0.54 + bF(capUV2 + vec2(0.0, 0.24)) * 0.46;
        vec2 cg = vec2(cx - c0, cz - c0) * 3.8 * (1.0 - ice * 0.8);
        vec2 gwCap = vec2(vDir.y, -vDir.x) * cg.x + vDir * cg.y;
        vec3 wN = normalize(vec3(-gwCap.x, 1.0, -gwCap.y));
        vec3 wView = normalize(cameraPosition - vBrookWorld);
        float wFres = pow(1.0 - clamp(dot(wN, wView), 0.0, 1.0), 3.0);
        float camD = length(cameraPosition - vBrookWorld);
        float nearClear = 1.0 - smoothstep(10.0, 26.0, camD);
        // Deep icy midnight-black channel & dark frosted shore ice (NO flat self-lit beige/grey ice sidewalk!)
        float darkNightBrook = uTwilight * (1.0 - ice * 0.65) * nearClear;
        gl_FragColor.rgb *= mix(1.0, 0.22, darkNightBrook);
        // Darken shore ice at twilight/night to blend seamlessly with surrounding deep indigo snow banks
        float nightIce = uTwilight * max(ice, thin * 0.65) * nearClear;
        float iceGrain = 0.5 + 0.5 * sin(vBrookWorld.x * 7.5 + vBrookWorld.z * 6.2) * cos(vBrookWorld.x * 13.0 - vBrookWorld.z * 11.0);
        gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.20, 0.26, 0.38) * (0.76 + 0.44 * iceGrain), nightIce);
        // Cool silvery moon-sky glint on dark current & delicate crystalline frost sparkle on shore ice
        gl_FragColor.rgb += vec3(0.028, 0.056, 0.102) * wFres * (0.35 + 0.65 * c0) * uTwilight * (1.0 - ice) * nearClear;
        gl_FragColor.rgb += vec3(0.020, 0.036, 0.064) * pow(wFres, 2.5) * (0.35 + 0.65 * iceGrain) * nightIce;
        // Post-fog sparkling golden lantern specular ribbons across the dark flowing ripples!
        if (uLanternPower > 0.005) {
          vec3 toLan = uLanternPos - vBrookWorld;
          float dL = length(toLan);
          vec3 lanDir = toLan / max(dL, 0.001);
          float atten = uLanternPower * smoothstep(16.0, 1.0, dL) / (0.22 + 0.08 * dL * dL) * nearClear;
          vec3 halfV = normalize(lanDir + wView);
          float ndh = max(0.0, dot(wN, halfV));
          vec3 chopN = normalize(vec3(-gwCap.x * 1.85 + 0.14 * sin(vBrookWorld.x * 19.0 + vBrookWorld.z * 13.0), 1.0, -gwCap.y * 1.85));
          float ndh2 = max(0.0, dot(chopN, halfV));
          float crest = smoothstep(0.28, 0.72, c0);
          float glintSpark = (pow(ndh, 24.0) * 10.5 + pow(ndh2, 48.0) * 24.0) * (0.30 + 1.25 * crest);
          float glintPool = pow(ndh, 9.0) * 1.35 * (0.25 + 0.75 * crest);
          float waterMask = (1.0 - ice * 0.72) * (0.55 + 0.45 * channel);
          gl_FragColor.rgb += vec3(1.0, 0.74, 0.25) * atten * waterMask * (glintSpark + glintPool) * (0.55 + 0.45 * wFres);
          gl_FragColor.rgb += vec3(0.55, 0.34, 0.14) * atten * (ice * 0.16 + thin * 0.22) * (0.35 + 0.65 * iceGrain) * max(0.25, lanDir.y);
        }
      }`);
  });
}

function enhanceBrookWood(material, maps, snow) {
  if (material.userData?.hqBrookWoodPatched) return;
  material.userData.hqBrookWoodPatched = true;
  extend(material, 'hq-brook-wood', (sh) => {
    if (!sh.fragmentShader.includes('uPSnow')) return;
    Object.assign(sh.uniforms, {
      uBrookDiff: { value: maps.diff },
      uBrookNor: { value: maps.nor_gl },
      uBrookRough: { value: maps.rough },
      uBrookSnow: snow,
    });
    // Use object-local coordinates for wood grain so the rotating water wheel never slides through world UVs.
    sh.vertexShader = 'varying vec3 vBrookLocalP, vBrookLocalN;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvBrookLocalP = position;\nvBrookLocalN = normalize(objectNormal);');
    sh.fragmentShader = `varying vec3 vBrookLocalP, vBrookLocalN;
uniform sampler2D uBrookDiff, uBrookNor, uBrookRough;
uniform float uBrookSnow;
` + sh.fragmentShader
      .replace('diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.88, 0.92), uSnow * smoothstep(0.42, 0.7, n.y + 0.18 * (sn - 0.5)) * smoothstep(0.92 - uPSnow, 1.08 - uPSnow, sn));', `
        // Rich weathered timber on waterwheel & generator crate: aged grain + lantern-catching wet wood response (never crushed black!).
        vec2 bwUVc = abs(vBrookLocalN.y) > 0.6 ? vBrookLocalP.xz * 1.95 : vec2(vBrookLocalP.x + vBrookLocalP.z, vBrookLocalP.y) * 1.95;
        float bwLum = dot(texture2D(uBrookDiff, bwUVc).rgb, vec3(0.2126, 0.7152, 0.0722));
        float bwR = texture2D(uBrookRough, bwUVc).r;
        diffuseColor.rgb *= vec3(0.88, 0.78, 0.66) * clamp(0.62 + 2.15 * (bwLum - 0.10), 0.44, 1.32);
        float frostEdge = smoothstep(0.32, 0.84, n.y) * smoothstep(0.24, 0.74, sn * 0.50 + bwR * 0.60 - 0.08);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.79, 0.87), uSnow * frostEdge * 0.56);`)
      .replace('#include <lights_physical_fragment>', `
        vec2 bwUV = abs(vBrookLocalN.y) > 0.6 ? vBrookLocalP.xz * 1.65 : vec2(vBrookLocalP.x + vBrookLocalP.z, vBrookLocalP.y) * 1.65;
        vec3 bwNor = texture2D(uBrookNor, bwUV).xyz * 2.0 - 1.0;
        float bwRough = texture2D(uBrookRough, bwUV).r;
        vec3 bwPerturb = mat3(viewMatrix) * (abs(vBrookLocalN.y) > 0.6 ? vec3(bwNor.x, 0.0, bwNor.y) : vec3(bwNor.x, bwNor.y, bwNor.x));
        normal = normalize(normal + 0.72 * (bwPerturb - normal * dot(normal, bwPerturb)));
        roughnessFactor = mix(roughnessFactor, 0.28 + 0.44 * bwRough, 0.84);
        #include <lights_physical_fragment>
        material.specularColor = mix(material.specularColor, vec3(0.052), 0.72);`);
  });
}

function patchLateOutdoor(scene, porch, textures, cover, atlas, exterior, patchedState) {
  let foundBrook = patchedState.brook;
  scene.traverse(o => {
    if (!o.isMesh) return;
    if (o.name === 'brook_water' && o.material?.isMeshStandardMaterial) {
      if (o.material.userData?.hqBrookWaterPatched) {
        foundBrook = true;
      } else if (!patchedState.seen.has(o.material)) {
        patchedState.seen.add(o.material);
        enhanceBrookWater(o.material, porch);
        foundBrook = true;
      }
    } else if (o.material?.isMeshStandardMaterial && !o.material.transparent && !o.isInstancedMesh &&
      !o.material.userData?.hqBrookWoodPatched && !patchedState.seen.has(o.material) &&
      !/^brook_(bank|soil|rocks|water)$/.test(o.name) &&
      o.parent?.name !== 'd2_rag' && o.name !== 'd2_rag' && o.material.roughness > 0.9) {
      let p = o.parent, inBrook = false;
      while (p) { if (p.name === 'brook') { inBrook = true; break; } p = p.parent; }
      if (inBrook) {
        patchedState.seen.add(o.material);
        if (!exterior.has(o.material)) { o.material.envMap = atlas; exterior.add(o.material); }
        enhanceBrookWood(o.material, textures.wood, cover.uSnow);
        foundBrook = true;
      }
    }
  });
  patchedState.brook = foundBrook;
  patchedState.bush = true;
  return foundBrook;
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
  for (const mat of uniqueReceivers) { bind(mat); wetGround(mat, mirror, porch.uRainNight, textures.mud, porch.uMist); shadowReceivers.add(mat); }
  // These roots are explicitly owned by the outdoor world, including terrain,
  // path overlays, vegetation, dock and the brook. Interior materials inherit RoomEnvironment.
  const brookWoodPatched = new Set();
  for (const root of outdoor) root?.traverse(o => {
    if (!o.isMesh) return;
    // Keep brook_water out of exterior sky-probe envMap so it never turns into bright tin foil in overcast/rain.
    if (o.name === 'brook_water') {
      if (o.material?.isMeshStandardMaterial) enhanceBrookWater(o.material, porch);
      return;
    }
    o.material = Array.isArray(o.material) ? o.material.map(outdoorMaterial) : outdoorMaterial(o.material);
    if (root.name === 'brook' && o.material?.isMeshStandardMaterial &&
      !o.material.transparent && !o.isInstancedMesh && !/^brook_(bank|soil|rocks|water)$/.test(o.name) &&
      o.parent?.name !== 'd2_rag' && o.name !== 'd2_rag' && o.material.roughness > 0.9 &&
      !brookWoodPatched.has(o.material)) {
      brookWoodPatched.add(o.material);
      enhanceBrookWood(o.material, textures.wood, cover.uSnow);
    }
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
      if (layer === 'wall_lamp' && m.name === 'mat_doghouse_dark') return decoupleMat(m, 'wall_lamp_brass');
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
      if (role) wetWood(m, role, cover, fit, groundY, porch.uRainNight, role === 'roof' ? textures.roof : textures.wood, porch.uMist, porch.uTwilight);
      else extend(m, 'shell-env', sh => {
        mixedEnvironment(sh);
        sh.uniforms.uEavePorch = porch.uPorchPower;
        sh.fragmentShader = 'uniform float uEavePorch;\n' + sh.fragmentShader
          .replace('#include <lights_physical_fragment>', 'hqRoomMix = inK;\n#include <lights_physical_fragment>')
          .replace('#include <aomap_fragment>', `#include <aomap_fragment>
            // Subtle warm upward bounce onto the overhanging front/right roof eave soffit (stays naturally shaded, never overly bright!)
            float eaveUp = (1.0 - inK) * smoothstep(-0.2, -0.85, inNy) * smoothstep(2.0, 3.8, vInP.y) * smoothstep(0.2, 2.2, vInP.z);
            reflectedLight.indirectDiffuse += material.diffuseColor * eaveUp * (vec3(0.06, 0.07, 0.08) + vec3(0.20, 0.115, 0.05) * min(uEavePorch, 2.5));`);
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

function installInteriorMaterials(model, uniforms, wood, people = null) {
  const done = new Set();
  // The open strip of floor between the writing chair and the desk returns
  // light from below, where the direct downward roomUnder term does not apply.
  const floorReturn = `
    vec3 fromFloor=vec3(-.95,.27,-1.08)-rP;
    float knee=(1.-smoothstep(.71,1.03,rP.y))*(1.-smoothstep(.62,1.17,length(fromFloor.xz)));
    float floorWrap=.46+.54*max(0.,dot(inWorldN,normalize(fromFloor+vec3(.0001))));
    vec3 floorAlbedo=max(vec3(0.),material.diffuseColor);
    // Rough reflected floor light is still visible on dark varnish or cloth.
    reflectedLight.indirectDiffuse+=inK*uWallPower*knee*floorWrap
      *(floorAlbedo+.31*sqrt(floorAlbedo))*vec3(.34,.18,.094)/(1.+2.1*dot(fromFloor,fromFloor));
    reflectedLight.indirectSpecular+=inK*uWallPower*knee*floorWrap*vec3(.008,.005,.003)
      *(1.-.5*roughnessFactor)/(1.+2.1*dot(fromFloor,fromFloor));`;
  model.traverse(o => {
    if (!o.isMesh) return;
    const layer = o.parent?.name || '';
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
      const kitchenTowel = /^(kitchen_towel_faded_red|loft_towel_stripe)$/.test(n);
      const cloth = /^(loft_bedding_|loft_mattress_|bed_quilt)/.test(n) || kitchenTowel;
      // Keep seasoned dark cast iron & galvanized metal authentic (use sRGB hex, NEVER raw linear 0.36!).
      if (n === 'wall_lamp_brass') {
        m.color.setHex(0x946333);
        m.metalness = .68;
        m.roughness = .34;
      } else if (n === 'wall_cast_iron') {
        m.metalness = 0.52;
        m.roughness = 0.34;
        m.color.setHex(0x3a3938);
      } else if (n === 'kitchen_galvanized' || n === 'dry_sink_zinc' || n === 'boot_tray_galv_dark' || n === 'stove_shield_galv') {
        m.metalness = 0.56;
        m.roughness = 0.36;
      } else if (n === 'kitchen_enamel_white') {
        m.color.setHex(0xebeae4);
        m.roughness = 0.20;
      } else if (n === 'kitchen_towel_faded_red') {
        // Rich weathered Nordic crimson-linen cloth (distinct from dark timber)
        m.color.multiplyScalar(0.58);
        m.roughness = 0.90;
      } else if (n === 'loft_towel_stripe') {
        m.roughness = 0.88;
      } else if (n === 'wall_lamp_candle_wax') {
        // Warm translucent honey beeswax so the candle inside the wall lamp glows richly instead of clipping into a solid white cylinder!
        m.color.setHex(0xc89a56);
        m.roughness = 0.55;
      }
      const mergedCloth = cloth && !!o.geometry.getAttribute('clothRole');
      if (cloth && m.isMeshPhysicalMaterial) {
        m.sheen = .68;
        m.sheenColor.setRGB(.63, .54, .43);
        m.sheenRoughness = .76;
      }
      const boards = /^(platform_wood_planks|roof_deck_)/.test(n);
      const furnitureWood = /^(dining_stool_|loft_desk_oak|interior_cabinet_wood|living_cabinet_|bed_headboard_planks|partition_weathered_planks)/.test(n);
      const matteWood = n.startsWith('dining_stool_');
      const caseWood = /^(living_cabinet_|interior_cabinet_wood|partition_weathered_planks)/.test(n);
      const cabinetDoor = n.startsWith('living_cabinet_oak_partitiontone_');
      const bookCover = n.startsWith('living_book_m_');
      const ladder = n === 'loft_ladder_wood';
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
      const rough = n.startsWith('kitchen_galvanized') || n === 'dry_sink_zinc' ? .36 : n.startsWith('pendant_charcoal') ? .62
        : n === 'hardware_cast_iron' ? .50 : n === 'washstand_painted_metal' ? .52 : n.startsWith('rusty_metal_sheet') ? .64
        : shade ? .16 : n === 'kitchen_enamel_navy' ? .145 : enamel ? .24 : .34;
      const role = iron || hardware || enamel ? 'finish'+rough : boards?'board':furnitureWood?(matteWood?'wood-matte':'wood-satin'):stumpEnd?'stump-end':mergedCloth?'merged-linen':cloth?'linen':stone?'stone':flame?n:'receiver';
      const glowEmitter = m.userData.glow && !m.userData.lampGlass;
      const warmGlass = !!m.userData.lampGlass || n === 'wall_lamp_glass';
      if (warmGlass) {
        m.transparent = true;
        m.opacity = n === 'wall_lamp_glass' ? 0.22 : Math.min(m.opacity ?? 1, 0.24);
        m.depthWrite = false;
        m.roughness = 0.10;
      }
      const isWallLampPart = layer === 'wall_lamp';
      const emitter = flame || glowEmitter || /^stove_embers/.test(n);
      const emitterGain = n === 'ceiling_light_bulb' ? 1.58 : isWallLampPart ? 2.4 : 3.5;
      const progKey = boards ? 'interior-board'
        : mergedCloth ? 'interior-cloth-merged'
        : cloth ? 'interior-cloth'
        : flame ? 'interior-flame'
        : 'interior-std';
      const uIntA = new THREE.Vector4(stoveIron ? 1 : 0, firewood ? 1 : 0, wallLog ? 1 : 0, splitWood ? 1 : 0);
      const uIntB = new THREE.Vector4(iron ? 1 : 0, brass ? 1 : 0, enamel ? 1 : 0, shade ? 1 : 0);
      const keepStockSpec = warmGlass || m.metalness >= 0.15 || /^(kitchen_water_deep|toilet_mirror|toilet_seat_plastic_offwhite)$/.test(n);
      const leatherSpec = /^(boot_leather_|boot_welt_|wall_shotgun_walnut|toilet_soap)/.test(n);
      const intSpec = wallLog ? .021 : caseWood ? .014 : iron ? .052
        : enamel ? 0.056
        : (furnitureWood && !matteWood) ? 0.034
        : keepStockSpec ? -1
        : leatherSpec ? 0.018
        : 0.008;
      const uIntSurf = new THREE.Vector4(
        (iron || hardware || enamel || stone) ? 1 : 0,
        stone ? 0.81 : (iron || hardware || enamel ? rough : furnitureWood ? (matteWood || caseWood ? 0.61 : 0.54) : stumpEnd ? 0.72 : -1),
        intSpec,
        sinkFinish ? 1 : 0
      );
      const uIntEmit = new THREE.Vector4(
        emitter ? emitterGain : 0,
        isWallLampPart ? 1 : layer === 'entry_porch_lamp' && warmGlass ? -1 : 0,
        n === 'stove_embers_glow' ? 1 : 0,
        warmGlass ? 1 : n === 'wall_lamp_candle_wax' ? -1 : n === 'wall_lamp_brass' ? -2 : 0
      );
      const uIntPeak = (cloth || n.startsWith('kitchen_enamel_')) ? 1.38 : 2.75;
      const uFlameP = new THREE.Vector2(
        n === 'stove_fire_outer' ? 0.38 : n === 'stove_fire_mid' ? 0.64 : 0.84,
        n === 'stove_fire_core' ? 1.65 : 0.0
      );
      extend(m, progKey, sh => {
        Object.assign(sh.uniforms, uniforms);
        sh.uniforms.uIntA = { value: uIntA };
        sh.uniforms.uIntB = { value: uIntB };
        sh.uniforms.uIntSurf = { value: uIntSurf };
        sh.uniforms.uFinish = { value: new THREE.Vector4(ladder?1:0, bookCover?1:0, furnitureWood?1:0,
          n === 'kitchen_enamel_navy' ? 2 : n === 'kitchen_enamel_white' ? 1 : 0) };
        sh.uniforms.uIntEmit = { value: uIntEmit };
        sh.uniforms.uIntPeak = { value: uIntPeak };
        sh.uniforms.uCaseBounce = { value: cabinetDoor ? 1.55 : caseWood ? 1 : bookCover ? .85 : 0 };
        sh.uniforms.uFlameP = { value: uFlameP };
        let f = interiorLookup + `
uniform vec4 uIntA, uIntB, uIntSurf, uIntEmit, uFinish;
uniform float uIntPeak, uWallPower, uCaseBounce;
uniform vec2 uFlameP;
float boxMask(vec3 p, vec3 bmin, vec3 bmax, float feather) {
  vec3 lo = smoothstep(bmin - feather, bmin + feather, p);
  vec3 hi = 1.0 - smoothstep(bmax - feather, bmax + feather, p);
  return lo.x * lo.y * lo.z * hi.x * hi.y * hi.z;
}
float roomCavityAO(vec3 p, vec3 wN) {
  // Architectural wall-floor / wall-ceiling / corner ambient occlusion (0 extra samplers).
  float wx = smoothstep(0.0, 0.30, 1.74 - abs(p.x));
  float wz = smoothstep(0.0, 0.30, 1.74 - abs(p.z));
  float corner = mix(0.68, 1.0, max(wx, wz));
  float floorD = p.y < 2.20 ? smoothstep(0.0, 0.24, p.y - 0.16) : smoothstep(0.0, 0.24, p.y - 2.24);
  float ceilD = p.y < 2.20 ? smoothstep(0.0, 0.26, 2.20 - p.y) : smoothstep(0.0, 0.28, (4.20 - 0.72 * abs(p.x)) - p.y);
  float wallProximity = 1.0 - min(wx, wz);
  float edgeAO = mix(1.0, 0.72, wallProximity * (1.0 - min(floorD, ceilD)));
  float partZ = (p.y < 2.20 && p.x < 0.67) ? (1.0 - smoothstep(0.0, 0.22, abs(p.z - 0.775))) : 0.0;
  float partX = (p.y < 2.20 && p.z > 0.775) ? (1.0 - smoothstep(0.0, 0.22, abs(p.x + 0.575))) : 0.0;
  float partAO = 1.0 - 0.22 * max(partZ, partX) * (1.0 - min(floorD, ceilD) * 0.65);
  // Deepen cabinet, wardrobe, dry-sink and washstand cavities so open doors cast rich contrast.
  float livCab = boxMask(p, vec3(-1.76, 0.18, -0.54), vec3(-1.34, 2.12, 0.75), 0.06)
    * mix(1.0, 0.52, smoothstep(-1.66, -1.36, p.x));
  float loftCab = boxMask(p, vec3(-1.76, 2.22, -1.65), vec3(-1.34, 3.60, 1.65), 0.06)
    * mix(1.0, 0.55, smoothstep(-1.66, -1.36, p.x));
  float drySink = boxMask(p, vec3(1.22, 0.16, -0.52), vec3(1.76, 0.94, 0.55), 0.06)
    * mix(0.55, 1.0, smoothstep(1.26, 1.64, p.x));
  float washCab = boxMask(p, vec3(-1.76, 0.16, 1.24), vec3(-0.56, 0.96, 1.76), 0.06);
  float cavity = max(max(livCab, loftCab), max(drySink, washCab));
  float cabAO = mix(1.0, 0.26, cavity);
  float downFaceAO = mix(1.0, 0.84, 1.0 - smoothstep(-0.85, -0.2, wN.y));
  return clamp(corner * edgeAO * partAO * cabAO * downFaceAO, 0.22, 1.0);
}
` + sh.fragmentShader;
        f=f.replace('float rOut =', `vec3 inWorldN = normalize(inverseTransformDirection(normal, viewMatrix));
          float rOut =`);
        const roomPassLine = 'if ( rIn > 0.0 && uRoomK.y > 0.5 ) directLight.color *= rU * roomPass( rL, rD, rLR, rCa, rCb );';
        const shadowHook = `${roomPassLine}
          if (dot(directLight.color, directLight.color) > 1e-6 && dot(inWorldN, rL - rP) > 0.0) {
            directLight.color*=interiorLampVisibility(rP,inWorldN,rL);
            if(distance(rL,uInteriorSlots[0].xyz)<.03) {
              if (uIntA.x > 0.5) directLight.color*=.28;
              if (uIntA.y > 0.5 && rP.y>.42 && rP.z< -1.18) directLight.color*=.036;
            }
          }
          if(rL.y>1.80 && max(abs(rL.x),abs(rL.z))<1.8)
            directLight.color*=mix(vec3(1.),vec3(1.06,.94,.78),inK);
          if(uIntA.z > 0.5 && rL.y>1.8 && max(abs(rL.x),abs(rL.z))<1.8) directLight.color*=1.-.19*inK*uCamIn;
          // Pendants throw light down. The clear loft cage spreads it over the bed and rafters.
          if(abs(rL.x-1.12)<.025 && abs(rL.y-1.95)<.025){
            float cone=smoothstep(-.04,.58,normalize(rL-rP).y);
            directLight.color*=mix(1.,mix(.62,1.18,cone),inK);
            if(uFinish.w>.5 && dot(inWorldN,rL-rP)>0.){
              // Project the reflected view onto the lit underside of the enamel shade.
              vec3 ray=inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
              vec2 disc=rP.xz-rL.xz+ray.xz*((rL.y-rP.y)/max(.02,ray.y));
              float feather=uFinish.w>1.5?.055:.13;
              float shadeDisc=1.-smoothstep(.12-feather,.12+feather,length(disc));
              reflectedLight.directSpecular+=directLight.color*cone*shadeDisc*step(.02,ray.y)*.074;
            }
          }
          if(abs(rL.x+.35)<.025 && abs(rL.y-3.72)<.025){
            float upward=(rP.y-rL.y)/max(.001,length(rP-rL));
            directLight.color*=1.-.57*smoothstep(.05,.82,upward);
          }
          if(distance(rL,vec3(-1.38,1.70,-.60))<.03)
            directLight.color*=mix(vec3(1.),vec3(1.78,1.65,1.48),inK*smoothstep(.18,.85,length(rL-rP)));`;
        if (f.includes(roomPassLine)) f = f.replace(roomPassLine, shadowHook);
        else f = f.replace('rL = lightW( pointLight.position );', 'rL = lightW( pointLight.position );\n' + shadowHook);
        // Add directional entry light to the room's indirect sky bounce.
        f=f.replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
          float entryTransmission(vec3 p,vec3 toSky){
            if(uWallDoor.x<=0. || p.z>=1.8 || toSky.z<=.001) return 0.;
            vec3 jamb=p+toSky*((1.79-p.z)/toSky.z);
            vec3 outer=p+toSky*((2.02-p.z)/toSky.z);
            float aperture=uWallDoor.x*doorRect(jamb)*doorRect(outer);
            float connection=roomV(12+int(roomId(p)));
            return aperture*roomPass(jamb,p-jamb,2.,vec4(0.,0.,connection,0.),vec2(0.));
          }`);
        f='uniform vec3 uEntrySky;\nuniform float uStovePower;\n'+f;
        f=f.replace('uWood * inK','uWood * inK * .50')
          .replace('getDirectionalLightInfo( directionalLight, directLight );',
            `getDirectionalLightInfo( directionalLight, directLight );
            if(inK>0.) directLight.color*=mix(1.,entryTransmission(rP,inverseTransformDirection(directLight.direction,viewMatrix)),inK);`)
          .replace('float inF = mix(1.0, uIndoor, inK);',
            `float rCavAO = inK > 0.001 ? roomCavityAO(rP, inWorldN) : 1.0;
          float inF = mix(1.0, max(.018, .30*uIndoor) * mix(0.20, 1.0, rCavAO), inK);`)
          .replace('int fk =', `if(inK>0. && rP.z<1.85){
            // Direct doorway daylight + cool northern hallway sky bounce, strictly gated by door opening & room transmission.
            if(uWallDoor.x>0.){
              vec3 skyPoint=vec3(0.,1.75,2.65), ray=rP-skyPoint;
              float entry=entryTransmission(rP,-ray);
              vec3 toSky=normalize(mat3(viewMatrix)*(-ray));
              reflectedLight.indirectDiffuse+=uEntrySky*material.diffuseColor*inK*rU*entry
                *max(0.,dot(normal,toSky))/(1.+.55*dot(ray,ray));
              float hallReach = rP.y < 2.22
                ? smoothstep(1.35, -1.55, rP.x) * smoothstep(-1.65, 1.45, rP.z) * (0.45 + 0.55 * max(0.0, dot(inWorldN, normalize(vec3(0.55, 0.35, 0.75)))))
                : smoothstep(-0.35, 1.15, rP.x) * smoothstep(-0.40, 1.55, rP.z) * 0.42;
              reflectedLight.indirectDiffuse += uEntrySky * vec3(0.72, 0.86, 1.08) * material.diffuseColor
                * inK * uCamIn * rCavAO * entry * hallReach * 0.16;
            }
            // Broad warm hearth-floor & lower-wall bounce driven by stove power.
            if (uStovePower > 0.02 && rP.y < 2.22) {
              vec3 hearthC = vec3(1.22, 0.42, -0.92);
              vec3 hVec = hearthC - rP;
              float hD2 = dot(hVec, hVec);
              float hWrap = 0.35 + 0.65 * max(0.0, dot(inWorldN, normalize(hVec + vec3(1e-4))));
              reflectedLight.indirectDiffuse += material.diffuseColor * vec3(0.19, 0.078, 0.029)
                * inK * uCamIn * rCavAO * min(2.2, uStovePower) * hWrap / (0.60 + 1.15 * hD2);
            }
            // Soft attic loft warm ceiling/rafter bounce driven strictly by active loft light energy (zero phantom glow when unlit).
            if (rP.y >= 2.15) {
              float loftLit = clamp(uFillR[1][1] + uFillR[1][2], 0.0, 1.3);
              vec3 loftCenter = vec3(-0.15, 3.35, -0.55);
              vec3 lVec = loftCenter - rP;
              float lWrap = 0.42 + 0.58 * max(0.0, dot(inWorldN, normalize(lVec + vec3(1e-4))));
              reflectedLight.indirectDiffuse += material.diffuseColor * vec3(0.145, 0.098, 0.063)
                * inK * uCamIn * mix(0.36, 1.0, rCavAO) * loftLit * lWrap / (0.85 + 0.40 * dot(lVec, lVec));
            }
          }
          int fk =`);
        // Reflected light from the desk and wall. Limit it to the actual lamp's room and source power.
        f=f.replace('int fk =', `if(uWallPower>0. && roomId(rP)<.5) {
            ${floorReturn}
            vec3 deskDelta=rP-vec3(-1.32,.90,-1.03);
            float bounce=inK*rCavAO*rU*uWallPower/(1.+2.6*dot(deskDelta,deskDelta));
            reflectedLight.indirectDiffuse+=vec3(.35,.206,.102)*bounce*material.diffuseColor;
          }
          int fk =`);
        // Lamp radiosity follows room transmission & physical cavity AO so cabinets and corners hold real depth.
        f=f.replace('int fk =', `if(uCaseBounce>0. && inK>0.){
          int room = int(roomId(rP));
          float lit = uFillR[room/3][room%3];
          float shadow = 1.-smoothstep(.012,.13,reflectedLight.directDiffuse.r);
          // Return diffuse light through the grain and baked AO. Keep closed cavities dark.
          reflectedLight.indirectDiffuse += material.diffuseColor * vec3(.26,.178,.117)
            * (inK * lit * shadow * rU * rCavAO * uCaseBounce);
          // Broad, worn timber at grazing incidence, including the wall behind the ladder.
          if(uCaseBounce>=1.) reflectedLight.directSpecular *= mix(1.,.25/(1.+7.*reflectedLight.directSpecular.r),inK);
        }
        int fk =`);
        f=f.replace('uFill * (inK * rU', `mix(uFill,
          mix(vec3(.034,.024,.016), mix(vec3(.020,.018,.016), vec3(.044,.036,.026), uIntSurf.w), smoothstep(.02,.18,uIndoor)),uCamIn) * (inK * mix(0.16, 1.0, rCavAO) * rU`);
        f=f.replace('int fk =', `{
          float downFace=1.-smoothstep(-0.78,-0.35,inNy);
          float joistSide=(1.-smoothstep(-0.10,0.22,inNy))*(1.-smoothstep(2.20,2.24,rP.y));
          float parlourCeil=inK*rCavAO*max(downFace,joistSide)
            *smoothstep(2.12,2.18,rP.y)*(1.-smoothstep(2.38,2.48,rP.y))
            *(1.-smoothstep(0.66,0.78,rP.x))*(1.-smoothstep(0.78,0.92,rP.z));
          if(parlourCeil>0.001){
            float livingLit=clamp(uFillR[0][0],0.,1.);
            vec3 toWL=rP-vec3(-1.38,1.70,-0.60);
            float incident=smoothstep(.0,.05,reflectedLight.directDiffuse.r);
            float wlFall=uWallPower*(.22+.78*incident)/(0.52+1.75*dot(toWL,toWL));
            reflectedLight.indirectDiffuse+=material.diffuseColor*parlourCeil*livingLit
              *(vec3(0.095,0.056,0.026)+vec3(0.24,0.13,0.052)*wlFall);
          }
          if(uFinish.x>.5){
            vec3 toWall=vec3(1.72,1.26,.45)-rP;
            float wrap=.38+.62*max(0.,dot(inWorldN,normalize(toWall+vec3(.0001))));
            float lit=uFillR[0][1]*(1.-smoothstep(2.12,2.39,rP.y))+uFillR[1][2]*smoothstep(2.12,2.39,rP.y);
            reflectedLight.indirectDiffuse+=material.diffuseColor*inK*rCavAO*rU*lit*wrap
              *vec3(.46,.29,.16)/(1.+.44*dot(toWall,toWall));
          }
          if(uFinish.y>.5){
            float cut=max(abs(inWorldN.x),abs(inWorldN.y));
            float gap=smoothstep(-1.71,-1.50,rP.z);
            float lit=max(.48*uFillR[0][0],uWallPower);
            // The spine atlas is almost black where stretched across the sides.
            // Use a diffuse paper lining at the exposed cut, retaining the spine.
            float leaf=sin(2140.*rP.y)*(1.-smoothstep(1.,3.,fwidth(2140.*rP.y)));
            vec3 lining=vec3(.36,.24,.15)*(.94+.06*leaf)*smoothstep(.48,.88,cut);
            vec3 paper=max(sqrt(max(material.diffuseColor,vec3(0.))),lining);
            reflectedLight.indirectDiffuse+=paper*inK*sqrt(rCavAO)*rU
              *lit*vec3(.101,.070,.050)*(.06+.94*cut)*(.43+.57*gap);
          }
          if(uIntA.z > 0.5) {
            reflectedLight.indirectDiffuse+=inK*uCamIn*rU*vec3(.032,.029,.027)*material.diffuseColor
              /(1.+2.*dot(rP-uInteriorSlots[0].xyz,rP-uInteriorSlots[0].xyz));
          }
          if(uIntA.w > 0.5) {
            vec3 fuelOffset=rP-vec3(1.32,.16,-1.23);
            reflectedLight.indirectDiffuse+=inK*uCamIn*rU*min(2.,uStovePower)*vec3(.19,.087,.035)
              *material.diffuseColor/(1.+6.*dot(fuelOffset,fuelOffset));
          } }
          int fk =`);
        let detail='';
        if(boards) {
          sh.uniforms.uIndoorGrain={value:wood.nor_gl};
          f='uniform sampler2D uIndoorGrain;\n'+f;
          detail=`vec2 uvWood=abs(inNy)>.55?vInP.xz:vec2(vInP.x+vInP.z,vInP.y);
            vec2 pores=texture2D(uIndoorGrain,uvWood*vec2(.8,1.6)).xy-.5;
            vec3 grainN=mat3(viewMatrix)*(abs(inNy)>.55?vec3(pores.x,0.,pores.y):vec3(pores.x,pores.y,pores.x));
            normal=normalize(normal+inK*1.48*(grainN-normal*dot(normal,grainN)));
            float overhead = smoothstep(2.45,2.75,vInP.y);
            roughnessFactor=mix(roughnessFactor,clamp(.355+.45*pores.y,.23,.59)+.16*overhead,inK);`;
        } else if(cloth) {
          if (mergedCloth) {
            sh.vertexShader='attribute float clothRole; varying float vClothRole;\n'+sh.vertexShader
              .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClothRole=clothRole;');
            f='varying float vClothRole;\n'+f;
          }
          // The simulated bedding has metric UVs. World projection pinches into
          // broad wavy bands as the cloth turns over a vertical edge.
          detail=`vec2 textile=${mergedCloth?'vMapUv / 5.72':'vec2(vInP.x+.36*vInP.y,vInP.z+.62*vInP.y)'};
            vec2 thread=textile*${mergedCloth?'vec2(4380.,4910.)':'vec2(1500.,1740.)'};
            vec2 weave=sin(thread)*(1.-smoothstep(vec2(1.),vec2(3.14),fwidth(thread)));
            vec3 warp=mat3(viewMatrix)*vec3(1.,0.,0.);
            warp-=normal*dot(warp,normal);
            warp*=inversesqrt(max(.001,dot(warp,warp)));
            vec3 weft=cross(normal,warp);
            // Soft linen fold & diamond-quilt stitch micro-relief (0 extra samplers).
            float drapeWave=sin(vInP.x*22.0+vInP.z*14.0+sin(vInP.y*9.0))*0.55;
            normal=normalize(normal+inK*(.16*(warp*weave.x+weft*weave.y)+.055*warp*drapeWave));
            float slub=sin(212.*textile.x+sin(38.*textile.y))*sin(173.*textile.y);
            diffuseColor.rgb*=1.+inK*(.055*(weave.x+weave.y)+.030*slub);
            ${mergedCloth ? `float isQuilt = 1.0 - smoothstep(0.08, 0.25, abs(vClothRole - 0.5));
            if (isQuilt > 0.01) {
              // Follow the simulated panels through the rolled corners and vertical drop.
              vec2 qUV = vec2(vMapUv.x + vMapUv.y, vMapUv.x - vMapUv.y) * 1.85;
              vec2 qF = abs(fract(qUV) - 0.5);
              float distanceToThread = min(qF.x, qF.y);
              float stitch = 1.0 - smoothstep(0.0, 0.054, distanceToThread);
              float puff = smoothstep(0.0, 0.40, distanceToThread);
              float relief = puff - 0.16 * stitch;
              vec3 grad = vec3(dFdx(relief), dFdy(relief), 0.);
              normal = normalize(normal - inK * isQuilt * 0.54 * (grad - normal * dot(grad,normal)));
              diffuseColor.rgb *= mix(1.0, 0.89 + 0.15 * puff - 0.19 * stitch, isQuilt * inK);
            }` : ''}
            roughnessFactor=mix(roughnessFactor,${mergedCloth?'.88-.12*vClothRole':'.86'},inK);`;
        } else if(!flame) {
          sh.vertexShader='varying vec3 vJoinery;\n'+sh.vertexShader.replace('#include <begin_vertex>',
            '#include <begin_vertex>\nvJoinery=position;');
          f='varying vec3 vJoinery;\n'+f;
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
          detail=`float mottling=0.0;
            if (uIntSurf.x > 0.5) {
              vec3 patinaP=vInP*mix(16.,28.,uIntA.x);
              const mat3 rotatePatina=mat3(.80,.60,0., -.48,.64,.60, .36,-.48,.80);
              mottling=.68*patinaNoise(patinaP)+.32*patinaNoise(rotatePatina*patinaP*2.37+7.1);
              roughnessFactor=mix(roughnessFactor,clamp(uIntSurf.y-.09*uIntA.x+mix(.11,.17,uIntA.x)*mottling,.14,.86),inK);
              if (uIntB.x+uIntB.z > .5) {
                vec2 relief = vec2(dFdx(mottling),dFdy(mottling));
                vec3 slope = vec3(relief,0.) * mix(.30,.105,uIntB.z);
                normal = normalize(normal-inK*(slope-normal*dot(slope,normal)));
              }
              if (uIntB.x > 0.5) diffuseColor.rgb*=1.+mix(.26,.13,uIntA.x)*inK*mottling;
            } else if (uIntSurf.y >= 0.0) {
              roughnessFactor=mix(roughnessFactor,uIntSurf.y,inK);
              if(uFinish.z>.5){
                float top=smoothstep(.6,.96,inNy);
                float lip=1.-smoothstep(.018,.14,abs(vJoinery.x+1.12));
                float hand=boxMask(vJoinery,vec3(-1.40,.86,-1.69),vec3(-1.10,1.03,-.53),.055)*lip;
                float back=boxMask(vJoinery,vec3(-.80,.77,-1.32),vec3(-.70,1.14,-.90),.05);
                float cup=1.-smoothstep(.002,.015,abs(length(vJoinery.xz-vec2(-1.32,-.83))-.043));
                float touch=max(max(hand,back),max(.47*top,cup*top));
                float patina=patinaNoise(vJoinery*vec3(17.,8.,4.));
                roughnessFactor=clamp(roughnessFactor+.048+.08*patina-.24*touch,.27,.79);
                diffuseColor.rgb*=1.-.068*touch;
              }
            }`;
        }
        const specBump = boards
          ? '\nmaterial.specularColor=mix(material.specularColor,vec3(mix(.039,.018,overhead)),inK);'
          : cloth
            ? '\nmaterial.specularColor=mix(material.specularColor,vec3(.011),inK);'
            : (!flame ? `\nif(uIntSurf.z>=0.0){
          vec3 targetSpec=uIntB.x>0.5?max(material.specularColor,vec3(uIntSurf.z)):mix(vec3(uIntSurf.z),material.specularColor,smoothstep(0.05,0.25,metalnessFactor));
          material.specularColor=mix(material.specularColor,targetSpec,inK);
        }` : '');
        f=f.replace('if (metalnessFactor < 0.08 && roughnessFactor > 0.72) material.specularColor *= mix(1.0, 0.12, inK);', '')
          .replace('#include <lights_physical_fragment>',detail+'\n#include <lights_physical_fragment>'+specBump+
          (!boards && !cloth && !flame ? '\nif(uIntEmit.w>0.5) totalEmissiveRadiance*=mix(vec3(1.),vec3(1.85,1.18,.62),inK);' : ''));
        const fill='reflectedLight.indirectSpecular *= inF;';
        if(boards) {
          f=f.replace(fill, fill+`
            float soffit=inK*overhead*(1.-smoothstep(-.75,-.15,inNy));
            // Aged overhead boards scatter the close bulb's hotspot.
            reflectedLight.directDiffuse *= mix(vec3(1.),vec3(.78,.69,.58),soffit);
            reflectedLight.directSpecular *= 1.-.5*soffit;`);
        }
        if(cloth) {
          f=f.replace(fill,`float roomLit=uFillR[int(roomId(rP))/3][int(roomId(rP))%3];
          reflectedLight.indirectSpecular *= max(inF, inK*roomLit*.30);
          float grazing=pow(1.-clamp(dot(normal,geometryViewDir),0.,1.),3.);
          reflectedLight.indirectSpecular+=inK*grazing*${mergedCloth?'(.14+.18*vClothRole)':'.20'}*sqrt(max(material.diffuseColor,vec3(0.)))*
            (reflectedLight.directDiffuse+reflectedLight.indirectDiffuse);`);
        } else if(!boards && !flame) {
          f=f.replace(fill,`if(uIntB.z>0.5){
            float roomLit=uFillR[int(roomId(rP))/3][int(roomId(rP))%3];
            reflectedLight.indirectSpecular *= max(inF, inK*roomLit*.30);
            if(uFinish.w>.5){
              // The dark enamel dipper and dish rims catch a broad return from the wood wall.
              vec3 reflected=inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
              float edge=pow(1.-clamp(abs(dot(normal,geometryViewDir)),0.,1.),2.);
              float wall=.22+.78*max(0.,dot(reflected,normalize(vec3(.74,.24,-.63))));
              float depth=1.-smoothstep(.05,.78,abs(rP.z+1.66));
              reflectedLight.indirectSpecular+=inK*rCavAO*rU*roomLit*depth*vec3(.058,.039,.027)
                *(.16+.84*wall)*(.30+1.28*edge);
            }
          } else { reflectedLight.indirectSpecular *= inF; }`);
          f=f.replace('int fk =', `if(uIntB.x > 0.5) {
            vec3 bounceDelta=vec3(1.39,.18,-.91)-rP;
            float bouncePower=mix(1.,.45,uIntA.x)*inK*min(uStovePower,3.)/(1.+7.*dot(bounceDelta,bounceDelta));
            vec3 bounceDir=normalize(mat3(viewMatrix)*bounceDelta+vec3(1e-5));
            float wrap=max(0.,dot(normal,bounceDir));
            float rim=pow(1.-max(0.,dot(normal,geometryViewDir)),2.);
            vec3 wallDelta=vec3(1.37,1.28,-1.70)-rP;
            float wallEnergy=max(.35*uFillR[0][1],min(uStovePower,2.)*.52);
            float backscatter=inK*rCavAO*rU*wallEnergy*(1.-uIntA.x)/(1.+4.*dot(wallDelta,wallDelta));
            vec3 rayW=inverseTransformDirection(reflect(-geometryViewDir,normal),viewMatrix);
            float wrapWall=.28+.72*max(0.,dot(rayW,normalize(wallDelta+vec3(.0001))));
            reflectedLight.indirectSpecular+=vec3(.107,.067,.041)*backscatter*wrapWall*(.19+.81*rim);
            reflectedLight.indirectDiffuse+=vec3(.085,.043,.019)*bouncePower*wrap*material.diffuseColor;
            float floorReflection=pow(max(0.,dot(reflect(-geometryViewDir,normal),bounceDir)),4.);
            reflectedLight.indirectSpecular+=vec3(.25,.105,.038)*bouncePower*wrap*rim*(1.+floorReflection);
            vec3 farFloor=normalize(mat3(viewMatrix)*(vec3(.82,.18,-.38)-rP));
            float lobe=pow(max(0.,dot(normal,normalize(farFloor+geometryViewDir))),4.);
            vec3 patina=clamp(9.*diffuseColor.rgb,vec3(.09),vec3(1.));
            vec2 castingUV=(abs(inNy)>.6?rP.xz:vec2(rP.x+rP.z,rP.y))*730.;
            vec3 hash=fract(floor(castingUV).xyx*vec3(.1031,.1030,.0973));
            hash+=dot(hash,hash.yzx+33.33);
            float grit=fract((hash.x+hash.y)*hash.z)-.5;
            patina*=1.+grit*(1.-smoothstep(.7,1.8,length(fwidth(castingUV))));
            reflectedLight.indirectSpecular+=vec3(.107,.076,.055)*bouncePower*(.22+lobe+.52*rim)*(.78+.10*mottling)*patina;
          }
          if(uIntB.y > 0.5) {
            vec3 d=vec3(1.14,.27,-.86)-rP;
            float incident=inK*min(2.,uStovePower)*(1.-smoothstep(.55,1.05,length(d)));
            vec3 incoming=normalize(mat3(viewMatrix)*d);
            float facing=max(0.,dot(normal,incoming));
            float glint=pow(max(0.,dot(normal,normalize(incoming+geometryViewDir))),12.);
            reflectedLight.indirectSpecular+=vec3(.32,.175,.063)*incident*(.12*facing+.88*glint);
          }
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
          totalEmissiveRadiance+=mix(vec3(.75,.075,.004),vec3(2.6,.92,.15),hot)
            *uFlameP.x*uCamIn*clamp(totalEmissiveRadiance.r*3.,0.,1.);
          diffuseColor.a*=.22+.73*hot;`)
          .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
            // Emitting gas does not have a bright, diffusely lit face.
            reflectedLight.directDiffuse*=0.035;
            reflectedLight.directSpecular*=0.02;`)
          .replace('#include <opaque_fragment>',
            `outgoingLight+=(uFlameP.y+uIntEmit.x*inK)*totalEmissiveRadiance;\n#include <opaque_fragment>`);
        } else {
          f=f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
            if(uIntEmit.z>0.5){ reflectedLight.directDiffuse*=.065; reflectedLight.directSpecular*=.025; }`);
          f=f.replace('#include <opaque_fragment>', `if(uIntEmit.z>0.5){
            outgoingLight+=vec3(2.7,1.3,.68)*diffuseColor.rgb*min(2.,uStovePower)*(.68+.32*sin(106.*rP.x)*sin(94.*rP.z));
          }
          if(uIntEmit.x>0.0){
            vec3 emitTint=mix(vec3(1.),vec3(1.0,0.72,0.36),uIntEmit.y);
            outgoingLight+=uIntEmit.x*totalEmissiveRadiance*emitTint*inK;
          } else {
            // Emission uses the actual switch-driven glass radiance. No ambient glow when power is off.
            if(uIntEmit.y<-.5){
              // Scattering on the chimney around the actual wick, powered by the porch switch.
              float height = (vInP.y-1.84)*29.;
              float centre = abs(dot(normal,normalize(vViewPosition)));
              outgoingLight += totalEmissiveRadiance * vec3(16.,13.,8.) * exp(-height*height) * centre;
            } else if(uIntEmit.w>.5 && uIntEmit.y>.5){
              // Amber chimney. Grazing rays cross more glass, clear centre reveals the wick.
              float edge = pow(1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.),2.);
              float dy = (vInP.y-1.705)*22.;
              float lit = clamp(uWallPower,0.,1.);
              float core = exp(-dy*dy);
              diffuseColor.a = .14+.32*edge+.075*lit*core;
              outgoingLight *= vec3(.6,.32,.13);
              outgoingLight += totalEmissiveRadiance*vec3(13.,6.2,1.85)*(.44+core+.67*edge);
            } else if(uIntEmit.w < -1.5){
              float rim = min(abs(vInP.y-1.594),abs(vInP.y-1.579));
              float lip = 1.-smoothstep(.0006,.0024,rim);
              float falloff = exp(-12.*abs(vInP.y-1.68));
              outgoingLight *= .68+.55*lip;
              outgoingLight += uWallPower*vec3(.59,.255,.057)*falloff*(.18+lip);
            } else if(uIntEmit.w<-.5){
              float hotWax=smoothstep(1.61,1.70,vInP.y);
              outgoingLight=outgoingLight*mix(vec3(1.),vec3(.62,.25,.065),min(1.,uWallPower))
                +uWallPower*vec3(1.34,.55,.11)*(.38+hotWax*hotWax);
            }
            float litGrade=inK*uCamIn*clamp(uFillR[fk / 3][fk - fk / 3 * 3],0.,1.);
            outgoingLight*=mix(vec3(1.),vec3(.96,.94,.90),litGrade);
            float peak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
            outgoingLight*=mix(1.,min(1.,uIntPeak/max(peak,.001)),inK*uCamIn);
          }
          if(uIntB.w>0.5){
            float enamelPeak=max(outgoingLight.r,max(outgoingLight.g,outgoingLight.b));
            outgoingLight*=mix(vec3(1.),vec3(1.,.94,.86)/(1.+enamelPeak/1.35),inK*uCamIn);
          }
          #include <opaque_fragment>`);
        }
        // Opaque HDR alpha carries the share of diffuse light available to
        // contact AO. Preserve coverage for glass and other blended materials.
        sh.fragmentShader=f.replace('#include <opaque_fragment>',`#include <opaque_fragment>
          #ifdef OPAQUE
            vec3 bounceRGB = reflectedLight.indirectDiffuse;
            vec3 litRGB = bounceRGB + reflectedLight.directDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular + totalEmissiveRadiance;
            float indirectShare = dot(bounceRGB,vec3(.3333)) / max(.0001,dot(litRGB,vec3(.3333)));
            gl_FragColor.a = clamp(indirectShare,0.,1.);
            #ifdef USE_COLOR
              gl_FragColor.a *= smoothstep(.18,.92,vColor.r);
            #endif
          #endif`);
      });
    }
  });
  // Also connect character meshes to multi-light interior shadows + HQ wrapped-diffuse skin SSS & anisotropic hair sheen (0 extra samplers).
  if (people) {
    for (const { root } of people.values()) {
      // The reading book shares this untextured paper. Isolate only the clerk's notebook.
      const notebook = root?.getObjectByName('Notebook');
      if (notebook?.material?.name === 'M_BookPages') {
        const paper = notebook.material;
        notebook.material = paper.clone();
        notebook.material.onBeforeCompile = paper.onBeforeCompile;
        notebook.material.customProgramCacheKey = paper.customProgramCacheKey;
        notebook.material.color.multiplyScalar(.82);
      }
      root?.traverse(o => {
        if (!o.isMesh) return;
        for (const m of [].concat(o.material)) {
          if (done.has(m) || !m.isMeshStandardMaterial || !m.customProgramCacheKey().startsWith('indoor')) continue;
          done.add(m);
          const maleFace = m.name === 'MI_Superhero_Male';
          const isSkin = m.name === 'MI_Superhero_Female' || m.name === 'MI_Regular_Male' || maleFace;
          const boots = m.name === 'MI_Peasant_Boots';
          const isHair = /^MI_Clerk_Hair/.test(m.name);
          const tailoring = /^MI_Peasant/.test(m.name) && !!m.roughnessMap;
          if (tailoring && !boots) {
            m.roughness = .88;
            if (m.normalMap) m.normalScale.multiplyScalar(1.26);
          }
          const key = o === notebook ? 'interior-notebook' : boots ? 'interior-boots' : isSkin ? 'interior-actor-skin' : isHair ? 'interior-actor-hair' : 'interior-actor';
          extend(m, key, sh => {
            Object.assign(sh.uniforms, uniforms);
            let f = interiorLookup + '\nuniform float uWallPower;\n' + sh.fragmentShader;
            if (boots) {
              // Bind-space Z distinguishes the toe box from heel and calf as the foot turns.
              sh.vertexShader = 'varying float vToe;\n' + sh.vertexShader.replace('#include <begin_vertex>',
                '#include <begin_vertex>\nvToe=smoothstep(.035,.147,position.z)*(1.-smoothstep(.07,.12,position.y));');
              f = 'varying float vToe;\n' + f.replace('#include <roughnessmap_fragment>',
                '#include <roughnessmap_fragment>\nroughnessFactor*=1.-.24*vToe;');
            }
            if (o === notebook) {
              sh.vertexShader = 'varying vec3 vPage;\n' + sh.vertexShader.replace('#include <begin_vertex>',
                '#include <begin_vertex>\nvPage=position;');
              f = 'varying vec3 vPage;\n' + f.replace('#include <color_fragment>', `#include <color_fragment>
                // Local metres, with ruled rows and broken pen strokes filtered at a distance.
                vec2 page = (vPage.xz-vec2(-.10,.085))/vec2(.30,.21);
                float row = page.y*16.;
                float aa = max(.025,.5*fwidth(row));
                float rule = 1.-smoothstep(.018,.055+aa,abs(fract(row+.5)-.5));
                float x = page.x*143.+floor(row)*3.7;
                float line = .32+.10*sin(x)+.046*sin(x*2.4);
                float pen = 1.-smoothstep(.035,.12+aa,abs(fract(row)-line));
                float words = smoothstep(-.52,.18,sin(.29*x)+.56*cos(.52*x));
                float margin = min(min(page.x,1.-page.x),min(page.y,1.-page.y));
                float sheet = step(.790,vPage.y)*smoothstep(.04,.07,margin)*(1.-smoothstep(.38,.83,aa));
                diffuseColor.rgb *= 1.-sheet*(.23*rule+.43*pen*words*step(.43,page.y));`);
            }
            f = f.replace('float rOut =', `vec3 inWorldN = normalize(inverseTransformDirection(normal, viewMatrix));
              float rOut =`);
            f = f.replace('rL = lightW( pointLight.position );', `rL = lightW( pointLight.position );
              if (inK > 0.01) directLight.color *= mix(1.0, interiorLampVisibility(rP, inWorldN, rL), inK);
              if(distance(rL,vec3(-1.38,1.70,-.60))<.03)
                directLight.color*=mix(vec3(1.),vec3(1.52,1.35,1.15),inK);
              if (rL.y > 1.80 && max(abs(rL.x), abs(rL.z)) < 1.8)
                directLight.color *= mix(vec3(1.0), vec3(1.06, 0.94, 0.78), inK);`);
            if (isSkin) {
              sh.uniforms.uSkinTint = { value: maleFace ? new THREE.Vector3(1.035,.981,.956) : new THREE.Vector3(1,1,1) };
              f='uniform vec3 uSkinTint;\n'+f.replace('#include <color_fragment>',
                '#include <color_fragment>\ndiffuseColor.rgb*=mix(vec3(1.),uSkinTint,smoothstep(.015,.155,diffuseColor.r));');
              // Directional wrapped-diffuse subsurface scattering driven by actual point-light direction (0 extra samplers)
              f = f.replace('float rOut =', `vec3 hqSkinSss = vec3(0.0);
              float rOut =`);
              f = f.replace('if (rL.y > 1.80 && max(abs(rL.x), abs(rL.z)) < 1.8)\n                directLight.color *= mix(vec3(1.0), vec3(1.06, 0.94, 0.78), inK);',
                `if (rL.y > 1.80 && max(abs(rL.x), abs(rL.z)) < 1.8)
                  directLight.color *= mix(vec3(1.0), vec3(1.06, 0.94, 0.78), inK);
                { vec3 sL = normalize(rL - rP); float ndlRaw = dot(inWorldN, sL);
                  float wrapDiff = max(0.0, (ndlRaw + 0.45) / 1.45) - max(0.0, ndlRaw);
                  hqSkinSss += directLight.color * max(0.0, wrapDiff); }`);
              f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
                vec3 sssTint = vec3(0.95, 0.44, 0.28);
                reflectedLight.directDiffuse += material.diffuseColor * sssTint * min(hqSkinSss, vec3(0.55)) * 0.40;`);
            } else if (isHair) {
              // Deep dark-chestnut hair: strand-aligned narrow Kajiya-Kay silk highlight band + warm golden rim (zero milky wash!)
              f = f.replace('float rOut =', `vec3 hqHairSpec = vec3(0.0);
              vec3 hqHairV = normalize(cameraPosition - rP);
              vec3 hqHairT = normalize(vec3(0.0, 1.0, 0.0) - inWorldN * inWorldN.y + vec3(0.001, 0.0, 0.001));
              vec3 hqHairUp = normalize(hqHairT + inWorldN * 0.28);
              float rOut =`);
              f = f.replace('if (rL.y > 1.80 && max(abs(rL.x), abs(rL.z)) < 1.8)\n                directLight.color *= mix(vec3(1.0), vec3(1.06, 0.94, 0.78), inK);',
                `if (rL.y > 1.80 && max(abs(rL.x), abs(rL.z)) < 1.8)
                  directLight.color *= mix(vec3(1.0), vec3(1.06, 0.94, 0.78), inK);
                { vec3 hL = normalize(rL - rP); vec3 hH = normalize(hL + hqHairV);
                  float tdh = dot(hqHairUp, hH);
                  float sinTH = sqrt(max(0.0, 1.0 - tdh * tdh));
                  float ndlH = smoothstep(0.0, 0.5, dot(inWorldN, hL));
                  hqHairSpec += directLight.color * pow(sinTH, 72.0) * ndlH; }`);
              f = f.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
                material.specularColor = vec3(0.010, 0.006, 0.004);
                material.specularF90 = 0.16;`);
              f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
                float hRim = pow(1.0 - max(0.0, dot(inWorldN, hqHairV)), 3.2);
                reflectedLight.directSpecular += vec3(0.55, 0.30, 0.14) * min(hqHairSpec, vec3(0.50)) * (0.14 + 0.22 * hRim);`);
            }
            f = f.replace('float inF = mix(1.0, uIndoor, inK);','float inF = mix(1.,.46*uIndoor,inK);')
              .replace('uFill * (inK * rU','uFill * .48 * (inK * rU')
              .replace('int fk =', `if(uWallPower>0. && roomId(rP)<.5){
                ${floorReturn}
                vec3 deskDelta = rP-vec3(-1.32,.90,-1.03);
                float wrap = .55+.45*max(0.,dot(inWorldN,normalize(-deskDelta+vec3(.0001))));
                reflectedLight.indirectDiffuse+=inK*rU*uWallPower*vec3(.53,.37,.22)*wrap
                  *material.diffuseColor/(1.+1.6*dot(deskDelta,deskDelta));
                // Grazing cloth fibres pick up the lit desk even on the shadow side of the vest.
                float fibre = smoothstep(.47,.79,roughnessFactor);
                float grazing = pow(1.-clamp(dot(normal,geometryViewDir),0.,1.),2.);
                reflectedLight.indirectSpecular += inK*rU*uWallPower*fibre*vec3(.039,.026,.014)
                  * (.23+.77*grazing)/(1.+dot(deskDelta,deskDelta));
              }
              int fk =`);
            sh.fragmentShader = f;
          });
        }
      });
    }
  }
}
export { installMaterials, loadHQTextures, installInteriorMaterials, patchLateOutdoor };

