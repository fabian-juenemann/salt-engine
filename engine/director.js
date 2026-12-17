import {Vector3,Quaternion,MathUtils} from 'three';
import {clamp,lerp,ramp,smooth} from './math.js';

const ease={linear:t=>t,smooth:t=>t*t*(3-2*t),smoother:t=>t*t*t*(t*(t*6-15)+10),in:t=>t*t,out:t=>t*(2-t)};
function sorted(xs){return [...xs].sort((a,b)=>a.at-b.at)}
function indexAt(keys,t){
  let a=-1,b=keys.length;
  while(a+1<b){const m=(a+b)>>>1;if(keys[m].at<=t)a=m;else b=m}
  return a
}
function finite(t){
  if(!Number.isFinite(t))throw RangeError('Expected finite time');
  return t
}
function triple(p){return p?.length===3&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Number.isFinite(p[2])}
function same(a,b){return a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2]}
function spline(a,b,c,d,t){
  const u=t*t;
  return b+.5*((c-a)*t+(2*a-5*b+4*c-d)*u+(3*b-a-3*c+d)*u*t)
}
function interpolate(v,a,b,c,d,t,curved){
  if(curved&&same(b,c))v.fromArray(b);
  else if(curved)for(let j=0;j<3;j++)v.setComponent(j,spline(a[j],b[j],c[j],d[j],t));
  else v.set(lerp(b[0],c[0],t),lerp(b[1],c[1],t),lerp(b[2],c[2],t))
}
function target(key,point,scratch){
  const p=key.look;
  if(p.isObject3D)return p.getWorldPosition(point).toArray(scratch);
  if(p.isVector3)return p.toArray(scratch);
  return p
}
function fov(key,camera,base){
  return key?.focalLength!==undefined?
    MathUtils.radToDeg(2*Math.atan(.5*camera.getFilmHeight()/key.focalLength)):key?.fov??base
}

// Approximate arc length once per paced segment, never in the render loop.
// The stored table concerns eye motion. Aim, roll and lens stay on shot time.
function lengths(a,b,c,d){
  const arc=new Float32Array(33),v=new Vector3(),p=new Vector3().fromArray(b);
  for(let i=1;i<arc.length;i++){
    interpolate(v,a,b,c,d,i/32,true);
    arc[i]=arc[i-1]+v.distanceTo(p);p.copy(v)
  }
  return arc
}
function distanceTime(arc,t){
  if(t===0||t===1||!arc[32])return t;
  const s=t*arc[32];
  let a=0,b=32;
  while(a+1<b){const m=(a+b)>>>1;if(arc[m]<=s)a=m;else b=m}
  return (a+ramp(arc[a],arc[b],s))/32
}

// A cut jumps on arrival. No splines leak through the cut. Missing lenses
// inherit the last explicit lens, independent of the order of samples.
export class CameraTrack{
  constructor(keys){
    if(!keys.length)throw Error('At least one camera key required');
    this.keys=sorted(keys);this.point=new Vector3();this.initial=new WeakMap();
    this.lenses=[];this.cuts=[];this.arcs=[];this.targets=[[],[],[],[]];
    let lens;
    for(const k of this.keys){
      finite(k.at);
      if(!triple(k.eye)||!(triple(k.look)||k.look?.isObject3D||k.look?.isVector3))
        throw TypeError('Expected eye and look triples or a world look target');
      if(k.fov!==undefined&&(!(finite(k.fov)>0&&k.fov<180)||k.focalLength!==undefined)||
        k.focalLength!==undefined&&finite(k.focalLength)<=0)throw RangeError('Invalid camera lens');
      if(k.roll!==undefined)finite(k.roll);
      if(k.cut)this.cuts.push(k);
      if(k.fov!==undefined||k.focalLength!==undefined)lens=k;
      this.lenses.push(lens)
    }
    for(let i=0;i<this.keys.length-1;i++){
      const b=this.keys[i],c=this.keys[i+1];
      if(b.curve!=='paced'||c.cut||same(b.eye,c.eye))continue;
      const a=(!b.cut&&this.keys[i-1])||b,d=(!this.keys[i+2]?.cut&&this.keys[i+2])||c;
      this.arcs[i]=lengths(a.eye,b.eye,c.eye,d.eye)
    }
  }
  cutBetween(from,to){
    return indexAt(this.cuts,from)!==indexAt(this.cuts,to)
  }
  sample(camera,time){
    const keys=this.keys,i=Math.max(0,indexAt(keys,finite(time))),b=keys[i],c=keys[i+1]||b;
    const a=(!b.cut&&keys[i-1])||b,d=(!keys[i+2]?.cut&&keys[i+2])||c;
    const curve=b.curve==='spline'||b.curve==='paced';
    const easing=Object.hasOwn(ease,b.ease)?ease[b.ease]:ease.smooth;
    const t=c.cut||b===c?0:easing(ramp(b.at,c.at,time)),arc=this.arcs[i];
    const v=this.point,w=this.targets;
    if(!t){
      camera.position.fromArray(b.eye);v.fromArray(target(b,v,w[1]))
    }else{
      interpolate(camera.position,a.eye,b.eye,c.eye,d.eye,arc?distanceTime(arc,t):t,curve);
      interpolate(v,curve?target(a,v,w[0]):null,target(b,v,w[1]),target(c,v,w[2]),curve?target(d,v,w[3]):null,t,curve)
    }
    camera.lookAt(v);
    const roll=lerp(b.roll||0,c.roll||0,t);
    if(roll)camera.rotateZ(MathUtils.degToRad(roll));
    if(camera.isPerspectiveCamera&&this.lenses[this.lenses.length-1]){
      if(!this.initial.has(camera))this.initial.set(camera,camera.fov);
      const left=this.lenses[i],right=this.lenses[i+1]??left,base=this.initial.get(camera);
      // A pair specified in millimetres interpolates physical focal length.
      const angle=left?.focalLength&&right?.focalLength?
        MathUtils.radToDeg(2*Math.atan(.5*camera.getFilmHeight()/lerp(left.focalLength,right.focalLength,t))):
        lerp(fov(left,camera,base),fov(right,camera,base),t);
      if(angle!==camera.fov){camera.fov=angle;camera.updateProjectionMatrix()}
    }
    return camera
  }
}

// Capture the displayed pose at a change of ownership. Apply after the new
// controller has written the desired pose for this frame. No second camera.
export class CameraHandoff{
  constructor(){
    this.position=new Vector3();this.rotation=new Quaternion();this.active=false
  }
  capture(camera,seconds=.45){
    if(finite(seconds)<0)throw RangeError('Negative transition duration');
    this.position.copy(camera.position);this.rotation.copy(camera.quaternion);
    this.fov=camera.fov;this.zoom=camera.zoom;
    this.duration=seconds;this.elapsed=0;this.active=seconds>0;return this
  }
  apply(camera,dt){
    if(!this.active)return camera;
    if(finite(dt)<0)throw RangeError('Negative frame duration');
    this.elapsed+=dt;
    if(this.elapsed>=this.duration){this.active=false;return camera}
    const k=1-smooth(0,this.duration,this.elapsed);
    camera.position.lerp(this.position,k);camera.quaternion.slerp(this.rotation,k);
    if(camera.isPerspectiveCamera&&this.fov!==undefined&&(camera.fov!==this.fov||camera.zoom!==this.zoom)){
      camera.fov=lerp(camera.fov,this.fov,k);camera.zoom=lerp(camera.zoom,this.zoom,k);
      camera.updateProjectionMatrix()
    }
    return camera
  }
  cancel(){this.active=false;return this}
}

// Continuous state comes from sample(). One-shot side effects fire only on
// forward crossings. The version also protects same-clip re-entry from cues.
export class Director{
  constructor(clips={}, {camera,mixer,group='cinema',onCaption,onChange,onFinish,onControl,onCut,warnOnSeekSkip=true,driver=null,driverDamping=0}={}){
    this.clips=new Map(Object.entries(clips));this.camera=camera;this.mixer=mixer;this.group=group;
    this.onCaption=onCaption;this.onChange=onChange;this.onFinish=onFinish;this.onControl=onControl;this.onCut=onCut;
    this.warnOnSeekSkip=warnOnSeekSkip;this.lastSeekSkipped=0;this.driver=driver;this.driverDamping=driverDamping;
    this._driverHold=false;this._driverBase=NaN;
    this.time=0;this._speed=1;this.paused=false;this.running=false;this.key='';this.caption='';this.waiting=false;
    this._waitElapsed=0;this._hintFired=false;
    this.clip=this.track=null;this.control=true;this._version=this._retimed=0;this._tails=new Set()
  }
  add(id,clip){this.clips.set(id,clip);return this}
  get speed(){return this._speed}
  set speed(rate){
    if(finite(rate)<0)throw RangeError('Negative playback rate');
    if(rate===this._speed)return;
    this._speed=rate;
    if(this.running&&!this.waiting&&this.gates[this.gateCursor]?.at!==this.time){
      this._retimed++;
      const version=this._version;
      try{this._silence();this._resume()}catch(e){this._fail(e,version)}
    }
  }
  _control(enabled){
    if(this.control!==enabled){this.control=enabled;this.onControl?.(enabled)}
  }
  _fail(error,version){
    if(this.running&&version===this._version){
      try{this.stop()}catch(cleanup){throw new AggregateError([error,cleanup],'Clip and cleanup failed')}
    }
    throw error
  }
  play(id,offset=0){
    const c=this.clips.get(id);
    if(!c||!Number.isFinite(c.duration)||c.duration<0)throw Error('Invalid clip '+id);
    finite(offset);
    const track=Array.isArray(c.camera)?new CameraTrack(c.camera):c.camera;
    const cues=sorted(c.cues||[]),captions=sorted(c.captions||[]),gates=sorted(c.gates||[]);
    for(const gate of gates){
      if(finite(gate.at)<0||gate.at>c.duration||
        gate.id!==undefined&&(typeof gate.id!=='string'||!gate.id))throw RangeError('Invalid gate');
      if(gate.hintAfter!==undefined&&finite(gate.hintAfter)<0)throw RangeError('Invalid gate hintAfter');
      if(gate.autoAfter!==undefined&&finite(gate.autoAfter)<0)throw RangeError('Invalid gate autoAfter');
    }
    for(const cue of cues){
      finite(cue.at);
      if(cue.duration!==undefined&&finite(cue.duration)<0)throw RangeError('Invalid cue duration')
    }
    let overlap=false,lastEnd=-Infinity;
    for(const line of captions){
      if(finite(line.end)<finite(line.at))throw RangeError('Invalid caption');
      if(line.at<lastEnd)overlap=true;
      lastEnd=line.end
    }
    this.stop();
    if(this.running)return this;
    if(this.paused)this.pause(false);
    this.key=id;this.clip=c;this.time=0;this.waiting=false;this.running=true;
    this._driverHold=false;this._driverBase=NaN;
    this.cues=cues;this.captions=captions;this.gates=gates;this._overlap=overlap;
    this.cursor=0;this.gateCursor=0;this.track=track??null;
    const version=++this._version;
    try{
      this.onChange?.(id);if(version!==this._version)return this;
      this._control(false);if(version!==this._version)return this;
      c.enter?.(this);if(version!==this._version)return this;
      if(offset>0)this.seek(offset);else this.advance(0,'play')
    }catch(e){this._fail(e,version)}
    return this
  }
  _sound(cue,elapsed){
    if(!this.mixer||!this.speed||!cue.sound||elapsed>=cue.duration)return;
    const pitch=cue.options?.pitch??1;
    const voice=this.mixer.play(cue.sound,{...cue.options,group:this.group,pitch:pitch*this.speed,
      offset:(cue.options?.offset??0)+elapsed*pitch});
    if(voice&&cue.duration!==undefined)this._tails.add({voice,end:cue.at+cue.duration})
  }
  _silence(){
    this._tails.clear();this.mixer?.stopGroup(this.group)
  }
  _resume(release=false){
    if(!this.mixer||!this.speed)return;
    for(let i=0;i<this.cursor;i++){
      const cue=this.cues[i],elapsed=this.time-cue.at;
      if(cue.duration>elapsed||release&&elapsed===0&&cue.duration===undefined)this._sound(cue,elapsed)
    }
  }
  _wait(gate){
    this.waiting=gate.id??true;
    this._waitElapsed=0;this._hintFired=false;
    const version=this._version;
    this._control(true);if(version===this._version)gate.enter?.(this)
  }
  advance(dt,reason){
    if(!this.running||this.paused)return;
    const stepDt=Math.max(0,finite(dt));
    const driveFn=this.clip?.driver??this.driver;
    if(typeof driveFn==='function'&&reason!=='play'){
      const target=driveFn(this,stepDt);
      if(Number.isFinite(target)){
        if(this._driverHold){
          if(Number.isFinite(this._driverBase)&&Math.abs(target-this._driverBase)<1e-3)return;
          this._driverHold=false;
        }
        const clamped=clamp(target,0,this.clip.duration);
        const next=this.driverDamping>0&&stepDt>0?lerp(this.time,clamped,1-Math.exp(-this.driverDamping*stepDt)):clamped;
        this.scrub(next);
      }
      return;
    }
    if(this.waiting){
      const gate=this.gates[this.gateCursor];
      if(!gate)return;
      const version=this._version;
      this._waitElapsed+=stepDt;
      try{
        if(!this._hintFired&&gate.hintAfter!==undefined&&this._waitElapsed>=gate.hintAfter){
          this._hintFired=true;
          gate.onHint?.(this,gate);
          if(version!==this._version||!this.waiting)return;
        }
        if(gate.autoAfter!==undefined&&this._waitElapsed>=gate.autoAfter){
          gate.onAuto?.(this,gate);
          if(version!==this._version||!this.waiting)return;
          const choice=gate.autoChoice!==undefined?gate.autoChoice:(gate.choices?Object.keys(gate.choices)[0]:undefined);
          this.release(gate.id,choice);
        }
      }catch(e){this._fail(e,version)}
      return;
    }
    const version=this._version,c=this.clip,gate=this.gates[this.gateCursor];
    const end=Math.min(c.duration,gate?.at??Infinity),previous=this.time;
    this.time=Math.min(end,this.time+stepDt*this.speed);
    const hold=gate&&this.time>=gate.at;
    try{
      if(hold)this._silence();
      else if(this._tails.size)for(const tail of this._tails){
        if(tail.end<=this.time)tail.voice.stop();
        if(tail.end<=this.time||!tail.voice.active)this._tails.delete(tail)
      }
      while(this.cursor<this.cues.length&&this.cues[this.cursor].at<=this.time){
        const cue=this.cues[this.cursor++],before=this._retimed;cue.fire?.(this,cue);
        if(version!==this._version)return;
        // A rate change inside fire() has already restarted all active
        // intervals, including this one. One-shots still need dispatch.
        if(!hold&&(before===this._retimed||cue.duration===undefined))this._sound(cue,this.time-cue.at)
      }
      this.sample();if(version!==this._version)return;
      if(reason||this.track?.cutBetween?.(previous,this.time)){
        this.onCut?.(this.key,this.time,reason||'cut');
        if(version!==this._version)return
      }
      if(hold)this._wait(gate);
      else if(this.time>=c.duration)this.finish()
    }catch(e){this._fail(e,version)}
  }
  sample(){
    if(!this.clip)return;
    const version=this._version;
    try{
      if(this.camera&&this.track)this.track.sample(this.camera,this.time);
      if(version!==this._version)return;
      this.clip.sample?.(this.time,this);if(version!==this._version)return;
      // Seek directly to the last eligible line. If lines overlap, an older
      // one can become visible again after the newer line ends.
      const lines=this.captions;
      let i=indexAt(lines,this.time);
      if(this._overlap)while(i>=0&&this.time>=lines[i].end)i--;
      this.setCaption(i>=0&&this.time<lines[i].end?lines[i].text:'')
    }catch(e){this._fail(e,version)}
  }
  setCaption(s){if(s!==this.caption){this.caption=s;this.onCaption?.(s)}}
  release(id,choice){
    if(!this.waiting||this.paused||(id!==undefined&&id!==this.waiting))return false;
    const options=this.gates[this.gateCursor].choices;
    if(options&&(choice===undefined||!Object.hasOwn(options,choice)))return false;
    const next=options?.[choice];
    if(next!==undefined&&next!==null){
      if(!this.clips.has(next))throw Error('Unknown branch '+next);
      this.finish(false,next);return true
    }
    const version=++this._version;
    try{
      this.gateCursor++;this.waiting=false;this._waitElapsed=0;this._hintFired=false;this._control(false);
      if(version===this._version){this._resume(true);this.advance(0)}
    }catch(e){this._fail(e,version)}
    return true
  }
  pause(flag=true){this.paused=flag;this.mixer?.pause(flag);return this}
  scrub(time){
    if(!this.clip)return this;
    finite(time);
    const version=this._version,previous=this.time,next=clamp(time,0,this.clip.duration);
    this.time=next;
    try{
      if(next>previous){
        while(this.cursor<this.cues.length&&this.cues[this.cursor].at<=next){
          const cue=this.cues[this.cursor++];
          cue.fire?.(this,cue);
          if(version!==this._version)return this;
          this._sound(cue,next-cue.at);
        }
      }else if(next<previous){
        const newCursor=indexAt(this.cues,next)+1;
        for(let i=this.cursor-1;i>=newCursor;i--){
          const cue=this.cues[i];
          cue.reverse?.(this,cue);
          if(version!==this._version)return this;
        }
        this.cursor=newCursor;
        for(let i=0;i<newCursor;i++){
          const cue=this.cues[i];
          if(cue.state&&typeof cue.fire==='function'){
            cue.fire(this,cue);
            if(version!==this._version)return this;
          }
        }
      }
      this.sample();if(version!==this._version)return this;
      const lo=Math.min(previous,next),hi=Math.max(previous,next);
      if(lo!==hi&&this.track?.cutBetween?.(lo,hi)){
        this.onCut?.(this.key,this.time,'cut');
      }
    }catch(e){this._fail(e,version)}
    return this
  }
  seek(time){
    if(!this.clip)return this;
    finite(time);
    const version=++this._version;
    try{
      this._silence();
      this.time=clamp(time,0,this.clip.duration);this.waiting=false;this._waitElapsed=0;this._hintFired=false;
      this.cursor=indexAt(this.cues,this.time)+1;
      // Replay state-preserving cues in chronological order and count skipped one-shot fires.
      let skipped=0;
      for(let i=0;i<this.cursor;i++){
        const cue=this.cues[i];
        if(typeof cue.fire!=='function')continue;
        if(cue.state){
          cue.fire(this,cue);
          if(version!==this._version)return this;
        }else{
          skipped++;
        }
      }
      this.lastSeekSkipped=skipped;
      if(skipped>0&&this.warnOnSeekSkip){
        console.warn(
          `Director.seek(${this.time.toFixed(2)}s) on "${this.key}" skipped ${skipped} one-shot cue.fire callback(s). ` +
          `Mark state-setting cues with { state: true } or move persistent state into clip.enter() / clip.sample().`
        );
      }
      this.gateCursor=this.gates.findIndex(x=>x.at>=this.time);
      if(this.gateCursor===-1)this.gateCursor=this.gates.length;
      const gate=this.gates[this.gateCursor],hold=gate?.at===this.time;
      if(!hold){
        this._control(false);if(version!==this._version)return this;
        this._resume()
      }
      this.sample();if(version!==this._version)return this;
      const driveFn=this.clip?.driver??this.driver;
      if(typeof driveFn==='function'){
        this._driverBase=driveFn(this,0);
        this._driverHold=true;
      }
      this.onCut?.(this.key,this.time,'seek');
      if(hold&&version===this._version)this._wait(gate)
    }catch(e){this._fail(e,version)}
    return this
  }
  skip(){
    if(!this.running||this.clip.skippable===false)return false;
    const version=++this._version;
    try{
      this.time=this.clip.duration;this.sample();
      if(version===this._version)this.onCut?.(this.key,this.time,'skip');
      if(version===this._version)this.finish(true)
    }catch(e){this._fail(e,version)}
    return true
  }
  restart(){if(this.key)this.play(this.key);return this}
  finish(skipped=false,branch){
    if(!this.running)return;
    const id=this.key,c=this.clip;
    this.stop();this.onFinish?.(id,skipped);
    if(this.running)return;
    const next=branch??(typeof c.next==='function'?c.next(this,skipped):c.next);
    if(next&&!this.running)this.play(next)
  }
  stop(){
    if(!this.running){this.setCaption('');return this}
    const c=this.clip,version=++this._version;
    this.running=this.waiting=false;this.clip=this.track=null;
    this.cues=this.captions=this.gates=null;
    try{this._silence()}
    finally{
      try{if(this.paused)this.pause(false);this.setCaption('')}
      finally{
        try{if(version===this._version)this._control(true)}
        finally{c.exit?.(this)}
      }
    }
    return this
  }
  dispose(){this.clips.clear();this.stop()}
}

