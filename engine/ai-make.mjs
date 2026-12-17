// Content-addressed local exports. Only the host chooses a project and shelf.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,mkdtemp,open,opendir,realpath,rename,rmdir,statfs,unlink} from 'node:fs/promises';
import {isAbsolute,join,parse,relative,resolve,sep} from 'node:path';
import {answer,choice,commonTool,fail,int,number,object} from './ai-library.mjs';

const MiB=1048576,big={bigint:true};
const schema=object({
  kind:choice('Defaults to model for a recipe with parts, otherwise texture.','model','texture'),
  recipe:{type:'object',description:'Model with parts, optional materials and surfaces, or one surface recipe. Use material/<id> from salt_assets for local scans. Empty tool arguments show examples.'},
  dryRun:{type:'boolean',default:true,description:'Check first. Only false publishes a GLB or three PNGs and credits inside the project.'},
  detail:number('Model tessellation multiplier. Default 1.',.125,4),
  maxTriangles:int('Model triangle budget including repeats.',1,1000000),
  maxPixels:int('Maximum pixels per surface.',1,2048**2),
  maxTextureBytes:int('Texture budget including mipmaps.',1,64*MiB),
  maxBytes:int('Encoded GLB or combined PNG byte limit, checked on export.',1,64*MiB)
});

function examples(){
  const finish={kind:'metal',size:128,color:'#b5803b',roughness:.36,seed:17,
    layers:[{pattern:'stamp',rows:['..#..','.###.','##.##','.###.','..#..'],color:'#193e43',metalness:0,height:-.04,size:.6}]};
  const plate={parts:[{name:'Marker',shape:'box',size:[.3,.3,.03],bevel:.008,segments:3,material:'brass'}]};
  const surfaces={brass:finish};
  return {
    model:{kind:'model',recipe:{...plate,surfaces},dryRun:true},
    texture:{kind:'texture',recipe:finish,dryRun:true},
    world:{kit:'world',version:1,name:'Harbour marker',materials:surfaces,assets:{plate},objects:{marker:{asset:'plate',at:[0,1,0]}}},
    help:'Reuse model or texture as the next arguments. In World, move surfaces to scene.materials and put the remaining model in scene.assets. Validate the scene with salt_scene plan.',
    export:'Repeat with dryRun false for private files under made/<hash>. Files are not added to the shared catalog.',
    lookup:'For scans, use salt_assets with kind material. Use an exact material/<id> as a part material or as the source of a texture. See salt_guide for asset-recipe and surface-recipe.'
  }
}

class MakeIssue extends Error{
  constructor(code,message,path){super(message);this.code=code;this.path=path}
}
function issue(code,message,path=''){throw new MakeIssue(code,message,path)}
const record=x=>x!==null&&typeof x==='object'&&[null,Object.prototype].includes(Object.getPrototypeOf(x));
function check(args){
  if(!record(args))issue('input','Expected a JSON object.');
  for(const key of Reflect.ownKeys(args)){
    if(!Object.hasOwn(schema.properties,key))issue('input','Unknown argument. Use tools/list for the accepted fields.');
    const {value}=Object.getOwnPropertyDescriptor(args,key),rule=schema.properties[key];
    if(rule.type==='object'?!record(value):rule.enum?!rule.enum.includes(value):
       rule.type==='boolean'?typeof value!=='boolean':
       !Number.isFinite(value)||value<rule.minimum||value>rule.maximum||rule.type==='integer'&&!Number.isSafeInteger(value))
      issue('input','Invalid '+key+'. Check its type and range in tools/list.','$.'+key)
  }
  if(!Object.hasOwn(args,'recipe'))issue('input','Supply a recipe or call with empty arguments for examples.','$.recipe');
  const kind=args.kind??(Object.hasOwn(args.recipe,'parts')?'model':'texture');
  // The compiler reads only used textures. Reject filenames even in unused
  // palette bindings so a later material switch cannot reinterpret a path.
  const palette=Object.getOwnPropertyDescriptor(args.recipe,'materials')?.value;
  if(record(palette))for(const key of Object.keys(palette)){
    const material=Object.getOwnPropertyDescriptor(palette,key)?.value;
    const value=record(material)?Object.getOwnPropertyDescriptor(material,'texture')?.value:null;
    if(typeof value==='string'&&/[\\/:\x00-\x1f]/.test(value)&&!/^material\/[A-Za-z0-9_-]{1,119}$/.test(value))
      issue('input','Use a named surface or an exact material/<id> texture.','$.recipe.materials')
  }
  if(kind==='texture'&&(args.detail!==undefined||args.maxTriangles!==undefined))
    issue('input','Use detail and maxTriangles for models only.','$.kind');
  return kind
}

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function bundle(result){
  const files=[];
  function add(key,name,bytes,sha256=sha(bytes)){files.push({key,name,bytes,sha256})}
  if(result.glb)add('model','model.glb',result.glb,result.sha256);
  else for(const channel of ['color','normal','arm'])add(channel,channel+'.png',result.images[channel],result.sha256[channel]);
  add('credits','credits.txt',Buffer.from((result.credits||'Generated from a Salt recipe. No catalog materials referenced.')+'\n'));
  const hash=sha(JSON.stringify(files.map(f=>[f.name,f.sha256])));
  return {files,hash}
}

const inspect=async path=>{
  try{return await lstat(path,big)}catch(e){if(e.code!=='ENOENT')throw e}
};
const same=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino;
function unsafe(){issue('unsafe','Use an ordinary private project directory without links.')}
function conflict(){issue('conflict','The existing export differs from its content hash. Inspect the project before retrying.')}
async function directory(path,expected){
  const s=await inspect(path);
  if(!s?.isDirectory()||s.isSymbolicLink()||expected&&!same(s,expected)||relative(path,await realpath(path)))unsafe();
  return s
}
async function project(root){
  let dir=parse(root).root;
  for(const p of root.slice(dir.length).split(sep)){
    dir=join(dir,p);
    if(!(await inspect(dir))?.isDirectory())unsafe()
  }
  return directory(root)
}

// Verify existing content against this exact bundle without loading a second
// copy into memory. A conflicting or incomplete export is never overwritten.
async function exists(dest,files,signal){
  const owner=await inspect(dest);
  if(!owner)return false;
  await directory(dest,owner);
  let count=0;
  for await(const e of await opendir(dest)){
    if(!files.some(f=>f.name===e.name))conflict();
    count++
  }
  if(count!==files.length)conflict();
  const chunk=Buffer.allocUnsafe(65536);
  for(const {name,bytes} of files){
    signal?.throwIfAborted();
    const path=join(dest,name),info=await inspect(path);
    if(!info?.isFile()||info.nlink!==1n||relative(path,await realpath(path)))unsafe();
    if(info.size!==BigInt(bytes.length))conflict();
    const fd=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
    try{
      if(!same(info,await fd.stat(big)))unsafe();
      for(let pos=0;pos<bytes.length;){
        signal?.throwIfAborted();
        const {bytesRead:n}=await fd.read(chunk,0,Math.min(chunk.length,bytes.length-pos),pos);
        if(!n||!chunk.subarray(0,n).equals(bytes.subarray(pos,pos+n)))conflict();
        pos+=n
      }
      const after=await fd.stat(big);
      if(after.size!==info.size||after.mtimeNs!==info.mtimeNs||!same(after,await inspect(path)))conflict()
    }finally{await fd.close()}
  }
  await directory(dest,owner);
  return true
}

async function publish(root,{hash,files},signal,diskFloor){
  signal?.throwIfAborted();
  const base=await project(root),made=join(root,'made'),dest=join(made,hash);
  signal?.throwIfAborted();
  try{await mkdir(made,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
  const parent=await directory(made);
  if(await exists(dest,files,signal))return true;
  const {bavail,bsize}=await statfs(made,big);
  const blocks=files.reduce((total,f)=>total+(BigInt(f.bytes.length)+bsize-1n)/bsize,1n);
  if((bavail-blocks)*bsize<BigInt(diskFloor))issue('space','The new bundle would exceed the host disk budget.');
  await directory(root,base);await directory(made,parent);signal?.throwIfAborted();
  const temp=await mkdtemp(join(made,'.pending-')),owner=await directory(temp),created=[];
  const guard=async()=>{
    await directory(root,base);await directory(made,parent);await directory(temp,owner)
  };
  let committed=false;
  try{
    for(const {name,bytes} of files){
      await guard();signal?.throwIfAborted();
      const path=join(temp,name),fd=await open(path,'wx',0o600);
      try{
        const info=await fd.stat(big);created.push({path,info});
        await fd.writeFile(bytes,{signal});
        const final=await fd.stat(big);
        if(final.size!==BigInt(bytes.length)||final.nlink!==1n||!same(info,await inspect(path)))unsafe()
      }finally{await fd.close()}
    }
    await guard();
    if(await exists(dest,files,signal))return true;
    signal?.throwIfAborted();
    try{await rename(temp,dest);committed=true;return false}
    catch(e){
      // Another host can publish identical bytes between our check and rename.
      if(await exists(dest,files,signal))return true;
      throw e
    }
  }finally{
    if(!committed){
      await guard();
      for(const {path,info} of created)if(same(info,await inspect(path)))await unlink(path);
      await rmdir(temp)
    }
  }
}

function problem(e){
  if(e instanceof MakeIssue)return fail(e.message,{code:e.code,path:e.path});
  if(['AssetRecipeError','SurfaceRecipeError'].includes(e?.name)){
    const path=e.path?.startsWith('options.')?'$.'+e.path.slice(8):'$.recipe'+(e.path??'$').slice(1);
    const reason=e.message.slice((e.path?.length??0)+2);
    if(!/(?:[a-z]:[\\/]|file:|https?:|\\\\|\.\.[\\/]|\/(?:home|Users|root|tmp|private|etc)\/)/i.test(path+' '+reason))
      return fail(reason.slice(0,480),{code:e.code,path:path.slice(0,512)})
    return fail('Use a local surface key or material/<id>. File paths and URLs cannot be loaded.',{code:'input',path:'$.recipe'})
  }
  return fail('Could not build or store the export. Check the private project, available space and local packages.',{code:'make'})
}

export function makeTools({root,library,diskFloor=128*MiB}){
  if(!Number.isSafeInteger(diskFloor)||diskFloor<0)throw TypeError('Expected a nonnegative host disk reserve in bytes.');
  if(typeof root!=='string'||!isAbsolute(root)||/^[/\\]{2}/.test(root)||resolve(root)===parse(resolve(root)).root)
    throw TypeError('Expected an absolute local project folder');
  const dir=resolve(root),catalogRoot=library?.catalogRoot??undefined;
  const tool=commonTool('salt_make',
    'Create a local GLB model or color, normal and ARM textures from a JSON recipe. Empty arguments give model, texture and World examples. Use dryRun false only to publish a content-addressed copy with credits.',
    schema,async(args,{signal})=>{
      try{
        if(record(args)&&Reflect.ownKeys(args).length===0)return answer(examples());
        const kind=check(args),{recipe,dryRun=true,kind:_,...limits}=args;
        const {authorAsset,authorSurface}=await import('./author-asset.mjs');
        const make=kind==='model'?authorAsset:authorSurface;
        const result=await make(recipe,{...limits,catalogRoot,signal,emit:!dryRun});
        const data={kind,dryRun,report:result.report,credits:result.credits};
        if(dryRun)return answer({...data,help:'Checked without writing. Repeat with dryRun false to encode and publish. Output bytes are known after encoding.'});
        const set=bundle(result),folder='made/'+set.hash;
        const reused=await publish(dir,set,signal,diskFloor);
        const files=Object.fromEntries(set.files.map(f=>[f.key,{path:folder+'/'+f.name,bytes:f.bytes.length,sha256:f.sha256}]));
        return answer({...data,hash:set.hash,directory:folder,reused,files})
      }catch(e){signal?.throwIfAborted();return problem(e)}
    });
  return [{...tool,annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}}]
}
