// The final pass of LensPass with only the features a frame uses. Salt's own code.
// The full program holds every feature behind a uniform branch. That needs no
// compile when one is switched on, but integrated GPUs pay for the size of the
// program even while the branches are closed. A trimmed program drops closed
// branches at compile time. It is compiled in the background: until it is ready,
// and whenever a feature is switched on that it lacks, the full program draws.
import {Camera,Mesh,PlaneGeometry,ShaderMaterial} from 'three';
import {compileForTarget} from './context.js';

/** One bit per feature of the final pass. */
export const LENS_USES=Object.freeze({distortion:1,upscale:2,sharpen:4,blur:8,occlusion:16,fog:32,world:64,
  glow:128,halation:256,grain:512,curtain:1024});
/** Every feature: the full program. */
export const ALL_LENS_USES=2047;
/** GLSL prelude. SALT_LENS_USES(bit) is a constant, so a compiler removes what it closes. */
export const USES_GLSL=`
#ifndef SALT_LENS_FEATURES
#define SALT_LENS_FEATURES ${ALL_LENS_USES}
#endif
#define SALT_LENS_USES(bit) ((SALT_LENS_FEATURES&(bit))!=0)
`;

/** Features that the uniform values of a final pass need. The conditions are those of the shader. */
export function usedLensFeatures(p){
  const U=LENS_USES,optics=p.optics.value,film=p.lensFilm.value,curtain=p.lensCurtain.value,shade=p.lensOcclusionMix?.value;
  let uses=0;
  if(optics.x!==0)uses|=U.distortion;
  if(p.enlarged.value>0)uses|=U.upscale;
  if(optics.w>0)uses|=U.sharpen;
  if(p.glass.value.x>0||p.lens.value.y>0)uses|=U.blur;
  if(shade&&shade.x+shade.y>0)uses|=U.occlusion;
  if(p.lensFog.value.x>0)uses|=U.fog;
  if(p.lensWorld.value>0)uses|=U.world;
  if(p.glowGain.value>0)uses|=U.glow;
  if(film.z>0)uses|=U.halation;
  if(film.y>0)uses|=U.grain;
  if(curtain.x>0||curtain.y>0)uses|=U.curtain;
  return uses
}
const bits=n=>{let k=0;for(;n;n&=n-1)k++;return k};
// What usedLensFeatures() reads: vectors and plain numbers.
const VECTORS=['optics','glass','lens','lensFog','lensFilm','lensCurtain','lensOcclusionMix'],NUMBERS=['enlarged','lensWorld','glowGain'];
// What may differ between two camera materials. All else has to be as LensPass makes it.
const FREE=new Set(['id','uuid','name','version','userData','_listeners','uniforms','defines','vertexShader','fragmentShader']);
// Defines that LensPass sets after it made the material, always to 1.
const LATER=['SALT_VIEW','SKY_AERIAL','SKY_LOW'];
/** Trimmed materials are kept for this many final materials, so that two can take turns. */
const BASES=2;

function same(a,b){
  if(a===b)return true;
  if(typeof a!=='object'||typeof b!=='object'||!a||!b)return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>same(a[k],b[k]))
}
/**
 * True for a material with shader texts and defines of the engine that equals like in all else but its uniforms. The conditions
 * of usedLensFeatures() hold for these texts only: any other shader may read a uniform in its own way.
 */
function canTrim(base,like,known){
  if(Object.getPrototypeOf(base)!==ShaderMaterial.prototype||!known.has(base.vertexShader)||!known.has(base.fragmentShader))return false;
  // three writes a define whose value is undefined, too.
  for(const key in base.defines)if(base.defines[key]===undefined||base.defines[key]!==(LATER.includes(key)?1:like.defines[key]))return false;
  // A call of its own, for example onBeforeCompile, is a key that like lacks. A defined one may not be enumerable.
  for(const key of Object.getOwnPropertyNames(base))if(!FREE.has(key)&&!same(base[key],like[key]))return false;
  const p=base.uniforms;
  // A new program starts with zeros. It would never get the value of a uniform that is not uploaded any more.
  for(const name in p)if(p[name]?.needsUpdate===false)return false;
  return VECTORS.every(name=>typeof p[name]?.value?.y==='number'||name==='lensOcclusionMix'&&!p[name])&&
    NUMBERS.every(name=>typeof p[name]?.value==='number')
}
function keep(old,value){
  if(!value||typeof value!=='object'||value.isTexture)return value;
  if(Array.isArray(value)){
    if(old?.length!==value.length)old=new Array(value.length);
    for(let i=0;i<value.length;i++)old[i]=keep(old[i],value[i]);
    return old
  }
  const same=old?.constructor===value.constructor;
  if(ArrayBuffer.isView(value)){
    if(!same||old.length!==value.length)return value.slice();
    old.set(value);return old
  }
  if(typeof value.copy!=='function'||typeof value.clone!=='function')return value;
  return same?old.copy(value):value.clone()
}
/**
 * Copy the values of all uniforms into the WeakMap shown. Its vectors and arrays are used again, so a frame allocates
 * nothing. With uploaded set, a frozen uniform that is known already keeps its entry, because its program did not get the value.
 */
export function keepShown(shown,uniforms,uploaded=false){
  for(const name in uniforms){
    const uniform=uniforms[name];
    if(!uniform||uploaded&&uniform.needsUpdate===false&&shown.has(uniform))continue;
    const old=shown.get(uniform),value=keep(old,uniform.value);
    if(value!==old||old===undefined)shown.set(uniform,value)
  }
}
// Three reports a finished link, not a successful one. Asking after the link does not wait.
/** The defines of a material, with inherited ones, as three reads them. */
export function copyDefines({defines}){
  const copy={};
  for(const key in defines)copy[key]=defines[key];
  return copy
}
/**
 * Whether a holds the defines of b, inherited ones included. Two materials may share one object, and a change through
 * one of them raises the version of that one only.
 */
export function sameDefines(a,b){
  // A material may have lost its defines altogether, which three allows.
  for(const key in b)if(!(key in a)||a[key]!==b[key])return false;
  for(const key in a)if(!b||!(key in b))return false;
  return true
}
function linked(renderer,material){
  if(!renderer.properties)return true;
  const program=renderer.properties.get(material).currentProgram?.program,gl=renderer.getContext();
  return !!program&&gl.getProgramParameter(program,gl.LINK_STATUS)===true
}

/** Trimmed programs of the final materials of one LensPass. */
export class LensVariants{
  /**
   * like: a material as LensPass makes its final ones, with defines of its own. Only its equals are trimmed; it is never drawn.
   * known: the shader texts that the engine wrote. settle: equal frames before a compile, so that a fade
   * does not start one. limit: programs kept per final material.
   */
  constructor(like,{known=new Set([like.vertexShader,like.fragmentShader]),settle=12,limit=6}={}){
    this.like=like;this.known=known;this.settle=settle;this.limit=limit;
    this._sets=new Map();this._pending=null;this._clock=0;
    this._mesh=null;this._camera=null
  }
  /**
   * The material that draws this frame on the canvas: a ready trimmed one that holds every needed feature, or base.
   * The programs of the last two base materials are kept.
   */
  pick(renderer,base){
    // Without parallel compile the first draw would wait for the link.
    if(renderer.getRenderTarget()!==null||!renderer.extensions.has('KHR_parallel_shader_compile'))return base;
    let set=this._sets.get(base);
    if(set&&!this._current(set,base,renderer)){this._drop(set);this._sets.delete(base);set=null}
    if(!canTrim(base,this.like,this.known))return base;
    const uses=usedLensFeatures(base.uniforms);
    if(!set){
      if(this._sets.size>=BASES){
        const [old]=[...this._sets.values()].sort((a,b)=>a.used-b.used);
        this._drop(old);this._sets.delete(old.base)
      }
      this._sets.set(base,set={base,vertex:base.vertexShader,fragment:base.fragmentShader,uniforms:base.uniforms,version:base.version,defines:copyDefines(base),
        toneMapping:renderer.toneMapping,colorSpace:renderer.outputColorSpace,wanted:-1,frames:0,used:0,programs:new Map()})
    }
    set.used=++this._clock;
    set.frames=set.wanted===uses?set.frames+1:1;set.wanted=uses;
    let best=null;
    for(const v of set.programs.values())
      if(v.ready&&(v.uses&uses)===uses&&(!best||bits(v.uses)<bits(best.uses)))best=v;
    if(best?.uses!==uses&&uses!==ALL_LENS_USES&&set.frames>=this.settle&&!this._pending&&!set.programs.has(uses))this._compile(renderer,base,set,uses,best);
    if(!best)return base;
    best.used=++this._clock;
    return best.material
  }
  // Another material, a patch, a new define, other uniforms or another output transform needs new programs.
  // State needs none: canTrim() asks for the same values in every frame.
  _current(set,base,renderer){
    return set.version===base.version&&set.vertex===base.vertexShader&&set.fragment===base.fragmentShader&&set.uniforms===base.uniforms&&sameDefines(set.defines,base.defines)&&
      set.toneMapping===renderer.toneMapping&&set.colorSpace===renderer.outputColorSpace
  }
  _compile(renderer,base,set,uses,drawing){
    // A lost context links nothing, and three would keep asking.
    if(renderer.getContext?.()?.isContextLost?.())return;
    if(set.programs.size>=this.limit){
      let old=null;
      for(const v of set.programs.values())if(v!==drawing&&(!old||v.used<old.used))old=v;
      // The only program is the one that draws this frame.
      if(!old)return;
      set.programs.delete(old.uses);old.material.dispose()
    }
    const {depthTest,depthWrite}=this.like,{vertexShader,fragmentShader,uniforms}=base;
    const defines=copyDefines(base);defines.SALT_LENS_FEATURES=uses;
    const material=new ShaderMaterial({name:`${base.name} trimmed`,vertexShader,fragmentShader,uniforms,defines,depthTest,depthWrite});
    const v={uses,material,ready:false,used:++this._clock};
    set.programs.set(uses,v);this._pending=v;
    this._mesh??=new Mesh(new PlaneGeometry(2,2).deleteAttribute('normal'));
    this._camera??=new Camera();
    this._mesh.material=material;
    // A failed entry stays, so that the same program is not tried again. A dropped one is disposed already.
    const done=ok=>{
      if(this._pending!==v)return;
      this._pending=null;
      try{v.ready=ok&&linked(renderer,material)}catch{}
      if(!v.ready)material.dispose()
    };
    let job;
    try{job=compileForTarget(renderer,this._mesh,this._camera,undefined,null)}catch{done(false);return}
    finally{this._mesh.material=this.like} // holds no program or picture of a dropped material
    Promise.resolve(job).then(()=>done(true),()=>done(false))
  }
  // Three stops asking for the link of a disposed material, so one that still compiles goes at once.
  _drop(set){
    for(const v of set.programs.values()){
      if(this._pending===v)this._pending=null;
      v.ready=false;v.material.dispose()
    }
    set.programs.clear()
  }
  /** Forget every trimmed program. The next frames draw with the full one. */
  clear(){
    for(const set of this._sets.values())this._drop(set);
    this._sets.clear()
  }
  dispose(){this.clear();this.like.dispose();this._mesh?.geometry.dispose();this._mesh=null}
}
