import {Box3,DataTexture,LinearFilter,Matrix4,RedFormat,UnsignedByteType,Vector3,Vector4} from 'three';

const dimensions=v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite);
const fragment=`
  uniform sampler2D saltContactMask;
  uniform vec4 saltContactUV;
`;
const contact=`
  {
    vec2 p=(P.xz-saltContactUV.xy)*saltContactUV.zw;
    vec2 d=min(p,1.-p);
    float shadow=texture2D(saltContactMask,p).r;
    float cover=smoothstep(.0,.034,min(d.x,d.y))*smoothstep(.62,.95,geometricNormal.y);
    float visibility=mix(1.,shadow,cover);
    ao*=visibility;
    base*=.69+.31*visibility;
  }
`;

// Project the near-floor part of each oriented box as an elliptical kernel.
// Each axis is clipped by height before projection, keeping a leaning column's
// footprint near its foot. All coordinates here are in world XZ units.
function imprint(f,e){
  const half=f._half,c=f._center;
  let x=e[0]*c.x+e[4]*c.y+e[8]*c.z+e[12];
  const y=e[1]*c.x+e[5]*c.y+e[9]*c.z+e[13]-f._height;
  let z=e[2]*c.x+e[6]*c.y+e[10]*c.z+e[14];
  const extent=Math.abs(e[1])*half.x+Math.abs(e[5])*half.y+Math.abs(e[9])*half.z;
  const gap=y-extent;
  if(gap>=f._reach||y+extent<0||!extent)return false;
  let xx=0,xz=0,zz=0;
  for(let i=0;i<12;i+=4){
    const h=i===0?half.x:i===4?half.y:half.z;
    const a=e[i]*h,b=e[i+1]*h,d=e[i+2]*h;
    const k=b?Math.min(1,(f._reach-gap)*.5/Math.abs(b)):1;
    const offset=Math.sign(b)*(1-k);
    x-=offset*a;z-=offset*d;
    xx+=a*a*k*k;xz+=a*d*k*k;zz+=d*d*k*k
  }
  if(!(xx>0&&zz>0))return false;
  const rise=Math.max(0,gap),penumbra=f._softness+rise*.53;
  const gain=f._strength*(1-rise/f._reach)**2;
  const blur=penumbra*penumbra;
  xx=xx*2.35+blur;xz*=2.35;zz=zz*2.35+blur;
  const inv=1/(xx*zz-xz*xz);
  if(!(inv>0&&Number.isFinite(inv)))return false;
  const du=Math.sqrt(xx),dv=Math.sqrt(zz);
  const a=Math.max(0,Math.ceil((x-du-f._x)*f._sx-.5));
  const b=Math.min(f.width-1,Math.floor((x+du-f._x)*f._sx-.5));
  const j=Math.max(0,Math.ceil((z-dv-f._z)*f._sz-.5));
  const k=Math.min(f.height-1,Math.floor((z+dv-f._z)*f._sz-.5));
  if(a>b||j>k)return false;
  const u0=f._x-x+(a+.5)*f._dx,data=f.texture.image.data;
  for(let row=j;row<=k;row++){
    const v=f._z-z+(row+.5)*f._dz,uv=2*v*xz,vv=v*v*xx;
    for(let i=a,s=row*f.width+a,u=u0;i<=b;i++,s++,u+=f._dx){
      const w=1-((u*zz-uv)*u+vv)*inv;
      if(w>0)data[s]=Math.round(data[s]*(1-gain*w*w))
    }
  }
  return true
}

export class ContactShadows{
  constructor({size=192,min=[-6,-6],max=[6,6],height=0,reach=.47,softness=.108,strength=.92}={}){
    const dims=typeof size==='number'?[size,size]:size;
    if(!dimensions(dims)||!dims.every(n=>Number.isInteger(n)&&n>=4&&n<=2048)||
      !dimensions(min)||!dimensions(max)||!(max[0]>min[0]&&max[1]>min[1])||
      !(reach>0&&softness>0&&strength>=0&&strength<=1)||
      ![height,reach,softness,strength].every(Number.isFinite))throw RangeError('Bad contact field');
    const [w,h]=dims,dx=(max[0]-min[0])/w,dz=(max[1]-min[1])/h;
    if(!Number.isFinite(dx+dz+1/dx+1/dz))throw RangeError('Unrepresentable contact field');
    this.width=w;this.height=h;this.bytes=w*h;this.imprints=0;
    this._x=min[0];this._z=min[1];this._dx=dx;this._dz=dz;this._sx=1/dx;this._sz=1/dz;
    this._height=height;this._reach=reach;this._softness=softness;this._strength=strength;
    const texture=this.texture=new DataTexture(new Uint8Array(w*h).fill(255),w,h,RedFormat,UnsignedByteType);
    texture.name='Salt instance contact';texture.minFilter=texture.magFilter=LinearFilter;texture.needsUpdate=true;
    this._uniforms={saltContactMask:{value:texture},saltContactUV:{value:new Vector4(min[0],min[1],1/(dx*w),1/(dz*h))}};
    this._center=new Vector3();this._half=new Vector3();this._box=new Box3();
    this._pose=new Matrix4();this._world=new Matrix4();
    this._dirty=true;this._closed=false
  }
  surface(o={}){
    if(this._closed)throw Error('Contact shadows disposed');
    if(o.uniforms?.saltContactMask||o.uniforms?.saltContactUV)throw Error('Contact field uniform collision');
    return {...o,uniforms:{...o.uniforms,...this._uniforms},
      fragmentHeader:fragment+(o.fragmentHeader||''),paint:(o.paint||'')+contact}
  }
  invalidate(){this._dirty=true;return this}
  update(mesh){
    if(this._closed)throw Error('Contact shadows disposed');
    const position=mesh?.geometry?.attributes?.position,attr=mesh?.instanceMatrix;
    if(!mesh?.isInstancedMesh||!attr||attr.itemSize!==16||!position||position.itemSize!==3||!position.count||
       !Number.isInteger(mesh.count)||mesh.count<0||mesh.count>attr.count)throw TypeError('Expected an instanced triangle mesh');
    let n=mesh.count;
    for(let node=mesh;node;node=node.parent)if(!node.visible){n=0;break}
    mesh.updateWorldMatrix(true,false);
    const posVersion=position.isInterleavedBufferAttribute?position.data.version:position.version;
    const changed=this._position!==position||this._version!==posVersion;
    if(!this._dirty&&!changed&&this._attr===attr&&this._poseVersion===attr.version&&
       n===this._n&&mesh.matrixWorld.equals(this._world))return false;
    if(changed||this._dirty){
      this._box.setFromBufferAttribute(position);
      this._box.getCenter(this._center);this._box.getSize(this._half).multiplyScalar(.5)
    }
    this._position=position;this._version=posVersion;this._attr=attr;this._poseVersion=attr.version;
    this._n=n;this._world.copy(mesh.matrixWorld);this._dirty=false;
    this.texture.image.data.fill(255);this.imprints=0;
    for(let i=0;i<n;i++){
      mesh.getMatrixAt(i,this._pose);this._pose.premultiply(this._world);
      if(imprint(this,this._pose.elements))this.imprints++
    }
    this.texture.needsUpdate=true;return true
  }
  dispose(){
    if(this._closed)return;
    this._closed=true;this._position=this._attr=null;this.texture.dispose()
  }
}
