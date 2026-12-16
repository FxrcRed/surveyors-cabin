import * as T from 'three';
import {seeded} from './spruce-mesh.js';
import {waterY,deckY,shore,farBank,terrainHeight,trail} from './gi-shore.js';

const lamp=new T.Vector3(3.48,deckY+1.76,37.6);
const ground=(x,z)=>terrainHeight(x,z)+.098;

// All solid batches use the same BRDF. UV strips follow the long grain on
// boards and run vertically on piles. Only the albedo maps contain sRGB.
function surface(maps,env,u,kind){
  const [map,normalMap,roughnessMap]=maps;
  const mat=new T.MeshStandardMaterial({map,normalMap,roughnessMap,envMap:env,side:T.DoubleSide});
  mat.customProgramCacheKey=()=>'lakeside';
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,{kind:{value:kind},rain:u.rain,lantern:{value:lamp},power:u.glow,horizon:u.horizon,uDaylight:u.uDaylight});
    s.vertexShader='attribute vec4 strip; varying vec3 wp,local;\n'+s.vertexShader.replace('#include <uv_vertex>',`
#include <uv_vertex>
vec2 st=uv;
if(strip.x<0.)st=st.yx;
vMapUv=vNormalMapUv=vRoughnessMapUv=st*abs(strip.xy)+strip.zw;
local=position;
wp=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
`);
    s.fragmentShader='varying vec3 wp,local; uniform float kind,rain,power,uDaylight; uniform vec3 lantern,horizon;\n'+s.fragmentShader.replace('#include <map_fragment>',`
float wet=1.-smoothstep(-1.07,-.77,wp.y);
vec3 texel=texture2D(map,vMapUv).rgb;
if(kind<1.5){
  diffuseColor.rgb*=texel*(1.-.4*wet-.21*rain);
  if(kind>.5){
    float lichen=texture2D(map,vMapUv*1.73+.28).g;
    float cap=smoothstep(.27,.71,local.y+lichen*1.7-.27+.19*sin(12.*local.x+5.*local.z));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.086,.106,.045)*(.21+lichen*4.),cap*.82);
    diffuseColor.rgb*=.68+.76*smoothstep(-.24,.58,local.y);
  }else{
    diffuseColor.rgb*=.42+.58*smoothstep(-.95,-.43,wp.y);
    diffuseColor.rgb*=1.+.72*rain;
  }
}else if(kind<2.5){
  diffuseColor.rgb*=.22+.78*smoothstep(.0,.45,local.y);
}
`).replace('#include <roughnessmap_fragment>',`
#include <roughnessmap_fragment>
roughnessFactor=kind>1.5?.85:clamp(roughnessFactor+.12-.23*wet-.13*rain,.29,.96);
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
    float damp=rain*(1.-uDaylight);
    float grain=clamp(.48+diffuseColor.g*4.8+.36*(1.-roughnessFactor),.48,1.5);
    outgoingLight+=horizon*damp*grain*(.103+.36*grazing)*(.36+.64*sky)*(.34+.66*top);
  }
}
if(kind>2.5)outgoingLight=mix(diffuseColor.rgb*.32,lampColor*7.,smoothstep(.02,.14,power));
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

function granite(seed){
  const g=new T.SphereGeometry(1,36,23),p=g.attributes.position;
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

function tuft(rand){
  const p=[],idx=[],uv=[];
  for(let i=0;i<13;i++){
    const a=rand()*6.28,x=Math.cos(a),z=Math.sin(a),stem=i<3;
    const h=stem?.84+rand()*.45:.32+rand()*.55,lean=stem?.12:.21+rand()*.32;
    for(let j=0;j<=5;j++){
      const t=j/5,b=p.length/3,r=.08+lean*t*t;
      const w=stem?(j===4?.014:.004):.019*(1-t*.96);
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

export function buildDock(scene,maps,env,u,obstacles,haloMap){
  const group=new T.Group(),rand=seeded(2479),obj=new T.Object3D();
  group.name='Lakeside';
  scene.add(group);
  u.glow={value:1};
  const halo=new T.Sprite(new T.SpriteMaterial({map:haloMap,color:0xffac56,transparent:true,
    blending:T.AdditiveBlending,depthTest:true,depthWrite:false}));
  halo.position.copy(lamp);
  group.add(halo);
  const mats=[0,1,2,3].map(k=>surface(k===1?maps.slice(3):maps,env,u,k));
  group.userData.light=(ibl,day)=>{
    for(const m of mats)m.envMapIntensity=ibl*.28;
    u.glow.value=Math.max(.02,1.35*(1-T.MathUtils.smoothstep(day,.35,.85)));
    halo.scale.setScalar(.94+.58*u.rain.value);
    halo.material.opacity=.36*(u.glow.value-.02);
    halo.visible=halo.material.opacity>0;
  };
  function batch(name,g,k,max){
    const mesh=new T.InstancedMesh(g,mats[k],max),strip=new T.InstancedBufferAttribute(new Float32Array(4*max),4);
    mesh.name=name;
    mesh.count=0;
    g.setAttribute('strip',strip);
    group.add(mesh);
    return (x,y,z,w,h,d,color,yaw=0,rx=0,rz=0,s=1,t=1)=>{
      const i=mesh.count++;
      if(i>=max)throw Error(name+' capacity');
      obj.position.set(x,y,z);
      obj.rotation.set(rx,yaw,rz,'YXZ');
      obj.scale.set(w,h,d);
      obj.updateMatrix();
      mesh.setMatrixAt(i,obj.matrix);
      mesh.setColorAt(i,new T.Color(color));
      strip.setXYZW(i,s,t,rand(),Math.floor(rand()*8)/8+.009);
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
      pole(x,deckY+h-2.35,z,.124,2.35,.124,0x978678,0,0,0,-.93,.33);
      if(rand()<.54)for(let j=0;j<5;j++)ring(x,deckY+h-1.31-j*.027,z,.13,.13,.13,0xffdda2,0,1.57+.022*j);
    }
  }
  // Open-sided lean-to, pitched roof, braces and a suspended storm lamp.
  for(const z of [35.54,38.43]){
    for(const x of [2.82,4.47]){
      obstacles.push([x,z,.23]);
      const h=2.48-(x-2.82)*.22;
      plank(x,deckY+h/2,z,.13,h,.13);
      plank(x,deckY+h-.41,z+(z<36?.26:-.26),.086,.76,.086,wood,z<36?.78:-.78);
    }
    plank(3.65,deckY+2.3,z,2.17,.13,.15,wood,0,-.212);
  }
  for(const x of [2.82,4.47])plank(x,deckY+2.39-(x-2.82)*.22,37,.12,.14,3.48);
  for(let i=0;i<11;i++){
    const x=2.53+i*.22;
    plank(x,deckY+2.65-i*.048,37,.233,.064,3.63,0x958775,0,-.212);
  }
  const {x,y,z}=lamp;
  pole(x,y+.44,z,.012,.66,.012,iron);
  for(const sign of [-1,1]){
    pole(x,y+sign*.126,z,.114,.055,.114,iron);
    pole(x+.085*sign,y,z,.009,.25,.009,iron);
  }
  batch('Lantern',new T.SphereGeometry(1,20,12),3,1)(x,y,z,.084,.13,.084,0xffffff);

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
  return group;
}

export function lake(scene,u,rainMist){
  const g=new T.PlaneGeometry(110,64,440,1).rotateX(-Math.PI/2).translate(0,waterY,56);
  const p=g.attributes.position,depth=new Float32Array(2*p.count);
  for(let i=0;i<p.count;i++){
    depth[i*2]=shore(p.getX(i));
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
uniform sampler2D mirrorMap,cloudNoise;
uniform mat4 reflection;
uniform float time,rain,mirrorOn,glow;
uniform vec3 horizon,lantern,fogTint;
uniform float fogNear,fogFar;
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
  if(mirrorOn>.5){
    vec4 proj=reflection*vec4(wp,1.);
    vec2 st=.5+.5*proj.xy/proj.w;
    vec2 side=normalize(vec2(V.z,-V.x)+.00001);
    // Taper distortion at the frame edge, keeping the reflected trees intact.
    vec2 edge=min(st,1.-st);
    vec2 offset=vec2(dot(slope,side),dot(slope,side.yx*vec2(-1.,1.)))*vec2(.055,.104);
    vec2 uv=st+offset*smoothstep(vec2(0.),vec2(.023),edge);
    sky=texture2D(mirrorMap,clamp(uv,.001,.999)).rgb;
  }
  float light=horizon.b/.77;
  vec3 body=vec3(.003,.017,.021)*light;
  if(d<10.){
    vec2 q=p-.12*d*V.xz+.31*slope;
    q+=.12*vec2(noiseAt(q*2.8),noiseAt(q*3.4+5.));
    float rock=.62*pebble(q*3.6)+.38*pebble(q.yx*8.3+.4);
    vec3 gravel=mix(vec3(.004,.008,.007),vec3(.127,.113,.081),rock*rock*(.29+1.28*noiseAt(q*.81)));
    body=mix(body,gravel*light,1.-smoothstep(1.6,10.,d));
  }
  float pier=(1.-smoothstep(1.,1.68,abs(p.x-2.)))*(1.-smoothstep(35.,36.,p.y));
  pier=max(pier,(1.-smoothstep(2.7,3.35,abs(p.x-2.)))*(1.-smoothstep(1.95,2.62,abs(p.y-37.))));
  vec3 col=mix(body*(1.-.58*pier),sky*mix(.54,.94,smoothstep(5.,32.,dist)),fr);
  vec3 L=lantern-wp;
  vec3 H=normalize(normalize(L)+V);
  float glint=pow(max(0.,dot(N,H)),610.);
  col+=glow*vec3(1.,.48,.14)*glint*5.5/(1.+dot(L,L))*(1.-pier);
  float haze=smoothstep(fogNear,fogFar,dist);
  vec3 air=mix(col,fogTint,haze);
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

