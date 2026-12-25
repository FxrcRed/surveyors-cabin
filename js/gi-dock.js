import * as T from 'three';
import {stormLamp} from './gi-lantern.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {seeded} from './spruce-mesh.js';
import {porchGLSL,porchDirect} from './gi-shader.js';
import {receiveSun,sunShadowGLSL} from './gi-sun.js';
import {waterY,deckY,shore,farBank,terrainHeight,trail} from './gi-shore.js';

const lamp=new T.Vector3(3.48,deckY+1.76,37.6);
const sedgeTones=[0x5e6943,0x757d50,0x85835c,0x968f6a].map(hex=>new T.Color(hex));
export const westCape=z=>-49.2+1.13*Math.sin(z*.29)+.53*Math.cos(z*.53);
export const eastCape=z=>65+2.6*Math.sin(z*.21)+1.1*Math.cos(z*.57);
const ground=(x,z)=>terrainHeight(x,z)+.098;

// Horizontal capsules. A stump or rock is a zero-length axis.
export function axis(x,z,dx=0,dz=0,r=0){
  return {a:new T.Vector2(x-dx,z-dz),b:new T.Vector2(x+dx,z+dz),r};
}
export function gap({a,b,r},{a:c,b:d,r:s}){
  function distance(p,a,b){
    const v=b.clone().sub(a),q=p.clone().sub(a);
    return q.addScaledVector(v,-T.MathUtils.clamp(q.dot(v)/(v.lengthSq()||1),0,1)).length();
  }
  const side=(p,a,b)=>p.clone().sub(a).cross(b.clone().sub(a));
  if(side(a,c,d)*side(b,c,d)<0&&side(c,a,b)*side(d,a,b)<0)return -r-s;
  return Math.min(distance(a,c,d),distance(b,c,d),distance(c,a,b),distance(d,a,b))-r-s;
}

export const cutGLSL=`
vec3 endGrain(vec2 p){
  float r=length(p),a=atan(p.y,p.x+.0001);
  vec2 core=p-vec2(.09,-.08);
  float warp=.024*sin(3.*a+.9)+.014*cos(5.*a-1.2)+.008*sin(9.*a);
  float grain=length(core*vec2(.94,1.07))+warp;
  float fw=max(fwidth(grain),.002);
  float broad=sin(26.*grain+1.3*sin(9.*grain))*(1.-smoothstep(.45,1.65,26.*fw));
  float fine=sin(54.*grain+1.8*sin(14.*grain))*(1.-smoothstep(.55,1.8,54.*fw));
  float rings=.62*broad+.38*fine;
  float c1=abs(dot(core,vec2(.84,-.54))-.014*sin(15.*core.y));
  float c2=abs(dot(core,vec2(-.38,-.92))+.012*sin(18.*core.x));
  float c3=abs(dot(core,vec2(-.72,.69))-.010*cos(21.*core.y));
  float w1=.022+1.2*fw,w2=.017+1.1*fw;
  float chk1=(1.-smoothstep(.003,w1,c1))*smoothstep(.06,.34,grain)*(1.-smoothstep(.76,.96,r))*step(-.05,core.y);
  float chk2=(1.-smoothstep(.003,w2,c2))*smoothstep(.10,.42,grain)*(1.-smoothstep(.72,.94,r))*step(-.08,core.x);
  float chk3=(1.-smoothstep(.002,w2,c3))*smoothstep(.18,.52,grain)*(1.-smoothstep(.68,.92,r))*step(.02,-core.y);
  float check=clamp(chk1+chk2*.85+chk3*.7,0.,1.);
  float heart=smoothstep(.24,.64,grain);
  vec3 cut=mix(vec3(.25,.15,.085),vec3(.48,.38,.27),heart);
  cut*=mix(vec3(1.),vec3(.88,.87,.84),smoothstep(.62,.88,r));
  float barkRim=smoothstep(.82,.95,r+.045*sin(3.*a+1.4)+.03*cos(7.*a));
  return mix(cut*(.86+.28*rings-.62*check),vec3(.095,.068,.045),barkRim);
}
`;

// All solid batches use the same BRDF. UV strips follow the long grain on
// boards and run vertically on piles. Only the albedo maps contain sRGB.
function surface(maps,env,u,kind){
  const [map,normalMap,roughnessMap]=maps;
  const mat=new T.MeshStandardMaterial({map,normalMap,roughnessMap,envMap:env,side:T.DoubleSide});
  mat.customProgramCacheKey=()=>'lakeside';
  mat.onBeforeCompile=s=>{
    s.uniforms.sedgeTones={value:sedgeTones};
    receiveSun(s,'wp','kind<2.5');
    Object.assign(s.uniforms,{uSunShadow:u.uSunShadow,canopyMask:u.canopyMask,uSunMatrix:u.uSunMatrix,uSunEnabled:u.uSunEnabled,
      uSunGain:u.uSunGain,uSunFade:u.uSunFade,uDistance:u.uDistance,uLantern:u.uLantern,uPorch:u.uPorch,uEntry:u.uEntry,uOpen:u.uOpen});
    Object.assign(s.uniforms,{sunDir:u.sunDir,time:u.time,uWind:u.uWind,kind:{value:kind},rain:u.rain,lantern:{value:lamp},power:u.glow,horizon:u.horizon,uDaylight:u.uDaylight,uClear:u.uClear,uDockCols:u.uDockCols,uDockBarC:u.uDockBarC,uDockBarA:u.uDockBarA,uDockCount:u.uDockCount});
    s.vertexShader='uniform float kind,time; uniform vec2 uWind; uniform vec3 sedgeTones[4]; attribute vec4 strip; varying vec3 wp,local,vSedge;\n'+s.vertexShader.replace('#include <uv_vertex>',`
#include <uv_vertex>
vSedge=sedgeTones[min(3,int(strip.z*4.))];
vec2 st=uv;
if(kind==0.&&strip.x<0.){
  // Timber dimensions are local, before the shelter's pitch and brace rotations.
  vec3 size=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
  vec3 unit=position+.5;
  vec2 span=abs(normal.x)>.5?size.zy:abs(normal.y)>.5?size.xz:size.xy;
  st=abs(normal.x)>.5?unit.zy:abs(normal.y)>.5?unit.xz:unit.xy;
  if(span.y>span.x)st=st.yx;
  st.x*=max(span.x,span.y)/max(size.x,max(size.y,size.z));
}
vMapUv=vNormalMapUv=vRoughnessMapUv=st*abs(strip.xy)+strip.zw;
local=position;
`).replace('#include <begin_vertex>',`
#include <begin_vertex>
wp=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
if(kind>1.5&&kind<2.5){
  // Preserve blade coordinates independently of the randomized texture strip.
  vMapUv=uv;
  float hue=sin(dot(normalize(position.xz),vec2(4.,7.))+strip.z*33.);
  vSedge*=1.+.12*hue;
  local.z=hue;
  float phase=dot(wp.xz,vec2(.83,.55))-2.4*time;
  float flex=position.y*position.y*length(instanceMatrix[1].xyz);
  vec3 shift=vec3(.83,0.,.55)*flex*uWind.x*(.15+.1*sin(phase)+.043*sin(3.*phase+wp.z));
  wp+=shift;
  transformed+=inverse(mat3(instanceMatrix))*shift;
}
`);
    s.fragmentShader=porchGLSL+`varying vec3 wp,local,vSedge; uniform float kind,rain,power,uDaylight,uClear,uDockCount; uniform vec3 lantern,horizon,sunDir; uniform vec4 uDockCols[10],uDockBarC[8],uDockBarA[8];
float lanternShadow(vec3 p,vec3 geoN,vec3 L,float dist){
  vec3 rd=L/max(dist,.001);
  vec3 ro=p+geoN*.010+rd*.005;
  float occ=0.;
  // Dock deck plane blocks downward rays to under-deck beams & piling shafts without hard Y-cutoffs
  if(ro.y<-.48&&rd.y>.01){
    float td=(-.48-ro.y)/rd.y;
    if(td>.005&&td<dist){
      vec2 hp=ro.xz+rd.xz*td;
      float penD=max(.012,.046*td/max(.10,dist-td));
      vec2 dWide=abs(hp-vec2(2.,37.))-vec2(2.82,2.02);
      vec2 dWalk=abs(hp-vec2(2.,29.))-vec2(1.18,6.02);
      occ=max(occ,1.-smoothstep(-penD,penD,min(max(dWide.x,dWide.y),max(dWalk.x,dWalk.y))));
    }
  }
  // 6 nearby round dock pilings (w<0) + 4 square shelter posts (w>0) in one minimal branchless loop
  vec2 d2=rd.xz;
  float l2=dot(d2,d2);
  if(l2>1e-5){
    float invL2=1./l2, invHor=1./max(.25,sqrt(l2)), invLen=inversesqrt(l2);
    vec2 sgn2=mix(vec2(-1.),vec2(1.),step(vec2(0.),d2));
    float sqProj=(abs(d2.x)+abs(d2.y))*invLen;
    int nCol=int(uDockCount);
    for(int k=0;k<10;k++){
      if(k>=nCol)break;
      vec4 c=uDockCols[k];
      vec2 oc=c.xz-ro.xz;
      float w=abs(c.w), isSq=step(0.,c.w);
      float t=dot(oc,d2)*invL2;
      float pen=max(.006,.046*max(0.,t)/max(.10,dist-max(0.,t)));
      float fwd=mix(1.,step(-w-pen+.004,min(oc.x*sgn2.x,oc.y*sgn2.y)),isSq);
      t=mix(t,max(t,.020*fwd),isSq*step(-.05,t));
      float perp=abs(oc.x*d2.y-oc.y*d2.x)*invLen;
      float halfW=mix(w,w*sqProj,isSq);
      float ox=clamp(min(2.*halfW,pen-(perp-halfW))/(2.*pen),0.,1.)*fwd;
      float hy=ro.y+rd.y*t, py=pen*invHor;
      float oy=clamp((min(c.y,hy+py)-max(mix(-1.2,-.48,isSq),hy-py))/(2.*py),0.,1.);
      occ=max(occ,ox*oy*smoothstep(.006,.028,t)*(1.-smoothstep(dist-.04,dist,t)));
    }
  }
  // Upper framing (2 beams, 4 braces >= y 0.90, 2 rafters, roof slab) sits above deck/pilings & lantern y=1.28
  if(p.y>.85){
    int nBar=int(uDockCount)-2;
    for(int k=0;k<8;k++){
      if(k>=nBar)break;
      vec4 bc=uDockBarC[k], ba=uDockBarA[k];
      vec3 oc=ro-bc.xyz, a=ba.xyz;
      vec3 roP=oc-a*dot(oc,a), rdP=rd-a*dot(rd,a);
      float bl2=dot(rdP,rdP);
      float t=-dot(roP,rdP)/max(bl2,1e-5);
      float pen=max(.006,.046*t/max(.10,dist-t));
      vec3 q=oc+rd*t;
      float s=dot(q,a), perp=length(q-a*s), r=ba.w;
      float ox=clamp(min(2.*r,pen-(perp-r))/(2.*pen),0.,1.);
      float py=pen/max(.25,sqrt(max(bl2,1e-5)));
      float oy=clamp((min(bc.w,s+py)-max(-bc.w,s-py))/(2.*py),0.,1.);
      occ=max(occ,step(1e-5,bl2)*ox*oy*smoothstep(.006,.028,t)*(1.-smoothstep(dist-.04,dist,t)));
    }
    vec3 rf0=ro-vec3(3.63,1.9332,37.);
    float rny=rf0.x*.21042+rf0.y*.97761, rdy=rd.x*.21042+rd.y*.97761;
    if(abs(rdy)>1e-4){
      float tr=-rny/rdy;
      if(tr>.008&&tr<dist-.02){
        vec3 hp=rf0+rd*tr;
        float hx=hp.x*.97761-hp.y*.21042;
        float penR=max(.008,.046*tr/max(.10,dist-tr));
        vec2 dR=abs(vec2(hx,hp.z))-vec2(1.24,1.815);
        occ=max(occ,(1.-smoothstep(-penR,penR,max(dR.x,dR.y)))*smoothstep(.008,.03,tr));
      }
    }
  }
  float vis=1.-occ;
  // Solid iron lantern bottom & top caps (soft area-light umbra/penumbra)
  float dy=lantern.y-p.y;
  float rh=length(p.xz-lantern.xz);
  if(dy>.18){
    float rHit=rh*(.126/dy);
    vis*=mix(.42,1.,smoothstep(.018,.092,rHit));
  }else if(dy<-.18){
    float rHit=rh*(.126/(-dy));
    vis*=mix(.22,1.,smoothstep(.026,.112,rHit));
  }
  return vis;
}
float dockContactAO(vec3 p,vec3 geoN){
  float ao=1.;
  float upFace=smoothstep(.35,.78,geoN.y);
  float deckBand=1.-smoothstep(.015,.075,abs(p.y+.48));
  // Deck-top contact shadows around the 4 shelter posts and all dock pilings
  if(upFace*deckBand>.001){
    float m=1.;
    if(p.z>34.){
      vec2 dp=abs(vec2(abs(p.x-3.645)-.825,abs(p.z-36.985)-1.445))-vec2(.065);
      float dPost=length(max(dp,0.));
      m*=mix(.48,1.,smoothstep(0.,.09,dPost))*mix(.84,1.,smoothstep(0.,.30,dPost));
    }
    if(p.z>22.5){
      float ax=abs(p.x-2.);
      float nearZ=min(min(abs(p.z-23.7),abs(p.z-26.15)),min(min(abs(p.z-28.93),abs(p.z-32.1)),abs(p.z-34.88)));
      float dPile=max(0.,min(length(vec2(ax-1.18,nearZ)),length(vec2(ax-2.84,abs(p.z-36.99)-1.65)))-.124);
      m*=mix(.50,1.,smoothstep(0.,.11,dPile))*mix(.84,1.,smoothstep(0.,.34,dPile));
    }
    ao*=mix(1.,m,upFace*deckBand);
  }
  // Smooth C1 vertical seam AO right where posts & pilings meet the deck (zero hard band)
  float sideFace=1.-upFace;
  if(sideFace>.001&&p.z>22.5){
    float hAbove=p.y+.48;
    float seam=smoothstep(-.07,0.,hAbove)*(1.-smoothstep(0.,.14,hAbove));
    float nearDeck=1.-smoothstep(0.,.06,max(abs(p.x-2.)-2.95,max(22.9-p.z,p.z-39.1)));
    ao*=1.-.22*sideFace*seam*nearDeck;
  }
  return ao;
}
float shelterCover(vec3 p){
  float roofY=2.14-.215*(p.x-2.53);
  if(p.y>roofY+.02)return 0.;
  vec2 d=abs(p.xz-vec2(3.63,37.))-vec2(1.21,1.815);
  float edge=max(d.x,d.y);
  return (1.-smoothstep(-.22,.42,edge))*(1.-smoothstep(roofY-.05,roofY+.02,p.y));
}
`+s.fragmentShader.replace('#include <map_fragment>',`
vec3 geoN=inverseTransformDirection(normalize(vNormal),viewMatrix);
float dockDay=(1.-rain)*smoothstep(.45,.85,uDaylight);
float wet=1.-smoothstep(-1.07,-.77,wp.y);
float dockSheltered=kind==0.?shelterCover(wp):0.;
float effRain=rain*(1.-.48*dockSheltered);
// Reserve the unused interval between the hull and oars for forged fittings.
bool iron=kind<0.&&vMapUv.y>.43&&vMapUv.y<.50;
vec3 texel=texture2D(map,vMapUv).rgb;
float wetBoard=0.;
if(rain>.5&&kind==0.&&geoN.y>.96&&abs(wp.y-(${deckY}))<.024&&wp.z>22.95){
  // A thin broken water film follows the low grain, thinning as it
  // drains to the gaps. Leave a damp fringe at the edge of the shelter.
  float border=1.-smoothstep(.38,.5,abs(local.z));
  vec2 grain=vMapUv*vec2(12.,57.);
  float glaze=smoothstep(.11,.64,.62-3.5*texel.g+.13*sin(grain.y+sin(grain.x))+.07*local.x);
  wetBoard=(.11+.89*glaze)*(.43+.57*border)*(1.-.94*dockSheltered);
}
if(kind<1.5){
  diffuseColor.rgb*=texel*(1.-.4*wet-.21*effRain);
  if(kind>.5){
    float lichen=texture2D(map,vMapUv*1.73+.28).g;
    float cap=smoothstep(.27,.71,local.y+lichen*1.7-.27+.19*sin(12.*local.x+5.*local.z));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.086,.106,.045)*(.21+lichen*4.),cap*.82);
    diffuseColor.rgb*=.68+.76*smoothstep(-.24,.58,local.y);
    float up=geoN.y;
    float mossCap=smoothstep(.75,1.01,up+lichen*1.95-.49+.25*sin(wp.x*11.+wp.z*18.));
    vec3 granite=diffuseColor.rgb*vec3(1.53,1.54,1.56)*(1.-.22*uClear*smoothstep(21.,26.,wp.z));
    vec3 moss=vec3(.074,.088,.056)*(.42+lichen*3.7);
    diffuseColor.rgb=mix(diffuseColor.rgb,mix(granite,moss,.77*mossCap),dockDay);
  }else{
    diffuseColor.rgb*=.42+.58*smoothstep(-.95,-.43,wp.y);
    diffuseColor.rgb*=1.+.72*effRain;
    diffuseColor.rgb*=mix(vec3(1.),vec3(1.49,1.505,1.535),dockDay);
    // Wood occupies the first strip. Keep ash oars, canvas and cordage untouched.
    if(iron){
      diffuseColor.rgb=vec3(.155,.145,.134)*(.92+.28*texel.g);
    }else if(kind<0.&&vMapUv.y<.43){
      float grain=clamp(3.*texel.g,0.,1.);
      float line=wp.y-(${waterY})+.038*(grain-.5);
      float scum=1.-smoothstep(.016,.075,abs(line-.018));
      float rub=smoothstep(.76,.85,local.y)*max(0.,geoN.y)*grain;
      float timber=dot(diffuseColor.rgb,vec3(.30,.59,.11));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(timber),.23+.15*grain)
        *(1.-.21*dockDay*uClear)*(1.-.32*scum);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.030,.034,.014),scum*(.56-.30*grain));
      diffuseColor.rgb+=rub*vec3(.049,.041,.029);
    }
    if(kind==0.&&wp.z>35.&&abs(wp.y+.48)<.054&&geoN.y>.7){
      float edge=smoothstep(.442,.5,abs(local.z));
      float board=dot(vColor.rgb,vec3(.3,.59,.11))-.61;
      diffuseColor.rgb*=mix(vec3(1.),vec3(.90,.877,.84)*(1.+.32*board-.43*edge),dockDay);
    }
  }
}else if(kind<2.5){
  if(wp.z>23.)diffuseColor.rgb=mix(diffuseColor.rgb,vSedge,dockDay);
  float side=abs(2.*vMapUv.x-1.);
  float rib=1.-smoothstep(.02,.21+fwidth(side),side);
  diffuseColor.rgb*=vec3(1.+.12*local.z,1.+.048*local.z,1.-.09*local.z)
    *(.17+.91*smoothstep(0.,.81,vMapUv.y))*(.94-.23*rib+.23*smoothstep(.62,1.,side));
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
roughnessFactor=kind>1.5?.85:clamp(roughnessFactor+.12-.23*wet-.13*effRain,.29,.96);
if(kind<0.&&vMapUv.y<.43)roughnessFactor=max(roughnessFactor,.66-.24*wet-.14*effRain);
if(kind<0.&&vMapUv.y>.71)roughnessFactor=max(.79,roughnessFactor);
if(iron)roughnessFactor=.38-.12*effRain+.08*texel.g;
roughnessFactor=mix(roughnessFactor,.23,wetBoard*.78);
`).replace('#include <metalnessmap_fragment>',`
#include <metalnessmap_fragment>
if(iron)metalnessFactor=.73;
`).replace('#include <lights_fragment_end>',`
#include <lights_fragment_end>
if(kind>.5&&kind<2.5){${porchDirect('wp')}}
`).replace('#include <opaque_fragment>',`
vec3 L=lantern-wp;
float d2=dot(L,L);
vec3 lampColor=vec3(1.,.48,.14)*power;
float baseAO=1.;
vec3 coatN=geoN;
if(wetBoard>0.){
  // Water smooths out the finest wood relief. Test the reflected view
  // ray against the actual sloping canopy before admitting the grey sky.
  vec3 eye=normalize(cameraPosition-wp);
  coatN=normalize(mix(geoN,inverseTransformDirection(normal,viewMatrix),.70));
  vec3 reflected=reflect(-eye,coatN);
  float ray=(2.20-.215*(wp.x-2.53)-wp.y)/max(.01,reflected.y+.215*reflected.x);
  vec2 roof=abs(wp.xz+ray*reflected.xz-vec2(3.63,37.))-vec2(1.25,1.86);
  float cone=.16+.064*ray;
  float openness=smoothstep(-cone,cone,max(roof.x,roof.y))*smoothstep(.015,.37,reflected.y);
  float edge=pow(1.-clamp(dot(coatN,eye),0.,1.),4.);
  outgoingLight+=wetBoard*openness*(.057+.36*edge)*horizon;
}
if(kind<1.5){
  vec3 R=reflect(-normalize(vViewPosition),normal);
  float sky=smoothstep(.02,.54,inverseTransformDirection(R,viewMatrix).y);
  float grazing=pow(1.-clamp(dot(normalize(vViewPosition),normal),0.,1.),4.);
  float skyOcc=1.-.44*dockSheltered;
  outgoingLight+=horizon*sky*(.022+.15*grazing)*(.19+.81*effRain)*smoothstep(-.94,-.47,wp.y)*skyOcc;
  if(kind<.5){
    float top=smoothstep(.2,.94,inverseTransformDirection(normal,viewMatrix).y);
    float bounce=(1.08-.96*top)*smoothstep(-1.,-.56,wp.y);
    outgoingLight+=dockDay*diffuseColor.rgb*vec3(1.03,1.00,.94)*bounce*(1.-.28*dockSheltered);
    float damp=effRain*(1.-uDaylight);
    float grain=clamp(.48+diffuseColor.g*4.8+.36*(1.-roughnessFactor),.48,1.5);
    outgoingLight+=horizon*damp*grain*(.103+.36*grazing)*(.36+.64*sky)*(.34+.66*top)*skyOcc;
  }
  if(kind==0.){
    baseAO=dockContactAO(wp,geoN);
    float skyMask=.35+.65*smoothstep(-.15,.65,geoN.y);
    outgoingLight*=baseAO*(1.-.26*dockSheltered*skyMask*(1.-.50*dockDay));
  }
}
if(kind>1.5&&kind<2.5){
  float tip=smoothstep(.22,.95,vMapUv.y);
  float back=pow(max(0.,dot(normalize(wp-cameraPosition),sunDir)),3.);
  outgoingLight+=dockDay*diffuseColor.rgb*vec3(.81,.59,.24)*tip*back;
  outgoingLight+=dockDay*diffuseColor.rgb*(.055+.135*tip);
}
if(kind>.5&&kind<1.5)outgoingLight+=dockDay*diffuseColor.rgb*.105;
if(d2<36.&&wp.y>-1.08&&power>.005){
  vec3 N=inverseTransformDirection(normal,viewMatrix);
  float dist=sqrt(d2);
  vec3 dir=L/max(dist,.001);
  float ndl=max(0.,dot(N,dir));
  if(ndl>.0001){
    float vis=lanternShadow(wp,geoN,L,dist);
    float roof=2.17-.218*(wp.x-2.53);
    float roofClip=1.-smoothstep(roof-.04,roof+.01,wp.y);
    float shade=mix(.025,1.,vis)*roofClip*mix(.58,1.,baseAO);
    float falloff=(1.-smoothstep(10.,36.,d2))/(.2+d2);
    vec3 V=normalize(cameraPosition-wp);
    vec3 H=normalize(dir+V);
    float shininess=mix(14.,56.,clamp(1.-roughnessFactor,0.,1.));
    float spec=pow(max(0.,dot(N,H)),shininess)*(.028+.082*effRain)*(1.-roughnessFactor*.65)*vis;
    if(wetBoard>0.){
      float hot=max(0.,dot(coatN,H));
      spec+=wetBoard*vis*(.65*pow(hot,110.)+3.1*pow(hot,510.));
    }
    outgoingLight+=lampColor*(diffuseColor.rgb*4.05*shade+vec3(spec)*roofClip)*ndl*falloff;
  }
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

// TubeGeometry samples getPointAt at equal arc-length intervals.
function bandUV(g,uScale,v0,v1,swap=false){
  const uv=g.attributes.uv;
  for(let i=0;i<uv.count;i++){
    const u=uv.getX(i),v=uv.getY(i);
    uv.setXY(i,(swap?v:u)*uScale,T.MathUtils.lerp(v0,v1,swap?u:v));
  }
  return g;
}

function ropeTube(points,radius,segments,v0,v1){
  const path=new T.CatmullRomCurve3(points);
  path.arcLengthDivisions=segments*6;
  const tube=bandUV(new T.TubeGeometry(path,segments,radius,10),path.getLength()*4.5,v0,v1);
  // Copy the actual rim at either end so the cut fibres have a flat
  // normal, their own UVs and no crack even at the closest lens setting.
  const caps=[0,1].map(end=>{
    const cap=bandUV(new T.CircleGeometry(radius,10),.08,v0,v1);
    const p=cap.attributes.position,n=cap.attributes.normal;
    const center=path.getPointAt(end),axis=path.getTangentAt(end).multiplyScalar(end?1:-1);
    p.setXYZ(0,center.x,center.y,center.z);
    for(let k=0;k<=10;k++)p.copyAt(k+1,tube.attributes.position,end?segments*11+10-k:k);
    for(let k=0;k<n.count;k++)n.setXYZ(k,axis.x,axis.y,axis.z);
    return cap;
  });
  return mergeGeometries([tube,...caps]);
}

// Shape in normalized trunk space. Bow, taper and splintering stay inside
// the placement capsule. Preserve local cap UVs when baking world transforms.
export function deadwood(matrix,variant){
  const stump=variant<0;
  const [bend,taper,slant]=stump?[0,.16,0]:[[.62,.28,.44],[-.68,.33,-.36],[.56,.25,-.46]][variant];
  const g=new T.CylinderGeometry(1,1,1,40,stump?10:28);
  const {position:p,normal,uv}=g.attributes,caps=new Float32Array(p.count);
  const length=new T.Vector3().setFromMatrixColumn(matrix,1).length();
  const radius=new T.Vector3().setFromMatrixColumn(matrix,0).length();
  const center=new T.Vector3(),vertex=new T.Vector3();
  const seed=matrix.elements[12]*1.73+matrix.elements[14]*.68+variant*2.17;
  const knot=.42+.22*Math.sin(seed),side=Math.cos(seed),front=Math.sin(seed);
  const c2=Math.cos(seed*1.9+1.1),s2=Math.sin(seed*1.9+1.1);
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),t=y+.5;
    const cap=Math.abs(normal.getY(i))>.99;
    caps[i]=Number(cap);
    const ang=Math.atan2(z,x),rad=Math.hypot(x,z);
    const foot=stump?.26*Math.max(0,1-t/.36)**2:.18*Math.max(0,1-t/.24)**2;
    const swell=.068*Math.sin(t*5.4+seed)+.045*Math.cos(t*9.2-seed*.7);
    // Asymmetric irregular trunk cross-section (eccentric + bark furrows + broken chunks at ends, NO star petals).
    const ecc=1+.12*Math.cos(ang-seed)+.085*Math.sin(2*ang+seed*1.3)+.042*Math.cos(3*ang-seed*.6+t*2.4);
    const furrow=stump?.024*Math.sin(9*ang+seed):.032*Math.sin(7*ang+t*4.1+seed)+.018*Math.cos(13*ang-t*6.2);
    const r=((stump?1:.95)-t*taper+foot+swell)*ecc+furrow*rad;
    const bump=.18*Math.exp(-(((t-knot)/.085)**2)-6.2*(1-x*side-z*front))
              +.11*Math.exp(-(((t-(1-knot)*.78)/.09)**2)-6.8*(1-x*c2-z*s2));
    // Asymmetric weathered split cheeks & missing bark chips near log ends so ends are ragged irregular shapes.
    const endMask=Math.abs(2*y)**3.5;
    const cheek=stump?0:.26*T.MathUtils.smoothstep(x*front-z*side,.18,1)*endMask
      +.19*T.MathUtils.smoothstep(-(x*c2+z*s2),.30,1)*Math.max(0,2*y)**3.5
      +.15*T.MathUtils.smoothstep(x*c2-z*s2,.48,1)*Math.max(0,-2*y)**3.5;
    const scaleR=Math.max(.46,r+bump-cheek);
    const rx=x*scaleR,rz=z*scaleR;
    // Oblique sawn/broken end plane with rough chipped step across the wood grain.
    const stepGrain=stump?0:.075*(Math.sin(2.9*rx+seed)+.65*Math.cos(4.6*rz-seed))*rad;
    const end=stump?0:radius/length*(slant*rx+.34*rz*Math.sign(y)+stepGrain*Math.sign(y))*Math.abs(2*y)**3.5;
    const bow=4*t*(1-t);
    const cx=stump?0:.31*bow*(2*t-1)+.12*Math.sin(t*Math.PI+seed);
    const cz=bow*bend*(1.35-.72*t);
    vertex.set(rx+cx,y+end,rz+cz).applyMatrix4(matrix);
    if(!stump){
      center.set(cx,y,cz).applyMatrix4(matrix);
      const bed=ground(center.x,center.z)+radius*Math.min(1,scaleR)-.058;
      vertex.y+=.92*(bed-center.y);
    }
    p.setXYZ(i,vertex.x,vertex.y,vertex.z);
    if(cap){
      const ca=Math.cos(seed*1.7),sa=Math.sin(seed*1.7);
      uv.setXY(i,(rx*ca-rz*sa)*.96,(rx*sa+rz*ca)*.96);
    }else uv.setXY(i,uv.getX(i)*1.35+.31*variant,t*length*.95+.17*variant);
  }
  g.setAttribute('capFace',new T.BufferAttribute(caps,1));
  g.setAttribute('woodBatch',new T.BufferAttribute(new Float32Array(p.count).fill(stump?0:1),1));
  g.computeVertexNormals();
  return g;
}

export function timberBatch(pieces,material,name){
  const mesh=new T.InstancedMesh(mergeGeometries(pieces),material,1);
  mesh.name=name;
  mesh.setColorAt(0,new T.Color(0xffffff));
  return mesh;
}

// Preserve the complete, seeded layout separately from the draw buffers.
// Each view compacts matrix, tint and UV strip together in original order.
// The sun cache takes its own full copy at construction, before any cull.
function shoreVisibility(mesh,sway){
  const {geometry:g,instanceMatrix,instanceColor,count}=mesh;
  const buffers=[instanceMatrix,instanceColor,g.attributes.strip];
  const source=buffers.map(attr=>attr.array.slice());
  const matrix=new T.Matrix4(),bounds=[],ids=new Int32Array(count).fill(-1);
  g.computeBoundingBox();
  for(let i=0;i<count;i++){
    mesh.getMatrixAt(i,matrix);
    const box=g.boundingBox.clone().applyMatrix4(matrix);
    // Maximum wind displacement: 1.29² * 1.09 * 1.21 * .293 < .65 m.
    if(sway)box.expandByScalar(.7);
    bounds.push(box);
  }
  mesh.frustumCulled=false;
  return inView=>{
    let n=0,changed=false;
    for(let i=0;i<count;i++){
      if(!inView(bounds[i]))continue;
      if(ids[n]!==i){
        ids[n]=i;
        changed=true;
        for(let j=0;j<buffers.length;j++){
          const {array,itemSize:k}=buffers[j],src=source[j];
          for(let a=0;a<k;a++)array[n*k+a]=src[i*k+a];
        }
      }
      n++;
    }
    mesh.count=n;
    if(changed)for(const attr of buffers)attr.needsUpdate=true;
  };
}

export function buildDock(scene,maps,env,u,obstacles,haloMap,casters,stones,timberMaterial){
  const group=new T.Group(),rand=seeded(2479),obj=new T.Object3D();
  group.name='Lakeside';
  scene.add(group);
  u.glow={value:1};
  u.uDockCols={value:Array.from({length:10},()=>new T.Vector4(0,-10,-10,-.122))};
  u.uDockBarC={value:Array.from({length:8},()=>new T.Vector4(0,-10,-10,.1))};
  u.uDockBarA={value:Array.from({length:8},()=>new T.Vector4(0,1,0,.05))};
  u.uDockCount={value:10};
  const halo=new T.Sprite(new T.SpriteMaterial({map:haloMap,color:0xffac56,transparent:true,
    blending:T.AdditiveBlending,depthTest:true,depthWrite:false}));
  halo.position.copy(lamp);
  group.add(halo);
  const mats=[0,1,2].map(k=>surface(k===1?maps.slice(3):maps,env,u,k));
  yardGranite(scene,mats[1],stones,casters);
  group.userData.light=(ibl,day)=>{
    for(const m of mats)m.envMapIntensity=ibl*.28;
    u.glow.value=Math.max(.02,1.35*(1-T.MathUtils.smoothstep(day,.35,.85)));
    halo.scale.setScalar(.74+.36*u.rain.value);
    halo.material.opacity=.26*(u.glow.value-.02);
    halo.visible=halo.material.opacity>0;
  };
  const shoreBatches=[];
  function batch(name,g,k,max){
    const mesh=new T.InstancedMesh(g,mats[k],max),strip=new T.InstancedBufferAttribute(new Float32Array(4*max),4);
    mesh.name=name;
    mesh.count=0;
    g.setAttribute('strip',strip);
    group.add(mesh);
    if(k===1||k===2)shoreBatches.push(mesh);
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
      if(k===0){
        // Pre-mapped cordage uses identity. Wood never samples the rope strip.
        if(!rng)strip.setXYZW(i,1,1,0,0);
        else{
          const span=Math.min(t,.72);
          const offset=rng(),width=Math.min(.95,Math.max(w,h,d)/3.45);
          if(s<0)strip.setXYZW(i,-width,span,.025+offset*(.95-width),.024+rng()*(.722-span));
          else strip.setXYZW(i,s,span,offset,.024+rng()*(.722-span));
        }
      }else strip.setXYZW(i,s,t,rng(),Math.floor(rng()*8)/8+.009);
    };
  }
  let mooring;
  const board=batch('Timber',new T.BoxGeometry(),0,210);
  const pole=batch('Piles',bandUV(new T.CylinderGeometry(.93,1,1,18),1,0,1,true),0,105);
  const helix=Array.from({length:169},(_,i)=>{
    const turns=4.2*i/168,a=turns*Math.PI*2;
    const r=.135+.0016*Math.sin(2.12*a)+.0011*Math.cos(.83*a);
    const y=-.032*turns+.0027*Math.sin(a)+.0014*Math.sin(1.18*a);
    return new T.Vector3(-r*Math.cos(a),y,r*Math.sin(a));
  });
  const lash=batch('Lashings',ropeTube(helix,.014,168,.841,.979),0,14);
  const iron=0x484142,wood=0xb5a49a;
  const plank=(x,y,z,w,h,d,tint=wood,rx=0,rz=0)=>{
    const width=[w,h,d].sort((a,b)=>a-b)[1];
    board(x,y,z,w,h,d,tint,0,rx,rz,-1,Math.min(.32,width/2.6));
  };
  const deck=[];
  for(let z=23;z<39;){
    const span=Math.min(.213+rand()*.102,(z<35?35:39)-z),wide=z>=35;
    if(span>.04){
      const seam=1.44+rand();
      for(const [a,b] of wide?[[-.8,seam-.009],[seam+.009,4.8]]:[[.84,3.16]]){
        const v=.42+.46*rand();
        plank((a+b)/2+.04*(rand()-.5),deckY-.039+rand()*.007,z+span/2,b-a+.05*rand(),.073,span-.016,
          new T.Color(v,v*.94,v*.89),.019*(rand()-.5),.004*(rand()-.5));
        deck.push(obj.matrix.clone());
      }
    }
    z+=span;
  }
  for(const x of [1.12,2,2.88,-.52,4.52])plank(x,deckY-.17,x<1||x>3?37:31,.18,.21,x<1||x>3?4:16);
  let colIdx=0,barIdx=0;
  for(const z of [23.7,26.15,28.93,32.1,34.88,35.34,38.64]){
    const wide=z>35;
    plank(2,deckY-.34,z,wide?5.76:2.48,.15,.2);
    for(const side of [-1,1]){
      const x=2+side*(wide?2.84:1.18),h=1.55+rand()*.39;
      const topY=deckY+h-1.175,botY=Math.min(topY-2.35,ground(x,z)-.45),len=topY-botY;
      pole(x,(topY+botY)/2,z,.124,len,.124,0x978678,0,0,0,len/3.2,.25);
      if(z>34&&colIdx<6)u.uDockCols.value[colIdx++].set(x,topY,z,-.122);
      const dedicated=wide&&side<0&&z===35.34,ordinary=rand()<.54;
      if(dedicated)mooring=new T.Vector3(x,topY-.065,z);
      else if(ordinary)lash(x,topY-.135,z,1,1,1,0xdfd2be,0,0,0,1,1,null);
      // Five old ring instances consumed two strip draws each, even here.
      if(ordinary)for(let j=0;j<10;j++)rand();
    }
  }
  // Open-sided lean-to, pitched roof, braces and a suspended storm lamp.
  const roofPitch=-.212, roofSlope=-Math.tan(roofPitch), cosPitch=Math.cos(roofPitch), sinPitch=Math.sin(roofPitch);
  const roofMidY=rx=>deckY+2.65-(rx-2.53)*roofSlope;
  const roofUnderY=rx=>roofMidY(rx)-.032/cosPitch;
  const rafterMidY=rx=>roofUnderY(rx)-.065/cosPitch+.004;
  for(const z of [35.54,38.43]){
    for(const x of [2.82,4.47]){
      obstacles.push([x,z,.23]);
      const topY=rafterMidY(x)-.055;
      const h=topY-deckY;
      plank(x,deckY+h/2,z,.13,h,.13);
      u.uDockCols.value[colIdx++].set(x,topY,z,.065);
      const rx=z<36?.78:-.78, bz=z+(z<36?.26:-.26);
      plank(x,topY-.40,bz,.086,.76,.086,wood,rx);
      u.uDockBarC.value[barIdx].set(x,topY-.40,bz,.38);
      u.uDockBarA.value[barIdx++].set(0,Math.cos(rx),Math.sin(rx),.046);
    }
    const ry=rafterMidY(3.65);
    plank(3.65,ry,z,2.17,.13,.15,wood,0,roofPitch);
    u.uDockBarC.value[barIdx].set(3.65,ry,z,1.085);
    u.uDockBarA.value[barIdx++].set(cosPitch,sinPitch,0,.072);
  }
  for(const x of [2.82,4.47]){
    const by=rafterMidY(x)-.125;
    plank(x,by,37,.12,.14,3.48);
    u.uDockBarC.value[barIdx].set(x,by,37,1.74);
    u.uDockBarA.value[barIdx++].set(0,0,1,.068);
  }
  for(let i=0;i<11;i++){
    const x=2.53+i*.22;
    plank(x,roofMidY(x),37,.223,.064,3.63,0x958775,0,roofPitch);
  }
  const {x,y,z}=lamp;
  const lampRand=seeded(4109);
  const rodTop=roofUnderY(x)+.006, rodBot=y+.14, rodLen=rodTop-rodBot;
  pole(x,(rodTop+rodBot)/2,z,.011,rodLen,.011,iron);
  // The previous four poles and globe each consumed two strip values.
  // Keep all seed-dependent rocks, plants and obstacles in place.
  for(let i=0;i<10;i++)rand();
  pole(x,roofUnderY(x)-.014,z,.052,.028,.052,iron,0,0,0,1,1,lampRand);
  group.add(stormLamp(lamp,u));

  const excluded=stones.map(({x,z,matrix})=>axis(x,z,0,0,matrix.getMaxScaleOnAxis()*1.65));
  const timberArea=[],timber=[];
  for(const [x,z,r] of obstacles)if(z>8&&z<25)excluded.push(axis(x,z,0,0,r));
  for(const [cx,cz,len,yaw] of [[-1.34,12,3.2,.2],[3.72,16,2.7,-.46],[-1.15,19,3.64,-.25],[4.74,21,2.1,.4]]){
    const dx=.5*len*Math.sin(yaw),dz=.5*len*Math.cos(yaw),side=Math.sign(cx-trail(cz));
    for(let j=0;;j++){
      if(j>512)throw Error('No clear trail timber placement');
      const radius=.25*Math.sqrt(j);
      const x=cx+side*radius*Math.abs(Math.cos(2.4*j)),z=cz+radius*Math.sin(2.4*j);
      if(Math.abs(z-cz)>1.65||Math.abs(x-trail(z))<1.67)continue;
      const sx=x+side*1.04;
      const log=axis(x,z,dx,dz,.21),stump=axis(sx,z,0,0,.23);
      if(gap(log,stump)<.45||excluded.some(o=>gap(log,o)<.06||gap(stump,o)<.06))continue;
      excluded.push(log,stump);
      timberArea.push(log,stump);
      const a=ground(x-dx,z-dz),b=ground(x+dx,z+dz);
      for(let i=-5;i<=5;i++)obstacles.push([x+dx*i/5,z+dz*i/5,.34]);
      obstacles.push([sx,z,.31]);
      obj.position.set(x,(a+b)/2+.135,z);
      obj.rotation.set(Math.PI/2-Math.atan2(b-a,len),yaw,0,'YXZ');
      obj.scale.set(.186,len*.93,.186);
      obj.updateMatrix();
      timber.push(deadwood(obj.matrix,(timber.length/2)%3));
      obj.position.set(sx,ground(sx,z)+.19,z);
      obj.rotation.set(0,0,0);
      obj.scale.set(.17,.54,.17);
      obj.updateMatrix();
      timber.push(deadwood(obj.matrix,-1));
      break;
    }
  }
  const trailLogs=timberBatch(timber,timberMaterial,'Trail deadwood');
  group.add(trailLogs);
  casters.push({src:trailLogs});
  const rocks=[1,5,8,13].map(n=>batch('Granite',granite(n),1,220));
  function stone(x,z,r){
    if(Math.abs(x-2)<1.56&&z>21)return;
    if(z<25&&timberArea.some(log=>gap(log,axis(x,z,0,0,1.8*r))<.06)){
      // Skip obstructing rocks without changing downstream seeded placement.
      for(let i=0;i<8;i++)rand();
      return;
    }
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
    const tint=rand()<.6?0x586044:0x75754c,yaw=rand()*6.28;
    const clump=.52*Math.sin(1.47*z+.81*x)+.36*Math.cos(3.13*x-.93*z)+.22*Math.sin(4.51*z+2.17*x);
    const vigor=T.MathUtils.smoothstep(clump,-.52,.31);
    if(vigor>.09){
      const size=h*(.41+.66*vigor);
      grass(x,ground(x,z)-.046,z,size*1.6,size,size*1.6,tint,yaw);
    }else{rand();rand()} // Preserve both strip draws before trail stone placement.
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
  // Preserve the original eight timber UV draws.
  for(let i=0;i<16;i++)rand();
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
  // Keep strip offsets on the west-bank stream too.
  const west=seeded(58319);
  for(let i=0;i<19;i++){
    const cx=-27+21*(i+west())/19,inland=west()*2.8-.25;
    for(let j=0;j<3;j++){
      const x=cx+west()*1.6-.8,z=shore(x)-inland+west()-.5;
      const r=j?.18+.36*west():.51+.65*west(),h=r*(.47+.39*west());
      rocks[Math.floor(west()*4)](x,ground(x,z)-.22*h,z,r,h,r*.81,0xb4b7a8,west()*6.28,.17*west(),-.19*west(),1.6,.84,west);
    }
    for(let j=0;j<16;j++){
      const x=cx+west()*2-1,z=shore(x)-inland-west()*1.8;
      const h=.26+.54*west();
      grass(x,ground(x,z)-.05,z,h*1.31,h,h*1.31,west()<.5?0x76733b:0xa39857,west()*6.28,0,0,1,1,west);
    }
  }
  const cullers=[...shoreBatches,shoreGrass].map(src=>shoreVisibility(src,src.material===mats[2]));
  group.userData.cull=inView=>{for(const cull of cullers)cull(inView)};
  const boatMaps=maps.length>=9?maps.slice(6,9):(()=>{
    const loader=new T.TextureLoader();
    return ['diff','nor','rough'].map(channel=>{
      const map=loader.load('./textures/dock/boat_'+channel+'.jpg');
      map.wrapS=map.wrapT=T.RepeatWrapping;
      map.anisotropy=8;
      if(channel==='diff')map.colorSpace=T.SRGBColorSpace;
      return map;
    });
  })();
  const finish=surface(boatMaps,env,u,-.25);
  mats.push(finish);
  group.userData.animate=workboat(group,finish,u,casters,mooring);
  group.userData.deck=deck;
  group.userData.animate();
  return group;
}

// Wave vectors, angular speeds and amplitudes are shared by CPU flotation,
// vertex displacement and the filtered derivative in the fragment shader.
const spectrum=[
  [1.083,.717,2.923,.00535],[-.181,1.532,3.217,.0047],
  [.903,-1.622,3.549,.0041],[-1.274,-1.901,4.119,.0032],
  [2.053,.024,3.831,.0035],[-2.297,1.365,4.573,.0027]
];
const swellGLSL=`
uniform vec2 uWind;
vec2 bendPhase(vec2 p){
  return vec2(dot(p,vec2(.263,-.187))-.319*uWind.y,dot(p,vec2(.149,.337))+.227*uWind.y);
}
float heave(vec2 p){
  vec2 q=p+vec2(1.37,1.08)*sin(bendPhase(p));
  return uWind.x*(${spectrum.map(([x,z,w,a])=>`${a}*sin(dot(q,vec2(${x},${z}))-${w}*uWind.y)`).join('+')});
}
float pileGap(vec2 p){
  float x=abs(p.x-2.),z=p.y;
  float nearZ=min(min(abs(z-26.15),abs(z-28.93)),min(abs(z-32.1),abs(z-34.88)));
  return min(length(vec2(x-1.18,nearZ)),length(vec2(x-2.84,abs(z-36.99)-1.65)))-.12;
}
`;

// One inset atlas interval per board, shared across bevels and long faces.
function woodBoxUV(geo,w,h,d,offset=.5){
  const scale=Math.min(.52,.95/Math.max(w,h,d));
  const {position:p,normal:n,uv}=geo.attributes;
  for(let i=0;i<p.count;i++){
    const axes=Math.abs(n.getX(i))>.5?[2,1]:Math.abs(n.getY(i))>.5?[0,2]:[0,1];
    const size=[w,h,d];
    if(size[axes[0]]<size[axes[1]])axes.reverse();
    const [a,b]=axes;
    const u=p.getComponent(i,a),v=p.getComponent(i,b);
    const width=Math.min(.39,.52*size[b]);
    uv.setXY(i,.5+u*scale,.025+(.39-width)*offset+width*(.5+v/size[b]));
  }
  return geo;
}

function boatBoard(w,h,d,bevel=0,offset=.5){
  const steps=bevel?3:1;
  const g=new T.BoxGeometry(w,h,d,steps,steps,steps);
  if(bevel){
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const outer=[w,h,d].map((s,j)=>Math.abs(p.getComponent(i,j))>s*.4);
      const cut=bevel*(1-1/Math.sqrt(outer.filter(Boolean).length));
      for(const [j,s] of [w,h,d].entries()){
        p.setComponent(i,j,Math.sign(p.getComponent(i,j))*(s*.5-(outer[j]?cut:bevel)));
      }
    }
  }
  woodBoxUV(g,w,h,d,offset);
  if(bevel)g.computeVertexNormals();
  return g;
}

function rolledCanvas(bTarp,bRope,FLOOR_Y){
  // The cloth and the cords follow the same oval. Pack stations around the
  // binding grooves so the cord rests on the valley, clear of its shoulders.
  const roll=g=>g.rotateY(-.08).translate(-.42,FLOOR_Y+.155,.40);
  const half=[.09,.195,.253,.284,.31,.336,.369,.414,.45,.47];
  const lengths=[...half.map(x=>-x).reverse(),0,...half],radial=48;
  function section(x,a){
    const tie=Math.exp(-(((Math.abs(x)-.31)/.032)**2));
    const slack=(1-tie)*(1-T.MathUtils.smoothstep(Math.abs(x),.414,.47));
    // Turn the fabric back over itself for a thin hanging lip. Ease it flat
    // at the ties and at the circular edges of the end folds.
    const k=Math.round(a*radial/(2*Math.PI));
    const hem=k>=3&&k<=7?[[.46,0],[.35,.043],[.342,.077],[.51,.072],[.76,.033]][k-3]:null;
    if(hem)a=T.MathUtils.lerp(a,hem[0],slack);
    const y=Math.sin(a),z=Math.cos(a);
    const fold=.021*Math.sin(3*a+4*x)+.017*Math.cos(7*a-6*x)+.021*Math.sin(16*x+z);
    const r=(1-.09*tie)*(1+(fold+(hem?hem[1]:0))*slack*(1-.84*Math.max(0,-y)));
    return [.112*y*r,.132*z*r];
  }
  const pos=[],uv=[],idx=[],seams=[];
  function ring(x,radius,cap){
    const base=pos.length/3;
    seams.push(base);
    for(let k=0;k<=radial;k++){
      const f=k/radial,a=f*2*Math.PI,[y,z]=section(x,a);
      // Five spiral turns with rolled lips and a recessed core. The groove
      // tapers to zero at both boundaries to meet the shell without a crack.
      const depth=1-radius;
      const turn=.5+.5*Math.cos(10*Math.PI*depth+a);
      const lip=.010*(1-turn**3)*Math.min(1,depth*12,radius*9);
      pos.push(cap?x-Math.sign(x)*(.021*depth+lip):x,y*radius,z*radius);
      if(cap)uv.push(.5+z*radius,.785+y*radius*.47);
      else uv.push(.5+x,.727+.116*f);
    }
    return base;
  }
  function bridge(a,b){
    for(let k=0;k<radial;k++)idx.push(a+k,b+k,b+k+1,a+k,b+k+1,a+k+1);
  }
  for(const [i,x] of lengths.entries()){
    const row=ring(x,1,false);
    if(i)bridge(row-radial-1,row);
  }
  for(const sign of [-1,1]){
    let prev=ring(sign*.47,1,true);
    for(let j=1;j<40;j++){
      const row=ring(sign*.47,1-j/40,true);
      if(sign>0)bridge(prev,row);else bridge(row,prev);
      prev=row;
    }
    const center=pos.length/3;
    pos.push(sign*.449,0,0);
    uv.push(.5,.785);
    for(let k=0;k<radial;k++)idx.push(center,prev+k+(sign>0?1:0),prev+k+(sign>0?0:1));
  }
  const canvas=new T.BufferGeometry();
  canvas.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  canvas.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  canvas.setIndex(idx);
  canvas.computeVertexNormals();
  const cn=canvas.attributes.normal;
  for(const i of seams){
    const n=new T.Vector3().fromBufferAttribute(cn,i).add(new T.Vector3().fromBufferAttribute(cn,i+radial)).normalize();
    for(const j of [i,i+radial])cn.setXYZ(j,n.x,n.y,n.z);
  }
  bTarp.push(roll(canvas));
  for(const x of [-.31,.31]){
    const loop=Array.from({length:radial},(_,i)=>{
      const a=i*2*Math.PI/radial,[y,z]=section(x,a);
      return new T.Vector3(x,y+.007*Math.sin(a),z+.007*Math.cos(a));
    });
    const path=new T.CatmullRomCurve3(loop,true);
    const tie=new T.TubeGeometry(path,96,.006,10,true);
    bRope.push(roll(bandUV(tie,path.getLength()*4.5,.911,.989)));
  }
}

function workboat(group,material,u,casters,mooring){
  const up=new T.Vector3(0,1,0);
  const HL = 3.42, BM = 1.08, HT = 0.78, NST = 8, NU = 48, WATERLINE_LOCAL = 0.27, FLOOR_Y = 0.41;

  const hullAt = (u, v) => {
    const bowT = Math.max(0, u);
    const sternT = Math.max(0, -u);
    const keel = 0.06 + 0.20 * (bowT ** 3.2) + 0.14 * (sternT ** 2.6);
    const sheer = HT + 0.36 * (bowT ** 2.5) + 0.16 * (sternT ** 2.1);
    const y = keel + (sheer - keel) * v;
    let longW;
    if (u >= 0) longW = Math.pow(Math.max(0, 1 - Math.pow(u, 2.1)), 0.78);
    else longW = 0.46 + 0.54 * Math.pow(Math.max(0, 1 - Math.pow(-u, 2.2)), 0.82);
    const flare = Math.pow(Math.sin(Math.min(1, v) * Math.PI * 0.5), 0.62) * (0.92 + 0.14 * v);
    const xFlare = u * HL * (1 + (u > 0 ? 0.065 * v * (bowT ** 2.5) : 0.025 * v * (sternT ** 2)));
    return [xFlare, y, BM * longW * flare];
  };

  const widthAt = (u, yTarget) => {
    const p0 = hullAt(u, 0), p1 = hullAt(u, 1);
    const v = T.MathUtils.clamp((yTarget - p0[1]) / Math.max(0.05, p1[1] - p0[1]), 0, 1);
    return hullAt(u, v)[2];
  };

  const strakes = [], bTrim = [], bSeats = [], bOars = [], bTarp = [], bRope = [];

  for (const sg of [-1, 1]) {
    for (let i = 0; i < NST; i++) {
      const pos = [], uv = [], idx = [];
      for (let k = 0; k <= NU; k++) {
        const u = -1.0 + 2.0 * (k / NU);
        // Independent underside normals keep the 22 mm clinker lip crisp.
        for (const r of [-1, 0, 0, 1]) {
          const p = hullAt(u, (i + Math.max(0, r)) / NST);
          const lap = r === 0 ? 0.022 * Math.min(1, p[2] * 5.0, (1 + u) * 12) : 0.0;
          const py = p[1];
          pos.push(p[0], py, sg * (p[2] + lap));
          uv.push(.5+p[0]*.13,.024+.392*(i+(r<0?0:r===0?.09:.99))/NST);
        }
      }
      for (let k = 0; k < NU; k++) for (let face = i ? 0 : 1; face < 2; face++) {
        const a = k * 4 + face * 2, b = a + 1, c = a + 4, d2 = a + 5;
        // Each triangular end of the lap collapses to one shared edge.
        if(face||k>0)idx.push(a,sg>0?c:b,sg>0?b:c);
        if(face||k<NU-1)idx.push(b,sg>0?c:d2,sg>0?d2:c);
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      strakes.push(g);
    }
  }

  // Transom stern + external rudder & tiller
  {
    const pos = [], uv = [], idx = [];
    const segV = 8;
    for (let i = 0; i <= segV; i++) {
      const v = i / segV, p = hullAt(-1.0, v), py = p[1];
      for(const sign of i?[-1,1]:[1]){
        pos.push(p[0],py,sign*p[2]);
        uv.push(.5+sign*p[2]*.52,.025+.39*v);
      }
    }
    idx.push(0,2,1);
    for(let i=1;i<segV;i++){
      const a=i*2-1;
      idx.push(a,a+1,a+2,a+1,a+3,a+2);
    }
    const tg = new T.BufferGeometry();
    tg.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    tg.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    tg.setIndex(idx);
    tg.computeVertexNormals();
    strakes.push(tg);
    const topP = hullAt(-1.0, 1.0);
    bTrim.push(boatBoard(.09,.075,topP[2]*2.04,.009).translate(topP[0], topP[1] + .044, 0));

    const pBot=hullAt(-1,.1),rx=topP[0]-.092;
    bTrim.push(boatBoard(.27,.74,.06,.012).translate(rx-.182,pBot[1]+.34,0));
    bTrim.push(boatBoard(.09,.91,.08,.008).translate(rx,pBot[1]+.455,0));
    bTrim.push(bandUV(new T.CylinderGeometry(.024,.032,.90,12),.47,.174,.268,true)
      .rotateZ(Math.PI/2-.14).translate(rx+.497,pBot[1]+.845,0));
  }

  const addBoatTube=(pts,r,segs=24,radSeg=10)=>{
    const curve=new T.CatmullRomCurve3(pts.map(p=>new T.Vector3(...p)));
    const tube=bandUV(new T.TubeGeometry(curve,segs,r,radSeg),Math.min(.96,curve.getLength()*.52),.11,.11+3.2*r);
    const uv=tube.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setX(i,.02+uv.getX(i));
    bTrim.push(tube);
  };

  for (const sg of [-1, 1]) {
    const rail = [];
    for(let k=0;k<=64;k++){
      const p=hullAt(T.MathUtils.lerp(-.979,.994,k/64),1);
      rail.push([p[0],p[1]+.043,sg*(p[2]+.012)]);
    }
    addBoatTube(rail,.042,96);
    for (const uLock of [-0.08, 0.24]) {
      const pl = hullAt(uLock, 1.0);
      bTrim.push(boatBoard(.16,.032,.058,.006).translate(pl[0],pl[1]+.105,sg*(pl[2]+.012)));
    }
  }
  {
    const st = [];
    for (let j = 0; j <= 10; j++) {
      const p = hullAt(1.0, j / 10);
      st.push([p[0]+.051+j*.0031,p[1]+j*.012,0]);
    }
    addBoatTube(st, 0.048, 14);
  }

  // Stop the frames aft of the locker. Keep the turn of each frame
  // below the duckboards and inset from the narrow stern strakes.
  for(const u of [-.77,-.62,-.49,-.28,-.14,0,.205,.33,.425,.59]){
    const [x,top]=hullAt(u,1),keel=hullAt(u,0)[1];
    const frame=[];
    for(let i=0;i<=9;i++){
      const y=T.MathUtils.lerp(top-.01,FLOOR_Y-.042,i/9);
      const p=hullAt(u,(y-keel)/(top-keel));
      frame.push([p[0],y,p[2]-.052]);
    }
    const [bx,by,bz]=frame[9];
    frame.push([bx,by-.042,bz-.11],[x,by-.07,bz*.47]);
    const opposite=frame.slice().reverse().map(([x,y,z])=>[x,y,-z]);
    addBoatTube([...frame,[bx,by-.08,0],...opposite],.026,36,8);
  }

  // Seal the well above the moving waterline.
  {
    const pos = [], uv = [], idx = [];
    for (let k = 0; k <= 28; k++) {
      const u = -.98 + 1.69 * (k / 28);
      const p0 = hullAt(u, 0), p1 = hullAt(u, 1);
      const vf = T.MathUtils.clamp((FLOOR_Y - p0[1]) / Math.max(0.05, p1[1] - p0[1]), 0, 1);
      const pf = hullAt(u, vf);
      const w = pf[2] - .127;
      for (const s of [-1, 1]) { pos.push(pf[0], FLOOR_Y, s * w); uv.push(.57+pf[0]*.16,.22+s*w*.17); }
    }
    for (let k = 0; k < 28; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const fg = new T.BufferGeometry();
    fg.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    fg.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    fg.setIndex(idx);
    fg.computeVertexNormals();
    bSeats.push(fg);
    // Raised slatted wooden duckboards on top of sealed floor for crisp 3D planking lines from aerial views
    for (const zOff of [-0.52, -0.34, -0.17, 0.0, 0.17, 0.34, 0.52]) {
      const halfSpan = Math.max(0.45, (1.0 - Math.abs(zOff) * 0.85) * 2.65);
      const aft=-.18-halfSpan,fore=Math.min(2.26,halfSpan-.18);
      bSeats.push(boatBoard(fore-aft,.036,.138,0,(2+zOff*3.6)%1).translate((aft+fore)/2,FLOOR_Y+.022,zOff));
    }
  }

  // Short wooden bow foredeck (+Y CCW winding!) + stern seat bench + 3 wide thwarts
  {
    const pos = [], uv = [], idx = [];
    const yDeck = HT + 0.14, locker=.66;
    const [xAft,yAft]=hullAt(locker,.92);
    // Fit the vertical locker face in horizontal planks. Use the narrower
    // forward station to account for the rake of the stem near the floor.
    for(let i=0;i<5;i++){
      const pitch=(yAft-FLOOR_Y)/5,y=FLOOR_Y+.001+i*pitch,h=pitch-.002;
      const board=new T.BoxGeometry(.036,h,2),p=board.attributes.position;
      for(let j=0;j<p.count;j++){
        const level=y+h/2+p.getY(j);
        p.setZ(j,p.getZ(j)*(widthAt(.678,level)-.062));
      }
      woodBoxUV(board,.036,h,2,i/4);
      board.computeVertexNormals();
      bSeats.push(board.translate(xAft+.018,y+h/2,0));
    }
    for (let k = 0; k <= 8; k++) {
      const u = locker + .31 * (k / 8), p = hullAt(u, 0.92);
      for (const s of [-1, 1]) { pos.push(p[0], Math.min(p[1], yDeck + (u - 0.66) * 0.45), s * (p[2] - .066)); uv.push(.08+(p[0]-xAft)*.63,.22+s*(p[2]-.066)*.22); }
    }
    for (let k = 0; k < 8; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const dg = new T.BufferGeometry();
    dg.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    dg.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    dg.setIndex(idx);
    dg.computeVertexNormals();
    bSeats.push(dg);
  }
  for (const [u, bw, by] of [[-0.86, 0.42, 0.66], [-0.36, 0.30, 0.64], [0.12, 0.30, 0.65], [0.50, 0.28, 0.68]]) {
    const du = (bw * 0.5) / HL, yBot = by - 0.024;
    const halfW = Math.min(
      widthAt(Math.max(-1, u - du), yBot),
      widthAt(u, yBot),
      widthAt(Math.min(1, u + du), yBot)
    ) * 0.94;
    bSeats.push(boatBoard(bw,.048,halfW*2,0,(u+1)*.65).translate(u * HL, by, 0));
  }

  // Loft one continuous section from the turned grip through the spoon tip.
  function addOar(start,end){
    const a=new T.Vector3(...start),axis=new T.Vector3(...end).sub(a);
    const l=axis.length(),along=axis.normalize(),across=along.clone().cross(up).normalize();
    const vertical=across.clone().cross(along);
    const stations=[
      [0,.016,.016],[.007,.021,.021],[.03,.022,.022],[.16,.019,.019],
      [.21,.024,.024],[.36,.029,.029],[l*.49,.028,.028],[l-.32,.026,.026],
      [l-.09,.024,.024],[l-.04,.0245,.0235],[l,.027,.022],[l+.035,.033,.020],
      [l+.08,.045,.017],[l+.13,.059,.014],[l+.20,.075,.012],[l+.29,.088,.010],
      [l+.38,.093,.009],[l+.46,.094,.008],[l+.53,.091,.007]
    ];
    // Elliptical stations meet the long edges tangentially at the shoulder.
    for(let i=1;i<=10;i++){
      const theta=i*Math.PI/21;
      stations.push([l+.53+.135*Math.sin(theta),.091*Math.cos(theta),.007*Math.cos(theta)]);
    }
    const pos=[],uv=[],idx=[],radial=24;
    for(const [j,[x,w,h]] of stations.entries()){
      const spoon=T.MathUtils.smoothstep(x,l,l+.4),base=pos.length/3;
      for(let k=0;k<=radial;k++){
        const angle=k*Math.PI*2/radial,c=Math.cos(angle),s=Math.sin(angle);
        const spine=.005*s*(1-c*c)**3;
        const lift=h*s+spoon*((.013*c*c+spine)*w/.094+.012*((x-l)/.665)**2);
        const point=a.clone().addScaledVector(along,x).addScaledVector(across,w*c).addScaledVector(vertical,lift);
        pos.push(...point.toArray());
        uv.push(.025+.95*x/(l+.665),.511+.138*k/radial);
        if(j&&k){
          const b=base+k,d=b-radial-1;
          idx.push(d-1,b-1,b,d-1,b,d);
        }
      }
    }
    // Only the flat grip gets a planar cap. Close the curved spoon with a
    // final pole on its centreline, preserving the camber up to the tip.
    const cap=pos.length/3;
    for(let k=0;k<radial;k++){
      pos.push(...pos.slice(3*k,3*k+3));
      const theta=k*2*Math.PI/radial;
      uv.push(.025+.008*Math.cos(theta),.58+.008*Math.sin(theta));
    }
    for(let k=1;k<radial-1;k++)idx.push(cap,cap+k,cap+k+1);
    const last=(stations.length-1)*(radial+1),tip=pos.length/3;
    pos.push(...a.clone().addScaledVector(along,l+.665).addScaledVector(vertical,.012).toArray());
    uv.push(.975,.58);
    for(let k=0;k<radial;k++)idx.push(last+k,tip,last+k+1);
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.setIndex(idx);
    g.computeVertexNormals();
    bOars.push(g);
  }
  addOar([1.75,.742,.36],[-1.55,.692,-.32]);
  for(const [x,seatTop] of [[-.36*HL,.664],[.12*HL,.674]]){
    const z=-.44+(1.55-x)*.62/3.27,h=.779-seatTop-.001;
    bSeats.push(boatBoard(.10,h,.105,.006).translate(x,seatTop+.001+h/2,z));
  }
  addOar([1.55,.811,-.44],[-1.72,.811,.18]);

  rolledCanvas(bTarp,bRope,FLOOR_Y);
  const chest=g=>g.rotateY(-.18).translate(1.04,FLOOR_Y+.041,.14);
  bSeats.push(chest(boatBoard(.54,.20,.44).translate(0,.10,0)));
  bSeats.push(chest(boatBoard(.56,.028,.46).translate(0,.2145,0)));
  for(const x of [-.19,.19])bTrim.push(chest(boatBoard(.034,.017,.45).translate(x,.2375,0)));

  const spiral=[],ropeY=FLOOR_Y+.0575;
  for(let k=0;k<=152;k++){
    const t=k/152,a=2*Math.PI*3.8*(t-1)-Math.PI/2;
    const r=.095+.13*t+.0047*Math.sin(2*a)+.0029*Math.sin(3.07*a)+.0018*Math.sin(1.32*a);
    spiral.push(new T.Vector3(r*Math.cos(a),ropeY+.0009*Math.sin(2.3*a),r*Math.sin(a)));
  }
  for(const [x,z] of [[.056,-.227],[.135,-.241],[.187,-.259],[.232,-.26]])
    spiral.push(new T.Vector3(x,ropeY,z));
  bRope.push(ropeTube(spiral,.014,160,.911,.989).translate(-2.05,0,.075));

  const boat=new T.Group();
  boat.name='Nordic clinker workboat';
  group.add(boat);
  const eye=new T.Vector3(3.704,1.17,.12545);
  bTrim.push(bandUV(new T.TorusGeometry(.065,.013,10,24),.22,.45,.48).rotateY(Math.PI/2).translate(...eye.toArray()));
  const x=-2.48,z=36.85;
  const rig=painter(eye,mooring,new T.Vector3(x,waterY-WATERLINE_LOCAL,z));
  bRope.push(rig.seizing);
  for(const s of [-1,1])for(const t of [-.08,.24]){
    const [x,y,z]=hullAt(t,1);
    addBoatTube([[-.054,.132],[0,.164],[.054,.132]].map(([a,b])=>[x+a,y+b,s*(z+.012)]),.012,10);
  }
  // Preserve the lakeside instancing and color defines even for single hull batches.
  function part(parent,g,tint,name){
    g.setAttribute('strip',new T.InstancedBufferAttribute(new Float32Array([1,1,0,0]),4));
    const mesh=new T.InstancedMesh(g,material,1);
    mesh.name=name;
    mesh.setColorAt(0,new T.Color(tint));
    parent.add(mesh);
    casters.push({src:mesh});
    return mesh;
  }
  for(const [pieces,tint,name] of [[strakes,0xe0dcd5,'Clinker'],[bTrim,0xbaa592,'Rails and frames'],
    [bSeats,0xe5cfb8,'Thwarts'],[bOars,0xd4ba92,'Oars'],[bTarp,0xc8cfc6,'Canvas'],[bRope,0xe4dac6,'Coil']]){
    part(boat,mergeGeometries(pieces),tint,name);
  }
  const rope=part(group,rig.line,0xe4dac6,'Painter');
  rope.frustumCulled=false;
  function wave(x,z){
    const w=u.uWind.value;
    const qx=x+1.37*Math.sin(.263*x-.187*z-.319*w.y);
    const qz=z+1.08*Math.sin(.149*x+.337*z+.227*w.y);
    let height=0;
    for(const [kx,kz,speed,amp] of spectrum)height+=amp*Math.sin(kx*qx+kz*qz-speed*w.y);
    return height*w.x;
  }
  return ()=>{
    const fore=wave(x,z-1.5),aft=wave(x,z+1.5);
    boat.position.set(x,waterY-WATERLINE_LOCAL+.54*wave(x,z)+.23*(fore+aft),z);
    boat.rotation.set(.42*(wave(x-.84,z)-wave(x+.84,z)),Math.PI/2,(fore-aft)/3,'YZX');
    boat.updateMatrix();
    rig.follow(boat.matrix);
  };
}

// One continuous sweep: the bight passes through the moving ring, the
// hanging span comes up to the pile from below, and the turns stay fixed.
function painter(eye,pile,origin){
  const axis=new T.Vector3(-Math.sqrt(.75),0,.5),out=new T.Vector3(.5,0,Math.sqrt(.75));
  const anchor=eye.clone();
  anchor.z+=.065;
  const seizing=ropeTube(Array.from({length:121},(_,i)=>{
    const a=i*Math.PI/10;
    const p=anchor.clone().addScaledVector(axis,.081+.037*i/120).addScaledVector(out,.0344*Math.cos(a));
    p.y+=.0216*Math.sin(a);
    return p;
  }),.0028,120,.911,.989);
  const loop=new T.CatmullRomCurve3([
    [.12,-.0145],[.088,-.015],[.047,-.024],[.01,-.031],[-.015,-.0245],
    [-.028,0],[-.015,.0245],[.01,.031],[.047,.024],[.088,.015],[.14,.0145]
  ].map(([a,b])=>anchor.clone().addScaledVector(axis,a).addScaledVector(out,b)));
  const splice=loop.getSpacedPoints(36),end=splice.length-1,span=40,start=end+span;
  const neutral=splice[end].clone().applyAxisAngle(new T.Vector3(0,1,0),Math.PI/2).add(origin);
  // The pile tapers to .1153 m at its head. Allow for the small increase
  // down the shaft and for the chord error between consecutive turns.
  const dx=pile.x-neutral.x,dz=pile.z-neutral.z,r=.1308;
  const angle=Math.atan2(dx,dz)-Math.asin(r/Math.hypot(dx,dz));
  const path=Array.from({length:start},()=>new T.Vector3());
  for(let i=0;i<=168;i++){
    const a=angle+i*Math.PI/20,rad=r+.00022*Math.sin(a*2.12);
    path.push(new T.Vector3(pile.x-rad*Math.cos(a),pile.y+(i-168)*.0008+.0016*Math.sin(a),pile.z+rad*Math.sin(a)));
  }
  const last=path.length-1,line=new T.BufferGeometry();
  const circle=Array.from({length:11},(_,i)=>[Math.cos(i*Math.PI/5),Math.sin(i*Math.PI/5)]);
  const size=path.length*11+2,indices=[],uv=[];
  const position=new T.BufferAttribute(new Float32Array(size*3),3).setUsage(T.DynamicDrawUsage);
  const normal=position.clone(),tangent=new T.Vector3(),side=new T.Vector3(),across=new T.Vector3();
  const up=new T.Vector3(0,1,0),v=new T.Vector3();
  function ring(j){
    const p=path[j];
    tangent.subVectors(path[Math.min(last,j+1)],path[Math.max(0,j-1)]).normalize();
    side.crossVectors(tangent,up).normalize();
    across.crossVectors(side,tangent);
    for(let k=0;k<=10;k++){
      const i=j*11+k;
      v.copy(side).multiplyScalar(circle[k][0]).addScaledVector(across,circle[k][1]);
      normal.setXYZ(i,v.x,v.y,v.z);
      v.multiplyScalar(.014).add(p);
      position.setXYZ(i,v.x,v.y,v.z);
    }
    if(!j||j===last){
      const i=size-(j?1:2);
      position.setXYZ(i,p.x,p.y,p.z);
      if(!j)tangent.negate();
      normal.setXYZ(i,tangent.x,tangent.y,tangent.z);
    }
  }
  function follow(matrix){
    for(let j=0;j<=end;j++)path[j].copy(splice[j]).applyMatrix4(matrix);
    for(let j=1;j<span;j++){
      const t=j/span;
      path[end+j].lerpVectors(path[end],path[start],t);
      path[end+j].y-=.64*t*(1-t);
    }
    for(let j=0;j<=start;j++)ring(j);
    // Only the loop, span and their first cap move. Long walks can leave
    // the boat off-screen for minutes without a renderer upload.
    for(const attribute of [position,normal]){
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0,(start+1)*33);
      attribute.addUpdateRange((size-2)*3,3);
      attribute.needsUpdate=true;
    }
  }
  follow(new T.Matrix4().makeRotationY(Math.PI/2).setPosition(origin));
  let length=0;
  for(let j=0;j<=last;j++){
    if(j>start)ring(j);
    if(j)length+=path[j].distanceTo(path[j-1]);
    for(let k=0;k<=10;k++){
      uv.push(3.7*length,.911+.0078*k);
      const a=j*11+k;
      if(k<10&&j<last)indices.push(a,a+11,a+1,a+11,a+12,a+1);
    }
  }
  for(let k=0;k<10;k++)indices.push(size-2,k,k+1,size-1,last*11+k+1,last*11+k);
  uv.push(-.04,.95,3.7*length+.04,.95);
  line.setIndex(indices);
  line.setAttribute('position',position);
  line.setAttribute('normal',normal);
  line.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  return {line,follow,seizing};
}

// Both the lake and the yard use the same expanding, footprint-filtered
// capillary waves. Change impact sites each cycle, even on small puddles.
export const rainRingsGLSL=`
uniform sampler2D cloudNoise;
float noiseAt(vec2 p){
  vec2 f=fract(p);
  return texture2D(cloudNoise,(floor(p)+f*f*(3.-2.*f)+.5)/256.).r;
}
vec2 rainRing(vec2 p,vec2 dx,vec2 dy){
  vec2 id=floor(p);
  float clock=time*(1.16+.91*noiseAt(id+41.))+noiseAt(id);
  vec2 site=id+floor(clock)*vec2(71.,29.);
  vec2 delta=fract(p)-.5-.38*(vec2(noiseAt(site+17.),noiseAt(site-23.))-.5);
  float r=length(delta),age=fract(clock),edge=r-.29*age;
  vec2 n=delta/max(.001,r);
  float footprint=length(vec2(dot(dx,n),dot(dy,n)));
  float envelope=smoothstep(.0,.09,age)*(1.-age)*exp(-17.*abs(edge))*(1.-smoothstep(.27,.31,r));
  return n*cos(79.*edge)*envelope*(1.-smoothstep(.018,.064,footprint));
}
`;

export function lake(scene,u,rainMist){
  const g=new T.PlaneGeometry(143,64,320,112).rotateX(-Math.PI/2).translate(16.5,waterY,56);
  const p=g.attributes.position,depth=new Float32Array(4*p.count);
  for(let i=0;i<p.count;i++){
    const t=(p.getZ(i)-24)/64;
    p.setZ(i,24+64*t*(.44+.56*t));
    depth[i*4]=shore(Math.min(p.getX(i),30));
    depth[i*4+1]=farBank(p.getX(i));
    depth[i*4+2]=westCape(p.getZ(i));
    depth[i*4+3]=eastCape(p.getZ(i));
  }
  g.setAttribute('coast',new T.BufferAttribute(depth,4));
  const mat=new T.ShaderMaterial({
    uniforms:{...u,mirrorMap:{value:null},reflection:{value:new T.Matrix4()},mirrorOn:{value:0},lantern:{value:lamp},
      fogNear:{value:scene.fog.near},fogFar:{value:scene.fog.far},fogTint:{value:scene.fog.color}},
    vertexShader:`
${swellGLSL}
attribute vec4 coast;
varying vec4 bank;
varying vec3 wp;
void main(){
  wp=position;
  bank=coast;
  float d=min(min(wp.x-bank.z,bank.w-wp.x),min(wp.z-bank.x,bank.y-wp.z));
  float lap=(.32+.68*smoothstep(.0,2.,d))*(.53+.47*smoothstep(.0,.72,pileGap(wp.xz)));
  wp.y+=lap*heave(wp.xz);
  wp.xz+=lap*uWind.x*.006*sin(bendPhase(wp.xz)+vec2(1.3,-2.1)*uWind.y);
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`,
    fragmentShader:`
varying vec4 bank;
varying vec3 wp;
uniform sampler2D mirrorMap,uRiverbed;
uniform float uDaylight,uClear,aurora;
uniform vec3 sunDir,sunColor;
${swellGLSL}
uniform mat4 reflection;
uniform float time,rain,mirrorOn,glow;
uniform vec3 horizon,lantern,fogTint;
uniform float fogNear,fogFar;
#define UNDERSTORY
${sunShadowGLSL}
${rainMist}
${rainRingsGLSL}
// Analytic slopes, with the shortest wavelengths filtered first.
vec2 waves(vec2 p,float pixel){
  float t=uWind.y;
  vec2 wind=vec2(.83,.55),crosswind=vec2(-.55,.83);
  vec2 phase=bendPhase(p),bent=p+vec2(1.37,1.08)*sin(phase);
  vec2 q=vec2(dot(bent,wind),dot(bent,crosswind));
  float turn=noiseAt(q*.61-vec2(.52*t,0.));
  vec2 slope=${spectrum.map(([x,z,w,a])=>`${a}*vec2(${x},${z})*cos(dot(bent,vec2(${x},${z}))-${w}*t)`).join('+')};
  vec2 warp=slope*vec2(1.37,1.08)*cos(phase);
  slope+=warp.x*vec2(.263,-.187)+warp.y*vec2(.149,.337);
  slope*=1.-smoothstep(.49,1.54,pixel);
  // Short, locally changing fetch breaks up the grazing reflections.
  vec2 gust=vec2(turn,noiseAt(bent*.39+.23*t))-.5;
  slope+=.042*gust*(1.-smoothstep(.4,1.18,pixel));
  vec2 chop=bent+gust*.79;
  slope+=vec2(.011*cos(dot(chop,vec2(6.7,-3.9))-6.3*t),
              .012*cos(dot(chop,vec2(3.2,8.7))-7.4*t))*(1.-smoothstep(.11,.31,pixel));
  vec2 ripple=q*vec2(14.3,6.1)-vec2(5.3*t,0.)+gust*2.;
  slope+=(wind*(noiseAt(ripple)-.5)+.86*crosswind*(noiseAt(ripple.yx*.81+t)-.5))
         *.145*(1.-smoothstep(.026,.082,pixel));
  slope+=.018*sin(vec2(52.*q.x+sin(q.y*14.),39.*q.y-34.*q.x)+13.*gust-vec2(16.,11.)*t)
         *(1.-smoothstep(.017,.049,pixel));
  return slope*(.32+.71*uWind.x);
}
void main(){
  vec3 ray=cameraPosition-wp,V=normalize(ray);
  float dist=length(ray),d=max(0.,min(min(wp.x-bank.z,bank.w-wp.x),min(wp.z-bank.x,bank.y-wp.z)));
  vec2 p=wp.xz;
  vec2 dx=dFdx(p),dy=dFdy(p);
  float pixel=max(length(dx),length(dy));
  float pile=max(0.,pileGap(p)),margin=min(d,pile);
  vec2 slope=waves(p,pixel)*mix(.58,1.,smoothstep(.0,.83,margin));
  if(rain>0.){
    mat2 rot=mat2(.8,.6,-.6,.8);
    slope+=rain*(.28*rainRing(p*1.86,dx*1.86,dy*1.86)
      +.23*transpose(rot)*rainRing(rot*p*1.19+6.7,rot*dx*1.19,rot*dy*1.19));
    // Broaden the unresolved impacts into filtered patches of patter at grazing angles.
    vec2 drift=vec2(time*3.7,0.);
    vec2 fine=vec2(noiseAt(p*8.+drift),noiseAt(p.yx*8.-drift.yx))-.5;
    vec2 coarse=vec2(noiseAt(p*1.3+drift),noiseAt(p.yx*1.3-drift.yx))-.5;
    vec2 patter=mix(fine,coarse,smoothstep(.038,.092,pixel));
    slope+=.117*rain*patter*(1.-smoothstep(21.,39.,dist))*(1.-smoothstep(.32,.78,pixel));
  }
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
    // A single texel spans several metres along a grazing ray. Keep the
    // footprint and the distorted reflection inside all four banks.
    float footprint=min(14.,pixel*2.6);
    float bankFade=smoothstep(.04,1.9+footprint,d);
    float distantBank=smoothstep(20.,44.,dist)*(1.-bankFade);
    offset*=mix(1.,1.08+.47*smoothstep(9.,30.,dist),uSunFade)*bankFade;
    vec2 uv=st+offset*smoothstep(vec2(0.),vec2(.023),edge);
    // At grazing angles sample just inside the reflected bank, away from the clip edge.
    uv.y-=.009*distantBank;
    sky=texture2D(mirrorMap,clamp(uv,.001,.999)).rgb;
    if(aurora>0.){
      // A tilted wavelet can catch light well above the calm reflection.
      // Reproject its reflected ray through the oblique mirror, preserving
      // the reflected tree silhouettes and the moon's actual visibility.
      vec3 ray=reflect(-V,N);
      vec4 clip=reflection*vec4(ray,0.);
      vec2 coord=.5+.5*clip.xy/max(.001,clip.w);
      vec2 room=min(coord,1.-coord);
      float fade=smoothstep(.006,.04,min(room.x,room.y))*smoothstep(.065,.22,ray.y);
      vec3 lifted=texture2D(mirrorMap,clamp(coord,.001,.999)).rgb;
      sky=mix(sky,lifted,.59*fade*bankFade*aurora);
    }
    // Suppress sky leakage across the shallow, obliquely clipped bank.
    float edgeShade=uSunFade*smoothstep(30.,42.,dist)*(1.-smoothstep(.1,1.8,d));
    sky=mix(sky,vec3(.014,.022,.016),edgeShade);
  }
  float light=horizon.b/.77;
  float lakeDay=(1.-rain)*smoothstep(.45,.85,uDaylight);
  vec3 body=mix(vec3(.003,.014,.017),vec3(.009,.026,.025),lakeDay)*light;
  body+=lakeDay*uClear*vec3(.008,-.001,-.010)*light;
  if(d<13.&&dist<34.){
    vec3 R=refract(-V,normalize(mix(vec3(0.,1.,0.),N,.55)),1./1.333);
    float waterDepth=.185*d,path=waterDepth/max(.36,-R.y);
    vec3 bedP=wp+R*path;
    vec2 q=bedP.xz+.085*slope;
    vec2 eddy=vec2(noiseAt(q*.37),noiseAt(q*.43+8.))-.5;
    q+=.32*eddy;
    vec2 rot=mat2(.8,.6,-.6,.8)*q;
    float sediment=noiseAt(rot*.126+eddy*.39);
    float shoal=smoothstep(.49,.76,sediment+.15*noiseAt(q*.51))*(1.-smoothstep(1.7,7.8,d));
    float lod=max(0.,log2(max(.0001,pixel)*590.));
    vec3 cobble=textureLod(uRiverbed,q*.58,lod).rgb;
    vec3 silt=textureLod(uRiverbed,rot*1.47+.36,max(2.,lod+1.4)).rgb;
    silt=mix(silt,min(silt,vec3(.082,.078,.064)),.82)*(.48+.39*sediment);
    vec3 bed=mix(silt,cobble,.08+.92*shoal)*(.78+.39*noiseAt(rot*.85));
    float sunVis=sunVisibility(bedP,vec3(0.,1.,0.));
    float bend=noiseAt(rot*2.4+.22*time)+noiseAt(q*4.6-.16*time);
    float caustic=.108*exp(-17.*abs(bend-1.))*smoothstep(.25,.8,sunVis);
    vec3 direct=(1.+caustic)*sunVis*uSunFade*lakeDay*vec3(.674,.693,.555);
    vec3 bedLight=bed*(vec3(.126,.151,.167)*light+direct);
    vec3 transmission=exp(-path*vec3(1.15,.66,.68));
    body+=transmission*(bedLight-body)*(1.-smoothstep(1.25,13.,d))*(1.-smoothstep(12.,34.,dist));
  }
  float openWater=smoothstep(8.,28.,dist);
  float reflectionWeight=.043+.14*smoothstep(3.,13.,d)+(.56-.25*uClear)*openWater;
  fr=mix(fr,max(fr,reflectionWeight),lakeDay);
  fr=mix(fr,max(fr,.18+.06*openWater),aurora);
  sky*=mix(vec3(1.),vec3(.57,.63,.73),lakeDay*(1.-openWater));
  float pier=(1.-smoothstep(1.,1.68,abs(p.x-2.)))*(1.-smoothstep(35.,36.,p.y));
  pier=max(pier,(1.-smoothstep(2.7,3.35,abs(p.x-2.)))*(1.-smoothstep(1.95,2.62,abs(p.y-37.))));
  vec3 col=mix(body*(1.-mix(.58,.18,uSunFade)*pier),sky*mix(.54,.94,smoothstep(5.,32.,dist)),fr);
  vec3 L=lantern-wp;
  vec3 H=normalize(normalize(L)+V);
  float glint=pow(max(0.,dot(N,H)),610.);
  col+=glow*vec3(1.,.48,.14)*glint*5.5/(1.+dot(L,L))*(1.-pier);
  float flash=max(0.,dot(N,normalize(sunDir+V)));
  col+=sunColor*uSunFade*(.32*pow(flash,96.)+3.7*pow(flash,760.))*(1.-pier)*sunVisibility(wp,N);
  col+=horizon*.095*smoothstep(.075,.16,length(slope))*fr;
  vec2 hull=p-vec2(-2.48,36.85);
  float station=-hull.y/3.46;
  float beam=.91*pow(max(0.,1.-station*station*(station>0.?1.:.69)),.78);
  float contact=(1.-smoothstep(-.15,.52,abs(hull.x)-beam))*(1.-smoothstep(.89,1.09,abs(station)));
  col*=1.-.39*contact;
  col*=.73+.27*smoothstep(0.,.23,pile);
  if(margin<.45){
    float lap=mix(.075,1.,max(rain,smoothstep(.42,.94,uWind.x)));
    float foam=noiseAt(p*5.2+vec2(time*.65,-time*.38));
    float lip=margin-.11-.063*sin(3.*uWind.y+p.x*2.+p.y)-.08*(foam-.5);
    col+=horizon*(pile<d?lap:1.)*(1.-smoothstep(.0,.45,margin))*(.012+.106*exp(-30.*abs(lip)))*foam*(1.-smoothstep(.06,.23,pixel));
  }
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

