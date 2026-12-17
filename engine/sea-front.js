import {clamp} from './math.js';

// Single seconds clock for the field, its visible envelope and any wind-driven effects.
// The caller owns GPU resources and supplies a normalized sun direction.
const fields=['intensity','windX','windZ','flash','wet','seaIntensity'];
export class SeaFront {
  constructor({vortex=null,sea=null,swell=null,effects=[],sun=undefined,...frame}={}){
    this.vortex=vortex;this.sea=sea;this.swell=swell;
    this._time=0;this._effects=[];
    this._cur={intensity:1,windX:8,windZ:2,flash:0,wet:1,sun};
    this._tgt={...this._cur};this._tau=0;
    this.set(frame);
    for(const fx of effects)this.add(fx)
  }
  get time(){return this._time}
  get state(){return this._cur}
  get canLaunch(){return typeof this.swell?.launch==='function'}
  set(patch,smoothSec=0){
    if(!Number.isFinite(smoothSec)||smoothSec<0)throw RangeError('Bad transition time');
    const t=this._tgt,c=this._cur;
    if(patch.sun!==undefined)c.sun=t.sun=patch.sun;
    for(const key of fields){
      let v=patch[key];
      if(!Number.isFinite(v))continue;
      if(key==='intensity'||key==='seaIntensity')v=clamp(v,0,1.5);
      if(key==='seaIntensity'&&c.seaIntensity===undefined)c.seaIntensity=c.intensity;
      if(key==='flash')v=Math.max(0,v);
      if(key==='wet')v=clamp(v);
      t[key]=v;
      if(!smoothSec)c[key]=v
    }
    // Null returns wave amplitude to the vortex/effects control.
    if(patch.seaIntensity===null){delete c.seaIntensity;delete t.seaIntensity}
    if(smoothSec)this._tau=smoothSec;
    return this
  }
  add(effect) {
    if (!effect || typeof effect.update !== 'function') throw new TypeError('Effect requires update(t, state)');
    if (!this._effects.includes(effect)) this._effects.push(effect);
    return this;
  }

  remove(effect) {
    const idx = this._effects.indexOf(effect);
    if (idx !== -1) this._effects.splice(idx, 1);
    return this;
  }

  launch(opts = {}) {
    if (!this.canLaunch) return false;
    this.swell.launch(opts, this._time);
    return true;
  }

  step(dt) {
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid dt');
    this._time += dt;
    const t=this._time,c=this._cur,g=this._tgt;
    if(this._tau>0 && dt>0){
      const a=-Math.expm1(-dt/this._tau);
      let err=0;
      for(const key of fields){
        if(g[key]===undefined)continue;
        c[key]+=(g[key]-c[key])*a;err+=Math.abs(g[key]-c[key])
      }
      if(err<1e-6){Object.assign(c,g);this._tau=0}
    }
    this.vortex?.step(t,c.intensity);
    this.swell?.step(t);
    this.sea?.update(t,c);
    for(const effect of this._effects)effect.update(t,c);
    return this
  }
}
