// Content-addressed local exports. Only the host chooses a root or supplies
// trusted renderer code. Scene edits never select an output pathname.
import {createHash} from 'node:crypto';
import {join,dirname,relative,resolve,parse,sep} from 'node:path';
import {mkdir,lstat,readFile,writeFile,readdir,unlink,rmdir,rename,mkdtemp,statfs} from 'node:fs/promises';
import {buildRenderer} from './build-kit.mjs';
import {buildShelf} from './build-shelf.mjs';
import {commonTool,string,choice,int,number,answer,object,fail,packageRoot} from './ai-library.mjs';

const MiB=1048576;
const hash=b=>createHash('sha256').update(b).digest('hex');
const validName=/^[a-z0-9][a-z0-9_. -]{0,127}$/i;
const info=path=>lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e});
const unsafe=()=>{throw Error('Choose a private project folder without links or conflicting files.')};
async function directory(path,create=false){
  let s=await info(path);
  if(!s&&create){
    await mkdir(path,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});
    s=await info(path)
  }
  if(!s?.isDirectory()||s.isSymbolicLink())unsafe();
  return s
}
async function checkRoot(path){
  let current=parse(path).root;
  for(const name of path.slice(current.length).split(sep))await directory(current=join(current,name))
}
async function verify(dir,records,signal){
  let count=0;
  async function walk(rel){
    const base=join(dir,rel);
    await directory(base);
    for(const entry of await readdir(base,{withFileTypes:true})){
      signal?.throwIfAborted();
      if(!validName.test(entry.name))unsafe();
      const name=rel+entry.name;
      if(entry.isDirectory()&&!entry.isSymbolicLink()){
        if(!records.some(([s])=>s.startsWith(name+'/')))unsafe();
        await walk(name+'/');continue
      }
      const record=records.find(([s])=>s===name),file=join(dir,name);
      if(!record||!entry.isFile())unsafe();
      const f=await info(file);
      if(!f?.isFile()||f.nlink!==1||f.size!==record[1]||hash(await readFile(file))!==record[2])
        throw Error('A previously generated build has changed. Choose a new scene ID.');
      count++
    }
  }
  await walk('');
  if(count!==records.length)throw Error('Incomplete build. Choose a new scene ID.')
}

async function emit(ctx,snapshot,signal){
  const {plan,root,library,models,sounds,reserved,kits,meter}=ctx;
  const {scene,id,revision,token}=snapshot;
  const summary=plan(scene),kit=kits.get(scene.kit),name=kit.name;
  await checkRoot(root);
  const target=join(root,'builds');
  await directory(target,true);
  const fs=await statfs(target);
  const limit=Math.min(192*MiB,fs.bavail*fs.bsize-ctx.diskFloor);
  if(limit<MiB)throw Error('Project export would exceed its disk budget.');
  const temp=await mkdtemp(join(target,'.salt-'));
  if(dirname(temp)!==target)unsafe();
  const identity=await directory(temp);
  const records=[],paths=new Set(),dirs=new Set([temp]),files=[];
  let bytes=0,published=false;
  async function guard(){
    const s=await directory(temp);
    if(s.ino!==identity.ino||s.dev!==identity.dev)unsafe()
  }
  async function put(rel,data){
    signal?.throwIfAborted();
    const parts=rel.split('/');
    if(!parts.length||parts.length>14||parts.some(s=>!validName.test(s)||/[. ]$/.test(s)||/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(s)))unsafe();
    const key=rel.toLowerCase(),path=resolve(temp,rel);
    if(!path.startsWith(temp+sep)||paths.has(key)||files.length>=2048)unsafe();
    if(typeof data==='string')data=Buffer.from(data);
    if(!(data instanceof Uint8Array))throw TypeError('Expected encoded file data.');
    bytes+=data.byteLength;
    if(bytes>limit)throw Error('Build exceeds 192 MiB or remaining disk budget. Select fewer catalog keys.');
    await guard();
    let folder=temp;
    for(const part of parts.slice(0,-1)){
      folder=join(folder,part);
      await directory(folder,!dirs.has(folder));dirs.add(folder)
    }
    await writeFile(path,data,{flag:'wx',mode:0o600});files.push(path);
    paths.add(key);records.push([rel,data.byteLength,hash(data)])
  }
  try{
    await buildRenderer(kit,scene,{put,signal,meter});
    const shelf=await buildShelf(summary.assets,{library,models,sounds,reserved,signal,put});
    await put('CREDITS.txt','Salt local scene. Check individual licenses before sharing.\n'+
      (shelf.localModels?.length?'Private local models included: '+shelf.localModels.join(', ')+'\n':'')+
      (shelf.private.length?'Project recordings included: '+shelf.private.join(', ')+'\n':'')+
      shelf.credits+'\nRenderer media credits accompany files in '+name+'/media/.\n');
    const notice=join(packageRoot,'NOTICE.txt');
    if((await info(notice))?.isFile())await put('NOTICE.txt',await readFile(notice));
    await put('index.html','<!doctype html><meta charset="utf-8"><title>Salt</title><meta http-equiv="refresh" content="0;url=./'+name+'/"><a href="./'+name+'/">Open scene</a>');
    records.sort((a,b)=>a[0]<b[0]?-1:1);
    const digest=hash(JSON.stringify(records));
    const key=id+'-'+digest.slice(0,20),dest=join(target,key);
    if(dirname(dest)!==target)unsafe();
    signal?.throwIfAborted();
    const current=await ctx.store.read(id,{signal});
    if(current.token!==token)throw Error('Scene changed during build. Read a fresh token and retry.');
    await checkRoot(target);
    await guard();
    if(!await info(dest)){
      try{await rename(temp,dest);published=true}
      catch(e){if(!await info(dest))throw e}
    }
    if(!published)await verify(dest,records,signal);
    return {dir:dest,records,summary:{id,token,revision,kit:name,digest,bytes,files:records.length,
      directory:'builds/'+key,page:name+'/',entry:'builds/'+key+'/'+name+'/index.html',
      media:shelf.keys,projectRecordings:shelf.private,...(shelf.localModels?.length?{projectModels:shelf.localModels}:{}),mediaBytes:shelf.bytes,
      how:'Serve directory over local HTTP and open page. Keep CREDITS.txt, NOTICE.txt and individual media terms.'}}
  }finally{
    if(!published){
      await checkRoot(target);await guard();
      for(const path of files.reverse()){
        await checkRoot(dirname(path));await unlink(path)
      }
      for(const dir of [...dirs].reverse())await rmdir(dir)
    }
  }
}

const identity={
 id:string('Saved scene ID.',64),
 base:string('Token of the exact saved scene revision from salt_scene read, create or patch.',64)
};
export function buildTools(ctx){
  let tail=Promise.resolve(),previous;
  function exclusive(task){
    const job=tail.then(task);
    tail=job.catch(()=>{});
    return job
  }
  async function prepare(args,signal,reuse=false){
    try{await ctx.refresh(signal)}
    catch(e){if(e.name==='ProjectSoundError')return fail(e.message,{path:e.path,code:e.code});throw e}
    const saved=await ctx.store.read(args.id,{signal});
    if(saved.token!==args.base)return fail('Scene changed. Read the scene and pass its current token as base.',{code:'conflict',revision:saved.revision});
    if(reuse&&previous?.summary.token===args.base){
      await checkRoot(previous.dir);await verify(previous.dir,previous.records,signal);
      return previous
    }
    previous=await emit(ctx,saved,signal);
    return previous
  }
  function tool(name,description,props,run){
    const t=commonTool(name,description,object({...identity,...props},['id','base']),(args,{signal})=>exclusive(async()=>{
      signal?.throwIfAborted();
      return run(args,signal)
    }));
    return {...t,annotations:{...t.annotations,readOnlyHint:false}}
  }
  async function capture(args,signal){
    const {at,width,height,mode,focus,trigger,after}=args;
    if((width??800)*(height??450)>2073600)return fail('Preview exceeds 2073600 pixels.',{code:'size'});
    const {captureBuild,CaptureError,checkCaptureAction}=await import('./project-capture.mjs');
    try{
      checkCaptureAction(trigger,after);
      const r=await prepare(args,signal,true);
      if(r.isError)return r;
      const {id,token,digest,kit:page}=r.summary;
      const {image,mimeType,report}=await captureBuild(r.dir,
        {page,at,width,height,mode,focus,trigger,after,signal,timeout:60000});
      const data={id,token,digest,...report};
      return answer(data,[{type:'text',text:JSON.stringify(data)},{type:'image',mimeType,data:Buffer.from(image).toString('base64')}])
    }catch(e){
      if(e instanceof CaptureError)return fail(e.message,{code:e.code,path:e.path});
      throw e
    }
  }
  return [
    tool('salt_build','Export a saved scene to a private, content-addressed static website with only its referenced media, credits and local scripts. Serve the returned directory. No deployment.',
      {},async(args,signal)=>{
        const r=await prepare(args,signal);
        return r.isError?r:answer(r.summary)
      }),
    tool('salt_capture','Inspect a saved scene in a local browser. Returns a JPEG or PNG and diagnostics. Builds the revision if needed. Use trigger and after to test one kit action, then inspect the resulting frame with focus.',
      {at:number('Requested time, in seconds.',0,86400),mode:choice('Output image format.','jpeg','png'),
       width:int('Default 800, at most 2073600 total pixels.',1,2048),height:int('Default 450.',1,2048),
       trigger:{...string('Tap target or event ID in a supporting kit, e.g. solar. ASCII letters, digits, underscores and hyphens.'),minLength:1},
       after:number('Simulated seconds after trigger. Requires trigger and defaults to zero.',0,10),
       focus:object({x:number('From left.',0,1),y:number('From top.',0,1)},['x','y'])},capture)
  ]
}
