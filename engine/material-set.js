import {mipBytes} from './image-bank.js';
import {materialSize} from './material-library.js';

/** Resolve one channel, preserving the source aspect ratio and never upscaling. */
export function materialChannel(library,id,channel='color',limit=1024,key=id){
  if(typeof id!=='string'||!['color','normal','arm'].includes(channel))throw RangeError('Invalid material channel');
  const data=library.entries.get(id.startsWith('material/')?id.slice(9):id);
  if(!data)throw RangeError('Unknown material '+id);
  const {width,height}=materialSize(data,limit).maps[channel];
  return {key,file:library.url(data.maps[channel].file),width,height,srgb:channel==='color',repeat:true,anisotropy:4}
}

// A single role can occur in multiple assemblies. Keep its largest view.
// Validate the plan before acquiring the first lease.
function plan(requests){
  const jobs=new Map();
  for(const {key,file,width,height=width,srgb=true,repeat=false,anisotropy=1} of requests){
    if(typeof key!=='string'||!key||!(typeof file==='string'&&file||file instanceof URL)||
        typeof srgb!=='boolean'||typeof repeat!=='boolean'||!Number.isFinite(anisotropy)||anisotropy<1)
      throw RangeError('Invalid material request');
    const bytes=mipBytes(width,height);
    const prev=jobs.get(key);
    if(prev&&(String(file)!==String(prev.file)||srgb!==prev.srgb||repeat!==prev.repeat||
       (width-prev.width)*(height-prev.height)<0))throw RangeError('Conflicting material role '+key);
    if(prev&&prev.bytes>=bytes){prev.anisotropy=Math.max(prev.anisotropy,anisotropy);continue}
    jobs.set(key,{key,file,width,height,srgb,repeat,bytes,anisotropy:Math.max(prev?.anisotropy??1,anisotropy)})
  }
  return Array.from(jobs.values())
}

export async function loadMaterialSet(bank,requests,{signal,parallel=3}={}){
  if(!Number.isInteger(parallel)||parallel<1||parallel>16)throw RangeError('Invalid material parallelism');
  signal?.throwIfAborted();
  const jobs=plan(requests),maps=Object.create(null),leases=[],images=new Set();
  const controller=new AbortController(),cancel=()=>controller.abort(signal.reason);
  let index=0,bytes=0;
  function dispose(){
    for(const lease of leases)lease.release();
    leases.length=0;images.clear();
    for(const key of Object.keys(maps))delete maps[key]
  }
  async function pump(){
    try{
      while(index<jobs.length){
        controller.signal.throwIfAborted();
        const job=jobs[index++],{file,key,width,height,srgb,repeat,anisotropy}=job;
        const lease=bank.acquire(file,{width,height,srgb,wrapX:repeat,wrapY:repeat,signal:controller.signal});
        leases.push(lease);
        const texture=await lease.ready;
        controller.signal.throwIfAborted();
        if(!images.has(texture)){images.add(texture);bytes+=job.bytes}
        texture.anisotropy=Math.max(texture.anisotropy,anisotropy);
        maps[key]=texture
      }
    }catch(error){controller.abort(error);throw error}
  }
  signal?.addEventListener('abort',cancel,{once:true});
  try{
    await Promise.all(Array.from({length:Math.min(parallel,jobs.length)},pump));
    controller.signal.throwIfAborted();
    return {maps,bytes,dispose}
  }catch(e){
    dispose();throw e
  }finally{signal?.removeEventListener('abort',cancel)}
}
