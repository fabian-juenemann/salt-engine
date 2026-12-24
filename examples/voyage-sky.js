// The galaxy of this chapter is the original artistic model of docs/galaxy.md, which its light and
// camera were set for. The model of MILKY-WAY.md, engine/galaxy-warped.js, has other populations and
// draws its resolved stars smaller, for scenes that add catalogue stars.
import * as T from 'three';
import {DeepField} from '../engine/deep-field.js';
import {buildGalaxy} from '../engine/galaxy.js';
import {ScaleTrack} from '../engine/scale-track.js';
import {Panorama} from '../engine/travel-camera.js';
import {clamp,smooth} from '../engine/math.js';

const route=new ScaleTrack([
 // Seconds, orbital radius about the evolving target, azimuth, elevation,
 // focal target xyz, field of view, roll. Galaxy radius 1.
 [0,140,.740,.530,0,0,0,48,-.063],
 [2.4,116,.752,.525,0,0,0,46,-.035],
 [5,51,.77,.556,0,0,0,54,.034],
 [7.4,10.6,.781,.598,0,0,0,48,.048],
 [10,2.614,.785,.625,0,0,0,40,.002],
 [12.4,2.115,.898,.59,.049,0,0,39,-.041],
 [15.3,1.391,1.045,.409,.17,0,.048,43,-.062],
 [17.7,.542,.24+Math.PI*.22,.25,.42,.001,0,48,-.026],
 [19.9,.129,.748,.20,.521,.0013,0,54,.003],
 [21,.082,.73,.182,.53,.0013,0,56,.015],
 [22.9,.0316,.876,.15,.53,.0013,0,60,.058],
 [24.7,.0062,1.24,.099,.53,.0013,0,65,.038],
 [26.68,.000425,Math.PI*.5,0,.53,.0013,0,58,0],
 [27,.00025,Math.PI*.5,0,.53,.0013,0,58,0]
],{log:[0]});

export function galactic({scene,lean}){
 const field=new DeepField({count:lean?21400:44000,span:270});
 field.root.rotation.set(-.53,.74,0,'YXZ');
 scene.add(field.root);
 const galaxy=buildGalaxy({scene,lean});
 const row=new Float64Array(route.size);
 const direction=new T.Vector3(),aim=new T.Vector3();
 let scale=1;
 return {
   camera(t,ctx){
     const {camera,lens,dimensions,portrait,sky}=ctx;
     const [distance,az,el,x,y,z,fov,roll]=route.sample(t,row,.163*smooth(0,1,t)*smooth(27,25.8,t));
     const d=distance*(1+portrait*.51*(1-smooth(15,21,t)));
     aim.set(x,y,z);
     direction.set(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el));
     camera.position.copy(aim).addScaledVector(direction,d);
     camera.lookAt(aim);camera.rotateZ(roll);
     camera.near=clamp(d*.01,.000001,.04);camera.far=540;
     camera.fov=fov+portrait*11;
     lens.bloom=.34-.09*smooth(8,15,t)-.04*smooth(23.4,26.8,t);lens.uniforms.knee.value=.47;
     lens.exposure=1.09-.13*smooth(7,15,t);lens.grade.set(1,1.07,0,.114);
     field.sample(dimensions.y,1.62*(1-smooth(6,16,t)));
     sky.set(.74*smooth(20.85,26.65,t),Math.PI*.5);
     galaxy.root.visible=t>3.5;
     // Keep a stable angular sampling budget for the resolved stars.
     scale=clamp((lean?454:600)/dimensions.y,.39,1)
   },
   before(t,ctx){
     if(!galaxy.root.visible)return;
     const {renderer,camera,dimensions}=ctx;
     const light=smooth(3.5,6.6,t)*(1-smooth(24.05,27,t));
     galaxy.sample(t,camera,{opacity:light,quality:lean?.9:1});
     galaxy.prepare(renderer,camera,dimensions.x,dimensions.y,scale)
   },
   dispose(){galaxy.dispose();field.dispose()},
   report:()=>({...galaxy.report(),scale,field:field.bytes})
 }
}

export function starMap(map){
 const sky=new Panorama(map,{pitch:-.157,yaw:-1.42,roll:.352});
 sky.root.name='Milky Way / stellar catalogue';
 return sky
}
