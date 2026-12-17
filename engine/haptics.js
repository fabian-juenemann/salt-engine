import {clamp} from './math.js';

// Strong and weak motor weights, then the duration of a full impact in ms.
const defaults=new Map([
  ['default',[.65,.55,32]],['stone',[.9,.45,44]],['metal',[.42,.9,34]],
  ['wood',[.64,.42,28]],['dirt',[.4,.28,22]],['grass',[.15,.24,16]],
  ['carpet',[.14,.12,12]],['water',[.24,.39,24]]
]);
const gestures=new Set(['click','pointerdown','pointerup','keydown','keyup','mousedown','mouseup','touchend']);
const durationCap=48,phoneCap=24,magnitudeCap=.5,minGap=120,expiry=180;

export class Haptics{
  constructor({host=globalThis,gamepad,vibrate=true,gain=.6,cooldown=160,surfaces}={}){
    if(gamepad!==undefined&&gamepad!==false&&!(Number.isInteger(gamepad)&&gamepad>=0))
      throw RangeError('Invalid gamepad index');
    if(!Number.isFinite(gain)||gain<0||gain>1||!Number.isFinite(cooldown)||cooldown<0)
      throw RangeError('Expected gain in 0..1 and a nonnegative cooldown');
    this._host=host;this._pad=gamepad;this._phone=vibrate;this._gain=gain;
    this._cooldown=Math.max(minGap,cooldown);this._next=0;
    this._profiles=defaults;
    if(surfaces){
      this._profiles=new Map(defaults);
      for(const [name,{strong,weak,duration}] of Object.entries(surfaces)){
        if(![strong,weak,duration].every(Number.isFinite)||strong<0||weak<0||duration<=0)
          throw RangeError('Invalid surface '+name);
        this._profiles.set(name.toLowerCase(),[strong,weak,duration])
      }
    }
    this._enabled=this._paused=this._disposed=this._away=false;
    this._active=this._blocked=null;this._off=[];this._clear()
  }
  get enabled(){return this._enabled}
  get paused(){return this._paused}
  get disposed(){return this._disposed}
  get cooldown(){return this._cooldown}
  _now(){return this._host.performance?.now?.()??Date.now()}
  _clear(){this._strong=this._weak=this._duration=0}
  _ready(){return this.enabled&&!this.paused&&!this._away&&!this._host.document?.hidden}
  enable(event){
    if(this.disposed)return false;
    if(this.enabled)return true;
    const host=this._host,nav=host.navigator,activation=nav?.userActivation?.isActive;
    if(!nav||host.document?.hidden||activation===false)return false;
    if(event?(!event.isTrusted||event.repeat||!gestures.has(event.type)):!activation)return false;
    if((this._pad===false||typeof nav.getGamepads!=='function')&&(!this._phone||typeof nav.vibrate!=='function'))return false;
    const on=(target,type,fn)=>{
      if(!target?.addEventListener||!target.removeEventListener)return;
      target.addEventListener(type,fn);
      this._off.push(()=>target.removeEventListener(type,fn))
    };
    const away=()=>{this._away=true;this.stop()},back=()=>{this._away=false};
    on(host,'blur',away);on(host,'focus',back);on(host,'pagehide',away);on(host,'pageshow',back);
    on(host.document,'visibilitychange',()=>{if(host.document.hidden)this.stop()});
    on(host,'gamepadconnected',()=>{this._blocked=null});
    this._away=false;this._enabled=true;return true
  }
  disable(){
    this._enabled=false;this.stop();this._blocked=null;
    for(const off of this._off)off();
    this._off.length=0;return this
  }
  pulse(strong,weak,duration=20){
    if(!this._ready()||!Number.isFinite(strong)||!Number.isFinite(weak)||!Number.isFinite(duration)||duration<=0)return false;
    const low=clamp(strong*this._gain,0,magnitudeCap),high=clamp(weak*this._gain,0,magnitudeCap);
    if(!low&&!high)return false;
    const now=this._now();
    if(this._duration&&now-this._first>expiry)this._clear();
    if(!this._duration)this._first=now;
    // Maxima retain a distinct high and low impact without summing a contact storm.
    this._strong=Math.max(this._strong,low);this._weak=Math.max(this._weak,high);
    this._duration=Math.max(this._duration,clamp(Math.round(duration),1,durationCap));
    return true
  }
  _surface(surface){
    const name=typeof surface==='string'?surface:surface?.name;
    return (typeof name==='string'&&this._profiles.get(name.toLowerCase()))||this._profiles.get('default')
  }
  impact(speed,surface){
    if(!this._ready()||!Number.isFinite(speed)||speed<=.5)return false;
    const p=this._surface(surface),amount=clamp((speed-.5)/7.5);
    return this.pulse(p[0]*amount,p[1]*amount,p[2]*(.45+.55*amount))
  }
  footstep(surface,weight=1){
    if(!this._ready()||!Number.isFinite(weight)||weight<=0)return false;
    const p=this._surface(surface),amount=.35*clamp(weight);
    return this.pulse(p[0]*amount,p[1]*amount,p[2]*.5)
  }
  _actuator(nav){
    if(this._pad===false)return null;
    const pads=nav.getGamepads?.();
    if(!pads)return null;
    for(let i=0;i<pads.length;i++){
      if(this._pad!==undefined&&i!==this._pad)continue;
      const p=pads[i],a=p?.vibrationActuator;
      if(p?.connected===false||a===this._blocked||typeof a?.playEffect!=='function')continue;
      if(a.effects?!a.effects.includes('dual-rumble'):a.type&&a.type!=='dual-rumble')continue;
      return a
    }
    return null
  }
  frame(){
    if(!this._duration)return false;
    if(!this._ready()){this.stop();return false}
    const now=this._now();
    if(now-this._first>expiry){this._clear();return false}
    if(now<this._next)return false;
    const strongMagnitude=this._strong,weakMagnitude=this._weak,duration=this._duration;
    this._clear();this._next=now+this.cooldown;this._active=null;
    const nav=this._host.navigator;
    let motor;
    try{
      motor=this._actuator(nav);
      if(motor){
        const result=motor.playEffect('dual-rumble',{startDelay:0,duration,strongMagnitude,weakMagnitude});
        const request=this._active={motor,until:now+duration};
        // Never replay a rejected effect later. The next event may use the fallback.
        if(result?.then)Promise.resolve(result).then(
          ()=>{if(this._active===request)this._active=null},
          ()=>{if(this._active===request){this._active=null;this._blocked=motor}}
        );
        return true
      }
    }catch{this._blocked=motor??null}
    if(this._phone){
      const ms=clamp(Math.round(duration*Math.max(strongMagnitude,weakMagnitude)),1,phoneCap);
      try{
        if(nav.vibrate?.(ms)){this._active={motor:null,until:now+ms};return true}
      }catch{/* Unsupported or blocked. */}
    }
    return false
  }
  stop(){
    this._clear();
    const active=this._active;this._active=null;
    if(active&&this._now()<active.until){
      try{
        if(active.motor)Promise.resolve(active.motor.reset?.()).catch(()=>{});
        else this._host.navigator.vibrate?.(0)
      }catch{/* Disconnected. */}
    }
    return this
  }
  pause(flag=true){this._paused=flag;if(flag)this.stop();return this}
  dispose(){if(!this.disposed){this._disposed=true;this.disable()}}
}
