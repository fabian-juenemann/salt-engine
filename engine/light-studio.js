// Shared by the runtime, cues and the AI director. Only finite JSON input.
const ranges={
  keyEV:[0,-6,6],skyEV:[0,-6,6],groundEV:[0,-6,6],exposureEV:[0,-6,6],
  haze:[1,0,8],warmth:[0,-1,1],saturation:[1,0,4],contrast:[1,0,4]
};
export const NEUTRAL_LIGHT=Object.freeze(Object.fromEntries(
  Object.entries(ranges).map(([k,a])=>[k,a[0]])));
const keys=Object.keys(ranges);
function check(v,lo,hi,label){
  if(typeof v!=='number')throw TypeError('Expected number for '+label);
  if(!Number.isFinite(v)||v<lo||v>hi)throw RangeError('Bad '+label)
}
function validate(p){
  if(!p||typeof p!=='object'||Array.isArray(p)||
    (Object.getPrototypeOf(p)!==Object.prototype&&Object.getPrototypeOf(p)!==null))throw TypeError('Expected light settings');
  for(const k in p)if(Object.hasOwn(p,k)){
    if(!Object.hasOwn(ranges,k))throw TypeError('Unknown light parameter '+k);
    check(p[k],ranges[k][1],ranges[k][2],k)
  }
}
export function lightSettings(patch={}){
  validate(patch);return {...NEUTRAL_LIGHT,...patch}
}
function blend(a,b,t,out){
  for(let i=0;i<keys.length;i++){
    const k=keys[i],x=a[k]??NEUTRAL_LIGHT[k],y=b[k]??NEUTRAL_LIGHT[k];
    out[k]=t===1?y:x+(y-x)*t
  }
  return out
}

// Compare each slot with our last write. A fresh weather sample becomes the
// next baseline, while a static setup never accumulates an EV correction.
function color(uniform){
  return {uniform,active:false,r:0,g:0,b:0,x:0,y:0,z:0}
}
function adjust(c,gain,sat,dirty){
  const v=c.uniform.value;
  if(!c.active||v.r!==c.x||v.g!==c.y||v.b!==c.z){
    c.r=v.r;c.g=v.g;c.b=v.b
  }else if(!dirty)return;
  let r=c.r*gain.r,g=c.g*gain.g,b=c.b*gain.b;
  if(sat!==1){
    const l=.2126*r+.7152*g+.0722*b;
    r=Math.max(0,l+(r-l)*sat);g=Math.max(0,l+(g-l)*sat);b=Math.max(0,l+(b-l)*sat)
  }
  v.setRGB(r,g,b);c.x=v.r;c.y=v.g;c.z=v.b;c.active=true
}
function restoreColor(c){
  const v=c.uniform.value;
  if(c.active&&v.r===c.x&&v.g===c.y&&v.b===c.z)v.setRGB(c.r,c.g,c.b);
  c.active=false
}
function gain(out,ev,w){
  const g=2**ev;
  if(!w){out.r=out.g=out.b=g;return}
  // Preserve the luminance of a neutral surface as the key warms.
  const r=1.32**w,b=.68**w,f=g/(.2126*r+.7152+.0722*b);
  out.r=r*f;out.g=f;out.b=b*f
}
const scalar=(obj,k)=>typeof obj?.[k]==='number'?{obj,k,base:0,last:null}:null;
function adjustScalar(slot,factor,offset=0){
  if(!slot)return;
  const {obj,k}=slot;
  if(slot.last!==obj[k])slot.base=obj[k];
  slot.last=obj[k]=offset?Math.max(-1,Math.min(1,slot.base+offset)):slot.base*factor
}

function restoreScalar(slot){
  if(!slot)return;
  if(slot.obj[slot.k]===slot.last)slot.obj[slot.k]=slot.base;
  slot.last=null
}

export class LightStudio {
  constructor({light,lens=null}={}){
    const u=light?.uniforms;
    if(!u?.saltEnergy?.value?.setRGB||!u.saltGround?.value?.setRGB)throw TypeError('Expected Lighting');
    if(lens&&(!Number.isFinite(lens.exposure)||!lens.grade))throw TypeError('Expected LensPass');
    this.light=light;this.lens=lens;this.disposed=false;
    this._s=lightSettings();this._from=lightSettings();this._target=lightSettings();
    this._duration=this._elapsed=0;this._dirty=this._active=false;
    this._gKey={};this._gSky={};this._gGround={};
    this._key=color(u.saltEnergy);this._ground=color(u.saltGround);
    this._sky=[u.saltZenith,u.saltHorizon,u.saltAir].filter(Boolean).map(color);
    this._haze=scalar(u.saltHaze,'value');
    this._exp=scalar(lens,'exposure')??scalar(u.saltExposure,'value');
    this._sat=scalar(lens?.grade,'y');this._con=scalar(lens?.grade,'x');
    this._warm=scalar(lens?.grade,'z')
  }
  capture(){return {...this._s}}
  set(patch){
    validate(patch);
    if(!this.disposed){
      this._duration=0;
      for(const k in patch)if(Object.hasOwn(patch,k)&&this._s[k]!==patch[k]){
        this._dirty=true;this._s[k]=patch[k]
      }
    }
    return this
  }
  reset(){return this.set(NEUTRAL_LIGHT)}
  transition(patch,seconds){
    check(seconds,0,Infinity,'seconds');validate(patch);
    if(seconds===0)return this.set(patch);
    if(!this.disposed){
      Object.assign(this._from,this._s);Object.assign(this._target,this._s,patch);
      this._duration=seconds;this._elapsed=0
    }
    return this
  }
  blend(a,b,t){
    validate(a);validate(b);check(t,0,1,'blend');
    if(!this.disposed){
      blend(a,b,t,this._s);this._duration=0;this._dirty=true
    }
    return this
  }
  apply(dt=0){
    check(dt,0,Infinity,'dt');
    if(this.disposed)return this;
    const s=this._s;
    if(this._duration&&dt>0){
      this._elapsed+=dt;
      const t=Math.min(1,this._elapsed/this._duration);
      blend(this._from,this._target,t*t*(3-2*t),s);
      this._dirty=true;
      if(t===1)this._duration=0
    }
    const dirty=this._dirty;
    if(!dirty&&!this._active)return this;
    if(dirty){
      const w=s.warmth;
      gain(this._gKey,s.keyEV,w*(this._warm?.65:.85));
      gain(this._gSky,s.skyEV,w*(this._warm?.35:.45));
      gain(this._gGround,s.groundEV,w*(this._warm?.5:.6));
      this._gain=2**s.exposureEV;
      this._dirty=false;this._active=false;
      for(let i=0;i<keys.length;i++)if(s[keys[i]]!==NEUTRAL_LIGHT[keys[i]]){this._active=true;break}
    }
    const sat=this._sat?1:s.saturation;
    adjust(this._key,this._gKey,sat,dirty);
    for(let i=0;i<this._sky.length;i++)adjust(this._sky[i],this._gSky,sat,dirty);
    adjust(this._ground,this._gGround,sat,dirty);
    adjustScalar(this._exp,this._gain);adjustScalar(this._haze,s.haze);
    adjustScalar(this._sat,s.saturation);adjustScalar(this._con,s.contrast);
    adjustScalar(this._warm,1,s.warmth*.5);
    return this
  }
  // Optional when repeatedly overwriting the baseline. Restore before
  // authoring so an exact match to yesterday's output is still a new input.
  beginFrame(){
    if(!this.disposed&&(this._active||this._dirty)){
      restoreColor(this._key);restoreColor(this._ground);
      for(let i=0;i<this._sky.length;i++)restoreColor(this._sky[i]);
      restoreScalar(this._exp);restoreScalar(this._haze);
      restoreScalar(this._sat);restoreScalar(this._con);restoreScalar(this._warm)
    }
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.beginFrame();
    this.disposed=true;this.light=this.lens=this._key=this._ground=null;this._sky.length=0;
    this._exp=this._haze=this._sat=this._con=this._warm=null
  }
}
