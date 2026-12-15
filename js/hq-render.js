import * as THREE from 'three';
import { loadHQTextures, installMaterials, installInteriorMaterials, patchLateOutdoor } from './hq-materials.js';
import { makeInterior } from './hq-interior.js';
import { renderer, scene, camera, hemi } from './core.js';
import { skyDome, skyU, indoorU } from './time-of-day.js';
import { cover, roofWx, setRainNightLighting, wx } from './weather.js';
import { volfog, volDrawHDR } from './volfog.js';
import { makePorch, porchLookup } from './hq-porch.js';
import { createHQWorldAssets } from './hq-world-assets.js';
import { createLanternShadowSystem } from './hq-brook-lantern.js';

import { finishInteriorHalos } from './interact.js';

const MIRROR_LAYER = 12;
const clamp = THREE.MathUtils.clamp;
const smooth = THREE.MathUtils.smoothstep;

function makeSkyProbe(rainNight, twilight = { value: 0 }) {
  const cube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType });
  const eye = new THREE.CubeCamera(0.1, 10, cube), sky = new THREE.Scene();
  // Probe only the sky. Normalization leaves the 24-hour environment intensity
  // responsible for the lighting level, including the day-two night multiplier.
  const gain = { value: 1 };
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, toneMapped: false, depthWrite: false,
    uniforms: { ...skyU, uGain: gain, uRainNight: rainNight, uTwilight: twilight },
    vertexShader: `varying vec3 dir;
      void main(){ dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `varying vec3 dir; uniform vec3 uHor,uTop,uSunDir,uMoonDir,uSunCol;
      uniform float uSunUp,uNight,uGain,uRainNight,uTwilight; uniform vec4 uCloud;
      void main(){
        vec3 d=normalize(dir);
        vec3 c=mix(uHor,uTop,pow(max(d.y,0.0),0.55));
        float s=max(0.0,dot(d,uSunDir)), m=max(0.0,dot(d,uMoonDir));
        c+=uSunCol*uSunUp*(0.28*pow(s,8.0)+0.75*pow(s,100.0))*(1.0-0.75*uCloud.x);
        c+=vec3(0.13,0.18,0.24)*pow(m,25.0)*uNight;
        // Cool twilight blue zenith + gentle warm amber horizon glow for winter dusk IBL.
        float twZenith=smoothstep(0.02,0.65,d.y);
        float twHor=exp(-pow(max(d.y,0.0)*4.8,2.0))*pow(max(0.0,dot(normalize(vec3(d.x,0.0,d.z)),normalize(vec3(0.65,0.0,-0.76)))),2.5);
        c=mix(c, c*mix(vec3(0.95,0.92,1.12),vec3(0.76,0.88,1.22),twZenith), 0.72*uTwilight);
        c+=vec3(0.24,0.145,0.075)*twHor*uTwilight*(1.0-0.65*uNight);
        // A broad break in the cloud deck gives rounded wet timbers a grazing strip of sky.
        float opening=pow(max(0.0,dot(d,normalize(vec3(-0.75,0.32,-0.60)))),8.0);
        c+=vec3(0.026,0.029,0.034)*opening*uRainNight;
        c*=mix(0.065,1.0,smoothstep(-0.32,0.04,d.y));
        gl_FragColor=vec4(c*uGain,1.0);
      }`
  });
  sky.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target, last = [], lastAt = -Infinity;
  function update(now, force) {
    if (!force && now - lastAt < 1800) return;
    const signature = [...skyU.uHor.value.toArray(), ...skyU.uTop.value.toArray(),
      ...skyU.uSunDir.value.toArray(), ...skyU.uMoonDir.value.toArray(), skyU.uSunUp.value, skyU.uCloud.value.x, rainNight.value, twilight.value];
    lastAt = now;
    if (!force && signature.every((v, i) => Math.abs(v - last[i]) < (i < 6 ? 0.004 : 0.065))) return;
    gain.value = clamp(0.65 / Math.max(0.015, skyU.uHor.value.g), 0.8, 32);
    const dirty = renderer.shadowMap.needsUpdate;
    try {
      renderer.shadowMap.needsUpdate = false;
      eye.update(renderer, sky);
      target = pmrem.fromCubemap(cube.texture, target);
    } finally { renderer.shadowMap.needsUpdate = dirty; }
    last = signature;
    return true;
  }
  update(performance.now(), true);
  return { texture: target.texture, update };
}

function makeMirror({ model, ground, receivers, layers, toggles }) {
  const cam = new THREE.PerspectiveCamera();
  cam.layers.set(MIRROR_LAYER);
  const projection = new THREE.Matrix4();
  const uniforms = { uMirror: { value: null }, uMirrorProjection: { value: projection },
    uMirrorReady: { value: 0 }, uYardY: { value: ground.position.y } };
  const look = new THREE.Vector3(), plane = new THREE.Plane(), planePoint = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const yard = new THREE.Box3(new THREE.Vector3(-17, ground.position.y - 0.3, -17), new THREE.Vector3(17, ground.position.y + 0.3, 17));
  const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();
  const porch = layers.get('entry_porch_lamp')?.children.find(o => o.isPointLight);
  const door = toggles.get('door_wood');
  let target, lastPower = -1, lastDoor = -1, lastLanternPower = -1, lastFlash = 0, lastHemi = -1;
  const lastLanternPos = new THREE.Vector3(), lastProjection = new THREE.Matrix4();
  const lastEye = new THREE.Vector3(), lastRotation = new THREE.Quaternion();
  const savedDome = new THREE.Vector3();
  // An inclusion layer prevents both feedback and invisible particles/halos from
  // entering the reflection. Lights (including trackLight spares) keep their counts.
  skyDome.layers.enable(MIRROR_LAYER);
  scene.traverse(o => {
    if (o.isLight || (o.isInstancedMesh && /^(forest|nearTrunk)$/.test(o.name))) o.layers.enable(MIRROR_LAYER);
  });
  model.traverse(group => {
    if (!group.isGroup || !/^(roof|log_|door_wood|entry_porch_lamp|entry_floor|entry_wall|doghouse_frame|base_floor_interior|base_path_stone)/.test(group.name)) return;
    group.traverse(o => {
      if (o.isMesh && ![].concat(o.material).some(m => receivers.includes(m))) o.layers.enable(MIRROR_LAYER);
    });
  });
  layers.get('d2_block')?.traverse(o => { if (o.isMesh && !o.material.transparent) o.layers.enable(MIRROR_LAYER); });
  function draw(size, outdoors, tier, force, warm, lanternPower, lanternPos) {
    const y = ground.position.y;
    uniforms.uYardY.value = y;
    const wasActive = uniforms.uMirrorReady.value;
    uniforms.uMirrorReady.value = 0;
    if (tier >= 3 && !force) {
      if (target) { target.dispose(); target = null; uniforms.uMirror.value = null; }
      return;
    }
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!warm && (!outdoors || !model.visible || cover.uWet.value < 0.065 ||
        cover.uSnow.value > 0.85 || camera.position.y <= y || !frustum.intersectsBox(yard))) return;

    const scale = tier === 0 ? 0.38 : tier === 1 ? 0.28 : 0.20;
    const w = Math.max(2, Math.floor(size.x * scale)), h = Math.max(2, Math.floor(size.y * scale));
    const changed = !target || target.width !== w || target.height !== h;
    const moved = lastEye.distanceToSquared(camera.position) > 1e-5 || lastRotation.angleTo(camera.quaternion) > 1e-4;
    const power = porch?.intensity || 0, opening = door?.k || 0;
    const flash = skyU.uFlash?.value || 0, hemiI = hemi.intensity;
    const changedLight = power !== lastPower || lanternPower !== lastLanternPower ||
      (lanternPower > 0 && lastLanternPos.distanceToSquared(lanternPos) > 1e-5) ||
      Math.abs(flash - lastFlash) > 0.005 || Math.abs(hemiI - lastHemi) > 0.04;
    if (wasActive && !force && !moved && !changed && !changedLight && opening === lastDoor &&
        lastProjection.equals(camera.projectionMatrix)) {
      uniforms.uMirrorReady.value = 1;
      return;
    }
    if (!target) target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, samples: 0 });
    else if (changed) target.setSize(w, h);
    cam.position.copy(camera.position);
    cam.position.y = 2 * y - cam.position.y;
    camera.getWorldDirection(look).reflect(up).add(cam.position);
    cam.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(up);
    cam.lookAt(look);
    cam.updateMatrixWorld();
    cam.near = camera.near;
    cam.far = camera.far;
    cam.projectionMatrix.copy(camera.projectionMatrix);
    projection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(up, planePoint.set(0, y - 0.012, 0)).applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = cam.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.001; e[14] = clip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    const old = renderer.getRenderTarget(), dirty = renderer.shadowMap.needsUpdate;
    savedDome.copy(skyDome.position);
    try {
      skyDome.position.copy(cam.position);
      renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
    } finally {
      renderer.setRenderTarget(old);
      renderer.shadowMap.needsUpdate = dirty;
      skyDome.position.copy(savedDome);
    }
    uniforms.uMirror.value = target.texture;
    uniforms.uMirrorReady.value = 1;
    lastEye.copy(camera.position); lastRotation.copy(camera.quaternion);
    lastProjection.copy(camera.projectionMatrix);
    lastLanternPower = lanternPower; lastLanternPos.copy(lanternPos);
    lastPower = power; lastDoor = opening; lastFlash = flash; lastHemi = hemiI;
  }
  return { uniforms, draw, invalidate() { uniforms.uMirrorReady.value = 0; } };
}

function makeLakeMirror(water) {
  const u = water?.mat?.userData?.u;
  const lake = water?.lakeMesh;
  if (!u || !lake) return { draw() {}, invalidate() {} };
  const cam = new THREE.PerspectiveCamera();
  cam.layers.set(MIRROR_LAYER);
  const projection = u.uLakeMirrorProj.value;
  const look = new THREE.Vector3(), plane = new THREE.Plane(), planePoint = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0), clip = new THREE.Vector4(), q = new THREE.Vector4();
  const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();
  const lakeBox = new THREE.Box3();
  const savedDome = new THREE.Vector3(), lastEye = new THREE.Vector3(), lastRot = new THREE.Quaternion();
  const lastProj = new THREE.Matrix4();
  let target = null, lastDrawAt = -Infinity;

  // Include dock timber, cargo shelter, moored workboat, lantern glass, and shoreline boulders/reeds in lake reflection.
  for (const root of [water.dockSys?.dock, water.dockSys?.boat, water.dockSys?.shoreGroup]) {
    root?.traverse(o => {
      if (o.isMesh) o.layers.enable(MIRROR_LAYER);
    });
  }

  function draw(size, outdoors, tier, force, warm, yardMirrorActive, now) {
    u.uLakeMirrorReady.value = 0;
    if (tier >= 3 || !outdoors || yardMirrorActive || !lake.visible) {
      if (tier >= 3 && target) { target.dispose(); target = null; u.uLakeMirror.value = null; }
      return;
    }
    const y = lake.position.y;
    if (camera.position.y <= y + 0.05) return;
    const r = (water.lake?.[2] || 65) * 1.45;
    lakeBox.min.set(lake.position.x - r, y - 0.5, lake.position.z - r);
    lakeBox.max.set(lake.position.x + r, y + 6.0, lake.position.z + r);
    if (!warm && scene.fog?.isFog && lakeBox.distanceToPoint(camera.position) > scene.fog.far + 18) return;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!warm && !frustum.intersectsBox(lakeBox)) return;

    const scale = tier === 0 ? 0.48 : tier === 1 ? 0.30 : 0.20;
    const w = Math.max(2, Math.floor(size.x * scale)), h = Math.max(2, Math.floor(size.y * scale));
    const resized = !target || target.width !== w || target.height !== h;
    const moved = lastEye.distanceToSquared(camera.position) > 1e-4 || lastRot.angleTo(camera.quaternion) > 2e-4 || !lastProj.equals(camera.projectionMatrix);
    if (!force && !warm && !resized && !moved && target && (now - lastDrawAt) < 120) {
      u.uLakeMirrorReady.value = 1;
      return;
    }
    if (!target) target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, samples: 0 });
    else if (resized) target.setSize(w, h);

    cam.position.copy(camera.position);
    cam.position.y = 2 * y - cam.position.y;
    camera.getWorldDirection(look).reflect(up).add(cam.position);
    cam.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(up);
    cam.lookAt(look);
    cam.updateMatrixWorld();
    cam.near = camera.near;
    cam.far = camera.far;
    cam.projectionMatrix.copy(camera.projectionMatrix);
    projection.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    plane.setFromNormalAndCoplanarPoint(up, planePoint.set(0, y - 0.015, 0)).applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = cam.projectionMatrix.elements;
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.001; e[14] = clip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    const old = renderer.getRenderTarget(), dirty = renderer.shadowMap.needsUpdate;
    savedDome.copy(skyDome.position);
    try {
      skyDome.position.copy(cam.position);
      renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, cam);
    } finally {
      renderer.setRenderTarget(old);
      renderer.shadowMap.needsUpdate = dirty;
      skyDome.position.copy(savedDome);
    }
    u.uLakeMirror.value = target.texture;
    u.uLakeMirrorReady.value = 1;
    lastEye.copy(camera.position); lastRot.copy(camera.quaternion); lastProj.copy(camera.projectionMatrix);
    lastDrawAt = now;
  }
  return { draw, invalidate() { u.uLakeMirrorReady.value = 0; lastDrawAt = -Infinity; } };
}

function makePost(sceneTarget, porch, layers = new Map()) {
  const view = new THREE.Scene(), eye = new THREE.Camera();
  const geom = new THREE.BufferGeometry().setAttribute('position',
    new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
  const triangle = new THREE.Mesh(geom, null);
  triangle.frustumCulled = false;
  view.add(triangle);
  const hdrTarget = () => new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false, samples: 0
  });
  const fogged = hdrTarget(), scattered = hdrTarget();
  const down = [hdrTarget(), hdrTarget(), hdrTarget()], up = [hdrTarget(), hdrTarget()];
  function pass(name, fragmentShader, uniforms, display = false) {
    return new THREE.ShaderMaterial({ name, uniforms, fragmentShader, toneMapped: display,
      depthWrite: false, depthTest: false, blending: THREE.NoBlending,
      vertexShader: 'varying vec2 uv0; void main(){ uv0=position.xy*0.5+0.5; gl_Position=vec4(position.xy,0.,1.); }' });
  }
  const source = { value: null }, pixel = { value: new THREE.Vector2() };
  const mist = pass('porch-mist', `varying vec2 uv0; uniform sampler2D src,tDepth;
    uniform mat4 invProj, camWorld; uniform float amount, lanternAtmo, groundMist, lakeMist, uGroundY;
    uniform vec3 uLanternPos, uMistCol; uniform float uLanternPower;
    ${porchLookup}
    void main() {
      vec4 surface=texture2D(src,uv0);
      vec3 c=surface.rgb;
      float depthVal=texture2D(tDepth,uv0).r;
      vec4 hit=invProj*vec4(uv0*2.0-1.0,depthVal*2.0-1.0,1.0);
      vec3 o=camWorld[3].xyz, ray=mat3(camWorld)*(hit.xyz/hit.w);
      float farT=length(ray); ray/=max(0.0001,farT);
      float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
      // Low ground-hugging mist veil pooling around distant forest trunks in foggy/misty weather only.
      if (max(groundMist, lakeMist) > 0.005 && depthVal < 0.9999) {
        vec3 hitP = o + ray * farT;
        float distMask = smoothstep(14.0, 34.0, farT) * (1.0 - smoothstep(68.0, 160.0, farT));
        float hAbove = hitP.y - uGroundY;
        float hBand = exp(-max(0.0, hAbove) * 0.72) * smoothstep(-1.0, 0.20, hAbove);
        float drift = 0.78 + 0.22 * sin(hitP.x * 0.19 + hitP.z * 0.14) * cos(hitP.x * 0.10 - hitP.z * 0.23);
        // Use radial path length for the low bank haze. View-Z alone leaves a straight
        // dark shelf across the wet ground at the near edge of the clear-air fog.
        float bank = smoothstep(14.0, 49.0, farT) * (1.0 - smoothstep(59.0, 112.0, farT));
        float lowAir = exp(-max(0.0, hAbove) * 0.46);
        float veil = drift * max(groundMist * distMask * hBand * 0.34, lakeMist * bank * lowAir * 0.058);
        veil = clamp(veil, 0.0, 0.32);
        c = mix(c, uMistCol, veil);
      }
      vec3 offset=o-uPorchPos;
      const float radius=1.32;
      float mid=-dot(offset,ray), h=radius*radius-dot(offset+mid*ray,offset+mid*ray);
      if(h>0.0 && uPorchPower>0.0 && amount>0.0005) {
        float a=max(0.0,mid-sqrt(h)), b=min(farT,mid+sqrt(h));
        if(b>a) {
          float stepT=(b-a)/12.0, sum=0.0;
          for(int i=0;i<12;i++) {
            vec3 p=o+(a+(float(i)+jitter)*stepT)*ray, d=p-uPorchPos;
            float d2=dot(d,d), edge=1.0-smoothstep(0.06,1.0,d2/(radius*radius));
            edge*=edge;
            // Physical downward lantern hood shaping + interior wall leak guard.
            vec3 dn=d*inversesqrt(max(d2,1e-4));
            float hood=1.0-smoothstep(-0.24,0.38,dn.y);
            float wallSpan=1.0-smoothstep(1.95,2.35,abs(p.x));
            float exterior=mix(1.0,smoothstep(-0.36,0.06,p.z-uPorchPos.z),wallSpan);
            if(exterior>0.0) sum+=exterior*hood*edge*exp(-0.62*d2)*porchVisibility(d,0.025)/(0.34+d2);
          }
          c+=vec3(1.0,0.54,0.22)*amount*0.76*uPorchPower*sum*stepT;
        }
      }
      if(uLanternPower>0.005 && lanternAtmo>0.0005) {
        vec3 lOff=o-uLanternPos;
        const float lRad=4.45;
        float lMid=-dot(lOff,ray), lH=lRad*lRad-dot(lOff+lMid*ray,lOff+lMid*ray);
        if(lH>0.0) {
          float la=max(0.0,lMid-sqrt(lH)), lb=min(farT,lMid+sqrt(lH));
          if(lb>la) {
            float lStep=(lb-la)/14.0, lSum=0.0;
            for(int i=0;i<14;i++) {
              float t=la+(float(i)+jitter)*lStep;
              vec3 p=o+t*ray, d=p-uLanternPos;
              float d2=dot(d,d), edge=1.0-smoothstep(0.02,1.0,d2/(lRad*lRad));
              edge*=edge;
              float camClear=smoothstep(0.26,1.05,t);
              float wisp=0.68+0.32*sin(p.x*1.6+p.z*1.2)*cos(p.y*2.1-p.x*1.3);
              lSum+=camClear*edge*wisp*exp(-0.34*d2)/(0.32+d2);
            }
            c+=vec3(1.0,0.56,0.19)*lanternAtmo*uLanternPower*lSum*lStep;
          }
        }
      }
      gl_FragColor=vec4(c,surface.a);
    }`, { ...porch, src: source, tDepth: { value: sceneTarget.depthTexture },
      invProj: { value: camera.projectionMatrixInverse }, camWorld: { value: camera.matrixWorld },
      amount: { value: 0 }, lanternAtmo: { value: 0 }, groundMist: { value: 0 }, lakeMist: { value: 0 }, uGroundY: { value: 0 },
      uMistCol: { value: new THREE.Color(0.55, 0.62, 0.70) } });
  const fixtures = [...layers].filter(([name])=>/^(ceiling_light_|hall_pendant_|wall_lamp$|stove_fire$)/.test(name))
    .map(([name,group])=>({light:group.children.find(o=>o.isPointLight),fire:name==='stove_fire'}))
    .filter(f=>f.light);
  const centers = Array.from({length: Math.max(1,fixtures.length)},()=>new THREE.Vector4());
  const position = new THREE.Vector3();
  // Integrate a compact quadratic density along the visible part of the view ray.
  // Signed power distinguishes the smaller fire lobe in front of the iron opening.
  const air = pass('indoor-air', `varying vec2 uv0; uniform sampler2D src,tDepth;
    uniform mat4 invProj,camWorld; uniform vec4 centers[${centers.length}]; uniform int count; uniform float weight, uTime;
    float dustHash(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
    void main(){
      vec4 surface=texture2D(src,uv0);
      vec3 c=surface.rgb;
      vec4 hit=invProj*vec4(uv0*2.-1.,texture2D(tDepth,uv0).r*2.-1.,1.);
      vec3 o=camWorld[3].xyz, ray=mat3(camWorld)*(hit.xyz/hit.w);
      float endT=length(ray); ray/=max(.0001,endT);
      for(int i=0;i<${centers.length};i++){
        if(i>=count)break;
        vec4 lamp=centers[i]; bool fire=lamp.w<0.;
        bool isWall=!fire && lamp.y<1.85;
        float radius=fire?.28:(isWall?.36:.29);
        float proximity=1.;
        vec3 d=lamp.xyz-o;
        float mid=dot(d,ray);
        vec3 closest=d-mid*ray;
        float h2=radius*radius-dot(closest,closest);
        if(h2<=0.)continue;
        float h=sqrt(h2), a=max(0.,mid-h), b=min(endT,mid+h);
        if(fire){
          vec3 gasScale=vec3(.117,.092,.085);
          vec3 gasOrigin=(o-(lamp.xyz+vec3(0.,-.027,-.165)))/gasScale;
          vec3 gasRay=ray/gasScale;
          float ray2=dot(gasRay,gasRay);
          float gasMid=-dot(gasOrigin,gasRay)/ray2;
          vec3 perp=gasOrigin+gasMid*gasRay;
          float gasH2=1.-dot(perp,perp);
          if(gasH2>0.){
            float extent=sqrt(gasH2/ray2);
            float nearGas=max(0.,gasMid-extent), farGas=min(endT,gasMid+extent);
            c+=vec3(2.6,1.02,.19)*weight*abs(lamp.w)*gasH2*max(0.,farGas-nearGas);
          }
          if(abs(ray.z)<.0001){if(o.z< -1.19)continue;}
          else {float t=(-1.19-o.z)/ray.z; if(ray.z>0.)a=max(a,t);else b=min(b,t);}
        }else{
          bool downstairs=lamp.y<2.2;
          float capY=downstairs?min(lamp.y-.01,2.12):lamp.y-.01;
          if(downstairs && lamp.y<1.85) capY=min(lamp.y+.34,2.12);
          float baseY=downstairs?lamp.y-radius:2.25;
          if(abs(ray.y)<1e-5){
            if(o.y<baseY || o.y>capY)continue;
          }else{
            float tBase=(baseY-o.y)/ray.y, tCap=(capY-o.y)/ray.y;
            a=max(a,ray.y>0.?tBase:tCap);
            b=min(b,ray.y>0.?tCap:tBase);
          }
          proximity=smoothstep(.35,1.15,length(d));
        }
        if(b<=a)continue;
        float clipSoft=1.;
        if(fire){
          float midZ=o.z+.5*(a+b)*ray.z;
          clipSoft=smoothstep(-1.19,-1.12,midZ);
        }else{
          bool downstairs=lamp.y<2.2;
          float capY=downstairs?min(lamp.y-.01,2.12):lamp.y-.01;
          if(downstairs && lamp.y<1.85) capY=min(lamp.y+.34,2.12);
          float baseY=downstairs?lamp.y-radius:2.25;
          float midY=o.y+.5*(a+b)*ray.y;
          clipSoft=smoothstep(0.,.06,capY-midY)*smoothstep(0.,.06,midY-baseY);
        }
        float midT=0.5*(a+b);
        vec3 dustP=o+ray*midT;
        a-=mid; b-=mid;
        float density=(b-a)*(h2-(a*a+a*b+b*b)/3.)/(radius*radius);
        float wallBoost=isWall?5.4:1.25;
        vec3 baseGlow=weight*abs(lamp.w)*density*(h2/(radius*radius))*clipSoft
          *(fire?vec3(.128,.054,.017):proximity*wallBoost*vec3(.021,.010,.0032));
        // Ultra-restrained low-density floating dust motes strictly inside warm lamp cones.
        vec3 cellP=(dustP+vec3(sin(uTime*0.18+dustP.y*3.0)*0.018,-uTime*0.014,cos(uTime*0.15+dustP.x*3.0)*0.018))*22.0;
        vec3 ci=floor(cellP), cf=fract(cellP)-0.5;
        float dh=dustHash(ci);
        float mote=step(0.955,dh)*smoothstep(0.18,0.03,length(cf))*(0.45+0.55*sin(uTime*1.4+dh*31.0));
        c+=baseGlow*(1.0+mote*4.2);
      }
      gl_FragColor=vec4(c,surface.a);
    }`, {src:source,tDepth:{value:sceneTarget.depthTexture},invProj:{value:camera.projectionMatrixInverse},
      camWorld:{value:camera.matrixWorld},centers:{value:centers},count:{value:0},weight:{value:0},uTime:{value:0}});
  const reduce = pass('bloom-down', `varying vec2 uv0; uniform sampler2D src; uniform vec2 px; uniform float extract,wetLook,camIn;
    vec3 tap(vec2 d){
      vec3 c=texture2D(src,uv0+d*px).rgb;
      if(extract>0.5){
        float l=max(c.r,max(c.g,c.b));
        float threshold=1.0-0.38*wetLook*smoothstep(0.04,0.40,c.r-c.b);
        threshold=mix(threshold,1.32,camIn);
        float k=clamp(l-threshold+0.45,0.0,0.9);
        c*=max(l-threshold,k*k/1.8)/max(l,1e-5);
      }
      return c;
    }
    void main(){gl_FragColor=vec4((tap(vec2(-.65,-.65))+tap(vec2(.65,-.65))
      +tap(vec2(-.65,.65))+tap(vec2(.65,.65)))*.25,1.);}`,
    { src: source, px: pixel, extract: { value: 0 }, camIn: { value: 0 }, wetLook: { value: 0 } });
  const expand = pass('bloom-up', `varying vec2 uv0; uniform sampler2D src,detail; uniform vec2 px;
    void main(){
      vec3 v=texture2D(src,uv0).rgb*4.0;
      for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
        if(i==0 && j==0)continue;
        v+=texture2D(src,uv0+px*vec2(float(i),float(j))*2.2).rgb*float(i==0||j==0?2:1);
      }
      gl_FragColor=vec4(0.38*texture2D(detail,uv0).rgb+0.62*v/16.,1.);
    }`, { src: source, detail: { value: null }, px: pixel });
  const output = pass('hq-display', `varying vec2 uv0; uniform sampler2D src,bloom,tDepth;
    uniform vec2 px,uClip;
    uniform float focalPx;
    uniform float strength,wetLook,phase,mistGrade,twilightGrade,nightBlackout,camIn,aoAmt;
    float linZ(float d){ return uClip.x * uClip.y / max(1e-5, uClip.y - d * (uClip.y - uClip.x)); }
    void main(){
      vec4 surface=texture2D(src,uv0);
      vec3 c=surface.rgb;
      // Project a 2–25 cm kernel in view space. Reject silhouettes and taps on the receiver plane.
      if(aoAmt > 0.01){
        float d0 = texture2D(tDepth, uv0).r;
        float z0 = linZ(d0);
        vec3 P = vec3((uv0-.5)/px/focalPx, -1.) * z0;
        vec3 n = cross(dFdx(P),dFdy(P));
        n *= inversesqrt(max(dot(n,n),1e-18));
        if(d0 < 1.0){
          float distFade = 1.0 - smoothstep(14.0, 28.0, z0);
          if(distFade > 0.01){
            float projection = focalPx / max(z0, .08);
            float ang0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
            float occ = 0.0, valid = 0.0;
            for(int i = 0; i < 12; i++){
              if (i >= 5 && aoAmt <= .51) break;
              float fi = float(i);
              float a = ang0 + fi * 2.3999632;
              float r = clamp((.02 + .23 * fi*fi/121.) * projection, 1.25, 96.);
              vec2 tapUv = uv0 + vec2(cos(a), sin(a)) * r * px;
              if(any(lessThan(tapUv, .5*px)) || any(greaterThan(tapUv, 1.-.5*px))) continue;
              float tapWeight = i < 5 ? 1. : smoothstep(.51,1.,aoAmt);
              valid += tapWeight;
              float zt = linZ(textureLod(tDepth, tapUv, 0.).r);
              vec3 Q = vec3((tapUv-.5)/px/focalPx, -1.) * zt;
              vec3 v = Q-P;
              float len = max(.001,length(v));
              float range = 1.0 - smoothstep(.10, .29, len);
              occ += tapWeight * smoothstep(.06, .58, (dot(n,v)-.0015)/len) * range;
            }
            float ao = min(.54,occ / max(valid,1.) * mix(.86,1.16,camIn)) * distFade * aoAmt;
            c *= 1. - ao * surface.a * (1. - smoothstep(1.5,4.,max(c.r,max(c.g,c.b))));
          }
        }
      }
      if(strength>0.0)c+=strength*texture2D(bloom,uv0).rgb;
      float l=dot(c,vec3(.2126,.7152,.0722));
      // Opus Nordic restrained color grading: outdoor overcast cool 6700K & -22% saturation on non-warm pixels;
      // warm tones strictly belong to lamps & hearth fire.
      float warmPix=smoothstep(.025,.20,c.r-c.b);
      float extCool=(1.0-camIn)*(1.0-warmPix);
      c=mix(c, vec3(l)*vec3(0.955,0.992,1.045), 0.22*extCool);
      c*=mix(vec3(1.0), vec3(0.96,0.99,1.035), 0.42*extCool);
      vec3 tint=mix(vec3(1.0),vec3(1.03,1.,.97),smoothstep(.10,.95,l));
      float vignette=smoothstep(.22,.96,length(uv0*2.0-1.0)*.72);
      c*=mix(vec3(1.),tint*(1.-.055*vignette),wetLook);
      float highlight=smoothstep(.06,.85,l);
      c*=1.+mistGrade*(1.-highlight)*vec3(.012,.010,.042);
      float darkBand=1.-smoothstep(.015,.14,l);
      c=max(vec3(0.),c-vec3(.0040,.0032,.0018)*nightBlackout*darkBand*(1.-warmPix));
      vec3 coolNight=mix(vec3(-.22,-.04,.28),vec3(.04,.02,-.01),highlight);
      vec3 warmPop=vec3(.14,.05,-.07)*warmPix;
      c*=1.+twilightGrade*(coolNight+warmPop);
      // A continuous toe preserves low-light separation. ACES supplies the highlight shoulder.
      c *= 1. + camIn * (mix(.83,1.07,smoothstep(.012,.23,l))-1.);
      c = max(c, vec3(.00048,.00060,.00078) * wetLook * (1.-camIn));
      gl_FragColor=vec4(toneMapping(c),1.);
      #include <colorspace_fragment>
      float n=fract(52.9829189*fract(dot(gl_FragCoord.xy+phase,vec2(.06711056,.00583715))))-.5;
      gl_FragColor.rgb+=n*(1.+.28*wetLook)/255.;
    }`, { src: source, bloom: { value: null }, tDepth: { value: sceneTarget.depthTexture }, px: pixel, uClip: { value: new THREE.Vector2(0.05, 800) }, strength: { value: 0 }, mistGrade: { value: 0 }, twilightGrade: { value: 0 }, nightBlackout: { value: 0 }, wetLook: { value: 0 }, phase: { value: 0 }, camIn: { value: 0 }, aoAmt: { value: 1 }, focalPx: { value: 1 } }, true);
  function blit(mat, from, to) {
    source.value = from.texture;
    pixel.value.set(1/from.width, 1/from.height);
    triangle.material = mat;
    renderer.setRenderTarget(to);
    renderer.render(view,eye);
  }
  const mistTint = new THREE.Color(0.96, 1.03, 1.14);
  let aoTime = 0;
  function draw(size, tier, outdoors, now, warm, disableBloom = false, camIn = 0, groundY = 0, lakeMist = 0) {
    let input = volfog.active ? fogged : sceneTarget;
    const snowy = 1 - smooth(cover.uSnow.value, 0.02, 0.35);
    const rainyNight = outdoors ? porch.uRainNight.value * snowy : 0;
    const density = Math.max(cover.uRain.value, 1 - smooth(scene.fog.far, 25, 110));
    const amount = Math.max((0.0015 + 0.088 * rainyNight) * density, porch.uPorchAtmo?.value ?? 0);
    const lanternAtmo = outdoors ? (porch.uLanternAtmo?.value ?? 0) : 0;
    const lanternLocal = outdoors && (porch.uLanternPower?.value ?? 0) > 0.01 && lanternAtmo > 0.0005 &&
      camera.position.distanceToSquared(porch.uLanternPos.value) < 625;
    const porchLocal = outdoors && porch.uPorchPower.value > 0.01 && amount > 0.0005 &&
      camera.position.distanceToSquared(porch.uPorchPos.value) < 625;
    const dayFog = outdoors ? (1 - camIn) * smooth(wx.cur.fogK, 0.42, 0.85) * (porch.uMist?.value ?? 0) * (1 - 0.85 * wx.solarNight) : 0;
    const local = volfog.on && volfog.tier < 2 && tier < 2 && (warm || porchLocal || lanternLocal || dayFog > 0.05 || lakeMist > 0.005);
    if (local) {
      mist.uniforms.amount.value = porchLocal || warm ? amount : 0;
      mist.uniforms.lanternAtmo.value = lanternLocal ? lanternAtmo : 0;
      mist.uniforms.groundMist.value = dayFog;
      mist.uniforms.lakeMist.value = lakeMist;
      mist.uniforms.uGroundY.value = groundY;
      mist.uniforms.uMistCol.value.copy(scene.fog.color).lerp(skyU.uHor.value, 0.42).multiply(mistTint);
      // Fogged is available as scratch when the forest fog did not run.
      const rt = input === fogged ? scattered : fogged;
      rt.setSize(size.x,size.y);
      blit(mist,input,rt);
      input = rt;
    }
    let lit=0;
    if(volfog.on && tier<2 && camIn>0){
      for(const {light,fire} of fixtures){
        if(light.intensity<=.001)continue;
        let ancestor=light;
        while(ancestor && ancestor.visible)ancestor=ancestor.parent;
        if(ancestor)continue;
        light.getWorldPosition(position);
        if(fire)position.z+=.13;
        centers[lit++].set(position.x,position.y,position.z,(fire?-1:1)*Math.min(light.intensity,4.));
      }
    }
    air.uniforms.count.value=lit;
    // Compile the indoor pass even on a daylight start with all fixtures off.
    if(lit || (warm && volfog.on)){
      air.uniforms.weight.value=camIn;
      air.uniforms.uTime.value=now*0.001;
      const rt=input===fogged?scattered:fogged;
      rt.setSize(size.x,size.y);
      blit(air,input,rt);
      input=rt;
    }
    reduce.uniforms.camIn.value = camIn;
    const count = disableBloom ? 0 : [3,2,1,0][tier];
    reduce.uniforms.wetLook.value = rainyNight;
    let bright = input;
    for (let i=0;i<count;i++) {
      down[i].setSize(Math.max(1,size.x >> (i+1)), Math.max(1,size.y >> (i+1)));
      reduce.uniforms.extract.value = i === 0 ? 1 : 0;
      blit(reduce,bright,down[i]);
      bright = down[i];
    }
    for (let i=count-2;i>=0;i--) {
      up[i].setSize(down[i].width,down[i].height);
      expand.uniforms.detail.value = down[i].texture;
      blit(expand,bright,up[i]);
      bright = up[i];
    }
    const lanternGlow = outdoors ? Math.min(1, (porch.uLanternAtmo?.value ?? 0) * (porch.uLanternPower?.value ?? 0) * 4) : 0;
    output.uniforms.strength.value = count ? 0.055 + 0.22 * rainyNight + 0.14 * lanternGlow + (volfog.on ? .085 : .07) * camIn : 0;
    output.uniforms.bloom.value = bright.texture;
    output.uniforms.wetLook.value = rainyNight;
    const exterior = outdoors ? 1 - camIn : 0;
    output.uniforms.mistGrade.value = exterior * (porch.uMist?.value ?? 0);
    output.uniforms.twilightGrade.value = exterior * (porch.uTwilight?.value ?? 0);
    output.uniforms.nightBlackout.value = exterior * smooth(wx.solarNight, 0.35, 0.85) * smooth(cover.uSnow.value, 0.15, 0.65);
    output.uniforms.phase.value = Math.floor(now * 0.024) % 128;
    output.uniforms.camIn.value = camIn;
    const targetAO = tier < 2 ? 1 : .5;
    const stepAO = Math.max(0, Math.min(80, now - aoTime)) / 700;
    aoTime = now;
    output.uniforms.aoAmt.value += THREE.MathUtils.clamp(targetAO - output.uniforms.aoAmt.value,-stepAO,stepAO);
    output.uniforms.uClip.value.set(camera.near, camera.far);
    output.uniforms.focalPx.value = .5 * size.y * camera.projectionMatrix.elements[5];
    blit(output,input,null);
    return local;
  }
  return { fogged, draw, get airLights(){return air.uniforms.count.value;} };
}

async function createHQ(options) {
  const gl = renderer.getContext();
  const previous = renderer.getRenderTarget();
  let sceneTarget = options.preloaded?.sceneTarget || null;
  if (!sceneTarget) {
    sceneTarget = probeSceneTarget();
  }
  if (!sceneTarget) return null;

  let textures;
  try {
    textures = await (options.preloaded?.texturesPromise || loadHQTextures(renderer));
  } catch (error) {
    sceneTarget.dispose();
    console.warn('Desktop HQ textures unavailable', error);
    return null;
  }
  const rainNight = { value: 0 };
  const twilight = { value: 0 };
  let probe;
  try {
    probe = makeSkyProbe(rainNight, twilight);
  } catch (error) {
    renderer.setRenderTarget(previous);
    sceneTarget.dispose();
    for (const maps of Object.values(textures)) for (const tex of Object.values(maps)) tex.dispose();
    console.warn('Desktop sky probe unavailable', error);
    return null;
  }
  const porch = makePorch(options, rainNight);
  porch.uniforms.uTwilight = twilight;
  const mirror = makeMirror(options);
  const lakeMirror = makeLakeMirror(options.water);
  const exterior = installMaterials({ ...options, textures, cover, fit: roofWx.fit,
    groundY: options.ground.position.y, atlas: probe.texture, mirror: mirror.uniforms, porch: porch.uniforms });
  const interior = makeInterior(options);
  interior.uniforms.uEntrySky = { value: new THREE.Color() };
  const wallGroup = options.layers.get('wall_lamp');
  const wallKey = wallGroup?.children.find(o => o.isPointLight);
  interior.uniforms.uWallPower = { value: 0 };
  finishInteriorHalos(volfog.on);
  installInteriorMaterials(options.model, interior.uniforms, textures.wood, options.people);
  const slate = new THREE.Color(0.017, 0.033, 0.058), horizon = new THREE.Color(0.041, 0.066, 0.095);
  const lakeU = options.water?.mat?.userData?.u;
  setRainNightLighting((rain, night) => {
    const k = smooth(rain, 0.02, 0.55) * night;
    rainNight.value = k;
    // Broad daytime cloud light reaches the horizon before star suppression in applyWeather.
    const cloudDay = smooth(wx.cur.cloud,.32,.75) * (1-smooth(wx.cur.fogK,.36,.56))
      * (1-smooth(rain,0,.20)) * smooth(skyU.uSunDir.value.y,.06,.32);
    if (cloudDay > 0) {
      skyU.uHor.value.multiplyScalar(1+.66*cloudDay);
      skyU.uHor.value.r *= 1-.075*cloudDay;
      skyU.uHor.value.b *= 1+.092*cloudDay;
      skyU.uTop.value.multiplyScalar(1+.34*cloudDay);
      scene.fog.color.copy(skyU.uHor.value);
    }
    if (k <= 0) return;
    const lift = 1 + 0.53 * k;
    skyU.uTop.value.lerp(slate, 0.85 * k).multiplyScalar(lift);
    skyU.uHor.value.lerp(horizon, 0.84 * k).multiplyScalar(lift);
    hemi.color.lerp(horizon, 0.34 * k).multiplyScalar(lift);
    scene.fog.color.copy(skyU.uHor.value);
  });
  // Dither is applied once after ACES, including frames where fog is skipped.
  skyDome.material.onBeforeCompile = sh => {
    sh.uniforms.uRainNight = rainNight;
    sh.uniforms.uTwilight = porch.uniforms.uTwilight;
    sh.uniforms.uMistSky = porch.uniforms.uMist;
    sh.uniforms.uSnowSky = cover.uSnow;
    sh.fragmentShader = 'uniform float uRainNight, uTwilight, uMistSky, uSnowSky;\n' + sh.fragmentShader
      .replace('col = mix(col, cc, ca);', `float cloudBreak = max(dot(d, normalize(vec3(0.90, 0.22, -0.32))), 0.0);
        cc *= 1.0 + 0.14 * uRainNight * pow(cloudBreak, 6.0) * (1.0 - 0.70 * n);
        // Subtle luminous cool silver-blue overcast breaks strictly above the horizon so d.y=0
        // always matches scene.fog.color (uHor) with zero 1px horizontal seam!
        float dayMist = uMistSky * (1.0 - smoothstep(0.15, 0.75, uNight)) * (1.0 - 0.85 * uTwilight);
        if (dayMist > 0.01) {
          float horFade = smoothstep(0.0, 0.24, d.y);
          vec2 mP = d.xz / (max(d.y, 0.03) + 0.16) * 1.35 + uCloudOff * 0.9;
          float m1 = texture2D(uCloudTex, mP * 0.17).r;
          float m2 = texture2D(uCloudTex, mat2(0.8,-0.6,0.6,0.8) * mP * 0.36 + vec2(0.31, 0.52)).r;
          float mCloud = smoothstep(0.24, 0.78, m1 * 0.64 + m2 * 0.36);
          float softBreak = (1.0 - mCloud) * smoothstep(0.06, 0.58, d.y);
          float zenithCool = smoothstep(0.08, 0.68, d.y);
          vec3 coolTint = mix(vec3(0.84, 0.88, 0.94), vec3(0.76, 0.82, 0.90), zenithCool);
          vec3 cloudTone = mix(vec3(0.78, 0.82, 0.87), vec3(1.04, 1.07, 1.11), softBreak);
          cc = mix(cc, cc * coolTint * cloudTone + vec3(0.05, 0.06, 0.08) * softBreak, 0.88 * dayMist * horFade);
          col = mix(col, col * coolTint * mix(vec3(0.82, 0.85, 0.89), vec3(1.00, 1.03, 1.07), softBreak), 0.85 * dayMist * horFade);
        }
        float twDusk = uTwilight * (1.0 - 0.65 * uNight);
        if (twDusk > 0.01) {
          // Volumetric multi-layer twilight cloud deck seamlessly anchored to uHor at d.y=0.
          float duskFade = smoothstep(0.0, 0.14, d.y);
          vec2 cP = d.xz / (max(d.y, 0.02) + 0.12) * 1.45 + uCloudOff * 1.2;
          float c1 = texture2D(uCloudTex, cP * 0.16).r;
          float c2 = texture2D(uCloudTex, mat2(0.8,-0.6,0.6,0.8) * cP * 0.34 + vec2(0.41, 0.17)).r;
          float c3 = texture2D(uCloudTex, cP * 0.72 - vec2(0.23, 0.61)).r;
          float cDens = smoothstep(0.28, 0.78, c1 * 0.56 + c2 * 0.30 + c3 * 0.14);
          vec2 cSunP = (d.xz + vec2(0.18, -0.19)) / (max(d.y, 0.02) + 0.12) * 1.45 + uCloudOff * 1.2;
          float cLit = 1.0 - smoothstep(0.32, 0.80, texture2D(uCloudTex, cSunP * 0.16).r * 0.68 + c2 * 0.32);
          float twAz = pow(max(0.0, dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(0.68, 0.0, -0.73)))), 1.8);
          float twBand = exp(-pow(max(d.y - 0.02, 0.0) * 3.8, 2.0)) * (0.22 + 0.78 * twAz) * duskFade;
          float highFade = smoothstep(0.02, 0.24, d.y);
          vec3 duskSky = mix(uHor, vec3(0.055, 0.068, 0.105), smoothstep(0.04, 0.62, d.y));
          duskSky += vec3(0.58, 0.34, 0.14) * twBand * (1.0 - 0.35 * cDens);
          vec3 cloudDark = mix(vec3(0.065, 0.070, 0.095), vec3(0.038, 0.046, 0.072), smoothstep(0.08, 0.55, d.y));
          vec3 cloudRim = vec3(0.46, 0.29, 0.16) * (0.28 + 0.72 * twAz) * exp(-max(d.y, 0.0) * 2.4)
                        + vec3(0.12, 0.13, 0.17) * (1.0 - twAz * 0.5);
          vec3 volCloud = mix(cloudDark, cloudRim, clamp(cLit * 0.75 + (1.0 - cDens) * 0.35, 0.0, 1.0));
          vec3 duskComposite = mix(duskSky, volCloud, cDens * highFade * 0.90);
          col = mix(col, duskComposite, 0.88 * twDusk * duskFade);
          cc = mix(cc, volCloud, 0.88 * twDusk * duskFade);
        }
        col = mix(col, cc, ca * (1.0 - 0.75 * twDusk));
        float leaden = smoothstep(.58,.79,uCloud.x) * (1.-smoothstep(.05,.35,uCloud.z))
          * smoothstep(.05,.27,uSunDir.y) * uCloud.w;
        col *= 1. + leaden * (.16-.36*smoothstep(.16,.83,n)) * smoothstep(.0,.16,d.y);
        // Do not use uNight here. Weather suppresses it to hide the moon under storm clouds.
        if (uRainNight > .001) {
          float billow = texture2D(uCloudTex, p*.083 + vec2(.13,.52)).r;
          float storm = smoothstep(.24,.78,.57*n+.43*billow);
          vec3 deck = mix(uHor,uTop,smoothstep(.03,.72,d.y));
          col = mix(col,deck*mix(1.48,.46,storm),uRainNight*smoothstep(.01,.20,d.y));
        }
        // Restrained, ethereal high-altitude aurora veil across the northern polar sky on clear snowy nights (zero extra samplers).
        // Intentionally faint, low-saturation cool teal mist so snow & spruces NEVER turn green and porch warmth stays focal!
        float auroraVis = uNight * smoothstep(0.42, 0.92, uSnowSky) * (1.0 - smoothstep(0.22, 0.74, uCloud.x)) * (1.0 - ca * 0.85);
        if (auroraVis > 0.01 && d.y > 0.12) {
          float northArc = smoothstep(-0.15, 0.45, -d.z);
          float altMask = smoothstep(0.16, 0.32, d.y) * (1.0 - smoothstep(0.46, 0.72, d.y));
          vec2 ap = d.xz / (d.y + 0.25);
          float drift = uTime * 0.014;
          float wave1 = sin(ap.x * 1.35 + drift) * 0.34 + cos(ap.x * 2.5 - drift * 0.65) * 0.18;
          float ribbon1 = exp(-pow((ap.y + 1.55 + wave1) * 1.95, 2.0));
          float wave2 = sin(ap.x * 0.95 - drift * 0.75 + 1.8) * 0.30;
          float ribbon2 = exp(-pow((ap.y + 2.05 + wave2) * 1.55, 2.0)) * 0.68;
          float rays = 0.52 + 0.48 * texture2D(uCloudTex, vec2(ap.x * 0.42 + drift * 0.12, d.y * 0.22 + 0.18)).r;
          float shimmer = 0.60 + 0.40 * texture2D(uCloudTex, vec2(ap.x * 0.88 - drift * 0.18, 0.47)).r;
          float breathe = 0.84 + 0.16 * sin(uTime * 0.22 + ap.x * 0.7);
          float curtain = (ribbon1 + ribbon2) * rays * shimmer * altMask * northArc * breathe;
          vec3 aurLow = vec3(0.085, 0.225, 0.205);
          vec3 aurHigh = vec3(0.055, 0.115, 0.195);
          vec3 aurCol = mix(aurLow, aurHigh, smoothstep(0.22, 0.52, d.y));
          col += aurCol * curtain * auroraVis * 0.42;
        }
        // Soft distant boreal ridge mist silhouette right above the horizon (blends smoothly to uHor at d.y=0).
        if (d.y > 0.0 && d.y < 0.045) {
          float az = atan(d.z, d.x) / 6.2831853 + 0.5;
          float r1 = texture2D(uCloudTex, vec2(az * 2.0, 0.17)).r;
          float r2 = texture2D(uCloudTex, vec2(az * 5.0 + 0.31, 0.63)).r;
          float ridgeH = 0.008 + 0.018 * (r1 * 0.68 + r2 * 0.32);
          float ridgeMask = (1.0 - smoothstep(ridgeH * 0.65, ridgeH + 0.009, d.y)) * smoothstep(0.0, 0.004, d.y);
          col = mix(col, uHor * vec3(0.92, 0.94, 0.97), ridgeMask * 0.42 * (1.0 - 0.55 * uNight));
        }`)
      .replace('gl_FragColor = vec4(col, 1.0);', `// Anchor the horizon band strictly to uHor (= scene.fog.color) after all sun/moon/cloud terms.
        col = mix(uHor, col, smoothstep(0.0, 0.024, d.y));
        gl_FragColor = vec4(col, 1.0);`)
      .replace(/^\s*gl_FragColor\.rgb \+= .*\/ 255\.0;.*$/m, '');
  };
  skyDome.material.needsUpdate = true;
  const post = makePost(sceneTarget, porch.uniforms, options.layers);
  const worldAssets = createHQWorldAssets({
    groundY: options.ground.position.y,
    cover: { ...cover, uRainNight: rainNight },
    textures,
    envMap: probe.texture,
    exterior,
    layers: options.layers,
    fit: roofWx.fit,
    roofWx,
    outdoor: options.shiftOutdoor || options.outdoor,
  });
  const lanternSys = createLanternShadowSystem(porch.uniforms, cover, textures, probe.texture, exterior, options.layers, worldAssets.rockGeo);
  const lanternLight = options.layers.get('entry_lantern')?.children.find(o => o.isPointLight) || null;
  const lateOutdoor = { brook: false, bush: false, seen: new WeakSet(), lastAt: -Infinity };
  const size = new THREE.Vector2();
  const stats = { texturesReady: true, tier: 0, mirrorActive: false, mirrorWidth: 0, environmentMaterials: exterior.size, reason: 'initial' };
  let lastIntensity = NaN, lastExteriorSize = -1;
  const history = [];
  let elapsed = 0, slowCount = 0, streak = 0, stable = 0, retry = 0, cooldown = 0;
  let trees;
  function setTrees(swap) {
    trees = swap;
    const mats = new Set();
    for (const { trunk, crown } of trees.meshes) {
      mats.add(trunk.material);
      mats.add(crown.material);
    }
    if (trees.landmarkMaterial) mats.add(trees.landmarkMaterial);
    for (const mat of mats) {
      mat.envMap = probe.texture;
      mat.envMapIntensity = scene.environmentIntensity;
      mat.needsUpdate = true;
      exterior.add(mat);
    }
    stats.environmentMaterials = exterior.size;
    trees.update(camera.position, camera);
    stats.spruceCount = trees.count;
    stats.spruceVisibleOverflow = trees.visibleOverflow;
    stats.spruceIntroBlend = Number((trees.introBlend ?? 1).toFixed(3));
  }
  function tick(dt) {
    if (document.hidden || dt <= 0 || dt > .25) {
      history.length = elapsed = slowCount = streak = stable = 0;
      return false;
    }
    retry = Math.max(0,retry-dt);
    cooldown = Math.max(0,cooldown-dt);
    const slow = dt > .024;
    history.push(dt); elapsed += dt; slowCount += +slow;
    while (elapsed - history[0] >= 2.5) {
      const old = history.shift(); elapsed -= old; slowCount -= +(old > .024);
    }
    streak = slow ? streak + 1 : 0;
    const ratio = slowCount / history.length;
    stable = ratio < .04 && elapsed/history.length < .0185 ? stable + dt : 0;
    const canDrop = stats.tier < 3 || (volfog.active && volfog.tier < 2);
    if (!cooldown && elapsed >= 2.5 && ratio >= .68 && streak >= 3 && canDrop) {
      if (stats.tier < 3) { stats.tier++; stats.reason = 'HQ frame time'; }
      else { volfog.tier++; stats.reason = 'fog frame time'; }
      if (retry) retry = 45;
    } else if (!retry && stable >= 9 && (stats.tier || volfog.tier)) {
      if (volfog.tier) volfog.tier--; else stats.tier--;
      stats.reason = 'stable frame time'; retry = 12;
    } else return slow && canDrop;
    history.length = elapsed = slowCount = streak = stable = 0;
    cooldown = 3;
    return true;
  }
  function draw(outdoors, groundY, sunD, now, { capture = false, warm = false, disableBloom = false, casterMotion = false } = {}) {
    if (outdoors && (!lateOutdoor.brook || !lateOutdoor.bush) && (capture || warm || now - lateOutdoor.lastAt > 400)) {
      lateOutdoor.lastAt = now;
      patchLateOutdoor(scene, porch.uniforms, textures, cover, probe.texture, exterior, lateOutdoor);
    }
    worldAssets.update(now, outdoors, capture, warm);
    Object.assign(stats, worldAssets.stats);
    if (trees && (outdoors || warm)) {
      if (trees.fadeUniforms?.uWindTime) trees.fadeUniforms.uWindTime.value = now * 0.001;
      trees.update(camera.position, camera, capture || warm);
      stats.spruceCount = trees.count;
      stats.spruceVisibleOverflow = trees.visibleOverflow;
      stats.spruceIntroBlend = Number((trees.introBlend ?? 1).toFixed(3));
      if (capture) stats.legacySpruceCrownsInView = trees.legacyCrownsInView(camera);
    }
    renderer.getDrawingBufferSize(size);
    if (sceneTarget.width !== size.x || sceneTarget.height !== size.y) {
      sceneTarget.setSize(size.x, size.y);
      if (sceneTarget.samples > 0) {
        const prevRT = renderer.getRenderTarget();
        renderer.setRenderTarget(sceneTarget);
        const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && gl.getError() === gl.NO_ERROR;
        renderer.setRenderTarget(prevRT);
        if (!ok) {
          sceneTarget.dispose();
          sceneTarget.samples = 0;
          sceneTarget.setSize(size.x, size.y);
        }
      }
    }
    const far = scene.fog?.far ?? Infinity;
    const dryAir = 1 - smooth(wx.cur.rain, 0, 0.35);
    const mist = dryAir * Math.max(smooth(wx.cur.fogK, 0.5, 0.9), 1 - smooth(far, 45, 95));
    const denseFog = 1 - smooth(far, 26, 70);
    const darkness = 1 - smooth(skyU.uSunDir.value.y, 0, 0.22);
    const snow = smooth(Math.max(wx.cur.snow, cover.uSnow.value), 0.02, 0.35);
    porch.uniforms.uMist.value = Math.max(mist, 0.10 * dryAir * smooth(wx.cur.fogK, 0.25, 0.65) * smooth(wx.cur.cloud, 0.45, 0.85));
    porch.uniforms.uTwilight.value = dryAir * darkness * Math.max(mist, snow);
    porch.uniforms.uPorchAtmo.value = Math.max(mist * (0.018 + 0.008 * denseFog), 0.064 * dryAir * darkness * snow);
    if ((outdoors || warm) && probe.update(now, capture || warm)) mirror.invalidate();
    if (lastIntensity !== scene.environmentIntensity || lastExteriorSize !== exterior.size) {
      lastIntensity = scene.environmentIntensity;
      lastExteriorSize = exterior.size;
      for (const mat of exterior) mat.envMapIntensity = lastIntensity;
    }
    const p=camera.position;
    const camIn=(1-smooth(Math.max(Math.abs(p.x),Math.abs(p.z)),1.64,2.04))
      *(1-smooth(p.y+.72*Math.abs(p.x),4.02,4.28));
    indoorU.uCamIn.value=camIn;
    interior.uniforms.uWallPower.value = wallGroup?.visible && wallKey ? wallKey.intensity : 0;
    const daySky = smooth(skyU.uSunDir.value.y, -0.06, 0.22);
    interior.uniforms.uEntrySky.value.copy(skyU.uHor.value).lerp(skyU.uTop.value,.35)
      .multiplyScalar(1.45 * Math.max(skyU.uSunUp.value, 0.72 * daySky));
    const tier = capture || warm ? 0 : stats.tier;
    let lanPower = 0;
    if (lanternLight && lanternLight.intensity > 0.005) {
      let anc = lanternLight;
      while (anc && anc.visible) anc = anc.parent;
      if (!anc) {
        lanternLight.getWorldPosition(porch.uniforms.uLanternPos.value);
        const lp = porch.uniforms.uLanternPos.value;
        const lanOut = Math.abs(lp.x) > 1.92 || Math.abs(lp.z) > 1.92 || lp.y > 4.2;
        if (outdoors && lanOut) lanPower = lanternLight.intensity;
      }
    }
    porch.uniforms.uLanternPower.value = lanPower;
    porch.uniforms.uLanternAtmo.value = lanPower > 0 ? Math.max(0.018 * mist, 0.088 * darkness * Math.max(snow, denseFog)) : 0;
    lanternSys.update(outdoors, now, capture, warm);
    Object.assign(stats, lanternSys.stats);
    porch.update(performance.now(), tier, warm, capture);
    interior.update(performance.now(), tier, capture, warm, casterMotion);
    Object.assign(stats, interior.stats);
    mirror.draw(size, outdoors, tier, capture || warm, warm, lanPower, porch.uniforms.uLanternPos.value);
    stats.mirrorActive = !!mirror.uniforms.uMirrorReady.value;
    stats.mirrorWidth = stats.mirrorActive ? mirror.uniforms.uMirror.value.image.width : 0;
    post.fogged.setSize(size.x, size.y);
    // Render-only fog. Never change the visibility distances used by the story, culling or the handheld map.
    const near = scene.fog.near;
    const lowView = 1 - smooth(p.y - groundY,10,36);
    const clearAir = dryAir * (1 - smooth(wx.cur.snow, .01, .12)) * (1 - smooth(wx.cur.fogK, .40, .78))
      * smooth(far, 45, 83) * lowView;
    if (lakeU?.uClearAir) lakeU.uClearAir.value = clearAir;
    // Overcast shores use a longer optical path. Story fog, rain and snow have no clearAir.
    const lake = options.water?.lakeMesh;
    let lakeMist = 0;
    if (outdoors && lake?.visible && clearAir > 0 && daySky > 0) {
      const radius = options.water.lake[2];
      const dist = Math.hypot((p.x - lake.position.x) / 1.35, (p.z - lake.position.z) / 0.85);
      lakeMist = clearAir * daySky * smooth(wx.cur.fogK, .10, .30) * (1 - smooth(dist / radius, 1.2, 1.9));
    }
    let tris;
    try {
      scene.fog.near = THREE.MathUtils.lerp(near, 38, clearAir) + 22 * lakeMist;
      scene.fog.far = THREE.MathUtils.lerp(far, Math.min(far, 128), clearAir);
      scene.fog.far = THREE.MathUtils.lerp(scene.fog.far, 136, lakeMist);
      // Reflected treetops must disappear at the same distance as the visible shoreline.
      lakeMirror.draw(size, outdoors, tier, capture || warm, warm, stats.mirrorActive, now);
      stats.lakeMirrorActive = !!lakeU?.uLakeMirrorReady?.value;
      tris = volDrawHDR(sceneTarget, outdoors, groundY, sunD, now, warm, post.fogged, rainNight.value, clearAir, lakeMist);
    } finally {
      scene.fog.near = near;
      scene.fog.far = far;
    }
    stats.localMist = post.draw(size, tier, outdoors, now, warm, disableBloom, camIn, groundY, lakeMist);
    stats.indoorAirLights = post.airLights;
    stats.bloomLevels = disableBloom ? 0 : 3 - tier;
    stats.porchShadowUpdates = porch.renders;
    stats.porchShadowActive = !!porch.uniforms.uPorchShadow.value;
    stats.doorSpill = porch.uniforms.uDoorSpill.value;
    return tris;
  }
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    mirror.invalidate(); lakeMirror.invalidate(); porch.invalidate(); interior.invalidate();
    probe.update(performance.now(), true);
    volfog.sunDirty = true;
  });
  return { draw, tick, stats, setTrees, invalidate() { mirror.invalidate(); lakeMirror.invalidate(); interior.invalidate(); }, sceneTarget };
}

function probeSceneTarget() {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return null;
  const gl = renderer.getContext();
  const previous = renderer.getRenderTarget();
  for (const samples of [4, 0]) {
    const candidate = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, samples,
      depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType)
    });
    renderer.setRenderTarget(candidate);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    const err = gl.getError();
    renderer.setRenderTarget(previous);
    if (complete && err === gl.NO_ERROR) return candidate;
    candidate.dispose();
  }
  return null;
}

function preloadHQ() {
  const sceneTarget = probeSceneTarget();
  if (!sceneTarget) return null;
  const texturesPromise = loadHQTextures(renderer);
  texturesPromise.catch(() => {}); // handled when createHQ awaits texturesPromise
  return { sceneTarget, texturesPromise };
}

export { createHQ, preloadHQ };

