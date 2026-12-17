import {Vector3} from 'three';

// Power-of-two metres. Each cell difference fits in a safe integer, even
// between opposite ends of the supported world.
const SIZE=65536, LIMIT=2**52-1;
function valid(n){return Number.isSafeInteger(n)&&Math.abs(n)<=LIMIT}

export class WorldPoint{
  #cell=new Vector3();
  #offset=new Vector3();
  static get cellSize(){return SIZE}
  constructor(x=0,y=0,z=0){this.set(x,y,z)}

  // A large displacement must be split *before* adding its fine part.
  // Adding a one-millimetre offset directly to 4e16 would erase it.
  #move(x,y,z,relative){
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))
      throw RangeError('World displacement must be finite');
    const c=this.#cell,p=this.#offset;
    const a=Math.round(x/SIZE),b=Math.round(y/SIZE),d=Math.round(z/SIZE);
    const u=(x-a*SIZE)+(relative?p.x:0);
    const v=(y-b*SIZE)+(relative?p.y:0);
    const w=(z-d*SIZE)+(relative?p.z:0);
    const i=Math.round(u/SIZE),j=Math.round(v/SIZE),k=Math.round(w/SIZE);
    this.#place((relative?c.x:0)+a+i,(relative?c.y:0)+b+j,(relative?c.z:0)+d+k);
    p.set(u-i*SIZE,v-j*SIZE,w-k*SIZE);
    return this
  }
  #place(x,y,z){
    if(!valid(x)||!valid(y)||!valid(z))throw RangeError('Invalid world cell');
    this.#cell.set(x||0,y||0,z||0)
  }
  set(x,y,z){return this.#move(x,y,z,false)}
  setCell(x,y,z){this.#place(x,y,z);this.#offset.set(0,0,0);return this}
  getCell(out=new Vector3()){return out.copy(this.#cell)}
  getOffset(out=new Vector3()){return out.copy(this.#offset)}
  copy(point){this.#cell.copy(point.#cell);this.#offset.copy(point.#offset);return this}
  clone(){return new WorldPoint().copy(this)}
  add({x,y,z}){return this.#move(x,y,z,true)}
  relativeTo(base,out=new Vector3()){
    const a=this.#cell,b=base.#cell,u=this.#offset,v=base.#offset;
    return out.set((a.x-b.x)*SIZE+(u.x-v.x),
                   (a.y-b.y)*SIZE+(u.y-v.y),
                   (a.z-b.z)*SIZE+(u.z-v.z))
  }
}

// Only root translations change. Children, physics and source positions
// remain in their own local frames. The view itself lives at (0,0,0).
export class FloatingOrigin{
  #roots=new Map();
  #eye=new WorldPoint();
  get size(){return this.#roots.size}
  add(root,anchor){
    if(!root?.isObject3D||root.isCamera||!(anchor instanceof WorldPoint))
      throw TypeError('Expected an Object3D root and a WorldPoint');
    this.#roots.set(root,anchor);return this
  }
  remove(root){return this.#roots.delete(root)}
  update(eye,camera){
    if(!camera?.isCamera)throw TypeError('Expected a camera');
    this.#eye.copy(eye);
    camera.position.set(0,0,0);
    if(!camera.matrixAutoUpdate)camera.updateMatrix();
    for(const [root,anchor] of this.#roots){
      anchor.relativeTo(this.#eye,root.position);
      if(!root.matrixAutoUpdate)root.updateMatrix()
    }
    return this
  }
  toLocal(point,out){return point.relativeTo(this.#eye,out)}
  toWorld(offset,out=new WorldPoint()){return out.copy(this.#eye).add(offset)}
  dispose(){this.#roots.clear()}
}
