import {scheduleGlass} from '../engine/capture-cache.js';
import {GlassVolume} from '../engine/refract.js';

// Install after the studio's shadow, local cube and planar reflection task.
// Keep the original thin material on low profiles. Camera and prop changes
// bypass the slower lighting clock.
export function studioGlass(stage,light,bulb,probe,{
  hdr=false,exclude=[],active=()=>true,changing=()=>true,hz=24,...options
}={}){
  const volume=new GlassVolume(light,bulb,{probe,exclude,hdr,size:352,steps:5,contentSize:512,
    absorption:[.128,.038,.018],roughness:.069,ior:1.35,...options});
  stage.own(scheduleGlass(stage,volume,{active,changing,hz,revision:()=>light.shadow?.count??0}));
  return stage.own(volume)
}
