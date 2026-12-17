// An edit transaction owns only its new material variants and any unavoidable
// group split. Keep actor identities, animation bindings and resource leases.
import {
  BufferAttribute,BufferGeometry,DoubleSide,Euler,FrontSide,Material,Matrix4,NoColorSpace,
  Quaternion,SRGBColorSpace,UVMapping,Vector3
} from 'three';

const rad=Math.PI/180,active=new WeakSet(),maxParts=8192,maxGroups=256;
const selectors=['id','name','material','slot','group','instance','all'];
const actions=['at','rotate','scale','visible'];
const maps=['map','normalMap','aoMap','roughnessMap','metalnessMap','emissiveMap'];
const orm=maps.slice(2,5);
const basic=['color','opacity','alphaMode','alphaTest','doubleSided','map'];
const standard=[...basic,'roughness','metalness','emissive','emissiveIntensity','normalScale','orm',...maps.slice(1)];
const physical=[...standard,'clearcoat','clearcoatRoughness','transmission','ior'];
const keys=[...selectors,...actions,...physical];
const integer=(n,max)=>Number.isInteger(n)&&n>=0&&n<=max;
const plain=v=>v!==null&&typeof v==='object'&&[null,Object.prototype].includes(Object.getPrototypeOf(v));
const clip=s=>typeof s==='string'?s.slice(0,128):'';
const own=(o,k)=>Object.hasOwn(o,k);
function fail(path,reason){
  const e=RangeError('model-edit '+path+': '+reason);
  e.path=path;throw e
}
function checked(value,path,allowed){
  if(!plain(value))fail(path,'expected a plain object');
  const copy={};
  for(const key of Reflect.ownKeys(value)){
    if(!allowed.includes(key))fail(path+'.'+clip(String(key)),'unknown field. Use '+allowed.join(', '));
    const d=Object.getOwnPropertyDescriptor(value,key);
    if(!own(d,'value')||d.value===undefined)fail(path+'.'+key,'expected a JSON value');
    copy[key]=d.value
  }
  return copy
}
function profile(m){
  if(!m?.isMaterial||m.clone!==Material.prototype.clone||m.onBeforeCompile!==Material.prototype.onBeforeCompile||
     m.customProgramCacheKey!==Material.prototype.customProgramCacheKey||m.onBeforeRender!==Material.prototype.onBeforeRender)return null;
  return m.isMeshPhysicalMaterial?'physical':m.isMeshStandardMaterial?'standard':m.isMeshBasicMaterial?'basic':null
}
const profiles={basic,standard,physical};
function tree(root){
  const parts=[],seen=new Set(),batches=new Map(),stack=[{node:root,id:'0',depth:0}];
  let groups=0;
  while(stack.length){
    const row=stack.pop(),{node,id,depth}=row;
    if(!node?.isObject3D||!Array.isArray(node.children)||seen.has(node)||depth>96)
      fail('root.'+id,'expected an object tree up to 96 levels deep');
    if(seen.size+stack.length+node.children.length>=maxParts)fail('root','limit of 8192 parts. Select a smaller subtree');
    seen.add(node);
    if(node.isMesh&&!node.isBatchedMesh){
      const slots=Array.isArray(node.material)?node.material:[node.material],g=node.geometry?.groups;
      if(!g||!slots.length||slots.length>maxGroups||g.length>maxGroups||
        (groups+=slots.length+g.length)>65536)fail('root.'+id,'expected at most 256 material slots and groups per mesh, 65536 total');
      row.slots=slots;row.groups=g;
      if(node.isInstancedMesh){
        const buffer=node.instanceMatrix?.array?.buffer,prior=batches.get(buffer);
        if(prior)prior.sharedInstances=row.sharedInstances=true;
        else batches.set(buffer,row)
      }
    }
    parts.push(row);
    for(let i=node.children.length-1;i>=0;i--)
      stack.push({node:node.children[i],id:id+'.'+i,depth:depth+1})
  }
  return parts
}
const round=n=>+n.toPrecision(7);
const color=c=>'#'+c.getHexString();
function describeSlot(m,slot){
  const style=profile(m),data={slot,name:clip(m?.name),type:clip(m?.type),profile:style,visible:m?.visible===true};
  if(!style)return data;
  Object.assign(data,{color:color(m.color),opacity:m.opacity,alphaMode:m.transparent?'BLEND':m.alphaTest>0?'MASK':'OPAQUE',
    doubleSided:m.side===DoubleSide,maps:maps.filter(k=>m[k])});
  if(m.alphaTest)data.alphaTest=m.alphaTest;
  if(m.isMeshStandardMaterial)Object.assign(data,{roughness:m.roughness,metalness:m.metalness,emissive:color(m.emissive),
    emissiveIntensity:m.emissiveIntensity});
  if(m.isMeshPhysicalMaterial)Object.assign(data,{clearcoat:m.clearcoat,clearcoatRoughness:m.clearcoatRoughness,
    transmission:m.transmission,ior:m.ior});
  return data
}
function describePart({node:o,id,slots,groups}){
  const p={id,name:clip(o.name),type:clip(o.type),visible:o.visible,at:o.position.toArray().map(round),
    rotate:new Euler().setFromQuaternion(o.quaternion).toArray().slice(0,3).map(v=>round(v/rad)),scale:o.scale.toArray().map(round)};
  if(slots){
    p.materials=slots.map(describeSlot);
    p.uvChannels=[0,1,2,3].filter(i=>o.geometry.attributes[i?'uv'+i:'uv']);
    const box=o.geometry.boundingBox;
    if(box&&!box.isEmpty()&&!o.isSkinnedMesh&&!o.isInstancedMesh)
      p.bounds=[box.min.toArray().map(round),box.max.toArray().map(round)];
    if(groups.length)p.groups=groups.map(g=>Array.isArray(o.material)?g.materialIndex:0);
    if(o.isInstancedMesh)p.instances=o.count;
    if(o.isSkinnedMesh)p.skinned=true
  }
  return p
}
// Compact discovery keeps addresses but emits each shared material once.
// Its table indices are page-local. A command uses the slot position instead.
function brief({node:o,id,slots,groups},indices,materials){
  const p={id,name:clip(o.name)};
  if(o.type!=='Mesh')p.type=clip(o.type);
  if(!o.visible)p.visible=false;
  if(slots){
    p.slots=slots.map(m=>{
      if(!indices.has(m)){
        const d=describeSlot(m,0),item={name:d.name,profile:d.profile};
        if(!d.visible)item.visible=false;
        if(d.color)item.color=d.color;
        if(d.maps?.length)item.maps=d.maps;
        if(d.roughness!==undefined){item.roughness=round(d.roughness);item.metalness=round(d.metalness)}
        indices.set(m,materials.length);materials.push(item)
      }
      return indices.get(m)
    });
    if(groups.length)p.groups=groups.map(g=>Array.isArray(o.material)?g.materialIndex:0);
    if(o.isInstancedMesh)p.instances=o.count;
    if(o.isSkinnedMesh)p.skinned=true
  }
  return p
}
const fold=s=>clip(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/\u00df/g,'ss');
function filterParts(rows,search){
  if(typeof search!=='string'||search.length>128)fail('options.search','use a part id or up to 128 characters of names');
  if(!search.trim())return rows;
  if(/^0(?:\.\d+)*$/.test(search.trim()))return rows.filter(row=>row.id===search.trim());
  const words=fold(search).match(/[\p{L}\p{N}]+/gu);
  if(!words||words.length>8)fail('options.search','use 1 to 8 word fragments');
  return rows.filter(({node,slots})=>{
    const names=fold(node.name)+' '+(slots?.map(m=>fold(m?.name)).join(' ')??'');
    return words.every(w=>names.includes(w))
  })
}
export function describeModel(root,options={}){
  const {limit=64,offset=0,compact=false,search=''}=checked(options,'options',['offset','limit','compact','search']);
  if(typeof compact!=='boolean')fail('options.compact','expected a boolean');
  if(!integer(limit,128)||!limit)fail('options.limit','expected an integer in [1,128]');
  if(!integer(offset,maxParts))fail('options.offset','expected an integer in [0,8192]');
  const rows=filterParts(tree(root),search),parts=[],indices=new Map(),materials=[];
  let slots=0;
  for(let i=offset;i<rows.length&&parts.length<limit;i++){
    slots+=rows[i].slots?.length??0;
    if(slots>256)break;
    parts.push(compact?brief(rows[i],indices,materials):describePart(rows[i]))
  }
  const end=offset+parts.length,page={total:rows.length,offset,next:end<rows.length?end:null,parts};
  if(compact)return {...page,materials};
  return {...page,
    capabilities:{selectors:selectors.slice(),node:actions.slice(),instance:actions.slice(0,3),
      basic:basic.slice(),standard:standard.slice(),physical:physical.slice()}}
}

function number(n,path,min=0,max=1){
  if(!Number.isFinite(n)||n<min||n>max)fail(path,'expected a finite number in ['+min+','+max+']');
  return n
}
function vector(v,path,scale){
  if(scale&&typeof v==='number')v=[v,v,v];
  if(!Array.isArray(v)||v.length!==3)fail(path,'expected [x,y,z]'+(scale?' or a positive scale':''));
  return [0,1,2].map(i=>number(v[i],path+'['+i+']',scale?1e-5:-1e6,scale?1e5:1e6))
}
function texture(textures,key,slot,path){
  if(key===null)return null;
  if(typeof key!=='string'||!key.length||key.length>128)fail(path,'use a texture key or null to remove a map');
  const value=textures instanceof Map?textures.get(key):
    textures&&own(textures,key)?Object.getOwnPropertyDescriptor(textures,key).value:null;
  if(!value?.isTexture||value.mapping!==UVMapping||!integer(value.channel,3)||value.isCubeTexture||
    value.isDataArrayTexture||value.isData3DTexture)fail(path,'provide a 2D Texture for '+JSON.stringify(key)+' in options.textures');
  const rgb=slot==='map'||slot==='emissiveMap';
  if(value.colorSpace!==(rgb?SRGBColorSpace:NoColorSpace))fail(path,'use '+(rgb?'SRGBColorSpace':'NoColorSpace')+' for '+slot);
  return value
}
function compile(command,i,textures){
  const path='edits['+i+']',q=checked(command,path,keys),node={},paint={};
  if(!q.id&&!q.name&&!q.material)fail(path,'select id, name or material from describeModel(root). The root id is "0"');
  for(const key of ['name','material'])if(own(q,key)&&(typeof q[key]!=='string'||!q[key].trim()||q[key].length>128))
    fail(path+'.'+key,'use a non-empty name up to 128 characters or select by id and slot');
  if(own(q,'id')&&(typeof q.id!=='string'||q.id.length>512||!/^0(?:\.(?:0|[1-9]\d{0,3}))*$/.test(q.id)))
    fail(path+'.id','copy a child path such as "0.1" from describeModel(root)');
  for(const key of ['all','visible','doubleSided'])if(own(q,key)&&typeof q[key]!=='boolean')fail(path+'.'+key,'expected a boolean');
  for(const key of ['slot','group','instance'])if(own(q,key)&&!integer(q[key],key==='instance'?0x7fffffff:maxGroups-1))
    fail(path+'.'+key,'expected a zero-based integer in range');
  const surface=q.material!==undefined||q.slot!==undefined||q.group!==undefined;
  for(const key of actions.slice(0,3))if(own(q,key)){
    if(surface)fail(path+'.'+key,'transform a part by id or name. A material selector cannot move vertices');
    node[key]=vector(q[key],path+'.'+key,key==='scale')
  }
  if(own(q,'visible'))(surface?paint:node).visible=q.visible;
  if(own(q,'orm')&&orm.some(k=>own(q,k)))fail(path+'.orm','choose either packed orm or separate texture slots');
  for(const k of physical)if(own(q,k)){
    const v=q[k],at=path+'.'+k;
    if(k==='color'||k==='emissive'){
      if(!integer(v,0xffffff)&&!(typeof v==='string'&&/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)))
        fail(at,'expected #rgb, #rrggbb or an integer RGB color');
    }else if(k==='alphaMode'){
      if(!['OPAQUE','MASK','BLEND'].includes(v))fail(at,'use OPAQUE, MASK or BLEND')
    }else if(k==='orm'||maps.includes(k)){
      const map=texture(textures,v,k,at);
      for(const field of k==='orm'?orm:[k])paint[field]=map;
      continue
    }else if(k!=='doubleSided')number(v,at,k==='ior'?1:0,k==='ior'?3:k==='emissiveIntensity'?1e4:k==='normalScale'?16:1);
    paint[k]=v
  }
  if(q.alphaMode!==undefined&&q.alphaTest!==undefined&&((q.alphaMode==='MASK')!==(q.alphaTest>0)))
    fail(path+'.alphaTest','a positive alphaTest requires MASK');
  const appearance=Object.keys(paint).length>0;
  if(q.instance!==undefined&&(appearance||surface||own(q,'visible')))
    fail(path+'.instance','edit at, rotate or scale. Edit materials or visibility on the whole instanced part');
  if(!appearance&&!Object.keys(node).length)fail(path,'no changes. Supply visible, at, rotate, scale or a material field');
  return {q,path,i,node,paint,appearance}
}
function select(rows,op){
  const {q,path}=op,matches=[],hints=[];
  for(const row of rows){
    const {id,node,slots}=row;
    if(q.id!==undefined&&q.id!==id||q.name!==undefined&&q.name!==node.name)continue;
    if(q.material!==undefined){
      const named=slots?.filter(m=>m?.name===q.material);
      if(!named?.length)continue;
      if(!q.all&&q.slot===undefined&&q.group===undefined&&named.some(m=>m!==named[0]))
        fail(path+'.material','ambiguous material name on '+id+'. Select slot, group or all:true')
    }
    matches.push(row);
    if(matches.length<5)hints.push(id+' '+clip(node.name))
  }
  if(!matches.length){
    const choices=[];
    for(const {node,id,slots} of rows){
      if(q.id!==undefined&&q.id!==id)continue;
      if(q.name!==undefined&&q.material!==undefined&&q.name!==node.name)continue;
      const names=q.material===undefined?[node.name]:slots?.map(m=>m?.name)??[];
      for(const value of names)if(value&&choices.length<4)choices.push(id+' '+JSON.stringify(clip(value)))
    }
    const key=q.material!==undefined?'material':q.name!==undefined?'name':'id';
    fail(path+'.'+key,'no matching part. Check describeModel(root)'+(choices.length?'. Available '+choices.join(', '):''))
  }
  if(matches.length>1&&!q.all)fail(path,'ambiguous selection. Specify id or all:true for '+hints.join(', '));
  return matches
}

function coat(m,paint,tangent){
  for(const [k,v] of Object.entries(paint)){
    if(k==='color'||k==='emissive')m[k].set(v);
    else if(k==='doubleSided')m.side=v?DoubleSide:FrontSide;
    else if(k!=='alphaMode'&&k!=='normalScale')m[k]=v
  }
  if(paint.normalMap||paint.normalScale!==undefined){
    const scale=paint.normalScale??Math.abs(m.normalScale.x);
    m.normalScale.set(scale,!tangent&&m.normalMap&&!m.normalMap.flipY?-scale:scale)
  }
  const mode=paint.alphaMode??(paint.alphaTest>0?'MASK':paint.opacity<1?'BLEND':null);
  if(mode){
    m.transparent=mode==='BLEND';m.depthWrite=!m.transparent;
    m.alphaTest=mode==='MASK'?m.alphaTest||.5:0
  }
}
// Every target geometry validates UV availability, even when two meshes can
// reuse the same material variant. Never retag or mutate a borrowed texture.
function variant(m,ops,g,ctx){
  if(!ops.length)return m;
  const type=profile(m),path=ops[0].path,tangent=!!g.attributes.tangent;
  if(!type)fail(path,'edit a built-in Basic, Standard or Physical mesh material without custom shader hooks');
  let orientation=false;
  for(const op of ops)for(const [k,v] of Object.entries(op.paint)){
    if(k!=='visible'&&!profiles[type].includes(k))fail(op.path+'.'+k,'unsupported for '+m.type+'. Use '+profiles[type].join(', '));
    if(k==='normalMap'||k==='normalScale')orientation=true;
    if(v?.isTexture){
      const uv=v.channel?'uv'+v.channel:'uv';
      if(!g.attributes[uv])fail(op.path+'.'+k,'mesh lacks '+uv+'. Use a map with a matching UV channel')
    }
  }
  const signature=ops.map(op=>op.i).join(',')+(orientation&&tangent?'t':'');
  if(!ctx.cache.has(m))ctx.cache.set(m,new Map());
  const known=ctx.cache.get(m);
  if(known.has(signature))return known.get(signature);
  if(ctx.stats.materialCopies>=1024)fail(path,'variant budget exceeded. Edit fewer than 1025 distinct surfaces at once');
  let copy;
  try{copy=m.clone()}catch{fail(path,'material cannot be cloned. Check its userData for cyclic values')}
  ctx.owned.add(copy);ctx.stats.materialCopies++;
  for(const op of ops)coat(copy,op.paint,tangent);
  known.set(signature,copy);return copy
}
// Two groups can share an index. A private layout becomes necessary only
// when that same index needs different materials. A shallow geometry copy
// would let Three dispose vertex buffers still in use by another actor.
function split(g,path,ctx){
  if(ctx.splits.has(g))return ctx.splits.get(g);
  if(g.isInstancedBufferGeometry||g.indirect)fail(path,'select a slot instead of splitting specialized geometry');
  let bytes=0;
  const interleaved=new Set();
  function account(a){
    if(a?.isInterleavedBufferAttribute){
      if(interleaved.has(a.data))return;
      interleaved.add(a.data)
    }
    if(!a?.array?.byteLength)fail(path,'group split requires CPU-readable attributes');
    bytes+=a.array.byteLength;
    if(bytes+ctx.stats.geometryBytes>ctx.maxGeometryBytes)
      fail(path,'group split exceeds maxGeometryBytes. Select the shared slot instead or simplify the geometry')
  }
  if(g.index)account(g.index);
  for(const a of Object.values(g.attributes))account(a);
  for(const list of Object.values(g.morphAttributes))for(const a of list)account(a);
  const copy=new BufferGeometry().copy(g);
  copy.clearGroups();
  g.groups.forEach(({start,count},i)=>copy.addGroup(start,count,i));
  ctx.splits.set(g,copy);ctx.owned.add(copy);ctx.stats.geometryCopies++;ctx.stats.geometryBytes+=bytes;
  return copy
}
function surfaces(plan,ctx){
  const {row:{node,slots,groups,id},ops}=plan,g=node.geometry,path=ops[0].path;
  if(!slots)fail(path,'part '+id+' is not a mesh. Select a child mesh from describeModel(root)');
  const array=Array.isArray(node.material);
  if(array&&(!groups.length||groups.some(g=>!integer(g.materialIndex,slots.length-1))))
    fail(path,'expected valid group indices for the material array');
  const grouped=ops.some(op=>op.q.group!==undefined);
  if(grouped&&!array){
    let end=0;
    for(const {start,count} of groups.slice().sort((a,b)=>a.start-b.start)){
      if(start!==end||!Number.isSafeInteger(count)||count<=0||count%3)
        fail(path+'.group','geometry groups must form a full partition of the triangles');
      end+=count
    }
    if(end!==(g.index?.count??g.attributes.position?.count))fail(path+'.group','incomplete group table. Select slot 0 for the whole mesh')
  }
  const faces=grouped?groups.map(g=>array?g.materialIndex:0):slots.map((_,i)=>i);
  const selected=faces.map(()=>[]);
  for(const op of ops){
    const {q}=op;
    let found=false;
    for(let i=0;i<faces.length;i++){
      const n=faces[i];
      if(q.group!==undefined&&q.group!==i||q.slot!==undefined&&q.slot!==n||
         q.material!==undefined&&q.material!==slots[n]?.name)continue;
      selected[i].push(op);found=true
    }
    if(!found)fail(op.path+(q.group!==undefined?'.group':'.slot'),'no match on '+id+'. Check its slots and groups in describeModel(root)')
  }
  const materials=faces.map((n,i)=>variant(slots[n],selected[i],g,ctx));
  if(!grouped)return {material:array?materials:materials[0]};
  if(!array&&materials.every(v=>v===materials[0]))return {material:materials[0]};
  const result=array?slots.slice():[],seen=new Map();
  for(let i=0;i<materials.length;i++){
    const slot=groups[i].materialIndex;
    if(!integer(slot,groups.length-1)&&!array||seen.has(slot)&&seen.get(slot)!==materials[i])
      return {material:materials,geometry:split(g,path+'.group',ctx)};
    result[slot]=materials[i];seen.set(slot,materials[i])
  }
  if(!array)for(let i=0;i<result.length;i++)result[i]??=node.material;
  return {material:result}
}

function rotation([x,y,z]){
  return new Quaternion().setFromEuler(new Euler(x*rad,y*rad,z*rad))
}
function instance(node,index,change,path){
  const before=new Matrix4(),after=new Matrix4(),p=new Vector3(),q=new Quaternion(),s=new Vector3();
  if(!node.isInstancedMesh||index>=node.count||index>=node.instanceMatrix.count)
    fail(path+'.instance','select an InstancedMesh row with index less than its instances count');
  node.getMatrixAt(index,before);before.decompose(p,q,s);after.compose(p,q,s);
  if(Math.min(s.x,s.y,s.z)<=0||before.elements.some((v,i)=>!Number.isFinite(v)||
    !(Math.abs(v-after.elements[i])<=2e-6*Math.max(1,Math.abs(v)))))
    fail(path+'.instance','expected a positive, finite transform with no shear');
  if(change.at)p.fromArray(change.at);
  if(change.scale)s.fromArray(change.scale);
  if(change.rotate)q.copy(rotation(change.rotate));
  after.compose(p,q,s);
  return {index,before,after}
}
function prepare(plan,ctx){
  const {row:{node},change,instances,ops,path}=plan;
  const before={},after=ops.length?surfaces(plan,ctx):{};
  for(const key of Object.keys(after))before[key]=node[key];
  const pose=!!(change.at||change.rotate||change.scale);
  if(pose&&(!node.matrixWorldAutoUpdate||!node.matrixAutoUpdate&&(node.pivot||
    !new Matrix4().compose(node.position,node.quaternion,node.scale).equals(node.matrix))))
    fail(path,'synchronize the local transform and enable matrixWorldAutoUpdate first');
  for(const [key,value] of Object.entries(change)){
    if(key==='visible'){before.visible=node.visible;after.visible=value}
    else{
      const k=key==='at'?'position':key==='rotate'?'quaternion':'scale';
      before[k]=node[k].clone();after[k]=key==='rotate'?rotation(value):new Vector3(...value)
    }
  }
  const rows=[];
  if(instances.size&&plan.row.sharedInstances)
    fail(path+'.instance','shared instance buffer. Use an isolated actor or clone the batch first');
  for(const [i,{value,at}] of instances)rows.push(instance(node,i,value,at));
  if(rows.length){
    before.boundingBox=node.boundingBox;before.boundingSphere=node.boundingSphere;
    after.boundingBox=after.boundingSphere=null;ctx.stats.instances+=rows.length
  }
  return {node,before,after,rows,pose}
}
function apply(update,side){
  const {node,rows,pose}=update;
  for(const [key,value] of Object.entries(update[side])){
    if(key==='position'||key==='quaternion'||key==='scale')node[key].copy(value);
    else node[key]=value
  }
  if(pose)node.updateMatrix();
  if(rows.length){
    const attribute=node.instanceMatrix;
    for(const r of rows){
      node.setMatrixAt(r.index,r[side]);
      // Preserve an already pending full upload or append to a partial one.
      if(attribute.updateRanges.length)attribute.addUpdateRange(r.index*16,16)
    }
    attribute.needsUpdate=true
  }
}
function release(owned,error){
  for(const value of owned)try{value.dispose()}catch(e){error??=e}
  owned.clear();
  if(error)throw error
}
function transaction(root,updates,owned,stats){
  let live=true;
  const revert=()=>{
    if(!live)return;
    live=false;
    let error;
    for(const u of updates){
      try{apply(u,'before')}catch(e){error??=e}
      active.delete(u.node)
    }
    updates.length=0;release(owned,error)
  };
  return {root,report:()=>({...stats,active:live}),revert,dispose:revert}
}
export function editModel(root,edits,options={}){
  const {textures,maxGeometryBytes=8*1024**2}=checked(options,'options',['textures','maxGeometryBytes']);
  if(textures!==undefined&&!(textures instanceof Map)&&!plain(textures))fail('options.textures','provide a Map or a record of named textures');
  if(!integer(maxGeometryBytes,8*1024**2))fail('options.maxGeometryBytes','expected a byte budget from 0 to 8388608');
  const list=Array.isArray(edits)?edits:[edits];
  if(!list.length||list.length>128)fail('edits','expected 1 to 128 edits');
  const rows=tree(root),plans=new Map(),paintIDs=new Map();
  let work=0;
  for(let i=0;i<list.length;i++){
    const op=compile(list[i],i,textures),{path,q}=op;
    if(op.appearance&&list.length>1){
      // Distinct exact ID commands often describe one finish. Key the
      // validated scalar inputs and texture keys, never image contents.
      const fields=physical.filter(k=>own(q,k));
      if(own(op.paint,'visible'))fields.push('visible');
      const recipe=JSON.stringify(fields.map(k=>[k,q[k]]));
      if(!paintIDs.has(recipe))paintIDs.set(recipe,i);
      op.i=paintIDs.get(recipe)
    }
    for(const row of select(rows,op)){
      if(active.has(row.node))fail(path,'part '+row.id+' already has edits. Revert them first or combine both edits in one array');
      work+=op.appearance?(row.slots?.length||1)+(row.groups?.length||0):1;
      if(work>65536)fail(path,'selection budget exceeded. Target fewer parts or combine edits');
      if(!plans.has(row))plans.set(row,{row,path,change:{},instances:new Map(),ops:[]});
      const plan=plans.get(row);
      if(q.instance!==undefined){
        if(!plan.instances.has(q.instance))plan.instances.set(q.instance,{value:{},at:path});
        Object.assign(plan.instances.get(q.instance).value,op.node)
      }else Object.assign(plan.change,op.node);
      if(op.appearance)plan.ops.push(op)
    }
  }
  const stats={edits:list.length,parts:plans.size,instances:0,materialCopies:0,geometryCopies:0,geometryBytes:0};
  const owned=new Set(),updates=[],ctx={cache:new Map(),splits:new Map(),owned,stats,maxGeometryBytes};
  // Validate and prepare every change before publishing the first one.
  try{for(const plan of plans.values())updates.push(prepare(plan,ctx))}
  catch(e){release(owned);throw e}
  let count=0;
  try{
    for(const u of updates){active.add(u.node);count++;apply(u,'after')}
  }catch(e){
    while(count){
      const u=updates[--count];active.delete(u.node);
      try{apply(u,'before')}catch{/* A locked property never accepted its new value. */}
    }
    release(owned);throw e
  }
  return transaction(root,updates,owned,stats)
}

// Keep the runtime mesh quantized. Supply exportAsset with temporary floats
// for packed vertex channels and a list of the primitives actually visible.
export function prepareModelExport(root,options={}){
  const {maxBytes=32*1024**2}=checked(options,'options',['maxBytes']);
  if(!integer(maxBytes,128*1024**2))fail('options.maxBytes','expected a byte budget from 0 to 134217728');
  const stats={meshes:0,expandedAttributes:0,expandedBytes:0,hiddenGroups:0};
  const expanded=new Map(),geometries=new Map(),nodes=new Map();
  function attribute(a,key,id){
    const array=a.array,size={position:3,normal:3,tangent:4,uv:2,uv1:2,uv2:2,uv3:2,color:a.itemSize===4?4:3}[key];
    if(!size||size!==a.itemSize||array instanceof Float32Array&&!a.normalized||
      key==='color'&&a.normalized&&(array instanceof Uint8Array||array instanceof Uint16Array))return a;
    if(expanded.has(a))return expanded.get(a);
    const bytes=4*size*a.count;
    if(!Number.isSafeInteger(a.count)||a.count<=0||bytes+stats.expandedBytes>maxBytes)
      fail('root.'+id+'.'+key,'vertex expansion exceeds maxBytes. Export a subtree or simplify the model');
    const data=new Float32Array(size*a.count);
    for(let i=0,k=0;i<a.count;i++,k+=size){
      data[k]=a.getX(i);data[k+1]=a.getY(i);
      if(size>2)data[k+2]=a.getZ(i);
      if(size===4)data[k+3]=a.getW(i)
    }
    const result=new BufferAttribute(data,size);
    if(key==='normal'||key==='tangent')for(let i=0;i<data.length;i+=size){
      const len=Math.hypot(data[i],data[i+1],data[i+2]);
      if(len>0){data[i]/=len;data[i+1]/=len;data[i+2]/=len}
    }
    expanded.set(a,result);stats.expandedAttributes++;stats.expandedBytes+=bytes;
    return result
  }
  function geometry(o,id){
    const source=o.geometry;
    if(!geometries.has(source)){
      const attributes={...source.attributes};
      for(const [k,a] of Object.entries(attributes))attributes[k]=attribute(a,k,id);
      geometries.set(source,Object.assign(Object.create(source),{attributes}))
    }
    return geometries.get(source)
  }
  let view=null;
  for(const {node:o,id,depth,slots,groups} of tree(root)){
    const parent=depth&&nodes.get(id.slice(0,id.lastIndexOf('.')));
    if(!o.visible||depth&&!parent)continue;
    const v=Object.assign(Object.create(o),{children:[]});
    if(slots){
      const array=Array.isArray(o.material),kept=array?groups.filter(g=>slots[g.materialIndex]?.visible!==false):null;
      if(array)stats.hiddenGroups+=groups.length-kept.length;
      if(array?groups.length&&!kept.length:!o.material.visible){
        Object.assign(v,{type:'Group',isMesh:false,isInstancedMesh:false})
      }else{
        v.geometry=geometry(o,id);stats.meshes++;
        if(array&&slots.some(m=>!m.visible)){
          const remap=new Map(),materials=slots.filter((m,i)=>{
            if(m.visible)remap.set(i,remap.size);
            return m.visible
          });
          v.material=materials;
          // GLTFExporter caches by UUID + material IDs. The new group
          // layout must not alias another selection on this same mesh.
          v.geometry=Object.assign(Object.create(v.geometry),{
            uuid:o.geometry.uuid+'/visible/'+id,
            groups:kept.map(g=>({...g,materialIndex:remap.get(g.materialIndex)}))
          })
        }
      }
    }
    if(depth)parent.children.push(v);else view=v;
    nodes.set(id,v)
  }
  if(!stats.meshes)fail('root','no visible mesh left to export');
  expanded.clear();geometries.clear();nodes.clear();
  return {
    get root(){if(!view)fail('root','export view already disposed');return view},
    report:()=>({...stats}),dispose(){view=null}
  }
}
