import {makeAsset,validateAsset} from './asset-recipe.js';
import {makeSurface,validateSurface} from './surface-recipe.js';
import {AssetPool} from './lifetime.js';
import {MiB} from './math.js';

const defaults={maxDraws:160,maxInstances:1200,maxTriangles:170000,maxBytes:5*MiB};
const forbidden=['constructor','__proto__','prototype'];
export const maxRecipeText=256*1024;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
function fail(code,message,path='$'){
  throw Object.assign(new RangeError(path+' \u00b7 '+message),{path,code})
}

// Parse before combining a generated draft with any application data.
export function readPreviewRecipe(text){
  if(typeof text!=='string'||text.length>maxRecipeText)fail('length','Expected at most 262144 text characters');
  let r;
  try{r=JSON.parse(text)}
  catch(e){fail('syntax','Invalid JSON. '+e.message.slice(0,200))}
  if(!plain(r))fail('object','Expected a JSON object');
  const pending=[[r,0]];
  while(pending.length){
    const [item,n]=pending.pop();
    if(n>48)fail('depth','Too many nested layers');
    for(const k of Object.keys(item)){
      if(forbidden.includes(k))fail('protected','Protected key '+k);
      const child=item[k];
      if(child&&typeof child==='object')pending.push([child,n+1]);
      else if(typeof child==='number'&&!Number.isFinite(child))fail('number','Number out of range for '+k)
    }
  }
  return r
}

export function printPreviewRecipe(recipe){
  function format(v,i){
    if(!v||typeof v!=='object')return JSON.stringify(v);
    if(Array.isArray(v)&&!v.some(x=>plain(x)||typeof x==='string'&&x.length>16))return JSON.stringify(v);
    const j=i+'  ',array=Array.isArray(v),body=Object.entries(v).map(([k,x])=>
      j+(array?'':JSON.stringify(k)+': ')+format(x,j));
    if(!body.length)return array?'[]':'{}';
    return (array?'[':'{')+'\n'+body.join(',\n')+'\n'+i+(array?']':'}')
  }
  const pretty=format(recipe,'');
  return pretty.length<=maxRecipeText?pretty:JSON.stringify(recipe)
}

function validate(r,{limits,maxPixels,maxWork,maxMapBytes}){
  const {surfaces={},...asset}=r;
  if(!plain(surfaces)||Object.keys(surfaces).length>32)fail('surfaces','Expected up to 32 surfaces','$.surfaces');
  const stats=validateAsset(asset,limits),costs=new Map();
  let bytes=0,work=0;
  for(const [key,recipe] of Object.entries(surfaces)){
    const path='$.surfaces.'+key;
    if(!key.trim()||key.length>128||forbidden.includes(key))fail('name','Invalid surface name',path);
    let cost;
    try{cost=validateSurface(recipe,{sources:{},maxPixels})}
    catch(e){fail(e.code??'surface',e.message,path+(e.path?.slice(1)??''))}
    costs.set(key,cost);
    if(stats.textures.includes(key)){
      bytes+=cost.bytes;work+=cost.width*cost.height*(1+cost.layers)
    }
  }
  for(const key of stats.textures)if(!costs.has(key))
    fail('missing','Missing local surface','$.surfaces.'+key);
  if(bytes>maxMapBytes||work>maxWork)fail('work','Map or layer budget exceeded','$.surfaces');
  const spans=stats.bounds.max.map((x,i)=>x-stats.bounds.min[i]);
  if(Math.max(...spans)<.00001||Math.max(...spans)>10000)fail('bounds','Preview span must be between 0.00001 and 10000');
  return {asset,costs,stats,bytes,surfaces}
}


function segment(original,first,count){
  const part=structuredClone(original),{step,turn}=part.repeat;
  const advance=(v,d)=>d.map((x,i)=>(v?.[i]??0)+first*x);
  if(first&&step)part.at=advance(part.at,step);
  if(first&&turn)part.rotate=advance(part.rotate,turn);
  if(count===1)delete part.repeat;else part.repeat.count=count;
  return part
}

// Resolve each repeat in outer-to-inner order. The original is never changed.
// When isolating, only split repeats on this path. The rest remain instanced.
function occurrence(root,{path,indices=[]},split){
  if(typeof path!=='string'||!/^\$(?:\.parts\[\d+\])+$/.test(path)||!Array.isArray(indices))
    fail('selection','Invalid part selection');
  let part=root,selected='$',key='#ffffff',j=0;
  for(const [,digit] of path.matchAll(/\[(\d+)\]/g)){
    let i=Number(digit);
    const list=part.parts,row=list?.[i];
    if(!row)fail('selection','Missing part',path);
    if(row.repeat){
      const index=indices[j++],n=row.repeat.count;
      if(!Number.isInteger(index)||index<0||index>=n)fail('copy','Missing copy',path);
      if(split){
        const pieces=[segment(row,index,1)];
        if(index)pieces.unshift(segment(row,0,index));
        if(index<n-1)pieces.push(segment(row,index+1,n-index-1));
        list.splice(i,1,...pieces);if(index)i++
      }
    }
    part=list[i];selected+='.parts['+i+']';key=part.material??key
  }
  if(j!==indices.length)fail('copy','Extra copy index',path);
  return {part,path:selected,key}
}

export function previewPart(recipe,source){
  const {part,key}=occurrence(recipe,source,false);
  const spec=Object.hasOwn(recipe.materials??{},key)?recipe.materials[key]:key.startsWith('material/')?{texture:key}:key;
  const mat=plain(spec)?spec:{color:spec};
  return {part,key,mat,surface:mat.texture?recipe.surfaces?.[mat.texture]:undefined}
}

export function partRecipe(recipe,source){
  const {part}=occurrence(recipe,source,false);
  return part.repeat?segment(part,source.indices.at(-1),1):structuredClone(part)
}

export function isolatePart(input,source){
  const recipe=structuredClone(input);
  const {part,path,key}=occurrence(recipe,source,true);
  return {recipe,part,path,key}
}
function lightMarks(asset){
  asset.root.traverse(m=>{
    if(!m.isMesh)return;
    const a=m.material;
    if(a.transparent)m.castShadow=false;
    if(a.map&&a.emissive?.getHex()&&a.emissiveIntensity>0)a.emissiveMap=a.map
  });
  return asset
}

// Mesh batches are ordered by material. Present the authored order so a user
// editing e.g. key 3 keeps seeing key 3 after it becomes a separate draw.
function authorOrder(recipe,rows){
  const rank=new Map();
  function visit(parts,path,indices){
    parts.forEach((part,i)=>{
      const next=path+'.parts['+i+']';
      for(let j=0;j<(part.repeat?.count??1);j++){
        const ids=part.repeat?[...indices,j]:indices;
        if(part.parts)visit(part.parts,next,ids);
        else rank.set(next+':'+ids,rank.size)
      }
    })
  }
  visit(recipe.parts,'$',[]);
  for(const r of rows)r.order=rank.get(r.path+':'+r.indices);
  rows.sort((a,b)=>a.order-b.order)
}

// Store JSON and selection coordinates only. Commit after a successful
// replacement so a rejected edit or undo leaves the history untouched.
export class RecipeHistory{
  #back=[];
  #ahead=[];
  #limit;
  constructor(limit=14){
    if(!Number.isSafeInteger(limit)||limit<1||limit>128)throw RangeError('Bad recipe history size');
    this.#limit=limit
  }
  get undo(){return this.#back.length}
  get redo(){return this.#ahead.length}
  #stack(action){
    if(action==='undo')return this.#back;
    if(action==='redo')return this.#ahead;
    throw RangeError('Expected undo or redo')
  }
  peek(action){
    const row=this.#stack(action).at(-1);
    if(row)return {input:row.input,selection:row.selection&&structuredClone(row.selection)}
  }
  commit(previous,source,action='edit'){
    const input=JSON.stringify(previous);
    if(!input||input.length>maxRecipeText)throw RangeError('Invalid recipe snapshot');
    const selection=source?{name:source.name,path:source.path,indices:[...source.indices]}:undefined;
    if(action==='edit')this.#ahead.length=0;
    else if(!this.#stack(action).pop())throw RangeError('No matching recipe snapshot');
    const save=action==='undo'?this.#ahead:this.#back;
    save.push({input,selection});
    if(save.length>this.#limit)save.shift()
  }
  clear(){this.#back.length=this.#ahead.length=0}
}

export class RecipePreview{
  #options;
  #pool;
  #live=new Set();
  #retired=new Set();
  constructor({bytes=30*MiB,idleBytes=2*MiB,maxMapBytes=14*MiB,maxWork=4000000,maxPixels=524288,
    anisotropy=2,limits={}}={}){
    if(![maxMapBytes,maxWork,maxPixels,anisotropy].every(n=>Number.isSafeInteger(n)&&n>0))
      throw RangeError('Invalid preview budget');
    const {maxDraws,maxInstances,maxTriangles,maxBytes,detail,instance}={...defaults,...limits};
    this.#options={limits:{maxDraws,maxInstances,maxTriangles,maxBytes},maxMapBytes,maxWork,maxPixels,anisotropy};
    if(detail!==undefined)this.#options.limits.detail=detail;
    if(instance!==undefined)this.#options.limits.instance=instance;
    this.#pool=new AssetPool({bytes,strict:true,maxIdleBytes:Math.min(bytes,idleBytes)})
  }
  report(){return this.#pool.report()}
  async build(input){
    const pool=this.#pool,{limits,anisotropy,maxPixels}=this.#options;
    const check=()=>{if(pool.closed)throw Error('Recipe preview disposed')};
    check();
    for(const release of this.#retired)release();
    const recipe=readPreviewRecipe(typeof input==='string'?input:JSON.stringify(input));
    const {asset,costs,stats,bytes,surfaces}=validate(recipe,this.#options),leases=[],handles=new Map();
    const release=()=>{for(const lease of leases)lease.release()};
    let result,remove,closed=false;
    try{
      for(const k of stats.textures){
        const desc=surfaces[k];
        const lease=pool.acquire(JSON.stringify(desc),()=>makeSurface(desc,{anisotropy,maxPixels}),costs.get(k).bytes);
        leases.push(lease);handles.set(k,await lease.ready);check()
      }
      const make=()=>lightMarks(makeAsset(asset,{...limits,textures:handles}));
      result=make();
      const meshRefs=[],lookup=new WeakMap();
      result.root.traverse(o=>{
        if(!o.isMesh)return;
        const rows=[];lookup.set(o,rows);
        for(let i=0;i<(o.isInstancedMesh?o.count:1);i++){
          const ref=result.source({object:o,instanceId:i});
          const row={mesh:o,instance:i,...ref};
          meshRefs.push(row);rows.push(row)
        }
      });
      authorOrder(recipe,meshRefs);
      const dispose=()=>{
        if(closed)return;
        closed=true;this.#live.delete(dispose);this.#retired.delete(dispose);
        remove?.();
        try{result.dispose()}finally{release()}
      };
      // Let the first replacement draw claim existing Three programs before
      // releasing the old materials. A new edit flushes a hidden stage.
      const retire=stage=>{
        if(closed||remove)return;
        remove=stage.use(()=>queueMicrotask(dispose));
        this.#retired.add(dispose)
      };
      this.#live.add(dispose);
      return {
        recipe,asset:result,stats,bytes,meshRefs,
        row(hit){if(!closed)return lookup.get(hit?.object)?.[hit.instanceId??0]},
        async glb(){
          if(closed)throw Error('Recipe disposed');
          const {exportAsset}=await import('./asset-export.js');
          if(closed)throw Error('Recipe disposed');
          const clean=make();
          try{
            const images=new Map();
            for(const h of new Set(handles.values()))for(const [texture,data] of await h.images())images.set(texture,data);
            return await exportAsset(clean.root,{images})
          }finally{clean.dispose()}
        },
        retire,dispose
      }
    }catch(e){result?.dispose();release();throw e}
  }
  dispose(){
    for(const release of this.#live)release();
    this.#pool.dispose()
  }
}
