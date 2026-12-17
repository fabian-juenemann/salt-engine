import type {LensPass} from './lens.js';

export interface SoftGlowOptions {
  /** Shorter reduction and reconstruction kernels. Defaults to false. */
  readonly lean?:boolean;
}

/** Optional spatial bloom filter for LensPass, using the existing scene image. */
export class SoftGlow {
  constructor(options?:SoftGlowOptions);
  readonly lean:boolean;
  /** Bytes for the four private images. Add lens.bytes for the aligned primary image. */
  readonly bytes:number;
  /**
   * Install before lens.warmup() and after lens.setOutput(). Requires numeric bloom. Safe alongside
   * LensGlare and subrect resolution (the extract reads the active corner with SV_CLAMP). With an
   * ExposureMeter on the lens the threshold acts on the fully exposed light. Also patches photoFinal.
   */
  attach(lens:LensPass):this;
  /** Restore the original camera shaders and release all private targets. */
  detach():this;
  /** Same as detach(). */
  dispose():void;
}
