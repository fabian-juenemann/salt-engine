export const SALT_TOOLS_SDK: string;
export const SALT_SUBPATHS: ReadonlyArray<{ import: string; kind: string; license: string; summary: string }>;
export const SALT_WORKFLOWS: Readonly<Record<string, { purpose: string; code: string }>>;

export interface SaltTools {
  sdk(): string;
  toolNames(): Promise<string[]>;
  call(toolName: string, args?: Record<string, any>): Promise<any>;
  guide(queryOrOpts?: string | { query?: string; group?: string; within?: string; all?: boolean; limit?: number }): Promise<any>;
  get(idOrSymbol: string): Promise<any>;
  find(queryOrOpts: string | { query: string; limit?: number }): Promise<any>;
  examples(queryOrOpts?: string | { query?: string; key?: string; doc?: number }): Promise<any>;
  subpaths(kind?: string | null): Array<{ import: string; kind: string; license: string; summary: string }>;
  workflows(name?: string | null): Record<string, { purpose: string; code: string }> | { purpose: string; code: string } | null;
  run(workflow: string, opts?: Record<string, any>): Promise<{ ok: boolean; summary: string; metrics?: Record<string, any>; issues?: any[]; artifacts?: string[]; nextAction?: string; data?: any }>;
  sheet(items: Array<string | { path: string; label?: string }>, outPath: string, opts?: { cols?: number; width?: number; height?: number }): Promise<{ file: string; count: number }>;
  checkpoint(name: string, metrics: Record<string, any>): Promise<{ ok: boolean; name: string; file: string }>;
  diff(name: string, current: Record<string, any>): Promise<{ ok: boolean; name: string; changed: Record<string, { before: any; after: any; delta?: number }> }>;
  history(limit?: number): Promise<any[]>;
  budgetForecast(spec: { trees?: number; crowd?: number; actors?: number; mirrors?: number; audioSec?: number; renderMode?: string }): { gpuMsEst: number; vramMiBEst: number; diskMiBEst: number; advice: string[] };
  types(moduleName: string, find?: string): Promise<any>;
  docs(moduleName: string, find?: string): Promise<any>;
  plan(blocks: string[], opts?: { out?: string; all?: boolean }): Promise<{ blocks: Array<{ block: string; best: any; alternatives: string[] }>; wrote?: string }>;
  sceneAssets(filter?: { category?: string; query?: string; gender?: string; age?: string; profession?: string; hasThumb?: boolean; cc0Only?: boolean }): Array<Record<string, any>>;
  getSceneAsset(id: string): Record<string, any> | null;
  assets(queryOrOpts?: string | { query?: string; kind?: 'model' | 'material' | 'sound' | 'scene'; category?: string; gender?: string; age?: string; profession?: string; sort?: string; limit?: number; categories?: boolean }): Promise<any>;
  assetSheet(hitsOrQuery: string | any[], outPath: string, opts?: { kind?: 'model' | 'material' | 'scene'; limit?: number }): Promise<{ file: string; count: number } | null>;
  inspectGlb(modelKey: string): Promise<any>;
  pack(opts?: { out?: string; materials?: string | string[]; models?: string | string[]; sounds?: string | string[]; scenes?: string | string[]; maxSize?: number }): Promise<any>;
  cook(opts: { input: string; output: string; arm?: string | null; kind?: 'color' | 'data'; exactOnly?: boolean; tables?: boolean; fullTrials?: boolean; compression?: 'gzip' | 'raw'; budgetBytes?: number }): Promise<any>;
  sculta(opts: { action?: 'info' | 'list' | 'read' | 'create'; id?: string | null; title?: string | null; script?: string | null; file?: string | null; out?: string | null; dryRun?: boolean }): Promise<any>;
  eleven(endpoint: '/v2/voices' | '/v1/music' | '/v1/text-to-dialogue' | '/v1/sound-generation', body?: Record<string, any>, opts?: { out?: string | null; skipIfExists?: boolean; retries?: number }): Promise<any>;
  init(template?: 'blank' | 'interactive' | 'narrative' | 'minimal', opts?: { mechanic?: string; look?: string; scale?: string; dir?: string; force?: boolean }): Promise<any>;
  build(opts?: { script?: string; cwd?: string }): Promise<{ ok: boolean; stdout: string; ms: number }>;
  size(dir?: string): Promise<{ dir: string; files: number; totalBytes: number; totalMiB: number; byKindMiB: Record<string, number>; largest: Array<{ file: string; miB: number; bytes: number }>; warnings?: string[] }>;
  capture(opts?: { plan?: string; scrub?: string | number[]; looks?: string | string[]; out?: string; dir?: string; sheet?: boolean; compact?: boolean; profile?: boolean; audioReview?: boolean; lightStudy?: boolean; falseColor?: boolean; minFps?: number; annotate?: boolean; grid?: boolean; noAutoStart?: boolean; width?: number; height?: number }): Promise<any>;
  audioPrep(dir?: string, opts?: { normalize?: boolean; trimSilence?: boolean; seamlessLoop?: boolean; inPlace?: boolean; writeDir?: string; duck?: number; targetLufs?: number; out?: string; script?: string; mix?: string }): Promise<any>;
  bake(opts: { mode: 'probes' | 'charts'; input: any; out?: string; options?: Record<string, any> }): Promise<any>;
  browser(action: 'start' | 'eval' | 'wait' | 'shot' | 'scrub' | 'click' | 'key' | 'viewport' | 'reload' | 'status' | 'stop' | 'help', argOrOpts?: string | number | Record<string, any>): Promise<any>;
  verify(opts?: Record<string, any>): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  ablate(opts?: { dir?: string; sampleMs?: number; progress?: number | null }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; nextAction?: string }>;
  sweep(variants: Array<{ label?: string; patch?: Record<string, any>; code?: string }>, opts?: { dir?: string; outSheet?: string; cols?: number }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  playtestBot(steps: Array<Record<string, any>>, opts?: { dir?: string; reloadFirst?: boolean; outSheet?: string | null }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  audioAudit(opts?: { audioDir?: string; plan?: string | null; out?: string; normalize?: boolean; trimSilence?: boolean }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  storySim(inkOrJson: string | Record<string, any>, opts?: { maxPaths?: number; maxSteps?: number; wordsPerMinute?: number; audioKeys?: string[] | null }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; nextAction?: string }>;
  readabilityAudit(opts?: { dir?: string; viewports?: Array<[number, number]> }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; nextAction?: string }>;
  arcStrip(opts?: { dir?: string; steps?: number; outSheet?: string }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  cinemaBoard(shots: Array<Record<string, any>>, opts?: { dir?: string; outSheet?: string; cols?: number }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  truthReport(opts?: { dir?: string; creditsFile?: string; includeBrowser?: boolean }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; nextAction?: string }>;
  crossDeviceMatrix(opts?: { dir?: string; outSheet?: string }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; artifacts?: string[]; nextAction?: string }>;
  navCheck(opts: { spawn?: number[]; goals: any[]; obstacles?: any[]; radius?: number; step?: number; bounds?: number[] }): Promise<{ ok: boolean; summary: string; metrics: Record<string, any>; issues: any[]; nextAction?: string }>;
  camera(action?: 'guide' | 'frame' | 'pair' | 'plan' | 'audit', args?: Record<string, any>): Promise<any>;
  light(intentOrArgs: string | Record<string, any>): Promise<any>;
  motion(query: string, opts?: { rig?: string; limit?: number }): Promise<any>;
  diagnose(reportOrPath: string | Record<string, any>): Promise<any>;
}

export function createSaltTools(options?: { catalogRoot?: string | null; library?: any; cwd?: string; allowExternalPaths?: boolean; signal?: AbortSignal | null }): Promise<Readonly<SaltTools>>;

export function runSaltCode(
  code: string,
  options?: { salt?: SaltTools | null; catalogRoot?: string | null; library?: any; cwd?: string; timeoutMs?: number; maxOutputBytes?: number; allowExternalPaths?: boolean }
): Promise<{ ok: boolean; result: any; truncated?: boolean; logs?: string[]; ms: number }>;

export function createCodeModeMcpTools(options?: { library?: any; catalogRoot?: string | null; cwd?: string }): Array<{
  name: string;
  title: string;
  description: string;
  annotations: Record<string, boolean>;
  inputSchema: Record<string, any>;
  run(input: any): Promise<any>;
}>;

/** Fair FIFO file-based GPU lock with instant dead-PID pruning (ESRCH). */
export function withGpuLock<T>(
  lockDir: string,
  fn: () => Promise<T> | T,
  options?: { timeoutMs?: number; pollMs?: number; signal?: AbortSignal | null }
): Promise<T>;
