import {bindFlightControls as bind} from '../engine/flight-controls.js';

export const keyLabel=code=>code==='Space'?'Leertaste':code.replace(/^(Key|Digit)/,'');

export function bindFlightControls({stage,camera,keys,action,modal,signal}){
  const doc=stage.canvas.ownerDocument;
  return bind(stage.canvas,{camera,keys,action,modal,signal,keyboard:doc.defaultView,
    request:()=>stage.request(),stick:doc.getElementById('stick'),thumb:doc.getElementById('thumb'),
    throttle:doc.getElementById('throttle'),holds:doc.querySelectorAll('[data-hold]')})
}
