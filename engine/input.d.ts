import type { Camera, Intersection, Object3D, Vector2, Vector3 } from 'three';

export type InputBindings = Readonly<Record<string, string | readonly string[]>>;
export const defaultBindings: Readonly<Record<
  'forward' | 'back' | 'left' | 'right' | 'lookLeft' | 'lookRight' | 'lookUp' | 'lookDown' |
  'zoomIn' | 'zoomOut' | 'select' | 'jump' | 'run' | 'pause', readonly string[]>>;
export interface InputOptions {
  /** Replaces the map. Preserves default TouchX/TouchY tokens on movement actions unless replaceBindings is true. */
  bindings?: InputBindings;
  /** Set true to drop default TouchX/TouchY tokens when overriding movement bindings. */
  replaceBindings?: boolean;
  deadzone?: number;
  /** Fixed gamepad slot, false to disable, otherwise first connected. */
  gamepad?: number | false;
  touch?: 'orbit' | 'split' | false;
  touchRadius?: number;
  /** False detaches idle pointer movement tracking. Drag and pointer lock still work. */
  hover?: boolean;
  preventDefault?: boolean;
  label?: string;
}
export interface InputPad {
  readonly connected?: boolean;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly value?: number; readonly pressed?: boolean }[];
}

export class Input {
  constructor(canvas?: HTMLCanvasElement | null, options?: InputOptions);
  readonly canvas: HTMLCanvasElement | null;
  readonly deadzone: number;
  readonly paused: boolean;
  readonly disposed: boolean;
  readonly locked: boolean;
  /** True while an action has a nonzero device value, including pending presses. */
  readonly active: boolean;
  readonly bindings: Record<string, string[]>;
  readonly pointer: Readonly<{
    x: number; y: number; u: number; v: number; ndc: Vector2;
    inside: boolean; tap: Vector2 | null;
    /** Latched NDC position of primary press during this frame (immune to slow-frame pointer drift). */
    press: Vector2 | null;
    /** Latched canvas-local CSS pixels of primary press during this frame. */
    pressX: number | null; pressY: number | null;
    cancelled: boolean;
  }>;
  readonly delta: Readonly<{ x: number; y: number; wheel: number; pinch: number }>;
  bind(name: string, tokens: string | readonly string[]): this;
  set(token: string, value: number): this;
  pulse(token: string): this;
  /** Sample once per game frame. Optional gamepads replace browser polling for this sample. */
  frame(pads?: readonly (InputPad | null)[]): this;
  value(name: string): number;
  axis(negative: string, positive: string): number;
  down(name: string): boolean;
  pressed(name: string): boolean;
  released(name: string): boolean;
  pick(camera: Camera, roots: Object3D | Object3D[], ndc?: Vector2): Intersection | null;
  lock(): Promise<boolean>;
  unlock(): void;
  reset(): this;
  pause(flag?: boolean): this;
  /** Trigger haptic dual-rumble on the active Gamepad (safe no-op if unavailable). */
  rumble(intensity?: number, durationMs?: number, weakIntensity?: number): boolean;
  dispose(): void;
}

export interface CameraRigOptions {
  mode?: 'orbit' | 'explore';
  target?: Vector3;
  speed?: number;
  sensitivity?: number;
  turnSpeed?: number;
  minDistance?: number;
  maxDistance?: number;
  damping?: number;
  /** Constrain the proposed eye in place. The origin is borrowed and must stay unchanged. */
  collide?: (from: Readonly<Vector3>, to: Vector3) => void;
}
export class CameraRig {
  constructor(camera: Camera, options?: CameraRigOptions);
  readonly camera: Camera;
  mode: 'orbit' | 'explore';
  target: Vector3;
  speed: number;
  sensitivity: number;
  turnSpeed: number;
  minDistance: number;
  maxDistance: number;
  damping: number;
  collide?: CameraRigOptions['collide'];
  yaw: number;
  pitch: number;
  distance: number;
  /** A look or orbit target still needs interpolation. */
  readonly moving: boolean;
  sync(): this;
  update(input: Input, dt: number): this;
}
