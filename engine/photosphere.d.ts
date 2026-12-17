import type {BufferGeometry,Color,Data3DTexture,Group,Mesh,PerspectiveCamera,ShaderMaterial,
  SphereGeometry,Vector3} from 'three';

export interface PhotosphereAppearance {
  /** Temperature tint in kelvin, 1667 to 25000. Defaults to 5772. */
  temperature?:number;
  /** Scene-linear emission multiplier, 0 to 65504. Defaults to 1. */
  intensity?:number;
  /** 0 for a bright continuum, 1 for the detailed amber palette. Defaults to 1. */
  shade?:number;
  /** Spot and loop strength, 0 to 2. Defaults to 1. */
  activity?:number;
  /** Use fewer shader taps. At construction, also use smaller geometry and texture. */
  lean?:boolean;
  /** Preserve scene-linear highlights for the post chain. Defaults to true. */
  hdr?:boolean;
}

export interface PhotosphereOptions extends PhotosphereAppearance {
  /** Positive local radius. Defaults to 1. Use uniform scale on parents. */
  radius?:number;
  /** Integer seed for the convection field and magnetic strands. Defaults to 917. */
  seed?:number;
}

export interface PhotosphereSample extends PhotosphereAppearance {
  /** Vertical resolution of the scene render target in pixels. Defaults to 1080. */
  height?:number;
}

export class Photosphere {
  constructor(options?:PhotosphereOptions);
  readonly root:Group;
  readonly body:Mesh<SphereGeometry,ShaderMaterial>;
  readonly corona:Mesh<SphereGeometry,ShaderMaterial>;
  readonly loops:Mesh<BufferGeometry,ShaderMaterial>;
  readonly radius:number;
  /** Geometry buffers and all RGBA8 volume mip levels. Excludes backend overhead. */
  readonly bytes:number;
  readonly disposed:boolean;
  readonly uniforms:{
    field:{value:Data3DTexture};
    frequency:{value:number};
    poles:{value:Vector3[]};
    time:{value:number};
    eye:{value:Vector3};
    anglePerPixel:{value:number};
    tint:{value:Color};
    shade:{value:number};
    activity:{value:number};
    intensity:{value:number};
    lean:{value:boolean};
    hdr:{value:boolean};
  };
  temperature:number;
  intensity:number;
  shade:number;
  activity:number;
  lean:boolean;
  hdr:boolean;
  /** Absolute seconds. Apply after moving the camera. Overrides last for one sample. */
  sample(time:number,camera:PerspectiveCamera,options?:PhotosphereSample):this;
  dispose():void;
}
