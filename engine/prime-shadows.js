import {BackSide,DoubleSide,FrontSide,Group,MeshDepthMaterial,OrthographicCamera,PCFShadowMap,PCFSoftShadowMap,WebGLRenderTarget} from 'three';
import {compileForTarget} from './context.js';

// compileAsync prepares visible colour materials. Three builds the separate
// directional / spot depth variant only at the first shadow draw.
export async function primeShadows(renderer,root,{camera,scene,target,signal}={}){
  signal?.throwIfAborted();
  const map=renderer?.shadowMap;
  const empty={count:0,dispose(){}};
  if(!map||![PCFShadowMap,PCFSoftShadowMap].includes(map.type)||!root)return empty;
  if(!scene){scene=root;while(scene.parent)scene=scene.parent}
  let light;
  scene.traverseVisible(o=>{if(!light&&o.castShadow&&(o.isDirectionalLight||o.isSpotLight||o.isSunLight))light=o});
  if(!light)return empty;
  const passes=new Map(),made=[],batch=new Group();
  root.traverse(o=>{
    if(!o.isMesh||!o.castShadow||o.isBatchedMesh)return;
    const g=o.geometry,m=g.morphAttributes??{},custom=o.customDepthMaterial;
    for(const surface of Array.isArray(o.material)?o.material:[o.material]){
      if(!surface?.visible||surface.isNodeMaterial||custom?.isNodeMaterial||
         !custom&&(surface.displacementMap||surface.clipShadows||surface.wireframe))continue;
      const side=surface.shadowSide??(surface.side===DoubleSide?DoubleSide:surface.side===BackSide?FrontSide:BackSide);
      // The shadow pass copies these from the visible material, so the program must match.
      const {map:paint=null,alphaMap=null}=surface,alphaTest=surface.alphaToCoverage===true?.5:surface.alphaTest;
      const key=[custom?.uuid,side,alphaTest>0,paint?.channel,alphaMap?.channel,!!o.isSkinnedMesh,!!o.isInstancedMesh,!!o.instanceColor,!!o.morphTexture,
        m.position?.length,m.normal?.length,m.color?.length,g.attributes.position?.itemSize].join('/');
      if(passes.has(key))continue;
      const depth=custom??new MeshDepthMaterial();
      Object.assign(depth,{side,alphaTest,map:paint,alphaMap});
      passes.set(key,depth);if(!custom)made.push(depth);
      // Compile against borrowed geometry and skeleton flags, never reparent or draw.
      batch.children.push(Object.create(o,{
        material:{value:depth},children:{value:[]},parent:{value:null},visible:{value:true}
      }))
    }
  });
  const count=passes.size;
  if(!count)return empty;
  // Match Three's renderBufferDirect(shadowCamera, null, ...) and light counts.
  const background=Object.create(scene,{fog:{value:null},environment:{value:null},overrideMaterial:{value:null}});
  const temporary=target?null:new WebGLRenderTarget(1,1);
  // Materials of the scene are only borrowed.
  function dispose(){for(const mat of made)mat.dispose();made.length=0;passes.clear()}
  try{
    const previous=map.enabled;
    let pending;
    try{
      map.enabled=true;
      pending=compileForTarget(renderer,batch,light.shadow?.getCamera?.(0)??light.shadow?.camera??camera??new OrthographicCamera(),background,target??temporary)
    }finally{map.enabled=previous}
    await pending;
    signal?.throwIfAborted();
    // Resolve locations once after asynchronous link. This also lets ANGLE
    // finish the program before the interactive draw that first consumes it.
    for(const mat of passes.values()){
      const program=renderer.properties?.get(mat)?.currentProgram;
      program?.getUniforms?.();
      program?.getAttributes?.()
    }
    return {count,dispose}
  }catch(e){dispose();throw e}
  finally{batch.children.length=0;temporary?.dispose()}
}
