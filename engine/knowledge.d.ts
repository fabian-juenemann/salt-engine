export interface Tip {
  id:string;title:string;tags:string[];modules:string[];
  when:string;do:string;code:string;tradeoff:string;verify:string;
}
export interface ModuleGuide {
  key:string;summary:string;path:string;tags:string[];exports:string[];types:string[];
  docs:string[];declaration:string;example:string;runtime:'node'|'browser';
}
export type TipPreview=Pick<Tip,'id'|'title'|'modules'> & {score?:number};
export type ModulePreview=Pick<ModuleGuide,'key'|'summary'|'runtime'> & {score?:number};
export interface GuideOptions {
  kind?:'all'|'modules'|'tips';group?:string;within?:string;offset?:number;limit?:number;full?:boolean;
}
export interface GuideSuggestion {
  id:string;label:string;kind:'module'|'symbol'|'tip';
}
export interface GuideSearchResult {
  total:number;offset:number;next:number|null;
  hits:(Tip|ModuleGuide|TipPreview|ModulePreview)[];
  weak?:(Tip|ModuleGuide|TipPreview|ModulePreview)[];
  matched?:string[];
  ignored?:string[];
  unknown?:string[];
  reason?:'unknown'|'weak'|'partial';
  note?:string;
}
export interface Knowledge {
  search(query?:string, options?:GuideOptions):GuideSearchResult;
  suggest(id:string, limit?:number):GuideSuggestion[];
  overview():{package:string;version:string;modules:number;tips:number;groups:Record<string,number>;coverage:number;withoutTips:string[]};
  tip(id:string):Tip|undefined;
  module(key:string):ModuleGuide|undefined;
  inspect(id:string):Tip|(ModuleGuide & {tips:TipPreview[]})|null;
}
export function editDistance(a:string, b:string):number;
export function indexKnowledge(reference:{package:string;packageVersion:string;modules:ModuleGuide[]},tips:Tip[]):Knowledge;
