import {DataTexture,RGFormat,RGBAFormat,UnsignedByteType,LinearFilter,Vector4} from 'three';
import {clamp} from './math.js';

// Four-neighbour propagation and raised-cosine impulse adapted from WebGL Water,
// Copyright 2011 Evan Wallace, MIT. Bounded fixed steps, sponge borders and a
// single packed upload replace the original floating-point GPU passes.
export class RippleField{
  constructor({size=160,span=8,center=[0,0],hz=30,speed=.84,damping=4,range=.28,heightRange=.06,
    displacement=false,limit=4}={}){
    if(!(Number.isInteger(size)&&size>=8&&size<=1024&&hz>0&&span>0&&speed>0&&damping>0&&range>0&&heightRange>0&&Number.isInteger(limit)&&limit>0))throw RangeError('Bad wave grid');
    const n=size*size,k=span/size,c=speed/(hz*k);
    if(!(c*c<.5))throw RangeError('Wave speed exceeds stable limit for this grid');
    this.size=size;this.span=span;this.step=1/hz;this.limit=limit;
    this.cell=k;this.factor=c*c;this.range=range;this.heightRange=heightRange;
    this.map=new Vector4(center[0]-span*.5,center[1]-span*.5,1/span,1/span);
    this.height=new Float32Array(n);this.previous=new Float32Array(n);this.drag=new Float32Array(7*size);
    const attenuation=Math.exp(-damping/hz);
    // A row more than six cells from either edge shares the same damping profile.
    for(let i=0,y=0;y<7;y++)for(let x=0;x<size;x++){
      const d=Math.min(x,y,size-1-x);
      this.drag[i++]=attenuation*clamp(.65+.065*d)
    }
    this.channels=displacement?4:2;
    this.data=new Uint8Array(n*this.channels);
    this.texture=new DataTexture(this.data,size,size,displacement?RGBAFormat:RGFormat,UnsignedByteType);
    this.texture.minFilter=this.texture.magFilter=LinearFilter;this.texture.name='Salt water slopes';
    this.uploads=0;this.ticks=0;this.lost=0;this.reset()
  }
  get bytes(){return this.height.byteLength*2+this.drag.byteLength+this.data.byteLength}
  reset(){
    this.height.fill(0);this.previous.fill(0);this.data.fill(128);
    if(this.channels===4)for(let i=3;i<this.data.length;i+=4)this.data[i]=0;
    this.awake=false;this.quiet=0;this.acc=0;this.queued=false;this.texture.needsUpdate=true;
    return this
  }
  impact(x,z,radius=.14,strength=.008){
    return this._stamp(x,z,radius,strength,false)
  }
  displace(x,z,radius=.14,metres=.008){
    return this._stamp(x,z,radius,metres,true)
  }
  _stamp(x,z,radius,strength,preserveVelocity){
    if(!(radius>0&&Number.isFinite(strength)&&Number.isFinite(x+z+radius)))return false;
    const n=this.size,v=this.height,cx=(x-this.map.x)/this.cell-.5,cy=(z-this.map.y)/this.cell-.5;
    const r=Math.max(1.05,radius/this.cell),limit=this.heightRange;
    if(cx<0||cy<0||cx>=n-1||cy>=n-1||!strength)return false;
    let hit=false;
    const left=Math.max(1,Math.ceil(cx-r)),right=Math.min(n-2,Math.floor(cx+r)),r2=r*r;
    for(let j=Math.max(1,Math.ceil(cy-r));j<=Math.min(n-2,Math.floor(cy+r));j++){
      const y2=(j-cy)*(j-cy);
      for(let i=left;i<=right;i++){
        const d2=(i-cx)*(i-cx)+y2;if(d2>=r2)continue;
        const k=i+j*n,h=v[k],s=strength*(.5+.5*Math.cos(Math.PI*Math.sqrt(d2)/r));
        // A propagating crest can exceed the texture range. A tiny new
        // impulse must never snap it back to the limit and reverse its motion.
        v[k]=clamp(h+s,Math.min(-limit,h),Math.max(limit,h));
        if(v[k]===h)continue;
        // The solver uses height minus previous as its velocity per tick.
        // Move both by the actual change, including clipping and rounding.
        if(preserveVelocity)this.previous[k]+=v[k]-h;
        hit=true
      }
    }
    if(hit){this.awake=this.queued=true;this.quiet=0}
    return hit
  }
  _step(){
    const a=this.height,b=this.previous,D=this.drag,n=this.size,c=this.factor;
    let peak=0;
    for(let y=1;y<n-1;y++){
      const shift=(Math.min(6,y,n-y-1)-y)*n;
      for(let i=y*n+1,end=i+n-2;i<end;i++){
        const h=a[i],lap=a[i-1]+a[i+1]+a[i-n]+a[i+n]-4*h;
        const v=(h-b[i]+lap*c)*D[i+shift];
        b[i]=h+v;peak=Math.max(peak,Math.abs(v))
      }
    }
    this.previous=a;this.height=b;this.ticks++;
    this.quiet=peak<.000003?this.quiet+1:0;
    if(this.quiet>8){
      // A slow, broad depression may be almost motionless. Sleep only when
      // quantized normal and optional displacement channels are also quiet.
      const e=this.cell*this.range/127,t=this.channels===4?this.heightRange/260:Infinity;
      for(let i=n+1;i<n*(n-1)-1;i++){
        if(Math.abs(b[i])>t||Math.abs(b[i-1]-b[i+1])>e||Math.abs(b[i-n]-b[i+n])>e){this.quiet=0;return}
      }
      this.reset()
    }
  }
  _pack(){
    const a=this.height,out=this.data,n=this.size,k=127/(2*this.cell*this.range),channels=this.channels;
    if(channels===2){
      for(let y=1;y<n-1;y++){
        for(let i=y*n+1,end=i+n-2,j=i*2;i<end;i++,j+=2){
          const x=(128.5+(a[i-1]-a[i+1])*k)|0,z=(128.5+(a[i-n]-a[i+n])*k)|0;
          out[j]=x<1?1:x>255?255:x;out[j+1]=z<1?1:z>255?255:z
        }
      }
      this.texture.needsUpdate=true;this.queued=false;this.uploads++;return
    }
    const h=127/this.heightRange;
    for(let y=1;y<n-1;y++)for(let i=y*n+1,end=i+n-2,j=i*channels;i<end;i++,j+=channels){
      out[j]=clamp(128.5+(a[i-1]-a[i+1])*k,1,255);
      out[j+1]=clamp(128.5+(a[i-n]-a[i+n])*k,1,255);
      if(channels===4){
        out[j+2]=clamp(128.5+a[i]*h,1,255);
        out[j+3]=clamp(Math.abs(a[i-1]+a[i+1]+a[i-n]+a[i+n]-4*a[i])*h*8,0,255)
      }
    }
    this.texture.needsUpdate=true;this.queued=false;this.uploads++
  }
  update(dt){
    if(!this.awake||!Number.isFinite(dt)||dt<0)return 0;
    this.acc+=dt;
    const todo=Math.floor(this.acc/this.step+1e-8),steps=Math.min(this.limit,todo);
    this.lost+=(todo-steps)*this.step;this.acc-=todo*this.step;
    let done=0;
    while(done<steps&&this.awake){this._step();done++}
    if(this.awake&&(done||this.queued))this._pack();return done
  }
  dispose(){this.texture.dispose();this.awake=false}
}
