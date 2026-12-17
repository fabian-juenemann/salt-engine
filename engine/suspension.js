// Visual response to longitudinal and lateral velocity changes. The chassis
// and wheels share the traffic clock. No collision solver or render dependency.
const tau=2*Math.PI;
const limit=(n,max)=>Math.max(-max,Math.min(max,n));
const positive=n=>Number.isFinite(n)&&n>0;

export class Suspension{
  constructor({radius=.34,wheelbase=2.7,hz=1.72,damping=.76,phase=0}={}){
    if(!positive(radius)||!positive(wheelbase)||!positive(hz)||hz>30||
       !positive(damping)||damping>1||!Number.isFinite(phase))throw RangeError('Invalid suspension settings');
    this.radius=radius;this.wheelbase=wheelbase;this.phase=phase;
    this._omega=tau*hz;this._decay=this._omega*damping;this._osc=this._omega*Math.sqrt(1-damping*damping);
    this.reset()
  }
  reset(){
    this.pitch=this.roll=this.steer=this.brake=this._pitchRate=this._rollRate=this._target=0;
    this.wheel=this.phase%tau;this._speed=undefined;return this
  }
  update(dt,{speed,yaw,travelled,braking=false},lag=0){
    if(!(Number.isFinite(dt)&&dt>=0&&Number.isFinite(lag)&&lag>=0&&Number.isFinite(speed)&&
      Number.isFinite(yaw)&&Number.isFinite(travelled)))throw RangeError('Invalid vehicle motion');
    const wheel=((travelled+speed*lag)/this.radius+this.phase)%tau;
    if(!Number.isFinite(wheel))throw RangeError('Wheel displacement exceeds numeric range');
    const light=braking||Math.abs(speed)<.03;
    yaw%=tau;
    const distance=travelled-this._distance;
    if(this._speed===undefined||dt>.25||Math.abs(distance)>2+2*Math.abs(speed)*dt||
      distance<-.01&&speed>=0&&this._speed>=0){
      this.reset()
    }else if(dt>0){
      const turn=Math.atan2(Math.sin(yaw-this._yaw),Math.cos(yaw-this._yaw));
      const dv=speed-this._speed,ds=distance||speed*dt;
      // Exact solution of the underdamped oscillator between impulses.
      // An unchanged speed on a duplicate display frame adds no impulse.
      const k=this._omega**2,a=this._decay,w=this._osc,decay=Math.exp(-a*dt);
      const b=decay*(w?Math.sin(w*dt)/w:dt),c=decay*Math.cos(w*dt);
      const pv=this._pitchRate-k*.0053*limit(dv,1.7);
      const rv=this._rollRate+k*.0048*limit(speed*turn,1.8);
      this._pitchRate=(c-a*b)*pv-k*b*this.pitch;
      this._rollRate=(c-a*b)*rv-k*b*this.roll;
      this.pitch=limit((c+a*b)*this.pitch+b*pv,.037);
      this.roll=limit((c+a*b)*this.roll+b*rv,.053);
      // Hold the last command between logical ticks on faster displays.
      if(distance||turn||Math.abs(speed)<.03){
        this._target=Math.abs(ds)>.001?limit(Math.atan(this.wheelbase*turn/ds),.56):0
      }
      this.steer+=(this._target-this.steer)*(1-Math.exp(-14*dt));
      if(!light)this.brake*=Math.exp(-19*dt);
      if(Math.abs(this.pitch)+Math.abs(this._pitchRate)<1e-5)this.pitch=this._pitchRate=0;
      if(Math.abs(this.roll)+Math.abs(this._rollRate)<1e-5)this.roll=this._rollRate=0;
      if(Math.abs(this.steer)<1e-5)this.steer=0;
      if(this.brake<.001)this.brake=0
    }
    if(light)this.brake=1;
    this._speed=speed;this._yaw=yaw;this._distance=travelled;
    this.wheel=wheel;
    return this
  }
}
