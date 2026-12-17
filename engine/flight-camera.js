import {Euler,Quaternion,Vector3} from 'three';
import {clamp,damp,smooth} from './math.js';

const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));

export class FlightCamera{
  constructor(camera,{model=null,heightAt=()=>0,reducedMotion=false,view='chase',
    look=1,distance=15.8,fov=51,cockpitFov=70,followRoll=.28,seaLevel=0,far=46000,
    viewportHeight=720,paused=()=>false,request=()=>{}}={}){
    if(!camera?.isPerspectiveCamera||typeof heightAt!=='function'||typeof paused!=='function'||
       typeof request!=='function')throw TypeError('Expected perspective camera and flight callbacks');
    if(![look,distance,fov,cockpitFov,followRoll,seaLevel,far].every(Number.isFinite)||
       look<0||distance<=0||fov<=0||cockpitFov<=0||far<=1.65||
       typeof viewportHeight!=='function'&&!(Number.isFinite(viewportHeight)&&viewportHeight>0))
      throw RangeError('Bad flight camera settings');
    this.model=model;this.cfg={look,distance,fov,cockpitFov,followRoll,seaLevel,far};
    this.request=request;this.paused=paused;
    this.height=typeof viewportHeight==='function'?viewportHeight:()=>viewportHeight;
    this.heightAt=heightAt;this.reducedMotion=reducedMotion;
    this.camera=camera;
    this.target=new Vector3();this.forward=new Vector3();
    this.rotation=new Quaternion();this.euler=new Euler(0,0,0,'YXZ');
    this.kick=0;
    this.setView(view)
  }
  setView(mode){
    if(!['chase','cockpit','orbit'].includes(mode))throw RangeError('Bad flight camera');
    if(mode==='cockpit'&&!this.model?.cockpit?.isObject3D)throw TypeError('Cockpit mode needs a camera mount');
    this.camera.far=this.cfg.far;
    this.mode=mode;this.model?.setCockpit?.(mode==='cockpit');
    this.reset()
  }
  reset(){
    this.x=this.mode==='orbit'?-1.31:this.mode==='chase'?.397:0;
    this.y=this.mode==='orbit'?.18:this.mode==='chase'?.239:0;
    this.yaw=this.x;this.elevation=this.y;
    this.zoom=1;this.fixed=false;this.snap=true;this.kick=0;
    this.request()
  }
  drag(dx,dy){
    const k=this.cfg.look/Math.max(300,this.height());
    if(this.mode==='cockpit'){
      this.x=clamp(this.x+dx*k*1.6,-2.14,2.14);
      this.y=clamp(this.y+dy*k*1.32,-1.16,.85)
    }else{
      this.x+=dx*k*2.35;this.y=clamp(this.y+dy*k*1.85,-.97,1.46)
    }
    this.fixed=true;
    if(this.paused()){this.yaw=this.x;this.elevation=this.y}
    this.request()
  }
  dolly(amount){
    this.zoom=clamp(this.zoom*Math.exp(amount*.001),this.mode==='cockpit'?.6:.67,this.mode==='cockpit'?1.3:3.3);
    this.request()
  }
  strike(strength){this.kick=this.reducedMotion?0:Math.min(strength*.18,.95)}
  update(p,dt){
    const {camera:c,model,cfg}=this;
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(p.x+p.y+p.z+p.pitch+p.yaw+p.roll))
      throw RangeError('Expected finite aircraft pose and nonnegative time step');
    const agl=p.agl??Math.max(0,p.y-this.heightAt(p.x,p.z));
    const cock=this.mode==='cockpit',orbit=this.mode==='orbit',snap=this.snap;
    const narrow=Math.max(0,1.24-c.aspect);
    const j=this.reducedMotion?0:this.kick;
    this.kick*=Math.exp(-dt*5.7);
    const vibration=this.reducedMotion?0:(.00054*(p.throttle??0)+.0032*(p.stall??0)+.0098*j);
    const t=p.time??0;
    const buzz=vibration*(Math.sin(t*41)+.31*Math.sin(t*82.7));
    if(orbit&&!this.fixed&&!this.reducedMotion)this.x+=dt*.088;
    this.yaw=snap?this.x:damp(this.yaw,this.x,19,dt);
    this.elevation=snap?this.y:damp(this.elevation,this.y,19,dt);
    if(cock){
      model.cockpit.updateWorldMatrix(true,false);
      c.position.setFromMatrixPosition(model.cockpit.matrixWorld);
      c.quaternion.setFromRotationMatrix(model.cockpit.matrixWorld);
      this.euler.set(this.elevation+buzz,this.yaw,-.008*j*Math.sin(t*22));
      c.quaternion.multiply(this.rotation.setFromEuler(this.euler));
    }else{
      // Smooth a relative heading, never a delayed absolute position. This
      // keeps the prop and tail framed during abrupt changes in speed.
      this.heading=snap?p.yaw:this.heading+wrap(p.yaw-this.heading)*(1-Math.exp(-dt*6.6));
      const bank=orbit?0:p.roll*cfg.followRoll;
      const aim=this.heading+this.yaw;
      const radius=Math.max(orbit?10:12.4,cfg.distance*(orbit?.915:1)*this.zoom)*(1+narrow*.79);
      const lift=this.elevation+(orbit?0:clamp(p.pitch*.55,-.29,.32));
      const horizontal=radius*Math.cos(lift);
      c.position.set(p.x-horizontal*Math.sin(aim),p.y+radius*Math.sin(lift)+buzz*.65,p.z-horizontal*Math.cos(aim));
      const ground=Math.max(cfg.seaLevel,this.heightAt(c.position.x,c.position.z));
      c.position.y=Math.max(c.position.y,ground+1.05);
      this.target.set(p.x,p.y,p.z);
      if(!orbit){
        const q=model?.root?.quaternion??(p.qw===undefined?
          this.rotation.setFromEuler(this.euler.set(p.pitch,p.yaw,p.roll)):
          this.rotation.set(p.qx,p.qy,p.qz,p.qw));
        this.forward.set(0,0,1).applyQuaternion(q);
        this.target.addScaledVector(this.forward,radius*(.37-.335*smooth(.0,.76,narrow)));
        this.target.y+=radius*(.033+.014*smooth(.0,20,agl))
      }
      c.up.set(0,1,0);c.lookAt(this.target);
      c.rotateZ(-bank+.004*j*Math.sin(t*40))
    }
    const near=cock?.078:clamp(agl*.0035+.33,.33,1.65);
    const vf=cock?cfg.cockpitFov*this.zoom:cfg.fov+(orbit?2:0);
    const fov=clamp(vf+narrow*(cock?25:20),34,101);
    if(Math.abs(c.fov-fov)>.02||Math.abs(c.near-near)>near*.035||snap){
      c.fov=fov;c.near=near;c.updateProjectionMatrix()
    }
    c.updateMatrixWorld(true);this.snap=false;
    return c
  }
}
