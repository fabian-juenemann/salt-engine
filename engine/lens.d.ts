import type {
  Camera,Color,DepthTexture,Object3D,PerspectiveCamera,Scene,ShaderMaterial,Vector2,Vector3,Vector4,WebGLRenderer,WebGLRenderTarget
} from 'three';
import type {TemporalOptions,TemporalResolve,ExposureOptions,ExposureMeter} from './temporal.js';
import type {PassName} from './runtime.js';
import type {Prepass} from './prepass.js';
import type {DepthPyramid} from './depth-pyramid.js';
import type {SkyLUT} from './sky-lut.js';
import type {SunShadows} from './sun-shadows.js';
import type {VisBuffer} from './vis-buffer.js';
import type {IndirectLight} from './indirect.js';
import type {SSR} from './ssr.js';
import type {TAAU} from './taau.js';
import type {StillImage} from './still-image.js';
import type {DirectionalLight,Material} from 'three';

/** Options of LensPass.setPipeline (M2). */
export interface LensPipelineOptions {
  shadows?:SunShadows|null;
  /** Needs setPrepass(true) on an hdr lens. */
  vis?:VisBuffer|null;
  sky?:SkyLUT|null;
  /** The sun: the sky and the visibility buffer follow its direction each frame. */
  sun?:DirectionalLight|null;
  /** Refreshed whenever the sky changes (indirect.update()). */
  indirect?:IndirectLight|null;
  /** Hidden for the prepass and main pass, for example a sky dome the sky pass replaces. */
  hide?:readonly Object3D[];
  /** Draw the sky pass where the prepass left the far plane. Default true with a sky. */
  skyPass?:boolean;
  /** setSky(sky): RGB aerial perspective in the final pass and the glow extract. Default true with a sky. */
  aerial?:boolean;
  /** Extra materials for warmup. */
  warm?:readonly Material[];
  /**
   * M3: half-resolution screen-space reflections, traced after vis from the previous main image and before
   * the sky pass (passMs.ssr). Needs setPrepass(true) on an hdr lens.
   */
  ssr?:SSR|null;
  /**
   * M3: temporal upscaler. On screen frames it replaces the temporal resolve, the EASU upscale and the
   * final sharpening (passMs.taau); photos keep the M1 path. Its snapshot marker belongs in the scene.
   */
  taau?:TAAU|null;
}
/** LensPass.opaqueSnapshot: one reused object, refreshed on every read. */
export interface LensOpaqueSnapshot {
  /**
   * The TAAU opaque HDR snapshot of this frame, or null: without TAAU, before the snapshot marker drew (frame 0,
   * photos, after cut()) and when its size differs from the main target.
   */
  color:import('three').Texture|null;
  /** The prepass depth, else the main pass depth (same size as the main target). */
  depth:import('three').DepthTexture|null;
  width:number;
  height:number;
}
/** The installed pipeline (LensPass.pipeline). */
export interface LensPipeline {
  readonly shadows:SunShadows|null;readonly vis:VisBuffer|null;readonly sky:SkyLUT|null;
  readonly sun:DirectionalLight|null;readonly indirect:IndirectLight|null;readonly skyPass:boolean;
  readonly ssr:SSR|null;readonly taau:TAAU|null;
}
/**
 * Pass names of the last frame in draw order (LensPass.passOrder): 'sky.update', 'prepass', 'pyramid',
 * 'shadows', 'vis', 'ssr', 'sky', 'main', 'taau', 'glow', 'output'.
 */
export type LensPassStep='sky.update'|'prepass'|'pyramid'|'shadows'|'vis'|'ssr'|'sky'|'main'|'taau'|'glow'|'output';

/** Objects on this camera layer draw after a copy of the scene depth (see LensPass.softUniforms). */
export const SOFT_LAYER:30;

export interface LensOutput {
  /** GLSL defining vec4 saltOutput(vec3 linear), including final tone mapping and output conversion. */
  readonly glsl:string;
  readonly uniforms?:Record<string,{value:unknown}>;
  /** Route offscreen and draw(false) through the standard SDR shader, draw(true) through the custom shader. */
  readonly usesSDRShader?:boolean;
  /** An active or ready extended presenter also precompiles its screen transform. */
  readonly active?:boolean;
  readonly reason?:string;
  /** Called synchronously for screen output only. Invoke draw to run the final shader. */
  present?(renderer:WebGLRenderer,draw:(extended?:boolean)=>void,hdr:boolean,stage?:LensStage):void;
}

export interface LensAtmosphere {
  readonly shader:string;
  readonly uniforms:Record<string,{value:unknown}>;
  readonly defines:Record<string,number|string|boolean>;
  readonly active:boolean;
}

export interface LensDroplets {
  /** vec4 saltDroplets(vec2 screenUV) returns UV displacement, gain and additive light. */
  readonly glsl:string;
  readonly uniforms:Record<string,{value:unknown}>;
}

export interface LensOptions {
  atmosphere?:LensAtmosphere|null;
  /** Borrowed screen-space droplet layer. Updated and released by the caller. */
  droplets?:LensDroplets|null;
  /** Fraction of the main target's width and height used for the atmosphere. */
  scale?:number;
  hdr?:boolean;
  packed?:boolean;
  /** Pass null to omit the highlights target. A zero value suspends bloom. */
  bloom?:number|null;
  threshold?:number;
  /** Focal plane distance in world units along the camera axis. */
  focus?:number;
  /** Blur radius at infinity in render pixels. Zero closes the aperture. */
  aperture?:number;
  /** Fraction of the last camera movement integrated over the frame, clamped to 0..2. */
  shutter?:number;
  maxBlur?:number;
  maxMotion?:number;
  /** Optional half-size aperture and shutter integration. Requires HDR, defaults to 1. */
  blurScale?:1|0.5;
  /** With blurScale .5, use a second small target to reduce bandwidth for wide kernels. */
  blurPrefilter?:boolean;
  /** Use full-size shutter sampling when the aperture is closed, even with blurScale .5. */
  nativeShutter?:boolean;
  /** Integer from 1 through 40. */
  taps?:number;
  exposure?:number;
  contrast?:number;
  saturation?:number;
  warmth?:number;
  vignette?:number;
  temporal?:boolean|TemporalOptions;
  autoExposure?:boolean|ExposureOptions;
  /** RCAS sharpening at display resolution, 0 to 1. */
  sharpness?:number;
  /** One-step interleaved gradient noise after tone mapping on 8-bit output. Default true. */
  dither?:boolean;
  /** Inverse radial coefficient, -.3 to .5. Positive produces barrel distortion. */
  distortion?:number;
  reducedMotion?:boolean;
  output?:LensOutput|null;
}

export interface LensStage {
  readonly renderer:WebGLRenderer;
  readonly scene:Scene;
  /** A conventional perspective projection with finite near and far planes. */
  readonly camera:Camera;
  readonly dimensions:Readonly<{x:number;y:number}>;
  /** Size of the final image. Without it the image has the size of dimensions. */
  readonly output?:Readonly<{x:number;y:number}>;
  /** Elapsed seconds. */
  readonly time?:number;
  /** Optional boundary before submitting an external presentation. */
  endGpu?():void;
  /** Pass timing of a Stage. The lens marks 'scene', 'ao' and 'post' and restores the segment it found. */
  passMark?(name:PassName):PassName;
}

/** What a function overlay receives. The lens reuses one object for every draw; do not keep it. */
export interface LensOverlayView {
  readonly renderer:WebGLRenderer;
  /** The overlay camera, else the view camera: the stage camera live, the jittered photo camera in a photo. */
  readonly camera:Camera;
  /** The bound output: null for the screen, the linear photo target in a photo. */
  readonly target:WebGLRenderTarget|null;
  /** True on the screen: Three applies renderer tone mapping and the output color space there. */
  readonly screen:boolean;
  /** Elapsed seconds of the stage or photo. */
  readonly time:number;
}
/** Draws onto view.target without clearing it. The lens rebinds its output after the call. */
export type LensOverlayDraw=(view:LensOverlayView)=>void;
export interface LensOverlayOptions {
  /** Compile what the draw function uses for view.target. lens.warmup() calls it once per output target. */
  warmup?:((view:LensOverlayView)=>void|Promise<unknown>)|null;
}
/** Handle of lens.addOverlay(). */
export interface LensOverlay {
  readonly scene:Object3D|null;
  readonly camera:Camera|null;
  /** False after remove() or lens.dispose(). */
  readonly active:boolean;
  /** Take the overlay out. False when it was already removed. */
  remove():boolean;
}
export interface LensWarmupOptions {
  /**
   * Also compile what a photo draws into its linear render target: the standard final pass and the
   * overlays. Without it the first rig.photo() links them. Default false.
   */
  offscreen?:boolean;
  /**
   * Also compile the prepass variants and the invariant main programs of the scene (when a prepass is on).
   * Default true; Stage.warmManifest and rig.warmup pass false because they compile them in their own step.
   */
  prepass?:boolean;
}

/** Live settings: assignments are validated and throw RangeError or TypeError. */
export interface LensAmbientOcclusion {
  enabled:boolean;
  /** World-space sampling radius, above 0. Default .6. */
  radius:number;
  /** 0 to 8. Default 1. */
  intensity:number;
  /** Cosine ignored near flat ground, 0 to .9. Default .08. */
  bias:number;
  /** Luminance-protected multi-bounce AO (Jimenez polynomial). Default false. */
  protect:boolean;
}

export interface LensContactShadows {
  enabled:boolean;
  /** Darkening of a full hit, 0 to 1. Default .7. */
  strength:number;
  /** World-space ray length towards the sun, above 0. Default .3. */
  length:number;
}

export interface LensHeightFog {
  enabled:boolean;
  /** Extinction per world unit at height base, 0 to 1000. */
  density:number;
  /** Exponential decay per world unit of height, 0 to 1000. */
  falloff:number;
  /** Height where density applies. */
  base:number;
  /** Linear fog color. Assignment copies into this instance. */
  color:Color;
  /**
   * Fraction of sunColor (radiance: sun color times intensity) seen in the fog when looking at the sun,
   * 0 to 64. Default .15: with a sun of intensity 3 the fog towards the sun is about 1.7 times as bright.
   */
  sunGlow:number;
  /** Upper bound of the fog opacity, 0 to 1. Also limits the sky. */
  maxOpacity:number;
}

export interface LensFilmEffect {
  enabled:boolean;
  amount:number;
}

export interface LensDepthOfField {
  enabled:boolean;
  /** Relative aperture N of the thin lens, .5 to 64. Default 2.8. */
  fStop:number;
  /** Focus on this object or point; null uses focus. */
  target:Object3D|Readonly<{x:number;y:number;z:number}>|null;
}

/** sRGB hexadecimal number, a linear Color or linear [r, g, b]. */
export type LensColor=number|Color|readonly [number,number,number];

export interface LensWorldGrade {
  center:Vector3|readonly [number,number,number];
  /** Radius in world units, above 0. */
  radius:number;
  /** Width of the soft edge inside the radius. Default radius * .25. */
  feather?:number;
  /** Multiplier. Default white. */
  tint?:LensColor;
  /** Stops, -16 to 16. Default 0. */
  exposure?:number;
  /** 0 to 4. Default 1. */
  saturation?:number;
  /** .05 to 4. Default 1. */
  contrast?:number;
  /** -1 (cool) to 1 (warm). Default 0. */
  warmth?:number;
}

export interface LensWorldGradeState {
  readonly center:readonly [number,number,number];
  readonly radius:number;
  readonly feather:number;
  /** sRGB hexadecimal value of the tint. */
  readonly tint:number;
  readonly exposure:number;
  readonly saturation:number;
  readonly contrast:number;
  readonly warmth:number;
}

export interface LensSoftUniforms {
  readonly saltSoftDepth:{value:DepthTexture};
  /** Camera near and far. */
  readonly saltSoftClip:{value:Vector2};
  /** One over the render size. */
  readonly saltSoftPixel:{value:Vector2};
}

export interface LensExposure {
  /** Manual exposure times 2**ev. Renderer toneMappingExposure is separate. */
  gain:number;
  ev:number;
  targetEV:number;
}

/** Optional WebGL 2 post-processing chain, owned and disposed by its caller. */
export class LensPass {
  constructor(renderer:WebGLRenderer,options?:LensOptions);
  readonly hdr:boolean;
  readonly packed:boolean;
  readonly scale:number;
  readonly air:LensAtmosphere|null;
  readonly droplets:LensDroplets|null;
  readonly main:WebGLRenderTarget;
  readonly veil?:WebGLRenderTarget;
  readonly halo?:WebGLRenderTarget;
  readonly blurScale:1|0.5;
  readonly blurPrefilter:boolean;
  readonly nativeShutter:boolean;
  readonly blur?:WebGLRenderTarget;
  final:ShaderMaterial;
  readonly output:LensOutput|null;
  readonly temporal:TemporalResolve|null;
  readonly autoExposure:ExposureMeter|null;
  /** Shift of this frame in render pixels, for effects that read the depth. Zero unless a still image settles. */
  readonly jitter:Vector2;
  /** The StillImage of this pass, or null. It attaches itself. */
  readonly still:StillImage|null;
  /** Estimated image storage. Excludes GPU alignment, driver and scene allocations. */
  readonly bytes:number;
  readonly history:boolean;
  readonly eye:Vector3;
  /** Contrast, saturation, warmth and vignette. */
  readonly grade:Vector4;
  bloom:number;
  /** Brightness where bloom starts. */
  threshold:number;
  focus:number;
  aperture:number;
  shutter:number;
  exposure:number;
  sharpness:number;
  /** Set sharpness, 0 to 1. */
  setSharpen(amount:number):this;
  /** Sharpening that a render mode adds for an enlarged image, 0 to 1. The larger of this and sharpness is used. */
  autoSharpness:number;
  /** True when the pass can enlarge a smaller scene to the size of the canvas. */
  readonly enlarges:boolean;
  distortion:number;
  reducedMotion:boolean;
  /**
   * Draw the final pass on the canvas with a program that holds only the features in use. Off by default.
   * The picture is the same and integrated GPUs save time. These programs compile in the background; the
   * full program draws until one is ready and in the frame a feature is switched on. It stays in use for
   * photos, droplets, a custom output, shader code that the engine did not write and in browsers without
   * KHR_parallel_shader_compile.
   */
  trimFinal:boolean;
  /** True when the last frame drew with a trimmed final program. */
  readonly trimmed:boolean;
  /** Dither 8-bit and screen output by one step after tone mapping. */
  dither:boolean;
  /** Half-size ambient occlusion, applied before glow. Needs aoSupported. */
  readonly ao:LensAmbientOcclusion;
  /**
   * Short rays towards sunDirection through the depth buffer, applied on sun-facing pixels.
   * A post effect: it also darkens pixels that the shadow map already shades.
   */
  readonly contactShadows:LensContactShadows;
  /** Render-mode amount of ao and contactShadows, 0 to 1. Zero skips their passes. */
  aoFade:number;
  /** False without float render targets: ao and contactShadows then have no effect. */
  readonly aoSupported:boolean;
  /** World direction towards the sun, for contact shadows and height fog. */
  readonly sunDirection:Vector3;
  /** Linear sun light for the height fog glow. */
  readonly sunColor:Color;
  /** Exponential height fog, integrated in the final pass. */
  readonly heightFog:LensHeightFog;
  /** Red film glow from the bloom highlights. Needs a numeric bloom option. */
  readonly halation:LensFilmEffect;
  /** Luminance-weighted film grain on the output, new each frame. */
  readonly grain:LensFilmEffect;
  /** Thin-lens front end of aperture and focus. While enabled it drives the blur radius. */
  readonly dof:LensDepthOfField;
  /** Bar height per side and fade alpha of the last frame. */
  readonly curtain:Readonly<{bars:number;fade:number}>;
  /** First read enables the late SOFT_LAYER pass. Spread into the uniforms of soft particles. */
  readonly softUniforms:LensSoftUniforms;
  /** Grade one of four world spheres (index 0 to 3), or clear it with null. */
  worldGrade(index:number,spec:LensWorldGrade|null):this;
  worldGradeAt(index:number):LensWorldGradeState|null;
  /** 0 removes the bars; below .5 is the bar height per side; 1 to 16 is the picture aspect. Screen output only. */
  letterbox(aspectOrHeight:number,seconds?:number):this;
  /** Fade screen output towards color, alpha 0 to 1, over seconds of stage time. */
  fade(alpha:number,seconds?:number,color?:LensColor):this;
  /** Convert a pointer position to undistorted NDC before raycasting. */
  sourceNDC(ndc:Readonly<{x:number;y:number}>,out?:Vector2):Vector2;
  focusAt(camera:PerspectiveCamera,position:Readonly<{x:number;y:number;z:number}>):this;
  /** Snap the next settle() call directly to the current target values (also invoked by cut()). */
  snap():this;
  /**
   * Exponentially adapt bloom, exposure, threshold, sharpness and grade toward the caller's target.
   * Callers MUST write absolute values to those fields every frame before calling settle(dt).
   */
  settle(dt:number,options?:{rate?:number}):this;
  /** Invalidate shutter, scene history and exposure before the next render; also prepass.cut() (no velocity across a cut). */
  cut():this;
  resize(width:number,height:number):void;
  /**
   * Subrect resolution (photoreal30): the targets stay allocated and a frame renders into their lower
   * left view corner, so a scale step costs no allocation and no compile. Toggling recompiles the
   * passes once (SALT_VIEW define): do it before warmup. Works with SoftGlow (its extract reads the active corner with SV_CLAMP). Throws with temporal motion slots.
   * stage.setSubrect() calls it; a Stage then sizes the view itself.
   */
  setSubrect(on:boolean):this;
  readonly subrect:boolean;
  /** Render the next frames into the lower left width x height texels. Below the allocated size it needs setSubrect(true). */
  setView(width:number,height:number):this;
  /** Active view in texels: the allocated size unless subrect resolution shrinks it. */
  readonly view:Vector2;
  /**
   * Depth, normal and velocity prepass sharing the main depth texture, plus the depth pyramid (hdr only).
   * The main pass then draws every prepassed opaque material with EQUAL and no depth writes. Turn it on
   * before warmup, which compiles its programs.
   */
  setPrepass(on:boolean):this;
  /** The prepass while setPrepass(true), else null. */
  readonly prepass:Prepass|null;
  /** The shared half-resolution depth pyramid (RG16F, depth bounds only) while setPrepass(true) on an hdr lens, else null. */
  readonly pyramid:DepthPyramid|null;
  /**
   * Demand flag of the pyramid. render() rebuilds it after the opaque passes only while this is true, so it
   * costs nothing without a consumer (M1). Default false; pyramid.update(camera) stays callable by hand.
   */
  pyramidActive:boolean;
  /**
   * Photographic output after construction (M2): switches the final pass to output in place and adds
   * the linear photoFinal. LensGlare and ShadowToe patches stay; attach SoftGlow after it. Only an
   * output without usesSDRShader or present, once per lens. Recompiles once.
   */
  setOutput(output:LensOutput):this;
  /** The linear photo pass of a photographic output, else null. */
  readonly photoFinal:ShaderMaterial|null;
  /** The SkyLUT of the aerial perspective, or null. */
  readonly sky:SkyLUT|null;
  /**
   * RGB aerial perspective of a SkyLUT in the final pass and the glow extract (the uniforms water and
   * planar mirrors read), for opaque pixels; null removes it. One texture unit in the final pass.
   */
  setSky(sky:SkyLUT|null):this;
  /** The M2 pipeline of setPipeline(), or null. */
  readonly pipeline:LensPipeline|null;
  /**
   * The opaque HDR snapshot of this frame (M3), one reused object: color is the TAAU snapshot (internal size,
   * written before the first transparent draw) or null without TAAU; depth is the prepass or main depth.
   * Water refraction and the TAAU reactive mask share it, so there is one copy pass.
   */
  readonly opaqueSnapshot:LensOpaqueSnapshot;
  /**
   * M2 frame order (photoreal30): sky.update, prepass, pyramid, shadows.update, vis.render, sky pass,
   * main pass (EQUAL + indirect + vis), aerial and SoftGlow, photographic output. The sky pass draws
   * before the main pass where the prepass left the far plane, so transparent surfaces blend over it.
   * Hooked materials stop reading the visibility buffer after the main pass and inside every capture
   * scope (planar mirrors, water, cube probes); prepassed materials return to LEQUAL there.
   * passMs gains sky, prepass, vis and shadows. null removes the pipeline.
   */
  setPipeline(options:LensPipelineOptions|null):this;
  /** The passes of the last frame in draw order. */
  readonly passOrder:LensPassStep[];
  /**
   * Prepare configured fullscreen shaders and the overlays at the current output target without drawing
   * a frame. offscreen: true adds the variants a photo uses.
   */
  warmup(stage:Pick<LensStage,'renderer'|'camera'|'time'>,options?:LensWarmupOptions):Promise<void>;
  /**
   * Draw a scene after the final pass, after tone mapping and upscaling, on the active output: the screen
   * live, the linear photo target in rig.photo() (there the photo tone curve follows, so materials with
   * toneMapped: true match the screen best). It clears nothing: overlay objects depth-test only against
   * each other. camera null draws with the view camera. lens.warmup() compiles the scene.
   */
  addOverlay(scene:Object3D,camera?:Camera|null):LensOverlay;
  /** The same for a function that draws by itself. options.warmup lets lens.warmup() compile what it draws. */
  addOverlay(draw:LensOverlayDraw,camera?:Camera|null,options?:LensOverlayOptions):LensOverlay;
  /** Number of overlays added and not removed. */
  readonly overlayCount:number;
  /** False skips every overlay, live and in photos. Default true. */
  overlaysVisible:boolean;
  /**
   * Draw the overlays onto the current render target. render() calls it after its final pass; a Stage
   * drawing without the lens (eco mode) may call it after its scene. Marks 'post'. Returns the number drawn.
   */
  renderOverlays(stage:Pick<LensStage,'renderer'|'camera'|'time'|'passMark'>):number;
  render(stage:LensStage):void;
  readExposure(renderer:WebGLRenderer):Promise<LensExposure>;
  /** True after dispose(). */
  readonly disposed?:boolean;
  /** Frees every target and program. A second call does nothing. */
  dispose():void;
}
