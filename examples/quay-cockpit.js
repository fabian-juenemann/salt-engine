// The harbour uses live navigation, road signals and two known covered zones.
import {buildCockpit as build} from '../engine/drive-interior.js';
export {cockpitPane} from '../engine/drive-interior.js';
export function buildCockpit(options){return build({quay:true,...options})}
