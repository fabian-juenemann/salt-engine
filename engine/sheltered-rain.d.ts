import type {IUniform,Texture,Vector4} from 'three';
import {Rain} from './rain.js';
import type {RainOptions,RainImpacts} from './rain.js';
import type {SurfaceContacts} from './surface-contacts.js';

export interface ShelteredRainOptions extends Omit<RainOptions,'field'|'depthScale'>{
  /** Sky fraction from 0 to 1, sampled once at the centres of cells. */
  exposure:(x:number,z:number)=>number;
  /** Width and height in cells for the XZ rain bounds. */
  resolution?:readonly [number,number];
  clearance?:number;
  /**
   * LensPass whose exposure (and meter) the rain undoes in a linear HDR target. An exposure that is not
   * finite or not above 1e-5 draws no rain light; the HDR output is clamped to 6e4.
   */
  lens?:RainLens|null;
}
/** The part of a LensPass the rain reads in a linear target. */
export interface RainLens{
  readonly exposure:number;
  readonly autoExposure?:{readonly enabled:boolean}|null;
  readonly uniforms?:{readonly exposureEV?:IUniform<Texture|null>};
}
export class ShelteredRain extends Rain{
  constructor(options:ShelteredRainOptions);
  readonly contacts:SurfaceContacts;
  readonly uniforms:Rain['uniforms'] & {rainClearance:IUniform<number>;rainHdr:IUniform<Vector4>;rainMeter:IUniform<Texture>};
  /** Bound lens, or null: a linear target then only gets the alpha fix. null after dispose(). */
  readonly lens:RainLens|null;
  /**
   * Bind or clear the LensPass the rain is drawn through. Canvas draws never change. A lens with a meter
   * adds one sampler (define RAIN_METER, one recompile): bind before warmup.
   */
  bindLens(lens:RainLens|null):this;
  /** Frees the mesh and the contact field; clears lens, the meter texture and mesh.onBeforeRender. Idempotent. */
  dispose():void;
  readonly sample:(x:number,z:number)=>number;
  /** Minimum eye-space depth for flying streaks. */
  clearance:number;
  update(dt:number,intensity:number,waves?:RainImpacts|null,pixels?:number,
    levelAt?:((x:number,z:number)=>number)|null):number;
}
