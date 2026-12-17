import {LensPass} from './lens.js';

// Preserve the real reprojection matrices across fast, continuous travel.
// LensPass uses lastEye only as the two-unit distance guard. Its other cut
// checks (scene, camera, attitude, clock and explicit cuts) remain in force.
export class TravelLens extends LensPass {
  constructor(renderer,{maxSpeed=0,...options}={}){
    if(!Number.isFinite(maxSpeed)||maxSpeed<0)throw RangeError('Expected a nonnegative camera speed');
    super(renderer,options);
    this.maxSpeed=maxSpeed
  }
  render(stage){
    const c=stage.camera,dt=(stage.time??0)-this.lastTime;
    const allowance=dt*this.maxSpeed;
    if(allowance>2&&dt<=.135&&this.history&&this.lastCamera===c&&this.lastScene===stage.scene){
      c.getWorldPosition(this.eye);
      const d2=this.lastEye.distanceToSquared(this.eye);
      if(d2>4&&d2<=allowance*allowance*(1+1e-10)){
        this.lastEye.copy(this.eye);
        // An invalid camera can fail in validation before LensPass owns
        // the frame. Never reuse this temporary guard after a failed draw.
        try{return super.render(stage)}catch(error){this.cut();throw error}
      }
    }
    super.render(stage)
  }
}
