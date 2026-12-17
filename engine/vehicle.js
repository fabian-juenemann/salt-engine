import {clamp,lerp,smooth} from './math.js';
import {FixedStep} from './time.js';
import {RoadSurface} from './road-surface.js';

// Four contact patches, one sprung mass. World Y is up. Looking along +Z
// from the seat, +X and positive steering are to the driver's left.
const {abs,min,max,sin,cos,sqrt,sign,atan,tan,atan2}=Math;
const g=9.81,gears=[-12.5,0,13.65,8.05,5.55,4.12,3.18,2.52],empty=Object.freeze({});
function range(k,v,lo,hi){
  if(!Number.isFinite(v)||v<lo||v>hi)throw RangeError('Invalid vehicle '+k);
  return v
}
const input=(v,lo=0)=>Number.isFinite(v)?clamp(v,lo,1):0;
const reduce=(x,step)=>sign(x)*max(0,abs(x)-step);
const approach=(a,b,d)=>a+clamp(b-a,-d,d);
function corner(){
  return {x:0,y:0,z:0,height:0,dx:0,dz:0,material:'asphalt',wetness:0,water:0,grip:1,side:1,
    rolling:0,roughness:0,loose:0,softness:0,grounded:true,steer:0,load:0,compression:0,spin:0,
    omega:0,slip:0,angle:0,skid:0,longForce:0,sideForce:0,abs:false,traction:false}
}
function pose(){
  return {time:0,distance:0,x:0,y:0,z:0,yaw:0,pitch:0,roll:0,vx:0,vy:0,vz:0,
    yawRate:0,pitchRate:0,rollRate:0,speed:0,lateral:0,acceleration:0,cornering:0,steer:0,
    throttle:0,brake:0,handbrake:0,rpm:820,gear:1,wheels:[corner(),corner(),corner(),corner()]}
}
// Pose interpolation never looks ahead on a bend. Spin and yaw are unwrapped.
// Copy fields explicitly so callback-owned road properties remain private.
function blendWheel(o,a,b,t){
  o.x=b.x;o.y=lerp(a.y,b.y,t);o.z=b.z;
  o.load=lerp(a.load,b.load,t);o.compression=lerp(a.compression,b.compression,t);
  o.steer=lerp(a.steer,b.steer,t);o.spin=lerp(a.spin,b.spin,t);o.omega=lerp(a.omega,b.omega,t);
  o.slip=lerp(a.slip,b.slip,t);o.angle=lerp(a.angle,b.angle,t);o.skid=lerp(a.skid,b.skid,t);
  o.longForce=lerp(a.longForce,b.longForce,t);o.sideForce=lerp(a.sideForce,b.sideForce,t);
  o.height=lerp(a.height,b.height,t);o.dx=b.dx;o.dz=b.dz;
  o.grip=b.grip;o.side=b.side;o.rolling=b.rolling;o.wetness=b.wetness;o.water=b.water;
  o.material=b.material;o.loose=b.loose;o.roughness=b.roughness;o.softness=b.softness;
  o.grounded=b.grounded;o.abs=b.abs;o.traction=b.traction
}
function blend(o,a,b,t){
  o.time=lerp(a.time,b.time,t);o.distance=lerp(a.distance,b.distance,t);
  o.x=lerp(a.x,b.x,t);o.y=lerp(a.y,b.y,t);o.z=lerp(a.z,b.z,t);
  o.yaw=lerp(a.yaw,b.yaw,t);o.pitch=lerp(a.pitch,b.pitch,t);o.roll=lerp(a.roll,b.roll,t);
  o.vx=lerp(a.vx,b.vx,t);o.vy=lerp(a.vy,b.vy,t);o.vz=lerp(a.vz,b.vz,t);
  o.yawRate=lerp(a.yawRate,b.yawRate,t);o.pitchRate=lerp(a.pitchRate,b.pitchRate,t);
  o.rollRate=lerp(a.rollRate,b.rollRate,t);o.speed=lerp(a.speed,b.speed,t);
  o.lateral=lerp(a.lateral,b.lateral,t);o.steer=lerp(a.steer,b.steer,t);
  o.acceleration=lerp(a.acceleration,b.acceleration,t);o.cornering=lerp(a.cornering,b.cornering,t);
  o.throttle=lerp(a.throttle,b.throttle,t);o.brake=lerp(a.brake,b.brake,t);
  o.handbrake=lerp(a.handbrake,b.handbrake,t);o.rpm=lerp(a.rpm,b.rpm,t);o.gear=b.gear;
  o.wheels??=[];
  for(let i=0;i<4;i++)blendWheel(o.wheels[i]??=corner(),a.wheels[i],b.wheels[i],t);
  return o
}
// Horizontal wheel centres follow the final chassis, including contact
// corrections. Vertical contact data is reused from the force solve.
function wheelsAt(car,s,sn,cs){
  const w=s.wheels,l=car.track*.5,dx=cs*l,dz=sn*l;
  const u=sn*car.wheelbase,v=cs*car.wheelbase;
  const x=s.x-car.front*u,z=s.z-car.front*v;
  w[2].x=x+dx;w[2].z=z-dz;w[3].x=x-dx;w[3].z=z+dz;
  w[0].x=x+u+dx;w[0].z=z+v-dz;w[1].x=x+u-dx;w[1].z=z+v+dz
}
// Soften only sub-tyre texture at speed. Sampled hills, ruts and ramps
// retain their full height. Keep the very first damper sample consistent.
const textureGain=speed=>.01/(1+.0025*speed*speed);
function contactHeight(w,gain){
  const bump=gain*w.roughness*w.roughness*(sin(4.7*w.x+7.61*w.z)+.68*sin(8.7*w.x-4.1*w.z));
  return w.height+bump-.032*w.softness
}
function groundAt(world,x,z,w){
  const q=typeof world==='function'?world(x,z,w):world.sample(x,z,w);
  if(q!==w&&q)Object.assign(w,q);
  if(!Number.isFinite(w.height+w.dx+w.dz+w.grip+w.side+w.rolling+w.water+w.wetness+w.loose+w.softness+w.roughness)||
      w.grip<0||w.side<0||w.rolling<0||abs(w.height)>1e7||w.rolling>3||w.grip>5||w.side>5||w.water<0)
    throw RangeError('Invalid road contact');
  w.x=x;w.z=z
}

export class Vehicle{
  constructor({ground=new RoadSurface(),drive='awd',mass=1560,wheelbase=2.688,track=1.558,radius=.367,
    cg=.57,front=.50,torque=282,brakeForce=1.32,steering=.59,frequency=1.66,damping=.62,
    travel=.135,grip=1,drag=.426,downforce=0,steerFalloff=.012,gearing=1,redline=6700,abs:antilock=true,traction=true,hz=120,maxSteps=12,afterStep}={}){
    if(!['awd','fwd','rwd'].includes(drive))throw RangeError('Invalid vehicle drive');
    if(typeof ground!=='function'&&typeof ground?.sample!=='function')throw TypeError('Expected road sampler');
    if(afterStep!==undefined&&typeof afterStep!=='function')throw TypeError('Invalid vehicle callback');
    this.ground=ground;this.drive=drive;this.afterStep=afterStep;
    this.mass=range('mass',mass,300,12000);this.wheelbase=range('wheelbase',wheelbase,1.3,6.5);
    this.track=range('track',track,.8,3.2);this.radius=range('radius',radius,.17,.85);
    this.cg=range('cg',cg,.2,1.6);this.front=range('front',front,.3,.7);
    this.torque=range('torque',torque,0,2200);this.brakeForce=range('brakeForce',brakeForce,0,3);
    this.steering=range('steering',steering,.05,1);this.grip=range('grip',grip,.1,3);
    this.drag=range('drag',drag,0,3);this.downforce=range('downforce',downforce,0,8);
    this.steerFalloff=range('steerFalloff',steerFalloff,0,.1);
    this.gearing=range('gearing',gearing,.35,3);this.redline=range('redline',redline,4000,20000);
    this.travel=range('travel',travel,.03,.38);this.abs=!!antilock;this.traction=!!traction;
    const omega=2*Math.PI*range('frequency',frequency,.8,3);
    this._spring=omega*omega;this._damper=2*omega*range('damping',damping,.1,1.5);
    this._invYaw=1/(mass*(.209*wheelbase*wheelbase+.102*track*track));
    this._invPitch=1/(mass*(.193*wheelbase*wheelbase+.61*cg*cg));
    this._invRoll=1/(mass*(.146*track*track+.49*cg*cg));
    this._wheelI=mass*.0082*radius*radius;
    // A very wide, short chassis can overcorrect a near-rest yaw impulse
    // with locked wheels. Bound the combined four-patch gain below two.
    this._tyreScale=max(1,mass*(front*(1-front)*wheelbase*wheelbase+.25*track*track)*this._invYaw/1.82);
    this._raw=new Float64Array(4);
    this.clock=new FixedStep({hz:range('hz',hz,90,480),maxSteps:range('maxSteps',maxSteps,1,128)});
    this.state=pose();this._previous=pose();this._tick=(h,t)=>this._step(h,t);
    this._drive=drive==='awd'?.48:drive==='fwd'?1:0;
    this.reset()
  }
  reset({x=0,z=0,yaw=0,speed=0,y}={}){
    range('x',x,-1e8,1e8);range('z',z,-1e8,1e8);range('yaw',yaw,-1e8,1e8);range('speed',speed,-100,100);
    if(y!==undefined)range('y',y,-1e7,1e7);
    const s=pose(),sn=sin(yaw),cs=cos(yaw),gain=textureGain(speed);
    s.x=x;s.z=z;s.yaw=yaw;s.vx=sn*speed;s.vz=cs*speed;s.speed=speed;
    s.gear=speed<0?-1:1;
    while(s.gear>0&&s.gear<6&&speed*this.gearing*gears[s.gear+1]/this.radius>this.redline*.079)s.gear++;
    s.rpm=max(820,min(this.redline,speed*this.gearing*gears[s.gear+1]*9.5493/this.radius));
    let fore=0,aft=0,grade=0;
    for(let i=0;i<4;i++){
      const left=(i&1?-.5:.5)*this.track,f=((i<2?1:0)-this.front)*this.wheelbase;
      const w=s.wheels[i];
      groundAt(this.ground,x+cs*left+sn*f,z-sn*left+cs*f,w);
      w.y=w.height+this.radius;w.omega=speed/this.radius;
      if(i<2)fore+=.5*w.height;else aft+=.5*w.height;
      grade+=(i&1?-.5:.5)*w.height
    }
    s.pitch=clamp(atan((aft-fore)/this.wheelbase),-.65,.65);
    s.roll=clamp(atan(grade/this.track),-.65,.65);
    s.y=y??this.cg+lerp(aft,fore,this.front);
    for(let i=0;i<4;i++){
      const w=s.wheels[i],a=i<2?this.front:1-this.front;
      const base=s.y-this.cg+(i&1?-.5:.5)*this.track*tan(s.roll)-
        ((i<2?1:0)-this.front)*this.wheelbase*tan(s.pitch);
      const q=w.height-base;
      this._raw[i]=contactHeight(w,gain)-base;
      w.compression=clamp(q,-this.travel,this.travel);
      w.y=max(w.y,base-this.travel+this.radius);
      w.load=q< -this.travel?0:max(0,this.mass*a*.5*(g+q*this._spring));
      w.grounded=w.load>0
    }
    this.clock.reset();this._shift=0;this._sleep=0;this.sleeping=false;
    this._controls=empty;
    blend(this.state,s,s,1);blend(this._previous,s,s,1);
    return this
  }
  wake(){this._sleep=0;this.sleeping=false;return this}
  sample(out={},alpha=this.clock.alpha){
    const a=this._previous,b=this.state;
    if(out===b||out===a||out.wheels===b.wheels||out.wheels===a.wheels)throw Error('Use separate vehicle sample storage');
    blend(out,this.sleeping?b:a,b,range('alpha',alpha,0,1));
    if(this.sleeping)out.time=lerp(a.time,b.time,alpha);
    else wheelsAt(this,out,sin(out.yaw),cos(out.yaw));
    return out
  }
  advance(dt,inputs=empty){
    range('delta',dt,0,1e6);
    this._controls=inputs??empty;this._index=0;
    try{return this.clock.advance(dt,this._tick)}finally{this._controls=empty}
  }
  // An external contact solver can apply short impulses at world-space points.
  impulse(ix,iy,iz,x=this.state.x,y=this.state.y,z=this.state.z){
    if(!Number.isFinite(ix+iy+iz+x+y+z))throw RangeError('Invalid vehicle impulse');
    const s=this.state,c=cos(s.yaw),n=sin(s.yaw),dx=x-s.x,dy=y-s.y,dz=z-s.z;
    s.vx+=ix/this.mass;s.vy+=iy/this.mass;s.vz+=iz/this.mass;
    s.yawRate+=(dz*ix-dx*iz)*this._invYaw;
    const ax=dy*iz-dz*iy,az=dx*iy-dy*ix;
    s.pitchRate+=(c*ax-n*az)*this._invPitch;s.rollRate+=(n*ax+c*az)*this._invRoll;
    s.speed=s.vz*c+s.vx*n;s.lateral=s.vx*c-s.vz*n;
    return this.wake()
  }

  _engine(s,v,h){
    const w=s.wheels,ratio=this.gearing,red=this.redline;
    const axle=(w[0].omega+w[1].omega)*this._drive+(w[2].omega+w[3].omega)*(1-this._drive);
    const turns=max(0,axle*.5*(s.gear<0?-1:1))*ratio*9.5493;
    this._shift=max(0,this._shift-h);
    let gear=s.gear;
    if(v<.6)gear=this._controls.reverse?-1:1;
    else if(gear>0&&!this._shift){
      if(gear<6&&turns*gears[gear+1]>red*(.69+.214*s.throttle))gear++;
      else if(gear>1&&turns*gears[gear]<red*(.47+.215*s.throttle))gear--
    }
    if(s.gear!==gear){this._shift=.19;s.gear=gear}
    const k=gears[gear+1],floor=red*.122;
    const rpm=clamp(turns*abs(k),floor+s.throttle*red*.16,red*1.04);
    s.rpm=lerp(s.rpm,rpm,min(1,h*16));
    const r=s.rpm/red,cut=1-smooth(.975,1.023,r);
    const power=(1-.92*(r-.55)**2)*cut*s.throttle;
    const coast=(1-s.throttle)*.061*smooth(.28,.62,r);
    return this.torque*(power-coast)*k*ratio*.907*(1-.89*smooth(.0,.11,this._shift))
  }
  _step(h,time){
    const s=this.state,c=this._controls;
    const throttle=input(c.throttle),brake=input(c.brake),hand=input(c.handbrake),turn=input(c.steer,-1);
    const steer=turn*this.steering/(1+this.steerFalloff*s.speed*s.speed);
    if(this.sleeping){
      if(throttle||abs(steer-s.steer)>.00001||hand!==s.handbrake||brake!==s.brake||
          !!c.reverse!==(s.gear===-1)||this._landRevision!==this.ground.revision||this._weather!==this.ground.wetness)
        this.wake();
      else{this._previous.time=s.time;s.time=time;return}
    }
    // Only the final pair is rendered. A callback can sample every tick.
    if(++this._index===this.clock.count||this.afterStep||this._sleep)blend(this._previous,s,s,1);
    s.time=time;
    const {mass,cg,radius,front,wheelbase,track,travel}=this;
    const bias=clamp(front+.137,.35,.83);
    const sn=sin(s.yaw),cs=cos(s.yaw),v=abs(s.speed);
    s.steer=approach(s.steer,steer,h*(sign(steer-s.steer)!==sign(s.steer)?2.58:1.75)/(1+.031*v));
    s.throttle=approach(s.throttle,throttle,(throttle>s.throttle?4.7:8)*h);
    s.brake=approach(s.brake,brake,12*h);s.handbrake=hand;
    const driveTorque=this._engine(s,v,h),k=tan(s.steer)/wheelbase;
    const speed=sqrt(s.vx*s.vx+s.vz*s.vz);
    const hold=speed<.026&&abs(s.yawRate)<.01&&!s.throttle;
    const aero=min(mass*g*3.2,this.downforce*speed*speed);
    const roll=tan(s.roll),pitch=tan(s.pitch),gain=textureGain(speed);
    let fx=-this.drag*speed*s.vx,fz=-this.drag*speed*s.vz,fy=-mass*g-aero;
    let tqY=0,tqX=0,tqZ=0,held=0,touch=0;
    for(let i=0;i<4;i++){
      const w=s.wheels[i],a=i<2?front:1-front;
      const left=(i&1?-.5:.5)*track,f=((i<2?1:0)-front)*wheelbase;
      const wx=cs*left+sn*f,wz=cs*f-sn*left;
      groundAt(this.ground,s.x+wx,s.z+wz,w);
      const base=s.y-cg+roll*left-pitch*f;
      const q=contactHeight(w,gain)-base;
      // Keep raw travel for the derivative through bump-stop overtravel.
      const rate=clamp((q-this._raw[i])/h,-4.8,4.8);
      this._raw[i]=q;
      w.compression=clamp(q,-travel,travel);
      w.y=base+max(q,-travel)+radius;
      const cornerMass=.5*mass*a;
      const stop=max(0,q-.71*travel);
      const spring=g+this._spring*(q+stop*min(10,18*stop/travel));
      const load=q<=-travel?0:cornerMass*clamp(spring+this._damper*(rate<0?1:.76)*rate,0,13*g);
      w.steer=i<2?atan((wheelbase*k)/(1-left*k)):0;
      const aWheel=s.yaw+w.steer,ux=w.steer?sin(aWheel):sn,uz=w.steer?cos(aWheel):cs;
      const vx=s.vx+s.yawRate*wz,vz=s.vz-s.yawRate*wx;
      const speedU=vx*ux+vz*uz,speedL=vx*uz-vz*ux;
      // Orthonormal road frame. Project speeds, spring and tyre forces
      // consistently so a parked car can balance a uniform grade.
      const dx=clamp(w.dx,-1.2,1.2),dz=clamp(w.dz,-1.2,1.2);
      const n=1/sqrt(1+dx*dx+dz*dz);
      const grad=dx*ux+dz*uz,cross=dx*uz-dz*ux;
      const groundLoad=load*n,along=1/sqrt(1+grad*grad);
      const u=(speedU+grad*(grad*speedU+cross*speedL))*along,lat=speedL*along/n;
      w.load=groundLoad;w.grounded=load>.001;
      const drive=.5*(i<2?this._drive:1-this._drive);
      let motor=driveTorque*drive;
      const parking=i>=2?s.handbrake:0;
      let brakeTorque=s.brake*mass*g*this.brakeForce*.5*(i<2?bias:1-bias)*radius;
      w.traction=false;w.abs=false;
      let fl=0,fs=0;
      if(w.grounded){
        touch++;
        const water=smooth(.001,.026,w.water)*smooth(8,33,abs(u));
        // Flat contact, moderate load sensitivity and a friction ellipse.
        // Standing water reduces both limits and creates additional drag.
        const loaded=clamp(1.075-.075*groundLoad/(cornerMass*g),.78,1.065);
        const scale=this.grip*loaded*groundLoad*(1-.75*water);
        const capX=max(1e-8,scale*w.grip),capS=max(1e-8,scale*w.side);
        const gripS=capS*(1-.68*parking);
        const dv=h*(this._tyreScale/cornerMass);
        const e=load*dv*along;
        // Solve lateral slip implicitly at low speed. Let the tyre deflect
        // before it slides. Reduce compliance near rest for parking on a ramp.
        const soft=1+.64*w.loose;
        const compliance=soft*abs(u)*.096;
        const rawSide=(-lat+cross*n*e)/(compliance/gripS+dv);
        const sideShare=clamp(rawSide/gripS,-1,1);
        const canRoll=sqrt(max(.095,1-sideShare*sideShare));
        const tyreTorque=capX*radius;
        if(this.traction&&motor&&motor*(s.gear<0?-1:1)>0){
          const limit=tyreTorque*canRoll*.973;
          const control=clamp(motor,-limit,limit);
          w.traction=abs(control-motor)>.01;motor=control
        }
        if(this.abs&&abs(u)>1.65&&!parking&&brakeTorque>.01){
          const limit=tyreTorque*max(.54,canRoll)*.969;
          if(brakeTorque>limit){brakeTorque=limit;w.abs=true}
        }
        brakeTorque+=tyreTorque*2*parking;
        const rolling=radius*groundLoad*(w.rolling+.071*water);
        brakeTorque+=rolling;
        // Implicit solution of the wheel and contact together, including the
        // sticking branch at zero spin. Rolling resistance is a torque only.
        const inv=h/this._wheelI;
        const free=w.omega+motor*inv;
        const speed0=u-grad*e;
        const softness=abs(u)*.073*soft/capX+dv;
        const lock=-speed0/softness;
        const need=free/inv-lock*radius;
        if(abs(need)<=brakeTorque)fl=lock;
        else fl=(radius*(free-sign(need)*brakeTorque*inv)-speed0)/(softness+radius*radius*inv);
        fs=rawSide;
        const long=fl/capX,side=fs/gripS,mag=long*long+side*side;
        if(mag>1){
          const slide=(1-(.19-.097*w.loose)*smooth(1,3.8,mag))/sqrt(mag);
          fl*=slide;fs*=slide
        }
        if(hold&&mag<=1&&abs(need)<=brakeTorque&&abs(w.omega)<.1)held++;
        const forward=fl*along,lateral=fs*n*along,normal=groundLoad*n;
        const aX=forward*ux+lateral*(uz+dz*grad)-dx*normal;
        const aZ=forward*uz-lateral*(ux+dx*grad)-dz*normal;
        const aY=forward*grad+lateral*cross+normal;
        fx+=aX;fz+=aZ;fy+=aY;
        const az=sn*aX+cs*aZ,ax=cs*aX-sn*aZ;
        const vertical=clamp(w.height-s.y,-2,2);
        tqY+=f*ax-left*az;
        tqX+=vertical*az-f*aY;
        tqZ+=left*aY-vertical*ax
      }else if(parking)brakeTorque+=parking*mass*g*.5*radius;
      w.longForce=fl;w.sideForce=fs;
      const previousOmega=w.omega,after=previousOmega+(motor-fl*radius)*h/this._wheelI;
      const omega=reduce(after,brakeTorque*h/this._wheelI);
      w.omega=clamp(omega,-max(155,abs(u)/radius+45),max(290,abs(u)/radius+45));
      w.spin+=h*(previousOmega+w.omega)*.5;
      const rel=w.omega*radius-u;
      w.slip=w.grounded?clamp(rel/max(1.2,abs(u)),-12,12):0;
      w.angle=w.grounded?atan2(lat,max(1.1,abs(u))):0;
      w.skid=w.grounded?smooth(.085,.42,max(abs(w.slip),abs(w.angle)))*smooth(.62,4,abs(u)+abs(rel)+abs(lat)):0
    }
    s.acceleration=(sn*fx+cs*fz)/mass;s.cornering=(cs*fx-sn*fz)/mass;
    s.vx+=h*fx/mass;s.vy+=h*fy/mass;s.vz+=h*fz/mass;
    s.yawRate+=h*tqY*this._invYaw;
    s.pitchRate+=h*tqX*this._invPitch;s.rollRate+=h*tqZ*this._invRoll;
    // The ground sampler has no inverted chassis. Limit tilt at the edge
    // of the model's useful envelope and let the scene handle respawns.
    s.pitchRate=clamp(s.pitchRate,-5,5);s.rollRate=clamp(s.rollRate,-6,6);
    s.pitch=clamp(s.pitch+h*s.pitchRate,-.81,.81);s.roll=clamp(s.roll+h*s.rollRate,-.86,.86);
    if(abs(s.pitch)===.81)s.pitchRate=0;
    if(abs(s.roll)===.86)s.rollRate=0;
    s.yawRate=clamp(s.yawRate,-10,10);
    s.yaw+=h*s.yawRate;
    s.y+=h*s.vy;
    if(held===4&&touch===4&&abs(s.vy)<.005&&abs(s.pitchRate)+abs(s.rollRate)<.01){
      s.vx=s.vz=s.yawRate=0;
      for(let i=0;i<4;i++)s.wheels[i].omega=0;
      if(++this._sleep>=this.clock.limit+10&&abs(steer-s.steer)<1e-6&&s.brake===brake&&
          abs(s.vy)+abs(s.pitchRate)+abs(s.rollRate)<.00025){
        s.pitchRate=s.rollRate=s.vy=s.acceleration=s.cornering=0;
        this.sleeping=true;this._landRevision=this.ground.revision;this._weather=this.ground.wetness
      }
    }else this._sleep=0;
    s.x+=h*s.vx;s.z+=h*s.vz;
    s.distance+=h*sqrt(s.vx*s.vx+s.vz*s.vz);
    const sn1=sin(s.yaw),cs1=cos(s.yaw);
    s.speed=sn1*s.vx+cs1*s.vz;s.lateral=cs1*s.vx-sn1*s.vz;
    const heading=s.yaw;
    this.afterStep?.(this,h,time);
    if(heading===s.yaw)wheelsAt(this,s,sn1,cs1);
    else wheelsAt(this,s,sin(s.yaw),cos(s.yaw))
  }
}
