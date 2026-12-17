#!/usr/bin/env node
// Project-local MCP client. The only server entry point is the Salt CLI.
import {spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const server=fileURLToPath(new URL('../engine/ai.mjs',import.meta.url));
const MiB=1024**2,inputCap=2*MiB,outputCap=12*MiB,protocolVersion='2025-11-25';
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const label=x=>typeof x==='string'&&x.trim().length>0;
const error=(code,message,detail)=>Object.assign(new Error(message),{code,detail});
const cancelled=()=>Object.assign(error('ABORT_ERR','Salt request aborted.'),{name:'AbortError'});
const closed=()=>error('SALT_CLOSED','Salt connection closed.');
function checkTimeout(ms){
  if(!Number.isSafeInteger(ms)||ms<1||ms>3600000)throw error('SALT_TIMEOUT','Expected timeout in milliseconds from 1 to 3600000.')
}
function checkSignal(signal){
  if(signal!==undefined&&!(signal instanceof AbortSignal))throw error('SALT_SIGNAL','Expected an AbortSignal.');
  if(signal?.aborted)throw cancelled()
}

// Split before decoding so UTF-8 characters and large previews can cross pipe chunks.
function frames(receive){
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let scratch=Buffer.alloc(0),used=0;
  return chunk=>{
    for(let start=0;start<chunk.length;){
      const nl=chunk.indexOf(10,start),end=nl<0?chunk.length:nl,length=used+end-start;
      if(length>outputCap)throw error('SALT_LIMIT','MCP response exceeds 12 MiB.');
      if(used||nl<0){
        if(length>scratch.length){
          const next=Buffer.allocUnsafe(Math.min(outputCap,Math.max(1024,length,2*scratch.length)));
          scratch.copy(next,0,0,used);scratch=next
        }
        chunk.copy(scratch,used,start,end);used=length
      }
      if(nl<0)return;
      const bytes=used?scratch.subarray(0,used):chunk.subarray(start,end);
      used=0;if(scratch.length>65536)scratch=Buffer.alloc(0);
      receive(JSON.parse(decoder.decode(bytes)),length+1);
      start=nl+1
    }
  }
}

export async function connectSalt({root,catalog,project,meter=false,signal,timeout=90000,onEvent}={}){
  checkTimeout(timeout);checkSignal(signal);
  if(onEvent!==undefined&&typeof onEvent!=='function')throw error('SALT_INPUT','Expected an event callback.');
  const argv=[server,'mcp'];if(meter)argv.push('--meter');
  for(const [key,value] of Object.entries({root,catalog,project})){
    if(value===undefined)continue;
    if(!label(value)||value.includes('\0'))throw error('SALT_PATH','Expected a path for --'+key);
    argv.push('--'+key,value)
  }
  const child=spawn(process.execPath,argv,{stdio:'pipe',windowsHide:true,shell:false});
  const pending=new Map();
  let nextId=0,stopping=false,ended=false,diagnostic='',term,kill,release;
  const exited=new Promise(resolve=>{release=resolve});
  function event(type,fields){
    if(onEvent)try{onEvent({type,...fields})?.catch?.(()=>{})}catch{/* Observers cannot break the protocol. */}
  }
  function finish(job,value,failure,bytes){
    if(!pending.delete(job.id))return;
    clearTimeout(job.timer);job.signal?.removeEventListener('abort',job.abort);
    const code=failure?.code??(value?.isError?value.structuredContent?.code??'SALT_TOOL':undefined);
    event('response',{id:job.id,method:job.method,name:job.name,ms:performance.now()-job.start,ok:!failure&&!value?.isError,bytes,code});
    if(failure)job.reject(failure);else job.resolve(value)
  }
  function send(msg){
    let wire;
    try{wire=JSON.stringify({jsonrpc:'2.0',...msg})+'\n'}catch{throw error('SALT_INPUT','Expected JSON-serializable arguments.')}
    const size=Buffer.byteLength(wire);
    if(size>inputCap)throw error('SALT_LIMIT','MCP request exceeds 2 MiB.');
    if(child.stdin.writableLength+size>inputCap+65536)throw error('SALT_BUSY','Salt input is full. Await a response before retrying.');
    if(child.stdin.destroyed||child.stdin.writableEnded)throw closed();
    child.stdin.write(wire);return size
  }
  function cancel(job,reason){
    if(!pending.has(job.id)||job.cancelling)return;
    job.cancelling=true;
    if(job.method!=='initialize'&&!ended&&!child.stdin.destroyed){
      try{
        send({method:'notifications/cancelled',params:{requestId:job.id,reason:reason.message}});
        event('cancel',{id:job.id,method:job.method,name:job.name,code:reason.code})
      }catch{/* Still reject the local request if the pipe has already closed. */}
    }
    finish(job,undefined,reason)
  }
  function shutdown(reason){
    if(stopping)return exited;
    stopping=true;signal?.removeEventListener('abort',abort);
    for(const job of pending.values())cancel(job,reason);
    if(!ended){
      child.stdin.end();
      term=setTimeout(()=>child.kill('SIGTERM'),1250);
      kill=setTimeout(()=>{
        child.kill('SIGKILL');child.stdin.destroy();child.stdout.destroy();child.stderr.destroy()
      },2500)
    }
    return exited
  }
  const abort=()=>shutdown(cancelled()),close=()=>shutdown(closed());
  const failed=e=>shutdown(error(e.code??'SALT_PIPE','Salt process error. '+e.message));
  child.on('error',failed);child.stdout.on('error',failed);child.stderr.on('error',failed);
  child.stdin.on('error',e=>{if(e.code!=='EPIPE')failed(e)});
  child.stderr.setEncoding('utf8').on('data',s=>{diagnostic=(diagnostic+s).slice(-4096)});
  child.once('close',(code,why)=>{
    ended=true;clearTimeout(term);clearTimeout(kill);
    if(!stopping)shutdown(error('SALT_EXIT','Salt exited ('+(why??code)+'). '+diagnostic.trim()));
    event('close',{code,signal:why});release()
  });
  signal?.addEventListener('abort',abort,{once:true});
  const receive=frames((msg,bytes)=>{
    if(!object(msg)||msg.jsonrpc!=='2.0')throw error('SALT_PROTOCOL','Invalid JSON-RPC response.');
    if(msg.id===undefined&&label(msg.method))return;
    const job=pending.get(msg.id);
    if(!job){
      if(Number.isSafeInteger(msg.id)&&msg.id>0&&msg.id<=nextId)return; // Late reply to a cancelled request.
      throw error('SALT_PROTOCOL','Unexpected MCP response ID.')
    }
    if(object(msg.error)&&!('result' in msg)&&Number.isInteger(msg.error.code)&&label(msg.error.message))
      finish(job,undefined,error(msg.error.code,msg.error.message,msg.error.data),bytes);
    else if(object(msg.result)&&!('error' in msg))finish(job,msg.result,undefined,bytes);
    else throw error('SALT_PROTOCOL','Missing MCP result or error.')
  });
  child.stdout.on('data',chunk=>{
    if(stopping)return;
    try{receive(chunk)}catch(e){shutdown(e.code==='SALT_LIMIT'?e:error('SALT_PROTOCOL','Invalid Salt stdio response.'))}
  });
  async function request(method,params,{signal:local,timeout:ms=timeout}={}){
    checkSignal(local);checkTimeout(ms);
    if(stopping)throw closed();
    if(pending.size>=8)throw error('SALT_BUSY','Await one of the eight pending requests.');
    const id=++nextId,name=params.name;
    return new Promise((resolve,reject)=>{
      const job={id,method,name,signal:local,start:performance.now(),resolve,reject};
      pending.set(id,job);
      job.abort=()=>cancel(job,cancelled());
      let bytes;
      try{bytes=send({id,method,params})}catch(e){finish(job,undefined,e);return}
      if(!pending.has(id))return;
      local?.addEventListener('abort',job.abort,{once:true});
      job.timer=setTimeout(()=>cancel(job,error('ETIMEDOUT',method+' timed out after '+ms+' ms.')),ms);
      event('request',{method,id,name,bytes})
    })
  }
  try{
    const init=await request('initialize',{protocolVersion,capabilities:{},clientInfo:{name:'salt-client',version:'1'}});
    if(init.protocolVersion!==protocolVersion||!object(init.capabilities?.tools))
      throw error('SALT_PROTOCOL','Salt did not negotiate the requested MCP tool protocol.');
    if(stopping)throw closed();
    send({method:'notifications/initialized'});
    event('ready',{method:'notifications/initialized',protocolVersion,server:init.serverInfo})
  }catch(e){await close();throw e}

  async function list(key,options){
    const result=await request(key+'/list',{},options);
    if(!Array.isArray(result[key])||result.nextCursor)throw error('SALT_PROTOCOL','Expected one complete Salt '+key+' catalog.');
    return result[key]
  }
  async function raw(name,args={},options){
    if(!label(name)||!object(args))throw error('SALT_INPUT','Expected a tool name and an arguments object.');
    return request('tools/call',{name,arguments:args},options)
  }
  async function call(name,args,options){
    const result=await raw(name,args,options),data=result.structuredContent;
    if(result.isError)throw error(data?.code??'SALT_TOOL',data?.error??result.content?.find(x=>x.type==='text')?.text??'Salt tool failed.',data??result);
    if(data===undefined)throw error('SALT_CONTENT','Tool returned no structuredContent. Use raw() for media.',result);
    return data
  }
  return {call,raw,tools:options=>list('tools',options),resources:options=>list('resources',options),
    read:(uri,options)=>request('resources/read',{uri},options),close}
}

async function main(){
  const {values}=parseArgs({options:{root:{type:'string'},catalog:{type:'string'},project:{type:'string'},
    timeout:{type:'string'},help:{type:'boolean'}}});
  if(values.help){
    process.stdout.write('node tools/salt-client.mjs [--root DIR] [--catalog DIR] [--project PATH] [--timeout MS]\nstdin accepts {"name":"salt_guide","arguments":{}} or an array of calls.\n');return
  }
  const chunks=[];let bytes=0;
  for await(const chunk of process.stdin){
    bytes+=chunk.length;
    if(bytes>inputCap)throw error('SALT_LIMIT','CLI input exceeds 2 MiB.');
    chunks.push(chunk)
  }
  let body;
  try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}catch{
    throw error('SALT_INPUT','Expected a UTF-8 JSON request or array on stdin.')
  }
  const batch=Array.isArray(body),calls=batch?body:[body];
  if(!calls.length||calls.length>64||calls.some(x=>!object(x)||!label(x.name)||
      x.arguments!==undefined&&!object(x.arguments)||Object.keys(x).some(k=>k!=='name'&&k!=='arguments')))
    throw error('SALT_INPUT','Expected 1 to 64 calls with name and optional arguments.');
  if(values.timeout!==undefined)values.timeout=Number(values.timeout);
  const controller=new AbortController(),interrupt=()=>controller.abort();
  process.once('SIGINT',interrupt);
  let client;
  try{
    client=await connectSalt({...values,signal:controller.signal});
    const rows=[];let total=batch?2:0;
    for(const item of calls){
      let data;
      try{data=JSON.stringify(await client.call(item.name,item.arguments))}
      catch(e){if(batch){e.index=rows.length;e.tool=item.name}throw e}
      total+=Buffer.byteLength(data)+1;
      if(total>outputCap)throw error('SALT_LIMIT','CLI result exceeds 12 MiB. Request a smaller batch.');
      rows.push(data)
    }
    process.stdout.write((batch?'['+rows.join(',')+']':rows[0])+'\n')
  }finally{process.off('SIGINT',interrupt);await client?.close()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  process.stdout.on('error',e=>{
    if(e.code!=='EPIPE')process.stderr.write(JSON.stringify({code:e.code,error:'Cannot write CLI output.'})+'\n');
    process.exitCode=1
  });
  main().catch(e=>{
    const report={code:e.code??'SALT_CLIENT',error:e.message.slice(0,2048),index:e.index,tool:e.tool?.slice(0,128),detail:e.detail};
    if(Buffer.byteLength(JSON.stringify(report))>16384)delete report.detail;
    process.stderr.write(JSON.stringify(report)+'\n');process.exitCode=1
  })
}
