import {WeatherCycle as Cycle} from './weather.base.js';
import {NightLight} from './night-light.js';
export {Snow,yawForSun,sunVector} from './weather.base.js';

// Keep the signed 1.0 clock intact. Its constructor samples before this
// subclass exists, so run the first authored sample once the sky is ready.
export class WeatherCycle extends Cycle {
  constructor({night,...settings}={}){
    super(settings);
    this.night=night===false?null:night instanceof NightLight?night:new NightLight(night);
    if(this.night)this.sample(0)
  }
  sample(seconds,lighting,motionTime=seconds){
    const frame=super.sample(seconds,lighting,motionTime);
    if(this.night)this.night.apply(frame,lighting);
    return frame
  }
}
