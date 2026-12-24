import {clamp,smooth} from './math.js';

export const SHADOW_TOE_PIVOT=0.18;
export const SHADOW_TOE_UNIFORM='shadowToeWeight';
export const SHADOW_TOE_DEFAULTS=Object.freeze({
  lift:3.5,knee:0.004,nightEnd:0.08,dayStart:0.68
});

const FN='shadowToe';
const DEFAULT_CFG=Object.freeze({
  ...SHADOW_TOE_DEFAULTS,beta:SHADOW_TOE_PIVOT/SHADOW_TOE_DEFAULTS.knee
});
const ID='([A-Za-z_]\\w*(?:\\.(?:rgb|xyz))?)';
const PIV='(?:vec3\\(\\s*0?\\.180*\\s*\\)|0?\\.180*)';
const GX='grade\\.x';
const CONTRAST_PATTERNS=[
  new RegExp(`\\(\\s*${ID}\\s*-\\s*${PIV}\\s*\\)\\s*\\*\\s*${GX}\\s*\\+\\s*${PIV}`,'g'),
  new RegExp(`${GX}\\s*\\*\\s*\\(\\s*${ID}\\s*-\\s*${PIV}\\s*\\)\\s*\\+\\s*${PIV}`,'g'),
  new RegExp(`${PIV}\\s*\\+\\s*\\(\\s*${ID}\\s*-\\s*${PIV}\\s*\\)\\s*\\*\\s*${GX}`,'g'),
  new RegExp(`${PIV}\\s*\\+\\s*${GX}\\s*\\*\\s*\\(\\s*${ID}\\s*-\\s*${PIV}\\s*\\)`,'g'),
  new RegExp(`mix\\(\\s*${PIV}\\s*,\\s*${ID}\\s*,\\s*${GX}\\s*\\)`,'g'),
  new RegExp(`${ID}\\s*\\*\\s*${GX}\\s*\\+\\s*${PIV}\\s*\\*\\s*\\(\\s*1(?:\\.0*)?\\s*-\\s*${GX}\\s*\\)`,'g')
];
const MAIN_RE=/\bvoid\s+main\s*\(\s*(?:void\s*)?\)\s*\{/;

const glslFloat=n=>{
  let s=String(Number(n));
  if(!s.includes('.')&&!s.includes('e')&&!s.includes('E'))s+='.';
  return s;
};

function resolveConfig(opts){
  if(!opts)return DEFAULT_CFG;
  const lift=opts.lift??DEFAULT_CFG.lift;
  const knee=opts.knee??DEFAULT_CFG.knee;
  const nightEnd=opts.nightEnd??DEFAULT_CFG.nightEnd;
  const dayStart=opts.dayStart??DEFAULT_CFG.dayStart;
  if(!Number.isFinite(lift)||lift<0)throw RangeError('Expected non-negative finite lift');
  if(!Number.isFinite(knee)||knee<=0||knee>SHADOW_TOE_PIVOT)
    throw RangeError('Expected knee in (0, 0.18]');
  const beta=SHADOW_TOE_PIVOT/knee;
  if(!Number.isFinite(Math.fround(beta)))throw RangeError('Knee too small');
  // Keeps dU/du strictly positive across [0, 1] so shadow gradations never invert.
  if(lift>0.25*(3+beta))throw RangeError('Shadow toe lift exceeds monotonic bound for knee');
  if(!Number.isFinite(nightEnd)||!Number.isFinite(dayStart)||dayStart<=nightEnd)
    throw RangeError('Expected finite dusk range with dayStart > nightEnd');
  return {lift,knee,beta,nightEnd,dayStart};
}

export function duskWeight(day,nightEnd=DEFAULT_CFG.nightEnd,dayStart=DEFAULT_CFG.dayStart){
  if(!Number.isFinite(day))throw RangeError('Expected finite day value');
  return 1-smooth(nightEnd,dayStart,clamp(day));
}

// Luminance gain s = T(y, contrast) / y with exact finite limit 1 + lift at y = 0.
export function shadowToeScale(y,contrast=1,opts){
  const {lift,beta}=resolveConfig(opts);
  const k=clamp(contrast,0.1,3.5);
  const u=Math.max(y,0)/SHADOW_TOE_PIVOT;
  if(u<1){
    const m=1-u;
    const toe=1+(lift*m*m)/(1+beta*u);
    const v=u*toe;
    return toe*(1+(k-1)*v*(v-1));
  }
  return k+(1-k)/u;
}

export function shadowToeLuma(y,contrast=1,opts){
  const y0=Math.max(y,0);
  return y0*shadowToeScale(y0,contrast,opts);
}

// Exact JS mirror of GLSL shadowToe for offline tests and CPU/GPU parity checks.
export function shadowToeRGB(c,contrast=1,weight=1,opts,out){
  const isArr=Array.isArray(c)||ArrayBuffer.isView(c);
  const r=isArr?c[0]:c.r,g=isArr?c[1]:c.g,b=isArr?c[2]:c.b;
  const lr=(r-SHADOW_TOE_PIVOT)*contrast+SHADOW_TOE_PIVOT;
  const lg=(g-SHADOW_TOE_PIVOT)*contrast+SHADOW_TOE_PIVOT;
  const lb=(b-SHADOW_TOE_PIVOT)*contrast+SHADOW_TOE_PIVOT;
  let or=Math.max(lr,0),og=Math.max(lg,0),ob=Math.max(lb,0);
  if(weight>0){
    const w=clamp(weight);
    const r0=Math.max(r,0),g0=Math.max(g,0),b0=Math.max(b,0);
    const y=0.2126*r0+0.7152*g0+0.0722*b0;
    const s=shadowToeScale(y,contrast,opts);
    const dr=Math.max(lr,0),dg=Math.max(lg,0),db=Math.max(lb,0);
    or=dr+(r0*s-dr)*w;og=dg+(g0*s-dg)*w;ob=db+(b0*s-db)*w;
  }
  if(out){
    if(Array.isArray(out)||ArrayBuffer.isView(out)){out[0]=or;out[1]=og;out[2]=ob}
    else{out.r=or;out.g=og;out.b=ob}
    return out;
  }
  return isArr?[or,og,ob]:{r:or,g:og,b:ob};
}

export function patchShadowToeGLSL(fragmentShader,opts){
  if(typeof fragmentShader!=='string')throw TypeError('Expected fragmentShader string');
  if(fragmentShader.includes(`${FN}(`))return fragmentShader;
  return toeEdit(fragmentShader,opts).source;
}

// The two hunks of the patch: helper inserted before the last main(), the pivot line replaced by call.
function toeEdit(body,opts){
  const {lift,beta}=resolveConfig(opts);
  let found=null,count=0;
  for(const re of CONTRAST_PATTERNS){
    re.lastIndex=0;
    for(let m;(m=re.exec(body))!==null;){
      count++;
      found={index:m.index,length:m[0].length,varName:m[1]};
    }
  }
  if(count!==1)throw Error(`Expected 1 contrast pivot line in fragmentShader, found ${count}`);
  // Daytime (weight <= 0) takes uniform branch with exact original contrast math.
  const helper=`
uniform float ${SHADOW_TOE_UNIFORM};
vec3 ${FN}(vec3 c,float contrast,float weight){
  vec3 lin=(c-.18)*contrast+.18;
  if(weight<=0.)return max(lin,vec3(0.));
  vec3 base=max(c,vec3(0.));
  float y=dot(base,vec3(.2126,.7152,.0722));
  float k=clamp(contrast,.1,3.5);
  float u=y*(1./.18);
  float s;
  if(u<1.){
    float m=1.-u;
    float toe=1.+(${glslFloat(lift)}*m*m)/(1.+${glslFloat(beta)}*u);
    float v=u*toe;
    s=toe*(1.+(k-1.)*v*(v-1.));
  }else{
    s=k+(1.-k)/u;
  }
  return mix(max(lin,vec3(0.)),base*s,clamp(weight,0.,1.));
}
`;
  const call=`${FN}(${found.varName},grade.x,${SHADOW_TOE_UNIFORM})`;
  // GLSL source contains three mutually exclusive main() implementations.
  // Find the final camera variant, not the half-resolution blur branch.
  const part=body.slice(0,found.index);
  const main=Array.from(part.matchAll(new RegExp(MAIN_RE.source,'g'))).at(-1);
  if(!main)throw Error('Lens compose fragmentShader missing main()');
  const pivot=body.slice(found.index,found.index+found.length);
  return {helper,call,pivot,source:part.slice(0,main.index)+helper+part.slice(main.index)+call+body.slice(found.index+found.length)};
}

// One-time pre-compile patcher for LensPass.final and standardFinal; zero GL memory.
// A later edit of other spots (LensPass.setOutput, LensGlare) must survive dispose: take out only the
// two hunks this patch added. A shader that no longer holds each exactly once returns to the saved source.
function unpatch(current,r){
  if(current===r.patched)return r.prevShader;
  const once=(s,part)=>s.split(part).length===2;
  if(!once(current,r.helper)||!once(current,r.call))return r.prevShader;
  return current.replace(r.helper,'').replace(r.call,()=>r.pivot);
}

export class ShadowToe {
  constructor(lensOrOpts,opts){
    const raw=lensOrOpts&&!lensOrOpts.final&&lensOrOpts.lens?lensOrOpts:{lens:lensOrOpts,...opts};
    const lens=raw.lens;
    if(!lens?.final||typeof lens.final.fragmentShader!=='string')
      throw TypeError('Expected LensPass with final ShaderMaterial');
    const weight=raw.weight??0;
    if(!Number.isFinite(weight))throw RangeError('Expected finite shadow toe weight');
    this.config=Object.freeze(resolveConfig(raw));
    this.lens=lens;
    this.light=raw.light??null;
    this.uniform={value:clamp(weight)};
    this.disposed=false;
    this._records=[];
    this._lensHadUniform=Boolean(lens.uniforms&&SHADOW_TOE_UNIFORM in lens.uniforms);
    this._lensPrevUniform=lens.uniforms?.[SHADOW_TOE_UNIFORM];
    const mats=new Set([lens.final,lens.standardFinal,lens.photoFinal].filter(Boolean));
    for(const mat of mats){
      if(typeof mat.fragmentShader!=='string'||!mat.uniforms)
        throw TypeError('Expected ShaderMaterial on LensPass');
      const prevShader=mat.fragmentShader;
      if(prevShader.includes('shadowToe('))throw Error('Shadow toe already installed');
      const {source:patched,helper,call,pivot}=toeEdit(prevShader,this.config);
      this._records.push({
        mat,prevShader,patched,helper,call,pivot,
        hadUniform:SHADOW_TOE_UNIFORM in mat.uniforms,
        prevUniform:mat.uniforms[SHADOW_TOE_UNIFORM]
      });
    }
    for(const {mat,prevShader,patched} of this._records){
      mat.fragmentShader=patched;
      lens._edited?.(prevShader,patched);
      mat.uniforms[SHADOW_TOE_UNIFORM]=this.uniform;
      mat.needsUpdate=true;
    }
    if(lens.uniforms)lens.uniforms[SHADOW_TOE_UNIFORM]=this.uniform;
  }

  get weight(){return this.uniform.value}
  set weight(v){this.setWeight(v)}

  setWeight(v){
    if(this.disposed)throw Error('ShadowToe disposed');
    if(!Number.isFinite(v))throw RangeError('Expected finite shadow toe weight');
    this.uniform.value=clamp(v);
    return this;
  }

  update(source){
    if(this.disposed)return this;
    const day=typeof source==='number'?source
      :source?.day??source?.uniforms?.saltDay?.value??this.light?.uniforms?.saltDay?.value;
    if(!Number.isFinite(day))throw RangeError('Expected finite day value');
    this.uniform.value=duskWeight(day,this.config.nightEnd,this.config.dayStart);
    return this;
  }

  transfer(c,contrast=this.lens?.grade?.x??1,weight=this.uniform.value,out){
    return shadowToeRGB(c,contrast,weight,this.config,out);
  }

  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    for(const r of this._records){
      const before=r.mat.fragmentShader;
      r.mat.fragmentShader=unpatch(before,r);
      this.lens?._edited?.(before,r.mat.fragmentShader);
      if(r.hadUniform)r.mat.uniforms[SHADOW_TOE_UNIFORM]=r.prevUniform;
      else delete r.mat.uniforms[SHADOW_TOE_UNIFORM];
      r.mat.needsUpdate=true;
    }
    if(this.lens?.uniforms){
      if(this._lensHadUniform)this.lens.uniforms[SHADOW_TOE_UNIFORM]=this._lensPrevUniform;
      else delete this.lens.uniforms[SHADOW_TOE_UNIFORM];
    }
    this._records.length=0;
    this.lens=null;
    this.light=null;
  }
}

export const installShadowToe=(lens,opts)=>new ShadowToe(lens,opts);
