import type {Color,ColorRepresentation,InstancedBufferGeometry,Mesh,ShaderMaterial,Vector3,Vector4} from 'three';
import type {SunCache} from './sun.js';
type ParticlePair=readonly [number,number];
type ParticleTriple=readonly [number,number,number];

export function particleBatch(count:number,seed?:number):InstancedBufferGeometry;
export interface ParticleCloudOptions {
  count?:number;
  seed?:number;
  /** One-shot emission. Initially invisible until triggered. */
  burst?:boolean;
  emissive?:boolean;
  extent?:ParticleTriple;
  speed?:ParticlePair;
  rise?:number;
  /** Particle radius range in world meters. Presets: ambient dust [0.08, 0.20], blast dust [0.45, 1.35], smoke [0.5, 1.5], sparks [0.04, 0.15]. */
  size?:ParticlePair;
  life?:ParticlePair;
  delay?:number;
  /** Drift velocity for continuous particles, acceleration for bursts. */
  wind?:ParticleTriple;
  stretch?:number;
  start?:ColorRepresentation;
  end?:ColorRepresentation;
  power?:number;
  opacity?:number;
  swirl?:number;
  /** Soft fade-out distance in world meters near the camera lens (e.g. 1.5 prevents giant white spheres up close). Default 0. */
  nearFade?:number;
  shadow?:SunCache|null;
  /** Fraction of particle opacity retained in shadow. */
  ambient?:number;
}
export class ParticleCloud {
  constructor(options?:ParticleCloudOptions);
  readonly mesh:Mesh<InstancedBufferGeometry,ShaderMaterial>;
  readonly count:number;
  readonly burst:boolean;
  readonly duration:number;
  readonly wind:Vector3;
  readonly extent:Vector3;
  readonly elapsed:number;
  readonly uniforms:Record<string,{value:unknown}>&{
    flow:{value:Vector4};
    birth:{value:Vector4};
    pSize:{value:Vector4};
    startColor:{value:Color};
    endColor:{value:Color};
    swirl:{value:number};
    nearFade:{value:number};
    ambient?:{value:number};
  };
  /** Recompute the conservative sphere after changing drift or extent. */
  bounds():this;
  density(share:number):this;
  seek(elapsed:number,pixelHeight?:number):this;
  trigger():this;
  advance(dt:number,pixelHeight?:number):this;
  dispose():void;
}
export {};
