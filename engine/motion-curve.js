// A continuous presentation track for an existing metric lane. Physics keeps
// its exact distances, reservations and line segments. Smooth only rendering.
// Each cubic span has three neighbours in common with the next, so position,
// direction and curvature agree at every join. End triples extend straight.
export class MotionCurve {
  constructor(lane,{spacing=1.45,start,end}={}){
    const L=this.length=lane.length;
    if(!Number.isFinite(L)||L<=0||!Number.isFinite(spacing)||spacing<=0)
      throw RangeError('Expected positive lane length and control spacing');
    const n=this.count=Math.max(6,Math.ceil(L/spacing)),h=this.step=L/n;
    if(n>1048576||!h)throw RangeError('Motion curve is too large or small');
    const p=this.points=new Float64Array((n+3)*3),point={};
    for(let i=0;i<=n;i++){
      const a=lane.sample(i===n?L:i*h,point),k=(i+1)*3;
      p[k]=a.x;p[k+1]=a.y;p[k+2]=a.z;
      if(!Number.isFinite(a.x+a.y+a.z))throw RangeError('Invalid control point')
    }
    const join=(k,[x,y,z])=>{
      const size=Math.hypot(x,y,z);
      if(!Number.isFinite(size)||!size)throw RangeError('Invalid join tangent');
      const s=h/size;
      for(const d of [-3,3]){
        const v=d<0?-s:s;
        p[k+d]=p[k]+x*v;p[k+1+d]=p[k+1]+y*v;p[k+2+d]=p[k+2]+z*v
      }
    };
    // Default tangents follow the first and last control polygon edges.
    join(3,start??[p[6]-p[3],p[7]-p[4],p[8]-p[5]]);
    const j=(n+1)*3;
    join(j,end??[p[j]-p[j-3],p[j+1]-p[j-2],p[j+2]-p[j-1]])
  }
  sample(distance,out={}){
    if(!Number.isFinite(distance))throw RangeError('Invalid travel distance');
    const p=this.points,n=this.count;
    const s=Math.max(0,Math.min(distance,this.length)),u=s/this.step;
    const i=Math.min(n-1,Math.floor(u)),k=i*3,t=Math.min(1,u-i),a=1-t;
    const b0=a*a*a/6,b1=(4+t*t*(3*t-6))/6,b2=(4+a*a*(3*a-6))/6,b3=t*t*t/6;
    const d0=-a*a*.5,d1=t*(1.5*t-2),d2=a*(2-1.5*a),d3=t*t*.5;
    const x=d0*p[k]+d1*p[k+3]+d2*p[k+6]+d3*p[k+9];
    const y=d0*p[k+1]+d1*p[k+4]+d2*p[k+7]+d3*p[k+10];
    const z=d0*p[k+2]+d1*p[k+5]+d2*p[k+8]+d3*p[k+11];
    const xz=x*x+z*z,m=Math.sqrt(xz+y*y);
    if(!(m>0))throw RangeError('Curve turns back on itself');
    const r=1/m;
    out.dx=x*r;out.dy=y*r;out.dz=z*r;
    const d=distance-s;
    out.x=b0*p[k]+b1*p[k+3]+b2*p[k+6]+b3*p[k+9]+out.dx*d;
    out.y=b0*p[k+1]+b1*p[k+4]+b2*p[k+7]+b3*p[k+10]+out.dy*d;
    out.z=b0*p[k+2]+b1*p[k+5]+b2*p[k+8]+b3*p[k+11]+out.dz*d;
    out.yaw=Math.atan2(x,z);out.pitch=Math.atan2(y,Math.sqrt(xz));
    return out
  }
}
