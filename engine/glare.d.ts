import type {Color,PerspectiveCamera,Vector2,Vector3,Vector4} from 'three';
import type {LensPass} from './lens.js';

export type GlareVector = Vector3 | readonly [number,number,number];

export interface GlareOptions {
  /** Reduce the visibility kernel and omit the secondary diffraction pattern. */
  lean?:boolean;
  /** Number of projected sources, from 1 through 4. Defaults to 2 in lean mode, 4 otherwise. */
  maxLights?:number;
  /** Non-negative multiplier on incident light before the response curve. */
  strength?:number;
  /** image (default): aperture star and reflections with a bounded gain. eye: the veil an eye spreads, from the light alone. */
  response?:'image'|'eye';
  /** Share of the scattered light of an eye, for the response eye. One value for a camera. Default 1. */
  scatter?:number;
  /** Part of that veil that gathers in six rays, 0 to 1. The mean stays. Default .3. */
  rays?:number;
}

interface GlareEmitter {
  /** Stable identifier for reordered input lists. Defaults to the array index. */
  id?:string|number;
  /** A linear RGB triple, a Three.js Color or a hexadecimal sRGB integer. */
  color?:Color|readonly [number,number,number]|number;
  /** Scene-scaled light intensity: at the camera for a direction, at 8 units for a position. Defaults to 1. */
  intensity?:number;
  /** Linear scene luminance for full visibility through clouds or glass. Zero disables the check. */
  minLuminance?:number;
}

export interface GlareSun extends GlareEmitter {
  type?:'sun';
  /** World direction from the observer towards the sun. */
  direction:GlareVector;
  /** Angular radius, in radians. Defaults to .00465. */
  angularRadius?:number;
}

export interface GlareLamp extends GlareEmitter {
  type?:'point'|'spot';
  position:GlareVector;
  /** Radius of the luminous face, in world units. Defaults to .075. */
  radius?:number;
  /** Fade to zero at this distance. Zero or omitted keeps inverse-square falloff without a cutoff. */
  range?:number;
  /** Extra distance toward the camera for the depth test, in world units. Defaults to 0. */
  depthBias?:number;
  /** Optional world direction pointing out of a spot. Supply outer with direction. */
  direction?:GlareVector;
  /** Cone half angles, in radians. The inner angle defaults to .74 times the outer angle. */
  outer?:number;
  inner?:number;
}

export type GlareSource = GlareSun | GlareLamp;

export class LensGlare {
  constructor(options?:GlareOptions);
  readonly maxLights:number;
  /** Number of candidates before the GPU occlusion test. */
  readonly count:number;
  lean:boolean;
  strength:number;
  /** Changing it compiles the final pass again. */
  response:'image'|'eye';
  scatter:number;
  rays:number;
  readonly uniforms:{
    saltGlareSource:{value:Vector4[]};
    saltGlareLight:{value:Vector4[]};
    saltGlareJitter:{value:Readonly<Vector2>};
    saltGlareCount:{value:number};
    saltGlareLean:{value:boolean};
    saltGlareEye?:{value:Vector4};
    saltGlareAngle?:{value:Vector4};
  };
  /** Install on both display variants before warming up the borrowed LensPass. */
  attach(lens:LensPass):this;
  /** Project after moving the camera. dt is elapsed seconds. Omit for an immediate snapshot. */
  update(camera:PerspectiveCamera,lights:readonly (GlareSource|null|undefined)[],dt?:number):this;
  /** Clear intensity smoothing and the list of projected emitters. */
  cut():this;
  /** Restore the original camera shaders. */
  detach():this;
  dispose():void;
}
