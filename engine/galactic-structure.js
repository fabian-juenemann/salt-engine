// Galactocentric coordinates in the disc. Positive azimuth runs from the
// Sun's radius towards Galactic rotation. Distances are in kiloparsecs.
// Reid et al. (2019), ApJ 885, 131, equation 1 and Table 2.
// https://doi.org/10.3847/1538-4357/ab4a11
// Measurements constrain segments. Beyond those spans the code constructs
// tapering continuations to suggest the poorly constrained far side.
export const KPC_PER_UNIT = 50000 / 3261.563777;
const DEG = Math.PI / 180;
const { abs, sin, cos, exp, tan, min, max } = Math;

export const ARM_FITS = Object.freeze([
  // Arm, measured azimuth range, kink azimuth, radius there, two pitches, width.
  ['Norma',        5,  54, 18,  4.46, -1.0, 19.5, 0.14],
  ['Scutum',       0, 104, 23,  4.91, 14.1, 12.1, 0.23],
  ['Sagittarius',  2,  97, 24,  6.04, 17.1,  1.0, 0.27],
  ['Local',       -8,  34,  9,  8.26, 11.4, 11.4, 0.31],
  ['Perseus',    -23, 115, 40,  8.87, 10.3,  8.7, 0.35],
  ['Outer',      -16,  71, 18, 12.24,  3.0,  9.4, 0.65]
].map(([name, lo, hi, kink, radius, before, after, width]) =>
  Object.freeze({name, lo, hi, kink, radius, before, after, width})));

export function armRadiusKpc(arm, beta) {
  const pitch = beta < arm.kink ? arm.before : arm.after;
  return arm.radius * exp((arm.kink - beta) * DEG * tan(pitch * DEG));
}

// Artistic extensions [begin, end, outer pitch, inner pitch, light]. The
// proposed Norma to Outer connection is uncertain (Reid et al., section
// 3.2.1). Cross-fade those two tracks over 44 degrees on the far side.
// The extensions are never used for picking or catalogue positions.
const spans = [
  [-195,  94, 11.4, 14.0, .68],
  [-238, 157, 12.5, 12.0, .98],
  [-180, 193, 13.2, 11.2, .79],
  [ -40,  64, 11.5, 11.0, .81],
  [-146, 263, 11.8, 13.0, 1.00],
  [ -73, 209, 11.7,  9.3, .56]
];

function ramp(a,b,x) {
  const t = max(0,min(1,(x-a)/(b-a)));
  return t*t*(3-2*t);
}

// Integrate the change of slope over 22 degrees outside the measured span.
// The log-radius and its first derivative meet the fitted segment continuously.
function extension(arm,beta,pitch1,pitch2) {
  const edge = max(arm.lo,min(arm.hi,beta));
  if (edge === beta) return armRadiusKpc(arm,beta);
  const a = tan(DEG * (beta < edge ? arm.before : arm.after));
  const b = tan(DEG * (beta < edge ? pitch1 : pitch2));
  const delta = beta - edge;
  const blend = abs(delta) < 22 ? abs(delta)/44 : 1 - 11/abs(delta);
  return armRadiusKpc(arm,edge) * exp(-delta * DEG * (a + (b-a)*blend));
}

// Precompute one table across azimuth, then use an inexpensive rational
// profile per texel. The temporary table is released after baking the atlas.
// Each sample stores radius, reciprocal width, light and the offset of a
// synthetic spur. Its slow variation along a track lets a spur leave a
// ridge or merge with it, independently of the shorter gas filaments.
export function makeArmTable() {
  const n = 2048, stride = 4 * ARM_FITS.length;
  const data = new Float32Array(n * stride);
  const count = new Uint8Array(n);
  for (let i=0;i<ARM_FITS.length;i++) {
    const arm = ARM_FITS[i];
    const [start,end,outer,inner,weight] = spans[i];
    for (let k=Math.ceil(start*n/360);k<=Math.floor(end*n/360);k++) {
      const beta=k*360/n;
      const r=extension(arm,beta,outer,inner);
      if (r<2.1 || r>17) continue;
      const u=beta*DEG;
      const unobserved=ramp(0,40,max(arm.lo-beta,beta-arm.hi));
      const radius=r+unobserved*(.16*sin(u*3.1+i)+.09*sin(u*7.7-i));
      const w=max(.13,arm.width+.036*(radius-arm.radius));
      const j=k & (n-1);
      const ix=j*stride+4*count[j]++;
      if(count[j]>ARM_FITS.length)throw Error('Milky Way arm table overflow');
      const taper=ramp(start,min(arm.lo,start+44),beta)*(1-ramp(max(arm.hi,end-44),end,beta));
      // Illustrate the Sagittarius gap and the weaker star formation along
      // Perseus at longitudes 50 to 90 degrees (sections 3.2.3 and 3.2.4).
      // Neither these light levels nor the spurs are measured fluxes.
      const gap=i===2 ? .27+.73*ramp(3,13,abs(beta-24))
        : i===4 ? 1-.52*ramp(27,39,beta)*(1-ramp(66,80,beta)) : 1;
      const groups=.88+.27*sin(5.7*u+i)+.19*cos(11.3*u+i*3)+.16*sin(17.6*u-i*2);
      // Vary the width of the luminous material about the fitted track.
      const spread=1+.14*sin(7.43*u-1.6*i)+.11*cos(12.1*u+2.7*i);
      data[ix]=radius/KPC_PER_UNIT;
      data[ix+1]=KPC_PER_UNIT/((.056+w*1.28)*spread);
      data[ix+2]=weight*taper*gap*groups*(1-.18*unobserved);
      data[ix+3]=1.84*sin(4.29*u+.65*i)+.93*cos(7.31*u-1.6*i);
    }
  }
  // Returns an allocation-free sampler. Channels are the young population,
  // inward dust lane and the broad, older disc component, respectively.
  return (angle,radius,drift,split,out)=>{
    const j=Math.round(angle*n/(Math.PI*2)) & (n-1);
    let warm=0,young=0,dust=0;
    for(let i=j*stride,end=i+count[j]*4;i<end;i+=4){
      const offset=(radius-data[i]+drift)*data[i+1];
      if(abs(offset)>4.8)continue;
      const weight=data[i+2];
      const u=offset*offset;
      warm+=weight/(1+.43*u);
      const ridge=1/(1+1.04*u);
      const fork=data[i+3];
      const spur=offset-fork+.72*split;
      young+=weight*(.90*ridge*ridge+(.09+.23*abs(fork))/(1+3.5*spur*spur));
      const a=offset+.48+.32*split;
      const b=spur+.29-.27*split;
      const h=1/(1+4.7*a*a);
      dust+=weight*(h*h+.42/(1+8*b*b));
    }
    out[0]=young;out[1]=dust;out[2]=warm;
  };
}
