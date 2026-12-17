import {MovingFleet,createBeacon} from '../engine/moving-fleet.js';
import {BoxVisibility,pivotBounds} from '../engine/box-visibility.js';
import * as T from 'three';
import {random,TAU} from '../engine/math.js';
import {checkHarbour} from './formula-harbour-plan.js';
import {Batch} from './formula-harbour-shapes.js';
import {facades,paintFacades,village} from './formula-harbour-village.js';
import {harbourLight,flotilla} from './formula-harbour-quay.js';

const surfaces={vertexColors:true,side:T.DoubleSide};
const water={...surfaces,transparent:true,depthWrite:false,forceSinglePass:true,
  polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1};
function bake(settings,materials,motion){
  const rockMap=materials?.[settings.materials.rock]??null;
  const roofMap=settings.materials.roof?materials?.[settings.materials.roof]??null:null;
  const solid=new Batch('harbour/solid');
  const ctx={
    palette:settings.palette,rnd:random(settings.seed),solid,motion,facade:facades(settings.seed),
    roofs:roofMap?new Batch('harbour/roofs',{uv:.25}):solid,
    rock:new Batch('harbour/rock',{uv:.21}),walls:new Batch('harbour/walls',{uv:1}),
    foam:new Batch('harbour/foam',{alpha:true}),reflection:new Batch('harbour/reflection',{alpha:true,uv:1}),
    lens:new Batch('harbour/lens'),fleet:new Batch('harbour/fleet',{uv:1})
  };
  village(ctx,settings);
  const point=harbourLight(ctx,settings);
  // Housing edits must not turn or re-cut the sails at existing anchorages.
  ctx.rnd=random(settings.seed^0x7f4a7c15);
  const boats=flotilla(ctx,settings);
  const group=new T.Group();
  group.name='harbour';
  group.matrixAutoUpdate=false;
  const limestone=new T.MeshLambertMaterial({...surfaces,map:rockMap});
  if(!rockMap) limestone.color.setHex(0x988675);
  else if(settings.materials.rock==='material/rock_face') limestone.color.setRGB(2.65,3.95,5.05);
  const mask=ctx.facade.texture;
  const plaster=new T.MeshLambertMaterial({...surfaces,map:mask});
  plaster.color.setScalar(1.24);
  plaster.emissive.setRGB(.012,.008,.004);
  paintFacades(plaster,settings.palette);
  const lens=new T.MeshBasicMaterial(surfaces);
  group.add(solid.build(new T.MeshLambertMaterial(surfaces)),ctx.rock.build(limestone),
    ctx.walls.build(plaster),ctx.lens.build(lens));
  if(roofMap) group.add(ctx.roofs.build(new T.MeshLambertMaterial({...surfaces,map:roofMap})));
  if(boats){
    const sail=new T.MeshLambertMaterial(surfaces);
    sail.color.setScalar(1.36);
    const fleet=ctx.fleet.build(motion.bodies(sail));
    fleet.geometry.boundingSphere.radius+=2;
    group.add(fleet);
  }
  const shade=ctx.foam.build(new T.MeshBasicMaterial(water));
  const streaks=ctx.reflection.build(motion.ribbons(new T.MeshBasicMaterial(water)));
  streaks.geometry.boundingSphere.radius+=160;
  group.add(shade,streaks);
  const scale=(settings.lighthouse.height-2.95)/24.05;
  const halo=settings.lighthouse.glow>0?createBeacon(point,{name:'harbour/halo',diameter:13*scale,depth:2.31*scale}):null;
  if(halo) group.add(halo);
  return {group,mask,lens,halo,boats};
}

// Conservative local boxes supplement the engine's sphere test. Billboards
// and animated boats include their whole motion envelope at maximum wind.
function limits(node){
  const g=node.geometry;
  if(node.name==='harbour/halo'){
    const box=new T.Box3().setFromCenterAndSize(node.position,new T.Vector3());
    return [box.expandByScalar(g.boundingSphere.radius+.4)];
  }
  if(node.name==='harbour/reflection'){
    return pivotBounds(g,{minY:-.3,maxY:.45,extraX:.82,extraZ:.12,stretch:1.94,pad:.5})
  }
  g.computeBoundingBox();
  return [g.boundingBox.clone().expandByScalar(node.name==='harbour/fleet'?2:.5)];
}

// Geometry and material ownership stays here. Both kit color maps are borrowed.
// The animated passes share a single absolute timestamp for deterministic seeking.
export function makeHarbour(root,settings,{materials,sun,wind=2.4}={}){
  const plan=checkHarbour(settings);
  const strength=settings.lighthouse.glow;
  const motion=new MovingFleet({sun:sun?.isVector3?sun:undefined,wind:Number.isFinite(wind)?wind:2.4});
  let {group,mask,lens,halo,boats}=bake(settings,materials,motion);
  let triangles=0,geometryBytes=0,disposed=false;
  for(const node of group.children){
    const g=node.geometry;
    triangles+=g.index.count/3;
    geometryBytes+=g.index.array.byteLength;
    for(const a of Object.values(g.attributes)) geometryBytes+=a.array.byteLength;
  }
  let textureBytes=0;
  for(let n=mask.image.width;n>0;n>>=1) textureBytes+=n*n*4;
  const draws=group.children.length;
  let show=new BoxVisibility(group,limits);
  function update(dt=0,time,camera){
    if(disposed) return;
    show.update(camera);
    const wave=.5+.5*Math.cos(motion.update(dt,time)*TAU/5);
    const pulse=strength*(.22+.78*wave**15);
    lens.color.setScalar(.43+3.46*pulse);
    if(halo) halo.material.opacity=pulse;
  }
  function report(){
    let visibleDraws=0,visibleTriangles=0;
    for(const node of group.children) if(node.visible){
      visibleDraws++; visibleTriangles+=node.geometry.index.count/3;
    }
    return {...plan,sailboats:boats,draws,triangles,visibleDraws,visibleTriangles,geometryBytes,textureBytes,disposed};
  }
  function dispose(){
    if(disposed) return;
    disposed=true;
    show.dispose();group.removeFromParent();
    for(const node of group.children){
      node.geometry.dispose();
      node.material.dispose();
    }
    group.clear();
    mask.dispose();
    mask=null; lens=null; halo=null; show=null;
  }
  root.add(group);
  update(0,0);
  return {update,report,dispose};
}
