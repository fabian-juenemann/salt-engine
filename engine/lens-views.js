import {Raycaster,Vector2,Vector3} from 'three';
import {clamp,lerp,smooth} from './math.js';
import {renderViews} from './views.js';

// A focus ring moves in reciprocal distance. Keep zero-length pulls finite.
export function focusPull(from,to,t){
  if(!Number.isFinite(from)||!Number.isFinite(to)||!Number.isFinite(t))throw RangeError('Bad focus pull');
  const a=Math.max(.01,from),b=Math.max(.01,to);
  return t<=0?a:t>=1?b:1/lerp(1/a,1/b,t)
}

// LensPass uses unsigned integer depth. Both attachments must support the
// chosen sample count. Call before the target is first submitted to WebGL.
export function setLensSamples(renderer,lens,limit=4){
  if(!Number.isInteger(limit)||limit<0)throw RangeError('Bad sample limit');
  let chosen=0;
  if(limit>1){
    const gl=renderer.getContext();
    const format=lens.packed?gl.R11F_G11F_B10F:lens.hdr?gl.RGBA16F:gl.RGBA8;
    const counts=f=>gl.getInternalformatParameter(gl.RENDERBUFFER,f,gl.SAMPLES);
    const color=counts(format),depth=counts(gl.DEPTH_COMPONENT24);
    const cap=Math.min(limit,renderer.capabilities.maxSamples??limit);
    if(color&&depth)for(const n of color)if(n>1&&n<=cap&&n>chosen&&depth.includes(n))chosen=n
  }
  lens.main.samples=chosen;return chosen
}

// Reuse renderViews for physical scissors, aspect fitting and restoration.
// A LensPass returns to the selected canvas scissor after each offscreen pass.
export class LensViews{
  constructor(renderer,lens,prepare){
    this.lens=lens;this.prepare=prepare;
    this.frame={renderer,scene:null,camera:null,dimensions:null,time:0};
    const screen=this.screen={},size=new Vector2(),extent=new Vector2();
    for(const key of ['getRenderTarget','getViewport','getScissor','setScissor','getScissorTest','setScissorTest'])
      screen[key]=renderer[key].bind(renderer);
    let ratio=1;
    screen.getPixelRatio=()=>ratio=renderer.getPixelRatio();
    screen.getDrawingBufferSize=v=>{extent.copy(renderer.getDrawingBufferSize(v));return v};
    screen.setViewport=(x,y,w,h)=>{
      if(x?.isVector4){renderer.setViewport(x);return}
      // Equal fractions share one allocation even across an odd pixel seam.
      size.set(this.width?Math.ceil(this.width*extent.x):Math.round(w*ratio),
        this.height?Math.ceil(this.height*extent.y):Math.round(h*ratio));
      renderer.setViewport(x,y,w,h)
    };
    screen.render=(scene,camera)=>{
      const frame=this.frame;
      frame.scene=scene;frame.camera=camera;frame.dimensions=size;
      lens.cut();this.prepare?.(frame,true);lens.render(frame)
    }
  }
  single(scene,camera,dimensions,time=0){
    const frame=this.frame;
    frame.time=time;frame.scene=scene;frame.camera=camera;frame.dimensions=dimensions;
    this.prepare?.(frame,false);this.lens.render(frame);
    return 1
  }
  render(scene,views,time=0){
    if(this.screen.getRenderTarget())throw Error('Split lens views require the canvas');
    let width,height;
    for(const view of views)if(view.visible!==false){
      if(view.rect&&view.rect.length!==4)throw RangeError('Expected four view rectangle values');
      if(view.clear===false)throw Error('Lens views must clear their own image');
      const w=view.rect?.[2]??1,h=view.rect?.[3]??1;
      if(width===undefined){width=w;height=h}
      else{if(width!==w)width=0;if(height!==h)height=0}
    }
    this.width=width;this.height=height;this.frame.time=time;
    try{return renderViews(this.screen,scene,views)}
    finally{this.lens.cut()}
  }
  // Focus pulls can be picked during a scripted shot while movement input is paused.
  pick(camera,items,x,y){
    const ray=this.ray??=new Raycaster(),ndc=this.ndc??=new Vector2();
    camera.updateWorldMatrix(true,false);ray.layers.mask=camera.layers.mask;
    this.lens.sourceNDC(ndc.set(x,y),ndc);ray.setFromCamera(ndc,camera);
    for(const item of items)item.updateWorldMatrix(true,true);
    for(const hit of ray.intersectObjects(items,true)){
      let node=hit.object;
      while(node?.visible)node=node.parent;
      if(!node)return hit
    }
    return null
  }
}

function copyPoint(v,p){
  if(p?.isVector3)v.copy(p);else v.fromArray(p);
  if(!Number.isFinite(v.lengthSq()))throw RangeError('Bad orbit point')
}

// Transfer both an orbit eye and its pivot. The optional arc is the world
// offset at mid-flight, for example to clear a tall object between poses.
export class OrbitGlide{
  constructor(rig){
    if(rig.mode!=='orbit')throw TypeError('Expected an orbit camera rig');
    this.rig=rig;this.from=new Vector3();this.to=new Vector3();
    this.pivot=new Vector3();this.goal=new Vector3();this.arc=new Vector3();
    this.progress=1;this.roll=0
  }
  get moving(){return this.progress<1}
  move(eye,target,{roll=0,duration=.65,arc}={}){
    if(!Number.isFinite(roll)||!Number.isFinite(duration)||duration<0)throw RangeError('Bad orbit move');
    const rig=this.rig;
    copyPoint(this.to,eye);copyPoint(this.goal,target);
    if(arc)copyPoint(this.arc,arc);else this.arc.set(0,0,0);
    this.from.copy(rig.camera.position);this.pivot.copy(rig.target);
    this.duration=duration;this.start=this.roll;this.end=roll;
    this.progress=duration?0:1;
    if(!duration){this.roll=roll;rig.camera.position.copy(this.to);rig.target.copy(this.goal);rig.sync()}
    return this
  }
  update(dt,interrupt=false){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Bad orbit time step');
    if(interrupt)this.progress=1;
    if(this.moving){
      this.progress=Math.min(1,this.progress+dt/this.duration);
      const k=smooth(0,1,this.progress),rig=this.rig;
      rig.camera.position.lerpVectors(this.from,this.to,k);
      if(k<1)rig.camera.position.addScaledVector(this.arc,Math.sin(Math.PI*k));
      rig.target.lerpVectors(this.pivot,this.goal,k);this.roll=lerp(this.start,this.end,k);
      rig.sync()
    }
    return this
  }
  orient(){
    const {camera,target}=this.rig;
    camera.lookAt(target);camera.rotateZ(this.roll);return this
  }
}
