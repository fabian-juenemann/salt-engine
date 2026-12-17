import {Traffic} from './traffic.js';

// Account for the 0.41 s response before braking, then ease to rest over a
// finite number of ticks. Position uses the NEW speed. For v_k=v(1-k/N)^2
// the remaining distance d/(v*h)=(2N^2-3N+1)/(6N). Solve for z=1/N and use
// just the next speed. Replan each tick without storing a trajectory.
function stopAcceleration(v,d,h,b){
  if(d<=0||v===0&&d<=.003)return -v/h;
  if(d<=v*.38){
    const x=3+6*d/(v*h),z=4/(x+Math.sqrt(x*x-8));
    return v*z*(z-2)/h
  }
  return (Math.sqrt(2*b*Math.max(0,d-.42*v+.04*b))-v)/.41
}

// A driver can anticipate a lower limit or another vehicle even before it
// receives a lane reservation. Keep the original solver's hard upper bounds,
// braking, rights of way and fixed clock. This layer can only slow a proposal.
export class ComfortTraffic extends Traffic {
  constructor({coast=2.1,jerk=3.9,smoothStops=false,...options}={}){
    super(options);
    if(!(Number.isFinite(coast)&&coast>0&&Number.isFinite(jerk)&&jerk>0))
      throw RangeError('Expected positive coasting deceleration and jerk');
    if(typeof smoothStops!=='boolean')throw TypeError('Expected boolean smoothStops');
    this._coast=Math.min(coast,this._brake);
    this._jerk=jerk;
    this._stopCoast=smoothStops?Math.min(this._coast,jerk*.6):0
  }
  _approach(c,h){
    super._approach(c,h);
    const lane=c.lane,v=c.speed,remaining=lane.length-c.distance;
    const b=this._coast,soft=this._stopCoast;
    const edge=soft&&c.plan?c.plan[c.turn]:lane.out.length===1?lane.out[0]:null;
    const next=edge?.to;
    const linked=next&&next.incoming===1&&!next.closed&&next.length>=c.space&&
      (!c.plan||c.plan[c.turn]===edge);
    let target=Math.min(c.cruise,lane.limit);
    if(linked&&next.limit<target)
      target=Math.min(target,Math.sqrt(next.limit**2+2*b*Math.max(0,remaining-.42*v)));
    let stop=lane.stop-c.distance-c.space;
    if(soft){
      if(stop<0)stop=Infinity;
      // A late closure cannot revoke an existing reservation. An open merge
      // with no grant yet is also not a known stop.
      if(!lane.out.length||c.plan&&!edge||next&&!c.claim&&(next.closed||next.length<c.space))
        stop=Math.min(stop,remaining-c.space);
      else if(linked){
        const end=!next.out.length||c.plan&&c.turn+1===c.plan.length;
        const line=end?Math.min(next.length,next.stop):next.stop;
        if(line!==Infinity)stop=Math.min(stop,remaining+line-c.space)
      }
    }
    // Keep measuring across a seam until the rear vehicle crosses it too.
    // The next lane may not have been updated yet. Use its snapshot only.
    let lead=c.ahead,offset=0;
    if(!lead&&linked&&next.tail!==c){lead=next.tail;offset=remaining}
    if(lead){
      let room=offset+lead.distance-(lead===c.ahead?c.distance:0)-c.space;
      if(soft){
        // Blend in a quarter metre of standstill clearance as the queue
        // settles. Anticipate closing speed before the hard gap takes over.
        if(lead.speed<1)stop=Math.min(stop,Math.max(0,room-.25+.4*lead.speed));
        room-=.2*Math.max(0,v-lead.speed)
      }
      const t=b*(this._timeGap+(soft ? .3 : .1));
      target=Math.min(target,Math.sqrt(lead.speed**2+2*b*Math.max(0,room)+t*t)-t)
    }
    if(!soft&&stop>=0)target=Math.min(target,Math.sqrt(2*b*stop));
    // First order speed matching, with a bound on acceleration change.
    // Hard collision limits always win, also on the first frame of a red.
    const a=c.comfort??0,j=this._jerk*h;
    let desired=(target-v)/.41,release=j;
    if(soft&&stop!==Infinity){
      desired=Math.min(desired,stopAcceleration(v,stop,h,soft));
      // On a short approach from rest, reserve the distance needed to
      // unwind positive acceleration before asking for more throttle.
      if(a>0&&desired>0){
        const time=a/this._jerk+h,peak=v+.5*a*time;
        if(stop<(v+a*time/3)*time+peak*(.42+peak/(2*soft)))desired=0
      }
      // Releasing deceleration linearly costs a^2/(2*jerk) of speed. After a
      // late red, ease off faster if needed, only as far as zero acceleration.
      if(a<0&&v>0)release=Math.max(j,Math.min(-a,.6*h*a*a/v))
    }
    const smooth=Math.max(a-j,Math.min(a+release,desired));
    const s=Math.max(0,Math.min(c.proposed,v+Math.max(-this._brake,smooth)*h));
    c.comfort=(s-v)/h;
    if(s<c.proposed){
      c.delta=Math.min(c.delta,s*h);c.proposed=s;c.braking=s<v-1e-6
    }
  }
}
