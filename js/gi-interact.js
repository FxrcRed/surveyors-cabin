import * as T from 'three';
import {walkHeight,boundary} from './gi-shore.js';

const smooth=x=>T.MathUtils.smoothstep(x,0,1);
const half=Math.PI/2;
// Only accept known expressions from parts_meta, never execute asset strings.
const angles={
  'k * Math.PI / 2':k=>half*k,
  '-k * Math.PI / 2':k=>-half*k,
  '-k * Math.PI':k=>-Math.PI*k,
  'Math.PI / 4 - k * Math.PI / 2':k=>half*(.5-k),
  'k * 0.2':k=>.2*k,
  '-k * Math.PI * 0.53':k=>-Math.PI*.53*k,
  'k * 0.35':k=>.35*k,
  'k * 1.4':k=>1.4*k,
  '-1.7 * smooth01((k - 0.35) / 0.65)':k=>-1.7*smooth((k-.35)/.65),
  '1.45 * smooth01(k / 0.4)':k=>1.45*smooth(k/.4),
  'k * Math.PI * 0.75':k=>Math.PI*.75*k
};
const slides={desk_drawer:[.3,0,0],bedside_drawer:[0,0,.2],loft_ladder:[0,0,.6],
  entry_toilet_lid:[0,.008,0],slop_pail_lid:[0,.12,0]};
const angleLimits={
  dry_sink_door_1:k=>-.90*k,
  entry_washstand_tank_lid:k=>.98*k,
  stove_reservoir_lid:k=>-Math.PI*.49*k,
  living_cabinet_door_3:k=>1.50*k,
  loft_cabinet_door_1:k=>-1.46*k,
  loft_cabinet_door_2:k=>1.46*k,
  loft_cabinet_door_3:k=>-1.46*k,
  loft_cabinet_door_4:k=>1.46*k,
  entry_washstand_tap:k=>Math.PI*.5*k
};
export const views={
  Kitchen:[[-.53,1.64,.52],[1.14,1.06,-.65],73],
  Desk:[[-.42,1.46,-.35],[-1.22,1.15,-1.1],54],
  Porch:[[.43,1.61,4.45],[0,1.41,1.6],70],
  Trail:[[.67,1.64,9],[1.35,.82,15],63],
  Dock:[[2,1.06,24],[2,.1,35],66],
  Loft:[[.48,3.17,1.05],[-.42,2.90,-.92],63],
  'Free Walk':[[.12,1.64,.38],[.4,1.32,-1.1],75]
};

export function controls({nodes,model,camera,obstacles},surface,nolock,prompt,onToggle){
  const toggles=new Map(), actions=[];
  for(const [name,o] of nodes){
    const d=o.userData;
    if(d.giStatic||name==='dining_table_rope')continue;
    const key=d.parent||d.follow||(name==='stove_firebox'?'stove_fire':name);
    if(!toggles.has(key)){
      const k=+(!!nodes.get(key).userData.closeOnLoad||['loft_gate','stove_fire','hall_pendant_north','hall_pendant_south','entry_porch_lamp'].includes(key));
      toggles.set(key,{k,on:!!k,target:k});
    }
    o.traverse(m=>{if(m.isMesh)m.userData.action=key});
    if(d.parent)nodes.get(d.parent).attach(o);
    const axis=Array.isArray(d.axis)?new T.Vector3(...d.axis).normalize():new T.Vector3();
    if(!Array.isArray(d.axis))axis[d.axis||'y']=1;
    const slide=d.slide&&new T.Vector3(...slides[name]);
    const base=o.position.clone();
    if(d.angle||slide)actions.push(()=>{
      const k=smooth(toggles.get(key).k);
      if(d.angle)o.setRotationFromAxisAngle(axis,(angleLimits[name]||angles[d.angle])(k));
      if(slide)o.position.copy(base).addScaledVector(slide,k);
      if(name==='dining_leaf')nodes.get('dining_table_rope').visible=k<.05;
    });
  }
  function toggle(key,value,instant=false){
    const t=toggles.get(key);
    const next=value===undefined?+!t.on:+value;
    const changed=next!==t.target;
    t.target=next;
    t.on=t.target>0;
    if(instant){t.k=t.target;dirty=true}
    else if(changed&&onToggle)onToggle(key,t.on,!!nodes.get(key)?.userData?.closeOnLoad);
  }
  const keys=new Set(),ray=new T.Raycaster(),center=new T.Vector2();
  ray.far=3.3;
  let changingHeight=false,loft=false,dirty=true,hover='',active=false,drag=null;
  let bobPhase=0,bobAmount=0;
  function setPose({pos,tgt,fov=73}){
    velocity.set(0,0,0);
    bobPhase=0;bobAmount=0;
    camera.position.fromArray(pos);
    camera.lookAt(...tgt);
    camera.fov=fov;
    camera.updateProjectionMatrix();
    changingHeight=false;
    loft=pos[1]>2.3;
    dirty=true;
  }
  function jump(name){
    const [pos,tgt,fov]=views[name];
    setPose({pos,tgt,fov});
  }
  function actionVerb(key){
    const t=toggles.get(key),d=nodes.get(key)?.userData||{};
    if(!t)return '';
    if(key==='stove_fire')return t.on?'Extinguish':'Light';
    if(d.power||/tap$/.test(key))return t.on?'Turn off':'Turn on';
    if(key==='loft_gate')return t.on?'Raise':'Lower';
    if(key==='loft_ladder')return t.on?'Slide back':'Pull out';
    if(key==='dining_leaf')return t.on?'Fold':'Extend';
    if(d.closeOnLoad||key==='door_wood'||key==='stove_door'||key==='toilet_door_A')return t.on?'Open':'Close';
    return t.on?'Close':'Open';
  }
  function aim(){
    camera.updateMatrixWorld();
    ray.setFromCamera(center,camera);
    const hit=ray.intersectObject(model).find(h=>h.object.visible&&h.object.parent.visible);
    hover=hit?.object.userData.action||'';
    const title=({door_wood:'front door',stove_fire:'stove fire',dining_leaf:'folding table'})[hover]||hover.replace(/_[AB]$/,'').replaceAll('_',' ');
    const verb=hover?actionVerb(hover):'';
    prompt.textContent=hover?`E · ${verb} ${title}`:'';
    dirty=false;
  }
  function enter(){
    active=true;
    document.activeElement?.blur?.();
    if(!nolock)surface.requestPointerLock()?.catch(()=>{});
  }
  const uiFocused=()=>!!document.activeElement?.closest?.('details,select,input,button');
  addEventListener('blur',()=>{keys.clear();drag=null});
  addEventListener('keydown',e=>{
    if(!active||e.repeat||uiFocused())return;
    keys.add(e.code);
    if(e.code==='KeyE'&&hover){toggle(hover);dirty=true}
    if(e.code==='KeyL')jump(loft?'Free Walk':'Loft');
  });
  addEventListener('keyup',e=>keys.delete(e.code));
  surface.onpointerdown=e=>{
    if(!active)return;
    document.activeElement?.blur?.();
    if(!nolock&&!document.pointerLockElement){enter();return}
    drag=[e.clientX,e.clientY];
    if(!document.pointerLockElement)surface.setPointerCapture(e.pointerId);
  };
  surface.onpointerup=e=>{
    if(drag&&Math.hypot(e.clientX-drag[0],e.clientY-drag[1])<5&&hover)toggle(hover);
    drag=null;
  };
  addEventListener('mousemove',e=>{
    if(!active||(!document.pointerLockElement&&!drag))return;
    camera.rotation.y-=e.movementX*.0024;
    camera.rotation.x=T.MathUtils.clamp(camera.rotation.x-e.movementY*.0024,-1.54,1.54);
    dirty=true;
  });
  // Negative clearance means penetration. Test each solid separately so an
  // escape step can't trade a shallower overlap for crossing another wall.
  const box=(left,right,back,front)=>(x,z)=>Math.max(left-x,x-right,back-z,z-front);
  const solids=[
    boundary,
    box(-2.28,-1.61,-2.28,2.28),box(1.61,2.28,-2.28,2.28),
    box(-2.28,2.28,-2.28,-1.61),
    box(-2.28,-.35,1.61,2.28),box(.35,2.28,1.61,2.28),
    box(-1.7,.72,.65,.91),box(-.74,-.52,1.36,1.7),
    box(-1.7,-1.3,-1.7,.75),box(-.54,1.7,-1.7,-1.23),box(1.04,1.7,-1.7,-.81)
  ];
  // Local hinge-to-tip segments. B folds back toward A in the rest pose.
  function panel(name,x,z,radius){
    const node=nodes.get(name),a=new T.Vector3(),b=new T.Vector3();
    let dx,dz,lengthSq;
    function sync(){
      a.setFromMatrixPosition(node.matrixWorld);
      b.set(x,0,z).applyMatrix4(node.matrixWorld);
      dx=b.x-a.x;dz=b.z-a.z;
      lengthSq=dx*dx+dz*dz;
    }
    function clearance(x,z,normal){
      const t=T.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/lengthSq,0,1);
      const nx=x-a.x-t*dx,nz=z-a.z-t*dz,d=Math.hypot(nx,nz);
      if(normal){
        if(d>1e-8)normal.set(nx/d,nz/d);
        else normal.set(dz,-dx).normalize();
      }
      return d-radius;
    }
    solids.push(clearance);
    return {sync,clearance};
  }
  const doors=[panel('door_wood',0,.98,.15),panel('toilet_door_A',-.342,0,.11),
    panel('toilet_door_B',.342,0,.11)];
  // Both props rotate around Z. Project their pivot-relative bounds after
  // the live tilt and slide, then expand by the player's horizontal radius.
  function footprint(name,min,max){
    const node=nodes.get(name),local=new T.Box3(new T.Vector3(...min),new T.Vector3(...max));
    const world=new T.Box3();
    solids.push((x,z)=>Math.max(world.min.x-x,x-world.max.x,world.min.z-z,z-world.max.z));
    return (enabled=true)=>enabled?world.copy(local).applyMatrix4(node.matrixWorld).expandByScalar(.11):world.makeEmpty();
  }
  const ladder=footprint('loft_ladder',[.005,-2.195,-.203],[.05,.046,.203]);
  const table=footprint('dining_leaf',[-.058,0,-.601],[0,.366,.6]);
  function allowed(x,z){
    const p=camera.position;
    if(loft)return x> -1.27&&x<.52&&Math.abs(z)<1.61;
    if(Math.max(Math.abs(x),Math.abs(z))>2.35)for(const [cx,cz,r] of obstacles){
      if(Math.abs(cz-z)>r)continue;
      const d=(x-cx)**2+(z-cz)**2;
      if(d<r*r&&d<=(p.x-cx)**2+(p.z-cz)**2)return false;
    }
    for(const clearance of solids){
      const next=clearance(x,z);
      if(next<0&&next<=clearance(p.x,p.z))return false;
    }
    return true;
  }
  const normal=new T.Vector2();
  let frontK,toiletK,ladderK,tableK;
  function separateDoors(){
    const p=camera.position;
    // A jamb or the other leaf can clip a correction. Recompute the
    // nearest point after sliding, with a finite bound for tight corners.
    for(let i=0;i<8;i++){
      const beforeX=p.x,beforeZ=p.z;
      for(const door of doors){
        const depth=-door.clearance(p.x,p.z,normal);
        if(depth<=0)continue;
        const x=p.x+normal.x*(depth+.0001),z=p.z+normal.y*(depth+.0001);
        if(allowed(x,z)){p.x=x;p.z=z}
        else {
          if(allowed(x,p.z))p.x=x;
          if(allowed(p.x,z))p.z=z;
        }
      }
      if(p.x===beforeX&&p.z===beforeZ)break;
    }
  }
  function syncSolids(){
    const l=toggles.get('loft_ladder').k,t=toggles.get('dining_leaf').k;
    if(l!==ladderK)ladder();
    if(t!==tableK)table(t>.35);
    ladderK=l;tableK=t;
    const front=toggles.get('door_wood').k,toilet=toggles.get('toilet_door_A').k;
    if(front===frontK&&toilet===toiletK)return;
    for(const door of doors)door.sync();
    frontK=front;toiletK=toilet;
    if(!loft)separateDoors();
  }
  const dir=new T.Vector3(), velocity=new T.Vector3();
  function update(dt){
    let moved=false;
    for(const t of toggles.values()){
      if(t.target===t.k)continue;
      t.k+=T.MathUtils.clamp(t.target-t.k,-dt*2.4,dt*2.4);
      if(Math.abs(t.target-t.k)<1e-6)t.k=t.target;
      moved=true;
    }
    if(moved||dirty){
      actions.forEach(fn=>fn());
      model.updateMatrixWorld();
      syncSolids();
      dirty=true;
    }
    const p=camera.position;
    const crouch=keys.has('KeyC');
    const running=!crouch&&(keys.has('ShiftLeft')||keys.has('ShiftRight'));
    dir.set(+keys.has('KeyD')-keys.has('KeyA'),0,+keys.has('KeyS')-keys.has('KeyW')).normalize()
      .applyAxisAngle(camera.up,camera.rotation.y).multiplyScalar(crouch?.85:running?3.8:1.65);
    velocity.lerp(dir,1-Math.exp(-dt*18));
    const speed=Math.hypot(velocity.x,velocity.z);
    const walking=speed>.15&&dir.lengthSq()>.01;
    if(crouch!==update.crouched||velocity.lengthSq()>.00001||bobAmount>.0004)changingHeight=true;
    if(changingHeight){
      const oldX=p.x,oldZ=p.z;
      if(allowed(p.x+dt*velocity.x,p.z))p.x+=dt*velocity.x;
      if(allowed(p.x,p.z+dt*velocity.z))p.z+=dt*velocity.z;
      const moved=Math.hypot(p.x-oldX,p.z-oldZ);
      if(walking&&moved>.0005){
        bobPhase+=moved*(running?3.2:crouch?4.4:3.8);
        bobAmount=T.MathUtils.damp(bobAmount,crouch?.007:running?.019:.013,10,dt);
      }else{
        bobAmount=T.MathUtils.damp(bobAmount,0,12,dt);
      }
      const hill=walkHeight(p.x,p.z);
      const baseH=(loft?(crouch?2.88:3.17):(crouch?1.02:1.64))+hill;
      const targetH=baseH+Math.sin(bobPhase)*bobAmount;
      p.y=T.MathUtils.damp(p.y,targetH,14,dt);
      changingHeight=Math.abs(p.y-baseH)>.001||velocity.lengthSq()>.00001||bobAmount>.0004;
      dirty=true;
    }
    update.crouched=crouch;
    update.state={walking,running,crouching:crouch};
    if(dirty)aim();
  }
  jump('Kitchen');
  update.crouched=false;
  update.state={walking:false,running:false,crouching:false};
  return {toggles,toggle,jump,setPose,enter,update};
}
