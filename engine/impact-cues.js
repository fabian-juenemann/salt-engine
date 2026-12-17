import {Vector3,Vector4,Quaternion} from 'three';
import {PoseTrack} from './replay.js';
import {clamp,smooth} from './math.js';

// Advance a dedicated fixed-step world once. Only the compact pose recording
// and copied contact events are needed when scrubbing the finished sequence.
export function bakeImpacts(world,bodies,{seconds=6,maxBytes=4194304,interval=.032,maxHits=2048}={}){
  const {step,time:start,dropped}=world.clock,n=Math.floor(seconds/step+1e-9);
  if(!Number.isSafeInteger(n)||n<1||!(interval>=0&&Number.isFinite(interval))||
    !Number.isSafeInteger(maxHits)||maxHits<0)throw RangeError('Bad impact bake');
  const selected=new Set(bodies);
  if(!selected.size||selected.size!==bodies.length||bodies.some(body=>!world.views.has(body)))
    throw TypeError('Expected distinct bodies from this world');
  const poses=new PoseTrack(bodies.length,{seconds,hz:1/step,maxBytes});
  if(poses.capacity<=n){poses.dispose();throw RangeError('Pose budget too small for the entire take')}
  const hits=[];
  let omitted=0;
  function impact(speed,a,b){
    const body=selected.has(a)?a:selected.has(b)?b:null,at=world.clock.time-start;
    if(!body||hits.length&&at-hits[hits.length-1].at<interval)return;
    if(hits.length>=maxHits){omitted++;return}
    hits.push({at,speed,position:body.position.toArray()})
  }
  function record(dt,t){
    for(let i=0;i<bodies.length;i++)poses.write(i,bodies[i].position,bodies[i].quaternion);
    poses.capture(t-start)
  }
  try{
    record(0,start);
    world.after.add(record);world.impactHandlers.add(impact);
    for(let i=0;i<n;i++)world.advance(step);
    return {poses,hits,dropped:world.clock.dropped-dropped,omitted}
  }catch(error){poses.dispose();throw error}
  finally{world.after.delete(record);world.impactHandlers.delete(impact)}
}

// Find first crossing even if the world clock holds on a contact for a while.
export function impactTimes(track,hits,start,end){
  if(!(end>=start&&start>=0&&Number.isFinite(end)))throw RangeError('Bad impact interval');
  const low=track.sample(start).world.time,high=track.sample(end).world.time,out=[];
  for(const hit of hits){
    if(!Number.isFinite(hit.at))throw RangeError('Bad contact time');
    if(hit.at<=low||hit.at>high)continue;
    let a=start,b=end;
    for(let i=0;i<26;i++){
      const m=(a+b)*.5;
      if(track.sample(m).world.time<hit.at)a=m;else b=m
    }
    out.push({hit,at:b-start,soundScale:track.sample(b).sound.scale})
  }
  return out
}

export class ImpactRings{
  constructor(hits,{count=3,duration=1.17,speed=3.5}={}){
    if(!(Number.isInteger(count)&&count>=1&&count<=64&&duration>0&&speed>0&&Number.isFinite(duration+speed))||
      hits.some((h,i)=>!Number.isFinite(h.at)||i&&h.at<hits[i-1].at||
        !Number.isFinite(h.speed)||!Number.isFinite(h.position?.[0]+h.position?.[2])))
      throw RangeError('Bad impact rings');
    this.hits=hits;this.duration=duration;this.speed=speed;
    this.rings=Array.from({length:count},()=>new Vector4(0,0,0,0))
  }
  seek(time,still=false){
    if(!Number.isFinite(time))throw RangeError('Bad ring time');
    const {hits,rings,duration}=this;
    let lo=0,hi=still?0:hits.length,j=0;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(hits[mid].at<=time)lo=mid+1;else hi=mid
    }
    for(let i=lo-1;i>=0&&j<rings.length;i--){
      const hit=hits[i],age=time-hit.at;
      if(age>duration)break;
      const power=clamp(hit.speed/5)*smooth(0,Math.min(.041,duration*.1),age)*(1-smooth(Math.min(.22,duration*.5),duration,age));
      rings[j++].set(hit.position[0],hit.position[2],age*this.speed,power)
    }
    while(j<rings.length)rings[j++].w=0;
    return rings
  }
}

// Reapply from the clean pose if the camera has not been moved since the
// last sample. A live orbit or shot controller may write a new pose first.
export class ImpactCamera{
  constructor(camera){
    this.camera=camera;this.eye=new Vector3();this.turn=new Quaternion();
    this.lastEye=new Vector3();this.lastTurn=new Quaternion();this.active=false
  }
  seek(elapsed,strength=1,distance){
    if(!Number.isFinite(elapsed)||!Number.isFinite(strength)||strength<0||
      distance!==undefined&&(!Number.isFinite(distance)||distance<0))throw RangeError('Bad camera impulse');
    const c=this.camera;
    if(this.active&&this.lastEye.equals(c.position)&&this.lastTurn.equals(c.quaternion)){
      c.position.copy(this.eye);c.quaternion.copy(this.turn)
    }
    this.active=elapsed>=0&&strength>0;
    if(this.active){
      this.eye.copy(c.position);this.turn.copy(c.quaternion);
      const k=smooth(0,.84,elapsed)*(1-smooth(1.48,3.2,elapsed))*strength;
      const tremor=elapsed<.26?0:Math.exp(-3.17*(elapsed-.26))*strength;
      c.translateZ(-Math.min(.95,(distance??c.position.length())*.065)*k);
      c.translateY(-.211*k+.057*tremor*Math.sin(39*elapsed));
      c.rotateZ(.006*tremor*Math.sin(27*elapsed));
      this.lastEye.copy(c.position);this.lastTurn.copy(c.quaternion)
    }
    return this
  }
}
