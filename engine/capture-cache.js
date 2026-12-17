import {Matrix4,WebGLCubeRenderTarget} from 'three';
import {ReflectionProbe} from './reflections.js';

// Gate a secondary view independently of display cadence. Only a successful
// capture consumes the slot. Omitting the camera deliberately limits motion.
export class CaptureClock{
  constructor(hz=24,tolerance=0){
    if(!(Number.isFinite(tolerance)&&tolerance>=0))throw RangeError('Bad capture tolerance');
    this.hz=hz;this.tolerance=tolerance;this.epoch=0;this.reset()
  }
  set hz(value){
    if(!(Number.isFinite(value)&&value>0))throw RangeError('Bad capture rate');
    this._hz=value
  }
  get hz(){return this._hz}
  reset(){this.last=-Infinity;this.eye=null;return this}
  due(time,camera=null,force=false){
    if(!Number.isFinite(time))throw RangeError('Bad capture time');
    return force||time<this.last||time-this.last+this.tolerance>=1/this.hz||this.eye!==camera||
      !!camera&&(this.mask!==camera.layers.mask||!this.view.equals(camera.matrixWorld)||
        !this.projection.equals(camera.projectionMatrix))
  }
  mark(time,camera=null){
    if(!Number.isFinite(time))throw RangeError('Bad capture time');
    if(camera){
      (this.view??=new Matrix4()).copy(camera.matrixWorld);
      (this.projection??=new Matrix4()).copy(camera.projectionMatrix);
      this.mask=camera.layers.mask
    }
    this.eye=camera;this.last=time;this.epoch++;return this
  }
}

// GlassVolume already tests its crop, eye and model transform. Throttle only
// the scene epoch so dragging either camera or mesh never waits for a tick.
export function scheduleGlass(stage,volume,{active,changing=()=>true,hz=24,revision=()=>0}={}){
  if(!(Number.isFinite(hz)&&hz>0))throw RangeError('Bad capture rate');
  let epoch=0,previous,last;
  const refresh=()=>volume.invalidate();
  const remove=stage.use(()=>{
    if(volume.closed)return;
    if(active)volume.enabled=active();
    if(!volume.enabled)return;
    // Absolute tick bins keep 24 Hz at a 60 Hz display, instead of drifting
    // down to 20 Hz by waiting for three frames after each capture.
    const tick=changing()?Math.floor(stage.time*hz):null,value=revision();
    if(tick!==previous||last!==value){previous=tick;last=value;epoch++}
    volume.capture(stage.renderer,stage.scene,stage.camera,epoch)
  });
  stage.canvas.addEventListener('webglcontextrestored',refresh);
  return {dispose(){
    remove();
    stage.canvas.removeEventListener('webglcontextrestored',refresh)
  }}
}

// Temporarily substitute cheaper geometry or a thin material in a secondary
// pass. Never dispose borrowed assets or expose substitutions to the main eye.
export class CaptureProxy{
  constructor(){this.entries=[];this.busy=false}
  add(mesh,{geometry,material}){
    if(this.busy||!mesh?.isMesh||!geometry&&!material||geometry&&!geometry.isBufferGeometry)
      throw TypeError('Expected a mesh and geometry or material');
    this.entries.push({mesh,geometry,material});return this
  }
  run(draw,value){
    if(this.busy)throw Error('Nested capture proxy');
    this.busy=true;
    let n=0;
    try{
      for(const entry of this.entries){
        const {mesh,geometry,material}=entry;
        entry.original=mesh.geometry;entry.finish=mesh.material;n++;
        if(geometry)mesh.geometry=geometry;
        if(material)mesh.material=material
      }
      return draw(value)
    }finally{
      while(n){
        const entry=this.entries[--n],{mesh}=entry;
        mesh.geometry=entry.original;mesh.material=entry.finish;
        entry.original=entry.finish=null
      }
      this.busy=false
    }
  }
}

const lookup='textureLod(saltLocal,ray,lod)';
export class BlendedProbe extends ReflectionProbe{
  constructor({fade=.09,interval=.135,threshold=.015,idle=.75,gain=()=>1,...options}={}){
    if(![fade,interval,threshold,idle].every(x=>Number.isFinite(x)&&x>=0)||typeof gain!=='function')
      throw RangeError('Bad probe timing or gain');
    super(options);
    if(!this.header.includes(lookup))throw Error('Missing local reflection lookup');
    this.fade=fade;this.interval=interval;this.threshold=threshold;this.idle=idle;
    this.power=this.uniforms.saltLocalPower.value;this.exposure=gain;
    this.header='uniform samplerCube priorRoom;uniform float roomMix;\n'+this.header.replace(lookup,
      '(roomMix>=1.?'+lookup+':mix(textureLod(priorRoom,ray,lod),'+lookup+',roomMix))');
    this.uniforms.priorRoom={value:null};this.uniforms.roomMix={value:1};
    this.reset()
  }
  get bytes(){return super.bytes*(this.previous?2:1)}
  release(){
    this.uniforms.priorRoom.value=null;this.uniforms.roomMix.value=1;
    this.previous?.dispose();this.previous=null;this.uniforms.saltLocalPower.value=this.power
  }
  enable(flag=true){
    super.enable(flag);
    if(!flag)this.release();
    else if(this.dirty)this.uniforms.saltLocalReady.value=0;
    return this
  }
  reset(){
    this.release();this.invalidate();this.phase=NaN;this.changed=-Infinity;this.rain=0;
    this.uniforms.saltLocalReady.value=0;this.uniforms.saltLocal.value=null;
    return this
  }
  _gain(phase,rain){
    const value=this.exposure(phase,rain);
    if(!(value>0&&Number.isFinite(value)))throw RangeError('Bad probe gain');
    return value
  }
  // Fade a completed six-face capture. Never sample a partly rendered cube.
  step(now,phase,rain,state,animated){
    if(!this.enabled||this.busy)return 0;
    const value=this._gain(phase,rain);
    if(this.dirty||!Number.isFinite(this.phase))return Infinity;
    const delta=Math.abs(phase-this.phase)+Math.abs(rain-this.rain)+(state!==this.state?1:0);
    const u=this.uniforms;
    if(!this.previous&&delta===0){u.saltLocalPower.value=this.power;return 0}
    this.changed=Math.min(this.changed,now);
    const age=now-this.changed;
    const k=u.roomMix.value=this.fade?Math.min(1,Math.max(u.roomMix.value,age/this.fade)):1;
    u.saltLocalPower.value=this.power*Math.min(2,value/(this.gain*k+this.priorGain*(1-k)));
    if(k<1)return 0;
    u.priorRoom.value=null;
    if(this.previous&&!animated&&!delta&&age>this.idle)this.release();
    return animated&&(age<this.interval||delta<this.threshold)?0:delta
  }
  refresh(renderer,scene,now,phase,rain,state){
    if(!this.enabled||this.busy)return false;
    const value=this._gain(phase,rain),u=this.uniforms,first=!Number.isFinite(this.phase);
    const swap=!first&&this.fade>0,last=this.target;
    if(swap){
      const {type,format,colorSpace,minFilter,magFilter,generateMipmaps}=last.texture;
      this.target=this.camera.renderTarget=this.previous??new WebGLCubeRenderTarget(this.size,
        {type,format,colorSpace,minFilter,magFilter,generateMipmaps,depthBuffer:last.depthBuffer,stencilBuffer:last.stencilBuffer});
      u.priorRoom.value=null
    }
    let ok=false;
    try{ok=this.capture(renderer,scene,true)}
    finally{
      if(swap){
        if(ok){
          this.previous=last;u.priorRoom.value=last.texture;u.roomMix.value=0
        }else{
          this.previous=this.target;this.target=this.camera.renderTarget=last;
          u.saltLocal.value=last.texture;u.roomMix.value=1
        }
      }else if(!ok)this.reset()
    }
    if(ok){
      this.changed=first?-Infinity:now;this.phase=phase;this.rain=rain;this.state=state;
      this.priorGain=this.gain??1;this.gain=value;
      if(first||!this.fade)u.saltLocalPower.value=this.power
    }
    return ok
  }
}

// List order breaks ties. Separate selection and rendering so expensive
// scene simplifications run only when a new map is actually due.
export class ProbeQueue{
  constructor(probes){
    this.probes=Array.from(probes);
    if(new Set(this.probes).size!==this.probes.length||this.probes.some(p=>!(p instanceof BlendedProbe)))
      throw TypeError('Expected distinct BlendedProbe objects');
    this.due=new Uint8Array(this.probes.length);
    this.next=null;this.blending=false;this.start=0
  }
  reset(){
    this.next=null;this.blending=false;this.start=0;
    for(const p of this.probes)p.reset();
    return this
  }
  update(time,{phase=0,rain=0,revision=0,animated=false}={}){
    if(!Number.isFinite(time)||!Number.isFinite(phase)||!Number.isFinite(rain))throw RangeError('Bad probe signal');
    this.time=time;this.phase=phase;this.rain=rain;this.revision=revision;
    this.next=null;this.blending=false;
    let score=0;
    const n=this.probes.length;
    for(let i=0;i<n;i++){
      const index=(i+this.start)%n,p=this.probes[index];
      const old=p.uniforms.roomMix.value,d=p.step(time,phase,rain,revision,animated);
      this.due[index]=+(d>0);
      if(d>score){score=d;this.next=p}
      if(old!==p.uniforms.roomMix.value)this.blending=true
    }
    return this
  }
  capture(renderer,scene,all=false){
    const selected=this.next;
    if(!selected)return 0;
    this.next=null;
    // Do not feed stale bounces from neighbouring probes into the new image.
    for(const p of this.probes)p.uniforms.saltLocalReady.value=0;
    let count=0;
    try{
      for(let i=0;i<this.probes.length;i++){
        const p=this.probes[i];
        if(!(all?this.due[i]:p===selected))continue;
        // A failed capture yields to another equally dirty slot on retry.
        this.start=(i+1)%this.probes.length;
        if(p.refresh(renderer,scene,this.time,this.phase,this.rain,this.revision)){count++;this.start=0}
        p.uniforms.saltLocalReady.value=0
      }
    }finally{
      for(const p of this.probes)p.uniforms.saltLocalReady.value=+(p.enabled&&!p.dirty)
    }
    return count
  }
}
