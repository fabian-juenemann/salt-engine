// Optional WebGL regression. Run from a checkout with esbuild, playwright-core
// and the Three.js peer installed. Chrome is used without network requests.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source=`
import * as T from 'three';
import { buildGalaxy } from './engine/galaxy-warped.js';
import { buildStellarDisc } from './engine/galaxy-volume.js';
import { createResolvedGalaxy,buildGalaxyField } from './engine/resolved-galaxy.js';
import { makeStarAsset } from './engine/stellar.js';
import { buildBlackHoleStage } from './engine/black-hole.js';
import { DeepField } from './engine/deep-field.js';
globalThis.drawMaterials=function(lean){
  const w=384,h=256;
  const r=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  r.setSize(w,h,false);
  const c=new T.PerspectiveCamera(42,w/h,.001,80);
  const gl=r.getContext(),scene=new T.Scene(),errors=[],rows=[],queue=[];
  const track=o=>{queue.push(o);return o};
  const dispose=()=>{while(queue.length)queue.pop().dispose?.()};
  r.debug.checkShaderErrors=true;
  r.debug.onShaderError=(ctx,p,v,f)=>errors.push([ctx.getProgramInfoLog(p),ctx.getShaderInfoLog(v),ctx.getShaderInfoLog(f)]);
  const pixels=new Uint8Array(w*h*4);
  const camera=(x=0,y=1.5,z=2.8)=>{
    c.position.set(x,y,z);c.lookAt(0,0,0);c.updateMatrixWorld(true);
  };
  const focal=.5*h*c.projectionMatrix.elements[5];
  function draw(name){
    r.render(scene,c);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    let lit=0,peak=0;
    for(let i=0;i<pixels.length;i+=4){
      const m=Math.max(pixels[i],pixels[i+1],pixels[i+2]);
      peak=Math.max(peak,m);if(m)lit++;
    }
    const ok=r.info.programs.every(p=>gl.getProgramParameter(p.program,gl.LINK_STATUS));
    rows.push({name,lit,peak,calls:r.info.render.calls,programs:r.info.programs.length,ok,error:gl.getError()});
    if(globalThis.capture)globalThis.capture(r.domElement,name);
  }
  try{
    camera();
    const g=buildGalaxy({scene,lean});
    g.sample(0,c);g.prepare(r,c,w,h,1);draw('native');
    g.sample(0,c);const hdr=g.prepare(r,c,w,h,.625);draw('prepared');
    const before=pixels.slice();
    g.sample(0,c);g.prepare(r,c,w,h,.625);draw('still');
    const matching=before.every((v,i)=>v===pixels[i]),reused=g.reused;
    camera(.54,.023,-.01);g.sample(1,c);g.prepare(r,c,w,h,.625);draw('inside');
    g.dispose();
    camera();
    const field=buildGalaxyField({seed:71,type:5},{lean,count:0});
    const disc=buildStellarDisc({size:field.size,pixels:field.pixels,count:2048});
    scene.add(disc.root);disc.sample(c.position,focal);draw('disc');disc.dispose();
    const resolved=createResolvedGalaxy({lean,count:2048});
    scene.add(resolved.root);
    for(const family of ['barred','elliptical','irregular']){
      resolved.resolve({seed:29,family});resolved.sample(c.position,focal);draw(family);
    }
    resolved.dispose();
    const star=makeStarAsset({lean,track,seed:173,bpRp:.85});
    scene.add(star.root);
    star.update(1,c,h);draw('star');
    star.setBpRp(2.2);star.setFlare(.4);star.update(4,c,h);draw('cool');
    star.root.removeFromParent();dispose();
    const hole=buildBlackHoleStage(lean,track);
    scene.add(hole.group);
    for(const bhMode of ['quiet','accreting']){
      hole.configure({raw:{bhMode}});
      hole.update(.5,7,{g:1},c,h,w,0,{});draw(bhMode);
    }
    hole.group.removeFromParent();dispose();
    camera(0,0,.7);
    let reference,maxDelta=0,changed=0,total=0;
    for(const packedColour of [false,true]){
      const sky=new DeepField({count:6000,packedColour}).sample(h);
      scene.add(sky.root);draw(packedColour?'packed':'float');
      if(!packedColour)reference=pixels.slice();
      else for(let i=0;i<pixels.length;i++){
        const d=Math.abs(pixels[i]-reference[i]);
        if(d>0)changed++;
        maxDelta=Math.max(maxDelta,d);total+=d;
      }
      sky.dispose();
    }
    return {revision:T.REVISION,lean,hdr,reused,matching,rows,errors,maxDelta,changed,meanDelta:total/pixels.length};
  }finally{dispose();r.dispose()}
};
`;

export async function checkMaterials(page) {
  const bundle=await build({stdin:{contents:source,resolveDir:fileURLToPath(new URL('../',import.meta.url))},
    platform:'browser',format:'iife',bundle:true,write:false,minify:true});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const results=[];
  for(const lean of [true,false]){
    const proof=await page.evaluate(mode=>globalThis.drawMaterials(mode),lean);
    assert.deepEqual(proof.errors,[]);
    for(const row of proof.rows){
      assert.ok(row.ok&&row.error===0&&row.programs&&row.calls&&row.lit,JSON.stringify(row));
    }
    assert.ok(proof.matching);
    if(proof.hdr)assert.ok(proof.reused);
    assert.ok(proof.meanDelta<.02&&proof.maxDelta<=4,JSON.stringify([proof.meanDelta,proof.maxDelta]));
    results.push(proof);
  }
  return results;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {chromium}=await import('playwright-core');
  const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']});
  try {console.log(JSON.stringify(await checkMaterials(await browser.newPage())))}
  finally {await browser.close()}
}
