// Exhibition negatives. A link can select an authored scene, never inject
// camera coordinates or toggle names. The gallery verifies these poses against
// the actual capture manifest when it is built.
const cabin=['stove_fire','hall_pendant_north','hall_pendant_south','wall_lamp',
  'ceiling_light_entry','ceiling_light_toilet','ceiling_light_living',
  'ceiling_light_loft_bed','ceiling_light_loft_rocker','entry_porch_lamp'];
const porch=['stove_fire','entry_porch_lamp','ceiling_light_entry','hall_pendant_north','hall_pendant_south'];
const fire=['stove_fire'],loft=['ceiling_light_loft_bed'];
const pier=[[2.04,1.07,26.7],[1.95,.4,37.45],48];
const frames=new Map([
  ['distant',[[.85,1.23,10.95],[-2.84,1.76,.14],43,22,cabin,.31]],
  ['brightland',[[-5.51,1.27,7.72],[-1.14,1.82,.16],47,15,fire,.18]],
  ['room',[[-.53,1.48,.47],[1.02,1.08,-.75],67,18,cabin,1,0]],
  ['still',[[.44,3.06,.85],[-.71,2.95,-1.06],56,22,loft]],
  ['doorway',[[.11,1.52,1.09],[.01,1.24,3.22],73,15,cabin,0]],
  ['lakefront',[...pier,15]],
  ['after-rain',[...pier,18]],
  ['nightfall',[...pier,22]],
  ['moored',[[2.71,1.04,32.18],[-1.89,-.16,37.82],48,15]],
  ['cove',[[1.51,1.08,35.41],[3.2,.8,38.18],61,22]],
  ['eastlight',[[2.26,1.03,29.72],[2.94,.67,37.11],52,22]],
  ['rill-s',[[.09,1.11,10.5],[0,2.97,0],65,22,cabin,.47]],
  ['hearth',[[.4,.94,-.09],[1.36,.74,-1.21],67,18,cabin,1,0]],
  ['wake',[[1.52,1.2,31.2],[-1.1,.05,36.73],61,15]],
  ['rill',[[.09,1.11,10.5],[0,2.88,0],56,22,cabin,.47]],
  ['door',[[1.06,1.34,4.68],[.107,1.35,1.33],68,22,cabin,.26]],
  ['loft2',[[.12,2.89,.83],[-.8,2.87,-1.2],63,22,loft]],
  ['lantern',[[1.25,1.18,35.24],[3.34,.78,37.82],64,22]],
  ['walk-n',[[2,1.18,31.68],[.54,1.76,.31],40,22,porch,.47]],
  ['fable',[[4.05,1.04,9.37],[-2.73,1.83,1.52],45.4,22,cabin,.31]],
  ['conifer',[[-5.46,1.03,8.93],[-.22,3.05,.54],62,22,cabin,.31]]
]);
export function plate(hash){
  if(!hash.startsWith('#photo-'))return;
  const row=frames.get(hash.slice(7));
  if(!row)return;
  const [pos,tgt,fov,hour,lights=porch,door=1,stove_door=1]=row;
  return {pose:{pos,tgt,fov},environment:{hour,lights,door,weather:hour===15?'Clear':'Rain',parts:{stove_door}}};
}

// Some negatives were made inches above the water. Leave the player at
// a walkable viewpoint when the tripod is folded, never in the lake.
const tripod=[
  ['north','9:19.5','Lake view',[-6.19,.66,29.24],[.93,3.08,38.92],11,.7,0,'Clear'],
  ['doorlight','9:19.5','Porch',[0,1.17,11.21],[-.1,3.6,.21],17,.4,22,'Rain',.37],
  ['shelter','9:19.5','Dock',[4.78,.34,32.35],[3.48,2.1,37.6],19,.5,22,'Rain'],
  ['morning','4:3','Porch',[-5.99,.9,9.12],[-1.44,2,-.45],25,.2,8.5,'Clear',.48],
  ['warmth','4:3','Kitchen',[-.41,1.25,.64],[1.42,1.11,-1.03],21,.5,22,'Rain',1,0],
  ['bay','4:3','Dock',[-9.6,.18,41.7],[-1.06,-.28,36.61],22,.2,8.25,'Clear'],
  ['watch','16:9','Dock',[3.32,1.26,36.42],[3.68,1.31,37.6],55,.2,22,'Rain',1,1,[.68,.47]],
  ['mooring','16:9','Dock',[-.46,.26,34.21],[-1.11,.1,35.34],42,.3,15,'Clear',1,1,[.37,.5]],
  ['inlet','16:9','Lake view',[-4.7,.5,28.1],[.67,2.28,39.9],18,.5,0,'Clear']
];
export function negative(hash){
  // One movie frame per in-world minute. The clock can supply a time,
  // never an arbitrary position, camera angle or scene object.
  const dial=/^#dial-(yard|lake)-([01]\d|2[0-3])([0-5]\d)$/.exec(hash);
  if(dial){
    const lake=dial[1]==='lake',hour=+dial[2]+Number(dial[3])/60;
    const [pos,tgt,lens]=lake
      ?[[-5.98,.71,30.41],[.55,2.27,39.82],19]
      :[[-5.51,1.27,7.72],[-1.14,1.82,.16],25];
    const pose={pos,tgt,fov:2*Math.atan(12/lens)*180/Math.PI};
    return {view:lake?'Lake view':'Porch',environment:{hour,weather:'Clear',lights:porch,door:1,parts:{stove_door:1}},
      still:{format:'16:9',ev:0,focus:lake?[.59,.4]:[.62,.5],pose}};
  }
  const row=tripod.find(([id])=>hash==='#lens-'+id);
  if(!row)return;
  const [,format,view,pos,tgt,lens,ev,hour,weather,door=1,stove_door=1,focus=[.5,.5]]=row;
  const lights=hour>=7&&hour<16?fire:[...porch,'wall_lamp','ceiling_light_living','ceiling_light_loft_bed'];
  const pose={pos,tgt,fov:2*Math.atan(12/lens)*180/Math.PI};
  return {view,environment:{hour,weather,lights,door,parts:{stove_door}},still:{format,ev,focus,pose}};
}
