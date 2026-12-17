// The WebGL canvas transports three piecewise-scaled sRGB channels.
// Code 184 is exactly reference white. Preserve the source color space and
// premultiplication during the copy. Never sample through an -srgb texture.
// Spend 16 extra codes on values below 0.04 sRGB to reduce near-black error.
const white=184,shadows=16,slope=400,peak=4;
const step=(1.055*peak**(1/2.4)-1.055)/(255-white);
const compose=`
uniform bool saltHDRFine;
vec4 saltOutput(highp vec3 linear){
  // An overflowing half-float highlight must not poison the other channels.
  linear=mix(clamp(linear,0.,65504.),vec3(0.),isnan(linear));
  highp vec3 base=linear;
  #ifdef TONE_MAPPING
    base=toneMapping(linear);
    linear*=toneMappingExposure;
  #endif
  // Keep the normal tone curve through diffuse white. Reserve up to
  // three extra linear units for highlights the SDR curve would lose.
  highp vec3 extra=clamp(linear-1.,0.,65504.);
  base=clamp(base,0.,1.);
  // Fade in the extension where the selected curve still has headroom.
  // Linear white keeps unit slope. Compressed whites keep the curve's slope.
  highp vec3 denominator=extra*(1.+extra/${peak-1}.)+(1.-base);
  highp vec3 light=base+extra*extra/max(denominator,vec3(1e-8));
  highp vec3 encoded=sRGBTransferOETF(vec4(light,1.)).rgb;
  highp vec3 code=min(encoded,1.)*${white-shadows}.+min(encoded*${slope}.,${shadows}.)
    +max(encoded-1.,vec3(0.))*${1/step};
  if(!saltHDRFine)return vec4(code/255.,1.);
  // Store two low bits per channel in the spare alpha byte. Alpha 255
  // means no correction, so opaque-only contexts use the same decoder.
  highp vec3 q=floor(code*4.+.5),hi=floor(q*.25);
  highp float lo=dot(q-hi*4.,vec3(1.,4.,16.));
  return vec4(hi,255.-lo)/255.;
}`;

const decode=`
@group(0) @binding(0) var frame: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return vec4f(uv*2.-1.,0.,1.);
}
@fragment fn fragment(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let bytes=textureLoad(frame,vec2i(p.xy),0)*255.;
  let lo=vec3u(u32(255.5-bytes.a));
  let code=bytes.rgb+vec3f((lo>>vec3u(0,2,4))&vec3u(3))*.25;
  let extra=max(code-${white}.,vec3f(0.));
  let base=min(code,vec3f(${white}.));
  let rgb=max(base/${white-shadows+slope}.,(base-${shadows}.)/${white-shadows}.)+extra*${step};
  return vec4f(rgb,1.);
}`;

// A fallback may interrupt an application's offscreen work. Draw the full
// screen, then restore both target-owned and explicit renderer rectangles.
function restoreSDR(r,draw){
  const target=r.getRenderTarget();
  if(!target)return draw();
  const face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
  if(!r.isWebGLRenderer){
    try{r.setRenderTarget(null);return draw()}
    finally{r.setRenderTarget(target,face,mip)}
  }
  const gl=r.getContext(),ratio=r.getPixelRatio(),rect=target.viewport;
  const view=r.getViewport(rect.clone()),test=r.getScissorTest();
  const local=!r.getCurrentViewport(rect.clone()).equals(rect);
  const box=r.getScissor(rect.clone()),clip=gl.getParameter(gl.SCISSOR_BOX);
  const clipped=gl.isEnabled(gl.SCISSOR_TEST);
  try{
    r.setRenderTarget(null);
    r.setViewport(0,0,gl.drawingBufferWidth/ratio,gl.drawingBufferHeight/ratio);
    r.setScissorTest(false);
    draw()
  }finally{
    r.setViewport(view);r.setScissorTest(test);r.setRenderTarget(target,face,mip);
    if(local)r.setViewport(view);
    if(clip&&!rect.clone().fromArray(clip).equals(target.scissor))r.setScissor(box);
    if(clipped!==target.scissorTest)r.setScissorTest(clipped)
  }
}

// A dedicated presentation canvas keeps all scene rendering in WebGL2.
// Unsupported and pending states use the normal LensPass transfer function.
export class HDROutput{
  constructor(renderer,{canvas=null,enabled=true,maxPixels=3840*2160}={}){
    if(!renderer?.domElement||canvas===renderer.domElement)throw TypeError('HDR requires separate WebGL and output canvases');
    if(!Number.isSafeInteger(maxPixels)||maxPixels<1)throw RangeError('Bad HDR pixel budget');
    this.glsl=compose;this.usesSDRShader=true;this.uniforms={saltHDRFine:{value:false}};
    this.renderer=renderer;this.source=renderer.domElement;this.maxPixels=maxPixels;
    this.view=this.source.ownerDocument?.defaultView??globalThis;
    this.canvas=canvas;this.ownsCanvas=!canvas;
    if(canvas){
      this.initial={visibility:canvas.style.visibility,pointerEvents:canvas.style.pointerEvents};
      Object.assign(canvas.style,{visibility:'hidden',pointerEvents:'none'})
    }
    this.media=this.view.matchMedia?.('(dynamic-range: high)');
    this._enabled=!!enabled;this.version=0;
    this._refresh=()=>this.refresh();
    this._lost=()=>this._stop('webgl-lost');
    this._fullscreen=()=>{
      if(this.enabled&&(this._outsideFullscreen()||this.reason==='fullscreen'))this.refresh()
    };
    this.source.addEventListener('webglcontextlost',this._lost);
    this.source.addEventListener('webglcontextrestored',this._refresh);
    this.source.ownerDocument?.addEventListener?.('fullscreenchange',this._fullscreen);
    this.media?.addEventListener?.('change',this._refresh);
    this.refresh()
  }
  get displayHigh(){return !!this.media?.matches}
  get enabled(){return this._enabled}
  set enabled(value){if(!this.closed&&this._enabled!==!!value){this._enabled=!!value;this.refresh()}}
  get active(){return this.reason==='extended'}
  get transportBits(){return this.uniforms.saltHDRFine.value?10:8}
  get bytes(){return this.texture?this.texture.width*this.texture.height*12:0}

  _outsideFullscreen(){
    const root=this.source.ownerDocument?.fullscreenElement;
    return root===this.source||!!(root&&this.canvas&&root.contains(this.source)&&!root.contains(this.canvas))
  }
  refresh(){
    if(this.closed)return this.ready;
    this._stop('starting');
    this.ready=this._open(this.version);
    return this.ready
  }
  async _open(version){
    const fail=(reason,error)=>version===this.version?this._stop(reason,error):false;
    let phase='webgpu';
    try{
      if(!this.enabled)return fail('disabled');
      if(!this.displayHigh)return fail('display');
      if(this._outsideFullscreen())return fail('fullscreen');
      if(!this.source.style)return fail('canvas');
      if(this.renderer.extensions?.has('EXT_color_buffer_float')===false)return fail('ldr');
      const gl=this.renderer.getContext();
      if(gl.isContextLost())return fail('webgl-lost');
      const attrs=gl.getContextAttributes?.();
      // Some browsers internally premultiply even a straight-alpha source
      // before export. Only matched premultiplied contexts carry residuals.
      const fine=!!(attrs?.alpha&&attrs.premultipliedAlpha);
      this.premultiplied=attrs?.premultipliedAlpha??true;
      const gpu=this.view.navigator?.gpu;
      if(!gpu)return fail(phase);
      phase='adapter';
      const adapter=await gpu.requestAdapter();
      if(version!==this.version)return false;
      if(!adapter||adapter.info?.isFallbackAdapter)return fail(phase);
      phase='device';
      const device=await adapter.requestDevice();
      if(version!==this.version){device.destroy();return false}
      this.device=device;
      device.lost.then(info=>fail('device-lost',info));
      this._gpuError=event=>fail('gpu-error',event.error);
      device.addEventListener('uncapturederror',this._gpuError);
      if(!device.queue.copyExternalImageToTexture)return fail('transfer');
      phase='canvas';
      if(!this.canvas){
        if(!this.source.parentNode)return fail(phase);
        const c=this.source.ownerDocument.createElement('canvas');
        c.setAttribute('aria-hidden','true');
        Object.assign(c.style,{position:'absolute',inset:'0',width:'100%',height:'100%',
          visibility:'hidden',pointerEvents:'none'});
        this.source.after(c);this.canvas=c;
        // Check an auto-created overlay once at setup. A static ancestor
        // can otherwise make it cover unrelated content on the page.
        if(this.source.isConnected){
          const a=this.source.getBoundingClientRect(),b=c.getBoundingClientRect();
          if(['left','top','width','height'].some(k=>Math.abs(a[k]-b[k])>1))return fail(phase)
        }
      }
      const context=this.canvas.getContext('webgpu');
      if(!context?.getConfiguration||context.getConfiguration())return fail(phase);
      this.context=context;
      phase='configuration';
      const format='rgba16float';
      device.pushErrorScope('validation');
      context.configure({device,format,colorSpace:'srgb',toneMapping:{mode:'extended'},alphaMode:'opaque'});
      const problem=await device.popErrorScope();
      if(version!==this.version)return false;
      const config=context.getConfiguration();
      if(problem||config?.toneMapping?.mode!=='extended'||config.format!==format||config.colorSpace!=='srgb')
        return fail(phase,problem);
      phase='pipeline';
      const module=device.createShaderModule({code:decode});
      const pipeline=await device.createRenderPipelineAsync({layout:'auto',
        vertex:{module,entryPoint:'vertex'},fragment:{module,entryPoint:'fragment',targets:[{format}]}});
      if(version!==this.version)return false;
      this.uniforms.saltHDRFine.value=fine;
      this.pipeline=pipeline;this.reason='ready';
      // The first on-demand frame may already have completed in SDR.
      if(this.stage?.continuous===false)this.stage.request?.();
      return true
    }catch(error){return fail(phase,error)}
  }
  _releaseFrame(){
    this.texture?.destroy();this.texture=this.bindGroup=null;
    if(this.canvas)this.canvas.style.visibility='hidden';
    if(this.redraw){
      this.source.style.opacity=this.opacity;
      this.redraw=null
    }
  }
  _stop(reason,error=null){
    this.version++;
    // A media change or GPU loss can arrive while Stage is paused.
    // Recompose only the final SDR pass before exposing the WebGL canvas.
    if(this.redraw&&reason!=='webgl-lost'){
      try{
        const r=this.renderer;
        if(!r.getContext().isContextLost())restoreSDR(r,this.redraw)
      }catch(e){error??=e}
    }
    this._releaseFrame();
    this.device?.removeEventListener('uncapturederror',this._gpuError);
    this._gpuError=null;
    this.context?.unconfigure();this.device?.destroy();
    this.pipeline=this.device=this.context=null;
    this.uniforms.saltHDRFine.value=false;
    if(this.ownsCanvas){this.canvas?.remove();this.canvas=null}
    this.reason=reason;this.error=error;this.ready=Promise.resolve(false);
    return false
  }
  _resize(w,h){
    const {canvas,device,pipeline}=this,U=this.view.GPUTextureUsage;
    if(canvas.width!==w)canvas.width=w;
    if(canvas.height!==h)canvas.height=h;
    if(this.texture?.width===w&&this.texture.height===h)return;
    this.texture?.destroy();
    this.size=[w,h];
    this.texture=device.createTexture({size:this.size,format:'rgba8unorm',
      usage:U.COPY_DST|U.TEXTURE_BINDING|U.RENDER_ATTACHMENT});
    this.bindGroup=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[{binding:0,resource:this.texture.createView()}]})
  }
  _transfer(){
    const {device,context,texture,source}=this;
    device.queue.copyExternalImageToTexture({source},{texture,colorSpace:'srgb',premultipliedAlpha:this.premultiplied},this.size);
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginRenderPass({colorAttachments:[
      {view:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}
    ]});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.bindGroup);pass.draw(3);pass.end();
    device.queue.submit([encoder.finish()])
  }
  present(renderer,draw,hdr=true,stage){
    if(this.closed||renderer!==this.renderer)return draw();
    this.stage=stage;
    if(!this.pipeline)return draw();
    const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const limit=this.device.limits.maxTextureDimension2D;
    let skip;
    if(!hdr)skip='ldr';
    else if(renderer.outputColorSpace!=='srgb'||(gl.drawingBufferColorSpace??'srgb')!=='srgb')skip='color-space';
    else if(!w||!h||w>limit||h>limit||w*h>this.maxPixels)skip='size';
    else if(this.source.isConnected&&!this.canvas.isConnected)skip='canvas';
    if(skip){
      this.reason=skip;
      if(this.texture){
        this._releaseFrame();
        this.canvas.width=this.canvas.height=1
      }
      return draw()
    }
    draw(true);
    try{
      // Importing the drawing buffer can flush the GL stream. Closing a
      // GL timer afterwards would include idle time on a separate queue.
      stage?.endGpu?.();
      this._resize(w,h);this._transfer()
    }catch(error){
      // The WebGL canvas already contains transport codes. Draw SDR now.
      this._releaseFrame();
      this._stop('transfer',error);
      return draw()
    }
    if(!this.redraw){
      this.opacity=this.source.style.opacity;
      this.source.style.opacity='0';this.canvas.style.visibility='visible'
    }
    this.redraw=draw;this.reason='extended'
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this._enabled=false;
    this.media?.removeEventListener?.('change',this._refresh);
    this.source.removeEventListener('webglcontextlost',this._lost);
    this.source.removeEventListener('webglcontextrestored',this._refresh);
    this.source.ownerDocument?.removeEventListener?.('fullscreenchange',this._fullscreen);
    this._stop('disposed');
    this.stage=null;
    if(this.initial)Object.assign(this.canvas.style,this.initial)
  }
}
