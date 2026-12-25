import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {breeze} from './gi-audio.js';
import {porchGLSL,porchDirect} from './gi-shader.js';
import {receiveSun,sunShadowGLSL} from './gi-sun.js';

import {trail,shore,farBank,terrainHeight,waterY} from './gi-shore.js';
import {buildDock,lake,axis,gap,cutGLSL,deadwood,timberBatch,westCape,eastCape,rainRingsGLSL} from './gi-dock.js';

import { seeded, geometry, ARCHETYPES } from './spruce-mesh.js';

const mirrorBoundary=11.5;
const rimTrees=[[-6.48,4.06,1],[-1.74,9.24,-1]];

function boughs(random,tiers,base=.19){
  const pos=[],uv=[],indices=[],colors=[];
  for(let i=0;i<tiers;i++){
    const h=base+(.98-base)*i/(tiers-1), n=Math.round(7-3*h);
    const phase=i*2.39996+random();
    for(let j=0;j<n;j++){
      if(random()<.055)continue;
      const a=phase+6.283*(j+.44*random())/n;
      const span=(base<.1?.36:.305)*Math.pow(1-h,base<.1?.57:.72)*(.75+.48*random());
      for(let layer=0;layer<(tiers<=12?1:2);layer++){
        const tile=h>.82?3:Math.floor(random()*3);
        const yaw=a+layer*.29, dx=Math.cos(yaw),dz=Math.sin(yaw);
        const tilt=layer?.52:-.37, first=pos.length/3;
        const len=span*(1-.19*layer);
        const lift=(base<.1?-.36+.48*h:-.26+.72*h)+.15*(random()-.5);
        for(let k=0;k<3;k++){
          const t=k/2, r=t*len;
          const y=h+.028*Math.sin(a*21.)+len*(lift*t-.21*Math.sin(t*2.88)+.04*t*t);
          for(const side of [-1,1]){
            const w=side*(base<.1?.54:.35)*len*(1-.16*t*t);
            pos.push(dx*r-dz*w,Math.max(.012,y+w*tilt),dz*r+dx*w);
            uv.push((tile%2)*.5+.25+side*.241,(1-(tile>>1))*.5+.009+t*.482);
            const c=(.43+.5*t)*(.85+random()*.31);
            colors.push(c*.29,c*.44,c*.32);
          }
          const b=first+2*k;
          if(k)indices.push(b-2,b-1,b,b,b-1,b+1);
        }
      }
    }
  }
  if(base<.1&&tiers>5){
    // Interleaved vertical shoots fill the central leader between radial tiers.
    for(let i=0;i<tiers*2;i++){
      const t=i/(tiers*2),a=i*2.4,top=.35+.65*t,w=.155*(1.-.76*t);
      const b=pos.length/3;
      for(const j of [0,1])for(const side of [-1,1]){
        pos.push(Math.cos(a)*side*w,top-(1-j)*.32,Math.sin(a)*side*w);
        uv.push(.25+side*.23,.52+j*.46);
        colors.push(.17,.285,.19);
      }
      indices.push(b,b+1,b+2,b+2,b+1,b+3);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Integrate a shallow layer of drifting mist along the sightline. Use the
// same density for ground and trees so the foot of a trunk never floats.
const rainMist=`
vec3 stormAir(vec3 lit,vec3 surface,float depth,vec3 air){
  vec3 ray=surface-cameraPosition;
  float low=0.;
  for(int i=0;i<4;i++){
    vec3 p=cameraPosition+ray*(.125+.25*float(i));
    float drift=sin(dot(p.xz,vec2(.38,.23))+time*.085)
               +sin(dot(p.xz,vec2(-.19,.51))-time*.048);
    float height=p.y-(${waterY})*smoothstep(19.,28.,p.z);
    low+=exp(-max(0.,height)*1.24)*(.24+.116*drift)*smoothstep(6.,16.,length(p.xz));
  }
  float mistHeight=smoothstep(.1,3.4,surface.y);
  float basin=smoothstep(20.,34.,surface.z);
  float haze=smoothstep(7.,48.+32.*basin,depth+2.4*low+mistHeight*2.1);
  float bank=1.-exp(-low*(.052-.023*basin)*max(0.,depth-10.));
  float glow=.93+.23*exp(-abs(surface.y-4.)*.32);
  return mix(mix(lit,air*glow,haze),air*.71,bank);
}
`;

// A wide shoreline box can pass all six frustum planes even when every
// corner of the camera frustum is north of it.
const corner=new T.Vector3();
function southLimit(camera){
  let z=camera.position.z;
  for(const x of [-1,1])for(const y of [-1,1])
    z=Math.max(z,corner.set(x,y,1).unproject(camera).z);
  return z;
}

// Ease the quadratic shore beyond the playable beach into a low eastern spit.
function woodlandHeight(x,z){
  const original=terrainHeight(x,z);
  // Overlapping ridges continue behind the waterline, including the return
  // along the western shore visible when looking back from the pier.
  const west=Math.max(-x-40,0)*T.MathUtils.smoothstep(54-z,0,15);
  const setback=Math.max(west,westCape(z)-x,x-eastCape(z),z-farBank(x));
  const ridge=(4.9+1.25*Math.sin(.21*x+.14*z)+.74*Math.sin(.49*z-.12*x))
    *T.MathUtils.smoothstep(setback,1,11)
    +(4.7+2.3*Math.cos(.12*x-.21*z))*T.MathUtils.smoothstep(setback,13,26);
  if(z<36)return original+ridge;
  const inland=Math.max(x-eastCape(z),westCape(z)-x,z-farBank(x),shore(Math.min(x,30))-z);
  const crest=.60+.17*Math.sin(x*.27+z*.21)+.10*Math.sin(x*.81-z*.42);
  const bank=waterY-.098+crest*Math.tanh(inland*.42);
  const edge=Math.max(T.MathUtils.smoothstep(x,26,34),T.MathUtils.smoothstep(z,60,65));
  return T.MathUtils.lerp(original,bank,edge*T.MathUtils.smoothstep(z,36,42))+ridge;
}

function backdrop(scene,trees,leaves,bark,obstacles){
  const random=seeded(90247),obj=new T.Object3D();
  const under=[],bay=[];
  function tree(row,x,z,h,w,rng=random){
    const y=woodlandHeight(x,z);
    if(y<waterY-.04)return;
    obj.position.set(x,y-.11,z);
    obj.scale.set(w,h,w);
    obj.rotation.y=rng()*6.28;
    obj.updateMatrix();
    const bounds=new T.Box3(new T.Vector3(x-.48*w,y-.1,z-.48*w),new T.Vector3(x+.48*w,y+h+.2,z+.48*w));
    row.push({x,z,w,h,matrix:obj.matrix.clone(),bounds,extra:true});
  }
  for(const [radius,n,height] of [[15.7,30,6],[21,42,8],[28,57,10],[35,72,14],[42,78,16]]){
    for(let i=0;i<n;i++){
      const a=(i+.76*random())*6.283/n+radius,r=radius+5*(random()-.5);
      const x=r*Math.sin(a),z=r*Math.cos(a);
      if(z>8&&(Math.abs(x-trail(z))<4.1||z>shore(x)-2.6))continue;
      const h=height*(.77+.54*random());
      // More open shore-facing crowns keep the beach clear at eye level.
      const width=h*(.63+.32*random())*(z>18?.64:1);
      tree(under,x,z,h,width);
      if(z>9&&z<27)obstacles.push([x,z,.16+h*.009]);
    }
  }
  // Loose groves, with shorter outliers in front and a second canopy on the
  // ridge. All decisions, including yaw, are isolated from playable stands.
  const horizonRand=seeded(73127);
  function groves(start,end,shorePoint){
    for(const [inset,spacing,base] of [[1.2,5.2,4.4],[4.8,6.1,10.2],[13,7.3,14.6],[23,10.8,11.2]]){
      for(let c=start;c<end;c+=spacing*(.48+1.02*horizonRand())){
        const height=base*(.62+.73*horizonRand()),n=2+Math.floor(4*horizonRand());
        for(let i=0;i<n;i++){
          const along=c+(horizonRand()-.5)*spacing;
          const [x,z]=shorePoint(along,inset*(.68+.41*horizonRand())+horizonRand()*3.1);
          const h=height*(.54+.72*horizonRand());
          tree(bay,x,z,h,h*(.55+.39*horizonRand()),horizonRand);
        }
      }
    }
  }
  groves(-95,115,(x,d)=>[x,farBank(x)+d]);
  groves(33,84,(z,d)=>[eastCape(z)+d,z]);
  groves(7,79,(z,d)=>[westCape(z)+8*(1-T.MathUtils.smoothstep(z,38,55))-d,z]);
  for(const list of [under,bay]){
    const distant=list===bay;
    const crown=boughs(random,distant?12:11,.04);
    const trunk=new T.CylinderGeometry(.002,.015,1,6).translate(0,.5,0);
    trunk.setAttribute('color',new T.BufferAttribute(new Float32Array(trunk.attributes.position.count*3).fill(.83),3));
    const trunks=new T.InstancedMesh(trunk,bark,list.length),crowns=new T.InstancedMesh(crown,leaves,list.length);
    trunks.frustumCulled=crowns.frustumCulled=false;
    crowns.renderOrder=5;
    crowns.name=distant?'Bay spruce':'Woodland spruce';
    scene.add(trunks,crowns);
    trees.push({list,trunks,crowns,distant});
  }
}

// Small bilberry and spruce clumps share the needle atlas and the crown program.
function scrub(scene,leaves,casters,contacts){
  const random=seeded(36407),habit=seeded(9301),obj=new T.Object3D();
  const g=boughs(random,5,.03);
  const clumps=new T.InstancedMesh(g,leaves,720);
  clumps.name='Forest floor';
  clumps.count=0;
  function cluster(cx,cz,width,n,h){
    for(let i=0;i<n&&clumps.count<720;i++){
      const a=random()*6.283,r=random()*width;
      const x=cx+r*Math.cos(a),z=cz+r*Math.sin(a);
      if(Math.abs(x)<2.15&&Math.abs(z)<2.10)continue;
      if(z>1.45&&(Math.abs(x-trail(z))<1.48||z>shore(x)-1))continue;
      if(z>2&&z<9&&Math.abs(x+z-1.8)<1.28)continue;
      const scale=h*(.31+random());
      obj.position.set(x,.074+terrainHeight(x,z),z);
      obj.rotation.set((habit()-.5)*.37,random()*6.28,(habit()-.5)*.44,'YXZ');
      obj.scale.set(scale*(2.4+habit()*1.5),scale*(.57+habit()*.59),scale*(2.1+habit()*1.37));
      obj.updateMatrix();
      clumps.setMatrixAt(clumps.count++,obj.matrix);
    }
  }
  for(const [x,z] of [...contacts,[-2,1],[2,1],[-5.5,4.5],[-2.5,7.7]])cluster(x,z,1.35,10,.23);
  for(let i=0;i<130;i++){
    const a=random()*6.283,r=5.8+22*random();
    cluster(r*Math.cos(a),r*Math.sin(a),2.4,6,r<10?.44:.94);
  }
  scene.add(clumps);
  casters.push({src:clumps});
}

// Align the local Y axis with the grade and bury the lower half in duff.
function seatTwig(obj){
  const {x,z}=obj.position,half=.5*obj.scale.y;
  const dx=-Math.cos(obj.rotation.y)*half,dz=Math.sin(obj.rotation.y)*half;
  const a=terrainHeight(x-dx,z-dz),b=terrainHeight(x+dx,z+dz);
  obj.rotation.z=Math.PI/2-Math.atan2(b-a,2*half);
  obj.scale.x*=.55;
  obj.scale.z*=.55;
  obj.position.y=.098+Math.min(terrainHeight(x,z),(a+b)*.5)+.19*obj.scale.x;
}

function litter(scene,mat,stones,contacts){
  const random=seeded(8753),obj=new T.Object3D();
  const sticks=new T.InstancedMesh(new T.CylinderGeometry(.74,1,1,5,2),mat,565);
  sticks.geometry.setAttribute('capFace',new T.BufferAttribute(new Float32Array(sticks.geometry.attributes.position.count),1));
  sticks.geometry.setAttribute('woodBatch',new T.BufferAttribute(new Float32Array(sticks.geometry.attributes.position.count).fill(3),1));
  sticks.name='Pine litter';
  sticks.count=0;
  for(let i=0;i<565;i++){
    const a=random()*6.283,r=2.4+random()**1.5*7.7;
    const x=i<510?Math.cos(a)*r:-1.95+Math.cos(a)*r*.095;
    const z=i<510?Math.sin(a)*r:6.72+Math.sin(a)*r*.128;
    // Keep loose debris out of the worn entry apron and the path to the lake.
    if(Math.abs(x)<2.1&&z>-2.15&&z<4.1)continue;
    if(z>1.4&&(Math.abs(x-trail(z))<1.18||Math.abs(x+z-1.8)<.86))continue;
    if(i>=510&&Math.abs(x-trail(z))<1.47)continue;
    const chip=i%7===0;
    const size=chip?.035+random()*.12:.007+random()*.013;
    obj.rotation.set(0,random()*6.283,chip?0:Math.PI/2);
    obj.position.set(x,terrainHeight(x,z)+.091,z);
    if(chip){
      obj.scale.set(size,.61*size,size*1.27);
      obj.updateMatrix();
      stones.push({matrix:obj.matrix.clone(),x,z,large:false});
    }else{
      obj.scale.set(size,.13+random()**2*(i<510?.51:.21),size);
      seatTwig(obj);
      obj.updateMatrix();
      sticks.setMatrixAt(sticks.count,obj.matrix);
      sticks.setColorAt(sticks.count++,new T.Color().setScalar(.56+random()*.74));
    }
  }
  for(const [x,z] of contacts.slice(0,4)){
    for(let i=0;i<6;i++){
      const a=i*1.047+random()*.41;
      obj.position.set(x+.255*Math.cos(a),terrainHeight(x,z)+.123,z+.255*Math.sin(a));
      obj.rotation.set(0,-a,-.25-random()*.34);
      obj.scale.set(.31,.115,.098);
      obj.updateMatrix();
      stones.push({matrix:obj.matrix.clone(),x,z,large:false});
    }
  }
  scene.add(sticks);
}

function fernPrototype(count,droop,age,random){
  const pos=[],uv=[],colors=[],idx=[];
  const lean=random()*Math.PI*2,bias=.12+.21*random();
  for(let i=0;i<count;i++){
    const angle=2.4*i+.93*random(),dx=Math.cos(angle),dz=Math.sin(angle);
    const sideLight=Math.cos(angle-lean);
    const reach=(.33+.55*i/(count-1))*(.72+.49*random())*(1+bias*sideLight);
    const tile=Math.floor(random()*4),twist=random()-.5;
    const h=(.36+.32*random())*(1-.23*sideLight),curl=(random()-.5)*.47;
    const sag=.46+droop*reach+.35*random(),tint=age*(.35+.65*random());
    const tip=random()<.19?.54+.32*random():1;
    for(let j=0;j<=5;j++){
      const t=tip*j/5,base=pos.length/3,r=reach*t*(.55+.45*t);
      for(const side of [-1,0,1]){
        const w=side*reach*.32*(1+side*.38*twist),offset=w+curl*t*t;
        const y=h*(1.89*t-sag*t*t)+Math.abs(w)*.24+twist*w*t;
        pos.push(dx*r-dz*offset,y,dz*r+dx*offset);
        uv.push((tile%2)*.5+.25+side*.242,(tile>>1)*.5+.015+.47*t);
        const ao=.27+.93*t,fade=tint*(.4+.6*t);
        colors.push((1.09+.47*fade)*ao,(1.17-.29*fade)*ao,(1.04-.38*fade)*ao);
      }
      if(j)for(const n of [base,base+1])idx.push(n-3,n-2,n,n,n-2,n+1);
    }
  }
  const g=new T.BufferGeometry();
  for(const [name,data,size] of [['position',pos,3],['uv',uv,2],['color',colors,3]])
    g.setAttribute(name,new T.Float32BufferAttribute(data,size));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function ferns(scene,mat,casters,contacts,swells,rocks){
  const random=seeded(84621),choose=seeded(61238),pieces=[],obj=new T.Object3D();
  const variants=[[6,.57,.21],[8,.76,.46],[9,.95,.25],[11,1.11,.81],[7,1.18,.93]];
  for(let i=0;i<9;i++)random(); // Preserve the old prototype's placement stream.
  function patch(cx,cz,n,spread,scale){
    for(let i=0;i<n&&pieces.length<330;i++){
      const a=random()*6.283,r=spread*Math.sqrt(random());
      const x=cx+r*Math.cos(a),z=cz+r*Math.sin(a),size=scale*(.54+.66*random());
      if(Math.abs(x)<1.94+.44*size&&Math.abs(z)<1.98+.44*size)continue;
      if(z>1.3&&(Math.abs(x-trail(z))<1.05+.79*size||z>shore(x)-2))continue;
      if(z>1.7&&z<9&&Math.abs(x+z-1.8)<.94+.53*size)continue;
      if(contacts.some(([a,b,r])=>(x-a)**2+(z-b)**2<r*r))continue;
      obj.position.set(x,terrainHeight(x,z)+.058,z);
      obj.rotation.set((choose()-.5)*.29,random()*6.28,(choose()-.5)*.26,'YXZ');
      obj.scale.set(size,size*(.72+.46*random()),size*(.77+.4*choose()));
      obj.updateMatrix();
      const profile=variants[Math.floor(choose()*variants.length)];
      const g=fernPrototype(...profile,choose).applyMatrix4(obj.matrix);
      const root=new T.BufferAttribute(new Float32Array(4*g.attributes.position.count),4);
      for(let k=0;k<root.count;k++)root.setXYZW(k,x,obj.position.y,z,obj.scale.y);
      g.setAttribute('fernRoot',root);
      pieces.push(g);
    }
  }
  for(const [x,z] of [[-6,4.7],[-6.2,5.4],[-2.25,7.66],[-1.81,7.11],...rimTrees])patch(x,z,6,.78,.91);
  for(const [x,z] of [...contacts,...swells.slice(0,5),...rocks,[-2,1.65],[2,1.7],[2,-2],[-2,-2]])patch(x,z,4,.84,.62);
  patch(-1.87,6.49,7,.51,.49);
  patch(-2.47,6.85,4,.37,.36);
  for(let i=0;i<100&&pieces.length<330;i++){
    const a=random()*6.283,r=8.5+15.5*random();
    patch(Math.cos(a)*r,Math.sin(a)*r,6,1.6,1.23);
  }
  // Keep the instancing define and one shared draw for both foliage and shadows.
  const plants=new T.InstancedMesh(mergeGeometries(pieces),mat,1);
  plants.name='Woodland ferns';
  scene.add(plants);
  casters.push({src:plants});
}

function forest(scene,rand,ground,atlas,fern,uniforms,obstacles,casters){
  atlas.colorSpace=T.SRGBColorSpace;
  atlas.anisotropy=4;
  const leaves=new T.MeshBasicMaterial({map:atlas,vertexColors:true,side:T.DoubleSide,alphaTest:.345});
  const trunkMat=new T.MeshLambertMaterial({color:0x8d7965,map:ground,emissive:0x060709});
  const bark=trunkMat.clone();
  bark.vertexColors=true;
  const windVertex=`
uniform vec2 uWind;
uniform float time;
vec3 sway(vec3 root,vec3 p,float height){
  float phase=dot(root.xz,vec2(.83,.55))-time*2.4;
  float h=max(0.,p.y-root.y);
  float flex=h*mix(.145,.013,smoothstep(1.,4.,height));
  float reach=length(p.xz-root.xz);
  float wave=.55+.64*sin(phase)+.26*sin(1.71*phase+h*.47);
  float flutter=sin(dot(p.xz,vec2(2.1,1.3))-time*4.3)*min(h,reach)*.032;
  return uWind.x*vec3(.83*(flex*wave+flutter),flutter*.36,.55*(flex*wave+flutter));
}
`;
  // Rim limbs are in world coordinates. The utility wire shares their material.
  const rimWind=`
vec3 p=(modelMatrix*vec4(transformed,1.)).xyz;
vec3 root=p.z<6.6?vec3(-6.48,0.,4.06):vec3(-1.74,0.,9.24);
if(p.x<2.)transformed+=inverse(mat3(modelMatrix))*sway(root,p,14.);
`;
  trunkMat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,uniforms);
    s.vertexShader=windVertex+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n'+rimWind);
  };
  for(const mat of [leaves,bark]){
    mat.onBeforeCompile=function(s){
      Object.assign(s.uniforms,uniforms);
      s.uniforms.isFern={value:this===fernMat};
      if(mat===bark)receiveSun(s,'treeP','true',false);
      else s.fragmentShader=sunShadowGLSL+'uniform bool isFern;\n'+s.fragmentShader.replace('#include <map_fragment>',`
        #include <map_fragment>
        // Only the spruce scan carries a pale matte on partial coverage.
        // Its fringe otherwise traces the silhouette against a shaded trunk.
        if(!isFern){
          float rim=1.-smoothstep(.44,.98,diffuseColor.a);
          float nearTree=1.-smoothstep(5.,16.,length(treeP-cameraPosition));
          diffuseColor.rgb*=1.-.43*nearTree*rim;
        }`);
      const varyings='varying vec3 treeP,vTreeN; varying float canopyAO;\n';
      s.vertexShader='attribute vec4 fernRoot; uniform bool isFern;\n'+windVertex+varyings+s.vertexShader.replace('#include <project_vertex>',`
#ifdef USE_INSTANCING
  vec3 root=instanceMatrix[3].xyz;
  vec3 p=(instanceMatrix*vec4(transformed,1.)).xyz;
  if(isFern)transformed+=sway(fernRoot.xyz,p,fernRoot.w);
  else transformed+=inverse(mat3(instanceMatrix))*sway(root,p,length(instanceMatrix[1].xyz));
#else
  ${rimWind}
#endif
#include <project_vertex>
vec3 treeNormal=normal;
vec4 branch=vec4(transformed,1.);
canopyAO=.86+.14*smoothstep(1.,5.,position.y);
#ifdef USE_INSTANCING
  mat3 basis=mat3(instanceMatrix);
  treeNormal=basis*(treeNormal/vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2])));
  branch=instanceMatrix*branch;
  float lift=isFern?(position.y-fernRoot.y)/fernRoot.w:position.y;
  canopyAO=.61+.39*smoothstep(.04,.78,lift);
#endif
treeP=(modelMatrix*branch).xyz;
vTreeN=inverseTransformDirection(normalMatrix*treeNormal,viewMatrix);`);
      s.fragmentShader=varyings+'uniform float time,rain,uClear,uDaylight,dusk,nightClear; uniform vec3 sunDir,sunColor;\n'+rainMist+s.fragmentShader.replace('#include <fog_fragment>',`
#ifdef USE_FOG
  float forestLight=smoothstep(6.,19.,treeP.z);
  float forestDay=(1.-rain)*smoothstep(.45,.85,uDaylight);
  ${mat===leaves?`
  vec3 N=normalize(vTreeN);
  float front=max(0.,dot(N,sunDir));
  float through=pow(max(0.,dot(normalize(treeP-cameraPosition),sunDir)),4.);
  vec3 hemi=mix(vec3(.55,.66,.72),vec3(.98,1.06,1.14),.5+.5*N.y);
  float key=uClear*(.88*uDaylight+.80*dusk+.66*nightClear);
  float sun=sunVisibility(treeP,N);
  vec3 needles=hemi*(1.-.27*uClear)*mix(1.,mix(.60,.32,uClear),forestDay)
              +sunColor*key*sun*(front+.29*through)*(1.+.44*forestDay);
  needles*=mix(vec3(1.),vec3(.96,.885,.805),forestDay);
  gl_FragColor.rgb*=needles*canopyAO*mix(1.,.67+.18*forestDay,forestLight);
  `:`
  gl_FragColor.rgb*=mix(1.,1.24,forestLight);
  gl_FragColor.rgb*=mix(vec3(1.),vec3(.94,.83,.77),forestDay);
  gl_FragColor.rgb+=forestDay*forestLight*diffuseColor.rgb*vec3(.22,.17,.12);
  `}
  vec3 lit=gl_FragColor.rgb;
  #include <fog_fragment>
  if(rain>.5)gl_FragColor.rgb=stormAir(lit,treeP,vFogDepth,fogColor*vec3(.73,.77,.79));
#endif`);
    };
  }
  const fernMat=new T.MeshBasicMaterial({map:fern,vertexColors:true,side:T.DoubleSide,alphaTest:.345});
  fernMat.onBeforeCompile=leaves.onBeforeCompile;
  fernMat.customProgramCacheKey=leaves.customProgramCacheKey=()=>'forest-leaves';
  const stem=new T.CylinderGeometry(.002,.016,1,8).translate(0,.5,0);
  const trees=[],obj=new T.Object3D(),random=seeded(341);
  const stands=[[],[],[],[]],placed=[];
  function plant(x,z,h,k,w){
    // Keep the young stand immediately east of the trail below the mature
    // canopy so its tips shade the yard without crossing the entry.
    if(x>3&&x<6&&z>10&&z<14){h*=.69;w*=.84}
    obj.position.set(x,woodlandHeight(x,z)+.04,z);
    obj.rotation.set(0,random()*6.28,0);
    obj.scale.set(w,h,w);
    obj.updateMatrix();
    const bounds=new T.Box3().setFromCenterAndSize(new T.Vector3(x,h/2,z),new T.Vector3(w*1.25,h+2,w*1.25));
    const tree={matrix:obj.matrix.clone(),bounds,x,z,h,w};
    stands[k].push(tree);
    return tree;
  }
  // A sparse inner fringe, staggered mature clumps, then taller distant spires.
  for(const [radius,groups,minH,maxH] of [[12,7,10,12],[21,12,10,16],[32,17,13,24],[43,21,14,24]]){
    for(let i=0;i<groups;i++){
      const angle=(i+.65*random())*Math.PI*2/groups+radius;
      const count=2+Math.floor(3*random());
      for(let j=0;j<count;j++){
        const a=angle+(random()-.5)*9/radius,r=radius+7*(random()-.5);
        const x=Math.sin(a)*r,z=Math.cos(a)*r;
        if(placed.some(t=>(x-t.x)**2+(z-t.z)**2<9))continue;
        const h=minH+(maxH-minH)*random(),k=Math.floor(random()*4);
        const w=h*(.51+.19*random())*(radius===12?.91:1);
        placed.push(plant(x,z,h,k,w));
      }
    }
  }
  // Fill larger gaps with younger companion trees, leaving the rim open.
  for(const t of placed){
    if(t.h<14||random()>.43)continue;
    const x=t.x+3.3,z=t.z-2.7;
    if(placed.some(v=>(x-v.x)**2+(z-v.z)**2<6))continue;
    const h=10+random()*2;
    plant(x,z,h,0,h*.61);
  }
  // Irregular lower skirts between mature stands on the north and east banks.
  for(const [x,z,h,k] of [[18,-6,12,3],[21,-5,15,0],[3,-13,10,1],[1,-17,13,2],[19,9,15,3]]){
    if(!placed.some(t=>(x-t.x)**2+(z-t.z)**2<5))plant(x,z,h,k,.61*h);
  }
  const clear=(x,z)=>z>8&&((z<shore(x)-1&&Math.abs(x-trail(z))<2.45)||z>shore(x)-2&&z<farBank(x)+1);
  for(let k=0;k<4;k++)stands[k]=stands[k].filter(({x,z})=>!clear(x,z));
  const grove=seeded(4132);
  function sapling(x,z,h){
    if(clear(x,z)||stands.some(row=>row.some(t=>(t.x-x)**2+(t.z-z)**2<3)))return;
    const t=plant(x,z,h,Math.floor(grove()*4),Math.min(8,h*(.51+.26*grove())));
    t.extra=true;
  }
  for(let i=0;i<160;i++){
    const z=10+grove()*19;
    sapling(trail(z)+(i%2?1:-1)*(2.55+grove()**1.6*14),z,4+grove()*13);
  }
  for(let i=0;i<52;i++){
    const cx=grove()*94-47,cz=(i%3?shore(cx)-3-grove()*7:farBank(cx)+4+grove()*5);
    for(let j=0;j<7;j++)sapling(cx+grove()*10-5,cz+grove()*8-4,6+grove()*14);
  }
  for(let i=0;i<120;i++){
    const x=grove()*76-38;
    sapling(x,farBank(x)+1.2+grove()*4,2+grove()*6);
  }
  // Low, wide young trees break up the exposed foot of the opposite stand.
  for(let i=0;i<68;i++){
    const x=(Math.floor(i/4)-8)*4.8+(grove()-.5)*4.4;
    const h=1.9+grove()**1.4*4.8;
    plant(x,farBank(x)+.46+grove()*2.6,h,0,h*(.71+.38*grove())).extra=true;
  }
  for(const [k,idx] of [1,2,6,7].entries()){
    // Visible needle tips extend to pixel 12 in the 1024 px GI atlas.
    const {trunk,crown}=geometry(T,{...ARCHETYPES[idx],inset:.009,drape:true,trunkR:ARCHETYPES[idx].trunkR*.67,baseH:[.052,.13,.16,.086][k]},idx);
    // Convert the generator's AO, warmth and tip masks into cool needle tones.
    const c=crown.attributes.color,b=trunk.attributes.color;
    for(let i=0;i<c.count;i++){
      const warm=c.getY(i),tip=c.getZ(i);
      const v=c.getX(i)*(.29+1.09*tip*crown.attributes.spruceExposure.getX(i));
      c.setXYZ(i,v*(.185+.13*warm),v*(.406+.055*tip),v*(.315-.105*warm));
    }
    for(let i=0;i<b.count;i++){
      const v=b.getZ(i);
      b.setXYZ(i,v*.9,v*(.84+.29*b.getX(i)),v*.76);
    }
    const list=stands[k].filter(t=>woodlandHeight(t.x,t.z)>=waterY&&Math.hypot(t.x+1.74,t.z-9.24)>4.5&&Math.hypot(t.x+6.48,t.z-4.06)>4.5).sort((a,b)=>a.x*a.x+a.z*a.z-b.x*b.x-b.z*b.z);
    const crowns=new T.InstancedMesh(crown,leaves,list.length);
    for(const {x,z,h} of list)if(z>9&&z<27)obstacles.push([x,z,.16+h*.009]);
    const trunks=new T.InstancedMesh(trunk,bark,list.length);
    crowns.renderOrder=5;
    trees.push({crowns,trunks,list});
    crowns.frustumCulled=trunks.frustumCulled=false;
    scene.add(crowns,trunks);
  }
  backdrop(scene,trees,leaves,bark,obstacles);
  const boughRand=seeded(9021);
  // Overhanging lateral limbs rooted on the two rim trees.
  const rimStart=scene.children.length;
  const branches=[],tex=[],shades=[],faces=[];
  for(const [x,z,sign] of rimTrees){
    const trunk=new T.Mesh(stem,trunkMat);
    trunk.position.set(x,0,z);
    trunk.scale.set(14,14,14);
    scene.add(trunk);
    const crown=new T.Mesh(boughs(rand,17),leaves);
    crown.position.set(x,3.1,z);
    crown.scale.set(8,12,8);
    scene.add(crown);
    // The original 28 side shoots consumed two samples each between crowns.
    for(let i=0;i<56;i++)rand();
    for(let limb=0;limb<(sign>0?3:2);limb++){
      const a=.835+(limb===1?-.39:limb===2?.46:.04)*sign;
      const len=(sign>0?2.23:2.60)*(limb===0?1:.69+.12*boughRand());
      const drop=.55+.40*boughRand(),base=3.56+limb*.40+(sign<0?-.36:.10);
      const dx=sign*Math.cos(a),dz=sign*Math.sin(a);
      const points=[];
      for(let k=0;k<=6;k++){
        const t=k/6,bow=.19*Math.sin(t*4.4)+.055*Math.sin(t*9.);
        points.push(new T.Vector3(x+dx*t*len-dz*bow,base-drop*(1.28*t-.28*t*t)
          +.18*Math.sin(t*5.9)+.16*t**6+(sign>0?.19*t:0),z+dz*t*len+dx*bow));
      }
      const curve=new T.CatmullRomCurve3(points);
      const stemGeo=new T.TubeGeometry(curve,18,.032,6,false);
      const lp=stemGeo.attributes.position,point=new T.Vector3();
      for(let i=0;i<lp.count;i++){
        const t=stemGeo.attributes.uv.getX(i);
        point.fromBufferAttribute(lp,i).lerp(curve.getPointAt(t),.91*t);
        lp.setXYZ(i,point.x,point.y,point.z);
      }
      stemGeo.computeVertexNormals();
      scene.add(new T.Mesh(stemGeo,trunkMat));
      for(let j=0;j<40;j++){
        const along=(j+boughRand())/40,root=curve.getPointAt(along);
        const yaw=a+(j%2?1:-1)*(.52+1.06*boughRand())*(sign>0?1.-.65*along:1.);
        const span=(.66+.75*boughRand())*(1.-.59*along)*(sign>0?1.14-.36*along:1.);
        for(let layer=0;layer<2;layer++){
          const theta=sign>0&&layer===1?a+.69*Math.sin(j*1.6):yaw+.58*layer,first=branches.length/3;
          const tile=Math.floor(boughRand()*3),length=span*(1-(sign>0?.17:.35)*layer);
          const lean=(sign>0&&layer===1?.72:.31)+.61*boughRand(),roll=(boughRand()-.5)*1.24;
          for(let k=0;k<=5;k++){
            const t=k/5,r=length*sign*(lean*t+.11*Math.sin(3.14*t));
            for(const side of [-1,1]){
              const w=side*length*(sign>0&&layer===1?.31:.21);
              const y=root.y-length*(.19*t+.91*t*t-.28*t**6)*(sign>0&&layer===1?.26:1.)+w*roll;
              branches.push(root.x+r*Math.cos(theta)-w*Math.sin(theta),y,root.z+r*Math.sin(theta)+w*Math.cos(theta));
              tex.push((tile%2)*.5+.25+side*.241,(1-(tile>>1))*.5+.009+t*.482);
              const v=(.29+.48*t)*(layer?.75:1.);
              shades.push(.18*v,.34*v,.22*v);
            }
            const b=first+2*k;
            if(k)faces.push(b-2,b-1,b,b,b-1,b+1);
          }
        }
      }
    }
  }
  const sprays=new T.BufferGeometry();
  for(const [key,array,size] of [['position',branches,3],['color',shades,3],['uv',tex,2]])
    sprays.setAttribute(key,new T.Float32BufferAttribute(array,size));
  sprays.setIndex(faces);
  sprays.computeVertexNormals();
  scene.add(new T.Mesh(sprays,leaves));
  for(const src of scene.children.slice(rimStart))casters.push({src,canopy:src.material===leaves});
  const anchor=trees.flatMap(batch=>batch.list).filter(t=>!t.extra&&t.h>7&&t.x>10)
    .sort((a,b)=>Math.abs(a.z-5.5)-Math.abs(b.z-5.5))[0];
  const cord=trunkMat.clone();
  cord.onBeforeCompile=trunkMat.onBeforeCompile;
  cord.color.setHex(0x373331);
  const pin=new T.CylinderGeometry(.026,.020,.095,12).rotateZ(-Math.atan(.8)).translate(2.515,2.147,2.2);
  scene.add(new T.Mesh(pin,cord));
  const wire=[];
  for(let i=0;i<=32;i++){
    const t=i/32;
    wire.push(new T.Vector3(2.495+(anchor.x-2.495)*t,2.122+7.54*t-5.2*t*(1-t),2.2+(anchor.z-2.2)*t));
  }
  scene.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(wire),32,.009,6),cord));
  return {trees,leaves,fernMat,stands:trees.flatMap(batch=>batch.list),light(level,dryDay){
    leaves.color.setScalar(level*.88);
    fernMat.color.setScalar(level*1.32);
    if(dryDay>0)fernMat.color.setRGB(level*(1.32-.28*dryDay),level*(1.32-.40*dryDay),level*(1.32-.14*dryDay));
  },cull(inView,limit){
    for(const {crowns,trunks,list,distant} of trees){
      if(distant&&limit<34){crowns.count=trunks.count=0;continue}
      let n=0;
      for(const tree of list)if(tree.bounds.min.z<=limit&&inView(tree.bounds)){
        crowns.setMatrixAt(n,tree.matrix);
        trunks.setMatrixAt(n++,tree.matrix);
      }
      crowns.count=trunks.count=n;
      crowns.instanceMatrix.needsUpdate=trunks.instanceMatrix.needsUpdate=true;
    }
  }};
}

function debris(scene,rand,ground,env,uniforms,casters){
  const contacts=[],swells=[],logObstacles=[];
  const probe=new T.Vector3(),occupied=[];
  // Preserve the seed stream. Include the flared base and both ends in the capsule.
  function placeLog(x,z,yaw){
    for(let j=0;j<512;j++){
      const offset=.24*Math.sqrt(j),angle=j*2.399963;
      const cx=x+offset*Math.cos(angle),cz=z+offset*Math.sin(angle);
      const log=axis(cx,cz,1.25*Math.cos(yaw),-1.25*Math.sin(yaw),.26);
      if(occupied.some(o=>gap(log,o)<.45))continue;
      let clear=true;
      for(let k=0;k<=32;k++){
        const {x:px,y:pz}=log.a.clone().lerp(log.b,k/32);
        if(Math.max(Math.abs(px),Math.abs(pz))<2.46||
           (pz>1.3&&Math.abs(px-trail(pz))<1.86)||
           (pz>1.8&&pz<9.5&&Math.abs(px+pz-1.8)<2.44)){clear=false;break}
      }
      if(clear){occupied.push(log);return [cx,cz]}
    }
    throw Error('No clear yard log placement');
  }
  const bark=new T.TextureLoader().load('./textures/props/stump_bark.webp');
  bark.colorSpace=T.SRGBColorSpace;
  bark.wrapS=bark.wrapT=T.RepeatWrapping;
  bark.anisotropy=8;
  const ringScan=new T.TextureLoader().load('./textures/props/stump_top_rings.webp');
  ringScan.colorSpace=T.SRGBColorSpace;
  ringScan.anisotropy=8;
  const stones=[],obj=new T.Object3D();
  const mat=new T.MeshStandardMaterial({color:0xbba48c,roughness:.88,envMap:env,envMapIntensity:.065});
  mat.customProgramCacheKey=()=>'yard-debris';
  mat.onBeforeCompile=s=>{
    receiveSun(s,'worldP');
    s.uniforms.barkScan={value:bark};
    s.uniforms.ringScan={value:ringScan};
    s.uniforms.debris={value:ground};
    s.uniforms.rain=uniforms.rain;
    s.vertexShader='attribute float capFace,woodBatch; varying float cutFace; varying vec3 localP,worldP; varying float woodType; uniform float uSunEnabled;\n'+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
localP=woodBatch<1.5?vec3(uv.x,position.y,uv.y):position;
cutFace=capFace;
woodType=woodBatch;
// Bend in the horizontal plane and taper toward the broken tip.
if(woodType>1.5){
  // The first nine wood placements are now solid timber. Litter keeps its IDs.
  float seed=(float(gl_InstanceID)+(woodBatch==2.?9.:0.))*7.31;
  float t=position.y+.5;
  transformed.xz*=1.-.39*t;
  transformed.z+=sin(seed)*3.7*(t*t-t)+.55*sin(5.*t+seed);
}
// Preserve the original lantern lookup on bent twigs outside clear daylight.
worldP=(modelMatrix*instanceMatrix*vec4(uSunEnabled>.5?transformed:position,1.)).xyz;
`);
    Object.assign(s.uniforms,uniforms);
    s.fragmentShader=porchGLSL+cutGLSL+'varying float cutFace; varying vec3 localP,worldP; varying float woodType; uniform sampler2D debris,barkScan,ringScan; uniform float rain,uDaylight;\n'+s.fragmentShader.replace('#include <lights_fragment_end>','#include <lights_fragment_end>\n'+porchDirect('worldP')).replace('#include <map_fragment>',`
float day=(1.-rain)*smoothstep(.45,.85,uDaylight);
float barkH=0.,barkDU=0.,barkDV=0.;
if(woodType<1.5){
  vec3 n=inverseTransformDirection(normalize(vNormal),viewMatrix);
  vec2 patchUV=worldP.xz+worldP.y*vec2(.58,.91);
  float fleck=texture2D(debris,patchUV*2.73).g;
  float tuft=texture2D(debris,patchUV*.69+fleck*.37).r;
  vec3 bark=texture2D(barkScan,localP.xz).rgb;
  barkH=dot(bark,vec3(.3,.59,.11));
  barkDU=dot(texture2D(barkScan,localP.xz+vec2(.0045,0.)).rgb,vec3(.3,.59,.11))-barkH;
  barkDV=dot(texture2D(barkScan,localP.xz+vec2(0.,.0045)).rgb,vec3(.3,.59,.11))-barkH;
  float shelter=.26*smoothstep(.25,.92,n.y)+.10*sin(4.7*patchUV.x+3.1*patchUV.y+fleck*7.);
  float mossPatch=smoothstep(.58,.86,tuft*1.55+fleck*1.10+shelter);
  vec3 growth=vec3(.078,.102,.038)*clamp(.35+fleck*2.2+tuft*.7,.25,.95);
  vec3 trunkCol=mix(bark*(.62+1.05*tuft)*vec3(.88,.84,.78),growth,mossPatch*.62);
  if(woodType>.5){
    // Keep damp deadfall bark dark and textured without washing into pale green.
    trunkCol*=vec3(.74,.72,.69)*(.74+.26*smoothstep(-.55,.64,n.y));
    trunkCol/=1.+.55*trunkCol;
  }
  // Real 1024px photographic pine rings fused with macro rings & bold radial drying checks so cut ends stay crisp even at 6 m.
  vec2 rUv=clamp(localP.xz*.47+.5,.02,.98);
  vec3 ringCol=texture2D(ringScan,rUv).rgb;
  float rH=dot(ringCol,vec3(.3,.59,.11));
  float rDU=dot(texture2D(ringScan,clamp(rUv+vec2(.006,0.),.02,.98)).rgb,vec3(.3,.59,.11))-rH;
  float rDV=dot(texture2D(ringScan,clamp(rUv+vec2(0.,.006),.02,.98)).rgb,vec3(.3,.59,.11))-rH;
  barkDU=mix(barkDU,rDU*1.45,cutFace);
  barkDV=mix(barkDV,rDV*1.45,cutFace);
  float rDist=length(localP.xz);
  vec2 cCore=localP.xz-vec2(.07,-.06);
  float cRad=length(cCore*vec2(.95,1.06));
  float macroRing=.5+.5*sin(24.*cRad+1.4*sin(8.*cRad));
  float ch1=1.-smoothstep(.008,.042,abs(dot(cCore,vec2(.84,-.54))-.014*sin(14.*cCore.y)));
  float ch2=1.-smoothstep(.007,.034,abs(dot(cCore,vec2(-.42,-.91))+.012*sin(16.*cCore.x)));
  float dryCheck=clamp(ch1*smoothstep(.04,.24,cRad)*step(-.04,cCore.y)+ch2*.85*smoothstep(.08,.30,cRad)*step(-.06,cCore.x),0.,1.)*(1.-smoothstep(.76,.94,rDist));
  vec3 weathered=mix(ringCol,vec3(rH)*vec3(.96,.90,.82),.20)*vec3(.88,.81,.71)*(.74+.48*macroRing)*(1.-.78*dryCheck)*(.84+.34*fleck);
  vec3 cut=mix(weathered,bark*.30,smoothstep(.82,.96,rDist));
  vec3 aged=mix(trunkCol,cut,cutFace);
  diffuseColor.rgb=aged*(1.-.22*rain);
  totalEmissiveRadiance+=aged*(1.-day)*.045+cut*cutFace*day*.082;
}else{
  vec3 lichen=texture2D(debris,localP.xz*.29+vec2(localP.y*.28)).rgb;
  float moss=smoothstep(.05,.32,lichen.g+.11*localP.y);
  diffuseColor.rgb*=mix(vec3(.31,.28,.27),vec3(.29,.33,.16),moss)*(.39+lichen*5.3);
  diffuseColor.rgb=mix(diffuseColor.rgb,dot(diffuseColor.rgb,vec3(.3,.6,.1))*vec3(.58,.60,.62),rain*.85);
  diffuseColor.rgb*=mix(smoothstep(-.56,.47,localP.y)*.65+.35,1.21,day);
}
`).replace('#include <roughnessmap_fragment>',`
#include <roughnessmap_fragment>
if(woodType<1.5)roughnessFactor=mix(.91,.74,rain);
`).replace('#include <normal_fragment_maps>',`
#include <normal_fragment_maps>
if(woodType<1.5){
  vec3 nB=normalize(normal);
  vec3 refA=abs(nB.y)<.9?vec3(0.,1.,0.):vec3(1.,0.,0.);
  vec3 t1=normalize(cross(refA,nB)),t2=cross(nB,t1);
  float bScale=mix(3.8,3.2,cutFace);
  normal=normalize(nB+clamp(bScale*(barkDU*t1+barkDV*t2),vec3(-.48),vec3(.48)));
}
`);
  };
  const timber=[],twig=new T.CylinderGeometry(.92,1,1,12,5);
  const twigCount=twig.attributes.position.count;
  twig.setAttribute('capFace',new T.BufferAttribute(new Float32Array(twigCount),1));
  twig.setAttribute('woodBatch',new T.BufferAttribute(new Float32Array(twigCount).fill(2),1));
  const twigs=new T.InstancedMesh(twig,mat,85);
  // Preserve the random sequence for the original 94 wood and 193 rock placements.
  for(const isWood of [true,false]){
    const count=isWood?94:193;
    for(let i=0;i<count;i++){
      const a=rand()*6.28,r=3.6+rand()*14;
      let x=r*Math.sin(a),z=r*Math.cos(a);
      if(Math.abs(x)<1.55)x+=Math.sign(x)*1.65;
      // Keep both the flagstones and the diagonal foot trail clear.
      if(Math.abs(x+z-1.8)<2.2&&z>2)x-=2.7;
      const size=.025+.132*rand();
      obj.rotation.set(0,rand()*6.28,0);
      if(isWood){
        if(i<4){
          [x,z]=[[-4.55,1.35],[2.22,4.63],[-7.85,5.2],[4.6,-3]][i];
          occupied.push(axis(x,z,0,0,.32));
          obj.scale.set(.21,.41+.23*rand(),.21);
        }else{
          const log=i<9;
          if(i===4){x=3.3;z=2.61;obj.rotation.y=.71}
          if(log)[x,z]=placeLog(x,z,obj.rotation.y);
          if(i>=9&&i<22){x=-2.1-rand()*2;z=6.4+rand()*1.3}
          obj.rotation.z=Math.PI/2;
          obj.scale.setScalar(log?.17:.009+.0017*Math.sin(i*4.3));
          obj.scale.y=log?[2.31,1.83,2.21,1.96,2.28][i-4]:.14+.45*rand();
          if(!log)twigs.setColorAt(i-9,new T.Color().setScalar(.49+.11*Math.sin(i*2.1)));
        }
      }else{
        obj.rotation.x=rand()*.3;
        obj.scale.set(size*1.45,size*.88,size);
        if(i%6===0)obj.scale.multiply(new T.Vector3(2.6,1.3,2.4));
        if(i<11){
          x=-3.88-rand()*2.45;
          z=4.14+rand()*1.18;
          // Preserve the seeded layout, but sculpt these into the mud mesh.
          swells.push([x,z,.28+rand()*.41,.075+rand()*.115,.36+rand()*.32,obj.rotation.y]);
          continue;
        }

      }
      const lift=i<4?obj.scale.y*.44:obj.scale.x*.65;
      obj.position.set(x,.088+terrainHeight(x,z)+(isWood?lift:0),z);
      if(isWood&&i>=9)seatTwig(obj);
      obj.updateMatrix();
      if(isWood&&i<9)timber.push(deadwood(obj.matrix,i<4?-1:(i-4)%3));
      else if(isWood)twigs.setMatrixAt(i-9,obj.matrix);
      else stones.push({matrix:obj.matrix.clone(),large:i%6===0,x,z});
      if(isWood&&i<9){
        contacts.push([x,z,i>=4?.42:obj.scale.x]);
        if(i>=4)for(let k=-4;k<=4;k++){
          // Keep the original 2.35 m collision envelope around every shorter log.
          probe.set(0,k*.125*2.35/obj.scale.y,0).applyMatrix4(obj.matrix);
          logObstacles.push([probe.x,probe.z,.30]);
        }
      }
    }
  }
  const trunks=timberBatch(timber,mat,'Yard deadwood');
  casters.push({src:trunks});
  scene.add(trunks,twigs);
  litter(scene,mat,stones,contacts);
  return {contacts,swells,logObstacles,stones,timberMaterial:mat};
}
function cloudDome(scene,rand,uniforms){
  const data=new Uint8Array(256*256);
  for(let i=0;i<data.length;i++)data[i]=255*rand();
  const noise=new T.DataTexture(data,256,256,T.RedFormat);
  noise.wrapS=noise.wrapT=T.RepeatWrapping;
  noise.minFilter=noise.magFilter=T.LinearFilter;
  noise.needsUpdate=true;
  uniforms.cloudNoise={value:noise};
  const skyRadius={value:67};
  const sky=new T.Mesh(new T.SphereGeometry(67,32,16),new T.ShaderMaterial({
    uniforms:{...uniforms,skyRadius},
    side:T.BackSide,depthWrite:false,
    vertexShader:`varying vec3 direction;
    uniform float skyRadius;
    void main(){
      direction=position;
      gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position*(skyRadius/67.),1.);
      // The sky renders last. Keep it behind ridges beyond the dome radius.
      gl_Position.z=gl_Position.w;
    }`,
    fragmentShader:`varying vec3 direction;
    uniform sampler2D cloudNoise;
    uniform float time,rain,uClear,uDaylight,dusk,nightClear,aurora;
    uniform vec3 horizon,solarDir,moonDir,sunColor;
    // Look through folded sheets of light. The foot of each sheet is
    // brightest. Fine strands follow the same inclined magnetic axis,
    // converging towards the zenith rather than following screen vertical.
    vec3 curtain(float az,float altitude,float offset,float seed,float t){
      float x=az+seed;
      float swell=sin(3.7*x+.19*t)+.33*sin(7.4*x-.21*t+1.7);
      float fold=x+.13*swell+.055*sin(10.*x+.14*t);
      float line=offset+.083*swell+.05*sin(12.6*fold+.13*t)
        +.013*sin(34.*fold-.27*t)+.003*sin(73.*fold+.23*t);
      float a=altitude-line;
      float slip=fold+.035*sin(8.*fold+.29*t)-.019*t;
      vec3 grain=vec3(
        texture2D(cloudNoise,vec2(.043*fold,.00054*t+seed)).r,
        texture2D(cloudNoise,vec2(.33*slip,.0031*t)).r,
        texture2D(cloudNoise,vec2(.94*slip,.006*t+.6)).r);
      float energy=(.23+.90*grain.x)*(.67+.42*grain.y+.24*grain.z);
      float foot=exp(-abs(a)*43.)*.63+exp(-abs(a)*11.)*.21;
      float veil=smoothstep(-.024,.033,a)*exp(-max(a,0.)*(8.2-4.1*grain.y));
      float height=smoothstep(.012,.28,a);
      vec3 tint=mix(vec3(.085,1.,.55),vec3(.14,.62,.94),height);
      tint=mix(tint,vec3(.67,.26,.75),smoothstep(.19,.41,a));
      return energy*(foot*vec3(.17,.97,.51)+veil*tint);
    }
    vec3 northernLights(vec3 d){
      vec3 p=normalize(d+vec3(.12,0.,-.1)*d.y);
      float az=atan(p.x,p.z);
      float gate=(1.-smoothstep(.87,1.69,abs(az)))*smoothstep(.07,.17,p.y)
        *(1.-smoothstep(.65,.94,p.y));
      if(gate<=0.)return vec3(0.);
      float t=time*.68;
      return gate*(.166*curtain(az,p.y,.37,0.,t)
        +.038*curtain(az,p.y,.55,7.1,-.71*t)
        +.037*curtain(az,p.y,.225,1.9,.81*t));
    }
    vec3 starHash(vec2 cell){
      vec3 p=fract(cell.xyx*vec3(.1031,.1030,.0973));
      p+=dot(p,p.yzx+33.33);
      return fract((p.xxy+p.yzz)*p.zyx);
    }
    void main(){
      vec3 d=normalize(direction);
      vec2 p=d.xz/(.25+max(d.y,0.))*.019+time*vec2(.00018,.00006);
      float n=0.,amp=.54;
      for(int i=0;i<5;i++){
        n+=amp*texture2D(cloudNoise,p).r;
        p=mat2(1.62,1.25,-1.25,1.62)*p;
        amp*=.5;
      }
      float mass=smoothstep(.23,.75,n);
      vec3 cloud=mix(vec3(.63,.69,.76),vec3(1.37,1.39,1.4),mass);
      vec3 sky=cloud*(1.+rain*(.73-1.74*d.y));
      vec3 col=horizon*mix(vec3(1.),sky,smoothstep(.015,.27,d.y));
      if(uClear>.5){
        float h=max(d.y,0.),mu=clamp(dot(d,solarDir),0.,1.);
        float cloudCover=smoothstep(.48,.81,n);
        vec3 zenith=mix(vec3(.061,.238,.60),vec3(.017,.043,.116),dusk);
        float clearDay=smoothstep(.45,.85,uDaylight);
        zenith=mix(zenith,vec3(.205,.365,.535),clearDay);
        zenith=mix(zenith,vec3(.0022,.005,.021),nightClear);
        col=mix(horizon,zenith,1.-exp(-4.1*h));
        float band=exp(-15.*abs(h-.065))*pow(mu,3.);
        col+=dusk*band*vec3(1.24,.32,.084);
        float glow=.31*pow(mu,12.)+.72*pow(mu,90.)+2.5*pow(mu,1200.);
        col+=sunColor*(1.-nightClear)*glow;
        if(nightClear>0.){
          // Stereographic coordinates avoid a seam at the azimuth wrap.
          vec2 grid=168.*d.xz/(1.+h);
          vec3 star=starHash(floor(grid));
          float radius=length(fract(grid)-(.18+.64*star.xy));
          float width=clamp(length(fwidth(grid))*.38,.025,.22);
          float sparkle=(1.-smoothstep(.0,width,radius))*smoothstep(.958,1.,star.z);
          float disc=1.-smoothstep(.010,.012,length(d-moonDir));
          float moonCos=clamp(dot(d,moonDir),0.,1.);
          col+=nightClear*vec3(.65,.79,1.)*(.22*sparkle*smoothstep(.07,.31,h)
            +1.7*disc+.027*pow(moonCos,48.)+.16*pow(moonCos,880.))*(1.-cloudCover);
          if(aurora>0.)col+=aurora*northernLights(d)*(1.-.77*cloudCover);
        }
        vec3 wisps=mix(horizon*.91,sunColor*(.64+.4*mu),.64*(1.-nightClear));
        wisps=mix(wisps,vec3(.91,.962,1.04)*(1.+.21*mu),clearDay);
        col=mix(col,wisps,cloudCover*(.35+.39*nightClear)*smoothstep(.03,.28,h));
        col=mix(horizon,col,smoothstep(-.016,.034,d.y));
        if(clearDay>0.){
          float cirrus=texture2D(cloudNoise,p*vec2(.17,.055)+d.xz*.071).r;
          vec3 blue=mix(vec3(.39,.55,.704),vec3(.162,.315,.505),smoothstep(.0,.65,h));
          float veil=smoothstep(.39,.79,.53*cirrus+.47*n);
          vec3 pale=mix(blue,vec3(.97,.99,1.04),veil*.29)+sunColor*glow;
          col=mix(col,pale,clearDay*smoothstep(-.008,.09,h)*.8);
        }
      }
      gl_FragColor=vec4(col,1.);
    }`
  }));
  sky.frustumCulled=false;
  sky.renderOrder=100;
  scene.add(sky);
  return far=>{skyRadius.value=67+Math.max(0,far-95)*1.497};
}

function mirror(scene,uniforms,floor,rain,cull,water){
  const isLake=!!water;
  const target=new T.WebGLRenderTarget(isLake?1280:768,isLake?720:768,{type:T.HalfFloatType});
  uniforms.mirrorMap.value=target.texture;
  const eye=new T.PerspectiveCamera(),direction=new T.Vector3(),up=new T.Vector3();
  const clip=new T.Plane(),plane=new T.Vector4(),q=new T.Vector4();
  return function reflect(renderer,camera){
    camera.updateMatrixWorld();
    const p=camera.position,y=isLake?waterY:.098;
    const active=isLake?water.visible&&p.y>y:uniforms.rain.value>0&&p.z<mirrorBoundary&&p.y>y&&Math.max(Math.abs(p.x),Math.abs(p.z))>2.05;
    uniforms.mirrorOn.value=+active;
    if(!active)return;
    eye.copy(camera);
    eye.position.y=2*y-p.y;
    camera.getWorldDirection(direction);
    direction.y*=-1;
    up.set(0,1,0).applyQuaternion(camera.quaternion);
    up.y*=-1;
    eye.up.copy(up);
    eye.lookAt(direction.add(eye.position));
    eye.updateMatrixWorld();
    // Oblique near plane discards the submerged half-space.
    clip.normal.set(0,1,0);
    clip.constant=-y;
    clip.applyMatrix4(eye.matrixWorldInverse);
    plane.set(clip.normal.x,clip.normal.y,clip.normal.z,clip.constant);
    const m=eye.projectionMatrix.elements;
    q.set((Math.sign(plane.x)+m[8])/m[0],(Math.sign(plane.y)+m[9])/m[5],-1,(1+m[10])/m[14]);
    plane.multiplyScalar(2/plane.dot(q));
    m[2]=plane.x;m[6]=plane.y;m[10]=plane.z+1;m[14]=plane.w;
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
    uniforms.reflection.value.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse);
    const prev=renderer.getRenderTarget();
    // The reflected horizon bounds the visible half-plane. Leave a ripple margin.
    const edge=new T.Vector3(direction.x-eye.position.x,0,direction.z-eye.position.z);
    edge.normalize().multiplyScalar(1000).add(eye.position).project(eye);
    const end=Math.max(1,Math.min(768,Math.ceil(384*(1+edge.y))+24));
    target.scissorTest=!isLake;
    target.scissor.set(0,0,768,end);
    const surface=isLake?water:floor,wet=rain.visible;
    surface.visible=rain.visible=false;
    // An oblique projection has no rectangular far face.
    cull(eye,Infinity);
    try{
      renderer.setRenderTarget(target);
      renderer.render(scene,eye);
    }finally{
      surface.visible=true;
      rain.visible=wet;
      renderer.setRenderTarget(prev);
    }
  };
}

// Both axes are monotone but nonuniform. Visit only the rows and columns
// touched by each crown, once, before the terrain buffer is uploaded.
function groundShade(plane,stands){
  const pos=plane.attributes.position;
  const cols=plane.parameters.widthSegments+1,rows=pos.count/cols;
  const shade=new Float32Array(pos.count).fill(1);
  const xs=Array.from({length:cols},(_,i)=>pos.getX(i));
  const zs=Array.from({length:rows},(_,i)=>pos.getZ(i*cols));
  function start(axis,min){
    let lo=0,hi=axis.length;
    while(lo<hi){
      const m=(lo+hi)>>1;
      if(axis[m]<min)lo=m+1;else hi=m;
    }
    return lo;
  }
  function crown(x,z,r){
    const left=start(xs,x-r),top=start(zs,z-r);
    for(let j=top;j<rows&&zs[j]<z+r;j++){
      const dz2=(zs[j]-z)**2;
      for(let i=left;i<cols&&xs[i]<x+r;i++){
        const d2=(xs[i]-x)**2+dz2;
        if(d2>=r*r)continue;
        const k=j*cols+i;
        shade[k]=Math.min(shade[k],.43+.57*T.MathUtils.smoothstep(d2,0,r*r));
      }
    }
  }
  for(const {x,z,w} of stands)crown(x,z,.55*w+.65);
  for(const [x,z] of rimTrees)crown(x,z,3.35);
  for(let j=start(zs,-4);j<rows&&zs[j]<4;j++){
    for(let i=start(xs,-4);i<cols&&xs[i]<4;i++){
      const gap=Math.hypot(Math.max(0,Math.abs(xs[i])-1.88),Math.max(0,Math.abs(zs[j])-1.93));
      shade[j*cols+i]*=.47+.53*T.MathUtils.smoothstep(gap,0,1.73);
    }
  }
  plane.setAttribute('skyAccess',new T.BufferAttribute(shade,1));
}

// An impact and the last stretch of the falling drop share one clock.
// Generate sites in board coordinates, including each board's two slopes.
// They stay put as the viewer walks or the camera iris moves.
function deckRain(boards,uniforms){
  const rand=seeded(84526),sites=[],across=[],along=[];
  for(const board of boards){
    const x=new T.Vector3().setFromMatrixColumn(board,0);
    const z=new T.Vector3().setFromMatrixColumn(board,2);
    const cells=Math.ceil(9*x.length()*z.length());
    for(let i=0;i<cells;i++){
      const p=new T.Vector3((i+.5)/cells-.5,.5,0).applyMatrix4(board);
      sites.push(p.x,p.y,p.z,rand());
      across.push(...x.clone().multiplyScalar(.78/cells).toArray());
      along.push(...z.clone().multiplyScalar(.72).toArray());
    }
  }
  const g=new T.InstancedBufferGeometry(),v=[],indices=[];
  for(let n=0;n<=3;n++){
    for(const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,1]])v.push(x,y,n);
    const k=n*4;
    indices.push(k,k+1,k+2,k+2,k+1,k+3);
  }
  g.setAttribute('position',new T.Float32BufferAttribute(v,3));
  g.setAttribute('site',new T.InstancedBufferAttribute(new Float32Array(sites),4));
  g.setAttribute('across',new T.InstancedBufferAttribute(new Float32Array(across),3));
  g.setAttribute('along',new T.InstancedBufferAttribute(new Float32Array(along),3));
  g.setIndex(indices);
  g.instanceCount=sites.length/4;
  const m=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms,
    vertexShader:`
      uniform float time,dockPower;
      uniform vec2 uWind;
      uniform vec3 uColor,dockLamp;
      attribute vec4 site;
      attribute vec3 across,along;
      varying vec2 particle;
      varying vec4 tint;
      vec2 scatter(float s){
        vec3 a=fract(vec3(s,s+1.7,s-.63)*vec3(.1031,.0973,.13787));
        a+=dot(a,a.yzx+33.33);
        return fract((a.xx+a.yz)*a.zy);
      }
      void main(){
        particle=position.xy;
        tint=vec4(0.);
        gl_Position=vec4(0.,0.,2.,1.);
        float period=.61+.63*site.w;
        float clock=time+site.w*51.;
        float t=mod(clock,period)-.14;
        if(t>.154 || t<-.105 || distance(cameraPosition,site.xyz)>10.)return;
        float s=floor(clock/period)+137.*site.w;
        vec2 offset=scatter(s)-.5;
        vec3 p=site.xyz+offset.x*across+offset.y*along;
        vec2 drift=vec2(.83,.55)*(.058+.114*uWind.x);
        // Backtrack the slanted fall to the same roof plane as the rain field.
        float height=(2.20-.215*(p.x-2.53)-p.y)/(1.-.215*drift.x);
        vec2 roof=abs(p.xz-height*drift-vec2(3.63,37.));
        if(roof.x<1.25 && roof.y<1.86)return;
        vec2 column=abs(vec2(abs(p.x-3.645)-.825,abs(p.z-36.985)-1.445));
        if(max(column.x,column.y)<.11)return;
        float ax=abs(p.x-2.);
        float nearZ=min(min(abs(p.z-23.7),abs(p.z-26.15)),min(min(abs(p.z-28.93),abs(p.z-32.1)),abs(p.z-34.88)));
        if(min(length(vec2(ax-1.18,nearZ)),length(vec2(ax-2.84,abs(p.z-36.99)-1.65)))<.164)return;
        float d=distance(cameraPosition,p);
        float fade=smoothstep(.1,.32,d)*(1.-smoothstep(5.,9.5,d));
        if(fade<=0.)return;
        vec3 velocity;
        float strength,radius;
        if(position.z==0.){
          if(t>=0.)return;
          velocity=vec3(drift.x,-1.,drift.y)*6.;
          strength=smoothstep(-.105,-.045,t);
          radius=max(.0019,d*.00088);
        }else{
          // Ballistic beads fall back onto the board, never rise from its underside.
          if(t<0.)return;
          vec2 kick=scatter(s+position.z*11.);
          float angle=6.283*offset.y+position.z*2.0944+.53*kick.x;
          vec2 outflow=vec2(cos(angle),sin(angle))*(.12+.21*kick.x);
          velocity=vec3(outflow.x,.32+.41*kick.y,outflow.y);
          float fall=2.*velocity.y/9.81;
          if(t>=fall)return;
          strength=1.-smoothstep(.45,1.,t/fall);
          radius=max(.0017,d*.00075);
        }
        vec3 center=p+velocity*t;
        if(t>=0.){
          center.y-=4.905*t*t;
          velocity.y-=9.81*t;
        }
        // Project the short exposure along the actual velocity, even when
        // looking straight down at the spray.
        vec4 mv=viewMatrix*vec4(center,1.);
        vec3 dir=mat3(viewMatrix)*velocity;
        vec2 screen=dir.xy-dir.z*mv.xy/min(-.01,mv.z);
        float speed=length(screen);
        vec2 tangent=speed>.0001?screen/speed:vec2(1.,0.);
        float halfLength=radius+speed*(t<0.?.009:.005);
        mv.xy+=vec2(tangent.y,-tangent.x)*radius*position.x+tangent*(halfLength*position.y-(t<0.?halfLength:0.));
        gl_Position=projectionMatrix*mv;
        vec3 L=dockLamp-p;
        float light=dockPower*max(0.,1.-dot(L,L)*.054);
        vec3 colour=uColor+vec3(.95,.41,.136)*light*light;
        tint=vec4(colour*(t<0.?1.:1.48),fade*strength*(t<0.?.37:.71));
      }`,
    fragmentShader:`
      varying vec2 particle;
      varying vec4 tint;
      void main(){
        gl_FragColor=vec4(tint.rgb,tint.a*exp(-dot(particle,particle)*4.));
      }`
  });
  const splash=new T.Mesh(g,m);
  splash.name='Rain on timber';
  splash.frustumCulled=false;
  return splash;
}

export function yard(scene,[ground,norm,surface,atlas,,fern,riverbed],env,lights,dock,haloMap){
  // Independent seed preserves the framing sprays and debris layout.
  const rand=seeded(1374250195);
  const first=scene.children.length;
  ground.colorSpace=T.SRGBColorSpace;
  ground.wrapS=ground.wrapT=T.RepeatWrapping;
  ground.anisotropy=12;

  const uniforms={
    uWind:{value:new T.Vector2(.4,0)},time:{value:0},rain:{value:0},mirrorOn:{value:0},
    mirrorMap:{value:null},reflection:{value:new T.Matrix4()},horizon:{value:new T.Color()},
    ...lights
  };
  const obstacles=[],casters=[];
  const trees=forest(scene,rand,ground,atlas,fern,uniforms,obstacles,casters);
  // Keep state 402941543 here so the rest of the shared stream stays stable.
  const {contacts,swells,logObstacles,stones,timberMaterial}=debris(scene,rand,ground,env,uniforms,casters);
  scrub(scene,trees.leaves,casters,contacts);
  const ledges=stones.filter(o=>o.large).map(o=>[o.x,o.z]);
  ferns(scene,trees.fernMat,casters,contacts,swells,ledges);
  const selectDome=cloudDome(scene,rand,uniforms);
  uniforms.uRiverbed={value:riverbed};
  uniforms.soilData={value:surface};
  uniforms.soilNormal={value:norm};
  norm.anisotropy=surface.anisotropy=12;
  const soil=new T.MeshStandardMaterial({map:ground,envMap:env,roughness:1});
  const plane=new T.PlaneGeometry(110,110,176,304);
  plane.rotateX(-Math.PI/2);
  const pos=plane.attributes.position;
  const near=v=>Math.sign(v)*(Math.abs(v)*.22+.78*Math.pow(Math.abs(v)/55,4)*55);
  const contact=new Float32Array(pos.count),track=new Float32Array(pos.count);
  const trailStart=near(64*.625);
  const mossHeight=new Float32Array(pos.count);
  for(let i=0;i<pos.count;i++){
    const row=Math.floor(i/177)-88;
    const x=near(pos.getX(i)),z=row<=64?near(row*.625):trailStart+(row-64)*.46;
    track[i]=trail(z);
    let rise=0;
    for(const [cx,cz,rx,h,rz,yaw] of swells){
      const dx=x-cx,dz=z-cz;
      if(Math.abs(dx)>1.3||Math.abs(dz)>1.3)continue;
      const c=Math.cos(yaw),s=Math.sin(yaw);
      const u=(dx*c-dz*s+.09*Math.sin(11*z))/(rx*1.32);
      const v=(dx*s+dz*c+.07*Math.cos(13*x))/(rz*.87);
      const edge=Math.max(0,1-u*u-v*v);
      const grit=.39+.09*Math.sin(17*x+8*z)+.06*Math.cos(19*z-12*x);
      rise=Math.max(rise,h*edge*grit);
    }
    mossHeight[i]=rise;
    pos.setXYZ(i,x,woodlandHeight(x,z)+rise,z);
    contact[i]=1;
    for(const [cx,cz,r] of contacts)
      contact[i]=Math.min(contact[i],T.MathUtils.smoothstep((x-cx)**2+(z-cz)**2,0,(r*1.7)**2));
  }
  plane.setAttribute('track',new T.BufferAttribute(track,1));
  plane.setAttribute('contact',new T.BufferAttribute(contact,1));
  plane.setAttribute('mossHeight',new T.BufferAttribute(mossHeight,1));
  groundShade(plane,trees.stands);
  plane.computeVertexNormals();
  const floor=new T.Mesh(plane,soil);
  floor.position.y=.098;
  // Continue both outer columns and the last row without resampling their
  // nonuniform edges. The three strips share the existing soil draw.
  const xs=Array.from({length:177},(_,i)=>pos.getX(i));
  const zs=Array.from({length:305},(_,j)=>pos.getZ(j*177));
  const west=Array.from({length:21},(_,i)=>-95+2*i);
  const east=Array.from({length:31},(_,i)=>55+2*i);
  function ridgeGrid(columns,rows){
    const g=new T.PlaneGeometry(1,1,columns.length-1,rows.length-1).rotateX(-Math.PI/2);
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=columns[i%columns.length],z=rows[Math.floor(i/columns.length)];
      p.setXYZ(i,x,woodlandHeight(x,z),z);
    }
    g.computeVertexNormals();
    return g;
  }
  const extension=mergeGeometries([
    ridgeGrid(west,zs.slice(88)),ridgeGrid(east,zs.slice(88)),
    ridgeGrid([...west.slice(0,-1),...xs,...east.slice(1)],Array.from({length:14},(_,i)=>zs[304]+i*2))
  ]);
  for(const [name,value] of Object.entries({contact:1,track:0,skyAccess:.63,mossHeight:0}))
    extension.setAttribute(name,new T.BufferAttribute(new Float32Array(extension.attributes.position.count).fill(value),1));
  const headland=new T.Mesh(extension,soil);
  headland.name='Shore ridges';
  // Both soil meshes sample the puddle target. Hide them together during
  // its reflection pass, but keep both visible in the lake mirror.
  floor.add(headland);
  floor.renderOrder=3;
  scene.add(floor);
  soil.onBeforeCompile=s=>{
    Object.assign(s.uniforms,uniforms);
    receiveSun(s,'earth');
    s.vertexShader='attribute float contact,mossHeight,track,skyAccess; varying float ao,rise,centerX,access; varying vec3 earth;\n'+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
ao=contact;
access=skyAccess;
centerX=track;
rise=mossHeight;
earth=(modelMatrix*vec4(position,1.)).xyz;
`);
    s.fragmentShader=`varying float ao,rise,centerX,access; varying vec3 earth;
uniform float rain,time,mirrorOn,uClear,uDaylight;
uniform vec3 sunDir;
${rainRingsGLSL}
${porchGLSL}
uniform mat4 reflection;
uniform sampler2D mirrorMap,soilData,soilNormal;
vec2 scan(vec2 uv,float tile){
  return vec2(.03125+tile*.5,.0625)+fract(uv)*vec2(.4375,.875);
}
// Project the eave rectangle along the light, using the three separating
// axes of the swept box. The penumbra grows towards the tip of the shadow.
float cabinShade(vec3 p){
  vec2 reach=-sunDir.xz*max(0.,2.44-p.y)/max(.10,sunDir.y);
  vec2 halfSize=vec2(2.58,2.44);
  vec2 side=vec2(-reach.y,reach.x)/max(.001,length(reach));
  vec2 edges=abs(p.xz-.5*reach)-halfSize-.5*abs(reach);
  float dist=max(max(edges.x,edges.y),abs(dot(side,p.xz))-dot(abs(side),halfSize));
  float fade=.11+.045*length(p.xz);
  return 1.-smoothstep(-fade,fade,dist);
}
`+rainMist+s.fragmentShader.replace('#include <map_fragment>',`
vec2 p=earth.xz;
vec2 st=p/1.55;
vec2 dx=dFdx(st)*vec2(.4375,.875),dy=dFdy(st)*vec2(.4375,.875);
dx*=min(1.,.028/max(.00001,length(dx)));
dy*=min(1.,.028/max(.00001,length(dy)));
vec3 viewRay=normalize(cameraPosition-earth);
vec2 reach=.023*viewRay.xz/max(.22,viewRay.y)/1.55;
float z=.96;
for(int i=0;i<8;i++){
  vec2 probe=st+(z-.49)*reach;
  float h=textureGrad(soilData,scan(probe,0.),dx,dy).r;
  if(z<h){z=mix(z,h,.55);break;}
  z-=.105;
}
st+=(z-.49)*reach;
vec2 soilUV=scan(st,0.);
vec2 alt=scan(st.yx*1.63,0.);
vec2 mx=dx.yx*vec2(.815,3.26),my=dy.yx*vec2(.815,3.26);
vec3 moss=textureGrad(map,soilUV,dx,dy).rgb;
// Average fine needles over a few centimetres without blurring moss edges.
vec3 duff=textureGrad(map,soilUV,vec2(.009,0.),vec2(0.,.018)).rgb;
vec3 humus=mix(duff,min(moss,duff*2.1+.025),.58);
vec2 detail=textureGrad(soilData,soilUV,dx,dy).rg;
vec2 relief=textureGrad(soilNormal,soilUV,dx,dy).rg*2.-1.;
vec3 mulch=texture2D(map,p.yx*.067).rgb;
vec3 grit=textureGrad(map,alt,mx,my).rgb;
relief+=.34*(textureGrad(soilNormal,alt,mx,my).gr*2.-1.);
float path=1.-smoothstep(.61,1.85,min(abs(p.x+.35*sin(p.y*1.29)),abs(p.x+p.y-1.8)*.72+max(0.,1.9-p.y)));
float south=smoothstep(7.,16.,p.y);
float wear=abs(p.x-centerX+.11*sin(p.y*2.3)+.09*sin(p.x*4.1)+.36*(detail.x-.5));
// The worn strip meets the first pier planks at z=23. Never project its
// lower roughness through the lake onto the opposite bank.
path=mix(path,1.-smoothstep(.54,1.45,wear),south)*(1.-smoothstep(23.,24.,p.y));
float shade=smoothstep(1.81,2.72,max(abs(p.x),abs(p.y)));
vec2 q=p+sin(p.yx*3.)*.118+mulch.rg*.36;
float depth=sin(q.x*2.1)+cos(q.y*2.8)+sin(q.x+q.y*4.)*.55+sin(q.x*11.+q.y*9.)*.19+cos(q.y*24.)*.08;
vec2 drift=p*.43+.24*sin(p.yx*.87)+.16*cos(vec2(p.x+p.y,p.y-p.x)*1.37);
float patchiness=.49+.24*sin(drift.x+drift.y)+.16*cos(2.1*drift.y-drift.x)+.11*sin(drift.x*3.4);
// Includes the two side capes. Suppress coherent bands at grazing incidence.
float distant=smoothstep(34.,50.,max(abs(p.x),p.y));
depth=mix(depth,(patchiness-.5)*.84+mulch.g-.12,distant);
float entry=1.-smoothstep(.52,1.68,length((p-vec2(0.,3.34))*vec2(.83,.59)));
float drainage=abs(.75*p.x+.67*(p.y-1.98)+.29*sin(2.7*q.y)+.35*(patchiness-.5));
float basin=textureGrad(soilData,soilUV,vec2(.029,0.),vec2(0.,.058)).r;
float hollow=.32*depth+1.65*(.5-basin)+.38*(.5-detail.x)+.4*(patchiness-.5);
hollow+=.37*(1.-smoothstep(.03,.89,drainage))-.18*entry;
float pool=smoothstep(.38,.89,hollow)*rain*shade*(1.-.31*entry);
float cover=max(smoothstep(.001,.037,rise*(.63+detail.x+grit.g)),
  (1.-path)*smoothstep(.16,.34,mulch.g+grit.r*.45+.07*depth));
pool*=1.-smoothstep(.0,.009,rise);
cover=max(cover,south*(1.-path)*smoothstep(.13,.48,detail.x+mulch.g+.07*depth));
pool*=1.-smoothstep(8.8,11.,p.y);
vec2 mossUV=scan(st,1.);
moss=mix(moss,textureGrad(map,mossUV,dx,dy).rgb*vec3(1.22,1.18,.98),cover);
relief=mix(relief,textureGrad(soilNormal,mossUV,dx,dy).rg*2.-1.,cover);
float loam=dot(moss,vec3(.32,.53,.15));
vec3 debrisGain=(.74+mulch*2.1)*(.86+grit*2.);
debrisGain/=1.+rain*.78*max(debrisGain-1.12,vec3(0.));
diffuseColor.rgb=mix(moss,loam*vec3(.85,.87,.98),(.43+.13*path)*(1.-.52*cover))*debrisGain;
diffuseColor.rgb*=mix(.09,1.27,shade)*(1.-.21*rain-.37*pool);
float dryDay=(1.-rain)*uDaylight;
vec3 dampCover=mix(vec3(1.44,1.40,1.14),vec3(.84,.89,.91),rain);
diffuseColor.rgb*=mix(vec3(1.),mix(dampCover,vec3(.75,.85,.91),dryDay),cover);
float wetLuma=dot(diffuseColor.rgb,vec3(.30,.59,.11));
diffuseColor.rgb=mix(diffuseColor.rgb,wetLuma*vec3(.98,.96,.84),rain*cover*.48);
diffuseColor.rgb*=mix(vec3(1.),mix(vec3(.30,.37,.34),vec3(.71,.63,.56),path),south);
float groundDay = (1. - rain) * smoothstep(.45, .85, uDaylight);
if(groundDay>0.){
  float macro=.7+.46*patchiness+.11*clamp(depth,-1.,1.);
  vec3 needles=textureGrad(map,scan(st*1.31+.26,0.),dx*1.31,dy*1.31).rgb;
  vec3 soilTint=mix(vec3(.47,.47,.46),vec3(.62,.55,.46),patchiness);
  vec3 litter=humus*soilTint*macro*(.86+.18*path);
  litter*=clamp(.69+1.85*needles.g+.79*grit.g,.72,1.41);
  litter*=clamp(.74+.44*detail.x+.11*depth,.57,1.34);
  vec3 forestMoss=moss*vec3(.735,.747,.645)*clamp(.64+2.1*mix(grit.g,.09,distant)+.27*depth,.34,1.62);
  float skirt=smoothstep(2.2,5.1,length(p))*(1.-.83*path);
  float mottling=smoothstep(.085,.39,detail.x*.52+mulch.g+.25*depth+.12*grit.g);
  forestMoss*=mix(1.,1.12,south);
  float green=max(cover,mottling*skirt);
  forestMoss=max(forestMoss,vec3(.039,.053,.031)*mottling);
  forestMoss=mix(forestMoss,vec3(.051,.056,.035)*(.24+5.4*needles.g),south*(1.-path)*.47);
  green*=1.-.72*south*smoothstep(.06,.69,.39-.29*depth+mulch.r-grit.g);
  relief*=mix(.83,1.1,cover);
  litter*=mix(1.,.88+.24*patchiness,uClear);
  vec3 dryEarth=mix(litter,forestMoss,green)*mix(.10,1.,shade);
  dryEarth*=mix(1.,.52+.48*access,south);
  dryEarth=mix(dryEarth,forestMoss*.54,distant);
  dryEarth*=mix(vec3(1.),mix(vec3(.84,.87,.82),vec3(.85,.82,.74),path),south);
  diffuseColor.rgb=mix(diffuseColor.rgb,dryEarth,groundDay);
}
relief*=(1.+.63*cover)*(1.-.86*distant);
float bump=loam+grit.g*.52+mulch.y*.32;
`).replace('#include <metalnessmap_fragment>',`
#include <metalnessmap_fragment>
roughnessFactor=mix(.42+detail.y*.52-rain*.235+.19*cover,.35+.06*entry,pool);
roughnessFactor=mix(roughnessFactor,.56+.12*detail.y-.16*rain,south*path);
`).replace('#include <normal_fragment_maps>',`
#include <normal_fragment_maps>
vec3 slope=vec3(dFdx(bump),dFdy(bump),0.);
normal=normalize(normal+(mat3(viewMatrix)*vec3(relief.x,0.,-relief.y)*1.06-slope)*(1.-pool));
 `).replace('#include <lights_fragment_end>',`
#include <lights_fragment_end>
float outdoor=max(uClear,uDaylight);
float treeLight=mix(1.,access,max(outdoor,south));
float sunLight=mix(treeLight,1.,groundDay);
float sunCov=sunCoverage(earth);
if(sunCov<1.&&uClear*uDaylight>0.)sunLight*=1.-.91*cabinShade(earth)*smoothstep(.0,.22,uDaylight)*(1.-sunCov);
treeLight*=mix(1.,mix(.88,.57,uClear)*mix(access,1.,.69*south),groundDay);
reflectedLight.directDiffuse*=sunLight;
reflectedLight.directSpecular*=sunLight;
reflectedLight.indirectDiffuse*=treeLight;
reflectedLight.indirectSpecular*=treeLight;
${porchDirect('earth')}
`).replace('#include <opaque_fragment>',`
float glaze=smoothstep(.41,.8,detail.y+.89*relief.x+mulch.r*1.22);
float runoff=smoothstep(-.34,.44,depth*.35+mulch.r-detail.x*.63);
outgoingLight*=1.-rain*(.43-.32*runoff);
vec3 wn=inverseTransformDirection(normal,viewMatrix);
float sky=reflect(-viewRay,wn).y;
float grazing=pow(1.-clamp(dot(wn,viewRay),0.,1.),4.);
float film=(.22+glaze)*(.42+grit.g*6.)*(.39+runoff)*mix(.56,1.,smoothstep(.045,.22,viewRay.y));
outgoingLight+=rain*shade*vec3(.014,.024,.04)*(.12+.88*smoothstep(-.06,.23,sky))
  *(.14+grazing)*film*(1.-pool)*(1.-.52*cover);
float dryMoss=(1.-rain)*smoothstep(.08,.35,uDaylight);
outgoingLight*=mix(vec3(1.),mix(vec3(1.08,1.02,.84),vec3(.92,.91,.88),max(dryMoss,rain)),cover);
outgoingLight+=vec3(1.,.43,.15)*doorSpill(earth)*(.09+loam*1.5);
outgoingLight*=mix(.09,1.,ao)*mix(.36,1.,shade);
outgoingLight*=1.-(.62-.58*groundDay)*smoothstep(22.,26.,p.y);
vec2 rainDx=dFdx(p),rainDy=dFdy(p);
if(mirrorOn>.5 && pool>.001){
  vec4 projected=reflection*vec4(earth,1.);
  vec2 uv=.5+.5*projected.xy/projected.w;
  vec2 ripple=sin(p*vec2(97.,77.)+time*3.+cos(p.yx*31.+time*2.));
  vec2 ring=rainRing(p*2.17,rainDx*2.17,rainDy*2.17);
  mat2 turn=mat2(.8,.6,-.6,.8);
  ring+=.72*transpose(turn)*rainRing(turn*p*1.53+9.3,turn*rainDx*1.53,turn*rainDy*1.53);
  uv+=ripple*.00065+slope.xy*.0012+ring*.0038;
  float border=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
  vec2 blur=vec2(.0011,.0028)*(.75+entry+.56*(1.-pool));
  vec3 mirrorColor=.5*texture2D(mirrorMap,uv).rgb
                  +.25*(texture2D(mirrorMap,uv+blur).rgb+texture2D(mirrorMap,uv-blur).rgb);
  float facing=viewRay.y;
  float fresnel=.042+.958*pow(1.-clamp(facing,0.,1.),5.);
  float glint=pool*(.41-.12*entry)*sqrt(fresnel)*smoothstep(0.,.045,border);
  outgoingLight=mix(outgoingLight,mirrorColor/(1.+.8*mirrorColor),glint);
}
#include <opaque_fragment>
`).replace('#include <fog_fragment>',`
#ifdef USE_FOG
  float haze=smoothstep(fogNear,fogFar,vFogDepth);
  gl_FragColor.rgb=rain>.5?stormAir(gl_FragColor.rgb,earth,vFogDepth,fogColor*vec3(.73,.77,.79)):mix(gl_FragColor.rgb,fogColor,haze);
#endif
`);
  };
  const drops=[],speed=[],corner=[],idx=[];
  for(let i=0;i<7578;i++){
    const eave=i>=7560;
    const x=eave?(i%2?2.61:-2.61):rand()*56-28;
    const z=eave?rand()*5.16-2.58:rand()*56-28;
    const y=rand()*(eave?2.14:12);
    const base=i*4;
    for(const [sx,sy] of [[-1,0],[1,0],[-1,1],[1,1]]){
      drops.push(x,y,z);
      speed.push(+eave);
      corner.push(sx,sy);
    }
    idx.push(base,base+1,base+2,base+2,base+1,base+3);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(drops,3));
  g.setAttribute('eave',new T.Float32BufferAttribute(speed,1));
  g.setAttribute('corner',new T.Float32BufferAttribute(corner,2));
  g.setIndex(idx);
  const streaks=new T.Mesh(g,new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,
    uniforms:{time:uniforms.time,uWind:uniforms.uWind,uColor:{value:new T.Color(1,1,1)},
      uLantern:uniforms.uLantern,uPorch:uniforms.uPorch},
    vertexShader:`uniform vec2 uWind; uniform float time;
    uniform vec3 uLantern,dockLamp;
    uniform float uPorch,dockPower;
    varying vec2 exposure;
    attribute float eave;
    attribute vec2 corner;
    varying vec2 vUv;
    varying float thread;
    void main(){
      thread=eave;
      vUv=corner;
      // The lowest sheet must cross the moving lake surface, which is
      // below yard level. Eave drips still begin and end at the cabin.
      float bottom=mix(${waterY}-.12,0.,eave);
      float seed=fract(52.982*fract(dot(position.xz,vec2(.0671,.00584))));
      float velocity=mix(5.3+1.6*seed,3.7,eave);
      float offset=bottom+mod(position.y-bottom-time*velocity,mix(12.,2.14,eave));
      vec2 slant=vec2(.83,.55)*(.058+.114*uWind.x)*(1.-eave);
      // Quantize the wrap, not the drop. The player can walk through the
      // field without carrying a curtain of streaks along the trail.
      vec2 center=modelMatrix[3].xz;
      vec2 sheet=(1.-eave)*56.*floor((center-position.xz+28.)/56.);
      vec2 world=position.xz+sheet-offset*slant;
      float x=world.x,wz=world.y;
      float dropLen=mix(velocity*.031,.29,eave);
      vec3 head=vec3(x-center.x,offset,wz-center.y);
      if(max(abs(x),abs(wz))<2.57)head.y-=15.;
      float dockRoof=2.20-.215*(x-2.53);
      if(eave<.5&&offset<dockRoof+dropLen+.04){
        float dt=max(0.,(dockRoof-offset)/max(.2,1.-.215*slant.x));
        float rx=x-dt*slant.x,rz=wz-dt*slant.y;
        if(rx>2.38&&rx<4.88&&rz>35.14&&rz<38.86)head.y-=15.;
      }
      vec3 dir=normalize(vec3(slant.x,-1.,slant.y));
      vec3 worldPos=(modelMatrix*vec4(head+dir*(corner.y*dropLen),1.)).xyz;
      vec3 viewDir=normalize(cameraPosition-worldPos);
      vec3 a=worldPos-uLantern,b=worldPos-dockLamp;
      exposure.x=uPorch*max(0.,1.-dot(a,a)*.24)+dockPower*max(0.,1.-dot(b,b)*.20);
      exposure.y=1.-.38*smoothstep(.04,.48,-viewDir.y);
      vec3 right=cross(viewDir,dir);
      float rLen=length(right);
      right=rLen>.0001?right/rLen:vec3(1.,0.,0.);
      float dist=length(cameraPosition-worldPos);
      exposure.y*=smoothstep(.14,.44,dist)*(1.-smoothstep(22.,26.,dist));
      float halfW=max(.0024,dist*.00145);
      worldPos+=right*(corner.x*halfW);
      gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
    }`,
    fragmentShader:`uniform vec3 uColor;
    varying vec2 exposure;
    varying vec2 vUv;
    varying float thread;
    void main(){
      float across=exp(-vUv.x*vUv.x*3.6);
      float along=smoothstep(0.,.18,vUv.y)*(1.-smoothstep(.18,1.,vUv.y));
      float alpha=across*along*.44*mix(1.,.55,thread);
      if(alpha<.004)discard;
      vec3 warm=vec3(.46,.184,.052)*exposure.x*exposure.x;
      gl_FragColor=vec4(uColor*mix(1.,.32,thread)+warm,alpha*exposure.y);
    }`
  }));
  scene.add(streaks);
  const bank=buildDock(scene,dock,env,uniforms,obstacles,haloMap,casters,stones,timberMaterial);
  // Bake the full nine-point yard axes alongside the eleven-point trail axes.
  for(const [cx,cz,r] of [...obstacles,...logObstacles]){
    if(cz>28)continue;
    const reach=r*2.6;
    for(let row=0;row<=304;row++){
      const dz=pos.getZ(row*177)-cz;
      if(Math.abs(dz)>reach)continue;
      for(let i=row*177;i<(row+1)*177;i++){
        const dx=pos.getX(i)-cx;
        if(Math.abs(dx)>reach)continue;
        const shade=T.MathUtils.smoothstep(dx*dx+dz*dz,0,reach*reach);
        contact[i]=Math.min(contact[i],.29+.71*shade);
      }
    }
  }
  // Keep collision registration order independent of contact shading.
  for(const {x,z,h} of trees.stands)if(z<=9&&Math.hypot(x,z)<29&&Math.hypot(x,z)>3.2)obstacles.push([x,z,.16+h*.009]);
  for(const [x,z] of rimTrees)obstacles.push([x,z,.32]);
  for(let i=0;i<Math.min(4,contacts.length);i++){
    const [cx,cz,r]=contacts[i];
    obstacles.push([cx,cz,Math.max(.30,r*1.4)]);
  }
  for(const o of logObstacles)obstacles.push(o);
  const bankBounds=new T.Box3().setFromObject(bank);
  const water=lake(scene,uniforms,rainMist);
  streaks.material.uniforms.dockLamp=water.material.uniforms.lantern;
  streaks.material.uniforms.dockPower=uniforms.glow;
  const splash=deckRain(bank.userData.deck,streaks.material.uniforms);
  streaks.add(splash);
  const lakeMirror=mirror(scene,water.material.uniforms,floor,streaks,cull,water);
  const extent=new T.Box3(new T.Vector3(-54,waterY-.12,24),new T.Vector3(88,waterY+.12,88));
  const exterior=new T.Group();
  exterior.name='Woods and shoreline';
  exterior.add(...scene.children.slice(first));
  scene.add(exterior);
  const opening=new T.Box3(new T.Vector3(-.68,.08,1.66),new T.Vector3(.68,2.28,2.25));
  const frustum=new T.Frustum(),proj=new T.Matrix4();
  const drawMirror=mirror(scene,uniforms,floor,streaks,cull);
  const lastVP=new T.Matrix4();
  let lastBank;
  function cull(cam,limit,inside=false){
    proj.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
    if(lastBank===bank.visible&&lastVP.equals(proj))return;
    lastVP.copy(proj);
    lastBank=bank.visible;
    frustum.setFromProjectionMatrix(proj);
    const p=cam.position;
    // Only rays through the entrance can leave the enclosed ground floor.
    // Use the expanded jambs with the widest part of each box, so swaying
    // needles and reeds can approach an edge without popping through it.
    const left=(opening.min.x-p.x)/(1.9-p.z),right=(opening.max.x-p.x)/(1.9-p.z);
    function inView(box){
      if(inside){
        const lo=box.min.z-p.z,hi=box.max.z-p.z;
        if(box.max.z<opening.min.z||box.max.x<p.x+left*(left<0?hi:lo)||
           box.min.x>p.x+right*(right>0?hi:lo))return false;
      }
      return frustum.intersectsBox(box);
    }
    if(bank.visible)bank.userData.cull(inView);
    trees.cull(inView,limit);
  }
  function reflect(renderer,camera){
    // An opaque shell encloses the ground floor except for the door.
    // Be conservative at the threshold or outside the enclosed volume.
    camera.updateMatrixWorld();
    const p=camera.position;
    const inside=p.y<2.13&&Math.max(Math.abs(p.x),Math.abs(p.z))<1.58;
    frustum.setFromProjectionMatrix(proj.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const visible=exterior.visible=!inside||(uniforms.uOpen.value>0&&frustum.intersectsBox(opening));
    streaks.visible=visible&&!!uniforms.rain.value;
    streaks.position.set(p.x,0,p.z);
    const limit=visible?southLimit(camera):-Infinity;
    // Through the open door the pier and shoreline are visible all the
    // way down the trail. Crossing the sill must not switch them on.
    headland.visible=limit>0;
    bank.visible=limit>=bankBounds.min.z&&frustum.intersectsBox(bankBounds);
    splash.visible=bank.visible&&p.z>13;
    water.visible=limit>=extent.min.z&&frustum.intersectsBox(extent);
    plane.setDrawRange(0,limit<trailStart?152*176*6:Infinity);
    if(!visible){uniforms.mirrorOn.value=water.material.uniforms.mirrorOn.value=0;return}
    drawMirror(renderer,camera);
    if(water.visible&&p.z>=mirrorBoundary)lakeMirror(renderer,camera);
    else water.material.uniforms.mirrorOn.value=0;
    // Both mirrors have independent oblique frusta. Populate the main
    // instance lists once, after the final reflection.
    cull(camera,limit,inside);
  }
  return {exterior,obstacles,casters,forest:trees.trees,wind:uniforms.uWind.value,mirrorOn:uniforms.mirrorOn,reflect,update(t,wet,ibl,color,daylight,far,windPhase){
    selectDome(far);
    // Integrate travel separately so a gust never rewinds wave phase.
    const wind=uniforms.uWind.value;
    wind.x=breeze(t,wet,daylight);
    wind.y=windPhase??(wind.y+Math.max(0,t-uniforms.time.value)*(.68+.45*wind.x));
    uniforms.time.value=t;
    bank.userData.animate();
    uniforms.rain.value=wet;

    uniforms.horizon.value.copy(color);
    const dryDay=(1-wet)*T.MathUtils.smoothstep(daylight,.45,.85);
    trees.light(ibl,dryDay);
    bank.userData.light(ibl,daylight);
    streaks.material.uniforms.uColor.value.copy(color).multiplyScalar(1.76);
    soil.envMapIntensity=ibl*(1.+.46*wet);
  }};
}
