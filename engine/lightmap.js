// Static planar lightmaps. No BVH or offline tracing code is needed to draw them.
import {
  BufferAttribute,DataTexture,LinearFilter,LinearMipmapLinearFilter,
  RedFormat,RGBAFormat,UnsignedByteType,UnsignedShort4444Type,Vector3
} from 'three';
import {clamp,MiB} from './math.js';

const maxHeader=MiB,magic=0x314d4c53; // SLM1, little endian
const bpp=(format,i)=>format==='r8'?1:format==='rgba4'?2:format==='split'?(i?5:1):4;
const align=(n,d)=>Math.ceil(n/d)*d;
const vec=a=>new Vector3().fromArray(a);
function int(n,min,max){
  if(!Number.isSafeInteger(n)||n<min||n>max)throw RangeError('Lightmap integer outside limits');
  return n
}
function vector(v){
  if(v?.isVector3)v=v.toArray();
  if(!Array.isArray(v)||v.length!==3||![v[0],v[1],v[2]].every(n=>Number.isFinite(n)&&Math.abs(n)<=1e10))
    throw RangeError('Expected a finite lightmap vector');
  return v.slice()
}
function settings({format='rgba8',range=2,maxMip=2},{maxBytes=64*MiB,maxSize=4096}){
  if(!['r8','rgba8','rgba4','split'].includes(format))throw Error('Unsupported lightmap format');
  if(format==='split'&&maxMip<1)throw RangeError('Split lightmaps need at least one lower mip');
  if(!Number.isFinite(range)||range<=0||range>65504)throw RangeError('Invalid lightmap range');
  int(maxBytes,1,Number.MAX_SAFE_INTEGER);int(maxSize,1,8192);
  return {format,range,maxMip,gutter:1<<int(maxMip,0,6),maxBytes,maxSize}
}
function rectangles(charts,{gutter:g,maxSize}){
  if(!Array.isArray(charts)||!charts.length||charts.length>1024)throw RangeError('Expected 1 to 1024 lightmap charts');
  const ids=new Set();
  return charts.map(c=>{
    const {id,width,height}=c;
    if(typeof id!=='string'||!id.length||id.length>128||ids.has(id))throw Error('Invalid or duplicate lightmap id');
    ids.add(id);
    const origin=vector(c.origin),u=vector(c.u),v=vector(c.v);
    const a=vec(u),b=vec(v),area=a.lengthSq()*b.lengthSq();
    if(!area||a.cross(b).lengthSq()<area*1e-10)throw RangeError('Degenerate lightmap axes');
    const w=2*g+align(int(width,1,maxSize),g),h=2*g+align(int(height,1,maxSize),g);
    if(w>maxSize||h>maxSize)throw RangeError('Chart plus gutter exceeds lightmap limit');
    return {w,h,chart:{id,origin,u,v,width,height}}
  })
}
function layout(width,height,charts,{format,range,maxMip,gutter,maxSize,maxBytes}){
  if(int(width,1,maxSize)%gutter||int(height,1,maxSize)%gutter)throw RangeError('Unaligned lightmap');
  let bytes=0;
  for(let i=0;i<=maxMip;i++)bytes+=(width>>i)*(height>>i)*bpp(format,i);
  if(bytes>maxBytes)throw RangeError('Lightmap exceeds byte budget');
  return {width,height,charts,format,range,maxMip,gutter,bytes}
}

// Descending-height shelves with several candidate widths. Every tile is
// aligned to a texel of the coarsest level, including the replicated border.
export function planLightmap(charts,options={}){
  const cfg=settings(options,options),g=cfg.gutter;
  const tiles=rectangles(charts,cfg).sort((a,b)=>b.h-a.h||b.w-a.w);
  const min=Math.max(...tiles.map(t=>t.w)),limit=Math.floor(cfg.maxSize/g)*g;
  const area=tiles.reduce((v,t)=>v+t.w*t.h,0);
  if(area>limit*limit)throw RangeError('Lightmap tiles too large');
  const widths=new Set([min,limit,align(Math.sqrt(area),g)]);
  let sum=0;
  for(const t of tiles){sum+=t.w;if(sum>limit||widths.size>48)break;widths.add(sum)}
  for(let i=1;i<32;i++)widths.add(min+align((limit-min)*i/32,g));
  let best;
  for(const max of widths){
    const rows=[],packed=[];let width=0,height=0;
    for(const {w,h,chart} of tiles){
      let row=rows.find(r=>r.x+w<=max);
      if(!row){
        if(height+h>limit)break;
        rows.push(row={x:0,y:height});height+=h
      }
      packed.push({...chart,x:row.x+g,y:row.y+g});
      row.x+=w;width=Math.max(width,row.x)
    }
    if(packed.length!==tiles.length)continue;
    const score=width*height*(limit+1)+Math.max(width,height);
    if(!best||score<best.score)best={score,width,height,packed}
  }
  if(!best)throw RangeError('Cannot pack lightmap. Reduce chart size or split into atlases');
  return layout(best.width,best.height,best.packed,cfg)
}

// Validate untrusted metadata before exposing byte views or creating a texture.
function checkLayout(input,limits){
  const {width,height,charts}=input,cfg=settings(input,limits),g=cfg.gutter;
  const tiles=rectangles(charts,cfg),out=[];
  const plan=layout(width,height,out,cfg);
  for(let i=0;i<tiles.length;i++){
    const t=tiles[i],x=int(charts[i].x,g,width-t.w+g),y=int(charts[i].y,g,height-t.h+g);
    if(x%g||y%g)throw RangeError('Unaligned lightmap chart');
    for(let j=0;j<i;j++){
      const b=tiles[j];
      if(x<b.chart.x+b.w&&b.chart.x<x+t.w&&y<b.chart.y+b.h&&b.chart.y<y+t.h)
        throw RangeError('Overlapping lightmap charts')
    }
    t.chart.x=x;t.chart.y=y;out.push(t.chart)
  }
  return plan
}
function checked(atlas,limits){
  const plan=checkLayout(atlas,limits),levels=atlas.levels;
  if(!Array.isArray(levels)||levels.length!==plan.maxMip+1)throw Error('Invalid lightmap mip count');
  for(let i=0;i<levels.length;i++){
    const {width,height,data}=levels[i];
    if(width!==(plan.width>>i)||height!==(plan.height>>i)||!(data instanceof Uint8Array)||
      data.length!==width*height*bpp(plan.format,i))throw Error('Invalid lightmap level')
  }
  return {...plan,levels}
}
export function encodeLightmap(atlas,limits={}){
  const {levels,...plan}=checked(atlas,limits);
  const header=new TextEncoder().encode(JSON.stringify(plan));
  if(header.length>maxHeader)throw RangeError('Lightmap metadata too large');
  const length=plan.format==='rgba4'?align(header.length,2):header.length;
  const out=new Uint8Array(8+length+plan.bytes),view=new DataView(out.buffer);
  view.setUint32(0,magic,true);view.setUint32(4,length,true);out.set(header,8);
  if(length!==header.length)out[8+header.length]=32; // JSON whitespace aligns 16-bit pixel views.
  let p=8+length;
  for(const {data} of levels){out.set(data,p);p+=data.byteLength}
  return out
}
export function decodeLightmap(source,limits={}){
  if(!ArrayBuffer.isView(source)&&!(source instanceof ArrayBuffer))throw TypeError('Expected lightmap bytes');
  const bytes=ArrayBuffer.isView(source)?new Uint8Array(source.buffer,source.byteOffset,source.byteLength):new Uint8Array(source);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<8||view.getUint32(0,true)!==magic)throw Error('Missing SLM1 lightmap header');
  let p=8+int(view.getUint32(4,true),2,maxHeader);
  if(p>bytes.length)throw Error('Truncated lightmap header');
  const plan=checkLayout(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(8,p))),limits);
  if(bytes.byteLength!==p+plan.bytes)throw Error('Invalid lightmap payload length');
  const levels=[];
  for(let i=0;i<=plan.maxMip;i++){
    const width=plan.width>>i,height=plan.height>>i,n=width*height*bpp(plan.format,i);
    levels.push({width,height,data:bytes.subarray(p,p+n)});p+=n
  }
  return {...plan,levels}
}

function projectUV(mesh,chart,width,height,{project=false,replace=false,clone=false,tolerance}={}){
  if(!chart)throw Error('Unknown lightmap chart');
  const geom=mesh?.geometry,p=geom?.attributes?.position;
  if(!mesh?.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||
    geom?.morphAttributes?.position?.length||!p||p.itemSize!==3)throw TypeError('Expected a static receiver mesh');
  if(geom.attributes.uv1&&!replace)throw Error('Receiver already has uv1. Set replace explicitly');
  mesh.updateWorldMatrix(true,false);
  const origin=vec(chart.origin),a=vec(chart.u),b=vec(chart.v);
  const n=new Vector3().crossVectors(a,b),inv=1/n.lengthSq();
  // Dual vectors remain valid under shear, nonuniform scale and parent transforms.
  const s=new Vector3().crossVectors(b,n).multiplyScalar(inv);
  const t=new Vector3().crossVectors(n,a).multiplyScalar(inv);
  n.normalize();
  const epsilon=tolerance??1e-5*Math.max(a.length(),b.length(),1);
  if(!Number.isFinite(epsilon)||epsilon<0)throw RangeError('Invalid lightmap tolerance');
  const es=epsilon*s.length(),et=epsilon*t.length();
  const uv=new BufferAttribute(new Uint16Array(p.count*2),2,true),q=new Vector3();
  for(let i=0;i<p.count;i++){
    q.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld).sub(origin);
    const x=q.dot(s),y=q.dot(t);
    if(!Number.isFinite(x+y)||(!project&&(Math.abs(q.dot(n))>epsilon||x< -es||x>1+es||y< -et||y>1+et)))
      throw RangeError('Receiver is outside lightmap chart '+chart.id);
    uv.setXY(i,(chart.x+clamp(x)*chart.width)/width,(chart.y+clamp(y)*chart.height)/height)
  }
  if(clone)mesh.geometry=geom.clone();
  mesh.geometry.setAttribute('uv1',uv);return mesh
}
const vertexHeader=`
#ifndef USE_UV1
attribute vec2 uv1;
#endif
varying vec2 vSaltLightUV;
`;
const world='\nvSaltLightUV=uv1;\n';
function words({width,height,data}){
  const n=width*height;
  if(!(data.byteOffset%2)&&new Uint8Array(new Uint16Array([1]).buffer)[0]===1)
    return {width,height,data:new Uint16Array(data.buffer,data.byteOffset,n)};
  const out=new Uint16Array(n);
  for(let i=0;i<n;i++)out[i]=data[i*2]|data[i*2+1]<<8;
  return {width,height,data:out}
}
function image(mips,format,type){
  const {width,height,data}=mips[0],texture=new DataTexture(data,width,height,format,type);
  texture.name='Salt static lightmap';texture.unpackAlignment=1;texture.flipY=false;
  texture.magFilter=LinearFilter;texture.minFilter=mips.length>1?LinearMipmapLinearFilter:LinearFilter;
  texture.generateMipmaps=false;texture.mipmaps=mips;texture.needsUpdate=true;
  return texture
}
export function createLightmap(source,limits={}){
  const atlas=ArrayBuffer.isView(source)||source instanceof ArrayBuffer?decodeLightmap(source,limits):checked(source,limits);
  const {width,height,charts,levels,format,range,maxMip,bytes}=atlas;
  const ao=format==='r8',packed=format==='rgba4',split=format==='split';
  const mips=packed?levels.map(words):split?levels.map(({width,height,data})=>({width,height,data:data.subarray(0,width*height)})):levels;
  const texture=image(mips,ao||split?RedFormat:RGBAFormat,packed?UnsignedShort4444Type:UnsignedByteType);
  const chroma=split?image(levels.slice(1).map(({width,height,data})=>({width,height,data:data.subarray(width*height)})),
    RGBAFormat,UnsignedByteType):null;
  const uniforms={saltLightAtlas:{value:texture},saltLightRange:{value:range},saltLightWeight:{value:1}};
  if(chroma)uniforms.saltLightChroma={value:chroma};
  const fragmentHeader=`
varying vec2 vSaltLightUV;
uniform sampler2D saltLightAtlas;
${split?'uniform sampler2D saltLightChroma;':''}
uniform float saltLightRange,saltLightWeight;
vec4 saltLightmap(){
  vec4 v=texture2D(saltLightAtlas,vSaltLightUV);
  return ${ao?'vec4(0.,0.,0.,v.r)':split?'texture2D(saltLightChroma,vSaltLightUV)*v.r*v.r*vec4(vec3(saltLightRange),1.)':
    'vec4(v.rgb*v.rgb*saltLightRange,v.a)'};
}
`;
  // Lighting.surface exposes shade after its BRDF. Replace only the diffuse
  // ambient contribution, leaving direct light, specular and emission intact.
  const shade=`
  {
    vec4 lm=saltLightmap();
    vec3 target=ambient*lm.a${ao?'':'+lm.rgb*saltBounce*mix(.08,1.,saltDay)'};
    vec3 delta=(target-ambient)*saltLightWeight;
    ambient+=delta;
    delta*=base*(1.-metal);
    indirect+=delta;
    color+=delta*(1.-edgeF)*ao;
  }
`;
  let closed=false;
  function check(){if(closed)throw Error('Lightmap disposed')}
  return {width,height,charts,format,maxMip,bytes,texture,chroma,uniforms,vertexHeader,world,fragmentHeader,shade,
    assign(mesh,id,options){check();return projectUV(mesh,charts.find(c=>c.id===id),width,height,options)},
    surface(options={}){
      check();
      const result={...options,uniforms:{...options.uniforms,...uniforms},
        vertexHeader:vertexHeader+(options.vertexHeader||''),world:world+(options.world||''),
        fragmentHeader:fragmentHeader+(options.fragmentHeader||''),shade:shade+(options.shade||'')};
      if(!ao)result.probes=false;
      return result
    },
    dispose(){if(!closed){closed=true;texture.dispose();chroma?.dispose()}}
  }
}
