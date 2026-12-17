import {CanvasTexture,LinearFilter,SRGBColorSpace} from 'three';

// The broad profile is useful for atmospheric haze. The disc has a flatter
// core with a sharper lip for out-of-focus emitters.
const haze=[[0,1],[.48,.58],[.8,.13],[1,0]];
const blur=[[0,.64],[.58,.59],[.79,.57],[.88,.28],[1,0]];

export function bokehPlate(paint,{height=256,aspect=3,reflect,canvas,name='Salt bokeh'}={}){
  const width=Math.round(aspect*height);
  if(!Number.isInteger(height)||height<1||height>2048||!Number.isFinite(aspect)||
     width<1||width>4096||width*height>4194304)throw RangeError('Invalid plate dimensions');
  if(typeof paint!=='function'||reflect!=null&&typeof reflect!=='function')
    throw TypeError('Expected a plate painter and an optional reflection function');
  const sheet=canvas??globalThis.document?.createElement('canvas')??
    (typeof OffscreenCanvas==='function'?new OffscreenCanvas(width,height):null);
  if(!sheet?.getContext)throw TypeError('A dedicated canvas is required');
  sheet.width=width;sheet.height=height;
  const c=sheet.getContext('2d',{alpha:false});
  if(!c)throw Error('Missing 2D context');
  aspect=width/height;
  function soft(x,y,w,h,rgb,gain=1,disc=false){
    if(!(w>0&&h>0&&gain>=0&&Number.isFinite(x+y+w+h+gain))||rgb?.length!==3||
       ![...rgb].every(x=>Number.isFinite(x)&&x>=0&&x<=255))throw RangeError('Invalid plate glow');
    if(!gain)return;
    const tone=rgb.join(',');
    c.save();
    try{
      c.translate(x,y);c.scale(w,h);
      const gradient=c.createRadialGradient(0,0,0,0,0,1);
      for(const [t,a] of disc?blur:haze)gradient.addColorStop(t,'rgba('+tone+','+a+')');
      c.globalAlpha=Math.min(gain,1);c.fillStyle=gradient;
      c.fillRect(-1,-1,2,2)
    }finally{c.restore()}
  }
  function lamp(x,y,r,rgb,gain=1){
    const ratio=1-.12*Math.min(1,Math.abs(x-aspect*.5));
    const previous=c.globalCompositeOperation;
    c.globalCompositeOperation='lighter';
    try{
      soft(x,y,r*3.1,r*3.3,rgb,gain*.16);
      soft(x,y,r*ratio,r,rgb,gain,true);
      const reflected=reflect?.(x,y,r);
      if(reflected!=null)soft(x,reflected,r*.67,.21,rgb,gain*.092)
    }finally{c.globalCompositeOperation=previous}
  }
  c.save();
  try{
    c.scale(height,height);
    if(paint({context:c,aspect,soft,lamp})?.then)throw TypeError('Expected a synchronous plate painter')
  }finally{c.restore()}
  const texture=new CanvasTexture(sheet);
  texture.colorSpace=SRGBColorSpace;
  texture.generateMipmaps=false;texture.minFilter=LinearFilter;
  texture.name=name;
  return texture
}
