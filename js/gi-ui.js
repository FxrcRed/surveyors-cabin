import * as T from 'three';
import {load} from './gi-scene.js';
import {controls,views} from './gi-interact.js';
import {createAudio} from './gi-audio.js';
import {createTour,formatHour} from './gi-tour.js';
import {createPhoto} from './gi-photo.js';
import {plate,negative} from './gi-frames.js';
import {reel} from './gi-reel.js';

const $=id=>document.getElementById(id);
const times=window.__T=[];
const mark=name=>times.push([name,performance.now()]);
const params=new URLSearchParams(location.search);
const capture=params.has('capture');
const auto=params.has('nolock')||navigator.webdriver;
const allowAudio=!capture&&!navigator.webdriver;
const hud=$('hud'),menu=hud.querySelector('details'),root=document.documentElement;
const recovery=$('recovery');
recovery.oncancel=e=>e.preventDefault();
$('retry').onclick=()=>location.reload();
function fail(title,body){
  if(recovery.open)return;
  for(const [id,[en,zh]] of [['issue',title],['advice',body]]){
    const el=$(id);
    el.dataset.en=en;el.dataset.zh=zh;
    el.textContent=root.lang==='zh-CN'?zh:en;
  }
  recovery.showModal();
}
const places={Kitchen:'厨房',Desk:'书桌',Porch:'门廊',Trail:'林间小路',Dock:'码头','Lake view':'码头尽头',Loft:'阁楼','Free Walk':'起居室'};
for(const key of Object.keys(views)){
  const option=new Option(key,key);
  option.dataset.zh=places[key];
  $('view').add(option);
}
function translate(zh){
  root.lang=zh?'zh-CN':'en';
  document.title=zh?'林中小屋':'The Surveyor’s Cabin';
  for(const el of document.querySelectorAll('[data-zh]')){
    el.dataset.en??=el.textContent;
    el.textContent=zh?el.dataset.zh:el.dataset.en;
  }
  $('move').setAttribute('aria-label',zh?'移动':'Move');
  $('floor').setAttribute('aria-label',zh?'阁楼':'Loft');
  $('mute').setAttribute('aria-label',zh?'静音':'Mute');
  $('sunTime').setAttribute('aria-label',zh?'一天中的时间':'Time of day');
  $('cycle').setAttribute('aria-label',$('cycle').title=zh?'昼夜流转 · 60 秒一天 · T':'Day cycle · 60 seconds per day · T');
  $('tourMenu').setAttribute('aria-label',$('tourMenu').title=zh?'实时导览':'Guided tour');
  $('photoMenu').setAttribute('aria-label',$('photoMenu').title=zh?'摄影 · P':'Photo · P');
  $('tourCamera').setAttribute('aria-label',$('tourCamera').title=zh?'定格拍照 · P':'Pause for photo · P');
  $('photoClose').setAttribute('aria-label',zh?'退出摄影':'Exit photo mode');
  $('format').setAttribute('aria-label',$('format').title=zh?'照片画幅':'Aspect ratio');
  $('shutter').setAttribute('aria-label',$('shutter').title=zh?'保存 PNG 照片':'Save PNG');
  $('aperture').title=zh?'切换景深':'Toggle depth of field';
  document.querySelector('progress').setAttribute('aria-label',zh?'加载中':'Loading');
}
translate(navigator.language.startsWith('zh'));
for(const button of document.querySelectorAll('.language'))button.onclick=()=>translate(root.lang==='en');
root.classList.toggle('touch',matchMedia('(hover:none) and (pointer:coarse)').matches);
addEventListener('pointerdown',e=>root.classList.toggle('touch',e.pointerType==='touch'),true);
function progress(n){
  if(recovery.open)return;
  document.querySelector('progress').value=n;
  $('route').style.strokeDashoffset=100-n;
  document.querySelector('output').textContent=n+'%';
}
async function start(){
  // Geometry uses the multisampled HDR target. The canvas only ever
  // receives one depth-free, screen-filling display triangle.
  const renderer=new T.WebGLRenderer({antialias:false,depth:false,powerPreference:'high-performance'});
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.42;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
  document.body.append(renderer.domElement);
  // Three can recreate buffers after a GPU reset, but the two baked PMREM
  // probes and cached depth passes also need a fresh scene. Never present
  // an empty restored target or export a partially developed photograph.
  let halt;
  renderer.domElement.addEventListener('webglcontextlost',()=>{
    fail(['Rendering interrupted','画面已中断'],
      ['The graphics context was lost. Reload to reopen the scene from the start.','浏览器中断了图形渲染。重新加载会从入口打开场景。']);
    halt?.();
  });
  renderer.setSize(innerWidth,innerHeight,false);
  const world=await load(renderer,mark,progress);
  if(recovery.open)return;
  const {scene,camera,env,lamps,pipeline}=world;
  const audio=createAudio();
  const walk=controls(world,renderer.domElement,auto,$('hint'),(key,on,closeOnLoad)=>{
    if(allowAudio)audio.playToggle(key,on,closeOnLoad);
  },()=>{
    if(capture)return;
    menu.open=false;
    hud.hidden=!hud.hidden;
  });
  const {toggle,toggles,setPose,jump}=walk;
  const groups={fire:['stove_fire'],ground:lamps.slice(0,7).map(o=>o.name),upper:lamps.slice(7).map(o=>o.name)};
  const evening=['stove_fire','hall_pendant_north','hall_pendant_south','entry_porch_lamp','ceiling_light_entry'];
  const presets={
    morning:{hour:7.5,weather:'Clear',lights:['stove_fire']},
    clearDay:{hour:15,weather:'Clear',lights:['stove_fire']},
    mistyDusk:{hour:18,weather:'Rain',lights:evening},
    rainyNight:{hour:22,weather:'Rain',lights:evening},
    starryNight:{hour:22,weather:'Clear',lights:evening},
    aurora:{hour:0,weather:'Clear',lights:evening}
  };
  let cycling=false;
  function showTime(hour){
    const text=formatHour(hour);
    if($('dayTime').textContent===text&&cycling)return;
    $('hour').value=[7.5,15,18,22,0].includes(hour)?hour:'';
    $('dayTime').textContent=text;
    $('sunTime').value=Math.round(hour*60)%1440;
    $('sunTime').setAttribute('aria-valuetext',text);
  }
  function cycle(on){
    cycling=on;
    $('cycle').setAttribute('aria-pressed',String(on));
    showTime(env.hour);
  }
  $('cycle').onclick=()=>{cycle(!cycling);$('cycle').blur()};
  function setEnv({hour,weather=env.weather,fog,lights,door,parts={}}){
    if(hour!==undefined&&cycling)cycle(false);
    hour??=env.hour;
    Object.assign(env,{hour,weather,fog});
    showTime(hour);
    $('weather').value=weather;
    if(lights)for(const id of Object.values(groups).flat())toggle(id,lights.includes(id),true);
    if(door!==undefined)toggle('door_wood',door,true);
    for(const [id,v] of Object.entries(parts))toggle(id,v,true);
    walk.update(0);
    world.update(performance.now()/1000,toggles);
  }
  $('hour').onchange=e=>{setEnv({hour:+e.target.value});e.target.blur()};
  $('sunTime').oninput=e=>setEnv({hour:e.target.valueAsNumber/60});
  $('weather').onchange=e=>{setEnv({weather:e.target.value});e.target.blur()};
  for(const [id,names] of Object.entries(groups))$(id).onchange=e=>{
    // A group switch is one action, even when seven lamps change together.
    let sounded=false;
    for(const name of names)if(toggles.get(name).on!==e.target.checked){
      toggle(name,e.target.checked,false,sounded);
      sounded=true;
    }
    e.target.blur();
  };
  $('mute').onclick=()=>{
    $('sound').checked=!$('sound').checked;
    $('mute').setAttribute('aria-pressed',String(!$('sound').checked));
  };
  $('sound').onchange=e=>{
    if(allowAudio&&e.target.checked)audio.unlock();
    audio.setMuted(!e.target.checked);
    $('mute').setAttribute('aria-pressed',String(!e.target.checked));
    e.target.blur();
  };
  const presetButtons=document.querySelectorAll('[data-preset]');
  for(const btn of presetButtons)btn.onclick=()=>{
    const p=presets[btn.dataset.preset];
    if(p)setEnv(p);
    btn.blur();
  };
  $('view').onchange=e=>{if(e.target.value)jump(e.target.value);e.target.value='';e.target.blur()};
  function titleView(){
    const portrait=camera.aspect<=.8;
    const fov=Math.max(portrait?64:57,2*T.MathUtils.radToDeg(Math.atan((portrait?.415:.90)/camera.aspect)));
    setPose({pos:[-5.65,1.12,8.3],tgt:portrait?[0,.1,0]:[-2.6,1.65,-.6],fov});
  }
  addEventListener('resize',()=>{
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
    renderer.setSize(innerWidth,innerHeight,false);
    pipeline.resize();
    camera.aspect=innerWidth/innerHeight;
    camera.updateProjectionMatrix();
    if($('start').classList.contains('ready'))titleView();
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
  const preparing=pipeline.prepare();
  if(allowAudio&&!auto)audio.prepare();
  await preparing;
  if(recovery.open)return;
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
  if(recovery.open)return;
  mark('prewarm');
  progress(100);
  window.cabin={scene,camera,renderer,pipeline,toggles,toggle,setPose,setEnv,getStats,env,jump};
  function resumeOnGesture(){
    if(recovery.open)return;
    if(!allowAudio||!$('sound')?.checked)return;
    // Escape and the first touch-down do not grant playback permission.
    if(navigator.userActivation&&!navigator.userActivation.isActive)return;
    audio.unlock();
    if(audio.isRunning()){
      removeEventListener('pointerdown',resumeOnGesture);
      removeEventListener('pointerup',resumeOnGesture);
      removeEventListener('keydown',resumeOnGesture);
    }
  }
  function startSound(gesture=true){
    if(allowAudio&&$('sound').checked){
      audio.setMuted(false);
      if(gesture&&!auto)resumeOnGesture();
      if(!audio.isRunning()){
        addEventListener('pointerdown',resumeOnGesture,{passive:true});
        addEventListener('pointerup',resumeOnGesture,{passive:true});
        addEventListener('keydown',resumeOnGesture,{passive:true});
      }
    }
  }
  function enter(arrival){
    if($('start').hidden)return;
    if(arrival){
      if(arrival.pose)setPose(arrival.pose);
      else jump(arrival.view);
      setEnv(arrival.environment);
    }else if(!auto)jump('Kitchen');
    $('start').classList.remove('ready');
    $('start').hidden=true;
    hud.hidden=capture;
    // A direct link from the exhibition did not originate from a user
    // gesture in this tab. Wait for input to start audio and pointer lock.
    startSound(!arrival);
    walk.enter(!arrival);
  }
  let returnPose,hiddenBefore;
  function saveView(){
    walk.suspend();
    menu.open=false;
    hiddenBefore=hud.hidden;
    hud.hidden=true;
    returnPose={pos:camera.position.toArray(),fov:camera.fov,
      tgt:camera.getWorldDirection(new T.Vector3()).add(camera.position).toArray()};
  }
  function resumeView(walkIn,button){
    if(recovery.open)return;
    setPose(returnPose);
    returnPose=null;
    hud.hidden=hiddenBefore;
    walk.enter(walkIn);
    if(!walkIn){menu.open=true;$(button).focus({preventScroll:true})}
  }
  let fromMenu=false;
  const photo=auto?null:createPhoto({world,renderer,leave(){
    if(tour.active)tour.returnFromPhoto();
    else resumeView(!fromMenu,'photoMenu');
  }});
  function takePhoto(){
    if(tour.active)tour.holdForPhoto();
    else{
      fromMenu=menu.open;
      saveView();
    }
    photo.open(prev/1000);
  }
  const tour=auto?null:createTour({
    camera,toggles,toggle,lights:Object.values(groups).flat(),env,refresh:()=>walk.update(0),
    sound:key=>{if(allowAudio)audio.playToggle(key,false,true)},
    leave(walkIn){
      if(returnPose){
        resumeView(walkIn,'tourMenu');
        return;
      }
      $('start').hidden=false;
      if(walkIn){enter();return}
      audio.setMuted(true);
      titleView();
      $('start').classList.add('ready');
      $('tourStart').focus({preventScroll:true});
    }
  });
  halt=()=>{
    walk.suspend();
    audio.setMuted(true);
    photo?.close();
  };
  $('enter').onclick=()=>enter();
  if(auto)enter();
  else {
    // The title is a live view of the same scene. No poster download or extra pass.
    titleView();
    $('start').classList.add('ready');
    document.querySelector('progress').hidden=document.querySelector('output').hidden=true;
    $('enter').hidden=$('mute').hidden=$('tourStart').hidden=false;
    $('tourMenu').hidden=false;
    $('photoMenu').hidden=false;
    $('tourCamera').onclick=$('photoMenu').onclick=takePhoto;
    $('tourStart').onclick=$('tourMenu').onclick=()=>{
      const fromWalk=$('start').hidden;
      if(fromWalk)saveView();
      else{
        $('start').hidden=true;
        $('start').classList.remove('ready');
      }
      startSound();
      tour.start(fromWalk);
    };
    const inside={...presets.mistyDusk,lights:[...evening,'wall_lamp','ceiling_light_living','ceiling_light_loft_bed']};
    const arrivals={
      '#hearth':{environment:{...inside,parts:{stove_door:0}},
        pose:{pos:[-.28,1.53,.18],tgt:[1.36,.89,-1.11],fov:60}},
      '#desk':{view:'Desk',environment:inside},
      '#loft':{view:'Loft',environment:inside},
      '#porch':{view:'Porch',environment:presets.rainyNight},
      '#aurora':{view:'Lake view',environment:presets.aurora}
    };
    const arrival=arrivals[location.hash]||plate(location.hash)||negative(location.hash)||reel(location.hash);
    if(arrival)enter(arrival);
    if(arrival?.still){
      saveView();
      fromMenu=true;
      setPose(arrival.still.pose);
      photo.open(performance.now()/1000,arrival.still);
    }
  }
  let locked=false;
  document.addEventListener('pointerlockchange',()=>{
    const next=document.pointerLockElement===renderer.domElement;
    if(!capture&&locked&&!next&&!document.hidden&&!tour?.active&&!photo?.active){
      hud.hidden=false;
      menu.open=true;
    }
    locked=next;
    if(locked)menu.open=false;
  });
  addEventListener('keydown',e=>{
    if(capture||recovery.open||e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
    if(photo?.active){
      if(e.key==='Escape'||e.code==='KeyP'){e.preventDefault();photo.close()}
      return;
    }
    if(tour?.active){
      if(e.code==='KeyP')takePhoto();
    }else if(!$('start').hidden){
      if(e.key==='Enter'&&document.activeElement===document.body)enter();
    }else if(photo&&e.code==='KeyP'&&!e.target.closest('input,select')){
      takePhoto();
    }else if(e.code==='KeyT'&&!e.target.closest('input,select')){
      cycle(!cycling);
    }else if(e.key==='Escape'&&!locked&&e.target.tagName!=='SELECT'){
      hud.hidden=false;
      menu.open=!menu.open;
      if(!menu.open)document.activeElement?.blur();
    }
  });
  menu.ontoggle=()=>{
    if(menu.open){
      walk.release();
      if(document.pointerLockElement)document.exitPointerLock();
    }
  };
  $('resume').onclick=()=>{menu.open=false;walk.enter()};
  renderer.domElement.addEventListener('pointerdown',()=>{menu.open=false});
  if(allowAudio)document.addEventListener('visibilitychange',()=>{
    audio.setMuted(recovery.open||document.hidden||!$('start').hidden||!$('sound').checked);
  });
  let prev=performance.now(), dimmed=false,lastLights=-1,lastSky='';
  function frame(t){
    if(recovery.open)return;
    const dt=T.MathUtils.clamp((t-prev)/1000,0,.05);
    prev=t;
    if(photo?.active)photo.draw(toggles);
    else{
      if(tour?.active)tour.update(dt);
      else {
        if(cycling&&!document.hidden){
          env.hour=(env.hour+dt*.4)%24;
          if(menu.open)showTime(env.hour);
        }
        walk.update(dt);
      }
      world.update(t/1000,toggles);
      if(walk.update.state.walking&&!dimmed){
        dimmed=true;
        $('keys')?.classList.add('dim');
      }
    }
    if(allowAudio){
      const doorK=toggles.get('door_wood')?.k??1;
      audio.update(dt,{
        pos:camera.position,
        yaw:camera.rotation.y,
        wet:env.weather==='Rain',
        clear:env.weather==='Clear',
        windStrength:world.windStrength,
        water:world.water.audio,
        open:1-doorK,
        fireOn:(toggles.get('stove_fire')?.k??0)>.05,
        ...(photo?.active||tour?.active?{stepped:false}:walk.update.state)
      });
    }
    if(menu.open){
      let mask=+toggles.get('stove_fire').on;
      for(const o of lamps)mask=mask*2+toggles.get(o.name).on;
      const sky=env.weather+(cycling?'cycle':env.hour);
      if(mask!==lastLights||lastSky!==sky){
        lastLights=mask;lastSky=sky;
        for(const btn of presetButtons){
          const preset=presets[btn.dataset.preset];
          const selected=!cycling&&preset.weather===env.weather&&preset.hour===env.hour&&
            Object.values(groups).flat().every(n=>toggles.get(n).on===preset.lights.includes(n));
          btn.setAttribute('aria-pressed',String(selected));
        }
        for(const [id,names] of Object.entries(groups)){
          const n=names.filter(key=>toggles.get(key).on).length;
          $(id).checked=n===names.length;
          $(id).indeterminate=n>0&&n<names.length;
        }
      }
    }
    if(!photo?.active)pipeline.draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
start().catch(e=>{
  if(/WebGL.*context/i.test(e.message)){
    fail(['WebGL 2 unavailable','无法启用 WebGL 2'],
      ['Open the scene in a WebGL 2 browser with hardware acceleration enabled.','请用支持 WebGL 2 的浏览器打开，并检查硬件加速是否已启用。']);
  }else{
    fail(['Scene unavailable','场景未能载入'],
      ['Check that all scene files are present, then reload.','请检查场景文件是否完整，再重新加载。']);
  }
  console.error(e);
});
