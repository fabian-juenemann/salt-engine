import type {MeshStandardMaterial} from 'three';
import type {SurfaceOptions} from './lighting.js';
/** Static material bridge for maps sharing one UV set, repeat and offset. */
export function gltfCoat(src:MeshStandardMaterial,coat?:string):SurfaceOptions;
