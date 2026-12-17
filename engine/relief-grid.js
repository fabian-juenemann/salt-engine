import {BufferAttribute,BufferGeometry,DataTexture,LinearFilter,Mesh,RGBAFormat,UnsignedByteType} from 'three';
import {terrainAxis,gridBilerp} from './terrain-grid.js';

// A generated inverse keeps GLSL, physics samples and the actual vertices in
// agreement. Distances are measured from the centre of a square world.
const scalar=x=>Number.isInteger(x)&&Math.abs(x)<1e16?String(x)+'.0':String(x);
export function reliefGrid(bands,{base=-256,step=.0625}={}){
  if(!Array.isArray(bands)||bands.length<1||bands.length>32||
    !Number.isFinite(base)||!Number.isFinite(step)||step<=0)throw RangeError('Invalid relief grid');
  let half=0,extent=0;
  const edges=[0],counts=[],parts=[];
  for(const band of bands){
    const [n,d]=band;
    if(!Number.isInteger(n)||n<1||!Number.isFinite(d)||d<=0||half+n>2047||
      extent+n*d>1e9||extent+n*d===extent)throw RangeError('Invalid relief band');
    parts.push('clamp((d-'+scalar(extent)+')*'+scalar(1/d)+',0.,'+scalar(n)+')');
    extent+=n*d;half+=n;
    edges.push(extent);counts.push(n)
  }
  const right=terrainAxis(edges,counts);
  const cells=2*half,stride=cells+1,axis=new Float64Array(stride);
  for(let i=0;i<=half;i++){axis[half-i]=-right[i];axis[half+i]=right[i]}
  function index(x){
    const d=Math.min(Math.abs(x),extent);
    let offset=0;
    for(let i=0;i<counts.length;i++){
      const n=counts[i];
      if(d<=edges[i+1]){
        const v=offset+(d-edges[i])/(edges[i+1]-edges[i])*n;
        return x<0?half-v:half+v
      }
      offset+=n
    }
    return NaN
  }
  const header='\nuniform sampler2D lRelief;\n'+
    'vec2 landUV(vec2 p){vec2 d=abs(p);vec2 k='+parts.join('+')+';return .5+sign(p)*k*'+scalar(1/stride)+';}\n'+
    'float landHeight(vec2 p){return dot(textureLod(lRelief,landUV(p),0.).rg,vec2('+
      scalar(256*255*step)+','+scalar(255*step)+'))+('+scalar(base)+');}\n';
  function sample(heights,outside){
    if(heights?.length!==stride*stride)throw RangeError('Height count does not match grid');
    return (x,z)=>outside!==undefined&&(Math.abs(x)>extent||Math.abs(z)>extent)?
      outside:gridBilerp(heights,index(x),index(z),stride)
  }
  return {axis,cells,stride,extent,index,sample,header,base,step}
}

function shape({axis,heights}){
  const n=axis?.length;
  if(!n||n<3||n>4095||heights?.length!==n*n)throw RangeError('Invalid square relief field');
  for(let i=0;i<n;i++)if(!Number.isFinite(axis[i])||i&&axis[i-1]>=axis[i])throw RangeError('Invalid relief axis');
  return n
}
// Two high/low bytes linearly reconstruct the height. Put the terrain
// normal in BA to retain fine shading across simplified mountain faces.
export function terrainReliefMap(model){
  const {axis,heights,base=-256,step=.0625}=model,stride=shape(model),cells=stride-1;
  if(!Number.isFinite(base)||!Number.isFinite(step)||step<=0)throw RangeError('Invalid height encoding');
  const data=new Uint8Array(4*heights.length);
  for(let z=0,k=0;z<stride;z++)for(let x=0;x<stride;x++,k++){
    const v=Math.round((heights[k]-base)/step);
    if(!(v>=0&&v<=65535))throw RangeError('Height outside packed relief range');
    const dx=x&&x<cells?(heights[k-1]-heights[k+1])/(axis[x+1]-axis[x-1]):0;
    const dz=z&&z<cells?(heights[k-stride]-heights[k+stride])/(axis[z+1]-axis[z-1]):0;
    const length=127/Math.sqrt(1+dx*dx+dz*dz);
    data[4*k]=v>>8;data[4*k+1]=v&255;
    data[4*k+2]=Math.round(128+dx*length);data[4*k+3]=Math.round(128+dz*length)
  }
  const map=new DataTexture(data,stride,stride,RGBAFormat,UnsignedByteType);
  map.name='Packed relief and surface normal';
  map.minFilter=map.magFilter=LinearFilter;map.needsUpdate=true;
  return map
}

// Binary triangle subdivision using shared edge decisions. Work from the
// finest diamonds to the coarsest so a tiny inlet never creates a T-junction
// at a chunk border. Each coarser triangle contains exactly two child edges.
function decisions({axis,heights:h},quality,water,block){
  const stride=axis.length,cells=stride-1;
  const split=new Uint8Array(h.length);
  function needed(x,z,i,d){
    const y=h[i]-water,a=h[i-d]-water,b=h[i+d]-water;
    if(y<0&&a<0&&b<0)return 0;
    const range=Math.max(Math.abs(axis[x]),Math.abs(axis[z]));
    if(range<2600&&Math.min(a,b,y)<.7&&Math.max(a,b,y)>-.7)return 1;
    const error=(.5+range*.0015+Math.max(0,range-2500)*.0035)*quality;
    const shore=.18+Math.min(.82,.14*Math.min(Math.abs(y),Math.abs(a),Math.abs(b)));
    return Math.abs(y-.5*(a+b))>error*shore||y>=0&&(a<0&&b<0)||y<0&&a>=0&&b>=0?1:0
  }
  for(let s=1;s<block;s*=2){
    const delta=s*stride,hx=(s*stride+s)/2,hz=(s*stride-s)/2;
    for(let z=0;z<=cells;z+=s){
      const offset=z&s?0:s,d=offset?s:delta;
      for(let x=offset;x<=cells;x+=2*s){
        const i=z*stride+x;
        // Suppress the neighbour on a missing side. Linear offsets alone
        // would otherwise wrap an outer vertical edge into the next row.
        const child=s>1&&((x&&z&&split[i-hx])||(x<cells&&z<cells&&split[i+hx])||
          (x<cells&&z&&split[i-hz])||(x&&z<cells&&split[i+hz]));
        split[i]=child||needed(x,z,i,d)
      }
    }
    for(let z=s;z<cells;z+=2*s)for(let x=s;x<cells;x+=2*s){
      const i=z*stride+x,d=(x^z)&(s*2)?delta-s:delta+s;
      split[i]=split[i-s]||split[i+s]||split[i-delta]||split[i+delta]||
        (s>=8&&h[i]>=water?1:needed(x,z,i,d))
    }
  }
  return split
}
export function reliefMeshes(model,material,{water=0,error=1,block=32,bins}={}){
  const {axis,heights:h}=model,stride=shape(model),cells=stride-1;
  if(!Number.isInteger(block)||block<2||block>128||block&(block-1)||cells%block||
    !Number.isFinite(water)||!Number.isFinite(error)||error<=0)throw RangeError('Invalid relief subdivision');
  if(!bins){
    const max=Math.floor(254/block)*block;
    bins=[0];
    for(let k=max;k<cells;k+=max)bins.push(k);
    bins.push(cells)
  }
  if(bins[0]!==0||bins[bins.length-1]!==cells||bins.length>256)throw RangeError('Invalid relief boundaries');
  let max=0;
  for(let i=1;i<bins.length;i++){
    const n=bins[i]-bins[i-1];
    if(!Number.isInteger(bins[i])||bins[i]%block||n<block||n>254)throw RangeError('Invalid relief bin');
    max=Math.max(max,n)
  }
  const split=decisions(model,error,water,block),meshes=[],levels=2*Math.log2(block);
  const scratch=new Float32Array((max+1)**2*3),indices=new Uint16Array(max*max*6);
  const used=new Uint32Array(h.length);
  let group=0,n=0,m=0;
  function vertex(i){
    const key=used[i];
    if(key>=group)return key-group;
    used[i]=group+n;
    scratch[3*n]=axis[i%stride];scratch[3*n+1]=h[i];scratch[3*n+2]=axis[Math.floor(i/stride)];
    return n++
  }
  function visit(a,b,c,level){
    const mid=(a+b)>>1;
    if(level&&split[mid]){
      visit(c,a,mid,level-1);visit(b,c,mid,level-1)
    }else if(h[a]>=water||h[b]>=water||h[c]>=water){
      indices[m++]=vertex(a);indices[m++]=vertex(b);indices[m++]=vertex(c)
    }
  }
  for(let j=1;j<bins.length;j++)for(let i=1;i<bins.length;i++){
    group+=65536;n=0;m=0;
    for(let z=bins[j-1];z<bins[j];z+=block)for(let x=bins[i-1];x<bins[i];x+=block){
      const a=z*stride+x,b=a+block,c=a+block*stride,d=c+block;
      if((x^z)&block){visit(b,c,d,levels);visit(c,b,a,levels)}
      else{visit(a,d,b,levels);visit(d,a,c,levels)}
    }
    if(!m)continue;
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(scratch.slice(0,3*n),3));
    g.setIndex(new BufferAttribute(indices.slice(0,m),1));g.computeBoundingBox();g.computeBoundingSphere();
    const mesh=new Mesh(g,material);mesh.name='Relief '+i+'/'+j;meshes.push(mesh)
  }
  return meshes
}

// Cap the underwater slope from both directions without eroding the real
// beach. Preserve high cliffs. The same gently smoothed field feeds physics,
// terrain geometry, foam and shallow-water absorption.
export function shapeShoals(model,{level=0,slope=.127,width=3,blend=.78}={}){
  const stride=shape(model),cells=stride-1,{axis,heights:a}=model;
  if(![level,slope,width,blend].every(Number.isFinite)||slope<0||width<=0||blend<0||blend>1)
    throw RangeError('Invalid shoal options');
  for(let step=1;step>=-1;step-=2){
    for(let j=step<0?cells-1:1;j>0&&j<cells;j+=step){
      const vz=Math.abs(axis[j]-axis[j-step])*slope;
      for(let i=step<0?cells-1:1;i>0&&i<cells;i+=step){
        const k=j*stride+i;
        if(a[k]>=level)continue;
        const vx=Math.abs(axis[i]-axis[i-step])*slope;
        a[k]=Math.max(a[k],Math.min(a[k-step],level)-vx,Math.min(a[k-stride*step],level)-vz,
          Math.min(a[k-step*(stride+1)],level)-.72*(vx+vz))
      }
    }
  }
  if(!blend)return;
  const coast=a.slice();
  for(let j=1;j<cells;j++)for(let i=1,k=j*stride+1;i<cells;i++,k++){
    const y=coast[k],t=Math.abs(y-level)/width;
    if(t>=1)continue;
    const mean=.25*(coast[k-1]+coast[k+1]+coast[k-stride]+coast[k+stride]);
    const correction=Math.max(-.94,Math.min(.94,mean-y));
    a[k]=y+correction*blend*(1-t*t*(3-2*t))
  }
}
