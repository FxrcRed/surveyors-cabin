import * as T from 'three';
import {porchGLSL,porchDirect} from './gi-shader.js';
import {receiveSun,sunShadowGLSL} from './gi-sun.js';

import {trail,shore,farBank,terrainHeight,waterY} from './gi-shore.js';
import {buildDock,lake} from './gi-dock.js';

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
            uv.push((tile%2)*.5+.25+side*.233,(1-(tile>>1))*.5+.016+t*.468);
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
    low+=exp(-max(0.,p.y)*1.24)*(.24+.116*drift)*smoothstep(6.,16.,length(p.xz));
  }
  float mistHeight=smoothstep(.1,3.4,surface.y);
  float haze=smoothstep(7.,48.,depth+2.4*low+mistHeight*2.1);
  float bank=1.-exp(-low*.052*max(0.,depth-10.));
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
const capeX=z=>65+2.6*Math.sin(z*.21)+1.1*Math.cos(z*.57);
function woodlandHeight(x,z){
  const original=terrainHeight(x,z);
  if(z<36)return original;
  const inland=Math.max(x-capeX(z),z-farBank(x),shore(Math.min(x,30))-z);
  const crest=.60+.17*Math.sin(x*.27+z*.21)+.10*Math.sin(x*.81-z*.42);
  const bank=waterY-.098+crest*Math.tanh(inland*.42);
  const edge=Math.max(T.MathUtils.smoothstep(x,26,34),T.MathUtils.smoothstep(z,60,65));
  return T.MathUtils.lerp(original,bank,edge*T.MathUtils.smoothstep(z,36,42));
}

function backdrop(scene,trees,leaves,bark,obstacles){
  const random=seeded(90247),obj=new T.Object3D();
  const under=[],bay=[];
  function tree(row,x,z,h,w){
    const y=woodlandHeight(x,z);
    if(row===bay&&h>6){
      const flank=T.MathUtils.smoothstep(Math.abs(z-61),10,20);
      const scale=T.MathUtils.lerp(.39,1,Math.max(flank,1-T.MathUtils.smoothstep(x,26,45)));
      h=Math.max(h<10?4:7,h*scale);w*=scale;
    }
    if(y<waterY-.04)return;
    obj.position.set(x,y-.11,z);
    obj.scale.set(w,h,w);
    obj.rotation.y=random()*6.28;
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
  for(const [offset,step,base,range] of [[1.5,1.85,3,3],[4.2,2.45,10,7],[8.7,3,15,7]]){
    for(let x=-46;x<66;x+=step){
      const a=x+random()*step*.72,h=base+random()*range;
      tree(bay,a,farBank(a)+offset+random()*2,h,h*.77);
    }
    for(let z=43;z<85;z+=step){
      const b=z+random()*step*.69,h=base+random()*range;
      tree(bay,capeX(b)+offset+random()*2,b,h,h*.8);
    }
  }
  for(const x of [.75,2.08,3.5])tree(bay,x,farBank(x)+.68,3.1+.8*Math.sin(x),3.1);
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
  const random=seeded(36407),obj=new T.Object3D();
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
      obj.rotation.y=random()*6.28;
      obj.scale.set(scale*3.4,scale*.72,scale*3.1);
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

function litter(scene,mat,stones,contacts){
  const random=seeded(8753),obj=new T.Object3D();
  const sticks=new T.InstancedMesh(new T.CylinderGeometry(.74,1,1,5,2),mat,565);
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
    obj.position.set(x,terrainHeight(x,z)+.098+(chip?-.007:.79*size),z);
    if(chip){
      obj.scale.set(size,.61*size,size*1.27);
      obj.updateMatrix();
      stones.push({matrix:obj.matrix.clone(),x,z,large:false});
    }else{
      obj.scale.set(size,.13+random()**2*(i<510?.51:.21),size);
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

function ferns(scene,mat,casters,contacts,swells,rocks){
  const random=seeded(84621),pos=[],uv=[],colors=[],idx=[];
  for(let i=0;i<9;i++){
    const angle=2.4*i,dx=Math.cos(angle),dz=Math.sin(angle);
    const h=.43+.21*random(),reach=.37+.52*(i/8),tile=i%4;
    for(let j=0;j<=5;j++){
      const t=j/5,base=pos.length/3,r=reach*t*(.54+.46*t);
      for(const side of [-1,0,1]){
        const w=side*reach*.34;
        pos.push(dx*r-dz*w,h*(1.86*t-(.65+.98*reach)*t*t)+Math.abs(w)*.24,dz*r+dx*w);
        uv.push((tile%2)*.5+.25+side*.242,(tile>>1)*.5+.015+.47*t);
        const ao=.27+.93*t;
        colors.push(1.22*ao,1.14*ao,1.05*ao);
      }
      if(j)for(const n of [base,base+1])idx.push(n-3,n-2,n,n,n-2,n+1);
    }
  }
  const g=new T.BufferGeometry();
  for(const [name,data,size] of [['position',pos,3],['uv',uv,2],['color',colors,3]])
    g.setAttribute(name,new T.Float32BufferAttribute(data,size));
  g.setIndex(idx);
  g.computeVertexNormals();
  const plants=new T.InstancedMesh(g,mat,330),obj=new T.Object3D();
  plants.name='Woodland ferns';
  plants.count=0;
  function patch(cx,cz,n,spread,scale){
    for(let i=0;i<n&&plants.count<330;i++){
      const a=random()*6.283,r=spread*Math.sqrt(random());
      const x=cx+r*Math.cos(a),z=cz+r*Math.sin(a),size=scale*(.54+.66*random());
      if(Math.abs(x)<1.94+.44*size&&Math.abs(z)<1.98+.44*size)continue;
      if(z>1.3&&(Math.abs(x-trail(z))<1.05+.79*size||z>shore(x)-2))continue;
      if(z>1.7&&z<9&&Math.abs(x+z-1.8)<.94+.53*size)continue;
      if(contacts.some(([a,b,r])=>(x-a)**2+(z-b)**2<r*r))continue;
      obj.position.set(x,terrainHeight(x,z)+.058,z);
      obj.rotation.y=random()*6.28;
      obj.scale.set(size,size*(.72+.46*random()),size);
      obj.updateMatrix();
      plants.setMatrixAt(plants.count++,obj.matrix);
    }
  }
  for(const [x,z] of [[-6,4.7],[-6.2,5.4],[-2.25,7.66],[-1.81,7.11],...rimTrees])patch(x,z,6,.78,.91);
  for(const [x,z] of [...contacts,...swells.slice(0,5),...rocks,[-2,1.65],[2,1.7],[2,-2],[-2,-2]])patch(x,z,4,.84,.62);
  patch(-1.87,6.49,7,.51,.49);
  patch(-2.47,6.85,4,.37,.36);
  for(let i=0;i<100&&plants.count<330;i++){
    const a=random()*6.283,r=8.5+15.5*random();
    patch(Math.cos(a)*r,Math.sin(a)*r,6,1.6,1.23);
  }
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
  for(const mat of [leaves,bark]){
    mat.onBeforeCompile=s=>{
      Object.assign(s.uniforms,uniforms);
      if(mat===bark)receiveSun(s,'treeP');
      else s.fragmentShader=sunShadowGLSL+s.fragmentShader;
      const varyings='varying vec3 treeP,vTreeN; varying float canopyAO;\n';
      s.vertexShader=varyings+s.vertexShader.replace('#include <project_vertex>',`
#include <project_vertex>
vec3 treeNormal=normal;
vec4 branch=vec4(transformed,1.);
canopyAO=.86+.14*smoothstep(1.,5.,position.y);
#ifdef USE_INSTANCING
  mat3 basis=mat3(instanceMatrix);
  treeNormal=basis*(treeNormal/vec3(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2])));
  branch=instanceMatrix*branch;
  canopyAO=.61+.39*smoothstep(.04,.78,position.y);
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
    const x=(i-34)*1.21+grove()*.78;
    plant(x,farBank(x)+.43+grove()*1.15,2.1+grove()*3.4,0,3.3+grove()*2.8).extra=true;
  }
  for(const [k,idx] of [1,2,6,7].entries()){
    const {trunk,crown}=geometry(T,{...ARCHETYPES[idx],trunkR:ARCHETYPES[idx].trunkR*.67,baseH:[.052,.13,.16,.086][k]},idx);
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
              tex.push((tile%2)*.5+.25+side*.233,(1-(tile>>1))*.5+.012+t*.476);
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
  for(const src of scene.children.slice(rimStart))casters.push({src});
  const anchor=trees.flatMap(batch=>batch.list).filter(t=>!t.extra&&t.h>7&&t.x>10)
    .sort((a,b)=>Math.abs(a.z-5.5)-Math.abs(b.z-5.5))[0];
  const wire=[];
  for(let i=0;i<=32;i++){
    const t=i/32;
    wire.push(new T.Vector3(2.37+(anchor.x-2.37)*t,2.26+7.4*t-5.2*t*(1-t),2.48+(anchor.z-2.48)*t));
  }
  scene.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(wire),32,.009,4),trunkMat));
  const frustum=new T.Frustum(),matrix=new T.Matrix4();
  return {trees,leaves,fernMat,stands:trees.flatMap(batch=>batch.list),light(level,dryDay){
    leaves.color.setScalar(level*.88);
    fernMat.color.setScalar(level*1.32);
    if(dryDay>0)fernMat.color.setRGB(level*(1.32-.28*dryDay),level*(1.32-.40*dryDay),level*(1.32-.14*dryDay));
  },cull(cam){
    // A reflected camera has an oblique clip plane, not a rectangular far face.
    const limit=cam.projectionMatrix.elements[6]===0?southLimit(cam):Infinity;
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));
    for(const {crowns,trunks,list,distant} of trees){
      if(distant&&limit<34){crowns.count=trunks.count=0;continue}
      let n=0;
      for(const tree of list)if(tree.bounds.min.z<=limit&&frustum.intersectsBox(tree.bounds)){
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
  const probe=new T.Vector3();
  const wood=new T.CylinderGeometry(.79,1,1,13,5);
  const bark=wood.attributes.position;
  for(let i=0;i<bark.count;i++){
    const a=Math.atan2(bark.getZ(i),bark.getX(i));
    const flutes=1+Math.pow(.5-bark.getY(i),4)*(.29+.21*Math.cos(5*a));
    bark.setXYZ(i,bark.getX(i)*flutes,bark.getY(i)+.029*Math.cos(7*a),bark.getZ(i)*flutes);
  }
  wood.computeVertexNormals();
  const stones=[],obj=new T.Object3D();
  const mat=new T.MeshStandardMaterial({color:0xbba48c,roughness:.63,envMap:env,envMapIntensity:.085});
  mat.customProgramCacheKey=()=>'yard-debris';
  mat.onBeforeCompile=s=>{
    receiveSun(s,'worldP');
    s.uniforms.barkScan=uniforms.uWoodScan;
    s.uniforms.debris={value:ground};
    s.uniforms.rain=uniforms.rain;
    s.vertexShader='varying vec3 localP,worldP; varying float woodType; uniform float uSunEnabled;\n'+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
localP=position;
woodType=length(instanceMatrix[0].xyz)<.03?2.:gl_InstanceID<4?0.:1.;
// Bend in the horizontal plane and taper toward the broken tip.
if(length(instanceMatrix[0].xyz)<.03){
  float seed=float(gl_InstanceID)*7.31;
  float t=position.y+.5;
  transformed.xz*=1.-.39*t;
  transformed.z+=sin(seed)*3.7*(t*t-t)+.55*sin(5.*t+seed);
}
// Preserve the original lantern lookup on bent twigs outside clear daylight.
worldP=(modelMatrix*instanceMatrix*vec4(uSunEnabled>.5?transformed:position,1.)).xyz;
`);
    Object.assign(s.uniforms,uniforms);
    s.fragmentShader=porchGLSL+'varying vec3 localP,worldP; varying float woodType; uniform sampler2D debris,barkScan; uniform float rain,uDaylight;\n'+s.fragmentShader.replace('#include <lights_fragment_end>','#include <lights_fragment_end>\n'+porchDirect('worldP')).replace('#include <map_fragment>',`
vec3 lichen=texture2D(debris,localP.xz*.29+vec2(localP.y*.28)).rgb;
float moss=smoothstep(.05,.32,lichen.g+.11*localP.y);
float day=(1.-rain)*smoothstep(.45,.85,uDaylight);
vec3 wood=diffuseColor.rgb;
diffuseColor.rgb*=mix(vec3(.31,.28,.27),vec3(.29,.33,.16),moss)*(.39+lichen*5.3);
if(woodType<1.5&&day>0.){
  vec3 n=inverseTransformDirection(normalize(vNormal),viewMatrix);
  float a=atan(localP.z,localP.x+.0001);
  vec2 grain=vec2(a*.63662,localP.y*(woodType<.5?.48:2.1));
  float grooves=texture2D(barkScan,grain).r;
  float flute=.56+.44*sin(44.*a+localP.y*5.+grooves*31.+lichen.r*23.);
  vec3 bark=wood*vec3(.32,.29,.27)*clamp(.14+grooves*7.+lichen.r*1.7,.17,2.)*(.50+flute);
  float edge=woodType<.5?.19-localP.y-.13*flute:n.y-.37;
  float cap=smoothstep(.04,.42,edge+lichen.g*1.74+grooves*.54-.18);
  vec3 growth=vec3(.098,.136,.026)*(.21+lichen.g*6.8+grooves*1.2);
  if(woodType>.5){
    vec2 patchUV=worldP.xz+worldP.y*vec2(.58,.91);
    float fleck=texture2D(debris,patchUV*2.73).g;
    float tuft=texture2D(debris,patchUV*.69+fleck*.37).r;
    float spread=.25*sin(9.*patchUV.x+13.*patchUV.y+fleck*9.)+.19*cos(17.*patchUV.y+tuft*22.);
    cap=smoothstep(.69,1.13,n.y+spread+1.7*tuft+.95*fleck-.19);
    growth=vec3(.14,.21,.07)*clamp(.068+fleck*1.73+tuft*.62,.09,.55);
  }
  vec3 aged=mix(bark,growth,cap);
  aged*=.55+5.2*texture2D(debris,worldP.xz*1.7+worldP.y*.78).r;
  if(woodType<.5&&localP.y>.44&&n.y>.6){
    float ring=length(localP.xz)+.16*lichen.r;
    float split=smoothstep(.0,.09,abs(sin(4.*a+ring*.7))+.38*max(0.,.58-ring));
    aged=vec3(.34,.264,.17)*(.73+.13*sin(ring*73.)+1.6*lichen.g)*(.24+.76*split);
}
diffuseColor.rgb=mix(diffuseColor.rgb,aged,day);
}
diffuseColor.rgb=mix(diffuseColor.rgb,dot(diffuseColor.rgb,vec3(.3,.6,.1))*vec3(.58,.60,.62),rain*.85);
diffuseColor.rgb*=mix(smoothstep(-.56,.47,localP.y)*.65+.35,1.21,day);
`);
  };
  const batch=new T.InstancedMesh(wood,mat,94);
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
          obj.scale.set(.21,.41+.23*rand(),.21);
          batch.setColorAt(i,new T.Color(.72,.72,.72));
        }else{
          const log=i<9;
          if(i===4){x=3.3;z=2.61;obj.rotation.y=.71}
          if(i>=9&&i<22){x=-2.1-rand()*2;z=6.4+rand()*1.3}
          obj.rotation.z=Math.PI/2;
          obj.scale.setScalar(log?.17:.009+.0017*Math.sin(i*4.3));
          obj.scale.y=log?2.35:.14+.45*rand();
          batch.setColorAt(i,new T.Color().setScalar(log?.53:.49+.11*Math.sin(i*2.1)));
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
      const lift=i<4?obj.scale.y*.44:i<9?obj.scale.x*.65:.01+obj.scale.x*.46;
      obj.position.set(x,.088+terrainHeight(x,z)+(isWood?lift:0),z);
      obj.updateMatrix();
      if(isWood)batch.setMatrixAt(i,obj.matrix);
      else stones.push({matrix:obj.matrix.clone(),large:i%6===0,x,z});
      if(isWood&&i<9){
        contacts.push([x,z,i>=4?.42:obj.scale.x]);
        if(i>=4)for(let k=-4;k<=4;k++){
          probe.set(0,k*.125,0).applyMatrix4(obj.matrix);
          logObstacles.push([probe.x,probe.z,.30]);
        }
      }
    }
  }
  casters.push({src:batch,count:9});
  scene.add(batch);
  litter(scene,mat,stones,contacts);
  return {contacts,swells,logObstacles,stones};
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
    }`,
    fragmentShader:`varying vec3 direction;
    uniform sampler2D cloudNoise;
    uniform float time,rain,uClear,uDaylight,dusk,nightClear;
    uniform vec3 horizon,sunDir,sunColor;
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
        float h=max(d.y,0.),mu=clamp(dot(d,sunDir),0.,1.);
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
          float disc=1.-smoothstep(.010,.012,length(d-sunDir));
          col+=nightClear*vec3(.65,.79,1.)*(.22*sparkle*smoothstep(.07,.31,h)
            +1.7*disc+.027*pow(mu,48.)+.16*pow(mu,880.))*(1.-cloudCover);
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

function mirror(scene,uniforms,floor,rain,trees,water){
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
    if(!isLake)trees.cull(camera);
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
    trees.cull(eye);
    try{
      renderer.setRenderTarget(target);
      renderer.render(scene,eye);
    }finally{
      surface.visible=true;
      rain.visible=wet;
      trees.cull(camera);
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

export function yard(scene,[ground,norm,surface,atlas,,fern,riverbed],env,lights,dock,haloMap){
  // Independent seed preserves the framing sprays and debris layout.
  const rand=seeded(1374250195);
  const first=scene.children.length;
  ground.colorSpace=T.SRGBColorSpace;
  ground.wrapS=ground.wrapT=T.RepeatWrapping;
  ground.anisotropy=12;

  const uniforms={
    time:{value:0},rain:{value:0},mirrorOn:{value:0},
    mirrorMap:{value:null},reflection:{value:new T.Matrix4()},horizon:{value:new T.Color()},
    ...lights
  };
  const obstacles=[],casters=[];
  const trees=forest(scene,rand,ground,atlas,fern,uniforms,obstacles,casters);
  // Keep state 402941543 here so the rest of the shared stream stays stable.
  const {contacts,swells,logObstacles,stones}=debris(scene,rand,ground,env,uniforms,casters);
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
  // Match the last column of the nonuniform grid exactly along the shared seam.
  const extensionStart=173; // Begin below the transition to the eastern spit.
  const extension=new T.PlaneGeometry(33,1,22,304-extensionStart).rotateX(-Math.PI/2);
  const ep=extension.attributes.position;
  for(let i=0;i<ep.count;i++){
    const x=ep.getX(i)+71.5,z=pos.getZ((extensionStart+Math.floor(i/23))*177);
    ep.setXYZ(i,x,woodlandHeight(x,z),z);
  }
  for(const [name,value] of Object.entries({contact:1,track:0,skyAccess:.63,mossHeight:0}))
    extension.setAttribute(name,new T.BufferAttribute(new Float32Array(ep.count).fill(value),1));
  extension.computeVertexNormals();
  const headland=new T.Mesh(extension,soil);
  headland.name='East ridge';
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
vec3 humus=moss;
vec2 detail=textureGrad(soilData,soilUV,dx,dy).rg;
vec2 relief=textureGrad(soilNormal,soilUV,dx,dy).rg*2.-1.;
vec3 mulch=texture2D(map,p.yx*.067).rgb;
vec3 grit=textureGrad(map,alt,mx,my).rgb;
relief+=.34*(textureGrad(soilNormal,alt,mx,my).gr*2.-1.);
float path=1.-smoothstep(.61,1.85,min(abs(p.x+.35*sin(p.y*1.29)),abs(p.x+p.y-1.8)*.72+max(0.,1.9-p.y)));
float south=smoothstep(7.,16.,p.y);
float wear=abs(p.x-centerX+.11*sin(p.y*2.3)+.09*sin(p.x*4.1)+.36*(detail.x-.5));
path=mix(path,1.-smoothstep(.54,1.45,wear),south);
float shade=smoothstep(1.81,2.72,max(abs(p.x),abs(p.y)));
vec2 q=p+sin(p.yx*3.)*.118+mulch.rg*.36;
float depth=sin(q.x*2.1)+cos(q.y*2.8)+sin(q.x+q.y*4.)*.55+sin(q.x*11.+q.y*9.)*.19+cos(q.y*24.)*.08;
float stream=abs(.75*p.x+.67*(p.y-1.98)+.11*sin(p.y*6.));
float basin=.48-stream+.28*depth+2.4*(.49-detail.x)+.64*(grit.g-.11);
float pool=smoothstep(-.028,.028,max(basin,depth*.41-.46-detail.x*.30))*rain*shade;
float cover=max(smoothstep(.001,.037,rise*(.63+detail.x+grit.g)),
  (1.-path)*smoothstep(.16,.34,mulch.g+grit.r*.45+.07*depth));
pool*=1.-smoothstep(.0,.009,rise);
cover=max(cover,south*(1.-path)*smoothstep(.13,.48,detail.x+mulch.g+.07*depth));
pool*=1.-smoothstep(8.8,11.,p.y);
vec2 mossUV=scan(st,1.);
moss=mix(moss,textureGrad(map,mossUV,dx,dy).rgb*vec3(1.22,1.18,.98),cover);
relief=mix(relief,textureGrad(soilNormal,mossUV,dx,dy).rg*2.-1.,cover);
float loam=dot(moss,vec3(.32,.53,.15));
diffuseColor.rgb=mix(moss,loam*vec3(.85,.87,.98),(.43+.13*path)*(1.-.52*cover))*(.74+mulch*2.1)*(.86+grit*2.);
diffuseColor.rgb*=mix(.09,1.27,shade)*(1.-.23*rain-.6*pool);
float dryDay=(1.-rain)*uDaylight;
diffuseColor.rgb*=mix(vec3(1.),mix(vec3(1.44,1.40,1.14),vec3(.75,.85,.91),dryDay),cover);
diffuseColor.rgb*=mix(vec3(1.),mix(vec3(.30,.37,.34),vec3(.71,.63,.56),path),south);
float groundDay = (1. - rain) * smoothstep(.45, .85, uDaylight);
if(groundDay>0.){
  float macro=clamp(.75+1.4*mulch.g+.04*depth,.72,1.18);
  vec3 needles=textureGrad(map,scan(st*1.31+.26,0.),dx*1.31,dy*1.31).rgb;
  vec3 litter=humus*vec3(.575,.522,.473)*macro*(.86+.18*path);
  litter*=clamp(.27+5.8*needles.r+grit.r*1.6,.39,2.4);
  litter*=clamp(.63+.62*detail.x+.20*depth,.36,1.53);
  vec3 forestMoss=moss*vec3(.735,.747,.645)*max(.32,.46+4.6*grit.g+.36*depth);
  float skirt=smoothstep(2.2,5.1,length(p))*(1.-.83*path);
  float mottling=smoothstep(.085,.39,detail.x*.52+mulch.g+.25*depth+.12*grit.g);
  forestMoss*=mix(1.,1.12,south);
  float green=max(cover,mottling*skirt);
  forestMoss=max(forestMoss,vec3(.039,.053,.031)*mottling);
  forestMoss=mix(forestMoss,vec3(.051,.056,.035)*(.24+5.4*needles.g),south*(1.-path)*.47);
  green*=1.-.72*south*smoothstep(.06,.69,.39-.29*depth+mulch.r-grit.g);
  relief*=1.+.43*groundDay*(1.-cover*.73);
  litter*=mix(vec3(1.),vec3(1.025,1.,.993)*clamp(.58+4.2*needles.r,.58,1.8),uClear);
  vec3 dryEarth=mix(litter,forestMoss,green)*mix(.10,1.,shade);
  dryEarth*=mix(1.,.52+.48*access,south);
  dryEarth=mix(dryEarth,forestMoss*.54,smoothstep(55.,64.,p.y));
  dryEarth*=mix(vec3(1.),mix(vec3(.84,.87,.82),vec3(.85,.82,.74),path),south);
  diffuseColor.rgb=mix(diffuseColor.rgb,dryEarth,groundDay);
}
relief*=1.+.63*cover;
float bump=loam+grit.g*.52+mulch.y*.32;
`).replace('#include <metalnessmap_fragment>',`
#include <metalnessmap_fragment>
roughnessFactor=mix(.42+detail.y*.52-rain*.32+.19*cover,.12,pool);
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
outgoingLight*=mix(vec3(1.),mix(vec3(1.08,1.02,.84),vec3(.92,.91,.88),dryMoss),cover);
outgoingLight+=vec3(1.,.43,.15)*doorSpill(earth)*(.09+loam*1.5);
outgoingLight*=mix(.09,1.,ao)*mix(.36,1.,shade);
outgoingLight*=1.-(.62-.58*groundDay)*smoothstep(22.,26.,p.y);
if(mirrorOn>.5 && pool>.001){
  vec4 projected=reflection*vec4(earth,1.);
  vec2 uv=.5+.5*projected.xy/projected.w;
  vec2 ripple=sin(p*vec2(97.,77.)+time*3.+cos(p.yx*31.+time*2.));
  vec2 cell=fract(p*3.)-.5;
  float age=fract(time*1.47+dot(floor(p*3.),vec2(.47,.69)));
  float wave=length(cell)-age*.42;
  uv+=ripple*.00065+slope.xy*.0012+cell*.011*cos(95.*wave)*exp(-abs(wave)*31.)*(1.-age);
  float border=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
  vec3 mirrorColor=texture2D(mirrorMap,uv).rgb;
  float facing=viewRay.y;
  float fresnel=.042+.958*pow(1.-clamp(facing,0.,1.),5.);
  outgoingLight=mix(outgoingLight,mirrorColor*vec3(1.18,1.13,1.09),pool*sqrt(fresnel)*smoothstep(0.,.045,border));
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
    uniforms:{time:uniforms.time,uColor:{value:new T.Color(1,1,1)}},
    vertexShader:`uniform float time;
    attribute float eave;
    attribute vec2 corner;
    varying vec2 vUv;
    varying float thread;
    void main(){
      thread=eave;
      vUv=corner;
      float offset=mod(position.y-time*mix(6.1,3.7,eave),mix(12.,2.14,eave));
      float x=position.x-offset*.065*(1.-eave);
      float z=position.z-eave*modelMatrix[3].z;
      float dropLen=mix(.19,.29,eave);
      vec3 head=vec3(x,offset,z);
      if(max(abs(x),abs(z+modelMatrix[3].z))<2.57)head.y-=15.;
      vec3 dir=normalize(vec3(.011*(1.-eave),-dropLen,0.));
      vec3 worldPos=(modelMatrix*vec4(head+dir*(corner.y*dropLen),1.)).xyz;
      vec3 viewDir=normalize(cameraPosition-worldPos);
      vec3 right=cross(viewDir,dir);
      float rLen=length(right);
      right=rLen>.0001?right/rLen:vec3(1.,0.,0.);
      float dist=length(cameraPosition-worldPos);
      float halfW=max(.0024,dist*.00145);
      worldPos+=right*(corner.x*halfW);
      gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
    }`,
    fragmentShader:`uniform vec3 uColor;
    varying vec2 vUv;
    varying float thread;
    void main(){
      float across=exp(-vUv.x*vUv.x*3.6);
      float along=smoothstep(0.,.18,vUv.y)*(1.-smoothstep(.18,1.,vUv.y));
      float alpha=across*along*.44*mix(1.,.55,thread);
      if(alpha<.004)discard;
      gl_FragColor=vec4(uColor*mix(1.,.32,thread),alpha);
    }`
  }));
  scene.add(streaks);
  const bank=buildDock(scene,dock,env,uniforms,obstacles,haloMap,casters,stones);
  // Bake broad contact shade into the existing terrain attribute.
  for(const [cx,cz,r] of obstacles){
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
  // Register remaining yard tree trunks, rim trees, stumps, and full-length fallen
  // logs for solid collision after terrain contact AO baking so ground shading stays invariant.
  for(const {x,z,h} of trees.stands)if(z<=9&&Math.hypot(x,z)<29&&Math.hypot(x,z)>3.2)obstacles.push([x,z,.16+h*.009]);
  for(const [x,z] of rimTrees)obstacles.push([x,z,.32]);
  for(let i=0;i<Math.min(4,contacts.length);i++){
    const [cx,cz,r]=contacts[i];
    obstacles.push([cx,cz,Math.max(.30,r*1.4)]);
  }
  for(const o of logObstacles)obstacles.push(o);
  const bankBounds=new T.Box3().setFromObject(bank);
  const water=lake(scene,uniforms,rainMist);
  const lakeMirror=mirror(scene,water.material.uniforms,floor,streaks,trees,water);
  const extent=new T.Box3(new T.Vector3(-54,waterY-.01,24),new T.Vector3(88,waterY+.01,88));
  const yardNodes=scene.children.slice(first);
  const opening=new T.Box3(new T.Vector3(-.68,.08,1.66),new T.Vector3(.68,2.28,2.25));
  const frustum=new T.Frustum(),proj=new T.Matrix4();
  const drawMirror=mirror(scene,uniforms,floor,streaks,trees);
  let visible=true;
  function reflect(renderer,camera){
    // An opaque shell encloses the ground floor except for the door.
    // Be conservative at the threshold or outside the enclosed volume.
    camera.updateMatrixWorld();
    const p=camera.position;
    const inside=p.y<2.13&&Math.max(Math.abs(p.x),Math.abs(p.z))<1.58;
    const next=!inside||frustum.setFromProjectionMatrix(proj.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)).intersectsBox(opening);
    if(next!==visible){
      visible=next;
      for(const node of yardNodes)node.visible=visible;
    }
    streaks.visible=visible&&!!uniforms.rain.value;
    streaks.position.z=Math.max(0,p.z-10);
    if(visible)frustum.setFromProjectionMatrix(proj.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const limit=visible?southLimit(camera):-Infinity;
    headland.visible=!inside&&limit>39;
    bank.visible=!inside&&limit>=bankBounds.min.z&&frustum.intersectsBox(bankBounds);
    water.visible=!inside&&limit>=extent.min.z&&frustum.intersectsBox(extent);
    plane.setDrawRange(0,limit<trailStart?152*176*6:Infinity);
    if(!visible){uniforms.mirrorOn.value=water.material.uniforms.mirrorOn.value=0;return}
    drawMirror(renderer,camera);
    if(water.visible&&p.z>=mirrorBoundary)lakeMirror(renderer,camera);
    else water.material.uniforms.mirrorOn.value=0;
  }
  return {obstacles,casters,forest:trees.trees,mirrorOn:uniforms.mirrorOn,reflect,update(t,wet,ibl,color,daylight,far){
    selectDome(far);
    uniforms.time.value=t;
    uniforms.rain.value=wet;

    uniforms.horizon.value.copy(color);
    const dryDay=(1-wet)*T.MathUtils.smoothstep(daylight,.45,.85);
    trees.light(ibl,dryDay);
    bank.userData.light(ibl,daylight);
    streaks.material.uniforms.uColor.value.copy(color).multiplyScalar(1.76);
    soil.envMapIntensity=ibl*(1.+.46*wet);
  }};
}
