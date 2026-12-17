import {stripHighlights} from '../engine/studio-light.js';
import {packedSurfaceOptions} from '../engine/packed-surface.js';
export {packedSurfaceBatch as metalwork} from '../engine/packed-surface.js';

// One indexed draw per rigid part. Keep the true normals at every bevel and
// carry metal, polish and lamp radiance in the engine's packed PBR channels.
export const brass=[0xd59b48,.29,.9],gold=[0xffcf84,.21,.94],bronze=[0x945328,.34,.82],
  blue=[0x293d44,.29,.75],graphite=[0x141d21,.31,.64],steel=[0xc0caca,.24,.94],
  warm=[0xffa646,.4,.32,.78],ice=[0xabf8ff,.36,.25,.64];
export const tau=Math.PI*2;

// Photographic strip lights with a roughness-dependent reflection cone.
// Their gradients continue beyond the visible walls, including on the bevels.
export const cards=stripHighlights([
  {axis:[1,-.067,0],offset:.715,width:.085,color:[.68,1.3,1.62]},
  {axis:[1,-.155,0],offset:-.77,width:.052,color:[2,1.4,.74]},
  {axis:[.17,1,0],offset:-.54,width:.14,color:[.82,.84,.78],gradient:{axis:[-1,0,0],low:-.1,high:.55,base:.4}}
],{mask:{axis:[0,0,1],low:-.45,high:.52}});
export const finishOptions={
  name:'Brass, anodised steel and light strips',...packedSurfaceOptions,wet:false,probes:false,soft:'pcf',
  paint:`
    float patina=noiseAt(uv0*vec2(.73,.14));
    rough+=.083*(patina-.5);
    base*=.91+.18*patina;
    emit*=5.;
  `,
  shade:cards
};
