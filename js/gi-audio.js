import {onDeck} from './gi-shore.js';

const BEDS = [
  ['rainOut', './sfx/rain.mp3'],
  ['fire', './sfx/fire.mp3'],
  ['forest', './sfx/forest.mp3'],
  ['water', './sfx/brook.mp3'],
];

const CLIPS = [
  ['doorOpen', './sfx/door-open.mp3'],
  ['doorClose', './sfx/door-close.mp3'],
  ['stoveOpen', './sfx/stove-open.mp3'],
  ['stoveClose', './sfx/stove-close.mp3'],
  ['drawerOpen', './sfx/drawer-open.mp3'],
  ['drawerClose', './sfx/drawer-close.mp3'],
  ['fireLight', './sfx/fire-light.mp3'],
  ['latch', './sfx/latch.mp3'],
  ['creak', './sfx/creak.mp3'],
  ['click', './sfx/click.mp3'],
  ['stepWood', './sfx/step-wood.mp3'],
  ['stepDirt', './sfx/step-dirt.mp3'],
  ['stepWet', './sfx/step-wet.mp3'],
];

// Shared envelope, sampled by the scene and by the audio mixer.
export function breeze(t,wet,daylight){
  const gust=.84+.19*Math.sin(t*.48)+.11*Math.sin(t*1.13+.6);
  return (.41+.09*daylight+.56*wet)*gust;
}

function windBed(ctx,master){
  const buf=ctx.createBuffer(2,ctx.sampleRate*9,ctx.sampleRate);
  for(let channel=0;channel<2;channel++){
    const data=buf.getChannelData(channel);
    let brown=0;
    for(let i=0;i<data.length;i++){
      brown=.985*brown+.046*(Math.random()*2-1);
      data[i]=brown*Math.min(1,i/512,(data.length-1-i)/512);
    }
  }
  const source=ctx.createBufferSource(),low=ctx.createBiquadFilter(),high=ctx.createBiquadFilter();
  const volume=ctx.createGain();
  source.buffer=buf;
  source.loop=true;
  high.type='highpass';
  high.frequency.value=94;
  low.type='lowpass';
  low.frequency.value=800;
  volume.gain.value=0;
  source.connect(high).connect(low).connect(volume).connect(master);
  source.start();
  return (now,strength,outside)=>{
    low.frequency.setTargetAtTime(370+outside*(560+strength*1320),now,.34);
    volume.gain.setTargetAtTime((.036+.105*strength)*(.046+.954*outside),now,.22);
  };
}

// A close, open-sided roof sounds different from the insulated cabin.
// Scatter short impacts across two halves of the timber canopy. The onset
// is noisy, followed by the low resonance of each plank. Wrap decay tails
// over the buffer boundary so the rain has no periodic breath or click.
async function canopyRain(ctx,master){
  const rate=24000;
  const halves=[];
  for(const [i,z] of [35.99,38.01].entries()){
    // Do not generate both beds in the same frame as the first kettle sound.
    await new Promise(resolve=>setTimeout(resolve,24));
    const buffer=ctx.createBuffer(1,rate*(7.73+i*1.54),rate);
    const data=buffer.getChannelData(0);
    for(let onset=0;onset<data.length;onset+=Math.floor(rate*(.001+.018*Math.random()))){
      const low=.13+.21*Math.random(),gain=.058+.21*Math.random()**5;
      let decay=1,body=0,base=0,wood=0,speed=0;
      const mode=.063+.027*Math.random();
      const damping=Math.exp(-1/(rate*(.008+.011*Math.random())));
      for(let j=0;j<rate*.055;j++){
        const noise=Math.random()*2-1;
        body+=low*(noise-body);
        base+=.048*(body-base);
        speed=.976*speed+mode*(body-wood);
        wood+=mode*speed;
        const strike=noise*.30*Math.max(0,1-j/49);
        data[(onset+j)%data.length]+=gain*decay*(strike+.64*speed+.75*(body-base))*Math.min(1,j/6);
        decay*=damping;
      }
    }
    const source=ctx.createBufferSource(),volume=ctx.createGain(),pan=ctx.createStereoPanner?.();
    source.buffer=buffer;
    source.loop=true;
    volume.gain.value=0;
    source.connect(volume);
    if(pan)volume.connect(pan).connect(master);
    else volume.connect(master);
    source.start();
    halves.push((now,p,yaw,level)=>{
      const x=3.63-p.x,dz=z-p.z,r=Math.hypot(x,1.91-p.y,dz);
      const side=(x*Math.cos(yaw)-dz*Math.sin(yaw))/Math.max(.55,r);
      pan?.pan.setTargetAtTime(.83*side,now,.08);
      volume.gain.setTargetAtTime(level*.66/(1+.23*r*r),now,.14);
    });
  }
  let active=false;
  return (now,p,yaw,wet,wind)=>{
    if(!active&&(!wet||p.z<30.5))return 0;
    const x=Math.max(0,Math.abs(p.x-3.63)-1.19);
    const z=Math.max(0,Math.abs(p.z-37)-1.81);
    const d=Math.hypot(x,z);
    const level=wet?Math.min(1,Math.max(0,1-d*.22))*(.76+.26*wind):0;
    active=level>0;
    for(const half of halves)half(now,p,yaw,level);
    return Math.min(1,Math.max(0,1-d*1.6));
  };
}

// Short, locally synthesized recordings. The fine hiss of the kettle and
// the individual air bubbles in the basin have different attack rates.
function liquidBuffer(ctx,kind){
  const rate=24000,drop=kind==='drop',wash=kind==='wash';
  const buf=ctx.createBuffer(1,drop?3600:rate*(wash?4.31:3.73),rate);
  const data=buf.getChannelData(0);
  let low=0,high=0;
  for(let i=0;i<data.length;i++){
    const v=Math.random()-.5;
    high+=.62*(v-high);
    low+=.24*(high-low);
    data[i]=(high-low)*(drop?.96*Math.exp(-i/140):wash?.38:.74);
  }
  // Damped, rising resonances from air entrained on impact. The stone
  // under the stove tap makes a single short, less resonant tick.
  for(let i=0;i<data.length;i+=Math.floor(75+Math.random()*(wash?760:1260))){
    const freq=(drop?1270:wash?560:310)*(1+Math.random()*1.85);
    const energy=(drop?.46:wash?.21:.07)*(.36+.64*Math.random());
    const decay=rate*(drop?.009:.009+Math.random()*.014);
    const end=Math.min(data.length-i,Math.floor(decay*5)),loss=Math.exp(-1/decay);
    let amplitude=energy;
    for(let j=0;j<end;j++){
      const t=j/decay;
      const phase=6.283185*freq*j/rate*(1+t*(drop?.038:.071));
      data[i+j]+=amplitude*Math.sin(phase)*Math.min(1,j/21);
      amplitude*=loss;
    }
    if(drop)break;
  }
  for(let i=0;i<128;i++){
    data[i]*=Math.min(1,i/(drop?7:128));
    data[data.length-1-i]*=i/128;
  }
  return buf;
}

function waterSound(ctx,master){
  function voice(kind){
    const gain=ctx.createGain(),pan=ctx.createStereoPanner?.();
    gain.gain.value=0;
    if(pan)gain.connect(pan).connect(master);
    else gain.connect(master);
    let buffer;
    function play(){
      buffer??=liquidBuffer(ctx,kind);
      const src=ctx.createBufferSource();
      src.buffer=buffer;
      src.loop=kind!=='drop';
      if(!src.loop)src.playbackRate.value=.88+.24*Math.random();
      src.connect(gain);
      src.start();
    }
    return (now,amount,rx,y,rz,yaw,impact)=>{
      if(!buffer&&!amount)return;
      const dist=Math.hypot(rx,y,rz);
      const side=(rx*Math.cos(yaw)-rz*Math.sin(yaw))/Math.max(.23,dist);
      pan?.pan.setTargetAtTime(side*.75,now,.058);
      const volume=amount/(1+1.45*dist*dist);
      if(kind==='drop'){
        if(impact&&volume>.002){gain.gain.setValueAtTime(volume,now);play()}
      }else{
        if(!buffer)play();
        gain.gain.setTargetAtTime(volume,now,kind==='wash'?.067:.17);
      }
    };
  }
  const kettle=voice('kettle'),wash=voice('wash'),drop=voice('drop');
  return (now,water,hit,p,yaw,outside)=>{
    const room=(1-outside)*(1-.86*Math.max(0,Math.min(1,(p.y-2)/.65)));
    kettle(now,(.108*water.kettle+.045*water.tank)*room,1.17-p.x,1.04-p.y,-1.36-p.z,yaw);
    wash(now,.59*room*water.wash,-.85-p.x,.9-p.y,1.56-p.z,yaw);
    if(hit)drop(now,.65*room,.95-p.x,.105-p.y,-1.163-p.z,yaw,true);
  };
}

export function createAudio() {
  let wind,roof,firePan,steps,plumbing,canopy;
  let lastImpact=0;
  const lastStep=new Map();
  let nextCreak=0;
  let nextMix=0;
  let ctx = null;
  let master = null;
  let muted = false;
  let started = false;
  const beds = new Map();
  const clips = new Map();

  async function loadBuffer(url) {
    try {
      const r = await fetch(url);
      if (!r.ok) return null;
      return await ctx.decodeAudioData(await r.arrayBuffer());
    } catch {
      return null;
    }
  }

  async function boot() {
    if (started || !ctx) return;
    started = true;
    wind=windBed(ctx,master);
    await Promise.all([
      // Step sound files are atlases, not one-shots. Load the author's cut list.
      fetch('./sfx/steps.json').then(r=>r.json()).then(cuts=>{steps=cuts}).catch(()=>{}),
      ...BEDS.map(async ([id, url]) => {
        const buf = await loadBuffer(url);
        if (!buf || !ctx) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain);
        if(id==='fire'&&ctx.createStereoPanner){
          firePan=ctx.createStereoPanner();
          gain.connect(firePan).connect(master);
        }else gain.connect(master);
        if(id==='rainOut'){
          roof=ctx.createBiquadFilter();
          roof.type='lowpass';
          roof.frequency.value=780;
          roof.Q.value=.52;
          const room=ctx.createGain();
          room.gain.value=0;
          src.connect(roof).connect(room).connect(master);
          beds.set('rainIn',room);
        }
        src.start(0, Math.random() * buf.duration);
        beds.set(id, gain);
      }),
      ...CLIPS.map(async ([id, url]) => {
        const buf = await loadBuffer(url);
        if (buf) clips.set(id, buf);
      }),
    ]);
    plumbing=waterSound(ctx,master);
    canopy=await canopyRain(ctx,master);
  }

  const AC=window.AudioContext||window.webkitAudioContext;
  function prepare(){
    // Some output drivers take hundreds of milliseconds to open. Overlap
    // that work with shader compilation. Never decode or play before input.
    if(ctx||!AC)return;
    try{
      ctx=new AC();
      if(ctx.state==='running')ctx.suspend().catch(()=>{});
    }catch{
      // Browsers requiring a gesture can still initialize in unlock().
    }
  }
  function unlock() {
    if(!AC)return false;
    if(!ctx){
      try{ctx=new AC()}catch{return false}
    }
    if(ctx.state==='suspended')ctx.resume().catch(()=>{});
    if(!started){
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.72;
      master.connect(ctx.destination);
      boot();
    }
    return ctx.state === 'running';
  }

  function setMuted(next) {
    muted = !!next;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.72, ctx.currentTime, 0.08);
    }
  }

  function playClip(id, volume = 0.5, rateJitter = 0.06, deck = false, cut) {
    if (!ctx || muted || ctx.state !== 'running') return;
    const buf = clips.get(id);
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = (deck ? .86 : 1) + (Math.random() * 2 - 1) * rateJitter;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(g).connect(master);
    if(deck){
      const hollow=ctx.createDelay(.05),echo=ctx.createGain();
      hollow.delayTime.value=.023;
      echo.gain.value=.21;
      g.connect(hollow).connect(echo).connect(master);
    }
    if(cut)src.start(0,cut[0],cut[1]);
    else src.start();
  }

  function playToggle(key, nextOn, closeOnLoad) {
    const opening = closeOnLoad ? !nextOn : nextOn;
    if (key === 'door_wood') playClip(nextOn ? 'doorClose' : 'doorOpen', 0.52, 0.04);
    else if (key === 'stove_door') playClip(nextOn ? 'stoveClose' : 'stoveOpen', 0.45, 0.05);
    else if (key === 'stove_fire') playClip(nextOn ? 'fireLight' : 'click', nextOn ? 0.55 : 0.3, 0.05);
    else if (/drawer/.test(key)) playClip(opening ? 'drawerOpen' : 'drawerClose', 0.42, 0.05);
    else if (key==='loft_ladder'||key==='dining_leaf') playClip('creak',key==='loft_ladder'?.31:.22,.09);
    else if (/cabinet_door|dry_sink_door/.test(key)) playClip(opening?'drawerOpen':'latch',.24,.08);
    else if (/door|gate|lid/.test(key)) playClip('latch',.34,.08);
    else playClip('click', 0.32, 0.05);
  }

  function update(dt, { pos, yaw, wet, clear, open, fireOn, stepped, running, crouching, windStrength,water }) {
    if (!started || ctx.state !== 'running'||muted) {
      if(water)lastImpact=water.impacts;
      return;
    }
    const now = ctx.currentTime;
    const inside = Math.max(Math.abs(pos.x), Math.abs(pos.z)) < 1.92;
    if(stepped&&steps){
      const deck=onDeck(pos.x,pos.z),timber=inside||deck;
      const surface=timber?'wood':wet?'wet':'dirt',cuts=steps[surface];
      if(cuts?.length){
        const prev=lastStep.get(surface);
        let choice=Math.floor(Math.random()*(cuts.length-(prev===undefined?0:1)));
        if(choice>=prev&&cuts.length>1)choice++;
        lastStep.set(surface,choice);
        const clip=timber?'stepWood':wet?'stepWet':'stepDirt';
        const vol=(crouching?.16:running?.34:.25)*(timber?.95:1);
        playClip(clip,vol,.08,deck,cuts[choice]);
        if(deck&&now>nextCreak&&Math.random()<.065){
          playClip('creak',.075,.12);
          nextCreak=now+9;
        }
      }
    }
    // Web Audio interpolates between targets. Never rate-limit contact events.
    if(now<nextMix)return;
    nextMix=now+1/30;
    const atDoor=Math.abs(pos.x)<.6&&pos.z>1.4;
    const outside=atDoor?Math.min(1,(pos.z-1.4)/1.1):+!inside;
    const outMix=outside+(1-outside)*.16*open;
    if(water){
      plumbing?.(now,water,water.impacts!==lastImpact,pos,yaw,outside);
      lastImpact=water.impacts;
    }
    wind(now,windStrength,outMix);
    const loft=Math.max(0,Math.min(1,(pos.y-1.95)/.85));
    roof?.frequency.setTargetAtTime(780+940*loft+open*1480,now,.19);
    const inMix = (1-outside)*(1-.35*open);
    const lakeNear = Math.max(0, Math.min(1, (pos.z - 14) / 18));
    const fx=1.45-pos.x,fz=-1.36-pos.z;
    const stoveDist=Math.hypot(fx,.58-pos.y,fz);
    const fireAtten=fireOn?(1-outside*(.86-.38*open))/(1+stoveDist*stoveDist*.42):0;
    // Project the stove onto the listener's right axis. Beyond the doorway
    // the remaining indirect sound should feel less localized.
    const pan=(fx*Math.cos(yaw)-fz*Math.sin(yaw))/Math.max(.45,stoveDist);
    firePan?.pan.setTargetAtTime(pan*(.72-.52*outside),now,.09);

    const setBed = (id, v) => {
      const g = beds.get(id);
      if (g) g.gain.setTargetAtTime(v, now, 0.18);
    };
    const sheltered=canopy?.(now,pos,yaw,wet,windStrength)??0;
    setBed('rainOut', wet ? .36*outMix*(1-.34*sheltered) : 0);
    setBed('rainIn', wet ? (.30+.075*loft)*inMix : 0);
    setBed('fire', 0.38 * fireAtten);
    setBed('forest', (clear ? 0.12 : wet ? 0.18 : 0.15) * (0.12 + 0.88 * outMix));
    setBed('water', .24*lakeNear*(.84+.30*windStrength));

  }

  return {prepare,unlock,isRunning:()=>started&&ctx.state==='running',setMuted,isMuted:()=>muted,update,playToggle};
}
