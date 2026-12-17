import * as T from 'three';
import {Stage,settled} from '../engine/runtime.js';
import {Lighting} from '../engine/lighting.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {CloudSky} from '../engine/clouds.js';
import {SunCache} from '../engine/sun.js';
import {PlanarReflection,ViewTarget} from '../engine/planar.js';
import {WeatherCycle} from '../engine/weather.js';
import {LightControl} from '../engine/light-control.js';
import {RayMask} from '../engine/ray-mask.js';
import {RayReflections} from '../engine/ray-reflections.js';
import {RayCandidates} from '../engine/ray-candidates.js';
import {StreetShadows} from '../engine/street-shadows.js';
import {VehicleLights} from '../engine/vehicle-lights.js';
import {FocusLight} from '../engine/focus-light.js';
import {scheduleLight} from '../engine/light-scheduler.js';
import {decodeRayMask} from '../engine/ray-mask-codec.js';
import {ShelteredRain} from '../engine/sheltered-rain.js';
import {GeometryBatch} from '../engine/geometry-batch.js';
import {CaptureClock} from '../engine/capture-cache.js';
import {createCabinCues} from '../engine/cabin-cues.js';
import {disposeTree} from '../engine/lifetime.js';
import {coverageGLSL} from '../engine/facade.js';
import {WetGround} from '../engine/wet.js';
import {Input} from '../engine/input.js';
import {Walk,WalkWorld} from '../engine/walk.js';
import {Lane} from '../engine/traffic.js';
import {LaneAssist,lanePose} from '../engine/lane-assist.js';
import {MotionCurve} from '../engine/motion-curve.js';
import {WorldState} from '../engine/game.js';
import {TimeDomains} from '../engine/time.js';
import {TrafficReplay,validTrafficReplay} from '../engine/traffic-replay.js';
import {clamp,lerp,random,smooth,TAU} from '../engine/math.js';
import {QuayCars} from './quay-cars.js';
import {buildCockpit} from './quay-cockpit.js';
import {buildWindscreen} from './quay-windscreen.js';
import {createQuayPeople} from './quay-people.js';
import {buildSkyline} from './quay-skyline.js';
import {QuayBlocks} from './quay-blocks.js';
import {QuaySound} from './quay-sound.js';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(globalThis.location?.search);
const lean=query.get('lean')==='1'||query.get('leicht')==='1';
const seed=1701,hz=60,count=32,carLength=4.5,gap=1.65,end=83,waterY=-1.38;
const stop=end-4.5+gap,step=1/hz;
const marker={x:0,y:0,z:0};
const forward=lane=>lane%2?-1:1;
const offset=lane=>lane<2?4.875:1.625;

// Behind each bridge the carriageways open around a covered turning island.
// The opposite lane starts at the same endpoint, so every ID travels continuously.
function pathFor(lane){
  const s=forward(lane),z=offset(lane),r=lane<2?12.05:8,center=end+18;
  const points=[[-s*end,0,s*z],[s*end,0,s*z]];
  for(let i=1;i<=24;i++)points.push([s*(end+.75*i),0,s*lerp(z,r,smooth(0,24,i))]);
  for(let i=1;i<=48;i++){
    const a=Math.PI*i/48;
    points.push([s*(center+r*Math.sin(a)),0,s*r*Math.cos(a)])
  }
  for(let i=1;i<=24;i++)points.push([s*(center-.75*i),0,-s*lerp(r,z,smooth(0,24,i))]);
  return points
}

// Keep the distance axis used by save games. A vehicle is centred on the
// smoothed course, including when its nose has already crossed a join.
const roads=Array.from({length:4},(_,i)=>{
  const path=pathFor(i),s=forward(i);
  const road=new Lane(path.slice(0,2)),turn=new Lane(path.slice(1));
  const curve=new MotionCurve(turn,{start:[s,0,0],end:[-s,0,0],spacing:1.55});
  return {road,turn,curve}
});
export function quayPose(p,lag,out={}){
  const ds=p.speed*lag,half=p.length*.5,d=p.distance+ds+half;
  const {road,curve}=roads[p.lane&3];
  if(p.lane<4&&d<=road.length)return lanePose(p,lag,out);
  out.indicator=0;
  curve.sample(p.lane<4?d-road.length:d,out);
  out.x-=half*out.dx;out.y-=half*out.dy;out.z-=half*out.dz
  out.id=p.id;out.speed=p.speed;out.braking=p.braking;
  out.travelled=p.travelled+ds;out.length=p.length;
  return out
}

class Flow extends TrafficReplay{
  constructor(version=4){
    // Older input tracks used a faster threshold. Keep every recorded
    // decision identical even when restoring into slow-moving traffic.
    const t=new LaneAssist({hz,maxSteps:1,legacy:version===1,smoothStops:version>=3,seed,gap,headway:1.2,
      minMergeSpeed:version<=3?3.6:undefined,
      acceleration:2.35,braking:4.7,near:36,far:270,maxActive:count});
    const rnd=random(seed),phase=[.095,.59,.32,.73];
    for(let i=0;i<4;i++){
      const road=t.addLane(i,roads[i].road,{limit:11.5});
      const limit=i<2?6.7:5.7,turn=t.addLane(i+4,roads[i].turn,{limit});
      const length=road.length+turn.length;
      for(let j=0;j<8;j++){
        const id=i*8+j,k=(j+2)%8,speed=(i<2?8.7:10.1)+rnd()*.85;
        const s=Math.min(length-7,(k+phase[i]+.095*(rnd()-.5))*length/8);
        const curling=s>=road.length;
        const distance=curling?s-road.length:Math.min(s,road.length-7);
        const startSpeed=curling?limit:Math.min(speed,Math.sqrt(limit*limit+9.4*(road.length-distance)));
        if(!t.add({id,lane:curling?i+4:i,distance,length:carLength,speed:startSpeed,cruise:speed}))throw Error('Spur belegt')
      }
    }
    for(let i=0;i<4;i++)t.connect(i,i+4).connect(i+4,i^1);
    // Leave the pedestrian island and both approaches to the bends untouched.
    const links={sections:[[15,49],[90,120]],fade:[0,14,130,146]};
    t.pair(0,2,links).pair(1,3,links).crossing([0,1,2,3],{at:end,stop});
    super(t,{version})
  }
}

// Bake immutable street details by material. No per-lamp or per-slab draw calls.
const unit=new T.BoxGeometry(),rod=new T.CylinderGeometry(.5,.5,1,8);
const up=new T.Vector3(0,1,0);
class Shape extends GeometryBatch{
  constructor(){super({uv:'xz',recomputeNormals:true})}
  quad(a,b,c,d,tint=0xffffff){super.quad(tint,a,b,c,d)}
  box(x,y,z,w,h,d,tint,rotation=null,geometry=unit){this.add(geometry,tint,x,y,z,w,h,d,rotation)}
  bar(a,b,size,color,round=false){this.link(round?rod:unit,color,a,b,size)}
  build(stage,material,name,parent=stage.scene){
    const g=stage.own(this.geometry());g.computeBoundingSphere();
    const mesh=new T.Mesh(g,material);mesh.name=name;parent.add(mesh);return mesh
  }
}

// Parking pockets cut into the harbour pavement between the lamp posts.
// A single layout controls road paint, meshes, rainfall and walk collision.
const pockets=[[14.5,32.8],[39.5,57.5]],apron=8.76;
const inBay=x=>pockets.some(([a,b])=>Math.abs(x)>a&&Math.abs(x)<b);
const parked=[];
{
  const rnd=random(103);
  for(const s of [-1,1])for(const [a,b] of pockets)for(let k=0;k<3;k++){
    if(s<0&&a===14.5&&k===1)continue;
    parked.push({x:s*lerp(a,b,(k+.5)/3)+.49*(rnd()-.5),z:7.66+.096*(rnd()-.5),
      yaw:Math.PI*.5+.036*(rnd()-.5)})
  }
}
function ground(x,z){
  const curb=Math.abs(z)-6.5;
  if(curb<0||z>=6.5&&z<apron&&inBay(x))return 0;
  return .15*lerp(smooth(0,1.22,curb),1,smooth(1.95,2.95,Math.abs(x)))
}
function walkingSpace(){
  const world=new WalkWorld({ground,surface:'stone'});
  const stop=(id,x0,x1,z0,z1)=>world.block(id,{min:[x0,-2,z0],max:[x1,4,z1]});
  stop('west',-70,-64,-16,16);stop('east',64,70,-16,16);
  stop('front',-70,70,-16,-10.9);stop('dock',-70,70,12.34,16);
  stop('westbound',-70,-1.96,-7.95,7.99);
  stop('eastbound',1.96,70,-7.95,7.99);
  parked.forEach(({x,z},i)=>stop('bay'+i,x-2.27,x+2.27,z-.97,z+.97));
  let open=true;
  const cross=permit=>{
    if(permit===open)return;
    open=permit;
    if(open)world.remove('signal');else stop('signal',-2,2,-6.55,6.55)
  };
  cross(false);
  return {world,cross}
}

// Projected rain uses the same shelter field as wet films and puddles.
function exposure(x,z){
  const patch=.75+.27*Math.sin(.28*x+.17*z)+.14*Math.sin(.49*z-.1*x);
  return clamp(patch,.21,1)*(1-smooth(65,68,Math.abs(x)))*smooth(-11.9,-9.6,z)
}
function shower(stage){
  const rain=stage.own(new ShelteredRain({count:lean?12000:34000,min:[-68,-12],max:[68,14],
    resolution:[256,64],exposure,ground,bottom:0,height:21,period:1.75,tilt:[-.13,.035],
    seed,halfLength:.12,color:0xd9edff}));
  rain.mesh.renderOrder=80;
  stage.scene.add(rain.mesh);return rain
}

// All lane paint, tactile paving and gutter details share the ground draws.
// Edge widths follow a fragment footprint to keep the dashes readable at a distance.
const groundHeader=`
  uniform float quayRed;
  vec2 bay(float x){
    x=abs(x);
    return x<36.?vec2(${pockets[0][0]},${pockets[0][1]}):vec2(${pockets[1][0]},${pockets[1][1]});
  }
${coverageGLSL}
`;
const lines=`
  float crossFade=smoothstep(2.42,2.50,abs(P.x));
  float travel=P.x*sign(P.z);
  float lateral=abs(P.z);
  float tire=abs(mod(lateral,3.25)-1.625);
  float macro=noiseAt(P.xz*.0036);
  vec3 aggregate=texture2D(paintMap,uv0.yx*.63+vec2(.31,.58)).rgb;
  base=mix(base,aggregate*baseColor,.17+.25*macro);
  base*=.87+.28*macro-.13*(1.-smoothstep(.2,.48,abs(tire-.75)));
  base*=.71+.29*smoothstep(0.,.61,6.5-lateral);
  float dash=saltStripe(lateral-3.25,.067)*saltStripe(mod(P.x+2.55,5.1)-2.55,1.13);
  vec2 limits=bay(P.x);
  float inset=min(abs(P.x)-limits.x,limits.y-abs(P.x));
  float dashed=.64*saltStripe(mod(P.x+.572,1.144)-.572,.26);
  float edge=saltStripe(lateral-6.16,.071)*mix(1.,dashed,smoothstep(-.25,.25,inset)*step(0.,P.z));
  float white=max(saltStripe(lateral-.118,.051),max(dash,edge))*crossFade;
  float stopBar=saltStripe(travel+4.25,.18)*saltStripe(lateral-3.17,2.97);
  float zebra=saltStripe(P.x,2.)*saltStripe(abs(mod(P.z+.0,1.)-.5),.26)*saltStripe(lateral,5.95);
  float ax=travel+13.;
  float tail=saltStripe(ax+.62,1.15)*saltStripe(tire,.103);
  float head=1.-smoothstep(-.032,.032,max(max(tire*.94+.47*(ax-1.67),.39-ax),ax-1.67));
  white=max(white,max(max(zebra,stopBar),max(tail,head)));
  float cell=3.*(abs(P.x)-limits.x)/(limits.y-limits.x);
  float mark=saltStripe(fract(cell+.5)-.5,.008);
  float tip=saltStripe(fract(cell+.5)-.5,.089)*saltStripe(P.z-6.64,.048);
  white=max(white,max(mark*saltStripe(P.z-7.58,.988),tip)*step(6.5,P.z));
  float abrasion=.76+.17*noiseAt(P.xz*.26)+.06*macro;
  white*=.89+.08*smoothstep(.15,.43,abs(tire-.72));
  base=mix(base,vec3(.76,.745,.65)*abrasion,white);
  rough=mix(rough,.65,white);
  vec2 drain=vec2(mod(P.x+5.52,9.)-4.5,lateral-6.35);
  float grill=saltStripe(drain.x,.26)*saltStripe(drain.y,.124);
  base=mix(base,vec3(.047,.051,.056)*(.4+.9*saltStripe(mod(drain.x,.056)-.028,.013)),grill);
  metal=max(metal,.64*grill);
  vec2 cover=vec2(mod(P.x+5.,18.)-9.,P.z+2.3);
  float iron=length(cover),lid=saltStripe(iron,.316);
  float ring=saltStripe(iron-.25,.009);
  base=mix(base,vec3(.047,.046,.044)*(.74+.44*saltSeam(cover*14.,.082)+.84*ring),lid);
  metal=max(metal,.48*lid);
`;
const paving=`
  vec2 limits=bay(P.x);
  float edge=abs(P.z)-(P.z>0.&&abs(P.x)>limits.x&&abs(P.x)<limits.y?${apron}:6.5);
  float curb=1.-smoothstep(.29,.305,edge);
  vec2 slab=vec2(P.x/.79,edge/.54);
  slab.x+=floor(slab.y)*.5;
  slab=mix(slab,vec2(P.x,edge+.2),curb);
  float variation=noiseAt((floor(slab)+.5)/128.);
  float joint=saltSeam(slab,.0095);
  vec2 lip=fract(slab+.5)-.5;
  vec2 edgeN=sign(lip)*(1.-smoothstep(vec2(.006),vec2(.029),abs(lip)));
  edgeN*=1.-smoothstep(.017,.08,max(fwidth(slab.x),fwidth(slab.y)));
  N=normalize(N+.19*vec3(edgeN.x,0.,edgeN.y*sign(P.z)));
  base=mix(base,vec3(.194,.192,.184),.51);
  base*=mix(vec3(.82,.86,.9),vec3(1.13,1.09,1.035),variation)*(1.-.72*joint);
  base*=.77+.23*smoothstep(0.,.46,P.z+12.);
  base=mix(base,base*1.23+.026,curb);
  if(geometricNormal.y<.5)base*=.56+.44*smoothstep(0.,.086,P.y);
  float warning=saltStripe(abs(P.x),1.85)*saltStripe(edge-.88,.26);
  float stud=1.-smoothstep(.14,.28,length(fract(P.xz*15.)-.5));
  base=mix(base,vec3(.56,.415,.205)*(.82+.27*stud),warning);
`;
const groundShade=`
  float endX=abs(P.x);
  float tunnel=smoothstep(65.,70.,endX);
  color*=1.-.79*tunnel;
  float night=max(tunnel,1.-saltDay);
  if(night>.001){
    float dx=mod(P.x,24.)-12.;
    dx=mix(dx,min(abs(endX-71.),abs(endX-78.)),tunnel);
    vec3 lamp=vec3(-dx,5.4,(mix(5.32,3.25,tunnel)-abs(P.z))*sign(P.z));
    float poolLight=1./(1.+.113*dot(lamp.xz,lamp.xz));
    vec3 amber=vec3(1.,.51,.19);
    float ridge=pow(sat(dot(normalize(normalize(lamp)+V),N)),mix(32.,220.,pool));
    float visibility=1.;
    #if defined(SALT_RAY_MASK) || defined(QUAY_STREET)
      float edge=smoothstep(0.,1.4,min(12.-abs(dx),abs(P.z)))*(1.-tunnel);
    #endif
    #ifdef SALT_RAY_MASK
      // The atlas stores only the nearest stationary lamp. Soften the
      // boundary shared with its neighbour. Ambient and signal stay live.
      visibility-=.91*edge*(1.-saltRayVisibility(P).r);
    #endif
    #ifdef QUAY_STREET
      if(uStreetWeight>0.&&edge>0.)visibility*=mix(1.,saltStreetVisibility(P,lamp),edge*uStreetWeight);
    #endif
    color+=amber*(2.3*base*poolLight+(.045+.67*water)*ridge*smoothstep(.01,.25,poolLight))*night*visibility;
    float halo=1.-smoothstep(.48,4.4,length(vec2(P.x+sign(P.z)*3.4,abs(P.z)-6.7)));
    vec3 signalColor=mix(vec3(.009,.117,.05),vec3(.195,.009,.004),quayRed);
    signalColor=mix(signalColor,vec3(.235,.116,.018),1.-abs(quayRed*2.-1.));
    color+=halo*signalColor*(.12+water*.26)*night;
  }
`;
async function streetVisibility(signal){
  if(query.get('strahlen')==='0')return null;
  const source=await fetch('./quay-light.bin',{signal});
  if(!source.ok)throw Error('Missing quay light mask');
  return decodeRayMask(await source.arrayBuffer(),{maxBytes:512*1024})
}
async function pavement(stage,lighting,wet,reflection,signal,fx){
  const library=stage.own(await MaterialLibrary.open('../materials/catalog.json',{
    bytes:(lean?10:36)*1048576,anisotropy:lean?2:4,parallel:lean?2:5,signal
  }));
  const leases=['asphalt_02','concrete_floor_02'].map(id=>library.acquire(id,lean?512:1024));
  const [stone,paver,visibility]=await Promise.all([...leases.map(a=>a.ready),
    streetVisibility(signal).catch(error=>{signal.throwIfAborted();console.warn(error);return null})]);
  signal.throwIfAborted();
  const red={value:0};
  const mask=visibility?stage.own(new RayMask(visibility,{distance:3})):null;
  stage.lightControl.ray=mask;
  const shadows=fx?'\n#define QUAY_STREET\nuniform float uStreetWeight;\n'+fx.shadows.header:'';
  const shared={wet:false,reflector:reflection,lamp:fx?.glints,
    fragmentHeader:groundHeader+(mask?.header??'')+shadows,shade:groundShade,
    uniforms:{quayRed:red,...mask?.uniforms,...fx?.shadows.uniforms,...(fx?{uStreetWeight:fx.gain}:{})},
    soft:!lean,shadow:true};
  const surface=options=>{
    const layered=wet.surface(options);
    if(!lean)layered.paint+=`
      if(pool>.001){
        vec2 shift=vec2(.031,.024)*saltTime;
        vec2 ripple=vec2(noiseAt(P.xz*.17+shift),noiseAt(P.zx*.14-shift))-.5;
        N=normalize(mix(N,geometricNormal+vec3(ripple.x,0.,ripple.y)*(.013+.042*saltRain),pool*.81));
      }`;
    return lighting.surface(layered)
  };
  const roadMat=surface(stone.options({...shared,name:'Kai · Asphalt',tile:[.30,.30],
    color:0xdddee4,normalScale:.47,roughness:.88,world:'texcoord=vec2(-worldPos.z+.037*worldPos.x,worldPos.x+.037*worldPos.z);',
    paint:lines}));
  const walkMat=surface(paver.options({...shared,name:'Kai · Gehweg',tile:[.43,.43],
    world:'if(abs(worldNormal.y)<.5)texcoord=worldPos.xy;',
    color:0xe6e1d9,normalScale:.23,roughness:.87,paint:paving}));
  const road=new Shape(),walk=new Shape();
  road.quad([-end,0,-6.5],[-end,0,6.5],[end,0,6.5],[end,0,-6.5]);
  const xs=[-end,-2.95,-2.7,-2.45,-2.2,-1.95,1.95,2.2,2.45,2.7,2.95,end];
  for(const s of [-1,1]){
    if(s===1){for(const [a,b] of pockets)xs.push(-b,-a,a,b);xs.sort((a,b)=>a-b)}
    const zs=[6.5,6.8,7.11,7.42,7.72,s===1?14:12].map(z=>s*z).sort((a,b)=>a-b);
    const point=(x,z)=>[x,ground(x,z),z];
    for(let i=1;i<xs.length;i++){
      const l=xs[i-1],r=xs[i];
      if(s===1&&inBay((l+r)*.5)){
        const z=apron;
        road.quad([l,0,6.5],[l,0,z],[r,0,z],[r,0,6.5]);
        walk.quad([l,.15,z],[l,.15,14],[r,.15,14],[r,.15,z]);
        walk.quad([l,-.06,z],[l,.15,z],[r,.15,z],[r,-.06,z]);
        walk.quad([l,-.06,6.5],[l,.15,6.5],[l,.15,z],[l,-.06,z]);
        walk.quad([r,-.06,z],[r,.15,z],[r,.15,6.5],[r,-.06,6.5]);
        continue
      }
      for(let j=1;j<zs.length;j++){
        const a=zs[j-1],b=zs[j];
        walk.quad(point(l,a),point(l,b),point(r,b),point(r,a))
      }
      const z=6.5*s,a=s>0?l:r,b=s>0?r:l;
      walk.quad([a,-.06,z],point(a,z),point(b,z),[b,-.06,z])
    }
  }
  const asphalt=road.build(stage,roadMat,'Fahrbahn'),foot=walk.build(stage,walkMat,'Gehwege');
  reflection?.exclude(asphalt,foot);
  return {red,library}
}

// Covered turnaround behind each overpass. The low median keeps the chase
// camera clear while following the same vehicle around the end of the route.
function terminals(stage,lighting){
  const lining=lighting.surface({name:'Kai · Unterführung',vertexColors:true,shadow:false,wet:false,soft:false,
    reflection:.08,filter:false,environment:false,
    shade:`
      float lamp=pow(max(0.,cos(P.x*.785398+P.z*.29)),4.);
      vec2 uv=abs(geometricNormal.y)>.45?P.xz:vec2(P.x+P.z,P.y);
      float grit=noiseAt(uv*.083)*.068+noiseAt(uv*.44)*.026;
      float joint=smoothstep(.002,.011,abs(fract(uv.x*.44)-.5));
      float corner=.64+.36*smoothstep(.0,.51,min(P.y,5.05-P.y));
      color=base*(vec3(.144,.169,.201)+vec3(.53,.37,.22)*lamp*mix(.73,1.,saltDay)+grit);
      color*=mix(.67,1.,joint)*mix(1.,corner,1.-abs(geometricNormal.y));
    `});
  const lit=lighting.surface({name:'Kai · Leuchtband',vertexColors:true,shadow:false,wet:false,environment:false,
    reflection:0,filter:false,shade:'color=base*2.7;'});
  for(const s of [-1,1]){
    const shell=new Shape(),lights=new Shape();
    shell.box(s*100.5,-.1,0,35,.2,32,0x535960);
    shell.box(s*100,5.25,0,36,.4,32,0x42494e);
    shell.box(s*117.6,2.52,0,.8,5.1,32,0x9ca3a4);
    // A divided approach opens into a wider island, clear of the innermost
    // turn and the full chase-camera offset on either side of the car.
    shell.box(s*94,2.52,0,4,5.1,1.52,0x73787b);
    shell.box(s*100,2.52,0,8,5.1,6,0x686e70);
    shell.box(s*91.93,2.04,0,.16,2.05,1.27,0x264f66);
    for(let i=0;i<2;i++){
      const y=1.57+i*.87;
      for(const d of [-1,1])lights.bar([s*91.835,y+d*.31,-s*.18],[s*91.835,y,s*.2],.109,0xffcf70)
    }
    for(const z of [-1,1]){
      shell.box(s*94,1.02,.779*z,4,.27,.09,0xd18d35);
      shell.box(s*100,1.02,3.015*z,8,.27,.09,0xd18d35);
      for(let x=96.4;x<104;x+=1.2)lights.box(s*x,1.02,3.08*z,.21,.11,.08,0xffb33b);
      shell.box(s*100,2.52,15.9*z,36,5.1,.2,0xa7a8a0);
      shell.box(s*100,1.05,15.73*z,36,.26,.18,0xd28a38);
      for(let x=85;x<116;x+=4){
        lights.box(s*x,4.98,7*z,2.4,.08,.23,0xffc880);
        shell.box(s*x,2.4,15.62*z,.31,5,.34,0x575e62);
        lights.box(s*x,.88,15.41*z,.15,.15,.08,0xe98840)
      }
    }
    const a=pathFor(s>0?0:1),b=pathFor(s>0?2:3);
    const midpoint=i=>[(a[i][0]+b[i][0])*.5,.014,(a[i][2]+b[i][2])*.5];
    for(let i=2;i<a.length;i++){
      if(i%5<3)shell.bar(midpoint(i-1),midpoint(i),.064,0xfff0ce);
      if(i%6===0){
        const m=midpoint(i);
        lights.box(m[0],4.965,m[2],.42,.09,.42,0xffdcad)
      }
      for(const margin of [-1,1]){
        const edge=j=>[lerp(b[j][0],a[j][0],.5+.99*margin),.041,lerp(b[j][2],a[j][2],.5+.99*margin)];
        shell.bar(edge(i-1),edge(i),.105,0xb9c0bd);
        if(i%4===0){
          const p=edge(i);
          lights.box(p[0],.116,p[2],.14,.043,.14,margin>0?0xffbe5b:0xecf2ea)
        }
      }
    }
    shell.build(stage,lining,'Wendeschleife');lights.build(stage,lit,'Leitstreifen')
  }
}

// A small local reflection map with sunlit sky, roof silhouettes and glazing.
// MeshStandard cars use Three's filtered environment. Salt also samples this map.
function panorama(stage){
  const c=document.createElement('canvas'),w=c.width=lean?256:512,h=c.height=w/2;
  const g=c.getContext('2d'),rnd=random(96);
  const sky=g.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,'#6c9ac5');sky.addColorStop(.38,'#b3d3de');sky.addColorStop(.5,'#fff0d6');
  sky.addColorStop(.53,'#797977');sky.addColorStop(.78,'#393c40');sky.addColorStop(1,'#505052');
  g.fillStyle=sky;g.fillRect(0,0,w,h);
  const sun=g.createRadialGradient(w*.62,h*.31,2,w*.62,h*.31,w*.21);
  sun.addColorStop(0,'#fff8df');sun.addColorStop(1,'#fee6ba00');g.fillStyle=sun;g.fillRect(0,0,w,h);
  for(let x=0;x<w;){
    const t=x/w<.5?pHeight(x/w):.11,dx=w*(.022+rnd()*.042),top=h*(.5-t*(.61+rnd()*.38));
    g.fillStyle=['#7b6658','#95877b','#787d79','#b3ac92'][Math.floor(rnd()*4)];
    g.fillRect(x,top,dx+1,h*.52-top);g.fillStyle='#404852';g.fillRect(x,top-3,dx+1,3);
    for(let j=x+3;j<x+dx-2;j+=5)for(let y=top+3;y<h*.49;y+=7){
      g.fillStyle=rnd()>.22?'#293542':'#fdc778';g.fillRect(j,y,2.8,4.8)
    }
    x+=dx
  }
  function pHeight(t){return .21+.2*Math.sin(t*TAU)}
  const env=stage.own(new T.CanvasTexture(c));
  env.colorSpace=T.SRGBColorSpace;env.mapping=T.EquirectangularReflectionMapping;
  env.wrapS=T.RepeatWrapping;env.name='Westhafen · Reflexionsumgebung';return env
}

// The opposite bank has enough depth for changing parallax on a walk.
function harbor(stage,lighting,sky){
  const root=new T.Group(),dusk={value:0};root.name='Hafenkante';stage.scene.add(root);
  const skyline=buildSkyline({root,lighting,lean,seed,dusk});
  stage.own({dispose(){
    skyline.dispose();
    disposeTree(root,{maps:false});root.clear()
  }});
  function update(time,state,evening){dusk.value=evening;skyline.update(time,state)}

  // Only the opposite bank, sky and moored boat enter the water reflection.
  const layer=13,mirror=lean?null:stage.own(new PlanarReflection({point:[0,waterY,0],layers:1<<layer,
    width:448,height:240,blur:.24,distortion:1.27,power:1.08}));
  const waterMat=lighting.surface({name:'Flusswasser',wet:false,color:0x2e596d,roughness:.205,
    reflection:1.41,reflector:mirror,shadow:false,filter:false,
    paint:`
      vec2 uv=P.xz;
      float time=saltTime*(1.+saltRain*.52);
      float a=noiseAt(uv*vec2(.004,.016)+vec2(-.0038,.0018)*time);
      float b=noiseAt(uv.yx*vec2(.026,.013)+vec2(.0023,-.004)*time);
      float c=noiseAt(uv*vec2(.019,.066)+vec2(-.006,.002)*time);
      float wave=sin(dot(uv,vec2(.77,2.35))+time*1.16+1.66*a);
      N=normalize(vec3((b-.5)*.103+.022*wave,1.,(a-.5)*.175+(c-.5)*.134+wave*.042));
      rough=.102+.075*c;
      base*=.69+.55*b;
    `,
    shade:`
      float edgeOcclusion=smoothstep(.04,1.5,P.z-14.05);
      float boat=smoothstep(.75,1.19,length((P.xz-vec2(4.,17.4))/vec2(6.7,2.23)));
      color*=mix(.48,1.,min(edgeOcclusion,boat));
      color+=saltEnergy*.132*pow(sat(dot(R,saltSun)),160.);
    `});
  const river=new Shape();
  river.quad([-595,waterY,14.04],[-595,waterY,500],[595,waterY,500],[595,waterY,14.04]);
  const water=river.build(stage,waterMat,'Wasserfläche');
  const boat=new T.Group();boat.name='Hafenbarkasse';stage.scene.add(boat);
  const hull=new Shape(),trim=new Shape(),post=new Shape();
  const outline=[[-5.7,-1.28],[-4.8,-1.65],[3.3,-1.66],[5.3,-.98],[6.2,0],[5.3,.98],[3.3,1.66],[-4.8,1.65],[-5.7,1.28]];
  for(let i=0;i<outline.length;i++){
    const [x,z]=outline[i],[u,v]=outline[(i+1)%outline.length];
    const y=1.1+Math.max(0,x-3)*.116,h=1.1+Math.max(0,u-3)*.116;
    hull.quad([x*.89,-.27,z*.83],[u*.89,-.27,v*.83],[u,h-.16,v],[x,y-.16,z],0x143841);
    hull.quad([x,y-.16,z],[u,h-.16,v],[u,h,v],[x,y,z],0xc65e35);
    hull.quad([x,y,z],[u,h,v],[0,1.1,0],[0,1.1,0],0x967456);
    trim.bar([x,y,z],[u,h,v],.092,0x24282a);
    if(i>0&&i<7){
      trim.bar([x,y,z],[x,y+.56,z],.047,0xe0dbcc,true);
      trim.bar([x,y+.56,z],[u,h+.56,v],.048,0xe0dbcc,true)
    }
  }
  hull.box(-.25,1.55,0,6.6,.89,2.63,0xe1dfd0);
  hull.box(1.0,2.45,0,3.8,1.46,2.65,0xe3e0cc);
  trim.box(.93,3.152,0,4.24,.088,2.93,0x354849);
  trim.box(-2.18,1.991,0,3.02,.087,2.91,0x43575c);
  hull.box(.93,3.27,0,4.35,.17,3.02,0xd1d8ce);
  hull.box(-2.18,2.09,0,3.05,.14,2.97,0xebedde);
  hull.box(1.87,3.451,.47,1.1,.2,.96,0xabb7b0);
  for(let i=0;i<5;i++)trim.box(1.5+i*.18,3.558,.47,.085,.033,.69,0x667074);
  trim.box(-3.576,1.55,0,.048,.79,.69,0x805038);
  trim.box(-3.61,1.682,0,.03,.387,.5,0x183f5d);
  trim.box(-3.637,1.414,-.211,.064,.053,.128,0xc3a876);
  for(const s of [-1,1]){
    trim.box(-3.565,1.648,s*.91,.06,.47,.46,0x30414d);
    trim.box(-3.604,1.65,s*.91,.024,.39,.39,0x183f5d);
    trim.box(-.28,1.234,s*1.322,6.39,.084,.057,0x9b4838);
    trim.box(.985,2.088,s*1.356,3.866,.07,.117,0x7d5237);
    trim.box(1.038,1.944,s*1.343,3.722,.065,.069,0x345459);
    for(let i=0;i<4;i++){
      const x=-.36+i*.88;
      trim.box(x,2.59,s*1.337,.801,.891,.049,0x354650);
      trim.box(x,2.59,s*1.365,.708,.802,.032,0x183f5d);
      trim.box(x,2.82,s*1.392,.719,.023,.024,0x455353);
      trim.box(-3+i*.69,1.64,s*1.322,.512,.453,.055,0x30414d);
      trim.box(-3+i*.69,1.64,s*1.355,.449,.391,.024,0x183f5d)
    }
    for(let i=0;i<3;i++){
      const x=-3.9+3.1*i;
      trim.box(x,.77,s*1.68,.29,.7,.29,0x393e3f,null,rod);
      trim.bar([x,1.09,s*1.71],[x-.2,1.62,s*1.65],.033,0x796f5b,true);
      trim.bar([x-.25,1.1,s*1.65],[x-.25,1.66,s*1.65],.041,0xe4ddca,true);
      trim.box(x,1.054,s*1.68,.314,.071,.314,0x505054,null,rod)
    }
    for(let i=-1;i<=1;i++){
      trim.box(s*1.91+1,2.59,i*.85,.063,.884,.752,0x31414c);
      trim.box(s*1.949+1,2.59,i*.85,.029,.801,.679,0x183f5d);
      trim.box(s*1.969+1,2.83,i*.85,.023,.028,.689,0x404c50)
    }
    trim.box(s*1.945+1,2.085,0,.095,.082,2.55,0x865b3a)
  }
  const ring=new T.TorusGeometry(.221,.059,6,24);
  const mount=new T.Quaternion().setFromAxisAngle(up,Math.PI*.5);
  trim.box(-3.71,1.595,.871,1,1,1,0xe85420,mount,ring);ring.dispose();
  for(const s of [-1,1]){
    trim.box(-3.71,1.595+s*.219,.871,.128,.121,.089,0xefe9d8);
    trim.box(-3.71,1.595,.871+s*.219,.128,.089,.123,0xefe9d8)
  }
  // Slack bow and stern lines, both secured to the pilings on the quay.
  for(const [x,y,z,postX] of [[-5.22,1.1,-.97,-9],[5.16,1.36,-.75,8]]){
    trim.box(x,y+.096,z,.167,.246,.167,0x2d3539,null,rod);
    trim.box(x,y+.217,z,.362,.084,.156,0x3e4544);
    const point=t=>[lerp(x,postX,t),lerp(y+.15,1.336,t)-1.2*t*(1-t),lerp(z,-1.1,t)];
    for(let i=0;i<8;i++)trim.bar(point(i/8),point((i+1)/8),.044,0xb9a584,true)
  }
  trim.box(.58,4.13,0,.074,1.68,.074,0x4e5053);
  trim.bar([-.14,3.35,0],[.58,4.25,0],.049,0x53636a,true);
  trim.bar([.58,4.88,0],[.58,5.63,0],.022,0x343d3d,true);
  trim.box(.58,4.954,0,.139,.11,.139,0xe79650,null,rod);
  hull.box(.58,4.62,0,.19,.09,1.2,0xf5ebd4);
  hull.box(-1.26,2.88,.5,.5,1.53,.5,0xd37039,null,rod);
  trim.box(-1.26,2.286,.5,.722,.251,.722,0x455053,null,rod);
  trim.box(-1.26,2.467,.5,.594,.153,.594,0x414549,null,rod);
  trim.box(-1.26,3.288,.5,.526,.086,.526,0xeee0bf,null,rod);
  trim.box(-1.26,3.68,.5,.54,.28,.54,0x2a343a,null,rod);
  trim.box(-1.26,3.84,.5,.605,.08,.605,0x252928,null,rod);
  for(const x of [-5,12]){
    post.box(x,waterY+.17,16.3,.35,3.1,.35,0x564738,null,rod);
    post.box(x,waterY+1.64,16.3,.37,.22,.37,0xf0eee4,null,rod)
  }
  hull.build(stage,lighting.surface({name:'Barkasse · Lack',side:T.DoubleSide,vertexColors:true,
    roughness:.47,reflection:1.1,shade:`
      vec2 wall=vec2(P.x+P.z,P.y);
      float wear=noiseAt(wall*.063)*.11+noiseAt(wall*.31)*.054;
      color*=.893+wear-.21*exp(-abs(P.y-1.742)*8.);
      color*=.64+.36*smoothstep(-1.48,-1.12,P.y);
    ` }),'Rumpf',boat);
  const details=lighting.surface({name:'Barkasse · Beschlag',vertexColors:true,metalness:.34,roughness:.24,
    shade:`
      if(base.b>6.25*base.r&&base.b>.042){
        vec3 pane=environmentColor(normalize(R+vec3(0.,.31,0.)),.135);
        float slat=.88+.12*sin(12.*(P.x+P.z)+.6*P.y);
        color+=slat*pane*vec3(.113,.191,.247)*(.43+.57*saltDay);
        color+=(1.-saltDay)*vec3(.96,.474,.186)*slat*(.24+.56*smoothstep(.72,1.42,P.y));
      }
    `});
  trim.build(stage,details,'Reling und Scheiben',boat);
  const posts=post.build(stage,details,'Dalben');
  boat.position.set(4,waterY,17.4);
  if(mirror){
    for(const mesh of [...root.children,posts,sky.mesh])mesh.layers.enable(layer);
    boat.traverse(o=>o.layers.enable(layer))
  }
  const riverClock=mirror&&new CaptureClock(22);
  function render(time,camera){
    if(!mirror)return;
    const active=camera.position.z<14.05&&Math.abs(camera.position.x)<65&&camera.matrixWorld.elements[10]<-.16;
    mirror.enable(active);
    if(!active)riverClock.reset();
    else if(riverClock.due(time,null,!mirror.ready)&&mirror.capture(stage.renderer,stage.scene,camera,stage.frame))
      riverClock.mark(time)
  }
  return {water,boat,mirror,render,update}
}

function climate(stage){
  const {scene}=stage;
  const environment=panorama(stage);
  scene.fog=new T.FogExp2(0x9caab1,.0065);
  // Release the temporary convolution programs while the renderer still
  // owns their material records. Rebuild the filtered target after GL loss.
  let filtered=null;
  function prepare(){
    const generator=new T.PMREMGenerator(stage.renderer);
    try{
      // Register the actual cube target so the context-loss tracker can
      // detach framebuffer listeners belonging to the previous GL generation.
      filtered=stage.own(generator.fromEquirectangular(environment,filtered));
      scene.environment=filtered.texture
    }finally{generator.dispose()}
  }
  const hemisphere=new T.HemisphereLight(0xffefd7,0x806956,1.42);
  const key=new T.DirectionalLight(0xffe3c2,2.4);scene.add(hemisphere,key);
  const shadow=stage.own(new SunCache({size:lean?1024:2048,span:72,depth:188,
    interval:Infinity,bias:.00022}));
  const lighting=stage.own(new Lighting({shadow,environment,exposure:.935,reflection:.9}));
  lighting.uniforms.saltEnvPower.value=1.05;
  const sky=stage.own(new CloudSky(lighting,{size:lean?128:256,seed,shadows:false,
    speed:8,stars:true,detail:!lean}));
  scene.add(sky.mesh);
  const weather=(cloud,wind,rain)=>new WeatherCycle({duration:2,yaw:Math.PI-.9,haze:.00235,
    night:{city:.64,moon:.53},keys:[
    {at:0,hour:15.5,cloud,wind,rain},{at:.5,hour:19.1,cloud:cloud*.96,wind,rain}
  ]});
  const clear=weather(.31,.28,0),storm=weather(.96,.75,1),state=clear.state;
  const levels=stage.own(new LightControl({stage,light:lighting,night:clear.night}));
  const reflection=lean?null:stage.own(new PlanarReflection({width:544,height:306,blur:.36,distortion:.9,power:1.04}));
  const wet=stage.own(new WetGround({span:166,size:lean?256:512,seed,exposure,fill:.37,drain:.17,dry:.23}));
  const rain=shower(stage);reflection?.exclude(rain.mesh);
  const u=lighting.uniforms,center=new T.Vector3(),controls={rain:false,evening:false,storm:0,dusk:0};
  const colors=['energy','horizon','zenith','ground','air'],channels=['cloud','rain','wind','shadow','haze'];
  const roadClock=reflection&&new CaptureClock(25),sunClock=new CaptureClock(1/.11);
  function advance(dt,time){
    const c=controls;
    c.storm=clamp(c.storm+(c.rain?dt:-dt)/1.28);
    c.dusk=clamp(c.dusk+(c.evening?dt:-dt)/5.2);
    const rainLevel=smooth(0,1,c.storm);
    levels.beginFrame();
    const f=clear.sample(c.dusk,lighting,time),g=storm.sample(c.dusk,undefined,time);
    for(const k of colors)f[k].lerp(g[k],rainLevel);
    for(const k of channels)f[k]=lerp(f[k],g[k],rainLevel);
    f.flow.lerp(g.flow,rainLevel);
    f.zenith.r*=.68;f.zenith.g*=.87;f.horizon.r*=.91;
    // Keep skylight cool against the warmer, lower afternoon sun.
    const sun=f.day*(1.-f.rain);
    f.zenith.r*=1.-.17*sun;f.zenith.g*=1.-.12*sun;
    f.horizon.r*=1.-.18*sun;f.horizon.g*=1.-.114*sun;f.horizon.b*=1.-.052*sun;
    f.air.r*=1.-.14*sun;f.air.g*=1.-.078*sun;
    f.energy.g*=1.-.043*sun;f.energy.b*=1.-.096*sun;
    wet.update(dt,f.rain);f.wet=wet.film;
    u.saltEnergy.value.copy(f.energy);u.saltZenith.value.copy(f.zenith);
    u.saltHorizon.value.copy(f.horizon);u.saltGround.value.copy(f.ground);u.saltAir.value.copy(f.air).multiplyScalar(.84);
    u.saltCloud.value=f.cloud;u.saltDay.value=f.day;u.saltRain.value=f.rain;
    u.saltShadowPower.value=f.shadow*(.32+.68*f.day);
    u.saltWind.value.copy(f.flow);u.saltWet.value=wet.film;u.saltHaze.value=f.haze*(.374+.224*f.rain);
    hemisphere.color.copy(f.zenith).lerp(f.horizon,.62).multiplyScalar(1.36);
    hemisphere.groundColor.copy(f.ground).multiplyScalar(2.6);
    key.position.copy(f.sun);key.color.copy(f.energy).multiplyScalar(.22);
    scene.fog.color.copy(f.air);scene.fog.density=.0022+.0026*f.rain;
    scene.environmentIntensity=(.035+.586*f.day)*(1.-f.rain*.29);
    levels.update(f,dt);
    sky.update(dt,f);rain.update(dt,f.rain,null,stage.dimensions.y);
    return smooth(.37,.95,c.dusk)
  }
  function invalidate(){
    roadClock?.reset();sunClock.reset();reflection?.invalidate();shadow.invalidate()
  }
  function render(time){
    const {camera,renderer}=stage;
    center.set(clamp(Math.round(camera.position.x/16)*16,-64,64),4,0);
    if(sunClock.due(time,null,shadow.dirty)){
      shadow.update(renderer,scene,state.sun,center,time);sunClock.mark(time)
    }
    if(!reflection)return;
    const active=wet.film>.18&&Math.abs(camera.position.x)<80;
    reflection.enable(active);
    if(!active)roadClock.reset();
    else if(roadClock.due(time,null,!reflection.ready)&&reflection.capture(renderer,scene,camera,stage.frame))
      roadClock.mark(time)
  }
  advance(0,0);
  return {lighting,shadow,sky,wet,reflection,rain,state,controls,advance,render,invalidate,prepare}
}

// A single wide camera covers the centre and both convex side mirrors.
// Each uses its own crop, with a projection of the waterfront available
// whenever a live rear target is unavailable.
function mountCabin(stage,env,cars,people){
  const {lighting,rain,reflection}=env;
  const cockpit=stage.own(buildCockpit({lighting,lean})),sound=stage.own(createCabinCues({relay:'quay-relay',sweep:'quay-sweep'}));
  const {root,mirrors}=cockpit,glass=mirrors.center,eye=new T.Vector3(),v=new T.Vector3();
  const pane=stage.own(buildWindscreen({root,lighting,lean}));
  if(!cars.coat.patchCabin(cockpit))throw Error('Missing cabin projection');
  reflection?.exclude(root);
  root.traverse(o=>{if(o.isMesh&&!o.material.transparent)o.renderOrder=-5});
  const width=lean?240:416,height=lean?48:84;
  const panes=[mirrors.center,mirrors.left,mirrors.right];
  glass.setViewport(.224,.094,.552,.812);
  mirrors.left.setViewport(.606,.012,.39,.976);
  mirrors.right.setViewport(.004,.012,.39,.976);
  function bind(texture){
    for(let i=0;i<3;i++)panes[i].setTexture(texture,true)
  }
  const feed=stage.own(new ViewTarget({width,height,mips:false,exclude:[root,people.group,rain.mesh]}));
  const rear=feed.camera=new T.PerspectiveCamera(15.2,width/height,.29,146);
  feed.target.texture.name='Kai · Rückspiegel';
  const pivot=new T.Matrix4(),rotation=new T.Euler(),leaning=new T.Quaternion(),seat=[0,.046,.146];
  const frame={};
  const mirrorClock=new CaptureClock(20,.00055);
  let previous=-1,pending=false,refresh=0,visible=0;
  function reset(){
    mirrorClock.reset();previous=-1;pending=false;refresh=visible=0;feed.enable(false);bind(null);cars.resetRear()
  }
  function update(views,dt,time,lag,evening,signal,prime=false){
    const c=stage.camera,active=views.mode==='cockpit';
    cars.occupied=active;pending=false;
    if(!active){
      if(root.visible){root.visible=false;rain.clearance=.25;reset()}
      return null
    }
    const {style,color,car,rig,transform}=cars.seat(dt,lag);
    if(previous!==car.id||mirrorClock.last>time)reset();
    previous=car.id;root.visible=true;rain.clearance=1.48;
    // The shader rotates the exterior about the chassis centre at 525 mm.
    // Carry the physical seat and both cameras through that same transform.
    pivot.makeRotationFromEuler(rotation.set(rig.pitch,0,rig.roll,'ZXY'));
    const m=pivot.elements;
    pivot.setPosition(-.525*m[4],.525*(1-m[5]),-.525*m[6]);
    root.matrix.multiplyMatrices(transform,pivot);
    const cover=smooth(65,70,Math.abs(transform.elements[12]));
    frame.dt=dt;frame.time=time;frame.style=style;frame.color=color;frame.speed=car.speed;
    frame.steer=rig.steer;frame.pitch=rig.pitch;frame.roll=rig.roll;frame.indicator=car.indicator;
    frame.evening=evening;frame.signal=signal;frame.rain=env.state.rain*(1-cover);
    cockpit.update(frame);pane.update(frame);
    eye.set(.35,1.15+seat[style],-.19);
    const motion=views.walk.reducedMotion?0:1;
    c.position.copy(eye).applyMatrix4(root.matrix);
    c.quaternion.setFromRotationMatrix(root.matrix);
    leaning.setFromEuler(rotation.set(-.105+views.high+rig.pitch*.29*motion,
      Math.PI+views.follow+rig.steer*.107*motion,rig.roll*.32*motion,'YXZ'));
    c.quaternion.multiply(leaning);c.updateMatrixWorld(true);
    // A portrait viewport or a shoulder check can hide all three mirrors.
    visible=0;
    for(let i=0;i<3;i++){
      v.copy(panes[i].center).applyMatrix4(root.matrix).project(c);
      if(Math.abs(v.x)<1+(i?.169:.31)/c.aspect&&Math.abs(v.y)<1.17&&v.z<1&&v.z> -1)visible|=1<<i
    }
    if(!visible&&!prime){
      if(feed.ready)reset();
      return null
    }
    const slow=stage.stats.lastGpu>23||dt>.035;
    const light=stage.stats.lastGpu>0&&stage.stats.lastGpu<14;
    refresh=slow?(lean?8:11):lean?16:light?30:20;
    mirrorClock.hz=refresh;
    if(!mirrorClock.due(time,null,!feed.ready))return null;
    // Rear glazing at eye level. Horizontal reversal is applied exactly
    // once by the mirror material, before its individual crop.
    rear.position.copy(glass.center).applyMatrix4(root.matrix);
    rear.up.set(0,1,0).transformDirection(root.matrix);
    v.subVectors(glass.center,eye).normalize().reflect(glass.normal).transformDirection(root.matrix);
    v.y-=.036;rear.lookAt(v.add(rear.position));rear.updateMatrixWorld(true);
    pending=true;return rear
  }
  function render(time){
    if(!pending)return;
    pending=false;bind(null);
    const flags=reflection?.uniforms.planarFlags.value,was=flags?.x;
    if(flags)flags.x=0;
    try{
      if(feed.enable().render(stage.renderer,stage.scene,rear,stage.frame))mirrorClock.mark(time)
    }finally{
      if(flags)flags.x=was;
      if(feed.ready)bind(feed.target.texture)
    }
  }
  function syncSound(mix){
    if(root.visible)sound.update(mix,pane,frame.indicator,frame.time);
    else sound.stop()
  }
  function report(){
    return {...cockpit.report(),...sound.report(),mirror:feed.ready,captures:feed.count,mirrorBytes:feed.bytes,
      mirrorRate:refresh,mirrorMask:visible,glass:root.visible?frame.rain:0,wet:root.visible&&pane.wet,stroke:root.visible?pane.stroke:0}
  }
  return {root,update,render,reset,report,syncSound,target:feed.target,clearGlass:pane.clear}
}

const home={x:-8,z:10.1,yaw:-1.22,pitch:-.027};
const angles=[-.73,.365,33.5];
class Views{
  constructor(stage){
    this.stage=stage;this.camera=stage.camera;this.space=walkingSpace();
    this.walk=new Walk(new T.PerspectiveCamera(),{world:this.space.world,feet:home,yaw:home.yaw,pitch:home.pitch,
      speed:1.75,runSpeed:3.72,jumpHeight:.46,bob:.018});
    this.aim=new T.Vector3();this.ray=new T.Raycaster();
    this.pose={};this.mobile={};this.mode='';this.hero=0;this.orbit=angles.slice();
    this.follow=0;this.high=0;this.yaw=NaN;this.set('street')
  }
  get inRoad(){return Math.abs(this.walk.feet.z)<7.05}
  set(mode,id=this.hero){
    const wasWalking=this.mode==='walk',walking=mode==='walk',driving=mode==='cockpit';
    if(wasWalking&&!walking&&this.inRoad){
      const p=this.walk.feet;this.walk.teleport({x:p.x,z:p.z<0?-8.8:8.8})
    }
    if(!this.input||(wasWalking||this.mode==='cockpit')!==(walking||driving)){
      this.input?.dispose();
      this.input=new Input(this.stage.canvas,{touch:walking||driving?'split':'orbit',hover:false})
    }else this.input.reset();
    this.mode=mode;this.hero=id;this.yaw=NaN;this.follow=this.high=0
  }
  pick(tap,cars){
    if(!tap||this.mode!=='street'&&this.mode!=='walk')return -1;
    this.ray.setFromCamera(tap,this.camera);
    return cars.pick(this.ray.ray)
  }
  choose(traffic,driving){
    if(this.mode==='cockpit'||this.mode==='car')return this.hero;
    if(this.mode==='walk'&&driving){
      let near=Infinity,id=0;
      const feet=this.walk.feet;
      for(let i=0;i<count;i++){
        const raw=traffic.sample(i,this.pose);
        if(raw.lane>3)continue;
        const p=quayPose(raw,0,this.mobile);
        const d=Math.hypot(p.x+2.25*p.dx-feet.x,1.75*(p.z+2.25*p.dz-feet.z));
        if(d<near){near=d;id=i}
      }
      return id
    }
    if(!driving&&Math.abs(traffic.sample(this.hero,this.pose).x)<55)return this.hero;
    let near=Infinity,id=0;
    for(let i=0;i<count;i++){
      const p=traffic.sample(i,this.pose),d=Math.abs(p.x+(driving?47:25)*p.dx)+(driving?4:1)*Math.abs(4.875-p.z);
      if(d<near){near=d;id=i}
    }
    return id
  }
  update(dt,t,lag){
    const c=this.camera,k=this.input,mode=this.mode,portrait=c.aspect<.86;
    const fov=mode==='cockpit'?(portrait?72:67):(mode==='walk'?68:mode==='street'?47:55)+(portrait?10:0);
    if(c.fov!==fov){c.fov=fov;c.updateProjectionMatrix()}
    if(mode==='cockpit'){
      if(k.pointer.tap){this.follow=this.high=0}
      this.follow=clamp(this.follow-.0038*k.delta.x+k.axis('lookRight','lookLeft')*1.35*dt,-1.34,1.34);
      this.high=clamp(this.high-.0032*k.delta.y+k.axis('lookDown','lookUp')*dt,-.45,.31);
      return
    }
    if(mode==='walk'){
      this.walk.update(k,dt);
      c.position.copy(this.walk.camera.position);c.quaternion.copy(this.walk.camera.quaternion)
    }else if(mode==='street'){
      const a=this.orbit;
      a[0]=clamp(a[0]-.0035*k.delta.x+(k.axis('left','right')+k.axis('lookLeft','lookRight'))*dt,-1.27,1.27);
      a[1]=clamp(a[1]+.003*k.delta.y+k.axis('lookDown','lookUp')*dt*.72,.19,1.11);
      a[2]=clamp(a[2]*Math.exp(.001*k.delta.wheel-k.delta.pinch+
        (k.axis('forward','back')+k.axis('zoomIn','zoomOut'))*dt*.82),19,53);
      const distance=a[2]*(portrait?1.31:1),r=distance*Math.cos(a[1]);
      this.aim.set(1,2.45,-2.1);
      c.position.set(this.aim.x+r*Math.sin(a[0]),this.aim.y+distance*Math.sin(a[1]),this.aim.z+r*Math.cos(a[0]));
      c.lookAt(this.aim)
    }else{
      const p=quayPose(t.sample(this.hero,this.pose),lag,this.mobile),rearX=p.x,rearZ=p.z;
      if(Number.isNaN(this.yaw))this.yaw=this.prevYaw=p.yaw;
      if(dt>0){
        const k=12*dt,m=-Math.expm1(-k),turn=p.yaw-this.prevYaw,gap=p.yaw-this.yaw;
        // Exact exponential following of a heading moving linearly over dt.
        this.yaw+=Math.atan2(Math.sin(gap),Math.cos(gap))*m+
          Math.atan2(Math.sin(turn),Math.cos(turn))*(1-m-m/k)
      }
      this.prevYaw=p.yaw;
      this.follow=clamp(this.follow-.003*k.delta.x+
        (k.axis('left','right')+k.axis('lookLeft','lookRight'))*dt*.69,-.52,.52);
      this.high=clamp(this.high+.004*k.delta.y+
        (k.axis('back','forward')+k.axis('lookDown','lookUp'))*dt*.7,-.35,.85);
      // Keep the eye on the carriageway, clear of the lower signal housings.
      const a=this.yaw+this.follow*.65;
      c.position.set(rearX-4.3*Math.sin(a),2.68+this.high,rearZ-4.3*Math.cos(a));
      c.lookAt(rearX+Math.sin(this.yaw)*7.85,.79,rearZ+Math.cos(this.yaw)*7.85)
    }
    c.updateMatrixWorld(true)
  }
  actor(){
    const w=this.walk;return {x:w.feet.x,z:w.feet.z,yaw:w.yaw,pitch:w.pitch}
  }
  restore(data,allowed){
    const a=data.actor;
    this.space.cross(allowed);
    if(!this.walk.teleport({x:a.x,z:a.z},a.yaw,a.pitch)){
      // Saves made before the parking pockets can lie inside a new car.
      if(a.z<8.26||a.z>9.02||!inBay(a.x)||!this.walk.teleport({x:a.x,z:9.21},a.yaw,a.pitch))return false
    }
    this.mode='';this.input.dispose();this.input=null;
    this.set(data.view,data.hero);this.orbit=data.orbit.slice();this.follow=data.follow;this.high=data.high;
    if(data.view==='car'&&data.heading!=null)this.yaw=data.heading;
    return true
  }
  dispose(){this.input.dispose();this.walk.dispose();this.space.world.clear()}
}

const viewNames=['street','walk','car','cockpit'];
const between=(n,a,b)=>Number.isFinite(n)&&n>=a&&n<=b;
function validSave(d){
  if(!d||typeof d!=='object')return false;
  const a=d.actor,f=d.fleet,o=d.orbit,c=d.controls;
  if(!a||!f||!c||!viewNames.includes(d.view)||!Number.isInteger(d.hero)||d.hero<0||d.hero>=count)return false;
  if(!between(a.x,-64,64)||!between(a.z,-10.9,12.34)||!between(a.yaw,-TAU,TAU)||!between(a.pitch,-1.48,1.48))return false;
  if(d.view!=='walk'&&Math.abs(a.z)<7.05)return false;
  if(!Array.isArray(o)||o.length!==3||!between(o[0],-1.27,1.27)||!between(o[1],.19,1.11)||!between(o[2],19,53))return false;
  if(d.heading!=null&&!between(d.heading,-Math.PI,Math.PI))return false;
  const seated=d.view==='cockpit',limit=seated?1.34:.52;
  if(!between(d.follow,-limit,limit)||!between(d.high,seated?-.45:-.35,seated?.31:.85)||!between(d.time,0,Number.MAX_SAFE_INTEGER))return false;
  if(typeof c.rain!=='boolean'||typeof c.evening!=='boolean'||![c.dusk,c.storm,d.film,d.water,d.phase].every(x=>between(x,0,1)))return false;
  if(!Array.isArray(d.cloud)||d.cloud.length!==4||!d.cloud.every(x=>between(x,0,1)))return false;
  if(f.version!==undefined&&!between(f.version,1,4))return false;
  return validTrafficReplay(f,{vehicles:count,hz})&&
    Math.abs(d.time-f.ticks*step-f.lag)<=Math.max(.00001,d.time*1e-8)
}
function two(n){return String(n).padStart(2,'0')}
function hour(t){
  const minutes=Math.round(t*60);return two(Math.floor(minutes/60)%24)+':'+two(minutes%60)
}

// A retained diagnostics handle stays usable after disposal without keeping
// the city builders, meshes, audio and input closures alive.
function controller(stage,live){
  let final;
  const command=name=>(...args)=>live?.[name](...args)??false;
  return {stage,report:()=>live?live.report():final,
    view:command('view'),drive:command('drive'),cruise:command('cruise'),
    signal:command('signal'),weather:command('weather'),
    evening:command('evening'),save:command('save'),
    restore:()=>live?.restore()??Promise.resolve(false),reset:()=>live?.reset()??Promise.resolve(false),
    dispose(){
      if(!live)return;
      const current=live;live=null;
      current.dispose();final=current.report()
    }}
}

async function start(stage,abort){
  const started=performance.now();
  let readyMs=0,openMs=0,api;
  const startup={},stamp=key=>{startup[key]=Math.round(performance.now()-started)};
  const {scene,camera,canvas,renderer}=stage,signal=abort.signal;
  const on=(target,type,fn)=>target.addEventListener(type,fn,{signal});
  const clock=new TimeDomains(),env=climate(stage);
  const {lighting,shadow,controls,wet,reflection}=env;
  const views=stage.own(new Views(stage)),town=harbor(stage,lighting,env.sky);
  terminals(stage,lighting);reflection?.exclude(town.water,env.rain.mesh);
  const blocks=stage.own(new QuayBlocks({scene,seed,lighting,lean}));
  stamp('buildings');
  shadow.cast(blocks.root).cast(town.boat);
  let flow=new Flow();stage.own({dispose:()=>flow.dispose()});
  const cars=stage.own(new QuayCars({scene,traffic:flow.traffic,seed,lighting,lean,sky:env.sky,parked,motion:quayPose}));
  stamp('vehicles');
  const mode=query.get('licht');
  const capacity=lean?1:3;
  const fx=mode==='0'?null:{
    glints:stage.own(new RayReflections({capacity,weight:0,wetOnly:true,composite:'max'})),
    panes:new RayCandidates({items:blocks.emitters,capacity,maxDistance:48}),
    shadows:stage.own(new StreetShadows({capacity})),gain:{value:0},
    scheduler:mode==='1'?null:scheduleLight(stage,{loss:5,floor:30})
  };
  if(fx)fx.vehicles=new VehicleLights(fx.shadows,{maxDistance:32});
  stage.lightControl.focus=stage.own(FocusLight({uniforms:blocks.parlour.material.uniforms.roomPower}));
  function prepareTarget(target=reflection?.target){
    if(!target)return;
    const prev=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(target);
      renderer.compile(scene,camera)
    }finally{renderer.setRenderTarget(prev)}
  }
  $('progress').textContent='Straße und Hafen werden vorbereitet';
  const [groundLayer,people]=await Promise.all([
    pavement(stage,lighting,wet,reflection,signal,fx).then(layer=>{stamp('ground');return layer}),
    createQuayPeople({ground,weather:env.state,lighting,shadow,seed:72,lean,seats:blocks.bistros.seats,
      url:'../actor/actors/adult.glb',signal}).then(p=>{
        if(signal.aborted)p.dispose();else stage.own(p);
        stamp('people');return p
      }),
    // Let the driver prepare the city while the pavement and people load.
    Promise.resolve().then(()=>{
      env.prepare();stamp('environment');
      prepareTarget();renderer.compile(scene,camera);stamp('city')
    })
  ]);
  signal.throwIfAborted();scene.add(people.group);stamp('assets');
  const cabin=mountCabin(stage,env,cars,people);
  const personFrame={camera,time:0,weather:env.state,height:ground,evening:0,signal:'green'};
  const sound=$('sound'),audio=stage.own(new QuaySound());
  const audioFrame={camera,walk:views.walk,people,weather:env.state,mode:'street',hero:0,
    traffic:flow.traffic,evening:0,signal:'green',time:0,exposure:0,puddles:0};
  stage.onActivity=active=>{if(!active)cabin.syncSound(null);audio.pause(!active)};
  const pan=$('views'),buttons=[...pan.querySelectorAll('button')],details=$('details');
  const fine=matchMedia('(pointer: fine)').matches;
  const labels={green:'grün',amber:'gelb',red:'rot'};
  let uiTime=0,display='',toastTimer,restoring=false,job,disposed=false,saved=null,lastReport=null;
  let automatic=true,remote=null,running=false,priming=false;
  function showPilot(){
    $('cruise').setAttribute('aria-pressed',String(automatic));
    $('cruise').title=automatic?'Selbst fahren, Taste C':'Automatisch fahren, Taste C'
  }
  function cruise(on=true){
    if(views.mode!=='cockpit'||restoring||disposed||typeof on!=='boolean')return false;
    remote=null;automatic=on;showPilot();
    flow.drive(views.hero,on?null:0,0);return true
  }
  function drive(pedal,turn=0){
    if(views.mode!=='cockpit'||restoring||disposed||!between(pedal,-1,1)||!between(turn,-1,1))return false;
    if(automatic){automatic=false;showPilot()}
    remote={pedal,turn};return flow.drive(views.hero,pedal,turn)
  }
  function sampleDrive(k){
    const pedal=clamp(k.axis('back','forward')+k.axis('zoomIn','zoomOut')-k.value('jump'),-1,1);
    const turn=k.axis('left','right');
    if(remote&&!(turn||pedal))return;
    if(remote)remote=null;
    if(automatic&&Math.abs(pedal)>.07){automatic=false;showPilot()}
    flow.drive(views.hero,automatic?null:pedal,turn)
  }
  function stepOut(){
    const p=flow.traffic.sample(views.hero,marker);
    const x=clamp(p.x+2.25*p.dx,-61,61);
    const south=p.z>=0;
    views.walk.teleport({x,z:south?9.47:-8.67},south?-1.026:Math.PI-1.026,-.058)
  }
  function notify(message){
    clearTimeout(toastTimer);$('toast').textContent=message;
    toastTimer=setTimeout(()=>{$('toast').textContent=''},2600)
  }
  function capture(){
    return {view:views.mode,actor:views.actor(),hero:views.hero,orbit:views.orbit.slice(),
      follow:views.follow,high:views.high,heading:views.mode==='car'&&Number.isFinite(views.yaw)?Math.atan2(Math.sin(views.yaw),Math.cos(views.yaw)):null,time:clock.world.time,controls:{...controls},
      film:wet.film,water:wet.water,cloud:env.sky.offset.toArray(),phase:env.rain.phase,fleet:flow.snapshot()}
  }
  const initial=capture(),world=new WorldState({key:'astra.quay.v1',initial,validate:validSave});
  function refreshSave(){
    const loaded=world.load();
    if(loaded==='loaded')saved=world.value;else saved=null;
    $('restore').disabled=!saved;return !!saved
  }
  refreshSave();
  function save(){
    if(restoring||disposed)return false;
    const data=capture();world.change(d=>Object.assign(d,data));
    const status=world.save();
    if(status==='saved'){
      saved=world.value;$('restore').disabled=false;
      notify('Spielstand auf diesem Gerät gespeichert');return true
    }
    notify(status==='quota'?'Lokaler Speicher ist voll':status==='conflict'?
      'Der gespeicherte Stand hat sich geändert. Bitte neu laden.':'Lokaler Speicher ist nicht verfügbar');
    return false
  }
  async function restore(data){
    if(disposed||restoring)return false;
    if(!data&&!refreshSave()){notify('Kein gültiger Spielstand gefunden');return false}
    const snapshot=data||saved,candidate=new Flow(snapshot.fleet.version??1),release=stage.hold();
    restoring=true;job=new AbortController();views.input.pause();canvas.setAttribute('aria-busy','true');
    const timer=setTimeout(()=>{$('cancel').hidden=false},320);
    try{
      if(!await candidate.replay(snapshot.fleet,job.signal))throw Error('Abweichender Verkehr');
      job.signal.throwIfAborted();
      if(!views.restore(snapshot,candidate.signal==='red'))throw Error('Ungültiger Standort');
      const old=flow;flow=candidate;cars.traffic=flow.traffic;old.dispose();
      clock.reset();
      clock.world.reset(snapshot.time);clock.environment.reset(snapshot.time);clock.camera.reset(snapshot.time);
      Object.assign(controls,snapshot.controls);
      wet.set(snapshot.film,snapshot.water);env.sky.offset.fromArray(snapshot.cloud);
      env.rain.phase=snapshot.phase;env.invalidate();cabin.reset();
      running=false;remote=null;automatic=candidate.orders.at(-1)?.[2]==null;
      display='';uiTime=0;
      stage.draw(0);reflect();
      notify(data?'Anfangszustand geladen':'Spielstand geladen');
      return true
    }catch(error){
      if(!disposed){
        views.space.cross(flow.signal==='red');
        notify(job.signal.aborted?'Laden abgebrochen':'Spielstand konnte nicht geladen werden')
      }
      return false
    }finally{
      clearTimeout(timer);$('cancel').hidden=true;job=null;
      if(candidate!==flow)candidate.dispose();
      restoring=false;canvas.removeAttribute('aria-busy');
      if(!disposed){views.input.pause(false);release()}
    }
  }
  function reflect(){
    for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.view===views.mode));
    $('signal').setAttribute('aria-pressed',String(flow.wanted));
    $('signal').title=flow.wanted?'Autos freigeben, Taste G':'Autos anhalten, Taste G';
    $('rain').setAttribute('aria-pressed',String(controls.rain));
    $('evening').setAttribute('aria-pressed',String(controls.evening));
    document.body.dataset.signal=display=flow.signal;
    $('color').textContent=labels[display];
    const mode=document.body.dataset.view=views.mode;
    $('vehicle').hidden=mode!=='car'&&mode!=='cockpit';$('cruise').hidden=mode!=='cockpit';
    $('footing').hidden=fine||mode!=='walk';
    $('run').setAttribute('aria-pressed',String(running));
    showPilot();
    $('hint').textContent=mode==='street'?'Ziehen zum Drehen · Auto antippen zum Mitfahren':
      mode==='car'?'Ziehen zum Umsehen · Cockpit zum Fahren':
      mode==='cockpit'?(fine?'W/S Gas und Bremse · A/D Spur wechseln · E aussteigen · Ziehen zum Umsehen':
        'Links fahren und lenken · Rechts umsehen · Tippen zentriert'):
      (fine?'WASD gehen · Umschalt laufen · Leertaste springen · E einsteigen':'Links gehen · Rechts umsehen')+
      (display==='red'?' · Übergang frei':display==='amber'?' · Autos bremsen':' · Ampel für Fußgänger')
  }
  function view(mode,id){
    if(!viewNames.includes(mode)||disposed||restoring)return false;
    if(mode===views.mode&&(id===undefined||id===views.hero))return true;
    if((mode==='car'||mode==='cockpit')&&id===undefined)id=views.choose(flow.traffic,mode==='cockpit');
    if(id!==undefined&&(!Number.isInteger(id)||id<0||id>=count))return false;
    if(views.mode==='cockpit'){
      flow.drive();if(mode==='walk')stepOut()
    }
    automatic=true;running=false;remote=null;cabin.syncSound(null);cabin.reset();
    views.set(mode,id);env.invalidate();uiTime=0;reflect();
    canvas.focus({preventScroll:true});return true
  }
  function changeSignal(red){
    if(disposed||restoring)return false;
    if(!red&&views.inRoad){
      notify('Bitte zuerst den Gehweg erreichen');return false
    }
    flow.request(!!red);reflect();return true
  }
  function weather(which){
    if(disposed||restoring||!['rain','sun'].includes(which))return false;
    controls.rain=which==='rain';reflect();return true
  }
  function evening(value){
    if(disposed||restoring)return false;
    controls.evening=!!value;reflect();return true
  }
  function report(){
    if(disposed)return lastReport;
    return {frame:stage.frame,render:stage.report(),lean,readyMs,openMs,startup:{...startup},
      view:views.mode,hero:views.hero,actor:views.actor(),
      time:clock.world.time,hour:env.state.hour,signal:flow.signal,redRequested:flow.wanted,rain:controls.rain,
      evening:controls.evening,shower:env.state.rain,film:wet.film,puddles:wet.water,dusk:controls.dusk,
      traffic:flow.read(),people:people.report(),cars:cars.report(),audio:audio.report(),
      cockpit:{...cabin.report(),automatic,commands:flow.orders.length,changing:flow.traffic.merge?.id===views.hero,
        lane:flow.traffic.sample(views.hero,marker).lane},
      district:{trees:blocks.treeCount,seats:blocks.bistros.seats.length,lights:blocks.bistros.lights.length},
      maps:groundLayer.library.report(),
      reflections:reflection?.count||0,riverReflections:town.mirror?.count||0,
      rayLights:fx?{mode:fx.scheduler?'auto':'full',shadows:fx.gain.value,glints:fx.glints.weight,
        capacity,budget:fx.scheduler?.report()??null}:null,
      shadows:shadow.count,restoring,disposed,
      saved:saved?{time:saved.time,view:saved.view,actor:saved.actor,hero:saved.hero,
        ticks:saved.fleet.ticks,hash:saved.fleet.hash,red:!!(saved.fleet.changes.length%2)}:null}
  }

  function telemetry(){
    const r=stage.report(),p=env.state;
    const time=hour(p.hour);
    if($('clock').textContent!==time)$('clock').textContent=time;
    $('fps').textContent=r.fps>0?Math.round(r.fps):'··';
    if(views.mode==='car'||views.mode==='cockpit'){
      const c=flow.traffic.sample(views.hero,marker);
      $('speed').textContent='Wagen '+two(views.hero+1)+' · '+Math.round(c.speed*3.6)+' km/h'
    }
    if(!details.hidden){
      const car=flow.read(),crowd=people.report();
      const ms=d=>d?d.mean.toFixed(1)+' ms':'k. A.';
      details.textContent=[
        r.width+' × '+r.height+'   '+(lean?'Sparmodus':'Standard'),
        'CPU '+ms(r.cpu)+'   GPU '+ms(r.gpu),
        r.draws+' Aufrufe · '+Math.round(r.triangles/1000)+'k Dreiecke',
        crowd.active+' / '+crowd.population+' Personen sichtbar',
        car.vehicles+' unterwegs · '+car.stopped+' warten · '+parked.length+' parken',
        'Fahrbahn '+Math.round(wet.film*100)+' % nass'
      ].join('\n')
    }
  }
  function frame(dt){
    clock.advance(dt);
    const time=clock.world.time;
    if(views.mode==='walk'&&running)views.input.set('ShiftLeft',1);
    const k=views.input.frame(),pick=views.pick(k.pointer.tap,cars);
    if(pick>=64)notify('Dieser Wagen parkt. Zum Mitfahren ein Auto auf der Straße wählen.');
    else if(pick>=0)view(views.mode==='walk'?'cockpit':'car',pick);
    if(dt&&views.mode==='cockpit')sampleDrive(views.input);
    const lag=flow.advance(clock.world.delta);
    const eveningLight=env.advance(clock.environment.delta,clock.environment.time);
    views.space.cross(flow.signal==='red');
    views.update(clock.camera.delta,flow.traffic,lag);
    cars.hero=views.hero;cars.signal=flow.signal;cars.time=time;
    const rear=cabin.update(views,dt,time,lag,eveningLight,flow.signal,priming);
    flow.traffic.view(camera.position);
    if(fx){
      const level=fx.scheduler?.weight??1;
      const gain=level*eveningLight;
      fx.gain.value=gain;
      cars.streetLights=gain>0?fx.vehicles:null;
      fx.glints.weight=gain*smooth(.06,.68,wet.film)*2**stage.lightControl.focus.ev;
      if(fx.glints.weight>0)fx.panes.update(dt,camera,level,fx.glints,dt===0)
    }
    cars.update(dt,camera,eveningLight,lag,rear);
    blocks.update(dt,camera,eveningLight,flow.signal,env.state.hour,time,env.state);
    town.update(time,env.state,eveningLight);
    personFrame.time=time;personFrame.signal=flow.signal;personFrame.evening=eveningLight;
    people.update(dt,personFrame);
    if(audio.running&&!audio.muted){
      audioFrame.mode=views.mode==='cockpit'?'car':views.mode;audioFrame.hero=views.hero;audioFrame.traffic=flow.traffic;
      audioFrame.time=time;audioFrame.signal=flow.signal;audioFrame.evening=eveningLight;
      audioFrame.exposure=exposure(camera.position.x,camera.position.z);audioFrame.puddles=wet.water;
      audio.update(dt,audioFrame);cabin.syncSound(audio.mix)
    }
    groundLayer.red.value=flow.signal==='red'?1:flow.signal==='amber'?.5:0;
    town.boat.position.y=waterY+.042*Math.sin(time*1.12);
    town.boat.rotation.x=.014*Math.sin(time*1.21+.53);
    town.boat.rotation.z=.005*Math.cos(time*.97);
    if(display!==flow.signal)reflect();
    if(time>=uiTime){telemetry();uiTime=time+.35}
  }
  function dispose(){
    if(disposed)return;
    lastReport={...report(),disposed:true};disposed=true;
    clearTimeout(toastTimer);job?.abort();abort.abort();stage.dispose();
    lastReport.audio=audio.report();stage.onActivity=stage.onContext=stage.step=null;
    scene.clear();scene.environment=null;scene.fog=null
  }
  const action={
    Digit1:()=>view('street'),Digit2:()=>view('walk'),Digit3:()=>view('car'),
    Digit4:()=>view('cockpit'),KeyC:()=>cruise(!automatic),KeyE:()=>view(views.mode==='cockpit'?'walk':'cockpit'),
    KeyG:()=>changeSignal(!flow.wanted),KeyT:()=>evening(!controls.evening),
    KeyR:()=>weather(controls.rain?'sun':'rain')
  };
  on(document,'keydown',e=>{
    if(e.repeat||e.isComposing||e.defaultPrevented||e.metaKey||e.altKey||e.ctrlKey||
      e.target?.matches('input,textarea,[contenteditable=true]'))return;
    if(job&&e.code==='Escape'){e.preventDefault();job.abort();return}
    if(Object.hasOwn(action,e.code)){e.preventDefault();action[e.code]()}
  });
  on($('cancel'),'click',()=>job?.abort());
  on(sound,'click',async()=>{
    if(restoring||disposed||sound.disabled)return;
    if(audio.running&&!audio.muted){cabin.syncSound(null);audio.mute()}
    else{
      sound.disabled=true;
      const ok=await audio.enable();
      if(disposed)return;
      sound.disabled=false;
      if(!ok){notify('Ton ist auf diesem Gerät nicht verfügbar');return}
    }
    const enabled=audio.running&&!audio.muted;
    sound.setAttribute('aria-pressed',String(enabled));
    sound.title=enabled?'Hafengeräusche ausschalten':'Hafengeräusche einschalten'
  });
  // Keep the walk keys live when a mouse toggles the lights mid-stride.
  on(document,'pointerdown',e=>{
    if(e.pointerType==='mouse'&&document.activeElement===canvas&&e.target.closest?.('button'))e.preventDefault()
  });
  for(const button of buttons)on(button,'click',()=>view(button.dataset.view));
  on($('cruise'),'click',()=>{action.KeyC();canvas.focus({preventScroll:true})});
  on($('run'),'click',()=>{
    running=!running;$('run').setAttribute('aria-pressed',String(running));
    canvas.focus({preventScroll:true});views.input.set('ShiftLeft',+running)
  });
  on($('jump'),'click',()=>{canvas.focus({preventScroll:true});views.input.pulse('Space')});
  on($('signal'),'click',action.KeyG);
  on($('rain'),'click',action.KeyR);
  on($('evening'),'click',action.KeyT);
  on($('save'),'click',save);on($('restore'),'click',()=>restore());
  on($('metrics'),'click',()=>{
    details.hidden=!details.hidden;$('metrics').setAttribute('aria-pressed',String(!details.hidden));telemetry()
  });
  $('full').hidden=!document.fullscreenEnabled;
  on($('full'),'click',async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen()
    }catch{notify('Vollbild ist nicht verfügbar')}
  });
  on(document,'fullscreenchange',()=>$('full').setAttribute('aria-pressed',String(!!document.fullscreenElement)));
  on(window,'pagehide',e=>{
    if(e.persisted){stage.pause();views.input.pause()}else if(api)api.dispose();else dispose()
  });
  on(window,'pageshow',e=>{
    if(e.persisted&&!disposed){views.input.pause(false);stage.pause(false)}
  });
  stage.onContext=lost=>{
    cabin.reset();if(!lost){env.prepare();env.invalidate();town.mirror?.invalidate()}
  };
  stage.step=frame;stage.use(()=>{
    env.render(clock.world.time);town.render(clock.world.time,camera);cabin.render(clock.world.time)
  });
  // Offscreen reflections compile variants with a different output transform.
  // Exercise wet and dry passes behind the loading screen, without advancing
  // simulation time, before the first interaction can trigger those variants.
  controls.storm=controls.dusk=1;wet.set(1,1);frame(0);
  $('progress').textContent='Licht und Verkehr werden eingerichtet';
  // Lean has no planar reflection pass. Compile its offscreen variants
  // here as well, or the first shoulder check stalls on the shader driver.
  prepareTarget(reflection?.target??cabin.target);stamp('target');scene.add(cabin.root);
  await stage.warmup();signal.throwIfAborted();stamp('compiled');
  stage.draw(0);
  if(town.mirror){
    const look=camera.clone();look.position.set(home.x,1.77,home.z);look.lookAt(4,1,17.4);look.updateMatrixWorld(true);
    town.render(0,look)
  }
  // Bind glass, gauges and the rear target once behind the loading screen.
  // Some drivers defer offscreen setup until the first actual draw even
  // with precompiled materials. Afterwards the mirror sleeps out of view.
  const firstView=query.get('view');
  if(firstView!=='cockpit'||camera.aspect<1){
    const mode=views.mode;priming=true;views.mode='cockpit';
    try{stage.draw(0)}finally{
      views.mode=mode;priming=false;cabin.clearGlass();cabin.reset()
    }
  }
  if(viewNames.includes(firstView)){
    const id=Number(query.get('car'));
    view(firstView,query.has('car')&&Number.isInteger(id)&&id>=0&&id<count?id:undefined)
  }
  controls.storm=+(controls.rain=query.get('rain')==='1');
  controls.dusk=+(controls.evening=query.get('evening')==='1');
  wet.set(controls.storm,controls.storm);env.invalidate();display='';uiTime=0;
  stage.draw(0);stamp('drawn');
  await settled(renderer,{signal});signal.throwIfAborted();stamp('ready');
  if(query.has('regie')){
    const {directScene}=await import('../engine/light-director.js');
    signal.throwIfAborted();
    stage.direction=directScene(stage,{intent:controls.evening?'practical':'natural',
      steps:3,subject:views.mode==='street'?[.16,.22,.52,.36]:null,beforeDraw:()=>env.invalidate()})
  }
  stage.stats.reset();$('loading').hidden=true;
  openMs=performance.now();readyMs=openMs-started;
  api=window.quay=controller(stage,{report,view,drive,cruise,signal:changeSignal,weather,evening,save,
    restore:()=>restore(),reset:()=>restore(initial),dispose});
  stage.start()
}

async function boot(){
  const abort=new AbortController();let stage;
  try{
    const scale=clamp(devicePixelRatio||1,1,1.5);
    stage=new Stage({canvas:$('scene'),camera:new T.PerspectiveCamera(47,1,.075,470),
      adaptive:true,minFps:30,measure:true,antialias:!lean,scale,maxScale:scale,
      maxPixels:(lean?895000:2304000)/(scale*scale)});
    stage.renderer.info.autoReset=false;
    await start(stage,abort)
  }catch(error){
    if(abort.signal.aborted)return;
    abort.abort();stage?.dispose();
    $('progress').textContent='Der Westhafen konnte nicht geladen werden. Bitte WebGL 2 und die lokalen Dateien prüfen.';
    $('loading').querySelector('a').hidden=false;
    console.error(error)
  }
}
export {Flow as QuayFlow,pathFor as quayPath,parked as quayParking,validSave as validQuaySave};
if(typeof document!=='undefined')boot();
