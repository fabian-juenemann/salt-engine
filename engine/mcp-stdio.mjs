// Local MCP stdio for trusted, explicitly registered tools. No HTTP, path resolution or dynamic code.
import {Buffer} from 'node:buffer';

const current='2026-07-28',legacy=['2025-11-25','2025-06-18'],versions=[current,...legacy];
const prefix='io.modelcontextprotocol/',versionKey=prefix+'protocolVersion',capsKey=prefix+'clientCapabilities';
const MiB=1024**2,catalogCache={ttlMs:60000,cacheScope:'private'};
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const string=x=>typeof x==='string',label=x=>string(x)&&x.trim().length>0;
const validId=x=>Number.isSafeInteger(x)||string(x)&&x.length<=256&&Buffer.byteLength(JSON.stringify(x))<=256;
const identity=x=>record(x)&&label(x.name)&&label(x.version);
const error=(code,message,data)=>({error:{code,message,data}});
const invalid=message=>error(-32602,message);
const internal=()=>error(-32603,'MCP handler failed or returned an invalid result.');
const overLimit=()=>error(-32603,'MCP result exceeds size or structure limits. Request fewer results or reduce the preview size.');
const text=value=>({type:'text',text:value});
function check(ok,message){if(!ok)throw new TypeError(message)}

// Incoming bytes were capped by the framer. For local output, stop oversized
// data early. The final JSON byte check includes punctuation and escaping.
function bounded(root,bytes){
  let remaining=100000;
  const incoming=bytes===undefined;
  function walk(x,depth){
    if(depth>64||--remaining<0)return false;
    if(string(x))return incoming||(bytes-=Buffer.byteLength(x))>=0;
    if(x===null||typeof x==='boolean')return incoming||(bytes-=x===false?5:4)>=0;
    if(Number.isFinite(x))return incoming||--bytes>=0;
    if(typeof x!=='object'||!incoming&&typeof x.toJSON==='function')return false;
    if(Array.isArray(x)){
      if(x.length>remaining)return false;
      for(let i=0;i<x.length;i++)if(!walk(x[i],depth+1))return false;
      return true
    }
    for(const k in x)if(Object.hasOwn(x,k)&&x[k]!==undefined){
      if(!incoming&&(bytes-=Buffer.byteLength(k))<0||!walk(x[k],depth+1))return false
    }
    return true
  }
  return walk(root,0)
}

// JSON Schema 2020-12 authoring subset. Reject unsupported rules on registration
// and never dereference external $ref values.
const keywords=new Set(('$schema $comment title description default examples deprecated readOnly writeOnly '+
  'type const enum minLength maxLength minimum maximum exclusiveMinimum exclusiveMaximum '+
  'minItems maxItems items properties additionalProperties required minProperties maxProperties').split(' '));
const kinds=new Map([
  ['object',record],['array',Array.isArray],['string',string],['integer',Number.isInteger],
  ['number',Number.isFinite],['boolean',v=>typeof v==='boolean'],['null',v=>v===null]
]);
const scalar=x=>x===null||string(x)||Number.isFinite(x)||typeof x==='boolean';
const bounds=['minLength','maxLength','minItems','maxItems','minProperties','maxProperties'];
function schema(root,name){
  let left=2048;
  function verify(s,depth){
    if(typeof s==='boolean')return;
    check(record(s)&&depth<32&&--left>=0,'Invalid or too large schema for '+name);
    for(const k of Object.keys(s))check(keywords.has(k),'Unsupported schema keyword '+k+' in '+name);
    const ok=condition=>check(condition,'Invalid schema for '+name);
    if('$schema' in s)ok(s.$schema==='https://json-schema.org/draft/2020-12/schema');
    for(const k of ['title','description','$comment'])if(k in s)ok(string(s[k]));
    for(const k of ['readOnly','writeOnly','deprecated'])if(k in s)ok(typeof s[k]==='boolean');
    if('examples' in s)ok(Array.isArray(s.examples));
    if('type' in s)ok(kinds.has(s.type));
    if('const' in s)ok(scalar(s.const));
    if('enum' in s)ok(Array.isArray(s.enum)&&s.enum.length>0&&s.enum.length<=256&&s.enum.every(scalar));
    if('required' in s)ok(Array.isArray(s.required)&&s.required.every(string)&&new Set(s.required).size===s.required.length);
    for(const k of bounds)if(k in s)ok(Number.isSafeInteger(s[k])&&s[k]>=0);
    for(const k of ['minimum','maximum','exclusiveMinimum','exclusiveMaximum'])if(k in s)ok(Number.isFinite(s[k]));
    if('properties' in s){ok(record(s.properties));for(const child of Object.values(s.properties))verify(child,depth+1)}
    for(const k of ['additionalProperties','items'])if(k in s)verify(s[k],depth+1)
  }
  check(root?.type==='object'&&bounded(root,MiB),'An object schema is required for '+name);
  verify(root,0)
}
const part=k=>/^[a-zA-Z_]\w{0,47}$/.test(k)?'.'+k:'['+JSON.stringify(k.slice(0,48))+']';
function issue(s,x,path='$'){
  if(s===false)return path+' is not allowed';
  if(!s||s===true)return;
  if(s.type&&!kinds.get(s.type)(x))return path+' must be '+s.type;
  if('const' in s&&s.const!==x)return path+' must be '+JSON.stringify(s.const).slice(0,96);
  if(s.enum&&!s.enum.includes(x))return path+' must be one of '+JSON.stringify(s.enum).slice(0,240);
  if(typeof x==='number'){
    if(x<s.minimum)return path+' must be at least '+s.minimum;
    if(x>s.maximum)return path+' must be at most '+s.maximum;
    if(x<=s.exclusiveMinimum)return path+' must be greater than '+s.exclusiveMinimum;
    if(x>=s.exclusiveMaximum)return path+' must be less than '+s.exclusiveMaximum;
  }
  if(string(x)&&(s.minLength!==undefined||s.maxLength!==undefined)){
    // A code point occupies one or two UTF-16 units. Count only ambiguous cases.
    const min=s.minLength??0,max=s.maxLength??Infinity;
    let n=x.length;
    if(n>=min&&n<=2*max&&(n>max||n<2*min-1)){
      n=0;
      for(const _ of x)if(++n>max)break
    }
    if(n>max)return path+' exceeds '+max+' characters';
    if(n<min)return path+' needs at least '+min+' characters'
  }
  if(Array.isArray(x)){
    if(x.length<s.minItems||x.length>s.maxItems)return path+' expects '+(s.minItems??0)+' to '+(s.maxItems??'unlimited')+' items';
    if(s.items!==undefined)for(let i=0;i<x.length;i++){
      const e=issue(s.items,x[i],path+'['+i+']');if(e)return e
    }
  }
  if(record(x)){
    const keys=Object.keys(x);
    if(keys.length<s.minProperties||keys.length>s.maxProperties)return path+' has an invalid number of fields';
    for(const k of s.required??[])if(!Object.hasOwn(x,k))return path+part(k)+' is required';
    for(const k of keys){
      const child=s.properties&&Object.hasOwn(s.properties,k)?s.properties[k]:s.additionalProperties;
      const e=issue(child,x[k],path+part(k));if(e)return e
    }
  }
}
function catalog(tools,resources){
  const calls=new Map(),reads=new Map(),list=[],files=[];
  for(const {run,name,title,description,inputSchema,annotations,outputSchema} of tools){
    check(string(name)&&/^[A-Za-z0-9._-]{1,128}$/.test(name)&&!calls.has(name)&&typeof run==='function','Invalid or duplicate MCP tool '+name);
    check(label(description)&&(title===undefined||label(title))&&(annotations===undefined||record(annotations)),'Invalid MCP tool metadata '+name);
    if(annotations){
      if('title' in annotations)check(label(annotations.title),'Invalid annotation title for '+name);
      for(const k of ['readOnlyHint','destructiveHint','idempotentHint','openWorldHint'])
        if(k in annotations)check(typeof annotations[k]==='boolean','Invalid '+k+' for '+name)
    }
    const entry=structuredClone({name,title,description,inputSchema,annotations,outputSchema});
    schema(entry.inputSchema,name);
    if(outputSchema!==undefined)schema(entry.outputSchema,name);
    list.push(entry);
    calls.set(name,{run,...entry})
  }
  for(const {read,name,uri,description,mimeType,title} of resources){
    check(label(name)&&label(uri)&&!/\s/.test(uri)&&!reads.has(uri)&&typeof read==='function','Invalid or duplicate MCP resource '+uri);
    check([description,title,mimeType].every(v=>v===undefined||string(v)),'Invalid MCP resource metadata '+uri);
    new URL(uri);
    const info={uri,name,title,description,mimeType};
    files.push(info);reads.set(uri,{read,mimeType})
  }
  return {calls,reads,list,files}
}
const binary=x=>string(x)&&x.length%4===0&&/^[a-zA-Z0-9+/]*={0,2}$/.test(x);
function validBlock(block){
  if(!record(block))return false;
  switch(block.type){
    case 'text':return string(block.text);
    case 'audio':case 'image':return label(block.mimeType)&&binary(block.data);
    case 'resource_link':return label(block.uri)&&label(block.name);
    case 'resource':return label(block.resource?.uri)&&(string(block.resource.text)||binary(block.resource.blob));
    default:return false
  }
}
function toolResult(value,outputSchema,limit,modern){
  if(!record(value))return internal();
  if(!bounded(value,limit))return overLimit();
  const {isError,content=[],_meta}=value;
  let data=value.structuredContent,serialized;
  if((isError!==undefined&&typeof isError!=='boolean')||!Array.isArray(content)||!content.every(validBlock)||
      (_meta!==undefined&&!record(_meta))||(!value.content&&data===undefined))return internal();
  if(outputSchema&&!isError){
    if(!record(data))return internal();
    // Check exactly the fields that survive JSON serialization (e.g. undefined).
    serialized=JSON.stringify(data);
    data=JSON.parse(serialized);
    if(issue(outputSchema,data))return internal()
  }
  const json=modern||record(data)?data:undefined;
  const blocks=data!==undefined&&(json===undefined||!content.some(b=>b.type==='text'))?
    [text(serialized??JSON.stringify(data)),...content]:content;
  return {result:{content:blocks,structuredContent:json,isError,_meta}}
}

function route(method,p,modern,library,info,limit){
  const {calls,reads,list,files}=library;
  if(method==='ping'&&!modern)return {result:{}};
  if(method==='server/discover'&&modern)return {result:{...info,...catalogCache,supportedVersions:versions}};
  if(method==='tools/list'||files.length&&(method==='resources/list'||method==='resources/templates/list')){
    if(p.cursor!==undefined)return invalid('Unexpected cursor. This catalog fits in one page.');
    const items=method==='tools/list'?{tools:list}:method==='resources/list'?{resources:files}:{resourceTemplates:[]};
    return {result:modern?{...catalogCache,...items}:items}
  }
  if(method==='resources/read'&&files.length){
    if(!label(p.uri))return invalid('Expected a resource URI.');
    const {uri}=p,entry=reads.get(uri);
    if(!entry)return error(modern?-32602:-32002,'Unknown resource. See resources/list.');
    return async ctx=>{
      const value=await entry.read(ctx);
      if(!string(value)&&!(value instanceof Uint8Array))return internal();
      if(string(value)?Buffer.byteLength(value)>limit:Math.ceil(value.byteLength/3)*4>limit)return overLimit();
      const data=string(value)?{text:value}:{blob:Buffer.from(value.buffer,value.byteOffset,value.byteLength).toString('base64')};
      const contents=[{uri,mimeType:entry.mimeType,...data}];
      return {result:modern?{contents,ttlMs:0,cacheScope:'private'}:{contents}}
    }
  }
  if(method!=='tools/call')return error(-32601,'Method not found.');
  const tool=calls.get(p.name),args=p.arguments===undefined?{}:p.arguments;
  if(!tool)return invalid('Unknown tool. See tools/list.');
  if(!record(args))return invalid('Expected arguments to be an object.');
  if(p.task!==undefined)return invalid('Task-augmented calls are unavailable. Call the tool directly.');
  const problem=issue(tool.inputSchema,args);
  if(problem)return {result:{isError:true,content:[text(tool.name+' input '+problem+'. Check tools/list and retry.')]}};
  return ctx=>{
    const value=tool.run(args,ctx);
    return typeof value?.then==='function'?
      Promise.resolve(value).then(v=>toolResult(v,tool.outputSchema,limit,modern)):
      toolResult(value,tool.outputSchema,limit,modern)
  }
}

function encode(id,body,modern,serverMeta,cap){
  const pack=msg=>JSON.stringify({jsonrpc:'2.0',id,result:msg.result,error:msg.error})+'\n';
  let wire;
  try{
    if(modern&&body.result){
      body.result.resultType='complete';
      body.result._meta=body.result._meta?{...body.result._meta,...serverMeta}:serverMeta
    }
    wire=pack(body)
  }catch{return pack(internal())}
  return wire.length*3<=cap||Buffer.byteLength(wire)<=cap?wire:pack(overLimit())
}

export async function serveMcp({name,version,instructions,tools,resources=[],input=process.stdin,
  output=process.stdout,signal,timeoutMs=90000,maxInputBytes=2*MiB,maxOutputBytes=12*MiB,maxPending=8,
  writeTimeoutMs=15000,shutdownMs=750}){
  const serverInfo={name,version},support={tools:{}};
  check(identity(serverInfo)&&(instructions===undefined||string(instructions)),'Invalid MCP server metadata');
  for(const [key,value,min,max] of [
    ['timeoutMs',timeoutMs,1,3600000],['maxInputBytes',maxInputBytes,128,16*MiB],
    ['maxOutputBytes',maxOutputBytes,512,64*MiB],['maxPending',maxPending,1,64],
    ['writeTimeoutMs',writeTimeoutMs,1,300000],['shutdownMs',shutdownMs,0,60000]
  ])check(Number.isSafeInteger(value)&&value>=min&&value<=max,'Invalid '+key);
  const library=catalog(tools,resources);
  if(library.files.length)support.resources={};
  const info={capabilities:support,instructions};
  if(signal?.aborted||input.destroyed||output.destroyed||output.writableEnded)return;
  const decoder=new TextDecoder('utf-8',{fatal:true}),jobs=new Map();
  const serverMeta={[prefix+'serverInfo']:serverInfo},queue=[],queueLimit=Math.max(32,maxPending*4),reserve=64*1024;
  let stopped=false,drained,receivedInit=false,ready=false,failed,running;
  let sending,writeTimer,blocked,written,queuedBytes=0,paused=false;
  function idle(){if(!jobs.size&&!sending&&!queue.length)drained?.()}
  function retire(job){
    if(job!==running&&!job.output)jobs.delete(job.id);
    idle()
  }
  function cancel(job){
    if(!job||sending?.job===job)return;
    job.done=true;clearTimeout(job.timer);job.controller.abort();
    if(job.output){
      const index=queue.indexOf(job.output);
      queuedBytes-=job.output.bytes;queue.splice(index,1);job.output=undefined
    }
    retire(job);resume()
  }
  function stop(){
    if(stopped)return;
    stopped=true;
    clearTimeout(writeTimer);if(blocked)output.off('drain',drain);
    for(const job of jobs.values()){clearTimeout(job.timer);job.controller.abort()}
    jobs.clear();queue.length=0;
    // A delayed failed write can otherwise emit EPIPE after listeners detach.
    if(sending&&!output.destroyed)output.destroy();
    sending=undefined;drained?.();
    if(!input.readableEnded&&!input.destroyed)input.destroy()
  }
  function broken(e){
    if(e&&!['EPIPE','ERR_STREAM_DESTROYED','ERR_STREAM_PREMATURE_CLOSE'].includes(e.code))failed=e;
    stop()
  }
  // write(true) only indicates buffer capacity. Wait for its completion callback
  // as well, and for drain after write(false), in either event order.
  function complete(e){
    if(stopped)return;
    if(e)return broken(e);
    written=true;if(!blocked)advance()
  }
  function drain(){
    if(stopped)return;
    blocked=false;if(written)advance()
  }
  function write(packet){
    sending=packet;blocked=true;written=false;
    try{
      const accepted=output.write(packet.wire,complete);
      if(stopped)return;
      if(accepted){blocked=false;if(written)return advance()}
      else output.once('drain',drain);
      if(writeTimer)writeTimer.refresh();
      else writeTimer=setTimeout(stop,writeTimeoutMs)
    }catch(e){broken(e)}
  }
  function advance(){
    const {job}=sending;sending=undefined;
    if(job){job.output=undefined;retire(job)}
    if(queue.length){
      const packet=queue.shift();queuedBytes-=packet.bytes;write(packet)
    }else{
      clearTimeout(writeTimer);writeTimer=undefined;idle()
    }
    resume()
  }
  function resume(){
    if(paused&&queuedBytes<=reserve){paused=false;pump()}
  }
  function send(id,body,modern=false,job){
    if(stopped)return;
    const packet={job,wire:encode(id,body,modern,serverMeta,maxOutputBytes)};
    if(job)job.output=packet;
    if(!sending)return write(packet);
    packet.bytes=Buffer.byteLength(packet.wire);
    if(queue.length>=queueLimit||queuedBytes+packet.bytes>maxOutputBytes+reserve)return stop();
    queue.push(packet);queuedBytes+=packet.bytes
  }
  function finish(job,body){
    if(stopped||job.done)return;
    job.done=true;job.run=undefined;clearTimeout(job.timer);
    send(job.id,body,job.modern,job)
  }
  function expire(job){
    if(stopped||job.done)return;
    job.controller.abort();
    finish(job,error(-32603,'MCP handler deadline exceeded. Check project state before retrying.'))
  }
  // Serialize mutations until the handler settles, independently of stdout.
  // A cancelled or expired handler keeps its ID and slot while still running.
  function settle(body){
    const job=running;running=undefined;
    if(stopped)return;
    if(job.done)retire(job);
    else if(performance.now()>=job.until)expire(job);
    else finish(job,body)
  }
  function resolved(body){settle(body);pump()}
  function pump(){
    if(running||stopped)return;
    for(const job of jobs.values()){
      if(job.done)continue;
      if(performance.now()>=job.until){expire(job);continue}
      // Keep space for a full preview before starting the next handler.
      if(queuedBytes>reserve){paused=true;return}
      running=job;
      let body;
      try{body=job.run({signal:job.controller.signal})}catch{body=internal()}
      if(typeof body?.then==='function'){
        body.then(resolved,()=>resolved(internal()));
        return
      }
      settle(body)
    }
  }
  function receive(line){
    if(!line)return send(undefined,error(-32600,'MCP input line too large.'));
    let msg;
    try{msg=JSON.parse(decoder.decode(line))}catch{return send(undefined,error(-32700,'Parse error.'))}
    const id=validId(msg?.id)?msg.id:undefined;
    if(!record(msg)||msg.jsonrpc!=='2.0'||!label(msg.method)||'id' in msg&&id===undefined)
      return send(id,error(-32600,'Invalid MCP request.'));
    if(!bounded(msg))return id===undefined?undefined:send(id,error(-32600,'MCP request exceeds structural limits.'));
    const {method,params:p={}}=msg;
    if(id===undefined){
      if(method==='notifications/initialized'&&receivedInit&&record(p))ready=true;
      if(method==='notifications/cancelled'&&validId(p?.requestId)&&(p.reason===undefined||string(p.reason)))cancel(jobs.get(p.requestId));
      return
    }
    if(jobs.has(id))return send(id,error(-32600,'Duplicate in-flight request id.'));
    if(!record(p)||p._meta!==undefined&&!record(p._meta))return send(id,invalid('Expected a params object and valid metadata.'));
    if(method==='initialize'){
      if(receivedInit||!label(p.protocolVersion)||!record(p.capabilities)||!identity(p.clientInfo))
        return send(id,invalid('Expected one initialize request with protocolVersion, capabilities and clientInfo.'));
      receivedInit=true;
      const protocolVersion=legacy.includes(p.protocolVersion)?p.protocolVersion:legacy[0];
      return send(id,{result:{...info,protocolVersion,serverInfo}})
    }
    const meta=p._meta,requested=meta?.[versionKey],caps=meta?.[capsKey];
    const modern=method==='server/discover'||requested!==undefined||caps!==undefined||!(ready||receivedInit&&method==='ping');
    if(modern){
      if(!label(requested)||!record(caps)||meta[prefix+'clientInfo']!==undefined&&!identity(meta[prefix+'clientInfo']))
        return send(id,invalid('Provide params._meta io.modelcontextprotocol/protocolVersion and io.modelcontextprotocol/clientCapabilities, or complete legacy initialization.'));
      if(requested!==current)return send(id,legacy.includes(requested)?invalid('Use initialize for this protocol version.'):
        error(-32022,'Unsupported protocol version',{requested,supported:versions}))
    }
    const task=route(method,p,modern,library,info,maxOutputBytes);
    if(typeof task!=='function')return send(id,task,modern);
    if(jobs.size>=maxPending)return send(id,error(-32603,'MCP queue full. Retry after a pending call completes.'));
    const job={id,modern,run:task,controller:new AbortController(),until:performance.now()+timeoutMs};
    jobs.set(id,job);
    pump();
    if(!job.done&&!stopped){
      const left=job.until-performance.now();
      if(left<=0)expire(job);
      else job.timer=setTimeout(expire,Math.ceil(left),job)
    }
  }
  // Split bytes before UTF-8 decoding. A too-long frame consumes no more memory
  // as it arrives, even if it is split into many single-byte writes.
  async function readFrames(){
    let buffer=Buffer.alloc(0),used=0,skip=false;
    function append(chunk,at,end){
      const size=end-at;
      if(used+size>buffer.length){
        const next=Buffer.allocUnsafe(Math.min(maxInputBytes,Math.max(used+size,1024,buffer.length*2)));
        buffer.copy(next,0,0,used);buffer=next
      }
      chunk.copy(buffer,used,at,end);used+=size
    }
    const source=input.iterator?.({destroyOnReturn:false})??input;
    for await(const part of source){
      const chunk=Buffer.isBuffer(part)?part:Buffer.from(part);
      let at=0;
      while(at<chunk.length){
        // Give a healthy pipe a turn without waiting on a stalled reader.
        if(queue.length>=queueLimit||queuedBytes>reserve||jobs.size>=maxPending&&sending?.job)
          await new Promise(resolve=>setImmediate(resolve));
        if(stopped)return;
        const nl=chunk.indexOf(10,at),end=nl<0?chunk.length:nl;
        if(!skip&&used+(end-at)>maxInputBytes){skip=true;used=0}
        if(!skip&&(used||nl<0))append(chunk,at,end);
        if(nl>=0){
          receive(skip?null:used?buffer.subarray(0,used):chunk.subarray(at,end));
          used=0;skip=false;
        }
        if(!used&&buffer.length>64*1024)buffer=Buffer.alloc(0);
        at=end+1
      }
    }
    // Never start work from an incomplete final line.
  }
  output.on('error',broken);output.once('close',stop);output.once('finish',stop);
  signal?.addEventListener('abort',stop,{once:true});
  try{
    await readFrames();
    if(!stopped&&(jobs.size||sending))await new Promise(resolve=>{
      const timer=setTimeout(resolve,shutdownMs);
      drained=()=>{clearTimeout(timer);resolve()}
    })
  }catch(e){if(!stopped)broken(e)}
  finally{
    stop();
    signal?.removeEventListener('abort',stop);
    output.off('error',broken);output.off('close',stop);output.off('finish',stop)
  }
  if(failed)throw failed
}
