import * as T from 'three';
import {load} from './gi-scene.js';
import {controls,views} from './gi-interact.js';
import {createAudio} from './gi-audio.js';

const $=id=>document.getElementById(id);
const times=window.__T=[];
const mark=name=>times.push([name,performance.now()]);
const params=new URLSearchParams(location.search);
const capture=params.has('capture');
const auto=params.has('nolock')||navigator.webdriver;
const allowAudio=!capture&&!navigator.webdriver;
function progress(n){
  document.querySelector('progress').value=n;
  document.querySelector('output').textContent=n+'%';
}
async function start(){
  const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.42;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  document.body.append(renderer.domElement);
  renderer.setSize(innerWidth,innerHeight);
  const world=await load(renderer,mark,progress);
  const {scene,camera,env,lamps,pipeline}=world;
  const audio=createAudio();
  const walk=controls(world,renderer.domElement,auto,$('hint'),(key,on,closeOnLoad)=>{
    if(allowAudio)audio.playToggle(key,on,closeOnLoad);
  });
  const {toggle,toggles,setPose,jump}=walk;
  const groups={fire:['stove_fire'],ground:lamps.slice(0,7).map(o=>o.name),upper:lamps.slice(7).map(o=>o.name)};
  const presets={
    rainyNight:{hour:22,weather:'Rain',lights:['stove_fire','hall_pendant_north','hall_pendant_south','entry_porch_lamp','ceiling_light_entry']},
    mistyDusk:{hour:18,weather:'Rain',lights:['stove_fire','hall_pendant_north','hall_pendant_south','entry_porch_lamp','ceiling_light_entry']},
    clearDay:{hour:15,weather:'Clear',lights:['stove_fire']},
    starryNight:{hour:22,weather:'Clear',lights:['stove_fire','hall_pendant_north','hall_pendant_south','entry_porch_lamp','ceiling_light_entry']},
  };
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
  $('hour').onchange=e=>{setEnv({hour:+e.target.value});e.target.blur()};
  $('weather').onchange=e=>{setEnv({weather:e.target.value});e.target.blur()};
  for(const [id,names] of Object.entries(groups))$(id).onchange=e=>{names.forEach(n=>toggle(n,e.target.checked));e.target.blur()};
  if($('sound'))$('sound').onchange=e=>{
    if(allowAudio&&e.target.checked)audio.unlock();
    audio.setMuted(!e.target.checked);
    e.target.blur();
  };
  for(const btn of document.querySelectorAll('[data-preset]'))btn.onclick=()=>{
    const p=presets[btn.dataset.preset];
    if(p)setEnv(p);
    btn.blur();
  };
  for(const key of Object.keys(views))$('view').add(new Option(key,key));
  $('view').onchange=e=>{if(e.target.value)jump(e.target.value);e.target.value='';e.target.blur()};
  addEventListener('resize',()=>{
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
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
  const saved={...env};
  setEnv({weather:'Rain'});
  await pipeline.prepare();
  // Exercise the oblique reflection and upload the shoreline batches before
  // the first walk. compileAsync alone doesn't upload culled instance data.
  jump('Dock');
  world.update(performance.now()/1000,toggles);
  pipeline.draw();
  jump('Porch');
  setEnv({weather:'Clear',hour:15});
  pipeline.draw();
  // The rain pass already populated the dock mirror and all its batches.
  jump('Dock');
  pipeline.sunShadow.draw(renderer,camera);
  jump('Kitchen');
  setEnv(saved);
  const culled=[];
  world.model.traverse(o=>{if(o.frustumCulled){culled.push(o);o.frustumCulled=false}});
  try{pipeline.draw()}finally{for(const o of culled)o.frustumCulled=true}
  const gl=renderer.getContext(), fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  gl.flush();
  while(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)await new Promise(requestAnimationFrame);
  gl.deleteSync(fence);
  mark('prewarm');
  progress(100);
  window.cabin={scene,camera,renderer,pipeline,toggles,toggle,setPose,setEnv,getStats,env,jump};
  function resumeOnGesture(){
    if(!allowAudio||!$('sound')?.checked)return;
    audio.unlock();
    if(audio.isRunning()){
      removeEventListener('pointerdown',resumeOnGesture);
      removeEventListener('keydown',resumeOnGesture);
    }
  }
  function enter(){
    $('start').hidden=true;
    $('hud').hidden=capture;
    if(allowAudio&&$('sound')?.checked){
      audio.unlock();
      if(!audio.isRunning()){
        addEventListener('pointerdown',resumeOnGesture,{passive:true});
        addEventListener('keydown',resumeOnGesture,{passive:true});
      }
    }
    walk.enter();
  }
  $('enter').onclick=enter;
  if(auto)enter();
  else {
    document.querySelector('progress').hidden=document.querySelector('output').hidden=true;
    $('enter').hidden=false;
  }
  let prev=performance.now(), dimmed=false;
  function frame(t){
    const dt=T.MathUtils.clamp((t-prev)/1000,0,.05);
    prev=t;
    walk.update(dt);
    world.update(t/1000,toggles);
    if(walk.update.state.walking&&!dimmed){
      dimmed=true;
      $('keys')?.classList.add('dim');
    }
    if(allowAudio){
      const doorK=toggles.get('door_wood')?.k??1;
      audio.update(dt,{
        pos:camera.position,
        wet:env.weather==='Rain',
        clear:env.weather==='Clear',
        open:1-doorK,
        fireOn:(toggles.get('stove_fire')?.k??0)>.05,
        ...walk.update.state
      });
    }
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
