import {BufferAttribute,BufferGeometry} from 'three';

const dimension=n=>Number.isSafeInteger(n)&&n>=2;
function indices(columns,rows,step,out,at){
  for(let row=0;row<rows-1;row+=step)for(let i=0;i<columns-1;i++){
    const a=row*columns+i,b=a+step*columns;
    out[at++]=a;out[at++]=b;out[at++]=a+1;
    out[at++]=a+1;out[at++]=b;out[at++]=b+1
  }
}

// Write a bent or banked surface directly into its final typed arrays.
// Adjacent chunks can call the same writer for their common boundary row.
export function stripGeometry(columns,rows,write,attributes={}){
  if(!dimension(columns)||!dimension(rows)||columns*rows>0xffffffff/6)
    throw RangeError('Expected at least two rows and columns within the index budget');
  if(typeof write!=='function')throw TypeError('Expected a strip vertex writer');
  const count=columns*rows,geometry=new BufferGeometry(),data=Object.create(null);
  const add=(name,size)=>{
    data[name]=new Float32Array(count*size);
    geometry.setAttribute(name,new BufferAttribute(data[name],size))
  };
  add('position',3);add('uv',2);
  for(const [name,n] of Object.entries(attributes)){
    if(!/^[a-zA-Z_]\w*$/.test(name)||name in data||name in Object.prototype||
      !Number.isInteger(n)||n<1||n>4||(name==='normal'&&n!==3))
      throw RangeError('Invalid strip attribute '+name);
    add(name,n)
  }
  for(let row=0,k=0;row<rows;row++)for(let i=0;i<columns;i++)write(i,row,k++,data);
  const Index=count>65535?Uint32Array:Uint16Array;
  const index=new Index((columns-1)*(rows-1)*6);
  indices(columns,rows,1,index,0);
  geometry.setIndex(new BufferAttribute(index,1));
  if(!data.normal)geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry
}

// With uniformly spaced Z rows, XY offsets suffice. For a winding or banked
// strip with varying Z, keep all three components of the displacement.
export function stripLod(geometry,columns,step,components=2){
  const pos=geometry?.attributes?.position,rows=pos?.count/columns;
  if(!dimension(columns)||!dimension(rows)||!dimension(step)||(rows-1)%step||
    pos.itemSize!==3||!pos.isBufferAttribute||geometry.index?.count!==(columns-1)*(rows-1)*6||
    geometry.attributes.saltStripOffset||(components!==2&&components!==3))
    throw RangeError('Expected an indexed strip with a whole number of spans');
  const src=pos.array,offsets=new Float32Array(pos.count*components),detail=geometry.index.array;
  const both=new detail.constructor(detail.length+detail.length/step);
  both.set(detail);indices(columns,rows,step,both,detail.length);
  for(let row=0;row<rows-1;row+=step)for(let i=0;i<columns;i++){
    const a=row*columns+i,b=a+step*columns;
    for(let d=1;d<step;d++)for(let axis=0;axis<components;axis++){
      const k=a+d*columns,u=src[a*3+axis],v=src[b*3+axis];
      offsets[k*components+axis]=u+(v-u)*(d/step)-src[k*3+axis]
    }
  }
  geometry.setAttribute('saltStripOffset',new BufferAttribute(offsets,components));
  geometry.setIndex(new BufferAttribute(both,1));
  const fine=detail.length,coarse=both.length-fine;
  geometry.setDrawRange(0,fine);
  return far=>geometry.setDrawRange(far?fine:0,far?coarse:fine)
}

// The coordinate can be a world axis, arclength or simulation progress.
export class StripVisibility{
  constructor(period=0){
    if(!Number.isFinite(period)||period<0)throw RangeError('Expected a finite nonnegative period');
    this.period=period;this._entries=[]
  }
  add(object,start,end,range){
    if(typeof object?.visible!=='boolean')throw TypeError('Expected a visible object');
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||!Number.isFinite(range)||range<0)
      throw RangeError('Expected ordered strip bounds and a nonnegative range');
    this._entries.push({object,center:start+(end-start)*.5,limit:range+(end-start)*.5});
    this._last=undefined;return this
  }
  remove(object){
    const entries=this._entries,n=entries.length;
    for(let i=n-1;i>=0;i--)if(entries[i].object===object)entries.splice(i,1);
    return n-entries.length
  }
  update(position,force=false){
    if(!Number.isFinite(position))throw RangeError('Expected a finite strip coordinate');
    if(this._last===position&&!force)return 0;
    this._last=position;
    let changes=0;
    for(const {object,center,limit} of this._entries){
      let d=Math.abs(position-center);
      if(this.period){d%=this.period;d=Math.min(d,this.period-d)}
      const show=d<limit&&!(object.isInstancedMesh&&object.count===0);
      if(object.visible!==show){object.visible=show;changes++}
    }
    return changes
  }
  clear(){this._entries.length=0;this._last=undefined}
}

// Evaluate footprint widths before any fragment-varying material branches.
export const stripLineGLSL=`
float saltStripLine(float d,float halfWidth,float aa){
  float lo=halfWidth-aa,hi=halfWidth+aa;
  return hi>lo?1.-smoothstep(lo,hi,abs(d)):step(abs(d),halfWidth);
}
`;

// Correlated GGX visibility with the normal footprint widening the lobe.
export const stripSpecularGLSL=`
highp float saltStripSpecular(highp float nv,highp float nl,highp float nh,highp float lh,
    highp float alpha,highp float f0,highp vec3 dn){
  highp float a2=alpha*alpha+min(.035,.26*dot(dn,dn));
  highp float k=(1.-nh*nh)+nh*nh*a2;
  highp float D=.3183099*a2/(k*k+.000001);
  highp float G=.5/max(.003,mix(2.*nv*nl,nv+nl,alpha));
  highp float x=1.-lh,q=x*x;
  highp float F=f0+(1.-f0)*(q*q*x);
  return D*G*F;
}
`;
