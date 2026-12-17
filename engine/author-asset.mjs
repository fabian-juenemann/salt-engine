// Optional Node authoring path. The host chooses the shelf once. Recipes
// contain JSON identifiers only and never specify a file or decoder.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {setImmediate as yieldTurn} from 'node:timers/promises';
import {RepeatWrapping,SRGBColorSpace,Texture} from 'three';
import {AssetRecipeError,makeAsset,validateAsset} from './asset-recipe.js';
import {exportAsset} from './asset-export.js';
import {validateSurface,makeSurface,SurfaceRecipeError} from './surface-recipe.js';
import {materialSize} from './material-library.js';

const MiB=1048576,channels=['color','normal','arm'],pixels=2048**2;
const catalogId=/^material\/[A-Za-z0-9_-]{1,119}$/;
const filename=/^(?!(?:con|nul|aux|prn|com\d|lpt\d)\.)[A-Za-z0-9_-]{1,155}\.(png|jpe?g|webp)$/i;
const digest=b=>createHash('sha256').update(b).digest('hex');
const at=(path,key)=>path+(/^[a-zA-Z_]\w*$/.test(key)?'.'+key:'['+JSON.stringify(key.slice(0,128))+']');
const fail=(path,message,code='value')=>{throw new AssetRecipeError(path,message,code)};
const limit=(path,message)=>fail(path,message,'limit');
function record(o,path){
  if(!o||typeof o!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(o)))
    fail(path,'expected a plain object','type')
}
function settings(input,asset){
  record(input,'options');
  const valid=['signal','catalogRoot','emit','maxPixels','maxTextureBytes','maxBytes'];
  if(asset)valid.push('copyright','surfaces','detail','maxInstances','maxDraws','maxTriangles','maxGeometryBytes');
  for(const key of Object.keys(input)){
    if(!valid.includes(key))fail(at('options',key),'unknown option','field');
    if(!Object.hasOwn(Object.getOwnPropertyDescriptor(input,key),'value'))fail(at('options',key),'expected a value','type')
  }
  const o={...input};
  for(const [k,max] of Object.entries({maxPixels:pixels,maxTextureBytes:64*MiB,maxBytes:64*MiB})){
    if(o[k]===undefined)o[k]=max;
    if(!Number.isSafeInteger(o[k])||o[k]<1||o[k]>max)limit('options.'+k,'use an integer from 1 to '+max)
  }
  if(o.emit===undefined)o.emit=true;
  if(typeof o.emit!=='boolean')fail('options.emit','expected a boolean','type');
  if(o.signal!==undefined&&!(o.signal instanceof AbortSignal))fail('options.signal','expected an AbortSignal','type');
  o.signal?.throwIfAborted();
  const root=o.catalogRoot;
  if(root!==undefined&&(typeof root!=='string'||!root.trim()||root.length>4096||/^(?:[/\\]{2}|[a-z][\w+.-]+:)|\0/i.test(root)))
    fail('options.catalogRoot','expected a local host-selected directory');
  if(o.copyright!==undefined&&(typeof o.copyright!=='string'||o.copyright.length>4096))
    fail('options.copyright','use a string up to 4096 characters');
  return o
}

// Snapshot before the first await. Reject accessors, excessive nesting and
// massive arrays before cloning them or running the geometry compiler.
function snapshot(){
  let nodes=0,bytes=0;
  return function copy(v,path,depth=0){
    if(depth>32||++nodes>131072)limit(path,'reduce the size or nesting of the JSON recipe');
    if(v===null||typeof v==='boolean'||Number.isFinite(v))return v;
    if(typeof v==='string'){
      if(v.length>4096||(bytes+=Buffer.byteLength(v))>2*MiB)limit(path,'recipe text exceeds the authoring limit');
      return v
    }
    const array=Array.isArray(v);
    if(!array)record(v,path);
    if(array&&v.length>512)limit(path,'expected at most 512 entries');
    const out=array?[]:Object.create(null);
    const keys=array?Array.from({length:v.length},(_,i)=>String(i)):Object.keys(v);
    if(!array&&keys.length>128)limit(path,'expected at most 128 entries');
    for(const k of keys){
      if(k.length>128)limit(path,'key exceeds 128 characters');
      const p=array?path+'['+k+']':at(path,k);
      if(['__proto__','constructor','prototype'].includes(k))fail(p,'reserved name','field');
      const prop=Object.getOwnPropertyDescriptor(v,k);
      if(!prop||!Object.hasOwn(prop,'value'))fail(p,'expected plain JSON data','type');
      out[k]=copy(prop.value,p,depth+1)
    }
    return out
  }
}

async function local(path,where,signal,task){
  signal?.throwIfAborted();
  try{return await task(path)}
  catch(e){
    signal?.throwIfAborted();
    if(e instanceof AssetRecipeError)throw e;
    fail(where,'local material data unavailable. Check the installed shelf and its permissions','reference')
  }
}
async function directory(root,where,signal){
  if(!root)fail(where,'a local material requires a host-selected catalogRoot','reference');
  return local(resolve(root),where,signal,async path=>{
    if(!(await lstat(path)).isDirectory())fail(where,'expected a real catalog directory','reference');
    const dir=join(await realpath(path),'materials');
    if(!(await lstat(dir)).isDirectory()||await realpath(dir)!==dir)
      fail(where,'redirected material directory','reference');
    return dir
  })
}
// The shelf can use hardlinks. Reject symbolic links and paths whose opened
// identity differs from the checked file. Read only the declared length.
function readLocal(dir,file,where,signal,size){
  return local(join(dir,file),where,signal,async path=>{
    const a=await lstat(path);
    if(!a.isFile()||a.size<1||a.size>8*MiB||size!==undefined&&size!==a.size||await realpath(path)!==path)
      fail(where,'expected a regular local file of the declared size (up to 8 MiB)','reference');
    const h=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    try{
      const b=await h.stat();
      if(!b.isFile()||a.dev!==b.dev||a.ino!==b.ino||a.size!==b.size)fail(where,'local file changed','reference');
      const data=Buffer.allocUnsafe(b.size);
      for(let offset=0;offset<data.length;){
        signal?.throwIfAborted();
        const {bytesRead}=await h.read(data,offset,data.length-offset,offset);
        if(!bytesRead)fail(where,'incomplete local file','reference');
        offset+=bytesRead
      }
      return data
    }finally{await h.close()}
  })
}

// Pass original image bytes through to the GLB. Check the raster header against
// the declared catalog dimensions without loading an optional decoder.
function dimensions(b,ext){
  if(b.length<26)return;
  if(ext==='png'){
    if(b.length>=45&&b.toString('hex',0,16)==='89504e470d0a1a0a0000000d49484452'&&
      b.toString('latin1',b.length-8,b.length-4)==='IEND')return [b.readUInt32BE(16),b.readUInt32BE(20)]
  }else if(ext==='webp'){
    if(b.toString('latin1',0,4)!=='RIFF'||b.toString('latin1',8,12)!=='WEBP'||b.readUInt32LE(4)!==b.length-8)return;
    const tag=b.toString('latin1',12,16);
    if(tag==='VP8L'&&b[20]===47)return [1+(b.readUInt16LE(21)&16383),1+((b.readUInt32LE(21)>>>14)&16383)];
    if(tag==='VP8 '&&b.length>=30&&b.readUIntBE(23,3)===0x9d012a)return [b.readUInt16LE(26)&16383,b.readUInt16LE(28)&16383];
    if(tag==='VP8X'&&b.length>=38&&!(b[20]&2))return [1+b.readUIntLE(24,3),1+b.readUIntLE(27,3)]
  }else if(b.readUInt16BE()===0xffd8&&b.readUInt16BE(b.length-2)===0xffd9){
    for(let i=2;i+9<b.length&&b[i]===255;){
      while(b[i]===255)i++;
      if(i+8>=b.length)return;
      const tag=b[i++],len=b.readUInt16BE(i);
      if(len<2||i+len>b.length||tag===0xda)return;
      if((tag===0xc0||tag===0xc1||tag===0xc2)&&len>=8)return [b.readUInt16BE(i+5),b.readUInt16BE(i+3)];
      i+=len
    }
  }
}
function credit(e){
  const line=v=>typeof v==='string'?v.slice(0,512).replace(/[\x00-\x1f\x7f]/g,' ').trim():'';
  const names=Array.isArray(e.authors)?e.authors.slice(0,12).map(line).filter(Boolean).join(', '):'';
  return ['material/'+e.id,line(e.title),names,line(e.provider),line(e.license)||'License unspecified',
    /^https?:\/\//.test(line(e.source))?line(e.source):''].filter(Boolean).join(' | ')
}
async function catalog(required,o){
  if(!required.size)return;
  const first=required.values().next().value.path;
  const dir=await directory(o.catalogRoot,first,o.signal);
  const bytes=await readLocal(dir,'catalog.json',first,o.signal);
  let doc;
  try{doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch{fail(first,'invalid materials/catalog.json','reference')}
  if(doc?.version!==1||!Array.isArray(doc.entries)||doc.entries.length>8192)
    fail(first,'expected a v1 material catalog with at most 8192 entries','reference');
  for(const e of doc.entries){
    if(typeof e?.id!=='string')continue;
    const slot=required.get('material/'+e.id);
    if(!slot)continue;
    if(slot.entry)fail(slot.path,'ambiguous catalog id '+e.id,'reference');
    slot.entry=e
  }
  let total=0,decode=0;
  for(const [key,slot] of required){
    const {entry:e,path}=slot;
    if(!e)fail(path,'missing exact local material '+key,'reference');
    for(const ch of channels){
      const m=e.maps?.[ch],name=key+'.maps.'+ch;
      if(!m||typeof m.file!=='string'||!filename.test(m.file))fail(path,name+' needs a local image filename','reference');
      if(!Number.isSafeInteger(m.bytes)||m.bytes<1||m.bytes>8*MiB||
        typeof m.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(m.sha256))
        fail(path,name+' requires a byte count and SHA-256','reference');
      if(![m.width,m.height].every(n=>Number.isInteger(n)&&n>=1&&n<=2048)||
          m.width!==e.maps.color.width||m.height!==e.maps.color.height)
        fail(path,name+' needs matching map dimensions up to 2048 per axis','reference');
      total+=m.bytes
    }
    const {width,height}=e.maps.color;
    if(slot.decode)decode+=width*height;
    if(total>32*MiB||decode>pixels)limit(path,'reduce compressed input below 32 MiB and source decoding to 4,194,304 pixels');
    slot.width=width;slot.height=height
  }
  return dir
}
async function verify(dir,key,slot,o){
  const data={};
  for(const name of channels){
    const m=slot.entry.maps[name],where=slot.path;
    const bytes=await readLocal(dir,m.file,where,o.signal,m.bytes);
    o.signal?.throwIfAborted();
    if(digest(bytes)!==m.sha256.toLowerCase())fail(where,key+'.maps.'+name+' SHA-256 mismatch','reference');
    const shape=dimensions(bytes,m.file.split('.').at(-1).toLowerCase());
    if(shape?.[0]!==m.width||shape[1]!==m.height)fail(where,key+'.maps.'+name+' image header or dimensions invalid','reference');
    if(o.emit)data[name]=bytes
  }
  slot.data=data
}

function inspect(row,o,recipe=row.recipe){
  try{return validateSurface(recipe,{maxPixels:o.maxPixels})}
  catch(e){
    if(!(e instanceof SurfaceRecipeError)||row.path==='$')throw e;
    throw new SurfaceRecipeError(row.path+e.path.slice(1),e.message.slice(e.path.length+2),e.code)
  }
}
function sourcePaths(row){
  const paths=[];
  if(row.recipe.source)paths.push({id:row.recipe.source,path:row.path+'.source',repeat:1});
  row.recipe.layers?.forEach((l,i)=>{
    if(l.source)paths.push({id:l.source,path:row.path+'.layers['+i+'].source',repeat:l.repeat??1})
  });
  for(const {id,path} of paths)if(!catalogId.test(id))fail(path,'use an exact material/<id> source','reference');
  return paths
}
function localSurface(key,path,recipe,o){
  const row={key,path,recipe};
  row.report=inspect(row,o);row.inputs=sourcePaths(row);
  return row
}
function assetPlan(asset,o,copy){
  const local=new Map(),refs=new Map();
  for(const [path,table] of [['$.surfaces',asset.surfaces],['options.surfaces',o.surfaces===undefined?undefined:copy(o.surfaces,'options.surfaces')]]){
    if(table===undefined)continue;
    record(table,path);
    for(const [key,r] of Object.entries(table)){
      const p=at(path,key);
      if(!key||key!==key.trim()||key.startsWith('#')||/[/\\:\x00-\x1f]/.test(key))
        fail(p,'use a local surface name without path separators','field');
      if(local.has(key))fail(p,'surface already defined in recipe','field');
      if(local.size>=64)limit(p,'at most 64 local surface definitions');
      local.set(key,localSurface(key,p,r,o))
    }
  }
  delete asset.surfaces;
  if(asset.materials!==undefined)record(asset.materials,'$.materials');
  const palette=asset.materials??=Object.create(null);
  for(const [key,m] of Object.entries(palette)){
    if(key.startsWith('material/'))fail(at('$.materials',key),'reserved catalog key','field');
    if(typeof m?.texture==='string'&&!refs.has(m.texture))refs.set(m.texture,at('$.materials',key)+'.texture')
  }
  // An explicit palette wins. Direct local material names are shorthand for
  // a palette entry with a texture, so shared geometry still instances.
  for(const key of local.keys())if(!Object.hasOwn(palette,key))palette[key]={texture:key};
  const geometry={detail:o.detail,maxTriangles:o.maxTriangles,maxInstances:o.maxInstances,maxDraws:o.maxDraws,maxBytes:o.maxGeometryBytes};
  let stats;
  try{stats=validateAsset(asset,geometry)}
  catch(e){
    if(e.path==='options.maxBytes')limit('options.maxGeometryBytes','use 1 to 12,582,912 bytes');
    throw e
  }
  function visit(parts,path){
    parts.forEach((v,i)=>{
      const p=path+'.parts['+i+']';
      if(v.material&&!refs.has(v.material))refs.set(v.material,p+'.material');
      if(v.parts)visit(v.parts,p)
    })
  }
  visit(asset.parts,'$');
  for(const [key,m] of Object.entries(palette))if(m?.opacity<1&&local.get(m.texture)?.recipe.alphaTest)
    fail(at('$.materials',key)+'.opacity','a cutout cannot also use blended opacity');
  const rows=stats.textures.map(key=>{
    if(local.has(key))return local.get(key);
    const path=refs.get(key)??'$';
    if(!catalogId.test(key))fail(path,'define a local surface or use an exact material/<id>','reference');
    return {key,path}
  });
  return {asset,stats,geometry,rows}
}

// Validate all recipes and aggregate work before reading their map bytes.
// The check-only path also verifies SHA-256 but never decodes or rasterizes.
async function prepare(input,opts,assetMode){
  const o=settings(opts,assetMode),copy=snapshot(),recipe=copy(input,'$');
  record(recipe,'$');
  const plan=assetMode?assetPlan(recipe,o,copy):{rows:[localSurface('surface','$',recipe,o)]};
  const {rows}=plan,required=new Map();
  if(rows.length>32)limit('$','at most 32 distinct active surfaces');
  function need(key,path,decode){
    const slot=required.get(key);
    if(slot){if(decode&&!slot.decode)slot.decode=path}
    else required.set(key,{path,decode:decode?path:null})
  }
  for(const row of rows){
    if(!row.recipe)need(row.key,row.path,false);
    else for(const {id,path} of row.inputs)need(id,path,true)
  }
  const dir=await catalog(required,o);
  let textureBytes=0,work=0,reads=0;
  for(const row of rows){
    const {path,key,recipe:r}=row;
    if(!r){
      const {width,height,entry}=required.get(key);
      if(width*height>o.maxPixels)limit(path,'original exceeds maxPixels. Use a smaller surface recipe');
      row.report={width,height,bytes:materialSize(entry,2048).bytes,cpuBytes:0,layers:0,sources:[key]}
    }else{
      if(row.report.width===null){
        const {width,height}=required.get(r.source);
        row.report=inspect(row,o,{...r,size:[width,height]})
      }
      const {width,height,layers}=row.report;
      if((work+=width*height*(layers+1))>16777216)limit(path,'reduce the total surface work to 16,777,216 samples');
      for(const {id,path,repeat} of row.inputs){
        const [u,v]=Array.isArray(repeat)?repeat:[repeat,repeat],s=required.get(id);
        reads+=Math.max(width,s.width*u)*Math.max(height,s.height*v);
        if(reads>33554432)limit(path,'reduce repeated inputs to 33,554,432 filter samples')
      }
    }
    if((textureBytes+=row.report.bytes)>o.maxTextureBytes)limit(path,'surface maps exceed maxTextureBytes including mipmaps')
  }
  if(o.emit){
    let minimum=assetMode?28:0;
    for(const row of rows){
      if(row.recipe)minimum+=3*57; // fixed PNG headers and chunk wrappers
      else for(const ch of channels)minimum+=required.get(row.key).entry.maps[ch].bytes;
      for(const key of row.recipe?row.report.sources:[]){
        const slot=required.get(key);slot.users=(slot.users??0)+1
      }
    }
    checkSize(minimum,o)
  }
  for(const [key,slot] of required)await verify(dir,key,slot,o);
  o.signal?.throwIfAborted();
  const credits=[...required.values()].map(s=>credit(s.entry)).join('\n');
  return {...plan,o,required,textureBytes,credits,catalog:[...required.keys()]}
}

async function decode(slot,signal){
  if(slot.source)return slot.source;
  const {width,height,decode:path}=slot,result={width,height};
  let sharp;
  try{sharp=(await import('sharp')).default}
  catch{fail(path,'editing a catalog image requires the optional sharp package','reference')}
  for(const [key,field] of [['color','albedo'],['normal','normal'],['arm','orm']]){
    signal?.throwIfAborted();
    try{
      const image=sharp(slot.data[key],{ignoreIcc:key!=='color',limitInputPixels:width*height});
      const info=await image.metadata();
      if((info.pages??1)!==1||(info.orientation??1)!==1||info.depth!=='uchar'||
         info.width!==width||info.height!==height)throw Error();
      const raw=await image.ensureAlpha().raw().toBuffer({resolveWithObject:true});
      if(raw.info.channels!==4||raw.data.length!==width*height*4)throw Error();
      result[field]=raw.data
    }catch{fail(path,'cannot decode '+key+' as a single upright 8-bit PBR image','reference')}
  }
  return slot.source=result
}
async function bake(row,plan){
  if(!row.recipe)return plan.required.get(row.key).data;
  const {o:{signal},required}=plan,sources=new Map();
  for(const key of row.report.sources)sources.set(key,await decode(required.get(key),signal));
  await yieldTurn();signal?.throwIfAborted();
  const handle=makeSurface(row.recipe,{sources});
  // The new maps own their pixels. Drop scans after the last consumer before
  // allocating PNG streams and the GLB container.
  for(const key of sources.keys()){
    const slot=required.get(key);
    if(--slot.users===0)slot.source=null
  }
  sources.clear();
  try{
    const bytes=await handle.images();
    signal?.throwIfAborted();
    return Object.fromEntries(channels.map(k=>[k,bytes.get(handle.maps[k])]))
  }finally{handle.dispose()}
}
function checkSize(bytes,o){
  if(bytes>o.maxBytes)limit('options.maxBytes','encoded output exceeds '+o.maxBytes+' bytes');
  return bytes
}

export async function authorSurface(recipe,options={}){
  const plan=await prepare(recipe,options,false),{o,catalog,credits,rows}=plan;
  const report={...rows[0].report,catalog,outputBytes:null};
  if(!o.emit)return {report,credits};
  const images=await bake(rows[0],plan);
  report.outputBytes=checkSize(channels.reduce((n,k)=>n+images[k].length,0),o);
  const sha256=Object.fromEntries(channels.map(k=>[k,digest(images[k])]));
  return {report,images,credits,sha256}
}

export async function authorAsset(recipe,options={}){
  const plan=await prepare(recipe,options,true),{o,catalog,stats,textureBytes,credits,rows}=plan;
  const surfaces=rows.map(row=>({key:row.key,original:!row.recipe,...row.report}));
  const report={...stats,textureBytes,surfaces,catalog,outputBytes:null};
  if(!o.emit)return {report,credits};
  const images=new Map(),textures=new Map(),cutouts=new Map();
  let asset,total=0;
  try{
    for(const row of rows){
      const bytes=await bake(row,plan),maps={};
      const repeat=row.recipe?.repeat??1;
      for(const key of channels){
        total=checkSize(total+bytes[key].length,o);
        // exportAsset needs only sampling metadata and the encoded bytes.
        // Decoded generated maps have already been released after each bake.
        const t=new Texture();
        t.name=row.key+' '+key;t.flipY=true;t.wrapS=t.wrapT=RepeatWrapping;
        if(Array.isArray(repeat))t.repeat.fromArray(repeat);else t.repeat.setScalar(repeat);
        if(key==='color')t.colorSpace=SRGBColorSpace;
        maps[key]=t;images.set(t,bytes[key])
      }
      if(row.recipe?.alphaTest)cutouts.set(maps.color,row.recipe.alphaTest);
      textures.set(row.key,maps)
    }
    plan.required.clear();o.signal?.throwIfAborted();
    asset=makeAsset(plan.asset,{...plan.geometry,textures});
    asset.root.traverse(node=>{
      const m=node.material;
      if(!m?.map)return;
      if(cutouts.has(m.map))m.alphaTest=cutouts.get(m.map);
      if(m.emissive?.getHex()&&m.emissiveIntensity>0)m.emissiveMap=m.map
    });
    const glb=await exportAsset(asset.root,{images,copyright:o.copyright??(credits||undefined)});
    o.signal?.throwIfAborted();
    report.outputBytes=checkSize(glb.length,o);
    return {report,credits,glb,sha256:digest(glb)}
  }finally{
    asset?.dispose();
    for(const t of images.keys())t.dispose()
  }
}
