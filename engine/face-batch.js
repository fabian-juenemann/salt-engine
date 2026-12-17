import {BufferAttribute,BufferGeometry,Color,Mesh,NoColorSpace} from 'three';
import {clamp} from './math.js';

const {abs,hypot,round}=Math;
const channel=x=>clamp(round(x),0,255);
function grow(old,array){if(old)array.set(old);return array}

// Temporary buffers double only while authoring. Meshes retain compact,
// independent copies, including 16-bit indices below the restart sentinel.
class Faces {
  constructor(name,uv,alpha,uv16,packed){
    if(!Number.isFinite(uv)||uv16&&!uv)throw RangeError('Expected UV scale');
    this.name=name;this.uv=uv;this.uv16=uv16;this.packed=packed;
    this.channels=packed&&alpha?4:3;this.color=new Color();
    this.clear()
  }
  clear(release=false){
    this.count=this.used=0;this.pivot=null;
    if(release){
      this.xyz=this.rgb=this.nor=this.tex=this.indices=null;
      this.palette?.clear()
    }
    return this
  }
  _start(n,flip=false){
    const first=this.count;
    if(!this.xyz||(first+n)*3>this.xyz.length){
      const size=this.xyz?this.xyz.length/3*2:128;
      this.xyz=grow(this.xyz,new Float32Array(size*3));
      this.rgb=grow(this.rgb,this.packed?new Uint8Array(size*this.channels):new Float32Array(size*this.channels));
      if(this.packed)this.nor=grow(this.nor,new Int8Array(size*3));
      if(this.uv)this.tex=grow(this.tex,this.uv16?new Uint16Array(size*2):new Float32Array(size*2));
      this.indices=grow(this.indices,new Uint32Array(size*3/2))
    }
    const a=this.indices,i=this.used;
    a[i]=first;a[i+1]=first+(flip?2:1);a[i+2]=first+(flip?1:2);
    if(n===4){a[i+3]=first;a[i+4]=first+(flip?3:2);a[i+5]=first+(flip?2:3)}
    this.used+=n===4?6:3
  }
  geometry(){
    const geo=new BufferGeometry(),n=this.count;
    if(!n)return geo;
    const add=(name,src,width,norm)=>geo.setAttribute(name,new BufferAttribute(src.slice(0,n*width),width,norm));
    add('position',this.xyz,3);
    if(this.packed)add('normal',this.nor,3,true);
    add('color',this.rgb,this.channels,this.packed);
    if(this.uv)add('uv',this.tex,2,this.uv16);
    const index=n<=65535?new Uint16Array(this.indices.subarray(0,this.used)):this.indices.slice(0,this.used);
    geo.setIndex(new BufferAttribute(index,1));
    geo.computeBoundingSphere();
    return geo
  }
  build(material){
    if(!this.count)throw Error('Empty face batch');
    const mesh=new Mesh(this.geometry(),material);
    mesh.name=this.name;mesh.matrixAutoUpdate=false;
    return mesh
  }
}

export class PackedFaces extends Faces {
  constructor(name='',{uv=0,alpha=false,uv16=false}={}){super(name,uv,alpha,uv16,true)}
  face(c,a,b,d,e,crop=this.pivot,flip=false){
    const x0=b[0]-a[0],y0=b[1]-a[1],z0=b[2]-a[2];
    const x1=d[0]-a[0],y1=d[1]-a[1],z1=d[2]-a[2];
    const x=y0*z1-y1*z0,y=z0*x1-z1*x0,z=x0*y1-x1*y0;
    const length=hypot(x,y,z);
    if(!Number.isFinite(length)||e&&!Number.isFinite(e[0]+e[1]+e[2]))throw RangeError('Invalid face');
    if(length<1e-8)return this;
    const side=flip?-1:1;
    const nx=side*round(x*127/length),ny=side*round(y*127/length),nz=side*round(z*127/length);
    const n=e?4:3;this._start(n,flip);
    const {r,g,b:blue}=this.color.set(c);
    // Axis projection in world metres keeps texels aligned across coplanar faces.
    const u=abs(nx)>abs(nz)?2:0, v=abs(ny)>78?2-u:1;
    for(let i=0;i<n;i++){
      const p=i===0?a:i===1?b:i===2?d:e,j=this.count++,k=j*3,m=j*this.channels;
      this.xyz[k]=p[0]; this.xyz[k+1]=p[1]; this.xyz[k+2]=p[2];
      this.nor[k]=nx; this.nor[k+1]=ny; this.nor[k+2]=nz;
      const scale=255*(p[3]??1);
      this.rgb[m]=channel(r*scale);
      this.rgb[m+1]=channel(g*scale);
      this.rgb[m+2]=channel(blue*scale);
      if(this.channels===4) this.rgb[m+3]=channel((p[4]??1)*255);
      if(this.uv){
        const x=crop?crop[i===1||i===2?2:0]:p[u]*this.uv;
        const y=crop?crop[i>=2?3:1]:p[v]*this.uv;
        this.tex[j*2]=this.uv16?round(clamp(x)*65535):x;
        this.tex[j*2+1]=this.uv16?round(clamp(y)*65535):y;
      }
    }
    return this
  }
}

export function facePoint(p,x=0,y=0,z=0){
  return [p.x+p.tz*x+p.tx*z,p.y+y+p.bank*x+p.grade*z,p.z-p.tx*x+p.tz*z]
}
export function faceFrame(x,y,z,heading=0){
  return {x,y,z,tx:Math.sin(heading),tz:Math.cos(heading),bank:0,grade:0}
}

export class PrelitBatch extends Faces {
  constructor(sun={x:0,y:1,z:0}){
    super('',1,false,false,false);
    this.sun=sun;this.palette=new Map()
  }
  _paint(value){
    if(value?.isColor)return value;
    let c=this.palette.get(value);
    if(!c)this.palette.set(value,c=new Color(value));
    return c
  }
  _vertex(p,c,gain,u,v){
    const j=this.count++,k=j*3;
    this.xyz[k]=p[0];this.xyz[k+1]=p[1];this.xyz[k+2]=p[2];
    this.rgb[k]=c.r*gain;this.rgb[k+1]=c.g*gain;this.rgb[k+2]=c.b*gain;
    this.tex[j*2]=u;this.tex[j*2+1]=v
  }
  quad(a,b,c,d,paint=0xffffff,gain=1,uv=null,flip=false){
    const t=this._paint(paint);this._start(4,flip);
    const u0=uv?.[0]??0,v0=uv?.[1]??0,u1=uv?.[2]??1,v1=uv?.[3]??1;
    this._vertex(a,t,gain,u0,v0);this._vertex(b,t,gain,u1,v0);
    this._vertex(c,t,gain,u1,v1);this._vertex(d,t,gain,u0,v1);
    return this
  }
  tri(a,b,c,paint,gain=1){
    const t=this._paint(paint);this._start(3);
    this._vertex(a,t,gain,0,0);this._vertex(b,t,gain,1,0);this._vertex(c,t,gain,.5,1);
    return this
  }
  // Opaque architecture shares one material. Bake a warm key and sky fill
  // into its faces once, including the permanently shaded undersides.
  box(p,x,y,z,w,h,d,paint,gain=1){
    const u=w*.5,v=h*.5,l=d*.5;
    const a=facePoint(p,x-u,y-v,z-l),b=facePoint(p,x+u,y-v,z-l),c=facePoint(p,x+u,y-v,z+l),e=facePoint(p,x-u,y-v,z+l);
    const f=facePoint(p,x-u,y+v,z-l),g=facePoint(p,x+u,y+v,z-l),k=facePoint(p,x+u,y+v,z+l),m=facePoint(p,x-u,y+v,z+l);
    const sun=this.sun,xs=p.tz*sun.x-p.tx*sun.z,zs=p.tx*sun.x+p.tz*sun.z;
    this.quad(a,b,g,f,paint,gain*(.57+Math.max(0,-zs)*1.31),null,true);
    this.quad(e,c,k,m,paint,gain*(.57+Math.max(0,zs)*1.31));
    this.quad(a,e,m,f,paint,gain*(.59+Math.max(0,-xs)*1.31));
    this.quad(b,c,k,g,paint,gain*(.59+Math.max(0,xs)*1.31),null,true);
    this.quad(f,g,k,m,paint,gain*(1.17+.77*sun.y),null,true);
    this.quad(a,b,c,e,paint,gain*.32);return this
  }
  beam(a,b,w,paint,gain=1){
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2],d=Math.hypot(x,z)||1;
    const u=z*w/d,v=-x*w/d,k=Math.hypot(x,y,z);
    if(!Number.isFinite(k+w)||w<0)throw RangeError('Invalid beam');
    if(!k||!w)return this;
    let ux=u,uz=v;
    if(!u&&!v){ux=w;uz=0}
    const tx=-uz*y/k,ty=(uz*x-ux*z)/k,tz=ux*y/k;
    const pc=(p,i,j)=>[p[0]+i*ux+j*tx,p[1]+j*ty,p[2]+i*uz+j*tz];
    const a0=pc(a,-1,-1),a1=pc(a,1,-1),a2=pc(a,1,1),a3=pc(a,-1,1);
    const b0=pc(b,-1,-1),b1=pc(b,1,-1),b2=pc(b,1,1),b3=pc(b,-1,1);
    this.quad(a0,b0,b1,a1,paint,gain*1.35);this.quad(a1,b1,b2,a2,paint,gain*.72);
    this.quad(a2,b2,b3,a3,paint,gain*.41);this.quad(a3,b3,b0,a0,paint,gain);return this
  }
  send(owner,material,name){
    if(!this.count)return null;
    const mesh=owner.mesh(this.geometry(),material,name);
    this.clear();
    return mesh
  }
}

// Treat all four channels as linear weights. The red term inherits the
// existing tint. Keep material opacity independent of the fourth channel.
export function facePalette(material,{green=0xffffff,blue=0,alpha=0}={}){
  if(!(material?.isMeshBasicMaterial||material?.isMeshLambertMaterial||material?.isMeshStandardMaterial)||
      !material.map?.isTexture||material.map.colorSpace!==NoColorSpace)
    throw TypeError('Expected Basic, Lambert or Standard material with a linear data map');
  const slot=value=>({value:value?.isColor?value:new Color(value)});
  const colors={faceGreen:slot(green),faceBlue:slot(blue),faceAlpha:slot(alpha)};
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,colors);
    shader.fragmentShader='uniform vec3 faceGreen,faceBlue,faceAlpha;\n'+shader.fragmentShader
      .replace('#include <map_fragment>','vec4 faceMask=texture2D(map,vMapUv);')
      .replace('#include <color_fragment>','#include <color_fragment>\n'+
        'diffuseColor.rgb=diffuseColor.rgb*faceMask.r+faceGreen*faceMask.g+'+
        'faceBlue*faceMask.b+faceAlpha*faceMask.a;')
  };
  material.customProgramCacheKey=()=>'salt/face-palette-v1';
  material.needsUpdate=true;
  return material
}
