// World-space animated cloud shadow light filter (3 noiseAt taps, dither-free).
const PERIOD = 128;
const C2 = 0.8660254;
const S2 = 0.5;
const F2 = 2.07;
const D2 = F2 * 1.16;
const C3 = 0.5;
const S3 = 0.8660254;
const F3 = 4.31;
const D3 = F3 * 1.34;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrap = (v) => ((v % PERIOD) + PERIOD) % PERIOD;
const opt = (v, fallback) => (Number.isFinite(v) ? v : fallback);

export const skyShadeGLSL = `
#ifndef SALT_SKY_SHADE
#define SALT_SKY_SHADE
uniform vec4 saltSkyShadeA, saltSkyShadeB, saltSkyShadeC;
float saltCloudTap(vec2 p){
  vec2 i=floor(p),f=p-i;
  f=f*f*f*(f*(f*6.-15.)+10.);
  return noiseAt((i+f+.5)*.0078125);
}
vec3 saltSkyShade(vec3 P,vec3 sun){
  float str=saltSkyShadeA.x;
  if(str<=0.)return vec3(1.);
  float sl=length(sun);
  vec3 sd=sl>1e-4?sun/sl:vec3(0.,1.,0.);
  float dh=saltSkyShadeA.z-P.y;
  float below=smoothstep(0.,28.,dh);
  float elev=smoothstep(-.02,.14,sd.y);
  float sy=max(sd.y,.16);
  vec2 p=(P.xz+sd.xz*(max(dh,0.)/sy))*saltSkyShadeA.y;
  // Analytical band-limiting keeps distant sea and terrain dither-free.
  vec2 dq=fwidth(p);
  float fp=max(dq.x,dq.y);
  float w1=1.-smoothstep(.32,1.45,fp);
  float w2=1.-smoothstep(.32,1.45,fp*2.07);
  float w3=1.-smoothstep(.32,1.45,fp*4.31);
  float n1=mix(.5,saltCloudTap(p-saltSkyShadeB.xy),w1);
  vec2 p2=vec2(.8660254*p.x+.5*p.y,-.5*p.x+.8660254*p.y)*2.07;
  float n2=mix(.5,saltCloudTap(p2-saltSkyShadeB.zw+(n1-.5)*.45),w2);
  vec2 p3=vec2(.5*p.x+.8660254*p.y,-.8660254*p.x+.5*p.y)*4.31;
  float n3=mix(.5,saltCloudTap(p3-saltSkyShadeC.xy),w3);
  float field=n1*.58+n2*.29+n3*.13;
  float cover=smoothstep(.37-.1*str,.67-.08*str,field);
  float core=smoothstep(.56,.9,field);
  float tau=(cover+.35*core)*str*elev*below;
  vec3 tint=exp2(-tau*vec3(3.1,2.65,2.1));
  float rim=cover*(1.-cover)*4.;
  tint+=vec3(.06,.07,.08)*(rim*(.55+.45*n3)*str*elev*below);
  // Only restore part of the obscured sky on a flash. StormLight supplies direct light.
  tint=mix(tint,vec3(1.),.38*sat(saltSkyShadeA.w));
  return min(tint,vec3(1.));
}
#endif
`;

const FILTER_HEADER = `${skyShadeGLSL}vec3 tintAt(vec3 P){return saltSkyShade(P,saltSun);}\n`;

export class SkyShade {
  constructor({ strength = 0.6, scale = 90, height = 210, windX = 8, windZ = 2, flash = 0 } = {}) {
    this._strength = clamp(opt(strength, 0.6), 0, 1);
    this._scale = Math.max(1e-3, opt(scale, 90));
    this._invScale = 1 / this._scale;
    this._height = opt(height, 210);
    this._windX = opt(windX, 8);
    this._windZ = opt(windZ, 2);
    this._flash = clamp(opt(flash, 0), 0, 4);
    this._time = 0;

    // Plain vec4 objects match Three.js uniform uploads with zero external imports.
    this._a = { x: this._strength, y: this._invScale, z: this._height, w: this._flash };
    this._b = { x: 0, y: 0, z: 37.3, w: 91.7 };
    this._c = { x: 73.1, y: 19.6, z: 0, w: 0 };

    this.uniforms = {
      saltSkyShadeA: { value: this._a },
      saltSkyShadeB: { value: this._b },
      saltSkyShadeC: { value: this._c }
    };
    this.header = FILTER_HEADER;
  }


  update(seconds, state) {
    if (state) {
      if (Number.isFinite(state.strength)) this._strength = clamp(state.strength, 0, 1);
      if (Number.isFinite(state.windX)) this._windX = state.windX;
      if (Number.isFinite(state.windZ)) this._windZ = state.windZ;
      if (Number.isFinite(state.flash)) this._flash = clamp(state.flash, 0, 4);
    }
    if (Number.isFinite(seconds)) {
      const dt = seconds - this._time;
      this._time = seconds;
      if (dt !== 0) {
        const vx = this._windX * this._invScale * dt;
        const vz = this._windZ * this._invScale * dt;
        this._b.x = wrap(this._b.x + vx);
        this._b.y = wrap(this._b.y + vz);
        this._b.z = wrap(this._b.z + (C2 * vx + S2 * vz) * D2);
        this._b.w = wrap(this._b.w + (-S2 * vx + C2 * vz) * D2);
        this._c.x = wrap(this._c.x + (C3 * vx + S3 * vz) * D3);
        this._c.y = wrap(this._c.y + (-S3 * vx + C3 * vz) * D3);
      }
    }
    this._a.x = this._strength;
    this._a.w = this._flash;
    return this;
  }
}
