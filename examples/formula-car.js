import {wheelFinish} from '../engine/vehicle-rig.js';
import {
  DynamicDrawUsage,Group,InstancedMesh,Matrix4,Mesh,Object3D,Quaternion,Vector3
} from 'three';
import {sampleLivery,checkLivery} from './formula-car-plan.js';
import {clamp,palette} from './formula-car-shape.js';
import {aerodynamics,ghostShape} from './formula-car-body.js';
import {makeHelmet,armSleeve,steeringWheel,readout} from './formula-car-cabin.js';
import {coachwork,traceFinish} from './formula-car-finish.js';
import {RunningGear,connect} from './formula-car-wheel.js';
import {GroundContact} from './formula-car-shadow.js';

function mesh(parent,geometry,material){
  const node=new Mesh(geometry,material);
  node.name=geometry.name;parent.add(node);return node
}
const base={wheelbase:3.40,track:1.65,radius:.355,front:.46,cg:.36,steering:.47,redline:12600};
const finite=(x,fallback=0)=>Number.isFinite(x)?x:fallback;

// Parent is the static race scene. The root follows Vehicle.sample() in
// metres and radians, with +Z forward and +X to the driver's left.
export class FormulaCar{
  constructor(parent,vehicle={},options={}){
    if(!parent?.isObject3D)throw TypeError('Expected a Three scene or group');
    const config=this.config={...base,...vehicle,livery:checkLivery(vehicle.livery??sampleLivery)};
    for(const key of Object.keys(base))if(!Number.isFinite(config[key])||config[key]<=0)
      throw RangeError('vehicle.'+key+' must be positive');
    const {cg,wheelbase,track,front,radius,livery}=config,p=palette(livery);
    const sx=track/1.65,sz=wheelbase/3.4,dz=(.46-front)*wheelbase;
    this.ghost=!!options.ghost;this.disposed=false;this.shade=0;this.inside=false;
    const root=this.root=new Group(),frame=this.frame=new Group();
    root.name=this.ghost?'Costa Lume / ghost':'Costa Lume / '+livery.number;
    frame.name='Body at road datum';frame.position.set(0,-cg,dz);frame.scale.set(sx,1,sz);
    root.add(frame);
    // Keep the seat anchor outside the scaled model. Its world quaternion
    // remains orthonormal when the wheelbase and track are edited separately.
    this.cockpit=new Object3D();this.cockpit.name='Driver eye';
    this.cockpit.position.set(0,.993-cg,.022*sz+dz);
    this.cockpit.rotation.set(-.087,Math.PI,0,'YXZ');root.add(this.cockpit);
    this._gear=1;this._speed=0;this._rpm=0;this._surface={};
    if(this.ghost){
      this.material=traceFinish(livery);
      this.body=mesh(frame,ghostShape(p,radius,sx,sz),this.material);
      this.wheels=[]
    }else{
      const sun=options.sun?.isVector3?options.sun:options.light?.uniforms?.saltSun?.value;
      this.sun=sun??new Vector3(.42,.315,.86).normalize();
      this.finish=coachwork(livery,{...options,sun:this.sun});
      this.finish.uniforms.saltRaceFrame.value=frame.matrixWorld;
      const mat=this.material=this.finish.material;
      this.body=mesh(frame,aerodynamics(p,livery),mat);
      this.head=mesh(frame,makeHelmet(p,livery),mat);this.head.position.set(0,.962,-.032);
      this.steering=mesh(frame,steeringWheel(p),mat);this.steering.position.set(0,.802,.433);
      this.arms=new InstancedMesh(armSleeve(p),mat,4);
      this.arms.name='Driver / shoulder to wrist';this.arms.frustumCulled=false;
      this.arms.instanceMatrix.setUsage(DynamicDrawUsage);frame.add(this.arms);
      this.running=new RunningGear(this,p,config);
      this.wheels=this.running.wheels.map(w=>w.pivot);
      this.shadow=new GroundContact(root,config,this.sun);
      this._inv=new Quaternion();this._link=new Matrix4();
      this._wrist=new Vector3();this._elbow=new Vector3();this._shoulder=new Vector3()
    }
    // Record ownership before the kit can mount cameras or props on anchors.
    this._meshes=[];
    root.traverse(node=>{if(node.isMesh)this._meshes.push(node)});
    this.update({x:0,y:cg,z:0,yaw:0,speed:0},0);
    parent.add(root)
  }
  setShade(amount=0){
    this.shade=clamp(finite(amount));
    if(this.finish)this.finish.uniforms.carShade.value=this.shade;
    if(this.shadow)this.shadow.mesh.material.uniforms.amount.value=(1-this.shade)*clamp(this.sun.y*5);
    return this
  }
  setCockpit(value=true){
    this.inside=!!value;
    if(this.finish)this.finish.uniforms.saltRaceInside.value=Number(this.inside);
    if(this.head)this.head.visible=!this.inside;
    return this
  }
  setOpacity(value=1){
    if(this.ghost)this.material.uniforms.fade.value=clamp(finite(value,1));
    return this
  }
  _driveHands(steer){
    const wheel=this.steering,lock=clamp(steer*5.25,-1.31,1.31);
    if(lock===this._lock)return;
    this._lock=lock;
    // Wheel rotation is about its own inclined column. Follow the attached
    // wrists, moving each elbow only part of the steering displacement.
    wheel.rotation.set(.282,0,-lock,'XYZ');
    wheel.updateMatrix();
    for(let i=0;i<2;i++){
      const s=i?-1:1;
      const w=this._wrist.set(.164*s,-.019,-.081).applyMatrix4(wheel.matrix);
      const e=this._elbow.set(.18*s+.21*(w.x-.164*s),.561+.45*(w.y-.76),.151+.23*(w.z-.345));
      const shoulder=this._shoulder.set(.18*s,.679,-.014);
      this.arms.setMatrixAt(i*2,connect(this._link,e,w,1));
      this.arms.setMatrixAt(i*2+1,connect(this._link,e,shoulder,1.06))
    }
    this.arms.instanceMatrix.needsUpdate=true
  }
  update(pose,dt=0){
    if(this.disposed)return this;
    const {root,config}=this;
    root.position.set(finite(pose.x),finite(pose.y,config.cg),finite(pose.z));
    root.rotation.set(finite(pose.pitch),finite(pose.yaw),finite(pose.roll),'YXZ');
    const speed=finite(pose.speed);
    this._speed=Math.round(Math.abs(speed)*3.6);
    if(this.ghost)return this;
    const inv=this._inv.copy(root.quaternion).invert();
    this.running.sync(pose,inv,root.position);
    this.shadow.sync(pose,inv,this.shade);
    const steer=finite(pose.steer),brake=clamp(finite(pose.brake)),throttle=clamp(finite(pose.throttle));
    this._driveHands(steer);
    this.head.rotation.set(clamp(-finite(pose.acceleration)*.002,-.075,.075),
      clamp(steer*.74+finite(pose.yawRate)*.098,-.31,.31),
      clamp(finite(pose.cornering)*.004,-.11,.11),'YXZ');
    const u=this.finish.uniforms;
    this._gear=finite(pose.gear,1);this._rpm=finite(pose.rpm);
    const {heat,wet,motion,warning}=wheelFinish(this._surface,pose,config.radius,dt);
    u.rotorHeat.value=heat;u.carWet.value=wet;u.tyreMotion.value=motion;
    readout(u,this._gear,speed,this._rpm/config.redline,throttle,brake,warning);
    return this
  }
  report(){
    let geometries=0,meshes=0,draws=0,vertices=0,triangles=0,bytes=0,textureBytes=0;
    for(const node of this._meshes){
      const geo=node.geometry;
      meshes++;geometries++;vertices+=geo.attributes.position.count;
      for(const field of Object.values(geo.attributes))bytes+=field.array.byteLength;
      bytes+=geo.index.array.byteLength+(node.instanceMatrix?.array.byteLength??0);
      if(node.visible){
        draws++;triangles+=geo.index.count/3*(node.isInstancedMesh?node.count:1)
      }
    }
    if(this.finish&&!this.disposed){
      // Only include texture storage allocated by this car. The kit owns
      // optional material-library samples and its shared lighting resources.
      for(const map of [this.finish.environment,this.finish.cloth,this.finish.light?.noise]){
        if(!map)continue;
        const {width,height,data}=map.image,channels=data.byteLength/(width*height);
        textureBytes+=data.byteLength;
        if(map.generateMipmaps)for(let w=width,h=height;w>1||h>1;){
          w=Math.max(w>>1,1);h=Math.max(h>>1,1);textureBytes+=w*h*channels
        }
      }
    }
    return {geometries,meshes,draws,vertices,triangles,bytes,textureBytes,ghost:this.ghost,cockpit:this.inside,
      wheelCount:this.wheels.length,rpm:this._rpm,gear:this._gear,speed:this._speed}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.root.removeFromParent();
    for(const node of this._meshes){
      if(node===this.shadow?.mesh)continue;
      node.geometry.dispose();if(node.isInstancedMesh)node.dispose()
    }
    this._meshes.length=0;
    this.shadow?.dispose();
    if(this.finish)this.finish.dispose();else this.material.dispose();
    this.root.clear()
  }
}
