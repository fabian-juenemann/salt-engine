import {fitPixels} from './render-size.js';
import {memoryOf} from './lifetime.js';

// Inject Stage so a host can reuse its own runtime, including a split build.
// No DOM, meter or renderer is created until the returned class is constructed.
export function meterStage(Core,settings={}){
  if(typeof Core!=='function')throw TypeError('Expected Stage');
  const {resolution='auto',uncapped=false,timer=true}=settings;
  if(resolution!=='auto'&&resolution!=='fhd')throw RangeError('Unknown resolution');
  const fixed=()=> (settings.meter?.preference??resolution)==='fhd';
  return class Stage extends Core{
    constructor(options){
      const initial={offscreen:true,...options};
      if(uncapped)initial.fps=0;
      // Do not start a temporary adaptive GPU timer for a fixed first frame.
      if(fixed())initial.adaptive=false;
      super(initial);
      if(this._fixed)this._fixed.auto=options?.adaptive??true;
      const stage=this,host=settings.meter;
      if(host)try{
        this._meter=host.custom({
          stage,timer,measureMemory:()=>memoryOf(stage.scene),
          get loading(){return !stage._liveDraw},
          get scale(){return stage.resolutionScale},
          setResolution:this.renderer.isCanvasRenderer?undefined:mode=>stage.setResolution(mode)
        })
      }catch(error){super.dispose();throw error}
    }
    get resolution(){return this._fixed?'fhd':'auto'}
    get resolutionScale(){
      const area=this.width*this.height,d=this.dimensions,r=this.renderer;
      const pixels=r.isCanvasRenderer&&r.width&&r.height?r.width*r.height:d.x*d.y;
      return area>0&&Number.isFinite(pixels)?Math.sqrt(pixels/area):0
    }
    _lockResolution(){
      this._fixed={auto:this.adaptive,scale:this.budget.scale};
      this.adaptive=false;this._nextScale=0;this.budget.clear(true);this._syncTimer()
    }
    setResolution(mode){
      if(mode!=='auto'&&mode!=='fhd')throw RangeError('Unknown resolution');
      const fixed=mode==='fhd';
      if(this.disposed||this.renderer.isCanvasRenderer||!!this._fixed===fixed)return;
      if(fixed){
        this._lockResolution();
        this.resize(this.width,this.height)
      }else{
        const previous=this._fixed;this._fixed=null;
        super.quality(previous.scale,previous.auto)
      }
    }
    quality(scale,auto=false){
      if(this.disposed)return this;
      if(!this._fixed)return super.quality(scale,auto);
      this._fixed.scale=scale;this._fixed.auto=auto;
      return this
    }
    resize(w,h,redraw=true){
      if(this.disposed)return this;
      // Core calls resize while constructing the stage, before registration.
      // Avoid allocating an automatic-size buffer and immediately replacing it.
      if(this._fixed===undefined){
        this._fixed=null;
        if(!this.renderer.isCanvasRenderer&&fixed())this._lockResolution()
      }
      const before=this.frame,x=this.dimensions.x,y=this.dimensions.y;
      // A recovering Stage clears dimensions before resizing, then calls
      // onContext. Let that hook rebuild resources before a paused scene paints.
      const block=this._blockResize;
      this._blockResize=block||this.paused&&this.running&&(!x||this.hidden||this.outside||!!this.holds);
      try{
        if(this._fixed)this._resizeFixed(w,h,redraw);
        else super.resize(w,h,redraw)
      }finally{this._blockResize=block}
      // A renderer resize clears the image. Some scenes already repaint inside
      // onResize. Cover the rest once, without resuming their simulation.
      if(redraw&&this.running&&!this.drawing&&before===this.frame&&
        (x!==this.dimensions.x||y!==this.dimensions.y)&&!this.disposed&&!this.lost){
        this._pending=true;if(this.paused)this._repaint()
      }
      return this
    }
    _repaint(){
      if(this._queued)return;
      this._queued=true;
      queueMicrotask(()=>{
        this._queued=false;
        if(this._pending&&this.running&&this.paused&&!this.disposed&&!this.hidden&&!this.outside&&!this.holds&&!this.lost)
          this.draw(0,0)
      })
    }
    _sync(){
      super._sync();
      if(this._meter?.enabled&&!this.drawing&&!this._ready())this._meter.cut();
      if(this._pending&&this.paused)this._repaint()
    }
    // The automatic path rounds to nearest even pixels. Fixed output uses
    // fitPixels so the product and longest edge stay within their bounds.
    _resizeFixed(w,h,redraw){
      const c=this.canvas;
      w=Math.max(w??(c.clientWidth||globalThis.innerWidth||c.width),1);
      h=Math.max(h??(c.clientHeight||globalThis.innerHeight||c.height),1);
      const changed=w!==this.width||h!==this.height;
      this.width=w;this.height=h;
      if(this.lost)return this;
      const [x,y]=fitPixels(w,h);
      this._nextScale=0;
      this.adaptive=false;
      const camera=this.camera;
      if(camera.isPerspectiveCamera&&camera.aspect!==w/h){
        camera.aspect=w/h;camera.updateProjectionMatrix()
      }
      if(this.dimensions.x!==x||this.dimensions.y!==y){
        this.stats.invalidate();
        this.dimensions.set(x,y);this.output?.set(x,y);this.renderer.setSize(x,y,false);
        this.pass?.resize?.(x,y);this.onResize?.(x,y);
        if(redraw)this.request()
      }else if(changed&&redraw)this.request()
    }
    draw(dt,ms){
      if(this._blockResize)return;
      const before=this.frame,meter=this._meter?.enabled&&this._meter;
      const active=(meter||this._meter&&!this._liveDraw)&&this._ready();
      // A resynchronised demand frame restarts with a zero pacer interval.
      if(meter&&active&&this.drawing&&ms===0)meter.cut();
      this._pending=false;
      super.draw(dt,ms);
      if(before===this.frame)return;
      if(active&&!this._liveDraw){
        this._liveDraw=true;
        // Start the window at this completion, without importing load-time work.
        if(meter){meter.reset();meter.frame();return}
      }
      if(meter){
        if(active)meter.stageFrame();else meter.cut()
      }
    }
    dispose(){
      this._meter?.dispose();super.dispose()
    }
  }
}
