import type {Line,Mesh,BufferGeometry,ShaderMaterial} from 'three';

export interface SteadyPointOptions {
  /**
   * Standard deviation of the bright core as a part of the sprite's radius: 1 / sqrt(2 * k) for exp(-k * r * r),
   * 0.849 / sqrt(k) for exp2(-k * r * r). Where the points of a layer differ, the text of a GLSL float. It is read after main() of
   * the vertex shader and may use its varyings and uniforms. 1 leaves a point from 1.2 pixels on alone. Defaults to 0.3.
   */
  core?:number|string;
}
/**
 * Change the shaders of a point material so that small sprites keep their light under subpixel motion. Expects additive or normal
 * blending, one colour output and any `discard` inside main(). With normal blending it must be transparent.
 * Call it before the first draw. Returns the same material, with a `uniforms` object of its own that holds the same values.
 */
export function steadyPoints<M extends ShaderMaterial>(material:M,options?:SteadyPointOptions):M;
export interface EvenPointOptions {
  /** Name of the float or vec3 varying that multiplies the whole light of a point. The vertex shader must declare it. */
  light:string;
  /**
   * Standard deviation of the whole light as a part of the sprite's radius. For light that is not one Gaussian, several as
   * [share, core] with shares that add up to 1. Where the points of a layer differ, the text of a GLSL value
   * `vec4(share, core, share, core)`. It is read after main() and may use its varyings and uniforms. Defaults to 0.3.
   */
  core?:number|string|readonly (readonly [share:number,core:number])[];
  /**
   * Size of a sprite in pixels below which it is drawn at this size with the same light. A larger one gives softer and calmer
   * points with a lower peak. Defaults to 0, the smallest width that can be sampled.
   */
  least?:number;
}
/**
 * Keep the light of small points constant with the vertex shader alone. The fragment shader and the values between both stay, so
 * it suits layers with many points. Expects additive blending. Call it before the first draw. Returns the same material, with a
 * `uniforms` object of its own that holds the same values.
 */
export function evenPoints<M extends ShaderMaterial>(material:M,options:EvenPointOptions):M;
/** 1 while a shifted frame of a StillImage is drawn, else 0. StillImage sets it, and the materials of this module read it. */
export const settling:{value:number};
/** The core a material was made steady or even with, 0 if each point has its own, or null. */
export function steadyCore(material:ShaderMaterial):number|null;

export interface SteadyLineOptions {
  /** Width in pixels of the target. Below 1 the line is one pixel wide and fainter. Defaults to 1. */
  width?:number;
}
/**
 * A mesh that draws a Line, LineLoop or LineSegments as a smooth band. It takes over the material, a transparent ShaderMaterial
 * with straight alpha and additive or normal blending whose vertex shader reads the place from `position`
 * itself and not through an include. Lines that share a material share its width. The callbacks of the line and its present drawRange are carried over.
 * The caller disposes the new geometry and the material.
 */
export function steadyLine<M extends ShaderMaterial>(line:Line<BufferGeometry,M>,options?:SteadyLineOptions):Mesh<BufferGeometry,M>;
