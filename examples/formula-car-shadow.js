import {WheelShadow} from '../engine/vehicle-ground.js';

// The undertray, body, nose and both wings are specific to this silhouette.
export class GroundContact extends WheelShadow{
  constructor(root,config,sun){
    const {front,wheelbase,track,radius}=config;
    const sx=track/1.65,sz=wheelbase/3.4,dz=(.46-front)*wheelbase;
    const patches=[];
    // Soft ambient occlusion below the flat bottom and the wing.
    patches.push([0,dz,1.08*sx,1.67*sz,0,.56]);
    patches.push([0,1.36*sz+dz,.46*sx,1.48*sz,0,.29]);
    patches.push([0,2.60*sz+dz,1.08*sx,.442*sz,0,.34]);
    patches.push([0,-1.56*sz+dz,.69*sx,.922*sz,0,.45]);
    // Stagger the body height to keep the silhouette connected at sunset.
    patches.push([0,.01*sz+dz,.87*sx,1.39*sz,.095,.35]);
    patches.push([0,.14*sz+dz,.79*sx,1.3*sz,.35,.37]);
    patches.push([0,.21*sz+dz,.5*sx,1.26*sz,.66,.29]);
    patches.push([0,-.441*sz+dz,.31*sx,.85*sz,.912,.31]);
    patches.push([0,1.78*sz+dz,.294*sx,1.18*sz,.38,.42]);
    patches.push([0,2.614*sz+dz,1.055*sx,.41*sz,.189,.39]);
    patches.push([0,-1.39*sz+dz,.641*sx,1.07*sz,.323,.34]);
    patches.push([0,-2.208*sz+dz,.759*sx,.424*sz,.852,.38]);
    super(root,config,sun,{patches,halfWidths:[.495*radius,.619*radius]})
  }
}
