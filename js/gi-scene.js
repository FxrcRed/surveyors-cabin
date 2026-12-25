import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {lightingUniforms,bindGI,porchCache} from './gi-shader.js';
import {yard} from './gi-yard.js';
import {sunCache,sunAir} from './gi-sun.js';
import {breeze} from './gi-audio.js';
import {waterworks} from './gi-waterworks.js';

function probes(renderer){
  const generator=new T.PMREMGenerator(renderer);
  // Capture both environments with one temporary program in linear HDR.
  const material=new T.ShaderMaterial({
    side:T.BackSide,toneMapped:false,uniforms:{inside:{value:true}},
    vertexShader:`varying vec3 point;
      void main(){
        point=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
      }`,
    fragmentShader:`uniform bool inside; varying vec3 point;
      float pool(vec2 p){
        float r2=dot(p,p);
        return 2.55*exp(-r2*74.)+.31*exp(-r2*3.);
      }
      vec3 room(vec3 p){
        vec3 warm=vec3(1.,.735,.46);
        if(p.y>1.14){
          float beam=smoothstep(.04,.09,abs(fract(p.x*3.2)-.5));
          vec3 roof=vec3(.057,.030,.016)*(.42+.58*beam);
          return roof+warm*(pool(p.xz-vec2(.42,-.68))+pool(p.xz+vec2(.52,-.91)));
        }
        if(p.y< -1.14){
          float board=floor(p.z*5.);
          return vec3(.044,.026,.016)*(.92+.11*sin(board*42.))+
                 vec3(.14,.043,.007)*exp(-3.*length(p.xz-vec2(1.35,-1.18)));
        }
        float along=abs(p.x)>abs(p.z)?p.z:p.x;
        float course=fract(p.y*4.+.1);
        float crest=sqrt(max(0.,4.*course*(1.-course)));
        vec3 logColor=vec3(.132,.071,.034)*(.31+.69*crest)*(.89+.11*sin(along*5.+course));
        vec3 color=logColor*(.54+.48*smoothstep(-.8,.81,p.y));
        vec2 hearth=(p.xy-vec2(1.23,-.54))/vec2(.28,.20);
        if(p.z< -1.79){
          float d=max(abs(hearth.x),abs(hearth.y));
          color*=.24+.76*smoothstep(1.2,1.8,d);
          color+=vec3(2.65,.64,.08)*(1.-smoothstep(.62,1.,d))+
                 vec3(.32,.083,.017)*exp(-dot(hearth,hearth)*.21);
        }
        return color+warm*.21*pool(vec2(along-.58,p.y-.78));
      }
      float forest(float a,float y,float count){
        float k=floor(a*count);
        float seed=fract(sin(k*78.21)*4631.2);
        float dist=abs(fract(a*count)-.5);
        float top=(.13+.21*seed)*(1.-1.45*dist)+.014*sin(y*142.+seed*37.);
        return 1.-smoothstep(top-.009,top+.009,y);
      }
      vec3 nordic(vec3 d){
        float a=atan(d.z,d.x)/6.2831853+.5;
        vec3 sky=mix(vec3(.57,.61,.62),vec3(.80,.87,.98),smoothstep(.02,.73,d.y));
        float haze=1.-smoothstep(.0,.28,abs(d.y));
        sky+=vec3(.15,.16,.16)*haze;
        sky=mix(sky,vec3(.15,.21,.21),forest(a+.021,d.y-.08,79.));
        sky=mix(sky,vec3(.031,.057,.048),forest(a,d.y,58.));
        return mix(vec3(.034,.031,.023),sky,smoothstep(-.22,-.03,d.y));
      }
      void main(){gl_FragColor=vec4(inside?room(point):nordic(normalize(point)),1.);}`
  });
  function bake(indoor){
    const scene=new T.Scene();
    material.uniforms.inside.value=indoor;
    const geo=indoor?new T.BoxGeometry(3.6,2.3,3.6):new T.SphereGeometry(10,20,12);
    scene.add(new T.Mesh(geo,material));
    const result=generator.fromScene(scene,0,.1,25).texture;
    geo.dispose();
    return result;
  }
  const pair=[bake(true),bake(false)];
  material.dispose();
  generator.dispose();
  return pair;
}

// Local fire pivot is (1.4, .62, -1.30). The ember tray ends at z=.075
// and the front of the firebox is z=.093. Keep even swaying tips inside.
function charcoalBed(){
  // One draw. Broken, overlapping lumps rise out of a shallow trough.
  // The first UV coordinate measures burial, the second varies ash by lump.
  let seed=931;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const xyz=[],uv=[],idx=[];
  const base=(x,z)=>-.140+.006*Math.cos(x*11)*Math.cos((z+.10)*8);
  function point(x,y,z,depth,ash){
    xyz.push(x,y,z);
    uv.push(depth,ash);
    return xyz.length/3-1;
  }
  for(let j=0;j<=12;j++)for(let i=0;i<=10;i++){
    const x=(i-5)*.027,z=-.28+.355*j/12;
    const v=point(x,base(x,z)-rand()*.003,z,1,.25);
    if(i&&j)idx.push(v-12,v-1,v,v-12,v,v-11);
  }
  // Best-candidate scattering breaks up rows while leaving narrow pockets.
  const centers=[];
  for(let i=0;i<122;i++){
    let x,z,best=-1;
    for(let k=0;k<9;k++){
      const a=(rand()-.5)*.244,b=.063-rand()*.329;
      let d=1;
      for(const [px,pz] of centers)d=Math.min(d,(a-px)**2+(b-pz)**2);
      if(d>best){best=d;x=a;z=b}
    }
    centers.push([x,z]);
    const y=base(x,z),r=.012+.010*rand(),t=.008+.014*rand();
    const ash=rand(),sides=5+i%3,rot=rand()*6.28;
    const apex=point(x+r*(rand()-.5),y+t,z+r*(rand()-.5),0,ash);
    for(let j=0;j<sides;j++){
      const a=rot+(j+.38*rand())*6.283/sides;
      const dx=r*Math.cos(a),dz=r*Math.sin(a)*(.64+.52*rand());
      const scale=.50+.43*rand();
      point(x+dx,y-.005,z+dz,1,ash);
      point(x+dx*scale,y+t*(.34+.53*rand()),z+dz*scale,.04,ash);
      const l=apex+1+2*j,m=apex+1+2*((j+1)%sides);
      idx.push(l,l+1,m,m,l+1,m+1,l+1,apex,m+1);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(idx);
  return g;
}

function flameTongues(){
  const xyz=[],uv=[],phase=[],indices=[];
  // Root X/Z, base Y, length, half width, yaw and bend.
  const tongues=[
    [-.067,-.118,-.12,.175,.043,.56,.039],
    [ .040,-.145,-.12,.254,.059,-.18,-.045],
    [-.012,-.086,-.067,.202,.038,1.16,.032],
    [ .073,-.055,-.117,.148,.041,.22,-.017],
    [-.072,-.018,-.118,.222,.049,-1.64,.041],
    [ .004,-.006,-.115,.122,.052,-.29,-.026]
  ];
  const rows=14,cols=4;
  tongues.forEach(([x,z,y,height,width,yaw,bend],i)=>{
    const seed=i*2.39996;
    for(let j=0;j<=rows;j++){
      const h=j/rows,angle=yaw+.31*h*Math.sin(seed+2.3*h);
      const ca=Math.cos(angle),sa=Math.sin(angle);
      for(let k=0;k<=cols;k++){
        const u=k*2/cols-1;
        const span=width*(1-.94*h**(1.1+.55*Math.cos(seed)))*(.91+.15*Math.sin(8*h+seed));
        const radial=span*u,curve=span*(.32*u*u-.14);
        const drift=bend*h+.018*Math.sin(seed+6*h)*h;
        const idx=phase.length;
        xyz.push(x+drift+ca*radial-sa*curve,y+height*h,
                 z+sa*radial+ca*curve+.013*Math.sin(seed+4*h)*h);
        uv.push(u,h);
        phase.push(seed);
        if(j&&k)indices.push(idx-cols-2,idx-cols-1,idx,idx-cols-2,idx,idx-1);
      }
    }
  });
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setAttribute('phase',new T.Float32BufferAttribute(phase,1));
  g.setIndex(indices);
  g.computeBoundingSphere();
  g.boundingSphere.radius+=.043;
  return g;
}

// The voxel-remeshed fold has two material IDs. Match the shared edge
// through UV splits and feather the albedo over the adjacent triangles.
function softenFold(interior){
  const fabrics=['GI_quilt_olive','GI_linen_cream'].map(name=>
    interior.children.find(o=>o.material.name===name).geometry);
  const keys=fabrics.map(g=>{
    const p=g.attributes.position;
    return Array.from({length:p.count},(_,i)=>
      Math.round(1000*p.getX(i))+10000*Math.round(1000*p.getY(i))+1e8*Math.round(1000*p.getZ(i)));
  });
  const lining=new Set(keys[1]);
  const seam=new Set(keys[0].filter(key=>lining.has(key)));
  for(const [side,g] of fabrics.entries()){
    const color=new Float32Array(keys[side].length*3).fill(1);
    const tint=side?[.42,.45,.33]:[2.14,2.02,2.76];
    keys[side].forEach((key,i)=>{if(seam.has(key))color.set(tint,3*i)});
    g.setAttribute('color',new T.BufferAttribute(color,3));
  }
  return seam.size;
}

async function get(url){
  const r=await fetch(url);
  if(!r.ok) throw Error(url+' '+r.status);
  return r;
}

export async function load(renderer,mark,progress){
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(73,innerWidth/innerHeight,.025,140);
  camera.rotation.order='YXZ';
  const draco=new DRACOLoader().setDecoderPath('./vendor/draco/');
  draco.preload();
  const loader=new GLTFLoader().setDRACOLoader(draco);
  const dir='./textures/gi/';
  let done=0;
  // The GLB starts a second stage (Draco + embedded WebPs). Give it
  // a connection before the independent ground and shoreline images.
  const modelBytes=get('./cabin_gi.glb').then(r=>r.arrayBuffer()).then(b=>{progress(done+=32);return b});
  const modelReady=modelBytes.then(bytes=>loader.parseAsync(bytes,'./'));
  const terrainMaps=Promise.all(['mud/diff','mud/nor_gl','mud/surface','spruce','door','fern','riverbed'].map(async key=>{
    const texture=await new T.TextureLoader().loadAsync(dir+key+'.webp');
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    if(key==='fern'||key==='riverbed'){
      texture.colorSpace=T.SRGBColorSpace;
      texture.anisotropy=4;
    }
    return texture;
  }));
  const dockMaps=Promise.all(['planks','boulder','boat'].flatMap(name=>['diff','nor','rough'].map(async channel=>{
    const t=await new T.TextureLoader().loadAsync('./textures/dock/'+name+'_'+channel+'.jpg');
    if(channel==='diff')t.colorSpace=T.SRGBColorSpace;
    t.wrapS=t.wrapT=T.RepeatWrapping;
    t.anisotropy=8;
    return t;
  })));
  // Start geometry and atlas decoding as each response arrives. Neither
  // depends on the slowest shoreline image or on the material manifest.
  const atlasFiles=['interior','shell'].flatMap(a=>['sky','fire','lamps_ground','lamps_upper_porch'].map(c=>a+'_'+c));
  const blobs=atlasFiles.map(async key=>{
    const blob=await (await get(dir+key+'.png')).blob();
    progress(done+=5);
    return blob;
  });
  const atlasReady=Promise.all(blobs.map(async response=>{
    const bitmap=await createImageBitmap(await response,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
    const texture=new T.Texture(bitmap);
    texture.flipY=false;
    texture.colorSpace=T.NoColorSpace;
    texture.generateMipmaps=false;
    texture.minFilter=T.LinearFilter;
    texture.needsUpdate=true;
    return texture;
  }));
  const downloads=Promise.all([get(dir+'manifest.json').then(r=>r.json()),terrainMaps,dockMaps,
    modelBytes,...blobs]).then(result=>{mark('downloaded');return result});
  // Both procedural probes are independent of the model and atlases.
  const [warm,cool]=probes(renderer);
  const [[manifest,ground,dock],gltf,atlases]=await Promise.all([downloads,modelReady,atlasReady]);
  const maps=manifest.textures;
  atlasFiles.forEach((key,i)=>{maps[key].texture=atlases[i]});
  draco.dispose();
  mark('parse');
  progress(82);
  const model=gltf.scene;
  scene.add(model);
  const nodes=new Map(model.children.map(o=>[o.name,o]));
  const upper=o=>/loft|porch/.test(o.name);
  const lamps=[...nodes.values()].filter(o=>o.userData.power).sort((a,b)=>upper(a)-upper(b));
  const u=lightingUniforms(lamps);
  // bindGI takes a shallow snapshot of the uniform bindings. Register the
  // fire before any material takes that snapshot. It only contributes
  // through fireboxAperture, never through the global point-light list.
  u.uFireColor={value:new T.Color(0xff7a34)};
  u.uFireRange={value:1.65};
  u.uWoodScan={value:ground[4]};
  const door=nodes.get('door_wood');
  u.uDoorNormal={value:new T.Vector3()};
  scene.background=new T.Color();
  scene.fog=new T.Fog(0,5,48);
  const haloMap=lampGradient();
  const materials=[],glows=[];
  const clock={value:0},burn={value:0};
  const foldVertices=softenFold(nodes.get('interior'));
  const oak=nodes.get('interior').children.find(m=>m.material.name==='GI_oak').material;
  for(const node of nodes.values()){
    const {giAtlas,giStatic,origin}=node.userData;
    const ext=giAtlas==='shell'||node.name==='entry_porch_lamp';
    node.traverse(mesh=>{
      if(!mesh.isMesh)return;
      // Stage 1 exports world-space vertices AND a pivot translation.
      if(!giStatic) mesh.geometry.translate(-origin[0],-origin[1],-origin[2]);
      // Stage 3A assigns the roof finish to ladder rails; retain their UVs
      // and use the existing oak base, tangent normal and ORM set.
      if(node.name==='loft_ladder'&&mesh.material.name==='GI_roof')mesh.material=oak;
      if(mesh.material.name==='GI_door'){
        mesh.material.map=ground[4];
        mesh.material.map.flipY=false;
      }
      if(node.name==='stove_door'&&mesh.material.name==='GI_glass'){
        mesh.material=new T.ShaderMaterial({
          transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
          vertexShader:`varying float rim;
          void main(){
            vec4 p=modelViewMatrix*vec4(position,1.);
            rim=1.-abs(dot(normalize(normalMatrix*normal),normalize(p.xyz)));
            gl_Position=projectionMatrix*p;
          }`,
          fragmentShader:`varying float rim;
          void main(){gl_FragColor=vec4(vec3(.025,.013,.007)+vec3(.26,.112,.037)*pow(rim,2.),.16);}`
        });
        return;
      }
      if(node.name.startsWith('stove_fire')&&mesh.material.name==='GI_flame'){
        const tongue=node.name==='stove_fire';
        mesh.geometry.dispose();
        mesh.geometry=tongue?flameTongues():charcoalBed();
        mesh.material=new T.ShaderMaterial({
          uniforms:{time:clock,burn},transparent:tongue,depthWrite:!tongue,
          side:T.DoubleSide,forceSinglePass:true,
          vertexShader:`uniform float time;
          varying vec3 p;
          ${tongue?'attribute float phase;':'varying vec2 coal;'}
          void main(){
            vec3 q=position;
            ${tongue?`
              float h=uv.y;
              float wave=phase+7.8*h-time*(6.3+1.8*sin(phase));
              q.xz+=h*vec2(.014*sin(wave)+.006*sin(1.73*wave),.009*cos(wave*.81));
              q.y+=h*h*(.018*sin(phase*1.37+time*7.7)+.011*cos(wave*.68));
              p=vec3(uv,phase);`:'p=position;coal=uv;'}
            gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);
          }`,
          fragmentShader:`uniform float time,burn;varying vec3 p;
          ${tongue?'':'varying vec2 coal;'}
          float hash(vec2 v){return fract(sin(dot(v,vec2(41.27,73.54)))*12457.71);}
          float noise(vec2 v){
            vec2 i=floor(v),f=fract(v); f=f*f*(3.-2.*f);
            return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
          }
          void main(){
            ${tongue?`
            float h=p.y;
            vec2 flow=vec2(p.x*1.2+p.z,4.6*h-time*(1.96+.43*sin(p.z)));
            float swirl=noise(flow)+.39*noise(flow*2.4+2.2)-.695;
            float axis=abs(p.x+(.29+.71*h)*swirl);
            float tip=.78+.19*noise(vec2(p.z,time*2.1))+.11*swirl;
            float fade=(1.-smoothstep(.62,.99,abs(p.x)))*(1.-smoothstep(tip-.27,tip,h));
            float outer=(1.-smoothstep(.12,.91,axis))*fade*smoothstep(0.,.15,h);
            float core=(1.-smoothstep(.03,.43,axis))*(1.-smoothstep(.22,.62,h-.14*swirl));
            vec3 fire=mix(vec3(.56,.026,.001),vec3(1.62,.25,.006),outer);
            fire=mix(fire,vec3(2.25,.86,.038),core);
            float alpha=outer*(.49+.12*cos(p.z)+.18*core+.11*swirl);
            gl_FragColor=vec4(fire*burn,alpha);
            `:`
            vec2 q=p.xz+vec2(.33,-.51)*p.y;
            float grit=noise(q*460.);
            float dust=noise(q*116.)+.29*grit;
            vec3 face=normalize(cross(dFdx(p),dFdy(p)));
            float ash=smoothstep(.61,1.29,dust+.33*coal.y)*max(0.,face.y);
            vec3 charred=mix(vec3(.004,.003,.0025),vec3(.039,.034,.03),ash)*(.48+.92*grit);
            // No light on the crest or lip. Isolated hot seams die out in cool ash.
            float rim=min(min(.135-abs(p.x),.075-p.z),p.z+.28);
            float buried=smoothstep(.215,.78,coal.x)*smoothstep(.009,.029,rim);
            float draft=smoothstep(-.09,.021,p.z);
            float heat=noise(q*39.)+.23*dust+.12*draft+.045*sin(time*2.6+q.x*87.);
            float seam=abs(noise(q*vec2(83.,153.))+.13*grit-.54);
            float crack=(1.-smoothstep(.012,.068,seam))*smoothstep(.41,.62,heat);
            float pocket=smoothstep(.43,.99,heat)*(.42+.49*dust);
            float live=buried*min(1.,max(crack,pocket));
            vec3 glow=mix(vec3(.28,.002,.0005),vec3(1.47,.148,.005),live*live*live);
            gl_FragColor=vec4(charred+burn*live*glow,1.);
            `}
          }`
        });
        return;
      }
      const mat=bindGI(mesh,giAtlas,u,maps,ext,node===door);
      if(node.name==='interior'&&/^GI_(quilt_olive|linen_cream)$/.test(mat.name))mat.vertexColors=true;
      if(node.name==='loft_ladder'&&mat.name==='GI_oak')mat.color.multiplyScalar(.62);
      mat.envMap=ext?cool:warm;
      const steelBoost=mat.name==='GI_steel_bright'?2.0:mat.name==='GI_steel'?.9:0;
      materials.push([mat,ext,steelBoost]);
      if(lamps.includes(node)&&/glass|bulb|flame/.test(mat.name)){
        mat.emissive.setRGB(...(node.name==='entry_porch_lamp'?[1,.53,.19]:[1,.86,.68]));
        if(node.name==='wall_lamp'){
          mat.emissive.setRGB(1,.48,.16);
          mat.color.setRGB(.23,.105,.036);
          mat.roughness=.74;
          if(mat.transparent)mat.opacity=.58;
        }
        glows.push([mat,node.name,node.name==='wall_lamp'?(mat.transparent?.34:.72):mat.transparent?1.3:7]);
      }
    });
  }
  const fill=new T.PointLight(0xfff0dd,0,3);
  fill.position.set(0,1.78,0);
  const sky=new T.HemisphereLight(0xe0efff,0x66534a),sun=new T.DirectionalLight(0xfff2d6);
  const baseSky=sky.color.clone(),curtainLight=new T.Color(.36,.96,.91);
  scene.add(fill,sky,sun);
  // Queue the cabin's PBR variants before generating the forest and boat.
  // Use the real linear target and final light list so prepare() reuses
  // the linked programs. The full-scene compile and GPU fence still follow.
  const hdr=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType});
  renderer.setRenderTarget(hdr);
  try{renderer.compile(model,camera,scene)}finally{renderer.setRenderTarget(null)}
  const outside=yard(scene,ground,cool,u,dock,haloMap);
  const mist=lampMist(scene,lamps,haloMap);
  const smoke=chimneySmoke(scene);
  const water=waterworks(scene);
  const bathroomMirror=bathMirror(scene);
  const shadow=porchCache(nodes,u);
  const sunShadow=sunCache(nodes,outside,u);
  const sunDir=u.sunDir.value,sunColor=u.sunColor.value;
  const moonDir=u.moonDir.value,solarDir=u.solarDir.value;
  const afternoon=new T.Vector3();
  const dayAir=new T.Color(.59,.73,.85),cloudAir=new T.Color(.48,.57,.67);
  const noon=new T.Color(1,.89,.735),sunset=new T.Color(1,.42,.145),moon=new T.Color(.41,.62,1);
  const nightHaze=new T.Color(.019,.034,.069),eveningHaze=new T.Color(.205,.267,.345);
  const env={hour:18,weather:'Rain'};
  u.nightEye={value:0};
  const flame=nodes.get('stove_fire');
  function update(t,toggles,windPhase){
    clock.value=t;
    const k=name=>toggles.get(name).k;
    const wet=+(env.weather==='Rain'), clear=env.weather==='Clear';
    const daylight=T.MathUtils.smoothstep(Math.cos((env.hour-12)*Math.PI/12),-.24,.49);
    const p=camera.position;
    const outdoorBlend=T.MathUtils.smoothstep(Math.max(Math.abs(p.x),Math.abs(p.z)),2.05,2.75);
    u.uOutGrade.value=outdoorBlend*(1-wet)*T.MathUtils.smoothstep(daylight,.05,.35);
    const level=(.095+daylight*(clear?1.2:wet?.45:.83));
    const flicker=1+.09*Math.sin(16*t)+.055*Math.sin(27*t);
    const heat=k('stove_fire')*flicker;
    let ground=0,loft=0;
    lamps.forEach((o,i)=>{
      const power=k(o.name);
      u.uLamps.value[i].w=power;
      if(i<7)ground+=power;
      else if(o.name!=='entry_porch_lamp')loft+=power;
    });
    u.uWet.value=wet;
    u.uOpen.value=1-door.rotation.y/(Math.PI/2);
    u.uDoorNormal.value.set(-1,0,0).applyQuaternion(door.quaternion);
    u.uEntry.value=k('ceiling_light_entry');
    u.uWall.value=k('wall_lamp');
    u.uPorch.value=k('entry_porch_lamp');
    mist(wet,k);
    u.uSkyTint.value.setRGB(.66+.28*daylight,.77+.21*daylight,.94+.06*daylight);
    u.uW_sky.value=level*2.35;
    u.uW_fire.value=heat*.49;
    // Factor the group peak out of per-lamp ratios to avoid applying fades twice.
    const levels=u.uLamps.value;
    let a=0,b=0;
    for(let i=0;i<10;i++){
      if(i<7)a=Math.max(a,levels[i].w);
      else b=Math.max(b,levels[i].w);
    }
    for(let i=0;i<10;i++)levels[i].w/=(i<7?a:b)||1;
    u.uW_ground.value=2.9*a;
    u.uW_upper.value=2.86*b;
    for(const [mat,name,strength] of glows)mat.emissiveIntensity=strength*k(name);
    flame.visible=heat>.001;
    // Roots stay planted while the six tips flutter independently.
    burn.value=k('stove_fire')*(1+.42*(flicker-1));
    u.uStoveOpen.value=.5+nodes.get('stove_door').rotation.y/(Math.PI/2);
    u.uFirePower.value=.074*heat;
    fill.intensity=ground*.14;

    // Keep the baked interior calibration independent of the exterior sky.
    const clearDay=clear?daylight:0;
    const dryDay=(1-wet)*T.MathUtils.smoothstep(daylight,.45,.85);
    // Retain the original depth quantization indoors and in protected weather.
    const radius=Math.max(Math.abs(camera.position.x),Math.abs(camera.position.z));
    const far=95+45*dryDay*T.MathUtils.smoothstep(radius,1.6,3.8);
    if(camera.far!==far){
      camera.far=far;
      camera.updateProjectionMatrix();
    }
    const nightClear=clear?1-T.MathUtils.smoothstep(daylight,0,.20):0;
    const dusk=clear?(1-nightClear)*(1-T.MathUtils.smoothstep(daylight,.24,.93)):0;
    u.uClear.value=+clear;
    u.uDaylight.value=daylight;
    u.dusk.value=dusk;
    u.nightClear.value=nightClear;
    // Across midnight the curtain stays continuous. Keep the familiar 22:00
    // moonlight intact, and let overcast skies hide the high atmosphere.
    const aurora=u.aurora.value=nightClear*T.MathUtils.smoothstep(Math.abs(env.hour-12),10,11.65);
    u.nightEye.value=aurora*outdoorBlend;
    u.uSkyTint.value.g+=.26*aurora;
    u.uSkyTint.value.b+=.18*aurora;
    if(clear){
      const hourAngle=(env.hour-12)*Math.PI/12;
      // Extend the established 08:00–16:00 path to both horizons. The old
      // dawn/dusk vectors pointed to the opposite side of the sky.
      const east=Math.sin(hourAngle),up=Math.cos(hourAngle);
      solarDir.set(east,.085+.86*up,.18+.08*up).normalize();
      afternoon.set(.566*east,1.025*up,.77).normalize();
      solarDir.lerp(afternoon,T.MathUtils.smoothstep(up,0,.5)).normalize();
      // Fade the key light across twilight without sweeping a visible disc
      // from the moon's position to the sunrise.
      sunDir.copy(solarDir).lerp(moonDir,nightClear).normalize();
      sunColor.copy(noon).lerp(sunset,dusk).lerp(moon,nightClear);
    }else{
      sunDir.set(-4,8,3);
      sunColor.setHex(0xfff2d6);
    }
    sun.position.copy(sunDir);
    if(!clear)sunDir.normalize();
    sun.color.copy(sunColor);
    // Cloudy weather retains only the original broad, unshadowed fill.
    sky.intensity=level*(clear?.88-.19*nightClear:1.22);
    sky.color.copy(baseSky).lerp(curtainLight,.69*aurora);
    sky.intensity+=.155*aurora;
    sun.intensity=clear?2.03*clearDay+.52*dusk+.105*nightClear:level*.24;
    sky.intensity*=1-dryDay*(clear?.60:.28);
    u.uSunGain.value=1+dryDay*(clear?.69:-.76);
    const ibl=level*.56*(1-.35*nightClear);
    // A static highlight must go dark in an unlit, sealed room.
    const steelLift=Math.min(1,ground+loft);
    const indoorIbl=.095*level*Math.max(u.uOpen.value,steelLift)+.057*(ground+loft);
    for(const [mat,ext,steelBoost] of materials)mat.envMapIntensity=ext?ibl:indoorIbl*(1+steelBoost*steelLift);
    bathroomMirror.light(k('ceiling_light_toilet')+.45*k('ceiling_light_entry')+.18*level);
    const twilight=1-Math.abs(2*daylight-1);
    scene.background.setRGB(.47+.34*twilight,.64-.05*twilight,.83-.27*twilight).multiplyScalar(level);
    if(clear)scene.background.setRGB(.43,.62,.84).multiplyScalar(level).lerp(eveningHaze,dusk).lerp(nightHaze,nightClear);
    scene.background.g+=.012*aurora;
    scene.background.b+=.007*aurora;
    scene.fog.color.copy(scene.background);
    if(wet)scene.fog.color.multiplyScalar(1.58);
    [scene.fog.near,scene.fog.far]=env.fog||[5,wet?36:clear?78:49];
    if(wet)scene.fog.far=Math.min(scene.fog.far,43);
    const lake=T.MathUtils.smoothstep(camera.position.z,12,23);
    if(!env.fog&&clear){
      // Keep the twilight transition independent of the longer daylight sightline.
      scene.fog.near+=lake*(6+18*daylight);
      scene.fog.far+=lake*(4+11*daylight);
    }else if(!env.fog&&lake>0){
      if(!wet)scene.background.lerp(new T.Color(.37,.405,.465).multiplyScalar(level),lake);
      scene.fog.color.lerp(scene.background,lake);
      scene.fog.near+=lake*8;
      scene.fog.far+=lake*6;
    }
    if(dryDay>0){
      if(!env.fog){
        const trailAir=T.MathUtils.smoothstep(camera.position.z,4,9)*(1-T.MathUtils.smoothstep(Math.abs(camera.position.x),3,6));
        const near=20+46*lake+37*trailAir*(1-lake);
        const range=112+68*lake+13*trailAir*(1-lake);
        scene.fog.near=T.MathUtils.lerp(scene.fog.near,clear?near:10,dryDay);
        scene.fog.far=T.MathUtils.lerp(scene.fog.far,clear?range:58,dryDay);
      }
      scene.background.lerp(clear?dayAir:cloudAir,dryDay);
      scene.fog.color.copy(scene.background);
    }
    outside.update(t,wet,ibl,scene.background,daylight,far,windPhase);
    water.update(t,toggles,camera,level);
    smoke(t,heat,wet,daylight,scene.fog.color,Math.max(Math.abs(camera.position.x),Math.abs(camera.position.z))>2.05);
  }
  const interior=entrance(nodes);
  const pipeline=optics(renderer,scene,camera,outside,bathroomMirror,interior,shadow,sunShadow,u,hdr,[...ground,...dock,...atlases]);
  pipeline.foldVertices=foldVertices;
  mark('materials');
  progress(91);
  return {scene,camera,nodes,model,lamps,env,update,pipeline,water,obstacles:outside.obstacles,
    get windStrength(){return outside.wind.x}};
}

// Bound the doorway in plan. Keep the whole opening even when the door
// is shut: there are real seams between boards. Both horizontal mirrors
// share the same x/z projection. Never mask the wall lining, deck or
// structure spanning both levels, even when part of a furniture mesh.
function entrance(nodes){
  const props=[],hidden=[],world=new T.Box3();
  const room=new T.Box3(new T.Vector3(-1.72,.11,-1.72),new T.Vector3(1.72,3.91,1.72));
  for(const [name,node] of nodes)if(!['shell','entry_porch_lamp','door_wood'].includes(name)){
    node.traverse(m=>{
      if(!m.isMesh)return;
      if(!m.geometry.boundingBox)m.geometry.computeBoundingBox();
      props.push(m);
    });
  }
  return {hide(p){
    const dz=p.z-1.87;
    const left=(p.x-.66)/dz,right=(p.x+.66)/dz;
    for(const o of props){
      if(!o.visible)continue;
      const b=world.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      if(!room.containsBox(b)||(b.min.y<2.26&&b.max.y>2.21))continue;
      if(dz>0){
        const near=1.87-b.max.z,far=1.87-b.min.z;
        if(b.max.x>=-.66-right*(right>0?far:near)&&b.min.x<=.66-left*(left>0?near:far))continue;
      }
      hidden.push(o);o.visible=false;
    }
  },restore(){
    for(const o of hidden)o.visible=true;
    hidden.length=0;
  }};
}
// Linear scene and separable half-size highlight blur. Only the final pass
// runs the display transform, so intensity above white survives extraction.
function optics(renderer,scene,camera,outside,bathroomMirror,interior,shadow,sunShadow,u,hdr,uploads){
  const target=()=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  const horizontal=target(), vertical=target();
  let hdrSamples=0;
  const gl=renderer.getContext();
  if(renderer.capabilities.isWebGL2&&gl.getInternalformatParameter){
    try{
      const colorS=Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES)||[]);
      const depthS=new Set(Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,gl.SAMPLES)||[]));
      const shared=colorS.filter(s=>s<=4&&depthS.has(s));
      if(shared.length)hdrSamples=Math.max(...shared);
    }catch{}
  }
  hdr.samples=hdrSamples;
  const quad=new T.BufferGeometry();
  quad.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const step={value:new T.Vector2()}, stepX={value:new T.Vector2()}, stepY={value:new T.Vector2()};
  function pass(source,body,extra={}){
    const mat=new T.ShaderMaterial({
      uniforms:{source:{value:source.texture},glow:{value:vertical.texture},pixel:step,...extra},
      vertexShader:`varying vec2 st;
      void main(){st=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`varying vec2 st;
      uniform vec2 pixel;
      uniform sampler2D source,glow;
      `+body,
      depthTest:false,depthWrite:false
    });
    const mesh=new T.Mesh(quad,mat);
    mesh.frustumCulled=false;
    return mesh;
  }
  const blur=`
    uniform vec2 axis;
    uniform float extract;
    vec3 tap(float offset){
      vec3 c=texture2D(source,st+axis*offset).rgb;
      if(extract>.5){
        float peak=max(c.r,max(c.g,c.b));
        c*=max(0.,peak-1.35)/max(.001,peak);
      }
      return c;
    }
    void main(){
      vec3 b=.227027*tap(0.)+.316216*(tap(1.385)+tap(-1.385))+.07027*(tap(3.231)+tap(-3.231));
      gl_FragColor=vec4(b,1.);
    }`;
  const x=pass(hdr,blur,{axis:stepX,extract:{value:1}});
  const y=pass(horizontal,blur,{axis:stepY,extract:{value:0}});
  const air=sunAir(camera,hdr,u,pass);
  const final=pass(hdr,`
    uniform float uOutGrade,airStrength,nightEye;
    uniform sampler2D airMap,depthMap;
    uniform vec2 depthRange;
    void main(){
      // Edge-directed reconstruction keeps flat texture regions unfiltered.
      vec2 h=pixel*(.5/2.7);
      vec3 c=texture2D(source,st).rgb;
      vec3 n=texture2D(source,st+h).rgb;
      vec3 s=texture2D(source,st-h).rgb;
      vec3 e=texture2D(source,st+vec2(h.x,-h.y)).rgb;
      vec3 w=texture2D(source,st+vec2(-h.x,h.y)).rgb;
      vec3 l=vec3(.25,.62,.13);
      vec2 gradient=vec2(dot(n-s,l),dot(e-w,l));
      vec2 tangent=vec2(gradient.x-gradient.y,-gradient.x-gradient.y);
      float slope=length(tangent);
      vec2 delta=h*tangent/max(slope,.001);
      vec3 filtered=.5*(texture2D(source,st+delta).rgb+texture2D(source,st-delta).rgb);
      c=mix(c,filtered,.24*smoothstep(.05,.18,slope));
      vec3 bloom=.21*texture2D(glow,st).rgb;
      if(airStrength>0.){
        vec4 light=texture2D(airMap,st);
        float z=depthRange.x/(1.+texture2D(depthMap,st).r*depthRange.y);
        // Limit bleed from the low-resolution air behind a nearby edge.
        c+=airStrength*light.rgb*min(1.,z*1.12/max(.001,light.a));
      }
      gl_FragColor=vec4(c+.0011+bloom,1.);
      if(uOutGrade>0.){
        // Work in linear light before ACES. Keep the original black offset only on the ungraded path.
        vec3 film=max(c+bloom,vec3(0.));
        float lum=dot(film,vec3(.2126,.7152,.0722));
        float excess=max(0.,film.g-max(film.r,film.b));
        film=mix(vec3(lum),film,.94);
        film+=excess*vec3(.048,-.068,.028);
        film*=mix(vec3(1.022,1.035,1.048),vec3(1.012,1.,.980),smoothstep(.025,.65,lum));
        film/=1.+.045*max(0.,lum-.72);
        gl_FragColor.rgb=mix(gl_FragColor.rgb,film,uOutGrade);
      }
      if(nightEye>0.){
        // Preserve the lamp filament while the eye adapts to a moonlit
        // foreground. Use one gain for all channels to keep the hue stable.
        float lum=dot(c+bloom,vec3(.2126,.7152,.0722));
        gl_FragColor.rgb+=(c+bloom)*(nightEye*1.75/(1.+85.*lum));
      }
#ifdef LENS_SAMPLE
      gl_FragColor.rgb*=sampleWeight;
#else
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
#endif
    }`,{...air.uniforms,uOutGrade:u.uOutGrade,nightEye:u.nightEye});
  function resize(){
    const {width:w,height:h}=renderer.domElement;
    hdr.setSize(w,h);
    air.resize(w,h);
    horizontal.setSize(Math.ceil(w/2),Math.ceil(h/2));
    vertical.setSize(horizontal.width,horizontal.height);
    step.value.set(2.7/w,2.7/h);
    stepX.value.set(2.7/w,0);
    stepY.value.set(0,2.7/h);
  }
  resize();
  renderer.info.autoReset=false;
  function post(film){
    air.draw(renderer,ortho);
    renderer.setRenderTarget(horizontal);
    renderer.render(x,ortho);
    renderer.setRenderTarget(vertical);
    renderer.render(y,ortho);
    if(film)film.add();
    else{
      renderer.setRenderTarget(null);
      renderer.render(final,ortho);
    }
  }
  return {resize,post,shadow,sunShadow,mirrorOn:outside.mirrorOn,
    lens:{final,ortho,depth:hdr.depthTexture},
    async prepare(){
    renderer.setRenderTarget(hdr);
    const compilation=renderer.compileAsync(scene,camera);
    // Queue terrain uploads while the driver is linking material programs.
    for(const texture of uploads)renderer.initTexture(texture);
    await compilation;
    renderer.setRenderTarget(null);
  },draw(film){
    renderer.info.reset();
    const p=camera.position;
    const outdoors=Math.max(Math.abs(p.x),Math.abs(p.z))>2.05;
    shadow.draw(renderer);
    sunShadow.draw(renderer,camera);
    if(outdoors)interior.hide(p);
    try{
      outside.reflect(renderer,camera);
      bathroomMirror.reflect(renderer,camera,!outdoors,outside.exterior);
      renderer.setRenderTarget(hdr);
      renderer.render(scene,camera);
    }finally{if(outdoors)interior.restore()}
    this.post(film);
  }};
}

function lampGradient(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=96;
  const ctx=canvas.getContext('2d'),grad=ctx.createRadialGradient(48,48,0,48,48,48);
  for(const [stop,alpha] of [[0,1],[.13,.58],[.32,.19],[.62,.047],[1,0]])
    grad.addColorStop(stop,'rgba(255,255,255,'+alpha+')');
  ctx.fillStyle=grad;
  ctx.fillRect(0,0,96,96);
  return new T.CanvasTexture(canvas);
}

function lampMist(scene,lamps,map){
  const halos=lamps.map(o=>{
    const mist=new T.Sprite(new T.SpriteMaterial({map,color:0xffb15e,transparent:true,
      blending:T.AdditiveBlending,depthTest:true,depthWrite:false}));
    const box=new T.Box3();
    o.traverse(m=>{
      if(m.isMesh&&/bulb|flame|glass/.test(m.material.name))box.expandByObject(m);
    });
    box.getCenter(mist.position);
    const porch=o.name==='entry_porch_lamp';
    scene.add(mist);
    return {mist,porch,o};
  });
  return (wet,k)=>{
    for(const {mist,porch,o} of halos){
      const power=k(o.name), mistiness=porch?1.18+wet*.58:1;
      mist.visible=power>.001;
      mist.scale.setScalar((.22+.13*o.userData.power)*mistiness);
      mist.material.opacity=.21*power*mistiness;
    }
  };
}

function chimneySmoke(scene){
  // Bake a small, deterministic turbulence field once for the whole column.
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(64,64);
  const noise=Float32Array.from({length:32*32},(_,i)=>Math.sin(i*127.1+31.7)*43758.5453%1);
  const {lerp,smoothstep}=T.MathUtils;
  function sample(x,y){
    const i=Math.floor(x)+32*Math.floor(y),u=smoothstep(x%1,0,1),v=smoothstep(y%1,0,1);
    return lerp(lerp(noise[i],noise[i+1],u),lerp(noise[i+32],noise[i+33],u),v);
  }
  image.data.fill(255);
  for(let y=0;y<64;y++)for(let x=0;x<64;x++){
    const r=Math.hypot(x-31.5,y-31.5)/31.5;
    const curl=sample(x/14,y/18)+.53*sample(x/7,y/9)+.24*sample(x/3,y/4);
    image.data[(64*y+x)*4+3]=255*(1-smoothstep(r,.06,1))*Math.max(0,.78+.68*curl);
  }
  ctx.putImageData(image,0,0);
  const map=new T.CanvasTexture(canvas);
  const count=16, period=7.8;
  const puffs=Array.from({length:count},(_,i)=>{
    const mat=new T.SpriteMaterial({map,color:0xb8c0c8,transparent:true,depthTest:true,depthWrite:false,opacity:0});
    const sprite=new T.Sprite(mat);
    sprite.renderOrder=6;
    sprite.visible=false;
    scene.add(sprite);
    return {sprite,mat,phase:i/count,seed:1.37*i+.41};
  });
  const tint=new T.Color();
  return (t,heat,wet,daylight,fogColor,outdoors)=>{
    const active=outdoors&&heat>.02;
    const wind=breeze(t,wet,daylight);
    tint.copy(fogColor).multiplyScalar(1.38+.38*daylight).addScalar(.08+.12*daylight);
    for(const p of puffs){
      p.sprite.visible=active;
      if(!active)continue;
      const age=((t/period)+p.phase)%1;
      const rise=age*(3.85-1.53*wet);
      const sway=Math.sin(t*.65+p.seed+age*4.1)*(.10+.26*age);
      const drift=(.35+wind*1.25)*age*age;
      p.sprite.position.set(2.42+drift+sway*.55,3.46+rise,-1.52+.36*drift+sway*.38);
      const size=.24+age*(1.12+.26*wet);
      p.mat.rotation=p.seed+age*.94;
      p.sprite.scale.set(size*(.84+.14*Math.sin(p.seed)),size*1.24,1);
      const envAlpha=Math.sin(Math.min(1,age*5.5)*Math.PI*.5)*Math.pow(1-age,1.35);
      p.mat.color.copy(tint);
      p.mat.opacity=Math.min(1,heat)*.22*envAlpha*(wet?.78:1);
    }
  };
}

function bathMirror(scene){
  // Exact wash_mirror_glass front plane z=1.60501, center (-0.850, 1.7725), rx=0.128, ry=0.2005;
  // placed 1.4 mm proud toward -Z inside the wooden frame rebate (front z=1.60001, inner rx=0.126, ry=0.1985).
  const mx=-.850, my=1.7725, mz=1.6036, rx=.1270, ry=.1995, segs=64;
  const pos=[0,0,0], oval=[0,0], idx=[];
  for(let i=0;i<=segs;i++){
    const a=i*Math.PI*2/segs, c=Math.cos(a), s=Math.sin(a);
    pos.push(rx*c,ry*s,0);
    oval.push(c,s);
    // Reversed winding so front face normal points -Z into the bathroom.
    if(i>0)idx.push(0,i+1,i);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(oval,2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const target=new T.WebGLRenderTarget(512,768,{
    type:T.HalfFloatType,minFilter:T.LinearFilter,magFilter:T.LinearFilter,generateMipmaps:false
  });
  const mirrorVP=new T.Matrix4();
  const mirrorOn={value:0}, mirrorLight={value:0};
  const mat=new T.ShaderMaterial({
    side:T.FrontSide,toneMapped:false,
    uniforms:{
      tMirror:{value:target.texture},
      uMirrorVP:{value:mirrorVP},
      uMirrorOn:mirrorOn,
      uMirrorLight:mirrorLight,
      uLampPos:{value:new T.Vector3(-1.155,2.05,1.236)}
    },
    vertexShader:`varying vec3 vWorldPos;
    varying vec2 vOval;
    void main(){
      vOval=uv;
      vec4 wp=modelMatrix*vec4(position,1.);
      vWorldPos=wp.xyz;
      gl_Position=projectionMatrix*viewMatrix*wp;
    }`,
    fragmentShader:`uniform sampler2D tMirror;
    uniform mat4 uMirrorVP;
    uniform float uMirrorOn,uMirrorLight;
    uniform vec3 uLampPos;
    varying vec3 vWorldPos;
    varying vec2 vOval;
    void main(){
      vec3 N=vec3(0.,0.,-1.);
      vec3 V=normalize(cameraPosition-vWorldPos);
      float ndv=clamp(dot(N,V),0.,1.);
      float fres=pow(1.-ndv,5.);
      vec4 clip=uMirrorVP*vec4(vWorldPos,1.);
      vec2 st=clamp(clip.xy/max(clip.w,.0001)*.5+.5,vec2(.002),vec2(.998));
      vec3 refl=mix(vec3(.028,.026,.024)*(.35+uMirrorLight),texture2D(tMirror,st).rgb,uMirrorOn);
      float r=length(vOval);
      // Antique silvered mirror glass: cool-green soda-lime tint, Fresnel reflectivity,
      // soft rebate vignette inside the oval wooden frame, and subtle ceiling-lamp sheen.
      float edgeAO=1.-.24*smoothstep(.88,.995,r);
      float patina=smoothstep(.88,.995,r);
      vec3 silver=mix(vec3(.98,1.,.995),vec3(.81,.86,.83),patina*.45);
      vec3 col=refl*silver*mix(.98,1.,fres)*edgeAO;
      vec3 L=normalize(uLampPos-vWorldPos);
      vec3 H=normalize(L+V);
      float spec=pow(max(0.,dot(N,H)),64.)*.09*uMirrorLight;
      float bevel=smoothstep(.954,.978,r)*(1.-smoothstep(.978,.999,r));
      col+=vec3(.042,.047,.051)*bevel*uMirrorLight*(.56+.44*vOval.y);
      col+=vec3(1.,.90,.76)*spec*(.45+.55*fres);
      col+=vec3(.0045,.0042,.0038)*(.35+uMirrorLight)*(.35+fres)*edgeAO;
      gl_FragColor=vec4(col,1.);
    }`
  });
  const mesh=new T.Mesh(geo,mat);
  mesh.name='bath_mirror_planar';
  mesh.position.set(mx,my,mz);
  scene.add(mesh);
  const eye=new T.PerspectiveCamera(), direction=new T.Vector3(), up=new T.Vector3();
  const clip=new T.Plane(), plane=new T.Vector4(), q=new T.Vector4();
  const frustum=new T.Frustum(), vp=new T.Matrix4();
  const sphere=new T.Sphere(new T.Vector3(mx,my,mz),.24);
  return {
    light(v){mirrorLight.value=v},
    reflect(renderer,camera,indoors,exterior){
      camera.updateMatrixWorld();
      const p=camera.position;
      let active=indoors&&p.z<mz-.02&&Math.hypot(p.x-mx,p.z-mz)<2.8&&p.y<2.35;
      if(active){
        frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
        active=frustum.intersectsSphere(sphere);
      }
      mirrorOn.value=+active;
      if(!active)return;
      eye.copy(camera);
      eye.position.set(p.x,p.y,2*mz-p.z);
      camera.getWorldDirection(direction);
      direction.z*=-1;
      up.set(0,1,0).applyQuaternion(camera.quaternion);
      up.z*=-1;
      eye.up.copy(up);
      eye.lookAt(direction.add(eye.position));
      eye.updateMatrixWorld();
      // Oblique near plane at z <= mz - 0.001 clips backing glass, tank, and wall logs behind the mirror.
      clip.normal.set(0,0,-1);
      clip.constant=mz-.001;
      clip.applyMatrix4(eye.matrixWorldInverse);
      plane.set(clip.normal.x,clip.normal.y,clip.normal.z,clip.constant);
      const m=eye.projectionMatrix.elements;
      q.set((Math.sign(plane.x)+m[8])/m[0],(Math.sign(plane.y)+m[9])/m[5],-1,(1+m[10])/m[14]);
      const d=plane.dot(q);
      if(Math.abs(d)>1e-6){
        plane.multiplyScalar(2/d);
        m[2]=plane.x;m[6]=plane.y;m[10]=plane.z+1;m[14]=plane.w;
      }
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
      mirrorVP.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse);
      const prev=renderer.getRenderTarget();
      // This mirror faces -Z inside the windowless cabin. Its clip plane
      // excludes the sole exterior opening (+Z), even with the door open.
      const wasVisible=exterior.visible;
      mesh.visible=exterior.visible=false;
      try{
        renderer.setRenderTarget(target);
        renderer.render(scene,eye);
      }finally{
        exterior.visible=wasVisible;
        mesh.visible=true;
        renderer.setRenderTarget(prev);
      }
    }
  };
}
