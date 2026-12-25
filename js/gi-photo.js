import * as T from 'three';

const $=id=>document.getElementById(id);
const zh=()=>document.documentElement.lang==='zh-CN';
const golden=Math.PI*(3-Math.sqrt(5));
const focusUV=new T.Vector2();
const rad=T.MathUtils.degToRad;
const degrees=T.MathUtils.radToDeg;

// Build only while using the viewfinder. Samples add into a linear half-float
// negative before ACES and the sRGB transfer, just like a single exposure.
function negative(renderer,{final,ortho,depth}){
  const sum=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
  const weight={value:1},gain={value:1};
  function quad(fragmentShader,uniforms,opts={}){
    const m=new T.Mesh(final.geometry,new T.ShaderMaterial({
      vertexShader:final.material.vertexShader,fragmentShader,uniforms,
      depthWrite:false,depthTest:false,...opts
    }));
    m.frustumCulled=false;
    return m;
  }
  const add=quad('uniform float sampleWeight;\n'+final.material.fragmentShader,
    {...final.material.uniforms,sampleWeight:weight},
    {defines:{LENS_SAMPLE:1},transparent:true,blending:T.AdditiveBlending});
  const metering={value:false};
  const display=quad(`
    varying vec2 st;
    uniform sampler2D source,depthMap;
    uniform float gain;
    uniform bool metering;
    uniform vec2 focusUV;
    void main(){
      // Meter through the same display program. Read just one pixel of
      // resolved depth and bypass both display transforms for this reading.
      if(metering){
        float q=min(floor(texture2D(depthMap,focusUV).r*16777215.+.5),16777215.);
        gl_FragColor=vec4(floor(q/65536.),mod(floor(q/256.),256.),mod(q,256.),255.)/255.;
        return;
      }
      gl_FragColor=vec4(texture2D(source,st).rgb*gain,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,{source:{value:sum.texture},gain,depthMap:{value:depth},focusUV:{value:focusUV},metering});
  const rgb=new Uint8Array(4);
  let count=0;
  return {
    read(camera){
      // A switch to a linear offscreen target would force Three to link
      // a third display program. Reserve a single physical pixel of the
      // back buffer just before replacing it with the finished preview.
      const scissor=renderer.getScissor(new T.Vector4()),test=renderer.getScissorTest();
      const gl=renderer.getContext(),px=1/renderer.getPixelRatio();
      metering.value=true;
      try{
        renderer.setRenderTarget(null);
        renderer.setScissor(0,0,px,px);
        renderer.setScissorTest(true);
        renderer.render(display,ortho);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
      }finally{
        renderer.setScissor(scissor);
        renderer.setScissorTest(test);
        metering.value=false;
      }
      const z=(rgb[0]*65536+rgb[1]*256+rgb[2])/16777215;
      return Math.max(.08,camera.near/(1+z*(camera.near/camera.far-1)));
    },
    reset(width,height,samples){
      sum.setSize(width,height);
      count=0;
      weight.value=1/samples;
    },
    add(){
      const auto=renderer.autoClear;
      try{
        renderer.setRenderTarget(sum);
        renderer.autoClear=count===0;
        renderer.render(add,ortho);
        ++count;
      }finally{
        renderer.autoClear=auto;
        renderer.setRenderTarget(null);
      }
    },
    develop(){
      gain.value=1/(weight.value*count);
      renderer.setRenderTarget(null);
      renderer.render(display,ortho);
    },
    dispose(){
      for(const plane of [add,display])plane.material.dispose();
      sum.dispose();
    }
  };
}

// Off-axis projection: every ray through the aperture shares a point on the
// selected focal plane. Move the real eye too, so reflections and occlusion
// follow the lens. Pairs are mirrored around the pinhole to avoid drift.
function expose(camera,pipeline,film,focus,radius,i,n,w,h){
  const origin=camera.position.clone(),m=camera.projectionMatrix.elements;
  const j=Math.floor(i/2),a=golden*j;
  const r=radius*Math.sqrt((j+.5)*2/n)*(i%2?-1:1);
  const dx=r*Math.cos(a),dy=r*Math.sin(a);
  const sx=(.5-(j*.754877666+.25)%1)*(i%2?-1:1);
  const sy=(.5-(j*.569840291+.75)%1)*(i%2?-1:1);
  camera.translateX(dx);camera.translateY(dy);
  m[8]+=sx*2/w-dx*m[0]/focus;
  m[9]+=sy*2/h-dy*m[5]/focus;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  try{pipeline.draw(film)}
  finally{
    camera.position.copy(origin);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}

export function createPhoto({world,renderer,leave}){
  const {pipeline,camera}=world;
  const panel=$('photo'),lens=$('lens'),ev=$('ev'),aperture=$('aperture');
  const marker=$('focusPoint'),shutter=$('shutter'),status=$('photoStatus');
  const canvas=renderer.domElement,format=$('format'),gate=$('viewfinder');
  let film,exposure,frameTime,windPhase,drag,focus=3,focusPending=true,sample=0,samples=0;
  let dirty=true,wide=true,job=null,savePending=false,notice;
  function message(text){
    clearTimeout(notice);
    status.textContent=text;
    if(text&&!job)notice=setTimeout(()=>status.textContent='',3200);
  }
  // An explicit film gate changes the camera projection. The viewfinder,
  // depth meter and negative all see the same rays, even on a tall phone.
  let box;
  function fit(){
    const [w,h]=format.value.split(':').map(Number);
    const ratio=w&&h?w/h:0;
    const top=ratio?$('photoTop').getBoundingClientRect().bottom+12:0;
    const bottom=ratio?$('photoBar').getBoundingClientRect().top-12:innerHeight;
    const room=Math.max(1,bottom-top);
    const width=ratio?Math.min(innerWidth,room*ratio):innerWidth;
    const height=ratio?width/ratio:innerHeight;
    box={width,height,x:(innerWidth-width)/2,y:top+(room-height)/2};
    panel.classList.toggle('framed',!!ratio);
    for(const node of [canvas,gate]){
      node.style.width=ratio?width+'px':'';
      node.style.height=ratio?height+'px':'';
      node.style.left=ratio?box.x+'px':'';
      node.style.top=ratio?box.y+'px':'';
    }
    const size=renderer.getSize(new T.Vector2());
    const sx=Math.max(1,Math.round(width)),sy=Math.max(1,Math.round(height));
    if(size.x!==sx||size.y!==sy){
      renderer.setSize(sx,sy,false);
      pipeline.resize();
    }
    camera.aspect=ratio||innerWidth/innerHeight;
    camera.updateProjectionMatrix();
  }
  function resolution(){
    const mobile=matchMedia('(pointer:coarse)').matches;
    const {width:w,height:h}=box;
    const scale=Math.min((mobile?2160:3840)/Math.max(w,h),Math.sqrt((mobile?2592000:8294400)/(w*h)));
    return [Math.round(w*scale),Math.round(h*scale)];
  }
  // Film presets may be between slider stops. Keep their physical values
  // for preview and export until that particular control is moved.
  let filmRadius,filmEV,filmFocus;
  function stopRadius(){return wide?(filmRadius||lens.valueAsNumber/3600):0}
  function light(){return filmEV??ev.valueAsNumber}
  function updateUI(){
    $('lensValue').textContent=lens.value+' mm';
    $('evValue').textContent=(light()>0?'+':'')+light().toFixed(filmEV?2:1)+' EV';
    aperture.setAttribute('aria-pressed',String(wide));
    const stop=filmRadius?12/Math.tan(rad(camera.fov/2))/(2000*filmRadius):1.8;
    aperture.textContent=wide?'ƒ/'+stop.toFixed(1):zh()?'全清晰':'Deep';
    marker.style.left=focusUV.x*100+'%';
    marker.style.top=(1-focusUV.y)*100+'%';
    marker.hidden=!wide;
    $('spec').textContent=(wide?(focus>=80?'∞':focus.toFixed(2)+' m')+'  ·  ':'')+resolution().join(' × ');
  }
  function target(x=.5,y=.5){
    filmFocus=false;
    focusUV.set(x,y);
    focusPending=dirty=true;
    updateUI();
  }
  function open(t,still){
    film=negative(renderer,pipeline.lens);
    frameTime=still?.time??t;
    windPhase=still?.phase;
    exposure=renderer.toneMappingExposure;
    lens.value=Math.round(12/Math.tan(rad(camera.fov/2)));
    ev.value=still?.ev??0;
    format.value=still?.format??'';
    filmRadius=still?.radius;
    filmEV=still?.time===undefined?undefined:still.ev;
    wide=filmRadius!==0;
    panel.hidden=false;
    message('');
    fit();
    target(...(still?.focus??[]));
    // A film lens can pull focus to a plane with no geometry at the reticle.
    if(still?.distance>0){
      focus=still.distance;
      filmFocus=true;
      focusPending=false;
      updateUI();
    }
    shutter.focus({preventScroll:true});
  }
  function close(){
    if(!film)return;
    if(job)finish();
    savePending=false;
    drag=null;
    if(format.value){
      format.value='';
      fit();
    }
    film.dispose();
    film=null;
    panel.hidden=true;
    renderer.toneMappingExposure=exposure;
    leave();
  }
  function finish(resized=false){
    const {size,dpr,title}=job;
    job=null;
    dirty=true;
    lens.disabled=ev.disabled=aperture.disabled=format.disabled=false;
    shutter.classList.remove('busy');
    shutter.style.removeProperty('--developed');
    shutter.setAttribute('aria-label',shutter.title=title);
    if(!resized){
      renderer.setDrawingBufferSize(size.x,size.y,dpr);
      pipeline.resize();
    }
  }
  function cancel(resized=false){
    finish(resized);
    message(zh()?'已取消':'Cancelled');
  }
  function download(ticket,blob){
    if(job!==ticket)return; // Cancelled while the PNG encoder was running.
    finish();
    if(!blob){message(zh()?'无法保存照片':'Could not save photo');return}
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;
    link.download='Cabin-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    message((zh()?'已生成照片  ':'Photo ready  ')+ticket.w+' × '+ticket.h);
  }
  // Submit one symmetric pair per frame. A long exposure can be cancelled
  // at the shutter without blocking the UI or leaving a half-sized viewport.
  function develop(){
    if(job?.encoding)return;
    try{
      if(!job){
        savePending=false;
        const [w,h]=resolution();
        job={w,h,n:wide?32:8,i:0,radius:stopRadius(),
          size:renderer.getSize(new T.Vector2()),dpr:renderer.getPixelRatio(),title:shutter.title};
        lens.disabled=ev.disabled=aperture.disabled=format.disabled=true;
        shutter.classList.add('busy');
        shutter.setAttribute('aria-label',shutter.title=zh()?'取消冲印':'Cancel photo');
        message(zh()?'正在冲印…':'Developing…');
        renderer.setDrawingBufferSize(w,h,1);
        pipeline.resize();
        film.reset(w,h,job.n);
      }
      const ticket=job,{w,h,n,radius}=ticket;
      for(let i=0;i<2;i++)expose(camera,pipeline,film,focus,radius,ticket.i++,n,w,h);
      film.develop();
      shutter.style.setProperty('--developed',100*ticket.i/n+'%');
      if(ticket.i===n){
        ticket.encoding=true;
        canvas.toBlob(blob=>download(ticket,blob),'image/png');
      }
    }catch(e){
      console.error(e);
      if(job)download(job,null);
    }
  }
  function draw(toggles){
    if(job){develop();return}
    if(dirty){
      renderer.toneMappingExposure=exposure*2**light();
      world.update(frameTime,toggles,windPhase);
      pipeline.draw();
      if(focusPending&&!drag){focus=film.read(camera);focusPending=false}
      updateUI();
      sample=0;
      samples=wide?16:4;
      film.reset(canvas.width,canvas.height,samples);
      dirty=false;
    }
    if(savePending&&!drag){develop();return}
    if(sample<samples&&!drag){
      const radius=stopRadius();
      expose(camera,pipeline,film,focus,radius,sample++,samples,canvas.width,canvas.height);
      film.develop();
    }
  }
  // A tap selects a ray in the scene. Retain it through zoom and changes
  // to the film gate, unless the selected detail leaves the frame.
  function reframe(scale=1,prev=box){
    if(filmFocus){dirty=true;updateUI();return}
    const x=.5+(focusUV.x-.5)*scale*(prev.width/prev.height)/camera.aspect;
    const y=.5+(focusUV.y-.5)*scale;
    if(x>=0&&x<=1&&y>=0&&y<=1)target(x,y);
    else target();
  }
  lens.oninput=()=>{
    filmRadius=undefined;
    const old=Math.tan(rad(camera.fov/2));
    camera.fov=degrees(2*Math.atan(12/lens.valueAsNumber));
    camera.updateProjectionMatrix();
    reframe(old*lens.valueAsNumber/12);
  };
  ev.oninput=()=>{filmEV=undefined;dirty=true;updateUI()};
  function refit(){
    const prev=box;
    fit();
    reframe(1,prev);
  }
  format.onchange=()=>{
    refit();
    format.blur();
  };
  aperture.onclick=()=>{wide=!wide;dirty=true;updateUI()};
  shutter.onclick=()=>{if(job)cancel();else savePending=!savePending};
  $('photoClose').onclick=close;
  panel.onpointerdown=e=>{
    if(e.target!==panel||job||drag||e.button!==0)return;
    if(e.clientX<box.x||e.clientX>box.x+box.width||e.clientY<box.y||e.clientY>box.y+box.height)return;
    panel.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw:camera.rotation.y,pitch:camera.rotation.x,moved:false};
  };
  panel.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    const dx=drag.x-e.clientX,dy=drag.y-e.clientY;
    if(!drag.moved&&Math.hypot(dx,dy)<4)return;
    drag.moved=true;
    const k=rad(camera.fov)/box.height;
    camera.rotation.y=drag.yaw+k*dx;
    camera.rotation.x=T.MathUtils.clamp(drag.pitch+k*dy,-1.54,1.54);
    target();
  };
  panel.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    if(!drag.moved){
      wide=true;
      target(T.MathUtils.clamp((e.clientX-box.x)/box.width,0,1),T.MathUtils.clamp(1-(e.clientY-box.y)/box.height,0,1));
    }
    drag=null;
    dirty=true;
  };
  panel.onlostpointercapture=panel.onpointercancel=e=>{if(e.pointerId===drag?.id){drag=null;dirty=true}};
  // The scene's earlier resize handler has already fitted the new viewport.
  addEventListener('resize',()=>{
    if(job)cancel(true);
    if(film){drag=null;refit()}
  });
  return {open,close,draw,get active(){return !!film}};
}
