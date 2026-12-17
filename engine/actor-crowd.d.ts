import type { AnimationClip, Camera, Color, Group, Mesh, WebGLRenderer } from 'three';
import type { ActorColor, ActorLook, ActorSource, ActorStyle, ActorStyleOptions, GroundHeight, LoadActorOptions } from './actor-rig.js';

/** Muted clothing colours used for the per-person wardrobe tint when no palette is given. */
export declare const CROWD_PALETTE: readonly string[];

/** One actor file: a URL, the bytes of a .glb, a loaded glTF or a ModelAsset (see loadActor). */
export type ActorCrowdSource = ActorSource;

export interface ActorCrowdOptions {
  /** One actor file or up to 16 of them; agents take them in turn (agent i uses actor i % n). */
  actors: ActorCrowdSource | ActorCrowdSource[];
  /** Clip file for all actors, one per actor, or the clips themselves. Rocketbox: salt-actors/anims-female.glb or anims-male.glb. */
  clipsUrl?: ActorCrowdSource | ActorCrowdSource[] | readonly AnimationClip[] | null;
  /** People, 1..4096. Default 60; 200 to 500 stay at the same draw count. */
  count?: number;
  /** Clip name or index for every actor. Default: walk, then stroll, then the first clip. */
  clip?: string | number | null;
  /** Whether the clip walks (phase follows distance, agents move) or plays in time. Default: by name (walk, stroll, run, ...) or root motion. */
  locomotion?: boolean | null;
  /** Poses baked per cycle, 8..48 (default 24). The GPU blends between them. */
  steps?: number;
  /** Look of the whole crowd; switch it later with setStyle(). Default 'realistic'. */
  style?: ActorStyle;
  /** Skin light on head materials: undefined follows the style, true, false or 0..1. */
  skin?: boolean | number;
  /** Whole-figure tint of every person. */
  tint?: ActorColor | null;
  /** Wardrobe colours picked per person (skin-coloured texels stay). null switches the per-person tint off. */
  palette?: ActorColor | ActorColor[] | null;
  /** Strength of the per-person wardrobe tint, 0..1 (default 0.75). */
  tintAmount?: number;
  /** Size of a person, picked per agent (default [0.94, 1.06]). */
  scaleRange?: [number, number];
  /** Walking speed relative to the clip's natural speed, picked per agent (default [0.9, 1.1]). */
  speedRange?: [number, number];
  /** 'ring' (default): concentric lanes walked in alternating directions. 'grid': a block facing +Z. */
  layout?: 'ring' | 'grid';
  /** Radius of the innermost ring lane (default 2.5). */
  radius?: number | null;
  /** Centre of the layout in root space, [x, z] (default [0, 0]). */
  center?: [number, number];
  /** Whether update() walks the agents (default true). */
  move?: boolean;
  /** Ground under the feet: (x, z) => y in root space, a height, or null to leave agent.y alone. */
  groundHeight?: GroundHeight | null;
  /** Lets the actors load KTX2 textures and sizes the pose atlas to the GPU. */
  renderer?: WebGLRenderer | null;
  transcoderPath?: string;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Seed of the scale, speed, phase and colour picks (default 1). */
  seed?: number;
  signal?: AbortSignal;
  /** Largest texture side the atlas may use (default renderer.capabilities.maxTextureSize, else 2048). */
  maxTextureSize?: number | null;
  ktx2?: LoadActorOptions['ktx2'];
  meshopt?: LoadActorOptions['meshopt'];
  draco?: LoadActorOptions['draco'];
  configure?: LoadActorOptions['configure'];
  basePath?: LoadActorOptions['basePath'];
  /** Crowd 2.0: enable 3-tier LOD mesh switching via simplifySkin (true -> [10, 24] m, or [near, far] m). Default null. */
  lods?: boolean | readonly [number, number] | null;
  /** Crowd 2.0: triangle ratios for LOD1 and LOD2 relative to LOD0 (default [0.38, 0.14]). */
  lodRatios?: readonly [number, number];
  /** Crowd 2.0: MeshoptSimplifier instance, 'auto' to load lazily when lods enabled, or null. */
  simplifier?: { simplifyWithAttributes: Function } | 'auto' | null;
  /** Crowd 2.0: enable 1-draw instanced soft ground capsule shadows (0 extra texture units). Default false. */
  capsuleShadows?: boolean;
  /** Opacity of capsule shadows, 0..1 (default 0.42). */
  capsuleOpacity?: number;
  /** Convert transparent hair/opacity detail cards to opaque alphaHash (0 BLEND hair). Default false. */
  alphaHash?: boolean;
  /** Enable per-agent frustum culling against update(dt, camera). Default true. */
  frustumCull?: boolean;
  /** World-metre sphere padding for frustum culling so off-screen shadow casters do not pop out. Default 8. */
  shadowMargin?: number;
}

/** Fields that setAgent() and agent.set() change. x, z or yaw take the agent off its ring lane. */
export interface CrowdAgentPatch {
  x?: number;
  y?: number;
  z?: number;
  yaw?: number;
  speed?: number;
  phase?: number;
  scale?: number;
  tint?: ActorColor | null;
  visible?: boolean;
}

/** A ring lane an agent walks: radius, current angle and direction (+1 or -1). */
export interface CrowdLane {
  r: number;
  angle: number;
  dir: number;
}

/** One person of the crowd. Fields are live: write them, the next update() uploads them. */
export interface CrowdAgent {
  readonly index: number;
  /** Index of the actor file this person shows. */
  readonly variant: number;
  x: number;
  y: number;
  z: number;
  /** Heading in radians: the person faces (sin yaw, cos yaw) on the x/z plane. */
  yaw: number;
  /** Ground speed in units per second; a walk cycles once per stride (stride * scale), so feet stay planted. */
  speed: number;
  /** Clip phase 0..1. */
  phase: number;
  scale: number;
  tint: Color | null;
  visible: boolean;
  /** The ring lane while the crowd walks the agent round, else null. */
  lane: CrowdLane | null;
  /** Move without leaving the lane. */
  place(x: number, z: number, yaw: number): this;
  /** Change several fields at once, with the checks of setAgent(). */
  set(patch: CrowdAgentPatch): this;
}

export interface ActorCrowdVariant {
  readonly index: number;
  /** The baked clip. */
  readonly clip: string;
  /** Ground distance of one cycle at scale 1. */
  readonly stride: number;
  readonly duration: number;
  /** Natural ground speed: stride / duration. */
  readonly speed: number;
  /** Whether the clip is a walk (phase follows distance) or plays in time. */
  readonly locomotion: boolean;
  readonly agents: number;
  /** Instanced draws of this actor: one per primitive. */
  readonly primitives: number;
  /** Triangles of one person. */
  readonly triangles: number;
  readonly vertices: number;
}

export interface ActorCrowdStats {
  count: number;
  visible: number;
  /** Agents excluded this frame by per-agent frustum culling. */
  culled: number;
  variants: number;
  /** Instanced draw calls per pass (shadow passes add one per shadow-casting primitive). */
  draws: number;
  triangles: number;
  /** Bytes of every pose atlas (RGBA half float). */
  atlasBytes: number;
  style: ActorStyle;
  /** Number of LOD tiers active per variant (1 or 3). */
  lods: number;
  /** Visible agents binned into [LOD0, LOD1, LOD2]. */
  lodCounts: [number, number, number];
  capsuleShadows: boolean;
}

export interface PlaceGridOptions {
  /** Default ceil(sqrt(count)). */
  columns?: number;
  /** Default 1.2. */
  spacing?: number;
  center?: [number, number];
  /** Heading of the whole block (default 0, facing +Z). */
  yaw?: number;
  /** Random offset per person (default 0.15). */
  jitter?: number;
}

export interface PlaceRingOptions {
  radius?: number | null;
  center?: [number, number];
  /** Distance between neighbours on a lane (default 1.3). */
  spacing?: number;
  /** Distance between lanes (default 1.4). */
  gap?: number;
}

export declare class ActorCrowd {
  private constructor();
  /** Add this to the scene. Agent coordinates are local to it. */
  readonly root: Group;
  readonly agents: readonly CrowdAgent[];
  readonly variants: readonly ActorCrowdVariant[];
  /** One instanced mesh per primitive per actor file. */
  readonly meshes: Mesh[];
  readonly look: ActorLook;
  readonly style: ActorStyle;
  readonly stats: ActorCrowdStats;
  readonly disposed: boolean;
  move: boolean;
  /** Optional camera bound for automatic per-agent frustum culling and 3-LOD selection. */
  camera: Camera | null;
  /** Enable/disable per-agent camera frustum culling. */
  frustumCull: boolean;
  /** Extra world-metre sphere padding for frustum culling. */
  shadowMargin: number;
  /** Instanced soft capsule shadow mesh, or null when capsuleShadows is false. */
  readonly capsuleShadows: Mesh | null;
  setStyle(style: ActorStyle, options?: ActorStyleOptions): this;
  setAgent(index: number, patch: CrowdAgentPatch): CrowdAgent;
  /** A block facing yaw that walks straight ahead; every walker gets the block's mean speed. */
  placeGrid(options?: PlaceGridOptions): this;
  /** Concentric lanes in alternating directions; the walkers of a lane share its mean speed and keep their spacing. */
  placeRing(options?: PlaceRingOptions): this;
  /** Advance dt seconds (0 freezes): walk, per-agent frustum cull against optional camera, assign 3 LODs, and upload (zero alloc). */
  update(dt: number, camera?: Camera | null): this;
  dispose(): void;
}

/** Load the actors, bake one clip of each into pose atlases and return a crowd of `count` people. */
export declare function makeActorCrowd(options: ActorCrowdOptions): Promise<ActorCrowd>;

