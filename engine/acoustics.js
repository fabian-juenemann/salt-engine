// Optional CPU-only geometry. Nothing here modifies Three prototypes or render geometry.
import {BufferAttribute,BufferGeometry,DoubleSide,Ray,Triangle,Vector3} from 'three';
import {MeshBVH} from 'three-mesh-bvh';

function limit(n,min=0){
  if(!Number.isSafeInteger(n)||n<min)throw RangeError('Invalid acoustic budget');
  return n
}
function size(n){
  if(!Number.isFinite(n)||n<0)throw RangeError('Expected finite nonnegative distance');
  return n
}
function valid(p){return Number.isFinite(p.x+p.y+p.z)}
function worldTree(meshes,maxMeshes,maxTriangles){
  let vertices=0;
  const parts=[];
  for(const mesh of meshes){
    if(parts.length>=maxMeshes)throw RangeError('Acoustic mesh limit exceeded');
    const g=mesh?.geometry,p=g?.attributes?.position;
    if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||
       !p||p.itemSize!==3||g.morphAttributes.position?.length)throw TypeError('Expected a static triangle Mesh');
    const start=limit(g.drawRange.start),total=g.index?.count??p.count;
    const count=limit(Math.min(g.drawRange.count,Math.max(0,total-start)));
    if(count%3)throw TypeError('Incomplete acoustic triangle');
    vertices+=count;
    if(vertices>3*maxTriangles)throw RangeError('Acoustic triangle limit exceeded');
    parts.push({mesh,p,index:g.index,start,count})
  }
  if(!vertices)return null;
  const positions=new Float32Array(3*vertices),v=new Vector3();
  let j=0;
  for(const {mesh,p,index,start,count} of parts){
    mesh.updateWorldMatrix(true,false);
    for(let i=start;i<start+count;i++){
      v.fromBufferAttribute(p,index?index.getX(i):i).applyMatrix4(mesh.matrixWorld).toArray(positions,j);
      if(!Number.isFinite(positions[j]+positions[j+1]+positions[j+2]))throw RangeError('Invalid acoustic vertex');
      j+=3
    }
  }
  const geo=new BufferGeometry().setAttribute('position',new BufferAttribute(positions,3));
  try{return new MeshBVH(geo)}catch(error){geo.dispose();throw error}
}
const byLength=(a,b)=>a.length-b.length;

export class AcousticScene{
  constructor({maxMeshes=512,maxTriangles=100000,maxBlockers=32,maxDoors=8,maxSegments=3,
    maxDistance=80,maxDetour=12,epsilon=.01,through=.32,indirect=true}={}){
    this.maxMeshes=limit(maxMeshes);this.maxTriangles=limit(maxTriangles);
    this.maxBlockers=limit(maxBlockers);this.maxDoors=limit(maxDoors);this.maxSegments=limit(maxSegments,1);
    this.maxDistance=size(maxDistance);this.maxDetour=size(maxDetour);this.epsilon=size(epsilon);
    this.through=Math.min(size(through),1);this.indirect=indirect;
    this.blocks=new Map();this.doors=new Map();this.candidates=[];this.cache=new WeakMap();
    this.ray=new Ray();this.hit=new Vector3();this.tree=null;this.closed=false;
    this.queries=this.culled=this.boxTests=this.rays=this.reused=this.limited=0;
    this.obstruction=(listener,source,voice)=>this.closed?0:this.solve(listener,source,voice??this,this.indirect)
  }
  check(){if(this.closed)throw Error('Acoustic scene disposed')}
  bake(meshes){
    this.check();
    const tree=worldTree(meshes,this.maxMeshes,this.maxTriangles);
    this.tree?.geometry.dispose();this.tree=tree;this.cache=new WeakMap();return this
  }
  setBlocker(id,box){
    this.check();
    if(this.doors.has(id))throw Error('Acoustic id already used by a door');
    this.put(this.blocks,id,box,this.maxBlockers);return this
  }
  put(map,id,box,max){
    if(!box?.isBox3||box.isEmpty()||!valid(box.min)||!valid(box.max))throw TypeError('Expected a finite world Box3');
    if(!map.has(id)){
      if(map.size>=max)throw RangeError('Acoustic box limit exceeded');
      map.set(id,{id,box:box.clone()})
    }
    const item=map.get(id);item.box.copy(box);return item
  }
  setDoor(id,box,open=false){
    this.check();
    if(this.blocks.has(id))throw Error('Acoustic id already used by a blocker');
    const door=this.put(this.doors,id,box,this.maxDoors);
    door.center=box.getCenter(door.center??new Vector3());door.open=!!open;
    this.cache=new WeakMap();return this
  }
  setOpen(id,open=true){
    this.check();
    const door=this.doors.get(id);if(!door)throw Error('Unknown acoustic door');
    if(door.open!==!!open){door.open=!!open;this.cache=new WeakMap()}
    return this
  }
  remove(id){
    if(this.doors.delete(id))this.cache=new WeakMap();
    this.blocks.delete(id);return this
  }
  intersects(box,far2){
    this.boxTests++;
    const r=this.ray;
    return box.containsPoint(r.origin)||!!r.intersectBox(box,this.hit)&&r.origin.distanceToSquared(this.hit)<=far2
  }
  blocked(from,to,d,key){
    const eps=this.epsilon,r=this.ray;
    if(d<=2*eps)return false;
    this.segments++;
    r.direction.subVectors(to,from).multiplyScalar(1/d);r.origin.copy(from).addScaledVector(r.direction,eps);
    // Door legs overlap slightly at the center so a portal cannot cut through a solid wall.
    const far=key?d-2*eps:d,far2=far*far;
    for(const b of this.blocks.values())if(this.intersects(b.box,far2))return true;
    for(const b of this.doors.values())if(!b.open&&this.intersects(b.box,far2))return true;
    if(!this.tree)return false;
    // A previous hit proves obstruction only if the NEW finite segment still crosses it.
    const old=key&&this.cache.get(key);
    if(old&&r.intersectTriangle(old.a,old.b,old.c,false,this.hit)&&r.origin.distanceToSquared(this.hit)<=far2){
      this.reused++;return true
    }
    this.rays++;
    const hit=this.tree.raycastFirst(r,DoubleSide,0,far);
    if(!hit){if(old)this.cache.delete(key);return false}
    if(key){
      const t=old||new Triangle(),p=this.tree.geometry.attributes.position;
      t.a.fromBufferAttribute(p,hit.face.a);t.b.fromBufferAttribute(p,hit.face.b);t.c.fromBufferAttribute(p,hit.face.c);
      this.cache.set(key,t)
    }
    return true
  }
  solve(a,b,key,indirect){
    this.queries++;this.segments=0;this.door=null;this.clipped=false;
    const d2=a.distanceToSquared(b);this.path=0;
    if(!Number.isFinite(d2))throw RangeError('Invalid acoustic endpoints');
    if(d2>this.maxDistance*this.maxDistance){this.culled++;this.kind='culled';return 0}
    const d=this.path=Math.sqrt(d2);
    if(!this.blocked(a,b,d,key)){this.kind='clear';return 0}
    this.kind='blocked';
    if(!indirect||!this.doors.size)return 1;
    const list=this.candidates;
    for(const door of this.doors.values()){
      if(!door.open)continue;
      door.a=a.distanceTo(door.center);door.b=b.distanceTo(door.center);door.length=door.a+door.b;
      if(door.length<=d+this.maxDetour)list.push(door)
    }
    list.sort(byLength);
    for(const door of list){
      if(this.segments+2>this.maxSegments){this.clipped=true;this.limited++;break}
      if(this.blocked(a,door.center,door.a)||this.blocked(b,door.center,door.b))continue;
      this.door=door.id;this.path=door.length;this.kind='door';break
    }
    list.length=0;
    return this.kind==='door'?1-(1-this.through)*d/this.path:1
  }
  trace(from,to,{key=this,indirect=this.indirect}={}){
    this.check();const rays=this.rays,hits=this.reused;
    const obstruction=this.solve(from,to,key,indirect);
    const via=this.kind==='door'?this.doors.get(this.door).center.clone():null;
    return {kind:this.kind,obstruction,door:this.door,via,distance:from.distanceTo(to),path:this.path,
      segments:this.segments,rays:this.rays-rays,reused:this.reused>hits,limited:this.clipped}
  }
  report(){
    return {triangles:(this.tree?.geometry.attributes.position.count??0)/3,blockers:this.blocks.size,
      doors:this.doors.size,queries:this.queries,culled:this.culled,boxTests:this.boxTests,
      rays:this.rays,reused:this.reused,limited:this.limited}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.tree?.geometry.dispose();this.tree=null;this.cache=new WeakMap();
    this.blocks.clear();this.doors.clear();this.candidates.length=0
  }
}
