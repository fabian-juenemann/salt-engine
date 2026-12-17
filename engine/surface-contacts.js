import {StripMask} from './strip-mask.js';
import {clamp,smooth} from './math.js';
import {gridBilerp} from './terrain-grid.js';

function rectangle(min,max){
  if(!(min?.length===2&&max?.length===2&&min[0]<max[0]&&min[1]<max[1]&&
      Number.isFinite(min[0]+max[0]+min[1]+max[1])))throw RangeError('Expected finite ordered XZ bounds')
}

// A single world-registered R8 sample field. The independent elevation
// layer stays absent until something needs to intercept falling drops.
export class SurfaceContacts{
  constructor({width,height,min,max,maxTexture,mipmaps=false,name='',exposure}={}){
    rectangle(min,max);
    if(exposure!==undefined&&typeof exposure!=='function')throw TypeError('Expected an exposure function');
    const dx=max[0]-min[0],dz=max[1]-min[1];
    const mask=this._mask=new StripMask({width,height,spanX:dx,spanY:dz,maxTexture,mipmaps,name});
    const w=this.width=mask.width,h=this.height=mask.height,data=this.data=mask.data;
    this.texture=mask.texture;this._top=null;this._x=min[0];this._z=min[1];
    this._sx=w/dx;this._sz=h/dz;this._ox=-min[0]*this._sx;this._oz=-min[1]*this._sz;
    if(!exposure)data.fill(255);
    else for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const v=exposure(min[0]+dx*(i+.5)/w,min[1]+dz*(j+.5)/h);
      data[i+j*w]=Math.round(255*clamp(v))
    }
  }
  invalidate(){this._mask.invalidate()}
  sample(x,z){
    const u=clamp(x*this._sx+this._ox-.5,0,this.width-1);
    const v=clamp(z*this._sz+this._oz-.5,0,this.height-1);
    return gridBilerp(this.data,u,v,this.width)/255
  }
  top(x,z,base=-Infinity){
    if(!this._top)return base;
    const i=clamp(Math.floor(x*this._sx+this._ox),0,this.width-1);
    const j=clamp(Math.floor(z*this._sz+this._oz),0,this.height-1);
    return Math.max(base,this._top[i+j*this.width])
  }
  // Static floor contact. Keep the darkest overlapping imprint, with
  // separate tight and broad decay around a box or a circular pedestal.
  dark(x,z,width,depth,strength=.62,round=false,spread=.92){
    if(this._mask.disposed)return;
    if(!(Number.isFinite(x+z+width+depth+strength+spread)&&width>0&&depth>0&&
        spread>0&&strength>=0&&strength<=1&&typeof round==='boolean'))
      throw RangeError('Bad floor contact shape, spread or strength');
    const sx=this._sx,sz=this._sz,x0=this._x,z0=this._z;
    const rx=width*.5,rz=round?rx:depth*.5,falloff=.92/spread;
    const left=Math.max(0,Math.floor((x-x0-rx-spread)*sx));
    const right=Math.min(this.width,Math.ceil((x-x0+rx+spread)*sx));
    const top=Math.max(0,Math.floor((z-z0-rz-spread)*sz));
    const bottom=Math.min(this.height,Math.ceil((z-z0+rz+spread)*sz));
    let dirty=false;
    for(let i=top;i<bottom;i++){
      const oz=Math.abs((i+.5)/sz+z0-z),dz=Math.max(0,oz-rz);
      if(dz>spread)continue;
      for(let j=left;j<right;j++){
        const ox=Math.abs((j+.5)/sx+x0-x),dx=Math.max(0,ox-rx);
        if(dx>spread)continue;
        const k=i*this.width+j,old=this.data[k];
        const d=falloff*(round?Math.max(0,Math.hypot(ox,oz)-rx):Math.hypot(dx,dz));
        this.data[k]=Math.min(old,255*(1-strength*(.46*Math.exp(-4.16*d)+.54*Math.exp(-19.1*d))));
        if(this.data[k]!==old)dirty=true
      }
    }
    if(dirty)this.invalidate()
  }
  stamp(x,y,z,rx,ry,rz,power=.67){
    if(this._mask.disposed)return;
    if(!(Number.isFinite(x+y+z+rx+ry+rz+power)&&rx>0&&ry>=0&&rz>0&&power>=0&&power<=1))
      throw RangeError('Expected a finite contact ellipsoid and power between 0 and 1');
    const X=x*this._sx+this._ox,Z=z*this._sz+this._oz,w=this.width,h=this.height;
    const a=rx*this._sx,b=rz*this._sz,invA=1/a,invB=1/b;
    const i0=Math.max(0,Math.floor(X-a*1.72)),i1=Math.min(w-1,X+a*1.72);
    const j0=Math.max(0,Math.floor(Z-b*1.72)),j1=Math.min(h-1,Z+b*1.72);
    let dirty=false;
    for(let j=j0;j<=j1;j++){
      const dz=(j+.5-Z)*invB;
      for(let i=i0;i<=i1;i++){
        const dx=(i+.5-X)*invA;
        const d=dx*dx+dz*dz,k=j*w+i;
        if(d>2.95)continue;
        if(d<1){
          const top=this._top??(this._top=new Float32Array(w*h).fill(-Infinity));
          top[k]=Math.max(top[k],y+ry*Math.sqrt(1-d))
        }
        // Never brighten a cell already darker than the ambient floor.
        const old=this.data[k];
        if(old>35){
          this.data[k]=Math.max(35,old*(1-power*smooth(2.84,.22,d)));
          if(this.data[k]!==old)dirty=true
        }
      }
    }
    if(dirty)this.invalidate()
  }
  dispose(){this._top=null;this._mask.dispose()}
}

// Rain's seeds live on the bottom plane. Resolve a tilted path back up
// against the same CPU height provider used by the scene's other systems.
export function rainContact(ground,{min,max,bottom=0,iterations=3}={}){
  rectangle(min,max);
  if(typeof ground!=='function'||!Number.isFinite(bottom)||!Number.isSafeInteger(iterations)||iterations<0||iterations>32)
    throw RangeError('Expected a ground function, finite bottom and 0 to 32 iterations');
  const [x0,z0]=min,[x1,z1]=max;
  return (x,z,tx=0,tz=0)=>{
    let h=Math.max(bottom,ground(x,z));
    if(tx||tz)for(let i=0;i<iterations;i++){
      const X=clamp(x+tx*(h-bottom),x0,x1),Z=clamp(z+tz*(h-bottom),z0,z1);
      const next=Math.max(bottom,ground(X,Z));
      if(next===h)break;
      h=next
    }
    return h
  }
}
