import {reliefMeshes} from '../engine/relief-grid.js';
export {terrainReliefMap as reliefMap} from '../engine/relief-grid.js';

const bins=[0,64,160,320,480,576,640];
export function terrainMeshes(model,material,lean=false){
  return reliefMeshes(model,material,{error:lean?1.62:1,bins})
}
