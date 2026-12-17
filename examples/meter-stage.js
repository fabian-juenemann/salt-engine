import {Stage as Core} from '../engine/runtime.js';
import {meterStage} from '../engine/meter-stage.js';
export * from '../engine/runtime.js';
export {browserSettled as settled} from '../engine/browser-link.js';

// Resolve the panel when each scene mounts, even if its bundle loaded first.
export const Stage=meterStage(Core,{uncapped:true,get meter(){return globalThis.__engineMeter}});
