import type { CompressedCubeTexture, CompressedTexture, Texture, WebGLRenderer } from 'three';

export interface BlockLevel {
  width: number;
  height: number;
  /** Blocks per row and rows of blocks. A block covers four by four texels. */
  columns: number;
  rows: number;
  bytes: number;
}
/** Every mip level of a picture. BC7 and BC5 need 16 bytes per block, BC4 needs 8. */
export function blockLevels(width: number, height: number, bytes?: number): BlockLevel[];

export interface BlockRule {
  /** Smallest PSNR of the full size in dB, over all its channels as they are stored. Defaults to 44. */
  minPsnr?: number;
  /** A block with a larger root mean square error, in steps of 255, counts as visible. Defaults to 8. */
  blockRms?: number;
  /** Largest share of such blocks. Defaults to 0.001. */
  share?: number;
}
export interface BlockLoss {
  /** Sum of squared errors in steps of 255, and the largest sum of one block. */
  sum: number;
  max: number;
  /** Blocks above the limit, all blocks, and all samples. */
  over: number;
  blocks: number;
  samples: number;
  /** True if a texel is not opaque. */
  clear?: boolean;
}
export interface BlockVerdict {
  passed: boolean;
  reason: 'transparent' | 'mean error' | 'block error' | 'unsupported' | 'too slow' | 'context lost' | null;
  psnr: number;
  /** Share of blocks above the limit. */
  over: number;
  /** Root mean square error of the worst block. For one channel, of the worst pair of neighbours: at most a factor 1.42 more. */
  worst: number;
}
export function judgeBlocks(loss: BlockLoss, rule?: BlockRule): BlockVerdict;

export interface BlockView {
  width: number;
  height?: number;
  /** 4 gives BC7 without alpha, 2 gives BC5 and 1 gives BC4. Defaults to 4. */
  channels?: 1 | 2 | 4;
  /** Average the small levels in linear light. A new texture also gets the sRGB colour space from it, while `into` keeps its
   * own. Defaults to the colour space of `into`, or to true for four channels. */
  srgb?: boolean;
  wrapX?: boolean;
  wrapY?: boolean;
  anisotropy?: number;
  name?: string;
  /** A texture that shows this picture already. It takes over the finished blocks and keeps its own filters. */
  into?: Texture;
  signal?: AbortSignal;
}
export interface BlockResult extends Partial<BlockVerdict> {
  /** Null if the picture has to stay as it is. Dispose the texture yourself. */
  texture: CompressedTexture | CompressedCubeTexture | Texture | null;
  passed: boolean;
  /** Bytes of all levels, the same on the graphics card and in the kept copy. */
  bytes?: number;
  /** Frames that sent work, and the pieces they sent. */
  frames?: number;
  slices?: number;
  ms?: number;
  cpuMs?: number;
  /** Sum over the frames whose timer had answered. Zero without timer queries. */
  gpuMs?: number;
  worstCpuMs?: number;
  worstGpuMs?: number;
}
type Pixels = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

/** Turns opaque pictures into BC7, BC5 or BC4 textures with all mip levels on the graphics card, a slice per frame. */
export class BlockEncoder {
  constructor(stage: { renderer: WebGLRenderer; canvas?: EventTarget; disposed?: boolean }, options?: BlockRule & {
    /** Milliseconds per frame for the processor and for the graphics card. A function can return 0 to pause, as a hidden page does. Defaults to 2. */
    budgetMs?: number | (() => number);
    /** Release the working buffers after this many milliseconds without work. The programs stay. Defaults to 3000. */
    idleMs?: number;
    /** Give up on a picture after waiting this long for its own slices, and on the device after two. Defaults to 5000. */
    limitMs?: number;
  });
  supports(view: { width: number; height?: number; channels?: 1 | 2 | 4 }): boolean;
  /** Six pictures make a cube. A function is called when the turn of its face comes, and its picture is closed here. */
  encode(pixels: Pixels | (Pixels | (() => Pixels | Promise<Pixels>))[], view: BlockView): Promise<BlockResult>;
  report(): { waiting: number; encoded: number; refused: number; bytes: number; blocksPerFrame: number };
  dispose(): void;
}
