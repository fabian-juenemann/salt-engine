export interface ReservoirOptions {area?:number;capacity?:number;delay?:number;drip?:number}
export class Reservoir {
 constructor(options?:ReservoirOptions);
 readonly area:number;readonly capacity:number;readonly delay:number;readonly drip:number;
 readonly volume:number;readonly tip:number;readonly evaporated:number;readonly input:number;readonly outflow:number;
 readonly fill:number;readonly stored:number;
 reset(volume?:number):this;
 step(dt:number,rain:number,evaporation?:number,additionalVolume?:number):number;
}

export type RunoffRate = number | ArrayLike<number>;
export interface RunoffFieldOptions {
 width:number; height:number; cellSize?:number;
 /** Southwest grid corner [x, z]. Indices grow along positive X and Z. */
 origin?:readonly [number,number];
 terrain?:ArrayLike<number>; diffusion?:number; velocity?:number; damping?:number; maxSteps?:number;
}
export interface RunoffCatchmentOptions {
 bounds:readonly [number,number,number,number]; outlet:readonly [number,number];
 cover?:number; film?:number; delay?:number; drip?:number;
}
export interface RunoffCatchment {
 readonly basin:Reservoir; readonly indices:Uint32Array; readonly weights:Float64Array;
 readonly target:number; readonly last:number;
}
export interface RunoffDrain {readonly index:number; readonly rate:number; readonly lip:number; readonly last:number}
export interface WaterBalance {rainfall:number; added:number; stored:number; reserve:number; evaporated:number; infiltrated:number; drained:number; error:number}
export class RunoffField {
 constructor(options:RunoffFieldOptions);
 readonly width:number;readonly height:number;readonly cellSize:number;readonly area:number;readonly x:number;readonly z:number;
 readonly terrain:Float64Array;readonly depth:Float64Array;
 /** Signed height transferred towards each positive neighbor in the last substep. */
 readonly flowX:Float64Array;readonly flowZ:Float64Array;
 readonly catchments:readonly RunoffCatchment[];readonly drains:readonly RunoffDrain[];
 readonly active:boolean;readonly seconds:number;readonly substeps:number;readonly revision:number;readonly bytes:number;
 readonly rainfall:number;readonly added:number;readonly drained:number;readonly evaporated:number;readonly infiltrated:number;
 /** Fraction of this cell receiving rain after interception, in [0,1]. */
 skyAt(index:number):number;
 index(x:number,z:number):number;
 catchment(options:RunoffCatchmentOptions):RunoffCatchment;
 drain(x:number,z:number,rate:number,lip?:number):RunoffDrain;
 pour(x:number,z:number,volume:number):this;
 invalidate():this;
 balance():WaterBalance;
 reset():this;
 step(dt:number,rain?:RunoffRate,evaporation?:RunoffRate,infiltration?:RunoffRate):number;
}
