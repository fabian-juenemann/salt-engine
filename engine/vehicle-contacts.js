// One moving vehicle against static, upright shapes. World +Y up, +Z forward.
// Contact normals point from the obstacle into the vehicle. Units are m, s, rad.
const {abs,min,max,sqrt,sin,cos,floor}=Math;
const stride=12,blank=new Float64Array(0),empty=new Int32Array(0);
const eps=1e-6,skin=5e-5;
const clamp=(x,a,b)=>max(a,min(x,b));
function check(v,lo,hi){
  if(!Number.isFinite(v)||v<lo||v>hi)throw RangeError('Bad vehicle contact dimension or setting');
  return v
}
function count(v,hi){
  if(!Number.isSafeInteger(v)||v<0||v>hi)throw RangeError('Bad vehicle contact capacity');
  return v
}
function grow(a,n,limit){
  if(a.length>=n)return a;
  const b=new a.constructor(min(limit,max(96,n,2*a.length)));
  b.set(a);return b
}
function slot(a,mask,x,z){
  let h=Math.imul(x,73856093)^Math.imul(z,19349663);
  h=Math.imul(h^(h>>>16),0x7feb352d);h=(h^(h>>>15))&mask;
  while(a[h*3+2]&&(a[3*h]!==x||a[3*h+1]!==z))h=(h+1)&mask;
  return 3*h
}

// A contact between parallel faces uses the midpoint of the shared span.
// A nonparallel support vertex has zero span. This avoids applying torque
// at an arbitrary bumper corner on a symmetric head-on hit.
const side=v=>v>1e-7?1:v< -1e-7?-1:0;
function face(q,x,z,w,l,W,L,C,S){
  const nx=q.nx,nz=q.nz,i=q.i,j=q.j,k=nx*C-nz*S,m=nz*C+nx*S;
  const a=-side(i)*w,b=-side(j)*l,c=side(k)*W,d=side(m)*L;
  const u=a*j-b*i,v=z*nx-x*nz+c*m-d*k;
  const r=a?b?0:l:w,s=c?d?0:L:W;
  const lo=max(u-r,v-s),hi=min(u+r,v+s);
  const t=lo<=hi?(lo+hi)*.5:clamp(v,u-r,u+r),h=-abs(i)*w-abs(j)*l;
  q.rx=h*nx+t*nz;q.rz=h*nz-t*nx
}
// The maximum separating gap is a lower bound on distance. For a circle
// the gap is exact. q.i and q.j are the separating normal in car axes.
function gap(q,x,z,c,s,w,l,W,L,C,S){
  const u=x*c-z*s,v=x*s+z*c;
  if(!L){
    let a=clamp(-u,-w,w),b=clamp(-v,-l,l),i=u+a,j=v+b,d=sqrt(i*i+j*j);
    if(d){i/=d;j/=d}
    else if(w-abs(u)<l-abs(v)){i=u<0?-1:1;a=-i*w;d=abs(u)-w}
    else{j=v<0?-1:1;b=-j*l;d=abs(v)-l}
    q.i=i;q.j=j;q.nx=c*i+s*j;q.nz=c*j-s*i;
    q.rx=c*a+s*b;q.rz=c*b-s*a;
    return d-W
  }
  const p=abs(c*C+s*S),r=abs(c*S-s*C),a=x*C-z*S,b=x*S+z*C;
  let d=abs(a)-W-p*w-r*l,nx=C,nz=-S,h=a;
  const f=abs(b)-L-r*w-p*l,g=abs(u)-w-p*W-r*L,k=abs(v)-l-r*W-p*L;
  if(f>d){d=f;nx=S;nz=C;h=b}
  if(g>d){d=g;nx=c;nz=-s;h=u}
  if(k>d){d=k;nx=s;nz=c;h=v}
  if(h<0){nx=-nx;nz=-nz}
  q.nx=nx;q.nz=nz;q.i=c*nx-s*nz;q.j=s*nx+c*nz;
  if(d<=eps)face(q,x,z,w,l,W,L,C,S);
  return d
}

// A fixed separating axis stays valid until a projected vertex reaches it.
// For rotating cars, bound each corner's angular acceleration over the
// remaining interval. This also covers a change of support corner mid-step.
function advance(q,d,w,l,m,t){
  const approach=-q.nx*m.dx-q.nz*m.dz;
  if(!m.da)return approach>0?d/approach:Infinity;
  const rate=approach+.5*m.radius*m.da*m.da*(1-t);
  let dt=Infinity;
  for(let i=-1;i<=1;i+=2)for(let j=-1;j<=1;j+=2){
    const speed=rate-m.da*(j*l*q.i-i*w*q.j);
    if(speed>0){
      const offset=w*(abs(q.i)+i*q.i)+l*(abs(q.j)+j*q.j);
      dt=min(dt,(d+offset)/speed)
    }
  }
  return dt
}
// Near a side swipe the supporting corner may close much faster than the
// actual contact. A second valid bound follows a rotating separating plane.
// In this frame the car is fixed and only obstacle vertices need projection.
function rotating(q,d,x,z,W,L,C,S,m){
  const nx=q.nx,nz=q.nz,k=nx*C-nz*S,v=nx*S+nz*C;
  const speed=-nx*m.dx-nz*m.dz-m.da*(x*nz-z*nx);
  const travel=sqrt(m.dx*m.dx+m.dz*m.dz);
  const a=2*abs(m.da)*travel+m.da*m.da*(sqrt(x*x+z*z)+travel+(L?W+L:0));
  if(!a)return 0;
  let dt=Infinity;
  for(let i=-1;i<=1;i+=2)for(let j=-1;j<=1;j+=2){
    const value=L?d+W*(abs(k)-i*k)+L*(abs(v)-j*v):d;
    const rate=L?speed+m.da*(i*W*v-j*L*k):speed;
    const root=sqrt(rate*rate+2*a*value);
    const step=rate>=0?2*value/(rate+root):(root-rate)/a;
    if(!L)return step;
    dt=min(dt,step)
  }
  return dt
}
function local(out,x,y,z,c,s,a,b,u,v,offset){
  const i=c*x-s*z,j=s*x+c*z,k=a*y+b*j;
  out[0]=u*i+v*k;out[1]=u*k-v*i+offset;out[2]=a*j-b*y
}

export class VehicleContacts{
  constructor({width=1.88,length=4.44,bottom=.16,top=1.66,cellSize=8,maxObstacles=32768,
    maxLinks=131072,maxContacts=4,cooldown=.15,minSpeed=.45,fullSpeed=16,restitution=.08,
    friction=.25,onHit}={}){
    this._w=.5*check(width,.01,100);this._l=.5*check(length,.01,100);
    this.bottom=check(bottom,-100,100);this.top=check(top,bottom+.0001,100);
    this.cellSize=check(cellSize,.25,65536);
    this.maxObstacles=count(maxObstacles,262144);this.maxLinks=count(maxLinks,1048576);
    this.maxContacts=count(maxContacts,16);
    if(!maxContacts)throw RangeError('Expected positive maxContacts');
    this.cooldown=check(cooldown,0,3600);this.minSpeed=check(minSpeed,0,1e4);
    this.fullSpeed=check(fullSpeed,.001,1e4);this.restitution=check(restitution,0,1);
    this.friction=check(friction,0,1);
    if(onHit!==undefined&&typeof onHit!=='function')throw TypeError('Expected onHit callback');
    this.onHit=onHit;this.afterStep=this.resolve.bind(this);
    this._motion={radius:Math.hypot(this._w,this._l)+skin};
    this._q={};this._best={};
    this._event={point:new Float64Array(3),inward:new Float64Array(3)};
    this.clear()
  }
  get bytes(){return this._data.byteLength+this._grid.byteLength+this._chain.byteLength+48}
  clear(){
    this._data=blank;this._grid=this._chain=empty;this._times=null;
    this._mask=this._pass=this.count=this.cells=this.links=this.tested=this.candidates=0;
    this.limited=false;this._left=this._back=Infinity;this._right=this._front=-Infinity;
    return this
  }
  reset(){
    this._times=null;
    for(let i=0;i<this.count*stride;i+=stride)this._data[i+11]=0;
    this.tested=this.candidates=0;this.limited=false;return this
  }
  active(id){return this._data[count(id,this.count-1)*stride+11]>=0}
  setActive(id,enabled){
    if(typeof enabled!=='boolean')throw TypeError('Expected an active flag');
    const i=count(id,this.count-1)*stride;
    if(enabled!==(this._data[i+11]>=0)){
      this._data[i+11]=enabled?0:-1;this._data[i+10]++
    }
    return this
  }
  _grow(){
    const a=this._grid,n=max(16,2*(this._mask+1)),b=this._grid=new Int32Array(3*n);
    const mask=this._mask=n-1;
    for(let i=0;i<a.length;i+=3)if(a[i+2]){
      const j=slot(b,mask,a[i],a[i+1]);
      b[j]=a[i];b[j+1]=a[i+1];b[j+2]=a[i+2]
    }
  }
  _link(x,z,i){
    if(!this._mask)this._grow();
    let a=this._grid,j=slot(a,this._mask,x,z);
    if(!a[j+2]){
      if(++this.cells*3>2*(this._mask+1)){this._grow();a=this._grid;j=slot(a,this._mask,x,z)}
      a[j]=x;a[j+1]=z
    }
    const p=this.links++*2;
    this._chain[p]=i;this._chain[p+1]=a[j+2];a[j+2]=this.links
  }
  // Rasterize the intersection of each row and both axis strips. Long,
  // diagonal rails occupy a thin corridor instead of the enclosing square.
  _cover(x,z,w,l,c,s,ex,ez,i){
    const size=this.cellSize,b=floor((z-ez)/size),f=floor((z+ez)/size);
    let links=0;
    for(let j=b;j<=f;j++){
      let lo=-ex,hi=ex;
      if(l){
        const dz=j*size-z;
        if(abs(c)>.00001){
          const a=dz*s/c,t=(dz+size)*s/c,k=w/abs(c)+eps;
          lo=max(lo,min(a,t)-k);hi=min(hi,max(a,t)+k)
        }
        if(abs(s)>.00001){
          const a=-dz*c/s,t=-(dz+size)*c/s,k=l/abs(s)+eps;
          lo=max(lo,min(a,t)-k);hi=min(hi,max(a,t)+k)
        }
      }
      const left=floor((x+lo)/size),right=floor((x+hi)/size);
      if(left>right)continue;
      links+=right-left+1;
      if(i<0){
        if(links>this.maxLinks-this.links)throw RangeError('Vehicle contact link budget exceeded')
      }else for(let k=left;k<=right;k++)this._link(k,j,i)
    }
    return links
  }
  add({x,z,radius,width,length,yaw=0,minY,maxY,breakSpeed,damping=.15}){
    if(this.count>=this.maxObstacles)throw RangeError('Vehicle obstacle budget exceeded');
    check(x,-1e8,1e8);check(z,-1e8,1e8);check(yaw,-1e8,1e8);check(damping,0,1);
    const circle=radius!==undefined;
    if(circle&&(width!==undefined||length!==undefined))throw TypeError('Choose a circle or a box');
    const w=circle?check(radius,.0001,1e5):.5*check(width,.0002,2e5);
    const l=circle?0:.5*check(length,.0002,2e5);
    const low=minY===undefined?-Infinity:check(minY,-1e8,1e8);
    const high=maxY===undefined?Infinity:check(maxY,-1e8,1e8);
    if(low>=high)throw RangeError('Expected minY below maxY');
    const limit=breakSpeed===undefined?Infinity:check(breakSpeed,.001,1e5);
    const c=circle?1:cos(yaw),s=circle?0:sin(yaw);
    const ex=circle?w:abs(c)*w+abs(s)*l,ez=circle?w:abs(s)*w+abs(c)*l;
    const n=this._cover(x,z,w,l,c,s,ex,ez,-1),i=this.count*stride;
    this._chain=grow(this._chain,(this.links+n)*2,this.maxLinks*2);
    const a=this._data=grow(this._data,i+stride,this.maxObstacles*stride);
    a[i]=x;a[i+1]=z;a[i+2]=w;a[i+3]=l;a[i+4]=c;a[i+5]=s;
    a[i+6]=low;a[i+7]=high;a[i+8]=limit;a[i+9]=damping;
    this._cover(x,z,w,l,c,s,ex,ez,i);
    this._left=min(this._left,x-ex);this._right=max(this._right,x+ex);
    this._back=min(this._back,z-ez);this._front=max(this._front,z+ez);
    return this.count++
  }
  _test(i,m,b){
    const a=this._data;
    if(a[i+11]<0||a[i+11]===this._pass)return;
    a[i+11]=this._pass;this.candidates++;
    const x=a[i],z=a[i+1],W=a[i+2],L=a[i+3],C=a[i+4],S=a[i+5];
    const ex=L?abs(C)*W+abs(S)*L:W,ez=L?abs(S)*W+abs(C)*L:W;
    if(x+ex<m.left||x-ex>m.right||z+ez<m.back||z-ez>m.front)return;
    let t=0,end=b.t;
    const low=a[i+6]-m.high,high=a[i+7]-m.low;
    if(m.dy){
      const p=low/m.dy,r=high/m.dy;
      t=max(0,min(p,r));end=min(end,max(p,r));if(t>end)return
    }else if(low>0||high<0)return;
    this.tested++;
    const q=this._q,w=this._w,l=this._l;
    let previous,c,s;
    for(let k=0;k<32;k++){
      const yaw=m.yaw+m.da*t;
      if(yaw!==previous){c=cos(yaw);s=sin(yaw);previous=yaw}
      const X=m.x-x+m.dx*t,Z=m.z-z+m.dz*t;
      const d=gap(q,X,Z,c,s,w,l,W,L,C,S);
      if(d<=eps){
        if(t===b.t&&b.i>=0&&(d>b.d||d===b.d&&i>=b.i))return;
        b.t=t;b.i=i;b.d=d;b.nx=q.nx;b.nz=q.nz;b.rx=q.rx;b.rz=q.rz;
        return
      }
      let dt=advance(q,d,w,l,m,t);
      if(m.da&&k>=6&&t+dt<end)dt=max(dt,rotating(q,d,X,Z,W,L,C,S,m));
      if(t+dt>end+1e-12||t>=end)return;
      t=min(end,t+dt)
    }
    // Never cross an unresolved interval. Stop on the last certified pose
    // without synthesizing damage or an event for a merely possible hit.
    if(t<b.t){b.i=-2;b.t=t}
  }
  _first(m){
    const b=this._best,r=m.radius;
    b.i=-1;b.t=1;
    const x=m.x,z=m.z,X=x+m.dx,Z=z+m.dz;
    const left=m.left=min(x,X)-r,right=m.right=max(x,X)+r;
    const back=m.back=min(z,Z)-r,front=m.front=max(z,Z)+r;
    if(left>this._right||right<this._left||back>this._front||front<this._back)return false;
    const size=this.cellSize,a=this._grid;
    const x0=floor(max(left,this._left)/size),x1=floor(min(right,this._right)/size);
    const z0=floor(max(back,this._back)/size),z1=floor(min(front,this._front)/size);
    this._pass++;
    // A very long sweep in an almost empty world costs at most one linear scan.
    if((x1-x0+1)*(z1-z0+1)>max(64,this.count)){
      for(let i=0;i<this.count*stride;i+=stride)this._test(i,m,b)
    }else for(let j=z0;j<=z1;j++)for(let k=x0;k<=x1;k++){
      let p=a[slot(a,this._mask,k,j)+2];
      while(p){this._test(this._chain[p*2-2],m,b);p=this._chain[p*2-1]}
    }
    return b.i!==-1
  }
  _allow(car,i,time){
    if(!this.cooldown)return true;
    const all=this._times??=new WeakMap(),generation=this._data[i+10];
    let row=all.get(car);
    if(!row){row=new Map();all.set(car,row)}
    const a=row.get(i);
    if(!a)row.set(i,{generation,time});
    else{
      if(a.generation===generation&&time>=a.time&&time-a.time<this.cooldown)return false;
      a.generation=generation;a.time=time
    }
    return true
  }
  _respond(car,b,time,fraction){
    const s=car.state,a=this._data,i=b.i,c=cos(s.yaw),u=sin(s.yaw);
    const {nx,nz,rx,rz}=b;
    const floor=s.y-car.cg;
    const y=clamp(s.y,max(floor+this.bottom,a[i+6]),min(floor+this.top,a[i+7])),ry=y-s.y;
    // Effective mass in the (normal, tangent) frame of this contact. Use
    // Vehicle's inertia and point velocity, including off-height contacts.
    const nY=rz*nx-rx*nz,tY=rz*nz+rx*nx;
    const nP=ry*(c*nz+u*nx),nR=ry*(u*nz-c*nx);
    const tP=nR,tR=-nP;
    const speed=max(0,-(s.vx*nx+s.vz*nz+s.yawRate*nY+s.pitchRate*nP+s.rollRate*nR));
    const broken=speed>=a[i+8];
    let j=0;
    if(speed>0){
      const M=1/car.mass,Y=car._invYaw,P=car._invPitch,R=car._invRoll;
      const kn=M+nY*nY*Y+nP*nP*P+nR*nR*R;
      // Resolve friction at maximum compression. Applying it to the full
      // rebound can create energy when normal and tangent axes are coupled.
      j=speed/kn;
      let f=0;
      if(this.friction&&j){
        const vt=s.vx*nz-s.vz*nx+s.yawRate*tY+s.pitchRate*tP+s.rollRate*tR;
        const kt=M+tY*tY*Y+tP*tP*P+tR*tR*R,k=nY*tY*Y+nP*tP*P+nR*tR*R;
        f=-(vt+k*j)/(kt-k*k/kn);
        const normal=(speed-k*f)/kn;
        if(abs(f)<=this.friction*normal)j=normal;
        else{
          const ratio=f<0?-this.friction:this.friction;
          if(kn+k*ratio>0){j=speed/(kn+k*ratio);f=j*ratio}
          else f=0
        }
      }
      if(broken){j*=a[i+9];f*=a[i+9]}
      else if(speed>=1)j+=this.restitution*speed/kn;
      car.impulse(nx*j+nz*f,0,nz*j-nx*f,s.x+rx,y,s.z+rz);
      s.yawRate=clamp(s.yawRate,-10,10)
    }
    if(broken)a[i+11]=-1;
    else{
      const push=skin-b.d;
      s.x+=nx*push;s.z+=nz*push;
      if(!speed)car.wake()
    }
    if(this.onHit&&(broken||speed>0&&speed>=this.minSpeed&&this._allow(car,i,time))){
      const e=this._event,A=cos(s.pitch),B=sin(s.pitch),U=cos(s.roll),V=sin(s.roll);
      e.id=i/stride;e.x=s.x+rx;e.y=y;e.z=s.z+rz;e.nx=nx;e.nz=nz;
      e.speed=speed;e.impulse=j;e.severity=min(1,speed*(broken?a[i+9]:1)/this.fullSpeed);
      e.broken=broken;e.time=time;e.fraction=fraction;
      local(e.point,rx,ry,rz,c,u,A,B,U,V,car.cg);
      local(e.inward,nx,0,nz,c,u,A,B,U,V,0);
      this.onHit(e,car)
    }
  }
  resolve(car,h,time=car.state.time){
    this.tested=this.candidates=0;this.limited=false;
    if(!this.count)return 0;
    check(h,1e-9,1);
    if(!Number.isFinite(time))throw RangeError('Bad vehicle contact time');
    // Vehicle integrates semi-implicitly and calls afterStep immediately.
    // Undo its last pose increment without copying any wheel or render state.
    const s=car.state,m=this._motion,b=this._best,endY=s.y;
    m.x=s.x-h*s.vx;m.z=s.z-h*s.vz;m.yaw=s.yaw-h*s.yawRate;
    let left=h,n=0,distance=0;
    for(;;){
      m.dx=left*s.vx;m.dz=left*s.vz;m.da=left*s.yawRate;m.dy=left*s.vy;
      m.low=endY-m.dy-car.cg+this.bottom;m.high=endY-m.dy-car.cg+this.top;
      if(!this._first(m)){
        if(!n)return 0;
        s.x=m.x+m.dx;s.z=m.z+m.dz;s.yaw=m.yaw+m.da;
        distance+=sqrt(m.dx*m.dx+m.dz*m.dz);
        break
      }
      const step=sqrt(m.dx*m.dx+m.dz*m.dz);
      if(!n)distance=s.distance-step;
      distance+=step*b.t;
      s.x=m.x+b.t*m.dx;s.z=m.z+b.t*m.dz;s.yaw=m.yaw+b.t*m.da;
      if(b.i===-2){this.limited=true;break}
      left*=1-b.t;s.y=endY-left*s.vy;
      this._respond(car,b,time-left,1-left/h);
      n++;
      if(left<=1e-10)break;
      if(n>=this.maxContacts){this.limited=true;break}
      m.x=s.x;m.z=s.z;m.yaw=s.yaw
    }
    s.y=endY;s.distance=max(0,distance);
    const c=cos(s.yaw),u=sin(s.yaw);
    s.speed=s.vz*c+s.vx*u;s.lateral=s.vx*c-s.vz*u;
    return n
  }
}
