import * as T from 'three';
import {TAU,random,damp} from '../engine/math.js';
import {StreakBatch} from '../engine/plume-effects.js';

// The skin, flight feathers and hot flecks all use the same local coordinates.
// Build the rest pose once. Beat, wrist lag, steering and the wake are functions
// of simulation time so a visitor can stop the motion and orbit at any point.
function plumage(low){
  const vertices=[],details=[],indices=[],randomValue=random(817);
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),side=new T.Vector3();
  const steps=low?10:17;
  function vertex(x,y,z,kind,u,v,seed){
    vertices.push(x,y,z);details.push(kind,u,v,seed);
  }
  function span(i,n){
    indices.push(i,i+n,i+1,i+1,i+n,i+n+1)
  }
  function feather(kind,sign,start,control,end,width,twist){
    const path=new T.QuadraticBezierCurve3(...[start,control,end].map(p=>new T.Vector3(...p)));
    const seed=randomValue();
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      path.getPoint(t,a);path.getTangent(t,b);
      const w=width*(.32+.94*Math.sqrt(Math.sin(t*Math.PI)))*(1.-.7*t*t);
      side.set(-b.y,b.x,twist*(1.-t)+t*.15).normalize();
      for(let j=0;j<=4;j++){
        const d=(j-2)*.5;
        c.copy(a).addScaledVector(side,d*w);
        c.z+=w*.29*(1.-d*d);
        if(i<steps&&j<4)span(vertices.length/3,5);
        vertex(c.x*sign,c.y,c.z,kind,d,t,seed)
      }
    }
  }
  for(const s of [-1,1]){
    const tips=[
      [2.67,1.05,-.35],[2.8,.854,-.37],[2.83,.616,-.43],[2.79,.354,-.54],
      [2.68,.108,-.63],[2.51,-.103,-.73],[2.3,-.257,-.81],[2.09,-.362,-.88],
      [1.87,-.424,-.94],[1.658,-.46,-.97]
    ];
    // Primaries fan from the wrist. Their tips separate and twist on recovery.
    tips.forEach((tip,i)=>{
      const f=i/9;
      feather(0,s,[1.09-.18*f,.418-.074*f,.083-.049*f],
        [1.96-.47*f,.632-1.08*f,-.11-.36*f],tip,.125+.055*f,-.62)
    });
    for(let i=0;i<10;i++){
      const f=i/9,x=1.02-.88*f,y=.375-.34*f*f;
      feather(0,s,[x,y,.063],[x+.26-.19*f,y-.51,-.4],
        [1.46-1.21*f,-.51+.14*f*f,-.92+.19*f],.147,-.75)
    }
    // Smaller coverts overlap the shafts and curl over the leading edge.
    for(let level=0;level<3;level++){
      const delta=.08*level;
      for(let i=0;i<22;i++){
        const f=i/21,x=.141+1.245*f,y=.071+.398*Math.sin(f*1.64);
        const len=(.61-.134*level)*(.67+.71*f)*(.913+randomValue()*.162);
        const dx=.18+.86*f*f,dy=-.92+1.02*f*f*f;
        feather(1,s,[x,y,.127+delta],
          [x+len*dx*.51,y+len*dy*.42+.058,.18+delta],
          [x+len*dx,y+len*dy,.02+delta-.38*len],.098-.009*level,.41)
      }
    }
    for(let i=0;i<10;i++){
      const t=i/9;
      feather(2,s,[.027,-.13,-.09],[.096+t*.25,-.97,-.25-.3*t],
        [.018+.87*t,-2.28+1.57*t+.17*randomValue(),-.87-.89*t],.059+.039*t,.14)
    }
    for(let i=0;i<8;i++){
      const t=i/7;
      feather(3,s,[.029,.11-.29*t,.22],[.13+.14*t,-.006-.11*t,.216],
        [.17+.12*t,-.23-.43*t,-.044],.061,-.22)
    }
    // Pressure ridges overlap like scales across the breast and throat.
    for(let i=0;i<5;i++){
      const x=.014+i*.031;
      feather(3,s,[x*.69,.144,.281],[x,.004,.364-x*.2],
        [x*1.21,-.37+x*1.07,-.009+x*.4],.036,-.32);
      feather(3,s,[x*.58,.283,.255],[x,.165,.33-x*.26],
        [x*1.54,-.22+x,.237],.044,-.39);
      feather(3,s,[x*.5,.31,.248],[x,.27,.273],
        [x*1.55,.064-x*.26,.222],.032,-.26)
    }
  }
  // Neck and breast share a closed series of elliptical cross sections.
  function body(kind,points){
    const n=20;
    points.forEach(([x,y,z,rx,rz],i)=>{
      for(let j=0;j<=n;j++){
        const angle=TAU*j/n;
        if(i<points.length-1&&j<n)span(vertices.length/3,n+1);
        vertex(x+rx*Math.sin(angle),y,z+rz*Math.cos(angle),kind,j/n,i/(points.length-1),0)
      }
    })
  }
  function eyes(kind,points){
    body(kind,points);
    body(kind,points.map(([x,y,z,rx,rz])=>[x,y,.389-z,rx,rz]));
  }
  body(4,[[0,-.52,-.32,.006,.02],[0,-.39,-.18,.081,.14],[0,-.25,-.07,.121,.22],
    [0,-.095,.035,.177,.247],[0,.01,.068,.186,.235],[0,.107,.099,.156,.198],
    [-.017,.178,.114,.111,.16],[-.039,.245,.14,.088,.128],[-.039,.326,.153,.086,.113],
    [-.001,.397,.183,.118,.123],[.043,.455,.198,.136,.128],[.055,.518,.193,.112,.099],
    [.054,.561,.183,.066,.059],[.042,.572,.183,.004,.004]]);
  for(let i=0;i<6;i++){
    const t=i/5;
    feather(3,1,[.078,.51,.144],[-.171,.571-.121*t,.045],
      [-.291-.26*t,.863-.457*t,-.189-.046*t],.038,-.22)
  }
  body(5,[[.281,.357,.246,.002,.001],[.269,.403,.238,.025,.02],[.224,.422,.223,.064,.043],
    [.193,.444,.222,.084,.057],[.165,.472,.215,.082,.061],[.138,.49,.21,.039,.036],[.1,.495,.193,.031,.003]]);
  eyes(6,[[.114,.451,.297,.001,.002],[.111,.465,.302,.027,.02],[.11,.481,.304,.047,.024],
    [.095,.496,.304,.037,.021],[.075,.511,.298,.001,.002]]);
  eyes(7,[[.112,.465,.321,.001,.001],[.112,.474,.325,.013,.008],[.112,.486,.326,.015,.008],[.112,.494,.32,.001,.001]]);
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geo.setAttribute('thread',new T.Float32BufferAttribute(details,4));
  geo.setIndex(indices);return geo
}

const pose=`
  uniform float age,steer,elevation,facing,spanScale;
  mat2 rotate2(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
  vec3 fly(vec3 p,float kind,float t,float f,float seed){
    float lift=smoothstep(.03,.85,t),climb=smoothstep(.91,2.7,t),soar=smoothstep(2.35,3.3,t);
    float beat=6.26*(t-1.11);
    float open=smoothstep(.16,.76,t);
    float turn=steer*smoothstep(.19,1.63,t);
    if(kind<1.5){
      float a=abs(p.x),s=sign(p.x);
      float hand=max(0.,a-1.05);
      float cycle=beat-a*.41+.51;
      float flap=.355*cos(cycle)-.083;
      float follow=sin(cycle);
      float tilt=flap*(.35+.65*open)-1.12*(1.-open);
      p.x=s*(a*cos(tilt)-hand*.094*(1.-follow));
      p.y+=min(a,1.05)*sin(tilt)+hand*sin(tilt-.235*follow)+.151*sin(2.48*a);
      p.z+=a*.162*follow-hand*.22*(1.-follow);
      p.y+=f*f*(.065*sin(t*9.+a*4.+seed*5.)+.063*follow);
      p.z+=f*f*.056*cos(seed*5.+beat*.78);
      p.x*=spanScale;
    }else if(kind<2.5){
      float wave=t*5.2-f*6.+seed*.62;
      p.x+=.18*f*sin(wave)-.66*f*turn;
      p.y+=.107*f*cos(wave);
      p.z+=.123*f*sin(wave)+f*.24*climb;
    }else if(kind>3.5||p.y>.31){
      p.z-=.1945;
      p.xz=rotate2(1.5707963*(1.-facing)*smoothstep(.187,.351,p.y))*p.xz;
      p.z+=.1945;
      p.y+=.039*sin(beat-.64)*smoothstep(.31,.44,p.y);
    }
    p.xy=rotate2(-.126*turn+.036*sin(beat))*p.xy;
    p.xz=rotate2(-.39*turn-.073*sin(beat*.41))*p.xz;
    float grown=.055+.945*smoothstep(.071,.81,t);
    p*=grown*mix(.73,1.,spanScale);
    p.x+=turn*(.8+.51*climb)*spanScale*spanScale;
    p.y+=1.+1.33*lift+.17*climb+soar*1.72-.11*cos(beat)+.27*elevation*lift;
    p.z+=.29+.97*lift+.31*climb+.47*soar;
    return p;
  }
`;

const vertexShader=pose+`
  attribute vec4 thread;
  varying vec4 filament;
  varying vec3 rest;
  void main(){
    filament=thread;
    rest=position;
    vec3 p=fly(position,thread.x,age,thread.z,thread.w);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  }
`;
const fragmentShader=`
  uniform float age;
  uniform sampler2D saltNoise;
  varying vec4 filament;
  varying vec3 rest;
  void main(){
    float kind=filament.x,u=filament.y,v=filament.z,seed=filament.w;
    vec2 uv=rest.xy*vec2(.55,.14)+rest.z*.09-vec2(0.,age*.23);
    float churn=textureLod(saltNoise,uv,0.).x;
    float n=textureLod(saltNoise,uv*2.7,0.).x;
    float grain=churn*.66+n*.34;
    float fade=smoothstep(2.14,3.17,age)+1.-smoothstep(.067,.51,age);
    float heat=mix(.14,.64,grain);
    float edge=0.;
    float eaten=.5-grain;
    vec3 color;
    if(kind<3.5){
      float q=abs(u);
      float rib=1.-smoothstep(.008,.123,abs(u+.033*sin(v*13.+seed*5.)));
      float fringe=sin(96.*v-13.*q+grain*5.)*.5+.5;
      float tip=1.-v;
      float hollow=.097*fringe+.106*grain+.148*seed;
      float blade=1.-smoothstep(.66,.977,q+hollow*(.6+.62*v));
      float tear=v+.34*eaten+.052*fringe+.09*q;
      if(blade<.025||tear>1.039)discard;
      edge=1.-smoothstep(.0,.278,blade);
      heat+=.36*rib+.14*tip-.239*q+.112*fringe+.144*seed-.26*v;
      if(kind>.5&&kind<1.5)heat-=.159;
      if(kind>1.5&&kind<2.5)heat+=.1*sin(v*24.+age*4.3);
      float core=.31+.55*tip+.76*rib+.31*fringe+grain*.83;
      color=mix(vec3(.48,.012,.002),vec3(2.53,.22,.006),smoothstep(.0,.58,heat));
      color=mix(color,vec3(5.47,2.14,.122),smoothstep(.48,1.,heat));
      color=mix(color,vec3(4.63,.65,.043),edge*.86)*core;
      eaten+=.12*v+.09*q;
    }else{
      float rim=abs(sin(u*6.28318));
      float plumes=cos(v*44.+grain*6.+sin(u*37.7));
      color=mix(vec3(4.41,1.63,.133),vec3(1.71,.074,.009),smoothstep(.04,.98,rim-.16*plumes+.87*eaten));
      color*=.65+.49*grain+.113*plumes;
      if(kind>4.5)color=vec3(1.04,.267,.015)*(.12+1.6*v);
      if(kind>5.5)color=vec3(.061,.007,.002);
      if(kind>6.5)color=vec3(6.,3.4,.74);
    }
    if(fade>0.){
      float flakes=textureLod(saltNoise,rest.xy*2.14,0.).r;
      float charred=fade+eaten*.63+flakes*.17-.08;
      if(charred>.766)discard;
      color+=vec3(2.69,.99,.028)*smoothstep(.53,.73,charred);
    }
    gl_FragColor=vec4(color,1.);
  }
`;

// Sparks are anchored to a sampled feather until they detach. From there
// each follows the tangent of that beat and a buoyant helical drift.
const detach=`
  float birth=.46+seedA.x*2.14;
  float t=age-birth;
  float life=mix(.29,.83,seedB.w);
  if(t<0.||t>life)return false;
  p=fly(perch.xyz,perch.w,birth,seedA.y,seedA.z);
  vec3 back=fly(perch.xyz,perch.w,birth-.033,seedA.y,seedA.z);
  velocity=(p-back)*8.6+vec3((seedB.x-.5)*1.3,seedB.y*1.65,(seedB.z-.5)*1.7);
  p+=t*velocity*1.55;
  p.x+=.14*t*cos(seedA.z*24.+t*7.);
  p.y+=.73*t*t;
  width=.004+seedA.w*seedA.w*.016;
  shutter=.011;
  float power=smoothstep(0.,.04,t)*(1.-smoothstep(.23,1.,t/life))*(1.-smoothstep(2.91,3.29,age));
  glow=vec4(mix(vec3(5.2,1.49,.18),vec3(3.2,.19,.01),t/life),power*.68);
`;

export function createFirebird(stage,light,low){
  const rig=new T.Group();
  const place=new T.Vector3();
  stage.scene.add(rig);
  const age={value:-1},steer={value:0},elevation={value:0},facing={value:1},spanScale={value:1};
  const uniforms={age,steer,elevation,facing,spanScale,saltNoise:light.uniforms.saltNoise};
  const geo=stage.own(plumage(low));
  const body=new T.Mesh(geo,stage.own(new T.ShaderMaterial({
    name:'Feuervogel',vertexShader,fragmentShader,uniforms,side:T.DoubleSide
  })));
  const flecks=stage.own(new StreakBatch({
    name:'Glutflug',count:low?1180:2900,seed:901,uniforms,header:pose,motion:detach,
    source:{geometry:geo,attribute:'thread',seed:37},minPixels:1.65,perspective:false,compensate:false
  }));
  body.frustumCulled=false;
  rig.add(body,flecks.mesh);
  let target=0,height=0;
  function aim(x=0,y=0){
    target=T.MathUtils.clamp(x*1.41,-1,1);
    height=T.MathUtils.clamp(y*1.1,-.93,.84);
  }
  return {
    aim,place,
    launch(x,y){
      const camera=stage.camera;
      aim(x,y);steer.value=target;elevation.value=height;
      facing.value=target<-.08?-1:1;
      rig.rotation.y=Math.atan2(camera.position.x,camera.position.z);
      spanScale.value=T.MathUtils.clamp(camera.aspect*.93,.53,1);
    },
    seek(t,dt,sparks){
      rig.visible=t>=0&&t<3.3;
      if(!rig.visible)return;
      flecks.mesh.visible=sparks;
      if(sparks)flecks.seek(t,stage.dimensions.y);
      age.value=t;
      steer.value=damp(steer.value,target,6.1,dt);
      elevation.value=damp(elevation.value,height,5.6,dt);
      if(Math.abs(target)>.09)facing.value=damp(facing.value,Math.sign(target),9.2,dt);
      const progress=T.MathUtils.smoothstep(t,.91,2.7),lift=T.MathUtils.smoothstep(t,.03,.85);
      place.set(steer.value*(.8+.51*progress)*spanScale.value**2,
        1.+1.33*lift+.17*progress+.27*elevation.value*lift,.29+.97*lift+.31*progress);
      place.applyQuaternion(rig.quaternion)
    }
  }
}
