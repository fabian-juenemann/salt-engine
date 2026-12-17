import {clamp,lerp,smooth} from './math.js';

// Display-relative linear light. The low-light floor represents a viewer's
// partial dark adaptation, not a sensor calibrated in lux. Only the sky rig
// is adjusted. Windows, lamps, sparks and user interface keep their colors.
function level(x){
  if(!Number.isFinite(x)||x<0||x>1)throw RangeError('Expected a level between 0 and 1');
  return x
}
const blend=(c,k,r,g,b)=>c.setRGB(lerp(c.r,r,k),lerp(c.g,g,k),lerp(c.b,b,k));

export class NightLight {
  constructor({moon=.72,city=0,adaptation=1}={}){
    this.moon=moon;this.city=city;this.adaptation=adaptation
  }
  get moon(){return this._moon}
  set moon(v){this._moon=level(v)}
  get city(){return this._city}
  set city(v){this._city=level(v)}
  get adaptation(){return this._adapt}
  set adaptation(v){this._adapt=level(v)}

  apply(s,light){
    if(!Number.isFinite(s?.day))throw TypeError('Expected a fresh weather sample');
    if(s.day>=.85)return s;
    const {day,cloud,rain,snow,cover,wet}=s;
    const weight=smooth(.85,0,day);
    const blue=smooth(0,.16,day)*smooth(.85,.28,day);
    const elev=clamp(s.sun.y),precip=clamp(rain*.85+snow*.65);
    const lunar=this.moon*this.moon*(.42+.58*this.moon);
    const moon=lunar*smooth(0,.22,elev)*(1-cloud*(.86+.11*precip))*(1-.55*precip);
    const scatter=lunar*smooth(0,.14,elev)*(1-.42*cloud)*(1-.30*rain);
    const adaptation=this.adaptation,vis=.35+.65*adaptation;

    // Cloud cover absorbs rural starlight, while artificial light scattered
    // back from a city brightens the underside of low clouds.
    const town=this.city*(.45+.55*this.city)*(1+cloud*(.95-.15*rain)+.2*snow);
    // Preserve detail after an SDR display transform, without a blue flood.
    const key=.365*moon;
    const sky=(.0098*vis+.025*scatter)*(1-cloud*(.46+.16*rain));
    const rim=(.0225*vis+.048*scatter)*(1-cloud*(.38+.14*rain));
    const air=(.0139*vis+.028*scatter)*(1-cloud*(.48+.14*rain))*(1+.22*cover);
    const incident=.45*(key*elev+sky)+.55*rim+.02985*town;
    const ground=(.0058*vis+.16*incident+.018*blue*(1-.35*cloud))*
      (1-.18*wet*(1-cover))*(1+1.35*cover);
    const twilight=blue*(1-.37*cloud);
    blend(s.energy,weight,key*(1.04-.184*adaptation),key,key*(.92+.325*adaptation));
    blend(s.zenith,weight,sky*.605+town*.0128+twilight*.037,
      sky*.97+town*.0106+twilight*.054,sky*1.565+town*.0085+twilight*.095);
    blend(s.horizon,weight,rim*.724+town*.068+twilight*.087,
      rim+town*.048+twilight*.083,rim*1.443+town*.029+twilight*.097);
    blend(s.air,weight,air*.675+town*.037+twilight*.035,
      air+town*.026+twilight*.042,air*1.424+town*.016+twilight*.055);
    blend(s.ground,weight,ground*(.94+.08*town),ground,ground*(1.08-.13*town));
    if(light){
      const u=light.uniforms;
      u.saltEnergy.value.copy(s.energy);u.saltZenith.value.copy(s.zenith);
      u.saltHorizon.value.copy(s.horizon);u.saltAir.value.copy(s.air);
      u.saltGround.value.copy(s.ground)
    }
    return s
  }
}
