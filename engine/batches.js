import {
  Box3, BufferAttribute, Color, DoubleSide, Group, InstancedBufferAttribute, InstancedMesh,
  Matrix4, Object3D, Quaternion, Vector3
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Static level construction. Entries never escape the builder. Keep Three's
// standard instance layout for shadows, picking, context restoration and bounds.
export function staticBatch(root,{cell=null,threshold=0}={}){
  const store=new Map(),tmp=new Object3D(),a=new Vector3(),b=new Vector3(),up=new Vector3(0,1,0),tint=new Color();
  function put(g,m,c){
    let map=store.get(m);if(!map)store.set(m,map=new Map());
    let q=map.get(g);if(!q)map.set(g,q={count:0,groups:new Map()});
    const p=tmp.position,id=cell?cell(p.x,p.y,p.z):0;
    let group=q.groups.get(id);if(!group)q.groups.set(id,group={n:0,chunks:[],last:null});
    q.count++;group.n++;
    if(!group.last||group.last.n===group.last.capacity){
      const capacity=group.last?Math.min(group.last.capacity*4,128):cell?2:32;
      group.chunks.push(group.last={capacity,n:0,mat:new Float32Array(capacity*16),col:new Float32Array(capacity*3)})
    }
    const i=group.last.n++;
    tmp.matrix.toArray(group.last.mat,i*16);
    tint.set(c).toArray(group.last.col,i*3)
  }
  function stamp(g,m,x,y,z,w,h,d,c,ax=0,ay=0,az=0){
    tmp.position.set(x,y,z);
    if(ax===0&&ay===0&&az===0)tmp.matrix.makeScale(w,h,d).setPosition(tmp.position);
    else{tmp.scale.set(w,h,d);tmp.rotation.set(ax,ay,az,'YXZ');tmp.updateMatrix()}
    put(g,m,c)
  }
  function beam(g,m,start,end,r,c,s=r){
    a.set(...start);b.set(...end);tmp.position.lerpVectors(a,b,.5);
    b.sub(a);
    const length=b.length();if(!length)return;
    tmp.scale.set(r,length,s);tmp.quaternion.setFromUnitVectors(up,b.multiplyScalar(1/length));tmp.updateMatrix();put(g,m,c)
  }
  function finish(){
    const out=[];
    for(const [m,map] of store)for(const [g,q] of map){
      const groups=q.count<=threshold?[{n:q.count,parts:q.groups.values()}]:q.groups.values();
      for(const group of groups){
        const o=new InstancedMesh(g,m,group.n);
        o.instanceColor=new InstancedBufferAttribute(new Float32Array(3*group.n),3);
        o.name=m.name;o.matrixAutoUpdate=false;o.userData.saltStatic=true;out.push(o);
        let at=0;
        for(const part of group.parts||[group]){
          for(const {mat,col,n,capacity} of part.chunks){
            o.instanceMatrix.array.set(n===capacity?mat:mat.subarray(0,n*16),at*16);
            o.instanceColor.array.set(n===capacity?col:col.subarray(0,n*3),at*3);
            at+=n
          }
          part.last=null;part.chunks.length=0
        }
      }
    }
    store.clear();
    for(const o of out){o.computeBoundingSphere();root.add(o)}
    return out
  }
  return {stamp,beam,finish}
}

// ---------------------------------------------------------------------------------------------------------------------
// GLB prop preparation, safe meshopt simplification & spatially-chunked static instancing (Salt 2.0).
// Parts live in a WeakMap (never on Object3D.userData) so cloning a template root never triggers
// Three.js "THREE.Texture: Unable to serialize Texture." warnings.
const TEMPLATE_PARTS=new WeakMap();
const OPAQUE_WOOD_RE=/bark|trunk|branch|wood|stem|pot|soil|terracotta|log/;
const _identity=new Matrix4();

function triCount(g){
  return (g.index?g.index.count:(g.attributes.position?.count||0))/3;
}

function cleanDegenerates(source){
  const idx=source.index;
  if(!idx||source.groups.length>0)return {geo:source,owned:false};
  const arr=idx.array,n=arr.length;
  let bad=0;
  for(let i=0;i<n;i+=3){
    if(arr[i]===arr[i+1]||arr[i+1]===arr[i+2]||arr[i+2]===arr[i])bad+=3;
  }
  if(!bad||bad>=n)return {geo:source,owned:false};
  const next=new arr.constructor(n-bad);
  let w=0;
  for(let i=0;i<n;i+=3){
    const a=arr[i],b=arr[i+1],c=arr[i+2];
    if(a===b||b===c||c===a)continue;
    next[w++]=a;next[w++]=b;next[w++]=c;
  }
  const copy=source.clone();
  copy.setIndex(new BufferAttribute(next,1));
  return {geo:copy,owned:true};
}

let _meshLodMod=null;
/**
 * Simplify a static BufferGeometry with meshoptimizer via buildMeshLOD.
 * Strips degenerate triangles safely before calling buildMeshLOD so imperfect GLB exports still
 * simplify cleanly. Returns a new caller-owned BufferGeometry when reduced, or null when unchanged.
 */
export async function simplifyGeometry(geometry,{
  ratio=0.25,maxError=0.05,lockBorder=false,lockSeams=false,
  normalWeight=0.5,uvWeight=1.0,minTris=1000,stripDegenerates=true
}={}){
  if(!geometry?.isBufferGeometry||geometry.isInstancedBufferGeometry)return null;
  if(geometry.attributes.skinIndex||geometry.attributes.skinWeight)return null;
  if(geometry.morphAttributes&&Object.values(geometry.morphAttributes).some(a=>a.length))return null;
  if(triCount(geometry)<minTris)return null;
  if(!_meshLodMod)_meshLodMod=import('./mesh-lod.js');
  const {buildMeshLOD}=await _meshLodMod;
  const {geo,owned}=stripDegenerates?cleanDegenerates(geometry):{geo:geometry,owned:false};
  try{
    if(triCount(geo)<minTris)return null;
    const lod=await buildMeshLOD(geo,{ratios:[ratio],maxError,lockBorder,lockSeams,normalWeight,uvWeight});
    if(lod.levels.length>1){
      return lod.levels[lod.levels.length-1].geometry;
    }
    return null;
  }catch{
    return null;
  }finally{
    if(owned)geo.dispose();
  }
}

/**
 * Simplify every eligible static mesh geometry of a loaded asset (ModelAsset or Object3D).
 * Returns a Map<originalGeometry, simplifiedGeometry> plus a dispose() helper.
 * Pass `foliageRatio` (default null = skip leaf/needle/foliage materials) to preserve crisp foliage cutouts.
 */
export async function simplifyAsset(asset,options={}){
  const {foliageRatio=null,foliageMaxError=0.035,...base}=options;
  const map=new Map();
  const created=[];
  if(!asset)return {map,geometries:created,dispose(){}};
  const owned=typeof asset.instantiate==='function'?asset.instantiate({cloneMaterials:false}):null;
  const root=owned?owned.root:asset;
  if(!root?.traverse)return {map,geometries:created,dispose(){}};
  const seen=new Set();
  const tasks=[];
  root.traverse(n=>{
    if(!n.isMesh||!n.geometry||n.isSkinnedMesh||seen.has(n.geometry))return;
    seen.add(n.geometry);
    const mats=Array.isArray(n.material)?n.material:[n.material];
    const isLeaf=mats.some(m=>{
      if(!m)return false;
      const nm=(m.name||n.name||'').toLowerCase();
      return !OPAQUE_WOOD_RE.test(nm)&&((m.alphaTest>0)||m.transparent||/leaf|leaves|foliage|needle|frond|blossom|flower|petal/.test(nm));
    });
    if(isLeaf&&!(foliageRatio>0&&foliageRatio<1))return;
    const g=n.geometry;
    const opts=isLeaf?{...base,ratio:foliageRatio,maxError:foliageMaxError,lockBorder:false,lockSeams:false}:base;
    tasks.push(simplifyGeometry(g,opts).then(rep=>{
      if(rep){map.set(g,rep);created.push(rep);}
    }));
  });
  await Promise.all(tasks);
  owned?.dispose?.();
  return {
    map,
    geometries:created,
    dispose(){for(const g of created)g.dispose();created.length=0;map.clear();}
  };
}

function tryMergeParts(parts,ownedGeos){
  if(parts.length<=1)return parts;
  const byMat=new Map();
  for(const pt of parts){
    let list=byMat.get(pt.material);
    if(!list){list=[];byMat.set(pt.material,list);}
    list.push(pt);
  }
  const out=[];
  for(const [material,list] of byMat){
    if(list.length===1){out.push(list[0]);continue;}
    // Only merge sub-meshes that share identical attribute names, itemSizes, normalized flags, gpuType & indexedness.
    const ref=list[0].geometry;
    const attrSig=g=>Object.keys(g.attributes).sort().map(k=>{
      const a=g.attributes[k];
      return `${k}:${a.itemSize}:${a.normalized?1:0}:${a.gpuType??''}:${a.array.constructor.name}`;
    }).join('|')+`|${g.index?'I':'N'}`;
    const refSig=attrSig(ref);
    let compatible=!list.some(p=>p.geometry.groups.length>0);
    if(compatible){
      for(let i=1;i<list.length;i++){
        if(attrSig(list[i].geometry)!==refSig){compatible=false;break;}
      }
    }
    if(!compatible){for(const p of list)out.push(p);continue;}
    const baked=[];
    try{
      for(const p of list){
        const c=p.geometry.clone();
        c.applyMatrix4(p.localMatrix);
        baked.push(c);
      }
      const merged=mergeGeometries(baked,false);
      for(const c of baked)c.dispose();
      if(merged){
        merged.computeBoundingSphere();
        ownedGeos.push(merged);
        out.push({geometry:merged,material,localMatrix:_identity.clone(),foliage:list.some(p=>p.foliage)});
      }else{
        for(const p of list)out.push(p);
      }
    }catch{
      for(const c of baked)c.dispose();
      for(const p of list)out.push(p);
    }
  }
  return out;
}

/**
 * Normalize a loaded ModelAsset into a reusable, ground-centered prop template ready for
 * createPropInstancer() or safe root.clone(true) (zero userData texture serialization warnings).
 * Automatically preserves Early-Z/Hi-Z by keeping opaque bark/trunk/branch/wood/pot meshes
 * FrontSide with alphaTest = 0 even when foliage = true.
 */
export function preparePropTemplate(asset,targetHeight,{
  castShadow=false,receiveShadow=true,alphaTest=0,doubleSide=false,envIntensity=0.88,
  foliage=false,darken=1,liftDark=0,lod=null,weather=true,noPrepass=false,
  keepTransmission=false,mergeByMaterial=true,cloneMaterials=false
}={}){
  if(!asset||typeof asset.instantiate!=='function')return null;
  const instance=asset.instantiate({cloneMaterials});
  const root=instance.root;
  root.updateMatrixWorld(true);
  const box=new Box3().setFromObject(root);
  if(box.isEmpty()){instance.dispose?.();return null;}
  const rawSize=box.getSize(new Vector3());
  const center=box.getCenter(new Vector3());
  const s=targetHeight/Math.max(0.05,rawSize.y);
  const wrap=new Group();
  root.position.set(-center.x,-box.min.y,-center.z);
  const holder=new Group();
  holder.scale.setScalar(s);
  holder.add(root);
  wrap.add(holder);
  wrap.updateMatrixWorld(true);

  const lodMap=lod?.map instanceof Map?lod.map:(lod instanceof Map?lod:null);
  const rawParts=[];
  const ownedGeos=[];
  wrap.traverse(n=>{
    if(!n.isMesh)return;
    if(lodMap){
      const rep=lodMap.get(n.geometry);
      if(rep&&rep.isBufferGeometry)n.geometry=rep;
    }
    n.castShadow=castShadow;
    n.receiveShadow=receiveShadow;
    if(noPrepass)n.userData.saltPrepass=false;
    const mats=Array.isArray(n.material)?n.material:[n.material];
    for(const m of mats){
      if(!m)continue;
      if('envMapIntensity' in m)m.envMapIntensity=envIntensity;
      if(!keepTransmission&&'transmission' in m&&m.transmission>0){
        m.transmission=0;
        m.roughness=Math.min(m.roughness??0.1,0.12);
        if(m.color)m.color.multiplyScalar(0.35);
      }
      const nm=(m.name||n.name||'').toLowerCase();
      const isOpaqueWood=OPAQUE_WOOD_RE.test(nm)&&!m.transparent&&!(m.alphaTest>0);
      if(foliage&&!isOpaqueWood){
        n.userData.saltFoliage=true;
        m.userData.saltFoliage=true;
        m.userData.saltClass='foliage';
        if(darken!==1&&m.color&&!m.userData._saltDarkened){
          m.color.multiplyScalar(darken);
          m.userData._saltDarkened=true;
        }
      }else if(foliage||weather===false){
        m.userData.saltWeather=false;
      }
      if(weather===false)m.userData.saltWeather=false;
      if(liftDark>0&&m.color&&!m.userData._saltLifted){
        m.color.r=Math.min(1,m.color.r+liftDark);
        m.color.g=Math.min(1,m.color.g+liftDark);
        m.color.b=Math.min(1,m.color.b+liftDark);
        m.userData._saltLifted=true;
      }
      const isCutout=!isOpaqueWood&&(doubleSide||alphaTest>0);
      if(isCutout&&doubleSide)m.side=DoubleSide;
      if(isCutout&&alphaTest>0&&m.map){
        m.alphaTest=Math.max(m.alphaTest||0,alphaTest);
        if(m.transparent){m.transparent=false;m.depthWrite=true;}
      }
    }
    if(n.geometry){
      const mat=Array.isArray(n.material)?n.material[0]:n.material;
      if(mat)rawParts.push({geometry:n.geometry,material:mat,localMatrix:n.matrixWorld.clone(),foliage:!!n.userData.saltFoliage});
    }
  });
  const parts=mergeByMaterial?tryMergeParts(rawParts,ownedGeos):rawParts;
  TEMPLATE_PARTS.set(wrap,parts);
  const size=rawSize.clone().multiplyScalar(s);
  return {
    root:wrap,
    parts,
    instance,
    size,
    geometries:ownedGeos,
    dispose(){
      for(const g of ownedGeos)g.dispose();
      ownedGeos.length=0;
      TEMPLATE_PARTS.delete(wrap);
      instance.dispose?.();
    }
  };
}

/** Return the WeakMap-stored instancing parts of a prepared prop template or its root Object3D. */
export function getPropParts(templateOrRoot){
  if(!templateOrRoot)return null;
  if(Array.isArray(templateOrRoot.parts))return templateOrRoot.parts;
  return TEMPLATE_PARTS.get(templateOrRoot)||null;
}

/**
 * Spatially-chunked static InstancedMesh builder for prepared prop templates.
 * Groups placements by (material, geometry, XZ cell, noPrepass), freezes matrixAutoUpdate,
 * tags userData.saltStatic = true (skipping redundant prepass mover warmup), and computes
 * tight per-cell bounding spheres for WebGL2 & Prepass frustum culling.
 */
export function createPropInstancer(parent,{
  cell=160,castShadow=false,receiveShadow=true,staticTag=true,namePrefix='Inst'
}={}){
  const buckets=new Map();
  const created=[];
  const _mat=new Matrix4(),_q=new Quaternion(),_pos=new Vector3(),_sc=new Vector3(),_up=new Vector3(0,1,0);
  let placed=0;

  function place(template,x,y,z,yaw=0,scale=1,opts=null){
    const parts=getPropParts(template);
    if(!parts||!parts.length)return false;
    const noPrepass=typeof opts==='boolean'?opts:!!opts?.noPrepass;
    const cx=cell>0?Math.floor(x/cell):0;
    const cz=cell>0?Math.floor(z/cell):0;
    _pos.set(x,y,z);
    _q.setFromAxisAngle(_up,yaw);
    if(Array.isArray(scale))_sc.set(scale[0],scale[1],scale[2]);
    else _sc.setScalar(scale);
    _mat.compose(_pos,_q,_sc);
    const cellKey=`${cx},${cz},${noPrepass?1:0}`;
    for(const pt of parts){
      let byGeo=buckets.get(pt.material);
      if(!byGeo){byGeo=new Map();buckets.set(pt.material,byGeo);}
      let byCell=byGeo.get(pt.geometry);
      if(!byCell){byCell=new Map();byGeo.set(pt.geometry,byCell);}
      let arr=byCell.get(cellKey);
      if(!arr){arr=[];byCell.set(cellKey,arr);}
      arr.push(new Matrix4().multiplyMatrices(_mat,pt.localMatrix));
    }
    placed++;
    return true;
  }

  function flush(){
    for(const [mat,byGeo] of buckets){
      for(const [geo,byCell] of byGeo){
        for(const [key,mats] of byCell){
          const noPrepass=key.endsWith(',1');
          const im=new InstancedMesh(geo,mat,mats.length);
          im.name=`${namePrefix}_${mat.name||'prop'}_${mats.length}`;
          for(let i=0;i<mats.length;i++)im.setMatrixAt(i,mats[i]);
          im.instanceMatrix.needsUpdate=true;
          im.computeBoundingSphere();
          im.castShadow=castShadow;
          im.receiveShadow=receiveShadow;
          im.matrixAutoUpdate=false;
          if(staticTag)im.userData.saltStatic=true;
          if(noPrepass){
            im.userData.saltPrepass=false;
            im.userData.saltWeather=false;
          }
          parent?.add(im);
          created.push(im);
        }
      }
    }
    buckets.clear();
    return created;
  }

  function dispose(){
    for(const im of created){im.removeFromParent();im.dispose?.();}
    created.length=0;
    buckets.clear();
    placed=0;
  }

  return {
    get count(){return placed;},
    get meshes(){return created;},
    place,flush,dispose
  };
}
