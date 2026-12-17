import {Euler,Vector3} from 'three';
import {clamp,damp,TAU} from './math.js';

const eps=1e-8;
function vertex(p){
  const x=p?.x??p?.[0],y=p?.y??p?.[1],z=p?.z??p?.[2];
  if(![x,y,z].every(Number.isFinite))throw TypeError('Expected finite XYZ coordinates');
  return {x,y,z}
}
function separation2(box,x,z){
  const a=Math.max(0,box.min.x-x,x-box.max.x),b=Math.max(0,box.min.z-z,z-box.max.z);
  return a*a+b*b
}
// Horizontal radius of the upright capsule where the box is closest to its axis.
function reach2(box,y,r,h){
  const d=Math.max(0,y+r-box.max.y,box.min.y-(y+h-r));
  return d>=r-eps?0:(r-d)*(r+d)
}
function hit(out,box,t,nx,nz){
  out.box=box;out.time=Math.max(0,t);out.x=nx;out.z=nz
}
// Cast a point against the four faces and circular corners of an inflated XZ box.
function cast(box,x,z,dx,dz,r,out){
  const lo=box.min,hi=box.max;
  if(dx){
    const t=((dx>0?lo.x-r:hi.x+r)-x)/dx,q=z+t*dz;
    if(t>=-eps&&t<=out.time&&q>=lo.z&&q<=hi.z)hit(out,box,t,dx>0?-1:1,0)
  }
  if(dz){
    const t=((dz>0?lo.z-r:hi.z+r)-z)/dz,q=x+t*dx;
    if(t>=-eps&&t<=out.time&&q>=lo.x&&q<=hi.x)hit(out,box,t,0,dz>0?-1:1)
  }
  const a=dx*dx+dz*dz;
  for(let i=0;i<4;i++){
    const u=x-(i&1?hi.x:lo.x),v=z-(i&2?hi.z:lo.z),b=u*dx+v*dz;
    if(b>=0)continue;
    const c=u*u+v*v-r*r,d=b*b-a*c;
    if(d<=Number.EPSILON*b*b*4)continue; // Tangent paths have no inward component.
    const t=c/(Math.sqrt(d)-b);
    if(t<-eps||t>out.time)continue;
    const m=u+dx*t,n=v+dz*t;
    if((i&1?m:-m)<0||(i&2?n:-n)<0)continue;
    const scale=1/Math.hypot(m,n);
    hit(out,box,t,m*scale,n*scale)
  }
}

export class WalkWorld{
  constructor({ground=0,surface='ground'}={}){
    if(!(Number.isFinite(ground)||typeof ground==='function'))throw TypeError('Invalid ground provider');
    this.ground=ground;this.surface=surface;this._boxes=[];this._ids=new Map();this._version=0
  }
  get size(){return this._boxes.length}
  block(id,bounds,surface=id){
    if(!Number.isSafeInteger(id)&&!(typeof id==='string'&&id.length))throw TypeError('Expected a box ID');
    const min=vertex(bounds.min),max=vertex(bounds.max);
    if(min.x>=max.x||min.y>=max.y||min.z>=max.z)throw RangeError('Invalid walk box');
    const index=this._ids.get(id)??this.size;
    this._boxes[index]={id,min,max,surface};this._ids.set(id,index);this._version++;return this
  }
  remove(id){
    const index=this._ids.get(id);
    if(index===undefined)return false;
    const last=this._boxes.pop();this._ids.delete(id);this._version++;
    if(index<this.size){this._boxes[index]=last;this._ids.set(last.id,index)}
    return true
  }
  clear(){this._boxes.length=0;this._ids.clear();this._version++}
  _terrain(x,z){
    const height=typeof this.ground==='function'?this.ground(x,z):this.ground;
    return Number.isFinite(height)?height:NaN
  }
  _occupied(x,y,z,r,h){
    for(let i=0;i<this.size;i++){
      const b=this._boxes[i],reach=reach2(b,y,r,h);
      if(reach>0&&separation2(b,x,z)<reach-eps*r)return b
    }
    return null
  }
  _sweep(x,y,z,r,h,dx,dz,out){
    out.box=null;out.time=1;
    const x0=Math.min(x,x+dx)-r,x1=Math.max(x,x+dx)+r,z0=Math.min(z,z+dz)-r,z1=Math.max(z,z+dz)+r;
    for(let i=0;i<this.size;i++){
      const b=this._boxes[i];
      if(b.max.x<x0||b.min.x>x1||b.max.z<z0||b.min.z>z1)continue;
      const area=reach2(b,y,r,h);
      if(area>0)cast(b,x,z,dx,dz,Math.sqrt(area),out)
    }
    return out.box
  }
  // Upper hemispherical cap. Return the maximum foot height before first head contact.
  _ceiling(x,y,z,r,h){
    let limit=Infinity;
    for(let i=0;i<this.size;i++){
      const b=this._boxes[i];
      if(b.min.y<y+h-r-eps)continue;
      const d=separation2(b,x,z);
      if(d<r*r){
        const top=b.min.y-h+r-Math.sqrt(r*r-d);
        if(top>=y-eps)limit=Math.min(limit,top)
      }
    }
    return limit
  }
  _floor(x,y,z,r,out){
    let level=this._terrain(x,z);
    out.surface=this.surface;
    for(let i=0;i<this.size;i++){
      const b=this._boxes[i];
      if(b.max.y<=level||b.max.y>y+r+eps)continue;
      const d=separation2(b,x,z);
      if(d>=r*r)continue;
      // Keep level support through a tread. On a glancing fall only the cap touches.
      const support=b.max.y<=y+eps?b.max.y:b.max.y-r+Math.sqrt(r*r-d);
      if(support>level&&support<=y+eps){level=support;out.surface=b.surface}
    }
    return level
  }
}

export class Walk{
  constructor(camera,{world,feet,yaw,pitch,radius=.28,height=1.8,eyeHeight=1.62,
    speed=1.65,runSpeed=3.65,response=10,braking=16,stepHeight=.29,maxSlope=Math.PI/4,
    gravity=9.81,jumpHeight=0,sensitivity=.003,turnSpeed=2.15,pitchLimit=1.48,invertY=false,
    stepLength=.72,bob=.023,lean=.026,reducedMotion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches??false,
    onStep}={}){
    this._owns=world===undefined;
    if(this._owns)world=new WalkWorld();
    if(!(world instanceof WalkWorld))throw TypeError('Expected a WalkWorld');
    if(![radius,height,eyeHeight,speed,runSpeed,response,braking,gravity,stepLength,pitchLimit].every(n=>Number.isFinite(n)&&n>0)||
       ![stepHeight,maxSlope,jumpHeight,sensitivity,turnSpeed,bob,lean].every(n=>Number.isFinite(n)&&n>=0)||
       radius<1e-5||height<2*radius||eyeHeight>=height||stepHeight>=height||
       maxSlope>=Math.PI/2||pitchLimit>=Math.PI/2||runSpeed<speed)throw RangeError('Invalid walk options');
    if(onStep!==undefined&&typeof onStep!=='function')throw TypeError('Expected a step callback');
    this.camera=camera;this.world=world;this.radius=radius;this.height=height;this.eyeHeight=eyeHeight;
    this.feet=new Vector3();this.velocity=new Vector3();this._angles=new Euler(0,0,0,'YXZ');
    this._hit={};this._floor={};this._query={};this._point=new Vector3();this._revision=0;
    this._speed=speed;this._run=runSpeed;this._response=response;this._braking=braking;
    this._step=stepHeight;this._grade=Math.tan(maxSlope);this._gravity=gravity;this._jump=Math.sqrt(2*gravity*jumpHeight);
    this._sensitivity=sensitivity;this._turn=turnSpeed;this._limit=pitchLimit;this._invert=invertY?-1:1;
    this._stride=stepLength;this._bob=Math.min(bob,.5*(height-eyeHeight),eyeHeight*.3);this._lean=lean;
    this.onStep=onStep;this.reducedMotion=reducedMotion;this.travelled=this.steps=this.droppedTime=0;
    this.disposed=this.paused=false;
    const a=this._angles.setFromQuaternion(camera.quaternion,'YXZ'),p=camera.position;
    if(!this.teleport(feet??{x:p.x,y:Math.max(p.y-eyeHeight,world._terrain(p.x,p.z)),z:p.z},yaw??a.y,pitch??a.x))
      throw RangeError('Walk start is obstructed')
  }
  teleport(feet,yaw=this.yaw,pitch=this.pitch){
    if(this.disposed)return false;
    const {x,z}=feet;
    if(![x,z,yaw,pitch].every(Number.isFinite)||feet.y!==undefined&&!Number.isFinite(feet.y))
      throw RangeError('Invalid walk pose');
    const w=this.world,r=this.radius,y=feet.y??w._terrain(x,z);
    const level=w._floor(x,y,z,r,this._query);
    if(!Number.isFinite(level)||level>y+eps||w._occupied(x,y,z,r,this.height))return false;
    this.yaw=yaw;this.pitch=clamp(pitch,-this._limit,this._limit);
    this.feet.set(x,Math.max(level,y),z);this.grounded=y<=level+eps;
    this.surface=this.grounded?this._query.surface:null;
    this.stop();this._pose();return true
  }
  sync(){
    const a=this._angles.setFromQuaternion(this.camera.quaternion,'YXZ'),p=this.camera.position;
    return this.teleport(this._point.set(p.x,p.y-this.eyeHeight,p.z),a.y,a.x)
  }
  // Pass through an upright, same-scale doorway without restarting each stride.
  handoff(from,feet,yaw,pitch){
    if(!(from instanceof Walk)||from===this||from.disposed||
       !this.teleport(feet,yaw??from.yaw,pitch??from.pitch))return false;
    const a=this.yaw-from.yaw,c=Math.cos(a),s=Math.sin(a),v=from.velocity;
    this.velocity.set(c*v.x+s*v.z,this.grounded?0:v.y,c*v.z-s*v.x);
    this._phase=from._phase;this._weight=from._weight;this._roll=from._roll;
    this._offset=clamp(from._offset,-Math.min(.4,this.eyeHeight*.4),
      Math.max(0,this.height-this.eyeHeight-this._bob-.01));
    this._pose();return true
  }
  stop(){
    this._revision++;this._seen=-1;this.velocity.set(0,0,0);
    this._phase=this._weight=this._roll=this._offset=0;
    this.blocked=this.stuck=false;this.blocker=null;return this
  }
  _freeze(){
    const vertical=this.velocity.y;
    this.stop();this.velocity.y=vertical;return this
  }
  pause(flag=true){this.paused=this.disposed||flag;if(this.paused)this._freeze();return this}
  _pose(){
    const phase=Math.PI*this._phase,b=this.reducedMotion?0:this._weight*this._bob;
    const sway=Math.sin(phase)*b*.48,roll=this.reducedMotion?0:this._roll+sway*.22;
    const p=this.feet;
    this.camera.position.set(p.x+Math.cos(this.yaw)*sway,p.y+this.eyeHeight+this._offset-Math.cos(2*phase)*b,p.z-Math.sin(this.yaw)*sway);
    this.camera.quaternion.setFromEuler(this._angles.set(this.pitch,this.yaw,roll,'YXZ'))
  }
  // Swim supplies net downward acceleration and a buoyant support height.
  _move(dx,dz,h,gravity=this._gravity,floatAt=-Infinity){
    const p=this.feet,v=this.velocity,w=this.world,r=this.radius,height=this.height,hit=this._hit;
    let x=p.x,y=p.y,z=p.z;
    // At most four contacts per substep, including step-ups and wall slides.
    for(let i=0;i<4&&(Math.abs(dx)>eps||Math.abs(dz)>eps);i++){
      const box=w._sweep(x,y,z,r,height,dx,dz,hit);
      if(!box){x+=dx;z+=dz;break}
      const t=Math.max(0,hit.time-1e-7/Math.hypot(dx,dz));
      x+=dx*t;z+=dz*t;dx*=1-t;dz*=1-t;
      const top=box.max.y;
      if((this.grounded||Math.abs(p.y-floatAt)<=this._step+eps)&&top>=floatAt-eps&&
         top>y+eps&&top<=p.y+this._step+eps&&top<=w._ceiling(x,y,z,r,height)+eps){
        y=top;continue
      }
      this.blocked=true;
      this.blocker={id:box.id,surface:box.surface,normal:{x:hit.x,z:hit.z},reason:'wall'};
      const d=Math.min(0,dx*hit.x+dz*hit.z),speed=Math.min(0,v.x*hit.x+v.z*hit.z);
      dx-=d*hit.x;dz-=d*hit.z;v.x-=speed*hit.x;v.z-=speed*hit.z
    }
    let distance=Math.hypot(x-p.x,z-p.z),floor=w._floor(x,y,z,r,this._floor);
    if(!Number.isFinite(floor)||floor>y+eps&&
       (floor-y>distance*this._grade+eps||floor>w._ceiling(x,y,z,r,height)+eps)){
      const reason=!Number.isFinite(floor)?'void':floor-y>distance*this._grade+eps?'slope':'ceiling';
      x=p.x;y=p.y;z=p.z;v.x=v.z=distance=0;this.blocked=true;
      if(!this.blocker)this.blocker={id:null,surface:this._floor.surface??w.surface,normal:{x:0,z:0},reason};
      floor=w._floor(x,y,z,r,this._floor)
    }
    // Follow short drops on foot. At the shore, stop following submerged treads.
    if((this.grounded||y>p.y+eps)&&floor>=p.y-this._step-eps&&floor>=floatAt-eps){
      this._offset=clamp(this._offset+p.y-floor,-Math.min(.4,this.eyeHeight*.4),Math.max(0,height-this.eyeHeight-this._bob-.01));
      y=floor;v.y=0;this.grounded=true
    }else{
      const next=y+v.y*h-.5*gravity*h*h;
      v.y-=gravity*h;
      if(next<=floor+eps&&v.y<=0){y=floor;v.y=0;this.grounded=true}
      else{
        const ceiling=next>y?w._ceiling(x,y,z,r,height):Infinity;
        y=Math.min(ceiling,Math.max(floor,next));if(next>=ceiling)v.y=0;
        this.grounded=false
      }
    }
    this.surface=this.grounded?this._floor.surface:null;
    this._offset*=Math.exp(-15*h);p.set(x,y,z);this.travelled+=distance;
    return distance
  }
  update(input,dt){return this._advance(input,dt,this,this.grounded)}
  _advance(input,dt,rates,settled){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected nonnegative elapsed seconds');
    if(this.disposed||this.paused)return this;
    if(input.paused)return this._freeze();
    if(!dt)return this;
    const p=this.feet,v=this.velocity,w=this.world;
    this.blocked=false;this.blocker=null;
    const x=input.axis('left','right'),z=input.axis('back','forward'),moving=x!==0||z!==0;
    const jump=rates._jump&&this.grounded&&input.pressed('jump');
    const idle=!moving&&!jump&&settled&&v.x===0&&v.z===0&&this._seen===w._version&&
      typeof w.ground==='number'&&this._lastGround===w.ground&&this._lastMaterial===w.surface;
    this._seen=w._version;this._lastGround=w.ground;this._lastMaterial=w.surface;
    const floor=w._terrain(p.x,p.z);
    const occBox=!idle?w._occupied(p.x,p.y,p.z,this.radius,this.height):null;
    if(!idle&&(!Number.isFinite(floor)||floor>p.y+eps||occBox)){
      this.stop();this.stuck=this.blocked=true;
      this.blocker=occBox
        ? {id:occBox.id,surface:occBox.surface,normal:{x:0,z:0},reason:'occupied'}
        : {id:null,surface:w.surface,normal:{x:0,z:0},reason:!Number.isFinite(floor)?'void':'terrain'};
      return this
    }
    this.stuck=false;
    const elapsed=Math.min(dt,.125),rate=input.down('run')?rates._run:rates._speed;
    this.droppedTime+=dt-elapsed;
    const scale=rate/Math.max(1,Math.hypot(x,z));
    const yaw=-input.delta.x*this._sensitivity-input.axis('lookLeft','lookRight')*this._turn*elapsed;
    const pitch=-input.delta.y*this._sensitivity*this._invert+input.axis('lookDown','lookUp')*this._turn*elapsed;
    this.pitch=clamp(this.pitch+pitch,-this._limit,this._limit);
    if(jump){v.y=rates._jump;this.grounded=false}
    const n=Math.min(16,Math.ceil(elapsed*Math.max(60,2*rate/this.radius))),h=elapsed/n,turn=yaw/n;
    const k=moving?rates._response:rates._braking;
    const mix=-Math.expm1(-k*h),integral=mix/k;
    for(let i=0;i<n;i++){
      const angle=this.yaw+.5*turn,c=Math.cos(angle),s=Math.sin(angle);
      this.yaw+=turn;
      const tx=(c*x-s*z)*scale,tz=-(s*x+c*z)*scale;
      // Exact displacement for dv/dt = k * (target - v) at a constant heading.
      const dx=tx*h+(v.x-tx)*integral,dz=tz*h+(v.z-tz)*integral;
      v.x+=(tx-v.x)*mix;v.z+=(tz-v.z)*mix;
      if(!moving&&v.x*v.x+v.z*v.z<1e-8)v.x=v.z=0;
      if(idle)this._offset*=Math.exp(-15*h);
      const distance=idle?0:this._move(dx,dz,h);
      const walking=this.grounded&&distance>eps;
      this._weight=damp(this._weight,walking?Math.min(1,distance/(h*rates._speed)):0,13,h);
      this._roll=damp(this._roll,walking?-this._lean*clamp((c*v.x-s*v.z)/rates._speed,-1,1):0,11,h);
      if(walking){
        const old=this._phase;
        this._phase=(old+distance/(this._stride*Math.max(1,Math.sqrt(rate/rates._speed))))%2;
        if(Math.floor(old)!==Math.floor(this._phase)){
          const revision=this._revision;
          this.steps++;this.onStep?.(this.surface,this._phase<1?'left':'right',this);
          if(this._revision!==revision)return this
        }
      }
    }
    if(Math.abs(this.yaw)>TAU)this.yaw%=TAU;
    this._pose();return this
  }
  dispose(){
    if(this.disposed)return;
    this.stop();this.onStep=undefined;this.disposed=this.paused=true;
    if(this._owns)this.world.clear()
  }
}
