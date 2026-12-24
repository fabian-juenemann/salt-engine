import type { Camera, Object3D, Scene, WebGLRenderTarget, WebGLRenderer } from 'three';
import type { Stage } from './runtime.js';

export interface RecedeOptions {
  /**
   * Light that remains of a receded group, from 0 to 1. The default is .1. In a scene that passes through a
   * LensPass this is linear light, and after the ACES curve a middle tone keeps about a fifth of its value.
   * A scene drawn straight to the canvas has its tone curve inside each material. There the factor scales the
   * finished colour, so .2 looks like .1 with a LensPass.
   */
  floor?: number;
  /** Length of the fade in seconds. 0 changes the picture at once. The default is .45. */
  seconds?: number;
}

/**
 * Lets all groups of a scene but one step back, in place. Objects keep their depth,
 * their blending and their order, and nothing is drawn twice. Materials run their
 * own programs until a group is chosen and again once the last fade has ended.
 * Raw GLSL 3 materials, node materials, materials whose shader callbacks are locked and the
 * two darkening blend modes stay as they are. A group is any value but null and undefined.
 */
export class Recede<Group = string> {
  constructor(options?: RecedeOptions);
  /** Can change at any time. Groups that have stepped back reach the new value within one fade. A value outside the limits throws a RangeError. */
  floor: number;
  /** A finite length. Anything else throws a RangeError. */
  seconds: number;
  /** Whether a fade is under way. */
  moving: boolean;
  readonly focus: Group | null;
  /** Whether a group is chosen or a fade is under way. While it is false, every material runs its own program. */
  readonly active: boolean;
  /** Which group each object belongs to. Objects outside the list keep their light, unless they share a material with one on it. */
  assign(entries: Iterable<readonly [Object3D, Group]>): void;
  /** The light of a group at the moment, from floor to 1, for effects outside the scene. */
  presence(group: Group): number;
  setFocus(group?: Group | null): void;
  /** Call before the draw. True while the next frame will look different. */
  update(seconds: number, renderer: WebGLRenderer): boolean;
  /** Whether every object on screen has the programs it needs to step back. With a group, only the objects that step back for it count. A program that the driver refused is not waited for. */
  isReady(renderer: WebGLRenderer, focus?: Group): boolean;
  /**
   * Whether an object keeps its full light although its group steps back, because a material of it is of a kind that
   * cannot, its shader has no main function that can be found, or the driver refused its second program. The last two
   * are known once isReady is true. Leave such an object out of what the picture claims about the chosen group.
   */
  keepsLight(object: Object3D, renderer: WebGLRenderer): boolean;
  /** Links the programs in the background. If the scene is drawn into a target of its own, as for a LensPass, each new one is also drawn once into a pixel beside the picture. Resolves to true once nothing is left, to false if it was stopped or a link took too long. */
  prepare(stage: Stage, options?: {
    scene?: Scene;
    camera?: Camera;
    target?: WebGLRenderTarget | null;
    /** Pause after each link in milliseconds. */
    pauseMs?: number;
    /** Also prepare objects that are hidden now. */
    hidden?: boolean;
    shouldYield?: () => boolean;
    compileFn?: (renderer: WebGLRenderer, object: Object3D, camera: Camera, scene: Scene,
      target: WebGLRenderTarget | null | undefined) => unknown;
    /** Draws one object with its new program. The pixel has the format of target and serves all draws of one call. */
    drawFn?: (renderer: WebGLRenderer, object: Object3D, camera: Camera, scene: Scene,
      pixel: WebGLRenderTarget | null) => void;
  }): Promise<boolean>;
  /** Full light at once, with every material as it was before. Ends a preparation. */
  release(): void;
  dispose(): void;
}

/** The fragment shader with its light under the uniform uSaltPresence, or null without a main function. */
export function recedeFragment(source: string): string | null;
