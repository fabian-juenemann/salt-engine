import {mountMeter} from '../engine/meter-panel.js';

// Only the local lab opts into tab preferences and the system counter stream.
const params=new URLSearchParams(location.search),mode=params.get('resolution');
globalThis.__engineMeter=mountMeter({
  open:params.has('meter'),remember:true,system:true,
  resolution:mode==='fhd'||mode==='auto'?mode:undefined
});
