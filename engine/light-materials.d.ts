import type {Camera, Material, MeshStandardMaterial, Object3D, Scene, Texture, WebGLRenderer} from 'three';
import type {Lighting} from './lighting.js';
import type {RayReflections} from './ray-reflections.js';
import type {RayCandidates, RayEmitter} from './ray-candidates.js';
import type {RayMask} from './ray-mask.js';
import type {EmitterBounce} from './emitter-bounce.js';
import type {BounceLight} from './bounce-light.js';
import type {SunWindow, SunWindowOptions} from './glass.js';
import type {Caustics, CausticsOptions} from './caustics.js';
import type {RayShadows} from './ray-shadows.js';
import type {SkyShade, SkyShadeFrame, SkyShadeOptions} from './sky-shade.js';
import type {Lightmap, LightmapAtlas} from './lightmap.js';
import type {ProbeField, ProbeTrack} from './probes.js';

/** Feature names in the order lightMaterials adds them. */
export const LIGHT_FEATURES: readonly ['windowLight', 'caustics', 'capsules', 'cloudShade', 'lamps', 'bounce', 'probes', 'lightmap'];
export type LightFeature = typeof LIGHT_FEATURES[number];

/** textureUnits() and its types live in material-hooks.js and are re-exported here unchanged. */
export {textureUnits, type TextureUnits, type TextureUnitsOptions} from './material-hooks.js';
import type {TextureUnits} from './material-hooks.js';

/** What lightMaterials reads from a rig. createStageRig() returns a matching handle. */
export interface LightRig {
  /** Needed by windowLight, caustics, capsules and cloudShade. */
  lighting?: Lighting | null;
  scene?: Scene | Object3D | null;
  /** Needed by lamp candidates. */
  camera?: Camera | null;
  /** A SunLight (isSunLight) switches the sun filters to Three's sun light loop. */
  sun?: Object3D | null;
  /** Renderer and per-frame tasks. Owned caustics, owned cloud shadows and lamp candidates register one task. */
  stage?: {
    readonly renderer?: WebGLRenderer;
    readonly time?: number;
    use?(task: (stage: {readonly time?: number}, dt: number) => void): () => boolean;
  } | null;
  /** Used when there is no stage. */
  renderer?: WebGLRenderer | null;
}

/** One SunWindow per pane, one texture unit each. Created panes get index 0, 1, 2 ... unless they set one. */
export type WindowLightOption =
  SunWindow | SunWindowOptions | readonly (SunWindow | SunWindowOptions)[] | {panes: readonly (SunWindow | SunWindowOptions)[]};

/** Lamp list entry: an area lamp with world-space center and half axes, linear color. */
export type LampItem = Omit<RayEmitter, 'color'> & {color?: RayEmitter['color']};

export interface LampOptions {
  /** Lamps evaluated per pixel. Default 4, at most 16. */
  capacity?: number;
  weight?: number;
  /** 'max' avoids counting an emitter twice with an existing reflection. Default 'add'. */
  composite?: 'add' | 'max';
  /** Up to capacity items are set once. More items, or candidates: true, pick the best ones every frame. */
  items?: readonly LampItem[];
  candidates?: boolean;
  /** Light level passed to the candidate selection. Default 1. */
  level?: number;
  /** Baked visibility of stationary lamps. Adds one shared texture unit (shared:saltRayMap). */
  mask?: RayMask | null;
  /** Mask channel per lamp slot, -1 for no mask. Default: slot i uses channel i. */
  channels?: readonly number[];
  fade?: number;
  maxDistance?: number;
  planeY?: number;
  roughness?: number;
  hysteresis?: number;
}

export interface EmitterOptions {
  /** Lamps that bounce. Default: all. */
  count?: number | null;
  weight?: number;
  /** Range in metres. Zero removes the cutoff. */
  range?: number;
}

export interface LightBounceOptions {
  /** Placed disk or sphere sources (handle.bounceLight.set). Default 1. */
  capacity?: 1 | 2 | 3 | 4;
  /** Diffuse bounce of the lamps feature. Default on when lamps are on. */
  emitters?: boolean | EmitterOptions;
}

export interface ProbeOptions {
  field: ProbeField | ProbeTrack;
  /** 0 keeps Three's ambient, 1 uses the probes only. Default 1. */
  weight?: number;
  /** Scale of the bounced probe light. Default 1. */
  bounce?: number;
}

export interface CapsuleOptions {
  capacity?: number;
  softness?: number;
}

export interface LightMaterialsOptions {
  /** Sun light through glass panes. */
  windowLight?: WindowLightOption | false | null;
  /** Water caustics on the sun light. 1 unit, 2 with waterline ripples. */
  caustics?: true | CausticsOptions | Caustics | false | null;
  /** Analytic capsule and sphere sun shadows (a number is the capacity). No texture unit. */
  capsules?: true | number | CapsuleOptions | RayShadows | false | null;
  /**
   * Cloud shadows on the sun light. With Lighting's default noise they read the shared saltNoise texture (one unit
   * shared with surface detail, key shared:saltNoise). A custom Lighting noise gets its own sampler: +1 unit.
   */
  cloudShade?: true | SkyShadeOptions | SkyShade | false | null;
  /** Analytic area lamps in the specular light (a number is the lamp count). No texture unit without a mask. */
  lamps?: true | number | LampOptions | RayReflections | false | null;
  /** Diffuse bounce light (a number is the source count). No texture unit. */
  bounce?: true | 1 | 2 | 3 | 4 | LightBounceOptions | BounceLight | false | null;
  /** Probe irradiance sampled per vertex. No fragment texture unit. */
  probes?: ProbeField | ProbeTrack | ProbeOptions | false | null;
  /** lightmap.js atlas on uv1. A color lightmap replaces probes and cannot be combined with them. */
  lightmap?: Lightmap | LightmapAtlas | ArrayBuffer | ArrayBufferView | false | null;
  /** Index of the sun in Three's directional (or sun) light list. Default 0. */
  sunIndex?: number;
  /** Texture unit limit for the guard. Default renderer.capabilities.maxTextures, else 16. */
  limit?: number;
  /** false: no per-frame task; call handle.update(dt, seconds) yourself. Default true. */
  auto?: boolean;
}

export interface LightMaterialsHandle {
  readonly materials: readonly MeshStandardMaterial[];
  /** Features that are on, in the order they were added. */
  readonly features: readonly LightFeature[];
  /** Hook ids per feature (and 'core'), as listed by materialHooks(). */
  readonly hooks: Readonly<Record<string, string>>;
  readonly reflections: RayReflections | null;
  readonly candidates: RayCandidates | null;
  readonly mask: RayMask | null;
  readonly bounceLight: BounceLight | null;
  readonly emitterBounce: EmitterBounce | null;
  readonly windows: readonly SunWindow[];
  readonly caustics: Caustics | null;
  readonly capsules: RayShadows | null;
  readonly cloudShade: SkyShade | null;
  readonly lightmap: Lightmap | null;
  readonly probes: ProbeField | ProbeTrack | null;
  /** Seconds seen by the last update. */
  readonly time: number;
  readonly disposed: boolean;
  /** Predicted fragment texture units of one material (see textureUnits). */
  units(material: Material): TextureUnits;
  /** Change live values. Uniforms only: never a new shader program. Throws when the feature is off. */
  set(feature: 'lamps', value: number | {weight?: number; level?: number}): this;
  set(feature: 'bounce', value: number | {weight?: number; range?: number}): this;
  set(feature: 'windowLight', value: number | {strength?: number; map?: Texture}): this;
  set(feature: 'caustics', value: number | {strength?: number; enabled?: boolean}): this;
  set(feature: 'capsules', value: number | {softness: number}): this;
  set(feature: 'cloudShade', value: number | SkyShadeFrame): this;
  set(feature: 'lightmap', value: number | {weight: number}): this;
  set(feature: 'probes', value: number | {weight?: number; bounce?: number; at?: number}): this;
  /** Advance lamp selection, owned caustics and owned cloud shadows. Runs by itself through rig.stage.use unless auto is false. */
  update(dt?: number, seconds?: number): this;
  /** Remove every light hook, restore the original programs and free what this call created. Safe to call twice. */
  dispose(): void;
  /** Same as dispose(). */
  remove(): void;
}

/**
 * Put Salt light features onto MeshStandardMaterial and MeshPhysicalMaterial. rootOrMaterials is an object
 * (every standard material below it), one material or a list. Each feature is one material hook; values stay
 * live through handle.set(), and handle.dispose() restores the original programs. Throws before any change when a
 * feature would push a material over the texture unit limit, naming the feature, the material and the breakdown.
 */
export function lightMaterials(
  rig: LightRig | null,
  rootOrMaterials: Object3D | Material | readonly (Object3D | Material)[],
  options: LightMaterialsOptions
): LightMaterialsHandle;
