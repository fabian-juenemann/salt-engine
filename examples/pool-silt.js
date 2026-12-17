import {DiveField,DiveParticles} from '../engine/dive-effects.js';
export {bubbleRings as surfaceRings} from '../engine/dive-effects.js';

export function suspended(shafts,filter,count){
  return new DiveParticles(new DiveField(shafts,{filter}),{
    style:'silt',bounds:[-4,-2.24,-7.2,4,-.1,7.2],count,seed:41203,layer:4
  })
}
