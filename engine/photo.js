import {
  WebGLRenderTarget, FramebufferTexture, HalfFloatType, FloatType, UnsignedByteType, NearestFilter,
  ShaderMaterial, CustomBlending, NoBlending, OneFactor, Color, Vector3, Vector4, Matrix4,
  ConstantAlphaFactor, OneMinusConstantAlphaFactor,
  PerspectiveCamera, OrthographicCamera, Mesh, BufferGeometry, Float32BufferAttribute,
  NoToneMapping, LinearToneMapping, ReinhardToneMapping, CineonToneMapping,
  ACESFilmicToneMapping, AgXToneMapping, NeutralToneMapping
} from 'three';
import { compileForTarget } from './context.js';
import { toneFunction } from './tone.js';

const PNG='image/png', JPEG='image/jpeg';
const curves={
  [NoToneMapping]:'LinearToneMapping', [LinearToneMapping]:'LinearToneMapping',
  [ReinhardToneMapping]:'ReinhardToneMapping', [CineonToneMapping]:'CineonToneMapping',
  [ACESFilmicToneMapping]:'ACESFilmicToneMapping', [AgXToneMapping]:'AgXToneMapping',
  [NeutralToneMapping]:'NeutralToneMapping'
};
function range(name,n,from,to,whole=false){
  if(!Number.isFinite(n)||n<from||n>to||(whole&&!Number.isSafeInteger(n)))
    throw RangeError('Invalid photo '+name);
  return n
}

// A conservative plan without a WebGL context. Camera captures replace the
// default device limit and choose an available floating-point accumulator.
export function photoPlan({
  width=1920,height=1080,samples=16,focus=10,aperture=0,bytes=96*1048576,
  tileSize=2048,maxTextureSize=16384,padding=0,precision='auto',mode='blob',
  type=PNG,quality=.95,exposure=1,toneMapping=ACESFilmicToneMapping,batch=8
}={}){
  range('width',width,1,32768,true);
  range('height',height,1,32768,true);
  range('samples',samples,1,1024,true);
  range('focus',focus,1e-8,1e16);
  range('aperture',aperture,0,1e12);
  range('exposure',exposure,0,1e8);
  range('quality',quality,0,1);
  range('batch',batch,1,64,true);
  range('bytes',bytes,1,Number.MAX_SAFE_INTEGER,true);
  range('padding',padding,0,1024,true);
  range('tileSize',tileSize,1,32768,true);
  range('maxTextureSize',maxTextureSize,1,65536,true);
  if(!Number.isInteger(toneMapping)||!Object.hasOwn(curves,toneMapping))throw RangeError('Unsupported photo tone mapping');
  if(type!==PNG&&type!==JPEG)throw RangeError('Expected image/png or image/jpeg');
  if(!['blob','stream','tiles'].includes(mode))throw RangeError('Invalid photo mode');
  if(type===JPEG&&mode!=='blob')throw RangeError('JPEG requires capturePhoto');
  if(!['auto','float','half'].includes(precision))throw RangeError('Invalid photo precision');
  if(precision==='auto')precision='float';

  // Scene RGBA16F + depth, optional linear sum, RGBA8 output, pixel pack
  // buffer and one CPU tile. Output storage, scanlines and JPEG's canvas
  // are separate. Browser/driver internals and application passes are extra.
  const source=12+(samples===1?0:samples>2&&precision==='float'?16:8);
  const side=Math.min(tileSize,maxTextureSize)-2*padding;
  const stride=type===PNG&&mode!=='tiles'?width*4+1:0;
  const outputBytes=mode==='blob'?Math.ceil((width*4+1)*height*1.01)+65536:0;
  const canvasBytes=type===JPEG?width*height*8:0;
  const fixed=outputBytes+canvasBytes+samples*32+(stride?262144:0);
  let best;
  // At a fixed tile width the cost is affine in height. Try column counts
  // until the minimum possible number of tiles exceeds the best seen.
  if(side>0&&bytes>fixed){
    const minRows=Math.ceil(height/side);
    // Visit only the first column count giving each distinct tile width.
    // A one-pixel tile makes the next count infinite and ends the search.
    for(let columns=Math.ceil(width/side),w;columns*minRows<=(best?.tiles??65536);columns=Math.ceil(width/(w-1))){
      w=Math.ceil(width/columns);
      const rw=w+2*padding;
      const available=bytes-fixed-rw*2*padding*source,rowBytes=rw*source+w*12;
      // One column can feed the encoder in short bands. Other layouts
      // must retain partial scanlines until the last column arrives.
      const bandLimit=stride&&columns===1?Math.max(1,Math.floor(65536/stride)):height;
      const limit=Math.floor(Math.max(available/(rowBytes+stride),(available-bandLimit*stride)/rowBytes));
      if(limit<1)continue;
      const rows=Math.ceil(height/Math.min(side,limit)),h=Math.ceil(height/rows),rh=h+2*padding;
      const tiles=columns*rows;
      const gpuBytes=rw*rh*source+w*h*8;
      const bandRows=stride?Math.min(h,bandLimit):0;
      const cpuBytes=fixed+w*h*4+stride*bandRows;
      if(tiles>65536||best&&(tiles>best.tiles||tiles===best.tiles&&cpuBytes+gpuBytes>=best.bytes))continue;
      best={columns,rows,tiles,bandRows,tileWidth:w,tileHeight:h,renderWidth:rw,renderHeight:rh,
        gpuBytes,cpuBytes,bytes:gpuBytes+cpuBytes}
    }
  }
  if(!best)throw RangeError('Photo exceeds byte budget or tile limit. Use a smaller image, tile sink or PNG stream.');
  return Object.freeze({width,height,samples,aperture,focus,padding,precision,type,quality,mode,batch,
    exposure,toneMapping,budgetBytes:bytes,outputBytes,canvasBytes,...best,renders:best.tiles*samples})
}

// Small patterns chosen by minimizing coverage error on rotating black
// and white edges in sRGB. Other counts use a shifted bit-reversal order.
const rows={
  4:[2,0,3,1],
  8:[1,7,3,5,2,4,0,6],
  12:[9,0,6,3,11,7,2,5,8,4,10,1],
  16:[2,14,7,10,4,13,0,9,6,3,11,15,8,5,1,12],
  24:[13,2,22,5,19,8,15,11,4,20,0,16,7,12,23,18,6,14,3,9,17,1,21,10],
  32:[28,2,14,7,25,21,16,9,3,31,12,26,22,17,6,0,10,23,30,15,19,8,4,24,13,27,20,5,11,1,29,18]
};
// Exactly one sample per row and column of a subpixel grid.
function pattern(n,aperture){
  const q=new Float64Array(n*4),size=2**Math.ceil(Math.log2(n));
  let i=0;
  for(let k=0;k<size;k++){
    let j=0;
    for(let b=1;b<size;b*=2)j=j*2+((k&b)?1:0);
    if(j>=n)continue;
    q[4*i]=(i+.5)/n-.5;
    q[4*i+1]=((rows[n]?.[i]??(j+Math.floor(n*.38))%n)+.5)/n-.5;
    i++
  }
  if(!aperture||n===1)return q;
  // Small regular polygons give balanced low counts. For larger sets a
  // golden-angle spiral starts with one point per equal-area radial band.
  const step=n<6?2*Math.PI/n:Math.PI*(3-Math.sqrt(5));
  let x=0,y=0;
  for(let k=0;k<n;k++){
    const a=k*step+.46,r=n<6?Math.SQRT1_2:Math.sqrt((k+.5)/n);
    x+=(q[4*k+2]=r*Math.cos(a));y+=(q[4*k+3]=r*Math.sin(a))
  }
  if(n>=6){
    // Center both coordinates, orthogonalize and give each variance 1/4,
    // matching the first two moments of a uniformly lit circular pupil.
    let xx=0,xy=0,yy=0;
    for(let j=2;j<q.length;j+=4){
      const u=q[j]-=x/n,v=q[j+1]-=y/n;
      xx+=u*u;xy+=u*v;yy+=v*v
    }
    const shear=xy/xx,sx=.5*Math.sqrt(n/xx),sy=.5*Math.sqrt(n/(yy-xy*shear));
    for(let j=2;j<q.length;j+=4){
      q[j+1]=(q[j+1]-shear*q[j])*sy;q[j]*=sx
    }
  }
  // Decouple the image and pupil sequences without another allocation.
  let seed=9103;
  for(let a=n-1;a>0;a--){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const b=Math.floor(seed/4294967296*(a+1));
    for(let c=2;c<4;c++){
      const v=q[a*4+c];q[a*4+c]=q[b*4+c];q[b*4+c]=v
    }
  }
  return q
}

function tileAt(p,index){
  const x=index%p.columns*p.tileWidth,y=Math.floor(index/p.columns)*p.tileHeight;
  return Object.freeze({index,x,y,width:Math.min(p.tileWidth,p.width-x),height:Math.min(p.tileHeight,p.height-y),
    fullWidth:p.width,fullHeight:p.height,renderX:x-p.padding,renderY:y-p.padding,
    renderWidth:p.renderWidth,renderHeight:p.renderHeight})
}

// Three r187 caches transmission targets per camera ID. Reuse an unparented
// camera and leave the live hierarchy, view offset and projection intact.
const cameras=/* @__PURE__ */new WeakMap(),busy=/* @__PURE__ */new WeakSet();
function photoCamera(renderer,source,p){
  const perspective=source?.isPerspectiveCamera;
  if(source?.isArrayCamera||(!perspective&&!source?.isOrthographicCamera))
    throw TypeError('Photo needs a perspective or orthographic camera');
  if(!perspective&&p.aperture)throw RangeError('Lens aperture needs a perspective camera');
  const pool=cameras.get(renderer)||{};
  cameras.set(renderer,pool);
  const c=perspective?(pool.p??=new PerspectiveCamera()):(pool.o??=new OrthographicCamera());
  source.updateWorldMatrix(true,false);
  const eye=new Vector3(),rotation=source.quaternion.clone();
  source.matrixWorld.decompose(eye,rotation,new Vector3());
  const right=new Vector3(1,0,0).applyQuaternion(rotation),up=new Vector3(0,1,0).applyQuaternion(rotation);
  c.layers.mask=source.layers.mask;
  c.near=source.near;c.far=source.far;c.zoom=source.zoom;c.up.copy(source.up);
  if(perspective){
    c.aspect=p.width/p.height;c.fov=source.fov;c.focus=p.focus;
    c.filmGauge=source.filmGauge;c.filmOffset=source.filmOffset
  }else{
    c.left=source.left;c.right=source.right;c.top=source.top;c.bottom=source.bottom
  }
  // Match r187's reversed-depth flag before the renderer can rebuild our
  // off-axis matrix on the first draw. Keep the optical center of the source.
  c._reversedDepth=renderer.capabilities.reversedDepthBuffer;
  const projection=source.projectionMatrix.clone(),e=projection.elements;
  if(c.reversedDepth!==source.reversedDepth){
    c.updateProjectionMatrix();
    e[10]=c.projectionMatrix.elements[10];e[14]=c.projectionMatrix.elements[14]
  }
  e[0]=e[5]*p.height/p.width;
  if(!e.every(Number.isFinite)||!projection.determinant())throw RangeError('Invalid photo projection');
  const q=pattern(p.samples,p.aperture),crop=new Matrix4();
  const sx=p.width/p.renderWidth,sy=p.height/p.renderHeight;
  crop.makeScale(sx,sy,1);
  return (tile,s)=>{
    const ax=q[4*s+2]*p.aperture,ay=q[4*s+3]*p.aperture;
    c.position.copy(eye).addScaledVector(right,ax).addScaledVector(up,ay);
    c.quaternion.copy(rotation);c.updateMatrixWorld(true);
    // Keep points at camera-space z=-focus fixed as the pupil translates.
    // Tile and pixel coordinates use a top-left origin, clip space a lower left.
    crop.elements[12]=(p.width-2*(tile.renderX+q[4*s]))/p.renderWidth-1+sx*e[0]*ax/p.focus;
    crop.elements[13]=1-(p.height-2*(tile.renderY+q[4*s+1]))/p.renderHeight+sy*e[5]*ay/p.focus;
    c.projectionMatrix.multiplyMatrices(crop,projection);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    return c
  }
}

const vertexShader='void main(){gl_Position=vec4(position.xy,0.,1.);}';
const accumulate=`
uniform highp sampler2D pupil;
uniform float weight;
void main(){
  gl_FragColor=texelFetch(pupil,ivec2(gl_FragCoord.xy),0);
  #ifndef PHOTO_MEAN
    gl_FragColor*=weight;
  #endif
}`;
const PARS='#include <tonemapping_pars_fragment>';
const resolve=`
uniform highp sampler2D pupil;
#ifdef PHOTO_SUM
uniform highp sampler2D total;
#elif defined(PHOTO_PAIR)
uniform highp sampler2D pair;
#endif
uniform int leftPixel,topPixel;
uniform float weight;
#define toneMappingExposure photoExposure
${PARS}
void main(){
  // Flip in the final pass so the pack buffer is already in file order.
  ivec2 at=ivec2(leftPixel+int(gl_FragCoord.x),topPixel-int(gl_FragCoord.y));
  vec4 c=texelFetch(pupil,at,0);
  #ifdef PHOTO_MEAN
    vec4 previous=texelFetch(total,at,0);
    c=previous+(c-previous)*weight;
  #elif defined(PHOTO_SUM)
    c=c*weight+texelFetch(total,at,0);
  #elif defined(PHOTO_PAIR)
    c=c*weight+texelFetch(pair,at,0)*weight;
  #endif
  #ifdef PHOTO_OPAQUE
    c.a=1.;
  #else
    c.rgb=c.a>0.?c.rgb/c.a:vec3(0.);
  #endif
  gl_FragColor=sRGBTransferOETF(vec4(PHOTO_CURVE(max(c.rgb,0.)),c.a));
}`;

// The pass materials stay with their renderer, one set per variant, so a second photo, or a first
// photo after warmPhoto(), links no program. A set is one or two small programs; at most 48 sets exist.
const kept=/* @__PURE__ */new WeakMap();
// lensTone: saltTone() of a ToneCurve on the lens. Only the set of the latest one is kept.
function photoMaterials(renderer,{samples,precision,toneMapping,type},lensTone=''){
  const sum=samples>2,mean=sum&&precision==='half',pair=samples===2,opaque=type===JPEG;
  const curve=lensTone?'saltTone':curves[toneMapping];
  const key=curve+(sum?' sum':'')+(mean?' mean':'')+(pair?' pair':'')+(opaque?' opaque':'');
  let cache=kept.get(renderer);
  if(!cache)kept.set(renderer,cache=new Map());
  let set=cache.get(key);
  if(set?.lensTone===lensTone)return set;
  set?.add?.dispose();set?.tone.dispose();
  const defines={PHOTO_CURVE:curve};
  if(sum)defines.PHOTO_SUM=1;
  if(mean)defines.PHOTO_MEAN=1;
  if(pair)defines.PHOTO_PAIR=1;
  if(opaque)defines.PHOTO_OPAQUE=1;
  const uniforms={pupil:{value:null},total:{value:null},pair:{value:null},weight:{value:1},
    photoExposure:{value:1},leftPixel:{value:0},topPixel:{value:0}};
  const shader=(name,fragmentShader,extra)=>new ShaderMaterial({name,vertexShader,fragmentShader,uniforms,defines,
    toneMapped:false,depthTest:false,depthWrite:false,...extra});
  // Half-float additions can lose even constant values over long sequences.
  // Use a running mean, with one common blend coefficient for RGBA. Float32
  // retains the weighted sum and needs no per-view blend-color update.
  set={uniforms,mean,lensTone,
    add:sum?shader('Salt linear integration',accumulate,{transparent:true,
      blendSrc:mean?ConstantAlphaFactor:OneFactor,blendDst:mean?OneMinusConstantAlphaFactor:OneFactor}):null,
    tone:shader('Salt still',lensTone?resolve.replace(PARS,()=>PARS+'\n'+lensTone):resolve)};
  cache.set(key,set);
  return set
}
// A ToneCurve on the lens is the look of the live picture. A curve named in the options comes first, and without tone
// mapping in the renderer the live picture has none either. An output set after the curve brings a photo camera
// without it, so the final pass is asked as well.
const toneOfLens=(renderer,lens,asked)=>lens&&asked===undefined&&renderer.toneMapping!==NoToneMapping?
  toneFunction(lens.standardFinal??lens.photoFinal??lens.final)||toneFunction(lens.final):'';
// One oversized triangle in clip space.
function triangle(){
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  return geometry
}

function passes(renderer,p,own,lensTone){
  const gl=renderer.getContext();
  function target(w,h,type,depthBuffer=false){
    const t=own(new WebGLRenderTarget(w,h,{type,depthBuffer,stencilBuffer:false,
      minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false}));
    renderer.setRenderTarget(t);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
      throw Error('Unsupported photo framebuffer');
    return t
  }
  const {renderWidth:w,renderHeight:h}=p;
  const pupil=target(w,h,HalfFloatType,true);
  const total=p.samples>2?target(w,h,p.precision==='float'?FloatType:HalfFloatType):null;
  const pair=p.samples===2?own(new FramebufferTexture(w,h)):null;
  if(pair)pair.type=HalfFloatType;
  const output=target(p.tileWidth,p.tileHeight,UnsignedByteType);
  const geometry=own(triangle());
  const {uniforms,add,tone,mean}=photoMaterials(renderer,p,lensTone);
  uniforms.pupil.value=pupil.texture;uniforms.total.value=total?.texture??null;uniforms.pair.value=pair;
  uniforms.weight.value=1/p.samples;uniforms.photoExposure.value=p.exposure;
  uniforms.leftPixel.value=p.padding;uniforms.topPixel.value=h-1-p.padding;
  // The kept materials must not hold this photo's targets.
  own({dispose(){uniforms.pupil.value=uniforms.total.value=uniforms.pair.value=null}});
  const mesh=new Mesh(geometry,tone),screen=new OrthographicCamera();
  mesh.frustumCulled=false;
  return {pupil,integrate(sample){
    const last=sample===p.samples-1;
    renderer.autoClear=false;
    // Two samples need no accumulator. Preserve the first half-float view
    // at its native precision and combine both in the output shader.
    if(pair&&!last){
      renderer.setRenderTarget(pupil);
      renderer.copyFramebufferToTexture(pair);
      return
    }
    // Overwrite the previous tile on the first pass. Add the final sample
    // directly in the output shader, skipping one floating-point pass.
    if(!last){
      add.blending=sample?CustomBlending:NoBlending;
      if(mean)add.blendAlpha=1/(sample+1)
    }
    mesh.material=last?tone:add;
    renderer.setRenderTarget(last?output:total);
    renderer.render(mesh,screen)
  }}
}

// Fences bound queued work even when a photo has hundreds of samples.
// Only a single tile buffer is in flight. No blocking read from the framebuffer.
async function waitGPU(gl,check){
  const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(!fence)throw Error('Could not create photo fence');
  try{
    gl.flush();
    const start=performance.now();
    for(;;){
      await new Promise(resolve=>setTimeout(resolve,2));
      check();
      const status=gl.clientWaitSync(fence,0,0);
      if(status===gl.ALREADY_SIGNALED||status===gl.CONDITION_SATISFIED)return;
      if(status===gl.WAIT_FAILED||performance.now()-start>30000)throw Error('Photo fence failed or timed out')
    }
  }finally{gl.deleteSync(fence)}
}

function readback(gl,p,check,own){
  const pack=gl.PIXEL_PACK_BUFFER;
  const before=gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
  const buffer=new ArrayBuffer(p.tileWidth*p.tileHeight*4);
  const layout=[gl.PACK_ALIGNMENT,gl.PACK_ROW_LENGTH,gl.PACK_SKIP_PIXELS,gl.PACK_SKIP_ROWS];
  const saved=layout.map(name=>gl.getParameter(name));
  function reset(){
    gl.bindBuffer(pack,before);
    layout.forEach((key,i)=>gl.pixelStorei(key,saved[i]))
  }
  // A hook can throw or cancel before the next tile ever reaches readPixels.
  own({dispose:reset});
  return async tile=>{
    const data=new Uint8ClampedArray(buffer,0,tile.width*tile.height*4);
    // Keep transfer storage alive only between the final draw and read.
    // Intermediate sample fences can trigger extra copies of old PBOs.
    const pbo=gl.createBuffer();
    if(!pbo)throw Error('Could not allocate photo pack buffer');
    gl.bindBuffer(pack,pbo);
    try{
      gl.bufferData(pack,data.byteLength,gl.STREAM_READ);
      try{
        layout.forEach((key,i)=>gl.pixelStorei(key,i===0?4:0));
        gl.readPixels(0,0,tile.width,tile.height,gl.RGBA,gl.UNSIGNED_BYTE,0)
      }finally{reset()}
      await waitGPU(gl,check);
      gl.bindBuffer(pack,pbo);
      if(gl.getBufferParameter(pack,gl.BUFFER_SIZE)!==data.byteLength)throw Error('Photo pack buffer allocation failed');
      gl.getBufferSubData(pack,0,data);
      return data
    }finally{gl.bindBuffer(pack,before);gl.deleteBuffer(pbo)}
  }
}

// PNG supports a continuous deflate stream split across IDAT chunks.
// One horizontal band is enough even if a photo exceeds the GPU's limits.
function pngOutput(p,sink,check){
  if(typeof CompressionStream==='undefined')throw Error('PNG needs CompressionStream. Use a tile callback or JPEG.');
  const stride=1+4*p.width,band=new Uint8Array(stride*p.bandRows);
  const crc=new Uint32Array(256);
  for(let i=0;i<256;i++){
    let n=i;
    for(let b=0;b<8;b++)n=(n>>>1)^((n&1)?0xedb88320:0);
    crc[i]=n
  }
  function chunk(name,data=new Uint8Array()){
    const out=new Uint8Array(12+data.length),v=new DataView(out.buffer);
    v.setUint32(0,data.length);
    for(let i=0;i<4;i++)out[i+4]=name.charCodeAt(i);
    out.set(data,8);
    let sum=-1;
    for(let i=4;i<out.length-4;i++)sum=crc[(sum^out[i])&255]^(sum>>>8);
    v.setUint32(out.length-4,~sum);
    return out
  }
  const parts=[],dest=sink?.getWriter();
  let writer,pump,encodedBytes=0;
  async function emit(data){
    check();
    encodedBytes+=data.byteLength;
    if(dest){await dest.write(data);check()}
    else{
      if(encodedBytes>p.outputBytes)throw RangeError('PNG exceeded photo output budget');
      parts.push(new Blob([data]))
    }
  }
  return {
    async start(){
      const header=new Uint8Array(13),v=new DataView(header.buffer);
      v.setUint32(0,p.width);v.setUint32(4,p.height);
      header[8]=8;header[9]=6;
      await emit(Uint8Array.of(137,80,78,71,13,10,26,10));
      await emit(chunk('IHDR',header));
      await emit(chunk('sRGB',Uint8Array.of(0)));
      const deflate=new CompressionStream('deflate');
      writer=deflate.writable.getWriter();
      pump=deflate.readable.pipeTo(new WritableStream({async write(bytes){
        for(let i=0;i<bytes.length;i+=65536)await emit(chunk('IDAT',bytes.subarray(i,i+65536)))
      }}));
      // Observe a failed sink immediately, including while waiting on the GPU.
      pump.catch(()=>{})
    },
    async tile({x,width,height,data}){
      const row=width*4;
      for(let first=0;first<height;first+=p.bandRows){
        const rows=Math.min(p.bandRows,height-first);
        for(let y=0;y<rows;y++){
          const begin=(first+y)*row;
          band.set(data.subarray(begin,begin+row),y*stride+1+4*x)
        }
        if(x+width!==p.width)return;
        // PNG Sub filter. Reverse iteration preserves the previous raw pixel.
        const end=rows*stride;
        for(let i=0;i<end;i+=stride){
          band[i]=1;
          for(let j=i+stride-1;j>=i+5;j--)band[j]-=band[j-4]
        }
        for(let i=0;i<end;i+=65536)await writer.write(band.subarray(i,Math.min(end,i+65536)))
      }
    },
    async finish(){
      await writer.close();
      await pump;
      await emit(chunk('IEND'));
      if(dest){await dest.close();return {encodedBytes}}
      return {encodedBytes,blob:new Blob(parts,{type:PNG})}
    },
    async abort(reason){
      await writer?.abort(reason).catch(()=>{});
      await pump?.catch(()=>{});
      await dest?.abort(reason).catch(()=>{})
    },
    dispose(){writer?.releaseLock();dest?.releaseLock()}
  }
}

function jpegOutput(p){
  const canvas=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(p.width,p.height):
    globalThis.document?.createElement('canvas');
  if(!canvas)throw Error('JPEG needs a canvas encoder');
  canvas.width=p.width;canvas.height=p.height;
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  if(!ctx)throw Error('JPEG canvas allocation failed');
  return {
    tile({x,y,width,height,data}){ctx.putImageData(new ImageData(data,width,height),x,y)},
    async finish(){
      const blob=canvas.convertToBlob?await canvas.convertToBlob({type:JPEG,quality:p.quality}):
        await new Promise(resolve=>canvas.toBlob(resolve,JPEG,p.quality));
      if(blob?.type!==JPEG)throw Error('Browser JPEG encoding failed');
      if(blob.size>p.outputBytes)throw RangeError('JPEG exceeded photo output budget');
      return {encodedBytes:blob.size,blob}
    },
    dispose(){canvas.width=canvas.height=0}
  }
}

function snapshot(r,scene){
  const gl=r.getContext();
  const target=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
  const viewport=r.getViewport(new Vector4()),scissor=r.getScissor(new Vector4()),test=r.getScissorTest();
  const activeViewport=r.getCurrentViewport(new Vector4());
  const activeScissor=new Vector4().fromArray(gl.getParameter(gl.SCISSOR_BOX));
  const activeTest=gl.isEnabled(gl.SCISSOR_TEST);
  const clear=r.getClearColor(new Color()),alpha=r.getClearAlpha(),xr=r.xr.enabled;
  const {autoClear,autoClearColor,autoClearDepth,autoClearStencil,toneMapping,toneMappingExposure,outputColorSpace}=r;
  const {autoUpdate,needsUpdate}=r.shadowMap;
  const {background,overrideMaterial,environment,fog}=scene;
  const {calls,triangles,points,lines}=r.info.render,autoReset=r.info.autoReset;
  return ()=>{
    Object.assign(scene,{background,overrideMaterial,environment,fog});
    Object.assign(r,{autoClear,autoClearColor,autoClearDepth,autoClearStencil,toneMapping,toneMappingExposure});
    Object.assign(r.shadowMap,{autoUpdate,needsUpdate});
    Object.assign(r.info.render,{calls,triangles,points,lines});
    r.info.autoReset=autoReset;r.xr.enabled=xr;
    if(r.outputColorSpace!==outputColorSpace)r.outputColorSpace=outputColorSpace;
    r.setViewport(viewport);r.setScissor(scissor);r.setScissorTest(test);
    // A caller can override the viewport and scissor after binding a target.
    // Bind that effective rectangle so Three's viewport cache and GL agree.
    if(target){
      const v=target.viewport,s=target.scissor,t=target.scissorTest;
      try{
        target.viewport=activeViewport;target.scissor=activeScissor;target.scissorTest=activeTest;
        r.setRenderTarget(target,face,mip)
      }finally{target.viewport=v;target.scissor=s;target.scissorTest=t}
    }else r.setRenderTarget(null);
    r.setClearColor(clear,alpha);
  }
}

function devicePlan(stage,options,mode){
  const r=stage.renderer,gl=r.getContext();
  if(!r.extensions.has('EXT_color_buffer_float')&&!r.extensions.has('EXT_color_buffer_half_float'))
    throw Error('Photo requires floating-point WebGL 2 render targets');
  const float=r.extensions.has('EXT_color_buffer_float')&&r.extensions.has('EXT_float_blend');
  const precision=options.precision===undefined||options.precision==='auto'?(float?'float':'half'):options.precision;
  if(precision==='float'&&!float)throw Error('Float photo accumulation needs EXT_float_blend');
  const limit=Math.min(r.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  const w=stage.width||r.domElement.width,h=stage.height||r.domElement.height;
  const width=options.width??Math.max(1,Math.round((options.height??h)*w/h));
  const height=options.height??Math.max(1,Math.round((options.width??w)*h/w));
  const toneMapping=options.toneMapping??r.toneMapping;
  // Three bypasses its exposure uniform with tone mapping disabled. A
  // caller can still request an explicit multiplier for an exported still.
  const exposure=options.exposure??(toneMapping===NoToneMapping?1:r.toneMappingExposure);
  const lens=options.lens??null;
  // Screen-space effects of a lens (bloom, vignette, grade) need the whole
  // frame in one view, so a lens photo plans one tile with a larger budget.
  // Overlays of a parked lens (eco mode) are screen-space too.
  const whole=lens||options.overlayLens?{tileSize:options.tileSize??limit,bytes:options.bytes??LENS_BYTES}:null;
  return photoPlan({...options,...whole,mode,precision,width,height,
    focus:options.focus??lens?.focus??stage.camera?.focus??10,
    exposure,toneMapping,
    maxTextureSize:Math.min(limit,options.maxTextureSize??limit)})
}

const LENS_BYTES=640*1048576;
// Lend a LensPass to the photo: no shutter or temporal history between the
// jittered views, and the pupil samples replace the lens blur when the photo
// has its own aperture. Returns the function that gives everything back.
// The photo makes its own depth of field and averages its own samples. The lens depth of field and
// film grain stay off unless the caller keeps them, so the picture is not blurred twice or grainy.
// Overlays of the lens draw into the photo unless overlays is false.
function borrowLens(lens,plan,stage,{dof=false,grain=false,overlays=true}={}){
  const linearFinal=lens.standardFinal??lens.photoFinal??null;
  const state={shutter:lens.shutter,aperture:lens.aperture,focus:lens.focus,temporal:!!lens.temporal?.enabled,
    dof:!dof&&!!lens.dof?.enabled,grain:!grain&&!!lens.grain?.enabled,overlays:!overlays&&lens.overlaysVisible===true,
    final:linearFinal?lens.final:null};
  lens.shutter=0;lens.focus=plan.focus;
  if(plan.aperture>0)lens.aperture=0;
  if(state.temporal)lens.temporal.enabled=false;
  if(state.dof)lens.dof.enabled=false;
  if(state.grain)lens.grain.enabled=false;
  if(state.overlays)lens.overlaysVisible=false;
  if(linearFinal)lens.final=linearFinal;
  return ()=>{
    if(state.final)lens.final=state.final;
    lens.shutter=state.shutter;lens.aperture=state.aperture;lens.focus=state.focus;
    if(state.temporal)lens.temporal.enabled=true;
    if(state.dof)lens.dof.enabled=true;
    if(state.grain)lens.grain.enabled=true;
    if(state.overlays)lens.overlaysVisible=true;
    lens.cut?.();
    const d=stage.dimensions;
    if(Number.isInteger(d?.x)&&d.x>0&&Number.isInteger(d?.y)&&d.y>0&&(lens.main?.width!==d.x||lens.main?.height!==d.y))
      lens.resize(d.x,d.y)
  }
}

async function expose(stage,options,sink,mode){
  // An input action can run inside Stage.step or afterDraw. Let that draw
  // finish before borrowing its renderer or pausing the next scheduled frame.
  if(stage?.drawing)await Promise.resolve();
  const start=performance.now(),{render,signal,onProgress}=options;
  const lens=render===undefined?options.lens??null:null;
  const {renderer:r,scene,time=0}=stage;
  if(!r?.isWebGLRenderer||!scene?.isScene||!Number.isFinite(time))throw TypeError('Expected a WebGL Stage');
  if(busy.has(r))throw Error('A photo is already using this renderer');
  if(stage.running&&typeof stage.pause!=='function'&&typeof stage.hold!=='function')
    throw TypeError('A running Stage must support pause or hold');
  if(render!==undefined&&typeof render!=='function'||onProgress!==undefined&&typeof onProgress!=='function')
    throw TypeError('Invalid photo callback');
  if(lens&&(typeof lens.render!=='function'||typeof lens.resize!=='function'))throw TypeError('Expected a LensPass');
  if(options.overlayLens!=null&&typeof options.overlayLens.renderOverlays!=='function')throw TypeError('overlayLens expects a LensPass');
  // Eco mode parks the lens: the photo draws without it, but its overlays still belong in the picture.
  const parked=render===undefined&&!lens&&options.overlays!==false?options.overlayLens??null:null;
  const overlayLens=parked&&parked.overlaysVisible!==false&&parked.overlayCount>0?parked:null;
  for(const key of ['dof','grain','overlays'])if(options[key]!==undefined&&typeof options[key]!=='boolean')throw TypeError(`Photo option ${key} must be a boolean`);
  // A custom display output may encode for the screen. The photo needs linear light.
  const linearFinal=lens?(lens.standardFinal??lens.photoFinal):null;
  if(lens?.output&&!linearFinal)throw TypeError('A photo through the lens needs its standard final pass');
  const gl=r.getContext();
  let lost=false;
  const onLoss=()=>{lost=true};
  function check(){
    if(signal?.aborted)throw signal.reason??new DOMException('Photo canceled','AbortError');
    if(stage.disposed)throw Error('Stage disposed during photo');
    if(lost||stage.lost||gl.isContextLost())throw Error('Graphics context lost during photo')
  }
  check();
  const plan=devicePlan(stage,{...options,lens,overlayLens},mode),lensTone=toneOfLens(r,lens,options.toneMapping);
  if(lens&&plan.tiles!==1)throw RangeError('A photo through the lens must fit one tile. Use a smaller size or a larger byte budget.');
  if(overlayLens&&plan.tiles!==1)throw RangeError('A photo with lens overlays must fit one tile. Use a smaller size, a larger byte budget or overlays: false.');
  const aim=photoCamera(r,stage.camera,plan),restore=snapshot(r,scene);
  const handles=[],own=item=>{handles.push(item);return item};
  // The lens draws its whole chain into the bound pupil target: linear light, graded, before the tone curve.
  // Without output the final image has the size of dimensions.
  const view=lens||overlayLens?{renderer:r,scene,camera:null,time,dimensions:{x:plan.renderWidth,y:plan.renderHeight}}:null;
  let output,release,giveLens=null;
  busy.add(r);
  try{
    if(lens)giveLens=borrowLens(lens,plan,stage,options);
    r.domElement.addEventListener('webglcontextlost',onLoss);
    // Hold independently of menus or user pause changes during a long export.
    if(typeof stage.hold==='function')release=stage.hold();
    else if(!stage.paused&&stage.pause){
      stage.pause(true);
      release=()=>stage.pause(false)
    }
    r.info.autoReset=false;r.info.reset();r.xr.enabled=false;
    const {pupil,integrate}=passes(r,plan,own,lensTone),read=readback(gl,plan,check,own);
    output=mode==='tiles'?{tile:sink}:own(plan.type===JPEG?jpegOutput(plan):pngOutput(plan,sink,check));
    if(output.start)await output.start();
    for(let i=0;i<plan.tiles;i++){
      const tile=tileAt(plan,i);
      for(let sample=0;sample<plan.samples;sample++){
        check();
        const camera=aim(tile,sample);
        r.autoClear=r.autoClearColor=r.autoClearDepth=true;
        r.setRenderTarget(pupil);
        if(render){
          const result=render({renderer:r,scene,camera,target:pupil,tile,sample,time,signal});
          if(result?.then)await result;
          check()
        }else if(lens){
          view.camera=camera;
          lens.render(view);
          r.shadowMap.autoUpdate=false
        }else{
          r.render(scene,camera);
          // Same place as through the lens: linear photo target, before the photo tone curve.
          if(overlayLens){view.camera=camera;overlayLens.renderOverlays(view)}
          // A static scene needs just one ordinary Three shadow update.
          r.shadowMap.autoUpdate=false
        }
        integrate(sample);
        if(onProgress){
          const completed=i*plan.samples+sample+1;
          const result=onProgress({completed,total:plan.renders,progress:completed/plan.renders,tile,sample,time});
          if(result?.then)await result;
          check()
        }
        if((sample+1)%plan.batch===0&&sample+1<plan.samples)await waitGPU(gl,check)
      }
      const data=await read(tile);
      await output.tile({...tile,data});
      check()
    }
    const result=await output.finish?.();
    check();
    return {width:plan.width,height:plan.height,plan,time,elapsedMs:performance.now()-start,
      draws:r.info.render.calls,triangles:r.info.render.triangles,...result}
  }catch(error){
    await output?.abort?.(error);
    throw error
  }finally{
    try{try{restore()}finally{giveLens?.()}}
    finally{
      try{for(let i=handles.length-1;i>=0;i--)handles[i].dispose()}
      finally{
        r.domElement.removeEventListener('webglcontextlost',onLoss);
        busy.delete(r);
        release?.()
      }
    }
  }
}

export function capturePhoto(stage,options={}){
  return expose(stage,options,null,'blob')
}

// A function receives a borrowed top-down RGBA tile. A WritableStream
// receives a complete PNG file including signature and terminal chunk.
export async function writePhoto(stage,sink,options={}){
  if(typeof sink==='function')return expose(stage,options,sink,'tiles');
  if(typeof sink?.getWriter!=='function')throw TypeError('Expected a photo tile callback or WritableStream');
  return expose(stage,options,sink,'stream')
}

/**
 * Compile what a photo draws, so the first photo links no program: the photo passes for each sample
 * count (1, 2 and more than 2 by default), the scene for a render target (eco mode draws it to the
 * screen live), and with a lens its photo variant and overlays. Resolves with the number of programs
 * the renderer gained.
 */
export async function warmPhoto(stage,{lens=null,samples=[1,2,16],type=PNG,precision='auto',toneMapping}={}){
  const r=stage?.renderer;
  if(!r?.isWebGLRenderer||!stage.scene?.isScene||!stage.camera?.isCamera)throw TypeError('Expected a WebGL Stage');
  if(lens!==null&&typeof lens?.warmup!=='function')throw TypeError('Expected a LensPass');
  const counts=Array.isArray(samples)?samples:[samples];
  if(!counts.length)throw RangeError('Expected photo sample counts');
  for(const n of counts)range('samples',n,1,1024,true);
  if(type!==PNG&&type!==JPEG)throw RangeError('Expected image/png or image/jpeg');
  if(!['auto','float','half'].includes(precision))throw RangeError('Invalid photo precision');
  const tone=toneMapping??r.toneMapping;
  if(!Number.isInteger(tone)||!Object.hasOwn(curves,tone))throw RangeError('Unsupported photo tone mapping');
  const float=r.extensions.has('EXT_color_buffer_float')&&r.extensions.has('EXT_float_blend');
  const resolved=precision==='auto'?(float?'float':'half'):precision;
  const before=r.info.programs?.length??0;
  const materials=new Set();
  for(const n of counts){
    const set=photoMaterials(r,{samples:n,precision:resolved,toneMapping:tone,type},toneOfLens(r,lens,toneMapping));
    if(set.add)materials.add(set.add);
    materials.add(set.tone)
  }
  // Every WebGLRenderTarget gives the same program variant, so a 1x1 target stands in for the photo's.
  const target=new WebGLRenderTarget(1,1,{type:HalfFloatType,depthBuffer:true,stencilBuffer:false,
    minFilter:NearestFilter,magFilter:NearestFilter,generateMipmaps:false});
  const geometry=triangle(),mesh=new Mesh(geometry,[...materials]);
  mesh.frustumCulled=false;
  try{
    const jobs=[compileForTarget(r,mesh,new OrthographicCamera(),undefined,target),
      compileForTarget(r,stage.scene,stage.camera,undefined,target)];
    if(lens)jobs.push(lens.warmup(stage,{offscreen:true}));
    await Promise.all(jobs)
  }finally{target.dispose();geometry.dispose()}
  return Math.max(0,(r.info.programs?.length??0)-before)
}
