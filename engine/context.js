import {
  BufferGeometry,Camera,DataTexture,EventDispatcher,InstancedMesh,Material,
  Scene,WebGLRenderer,WebGLRenderTarget
} from 'three';

// Three installs a fresh set of GPU cleanup listeners after each restore.
// The old ones still reference the lost WebGL objects. Capture their identity
// on private, one-use resources, independent of symbol names or minification.
// Never patch a user object, a Three prototype, or a WebGL context.
const generations=new WeakMap();
const keys=['target','mesh','geometry','texture'];
const own=(o,key)=>o==null?undefined:Object.getOwnPropertyDescriptor(o,key)?.value;

// setRenderTarget restores the target's own rectangle or a floored screen
// rectangle. Explicit renderer.setViewport/setScissor overrides use rounding
// instead. Only an ambiguous override needs a GL read, never the default
// unbound, integer-pixel Stage startup.
function preserveArea(renderer,target,gl,next){
  // Reuse the target's vector type so standalone texture helpers do not
  // pull a second copy of Three into a bundle with an external renderer.
  const rect=(target||next).viewport;
  const ratio=target?1:renderer.getPixelRatio();
  const view=renderer.getViewport(rect.clone()),box=renderer.getScissor(rect.clone());
  const resetView=target?target.viewport:view.clone().multiplyScalar(ratio).floor();
  const resetBox=target?target.scissor:box.clone().multiplyScalar(ratio).floor();
  const needView=!renderer.getCurrentViewport(rect.clone()).equals(resetView);
  const rounded=box.clone().multiplyScalar(ratio).round();
  const current=!rounded.equals(resetBox)&&gl.getParameter(gl.SCISSOR_BOX);
  const needBox=current&&rounded.equals(rect.clone().fromArray(current));
  const test=renderer.getScissorTest();
  const needTest=target&&test!==target.scissorTest&&gl.isEnabled(gl.SCISSOR_TEST)===test;
  return ()=>{
    if(needView)renderer.setViewport(view);
    if(needBox)renderer.setScissor(box);
    if(needTest)renderer.setScissorTest(test)
  }
}

export function passTarget(stage){
  const main=stage.pass?.main;
  if(main?.isWebGLRenderTarget)return main
}

// Three chooses the output shader variant synchronously. Release the target
// before waiting for parallel links so another draw can safely interleave.
export function compileForTarget(renderer,root,camera,scene,target){
  if(renderer.isCanvasRenderer)return renderer.compileAsync?.(root,camera,scene);
  const old=target===undefined?undefined:renderer.getRenderTarget?.();
  if(old===undefined||old===target||!renderer.setRenderTarget)return renderer.compileAsync(root,camera,scene);
  const face=renderer.getActiveCubeFace?.()??0,mip=renderer.getActiveMipmapLevel?.()??0;
  const restore=renderer.isWebGLRenderer&&renderer.getCurrentViewport?
    preserveArea(renderer,old,renderer.getContext(),target):null;
  try{
    renderer.setRenderTarget(target);
    return renderer.compileAsync(root,camera,scene)
  }finally{renderer.setRenderTarget(old,face,mip);restore?.()}
}

// One pixel that needs the same programs as the given target.
export function pixelFor(target){
  if(!target?.isWebGLRenderTarget)return null;
  const pixel=target.clone();
  // A clone shares a depth texture that its target only borrows, and three would shrink it.
  pixel.depthTexture=null;
  pixel.setSize(1,1);
  return pixel
}

// Drivers finish a program at its first draw, which can take longer than the link.
// This draws one object alone, under the lights of its scene, into the pixel of
// pixelFor. The picture, its counts and the shadow maps stay as they are.
export function drawForTarget(renderer,object,camera,scene,pixel){
  if(!renderer.isWebGLRenderer||!pixel?.isWebGLRenderTarget)return;
  const none=()=>{};
  const alone=(of,more)=>Object.create(of,Object.fromEntries(Object.entries({
    visible:true,children:[],onBeforeRender:none,onAfterRender:none,...more
  }).map(([key,value])=>[key,{value,writable:true}])));
  // A pass may show the object on a layer that the camera does not have between frames.
  const parts=[alone(object,{frustumCulled:false,material:object.material,layers:camera.layers})];
  scene.traverseVisible(o=>{if(o.isLight)parts.push(alone(o))});
  const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
  const restore=preserveArea(renderer,old,renderer.getContext(),pixel);
  const shadows=renderer.shadowMap,{autoUpdate,needsUpdate}=shadows;
  // The frame number goes on. With an old one, three would take the next frame for this one and upload nothing new.
  const xr=renderer.xr.enabled,clear=renderer.autoClear,{frame,...counts}=renderer.info.render;
  try{
    shadows.autoUpdate=shadows.needsUpdate=renderer.xr.enabled=false;
    renderer.autoClear=true;
    renderer.setRenderTarget(pixel);
    renderer.render(alone(scene,{children:parts,background:null,overrideMaterial:null,matrixWorldAutoUpdate:false}),camera)
  }finally{
    // The settings first, so that nothing the driver says can leave the shadows or the headset off.
    Object.assign(shadows,{autoUpdate,needsUpdate});
    renderer.xr.enabled=xr;renderer.autoClear=clear;Object.assign(renderer.info.render,counts);
    renderer.setRenderTarget(old,face,mip);restore()
  }
}

export function trackForLoss(renderer,owned){
  if(!(renderer instanceof WebGLRenderer)||renderer.getContext().isContextLost()||renderer.xr.isPresenting)return false;
  const token={gl:renderer.getContext(),binding:own(own(renderer,'properties'),'get')};
  function capture(object,key){
    const listen=object.addEventListener;
    object.addEventListener=function(type,listener){
      if(type==='dispose')token[key]??=listener;
      return listen.call(this,type,listener)
    };
    return object
  }
  const geometry=capture(new BufferGeometry(),'geometry');
  const material=new Material();
  const mesh=capture(new InstancedMesh(geometry,material,1),'mesh');
  const texture=capture(new DataTexture(new Uint8Array(4),1,1),'texture');
  const target=capture(new WebGLRenderTarget(1,1,{depthBuffer:false}),'target');
  const scene=new Scene(),camera=new Camera();
  // Invisible material registers geometry and instance buffers during
  // projection, but produces no draw, shader variant or camera image.
  material.visible=false;mesh.frustumCulled=false;scene.add(mesh);texture.needsUpdate=true;
  const previous=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
  const restoreArea=preserveArea(renderer,previous,token.gl,target);
  const clear=renderer.autoClear,counts={...renderer.info.render};
  try{
    renderer.autoClear=false;
    renderer.initTexture(texture);
    renderer.setRenderTarget(target);
    renderer.render(scene,camera)
  }finally{
    renderer.setRenderTarget(previous,face,mip);restoreArea();renderer.autoClear=clear;
    mesh.dispose();geometry.dispose();material.dispose();target.dispose();texture.dispose();
    Object.assign(renderer.info.render,counts)
  }
  if(!keys.every(key=>typeof token[key]==='function'))return false;
  generations.set(owned,token);
  return true
}

// Discover only Three resources. Do not recurse into userData, invoke
// getters, walk the DOM, or dispose managers, bitmaps or shared CPU state.
function candidates(scene,owned,pass){
  const found={target:new Set(),mesh:new Set(),geometry:new Set(),texture:new Set()};
  const seen=new Set();
  function visit(o){
    if(!(o instanceof EventDispatcher)||seen.has(o))return;
    seen.add(o);
    if(own(o,'isRenderTarget')){
      found.target.add(o);fields(o)
    }else if(own(o,'isTexture')){
      found.texture.add(o);visit(own(o,'renderTarget'))
    }else if(own(o,'isBufferGeometry')){
      found.geometry.add(o)
    }else if(own(o,'isObject3D')){
      if(own(o,'isInstancedMesh'))found.mesh.add(o);
      if(own(o,'isScene')){
        visit(own(o,'background'));visit(own(o,'environment'));visit(own(o,'overrideMaterial'))
      }
      // Three lights own their target and, for variance shadows, a blur
      // target. A spotlight cookie can live only on the light. Shadow
      // casters can likewise have texture maps outside the visible material.
      if(own(o,'isLight')){
        const shadow=own(o,'shadow');
        visit(own(o,'map'));visit(own(shadow,'map'));visit(own(shadow,'mapPass'))
      }
      visit(own(o,'customDepthMaterial'));visit(own(o,'customDistanceMaterial'));
      visit(own(o,'geometry'));collect(own(o,'material'));visit(own(o,'morphTexture'));
      visit(own(own(o,'skeleton'),'boneTexture'));collect(own(o,'children'))
    }else if(own(o,'isMaterial')){
      fields(o);uniforms(own(o,'uniforms'))
    }
  }
  function collect(value){
    if(value instanceof EventDispatcher)visit(value);
    else if(Array.isArray(value)){
      for(let i=0;i<value.length;i++)visit(own(value,i))
    }else if(value instanceof Map){
      for(const o of Map.prototype.values.call(value))visit(o)
    }else if(value instanceof Set){
      for(const o of Set.prototype.values.call(value))visit(o)
    }
  }
  function uniforms(slots){
    if(!slots||typeof slots!=='object')return;
    for(const name of Object.keys(slots)){
      const slot=own(slots,name);
      if(slot&&typeof slot==='object')collect(own(slot,'value'))
    }
  }
  function fields(manager){
    if(!manager||typeof manager!=='object'||ArrayBuffer.isView(manager))return;
    for(const key of Object.keys(manager)){
      if(key!=='userData'&&key!=='_listeners')collect(own(manager,key))
    }
  }
  function inspect(h){
    if(!h||typeof h!=='object')return;
    if(h instanceof EventDispatcher){visit(h);return}
    fields(h);uniforms(own(h,'uniforms'));
    // Full-screen passes can be temporarily detached and still own targets. The photoreal30
    // helpers (prepass, depth pyramid, occlusion, soft particles) are plain objects with targets.
    for(const slot of ['quad','temporal','autoExposure','prepass','pyramid','_occlusionPass','_soft'])fields(own(h,slot));
    fields(own(own(h,'temporal'),'motion'))
  }
  visit(scene);
  for(const handle of owned)inspect(handle);
  if(pass&&!owned.has(pass))inspect(pass);
  return found
}

export function releaseForLoss(scene,owned,pass){
  const token=generations.get(owned);
  if(!token?.gl.isContextLost())return 0;
  generations.delete(owned);
  const items=candidates(scene,owned,pass);
  let count=0;
  for(const key of keys){
    const release=token[key];
    for(const target of items[key]){
      if(!EventDispatcher.prototype.hasEventListener.call(target,'dispose',release))continue;
      // Lost GPU resources are already invalid. Never call disposal handlers:
      // geometry cleanup can delete a second renderer's shared instance limit,
      // and texture cleanup can invoke an application's method overrides.
      if(key==='target'&&typeof token.binding==='function'){
        // Three r187 tracks the last bound depth separately. It may now differ
        // from target.depthTexture. Match only this generation's exact listener.
        const props=token.binding(target);
        const depth=own(props,'__boundDepthTexture'),detach=own(props,'__depthDisposeCallback');
        if(depth instanceof EventDispatcher){
          items.texture.add(depth);
          if(typeof detach==='function')EventDispatcher.prototype.removeEventListener.call(depth,'dispose',detach)
        }
      }
      EventDispatcher.prototype.removeEventListener.call(target,'dispose',release);
      count++
    }
  }
  return count
}
