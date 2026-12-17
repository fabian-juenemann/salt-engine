export type ExperienceId='shoal'|'cosmos'|'foley'|'world'|'flight'|'rally'|'formula'|'pool'|'actor'|'craft'|'quay'|'portal'|'studio'|'wall'|'nature'|'fx'|'portrait'|'winter'|'gale'|'runoff'|'cine'|'library'|'scan'|'plate'|'models'|'sound'|'fallback'|'orbit';
export type ExperienceOptions={base?:string | URL;params?:Record<string,string | number | boolean>};
export const experienceIds:readonly ExperienceId[];
/** Absolute HTTP(S) URL. In Node pass an absolute base with the lab directory. */
export function experienceURL(id:ExperienceId,options?:ExperienceOptions):string;
