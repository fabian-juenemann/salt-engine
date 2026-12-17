import {BufferAttribute,BufferGeometry,DynamicDrawUsage,Mesh,Sphere,Vector3} from 'three';
import {snowGLSL} from './snow-shade.js';
import {iceGLSL} from './ice-shade.js';

// Normals carry the change in height. Local curvature darkens compressed edges.
// Depth and compaction travel in normalized integers. No offscreen brush passes.
const vHeader=`
attribute vec4 saltWinter;
varying vec4 vWinter;
`;
const vCode=`
vWinter=saltWinter;
texcoord=pos.xz;
`;
const fHeader='varying vec4 vWinter;\n'+iceGLSL+snowGLSL;
const coat=`
float winterPx=max(length(dFdx(P)),length(dFdy(P)));
float powder=smoothstep(.001,.036,vWinter.x*4.);
float frostDepth=vWinter.y*4.;
if(powder<.999 && frostDepth>.0001)saltIce(base,rough,P,V,frostDepth,winterPx);
if(powder>.001)saltSnowLayer(base,rough,N,P,V,powder,vWinter.z,winterPx);
ao*=1.-.48*vWinter.w;
`;
const shade=`
if(powder>.001){
  color+=saltSnowScatter(N,V,saltSun,powder,vWinter.z,P,winterPx)*saltEnergy*shadow*ao;
}
`;
const unit=v=>Math.min(65535,Math.round(Math.max(0,v)*65535));
const attr=(values,count,normalized=false)=>new BufferAttribute(values,count,normalized).setUsage(DynamicDrawUsage).onUpload(clearRanges);
function clearRanges(){this.clearUpdateRanges()}
const elevation=(b,i)=>b.bed[i]+b.ice[i]+b.snow[i];
function flag(buffer,first,count){
  const ranges=buffer.updateRanges;
  let start=first*buffer.itemSize,end=start+count*buffer.itemSize;
  // Fold overlapping rows before the first visible frame. A hidden patch
  // receiving the same stroke repeatedly should retain only one set of rows.
  for(let i=ranges.length-1;i>=0;i--){
    const r=ranges[i],hi=r.start+r.count;
    if(start>=r.start&&end<=hi)return;
    if(end<r.start||start>hi)continue;
    start=Math.min(start,r.start);end=Math.max(end,hi);
    ranges[i]=ranges[ranges.length-1];ranges.pop()
  }
  if(ranges.length>=32){
    for(const r of ranges){start=Math.min(start,r.start);end=Math.max(end,r.start+r.count)}
    buffer.clearUpdateRanges()
  }
  buffer.addUpdateRange(start,end-start)
}
export class SnowCover {
  constructor(bed,light,{surface={},skirt=0}={}){
    if(!bed?.snow||!light?.surface||!Number.isFinite(skirt)||skirt<0)throw TypeError('Expected snow bed, lighting and nonnegative skirt');
    this.bed=bed;this.skirt=skirt;
    const c=bed.cells,n=c+1,top=n*n,extra=skirt?4*c:0,num=top+extra;
    const index=new (num>65535?Uint32Array:Uint16Array)(6*(c*c+extra));
    let k=0;
    for(let z=0;z<c;z++)for(let x=0;x<c;x++){
      const i=z*n+x;
      index[k++]=i;index[k++]=i+n;index[k++]=i+1;
      index[k++]=i+1;index[k++]=i+n;index[k++]=i+n+1
    }
    const edge=this.edge=new Uint32Array(extra);
    for(let i=0;i<extra;i++){
      const j=i%c;
      edge[i]=i<c?j:i<2*c?c+j*n:i<3*c?top-1-j:(c-j)*n;
    }
    for(let i=0;i<extra;i++){
      const next=(i+1)%extra;
      index[k++]=edge[i];index[k++]=edge[next];index[k++]=top+i;
      index[k++]=top+i;index[k++]=edge[next];index[k++]=top+next
    }
    const geometry=this.geometry=new BufferGeometry();
    this.pos=attr(new Float32Array(num*3),3);
    this.norm=attr(new Int16Array(num*3),3,true);
    this.layer=attr(new Uint16Array(num*4),4,true);
    geometry.setAttribute('position',this.pos);
    geometry.setAttribute('normal',this.norm);
    geometry.setAttribute('saltWinter',this.layer);
    geometry.setIndex(new BufferAttribute(index,1));
    this.bytes=index.byteLength+this.pos.array.byteLength+this.norm.array.byteLength+this.layer.array.byteLength;
    this.material=light.surface({name:'Salt / snow and ice',color:0x435063,roughness:.7,...surface,
      vertexHeader:vHeader+(surface.vertexHeader??''),deform:vCode+(surface.deform??''),
      fragmentHeader:fHeader+'\n'+(surface.fragmentHeader??''),coat:coat+(surface.coat??''),shade:shade+(surface.shade??'')});
    this.mesh=new Mesh(geometry,this.material);this.mesh.name='Snow cover';
    geometry.boundingSphere=new Sphere(new Vector3(bed.x,0,bed.z),0);
    this.revision=-1;this.sync()
  }

  // A single visible patch normally consumes the dirty bounds. Other readers
  // with an older revision can still request a complete synchronization.
  sync(force=false){
    if(this.disposed)return 0;
    const b=this.bed,c=b.cells,n=c+1;
    if(!force&&this.revision===b.revision)return 0;
    const dirty=!force&&this.revision>=(b.clearedRevision??0)?b.dirty():null;
    const x0=dirty?Math.max(0,dirty.x0-1):0,z0=dirty?Math.max(0,dirty.z0-1):0;
    const x1=dirty?Math.min(c,dirty.x1+1):c,z1=dirty?Math.min(c,dirty.z1+1):c;
    const p=this.pos.array,norm=this.norm.array,layer=this.layer.array,h=b.step;
    let extent=0;
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const i=z*n+x,y=elevation(b,i),j=i*3;
      const left=x?elevation(b,i-1):y,right=x<c?elevation(b,i+1):y;
      const back=z?elevation(b,i-n):y,front=z<c?elevation(b,i+n):y;
      const nx=(left-right)/(x&&x<c?2*h:h),nz=(back-front)/(z&&z<c?2*h:h);
      const inv=32767/Math.sqrt(1+nx*nx+nz*nz);
      p[j]=b.x-b.size*.5+x*h;p[j+1]=y;p[j+2]=b.z-b.size*.5+z*h;
      norm[j]=Math.round(nx*inv);norm[j+1]=Math.round(inv);norm[j+2]=Math.round(nz*inv);
      layer[4*i]=unit(b.snow[i]*.25);layer[4*i+1]=unit(b.ice[i]*.25);
      layer[4*i+2]=unit(b.pack[i]);layer[4*i+3]=unit(((x&&x<c?left+right-2*y:0)+(z&&z<c?front+back-2*y:0))*.68/h);
      extent=Math.max(extent,Math.abs(y))
    }
    const border=this.edge.length&&(x0===0||z0===0||x1===c||z1===c);
    const top=n*n;
    if(border)for(let k=0;k<this.edge.length;k++){
      const i=this.edge[k],j=top+k;
      p[3*j]=p[3*i];p[3*j+1]=b.bed[i]-this.skirt;p[3*j+2]=p[3*i+2];
      norm[3*j]=k<c?0:k<2*c?32767:k<3*c?0:-32767;
      norm[3*j+1]=0;norm[3*j+2]=k<c?-32767:k<2*c?0:k<3*c?32767:0;
      layer[4*j]=0;layer[4*j+1]=layer[4*i+1];layer[4*j+2]=65535;layer[4*j+3]=32768;
      extent=Math.max(extent,Math.abs(p[3*j+1]))
    }
    const sphere=this.geometry.boundingSphere;
    sphere.radius=Math.max(sphere.radius,Math.sqrt(b.size*b.size*.5+extent*extent));
    for(const buffer of [this.pos,this.norm,this.layer]){
      if(this.revision===-1)continue;
      if(z1-z0>20||x1-x0===c)flag(buffer,z0*n+x0,(z1-z0)*n+x1-x0+1);
      else for(let z=z0;z<=z1;z++)flag(buffer,z*n+x0,x1-x0+1);
      if(border)flag(buffer,top,this.edge.length);
      buffer.needsUpdate=true
    }
    b.clearDirty();this.revision=b.revision;
    return (x1-x0+1)*(z1-z0+1)+(border?this.edge.length:0)
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.mesh.removeFromParent();this.geometry.dispose();this.material.dispose()
  }
}
