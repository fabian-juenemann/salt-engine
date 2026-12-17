// A shared stereo room for Score, media and ordinary Web Audio nodes.
// Native audio time drives ramps and retirement, even when a tab stops painting.
import {AudioCadence} from './audio-controls.js';
const canceled=()=>new DOMException('SpaceAudio request canceled','AbortError');
const blocked=()=>new DOMException('Call await space.unlock() from a user gesture first','NotAllowedError');
const offline=c=>typeof c?.startRendering==='function';
const sources=new WeakMap();
function range(value,name,max=1,min=0){
  if(!Number.isFinite(value)||value<min||value>max)throw RangeError(name+' must be between '+min+' and '+max);
  return value
}
const duration=s=>range(s,'seconds',30);
function point(p){
  if(!p||p.length!==3)throw TypeError('Expected position [x,y,z]');
  for(let i=0;i<3;i++)range(p[i],'position',1e6,-1e6);
  return p
}
function glide(p,v,t,s){
  if(p.cancelAndHoldAtTime)p.cancelAndHoldAtTime(t);
  else{
    const old=p.value;
    p.cancelScheduledValues(t);p.setValueAtTime(old,t)
  }
  if(s)p.linearRampToValueAtTime(v,t+s);
  else p.setValueAtTime(v,t)
}
function gain(c,v,to){
  const g=c.createGain();g.gain.value=v;
  if(to)g.connect(to);
  return g
}
function cancelClock(slot){
  if(slot.clock){
    slot.clock.onended=null;slot.clock.stop();slot.clock.disconnect();slot.clock=null
  }
}
function drop(slot){
  if(!slot||slot.done)return;
  slot.done=true;cancelClock(slot);slot.free()
}
function retire(c,slot,s,done){
  if(!slot)return;
  if(!s){drop(slot);done();return}
  const t=c.currentTime,clock=slot.clock=c.createConstantSource();
  glide(slot.fader.gain,0,t,s);
  clock.offset.value=0;
  clock.onended=()=>{drop(slot);done()};
  clock.start();clock.stop(t+s)
}
function watch(signal){
  if(signal?.aborted)throw canceled();
  if(signal!=null&&(typeof signal.aborted!=='boolean'||typeof signal.addEventListener!=='function'||
    typeof signal.removeEventListener!=='function'))throw TypeError('Expected an AbortSignal');
  const controller=new AbortController(),abort=()=>controller.abort();
  signal?.addEventListener('abort',abort,{once:true});
  return {signal:controller.signal,abort,detach:()=>signal?.removeEventListener('abort',abort)}
}
function spatial(c,slot,p,width){
  if(p===null)return slot.fader;
  // Preserve left and right with two finite-width emitters. Mono is upmixed
  // before the splitter. Width zero uses one downmixed point emitter.
  const input=width?gain(c,.64):null;
  if(width){
    input.channelCount=2;input.channelCountMode='explicit';
    slot.split=c.createChannelSplitter(2);input.connect(slot.split)
  }
  for(let i=0;i<(width?2:1);i++){
    const a=c.createPanner();slot.panners.push(a);
    a.panningModel='HRTF';a.distanceModel='inverse';a.refDistance=1;a.rolloffFactor=.2;
    const half=i?width:-width;
    a.positionX.value=p[0]+slot.rx*half;a.positionY.value=p[1]+slot.ry*half;a.positionZ.value=p[2]+slot.rz*half;
    a.connect(slot.fader);slot.split?.connect(a,i)
  }
  return input??slot.panners[0]
}

// One borrowed position array, measured around the origin with -Z in front.
export class SoundOrbit{
  #angle;#speed;#cadence;#max;#time;#point=[0,0,0];
  constructor({angle=0,speed=18,interval=.04,maxStep=.15}={}){
    this.angle=angle;this.#speed=range(speed,'speed',1e6,-1e6);
    this.#cadence=new AudioCadence(interval,{carry:false});
    this.#max=range(maxStep,'maxStep',86400,.0001)
  }
  get angle(){return this.#angle}
  set angle(degrees){
    if(!Number.isFinite(degrees))throw RangeError('Expected finite degrees');
    const a=degrees%360;
    this.#angle=a>180?a-360:a< -180?a+360:a
  }
  reset(now){
    this.#time=range(now,'seconds',Number.MAX_SAFE_INTEGER);
    this.#cadence.reset();return this
  }
  advance(now){
    range(now,'seconds',Number.MAX_SAFE_INTEGER);
    if(this.#time===undefined||now<this.#time){this.reset(now);return false}
    const dt=this.#cadence.advance(now-this.#time);this.#time=now;
    if(dt<=0||!this.#speed)return false;
    this.angle+=Math.min(dt,this.#max)*this.#speed;return true
  }
  position(distance,height=0){
    range(distance,'distance',1e6);range(height,'height',1e6,-1e6);
    const a=this.#angle*Math.PI/180,p=this.#point;
    p[0]=Math.sin(a)*distance;p[1]=height;p[2]=-Math.cos(a)*distance;
    return p
  }
}

export class SpaceAudio{
  #host;#library;#mixer;#context;#destination;#input;#params;#values;#closed=false;#error;
  #room;#tail;#song;#out;#last;#loading;#playing;#paused=false;#maxBytes;#maxSeconds;
  #transient;#strike;
  constructor(host,{destination,dry=.9,wet=.35,volume=1,music=1,maxImpulseBytes=2097152,maxImpulseSeconds=6,transientImpulses=false,onError=console.warn}={}){
    if(typeof transientImpulses!=='boolean')throw TypeError('Expected boolean transientImpulses');
    this.#transient=transientImpulses;
    this.#host=host;
    this.#library=typeof host?.acquire==='function'?host:null;
    this.#mixer=this.#library?host.mixer:typeof host?.bus==='function'?host:null;
    this.#context=this.#mixer?.context??(this.#library?null:host);
    if(!this.#library&&!this.#context?.createGain)throw TypeError('Expected a SoundLibrary, Mixer or AudioContext');
    if(typeof onError!=='function')throw TypeError('Expected onError callback');
    this.#error=onError;this.#destination=destination;
    this.#maxBytes=range(maxImpulseBytes,'maxImpulseBytes',64*1024**2,1);
    this.#maxSeconds=range(maxImpulseSeconds,'maxImpulseSeconds',60,.001);
    this.#values={dry:range(dry,'dry'),wet:range(wet,'wet'),volume:range(volume,'volume'),music:range(music,'music')}
  }
  get context(){return this.#context}
  get input(){return this.#input??null}
  get ready(){
    const c=this.#context;
    return !!this.#input&&!this.#closed&&!this.#mixer?.closed&&!this.#mixer?.paused&&
      (!this.#library||this.#library.ready)&&(offline(c)?c.state!=='closed':c.state==='running')
  }
  #check(){
    if(this.#closed)throw Error('SpaceAudio disposed');
    if(!this.ready)throw blocked()
  }
  #state=()=>{
    if(this.#context.state==='closed')this.dispose();
    else if(this.#context.state!=='running'){
      // An interrupted device clock may never finish a pending fade.
      this.#loading?.abort();
      drop(this.#tail);this.#tail=null;
      this.pause(true)
    }
  };
  async unlock(){
    if(this.#closed)throw Error('SpaceAudio disposed');
    if(this.ready)return true;
    if(this.#library||this.#mixer){
      if(this.#library?!this.#library.ready:!offline(this.#context)&&this.#context.state!=='running'){
        if(!offline(this.#context)&&!this.#library&&globalThis.navigator?.userActivation?.isActive===false)return false;
        if(!await this.#host.unlock()||this.#closed)return false
      }
      this.#mixer=this.#library?.mixer??this.#mixer;
      this.#context=this.#mixer.context
    }
    const c=this.#context;
    if(this.#closed||this.#mixer?.closed||this.#mixer?.paused||c.state==='closed')return false;
    if(!offline(c)&&c.state!=='running'){
      if(globalThis.navigator?.userActivation?.isActive===false)return false;
      await c.resume();
      if(this.#closed||c.state!=='running')return false
    }
    if(!this.#input){
      const target=this.#destination??this.#mixer?.bus('music')??c.destination;
      if(target.context!==c)throw TypeError('Destination must share the same AudioContext');
      const v=this.#values,volume=gain(c,v.volume,target),dry=gain(c,v.dry,volume);
      this.#input=gain(c,1,dry);
      this.#params={dry,volume,wet:gain(c,v.wet,volume),music:gain(c,v.music,this.#input)};
      if(!offline(c))c.addEventListener('statechange',this.#state)
    }
    return this.ready
  }
  mix(values,seconds=.08){
    this.#check();duration(seconds);
    for(const k of Object.keys(values)){
      if(!Object.hasOwn(this.#values,k))throw TypeError('Unknown mix control '+k);
      range(values[k],k)
    }
    const t=this.#context.currentTime;
    for(const [k,v] of Object.entries(values)){
      if(v===this.#values[k]&&seconds)continue;
      glide(this.#params[k].gain,v,t,seconds);this.#values[k]=v
    }
    return this
  }
  #row(id){
    if(!this.#library)throw TypeError('Catalog ids require a SoundLibrary');
    return this.#library.get(id)
  }
  #limit(channels,seconds,bytes){
    if(![1,2,4].includes(channels))throw TypeError('Impulse must have 1, 2 or 4 channels');
    if(!(seconds>0&&seconds<=this.#maxSeconds&&bytes>0&&bytes<=this.#maxBytes))
      throw RangeError('Impulse exceeds '+this.#maxSeconds+' s or '+this.#maxBytes+' decoded bytes')
  }
  async room(value,{seconds=.7,signal}={}){
    this.#check();duration(seconds);
    const c=this.#context,row=typeof value==='string'?this.#row(value):null;
    if(row){
      if(row.category!=='impulse')throw TypeError(row.id+' must have category impulse');
      this.#limit(row.channels,row.duration,this.#library.estimate(row.id))
    }
    const request=watch(signal);
    this.#loading?.abort();this.#loading=request;
    let lease,node,fader;
    try{
      const key=row?.id??value;
      if(this.#room?.key===key&&key!=null||value===null&&!this.#room&&seconds)return this;
      let next;
      if(key!=null&&this.#tail?.key===key){
        // Walking back across a doorway reverses the live tail. Keep its
        // convolution history, lease and gain instead of building it again.
        next=this.#tail;this.#tail=null;
        cancelClock(next);glide(next.fader.gain,1,c.currentTime,seconds)
      }else if(value!==null){
        if(row)lease=await this.#library.acquire(row.id,{signal:request.signal,transient:this.#transient});
        if(request.signal.aborted||!this.ready)throw canceled();
        const b=lease?lease.buffer:value;
        if(!b?.getChannelData||b.sampleRate!==c.sampleRate)throw TypeError('Expected an AudioBuffer at '+c.sampleRate+' Hz');
        const bytes=b.length*b.numberOfChannels*4;
        this.#limit(b.numberOfChannels,b.length/c.sampleRate,bytes);
        node=c.createConvolver();node.normalize=true;node.buffer=b;
        fader=gain(c,0,this.#params.wet);node.connect(fader);this.#input.connect(node);
        glide(fader.gain,1,c.currentTime,seconds);
        const input=this.#input;
        next={key,id:row?.id??'buffer',bytes,fader,free(){
          input.disconnect(node);node.disconnect();fader.disconnect();lease?.release()
        }}
      }
      drop(this.#tail);this.#tail=this.#room;this.#room=next;
      retire(c,this.#tail,seconds,()=>{this.#tail=null});
      return this
    }catch(error){
      node?.disconnect();fader?.disconnect();lease?.release();
      throw request.signal.aborted?canceled():error
    }finally{
      request.detach();if(this.#loading===request)this.#loading=null
    }
  }
  // Audition a single short sample through exactly the same acoustic path
  // as the music. Source and HRTF node retire without a render callback.
  strike(buffer,{position=[0,0,-1],onEnded}={}){
    this.#check();
    if(!buffer?.getChannelData||!buffer.length||!buffer.numberOfChannels)throw TypeError('Expected an AudioBuffer');
    if(onEnded!==undefined&&typeof onEnded!=='function')throw TypeError('Expected an onEnded callback');
    if(position!==null)point(position);
    const c=this.#context,node=c.createBufferSource();
    const slot={fader:this.#input,panners:[],rx:1,ry:0,rz:0,bytes:buffer.length*buffer.numberOfChannels*4,
      free(){
        node.onended=null;node.disconnect();
        for(const pan of slot.panners)pan.disconnect()
      }};
    try{
      node.buffer=buffer;node.connect(spatial(c,slot,position,0));
      node.onended=()=>{
        if(this.#strike!==slot)return;
        this.#strike=null;drop(slot);onEnded?.()
      };
      node.start()
    }catch(error){drop(slot);throw error}
    this.stopStrike();slot.node=node;this.#strike=slot;return this
  }
  stopStrike(){
    const slot=this.#strike;
    if(slot){this.#strike=null;drop(slot);slot.node.stop()}
    return this
  }
  async stream(value,{loop,offset,volume=1,position=[0,0,2],width=.5,seconds=.8,signal}={}){
    this.#check();duration(seconds);range(volume,'volume');range(width,'width',100);
    const c=this.#context,row=typeof value==='string'?this.#row(value):null;
    if(offline(c)||!c.createMediaElementSource)throw Error('Streaming requires a live AudioContext');
    if(row?.category==='impulse')throw TypeError('Use room() for an impulse');
    if(loop!==undefined&&typeof loop!=='boolean')throw TypeError('Expected boolean loop');
    if(offset!==undefined){
      range(offset,'offset',86400);
      if(offset>=(row?.duration??value?.duration))throw RangeError('offset must be before the end of the track')
    }
    const p=position===null?null:Array.from(point(position));
    if(!row&&(!value?.play||!value?.pause||!value?.addEventListener))throw TypeError('Expected an HTMLMediaElement or sound id');
    if(!row&&sources.get(value)?.active)throw Error('Media element already in use');
    if(!row&&sources.has(value)&&sources.get(value).source.context!==c)throw Error('Media element belongs to another context');
    const request=watch(signal);
    this.#playing?.abort();this.#playing=request;
    drop(this.#out);this.#out=null;
    const owner=this;
    let slot;
    try{
      const media=row?new Audio():value;
      if(row){media.preload='metadata';media.crossOrigin='anonymous'}
      const oldLoop=media.loop;
      const link=sources.get(media)??{source:c.createMediaElementSource(media)};
      if(!row)sources.set(media,link);
      link.active=true;
      const id=row?.id??'element';
      let fail;
      const pending=new Promise((_,reject)=>{fail=reject});
      const ended=()=>finish(),error=()=>finish(Error('Media error '+(media.error?.code??'')+' for '+id));
      const abort=()=>{drop(slot);fail(canceled())};
      function finish(e){
        if(slot.done)return;
        if(!slot.started){fail(e??canceled());return}
        if(owner.#song===slot){
          owner.#song=null;owner.#paused=true;
          if(!e)owner.#last={id,time:media.currentTime,duration:media.duration}
        }
        if(owner.#out===slot)owner.#out=null;
        drop(slot);
        if(e)owner.#error(e,id)
      }
      slot={media,id,panners:[],width,position:p,rx:1,ry:0,rz:0,revision:0,volume,
        attach(){
          slot.input=spatial(c,slot,p,width);
          link.source.connect(slot.input)
        },
        detach(){
          slot.revision++;media.pause();link.source.disconnect();
          if(slot.split){slot.input?.disconnect();slot.split.disconnect();slot.split=null}
          for(const a of slot.panners)a.disconnect();
          slot.panners.length=0;slot.input=null
        },
        free(){
          media.removeEventListener('ended',ended);media.removeEventListener('error',error);
          slot.detach();link.active=false;
          if(row){media.removeAttribute('src');media.load()}
          else media.loop=oldLoop;
          slot.fader?.disconnect()
        }
      };
      slot.fader=gain(c,0,this.#params.music);slot.attach();
      media.loop=loop??row?.loop??oldLoop;
      if(row)media.src=this.#library.url(row.id);
      let retry=false;
      if(offset!==undefined){
        // HTML permits a default start time before metadata. Keep play()
        // inside activation and only retry if the host ignored that hint.
        try{
          media.currentTime=offset;
          retry=media.readyState===0&&Math.abs(media.currentTime-offset)>.12
        }catch(e){
          if(media.readyState!==0||e.name!=='InvalidStateError')throw e;
          retry=true
        }
      }
      media.addEventListener('ended',ended);media.addEventListener('error',error);
      request.signal.addEventListener('abort',abort,{once:true});
      // Replace the previous stream only after play() actually succeeds.
      try{await Promise.race([media.play(),pending])}
      finally{request.signal.removeEventListener('abort',abort)}
      if(request.signal.aborted||!this.ready||slot.done)throw canceled();
      if(offset!==undefined&&offset>=media.duration)throw RangeError('offset exceeds actual media duration');
      if(retry)media.currentTime=offset;
      const fade=this.#paused?0:seconds;
      this.#paused=false;this.#last=null;slot.started=true;
      drop(this.#out);this.#out=this.#song;this.#song=slot;
      glide(slot.fader.gain,volume,c.currentTime,seconds);
      retire(c,this.#out,fade,()=>{this.#out=null});
      return this
    }catch(error){
      drop(slot);
      throw request.signal.aborted?canceled():error
    }finally{
      request.detach();if(this.#playing===request)this.#playing=null
    }
  }
  place(position,seconds=.08){
    this.#check();duration(seconds);
    const p=point(position);
    return this.#move(p[0],p[1],p[2],1,0,0,seconds)
  }
  behind(distance=2,seconds=.04){
    this.#check();duration(seconds);range(distance,'distance',1e6);
    if(!this.#song?.position)return this;
    const l=this.#context.listener;
    if(!l?.forwardX)throw Error('Listener orientation unavailable. Use place([x,y,z])');
    const x=l.forwardX.value,y=l.forwardY.value,z=l.forwardZ.value;
    const u=l.upX.value,v=l.upY.value,w=l.upZ.value;
    // Rotate the stereo pair with the listener so a half turn never swaps ears.
    const rx=y*w-z*v,ry=z*u-x*w,rz=x*v-y*u;
    const f=Math.hypot(x,y,z),r=Math.hypot(rx,ry,rz);
    if(!f||!r)return this;
    const d=distance/f;
    return this.#move(l.positionX.value-d*x,l.positionY.value-d*y,l.positionZ.value-d*z,rx/r,ry/r,rz/r,seconds)
  }
  #move(x,y,z,rx,ry,rz,seconds){
    const slot=this.#song,q=slot?.position;
    if(!q)return this;
    if(seconds&&q[0]===x&&q[1]===y&&q[2]===z&&slot.rx===rx&&slot.ry===ry&&slot.rz===rz)return this;
    q[0]=x;q[1]=y;q[2]=z;
    slot.rx=rx;slot.ry=ry;slot.rz=rz;
    const t=this.#context.currentTime;
    for(let i=0;i<slot.panners.length;i++){
      const a=slot.panners[i],half=i?slot.width:-slot.width;
      glide(a.positionX,x+rx*half,t,seconds);
      glide(a.positionY,y+ry*half,t,seconds);glide(a.positionZ,z+rz*half,t,seconds)
    }
    return this
  }
  seek(time){
    this.#check();
    const media=this.#song?.media;
    if(!media)throw Error('No current stream to seek');
    media.currentTime=range(time,'time',Number.isFinite(media.duration)?media.duration:86400);
    return this
  }
  async pause(flag=true){
    if(this.#closed)return this;
    const s=this.#song;
    if(flag){
      this.#playing?.abort();drop(this.#out);this.#out=null;
      this.#paused=true;
      if(s?.input){s.detach();glide(s.fader.gain,0,this.#context.currentTime,0)}
    }else{
      this.#check();
      if(!this.#paused||this.#last)return this;
      this.#paused=false;
      if(!s)return this;
      const ticket=s.revision;
      try{
        s.attach();await s.media.play();
        if(s===this.#song&&ticket===s.revision)glide(s.fader.gain,s.volume,this.#context.currentTime,.025)
      }catch(e){
        if(s===this.#song&&ticket===s.revision){this.#paused=true;s.detach();throw e}
      }
    }
    return this
  }
  stop(seconds=.25){
    duration(seconds);
    this.#playing?.abort();drop(this.#out);this.#out=this.#song;
    this.#song=this.#last=null;
    retire(this.#context,this.#out,this.#paused||!this.ready?0:seconds,()=>{this.#out=null});
    this.#paused=false;
    return this
  }
  report(){
    const s=this.#song,mediaTime=s?.media.currentTime??this.#last?.time??null;
    const length=s?.media.duration??this.#last?.duration,duration=Number.isFinite(length)?length:null;
    return {ready:this.ready,paused:this.#paused,ended:!!this.#last,impulse:this.#room?.id??null,tailImpulse:this.#tail?.id??null,
      impulseBytes:(this.#room?.bytes??0)+(this.#tail?.bytes??0),convolvers:Number(!!this.#room)+Number(!!this.#tail),
      track:s?.id??this.#last?.id??null,mediaTime,duration,progress:this.#last?1:duration?Math.min(1,mediaTime/duration):0,
      streams:Number(!!s)+Number(!!this.#out),position:s?.position?.slice()??null,strikeBytes:this.#strike?.bytes??0,
      loading:!!this.#loading||!!this.#playing,...this.#values}
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;this.#loading?.abort();this.stopStrike();this.stop(0);
    this.#playing=this.#loading=null;
    if(this.#input){
      this.#context.removeEventListener?.('statechange',this.#state);
      drop(this.#room);drop(this.#tail);this.#room=this.#tail=null;
      this.#input.disconnect();this.#input=null;
      for(const node of Object.values(this.#params))node.disconnect()
    }
    this.#host=this.#context=this.#library=this.#mixer=this.#destination=this.#params=null
  }
}
