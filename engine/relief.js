import {BufferAttribute} from 'three';

// Pack a broad normal and a signed one-ring bend into four normalized bytes.
// Work in welded object space, then duplicate the results at UV seams.
export function surfaceRelief(geometry,{passes=3,blend=.62,gain=4,remap}={}){
  const pos=geometry?.getAttribute?.('position'),normal=geometry?.getAttribute?.('normal');
  const index=geometry?.index,n=pos?.count;
  if(!Number.isSafeInteger(n)||n<1||pos.itemSize!==3||normal?.itemSize!==3||normal.count!==n||
    index?.itemSize!==1||index.normalized||!index.count||index.count%3!==0||index.count!==index.array?.length)
    throw TypeError('Expected indexed triangles, positions and matching vertex normals');
  if(!Number.isInteger(passes)||passes<0||passes>8||!Number.isFinite(blend)||blend<0||blend>1||
    !Number.isFinite(gain)||gain<0||gain>32)
    throw RangeError('Invalid relief filter settings');
  if(remap!==undefined&&(!(remap instanceof Uint32Array||remap instanceof Uint16Array)||!remap.length))
    throw TypeError('Expected a non-empty unsigned vertex remap');
  const size=remap?.length??n;
  const src=new Float32Array(3*n),p=new Float32Array(3*n);
  const sum=new Float32Array(3*n),lengths=new Float32Array(n),degree=new Uint32Array(n);
  const curve=new Uint8Array(n),bytes=new Uint8Array(size*4);
  for(let i=0,k=0;i<n;i++,k+=3){
    p[k]=pos.getX(i);p[k+1]=pos.getY(i);p[k+2]=pos.getZ(i);
    const x=normal.getX(i),y=normal.getY(i),z=normal.getZ(i),len=Math.sqrt(x*x+y*y+z*z);
    if(!Number.isFinite(len+p[k]+p[k+1]+p[k+2]))throw RangeError('Non-finite relief input');
    if(len){src[k]=x/len;src[k+1]=y/len;src[k+2]=z/len}
    else src[k+1]=1
  }
  const corner=index.array;
  if(!(corner instanceof Uint32Array||corner instanceof Uint16Array||corner instanceof Uint8Array))
    throw TypeError('Expected unsigned indices');
  // Scale by total edge length to make curvature contrast independent of units.
  for(let i=0;i<corner.length;i++){
    const a=corner[i],b=corner[i%3===2?i-2:i+1];
    if(a>=n||b>=n)throw RangeError('Index outside relief mesh');
    const j=a*3,k=b*3;
    const x=p[k]-p[j],y=p[k+1]-p[j+1],z=p[k+2]-p[j+2];
    const d=Math.sqrt(x*x+y*y+z*z);
    lengths[a]+=d;lengths[b]+=d;degree[a]++;degree[b]++;
    sum[j]+=x;sum[j+1]+=y;sum[j+2]+=z;
    sum[k]-=x;sum[k+1]-=y;sum[k+2]-=z
  }
  for(let i=0,j=0;i<n;i++,j+=3){
    const lift=sum[j]*src[j]+sum[j+1]*src[j+1]+sum[j+2]*src[j+2];
    const bend=lengths[i]?gain*lift/lengths[i]:0;
    curve[i]=Math.round(128-127*Math.max(-1,Math.min(1,bend)))
  }
  // Diffusion across actual edges does not cross a nearby disconnected layer.
  // Positions are no longer needed, so recycle this buffer for the next pass.
  let current=src,next=p;
  for(let pass=0;pass<passes&&blend>0;pass++){
    sum.fill(0);
    for(let i=0;i<corner.length;i++){
      const j=3*corner[i],k=3*corner[i%3===2?i-2:i+1];
      sum[j]+=current[k];sum[j+1]+=current[k+1];sum[j+2]+=current[k+2];
      sum[k]+=current[j];sum[k+1]+=current[j+1];sum[k+2]+=current[j+2]
    }
    for(let i=0,j=0;i<n;i++,j+=3){
      const f=degree[i]?blend/degree[i]:0;
      const x=current[j]*(1-blend)+sum[j]*f;
      const y=current[j+1]*(1-blend)+sum[j+1]*f;
      const z=current[j+2]*(1-blend)+sum[j+2]*f;
      const len=Math.sqrt(x*x+y*y+z*z);
      if(len>1e-8){next[j]=x/len;next[j+1]=y/len;next[j+2]=z/len}
      else {next[j]=current[j];next[j+1]=current[j+1];next[j+2]=current[j+2]}
    }
    const a=current;current=next;next=a
  }
  for(let i=0;i<size;i++){
    const j=remap?remap[i]:i;
    if(j>=n)throw RangeError('Remap outside relief mesh');
    const k=j*3,t=i*4;
    bytes[t]=Math.round(127.5+127.5*current[k]);
    bytes[t+1]=Math.round(127.5+127.5*current[k+1]);
    bytes[t+2]=Math.round(127.5+127.5*current[k+2]);
    bytes[t+3]=curve[j]
  }
  return new BufferAttribute(bytes,4,true)
}
