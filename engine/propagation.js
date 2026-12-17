import {Vector3} from 'three';
import {clamp,smooth} from './math.js';
import {soundTransfer} from './soundscape.js';

// Artistic device responses, never measurements of specific hardware.
// Each row has a default range in meters, followed by up to two filters.
const devices={
  natural:[24],
  car:[35,['lowshelf',145,7],['lowpass',7200,0,-2]],
  handheld:[15,['highpass',420,0,-3],['lowpass',5400,0,-2]],
  loudspeaker:[52,['highpass',155,0,-3],['peaking',1800,6,1.05]]
};
// Throttle new sources as well as running ones. When all rays for this
// frame were used, begin muffled until a path can be confirmed.
const untested={obstruction:1,via:null};
function range(n,min=0,max=1){
  if(!(Number.isFinite(n)&&n>=min&&n<=max))throw RangeError('Sound propagation parameter out of range');
  return n
}
function count(n,min,max){
  if(!Number.isSafeInteger(n))throw RangeError('Invalid sound budget');
  return range(n,min,max)
}
function point(source,v){
  if(source?.isObject3D)source.getWorldPosition(v);
  else if(source?.x!==undefined)v.copy(source);
  else if(source?.length===3)v.fromArray(source);
  else throw TypeError('Expected object, vector or triple');
  if(!Number.isFinite(v.x+v.y+v.z))throw RangeError('Invalid source position');
  return v
}
function weather(frame,out){
  const x=range(frame.windX??0,-1,1),z=range(frame.windZ??0,-1,1);
  const shelter=range(frame.shelter??0),underwater=range(frame.underwater??0);
  out.windX=x;out.windZ=z;out.shelter=shelter;out.underwater=underwater;return out
}

function passagePath(options){
  const via=new Vector3();
  return {via,far:new Vector3(),folded:new Vector3(),settings:{...options,trace:{via,obstruction:.16}}}
}
// A point aperture has two physical legs. The near one sets the pan.
// The far one sets the speaker's off-axis gain in its own world frame.
// Subtracting the translated source from via gives exactly far - source.
function transfer(ear,source,options,target,route){
  const gate=options.passage;
  if(!gate)return soundTransfer(ear,source,options,target);
  if(options.portal||options.trace)throw TypeError('Expected only one propagation route');
  if(!gate.entry?.isObject3D||!gate.exit?.isObject3D||gate.entry===gate.exit)
    throw TypeError('Expected distinct portal frames');
  const {via,far,folded,settings}=route??passagePath(options);
  point(gate.entry,via);point(gate.exit,far);point(source,folded).sub(far).add(via);
  settings.underwater=options.underwater;
  const result=soundTransfer(ear,folded,settings,target);
  // There is no straight-line distance between disjoint world origins.
  result.distance=result.path;
  if(gate.disposed||gate.enabled===false)result.gain=0;
  return result
}

// Weight the signed wind on the final leg by exposure. Nearby, sheltered
// and occluded sources keep their original response. The panner still
// performs inverse-distance attenuation once at the apparent position.
function solve(ear,source,options,air,target,route){
  const speaker=options.speaker??'natural';
  if(!Object.hasOwn(devices,speaker))throw RangeError('Unknown playback device');
  const strength=range(options.projection??.5),base=range(options.reach??devices[speaker][0],.1,10000);
  const exposure=(1-range(options.sourceShelter??0))*(1-air.shelter)*(1-air.underwater);
  const r=transfer(ear,source,options,target,route),p=r.position,d=r.path;
  const along=d?clamp(((ear.x-p.x)*air.windX+(ear.z-p.z)*air.windZ)/d,-1,1):0;
  const wind=along*exposure*(1-r.occlusion)*smooth(1,Math.max(3,base*.67),d);
  const reach=base*(.6+.8*strength)*(1+.34*wind);
  const fraction=clamp(d/reach);
  const edge=1-smooth(.53,1,fraction);
  r.gain*=edge*2**((strength-.5)*1.6+.54*wind);
  r.occlusion=1-(1-r.occlusion)*(1-.18*fraction*fraction)*(1+.33*Math.min(0,wind));
  r.speaker=speaker;r.wind=wind;r.reach=reach;r.travel=d/343;
  return r
}

export function propagationProfile(listener,source,options={}){
  return solve(point(listener,new Vector3()),source,options,weather(options,{}))
}

// Insert after the gain of this newly created Salt voice only. Its group,
// panner, time scaling, speech ducking and existing wet sends stay intact.
function insert(slot,mixer,limit){
  const profile=slot.target,filters=devices[profile.speaker],c=mixer.context;
  if(!limit&&filters.length===1)return;
  const input=slot.voice.gain,output=mixer.bus(slot.voice.group);
  let prev=input;
  for(let i=1;i<filters.length;i++){
    const [type,hz,gain,q]=filters[i],node=c.createBiquadFilter();
    slot.nodes.push(node);node.type=type;
    node.channelCountMode='explicit';node.channelCount=2;
    node.frequency.value=Math.min(hz,c.sampleRate*.46);
    if(q!==undefined)node.Q.value=q;
    if(gain)node.gain.value=gain;
    prev.connect(node);prev=node
  }
  if(limit){
    const delay=slot.delay=c.createDelay(limit);
    slot.nodes.push(delay);delay.delayTime.value=slot.seconds;
    // Voice teardown detaches the upstream panner. Keep both channels of a
    // pending stereo tail even when the new input now carries mono silence.
    delay.channelCountMode='explicit';delay.channelCount=2;
    prev.connect(delay);prev=delay
  }
  input.disconnect(output);prev.connect(output)
}
function detach(slot){
  for(const node of slot.nodes)node.disconnect();
  slot.nodes.length=0;slot.delay=null;slot.until=-1
}
function delayAt(slot,now){
  if(now>=slot.rampEnd)return slot.seconds;
  const t=clamp((now-slot.rampStart)/(slot.rampEnd-slot.rampStart));
  return slot.from+t*(slot.seconds-slot.from)
}
function retime(slot,now,seconds){
  if(!slot.delay)return;
  // Hold the analytically scheduled read position, including on browsers
  // that return the previous sample from AudioParam.value mid-ramp.
  const p=slot.delay.delayTime,from=delayAt(slot,now);
  if(p.cancelAndHoldAtTime)p.cancelAndHoldAtTime(now);else p.cancelScheduledValues(now);
  p.setValueAtTime(from,now);
  // Shorter paths raise perceived pitch. Limit either change to 5%.
  slot.from=from;slot.seconds=seconds;slot.rampStart=now;
  slot.rampEnd=now+Math.max(.065,Math.abs(from-seconds)*20);
  p.linearRampToValueAtTime(seconds,slot.rampEnd)
}

export class SoundPropagation{
  constructor(mixer,{acoustics=null,reverb=null,fronts=null,maxEmitters=8,maxProbes=2,interval=.08,
    maxDelay=.16,delayBytes=512*1024,syncMixer=true}={}){
    if(!mixer?.context||mixer.closed)throw TypeError('Expected live Mixer');
    if(fronts&&typeof fronts.sample!=='function')throw TypeError('Expected WeatherFronts');
    this.mixer=mixer;this.acoustics=acoustics;this.reverb=reverb;this.fronts=fronts;this.syncMixer=syncMixer;
    this.maxEmitters=count(maxEmitters,1,64);this.maxProbes=count(maxProbes,0,32);
    this.interval=range(interval,0,5);
    const rate=range(mixer.context.sampleRate,1,1000000);
    const bytes=count(delayBytes,0,32*1024**2),frames=Math.floor(bytes/(this.maxEmitters*8));
    this.delayLimit=Math.min(range(maxDelay,0,.5),frames/rate);
    this.delaySize=Math.min(frames,Math.ceil(this.delayLimit*rate))*8;
    this.ear=new Vector3();this.listener=null;this.room=undefined;
    this.air=weather({},{});this.slots=[];this.closed=this.running=false;
    this.time=this.cursor=this.token=this.probes=this.queries=this.culled=this.rejected=0
  }
  check(){if(this.closed||this.mixer.closed)throw Error('Sound propagation disposed')}
  async start(){
    this.check();
    const id=++this.token;
    if(!await this.mixer.unlock()||this.closed||id!==this.token)return false;
    this.running=true;
    if(this.syncMixer)this.mixer.update(this.listener);
    return true
  }
  compact(){
    let n=0;
    const now=this.mixer.context.currentTime;
    for(const slot of this.slots){
      if(slot.until<=now){detach(slot);continue}
      this.slots[n++]=slot
    }
    this.slots.length=n
  }
  probe(slot){
    if(!this.acoustics||this.acoustics.closed||slot.options.portal||slot.options.passage||!this.maxProbes){
      if(slot.options.trace){slot.options.trace=null;slot.next=0}
      return false
    }
    if(this.probes>=this.maxProbes||slot.probeAt>this.time){
      slot.options.trace??=untested;
      return false
    }
    this.probes++;this.queries++;slot.probeAt=this.time+this.interval;
    slot.options.trace=this.acoustics.trace(this.ear,slot.source,slot.query);
    slot.next=0;return true
  }
  evaluate(slot){
    const opts=slot.options;
    if(slot.local)opts.sourceShelter=this.fronts.sample(slot.source.x,slot.source.z).shelter;
    opts.underwater=this.air.underwater;
    const p=solve(this.ear,slot.source,opts,this.air,slot.target,slot.route);
    slot.next=this.time+this.interval;
    const seconds=Math.min(p.travel,this.delayLimit),gain=p.gain*slot.volume;
    if(!slot.voice){
      slot.gain=gain;slot.seconds=seconds;slot.proxy.copy(p.position);return
    }
    if(Math.abs(slot.seconds-seconds)>.00025)retime(slot,this.mixer.context.currentTime,seconds);
    if(Math.abs(slot.gain-gain)>.002||!gain&&slot.gain){
      slot.voice.fade(gain,.06);slot.gain=gain
    }
    if(Math.abs(slot.voice.occlusion-p.occlusion)>.003)slot.voice.occlude(p.occlusion,.06)
  }
  emit(key,options){
    this.check();
    if(!this.running||this.mixer.paused)return null;
    this.compact();
    if(this.slots.length>=this.maxEmitters){this.rejected++;return null}
    const slot={source:point(options.position,new Vector3()),proxy:new Vector3(),options:{...options,trace:null},
      target:{position:new Vector3()},route:options.passage?passagePath(options):null,
      nodes:[],until:Infinity,volume:range(options.volume??1,0,8),probeAt:0,turnUntil:0,rampEnd:0,
      local:!!this.fronts&&!options.passage&&options.sourceShelter===undefined};
    slot.query={key:slot};
    const probed=this.probe(slot);
    this.evaluate(slot);
    if(!slot.gain&&!options.loop){this.culled++;return null}
    const done=options.onEnded;
    const voice=this.mixer.play(key,{...options,group:options.group??'world',position:slot.proxy,volume:slot.gain,
      probe:false,occlusion:slot.target.occlusion,onEnded:(v,why)=>{
        // Allow already emitted sound to arrive after a short source ends.
        // Stealing, a hard cancellation or explicit disposal cuts the tail.
        if(slot.nodes.length&&(why==='ended'||why==='stopped'&&v.stopping)){
          const now=this.mixer.context.currentTime;
          slot.until=now+Math.max(slot.seconds,delayAt(slot,now))+.025
        }else detach(slot);
        done?.(v,why)
      }});
    if(!voice){this.rejected++;return null}
    slot.voice=voice;
    try{insert(slot,this.mixer,this.delayLimit)}
    catch(e){voice.stop();detach(slot);throw e}
    this.slots.push(slot);
    if(probed)this.cursor=this.slots.length;
    return voice
  }
  project(voice,amount){
    this.check();range(amount);
    const slot=this.slots.find(s=>s.voice===voice);
    if(!slot||!voice.active||voice.stopping)return false;
    slot.options.projection=amount;slot.next=0;return true
  }
  update(dt,{listener=this.listener,windX,windZ,shelter,underwater=this.air.underwater,room,transition=.18}={}){
    this.check();range(dt,0,Infinity);
    if(listener&&!listener.isObject3D)throw TypeError('Expected a listener Object3D');
    if(listener)point(listener,this.ear);
    // WeatherFronts lends its sample. Copy these values before querying any
    // source, which can independently leave or enter a sheltered area.
    const here=this.fronts?.sample(this.ear.x,this.ear.z)??this.air;
    weather({windX:windX??here.windX,windZ:windZ??here.windZ,shelter:shelter??here.shelter,underwater},this.air);
    if(room!==undefined&&room!==this.room){
      if(!this.reverb)throw Error('RoomReverb required for a room transition');
      this.reverb.enter(room,range(transition,0,30));this.room=room
    }
    this.listener=listener;
    if(!this.running||this.mixer.paused)return this;
    this.compact();this.time+=Math.min(.25,dt);this.probes=0;
    const list=this.slots,n=list.length;
    let cursor=this.cursor;
    for(let i=0;i<n;i++){
      const index=(i+this.cursor)%n,s=list[index];
      if(!s.voice.active||s.voice.stopping)continue;
      point(s.options.position,s.source);
      if(this.probe(s))cursor=index+1;
      if(this.time>=s.next)this.evaluate(s);
      const indirect=s.options.portal||s.options.passage||s.options.trace?.via;
      if(indirect)s.turnUntil=this.time+.15;
      if(indirect||this.time<s.turnUntil)s.proxy.lerp(indirect?s.target.position:s.source,1-Math.exp(-34*dt));
      else s.proxy.copy(s.source)
    }
    this.cursor=n?cursor%n:0;
    if(this.syncMixer)this.mixer.update(listener);
    return this
  }
  inspect(voice){
    const slot=this.slots.find(s=>s.voice===voice);
    if(!slot||slot.until<0)return null;
    return {...slot.target,position:slot.proxy.clone(),delay:slot.seconds,level:slot.gain}
  }
  report(){
    this.compact();
    let voices=0,nodes=0,delayBytes=0,limited=0,pending=0;
    for(const slot of this.slots){
      if(slot.voice.active)voices++;
      nodes+=slot.nodes.length;if(slot.delay)delayBytes+=this.delaySize;
      if(slot.target.travel>this.delayLimit)limited++;
      if(slot.options.trace===untested)pending++
    }
    return {running:this.running,voices,tails:this.slots.length-voices,nodes,delayBytes,delayLimit:this.delayLimit,
      limited,pending,probes:this.probes,queries:this.queries,culled:this.culled,rejected:this.rejected,room:this.room}
  }
  stop(){
    this.token++;this.running=false;
    for(const slot of this.slots){slot.voice.stop();detach(slot)}
    this.slots.length=0;this.probes=this.time=this.cursor=0;
    return this
  }
  dispose(){
    if(this.closed)return;
    this.stop();this.closed=true;
    this.listener=this.acoustics=this.reverb=this.fronts=null
  }
}
