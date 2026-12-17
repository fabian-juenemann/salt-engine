import {plantTrees} from '../engine/street-trees.js';

// Light catches the leaves from the same posts as the pavement and shopfronts.
const lampGLSL=`
  vec3 toLamp=vec3(12.-mod(P.x,24.),5.32-P.y,5.32*sign(P.z)-P.z);
  float lampDist2=max(.001,dot(toLamp,toLamp));
  float catchLight=.26+.74*sat(dot(N,toLamp)*inversesqrt(lampDist2));
  color+=base*vec3(.92,.66,.37)*avenueDusk*catchLight*.91/(1.+.28*lampDist2);
`;

export function plantAvenue(options){
  return plantTrees({...options,cell:x=>x< -21?-1:x>21?1:0,elevation:.15,grates:true,
    shade:lampGLSL,externalMeshes:true})
}
