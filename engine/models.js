// Optional entry point. Keep the glTF parser and animation helpers out of the core bundle.
import {
  AnimationMixer,Box3,Cache,Group,LoadingManager,LoopOnce,LoopRepeat,NoColorSpace,
  Quaternion,RepeatWrapping,SRGBColorSpace,Vector3
} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {disposeTree,memoryOf} from './lifetime.js';

let _meshoptPromise=null;
const _loadMeshopt=()=>_meshoptPromise??=import('three/addons/libs/meshopt_decoder.module.js')
  .then(async({MeshoptDecoder})=>{await MeshoptDecoder.ready;return MeshoptDecoder});
// Stand-in decoder: GLTFLoader invokes it only when EXT_meshopt_compression is present.
const _lazyMeshopt=Object.freeze({
  supported:true,
  get ready(){return _loadMeshopt()},
  decodeGltfBufferAsync:(...args)=>_loadMeshopt().then(d=>d.decodeGltfBufferAsync(...args))
});

const _ktx2ByRenderer=new WeakMap();
const _defaultKtx2Workers=()=>typeof navigator!=='undefined'&&Number.isFinite(navigator.hardwareConcurrency)
  ?Math.min(4,Math.max(2,Math.floor(navigator.hardwareConcurrency)-1)):2;
function _ktx2Key(decoderURL){
  const raw=String(decoderURL);
  try{if(typeof location!=='undefined'&&location.href)return new URL(raw,location.href).href;}catch{}
  return raw;
}
function _resolveKtx2Loader(renderer,decoderURL='basis/',workers=_defaultKtx2Workers()){
  if(!renderer)throw Error('KTX2 loading requires a WebGLRenderer');
  const key=_ktx2Key(decoderURL);
  let byPath=_ktx2ByRenderer.get(renderer);
  if(!byPath){byPath=new Map();_ktx2ByRenderer.set(renderer,byPath)}
  let cached=byPath.get(key);
  if(!cached){
    const count=Math.max(1,Math.min(8,workers|0||_defaultKtx2Workers()));
    cached=(async()=>{
      const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');
      return new KTX2Loader().setTranscoderPath(String(decoderURL)).setWorkerLimit(count).detectSupport(renderer);
    })();
    cached.catch(()=>{if(byPath.get(key)===cached)byPath.delete(key);});
    byPath.set(key,cached);
  }
  return cached;
}
/** Shared KTX2Loader singleton per renderer and transcoder URL (multi-worker by default). */
export function getKtx2Loader(renderer,decoderURL='basis/',workers=_defaultKtx2Workers()){
  return _resolveKtx2Loader(renderer,decoderURL,workers);
}
function _lazyKtx2(renderer,decoderURL,workers){
  const get=()=>_resolveKtx2Loader(renderer,decoderURL,workers);
  return {
    isKTX2Loader:true,
    parse(buffer,done,fail){get().then(l=>l.parse(buffer,done,fail),fail)},
    load(url,done,progress,fail){get().then(l=>l.load(url,done,progress,fail),fail)}
  };
}

/** True when the WebGL2 renderer supports native BC5_UNORM (EXT_texture_compression_rgtc). */
export function hasRgtcSupport(renderer){
  if(!renderer)return false;
  if(typeof renderer.extensions?.has==='function'){
    return !!(renderer.extensions.has('EXT_texture_compression_rgtc')||renderer.extensions.has('WEBGL_compressed_texture_rgtc'));
  }
  const gl=renderer.getContext?.();
  return !!gl?.getExtension?.('EXT_texture_compression_rgtc');
}

const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
function finite(n){
  if(!Number.isFinite(n))throw RangeError('Expected a finite number');
  return n
}
function seconds(t){
  if(finite(t)<0)throw RangeError('Time must be non-negative');
  return t
}

// Count decoded bytes of the primary file. A compressed response has no known decoded length.
export async function loadModel(url,options={}){
  const {signal,onProgress}=options;
  signal?.throwIfAborted();
  const response=await fetch(url,{signal});
  if(!response.ok){
    await response.body?.cancel();
    throw Error('Model request failed (HTTP '+response.status+')')
  }
  let source=response;
  if(onProgress&&response.body){
    let loaded=0;
    const total=response.headers.has('content-encoding')?null:Number(response.headers.get('content-length'))||null;
    const stream=response.body.pipeThrough(new TransformStream({
      transform(chunk,controller){
        signal?.throwIfAborted();
        loaded+=chunk.byteLength;
        onProgress({loaded,total});
        signal?.throwIfAborted();
        controller.enqueue(chunk)
      }
    }));
    source=new Response(stream)
  }
  const bytes=await source.arrayBuffer();
  const basePath=/^https?:/i.test(response.url)?new URL('.',response.url).href:'';
  return parseModel(bytes,{...options,basePath:options.basePath??basePath})
}

export async function parseModel(input,{
  basePath='',signal,draco,ktx2,decoderURL='basis/',meshopt='auto',configure,closeImages=!Cache.enabled,anisotropy=null,renderer=null,uploadQueue=null
}={}){
  signal?.throwIfAborted();
  const manager=new LoadingManager(),loader=new GLTFLoader(manager);
  // Three can recover from a missing texture by silently dropping its map.
  let failed=false;
  if(draco)loader.setDRACOLoader(draco);
  if(ktx2==='auto'){
    if(renderer)loader.setKTX2Loader(_lazyKtx2(renderer,decoderURL,_defaultKtx2Workers()));
  }else if(ktx2)loader.setKTX2Loader(ktx2);
  if(meshopt==='auto'||meshopt===true)loader.setMeshoptDecoder(_lazyMeshopt);
  else if(meshopt)loader.setMeshoptDecoder(meshopt);
  configure?.(loader);
  const onError=manager.onError;
  manager.onError=url=>{failed=true;onError?.(url)};
  const bytes=ArrayBuffer.isView(input)
    ?input.buffer.slice(input.byteOffset,input.byteOffset+input.byteLength):input;
  signal?.throwIfAborted();
  // FileLoader coalesces dependency requests across managers. Do not cancel a
  // sibling's buffer. Reject immediately and release any late parse result.
  return new Promise((resolve,reject)=>{
    const cancel=()=>reject(signal.reason);
    signal?.addEventListener('abort',cancel,{once:true});
    loader.parseAsync(bytes,basePath).then(async gltf=>{
      const sources=new Group();
      for(const scene of gltf.scenes)sources.add(scene);
      try{
        signal?.throwIfAborted();
        if(failed)throw Error('Failed to load a model dependency');
        if(!gltf.scene)throw Error('Model has no default scene');
        if(Number.isFinite(anisotropy)&&anisotropy>1){
          const maxA=renderer?.capabilities?.getMaxAnisotropy?.()??16;
          const cap=Math.max(1,Math.min(maxA,Math.round(anisotropy)));
          sources.traverse(node=>{
            const mats=Array.isArray(node.material)?node.material:node.material?[node.material]:[];
            for(const m of mats)for(const v of Object.values(m)){
              if(v?.isTexture)v.anisotropy=Math.max(v.anisotropy||1,cap);
            }
          });
        }
        if(uploadQueue&&typeof uploadQueue.prepare==='function'){
          await uploadQueue.prepare(sources,{signal});
          signal?.throwIfAborted();
        }
        resolve(new ModelAsset(gltf,sources,closeImages))
      }catch(error){
        disposeTree(sources,{closeImages});
        reject(error)
      }
    }).catch(reject).finally(()=>signal?.removeEventListener('abort',cancel))
  })
}

// The asset owns the immutable render resources of every scene. Disposal
// closes the factory immediately. Live actors pin the backing buffers.
export class ModelAsset{
  #sources;#closeImages;#live=0;#closed=false;
  constructor(gltf,sources,closeImages){
    this.#sources=sources;this.#closeImages=closeImages;
    this.scenes=gltf.scenes.map(s=>s.name);
    this.defaultScene=gltf.scenes.indexOf(gltf.scene);
    this.clips=gltf.animations;
    const views=new Set();
    let animations=0;
    for(const clip of this.clips)for(const track of clip.tracks){
      for(const view of [track.times,track.values])if(!views.has(view)){
        views.add(view);animations+=view.byteLength
      }
    }
    // Animation tracks for unnamed nodes refer to source UUIDs. Keep that
    // address as the node name across clones, whose UUIDs are always fresh.
    if(this.clips.length)sources.traverse(node=>{if(!node.name)node.name=node.uuid});
    const memory=memoryOf(sources);
    this.memory={...memory,animations,total:memory.total+animations}
  }
  get instances(){return this.#live}
  get closed(){return this.#closed}
  instantiate({scene=this.defaultScene,cloneMaterials=false,castShadow,receiveShadow}={}){
    if(this.#closed)throw Error('Model asset is closed');
    if(!Number.isInteger(scene)||!this.#sources.children[scene])throw RangeError('Unknown model scene');
    const root=clone(this.#sources.children[scene]);
    const release=()=>{this.#live--;this.#collect()};
    const actor=new Actor(root,this.clips,release,cloneMaterials,castShadow,receiveShadow);
    this.#live++;
    return actor
  }
  #collect(){
    if(!this.#closed||this.#live||!this.#sources)return;
    const sources=this.#sources;
    this.#sources=null;this.clips=[];
    disposeTree(sources,{closeImages:this.#closeImages})
  }
  dispose(){this.#closed=true;this.#collect()}
}

function copyMaterial(material,copies){
  if(!copies.has(material))copies.set(material,material.clone());
  return copies.get(material)
}
function clipTime(t,duration,loop){
  finite(t);
  if(!loop||!duration)return clamp(t,0,duration);
  return t<0?(t%duration+duration)%duration:t%duration
}

export class Actor{
  #release;#owned=new Set();#morphs=new Map();#overrides=new Set();
  #layers=new Map();#duration=0;#elapsed=0;#action=null;
  constructor(root,clips,release,cloneMaterials,castShadow,receiveShadow){
    this.root=root;this.clips=clips;this.mixer=new AnimationMixer(root);this.#release=release;
    const copies=new Map(),skins=new Map();
    root.traverse(node=>{
      if(node.isInstancedMesh)this.#owned.add(node);
      if(node.isSkinnedMesh){
        // SkeletonUtils creates a new skeleton per primitive. Share one
        // bone texture for primitives using the same rig within this actor.
        const skin=node.skeleton,bind=skin.boneInverses,prior=skins.get(bind);
        if(skin.bones.some(b=>!b))throw Error('Skin references joints outside its scene');
        if(prior&&prior.bones.every((b,i)=>b===skin.bones[i]))node.skeleton=prior;
        else{
          skins.set(bind,skin);skin.boneInverses=bind.map(m=>m.clone());
          this.#owned.add(skin)
        }
        // A bind-pose sphere quickly goes stale. Cull animated groups at the application level.
        node.frustumCulled=false
      }
      if(!node.material)return;
      if(castShadow!==undefined)node.castShadow=castShadow;
      if(receiveShadow!==undefined)node.receiveShadow=receiveShadow;
      if(cloneMaterials)node.material=Array.isArray(node.material)
        ?node.material.map(m=>copyMaterial(m,copies)):copyMaterial(node.material,copies);
    });
    for(const material of copies.values())this.#owned.add(material);
    this.#indexMorphs()
  }
  #indexMorphs(){
    this.#morphs.clear();
    this.root.traverse(node=>{
      if(!node.material||!node.morphTargetDictionary||!node.morphTargetInfluences)return;
      for(const [name,index] of Object.entries(node.morphTargetDictionary)){
        let morph=this.#morphs.get(name);
        if(!morph)this.#morphs.set(name,morph={targets:[],weight:0});
        morph.targets.push({values:node.morphTargetInfluences,index,base:0})
      }
    });
    this.morphNames=[...this.#morphs.keys()]
  }
  // Index the morph targets again after their arrays or indices changed (stripZeroMorphTargets).
  // Held pose() weights stay on by name.
  refreshMorphs(){
    this.#check();
    this.#restore();
    const held=[...this.#overrides].map(m=>[[...this.#morphs].find(([,v])=>v===m)[0],m.weight]);
    this.#overrides.clear();
    this.#indexMorphs();
    for(const [name,weight] of held){
      const m=this.#morphs.get(name);
      if(m){m.weight=weight;this.#overrides.add(m)}
    }
    return this.#apply()
  }
  get disposed(){return !this.#release}
  get action(){return this.#action}
  #check(){if(!this.#release)throw Error('Actor is disposed')}
  #clip(id){
    this.#check();
    const clip=typeof id==='string'?this.clips.find(c=>c.name===id):Number.isInteger(id)&&this.clips[id];
    if(!clip)throw RangeError('Unknown animation clip '+id);
    return clip
  }
  // Never capture a face override in a mixer's bind pose. Restore the
  // underlying values before advancing, including on constant tracks.
  #restore(){
    for(const m of this.#overrides)for(const t of m.targets)t.values[t.index]=t.base
  }
  #apply(){
    for(const m of this.#overrides)for(const t of m.targets){
      t.base=t.values[t.index];t.values[t.index]=m.weight
    }
    return this
  }
  pose(name,weight){
    this.#check();
    const m=this.#morphs.get(name);
    if(!m)throw RangeError('Unknown morph target '+name);
    if(weight!==null)finite(weight);
    this.#restore();
    if(weight===null)this.#overrides.delete(m);
    else{m.weight=weight;this.#overrides.add(m)}
    return this.#apply()
  }
  #clear(){
    this.mixer.stopAllAction();
    this.#action=null;this.#layers.clear();this.#duration=0
  }
  play(id,{fade=.2,loop=true,speed=1,start}={}){
    const clip=this.#clip(id);
    seconds(fade);finite(speed);
    if(start!==undefined)finite(start);
    const action=this.mixer.clipAction(clip);
    const blend=fade>0&&this.#action&&action!==this.#action;
    this.#restore();
    if(!blend)this.#clear();
    // Interrupted fades begin at their current weights, even when reversing.
    for(const a of this.#layers.keys())this.#layers.set(a,a.getEffectiveWeight());
    const from=this.#layers.get(action)??0;
    const t=start??(from?action.time:speed<0?clip.duration:0);
    this.#layers.set(action,from);this.#duration=blend?fade:0;this.#elapsed=0;
    this.#action=action;
    action.reset().setLoop(loop&&clip.duration>0?LoopRepeat:LoopOnce,loop?Infinity:1);
    action.clampWhenFinished=true;
    action.time=clipTime(t,clip.duration,loop);
    action.setEffectiveTimeScale(speed).setEffectiveWeight(blend?from:1).play();
    this.mixer.update(0);
    return this.#apply()
  }
  update(dt){
    this.#check();seconds(dt);
    if(!this.#action)return this;
    this.#restore();
    if(this.#duration){
      const f=Math.min(1,(this.#elapsed+=dt)/this.#duration);
      for(const [a,from] of this.#layers){
        if(f===1&&a!==this.#action){a.stop();this.#layers.delete(a)}
        else a.setEffectiveWeight(from*(1-f)+(a===this.#action?f:0))
      }
      if(f===1)this.#duration=0
    }
    this.mixer.update(dt);
    return this.#apply()
  }
  // Hold a deterministic pose without simulating skipped time or firing cues.
  sample(id,time,{loop=false}={}){
    const clip=this.#clip(id),t=clipTime(time,clip.duration,loop);
    if(this.#action?.getClip()!==clip||this.#duration)this.play(id,{fade:0,loop:false});
    this.#action.paused=true;this.#action.time=t;
    return this.update(0)
  }
  stop(){this.#check();this.#restore();this.#clear();return this.#apply()}
  bounds(target=new Box3()){
    this.#check();
    this.root.updateWorldMatrix(true,false);
    this.root.updateMatrixWorld(true);
    return target.setFromObject(this.root,true)
  }
  dispose(){
    if(this.disposed)return;
    const release=this.#release;
    this.#release=null;
    this.#clear();this.mixer.uncacheRoot(this.root);
    this.root.removeFromParent();this.root.clear();
    for(const item of this.#owned)item.dispose();
    this.#owned.clear();this.#overrides.clear();this.#morphs.clear();this.clips=[];
    release()
  }
}

// Rigid joints and positive uniform ancestor scales. Scratch stays local to
// this synchronous solver, so a crowd can reuse it without per-frame garbage.
const start=new Vector3(),middle=new Vector3(),end=new Vector3(),axis=new Vector3();
const bend=new Vector3(),elbow=new Vector3(),goal=new Vector3();
const inv=new Quaternion(),delta=new Quaternion(),savedA=new Quaternion(),savedB=new Quaternion();
const epsilon=1e-8;
function checkVector(v){
  finite(v.x);finite(v.y);finite(v.z);
  return v
}
function turn(joint,from,to){
  if(joint.parent){
    joint.parent.getWorldQuaternion(inv).invert();
    from.applyQuaternion(inv);to.applyQuaternion(inv)
  }
  delta.setFromUnitVectors(from.normalize(),to.normalize());
  joint.quaternion.premultiply(delta).normalize()
}

// Pole is a world-space direction from the shoulder or hip, target a world position.
// The cosine rule locates the elbow on the intersection of two spheres.
export function solveTwoBone(upper,lower,tip,target,pole,weight=1){
  if(lower.parent!==upper||tip.parent!==lower)throw RangeError('Expected consecutive joints');
  checkVector(target);checkVector(pole);
  const influence=clamp(finite(weight),0,1);
  tip.updateWorldMatrix(true,false);
  start.setFromMatrixPosition(upper.matrixWorld);
  middle.setFromMatrixPosition(lower.matrixWorld);
  end.setFromMatrixPosition(tip.matrixWorld);
  const a=start.distanceTo(middle),b=middle.distanceTo(end);
  if(!(Math.min(a,b)>epsilon))throw RangeError('Zero length limb');
  const distance=axis.subVectors(target,start).length(),near=Math.abs(a-b),far=a+b;
  const reachable=distance>=near-epsilon&&distance<=far+epsilon;
  if(influence===0)return reachable;
  if(distance<epsilon)axis.subVectors(end,start);
  if(axis.lengthSq()<epsilon**2)axis.subVectors(middle,start);
  axis.normalize();
  bend.copy(pole).addScaledVector(axis,-axis.dot(pole));
  if(bend.lengthSq()<epsilon**2){
    bend.subVectors(middle,start);
    bend.addScaledVector(axis,-axis.dot(bend));
    if(bend.lengthSq()<epsilon**2){
      if(Math.abs(axis.y)<.9)bend.set(0,1,0);else bend.set(1,0,0);
      bend.addScaledVector(axis,-axis.dot(bend))
    }
  }
  const d=clamp(distance,near,far),x=d>epsilon?(a*a-b*b+d*d)/(2*d):0;
  elbow.copy(start).addScaledVector(axis,x).addScaledVector(bend.normalize(),Math.sqrt(Math.max(0,a*a-x*x)));
  goal.copy(start).addScaledVector(axis,d);
  savedA.copy(upper.quaternion);savedB.copy(lower.quaternion);
  turn(upper,middle.sub(start),elbow.sub(start));
  tip.updateWorldMatrix(true,false);
  middle.setFromMatrixPosition(lower.matrixWorld);
  end.setFromMatrixPosition(tip.matrixWorld);
  turn(lower,end.sub(middle),goal.sub(middle));
  if(influence<1){
    upper.quaternion.slerp(savedA,1-influence);
    lower.quaternion.slerp(savedB,1-influence)
  }
  tip.updateWorldMatrix(true,false);
  return reachable
}

// Absolute rest-relative aiming prevents repeated calls accumulating rotations.
export class LookAt{
  #right;#forward;#up;
  constructor(joint,{yaw=.95,pitch=.5,forward=new Vector3(0,0,1),up=new Vector3(0,1,0)}={}){
    this.joint=joint;this.rest=joint.quaternion.clone();
    this.yaw=clamp(finite(yaw),0,Math.PI);
    this.pitch=clamp(finite(pitch),0,Math.PI/2);
    this.#forward=checkVector(forward).clone().normalize();
    this.#right=new Vector3().crossVectors(checkVector(up),this.#forward);
    if(this.#right.lengthSq()<epsilon**2)throw RangeError('Expected independent forward and up axes');
    this.#right.normalize();
    this.#up=new Vector3().crossVectors(this.#forward,this.#right)
  }
  update(target,weight=1){
    const j=this.joint,w=clamp(finite(weight),0,1);
    j.getWorldPosition(start);
    axis.subVectors(checkVector(target),start);
    if(j.parent)axis.applyQuaternion(j.parent.getWorldQuaternion(inv).invert());
    axis.applyQuaternion(inv.copy(this.rest).invert());
    const x=axis.dot(this.#right),y=axis.dot(this.#up),z=axis.dot(this.#forward);
    const yaw=clamp(Math.atan2(x,z),-this.yaw,this.yaw);
    const pitch=clamp(Math.atan2(y,Math.hypot(x,z)),-this.pitch,this.pitch);
    j.quaternion.copy(this.rest).multiply(delta.setFromAxisAngle(this.#up,w*yaw))
      .multiply(delta.setFromAxisAngle(this.#right,-w*pitch));
    return this
  }
  reset(){this.joint.quaternion.copy(this.rest);return this}
}

function _loadOneKtx2(loader,url,signal){
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const onAbort=()=>reject(signal.reason);
    signal?.addEventListener('abort',onAbort,{once:true});
    loader.load(
      url,
      tex=>{signal?.removeEventListener('abort',onAbort);if(signal?.aborted){tex.dispose();reject(signal.reason)}else resolve(tex)},
      undefined,
      err=>{signal?.removeEventListener('abort',onAbort);reject(err)}
    );
  });
}

/**
 * Load a cooked Salt 2.0 KTX2 PBR material set (color sRGB BC7, arm linear BC7, and capability-selected normal:
 * native BC5_UNORM when EXT_texture_compression_rgtc is supported, else portable UASTC normalMap twin).
 * Optionally stages GPU upload through UploadQueue to avoid mid-frame hitches.
 */
export async function loadKtx2MaterialSet(baseUrl,id,{
  renderer=null,ktx2=null,decoderURL='basis/',workers=_defaultKtx2Workers(),anisotropy=8,uploadQueue=null,useArh=false,signal
}={}){
  if(typeof id!=='string'||!id.trim())throw RangeError('Expected a material set id');
  signal?.throwIfAborted();
  const loader=ktx2||(await _resolveKtx2Loader(renderer,decoderURL,workers));
  signal?.throwIfAborted();
  const rgtc=hasRgtcSupport(renderer);
  const root=String(baseUrl).replace(/\/+$/,'')+'/'+encodeURIComponent(id)+'/'+encodeURIComponent(id);
  const normalEncoding=rgtc?'bc5':'uastc-ra';
  const normalUrl=rgtc?`${root}-normal.ktx2`:`${root}-normal-uastc.ktx2`;
  const armUrl=useArh?`${root}-arh.ktx2`:`${root}-arm.ktx2`;
  const [color,arm,normal]=await Promise.all([
    _loadOneKtx2(loader,`${root}-color.ktx2`,signal),
    _loadOneKtx2(loader,armUrl,signal),
    _loadOneKtx2(loader,normalUrl,signal)
  ]);
  const maxA=renderer?.capabilities?.getMaxAnisotropy?.()??16;
  const aniso=Number.isFinite(anisotropy)&&anisotropy>1?Math.max(1,Math.min(maxA,Math.round(anisotropy))):1;
  color.colorSpace=SRGBColorSpace;
  arm.colorSpace=NoColorSpace;
  normal.colorSpace=NoColorSpace;
  for(const [k,t] of [['color',color],['arm',arm],['normal',normal]]){
    t.name=`${id} ${k} ktx2`;
    t.wrapS=t.wrapT=RepeatWrapping;
    t.anisotropy=aniso;
    t.userData={...(t.userData||{}),saltKtx2:true,saltMaterialId:id,saltMapRole:k};
  }
  normal.userData.saltNormalEncoding=normalEncoding;
  if(uploadQueue&&typeof uploadQueue.upload==='function'){
    await uploadQueue.upload([color,arm,normal],{signal});
    signal?.throwIfAborted();
  }
  let disposed=false;
  return {
    id,
    maps:{color,arm,normal},
    normalEncoding,
    heightInB:!!useArh,
    compressed:true,
    dispose(){
      if(disposed)return;
      disposed=true;
      color.dispose();arm.dispose();normal.dispose();
    }
  };
}

/**
 * Prefetch and stage assets ahead of an announced camera cut so scene transitions
 * upload textures through UploadQueue off the hot draw frame with zero >34 ms hitches.
 */
export function createCutPrefetcher({
  renderer=null,uploadQueue=null,ktx2=null,decoderURL='basis/',meshopt='auto',anisotropy=8
}={}){
  const cache=new Map();
  let disposed=false;
  let pendingCount=0;
  const ctrl=new AbortController();

  function track(key,factory){
    if(disposed)return Promise.reject(Error('Cut prefetcher is disposed'));
    if(cache.has(key))return cache.get(key).promise;
    pendingCount++;
    const entry={key,value:null,promise:null};
    entry.promise=Promise.resolve().then(()=>factory(ctrl.signal)).then(
      val=>{entry.value=val;pendingCount--;return val},
      err=>{pendingCount--;cache.delete(key);throw err}
    );
    cache.set(key,entry);
    return entry.promise;
  }

  return {
    get pending(){return pendingCount},
    get size(){return cache.size},
    prefetchMaterial(baseUrl,id,opts={}){
      const key=`mat:${baseUrl}:${id}`;
      return track(key,signal=>loadKtx2MaterialSet(baseUrl,id,{
        renderer,uploadQueue,ktx2,decoderURL,anisotropy,...opts,signal:opts.signal??signal
      }));
    },
    prefetchModel(url,opts={}){
      const key=`glb:${url}`;
      return track(key,signal=>loadModel(url,{
        renderer,uploadQueue,ktx2:ktx2??(renderer?'auto':undefined),decoderURL,meshopt,anisotropy,...opts,signal:opts.signal??signal
      }));
    },
    prefetchUrl(url,opts={}){
      const key=`url:${url}`;
      return track(key,async signal=>{
        const r=await fetch(url,{signal:opts.signal??signal});
        if(!r.ok)throw Error(`Prefetch failed (${r.status}) for ${url}`);
        return r.arrayBuffer();
      });
    },
    get(key){return cache.get(key)?.value??null},
    async warmAll(){
      await Promise.all([...cache.values()].map(e=>e.promise));
    },
    clear(){
      for(const e of cache.values())e.value?.dispose?.();
      cache.clear();
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      ctrl.abort(new DOMException('Cut prefetcher disposed','AbortError'));
      for(const e of cache.values())e.value?.dispose?.();
      cache.clear();
    }
  };
}
