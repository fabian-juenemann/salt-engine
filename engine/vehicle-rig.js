import {Matrix4,Quaternion,Vector3,Vector4} from 'three';
import {clamp} from './math.js';

const four=make=>Array.from({length:4},make);
const positive=n=>Number.isFinite(n)&&n>0;
const finite=(n,fallback=0)=>Number.isFinite(n)?n:fallback;

// Encode a stable ID, spoke attenuation and brake intensity in one float.
// Stay in the exact integer range of float32 even at maximum brake.
export function packWheelSignal(id,brake,speed,radius,spokes,dt){
  if(!Number.isInteger(id)||id<0||id>131071||!positive(radius)||!positive(spokes))
    throw RangeError('Expected a 17-bit ID, positive radius and spoke count');
  const sweep=Math.abs(finite(speed))*spokes*clamp(finite(dt),0,.034)/radius;
  const filter=Math.round(63*clamp((sweep-1.6)/3.4));
  return Math.fround(2*(id*64+filter)+clamp(finite(brake)))
}

// For small fleets. One vec4 per ride encodes body pitch and roll, tyre
// spin and steering plus twice the signed indicator state.
export const trafficRigGLSL=`
vec3 saltWheelSignal(float channel){
  float code=floor(channel*.5);
  return vec3(floor(code/64.),mod(code,64.)/63.,channel-code*2.);
}
mat2 saltRollPair(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float saltRide(inout vec3 pointLocal,inout vec3 n,vec3 centre,bool wheel,bool rolling,vec4 ride){
  float indicator=floor(.5+ride.w*.5);
  mat2 pitch=saltRollPair(wheel?(rolling?ride.z:0.):ride.x);
  pointLocal-=centre;
  pointLocal.yz=pitch*pointLocal.yz;n.yz=pitch*n.yz;
  if(wheel){
    if(centre.z>0.){
      mat2 steer=saltRollPair(2.*indicator-ride.w);
      pointLocal.xz=steer*pointLocal.xz;n.xz=steer*n.xz;
    }
  }else{
    mat2 bodyRoll=saltRollPair(ride.y);
    pointLocal.xy=bodyRoll*pointLocal.xy;n.xy=bodyRoll*n.xy;
  }
  pointLocal+=centre;
  return indicator;
}`;

// For a detailed moving vehicle. Apply to a wheel-relative position before
// its carrier matrix. The brake carrier itself never receives this spin.
export const wheelRigGLSL=`
void saltWheelDeform(inout vec3 q,inout vec3 n,inout vec3 tint,inout float rough,
                     vec4 spin,float pressure,float radius,float side,bool rubber){
  mat2 turn=mat2(spin.x,spin.y,-spin.y,spin.x);
  q.yz=turn*q.yz;n.yz=turn*n.yz;
  float scale=radius/.367;
  if(rubber){
    float foot=smoothstep(.285*scale,.363*scale,-q.y)*pressure;
    q.y=max(q.y-.011*scale*foot,-spin.z);
    q.x*=1.+.042*foot;
  }else{
    float blur=spin.w*(1.-smoothstep(.19*scale,.28*scale,length(q.yz)));
    tint=mix(tint,vec3(.143,.15,.166),blur*.52);
    rough=mix(rough,.49,blur);
    n=normalize(mix(n,vec3(side,0.,0.),blur*.41));
  }
}`;

// Per-wheel uniforms for one static combined vehicle mesh. The pose
// already contains suspension travel. Preserve it even on airborne wheels.
export class WheelSkin {
  constructor({track,wheelbase,radius,front=.5,minDepth=.79*radius,freeDepth=1.063*radius,load=5800,camber=.014}){
    if(![track,wheelbase,radius,minDepth,freeDepth,load].every(positive)||minDepth>radius||
      freeDepth<radius||!(front>0&&front<1)||!Number.isFinite(camber))
      throw RangeError('Invalid wheel dimensions, balance, load or camber');
    this.radius=radius;this.minDepth=minDepth;this.freeDepth=freeDepth;this.load=load;this.camber=camber;
    this.spin=four(()=>new Vector4(1,0,radius,0));
    this.road=four(()=>new Vector4(0,0,0,0));
    this.matrices=four((_,i)=>new Matrix4().makeTranslation(i&1?-track*.5:track*.5,radius,((i<2?1:0)-front)*wheelbase));
    this._left=new Vector3();this._up=new Vector3();this._forward=new Vector3();
    this._spare=new Vector3();this._inverse=new Matrix4();
    this._time=undefined;this.grounded=4;this.dirt=0
  }
  update(p,world,wet=0,rain=0,time=p.time??0){
    const dt=this._time===undefined?0:Math.min(.2,Math.max(0,time-this._time));
    const {radius}=this,speed=Math.abs(p.speed);
    wet=clamp(wet);rain=clamp(rain);
    const carry=1-Math.exp(-dt*(.16+.56*rain+Math.min(3.1,speed*.18)));
    const retain=Math.exp(-dt*(.16+.017*speed));
    if(world)this._inverse.copy(world).invert();
    const left=this._left,up=this._up,forward=this._forward,temp=this._spare;
    let grounded=0,dirt=0;
    for(let i=0;i<4;i++){
      const w=p.wheels[i],m=this.matrices[i],spin=this.spin[i],road=this.road[i];
      if(w.grounded)grounded++;
      if(world){
        const heading=p.yaw+w.steer;
        forward.set(Math.sin(heading),0,Math.cos(heading));
        if(w.grounded){
          up.set(-(w.dx??0),1,-(w.dz??0)).normalize()
        }else up.setFromMatrixColumn(world,1).normalize();
        const depth=w.grounded?Math.max(this.minDepth,Math.min(radius,(w.y-w.height)*up.y)):this.freeDepth;
        left.crossVectors(up,forward).normalize();
        forward.crossVectors(left,up);
        const camber=(i&1?-1:1)*(this.camber+Math.max(-.024,Math.min(.038,w.compression*.23)));
        const c=Math.cos(camber),s=Math.sin(camber);
        temp.copy(left);
        left.multiplyScalar(c).addScaledVector(up,s);
        up.multiplyScalar(c).addScaledVector(temp,-s);
        m.makeBasis(left,up,forward).setPosition(w.x,w.y,w.z).premultiply(this._inverse);
        const rapid=clamp((Math.abs(w.omega)-13)/49);
        spin.set(Math.cos(w.spin),Math.sin(w.spin),depth,rapid*rapid*(3-2*rapid));
      }
      const soil=w.grounded?clamp(.49*w.loose+.63*w.softness):0;
      const damp=Math.max(wet,w.grounded?clamp(w.wetness+w.water*12):0);
      if(time<this._time)road.set(0,0,0,0);
      road.x+=(soil-road.x)*carry;
      road.y=Math.max(damp,road.y*retain);
      road.z=w.grounded?clamp(w.load/this.load):0;
      dirt+=soil*(.3+.7*road.y)*(.24+.54*w.skid)
    }
    if(time<this._time)this.dirt=0;
    const spray=dirt*clamp(speed/13);
    this.dirt=clamp((this.dirt+dt*.36*spray)*Math.exp(-dt*(.004+.08*rain)));
    this.grounded=grounded;this._time=time;
    return this
  }
}

export function linkMatrix(matrix,a,b,r){
  const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z;
  const h=Math.sqrt(x*x+z*z);
  if(!h){
    if(!y)return matrix.makeScale(0,0,0).setPosition(a);
    return matrix.makeScale(r,y,y<0?-r:r).setPosition(a)
  }
  const d=r/Math.sqrt(h*h+y*y),c=x/h,s=z/h;
  return matrix.set(
    s*r,x,c*y*d,a.x,
    0,y,-h*d,a.y,
    -c*r,z,s*y*d,a.z,
    0,0,0,1)
}

// Instanced suspension. A spinning wheel alone leaves the brake and
// linkage buffers untouched. All geometry and anchors remain caller-owned.
export class WheelLinks {
  constructor({tyres,brakes,rods,wheels,radius,camber=[.026,.014],rate=.072}){
    if(!Array.isArray(wheels)||wheels.length!==4||!positive(radius)||!Array.isArray(camber)||
       camber.length!==2||!Number.isFinite(camber[0])||!Number.isFinite(camber[1])||!Number.isFinite(rate))
      throw RangeError('Expected four wheels, positive radius and two camber angles');
    let count=0;
    this.wheels=Array.from(wheels,({pivot,scale,origin,anchors=[]})=>{
      if(!pivot?.isObject3D||!scale?.isVector3||!origin?.isVector3||!Array.isArray(anchors))
        throw TypeError('Invalid wheel pivot, scale, origin or anchors');
      for(const link of anchors)if(!link?.a?.isVector3||!link.b?.isVector3||!positive(link.r))
        throw TypeError('Expected two link vectors and a positive radius');
      count+=anchors.length;
      return {pivot,scale,origin,anchors,angle:NaN,camber:NaN,roll:NaN}
    });
    const fits=(mesh,n)=>mesh?.isInstancedMesh&&mesh.count>=n&&mesh.instanceMatrix.count>=n;
    if(!fits(tyres,4)||!fits(brakes,4)||(count&&!fits(rods,count)))throw RangeError('Insufficient wheel instance capacity');
    this.radius=radius;this.camber=camber.slice();this.rate=rate;
    this.tyres=tyres;this.brakes=brakes;this.rods=rods;
    this.matrix=new Matrix4();this.joint=new Vector3();this.spin=new Quaternion();this.axis=new Vector3(1,0,0)
  }
  sync(pose,inverse,origin){
    const {matrix,joint,axis,spin}=this;
    let j=0,spinning=false,articulated=false;
    for(let i=0;i<4;i++){
      const state=this.wheels[i],{pivot,scale,anchors,origin:rest}=state;
      const w=pose.wheels?.[i],angle=w?.steer??(i<2?pose.steer??0:0);
      if(w&&Number.isFinite(w.x+w.y+w.z)){
        joint.set(w.x,w.y,w.z).sub(origin).applyQuaternion(inverse)
      }else{
        joint.copy(rest);joint.y+=w?.compression??0
      }
      const camber=this.camber[i>>1]+this.rate*(w?.compression??0);
      const roll=w?.spin??((pose.distance??0)/this.radius);
      const changed=angle!==state.angle||camber!==state.camber||!joint.equals(pivot.position);
      if(!changed&&roll===state.roll){j+=anchors.length;continue}
      spinning=true;
      state.angle=angle;state.camber=camber;state.roll=roll;
      pivot.rotation.set(0,angle,(i&1?-1:1)*camber,'YXZ');
      if(changed){
        articulated=true;
        pivot.position.copy(joint);
        this.brakes.setMatrixAt(i,matrix.compose(pivot.position,pivot.quaternion,scale));
        for(let k=0;k<anchors.length;k++){
          const rod=anchors[k];
          joint.copy(rod.b).applyQuaternion(pivot.quaternion).add(pivot.position);
          this.rods.setMatrixAt(j++,linkMatrix(matrix,rod.a,joint,rod.r))
        }
      }else j+=anchors.length;
      pivot.quaternion.multiply(spin.setFromAxisAngle(axis,roll));
      this.tyres.setMatrixAt(i,matrix.compose(pivot.position,pivot.quaternion,scale))
    }
    if(spinning)this.tyres.instanceMatrix.needsUpdate=true;
    if(articulated){
      this.brakes.instanceMatrix.needsUpdate=true;
      if(j)this.rods.instanceMatrix.needsUpdate=true
    }
  }
}

// Visual brake heat, wetness, apparent tyre motion and intervention lamp.
// Reuse a separate state per vehicle. Values are shading controls.
export function wheelFinish(out,pose,radius,dt){
  if(!positive(radius))throw RangeError('Expected positive wheel radius');
  const step=clamp(finite(dt),0,.12),speed=finite(pose.speed),brake=clamp(finite(pose.brake));
  let wet=0,omega=0,warning=false;
  for(let i=0;i<4;i++){
    const w=pose.wheels?.[i];
    wet+=finite(w?.wetness)*.25;omega+=Math.abs(finite(w?.omega,speed/radius))*.25;
    if(w?.abs||w?.traction)warning=true
  }
  const heat=finite(out.heat),demand=brake*clamp(Math.abs(speed)/32);
  out.heat=heat+(demand-heat)*(1-Math.exp(-step*(demand>heat?3.7:1.21)));
  out.wet=clamp(Math.max(wet,finite(out.wet)*Math.exp(-step*.85)));
  out.motion=clamp((omega-8)*.04);out.warning=warning;
  return out
}
