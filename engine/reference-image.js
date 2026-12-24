// The picture a view would have with hundreds of samples in every pixel. Salt's own code.
//
// Every sample is one whole frame of the untouched engine, with the projection moved by a part of a pixel. The mean is
// taken of the finished frames, in the linear light of the display: after glow and tone mapping, before the sRGB curve.
// It is then the mean of what the display would show, and equals what a finer display would show from a distance.
// Averaging before tone mapping gives another picture: small stars fall into the toe of the curve and vanish.
//
// The picture also moves by whole pixels, up to `spread`, and each sample is moved back before it is added. The view
// stays the same, but noise that is fixed to the screen (dither, the steps of a volume) then averages out.
//
// Both need a picture that follows camera.projectionMatrix. A shader that fills the screen with rays of its own has to
// read the shift from it, or its part of the reference is smeared. See docs/picture-proof.md.
//
// One sample costs one ordinary frame, and `each` returns control after every few of them. Tiles in the picture would
// not be right here: glow and haze need the whole frame.
import {Matrix4} from 'three';

/** Offsets in pixels as x, y pairs: a low-discrepancy set (R2 sequence), centred so that its mean is zero. */
export function sampleOffsets(count){
  if(!Number.isInteger(count)||count<1||count>65536)throw RangeError('Expected 1 to 65536 samples');
  const out=new Float64Array(2*count);let mx=0,my=0;
  for(let i=0;i<count;i++){
    const x=(.5+(i+1)*.7548776662466927)%1-.5,y=(.5+(i+1)*.5698402909980532)%1-.5;
    out[2*i]=x;out[2*i+1]=y;mx+=x/count;my+=y/count
  }
  for(let i=0;i<count;i++){out[2*i]-=mx;out[2*i+1]-=my}
  return out
}
const VERTEX='#version 300 es\nvoid main(){gl_Position=vec4(vec2[3](vec2(-1),vec2(3,-1),vec2(-1,3))[gl_VertexID],0,1);}';
const ADD=`#version 300 es
precision highp float;precision highp int;
uniform highp sampler2D frame,sum;uniform ivec2 move;out vec4 o;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy),q=p+move,n=textureSize(frame,0);
  o=texelFetch(sum,p,0);
  if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,n)))return;
  vec3 c=texelFetch(frame,q,0).rgb;
  o+=vec4(mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)),1.);
}`;

// Stages with a capture under way. Two at once would mix their samples and restore each other's settings.
const BUSY=new WeakSet();
const gcd=(a,b)=>b?gcd(b,a%b):a;

export class ReferenceImage{
  /** stage: a Stage whose loop is on hold (stage.hold()). Its camera must be a perspective camera. */
  constructor(stage,{samples=256,spread=3}={}){
    if(typeof stage?.draw!=='function'||!stage.renderer?.getContext)throw TypeError('Expected a Stage with WebGL');
    if(!Number.isInteger(spread)||spread<0||spread>16)throw RangeError('Expected a spread of 0 to 16 pixels');
    sampleOffsets(samples);
    const gl=stage.renderer.getContext();
    if(!gl.getExtension('EXT_color_buffer_float'))throw Error('The browser cannot draw into float buffers');
    this.stage=stage;this.gl=gl;this.samples=samples;this.spread=spread;this.disposed=false;
    this.width=this.height=0;this._saved=new Matrix4();this._inverse=new Matrix4();
    const make=(type,text)=>{const s=gl.createShader(type);gl.shaderSource(s,text);gl.compileShader(s);return s};
    const v=make(gl.VERTEX_SHADER,VERTEX),f=make(gl.FRAGMENT_SHADER,ADD),program=this.program=gl.createProgram();
    gl.attachShader(program,v);gl.attachShader(program,f);gl.linkProgram(program);
    const good=gl.getProgramParameter(program,gl.LINK_STATUS),log=gl.getProgramInfoLog(program);
    gl.deleteShader(v);gl.deleteShader(f);
    if(!good){gl.deleteProgram(program);throw Error('The accumulator did not link. '+log)}
    this._at={frame:gl.getUniformLocation(program,'frame'),sum:gl.getUniformLocation(program,'sum'),move:gl.getUniformLocation(program,'move')};
    this.empty=gl.createVertexArray();this.frame=gl.createTexture();this.sums=[0,1].map(()=>({texture:gl.createTexture(),target:gl.createFramebuffer()}))
  }
  _size(){
    const gl=this.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    if(!(w>0&&h>0))throw RangeError('The canvas has no pixels');
    if(w===this.width&&h===this.height)return;
    this.width=w;this.height=h;
    const setup=(texture,format,parts,type)=>{gl.bindTexture(gl.TEXTURE_2D,texture);
      for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);
      for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,format,w,h,0,parts,type,null)};
    // Without alpha: an opaque canvas cannot be copied into a texture that has it.
    gl.activeTexture(gl.TEXTURE0);setup(this.frame,gl.RGB8,gl.RGB,gl.UNSIGNED_BYTE);
    for(const s of this.sums){setup(s.texture,gl.RGBA32F,gl.RGBA,gl.FLOAT);gl.bindFramebuffer(gl.FRAMEBUFFER,s.target);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,s.texture,0)}
  }
  _clear(){
    const gl=this.gl;gl.disable(gl.SCISSOR_TEST);gl.colorMask(true,true,true,true);
    for(const s of this.sums){gl.bindFramebuffer(gl.FRAMEBUFFER,s.target);gl.clearBufferfv(gl.COLOR,0,[0,0,0,0])}
  }
  // The canvas keeps its content only within the task that drew it.
  _add(x,y){
    const gl=this.gl,[from,to]=this.sums;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.frame);
    gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,this.width,this.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER,to.target);gl.viewport(0,0,this.width,this.height);gl.useProgram(this.program);gl.bindVertexArray(this.empty);
    for(const c of [gl.BLEND,gl.DEPTH_TEST,gl.CULL_FACE,gl.SCISSOR_TEST,gl.STENCIL_TEST])gl.disable(c);
    gl.colorMask(true,true,true,true);gl.bindSampler?.(0,null);gl.bindSampler?.(1,null);
    gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,from.texture);
    gl.uniform1i(this._at.frame,0);gl.uniform1i(this._at.sum,1);gl.uniform2i(this._at.move,x,y);
    gl.drawArrays(gl.TRIANGLES,0,3);
    this.sums.reverse();this.stage.renderer.resetState()
  }
  /**
   * Draws the samples of the view as it stands. Time and the frame script of the Stage rest meanwhile.
   * each(done) runs after every `block` samples. Await something there to let the page and the GPU breathe.
   * The canvas has to keep its size, and one capture has to end before the next begins on the same Stage.
   * from and to choose a part of the samples: two halves tell how settled the picture is.
   */
  async take({each,block=4,from=0,to=this.samples,before}={}){
    if(this.disposed)throw Error('ReferenceImage disposed');
    if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to>this.samples||to<=from)throw RangeError('Expected samples between 0 and '+this.samples);
    if(!Number.isInteger(block)||block<1)throw RangeError('Expected a block of at least one sample');
    const {stage,gl}=this,{camera}=stage;
    if(!camera?.isPerspectiveCamera)throw TypeError('Expected a perspective camera');
    if(BUSY.has(stage))throw Error('Another capture of this Stage is under way');
    this._size();
    // A change of resolution that waits for the next draw would resize the canvas. The frame number goes on during the
    // capture, so that noise which follows it averages out, and returns at the end.
    const {adaptive,frame}=stage;
    BUSY.add(stage);stage.adaptive=false;
    try{
      this._clear();stage.renderer.resetState();
      const offsets=sampleOffsets(this.samples),side=2*this.spread+1,places=side*side;
      // Whole pixels in an order that visits every place of the square once before it repeats.
      let stride=Math.max(1,Math.round(places*.618));
      while(gcd(stride,places)>1)stride++;
      for(let i=from;i<to;i++){
        const k=i*stride%places,mx=k%side-this.spread,my=(k/side|0)-this.spread;
        this._draw(offsets[2*i]+mx,offsets[2*i+1]+my,i,before);
        // A task of the Stage may have called dispose(). That comes first: a canvas that closes may also change its size.
        if(this.disposed)throw Error('ReferenceImage disposed');
        if(gl.drawingBufferWidth!==this.width||gl.drawingBufferHeight!==this.height)throw Error('The canvas changed its size during the capture');
        this._add(mx,my);
        if(each&&((i-from+1)%block===0||i===to-1)){await each(i-from+1);if(this.disposed)throw Error('ReferenceImage disposed')}
      }
      return this._read()
    }finally{BUSY.delete(stage);stage.adaptive=adaptive;stage.frame=frame}
  }
  _draw(x,y,index,before){
    // First, so that a camera it changes or puts in place still gets its shift.
    before?.(index);
    if(this.disposed)throw Error('ReferenceImage disposed');
    const {stage}=this,{camera}=stage,step=stage.step,time=stage.time;
    if(!camera?.isPerspectiveCamera)throw TypeError('Expected a perspective camera');
    const p=camera.projectionMatrix;
    this._saved.copy(p);this._inverse.copy(camera.projectionMatrixInverse);
    // Clip space grows by 2 over the width. A positive x moves the picture to the right, y up as in the drawing buffer.
    p.elements[8]-=2*x/this.width;p.elements[9]-=2*y/this.height;camera.projectionMatrixInverse.copy(p).invert();
    stage.step=null;
    try{stage.draw(0,0)}
    finally{stage.step=step;stage.time=time;p.copy(this._saved);camera.projectionMatrixInverse.copy(this._inverse)}
  }
  _read(){
    const gl=this.gl,{width,height}=this,raw=new Float32Array(4*width*height),data=new Float32Array(3*width*height);
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.sums[0].target);gl.readPixels(0,0,width,height,gl.RGBA,gl.FLOAT,raw);
    this.stage.renderer.resetState();
    for(let y=0,o=0;y<height;y++)for(let x=0,i=4*(height-1-y)*width;x<width;x++,i+=4){const n=raw[i+3]||1;data[o++]=raw[i]/n;data[o++]=raw[i+1]/n;data[o++]=raw[i+2]/n}
    return {width,height,data}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    const gl=this.gl;
    gl.deleteProgram(this.program);gl.deleteVertexArray(this.empty);gl.deleteTexture(this.frame);
    for(const s of this.sums){gl.deleteTexture(s.texture);gl.deleteFramebuffer(s.target)}
    this.stage.renderer.resetState()
  }
}
