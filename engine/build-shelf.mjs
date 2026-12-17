// Private Node build adapter. The caller owns staging, publication and disk
// policy. Only media selected by exact library keys cross this boundary.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {join,parse,resolve} from 'node:path';
import {indexSounds} from './sound-search.js';

const MiB=1048576,big={bigint:true};
const openFlags=constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
const sha=data=>createHash('sha256').update(data).digest('hex');
const pathKey=p=>process.platform==='win32'?p.toLowerCase():p;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const unchanged=(a,b)=>same(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
const segment=/^[a-z0-9][a-z0-9_-]{0,127}$/;
const device=/^(?:con|aux|nul|prn|com\d|lpt\d|constructor|prototype)$/i;
const picture=/^[a-z0-9_-]+\.(?:png|webp|jpe?g|avif)$/i;
const audio=/^[a-z0-9_-]+\.(?:wav|mp3|ogg|opus|m4a|flac|webm)$/;
const channels=['color','normal','arm'];
// The decoder executes in the exported app. Only ship the same bytes as
// the Three.js r187 dependency of this engine, even with a custom shelf.
const basis={
  'basis_transcoder.js':'8478b5b6d6b74e7d3082b89f6417321d8d1dc0307f2b30d4484bb11b441696a1',
  'basis_transcoder.wasm':'6cf17dc889352c42e9acf8897107978d127005fe3386c36a0e3845e27967630a',
  'LICENSE.txt':null,'NOTICE.txt':null
};

function fail(message){
  throw Object.assign(new TypeError(message),{path:'$.assets'})
}
function parts(key){
  if(typeof key!=='string')fail('Expected an asset key');
  const ids=key.split('/');
  if(ids.length!==2||ids.some(x=>!segment.test(x)||device.test(x)))fail('Invalid asset key');
  return ids
}
function checkFile(file,pattern){
  if(typeof file!=='string'||!pattern.test(file)||device.test(file.split('.')[0]))fail('Invalid local media filename')
}
function declared(row){
  if(!Number.isSafeInteger(row?.bytes)||row.bytes<1||typeof row.sha256!=='string'||!/^[a-f0-9]{64}$/.test(row.sha256))
    fail('Expected media byte count and SHA-256');
  return row
}
function verify(data,record,name){
  if(record?.bytes!==undefined&&record.bytes!==data.byteLength||record?.sha256&&sha(data)!==record.sha256)
    fail('Media failed integrity check for '+name)
}

// Match the atlas importer: buffers and images live in the GLB. Three's
// GLTFLoader can otherwise fetch URIs after export. Check the framing too:
// a later JSON chunk could supersede a previously checked first chunk.
function embeddedGLB(data,name){
  const invalid=()=>fail('Invalid or non-embedded GLB for '+name);
  if(data.length<20||data.readUInt32LE(0)!==0x46546c67||data.readUInt32LE(4)!==2||
     data.readUInt32LE(8)!==data.length||data.readUInt32LE(16)!==0x4e4f534a)invalid();
  const length=data.readUInt32LE(12),end=20+length;
  if(length>8*MiB||end>data.length||data.length%4||length%4)invalid();
  if(end!==data.length&&(end+8>data.length||data.readUInt32LE(end+4)!==0x004e4942||
     data.readUInt32LE(end)!==data.length-end-8))invalid();
  let json;
  try{json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(20,end)))}
  catch{invalid()}
  if(json?.asset?.version!=='2.0')invalid();
  for(const rows of [json.images,json.buffers]){
    if(rows!==undefined&&(!Array.isArray(rows)||rows.some(row=>!row||typeof row!=='object'||row.uri!==undefined)))invalid()
  }
}

// Host-selected roots can contain legitimate hardlinked shelf files. Reject
// symlinks, junctions and substituted directories. Pin the opened file and
// verify its identity again after the bounded read, before passing bytes on.
function sourceReader(base,signal){
  if(typeof base!=='string'||!base.trim()||/^(?:[\\/]{2}|[a-z]:(?![\\/])|[a-z]+:\/\/)|\0/i.test(base))fail('Expected a local catalog root');
  const root=resolve(base),dirs=new Map();
  if(root===parse(root).root||root.slice(parse(root).root.length).includes(':'))fail('Invalid catalog root');
  async function guard(folders){
    let path=root;
    for(const folder of ['',...folders]){
      if(folder)path=join(path,folder);
      const info=await lstat(path,big);
      if(!info.isDirectory()||info.isSymbolicLink()||pathKey(await realpath(path))!==pathKey(path)||
         dirs.has(path)&&!same(dirs.get(path),info))fail('Unsafe or changed shelf directory');
      dirs.set(path,info)
    }
  }
  return async(name,record,optional=false)=>{
    signal?.throwIfAborted();
    const folders=name.split('/'),file=folders.pop();
    checkFile(file,/^[a-z0-9_-]+\.[a-z0-9]+$/i);
    if(folders.some(f=>!segment.test(f)||device.test(f)))fail('Invalid media directory');
    const path=join(root,...folders,file);
    let known=false;
    try{
      await guard(folders);
      const info=await lstat(path,big);known=true;
      const size=Number(info.size);
      if(!info.isFile()||info.isSymbolicLink()||pathKey(await realpath(path))!==pathKey(path)||
         size<1||size>64*MiB||record?.bytes!==undefined&&size!==record.bytes)
        fail('Invalid shelf file or byte count for '+name);
      const handle=await open(path,openFlags);
      try{
        if(!unchanged(info,await handle.stat(big)))fail('Shelf file changed before reading');
        signal?.throwIfAborted();
        const data=Buffer.allocUnsafeSlow(size);
        for(let i=0;i<size;){
          signal?.throwIfAborted();
          const {bytesRead}=await handle.read(data,i,Math.min(256*1024,size-i),i);
          if(!bytesRead)fail('Incomplete shelf file');
          i+=bytesRead
        }
        await guard(folders);
        if(!unchanged(info,await handle.stat(big))||!unchanged(info,await lstat(path,big)))
          fail('Shelf file changed during reading');
        signal?.throwIfAborted();verify(data,record,name);
        return data
      }finally{await handle.close()}
    }catch(error){
      signal?.throwIfAborted();
      if(optional&&!known&&error.code==='ENOENT')return null;
      if(error.syscall)fail('Cannot read local shelf file '+name);
      throw error
    }
  }
}

function credit(key,row){
  const line=v=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f]/g,' ').trim():'';
  const authors=Array.isArray(row.authors)?row.authors:[],photos=Array.isArray(row.photography)?row.photography:[];
  const creators=[...new Set([...authors,...photos].map(line).filter(Boolean))].join(', ');
  return [key,row.title,row.sourceTitle,row.author,creators,row.provider,row.license||'License unspecified',
    row.licenseUrl,row.source,row.changes,row.archive,row.collection,row.collectionLicenseUrl]
    .map(line).filter(Boolean).join(' | ')
}

// Strip synthetic search fields. Originals are shared with the host's index.
function selected(raw,key,kind,id){
  if(!raw||raw.kind!==undefined&&raw.kind!==kind||raw.key!==undefined&&raw.key!==key)
    fail('Missing or mismatched asset '+key);
  const row={...raw};delete row.kind;
  if(kind==='model'){
    if(key.includes('_')||row.key!==key||row.file!==key+'.glb'||!Number.isSafeInteger(row.memory)||row.memory<1)
      fail('Invalid GLB entry for '+key);
    row.preview??='thumbs/'+key+'.webp';
    if(row.preview!=='thumbs/'+key+'.webp')fail('Invalid GLB preview for '+key);
    return declared(row)
  }
  delete row.key;
  if(row.id!==id)fail('Mismatched asset id for '+key);
  if(kind==='sound'){
    checkFile(row.file,audio);
    indexSounds([row]);
    return declared(row)
  }
  if(row.preview!==undefined)checkFile(row.preview,picture);
  const maps={};
  for(const name of channels){
    const map=declared(row.maps?.[name]);
    checkFile(map.file,picture);
    if(![map.width,map.height].every(n=>Number.isInteger(n)&&n>=1&&n<=16384))
      fail('Invalid material dimensions for '+key);
    maps[name]={...map}
  }
  row.maps=maps;
  return row
}

// The host supplies the set of built-in sound IDs from before its project
// sounds were indexed. Project files are read exclusively via its adapter.
export async function buildShelf(keys,{library,models,sounds,reserved,signal,put}){
  signal?.throwIfAborted();
  if(!Array.isArray(keys)&&!(keys instanceof Set)||typeof put!=='function')fail('Expected asset keys and a build writer');
  const chosen=[...new Set(keys)],entries={assets:[],materials:[],sounds:[]};
  const credits=[],project=[],localModels=[],sent=new Map();
  let bytes=0,read,index,decoder=false;

  async function send(name,data){
    signal?.throwIfAborted();
    await put(name,data);
    signal?.throwIfAborted();
    bytes+=data.byteLength
  }
  async function copy(name,record,optional=false){
    const lower=name.toLowerCase(),prev=sent.get(lower);
    if(prev){
      if(prev.name!==name||prev.hash!==record?.sha256||prev.bytes!==record?.bytes)
        fail('Conflicting media references for '+name);
      return
    }
    read??=sourceReader(library.catalogRoot,signal);
    const data=await read(name,record,optional);
    if(!data)return;
    if(name.endsWith('.glb'))embeddedGLB(data,name);
    await send(name,data);
    sent.set(lower,{name,hash:record?.sha256,bytes:record?.bytes})
  }
  for(const key of chosen){
    signal?.throwIfAborted();
    const [group,id]=parts(key),kind=group==='sound'||group==='material'?group:'model';
    if(kind==='sound'&&typeof reserved?.has!=='function')fail('Expected built-in sound IDs');
    const local=kind==='sound'&&!reserved.has(id);
    let raw,data;
    const privateModel=group==='sculta'&&models&&library.getAssets().get(key)?.source==='local:sculta-3d@0.4.6';
    if(privateModel){
      const loaded=await models.read(id,{signal});
      signal?.throwIfAborted();
      raw=loaded.entry;data=loaded.data;
      if(raw.sha256!==library.getAssets().get(key)?.sha256)fail('Model changed during build')
    }else if(local){
      if(typeof sounds?.read!=='function')fail('No project sound available for '+key);
      const result=await sounds.read(id,{signal});
      signal?.throwIfAborted();
      raw=result?.entry;data=result?.bytes;
      if(!(data instanceof Uint8Array))fail('Invalid project sound bytes')
    }else{
      index??=library.getAssets();
      raw=index.get(key)
    }
    const row=selected(raw,key,kind,id);
    if(kind==='sound'){
      const name='sounds/'+row.file;
      if(local){
        verify(data,row,name);
        await send(name,Buffer.isBuffer(data)?data:Buffer.from(data));
        project.push(key)
      }else await copy(name,row);
      entries.sounds.push(row)
    }else if(kind==='material'){
      for(const map of Object.values(row.maps))await copy('materials/'+map.file,map);
      if(row.preview)await copy('materials/'+row.preview);
      entries.materials.push(row)
    }else{
      if(privateModel){
        const name='assets/'+row.file;
        verify(data,row,name);embeddedGLB(data,name);
        await send(name,data);localModels.push(key)
      }else{
        await copy('assets/'+row.file,row);
        await copy('assets/'+row.preview,null,true)
      }
      decoder||=!!row.ktx;
      entries.assets.push(row)
    }
    credits.push(credit(key,row))
  }

  if(decoder){
    for(const [name,sha256] of Object.entries(basis))await copy('assets/basis/'+name,{sha256});
    credits.push('Basis Universal | Binomial LLC | Apache-2.0 | https://github.com/BinomialLLC/basis_universal | assets/basis/LICENSE.txt | assets/basis/NOTICE.txt')
  }
  // Emit the same small material manifest for all runtime quality paths.
  for(const [folder,rows] of Object.entries(entries)){
    if(!rows.length)continue;
    const doc={version:1,entries:rows};
    if(folder==='materials'&&rows.every(row=>row.license==='CC0-1.0'))
      doc.license='https://creativecommons.org/publicdomain/zero/1.0/';
    const buffer=Buffer.from(JSON.stringify(doc));
    await send(folder+'/catalog.json',buffer);
    if(folder==='materials'){
      await send('materials/view.json',buffer);
      await send('materials/lab.json',buffer)
    }
  }
  return {bytes,keys:chosen,credits:credits.join('\n'),private:project,...(localModels.length?{localModels}:{})}
}
