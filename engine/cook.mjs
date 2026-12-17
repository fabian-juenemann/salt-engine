#!/usr/bin/env node
// Optional offline CLI. No user source is replaced or modified.
import {mkdir,readFile,writeFile,statfs,lstat,realpath} from 'node:fs/promises';
import {resolve,dirname,extname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {cookTexture,cookNormalArm,textureBytes} from './cooker.js';

async function newOutput(output,{minFreeBytes=0,compression='gzip'}){
  const dest=resolve(output);
  if(!Number.isSafeInteger(minFreeBytes)||minFreeBytes<0)throw RangeError('Invalid free-space reserve');
  if(!['gzip','raw'].includes(compression))throw TypeError('Expected gzip or raw compression');
  // Fail early on an existing destination, including a dangling symlink.
  // Exclusive creation below remains authoritative in case of a race.
  const exists=await lstat(dest).catch(e=>{if(e.code!=='ENOENT')throw e});
  if(exists)throw Object.assign(Error('Output directory already exists'),{code:'EEXIST'});
  return async(manifest,files)=>{
    files.push(['material.json',Buffer.from(JSON.stringify(manifest)+'\n')]);
    const avail=await statfs(dirname(dest));
    if(avail.bavail*avail.bsize<minFreeBytes+files.reduce((sum,[,b])=>sum+b.length,1048576))throw Error('Insufficient free space');
    await mkdir(dest,{recursive:false});
    for(const [file,bytes] of files)await writeFile(join(dest,file),bytes,{flag:'wx'});
    return manifest
  }
}
async function source(input,ignoreIcc){
  const origin=resolve(input),ext=extname(origin).toLowerCase();
  if(!['.png','.jpg','.jpeg','.webp','.avif'].includes(ext))throw Error('Use a PNG, JPEG, AVIF or WebP file');
  const sharp=(await import('sharp')).default,encoded=await readFile(origin);
  const info=await sharp(encoded).metadata();
  if((info.pages??1)!==1||info.depth!=='uchar'||(info.orientation??1)!==1||info.space!=='srgb'){
    throw Error('Use a single unrotated 8-bit sRGB image. The source has not been changed.')
  }
  const {data,info:{width,height}}=await sharp(encoded,{ignoreIcc}).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  return {data,width,height,encoded,ext,sharp,sha256:createHash('sha256').update(encoded).digest('hex')}
}
// PNG row prediction helps smooth fields but can inflate a grain tile.
// Check a dispersed sample first and compare the actual encoded lengths.
function tryFilters({data,width,height},bytes){
  if(bytes<8192||data.length>4*1024**2)return false;
  const across=width>1?4:0,down=height>1?width*4:0;
  let similar=0;
  function close(i,j){
    return Math.abs(data[i]-data[j])+Math.abs(data[i+1]-data[j+1])+Math.abs(data[i+2]-data[j+2])<=12
  }
  for(let k=1;k<=1024;k++){
    const p=Math.floor((Math.imul(k,0x9e3779b1)>>>0)*(width*height)/4294967296),i=4*p;
    if(across&&p%width&&close(i,i-across)||down&&p>=width&&close(i,i-down))similar++
  }
  return similar>512
}
export async function cookImage(input,output,settings={}){
  const save=await newOutput(output,settings),compression=settings.compression??'gzip';
  const {data,width,height,encoded,ext,sharp,sha256}=await source(input,settings.kind==='data');
  const {paint,grain,table,atlas,extra,...manifest}=cookTexture(data,width,height,settings);
  manifest.sourceSHA256=sha256;
  manifest.sourceFileBytes=encoded.length;
  const files=[];
  async function png(name,img){
    const {width,height,data}=img,file=name+'.png';
    const encode=adaptiveFiltering=>sharp(data,{raw:{width,height,channels:4}})
      .png({compressionLevel:9,adaptiveFiltering}).toBuffer();
    let out=await encode(false);
    if(tryFilters(img,out.length)){
      const alternative=await encode(true);
      if(alternative.length<out.length)out=alternative
    }
    files.push([file,out]);
    manifest[name]={file,width,height,bytes:out.length}
  }
  if(table||paint?.channels===1){
    // Binary avoids canvas premultiplication of the fourth index component.
    // Order and channel counts are fixed by the mode and checked on load.
    const maps=!table?{paint}:extra?{paint,table,atlas,extra}:{paint,table,atlas};
    for(const [name,{width,height,channels}] of Object.entries(maps)){
      manifest[name]={width,height,channels}
    }
    const raw=table?Buffer.concat(Object.values(maps).map(m=>m.data)):paint.data;
    const payload=compression==='gzip'?gzipSync(raw,{level:9}):raw;
    manifest.payload={file:'tables.bin',compression,rawBytes:raw.length,bytes:payload.length};
    files.push([manifest.payload.file,payload])
  }else if(paint){
    await png('paint',paint);
    if(grain)await png('grain',grain)
  }else{
    const file='original'+ext;
    files.push([file,encoded]);
    manifest.paint={file,width,height,bytes:encoded.length}
  }
  return save(manifest,files)
}

export async function cookNormalArmImages(normalInput,armInput,output,settings={}){
  const save=await newOutput(output,settings),compression=settings.compression??'gzip';
  const normal=await source(normalInput,true),arm=await source(armInput,true);
  if(normal.width!==arm.width||normal.height!==arm.height)throw Error('Normal and ARM dimensions must match');
  const {planes,...manifest}=cookNormalArm(normal.data,arm.data,normal.width,normal.height,settings);
  const files=[];
  manifest.sourceSHA256={normal:normal.sha256,arm:arm.sha256};
  manifest.sourceFileBytes=normal.encoded.length+arm.encoded.length;
  if(planes){
    const data=compression==='gzip'?gzipSync(planes,{level:6}):planes;
    if(compression==='raw'||data.length<manifest.sourceFileBytes){
      manifest.payload={file:'xyar.bin',compression,rawBytes:planes.length,bytes:data.length};
      files.push([manifest.payload.file,data])
    }else{
      manifest.mode='original';manifest.reason='transfer';manifest.bytes=manifest.sourceBytes;
      delete manifest.metal
    }
  }
  if(!manifest.payload)for(const [key,map] of Object.entries({normal,arm})){
    const file=key+map.ext;
    manifest[key]={file,width:map.width,height:map.height,bytes:map.encoded.length};
    files.push([file,map.encoded])
  }
  return save(manifest,files)
}
if(process.argv[1]&&pathToFileURL(await realpath(process.argv[1]).catch(()=>process.argv[1])).href===import.meta.url){
  const [input,output,...flags]=process.argv.slice(2);
  if(!input||!output)console.log('saltkit-cook texture.png new-folder [--data] [--exact] [--simple] [--full-trials] [--raw] [--budget=620x620]\nsaltkit-cook normal.png new-folder --arm=arm.png [--exact] [--raw]');
  else{
    const settings={};
    let arm;
    for(const flag of flags){
      if(flag==='--data')settings.kind='data';
      else if(flag==='--exact')settings.exactOnly=true;
      else if(flag==='--simple')settings.tables=false;
      else if(flag==='--full-trials')settings.fullTrials=true;
      else if(flag==='--raw')settings.compression='raw';
      else if(flag.startsWith('--arm=')&&flag.length>6)arm=flag.slice(6);
      else if(/^--budget=\d+x\d+$/.test(flag))settings.budgetBytes=textureBytes(...flag.slice(9).split('x').map(Number));
      else throw Error('Unknown option '+flag)
    }
    if(arm&&(settings.kind||settings.budgetBytes||settings.tables===false||settings.fullTrials))throw Error('The pair accepts only --exact and --raw');
    const manifest=arm?await cookNormalArmImages(input,arm,output,settings):await cookImage(input,output,settings);
    console.log(JSON.stringify(manifest,null,2))
  }
}
