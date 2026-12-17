import fs from "node:fs/promises";
import { constants as fsConst } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { inspectSculta } from "./sculta-inspect.mjs";

const MAGIC = Buffer.from("SALTMOD1", "ascii");
const EXT = ".saltmodel", KEY_PREFIX = "sculta/";
const MAX_PROJECTS = 64, MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_SCRIPT_BYTES = 32 * 1024, MAX_HEADER_BYTES = 64 * 1024, MAX_TITLE_CHARS = 120;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
const DEVICE_RE = /^(?:con|prn|aux|nul|constructor|prototype|com[0-9]|lpt[0-9])$/;
const CTRL_RE = /[\x00-\x1f\x7f]/;
const locks = new Map();

const codedError = (msg, code) => Object.assign(new Error(msg), { code });
const assertSlug = (id) => { if (typeof id !== "string" || !SLUG_RE.test(id) || DEVICE_RE.test(id)) throw new RangeError("Invalid model id"); return id; };
const assertScript = (s) => { if (typeof s !== "string" || !s.trim() || !s.isWellFormed() || s.includes("\0") || Buffer.byteLength(s, "utf8") > MAX_SCRIPT_BYTES) throw new RangeError("Model script exceeds 32 KiB UTF-8 limit"); return s; };

function checkAbort(signal) {
  if (!signal?.aborted) return;
  if (typeof signal.throwIfAborted === "function") signal.throwIfAborted();
  throw Object.assign(new Error("Operation aborted"), { name: "AbortError" });
}
// Serialize mutations per root path to prevent concurrent duplicate or cap races.
async function withLock(key, signal, fn) {
  checkAbort(signal);
  const prev = locks.get(key) ?? Promise.resolve();
  let release;
  const cur = new Promise((r) => { release = r; });
  const next = prev.then(() => cur);
  locks.set(key, next);
  try { await prev; checkAbort(signal); return await fn(); }
  finally { release(); if (locks.get(key) === next) locks.delete(key); }
}
function assertTitle(title, fallbackId) {
  if (title === undefined || title === null) return fallbackId;
  if (typeof title !== "string") throw new TypeError("Model title must be a string");
  const clean = title.trim();
  if (!clean || clean.length > MAX_TITLE_CHARS || CTRL_RE.test(clean)) throw new RangeError("Invalid model title");
  return clean;
}
function buildEntry(h) {
  const key = KEY_PREFIX + h.id;
  return {
    id: h.id, key, file: `${key}.glb`, preview: `thumbs/${key}.webp`, category: "design", provider: "Sculta", source: "local:sculta-3d@0.4.6",
    license: "private", title: h.title, bytes: h.bytes, memory: h.memory, triangles: h.triangles,
    ...(h.bounds ? { bounds: h.bounds, size: h.size } : {}),
    parts: [...h.parts], sha256: h.sha256, approximate: Boolean(h.approximate),
  };
}
// Binary record: 8B magic + 4B header len + 4B payload len + UTF-8 JSON + GLB.
function encodeRecord(header, glb) {
  const hBuf = Buffer.from(JSON.stringify(header), "utf8");
  if (hBuf.byteLength > MAX_HEADER_BYTES) throw new RangeError("Model header exceeds limit");
  const prefix = Buffer.allocUnsafe(16);
  MAGIC.copy(prefix, 0); prefix.writeUInt32BE(hBuf.byteLength, 8); prefix.writeUInt32BE(glb.byteLength, 12);
  return Buffer.concat([prefix, hBuf, glb], 16 + hBuf.byteLength + glb.byteLength);
}
// Exclusive commit via private temp file + atomic hard link + unlink.
async function writeExclusive(realRoot, fileName, record, signal) {
  const finalPath = path.join(realRoot, fileName);
  if (path.dirname(finalPath) !== realRoot) throw new Error("Path escapes root");
  const tmpPath = path.join(realRoot, `.tmp-${crypto.randomBytes(12).toString("hex")}`);
  const fh = await fs.open(tmpPath, fsConst.O_CREAT | fsConst.O_EXCL | fsConst.O_WRONLY | (fsConst.O_NOFOLLOW || 0), 0o600);
  let closed = false;
  try {
    checkAbort(signal);
    await fh.writeFile(record); await fh.sync(); await fh.close(); closed = true;
    checkAbort(signal);
    await fs.link(tmpPath, finalPath);
  } catch (err) { throw err?.code === "EEXIST" ? codedError("Model already exists", "EEXIST") : err; }
  finally { if (!closed) await fh.close().catch(() => {}); await fs.unlink(tmpPath).catch(() => {}); }
}


// Trust the authoring root selected by the host. A tool call can only
// supply a slug, never an input file, output file or directory.
export function openProjectModels(folder,{reserved=[],maxTotalBytes=64*1024*1024}={}){
  if(typeof folder!=='string'||!folder.trim()||!Number.isSafeInteger(maxTotalBytes)||maxTotalBytes<1)
    throw Error('Invalid project model settings');
  const root=path.resolve(folder),base=path.dirname(root),taken=new Set(reserved),cache=new Map();
  if(root===base)throw Error('Use a folder inside a private project');
  function idOf(value){
    const id=assertSlug(value);
    if(taken.has(KEY_PREFIX+id))throw Error('This model ID is reserved by the catalog');
    return id
  }
  async function check(create=false){
    try{
      if(await fs.realpath(base)!==base)throw Error('Invalid model parent');
      if(create)await fs.mkdir(root,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e});
      if(!(await fs.lstat(root)).isDirectory()||await fs.realpath(root)!==root)throw Error('Invalid model folder');
      return true
    }catch(e){if(!create&&e.code==='ENOENT')return false;throw e}
  }
  async function inspect(id){
    const file=path.join(root,id+EXT);
    const st=await fs.lstat(file,{bigint:true});
    if(!st.isFile()||st.nlink!==1n||st.size<16n||st.size>MAX_FILE_BYTES+MAX_HEADER_BYTES+16||
      await fs.realpath(file)!==file)throw Error('Use an unlinked, ordinary model record');
    return {file,id,size:Number(st.size),stamp:stamp(st)}
  }
  function stamp(st){return [st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join('/')}
  async function snapshot(signal){
    const items=[];
    let bytes=0;
    if(await check()){
      const dir=await fs.opendir(root);
      for await(const file of dir){
        checkAbort(signal);
        if(!file.name.endsWith(EXT))continue;
        const row=await inspect(idOf(file.name.slice(0,-EXT.length)));
        bytes+=row.size;
        items.push(row);
        if(items.length>MAX_PROJECTS||bytes>maxTotalBytes)throw Error('Model storage limit reached')
      }
    }
    return {items,bytes}
  }
  async function decode({file,id,size,stamp:signature},signal){
    checkAbort(signal);
    const fd=await fs.open(file,fsConst.O_RDONLY|(fsConst.O_NOFOLLOW||0)|(fsConst.O_NONBLOCK||0));
    const buffer=Buffer.alloc(size);
    try{
      if(stamp(await fd.stat({bigint:true}))!==signature)throw Error('Model replaced');
      let offset=0;
      while(offset<size){
        checkAbort(signal);
        const {bytesRead}=await fd.read(buffer,offset,size-offset,offset);
        if(!bytesRead)throw Error('Incomplete model record');
        offset+=bytesRead
      }
      if(stamp(await fd.stat({bigint:true}))!==signature)throw Error('Model changed')
    }finally{await fd.close()}
    const n=buffer.readUInt32BE(8);
    if(!buffer.subarray(0,8).equals(MAGIC)||!n||n>MAX_HEADER_BYTES||16+n+buffer.readUInt32BE(12)!==size)
      throw Error('Invalid model header');
    const h=JSON.parse(buffer.toString('utf8',16,16+n));
    if(h?.id!==id||h.v!==1||typeof h.scene!=='boolean')throw Error('Invalid model metadata');
    const data=buffer.subarray(16+n),info=inspectSculta(data);
    if(h.sha256!==info.sha256)throw Error('Project GLB failed integrity check');
    const entry=buildEntry({id,title:assertTitle(h.title,id),...info});
    return {entry,data,script:assertScript(h.script),scene:h.scene}
  }
  async function read(id,{signal}={}){
    checkAbort(signal);
    if(!await check())throw Error('Model not found');
    return decode(await inspect(idOf(id)),signal)
  }
  async function list({signal}={}){
    const {items}=await snapshot(signal),rows=[];
    const keep=new Set(items.map(x=>x.id));
    for(const id of cache.keys())if(!keep.has(id))cache.delete(id);
    for(const row of items){
      checkAbort(signal);
      if(cache.get(row.id)?.stamp!==row.stamp)
        cache.set(row.id,{stamp:row.stamp,entry:(await decode(row,signal)).entry});
      rows.push(structuredClone(cache.get(row.id).entry))
    }
    return rows.sort((a,b)=>a.key.localeCompare(b.key,'en'))
  }
  async function add({id,title,script,data,scene=true,dryRun=true},{signal}={}){
    checkAbort(signal);idOf(id);assertScript(script);
    if(typeof scene!=='boolean'||typeof dryRun!=='boolean'||!Buffer.isBuffer(data))throw Error('Expected model data and boolean switches');
    const info=inspectSculta(data),h={id,title:assertTitle(title,id),...info};
    const record=encodeRecord({v:1,id,title:h.title,script,scene,sha256:info.sha256},data);
    return withLock(root,signal,async()=>{
      const {items,bytes}=await snapshot(signal);
      if(items.some(r=>r.id===id))throw codedError('Model already exists','EEXIST');
      if(items.length>=MAX_PROJECTS||bytes+record.length>maxTotalBytes)throw Error('Model storage limit reached');
      if(!dryRun){
        await check(true);
        await writeExclusive(root,id+EXT,record,signal)
      }
      return {entry:buildEntry(h),dryRun}
    })
  }
  return {list,read,add}
}
