import {clamp} from './math.js';
import {
  UnsignedByteType,ByteType,HalfFloatType,FloatType,UnsignedInt101111Type,UnsignedIntType,UnsignedInt248Type,
  UnsignedShortType,ShortType,IntType,UnsignedShort4444Type,UnsignedShort5551Type,
  RGBAFormat,RGBFormat,RGFormat,RedFormat,RGBAIntegerFormat,RGIntegerFormat,RedIntegerFormat,DepthFormat,DepthStencilFormat,
  NearestFilter,LinearFilter
} from 'three';

/** Fragment texture units of the strict photoreal30 policy and of the hardware (WebGL 2 minimum). */
export const STRICT_UNIT_CAP=14,HARD_UNIT_LIMIT=16;
/** Video memory cap of the photoreal30 frame contract, MiB. */
export const VRAM_CAP_MIB=1024;

// A healthy paced sequence can legitimately alternate between two lengths.
// Judge lateness by actual consecutive intervals across the batch.
// Swap duration only informs how little work would fit before the next miss.
function slot(ms,v){
  const ratio=ms/v,whole=Math.floor(ratio);
  if(!whole||Math.abs(ratio-Math.round(ratio))<.12)return ms;
  return whole*v
}
function quantized(frame,v){
  const n=frame/v;
  return n>1.5&&Math.abs(n-Math.round(n))<.12
}
function graphics(gpu,cpu,fit,frame=0,v=1){
  // If the CPU alone needs the late swap, reducing pixels cannot win it.
  // Near the target we need timing evidence, or a full window consistent
  // with a missed display boundary while CPU work still fits.
  if(gpu)return cpu<=fit+.5&&gpu>Math.max(fit*.82,cpu+.5);
  return cpu<fit*.9||cpu<fit-.15&&(quantized(frame,v)||frame-cpu>fit*.12)
}
function tolerance(ms){return ms+Math.min(2/3,ms*.04)}
function stall(ms,v){return Math.max(1.65*ms,ms+v+3)}
function usefulSlot(m,v,frame,gpu){
  const target=slot(m,v);
  if(!gpu||frame<=tolerance(m)||frame<=gpu+.5)return target;
  // A loaded rAF stream can itself look like a slow display. For a cost
  // between two presentation boundaries, infer the largest possible count
  // of elapsed swaps before the previous one would already fit the work.
  const swaps=Math.floor(frame/(frame-gpu-.5));
  return swaps>=2?Math.min(target,frame*(1-1/swaps)):target
}
function rounded(value){return Math.floor(value*100+1e-8)/100}

export class ResolutionBudget{
  #time;#peak;#runnerUp;#cost;#cpuPeak;#gpu;#gpuPeak;#queries;#vsync;#late;
  #run;#low;#high;#lowGpu;#readings;#marginal;
  #from;#before;#beforeGpu;#drain;#flat;#flatGpu;#misses;#origin;
  #good;#up;#failed;#failedGpu;#gap;#latest;#tentative;#trial;#opening;
  #windows;#signed;#highest;#second;#least;#outliers;#overCpu;#ringCut;
  constructor({target=30,minScale=.62,maxScale=1,scale=maxScale}={}){
    this.min=clamp(minScale,.25,2);this.max=clamp(maxScale,this.min,2);this.ms=1000/clamp(target,10,240);
    this.scale=clamp(scale,this.min,this.max);this.clear(true)
  }
  #window(){
    this.samples=this.#time=this.#peak=this.#runnerUp=this.#cost=this.#cpuPeak=0;
    this.#gpu=this.#gpuPeak=this.#queries=this.#vsync=this.#late=0
  }
  #reset(){
    this.#windows=this.#signed=this.#highest=this.#second=this.#least=this.#outliers=this.#overCpu=0;
    this.#window()
  }
  clear(reset=false){
    this.#reset();
    this.#run=this.#marginal=this.#readings=this.#good=this.#drain=this.#from=this.#misses=0;
    this.#low=this.#lowGpu=Infinity;this.#up=this.max;this.#ringCut=false;
    this.#gap=this.#latest=this.#tentative=this.#trial=this.#opening=0;
    if(reset){
      this.ceiling=this.max;this.recovery=3;
      this.#failed=this.#failedGpu=this.#flat=this.#flatGpu=0
    }
  }
  #resize(value,frame,gpu,probe=true){
    const old=this.scale;
    this.scale=clamp(value,this.min,this.max);
    if(this.scale!==old){
      this.#from=probe?old:0;this.#before=frame;this.#beforeGpu=gpu;this.#ringCut=false;
      // The Stage invalidates old timer epochs. Ignore the first swaps too,
      // as they can still reflect queued frames and attachment creation.
      this.#drain=this.scale<old?8:4;this.#latest=0
    }
    this.#reset();this.#run=this.#marginal=this.#good=this.#tentative=this.#trial=this.#opening=0;this.#up=this.max;
    return this.scale
  }
  #lower(frame,gpu,v,fit,from){
    // Afterlight WebXR autoResolution, MIT, Fabio de Albuquerque Dela Antonio
    // (see NOTICE.txt). Convert a desired area ratio to an axis multiplier.
    // Unknown GPU cost is bracketed by adjacent swaps on quantized displays.
    const s=this.scale,snapped=quantized(frame,v);
    const cost=gpu||frame-(snapped?v*.3:0);
    let fixed=gpu*.12;
    if(from>s&&gpu&&this.#beforeGpu>gpu){
      // A second observation separates scale-independent and pixel work.
      const area=s*s/(from*from);
      fixed=clamp((gpu-this.#beforeGpu*area)/(1-area),0,.6*gpu)
    }
    // A previous no-timer cut may still land on the same display swap.
    // Use one wide step to learn whether pixel cost can cross that boundary.
    const floor=gpu||from>s ? .72 : .75;
    const uncertain=this.#misses&&(!gpu||!this.#beforeGpu);
    const ratio=uncertain?floor*floor:clamp((.94*fit-fixed)/(cost-fixed),floor*floor,.96*.96);
    return this.#resize(rounded(s*Math.sqrt(ratio)),frame,gpu)
  }
  #reject(from,frame,gpu){
    // Roll a failed quality probe back to the last good size.
    this.ceiling=from;this.#failed=this.#before;this.#failedGpu=this.#beforeGpu;
    this.recovery=Math.min(24,this.recovery*2);
    return this.#resize(from,frame,gpu,false)
  }
  #recover(frame,gpu,fit,elapsed){
    const s=this.scale;
    if(s>=this.max)return s;
    if(this.ceiling<this.max){
      // A scene change can be observed through either channel. Do not retry
      // an unchanged failed presentation rate just because time has passed.
      // Compare at the same pixel count before reopening a rejected size.
      const area=s*s/(this.ceiling*this.ceiling);
      const room=gpu?gpu<area*(this.#failedGpu ? .8*this.#failedGpu : fit*.62):frame<area*this.#failed*.8;
      this.#opening=room?this.#opening+elapsed:0;
      if(this.#opening>=1200){this.ceiling=this.max;this.recovery=3}
      else if(s>=this.ceiling)return s
    }
    const limit=this.ceiling;
    const offer=gpu?s*Math.sqrt(.86*fit/gpu):frame<=tolerance(this.ms)?limit:s;
    if(offer<s+.035&&offer<limit){
      this.#good=this.#tentative=0;this.#up=this.max;
      return s
    }
    // A fast, inexpensive scene can go straight back to full quality. When
    // only a capped presentation interval is available, wait longer before
    // trying a size. A failed trial locks to the proven scale until the
    // measured conditions change, even if GPU timers have become unavailable.
    this.#up=Math.min(offer,this.#up);
    this.#good+=elapsed;
    if(gpu?offer>=limit:frame<this.ms*.72)this.#tentative+=elapsed;
    else this.#tentative=0;
    if(this.#tentative>=this.recovery*400)return this.#resize(limit,frame,gpu);
    if(this.#good<this.recovery*1200)return s;
    return this.#resize(this.#up>=limit?limit:rounded(this.#up),frame,gpu)
  }
  #decide(frame,gpu,cpu,v,elapsed,misses,spike){
    const m=this.ms,fit=usefulSlot(m,v,frame,gpu),from=this.#from,s=this.scale;
    // A regular missed swap can be the trimmed peak in every short batch.
    // Account for two arbitrary stalls by replacing them with the shortest
    // observed interval. This keeps the credit from short swaps on paced
    // non-divisor refresh rates, even if a stall coincides with a short swap.
    let accumulated=false;
    const isolated=this.#outliers>0&&this.#outliers<=2;
    if(++this.#windows===4){
      // After removing two peaks, one or two outliers still need a full
      // frame of remaining debt. CPU timings can be one swap out of phase.
      const debt=this.#signed-this.#highest-this.#second+2*this.#least;
      accumulated=isolated?this.#overCpu<=2&&debt>=m:debt>=.25*m;
      this.#windows=this.#signed=this.#highest=this.#second=this.#least=this.#outliers=this.#overCpu=0
    }
    const late=accumulated||!(spike&&isolated)&&misses>=3&&frame>tolerance(m);
    const probe=from>0&&from<s;
    const recurring=accumulated&&cpu<fit-.15&&frame<=tolerance(m)&&(!gpu||gpu>Math.max(fit*.82,cpu+.15));
    const pressure=late&&(graphics(gpu,cpu,fit,frame,v)||probe&&frame>this.#before*1.1||recurring);
    // When two swaps hide the display rate, the CPU may already need the
    // second one by itself. A no-gain probe can then restore all pixels.
    const cpuNear=cpu>Math.min(fit*.9,frame*.49);
    // A timerless promotion must survive more than a single 32-frame batch.
    if(probe)this.#trial+=elapsed;
    if(!probe||!this.#windows&&(this.#beforeGpu||this.#trial>=3200))this.#from=0;
    if(!pressure){
      if(late&&from>s&&gpu<cpu&&frame>=.965*this.#before&&cpuNear){
        const prior=this.#misses?this.#origin:from;
        this.#flat=frame;this.#flatGpu=this.#beforeGpu;this.#misses=0;
        return this.#resize(prior,frame,gpu,false)
      }
      if(frame<=tolerance(m))this.#flat=this.#flatGpu=0;
      this.#misses=this.#marginal=0;
      if(late&&cpu<fit&&gpu>fit*.5){
        this.#good=this.#tentative=this.#opening=0;this.#up=this.max;
        return s
      }
      return this.#recover(frame,gpu,fit,elapsed)
    }
    this.#good=this.#tentative=this.#opening=0;this.#up=this.max;
    if(!accumulated&&frame<m*1.18&&++this.#marginal<2&&!from)return s;
    if(probe)return this.#reject(from,frame,gpu);
    if(this.#flat){
      const relative=gpu&&this.#flatGpu?gpu/this.#flatGpu:frame/this.#flat;
      if(relative>.8&&relative<1.2)return s;
      this.#flat=this.#flatGpu=0
    }
    if(from>s){
      const frac=1-s*s/(from*from);
      const measured=gpu>0&&this.#beforeGpu>0;
      const ratio=measured?gpu/this.#beforeGpu:frame/this.#before;
      if(ratio>1-(measured ? .12*frac : .035)&&ratio<1.2){
        // No detectable gain. Without timers a drop can remain on the same
        // swap. After one more test, keep the first size that did as well.
        if(!this.#misses)this.#origin=from;
        if(measured||++this.#misses>=2||s===this.min){
          this.#flat=frame;this.#flatGpu=gpu;this.#misses=0;
          const previous=cpuNear?this.#origin:from;
          return measured?s:this.#resize(previous,frame,gpu,false)
        }
      }else this.#misses=0
    }
    // An ambiguous pattern alone warrants a single size trial. When the
    // short batches still look healthy, avoid walking down to the floor.
    const ambiguous=isolated&&accumulated&&frame<=tolerance(m);
    if(ambiguous&&this.#ringCut)return s;
    const next=s>this.min?this.#lower(frame,gpu,v,fit,from):s;
    this.#ringCut=ambiguous;
    return next
  }
  sample(frame,gpu=0,cpu=0,refresh=1000/60){
    if(frame>1000)this.clear();
    if(!(frame>=1&&frame<=1000)||this.min===this.max)return this.scale;
    if(this.#drain){this.#drain--;return this.scale}
    const m=this.ms,v=Number.isFinite(refresh)?clamp(refresh,3,50):1000/60;
    if(!(gpu>0&&gpu<5000))gpu=0;
    if(!(cpu>=0&&Number.isFinite(cpu)))cpu=0;
    const dt=Math.min(frame,3*m);
    if(gpu){this.#latest=gpu;this.#gap=0}else if(++this.#gap>3)this.#latest=0;
    // Three consecutive expensive frames can bypass a full window. The
    // least expensive sample drives the cut so a single spike cannot.
    const rapid=dt>1.3*m&&dt>Math.ceil(m/v-.02)*v+Math.min(4,v*.25);
    if(rapid&&this.#from<this.scale&&!this.#flat&&this.scale>this.min&&graphics(this.#latest,cpu,slot(m,v))){
      if(!this.#run){this.#low=this.#lowGpu=Infinity;this.#high=this.#readings=0}
      this.#low=Math.min(this.#low,dt);this.#high=Math.max(this.#high,dt);
      if(gpu){this.#lowGpu=Math.min(this.#lowGpu,gpu);this.#readings++}
      // Without a GPU signal, a pair of stalls can coincide with a long
      // but legitimate paced interval. Confirm a fourth sample if uneven.
      const uneven=!this.#readings&&this.#high>this.#low*1.5;
      if(++this.#run>=(uneven?4:3)){
        const measured=this.#readings>=2||this.#lowGpu<=this.#low*1.25&&this.#lowGpu>=m*.95;
        if(this.#from)return this.#reject(this.#from,this.#low,measured?this.#lowGpu:0);
        return this.#lower(this.#low,measured?this.#lowGpu:0,v,slot(m,v),0)
      }
    }else this.#run=0;
    if(cpu>slot(m,v))this.#overCpu++;
    const excess=Math.min(dt-m,.25*m);
    this.#signed+=excess;this.#least=Math.min(this.#least,excess);
    if(excess>this.#highest){this.#second=this.#highest;this.#highest=excess}
    else if(excess>this.#second)this.#second=excess;
    if(dt>tolerance(m))this.#late++;
    if(dt>stall(m,v))this.#outliers++;
    this.#time+=dt;this.#vsync+=v;
    if(dt>this.#peak){this.#runnerUp=this.#peak;this.#peak=dt}
    else if(dt>this.#runnerUp)this.#runnerUp=dt;
    this.#cost+=cpu;this.#cpuPeak=Math.max(this.#cpuPeak,cpu);
    if(gpu){this.#queries++;this.#gpu+=gpu;this.#gpuPeak=Math.max(this.#gpuPeak,gpu)}
    if(++this.samples<8)return this.scale;
    // Ignore up to two long intervals and one peak per timer. CPU time
    // belongs to this submission, GPU times may refer to an older frame.
    const f=(this.#time-this.#peak-this.#runnerUp)/6,c=(this.#cost-this.#cpuPeak)/7;
    const g=this.#queries>1?(this.#gpu-this.#gpuPeak)/(this.#queries-1):this.#gpu;
    const vs=this.#vsync/8,misses=this.#late,spike=this.#peak>stall(m,vs);
    this.#window();
    return this.#decide(f,g,c,vs,f*8,misses,spike)
  }
}

// Bytes per texel of an uncompressed format and type. RGB storage is padded to
// four channels on every desktop driver, so it counts like RGBA.
const CHANNELS={[RGBAFormat]:4,[RGBFormat]:4,[RGFormat]:2,[RedFormat]:1,[RGBAIntegerFormat]:4,[RGIntegerFormat]:2,[RedIntegerFormat]:1};
function texelBytes(format,type){
  if(type===UnsignedInt101111Type||type===UnsignedShort4444Type||type===UnsignedShort5551Type)
    return type===UnsignedInt101111Type?4:2;
  if(format===DepthFormat||format===DepthStencilFormat)
    return type===UnsignedShortType?2:type===FloatType?(format===DepthStencilFormat?8:4):4;
  const n=CHANNELS[format]??4;
  const size=type===HalfFloatType||type===ShortType||type===UnsignedShortType?2:
    type===FloatType||type===IntType||type===UnsignedIntType||type===UnsignedInt248Type?4:
    type===UnsignedByteType||type===ByteType?1:1;
  return n*size
}
const MIB=1048576;
const chain=(texture)=>texture?.generateMipmaps&&texture.minFilter!==NearestFilter&&texture.minFilter!==LinearFilter?4/3:1;
function imageSize(texture){
  const i=texture?.image;
  if(!i)return [0,0,1];
  return [i.width??i.videoWidth??0,i.height??i.videoHeight??0,i.depth??1]
}
// Mip data of one compressed level list, in bytes.
function mipBytes(list){
  let sum=0;
  if(list)for(const level of list)sum+=level?.data?.byteLength??0;
  return sum
}
// Size of one cube face: an image, a canvas, a { width, height } record or a DataTexture.
function faceSize(face){
  const i=face?.isTexture?face.image:face;
  return [i?.width??i?.videoWidth??0,i?.height??i?.videoHeight??0]
}
/** Image storage of a texture in bytes. Compressed textures count their mip data, cube textures all six faces. */
export function textureBytes(texture){
  if(!texture?.isTexture)return 0;
  if(texture.isCubeTexture&&Array.isArray(texture.image)){
    // CubeTexture: six images or DataTextures. CompressedCubeTexture: six compressed faces with mip data.
    const compressed=!!(texture.isCompressedTexture||texture.image[0]?.isCompressedTexture);
    let sum=0;
    for(let k=0;k<6;k++){
      const face=texture.image[k];
      if(!face)continue;
      const data=mipBytes(face.mipmaps);
      if(data){sum+=data;continue}
      const [w,h]=faceSize(face);
      sum+=compressed?w*h:w*h*texelBytes(texture.format,texture.type)*chain(texture)
    }
    return Math.round(sum)
  }
  if(texture.isCompressedTexture||texture.isCompressedArrayTexture){
    let sum=0;
    for(const level of texture.mipmaps??[])sum+=level?.data?.byteLength??0;
    if(!sum){const [w,h,d]=imageSize(texture);sum=w*h*d}
    return sum
  }
  const [w,h,d]=imageSize(texture),texel=texelBytes(texture.format,texture.type);
  // Stored mip levels (an uncompressed KTX2 DataTexture): Three uploads every listed level.
  const levels=texture.mipmaps;
  if(levels?.length&&!texture.isCubeTexture){
    let sum=0;
    for(const level of levels)sum+=level?.data?.byteLength??(level?.width??0)*(level?.height??0)*(level?.depth??1)*texel;
    return Math.round(sum)
  }
  const faces=texture.isCubeTexture?6:1;
  return Math.round(w*h*d*faces*texel*chain(texture))
}
/**
 * Storage of a render target: every color attachment with its mip chain, depth, and under MSAA the
 * multisampled color and depth renderbuffers (samples texels each) next to the resolved images.
 * As in Three r187: only 2D targets get multisampled renderbuffers, samples are clamped to the
 * renderer's maxSamples, and WEBGL_multisampled_render_to_texture needs none. Pass the renderer
 * for the clamp and the extension; without it the samples count as asked.
 */
export function targetBytes(target,renderer=null){
  if(!target?.isRenderTarget&&!target?.isWebGLRenderTarget)return 0;
  const w=target.width,h=target.height,d=target.depth??1,faces=target.isWebGLCubeRenderTarget?6:1;
  let samples=Math.max(0,target.samples|0);
  const cap=renderer?.capabilities?.maxSamples;
  if(cap>=0)samples=Math.min(samples,cap);
  const rtt=renderer?.extensions?.has?.('WEBGL_multisampled_render_to_texture')===true;
  const msaa=faces===1&&!rtt?samples:0;
  let sum=0;
  for(const t of target.textures??[target.texture])
    sum+=w*h*d*faces*texelBytes(t.format,t.type)*(chain(t)+msaa);
  // Three keeps a resolved depth next to the multisampled renderbuffer: samples + 1 copies.
  if(target.depthTexture){
    // A depth texture shared by several targets belongs to its owner only; the multisampled
    // renderbuffer belongs to each target.
    // A cube depth texture holds six faces.
    const t=target.depthTexture,owner=t.renderTarget===target||!t.renderTarget;
    sum+=w*h*texelBytes(t.format,t.type)*((owner?faces:0)+msaa)
  // A cube target gets one depth renderbuffer per face.
  }else if(target.depthBuffer)sum+=w*h*4*faces*(1+msaa);
  return Math.round(sum)
}
/** Buffer storage of a geometry: every attribute and the index, interleaved buffers once. */
export function geometryBytes(geometry){
  if(!geometry?.isBufferGeometry)return 0;
  const seen=new Set();let sum=0;
  const count=a=>{
    const array=a?.isInterleavedBufferAttribute?a.data.array:a?.array;
    if(array&&!seen.has(array)){seen.add(array);sum+=array.byteLength}
  };
  for(const name in geometry.attributes)count(geometry.attributes[name]);
  for(const name in geometry.morphAttributes)for(const a of geometry.morphAttributes[name])count(a);
  count(geometry.index);
  return sum
}

/**
 * A video memory ledger for render targets, geometries and textures. KTX2
 * (compressed) and uncompressed textures are counted apart. Totals in MiB
 * are checked against a cap, 1024 MiB by default.
 */
export class VramLedger{
  constructor({capMiB=VRAM_CAP_MIB}={}){
    if(!(capMiB>0))throw RangeError('Bad VRAM cap');
    this.capMiB=capMiB;this.items=new Map()
  }
  _put(kind,item,bytes,label){
    if(item==null)throw TypeError('VramLedger needs an item');
    this.items.set(item,{kind,bytes:Math.max(0,Math.round(bytes)),label:label??item.name??kind});
    return this
  }
  addTarget(target,label){return this._put('target',target,targetBytes(target),label)}
  addGeometry(geometry,label){return this._put('geometry',geometry,geometryBytes(geometry),label)}
  addTexture(texture,label){
    const compressed=!!(texture?.isCompressedTexture||texture?.isCompressedArrayTexture);
    return this._put(compressed?'compressed':'texture',texture,textureBytes(texture),label)
  }
  /** Any other allocation, for example a raw buffer, in bytes. */
  addBytes(key,bytes,label,kind='other'){return this._put(kind,key,bytes,label)}
  remove(item){return this.items.delete(item)}
  clear(){this.items.clear();return this}
  /** Add every geometry and material texture under a root, plus background and environment. */
  scan(root){
    const add=t=>{if(t?.isTexture&&!this.items.has(t)&&!t.isRenderTargetTexture)this.addTexture(t)};
    root?.traverse?.(o=>{
      if(o.geometry&&!this.items.has(o.geometry))this.addGeometry(o.geometry);
      for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[]){
        for(const key in m){const v=m[key];if(v?.isTexture)add(v)}
        for(const key in m.uniforms??{}){const v=m.uniforms[key]?.value;if(v?.isTexture)add(v)}
      }
    });
    add(root?.background);add(root?.environment);
    return this
  }
  get totalBytes(){let sum=0;for(const v of this.items.values())sum+=v.bytes;return sum}
  get totalMiB(){return this.totalBytes/MIB}
  get over(){return this.totalMiB>this.capMiB}
  report(){
    const kinds={target:[0,0],geometry:[0,0],compressed:[0,0],texture:[0,0],other:[0,0]};
    for(const v of this.items.values()){const k=kinds[v.kind]??kinds.other;k[0]++;k[1]+=v.bytes}
    const part=([count,bytes])=>({count,MiB:Math.round(bytes/MIB*100)/100});
    const total=this.totalMiB;
    return {totalMiB:Math.round(total*100)/100,capMiB:this.capMiB,headroomMiB:Math.round((this.capMiB-total)*100)/100,over:total>this.capMiB,
      targets:part(kinds.target),geometries:part(kinds.geometry),
      textures:{compressed:part(kinds.compressed),uncompressed:part(kinds.texture)},other:part(kinds.other)}
  }
  /** Throw when the total exceeds the cap. */
  assert(){
    if(this.over)throw Error(`VRAM ledger: ${Math.round(this.totalMiB)} MiB exceeds the cap of ${this.capMiB} MiB`);
    return this
  }
}
