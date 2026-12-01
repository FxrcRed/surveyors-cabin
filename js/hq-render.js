import * as THREE from 'three';
import { loadHQTextures, installMaterials, installInteriorMaterials } from './hq-materials.js';
import { makeInterior } from './hq-interior.js';
import { renderer, scene, camera, hemi } from './core.js';
import { skyDome, skyU, indoorU } from './time-of-day.js';
import { cover, roofWx, setRainNightLighting } from './weather.js';
import { volfog, volDrawHDR } from './volfog.js';
import { makePorch, porchLookup } from './hq-porch.js';

import { finishInteriorHalos } from './interact.js';

const MIRROR_LAYER = 12;
const clamp = THREE.MathUtils.clamp;
const smooth = THREE.MathUtils.smoothstep;

function makeSkyProbe(rainNight) {
  const cube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType });
  const eye = new THREE.CubeCamera(0.1, 10, cube), sky = new THREE.Scene();
  // Probe only the sky. Normalization leaves the 24-hour environment intensity
  // responsible for the lighting level, including the day-two night multiplier.
  const gain = { value: 1 };
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, toneMapped: false, depthWrite: false,
    uniforms: { ...skyU, uGain: gain, uRainNight: rainNight },
    vertexShader: `varying vec3 dir;
      void main(){ dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `varying vec3 dir; uniform vec3 uHor,uTop,uSunDir,uMoonDir,uSunCol;
      uniform float uSunUp,uNight,uGain,uRainNight; uniform vec4 uCloud;
      void main(){
        vec3 d=normalize(dir);
        vec3 c=mix(uHor,uTop,pow(max(d.y,0.0),0.55));
        float s=max(0.0,dot(d,uSunDir)), m=max(0.0,dot(d,uMoonDir));
        c+=uSunCol*uSunUp*(0.28*pow(s,8.0)+0.75*pow(s,100.0))*(1.0-0.75*uCloud.x);
        c+=vec3(0.13,0.18,0.24)*pow(m,25.0)*uNight;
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
      ...skyU.uSunDir.value.toArray(), ...skyU.uMoonDir.value.toArray(), skyU.uSunUp.value, skyU.uCloud.value.x, rainNight.value];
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
  let target, lastAt = -Infinity, lastPower = -1, lastDoor = -1;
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
  function draw(size, now, outdoors, tier, force, warm = false) {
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

    const scale = tier >= 2 && !force ? 0.25 : 0.5;
    const w = Math.max(2, Math.floor(size.x * scale)), h = Math.max(2, Math.floor(size.y * scale));
    const changed = !target || target.width !== w || target.height !== h;
    const cut = lastEye.distanceToSquared(camera.position) > 0.5 || lastRotation.angleTo(camera.quaternion) > 0.16;
    const power = porch?.intensity || 0, opening = door?.k || 0;
    const changedLight = Math.abs(power - lastPower) > 0.08 || Math.abs(opening - lastDoor) > 0.08;
    if (wasActive && !force && !cut && !changed && !changedLight && now - lastAt < [32, 80, 140][tier]) {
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
    lastEye.copy(camera.position); lastRotation.copy(camera.quaternion); lastAt = now;
    lastPower = power; lastDoor = opening;
  }
  return { uniforms, draw, invalidate() { lastAt = -Infinity; } };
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
    uniform mat4 invProj, camWorld; uniform float amount;
    ${porchLookup}
    void main() {
      vec3 c=texture2D(src,uv0).rgb;
      vec4 hit=invProj*vec4(uv0*2.0-1.0,texture2D(tDepth,uv0).r*2.0-1.0,1.0);
      vec3 o=camWorld[3].xyz, ray=mat3(camWorld)*(hit.xyz/hit.w);
      float farT=length(ray); ray/=max(0.0001,farT);
      vec3 offset=o-uPorchPos;
      const float radius=2.35;
      float mid=-dot(offset,ray), h=radius*radius-dot(offset+mid*ray,offset+mid*ray);
      if(h>0.0 && uPorchPower>0.0 && amount>0.0005) {
        float a=max(0.0,mid-sqrt(h)), b=min(farT,mid+sqrt(h));
        if(b>a) {
          float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
          float stepT=(b-a)/12.0, sum=0.0;
          for(int i=0;i<12;i++) {
            vec3 p=o+(a+(float(i)+jitter)*stepT)*ray, d=p-uPorchPos;
            float d2=dot(d,d), edge=1.0-smoothstep(0.08,1.0,d2/(radius*radius));
            edge*=edge;
            // Keep interior wall leaks suppressed without slicing open air past the wall corner.
            float wallSpan=1.0-smoothstep(1.95,2.35,abs(p.x));
            float exterior=mix(1.0,smoothstep(-0.36,0.06,p.z-uPorchPos.z),wallSpan);
            if(exterior>0.0) sum+=exterior*edge*exp(-0.46*d2)*porchVisibility(d,0.025)/(0.30+d2);
          }
          c+=vec3(1.0,0.46,0.16)*amount*uPorchPower*sum*stepT;
        }
      }
      gl_FragColor=vec4(c,1.);
    }`, { ...porch, src: source, tDepth: { value: sceneTarget.depthTexture },
      invProj: { value: camera.projectionMatrixInverse }, camWorld: { value: camera.matrixWorld }, amount: { value: 0 } });
  const fixtures = [...layers].filter(([name])=>/^(ceiling_light_|hall_pendant_|stove_fire$)/.test(name))
    .map(([name,group])=>({light:group.children.find(o=>o.isPointLight),fire:name==='stove_fire'}))
    .filter(f=>f.light);
  const centers = Array.from({length: Math.max(1,fixtures.length)},()=>new THREE.Vector4());
  const position = new THREE.Vector3();
  // Integrate a compact quadratic density along the visible part of the view ray.
  // Signed power distinguishes the smaller fire lobe in front of the iron opening.
  const air = pass('indoor-air', `varying vec2 uv0; uniform sampler2D src,tDepth;
    uniform mat4 invProj,camWorld; uniform vec4 centers[${centers.length}]; uniform int count; uniform float weight;
    void main(){
      vec3 c=texture2D(src,uv0).rgb;
      vec4 hit=invProj*vec4(uv0*2.-1.,texture2D(tDepth,uv0).r*2.-1.,1.);
      vec3 o=camWorld[3].xyz, ray=mat3(camWorld)*(hit.xyz/hit.w);
      float endT=length(ray); ray/=max(.0001,endT);
      for(int i=0;i<${centers.length};i++){
        if(i>=count)break;
        vec4 lamp=centers[i]; bool fire=lamp.w<0.;
        float radius=fire?.28:.32;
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
          float baseY=downstairs?lamp.y-radius:2.25;
          float midY=o.y+.5*(a+b)*ray.y;
          clipSoft=smoothstep(0.,.06,capY-midY)*smoothstep(0.,.06,midY-baseY);
        }
        a-=mid; b-=mid;
        float density=(b-a)*(h2-(a*a+a*b+b*b)/3.)/(radius*radius);
        c+=weight*abs(lamp.w)*density*(h2/(radius*radius))*clipSoft
          *(fire?vec3(.128,.054,.017):proximity*vec3(.016,.009,.0035));
      }
      gl_FragColor=vec4(c,1.);
    }`, {src:source,tDepth:{value:sceneTarget.depthTexture},invProj:{value:camera.projectionMatrixInverse},
      camWorld:{value:camera.matrixWorld},centers:{value:centers},count:{value:0},weight:{value:0}});
  const reduce = pass('bloom-down', `varying vec2 uv0; uniform sampler2D src; uniform vec2 px; uniform float extract,wetLook,camIn;
    vec3 tap(vec2 d){
      vec3 c=texture2D(src,uv0+d*px).rgb;
      if(extract>0.5){
        float l=max(c.r,max(c.g,c.b));
        float threshold=1.0-0.38*wetLook*smoothstep(0.04,0.40,c.r-c.b);
        threshold=mix(threshold,2.15,camIn);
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
  const output = pass('hq-display', `varying vec2 uv0; uniform sampler2D src,bloom;
    uniform float strength,wetLook,phase;
    void main(){
      vec3 c=texture2D(src,uv0).rgb;
      if(strength>0.0)c+=strength*texture2D(bloom,uv0).rgb;
      float l=dot(c,vec3(.2126,.7152,.0722));
      vec3 tint=mix(vec3(1.0),vec3(1.035,1.,.965),smoothstep(.10,.95,l));
      float vignette=smoothstep(.15,.92,length(uv0*2.0-1.0)*.75);
      c*=mix(vec3(1.),tint*(1.-.085*vignette),wetLook);
      gl_FragColor=vec4(toneMapping(c),1.);
      #include <colorspace_fragment>
      float n=fract(52.9829189*fract(dot(gl_FragCoord.xy+phase,vec2(.06711056,.00583715))))-.5;
      gl_FragColor.rgb+=n*(1.+.32*wetLook)/255.;
    }`, { src: source, bloom: { value: null }, strength: { value: 0 }, wetLook: { value: 0 }, phase: { value: 0 } }, true);
  function blit(mat, from, to) {
    source.value = from.texture;
    pixel.value.set(1/from.width, 1/from.height);
    triangle.material = mat;
    renderer.setRenderTarget(to);
    renderer.render(view,eye);
  }
  function draw(size, tier, outdoors, now, warm, disableBloom = false, camIn = 0) {
    let input = volfog.active ? fogged : sceneTarget;
    const snowy = 1 - smooth(cover.uSnow.value, 0.02, 0.35);
    const rainyNight = outdoors ? porch.uRainNight.value * snowy : 0;
    const density = Math.max(cover.uRain.value, 1 - smooth(scene.fog.far, 25, 110));
    const local = volfog.on && volfog.tier < 2 && tier < 2 && (warm ||
      (outdoors && porch.uPorchPower.value > 0.01 && density > 0.01 && camera.position.distanceToSquared(porch.uPorchPos.value) < 625));
    if (local) {
      mist.uniforms.amount.value = (0.0015 + 0.088 * rainyNight) * density;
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
    if(lit){
      air.uniforms.weight.value=camIn;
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
    output.uniforms.strength.value = count ? 0.055 + 0.345 * rainyNight + (volfog.on ? .10 : .08) * camIn : 0;
    output.uniforms.bloom.value = bright.texture;
    output.uniforms.wetLook.value = rainyNight;
    output.uniforms.phase.value = Math.floor(now * 0.024) % 128;
    blit(output,input,null);
    return local;
  }
  return { fogged, draw, get airLights(){return air.uniforms.count.value;} };
}

async function createHQ(options) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return null;
  const gl = renderer.getContext();
  const sceneTarget = new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, samples: 0,
    depthTexture: new THREE.DepthTexture(4, 4, THREE.UnsignedIntType)
  });
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(sceneTarget);
  const supported = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  renderer.setRenderTarget(previous);
  if (!supported) { sceneTarget.dispose(); return null; }

  let textures;
  try {
    textures = await loadHQTextures(renderer);
  } catch (error) {
    sceneTarget.dispose();
    console.warn('Desktop HQ textures unavailable', error);
    return null;
  }
  const rainNight = { value: 0 };
  let probe;
  try {
    probe = makeSkyProbe(rainNight);
  } catch (error) {
    renderer.setRenderTarget(previous);
    sceneTarget.dispose();
    for (const maps of Object.values(textures)) for (const tex of Object.values(maps)) tex.dispose();
    console.warn('Desktop sky probe unavailable', error);
    return null;
  }
  const porch = makePorch(options, rainNight);
  const mirror = makeMirror(options);
  const exterior = installMaterials({ ...options, textures, cover, fit: roofWx.fit,
    groundY: options.ground.position.y, atlas: probe.texture, mirror: mirror.uniforms, porch: porch.uniforms });
  const interior = makeInterior(options);
  interior.uniforms.uEntrySky = { value: new THREE.Color() };
  finishInteriorHalos(volfog.on);
  installInteriorMaterials(options.model, interior.uniforms, textures.wood);
  const slate = new THREE.Color(0.009, 0.011, 0.014), horizon = new THREE.Color(0.020, 0.024, 0.030);
  setRainNightLighting((rain, night) => {
    const k = smooth(rain, 0.02, 0.55) * night;
    rainNight.value = k;
    if (k <= 0) return;
    const lift = 1 + 1.14 * k;
    skyU.uTop.value.lerp(slate, 0.52 * k).multiplyScalar(lift);
    skyU.uHor.value.lerp(horizon, 0.56 * k).multiplyScalar(lift);
    hemi.color.lerp(horizon, 0.30 * k).multiplyScalar(lift);
    scene.fog.color.copy(skyU.uHor.value);
  });
  // Dither is applied once after ACES, including frames where fog is skipped.
  skyDome.material.onBeforeCompile = sh => {
    sh.uniforms.uRainNight = rainNight;
    sh.fragmentShader = 'uniform float uRainNight;\n' + sh.fragmentShader
      .replace('col = mix(col, cc, ca);', `float cloudBreak = max(dot(d, normalize(vec3(0.90, 0.22, -0.32))), 0.0);
        cc *= 1.0 + 0.14 * uRainNight * pow(cloudBreak, 6.0) * (1.0 - 0.70 * n);
        col = mix(col, cc, ca);`)
      .replace(/^\s*gl_FragColor\.rgb \+= .*\/ 255\.0;.*$/m, '');
  };
  skyDome.material.needsUpdate = true;
  const post = makePost(sceneTarget, porch.uniforms, options.layers);
  const size = new THREE.Vector2();
  const stats = { texturesReady: true, tier: 0, mirrorActive: false, mirrorWidth: 0, environmentMaterials: exterior.size, reason: 'initial' };
  let slow = 0, lastIntensity = NaN;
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
    if (document.hidden || dt <= 0 || dt > 0.25) { slow = 0; return false; }
    slow = dt > 0.024 ? slow + dt : Math.max(0, slow - dt * 0.5);
    if (slow < 2.5) return dt > 0.024 && (stats.tier < 3 || (volfog.active && volfog.tier < 2));
    slow = 0;
    if (stats.tier < 3) { stats.tier++; stats.reason = 'HQ frame time'; }
    else if (volfog.active && volfog.tier < 2) { volfog.tier++; stats.reason = 'fog frame time'; }
    else return false;
    return true;
  }
  function draw(outdoors, groundY, sunD, now, { capture = false, warm = false, disableBloom = false, casterMotion = false } = {}) {
    if (trees && (outdoors || warm)) {
      trees.update(camera.position, camera, capture || warm);
      stats.spruceCount = trees.count;
      stats.spruceVisibleOverflow = trees.visibleOverflow;
      stats.spruceIntroBlend = Number((trees.introBlend ?? 1).toFixed(3));
      if (capture) stats.legacySpruceCrownsInView = trees.legacyCrownsInView(camera);
    }
    renderer.getDrawingBufferSize(size);
    if (sceneTarget.width !== size.x || sceneTarget.height !== size.y) sceneTarget.setSize(size.x, size.y);
    if (outdoors || warm) probe.update(now, capture || warm);
    if (lastIntensity !== scene.environmentIntensity) {
      lastIntensity = scene.environmentIntensity;
      for (const mat of exterior) mat.envMapIntensity = lastIntensity;
    }
    const p=camera.position;
    const camIn=(1-smooth(Math.max(Math.abs(p.x),Math.abs(p.z)),1.64,2.04))
      *(1-smooth(p.y+.72*Math.abs(p.x),4.02,4.28));
    indoorU.uCamIn.value=camIn;
    interior.uniforms.uEntrySky.value.copy(skyU.uHor.value).lerp(skyU.uTop.value,.35)
      .multiplyScalar(1.5*skyU.uSunUp.value);
    const tier = capture || warm ? 0 : stats.tier;
    porch.update(performance.now(), tier, warm, capture);
    interior.update(performance.now(), tier, capture, warm, casterMotion);
    Object.assign(stats, interior.stats);
    mirror.draw(size, now, outdoors, tier, capture || warm, warm);
    stats.mirrorActive = !!mirror.uniforms.uMirrorReady.value;
    stats.mirrorWidth = stats.mirrorActive ? mirror.uniforms.uMirror.value.image.width : 0;
    post.fogged.setSize(size.x, size.y);
    const tris = volDrawHDR(sceneTarget, outdoors, groundY, sunD, now, warm, post.fogged);
    stats.localMist = post.draw(size, tier, outdoors, now, warm, disableBloom, camIn);
    stats.indoorAirLights = post.airLights;
    stats.bloomLevels = disableBloom ? 0 : 3 - tier;
    stats.porchShadowUpdates = porch.renders;
    stats.porchShadowActive = !!porch.uniforms.uPorchShadow.value;
    stats.doorSpill = porch.uniforms.uDoorSpill.value;
    return tris;
  }
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    mirror.invalidate(); porch.invalidate(); interior.invalidate();
    probe.update(performance.now(), true);
    volfog.sunDirty = true;
  });
  return { draw, tick, stats, setTrees, invalidate() { mirror.invalidate(); interior.invalidate(); }, sceneTarget };
}

export { createHQ };

