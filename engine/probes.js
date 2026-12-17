import {Data3DTexture,Vector3,LinearFilter,RGBAFormat,UnsignedByteType,Matrix4,Color} from 'three';
import {clamp} from './math.js';

export function decodeField(data,{maxDepth=2048,maxBytes=64*1024*1024}={}){
  const u=data instanceof ArrayBuffer?new Uint8Array(data):new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
  if(u.length<40||u.length>maxBytes||u[0]!==83||u[1]!==76||u[2]!==84||u[3]!==49)throw Error('Missing or invalid SLT1 field');
  const v=new DataView(u.buffer,u.byteOffset,u.byteLength);
  const x=v.getUint32(4,true),y=v.getUint32(8,true),z=v.getUint32(12,true);
  if(Math.min(x,y,z)<2||Math.max(x,y,z*6)>maxDepth||x*y*z*24+40!==u.byteLength)throw Error('Invalid volume dimensions');
  const f=i=>v.getFloat32(i,true);
  const min=new Vector3(f(16),f(20),f(24)),max=new Vector3(f(28),f(32),f(36));
  const size=new Vector3(x,y,z),extent=max.clone().sub(min);
  if(![extent.x,extent.y,extent.z].every(n=>Number.isFinite(n)&&n>0))throw Error('Invalid field bounds');
  const payload=u.subarray(40);
  const texture=new Data3DTexture(payload,x,y,z*6);
  texture.format=RGBAFormat;texture.type=UnsignedByteType;texture.minFilter=texture.magFilter=LinearFilter;
  texture.generateMipmaps=false;texture.unpackAlignment=1;texture.needsUpdate=true;
  const scale=new Vector3(x-1,y-1,z-1).divide(extent);
  return {texture,size,min,max,scale,bytes:payload.byteLength,dispose(){texture.dispose()}}
}
export async function fetchField(url,{signal,...limits}={}){
  const r=await fetch(url,{signal});
  if(!r.ok||Number(r.headers.get('content-length'))>(limits.maxBytes??67108864))throw Error('Cannot fetch light probes');
  return decodeField(await r.arrayBuffer(),limits)
}
export function sampleField(field,p,n,out=new Float32Array(4)){
  const {min,size,scale,texture}=field;
  const x=clamp((p.x-min.x)*scale.x,0,size.x-1),y=clamp((p.y-min.y)*scale.y,0,size.y-1),z=clamp((p.z-min.z)*scale.z,0,size.z-1);
  const a=Math.min(Math.floor(x),size.x-2),b=Math.min(Math.floor(y),size.y-2),c=Math.min(Math.floor(z),size.z-2);
  out.fill(0);const data=texture.image.data;
  for(let k=0;k<3;k++){
    const s=n.getComponent(k),dir=k*2+(s<0?1:0),weight=s*s;
    if(!weight)continue;
    let r=0,g=0,bl=0,vis=0;
    for(let i=0;i<8;i++){
      const dx=i&1,dy=(i>>1)&1,dz=(i>>2)&1;
      const w=(dx?x-a:1-x+a)*(dy?y-b:1-y+b)*(dz?z-c:1-z+c)/255;
      const j=((a+dx)+size.x*(b+dy+size.y*(c+dz+dir*size.z)))*4;
      r+=data[j]*w;g+=data[j+1]*w;bl+=data[j+2]*w;vis+=data[j+3]*w
    }
    out[0]+=weight*2*r*r;out[1]+=weight*2*g*g;out[2]+=weight*2*bl*bl;out[3]+=weight*vis
  }
  return out
}
export const probeGLSL=`
precision highp sampler3D;
uniform highp sampler3D saltField;
uniform vec3 fieldScale,fieldMin,fieldSize;
#ifdef SALT_BLEND
uniform highp sampler3D saltFieldNext;
uniform float saltFieldMix;
#endif
vec4 saltProbeCell(highp sampler3D volume,vec3 p,vec3 n){
  vec3 q=clamp((p-fieldMin)*fieldScale,vec3(0.),fieldSize-1.);
  q=(q+.5)/fieldSize;q.z/=6.;
  vec3 d=vec3(0.,0.,1./6.);
  vec4 a=texture(volume,q+d*float(n.x<0.));
  vec4 b=texture(volume,q+d*(2.+float(n.y<0.)));
  vec4 c=texture(volume,q+d*(4.+float(n.z<0.)));
  a.rgb*=2.*a.rgb;b.rgb*=2.*b.rgb;c.rgb*=2.*c.rgb;
  vec3 w=n*n;return a*w.x+b*w.y+c*w.z;
}
vec4 saltProbe(vec3 p,vec3 n){
  vec4 light=saltProbeCell(saltField,p,n);
  #ifdef SALT_BLEND
    if(saltFieldMix>0.)light=mix(light,saltProbeCell(saltFieldNext,p,n),saltFieldMix);
  #endif
  return light;
}
`;
// Export a static, low-poly proxy scene to the native baker. Actor skins are intentionally excluded.
// Positions and diffuse albedo use scene units and linear RGB, respectively.
export function bakeSource(root,{size=[12,6,12],min=[-5,0,-5],max=[5,4,5],sun=[-.6,.73,.32],energy=[1.35,1.22,1.1],
  sky=[.27,.39,.61],include=o=>o.isMesh&&!o.isSkinnedMesh&&!o.userData.noBake,albedo,limit=250000}={}){
  if(size.length!==3||!size.every(a=>Number.isInteger(a)&&a>1&&a<=256)||size[0]*size[1]*size[2]>2000000)throw RangeError('Grid dimensions');
  if([min,max,sun,energy,sky].some(v=>v.length!==3||!v.every(Number.isFinite))||!min.every((x,i)=>x<max[i])||Math.hypot(...sun)===0)throw RangeError('Field or light settings');
  const rows=[],pos=new Vector3(),col=new Color(),local=new Matrix4(),world=new Matrix4();
  const number=x=>{if(!Number.isFinite(x))throw Error('Nonfinite coordinate');return Math.round(x*1e5)/1e5};
  root.updateWorldMatrix(true,true);
  root.traverseVisible(o=>{
    if(!include(o))return;
    const g=o.geometry,att=g.attributes.position,idx=g.index;
    const start=g.drawRange.start,end=Math.min(idx?idx.count:att.count,start+g.drawRange.count);
    for(let j=0;j<(o.isInstancedMesh?o.count:1);j++){
      if(o.isInstancedMesh){o.getMatrixAt(j,local);world.multiplyMatrices(o.matrixWorld,local)}else world.copy(o.matrixWorld);
      for(let f=start;f+2<end;f+=3){
        if(rows.length>=limit)throw RangeError('Use a smaller bake proxy or raise the triangle limit');
        const mid=Array.isArray(o.material)?g.groups.find(v=>v.start<=f&&f<v.start+v.count)?.materialIndex||0:0;
        const m=Array.isArray(o.material)?o.material[mid]:o.material;
        if(!m||m.visible===false||m.transparent&&!m.alphaTest)continue;
        const surface=albedo?.(o,m,f,j)??o.userData.albedo??m.color??m.uniforms?.baseColor?.value??0xaaaaaa;
        col.set(surface);
        if(o.instanceColor){const cc=new Color();o.getColorAt(j,cc);col.multiply(cc)}
        const v=[];
        for(let i=0;i<3;i++){
          pos.fromBufferAttribute(att,idx?idx.getX(f+i):f+i).applyMatrix4(world);
          v.push(number(pos.x),number(pos.y),number(pos.z))
        }
        rows.push(v.concat([col.r,col.g,col.b].map(n=>number(clamp(n,0,.98)))).join(' '))
      }
    }
  });
  if(!rows.length)throw Error('The bake proxy contains no triangles');
  return ['SALT1',...size,...min,...max,...sun,...energy,...sky,rows.length].join(' ')+'\n'+rows.join('\n')+'\n'
}

// Blend linear irradiance, not its compressed square-root coefficients.
// Only the two neighboring fields are sampled. Ownership stays with the caller.
export class ProbeTrack{
  constructor(fields){
    if(!fields?.length)throw RangeError('No irradiance fields');
    this.fields=fields.slice();
    const a=fields[0];
    if(!fields.every(b=>b.size.equals(a.size)&&b.min.equals(a.min)&&b.max.equals(a.max)))throw RangeError('Irradiance grid mismatch');
    this.min=a.min;this.size=a.size;this.scale=a.scale;this.texture=a.texture;
    this.uniforms={saltField:{value:a.texture},saltFieldNext:{value:a.texture},saltFieldMix:{value:0}};
    this.index=0
  }
  sample(at){
    if(!Number.isFinite(at))throw RangeError('Invalid irradiance time');
    const t=this.index=clamp(at,0,this.fields.length-1),i=Math.floor(t),u=this.uniforms;
    u.saltField.value=this.fields[i].texture;
    u.saltFieldNext.value=this.fields[Math.min(this.fields.length-1,i+1)].texture;
    u.saltFieldMix.value=t-i;return this
  }
}
