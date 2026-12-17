import {Vector3} from 'three';
import {clamp} from './math.js';
import {soundInfo,synthesize} from './synthesis.js';

// Contact patch, pitch, step level, transmitted amplitude and filter depth.
// Artistic response profiles. The room module handles diffuse decay separately.
const surfaces={
  tile:['stone',1.22,1.08,.24,.94],stone:['stone',.92,1.0,.16,1],
  wood:['wood',1,.84,.42,.78],metal:['metal',.74,.56,.31,.89],
  glass:['glass',.65,.42,.47,.74],cloth:['cloth',.85,1.12,.64,.48]
};
function surface(name){
  if(typeof name!=='string'||!Object.hasOwn(surfaces,name))throw RangeError('Unknown sound surface');
  return surfaces[name]
}
function value(n,min=0,max=1){
  if(!Number.isFinite(n)||n<min||n>max)throw RangeError('Soundscape parameter out of range');
  return n
}
function count(n,min,max){
  if(!Number.isInteger(n))throw RangeError('Expected an integer soundscape parameter');
  return value(n,min,max)
}
function world(v,out,direction=false){
  if(v?.matrixWorld){
    v.updateWorldMatrix(true,false);
    if(direction)out.setFromMatrixColumn(v.matrixWorld,2).negate();
    else out.setFromMatrixPosition(v.matrixWorld)
  }else if(v?.x!==undefined)out.copy(v);
  else if(v?.length===3)out.fromArray(v);
  else throw TypeError('Expected an object, vector or triple');
  if(!Number.isFinite(out.x+out.y+out.z))throw RangeError('Nonfinite sound vector');
  return out
}

export function soundProfile({rain=0,wind=0,shelter=0,water=0,underwater=0,material='tile'}={},out={}){
  value(rain);value(wind);value(shelter);value(water);value(underwater);
  const a=surface(material),wet=water+(1-water)*.28*rain*(1-shelter);
  out.rain=.82*rain*(1-.79*shelter)*(1-.70*underwater);
  out.wind=.76*wind*(1-.88*shelter)*(1-.74*underwater);
  out.water=.40*water*(1-underwater)+.94*underwater;
  out.occlusion=.99*underwater;
  out.weatherOcclusion=1-(1-.55*shelter)*(1-out.occlusion);
  out.wet=wet;out.contact=a[0];out.pitch=a[1];
  out.step=a[2]*(1-.72*wet)*(1-.90*underwater);
  out.splash=wet*(1-.87*underwater);
  return out
}

// The apparent emitter lies along the final leg at the full travelled distance.
// Ray tests always use the physical endpoint. Only the panner sees this proxy.
const axes=()=>({portal:new Vector3(),forward:new Vector3(),leg:new Vector3()});
const sceneAxes=axes();
function project(ear,source,options,trace,water,out,{portal,forward,leg}=sceneAxes){
  const a=surface(options.material??'stone'),direct=ear.distanceTo(source);
  const manual=options.portal;
  const open=manual?value(manual.open??1):1;
  const via=manual?world(manual.position,portal):trace?.via;
  let loss=manual?1:value(trace?.obstruction??0),path=direct;
  out.position.copy(source);
  if(via&&open>0){
    const first=via.distanceTo(source),last=via.distanceTo(ear);
    path=first+last;
    if(manual)loss=1-open*.84*(path?direct/path:1);
    if(last>1e-6)out.position.subVectors(via,ear).multiplyScalar(path/last).add(ear)
  }
  loss=1-(1-loss)*(1-value(options.occlusion??0));
  let rear=0;
  if(options.direction){
    world(options.direction,forward,true);
    if(!forward.lengthSq())throw RangeError('Zero emitter direction');
    leg.subVectors(via&&open>0?via:ear,source);
    if(leg.lengthSq())rear=value(options.directivity??.8)*(1-clamp(.5+.5*leg.normalize().dot(forward.normalize()))**2)
  }
  out.gain=(1-rear)*(1-loss*(1-a[3]))*(1-.36*water);
  out.occlusion=1-(1-loss*a[4])*(1-.38*rear)*(1-.99*water);
  out.distance=direct;out.path=path;
  return out
}

// Only scratch values are shared. The returned position always belongs to
// the caller. A retained result can be passed back for subsequent updates.
const coordinates=()=>({origin:new Vector3(),endpoint:new Vector3(),...axes()});
const shared=coordinates();
let busy=false;
export function soundTransfer(listener,source,options={},out={}){
  const p=out.position??=new Vector3();
  if(!p.isVector3||p===listener||p===source||p===options.direction||
    p===options.portal?.position||p===options.trace?.via)throw TypeError('Expected independent output position');
  // An Object3D can trigger a nested query in updateWorldMatrix.
  const nested=busy,work=nested?coordinates():shared;
  busy=true;
  try{
    return project(world(listener,work.origin),world(source,work.endpoint),options,options.trace,
      value(options.underwater??0),out,work)
  }finally{busy=nested}
}

const beds=['rain','wind','water'];
function adjust(slot,gain,depth,seconds){
  const v=slot.voice;
  if(!v?.active||v.stopping)return;
  if(Math.abs(slot.gain-gain)>.003||(!gain&&slot.gain)){
    v.fade(gain,seconds);slot.gain=gain
  }
  if(Math.abs(v.occlusion-depth)>.003)v.occlude(depth,seconds)
}

export class Soundscape{
  constructor(mixer,{id='soundscape',seed=42,material='tile',stride=.72,acoustics=null,
    maxEmitters=24,maxProbes=2,probeInterval=.08}={}){
    if(typeof id!=='string'||!id)throw TypeError('Expected a soundscape id');
    this.seed=count(seed,-2147483648,4294967295);this.id=id+':';this.mixer=mixer;
    this.stride=value(stride,.1,10);this.acoustics=acoustics;
    this.maxEmitters=count(maxEmitters,0,128);this.maxProbes=count(maxProbes,0,32);
    this.interval=value(probeInterval,0,10);
    this.state={rain:0,wind:0,shelter:0,water:0,underwater:0,material};
    this.profile=soundProfile(this.state);this.ear=new Vector3();this.listener=null;
    this.live=new Set();this.assets=new Set();this.ended=v=>this.live.delete(v);
    this.objects=[];this.layers={};this.static=null;
    this.running=this.closed=false;
    this.token=this.steps=this.splashes=this.travel=this.probes=this.cursor=this.time=0
  }
  check(){if(this.closed||this.mixer.closed)throw Error('Soundscape disposed')}
  prepare(){
    this.check();
    const m=this.mixer,bank=m.report(),jobs=[];
    let bytes=0;
    const queue=(name,options)=>{
      const key=this.id+name;
      if(m.has(key)){
        if(!this.assets.has(key))throw Error('Soundscape key in use '+key);
        return
      }
      const recipe={sampleRate:16000,seed:(this.seed+name.charCodeAt(0)*31+name.length)|0,...options};
      bytes+=soundInfo(recipe).bytes;jobs.push([key,recipe])
    };
    queue('rain',{kind:'rain',seconds:3.75});
    queue('wind',{kind:'wind',seconds:5.25});
    queue('water',{kind:'water',seconds:4.5});
    queue('splash',{kind:'splash',strength:.85});
    for(const material of ['wood','stone','glass','metal','cloth'])queue(material,{kind:'contact',material});
    // Preserve unrelated idle sounds in a shared mixer by checking free space first.
    if(bytes>bank.limit-bank.used)throw RangeError('Insufficient free PCM for soundscape');
    const added=[];
    try{
      for(const [key,recipe] of jobs){
        m.add(key,synthesize(m.context,recipe));added.push(key);this.assets.add(key)
      }
    }catch(error){
      for(const key of added){m.unload(key);this.assets.delete(key)}
      throw error
    }
    return this
  }
  async start(){
    this.check();
    if(this.running)return !this.mixer.paused;
    const token=++this.token;
    if(!await this.mixer.unlock()||this.closed||token!==this.token)return false;
    this.prepare();this.stop(0);this.running=true;this.mixer.update(this.listener);this.mixBeds();
    return true
  }
  track(v){if(v)this.live.add(v);return v}
  mixBeds(){
    const profile=this.profile;
    for(const name of beds){
      const gain=profile[name],depth=name==='water'?profile.occlusion:profile.weatherOcclusion;
      let slot=this.layers[name];
      if(gain>0&&!slot?.voice?.active&&(!slot||this.time>=slot.retry)){
        const voice=this.track(this.mixer.play(this.id+name,{
          group:this.id+'weather',volume:gain,occlusion:depth,loop:true,priority:0,fade:.25,onEnded:this.ended
        }));
        slot=this.layers[name]={voice,gain,retry:this.time+1}
      }
      if(slot)adjust(slot,gain,depth,.16)
    }
    if(this.static)adjust(this.static,this.static.volume*(1-.58*this.state.underwater),profile.occlusion,.16)
  }
  bed(key,seconds=.6,volume=.65){
    this.check();value(seconds,0,30);value(volume);
    if(!this.running||this.mixer.paused)return null;
    if(key===null){this.static?.voice.stop(seconds);this.static=null;return null}
    const gain=volume*(1-.58*this.state.underwater);
    if(this.static?.voice.active&&this.static.voice.key===key){
      this.static.volume=volume;adjust(this.static,gain,this.profile.occlusion,seconds);
      return this.static.voice
    }
    const voice=this.track(this.mixer.crossfade(key,seconds,{group:this.id+'bed',volume:gain,
      occlusion:this.profile.occlusion,onEnded:this.ended}));
    if(voice)this.static={voice,volume,gain};
    return voice
  }
  sound(name,position,volume,pitch){
    if(!volume)return null;
    const opts={volume,pitch,group:'world',priority:1};
    if(position)return this.emit(this.id+name,{...opts,position});
    return this.track(this.mixer.play(this.id+name,{...opts,occlusion:this.profile.occlusion,onEnded:this.ended}))
  }
  step({position,strength=.75,material=this.state.material}={}){
    this.check();value(strength);
    if(!this.running||this.mixer.paused||!strength)return null;
    const p=material===this.state.material?this.profile:soundProfile({...this.state,material});
    const pitch=p.pitch*(++this.steps%2?.966:1.034);
    const v=this.sound(p.contact,position,p.step*strength,pitch);
    if(p.splash>.015)this.splash({position,strength:p.splash*strength});
    return v
  }
  splash({position,strength=.72}={}){
    this.check();value(strength);
    if(!this.running||this.mixer.paused||!strength)return null;
    return this.sound('splash',position,strength*(1-.54*this.state.underwater),++this.splashes%2?.93:1.06)
  }
  compact(){
    let n=0;
    for(const o of this.objects)if(o.voice.active&&!o.voice.stopping)this.objects[n++]=o;
    this.objects.length=n
  }
  probe(o){
    if(!this.acoustics||this.acoustics.closed||o.options.portal||this.probes>=this.maxProbes||o.next>this.time)return;
    this.probes++;o.next=this.time+this.interval;
    o.trace=this.acoustics.trace(this.ear,o.source,{key:o})
  }
  emit(key,options){
    this.check();
    if(!this.running||this.mixer.paused)return null;
    this.compact();
    if(this.objects.length>=this.maxEmitters)return null;
    const source=world(options.position,new Vector3()),volume=value(options.volume??1,0,8);
    const o={options,source,positionTarget:{position:new Vector3()},next:0,volume,trace:null};
    this.probe(o);
    const target=project(this.ear,source,options,o.trace,this.state.underwater,o.positionTarget);
    o.gain=target.gain*volume;o.proxy=target.position.clone();
    const done=options.onEnded;
    const voice=this.track(this.mixer.play(key,{group:'world',...options,position:o.proxy,
      volume:o.gain,occlusion:target.occlusion,probe:false,
      onEnded:done?(v,why)=>{this.ended(v);done(v,why)}:this.ended
    }));
    if(voice){
      o.voice=voice;
      this.objects.push(o)
    }
    return voice
  }
  update(dt,{listener=this.listener,rain=this.state.rain,wind=this.state.wind,shelter=this.state.shelter,
    water=this.state.water,underwater=this.state.underwater,material=this.state.material,distance=0}={}){
    this.check();value(dt,0,Infinity);value(distance,0,Infinity);
    if(listener){
      if(!listener.matrixWorld)throw TypeError('Expected a listener Object3D');
      world(listener,this.ear)
    }
    this.listener=listener;
    const s={rain,wind,shelter,water,underwater,material};
    soundProfile(s,this.profile);this.state=s;
    if(!this.running||this.mixer.paused)return this;
    this.time+=Math.min(.25,dt);this.probes=0;this.mixBeds();
    this.compact();
    const list=this.objects,n=list.length;
    for(const o of list){
      world(o.options.position,o.source);
      if(this.acoustics?.closed)o.trace=null
    }
    for(let i=0;i<n&&this.probes<this.maxProbes;i++){
      this.cursor%=n;this.probe(list[this.cursor++])
    }
    for(const o of list){
      const target=project(this.ear,o.source,o.options,o.trace,underwater,o.positionTarget);
      o.proxy.lerp(target.position,1-Math.exp(-34*dt));
      adjust(o,o.volume*target.gain,target.occlusion,.055)
    }
    this.mixer.update(listener);
    if(dt>.3||distance>this.stride*1.6)this.travel=0;
    else if(dt>0){
      this.travel+=distance;
      if(this.travel>=this.stride){this.travel%=this.stride;this.step()}
    }
    return this
  }
  stop(seconds=.08){
    value(seconds,0,30);this.token++;this.running=false;
    for(const v of this.live)v.stop(seconds);
    if(!seconds)this.live.clear();
    this.layers={};this.static=null;this.objects.length=0;
    this.travel=this.probes=this.cursor=0;return this
  }
  report(){
    this.compact();
    let voices=0;for(const v of this.live)if(v.active)voices++;
    return {running:this.running,voices,emitters:this.objects.length,probes:this.probes,
      steps:this.steps,splashes:this.splashes,profile:{...this.profile}}
  }
  dispose(){
    if(this.closed)return;
    this.stop(0);this.closed=true;
    if(!this.mixer.closed)for(const key of this.assets)this.mixer.unload(key);
    this.assets.clear();this.acoustics=this.listener=null
  }
}
