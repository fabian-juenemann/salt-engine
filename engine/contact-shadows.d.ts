import type {DataTexture, InstancedMesh} from 'three';
import type {SurfaceOptions} from './lighting.js';

export interface ContactShadowOptions {
  /** Resolution in texels, square by default. Each dimension ranges from 4 to 2048. */
  size?: number | readonly [width: number, height: number];
  min?: readonly [x: number, z: number];
  max?: readonly [x: number, z: number];
  /** Horizontal receiving plane in world units. */
  height?: number;
  /** A box with its lowest point this far above the plane casts no contact shadow. */
  reach?: number;
  softness?: number;
  strength?: number;
}
export class ContactShadows {
  constructor(options?: ContactShadowOptions);
  readonly texture: DataTexture;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly imprints: number;
  surface(options?: SurfaceOptions): SurfaceOptions;
  invalidate(): this;
  /** Returns true when the CPU field changed and an R8 texture upload was requested. */
  update(mesh: InstancedMesh): boolean;
  dispose(): void;
}
