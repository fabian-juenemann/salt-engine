export interface ExperienceHit {readonly id:string;readonly title:string;readonly summary:string}
export interface ExperienceRow extends ExperienceHit {readonly example?:string;readonly tags?:readonly string[];readonly modules?:readonly string[]}
export interface ExperienceIndex {
  search(query?:string,options?:{limit?:number;offset?:number}):{total:number;offset:number;next:number|null;hits:ExperienceHit[]};
  get(id:string):ExperienceHit|null;
}
export function indexExperiences(rows:readonly ExperienceRow[]):ExperienceIndex;
