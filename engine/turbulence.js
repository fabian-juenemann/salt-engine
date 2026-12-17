import {Data3DTexture,RGBAFormat,UnsignedByteType,LinearFilter,RepeatWrapping} from 'three';
import {random,clamp} from './math.js';

// Periodic value noise. Each axis is separable, lattice coordinates reused.
// RGB contains decorrelated fBm fields, A a vertical lighting derivative.
export function turbulenceVolume(size=48,seed=1821){
  if(!(Number.isInteger(size)&&size>=8&&size<=128))throw RangeError('Volume size must be 8 through 128');
  const bytes=new Uint8Array(size**3*4),rand=random(seed);
  const a=new Uint16Array(size),b=new Uint16Array(size),f=new Float32Array(size);
  const lattice=new Float32Array((size>>1)**3*3);
  const base=Math.max(1,Math.floor(size/16));
  for(let m=base,level=0;m<=size/2;m*=2,level++){
    const weight=[.54,.26,.13,.07][level];
    for(let i=0;i<3*m*m*m;i++)lattice[i]=rand()*weight*255;
    for(let i=0;i<size;i++){
      const x=i*m/size,j=Math.floor(x),k=x-j;
      a[i]=j;b[i]=(j+1)%m;f[i]=k*k*(3-2*k)
    }
    for(let z=0,j=0;z<size;z++)for(let y=0;y<size;y++){
      const r0=3*m*(m*a[z]+a[y]),r1=3*m*(m*a[z]+b[y]);
      const r2=3*m*(m*b[z]+a[y]),r3=3*m*(m*b[z]+b[y]);
      const t0=(1-f[y])*(1-f[z]),t1=f[y]*(1-f[z]),t2=(1-f[y])*f[z],t3=f[y]*f[z];
      for(let x=0;x<size;x++,j+=4){
        for(let l=0;l<3;l++){
          const i=3*a[x]+l,k=3*b[x]+l;
          const p=t0*lattice[r0+i]+t1*lattice[r1+i]+t2*lattice[r2+i]+t3*lattice[r3+i];
          const q=t0*lattice[r0+k]+t1*lattice[r1+k]+t2*lattice[r2+k]+t3*lattice[r3+k];
          bytes[j+l]=Math.min(255,bytes[j+l]+p+(q-p)*f[x]+.5)
        }
      }
    }
  }
  for(let z=0,i=0;z<size;z++)for(let y=0;y<size;y++){
    const j0=y===0?4*(size-1)*size:-size*4,j1=y===size-1?-4*(size-1)*size:4*size;
    for(let x=0;x<size;x++,i+=4)bytes[i+3]=clamp(128+(bytes[i+j0]-bytes[i+j1])*1.9,0,255)
  }
  const t=new Data3DTexture(bytes,size,size,size);t.type=UnsignedByteType;t.format=RGBAFormat;
  t.minFilter=t.magFilter=LinearFilter;t.wrapS=t.wrapT=t.wrapR=RepeatWrapping;t.needsUpdate=true;
  t.name='Salt periodic turbulence';return t
}
