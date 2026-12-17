import * as T from 'three';
import {Giant} from '../engine/giant.js';
import {Photosphere} from '../engine/photosphere.js';
import {ScaleTrack} from '../engine/scale-track.js';
import {smooth,random,lerp} from '../engine/math.js';
import {approach,distantEarth} from './voyage-earth.js';

// Deliberately compressed distances. All coordinates stay small relative
// to the solar radius so the grazing transition reaches the coronal loops.
const route=new ScaleTrack([
  // Time, x, y, z, direction x/y, FOV, roll. Slow the dolly at each
  // planet and cover the excess distance while the next body is small.
  [26,1,0,2440,0,0,58,0],
  [27,1,0,1490,0,0,58,0],
  [27.6,1,.4,910,0,0,58,0],
  [28.2,1,1.3,554,-.003,.001,54,-.036],
  [29.3,1,5,316,-.057,0,48,-.093],
  [30.18,1,7.8,257,-.157,-.038,49,-.09],
  [30.95,1.15,8.6,230,-.251,-.094,54,-.065],
  [31.55,1.5,8.3,212,-.236,-.108,57,-.019],
  [32.15,2,6,191,-.02,-.058,57,.034],
  [32.76,2,3.8,152,.103,-.012,53,.075],
  [33.24,1.8,1.9,122,.143,.008,50,.09],
  [33.83,.7,.85,104,.202,.019,51,.091],
  [34.48,-.3,.35,93.4,.258,.026,56,.057],
  [35.04,-.85,.56,85.6,.141,.02,57,.005],
  [35.55,-.84,.85,77,.006,.014,55,-.033],
  [36.52,-.25,.78,34,-.059,.018,54,-.072],
  [38,0,0,9,-.173,.015,58,-.046],
  [39.6,0,.04,4.2,-.146,-.025,57,.012],
  [41,.37,.11,2.61,-.204,-.048,61,.042],
  [43,1.15,.13,1.3,-.25,0,60,.014],
  [44.8,1.103,.10,.264,-.365,.012,59,-.017],
  [45.7,1.105,.10,.01,-.53,0,58,-.022],
  [46.45,1.153,.117,-.147,-.687,-.023,57,-.014],
  [47.12,1.238,.131,-.375,-.583,-.024,58,-.004],
  [47.9,1.36,.127,-.89,-.308,-.007,57,.008],
  [49,1.47,.05,-2.62,-.064,-.001,51,.005],
  [50,1.47,.03,-8,0,0,44,0]
]);
const direction=new T.Vector3(),light=[{position:[0,0,0],radius:1,color:0xffcd88,intensity:11}];

function belt(lean){
 const n=lean?287:595,rnd=random(28139);
 const shape=new T.IcosahedronGeometry(1,lean?1:2);
 const p=shape.getAttribute('position');
 for(let i=0;i<p.count;i++){
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
   const s=.97+.112*Math.sin(6*x+8*y-5*z)+.069*Math.cos(21*z-8*y)+.034*Math.cos(24*x);
   p.setXYZ(i,x*s,y*s,z*s)
 }
 shape.computeVertexNormals();
 const m=new T.MeshStandardMaterial({roughness:.92,metalness:.03,flatShading:true});
 const rocks=new T.InstancedMesh(shape,m,n),tone=new T.Color(),local=new T.Object3D();
 for(let i=0;i<n;i++){
   const radius=.004+.049*rnd()**4,angle=6.28*rnd(),r=2.46+rnd()**2*8.6;
   local.position.set(r*Math.cos(angle),.37*r*Math.sin(angle)+.5-.023*r,18+rnd()*36);
   local.rotation.set(angle,7*rnd(),3*rnd());
   local.scale.set(radius,radius*(.5+.68*rnd()),radius*(.54+.42*rnd()));local.updateMatrix();
   rocks.setMatrixAt(i,local.matrix);
   rocks.setColorAt(i,tone.setRGB(.63,.46,.32).multiplyScalar(.16+.48*rnd()))
 }
 rocks.name='Asteroid belt';rocks.frustumCulled=false;
 const direct=new T.DirectionalLight(0xffe6c6,5.6);direct.position.set(-5,.75,-2);
 const fill=new T.HemisphereLight(0xb2c9f5,0xa89b8f,.28);
 const root=new T.Group();root.add(rocks,direct,fill);
 return {root,dispose(){root.removeFromParent();m.dispose();shape.dispose();rocks.dispose()}}
}
export async function solar({scene,lean,lens,load}){
 const map=await load('space/jupiter.webp');
 const sun=new Photosphere({lean,hdr:lens.hdr});
 const saturn=new Giant({rings:true,flatten:.902,lean}),jupiter=new Giant({map,flatten:.935,haze:0xffccb3,lean});
 const field=belt(lean);
 saturn.root.position.set(-18,-1,205);saturn.root.scale.setScalar(12.8);
 saturn.root.rotation.set(.33,.21,-.29);
 jupiter.root.scale.setScalar(7.43);jupiter.root.position.set(9,.4,82);jupiter.root.rotation.set(-.21,2.28,.177);
 const ringsLight=new T.Vector3(.916,.38,-.278),cloudLight=new T.Vector3(-.84,.23,-.33);
 scene.add(sun.root,saturn.root,jupiter.root,field.root);
 const row=new Float64Array(route.size);
 const entry=new Float64Array(8),target=distantEarth(scene);
 const origin=target.root.position.set(1.47,.03,-64);
 return {
   camera(t,ctx){
     const {camera,lens,glare,sky,portrait}=ctx;
     let [x,y,z,dx,dy,fov,roll]=route.sample(t,row,.155);
     // Keep the panorama in register even in a tall viewport. The extra
     // framing for the rings arrives only once Saturn has begun to resolve.
     const p=portrait*smooth(27,29.8,t)*(1-smooth(35,38,t));
     const focus=(smooth(28,30.75,t)-smooth(31,32.85,t))*(-.158)
       +(smooth(32.3,34.2,t)-smooth(34.42,36.03,t))*.154;
     if(t>48){
       const w=smooth(48,49.94,t);
       const [r,east,north,,vf,tilt]=approach(t,entry);
       x=lerp(x,origin.x+east,w);y=lerp(y,origin.y+north,w);
       z=lerp(z,origin.z+r,w);
       dx=lerp(dx,-east/r,w);dy=lerp(dy,-north/r,w);
       fov=lerp(fov,vf,w);roll=lerp(roll,tilt,w)
     }
     camera.position.set(x,y,z);
     camera.lookAt(direction.set(x+dx+focus*p,y+dy,z-1));camera.rotateZ(roll);
     camera.fov=fov+portrait*11+p*11;
     camera.near=Math.max(.0014,z*.00014);camera.far=Math.max(360,z+380);
     sky.set(.74-.35*smooth(33,38,t)+.34*smooth(46.4,49,t));
     const active=sun.root.visible=t<48.65;
     const emerge=.0001+.9999*smooth(27,27.87,t);
     saturn.root.scale.setScalar(12.8*emerge);jupiter.root.scale.setScalar(7.43*emerge);
     saturn.root.visible=z>174;
     jupiter.root.visible=z>74;
     field.root.visible=t>28.5&&t<37.95;
     target.fade(smooth(46.84,48.76,t));
     lens.bloom=.21+.04*smooth(47,50,t);lens.exposure=.96+.11*smooth(27,30,t)-.095*smooth(34.5,37,t);
     lens.grade.set(1,1.07-.04*smooth(33,38,t),0,.114);
     lens.uniforms.knee.value=.47+.79*smooth(35,38,t);
     const d=camera.position.length();
     light[0].intensity=11+.009*Math.min(600,d)**2;
     glare.strength=active?smooth(3,8,d)*smooth(27,29,t):0;
     ctx.lights=active?light:[]
   },
   before(t,{camera,dimensions}){
     const d=camera.position.length();
     if(sun.root.visible)sun.sample(22+(t-45.7)*1.78,camera,{height:dimensions.y,shade:1-.06*smooth(4,9,d)-.94*smooth(9,43,d),activity:1});
     if(saturn.root.visible)saturn.sample(t,camera,ringsLight);
     if(jupiter.root.visible)jupiter.sample(t,camera,cloudLight)
   },
   dispose(){
     field.dispose();sun.dispose();saturn.dispose();jupiter.dispose();
     target.dispose()
   },
   report:()=>({solar:sun.bytes})
 }
}
