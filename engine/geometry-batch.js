import {
  BufferAttribute,BufferGeometry,Color,Euler,Matrix3,Matrix4,Quaternion,Vector2,Vector3
} from 'three';

function point(out,p){
  return p?.isVector3?out.copy(p):out.fromArray(p)
}

// Merge only corners whose position AND shading normal are identical.
// Call before generating a new UV chart. Source seams for other attributes
// are deliberately ignored, so this is not a general model optimizer.
export function indexTemplate(source){
  if(source.index)return source;
  const {position:p,normal:n}=source.attributes;
  if(!p||!n||n.count!==p.count)throw TypeError('Expected positions and normals for indexing.');
  const pos=new Float32Array(p.count*3),nor=new Float32Array(p.count*3);
  const used=new Map(),index=p.count>65535?new Uint32Array(p.count):new Uint16Array(p.count);
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),a=n.getX(i),b=n.getY(i),c=n.getZ(i);
    const key=x+','+y+','+z+','+a+','+b+','+c;
    let j=used.get(key);
    if(j===undefined){
      j=used.size;used.set(key,j);
      const k=j*3;
      pos[k]=x;pos[k+1]=y;pos[k+2]=z;nor[k]=a;nor[k+1]=b;nor[k+2]=c
    }
    index[i]=j
  }
  const g=new BufferGeometry(),end=used.size*3;
  g.setAttribute('position',new BufferAttribute(pos.slice(0,end),3));
  g.setAttribute('normal',new BufferAttribute(nor.slice(0,end),3));
  g.setIndex(new BufferAttribute(index.BYTES_PER_ELEMENT===4&&used.size<=65535?new Uint16Array(index):index,1));
  return g
}

// One scratch transform per producer. Packed destinations can write every
// other attribute directly without staging a second set of float buffers.
export class GeometryTransfer{
  #matrix=new Matrix4();#normal=new Matrix3();
  #p=new Vector3();#n=new Vector3();#rotation=new Quaternion();#angles=new Euler();
  write(g,positions,indices,first,offset,x,y,z,w,h,d,rotation,emit){
    const {position,normal}=g.attributes,src=g.index;
    const count=position?.count,size=src?src.count:count;
    if(!position||normal&&normal.count!==count)throw TypeError('Mismatched geometry attributes.');
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(offset)||first<0||offset<0||
      (first+count)*3>positions.length||offset+size>indices.length||
      (indices.BYTES_PER_ELEMENT===2&&first+count>65535))
      throw RangeError('Geometry exceeds the destination buffers or index range.');
    const p=this.#p,n=this.#n,q=this.#rotation;
    if(!rotation)q.identity();
    else if(rotation.isQuaternion)q.copy(rotation);
    else q.setFromEuler(rotation.isEuler?rotation:this.#angles.set(rotation[0],rotation[1],rotation[2],rotation[3]??'XYZ'));
    const matrix=this.#matrix.compose(p.set(x,y,z),q,n.set(w,h,d));
    if(normal&&emit)this.#normal.getNormalMatrix(matrix);
    for(let i=0;i<count;i++){
      p.fromBufferAttribute(position,i).applyMatrix4(matrix).toArray(positions,(first+i)*3);
      if(emit){
        if(normal)n.fromBufferAttribute(normal,i).applyNormalMatrix(this.#normal);
        else n.set(0,0,0);
        emit(first+i,n,i,p)
      }
    }
    if(src)for(let i=0;i<size;i++)indices[offset+i]=first+src.getX(i);
    else for(let i=0;i<size;i++)indices[offset+i]=first+i;
    return this
  }
}

function grow(buffer,size){
  const next=buffer?new buffer.constructor(size):new Float32Array(size);
  if(buffer)next.set(buffer);
  return next
}

export class GeometryBatch{
  #transfer=new GeometryTransfer();#angles=new Euler();#tint=new Color();#uv=new Vector2();
  #a=new Vector3();#b=new Vector3();#c=new Vector3();#d=new Vector3();
  #u=new Vector3();#n=new Vector3();#up=new Vector3(0,1,0);#q=new Quaternion();
  #pos;#nor;#color;#tex;#index;#uvMode;#recompute;
  #count=0;#size=0;#source;#w;#h;#depth;
  constructor({uv,recomputeNormals=false}={}){
    if(uv!==undefined&&uv!=='xz'&&uv!=='source'&&typeof uv!=='function')throw TypeError('Unknown UV mapping.');
    this.#uvMode=uv;this.#recompute=recomputeNormals
  }
  get count(){return this.#count}
  #reserve(vertices,indices){
    const n=this.#count+vertices,m=this.#size+indices;
    if(!this.#pos||n*3>this.#pos.length){
      // Grow by half to bound unused staging capacity on shared-memory GPUs.
      const size=Math.max(128,n,Math.ceil((this.#pos?.length??0)*.5));
      this.#pos=grow(this.#pos,size*3);
      this.#color=grow(this.#color,size*3);
      if(!this.#recompute)this.#nor=grow(this.#nor,size*3);
      if(this.#uvMode)this.#tex=grow(this.#tex,size*2)
    }
    const Index=n>65535?Uint32Array:Uint16Array;
    if(!this.#index||m>this.#index.length||this.#index.constructor!==Index){
      const size=this.#index?.length??0;
      const next=new Index(Math.max(256,m,m>size?Math.ceil(size*1.5):size));
      if(this.#index)next.set(this.#index);
      this.#index=next
    }
  }
  #emit=(i,n,j,p)=>{
    if(this.#nor)n.toArray(this.#nor,i*3);
    this.#tint.toArray(this.#color,i*3);
    const map=this.#uvMode;
    if(!map)return;
    const uv=this.#uv;
    if(map==='xz')uv.set(p.x,-p.z);
    else if(map==='source'){
      const input=this.#source?.attributes.uv;
      if(input)uv.fromBufferAttribute(input,j);
      else uv.set(j===1||j===2?1:0,j>1?1:0)
    }else map(uv,p,n,this.#source,j,this.#w,this.#h,this.#depth);
    uv.toArray(this.#tex,i*2)
  };
  add(g,color,x,y,z,w=1,h=1,d=1,rx=0,ry=0,rz=0){
    const {position,normal}=g.attributes;
    if(!position||!normal&&!this.#recompute)throw TypeError('Expected positions and normals or recomputeNormals.');
    const count=position.count,indices=g.index?.count??count;
    this.#reserve(count,indices);
    this.#tint.set(color);
    this.#w=w;this.#h=h;this.#depth=d;
    const q=typeof rx==='number'?this.#angles.set(rx,ry,rz,'YXZ'):rx;
    this.#source=g;
    try{this.#transfer.write(g,this.#pos,this.#index,this.#count,this.#size,x,y,z,w,h,d,q,this.#emit)}
    finally{this.#source=undefined}
    this.#count+=count;this.#size+=indices;
    return this
  }
  link(g,color,a,b,width,depth=width){
    const from=point(this.#a,a),to=point(this.#b,b),axis=this.#u.subVectors(to,from);
    const length=axis.length(),mid=this.#c.addVectors(from,to).multiplyScalar(.5);
    this.#q.setFromUnitVectors(this.#up,axis.normalize());
    return this.add(g,color,mid.x,mid.y,mid.z,width,length,depth,this.#q)
  }
  #face(color,a,b,c,d){
    const n=d?4:3,start=this.#count;
    this.#reserve(n,d?6:3);
    const p=point(this.#a,a),q=point(this.#b,b),r=point(this.#c,c);
    const normal=this.#n.subVectors(q,p).cross(this.#u.subVectors(r,p)).normalize();
    this.#tint.set(color);
    this.#w=this.#h=this.#depth=1;
    for(let j=0;j<n;j++){
      const v=j===0?p:j===1?q:j===2?r:point(this.#d,d);
      v.toArray(this.#pos,(start+j)*3);
      this.#emit(start+j,normal,j,v)
    }
    const idx=this.#index;
    idx[this.#size++]=start;idx[this.#size++]=start+1;idx[this.#size++]=start+2;
    if(d){idx[this.#size++]=start;idx[this.#size++]=start+2;idx[this.#size++]=start+3}
    this.#count+=n;
    return this
  }
  triangle(color,a,b,c){return this.#face(color,a,b,c)}
  quad(color,a,b,c,d){return this.#face(color,a,b,c,d)}
  geometry(){
    const n=this.#count,g=new BufferGeometry();
    if(!n)throw RangeError('Cannot finish an empty geometry batch.');
    function attribute(name,data,width){
      if(data)g.setAttribute(name,new BufferAttribute(data.length===n*width?data:data.slice(0,n*width),width))
    }
    attribute('position',this.#pos,3);attribute('normal',this.#nor,3);
    attribute('color',this.#color,3);attribute('uv',this.#tex,2);
    const idx=this.#index;
    g.setIndex(new BufferAttribute(idx.length===this.#size?idx:idx.slice(0,this.#size),1));
    this.#pos=this.#nor=this.#color=this.#tex=this.#index=undefined;
    this.#count=this.#size=0;
    if(this.#recompute)g.computeVertexNormals();
    return g
  }
}
