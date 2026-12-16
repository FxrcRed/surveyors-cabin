import * as T from 'three';

const resolution=2048;

export const sunShadowGLSL=`
uniform sampler2D uSunShadow;
uniform mat4 uSunMatrix;
uniform float uSunEnabled,uSunGain,uSunFade;
float sunVisibility(vec3 p,vec3 geoN){
  if(uSunEnabled<.5)return 1.;
  // The third row points away from the sun. Bias in metres, before projection.
  vec3 depthAxis=vec3(uSunMatrix[0].z,uSunMatrix[1].z,uSunMatrix[2].z);
  vec3 L=-normalize(depthAxis);
  float facing=dot(geoN,L);
  float slope=1.-min(1.,abs(facing));
  vec3 offset=geoN*sign(facing)*(.008+.010*slope)+L*.004;
  vec3 q=(uSunMatrix*vec4(p+offset,1.)).xyz;
  vec2 edge=min(q.xy,1.-q.xy);
  float margin=min(edge.x,edge.y);
  if(margin<=0.||q.z<=0.||q.z>=1.)return 1.;
  // Project the local receiving plane to each tap to avoid acne at grazing angles.
  vec3 right=vec3(uSunMatrix[0].x,uSunMatrix[1].x,uSunMatrix[2].x);
  vec2 grad=(mat3(uSunMatrix)*geoN).xy*length(depthAxis)*sign(facing)/(max(.2,abs(facing))*dot(right,right));
  float v=0.,weight=0.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec2 uv=(floor(q.xy*${resolution}. +vec2(i,j))+.5)/${resolution}.;
    vec2 d=(uv-q.xy)*${resolution}.;
    vec2 w=max(vec2(0.),1.5-abs(d));
    weight+=w.x*w.y;
    v+=w.x*w.y*step(q.z+dot(grad,uv-q.xy),texelFetch(uSunShadow,ivec2(uv*${resolution}.),0).r);
  }
  return mix(1.,v/weight,uSunFade*smoothstep(.002,.075,margin));
}
float sunCoverage(vec3 p){
  if(uSunEnabled<.5)return 0.;
  vec3 q=(uSunMatrix*vec4(p,1.)).xyz;
  float m=min(min(q.x,1.-q.x),min(q.y,1.-q.y));
  return uSunFade*smoothstep(.002,.075,m)*step(0.,q.z)*step(q.z,1.);
}
`;

// r169 evaluates point and directional lights in separate unrolled loops.
const directional='getDirectionalLightInfo( directionalLight, directLight );';
const begin=T.ShaderChunk.lights_fragment_begin;
export function receiveSun(shader,position,gate='true'){
  if(begin.split(directional).length!==2||!shader.fragmentShader.includes('#include <lights_fragment_begin>'))
    throw Error('Unexpected Three directional light chunk');
  const light=begin.replace(directional,directional+`
    if(${gate}) directLight.color*=uSunGain*sunVisibility(${position},inverseTransformDirection(normalize(vNormal),viewMatrix));
  `);
  shader.fragmentShader=sunShadowGLSL+shader.fragmentShader.replace('#include <lights_fragment_begin>',light);
}

export function sunCache(nodes,outside,u){
  const depth=new T.DepthTexture(resolution,resolution,T.UnsignedIntType);
  depth.format=T.DepthFormat;
  depth.minFilter=depth.magFilter=T.NearestFilter;
  depth.compareFunction=null;
  depth.generateMipmaps=false;
  const target=new T.WebGLRenderTarget(resolution,resolution,{
    format:T.RedFormat,type:T.UnsignedByteType,depthBuffer:true,stencilBuffer:false,
    depthTexture:depth,generateMipmaps:false
  });
  u.uSunShadow.value=depth;
  const white=new T.DataTexture(new Uint8Array([255,255,255,255]),1,1);
  white.needsUpdate=true;
  const mat=new T.ShaderMaterial({
    side:T.DoubleSide,toneMapped:false,colorWrite:false,
    uniforms:{uAlphaMap:{value:white},uAlphaCut:{value:0}},
    vertexShader:`varying vec2 st;
      void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 st;uniform sampler2D uAlphaMap;uniform float uAlphaCut;
      void main(){
        if(uAlphaCut>0.&&texture2D(uAlphaMap,st).a<uAlphaCut)discard;
        gl_FragColor=vec4(1.);
      }`
  });
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-15,15,15,-15,1,115);
  const door=nodes.get('door_wood'),hinged=[],forest=[];
  function proxy(geometry,count,atlas){
    const m=new T.InstancedMesh(geometry,mat,count);
    m.onBeforeRender=()=>{
      mat.uniforms.uAlphaMap.value=atlas||white;
      mat.uniforms.uAlphaCut.value=atlas ? .345 : 0;
      mat.uniformsNeedUpdate=true;
    };
    scene.add(m);
    return m;
  }
  function add(src,count=src.isInstancedMesh?src.count:1,moving=false){
    src.updateWorldMatrix(true,false);
    const m=proxy(src.geometry,count,src.material.alphaTest?src.material.map:null);
    m.matrixAutoUpdate=false;
    m.matrix.copy(src.matrixWorld);
    m.matrixWorldNeedsUpdate=true;
    if(src.isInstancedMesh)m.instanceMatrix.array.set(src.instanceMatrix.array.subarray(0,count*16));
    if(moving)hinged.push([src,m]);
  }
  for(const group of [nodes.get('shell'),door])group.traverse(src=>{
    if(src.isMesh&&!src.material.transparent)add(src,1,group===door);
  });
  for(const {src,count} of outside.casters)add(src,count);
  for(const {trunks,crowns,list} of outside.forest){
    const a=proxy(trunks.geometry,list.length),b=proxy(crowns.geometry,list.length,crowns.material.map);
    a.frustumCulled=b.frustumCulled=false;
    forest.push({a,b,list});
  }
  const center=new T.Vector3(),axis=new T.Vector3(),frustum=new T.Frustum();
  const vp=new T.Matrix4(),bias=new T.Matrix4().makeScale(.5,.5,.5).setPosition(.5,.5,.5);
  const direction=new T.Vector3();
  let zone='yard',valid=false,angle,renders=0;
  function fit(){
    const width=zone==='lake'?34:zone==='trail'?50:30,texel=width/resolution;
    if(zone==='lake')center.set(2,0,31);
    else if(zone==='trail')center.set(1,1,19);
    else center.set(0,2,3);
    eye.left=eye.bottom=-width/2;
    eye.top=eye.right=width/2;
    eye.updateProjectionMatrix();
    // Extend 64 m upstream of the receiver centre, including off-camera crowns.
    eye.position.copy(center).addScaledVector(direction,65);
    eye.lookAt(center);
    eye.updateMatrixWorld();
    for(const k of [0,1]){
      axis.setFromMatrixColumn(eye.matrixWorld,k);
      const x=axis.dot(center);
      eye.position.addScaledVector(axis,Math.round(x/texel)*texel-x);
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
    const changed=!valid||next!==zone||direction.distanceToSquared(sun)>1e-10;
    if(!changed&&(zone==='lake'||angle===door.rotation.y))return;
    zone=next;
    if(changed){direction.copy(sun);fit()}
    for(const [src,m] of hinged){
      src.updateWorldMatrix(true,false);
      m.matrix.copy(src.matrixWorld);
      m.matrixWorldNeedsUpdate=true;
    }
    const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    const auto=renderer.autoClear;
    try{
      // setRenderTarget switches viewport, scissor and scissorTest together in r169.
      renderer.setRenderTarget(target);
      renderer.autoClear=false;
      renderer.clear(false,true,false);
      renderer.render(scene,eye);
      angle=door.rotation.y;
      valid=true;
      renders++;
    }finally{
      renderer.setRenderTarget(prev,face,level);
      renderer.autoClear=auto;
    }
  }};
}
