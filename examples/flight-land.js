import {Group,Mesh} from 'three';
import {loadMaterialSet} from '../engine/material-set.js';
import {imagePolicy} from '../engine/image-policy.js';
import {ImageBank} from '../engine/image-bank.js';
import {disposeTree,textureBytes} from '../engine/lifetime.js';
import {planLand} from './flight-land-plan.js';
import {bakeLand,sourceBytes,depthHeader} from './flight-land-height.js';
import {terrainMeshes,reliefMap} from './flight-land-mesh.js';
import {portLandscape} from './flight-land-port.js';
import {landscapeMaterial,forestMaterial,portMaterial} from './flight-land-shade.js';

function imageRequests(catalog,land,lean){
  const max=lean?{moor:320,cliff:256,meadow:256,sand:192}:{moor:512,cliff:384,meadow:384,sand:256};
  const requests=[];
  for(const [role,id] of Object.entries(land.materials)){
    const row=catalog?.entries?.find(e=>e.id===id),file=row?.maps?.color?.file;
    if(!row||row.license!=='CC0-1.0'||typeof file!=='string'||!/^[a-z0-9][a-z0-9_-]*\.(jpg|jpeg|webp|png)$/i.test(file))
      throw RangeError('$.world.land.materials.'+role+' needs a local CC0 catalog material, received '+id);
    requests.push({key:role,repeat:true,anisotropy:2,file:'../materials/'+file,width:max[role]})
  }
  return requests
}

async function source(url,signal){
  const res=await fetch(url,{signal});
  if(!res.ok)throw Error('Missing local relief ('+res.status+')');
  const data=new Uint8Array(await res.arrayBuffer());
  if(data.length!==sourceBytes)throw RangeError('Invalid local relief byte count');
  return data
}

export async function createFlightLand(stage,{budget,caps,weather,land,lean=false,catalog,signal,mediaRoot='./media/flight-land/'}){
  signal?.throwIfAborted();planLand(land);
  const requests=imageRequests(catalog,land,lean);
  requests.push({key:'canopy',file:mediaRoot+'canopy.webp',width:lean?256:512});
  const bank=new ImageBank({bytes:8*1024*1024,...(budget?imagePolicy(budget,caps):{})});
  const root=new Group(),clock={value:0};
  root.name='Nordflug archipelago';
  let terrainMap,coverMap,leases,disposed=false;
  function dispose(){
    if(disposed)return;
    disposed=true;
    disposeTree(root,{maps:false});root.clear();
    terrainMap?.dispose();coverMap?.dispose();leases?.dispose();bank.dispose()
  }
  try{
    const [model,maps]=await Promise.all([
      source(mediaRoot+'kenai.bin',signal).then(data=>{signal?.throwIfAborted();return bakeLand(land,data)}),
      loadMaterialSet(bank,requests,{signal,parallel:2}).then(set=>{
        if(disposed)set.dispose();else leases=set;
        return set.maps
      })
    ]);
    signal?.throwIfAborted();
    terrainMap=reliefMap(model);
    const depth={uniforms:{lRelief:{value:terrainMap}},header:depthHeader};
    const district=portLandscape(land,model,lean);
    coverMap=district.cover.map;
    const surface=landscapeMaterial(land,weather,depth,maps,district.cover,lean);
    const patches=terrainMeshes(model,surface,lean);
    for(const mesh of patches)root.add(mesh);
    const structures=new Mesh(district.blocks,portMaterial(weather,clock));
    structures.name='Rorbuer, breakwaters and lighthouses';
    const trees=new Mesh(district.canopy,forestMaterial(land,weather,clock,maps.canopy));
    trees.name='Spruce and beech canopy';trees.frustumCulled=false;
    structures.visible=!!district.blocks.index.count;trees.visible=!!district.trees;
    root.add(structures,trees);
    const terrainTriangles=patches.reduce((sum,m)=>sum+m.geometry.index.count/3,0);
    const stats={terrainTriangles,patches:patches.length,
      triangles:terrainTriangles+district.blocks.index.count/3+2*district.trees,
      houses:district.houses,ports:district.ports,boats:district.boats,trees:district.trees,
      beacons:land.beacons.length,textureBytes:textureBytes(terrainMap)+textureBytes(coverMap)+bank.report().used};
    signal?.throwIfAborted();stage.scene.add(root);
    return {heightAt:model.heightAt,depth,report:()=>({...stats,decodes:bank.decodeReport()}),
      update(dt,time){clock.value=Number.isFinite(time)?time:clock.value+dt},dispose}
  }catch(e){dispose();throw e}
}
