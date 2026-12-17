// Host-owned Node storage for recordings. Callers name one inbox file or
// sound id. No paths, subprocesses, playback, tag extraction or network I/O.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,realpath,mkdir,open,opendir,rename,link,unlink} from 'node:fs/promises';
import {join,resolve,parse,sep} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {indexSounds} from './sound-search.js';

const MiB=1048576,big={bigint:true},kind='salt-project-sounds';
const digest=b=>createHash('sha256').update(b).digest('hex');
const validId=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(s)&&
  !/^(?:con|prn|aux|nul|com\d|lpt\d|constructor|prototype)$/.test(s);
const validFile=f=>typeof f==='string'&&/\.(?:mp3|wav)$/.test(f)&&validId(f.slice(0,-4));
export class ProjectSoundError extends Error{
  constructor(code,message,path=''){
    super(message);this.name='ProjectSoundError';this.code=code;this.path=path
  }
}
function fail(code,message,path){throw new ProjectSoundError(code,message,path)}
function unsafe(){fail('unsafe','Use a private local folder, ordinary directories and single-link regular files')}
function corrupt(){fail('corrupt','Project sound data changed or the private catalog is invalid')}
function audio(message){fail('format',message,'/file')}
function conflict(){fail('exists','This sound id or destination file already exists. Choose a new id','/id')}
function limit(key,n,unit=''){fail('limit','Exceeded '+key+' ('+n+unit+'). Use a smaller input or raise this host limit','/'+key)}
async function io(fn){
  try{return await fn()}catch(e){
    if(e?.syscall&&e.code)fail('io','Project sound storage failed ('+e.code+')');
    throw e
  }
}
function options(o,names){
  if(!o||![Object.prototype,null].includes(Object.getPrototypeOf(o))||
     Reflect.ownKeys(o).some(k=>!names.includes(k)||!Object.hasOwn(Object.getOwnPropertyDescriptor(o,k),'value')))
    fail('option','Use plain options from '+names.join(', '));
  if(o.signal!==undefined&&!(o.signal instanceof AbortSignal))fail('option','Expected an AbortSignal','/signal');
  return o
}
function key(id){
  if(typeof id==='string')id=id.replace(/^sound\//,'');
  if(!validId(id))fail('id','Use a lowercase local key with 1 to 64 letters, digits, hyphens or underscores. Avoid device names','/id');
  return id
}
function text(value,n,name){
  if(typeof value!=='string'||!value.trim()||value.length>n||/[\x00-\x1f\x7f]/.test(value))
    fail('metadata','Expected nonempty text up to '+n+' characters','/'+name);
  return value.trim()
}
const userFields=['file','id','title','tags','category','author','license','source','loop'];
const entryFields=new Set([...userFields,'bytes','duration','rate','channels','sha256']);
function metadata({file,id,title=id,category='sfx',tags=[],author='unspecified',license='private',
  source,loop=false}){
  if(!validFile(file))fail('file','Use an inbox basename like steps.wav or song.mp3','/file');
  if(!validId(id))fail('id','Use a local id like steps-01. Paths, prefixes and device names are invalid','/id');
  if(typeof loop!=='boolean')fail('metadata','Expected a boolean','/loop');
  if(!Array.isArray(tags)||tags.length>16)fail('metadata','Use up to 16 search tags','/tags');
  const words=Array.from(tags,(s,i)=>text(s,48,'tags/'+i));
  license=text(license,96,'license');author=text(author,128,'author');
  if(license!=='private'){
    if(author==='unspecified')fail('metadata','Provide the credited author for this license','/author');
    if(source===undefined)fail('metadata','Credit the source with local:filename or an HTTPS URL','/source')
  }else if(source===undefined)source='local:'+file;
  source=text(source,512,'source');
  if(source.startsWith('local:')){
    if(!validFile(source.slice(6)))fail('metadata','Expected local:filename.wav or local:filename.mp3','/source');
  }else{
    let url;
    try{url=new URL(source)}catch{}
    if(!url||url.protocol!=='https:'||url.username||url.password||!/^https:\/\//i.test(source)||source.includes('\\'))
      fail('metadata','Use a public HTTPS credit URL without credentials','/source')
  }
  return {id,file:id+file.slice(-4),title:text(title,128,'title'),category:text(category,48,'category'),
    tags:words,author,license,source,loop}
}

// Read RIFF chunks in order, accounting for the pad byte after odd sizes.
function wave(b){
  const tag=i=>b.toString('latin1',i,i+4);
  if(b.length<44||tag(0)!=='RIFF'||tag(8)!=='WAVE'||b.readUInt32LE(4)!==b.length-8)
    audio('Expected a complete RIFF/WAVE file');
  let rate,channels,align,bytes,chunks=0,floating=false;
  for(let i=12;i<b.length;){
    if(i+8>b.length||++chunks>4096)audio('Invalid WAV chunk table');
    const size=b.readUInt32LE(i+4),start=i+8,end=start+size+(size&1);
    if(end>b.length)audio('Truncated WAV chunk');
    if(tag(i)==='fmt '){
      if(rate||size<16||size===17||size>16&&b.readUInt16LE(start+16)!==size-18)
        audio('Invalid or duplicate WAV format chunk');
      let format=b.readUInt16LE(start);
      channels=b.readUInt16LE(start+2);rate=b.readUInt32LE(start+4);
      align=b.readUInt16LE(start+12);
      const bits=b.readUInt16LE(start+14);
      if(format===65534){
        if(size!==40||!b.readUInt16LE(start+18)||b.readUInt16LE(start+18)>bits||
            b.toString('hex',start+26,start+40)!=='000000001000800000aa00389b71')audio('Unsupported extensible WAV header');
        format=b.readUInt16LE(start+24)
      }
      if(!(format===1&&[8,16,24,32].includes(bits)||format===3&&bits===32)||channels<1||channels>2||
          rate<8000||rate>192000||align!==channels*bits/8||b.readUInt32LE(start+8)!==rate*align)
        audio('Expected mono or stereo WAV, 8 to 192 kHz, integer PCM or 32-bit float');
      floating=format===3
    }else if(tag(i)==='data'){
      if(!rate||!size||bytes||size%align)audio('Invalid WAV sample data');
      if(floating)for(let k=start;k<start+size;k+=4)
        if(!Number.isFinite(b.readFloatLE(k)))audio('WAV samples must be finite');
      bytes=size
    }
    i=end
  }
  if(!bytes)audio('Missing WAV data');
  return {rate,channels,duration:bytes/align/rate}
}

const rates=[44100,48000,32000],kbps=[[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160],
  [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]];
// Scan complete Layer III frames so changes in bit rate need no guess.
// Only use gapless timing when a first-frame tag agrees with the physical count.
function mp3(b){
  let i=0,end=b.length,rate,channels,samples=0,frames=0,declared=0,trim=0;
  if(b.toString('latin1',0,3)==='ID3'){
    if(end<10||b[3]<2||b[3]>4||b[4]===255||(b[5]&(255>>b[3]))||((b[6]|b[7]|b[8]|b[9])&128))
      audio('Invalid ID3v2 header');
    i=10+(b[6]<<21)+(b[7]<<14)+(b[8]<<7)+b[9];
    if(b[3]===4&&b[5]&16){
      if(b.toString('latin1',i,i+3)!=='3DI')audio('Missing ID3v2 footer');
      i+=10
    }
  }
  if(end>=128&&b.toString('latin1',end-128,end-125)==='TAG')end-=128;
  while(i<end){
    const v=b[i+1]>>3&3,full=v===3,bit=kbps[+full][b[i+2]>>4],ix=b[i+2]>>2&3;
    if(i+4>end||b[i]!==255||(b[i+1]&230)!==226||v===1||!bit||ix===3||(b[i+3]&3)===2)
      audio('Expected contiguous MPEG Layer III frames with standard bitrates');
    const hz=rates[ix]/(full?1:v===2?2:4),n=b[i+3]>>6===3?1:2;
    if(rate&&(hz!==rate||n!==channels))audio('MP3 sample rate or channels changed');
    rate=hz;channels=n;
    const next=i+Math.floor((full?144000:72000)*bit/hz)+(b[i+2]>>1&1);
    if(next>end)audio('Truncated MP3 frame');
    if(!frames){
      const offset=i+4+(full?(n===1?17:32):(n===1?9:17));
      if(offset+12<=next&&['Info','Xing'].includes(b.toString('latin1',offset,offset+4))){
        const flags=b.readUInt32BE(offset+4);
        if(flags&1){
          declared=b.readUInt32BE(offset+8);
          const enc=offset+12+(flags&2?4:0)+(flags&4?100:0)+(flags&8?4:0);
          trim=full?1152:576;
          if(enc+24<=next&&['LAME','Lavc','Lavf'].includes(b.toString('latin1',enc,enc+4))){
            const delay=b.readUIntBE(enc+21,3);
            trim+=(delay>>12)+(delay&4095)
          }
        }
      }
    }
    i=next;samples+=full?1152:576;frames++
  }
  if(i!==end||frames<2)audio('Expected at least two complete MP3 frames');
  if(declared===frames-1&&trim<samples)samples-=trim;
  return {rate,channels,duration:samples/rate}
}

const stat=async p=>{try{return await lstat(p,big)}catch(e){if(e.code!=='ENOENT')throw e}};
const same=(a,b)=>a&&b&&a.dev===b.dev&&a.ino===b.ino;
const unchanged=(a,b)=>same(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
const pathKey=p=>process.platform==='win32'?p.toLowerCase():p;
const canonical=async p=>pathKey(await realpath(p))===pathKey(p);

// Validate each existing component before creating a descendant. Pin the
// directory identities so moving a different project over this one fails.
async function folders(root,signal){
  if(typeof root!=='string'||!root.trim()||/^(?:[\\/]{2}|[a-z]:(?![\\/])|[a-z]+:\/\/)|\0/i.test(root))unsafe();
  root=resolve(root);
  let current=parse(root).root;
  if(root===current||root.slice(current.length).includes(':'))unsafe();
  const chain=[];
  for(const name of root.slice(current.length).split(sep))chain.push(current=join(current,name));
  const inbox=join(root,'inbox'),sounds=join(root,'sounds'),identities=new Map();
  async function check(path,create){
    let info=await stat(path);
    if(!info&&create){
      try{await mkdir(path,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
      info=await stat(path)
    }
    if(!info?.isDirectory()||info.isSymbolicLink()||!await canonical(path))unsafe();
    if(create)identities.set(path,info);
    else if(!same(info,identities.get(path)))unsafe()
  }
  for(const p of [...chain,inbox,sounds]){signal?.throwIfAborted();await check(p,true)}
  const guard=async which=>{
    for(const dir of chain)await check(dir,false);
    await check(which,false)
  };
  return {inbox,sounds,guard}
}
async function ordinary(path){
  const info=await stat(path);
  if(info&&(!info.isFile()||info.isSymbolicLink()||info.nlink!==1n||!await canonical(path)))unsafe();
  return info
}
async function bytesAt(dir,file,bound,guard,signal,optional=false,field='maxBytes'){
  signal?.throwIfAborted();await guard(dir);
  const path=join(dir,file),info=await ordinary(path);
  signal?.throwIfAborted();
  if(!info){
    if(optional)return null;
    fail('missing','The local audio file is missing','/file')
  }
  if(info.size>bound)limit(optional?'catalogBytes':field,bound,' bytes');
  const f=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    if(!unchanged(info,await f.stat(big)))unsafe();
    const bytes=Buffer.alloc(Number(info.size)),hash=createHash('sha256');
    for(let i=0;i<bytes.length;){
      signal?.throwIfAborted();
      const {bytesRead}=await f.read(bytes,i,Math.min(262144,bytes.length-i),i);
      if(!bytesRead)corrupt();
      hash.update(bytes.subarray(i,i+bytesRead));i+=bytesRead
    }
    await guard(dir);
    if(!unchanged(info,await f.stat(big))||!unchanged(info,await ordinary(path)))corrupt();
    signal?.throwIfAborted();
    return {bytes,info,sha256:hash.digest('hex')}
  }finally{await f.close()}
}
async function create(path,signal,guard,wait=false){
  const until=performance.now()+2400;
  let f;
  for(;;){
    await guard();signal?.throwIfAborted();
    try{f=await open(path,'wx',0o600);break}catch(e){
      if(e.code!=='EEXIST')throw e;
      if(!wait)conflict();
      const existing=await stat(path);
      if(existing&&(!existing.isFile()||existing.isSymbolicLink()))unsafe();
      if(performance.now()>=until)fail('busy','Another import is pending. Check the host before retrying');
      await delay(20,undefined,{signal})
    }
  }
  try{return {path,f,info:await f.stat(big)}}catch(e){await f.close();throw e}
}
async function write(target,bytes,signal){
  signal?.throwIfAborted();
  await target.f.writeFile(bytes,{signal});await target.f.sync();
  const after=await target.f.stat(big);
  if(!same(after,target.info)||after.nlink!==1n||after.size!==BigInt(bytes.length))unsafe();
  target.info=after;await target.f.close()
}
async function release(target,remove,guard,sounds){
  if(!target)return;
  await target.f.close();
  if(!remove)return;
  await guard(sounds);
  const info=await stat(target.path);
  if(same(info,target.info)&&info.isFile()&&!info.isSymbolicLink())await unlink(target.path)
}
function inspect(file,data,limits){
  const format=file.endsWith('.wav')?wave(data.bytes):mp3(data.bytes);
  if(format.duration>limits.maxDuration)limit('maxDuration',limits.maxDuration,' seconds');
  return {...format,bytes:data.bytes.length,sha256:data.sha256}
}

export async function openProjectSounds(root,input={}){
  const {reserved=[],maxEntries=128,maxBytes=8*MiB,maxTotalBytes=64*MiB,maxDuration=120,signal}=options(input,
    ['reserved','maxEntries','maxBytes','maxTotalBytes','maxDuration','signal']);
  for(const [name,n,cap] of [['maxEntries',maxEntries,1024],['maxBytes',maxBytes,256*MiB],
    ['maxTotalBytes',maxTotalBytes,8192*MiB],['maxDuration',maxDuration,86400]]){
    if(!(n>0&&n<=cap&&(name==='maxDuration'?Number.isFinite(n):Number.isSafeInteger(n))))
      fail('option','Expected positive '+name+' up to '+cap,'/'+name)
  }
  if(typeof reserved==='string'||typeof reserved?.[Symbol.iterator]!=='function')
    fail('option','Expected an iterable of reserved sound ids','/reserved');
  const blocked=new Set();
  for(const name of reserved)blocked.add(key(name));
  const available=id=>{if(blocked.has(id))fail('reserved','This id belongs to the installed sound library','/id')};
  const limits={maxDuration};
  const {inbox,sounds,guard}=await io(()=>folders(root,signal));
  const catalog='.project-sounds.json',file=join(sounds,catalog),stage=join(sounds,'.project-sounds.part');
  function cancellation(o){
    const user=options(o,['signal']).signal;
    const s=user&&signal?AbortSignal.any([signal,user]):user??signal;
    s?.throwIfAborted();return s
  }
  async function snapshot(s){
    let data;
    // During a first publication the manifest briefly has two local names.
    // Retry a concurrent replacement, keeping the same checks on every pass.
    for(let i=0;;i++){
      try{data=await bytesAt(sounds,catalog,4*MiB,guard,s,true);break}
      catch(e){
        if(i===2||!['unsafe','corrupt','ENOENT'].includes(e.code))throw e;
        await delay(8,undefined,{signal:s})
      }
    }
    if(!data)return {entries:[],total:0};
    // A valid envelope contains only the entries and tags arrays and
    // shallow objects. Reject pathological nesting before allocating them.
    let quoted=false,depth=0,parts=0;
    for(let i=0;i<data.bytes.length;i++){
      const ch=data.bytes[i];
      if(quoted&&ch===92){i++;continue}
      if(ch===34)quoted=!quoted;
      if(quoted)continue;
      if(ch===91||ch===123)depth++;
      if(ch===93||ch===125)depth--;
      if(ch===44)parts++;
      if(depth>4||parts>1024*34+4)corrupt()
    }
    let doc;
    try{doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data.bytes))}catch{corrupt()}
    if(doc?.version!==1||doc.kind!==kind||!Array.isArray(doc.entries)||Object.keys(doc).length!==4)corrupt();
    if(doc.entries.length>maxEntries)limit('maxEntries',maxEntries);
    let total=0,entries;
    try{
      if(doc.seal!==digest(JSON.stringify(doc.entries)))corrupt();
      for(const row of doc.entries){
        if(!row||!validId(row.id)||row.file!==metadata(row).file||!Array.isArray(row.tags)||
          !row.author||!row.source||!row.license||typeof row.loop!=='boolean'||typeof row.sha256!=='string'||
          !/^[a-f0-9]{64}$/.test(row.sha256)||row.channels>2||row.rate<8000||row.rate>192000||
          Object.keys(row).some(k=>!entryFields.has(k)))corrupt()
      }
      entries=[...indexSounds(doc.entries).entries.values()]
    }catch{corrupt()}
    for(const row of entries){
      available(row.id);total+=row.bytes;
      if(row.bytes>maxBytes)limit('maxBytes',maxBytes,' bytes');
      if(row.duration>maxDuration)limit('maxDuration',maxDuration,' seconds')
    }
    if(total>maxTotalBytes)limit('maxTotalBytes',maxTotalBytes,' bytes');
    return {entries,total,info:data.info}
  }

  async function incoming(o={}){
    const s=cancellation(o),rows=[];
    await guard(inbox);
    let count=0;
    for await(const d of await opendir(inbox)){
      s?.throwIfAborted();
      if(++count>4096)limit('inboxEntries',4096);
      if(!validFile(d.name)||!d.isFile()||d.isSymbolicLink())continue;
      const path=join(inbox,d.name),info=await stat(path);
      if(info?.isFile()&&info.nlink===1n&&!info.isSymbolicLink()&&await canonical(path))
        rows.push({file:d.name,bytes:Number(info.size)})
    }
    await guard(inbox);s?.throwIfAborted();
    return rows.sort((a,b)=>a.file<b.file?-1:1)
  }
  async function read(id,o={}){
    const s=cancellation(o);id=key(id);available(id);
    const entry=(await snapshot(s)).entries.find(e=>e.id===id);
    if(!entry)fail('missing','Unknown project sound id','/id');
    const data=await bytesAt(sounds,entry.file,maxBytes,guard,s);
    if(entry.sha256!==data.sha256||entry.bytes!==data.bytes.length)corrupt();
    const meta=inspect(entry.file,data,limits);
    if(entry.duration!==meta.duration||entry.rate!==meta.rate||entry.channels!==meta.channels)corrupt();
    return {entry,bytes:data.bytes}
  }
  async function add(request,o={}){
    const s=cancellation(o),args=options(request,[...userFields,'dryRun']);
    const {file:source,dryRun=false}=args;
    if(typeof dryRun!=='boolean')fail('option','Expected a boolean','/dryRun');
    const row=metadata({...args,id:args.id===undefined&&validFile(source)?source.slice(0,-4):args.id});
    available(row.id);
    const data=await bytesAt(inbox,source,Math.min(maxBytes,maxTotalBytes),guard,s,false,
      maxTotalBytes<maxBytes?'maxTotalBytes':'maxBytes');
    const fields={...row,...inspect(source,data,limits)};
    const entry=indexSounds([fields]).get(row.id);
    let ticket,media,committed=false;
    const verify=()=>guard(sounds);
    try{
      // The exclusive staging file is also the cross-process writer lock.
      // Dry runs take no lock and never write. Re-read inside the lock.
      if(!dryRun)ticket=await create(stage,s,verify,true);
      const old=await snapshot(s);
      s?.throwIfAborted();
      if(old.entries.some(e=>e.id===row.id)||await stat(join(sounds,row.id+'.wav'))||
         await stat(join(sounds,row.id+'.mp3')))conflict();
      if(old.entries.length>=maxEntries)limit('maxEntries',maxEntries);
      if(old.total+entry.bytes>maxTotalBytes)limit('maxTotalBytes',maxTotalBytes,' bytes');
      const entries=[...old.entries,entry].sort((a,b)=>a.id<b.id?-1:1);
      const manifest=Buffer.from(JSON.stringify({version:1,kind,entries,seal:digest(JSON.stringify(entries))})+'\n');
      if(manifest.length>4*MiB)limit('catalogBytes',4*MiB,' bytes');
      s?.throwIfAborted();
      if(!dryRun){
        await write(ticket,manifest,s);
        media=await create(join(sounds,entry.file),s,verify);
        await write(media,data.bytes,s);
        await verify();
        if(!unchanged(media.info,await ordinary(media.path))||!unchanged(ticket.info,await ordinary(stage)))unsafe();
        const latest=await ordinary(file);
        if(old.info?!unchanged(old.info,latest):latest)corrupt();
        s?.throwIfAborted();
        // Only a verified manifest managed by this project may be replaced.
        // On first publication link() fails if any other file won the race.
        if(old.info)await rename(stage,file);
        else await link(stage,file);
        committed=true
      }
      return {entry,dryRun}
    }finally{
      try{await release(media,!committed,guard,sounds)}
      finally{await release(ticket,true,guard,sounds)}
    }
  }
  return Object.freeze({
    inbox:o=>io(()=>incoming(o)),
    list:o=>io(async()=>(await snapshot(cancellation(o??{}))).entries),
    import:(request,o)=>io(()=>add(request,o)),
    read:(id,o)=>io(()=>read(id,o))
  })
}
