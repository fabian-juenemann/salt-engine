import {ACESFilmicToneMapping,Color} from 'three';
import {clamp} from './math.js';

/**
 * The film curve per channel turns a bright orange into yellow and then white, because the channels saturate one after
 * the other. These curves treat the three channels together. Greys look the same in all of them except neutral.
 *   channel    ACES fit per channel, as three.js draws it (the default of LensPass)
 *   luminance  one gain from the curve at the luminance. Bright saturated light still clips.
 *   hue        the curve at the largest and the smallest channel, the middle one placed in between in proportion
 *   neutral    Khronos PBR Neutral, as three.js draws it
 */
export const TONE_MODES=Object.freeze(['channel','luminance','hue','neutral']);
const TAG='/* salt tone curve */';
const START=`${TAG}
#ifdef TONE_MAPPING
`,END='#define toneMapping saltTone\n';
const number=n=>{const s=String(n);return /[.e]/.test(s)?s:s+'.'};

// Largest and smallest channel through the curve and the middle one in proportion keep the hue: the idea of the DNG
// reference code (RefBaselineRGBTone) and of the DCP profiles, written anew. The film curve is the ACES fit of three.js.
// It passes 1 by up to 1.6 %, so both ends are cut before the middle one is placed.
const film='max(RRTAndODTFit(x),vec3(0.))';
const BODY={
  luminance:`float y=dot(c,vec3(.2126,.7152,.0722));
  vec3 x=vec3(y);
  return clamp(c*(${film}.x/max(y,1e-7)),0.,1.);`,
  hue:`float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b));
  vec3 x=vec3(hi,lo,0.);
  vec2 t=min(${film}.xy,1.);
  return clamp(mix(t.y+(c-lo)*((t.x-t.y)/max(hi-lo,1e-7)),c*(t.x/max(hi,1e-7)),KEEP),0.,1.);`,
  neutral:'return NeutralToneMapping(c);'
};

/** GLSL that replaces the tone mapping of three.js in the shader text after it. Empty for the mode channel. */
export function toneGLSL(mode='hue',keep=0){
  if(!TONE_MODES.includes(mode))throw RangeError('Unknown tone curve '+mode);
  if(!(keep>=0&&keep<=1))throw RangeError('Expected keep from 0 to 1');
  if(mode==='channel')return '';
  // saltOutput() of an HDR output and <tonemapping_fragment> both call toneMapping(), so both follow the macro.
  return `${START}vec3 saltTone(vec3 c){
  c=min(max(c,vec3(0.)),vec3(65504.))${mode==='neutral'?'':'*(toneMappingExposure/.6)'};
  ${BODY[mode].replace('KEEP',number(keep))}
}
${END}#endif
`
}
/**
 * saltTone() of a camera material, or '' without a ToneCurve. Three leaves tone mapping out of a draw into a buffer, so
 * a pass that applies the curve there puts this text after <tonemapping_pars_fragment> and calls saltTone().
 */
export function toneFunction(material){
  const s=material?.fragmentShader??'',at=s.indexOf(START);
  return at<0?'':s.slice(at+START.length,s.indexOf(END,at))
}

const fit=v=>Math.max((v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081),0);
const IN=[[.59719,.35458,.04823],[.076,.90834,.01566],[.0284,.13383,.83777]];
const OUT=[[1.60475,-.53108,-.07367],[-.10208,1.10813,-.00605],[-.00327,-.07276,1.07602]];
const apply=(m,v)=>m.map(r=>r[0]*v[0]+r[1]*v[1]+r[2]*v[2]);
function neutral(v){
  const start=.8-.04,low=Math.min(...v),offset=low<.08?low-6.25*low*low:.04;
  v=v.map(x=>x-offset);
  const peak=Math.max(...v);
  if(peak<start)return v;
  const d=1-start,next=1-d*d/(peak+d-start),g=1-1/(.15*(peak-next)+1);
  return v.map(x=>x*next/peak*(1-g)+next*g)
}
/** The same curves on the CPU: linear Rec. 709 in, linear display light from 0 to 1 out. */
export function toneMap(color,{mode='hue',exposure=1,keep=0}={}){
  if(!TONE_MODES.includes(mode))throw RangeError('Unknown tone curve '+mode);
  const list=color.isColor?color.toArray():Array.from(color),e=mode==='neutral'?exposure:exposure/.6;
  const c=list.map(v=>Math.max(v,0)*e);
  let out;
  if(mode==='channel')out=apply(OUT,apply(IN,c).map(fit));
  else if(mode==='neutral')out=neutral(c);
  else if(mode==='luminance'){
    const y=.2126*c[0]+.7152*c[1]+.0722*c[2],g=fit(y)/Math.max(y,1e-7);
    out=c.map(v=>v*g)
  }else{
    const hi=Math.max(...c),lo=Math.min(...c),a=Math.min(fit(hi),1),b=Math.min(fit(lo),1),slope=(a-b)/Math.max(hi-lo,1e-7),g=a/Math.max(hi,1e-7);
    out=c.map(v=>(b+(v-lo)*slope)*(1-keep)+v*g*keep)
  }
  out=out.map(v=>clamp(v));
  return color.isColor?new Color().fromArray(out):out
}

// Lenses with a ToneCurve. The mode channel leaves no text that a second one could find.
const taken=/* @__PURE__ */new WeakSet();
/** Another tone curve for the final pass of a LensPass. Changing mode or keep compiles the pass again. */
export class ToneCurve{
  constructor(lens,{mode='hue',keep=0}={}){
    if(typeof lens?.final?.fragmentShader!=='string')throw TypeError('Expected a Salt LensPass');
    this._mode=mode;this._keep=keep;this._materials=[];
    const text=toneGLSL(mode,keep);
    const all=[lens.final,lens.standardFinal,lens.photoFinal].filter(Boolean);
    if(taken.has(lens)||all.some(m=>m.fragmentShader.includes(TAG)))throw Error('This lens already has a tone curve');
    this._lens=lens;this._materials=all;this._text='';
    this._write(text);taken.add(lens)
  }
  get mode(){return this._mode}
  set mode(v){if(v!==this._mode){this._write(toneGLSL(v,this._keep));this._mode=v}}
  /** From 0, bright light bleaches as on film, to 1, it keeps its saturation. Mode hue only. */
  get keep(){return this._keep}
  set keep(v){if(v!==this._keep){this._write(toneGLSL(this._mode,v));this._keep=v}}
  /** Adds a camera material that shares the shader text, for example a copy without glare. */
  add(material){
    if(typeof material?.fragmentShader!=='string')throw TypeError('Expected a camera material');
    if(!this._lens||this._materials.includes(material))return this;
    if(!material.fragmentShader.includes(TAG))this._edit(material,'',this._text);
    this._materials.push(material);return this
  }
  _edit(m,from,to){
    const old=m.fragmentShader;
    if(from===to||!old.startsWith(from))return;
    m.fragmentShader=to+old.slice(from.length);m.needsUpdate=true;
    this._lens._edited?.(old,m.fragmentShader)
  }
  _write(text){
    if(!this._lens)throw Error('Tone curve disposed');
    for(const m of this._materials)this._edit(m,this._text,text);
    this._text=text
  }
  /** The curve of the CPU copy, with the exposure of a renderer if one is given. */
  map(color,exposure=1){return toneMap(color,{mode:this._mode,keep:this._keep,exposure})}
  dispose(){if(this._lens){this._write('');this._materials.length=0;taken.delete(this._lens);this._lens=null}}
}
/** True while the renderer draws a curve that the modes above are matched to. */
export const matchesFilm=renderer=>renderer?.toneMapping===ACESFilmicToneMapping;
