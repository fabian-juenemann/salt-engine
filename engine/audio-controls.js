// Run control changes at simulation time. Samples still run at device rate.
export class AudioCadence{
  constructor(interval,{carry=true,maxDelta=Infinity,immediate=false}={}){
    if(!(Number.isFinite(interval)&&interval>0&&typeof maxDelta==='number'&&maxDelta>0))throw RangeError('Expected positive audio interval and maxDelta');
    this.interval=interval;this.carry=!!carry;this.maxDelta=maxDelta;
    this.reset(immediate)
  }
  reset(immediate=false){
    this.phase=this.elapsed=0;this.immediate=!!immediate;return this
  }
  // Returns elapsed seconds for the control step, or -1 if nothing is due.
  advance(dt,force=false){
    const span=Number.isFinite(dt)&&dt>0&&dt<this.maxDelta?dt:0;
    this.phase+=span;this.elapsed+=span;
    if(!force&&!this.immediate&&this.phase+1e-8<this.interval)return -1;
    const elapsed=this.elapsed;
    this.phase=this.carry&&!force?Math.max(0,this.phase-this.interval*Math.floor((this.phase+1e-8)/this.interval)):0;
    this.elapsed=0;this.immediate=false;
    return elapsed
  }
}

// Keep the last destination, not the instantaneous value of a moving ramp.
// A zero time constant is an explicit reset and always cancels automation.
export function audioTargets(context,{linear=false}={}){
  const targets=new WeakMap();
  return function target(param,value,seconds=.05,epsilon=0){
    if(!Number.isFinite(value)||!Number.isFinite(seconds)||seconds<0||!Number.isFinite(epsilon)||epsilon<0)
      throw RangeError('Expected a finite target and non-negative times and tolerances');
    let prior=targets.get(param);
    if(seconds&&prior&&(!prior.seconds||prior.seconds===seconds)&&Math.abs(prior.value-value)<=epsilon&&
      (value!==0||prior.value===0)&&(!linear||Math.fround(param.value)===Math.fround(prior.value)))return false;
    const time=context.currentTime;
    if(linear)audioRamp(param,time,value,seconds);
    else if(seconds)param.setTargetAtTime(value,time,seconds);
    else{param.cancelScheduledValues(time);param.setValueAtTime(value,time)}
    if(!prior)targets.set(param,prior={});
    prior.value=value;prior.seconds=seconds;
    return true
  }
}

// Return the level actually scheduled so producers can accumulate small
// changes across frames. Always schedule the last step down to silence.
export function fadeVoice(voice,previous,value,seconds=.125,epsilon=.002){
  if(!Number.isFinite(value)||value<0||!Number.isFinite(epsilon)||epsilon<0||
    !Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid voice level or fade');
  if(previous===undefined||Math.abs(previous-value)>epsilon||value===0&&previous!==0){
    voice.fade(value,seconds);return value
  }
  return previous
}

// Independent level and spectral obstruction for a reusable looping bed.
// A position or an explicit occlusion value asks Mixer for a low-pass path.
export class AudioBed{
  constructor(mixer,key,options={}){
    this.level=options.volume??0;
    this.voice=mixer.play(key,{...options,loop:true,volume:this.level});
    if(!this.voice)throw Error('Unable to start sound bed '+key)
  }
  set(level,loss,seconds){
    if(loss!==undefined&&(!Number.isFinite(loss)||loss<0||loss>1))
      throw RangeError('Expected occlusion from 0 to 1');
    const v=this.voice;
    if(v.active&&!v.stopping){
      const previous=v.occlusion;
      if(loss!==undefined&&previous===undefined)throw Error('Set position or occlusion when creating a filtered bed');
      this.level=fadeVoice(v,this.level,level,seconds??.132);
      if(loss!==undefined&&(Math.abs(previous-loss)>.007||!loss&&previous))
        v.occlude(loss,seconds??.13)
    }
    return this
  }
  dispose(){if(this.voice.active)this.voice.stop()}
}

// Add one filtered early reflection to an existing dry route, no feedback.
// Only the tap is disconnected when this effect is disposed.
export class AudioReflection{
  #source;#filter;#delay;#gain;#target;
  constructor(context,source,destination,{seconds=.046,cutoff=2650}={}){
    if(!context?.createDelay||!source?.connect||!destination?.connect||source===destination||
      source.context&&source.context!==context||destination.context&&destination.context!==context)
      throw TypeError('Expected distinct audio nodes in the given context');
    if(!Number.isFinite(seconds)||seconds<=0||seconds>1||!Number.isFinite(cutoff)||cutoff<=0||cutoff>context.sampleRate*.5)
      throw RangeError('Expected a delay up to one second and a valid cutoff in Hz');
    this.#target=audioTargets(context);
    const filter=this.#filter=context.createBiquadFilter(),delay=this.#delay=context.createDelay(Math.max(.06,seconds));
    const gain=this.#gain=context.createGain();
    filter.type='lowpass';filter.frequency.value=cutoff;delay.delayTime.value=seconds;
    this.level=0;this.#target(gain.gain,0,0);
    try{
      filter.connect(delay).connect(gain).connect(destination);
      source.connect(filter);this.#source=source
    }catch(error){this.dispose();throw error}
  }
  set(level,seconds=.065,epsilon=.003){
    if(!Number.isFinite(level)||level<0)throw RangeError('Invalid reflection level');
    if(this.#gain&&this.#target(this.#gain.gain,level,seconds,epsilon))this.level=level;
    return this
  }
  dispose(){
    if(!this.#gain)return;
    try{this.#source?.disconnect(this.#filter)}catch{/* The source may already be detached. */}
    this.#filter.disconnect();this.#delay.disconnect();this.#gain.disconnect();
    this.#source=this.#filter=this.#delay=this.#gain=this.#target=null
  }
}

// Snapshot the source, then move it in the horizontal plane. Placing heel
// strikes a little ahead of the ears prevents extreme left/right swings.
export function audioPoint(position,camera,side=0,ahead=0,out={}){
  const x=position.x??position[0],y=position.y??position[1],z=position.z??position[2];
  if(!Number.isFinite(x+y+z+side+ahead))throw TypeError('Expected a finite audio position and offsets');
  const axis=camera?.matrixWorld?.elements;
  if(camera&&(!axis||!Number.isFinite(axis[0]+axis[2])))throw TypeError('Expected horizontal listener axes');
  let rx=axis?.[0]??1,rz=axis?.[2]??0;
  if(axis){
    let length=Math.hypot(rx,rz);
    if(length<1e-6){
      // A 90 degree roll makes the camera right axis nearly vertical.
      // Recover the horizontal right direction from its backward axis.
      rx=axis[10];rz=-axis[8];length=Math.hypot(rx,rz)
    }
    if(length>=1e-6&&Number.isFinite(length)){rx/=length;rz/=length}
    else{rx=1;rz=0}
  }
  out.x=x+ahead*rz+side*rx;
  out.y=y;
  out.z=z-ahead*rx+side*rz;
  return out
}

// Leave enough time for a release or a room tail before pausing this mixer.
// The caller owns page visibility and can suppress wake-up when hidden.
export class AudioIdle{
  #mixer;#timer;#delay;
  constructor(mixer,delayMs=520){
    if(typeof mixer?.pause!=='function')throw TypeError('Expected a mixer with pause()');
    if(!Number.isFinite(delayMs)||delayMs<0||delayMs>2147483647)throw RangeError('Invalid idle delay');
    this.#mixer=mixer;this.#delay=delayMs
  }
  get pending(){return this.#timer!==undefined}
  rest(){
    if(!this.#mixer||this.#mixer.closed)return;
    this.cancel();
    this.#timer=setTimeout(()=>{
      this.#timer=undefined;
      if(this.#mixer&&!this.#mixer.closed)this.#mixer.pause(true)
    },this.#delay)
  }
  cancel(){
    if(this.pending){clearTimeout(this.#timer);this.#timer=undefined}
  }
  wake(visible=true){
    this.cancel();
    if(visible&&this.#mixer&&!this.#mixer.closed&&this.#mixer.paused)this.#mixer.pause(false)
  }
  dispose(){this.cancel();this.#mixer=null}
}

function hold(param,t){
  const v=param.value;
  if(param.cancelAndHoldAtTime)param.cancelAndHoldAtTime(t);
  else param.cancelScheduledValues(t);
  param.setValueAtTime(v,t)
}
export function audioRamp(param,t,value,duration){
  if(!Number.isFinite(t+duration+value)||t<0||duration<0)throw RangeError('Invalid audio ramp');
  hold(param,t);
  if(duration>0)param.linearRampToValueAtTime(value,t+duration);
  else param.setValueAtTime(value,t)
}
// The callback schedules a note at the precise audio time and returns the
// interval to the next attack. A late task skips stale attacks.
export class AudioQueue{
  #timer;#context;#schedule;#ahead;#lead;#period;#next=0;#want=false;#filling=false;#revision=0;
  constructor(context,schedule,{ahead=.35,lead=.018,period=.14}={}){
    if(!context||typeof schedule!=='function')throw TypeError('Expected a context and a schedule callback');
    if(!Number.isFinite(ahead+lead+period)||lead<0||period<=0||ahead<=lead||ahead<=period||ahead>30)
      throw RangeError('Audio lookahead must exceed lead and period and stay within 30 seconds');
    this.#context=context;this.#schedule=schedule;
    this.#ahead=ahead;this.#lead=lead;this.#period=period
  }
  get active(){return this.#timer!==undefined}
  get #running(){
    const c=this.#context;
    return !!c&&(c.state===undefined||c.state==='running')
  }
  fill(){
    if(!this.#running||this.#filling)return;
    const t=this.#context.currentTime,revision=this.#revision;
    if(this.#next<t)this.#next=t+this.#lead;
    this.#filling=true;
    try{
      while(this.#next<t+this.#ahead){
        const seconds=this.#schedule(this.#next);
        if(revision!==this.#revision)return;
        if(!Number.isFinite(seconds)||seconds<.001)throw RangeError('Schedule must return at least .001 seconds');
        this.#next+=seconds;
        if(!this.#running)return
      }
    }finally{this.#filling=false}
  }
  #clear(){
    if(this.active){clearInterval(this.#timer);this.#timer=undefined}
  }
  #sync=()=>{
    if(!this.#want)return;
    if(!this.#running){
      this.#clear();
      if(this.#context.state==='closed')this.stop();
      return
    }
    try{
      this.fill();
      if(this.#want&&this.#running&&!this.active)this.#timer=setInterval(this.#sync,this.#period*1000)
    }catch(error){this.stop();throw error}
  };
  start(){
    if(this.#want||!this.#context)return this;
    this.#want=true;
    this.#context.addEventListener?.('statechange',this.#sync);
    this.#sync();return this
  }
  stop(){
    this.#revision++;
    if(this.#want)this.#context.removeEventListener?.('statechange',this.#sync);
    this.#want=false;this.#clear();return this
  }
  dispose(){this.stop();this.#context=this.#schedule=null}
}

// Small clock-scheduled transient. Native nodes release on their own even
// if a frame callback is delayed or an application drops the returned handle.
export function tonePulse(destination,frequency,start,length,level,type='sine'){
  if(!Number.isFinite(frequency+start+length+level)||frequency<=0||start<0||length<=.008||level<=0)
    throw RangeError('Expected positive frequency and level, a nonnegative start and length above 8 ms');
  const c=destination.context,osc=c.createOscillator(),gain=c.createGain();
  osc.type=type;osc.frequency.value=frequency;
  osc.connect(gain);gain.connect(destination);
  osc.onended=()=>{osc.onended=null;osc.disconnect();gain.disconnect()};
  gain.gain.setValueAtTime(0,start);
  gain.gain.linearRampToValueAtTime(level,start+.008);
  gain.gain.exponentialRampToValueAtTime(.00005,start+length);
  osc.start(start);osc.stop(start+length+.01);
  return osc
}
