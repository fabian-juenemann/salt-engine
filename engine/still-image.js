// The picture of a view at rest. Salt's own code.
// A view that stands still draws a few more frames, each shifted by a fraction
// of a pixel, and shows their mean. Edges, thin lines and small lights then get
// the light of the whole pixel instead of one point of it.
//
// The mean is taken at the end of the chain, after glow and tone mapping, in the
// linear light of the display. It is then the mean of the live pictures: nothing
// gets brighter or darker while the picture settles. Earlier in the chain small
// stars lose light. Before the glow, a star spread over four pixels falls below
// its threshold. Before tone mapping, it falls into the toe of a filmic curve.
//
// A mean over one pixel is a little softer than a single frame. The last step
// takes that back, so the detail on a planet keeps its strength and small lights
// keep their points.
//
// The first frame has no shift and is the live picture. The others come in pairs
// around the centre of the pixel, so the picture does not move while it settles.
// Steady points and lines leave their smoothing to the mean in all frames. Only a view
// that has not been on the canvas yet starts with its live look: that may be a frame
// of a movement.
import {
  ACESFilmicToneMapping,AgXToneMapping,Camera,CineonToneMapping,ConstantAlphaFactor,CustomBlending,CustomToneMapping,
  HalfFloatType,LinearToneMapping,Matrix4,Mesh,NearestFilter,NeutralToneMapping,NoBlending,OneMinusConstantAlphaFactor,
  PlaneGeometry,ReinhardToneMapping,ShaderMaterial,Vector2,Vector4,WebGLRenderTarget
} from 'three';
import {registerCaptureGuard} from './capture-scope.js';
import {compileForTarget} from './context.js';
import {copyDefines,sameDefines} from './lens-variants.js';
import {toneFunction} from './tone.js';
import {settling} from './steady-marks.js';

/** Frames per picture unless the application asks for another number. */
export const STILL_SAMPLES=13;
// Column and row of one point of each pair on an n by n grid, counted from its centre. Every row and column is
// used once. Chosen for the smallest coverage error on straight edges, in the order that settles fastest.
const pairs={
  5:[-1,-2, -2,1],
  9:[-3,-1, -1,3, -2,-4, -4,2],
  13:[-2,6, -4,-1, -5,-5, -3,2, -1,-4, -6,3],
  17:[-7,1, -2,7, -4,-8, -5,-2, -3,3, -6,6, -8,-5, -1,-4]
};
/** Offsets in pixels as x, y pairs, from the centre of the pixel. The first is the centre itself. */
export function stillPattern(samples=STILL_SAMPLES){
  const half=pairs[samples];
  if(!half)throw RangeError('Expected 5, 9, 13 or 17 samples');
  const q=new Float64Array(2*samples);
  for(let i=0;i<half.length;i++){q[2*i-i%2+2]=half[i]/samples;q[2*i-i%2+4]=-half[i]/samples}
  return q
}

// Sharpening that gives detail of four pixels the strength it has before a mean over one pixel.
const CRISP=.22;
const curves={[LinearToneMapping]:'Linear',[ReinhardToneMapping]:'Reinhard',[CineonToneMapping]:'Cineon',
  [ACESFilmicToneMapping]:'ACESFilmic',[CustomToneMapping]:'Custom',[AgXToneMapping]:'AgX',[NeutralToneMapping]:'Neutral'};
// Three leaves tone mapping out of a draw into a buffer. Do it here, in the linear light of the display. tone: the
// curve of a ToneCurve, which takes the place of the curve of the renderer.
const collect=(base,curve,tone=curve?toneFunction(base):'')=>`#define main saltFinal
${base.fragmentShader}
#undef main
${curve?'#include <tonemapping_pars_fragment>':''}${tone&&'\n'+tone}
void main(){
  saltFinal();
  vec3 light=min(gl_FragColor.rgb,vec3(16384.));
  gl_FragColor=vec4(clamp(${tone?'saltTone(light)':curve?curve+'ToneMapping(light)':'light'},0.,1.),1.);
}`;
const copyVertex='void main(){gl_Position=vec4(position.xy,0.,1.);}';
const show=`
uniform sampler2D stillLight;
uniform vec2 stillLook;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),last=textureSize(stillLight,0)-1;
  vec3 c=texelFetch(stillLight,p,0).rgb;
  vec3 around=texelFetch(stillLight,max(p-ivec2(1,0),ivec2(0)),0).rgb+texelFetch(stillLight,min(p+ivec2(1,0),last),0).rgb+
    texelFetch(stillLight,max(p-ivec2(0,1),ivec2(0)),0).rgb+texelFetch(stillLight,min(p+ivec2(0,1),last),0).rgb;
  gl_FragColor=vec4(max(c+stillLook.y*(c-.25*around),0.),1.);
  #include <colorspace_fragment>
  // The dither of LensPass. It comes last, so the mean does not remove it.
  gl_FragColor.rgb+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)*stillLook.x;
}`;
/** Final materials kept, so that an application can swap two. */
const KEPT=2;

// What a mirror or a probe draws inside a shifted frame is in no mean. Its steady points smooth themselves.
// All still images share the one switch, so they share one guard. Two of them would put back what they had seen in the wrong order.
let users=0,unguard=null,held=0;
const guard={suspend(){held=settling.value;settling.value=0},resume(){settling.value=held}};
// Three reports a finished link, not a successful one.
function linked(renderer,material){
  const program=renderer.properties?.get(material).currentProgram?.program,gl=renderer.getContext();
  return !!program&&gl.getProgramParameter(program,gl.LINK_STATUS)===true
}

export class StillImage{
  constructor(stage,{lens=stage?.pass,samples=STILL_SAMPLES}={}){
    if(typeof stage?.request!=='function'||typeof stage.draw!=='function')throw TypeError('Expected a Stage');
    if(!lens?.jitter||!lens.uniforms?.lensFilm)throw TypeError('Expected a Stage with a LensPass');
    if(lens.still)throw Error('This LensPass already has a still image');
    this._offsets=stillPattern(samples);
    this.stage=stage;this.lens=lens;this.samples=samples;
    /** Frames in the picture on the canvas: 0 for a live picture. */
    this.count=0;this.disposed=false;
    this.target=null;this._view=new Matrix4();this._area=new Vector2();
    // The view of the last frame, its pixels and those of the canvas. Zeros: nothing of this picture was shown.
    this._seen=new Matrix4();this._seenSize=new Vector4();
    this._projection=new Matrix4();this._inverse=new Matrix4();
    this._armed=this._taking=this._waiting=this._again=this._gone=this._queued=false;this._spent=0;this._requests=-1;
    this._entries=new Map();this._mesh=null;this._camera=null;
    this._show=new ShaderMaterial({name:'Salt still image',vertexShader:copyVertex,fragmentShader:show,
      uniforms:{stillLight:{value:null},stillLook:{value:new Vector2()}},toneMapped:false,depthTest:false,depthWrite:false,blending:NoBlending});
    this._showing=null;
    if(!users++)unguard=registerCaptureGuard(guard);
    lens.still=this
  }
  /** The mean needs a buffer of half floats. Without one the picture stays live. */
  get supported(){
    const r=this.stage.renderer;
    return !!r?.isWebGLRenderer&&(r.extensions.has('EXT_color_buffer_float')||r.extensions.has('EXT_color_buffer_half_float'))
  }
  /** True while a picture is between its first and its last frame. */
  get settling(){return this.count>0&&this.count<this.samples}
  /** True when the canvas shows the finished picture. */
  get settled(){return this.count===this.samples}
  /** Bytes of the one extra buffer. It exists only while a picture settles. */
  get bytes(){return this.target?this.target.width*this.target.height*8:0}
  // Another temporal pass owns the shift already. A custom output has a target of its own, and grain or a curtain moves.
  _able(){
    const {lens,stage}=this,U=lens.uniforms,film=lens.grain;
    return !this.disposed&&!stage.disposed&&!stage.lost&&stage.pass===lens&&!lens.output&&!lens.temporal?.enabled&&!lens._pipe?.taau&&
      !(film.enabled&&film.amount>0)&&!(U.lensCurtain.value.x>0||U.lensCurtain.value.y>0||lens._bars.goal||lens._fading.goal)&&this.supported
  }
  /**
   * Call once per frame in the Stage step, after the camera is set and with stage.continuous false at rest.
   * rest: nothing moves, loads or fades. Returns true while the picture needs frames after this one. The Stage
   * draws them, and any stage.request() in between shows the live picture and starts again.
   */
  update(rest){
    if(this._taking)return false;
    const {stage}=this;
    // The application draws while a frame of this picture is still queued. This frame takes its place.
    this._less();this._queued=false;
    // Frames that somebody asked for come first. They are live.
    if(rest!==true||stage.remaining>0||!this._able()){this.cancel();return false}
    // Whoever asked for a frame may have changed something. A finished picture that is drawn again starts again too.
    if(stage.requests!==this._requests||this.count>=this.samples){this._requests=stage.requests;this.count=this._spent=0}
    if(!this._program(this._again||stage.renderer.extensions.has('KHR_parallel_shader_compile'))){this.cancel();this._waiting=true;return false}
    // A view that never quite stops may not keep the Stage awake.
    if(++this._spent>2*this.samples){this.cancel(false);return false}
    this._armed=true;
    if(this.count+1>=this.samples)return false;
    this._more();
    return true
  }
  // One more frame. This is not a request of the application, so stage.requests stays as it is.
  _more(){this.stage.remaining=1;this._queued=true;this.stage._wake()}
  // Take that frame back when nobody else has asked for one since.
  _less(){
    const {stage}=this;
    if(!this._queued||stage.requests!==this._requests||stage.remaining!==1||stage.continuous||stage._probe)return;
    this._queued=false;stage.remaining=0;
    if(stage.raf!=null){cancelAnimationFrame(stage.raf);stage.raf=null;stage.inactive=true}
  }
  /**
   * Draw a finished picture at once, for a saved image. The Stage step and stage.tasks are left out, so draw one
   * frame before this one: animations stand still, and what the tasks draw is drawn once. Returns false when the
   * canvas shows a live picture.
   */
  take(){
    const {stage}=this;
    if(this._taking||!this._able()||!this._program(this._again))return false;
    const {step,tasks,governor}=stage,cut=stage._cut,frameCut=stage._frameCut;
    this.cancel();this._taking=true;stage.step=stage.governor=null;stage.tasks=new Set();
    try{
      while(this.count<this.samples){
        const before=this.count;
        this._armed=true;stage.draw(0,0);
        if(this.count!==before+1)return false
      }
      this._less();
      return true
    }finally{
      // A cut that was announced belongs to the frames after these. The governor counts it as well.
      stage.step=step;stage.tasks=tasks;stage.governor=governor;stage._cut=cut;stage._frameCut=frameCut;
      this._taking=false;this.cancel()
    }
  }
  /**
   * Compile the programs ahead, for example while the application loads. final: a material that takes the place of
   * lens.final at times. Resolves to false when that failed. Without KHR_parallel_shader_compile this is the only way in.
   */
  prepare(final=this.lens.final){
    if(this.disposed||this.stage.lost||!this.supported)return Promise.resolve(false);
    return this._program(true,true,final).job
  }
  /** Back to live pictures from the next frame on. */
  cancel(forget=true){
    this.count=0;this._armed=this._waiting=false;this.lens.jitter.set(0,0);
    if(forget)this._spent=0;
    this._release()
  }
  /** The next frame shows something else. Called by LensPass.cut(). */
  _forget(){this._seenSize.set(0,0,0,0)}
  _release(){
    this.target?.dispose();this.target=null;this._show.uniforms.stillLight.value=null
  }
  // The final pass of the lens for a float buffer, and the way from there to the canvas.
  _program(compile,any=false,base=this.lens.final){
    const {lens,stage}=this,r=stage.renderer;
    // A patched material may upload its values in a way that a copy does not know.
    if(Object.hasOwn(base,'onBeforeCompile')||Object.values(base.uniforms).some(u=>u?.needsUpdate===false))
      return any?{job:Promise.resolve(false)}:null;
    const curve=base.toneMapped===false?undefined:curves[r.toneMapping];
    let entry=this._entries.get(base);
    if(entry&&(entry.version!==base.version||entry.vertex!==base.vertexShader||entry.fragment!==base.fragmentShader||
      entry.uniforms!==base.uniforms||entry.curve!==curve||!sameDefines(entry.defines,base.defines))){this._drop(base);entry=null}
    if(entry)entry.used=stage.frame;
    if(entry?.ready||any&&entry)return entry;
    if(entry||!compile&&!any)return null;
    if(this._entries.size>=KEPT)this._drop([...this._entries].sort((a,b)=>a[1].used-b[1].used)[0][0]);
    entry={version:base.version,vertex:base.vertexShader,fragment:base.fragmentShader,uniforms:base.uniforms,defines:copyDefines(base),curve,used:stage.frame,
      ready:false,material:null,job:null};
    this._entries.set(base,entry);
    const m=entry.material=new ShaderMaterial({name:base.name+' at rest',vertexShader:base.vertexShader,uniforms:base.uniforms,
      defines:entry.defines,depthTest:false,depthWrite:false,blending:NoBlending,fragmentShader:collect(base,curve)});
    m.blendSrc=ConstantAlphaFactor;m.blendDst=OneMinusConstantAlphaFactor;
    this._mesh??=new Mesh(new PlaneGeometry(2,2).deleteAttribute('normal'));this._camera??=new Camera();
    const link=(material,target)=>{
      this._mesh.material=material;
      return Promise.resolve(compileForTarget(r,this._mesh,this._camera,undefined,target)).then(()=>linked(r,material))
    };
    let jobs;
    try{
      const showing=this._showing??=link(this._show,null);
      // Another material may try again after a failure.
      showing.catch(()=>false).then(ok=>{if(!ok&&this._showing===showing)this._showing=null});
      jobs=[link(m,lens.main),showing]
    }
    catch{jobs=[Promise.resolve(false)]}
    this._mesh.material=this._show;
    entry.job=Promise.all(jobs).then(all=>all.every(Boolean),()=>false).then(ok=>{
      if(this._entries.get(base)!==entry)return false;
      entry.ready=ok;
      if(!ok){m.dispose();entry.material=null}
      if(ok&&this._waiting&&!stage.lost&&!stage.disposed){this._waiting=false;stage.request()}
      return ok
    });
    return any?entry:null
  }
  _drop(base){this._entries.get(base)?.material?.dispose();this._entries.delete(base)}
  // The rest is for LensPass. Its unshifted view is set, the scene is not drawn yet.
  _begin(camera){
    const {x,y}=this.lens.view,on=this._size(this.stage),s=this._seenSize;
    const seen=this._seen.equals(this.lens.viewProj)&&s.x===x&&s.y===y&&s.z===on.x&&s.w===on.y;
    this._seen.copy(this.lens.viewProj);s.set(x,y,on.x,on.y);
    if(!this._armed)return false;
    // The tasks of the Stage ran since the step. One of them may have changed the lens. What is spent stays spent.
    if(!this._able()||!this._program(false)){this.cancel(false);return false}
    const {lens,stage}=this,out=this._size(stage),t=this.target;
    if(this.count&&(!this._view.equals(lens.viewProj)||!t||t.width!==out.x||t.height!==out.y||!this._area.equals(lens.view))){
      // The view or the size of its frames changed and nobody said so. Start again with this frame.
      this.count=0;
      if(!this._taking)this._more()
    }
    if(!this.count){this._view.copy(lens.viewProj);this._area.copy(lens.view)}
    // From here on the frame is shifted. The tasks before it saw no shift.
    const q=this._offsets,i=2*this.count,p=camera.projectionMatrix,shift=lens.jitter.set(q[i],q[i+1]);
    this._projection.copy(p);this._inverse.copy(camera.projectionMatrixInverse);
    if(shift.x||shift.y){
      // Moves the image left and down by the shift.
      p.elements[8]+=2*shift.x/lens.view.x;p.elements[9]+=2*shift.y/lens.view.y;
      camera.projectionMatrixInverse.copy(p).invert()
    }
    // The mean smooths this frame. Steady points and lines leave that to it.
    if(this.count||seen||this._taking)settling.value=1;
    return true
  }
  restore(camera){
    settling.value=0;
    camera.projectionMatrix.copy(this._projection);camera.projectionMatrixInverse.copy(this._inverse)
  }
  _size(stage){return stage.output?.x>0&&stage.output?.y>0?stage.output:stage.dimensions}
  // Add this frame to the mean and show it. screen draws a material into a target.
  _draw(screen,stage){
    const {lens}=this,entry=this._program(false),out=this._size(stage);
    this._armed=false;
    if(!entry){this.cancel();lens._draw();return}
    if(!this.target||this.target.width!==out.x||this.target.height!==out.y){
      this._release();
      this.target=new WebGLRenderTarget(out.x,out.y,{type:HalfFloatType,depthBuffer:false,minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false});
      this.target.texture.name='Salt still image'
    }
    const film=lens.uniforms.lensFilm.value,dither=film.x,m=entry.material,s=this._show.uniforms;
    m.blending=this.count?CustomBlending:NoBlending;m.blendAlpha=1/(this.count+1);
    film.x=0;
    try{screen(m,this.target)}finally{film.x=dither}
    s.stillLight.value=this.target.texture;s.stillLook.value.set(dither,CRISP*this.count/(this.samples-1));
    // Nobody sees the frames between the first and the last of a saved image.
    if(!this._taking||this.count+1===this.samples)screen(this._show,null);
    lens.jitter.set(0,0);
    if(++this.count===this.samples)this._release()
  }
  // Programs and pictures of a lost context are gone. The next rest links them again, also where that takes a moment.
  _lose(back=false){
    // The Stage tells the application first that the context is back. What it prepared since the loss is good.
    const keep=back&&this._gone;
    this.cancel();this._forget();this._gone=!back;this._again=true;
    if(!keep)this._showing=null;
    for(const [base,entry] of [...this._entries])if(!keep||!entry.material)this._drop(base)
  }
  dispose(){
    if(this.disposed)return;
    this.cancel();this.disposed=true;if(!--users)unguard();
    for(const base of [...this._entries.keys()])this._drop(base);
    this._show.dispose();this._mesh?.geometry.dispose();
    if(this.lens.still===this)this.lens.still=null
  }
}
