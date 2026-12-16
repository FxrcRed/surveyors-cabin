import * as T from 'three';
import {seeded} from './spruce-mesh.js';
import {porchGLSL,porchDirect} from './gi-shader.js';
import {receiveSun,sunShadowGLSL} from './gi-sun.js';
import {waterY,deckY,shore,farBank,terrainHeight,trail} from './gi-shore.js';

const lamp=new T.Vector3(3.48,deckY+1.76,37.6);
const sedgeTones=[0x5e6943,0x757d50,0x85835c,0x968f6a].map(hex=>new T.Color(hex));
const ground=(x,z)=>terrainHeight(x,z)+.098;

// All solid batches use the same BRDF. UV strips follow the long grain on
// boards and run vertically on piles. Only the albedo maps contain sRGB.
function surface(maps,env,u,kind){
  const [map,normalMap,roughnessMap]=maps;
  const mat=new T.MeshStandardMaterial({map,normalMap,roughnessMap,envMap:env,side:T.DoubleSide});
  mat.customProgramCacheKey=()=>'lakeside';
  mat.onBeforeCompile=s=>{
    s.uniforms.sedgeTones={value:sedgeTones};
    receiveSun(s,'wp','kind<2.5');
    Object.assign(s.uniforms,{uSunShadow:u.uSunShadow,uSunMatrix:u.uSunMatrix,uSunEnabled:u.uSunEnabled,
      uSunGain:u.uSunGain,uSunFade:u.uSunFade,uDistance:u.uDistance,uLantern:u.uLantern,uPorch:u.uPorch,uEntry:u.uEntry,uOpen:u.uOpen});
    Object.assign(s.uniforms,{kind:{value:kind},rain:u.rain,lantern:{value:lamp},power:u.glow,horizon:u.horizon,uDaylight:u.uDaylight});
    s.vertexShader='uniform vec3 sedgeTones[4]; attribute vec4 strip; varying vec3 wp,local,vSedge;\n'+s.vertexShader.replace('#include <uv_vertex>',`
#include <uv_vertex>
vSedge=sedgeTones[min(3,int(strip.z*4.))];
vec2 st=uv;
if(strip.x<0.)st=st.yx;
vMapUv=vNormalMapUv=vRoughnessMapUv=st*abs(strip.xy)+strip.zw;
local=position;
wp=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
`);
    s.fragmentShader=porchGLSL+'varying vec3 wp,local,vSedge; uniform float kind,rain,power,uDaylight; uniform vec3 lantern,horizon;\n'+s.fragmentShader.replace('#include <map_fragment>',`
float dockDay=(1.-rain)*smoothstep(.45,.85,uDaylight);
float wet=1.-smoothstep(-1.07,-.77,wp.y);
vec3 texel=texture2D(map,vMapUv).rgb;
if(kind<1.5){
  diffuseColor.rgb*=texel*(1.-.4*wet-.21*rain);
  if(kind>.5){
    float lichen=texture2D(map,vMapUv*1.73+.28).g;
    float cap=smoothstep(.27,.71,local.y+lichen*1.7-.27+.19*sin(12.*local.x+5.*local.z));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.086,.106,.045)*(.21+lichen*4.),cap*.82);
    diffuseColor.rgb*=.68+.76*smoothstep(-.24,.58,local.y);
    float up=inverseTransformDirection(normalize(vNormal),viewMatrix).y;
    float mossCap=smoothstep(.75,1.01,up+lichen*1.95-.49+.25*sin(wp.x*11.+wp.z*18.));
    vec3 granite=diffuseColor.rgb*vec3(1.53,1.54,1.56);
    vec3 moss=vec3(.074,.088,.056)*(.42+lichen*3.7);
    diffuseColor.rgb=mix(diffuseColor.rgb,mix(granite,moss,.77*mossCap),dockDay);
  }else{
    diffuseColor.rgb*=.42+.58*smoothstep(-.95,-.43,wp.y);
    diffuseColor.rgb*=1.+.72*rain;
    diffuseColor.rgb*=mix(vec3(1.),vec3(1.49,1.505,1.535),dockDay);
    if(wp.z>35.&&abs(wp.y+.48)<.054){
      float edge=smoothstep(.442,.5,abs(local.z));
      float board=dot(vColor.rgb,vec3(.3,.59,.11))-.61;
      diffuseColor.rgb*=mix(vec3(1.),vec3(.90,.877,.84)*(1.+.32*board-.43*edge),dockDay);
    }
  }
}else if(kind<2.5){
  if(wp.z>23.)diffuseColor.rgb=mix(diffuseColor.rgb,vSedge,dockDay);
  diffuseColor.rgb*=.22+.78*smoothstep(.0,.45,local.y);
}
`).replace('#include <color_fragment>',`
#include <color_fragment>
// Instance colors also drive rain and night. Mute the combined reed and blade only in dry daylight.
if(kind>1.5&&kind<2.5){
  float sage=dot(diffuseColor.rgb,vec3(.28,.61,.11));
  vec3 muted=mix(vec3(sage),diffuseColor.rgb,.62)*vec3(.95,.925,1.06);
  diffuseColor.rgb=mix(diffuseColor.rgb,muted,dockDay);
}
`).replace('#include <roughnessmap_fragment>',`
#include <roughnessmap_fragment>
roughnessFactor=kind>1.5?.85:clamp(roughnessFactor+.12-.23*wet-.13*rain,.29,.96);
`).replace('#include <lights_fragment_end>',`
#include <lights_fragment_end>
if(kind>.5&&kind<2.5){${porchDirect('wp')}}
`).replace('#include <opaque_fragment>',`
vec3 L=lantern-wp;
float d2=dot(L,L);
vec3 lampColor=vec3(1.,.48,.14)*power;
if(kind<1.5){
  vec3 R=reflect(-normalize(vViewPosition),normal);
  float sky=smoothstep(.02,.54,inverseTransformDirection(R,viewMatrix).y);
  float grazing=pow(1.-clamp(dot(normalize(vViewPosition),normal),0.,1.),4.);
  outgoingLight+=horizon*sky*(.022+.15*grazing)*(.19+.81*rain)*smoothstep(-.94,-.47,wp.y);
  if(kind<.5){
    float top=smoothstep(.2,.94,inverseTransformDirection(normal,viewMatrix).y);
    float bounce=(1.08-.96*top)*smoothstep(-1.,-.56,wp.y);
    outgoingLight+=dockDay*diffuseColor.rgb*vec3(1.03,1.00,.94)*bounce;
    float damp=rain*(1.-uDaylight);
    float grain=clamp(.48+diffuseColor.g*4.8+.36*(1.-roughnessFactor),.48,1.5);
    outgoingLight+=horizon*damp*grain*(.103+.36*grazing)*(.36+.64*sky)*(.34+.66*top);
  }
}
if(kind>1.5&&kind<2.5){
  float tip=smoothstep(.15,.75,local.y);
  outgoingLight+=dockDay*diffuseColor.rgb*(.055+.135*tip);
}
if(kind>.5&&kind<1.5)outgoingLight+=dockDay*diffuseColor.rgb*.105;
if(kind>2.5){
  float core=smoothstep(.0,.85,1.-abs(local.y));
  vec3 glassGlow=mix(vec3(1.,.50,.15),vec3(1.,.86,.58),core)*power*2.8;
  outgoingLight=mix(diffuseColor.rgb*.32,glassGlow,smoothstep(.02,.14,power));
}
else if(d2<36.&&wp.y>-.55){
  vec3 N=inverseTransformDirection(normal,viewMatrix);
  float roof=2.17-.218*(wp.x-2.53);
  float shade=1.-smoothstep(roof-.05,roof+.01,wp.y);
  float falloff=(1.-smoothstep(10.,36.,d2))/(.2+d2);
  outgoingLight+=lampColor*diffuseColor.rgb*max(0.,dot(N,normalize(L)))*3.65*shade*falloff;
}
#include <opaque_fragment>
`);
  };
  mat.normalScale.setScalar(kind>1.5?0:kind?.68:.44);
  return mat;
}

function granite(seed,slices=36,rings=23){
  const g=new T.SphereGeometry(1,slices,rings),p=g.attributes.position;
  const rounded=x=>Math.sign(x)*Math.abs(x)**.68;
  for(let i=0;i<p.count;i++){
    const x=rounded(p.getX(i)),y=rounded(p.getY(i)),z=rounded(p.getZ(i));
    const r=1+.083*Math.sin(4*x+2*y+seed)*Math.cos(5*z-y)
      +.041*Math.cos(9*x+7*z+4*y+seed)+.018*Math.sin(16*z-11*y+7*x);
    p.setXYZ(i,r*(x+.16*y),r*Math.min(y,.68+.23*x-.13*z,.79-.33*x),r*Math.min(z,.84-.28*x+.11*y));
  }
  g.computeVertexNormals();
  return g;
}

function yardGranite(scene,material,stones,casters){
  const random=seeded(781);
  for(const large of [false,true]){
    const items=stones.filter(o=>o.large===large);
    const g=large?granite(8,18,12):granite(5,10,7);
    const batch=new T.InstancedMesh(g,material,items.length);
    const strip=new T.InstancedBufferAttribute(new Float32Array(items.length*4),4);
    g.setAttribute('strip',strip);
    batch.name=large?'Yard granite':'Yard gravel';
    items.forEach(({matrix},i)=>{
      batch.setMatrixAt(i,matrix);
      batch.setColorAt(i,new T.Color(i%3?0xc6c3b4:0x929081));
      strip.setXYZW(i,large?1.27:.58,large?.76:.35,random(),random());
    });
    scene.add(batch);
    casters.push({src:batch});
  }
}

function tuft(rand,blades=13,segments=5){
  const p=[],idx=[],uv=[];
  for(let i=0;i<blades;i++){
    const a=rand()*6.28,x=Math.cos(a),z=Math.sin(a),stem=i<3;
    const h=stem?.84+rand()*.45:.32+rand()*.55,lean=stem?.12:.21+rand()*.32;
    for(let j=0;j<=segments;j++){
      const t=j/segments,b=p.length/3,r=.08+lean*t*t;
      const w=stem?(j===segments-1?.016:.007):.025*(1-t*.91);
      for(const k of [-1,0,1]){
        const d=r+(k===0?w*.55:0);
        p.push(x*d-z*w*k,h*t-(stem?0:.21*t**4),z*d+x*w*k);
        uv.push(.5+.5*k,t);
      }
      if(j)for(const n of [b,b+1])idx.push(n-3,n,n+1,n-3,n+1,n-2);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildDock(scene,maps,env,u,obstacles,haloMap,casters,stones){
  const group=new T.Group(),rand=seeded(2479),obj=new T.Object3D();
  group.name='Lakeside';
  scene.add(group);
  u.glow={value:1};
  const halo=new T.Sprite(new T.SpriteMaterial({map:haloMap,color:0xffac56,transparent:true,
    blending:T.AdditiveBlending,depthTest:true,depthWrite:false}));
  halo.position.copy(lamp);
  group.add(halo);
  const mats=[0,1,2,3].map(k=>surface(k===1?maps.slice(3):maps,env,u,k));
  yardGranite(scene,mats[1],stones,casters);
  group.userData.light=(ibl,day)=>{
    for(const m of mats)m.envMapIntensity=ibl*.28;
    u.glow.value=Math.max(.02,1.35*(1-T.MathUtils.smoothstep(day,.35,.85)));
    halo.scale.setScalar(.74+.36*u.rain.value);
    halo.material.opacity=.26*(u.glow.value-.02);
    halo.visible=halo.material.opacity>0;
  };
  function batch(name,g,k,max){
    const mesh=new T.InstancedMesh(g,mats[k],max),strip=new T.InstancedBufferAttribute(new Float32Array(4*max),4);
    mesh.name=name;
    mesh.count=0;
    g.setAttribute('strip',strip);
    group.add(mesh);
    if(k<1.5)casters.push({src:mesh});
    return (x,y,z,w,h,d,color,yaw=0,rx=0,rz=0,s=1,t=1,rng=rand)=>{
      const i=mesh.count++;
      if(i>=max)throw Error(name+' capacity');
      obj.position.set(x,y,z);
      obj.rotation.set(rx,yaw,rz,'YXZ');
      obj.scale.set(w,h,d);
      obj.updateMatrix();
      mesh.setMatrixAt(i,obj.matrix);
      mesh.setColorAt(i,new T.Color(color));
      strip.setXYZW(i,s,t,rng(),Math.floor(rng()*8)/8+.009);
    };
  }
  const board=batch('Timber',new T.BoxGeometry(),0,210);
  const pole=batch('Piles',new T.CylinderGeometry(.93,1,1,18),0,105);
  const ring=batch('Lashings',new T.TorusGeometry(1,.11,6,24),0,90);
  const iron=0x484142,wood=0xb5a49a;
  const plank=(x,y,z,w,h,d,tint=wood,rx=0,rz=0)=>
    board(x,y,z,w,h,d,tint,0,rx,rz,w>d?w/3.2:-d/3.2,Math.min(.106,Math.min(w,d)/2.6));
  for(let z=23;z<39;){
    const span=Math.min(.213+rand()*.102,(z<35?35:39)-z),wide=z>=35;
    if(span>.04){
      const seam=1.44+rand();
      for(const [a,b] of wide?[[-.8,seam-.009],[seam+.009,4.8]]:[[.84,3.16]]){
        const v=.42+.46*rand();
        plank((a+b)/2+.04*(rand()-.5),deckY-.039+rand()*.007,z+span/2,b-a+.05*rand(),.073,span-.016,
          new T.Color(v,v*.94,v*.89),.019*(rand()-.5),.004*(rand()-.5));
      }
    }
    z+=span;
  }
  for(const x of [1.12,2,2.88,-.52,4.52])plank(x,deckY-.17,x<1||x>3?37:31,.18,.21,x<1||x>3?4:16);
  for(const z of [23.7,26.15,28.93,32.1,34.88,35.34,38.64]){
    const wide=z>35;
    plank(2,deckY-.34,z,wide?5.76:2.48,.15,.2);
    for(const side of [-1,1]){
      const x=2+side*(wide?2.84:1.18),h=1.55+rand()*.39;
      const topY=deckY+h-1.175,botY=Math.min(topY-2.35,ground(x,z)-.45),len=topY-botY;
      pole(x,(topY+botY)/2,z,.124,len,.124,0x978678,0,0,0,-.93,.33);
      if(rand()<.54)for(let j=0;j<5;j++)ring(x,deckY+h-1.31-j*.027,z,.13,.13,.13,0xffdda2,0,1.57+.022*j);
    }
  }
  // Open-sided lean-to, pitched roof, braces and a suspended storm lamp.
  const roofPitch=-.212, roofSlope=-Math.tan(roofPitch), cosPitch=Math.cos(roofPitch);
  const roofMidY=rx=>deckY+2.65-(rx-2.53)*roofSlope;
  const roofUnderY=rx=>roofMidY(rx)-.032/cosPitch;
  const rafterMidY=rx=>roofUnderY(rx)-.065/cosPitch+.004;
  for(const z of [35.54,38.43]){
    for(const x of [2.82,4.47]){
      obstacles.push([x,z,.23]);
      const topY=rafterMidY(x)-.055;
      const h=topY-deckY;
      plank(x,deckY+h/2,z,.13,h,.13);
      plank(x,topY-.40,z+(z<36?.26:-.26),.086,.76,.086,wood,z<36?.78:-.78);
    }
    plank(3.65,rafterMidY(3.65),z,2.17,.13,.15,wood,0,roofPitch);
  }
  for(const x of [2.82,4.47])plank(x,rafterMidY(x)-.125,37,.12,.14,3.48);
  for(let i=0;i<11;i++){
    const x=2.53+i*.22;
    plank(x,roofMidY(x),37,.223,.064,3.63,0x958775,0,roofPitch);
  }
  const {x,y,z}=lamp;
  const lampRand=seeded(4109);
  const rodTop=roofUnderY(x)+.006, rodBot=y+.14, rodLen=rodTop-rodBot;
  pole(x,(rodTop+rodBot)/2,z,.011,rodLen,.011,iron);
  for(const sign of [-1,1]){
    pole(x,y+sign*.126,z,.108,.044,.108,iron);
    pole(x+.082*sign,y,z,.008,.25,.008,iron);
  }
  // Extra lantern hardware uses an independent stream so downstream granite/sedge/obstacle layout stays invariant.
  pole(x,roofUnderY(x)-.014,z,.052,.028,.052,iron,0,0,0,1,1,lampRand);
  pole(x,y+.158,z,.074,.034,.074,iron,0,0,0,1,1,lampRand);
  for(const sign of [-1,1])pole(x,y,z+.082*sign,.008,.25,.008,iron,0,0,0,1,1,lampRand);
  batch('Lantern',new T.SphereGeometry(1,24,14),3,1)(x,y,z,.076,.115,.076,0xffffff);

  const rocks=[1,5,8,13].map(n=>batch('Granite',granite(n),1,220));
  function stone(x,z,r){
    if(Math.abs(x-2)<1.56&&z>21)return;
    if(r>.32&&z<27)obstacles.push([x,z,r*.79+.11]);
    const h=r*(.42+.48*rand());
    rocks[Math.floor(rand()*4)](x,ground(x,z)-.16*h,z,r,h,r*(.53+.56*rand()),0xc7c6b9,rand()*6.28,.3*rand(),-.25*rand(),1.6,.84);
  }
  for(let i=0;i<45;i++){
    const x=rand()*41-18,z=shore(x)+rand()*4-2.8,r=.24+rand()**2*1.1;
    stone(x,z,r);
    for(let j=0;j<5;j++)stone(x+rand()*3-1.5,z+rand()*2-1,.09+r*rand()*.55);
  }
  for(const [x,z,r] of [[-2,28,1.31],[-3,28.8,.84],[-1,27.5,.77],[5,27.6,1.32],[6,28,.69],[4,26.7,.66]])stone(x,z,r);
  const grass=batch('Sedges and rushes',tuft(rand),2,3400);
  for(let i=0;i<72;i++){
    const cx=rand()*54-23,cz=shore(cx)+rand()*2-1;
    for(let j=0;j<26;j++){
      const x=cx+rand()*2.6-1.3,z=cz+rand()*1.6-.8;
      if(Math.abs(x-2)<1.85||Math.abs(z-shore(x))>1.7)continue;
      const h=.42+rand()*.67;
      grass(x,ground(x,z)-.07,z,.64,h,.64,rand()<.5?0x956833:0xc89e56,rand()*6.28);
    }
  }
  for(let i=0;i<1100;i++){
    const z=10+rand()*14,x=trail(z)+(i%2?1:-1)*(1.06+rand()**1.7*6);
    if(z>shore(x)-.5)continue;
    const h=.11+rand()**2*.45;
    grass(x,ground(x,z)-.046,z,h*1.6,h,h*1.6,rand()<.6?0x56602e:0x848044,rand()*6.28);
    if(i%6===0&&Math.abs(x-trail(z))>1.6)stone(x,z,.07+rand()**2*.44);
  }
  // Fringe grass above the water line, on a separate stream from the dock hardware.
  const grassRand=seeded(861);
  function fringe(x,z,h){
    if(Math.abs(x-2)<2.1||z>shore(x)+.3)return;
    const i=shoreGrass.count++;
    obj.position.set(x,ground(x,z)-.023,z);
    obj.rotation.set(0,grassRand()*6.28,0);
    obj.scale.set(h*1.28,h,h*1.28);
    obj.updateMatrix();
    shoreGrass.setMatrixAt(i,obj.matrix);
    shoreGrass.setColorAt(i,new T.Color(0x73763f));
    shoreStrip.setXYZW(i,1,1,grassRand(),0);
  }
  const shoreGeo=tuft(grassRand,7,3),shoreStrip=new T.InstancedBufferAttribute(new Float32Array(4*1570),4);
  shoreGeo.setAttribute('strip',shoreStrip);
  const shoreGrass=new T.InstancedMesh(shoreGeo,mats[2],1570);
  shoreGrass.count=0;
  shoreGrass.name='Bank meadow';
  group.add(shoreGrass);
  for(let i=0;i<125;i++){
    const x=grassRand()*42-17,z=shore(x)-grassRand()*3.8;
    for(let j=0;j<10;j++)fringe(x+1.9*grassRand()-1,z+grassRand()-.45,.18+.45*grassRand());
  }
  for(let i=0;i<32;i++){
    const x=9+grassRand()*19,z=shore(x)-.36-grassRand()*1.76;
    for(let j=0;j<10;j++)fringe(x+1.6*grassRand()-.8,z+grassRand()-.47,.21+.33*grassRand());
  }
  // Keep yard perimeter tufts outside the Lakeside group so bankBounds stays in
  // z >= 10 and S3 frustum-culls the entire lakeside dock/shoreline cleanly.
  const yardTuftGeo=tuft(rand), yardTuftMax=160;
  const yardStrip=new T.InstancedBufferAttribute(new Float32Array(4*yardTuftMax),4);
  yardTuftGeo.setAttribute('strip',yardStrip);
  const yardTufts=new T.InstancedMesh(yardTuftGeo,mats[2],yardTuftMax);
  yardTufts.name='Yard sedges';
  yardTufts.count=0;
  const yardAnchors=[[-4.55,1.35],[2.22,4.63],[-7.85,5.2],[4.6,-3],[3.3,2.61],[2.35,-2.35],[-2.45,-2.3],[2.55,.4],[-2.6,-.6]];
  for(const [ax,az] of yardAnchors){
    for(let j=0;j<16;j++){
      const ang=rand()*6.28,rad=.34+rand()*1.45;
      const x=ax+Math.cos(ang)*rad,z=az+Math.sin(ang)*rad;
      if(Math.abs(x)<2.28&&Math.abs(z)<2.28)continue;
      if(z>1.3&&z<9.4&&x>-6.8&&x<2.45)continue;
      const i=yardTufts.count++;
      if(i>=yardTuftMax)break;
      const h=.10+rand()**1.7*.28;
      obj.position.set(x,ground(x,z)-.04,z);
      obj.rotation.set(0,rand()*6.28,0,'YXZ');
      obj.scale.set(h*1.45,h,h*1.45);
      obj.updateMatrix();
      yardTufts.setMatrixAt(i,obj.matrix);
      yardTufts.setColorAt(i,new T.Color(rand()<.65?0x4c582a:0x6d6e3a));
      yardStrip.setXYZW(i,1,1,rand(),Math.floor(rand()*8)/8+.009);
    }
  }
  scene.add(yardTufts);
  for(const [x,z,len,yaw] of [[-1.34,12,3.2,.2],[3.72,16,2.7,-.46],[-1.15,19,3.64,-.25],[4.74,21,2.1,.4]]){
    const dx=.5*len*Math.sin(yaw),dz=.5*len*Math.cos(yaw);
    const a=ground(x-dx,z-dz),b=ground(x+dx,z+dz);
    for(let i=-5;i<=5;i++)obstacles.push([x+dx*i/5,z+dz*i/5,.34]);
    obstacles.push([x+.54,z,.31]);
    pole(x,(a+b)/2+.12,z,.21,len,.21,0x78604b,yaw,1.57-Math.atan2(b-a,len),0,-1,.38);
    pole(x+.54,ground(x+.54,z)+.19,z,.23,.54,.23,0x927961,0,0,0,-.32,.39);
  }
  // Broken outcrop continuing into the shallows, with submerged roots.
  for(const [x,z,r,h] of [[-2.7,29.55,.82,.72],[-2.1,30.2,.47,.65],[-1.2,31.82,.71,1.05],
      [-.37,28.85,.36,.53],[4.8,29.44,.51,.64],[5.4,29.37,.44,.55]]){
    rocks[Math.floor(rand()*4)](x,waterY-.44*h,z,r,h,.73*r,0xaba59e,rand()*6.28,.12,.25,1.3,.9);
  }
  // Add real parallax just across the waterline, outside the walking lane.
  for(const side of [-1,1])for(let i=0;i<34;i++){
    const x=2+side*(1.46+rand()*3.7),z=shore(x)+rand()*.84-.23;
    const r=.054+.15*rand()**2;
    rocks[i%4](x,ground(x,z)+.01,z,r,.64*r,.79*r,0x979590,rand()*6.28,.16,.08,.42,.32);
  }
  // Append after all seeded batches so existing hardware and plants stay put.
  for(let i=0;i<23;i++){
    const x=10+grassRand()*15;
    stone(x,shore(x)-grassRand()*2.25,.18+.54*grassRand());
  }
  return group;
}

export function lake(scene,u,rainMist){
  const g=new T.PlaneGeometry(143,64,572,1).rotateX(-Math.PI/2).translate(16.5,waterY,56);
  const p=g.attributes.position,depth=new Float32Array(2*p.count);
  for(let i=0;i<p.count;i++){
    depth[i*2]=shore(Math.min(p.getX(i),30));
    depth[i*2+1]=farBank(p.getX(i));
  }
  g.setAttribute('coast',new T.BufferAttribute(depth,2));
  const mat=new T.ShaderMaterial({
    uniforms:{...u,mirrorMap:{value:null},reflection:{value:new T.Matrix4()},mirrorOn:{value:0},lantern:{value:lamp},
      fogNear:{value:scene.fog.near},fogFar:{value:scene.fog.far},fogTint:{value:scene.fog.color}},
    vertexShader:`
attribute vec2 coast;
varying vec2 bank;
varying vec3 wp;
void main(){
  wp=position;
  bank=coast;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`,
    fragmentShader:`
varying vec2 bank;
varying vec3 wp;
uniform sampler2D mirrorMap,cloudNoise,uRiverbed;
uniform float uDaylight;
uniform mat4 reflection;
uniform float time,rain,mirrorOn,glow;
uniform vec3 horizon,lantern,fogTint;
uniform float fogNear,fogFar;
${sunShadowGLSL}
${rainMist}
float noiseAt(vec2 p){
  vec2 f=fract(p);
  return texture2D(cloudNoise,(floor(p)+f*f*(3.-2.*f)+.5)/256.).r;
}
float waves(vec2 p){
  p+=1.35*vec2(noiseAt(.16*p+time*.034),noiseAt(.12*p+8.-time*.021));
  vec2 a=mat2(.83,.56,-.56,.83)*p,b=mat2(.42,-.91,.91,.42)*p;
  return .062*noiseAt(a*vec2(.36,1.22)+time*.17)
        +.029*noiseAt(b*vec2(1.11,2.68)-time*.27)
        +.012*noiseAt(a*vec2(3.1,6.9)+time*vec2(-.4,.32))
        +.005*noiseAt(b*vec2(6.3,12.7)-time*.63);
}
vec2 rainRing(vec2 p){
  vec2 id=floor(p);
  vec2 seed=vec2(noiseAt(id),noiseAt(id+31.));
  vec2 delta=fract(p)-.5-.26*(seed-.5);
  float age=fract(time*(1.1+.65*seed.x)+seed.y);
  float r=length(delta),edge=r-.36*age;
  float envelope=smoothstep(.0,.12,age)*(1.-age)*exp(-42.*abs(edge));
  return delta/max(.001,r)*cos(96.*edge)*envelope;
}
float pebble(vec2 p){
  vec2 i=floor(p),f=fract(p);
  float value=0.;
  for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
    vec2 k=vec2(x,y),id=i+k;
    vec2 rnd=vec2(noiseAt(id),noiseAt(id+53.));
    vec2 d=(k+rnd-f)*vec2(.78,1.09);
    d.x+=d.y*(rnd.y-.5);
    float r=dot(d,d)/(.26+1.15*noiseAt(id+26.));
    value=max(value,(.21+.87*rnd.x)*(1.-smoothstep(.065,.35,r))*(1.+d.y));
  }
  return value;
}
void main(){
  vec3 ray=cameraPosition-wp,V=normalize(ray);
  float dist=length(ray),d=max(0.,min(wp.z-bank.x,bank.y-wp.z));
  vec2 p=wp.xz;
  float pixel=max(length(dFdx(p)),length(dFdy(p)));
  float h=waves(p);
  vec2 slope=(vec2(waves(p+vec2(.058,0)),waves(p+vec2(0,.058)))-h)/.058;
  slope*=mix(.31,.64,noiseAt(p*.112))*(1.-.83*smoothstep(.04,.54,pixel));
  slope+=(vec2(noiseAt(p*17.+time),noiseAt(p.yx*21.-time))-.5)*(.034+.066*rain)*(1.-smoothstep(.02,.09,pixel));
  if(rain>0.&&pixel<.045)slope+=.085*rainRing(2.4*p)*(1.-smoothstep(.009,.045,pixel));
  vec3 N=normalize(vec3(-slope.x,1.,-slope.y));
  float fr=.027+.91*pow(1.-clamp(dot(V,N),0.,1.),4.6);
  vec3 sky=horizon;
  // Beyond the mirror budget on the trail, the opposite forest occupies
  // the grazing angles. Keep this fallback darker than the open sky.
  if(mirrorOn<.5)sky*=mix(vec3(1.),vec3(.15,.22,.26),uSunFade*(1.-smoothstep(.02,.13,V.y)));
  if(mirrorOn>.5){
    vec4 proj=reflection*vec4(wp,1.);
    vec2 st=.5+.5*proj.xy/proj.w;
    vec2 side=normalize(vec2(V.z,-V.x)+.00001);
    // Taper distortion at the frame edge, keeping the reflected trees intact.
    vec2 edge=min(st,1.-st);
    vec2 offset=vec2(dot(slope,side),dot(slope,side.yx*vec2(-1.,1.)))*vec2(.055,.104);
    offset*=mix(1.,(1.08+.47*smoothstep(9.,30.,dist))*smoothstep(.04,1.9,d),uSunFade);
    vec2 uv=st+offset*smoothstep(vec2(0.),vec2(.023),edge);
    // At grazing angles sample just inside the reflected bank, away from the clip edge.
    uv.y-=uSunFade*.009*smoothstep(20.,44.,dist)*(1.-smoothstep(.1,2.4,d));
    sky=texture2D(mirrorMap,clamp(uv,.001,.999)).rgb;
    // Suppress sky leakage across the shallow, obliquely clipped bank.
    float edgeShade=uSunFade*smoothstep(30.,42.,dist)*(1.-smoothstep(.1,1.8,d));
    sky=mix(sky,vec3(.014,.022,.016),edgeShade);
  }
  float light=horizon.b/.77;
  vec3 body=vec3(.003,.017,.021)*light;
  // Retain the existing low-light riverbed response for dusk and storms.
  float lakeDay=(1.-rain)*smoothstep(.45,.85,uDaylight);
  if(d<10.&&lakeDay<1.){
    vec2 q=p-.12*d*V.xz+.31*slope;
    q+=.12*vec2(noiseAt(q*2.8),noiseAt(q*3.4+5.));
    float rock=.62*pebble(q*3.6)+.38*pebble(q.yx*8.3+.4);
    vec3 gravel=mix(vec3(.004,.008,.007),vec3(.127,.113,.081),rock*rock*(.29+1.28*noiseAt(q*.81)));
    body=mix(body,gravel*light,1.-smoothstep(1.6,10.,d));
  }
  if(lakeDay>0.){
    vec3 transmitted=vec3(.006,.018,.029)*light;
    if(d<13.){
      vec3 R=refract(-V,normalize(mix(vec3(0.,1.,0.),N,.55)),1./1.333);
      float waterDepth=.185*d;
      vec3 bedP=wp+R*(waterDepth/max(.36,-R.y));
      vec2 q=bedP.xz+.085*slope;
      q+=.24*vec2(noiseAt(q*.84),noiseAt(q*.75+8.));
      vec2 rot=mat2(.8,.6,-.6,.8)*q;
      float lod=max(0.,log2(max(.0001,pixel)*630.));
      vec3 coarse=textureLod(uRiverbed,q*.77,lod).rgb;
      vec3 fine=textureLod(uRiverbed,rot*1.67+.36,lod+1.).rgb;
      float relief=dot(coarse,vec3(.3,.59,.11));
      float cracks=1.-smoothstep(.016,.11,relief);
      float cluster=smoothstep(.32,.67,noiseAt(q*.94+.58));
      vec3 gravel=mix(coarse,fine,max(.64*cracks,cluster))*(.21+.69*smoothstep(.02,.21,relief));
      gravel*=.52+.64*noiseAt(rot*1.33);
      float sunVis=sunVisibility(bedP,vec3(0.,1.,0.));
      float caustic=0.;
      if(uSunEnabled>.5&&sunVis>.25){
        float bend=noiseAt(rot*2.4+.22*time)+noiseAt(q*4.6-.16*time);
        caustic=.108*exp(-17.*abs(bend-1.))*smoothstep(.25,.8,sunVis);
      }
      vec3 extinction=mix(vec3(.68,.64,.65),vec3(.39,.79,1.83),uSunFade);
      vec3 T=exp(-waterDepth*extinction);
      vec3 direct=(1.+caustic)*sunVis*uSunFade*vec3(.674,.693,.555);
      vec3 bedLight=gravel*(vec3(.046,.058,.07)*light+direct);
      transmitted=mix(transmitted,bedLight*T+transmitted*(1.-T),(1.-smoothstep(2.6,10.,d))*(1.-smoothstep(12.,34.,dist)));
    }
    body=mix(body,transmitted,lakeDay);
    float openWater=smoothstep(8.,28.,dist);
    float reflectionWeight=.043+.14*smoothstep(3.,13.,d)+.56*openWater;
    fr=mix(fr,max(fr,reflectionWeight),lakeDay);
    sky*=mix(vec3(1.),vec3(.57,.63,.73),lakeDay*(1.-openWater));
  }
  float pier=(1.-smoothstep(1.,1.68,abs(p.x-2.)))*(1.-smoothstep(35.,36.,p.y));
  pier=max(pier,(1.-smoothstep(2.7,3.35,abs(p.x-2.)))*(1.-smoothstep(1.95,2.62,abs(p.y-37.))));
  vec3 col=mix(body*(1.-mix(.58,.18,uSunFade)*pier),sky*mix(.54,.94,smoothstep(5.,32.,dist)),fr);
  vec3 L=lantern-wp;
  vec3 H=normalize(normalize(L)+V);
  float glint=pow(max(0.,dot(N,H)),610.);
  col+=glow*vec3(1.,.48,.14)*glint*5.5/(1.+dot(L,L))*(1.-pier);
  float haze=smoothstep(fogNear,fogFar,dist);
  vec3 air=mix(col,fogTint,haze);
  // The reflected camera already integrated fog up to the reflected object.
  if(mirrorOn>.5)air+=lakeDay*fr*haze*(sky*mix(.54,.94,smoothstep(5.,32.,dist))-fogTint);
  if(rain>.5)air=mix(air,stormAir(col,wp,dist,fogTint*vec3(.73,.77,.79)),mix(.46,1.,smoothstep(18.,fogFar,dist)));
  gl_FragColor=vec4(air,1.);
}`
  });
  const mesh=new T.Mesh(g,mat);
  mesh.onBeforeRender=()=>{
    mat.uniforms.fogNear.value=scene.fog.near;
    mat.uniforms.fogFar.value=scene.fog.far;
  };
  mesh.name='Nordic lake';
  scene.add(mesh);
  return mesh;
}

