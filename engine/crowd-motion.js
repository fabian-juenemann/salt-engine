import {TAU,smooth} from './math.js';
import {packSigned4} from './crowd-stream.js';

const halfPi=.25*TAU;

// A closed straight/circular lane. Quantized strides keep pose and ground
// speed continuous around the loop, including adjacent lanes with one clock.
export function walkLane({
  end=20,centre=0,side=1,r=1,guide=r,period=90,stride=1.2,height=1,
  span=halfPi*r+2.5,slow=.25,delay=0,beats=8,amplitude=0,offset=0
}={}){
  if(![end,r,guide,period,stride,height,span].every(x=>Number.isFinite(x)&&x>0)||
    ![centre,slow,delay,amplitude,offset].every(Number.isFinite)||(side!==1&&side!==-1)||
    !Number.isSafeInteger(beats)||beats<0||slow<0||slow>=1||delay<0||delay>=1)
    throw RangeError('Bad walking lane or pace');
  const length=end*4+TAU*guide,cycles=Math.max(1,Math.round(length/(stride*height)));
  const tempo=beats*TAU/period,lane=halfPi*(r-guide);
  if(!Number.isFinite(length)||!Number.isSafeInteger(cycles)||Math.abs(amplitude*tempo)*1.88>=length/period||
    span>length*.25||1-slow+1.5*Math.min(0,lane)/span<=0)
    throw RangeError('Lane reverses or its support intervals overlap');
  height=length/(cycles*stride);
  return {end,centre,side,r,length,cycles,height,width:height,period,stride,offset,station:0,
    span,lane,slow,delay,tempo,amplitude,x:0,z:0,sin:0,cos:1,speed:0,phase:0,d:0,turn:0,face:1}
}

// Distances on the common walk clock map monotonically to the actual
// lane arc. Its derivative is the local change in physical step length.
function station(v,d,rate){
  const u=Math.min(1,Math.abs(d)/v.span),k=v.slow*(1-u);
  const scale=1-k*(1-u)*(1+2*u);
  const spread=u*(1.5-.5*u*u);
  if(rate)v.speed=rate*(scale+6*k*u*u+1.5*v.lane*(1-u*u)/v.span);
  return d*scale+Math.sign(d)*v.lane*spread
}

export function advanceLane(v,seconds){
  if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Bad lane clock');
  const {length,r,end,centre,side,cycles,tempo,amplitude,period}=v;
  const t=seconds%period;
  // Analytic integral of two gentle variations in pace. Using actual arc
  // distance also keeps the steps in sync when the walker slows into a turn.
  const sway=t*tempo,walk=1+t/period-v.delay;
  const S=Math.sin(sway),C=Math.cos(sway);
  const p=length*walk+amplitude*(1-C+.44*S*S);
  const rate=length/period+amplitude*tempo*S*(1+.88*C);
  const half=length*.5,lap=p%length,face=v.face=lap<half?1:-1;
  const arc=halfPi*r;
  const d0=v.station=lap%half-.5*half;
  const d=v.d=station(v,d0,rate),a=Math.abs(d);
  const step=p*cycles/length+v.offset;
  v.phase=step-Math.floor(step);
  if(a<arc){
    v.x=face*(end+r*Math.cos(d/r));v.z=centre+side*face*r*Math.sin(d/r)
  }else{
    v.x=face*(end+arc-a);v.z=centre+side*face*Math.sign(d)*r
  }
  // Soften the change from straight to circular heading. The shoulders
  // anticipate the bend while each shoe still follows its own support point.
  const edge=.24;
  if(a<arc+edge){
    const theta=(a<arc-edge?d:Math.sign(d)*(arc-(arc+edge-a)**2/(4*edge)))/r;
    v.sin=-face*Math.sin(theta);v.cos=side*face*Math.cos(theta)
  }else{v.sin=-face*Math.sign(d);v.cos=0}
  v.turn=-side*smooth(arc+.72,arc-.25,Math.abs(d+.21));
  return v
}

// Anchor a foot at its own arc station, then express its rigid transform in
// the moving body's local frame. x is scaled by width, z by height. Subtract
// the identity so that straight runs use an all-zero correction.
export function laneFoot(v,forward,out,i,phase,lead,lateral=0){
  const {r,face,side,sin,cos,stride}=v,arc=halfPi*r;
  // A linearly filtered atlas moves the toe just before it visibly clears
  // the ground. Keep that short transition at the rolling support station.
  let extra=0,slide=0;
  if(phase>.61){
    const edge=Math.min(phase-.61,1-phase);
    if(edge<.046){
      const lock=lead+stride*((phase>.8?1:0)-phase);
      const weight=smooth(.046,.017,edge);
      extra=(lock-forward)*weight*v.height;
      slide=lateral*weight*v.width
    }
  }
  if(Math.abs(v.station)>v.span+.82)return packSigned4(out,i,slide,extra,0,0);
  const z=forward*v.height,at=station(v,v.station+z+extra);
  const s=Math.abs(at)<arc?Math.sin(at/r):Math.sign(at);
  const c=Math.abs(at)<arc?Math.cos(at/r):0;
  const x=face*(v.end+r*c-Math.max(0,Math.abs(at)-arc))-v.x;
  const y=v.centre+side*face*r*s-v.z;
  const ds=-face*(s*cos+side*c*sin),dc=face*(side*c*cos-s*sin);
  // Use the positive branch for backward-facing feet. Preserve zero on
  // straight runs, including the exact opposite (reserve the first code).
  const correction=dc>=0?dc-1:Math.max(1/32767,dc+1);
  return packSigned4(out,i,x*cos-y*sin-ds*z+dc*slide,x*sin+y*cos-dc*z-ds*slide,ds,correction)
}

export const laneFootGLSL=`
  mat2 footRotationDelta(vec4 arc){
    float dc=arc.w>0.?arc.w-2.:arc.w;
    return mat2(dc,-arc.z,arc.z,dc);
  }
  vec2 footDelta(vec2 p,vec4 arc,vec2 scale){
    return (arc.xy+footRotationDelta(arc)*(p*scale))/scale;
  }
`;

// Two samples within each half cycle can mark arbitrary contact events.
// The shader and CPU sockets apply the same inverse of this time warp.
export function contactClock({sample=.125,contact=.11,offset=1/6}={}){
  if(![sample,contact].every(x=>Number.isFinite(x)&&Math.fround(x)>0&&Math.fround(x)<.5)||!Number.isFinite(offset))
    throw RangeError('Contact times must lie inside a half cycle');
  const a=contact/sample,b=(.5-contact)/(.5-sample);
  if(![a,b].every(x=>Number.isFinite(Math.fround(x))&&Math.fround(x)>0))throw RangeError('Bad contact scale');
  const phaseShift=offset-Math.floor(offset);
  function bakePhase(f){
    const half=f<.5?0:.5,x=f-half;
    return half+(x<sample?a*x:contact+(x-sample)*b)
  }
  function posePhase(t){
    const cycle=t+phaseShift,phase=cycle-Math.floor(cycle),half=phase<.5?0:.5,x=phase-half;
    return half+(x<contact?x/a:sample+(x-contact)/b)
  }
  const gl=x=>Number.isInteger(x)?x+'.':String(x);
  const glsl=`
    float posePhase(float cycle){
      float p=fract(cycle+${gl(phaseShift)});
      float halfCycle=.5*step(.5,p),q=p-halfCycle;
      return halfCycle+${a<=b?'min':'max'}(q/${gl(a)},${gl(sample)}+(q-${gl(contact)})/${gl(b)});
    }`;
  return {bakePhase,posePhase,glsl}
}

export function gesturePulse(t,a,b,c,d){return smooth(a,b,t)*smooth(d,c,t)}

// Cues are [attack start, attack end, release start, release end, weight].
// Evaluate events directly at the requested time, without playback history.
export function gestureCues(channels){
  const tracks=Object.entries(channels);
  for(const [name,events] of tracks){
    if(['constructor','prototype','__proto__'].includes(name)||!Array.isArray(events)||
      events.some(e=>!Array.isArray(e)||e.length<4||e.length>5||!e.every(Number.isFinite)||
        !(e[0]<e[1]&&e[1]<=e[2]&&e[2]<e[3])))throw TypeError('Invalid gesture channel '+name)
  }
  return (row,t)=>{
    for(let i=0;i<tracks.length;i++){
      const events=tracks[i][1];
      let value=0;
      for(let j=0;j<events.length;j++){
        const e=events[j];
        value+=(e[4]??1)*gesturePulse(t,e[0],e[1],e[2],e[3])
      }
      row[tracks[i][0]]=value
    }
    return row
  }
}

// Reuse a sorted reference array for many searches. Small groups stay in
// input order. For large groups binary search bounds each encounter window.
const byX=(a,b)=>a.x-b.x;
function lower(rows,x){
  let a=0,b=rows.length;
  while(a<b){
    const i=Math.floor((a+b)*.5);
    if(rows[i].x<x)a=i+1;else b=i
  }
  return a
}

export class LaneSweep{
  constructor(threshold=128){
    if(!Number.isSafeInteger(threshold)||threshold<0)throw RangeError('Bad sweep threshold');
    this.threshold=threshold;this._ordered=[];this.rows=this._ordered;this._sorted=false;
    this.start=this.end=0
  }
  update(rows){
    this._sorted=rows.length>=this.threshold;
    if(this._sorted){
      const a=this._ordered;
      a.length=rows.length;
      for(let i=0;i<rows.length;i++)a[i]=rows[i];
      a.sort(byX);this.rows=a
    }else{this._ordered.length=0;this.rows=rows}
    this.start=0;this.end=rows.length;return this
  }
  window(lo,hi){
    if(this._sorted){
      this.start=lower(this.rows,lo);this.end=lower(this.rows,hi)
    }
    return this
  }
}

// Local social response, attenuated before a corner. A positive or negative
// result drives a short head turn and can also modulate an acknowledgement.
export function passingGlance(v,others){
  if(v.partner||v.offset<.42||Math.abs(v.turn)>=.45||Math.abs(v.sin)<.85)return 0;
  let glance=0,rows=others,start=0,end=rows.length;
  if(others instanceof LaneSweep){
    const reach=3.75/Math.abs(v.sin);
    others.window(v.x-reach,v.x+reach);
    rows=others.rows;start=others.start;end=others.end
  }
  for(let i=start;i<end;i++){
    const other=rows[i],ahead=(other.x-v.x)*v.sin;
    if(ahead<-.15||ahead>3.74||v.side!==other.side||v.sin*other.sin>=-.85)continue;
    const lateral=(v.z-other.z)*v.sin;
    glance+=Math.sign(lateral)*gesturePulse(ahead,-.15,.85,1.74,3.74)*smooth(2.5,1.17,Math.abs(lateral))*
      smooth(.85,1,-v.sin*other.sin)
  }
  return glance*smooth(.45,0,Math.abs(v.turn))
}
