import {floorMist,vortexStreaks} from '../engine/plume-effects.js';

export function includeFloorMist(air,low){
  floorMist(air,{steps:low?3:6})
}

export function emberSwirl(stage,low,energy){
  const swirl=stage.own(vortexStreaks({name:'Aufwind',count:low?330:709,energy}));
  stage.scene.add(swirl.mesh);
  return (time,enabled)=>{
    swirl.mesh.visible=enabled;
    if(enabled)swirl.seek(time,stage.dimensions.y)
  }
}
