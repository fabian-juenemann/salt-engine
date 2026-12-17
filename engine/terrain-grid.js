import {Box3,BufferAttribute,BufferGeometry,Frustum,Matrix4,Vector3} from 'three';
import {clamp,lerp} from './math.js';

function axis(values){
  if(!(values?.length>=2&&Number.isFinite(values[0])))throw RangeError('Expected at least two terrain coordinates');
  for(let i=1;i<values.length;i++)if(!(Number.isFinite(values[i])&&values[i]>values[i-1]))
    throw RangeError('Terrain axes must increase strictly')
}
export function terrainAxis(edges,steps,density=1){
  axis(edges);
  if(steps?.length!==edges.length-1||!Number.isFinite(density)||density<=0)
    throw RangeError('Expected a positive density and one segment count per interval');
  const a=[];
  for(let i=0;i<steps.length;i++){
    const n=Math.max(1,Math.round(steps[i]*density));
    if(!Number.isSafeInteger(steps[i])||steps[i]<=0||!Number.isSafeInteger(n)||n+a.length>=4294967295)
      throw RangeError('Invalid terrain segment count');
    for(let j=0;j<n;j++)a.push(lerp(edges[i],edges[i+1],j/n))
  }
  a.push(edges[edges.length-1]);return a
}
function cell(a,x){
  let lo=0,hi=a.length-1;
  while(hi-lo>1){
    const i=lo+Math.floor((hi-lo)/2);
    if(a[i]<=x)lo=i;else hi=i
  }
  return lo
}
export function terrainIndex(a,x){
  const i=cell(a,x);
  return i+clamp((x-a[i])/(a[i+1]-a[i]))
}

// Scalar row-major samples. Respect the final row/column without reading
// the following cell. Preserve the same arithmetic as a nested linear mix.
export function gridBilerp(a,x,y,w){
  const i=Math.floor(x),j=Math.floor(y),k=i+j*w;
  if(i<0||j<0||x>w-1||k-i+w>a.length||k-i+w===a.length&&y>j)return NaN;
  const r=x-i,s=y-j,u=i<w-1?lerp(a[k],a[k+1],r):a[k];
  if(!s)return u;
  const v=i<w-1?lerp(a[k+w],a[k+w+1],r):a[k+w];
  return lerp(u,v,s)
}

export function terrainGrid(xs,zs,height,{uv=true,normals=true}={}){
  axis(xs);axis(zs);
  const w=xs.length,h=zs.length,n=w*h,get=typeof height==='function';
  if(!get&&height?.length!==n)throw RangeError('Expected a height function or one height per vertex');
  const position=new Float32Array(n*3),coords=uv?new Float32Array(n*2):null;
  const idx=new (n>65535?Uint32Array:Uint16Array)((w-1)*(h-1)*6);
  for(let row=0,i=0,t=0;row<h;row++)for(let col=0;col<w;col++,i++){
    const x=xs[col],z=zs[row],y=get?height(x,z):height[i];
    if(!Number.isFinite(y))throw RangeError('Expected finite terrain elevations');
    position[i*3]=x;position[i*3+1]=y;position[i*3+2]=z;
    if(coords){coords[i*2]=x;coords[i*2+1]=z}
    if(col<w-1&&row<h-1){
      idx[t++]=i;idx[t++]=i+w;idx[t++]=i+1;
      idx[t++]=i+1;idx[t++]=i+w;idx[t++]=i+w+1
    }
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(position,3));
  if(coords)g.setAttribute('uv',new BufferAttribute(coords,2));
  g.setIndex(new BufferAttribute(idx,1));
  if(normals)g.computeVertexNormals();
  return g
}

// Interpolate the actual two triangles. Keep the vertex lattice available
// for collision queries even where the scene omits fully submerged faces.
export function terrainSample(xs,zs,geometry,{outside=-Infinity,shade,vertical=.57,floor=58}={}){
  axis(xs);axis(zs);
  const w=xs.length,p=geometry.attributes.position;
  if(p?.count!==w*zs.length||p.itemSize!==3)throw RangeError('Terrain and axes disagree');
  const sample=(x,z)=>{
    if(x<xs[0]||x>xs[w-1]||z<zs[0]||z>zs[zs.length-1])return outside;
    const i=cell(xs,x),j=cell(zs,z),k=j*w+i;
    const u=clamp((x-xs[i])/(xs[i+1]-xs[i])),v=clamp((z-zs[j])/(zs[j+1]-zs[j]));
    const b=p.getY(k+1),c=p.getY(k+w);
    return u+v<=1?p.getY(k)*(1-u-v)+b*u+c*v:
      p.getY(k+w+1)*(u+v-1)+b*(1-v)+c*(1-u)
  };
  if(!shade)return sample;
  if(typeof shade!=='string'||!/^[a-zA-Z_]\w*$/.test(shade)||geometry.hasAttribute(shade)||
      !Number.isFinite(vertical)||vertical<0||!Number.isInteger(floor)||floor<0||floor>255)
    throw RangeError('Expected a new shade attribute, vertical weight and byte floor');
  const data=new Uint8Array(p.count).fill(255),attr=new BufferAttribute(data,1,true);
  geometry.setAttribute(shade,attr);
  sample.shade=(x,y,z,radius,power=.82)=>{
    if(!Number.isFinite(x+y+z+radius+power)||radius<=0||power<0||power>1)
      throw RangeError('Invalid terrain shade imprint');
    if(x+radius<xs[0]||x-radius>xs[w-1]||z+radius<zs[0]||z-radius>zs[zs.length-1])return;
    const i0=cell(xs,x-radius),i1=cell(xs,x+radius)+1,j0=cell(zs,z-radius),j1=cell(zs,z+radius)+1;
    const inverse=1/(radius*radius);
    let changed=false;
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const index=j*w+i;
      const d=((xs[i]-x)**2+(zs[j]-z)**2+vertical*(p.getY(index)-y)**2)*inverse;
      if(d<1){
        const old=data[index];
        data[index]=Math.max(floor,old*(1-power*(1-d)**2));
        if(data[index]!==old)changed=true
      }
    }
    if(changed)attr.needsUpdate=true
  };
  return sample
}

function indexed(g){
  if(!g.index||g.index.itemSize!==1||g.index.count%3||g.attributes.position?.itemSize!==3)
    throw TypeError('Expected indexed triangles with XYZ positions')
}
export function trimSubmerged(g,level,bounds){
  indexed(g);
  if(g.groups.length||g.drawRange.start!==0||g.drawRange.count<g.index.count)
    throw RangeError('Trim the complete terrain before setting groups or a draw range');
  const [x0,z0,x1,z1]=bounds;
  if(!Number.isFinite(level)||!(x0<x1&&z0<z1))throw RangeError('Invalid water rectangle or level');
  const p=g.attributes.position,index=g.index.array,wet=new Uint8Array(p.count);
  for(let i=0;i<p.count;i++)wet[i]=+(p.getY(i)<level&&p.getX(i)>x0&&p.getX(i)<x1&&p.getZ(i)>z0&&p.getZ(i)<z1);
  let live=0;
  for(let i=0;i<index.length;i+=3)if(!(wet[index[i]]&&wet[index[i+1]]&&wet[index[i+2]]))live+=3;
  if(live===index.length)return g;
  const kept=new index.constructor(live);
  for(let i=0,k=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2];
    if(wet[a]&&wet[b]&&wet[c])continue;
    kept[k++]=a;kept[k++]=b;kept[k++]=c
  }
  g.setIndex(new BufferAttribute(kept,1));
  return g
}

// A group of rows gets several boxes along X. Each box includes every
// vertex of every assigned triangle. Keep one contiguous, unchanged index
// interval, even across holes and after removing submerged triangles.
export function terrainSpan(grid,width,{rows=10,columns=8,down=0,up=0,padding=2}={}){
  indexed(grid);
  const position=grid.attributes.position,index=grid.index.array;
  if(![width,rows,columns].every(v=>Number.isSafeInteger(v)&&v>0)||position.count%width||
     ![down,up,padding].every(v=>Number.isFinite(v)&&v>=0))throw RangeError('Invalid terrain span');
  const blocks=[],buckets=[],span=Math.ceil(width/columns),step=rows*width,point=new Vector3();
  let band=-1,start=0;
  function flush(end){
    if(end===start)return;
    const boxes=buckets.filter(Boolean);
    for(const box of boxes){box.min.y-=down;box.max.y+=up}
    blocks.push({start,end,boxes});buckets.length=0;start=end
  }
  for(let i=0;i<index.length;i+=3){
    const first=index[i],id=Math.floor(first/step),col=Math.floor((first%width)/span);
    if(id!==band){flush(i);band=id}
    const box=buckets[col]??(buckets[col]=new Box3());
    for(let j=0;j<3;j++)box.expandByPoint(point.fromBufferAttribute(position,index[i+j]))
  }
  flush(index.length);
  const clip=new Frustum(),vp=new Matrix4(),last=new Matrix4(),inView=box=>clip.intersectsBox(box);
  let ready=false;
  function update(camera,size,model){
    if(!(size.x>0&&size.y>0))throw RangeError('Expected drawing-buffer dimensions');
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if(model)vp.multiply(model);
    const sx=size.x/(size.x+2*padding),sy=size.y/(size.y+2*padding),e=vp.elements;
    for(let i=0;i<16;i+=4){e[i]*=sx;e[i+1]*=sy}
    if(ready&&vp.equals(last))return;
    ready=true;last.copy(vp);
    clip.setFromProjectionMatrix(vp);
    let from=0,to=blocks.length-1;
    while(from<=to&&!blocks[from].boxes.some(inView))from++;
    while(to>from&&!blocks[to].boxes.some(inView))to--;
    if(to<from)grid.setDrawRange(0,0);
    else grid.setDrawRange(blocks[from].start,blocks[to].end-blocks[from].start)
  }
  update.reset=function(){grid.setDrawRange(0,index.length)};
  return update
}
