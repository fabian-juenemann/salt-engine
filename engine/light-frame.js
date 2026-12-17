const scratches = new WeakMap();
const hooks = new WeakMap();

function positiveInt(value, name) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1024) {
    throw new RangeError(`Expected ${name} between 1 and 1024`);
  }
  return Math.floor(value);
}

function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  if (typeof DOMException === 'function') {
    return new DOMException('Light frame capture aborted', 'AbortError');
  }
  const err = new Error('Light frame capture aborted');
  err.name = 'AbortError';
  return err;
}

function resolveSource(stage) {
  const source = stage?.renderer?.domElement;
  if (!source) throw new TypeError('Expected stage with renderer.domElement');
  if (stage.disposed) throw new Error('Stage is disposed');
  const gl = typeof stage.renderer.getContext === 'function' ? stage.renderer.getContext() : null;
  if (stage.lost || gl?.isContextLost?.()) throw new Error('WebGL context is lost');
  const bufW = gl?.drawingBufferWidth;
  const bufH = gl?.drawingBufferHeight;
  const width = typeof bufW === 'number' ? Math.min(source.width, bufW) : source.width;
  const height = typeof bufH === 'number' ? Math.min(source.height, bufH) : source.height;
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0)) {
    throw new RangeError('Source canvas has zero area');
  }
  return { source, width, height };
}

function fitAspect(srcW, srcH, maxW, maxH) {
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  return {
    width: Math.max(1, Math.min(maxW, Math.round(srcW * scale))),
    height: Math.max(1, Math.min(maxH, Math.round(srcH * scale))),
  };
}

function makeScratch(width, height) {
  const opts = { alpha: true, willReadFrequently: true, colorSpace: 'srgb' };
  const open = canvas => (
    canvas.getContext('2d', opts)
    || canvas.getContext('2d', { willReadFrequently: true })
    || canvas.getContext('2d')
  );
  if (typeof OffscreenCanvas === 'function') {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = open(canvas);
      if (ctx) return { canvas, ctx };
    } catch {}
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = open(canvas);
    if (ctx) return { canvas, ctx };
  }
  throw new Error('2D canvas context unavailable');
}

function getScratch(stage, width, height) {
  let entry = scratches.get(stage);
  if (!entry) {
    entry = makeScratch(width, height);
    scratches.set(stage, entry);
  } else if (entry.canvas.width !== width || entry.canvas.height !== height) {
    entry.canvas.width = width;
    entry.canvas.height = height;
  }
  return entry;
}

export function releaseLightScratch(stage) {
  const entry = scratches.get(stage);
  if (!entry) return;
  scratches.delete(stage);
  entry.canvas.width = 0;
  entry.canvas.height = 0;
}

// Synchronous one-shot read of post-tonemap sRGB pixels from the WebGL canvas.
// Call inside stage.afterDraw when preserveDrawingBuffer is false.
export function readLightFrame(stage, { width = 192, height = 108 } = {}) {
  const maxW = positiveInt(width, 'width');
  const maxH = positiveInt(height, 'height');
  const src = resolveSource(stage);
  const dst = fitAspect(src.width, src.height, maxW, maxH);
  const { ctx } = getScratch(stage, dst.width, dst.height);
  try {
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'medium';
    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src.source, 0, 0, dst.width, dst.height);
    const image = ctx.getImageData(0, 0, dst.width, dst.height);
    if (!(image?.data instanceof Uint8ClampedArray) || image.data.length !== dst.width * dst.height * 4) {
      throw new Error('Unexpected pixel buffer size');
    }
    return { rgba: image.data, width: dst.width, height: dst.height };
  } catch (err) {
    // Evict scratch on failure (such as tainted SecurityError) so later reads stay clean.
    releaseLightScratch(stage);
    throw err;
  }
}

// Read the next completed frame exactly once. No permanent draw hook and
// no new animation loop. A paused or stopped stage is redrawn at dt=0.
export async function captureNextLight(stage,{width=192,height=108,signal,timeout=4000}={}){
  if(signal?.aborted)throw abortError(signal);
  if(!Number.isFinite(timeout)||timeout<1||timeout>30000)throw RangeError('Bad capture timeout');
  positiveInt(width,'width');positiveInt(height,'height');resolveSource(stage);
  if(hooks.has(stage))throw Error('Stage already has a pending light capture');
  return new Promise((resolve,reject)=>{
    const base=stage.afterDraw;
    let timer;
    function cleanup(){
      clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      if(stage.afterDraw===capture)stage.afterDraw=base;
      if(hooks.get(stage)===fail)hooks.delete(stage)
    }
    function fail(e){cleanup();reject(e)}
    function cancel(){fail(abortError(signal))}
    function capture(...args){
      if(hooks.get(stage)!==fail)return base?.apply(this,args);
      cleanup();
      try{resolve(readLightFrame(stage,{width,height}))}catch(e){reject(e)}
      return base?.apply(this,args)
    }
    signal?.addEventListener('abort',cancel,{once:true});
    timer=setTimeout(()=>fail(Error('No light frame before timeout')),timeout);
    hooks.set(stage,fail);
    try{
      stage.afterDraw=capture;
      if(!stage.running||stage.paused){
        if(stage.drawing)throw Error('Do not re-enter Stage.draw');
        stage.draw(0)
      }else stage.request?.(1)
    }catch(e){fail(e)}
  })
}

export function disposeLightFrame(stage){
  hooks.get(stage)?.(Error('Light frame capture disposed'));
  releaseLightScratch(stage)
}
