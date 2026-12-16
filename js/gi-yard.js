import * as T from 'three';
import {porchGLSL,porchDirect} from './gi-shader.js';

import {trail,shore,farBank,terrainHeight,waterY} from './gi-shore.js';
import {buildDock,lake} from './gi-dock.js';

import { seeded, geometry, ARCHETYPES } from './spruce-mesh.js';

const mirrorBoundary=11.5;
const rimTrees=[[-6.48,4.06,1],[-1.74,9.24,-1]];

function boughs(random,tiers){
  const pos=[],uv=[],indices=[],colors=[];
  for(let i=0;i<tiers;i++){
    const h=.19+.79*i/(tiers-1), n=Math.round(7-3*h);
    const phase=i*2.39996+random();
    for(let j=0;j<n;j++){
      if(random()<.055)continue;
      const a=phase+6.283*(j+.44*random())/n;
      const span=.305*Math.pow(1-h,.72)*(.75+.48*random());
      for(let layer=0;layer<(tiers===12?1:2);layer++){
        const tile=h>.82?3:Math.floor(random()*3);
        const yaw=a+layer*.29, dx=Math.cos(yaw),dz=Math.sin(yaw);
        const tilt=layer?.52:-.37, first=pos.length/3;
        const len=span*(1-.19*layer);
        const lift=-.26+.72*h+.15*(random()-.5);
        for(let k=0;k<3;k++){
          const t=k/2, r=t*len;
          const y=h+.028*Math.sin(a*21.)+len*(lift*t-.21*Math.sin(t*2.88)+.04*t*t);
          for(const side of [-1,1]){
            const w=side*.35*len*(1-.16*t*t);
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

function forest(scene,rand,ground,atlas,uniforms,obstacles){
  atlas.colorSpace=T.SRGBColorSpace;
  atlas.anisotropy=4;
  const leaves=new T.MeshBasicMaterial({map:atlas,vertexColors:true,side:T.DoubleSide,alphaTest:.345});
  const trunkMat=new T.MeshLambertMaterial({color:0x8d7965,map:ground,emissive:0x060709});
  const bark=trunkMat.clone();
  bark.vertexColors=true;
  for(const mat of [leaves,bark]){
    mat.onBeforeCompile=s=>{
      Object.assign(s.uniforms,uniforms);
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
  ${mat===leaves?`
  vec3 N=normalize(vTreeN);
  float front=max(0.,dot(N,sunDir));
  float through=pow(max(0.,dot(normalize(treeP-cameraPosition),sunDir)),4.);
  vec3 hemi=mix(vec3(.55,.66,.72),vec3(.98,1.06,1.14),.5+.5*N.y);
  float key=uClear*(.88*uDaylight+.80*dusk+.66*nightClear);
  vec3 needles=hemi*(1.-.27*uClear)+sunColor*key*(front+.29*through);
  gl_FragColor.rgb*=needles*canopyAO*mix(1.,.67,forestLight);
  `:`
  gl_FragColor.rgb*=mix(1.,1.24,forestLight);
  `}
  vec3 lit=gl_FragColor.rgb;
  #include <fog_fragment>
  if(rain>.5)gl_FragColor.rgb=stormAir(lit,treeP,vFogDepth,fogColor*vec3(.73,.77,.79));
#endif`);
    };
  }
  const stem=new T.CylinderGeometry(.002,.016,1,8).translate(0,.5,0);
  const trees=[],obj=new T.Object3D(),random=seeded(341);
  const stands=[[],[],[],[]],placed=[];
  function plant(x,z,h,k,w){
    obj.position.set(x,terrainHeight(x,z)+.04,z);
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
    const list=stands[k].filter(t=>Math.hypot(t.x+1.74,t.z-9.24)>4.5&&Math.hypot(t.x+6.48,t.z-4.06)>4.5).sort((a,b)=>a.x*a.x+a.z*a.z-b.x*b.x-b.z*b.z);
    const crowns=new T.InstancedMesh(crown,leaves,list.length);
    for(const {x,z,h} of list)if(z>9&&z<27)obstacles.push([x,z,.16+h*.009]);
    const trunks=new T.InstancedMesh(trunk,bark,list.length);
    crowns.renderOrder=5;
    trees.push({crowns,trunks,list});
    crowns.frustumCulled=trunks.frustumCulled=false;
    scene.add(crowns,trunks);
  }
  // Overhanging lateral limbs rooted on the two rim trees.
  const branches=[],tex=[],shades=[],faces=[];
  for(const [x,z,sign] of rimTrees){
    const trunk=new T.Mesh(stem,trunkMat);
    trunk.position.set(x,0,z);
    trunk.scale.set(12,14,12);
    scene.add(trunk);
    const crown=new T.Mesh(boughs(rand,17),leaves);
    crown.position.set(x,3.1,z);
    crown.scale.set(8,12,8);
    scene.add(crown);
    const start=new T.Vector3(x,3.23,z);
    const end=start.clone().add(new T.Vector3(.67,-.19*sign,.74).multiplyScalar(sign*2.94));
    const curve=new T.QuadraticBezierCurve3(start,start.clone().lerp(end,.55).add(new T.Vector3(.09,-.33,-.07)),end);
    const limb=new T.TubeGeometry(curve,10,.055,7,false);
    const lp=limb.attributes.position,point=new T.Vector3();
    for(let i=0;i<lp.count;i++){
      const t=limb.attributes.uv.getX(i);
      point.fromBufferAttribute(lp,i).lerp(curve.getPointAt(t),.84*t);
      lp.setXYZ(i,point.x,point.y,point.z);
    }
    scene.add(new T.Mesh(limb,trunkMat));
    for(let j=0;j<28;j++){
      const root=curve.getPointAt(j/28);
      const yaw=.835+(j%2?1:-1)*(.24+1.16*rand());
      const span=(.61+.65*rand())*(1-j*.023);
      // Preserve the layout seed used by the yard debris and rain.
      for(let layer=0;layer<2;layer++){
        const a=yaw+layer*.34,length=span*(1-.31*layer);
        const tile=(j+layer)%4;
        const first=branches.length/3;
        for(let k=0;k<=4;k++){
          const t=k/4,r=t*length*sign;
          for(const side of [-1,1]){
            const w=side*length*.39;
            const y=root.y-length*(.21*t+.15*Math.sin(Math.PI*t))+w*(layer?-.45:.56);
            branches.push(root.x+r*Math.cos(a)-w*Math.sin(a),y,root.z+r*Math.sin(a)+w*Math.cos(a));
            tex.push((tile%2)*.5+.25+side*.233,(1-(tile>>1))*.5+.016+t*.468);
            const value=(.52+.48*t)*(layer?.74:1.);
            shades.push(.24*value,.43*value,.27*value);
          }
          const b=first+2*k;
          if(k)faces.push(b-2,b-1,b,b,b-1,b+1);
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
  const anchor=trees.flatMap(batch=>batch.list).filter(t=>!t.extra&&t.h>7&&t.x>10)
    .sort((a,b)=>Math.abs(a.z-5.5)-Math.abs(b.z-5.5))[0];
  const wire=[];
  for(let i=0;i<=32;i++){
    const t=i/32;
    wire.push(new T.Vector3(2.37+(anchor.x-2.37)*t,2.26+7.4*t-5.2*t*(1-t),2.48+(anchor.z-2.48)*t));
  }
  scene.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(wire),32,.009,4),trunkMat));
  const frustum=new T.Frustum(),matrix=new T.Matrix4();
  return {stands:trees.flatMap(batch=>batch.list),light(level){
    leaves.color.setScalar(level*.88);
  },cull(cam){
    // A reflected camera has an oblique clip plane, not a rectangular far face.
    const limit=cam.projectionMatrix.elements[6]===0?southLimit(cam):Infinity;
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));
    for(const {crowns,trunks,list} of trees){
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

function debris(scene,rand,ground,env,uniforms){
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
  const rock=new T.IcosahedronGeometry(1,1);
  const rp=rock.attributes.position;
  for(let i=0;i<rp.count;i++){
    const x=rp.getX(i),y=rp.getY(i),z=rp.getZ(i);
    const r=1+.135*Math.sin(6*x+3*y)*Math.cos(5*z-2*x)+.062*Math.cos(7*y+4*z);
    rp.setXYZ(i,r*x+.11*y,r*Math.min(.84+.17*x,y)*1.24,r*z-.09*x);
  }
  rock.computeVertexNormals();
  const obj=new T.Object3D();
  for(const [g,count,shade] of [[wood,94,0xbba48c],[rock,193,0xb8b59b]]){
    const isWood=g===wood;
    const mat=new T.MeshStandardMaterial({color:shade,roughness:isWood?.63:.74,envMap:env,envMapIntensity:isWood?.085:.155});
    mat.customProgramCacheKey=()=>'yard-debris';
    mat.onBeforeCompile=s=>{
      s.uniforms.woodBatch={value:+isWood};
      s.uniforms.debris={value:ground};
      s.uniforms.rain=uniforms.rain;
      s.vertexShader='varying vec3 localP,worldP;\n'+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
localP=position;
worldP=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
// Bend in the horizontal plane and taper toward the broken tip.
if(length(instanceMatrix[0].xyz)<.03){
  float seed=float(gl_InstanceID)*7.31;
  float t=position.y+.5;
  transformed.xz*=1.-.39*t;
  transformed.z+=sin(seed)*3.7*(t*t-t)+.55*sin(5.*t+seed);
}
`);
      Object.assign(s.uniforms,uniforms);
      s.fragmentShader=porchGLSL+'varying vec3 localP,worldP; uniform sampler2D debris; uniform float rain,woodBatch;\n'+s.fragmentShader.replace('#include <lights_fragment_end>','#include <lights_fragment_end>\n'+porchDirect('worldP')).replace('#include <map_fragment>',`
vec3 lichen=texture2D(debris,localP.xz*.29+vec2(localP.y*.28)).rgb;
float moss=smoothstep(.05,.32,lichen.g+.11*localP.y);
diffuseColor.rgb*=woodBatch>.5
  ?mix(vec3(.31,.28,.27),vec3(.29,.33,.16),moss)*(.39+lichen*5.3)
  :mix(vec3(.52,.52,.56),vec3(.38,.43,.36),moss*.43)*(.66+lichen*3.2);
diffuseColor.rgb=mix(diffuseColor.rgb,dot(diffuseColor.rgb,vec3(.3,.6,.1))*vec3(.43,.74,1.05),rain*.9);
diffuseColor.rgb*=smoothstep(-.56,.47,localP.y)*.65+.35;
`);
    };
    const batch=new T.InstancedMesh(g,mat,count);
    for(let i=0;i<count;i++){
      const a=rand()*6.28,r=3.6+rand()*14;
      let x=r*Math.sin(a),z=r*Math.cos(a);
      if(Math.abs(x)<1.55)x+=Math.sign(x)*1.65;
      // Keep both the flagstones and the diagonal foot trail clear.
      if(Math.abs(x+z-1.8)<2.2&&z>2)x-=2.7;
      const size=.025+.132*rand();
      obj.rotation.set(0,rand()*6.28,0);
      if(g===wood){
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
        obj.scale.set(size*1.45,size*.49,size);
        if(i%6===0)obj.scale.multiply(new T.Vector3(2.6,1.3,2.4));
        if(i<11){
          x=-3.88-rand()*2.45;
          z=4.14+rand()*1.18;
          // Preserve the seeded layout, but sculpt these into the mud mesh.
          swells.push([x,z,.28+rand()*.41,.075+rand()*.115,.36+rand()*.32,obj.rotation.y]);
          continue;
        }
        batch.setColorAt(i-11,new T.Color(i%3?0xb4b5b6:0x8b8986));
      }
      const lift=i<4?obj.scale.y*.44:i<9?obj.scale.x*.65:.01+obj.scale.x*.46;
      obj.position.set(x,.088+terrainHeight(x,z)+(isWood?lift:0),z);
      obj.updateMatrix();
      batch.setMatrixAt(isWood?i:i-11,obj.matrix);
      if(isWood&&i<9){
        contacts.push([x,z,i>=4?.42:obj.scale.x]);
        if(i>=4)for(let k=-4;k<=4;k++){
          probe.set(0,k*.125,0).applyMatrix4(obj.matrix);
          logObstacles.push([probe.x,probe.z,.30]);
        }
      }
    }
    if(!isWood)batch.count-=swells.length;
    scene.add(batch);
  }
  return {contacts,swells,logObstacles};
}
function cloudDome(scene,rand,uniforms){
  const data=new Uint8Array(256*256);
  for(let i=0;i<data.length;i++)data[i]=255*rand();
  const noise=new T.DataTexture(data,256,256,T.RedFormat);
  noise.wrapS=noise.wrapT=T.RepeatWrapping;
  noise.minFilter=noise.magFilter=T.LinearFilter;
  noise.needsUpdate=true;
  uniforms.cloudNoise={value:noise};
  const sky=new T.Mesh(new T.SphereGeometry(67,32,16),new T.ShaderMaterial({
    uniforms,
    side:T.BackSide,depthWrite:false,
    vertexShader:`varying vec3 direction;
    void main(){
      direction=position;
      gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+position,1.);
    }`,
    fragmentShader:`varying vec3 direction;
    uniform sampler2D cloudNoise;
    uniform float time,rain,uClear,dusk,nightClear;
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
        col=mix(col,wisps,cloudCover*(.35+.39*nightClear)*smoothstep(.03,.28,h));
        col=mix(horizon,col,smoothstep(-.016,.034,d.y));
      }
      gl_FragColor=vec4(col,1.);
    }`
  }));
  sky.frustumCulled=false;
  sky.renderOrder=100;
  scene.add(sky);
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
    if(isLake)trees.cull(eye);
    try{
      renderer.setRenderTarget(target);
      renderer.render(scene,eye);
    }finally{
      surface.visible=true;
      rain.visible=wet;
      if(isLake)trees.cull(camera);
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

export function yard(scene,[ground,norm,surface,atlas],env,lights,dock,haloMap){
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
  const obstacles=[];
  const trees=forest(scene,rand,ground,atlas,uniforms,obstacles);
  const {contacts,swells,logObstacles}=debris(scene,rand,ground,env,uniforms);
  cloudDome(scene,rand,uniforms);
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
    pos.setXYZ(i,x,terrainHeight(x,z)+rise,z);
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
  floor.renderOrder=3;
  scene.add(floor);
  soil.onBeforeCompile=s=>{
    Object.assign(s.uniforms,uniforms);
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
float sunLight=treeLight;
if(uClear*uDaylight>0.)sunLight*=1.-.91*cabinShade(earth)*smoothstep(.0,.22,uDaylight);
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
outgoingLight*=mix(vec3(1.),vec3(1.08,1.02,.84),cover);
outgoingLight+=vec3(1.,.43,.15)*doorSpill(earth)*(.09+loam*1.5);
outgoingLight*=mix(.09,1.,ao)*mix(.36,1.,shade);
outgoingLight*=1.-.62*smoothstep(22.,26.,p.y);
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
  const drops=[],speed=[];
  for(let i=0;i<7578;i++){
    const eave=i>=7560;
    const x=eave?(i%2?2.61:-2.61):rand()*56-28;
    const z=eave?rand()*5.16-2.58:rand()*56-28;
    const y=rand()*(eave?2.14:12);
    drops.push(x,y,z,x,y,z);
    speed.push(+eave,+eave);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(drops,3));
  g.setAttribute('eave',new T.Float32BufferAttribute(speed,1));
  const streaks=new T.LineSegments(g,new T.LineBasicMaterial({transparent:true,opacity:.41,depthWrite:false}));
  streaks.material.onBeforeCompile=s=>{
    s.uniforms.time=uniforms.time;
    s.vertexShader='uniform float time; attribute float eave; varying float thread;\n'+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
thread=eave;
float tail=float(gl_VertexID%2);
float offset=mod(position.y-time*mix(6.1,3.7,eave),mix(12.,2.14,eave));
float x=position.x-offset*.065*(1.-eave);
transformed.x=x+tail*.011*(1.-eave);
transformed.y=offset-tail*mix(.17,.29,eave);
transformed.z-=eave*modelMatrix[3].z;
if(max(abs(x),abs(transformed.z+modelMatrix[3].z))<2.57)transformed.y-=15.;
`);
    s.fragmentShader='varying float thread;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
diffuseColor.rgb*=mix(1.,.25,thread);
diffuseColor.a*=mix(1.,.49,thread);
#include <opaque_fragment>
`);
  };
  scene.add(streaks);
  const bank=buildDock(scene,dock,env,uniforms,obstacles,haloMap);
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
  const extent=new T.Box3(new T.Vector3(-54,waterY-.01,24),new T.Vector3(54,waterY+.01,85));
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
    bank.visible=!inside&&limit>=bankBounds.min.z&&frustum.intersectsBox(bankBounds);
    water.visible=!inside&&limit>=extent.min.z&&frustum.intersectsBox(extent);
    plane.setDrawRange(0,limit<trailStart?152*176*6:Infinity);
    if(!visible){uniforms.mirrorOn.value=water.material.uniforms.mirrorOn.value=0;return}
    drawMirror(renderer,camera);
    if(water.visible&&p.z>=mirrorBoundary)lakeMirror(renderer,camera);
    else water.material.uniforms.mirrorOn.value=0;
  }
  return {obstacles,mirrorOn:uniforms.mirrorOn,reflect,update(t,wet,ibl,color,daylight){
    uniforms.time.value=t;
    uniforms.rain.value=wet;

    uniforms.horizon.value.copy(color);
    trees.light(ibl);
    bank.userData.light(ibl,daylight);
    streaks.material.color.copy(color).multiplyScalar(1.76);
    soil.envMapIntensity=ibl*(1.+.46*wet);
  }};
}
