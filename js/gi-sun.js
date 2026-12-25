import * as T from 'three';

// Each cache position is a window onto the same light-space texel grid.
// A 42.5 m window at 2560 retains the pier's original 34 m / 2048 pitch.
const width=42.5,travel=10;
// As the path reaches the shore its useful receivers span the entire
// 23–39 m pier. Ease the focus towards the middle of that span.
const pierMid=31,coastBias=.8;
// Keep the last PCF taps inside both the old and new windows when the
// cache moves. The mirror and the main view share the same ground anchor.
const coverageGLSL=`
vec3 canopyAnchor(vec3 eye){
  return vec3(eye.x,1.,mix(eye.z,${pierMid}.,${coastBias}*smoothstep(15.,24.,eye.z)));
}
float canopyWeight(vec2 delta){
  vec2 span=abs(delta)*${width};
  return 1.-smoothstep(8.75,${width/2-travel-.5},max(span.x,span.y));
}
`;

// Integrate light in the air between the eye and the first opaque surface.
// Reuse the active canopy shadow map, including its actual alpha-tested
// needles. Neither the sun nor the occluders need to be on screen.
export function sunAir(camera,hdr,u,pass){
  hdr.depthTexture=new T.DepthTexture(1,1,T.UnsignedIntType);
  const air=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  const inv=new T.Matrix4(),strength={value:0};
  const depthRange={value:new T.Vector2()};
  const uniforms={
    depthRange,
    eyePosition:{value:camera.position},invVP:{value:inv},depthMap:{value:hdr.depthTexture},
    uSunShadow:u.uSunShadow,uSunMatrix:u.uSunMatrix,sunDir:u.sunDir,sunColor:u.sunColor
  };
  const scatter=pass(hdr,`
    uniform sampler2D depthMap,uSunShadow;
    uniform vec2 depthRange;
    uniform vec3 eyePosition,sunDir,sunColor;
    uniform mat4 invVP,uSunMatrix;
    ${coverageGLSL}
    void main(){
      float depth=texture2D(depthMap,st).r;
      vec4 h=invVP*vec4(st*2.-1.,depth*2.-1.,1.);
      vec3 ray=h.xyz/h.w-eyePosition;
      float dist=length(ray);
      vec3 dir=ray/max(dist,.001);
      float span=min(18.,dist);
      vec3 start=(uSunMatrix*vec4(eyePosition,1.)).xyz;
      vec3 stepRay=mat3(uSunMatrix)*dir*(span/32.);
      vec2 origin=(mat3(uSunMatrix)*(eyePosition-canopyAnchor(eyePosition))).xy;
      float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      float sum=0.;
      for(int i=0;i<32;i++){
        float t=float(i)+jitter;
        vec3 p=start+t*stepRay;
        float lit=step(p.z,texture2D(uSunShadow,p.xy).r);
        vec3 world=eyePosition+t*(span/32.)*dir;
        float coverage=canopyWeight(origin+t*stepRay.xy);
        // Humid understory gives way to clearer air above the open water.
        float density=(1.-smoothstep(1.,11.,world.y))*(1.-.82*smoothstep(17.,29.,world.z));
        density*=1.-smoothstep(9.,18.,t*(span/32.));
        sum+=lit*coverage*density;
      }
      float forward=max(0.,dot(dir,sunDir));
      float phase=.095+2.55*pow(forward,6.);
      vec3 beam=sunColor*vec3(1.,.93,.81)*phase*(.0031/32.)*sum*span;
      // The full-resolution bilateral test works in view-space depth, not
      // distance along an oblique ray. Match it even at very wide FOVs.
      float z=depthRange.x/(1.+depth*depthRange.y);
      gl_FragColor=vec4(beam,z*span/max(dist,.001));
    }`,uniforms);
  return {
    uniforms:{airMap:{value:air.texture},depthMap:uniforms.depthMap,depthRange,airStrength:strength},
    resize(w,h){air.setSize(Math.ceil(w/3),Math.ceil(h/3))},
    draw(renderer,ortho){
      strength.value=u.uSunFade.value*u.uOutGrade.value;
      if(!strength.value)return;
      depthRange.value.set(camera.near,camera.near/camera.far-1);
      inv.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
      renderer.setRenderTarget(air);
      renderer.render(scatter,ortho);
    }
  };
}

export const sunShadowGLSL=`
uniform sampler2D uSunShadow;
#ifdef UNDERSTORY
uniform sampler2D canopyMask;
#endif
uniform mat4 uSunMatrix;
uniform float uSunEnabled,uSunGain,uSunFade;
${coverageGLSL}
float sunCoverage(vec3 p){
  if(uSunEnabled<.5)return 0.;
  return uSunFade*canopyWeight((mat3(uSunMatrix)*(p-canopyAnchor(cameraPosition))).xy);
}
float sunVisibility(vec3 p,vec3 geoN){
  float coverage=sunCoverage(p);
  if(coverage<=0.)return 1.;
  // The third row points away from the sun. Bias in metres, before projection.
  vec3 depthAxis=vec3(uSunMatrix[0].z,uSunMatrix[1].z,uSunMatrix[2].z);
  vec3 L=-normalize(depthAxis);
  float facing=dot(geoN,L);
  float slope=1.-min(1.,abs(facing));
  vec3 offset=geoN*sign(facing)*(.008+.010*slope)+L*.004;
  vec3 q=(uSunMatrix*vec4(p+offset,1.)).xyz;
  if(q.z<=0.||q.z>=1.)return 1.;
  // Project the local receiving plane to each tap to avoid acne at grazing angles.
  vec3 right=vec3(uSunMatrix[0].x,uSunMatrix[1].x,uSunMatrix[2].x);
  vec2 grad=(mat3(uSunMatrix)*geoN).xy*length(depthAxis)*sign(facing)/(max(.2,abs(facing))*dot(right,right));
  float size=float(textureSize(uSunShadow,0).x);
  #ifdef UNDERSTORY
  // Only receivers below the canopy get the broader footprint. Return to
  // point visibility early enough to leave room for the coarsest taps.
  vec2 delta=(mat3(uSunMatrix)*(p-canopyAnchor(cameraPosition))).xy;
  vec2 span=abs(delta)*${width};
  float blend=(1.-smoothstep(8.5,10.,max(span.x,span.y)))*(1.-smoothstep(3.8,5.8,p.y));
  #endif
  float v=0.,weight=0.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec2 texel=floor(q.xy*size)+vec2(i,j);
    vec2 uv=(texel+.5)/size;
    vec2 d=texel+.5-q.xy*size;
    vec2 w=max(vec2(0.),1.5-abs(d));
    weight+=w.x*w.y;
    float receiver=q.z+dot(grad,uv-q.xy);
    float visible=step(receiver,texelFetch(uSunShadow,ivec2(texel),0).r);
    #ifdef UNDERSTORY
    // Replace just the tall-tree contribution. RGB holds the nearest
    // solid blocker even if a distant crown also shadows the same texel.
    vec4 layer=texelFetch(canopyMask,ivec2(texel),0);
    float local=1.-dot(layer.rgb,vec3(255./256.,255./65536.,1./65536.));
    visible=mix(visible,step(receiver,local),layer.a*blend);
    #endif
    v+=w.x*w.y*visible;
  }
  #ifdef UNDERSTORY
  // Approximate a solar disc of radius 0.00465 rad at canopy height.
  // Four filtered samples integrate the projected area without rotating
  // a noisy kernel as the viewer turns. Close shadows keep the 3x3 PCF.
  float radius=.00465*max(1.,16.5-p.y)/max(.14,L.y)/${width};
  float lod=min(log2(.76*radius*size),5.);
  vec2 da=radius*vec2(.54,.21);
  vec2 db=vec2(-da.y,da.x);
  float upper=(textureLod(canopyMask,q.xy+da,lod).a+textureLod(canopyMask,q.xy-da,lod).a
             +textureLod(canopyMask,q.xy+db,lod).a+textureLod(canopyMask,q.xy-db,lod).a)*.25;
  return mix(1.,max(0.,v/weight-upper*blend),coverage);
  #else
  return mix(1.,v/weight,coverage);
  #endif
}
`;

// r169 evaluates point and directional lights in separate unrolled loops.
const directional='getDirectionalLightInfo( directionalLight, directLight );';
const begin=T.ShaderChunk.lights_fragment_begin;
export function receiveSun(shader,position,gate='true',soft=true){
  if(begin.split(directional).length!==2||!shader.fragmentShader.includes('#include <lights_fragment_begin>'))
    throw Error('Unexpected Three directional light chunk');
  const light=begin.replace(directional,directional+`
    if(${gate}) directLight.color*=uSunGain*sunVisibility(${position},inverseTransformDirection(normalize(vNormal),viewMatrix));
  `);
  shader.fragmentShader=(soft?'#define UNDERSTORY\n':'')+sunShadowGLSL+shader.fragmentShader.replace('#include <lights_fragment_begin>',light);
}

export function sunCache(nodes,outside,u){
  const resolution=2560;
  const depth=new T.DepthTexture(resolution,resolution,T.UnsignedIntType);
  depth.format=T.DepthFormat;
  depth.minFilter=depth.magFilter=T.NearestFilter;
  depth.compareFunction=null;
  depth.generateMipmaps=false;
  const target=new T.WebGLRenderTarget(resolution,resolution,{
    format:T.RGBAFormat,type:T.UnsignedByteType,depthBuffer:true,stencilBuffer:false,
    depthTexture:depth,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter
  });
  u.uSunShadow.value=depth;
  u.canopyMask.value=target.texture;
  const bg=new T.Color();
  const white=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
  white.needsUpdate=true;
  // Render solids first. Pack their inverted depth in RGB so a black
  // clear is the far plane. Needles still write depth but replace only
  // alpha. Keep trunks in the solid layer so a crown higher up the same
  // light ray cannot wash out a nearby trunk's contact shadow.
  const solid=new T.ShaderMaterial({
    // Explicit replacement also keeps the same shader defines as the
    // alpha-only draw. Three would compile an unused OPAQUE variant.
    side:T.DoubleSide,toneMapped:false,blending:T.NoBlending,
    uniforms:{uAlphaMap:{value:white},uAlphaCut:{value:0},uCrown:{value:0}},
    vertexShader:`varying vec2 st;varying float high;
      void main(){
        st=uv;
        high=(modelMatrix*instanceMatrix*vec4(position,1.)).y;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`#include <packing>
      varying vec2 st;varying float high;
      uniform sampler2D uAlphaMap;uniform float uAlphaCut,uCrown;
      void main(){
        if(uAlphaCut>0.&&texture2D(uAlphaMap,st).a<uAlphaCut)discard;
        gl_FragColor=vec4(packDepthToRGB(1.-gl_FragCoord.z),uCrown*smoothstep(6.,12.,high));
      }`
  });
  const foliage=solid.clone();
  foliage.uniforms.uCrown.value=1;
  foliage.blending=T.CustomBlending;
  foliage.blendSrc=T.ZeroFactor;
  foliage.blendDst=T.OneFactor;
  foliage.blendSrcAlpha=T.OneFactor;
  foliage.blendDstAlpha=T.ZeroFactor;
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-width/2,width/2,width/2,-width/2,1,165);
  const door=nodes.get('door_wood'),hinged=[],forest=[];
  function proxy(geometry,count,atlas,mat=solid){
    const m=new T.InstancedMesh(geometry,mat,count);
    if(mat===foliage)m.renderOrder=1;
    m.onBeforeRender=()=>{
      mat.uniforms.uAlphaMap.value=atlas||white;
      mat.uniforms.uAlphaCut.value=atlas ? .345 : 0;
      mat.uniformsNeedUpdate=true;
    };
    scene.add(m);
    return m;
  }
  function add(src,count=src.isInstancedMesh?src.count:1,moving=false,canopy=false){
    src.updateWorldMatrix(true,false);
    const m=proxy(src.geometry,count,src.material.alphaTest?src.material.map:null,canopy?foliage:solid);
    m.matrixAutoUpdate=false;
    m.matrix.copy(src.matrixWorld);
    m.matrixWorldNeedsUpdate=true;
    if(src.isInstancedMesh)m.instanceMatrix.array.set(src.instanceMatrix.array.subarray(0,count*16));
    if(moving)hinged.push([src,m]);
  }
  for(const group of [nodes.get('shell'),door])group.traverse(src=>{
    if(src.isMesh&&!src.material.transparent)add(src,1,group===door);
  });
  for(const {src,count,canopy} of outside.casters)add(src,count,false,canopy);
  for(const {trunks,crowns,list} of outside.forest){
    const a=proxy(trunks.geometry,list.length);
    const b=proxy(crowns.geometry,list.length,crowns.material.map,foliage);
    a.frustumCulled=b.frustumCulled=false;
    forest.push({a,b,list});
  }
  const center=new T.Vector3(),axis=new T.Vector3(),frustum=new T.Frustum();
  const vp=new T.Matrix4(),bias=new T.Matrix4().makeScale(.5,.5,.5).setPosition(.5,.5,.5);
  const direction=new T.Vector3(),focus=new T.Vector3();
  let zone='yard',valid=false,angle,renders=0;
  function fit(){
    // Align all levels used by the penumbra filter (up to mip 5).
    // The 0.5 m margin above covers half a block at 2048 plus PCF.
    const texel=32*width/target.width;
    // Retain one fill per zone on the main route. Away from the path
    // centre the same window on the walker, with 10 m of travel in reserve.
    if(zone==='lake')center.set(2,1,pierMid);
    else if(zone==='trail')center.set(1,1,18.5);
    else center.set(0,1,3);
    if(center.distanceToSquared(focus)>travel*travel)center.copy(focus);
    // Keep light-space depth independent of the cache position as well.
    // The 82 m upstream reach includes off-camera trees beyond the pier.
    eye.position.copy(direction).multiplyScalar(83);
    eye.lookAt(0,0,0);
    eye.updateMatrixWorld();
    for(const k of [0,1]){
      axis.setFromMatrixColumn(eye.matrixWorld,k);
      const x=axis.dot(center);
      eye.position.addScaledVector(axis,Math.round(x/texel)*texel);
    }
    eye.updateMatrixWorld();
    vp.multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse);
    frustum.setFromProjectionMatrix(vp);
    u.uSunMatrix.value.multiplyMatrices(bias,vp);
    for(const {a,b,list} of forest){
      let n=0;
      for(const tree of list)if(frustum.intersectsBox(tree.bounds)){
        a.setMatrixAt(n,tree.matrix);
        b.setMatrixAt(n++,tree.matrix);
      }
      a.count=b.count=n;
      a.instanceMatrix.needsUpdate=b.instanceMatrix.needsUpdate=true;
    }
  }
  function pickZone(z){
    if(zone==='yard')return z>22?'lake':z>9.8?'trail':'yard';
    if(zone==='lake')return z<8.8?'yard':z<20?'trail':'lake';
    return z>22?'lake':z<8.8?'yard':'trail';
  }
  return {get renders(){return renders},get zone(){return zone},draw(renderer,camera){
    const next=pickZone(camera.position.z);
    const enabled=u.uClear.value>0&&u.uDaylight.value>.45;
    u.uSunEnabled.value=+enabled;
    u.uSunFade.value=enabled?T.MathUtils.smoothstep(u.uDaylight.value,.45,.85):0;
    if(!enabled){valid=false;zone=next;return}
    const sun=u.sunDir.value;
    const {x,z}=camera.position;
    focus.set(x,1,T.MathUtils.lerp(z,pierMid,coastBias*T.MathUtils.smoothstep(z,15,24)));
    const changed=!valid||next!==zone||direction.distanceToSquared(sun)>1e-10||
      center.distanceToSquared(focus)>travel*travel;
    if(!changed&&(zone==='lake'||angle===door.rotation.y))return;
    zone=next;
    if(!renders){
      const gl=renderer.getContext();
      const limit=Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
      if(limit<resolution)target.setSize(2048,2048);
    }
    if(changed){direction.copy(sun);fit()}
    for(const [src,m] of hinged){
      src.updateWorldMatrix(true,false);
      m.matrix.copy(src.matrixWorld);
      m.matrixWorldNeedsUpdate=true;
    }
    const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    const auto=renderer.autoClear,alpha=renderer.getClearAlpha();
    renderer.getClearColor(bg);
    try{
      // setRenderTarget switches viewport, scissor and scissorTest together in r169.
      renderer.setRenderTarget(target);
      renderer.autoClear=false;
      renderer.setClearColor(0,0);
      renderer.clear(true,true,false);
      renderer.render(scene,eye);
      angle=door.rotation.y;
      valid=true;
      renders++;
    }finally{
      renderer.setRenderTarget(prev,face,level);
      renderer.setClearColor(bg,alpha);
      renderer.autoClear=auto;
    }
  }};
}
