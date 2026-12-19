import {onDeck} from './gi-shore.js';

const BEDS = [
  ['rainOut', './sfx/rain.mp3'],
  ['rainIn', './sfx/rain-window.mp3'],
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

export function createAudio() {
  let wind;
  let ctx = null;
  let master = null;
  let muted = false;
  let started = false;
  const beds = new Map();
  const clips = new Map();
  let stepDist = 0;
  let lastX = null;
  let lastZ = null;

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
      ...BEDS.map(async ([id, url]) => {
        const buf = await loadBuffer(url);
        if (!buf || !ctx) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        src.connect(gain).connect(master);
        src.start(0, Math.random() * buf.duration);
        beds.set(id, gain);
      }),
      ...CLIPS.map(async ([id, url]) => {
        const buf = await loadBuffer(url);
        if (buf) clips.set(id, buf);
      }),
    ]);
  }

  function unlock() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.72;
      master.connect(ctx.destination);
      boot();
    } else if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  function setMuted(next) {
    muted = !!next;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.72, ctx.currentTime, 0.08);
    }
  }

  function playClip(id, volume = 0.5, rateJitter = 0.06) {
    if (!ctx || muted || ctx.state !== 'running') return;
    const buf = clips.get(id);
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * rateJitter;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(g).connect(master);
    src.start();
  }

  function playToggle(key, nextOn, closeOnLoad) {
    if (key === 'door_wood') playClip(nextOn ? 'doorClose' : 'doorOpen', 0.52, 0.04);
    else if (key === 'stove_door') playClip(nextOn ? 'stoveClose' : 'stoveOpen', 0.45, 0.05);
    else if (key === 'stove_fire') playClip(nextOn ? 'fireLight' : 'click', nextOn ? 0.55 : 0.3, 0.05);
    else if (/drawer/.test(key)) playClip(nextOn ? 'drawerOpen' : 'drawerClose', 0.42, 0.05);
    else if (/door|gate|lid|leaf|ladder/.test(key)) playClip(closeOnLoad && !nextOn ? 'latch' : 'latch', 0.34, 0.08);
    else playClip('click', 0.32, 0.05);
  }

  function update(dt, { pos, wet, clear, open, fireOn, walking, running, crouching }) {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const inside = Math.max(Math.abs(pos.x), Math.abs(pos.z)) < 1.92;
    const outMix = inside ? 0.16 * open : 1;
    wind(now,breeze(performance.now()/1000,+wet,+clear),outMix);
    const inMix = inside ? 1 - 0.35 * open : 0;
    const lakeNear = Math.max(0, Math.min(1, (pos.z - 14) / 18));
    const stoveDist = Math.hypot(pos.x - 1.45, pos.y - 0.6, pos.z + 1.36);
    const fireAtten = fireOn ? Math.max(0, 1 / (1 + stoveDist * stoveDist * 0.42)) * (inside ? 1 : 0.14 + 0.38 * open) : 0;

    const setBed = (id, v) => {
      const g = beds.get(id);
      if (g) g.gain.setTargetAtTime(v, now, 0.18);
    };
    setBed('rainOut', wet ? 0.36 * outMix : 0);
    setBed('rainIn', wet ? 0.28 * inMix : 0);
    setBed('fire', 0.38 * fireAtten);
    setBed('forest', (clear ? 0.12 : wet ? 0.18 : 0.15) * (0.12 + 0.88 * outMix));
    setBed('water', 0.24 * lakeNear * (wet ? 1.15 : 0.95));

    if (lastX === null) {
      lastX = pos.x;
      lastZ = pos.z;
      return;
    }
    const moved = Math.hypot(pos.x - lastX, pos.z - lastZ);
    lastX = pos.x;
    lastZ = pos.z;
    if (walking && moved < 0.8) {
      stepDist += moved;
      const stride = running ? 1.18 : crouching ? 0.72 : 0.96;
      if (stepDist >= stride) {
        stepDist = 0;
        const onTimber = inside || onDeck(pos.x, pos.z);
        const clip = onTimber ? 'stepWood' : wet ? 'stepWet' : 'stepDirt';
        const vol = (crouching ? 0.16 : running ? 0.34 : 0.25) * (onTimber ? 0.95 : 1);
        playClip(clip, vol, 0.08);
      }
    } else if (!walking) {
      stepDist = Math.min(stepDist, 0.45);
    }
  }

  return { unlock, isRunning: () => !!ctx && ctx.state === 'running', setMuted, isMuted: () => muted, update, playToggle };
}
