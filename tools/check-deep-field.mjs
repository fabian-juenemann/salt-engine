// Optional browser regression. Install esbuild and playwright-core first.
// Usage: node tools/check-deep-field.mjs. Uses installed Chrome and no network.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export async function checkDeepField(page) {
  const rendererSource=`
    import * as T from 'three';
    import { DeepField } from './engine/deep-field.js';
    globalThis.fieldTest=function(){
      const n=160;
      const r=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
      const gl=r.getContext();
      r.setSize(n,n,false);
      const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,2);
      const field=new DeepField({count:64}).sample(n,1);
      const p=field.root;scene.add(p);
      const g=p.geometry;
      g.attributes.position.array.fill(0);
      g.attributes.shape.setXYZW(0,.64,1,0,1);
      g.attributes.colour.setXYZW(0,1,1,1,0);
      g.setDrawRange(0,1);
      g.computeBoundingBox();g.computeBoundingSphere();
      const original=p.onBeforeRender;
      let calls=0;
      function check(...args){calls++;return original.apply(p,args)}
      const data=new Uint8Array(4*n*n);
      function draw(x,y,enabled) {
        p.onBeforeRender=enabled?check:()=>{};
        p.position.set(x,y,-12);
        r.render(scene,camera);
        gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,data);
        let lit=0;
        for(let i=0;i<data.length;i+=4)if(data[i]|data[i+1]|data[i+2])lit++;
        return {lit,draws:r.info.render.calls};
      }
      const edge=12*Math.tan(Math.PI/6);
      const rows=[[0,0],[edge-.025,0],[edge+.025,0],[edge+.30,0],[-edge-.025,0],
        [0,edge+.025],[0,-edge-.025],[30,0]].map(([x,y])=>{
        const reference=draw(x,y,false),pixels=data.slice(),checked=draw(x,y,true);
        let differences=0;
        for(let i=0;i<data.length;i++)if(data[i]!==pixels[i])differences++;
        return {x,y,reference,checked,differences};
      });
      const error=gl.getError();field.dispose();r.dispose();
      return {revision:T.REVISION,calls,error,rows};
    };
  `;
  const result=await build({stdin:{contents:rendererSource,resolveDir:fileURLToPath(new URL('../',import.meta.url))},
    platform:'browser',format:'iife',bundle:true,write:false,minify:true});
  await page.addScriptTag({content:result.outputFiles[0].text});
  const proof=await page.evaluate(()=>globalThis.fieldTest());
  assert.equal(proof.error,0);
  assert.equal(proof.calls,proof.rows.length);
  assert.ok(proof.rows[0].checked.lit>0);
  const centre=proof.rows[0].reference.lit,partial=proof.rows[1].reference.lit;
  assert.ok(partial>0&&partial<centre);
  assert.equal(proof.rows.at(-1).reference.draws,1);
  assert.equal(proof.rows.at(-1).checked.draws,0);
  assert.deepEqual(proof.rows.map(r=>r.differences),proof.rows.map(()=>0));
  return proof;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {chromium}=await import('playwright-core');
  const browser=await chromium.launch({channel:'chrome',args:['--disable-background-networking']});
  try { console.log(JSON.stringify(await checkDeepField(await browser.newPage()))); }
  finally {await browser.close()}
}
