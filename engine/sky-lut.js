// Physically based sky after Hillaire 2020, "A Scalable and Production Ready Sky and Atmosphere
// Rendering Technique" (reference only; own code). Four small images, all per unit sun illuminance:
//   transmittance     256 x 64   RGBA16F   Bruneton (r, mu) mapping, optical depth to the top
//   multiScattering    32 x 32   RGBA16F   Psi_ms(mu_s, h): all orders above two, one lookup
//   skyView           192 x 108  R11G11B10F sky radiance around the viewer, dense near horizon and sun
//   aerialPerspective  32 x 64 R11G11B10F 4 tiles x 16 elevations x 32 distances (see aerial.js)
// Dirty flags: the atmosphere (rayleigh, mie, mieG, turbidity, ozone, groundAlbedo) redraws all
// four, the sun elevation or the altitude redraws skyView and aerial only. A sun that only turns
// in azimuth redraws nothing: both images are stored relative to the sun.
// A CPU model of the same physics gives SH9 (IndirectLight.follow(sky)) and the horizon ring for
// cloud-layer.js, throttled by its own tolerance. Units: kilometres inside the atmosphere, world
// units times metersPerUnit outside.
import {
  WebGLRenderTarget, HalfFloatType, UnsignedByteType, UnsignedInt101111Type, RGBAFormat, RGBFormat,
  LinearFilter, ShaderMaterial, Vector3, Vector4, Matrix4, Color, LessEqualDepth
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { computeSH9, horizonRing } from './env-light.js';
import { AERIAL_GLSL } from './aerial.js';

const RG = 6360, RT = 6460, SKY_H = Math.sqrt(RT * RT - RG * RG);
const RAYLEIGH = [5.802e-3, 13.558e-3, 33.1e-3];
const MIE_SCATTER = 3.996e-3, MIE_ABSORB = 4.40e-3;
const OZONE = [0.650e-3, 1.881e-3, 0.085e-3];
const PI = Math.PI;

/** Texel sizes of the four images. */
export const SKY_LUT_SIZES = Object.freeze({
  transmittance: Object.freeze([256, 64]),
  multiScattering: Object.freeze([32, 32]),
  skyView: Object.freeze([192, 108]),
  aerialPerspective: Object.freeze([32, 64])
});

/** Defaults of createSkyLUT(). */
export const SKY_DEFAULTS = Object.freeze({
  rayleigh: 1, mie: 1, mieG: 0.8, turbidity: 2, ozone: 1, groundAlbedo: 0.3,
  altitude: 0, sunIntensity: 10, sunAngularRadius: 0.00465, sunDisc: 1, sunDiscCap: 30000,
  aerial: 1, aerialDistance: 32, metersPerUnit: 1, distanceScale: 1,
  sunTolerance: 0.0005, shTolerance: 0.0087
});

const KEYS = new Set([...Object.keys(SKY_DEFAULTS), 'sunDirection']);

// ---------------------------------------------------------------- GLSL

const VERTEX = `
varying vec2 vUV;
void main(){
  vUV=position.xy*.5+.5;
  gl_Position=vec4(position.xy,0.,1.);
}`;
// The sky draws at the far plane: depth 1 passes LEQUAL only where no surface wrote depth.
const VERTEX_FAR = `
varying vec2 vUV;
void main(){
  vUV=position.xy*.5+.5;
  gl_Position=vec4(position.xy,1.,1.);
}`;

const COMMON = `
#define SKY_RG 6360.
#define SKY_RT 6460.
#define SKY_H 1132.2544
#define SKY_PI 3.14159265
// Rayleigh scattering rgb per km, ground albedo.
uniform vec4 skyRay;
// Mie scattering and absorption per km, Mie g.
uniform vec4 skyMie;
// Ozone absorption rgb per km.
uniform vec4 skyOzone;
// Viewer radius in km, sun illuminance, aerial distance in km.
uniform vec4 skyViewer;
// Unit vector towards the sun (world, y up).
uniform vec4 skySun;
// Sky irradiance on the ground per unit sun illuminance (CPU model), for the ground bounce.
uniform vec4 skyBounce;
uniform sampler2D skyTransLUT;
vec3 skyEncode(vec3 c){
  #ifdef SKY_LOW
    return sqrt(clamp(c*.25,0.,1.));
  #else
    return c;
  #endif
}
vec3 skyDecode(vec3 v){
  #ifdef SKY_LOW
    return v*v*4.;
  #else
    return v;
  #endif
}
float skyPhaseR(float nu){return .0596831*(1.+nu*nu);}
float skyPhaseM(float nu,float g){
  float g2=g*g;
  return .1193662*(1.-g2)*(1.+nu*nu)/((2.+g2)*pow(max(1.+g2-2.*g*nu,1.e-4),1.5));
}
void skyMedium(float h,out vec3 rayS,out float mieS,out vec3 ext){
  h=max(h,0.);
  float dr=exp(-h/8.),dm=exp(-h/1.2),dz=max(0.,1.-abs(h-25.)/15.);
  rayS=skyRay.rgb*dr;mieS=skyMie.x*dm;
  ext=rayS+vec3(mieS+skyMie.y*dm)+skyOzone.rgb*dz;
}
float skyTop(float r,float mu){
  return max(0.,-r*mu+sqrt(max(0.,r*r*(mu*mu-1.)+SKY_RT*SKY_RT)));
}
// Distance to the ground, negative when the ray misses it.
float skyGround(float r,float mu){
  float d=r*r*(mu*mu-1.)+SKY_RG*SKY_RG;
  return mu<0.&&d>=0.?-r*mu-sqrt(d):-1.;
}
vec2 skyTransUV(float r,float mu){
  float rho=sqrt(max(0.,r*r-SKY_RG*SKY_RG));
  float d=skyTop(r,mu),dmin=SKY_RT-r,dmax=rho+SKY_H;
  float xm=clamp((d-dmin)/max(dmax-dmin,1.e-4),0.,1.),xr=clamp(rho/SKY_H,0.,1.);
  return vec2(.5/256.+xm*(255./256.),.5/64.+xr*(63./64.));
}
// Transmittance to the top of the atmosphere; the planet shadow fades over about the sun diameter.
vec3 skyTransmittance(float r,float mu){
  float horizon=-sqrt(max(0.,1.-SKY_RG*SKY_RG/(r*r)));
  float lit=clamp((mu-horizon)/.005+.5,0.,1.);
  if(lit<=0.)return vec3(0.);
  return textureLod(skyTransLUT,skyTransUV(r,max(mu,horizon)),0.).rgb*lit;
}
`;

const MS_READ = `
uniform sampler2D skyMSLUT;
vec3 skyMS(float r,float mus){
  vec2 uv=vec2((clamp(mus*.5+.5,0.,1.)*31.+.5)/32.,(clamp((r-SKY_RG)/(SKY_RT-SKY_RG),0.,1.)*31.+.5)/32.);
  return skyDecode(textureLod(skyMSLUT,uv,0.).rgb);
}
`;

const TRANSMITTANCE = `
${COMMON}
void main(){
  float xm=clamp((gl_FragCoord.x-.5)/255.,0.,1.),xr=clamp((gl_FragCoord.y-.5)/63.,0.,1.);
  float rho=SKY_H*xr,r=sqrt(rho*rho+SKY_RG*SKY_RG);
  float dmin=SKY_RT-r,dmax=rho+SKY_H,d=dmin+xm*(dmax-dmin);
  float mu=d<=0.?1.:clamp((SKY_H*SKY_H-rho*rho-d*d)/(2.*r*d),-1.,1.);
  vec3 depth=vec3(0.);
  float dt=d/40.;
  for(int i=0;i<40;i++){
    float t=(float(i)+.5)*dt;
    vec3 rayS,ext;float mieS;
    skyMedium(sqrt(r*r+t*t+2.*r*mu*t)-SKY_RG,rayS,mieS,ext);
    depth+=ext*dt;
  }
  gl_FragColor=vec4(exp(-depth),1.);
}`;

// Hillaire's second-order transfer with an isotropic phase over 64 directions, closed by the
// geometric series Psi_ms = L2 / (1 - f_ms). The ground reflects the sun with groundAlbedo.
const MULTI = `
${COMMON}
void main(){
  float mus=clamp((gl_FragCoord.x-.5)/31.,0.,1.)*2.-1.;
  float r=SKY_RG+clamp(clamp((gl_FragCoord.y-.5)/31.,0.,1.)*(SKY_RT-SKY_RG),.01,SKY_RT-SKY_RG-.01);
  vec3 sun=vec3(sqrt(max(0.,1.-mus*mus)),mus,0.);
  vec3 L2=vec3(0.),F=vec3(0.);
  for(int k=0;k<64;k++){
    float z=1.-(2.*float(k)+1.)/64.,a=float(k)*2.39996323,s=sqrt(max(0.,1.-z*z));
    vec3 dir=vec3(s*cos(a),z,s*sin(a));
    float tg=skyGround(r,dir.y),tmax=tg>0.?tg:skyTop(r,dir.y),dt=tmax/20.;
    vec3 T=vec3(1.),L=vec3(0.),f=vec3(0.);
    for(int i=0;i<20;i++){
      vec3 p=vec3(0.,r,0.)+dir*((float(i)+.5)*dt);
      float ri=length(p);
      vec3 rayS,ext;float mieS;
      skyMedium(ri-SKY_RG,rayS,mieS,ext);
      vec3 sc=rayS+vec3(mieS),dT=exp(-ext*dt),span=(vec3(1.)-dT)/max(ext,vec3(1.e-7));
      L+=T*sc*skyTransmittance(ri,dot(p,sun)/ri)*span*.0795775;
      f+=T*sc*span;
      T*=dT;
    }
    if(tg>0.){
      vec3 n=normalize(vec3(0.,r,0.)+dir*tg);
      float c=dot(n,sun);
      L+=T*skyTransmittance(SKY_RG,c)*max(c,0.)*skyRay.w*.3183099;
    }
    L2+=L;F+=f;
  }
  L2/=64.;F/=64.;
  gl_FragColor=vec4(skyEncode(L2/(vec3(1.)-min(F,vec3(.99)))),1.);
}`;

const MARCH = `
${MS_READ}
// Single scattering with the true phases plus Psi_ms, integrated per segment in closed form.
// hitGround false marches to the top of the atmosphere: the horizon row of the sky half never ends on the ground.
vec3 skyMarch(float r,vec3 dir,vec3 sun,bool hitGround){
  float tg=hitGround?skyGround(r,dir.y):-1.,tmax=tg>0.?tg:skyTop(r,dir.y);
  float nu=dot(dir,sun),pr=skyPhaseR(nu),pm=skyPhaseM(nu,skyMie.z);
  vec3 T=vec3(1.),L=vec3(0.);
  float prev=0.;
  for(int i=0;i<30;i++){
    float k=(float(i)+1.)/30.,t=tmax*k*k,dt=t-prev;
    vec3 p=vec3(0.,r,0.)+dir*(prev+.5*dt);
    float ri=length(p),mus=dot(p,sun)/ri;
    vec3 rayS,ext;float mieS;
    skyMedium(ri-SKY_RG,rayS,mieS,ext);
    vec3 S=(rayS*pr+vec3(mieS*pm))*skyTransmittance(ri,mus)+(rayS+vec3(mieS))*skyMS(ri,mus);
    vec3 dT=exp(-ext*dt);
    L+=T*S*(vec3(1.)-dT)/max(ext,vec3(1.e-7));
    T*=dT;prev=t;
  }
  if(tg>0.){
    vec3 n=normalize(vec3(0.,r,0.)+dir*tg);
    float c=dot(n,sun);
    L+=T*skyRay.w*.3183099*(skyTransmittance(SKY_RG,c)*max(c,0.)+skyBounce.rgb);
  }
  return L;
}
`;

// u: sqrt of the azimuth from the sun over pi. Rows: Hillaire's horizon-dense zenith mapping, split at the
// horizon. Rows 0..53 hold the sky (zenith to the horizon), rows 54..107 the ground (horizon to nadir), so a
// sky lookup never filters a ground texel into the horizon.
const SKY_VIEW = `
${COMMON}
${MARCH}
void main(){
  float u=clamp((gl_FragCoord.x-.5)/191.,0.,1.),y=gl_FragCoord.y-.5;
  float r=skyViewer.x;
  float zh=acos(-sqrt(max(0.,1.-SKY_RG*SKY_RG/(r*r))));
  float a=1.-clamp(y/53.,0.,1.),b=clamp((y-54.)/53.,0.,1.);
  float theta=y<53.5?zh*(1.-a*a):zh+(SKY_PI-zh)*b*b;
  float phi=SKY_PI*u*u;
  vec3 dir=vec3(sin(theta)*cos(phi),cos(theta),sin(theta)*sin(phi));
  vec3 sun=vec3(sqrt(max(0.,1.-skySun.y*skySun.y)),skySun.y,0.);
  gl_FragColor=vec4(skyEncode(skyMarch(r,dir,sun,y>=53.5)),1.);
}`;

// Rows: tile * 16 + elevation, columns: sqrt distance. Rays run at 90 degrees to the sun so the
// sun cosine along them stays the sun elevation; the phase is applied per pixel (aerial.js).
const AERIAL = `
${COMMON}
${MS_READ}
void main(){
  float col=floor(gl_FragCoord.x),row=floor(gl_FragCoord.y);
  float tile=floor(row/16.),s=mod(row,16.)/15.,w=2.*s-1.;
  float u=col/31.,dist=u*u*skyViewer.z;
  float e=sign(w)*w*w;
  vec3 dir=vec3(0.,e,sqrt(max(0.,1.-e*e)));
  vec3 sun=vec3(sqrt(max(0.,1.-skySun.y*skySun.y)),skySun.y,0.);
  float r=skyViewer.x,dt=dist/16.;
  vec3 T=vec3(1.),R=vec3(0.),M=vec3(0.),S=vec3(0.);
  for(int i=0;i<16;i++){
    vec3 p=vec3(0.,r,0.)+dir*((float(i)+.5)*dt);
    float ri=length(p),mus=dot(p,sun)/ri;
    vec3 rayS,ext;float mieS;
    skyMedium(ri-SKY_RG,rayS,mieS,ext);
    vec3 dT=exp(-ext*dt),span=(vec3(1.)-dT)/max(ext,vec3(1.e-7)),Ts=skyTransmittance(ri,mus);
    R+=T*rayS*Ts*span;M+=T*mieS*Ts*span;S+=T*(rayS+vec3(mieS))*skyMS(ri,mus)*span;
    T*=dT;
  }
  // Transmittance is already 0..1: stored as is, so an 8-bit fallback keeps its full precision.
  vec3 o=tile<1.5?R:tile<2.5?M:S;
  gl_FragColor=vec4(tile<.5?clamp(T,0.,1.):skyEncode(o),1.);
}`;

/** GLSL ES 3.00 lookup: vec3 skyRadiance(vec3 dir), per unit sun illuminance, needs skyViewLUT. */
const LOOKUP = `
uniform sampler2D skyViewLUT;
vec3 skyRadiance(vec3 dir){
  float r=skyViewer.x;
  float zh=acos(-sqrt(max(0.,1.-SKY_RG*SKY_RG/(r*r))));
  float theta=acos(clamp(dir.y,-1.,1.));
  vec2 hd=dir.xz,hs=skySun.xz;
  float lh=length(hd),ls=length(hs);
  float c=lh>1.e-5&&ls>1.e-5?dot(hd,hs)/(lh*ls):1.;
  float x=.5/192.+sqrt(acos(clamp(c,-1.,1.))/SKY_PI)*(191./192.);
  // Sky rows 0..53 (row 53 is the horizon) and ground rows 54..107, sampled at texel centres only.
  float vs=(.5+53.*(1.-sqrt(max(0.,1.-min(theta,zh)/zh))))/108.;
  vec3 sky=skyDecode(textureLod(skyViewLUT,vec2(x,vs),0.).rgb);
  if(theta<=zh)return sky;
  float vg=(54.5+53.*sqrt(max(0.,(theta-zh)/(SKY_PI-zh))))/108.;
  vec3 ground=skyDecode(textureLod(skyViewLUT,vec2(x,vg),0.).rgb);
  // Just below the horizon the haze of the horizon fades into the ground over about 4.6 degrees: no black band.
  return mix(sky,ground,smoothstep(0.,.08,theta-zh));
}
`;

/** COMMON plus the lookup: what a pass needs to read skyRadiance(dir) with the uniforms of a SkyLUT. */
const SKY_LOOKUP_GLSL = COMMON + LOOKUP;

const SKY = `
varying vec2 vUV;
${COMMON}
${LOOKUP}
uniform mat4 skyInvViewProj;
uniform vec3 skyEye;
// x: unused, y: disc radiance per unit illuminance, z: cap, w: angular radius in radians.
uniform vec4 skySunDisc;
void main(){
  vec4 h=skyInvViewProj*vec4(vUV*2.-1.,1.,1.);
  vec3 dir=normalize(h.xyz/h.w-skyEye);
  vec3 L=skyRadiance(dir)*skyViewer.y;
  // Angle to the sun from the chord: smooth over the whole sphere and exact at small angles in fp32
  // (acos of the dot loses them). Only near the sun (c > .98) can the disc cover a pixel.
  float c=dot(dir,skySun.xyz);
  float x=2.*asin(clamp(.5*length(dir-skySun.xyz),0.,1.))/max(skySunDisc.w,1.e-6);
  float aa=max(fwidth(x),1.e-3);
  float cover=c>.98?1.-smoothstep(1.-aa,1.+aa,x):0.;
  // No disc through the ground; the cap limits the disc radiance, the edge coverage fades the capped value.
  if(cover>0.&&skySunDisc.y>0.&&skyGround(skyViewer.x,dir.y)<0.){
    float m=sqrt(max(0.,1.-min(x*x,1.)));
    vec3 T=skyTransmittance(skyViewer.x,skySun.y);
    L+=min(vec3(skySunDisc.z),T*(skySunDisc.y*skyViewer.y*(1.-.6*(1.-m))))*cover;
  }
  gl_FragColor=vec4(L,1.);
}`;

// ---------------------------------------------------------------- CPU model

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const TW = 64, TH = 16, MS_N = 8, EQ_W = 64, EQ_H = 32;

function coefficients(p) {
  const m = p.mie * p.turbidity / 2;
  return {
    ray: RAYLEIGH.map(k => k * p.rayleigh), mieS: MIE_SCATTER * m, mieA: MIE_ABSORB * m,
    oz: OZONE.map(k => k * p.ozone), g: p.mieG, albedo: p.groundAlbedo
  };
}
// out: rayS rgb, mieS, extinction rgb.
function medium(A, h, out) {
  if (!(h > 0)) h = 0;
  const dr = Math.exp(-h / 8), dm = Math.exp(-h / 1.2), dz = Math.max(0, 1 - Math.abs(h - 25) / 15);
  const ms = A.mieS * dm, m = ms + A.mieA * dm;
  out[0] = A.ray[0] * dr; out[1] = A.ray[1] * dr; out[2] = A.ray[2] * dr; out[3] = ms;
  out[4] = out[0] + m + A.oz[0] * dz; out[5] = out[1] + m + A.oz[1] * dz; out[6] = out[2] + m + A.oz[2] * dz;
}
const top = (r, mu) => Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RT * RT)));
function ground(r, mu) {
  const d = r * r * (mu * mu - 1) + RG * RG;
  return mu < 0 && d >= 0 ? -r * mu - Math.sqrt(d) : -1;
}
const phaseR = nu => 0.0596831 * (1 + nu * nu);
function phaseM(nu, g) {
  const g2 = g * g;
  return 0.1193662 * (1 - g2) * (1 + nu * nu) / ((2 + g2) * Math.pow(Math.max(1 + g2 - 2 * g * nu, 1e-4), 1.5));
}

// The CPU state: transmittance table (atmosphere), Psi_ms per height for one sun elevation.
class SkyModel {
  constructor() {
    this.A = null;
    this.trans = new Float32Array(TW * TH * 3);
    this.ms = new Float32Array(MS_N * 3);
    this.eq = new Float32Array(EQ_W * EQ_H * 4);
    this.bounce = new Float64Array(3);
    this._m = new Float64Array(7);
    this._t = new Float64Array(3);
  }
  atmosphere(params) {
    const A = this.A = coefficients(params), m = this._m, out = this.trans;
    for (let y = 0; y < TH; y++) {
      const rho = SKY_H * y / (TH - 1), r = Math.sqrt(rho * rho + RG * RG), dmin = RT - r, dmax = rho + SKY_H;
      for (let x = 0; x < TW; x++) {
        const d = dmin + x / (TW - 1) * (dmax - dmin);
        const mu = d <= 0 ? 1 : Math.max(-1, Math.min(1, (SKY_H * SKY_H - rho * rho - d * d) / (2 * r * d)));
        let a = 0, b = 0, c = 0;
        const dt = d / 40;
        for (let i = 0; i < 40; i++) {
          const t = (i + 0.5) * dt;
          medium(A, Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG, m);
          a += m[4] * dt; b += m[5] * dt; c += m[6] * dt;
        }
        const k = (y * TW + x) * 3;
        out[k] = Math.exp(-a); out[k + 1] = Math.exp(-b); out[k + 2] = Math.exp(-c);
      }
    }
  }
  // Transmittance to the top with the soft planet shadow of the GPU path. Writes this._t.
  sunT(r, mu) {
    const out = this._t, hz = -Math.sqrt(Math.max(0, 1 - RG * RG / (r * r)));
    const lit = clamp01((mu - hz) / 0.005 + 0.5);
    if (lit <= 0) { out[0] = out[1] = out[2] = 0; return out; }
    mu = Math.max(mu, hz);
    const rho = Math.sqrt(Math.max(0, r * r - RG * RG)), d = top(r, mu), dmin = RT - r, dmax = rho + SKY_H;
    const fx = clamp01((d - dmin) / Math.max(dmax - dmin, 1e-4)) * (TW - 1), fy = clamp01(rho / SKY_H) * (TH - 1);
    const x0 = Math.min(TW - 2, Math.floor(fx)), y0 = Math.min(TH - 2, Math.floor(fy)), ax = fx - x0, ay = fy - y0, T = this.trans;
    for (let c = 0; c < 3; c++) {
      const i = (y0 * TW + x0) * 3 + c, j = i + TW * 3;
      out[c] = lit * ((T[i] * (1 - ax) + T[i + 3] * ax) * (1 - ay) + (T[j] * (1 - ax) + T[j + 3] * ax) * ay);
    }
    return out;
  }
  // Psi_ms at MS_N heights (sqrt spacing to 100 km) for sun elevation mus. 32 directions, 12 steps.
  multi(mus) {
    const A = this.A, m = this._m, out = this.ms;
    const sx = Math.sqrt(Math.max(0, 1 - mus * mus));
    for (let k = 0; k < MS_N; k++) {
      const q = k / (MS_N - 1), r = RG + Math.max(0.01, Math.min(RT - RG - 0.01, 100 * q * q));
      let l0 = 0, l1 = 0, l2 = 0, f0 = 0, f1 = 0, f2 = 0;
      for (let j = 0; j < 32; j++) {
        const z = 1 - (2 * j + 1) / 32, a = j * 2.39996323, s = Math.sqrt(Math.max(0, 1 - z * z));
        const dx = s * Math.cos(a), dy = z;
        const tg = ground(r, dy), tmax = tg > 0 ? tg : top(r, dy), dt = tmax / 12;
        let T0 = 1, T1 = 1, T2 = 1;
        for (let i = 0; i < 12; i++) {
          const t = (i + 0.5) * dt, px = dx * t, py = r + dy * t, pz = s * Math.sin(a) * t;
          const ri = Math.sqrt(px * px + py * py + pz * pz);
          medium(A, ri - RG, m);
          const Ts = this.sunT(ri, (px * sx + py * mus) / ri);
          const e0 = Math.exp(-m[4] * dt), e1 = Math.exp(-m[5] * dt), e2 = Math.exp(-m[6] * dt);
          const c0 = m[0] + m[3], c1 = m[1] + m[3], c2 = m[2] + m[3];
          const s0 = (1 - e0) / Math.max(m[4], 1e-7), s1 = (1 - e1) / Math.max(m[5], 1e-7), s2 = (1 - e2) / Math.max(m[6], 1e-7);
          l0 += T0 * c0 * Ts[0] * s0 * 0.0795775; l1 += T1 * c1 * Ts[1] * s1 * 0.0795775; l2 += T2 * c2 * Ts[2] * s2 * 0.0795775;
          f0 += T0 * c0 * s0; f1 += T1 * c1 * s1; f2 += T2 * c2 * s2;
          T0 *= e0; T1 *= e1; T2 *= e2;
        }
        if (tg > 0) {
          const px = dx * tg, py = r + dy * tg, pz = s * Math.sin(a) * tg, n = Math.sqrt(px * px + py * py + pz * pz);
          const c = (px * sx + py * mus) / n, Ts = this.sunT(RG, c), w = Math.max(c, 0) * A.albedo * 0.3183099;
          l0 += T0 * Ts[0] * w; l1 += T1 * Ts[1] * w; l2 += T2 * Ts[2] * w;
        }
      }
      out[k * 3] = l0 / 32 / (1 - Math.min(f0 / 32, 0.99));
      out[k * 3 + 1] = l1 / 32 / (1 - Math.min(f1 / 32, 0.99));
      out[k * 3 + 2] = l2 / 32 / (1 - Math.min(f2 / 32, 0.99));
    }
  }
  msAt(h, c) {
    const f = Math.sqrt(clamp01(h / 100)) * (MS_N - 1), k = Math.min(MS_N - 2, Math.floor(f)), a = f - k;
    return this.ms[k * 3 + c] * (1 - a) + this.ms[(k + 1) * 3 + c] * a;
  }
  // Sky radiance per unit illuminance for a view ray from radius r. out: 3 numbers.
  radiance(r, dx, dy, dz, sx, sy, sz, out, bounce = true) {
    const A = this.A, m = this._m;
    const tg = ground(r, dy), tmax = tg > 0 ? tg : top(r, dy), nu = dx * sx + dy * sy + dz * sz;
    const pr = phaseR(nu), pm = phaseM(nu, A.g);
    let T0 = 1, T1 = 1, T2 = 1, L0 = 0, L1 = 0, L2 = 0, prev = 0;
    const N = 16;
    for (let i = 0; i < N; i++) {
      const k = (i + 1) / N, t = tmax * k * k, dt = t - prev, tm = prev + 0.5 * dt;
      const px = dx * tm, py = r + dy * tm, pz = dz * tm, ri = Math.sqrt(px * px + py * py + pz * pz);
      const h = ri - RG;
      medium(A, h, m);
      const Ts = this.sunT(ri, (px * sx + py * sy + pz * sz) / ri);
      const S0 = (m[0] * pr + m[3] * pm) * Ts[0] + (m[0] + m[3]) * this.msAt(h, 0);
      const S1 = (m[1] * pr + m[3] * pm) * Ts[1] + (m[1] + m[3]) * this.msAt(h, 1);
      const S2 = (m[2] * pr + m[3] * pm) * Ts[2] + (m[2] + m[3]) * this.msAt(h, 2);
      const e0 = Math.exp(-m[4] * dt), e1 = Math.exp(-m[5] * dt), e2 = Math.exp(-m[6] * dt);
      L0 += T0 * S0 * (1 - e0) / Math.max(m[4], 1e-7); L1 += T1 * S1 * (1 - e1) / Math.max(m[5], 1e-7);
      L2 += T2 * S2 * (1 - e2) / Math.max(m[6], 1e-7);
      T0 *= e0; T1 *= e1; T2 *= e2; prev = t;
    }
    if (tg > 0) {
      const px = dx * tg, py = r + dy * tg, pz = dz * tg, n = Math.sqrt(px * px + py * py + pz * pz);
      const c = (px * sx + py * sy + pz * sz) / n, Ts = this.sunT(RG, c), w = A.albedo * 0.3183099, cs = Math.max(c, 0);
      const b = this.bounce, on = bounce ? 1 : 0;
      L0 += T0 * w * (Ts[0] * cs + on * b[0]); L1 += T1 * w * (Ts[1] * cs + on * b[1]); L2 += T2 * w * (Ts[2] * cs + on * b[2]);
    }
    out[0] = L0; out[1] = L1; out[2] = L2;
    return out;
  }
  // Equirect of the sky (env-light.js direction convention, top first), its SH9 and horizon ring.
  equirect(r, sx, sy, sz) {
    const data = this.eq, L = new Float64Array(3), dT = PI / EQ_H, dP = 2 * PI / EQ_W, b = this.bounce;
    b[0] = b[1] = b[2] = 0;
    // Upper hemisphere first: its cosine-weighted integral is the sky light on the ground.
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < EQ_H; y++) {
        const t = dT * (y + 0.5), dy = Math.cos(t), st = Math.sin(t);
        if ((pass === 0) !== (dy > 0)) continue;
        for (let x = 0; x < EQ_W; x++) {
          const p = dP * (x + 0.5), dx = -st * Math.cos(p), dz = -st * Math.sin(p);
          this.radiance(r, dx, dy, dz, sx, sy, sz, L, pass === 1);
          const i = (y * EQ_W + x) * 4;
          data[i] = L[0]; data[i + 1] = L[1]; data[i + 2] = L[2]; data[i + 3] = 1;
          if (pass === 0) { const w = dy * st * dT * dP; b[0] += L[0] * w; b[1] += L[1] * w; b[2] += L[2] * w; }
        }
      }
    }
    return data;
  }
}

const LIMITS = [
  ['rayleigh', 0, 64], ['mie', 0, 64], ['mieG', -0.999, 0.999], ['turbidity', 0, 64], ['ozone', 0, 64],
  ['groundAlbedo', 0, 1], ['altitude', -500, 90000], ['sunIntensity', 0, 1e6], ['sunAngularRadius', 1e-4, 0.2],
  ['sunDisc', 0, 1e3], ['sunDiscCap', 0, 65000], ['aerial', 0, 4], ['aerialDistance', 0.1, 1000],
  ['metersPerUnit', 1e-6, 1e6], ['distanceScale', 0, 1e6], ['sunTolerance', 0, 0.5], ['shTolerance', 0, 0.5]
];
// Validate the numeric settings of o in place. No allocation, so update() can run it every frame.
function validate(o) {
  for (let i = 0; i < LIMITS.length; i++) {
    const [name, lo, hi] = LIMITS[i], v = o[name];
    if (!(Number.isFinite(v) && v >= lo && v <= hi)) throw RangeError(`Bad sky ${name}`);
  }
  return o;
}
function read(options) {
  if (options !== undefined && (options === null || typeof options !== 'object')) throw TypeError('Expected sky options');
  for (const key of Object.keys(options ?? {})) if (!KEYS.has(key)) throw TypeError(`Unknown sky option ${key}`);
  const o = { ...SKY_DEFAULTS, ...options };
  delete o.sunDirection;
  return validate(o);
}
function sunVector(v, out) {
  if (v === undefined || v === null) return out.set(0, 1, 0);
  const x = v.isVector3 ? v.x : v[0], y = v.isVector3 ? v.y : v[1], z = v.isVector3 ? v.z : v[2];
  const l = Math.sqrt(x * x + y * y + z * z);
  if (!(l > 1e-9)) throw RangeError('Bad sky sun direction');
  return out.set(x / l, y / l, z / l);
}
const viewerRadius = altitude => RG + Math.max(0.0005, altitude / 1000);

/**
 * CPU only: SH9 (27 numbers, EnvLight layout) and the 16-bin horizon ring of the sky for one sun,
 * scaled by sunIntensity. No renderer needed.
 */
export function computeSkySH9(options = {}) {
  const o = read({ ...options, sunDirection: undefined });
  const sun = sunVector(options.sunDirection, new Vector3());
  const model = new SkyModel();
  model.atmosphere(o);
  model.multi(sun.y);
  const data = model.equirect(viewerRadius(o.altitude), sun.x, sun.y, sun.z);
  const sh = computeSH9(data, EQ_W, EQ_H), ring = horizonRing(data, EQ_W, EQ_H, { bins: 16 });
  const sh9 = new Float32Array(27), horizon = new Float32Array(ring.length);
  for (let i = 0; i < 27; i++) sh9[i] = sh[i] * o.sunIntensity;
  for (let i = 0; i < ring.length; i++) horizon[i] = ring[i] * o.sunIntensity;
  return { sh9, horizon };
}

function lut(w, h, type, name) {
  const t = new WebGLRenderTarget(w, h, {
    depthBuffer: false, stencilBuffer: false, type,
    // ANGLE D3D11: UnsignedInt101111Type renders only with RGBFormat.
    format: type === UnsignedInt101111Type ? RGBFormat : RGBAFormat,
    minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false
  });
  t.texture.name = name;
  return t;
}

export class SkyLUT {
  constructor(renderer = null, options = {}) {
    const o = read(options);
    this.renderer = renderer ?? null;
    /** Unit vector towards the sun, world space. Write it (or call setSun) and update(). */
    this.sunDirection = sunVector(options?.sunDirection, new Vector3());
    Object.assign(this, o);
    this.disposed = false;
    this.stats = { transmittance: 0, multiScattering: 0, skyView: 0, aerial: 0, cpu: 0, updates: 0, skipped: 0 };
    this._sun = new Vector3(0, 1, 0);
    this._model = new SkyModel();
    this._atm = new Float64Array(6).fill(NaN);
    this._view = new Float64Array(2).fill(NaN);
    this._lastSunY = NaN;
    this._shSun = new Vector3(NaN, NaN, NaN);
    this._shUnit = new Float32Array(27);
    this._ringUnit = new Float32Array(48);
    this._shOut = new Float32Array(27);
    this._ringOut = new Float32Array(48);
    this._outScale = NaN;
    this._versionScale = NaN;
    this._version = 0;
    this._sunColor = new Color(1, 1, 1);
    this._cpuValid = false;
    const U = this.uniforms = {
      skyRay: { value: new Vector4() }, skyMie: { value: new Vector4() }, skyOzone: { value: new Vector4() },
      skyViewer: { value: new Vector4() }, skySun: { value: new Vector4(0, 1, 0, 0) }, skyBounce: { value: new Vector4() },
      skyTransLUT: { value: null }, skyMSLUT: { value: null }, skyViewLUT: { value: null },
      skyInvViewProj: { value: new Matrix4() }, skyEye: { value: new Vector3() }, skySunDisc: { value: new Vector4() }
    };
    /** Shared uniform objects of aerial.js: every reader sees the same values. */
    this.aerialUniforms = {
      saltAerialLUT: { value: null }, saltAerialInfo: { value: new Vector4() }, saltAerialSun: { value: new Vector4(0, 1, 0, 0) }
    };
    const gl = this.renderer;
    this.low = !!gl && !gl.extensions?.has?.('EXT_color_buffer_float');
    /** Defines for a material that includes AERIAL_GLSL (SKY_LOW on 8-bit fallbacks). */
    this.defines = this.low ? { SKY_LOW: 1 } : {};
    this._targets = null;
    if (gl) {
      const half = this.low ? UnsignedByteType : HalfFloatType, packed = this.low ? UnsignedByteType : UnsignedInt101111Type;
      const S = SKY_LUT_SIZES;
      this._targets = {
        transmittance: lut(...S.transmittance, half, 'Salt sky transmittance'),
        multiScattering: lut(...S.multiScattering, half, 'Salt sky multiple scattering'),
        skyView: lut(...S.skyView, packed, 'Salt sky view'),
        // All four aerial tiles (T, R, M, S) are non-negative: packed float halves the bytes per fetch.
        aerialPerspective: lut(...S.aerialPerspective, packed, 'Salt aerial perspective')
      };
      U.skyTransLUT.value = this._targets.transmittance.texture;
      U.skyMSLUT.value = this._targets.multiScattering.texture;
      U.skyViewLUT.value = this._targets.skyView.texture;
      this.aerialUniforms.saltAerialLUT.value = this._targets.aerialPerspective.texture;
      const make = (name, fragmentShader, vertexShader = VERTEX, extra = {}) => new ShaderMaterial({
        name, vertexShader, fragmentShader, uniforms: U, defines: { ...this.defines },
        depthTest: false, depthWrite: false, toneMapped: false, ...extra
      });
      this._materials = {
        transmittance: make('Salt sky transmittance', TRANSMITTANCE),
        multiScattering: make('Salt sky multiple scattering', MULTI),
        skyView: make('Salt sky view', SKY_VIEW),
        aerialPerspective: make('Salt aerial perspective', AERIAL),
        sky: make('Salt sky', SKY, VERTEX_FAR, { depthTest: true, depthFunc: LessEqualDepth })
      };
      this._quad = new FullScreenQuad(null);
      // A lost context drops the images: the next update() after the restore redraws all of them.
      this._restored = () => { this._atm.fill(NaN); this._view.fill(NaN); this._lastSunY = NaN; };
      this._canvas = gl.domElement ?? null;
      this._canvas?.addEventListener?.('webglcontextrestored', this._restored);
    }
    this.update();
  }

  get transmittanceLUT() { return this._targets?.transmittance.texture ?? null; }
  get multiScatteringLUT() { return this._targets?.multiScattering.texture ?? null; }
  get skyViewLUT() { return this._targets?.skyView.texture ?? null; }
  /** GLSL ES 3.00 chunk with vec3 skyRadiance(vec3 dir) (per unit sun illuminance; times skyViewer.y). Needs this.uniforms and this.defines. */
  get lookupGLSL() { return SKY_LOOKUP_GLSL; }
  get aerialPerspectiveLUT() { return this._targets?.aerialPerspective.texture ?? null; }
  /** The sky pass material (draws at the far plane with depth test LEQUAL). */
  get skyMaterial() { return this._materials?.sky ?? null; }
  /** Every program, for warmup. */
  get materials() { return this._materials ? Object.values(this._materials) : []; }
  /** SH9 of the sky without the sun disc, 27 numbers in EnvLight layout, times sunIntensity. */
  get sh9() { this._scaleOut(); return this._shOut; }
  /** Horizon ring, 16 bins x rgb (elevation 0 to 12 degrees), times sunIntensity. */
  get horizon() { this._scaleOut(); return this._ringOut; }
  /** Sun colour at the viewer: transmittance through the atmosphere (0..1 per channel). */
  get sunColor() { return this._sunColor; }
  get sunVisible() { return this._sun.y > -0.02; }
  /** Increases whenever sh9 or horizon change. */
  get version() { return this._version; }
  get bytes() {
    if (!this._targets) return 0;
    let n = 0;
    for (const t of Object.values(this._targets)) n += t.width * t.height * (this.low ? 4 : t.texture.type === UnsignedInt101111Type ? 4 : 8);
    return n;
  }

  /** Set the sun from a unit-free direction (Vector3 or [x, y, z]) or a DirectionalLight. Write-skipping. */
  setSun(source, intensity) {
    if (source?.isDirectionalLight) {
      const p = source.position, t = source.target?.position ?? { x: 0, y: 0, z: 0 };
      const x = p.x - t.x, y = p.y - t.y, z = p.z - t.z, l = Math.sqrt(x * x + y * y + z * z);
      if (l > 1e-9) { const s = this.sunDirection; if (s.x !== x / l || s.y !== y / l || s.z !== z / l) s.set(x / l, y / l, z / l); }
    } else sunVector(source, this.sunDirection);
    if (intensity !== undefined) {
      if (!(Number.isFinite(intensity) && intensity >= 0)) throw RangeError('Bad sky sun intensity');
      this.sunIntensity = intensity;
    }
    return this;
  }

  /** Copy the sun colour and illuminance at the viewer into a DirectionalLight. */
  syncLight(light) {
    const c = this._sunColor, k = Math.max(c.r, c.g, c.b, 1e-6);
    light.color.setRGB(c.r / k, c.g / k, c.b / k);
    light.intensity = this.sunIntensity * k;
    return this;
  }

  _scaleOut() {
    if (this._outScale === this.sunIntensity) return;
    const k = this._outScale = this.sunIntensity;
    for (let i = 0; i < 27; i++) this._shOut[i] = this._shUnit[i] * k;
    for (let i = 0; i < 48; i++) this._ringOut[i] = this._ringUnit[i] * k;
  }

  /**
   * Redraw what the changes since the last call need. Cheap when nothing changed (uniform writes,
   * no allocation, no draw). Returns true when an image or the CPU model was recomputed.
   */
  update(force = false) {
    if (this.disposed) throw Error('SkyLUT was disposed');
    validate(this);
    if (this._targets && this.renderer.getContext?.()?.isContextLost?.()) { this.stats.skipped++; return false; }
    const s = this._sun, d = this.sunDirection, l = Math.hypot(d.x, d.y, d.z);
    if (!(l > 1e-9)) throw RangeError('Bad sky sun direction');
    s.set(d.x / l, d.y / l, d.z / l);
    const atm = this._atm, view = this._view;
    const atmDirty = force || atm[0] !== this.rayleigh || atm[1] !== this.mie || atm[2] !== this.mieG ||
      atm[3] !== this.turbidity || atm[4] !== this.ozone || atm[5] !== this.groundAlbedo;
    const viewDirty = atmDirty || view[0] !== this.altitude || view[1] !== this.aerialDistance;
    const sunDirty = viewDirty || !(Math.abs(s.y - this._lastSunY) <= this.sunTolerance);
    const h = this._shSun, cpuDirty = viewDirty || !this._cpuValid ||
      !(h.x * s.x + h.y * s.y + h.z * s.z >= Math.cos(this.shTolerance));
    const U = this.uniforms, r = viewerRadius(this.altitude);
    if (atmDirty) {
      const A = coefficients(this);
      U.skyRay.value.set(A.ray[0], A.ray[1], A.ray[2], A.albedo);
      U.skyMie.value.set(A.mieS, A.mieA, A.g, 0);
      U.skyOzone.value.set(A.oz[0], A.oz[1], A.oz[2], 0);
      this._model.atmosphere(this);
    }
    U.skyViewer.value.set(r, this.sunIntensity, this.aerialDistance, 0);
    U.skySun.value.set(s.x, s.y, s.z, 0);
    const a = this._sunColor, T = this._model.sunT(r, s.y);
    if (a.r !== T[0] || a.g !== T[1] || a.b !== T[2]) a.setRGB(T[0], T[1], T[2]);
    const disc = this.sunDisc / (PI * this.sunAngularRadius * this.sunAngularRadius * (1 - 0.6 / 3));
    U.skySunDisc.value.set(Math.cos(this.sunAngularRadius), disc, this.sunDiscCap, this.sunAngularRadius);
    const A2 = this.aerialUniforms;
    A2.saltAerialInfo.value.set(this.metersPerUnit * this.distanceScale / 1000 / this.aerialDistance, this.aerial, this.sunIntensity, this.mieG);
    A2.saltAerialSun.value.set(s.x, s.y, s.z, this._targets ? 1 : 0);
    if (this._versionScale !== this.sunIntensity) { this._versionScale = this.sunIntensity; this._version++; }
    if (cpuDirty) {
      h.copy(s);
      const M = this._model;
      M.multi(s.y);
      const data = M.equirect(r, s.x, s.y, s.z);
      this._shUnit.set(computeSH9(data, EQ_W, EQ_H));
      this._ringUnit.set(horizonRing(data, EQ_W, EQ_H, { bins: 16 }));
      U.skyBounce.value.set(M.bounce[0], M.bounce[1], M.bounce[2], 0);
      this._outScale = NaN; this._version++; this._cpuValid = true; this.stats.cpu++;
    }
    let drew = false;
    if (this._targets && (atmDirty || sunDirty)) {
      const gl = this.renderer, old = gl.getRenderTarget(), face = gl.getActiveCubeFace(), mip = gl.getActiveMipmapLevel();
      const auto = gl.autoClear, xr = gl.xr?.enabled;
      gl.autoClear = false;
      if (gl.xr) gl.xr.enabled = false;
      try {
        if (atmDirty) {
          this._pass('transmittance'); this._pass('multiScattering');
          this.stats.transmittance++; this.stats.multiScattering++;
        }
        this._pass('skyView'); this._pass('aerialPerspective');
        this.stats.skyView++; this.stats.aerial++;
      } finally {
        gl.setRenderTarget(old, face, mip); gl.autoClear = auto;
        if (gl.xr) gl.xr.enabled = xr;
      }
      drew = true;
    }
    // Committed only after the images exist: a pass that threw redraws on the next call.
    if (atmDirty) { atm[0] = this.rayleigh; atm[1] = this.mie; atm[2] = this.mieG; atm[3] = this.turbidity; atm[4] = this.ozone; atm[5] = this.groundAlbedo; }
    if (viewDirty) { view[0] = this.altitude; view[1] = this.aerialDistance; }
    if (sunDirty) this._lastSunY = s.y;
    this.stats.updates++;
    if (!drew && !cpuDirty) this.stats.skipped++;
    return drew || cpuDirty;
  }
  _pass(name) {
    const gl = this.renderer, q = this._quad;
    gl.setRenderTarget(this._targets[name]);
    q.material = this._materials[name];
    q.render(gl);
  }

  /**
   * Draw the sky into the bound target where nothing wrote depth (depth test LEQUAL at the far
   * plane): sky radiance from skyViewLUT plus the sun disc with limb darkening. invViewProj and eye
   * are those of the frame (jitter included). The caller binds the target and its viewport.
   */
  renderSky(renderer, invViewProj, eye) {
    if (this.disposed || !this._materials) return false;
    const U = this.uniforms;
    U.skyInvViewProj.value.copy(invViewProj);
    U.skyEye.value.copy(eye);
    const q = this._quad;
    q.material = this._materials.sky;
    q.render(renderer);
    return true;
  }

  /** CPU sky radiance towards dir (world, unit), times sunIntensity, without the sun disc. */
  sample(dir, out = new Color()) {
    const s = this._sun, L = new Float64Array(3), l = Math.hypot(dir.x, dir.y, dir.z) || 1;
    this._model.radiance(viewerRadius(this.altitude), dir.x / l, dir.y / l, dir.z / l, s.x, s.y, s.z, L);
    return out.setRGB(L[0] * this.sunIntensity, L[1] * this.sunIntensity, L[2] * this.sunIntensity);
  }

  /**
   * CPU aerial perspective over distance world units towards dir: { transmittance, inscatter } as
   * rgb arrays, inscatter times sunIntensity and with the phases of aerial.js. Mirrors the GPU image.
   */
  aerialAt(distance, dir) {
    const A = this._model.A, m = new Float64Array(7), s = this._sun, l = Math.hypot(dir.x, dir.y, dir.z) || 1;
    distance = Number.isFinite(distance) ? Math.max(0, distance) : 0;
    const dy = dir.y / l, km = Math.min(distance * this.metersPerUnit * this.distanceScale / 1000, this.aerialDistance);
    const r = viewerRadius(this.altitude), dz = Math.sqrt(Math.max(0, 1 - dy * dy));
    const dt = km / 16, T = [1, 1, 1], R = [0, 0, 0], M = [0, 0, 0], S = [0, 0, 0];
    for (let i = 0; i < 16; i++) {
      const t = (i + 0.5) * dt, py = r + dy * t, pz = dz * t, ri = Math.sqrt(py * py + pz * pz), h = ri - RG;
      medium(A, h, m);
      const Ts = this._model.sunT(ri, py * s.y / ri);
      for (let c = 0; c < 3; c++) {
        const e = Math.exp(-m[4 + c] * dt), span = (1 - e) / Math.max(m[4 + c], 1e-7);
        R[c] += T[c] * m[c] * Ts[c] * span; M[c] += T[c] * m[3] * Ts[c] * span;
        S[c] += T[c] * (m[c] + m[3]) * this._model.msAt(h, c) * span; T[c] *= e;
      }
    }
    const nu = (dir.x * s.x + dir.y * s.y + dir.z * s.z) / l, pr = phaseR(nu), pm = phaseM(nu, A.g), E = this.sunIntensity;
    return { transmittance: T, inscatter: [0, 1, 2].map(c => (R[c] * pr + M[c] * pm + S[c]) * E) };
  }

  report() {
    return {
      low: this.low, formats: this._targets ? Object.fromEntries(Object.entries(this._targets).map(([k, t]) =>
        [k, t.texture.type === UnsignedInt101111Type ? 'R11G11B10F' : t.texture.type === HalfFloatType ? 'RGBA16F' : 'RGBA8'])) : null,
      sizes: SKY_LUT_SIZES, stats: { ...this.stats }, version: this._version, bytes: this.bytes,
      sunElevation: Math.asin(Math.max(-1, Math.min(1, this._sun.y))) * 180 / PI
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this._targets) for (const t of Object.values(this._targets)) t.dispose();
    if (this._materials) for (const m of Object.values(this._materials)) m.dispose();
    if (this._quad) this._quad.material = null;
    this._canvas?.removeEventListener?.('webglcontextrestored', this._restored);
    this._targets = null;
    this._materials = null;
    const U = this.uniforms;
    U.skyTransLUT.value = U.skyMSLUT.value = U.skyViewLUT.value = null;
    this.aerialUniforms.saltAerialLUT.value = null;
    this.aerialUniforms.saltAerialSun.value.w = 0;
  }
}

/** Build the sky images for a renderer (null: CPU model only, for SH9 and the horizon ring). */
export function createSkyLUT(renderer, options) {
  return new SkyLUT(renderer, options);
}

export { AERIAL_GLSL };
