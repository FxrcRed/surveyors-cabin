import * as T from 'three';
import {load} from './gi-scene.js';
import {controls,views} from './gi-interact.js';

const $=id=>document.getElementById(id);
const times=window.__T=[];
const mark=name=>times.push([name,performance.now()]);
const params=new URLSearchParams(location.search);
const auto=params.has('nolock')||navigator.webdriver;
function progress(n){
  document.querySelector('progress').value=n;
  document.querySelector('output').textContent=n+'%';
}
async function start(){
  const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.42;
  document.body.append(renderer.domElement);
  renderer.setSize(innerWidth,innerHeight);
  const world=await load(renderer,mark,progress);
  const {scene,camera,env,lamps,pipeline}=world;
  const walk=controls(world,renderer.domElement,auto,$('hint'));
  const {toggle,toggles,setPose,jump}=walk;
  const groups={fire:['stove_fire'],ground:lamps.slice(0,7).map(o=>o.name),upper:lamps.slice(7).map(o=>o.name)};
  function setEnv({hour=env.hour,weather=env.weather,fog,lights,door,parts={}}){
    Object.assign(env,{hour,weather,fog});
    $('hour').value=hour;
    $('weather').value=weather;
    if(lights)for(const id of Object.values(groups).flat())toggle(id,lights.includes(id),true);
    if(door!==undefined)toggle('door_wood',door,true);
    for(const [id,v] of Object.entries(parts))toggle(id,v,true);
    walk.update(0);
    world.update(performance.now()/1000,toggles);
  }
  $('hour').onchange=e=>setEnv({hour:+e.target.value});
  $('weather').onchange=e=>setEnv({weather:e.target.value});
  for(const [id,names] of Object.entries(groups))$(id).onchange=e=>names.forEach(n=>toggle(n,e.target.checked));
  for(const key of Object.keys(views))$('view').add(new Option(key,key));
  $('view').onchange=e=>{if(e.target.value)jump(e.target.value);e.target.value=''};
  addEventListener('resize',()=>{
    renderer.setSize(innerWidth,innerHeight);
    pipeline.resize();
    camera.aspect=innerWidth/innerHeight;
    camera.updateProjectionMatrix();
  });
  function getStats(){
    const gl=renderer.getContext(), {programs,memory,render}=renderer.info;
    const counts=programs.map(({program})=>{
      let count=0;
      for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
        const a=gl.getActiveUniform(program,i);
        if([gl.SAMPLER_2D,gl.SAMPLER_CUBE,gl.SAMPLER_2D_ARRAY,gl.SAMPLER_3D,gl.SAMPLER_2D_SHADOW,gl.SAMPLER_CUBE_SHADOW].includes(a.type))count+=a.size;
      }
      return count;
    });
    return {mirrorActive:!!pipeline.mirrorOn.value,programs:programs.length,memory:{...memory},calls:render.calls,triangles:render.triangles,
      maxFragmentSamplers:Math.max(...counts),buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],
      glError:gl.getError(),contextLost:gl.isContextLost(),prewarmMs:Object.fromEntries(times).prewarm};
  }
  // Include the rain pass and back-facing props in the initial upload.
  const saved=env.weather;
  setEnv({weather:'Rain'});
  await pipeline.prepare();
  // Exercise the oblique reflection and upload the shoreline batches before
  // the first walk. compileAsync alone doesn't upload culled instance data.
  jump('Dock');
  world.update(performance.now()/1000,toggles);
  pipeline.draw();
  jump('Kitchen');
  world.update(performance.now()/1000,toggles);
  world.model.traverse(o=>{o.frustumCulled=false});
  pipeline.draw();
  world.model.traverse(o=>{o.frustumCulled=true});
  setEnv({weather:saved});
  pipeline.draw();
  const gl=renderer.getContext(), fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  gl.flush();
  while(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)await new Promise(requestAnimationFrame);
  gl.deleteSync(fence);
  mark('prewarm');
  progress(100);
  window.cabin={scene,camera,renderer,pipeline,toggles,toggle,setPose,setEnv,getStats,env,jump};
  function enter(){
    $('start').hidden=true;
    $('hud').hidden=params.has('capture');
    walk.enter();
  }
  $('enter').onclick=enter;
  if(auto)enter();
  else {
    document.querySelector('progress').hidden=document.querySelector('output').hidden=true;
    $('enter').hidden=false;
  }
  let prev=performance.now();
  function frame(t){
    const dt=T.MathUtils.clamp((t-prev)/1000,0,.05);
    prev=t;
    walk.update(dt);
    world.update(t/1000,toggles);
    if($('hud').querySelector('details').open){
      for(const [id,names] of Object.entries(groups)){
        const n=names.filter(key=>toggles.get(key).on).length;
        $(id).checked=n===names.length;
        $(id).indeterminate=n>0&&n<names.length;
      }
    }
    pipeline.draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
start().catch(e=>{
  document.querySelector('output').textContent=e.message;
  console.error(e);
});
