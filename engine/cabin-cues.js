import {random,TAU} from './math.js';

const rate=12000;
const flashRate=8.1/TAU;

// Use the same edge for the outside bulbs, dashboard and contact sound.
export function indicatorPulse(side,time,hz=flashRate){
  return side&&Math.sin(time*(hz*TAU))>.02?side:0
}

// Generate directly into the final mono PCM. One transient and one rubber
// half-stroke share the mixer's ordinary cache and eviction policy.
function clip(context,blade){
  const buffer=context.createBuffer(1,blade?6000:792,rate);
  const samples=buffer.getChannelData(0),rand=random(blade?428:337);
  let low=0,mid=0,motor=0;
  for(let i=0;i<samples.length;i++){
    const t=i/rate,v=2*rand()-1;
    low+=.06*(v-low);mid+=.35*(v-mid);
    if(blade){
      const speed=Math.sin(t*TAU),joint=t*320*Math.exp(-t*120);
      motor+=(84+67*speed+27*low)*TAU/rate;
      samples[i]=speed*(.39*low+.24*(mid-low)+.047*Math.sin(motor))+joint*(.18*mid+.08*Math.sin(motor))
    }else{
      const fade=Math.min(t*3800,1)*Math.exp(-t*116);
      samples[i]=fade*(.41*mid+.34*Math.sin(1870*t)+.18*Math.sin(7690*t))
    }
  }
  return buffer
}

export function createCabinCues({
  group='cabin',relay='cabin-relay',sweep='cabin-sweep',gain=1,hz=flashRate
}={}){
  if(![group,relay,sweep].every(s=>typeof s==='string'&&s.length)||relay===sweep||
    !(Number.isFinite(gain)&&gain>=0&&Number.isFinite(hz)&&hz>0))
    throw RangeError('Expected cabin group, distinct sound keys, nonnegative gain and positive blink rate');
  let mix,stroke=0,light=0,clicks=0,wipes=0,disposed=false;
  function play(key,pitch,volume,blade){
    if(!mix.has(key)){
      // Secondary cues must never evict a scene's preloaded sounds.
      const {used,limit}=mix.report();
      if(limit-used<(blade?6000:792)*4)return false;
      mix.add(key,clip(mix.context,blade))
    }
    return mix.play(key,{group,priority:2,pitch,volume:gain*volume})
  }
  function stop(){
    if(mix&&!mix.closed)mix.stopGroup(group,.026);
    mix=null;light=stroke=0
  }
  function update(mixer,pane,side=0,time=0){
    if(disposed)return;
    if(!mixer||mixer.closed||mixer.muted||mixer.paused||!gain){if(mix)stop();return}
    const current=pane?.stroke??0,seconds=pane?.strokeDuration;
    if(!Number.isFinite(time)||!Number.isInteger(side)||Math.abs(side)>1||
      !Number.isInteger(current)||Math.abs(current)>1||
      current&&!(Number.isFinite(seconds)&&seconds>0&&Number.isFinite(.5/seconds)&&.5/seconds>=.001))
      throw RangeError('Invalid cabin time, indicator, stroke or half-stroke duration');
    if(mix&&mix!==mixer)stop();
    mix=mixer;
    const pulse=indicatorPulse(side,time,hz);
    if(light!==pulse&&play(relay,pulse?1.12:.87,pulse?.186:.135,false))clicks++;
    light=pulse;
    if(current&&current!==stroke&&play(sweep,.5/seconds,current>0?.184:.147,true))wipes++;
    stroke=current
  }
  return {update,stop,dispose(){stop();disposed=true},report:()=>({wipes,clicks})}
}
