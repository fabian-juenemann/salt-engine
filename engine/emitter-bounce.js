// Edge integral adapted from the LTC reference, E. Heitz et al., SIGGRAPH 2016.
// See examples/area-notice.txt and the distributed NOTICE.txt.
// Analytic diffuse bounce from RayReflections rectangular saltSurf emitters.
// Reuses saltSurf uniforms with zero extra passes or texture fetches.
// Uses Hill-Heitz vector irradiance and proxy-sphere horizon clipping,
// modulated by surface ao (and optional shader occlusion scalar; no shadow rays).

const GLSL_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;

const header = (surfCapacity, declareSurf) => `
${declareSurf ? `uniform vec4 saltSurf[${surfCapacity * 3}];` : ''}
uniform float saltEmitBounceWeight;
uniform float saltEmitBounceInvRange2;
vec3 saltEmitEdge(vec3 a,vec3 b){
  float x=clamp(dot(a,b),-1.,1.);
  float y=abs(x);
  float v=(.8543985+(.4965155+.0145206*y)*y)/(3.417594+(4.1616724+y)*y);
  float k=x>0.?v:.5*inversesqrt(max(1.-x*x,1e-7))-v;
  return cross(a,b)*k;
}
`;

const apply = (count, extraOcc) => `
{
  float occ=clamp(ao,0.,1.);
  ${extraOcc ? `occ*=clamp(${extraOcc},0.,1.);` : ''}
  if(saltEmitBounceWeight>0.&&occ>0.&&metal<.999){
    vec3 bounce=vec3(0.);
    for(int i=0;i<${count};i++){
      int k=i*3;
      vec4 a0=saltSurf[k],b0=saltSurf[k+1],c0=saltSurf[k+2];
      if(a0.w+b0.w+c0.w<=0.)continue;
      vec3 nRaw=cross(b0.xyz,c0.xyz);
      vec3 toP=P-a0.xyz;
      float hRaw=dot(toP,nRaw);
      if(hRaw<=0.)continue;
      float invU2=max(dot(b0.xyz,b0.xyz),1e-20);
      float invV2=max(dot(c0.xyz,c0.xyz),1e-20);
      vec3 U=b0.xyz/invU2;
      vec3 V=c0.xyz/invV2;
      float fade=1.;
      if(saltEmitBounceInvRange2>0.){
        vec3 nearest=toP-U*clamp(dot(toP,b0.xyz),-1.,1.)-V*clamp(dot(toP,c0.xyz),-1.,1.);
        float q=dot(nearest,nearest)*saltEmitBounceInvRange2;
        if(q>=1.)continue;
        fade=1.-q*q;
        fade*=fade;
      }
      vec3 q0=-toP-U-V,q1=-toP+U-V,q2=-toP+U+V,q3=-toP-U+V;
      vec3 p0=q0*inversesqrt(max(dot(q0,q0),1e-12));
      vec3 p1=q1*inversesqrt(max(dot(q1,q1),1e-12));
      vec3 p2=q2*inversesqrt(max(dot(q2,q2),1e-12));
      vec3 p3=q3*inversesqrt(max(dot(q3,q3),1e-12));
      vec3 F=saltEmitEdge(p0,p3)+saltEmitEdge(p3,p2)+saltEmitEdge(p2,p1)+saltEmitEdge(p1,p0);
      float L2=dot(F,F);
      if(L2<=1e-12)continue;
      float Lraw=sqrt(L2);
      float L=min(Lraw,1.);
      float s=sqrt(L);
      float z=clamp(dot(F,N)/Lraw,-1.,1.);
      if(z<=-s)continue;
      float form;
      if(z>=s){
        form=L*z;
      }else{
        float u=clamp(.5*(z/s+1.),0.,1.);
        float omU=1.-u;
        float qSmall=u*u*(1.-.6047*omU*omU);
        float rt=1.+sqrt(max(1.-L,0.));
        form=(L*s)*mix(qSmall,u,L/(rt*rt));
      }
      float invArea=sqrt(invU2*invV2);
      float hDist=hRaw/max(invArea,1e-20);
      float minHalf=inversesqrt(max(invU2,invV2));
      float contact=smoothstep(0.,clamp(.08*minHalf,.005,.06),hDist);
      float dirOcc=mix(occ*occ,occ,clamp(z,0.,1.));
      bounce+=vec3(a0.w,b0.w,c0.w)*(form*contact*fade*dirOcc);
    }
    color+=bounce*base*max(0.,1.-metal)*saltEmitBounceWeight;
  }
}
`;

function finite1(x) {
  return Number.isFinite(x) && Number.isFinite(Math.fround(x));
}

function rangeToInv2(range) {
  if (range === 0 || range === Infinity) return 0;
  if (!finite1(range) || range < 1e-3) throw RangeError('Invalid emitter bounce range');
  const inv2 = 1 / (range * range);
  if (!finite1(inv2) || Math.fround(inv2) <= 0) throw RangeError('Emitter bounce range out of fp32 range');
  return inv2;
}

// Composes with Lighting.surface lamps: new EmitterBounce({lamp: rayReflections, weight, count, range}).
export class EmitterBounce {
  constructor({lamp = null, source = null, count = null, weight = 1, range = 0, occlusion = null} = {}) {
    const fromLamp = lamp?.uniforms?.saltSurf ?? null;
    const fromSource = source?.uniforms?.saltSurf ?? null;
    if (fromLamp && fromSource && fromLamp !== fromSource)
      throw Error('Conflicting saltSurf emitter source');
    const surfUniform = fromLamp ?? fromSource;
    const surfData = surfUniform?.value;
    if (!Array.isArray(surfData) || surfData.length < 3 || surfData.length % 3 !== 0)
      throw Error('EmitterBounce requires a lamp or source providing saltSurf');
    const surfCapacity = surfData.length / 3;
    const limit = count == null ? Math.min(surfCapacity, 3) : count;
    if (!Number.isInteger(limit) || limit < 1 || limit > surfCapacity)
      throw RangeError('Emitter bounce count out of saltSurf capacity');
    if (!finite1(weight) || weight < 0)
      throw RangeError('Invalid emitter bounce weight');
    if (occlusion != null && (typeof occlusion !== 'string' || !GLSL_ID.test(occlusion)))
      throw RangeError('Invalid occlusion identifier');
    const invRange2 = rangeToInv2(range);
    this.count = limit;
    this.capacity = surfCapacity;
    this._weight = {value: weight};
    this._invRange2 = {value: invRange2};
    this._range = invRange2 === 0 ? 0 : range;
    const declareSurf = !fromLamp;
    const own = {
      saltEmitBounceWeight: this._weight,
      saltEmitBounceInvRange2: this._invRange2,
      ...(declareSurf ? {saltSurf: surfUniform} : null)
    };
    for (const key of Object.keys(own)) {
      if (lamp?.uniforms?.[key]) throw Error('Repeated emitter bounce uniform ' + key);
    }
    const extraOcc = occlusion && occlusion !== 'ao' ? occlusion : null;
    this.uniforms = {...lamp?.uniforms, ...own};
    this.header = (lamp?.header ?? '') + header(surfCapacity, declareSurf);
    this.apply = (lamp?.apply ?? '') + apply(limit, extraOcc);
  }

  get bytes() { return 8; }
  get weight() { return this._weight.value; }
  set weight(value) {
    if (!finite1(value) || value < 0) throw RangeError('Invalid emitter bounce weight');
    this._weight.value = value;
  }

  get range() { return this._range; }
  set range(value) {
    const inv2 = rangeToInv2(value);
    this._invRange2.value = inv2;
    this._range = inv2 === 0 ? 0 : value;
  }

  dispose() { this._weight.value = 0; }
}
