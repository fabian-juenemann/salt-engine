import {clamp,MiB} from './math.js';

// No GPU name matching. WebGL extensions are queried once and drive optional paths.
// A browser omitting deviceMemory is normal. Use conservative defaults on unknown systems.
export function features(canvas,{context,pixelRatio=globalThis.devicePixelRatio||1}={}){
  const n=globalThis.navigator||{};
  let gl=context;
  // An explicit null skips context creation, useful with a dedicated CPU canvas.
  if(gl===undefined&&canvas)try{gl=canvas.getContext('webgl2',{alpha:false,antialias:false,stencil:false})}catch{}
  try{if(gl?.isContextLost?.())gl=null}catch{gl=null}
  const match=q=>!!globalThis.matchMedia?.(q)?.matches;
  const caps={
    webgl2:!!gl&&typeof gl.createVertexArray==='function',colorFloat:false,linearFloat:false,query:false,
    parallelCompile:false,compressed:[],maxTexture:0,max3D:0,samples:0,textureUnits:0,
    pixelRatio:Number.isFinite(pixelRatio)&&pixelRatio>0?pixelRatio:1,
    memoryGiB:Number(n.deviceMemory)||null,threads:n.hardwareConcurrency||null,
    wasm:typeof WebAssembly!=='undefined',audio:!!(globalThis.AudioContext||globalThis.webkitAudioContext),
    touch:(n.maxTouchPoints||0)>0||match('(pointer:coarse)'),reduceMotion:match('(prefers-reduced-motion: reduce)'),
    dataSaver:!!n.connection?.saveData,worker:typeof Worker!=='undefined',
    offscreen:!!canvas?.transferControlToOffscreen
  };
  if(!caps.webgl2)return caps;
  // Privacy filters may block optional queries while leaving rendering available.
  const limit=id=>{try{return Number(gl.getParameter(id))||0}catch{return 0}};
  caps.maxTexture=limit(gl.MAX_TEXTURE_SIZE);caps.max3D=limit(gl.MAX_3D_TEXTURE_SIZE);
  caps.textureUnits=limit(gl.MAX_TEXTURE_IMAGE_UNITS);caps.samples=limit(gl.MAX_SAMPLES);
  let supported;
  try{supported=new Set(gl.getSupportedExtensions()||[])}catch{return caps}
  caps.colorFloat=supported.has('EXT_color_buffer_float')||supported.has('EXT_color_buffer_half_float');
  caps.linearFloat=supported.has('OES_texture_float_linear');
  caps.parallelCompile=supported.has('KHR_parallel_shader_compile');caps.query=supported.has('EXT_disjoint_timer_query_webgl2');
  for(const [name,ext] of [['astc','WEBGL_compressed_texture_astc'],['etc2','WEBGL_compressed_texture_etc'],['bc7','EXT_texture_compression_bptc'],['rgtc','EXT_texture_compression_rgtc'],['s3tc','WEBGL_compressed_texture_s3tc'],['pvrtc','WEBGL_compressed_texture_pvrtc']]){
    if(supported.has(ext))caps.compressed.push(name)
  }
  return caps
}

const profile={
  canvas:[384000,0,8,4,0,256],
  low:[921600,512,24,8,.35,512],
  balanced:[2073600,1024,48,16,.72,1024],
  high:[3686400,2048,96,24,1,2048],
  ultra:[8294400,4096,192,48,1.35,4096]
};
export function chooseProfile(caps,{mode='auto',fps=0,qualityBias=1}={}){
  if(mode!=='auto'&&!Object.prototype.hasOwnProperty.call(profile,mode))throw RangeError('Unknown profile '+mode);
  if(!Number.isFinite(fps)||fps<0||!Number.isFinite(qualityBias))throw RangeError('Expected nonnegative FPS and a finite quality bias');
  const small=!!(caps.dataSaver||caps.memoryGiB&&caps.memoryGiB<=2||caps.threads&&caps.threads<=3||
    caps.touch&&(caps.memoryGiB??4)<=4);
  let name=mode;
  if(!caps.webgl2)name='canvas';
  else if(mode==='auto')name=small||!(caps.maxTexture>4096)?'low':'balanced';
  const [pixels,shadow,assets,audio,particles,atlas]=profile[name];
  const pixelBudget=name==='canvas'&&small?153600:pixels;
  return {name,fps,maxPixels:Math.round(pixelBudget*clamp(qualityBias,.4,1.5)),
    shadowSize:Math.min(shadow,caps.maxTexture||0),textureSize:Math.min(atlas,caps.maxTexture||atlas),
    assetBytes:assets*MiB,audioBytes:audio*MiB,particleScale:particles,minScale:name==='low'?.55:.66,
    maxScale:1,hdr:!!caps.colorFloat&&(name==='high'||name==='ultra'),msaa:(caps.samples||0)>=4&&name==='ultra',
    motion:caps.reduceMotion?.25:1,adaptive:name!=='canvas',preload:caps.dataSaver?1:2};
}
export function fitViewport(w,h,limit,ratio=1){
  if(![w,h,limit,ratio].every(Number.isFinite)||w<0||h<0||ratio<=0)throw RangeError('Invalid viewport');
  w=Math.max(w,1);h=Math.max(h,1);limit=Math.max(4,Math.floor(limit));
  // The minimum even extent is two pixels. Account for it on narrow strips.
  const scale=Math.min(ratio,Math.sqrt(limit/w/h),limit/2/Math.max(w,h));
  return {width:Math.max(2,2*Math.floor(w*scale/2)),height:Math.max(2,2*Math.floor(h*scale/2)),scale}
}
