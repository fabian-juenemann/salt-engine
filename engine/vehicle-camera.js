import {Vector3} from 'three';
import {clamp,damp,smooth} from './math.js';

const angle=a=>Math.atan2(Math.sin(a),Math.cos(a));
const modes=['chase','cockpit','nose'];

function height(ground,x,z,out,fallback){
  if(!ground)return fallback;
  out.height=NaN;
  const value=(typeof ground==='function'?ground(x,z,out):ground.sample(x,z,out))??out;
  if(!Number.isFinite(value.height))throw RangeError('Expected finite camera ground height');
  return value.height
}

// Follow an interpolated vehicle pose. The road projection is optional.
// When supplied it can shorten the boom only near a side wall.
export class VehicleCamera {
  constructor(camera,{model=null,ground=null,route=null,wall=Infinity,halfWidth=Infinity,
    view='chase',cg=.52,follow=5.7,eye=2.15,fov=58,cockpitFov=60,shake=.38,
    aim=6,noseHeight=.66,noseReach=2.13,reducedMotion=false}={}){
    if(!camera?.isPerspectiveCamera||ground&&typeof ground!=='function'&&typeof ground.sample!=='function'||
      route&&typeof route.project!=='function')throw TypeError('Expected perspective camera and ground or route callbacks');
    if(![cg,follow,eye,fov,cockpitFov,shake,aim,noseHeight,noseReach].every(Number.isFinite)||
      cg<0||follow<=0||eye<=0||fov<=0||fov>=165||cockpitFov<=0||cockpitFov>=180||shake<0||shake>1||
      aim<=0||!(wall>.53&&halfWidth>0)||wall!==Infinity&&(!route||!Number.isFinite(wall))||
      halfWidth!==Infinity&&!Number.isFinite(halfWidth))
      throw RangeError('Invalid vehicle camera settings');
    this.camera=camera;this.model=model;this.ground=ground;this.route=route;
    this.cfg={cg,wall,halfWidth,follow,eye,fov,cockpitFov,shake,aim,noseHeight,noseReach};
    this.reduced=!!reducedMotion;this.target=new Vector3();this.scale=new Vector3();
    this.floor={};this.ahead={};this.candidate={};this.here={};
    this.head=0;this.eye=0;this.mode=view;this.view=view;this.nextCut=true
  }
  get mode(){return this._mode}
  set mode(value){
    if(!modes.includes(value))throw RangeError('Unknown vehicle camera view');
    if(value==='cockpit'&&!this.model?.cockpit?.isObject3D||value==='nose'&&!this.model?.root?.isObject3D)
      throw TypeError('This view needs a cockpit or root mount');
    if(value!==this._mode){this._mode=value;this.nextCut=true}
  }
  cycle(){
    let i=modes.indexOf(this.mode);
    do{i=(i+1)%modes.length}
    while(i===1&&!this.model?.cockpit?.isObject3D||i===2&&!this.model?.root?.isObject3D);
    return this.mode=modes[i]
  }
  // Also usable for a custom establishing shot with the same camera.
  finish(fov,near=.105){
    const c=this.camera;
    if(!(fov>0&&fov<180&&near>0&&near<c.far))throw RangeError('Invalid vehicle camera lens');
    const changed=Math.abs(c.fov-fov)>.04||c.near!==near;
    if(changed){c.near=near;c.fov=fov}
    if(changed||c.aspect!==this.aspect){
      this.aspect=c.aspect;c.updateProjectionMatrix()
    }
    c.updateMatrixWorld()
  }
  update(p,dt,frame){
    const c=this.camera,k=this.cfg,mode=this.mode,cut=this.nextCut||!!frame?.cut||mode!==this.view;
    const time=frame?.time??p.time??0,impact=frame?.impact??0,rate=p.yawRate??0,turn=p.cornering??0;
    const roll=p.roll??0,speed=Math.abs(p.speed??0),ground=this.ground,route=this.route;
    if(!Number.isFinite(p.x+p.y+p.z+p.yaw+dt+time+impact+rate+turn+roll+speed)||dt<0)
      throw RangeError('Expected finite vehicle pose and nonnegative time step');
    let u=frame?.offset;
    if(u===undefined)u=route&&(k.wall!==Infinity||k.halfWidth!==Infinity)?route.project(p.x,p.z,this.here).u:0;
    if(!Number.isFinite(u))throw RangeError('Invalid camera lateral offset');
    const interior=mode==='cockpit';
    if(cut)this.model?.setCockpit?.(interior);
    const factor=smooth(7,70,speed),lean=this.reduced?0:k.shake;
    const rough=k.halfWidth<Infinity?smooth(k.halfWidth,k.halfWidth+2,Math.abs(u)):0;
    const vibration=lean*(.013*factor+.009*clamp(impact,0,11)+.017*rough*factor);
    let fov=k.fov+factor*5;
    if(interior){
      const eye=this.model.cockpit;
      eye.updateWorldMatrix(true,false);eye.matrixWorld.decompose(c.position,c.quaternion,this.scale);
      c.position.y+=vibration*.42*Math.sin(time*77);
      c.rotateY(clamp(rate*.049,-.067,.067));
      c.rotateZ(lean*clamp(turn*.0018,-.04,.04));
      fov=k.cockpitFov
    }else if(mode==='nose'){
      const root=this.model.root;
      root.updateWorldMatrix(true,false);
      root.matrixWorld.decompose(this.target,c.quaternion,this.scale);
      c.position.set(0,k.noseHeight-k.cg,k.noseReach).applyMatrix4(root.matrixWorld);
      c.rotateY(Math.PI);c.rotateX(-.048+vibration*.1*Math.sin(time*77));
      fov=k.fov+8+factor*6
    }else{
      const look=p.yaw+clamp(rate*.054,-.14,.14);
      this.head=cut?look:this.head+angle(look-this.head)*(1-Math.exp(-13*dt));
      const d=k.follow+.58*factor;
      let ox=p.x-Math.sin(this.head)*d,oz=p.z-Math.cos(this.head)*d;
      if(Math.abs(u)>k.wall-d-1.6){
        const q=route.project(ox,oz,this.candidate);
        if(Math.abs(q.u)>k.wall-.53){
          const limit=Math.sign(q.u)*(k.wall-.53);
          ox=q.x+q.tz*limit;oz=q.z-q.tx*limit
        }
      }
      const floor=height(ground,ox,oz,this.floor,p.y-k.cg);
      const aim=this.head+clamp(rate*.096,-.18,.18);
      const ax=p.x+Math.sin(aim)*k.aim,az=p.z+Math.cos(aim)*k.aim;
      const ay=height(ground,ax,az,this.ahead,p.y-k.cg);
      const desired=floor+k.eye+.27*factor;
      this.eye=cut?desired:damp(this.eye,desired,19,dt);
      c.position.set(ox,Math.max(floor+.98,this.eye)+vibration*Math.sin(time*61),oz);
      this.target.set(ax,ay+.48-(k.eye-2.15)*.64,az);
      c.lookAt(this.target);
      c.rotateZ(-.32*roll+lean*clamp(-turn*.0019,-.027,.027));
      if(c.aspect<1)fov=Math.max(fov,69)
    }
    this.finish(fov,interior ? .048 : .105);
    this.nextCut=false;this.view=mode;
    return cut
  }
}
