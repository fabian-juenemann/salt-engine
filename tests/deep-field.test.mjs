import test from 'node:test';
import assert from 'node:assert/strict';
import {Frustum,PerspectiveCamera} from 'three';
import {DeepField} from 'saltkit-webgl/deep-field';

const viewport=(w,h)=>({getCurrentViewport:v=>v.set(0,0,w,h)});

test('far and partially visible points survive, whole fields outside every sprite margin are skipped',t=>{
  for(const packedColour of [true,false]){
    const field=new DeepField({count:64,packedColour});
    t.after(()=>field.dispose());
    const p=field.root,g=p.geometry,camera=new PerspectiveCamera(60,1,.1,2);
    const ordinary=new Frustum().setFromProjectionMatrix(camera.projectionMatrix);
    p.position.set(0,0,-12);
    p.updateMatrixWorld(true);
    assert.equal(ordinary.intersectsObject(p),false);
    assert.equal(p.frustumCulled,false);
    assert.match(p.material.vertexShader,/gl_Position\.z=gl_Position\.w/);
    g.setDrawRange(3,14);
    function draw(x,y,renderer=viewport(160,160),cam=camera,mat=p.material){
      p.position.set(x,y,-12);
      p.updateMatrixWorld(true);
      p.onBeforeRender(renderer,null,cam,g,mat);
      const n=g.drawRange.count;
      p.onAfterRender();
      assert.deepEqual(g.drawRange,{start:3,count:14});
      return n
    }
    assert.equal(draw(0,0),14);
    for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]]){
      assert.equal(draw(9*x,9*y),14);
      assert.equal(draw(9*x,9*y,viewport(4096,4096)),0);
      assert.equal(draw(9*x,9*y,viewport(160,4096)),x?14:0);
      assert.equal(draw(9*x,9*y,viewport(4096,160)),y?14:0);
      p.rotation.set(1,-.3,1.8);
      p.scale.set(-1.5,.9,1.3);
      assert.equal(draw(60*x,60*y),0);
      p.rotation.set(0,0,0);
      p.scale.setScalar(1);
    }
    assert.equal(draw(60,0,{}),14);
    assert.equal(draw(60,0,viewport(160,0)),14);
    assert.equal(draw(60,0,undefined,{...camera,isArrayCamera:true}),14);
    assert.equal(draw(60,0,undefined,camera,{}),14);
    assert.equal(draw(60,0,{...viewport(400,200),capabilities:{precision:'mediump'}}),14);
    p.material.precision='mediump';
    assert.equal(draw(60,0),14);
    p.material.precision=null;
    const before=p.material.onBeforeRender;
    p.material.onBeforeRender=()=>{};
    assert.equal(draw(60,0),14);
    p.material.onBeforeRender=before;
    const original=p.material.onBeforeCompile;
    p.material.onBeforeCompile=()=>{};
    assert.equal(draw(60,0),14);
    p.material.onBeforeCompile=original;
    const shader=p.material.vertexShader;
    p.material.vertexShader+='\n';
    assert.equal(draw(60,0),14);
    p.material.vertexShader=shader;
    const pos=g.attributes.position;
    g.setAttribute('position',pos.clone());
    assert.equal(draw(60,0),14);
    g.setAttribute('position',pos);
    assert.equal(draw(60,0),0);
    pos.needsUpdate=true;
    assert.equal(draw(60,0),14);
  }
});

test('an interrupted draw cannot leave a subsequent view or a disposed field hidden',()=>{
  const field=new DeepField({count:64}),p=field.root,g=p.geometry;
  const camera=new PerspectiveCamera(50,1,.1,2);
  function before(x){
    p.position.set(x,0,-12);
    p.updateMatrixWorld(true);
    p.onBeforeRender(viewport(640,640),null,camera,g,p.material);
    return g.drawRange.count
  }
  assert.equal(before(40),0);
  assert.equal(before(0),Infinity);
  assert.equal(before(40),0);
  field.dispose();
  assert.deepEqual(g.drawRange,{start:0,count:Infinity});
});
