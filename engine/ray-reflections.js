import {Color, Vector3, Vector4} from 'three';

// Analytic ray-plane specular reflections for world-space rectangle area lights.
// Packs each lamp into 3 vec4 slots (center/r, uInv/g, vInv/b) plus a weight uniform.
// Uses exact ray-plane UV projection, pre-branch dFdx/dFdy(R) antialiasing,
// GGX roughness cone width, and exact 1D GGX marginal CDF with builtin sqrt only.

const header = capacity => `
uniform vec4 saltSurf[${capacity * 3}];
uniform float saltSurfWeight;
`;

const apply = (capacity,wetOnly,composite) => `
{
  vec3 dRx=dFdx(R),dRy=dFdy(R);
  float nr=dot(N,R);
  if(saltSurfWeight>0.&&nr>0.${wetOnly?'&&water>.001&&rough<.68':''}){
    float ndv=clamp(nv,1e-4,1.);
    float r=clamp(rough,0.,1.);
    float a=r*r,a2=a*a;
    float g=sqrt(ndv*ndv+a2*(1.-ndv*ndv));
    float aa2=min(.25,.125*(dot(dRx,dRx)+dot(dRy,dRy)));
    float cone=sqrt(3.14159265*a2*g+aa2+1e-8);
    float dom=(1.-a)*(sqrt(max(0.,1.-a))+a);
    vec3 rv=mix(N,R,dom);
    vec3 Rd=rv/sqrt(max(dot(rv,rv),1e-12));
    vec3 F=edgeF;
    float occ=clamp(ao,0.,1.);
    float specAO=clamp(occ*(occ+(1.-occ)*(ndv+r)),0.,1.);
    vec3 spec=vec3(0.);
    for(int i=0;i<${capacity};i++){
      int k=i*3;
      vec4 a0=saltSurf[k],b0=saltSurf[k+1],c0=saltSurf[k+2];
      if(a0.w+b0.w+c0.w<=0.)continue;
      vec3 nS=cross(b0.xyz,c0.xyz);
      vec3 toP=P-a0.xyz;
      float h=dot(toP,nS);
      float dn=dot(Rd,nS);
      if(h<=0.||dn>=0.)continue;
      vec2 uv2=vec2(dot(b0.xyz,b0.xyz),dot(c0.xyz,c0.xyz));
      float n2=uv2.x*uv2.y;
      if(dn*dn<=1e-10*n2)continue;
      float invDn=1./dn,t=-h*invDn;
      vec2 ru=vec2(dot(Rd,b0.xyz),dot(Rd,c0.xyz));
      vec2 uv=vec2(dot(toP,b0.xyz),dot(toP,c0.xyz))+ru*t;
      vec2 invS=1./max(sqrt(max(uv2+ru*ru*((n2*invDn)*invDn),vec2(1e-12)))*(t*cone),vec2(1e-6));
      vec2 us=uv*invS;
      vec2 hi=clamp(invS-us,-1e4,1e4);
      vec2 lo=clamp(-invS-us,-1e4,1e4);
      vec2 cdf=max(vec2(0.),hi/sqrt(1.+hi*hi)-lo/sqrt(1.+lo*lo));
      spec+=vec3(a0.w,b0.w,c0.w)*(cdf.x*cdf.y);
    }
    spec*=.25*specAO;
    ${composite==='max'?'spec=max(vec3(0.),spec-reflection*saltReflection*(1.-rough*.49)*ao);':''}
    color+=spec*F*saltSurfWeight${wetOnly?'*water*(1.-smoothstep(.48,.68,rough))':''};
  }
}
`;

function check(index, capacity) {
  if (!Number.isInteger(index) || index < 0 || index >= capacity)
    throw RangeError('Surface lamp index out of range');
}
function finite1(x) {
  return Number.isFinite(x) && Number.isFinite(Math.fround(x));
}
function finite3(x, y, z) {
  return finite1(x) && finite1(y) && finite1(z);
}
function read3(v) {
  return [v?.x ?? v?.[0], v?.y ?? v?.[1], v?.z ?? v?.[2]];
}

export class RayReflections {
  constructor({lamp = null, capacity = 4, weight = 1, wetOnly = false, composite = 'add'} = {}) {
    if(composite!=='add'&&composite!=='max')throw RangeError('Bad reflector compositing');
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 16)
      throw RangeError('Expected 1 to 16 surface lamps');
    if (!finite1(weight) || weight < 0)
      throw RangeError('Invalid surface lamp weight');
    this.capacity = capacity;
    this._data = Array.from({length: capacity * 3}, () => new Vector4(0, 0, 0, 0));
    this._slots = Array.from({length: capacity}, () => null);
    this._weight = {value: weight};
    const own = {saltSurf: {value: this._data}, saltSurfWeight: this._weight};
    for (const key of Object.keys(own)) {
      if (lamp?.uniforms?.[key]) throw Error('Repeated surface lamp uniform ' + key);
    }
    this.uniforms = {...lamp?.uniforms, ...own};
    this.header = (lamp?.header ?? '') + header(capacity);
    this.apply = (lamp?.apply ?? '') + apply(capacity,wetOnly,composite);
  }

  get bytes() { return this.capacity * 48; }
  get weight() { return this._weight.value; }
  set weight(value) {
    if (!finite1(value) || value < 0) throw RangeError('Invalid surface lamp weight');
    this._weight.value = value;
  }

  // axisU and axisV are half-extent vectors from center; front normal is cross(axisU, axisV).
  set(index, center, axisU, axisV, color, power = 1) {
    check(index, this.capacity);
    if (!finite1(power) || power < 0) throw RangeError('Invalid surface lamp power');
    if (power === 0) return this.off(index);
    const [cx, cy, cz] = read3(center), [ux0, uy0, uz0] = read3(axisU), [vx0, vy0, vz0] = read3(axisV);
    const r = color?.r ?? color?.[0], g = color?.g ?? color?.[1], b = color?.b ?? color?.[2];
    if (!finite3(cx, cy, cz) || !finite3(ux0, uy0, uz0) || !finite3(vx0, vy0, vz0) ||
      !finite3(r, g, b) || r < 0 || g < 0 || b < 0 || !finite3(r * power, g * power, b * power))
      throw RangeError('Invalid surface lamp vector');
    const halfU = Math.sqrt(ux0 * ux0 + uy0 * uy0 + uz0 * uz0);
    if (!Number.isFinite(halfU) || halfU < 1e-6) throw RangeError('Degenerate surface lamp axis');
    const ux = ux0 / halfU, uy = uy0 / halfU, uz = uz0 / halfU;
    const proj = vx0 * ux + vy0 * uy + vz0 * uz;
    const pvx = vx0 - proj * ux, pvy = vy0 - proj * uy, pvz = vz0 - proj * uz;
    const halfV = Math.sqrt(pvx * pvx + pvy * pvy + pvz * pvz);
    if (!Number.isFinite(halfV) || halfV < 1e-6) throw RangeError('Degenerate surface lamp axis');
    const vx = pvx / halfV, vy = pvy / halfV, vz = pvz / halfV;
    const invU = 1 / halfU, invV = 1 / halfV;
    const uix = ux * invU, uiy = uy * invU, uiz = uz * invU;
    const vix = vx * invV, viy = vy * invV, viz = vz * invV;
    const invArea = invU * invV;
    const n2f = Math.fround(invArea * invArea);
    if (!finite3(uix, uiy, uiz) || !finite3(vix, viy, viz) || !Number.isFinite(n2f) || n2f <= 0)
      throw RangeError('Surface lamp scale out of fp32 range');
    const cr = r * power, cg = g * power, cb = b * power;
    const k = index * 3;
    this._data[k].set(cx, cy, cz, cr);
    this._data[k + 1].set(uix, uiy, uiz, cg);
    this._data[k + 2].set(vix, viy, viz, cb);
    this._slots[index] = {
      cx, cy, cz, ux, uy, uz, vx, vy, vz,
      nx: uy * vz - uz * vy, ny: uz * vx - ux * vz, nz: ux * vy - uy * vx,
      invU, invV, cr, cg, cb, r, g, b, power
    };
    return this;
  }

  setPower(index, power) {
    check(index,this.capacity);
    const s=this._slots[index];
    if(!s)throw Error('Missing reflector');
    if(s.power===power)return this;
    if(!finite1(power)||power<0||!finite3(s.r*power,s.g*power,s.b*power))throw RangeError('Bad reflector power');
    const k=index*3;
    this._data[k].w=s.cr=s.r*power;
    this._data[k+1].w=s.cg=s.g*power;
    this._data[k+2].w=s.cb=s.b*power;
    s.power=power;
    return this;
  }

  off(index) {
    check(index, this.capacity);
    const k = index * 3;
    this._data[k].set(0, 0, 0, 0);
    this._data[k + 1].set(0, 0, 0, 0);
    this._data[k + 2].set(0, 0, 0, 0);
    this._slots[index] = null;
    return this;
  }

  // CPU reference for the nearest center ray. The shader integrates an angular footprint.
  trace(origin, direction) {
    const [ox, oy, oz] = read3(origin), [dx, dy, dz] = read3(direction);
    if (!finite3(ox, oy, oz) || !finite3(dx, dy, dz)) throw RangeError('Invalid trace ray');
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!Number.isFinite(len) || len < 1e-8) return null;
    const invLen = 1 / len, rx = dx * invLen, ry = dy * invLen, rz = dz * invLen;
    let bestI = -1, bestT = Infinity, bestU = 0, bestV = 0;
    for (let i = 0; i < this.capacity; i++) {
      const s = this._slots[i];
      if (!s||s.power<=0) continue;
      const ox0 = ox - s.cx, oy0 = oy - s.cy, oz0 = oz - s.cz;
      const h = ox0 * s.nx + oy0 * s.ny + oz0 * s.nz;
      if (h <= 0) continue;
      const dn = rx * s.nx + ry * s.ny + rz * s.nz;
      if (dn >= -1e-5) continue;
      const t = -h / dn;
      if (t <= 0 || t >= bestT) continue;
      const qx = ox0 + rx * t, qy = oy0 + ry * t, qz = oz0 + rz * t;
      const lu = (qx * s.ux + qy * s.uy + qz * s.uz) * s.invU;
      if (lu < -1 || lu > 1) continue;
      const lv = (qx * s.vx + qy * s.vy + qz * s.vz) * s.invV;
      if (lv < -1 || lv > 1) continue;
      bestI = i; bestT = t; bestU = lu; bestV = lv;
    }
    if (bestI < 0) return null;
    const s = this._slots[bestI];
    return {
      index: bestI, distance: bestT, u: bestU, v: bestV,
      point: new Vector3(ox + rx * bestT, oy + ry * bestT, oz + rz * bestT),
      normal: new Vector3(s.nx, s.ny, s.nz),
      radiance: new Color().setRGB(s.cr, s.cg, s.cb)
    };
  }

  dispose() { for (let i = 0; i < this.capacity; i++) this.off(i); }
}
