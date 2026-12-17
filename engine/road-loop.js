import {clamp,lerp,TAU} from './math.js';

export const wrap=(s,length)=>s<0?(s%length+length)%length:s%length;
export const deltaAlong=(a,b,length)=>wrap(a-b+length*.5,length)-length*.5;
const chord=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);

// Centripetal cubic Hermite knots. Y and crossfall share the horizontal
// parameter so all road geometry and all four contact patches agree.
function path(knots,spacing,precision){
  const n=knots.length,dense=[];
  let length=0,previous;
  const m=[],h=[];
  for(let i=0;i<n;i++){
    const a=knots[(i+n-1)%n],b=knots[i],c=knots[(i+1)%n],d=knots[(i+2)%n];
    const p=Math.sqrt(chord(a,b)),q=Math.sqrt(chord(b,c)),r=Math.sqrt(chord(c,d));
    const steps=Math.ceil(q*q/precision);
    if(!p||!q||!r||steps+dense.length>500000)throw RangeError('Degenerate or oversized road loop');
    for(let f=0;f<4;f++){
      m[f]=q*((b[f]-a[f])/p-(c[f]-a[f])/(p+q)+(c[f]-b[f])/q);
      h[f]=q*((c[f]-b[f])/q-(d[f]-b[f])/(q+r)+(d[f]-c[f])/r)
    }
    for(let j=0;j<steps;j++){
      const t=j/steps,v=1-t,k=t*t*(3-2*t);
      const point=[];
      for(let f=0;f<4;f++){
        point.push(lerp(b[f],c[f],k)+t*v*(v*m[f]-t*h[f]))
      }
      if(previous)length+=chord(previous,point);
      point.push(length);dense.push(point);previous=point
    }
  }
  length+=chord(previous,dense[0]);
  dense.push([...knots[0],length]);
  const count=Math.max(8,Math.ceil(length/spacing)),ds=length/count,nodes=[];
  if(!Number.isFinite(count)||count>250000)throw RangeError('Too many road stations');
  for(let i=0,j=0;i<count;i++){
    const s=i*ds;
    while(dense[j+1][4]<s)j++;
    const a=dense[j],b=dense[j+1],f=(s-a[4])/(b[4]-a[4]);
    nodes.push({s,x:lerp(a[0],b[0],f),y:lerp(a[1],b[1],f),z:lerp(a[2],b[2],f),
      bank:Math.tan(lerp(a[3],b[3],f)*Math.PI/180)})
  }
  for(let i=0;i<count;i++){
    const a=nodes[(i+count-1)%count],b=nodes[i],c=nodes[(i+1)%count];
    const d=Math.hypot(c.x-a.x,c.z-a.z);
    if(d<1e-8)throw RangeError('Degenerate road tangent');
    b.tx=(c.x-a.x)/d;b.tz=(c.z-a.z)/d;
    b.grade=(c.y-a.y)/d;b.change=(c.bank-a.bank)/d;
    b.ax=c.x-b.x;b.az=c.z-b.z;b.inv=1/(b.ax*b.ax+b.az*b.az);
    if(!Number.isFinite(b.inv))throw RangeError('Degenerate road segment')
  }
  for(let i=0;i<count;i++){
    const a=nodes[(i+count-2)%count],c=nodes[(i+2)%count];
    nodes[i].curve=Math.atan2(c.tx*a.tz-c.tz*a.tx,c.tx*a.tx+c.tz*a.tz)/(4*ds)
  }
  return {length,nodes,ds,count}
}

export class RoadLoop {
  constructor(knots,{spacing=1.85,precision=.85,margin=20,cellSize=32}={}){
    if(!Array.isArray(knots)||knots.length<3||knots.length>50000||
       ![spacing,precision,margin,cellSize].every(Number.isFinite)||spacing<=0||precision<=0||margin<0||cellSize<=0)
      throw RangeError('Invalid road loop');
    const points=knots.map(p=>{
      if(!Array.isArray(p)||(p.length!==3&&p.length!==4)||!p.every(Number.isFinite)||
        p.some(x=>Math.abs(x)>1e8)||Math.abs(p[3]??0)>=89)throw RangeError('Invalid [x, y, z, bankDegrees]');
      return p.length===4?p:[...p,0]
    });
    Object.assign(this,path(points,spacing,precision));
    this._point={};this._cells=new Map();this._cell=cellSize;this._safe=margin*margin;
    // Include each segment's entire projection corridor. Outside the
    // corridor a full search gives an exact nearest point even in bends.
    const Index=this.count<=65535?Uint16Array:Uint32Array;
    let links=0;
    for(let i=0;i<this.count;i++){
      const n=this.nodes[i],b=this.nodes[(i+1)%this.count];
      const x0=Math.floor((Math.min(n.x,b.x)-margin)/cellSize),x1=Math.floor((Math.max(n.x,b.x)+margin)/cellSize);
      const z0=Math.floor((Math.min(n.z,b.z)-margin)/cellSize),z1=Math.floor((Math.max(n.z,b.z)+margin)/cellSize);
      links+=(x1-x0+1)*(z1-z0+1);
      if(!Number.isSafeInteger(links)||links>1000000||![x0,x1,z0,z1].every(Number.isSafeInteger))
        throw RangeError('Road index too large, increase cellSize');
      for(let j=z0;j<=z1;j++){
        let row=this._cells.get(j);
        if(!row)this._cells.set(j,row=new Map());
        for(let k=x0;k<=x1;k++){
          let items=row.get(k);
          if(!items)row.set(k,items=[]);
          items.push(i)
        }
      }
    }
    for(const row of this._cells.values())for(const [key,list] of row)row.set(key,new Index(list));
    this.indexBytes=links*Index.BYTES_PER_ELEMENT
  }
  // Positive offset is to the driver's left, positive heading turns towards +X.
  at(s,u=0,out={}){
    if(!Number.isFinite(s+u))throw RangeError('Invalid station');
    s=wrap(s,this.length);
    const k=s/this.ds,i=Math.min(this.count-1,Math.floor(k)),t=k-i;
    const a=this.nodes[i],b=this.nodes[i+1]||this.nodes[0];
    const tx=lerp(a.tx,b.tx,t),tz=lerp(a.tz,b.tz,t),inv=1/Math.sqrt(tx*tx+tz*tz);
    out.tx=tx*inv;out.tz=tz*inv;
    out.x=a.x+a.ax*t+out.tz*u;out.z=a.z+a.az*t-out.tx*u;
    out.bank=lerp(a.bank,b.bank,t);out.grade=lerp(a.grade,b.grade,t);out.change=lerp(a.change,b.change,t);
    out.y=lerp(a.y,b.y,t)+u*out.bank;
    out.curve=lerp(a.curve,b.curve,t);
    out.s=s;out.u=u;
    return out
  }
  project(x,z,out={}){
    if(!Number.isFinite(x+z))throw RangeError('Invalid position');
    const cell=this._cell;
    let cells=this._cells.get(Math.floor(z/cell))?.get(Math.floor(x/cell));
    let best=Infinity,at=0;
    for(;;){
      const size=cells?cells.length:this.count;
      for(let j=0;j<size;j++){
        const i=cells?cells[j]:j,p=this.nodes[i],dx=x-p.x,dz=z-p.z;
        const t=clamp((dx*p.ax+dz*p.az)*p.inv);
        const a=dx-t*p.ax,b=dz-t*p.az,d=a*a+b*b;
        if(d<best){best=d;at=i+t}
      }
      if(!cells||best<=this._safe)break;
      cells=null;best=Infinity
    }
    this.at(at*this.ds,0,out);
    out.u=(x-out.x)*out.tz-(z-out.z)*out.tx;
    return out
  }
  // An inexpensive distant terrain approximation, never used for tyres.
  coarse(x,z,pt={},stride=7,reach=7){
    if(!(Number.isInteger(stride)&&stride>0&&Number.isFinite(x+z+reach)&&reach>=0))throw RangeError('Invalid projection');
    const node=this.nodes;
    let best=Infinity,index=0;
    for(let i=0;i<node.length;i+=stride){
      const p=node[i],d=(x-p.x)**2+(z-p.z)**2;
      if(d<best){best=d;index=i}
    }
    const p=node[index],s=p.s+clamp((x-p.x)*p.tx+(z-p.z)*p.tz,-reach,reach);
    this.at(s,0,pt);
    pt.u=(x-pt.x)*pt.tz-(z-pt.z)*pt.tx;
    return pt
  }
  surface(bed,x,z,out={},half=0,curb=0){
    const p=this.project(x,z,this._point),u=p.u,s=p.s;
    bed.sample(u,s,out);
    let tangent=p.grade+p.change*u+out.dz,slope=p.bank+out.dx;
    out.height+=p.y+p.bank*u;
    const edge=curb>0?(Math.abs(u)-half)/curb:0;
    if(edge>0&&edge<1){
      const f=edge*Math.PI,phase=s*TAU/2;
      const w=Math.sin(f)**2,bump=.031-.009*Math.cos(phase);
      out.height+=w*bump;
      slope+=Math.sign(u)*Math.PI/curb*Math.sin(2*f)*bump;
      tangent+=w*.009*Math.PI*Math.sin(phase);
      out.roughness=lerp(out.roughness,.46,w)
    }
    tangent/=Math.max(.4,1-p.curve*u);
    out.dx=p.tx*tangent+p.tz*slope;
    out.dz=p.tz*tangent-p.tx*slope;
    return out
  }
}

export function speedEnvelope(track,{maxSpeed=32,lateral=4,braking=5,acceleration=3,window=5}={}){
  const n=track.count,ds=track.ds,nodes=track.nodes;
  if(![maxSpeed,lateral,braking,acceleration].every(x=>Number.isFinite(x)&&x>=0)||
     !Number.isInteger(window)||window<0||window>256||!Number.isInteger(n)||n<1||n>250000||
     nodes?.length!==n||!Number.isFinite(ds)||ds<=0)throw RangeError('Invalid speed envelope');
  // Advance a running curvature sum instead of rereading a full window at
  // every station. The window may wrap the entire course more than once.
  const a=new Float32Array(n),span=2*window+1;
  let left=(n-window%n)%n,right=left,sum=0,slow=0;
  for(let i=0;i<span;i++){
    sum+=nodes[right].curve;
    if(++right===n)right=0
  }
  for(let i=0;i<n;i++){
    a[i]=Math.min(maxSpeed,Math.sqrt(lateral/Math.max(.0001,Math.abs(sum/span))));
    if(!Number.isFinite(a[i]))throw RangeError('Invalid speed limit');
    if(a[i]<a[slow])slow=i;
    sum+=nodes[right].curve-nodes[left].curve;
    if(++right===n)right=0;
    if(++left===n)left=0
  }
  // The global minimum cannot be reduced by a nonnegative acceleration.
  // Start there, so each pass visits every other station exactly once.
  const stop=2*ds*braking,go=2*ds*acceleration;
  for(let i=slow,j=1;j<n;j++){
    const cap=a[i]*a[i]+stop;
    if(--i<0)i=n-1;
    if(a[i]*a[i]>cap)a[i]=Math.sqrt(cap)
  }
  for(let i=slow,j=1;j<n;j++){
    const cap=a[i]*a[i]+go;
    if(++i===n)i=0;
    if(a[i]*a[i]>cap)a[i]=Math.sqrt(cap)
  }
  return a
}

export function pursuitSteering(pose,dx,dz,car,speed=pose.speed){
  const cross=dx*Math.cos(pose.yaw)-dz*Math.sin(pose.yaw);
  const turn=Math.atan(2*car.wheelbase*cross/Math.max(1,dx*dx+dz*dz));
  return clamp(turn*(1+car.steerFalloff*speed*speed)/car.steering,-1,1)
}

// Pure pursuit in the driver's frame. Heading changes ahead set a speed
// target. The solver still owns steering response, traction and braking.
export class ForwardGuide {
  constructor(sample,{wheelbase=2.688,steering=.59,steerFalloff=.012,cruise=14,boost=4.4}={}){
    if(typeof sample!=='function'||![wheelbase,steering,steerFalloff,cruise,boost].every(Number.isFinite)||
       wheelbase<=0||steering<=0||steerFalloff<0||cruise<=0||boost<0)throw RangeError('Invalid path guide');
    this.wheelbase=wheelbase;this.steering=steering;this.steerFalloff=steerFalloff;
    this.cruise=cruise;this.boost=boost;this.sample=sample;
    this.line={};this.aim={};this.next={};this.far={}
  }
  update(pose,world,stopZ,out={}){
    const {line,aim,next,far,sample}=this;
    if(!Number.isFinite(stopZ+pose.x+pose.yaw+pose.speed+pose.z))throw RangeError('Invalid guide pose');
    const v=Math.max(0,pose.speed),z=pose.z;
    const ahead=6+.31*v;
    sample(world,z,line);
    sample(world,z+ahead,aim);
    sample(world,z+2*ahead,next);
    sample(world,z+3*ahead,far);
    out.steer=pursuitSteering(pose,aim.x-pose.x,ahead,this,v);
    const bend=Math.max(Math.abs(aim.yaw-line.yaw),Math.abs(next.yaw-aim.yaw),Math.abs(far.yaw-next.yaw))/ahead;
    const wet=clamp(pose.wheels?.[0]?.wetness??world?.wetness??0);
    const cruise=this.cruise+this.boost*(1-wet)*clamp(1-bend*130);
    // Target 2.2 m/s^2 of deceleration. Ease off at walking pace and hold
    // the foot brake once the destination has been reached.
    const left=stopZ-z;
    const goal=Math.min(cruise,Math.sqrt(Math.max(0,4.4*left)),.35+.9*left);
    const demand=.38*(goal-v)+(goal<cruise&&left>1?-.12:.3);
    out.reverse=false;
    out.handbrake=0;
    out.throttle=left<=.19?0:clamp(demand);
    out.brake=left<=.19?1:clamp(-.48*demand);
    return out
  }
}
