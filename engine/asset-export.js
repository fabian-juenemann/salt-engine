// Isolate all mutable state in this one GLTFExporter run. No global FileReader shim.
import {
  DoubleSide,FrontSide,Group,InstancedBufferAttribute,Material,Matrix4,Quaternion,Vector3,NormalBlending,
  Object3D,SRGBColorSpace,TangentSpaceNormalMap,UVMapping
} from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';

const fail=(at,why)=>{throw TypeError('exportAsset '+at+': '+why)};
const unit=v=>Number.isFinite(v)&&v>=0&&v<=1;
const finite=v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v));
const align=n=>4*Math.ceil(n/4);
const slots=['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'];

function mime(data,path){
  if(data instanceof Uint8Array&&data.length>=20){
    const tag=i=>String.fromCharCode(...data.subarray(i,i+4));
    if(tag(0)==='\x89PNG'&&tag(4)==='\r\n\x1a\n'&&tag(12)==='IHDR')return 'image/png';
    if(data[0]===255&&data[1]===216&&data[2]===255)return 'image/jpeg';
    if(tag(0)==='RIFF'&&tag(8)==='WEBP')return 'image/webp'
  }
  fail(path,'supply encoded PNG, JPEG or WebP bytes in options.images keyed by Texture')
}

// Three r187 streams padded ArrayBuffers. Only the final GLB envelope needs a
// platform-independent sink. Append original encoded images after those buffers.
function pack(doc,chunks,images){
  let length=chunks.reduce((n,chunk)=>n+chunk.byteLength,0);
  for(const [bytes,index] of images){
    doc.images[index].bufferView=doc.bufferViews.push({buffer:0,byteOffset:length,byteLength:bytes.length})-1;
    length+=align(bytes.length)
  }
  doc.buffers=[{byteLength:length}];
  const json=new TextEncoder().encode(JSON.stringify(doc)),offset=20+align(json.length);
  if(offset+8+length>0xffffffff)fail('root','GLB exceeds 4 GiB');
  const out=new Uint8Array(offset+8+length),dv=new DataView(out.buffer);
  const put=(n,v)=>dv.setUint32(n,v,true);
  put(0,0x46546c67);put(4,2);put(8,out.length);
  put(12,offset-20);put(16,0x4e4f534a);
  out.set(json,20);out.fill(32,20+json.length,offset);
  put(offset,length);put(offset+4,0x004e4942);
  let p=offset+8;
  for(const chunk of chunks){out.set(new Uint8Array(chunk),p);p+=chunk.byteLength}
  for(const bytes of images.keys()){out.set(bytes,p);p+=align(bytes.length)}
  return out
}

// As in glTF-Transform instance(), omit identity channels. Inspect r187's
// completed tail accessors, so no second pass over instance matrices is needed.
const defaults={TRANSLATION:[0,0,0],ROTATION:[0,0,0,1],SCALE:[1,1,1]};
function compactInstances(writer,def){
  const attrs=def.extensions?.EXT_mesh_gpu_instancing?.attributes;
  if(!attrs)return;
  const {bufferViews:views,accessors:acc}=writer.json,buf=writer.buffers,keys=Object.keys(attrs);
  const start=acc.length-keys.length;
  // A different writer layout remains valid without this size optimization.
  if(acc.length!==views.length||views.length!==buf.length||keys.some((k,i)=>{
    const a=attrs[k];return a!==start+i||acc[a].bufferView!==a||views[a].byteLength!==buf[a].byteLength
  }))return;
  let next=start,offset=views[start].byteOffset,channels=3;
  for(const key of keys){
    const i=attrs[key],a=acc[i];
    if(channels>1&&defaults[key]?.every((v,k)=>a.min?.[k]===v&&a.max?.[k]===v)){
      delete attrs[key];channels--;continue
    }
    attrs[key]=a.bufferView=next;
    acc[next]=a;views[next]=views[i];buf[next]=buf[i];
    views[next].byteOffset=offset;offset+=buf[next++].byteLength
  }
  acc.length=views.length=buf.length=next;
  writer.byteOffset=offset
}

function extras(obj,path){
  const bad=()=>fail(path+'.userData','expected plain, finite JSON data');
  function visit(o,level){
    if(o===null||Number.isFinite(o)||typeof o==='boolean'||typeof o==='string')return;
    if(level>64||typeof o!=='object')bad();
    if(Array.isArray(o)){for(const v of o)visit(v,level+1);return}
    if(Object.getPrototypeOf(o)!==Object.prototype&&Object.getPrototypeOf(o)!==null)bad();
    for(const key of Object.keys(o)){
      if(key==='__proto__'||key==='constructor'||key==='prototype')bad();
      visit(o[key],level+1)
    }
  }
  if(!obj.userData||typeof obj.userData!=='object'||Array.isArray(obj.userData))bad();
  if(Object.keys(obj.userData).length)visit(obj.userData,0)
}

function checkGeometry(g,path){
  const n=g?.attributes?.position?.count;
  if(!g?.isBufferGeometry||!Number.isSafeInteger(n)||n<=0||g.isInstancedBufferGeometry||Object.keys(g.morphAttributes).length)
    fail(path,'expected static BufferGeometry with positions');
  const count=g.index?.count??n;
  if(!Number.isSafeInteger(count)||count<=0||count%3||g.drawRange.start!==0||!(g.drawRange.count>=count))
    fail(path,'expected a full triangle draw range');
  if(g.index){
    const a=g.index.array;
    if(g.index.itemSize!==1||g.index.normalized||g.index.isInterleavedBufferAttribute||a.length!==count||
      !(a instanceof Uint32Array||a instanceof Uint16Array||a instanceof Uint8Array))fail(path,'invalid triangle indices');
    const limit=Math.min(n,2**(8*a.BYTES_PER_ELEMENT)-1);
    for(let i=0;i<count;i++)if(a[i]>=limit)fail(path+'.index['+i+']','out of bounds')
  }
  const {uv,uv1,uv2,uv3,tangent,normal}=g.attributes;
  if(uv3&&!uv2||uv2&&!uv1||uv1&&!uv)fail(path,'UV channels must be contiguous starting with uv');
  if(tangent&&!normal)fail(path,'tangent requires normal');
  for(const [key,attr] of Object.entries(g.attributes)){
    const size={position:3,normal:3,tangent:4,color:attr.itemSize===4?4:3,uv:2,uv1:2,uv2:2,uv3:2}[key];
    const a=attr.array,where=path+'.'+key;
    if(!size||attr.itemSize!==size||attr.count!==n||attr.isInstancedBufferAttribute||
       !(a instanceof Float32Array&&!attr.normalized||key==='color'&&attr.normalized&&(a instanceof Uint8Array||a instanceof Uint16Array)))
      fail(where,'expected standard float attributes or normalized unsigned colors');
    const stride=attr.data?.stride??size,offset=attr.offset??0;
    for(let i=0,k=offset;i<n;i++,k+=stride){
      for(let j=0;j<size;j++){
        const v=a[k+j];
        if(!(key==='color'&&!attr.normalized?unit(v):Number.isFinite(v)))fail(where,'invalid component on vertex '+i)
      }
      if(key==='tangent'&&(Math.abs(a[k]**2+a[k+1]**2+a[k+2]**2-1)>.0009||Math.abs(a[k+3])!==1))
        fail(where,'expected a unit tangent and a handedness sign')
    }
  }
  extras(g,path);
  // Three temporarily normalizes normals and adds missing group indices.
  // Shallow snapshots share the heavy vertex data, never the attribute table.
  return Object.assign(Object.create(g),{attributes:{...g.attributes}})
}

function checkMaterial(m,path){
  if(!m?.isMeshStandardMaterial&&!m?.isMeshBasicMaterial)
    fail(path,'expected MeshStandardMaterial, MeshPhysicalMaterial or MeshBasicMaterial');
  if(m.onBeforeCompile!==Material.prototype.onBeforeCompile)fail(path+'.onBeforeCompile','bake custom shader effects first');
  if(!m.visible||m.wireframe||m.alphaHash||m.blending!==NormalBlending||![FrontSide,DoubleSide].includes(m.side)||
     m.transparent&&m.alphaTest||m.premultipliedAlpha||m.clippingPlanes?.length||
     m.isMeshPhysicalMaterial&&(m.retroreflectivity||m.diffuseRoughness))
    fail(path,'unsupported visibility, surface or blending mode');
  if(!m.color.toArray().every(unit)||!unit(m.opacity)||!unit(m.alphaTest)||
     m.isMeshStandardMaterial&&(!unit(m.roughness)||!unit(m.metalness)||!m.emissive.toArray().every(unit)||
       !finite(m.emissiveIntensity)||m.emissiveIntensity<0))
    fail(path,'invalid PBR factors');
  if(m.isMeshPhysicalMaterial&&(![m.transmission,m.clearcoat,m.clearcoatRoughness,m.sheen,m.sheenRoughness,
      m.anisotropy,m.iridescence,m.specularIntensity,...m.sheenColor.toArray(),...m.specularColor.toArray(),
      ...m.attenuationColor.toArray()].every(unit)||!finite(m.ior)||m.ior<1||!finite(m.thickness)||m.thickness<0||
      !(m.attenuationDistance>0)||!finite(m.anisotropyRotation)||!finite(m.dispersion)||m.dispersion<0))
    fail(path,'invalid physical material factors');
  for(const [key,value] of Object.entries(m))if(value?.isTexture&&!slots.includes(key))
    fail(path+'.'+key,'unsupported map. Bake it into a standard PBR channel');
  if(m.isMeshBasicMaterial&&m.aoMap)fail(path,'unlit materials cannot export occlusion');
  if(m.aoMap&&!unit(m.aoMapIntensity))fail(path+'.aoMapIntensity','expected [0,1]');
  if(m.normalMap&&(m.normalMapType!==TangentSpaceNormalMap||!finite(m.normalScale.x)||
     Math.abs(m.normalScale.x)!==Math.abs(m.normalScale.y)))fail(path+'.normalScale','expected uniform tangent-space strength');
  extras(m,path)
}

function checkTRS(){
  const p=new Vector3(),q=new Quaternion(),s=new Vector3(),m=new Matrix4();
  return (input,path,index)=>{
    const a=input.elements;
    input.decompose(p,q,s);m.compose(p,q,s);
    for(let i=0;i<16;i++){
      const v=a[i],got=m.elements[i];
      if(!finite(v)||!finite(got)||Math.abs(v-got)>2e-6*Math.max(1,Math.abs(v)))
        fail(path+(index===undefined?'':'.instances['+index+']'),'expected a finite non-singular transform without shear')
    }
    if(index!==undefined&&s.x<0)fail(path+'.instances['+index+']','reflected instance')
  }
}

// For original file bytes, encode flipY as a UV transform and avoid pixel
// decoding. Three still writes the samplers, channels, transforms and WebP flag.
function sourceView(t,bytes,path){
  const mimeType=mime(bytes,path),offset=t.offset.clone(),repeat=t.repeat.clone();
  if(t.flipY){offset.y=1-offset.y;repeat.y=-repeat.y}
  return Object.assign(Object.create(t),{source:{data:bytes},offset,repeat,flipY:false,userData:{mimeType}})
}

function snapshot(root,images){
  const seen=new Set(),geometries=new Map(),materials=new Map(),textures=new Map();
  const check=checkTRS(),matrix=new Matrix4();
  let textured=false;
  function material(m,g,path){
    const attrs=g.attributes;
    if(!materials.has(m))checkMaterial(m,path);
    if(m.vertexColors&&!attrs.color)fail(path,'missing vertex colors');
    if(m.flatShading&&attrs.normal||!m.vertexColors&&attrs.color)
      fail(path,'remove unused normal or color attributes before export');
    for(const slot of slots){
      const t=m[slot];if(!t)continue;
      textured=true;
      const at=path+'.'+slot;
      if(!t.isTexture||t.mapping!==UVMapping||t.isCompressedTexture||t.isRenderTargetTexture||t.premultiplyAlpha||
        !Number.isInteger(t.channel)||t.channel<0||t.channel>3||
        !attrs[t.channel?'uv'+t.channel:'uv']||t.rotation||t.center.x||t.center.y||!t.matrixAutoUpdate||
        ![t.offset.x,t.offset.y,t.repeat.x,t.repeat.y].every(finite))
        fail(at,'expected 2D texture with matching UVs and offset/repeat only');
      if((slot==='map'||slot==='emissiveMap')!==(t.colorSpace===SRGBColorSpace))
        fail(at,'expected sRGB on color/emissive only');
      if(images&&!textures.has(t))textures.set(t,sourceView(t,images.get(t),at));
      if(!images&&(!globalThis.FileReader||!t.image))fail(at,'supply encoded bytes in options.images keyed by Texture')
    }
    if(!images){materials.set(m,m);return m}
    if(m.metalnessMap!==m.roughnessMap)fail(path,'use the same packed ARM texture for metalnessMap and roughnessMap');
    if(m.normalMap){
      // Three negates normalScale.y on load only for derivative tangents.
      // UV inversion already negates the derivative bitangent in this case.
      const {x,y}=m.normalScale;
      if(x<0||y!==(!attrs.tangent&&!m.normalMap.flipY?-x:x))
        fail(path+'.normalScale','normal orientation requires a pixel bake. For raw OpenGL maps use flipY=true and a positive scale')
    }
    if(!materials.has(m)){
      const copy=Object.create(m);
      for(const slot of slots)if(m[slot])copy[slot]=textures.get(m[slot]);
      materials.set(m,copy)
    }
    const copy=materials.get(m);
    if(!m.normalMap||attrs.tangent)return copy;
    const normalScale=m.normalScale.clone();normalScale.y=-normalScale.x;
    return Object.assign(Object.create(copy),{normalScale})
  }
  function visit(o,path,depth){
    if(!o?.isObject3D||seen.has(o)||depth>256)fail(path,'expected an object tree up to 256 levels');
    seen.add(o);
    if(!o.visible||o.animations?.length||o.isSkinnedMesh||o.isBatchedMesh||o.morphTexture||
       !['Mesh','InstancedMesh','Scene','Group','Object3D'].includes(o.type))
      fail(path,'expected visible static meshes and groups, received '+o.type);
    extras(o,path);
    const v=o.isMesh?Object.create(o):new Group();
    v.name=o.name;v.userData=o.userData;
    v.matrix=o.matrix.clone();v.matrixAutoUpdate=false;
    if(o.matrixAutoUpdate)Object3D.prototype.updateMatrix.call({
      position:o.position,quaternion:o.quaternion,scale:o.scale,pivot:o.pivot,matrix:v.matrix
    });
    v.pivot=null;check(v.matrix,path);
    if(o.isMesh){
      const g=o.geometry;
      if(!geometries.has(g))geometries.set(g,checkGeometry(g,path+'.geometry'));
      v.geometry=geometries.get(g);
      if(Array.isArray(o.material)){
        const end=g.index?.count??g.attributes.position.count;
        if(!g.groups.length||g.groups.some(({start,count,materialIndex:i})=>!Number.isInteger(start)||start<0||
          start%3||!Number.isInteger(count)||count<=0||count%3||start+count>end||!Number.isInteger(i)||!o.material[i]))
          fail(path+'.geometry.groups','missing or invalid material group');
        v.material=o.material.map((m,i)=>material(m,g,path+'.material['+i+']'))
      }else v.material=material(o.material,g,path+'.material');
      if(o.isInstancedMesh){
        const {count,instanceColor:c}=o;
        if(!Number.isInteger(count)||count<1||count>o.instanceMatrix.count)
          fail(path+'.count','out of bounds');
        for(let i=0;i<count;i++){o.getMatrixAt(i,matrix);check(matrix,path,i)}
        if(c){
          if(c.itemSize!==3||c.count<count||!(c.array instanceof Float32Array))fail(path+'.instanceColor','expected float RGB');
          const a=c.array.subarray(0,count*3);
          if(!a.every(unit))fail(path+'.instanceColor','expected RGB in [0,1]');
          v.instanceColor=new InstancedBufferAttribute(a,3)
        }
      }
    }
    v.children=o.children.map((child,i)=>visit(child,path+'.children['+i+']',depth+1));
    return v
  }
  const input=visit(root,'root',0);
  if(!geometries.size)fail('root','no meshes to export');
  return {input,canvas:textured&&!images}
}

export async function exportAsset(root,{images,copyright,...rest}={}){
  if(Object.keys(rest).length)fail('options','unknown option '+Object.keys(rest)[0]);
  if(images!=null&&typeof images.get!=='function')fail('options.images','expected a Map keyed by Texture');
  if(copyright!==undefined&&typeof copyright!=='string')fail('options.copyright','expected a string');
  const {input,canvas}=snapshot(root,images),exporter=new GLTFExporter();
  if(canvas)return new Uint8Array(await exporter.parseAsync(input,{binary:true,copyright}));
  let chunks;
  const encoded=new Map();
  exporter.register(writer=>{
    // Local to this exporter. Keep r187's own geometry and material writers.
    if(!Array.isArray(writer.buffers)||!writer.json||typeof writer.processImage!=='function')
      fail('writer','incompatible Three GLTFExporter. Expected r187');
    if(images)writer.processImage=(bytes,format,flip,mimeType)=>{
      if(flip||!mimeType||!(bytes instanceof Uint8Array))fail('writer','unexpected image conversion');
      if(!encoded.has(bytes))encoded.set(bytes,(writer.json.images??=[]).push({mimeType})-1);
      return encoded.get(bytes)
    };
    return {writeNode(_,def){compactInstances(writer,def)},afterParse(){
      if(writer.extensionsUsed.KHR_texture_transform)writer.extensionsRequired.KHR_texture_transform=true;
      chunks=writer.buffers;writer.buffers=[];
      delete writer.json.buffers
    }}
  });
  const doc=await exporter.parseAsync(input,{binary:false,copyright});
  if(!chunks?.length||!doc.meshes?.length)fail('writer','export did not produce geometry');
  return pack(doc,chunks,encoded)
}
