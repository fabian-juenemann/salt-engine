import {BlendedProbe} from '../engine/capture-cache.js';

// Match the local sky and storm exposure while a fresh cube is in flight.
const gain=(phase,rain)=>(.018+.982*Math.min(1,phase*.73))*(1-.56*rain);
export class StudioProbe extends BlendedProbe{
  constructor(options){super({gain,...options})}
}
