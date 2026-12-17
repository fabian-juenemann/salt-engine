import {
  BufferAttribute,BufferGeometry,Color,Float32BufferAttribute,Uint8BufferAttribute,
  Float16BufferAttribute,DataUtils,ShapeUtils,Vector2,Vector3,CatmullRomCurve3
} from 'three';
import {TAU as tau,clamp,lerp as mix} from './math.js';

const {PI,abs,sin,cos,sqrt}=Math;
export const shellPower=(x,e)=>Math.sign(x)*Math.abs(x)**e;
function checkGrid(x,y){
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<1||y<1||(x+1)*(y+1)>1048576)
    throw RangeError('Expected positive grid divisions up to one million vertices per patch')
}
// Each channel is monotone between adjacent stations. No negative radii or
// overshooting creases alongside an intake when two stations are close.
export function shellProfile(stations,t){
  if(stations.length<2||!Number.isFinite(t))throw RangeError('Expected two or more stations and finite t');
  const n=stations.length-1,z=clamp(t)*n,i=Math.min(n-1,Math.floor(z)),u=z-i;
  const a=stations[i],b=stations[i+1],p=stations[i-1],q=stations[i+2];
  const ncols=Math.max(a.length,b.length);
  if(a.length!==b.length&&!(ncols===6&&Math.min(a.length,b.length)===5))
    throw RangeError('Expected matching channel counts or an optional sixth shape exponent');
  const row=new Array(ncols);
  for(let k=0;k<ncols;k++){
    const fallback=k===5 ? .8 : NaN,v=a[k]??fallback,w=b[k]??fallback;
    const step=w-v,prev=p?v-(p[k]??fallback):step,next=q?(q[k]??fallback)-w:step;
    const m=step*prev>0?2*prev*step/(prev+step):0,h=step*next>0?2*next*step/(step+next):0;
    if(!Number.isFinite(step))throw RangeError('Expected finite channels on adjacent stations');
    row[k]=v+u*(m+u*(3*step-2*m-h+u*(m+h-2*step)))
  }
  return row
}
export function shellOval([z,x,y,w,h,exp=.8],angle,pad=0){
  return [x+shellPower(Math.sin(angle),exp)*(w+pad),y+shellPower(Math.cos(angle),exp)*(h+pad),z]
}

// Pack surface index and ambient visibility together in one byte.
export function shellFinish(hex,type=0,ao=1){
  if(!(typeof hex==='string'?/^#[0-9a-f]{6}$/i.test(hex):Number.isInteger(hex)&&hex>=0&&hex<=0xffffff)||
    !Number.isInteger(type)||type<0||type>15||!Number.isFinite(ao))
    throw RangeError('Expected RGB, a 4-bit finish type and finite visibility');
  const n=typeof hex==='string'?parseInt(hex.slice(1),16):hex;
  return [n>>16&255,n>>8&255,n&255,type*16+Math.round(clamp(ao)*15)]
}

export const shellGLSL=`
attribute vec4 finish;
int saltFinishID(){return int(floor(finish.a*.0625));}
float saltShellAO(){return mod(finish.a,16.)/15.;}
vec3 saltShellColor(){
  vec3 sr=finish.rgb*(1./255.);
  return mix(sr/12.92,pow((sr+.055)/1.055,vec3(2.4)),step(.04045,sr));
}`;

export class PackedShell{
  constructor({surface=true}={}){
    this.points=[];this.index=[];this.seams=[];this.side=1;
    if(surface){this.paint=[];this.uv=[]}
  }
  vertex(m,p,u=0,v=0){
    if(!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2]))
      throw RangeError('Expected finite shell coordinates');
    this.points.push(p[0]*this.side,p[1],p[2]);
    if(!this.paint)return;
    this.paint.push(m[0],m[1],m[2],p[5]===undefined?m[3]:(m[3]&240)+Math.round(clamp(p[5])*15));
    u=p[3]??u;v=p[4]??v;
    if(!(Math.abs(u)<=65504&&Math.abs(v)<=65504))throw RangeError('UV outside finite half-float range');
    this.uv.push(DataUtils.toHalfFloat(u),DataUtils.toHalfFloat(v))
  }
  grid(m,xs,ys,fn,wrap=false,uScale=1,vScale=1){
    checkGrid(xs,ys);
    const base=this.points.length/3,mat=this.paint&&typeof m==='function',stride=xs+1;
    for(let j=0;j<=ys;j++){
      const v=j/ys;
      for(let i=0;i<=xs;i++){
        const u=i/xs;
        this.vertex(mat?m(u,v,i,j):m,fn(u,v,i,j),u*uScale,v*vScale);
        if(i&&j){
          const a=base+(j-1)*stride+i-1,b=a+stride;
          this.index.push(a,a+1,b,b,a+1,b+1)
        }
      }
      if(wrap)this.seams.push(base+j*stride,base+j*stride+xs)
    }
  }
  panel(m,a,b,c,d,us=1,vs=1){
    const at=this.points.length/3;
    this.vertex(m,a,0,0);this.vertex(m,b,us,0);this.vertex(m,c,us,vs);
    this.index.push(at,at+1,at+2);
    if(d){
      this.vertex(m,d,0,vs);
      this.index.push(at,at+2,at+3)
    }
  }
  // Polygon on an arbitrary plane, optionally with a solid sidewall.
  plate(m,path,map,depth=0,side=m){
    if(path.length<3)throw RangeError('Expected at least three polygon vertices');
    const points=path.map(([x,y])=>new Vector2(x,y));
    const tris=ShapeUtils.triangulateShape(points,[]);
    const face=d=>{
      const at=this.points.length/3;
      for(const [x,y] of path)this.vertex(m,map(x,y,d),x*6,y*6);
      for(const [i,j,k] of tris)this.index.push(at+i,at+j,at+k)
    };
    face(0);
    if(depth){
      face(depth);
      for(let i=0;i<path.length;i++){
        const a=path[i],b=path[(i+1)%path.length];
        this.panel(side,map(...a,0),map(...b,0),map(...b,depth),map(...a,depth))
      }
    }
  }
  box(m,[x,y,z],[w,h,d]){
    w*=.5;h*=.5;d*=.5;
    for(let i=-1;i<=1;i+=2){
      const X=x+w*i,Y=y+h*i,Z=z+d*i;
      this.panel(m,[X,y-h,z-d],[X,y+h,z-d],[X,y+h,z+d],[X,y-h,z+d],h*12,d*12);
      this.panel(m,[x-w,Y,z-d],[x+w,Y,z-d],[x+w,Y,z+d],[x-w,Y,z+d],w*12,d*12);
      this.panel(m,[x-w,y-h,Z],[x+w,y-h,Z],[x+w,y+h,Z],[x-w,y+h,Z],w*12,h*12)
    }
  }
  // Width, height and shape may vary at each Z station. Angles start on top.
  loft(m,stations,sides=20,steps=2,start=0,end=tau,pad=0){
    if(stations.length<2)throw RangeError('Expected at least two loft stations');
    const n=(stations.length-1)*steps;
    let row;
    const span=Math.abs(stations.at(-1)[0]-stations[0][0]);
    this.grid(m,sides,n,(u,v,i)=>{
      if(!i)row=shellProfile(stations,v);
      return shellOval(row,mix(start,end,u),pad)
    },Math.abs(end-start-tau)<1e-5,4,Math.max(.5,span*6))
  }
  sphere(m,[x,y,z],[w,h,d],n=12,k=6){
    this.grid(m,n,k,(u,v)=>{
      const r=Math.sin(v*Math.PI);
      return [x+w*Math.sin(u*tau)*r,y+h*Math.cos(v*Math.PI),z+d*Math.cos(u*tau)*r]
    },true,w*36,h*18)
  }
  // Axis 0 makes a turned part along X, 1 along Y, 2 along Z.
  lathe(m,[x,y,z],axis,rows,n=24){
    if(axis!==0&&axis!==1&&axis!==2)throw RangeError('Expected an X, Y or Z axis');
    this.grid(m,n,rows.length-1,(u,v,i,j)=>{
      const [a,r,t]=rows[j],b=r*Math.cos(u*tau),c=r*Math.sin(u*tau);
      const p=axis===0?[x+a,y+b,z+c]:axis===1?[x+c,y+a,z+b]:[x+b,y+c,z+a];
      if(t!==undefined)p[5]=t;
      return p
    },true,8,2)
  }
  rod(m,a,b,r,end=r,n=8,cap=false){
    const from=new Vector3(...a),d=new Vector3(...b).sub(from),len=d.length();
    const u=new Vector3(0,1,0);if(Math.abs(d.y)>.96*len)u.set(0,0,1);
    const v=new Vector3().crossVectors(u,d).normalize();u.crossVectors(d,v).normalize();
    const point=(t,k)=>{
      const c=Math.cos(t)*mix(r,end,k),s=Math.sin(t)*mix(r,end,k);
      return [a[0]+k*d.x+c*u.x+s*v.x,a[1]+k*d.y+c*u.y+s*v.y,a[2]+k*d.z+c*u.z+s*v.z]
    };
    this.grid(m,n,1,(t,k)=>point(t*tau,k),true,Math.max(.3,r*38),Math.max(.3,len*6));
    if(cap)for(const k of [0,1]){
      const at=this.points.length/3;
      for(let i=0;i<n;i++)this.vertex(m,point(i*tau/n,k));
      for(let i=2;i<n;i++)this.index.push(at,at+i-1,at+i)
    }
  }
  tube(m,path,r,n=8,steps=3){
    checkGrid(n,steps*(path.length-1));
    const curve=new CatmullRomCurve3(path.map(p=>new Vector3(...p)));
    const k=steps*(path.length-1),frames=curve.computeFrenetFrames(k,false);
    const points=curve.getSpacedPoints(k);
    this.grid(m,n,k,(u,v,i,j)=>{
      const w=typeof r==='number'?r:r(v);
      return points[j].clone().addScaledVector(frames.normals[j],w*Math.sin(u*tau))
        .addScaledVector(frames.binormals[j],w*Math.cos(u*tau)).toArray()
    },true,.7,curve.getLength()*6)
  }
  // Vertex normals are smoothed only along the seam of a closed ring.
  build(name=''){
    if(!this.index.length)throw Error('Empty shell');
    const geo=new BufferGeometry();
    geo.name=name;geo.setIndex(this.index);
    geo.setAttribute('position',new Float32BufferAttribute(this.points,3));
    if(this.paint){
      geo.setAttribute('uv',new Float16BufferAttribute(this.uv,2));
      geo.setAttribute('finish',new Uint8BufferAttribute(this.paint,4))
    }
    geo.computeVertexNormals();
    const raw=geo.attributes.normal.array,normals=new Int16Array(raw.length);
    for(let n=0;n<this.seams.length;n+=2){
      const i=this.seams[n]*3,j=this.seams[n+1]*3;
      const x=raw[i]+raw[j],y=raw[i+1]+raw[j+1],z=raw[i+2]+raw[j+2];
      const q=1/(Math.sqrt(x*x+y*y+z*z)||1);
      raw[i]=raw[j]=x*q;raw[i+1]=raw[j+1]=y*q;raw[i+2]=raw[j+2]=z*q
    }
    for(let n=0;n<raw.length;n+=3){
      if(!(raw[n]||raw[n+1]||raw[n+2]))raw[n+1]=1;
      normals[n]=Math.round(raw[n]*32767);normals[n+1]=Math.round(raw[n+1]*32767);
      normals[n+2]=Math.round(raw[n+2]*32767)
    }
    geo.setAttribute('normal',new BufferAttribute(normals,3,true));
    geo.computeBoundingBox();geo.computeBoundingSphere();
    return geo
  }
}

export function coachFinish(color,roughness,metalness=0,kind=0){
  if(!(roughness>=0&&roughness<=1&&metalness>=0&&metalness<=1)||
    !Number.isInteger(kind)||kind<0||kind>15)
    throw RangeError('Expected unit roughness, metalness and 4-bit kind');
  return [...new Color(color).toArray(),Math.round(roughness*255),Math.round(metalness*255),kind]
}

// Normals are shared within a patch and split at intentional creases.
// Vertex payload is 24 bytes. Native float positions keep millimeter trim
// aligned and retain ordinary Three bounds. Signed octahedral normals and
// two four-byte streams carry all remaining finish, UV and pivot data.
export function coachSkin({rotor=1,carrier=4,padding=.13}={}){
  if(![rotor,carrier].every(n=>Number.isInteger(n)&&n>=1&&n<=15)||
    rotor===carrier||!Number.isFinite(padding)||padding<0)
    throw RangeError('Expected distinct 4-bit joints and non-negative culling padding');
  const vertices=[],colors=[],finish=[],indices=[];
  let joint=0;
  function pivot(fixed=false){joint=fixed?carrier:rotor}
  function body(){joint=0}
  function patch(mat,cols,rows,point,facing){
    checkGrid(cols,rows);
    const first=vertices.length/3,step=cols+1;
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      const p=point(i/cols,j/rows,i,j),ao=p[3]??1;
      if(!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2]))
        throw RangeError('Expected finite surface coordinates');
      vertices.push(p[0],p[1],p[2]);
      for(let k=0;k<3;k++)colors.push(Math.round(255*sqrt(mat[k]*ao)));
      colors.push(Math.round(255*i/cols));
      finish.push(mat[3],mat[4],mat[5]+16*joint,Math.round(255*j/rows))
    }
    let reverse=facing;
    if(Array.isArray(facing)){
      const a=3*first,b=a+3*cols,c=a+3*rows*step;
      const x=vertices[b]-vertices[a],y=vertices[b+1]-vertices[a+1],z=vertices[b+2]-vertices[a+2];
      const u=vertices[c]-vertices[a],v=vertices[c+1]-vertices[a+1],w=vertices[c+2]-vertices[a+2];
      reverse=(y*w-z*v)*facing[0]+(z*u-x*w)*facing[1]+(x*v-y*u)*facing[2]<0
    }
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const a=first+j*step+i,b=a+1,c=a+step,d=c+1;
      if(reverse)indices.push(a,c,b,b,c,d);
      else indices.push(a,b,c,b,d,c)
    }
  }
  function ellipsoid(mat,center,radii,n=10,m=6,low=-PI*.5,high=PI*.5){
    patch(mat,n,m,(u,v)=>{
      const t=tau*u,h=mix(low,high,v);
      return [center[0]+radii[0]*cos(t)*cos(h),center[1]+radii[1]*sin(h),center[2]+radii[2]*sin(t)*cos(h)]
    },true)
  }
  function geometry(){
    if(!indices.length)throw Error('Empty coach skin');
    const g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(vertices,3));
    g.setAttribute('color',new Uint8BufferAttribute(colors,4,true));
    g.setAttribute('coach',new Uint8BufferAttribute(finish,4,false));
    g.setIndex(indices);g.computeVertexNormals();
    const normal=g.attributes.normal.array,out=new Int16Array(g.attributes.position.count*2);
    for(let i=0,j=0;i<normal.length;i+=3){
      const x=normal[i],y=normal[i+1],z=normal[i+2];
      const inv=1/(abs(x)+abs(y)+abs(z)||1);
      const u=x*inv,v=y*inv;
      out[j++]=Math.round((z<0?(1-abs(v))*(u<0?-1:1):u)*32767);
      out[j++]=Math.round((z<0?(1-abs(u))*(v<0?-1:1):v)*32767)
    }
    g.setAttribute('normal',new BufferAttribute(out,2,true));
    g.computeBoundingSphere();g.boundingSphere.radius+=padding;
    return g
  }
  return {patch,pivot,body,ellipsoid,geometry}
}

export const coachGLSL=`
attribute vec4 coach;
vec3 saltCoachNormal(vec2 oct){
  vec3 n=vec3(oct,1.-abs(oct.x)-abs(oct.y));
  float fold=max(0.,-n.z);
  n.xy+=mix(vec2(fold),vec2(-fold),step(vec2(0.),oct));
  return normalize(n);
}`;
