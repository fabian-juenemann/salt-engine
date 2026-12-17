// Local Node storage. The only durable unit is an editable JSON document.
import {createHash,randomBytes} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,opendir,mkdir,rename,link,unlink,rmdir} from 'node:fs/promises';
import {join,resolve,parse,sep} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {patchScene} from './scene-graph.js';

const maxScene=2**20,maxFile=3*maxScene;
const validId=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(s)&&
  !/^(?:con|prn|aux|nul|com\d|lpt\d|constructor|prototype)$/.test(s);
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const nonce=()=>randomBytes(16).toString('hex');
const hash=data=>createHash('sha256').update(data).digest('hex');
const same=(a,b)=>a?.dev===b?.dev&&a?.ino===b?.ino;
const size=x=>Number.isSafeInteger(x)&&x>=0;
const json=data=>JSON.stringify(data,null,2);
const big={bigint:true};
const stat=async p=>{try{return await lstat(p,big)}catch(e){if(e.code!=='ENOENT')throw e}};

export class SceneStoreError extends Error{
  constructor(code,id,message,path=''){
    super(message);this.name='SceneStoreError';this.code=code;this.id=validId(id)?id:null;this.path=path
  }
  toJSON(){
    const {name,code,id,path,message}=this;
    return {name,code,id,path,message}
  }
}
function fail(code,id,message,path){throw new SceneStoreError(code,id,message,path)}
function unsafe(id){fail('unsafe',id,'Use a private local folder, ordinary directories and single-link regular files')}
function conflict(id){fail('conflict',id,'Scene changed. Read it again and apply the edit to its current token','/base')}
function freeze(x){
  if(x&&typeof x==='object'&&!Object.isFrozen(x)){
    for(const v of Object.values(x))freeze(v);
    Object.freeze(x)
  }
  return x
}
function options(o,allow,id=null){
  if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o)))
    fail('option',id,'Expected options');
  for(const key of Reflect.ownKeys(o)){
    if(!allow.includes(key)||!Object.hasOwn(Object.getOwnPropertyDescriptor(o,key),'value'))
      fail('option',id,'Use only '+allow.join(', ')+' as plain options')
  }
  if(o.signal!==undefined&&!(o.signal instanceof AbortSignal))fail('option',id,'Expected an AbortSignal','/signal');
  if(o.dryRun!==undefined&&typeof o.dryRun!=='boolean')fail('option',id,'Expected a boolean','/dryRun');
  return o
}
// Native filesystem diagnostics may include the user's absolute directory.
async function io(id,fn){
  try{return await fn()}catch(e){
    if(e?.syscall&&e.code)fail('io',id,'Local scene storage failed ('+e.code+')');
    throw e
  }
}
function checkId(id){
  if(!validId(id))fail('id',null,'Use 1 to 64 lowercase letters, digits, _ or -, starting with a letter or digit. Avoid device names','/id')
}

// Check each component before creating a descendant. Remember the opened
// directory identity so replacing the whole root invalidates this store.
async function directory(root,identity,signal){
  let p=parse(root).root,info;
  for(const part of root.slice(p.length).split(sep)){
    signal?.throwIfAborted();
    p=join(p,part);
    info=await stat(p);
    if(!info&&!identity){
      try{await mkdir(p,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
      info=await stat(p)
    }
    if(!info?.isDirectory()||info.isSymbolicLink())unsafe(null)
  }
  if(identity&&!same(identity,info))unsafe(null);
  return info
}

// A document can refer to a named model, texture or sound. It never grants
// authority to load a path, URL, data URI or embedded binary payload.
const external=/^(?:[a-z][a-z\d.+-]*:\/\/|(?:https?|file|blob|data|javascript):|[a-z]:[\\/]|~?\/)|\\|(?:^|\/)\.{1,2}(?:\/|$)|%(?:2f|5c|2e)|\.(?:glb|gltf|mp3|wav|ogg|flac|m4a|aac|opus|fbx|bin)(?:[?#]|$)/i;
const slot=/^(?:model|music|sound|audio|source|texture|map|normalMap|aoMap|roughnessMap|metalnessMap|emissiveMap|orm)$/i;
const payload=/^(?:src|url|uri|path|file|filename|base64|bytes|binary|blob|buffer|glb)$/i;
function resources(id,scene){
  function visit(x,p,k){
    if(typeof x==='string'){
      const value=x.trim();
      const badKey=slot.test(k)&&(value.length>256||/[:?%=]/.test(value)||
        value.includes('/')&&!/^[\w-]+\/[\w-]+$/.test(value)||/\.(?:png|webp|jpe?g|ktx2|hdr|exr|dds)$/i.test(value));
      if(badKey||external.test(value)||payload.test(k)||value.length>512&&/^[a-zA-Z0-9+/=_-]+$/.test(value))
        fail('resource',id,'Use a catalog key or a local name instead of a file, URL or encoded payload',p)
    }else if(x&&typeof x==='object'){
      if(Array.isArray(x)&&/^(?:audio|music|sound|glb|buffer|bytes|binary|blob|data|pcm|samples)$/i.test(k)&&typeof x[0]==='number')
        fail('resource',id,'Store media in a catalog and reference its key',p);
      for(const key of Object.keys(x))visit(x[key],p+'/'+key.replaceAll('~','~0').replaceAll('/','~1'),key)
    }
  }
  visit(scene,'','');
  if(Buffer.byteLength(json(scene))>maxScene)fail('limit',id,'The pretty-printed scene exceeds 1 MiB')
}
function seal({id,revision,generation,scene,inverse}){
  return hash(JSON.stringify([id,revision,generation,scene,inverse]))
}
function encode(id,revision,scene,inverse,previous){
  const doc={id,revision,generation:nonce(),scene,inverse};
  const bytes=()=>Buffer.from(json({...doc,seal:seal(doc)})+'\n');
  let data=bytes();
  if(data.length>maxFile&&previous){
    doc.inverse=[{op:'replace',path:'',value:previous}];data=bytes()
  }
  if(data.length>maxFile)fail('limit',id,'Scene and rollback information exceed 3 MiB');
  return {data,inverse:doc.inverse}
}
function decode(id,data){
  // Bound allocation before JSON.parse. Count containers and separators
  // outside strings, with room for a full scene and its inverse.
  let quoted=false,depth=0,parts=0;
  for(let i=0;i<data.length;i++){
    const b=data[i];
    if(quoted&&b===92){i++;continue}
    if(b===34)quoted=!quoted;
    if(quoted)continue;
    if(b===91||b===123){depth++;parts++}
    else if(b===93||b===125)depth--;
    else if(b===44)parts++;
    if(depth>56||parts>270336)fail('limit',id,'Scene document has too much nesting or too many entries')
  }
  let doc;
  try{doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))}
  catch{fail('corrupt',id,'Expected a complete UTF-8 scene document')}

  if(doc?.id!==id||!size(doc.revision)||!doc.revision||typeof doc.generation!=='string'||
      !/^[a-f0-9]{32}$/.test(doc.generation)||!digest(doc.seal)||!Object.hasOwn(doc,'scene')||
      !Array.isArray(doc.inverse)||doc.inverse.length>256||Object.keys(doc).length!==6)
    fail('corrupt',id,'Invalid scene envelope. Edit only the scene field');
  const {scene}=patchScene(doc.scene,[]);
  resources(id,scene);
  let manual;
  try{manual=doc.seal!==seal(doc)}catch{fail('corrupt',id,'Invalid undo information')}
  return {id,revision:doc.revision,scene,manual,inverse:manual?[]:doc.inverse}
}

async function validateDraft(validate,id,scene,signal){
  signal?.throwIfAborted();
  const result=validate?.(freeze(scene));
  let stop;
  try{
    const ok=signal&&typeof result?.then==='function'
      ?await Promise.race([result,new Promise((_,reject)=>{
        stop=()=>reject(signal.reason);
        if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true})
      })]):await result;
    signal?.throwIfAborted();
    if(ok===false)fail('validation',id,'The scene validator rejected this candidate')
  }finally{if(stop)signal.removeEventListener('abort',stop)}
}

// The owner name is unique even for overlapping requests from one PID.
// Cleanup never walks a tree or removes an unknown entry.
async function release(dir,identity,owner,c){
  // Windows can transiently deny removal while an observer still has a
  // handle open. Retry independently of cancellation, even after commit.
  for(let n=0;;n++){
    try{await c.guard();return await clearOwner(dir,identity,owner,c)}
    catch(e){
      if(n===4||!['EBUSY','EPERM','EACCES','EINTR','EMFILE','ENFILE','EIO'].includes(e.code))throw e;
      await delay(8<<n)
    }
  }
}
async function clearOwner(dir,identity,owner,{id,file}){
  const current=await stat(dir);
  if(!current||!same(current,identity))return;
  if(!current.isDirectory()||current.isSymbolicLink())unsafe(id);
  if(owner){
    const p=join(dir,owner),s=await stat(p);
    if(s){
      if(!s.isFile()||s.isSymbolicLink()||s.nlink>2n||s.nlink===2n&&!same(s,await stat(file)))unsafe(id);
      try{await unlink(p)}catch(e){if(e.code!=='ENOENT')throw e}
    }
  }
  try{await rmdir(dir)}catch(e){
    if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)&&same(await stat(dir),identity))throw e
  }
}

// Never take a lock from a live process because it was merely slow.
// Only a positively dead local PID or an already empty lock can be retired.
async function recover(c,lock=c.lock,expected){
  const {id}=c,info=await stat(lock);
  if(!info)return false;
  if(!info.isDirectory()||info.isSymbolicLink())unsafe(id);
  let owner;
  try{
    for await(const entry of await opendir(lock)){
      if(owner||!entry.isFile()||entry.isSymbolicLink())unsafe(id);
      owner=entry.name
    }
  }catch(e){if(e.code==='ENOENT')return false;throw e}
  if(expected&&owner&&expected!==owner)unsafe(id);
  owner??=expected;
  if(owner){
    const m=/^p([1-9]\d{0,9})-([a-f0-9]{32})$/.exec(owner);
    if(!m||+m[1]>2147483647)unsafe(id);
    try{process.kill(+m[1],0);return false}catch(e){if(e.code!=='ESRCH')return false}
  }
  await release(lock,info,owner,c);
  return true
}

// Read through a verified handle. An atomic replacement during open can
// change inode or link count. Retry instead of returning a mixed snapshot.
async function raw(c){
  const {file,id,signal}=c;
  await c.guard();
  for(let tries=0;tries<6;tries++){
    signal?.throwIfAborted();
    const before=await stat(file);
    if(!before)return null;
    if(!before.isFile()||before.isSymbolicLink())unsafe(id);
    if(before.nlink!==1n){
      // A killed creator can leave a second name for the committed inode.
      if(before.nlink!==2n||tries===5)unsafe(id);
      if(!c.dryRun)await recover(c);
      if(!(await stat(c.lock))&&(await stat(file))?.nlink===2n)unsafe(id);
      await delay(5,undefined,{signal});continue
    }
    if(before.size>maxFile)fail('limit',id,'Scene file exceeds 3 MiB');
    let f;
    try{
      f=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
      const info=await f.stat(big);
      if(!same(info,before)||info.nlink!==1n||info.size!==before.size)continue;
      const data=Buffer.alloc(Number(before.size)+1);
      let offset=0;
      while(offset<data.length){
        signal?.throwIfAborted();
        const {bytesRead}=await f.read(data,offset,data.length-offset,offset);
        if(!bytesRead)break;
        offset+=bytesRead
      }
      const end=await f.stat(big);
      if(end.nlink===1n&&end.mtimeNs===info.mtimeNs&&end.size===BigInt(offset)&&end.size===info.size){
        const latest=await stat(file);
        if(!same(latest,end)||latest.nlink!==1n||latest.mtimeNs!==end.mtimeNs||latest.size!==end.size)continue;
        signal?.throwIfAborted();
        return data.subarray(0,offset)
      }
    }catch(e){if(e.code!=='ENOENT')throw e}
    finally{await f?.close()}
  }
  conflict(id)
}

async function compare(c,base){
  const data=await raw(c);
  if(!base){if(data)fail('exists',c.id,'This scene already exists. Read it before editing')}
  else if(!data||c.token(data)!==base)conflict(c.id)
}

// Rename a prepared nonempty directory into the per-ID lock. Two writers
// cannot both occupy it. The payload is also the ownership marker.
async function publish(c,data,base){
  const {id,signal,file,lock}=c,owner='p'+process.pid+'-'+nonce();
  let dir=join(c.root,'.stage-'+id+'-'+owner),info,created=false;
  await c.guard();
  signal?.throwIfAborted();
  await mkdir(dir,{mode:0o700});
  try{
    info=await stat(dir);
    if(!info?.isDirectory()||info.isSymbolicLink())unsafe(id);
    const f=await open(join(dir,owner),'wx',0o600);
    let payload;
    created=true;
    try{
      await f.writeFile(data,{signal});await f.sync();payload=await f.stat(big)
    }finally{await f.close()}
    const until=performance.now()+3000;
    for(;;){
      await c.guard();
      signal?.throwIfAborted();
      try{await rename(dir,lock);dir=lock;break}
      catch(e){
        if(!['EEXIST','ENOTEMPTY','EPERM','EACCES','ENOTDIR','EBUSY'].includes(e.code))throw e;
        if(performance.now()>until)fail('busy',id,'Another process is publishing. Retry after reading the scene');
        if(!await recover(c)){
          await delay(12,undefined,{signal});
          await compare(c,base)
        }
      }
    }
    const source=join(lock,owner),s=await stat(source);
    if(!same(info,await stat(lock))||!same(s,payload)||s.nlink!==1n||s.size!==BigInt(data.length))unsafe(id);
    await compare(c,base);
    signal?.throwIfAborted();
    // Commit point. After this call succeeds, cancellation must not
    // misreport a visible change as aborted.
    if(base)await rename(source,file);
    else try{await link(source,file)}catch(e){
      if(e.code==='EEXIST')fail('exists',id,'This scene already exists');
      throw e
    }
  }finally{await release(dir,info,created?owner:null,c)}
}

export async function openSceneStore(root,input={}){
  const {validate,signal}=options(input,['validate','signal']);
  if(validate!==undefined&&typeof validate!=='function')fail('option',null,'Expected a validator','/validate');
  signal?.throwIfAborted();
  if(typeof root!=='string'||!root.trim()||/^(?:[\\/]{2}|[a-z]:(?![\\/])|[a-z]+:\/\/)|\0/i.test(root))
    fail('unsafe',null,'Choose a local directory');
  root=resolve(root);
  if(root===parse(root).root)unsafe(null);
  const identity=await io(null,()=>directory(root,null,signal));
  signal?.throwIfAborted();
  const guard=()=>directory(root,identity);
  const scope='salt-scene:1\0'+identity.dev+':'+identity.ino+'\0';
  function combined(s){
    const value=s&&signal?AbortSignal.any([s,signal]):s??signal;
    value?.throwIfAborted();
    return value
  }
  function context(id,s){
    checkId(id);
    return {id,root,guard,signal:combined(s),file:join(root,id+'.json'),lock:join(root,'.'+id+'.lock'),
      token:data=>createHash('sha256').update(scope+id+'\0').update(data).digest('hex')}
  }
  async function load(c,base){
    const data=await raw(c);
    if(!data)fail('missing',c.id,'Scene does not exist');
    const token=c.token(data);
    if(base&&token!==base)conflict(c.id);
    return {...decode(c.id,data),token}
  }
  async function list(o={}){
    const {offset=0,limit=50,signal:s}=options(o,['offset','limit','signal']),sig=combined(s);
    if(!size(offset)||!size(limit)||limit>256)fail('option',null,'Use a nonnegative offset and a limit of 0 to 256');
    await guard();
    const ids=[];
    let n=0;
    for await(const entry of await opendir(root)){
      sig?.throwIfAborted();
      if(++n>16384)fail('limit',null,'Use a folder with at most 16384 entries');
      const name=entry.name;
      if(name.endsWith('.json')&&entry.isFile()&&!entry.isSymbolicLink()&&validId(name.slice(0,-5)))
        ids.push(name.slice(0,-5))
    }
    return freeze({total:ids.length,offset,limit,items:ids.sort().slice(offset,offset+limit).map(id=>({id}))})
  }
  async function read(id,o={}){
    const c=context(id,options(o,['signal'],id).signal);
    const {inverse,...current}=await load(c);
    await validateDraft(validate,id,current.scene,c.signal);
    return freeze({...current,changed:[],canUndo:!!inverse.length,dryRun:false})
  }
  async function edit(id,kind,value,o){
    const create=kind==='create';
    const {base,signal:s,dryRun=false}=options(o,create?['signal','dryRun']:['base','signal','dryRun'],id);
    const c=context(id,s);
    c.dryRun=dryRun;
    if(!create&&!digest(base))fail('base',id,'Pass the exact token from read as base','/base');
    const current=create?null:await load(c,base);
    if(kind==='undo'&&!current.inverse.length)
      fail('undo',id,current.manual?'Manual edits invalidated the previous undo':'No change to undo');
    const draft=create?patchScene({},[{op:'replace',path:'',value}]):
      patchScene(current.scene,kind==='undo'?current.inverse:value,{revision:current.revision});
    const {scene,changed}=draft,revision=create?1:draft.revision;
    if(create)await compare(c);
    resources(id,scene);
    await validateDraft(validate,id,scene,c.signal);
    if(!create&&revision===current.revision){
      await compare(c,base);
      return freeze({id,scene,revision,token:base,changed,inverse:[],dryRun,
        canUndo:!!current.inverse.length,manual:current.manual})
    }
    const {data,inverse}=encode(id,revision,scene,create?[]:draft.inverse,current?.scene);
    const result=freeze({id,scene,revision,token:c.token(data),changed,inverse,
      dryRun,canUndo:!!inverse.length,manual:false});
    if(dryRun)await compare(c,base);
    else await publish(c,data,base);
    return result
  }
  return Object.freeze({
    list:o=>io(null,()=>list(o)),
    read:(id,o)=>io(id,()=>read(id,o)),
    create:(id,scene,o={})=>io(id,()=>edit(id,'create',scene,o)),
    patch:(id,ops,o={})=>io(id,()=>edit(id,'patch',ops,o)),
    undo:(id,o={})=>io(id,()=>edit(id,'undo',null,o)),
    recover:(id,o={})=>io(id,async()=>{
      const c=context(id,options(o,['signal'],id).signal);
      await guard();c.signal?.throwIfAborted();
      const prefix='.stage-'+id+'-';
      let recovered=await recover(c),n=0;
      for await(const entry of await opendir(root)){
        c.signal?.throwIfAborted();
        if(++n>16384)fail('limit',id,'Too many files for recovery');
        if(entry.name.startsWith(prefix)){
          const owner=entry.name.slice(prefix.length);
          if(/^p\d+-[a-f0-9]{32}$/.test(owner)&&await recover(c,join(root,entry.name),owner))recovered=true
        }
      }
      return freeze({id,recovered})
    })
  })
}
