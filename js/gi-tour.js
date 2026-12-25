// Every shot uses a live scene. Positions are in world metres; zoom is
// vertical FOV. Portrait shots reframe the action instead of cropping it.
const rain=['stove_fire','entry_porch_lamp','ceiling_light_entry','hall_pendant_north','hall_pendant_south'];
const cabin=[...rain,'wall_lamp','ceiling_light_living','ceiling_light_loft_bed'];
const daylight=['stove_fire'];
const views=[
  {en:'Porch light',zh:'门廊',seconds:6,hour:22,weather:'Rain',lights:rain,
    from:[-6.42,.67,8.56],to:[-3.52,1.49,6.15],look:[-.62,1.32,1.19],end:[.18,1.56,1.67],fov:53,tall:70},
  {en:'Threshold',zh:'门槛',seconds:4.8,hour:18,weather:'Rain',lights:cabin,
    from:[.57,1.43,5.08],to:[.08,1.52,2.53],look:[.27,1.26,1.79],end:[.04,1.34,.18],fov:57,tall:77,action:'door_wood'},
  {en:'Hearth',zh:'炉火',seconds:5.6,hour:22,weather:'Rain',lights:rain,
    from:[-.53,1.51,.54],to:[.71,.93,-.41],look:[1.07,1.06,-.78],end:[1.4,.68,-1.25],fov:61,tall:79,action:'stove_door'},
  {en:'Under the eaves',zh:'阁楼',seconds:4.6,hour:18,weather:'Rain',lights:cabin,
    from:[.48,3.17,1.16],to:[.17,3.02,.52],look:[-.42,2.89,-.92],end:[-.86,2.83,-1.13],fov:60,tall:77},
  {en:'Passing hours',zh:'日照',seconds:7.8,hour:7,endHour:15.8,weather:'Clear',lights:daylight,
    from:[-5.28,1.45,7.95],to:[-6.92,1.89,6.58],look:[0,1.82,0],end:[.03,1.8,.3],fov:54,tall:73},
  {en:'Forest trail',zh:'林道',seconds:6.2,hour:15,weather:'Clear',lights:daylight,
    from:[1.4,1.47,12.5],to:[2.08,1.15,21.98],look:[1.8,.67,22.1],end:[2,.35,30.7],fov:62,tall:73},
  {en:'Mooring',zh:'系泊',seconds:7,hour:15,weather:'Clear',lights:daylight,
    from:[-8.35,.78,40.63],to:[-8.56,-.12,32.65],look:[-.97,-.28,36.76],end:[-.56,.02,36.75],fov:45,tall:72,
    portrait:[[-4.61,1.39,43.16],[-5.61,.88,42.84],[-1.91,-.12,37.08],[-1.92,-.16,37.65]]},
  {en:'Night watch',zh:'风灯',seconds:6,hour:22,weather:'Rain',lights:rain,
    from:[1.89,1.04,26.75],to:[3.32,1.15,37.03],look:[2.7,.39,37.21],end:[3.48,1.28,37.6],fov:58,tall:72,settle:true},
  {en:'Northern lights',zh:'极光',seconds:6,hour:0,weather:'Clear',lights:rain,
    from:[-4.01,.24,30.73],to:[-7.44,.82,31.5],look:[-.45,.68,40.4],end:[.42,1.53,40.7],fov:70,tall:93,
    portrait:[[-4.42,.44,29.06],[-6.04,.79,29.35],[1.32,1.21,38.9],[1.15,1.98,38.86]]}
];
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
const lerp=(a,b,x)=>a+(b-a)*x;
export function formatHour(hour){
  const minute=Math.round(hour*60)%1440;
  return String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
}

export function createTour({camera,toggles,toggle,lights,env,refresh,leave,sound}){
  const $=id=>document.getElementById(id);
  const bar=$('tour'),play=$('playTour'),label=$('station'),clock=$('tourClock');
  const zh=()=>document.documentElement.lang==='zh-CN';
  const stops=views.map((view,i)=>{
    const btn=document.createElement('button');
    btn.onclick=()=>seek(i);
    $('stops').appendChild(btn);
    return btn;
  });
  // Capture the room at launch. A previously opened cupboard or raised
  // trapdoor must not obstruct a shot when touring from a saved viewpoint.
  const defaults=Array.from(toggles,([name,v])=>[name,v.target]);
  let active=false,paused=false,index=0,elapsed=0,initial,initialEnv,triggered=false;
  function seek(i){
    index=(i+views.length)%views.length;
    elapsed=0;
    triggered=false;
    const scene=views[index];
    env.weather=scene.weather;
    env.hour=scene.hour;
    for(const name of lights)toggle(name,scene.lights.includes(name),true);
    toggle('door_wood',1,true);
    toggle('stove_door',1,true);
    label.textContent=(zh()?scene.zh:scene.en);
    stops.forEach((b,i)=>{
      b.setAttribute('aria-current',String(i===index));
      b.style.setProperty('--fill',i<index?'1':'0');
    });
    refresh();
  }
  function pause(value){
    paused=value;
    const title=paused?(zh()?'继续':'Play'):(zh()?'暂停':'Pause');
    play.title=title;
    play.setAttribute('aria-label',title);
    play.classList.toggle('paused',paused);
  }
  function start(fromWalk=false){
    active=true;
    initial=Array.from(toggles,([name,v])=>[name,v.k,v.target]);
    initialEnv={...env};
    for(const [key,v] of defaults)toggle(key,v,true);
    env.fog=undefined;
    $('tourWalk').textContent=fromWalk?(zh()?'继续漫游':'Resume'):(zh()?'进入小屋':'Enter cabin');
    $('tourClose').setAttribute('aria-label',fromWalk?(zh()?'返回菜单':'Back to menu'):(zh()?'返回封面':'Back to title'));
    bar.hidden=false;
    for(const [i,b] of stops.entries()){
      const name=zh()?views[i].zh:views[i].en;
      b.title=name;b.setAttribute('aria-label',name);
    }
    pause(false);seek(0);play.focus({preventScroll:true});
  }
  function stop(walk){
    if(!active)return;
    active=false;
    bar.hidden=true;
    Object.assign(env,initialEnv);
    for(const [key,k,target] of initial){
      toggle(key,k,true);
      if(k!==target)toggle(key,target,false,true);
    }
    leave(walk);
    refresh();
  }
  function update(dt){
    if(!paused&&!document.hidden)elapsed+=dt;
    if(elapsed>=views[index].seconds){
      if(index===views.length-1){stop(false);return}
      seek(index+1);
    }
    const shot=views[index],u=elapsed/shot.seconds;
    const t=shot.settle?1-(1-u)**2:lerp(u,smooth(u),.45);
    if(shot.action){
      const a=smooth((u-.19)/.48);
      if(a>0&&!triggered){sound(shot.action);triggered=true}
      if(toggles.get(shot.action).k!==1-a){
        toggle(shot.action,1-a,true);
        refresh();
      }
    }
    if(shot.endHour)env.hour=lerp(shot.hour,shot.endHour,t);
    const tall=camera.aspect<=.84;
    const [a,b,c,d]=tall&&shot.portrait?shot.portrait:[shot.from,shot.to,shot.look,shot.end];
    camera.position.set(lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t));
    camera.lookAt(lerp(c[0],d[0],t),lerp(c[1],d[1],t),lerp(c[2],d[2],t));
    const fov=tall?shot.tall:shot.fov;
    if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix()}
    const time=formatHour(env.hour);
    if(clock.textContent!==time)clock.textContent=time;
    if(!paused)stops[index].style.setProperty('--fill',u.toFixed(4));
  }
  function holdForPhoto(){
    pause(true);
    bar.hidden=true;
  }
  function returnFromPhoto(){
    bar.hidden=false;
    update(0);
    play.focus({preventScroll:true});
  }
  play.onclick=()=>pause(!paused);
  $('tourClose').onclick=()=>stop(false);
  $('tourWalk').onclick=()=>stop(true);
  addEventListener('keydown',e=>{
    if(!active||bar.hidden||e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.key==='Escape')stop(false);
    else if(e.key==='ArrowLeft')seek(index-1);
    else if(e.key==='ArrowRight')seek(index+1);
    else if(e.code==='Space'&&e.target.tagName!=='BUTTON')pause(!paused);
    else return;
    e.stopImmediatePropagation();
    e.preventDefault();
  });
  return {start,update,holdForPhoto,returnFromPhoto,get active(){return active}};
}
