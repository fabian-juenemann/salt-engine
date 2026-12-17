import * as T from 'three';
import {smooth} from '../engine/math.js';
import {GroundTiles} from '../engine/globe.js';
import {aimBetween} from '../engine/travel-camera.js';
import {geoFrame,initGeo} from './voyage-earth.js';

const pin=new T.Vector3(),northUp=new T.Vector3(0,0,-1),skyUp=new T.Vector3(0,1,0);
export function aim(camera,t,tx,ty,tz,roll){
 aimBetween(camera,pin.set(tx,ty,tz),northUp,skyUp,smooth(74.05,80.55,t),roll)
}

// Angular coordinates have already converged onto the tangent plane at
// 70.38 seconds. Continue in metres with identical north, camera and gain.
export function north(t,ctx,point){
 const {camera,lens,portrait}=ctx;
 const [h,x,z,,fov,roll]=geoFrame(t,point);
 camera.position.set(x,h,z);
 aim(camera,t,0,0,0,roll);
 camera.near=h*.01;camera.far=Math.max(2700,h*16);
 camera.fov=fov+portrait*11;
 lens.exposure=1;lens.bloom=.14;lens.uniforms.knee.value=.9;
 lens.sharpness=.1;lens.aperture=0;lens.focus=Math.hypot(x,h,z);
 lens.grade.set(1,1.03,0,.114)
}
export async function landMap(ctx,level){
 const {scene,load,lean,small}=ctx,geo=await initGeo(ctx);
 const data=geo.levels.slice(level,level+3);
 const widths=small?[0,0,1024,768,640,1024,1024,1024]:[0,0,lean?1024:1536,1536,1536,2048,2048,1024];
 const tiles=await Promise.all(data.map(async(tile,i)=>{
   const texture=await load('ground/'+tile.file,true,widths[i+level]);
   texture.anisotropy=lean?1:2;
   return {...tile,texture,mix:i===0?1:0}
 }));
 const material=new GroundTiles({tiles});
 const size=material.meters*1.05;
 const geometry=new T.PlaneGeometry(size,size).rotateX(-Math.PI/2);
 const ground=new T.Mesh(geometry,material);
 scene.add(ground);
 const bounds=level===2?[70.38,71.96,71.95,73.43]:level===4?[73.82,75.2,75.42,76.96]:[77.25,79,79,79];
 return {ground,material,set(t,gain){
   material.cameraGain=gain;
   if(tiles.length>1)material.setTileMix(1,smooth(bounds[0],bounds[1],t));
   if(tiles.length===3){
     // Fill the next shot's corners before the two coarser tiles leave.
     const mix=smooth(bounds[2],bounds[3],t);
     material.setTileMix(2,mix);
     material.innerCore=.325+.15*mix
   }
 },dispose(){ground.removeFromParent();material.dispose();geometry.dispose()}}
}
async function descend(ctx,level){
 const map=ctx.own(await landMap(ctx,level));
 const row=new Float64Array(8);
 return {
   camera(t,ctx){
     north(t,ctx,row);map.set(t,row[7])
   },
   report:()=>({level,gain:row[7],height:row[0]})
 }
}
export const stateRide=ctx=>descend(ctx,2);
export const cityRide=ctx=>descend(ctx,4);
