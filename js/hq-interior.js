import * as THREE from 'three';
import { camera, renderer, scene } from './core.js';
import { roomOf } from './time-of-day.js';
import { replaceContactHost } from './interact.js';

// Each row contains six radial-depth faces. Two rows per emitter allow atomic publication.
const FACE = 256, RANGE = 5, COLS = 6, ROWS = 4;
const axes = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const ups = [[0,-1,0],[0,-1,0],[0,0,1],[0,0,-1],[0,-1,0],[0,-1,0]];
export const interiorLookup = `
uniform sampler2D uInteriorDepth;
uniform vec4 uStoveSlot, uRoomSlot;
uniform float uInteriorFace;
// The point is inside a closed iron box. Outside the box a ray can only
// escape through the front opening, including when the cached slot is cold.
float fireboxAperture(vec3 p) {
  vec3 d=p-uStoveSlot.xyz;
  if(all(greaterThan(p,vec3(1.13,.13,-1.62))) && all(lessThan(p,vec3(1.67,.87,-1.19)))) return 1.;
  if(d.z<=0. || p.z< -1.19) return 0.;
  vec2 aperture=uStoveSlot.xy+d.xy*((-1.19-uStoveSlot.z)/d.z);
  float distOut=max(0.,p.z-(-1.19));
  float pen=.02+.085*distOut;
  vec2 rim=smoothstep(vec2(1.295,.435)-pen,vec2(1.295,.435)+pen,aperture)
    *(1.-smoothstep(vec2(1.605,.795)-pen,vec2(1.605,.795)+pen,aperture));
  return rim.x*rim.y;
}
float interiorVisibility(vec3 p, vec4 slot) {
  vec3 d=p-slot.xyz, a=abs(d);
  float len=length(d);
  if(slot.w<0. || len<0.035 || len>=5.) return 1.;
  float f; vec2 uv;
  if(a.x>=a.y && a.x>=a.z) {
    f=d.x>0.?0.:1.; uv=vec2(d.x>0.?-d.z:d.z,-d.y)/a.x;
  } else if(a.y>=a.z) {
    f=d.y>0.?2.:3.; uv=vec2(d.x,d.y>0.?d.z:-d.z)/a.y;
  } else {
    f=d.z>0.?4.:5.; uv=vec2(d.z>0.?d.x:-d.x,-d.y)/a.z;
  }
  vec2 origin=vec2(f*256.,slot.w*256.);
  vec2 px=(0.5+0.5*uv)*uInteriorFace;
  float sum=0.;
  for(int i=0;i<4;i++) {
    vec2 offset=vec2(float(i%2),float(i/2))-.5;
    vec2 texel=clamp(px+offset,vec2(.5),vec2(uInteriorFace-.5));
    float hit=textureLod(uInteriorDepth,(origin+texel)/vec2(1536.,1024.),0.).r*5.;
    sum+=smoothstep(len-.032,len-.012,hit);
  }
  return sum*.25;
}`;

function shown(o, cameraHidden = null) {
  for (; o && o !== scene; o=o.parent) if (!o.visible && o !== cameraHidden) return false;
  return o === scene;
}

function makeLinearContactMat() {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = (i + 0.5) / (N / 2) - 1, v = (j + 0.5) / (N / 2) - 1;
    const r = Math.min(1, Math.hypot(u, v));
    const t = Math.max(0, 1 - r);
    // Smooth radial contact AO in linear space (~0.62 center -> 1.0 outer edge).
    const g = Math.round(255 * (1 - 0.38 * t * t * (3 - 2 * t)));
    const p = (j * N + i) * 4;
    data[p] = data[p + 1] = data[p + 2] = g; data[p + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return new THREE.MeshBasicMaterial({
    map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false,
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor
  });
}

// The loader merges each layer by material. Recover the support regions
// from actual low vertices via spatial clustering, so three-legged stools never
// split a centered leg across quadrants and patches follow splayed legs cleanly.
function makeContacts(model, layers) {
  const legacy=model.getObjectByName('contact_shadow');
  if (!legacy) return ()=>{};
  // Legacy contact shadows use an sRGB canvas texture; switch to linear space
  // when rendering into the HQ linear HDR buffer so shadows do not crush black.
  for (const cname of ['contact_shadow', 'contact_shadow_round']) {
    const obj = model.getObjectByName(cname);
    if (obj?.material?.map && obj.material.map.colorSpace === THREE.SRGBColorSpace) {
      obj.material.map.colorSpace = THREE.NoColorSpace;
      obj.material.map.needsUpdate = true;
    }
  }
  const floor=[];
  // Multi-primitive deck boards become separate runtime layers during merge.
  // The stone subfloor sits five centimetres below the kitchen planks.
  for (const [name, group] of layers) {
    if (/^(floor_interior$|base_floor_interior$|deck_(raised|lower|toilet)_|loft_deck$|living_rug$|loft_rug$|entry_doormat$)/.test(name))
      group.traverse(o => { if (o.isMesh) floor.push(o); });
  }
  if(!floor.length)return ()=>{};
  const feet=[], v=new THREE.Vector3(), mid=new THREE.Vector3();
  for(const name of ['dining_stool_1','dining_stool_2','entry_bench_stool','loft_bed','living_coffee_table','stove_iron_body','loft_bedside_table']){
    const host=layers.get(name);
    if(!host)continue;
    const bounds=new THREE.Box3().setFromObject(host);
    bounds.getCenter(mid);
    const lowPts=[];
    host.traverse(o=>{
      if(!o.isMesh || o.isInstancedMesh)return;
      const pos=o.geometry.attributes.position;
      for(let i=0;i<pos.count;i++){
        v.fromBufferAttribute(pos,i).applyMatrix4(o.matrixWorld);
        if(v.y<=bounds.min.y+.025) lowPts.push(v.clone());
      }
    });
    if(!lowPts.length)continue;
    // Cluster nearby low vertices into distinct feet (merging overlapping rings,
    // including closely spaced bed headboard rails and draped bedding folds).
    const clusters=[];
    for(const pt of lowPts){
      let target=null;
      for(const c of clusters){
        if(pt.x>=c.min.x-.13 && pt.x<=c.max.x+.13 && pt.z>=c.min.z-.13 && pt.z<=c.max.z+.13){
          if(!target){ target=c; c.expandByPoint(pt); }
          else { target.union(c); c.makeEmpty(); }
        }
      }
      if(!target) clusters.push(new THREE.Box3().expandByPoint(pt));
    }
    const parts=clusters.filter(b=>!b.isEmpty());
    if(!parts.length)continue;
    const support = { host, replaced: false };
    // Solid continuous bases (e.g. tree-stump coffee table) form one cluster: emit a
    // single elliptical soft linear AO patch instead of overlapping quadrants.
    const singleBase = parts.length === 1;
    for(const b of parts){
      const point=host.worldToLocal(b.getCenter(new THREE.Vector3()).setY(bounds.min.y));
      const width = singleBase ? b.max.x-b.min.x+.18 : Math.min(.42,b.max.x-b.min.x+.13);
      const length = singleBase ? b.max.z-b.min.z+.18 : Math.min(.42,b.max.z-b.min.z+.13);
      feet.push({support,point,width,length,
        last:new THREE.Matrix4(),visible:null});
    }
  }
  if(!feet.length)return ()=>{};
  const batch=new THREE.InstancedMesh(legacy.geometry,makeLinearContactMat(),feet.length);
  batch.name='hq_support_contacts';batch.raycast=()=>{};batch.frustumCulled=false;
  model.add(batch);
  const ray=new THREE.Raycaster(), down=new THREE.Vector3(0,-1,0);
  const matrix=new THREE.Matrix4(), inverse=new THREE.Matrix4();
  ray.firstHitOnly=true;ray.far=.18;
  let next=0;
  return (now,force)=>{
    if(!force&&now<next)return;
    next=now+125;
    inverse.copy(model.matrixWorld).invert();
    feet.forEach((foot,i)=>{
      const {support,point}=foot, host=support.host;
      host.updateWorldMatrix(true,false);
      const visible=shown(host);
      if(!force&&foot.visible===visible&&foot.last.equals(host.matrixWorld))return;
      foot.last.copy(host.matrixWorld);foot.visible=visible;
      v.copy(point).applyMatrix4(host.matrixWorld);v.y+=.12;
      ray.set(v,down);
      const hit=visible&&ray.intersectObjects(floor,false).find(h=>shown(h.object) && h.object.material.visible);
      matrix.makeScale(0,0,0);
      if(hit && hit.distance>=.055) {
        matrix.makeScale(foot.width,1,foot.length).setPosition(v.x,hit.point.y+.002,v.z).premultiply(inverse);
        if (!support.replaced) {
          replaceContactHost(host);
          support.replaced = true;
        }
      }
      batch.setMatrixAt(i,matrix);batch.instanceMatrix.needsUpdate=true;
    });
  };
}

export function makeInterior({ layers, model, toggles, cameraHiddenNoren }) {
  const uniforms = {
    uInteriorDepth: { value:null }, uInteriorFace:{ value:FACE },
    uStovePower: { value:0 },
    uStoveSlot:{ value:new THREE.Vector4(1.4,.62,-1.3,-1) },
    uRoomSlot:{ value:new THREE.Vector4(0,0,0,-1) }
  };
  const stats = { interiorFaces:0, interiorStoveReady:false, interiorKey:null, interiorChangedCaster:null };
  const contacts=makeContacts(model,layers);
  contacts(0,true);
  const lightOf = group => group?.children.find(o=>o.isPointLight);
  const fire = lightOf(layers.get('stove_fire'));
  // The enclosed flame has its own directional spill and iron bounce.
  if (fire) fire.userData.fillK = 0;
  const fireDoor = toggles?.get('stove_door');
  const lamps = [...layers].filter(([name])=>/^(hall_pendant_|ceiling_light_|wall_lamp$)/.test(name))
    .map(([name,g])=>({name,light:lightOf(g)})).filter(x=>x.light);
  const target = new THREE.WebGLRenderTarget(FACE*COLS,FACE*ROWS,{
    format:THREE.RedFormat, type:THREE.HalfFloatType, minFilter:THREE.NearestFilter, magFilter:THREE.NearestFilter
  });
  const old = renderer.getRenderTarget();
  let available=false;
  try {
    renderer.setRenderTarget(target);
    const gl=renderer.getContext();
    available=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
  } finally { renderer.setRenderTarget(old); }
  if (!available) {
    target.dispose();
    return { uniforms,stats,update(now){contacts(now,false);uniforms.uStovePower.value=fire && shown(fire)?fire.intensity:0;},invalidate(){} };
  }
  target.scissorTest=true;
  uniforms.uInteriorDepth.value=target.texture;
  const eye=new THREE.PerspectiveCamera(90,1,.015,RANGE);
  const origin={value:new THREE.Vector3()}, aim=new THREE.Vector3();
  const depth=new THREE.ShaderMaterial({side:THREE.DoubleSide,toneMapped:false,
    uniforms:{origin},vertexShader:`varying vec3 p;
      void main(){vec4 w=modelMatrix*vec4(position,1.);p=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader:`varying vec3 p;uniform vec3 origin;
      void main(){gl_FragColor=vec4(vec3(length(p-origin)/5.),1.);}`});
  const casters=new THREE.Scene(), members=[];
  casters.background=new THREE.Color(1,1,1);
  model.updateWorldMatrix(true,true);
  model.traverse(source=>{
    if(!source.isMesh || source.isInstancedMesh || source.isSkinnedMesh ||
      !/^(log_|roof|floor_interior|base_floor|deck_|interior_platform|loft_|living_|dining_|stove_|dry_sink|sink_(water_bucket|slop_pail)|entry_|toilet_|door_|hall_pendant|take_|wall_pot)/.test(source.parent?.name)) return;
    const m=source.material;
    if(!m.isMeshStandardMaterial || m.transparent || m.transmission>0 || m.userData.hqStoveGlass ||
      /glass|bulb|flame|fire_(core|mid|outer)|embers|halo/i.test(m.name)) return;
    const cloth=source.parent.name==='entry_noren';
    const proxy=new THREE.Mesh(cloth?source.geometry.clone():source.geometry,depth);
    if(!source.geometry.boundingSphere) source.geometry.computeBoundingSphere();
    proxy.boundingSphere=source.geometry.boundingSphere.clone();
    proxy.matrixAutoUpdate=proxy.matrixWorldAutoUpdate=false;
    casters.add(proxy);
    members.push({source,proxy,cloth});
  });
  const slots = [uniforms.uStoveSlot, uniforms.uRoomSlot].map((uniform, i) => ({
    uniform, row: 2*i, light: null, pos: new THREE.Vector3(),
    checks: members.map(() => ({ matrix: new THREE.Matrix4(), version: -1, on: false })),
    dirty: true, next: 0
  }));
  let job=null, key=null, oldSize=0, active=false;
  let lastDoor = fireDoor?.k, doorSettlesAt = 0;
  const location=new THREE.Vector3();
  function chooseKey() {
    let best = null, bestScore = 0;
    const room = roomOf(camera.position);
    for (const lamp of lamps) {
      if (!lamp.light.intensity || !shown(lamp.light)) continue;
      lamp.light.getWorldPosition(location);
      const isWallFocus = lamp.name === 'wall_lamp' && room === 0;
      const weight = (roomOf(location) === room ? 2 : 1) * (lamp === key ? 1.4 : 1) * (isWallFocus ? 1.75 : 1);
      const score = weight * lamp.light.intensity / (.6 + location.distanceToSquared(camera.position));
      if (score > bestScore) {
        best = lamp;
        bestScore = score;
      }
    }
    return best;
  }
  function invalidate() {
    job = null;
    for (const slot of slots) {
      slot.dirty = true;
      slot.next = 0;
      slot.uniform.value.w = -1;
    }
  }
  function prepare(slot,light,now,force,fullQuality) {
    light.getWorldPosition(location);
    const relocated = slot.light !== light || !slot.pos.equals(location);
    let changed = slot.dirty || relocated;
    if(!changed && !force && now<slot.next) return false;
    slot.next=now+140; slot.pos.copy(location); slot.light=light;
    const hidden=cameraHiddenNoren?.();
    for(let i=0;i<members.length;i++){
      const {source,proxy,cloth}=members[i], state=slot.checks[i];
      const on=shown(source,hidden) && source.material.visible && (source.layers.isEnabled(0)||source.layers.isEnabled(5));
      if(on) source.updateWorldMatrix(true,false);
      const version=source.geometry.attributes.position.version;
      if(state.on!==on || (on && (!state.matrix.equals(source.matrixWorld)||state.version!==version))){
        changed=true;
        stats.interiorChangedCaster=source.parent.name;
      }
      state.on=proxy.visible=on;
      if(on){
        state.matrix.copy(source.matrixWorld);
        proxy.matrixWorld.copy(state.matrix);
        if(cloth && proxy.userData.positionVersion!==version){
          const pos=proxy.geometry.attributes.position;
          pos.copyArray(source.geometry.attributes.position.array);
          pos.needsUpdate=true;
          proxy.userData.positionVersion=version;
        }
        state.version=version;
      }
    }
    if(!changed)return false;
    slot.dirty = false;
    // Recheck next frame during motion. An unchanged check restores the idle interval.
    if (fullQuality) slot.next = 0;
    const previousRow = !relocated && (fullQuality || slot === slots[1]) ? slot.uniform.value.w : -1;
    slot.uniform.value.set(location.x, location.y, location.z, previousRow);
    job = { slot, face: 0, row: slot.row ^ 1 };
    origin.value.copy(location);
    return true;
  }
  function face(size) {
    const {slot,row}=job, i=job.face++;
    eye.position.copy(slot.pos);eye.up.fromArray(ups[i]);
    eye.lookAt(aim.fromArray(axes[i]).add(eye.position));
    target.viewport.set(i*FACE,row*FACE,size,size);
    target.scissor.copy(target.viewport);
    renderer.setRenderTarget(target);
    renderer.render(casters,eye);
    stats.interiorFaces++;
    if (job.face === 6) {
      slot.row = row;
      slot.uniform.value.w = row;
      job = null;
    }
  }
  function update(now,tier,force=false,warm=false,casterMotion=false) {
    const p=camera.position;
    uniforms.uStovePower.value=fire && shown(fire)?fire.intensity:0;
    const inside=Math.max(Math.abs(p.x),Math.abs(p.z))<1.95 && p.y<4.4-.72*Math.abs(p.x);
    if(inside||warm)contacts(now,force||warm);
    if((!inside&&!warm)||tier===3||!model.visible){
      if(active) invalidate();
      active=false;
      stats.interiorStoveReady=false;
      stats.interiorKey=null;
      return;
    }
    active=true;
    const size=tier===0?FACE:FACE/2;
    if (size !== oldSize) {
      invalidate();
      oldSize = size;
      uniforms.uInteriorFace.value = size;
    }
    key=tier<2?chooseKey():null;
    const doorMoved = fireDoor && fireDoor.k !== lastDoor;
    if (doorMoved) {
      lastDoor = fireDoor.k;
      if (tier !== 0) doorSettlesAt = now + 80;
    }
    const stoveActive = fire && (fire.intensity > 0 || warm) && (tier === 0 || force || warm || now >= doorSettlesAt);
    const lights=[stoveActive ? fire : null,key?.light];
    if ((force || warm) && job) {
      // A capture after a camera cut must start from the current caster pose.
      job.slot.dirty = true;
      job = null;
    }
    for (const [i, slot] of slots.entries()) {
      if (lights[i] && slot.light === lights[i]) continue;
      if (job?.slot === slot) job = null;
      slot.dirty = true;
      slot.uniform.value.w = -1;
    }
    const previous = renderer.getRenderTarget(), pending = renderer.shadowMap.needsUpdate;
    try {
      renderer.shadowMap.needsUpdate = false;
      // Visit each emitter once. A moving stove and room lamp can both publish
      // this frame without one repeatedly taking the other's face budget.
      const fullQuality = tier === 0;
      const checkNow = force || warm || (fullQuality && (doorMoved || casterMotion));
      if (fullQuality || force || warm) {
        for (const [n, slot] of slots.entries()) {
          if (lights[n] && prepare(slot, lights[n], now, checkNow, fullQuality)) {
            while (job) face(size);
          }
        }
      } else if (job || slots.some((slot,n) => lights[n] && prepare(slot,lights[n],now,false,false))) {
        face(size);
      }
    } finally {
      renderer.setRenderTarget(previous);
      renderer.shadowMap.needsUpdate = pending;
    }
    stats.interiorStoveReady = slots[0].uniform.value.w >= 0;
    stats.interiorKey = slots[1].uniform.value.w >= 0 ? key?.name : null;
  }
  return {uniforms,stats,update,invalidate};
}
