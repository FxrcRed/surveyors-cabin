import * as T from 'three';
import {receiveSun} from './gi-sun.js';

// One omnidirectional cache for the bare lantern. Only render the shared
// shell and hinged leaf, independently of the viewer and mirror frusta.
export function porchCache(nodes,u){
  const target=new T.WebGLCubeRenderTarget(512,{format:T.RedFormat,type:T.HalfFloatType,
    minFilter:T.NearestFilter,magFilter:T.NearestFilter,generateMipmaps:false});
  u.uDistance.value=target.texture;
  const eye=new T.CubeCamera(.015,9,target),casters=new T.Scene(),pairs=[];
  eye.position.copy(u.uLantern.value);
  casters.background=new T.Color(1,1,1);
  const depth=new T.ShaderMaterial({side:T.DoubleSide,toneMapped:false,
    uniforms:{origin:u.uLantern},
    vertexShader:`varying vec3 p;
    void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:`varying vec3 p;uniform vec3 origin;
    void main(){gl_FragColor=vec4(vec3(length(p-origin)/9.),1.);}`});
  const door=nodes.get('door_wood');
  for(const group of [nodes.get('shell'),door])group.traverse(m=>{
    if(!m.isMesh||m.material.transparent)return;
    const proxy=new T.Mesh(m.geometry,depth);
    proxy.matrixAutoUpdate=false;
    casters.add(proxy);
    pairs.push([m,proxy]);
  });
  let angle,enabled=false,renders=0;
  return {get renders(){return renders},draw(renderer){
    if(!u.uPorch.value){enabled=false;return}
    if(enabled&&angle===door.rotation.y)return;
    for(const [src,dst] of pairs){
      src.updateWorldMatrix(true,false);
      dst.matrix.copy(src.matrixWorld);
      dst.matrixWorldNeedsUpdate=true;
    }
    eye.update(renderer,casters);
    angle=door.rotation.y;
    enabled=true;
    renders++;
  }};
}

export const porchGLSL=`
uniform float uPorch,uEntry,uOpen;
uniform vec3 uLantern;
uniform samplerCube uDistance;
float visibleTap(vec3 ray,float r){
  return smoothstep(r-.018,r-.003,textureCube(uDistance,ray).r*9.);
}
float visibility(vec3 p,vec3 n){
  vec3 ray=p-uLantern;
  float r=length(ray);
  ray+=n*(.005+.005*r);
  r=length(ray);
  vec3 a=normalize(cross(ray,abs(ray.y)<.9*r?vec3(0,1,0):vec3(1,0,0)));
  vec3 b=cross(ray/r,a);
  a*=.006*r;b*=.006*r;
  return .2*(visibleTap(ray,r)+visibleTap(ray+a,r)+visibleTap(ray-a,r)+visibleTap(ray+b,r)+visibleTap(ray-b,r));
}
// Intersect the segment from source to receiver with a rotating vertical leaf.
float panelTransmission(vec3 src,vec3 p,vec2 hinge,vec2 axis,vec3 bounds){
  vec2 n=vec2(-axis.y,axis.x);
  float den=dot(p.xz-src.xz,n);
  if(abs(den)<.00001)return 1.;
  float t=dot(hinge-src.xz,n)/den;
  if(t<=0.||t>=.9999)return 1.;
  vec3 hit=mix(src,p,t);
  float x=dot(hit.xz-hinge,axis);
  float edge=min(min(x,bounds.x-x),min(hit.y-bounds.y,bounds.z-hit.y));
  return 1.-smoothstep(-.006,.001,edge);
}
float doorSpill(vec3 p){
  if(uEntry*uOpen<=0.||p.z<1.9)return 0.;
  vec3 src=vec3(.015,2.05,1.236);
  vec3 hit=mix(src,p,(1.9-src.z)/(p.z-src.z));
  float aperture=1.-smoothstep(.46,.49,abs(hit.x));
  float a=uOpen*1.57079633;
  return uEntry*aperture*panelTransmission(src,p,vec2(-.49,1.9),vec2(cos(a),sin(a)),vec3(.98,.145,2.17))
    *max(0.,normalize(src-p).y)/dot(src-p,src-p);
}
`;
// Evaluate with Three's GGX BRDF, outside its unoccluded point-light loop.
export function porchDirect(p){
  return `
  if(uPorch>0.){
    vec3 ray=uLantern-${p};
    float r2=dot(ray,ray);
    if(r2<49.){
      IncidentLight lamp;
      lamp.direction=mat3(viewMatrix)*normalize(ray);
      lamp.color=vec3(1.,.48,.19)*uPorch*visibility(${p},inverseTransformDirection(normalize(vNormal),viewMatrix))
        *7.6*(1.-smoothstep(16.,49.,r2))/(.24+r2);
      lamp.visible=true;
      RE_Direct(lamp,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
    }
  }`;
}

export function lightingUniforms(lamps) {
  const u = {uDistance:{value:null},uLantern:{value:new T.Vector3(.8,1.8,2.2)},
    uFirePos:{value:new T.Vector3(1.45,.58,-1.36)},uFirePower:{value:0},uStoveOpen:{value:1}};
  for (const key of ['sky','fire','ground','upper']) u['uW_'+key] = {value:0};
  u.uSkyTint = {value:new T.Color()};
  u.uWet = {value:0};
  u.uClear = {value:0};
  u.uDaylight = {value:0};
  u.uOutGrade = {value:0};
  u.uSunShadow={value:null};
  u.uSunMatrix={value:new T.Matrix4()};
  u.uSunEnabled={value:0};
  u.uSunGain={value:1};
  u.uSunFade={value:0};
  u.sunDir = {value:new T.Vector3()};
  u.sunColor = {value:new T.Color()};
  u.dusk = {value:0};
  u.nightClear = {value:0};
  u.uEntry = {value:0};
  u.uWall = {value:0};
  u.uPorch = {value:0};
  u.uOpen = {value:1};
  u.uLamps = {value:lamps.map(o=>new T.Vector4(...o.userData.pos,0))};
  return u;
}

// Split each shared bake by local influence. Normalization preserves the all-on bake.
const common = porchGLSL+`
varying vec3 vGiWorld;
varying vec2 vUv1;
uniform float uW_sky, uW_fire, uW_ground, uW_upper, uWet;
uniform float uClear,uDaylight,nightClear;
uniform vec3 sunDir;
uniform vec3 uSkyTint;
uniform vec4 uLamps[10];
uniform float uDeck,uEnamel,uCloth,uRoof,uShell,uDoor,uWall,uIron,uStone,uQuilt,uSteel;
uniform vec3 uDoorNormal;
uniform float uLog,uEnd;
uniform sampler2D uWoodScan;
uniform vec3 uFirePos,uFireColor;
uniform float uFireRange;
uniform float uStoveOpen,uFirePower;
float fireboxAperture(vec3 p,vec3 source){
  if(uStoveOpen<=0.||p.z< -1.21)return 0.;
  vec3 d=p-source;
  vec2 q=source.xy+d.xy*((-1.207-source.z)/d.z);
  vec2 rim=smoothstep(vec2(1.27,.43),vec2(1.29,.45),q)*(1.-smoothstep(vec2(1.56,.77),vec2(1.59,.79),q));
  float a=uStoveOpen*1.57079633;
  return rim.x*rim.y*panelTransmission(source,p,vec2(1.588,-1.207),vec2(-cos(a),sin(a)),vec3(.37,.43,.79));
}
vec2 localWeights(vec3 p,out vec2 nearby){
  nearby=vec2(0.);
  vec2 total=vec2(0.), lit=vec2(0.);
  for(int i=0;i<10;i++){
    vec3 d=p-uLamps[i].xyz;
    float r=.24+dot(d,d);
    vec2 w=(i<7?vec2(1.,0.):vec2(0.,1.))/(r*r);
    if(i>=7 && (uLamps[i].z>2.)!=(uShell>.5)) w*=.012;
    total+=w;
    lit+=w*uLamps[i].w;
    nearby+=w*r*uLamps[i].w;
  }
  return lit/total;
}
#ifdef GI_STATIC
uniform sampler2D uLmSky,uLmFire,uLmGround,uLmUpper;
uniform vec4 uRanges;
vec3 decodeGI(sampler2D lm,float rangeK){
  vec4 s=texture2D(lm,vUv1);
  vec3 c=s.rgb*s.a;
  return rangeK*c*c;
}
#endif
`;
const bounce = `
float fireGate=uW_fire>0.?fireboxAperture(vGiWorld,vec3(1.42,.652,-1.36)):0.;
float specGate=uFirePower>0.?fireboxAperture(vGiWorld,uFirePos):0.;
if(uFirePower*specGate>0.){
  PointLight source;
  source.position=(viewMatrix*vec4(uFirePos,1.)).xyz;
  source.distance=uFireRange; source.decay=2.;
  source.color=uFireColor*uFirePower*specGate;
  IncidentLight fire;
  getPointLightInfo(source,geometryPosition,fire);
  vec3 before=reflectedLight.directDiffuse;
  RE_Direct(fire,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
  reflectedLight.directDiffuse=before;
}
if(uShell>.5){${porchDirect('vGiWorld')}}
vec2 nearby;
vec2 weights=localWeights(vGiWorld,nearby)*vec2(uW_ground,uW_upper);
vec3 sky=uSkyTint*uW_sky*mix(uOpen,1.,uShell);
// Keep dry daytime and dusk shell logs anchored to the moody northern palette
// without affecting rain, night Overcast porch diff (uW_sky~0.223), or indoor bounce.
sky*=mix(1.,.27-.07*uClear,dryDayShell);
sky*=skyAO*mix(1.,mix(.62,.27,uClear),exteriorDay);
if(uShell>.5){
  sky*=mix(vec3(1.),vec3(.54,.64,.8),nightClear);
  // Cool the sky-lit side of the timbers without tinting local lamp spill.
  float lee=1.-smoothstep(.18,.76,dot(worldN,sunDir));
  sky*=mix(vec3(1.),vec3(.70,.77,.86),key*lee*max(uLog,uRoof));
}
#ifdef GI_STATIC
  // The inner log/deck draw also contains exposed tails beyond the cabin.
  float tails=(1.-uShell)*smoothstep(1.78,1.9,max(abs(vGiWorld.x),abs(vGiWorld.z)));
  vec3 gi=sky*mix(6.,1.,uShell)*decodeGI(uLmSky,uRanges.x)
    +fireGate*uW_fire*(1.-.48*smoothstep(.64,1.48,vGiWorld.y))*decodeGI(uLmFire,uRanges.y)
    +weights.x*decodeGI(uLmGround,uRanges.z)
    +weights.y*decodeGI(uLmUpper,uRanges.w);
  gi*=1.-tails*.92;
  // Preserve some bounced light in narrow recesses below the atlas resolution.
  float story=smoothstep(2.23,2.38,vGiWorld.y);
  float spill=mix(nearby.x*uW_ground,nearby.y*uW_upper,story);
  gi+=vec3(1.,.91,.80)*(.015*spill/(1.+spill*.38))*(1.-uShell)*smoothstep(.0001,.012,gi.r);
#else
  float loft=smoothstep(2.23,2.38,vGiWorld.y);
  float outside=uShell*step(1.,max(abs(vGiWorld.x)/1.78,abs(vGiWorld.z)/1.85));
  float entry=distance(vGiWorld,vec3(0.,1.3,1.88));
  float hearth=distance(vGiWorld,vec3(1.4,.62,-1.3));
  float heightAO=.50+.50*smoothstep(.25,1.85,vGiWorld.y);
  float cornerAO=1.-.46*smoothstep(1.0,1.65,max(abs(vGiWorld.x),abs(vGiWorld.z)));
  float liveAO=mix(heightAO*cornerAO,1.,outside);
  vec3 gi=mix(sky*vec3(1.,.92,.84)*(.012+.12/(1.+entry*entry*3.)),uSkyTint*uW_sky*.46,outside);
  gi+=vec3(1.,.9,.78)*mix(weights.x*.075,weights.y*.095,max(loft,outside));
  gi+=vec3(1.,.27,.055)*fireGate*uW_fire*.041/(.16+hearth*hearth)*(1.-loft);
  gi*=liveAO*(.72+.28*max(0.,inverseTransformDirection(normal,viewMatrix).y));
#endif
vec3 wn=inverseTransformDirection(normal,viewMatrix);
if(uDoor>.5)gi=gi*.58+uWet*vec3(.061,.048,.04)*(.6-.38*wn.x);
if(uShell>.5 && uDoor<.5 && vGiWorld.y<.21)gi+=vec3(5.4,2.54,1.08)*max(0.,wn.y)*doorSpill(vGiWorld);
// Cycles diffuse pass with color disabled already contains the Lambert factor.
// Compress multi-bounce falloff and white-balance incandescent light before ACES.
gi+=vec3(1.,.83,.69)*.00125*(1.-uShell)*step(max(abs(vGiWorld.x),abs(vGiWorld.z)),1.8)*(uW_ground+uW_upper);
// Recover wall sconce contrast compressed by the grouped ground bake.
gi*=1.+uWall*(1.-uShell)*.56/(1.+dot(vGiWorld-vec3(-1.38,1.7,-.60),vGiWorld-vec3(-1.38,1.7,-.60))*3.);
float lum=dot(gi,vec3(.3,.59,.11));
vec3 adapted=mix(gi,vec3(lum),.32*(1.-uShell))*( .95+.65/(.098+sqrt(lum)));
if(uCloth>.5){
  // Thin cloth transmits broad doorway light, avoiding noisy per-texel leaks.
  vec3 fabricLight=sky*vec3(.12,.11,.10)+vec3(1.,.88,.73)*(nearby.x*uW_ground)*.04;
  adapted=mix(fabricLight,min(adapted,fabricLight*1.8),.18);
  reflectedLight.indirectSpecular*=.24;
}
if(uEnamel>.5){
    float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),3.);
    adapted*=.74+.36*rim;
    // Recess occlusion between the washstand drain and rolled lip.
    if(all(lessThan(abs(vGiWorld-vec3(-.85,.90,1.61)),vec3(.21,.055,.13)))){
      float lip=smoothstep(.86,.938,vGiWorld.y);
      adapted*=.32+.96*lip;
      reflectedLight.indirectSpecular*=.56+lip;
    }
    reflectedLight.indirectSpecular+=vec3(.14,.13,.12)*rim*lum;
  }
  if(uQuilt>.5)adapted=mix(adapted,sqrt(adapted)*.54,.26);
  if(uIron>.5){
    float rim=pow(1.-abs(dot(normal,normalize(vViewPosition))),3.);
    reflectedLight.indirectSpecular+=adapted*vec3(.061,.056,.05)*(.61+rim);
  }
  reflectedLight.indirectDiffuse+=adapted*material.diffuseColor;
`;

export function bindGI(mesh,atlas,uniforms,maps,exterior,door) {
  const mat = mesh.material = mesh.material.clone();
  // GLTFLoader defaults metallicFactor to 1. Preserve the shared ORM blue channel.
  const packedORM = !!(mat.metalnessMap && mat.metalnessMap === mat.roughnessMap);
  if(packedORM)mat.metalnessMap=null;
  if(mat.map){
    mat.map.colorSpace=T.SRGBColorSpace;
    mat.map.anisotropy=8;
  }
  if(mat.normalMap){
    const strength=({GI_oak:.48,GI_end:.50,GI_deck:.62,GI_boards:.70,GI_floor:.70,GI_log:.84,GI_roof:.76,GI_stone:.78,GI_iron:.55})[mat.name]
      ??(/left|right|towel|rug|fabric|pillow|quilt|linen|blanket|sheet/.test(mat.name)?.48:.82);
    mat.normalScale.set(strength,Math.sign(mat.normalScale.y||1)*strength);
    mat.normalMap.anisotropy=4;
  }
  if(mat.name==='GI_door')mat.color.multiply(new T.Color(1.49,1.39,1.28));
  if(/^GI_(left|right)$/.test(mat.name))mat.color.multiply(new T.Color(.63,.75,.88));
  const reflectance={
    GI_linen_cream:[.91,.68,.46],GI_towel_cream:[.98,.84,.71],
    GI_enamel_white:[1.04,.93,.82],GI_map:[1.46,1.05,.86],
    GI_deck:[1.77,1.12,.695],GI_boards:[1.19,1.05,.96],
    GI_oak:[1.22,1.09,.95],GI_log:[1.06,.98,1.04]
  }[mat.name];
  if(!exterior&&reflectance)mat.color.multiply(new T.Color(...reflectance));
  if(mat.name==='GI_enamel_white')mat.roughness=.19;
  if (mat.transparent) mat.depthWrite=false;
  const values = {...uniforms,uDeck:{value:+(mat.name==='GI_deck')},uEnamel:{value:+(mat.name==='GI_enamel_white')},uCloth:{value:+/^GI_(left|right)$/.test(mat.name)},uRoof:{value:+(mat.name==='GI_roof')},uShell:{value:+exterior},uDoor:{value:+door}};
  values.uIron={value:+(mat.name==='GI_iron')};
  values.uSteel={value:+(mat.name==='GI_steel')};
  values.uStone={value:+(mat.name==='GI_stone'&&exterior)};
  values.uQuilt={value:+(mat.name==='GI_quilt_olive')};
  values.uLog={value:+(atlas==='shell'&&mat.name==='GI_log')};
  values.uEnd={value:+(atlas==='shell'&&mat.name==='GI_end')};
  if (atlas) {
    const ranges=[];
    for(const [key,channel] of Object.entries({Sky:'sky',Fire:'fire',Ground:'lamps_ground',Upper:'lamps_upper_porch'})){
      const {texture,maxRange}=maps[atlas+'_'+channel];
      values['uLm'+key]={value:texture};
      ranges.push(maxRange);
    }
    values.uRanges={value:new T.Vector4(...ranges)};
  } else {
    // AO stays in part space. Attenuate recessed/back faces and lower contact edges.
    const g=mesh.geometry, {position,normal}=g.attributes;
    g.computeBoundingBox();
    const box=g.boundingBox, center=box.getCenter(new T.Vector3());
    const rgb=new Float32Array(position.count*3), v=new T.Vector3(), n=v.clone();
    for(let i=0;i<position.count;i++){
      v.fromBufferAttribute(position,i);
      const h=(v.y-box.min.y)/Math.max(.001,box.max.y-box.min.y);
      const facing=n.fromBufferAttribute(normal,i).dot(v.sub(center).normalize());
      rgb.fill(.78+.12*facing+.10*Math.min(1,h*6),i*3,i*3+3);
    }
    g.setAttribute('color',new T.BufferAttribute(rgb,3));
    mat.vertexColors=true;
  }
  mat.customProgramCacheKey=()=>(atlas?'cycles-static':'cycles-live')+(packedORM?'-orm':'');
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,values);
    if(packedORM)s.fragmentShader=s.fragmentShader.replace('#include <metalnessmap_fragment>',`
float metalnessFactor = metalness;
#ifdef USE_ROUGHNESSMAP
  metalnessFactor *= texelRoughness.b;
#endif
`);
    receiveSun(s,'vGiWorld','uShell>.5');
    s.vertexShader=`attribute vec2 uv1;
varying vec2 vUv1;
varying vec3 vGiWorld;
`+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
vUv1=uv1;
vGiWorld=(modelMatrix*vec4(position,1.)).xyz;
`);
    s.fragmentShader=(atlas?'#define GI_STATIC\n':'')+common+s.fragmentShader
      .replace('#include <roughnessmap_fragment>',`
#include <roughnessmap_fragment>
float dryDayShell=uShell*(1.-uWet)*smoothstep(.30,1.15,uW_sky);
float exteriorDay = dryDayShell * smoothstep(.45, .85, uDaylight);
float skyAO=1.;
if(exteriorDay>0.){
  float roofY=max(2.24,4.35-.80*abs(vGiWorld.x));
  float gap=max(0.,roofY-vGiWorld.y);
  float inset=min(2.65-abs(vGiWorld.x),2.60-abs(vGiWorld.z));
  float under=smoothstep(0.,.59,inset)*(1.-smoothstep(.03,1.34,gap));
  float eaveAO=1.-.89*under*(1.-uRoof);
  float foundationAO=mix(.34,1.,smoothstep(.10,.55,vGiWorld.y));
  skyAO=mix(1.,eaveAO*foundationAO,exteriorDay);
}
float weatherSide=mix(1.,smoothstep(-.3,.4,dot(inverseTransformDirection(normalize(vNormal),viewMatrix),uDoorNormal)),uDoor);
float wet=uWet*uShell*weatherSide;
float barrel=inverseTransformDirection(normalize(vNormal),viewMatrix).y;
float cavity=1.;
// Three's color_fragment already applies COLOR_0 to the diffuse albedo.
#if defined(GI_STATIC) && (defined(USE_COLOR) || defined(USE_COLOR_ALPHA))
  cavity=vColor.r;
#endif
float film=0.;
if(uStone>.5 && vGiWorld.z>2.){
  vec2 uv=vGiWorld.xz;
  float fleck=.35;
  float grit=.35;
#ifdef USE_MAP
  fleck=texture2D(map,uv*1.35).r;
  grit=texture2D(map,uv.yx*3.2+.37).g;
#endif
  diffuseColor.rgb=vec3(.24,.225,.208)*clamp(.34+fleck*1.9+grit*1.4,.36,1.45)*smoothstep(.093,.115,vGiWorld.y);
  float growth=smoothstep(.42,.74,fleck+grit);
  diffuseColor.rgb*=mix(vec3(1.),mix(vec3(1.52,1.49,1.44),vec3(1.16,1.24,1.04),growth),exteriorDay);
  roughnessFactor=.72-wet*.30+grit*.26;
}
if(uIron>.5){
  float patina=texture2D(uWoodScan,vec2(vGiWorld.x+vGiWorld.z,vGiWorld.y)*3.7).g;
  diffuseColor.rgb+=vec3(.022,.020,.018)*(.48+2.1*patina);
  roughnessFactor=clamp(.42+patina*.85,.40,.72);
}
if(uSteel>.5 && abs(vGiWorld.x+.85)<.14 && vGiWorld.y>1.56 && vGiWorld.y<1.975 && vGiWorld.z>1.59){
  diffuseColor.rgb=vec3(.82,.85,.86);
  roughnessFactor=.05;
}
if(uQuilt>.5){
  vec2 f=vec2(vGiWorld.x+vGiWorld.z,vGiWorld.x-vGiWorld.z)*6.7;
  vec2 stitch=abs(fract(f)-.5);
  float fw=max(fwidth(f.x),fwidth(f.y));
  float sLine=smoothstep(.008,.09+fw,min(stitch.x,stitch.y));
  diffuseColor.rgb*=.94+.11*mix(sLine,1.,smoothstep(.15,.45,fw));
}
vec2 woodUV=vec2(-vGiWorld.y,vGiWorld.x+vGiWorld.z);
#ifdef USE_MAP
  if(uLog>.5){
    // The wet timber scan runs along V. Follow the horizontal barrel.
    woodUV+=vec2(.004*sin(4.*woodUV.y+woodUV.x*11.),0.);
    float broad=texture2D(uWoodScan,woodUV*vec2(.38,.29)+.41).r;
    float grain=texture2D(uWoodScan,woodUV*vec2(.94,.64)).r;
    float pore=.7;
#ifdef USE_ROUGHNESSMAP
    pore=texture2D(roughnessMap,woodUV*.61).g;
#endif
    float peel=smoothstep(.54,.91,pore+.13*sin(39.*woodUV.y+grain*43.+broad*39.+woodUV.x*11.));
    film=wet*smoothstep(.09,.48,barrel)*(1.-.69*peel);
    float shoulder=smoothstep(-.74,.19,barrel);
    float fibre=clamp(.05+grain*4.2+broad*2.77,.19,1.78);
    float barrelTone=mix(mix(.14,1.14,shoulder),mix(.62,.84,shoulder),exteriorDay);
    diffuseColor.rgb*=vec3(1.21,1.03,.84)*barrelTone*fibre;
    float grey=dot(diffuseColor.rgb,vec3(.32,.56,.12));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(grey),.37*exteriorDay);
    float course=floor((vGiWorld.y-.10)*4.8);
    float age=.066*sin(course*17.13)+.038*sin(woodUV.y*2.3+course*9.4);
    vec3 timber=mix(vec3(.56,.56,.57),vec3(.62,.63,.65),uClear);
    diffuseColor.rgb*=mix(vec3(1.),timber*(1.+age)/(1.+.21*max(0.,fibre-1.)),exteriorDay);
    roughnessFactor=mix(roughnessFactor,.39,film);
  }
  if(uEnd>.5){
    vec2 tileUv=fract(vMapUv*vec2(3.,2.));
    float radius=length(tileUv-.5)*2.;
    float bevel=1.-.36*smoothstep(.86,.99,radius);
    float rings=texture2D(map,vMapUv).r;
    diffuseColor.rgb*=vec3(1.36,1.25,1.12)*clamp(.48+3.2*rings,.54,1.42)*bevel;
    diffuseColor.rgb*=mix(vec3(1.),vec3(.38,.36,.34)*(.84+.22*(1.-rings))*(.74+.26*smoothstep(.07,.56,radius))*(.74+.26*uClear),dryDayShell);
  }
  if(uDeck>.5 && inverseTransformDirection(normalize(vNormal),viewMatrix).y<-.55){
    // Follow the actual 26 board joints, with a narrow bevel shadow.
    float board=vGiWorld.z*(26./5.21);
    float joint=abs(fract(board+.5)-.5);
    float bfw=fwidth(board);
    float jShade=smoothstep(.004,.024+bfw,joint);
    diffuseColor.rgb*=(.94+.082*sin(floor(board)*12.914))*(.28+.72*mix(jShade,1.,smoothstep(.2,.5,bfw)));
  }
  if(uCloth>.5){
    vec2 weave=vMapUv*vec2(370.,945.);
    float cfw=max(fwidth(weave.x),fwidth(weave.y));
    float wPat=sin(weave.x*3.14)*cos(weave.y*3.14);
    diffuseColor.rgb*=.93+.11*wPat*(1.-smoothstep(.2,.6,cfw));
  }
  if(uDoor>.5){
    float plank=dot(vGiWorld.xz-vec2(-.49,1.9),vec2(uDoorNormal.z,-uDoorNormal.x));
    float board=floor(plank/.196);
    vec2 grain=vec2(plank*.74+board*.31,vGiWorld.y*.32);
    float fiber=texture2D(map,grain).r;
    diffuseColor.rgb*=clamp(.49+fiber*3.9,.27,1.63)*(.94+.19*sin(board*4.));
    float pCoord=plank/.196;
    float seam=abs(fract(pCoord+.5)-.5);
    float pfw=fwidth(pCoord);
    float sShade=smoothstep(.008,.038+pfw,seam);
    diffuseColor.rgb*=mix(.24,1.,mix(sShade,1.,smoothstep(.25,.6,pfw)))*(1.-wet*.48*(1.-smoothstep(.14,.82,vGiWorld.y)));
    diffuseColor.rgb*=mix(vec3(1.),vec3(.49,.48,.46)*(1.-.53*uClear),exteriorDay);
  }
  if(uRoof>.5){
    float streak=texture2D(map,vMapUv*vec2(2.,.6)).r;
    diffuseColor.rgb*=vec3(.68,.64,.59)*(.58+streak*3.4);
    diffuseColor.rgb*=mix(vec3(1.),vec3(.56,.54,.52),exteriorDay);
    roughnessFactor=clamp(roughnessFactor*(.68+streak*1.65),.38,.95);
  }
#endif
#ifdef USE_ROUGHNESSMAP
  diffuseColor.rgb*=mix(.66,1.,texture2D(roughnessMap,vRoughnessMapUv).r);
#endif
roughnessFactor=mix(roughnessFactor,max(.24,roughnessFactor*.58),wet);
if(uEnd>.5)roughnessFactor=.66;
diffuseColor.rgb*=1.-wet*(.64-.60*uDoor-.22*uStone);
diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.3,.6,.1))),.035);
`).replace('#include <normal_fragment_maps>',`
#include <normal_fragment_maps>
#ifdef USE_NORMALMAP
if(uStone>.5&&vGiWorld.z>2.){
  vec2 grit=texture2D(normalMap,vGiWorld.xz*2.7).rg*2.-1.;
  normal=normalize(normalize(vNormal)+mat3(viewMatrix)*vec3(grit.x,0.,grit.y)*1.4);
}
if(uLog>.5){
  vec2 grooves=texture2D(normalMap,woodUV*vec2(.54,.42)).rg*2.-1.;
  vec3 axis=vec3(0.,1.,0.);
  vec3 n=normalize(vNormal);
  vec3 across=mat3(viewMatrix)*axis;
  normal=normalize(mix(n,normal,.29)+1.45*(grooves.x*(across-n*dot(n,across))+grooves.y*cross(n,across)));
}
#endif
`).replace('#include <lights_fragment_end>',`
#include <lights_fragment_end>
// Apply the clear-weather key before the independent, occluded porch light.
float key=uClear*uDaylight*uShell;
reflectedLight.directDiffuse*=.09*uShell+key*(.34+.16*uLog+.22*uRoof);
reflectedLight.directDiffuse*=1.+.82*exteriorDay*uClear;
reflectedLight.directSpecular*=1.-wet*.47;
reflectedLight.indirectSpecular*=1.-wet*.58;
vec3 worldN=inverseTransformDirection(normal,viewMatrix);
float skyFacing=max(0.,worldN.y);
float skySheen=pow(skyFacing,5.)*.53;
if(uRoof>.5){
  float facets=pow(max(0.,dot(worldN,normalize(vec3(sign(vGiWorld.x)*.59,.81,.12)))),32.);
  reflectedLight.indirectSpecular+=exteriorDay*(1.-uClear)*facets*vec3(.042,.044,.046);
  skySheen+=facets*(.32+1.25*max(0.,1.-roughnessFactor*2.));
}
reflectedLight.indirectSpecular+=wet*vec3(.011,.0125,.0145)*skySheen*(1.-.42*uStone);
// Exclude unrestricted outdoor direct specular in a closed room.
reflectedLight.directSpecular*=max(uShell,uOpen);
reflectedLight.indirectDiffuse*=.09*uShell;
reflectedLight.indirectDiffuse*=mix(skyAO,1.2,exteriorDay*uStone);
reflectedLight.indirectSpecular*=skyAO*mix(1.,mix(.46,.90,uRoof),exteriorDay);
`+bounce+`
if(uLog>.5){
  bool wallCore=abs(vGiWorld.x)<1.84&&abs(vGiWorld.z)<1.84&&abs(barrel)>.92;
  if(!gl_FrontFacing||wallCore){
    reflectedLight.directDiffuse=vec3(0.);
    reflectedLight.directSpecular=vec3(0.);
    reflectedLight.indirectDiffuse=vec3(0.);
    reflectedLight.indirectSpecular=vec3(0.);
  }else{
    vec3 eye=normalize(cameraPosition-vGiWorld);
    float fresnel=pow(1.-clamp(dot(eye,worldN),0.,1.),5.);
    float crest=smoothstep(.35,.63,worldN.y);
    float shadow=mix(.09,1.,smoothstep(-.63,.05,barrel));
    reflectedLight.directSpecular*=cavity*shadow*.84;
    reflectedLight.indirectSpecular*=cavity*shadow;
    reflectedLight.indirectSpecular+=film*cavity*crest*(1.-.81*smoothstep(1.76,1.93,vGiWorld.z))*vec3(.024,.028,.033)*(.65+2.*fresnel);
    reflectedLight.indirectDiffuse+=material.diffuseColor*wet*shadow*vec3(.04,.029,.021);
  }
}
if(uEnd>.5){
  reflectedLight.indirectDiffuse+=material.diffuseColor*wet*vec3(.026,.025,.024);
  reflectedLight.indirectSpecular*=.24*cavity;
}
`);

  };
  return mat;
}
