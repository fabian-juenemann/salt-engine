// Light that an eye spreads around a bright source. The photopic point spread function of J. J. Vos (1984) as printed
// in Yoshida et al., "Brightness of the glare illusion", APGV 2008, equations 3 to 6, with the angle t in degrees:
//   0.384 * 2.61e6 exp(-(t/0.02)^2) + 0.478 * 20.91/(t + 0.02)^3 + 0.138 * 72.37/(t + 0.02)^2   per steradian.
// The first term is the sharp image itself, which the scene already holds. The two others are the veil.
// A veil has the radiance illuminance * spread: it follows from the light of the source alone.
const CUBE=.478*20.91,SQUARE=.138*72.37,SOFT=.02,DEG=180/Math.PI;

/** Radiance per unit illuminance, one per steradian, at an angle in degrees. core adds the image itself. */
export function eyeSpread(degrees,core=false){
  const t=Math.max(0,degrees),d=t+SOFT;
  return CUBE/d**3+SQUARE/d**2+(core?.384*2.61e6*Math.exp(-((t/SOFT)**2)):0)
}
/** The veil of an evenly bright disc, per unit illuminance. angle and radius in degrees, soft is half a pixel. */
export function discVeil(angle,radius,soft=0){
  const x=Math.max(0,angle),a=Math.max(0,radius),e=SOFT*SOFT+soft*soft;
  let v;
  if(a*a<.01*(x*x+e))v=SQUARE/(x*x+e);
  else{
    // 1/(t^2 + e) added up over a disc has a closed form.
    const p=a*a+e-x*x,s=Math.sqrt(p*p+4*e*x*x);
    v=SQUARE/(a*a)*Math.log(p>0?(p+s)/(2*e):2*x*x/(s-p))
  }
  if(x>a){
    // Next to a wide disc its edge decides, far from it the disc is a point. Both meet at 1/t^3.
    const d=Math.sqrt(e),o=(x-a)/Math.max(a,1e-6),point=CUBE/(x+d)**3;
    const rim=CUBE/(2*d*(a*a+1e-12)*(1+RIM[2]*(x-a)/d)*(1+o*(RIM[0]+RIM[1]*o)));
    v+=a>2*d?rim:Math.min(point,rim)
  }
  return v
}
const RIM=[2.2,2/Math.PI,Math.PI/4];
/** Angle in degrees within which the veil of a source of this illuminance stays above a radiance. */
export const veilReach=(illuminance,floor=1e-3)=>Math.sqrt(Math.max(0,SQUARE*illuminance/floor));

const f=n=>{const s=String(+n.toPrecision(7));return /[.e]/.test(s)?s:s+'.'};
/** GLSL of discVeil() and of six rays that move light around the source without adding any. */
export const POINT_SPREAD_GLSL=`
float saltDiscVeil(float x,float a,float e){
  float v,xx=x*x,aa=a*a;
  if(aa<.01*(xx+e))v=${f(SQUARE)}/(xx+e);
  else{
    float p=aa+e-xx,s=sqrt(p*p+4.*e*xx);
    v=${f(SQUARE)}/aa*log(p>0.?(p+s)/(2.*e):2.*xx/max(s-p,1e-12));
  }
  if(x>a){
    float d=sqrt(e),q=x+d,o=(x-a)/max(a,1e-6);
    float rim=${f(CUBE/2)}/(d*(aa+1e-12)*(1.+${f(RIM[2])}*(x-a)/d)*(1.+o*(${f(RIM[0])}+${f(RIM[1])}*o)));
    v+=a>2.*d?rim:min(${f(CUBE)}/(q*q*q),rim);
  }
  return v;
}
// Mean 1 over a full turn, at every distance.
float saltGlareRays(vec2 delta,float x,float a,float e){
  vec2 p=abs(mat2(.9928,.1197,-.1197,.9928)*delta);
  float r=max(length(p),1e-7),line=min(p.y,abs(.8660254*p.x-.5*p.y))/r*x;
  float w=1.5*sqrt(e)+.012*x+.5*a,k=.5908*x/w;
  return mix(1.,k*exp(-line*line/(w*w)),smoothstep(1.7,3.4,k*2.));
}
`;
