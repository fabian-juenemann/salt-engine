import type {BoxGeometry,Color,ColorRepresentation,DataTexture,Mesh,ShaderMaterial,Vector3} from 'three';

export interface AuroraOptions {
  seed?: number;
  lower?: ColorRepresentation;
  upper?: ColorRepresentation;
  horizon?: ColorRepresentation;
  zenith?: ColorRepresentation;
  /** Azimuth around +Y from +Z, in radians. */
  heading?: number;
  /** World direction, normalized at construction. */
  moon?: readonly [number,number,number];
  /** Disc radius as a chord on the unit sphere. Zero hides the disc and halo. */
  moonRadius?: number;
  stars?: number;
  power?: number;
}

type Cell<T> = {value: T};
export class Aurora {
  constructor(options?: AuroraOptions);
  readonly profile: DataTexture;
  readonly mesh: Mesh<BoxGeometry,ShaderMaterial>;
  readonly uniforms: {
    lowerLight: Cell<Color>;
    upperLight: Cell<Color>;
    zenith: Cell<Color>;
    horizon: Cell<Color>;
    heading: Cell<number>;
    moon: Cell<Vector3>;
    moonRadius: Cell<number>;
    starPower: Cell<number>;
    clock: Cell<number>;
    power: Cell<number>;
    profileMap: Cell<DataTexture>;
  };
  readonly disposed: boolean;
  seek(seconds: number,power?: number): this;
  dispose(): void;
}
