import {Vector4} from 'three';

const clamp01=v=>v<0?0:(v>1?1:v);

// Analytic soft ray-vs-capsule sun filter; spheres are zero-length capsules.
function buildHeader(n){
  return `
uniform vec4 saltRayA[${n}];
uniform vec4 saltRayB[${n}];
uniform float saltRaySoft;
vec3 tintAt(vec3 P){
  if(saltRaySoft==0.){
    for(int i=0;i<${n};i++){
      vec4 A=saltRayA[i]; float r=A.w;
      if(r<=0.)continue;
      vec4 B=saltRayB[i];
      vec3 pa=P-A.xyz, E=B.xyz;
      float t0=-dot(pa,saltSun), te=dot(E,saltSun);
      if(max(t0,t0+te)<=0.)continue;
      vec3 paP=cross(pa,saltSun), eP=cross(E,saltSun);
      float ep2=dot(eP,eP);
      float u=ep2>0.?clamp(dot(paP,eP)/ep2,0.,1.):float(te>0.);
      if(t0+u*te<=0.)continue;
      vec3 h=eP*u-paP; float r2=r*r;
      if(dot(h,h)>=r2)continue;
      float u0=B.w>0.?clamp(dot(pa,E)/B.w,0.,1.):0.;
      vec3 d0=pa-E*u0;
      if(dot(d0,d0)>=r2*.9999)return vec3(0.);
    }
    return vec3(1.);
  }
  float vis=1.;
  for(int i=0;i<${n};i++){
    vec4 A=saltRayA[i];
    float r=A.w;
    if(r<=0.)continue;
    vec4 B=saltRayB[i];
    vec3 pa=P-A.xyz, E=B.xyz;
    float ee=B.w;
    float u0=ee>0.?clamp(dot(pa,E)/ee,0.,1.):0.;
    vec3 d0=pa-E*u0;
    if(dot(d0,d0)<r*r*.9999)continue;
    vec3 ap=-pa;
    float t0=dot(ap,saltSun), te=dot(E,saltSun), t1=t0+te;
    if(max(t0,t1)<=0.)continue;
    float best=1., uMid=-1.;
    if(ee>0.){
      vec3 apP=ap-t0*saltSun, eP=E-te*saltSun, V=t0*eP-te*apP;
      float vv=dot(V,V), disc=vv-r*r*te*te;
      if(disc>1.e-12*vv){
        float K=r*te*abs(dot(cross(ap,E),saltSun))/sqrt(disc);
        float num=dot(apP,V)+K*t0, den=dot(eP,V)+K*te;
        if(den*num<0.&&abs(num)<abs(den))uMid=-num/den;
      }
    }
    for(int k=0;k<3;k++){
      if(k>0&&ee<=0.)break;
      float u=k==0?0.:(k==1?1.:uMid);
      if(u<0.)continue;
      float t=t0+u*te;
      if(t<=0.)continue;
      vec3 q=ap+E*u;
      float h=length(q-t*saltSun);
      float p=saltRaySoft*t;
      float c=p>1.e-7?clamp((min(r,h+p)-max(-r,h-p))/(2.*p),0.,1.):(h<r?1.:0.);
      best=min(best,1.-c*c*(3.-2.*c));
    }
    vis*=best;
  }
  return vec3(vis);
}
`;
}

export class RayShadows {
  constructor({capacity=2,softness=.018}={}){
    if(!Number.isInteger(capacity)||capacity<1||capacity>64)throw RangeError('Bad ray shadow capacity');
    if(!Number.isFinite(softness)||softness<0)throw RangeError('Bad ray shadow softness');
    this.capacity=capacity;

    this._a=Array.from({length:capacity},()=>new Vector4(0,0,0,0));
    this._b=Array.from({length:capacity},()=>new Vector4(0,0,0,0));
    this.uniforms={saltRayA:{value:this._a},saltRayB:{value:this._b},saltRaySoft:{value:softness}};
    this.header=buildHeader(capacity);
  }
  get softness(){return this.uniforms.saltRaySoft.value}
  set softness(v){
    if(!Number.isFinite(v)||v<0)throw RangeError('Bad ray shadow softness');
    this.uniforms.saltRaySoft.value=v
  }
  set(i,a,b,radius){
    if(!Number.isInteger(i)||i<0||i>=this.capacity)throw RangeError('Bad ray shadow slot');
    const ax=a?.x??a?.[0], ay=a?.y??a?.[1], az=a?.z??a?.[2];
    const bx=b?.x??b?.[0], by=b?.y??b?.[1], bz=b?.z??b?.[2];
    if(!Number.isFinite(ax)||!Number.isFinite(ay)||!Number.isFinite(az)||!Number.isFinite(bx)||
       !Number.isFinite(by)||!Number.isFinite(bz)||!Number.isFinite(radius)||radius<0)throw RangeError('Bad capsule occluder');
    if(radius===0){this._a[i].set(0,0,0,0);this._b[i].set(0,0,0,0);return this}
    const ex=bx-ax, ey=by-ay, ez=bz-az;
    if(!Number.isFinite(Math.fround(ex*ex+ey*ey+ez*ez+radius*radius)))throw RangeError('Occluder too large');
    this._a[i].set(ax,ay,az,radius);
    this._b[i].set(ex,ey,ez,ex*ex+ey*ey+ez*ez);
    return this;
  }
  clear(i){
    if(i===undefined){
      for(let k=0;k<this.capacity;k++){this._a[k].set(0,0,0,0);this._b[k].set(0,0,0,0)}
      return this;
    }
    if(!Number.isInteger(i)||i<0||i>=this.capacity)throw RangeError('Bad ray shadow slot');
    this._a[i].set(0,0,0,0);this._b[i].set(0,0,0,0);
    return this;
  }
  visibility(x,y,z,sun){
    const sx=sun?.x??sun?.[0], sy=sun?.y??sun?.[1], sz=sun?.z??sun?.[2];
    const sl=Math.hypot(sx,sy,sz);
    if(!(sl>0)||!Number.isFinite(sl)||!Number.isFinite(x+y+z))return 1;
    const dx=sx/sl, dy=sy/sl, dz=sz/sl, soft=this.uniforms.saltRaySoft.value;
    if(soft===0)return hardVisibility(this._a,this._b,this.capacity,x,y,z,dx,dy,dz);
    let vis=1;
    for(let i=0;i<this.capacity;i++){
      const A=this._a[i], r=A.w;
      if(r<=0)continue;
      const B=this._b[i], pax=x-A.x, pay=y-A.y, paz=z-A.z, ex=B.x, ey=B.y, ez=B.z, ee=B.w;
      const u0=ee>0?clamp01((pax*ex+pay*ey+paz*ez)/ee):0;
      const d0x=pax-ex*u0, d0y=pay-ey*u0, d0z=paz-ez*u0;
      if(d0x*d0x+d0y*d0y+d0z*d0z<r*r*.9999)continue;
      const apx=-pax, apy=-pay, apz=-paz;
      const t0=apx*dx+apy*dy+apz*dz, te=ex*dx+ey*dy+ez*dz, t1=t0+te;
      if(Math.max(t0,t1)<=0)continue;
      let best=1, uMid=-1;
      if(ee>0){
        const apPx=apx-t0*dx, apPy=apy-t0*dy, apPz=apz-t0*dz;
        const ePx=ex-te*dx, ePy=ey-te*dy, ePz=ez-te*dz;
        const vx=t0*ePx-te*apPx, vy=t0*ePy-te*apPy, vz=t0*ePz-te*apPz;
        const vv=vx*vx+vy*vy+vz*vz, disc=vv-r*r*te*te;
        if(disc>1e-12*vv){
          const cr=Math.abs((apy*ez-apz*ey)*dx+(apz*ex-apx*ez)*dy+(apx*ey-apy*ex)*dz);
          const K=r*te*cr/Math.sqrt(disc);
          const num=apPx*vx+apPy*vy+apPz*vz+K*t0, den=ePx*vx+ePy*vy+ePz*vz+K*te;
          if(den*num<0&&Math.abs(num)<Math.abs(den))uMid=-num/den;
        }
      }
      for(let k=0;k<3;k++){
        if(k>0&&ee<=0)break;
        const u=k===0?0:(k===1?1:uMid);
        if(u<0)continue;
        const t=t0+u*te;
        if(t<=0)continue;
        const qx=apx+ex*u, qy=apy+ey*u, qz=apz+ez*u;
        const h=Math.hypot(qx-t*dx,qy-t*dy,qz-t*dz), p=soft*t;
        const c=p>1e-7?clamp01((Math.min(r,h+p)-Math.max(-r,h-p))/(2*p)):(h<r?1:0);
        best=Math.min(best,1-c*c*(3-2*c));
      }
      vis*=best;
    }
    return vis;
  }
  dispose(){this.clear()}
}

function hardVisibility(a, b, capacity, x, y, z, dx, dy, dz) {
  for (let i = 0; i < capacity; i++) {
    const A = a[i], r = A.w;
    if (r <= 0) continue;
    const B = b[i], pax = x - A.x, pay = y - A.y, paz = z - A.z;
    const ex = B.x, ey = B.y, ez = B.z, ee = B.w;
    const t0 = -(pax * dx + pay * dy + paz * dz), te = ex * dx + ey * dy + ez * dz;
    if (Math.max(t0, t0 + te) <= 0) continue;
    const paPx = pay*dz-paz*dy, paPy = paz*dx-pax*dz, paPz = pax*dy-pay*dx;
    const ePx = ey*dz-ez*dy, ePy = ez*dx-ex*dz, ePz = ex*dy-ey*dx;
    const ep2 = ePx * ePx + ePy * ePy + ePz * ePz;
    const u = ep2 > 0 ? clamp01((paPx * ePx + paPy * ePy + paPz * ePz) / ep2) : (te > 0 ? 1 : 0);
    if (t0 + u * te <= 0) continue;
    const hx = ePx * u - paPx, hy = ePy * u - paPy, hz = ePz * u - paPz, r2 = r * r;
    if (hx * hx + hy * hy + hz * hz >= r2) continue;
    const u0 = ee > 0 ? clamp01((pax * ex + pay * ey + paz * ez) / ee) : 0;
    const d0x = pax - ex * u0, d0y = pay - ey * u0, d0z = paz - ez * u0;
    if (d0x * d0x + d0y * d0y + d0z * d0z >= r2 * .9999) return 0;
  }
  return 1;
}
