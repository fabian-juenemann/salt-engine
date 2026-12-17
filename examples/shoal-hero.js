import {loadSchoolModels} from '../engine/school-effects.js';

// One camera subject keeps its original atlas. Both companion groups use
// the measured 512 x 320 decode, with one shared geometry per species.
const fish=[
  {id:'pagrus-major',indices:[0],eye:[129,246,36,23,-.70],scale:.95,fill:.64,tempo:.91},
  {id:'sparus-aurata',indices:[1,3,6],eye:[126,237,33,20,-.73],scale:.72,fill:.41,tempo:1.04},
  {id:'dicentrarchus-labrax',indices:[2,4,5],eye:[101,244,23,48,.15],scale:.88,fill:.43,tempo:.84}
];
export const heroCount=fish.reduce((n,f)=>n+f.indices.length,0);

export function createShoalHero(stage,{light,sea,school,base='./media/shoal/'}){
  const assets=fish.map(spec=>({
    ...spec,url:String(base).replace(/\/?$/,'/')+spec.id+'.glb',bitmap:spec.indices[0]?1:0
  }));
  const group=loadSchoolModels(stage,school,assets,{light,sea,replace:true,reflectionLayer:2,
    meshopt:async()=>(await import('three/addons/libs/meshopt_decoder.module.js')).MeshoptDecoder
  });
  return {...group,frame(dt,time,camera,height,options){return group.update(camera,height,options)}}
}
