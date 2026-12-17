type Scalar = string | number | boolean | null;
type Data = Record<string, unknown>;
type MaybePromise<T> = T | PromiseLike<T>;

/** JSON Schema 2020-12 subset for locally registered tool schemas. */
export interface McpSchema {
  readonly $schema?: 'https://json-schema.org/draft/2020-12/schema';
  readonly $comment?: string;
  readonly type?: 'object' | 'array' | 'integer' | 'number' | 'boolean' | 'string' | 'null';
  readonly title?: string;
  readonly description?: string;
  readonly default?: unknown;
  readonly examples?: readonly unknown[];
  readonly deprecated?: boolean;
  readonly readOnly?: boolean;
  readonly writeOnly?: boolean;
  readonly const?: Scalar;
  readonly enum?: readonly Scalar[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly exclusiveMaximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly items?: boolean | McpSchema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly properties?: Readonly<Record<string, boolean | McpSchema>>;
  readonly additionalProperties?: boolean | McpSchema;
  readonly required?: readonly string[];
  readonly minProperties?: number;
  readonly maxProperties?: number;
}
export interface McpCallContext {
  /** Stop work and release local resources when aborted. */
  readonly signal: AbortSignal;
}
export type McpContent = (
  | {type:'text'; text:string}
  | {type:'image' | 'audio'; mimeType:string; data:string}
  | {type:'resource_link'; uri:string; name:string; mimeType?:string; description?:string}
  | {type:'resource'; resource:{uri:string; mimeType?:string} & ({text:string} | {blob:string})}
) & {annotations?:Data; _meta?:Data};
export interface McpToolResult {
  /** JSON text is supplied automatically if structuredContent has no accompanying text. */
  content?: readonly McpContent[];
  /** A plain object interoperates with both generations of clients. */
  structuredContent?: unknown;
  isError?: boolean;
  _meta?: Data;
}
export interface McpTool {
  name:string;
  title?:string;
  description:string;
  inputSchema:McpSchema & {type:'object'};
  outputSchema?:McpSchema & {type:'object'};
  annotations?:{
    title?:string;
    readOnlyHint?:boolean;
    destructiveHint?:boolean;
    idempotentHint?:boolean;
    openWorldHint?:boolean;
  };
  run(args:Data,context:McpCallContext):MaybePromise<McpToolResult>;
}
export interface McpResource {
  uri:string;
  name:string;
  title?:string;
  description?:string;
  mimeType?:string;
  read(context:McpCallContext):MaybePromise<string | Uint8Array>;
}

/** Structural stream types keep the engine declarations independent of @types/node. */
interface Input extends AsyncIterable<string | Uint8Array> {
  readonly destroyed?:boolean;
  readonly readableEnded?:boolean;
  destroy():unknown;
}
interface Output {
  readonly destroyed?:boolean;
  readonly writableEnded?:boolean;
  write(chunk:string,callback:(error?:Error | null)=>void):boolean;
  on(event:'error',listener:(error:Error)=>void):unknown;
  once(event:'close' | 'finish',listener:()=>void):unknown;
  off(event:'error',listener:(error:Error)=>void):unknown;
  off(event:'close' | 'finish',listener:()=>void):unknown;
  destroy():unknown;
}
export interface McpServerOptions {
  name:string;
  version:string;
  instructions?:string;
  tools:readonly McpTool[];
  resources?:readonly McpResource[];
  /** Defaults to process.stdin. Exclusive use for the lifetime of the server. */
  input?:Input;
  /** Defaults to process.stdout. Write diagnostics only to stderr. */
  output?:Output;
  signal?:AbortSignal;
  /** Includes time waiting for earlier handlers. Default 90000. */
  timeoutMs?:number;
  /** Default 2 MiB per newline-delimited message. */
  maxInputBytes?:number;
  /** Default 12 MiB, including JSON and base64. */
  maxOutputBytes?:number;
  /** Maximum accepted calls including the active call. Default 8. */
  maxPending?:number;
  /** Maximum time for one output write. Default 15000. */
  writeTimeoutMs?:number;
  /** Maximum drain time after EOF. Default 750. */
  shutdownMs?:number;
}
/** Node only. Resolves at EOF, a closed pipe or caller abort. */
export function serveMcp(options:McpServerOptions):Promise<void>;
