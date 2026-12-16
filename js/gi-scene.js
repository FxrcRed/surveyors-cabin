import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
import {lightingUniforms,bindGI,porchCache} from './gi-shader.js';
import {yard} from './gi-yard.js';
import {sunCache} from './gi-sun.js';

function probes(renderer){
  const generator=new T.PMREMGenerator(renderer);
  function bake(indoor){
    const scene=new T.Scene();
    const dome=new T.Mesh(new T.SphereGeometry(10,32,16),new T.ShaderMaterial({
      side:T.BackSide,
      uniforms:{low:{value:new T.Color(indoor?0x211c18:0x272826)},high:{value:new T.Color(indoor?0x685243:0xe6ebf0)}},
      vertexShader:`varying float elevation;
      void main(){elevation=position.y*.1;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`uniform vec3 low,high;varying float elevation;
      void main(){gl_FragColor=vec4(mix(low,high,smoothstep(-.55,.82,elevation)),1.);}`
    }));
    scene.add(dome);
    const result=generator.fromScene(scene,0,.1,25).texture;
    dome.geometry.dispose();
    dome.material.dispose();
    return result;
  }
  const pair=[bake(true),bake(false)];
  generator.dispose();
  return pair;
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
    const tint=side?[.47,.60,.52]:[1.87,1.49,1.74];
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
  const terrainMaps=Promise.all(['mud/diff','mud/nor_gl','mud/surface','spruce','door','fern','riverbed'].map(async key=>{
    const texture=await new T.TextureLoader().loadAsync(dir+key+'.webp');
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    if(key==='fern'||key==='riverbed'){
      texture.colorSpace=T.SRGBColorSpace;
      texture.anisotropy=4;
    }
    return texture;
  }));
  const dockMaps=Promise.all(['planks','boulder'].flatMap(name=>['diff','nor','rough'].map(async channel=>{
    const t=await new T.TextureLoader().loadAsync('./textures/dock/'+name+'_'+channel+'.jpg');
    if(channel==='diff')t.colorSpace=T.SRGBColorSpace;
    t.wrapS=t.wrapT=T.RepeatWrapping;
    t.anisotropy=8;
    return t;
  })));
  // Start geometry and atlas decoding as each response arrives. Neither
  // depends on the slowest shoreline image or on the material manifest.
  const modelBytes=get('./cabin_gi.glb').then(r=>r.arrayBuffer()).then(b=>{progress(done+=32);return b});
  const modelReady=modelBytes.then(bytes=>loader.parseAsync(bytes,'./'));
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
  u.uWoodScan={value:ground[4]};
  const door=nodes.get('door_wood');
  u.uDoorNormal={value:new T.Vector3()};
  const [warm,cool]=probes(renderer);
  scene.background=new T.Color();
  scene.fog=new T.Fog(0,5,48);
  const haloMap=lampGradient();
  const outside=yard(scene,ground,cool,u,dock,haloMap);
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
        if(tongue){
          // Three depth-separated curtains above the coals. Alpha falls
          // continuously to zero at each boundary and at the moving tips.
          const vertices=[];
          for(const z of [-.14,-.069,.003]){
            for(const [x,y] of [[-1,0],[1,0],[1,1],[-1,0],[1,1],[-1,1]])
              vertices.push(x*.13,-.129+.272*y,z);
          }
          mesh.geometry.dispose();
          mesh.geometry=new T.BufferGeometry();
          mesh.geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
        }
        mesh.material=new T.ShaderMaterial({
          uniforms:{time:clock,burn},transparent:tongue,depthWrite:!tongue,
          side:T.DoubleSide,forceSinglePass:true,
          vertexShader:`varying vec3 p;
          void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
          fragmentShader:`uniform float time,burn;varying vec3 p;
          float hash(vec2 v){return fract(sin(dot(v,vec2(41.27,73.54)))*12457.71);}
          float noise(vec2 v){
            vec2 i=floor(v),f=fract(v); f=f*f*(3.-2.*f);
            return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
          }
          void main(){
            ${tongue?`
            float h=clamp((p.y+.129)/.272,0.,1.);
            vec2 uv=vec2(p.x*24.+p.z*16.,h*1.65-time*1.88);
            uv.x+=h*(noise(uv*1.3)-.5)*1.36;
            float plume=noise(uv)+.33*noise(uv*2.4)+.13*noise(uv*5.2);
            plume*=.78+.22*sin(uv.x*6.+noise(uv*1.7)*3.);
            float density=smoothstep(.10,.57,plume-h*.87+.08);
            density*=(1.-smoothstep(.075,.128,abs(p.x)))*(1.-smoothstep(.57,.99,h))*smoothstep(0.,.08,h);
            gl_FragColor=vec4(mix(vec3(.67,.043,.002),vec3(2.07,.54,.078),density*(1.-h*.42))*burn,density*.64);
            `:`
            vec2 uv=p.xz*58.+p.y*17.;
            float coal=noise(uv)+.42*noise(uv*3.);
            float heat=smoothstep(.42,1.11,coal+.09*sin(time*3.+uv.y));
            gl_FragColor=vec4(vec3(.008)+vec3(1.85,.16,.008)*heat*heat*burn,1.);
            `}
          }`
        });
        return;
      }
      const mat=bindGI(mesh,giAtlas,u,maps,ext,node===door);
      if(node.name==='interior'&&/^GI_(quilt_olive|linen_cream)$/.test(mat.name))mat.vertexColors=true;
      if(node.name==='stove_firebox'&&mat.name==='GI_log'){
        mat.color.multiplyScalar(.16);
        mat.emissive.setRGB(.12,.022,.006);
        glows.push([mat,'stove_fire',.62]);
      }
      if(node.name==='loft_ladder'&&mat.name==='GI_oak')mat.color.multiplyScalar(.62);
      mat.envMap=ext?cool:warm;
      materials.push([mat,ext]);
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
  const mist=lampMist(scene,lamps,haloMap);
  const smoke=chimneySmoke(scene);
  const point=(hex,x,y,z,r)=>{
    const light=new T.PointLight(hex,0,r);
    light.position.set(x,y,z);
    scene.add(light);
    return light;
  };
  // Upload only to the aperture-aware BRDF, never to the global light list.
  const fire=new T.PointLight(0xff7a34,0,1.65);
  fire.position.copy(u.uFirePos.value);
  u.uFireColor={value:fire.color};
  u.uFireRange={value:fire.distance};
  const shadow=porchCache(nodes,u);
  const sunShadow=sunCache(nodes,outside,u);
  const fill=point(0xfff0dd,0,1.78,0,3);
  const sky=new T.HemisphereLight(0xe0efff,0x66534a),sun=new T.DirectionalLight(0xfff2d6);
  const sunDir=u.sunDir.value,sunColor=u.sunColor.value;
  const moonDir=new T.Vector3(.36,.46,.81).normalize();
  const afternoon=new T.Vector3();
  const dayAir=new T.Color(.59,.73,.85),cloudAir=new T.Color(.48,.57,.67);
  const noon=new T.Color(1,.89,.735),sunset=new T.Color(1,.42,.145),moon=new T.Color(.41,.62,1);
  const nightHaze=new T.Color(.019,.034,.069),eveningHaze=new T.Color(.205,.267,.345);
  scene.add(sky,sun);
  const env={hour:18,weather:'Rain'};
  const flame=nodes.get('stove_fire');
  function update(t,toggles){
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
    flame.scale.y=flicker;
    flame.position.y=.62+.10*(flicker-1);
    flame.rotation.z=.025*Math.sin(11*t);
    burn.value=heat;
    u.uStoveOpen.value=.5+nodes.get('stove_door').rotation.y/(Math.PI/2);
    u.uFirePower.value=fire.intensity=.074*heat;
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
    if(clear){
      const hourAngle=(env.hour-12)*Math.PI/12;
      sunDir.set(-Math.sin(hourAngle),.085+.86*Math.cos(hourAngle),.18+.08*Math.cos(hourAngle))
        .lerp(moonDir,nightClear).normalize();
      if(dryDay>0){
        // At 15:00 clear the upstream canopy while keeping the west wall in shade.
        afternoon.set(.566*Math.sin(hourAngle),1.025*Math.cos(hourAngle),.77).normalize();
        sunDir.lerp(afternoon,dryDay).normalize();
      }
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
    sun.intensity=clear?2.03*clearDay+.52*dusk+.105*nightClear:level*.24;
    sky.intensity*=1-dryDay*(clear?.60:.28);
    u.uSunGain.value=1+dryDay*(clear?.69:-.76);
    const ibl=level*.56*(1-.35*nightClear);
    for(const [mat,ext] of materials)mat.envMapIntensity=ext?ibl:.095*level+.057*(ground+loft);
    const twilight=1-Math.abs(2*daylight-1);
    scene.background.setRGB(.47+.34*twilight,.64-.05*twilight,.83-.27*twilight).multiplyScalar(level);
    if(clear)scene.background.setRGB(.43,.62,.84).multiplyScalar(level).lerp(eveningHaze,dusk).lerp(nightHaze,nightClear);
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
    outside.update(t,wet,ibl,scene.background,daylight,far);
    smoke(t,heat,wet,daylight,scene.fog.color,Math.max(Math.abs(camera.position.x),Math.abs(camera.position.z))>2.05);
  }
  // Loft bedding and furniture cannot be seen through the ground-floor
  // entrance below the continuous deck. Keep the roof and wall lining.
  const upstairs=[];
  nodes.get('interior').traverse(o=>{
    if(!o.isMesh)return;
    o.geometry.computeBoundingBox();
    if(o.geometry.boundingBox.min.y>=2.26&&!/deck|log|iron/.test(o.material.name))upstairs.push(o);
  });
  for(const [id,o] of nodes)if(/^(loft_cabinet|bedside_drawer|ceiling_light_loft)/.test(id))upstairs.push(o);
  const pipeline=optics(renderer,scene,camera,outside,upstairs,shadow,sunShadow,u.uOutGrade,[...ground,...dock,...atlases]);
  pipeline.foldVertices=foldVertices;
  mark('materials');
  progress(91);
  return {scene,camera,nodes,model,lamps,env,update,pipeline,obstacles:outside.obstacles};
}

// Linear scene and separable half-size highlight blur. Only the final pass
// runs the display transform, so intensity above white survives extraction.
function optics(renderer,scene,camera,outside,upstairs,shadow,sunShadow,uOutGrade,uploads){
  const target=(depthBuffer=false)=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer});
  const hdr=target(true), horizontal=target(), vertical=target();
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
  const step={value:new T.Vector2()};
  function pass(source,body){
    const mat=new T.ShaderMaterial({
      uniforms:{source:{value:source.texture},glow:{value:vertical.texture},pixel:step},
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
    vec3 tap(float offset){
      vec3 c=texture2D(source,st+axis*offset).rgb;
#ifdef EXTRACT
      float peak=max(c.r,max(c.g,c.b));
      c*=max(0.,peak-1.35)/max(.001,peak);
#endif
      return c;
    }
    void main(){
      vec3 b=.227027*tap(0.)+.316216*(tap(1.385)+tap(-1.385))+.07027*(tap(3.231)+tap(-3.231));
      gl_FragColor=vec4(b,1.);
    }`;
  const x=pass(hdr,'#define EXTRACT\n#define axis vec2(pixel.x,0.)\n'+blur);
  const y=pass(horizontal,'#define axis vec2(0.,pixel.y)\n'+blur);
  const final=pass(hdr,`
    uniform float uOutGrade;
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
#include <tonemapping_fragment>
#include <colorspace_fragment>
    }`);
  final.material.uniforms.uOutGrade=uOutGrade;
  function resize(){
    const {width:w,height:h}=renderer.domElement;
    hdr.setSize(w,h);
    horizontal.setSize(Math.ceil(w/2),Math.ceil(h/2));
    vertical.setSize(horizontal.width,horizontal.height);
    step.value.set(2.7/w,2.7/h);
  }
  resize();
  renderer.info.autoReset=false;
  function post(){
    renderer.setRenderTarget(horizontal);
    renderer.render(x,ortho);
    renderer.setRenderTarget(vertical);
    renderer.render(y,ortho);
    renderer.setRenderTarget(null);
    renderer.render(final,ortho);
  }
  return {resize,post,shadow,sunShadow,mirrorOn:outside.mirrorOn,async prepare(){
    renderer.setRenderTarget(hdr);
    const compilation=renderer.compileAsync(scene,camera);
    // Queue terrain uploads while the driver is linking material programs.
    for(const texture of uploads)renderer.initTexture(texture);
    await compilation;
    renderer.setRenderTarget(null);
  },draw(){
    renderer.info.reset();
    const p=camera.position;
    const outdoors=Math.max(Math.abs(p.x),Math.abs(p.z))>2.05;
    for(const o of upstairs)o.visible=!outdoors;
    shadow.draw(renderer);
    sunShadow.draw(renderer,camera);
    outside.reflect(renderer,camera);
    renderer.setRenderTarget(hdr);
    renderer.render(scene,camera);
    this.post();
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
  // Wide soft Gaussian puff texture using the existing SpriteMaterial shader (+0 programs).
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d'),grad=ctx.createRadialGradient(32,32,2,32,32,32);
  for(const [stop,alpha] of [[0,.95],[.35,.62],[.68,.22],[1,0]])
    grad.addColorStop(stop,'rgba(255,255,255,'+alpha+')');
  ctx.fillStyle=grad;
  ctx.fillRect(0,0,64,64);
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
    tint.copy(fogColor).multiplyScalar(1.38+.38*daylight).addScalar(.08+.12*daylight);
    for(const p of puffs){
      p.sprite.visible=active;
      if(!active)continue;
      const age=((t/period)+p.phase)%1;
      const rise=age*3.85;
      const sway=Math.sin(t*.65+p.seed+age*4.1)*(.10+.26*age);
      const drift=(wet?.88:.48)*age*age;
      p.sprite.position.set(2.42+drift+sway*.55,3.46+rise,-1.52+.36*drift+sway*.38);
      p.sprite.scale.setScalar(.24+age*(1.12+.26*wet));
      const envAlpha=Math.sin(Math.min(1,age*5.5)*Math.PI*.5)*Math.pow(1-age,1.35);
      p.mat.color.copy(tint);
      p.mat.opacity=Math.min(1,heat)*.22*envAlpha*(wet?.78:1);
    }
  };
}
