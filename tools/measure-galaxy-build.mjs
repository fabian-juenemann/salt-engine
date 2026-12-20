// Run from the repository root with Node 24, Three.js r187 and Git history.
// node tools/measure-galaxy-build.mjs 1
// node tools/measure-galaxy-build.mjs 2
// The parent coordinates four balanced blocks. Each build uses a fresh Node process.
// Report columns for delta: [heapUsed, arrayBuffers] in bytes relative to the pre-build GC.
// Rows: immediate, live after GC, disposed with handle after GC, unreferenced after GC.
import {spawnSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {cpus,totalmem} from 'node:os';
const configs=[['dbade5b',true],['local',true],['dbade5b',false],['local',false]];
const schedule=[[0,1,3,2],[1,2,0,3],[2,3,1,0],[3,0,2,1]];
if(!['1','2'].includes(process.argv[2]))throw Error('Use pass 1 or 2');
const second=process.argv[2]==='2';
if(second){schedule.reverse();for(const block of schedule)block.reverse();}
const sourceChecks={}, rows=[];
console.log(JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,
  cpu:cpus()[0].model,ram:totalmem(),seed:173}));
for(const [k,block] of schedule.entries()) {
  for(const id of block){
    const args=JSON.stringify(configs[id]);
    const input=measure.toString()+'\nconsole.log(JSON.stringify(await measure(...'+args+')));';
    const result=spawnSync(process.execPath,['--expose-gc','--input-type=module','-'],{
      input,encoding:'utf8',windowsHide:true,env:{...process.env,NODE_DISABLE_COMPILE_CACHE:'1'}
    });
    if(result.status!==0)throw Error(result.stderr||String(result.error));
    const {hashes,...row}=JSON.parse(result.stdout);
    const previous=sourceChecks[row.version];
    if(previous&&JSON.stringify(hashes)!==JSON.stringify(previous))throw Error('Source changed');
    sourceChecks[row.version]=hashes;
    if(!row.released)throw Error('Handle still reachable');
    rows.push({k,id,...row});
    console.log(JSON.stringify(rows.at(-1)));
    if(rows.length<16)await delay(second?1200:700);
  }
}
console.log(JSON.stringify({sourceChecks}));
const range=xs=>{const s=xs.slice().sort((x,y)=>x-y);return [s[0],(s[1]+s[2])/2,s[3]]};
for(const [id,[version,lean]] of configs.entries()){
  const group=rows.filter(r=>r.id===id);
  const fields={};
  for(const key of ['ms','cpuMs','disposeMs'])fields[key]=range(group.map(r=>r[key]));
  const delta=Array.from({length:4},(_,i)=>[0,1].map(j=>range(group.map(r=>r.delta[i][j]))));
  console.log(JSON.stringify({summary:[version,lean],...fields,delta}));
}
async function measure(version,lean) {
  const {createHash}=await import('node:crypto');
  const {readFileSync}=await import('node:fs');
  const {execFileSync}=await import('node:child_process');
  const {registerHooks}=await import('node:module');
  const {pathToFileURL}=await import('node:url');
  const {resolve}=await import('node:path');
  const {freemem}=await import('node:os');
  const {setImmediate:next}=await import('node:timers/promises');
  const {performance}=await import('node:perf_hooks');
  const {Scene,REVISION}=await import('three');
  const previous=version!=='local';
  const git=(...args)=>execFileSync('git',['--no-optional-locks',...args],
    {encoding:'utf8',windowsHide:true});
  const files={},hashes={},modules={};
  if(previous && git('rev-parse',version).trim()!=='dbade5b7e0139bd5dcd6b5911ff052f8c52ab758') throw Error('Wrong base');
  const names=['galaxy-warped','math',...(previous?[]:['galactic-structure','galaxy-volume','world-inverse'])];
  for(const name of names) {
    const path='engine/'+name+'.js';
    const source=(previous?git('show',version+':'+path):readFileSync(path,'utf8')).replaceAll('\r\n','\n');
    const url=pathToFileURL(resolve(path)).href;
    files[url]=source;
    hashes[name]=createHash('sha256').update(source).digest('hex');
  }
  const hook=registerHooks({load(url,ctx,proceed){
    if(Object.hasOwn(files,url)){modules[url]=true;return {format:'module',source:files[url],shortCircuit:true}}
    if(url.startsWith(pathToFileURL(resolve('engine')).href+'/'))throw Error('Missing local dependency');
    return proceed(url,ctx);
  }});
  const {buildGalaxy}=await import('./engine/galaxy-warped.js');
  hook.deregister();
  if(Object.keys(modules).length!==names.length)throw Error('Incomplete source graph');
  const holder={scene:new Scene(),galaxy:null};
  globalThis.benchRetained={files,hashes,modules,holder,hook,buildGalaxy};
  // Keep the five snapshots outside the measured construction.
  const data=Array.from({length:5},()=>[0.1,0.1]);
  const take=i=>{
    const m=process.memoryUsage();
    data[i][0]=m.heapUsed;
    data[i][1]=m.arrayBuffers;
  };
  async function collect(i) {
    for(let j=0;j<3;j++){await next();globalThis.gc();}
    await next();
    take(i);
  }
  const options={scene:holder.scene,seed:173,lean};
  const timer=()=>performance.now();
  const cpu=()=>process.cpuUsage();
  const room=freemem();
  if(room<1.5*1024**3)throw Error('Insufficient memory');
  take(0);timer();cpu();
  await collect(0);
  const c0=cpu(),t0=timer();
  holder.galaxy=buildGalaxy(options);
  const ms=timer()-t0,c=process.cpuUsage(c0);
  take(1);
  await collect(2);
  const {stars,atlasBytes,cloudBytes,pointBytes,targetBytes}=holder.galaxy.report();
  if(targetBytes!==0 || holder.scene.children.length!==1)throw Error('Unexpected resource state');
  const ref=new WeakRef(holder.galaxy);
  const d=timer();
  holder.galaxy.dispose();
  const disposeMs=timer()-d;
  if(holder.scene.children.length!==0 || !holder.galaxy.report().closed)throw Error('Failed to dispose');
  await collect(3);
  if(!holder.galaxy.report().closed)throw Error('Lost live reference');
  holder.galaxy=null;
  await collect(4);
  const released=!ref.deref();
  const delta=data.slice(1).map(pair=>pair.map((v,i)=>v-data[0][i]));
  return {version,lean,ms,cpuMs:(c.user+c.system)/1000,disposeMs,room,
    stars,atlasBytes,cloudBytes,pointBytes,targetBytes,released,delta,
    baseline:data[0],hashes,three:REVISION};
}
