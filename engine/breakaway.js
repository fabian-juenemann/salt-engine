import {DynamicDrawUsage,Object3D,Vector3} from 'three';
import {clamp} from './math.js';

// Break groups share the draw with intact props. Store rest matrices only
// for breakable slots. A sleeping group leaves its last pose in the mesh.
export class BreakawayParts {
  constructor(mesh,ground,{bounce=.23,drag=6,lift=.069,gravity=9.81}={}){
    if(!mesh?.isInstancedMesh||typeof ground?.sample!=='function')throw TypeError('Expected instances and a height sampler');
    if(![bounce,drag,lift,gravity].every(Number.isFinite)||bounce<0||bounce>1||drag<0||lift<0||gravity<=0)
      throw RangeError('Invalid breakaway settings');
    this.mesh=mesh;this.ground=ground;this.bounce=bounce;this.drag=drag;this.lift=lift;this.gravity=gravity;
    this._dummy=new Object3D();this._dummy.rotation.order='YXZ';this._height={};
    this._groups=new Map();this._slots=new Set();this._dirty={start:0,count:0};
    this.moving=[];this.hits=this.broken=this.bytes=0;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage)
  }
  bind(id,indices){
    if(this._groups.has(id))throw RangeError('Duplicate breakaway group');
    const slots=Array.from(indices);
    if(!slots.length||new Set(slots).size!==slots.length||
      slots.some(i=>!Number.isInteger(i)||i<0||i>=this.mesh.count||this._slots.has(i)))
      throw RangeError('Invalid or overlapping instance slots');
    const rest=new Float32Array(16*slots.length);
    for(let i=0;i<slots.length;i++){
      const index=slots[i];
      this._slots.add(index);
      this.mesh.getMatrixAt(index,this._dummy.matrix);
      this._dummy.matrix.toArray(rest,i*16)
    }
    this._groups.set(id,{slots,rest,broken:false});
    this.bytes+=rest.byteLength;
    return this
  }
  hit(e){
    this.hits++;
    const group=this._groups.get(e.id);
    if(!e.broken||!group||group.broken)return false;
    if(!Number.isFinite(e.speed+e.nx+e.nz)||e.speed<0)throw RangeError('Invalid breakaway impact');
    group.broken=true;this.broken++;
    const speed=clamp(e.speed*.3,.85,9),d=this._dummy;
    for(const i of group.slots){
      this.mesh.getMatrixAt(i,d.matrix);
      d.matrix.decompose(d.position,d.quaternion,d.scale);
      const sign=i&1?1:-1,f=.44+.42*Math.abs(Math.sin(i*9.24));
      const velocity=new Vector3(-e.nx*speed*f+sign*1.63,speed*(.47+f*.42)+.72,-e.nz*speed*f+sign*.43);
      this.moving.push({i,position:d.position.clone(),scale:d.scale.clone(),yaw:d.rotation.y,velocity,
        flip:sign*(5+f*7),angle:0,age:0})
    }
    return true
  }
  // Merge pending edits into a single component range even when rendering
  // is skipped. Three clears updateRanges when the upload reaches the GPU.
  _mark(first,last){
    const attr=this.mesh.instanceMatrix,r=this._dirty;
    let lo=first*16,hi=(last+1)*16;
    if(attr.updateRanges.includes(r)){
      lo=Math.min(lo,r.start);hi=Math.max(hi,r.start+r.count)
    }else attr.updateRanges.push(r);
    r.start=lo;r.count=hi-lo;attr.needsUpdate=true
  }
  step(dt){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid time step');
    const parts=this.moving;
    if(!dt||!parts.length)return false;
    const d=this._dummy,friction=Math.exp(-this.drag*dt);
    let first=Infinity,last=-1;
    for(let i=parts.length-1;i>=0;i--){
      const q=parts[i],v=q.velocity,p=q.position;q.age+=dt;
      v.y-=this.gravity*dt;p.addScaledVector(v,dt);
      const floor=this.ground.sample(p.x,p.z,this._height).height+this.lift;
      if(p.y<floor){
        p.y=floor;
        if(v.y<0)v.y*=-this.bounce;
        v.x*=friction;v.z*=friction;q.flip*=friction*.77;
        const rest=q.scale.y>1?Math.PI*.5:0;
        q.angle+=(rest+Math.round((q.angle-rest)/Math.PI)*Math.PI-q.angle)*Math.min(1,dt*22);
        if(q.age>3||v.lengthSq()<.008&&q.age>1.5)parts.splice(i,1)
      }
      q.angle+=q.flip*dt;
      d.position.copy(p);d.rotation.set(0,q.yaw+.19*q.angle,q.angle,'YXZ');
      d.scale.copy(q.scale);d.updateMatrix();this.mesh.setMatrixAt(q.i,d.matrix);
      first=Math.min(first,q.i);last=Math.max(last,q.i)
    }
    this._mark(first,last);
    return true
  }
  reset(){
    let first=Infinity,last=-1;
    for(const group of this._groups.values()){
      if(!group.broken)continue;
      group.broken=false;
      for(let j=0;j<group.slots.length;j++){
        const i=group.slots[j];
        this.mesh.setMatrixAt(i,this._dummy.matrix.fromArray(group.rest,j*16));
        first=Math.min(first,i);last=Math.max(last,i)
      }
    }
    if(last>=0)this._mark(first,last);
    this.hits=this.broken=this.moving.length=0;
    return this
  }
  dispose(){
    this._groups.clear();this._slots.clear();this.moving.length=this.bytes=0
  }
}
