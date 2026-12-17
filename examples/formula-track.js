import {smooth} from '../engine/math.js';
import {RoadSurface} from '../engine/road-surface.js';
import {RoadLoop} from '../engine/road-loop.js';
export {wrap,deltaAlong} from '../engine/road-loop.js';

export class FormulaTrack extends RoadLoop {
  constructor(settings,wetness=0){
    super(settings.knots,{margin:settings.width*.5+settings.curb+settings.runoff+5});
    this.half=settings.width*.5;this.curb=settings.curb;
    this.wall=this.half+this.curb+settings.runoff;
    this.tunnel=settings.tunnel.map(t=>t*this.length);
    this.bridge=settings.bridge.map(t=>t*this.length);
    // Unroll the road to (lateral distance, station). This makes kerb
    // transitions local and avoids a second polyline search per tyre.
    const side=this.half+this.curb,strip=side+.11;
    const zones=settings.gravel.map(([a,b])=>({material:'gravel',rect:[-this.wall-2,a*this.length,this.wall+2,b*this.length],feather:2}));
    for(const [a,b] of [this.tunnel,this.bridge])
      zones.push({material:'concrete',rect:[-this.wall-2,a-2,this.wall+2,b+2],feather:1.9});
    zones.push({material:'concrete',rect:[-strip,-1,strip,this.length+1],feather:.21},
      {material:'asphalt',rect:[-.09-this.half,-1,this.half+.09,this.length+1],feather:.18});
    this.bed=new RoadSurface({material:'grass',wetness,zones})
  }
  get wetness(){return this.bed.wetness}
  set wetness(value){this.bed.wetness=value}
  shade(s){
    const a=this.tunnel;
    return smooth(a[0]-4,a[0]+5,s)*(1-smooth(a[1]-6,a[1]+4,s))
  }
  sample(x,z,out={}){
    return this.surface(this.bed,x,z,out,this.half,this.curb)
  }
}
