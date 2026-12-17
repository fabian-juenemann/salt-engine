import {routeAt} from './rally-land-plan.js';
import {ForwardGuide} from '../engine/road-loop.js';

let guide;
export function assist(pose,world,out){
  guide??=new ForwardGuide(routeAt);
  return guide.update(pose,world,world.path.at(-1)[1]+12,out)
}
