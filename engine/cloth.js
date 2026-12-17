import {Box3,BufferAttribute,BufferGeometry,DynamicDrawUsage,Sphere,Vector3} from 'three';
import {FixedStep} from './time.js';

function range(n,min,max=Infinity){
  if(!Number.isFinite(n)||n<min||n>max)throw RangeError('Invalid cloth parameter');
  return n
}
function count(n,min,max){
  if(!Number.isSafeInteger(n))throw RangeError('Expected integer cloth parameter');
  return range(n,min,max)
}
function read(input,time,out){
  const v=typeof input==='function'?input(time,out.set(0,0,0))??out:input;
  if(v.x!==undefined)out.copy(v);else out.fromArray(v);
  if(!Number.isFinite(out.x+out.y+out.z)||!Number.isFinite(Math.fround(out.x)+Math.fround(out.y)+Math.fround(out.z)))throw RangeError('Invalid cloth vector');
  return out
}
function steps(quality){
  return quality==='low'?2:quality==='medium'?4:quality==='high'?6:count(quality,1,12)
}
// Each short XPBD step visits a distance constraint once, so its initial lambda is zero.
// Stiffness is the fraction corrected between two unit masses at the reference 240 Hz.
function compliance(k,n){return k===0?-1:2*(1/k-1)*(n/4)**2}
// Sweep a whole constraint family without allocating or storing an edge list.
function sweep(c,start,dir,skip,width,height,gap,rest,alpha){
  const p=c.positions,w=c.inverseMass,pins=c.pinnedRows;
  const free=1/(2+alpha),fixed=1/(1+alpha);
  let a=start,ra=Math.floor(start/c.cols),rb=Math.floor((start+gap)/c.cols);
  for(let row=0;row<height;row++,a+=skip,ra+=dir,rb+=dir){
    // Most rows contain only unit masses, including during a single-particle drag.
    if(!pins[ra]&&!pins[rb]){
      for(let col=0;col<width;col++,a+=dir){
        const i=3*a,j=i+3*gap;
        const x=p[i],y=p[i+1],z=p[i+2],x2=p[j],y2=p[j+1],z2=p[j+2];
        const dx=x2-x,dy=y2-y,dz=z2-z,d2=dx*dx+dy*dy+dz*dz;
        if(d2<1e-18)continue;
        const k=(1-rest/Math.sqrt(d2))*free;
        p[i]=x+dx*k;p[i+1]=y+dy*k;p[i+2]=z+dz*k;
        p[j]=x2-dx*k;p[j+1]=y2-dy*k;p[j+2]=z2-dz*k
      }
      continue
    }
    for(let col=0;col<width;col++,a+=dir){
      const b=a+gap,wa=w[a],wb=w[b],i=3*a,j=3*b;
      const dx=p[j]-p[i],dy=p[j+1]-p[i+1],dz=p[j+2]-p[i+2];
      const d2=dx*dx+dy*dy+dz*dz;
      if(d2<1e-18)continue;
      const k=(1-rest/Math.sqrt(d2))*(wa+wb===2?free:fixed),u=k*wa,v=k*wb;
      p[i]+=dx*u;p[i+1]+=dy*u;p[i+2]+=dz*u;
      p[j]-=dx*v;p[j+1]-=dy*v;p[j+2]-=dz*v
    }
  }
}
function solve(c,dir){
  const w=c.inverseMass,cols=c.cols,rows=c.rows,s=dir*cols;
  const x=c.dx,y=c.dy,d=c.diagonal,k=c.structural,b=c.flex,h=c.bias;
  const a=dir>0?0:w.length-1;
  if(b>=0){
    sweep(c,a,dir,2*dir,cols-2,rows,2*dir,2*x,b);
    sweep(c,a,dir,0,cols,rows-2,2*s,2*y,b)
  }
  if(h>=0){
    sweep(c,a,dir,dir,cols-1,rows-1,s+dir,d,h);
    sweep(c,a+dir,dir,dir,cols-1,rows-1,s-dir,d,h)
  }
  sweep(c,a,dir,0,cols,rows-1,s,y,k);
  sweep(c,a,dir,dir,cols-1,rows,dir,x,k)
}

// A nearly taut upper hem can sag transverse to its anchors. Slack spans stay free.
function cap(c){
  const p=c.positions,w=c.inverseMass,cols=c.cols,stretch=.2*(1-c.stiffness);
  let last=-1;
  for(let end=0;end<cols;end++){
    if(w[end])continue;
    const start=last;last=end;
    if(start<0||end-start<=1)continue;
    const len=(end-start)*c.dx,l=3*start,r=3*end;
    const dx=p[r]-p[l],dy=p[r+1]-p[l+1],dz=p[r+2]-p[l+2],d2=dx*dx+dy*dy+dz*dz;
    if(d2<len*len*.95)continue;
    const slack=Math.max(0,(1.001+stretch)*len*len-d2);
    for(let i=start+1;i<end;i++){
      const t=(i-start)/(end-start),j=3*i;
      const x=p[l]+dx*t,y=p[l+1]+dy*t,z=p[l+2]+dz*t;
      const dot=((p[j]-x)*dx+(p[j+1]-y)*dy+(p[j+2]-z)*dz)/d2;
      const u=p[j]-x-dx*dot,v=p[j+1]-y-dy*dot,q=p[j+2]-z-dz*dot;
      const ratio=Math.min(t,1-t),limit2=slack*ratio*ratio,s2=u*u+v*v+q*q;
      const k=s2>limit2?Math.sqrt(limit2/s2):1;
      p[j]=x+k*u;p[j+1]=y+k*v;p[j+2]=z+k*q
    }
  }
  if(last<0)return;
  // A chord to the top of a column cannot exceed the length of its unstretched path.
  const rest=(1.003+stretch)*c.dy;
  for(let row=1;row<c.rows;row++){
    const r=rest*row,r2=r*r;
    for(let col=0;col<cols;col++){
      const a=row*cols+col;if(!w[a])continue;
      const i=3*a,j=3*col;
      const dx=p[i]-p[j],dy=p[i+1]-p[j+1],dz=p[i+2]-p[j+2],d2=dx*dx+dy*dy+dz*dz;
      if(d2>r2){
        const t=r/Math.sqrt(d2);p[i]=p[j]+dx*t;p[i+1]=p[j+1]+dy*t;p[i+2]=p[j+2]+dz*t
      }
    }
  }
}
function predict(c){
  const p=c.positions,old=c.previous,w=c.inverseMass,n=c.normals;
  const h=c.h,drag=c.drag,retain=c.retain,limit=c.maxSpeed*h;
  const ax=c.accel.x*h*h,ay=c.accel.y*h*h,az=c.accel.z*h*h;
  const wx=c.air.x*h,wy=c.air.y*h,wz=c.air.z*h;
  for(let i=0,j=0;i<w.length;i++,j+=3){
    if(!w[i])continue;
    const x=p[j],y=p[j+1],z=p[j+2],nx=n[j],ny=n[j+1],nz=n[j+2];
    let u=(x-old[j])*retain,v=(y-old[j+1])*retain,q=(z-old[j+2])*retain;
    // Signed normal pressure. Using relative displacement folds dt squared into drag.
    const relative=(wx-u)*nx+(wy-v)*ny+(wz-q)*nz;
    const pressure=relative*Math.min(1,drag*Math.abs(relative));
    u+=ax+nx*pressure;v+=ay+ny*pressure;q+=az+nz*pressure;
    const speed2=u*u+v*v+q*q;
    if(speed2>limit*limit){const f=limit/Math.sqrt(speed2);u*=f;v*=f;q*=f}
    old[j]=x;old[j+1]=y;old[j+2]=z;
    p[j]=x+u;p[j+1]=y+v;p[j+2]=z+q
  }
}

function collide(c,left){
  const p=c.positions,old=c.previous,w=c.inverseMass,balls=c.balls,floor=c.floor,slip=1-c.friction;
  if(floor!==-Infinity)for(let i=0,j=0;i<w.length;i++,j+=3){
    if(!w[i]||p[j+1]>=floor)continue;
    p[j+1]=old[j+1]=floor;
    old[j]+=c.friction*(p[j]-old[j]);old[j+2]+=c.friction*(p[j+2]-old[j+2])
  }
  for(let k=0;k<c.ballCount*8;k+=8){
    const u=balls[k+4],v=balls[k+5],q=balls[k+6];
    const x=balls[k]-left*u,y=balls[k+1]-left*v,z=balls[k+2]-left*q;
    // Allow for the chord between particles on coarse triangles.
    const radius=balls[k+3]-left*balls[k+7],surface=radius+c.thickness;
    const r2=Math.max(surface*surface,radius*radius+.30*c.diagonal*c.diagonal),r=Math.sqrt(r2);
    for(let i=0,j=0;i<w.length;i++,j+=3){
      const dx=p[j]-x;if(!w[i]||Math.abs(dx)>=r)continue;
      const dy=p[j+1]-y,dz=p[j+2]-z,d2=dx*dx+dy*dy+dz*dz;
      if(d2>=r2)continue;
      const f=d2>1e-18?1/Math.sqrt(d2):0;
      let nx=dx*f,ny=dy*f,nz=f?dz*f:1;
      // When a sphere intersects the ground, project onto their contact circle.
      if(y+r*ny<floor&&Math.abs(floor-y)<r){
        ny=(floor-y)/r;
        const lateral=Math.sqrt(1-ny*ny),len=Math.sqrt(dx*dx+dz*dz);
        nx=len?dx*lateral/len:0;nz=len?dz*lateral/len:lateral
      }
      const vx=p[j]-old[j]-u,vy=p[j+1]-old[j+1]-v,vz=p[j+2]-old[j+2]-q;
      const dot=vx*nx+vy*ny+vz*nz;
      p[j]=x+nx*r;p[j+1]=y+ny*r;p[j+2]=z+nz*r;
      old[j]=p[j]-u-slip*(vx-dot*nx);
      old[j+1]=p[j+1]-v-slip*(vy-dot*ny);
      old[j+2]=p[j+2]-q-slip*(vz-dot*nz)
    }
  }
}

// Central differences inside the grid, one-sided differences along the boundary.
// Update culling bounds and the sleep measurement in the same pass.
function publish(c){
  const p=c.positions,n=c.normals,last=c.snapshot,cols=c.cols,rows=c.rows,s=cols*3;
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity,max2=0;
  for(let row=0,j=0;row<rows;row++){
    for(let col=0;col<cols;col++,j+=3){
      const x=p[j],y=p[j+1],z=p[j+2];
      x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);z0=Math.min(z,z0);z1=Math.max(z,z1);
      const dx=x-last[j],dy=y-last[j+1],dz=z-last[j+2];
      max2=Math.max(max2,dx*dx+dy*dy+dz*dz);
      last[j]=x;last[j+1]=y;last[j+2]=z;
      const a=col?j-3:j,b=col+1<cols?j+3:j,u=row?j-s:j,d=row+1<rows?j+s:j;
      const hx=p[b]-p[a],hy=p[b+1]-p[a+1],hz=p[b+2]-p[a+2];
      const vx=p[u]-p[d],vy=p[u+1]-p[d+1],vz=p[u+2]-p[d+2];
      const nx=hy*vz-hz*vy,ny=hz*vx-hx*vz,nz=hx*vy-hy*vx,len2=nx*nx+ny*ny+nz*nz;
      if(len2>1e-20){
        const scale=1/Math.sqrt(len2);
        n[j]=nx*scale;n[j+1]=ny*scale;n[j+2]=nz*scale
      }
    }
  }
  const geo=c.geometry,bb=geo.boundingBox,bs=geo.boundingSphere;
  bb.min.set(x0,y0,z0);bb.max.set(x1,y1,z1);bb.getCenter(bs.center);bs.radius=bs.center.distanceTo(bb.max);
  geo.attributes.position.needsUpdate=true;geo.attributes.normal.needsUpdate=true;
  c.dirty=false;return max2
}

function grid(c,top){
  const {cols,rows,positions:p,normals:n}=c;
  const uv=new Float32Array(2*cols*rows),indices=new Uint16Array(6*(cols-1)*(rows-1));
  for(let row=0,i=0,k=0;row<rows;row++)for(let col=0;col<cols;col++,i++){
    p[3*i]=top.x-c.width*.5+col*c.dx;p[3*i+1]=top.y-row*c.dy;p[3*i+2]=top.z;
    n[3*i+2]=1;uv[2*i]=col/(cols-1);uv[2*i+1]=1-row/(rows-1);
    if(col+1===cols||row+1===rows)continue;
    indices[k++]=i;indices[k++]=i+cols;indices[k++]=i+1;
    indices[k++]=i+1;indices[k++]=i+cols;indices[k++]=i+cols+1
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new BufferAttribute(p,3).setUsage(DynamicDrawUsage));
  geo.setAttribute('normal',new BufferAttribute(n,3).setUsage(DynamicDrawUsage));
  geo.setAttribute('uv',new BufferAttribute(uv,2));geo.setIndex(new BufferAttribute(indices,1));
  geo.boundingBox=new Box3();geo.boundingSphere=new Sphere();return geo
}

export class Cloth{
  constructor({cols=24,rows=14,width=2.3,height=1.3,origin=[0,2,0],pins='top',
    quality='medium',stiffness=1,shear=.72,bend=.18,gravity=new Vector3(0,-9.81,0),wind=new Vector3(),
    drag=.85,damping=2.6,maxSpeed=18,spheres=[],ground=0,thickness=.005,friction=.22,
    sleep=true,sleepSpeed=.018,sleepAfter=.45,maxSteps=3,maxSpheres=8,maxBytes=2097152}={}){
    this.cols=count(cols,2,65535);this.rows=count(rows,2,65535);
    const n=count(cols*rows,4,65535);this.maxSpheres=count(maxSpheres,0,32);
    this.bytes=n*60+rows*2+(cols-1)*(rows-1)*12+maxSpheres*32;
    if(this.bytes>count(maxBytes,0,Number.MAX_SAFE_INTEGER))throw RangeError('Cloth data budget exceeded');
    this.width=range(width,.0001,3.4e38);this.height=range(height,.0001,3.4e38);
    this.dx=width/(cols-1);this.dy=height/(rows-1);this.diagonal=Math.hypot(this.dx,this.dy);
    this.stiffness=range(stiffness,.0001,1);this.shear=range(shear,0,1);this.bend=range(bend,0,1);
    this.drag=range(drag,0);this.damping=range(damping,0);this.maxSpeed=range(maxSpeed,.001);
    this.thickness=range(thickness,0,3.4e38);this.friction=range(friction,0,1);
    this.allowSleep=sleep;this.sleepSpeed=range(sleepSpeed,0);this.sleepAfter=range(sleepAfter,0);
    this.clock=new FixedStep({hz:60,maxSteps:count(maxSteps,1,16)});
    this.positions=new Float32Array(3*n);this.previous=new Float32Array(3*n);
    this.snapshot=new Float32Array(3*n);this.normals=new Float32Array(3*n);
    this.inverseMass=new Float32Array(n).fill(1);this.pinnedRows=new Uint16Array(rows);
    this.spheres=spheres;this.balls=new Float32Array(8*maxSpheres);this.ballCount=0;this.ballRefs=new Array(maxSpheres);
    this.wind=wind;this.gravity=gravity;this.ground=ground;
    this.tmp=new Vector3();this.air=new Vector3();this.accel=new Vector3();
    this.geometry=grid(this,read(origin,0,this.tmp));this.previous.set(this.positions);
    this.hooks=[];this.bindings=new Map();this.ticks=0;this.direction=1;this.closed=false;
    this.setQuality(quality);
    if(pins==='top')for(let i=0;i<cols;i++)this.pin(i);
    else if(pins==='corners')this.pin(0).pin(cols-1);
    else if(pins!=='none')for(const i of pins)this.pin(i);
    this.sample(0);publish(this);
    this.tick=(dt,time)=>this.step(dt,time)
  }
  check(){if(this.closed)throw Error('Cloth disposed')}
  index(col,row){return count(row,0,this.rows-1)*this.cols+count(col,0,this.cols-1)}
  uvIndex(u,v){
    return this.index(Math.round(range(u,0,1)*(this.cols-1)),Math.round((1-range(v,0,1))*(this.rows-1)))
  }
  point(i,target=new Vector3()){return target.fromArray(this.positions,3*count(i,0,this.inverseMass.length-1))}
  setQuality(quality){
    this.check();const n=steps(quality);
    if(this.substeps===n)return this;
    if(this.substeps){
      const p=this.positions,v=this.previous,ratio=this.substeps/n;
      for(let i=0;i<p.length;i++)v[i]=p[i]-(p[i]-v[i])*ratio
    }
    this.substeps=n;this.h=1/(60*n);this.retain=Math.exp(-this.damping*this.h);
    this.structural=compliance(this.stiffness,n);this.flex=compliance(this.bend,n);this.bias=compliance(this.shear,n);
    return this.wake()
  }
  pin(i,target=this.point(i)){return this.bind(i,'pin',target)}
  unpin(i){return this.bind(i,'pin',null)}
  grab(i,target=this.point(i)){return this.bind(i,'grab',target)}
  release(i){return this.bind(i,'grab',null)}
  bind(i,kind,target){
    this.check();count(i,0,this.inverseMass.length-1);
    let a=this.bindings.get(i);
    if(!a&&!target)return this;
    const active=kind==='grab'?target??a?.pin:a?.grab??target;
    if(active)read(active,this.clock.time,this.tmp);
    if(!a){a={i};this.bindings.set(i,a);this.hooks.push(a);this.pinnedRows[Math.floor(i/this.cols)]++}
    a[kind]=target;
    if(active){
      this.inverseMass[i]=0;this.tmp.toArray(this.positions,3*i);this.tmp.toArray(this.previous,3*i);
      this.dirty=true
    }else{
      this.inverseMass[i]=1;this.pinnedRows[Math.floor(i/this.cols)]--;
      this.bindings.delete(i);this.hooks.splice(this.hooks.indexOf(a),1)
    }
    return this.wake()
  }
  wake(){this.asleep=false;this.quiet=0;return this}
  sleep(){this.asleep=true;this.previous.set(this.positions);return this}
  sample(time){
    const t=this.tmp,n=this.substeps,p=this.positions;
    read(this.wind,time,t);let changed=!this.air.equals(t);this.air.copy(t);
    read(this.gravity,time,t);if(!this.accel.equals(t))changed=true;this.accel.copy(t);
    const floor=this.ground==null?-Infinity:range(this.ground,-3.4e38,3.4e38)+this.thickness;
    if(floor!==this.floor)changed=true;this.floor=floor;
    for(let i=0;i<this.hooks.length;i++){
      const a=this.hooks[i],j=a.i*3;
      read(a.grab??a.pin,time,t);
      a.x=Math.fround(t.x);a.y=Math.fround(t.y);a.z=Math.fround(t.z);
      a.u=(a.x-p[j])/n;a.v=(a.y-p[j+1])/n;a.q=(a.z-p[j+2])/n;
      if(a.u||a.v||a.q)changed=true
    }
    const balls=this.balls,length=count(this.spheres.length,0,this.maxSpheres);
    if(this.ballCount!==length)changed=true;
    for(let i=0,k=0;i<length;i++,k+=8){
      const s=this.spheres[i];read(s.center,time,t);
      const x=Math.fround(t.x),y=Math.fround(t.y),z=Math.fround(t.z),r=Math.fround(range(s.radius,.00001,3.4e38));
      const d=this.ballRefs[i]===s?1/n:0;this.ballRefs[i]=s;
      if(!d||x!==balls[k]||y!==balls[k+1]||z!==balls[k+2]||r!==balls[k+3])changed=true;
      balls[k+4]=(x-balls[k])*d;balls[k+5]=(y-balls[k+1])*d;
      balls[k+6]=(z-balls[k+2])*d;balls[k+7]=(r-balls[k+3])*d;
      balls[k]=x;balls[k+1]=y;balls[k+2]=z;balls[k+3]=r
    }
    for(let i=length;i<this.ballCount;i++)this.ballRefs[i]=null;
    this.ballCount=length;return changed
  }
  step(dt,time){
    if(this.sample(time))this.wake();
    if(this.asleep)return;
    const p=this.positions,old=this.previous;
    for(let left=this.substeps-1;left>=0;left--){
      for(let i=0;i<this.hooks.length;i++){
        const a=this.hooks[i],j=a.i*3;
        p[j]=old[j]=a.x-a.u*left;p[j+1]=old[j+1]=a.y-a.v*left;p[j+2]=old[j+2]=a.z-a.q*left
      }
      predict(this);solve(this,this.direction);this.direction=-this.direction;cap(this);collide(this,left)
    }
    this.ticks++;
    const max2=publish(this);
    if(this.allowSleep&&max2<=(this.sleepSpeed*dt)**2){
      this.quiet+=dt;if(this.quiet>=this.sleepAfter)this.sleep()
    }else this.quiet=0
  }
  advance(dt){
    this.check();range(dt,0);
    const allowed=Math.min(.25,dt);this.clock.dropped+=dt-allowed;
    const alpha=this.clock.advance(allowed,this.tick);
    if(this.dirty)publish(this);
    return alpha
  }
  report(){
    const p=this.positions,w=this.inverseMass,b=this.balls;
    let stretch=0,penetration=0;
    for(let i=0,j=0;i<w.length;i++,j+=3){
      const x=p[j],y=p[j+1],z=p[j+2],k=j+3*this.cols;
      if((i+1)%this.cols)stretch=Math.max(stretch,Math.hypot(x-p[j+3],y-p[j+4],z-p[j+5])/this.dx-1);
      if(k<p.length)stretch=Math.max(stretch,Math.hypot(x-p[k],y-p[k+1],z-p[k+2])/this.dy-1);
      if(!w[i])continue;
      penetration=Math.max(penetration,this.floor-y);
      for(let l=0;l<this.ballCount*8;l+=8){
        penetration=Math.max(penetration,b[l+3]+this.thickness-Math.hypot(x-b[l],y-b[l+1],z-b[l+2]))
      }
    }
    return {vertices:w.length,triangles:this.geometry.index.count/3,bytes:this.bytes,
      ticks:this.ticks,substeps:this.substeps,dropped:this.clock.dropped,asleep:this.asleep,stretch,penetration}
  }
  dispose(){
    if(this.closed)return;this.closed=true;this.geometry.dispose();
    this.hooks.length=this.ballRefs.length=0;this.bindings.clear();this.spheres=this.wind=this.gravity=null
  }
}
