import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// A suspended brass working light. Millimetres in the profiles, metres in
// the scene. The centre is also used by the shelter shadows and lake.
export function stormLamp(center,u){
  const parts=[];
  const iron=0,brass=1,wire=2,bulb=3,glass=4;
  function piece(g,finish){
    g.deleteAttribute('uv');
    const a=new Float32Array(g.attributes.position.count).fill(finish);
    g.setAttribute('finish',new T.BufferAttribute(a,1));
    parts.push(g);
  }
  function lathe(points,finish){
    const profile=points.map(([r,h])=>new T.Vector2(r/1000,h/1000));
    piece(new T.LatheGeometry(profile,48),finish);
  }
  function hoop(y,r,w,finish){
    piece(new T.TorusGeometry(r,w,6,48).rotateX(Math.PI/2).translate(0,y,0),finish);
  }
  // Rolled lip, drip groove, spun shoulder and neck of the cap.
  lathe([[0,-153],[53,-153],[69,-151],[81,-145],[87,-136],[87,-128],[97,-125],
    [98,-121],[90,-118],[78,-111],[76,-103],[0,-103]],iron);
  lathe([[0,102],[65,102],[81,106],[101,102],[106,102],[107,105],[104,109],
    [87,113],[69,121],[52,134],[49,144],[46,146],[33,146],[31,150],[30,161],[0,161]],iron);
  hoop(-.122,.096,.003,brass);
  hoop(-.148,.073,.002,brass);
  hoop(.106,.105,.002,brass);
  hoop(.143,.048,.003,brass);
  lathe([[0,-110],[36,-110],[35,-92],[26,-82],[24,-65],[0,-65]],brass);
  for(let i=0;i<4;i++)hoop(-.084+i*.005,.025,.0018,iron);
  for(let i=0;i<4;i++){
    const a=i*Math.PI/2+.29;
    const point=(r,y)=>new T.Vector3(r*Math.cos(a),y,r*Math.sin(a));
    const curve=new T.CatmullRomCurve3([point(.079,-.13),point(.089,-.094),point(.09,.075),point(.087,.109)]);
    piece(new T.TubeGeometry(curve,9,.004,7),iron);
    for(const y of [-.129,.107])piece(new T.SphereGeometry(.006,10,6).translate(...point(.088,y).toArray()),brass);
  }
  hoop(-.067,.089,.002,iron);
  hoop(.064,.09,.002,iron);
  // Incandescent wire between two terminals. The cage is visible through
  // the milk glass up close and integrates to one source from the trail.
  const zigzag=[];
  for(let i=0;i<=10;i++){
    const a=i*Math.PI*.182;
    zigzag.push(new T.Vector3(.013*Math.cos(a),i%2?.042:-.048,.013*Math.sin(a)));
  }
  for(let i=0;i<10;i++)piece(new T.TubeGeometry(new T.LineCurve3(zigzag[i],zigzag[i+1]),1,.00165,5),wire);
  for(const point of [zigzag[0],zigzag[10]]){
    const end=new T.Vector3(0,-.063,0);
    piece(new T.TubeGeometry(new T.LineCurve3(end,point),1,.0009,5),brass);
  }
  piece(new T.CylinderGeometry(.003,.006,.034,12).translate(0,-.05,0),brass);
  // Draw the glass last, in front of the opaque insert. Its front faces
  // composite into the HDR target with the same depth test as the guard.
  lathe([[24,-69],[25,-54],[32,-38],[39,-5],[40,19],[37,35],[29,47],[20,53],[0,56]],bulb);
  const globe=[[68,-108],[69,-97],[75,-78],[79,-45],[80,20],[78,61],[73,84],[67,94],[67,107]];
  lathe(globe,glass);
  const g=mergeGeometries(parts);
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:true,fog:true,
    uniforms:{...T.UniformsUtils.clone(T.UniformsLib.fog),power:u.glow,horizon:u.horizon,daylight:u.uDaylight},
    vertexShader:`
      #include <fog_pars_vertex>
      attribute float finish;
      varying float part;
      varying vec3 P,N,V;
      void main(){
        P=position;
        part=finish;
        N=normal;
        vec3 world=(modelMatrix*vec4(position,1.)).xyz;
        V=cameraPosition-world;
        vec4 mvPosition=viewMatrix*vec4(world,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader:`
      #include <fog_pars_fragment>
      uniform vec3 horizon;
      uniform float power,daylight;
      varying float part;
      varying vec3 P,N,V;
      void main(){
        vec3 n=normalize(N),v=normalize(V),r=reflect(-v,n);
        float ndv=clamp(dot(n,v),0.,1.);
        float lit=max(0.,power-.02);
        vec3 glow=lit*vec3(1.,.405,.087);
        vec3 env=horizon*(.10+.55*smoothstep(-.42,.6,r.y));
        float streak=pow(max(dot(r,normalize(vec3(.46,.32,-.95))),0.),25.);
        float edge=pow(1.-ndv,4.);
        float haze=exp(-3.7*abs(P.y));
        if(part<1.5){
          vec3 light=normalize(-P);
          float sheen=pow(max(0.,dot(light,r)),10.);
          float polish=.87+.13*sin(2760.*P.y)*max(0.,1.-1800.*fwidth(P.y));
          vec3 metal=mix(vec3(.079,.068,.062),vec3(.57,.306,.092),step(.5,part));
          vec3 key=glow*(.042+.63*max(0.,dot(light,n))+1.95*sheen);
          vec3 col=metal*(key+env*(.42+.72*edge+1.18*streak))*polish;
          gl_FragColor=vec4(col+env*.16*edge,1.);
        }else if(part<2.5){
          gl_FragColor=vec4(vec3(1.,.65,.26)*(lit*13.+.025*daylight),1.);
        }else if(part<3.5){
          vec3 body=glow*(.78+1.78*ndv*ndv)*vec3(1.,1.25,1.65)+.64*env;
          gl_FragColor=vec4(body,.32+.59*edge);
        }else{
          float ribs=(.5+.5*cos(670.*P.y))*(1.-smoothstep(.001,.008,fwidth(P.y)));
          float fr=.07+.62*edge;
          vec3 warm=glow*haze*(.28+.31*ndv+.038*ribs);
          vec3 cold=env*(.88+2.4*streak);
          gl_FragColor=vec4(mix(warm,cold,fr)+vec3(.009,.011,.014),.31+.53*fr);
        }
        #include <fog_fragment>
      }`
  });
  const fixture=new T.Mesh(g,mat);
  fixture.name='Lantern';
  fixture.position.copy(center);
  return fixture;
}
