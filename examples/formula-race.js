import {Vehicle} from '../engine/vehicle.js';
import {clamp,smooth} from '../engine/math.js';
import {pursuitSteering,speedEnvelope} from '../engine/road-loop.js';
import {GhostLap,ghostTime,sampleGhost,validGhost} from '../engine/ghost-lap.js';
import {FormulaTrack,deltaAlong,wrap} from './formula-track.js';

export function clockText(seconds){
  if(!Number.isFinite(seconds))return '–:––.–––';
  const ms=Math.max(0,Math.floor(seconds*1000));
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0')
}

// A speed envelope is a target for real steering, brake and throttle inputs.
// Eliminate jumps in curvature, then propagate braking backwards and
// acceleration forwards around the seam of the closed circuit.
export function paceNotes(track,vehicle,pace=1){
  const wet=track.wetness,tyre=vehicle.grip*(1-.30*wet);
  const steer=vehicle.steering/(Math.max(.0001,vehicle.steerFalloff)*vehicle.wheelbase);
  const limit=Math.min(11.25,tyre*6.65,steer*.68);
  const power=Math.min(1,vehicle.torque*vehicle.gearing/800);
  const lateral=limit*(1-.24*wet)*Math.min(1.02,pace)**2;
  const braking=Math.min(8.4,vehicle.brakeForce*5,tyre*5.25)*(1-.18*wet);
  return speedEnvelope(track,{lateral,maxSpeed:78*pace,braking,acceleration:4.8*power})
}

export function recordKey(scene){
  // Separate incompatible layouts, weather and vehicle setups. Appearance
  // edits can reuse a lap. No save data or player IDs are sent anywhere.
  const {livery,...physics}=scene.vehicle;
  const src=JSON.stringify([scene.world.course,scene.environment.wetness,physics,scene.race.sectors]);
  let hash=2166136261;
  for(let i=0;i<src.length;i++)hash=Math.imul(hash^src.charCodeAt(i),16777619);
  return 'salt.formula.1.'+(hash>>>0).toString(36)
}

export class FormulaSession {
  constructor(scene,best=null){
    this.scene=scene;
    this.track=new FormulaTrack(scene.world.course,scene.environment.wetness);
    this.pace=paceNotes(this.track,scene.vehicle,scene.race.pace);
    this.best=validGhost(best,this.track.length,{splitCount:2})?best:null;
    this._record=null;
    this.splits=scene.race.sectors.map(x=>x*this.track.length);
    this.projected={};this.target={};this.command={};this.input={};
    this.vehicle=new Vehicle({...scene.vehicle,hz:120,maxSteps:24,ground:this.track,afterStep:(v,h)=>this._tick(v.state,h)});
    this.assist=scene.controls.assist;
    this.changed=0;
    this.reset()
  }
  // A showroom or guided tour never records a best lap. Allocate the
  // recorder on the first manual launch and reuse it across restarts.
  get record(){return this._record??=new GhostLap()}
  _place(distance){
    const p=this.track.at(distance,0,this.projected);
    this.vehicle.reset({x:p.x,z:p.z,yaw:Math.atan2(p.tx,p.tz)});
    this.previous=p.s;this.turn=0;
    this.command.throttle=this.command.brake=this.command.steer=this.command.handbrake=0;
    this.command.reverse=false;
    this.camCut=(this.camCut||0)+1
  }
  reset(){
    this.mode='ready';this.countdown=0;this.guided=false;
    this.elapsed=0;this.lapStart=0;this.lapTime=0;this.last=null;this.completed=0;
    this.progress=-this.scene.race.grid;this.furthest=0;this.started=false;
    this.valid=true;this.times=[];this.split=0;this.results=[];this.splitNotice=null;
    this.hits=0;this.impact=0;this.offTime=0;this.backwards=false;this.recovered=0;
    this._record?.reset();this._place(this.progress);return this
  }
  launch(guided=false){
    this.reset();this.guided=guided;this.valid=!guided;
    if(!guided)this.record.reset();
    this.mode='lights';this.countdown=2.5;
    return this
  }
  recover(){
    if(this.mode!=='running')return;
    if(this.started){this.progress=Math.max(0,this.furthest-2);this.valid=false}
    else this.progress=-this.scene.race.grid;
    this._place(this.progress);this.offTime=0;this.backwards=false;this.recovered++
  }
  advance(dt,inputs){
    if(this.mode==='lights'){
      this.countdown-=dt;
      if(this.countdown>0)return;
      dt=-this.countdown;this.countdown=0;this.mode='running';
      this.input=inputs;this._drive(this.vehicle.state,0)
    }
    if(this.mode!=='running')return;
    this.input=inputs;
    const car=this.vehicle,ticks=car.clock.ticks,elapsed=this.elapsed;
    // Vehicle skips its contact callback at rest. Sample the live controls
    // before it decides whether this frame can stay asleep.
    if(car.sleeping)this._drive(car.state,1/120);
    car.advance(dt,this.command);
    if(car.sleeping&&this.mode==='running'){
      const idle=elapsed+(car.clock.ticks-ticks)/120;
      if(idle>this.elapsed){
        this.elapsed=idle;
        if(this.started){
          this.lapTime=idle-this.lapStart;
          if(!this.guided)this.record.take(car.state,this.lapTime,this.furthest)
        }
      }
    }
  }
  _drive(s,h){
    const p=this.projected,o=this.command,c=this.input,car=this.vehicle,v=s.speed;
    const i=Math.floor(p.s/this.track.ds)%this.track.count;
    const aid=this.guided?1:this.assist*smooth(3,14,v)*(this.backwards?0:1);
    let guide=0;
    if(aid){
      const aim=this.track.at(p.s+6+.41*Math.max(0,v),0,this.target);
      guide=pursuitSteering(s,aim.x-s.x,aim.z-s.z,car)
    }
    const target=this.targetSpeed=this.pace[i];
    if(this.guided){
      o.steer=guide;o.throttle=clamp((target-v)*.34+.32);o.brake=clamp((v-target)*.18);
      o.handbrake=0;o.reverse=false;return
    }
    const raw=c.steer||0;
    const response=Math.abs(raw)>Math.abs(this.turn)?8:13;
    this.turn+=clamp(raw-this.turn,-h*response,h*response);
    // Keep a full manual steering range. A neutral stick can damp small
    // deviations but cannot complete a turn on the player's behalf.
    o.steer=clamp(this.turn+aid*(1-Math.abs(this.turn))*guide,-1,1);
    const excess=v-1.11*target-1;
    o.throttle=(c.throttle||0)*(1-aid*smooth(-.5,4,excess));
    o.brake=Math.max(c.brake||0,aid*smooth(0,6,excess));
    o.reverse=!!c.reverse;o.handbrake=c.handbrake||0
  }
  _guard(s,p){
    // Even an entirely sideways car cannot reach the wall from here.
    const width=.5*this.vehicle.track+.26,reach=1.77;
    if(Math.abs(p.u)+width+reach<this.track.wall)return;
    const sign=Math.sign(p.u),nx=p.tz*sign,nz=-p.tx*sign;
    const across=nx*Math.sin(s.yaw)+nz*Math.cos(s.yaw);
    const extent=width+reach*Math.abs(across);
    const overlap=Math.abs(p.u)+extent-this.track.wall;
    if(overlap<=0)return;
    s.x-=nx*(overlap+.002);s.z-=nz*(overlap+.002);
    const incoming=s.vx*nx+s.vz*nz;
    if(incoming<=0)return;
    const tangent=s.vx*p.tx+s.vz*p.tz;
    const loss=Math.sign(tangent)*Math.min(Math.abs(tangent)*.22,incoming*.36);
    const mass=this.vehicle.mass;
    this.vehicle.impulse(-mass*(nx*incoming*1.18+p.tx*loss),0,-mass*(nz*incoming*1.18+p.tz*loss));
    s.yawRate=clamp(s.yawRate*.58-sign*Math.sign(tangent)*Math.min(.5,incoming*.06),-1.6,1.6);
    if(incoming>1.8){this.hits++;this.impact=Math.max(this.impact,incoming);this.valid=false}
  }
  _cross(s,time){
    if(this.started){
      const seconds=time-this.lapStart;
      if(!this.guided)this.record.take(s,seconds,this.track.length,true);
      const improved=this.valid&&(!this.best||seconds<this.best.time);
      if(improved){
        this.best=this.record.save(seconds,this.times);
        this.changed++
      }
      this.last={seconds,valid:this.valid,improved,splits:this.times.slice()};
      this.results.push(this.last);this.completed++;
      this.progress-=this.track.length;
      if(this.guided||this.completed===this.scene.race.laps){
        this.mode='finished';this.lapTime=seconds;this.splitNotice=null;return
      }
      this.splitNotice={time,seconds,number:3,valid:this.valid,improved}
    }
    this.started=true;this.lapStart=time;this.split=0;this.times=[];this.furthest=0;
    this.valid=!this.guided;this.offTime=0;
    if(!this.guided){this.record.reset();this.record.take(s,0,0)}
  }
  _tick(s,h){
    if(this.mode!=='running')return;
    this.elapsed+=h;
    const t=this.track,p=t.project(s.x,s.z,this.projected),diff=deltaAlong(p.s,this.previous,t.length);
    this.previous=p.s;
    this.progress+=diff;
    this.backwards=s.vx*p.tx+s.vz*p.tz< -2;
    this.impact=Math.max(0,this.impact-50*h);
    this._guard(s,p);
    if(Math.abs(p.u)>t.half+t.curb+.4){this.offTime+=h;if(this.offTime>.2)this.valid=false}
    else this.offTime=0;
    if(diff>0){
      const next=this.started?t.length:0;
      if(this.progress>=next&&this.progress-diff<next)this._cross(s,this.elapsed-h*(this.progress-next)/diff)
    }
    if(this.mode==='finished')return;
    if(this.started){
      this.lapTime=this.elapsed-this.lapStart;
      this.furthest=Math.max(this.furthest,this.progress);
      if(this.split<2&&this.progress>=this.splits[this.split]&&diff>0){
        const seconds=this.lapTime-h*(this.progress-this.splits[this.split])/diff;
        this.times.push(seconds);
        this.splitNotice={time:this.elapsed,number:++this.split,seconds,valid:this.valid,
          delta:this.best?seconds-this.best.splits[this.split-1]:null}
      }
      if(!this.guided)this.record.take(s,this.lapTime,this.furthest)
    }
    this._drive(s,h)
  }
  ghostAt(out){
    return this.started&&this.scene.race.ghost&&!this.guided&&sampleGhost(this.best,this.lapTime,out)
  }
  delta(){
    if(!this.started||this.progress<1||this.guided)return null;
    const at=ghostTime(this.best,this.progress);
    return at===null?null:this.lapTime-at
  }
  report(){
    const p=this.projected,s=this.vehicle.state;
    return {mode:this.mode,guided:this.guided,laps:this.completed,timer:this.lapTime,
      valid:this.valid,best:this.best?.time??null,elapsed:this.elapsed,split:this.split,
      speed:s.speed,gear:s.gear,rpm:s.rpm,metres:p.s,lateral:p.u,wrongWay:this.backwards,
      impacts:this.hits,recovered:this.recovered,driveTicks:this.vehicle.clock.ticks,dropped:this.vehicle.clock.dropped}
  }
}
