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
  return smoothstep(r-.029,r-.003,textureCube(uDistance,ray).r*9.);
}
float visibility(vec3 p,vec3 n){
  vec3 ray=p-uLantern;
  float r=length(ray);
  ray+=n*(.005+.005*r);
  r=length(ray);
  vec3 a=normalize(cross(ray,abs(ray.y)<.9*r?vec3(0,1,0):vec3(1,0,0)));
  vec3 b=cross(ray/r,a);
  a*=.011*r;b*=.011*r;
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
    float exposure=visibility(${p},inverseTransformDirection(normalize(vNormal),viewMatrix));
    if(r2<49.){
      IncidentLight lamp;
      lamp.direction=mat3(viewMatrix)*normalize(ray);
      lamp.color=vec3(1.,.48,.19)*uPorch*exposure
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
  u.canopyMask={value:null};
  u.uSunMatrix={value:new T.Matrix4()};
  u.uSunEnabled={value:0};
  u.uSunGain={value:1};
  u.uSunFade={value:0};
  u.sunDir = {value:new T.Vector3()};
  u.solarDir = {value:new T.Vector3()};
  u.moonDir = {value:new T.Vector3(.36,.46,.81).normalize()};
  u.sunColor = {value:new T.Color()};
  u.dusk = {value:0};
  u.nightClear = {value:0};
  u.aurora = {value:0};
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
#ifdef GI_STATIC
varying float vWeather;
#endif
uniform float uW_sky, uW_fire, uW_ground, uW_upper, uWet;
uniform float uClear,uDaylight,nightClear;
uniform vec3 sunDir;
uniform vec3 uSkyTint;
uniform vec4 uLamps[10];
uniform float uEnamel,uCloth,uRoof,uShell,uDoor,uWall,uIron,uStone,uQuilt,uSteel,uTowel,uMatte,uWood;
uniform vec3 uDoorNormal;
uniform float uLog,uEnd,uFuel,uNavy,uTail;
float grainNoise(vec3 p){
  vec3 q=fract(p*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yxz+33.33);
  return fract((q.x+q.y)*q.z);
}
float mottle3(vec3 p){
  vec3 q=p+sin(p.yzx*1.17+vec3(1.3,2.7,4.1))*.62;
  return clamp(.5+.36*sin(q.x)*cos(q.y)*cos(q.z*.83)+.18*sin(q.x*1.9-q.y*1.4+q.z*1.7),0.,1.);
}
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
// Keep a single daylight exposure for the log shell. Contact shadow
// already lives in COLOR_0 and the baked irradiance.
float shellExposure=mix(1.,.27-.07*uClear,dryDayShell)*mix(1.,mix(.62,.27,uClear),exteriorDay);
sky*=skyAO*mix(shellExposure,mix(1.,.245-.075*uClear,dryDayShell),uLog);
if(uShell>.5){
  sky*=mix(vec3(1.),vec3(.54,.64,.8),nightClear);
  // Cool the sky-lit side of the timbers without tinting local lamp spill.
  float lee=1.-smoothstep(.18,.76,dot(worldN,sunDir));
  sky*=mix(vec3(1.),vec3(.70,.77,.86),key*lee*max(uLog,uRoof));
}
#ifdef GI_STATIC
  // The inner log/deck draw also contains exposed tails beyond the cabin.
  float tails=(1.-uShell)*smoothstep(1.78,1.9,max(abs(vGiWorld.x),abs(vGiWorld.z)));
  vec3 giUpper=weights.y*decodeGI(uLmUpper,uRanges.w);
  vec3 gi=sky*mix(6.,1.,uShell)*decodeGI(uLmSky,uRanges.x)
    +fireGate*uW_fire*(1.-.48*smoothstep(.64,1.48,vGiWorld.y))*decodeGI(uLmFire,uRanges.y)
    +weights.x*decodeGI(uLmGround,uRanges.z)
    +giUpper;
  gi*=1.-tails*.92;
  giUpper*=1.-tails*.92;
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
  float liveScale=liveAO*(.72+.28*max(0.,inverseTransformDirection(normal,viewMatrix).y));
  vec3 gi=mix(sky*vec3(1.,.92,.84)*(.012+.12/(1.+entry*entry*3.)),uSkyTint*uW_sky*.46,outside);
  vec3 giUpper=vec3(1.,.9,.78)*weights.y*.095*loft*(1.-uShell)*liveScale;
  gi+=vec3(1.,.9,.78)*mix(weights.x*.075,weights.y*.095,max(loft,outside));
  gi+=vec3(1.,.27,.055)*fireGate*uW_fire*.041/(.16+hearth*hearth)*(1.-loft);
  gi*=liveScale;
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
// Preserve warm Edison tungsten color temperature on indoor loft lamps instead of
// encoding orange-brown multipliers into linen albedo.
float upperShare=(1.-uShell)*clamp(dot(giUpper,vec3(.3,.59,.11))/max(.0001,lum),0.,1.);
adapted*=mix(vec3(1.),vec3(1.14,.86,.45),upperShare);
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
  if(uSteel>.5||uNavy>.5){
    float bright=step(1.5,uSteel);
    vec3 V=normalize(cameraPosition-vGiWorld);
    vec3 N=normalize(wn);
    float NdotV=clamp(dot(N,V),.001,1.);
    vec3 F0=min(vec3(.86),mix(vec3(.34,.35,.37)*steelPatina,vec3(.76,.78,.80),bright));
    if(uNavy>.5){
      F0=vec3(.045);
      float rim=pow(1.-NdotV,3.);
      reflectedLight.indirectSpecular+=adapted*vec3(.095,.136,.19)*rim;
    }
    vec3 F=F0+(vec3(1.)-F0)*pow(1.-NdotV,5.);
    // The PMREM carries directional reflections. Keep only the local
    // GI-gated lamp glints for highlights that switch with each fixture.
    if(uShell<.5 && lum>.0005){
      float rough=max(.11,roughnessFactor);
      vec3 T=normalize(cross(abs(N.y)<.92?vec3(0.,1.,0.):vec3(1.,0.,0.),N));
      vec3 B=cross(N,T);
      float ax=rough*mix(1.45,.78,uNavy), ay=rough*mix(.72,.78,uNavy);
      float loftMask=smoothstep(2.15,2.40,vGiWorld.y);
      bool inToilet=vGiWorld.y<2.25&&vGiWorld.x<-.56&&vGiWorld.z>.78;
      vec3 lampSpec=vec3(0.);
      for(int i=0;i<10;i++){
        if(uLamps[i].z>2.)continue;
        bool lampInToilet=uLamps[i].y<2.25&&uLamps[i].x<-.56&&uLamps[i].z>.78;
        if(inToilet!=lampInToilet)continue;
        float pw=uLamps[i].w*(i<7?uW_ground:uW_upper);
        float sameStory=i<7?(1.-loftMask):loftMask;
        if(pw*sameStory<=.001)continue;
        vec3 Lvec=uLamps[i].xyz-vGiWorld;
        float d2=dot(Lvec,Lvec);
        if(d2>14.)continue;
        vec3 L=Lvec*inversesqrt(d2);
        float NdotL=max(0.,dot(N,L));
        if(NdotL<=0.)continue;
        vec3 H=normalize(L+V);
        float NdotH=max(0.,dot(N,H));
        float ht=dot(H,T), hb=dot(H,B);
        float denom=(ht*ht)/(ax*ax)+(hb*hb)/(ay*ay)+NdotH*NdotH;
        float D=min(14.,1./max(.04,3.14159*ax*ay*denom*denom));
        lampSpec+=vec3(1.,.86,.70)*D*NdotL*pw*sameStory/(.35+d2*1.6);
      }
      // Gate directional lamp glint by actual local GI so shadowed/closed surfaces never leak glare.
      float vis=smoothstep(.001,.035,lum);
      reflectedLight.directSpecular+=lampSpec*F*vis*mix(mix(.14,.18,bright),.53,uNavy);
    }
  }
  if(uTowel>.5){
    // Soft grazing cotton/linen fiber scatter along folded towel silhouettes.
    float ndvT=clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
    float fuzz=pow(max(0.,1.-ndvT),3.2);
    vec3 sheenCol=mix(material.diffuseColor,vec3(1.,.96,.90),.42);
    reflectedLight.indirectDiffuse+=adapted*sheenCol*fuzz*.26;
    reflectedLight.indirectSpecular*=.32;
  }
  if(uMatte>.5){
    // Keep straw, wool fringes, toilet paper, and soap strictly natural matte with no plastic gloss.
    reflectedLight.indirectSpecular*=.22;
    reflectedLight.directSpecular*=.28;
  }
  if(uWood>.5){
    // Subtle color-neutral oiled-timber edge catch on interior furniture and boards.
    float ndvW=clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
    float edgeSheen=pow(max(0.,1.-ndvW),4.)*max(0.,1.-roughnessFactor);
    reflectedLight.indirectSpecular+=adapted*vec3(.055,.052,.048)*edgeSheen;
  }
  reflectedLight.indirectDiffuse+=adapted*material.diffuseColor;
`;

// The export batches pieces by material. Keep one spatial seed per connected
// face so a check never changes direction part way across a log end.
function weatherAttribute(g,stone){
  const p=g.attributes.position, idx=g.index.array;
  const values=new Float32Array(p.count);
  if(stone){
    // Paving tops are triangle fans. Interpolate shoe wear out to the rim.
    for(const i of idx)values[i]++;
    for(let i=0;i<p.count;i++)values[i]=+(values[i]>8&&p.getY(i)>.10);
  }else{
    const parent=Uint32Array.from({length:p.count},(_,i)=>i);
    function root(i){
      while(parent[i]!==i)i=parent[i]=parent[parent[i]];
      return i;
    }
    for(let i=0;i<idx.length;i+=3){
      const a=root(idx[i]);
      parent[root(idx[i+1])]=a;
      parent[root(idx[i+2])]=a;
    }
    for(let i=0;i<p.count;i++){
      const k=root(i);
      values[i]=p.getY(k)*8+p.getX(k)*13+p.getZ(k)*19;
    }
  }
  g.setAttribute('weather',new T.BufferAttribute(values,1));
}

// White is the identity for a base-colour multiplier. An unpainted ORM
// material can use the same PBR program as a textured one without changing
// its colour, UVs, roughness, metallic response or normal detail.
let white;
function neutralAlbedo(){
  if(!white){
    // Keep the base map inspectable by the same image-based material tools
    // as imported albedo maps. The underlying ORM scans remain untouched.
    const pixel=document.createElement('canvas');
    pixel.width=pixel.height=1;
    const ctx=pixel.getContext('2d');
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,1,1);
    white=new T.CanvasTexture(pixel);
    white.generateMipmaps=false;
    white.minFilter=T.LinearFilter;
  }
  return white;
}
export function bindGI(mesh,atlas,uniforms,maps,exterior,door) {
  const mat = mesh.material = mesh.material.clone();
  // GLTFLoader defaults metallicFactor to 1. Preserve the shared ORM blue channel.
  const packedORM = !!(mat.metalnessMap && mat.metalnessMap === mat.roughnessMap);
  if(packedORM)mat.metalnessMap=null;
  if(packedORM&&!mat.map&&mat.normalMap)mat.map=neutralAlbedo();
  if(mat.map){
    mat.map.colorSpace=T.SRGBColorSpace;
    mat.map.anisotropy=8;
  }
  if(mat.normalMap){
    const strength=({
      GI_oak:.58,GI_end:.58,GI_stump_top:.60,GI_deck:.62,GI_boards:.76,GI_floor:.70,
      GI_log:.84,GI_stump_bark:.86,GI_bark:.86,GI_roof:.76,GI_stone:.86,GI_iron:.55,
      GI_steel:.42,GI_steel_bright:.25,GI_straw:.68,GI_paper_soap:.28
    })[mat.name]
      ??(/left|right|towel|rug|fabric|pillow|quilt|linen|blanket|sheet/.test(mat.name)?.48:.82);
    mat.normalScale.set(strength,Math.sign(mat.normalScale.y||1)*strength);
    mat.normalMap.anisotropy=4;
  }
  if(mat.name==='GI_door')mat.color.multiply(new T.Color(1.49,1.39,1.28));
  if(/^GI_(left|right)$/.test(mat.name))mat.color.multiply(new T.Color(.63,.75,.88));
  const reflectance={
    GI_linen_cream:[1.,.95,.865],GI_towel_cream:[.98,.92,.85],
    GI_enamel_white:[1.065,.93,.79],GI_map:[1.46,1.05,.86],
    GI_deck:[1.58,1.26,1.30],GI_boards:[1.19,1.05,.96],
    GI_oak:[1.22,1.09,.95],GI_log:[1.06,.98,1.04],
    GI_straw:[.84,.89,1.06],GI_paper_soap:[.94,.95,.96]
  }[mat.name];
  if(!exterior&&reflectance)mat.color.multiply(new T.Color(...reflectance));
  if(mat.name==='GI_enamel_white')mat.roughness=1.0;
  if (mat.transparent) mat.depthWrite=false;
  const values = {...uniforms,uEnamel:{value:+(mat.name==='GI_enamel_white')},uCloth:{value:+/^GI_(left|right)$/.test(mat.name)},uRoof:{value:+(mat.name==='GI_roof')},uShell:{value:+exterior},uDoor:{value:+door}};
  values.uIron={value:+(mat.name==='GI_iron')};
  values.uNavy={value:+(mat.name==='GI_enamel_navy')};
  values.uSteel={value:mat.name==='GI_steel_bright'?2:+(mat.name==='GI_steel')};
  values.uStone={value:+(mat.name==='GI_stone'&&exterior)};
  values.uQuilt={value:+(mat.name==='GI_quilt_olive')};
  values.uTowel={value:+/^GI_towel_(red|cream)$/.test(mat.name)};
  values.uMatte={value:mat.name==='GI_straw'?1:mat.name==='GI_paper_soap'?2:0};
  values.uWood={value:+(!exterior&&/^GI_(oak|boards)$/.test(mat.name))};
  values.uLog={value:+(atlas==='shell'&&mat.name==='GI_log')};
  values.uTail={value:+(atlas==='interior'&&mat.name==='GI_log')};
  values.uFuel={value:+(mesh.parent?.name==='stove_firebox'&&/^GI_(stump_bark|log)$/.test(mat.name))};
  values.uEnd={value:+(atlas==='shell'&&mat.name==='GI_end')};
  if(atlas==='shell'&&(values.uEnd.value||values.uStone.value||values.uRoof.value))
    weatherAttribute(mesh.geometry,values.uStone.value);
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
    s.vertexShader=(atlas?'#define GI_STATIC\n':'')+`attribute vec2 uv1;
#ifdef GI_STATIC
attribute float weather;
varying float vWeather;
#endif
varying vec2 vUv1;
varying vec3 vGiWorld;
`+s.vertexShader.replace('#include <begin_vertex>',`
#include <begin_vertex>
vUv1=uv1;
#ifdef GI_STATIC
vWeather=weather;
#endif
vGiWorld=(modelMatrix*vec4(position,1.)).xyz;
`);
    s.fragmentShader=(atlas?'#define GI_STATIC\n':'')+common+s.fragmentShader
      .replace('#include <emissivemap_fragment>',`
#include <emissivemap_fragment>
#ifndef GI_STATIC
if(uFuel>.5){
  vec3 fuelN=inverseTransformDirection(normalize(vNormal),viewMatrix);
  // The two lower billets rest at 480 mm. The third sits on top of them.
  float underside=smoothstep(.04,.64,-fuelN.y)*(1.-smoothstep(.490,.513,vGiWorld.y));
  float pockets=smoothstep(.31,.71,mottle3(vGiWorld*64.));
  float live=underside*pockets*fuelSplit;
  totalEmissiveRadiance+=uW_fire*live*mix(vec3(.65,.016,.001),vec3(2.6,.33,.008),live);
}
#endif
`)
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
  if(uStone>.5)foundationAO=mix(.54,1.,smoothstep(1.98,2.85,vGiWorld.z));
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
float steelPatina=1.;
#ifndef GI_STATIC
float fuelSplit=0.;
if(uFuel>.5){
  // Longitudinal checks broken by short cross-grain fractures and ash.
  vec3 b=vGiWorld*vec3(24.,194.,188.);
  float tooth=mottle3(vGiWorld*340.);
  float line=abs(mottle3(b+.33*tooth)+.15*tooth-.57);
  float crossCut=abs(mottle3(vGiWorld*vec3(114.,36.,41.))-.51);
  fuelSplit=1.-smoothstep(.012,.084,min(line,1.85*crossCut));
  float ash=smoothstep(.45,.88,.64*tooth+.36*mottle3(b*.38));
  diffuseColor.rgb=(diffuseColor.rgb*.14+vec3(.012,.011,.010)*(.5+ash))*(1.-.83*fuelSplit);
  roughnessFactor=.93;
}
#endif
if(uNavy>.5){
  diffuseColor.rgb*=vec3(1.08,1.21,1.32);
  roughnessFactor=clamp(roughnessFactor,.17,.235);
}
#ifdef GI_STATIC
if(uStone>.5){
  // The GLB already provides a registered granite base, normal and ORM.
  float sediment=mottle3(vGiWorld*27.)+.38*mottle3(vGiWorld*94.);
  float h=vGiWorld.y+.026*(sediment-.69);
  float wear=smoothstep(.18,.82,vWeather);
  float clean=smoothstep(.096,.127,h+.014*wear);
  vec3 mud=vec3(.049,.034,.021)*(.66+.56*sediment);
  mud=mix(mud,vec3(.032,.043,.021),smoothstep(.75,1.13,sediment));
  diffuseColor.rgb=mix(mud,diffuseColor.rgb,clean)*mix(.64,1.,smoothstep(.094,.113,h))*(.94+.12*wear);
  roughnessFactor=mix(roughnessFactor,.32+.085*(1.-clean)+.06*sediment,wet)-.053*wear;
}
#endif
if(uIron>.5){
  float patina=.08+.26*mottle3(vGiWorld*28.);
  diffuseColor.rgb+=vec3(.022,.020,.018)*(.48+2.1*patina);
  roughnessFactor=clamp(.42+patina*.85,.40,.72);
}
if(uSteel>.5){
  float bright=step(1.5,uSteel);
  float brush=clamp(.5+(roughnessFactor-mix(.28,.14,bright))*8.,0.,1.);
  float mottle=mottle3(vGiWorld*21.);
  steelPatina=mix(.70+.42*mottle+.18*(brush-.5),.94+.12*brush,bright);
  vec3 metalBase=mix(vec3(.34,.35,.37),vec3(.76,.78,.80),bright);
  metalBase*=mix(mix(vec3(.96,.94,.91),vec3(1.01,1.02,1.04),mottle),vec3(1.),bright);
  diffuseColor.rgb=mix(diffuseColor.rgb,metalBase,mix(.78,.90,bright))*steelPatina;
  roughnessFactor=mix(clamp(.22+.14*(1.-mottle)+.07*(brush-.5),.22,.38),clamp(.11+.07*brush,.11,.18),bright);
}
if(uMatte>.5){
  if(uMatte<1.5){
    // Natural straw stalks & aged unbleached wool fringes: fine vertical fiber variation, matte finish.
    float fiber=mottle3(vGiWorld*vec3(250.,12.,250.));
    diffuseColor.rgb*=.80+.36*fiber;
    roughnessFactor=clamp(max(roughnessFactor,.91)+.06*(1.-fiber),.90,.99);
  }else{
    // Unbleached toilet paper & handmade matte soap: subtle fine tooth, zero plastic sheen.
    float tooth=clamp(.5+(roughnessFactor-.86)*15.,0.,1.);
    diffuseColor.rgb*=.95+.09*tooth;
    roughnessFactor=clamp(max(roughnessFactor,.90),.90,.98);
  }
}
#if defined(GI_STATIC) && defined(USE_MAP)
  if(uQuilt>.5){
    vec2 f=vec2(vMapUv.x+vMapUv.y,vMapUv.x-vMapUv.y)*6.7;
    vec2 stitch=abs(fract(f)-.5);
    float fw=max(fwidth(f.x),fwidth(f.y));
    float sLine=smoothstep(.008,.09+fw,min(stitch.x,stitch.y));
    diffuseColor.rgb*=.94+.11*mix(sLine,1.,smoothstep(.15,.45,fw));
  }
  if(uLog>.5){
    float shoulder=smoothstep(-.66,.22,barrel);
    film=wet*smoothstep(.09,.48,barrel)*smoothstep(.40,.82,roughnessFactor);
    // Recover bearing height from the cylinder normal, including half courses.
    float course=floor((vGiWorld.y-.14*barrel-.0375)*8.);
    float age=grainNoise(vec3(course,sign(vGiWorld.x+vGiWorld.z),.71));
    float damp=1.-smoothstep(.17,.86,vGiWorld.y+.08*(age-.5));
    float grey=dot(diffuseColor.rgb,vec3(.32,.56,.12));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(grey),.17+.16*age);
    diffuseColor.rgb*=vec3(.84,.69,.56)*mix(.66,.96,shoulder)*mix(1.,.73,exteriorDay);
    diffuseColor.rgb*=(.90+.19*age)*(1.-.23*damp);
    float splash=smoothstep(.24,.68,grey*2.+age*.28+.22*roughnessFactor)
                *(1.-smoothstep(.12,.44,vGiWorld.y));
    float moss=smoothstep(.65,1.85,-vGiWorld.z)*damp*(1.-shoulder*.64);
    diffuseColor.rgb*=mix(vec3(1.),vec3(.62,.68,.60),splash)
                     *mix(vec3(1.),vec3(.77,.95,.73),moss);
    roughnessFactor=mix(max(roughnessFactor,.68),.49,film);
  }
  if(uEnd>.5){
    vec2 tileUv=fract(vMapUv*vec2(3.,2.));
    vec2 disk=tileUv*2.-1.;
    float radius=length(disk);
    float seed=grainNoise(vec3(vWeather,sign(vGiWorld.xz)));
    vec2 axis=vec2(seed-.5,fract(seed*7.3)-.5);
    vec2 heart=disk-.24*axis;
    float crack=abs(dot(heart,axis))+.007*(roughnessFactor-.5);
    float aa=max(.002,fwidth(crack));
    float check=(1.-smoothstep(.001,.004+aa,crack))*smoothstep(.15,.63,length(heart))
                *(1.-smoothstep(.012,.07,aa));
    float bevel=1.-.36*smoothstep(.86,.99,radius);
    float tone=dot(diffuseColor.rgb,vec3(.31,.57,.12))/max(.20,cavity);
    float sap=smoothstep(.54,.89,radius);
    diffuseColor.rgb*=mix(vec3(1.01,.89,.76),vec3(.79,.73,.62),sap)*bevel;
    diffuseColor.rgb*=(.73+.28*seed+.07*length(heart))*(1.-.48*check);
    diffuseColor.rgb*=clamp(.76+tone*1.45,.76,1.25)*mix(1.,.49+.10*uClear,dryDayShell);
  }
  if(uCloth>.5){
    vec2 weave=vMapUv*vec2(370.,945.);
    float cfw=max(fwidth(weave.x),fwidth(weave.y));
    float wPat=sin(weave.x*3.14)*cos(weave.y*3.14);
    diffuseColor.rgb*=.93+.11*wPat*(1.-smoothstep(.2,.6,cfw));
  }
  if(uTowel>.5){
    // Physical-metre UV (1 unit = 1 m): Nyquist-safe Scandinavian linen/terry warp & weft micro-weave.
    vec2 tw=vMapUv*vec2(230.,250.);
    float tfw=max(fwidth(tw.x),fwidth(tw.y));
    float aa=1.-smoothstep(.20,.55,tfw);
    float warp=cos(tw.x*6.2831853);
    float weft=cos(tw.y*6.2831853);
    float checker=sin(tw.x*3.1415926)*sin(tw.y*3.1415926);
    float wPat=mix(.5*(warp+weft),checker,.55);
    vec2 slubUv=vMapUv*vec2(52.,60.);
    float sfw=max(fwidth(slubUv.x),fwidth(slubUv.y));
    float slub=(sin(slubUv.x*6.2831853+sin(slubUv.y*1.7)*1.4)*.55
               +cos(slubUv.y*6.2831853+sin(slubUv.x*1.9)*1.3)*.45)
               *(1.-smoothstep(.22,.58,sfw));
    diffuseColor.rgb*=1.+.075*wPat*aa+.032*slub;
    roughnessFactor=clamp(roughnessFactor+.06-.04*wPat*aa,.78,.97);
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
  if(uRoof*uShell>.5){
    // Height above the deck follows the taper of each course. The lower
    // strip under the next butt stays damp longer than the exposed split.
    float lift=(vGiWorld.y+.8*abs(vGiWorld.x)-4.277)*.78087;
    float lap=(1.-smoothstep(.028,.041,lift))*smoothstep(.5,.76,barrel);
    float split=mottle3(vec3(vMapUv*vec2(103.,3.8),1.));
    float fw=fwidth(vMapUv.x)*103.;
    split=mix(split,.5,smoothstep(.35,1.1,fw));
    float streak=diffuseColor.r;
    diffuseColor.rgb*=mix(vec3(.69,.61,.53),vec3(.75,.73,.69),split)*(.66+streak*2.4);
    diffuseColor.rgb*=mix(vec3(1.),vec3(.56,.54,.52),exteriorDay)*(1.-.16*lap);
    float age=grainNoise(vec3(vWeather,3.,7.));
    float lichen=smoothstep(.74,1.18,split+.38*age+.16*lap)
                 *max(smoothstep(3.75,4.27,vGiWorld.y),smoothstep(.4,2.,-vGiWorld.z));
    diffuseColor.rgb*=(.91+.18*age)*mix(vec3(1.),vec3(.81,.96,.76),lichen);
    roughnessFactor=clamp(.55+.26*roughnessFactor+.09*split-.055*lap,.52,.95);
  }
#endif
#ifdef USE_ROUGHNESSMAP
  diffuseColor.rgb*=mix(mix(.66,.58,uWood),mix(1.,1.03,uWood),texelRoughness.r);
#endif
roughnessFactor=mix(roughnessFactor,max(.24,roughnessFactor*.58),wet*(1.-uStone));
#ifdef GI_STATIC
if(uEnd>.5)roughnessFactor=.69-.15*wet;
#endif
diffuseColor.rgb*=1.-wet*(.64-.60*uDoor-.32*uStone-.26*uLog);
diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.3,.6,.1))),.035);
`).replace('#include <normal_fragment_maps>',`
#include <normal_fragment_maps>
#if defined(GI_STATIC) && defined(USE_NORMALMAP) && defined(USE_MAP)
if(uTowel>.5){
  vec2 tw=vMapUv*vec2(230.,250.);
  float tfw=max(fwidth(tw.x),fwidth(tw.y));
  vec3 nT=normalize(normal);
  vec3 wNT=inverseTransformDirection(nT,viewMatrix);
  float aa=(1.-smoothstep(.20,.55,tfw))*(1.-smoothstep(.75,.96,abs(wNT.y)));
  if(aa>.001){
    vec3 upV=mat3(viewMatrix)*vec3(0.,1.,0.);
    vec3 tV=upV-nT*dot(nT,upV);
    float tLen=length(tV);
    if(tLen>.05){
      tV/=tLen;
      vec3 tU=cross(nT,tV);
      float du=-sin(tw.x*6.2831853);
      float dv=-sin(tw.y*6.2831853);
      normal=normalize(nT+(.14*aa)*(du*tU+dv*tV));
    }
  }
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
if(uStone>.5 && wet>0.){
  vec3 eyeS=normalize(cameraPosition-vGiWorld);
  float fresS=pow(max(0.,1.-clamp(dot(eyeS,worldN),0.,1.)),4.);
  float slick=(1.-smoothstep(.26,.48,roughnessFactor))*smoothstep(.15,.85,worldN.y);
  reflectedLight.indirectSpecular+=wet*vec3(.018,.021,.025)*slick*(.35+1.35*fresS);
}
// Exclude unrestricted outdoor direct specular in a closed room.
reflectedLight.directSpecular*=max(uShell,uOpen);
reflectedLight.indirectDiffuse*=.09*uShell;
reflectedLight.indirectDiffuse*=skyAO;
reflectedLight.indirectSpecular*=skyAO*mix(1.,mix(.46,.90,uRoof),exteriorDay);
`+bounce+`
#ifdef GI_STATIC
if(uLog>.5){
  if(!gl_FrontFacing&&max(abs(vGiWorld.x),abs(vGiWorld.z))<1.82)discard;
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
  reflectedLight.indirectSpecular*=mix(1.,.56,exteriorDay);
}
if(uLog+uTail>.5){
  // Some projecting tails share the inner atlas. Both the fragment and
  // viewer must be outside the sealed ring to receive this sky bounce.
  float outsideView=smoothstep(1.90,2.06,max(abs(cameraPosition.x),abs(cameraPosition.z)));
  float cheek=smoothstep(1.81,1.875,max(abs(vGiWorld.x),abs(vGiWorld.z)));
  vec3 valley=(vec3(.009,.0068,.0051)+.015*material.diffuseColor)*min(1.,uW_sky*.54);
  reflectedLight.indirectDiffuse=max(reflectedLight.indirectDiffuse,valley*outsideView*cheek);
}
if(uEnd>.5){
  reflectedLight.indirectDiffuse+=material.diffuseColor*wet*vec3(.014,.012,.009);
  reflectedLight.indirectSpecular*=.24*cavity;
}
#endif
`);

  };
  return mat;
}
