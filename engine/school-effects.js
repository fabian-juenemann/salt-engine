import {Group} from 'three';
import {DiveField} from './dive-effects.js';
import {bindSchoolModels,schoolBitmap} from './swim-school.js';
import {warmResources} from './lifetime.js';
import {loadModel} from './models.js';

function checkLayer(n){
  if(n!==null&&(!Number.isInteger(n)||n<0||n>31))throw RangeError('Reflection layer must be in [0,31]')
}

// The pose cache draws private scenes. Stage needs to see these on
// context loss to detach the old generation's Three cleanup listeners.
// Only pass this adapter to FishSchool's cacheRenderer.
export function schoolPoseRenderer(stage){
  const r=stage.renderer;
  if(!r.isWebGLRenderer)return r;
  const views=new Set();
  stage.own({views,dispose(){views.clear()}});
  const capture=(scene,camera)=>{
    if(!views.has(scene)){
      views.add(scene);
      const geometry=scene.children[0]?.geometry;
      function drop(){
        views.delete(scene);geometry.removeEventListener('dispose',drop)
      }
      geometry?.addEventListener('dispose',drop)
    }
    return r.render(scene,camera)
  };
  return new Proxy(r,{get:(target,key)=>key==='render'?capture:target[key]})
}

const output='#include <tonemapping_fragment>';
const original='uniform float turbidity,lightPower,caustics;';
const grade=`
      vec3 entry=saltWaterEntry(vWorld);
      vec3 key=saltWaterLight(vWorld,.8)*tintAt(entry);
      float edge=1.-abs(dot(N,V));
      float pulse=saltDivePulse(vWorld);
      vec3 bounce=vec3(.39,.55,.66)*(1.-.84*saltDiveNight);
      vec3 dye=gl_FragColor.rgb*(bounce+key*.23);
      dye+=vec3(.13,.41,.53)*(edge*edge+.5)*pulse*(.24+saltDiveNight);
      gl_FragColor.rgb=saltWaterMedium(dye,cameraPosition,vWorld);
      `+output;

// Retain the stock anatomy, deformation, LOD transitions and iridescent
// material. Fold out the local caustic pattern and secondary haze.
export function shadeSchool(school,field,{reflectionLayer=null,wakeDensity=.109}={}){
  checkLayer(reflectionLayer);
  if(!Number.isFinite(wakeDensity)||wakeDensity<0)throw RangeError('Invalid wake density');
  if(!(field instanceof DiveField)||field.volume.closed)throw TypeError('Expected a live DiveField');
  const bodies=[],programs=new Set(),wakes=new Set();
  for(const mesh of school.root.children){
    const row=mesh.material;
    if(!Array.isArray(row)||!row.length)continue;
    if(row[0].defines?.WAKE){wakes.add(row[0]);continue}
    if(row[0].defines?.LEVEL===undefined)continue;
    for(const m of row){
      if(programs.has(m))continue;
      if(!m.fragmentShader.includes(output)||!m.fragmentShader.includes(original))
        throw Error('Expected unmodified FishSchool materials');
      programs.add(m)
    }
    bodies.push(mesh)
  }
  if(!programs.size)throw TypeError('Expected a live FishSchool');
  if(reflectionLayer!==null)for(const mesh of bodies)mesh.layers.enable(reflectionLayer);
  for(const m of wakes)m.uniforms.turbidity={value:wakeDensity};
  for(const m of programs){
    Object.assign(m.uniforms,field.uniforms);
    m.fragmentShader=field.header+m.fragmentShader.replace(original,
      'uniform float lightPower; const float turbidity=0.,caustics=0.;').replace(output,grade);
    m.needsUpdate=true
  }
  return school
}

function requests(school,entries,replace){
  if(!school?.root?.isGroup||!school.root.children.length||!Array.isArray(entries)||!entries.length)
    throw TypeError('Expected a live school and one or more model groups');
  const seen=new Set(),jobs=[];
  for(const entry of entries){
    const {url,bitmap=0,indices}=entry;
    if(!(typeof url==='string'&&url.length||url instanceof URL)||![0,1,2].includes(bitmap)||
        !Array.isArray(indices)||!indices.length)throw TypeError('Invalid model request');
    for(const i of indices){
      if(!Number.isInteger(i)||i<0||i>=school.count||seen.has(i))throw RangeError('Expected disjoint school indices');
      seen.add(i)
    }
    jobs.push({...entry,url:String(url),indices:indices.slice()})
  }
  if(replace&&seen.size!==school.count)throw RangeError('Replacement needs every school index');
  return {jobs,count:seen.size}
}

// Install the complete set atomically. Until the first successful update,
// procedural bodies, wake trails and the school clock continue as before.
export function loadSchoolModels(stage,school,entries,{
  light,sea=null,meshopt,signal:outside,reflectionLayer=null,replace=false,lowDetail=.32
}={}){
  checkLayer(reflectionLayer);
  if(!Number.isFinite(lowDetail)||lowDetail<0||lowDetail>1)throw RangeError('Invalid model detail');
  if(!light?.surface||sea?.closed||meshopt!==undefined&&typeof meshopt!=='function')
    throw TypeError('Expected shared lighting and an optional decoder factory');
  if(outside!=null&&(typeof outside.addEventListener!=='function'||typeof outside.removeEventListener!=='function'))
    throw TypeError('Expected an AbortSignal');
  if(typeof replace!=='boolean'||!stage?.scene?.isObject3D||stage.disposed)throw TypeError('Expected a live stage and boolean replace flag');
  const {jobs,count}=requests(school,entries,replace);
  const root=new Group(),bindings=[],hidden=new Map(),stop=new AbortController(),{signal}=stop;
  root.name='Salt school actors';root.visible=false;root.userData.noBake=true;
  const stats={ready:false,error:null,count,visible:0,submitted:0,draws:0,triangles:0,bytes:0};
  stage.scene.add(root);
  if(outside?.aborted)dispose();else outside?.addEventListener('abort',dispose,{once:true});
  async function load(spec,decoder){
    const model=await loadModel(spec.url,{signal,meshopt:decoder,
      configure:spec.bitmap?schoolBitmap(spec.bitmap):undefined});
    try{
      signal.throwIfAborted();
      const mesh=bindSchoolModels(school,model,{...spec,light,sea});
      bindings.push(mesh);root.add(mesh.root);
      if(reflectionLayer!==null)mesh.root.traverse(n=>{if(n.isMesh)n.layers.enable(reflectionLayer)});
      stats.bytes+=mesh.stats.bytes
    }finally{
      // The binding pins the mesh and bitmap until its actor is released.
      model.dispose()
    }
  }
  async function prepare(){
    try{
      await new Promise(resolve=>setTimeout(resolve,0));
      signal.throwIfAborted();
      const decoder=await meshopt?.(signal);
      signal.throwIfAborted();
      if(decoder)await decoder.ready;
      signal.throwIfAborted();
      await Promise.all(jobs.map(spec=>load(spec,decoder)));
      signal.throwIfAborted();
      if(!stage.lost)await warmResources(stage.renderer,root,{camera:stage.camera,scene:stage.scene,
        target:stage.pass?.main,signal,maxUploads:1});
      signal.throwIfAborted();
      stats.ready=true;return true
    }catch(error){
      if(!signal.aborted)stats.error=String(error?.message||error);
      dispose();return false
    }
  }
  const options={cull:true,detail:1};
  function update(camera,height,{low=false,reflect=false}={}){
    if(!stats.ready)return stats;
    options.cull=!reflect;options.detail=low?lowDetail:1;
    stats.visible=stats.submitted=stats.draws=stats.triangles=0;
    for(const binding of bindings){
      const s=binding.update(camera,height,options);
      stats.visible+=s.visible;stats.submitted+=s.submitted;
      stats.draws+=s.draws;stats.triangles+=s.triangles
    }
    if(replace&&!hidden.size)for(const m of school.root.children){
      if(m.material?.[0]?.defines?.LEVEL===undefined)continue;
      hidden.set(m,m.layers.mask);m.layers.disableAll()
    }
    root.visible=true;
    return stats
  }
  function dispose(){
    if(signal.aborted)return;
    outside?.removeEventListener('abort',dispose);
    stop.abort();root.removeFromParent();root.visible=false;
    for(const [mesh,mask] of hidden)mesh.layers.mask=mask;
    hidden.clear();
    for(const group of bindings)group.dispose();
    bindings.length=0;stats.ready=false;
    stats.visible=stats.submitted=stats.draws=stats.triangles=stats.bytes=0
  }
  const ready=signal.aborted?Promise.resolve(false):new Promise(resolve=>{
    // A caller-supplied decoder may ignore abort. Resolve cancellation now
    // and let any eventual completion hit the signal check before loading.
    const canceled=()=>resolve(false);
    signal.addEventListener('abort',canceled,{once:true});
    prepare().then(value=>{signal.removeEventListener('abort',canceled);resolve(value)})
  });
  return {root,update,stats,ready,dispose}
}
