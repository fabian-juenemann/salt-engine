import {Matrix4,Vector4} from 'three';
import {WaterWaves} from './caustics.js';
import {TAU,clamp,smooth} from './math.js';

const slot=value=>({value});
const {abs,min,max}=Math;
const cells=12,minimum=1e-6;
const corners=new Float64Array([-1,-1,1,-1,1,1,-1,1]);

// The current surface is always sampled directly. Only the frame-to-frame
// change is reconstructed, avoiding another texture or a second wave shader.
function shader(waves){
  const displaced=waves?.ripples?.channels===4;
  return (waves?waves.header:'')+`
#ifndef SALT_WATERLINE
#define SALT_WATERLINE
uniform mat3 saltWLNear;
uniform mat4 saltWLDelta;
uniform vec4 saltWLBox;
${waves?'uniform vec4 saltWLPhaseA,saltWLPhaseB;':''}
${displaced?'uniform vec2 saltWLRipple;':''}
uniform float saltWLBottom,saltWLMode;
float saltUnder(vec2 uv){
  if(saltWLMode>=0.)return saltWLMode;
  vec2 v=uv*2.-1.;
  vec3 p=saltWLNear*vec3(1.,v);
  float h=p.y;
  ${waves?`
  h-=dot(saltBandA[2],sin(saltWLPhaseA+saltBandA[0]*p.x+saltBandA[1]*p.z));
  h-=dot(saltBandB[2],sin(saltWLPhaseB+saltBandB[0]*p.x+saltBandB[1]*p.z));`:''}
  ${displaced?`
  float ripple=textureLod(saltWaveRipples,saltWLRipple+p.xz*saltWaveMap.zw,0.).z;
  h-=(ripple*255.-128.)*saltWaveDecode.y;`:''}
  float dx=v.x*v.x,dy=v.y*v.y;
  float change=dot(vec4(1.,v.x,dx,dx*v.x),saltWLDelta*vec4(1.,v.y,dy,dy*v.y));
  float width=max(max(fwidth(h),abs(change)),1.e-6);
  if(any(lessThan(p.xz,saltWLBox.xy))||any(greaterThan(p.xz,saltWLBox.zw))||p.y<saltWLBottom)return 0.;
  return clamp(.5-(h-.5*change)/width,0.,1.);
}
#endif
`
}

// Shift the harmonic phases in double precision before upload. This keeps
// centimetre-scale surface details even on a translated pool.
function phases(band,x,z,out){
  for(let i=0;i<4;i++)out[i]=(x*band[i]+z*band[i+4]+band[i+12])%TAU
}

// One signed distance for each wet half space. Clip the complete screen
// against the four side walls and the bottom before integrating coverage.
function clip(input,n,out,a,b,c){
  let j=0,x=input[2*n-2],y=input[2*n-1],prev=a+b*x+c*y;
  for(let i=0;i<2*n;i+=2){
    const u=input[i],v=input[i+1],s=a+b*u+c*v;
    // A vertex on the plane is already emitted by the inside test.
    if(s<0&&prev>0||s>0&&prev<0){
      const t=prev/(prev-s);
      out[j++]=x+(u-x)*t;out[j++]=y+(v-y)*t
    }
    if(s>=0){out[j++]=u;out[j++]=v}
    x=u;y=v;prev=s
  }
  return j/2
}

// Cardinal cubic through samples at -1, -1/3, 1/3 and 1.
// Transform successively in X and Y, storing coefficients by column for GLSL.
function cubic(p,i,k){
  const ll=p[i],l=p[i+k],r=p[i+2*k],rr=p[i+3*k];
  const a=.5*(ll+rr),b=.5*(l+r),c=.5*(rr-ll),d=1.5*(r-l);
  p[i]=(9*b-a)/8;p[i+k]=(9*d-c)/8;
  p[i+2*k]=1.125*(a-b);p[i+3*k]=1.125*(c-d)
}

function deltaAt(m,x,y){
  const a=m[0]+x*(m[1]+x*(m[2]+x*m[3]));
  const b=m[4]+x*(m[5]+x*(m[6]+x*m[7]));
  const c=m[8]+x*(m[9]+x*(m[10]+x*m[11]));
  const d=m[12]+x*(m[13]+x*(m[14]+x*m[15]));
  return a+y*(b+y*(c+y*d))
}

// Area of a triangle below a line, obtained by cutting the two edges
// straddling zero. A coplanar lens has no preferred side.
function area(a,b,c){
  const lo=min(a,b,c),hi=max(a,b,c);
  if(lo>=0)return hi===0?.5:0;
  if(hi<=0)return 1;
  const mid=max(min(a,b),min(max(a,b),c));
  return mid>=0?lo/(lo-mid)*(lo/(lo-hi)):1-hi/(hi-mid)*(hi/(hi-lo))
}

// During a rapid crossing the line can traverse the entire lens between
// frames. Integrate over time, splitting at each vertex's crossing so a
// narrow visible interval cannot fall between quadrature points.
// Vertex indices keep the six floating-point inputs in the reusable grid.
function accumulate(line,ia,ib,ic){
  const g=line._grid;
  let a=g[ia],b=g[ib],c=g[ic],x=g[ia+1],y=g[ib+1],z=g[ic+1];
  // A nearly coplanar lens can lie entirely inside the shader's numerical
  // floor. Stretch the shutter symmetrically around its midpoint there.
  if(abs(a)<minimum&&abs(b)<minimum&&abs(c)<minimum&&
     abs(x)<minimum&&abs(y)<minimum&&abs(z)<minimum){
    a+=.5*(minimum-x);b+=.5*(minimum-y);c+=.5*(minimum-z);
    x=y=z=minimum
  }
  if(x===0&&y===0&&z===0){line._area+=area(a,b,c);return}
  if(a>0&&a>x&&b>0&&b>y&&c>0&&c>z)return;
  if(a<0&&a<x&&b<0&&b<y&&c<0&&c<z){line._area++;return}
  let left=0,total=0;
  const tx=x!==0?a/x:1,ty=y!==0?b/y:1,tz=z!==0?c/z:1;
  while(left<1){
    const right=min(1,tx>left?tx:1,ty>left?ty:1,tz>left?tz:1);
    const m=(left+right)*.5,h=(right-left)*.3872983346207417;
    for(let i=-1;i<=1;i++){
      const t=m+i*h;
      total+=(right-left)*(i?5:8)*area(a-t*x,b-t*y,c-t*z)
    }
    left=right
  }
  line._area+=total/18
}

function cameraValid(camera){
  if(!(camera?.isPerspectiveCamera||camera?.isOrthographicCamera)||!camera.matrixWorld?.isMatrix4||
    !camera.projectionMatrix?.isMatrix4)return false;
  const w=camera.matrixWorld.elements,p=camera.projectionMatrix.elements;
  for(let i=0;i<16;i++)if(!Number.isFinite(w[i])||!Number.isFinite(p[i]))return false;
  const n=camera.near;
  const det=p[0]*p[5]-p[1]*p[4];
  return Number.isFinite(det)&&det!==0&&p[3]===0&&p[7]===0&&Number.isFinite(n)&&camera.far>n&&
    (n>0||camera.isOrthographicCamera&&n===0)&&p[15]-n*p[11]>0
}

export class Waterline{
  constructor({waves=null,level=0,bounds=[-4.25,-7.5,4.25,7.5],depth=2.35}={}){
    if(waves!==null&&!(waves instanceof WaterWaves))throw TypeError('Expected WaterWaves');
    if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||
       !(bounds[2]>bounds[0]&&bounds[3]>bounds[1])||
       !Number.isFinite(bounds[2]-bounds[0]+(bounds[3]-bounds[1])))
      throw RangeError('Invalid water bounds');
    if(!Number.isFinite(level)||!Number.isFinite(depth)||!(depth>0&&level-depth<level&&Number.isFinite(level-depth)))
      throw RangeError('Invalid water level or depth');
    this.waves=waves;this.level=level;this.depth=depth;this.bounds=Object.freeze(bounds.slice());
    this.fraction=0;this.eye=0;this.underwater=false;
    this.header=shader(waves);
    this._plane=new Float64Array(9);
    this._prior=new Float64Array(waves?16:3);this._coeff=new Float32Array(16);
    this._sample=new Vector4();this._pose=new Matrix4();
    this._box=new Float64Array(4);this._cx=0;this._cz=0;
    this._mask=new Float64Array(24);this._scratch=new Float64Array(24);
    // Each vertex stores NDC X/Y, signed height and temporal change.
    this._grid=new Float64Array(waves?2*(cells+1)*(cells+2):12);
    this._camera=null;this._mode=0;this._area=0;
    this.uniforms={...waves?.uniforms,
      saltWLNear:slot(new Float32Array(9)),saltWLDelta:slot(this._coeff),
      saltWLBox:slot(new Float32Array(4)),saltWLBottom:slot(-depth),saltWLMode:slot(0)};
    if(waves){
      this.uniforms.saltWLPhaseA=slot(new Float32Array(4));
      this.uniforms.saltWLPhaseB=slot(new Float32Array(4));
      if(waves.ripples?.channels===4)this.uniforms.saltWLRipple=slot(new Float32Array(2))
    }
  }

  _height(x,z){
    return this.waves?this.waves.sample(x,z,this._sample).z:0
  }

  _signed(x,y){
    const m=this._plane;
    const h=m[1]+x*m[4]+y*m[7]-this._height(this._cx+x*m[3]+y*m[6],this._cz+x*m[5]+y*m[8]);
    return abs(h)<1e-12?0:h
  }

  _lens(camera){
    const m=this._plane,p=camera.projectionMatrix.elements;
    const determinant=camera.matrixWorld.determinant();
    if(!determinant||!Number.isFinite(determinant))throw TypeError('Invalid camera transform');
    let w=camera.matrixWorld.elements;
    // Three removes camera scale from its view transform. Recover the basis
    // actually used for rendering when a rig has inherited a non-unit scale.
    for(let i=0;i<12;i+=4){
      if(determinant<0||abs(w[i]*w[i]+w[i+1]*w[i+1]+w[i+2]*w[i+2]-1)>1e-10){
        w=this._pose.copy(camera.matrixWorldInverse).invert().elements;break
      }
    }
    // At local Z = -near, clip W is constant. Include lens shift, view
    // offsets and projection jitter rather than reconstructing from the FOV.
    const n=camera.near,inv=1/(p[0]*p[5]-p[1]*p[4]),q=(p[15]-n*p[11])*inv;
    const sx=p[8]*n-p[12],sy=p[9]*n-p[13];
    const x=(p[5]*sx-p[4]*sy)*inv,y=(p[0]*sy-p[1]*sx)*inv;
    for(let i=0;i<3;i++){
      m[3+i]=q*(p[5]*w[i]-p[1]*w[i+4]);
      m[6+i]=q*(p[0]*w[i+4]-p[4]*w[i])
    }
    const cx=this._cx=w[12]+x*w[0]+y*w[4]-n*w[8];
    const cz=this._cz=w[14]+x*w[2]+y*w[6]-n*w[10];
    m[1]=(w[13]-this.level)+x*w[1]+y*w[5]-n*w[9];
    const b=this.bounds,r=this._box;
    r[0]=b[0]-cx;r[1]=b[1]-cz;r[2]=b[2]-cx;r[3]=b[3]-cz;
    const u=this.uniforms;
    u.saltWLNear.value.set(m);u.saltWLBox.value.set(r);
    const h=w[13]-this.level;
    this.eye=h-this._height(w[12],w[14]);
    this.underwater=this.eye<0&&h>=-this.depth&&w[12]>=b[0]&&w[14]>=b[1]&&w[12]<=b[2]&&w[14]<=b[3]
  }

  // Evaluate the same eight harmonics and optional packed height as
  // WaterWaves.sample in batches. Slopes and curvature are unused here.
  _evaluate(count,history){
    const g=this._grid,m=this._plane,w=this.waves,r=w?.ripples;
    for(let i=0;i<4*count;i+=4){
      const u=g[i],v=g[i+1];
      let h=m[1]+u*m[4]+v*m[7];
      if(w){
        const x=this._cx+u*m[3]+v*m[6],z=this._cz+u*m[5]+v*m[8];
        for(let j=0;j<8;j++){
          const band=j<4?w.a:w.b,k=j&3;
          h-=band[k+8]*Math.sin(x*band[k]+z*band[k+4]+band[k+12])
        }
        if(r?.channels===4){
          const a=r.map,n=r.size,last=n-1,d=r.data;
          const s=clamp((x-a.x)*a.z*n-.5,0,last),t=clamp((z-a.y)*a.w*n-.5,0,last);
          const ix=min(s|0,last-1),iz=min(t|0,last-1),fx=s-ix,fz=t-iz;
          const p=4*(iz*n+ix)+2,q=p+4*n;
          const l=d[p]+(d[p+4]-d[p])*fx,b=d[q]+(d[q+4]-d[q])*fx;
          h-=(l+(b-l)*fz-128)*(r.heightRange/127)
        }
      }
      g[i+2]=abs(h)<1e-12?0:h;
      g[i+3]=history?deltaAt(this._coeff,u,v):0
    }
  }

  _history(continuous){
    const d=this._coeff,prior=this._prior,m=this._plane;
    let peak=0;
    if(!this.waves){
      d.fill(0);
      if(continuous){
        d[0]=m[1]-prior[0];d[1]=m[4]-prior[1];d[4]=m[7]-prior[2];
        peak=abs(d[0])+abs(d[1])+abs(d[4])
      }
      prior[0]=m[1];prior[1]=m[4];prior[2]=m[7]
    }else{
      const g=this._grid;
      for(let j=0,k=0;j<4;j++)for(let i=0;i<4;i++,k+=4){
        g[k]=(2*i-3)/3;g[k+1]=(2*j-3)/3
      }
      this._evaluate(16,false);
      for(let k=0;k<16;k++){
        const s=g[4*k+2];
        d[k]=continuous?s-prior[k]:0;
        prior[k]=s;peak=max(peak,abs(d[k]))
      }
      if(peak){
        for(let i=0;i<16;i+=4)cubic(d,i,1);
        for(let i=0;i<4;i++)cubic(d,i,4)
      }
    }
    if(!peak)return 0;
    // A short exposure preserves the meniscus on slow ripples. Cover the
    // entire frame interval on a plunge to prevent skipping the split.
    const strength=.1+.9*smooth(.04,.7,peak/max(.002,abs(m[4])+abs(m[7])));
    let span=0;
    for(let i=0;i<16;i++){d[i]*=strength;span+=abs(d[i])}
    return span
  }

  _polygon(){
    const m=this._plane,s=this._mask,t=this._scratch,b=this._box;
    s.set(corners);
    let n=clip(s,4,t,-b[0],m[3],m[6]);if(n<3)return 0;
    n=clip(t,n,s,b[2],-m[3],-m[6]);if(n<3)return 0;
    n=clip(s,n,t,-b[1],m[5],m[8]);if(n<3)return 0;
    n=clip(t,n,s,b[3],-m[5],-m[8]);if(n<3)return 0;
    return clip(s,n,t,m[1]+this.depth,m[4],m[7])
  }

  _triangle(x,y,ax,ay,bx,by,count,history){
    const g=this._grid,step=1/count;
    let k=0;
    for(let i=0;i<=count;i++){
      const ox=x+ax*(i*step),oy=y+ay*(i*step);
      for(let j=0;j<=count-i;j++,k+=4){
        g[k]=ox+bx*(j*step);g[k+1]=oy+by*(j*step)
      }
    }
    this._evaluate(k/4,history);
    // Each row is one vertex shorter. Connect a point to the two
    // neighbours above, plus the point on the left when one exists.
    this._area=0;
    k=(count+1)*4+2;
    for(let i=count;i>0;i--){
      for(let j=0;j<i;j++,k+=4){
        const h=k-4*(i+1);
        for(let l=j?1:0;l>=0;l--){
          const a=l?k-4:h+4;
          accumulate(this,k,h,a)
        }
      }
    }
    return this._area/(count*count)
  }

  _fraction(history,inside){
    const n=inside?4:this._polygon(),p=inside?corners:this._scratch;
    if(n<3)return 0;
    const x=p[0],y=p[1],count=this.waves?cells:1;
    let total=0;
    for(let i=2;i<2*n-2;i+=2){
      const ax=p[i]-x,ay=p[i+1]-y,bx=p[i+2]-x,by=p[i+3]-y;
      const weight=abs(ax*by-ay*bx)*.125;
      if(weight>0)total+=weight*this._triangle(x,y,ax,ay,bx,by,count,history)
    }
    return clamp(total)
  }

  update(camera,dt=0,cut=false){
    if(!cameraValid(camera))throw TypeError('Expected a camera with a current projection and world matrix');
    if(!Number.isFinite(dt)||dt<0||typeof cut!=='boolean')throw RangeError('Invalid waterline frame');
    this._lens(camera);
    const history=this._history(!cut&&dt>0&&dt<=.125&&camera===this._camera);
    this._camera=camera;
    const m=this._plane,b=this._box,w=this.waves;
    const dx=abs(m[3])+abs(m[6]),dz=abs(m[5])+abs(m[8]),dy=abs(m[4])+abs(m[7]);
    const wave=w?w.amplitude*1.00001+(w.ripples?.channels===4?w.ripples.heightRange:0):0;
    const band=dy+wave+history+minimum;
    const inside=b[0]<=-dx&&b[1]<=-dz&&b[2]>=dx&&b[3]>=dz&&m[1]-dy>=-this.depth;
    this._mode=b[0]>dx||b[1]>dz||b[2]<-dx||b[3]<-dz||m[1]+dy< -this.depth||m[1]>band?0:
      inside&&m[1]<-band?1:-1;
    const u=this.uniforms;
    u.saltWLMode.value=this._mode;
    if(this._mode<0&&w){
      phases(w.a,this._cx,this._cz,u.saltWLPhaseA.value);
      phases(w.b,this._cx,this._cz,u.saltWLPhaseB.value);
      if(u.saltWLRipple){
        const map=w.ripples.map,r=u.saltWLRipple.value;
        r[0]=(this._cx-map.x)*map.z;r[1]=(this._cz-map.y)*map.w
      }
    }
    this.fraction=this._mode<0?this._fraction(history>0,inside):this._mode;
    return this
  }

  sample(u,v){
    if(!(Number.isFinite(u)&&Number.isFinite(v)&&u>=0&&u<=1&&v>=0&&v<=1))throw RangeError('Invalid screen coordinates');
    if(this._mode>=0)return this._mode;
    const x=u*2-1,y=v*2-1,m=this._plane,b=this._box;
    const px=x*m[3]+y*m[6],pz=x*m[5]+y*m[8];
    if(px<b[0]||pz<b[1]||px>b[2]||pz>b[3]||m[1]+x*m[4]+y*m[7]< -this.depth)return 0;
    const s=this._signed(x,y),d=deltaAt(this._coeff,x,y);
    return clamp(.5-(s-.5*d)/max(abs(d),minimum))
  }
}
