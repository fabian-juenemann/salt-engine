import type {
  ColorRepresentation, Data3DTexture, IUniform, Material, Mesh, Object3D, Vector3, Vector3Like
} from 'three';

type ProbeTriple = readonly [number, number, number];
export interface ProbeLimits {
  /** Maximum texture dimension. The packed depth is six times the grid depth. */
  maxDepth?: number;
  /** Upper bound on the complete SLT1 file, including its 40-byte header. */
  maxBytes?: number;
}
export interface ProbeField {
  readonly texture: Data3DTexture;
  readonly size: Vector3;
  readonly min: Vector3;
  readonly max: Vector3;
  readonly scale: Vector3;
  /** Payload size excluding the file header. */
  readonly bytes: number;
  dispose(): void;
}
/** The texture borrows its pixel data from the supplied SLT1 buffer. */
export function decodeField(data: ArrayBuffer | ArrayBufferView, limits?: ProbeLimits): ProbeField;
export function fetchField(url: RequestInfo | URL, options?: ProbeLimits & { signal?: AbortSignal }): Promise<ProbeField>;
type ProbeSampler = Pick<ProbeField, 'texture' | 'size' | 'min' | 'scale'>;
/** Linear irradiance RGB and sky visibility. Use a normalized world-space normal. */
export function sampleField(field: ProbeSampler, position: Vector3Like, normal: Vector3): Float32Array;
export function sampleField<T extends Float32Array | Float64Array | number[]>(
  field: ProbeSampler, position: Vector3Like, normal: Vector3, out: T
): T;
export const probeGLSL: string;

export interface BakeSourceOptions {
  size?: ProbeTriple;
  min?: ProbeTriple;
  max?: ProbeTriple;
  sun?: ProbeTriple;
  energy?: ProbeTriple;
  sky?: ProbeTriple;
  /** Called for every visible object. Return true only for compatible static meshes. */
  include?: (object: Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean }) => boolean;
  /** The offset points to the first index or vertex of the triangle. */
  albedo?: (mesh: Mesh, material: Material, offset: number, instance: number) => ColorRepresentation | null | undefined;
  limit?: number;
}
/** Serialize a visible proxy scene into the native baker's text input. */
export function bakeSource(root: Object3D, options?: BakeSourceOptions): string;

/** Borrows fields on the same grid. The caller retains disposal responsibility. */
export class ProbeTrack {
  constructor(fields: readonly ProbeField[]);
  readonly fields: readonly ProbeField[];
  readonly min: Vector3;
  readonly size: Vector3;
  readonly scale: Vector3;
  readonly texture: Data3DTexture;
  readonly uniforms: {
    saltField: IUniform<Data3DTexture>;
    saltFieldNext: IUniform<Data3DTexture>;
    saltFieldMix: IUniform<number>;
  };
  readonly index: number;
  /** Clamp a fractional grid index and select the two neighboring volumes for the shader. */
  sample(at: number): this;
}
export {};
