import {createWindscreen} from '../engine/windscreen.js';
import {cockpitPane} from './quay-cockpit.js';

// The three cabin styles share the same chart in metres. Lift the arms
// along the raked glass and follow the lateral crown near each A-pillar.
export function buildWindscreen({root,lean=false,lighting}){
  const rig=createWindscreen({
    root,lean,lighting,pane:cockpitPane,width:1.498,height:.83,
    wipers:[[.609,.092,.744,1.654],[-.088,.096,.618,1.835]],
    lift(p,h,x){p.x+=h*.15*x;p.y+=h*.84;p.z+=h*.54}
  });
  rig.group.name='Windschutzscheibe';
  const [blades,film,drops]=rig.group.children;
  blades.name=blades.material.name='Wischer';
  film.name=film.material.name='Verbundglas';
  drops.name=drops.material.name='Regenperlen';
  return rig
}
