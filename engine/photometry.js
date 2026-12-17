import {Color,DirectionalLight,Group,HemisphereLight,PointLight,SpotLight,Vector3} from 'three';
import {smooth,TAU} from './math.js';

const pi=Math.PI;
function value(name,x,min=0,max=Infinity){
  if(!Number.isFinite(x)||x<min||x>max)throw RangeError('Invalid '+name);
  return x
}
function vector(name,p){
  if(p?.isVector3)p=[p.x,p.y,p.z];
  if(!Array.isArray(p)||p.length!==3||!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2]))
    throw TypeError('Expected three coordinates for '+name);
  return new Vector3(...p)
}

// Kang et al. (2002) Planckian locus, CIE xy to linear sRGB at unit Y.
// Clip out-of-gamut channels before restoring the photometric intensity.
export function kelvinColor(k){
  const u=1000/value('kelvin',k,1667,25000);
  const x=k<=4000?((-.2661239*u-.2343589)*u+.8776956)*u+.179910:
    ((-3.0258469*u+2.1070379)*u+.2226347)*u+.24039;
  const y=k<=2222?((-1.1063814*x-1.34811020)*x+2.18555832)*x-.20219683:
    k<=4000?((-.9549476*x-1.37418593)*x+2.09137015)*x-.16748867:
    ((3.081758*x-5.8733867)*x+3.75112997)*x-.37001483;
  const X=x/y,Z=(1-x-y)/y;
  const r=Math.max(0,3.24097*X-1.53738-.49861*Z);
  const g=Math.max(0,-.96924*X+1.87597+.04156*Z);
  const b=Math.max(0,.05563*X-.20398+1.05697*Z);
  return new Color(r,g,b).multiplyScalar(1/(.2126*r+.7152*g+.0722*b))
}

export function cameraEV100(fNumber,seconds,iso=100){
  if(![fNumber,seconds,iso].every(x=>Number.isFinite(x)&&x>0))throw RangeError('Invalid camera exposure');
  return 2*Math.log2(fNumber)-Math.log2(seconds)+Math.log2(100)-Math.log2(iso)
}

function daylight({altitude,azimuth=0,cloud=0,lux,skyLux,kelvin}){
  const h=value('sun altitude',altitude,-90,90)*pi/180;
  const a=value('sun azimuth',azimuth,-Infinity)%360*pi/180;
  const v=Math.max(0,Math.sin(h)),level=Math.cos(h);
  value('cloud',cloud,0,1);
  // Artist-adjustable daylight estimate. Project direct normal lux only once.
  const direct=value('sun lux',lux===undefined?126000*v/(.2+v)*(1-cloud)**2:lux);
  lux=v>0?direct:0;
  skyLux=value('sky lux',skyLux===undefined?(20000-10000*cloud)*v:skyLux);
  if(kelvin===undefined)kelvin=2600+2800*smooth(0,.55,v);
  return {type:'sun',direction:new Vector3(Math.sin(a)*level,Math.sin(h),-Math.cos(a)*level),
    color:kelvinColor(kelvin),kelvin,cloud,lux,skyLux,horizontalLux:lux*v+skyLux,
    skyColor:kelvinColor(9000-2500*cloud)}
}

function local({type,position,lumens,candela,kelvin=3000,range=0,radius=0,direction,outer,inner}){
  if(type!=='point'&&type!=='spot')throw TypeError('Expected point or spot');
  if(type==='point'&&(direction!==undefined||inner!==undefined||outer!==undefined))
    throw TypeError('A point light cannot have a spot cone');
  if((lumens===undefined)===(candela===undefined))throw TypeError('Supply exactly one of lumens and candela');
  const light={type,position:vector('position',position),kelvin,color:kelvinColor(kelvin),
    range:value('range',range),radius:value('radius',radius)};
  let solidAngle=2*TAU;
  if(type==='spot'){
    if(outer===undefined)outer=pi/4;
    if(inner===undefined)inner=.74*outer;
    value('outer',outer,0,pi/2);value('inner',inner,0,outer);
    const axis=vector('direction',direction),length=axis.length();
    const lo=Math.cos(outer),hi=Math.cos(inner);
    if(!(length>0&&Number.isFinite(length)&&hi-lo>1e-7))throw RangeError('Invalid spot axis or cone');
    Object.assign(light,{direction:axis.normalize(),inner,outer});
    // Smoothstep has mean 1/2 over the cosine interval of the penumbra.
    solidAngle=pi*(2-lo-hi)
  }
  light.candela=value('candela',candela===undefined?value('lumens',lumens)/solidAngle:candela);
  light.lumens=value('lumens',lumens===undefined?candela*solidAngle:lumens);
  return light
}

function mixLight(out,a,m,b,n){
  out.setRGB(a.r*m+b.r*n,a.g*m+b.g*n,a.b*m+b.b*n)
}

// One snapshot per authored lighting change. The same scale
// applies before shading to every source on both SDR and HDR paths.
export class Photometry{
  constructor({sun,lights=[],meter=[0,0,0],ev100,compensation=0}={}){
    if(!Array.isArray(lights))throw TypeError('Expected lights array');
    this.sun=sun===undefined?null:daylight(sun);
    this.lights=Array.from(lights,local);
    this.meterLux=this.luxAt(meter);
    value('compensation',compensation,-Infinity);
    this.ev100=ev100===undefined?this.meterLux>0?Math.log2(this.meterLux/2.5):0:value('ev100',ev100,-Infinity);
    this.scale=value('exposure scale',2**(compensation-this.ev100)/1.2,Number.MIN_VALUE);
    this.sky=new Color(0);this.ground=new Color(0);
    const s=this.sun;
    if(s){
      s.intensity=value('sun intensity',s.lux*this.scale);
      this.sky.copy(s.skyColor).multiplyScalar(value('sky intensity',s.skyLux*this.scale));
      mixLight(this.ground,this.sky,.2,s.color,.2*s.intensity*Math.max(0,s.direction.y))
    }
    for(const l of this.lights)l.intensity=value('light intensity',l.candela*this.scale)
  }

  // Incident illuminance on an upward-facing, unobstructed horizontal meter.
  luxAt(position,mode='ideal'){
    if(mode!=='ideal'&&mode!=='three'&&mode!=='salt')throw TypeError('Unknown falloff model');
    const p=vector('meter',position),salt=mode==='salt';
    let lux=this.sun?.horizontalLux??0;
    for(const l of this.lights){
      const x=l.position.x-p.x,y=l.position.y-p.y,z=l.position.z-p.z;
      if(y<=0||!l.candela)continue;
      const d2=Math.max(x*x+y*y+z*z,salt?1e-5:0);
      const q=l.range?d2/(l.range*l.range):0;
      if(q>=1)continue;
      const d=Math.sqrt(d2),a=l.direction;
      const cone=a?smooth(Math.cos(l.outer),Math.cos(l.inner),-(a.x*x+a.y*y+a.z*z)/d):1;
      const gate=mode==='ideal'?1:(1-(salt?q:q*q))**2;
      const denominator=salt?d2+l.radius*l.radius:mode==='three'?Math.max(.01,d2):d2;
      lux+=l.candela*cone*gate*(y/d)/denominator
    }
    return value('meter lux',lux)
  }

  apply(lighting,locals=lighting.lamp){
    const u=lighting.uniforms,s=this.sun,slots=locals?.positions?.length??0;
    if(slots<this.lights.length||this.lights.some(l=>l.direction&&!locals?.cones))
      throw RangeError('Expected enough LocalLights slots with matching spot support');
    for(let i=0;i<slots;i++){
      const l=this.lights[i];
      if(!l){locals.off(i);continue}
      locals.set(i,l.position,l.color,l.intensity,l.range||1,l.radius);
      if(!l.range)locals.positions[i].w=0; // inverse squared range, no cutoff
      if(l.direction)locals.cone(i,l.direction,l.outer,l.inner);
      else if(locals.cones)locals.point(i)
    }
    if(s)u.saltSun.value.copy(s.direction);
    if(s)u.saltEnergy.value.copy(s.color).multiplyScalar(s.intensity);
    else u.saltEnergy.value.setRGB(0,0,0);
    // Invert Lighting.surface's diffuse blend (.55 pole + .21 horizon).
    // This puts Lambert's 1/pi in the Salt fill, as in Three's shader.
    const horizon=u.saltHorizon.value.copy(this.sky).multiplyScalar(.9/pi);
    mixLight(u.saltZenith.value,this.sky,1/(.55*pi),horizon,-.21/.55);
    mixLight(u.saltGround.value,this.ground,1/(.55*pi),horizon,-.21/.55);
    u.saltAir.value.copy(horizon);
    u.saltDay.value=s&&(s.lux||s.skyLux)?1:0;
    u.saltCloud.value=s?.cloud??0;
    return this
  }

  three(){
    const group=new Group(),s=this.sun;
    if(s){
      const key=new DirectionalLight(s.color,s.intensity);
      key.position.copy(s.direction);
      group.add(key,key.target,new HemisphereLight(this.sky,this.ground,1))
    }
    for(const l of this.lights){
      const obj=l.direction?new SpotLight(l.color,l.intensity,l.range,l.outer,1-l.inner/l.outer,2):
        new PointLight(l.color,l.intensity,l.range,2);
      obj.position.copy(l.position);group.add(obj);
      if(l.direction){
        obj.target.position.copy(l.position).add(l.direction);group.add(obj.target)
      }
    }
    return group
  }
}

// Photographic exposure helpers (own code after the published camera equations, see Lagarde and
// de Rousiers 2014): a sensor at EV100 saturates at the luminance 1.2 * 2^EV100 (q 0.65, K 12.5),
// so its linear exposure scale is 1 / (1.2 * 2^EV100), the same scale Photometry applies to its
// sources. Reflected-light metering reads L = 2^EV100 * 12.5 / 100, incident metering
// E = 2^EV100 * 2.5 (calibration C 250), the reading Photometry uses for its meter.
export const EV100_PRESETS=Object.freeze({
  sunny16:15,hazySun:14,cloudy:13,overcast:12,openShade:12,sunset:10,
  brightInterior:8,interior:7,dimInterior:5,nightStreet:4,moonlight:-2
});
// A finite EV can still leave the float range (2^2000): such a result is an error, never 0 or Infinity.
function representable(name,x){
  if(!(x>0&&Number.isFinite(x)))throw RangeError(`${name} out of the representable range`);
  return x
}
export function exposureFromEV100(ev100,compensation=0){
  value('ev100',ev100,-Infinity);value('compensation',compensation,-Infinity);
  return representable('Exposure',2**(compensation-ev100)/1.2)
}
// log2(L * 100 / 12.5) as log2(L) + 3: no overflow for the largest luminance.
export function ev100FromLuminance(luminance){
  return Math.log2(value('luminance',luminance,Number.MIN_VALUE))+3
}
export function luminanceFromEV100(ev100){return representable('Luminance',2**value('ev100',ev100,-Infinity)*.125)}
// log2(E / 2.5) as log2(E) - log2(2.5): no underflow for the smallest illuminance.
export function ev100FromIlluminance(lux){return Math.log2(value('illuminance',lux,Number.MIN_VALUE))-Math.log2(2.5)}
export function illuminanceFromEV100(ev100){return representable('Illuminance',2.5*2**value('ev100',ev100,-Infinity))}

/**
 * Sets lens.exposure to the photographic scale of one exposure. Give a Photometry, an EV100
 * preset name, a number, or a camera ({fNumber, seconds, iso}); compensation in stops. An
 * ExposureMeter on the lens still moves around this base. Returns the EV100 and the scale.
 * For scenes lit in physical units only (lux, candela, nits, unscaled): a scene whose lights were
 * already scaled for display (Photometry.scale baked in, or hand-tuned intensities near 1) would be
 * exposed twice and come out nearly black.
 */
export function applyPhotometry(lens,exposure,{compensation=0}={}){
  if(!lens||typeof lens.exposure!=='number')throw TypeError('applyPhotometry expects a LensPass');
  let ev100;
  if(exposure instanceof Photometry){
    lens.exposure=representable('Exposure',exposure.scale*2**value('compensation',compensation,-Infinity));
    return {ev100:exposure.ev100,exposure:lens.exposure}
  }
  if(typeof exposure==='string'){
    ev100=EV100_PRESETS[exposure];
    if(ev100===undefined)throw RangeError('Unknown EV100 preset '+exposure)
  }else if(typeof exposure==='number')ev100=exposure;
  else if(exposure&&typeof exposure==='object'){
    const {fNumber,seconds,iso=100,...rest}=exposure;
    if(Object.keys(rest).length)throw TypeError('Unknown camera option '+Object.keys(rest)[0]);
    ev100=cameraEV100(fNumber,seconds,iso)
  }else throw TypeError('applyPhotometry expects a Photometry, an EV100, a preset name or a camera');
  lens.exposure=exposureFromEV100(ev100,compensation);
  return {ev100,exposure:lens.exposure}
}
