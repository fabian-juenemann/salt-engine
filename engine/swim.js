import {Walk} from './walk.js';
import {clamp,lerp,smooth} from './math.js';

const rest=1e-6,spring=5.5,damping=2*spring;

export class Swim extends Walk{
  constructor(camera,options={}){
    const {level=0,bounds,eyeHeight=1.62,floatEye=Math.min(.18,eyeHeight*.2),diveEye=Math.min(.72,eyeHeight),
      swimSpeed=1.55,diveSpeed=1.35,riseSpeed=1,onCross}=options;
    if(!Number.isFinite(level)&&typeof level!=='function')throw TypeError('Expected water height or sampler');
    if(onCross!==undefined&&typeof onCross!=='function')throw TypeError('Expected a crossing callback');
    if(![swimSpeed,diveSpeed,riseSpeed,floatEye,diveEye].every(n=>Number.isFinite(n)&&n>0)||
       floatEye>=eyeHeight||diveEye>eyeHeight)throw RangeError('Invalid swim options');
    if(bounds!==undefined&&(!bounds||![bounds.minX,bounds.maxX,bounds.minZ,bounds.maxZ].every(Number.isFinite)||
       bounds.maxX<=bounds.minX||bounds.maxZ<=bounds.minZ))throw RangeError('Invalid water bounds');
    super(camera,options);
    this._water=level;this.onCross=onCross;
    this._bounds=bounds&&{minX:bounds.minX,maxX:bounds.maxX,minZ:bounds.minZ,maxZ:bounds.maxZ};
    this._draft=this.eyeHeight-floatEye;this._band=Math.min(.018,floatEye*.5);
    this._cruise=swimSpeed;this._sink=diveSpeed;this._rise=riseSpeed;
    // Leave room inside the lower cap for the largest stair offset and head bob.
    const clearance=this.radius+Math.min(.4,this.eyeHeight*.4)+this._bob;
    this._maxTuck=Math.max(0,this.eyeHeight-Math.max(diveEye,clearance));
    this._headroom=Math.max(0,this.height-this.eyeHeight-this._bob-.01);
    this._tuck=this._tuckRate=0;this._rates={};
    this._sample();this._cross(true)
  }
  get mode(){
    if(this.underwater)return 'dive';
    if(!this.immersion)return 'dry';
    if(this.grounded)return 'wade';
    const v=this.velocity;
    return v.x*v.x+v.z*v.z>.0025?'swim':'float'
  }
  _sample(refresh=true){
    const b=this._bounds,p=this.feet;
    if(refresh){
      const x=p.x,z=p.z;
      const value=b&&(x<b.minX||x>b.maxX||z<b.minZ||z>b.maxZ)?null:
        typeof this._water==='function'?this._water(x,z):this._water;
      this.level=Number.isFinite(value)?value:null
    }
    this._depth=this.level===null?0:Math.max(0,this.level-p.y);
    this.immersion=Math.min(1,this._depth/this.height)
  }
  _cross(seed){
    const d=this.eyeDepth=this.level===null?null:this.level-this.camera.position.y;
    const was=this.underwater;
    this.underwater=d!==null&&d>(seed?0:was?-this._band:this._band);
    if(!seed&&was!==this.underwater)this.onCross?.(this.underwater,this)
  }
  _pose(){
    super._pose();
    if(this._tuck)this.camera.position.y-=this._tuck
  }
  _freeze(){
    if(this.level===null&&!this._tuck&&this._offset<=this._headroom)return super._freeze();
    // Keep an unfinished stair or head motion continuous across pause and focus loss.
    const offset=this._offset,phase=this._phase,weight=this._weight,roll=this._roll;
    super._freeze();
    this._offset=offset;this._phase=phase;this._weight=weight;this._roll=roll;return this
  }
  _bend(dt){
    const target=this._down?this._maxTuck*smooth(.6*this._draft,this._draft,this._depth):0;
    const old=this._tuck,x=old-target;
    if(!x&&!this._tuckRate)return;
    // Exact critically damped spring, including velocity when reversing mid-stroke.
    const e=Math.exp(-spring*dt),b=this._tuckRate+spring*x;
    this._tuck=target+(x+b*dt)*e;this._tuckRate=(this._tuckRate-spring*b*dt)*e;
    if(Math.abs(x)<rest&&Math.abs(this._tuckRate)<rest){this._tuck=target;this._tuckRate=0}
    this.camera.position.y+=old-this._tuck
  }
  _move(dx,dz,h){
    const depth=this._depth,d=this._draft,v=this.velocity,p=this.feet;
    let gravity=this._gravity,floatAt=-Infinity;
    if(depth>0){
      const t=smooth(0,d,depth);
      if(this._down)gravity=lerp(gravity,6*(this._sink+v.y),t);
      else{
        // Blend water drag in on entry. Limit buoyant thrust below the surface.
        floatAt=this.level-d;
        const gap=p.y-floatAt;
        if(Math.abs(gap)<rest&&Math.abs(v.y)<1e-5){
          // Settle exactly so a stair at the step limit remains climbable.
          if((gap<0&&floatAt<=this.world._ceiling(p.x,p.y,p.z,this.radius,this.height))||
             (gap>0&&floatAt>=this.world._floor(p.x,p.y,p.z,this.radius,this._query)))p.y=floatAt;
          gravity=v.y=0
        }else gravity=clamp(spring*spring*gap,-damping*this._rise*(this._up?1.9:1),gravity)+damping*t*v.y
      }
    }
    const y=p.y,offset=this._offset;
    const distance=super._move(dx,dz,h,gravity,floatAt);
    this._sample(distance>0);
    // Ease down larger pool treads while there is space above the capsule.
    const descending=p.y<y&&(depth>0||this.level!==null&&p.y<=this.level+this._step);
    if(this.grounded&&(offset>this._headroom||descending))
      this._offset=Math.max(this._offset,Math.min(.4,offset+y-p.y)*Math.exp(-15*h));
    if(this._offset>this._headroom){
      const roof=this.world._ceiling(p.x,p.y,p.z,this.radius,this.height);
      this._offset=Math.min(this._offset,this._headroom+Math.max(0,roof-p.y))
    }
    // Track path length at the bottom, but suppress dry gait and footsteps.
    return this._depth>Math.min(d,this.eyeHeight-this._tuck)?0:distance
  }
  update(input,dt){
    if(!Number.isFinite(dt)||dt<=0||this.paused||input.paused)return super.update(input,dt);
    this._sample();
    this._up=input.down('jump');this._down=!this._up&&input.down('dive');
    const depth=this._depth,d=this._draft,revision=this._revision;
    let rates=this,settled=this.grounded;
    if(depth>0){
      // Wading is slowest at half draft. Full immersion allows a swimming stroke.
      const t=smooth(0,d,depth),drag=1-.34*4*t*(1-t);
      rates=this._rates;
      rates._speed=lerp(this._speed,this._cruise,t)*drag;
      rates._run=lerp(this._run,this._cruise*1.2,t)*drag;
      rates._response=lerp(this._response,4.2,t);
      rates._braking=lerp(this._braking,3,t);
      rates._jump=t<.5?this._jump*(1-2*t):0;
      if(!this._down)settled=this.grounded?depth<=d:Math.abs(depth-d)<rest&&this.velocity.y===0
    }
    this._advance(input,dt,rates,settled);
    if(this._revision!==revision)return this;
    this._bend(Math.min(dt,.125));this._cross(false);return this
  }
  teleport(feet,yaw,pitch){
    if(!super.teleport(feet,yaw,pitch))return false;
    // Walk also calls this during construction, before the water sampler exists.
    if(this._water!==undefined){
      if(this._tuck)this.camera.position.y+=this._tuck;
      this._tuck=this._tuckRate=0;this._sample();this._cross(true)
    }
    return true
  }
  sync(){
    const a=this._angles.setFromQuaternion(this.camera.quaternion,'YXZ'),p=this.camera.position;
    if(!super.teleport(this._point.set(p.x,p.y-this.eyeHeight+this._tuck,p.z),a.y,a.x))return false;
    this._tuckRate=0;this._sample();this._cross(true);return true
  }
  handoff(from,feet,yaw,pitch){
    if(!super.handoff(from,feet,yaw,pitch))return false;
    if(from instanceof Swim){
      this._tuck=Math.min(this._maxTuck,from._tuck);
      if(this._maxTuck===from._maxTuck)this._tuckRate=from._tuckRate;
      this._pose()
    }
    this._cross(true);return true
  }
  dispose(){
    super.dispose();this._water=this.onCross=undefined
  }
}
