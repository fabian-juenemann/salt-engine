// Headless QA for a trusted, immutable standalone build. No project imports.
import {randomBytes} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,realpath,stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {pipeline} from 'node:stream/promises';
import {extname,isAbsolute,join,parse,relative,resolve,sep} from 'node:path';

const MiB=1024**2,big={bigint:true};
const mime={
  html:'text/html; charset=utf-8',js:'text/javascript',mjs:'text/javascript',css:'text/css',
  json:'application/json',wasm:'application/wasm',bin:'application/octet-stream',
  glb:'model/gltf-binary',gltf:'model/gltf+json',ktx2:'image/ktx2',hdr:'application/octet-stream',
  webp:'image/webp',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',avif:'image/avif',svg:'image/svg+xml',
  mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',mp4:'video/mp4',webm:'video/webm',
  woff2:'font/woff2',woff:'font/woff',ttf:'font/ttf',txt:'text/plain; charset=utf-8'
};
const policy=[
  "default-src 'none'","base-uri 'self'","object-src 'none'","form-action 'none'","frame-ancestors 'none'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:","style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:","font-src 'self' data:","media-src 'self' blob: data:",
  "connect-src 'self' blob: data:","worker-src 'self' blob:"
].join('; ');
export class CaptureError extends Error{
  constructor(code,message,path=''){
    super(message);this.name='CaptureError';this.code=code;this.path=path
  }
}
function check(condition,message,path){
  if(!condition)throw new CaptureError('option',message,'/'+path)
}
const inRange=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;
const local=p=>typeof p==='string'&&isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&!p.includes('\0');
const ordinary=name=>name.length>0&&name.length<=255&&!/^[ .]|[ .]$|[\\/:*?"<>|\x00-\x1f\x7f]/.test(name)&&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name);
// The MCP bridge checks actions before compiling a build or starting Chromium.
export function checkCaptureAction(trigger,after){
  check(trigger===undefined||typeof trigger==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(trigger),
    'Expected a trigger ID of 1 to 128 ASCII letters, digits, underscores or hyphens.','trigger');
  check(after===undefined||trigger!==undefined,'Use after only with a trigger ID.','after');
  check(after===undefined||inRange(after,0,10),'Expected 0 to 10 seconds after the trigger.','after');
}
function validate(dir,o){
  check(local(dir)&&resolve(dir)!==parse(resolve(dir)).root,'Use an absolute local build directory.','dir');
  const keys=['page','width','height','mode','at','focus','trigger','after','signal','timeout','renderer','executablePath'];
  check(o&&[Object.prototype,null].includes(Object.getPrototypeOf(o))&&Reflect.ownKeys(o).every(k=>
    keys.includes(k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(o,k),'value')),'Use plain capture options.','options');
  const {page,width=800,height=450,mode='jpeg',at=0,focus,trigger,after=0,signal,timeout=15000,renderer='software',executablePath}=o;
  check(typeof page==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(page)&&ordinary(page),'Expected one page name.','page');
  for(const [k,n] of Object.entries({width,height}))
    check(Number.isInteger(n)&&inRange(n,1,2048),'Expected 1 to 2048 pixels.',k);
  check(width*height<=1920*1080,'Preview exceeds 2073600 pixels.','width');
  check(mode==='png'||mode==='jpeg','Expected jpeg or png.','mode');
  check(inRange(at,0,86400),'Expected 0 to 86400 seconds.','at');
  checkCaptureAction(trigger,o.after);
  check(Number.isInteger(timeout)&&inRange(timeout,1,90000),'Expected 1 to 90000 milliseconds.','timeout');
  check(signal===undefined||signal instanceof AbortSignal,'Expected an AbortSignal.','signal');
  check(['cpu','software','hardware'].includes(renderer),'Expected cpu, software or hardware.','renderer');
  check(executablePath===undefined||local(executablePath),'Expected an absolute local browser path.','executablePath');
  let point;
  if(focus!==undefined){
    const pair=Array.isArray(focus),names=pair?['0','1']:['x','y'];
    check(focus&&typeof focus==='object'&&Object.keys(focus).length===2&&(!pair||focus.length===2)&&
      names.every(k=>inRange(Object.getOwnPropertyDescriptor(focus,k)?.value,0,1)),'Expected normalized x and y.','focus');
    point={x:focus[names[0]],y:focus[names[1]]}
  }
  return {page,width,height,mode,at,focus:point,trigger,after,signal,timeout,renderer,executablePath}
}

// Check each component before entering it. The build remains owned by the
// caller and must stay immutable until capture finishes.
function unsafe(){throw new CaptureError('build','Expected ordinary files inside a verified local build.')}
async function rootOf(dir){
  const root=resolve(dir);
  let current=parse(root).root;
  for(const name of root.slice(current.length).split(sep)){
    current=join(current,name);
    const info=await lstat(current);
    if(info.isSymbolicLink()||!info.isDirectory())unsafe()
  }
  if(relative(root,await realpath(root)))unsafe();
  return root
}
async function asset(root,path){
  const parts=path.split('/'),ext=extname(path).slice(1).toLowerCase();
  if(!Object.hasOwn(mime,ext)||parts.length>32||!parts.every(ordinary))unsafe();
  let file=root,entry;
  for(let i=0;i<parts.length;i++){
    file=join(file,parts[i]);entry=await lstat(file,big);
    if(entry.isSymbolicLink()||(i+1<parts.length?!entry.isDirectory():!entry.isFile()||entry.nlink!==1n))unsafe()
  }
  if(relative(file,await realpath(file))||entry.size>256n*1024n*1024n)unsafe();
  const fd=await open(file,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
  try{
    const info=await fd.stat(big);
    if(!info.isFile()||info.nlink!==1n||info.ino!==entry.ino||info.dev!==entry.dev||
        info.size!==entry.size||relative(file,await realpath(file)))unsafe();
    return {fd,size:Number(info.size),type:mime[ext]}
  }catch(e){await fd.close();throw e}
}

async function serve(root){
  const token=randomBytes(18).toString('hex'),network={requests:0,bytes:0};
  let origin;
  const pending=new Set();
  async function respond(req,res){
    let held;
    const deny=(status=404)=>{res.writeHead(status);res.end()};
    try{
      if(req.headers['x-salt-capture']!==token||'http://'+req.headers.host!==origin||
          !['GET','HEAD'].includes(req.method))return deny();
      // This listener doubles as a rejecting browser proxy. It never forwards.
      const url=req.url.startsWith(origin+'/')?req.url.slice(origin.length):req.url;
      if(!url.startsWith('/')||url.startsWith('//'))return deny();
      const path=decodeURIComponent(url.slice(1).split('?')[0]);
      if(path==='favicon.ico')return deny(204);
      if(++network.requests>2048)return deny(429);
      const {fd,size,type}=await asset(root,path);
      held=fd;if(res.destroyed)return;
      let start=0,end=size-1,status=200;
      const range=req.method==='GET'&&req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
      if(range&&(range[1]||range[2])){
        start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]));
        if(range[1]&&range[2])end=Math.min(end,Number(range[2]));
        if(start>end){res.setHeader('Content-Range','bytes */'+size);return deny(416)}
        status=206;res.setHeader('Content-Range','bytes '+start+'-'+end+'/'+size)
      }
      const length=end-start+1,body=req.method==='GET'&&length>0;
      if(body&&network.bytes+length>256*MiB)return deny(413);
      res.writeHead(status,{'Content-Type':type,'Content-Length':length,'Accept-Ranges':'bytes','Cache-Control':'no-store',
        'Content-Security-Policy':policy,'X-Content-Type-Options':'nosniff','X-DNS-Prefetch-Control':'off',
        'Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'});
      if(!body)return res.end();
      network.bytes+=length;
      const stream=fd.createReadStream({start,end});
      held=undefined;await pipeline(stream,res)
    }catch{if(res.headersSent||res.destroyed)res.destroy();else deny()}
    finally{if(held)await held.close().catch(()=>{})}
  }
  const server=createServer((req,res)=>{
    const request=respond(req,res).catch(()=>res.destroy());
    pending.add(request);request.then(()=>pending.delete(request))
  });
  server.on('connect',(_req,socket)=>socket.destroy());
  server.on('upgrade',(_req,socket)=>socket.destroy());
  await new Promise((ok,no)=>server.once('error',no).listen(0,'127.0.0.1',ok));
  origin='http://127.0.0.1:'+server.address().port;
  return {origin,token,network,async close(){
    await new Promise(done=>{server.close(done);server.closeAllConnections()});
    await Promise.all(pending)
  }}
}

// Observe page WebGL work before application modules run. Defer status checks
// until deletion or capture so independent compilations can proceed in parallel.
function prepareCapture(){
  window.__saltCapture=true;
  const pending=new Map();
  let first='';
  function verify(target){
    const read=pending.get(target);
    pending.delete(target);
    if(!read||first)return;
    try{first=read()}catch{first='WebGL status unavailable'}
  }
  for(const api of [window.WebGLRenderingContext,window.WebGL2RenderingContext]){
    if(!api)continue;
    const proto=api.prototype;
    for(const [run,dispose,query,log,flag] of [
      ['compileShader','deleteShader','getShaderParameter','getShaderInfoLog','COMPILE_STATUS'],
      ['linkProgram','deleteProgram','getProgramParameter','getProgramInfoLog','LINK_STATUS']
    ]){
      const start=proto[run],remove=proto[dispose],status=proto[query],info=proto[log];
      proto[run]=function(target){
        verify(target);
        const result=start.apply(this,arguments);
        if(!first&&target){
          if(pending.size>=512)verify(pending.keys().next().value);
          pending.set(target,()=>{
            if(status.call(this,target,this[flag])!==false)return '';
            const what=flag==='LINK_STATUS'?'program link':
              (status.call(this,target,this.SHADER_TYPE)===this.VERTEX_SHADER?'vertex':'fragment')+' shader compilation';
            return (what+' failed. '+(info.call(this,target)??'')).slice(0,320)
          })
        }
        return result
      };
      proto[dispose]=function(target){verify(target);return remove.apply(this,arguments)}
    }
  }
  Object.defineProperty(window,'__saltShaderCheck',{value(){
    for(const target of pending.keys())verify(target);
    return first
  }})
}

function shaderFailure(message){
  const detail=message.replace(/(?:https?|file):\/\/[^\s'"]+|[a-z]:[\\/][^\n]*/gi,'[location]')
    .replace(/\s+/g,' ').trim().slice(0,300);
  return new CaptureError('shader','WebGL '+detail)
}

// Serialized by Playwright and executed only inside the page. Return bounded
// plain JSON, even when a kit accidentally reports a scene graph or typed array.
async function inspect({at,explicit,focus,trigger,after}){
  const hooks=[],problems=[];
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const kit=window.saltKit;
  async function invoke(name,args=[],required=false){
    try{
      const fn=kit?.[name];
      if(typeof fn!=='function'&&!(name==='ready'&&fn!=null)){
        if(required)problems.push('Missing saltKit.'+name);
        return
      }
      const result=await (typeof fn==='function'?fn.apply(kit,args):fn);
      hooks.push(name);return result
    }catch{problems.push('saltKit.'+name+' failed')}
  }
  function compact(name,value,limit){
    if(value==null)return null;
    let left=1024,bytes=limit;
    function valid(x,depth){
      if(--left<0||depth>8)return false;
      if(typeof x==='string')return (bytes-=x.length)>=0;
      if(x===null||Number.isFinite(x)||typeof x==='boolean')return true;
      if(!x||typeof x!=='object')return false;
      if(Array.isArray(x))return x.length<=left&&x.every(y=>valid(y,depth+1));
      if(![Object.prototype,null].includes(Object.getPrototypeOf(x)))return false;
      for(const k in x)if(Object.hasOwn(x,k)&&x[k]!==undefined){
        if((bytes-=k.length)<0||!valid(x[k],depth+1))return false
      }
      return true
    }
    try{
      if(valid(value,0)){
        const json=JSON.stringify(value);
        if(new TextEncoder().encode(json).length<=limit)return JSON.parse(json)
      }
    }catch{}
    problems.push('saltKit.'+name+' must return small plain JSON');return null
  }
  const reject=triggerIssue=>({triggerIssue,shader:window.__saltShaderCheck()});
  await invoke('ready');
  await invoke('seek',[at],explicit);
  let interaction;
  if(trigger!==undefined){
    if(typeof kit?.trigger!=='function')return reject('This kit does not support saltKit.trigger.');
    if(problems.length)return reject('Cannot set the initial state. '+problems[0]);
    const result=await invoke('trigger',[trigger,after],true);
    if(!hooks.includes('trigger')||result===false||result?.ok===false||result?.isError===true)
      return reject('The kit rejected trigger "'+trigger+'". Check the object or event ID and time.');
    interaction=compact('trigger',result,2048);
    if(problems.length)return reject(problems[0])
  }
  await document.fonts.ready;
  await invoke('frame');
  if(trigger!==undefined&&problems.length)return reject('Cannot draw the triggered state. '+problems[0]);
  const scene=compact('report',await invoke('report'),8192);
  const hit=focus?compact('hit',await invoke('hit',[focus.x,focus.y],true),2048):null;
  return {scene,hit,interaction,hooks,problems,shader:window.__saltShaderCheck()}
}

function diagnosticLog(){
  const diagnostics=[];
  function note(kind,raw){
    const message=String(raw).slice(0,480).replace(/(?:https?|file):\/\/[^\s'"]+|[a-z]:[\\/][^\n]*/gi,'[location]')
      .replace(/\s+/g,' ').slice(0,160);
    const previous=diagnostics.find(x=>x.kind===kind&&x.message===message);
    if(previous)previous.count++;
    else if(diagnostics.length<8)diagnostics.push({kind,message,count:1})
  }
  return {diagnostics,note}
}

export async function captureBuild(dir,options){
  const {page,width,height,mode,at,focus,trigger,after,signal,timeout,renderer,executablePath}=validate(dir,options);
  const started=performance.now(),deadline=new AbortController();
  const clock=setTimeout(()=>deadline.abort(new CaptureError('timeout','Preview deadline exceeded.')),timeout);
  const stop=signal?AbortSignal.any([signal,deadline.signal]):deadline.signal;
  const remaining=()=>Math.max(1,Math.ceil(timeout-(performance.now()-started)));
  let site,browser,closing,stage='build';
  const interrupt=()=>{if(browser)closing??=browser.close().catch(()=>{})};
  stop.addEventListener('abort',interrupt,{once:true});
  try{
    stop.throwIfAborted();
    const root=await rootOf(dir),entry=page+'/index.html';
    const initial=await asset(root,entry);await initial.fd.close();
    stop.throwIfAborted();
    stage='peer';
    const {chromium}=await import('playwright-core');
    const installed=executablePath??chromium.executablePath();
    const available=executablePath||await stat(installed).catch(()=>null);
    const launch=available?{executablePath:installed}:{channel:'chrome'};
    stage='server';site=await serve(root);
    stop.throwIfAborted();
    const {origin,token,network}=site,{diagnostics,note}=diagnosticLog();
    const args=['--disable-background-networking','--disable-extensions','--disable-quic','--mute-audio',
      '--disable-gpu-shader-disk-cache','--disk-cache-size=1048576','--media-cache-size=1048576',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'];
    if(renderer==='cpu')args.push('--disable-gpu','--disable-webgl','--disable-webgpu');
    if(renderer==='software')args.push('--use-gl=angle','--use-angle=swiftshader','--disable-webgpu');
    stage='launch';
    browser=await chromium.launch({...launch,headless:true,chromiumSandbox:true,timeout:remaining(),args,
      ignoreDefaultArgs:['--enable-unsafe-swiftshader'],proxy:{server:origin},
      handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false});
    stop.throwIfAborted();
    stage='capture';
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,locale:'en-US',timezoneId:'UTC',
      acceptDownloads:false,serviceWorkers:'block'});
    await context.routeWebSocket('**/*',ws=>{note('blocked','WebSocket');return ws.close()});
    await context.route('**/*',route=>{
      const request=route.request(),url=request.url();
      if(url.startsWith(origin+'/')&&['GET','HEAD'].includes(request.method()))
        return route.continue({headers:{...request.headers(),'x-salt-capture':token}});
      if(url.startsWith('data:')||url.startsWith('blob:'+origin+'/'))return route.continue();
      note('blocked','Only the current local build is available.');return route.abort('blockedbyclient')
    });
    const tab=await context.newPage();
    tab.on('crash',()=>deadline.abort(new CaptureError('capture','Renderer crashed. Reduce preview dimensions or scene cost.')));
    tab.on('pageerror',e=>note('page',e.message));
    let shaderLog='';
    tab.on('console',m=>{
      if(!['warning','error'].includes(m.type()))return;
      const text=m.text();
      if(m.type()==='error'&&/WebGLProgram:\s*Shader Error\b/i.test(text))
        shaderLog||='program link failed. '+text.slice(0,280);
      note(m.type(),text)
    });
    tab.on('response',r=>{if(r.status()>=400)note('http',r.status()+' '+new URL(r.url()).pathname)});
    tab.on('requestfailed',r=>note('request',r.failure()?.errorText??'Failed to load a resource.'));
    await tab.addInitScript(prepareCapture);
    const response=await tab.goto(origin+'/'+entry,{waitUntil:'load',timeout:remaining()});
    if(!response?.ok())throw new CaptureError('build','Unable to open the selected page.');
    const {scene,hit,hooks,problems,shader,interaction,triggerIssue}=await tab.evaluate(inspect,
      {at,explicit:options.at!==undefined,focus,trigger,after});
    if(shader||shaderLog)throw shaderFailure(shader||shaderLog);
    if(triggerIssue)throw new CaptureError('trigger',triggerIssue,'/trigger');
    for(const message of problems)note('hook',message);
    const image=await tab.screenshot({type:mode,...(mode==='jpeg'?{quality:85}:{}),timeout:remaining()});
    const late=await tab.evaluate(()=>window.__saltShaderCheck());
    if(late||shaderLog)throw shaderFailure(late||shaderLog);
    stop.throwIfAborted();
    return {image,mimeType:'image/'+mode,report:{page,width,height,at,mode,renderer,...(focus?{focus}:{}),
      ...(trigger!==undefined?{trigger,after,interaction}:{}),scene,hit,hooks,diagnostics,network}}
  }catch(e){
    stop.throwIfAborted();
    if(e instanceof CaptureError)throw e;
    if(e.name==='TimeoutError')throw new CaptureError('timeout','Preview deadline exceeded.');
    throw new CaptureError(stage,{
      build:'The selected build page is missing, linked or unavailable.',
      peer:'Preview requires the optional playwright-core package.',
      server:'Unable to start the private preview listener.',
      launch:'Unable to launch sandboxed Chromium. Check the installed browser or host executablePath.',
      capture:'Preview failed while loading or capturing the page.'
    }[stage])
  }finally{
    clearTimeout(clock);stop.removeEventListener('abort',interrupt);
    interrupt();await closing;await site?.close()
  }
}
