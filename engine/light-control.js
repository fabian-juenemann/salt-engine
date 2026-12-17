import {clamp,smooth} from './math.js';
import {LightStudio} from './light-studio.js';
import {ShadowToe} from './shadow-toe.js';

const luma=c=>.2126*c.r+.7152*c.g+.0722*c.b;
const valid=v=>Number.isFinite(v)&&v>0;
const bounded=(a,b,t)=>a+(b-a)*t;

// Budget scene light and camera gain separately. Keep emissive practicals
// and GUI out of ambient metering. No render, readback or per-frame search.
export class LightControl {
  constructor({stage=null,light,lens=null,night=null,ray=null,focus=null,protect=true,toe=false,
    maxExposure=1.23,maxEV=.53}={}){
    if(!light?.uniforms?.saltEnergy||!light.uniforms.saltGround)throw TypeError('Expected Lighting');
    if(!valid(maxExposure)||!Number.isFinite(maxEV)||Math.abs(maxEV)>15)
      throw RangeError('Bad night exposure limits');
    if(stage?.lightControl)throw Error('Stage already has a light control');
    this.light=light;this.stage=stage;this.night=night;this.lens=lens;this.ray=ray;this.focus=focus;
    this.maxExposure=maxExposure;this.maxEV=maxEV;this.protect=!!protect;
    this._studio=null;
    this.toe=toe?new ShadowToe(lens,toe===true?{}:toe):null;
    this._limits=lens?.autoExposure?.material?.uniforms?.settings?.value;
    this._baseEV=this._limits?.z;this._minEV=this._limits?.y;
    this._exposure=lens?.exposure;this._applied=null;
    this._contrast=lens?.grade?.x;this._appliedContrast=null;
    this._requested=null;this._guard=false;this.disposed=false;
    if(stage)stage.lightControl=this
  }

  // No studio state or per-frame grading is created until requested.
  get studio(){
    if(this.disposed)throw Error('Light control disposed');
    if(this._studio)return this._controls;
    const owner=this._studio=new LightStudio(this);
    // Only the LightControl may apply or dispose its studio. Never apply
    // the same corrections again on top of a protected exposure.
    const controls={
      set(p){owner.set(p);return controls},
      reset(){owner.reset();return controls},
      transition(p,t){owner.transition(p,t);return controls},
      blend(a,b,t){owner.blend(a,b,t);return controls},
      capture:()=>owner.capture()
    };
    return this._controls=Object.freeze(controls)
  }

  /**
   * The meter ceiling of a preset owner (createPhotorealStage scenarios): baseEV is the day ceiling,
   * nightMaxEV the night one. update() blends between both every frame and would overwrite a direct
   * write to the meter settings, so owners set the ceiling here. Returns the previous
   * { baseEV, maxEV } for a later restore with the same call.
   */
  setMaxEV(baseEV,nightMaxEV=this.maxEV){
    if(this.disposed)throw Error('Light control disposed');
    if(!Number.isFinite(baseEV)||Math.abs(baseEV)>15||!Number.isFinite(nightMaxEV)||Math.abs(nightMaxEV)>15)
      throw RangeError('Bad meter ceiling');
    const previous={baseEV:this._baseEV,maxEV:this.maxEV};
    this._baseEV=baseEV;this.maxEV=nightMaxEV;
    const lim=this._limits;
    if(lim){lim.z=baseEV;lim.y=Math.min(this._minEV,baseEV)}
    return previous
  }

  _restoreLens(){
    if(this.lens&&this._applied===this.lens.exposure)this.lens.exposure=this._exposure;
    if(this.lens?.grade&&this._appliedContrast===this.lens.grade.x)this.lens.grade.x=this._contrast
  }

  beginFrame(){
    if(!this.disposed){
      this._restoreLens();this._applied=this._appliedContrast=null;
      this._studio?.beginFrame()
    }
    return this
  }

  update(frame,dt=0){
    if(this.disposed)return this;
    const lens=this.lens;
    if(this._studio){
      // Remove only the previous guard. Keep newly authored camera values.
      this._restoreLens();this._studio.apply(dt);
      this._applied=this._appliedContrast=null
    }
    const day=clamp(frame?.day??this.light.uniforms.saltDay.value);
    const night=this.protect?1-smooth(.08,.68,day):0;
    this._guard=false;
    if(this.toe)this.toe.update(this.protect?day:1);
    if(lens){
      // A caller can supply a new artistic baseline each tick. Remember the
      // unclipped gain when the application leaves the previous frame intact.
      if(this._applied===null||this._applied!==lens.exposure)this._exposure=lens.exposure;
      if(!valid(this._exposure))throw RangeError('Expected positive finite lens exposure');
      // LensPass contrasts around middle gray before tonemapping. Limit the
      // negative offset in low light to avoid clipping nearby dark surfaces.
      if(lens.grade&&!this.toe){
        if(this._appliedContrast!==lens.grade.x)this._contrast=lens.grade.x;
        const c=this._contrast,limit=.986+.008*(1-(this.night?.moon??.72));
        this._appliedContrast=lens.grade.x=bounded(c,Math.min(c,limit),night)
      }
      const ask=this._requested=this._exposure;
      const ceiling=bounded(ask,Math.min(ask,this.maxExposure),night);
      this._guard=ceiling<ask;
      this._applied=lens.exposure=ceiling;
      const lim=this._limits;
      if(lim){
        const top=bounded(this._baseEV,Math.min(this._baseEV,this.maxEV),night);
        lim.y=Math.min(this._minEV,top);lim.z=top;
        this._guard=this._guard||top<this._baseEV
      }
    }
    return this
  }

  report(){
    const u=this.light.uniforms,day=u.saltDay.value;
    const key=luma(u.saltEnergy.value),sky=luma(u.saltZenith.value);
    const air=luma(u.saltAir.value),ground=luma(u.saltGround.value),horizon=luma(u.saltHorizon.value);
    const exposure=this.lens?.exposure??1;
    const maxEV=this.lens?.autoExposure?.enabled?this._limits?.z??null:null;
    const ray=this.ray?.report?.()??null;
    const warnings=[];
    if(day<.08){
      if(key>.40)warnings.push('key-high');
      if(sky>.043||air>.058||horizon>.11)warnings.push('sky-high');
      if(ground>Math.max(.018,1.3*sky))warnings.push('ground-high');
      if(exposure>this.maxExposure+.001||maxEV!=null&&maxEV>this.maxEV+.001)warnings.push('exposure-high')
    }
    if(ray?.dirty)warnings.push('rays-dirty');
    return {day,moon:this.night?.moon??null,city:this.night?.city??null,key,sky,ground,air,horizon,
      exposure,surfaceGain:u.saltExposure.value,maxEV,requested:this._requested,limited:this._guard,ray,warnings}
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    if(this.stage?.lightControl===this)delete this.stage.lightControl;
    this._restoreLens();this._studio?.dispose();this._studio=this._controls=null;
    if(this._limits){this._limits.y=this._minEV;this._limits.z=this._baseEV}
    this.toe?.dispose();this.toe=null;
    this.stage=null;this.ray=null;this.focus=null
  }
}
