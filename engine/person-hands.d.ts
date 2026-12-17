import type { Bone, Camera, ColorRepresentation, Group, IUniform, Material, Object3D, Quaternion, Vector3 } from 'three';
import type { MaterialHook } from './material-hooks.js';
import type { PersonTarget } from './people.js';

export const HAND_SIDES: readonly ['left', 'right'];
export type HandSide = 'left' | 'right' | 'both';

export type HandGestureName = 'relaxed' | 'open' | 'fist' | 'point' | 'thumbsUp' | 'grip' | 'pinch';
export interface HandGesture {
  /** Curl 0..1 of index, middle, ring and little finger: knuckle, middle and end joint. */
  readonly fingers: readonly (readonly [number, number, number])[];
  /** Thumb base and tip curl. */
  readonly thumb: readonly [number, number];
  /** Finger spread 0..1. */
  readonly spread: number;
}
export const GESTURES: Readonly<Record<HandGestureName, HandGesture>>;

export interface HandUniforms {
  [name: string]: IUniform<number>;
  /** Ratio of the camera's field of view to the hands' own. */
  saltHandZoom: IUniform<number>;
  /** Slice of the depth range the hands draw into. */
  saltHandDepth: IUniform<number>;
}
/**
 * Draw any material with the field of view and depth slice of a hands rig, for example a prop parented to a socket.
 * Returns the hook (remove() undoes it), or null for a ShaderMaterial, which keeps its own shader.
 */
export function handDepth(material: Material, uniforms: HandUniforms): MaterialHook | null;

export interface HandsOptions {
  /** Default '#d8a582'. */
  skin?: ColorRepresentation;
  /** Sleeve colour, or null for bare forearms. Default '#3b4a5c'. */
  sleeve?: ColorRepresentation | null;
  /** Part of the forearm the sleeve covers, 0..1. Default 0.8. */
  sleeveLength?: number;
  /** Proportions follow makePerson. Default 30. */
  age?: number;
  /** Default 1.74. */
  height?: number;
  /** Default 1. */
  build?: number;
  /** Default 'both'. */
  sides?: HandSide;
  /**
   * The hands' own field of view in degrees (5..150): they keep their screen size while the camera fov changes.
   * Default null: the attached camera's fov, read every frame without allocating, so the drawn palms sit on their
   * sockets at any camera fov; only camera.zoom is then compensated.
   */
  fov?: number | null;
  /** Front slice of the depth range, 0 < depth <= 0.5. Default 0.04. */
  depth?: number;
  /** Rest gesture. Default 'relaxed'. */
  gesture?: HandGestureName;
}
export interface HandReachOptions {
  /** 0..1. Default 1. */
  weight?: number;
  /** Blend time in seconds. Default 0.3. */
  time?: number;
  /** Direction the palm faces in camera space: 'down', 'in', 'up', 'forward' or a vector. Default 'in'. */
  palm?: 'down' | 'in' | 'up' | 'forward' | Vector3;
}
export interface HandHoldOptions {
  /** Default 'grip'. */
  gesture?: HandGestureName;
  /** Object position in the palm socket. Default origin. */
  position?: PersonTarget | null;
  /** Object rotation in the palm socket. Default identity. */
  quaternion?: Quaternion | null;
  /**
   * Grip point in the object's own space, [x, y, z] or a Vector3 (not an Object3D): object.position is offset so this
   * point lands on the palm socket (plus `position`), with the object's scale and `quaternion` applied. Default none.
   */
  anchor?: Vector3 | readonly [number, number, number] | null;
}
/** Palm sockets as [left, right] with named aliases; the same array on every read. */
export type HandSockets = readonly [Object3D, Object3D] & { readonly left: Object3D; readonly right: Object3D };
/** Anything with two hand Object3Ds, such as a makePerson() person. */
export interface HandPartner {
  readonly hands: { readonly left: Object3D; readonly right: Object3D };
}
export interface Hands {
  /** Add this to the scene once. */
  readonly group: Group;
  readonly uniforms: HandUniforms;
  /** 16 bones per side (left, right): forearm, hand, finger0_0 .. finger3_2, thumb0, thumb1. */
  readonly bones: readonly [Bone[], Bone[]];
  /** Grip sockets in the palms: sockets[0] / sockets.left and sockets[1] / sockets.right. */
  readonly sockets: HandSockets;
  /**
   * The hands' field of view in degrees: the `fov` option, else the attached camera's fov (55 without a camera).
   * Set a number to fix it, or null to follow the camera again.
   */
  get fov(): number;
  set fov(value: number | null);
  /** Follow this camera from now on (it need not be in the scene). `parent`, when given, receives `group`. */
  attachTo(camera: Camera, parent?: Object3D | null): Hands;
  /** Move the palm towards a world point or Object3D (followed while it moves); null returns to rest. */
  reach(side: HandSide, target: PersonTarget | null, options?: HandReachOptions): Hands;
  /**
   * Reach with one hand for whichever hand of `person` is closer to the camera now, and follow it while it moves.
   * Returns the chosen Object3D; call again to pick anew. Throws TypeError without person.hands.left and .right.
   */
  reachNearest(side: 'left' | 'right', person: HandPartner, options?: HandReachOptions): Object3D;
  /** Blend the fingers into a gesture. */
  gesture(side: HandSide, name: HandGestureName, options?: { time?: number }): Hands;
  /**
   * Hold an Object3D in one palm; it draws with the hands' depth slice through copies of its materials. `anchor`
   * places a grip point of the object on the socket. Holding the same object again with the same hand re-grips it.
   */
  hold(side: 'left' | 'right', object: Object3D, options?: HandHoldOptions): Hands;
  /** Let go: the object returns to its former parent at its current place. Returns the released object(s). */
  hold(side: HandSide, object: null | undefined): Object3D | null | (Object3D | null)[];
  /** Advance gestures, reaches and the walking sway. `speed` is the walking speed in m/s. Call every frame. */
  sway(dt: number, speed?: number): Hands;
  /** Alias of sway. */
  update(dt: number, speed?: number): Hands;
  dispose(): void;
}
/**
 * First-person hands with sculpted forearms, sleeves and 16 bones per side. They draw with their own field of view in
 * a thin slice at the front of the depth range, so they never cut into walls, doors or props.
 */
export function makeHands(options?: HandsOptions): Hands;
