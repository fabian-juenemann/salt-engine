import {BackSide,Mesh,MeshBasicMaterial,SphereGeometry} from 'three';

const finite=Number.isFinite;

// Interpolate the signed angle on the sensor. Blending world up vectors
// directly can cause a sudden spin near an overhead view.
export function aimBetween(camera,target,fromUp,toUp,weight,roll=0){
  if(!finite(weight)||weight<0||weight>1||!finite(roll))
    throw RangeError('Expected a weight in [0,1] and finite roll');
  const x=camera.position.x-target.x,y=camera.position.y-target.y,z=camera.position.z-target.z;
  const a=fromUp,b=toUp;
  const d=x*x+y*y+z*z;
  const va=x*a.x+y*a.y+z*a.z,vb=x*b.x+y*b.y+z*b.z;
  if(!finite(d)||!(d>0)||
      weight<1&&!(d*(a.x*a.x+a.y*a.y+a.z*a.z)>va*va)||
      weight>0&&!(d*(b.x*b.x+b.y*b.y+b.z*b.z)>vb*vb))
    throw RangeError('An active up direction is parallel to the view or invalid');
  if(weight>0&&weight<1){
    const sine=x*(a.y*b.z-a.z*b.y)+y*(a.z*b.x-a.x*b.z)+z*(a.x*b.y-a.y*b.x);
    const cosine=d*(a.x*b.x+a.y*b.y+a.z*b.z)-va*vb;
    roll+=weight*Math.atan2(sine*Math.hypot(x,y,z),cosine)
  }
  camera.up.copy(weight<1?a:b);
  camera.lookAt(target.x,target.y,target.z);
  camera.rotateZ(roll);
  return camera
}

// One camera-centred panorama can follow a shot through multiple local
// coordinate frames. The caller retains the texture and can reparent root.
export class Panorama{
  constructor(map,{pitch=0,yaw=0,roll=0,segments=72,rows=48}={}){
    if(!map?.isTexture)throw TypeError('Expected a panorama texture');
    if(!finite(pitch)||!finite(yaw)||!finite(roll)||
       !Number.isInteger(segments)||segments<3||segments>512||
       !Number.isInteger(rows)||rows<2||rows>256)
      throw RangeError('Invalid panorama orientation or tessellation');
    this._pitch=pitch;this._yaw=yaw;this._roll=roll;
    const root=this.root=new Mesh(new SphereGeometry(1,segments,rows),
      new MeshBasicMaterial({side:BackSide,depthTest:false,depthWrite:false,map}));
    root.frustumCulled=false;root.renderOrder=-480;root.visible=false;
    this.disposed=false
  }
  set(gain,turn=0,frame=null){
    if(this.disposed)throw Error('Panorama disposed');
    if(!finite(gain)||gain<0||!finite(turn)||frame!=null&&!frame.isQuaternion)
      throw RangeError('Invalid panorama gain, turn or frame');
    const root=this.root;
    root.visible=gain>0;
    if(root.visible){
      root.material.color.setScalar(gain);
      root.rotation.set(this._pitch,turn+this._yaw,this._roll,'YXZ');
      if(frame)root.quaternion.premultiply(frame)
    }
    return this
  }
  update(camera){
    const root=this.root;
    if(!root.visible)return this;
    if(!camera?.isPerspectiveCamera||!finite(camera.far)||camera.far<=camera.near)
      throw RangeError('Expected a perspective camera with finite far plane');
    if(camera.parent)camera.getWorldPosition(root.position);
    else root.position.copy(camera.position);
    root.scale.setScalar(camera.far*.78);
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    const root=this.root;
    root.removeFromParent();root.visible=false;
    root.material.map=null;
    root.material.dispose();root.geometry.dispose()
  }
}
