import {
  Box3, DoubleSide, Euler, Group, InstancedMesh, Matrix4, Mesh, MeshPhysicalMaterial,
  MeshStandardMaterial, Quaternion, Vector3
} from 'three';
import {makeGeometry} from './asset-geometry.js';

// The palette and JSON fields stay independent of Three's constructor keys.
const fields={
  box:'size bevel',wedge:'size bevel',plane:'size',sphere:'radius',disc:'radius',
  ring:'radius inner',cylinder:'radius top bottom height',cone:'radius bottom height',
  capsule:'radius length height',beam:'a b radius',torus:'radius tube radialSegments',
  lathe:'profile',tube:'path radius closed radialSegments',extrude:'outline depth bevel'
};
const physical=['clearcoat','clearcoatRoughness','transmission','ior','thickness'];
const surfaceFields=['color','emissive','roughness','metalness','opacity','emissiveIntensity','doubleSided','texture',...physical];
const common=['name','material','at','rotate','scale','repeat'];
const limits={maxInstances:4096,maxDraws:4096,maxTriangles:1000000,maxBytes:12*1024*1024};
const flags=['castShadow','receiveShadow','instance'];
const hints={position:'at',rotation:'rotate',children:'parts',type:'shape',colour:'color',metallic:'metalness',map:'texture'};
const zero=[0,0,0],rad=Math.PI/180;
const has=(o,key)=>Object.prototype.hasOwnProperty.call(o,key);

export class AssetRecipeError extends RangeError{
  constructor(path,reason,code='value'){
    super(path+': '+reason);
    this.name='AssetRecipeError';this.path=path;this.code=code
  }
  toJSON(){return {name:this.name,code:this.code,path:this.path,message:this.message}}
}
function fail(path,reason,code){throw new AssetRecipeError(path,reason,code)}
function at(path,k){
  return path+(k.length<=128&&/^[a-zA-Z_]\w*$/.test(k)?'.'+k:'['+JSON.stringify(k.slice(0,128))+']')
}
function plain(x){
  return x&&typeof x==='object'&&!Array.isArray(x)&&[null,Object.prototype].includes(Object.getPrototypeOf(x))
}
function record(v,path,keys){
  if(!plain(v))fail(path,'expected a plain object','type');
  let count=0;
  for(const key in v)if(has(v,key)){
    if(++count>128)fail(path,'at most 128 entries','limit');
    const p=at(path,key);
    if(keys&&!keys.includes(key))fail(p,'unknown field. Use '+(has(hints,key)?hints[key]:keys.join(', ')),'field');
    if(!has(Object.getOwnPropertyDescriptor(v,key),'value'))fail(p,'expected JSON data','type')
  }
}
function text(s,p){
  if(typeof s!=='string'||!s.length||s.length>128||s!==s.trim()||/[\u0000-\u001f]/.test(s))
    fail(p,'expected 1 to 128 characters without outer spaces or controls','type');
  return s
}
function color(c,p){
  if(!(typeof c==='string'&&/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(c)||Number.isInteger(c)&&c>=0&&c<=0xffffff))
    fail(p,'use #rgb, #rrggbb or a 24-bit integer')
}
function number(n,p,min=-100000,max=100000){
  if(!Number.isFinite(n)||n<min||n>max)fail(p,'expected a finite number in ['+min+', '+max+']');
  return n
}
function integer(n,p,max){
  if(!Number.isInteger(n)||n<1||n>max)fail(p,'expected an integer in [1, '+max+']');
  return n
}
function flag(v,p){
  if(typeof v!=='boolean')fail(p,'expected true or false','type');
  return v
}
function tuple(v,p,length=3,min){
  if(!Array.isArray(v)||v.length!==length)fail(p,'expected an array of '+length+' numbers','type');
  return Array.from({length},(_,i)=>number(v[i],p+'['+i+']',min))
}
function list(v,p,max,min=1){
  if(!Array.isArray(v)||v.length<min||v.length>max)
    fail(p,'expected '+min+' to '+max+' entries',Array.isArray(v)&&v.length>max?'limit':'type');
  return Array.from({length:v.length},(_,i)=>v[i])
}

function options(input){
  record(input,'options',[...flags,...Object.keys(limits),'detail','materials','textures']);
  const o={...limits,castShadow:true,receiveShadow:true,instance:true,detail:1};
  for(const key in input)if(has(input,key)&&input[key]!==undefined){
    const x=input[key],p='options.'+key;
    if(flags.includes(key))flag(x,p);
    else if(has(limits,key))integer(x,p,limits[key]);
    else if(key==='detail')number(x,p,.125,4);
    else if(!plain(x)&&!(x instanceof Map))fail(p,'expected a record or Map','type');
    o[key]=x
  }
  return o
}
function lookup(table,key){
  if(table instanceof Map)return table.get(key);
  if(table&&has(table,key))return table[key]
}

function palette(defs={}){
  const path='$.materials',result=new Map();
  record(defs,path);
  for(const key in defs)if(has(defs,key)){
    const p=at(path,key),v=defs[key];
    text(key,p);
    if(key.startsWith('#')||['__proto__','constructor','prototype'].includes(key))fail(p,'reserved name');
    if(typeof v==='number'||typeof v==='string'){
      color(v,p);result.set(key,{color:v});continue
    }
    record(v,p,surfaceFields);
    for(const k of Object.keys(v)){
      const x=v[k],q=p+'.'+k;
      if(k==='texture')text(x,q);
      else if(k==='color'||k==='emissive')color(x,q);
      else if(k==='doubleSided')flag(x,q);
      else if(k==='ior')number(x,q,1,2.333);
      else number(x,q,0,k==='emissiveIntensity'?10000:k==='thickness'?100000:1)
    }
    result.set(key,v)
  }
  return result
}
function surfaces(o,defs,owned,textures,dry){
  const byName=new Map();
  return function material(key,p,referenceOnly=false){
    if(byName.has(key))return byName.get(key);
    const external=lookup(o.materials,key);
    if(external!==undefined){
      if(!external?.isMaterial)fail(at('options.materials',key),'expected a Three material','type');
      byName.set(key,external);
      return external
    }
    let spec=defs.get(key),path=p;
    if(spec)path=at('$.materials',key)+'.texture';
    else if(key.startsWith('#')){color(key,p);spec={color:key}}
    else if(/^material\/[\w-]+$/.test(key))spec={texture:key};
    else fail(p,'unknown material '+JSON.stringify(key)+'. Define it in $.materials or options.materials','reference');

    if(referenceOnly)return;
    const {texture,doubleSided,...params}=spec;
    if(texture){
      textures.add(texture);
      const entry=lookup(o.textures,texture);
      if(entry===undefined){
        if(!dry||o.textures)fail(path,'bind '+JSON.stringify(texture)+' in options.textures','reference')
      }else{
        const maps=entry?.isTexture?{color:entry}:entry?.maps??entry;
        for(const k of ['color','normal','arm'])if((k==='color'||maps?.[k]!==undefined)&&!maps?.[k]?.isTexture)
          fail(at('options.textures',texture)+'.'+k,'expected a Three texture','type');
        params.map=maps.color;
        if(maps.normal)params.normalMap=maps.normal;
        if(maps.arm){
          params.roughnessMap=params.metalnessMap=params.aoMap=maps.arm;
          params.roughness??=1;params.metalness??=1
        }
      }
    }
    params.roughness??=.65;
    if(doubleSided)params.side=DoubleSide;
    if(params.opacity<1)params.transparent=true;
    const Mat=physical.some(k=>has(spec,k))?MeshPhysicalMaterial:MeshStandardMaterial;
    const mat=new Mat(params);
    mat.name=key;byName.set(key,mat);owned.push(mat);
    return mat
  }
}

// Take a bounded, canonical copy before hashing. Never stringify a whole input,
// a transform, arbitrary nested data or a caller-provided toJSON function.
function geometry(part,p,keys,cache,report,o,owned){
  const g={shape:part.shape};
  for(const k of keys){
    if(!has(part,k))continue;
    const v=part[k],q=p+'.'+k;
    if(k==='closed')g[k]=flag(v,q);
    else if(['size','a','b'].includes(k))g[k]=tuple(v,q,g.shape==='plane'?2:3);
    else if(['path','profile','outline'].includes(k))
      g[k]=list(v,q,256,k==='outline'?3:2).map((pt,i)=>tuple(pt,q+'['+i+']',k==='path'?3:2));
    else g[k]=number(v,q)
  }
  // Common explicit defaults in machine-authored files share the same buffers.
  if(g.size?.every(v=>v===1))delete g.size;
  if(g.bevel===0)delete g.bevel;
  if(g.closed===false)delete g.closed;
  const key=JSON.stringify(g);
  if(cache.has(key))return cache.get(key);
  let mesh;
  try{mesh=makeGeometry(g,{detail:o.detail})}
  catch(error){
    const m=/^makeGeometry: (\w+(?:\[\d+\])*) (.+)/.exec(error.message);
    if(!m)throw error;
    if(m[1]===g.shape)fail(p,m[1]+' '+m[2],'geometry');
    fail(p+'.'+m[1],m[2],'geometry')
  }
  owned.push(mesh);
  report.geometries++;
  report.vertices+=mesh.attributes.position.count;
  const bytes=Object.values(mesh.attributes).reduce((n,a)=>n+a.array.byteLength,mesh.index.array.byteLength);
  charge(report,o,'bytes','maxBytes',bytes,p);
  cache.set(key,mesh);
  return mesh
}
function charge(report,o,field,key,amount,p){
  const n=report[field]+amount;
  if(n>o[key]){
    const hint=field==='draws'?'Reuse opaque shapes and materials or reduce groups':'Reduce detail, segments or copies';
    fail(p,n+' '+field+' exceed '+key+'='+o[key]+'. '+hint,'limit')
  }
  report[field]=n
}

function readParts(recipe,o,owned,report,textures,dry){
  record(recipe,'$',['name','materials','parts']);
  report.name=recipe.name===undefined?'Asset':text(recipe.name,'$.name');
  const material=surfaces(o,palette(recipe.materials),owned,textures,dry);
  const geos=new Map(),used=new Set();
  let nodes=0,expanded=0;
  function branch(arr,p,depth,multiplier,inherited){
    if(depth>12)fail(p,'at most 12 levels of parts','limit');
    return list(arr,p,512).map((part,i)=>{
      const path=p+'['+i+']';
      if(++nodes>512)fail(path,'at most 512 authored parts and groups','limit');
      record(part,path);
      const group=has(part,'parts'),shape=part.shape;
      if(group&&has(part,'shape'))fail(path+'.shape','use a shape or a group of parts','field');
      if(!group&&(typeof shape!=='string'||!has(fields,shape)))
        fail(path+'.shape','expected '+Object.keys(fields).join(', ')+' or a group with parts','field');
      const keys=group?['parts']:['segments',...fields[shape].split(' ')];
      record(part,path,[...common,'shape',...keys]);
      const name=part.name===undefined?(group?'Group':shape):text(part.name,path+'.name');
      const style=part.material===undefined?inherited:{key:text(part.material,path+'.material'),p:path+'.material'};
      const origin=part.at===undefined?zero:tuple(part.at,path+'.at');
      const angles=part.rotate===undefined?zero:tuple(part.rotate,path+'.rotate');
      const s=part.scale===undefined?1:part.scale;
      const scale=typeof s==='number'?new Vector3().setScalar(number(s,path+'.scale',.00001)):
        new Vector3(...tuple(s,path+'.scale',3,.00001));
      const repeat=part.repeat;
      let count=1,step=zero,turn=zero;
      if(repeat!==undefined){
        const q=path+'.repeat';
        record(repeat,q,['count','step','turn']);
        count=integer(repeat.count,q+'.count',limits.maxInstances);
        if(repeat.step!==undefined)step=tuple(repeat.step,q+'.step');
        if(repeat.turn!==undefined)turn=tuple(repeat.turn,q+'.turn');
        if(count>1&&!step.some(Boolean)&&!turn.some(x=>x%360))
          fail(q,'supply a nonzero step or turn to avoid overlapping copies')
      }
      const total=multiplier*count;
      if(total>o.maxInstances)fail(path+'.repeat',total+' copies exceed maxInstances='+o.maxInstances,'limit');
      if((expanded+=total)>16384)fail(path,'too many nested copies. Reduce groups or repeats','limit');
      const row={path,name,origin,angles,scale,count,step,turn,repeated:repeat!==undefined};
      if(total>1&&!turn.some(Boolean)){
        const q=new Quaternion().setFromEuler(new Euler(...angles.map(v=>v*rad)));
        row.fixed=new Matrix4().compose(new Vector3(),q,scale)
      }
      if(group){
        if(part.material!==undefined)material(style.key,style.p,true);
        row.nested=!o.instance||scale.x!==scale.y||scale.y!==scale.z;
        row.children=branch(part.parts,path+'.parts',depth+1,total,style)
      }else{
        charge(report,o,'instances','maxInstances',total,path);
        report.parts++;
        row.mat=material(style.key,style.p);
        used.add(row.mat);
        if(used.size>128)fail(path+'.material','at most 128 distinct materials','limit');
        row.geo=geometry(part,path,keys,geos,report,o,owned);
        row.key=row.geo.id+':'+row.mat.id;
        charge(report,o,'triangles','maxTriangles',row.geo.index.count/3*total,path)
      }
      return row
    })
  }
  const plan=branch(recipe.parts,'$.parts',1,1,{key:'#ffffff',p:'$'});
  report.materials=used.size;
  return plan
}

// For an affine transform, the extreme corner of each axis follows the
// signs of one matrix row. This also handles shear across nested TRS nodes.
function include(bounds,box,m){
  const {min:a,max:b}=box,e=m.elements;
  for(let i=0;i<3;i++){
    const x=e[i],y=e[i+4],z=e[i+8],t=e[i+12];
    const lo=x*(x<0?b.x:a.x)+y*(y<0?b.y:a.y)+z*(z<0?b.z:a.z)+t;
    const hi=x*(x<0?a.x:b.x)+y*(y<0?a.y:b.y)+z*(z<0?a.z:b.z)+t;
    if(lo<bounds.min.getComponent(i))bounds.min.setComponent(i,lo);
    if(hi>bounds.max.getComponent(i))bounds.max.setComponent(i,hi)
  }
}

function place(nodes,root,o,owned,sources,report){
  const pos=new Vector3(),angles=new Euler(),q=new Quaternion();
  const identity=new Matrix4(),world=new Matrix4(),bounds=new Box3(),batches=[],stack=[];
  // One bounded staging buffer, preserving double precision on ordinary meshes.
  const data=o.instance?new Float64Array(report.instances*16):null,m=new Matrix4();
  let offset=0;
  function scope(parent,base){return {parent,base,byMesh:new Map()}}
  function attach(parent,object,m,name){
    object.name=name;object.applyMatrix4(m);parent.add(object)
  }
  function addMesh(frame,mesh,transform,names){
    mesh.castShadow=o.castShadow;mesh.receiveShadow=o.receiveShadow;
    sources.set(mesh,names);attach(frame.parent,mesh,transform,names[0].name)
  }
  function visit(nodes,frame,parent,indices,depth=0){
    const local=stack[depth]??=new Matrix4();
    for(const n of nodes){
      const {scale,angles:r,origin:a,step:s,turn:t,geo,mat}=n;
      for(let i=0;i<n.count;i++){
        pos.set(a[0]+s[0]*i,a[1]+s[1]*i,a[2]+s[2]*i);
        if(n.fixed)local.copy(n.fixed).setPosition(pos);
        else{
          angles.set((r[0]+t[0]*i)*rad,(r[1]+t[1]*i)*rad,(r[2]+t[2]*i)*rad);
          local.compose(pos,q.setFromEuler(angles),scale)
        }
        if(parent!==identity)local.premultiply(parent);
        const placed=frame.base===identity?local:world.multiplyMatrices(frame.base,local);
        // A rotation can move an exactly minimum scale across the rounding boundary.
        if(placed.elements.some(v=>!Number.isFinite(v)||Math.abs(v)>1e6*(1+1e-12)))
          fail(n.path,'reduce the combined scale or offset of nested parts','limit');
        if(placed.determinant()<1e-15*(1-1e-12))
          fail(n.path+'.scale','increase the combined scale of nested parts','limit');
        const copies=root&&n.repeated?[...indices,i]:indices;
        if(n.children){
          // A rotated child under nonuniform scale would shear if flattened.
          // Keep this boundary as a glTF node with its own TRS instead.
          if(n.nested){
            const group=root?new Group():null;
            if(group)attach(frame.parent,group,local,n.name);
            visit(n.children,scope(group,placed.clone()),identity,copies,depth+1)
          }else visit(n.children,frame,local,copies,depth+1);
          continue
        }

        // Blended pieces remain sortable. Editing mode retains author order.
        const ref=root&&{name:n.name,path:n.path,indices:copies};
        if(!o.instance||mat.transparent||mat.transmission){
          charge(report,o,'draws','maxDraws',1,n.path);
          include(bounds,geo.boundingBox,placed);
          if(root)addMesh(frame,new Mesh(geo,mat),local,[ref]);
          continue
        }
        let batch=frame.byMesh.get(n.key);
        if(!batch){
          charge(report,o,'draws','maxDraws',1,n.path);
          batch={frame,geo,mat,rows:[],names:[],divisor:1};
          batches.push(batch);
          frame.byMesh.set(n.key,batch)
        }
        const count=batch.rows.length;
        if(count)charge(report,o,'bytes','maxBytes',count===1?128:64,n.path);
        batch.rows.push(offset);local.toArray(data,offset);offset+=16;
        const largest=local.getMaxScaleOnAxis();
        while(largest>batch.divisor*4)batch.divisor*=2;
        if(root)batch.names.push(ref)
      }
    }
  }
  visit(nodes,scope(root,identity),identity,[]);
  for(const {frame,geo,mat,rows,names,divisor} of batches){
    const many=rows.length>1;
    // Float32 TRS decomposition magnifies rotation noise on very large
    // instances. A power-of-two parent scale keeps all basis vectors near
    // unit length or below, with the same represented world coordinates.
    let mesh;
    if(root){
      mesh=many?new InstancedMesh(geo,mat,rows.length):new Mesh(geo,mat);
      if(many)owned.push(mesh)
    }
    for(let i=0;i<rows.length;i++){
      m.fromArray(data,rows[i]);
      // Use the rounded matrix in the bounds as well as in the GPU buffer.
      if(many)for(let j=0;j<15;j++)m.elements[j]=Math.fround(m.elements[j]);
      const placed=frame.base===identity?m:world.multiplyMatrices(frame.base,m);
      include(bounds,geo.boundingBox,placed);
      if(mesh&&many){
        if(divisor!==1)for(let j=0;j<15;j++)m.elements[j]/=divisor;
        mesh.setMatrixAt(i,m)
      }
    }
    if(!mesh)continue;
    if(many){mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere()}
    addMesh(frame,mesh,many?world.makeScale(divisor,divisor,divisor):m,names)
  }
  report.bounds={min:bounds.min.toArray(),max:bounds.max.toArray()}
}

function handle(root,owned,sources,stats){
  let closed=false;
  return {
    root,
    report(){
      const {min,max}=stats.bounds;
      return {...stats,bounds:{min:[...min],max:[...max]},textures:[...stats.textures]}
    },
    source(hit){
      if(closed||!hit)return null;
      const refs=sources.get(hit.object);
      const id=hit.instanceId===undefined&&refs?.length===1?0:hit.instanceId;
      const ref=Number.isInteger(id)&&refs?.[id];
      return ref?{...ref,indices:[...ref.indices]}:null
    },
    dispose(){
      if(closed)return;
      closed=true;sources=null;
      if(root){root.removeFromParent();root.clear()}
      for(const resource of owned)resource.dispose();
      owned.length=0
    }
  }
}

function compile(recipe,input,dry){
  const o=options(input),owned=[],sources=new WeakMap(),textures=new Set(),root=dry?null:new Group();
  const stats={parts:0,instances:0,geometries:0,vertices:0,triangles:0,bytes:0,draws:0};
  const asset=handle(root,owned,sources,stats);
  try{
    const plan=readParts(recipe,o,owned,stats,textures,dry);
    if(root)root.name=stats.name;
    place(plan,root,o,owned,sources,stats);
    stats.textures=[...textures];
    return asset
  }catch(error){asset.dispose();throw error}
}

export function validateAsset(recipe,options={}){
  const asset=compile(recipe,options,true);
  try{return asset.report()}finally{asset.dispose()}
}
export function makeAsset(recipe,options={}){
  return compile(recipe,options,false)
}
