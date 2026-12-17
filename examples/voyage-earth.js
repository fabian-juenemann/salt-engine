import * as T from 'three';
import {Globe,MoonMaterial} from '../engine/globe.js';
import {bakeVertexColor} from '../engine/static-surface.js';
import {ScaleTrack} from '../engine/scale-track.js';
import {smooth,lerp} from '../engine/math.js';

const radius=6378137;
// Camera in a tangent frame at the monument. Height, east offset, south
// offset, target height in radii, vertical FOV, roll, side lead and exposure.
const track=new ScaleTrack([
 // Two preceding keys are also read by the solar scene. The scale change
 // happens inside a continuous path, at a constant projected velocity.
 [48,62*radius,0,0,0,58,0,0,1],
 [49,60.65*radius,0,0,0,50,0,0,1],
 [50,55*radius,0,0,0,44,0,0,1],
 [51.8,29*radius,1.3e6,.55e6,0,40,.017,0,1],
 [53.5,19.5*radius,.68e6,.3e6,0,36,.036,.03,1],
 [54.47,16.9*radius,.5e6,.12e6,0,37,.016,.116,1],
 [55.40,15.85*radius,.19e6,0,0,45,-.024,.213,1],
 [56.30,14.13*radius,-.65e6,0,0,48,-.032,.073,1],
 [57.35,7.8*radius,-1.7e6,.17e6,0,39,.033,0,1],
 [59.3,3.83*radius,-2e6,1.3e6,.3,36,.076,0,1],
 [60.75,2.48*radius,-1.2e6,1.98e6,.69,39,.068,0,1],
 [62.5,1.04*radius,-.72e6,2.3e6,.91,47,.026,0,1],
 [64,1.39e6,-458000,1.91e6,.972,57,-.03,0,1],
 [65,475000,-244000,1.18e6,1,55,-.058,0,1],
 [66.1,434000,-76000,510000,1,53,-.043,0,1.16],
 [67.45,401000,-13000,110000,1,46,-.025,0,1.92],
 [68.83,152000,1000,23500,1,42,.014,0,3.46],
 [70.38,46500,3400,4000,1,44,.024,0,3.71],
 [72.1,11900,1360,805,1,45,.037,0,3.91],
 [74,2670,469,86,1,46,.04,0,4.10],
 [75.7,754,148,-21,1,47,.018,0,4.165],
 [77.25,242,67,-16,1,47,.002,0,4.21],
 [79,83,59,-9.6,1,50,0,0,4.21]
],{log:[0]});

export const geoFrame=(t,out=new Float64Array(track.size))=>track.sample(t,out,.175*smooth(59.3,57.7,t));
const sunlight=new T.Vector3(.828,-.288,.53).normalize();
const lunarPosition=new T.Vector3(.56,.064,16.33);

// Both chapters draw the same small, shaded pair at the join. The low
// angular resolution only needs vertex colours. Reveal the tiled globe
// underneath as the Earth grows, without pinning its maps during the flyby.
export function distantEarth(scene,overlay=false){
 const root=new T.Group();
 const material=new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,depthTest:!overlay});
 function body(moon){
   const g=new T.SphereGeometry(moon?.273:1.009,moon?18:32,moon?12:20);
   bakeVertexColor(g,(color,x,y,z)=>{
     const direct=Math.max(0,x*sunlight.x+y*sunlight.y+z*sunlight.z);
     const front=Math.max(0,z),rim=(1-front)**3;
     const w=Math.sin(x*12+y*21+z*5)+.57*Math.cos(x*31-y*38+z*13)+.4*Math.sin(y*43-x*19);
     if(moon){
       const v=.013+(.57+.046*w)*Math.sqrt(direct);
       color.setRGB(v*1.04,v,v*.97)
     }else{
       const cloud=.038+.48*smooth(-.32,1.3,w);
       const air=.005+direct*(.19+.57*rim);
       color.setRGB(.003+direct*cloud+.23*air,.006+direct*cloud+.51*air,.008+direct*cloud+air)
     }
   });
   const m=new T.Mesh(g,material);m.renderOrder=moon?3:2;
   if(moon)m.position.copy(lunarPosition);
   root.add(m)
 }
 body(false);body(true);scene.add(root);
 return {
   root,
   fade(a){root.visible=a>0;material.opacity=a},
   dispose(){root.removeFromParent();for(const mesh of root.children)mesh.geometry.dispose();material.dispose()}
 }
}

export function approach(t,row){
 const a=geoFrame(t,row);
 a[0]=1+a[0]/radius;a[1]/=radius;a[2]/=-radius;
 return a
}
export function initGeo(ctx){
 return fetch('ground/geo.json',{signal:ctx.signal}).then(r=>{
   if(!r.ok)throw Error('Kartendaten fehlen');return r.json()
 })
}
export async function globeRide(ctx){
 const {scene,lean,load}=ctx;
 const geo=await initGeo(ctx);
 const files=[
   ['space/earth-day-2k.webp',true],['space/earth-surface-2k.webp',false],['space/earth-clouds.webp',false,lean?1024:2048],
   ['space/moon.webp',true,lean?1024:2048],['space/moon-height.webp',false,1024],
   ...geo.levels.slice(0,3).map((l,i)=>['ground/'+l.file,true,i===2&&!lean?1536:1024])
 ];
 // ImageBank schedules decode lanes against the device budget. Submit all
 // leases in order so an early slow file cannot hold back the next pair.
 const maps=await Promise.all(files.map(f=>load(...f)));
 const [day,surface,clouds,lunar,height]=maps;
 const tiles=geo.levels.slice(0,3).map((e,i)=>({...e,texture:maps[i+5]}));
 const sun=sunlight;
 const globe=new Globe({day,surface,clouds,projection:geo.projection,sun,tiles,lean});
 const {east,south,up}=globe.frame;
 const north=south.clone().negate();
 const frame=new T.Matrix4().makeBasis(east,north,up);
 globe.quaternion.setFromRotationMatrix(frame).invert();
 const moon=new T.Mesh(new T.SphereGeometry(.2724,lean?96:176,lean?64:112),
   new MoonMaterial({day:lunar,height,sun,sunPower:3.34,earthshine:.085}));
 moon.position.copy(lunarPosition);
 moon.rotation.y=-1.42;
 scene.add(globe,moon);
 const pair=distantEarth(scene,true);
 const row=new Float64Array(track.size);
 const look=new T.Vector3();
 return {
   camera(t,ctx){
     const {camera,lens,portrait,sky}=ctx;
     const [h,x,z,target,fov,roll,lead,gain]=geoFrame(t,row);
     camera.position.set(x/radius,-z/radius,1+h/radius);
     camera.lookAt(look.set(0,0,target));camera.rotateY(-lead*(1+portrait*.25));camera.rotateZ(roll);
     camera.near=Math.min(.01,h/radius*.012);camera.far=Math.max(16,2*h/radius);
     camera.fov=fov+portrait*(11+smooth(52,57,t)*20*(1-smooth(60,66,t)));
     sky.set(.73-.48*smooth(50,60,t));
     const reveal=smooth(50,51.18,t);
     pair.fade(1-reveal);globe.visible=reveal>0;
     moon.visible=reveal>0&&t<56.25;moon.rotation.y=-1.42+(t-50)*.017;
     globe.cameraGain=gain;
     globe.time=t;
     globe.groundMix=smooth(245000,60000,h);
     globe.cloudOpacity=.90*smooth(78000,675000,h);
     globe.airPower=1+.22*smooth(61,65,t);
     globe.setTileMix(0,smooth(62,65.6,t));globe.setTileMix(1,smooth(65.3,67.1,t));
     globe.setTileMix(2,smooth(67.35,69.5,t));
     const p=smooth(50,53,t);
     lens.exposure=lerp(.975,1,p);lens.bloom=lerp(.25,.14,p);lens.uniforms.knee.value=lerp(1.26,.9,p);
     lens.grade.set(1,1.03,0,.114)
   },
   dispose(){
     pair.dispose();globe.removeFromParent();globe.dispose();moon.removeFromParent();
     moon.geometry.dispose();moon.material.dispose()
   },
   report:()=>({gain:globe.cameraGain,groundMix:globe.groundMix,cloud:globe.cloudOpacity})
 }
}
