// Run in a Salt checkout with the Three.js r187 peer and the 2.1.0 Git history.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import assert from 'node:assert/strict';

export async function compareGalaxy(page,lean=false,frames=60){
  const dir=fileURLToPath(new URL('../',import.meta.url));
  const source=`
import * as T from 'three';
import {buildGalaxy as older} from 'original:galaxy-warped';
import {buildGalaxy as newer} from './engine/galaxy-warped.js';
globalThis.galaxyBench=async function(lean,frames){
 const r=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:false});
 const gl=r.getContext();
 const timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
 if(!timer)throw Error('Missing EXT_disjoint_timer_query_webgl2');
 const w=lean?786:1280,h=lean?1704:720;
 r.setSize(w,h,false);r.info.autoReset=false;
 const c=new T.PerspectiveCamera(50,w/h,.0001,80);
 const models=[older,newer].map(make=>{
   const scene=new T.Scene(),g=make({scene,lean,seed:173});
   return {g,scene}
 });
 const frame=()=>new Promise(ok=>requestAnimationFrame(ok));
 const rows=[],pending=[];
 const poll=()=>{
   if(gl.getParameter(timer.GPU_DISJOINT_EXT))throw Error('Disjoint query');
   while(pending.length&&gl.getQueryParameter(pending[0].q,gl.QUERY_RESULT_AVAILABLE)){
     const {q,obs}=pending.shift();
     obs.gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
     gl.deleteQuery(q);
   }
 };
 const draw=(name,i,id,record)=>{
   const {g,scene}=models[id];
   const a=name==='still'?0:(i+1)/frames;
   if(name==='interior')c.position.set(.49+a*.06,.023,.005);
   else c.position.set(.42*Math.sin(a),1.25,2.1-.24*a);
   c.lookAt(0,0,0);c.updateMatrixWorld(true);
   r.info.reset();
   const q=record&&gl.createQuery();
   if(record)gl.beginQuery(timer.TIME_ELAPSED_EXT,q);
   const begin=performance.now();
   g.sample(0,c);const prep=g.prepare(r,c,w,h,.625);
   r.render(scene,c);
   const cpu=performance.now()-begin;
   if(record){
     gl.endQuery(timer.TIME_ELAPSED_EXT);
     const rep=g.report();
     const obs={id,name,i,cpu,prepared:!!prep,area:rep.areaFraction??1,reused:!!rep.reused,
       calls:r.info.render.calls,points:r.info.render.points,storage:rep.targetBytes};
     pending.push({q,obs});rows.push(obs)
   }
 };
 try{
   for(const name of ['disc','interior','still']){
     for(let i=-6;i<frames;i++){
       for(const id of i%2?[1,0]:[0,1]){
         await frame();poll();draw(name,i<0?-1:i,id,i>=0);
       }
     }
   }
   for(let j=0;j<90&&pending.length;j++){await frame();poll()}
   return {w,h,lean,revision:T.REVISION,error:gl.getError(),pending:pending.length,rows};
 }finally{for(const {g} of models)g.dispose();r.dispose()}
}
`;
  const prev=name=>execFileSync('git',['--no-optional-locks','-C',dir,
    'show','dbade5b7e0139bd5dcd6b5911ff052f8c52ab758:engine/'+name+'.js'],{encoding:'utf8',windowsHide:true});
  const data=await build({stdin:{contents:source,resolveDir:dir},bundle:true,format:'iife',write:false,minify:true,
    plugins:[{name:'prior-galaxy',setup(b){
      b.onResolve({filter:/^original:/},a=>({path:a.path.slice(9),namespace:'old'}));
      b.onResolve({filter:/^\.\/math\.js$/,namespace:'old'},()=>({path:'math',namespace:'old'}));
      b.onResolve({filter:/^three$/,namespace:'old'},()=>({path:fileURLToPath(import.meta.resolve('three'))}));
      b.onLoad({filter:/.*/,namespace:'old'},a=>({contents:prev(a.path),loader:'js'}));
    }}]});
  await page.addScriptTag({content:data.outputFiles[0].text});
  const result=await page.evaluate(([lean,frames])=>globalThis.galaxyBench(lean,frames),[lean,frames]);
  assert.equal(result.error,0);assert.equal(result.pending,0);assert.equal(result.rows.length,frames*6);
  assert(result.rows.every(q=>q.prepared&&q.gpu>0));
  const summary=[];
  for(const name of ['disc','interior','still'])for(const id of [0,1]){
    const data=result.rows.filter(q=>q.name===name&&q.id===id);
    const avg=key=>data.reduce((a,x)=>a+Number(x[key])/frames,0);
    const percentile=q=>data.map(x=>x.gpu).sort((a,b)=>a-b)[Math.ceil(frames*q)-1];
    summary.push([name,id,...[avg('gpu'),percentile(.5),percentile(.95),avg('cpu'),avg('calls'),avg('points'),avg('area'),avg('reused')].map(q=>+q.toFixed(4))]);
  }
  return {...result,summary};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {chromium}=await import('playwright-core');
  const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']});
  try {
    console.log('View, revision (0 parent, 1 current), GPU mean, median, p95, CPU submit mean (ms), calls, points, area, reuse');
    for(const lean of [true,false]){
      const page=await browser.newPage();
      const {w,h,summary}=await compareGalaxy(page,lean);
      console.log(JSON.stringify({w,h,lean,summary}));
      await page.close();
    }
  } finally {await browser.close()}
}
