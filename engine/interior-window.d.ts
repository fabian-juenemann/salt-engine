import type {
  Color, ColorRepresentation, IUniform, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, Texture, Vector2, Vector4
} from 'three';

export interface InteriorWindowSettings {
  /** Share of lit rooms, 0 to 1. Default 0.6. */
  lightsOn?: number;
  /** 0 cool to 1 warm lamps. Default 0.7. */
  warmth?: number;
  /** 0 day to 1 night: fades the daylight inside the rooms. Default 1. */
  night?: number;
  /** Lamp radiance. Default 1.6. */
  brightness?: number;
  /** Daylight radiance inside the rooms at night = 0. Default 0.25. */
  daylight?: number;
  /** Shares of rooms with curtains, blinds and one piece of furniture, 0 to 1. */
  curtains?: number;
  blinds?: number;
  furniture?: number;
  /** Room depth in cell widths. Default 1. */
  depth?: number;
  /** Integer 0 to 65535. Default 0. */
  seed?: number;
  /** Outer frame and mullion width in cell units. Defaults 0.05 and 0.025. */
  frame?: number;
  mullion?: number;
  /** [columns, rows] of rooms across UV 0..1 (v up). Default [1, 1]. */
  rooms?: [number, number];
  frameColor?: ColorRepresentation;
}

export interface InteriorWindowOptions extends InteriorWindowSettings {
  /** Glass divisions per window [columns, rows], 1 to 16. Default [2, 1]. */
  panes?: [number, number];
  /** Back-wall pictures in a tile grid; costs 1 texture unit (userData.saltUnits.window). */
  atlas?: Texture | null;
  /** [columns, rows] of the atlas. Default [4, 4]. */
  atlasGrid?: [number, number];
}

export interface InteriorWindowUniforms {
  saltWinRooms: IUniform<Vector4>;
  saltWinLight: IUniform<Vector4>;
  saltWinDecor: IUniform<Vector4>;
  saltWinShape: IUniform<Vector4>;
  saltWinFrameColor: IUniform<Color>;
  saltWinAtlas?: IUniform<Texture>;
  saltWinAtlasGrid?: IUniform<Vector2>;
}

/** Live handle. Every property is a uniform: changing it never relinks the program. */
export interface InteriorWindowHandle {
  readonly material: MeshStandardMaterial;
  readonly uniforms: InteriorWindowUniforms;
  readonly id: string;
  lightsOn: number;
  warmth: number;
  night: number;
  brightness: number;
  daylight: number;
  curtains: number;
  blinds: number;
  furniture: number;
  depth: number;
  seed: number;
  frame: number;
  mullion: number;
  rooms: [number, number];
  get frameColor(): Color;
  set frameColor(value: ColorRepresentation);
  /** Change several settings at once; unknown keys throw. */
  set(settings: InteriorWindowSettings): this;
  remove(): boolean;
  toJSON(): InteriorWindowSettings & { kind: 'window'; atlas: boolean };
}

/** Interior mapping on a MeshStandardMaterial or MeshPhysicalMaterial; glass reflections stay Three's own. */
export function applyInteriorWindow(material: MeshStandardMaterial, options?: InteriorWindowOptions): InteriorWindowHandle;

export interface InteriorWindowMaterialOptions extends InteriorWindowOptions {
  /** Build a MeshPhysicalMaterial. Default false. */
  physical?: boolean;
  /** Glass base color. Default 0x07090c. */
  color?: ColorRepresentation;
  roughness?: number;
  envMapIntensity?: number;
}

export function makeInteriorWindowMaterial(options: InteriorWindowMaterialOptions & { physical: true }):
  MeshPhysicalMaterial & { readonly interior: InteriorWindowHandle };
export function makeInteriorWindowMaterial(options?: InteriorWindowMaterialOptions):
  MeshStandardMaterial & { readonly interior: InteriorWindowHandle };

/** A width x height pane in the XY plane facing +Z, tagged userData.saltKind = 'window'. */
export function makeInteriorWindow(options?: InteriorWindowMaterialOptions & { width?: number; height?: number }):
  Mesh<PlaneGeometry, MeshStandardMaterial & { readonly interior: InteriorWindowHandle }>;
