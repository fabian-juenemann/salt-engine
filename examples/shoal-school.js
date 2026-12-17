import {FishSchool} from '../engine/flock.js';
import {DiveParticles} from '../engine/dive-effects.js';
import {schoolPoseRenderer,shadeSchool} from '../engine/school-effects.js';

export function shoals(stage,water,leading){
  const schools=[],cacheRenderer=schoolPoseRenderer(stage);
  function group(options,height=0){
    const fish=stage.own(new FishSchool({...options,caustics:0,turbidity:0}));
    fish.root.position.y=height;stage.scene.add(fish.root);
    shadeSchool(fish,water.field,{reflectionLayer:schools.length<2?2:null});
    schools.push(fish)
  }
  group({count:leading,size:1.04,radius:4.85,speed:.88,spread:.88,seed:87,phase:.04,
    beatHz:1.32,sectors:leading,back:0x65595a,stripe:0xffd5a5,fin:0xc67652,lodPixels:[126,39]});
  group({count:48-leading,size:.39,radius:3.71,speed:.78,spread:.995,seed:118,phase:.53,
    sectors:12,back:0x254652,stripe:0xbddace,fin:0x9a9174,lodPixels:[224,42]},-.16);
  group({count:336,size:.215,radius:2.79,speed:.66,spread:1.23,seed:26,phase:2.28,
    sectors:16,back:0x1d5260,stripe:0xbce9dd,fin:0x397985,lodPixels:[496,86],
    cacheRenderer},.54);
  group({count:1152,size:.136,radius:3.09,speed:.83,spread:1.18,seed:181,phase:-.71,
    sectors:24,back:0x073345,stripe:0xbde4e4,fin:0x37727b,lodPixels:[8192,119],
    cacheRenderer},-.78);
  return schools
}

export function plankton(stage,water){
  const motes=stage.own(new DiveParticles(water.field,{
    style:'plankton',bounds:[-9.5,-4.05,-9.5,9.5,3.09,9.5],count:7500,seed:7301
  }));
  stage.scene.add(motes.mesh);
  return (time,low)=>motes.update(time,stage.dimensions.y,1,low?2250:motes.count)
}
