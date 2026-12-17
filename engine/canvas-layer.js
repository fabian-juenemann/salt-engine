// One cached bitmap at the target's backing size. The painter operates in
// device pixels, regardless of the transform used by moving foreground art.
export class CanvasLayer{
  #paint;#key;#ctx;#limit;#alpha;#valid=false;
  constructor(paint,{bytes=8*1024**2,alpha=true}={}){
    if(typeof paint!=='function')throw TypeError('Expected a canvas painter');
    if(!Number.isSafeInteger(bytes)||bytes<0)throw RangeError('Expected a byte budget');
    this.#paint=paint;this.#limit=bytes;this.#alpha=alpha
  }
  get bytes(){return this.#ctx?this.#ctx.canvas.width*this.#ctx.canvas.height*4:0}
  invalidate(release=false){
    this.#valid=false;this.#key=undefined;
    if(release&&this.#ctx){
      const canvas=this.#ctx.canvas;canvas.width=canvas.height=0;this.#ctx=null
    }
    return this
  }
  draw(target,key,cache=true){
    if(!this.#paint)throw Error('CanvasLayer disposed');
    const {width,height,ownerDocument}=target.canvas;
    const fits=width*height*4<=this.#limit;
    if(!fits||!width||!height)this.invalidate(true);
    if(!width||!height)return false;
    let ctx;
    if(cache&&fits){
      if(!this.#ctx){
        const surface=ownerDocument?.createElement('canvas')??
          (typeof OffscreenCanvas==='function'?new OffscreenCanvas(width,height):null);
        if(surface){
          surface.width=width;surface.height=height;
          this.#ctx=surface.getContext('2d',{alpha:this.#alpha})
        }
      }
      ctx=this.#ctx;
      if(ctx){
        const canvas=ctx.canvas;
        if(canvas.width!==width||canvas.height!==height){
          this.invalidate();canvas.width=width;canvas.height=height
        }
        if(!this.#valid||!Object.is(key,this.#key)){
          this.invalidate();ctx.save();
          try{
            ctx.clearRect(0,0,width,height);this.#paint(ctx,key);
            this.#key=key;this.#valid=true
          }finally{ctx.restore()}
        }
      }
    }
    target.save();
    try{
      target.resetTransform();
      if(ctx)target.drawImage(ctx.canvas,0,0);
      else this.#paint(target,key)
    }finally{target.restore()}
    return !!ctx
  }
  dispose(){this.invalidate(true);this.#paint=null}
}
