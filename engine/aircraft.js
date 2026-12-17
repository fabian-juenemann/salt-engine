// Game dynamics of a generic civilian single-engine low-wing aeroplane.
// SI, +Y up, +Z forward, +X left. Local angular rates are about X, Y, Z.
// See docs/aircraft.md for model assumptions, controls and references.
import {TAU,clamp,damp,lerp,smooth} from './math.js';
import {FixedStep} from './time.js';
import {RoadSurface,roadContact} from './road-surface.js';

const HZ=120,ELEVATOR=-Math.expm1(-12/HZ),RUDDER=-Math.expm1(-11/HZ),AILERON=-Math.expm1(-14/HZ);
const G=9.80665, DEG=Math.PI/180, SPAN=11, AREA=15, CHORD=AREA/SPAN;
const INDUCED=1/(Math.PI*SPAN*SPAN/AREA*.81), DISC=Math.PI*.94*.94;
const CG=1.04,DROOP=.105,TRAVEL=DROOP+.125, EMPTY=Object.freeze({});
const GEAR=[
  ['nose',0,1.81,.21,.36/2.17],
  ['left',1.42,-.36,.255,.905/2.17],
  ['right',-1.42,-.36,.255,.905/2.17]
];
// Contact probes, in body axes. The propeller is represented by its swept disc.
const HULL=[
  ['body',0,.02,0,.54],['body',0,.01,1.32,.46],['body',0,.04,-1.34,.4],
  ['tail',0,.11,-3.15,.29],['tail',0,.14,-4.98,.32],['tail',0,1.44,-4.75,.21],
  ['propeller',0,.12,2.52,.18],
  ['propeller',0,-.72,2.52,.1],['propeller',0,.96,2.52,.1],
  ['propeller',.84,.12,2.52,.1],['propeller',-.84,.12,2.52,.1],
  ['leftWing',2.8,-.1,-.32,.19],['leftWing',5.3,.11,-.48,.2],
  ['rightWing',-2.8,-.1,-.32,.19],['rightWing',-5.3,.11,-.48,.2]
];
// Close the gaps between wing probes for narrow obstacles. A flat runway
// only needs the original contact points, and distant boxes never reach this loop.
const BOX_HULL=HULL.slice();
for(let i=1;i<=12;i++){
  const x=i*.42;
  BOX_HULL.push(['leftWing',x,-.32+.076*x,-.18-.05*x,.235],['rightWing',-x,-.32+.076*x,-.18-.05*x,.235])
}
for(let i=-9;i<=4;i++)BOX_HULL.push([i< -5?'tail':'body',0,.08,i*.5,.31]);
function number(x,label,lo=-1e9,hi=1e9){
  if(!Number.isFinite(x)||x<lo||x>hi)throw RangeError('Invalid aircraft '+label);
  return x
}
const input=(x,key,lo=0)=>clamp(number(x,key),lo,1);
// Ignore residual stick noise only for parking. Active controls keep their full resolution.
const moving=c=>c.throttle>=.002||Math.abs(c.roll)>.006||Math.abs(c.pitch)>.006||Math.abs(c.yaw)>.006;
const density=h=>1.225*(1-2.25577e-5*clamp(h,-500,11000))**4.25588*Math.exp(-clamp(h-11000,0,39000)/6340);
const vector=()=>({x:0,y:0,z:0});
function set(v,x,y,z){v.x=x;v.y=y;v.z=z;return v}
function dot(v,x,y,z){return v.x*x+v.y*y+v.z*z}
function mag(x,y,z){return Math.sqrt(x*x+y*y+z*z)}
function basis(){return {l:vector(),u:vector(),f:vector()}}
function axes(b,s){
  const x=s.qx,y=s.qy,z=s.qz,w=s.qw;
  set(b.l,1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y));
  set(b.u,2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x));
  set(b.f,2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y))
}
function offset(b,x,y,z,out){
  return set(out,x*b.l.x+y*b.u.x+z*b.f.x,x*b.l.y+y*b.u.y+z*b.f.y,x*b.l.z+y*b.u.z+z*b.f.z)
}
function angles(s){
  const x=s.qx,y=s.qy,z=s.qz,w=s.qw,a=2*(w*x-z*y);
  s.pitch=Math.asin(clamp(a,-1,1));
  if(Math.abs(a)<.9999999){
    s.yaw=Math.atan2(2*(x*z+w*y),1-2*(x*x+y*y));
    s.roll=Math.atan2(2*(x*y+w*z),1-2*(x*x+z*z))
  }else{
    s.yaw=Math.atan2(2*(w*y-x*z),1-2*(y*y+z*z));s.roll=0
  }
}
function rotation(s,yaw,pitch,roll){
  const x=Math.sin(pitch*.5),y=Math.sin(yaw*.5),z=Math.sin(roll*.5);
  const a=Math.cos(pitch*.5),b=Math.cos(yaw*.5),c=Math.cos(roll*.5);
  s.qx=x*b*c+a*y*z;s.qy=a*y*c-x*b*z;s.qz=a*b*z-x*y*c;s.qw=a*b*c+x*y*z;
  angles(s)
}
function normalize(s,x,y,z,w){
  const k=1/Math.sqrt(x*x+y*y+z*z+w*w);
  s.qx=x*k;s.qy=y*k;s.qz=z*k;s.qw=w*k
}
function rotate(s,dt){
  const x=s.qx,y=s.qy,z=s.qz,w=s.qw,a=s.pitchRate*dt*.5,b=s.yawRate*dt*.5,c=s.rollRate*dt*.5;
  normalize(s,x+w*a+y*c-z*b,y+w*b+z*a-x*c,z+w*c+x*b-y*a,w-x*a-y*b-z*c);
  angles(s)
}

function wheel(){
  return {x:0,y:0,z:0,load:0,compression:0,steer:0,spin:0,omega:0,grounded:false,
    material:'asphalt',wetness:0,water:0,grip:1,roughness:.08,height:0}
}
function state(){
  return {x:0,y:0,z:0,qx:0,qy:0,qz:0,qw:1,yaw:0,pitch:0,roll:0,
    yawRate:0,pitchRate:0,rollRate:0,vx:0,vy:0,vz:0,
    speed:0,groundSpeed:0,airspeed:0,verticalSpeed:0,altitude:0,height:0,agl:0,
    windX:0,windY:0,windZ:0,alpha:0,beta:0,stall:0,stalled:false,loadFactor:0,
    lift:0,drag:0,thrust:0,grounded:false,contacts:0,throttle:0,brake:0,flaps:0,trim:0,
    rpm:0,propeller:0,aileron:0,elevator:0,rudder:0,flap:0,time:0,distance:0,
    wheels:[wheel(),wheel(),wheel()]}
}
// Static property access avoids boxing every numeric channel on V8.
function copy(out,s){mix(out,s,s,0)}
function mix(out,a,b,t){
  out.x=lerp(a.x,b.x,t);out.y=lerp(a.y,b.y,t);
  out.z=lerp(a.z,b.z,t);out.yawRate=lerp(a.yawRate,b.yawRate,t);
  out.pitchRate=lerp(a.pitchRate,b.pitchRate,t);out.rollRate=lerp(a.rollRate,b.rollRate,t);
  out.vx=lerp(a.vx,b.vx,t);out.vy=lerp(a.vy,b.vy,t);
  out.vz=lerp(a.vz,b.vz,t);out.speed=lerp(a.speed,b.speed,t);
  out.groundSpeed=lerp(a.groundSpeed,b.groundSpeed,t);out.airspeed=lerp(a.airspeed,b.airspeed,t);
  out.verticalSpeed=lerp(a.verticalSpeed,b.verticalSpeed,t);out.altitude=lerp(a.altitude,b.altitude,t);
  out.height=lerp(a.height,b.height,t);out.agl=lerp(a.agl,b.agl,t);
  out.windX=lerp(a.windX,b.windX,t);out.windY=lerp(a.windY,b.windY,t);
  out.windZ=lerp(a.windZ,b.windZ,t);out.alpha=lerp(a.alpha,b.alpha,t);
  out.beta=lerp(a.beta,b.beta,t);out.stall=lerp(a.stall,b.stall,t);
  out.loadFactor=lerp(a.loadFactor,b.loadFactor,t);out.lift=lerp(a.lift,b.lift,t);
  out.drag=lerp(a.drag,b.drag,t);out.thrust=lerp(a.thrust,b.thrust,t);
  out.throttle=lerp(a.throttle,b.throttle,t);out.brake=lerp(a.brake,b.brake,t);
  out.flaps=lerp(a.flaps,b.flaps,t);out.trim=lerp(a.trim,b.trim,t);
  out.rpm=lerp(a.rpm,b.rpm,t);out.propeller=lerp(a.propeller,b.propeller,t);
  out.aileron=lerp(a.aileron,b.aileron,t);out.elevator=lerp(a.elevator,b.elevator,t);
  out.rudder=lerp(a.rudder,b.rudder,t);out.flap=lerp(a.flap,b.flap,t);
  out.time=lerp(a.time,b.time,t);out.distance=lerp(a.distance,b.distance,t);
  out.contacts=b.contacts;out.grounded=b.grounded;out.stalled=b.stalled;
  if(a===b){
    out.qx=a.qx;out.qy=a.qy;out.qz=a.qz;out.qw=a.qw;
    out.pitch=a.pitch;out.yaw=a.yaw;out.roll=a.roll
  }else{
    // Hemisphere-corrected normalized interpolation over a single 1/120 s tick.
    const k=a.qx*b.qx+a.qy*b.qy+a.qz*b.qz+a.qw*b.qw<0?-t:t,j=1-t;
    normalize(out,a.qx*j+b.qx*k,a.qy*j+b.qy*k,a.qz*j+b.qz*k,a.qw*j+b.qw*k);
    angles(out);
    if(Math.abs(b.alpha-a.alpha)>Math.PI)out.alpha=b.alpha
  }
  out.wheels??=[];
  for(let i=0;i<3;i++){
    const v=a.wheels[i],w=b.wheels[i],u=out.wheels[i]??=wheel();
    u.x=lerp(v.x,w.x,t);u.y=lerp(v.y,w.y,t);
    u.z=lerp(v.z,w.z,t);u.load=lerp(v.load,w.load,t);
    u.compression=lerp(v.compression,w.compression,t);u.steer=lerp(v.steer,w.steer,t);
    u.spin=lerp(v.spin,w.spin,t);u.omega=lerp(v.omega,w.omega,t);
    u.wetness=lerp(v.wetness,w.wetness,t);u.water=lerp(v.water,w.water,t);
    u.grip=lerp(v.grip,w.grip,t);u.roughness=lerp(v.roughness,w.roughness,t);
    u.height=lerp(v.height,w.height,t);
    u.material=w.material;u.grounded=w.grounded
  }
  return out
}
function box(o){
  if(o.id!==undefined&&typeof o.id!=='string'&&!Number.isFinite(o.id))throw TypeError('Invalid aircraft obstacle id');
  const x=number(o.x,'obstacle.x'),y=number(o.y,'obstacle.y'),z=number(o.z,'obstacle.z');
  const w=number(o.width,'obstacle.width',.001)*.5,h=number(o.height,'obstacle.height',.001)*.5;
  const d=number(o.depth,'obstacle.depth',.001)*.5;
  return {x0:x-w,x1:x+w,y0:y-h,y1:y+h,z0:z-d,z1:z+d,id:o.id}
}
const levelAlpha=(weight,qArea,flaps)=>clamp((weight/Math.max(1,qArea)-.265-.55*flaps)/4.85,-.09,.205);

export class Aircraft{
  constructor({mass=1050,power=140000,ground=0,wind=[0,0,0],assist=true,hardLanding=3.2,
    obstacles=[],onImpact}={}){
    this.mass=number(mass,'mass',800,1400);
    this.power=number(power,'power',90000,190000);
    this.hardLanding=number(hardLanding,'hardLanding',1.5,8);
    if(typeof assist!=='boolean'||(onImpact!=null&&typeof onImpact!=='function'))throw TypeError('Invalid aircraft options');
    if(typeof ground!=='number'&&typeof ground!=='function'&&typeof ground?.sample!=='function')throw TypeError('Invalid aircraft ground');
    if(!Array.isArray(obstacles))throw TypeError('Expected aircraft obstacle boxes');
    this.ground=ground;this.wind=wind;this.assist=assist;this.onImpact=onImpact;
    this._boxes=obstacles.map(box);this._impact={};
    this.clock=new FixedStep({hz:HZ,maxSteps:12});
    this._previous=state();this.state=state();this.wheels=this.state.wheels;
    this._input={};this._axes=basis();this._past=basis();
    this._surface=roadContact();this._wind=vector();this._offset=vector();this._last=vector();
    this._air=vector();this._force=vector();this._torque=vector();this._omega=vector();
    this._ix=mass*1.53;this._iy=mass*2.35;this._iz=mass*1.07;
    this._tick=(dt,time)=>this._step(dt,time);
    this.reset()
  }
  _land(x,z){
    const g=this.ground,o=this._surface;
    if(g instanceof RoadSurface)return g.sample(x,z,o);
    o.height=o.dx=o.dz=0;
    if(typeof g==='number'){
      o.height=number(g,'ground');
      return o
    }
    o.material='asphalt';o.wetness=o.water=0;
    o.grip=o.side=o.rolling=o.roughness=undefined;
    const a=(typeof g==='function'?g(x,z,o):g.sample(x,z,o))??o;
    if(typeof a==='number')o.height=a;
    else if(a!==o)Object.assign(o,a);
    number(o.height,'ground height');number(o.dx,'ground gradient');number(o.dz,'ground gradient');
    if(o.grip==null||o.side==null||o.rolling==null||o.roughness==null){
      const grip=o.grip,side=o.side,rolling=o.rolling,roughness=o.roughness;
      roadContact(o.material,o.wetness,o,o.water);
      o.grip=grip??o.grip;o.side=side??o.side;o.rolling=rolling??o.rolling;o.roughness=roughness??o.roughness
    }
    number(o.grip,'ground grip',0,5);number(o.rolling,'rolling resistance',0,2);number(o.side,'lateral grip',0,5);
    number(o.wetness,'wetness',0,1);number(o.water,'water',0);number(o.roughness,'roughness',0,1);
    return o
  }
  _weather(t,s=this.state){
    const w=this.wind,out=this._wind;
    const a=typeof w==='function'?w(s.x,s.y,s.z,t,set(out,0,0,0))??out:w;
    if(!a)throw TypeError('Invalid aircraft wind');
    const x=number(a.x??a[0],'wind.x',-250,250),y=number(a.y??a[1],'wind.y',-250,250);
    const z=number(a.z??a[2],'wind.z',-250,250);
    s.windX=x;s.windY=y;s.windZ=z
  }
  reset({x=0,y,z=0,yaw=0,pitch,roll,speed=0,vx,vy=0,vz,pitchRate=0,yawRate=0,rollRate=0,
    throttle=0,flaps=0,trim=0,brake=0}={}){
    let s=state();
    const c=this._input,ground=this._land(number(x,'x'),number(z,'z'));
    number(speed,'speed',-200,200);number(yaw,'yaw');
    const slope=ground.dx*Math.sin(yaw)+ground.dz*Math.cos(yaw);
    const cross=ground.dx*Math.cos(yaw)-ground.dz*Math.sin(yaw);
    const normalY=1/Math.sqrt(1+slope*slope+cross*cross);
    const altitude=number(y??ground.height+CG/normalY,'y');
    const onGround=altitude-ground.height<=CG/normalY+.02;
    s.x=x;s.y=altitude;s.z=z;s.height=ground.height;s.agl=s.y-s.height;
    s.vx=number(vx??speed*Math.sin(yaw),'vx',-300,300);
    s.vy=number(vy,'vy',-300,300);s.vz=number(vz??speed*Math.cos(yaw),'vz',-300,300);
    s.pitchRate=number(pitchRate,'pitchRate',-8,8);s.yawRate=number(yawRate,'yawRate',-8,8);
    s.rollRate=number(rollRate,'rollRate',-8,8);
    s.throttle=input(throttle,'throttle');s.brake=input(brake,'brake');
    s.trim=input(trim,'trim',-1);s.flaps=input(flaps,'flaps');s.flap=-.55*s.flaps;
    this._weather(0,s);
    const along=(s.vx-s.windX)*Math.sin(yaw)+(s.vz-s.windZ)*Math.cos(yaw),up=s.vy-s.windY;
    const level=levelAlpha(this.mass*G,.5*density(s.y)*AREA*(along*along+up*up),s.flaps);
    const initial=onGround?-Math.atan(slope):-level-Math.atan2(up,Math.max(1,along));
    rotation(s,yaw,number(pitch??initial,'pitch'),number(roll??(onGround?Math.asin(cross*normalY):0),'roll'));
    this.clock.reset();copy(this.state,s);s=this.state;
    c.throttle=s.throttle;c.brake=s.brake;c.trim=s.trim;c.flaps=s.flaps;
    c.pitch=c.roll=c.yaw=0;c.assist=this.assist;
    axes(this._axes,s);
    this._quiet=0;this._lastTouch=this._lastHull=-10;this._airTime=onGround?0:1;
    this.sleeping=false;
    this._telemetry();
    s.grounded=onGround;this._aero(0);this._gear(0);
    for(let i=0;i<3;i++)s.wheels[i].omega=s.wheels[i].grounded?s.speed/GEAR[i][3]:0;
    s.rpm=760+1840*Math.sqrt(s.throttle);
    if(s.grounded&&s.contacts===3&&!s.throttle&&!s.groundSpeed&&!s.vy&&!s.pitchRate&&!s.rollRate&&!s.yawRate&&
       normalY>.99999&&s.airspeed<6&&Math.abs(s.pitch)<.005&&Math.abs(s.roll)<.005&&Math.abs(s.agl-CG)<.001){
      this.sleeping=true;s.rpm=0
    }
    copy(this._previous,s);
    return this
  }
  _telemetry(){
    const s=this.state,b=this._axes,air=this._air;
    const x=s.vx-s.windX,y=s.vy-s.windY,z=s.vz-s.windZ;
    set(air,dot(b.l,x,y,z),dot(b.u,x,y,z),dot(b.f,x,y,z));
    s.speed=dot(b.f,s.vx,s.vy,s.vz);s.groundSpeed=Math.sqrt(s.vx*s.vx+s.vz*s.vz);
    s.airspeed=mag(x,y,z);s.verticalSpeed=s.vy;s.altitude=s.y;s.agl=s.y-s.height;
    s.alpha=air.y*air.y+air.z*air.z>1e-8?Math.atan2(-air.y,air.z):0;
    s.beta=s.airspeed>.001?Math.asin(clamp(air.x/s.airspeed,-1,1)):0
  }
  _aero(dt){
    const s=this.state,b=this._axes,a=this._air;
    const F=this._force,weight=this.mass*G;
    const rho=density(s.y),v=s.airspeed,axial=Math.sqrt(a.y*a.y+a.z*a.z);
    const q=.5*rho*v*v*AREA,Q=.5*rho*axial*axial*AREA,alpha=s.alpha,beta=s.beta;
    const flaps=s.flaps,peak=(alpha<0?13.5:14.5-1.6*flaps)*DEG;
    const sep=smooth(peak-DEG,peak+6*DEG,Math.abs(alpha));
    s.stall=smooth(peak-2.5*DEG,peak+3*DEG,Math.abs(alpha))*smooth(3,10,axial);
    s.stalled=Math.abs(alpha)>=peak&&axial>5;
    // Blend attached flow into a broad separated-flow polar. Lift is
    // perpendicular to relative flow. Drag opposes that flow, including wind.
    const attached=.265+.55*flaps+4.85*clamp(alpha,-peak,peak);
    const cl=lerp(attached,.92*Math.sin(2*alpha),sep);
    const ratio=16*Math.max(.1,s.agl-.32)/SPAN;
    const cd=.03+.053*flaps*flaps+INDUCED*cl*cl*(1-.64/(1+ratio*ratio))+
      1.24*sep*Math.sin(alpha)**2+.46*Math.sin(beta)**2+.07*sep;
    s.lift=Q*cl;s.drag=q*cd;
    // Approximate actuator disc. Solve vi*(u+vi)^2 = power/(2*rho*area).
    // Finite static thrust, no division by airspeed at the start of the roll.
    const speed=Math.max(0,a.z);
    const power=this.power*s.throttle**1.45*(.55+.21*smooth(0,30,speed))*(rho/1.225)**.9;
    const flow=power/(2*rho*DISC);
    let vi=Math.cbrt(flow);
    if(flow>0)for(let i=0;i<4;i++){
      const u=speed+vi;
      vi-=(vi*u*u-flow)/(u*(speed+3*vi))
    }
    s.thrust=power>0?power/(speed+vi):0;
    const inv=v>.0001?1/v:0,wingInv=axial>.0001?1/axial:0;
    const side=-q*.69*Math.sin(beta);
    const along=-s.drag*inv-side*a.x*inv*wingInv;
    offset(b,-s.drag*a.x*inv+side*axial*inv,along*a.y+s.lift*a.z*wingInv,
      along*a.z-s.lift*a.y*wingInv+s.thrust,F);
    F.y-=weight;
    this._pressure=q;this._wingPressure=Q;this._separation=sep;this._limit=peak;
    this._tailSpeed=Math.sqrt(axial*axial+.5*vi*(speed+vi));
    this._tailPressure=.5*rho*AREA*this._tailSpeed*this._tailSpeed;
    this._controls(dt)
  }
  _controls(dt){
    const q=this._pressure,Q=this._wingPressure,sep=this._separation,peak=this._limit;
    const tail=this._tailSpeed,t=this._tailPressure,speed=Math.max(0,this._air.z);
    const s=this.state,c=this._input,b=this._axes,M=this._torque,weight=this.mass*G;
    const alpha=s.alpha,beta=s.beta,v=s.airspeed,flaps=s.flaps;
    // Natural pitch stability and a bounded trim servo. Assistance moves
    // aerodynamic surfaces only. It never writes position or attitude.
    const natural=.052-.026*flaps;
    const flying=smooth(1.05,2.4,s.agl);
    const sink=.08*(.7+.3*flaps)*smooth(.55,.13,s.throttle);
    const approach=Math.atan2(s.vy-s.windY,Math.max(4,speed));
    const neutral=levelAlpha(weight/clamp(b.u.y,.59,1),Q,flaps);
    const demand=s.grounded ? .018 : clamp(neutral-.36*(approach+sink),-.07,peak-.036);
    let pull=c.pitch+.40*s.trim,bank=c.roll,pedal=c.yaw;
    if(c.assist){
      const coordinated=-G*b.l.y/Math.max(12,v);
      const turn=flying*coordinated*b.l.y/clamp(b.u.y,.59,1);
      const trim=(.9*Q*(demand-natural)+.12*s.thrust/CHORD)/(.44*Math.max(t,500));
      const feed=-21*turn*CHORD/(.88*Math.max(12,tail));
      pull=c.pitch*(1-.46*flying)+.34*s.trim+trim+feed+.18*(s.pitchRate-turn);
      pull-=smooth(peak-.035,peak+.04,alpha)*.54*flying;
      // Ease back pressure before a predicted tail strike during rotation.
      const ceiling=.142+.18*Math.max(0,s.agl-1.1);
      const guard=smooth(ceiling-.064,ceiling+.017,-s.pitch-.22*s.pitchRate);
      const safe=2.1*(alpha+(ceiling+s.pitch)*.9-natural)+.26*s.pitchRate;
      pull=lerp(pull,Math.min(pull,safe),guard*(1-flying));
      bank=c.roll*.77+1.02*b.l.y;
      // Oppose weathervaning with the available rudder and ailerons during
      // the ground roll. Fade this crosswind correction out after liftoff.
      const runway=(1-flying)*smooth(1,6,v);
      bank+=runway*Math.sin(beta)*(1-Math.abs(c.roll));
      const drift=(.003*bank-.112*Math.sin(beta))*q/(.039*Math.max(300,t));
      pedal+=runway*clamp(drift-2*s.yawRate,-.84,.84)*(1-Math.abs(c.yaw));
      pedal+=flying*(.075*bank+35*coordinated/Math.max(14,tail)+.42*(coordinated-s.yawRate));
    }
    const e=.43*clamp(pull,-1,1),r=-.45*clamp(pedal,-1,1),ail=.36*clamp(bank,-1,1);
    s.elevator=dt?lerp(s.elevator,e,ELEVATOR):e;
    s.rudder=dt?lerp(s.rudder,r,RUDDER):r;
    s.aileron=dt?lerp(s.aileron,ail,AILERON):ail;
    s.flap=-.55*flaps;
    // Stability derivatives in body axes. The propeller slipstream gives
    // rudder and elevator authority at low forward speed.
    const qRate=s.pitchRate*CHORD/(2*Math.max(8,tail));
    const pRate=s.rollRate*SPAN/(2*Math.max(8,v));
    const rRate=s.yawRate*SPAN/(2*Math.max(8,tail));
    const nose=.9*(clamp(alpha,-.42,.42)-natural)+.15*sep*Math.sign(alpha);
    M.x=CHORD*(Q*nose-t*(.44*s.elevator/.43+21*qRate))+.12*s.thrust;
    M.y=SPAN*(q*(.112*Math.sin(beta)-.003*s.aileron/.36)-t*(.039*s.rudder/.45+.245*rRate));
    M.z=SPAN*q*(.063*Math.sin(beta)-.064*s.aileron/.36*(1-.58*sep)-.53*pRate)
  }
  _gear(dt){
    const s=this.state,b=this._axes,c=this._input,F=this._force,M=this._torque;
    const omega=offset(b,s.pitchRate,s.yawRate,s.rollRate,this._omega);
    let contacts=0,closing=0,first=0;
    for(let i=0;i<3;i++){
      const spec=GEAR[i],x=spec[1],z=spec[2],radius=spec[3],w=s.wheels[i];
      const steer=i===0?c.yaw*(.43-.37*smooth(4,27,s.groundSpeed)):0;
      w.steer=dt?damp(w.steer,steer,9,dt):steer;
      const arm=offset(b,x,radius-CG-DROOP,z,this._offset);
      w.x=s.x+arm.x;w.y=s.y+arm.y;w.z=s.z+arm.z;
      w.load=0;w.compression=-DROOP;w.grounded=false;
      if(s.agl<12){
        const road=this._land(w.x,w.z);
        w.height=road.height;w.material=road.material;w.grip=road.grip;
        w.wetness=road.wetness;w.water=road.water;w.roughness=road.roughness;
        const ny=1/Math.sqrt(1+road.dx*road.dx+road.dz*road.dz),nx=-road.dx*ny,nz=-road.dz*ny;
        const axis=dot(b.u,nx,ny,nz),penetration=radius-(w.y-road.height)*ny;
        if(axis>.18&&penetration>0){
          const stroke=penetration/axis,deflect=Math.min(stroke,TRAVEL);
          w.compression=deflect-DROOP;
          w.x+=b.u.x*deflect;w.y+=b.u.y*deflect;w.z+=b.u.z*deflect;
          const rx=w.x-s.x-radius*nx,ry=w.y-s.y-radius*ny,rz=w.z-s.z-radius*nz;
          const vx=s.vx+omega.y*rz-omega.z*ry;
          const vy=s.vy+omega.z*rx-omega.x*rz;
          const vz=s.vz+omega.x*ry-omega.y*rx;
          const vn=nx*vx+ny*vy+nz*vz;
          const share=this.mass*spec[4],spring=share*G/DROOP;
          const damping=1.48*Math.sqrt(spring*share);
          const bump=Math.max(0,stroke-TRAVEL);
          const load=w.load=clamp(spring*(stroke+5*bump)-damping*vn,0,share*G*15);
          if(load>0){
            w.grounded=true;contacts++;
            if(-vn>closing){closing=-vn;first=i}
            const cs=Math.cos(w.steer),sn=Math.sin(w.steer);
            const vertical=cs*dot(b.f,nx,ny,nz)+sn*dot(b.l,nx,ny,nz);
            let tx=cs*b.f.x+sn*b.l.x-vertical*nx;
            let ty=cs*b.f.y+sn*b.l.y-vertical*ny;
            let tz=cs*b.f.z+sn*b.l.z-vertical*nz;
            const inv=1/Math.max(1e-6,mag(tx,ty,tz));
            tx*=inv;ty*=inv;tz*=inv;
            const lx=ny*tz-nz*ty,ly=nz*tx-nx*tz,lz=nx*ty-ny*tx;
            const forward=tx*vx+ty*vy+tz*vz,lateral=lx*vx+ly*vy+lz*vz;
            // Rolling and brake forces share a friction ellipse with steering.
            const brake=i===0?0:s.brake;
            let tangential=-Math.tanh(forward/.31)*(brake*.93+road.rolling/Math.max(.05,road.grip));
            let lateralForce=-Math.tanh(lateral/(.36+.088*Math.abs(forward)));
            const scale=load/Math.max(1,Math.sqrt(tangential*tangential+lateralForce*lateralForce));
            tangential*=scale*road.grip;lateralForce*=scale*road.side;
            const fx=load*nx+tangential*tx+lateralForce*lx;
            const fy=load*ny+tangential*ty+lateralForce*ly;
            const fz=load*nz+tangential*tz+lateralForce*lz;
            F.x+=fx;F.y+=fy;F.z+=fz;
            const mx=ry*fz-rz*fy,my=rz*fx-rx*fz,mz=rx*fy-ry*fx;
            M.x+=dot(b.l,mx,my,mz);M.y+=dot(b.u,mx,my,mz);M.z+=dot(b.f,mx,my,mz);
            w.omega=damp(w.omega,forward/radius*(1-.22*brake),31,dt)
          }
        }
      }else w.height=s.height;
      if(!w.grounded)w.omega=damp(w.omega,0,.32+(i?10*s.brake:0),dt);
      w.spin+=dt*w.omega
    }
    if(dt&&contacts&&!s.grounded&&this._airTime>.08&&s.time-this._lastTouch>.65&&closing>.08){
      const w=s.wheels[first];
      this._lastTouch=s.time;
      this._emit(closing>=this.hardLanding?'hard-landing':'landing',GEAR[first][0],
        closing,this.mass,w.x,w.height,w.z)
    }
    s.grounded=contacts>0;s.contacts=contacts;
    this._airTime=contacts?0:this._airTime+dt;
    s.loadFactor=(dot(b.u,F.x,F.y,F.z)+this.mass*G*b.u.y)/(this.mass*G)
  }
  _emit(type,part,speed,mass,x,y,z,id){
    if(!this.onImpact)return;
    const e=this._impact;
    e.type=type;e.part=part;e.speed=speed;e.energy=.5*mass*speed*speed;
    e.x=x;e.y=y;e.z=z;e.id=id;e.time=this.state.time;
    this.onImpact(e)
  }
  _strike(part,r,nx,ny,nz,depth,id){
    const s=this.state,b=this._axes;
    const rx=r.y*nz-r.z*ny,ry=r.z*nx-r.x*nz,rz=r.x*ny-r.y*nx;
    const a=dot(b.l,rx,ry,rz),c=dot(b.u,rx,ry,rz),d=dot(b.f,rx,ry,rz);
    const incoming=-(nx*s.vx+ny*s.vy+nz*s.vz+a*s.pitchRate+c*s.yawRate+d*s.rollRate);
    // Effective mass includes the angular response about the centre of mass.
    if(incoming>0){
      const effective=1/(1/this.mass+a*a/this._ix+c*c/this._iy+d*d/this._iz);
      const impulse=incoming*effective*(incoming>1?1.06:1);
      const linear=impulse/this.mass;
      s.vx+=linear*nx;s.vy+=linear*ny;s.vz+=linear*nz;
      s.pitchRate+=a*impulse/this._ix;s.yawRate+=c*impulse/this._iy;s.rollRate+=d*impulse/this._iz;
      if(incoming>.3&&s.time-this._lastHull>.25){
        this._lastHull=s.time;
        this._emit('collision',part,incoming,effective,s.x+r.x,s.y+r.y,s.z+r.z,id)
      }
    }
    const push=Math.min(3,depth+.0001);
    s.x+=nx*push;s.y+=ny*push;s.z+=nz*push
  }
  _sweep(o,p,r,last){
    // Slab interval of the swept probe against an expanded static box.
    // The test also catches thin obstacles crossed in a single fixed tick.
    const s=this.state,a=this._previous;
    const x0=a.x+last.x,y0=a.y+last.y,z0=a.z+last.z;
    const x=s.x+r.x,y=s.y+r.y,z=s.z+r.z,k=p[4];
    const l=o.x0-k,h=o.x1+k,lo=o.y0-k,hi=o.y1+k,near=o.z0-k,far=o.z1+k;
    if(Math.max(x,x0)<l||Math.min(x,x0)>h||Math.max(y,y0)<lo||Math.min(y,y0)>hi||
        Math.max(z,z0)<near||Math.min(z,z0)>far)return;
    const dx=x-x0,dy=y-y0,dz=z-z0;
    const ex=dx?((dx>0?l:h)-x0)/dx:-Infinity,fx=dx?((dx>0?h:l)-x0)/dx:Infinity;
    const ey=dy?((dy>0?lo:hi)-y0)/dy:-Infinity,fy=dy?((dy>0?hi:lo)-y0)/dy:Infinity;
    const ez=dz?((dz>0?near:far)-z0)/dz:-Infinity,fz=dz?((dz>0?far:near)-z0)/dz:Infinity;
    const enter=Math.max(ex,ey,ez),exit=Math.min(fx,fy,fz);
    if(exit<enter||exit<0||enter>1)return;
    if(enter>=0){
      if(enter===ex)this._strike(p[0],r,-Math.sign(dx),0,0,(1-enter)*Math.abs(dx),o.id);
      else if(enter===ey)this._strike(p[0],r,0,-Math.sign(dy),0,(1-enter)*Math.abs(dy),o.id);
      else this._strike(p[0],r,0,0,-Math.sign(dz),(1-enter)*Math.abs(dz),o.id);
      return
    }
    const depth=Math.min(x-l,h-x,y-lo,hi-y,z-near,far-z);
    if(depth<0)return;
    if(depth===x-l||depth===h-x)this._strike(p[0],r,depth===x-l?-1:1,0,0,depth,o.id);
    else if(depth===y-lo||depth===hi-y)this._strike(p[0],r,0,depth===y-lo?-1:1,0,depth,o.id);
    else this._strike(p[0],r,0,0,depth===z-near?-1:1,depth,o.id)
  }
  _hull(){
    const s=this.state,b=this._axes,boxes=this._boxes;
    const terrain=s.y-s.height<12;
    if(terrain)for(let i=0;i<HULL.length;i++){
      const p=HULL[i],r=offset(b,p[1],p[2],p[3],this._offset);
      const g=this._land(s.x+r.x,s.z+r.z);
      const ny=1/Math.sqrt(1+g.dx*g.dx+g.dz*g.dz);
      const depth=p[4]-(s.y+r.y-g.height)*ny;
      if(depth>0)this._strike(p[0],r,-g.dx*ny,ny,-g.dz*ny,depth)
    }
    for(let i=0;i<boxes.length;i++){
      const o=boxes[i],a=this._previous;
      if(Math.max(s.x,a.x)<o.x0-6||Math.min(s.x,a.x)>o.x1+6||
         Math.max(s.z,a.z)<o.z0-6||Math.min(s.z,a.z)>o.z1+6||
         Math.max(s.y,a.y)<o.y0-6||Math.min(s.y,a.y)>o.y1+6)continue;
      for(let j=0;j<BOX_HULL.length;j++){
        const p=BOX_HULL[j];
        this._sweep(o,p,offset(b,p[1],p[2],p[3],this._offset),offset(this._past,p[1],p[2],p[3],this._last))
      }
    }
  }
  _step(dt,time){
    if(this.sleeping)return;
    const s=this.state,c=this._input,b=this._axes,F=this._force,M=this._torque;
    copy(this._previous,s);
    if(this._boxes.length)axes(this._past,s);
    s.time=time;
    s.throttle=damp(s.throttle,c.throttle,2.4,dt);
    s.brake=damp(s.brake,c.brake,13,dt);
    s.flaps+=clamp(c.flaps-s.flaps,-dt*.32,dt*.32);
    s.trim=damp(s.trim,c.trim,6,dt);
    this._weather(time);this._telemetry();
    this._aero(dt);this._gear(dt);
    s.rpm=damp(s.rpm,760+1840*Math.sqrt(s.throttle),4,dt);
    s.propeller+=s.rpm*dt*TAU/60;
    // Semi-implicit translation, rigid-body Euler equations in principal axes.
    s.vx+=F.x*dt/this.mass;s.vy+=F.y*dt/this.mass;s.vz+=F.z*dt/this.mass;
    const vx=s.pitchRate,vy=s.yawRate,vz=s.rollRate;
    s.pitchRate=clamp(vx+dt*(M.x+(this._iy-this._iz)*vy*vz)/this._ix,-5,5);
    s.yawRate=clamp(vy+dt*(M.y+(this._iz-this._ix)*vx*vz)/this._iy,-5,5);
    s.rollRate=clamp(vz+dt*(M.z+(this._ix-this._iy)*vx*vy)/this._iz,-6,6);
    s.x+=s.vx*dt;s.y+=s.vy*dt;s.z+=s.vz*dt;
    rotate(s,dt);axes(b,s);
    s.height=this._land(s.x,s.z).height;
    this._hull();
    s.pitchRate=clamp(s.pitchRate,-5,5);s.yawRate=clamp(s.yawRate,-5,5);s.rollRate=clamp(s.rollRate,-6,6);
    this._telemetry();
    s.distance+=s.groundSpeed*dt;
    for(let i=0;i<3;i++){
      const p=GEAR[i],w=s.wheels[i];
      const r=offset(b,p[1],p[3]-CG+w.compression,p[2],this._offset);
      w.x=s.x+r.x;w.y=s.y+r.y;w.z=s.z+r.z
    }
    if(s.contacts===3&&!moving(c)&&s.throttle<.002&&
       Math.abs(s.flaps-c.flaps)<.001&&Math.abs(s.trim-c.trim)<.001&&s.groundSpeed<.045&&Math.abs(s.vy)<.03&&Math.abs(s.pitchRate)+Math.abs(s.yawRate)+Math.abs(s.rollRate)<.025){
      this._quiet+=dt;
      if(this._quiet>=.7){
        this.sleeping=true;
        s.vx=s.vy=s.vz=s.speed=s.groundSpeed=s.verticalSpeed=s.pitchRate=s.yawRate=s.rollRate=0;
        s.rpm=s.throttle=s.thrust=0;this._telemetry();
        for(let i=0;i<3;i++)s.wheels[i].omega=0;
        copy(this._previous,s)
      }
    }else this._quiet=0
  }
  wake(){this.sleeping=false;this._quiet=0;return this}
  advance(dt,controls=EMPTY){
    number(dt,'elapsed seconds',0,1e6);
    const c=this._input;
    const assist=controls.assist??this.assist;
    if(typeof assist!=='boolean')throw TypeError('Expected boolean aircraft assist');
    const throttle=input(controls.throttle??c.throttle,'throttle'),brake=input(controls.brake??0,'brake');
    const roll=input(controls.roll??0,'roll',-1),pitch=input(controls.pitch??0,'pitch',-1),yaw=input(controls.yaw??0,'yaw',-1);
    const flaps=input(controls.flaps??c.flaps,'flaps'),trim=input(controls.trim??c.trim,'trim',-1);
    c.throttle=throttle;c.brake=brake;c.roll=roll;c.pitch=pitch;c.yaw=yaw;
    c.trim=trim;c.flaps=flaps;c.assist=assist;
    if(this.sleeping){
      if(moving(c)||Math.abs(this.state.brake-brake)>.01||
         Math.abs(this.state.flaps-flaps)>.001||Math.abs(this.state.trim-trim)>.001)this.wake();
      else{this.clock.count=0;return this}
    }
    this.clock.advance(dt,this._tick);
    if(this.sleeping){
      // A parking tick may have occurred halfway through this display frame.
      // Discard the unused phase so the next start has a reproducible clock.
      const clock=this.clock;
      clock.ticks=Math.round(this.state.time/clock.step);clock.time=this.state.time;
      clock.lag=clock.alpha=0
    }
    return this
  }
  sample(out={}){
    if(out===this.state||out.wheels===this.wheels)throw TypeError('Expected a separate aircraft pose');
    return mix(out,this._previous,this.state,this.clock.alpha)
  }
}
