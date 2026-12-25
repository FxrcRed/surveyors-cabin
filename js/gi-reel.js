// Camera paths used in the finished 60 fps films. Keep in sync via
// tools/promo/cabin-campaign/reel-check.mjs and the original take manifests.
// The link only selects a reel and a valid frame number.
import {breeze} from './gi-audio.js';

const clamp=x=>Math.max(0,Math.min(1,x));
const lerp=(a,b,x)=>a+(b-a)*x;
const mix=(a,b,x)=>a.map((v,i)=>lerp(v,b[i],x));
const soft=x=>clamp(x)**2*(3-2*clamp(x));
const dim=['entry_porch_lamp','ceiling_light_entry','stove_fire','hall_pendant_north','hall_pendant_south'];
const warm=[...dim,'wall_lamp','ceiling_light_living','ceiling_light_loft_bed','ceiling_light_loft_rocker'];
const rain={hour:22,weather:'Rain',lights:dim};
const room={...rain,lights:warm};
const day={weather:'Clear',hour:15,lights:['stove_fire']};
const midnight={hour:0,weather:'Clear',lights:dim};
const wide=[
  [0,'rain',[-6.01,.47,8.43],[-4.32,1.5,7.4],[-1.43,.94,3.27],[-.46,1.81,2.13],46,rain],
  [4.5,'porch',[.44,1.47,4.7],[.1,1.39,2.78],[.16,1.44,1.68],[.12,1.23,.73],52,room],
  [7.5,'threshold',[.075,1.47,1.38],[.185,1.38,1.12],[0,1.32,2.3],[-.08,1.22,1.99],67,room],
  [9,'kitchen',[-.49,1.53,.5],[-.16,1.31,.18],[.87,1.14,-.84],[1.17,.91,-.97],60,{...rain,lights:[...dim,'wall_lamp']}],
  [10.5,'kettle',[.81,1.19,-.73],[1.23,1.086,-.774],[1.216,1.026,-1.395],[1.18,1.001,-1.4],39,{...rain,lights:[...dim,'wall_lamp']},.005],
  [12,'fire',[.817,.728,-.46],[1.248,.59,-.5],[1.40,.60,-1.29],[1.41,.63,-1.32],35,{...rain,lights:['stove_fire','hall_pendant_north']},.007],
  [13.5,'desk',[-.44,1.61,-.52],[-.75,1.55,-.71],[-1.35,1.58,-1.4],[-1.62,1.49,-1.26],43,{...rain,lights:['wall_lamp','stove_fire']},.009],
  [16.5,'loft',[.39,3.12,1.34],[.12,3.00,.76],[-.41,2.98,-.89],[-.91,2.81,-1.23],58,room],
  [19.5,'dawn',[-3.92,1.44,7.38],[-5.91,1.97,6.91],[.02,1.92,.2],[.16,1.81,.42],51,day],
  [24,'trail',[1.4,1.47,12.9],[2.02,1.03,19.63],[1.72,.67,22],[2,.37,27],56,day],
  [27,'rope',[-1.24,.74,39.36],[-1.37,.46,37.77],[-2.58,-.42,38.96],[-2.48,-.36,37.61],38,day,.011],
  [30,'boat',[-8.26,.81,40.8],[-8.44,-.30,32.11],[-.91,-.29,36.76],[-.48,.09,36.75],42,day],
  [34.5,'aurora',[-8.43,-.14,31.92],[-5.894,.898,29.59],[-.52,.144,38.27],[.03,1.68,39.21],71,midnight],
  [39,'title',[-4.27,1.14,7.45],[-6.38,1.55,9.24],[-2.5,1.82,2.35],[-3.63,2.22,2.25],52,rain],
];
const tall=[
  [0,'rain',[-5.99,.51,8.43],[-4.82,1.25,7.82],[.18,1.29,.55],[.16,1.72,.58],76,rain],
  [2.25,'porch',[.44,1.45,5.36],[.14,1.41,3.62],[.14,1.38,1.58],[.06,1.32,1.3],77,room],
  [3.75,'kitchen',[-.37,1.4,.49],[.963,1.126,-.72],[1.13,1.02,-1.02],[1.215,1.041,-1.371],75,{...rain,lights:[...dim,'wall_lamp']}],
  [5.25,'fire',[.96,.71,-.52],[1.24,.6,-.63],[1.4,.64,-1.33],[1.41,.64,-1.33],48,{...rain,lights:['stove_fire','hall_pendant_north']},.006],
  [6.75,'dawn',[-4.8,1.17,8.13],[-5.06,1.6,7.9],[.28,1.81,.24],[.17,1.73,.19],76,day],
  [9,'boat',[-4.63,1.44,43.16],[-5.74,.86,42.84],[-1.91,-.10,37.15],[-1.90,-.19,37.56],74,day],
  [10.5,'aurora',[-6.58,.313,30.39],[-5.54,.861,29.55],[1.52,1.13,38.86],[1.27,1.925,38.86],91,midnight],
  [12,'title',[-4.28,.98,7.83],[-5.21,1.06,8.14],[.23,3.62,.4],[.31,3.84,.28],76,rain]
];
function tour(t,vertical){
  const shots=vertical?tall:wide;
  const idx=shots.findLastIndex(s=>s[0]<=t);
  const [start,name,a,b,c,d,fov,env,aperture=0]=shots[idx];
  const u=(t-start)/((shots[idx+1]?.[0]??(vertical?15:45))-start),x=lerp(u,soft(u),.27);
  const pos=mix(a,b,x),tgt=mix(c,d,x);
  const cfg={door:1,...env,pos,tgt,fov,parts:{stove_door:0,desk_drawer:0}};
  if(name==='porch')cfg.door=1-clamp((u-.18)/.44);
  if(name==='threshold')cfg.door=clamp((u-.09)/.52);
  if(name==='kitchen'){cfg.parts.stove_door=1;cfg.door=vertical?clamp(u/.37):1;if(vertical)cfg.fov=lerp(fov,62,x)}
  if(name==='kettle')cfg.parts.stove_door=1;
  if(name==='fire')cfg.parts.stove_door=1-clamp((u-.11)/.37);
  if(name==='dawn'){
    cfg.hour=lerp(4.7,15,lerp(x,x*x,.64));
    cfg.parts.entry_porch_lamp=1-soft((cfg.hour-6.9)/1.5);
  }
  if(name==='boat'&&!vertical)cfg.pos[0]-=1.04*Math.sin(x*Math.PI);
  // Keep both direct and reflected lunar rays inside frame on the low water approach.
  if(name==='aurora'&&!vertical)cfg.fov=lerp(71,74,soft(u));
  if(vertical&&name==='rain'&&t<.75)Object.assign(cfg,day);
  const focus=Math.hypot(...pos.map((p,i)=>p-tgt[i]));
  const {pos:origin,tgt:aim,fov:angle,...environment}=cfg;
  return {name,environment,pose:{pos:origin,tgt:aim,fov:angle},focus,radius:aperture,ev:0,time:30+t};
}

// The rain macro was filmed on a different clock with a speed ramp.
const ease=x=>lerp(x,soft(x),.39);
const phase=(t,hour)=>{
  const daylight=soft((Math.cos((hour-12)*Math.PI/12)+.24)/.73);
  const f=x=>.84*x-.19/.48*Math.cos(.48*x)-.11/1.13*Math.cos(1.13*x+.6);
  return (t-30)*.68+.45*(.97+.09*daylight)*(f(t)-f(30));
};
const lights=['entry_porch_lamp','stove_fire','ceiling_light_entry','hall_pendant_north','hall_pendant_south'];
const cuts=[0,5.4,10.4,16.8,23.25],hour=18.54;
// Board site 270. Absolute impact clock is derived from site.w in deckRain.
const impact=33.1537628;
const len=a=>Math.hypot(...a),sub=(a,b)=>a.map((v,i)=>v-b[i]);
const dist=(a,b)=>len(sub(a,b)),unit=a=>a.map(v=>v/len(a));
const plus=(a,b)=>a.map((v,i)=>v+b[i]);
const along=(p,a,b,x)=>plus(p,mix(unit(sub(a,p)),unit(sub(b,p)),x));
const lash=[-.84,.082,35.34],lamp=[3.48,1.28,37.6];
function deck(s){
  const close=soft(-s/.78),pull=soft((s-.29)/5.35);
  const pos=mix([2.153,-.363,34.477],[1.47,-.195,33.51],pull);
  pos[0]-=.078*close+.027*s;
  pos[1]+=.175*close-.034*soft((s-.26)/1.9)*(1-pull);
  pos[2]-=.149*close;
  const tilt=soft((s-.53)/4.11);
  const tgt=along(pos,[2.401,-.443,35.063],[3.02,-.045,37.26],tilt);
  const focus=1/lerp(1/dist(pos,[2.403,-.469,35.063]),1/3.65,soft((s-1.12)/3.73));
  const fov=31+27*soft((s-.25)/4.64)+7*close;
  // Integrate a speed ramp, from a high speed macro to the surrounding weather.
  const x=clamp((s-.82)/1.94);
  const time=impact+.151*(s-.119)+.849*(1.94*x*x*x*(1-.5*x)+Math.max(0,s-2.76));
  return {name:'spray',pos,tgt,fov,focus,ev:.86-.21*tilt,radius:lerp(.0023,.0045,tilt),time};
}
function listening(t){
  if(t>=cuts[4])return deck(t-24);
  if(t<cuts[1])return deck(t);
  if(t<cuts[2]){
    const s=t-cuts[1],u=s/(cuts[2]-cuts[1]),x=ease(u);
    const pos=mix([-1.764,.118,32.531],[-2.29,.272,31.93],x);
    pos[0]+=.143*Math.sin(x*Math.PI);
    const tgt=mix([-2.35,-.153,33.172],[-2.248,-.108,33.412],x);
    const focus=dist(pos,[-2.337,-.165,33.148])-.026;
    return {name:'eye',pos,tgt,fov:35+10*soft(x),focus,ev:1.91-.19*x,
      radius:.0052+.002*x,time:37.3+s*.857};
  }
  if(t<cuts[3]){
    const s=t-cuts[2],u=s/(cuts[3]-cuts[2]),x=.19*u+.81*soft(u);
    const pos=mix([-1.56,.238,34.73],[-5.835,.75,33.415],x);
    pos[2]-=.125*Math.sin(x*Math.PI);
    const tgt=along(pos,[-.758,.229,35.37],[2.34,.213,37.197],soft(.17+u));
    const focus=1/lerp(1/(dist(pos,lash)-.107),1/dist(pos,lamp),soft((u-.14)/.52));
    return {name:'canopy',pos,tgt,fov:52+2*x,focus,ev:1.31-.68*soft(u*1.74),
      radius:.0095,time:42.03+s};
  }
  const s=t-cuts[3],u=s/(cuts[4]-cuts[3]),x=soft((u-.01)/.865);
  const pos=mix([3.638,1.333,38.412],[2.236,1.394,38.18],x);
  pos[2]-=.063*Math.sin(u*Math.PI);
  const home=[.19,1.104,1.97];
  const tgt=along(pos,[3.48,1.304,37.6],home,soft((u-.19)/.355));
  const focus=1/lerp(1/(dist(lamp,pos)-.025),1/28,soft((u-.236)/.29));
  return {name:'home',pos,tgt,fov:48-19*soft((u-.366)/.701),focus,ev:.01+.45*soft((u-.307)/.355),
    radius:.0057,time:48.54+s};
}

// The two tour masters integrated the wind across consecutive shutter
// centres. Replay that scalar only, once on entry. No intermediate draws.
function tourPhase(frame,vertical){
  let value=0,previous=30;
  for(let i=0;i<=frame;i++){
    const t=(i+.5)/60;
    const {environment:{hour,weather},time}=tour(t,vertical);
    const daylight=soft((Math.cos((hour-12)*Math.PI/12)+.24)/.73);
    value+=(time-previous)*(.68+.45*breeze(time,+(weather==='Rain'),daylight));
    previous=time;
  }
  return value;
}

// Fold the tripod at a walkable spawn, never inside a kettle or on the water.
const exits={porch:'Porch',rain:'Porch',dawn:'Porch',title:'Porch',
  kitchen:'Kitchen',threshold:'Kitchen',fire:'Kitchen',kettle:'Kitchen',desk:'Desk',loft:'Loft',
  trail:'Trail',rope:'Dock',boat:'Dock',aurora:'Lake view',spray:'Dock',eye:'Dock',
  canopy:'Lake view',home:'Lake view'};
export function reel(hash){
  const key=/^#reel-(wide|tall|rain)-(\d{4})$/.exec(hash);
  if(!key)return;
  const id=key[1],frame=Number(key[2]),t=(frame+.5)/60;
  if(frame>={wide:2700,tall:900,rain:1440}[id])return;
  if(id==='rain'){
    const {name,pos,tgt,fov,focus,ev,time,radius}=listening(t);
    return {view:exits[name],environment:{hour,weather:'Rain',lights,door:1},
      still:{pose:{pos,tgt,fov},format:'9:16',time,phase:phase(time,hour),ev,distance:focus,radius}};
  }
  const vertical=id==='tall';
  const {name,environment,pose,focus,radius,ev,time}=tour(t,vertical);
  return {view:exits[name],environment,still:{pose,format:vertical?'9:16':'16:9',
    time,phase:tourPhase(frame,vertical),ev,distance:focus,radius}};
}
