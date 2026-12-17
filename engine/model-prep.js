import {Cache} from 'three';
import {textureBytes} from './lifetime.js';

// Inspect all scenes before replacing anything. A bitmap may be used through
// several maps, materials, Sources or glTF scenes. Resize and close it once.
function collect(root,images){
  function visit(texture){
    if(!texture?.isTexture)return;
    const image=texture.source?.data;
    if(!image||typeof image.close!=='function')return;
    let group=images.get(image);
    if(!group){
      group={maps:new Set(),sources:new Map(),skip:false};
      images.set(image,group)
    }
    if(texture.isDataTexture||texture.isCompressedTexture||texture.isVideoTexture||
       texture.isRenderTargetTexture||texture.mipmaps?.length||image.data)group.skip=true;
    group.maps.add(texture);
    if(!group.sources.has(texture.source))group.sources.set(texture.source,texture)
  }
  function material(m){
    if(!m)return;
    for(const key in m)if(Object.hasOwn(m,key))visit(m[key]);
    if(m.uniforms)for(const u of Object.values(m.uniforms)){
      if(Array.isArray(u?.value))u.value.forEach(visit);else visit(u?.value)
    }
  }
  root.traverse(node=>{
    if(Array.isArray(node.material))node.material.forEach(material);
    else material(node.material)
  })
}
function release(image){
  try{image.close()}catch{/* Already closed by the host. */}
}
export async function reduceModelImages(model,maxEdge,{signal}={}){
  if(!Number.isSafeInteger(maxEdge)||maxEdge<1)throw RangeError('Expected a positive image edge in pixels.');
  const report={resized:0,savedImageBytes:0};
  const stopped=()=>signal?.aborted||model.closed||Cache.enabled||model.instances>1;
  if(typeof createImageBitmap!=='function'||model.instances||stopped())return report;
  const holder=model.instantiate(),images=new Map();
  try{
    collect(holder.root,images);
    for(let i=0;i<model.scenes?.length;i++)if(i!==model.defaultScene){
      const actor=model.instantiate({scene:i});
      try{collect(actor.root,images)}finally{actor.dispose()}
    }
    for(const [image,{maps,sources,skip}] of images){
      if(stopped())break;
      if(skip||!(image.width>0&&image.height>0))continue;
      const scale=maxEdge/Math.max(image.width,image.height);
      if(!(scale>0&&scale<1))continue;
      const w=Math.max(1,Math.round(image.width*scale)),h=Math.max(1,Math.round(image.height*scale));
      let small;
      try{
        small=await createImageBitmap(image,{resizeWidth:w,resizeHeight:h,resizeQuality:'high',
          premultiplyAlpha:'none',colorSpaceConversion:'none'})
      }catch{continue}
      if(small===image)continue;
      if(stopped()){release(small);break}
      if(small?.width!==w||small.height!==h||[...sources.keys()].some(s=>s.data!==image)||
        [...maps].some(t=>!sources.has(t.source)||t.mipmaps?.length)){
        release(small);continue
      }
      for(const [source,map] of sources){
        const before=textureBytes(map);
        source.data=small;
        report.savedImageBytes+=before-textureBytes(map)
      }
      for(const map of maps)map.needsUpdate=true;
      report.resized++;
      release(image)
    }
    return report
  }finally{holder.dispose()}
}

// Place by the catalog's local floor and height without walking mesh buffers.
export function groundModel(root,bounds,at,height,yaw=0){
  const lo=bounds?.[0]?.[1],hi=bounds?.[1]?.[1];
  if(!Number.isFinite(lo)||!Number.isFinite(hi)||!(hi>lo)||!Number.isFinite(height)||
    !(height>0)||!Number.isFinite(yaw)||at?.length!==3||!at.every(Number.isFinite))
    throw RangeError('Expected finite bounds, placement and positive model height.');
  const scale=height/(hi-lo);
  root.scale.setScalar(scale);
  root.position.set(at[0],at[1]-lo*scale,at[2]);
  root.rotation.y=yaw;
  return root
}
