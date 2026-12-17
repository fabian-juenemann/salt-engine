export type AssetKind = 'model' | 'material' | 'sound';
export type AssetSort = 'relevance' | 'triangles' | 'bytes' | 'memory' | 'duration';

interface Metadata {
  readonly title?: string;
  readonly category?: string;
  readonly style?: string;
  readonly author?: string;
  readonly authors?: readonly string[];
  readonly license?: string;
  readonly provider?: string;
  readonly tags?: string | readonly string[];
  readonly keywords?: string | readonly string[];
  readonly memory?: number;
}
interface MapInfo {
  readonly bytes?: number;
  readonly width?: number;
  readonly height?: number;
  readonly file?: string;
}
export interface GeometrySummary {
  size: [number, number, number];
  center: [number, number, number];
  minY: number;
  maxY: number;
  pivotAtGround: boolean;
  groundOffsetY: number;
}
export interface AssetModel extends Metadata {
  readonly key: string;
  readonly bytes?: number;
  readonly triangles?: number;
  readonly scientificName?: string;
  readonly file?: string;
  readonly bounds?: readonly [readonly [number, number, number], readonly [number, number, number]];
  readonly parts?: readonly string[];
}
export interface AssetMaterial extends Metadata {
  readonly id: string;
  readonly maps?: Partial<Record<'color' | 'normal' | 'arm', MapInfo>>;
}

export interface AssetSound extends Metadata {
  readonly id: string;
  readonly bytes?: number;
  readonly file?: string;
  readonly rate?: number;
  readonly duration?: number;
  readonly channels?: number;
  readonly loop?: boolean;
}

export interface AssetSearchOptions {
  limit?: number;
  kind?: AssetKind;
  category?: string;
  style?: string;
  sort?: AssetSort;
  maxBytes?: number;
  maxTriangles?: number;
  maxMemory?: number;
  /** Seconds. Specifying this option or loop filters to sounds. */
  maxDuration?: number;
  loop?: boolean;
  /** Drop author, style and license from shortlists. Full data stays in get(). */
  compact?: boolean;
  /** Require every normalized query term to match. */
  strict?: boolean;
}
export interface AssetMatch {
  key: string;
  kind: AssetKind;
  title: string;
  category: string;
  bytes: number | null;
  memory?: number;
  triangles?: number;
  duration?: number;
  loop?: boolean;
  style?: string;
  license?: string;
  author?: string;
  score: number;
}
export interface AssetExplanation {
  hits: AssetMatch[];
  /** Concepts matched and missing for the first hit. */
  matched: string[];
  ignored: string[];
  reason?: 'invalid' | 'filtered' | 'unknown' | 'partial';
}
export interface AssetCategoryCount {
  category: string;
  count: number;
}
export interface AssetSearchStats {
  total: number;
  models: number;
  materials: number;
  sounds: number;
  terms: number;
  postings: number;
  bytes: number;
}
export interface AssetIndex<M extends AssetModel = AssetModel, T extends AssetMaterial = AssetMaterial, S extends AssetSound = AssetSound> {
  search(query: string, options?: AssetSearchOptions): AssetMatch[];
  explain(query: string, options?: AssetSearchOptions): AssetExplanation;
  categories(kind?: AssetKind): Partial<Record<'models' | 'materials' | 'sounds', AssetCategoryCount[]>>;
  get(key: string): (M & { kind: 'model'; geometrySummary?: GeometrySummary }) | (T & { key: string; kind: 'material' }) | (S & { key: string; kind: 'sound' }) | null;
  stats(): AssetSearchStats;
}
export function indexAssets<M extends AssetModel = AssetModel, T extends AssetMaterial = AssetMaterial, S extends AssetSound = never>(
  catalogs?: {
    models?: readonly M[];
    materials?: readonly T[];
    sounds?: readonly S[];
    /** Sample rate for estimating decoded PCM bytes. Defaults to 48000 Hz. */
    rate?: number;
  }
): AssetIndex<M,T,S>;

export {};
