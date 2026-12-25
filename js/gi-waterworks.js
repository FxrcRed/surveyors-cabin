import * as T from 'three';

const {smoothstep:s}=T.MathUtils;
const {sin,cos,exp,sqrt,PI}=Math;
const g=9.81;

// The cabin already has a sprite program for smoke and lamp halos.
// Analytical alpha maps share it. No extra image requests or shader variants.
function texture(width,height,paint){
  const rgba=new Uint8ClampedArray(width*height*4);
  let j=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [v,a]=paint((x+.5)/width*2-1,(y+.5)/height*2-1);
    rgba[j++]=rgba[j++]=rgba[j++]=255*v;
    rgba[j++]=255*a;
  }
  const map=new T.DataTexture(new Uint8Array(rgba.buffer),width,height);
  map.minFilter=T.LinearMipmapLinearFilter;
  map.magFilter=T.LinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}
function sprite(parent,map){
  const obj=new T.Sprite(new T.SpriteMaterial({map,transparent:true,depthWrite:false}));
  parent.add(obj);
  return obj;
}

// Blender's rebuilt kettle has a 15° plan angle. The open ring is 218 mm
// from the body axis, pitched 0.44 rad upward. The original CAD tip differs.
const mouthX=1.31-.218*cos(PI/12),mouthZ=-1.4+.218*sin(PI/12);
function plume(parent,map,x,y,z,spout=false){
  const group=new T.Group();
  group.position.set(x,y,z);
  parent.add(group);
  const wisps=Array.from({length:spout?11:8},()=>sprite(group,map));
  return (time,power,light,lidAngle)=>{
    group.visible=power>.004;
    if(!group.visible)return;
    const height=spout?.36:.29;
    const phase=time*(spout?.93:.81)+z*4+6;
    const edgeY=.873+.24*sin(lidAngle);
    for(let i=0;i<wisps.length;i++){
      const p=wisps[i],a=(phase+i/wisps.length)%1;
      const seed=i*8.42+x*15;
      const lift=a*height;
      const size=(spout?.024:.049)+a*(.13+.025*sin(seed));
      // A jet initially follows the spout. If the reservoir lid stands
      // in its path, buoyancy carries it up the near side of the plate.
      let dx=spout?-.096*(1-exp(-6*a)):0;
      let dz=-dx*.268;
      dx+=a*(.03*sin(3*time-8*a)+.024*cos(seed)+.028*a);
      dz+=a*(.024*cos(2.4*time-6*a)+.015*sin(seed));
      if(spout&&lidAngle>.1){
        const edgeX=1.088-(y+lift-.873)/Math.tan(lidAngle);
        const shield=1-s(y+lift,edgeY+size*.08,edgeY+.14);
        dx+=shield*Math.max(0,edgeX+.008+size*.18-x-dx);
      }
      p.position.set(dx,lift,dz);
      p.scale.set(size,size*(1.15+.28*sin(seed)),size);
      const m=p.material;
      m.color.setRGB(.22+.32*light,.18+.29*light,.14+.26*light);
      m.rotation=.5*sin(time*1.3+seed+3*a)+.24;
      m.opacity=power*.135*s(a,0,.17)*(1-s(a,.24,1))*(.82+.18*sin(7*time+seed));
    }
  };
}

// Static GLB geometry: the washstand's brass nozzle is below the rubber
// hose. The enamel floor is only 6 mm wider than the impact on its near
// side, so direct the spray inward towards the drain at z = 1.6124.
const wash={x:-.85,y:1.054,z:1.553,floor:.8649};
const faucet={x:.95,y:.581,z:-1.163,floor:.105};
const fall=sqrt(2*(faucet.y-faucet.floor)/g);
function runningWater(parent){
  const geo=new T.BufferGeometry(),rows=32,sides=14;
  // Basin film and accelerating circular jet share a program and draw call.
  const points=[-1,-1,-1, 1,-1,-1, -1,-1,1, 1,-1,1],indices=[0,2,1, 1,2,3];
  for(let j=0;j<=rows;j++)for(let i=0;i<sides;i++){
    const a=2*PI*i/sides;
    points.push(cos(a),j/rows,sin(a));
    if(j===rows)continue;
    const k=4+j*sides,l=k+i,r=k+(i+1)%sides;
    indices.push(l,r,l+sides,r,r+sides,l+sides);
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geo.setIndex(indices);
  geo.boundingSphere=new T.Sphere(new T.Vector3(0,-.095,.025),.14);
  const range={value:new T.Vector2()},time={value:0},flow={value:0},light={value:0};
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{range,time,flow,light},
    vertexShader:`
      uniform float time,flow;
      uniform vec2 range;
      varying vec3 P,axis;
      varying float age;
      void main(){
        vec3 p;
        axis=position;
        if(position.y<0.){
          p=vec3(position.x*.058,-.1886,.035+.040*position.z);
          age=0.;
        }else{
          // A*v is constant. Advect the same disturbances through each ring.
          float d=mix(range.x,range.y,position.y);
          float speed=sqrt(.81*.81+19.62*d);
          age=time-(speed-.81)/9.81;
          float r=.00375*sqrt(max(.1,flow)*.81/speed);
          float wave=sin(52.*age+sin(16.*age))+.46*sin(91.*age+axis.x);
          vec2 wobble=d*vec2(.0039*sin(35.*age),.0029*sin(29.*age+.7));
          vec2 center=wobble+position.xz*r*(1.+(.027+.2*d)*wave);
          p=vec3(center.x,-d,center.y);
        }
        P=(modelMatrix*vec4(p,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }`,
    fragmentShader:`
      uniform float time,flow,light;
      uniform vec2 range;
      varying vec3 P,axis;
      varying float age;
      void main(){
        if(axis.y<0.){
          if(range.y<.189)discard;
          vec2 q=vec2(axis.x*.058,.035+.040*axis.z);
          // Short capillary crests from the jet and the returning spray.
          // Break up the reflection where wave fronts cross in the bowl.
          vec2 drift=.0017*vec2(sin(17.*time+212.*q.y),sin(27.*time-143.*q.x));
          float r=length(q+drift);
          float wave=sin(438.*r-28.*time)+
            .76*sin(720.*length(q-vec2(.004,.009))-37.*time+sin(time*7.))+
            .54*sin(913.*length(q+vec2(.007,-.015))-45.*time);
          float edge=exp(-r*54.)*(1.-smoothstep(.76,1.,max(abs(axis.x),abs(axis.z))));
          float gleam=smoothstep(.36,2.14,wave);
          gl_FragColor=vec4(vec3(.065+.41*gleam)*light,flow*edge*(.19+.52*gleam));
          return;
        }
        vec3 V=normalize(cameraPosition-P);
        float n=sin(56.*age+axis.z)+.56*sin(147.*age+axis.x)+.21*sin(271.*age);
        float tilt=.027+n*(.042+axis.y*.086);
        vec3 N=normalize(vec3(axis.x,tilt,axis.z));
        vec2 side=vec2(V.z,-V.x)/max(.01,length(V.xz));
        float u=dot(N.xz,side)+tilt;
        float sparkle=.61+.39*sin(86.*age+2.*axis.z+n);
        float sheen=exp(-56.*(u+.64)*(u+.64))*sparkle+
          exp(-92.*(u-.77)*(u-.77))*(.79-.32*n);
        float rim=pow(1.-clamp(dot(N,V),0.,1.),2.);
        vec3 tint=mix(vec3(.074,.067,.055),vec3(.13,.16,.18),rim);
        gl_FragColor=vec4((tint+vec3(.35,.34,.31)*sheen)*light,.19+.39*sheen+.18*rim);
      }`
  });
  const mesh=new T.Mesh(geo,mat);
  mesh.position.set(wash.x,wash.y,wash.z);
  parent.add(mesh);
  return (t,tail,front,pressure,key)=>{
    time.value=t;
    range.value.set(tail,front);
    flow.value=pressure;
    light.value=key;
  };
}

function basin(parent,drop){
  const group=new T.Group();
  parent.add(group);
  const {x,y,z,floor}=wash;
  const jet=runningWater(group);
  const spray=Array.from({length:6},()=>sprite(group,drop));
  const distance=t=>.81*t+.5*g*t*t;
  return (t,start,stop,power,light)=>{
    const tail=distance(Math.max(0,t-stop));
    const front=Math.min(y-floor,distance(Math.max(0,t-start)));
    group.visible=front>tail&&light>.001;
    if(!group.visible)return;
    jet(t,tail,front,power,light);
    const flow=front>=y-floor;
    for(let i=0;i<spray.length;i++){
      const p=spray[i];
      p.visible=flow;
      if(!flow)continue;
      const a=(t*(4.8+.52*i)+i*.312)%1;
      const phi=1.34*sin(i*4.91+t*1.37);
      const flight=.11+.038*cos(i*5.735);
      p.position.set(x+.025*a*sin(phi),floor+.001+.5*g*flight*flight*a*(1-a),z+.033*a*cos(phi));
      p.scale.set(.0021,.0027,.0021);
      p.material.opacity=light*power*(1-a*.62);
    }
  };
}

export function waterworks(scene){
  const group=new T.Group();
  group.name='Kettle and washstand';
  scene.add(group);
  const vapor=texture(80,80,(x,y)=>{
    const u=x+.12*sin(7*y+2*x)+.04*cos(13*y-3*x);
    const v=y+.12*cos(5*x-3*y);
    const density=.69+.16*sin(9*v+5*u)+.11*cos(16*u-5*v)+.06*sin(23*x+14*y);
    return [1,density*exp(-2.8*(u*u+v*v))*(1-s(Math.max(Math.abs(x),Math.abs(y)),.65,1))];
  });
  const drop=texture(32,32,(x,y)=>{
    const r=Math.hypot(x,y);
    const shine=exp(-8*((x+.34)**2+(y-.42)**2));
    return [.16+.62*r*r+shine,(.58+.32*shine)*(1-s(r,.78,1))];
  });
  const spout=plume(group,vapor,mouthX,1.025,mouthZ,true);
  const kettle=plume(group,vapor,1.30,1.009,-1.4);
  const tank=plume(group,vapor,.947,.813,-1.42);
  const washstand=basin(group,drop);
  // There is stone below the hot tap, no vessel. Only the residual
  // droplets leave the spout when the valve is disturbed.
  const delays=[.08,.31,.71];
  // Even instant reopens need 80 ms before the next release. At most
  // four drops can share the 312 ms flight, independent of the valve.
  const drips=Array.from({length:Math.ceil(fall/delays[0])},()=>({p:sprite(group,drop),at:Infinity}));
  const audio={kettle:0,tank:0,wash:0,impacts:0};
  let prev,temperature,start=Infinity,stop=-Infinity;
  let opened=0,next=delays.length,slot=0;
  let wasOpen=false,wasHot=false;
  function landed(age){
    if(age<fall)return false;
    // Don't replay stale impacts on return from a frozen photo or tab.
    if(age<fall+.12)audio.impacts++;
    return true;
  }
  return {audio,update(t,toggles,camera,level){
    const k=name=>toggles.get(name).k;
    const dt=prev===undefined?0:Math.max(0,t-prev);
    prev=t;
    const fire=k('stove_fire');
    temperature=fire+((temperature??fire)-fire)*exp(-dt*(fire>.5?.69:1.8));
    const heat=s(temperature,.28,.94)*fire;
    // Wait for each hinge to swing past the vertical path of its plume.
    const openKettle=s(k('stove_kettle_lid'),.65,.89);
    const openTank=s(k('stove_reservoir_lid'),.63,.94);
    const pressure=s(k('entry_washstand_tap'),.09,.97);
    const on=pressure>.003,hotTap=k('stove_reservoir_tap')>.21;
    if(on&&!wasOpen){start=t;stop=Infinity}
    if(!on&&wasOpen)stop=t;
    wasOpen=on;
    if(hotTap&&!wasHot){opened=t;next=0}
    wasHot=hotTap;
    audio.kettle=heat*(1-.47*openKettle);
    audio.tank=heat*openTank;
    audio.wash=pressure*s(t-start,.06,.18);
    for(const d of drips)if(landed(t-d.at))d.at=Infinity;
    while(next<delays.length&&t>=opened+delays[next]){
      const at=opened+delays[next++];
      if(landed(t-at))continue;
      drips[slot].at=at;
      slot=(slot+1)%drips.length;
    }
    if(!hotTap)next=delays.length;
    const v=camera.position;
    const view=1-s(Math.max(Math.abs(v.x),Math.abs(v.z)),2.1,4.4);
    group.visible=view>0&&v.y<2.45;
    if(!group.visible)return;
    const sky=(1-k('door_wood'))*level;
    const light=Math.min(1,.42*sky+.28*k('ceiling_light_living')+.24*k('hall_pendant_north')+.15*k('wall_lamp')+.29*fire);
    const washLight=Math.min(1,.19*sky+.72*k('ceiling_light_toilet')+.38*k('ceiling_light_entry')+.045*fire);
    spout(t,view*heat*(1-.85*openKettle),light,PI*.49*s(k('stove_reservoir_lid'),0,1));
    kettle(t,view*heat*openKettle*.82,light);
    tank(t,view*heat*openTank*.57,light);
    washstand(t,start,stop,pressure,view*washLight);
    for(const {p,at} of drips){
      const age=t-at;
      p.visible=age>=0&&light>.001;
      if(!p.visible)continue;
      p.position.set(faucet.x,faucet.y-.5*g*age*age,faucet.z);
      p.scale.set(.006,.007+.013*age,.006);
      p.material.opacity=view*light;
    }
  }};
}
