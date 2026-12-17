import {BufferAttribute,BufferGeometry,Color} from 'three';

function checkStream(attribute,size,count){
  if(!(attribute?.array instanceof Float32Array)||attribute.itemSize!==size||attribute.isInterleavedBufferAttribute||
     attribute.count!==count||attribute.normalized||attribute.isInstancedBufferAttribute)
    throw TypeError('Expected matching non-interleaved Float32 surface attributes')
}

// Specialised fixed-layout merge for opaque, pre-transformed rigid parts.
// Write straight into the final index and finish buffers. Equal depths keep
// the input order, so the caller can favour the most common viewing angle.
export function mergeSurfaceParts(parts,{dispose=false}={}){
  if(!Array.isArray(parts)||!parts.length)throw RangeError('Expected at least one surface part');
  let vertices=0,indices=0,uvs=false;
  for(const {geometry:g,finish=0,front=0} of parts){
    const a=g?.attributes,n=a?.position?.count,idx=g?.index;
    if(!g?.isBufferGeometry||!Number.isInteger(n)||n<1||!idx?.count||idx.count%3||
       idx.itemSize!==1||idx.normalized||idx.isInterleavedBufferAttribute||!(idx.array instanceof Uint16Array||
       idx.array instanceof Uint32Array||idx.array instanceof Uint8Array)||
       g.drawRange.start!==0||g.drawRange.count<idx.count||Object.keys(g.morphAttributes).length||
       Object.keys(a).some(key=>key!=='position'&&key!=='normal'&&key!=='uv'))
      throw TypeError('Expected complete indexed triangle geometry with position, normal and optional uv');
    checkStream(a.position,3,n);checkStream(a.normal,3,n);
    if(a.uv){checkStream(a.uv,2,n);uvs=true}
    if(!Number.isFinite(front))throw RangeError('Expected finite front order');
    if(finish instanceof Uint8Array?finish.length!==n:!Number.isInteger(finish)||finish<0||finish>255)
      throw RangeError('Expected a byte finish or one byte per vertex');
    vertices+=n;indices+=idx.count
  }
  const position=new Float32Array(vertices*3),normal=new Float32Array(vertices*3);
  const uv=uvs?new Float32Array(vertices*2):null,labels=new Uint8Array(vertices);
  const index=vertices<65536?new Uint16Array(indices):new Uint32Array(indices);
  const sorted=parts.slice().sort((a,b)=>(b.front??0)-(a.front??0));
  let base=0,at=0;
  for(const {geometry:g,finish=0} of sorted){
    const a=g.attributes,n=a.position.count,source=g.index.array;
    position.set(a.position.array,3*base);normal.set(a.normal.array,3*base);
    if(a.uv)uv.set(a.uv.array,2*base);
    if(typeof finish==='number')labels.fill(finish,base,base+n);
    else labels.set(finish,base);
    for(let i=0;i<source.length;i++){
      if(source[i]>=n)throw RangeError('Surface index exceeds its part');
      index[at++]=base+source[i]
    }
    base+=n
  }
  const out=new BufferGeometry();
  out.setAttribute('position',new BufferAttribute(position,3));
  out.setAttribute('normal',new BufferAttribute(normal,3));
  if(uv)out.setAttribute('uv',new BufferAttribute(uv,2));
  out.setAttribute('finish',new BufferAttribute(labels,1));
  out.setIndex(new BufferAttribute(index,1));
  out.computeBoundingSphere();
  if(dispose)for(const geometry of new Set(parts.map(p=>p.geometry)))geometry.dispose();
  return out
}

// Bake a view-independent proxy once on a private geometry. Commit only
// after every vertex has a finite colour, keeping the input intact on error.
export function bakeVertexColor(geometry,paint){
  const n=geometry?.attributes?.normal,count=geometry?.attributes?.position?.count;
  if(!geometry?.isBufferGeometry||!count||typeof paint!=='function')
    throw TypeError('Expected a surface geometry and a vertex painter');
  checkStream(n,3,count);
  const color=new Color(),rgb=new Float32Array(3*count);
  for(let i=0;i<count;i++){
    color.r=color.g=color.b=NaN;
    paint(color,n.getX(i),n.getY(i),n.getZ(i),i);
    const k=3*i;
    rgb[k]=color.r;rgb[k+1]=color.g;rgb[k+2]=color.b;
    if(!Number.isFinite(rgb[k]+rgb[k+1]+rgb[k+2]))throw RangeError('Expected finite vertex RGB')
  }
  geometry.setAttribute('color',new BufferAttribute(rgb,3));
  geometry.deleteAttribute('normal');geometry.deleteAttribute('uv');
  return geometry
}

// Evaluate gradients while neighbouring fragments still agree on control
// flow. Skip texture reads for projections with negligible weight.
export const triplanarGLSL=`
vec3 saltTriplanar(sampler2D imageMap,vec3 p,vec3 n,float density){
  vec3 w=n*n;
  w=w*w;
  w/=max(.001,w.x+w.y+w.z);
  vec3 dx=dFdx(p)*density,dy=dFdy(p)*density;
  vec3 c=vec3(0.);
  if(w.x>.001)c+=textureGrad(imageMap,p.zy*density,dx.zy,dy.zy).rgb*w.x;
  if(w.y>.001)c+=textureGrad(imageMap,p.xz*density,dx.xz,dy.xz).rgb*w.y;
  if(w.z>.001)c+=textureGrad(imageMap,p.xy*density,dx.xy,dy.xy).rgb*w.z;
  return c;
}
`;
