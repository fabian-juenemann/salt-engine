import {Box2,DataTexture,LinearFilter,LinearMipmapLinearFilter,RedFormat,RGFormat,RGBAFormat,RepeatWrapping} from 'three';

const unit=x=>Math.max(0,Math.min(1,x));
const size=n=>Number.isSafeInteger(n)&&n>0;
const area=b=>(b.max.x-b.min.x)*(b.max.y-b.min.y);
const positive=n=>Number.isFinite(n)&&n>0;
const paint=v=>typeof v==='function'||(v>=0&&v<=1&&Number.isFinite(v));
const byte=(ink,a,t)=>typeof ink==='function'?
  Math.round(Math.max(0,Math.min(255,ink(a,t)))):Math.round(255*ink*a);

// Capsules use chart coordinates and deltas. Ellipses arrive in texels with
// radii in dx and dy. Keep the row coordinate unwrapped for the kernel.
function raster(m,x,y,dx,dy,ink,r=0,norm=0){
  const {width:w,height:h,channels:c,data,_sx:sx,_sy:sy}=m;
  const x0=r?(x+Math.min(0,dx)-r)*sx:x-dx,x1=r?(x+Math.max(0,dx)+r)*sx:x+dx;
  const y0=r?(y+Math.min(0,dy)-r)*sy:y-dy,y1=r?(y+Math.max(0,dy)+r)*sy:y+dy;
  const left=Math.max(0,Math.floor(x0)),right=Math.min(w-1,Math.ceil(x1));
  if(right<left)return;
  const first=Math.max(m.wrapY?-Infinity:0,Math.floor(y0));
  const last=Math.min(m.wrapY?Infinity:h-1,Math.ceil(y1));
  if(m.wrapY&&(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)))throw RangeError('Invalid wrapped extent');
  for(let j=first;j<=last;j++){
    const row=m.wrapY?(j%h+h)%h:j,base=row*w;
    const b=r?(j+.5)/sy-y:(j-y)/dy;
    let lo=w,hi=-1;
    for(let i=left;i<=right;i++){
      let a,t=0,coverage;
      if(r){
        a=(i+.5)/sx-x;t=unit((a*dx+b*dy)*norm);
        const u=a-dx*t,v=b-dy*t;
        coverage=1-(u*u+v*v)/(r*r)
      }else{
        a=(i-x)/dx;coverage=1-a*a-b*b
      }
      if(!(coverage>0))continue;
      const k=(i+base)*c,value=byte(ink,coverage,t);
      if(value>data[k]){data[k]=value;lo=Math.min(lo,i);hi=i}
    }
    if(hi>=lo)m._row(row,lo,hi)
  }
}

/** A CPU-painted mask over a strip of terrain, a cylindrical chart or a plane. */
export class StripMask{
  constructor({width,height,maxTexture=2048,channels=1,spanX,spanY,wrapY=false,mipmaps=false,partial=false,name=''}={}){
    if(!size(width)||!size(height)||!size(maxTexture)||![1,2,4].includes(channels))
      throw RangeError('Expected positive texture dimensions and 1, 2 or 4 channels');
    const w=Math.min(width,maxTexture),h=Math.min(height,maxTexture);
    if(spanX===undefined)spanX=w;
    if(spanY===undefined)spanY=h;
    if(!positive(spanX)||!positive(spanY)||!positive(w/spanX)||!positive(h/spanY))
      throw RangeError('Expected positive finite mask spans');
    if(typeof wrapY!=='boolean'||typeof mipmaps!=='boolean'||typeof partial!=='boolean'||typeof name!=='string')
      throw TypeError('Expected boolean mask options and a texture name');
    this.width=w;this.height=h;this.channels=channels;this.wrapY=wrapY;
    this._sx=w/spanX;this._sy=h/spanY;this._period=spanY;
    const data=this.data=new Uint8Array(w*h*channels);
    const t=this.texture=new DataTexture(data,w,h,channels===4?RGBAFormat:channels===2?RGFormat:RedFormat);
    t.name=name;t.magFilter=LinearFilter;t.minFilter=mipmaps?LinearMipmapLinearFilter:LinearFilter;
    t.generateMipmaps=mipmaps;
    if(wrapY)t.wrapT=RepeatWrapping;
    this.disposed=false;
    if(partial){
      // Keep this view CPU-only. It shares the bytes, but not the destination
      // texture's GPU allocation. Three can upload an R8 rectangle this way.
      this._source=new DataTexture(data,w,h,t.format);
      this._bands=Array.from({length:4},()=>new Box2())
    }
    t.onUpdate=()=>{this._full=false};
    this.invalidate()
  }
  // Avoid combining far-apart left and right marks into a wide strip. When
  // all four rectangles are busy, enlarge the one adding the fewest texels.
  _row(row,lo,hi){
    if(this._full)return;
    if(!this._source){this.invalidate();return}
    let best=Infinity,box;
    for(let i=0;i<this._count;i++){
      const b=this._bands[i],a=b.min,c=b.max;
      const w=Math.max(c.x,hi+1)-Math.min(a.x,lo),h=Math.max(c.y,row+1)-Math.min(a.y,row);
      const cost=w*h-area(b);
      if(cost<best){box=b;best=cost}
    }
    let spare;
    if(best>2*(hi-lo+1)){
      if(this._count<this._bands.length)spare=this._bands[this._count++];
      else{
        // A new stroke can be far from four old ones, especially at a seam.
        // Merge a cheaper existing pair first and reuse its spare rectangle.
        let target;
        for(let i=1;i<this._count;i++)for(let j=0;j<i;j++){
          const a=this._bands[i],b=this._bands[j];
          const w=Math.max(a.max.x,b.max.x)-Math.min(a.min.x,b.min.x);
          const h=Math.max(a.max.y,b.max.y)-Math.min(a.min.y,b.min.y);
          const cost=w*h-area(a)-area(b);
          if(cost<best){best=cost;target=a;spare=b}
        }
        if(target)target.union(spare)
      }
    }
    if(spare){
      box=spare;
      box.min.set(lo,row);box.max.set(hi+1,row+1)
    }else{
      box.min.x=Math.min(box.min.x,lo);box.min.y=Math.min(box.min.y,row);
      box.max.x=Math.max(box.max.x,hi+1);box.max.y=Math.max(box.max.y,row+1)
    }
  }
  flush(renderer){
    if(!this._count)return 0;
    const t=this.texture,auto=t.mipmapsAutoUpdate;
    let bytes=0;
    try{
      for(let i=0;i<this._count;i++){
        const box=this._bands[i];
        if(t.generateMipmaps)t.mipmapsAutoUpdate=auto&&i===this._count-1;
        renderer.copyTextureToTexture(this._source,t,box,box.min);
        bytes+=area(box)*this.channels
      }
      this._count=0;
      return bytes
    }finally{t.mipmapsAutoUpdate=auto}
  }
  invalidate(){
    if(this.disposed)return;
    this._count=0;
    if(!this._full){this.texture.needsUpdate=true;this._full=true}
  }
  clear(channel){
    if(this.disposed)return;
    if(channel===undefined)this.data.fill(0);
    else{
      if(!Number.isInteger(channel)||channel<0||channel>=this.channels)throw RangeError('Invalid mask channel');
      for(let i=channel;i<this.data.length;i+=this.channels)this.data[i]=0
    }
    this.invalidate()
  }
  capsule(x,y,dx,dy,radius,ink=1,minLengthSquared=.0001){
    if(this.disposed)return;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(dx)||!Number.isFinite(dy)||
      !positive(radius)||!positive(minLengthSquared)||!paint(ink))
      throw RangeError('Expected finite mask segment, positive radius and valid ink');
    const norm=1/Math.max(minLengthSquared,dx*dx+dy*dy);
    if(this.wrapY){
      if(Math.abs(dy)>this._period||radius>this._period)throw RangeError('Stamp exceeds the wrap period');
      y%=this._period
    }
    raster(this,x,y,dx,dy,ink,radius,norm)
  }
  ellipse(x,y,rx,ry,ink=1){
    if(this.disposed)return;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!positive(rx)||!positive(ry)||!paint(ink))
      throw RangeError('Expected finite mask center, positive radii and valid ink');
    if(this.wrapY){
      if(ry>this._period)throw RangeError('Stamp exceeds the wrap period');
      y%=this._period
    }
    raster(this,x*this._sx-.5,y*this._sy-.5,rx*this._sx,ry*this._sy,ink)
  }
  // Narrow 3x3 impression with a longer axis along the strip. This hot path
  // needs no callback or temporary vectors for each point of a moving trail.
  dab(x,y,strength=1){
    if(this.disposed)return;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(strength)||strength<0||strength>1)
      throw RangeError('Expected finite coordinates and a strength in [0,1]');
    const {width:w,height:h,channels:c,data}=this;
    const u=x*this._sx-.5,v=(this.wrapY?y%this._period:y)*this._sy-.5;
    const i=Math.round(u),j=Math.round(v);
    const left=Math.max(0,i-1),right=Math.min(w-1,i+1);
    if(left>right||(!this.wrapY&&(j< -1||j>h)))return;
    for(let b=j-1;b<=j+1;b++){
      const row=this.wrapY?(b%h+h)%h:b;
      if(row<0||row>=h)continue;
      let dirty=false;
      for(let a=left;a<=right;a++){
        const k=(row*w+a)*c,weight=unit(1.31-.91*Math.abs(a-u)-.52*Math.abs(b-v));
        const value=Math.round(strength*255*weight);
        if(value>data[k]){data[k]=value;dirty=true}
      }
      if(dirty)this._row(row,left,right)
    }
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._count=0;
    this.texture.onUpdate=null;this.texture.dispose();this._source?.dispose()
  }
}
