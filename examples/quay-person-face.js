// Tiny local offsets from the same GLB as the body. The jaw and eyelids
// occupy disjoint areas. One signed byte per component gives 0.16 mm steps.
import {packRigMorph,retainRigMorphs} from '../engine/rig-tools.js';

export const expressionNames=['Blink','JawOpen','Smile'];
export function keepExpressions(mesh){return retainRigMorphs(mesh,expressionNames)}

export function expressions(g,{mesh,vertices},mint=false,offsets=[]){
  const shapes=mesh.geometry.morphAttributes.position;
  if(!shapes)return;
  const morph=k=>shapes[mesh.morphTargetDictionary[k]];
  const blink=morph('Blink'),jaw=morph('JawOpen'),smile=morph('Smile');
  if(!blink||!jaw||!smile)return;
  const height=mesh.geometry.attributes.position;
  const options={count:g.attributes.position.count,offsets};
  const face=id=>mint||height.getY(id)<1.674?jaw:blink;
  g.setAttribute('expression',packRigMorph(vertices,face,options));
  g.setAttribute('cheek',packRigMorph(vertices,smile,options))
}

export const faceHeader='attribute vec3 expression,cheek;';
