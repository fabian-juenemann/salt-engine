import type { Camera, Color, ColorRepresentation, Matrix4, Object3D, Vector3 } from 'three';
import type { CrowdAction, PersonTarget } from './people.js';

/** Detail tier of one agent for one camera. HIDDEN agents are not drawn at all. */
export const TIER: Readonly<{ HIDDEN: -1; NEAR: 0; MID: 1; LOW: 2; FAR: 3 }>;
export type CrowdTier = -1 | 0 | 1 | 2 | 3;

/** Motion programs of the GPU-animated far figure. Actions without their own program use the closest one. */
export const FAR_MOTION: Readonly<{ stand: 0; walk: 1; pull: 2; sit: 3; cheer: 4; wave: 5; kneel: 6 }>;

export interface CrowdAgentChange {
  /** Group-local feet position: [x, z], [x, y, z], Vector3 or an Object3D (its world position). */
  position?: PersonTarget | readonly [number, number];
  /** Radians around +Y, 0 faces local +Z. */
  yaw?: number;
  /** Own action, or null to follow crowd.setAction() again. */
  action?: CrowdAction | null;
  /** World point or Object3D (followed while it moves), or null to look away. */
  lookAt?: PersonTarget | null;
  /** Garment colour. */
  tint?: ColorRepresentation;
  visible?: boolean;
  /** Multiplies the crowd speed, 0..10. */
  speed?: number;
}

/**
 * One member of a crowd. Its fields describe the last solved frame; change the agent through set().
 * Coordinates are local to the crowd group.
 */
export class CrowdAgent {
  constructor(index: number, traits: { age: number; height: number; color: ColorRepresentation; skin: ColorRepresentation; phase: number }, apply: (agent: CrowdAgent, change: CrowdAgentChange) => void);
  readonly index: number;
  readonly age: number;
  readonly height: number;
  /** Garment colour: the palette entry, or '#rrggbb' after a tint. */
  readonly color: ColorRepresentation;
  readonly skin: ColorRepresentation;
  /** Personal cycle offset in radians. */
  readonly phase: number;
  readonly position: Vector3;
  /** Yaw in radians, 0 faces local +Z. */
  readonly heading: number;
  /** Own action, or null while the agent follows the crowd. */
  readonly action: CrowdAction | null;
  readonly speed: number;
  readonly visible: boolean;
  /** Change this agent. Unknown keys throw a RangeError, invalid values a TypeError or RangeError. */
  set(change: CrowdAgentChange): this;
}

/**
 * An empty child whose update(camera) runs while the renderer collects the scene, before any later sibling is
 * uploaded or drawn. The shadow pass does not call it.
 */
export function cameraHook(name: string, update: (camera: Camera) => void): Object3D;

export interface CrowdTiersOptions {
  /** Default 300 pixels. */
  near?: number;
  /** Default 110 pixels. */
  mid?: number;
  /** Default 36 pixels. */
  low?: number;
  /** Default 12. */
  nearCap?: number;
  /** Default 450000 triangles. */
  budget?: number;
  /** Default 6 metres. */
  margin?: number;
}
/**
 * Picks a tier for every agent and camera. The projected height decides first (12 % hysteresis per camera), then a
 * triangle budget and `nearCap` demote the smallest agents. Fields may be changed at any time.
 */
export class CrowdTiers {
  constructor(options?: CrowdTiersOptions);
  near: number;
  mid: number;
  low: number;
  nearCap: number;
  budget: number;
  margin: number;
  /** Agents per tier (NEAR, MID, LOW, FAR) of the last assignment. */
  readonly counts: [number, number, number, number];
  readonly hidden: number;
  readonly triangles: number;
  /**
   * x, y, z: feet of every agent in model space. h: heights. on: 1 for agents that may be drawn.
   * cost: triangles per agent for NEAR, MID, LOW and FAR. Writes the tier of every agent into out.
   */
  assign(camera: Camera, rows: number, model: Matrix4, count: number, x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>,
    h: ArrayLike<number>, on: ArrayLike<number>, cost: ArrayLike<number>, out: Int8Array | Int32Array | number[]): [number, number, number, number];
}

/** Colour as one exact float: 8 bits per channel of the square root. */
export function packTone(color: Color): number;
/** Vertex code of the far figure for the joints of a unit figure (height 1). @internal */
export function farMotionGLSL(body: { hipX: number; hipY: number; kneeY: number; shoulderX: number; shoulderY: number; sitDrop: number; kneelDrop: number }): string;
/** GLSL that unpacks a packTone() value. @internal */
export const FAR_TONE_GLSL: string;
