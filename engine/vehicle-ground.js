import {
  BufferAttribute,BufferGeometry,DataTexture,DoubleSide,DynamicDrawUsage,Float32BufferAttribute,LinearFilter,
  Mesh,Quaternion,RepeatWrapping,ShaderMaterial,Sphere,Vector2,Vector3,Vector4
} from 'three';
import {clamp,lerp as mix,TAU} from './math.js';

function checkGround(ground){
  if(typeof ground!=='function'&&typeof ground?.sample!=='function')
    throw TypeError('Expected a ground sampler')
}
function surface(ground,x,z,out){
  out.height=NaN;
  const q=(typeof ground==='function'?ground(x,z,out):ground.sample(x,z,out))??out;
  if(!Number.isFinite(Math.fround(q.height)))throw RangeError('Expected finite ground height');
  return q
}
const positive=n=>Number.isFinite(n)&&n>0;
function checkAxles(track,wheelbase,radius){
  if(!positive(track)||!positive(wheelbase)||!positive(radius))
    throw RangeError('Expected positive full track, wheelbase and radius')
}

// One angular texture, seeded coarsely on a teleport and then updated
// with an odd stride that covers a power-of-two ring without clustering.
export class TerrainHorizon{
  constructor(ground,{ranges=[5,14,39,92],directions=64,budget=2,threshold=2}={}){
    checkGround(ground);
    if(!Array.isArray(ranges)||!ranges.length||ranges.length>64||
      [...ranges].some((v,i)=>!positive(v)||i&&ranges[i-1]>=v))
      throw RangeError('Expected increasing positive distances');
    if(!Number.isInteger(directions)||directions<16||directions>1024||(directions&(directions-1))||
      !Number.isInteger(budget)||budget<1||budget>directions||!positive(threshold))
      throw RangeError('Invalid horizon dimensions or budget');
    this.ranges=ranges.slice();this.directions=directions;this.budget=budget;
    this.threshold=threshold*threshold;this.revision=ground.revision;
    this.ground=ground;this.sample={};this.x=this.y=this.z=Infinity;
    this.next=0;this.remaining=0;this.samples=0;this.uploads=0;this._changed=true;
    this.data=new Uint8Array(directions*4);
    const t=this.texture=new DataTexture(this.data,directions,1);
    t.name='Terrain skyline';t.magFilter=t.minFilter=LinearFilter;
    t.wrapS=RepeatWrapping;t.generateMipmaps=false
  }
  _ray(i,count,x,y,z){
    const ranges=this.ranges;
    const phi=((i+.5*count)/this.directions-.5)*TAU;
    const dx=Math.cos(phi),dz=Math.sin(phi);
    let top=-1,green=0,water=0,depth=0;
    for(const d of ranges){
      this.sample.material='';this.sample.water=0;
      const q=surface(this.ground,x+d*dx,z+d*dz,this.sample);
      const h=q.height-y,s=h/Math.sqrt(h*h+d*d);
      if(s>top){
        top=s;
        green=q.material==='grass'||q.material==='leaves'?1:q.material==='dirt'?.48:.12;
        water=q.water>.16||q.material==='water'?1:0;depth=d/ranges[ranges.length-1]
      }
    }
    this.samples+=ranges.length;
    const r=Math.round(127.5*(1+top)),g=Math.round(green*255),b=water*255,a=Math.round(depth*255);
    const data=this.data;
    for(let n=i*4;n<(i+count)*4;n+=4){
      if(data[n]===r&&data[n+1]===g&&data[n+2]===b&&data[n+3]===a)continue;
      data[n]=r;data[n+1]=g;data[n+2]=b;data[n+3]=a;
      this._changed=true
    }
  }
  update(x,y,z){
    if(this.disposed)return false;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))
      throw RangeError('Expected finite horizon position');
    const movement=(x-this.x)**2+(y-this.y)**2+(z-this.z)**2;
    const {directions,ground,threshold}=this;
    if(movement>threshold||this.revision!==ground.revision){
      this.x=x;this.y=y;this.z=z;this.remaining=directions;
      this.revision=ground.revision
    }
    if(!this.remaining)return false;
    if(movement>100*threshold){
      // Repeat the full seed after an interrupted sampler.
      this.x=this.y=this.z=Infinity;
      for(let i=0;i<directions;i+=4)this._ray(i,4,x,y,z);
      this.x=x;this.y=y;this.z=z
    }else{
      const n=Math.min(this.remaining,this.budget);
      for(let i=0;i<n;i++){
        this._ray(this.next,1,x,y,z);
        this.next=(this.next+13)&(directions-1)
      }
      this.remaining-=n
    }
    if(this._changed){this.texture.needsUpdate=true;this.uploads++;this._changed=false}
    return true
  }
  dispose(){
    if(!this.disposed){this.disposed=true;this.texture.dispose()}
  }
}

export const terrainHorizonGLSL=`
vec3 saltTerrainHorizon(sampler2D saltProfile,vec3 r,float spread,vec3 view,
                       vec3 groundColor,vec3 zenith,vec3 air){
  if(r.y<.85&&r.y>-.6){
    float longitude=atan(r.z,r.x)*.159154943+.5;
    vec4 band=textureLod(saltProfile,vec2(longitude,.5),0.);
    float top=band.r*2.-1.;
    float ridge=smoothstep(-spread-.012,spread+.012,top-r.y);
    vec3 land=mix(groundColor*.57,zenith*vec3(.079,.118,.074),band.g);
    land=mix(land,air,.076+.32*band.a);
    float veil=1.-smoothstep(.08,.47,-r.y);
    view=mix(view,land,veil*ridge*(1.-band.b));
  }
  return view;
}`;

// A world-anchored rolling grid follows the road. Crossing one cell samples
// one new row or column, never the entire patch. Shared vertices remain
// motionless in world space while the paint and shadow move across them.
export class RollingGround{
  constructor(ground,material,{radius=4.32,resolution=ground?13:3}={}){
    if(ground!=null)checkGround(ground);
    if(!material?.isMaterial)throw TypeError('Expected a borrowed material');
    if(!positive(radius)||!Number.isInteger(resolution)||resolution<3||resolution>255||resolution%2!==1)
      throw RangeError('Expected a positive radius and an odd resolution from 3 to 255');
    this.ground=ground;this.radius=radius;this.sample={};
    this.x=this.z=NaN;this.samples=this.uploads=0;
    this.revision=ground?.revision;this.scan=this.pendingRows=0;
    const n=this.n=resolution,k=(n-1)/2;
    const step=this.step=radius/k;
    const points=new Float32Array(n*n*3),indices=new Uint16Array((n-1)*(n-1)*6);
    let at=0;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const s=j*n+i;
      points[s*3]=(i-k)*step;points[s*3+2]=(j-k)*step;
      if(i<n-1&&j<n-1){
        indices[at++]=s;indices[at++]=s+n;indices[at++]=s+1;
        indices[at++]=s+n;indices[at++]=s+n+1;indices[at++]=s+1
      }
    }
    if(ground)this.h=new Float32Array(n*n);
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(points,3).setUsage(DynamicDrawUsage));
    g.setIndex(new BufferAttribute(indices,1));g.boundingSphere=new Sphere(new Vector3(),3*radius);
    this.mesh=new Mesh(g,material);
    this.mesh.name='Ground patch';this.mesh.renderOrder=1
  }
  move(x,z,y=0){
    if(this.disposed)return;
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))
      throw RangeError('Expected finite patch coordinates');
    if(!this.ground){this.mesh.position.set(x,y,z);return}
    const n=this.n,k=(n-1)/2,step=this.step,cx=Math.round(x/step),cz=Math.round(z/step);
    let upload=cx!==this.x||cz!==this.z;
    const revision=this.ground.revision,modified=this.revision!==revision;
    if(!upload&&!modified&&!this.pendingRows)return;
    // TerrainScars owns its dirty bounds. Never consume a signal needed
    // by the main terrain mesh. A large or already consumed edit gets a
    // bounded rolling refresh instead of resampling every cell at once.
    let dirty=modified?this.ground.dirty:null;
    if(dirty&&(dirty.maxX<(cx-k)*step||dirty.maxZ<(cz-k)*step||
       dirty.minX>(cx+k)*step||dirty.minZ>(cz+k)*step)){
      if(!upload&&!this.pendingRows){this.revision=revision;return}
      dirty=null
    }else if(modified&&(!dirty||(dirty.maxX-dirty.minX)*(dirty.maxZ-dirty.minZ)>n*step*step)){
      this.pendingRows=n;dirty=null
    }
    const row=this.pendingRows?this.scan++%n:-1;
    if(this.pendingRows)this.pendingRows--;
    const g=this.mesh.geometry,p=g.attributes.position;
    // A previous square covers every ring slot exactly once. Its two
    // bounds replace per-slot world coordinates. Invalidate until the
    // pass completes so a throwing sampler forces a full refresh on retry.
    const minX=this.x-k,maxX=this.x+k,minZ=this.z-k,maxZ=this.z+k;
    const start=((cx-k)%n+n)%n;
    let ring=((cz-k)%n+n)%n,low=Infinity,high=-Infinity;
    this.x=this.z=NaN;
    for(let j=0;j<n;j++){
      const tz=cz+j-k,offset=ring*n;
      const full=!(tz>=minZ&&tz<=maxZ)||ring===row;
      const edited=dirty&&tz*step>=dirty.minZ&&tz*step<=dirty.maxZ;
      for(let i=0,col=start;i<n;i++){
        const tx=cx+i-k,slot=offset+col;
        if(full||tx<minX||tx>maxX||edited&&tx*step>=dirty.minX&&tx*step<=dirty.maxX){
          const old=this.h[slot];
          this.h[slot]=surface(this.ground,tx*step,tz*step,this.sample).height;
          this.samples++;
          if(this.h[slot]!==old)upload=true
        }
        const h=this.h[slot];
        low=Math.min(low,h);high=Math.max(high,h);
        if(upload)p.setY(j*n+i,h);
        if(++col===n)col=0
      }
      if(++ring===n)ring=0
    }
    this.x=cx;this.z=cz;this.revision=revision;
    if(!upload)return;
    p.needsUpdate=true;this.uploads++;
    g.boundingSphere.center.y=(low+high)*.5;
    g.boundingSphere.radius=Math.sqrt(2*this.radius*this.radius+.25*(high-low)**2)+.05;
    this.mesh.position.set(cx*step,0,cz*step)
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.mesh.removeFromParent();this.mesh.geometry.dispose()
  }
}

// Uniform-sized output for a decal or lamp shader. Grounded corners keep
// separate pressure and steering. The broad silhouette follows body damage.
export class VehicleProjection {
  constructor({track,wheelbase,radius,front=.5,load=3800,reach=1.34,height=1.44}){
    checkAxles(track,wheelbase,radius);
    if(!(front>0&&front<1)||!positive(load)||!positive(reach)||!positive(height))throw RangeError('Invalid projection dimensions');
    this.track=track;this.wheelbase=wheelbase;this.radius=radius;
    this.front=front;this.load=load;this.reach=reach;this.height=height;
    this.frame=new Vector4(0,0,1,0);this.grade=new Vector2();this.level=0;
    this.cast=new Vector4(0,0,0,1);
    this.contact=Array.from({length:4},()=>new Vector3(1,0,1));
    this.inset=new Vector4(0,0,0,0);this.anchor=new Vector4(0,0,0,0)
  }
  // Damage is event-driven. Only the lowest body panels affect the patch,
  // so a broken window or raised bonnet never moves the tyre shadows.
  reshape(source,current,{bottom=.18,top=1,endZ=1.94,sideX=.81,sideZ=.89}={}){
    const inset=this.inset.setScalar(0),anchor=this.anchor.setScalar(0);
    if(source===current)return;
    const pos=source?.attributes?.position,next=current?.attributes?.position;
    if(!pos?.isBufferAttribute||!next?.isBufferAttribute||pos.itemSize!==3||next.itemSize!==3||
      pos.normalized||next.normalized||pos.isFloat16BufferAttribute||next.isFloat16BufferAttribute||pos.count!==next.count)
      throw TypeError('Expected corresponding packed XYZ positions');
    if(![bottom,top,endZ,sideX,sideZ].every(Number.isFinite)||bottom>=top||endZ<=0||sideX<0||sideZ<0)
      throw RangeError('Invalid lower panel bounds');
    const a=pos.array,b=next.array;
    for(let i=0;i<a.length;i+=3){
      const x=a[i],y=a[i+1],z=a[i+2];
      if(y<bottom||y>top)continue;
      const end=Math.abs(z)>endZ;
      if(!end&&(Math.abs(z)>sideZ||Math.abs(x)<sideX))continue;
      const edge=end?z:x,k=(end?2:0)+(edge<0?1:0);
      const depth=Math.sign(edge)*(edge-b[end?i+2:i])*clamp((top-y)*2);
      if(depth>inset.getComponent(k)){
        inset.setComponent(k,depth);anchor.setComponent(k,end?x:z)
      }
    }
  }
  update(p,sun,night=0,castPower=1){
    const {wheels}=p,{frame,track,wheelbase,radius}=this;
    const a=wheels[0].height,b=wheels[1].height,c=wheels[2].height,d=wheels[3].height;
    const sx=mix(c-d,a-b,this.front)/track,sz=(a+b-c-d)/(2*wheelbase);
    const cs=Math.cos(p.yaw),sn=Math.sin(p.yaw);
    frame.set(p.x,p.z,cs,sn);
    this.level=.5*mix(c+d,a+b,this.front);
    this.grade.set(cs*sx+sn*sz,-sn*sx+cs*sz);
    let air=0;
    for(let i=0;i<4;i++){
      const w=wheels[i],gap=Math.max(0,w.y-w.height-radius);
      air+=gap;
      this.contact[i].set(Math.cos(w.steer),Math.sin(w.steer),
        w.grounded ? .68+.32*clamp(w.load/this.load) : .43*Math.exp(-32*gap))
    }
    const dx=cs*sun.x-sn*sun.z,dz=sn*sun.x+cs*sun.z;
    const up=sun.y-dx*sx-dz*sz;
    const span=Math.min(this.reach/Math.max(.001,Math.sqrt(dx*dx+dz*dz)),this.height/Math.max(.18,up));
    this.cast.set(-dx*span,-dz*span,clamp(up*6)*castPower*(1.-night),1/(1+air))
  }
}

// Contact patches and a raked silhouette share one small dynamic mesh. Use
// the four sampled heights to form a bilinear road patch. No additional
// raycasts, render targets or heightfield requests during a physics step.
export class WheelShadow{
  constructor(root,{front=.5,wheelbase,track,radius,cg},sun,{patches=[],halfWidths=[.5*radius,.5*radius],lift=.012}={}){
    checkAxles(track,wheelbase,radius);
    if(!root?.isObject3D||!sun?.isVector3)throw TypeError('Expected a local parent and sun direction');
    if(!positive(cg)||!(front>0&&front<1)||!Number.isFinite(lift)||!Array.isArray(patches)||
      patches.length>1024||!Array.isArray(halfWidths)||halfWidths.length!==2||!positive(halfWidths[0])||!positive(halfWidths[1]))
      throw RangeError('Invalid shadow layout');
    this.sun=sun;this.cfg={front,wheelbase,track,radius,cg};this.lift=lift;this._inverse=new Quaternion();
    this.side=new Vector3();this.up=new Vector3();this.forward=new Vector3();
    const pieces=this.pieces=[];
    const patch=(x,z,a,b,h,opacity,wheel=-1)=>pieces.push({x,z,a,b,h,opacity,wheel});
    for(const entry of patches){
      if(!Array.isArray(entry)||entry.length!==6||![...entry].every(Number.isFinite)||
        !(entry[2]>0&&entry[3]>0&&entry[4]>=0&&entry[5]>=0&&entry[5]<=1))
        throw RangeError('Expected [x,z,halfWidth,halfLength,height,opacity]');
      patch(...entry)
    }
    for(let i=0;i<4;i++){
      const x=(i%2?-.5:.5)*track,z=((i<2?1:0)-front)*wheelbase,w=halfWidths[i>>1];
      patch(x,z,w*1.41,.84*radius,0,.52,i);
      patch(x,z,w,.411*radius,0,.74,i);
      patch(x,z,w*1.32,1.25*radius,radius,.49,i)
    }
    const geo=new BufferGeometry(),uv=[],indices=[];
    for(const o of pieces){
      const k=uv.length/4;
      for(let j=0;j<4;j++)uv.push(j%2?1:-1,j>1?1:-1,o.opacity,o.h>0?1:-1-o.wheel);
      indices.push(k,k+1,k+3,k,k+3,k+2)
    }
    geo.setIndex(indices);geo.setAttribute('patchData',new Float32BufferAttribute(uv,4));
    this.positions=new BufferAttribute(new Float32Array(pieces.length*12),3);
    geo.setAttribute('position',this.positions.setUsage(DynamicDrawUsage));
    const mat=new ShaderMaterial({
      name:'Road / dynamic penumbra',depthWrite:false,transparent:true,side:DoubleSide,forceSinglePass:true,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,toneMapped:false,
      uniforms:{amount:{value:1},contact:{value:new Float32Array([1,1,1,1])}},
      vertexShader:`
        attribute vec4 patchData;
        varying vec3 vPatch;
        uniform float amount;
        uniform vec4 contact;
        void main(){
          float strength=patchData.z;
          if(patchData.w>.5)strength*=amount;
          else if(patchData.w<-.5)strength*=contact[int(-patchData.w)-1];
          vPatch=vec3(patchData.xy,strength);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec3 vPatch;
        void main(){
          vec2 q=vPatch.xy*vPatch.xy;
          float a=vPatch.z*(1.-smoothstep(.16,1.,dot(q,q)));
          gl_FragColor=vec4(.012,.014,.021,a);
          #include <colorspace_fragment>
        }`
    });
    this.mesh=new Mesh(geo,mat);this.mesh.name='Road contact';
    this.mesh.frustumCulled=false;this.mesh.renderOrder=-2;root.add(this.mesh)
  }
  sync(pose,inv,shade=0){
    if(this.disposed)return;
    inv??=this._inverse.copy(this.mesh.parent.quaternion).invert();
    const {sun,cfg,positions,pieces}=this,{wheelbase,track,front,cg,radius}=cfg;
    const {wheels}=pose,y=this.mesh.parent.position.y,yaw=Number.isFinite(pose.yaw)?pose.yaw:0;
    const s=Math.sin(yaw),c=Math.cos(yaw);
    const scale=1/Math.max(.26,sun.y),lx=scale*(c*sun.x-s*sun.z),lz=scale*(s*sun.x+c*sun.z);
    const u=this.mesh.material.uniforms;
    u.amount.value=(1-shade)*clamp(sun.y*5);
    const base=y-cg;
    const fl=wheels?.[0]?.height??base,fr=wheels?.[1]?.height??base;
    const rl=wheels?.[2]?.height??base,rr=wheels?.[3]?.height??base;
    for(let i=0;i<4;i++){
      const w=wheels?.[i];
      u.contact.value[i]=w&&!w.grounded?clamp(1-((w.y-w.height-radius)||0)*8):1
    }
    // A translated car at the same attitude on level ground retains the
    // same local patch. Keep the position buffer untouched during idle.
    if(this.lastY===y&&this.fl===fl&&this.fr===fr&&this.rl===rl&&this.rr===rr&&
      this.lx===lx&&this.lz===lz&&this.lastYaw===yaw&&this.lastRotation.equals(inv))return;
    this.fl=fl;this.fr=fr;this.rl=rl;this.rr=rr;
    this.lx=lx;this.lz=lz;this.lastYaw=yaw;this.lastY=y;
    if(this.lastRotation)this.lastRotation.copy(inv);else this.lastRotation=inv.clone();
    const length=Math.hypot(lx,lz),alongX=length?lx/length:0,alongZ=length?lz/length:1;
    // Expand the four-corner interpolation once. Transform the road axes
    // into the car's local frame just three times for all patch vertices.
    const left=mix(rl-rr,fl-fr,front)/track,ahead=(fl+fr-rl-rr)*.5/wheelbase;
    const cross=(fl-fr-rl+rr)/(track*wheelbase),height=.5*mix(rl+rr,fl+fr,front)+this.lift-y;
    const up=this.up.set(0,1,0).applyQuaternion(inv);
    const side=this.side.set(c,0,-s).applyQuaternion(inv).addScaledVector(up,left);
    const forward=this.forward.set(s,0,c).applyQuaternion(inv).addScaledVector(up,ahead);
    const out=positions.array;
    let at=0;
    for(let j=0;j<pieces.length;j++){
      const o=pieces[j];
      let ax=o.a,az=0,bx=0,bz=o.b;
      if(o.wheel>=0&&o.h>0){
        // The lower edge of a tyre always touches its contact patch. A
        // translated square appears to float when the sun is low. Project
        // the radius and half width onto the axes of a swept silhouette.
        const width=o.a/1.32;
        const across=(Math.abs(alongX)*radius+Math.abs(alongZ)*width)*1.22;
        const along=radius*Math.sqrt(length*length+alongZ*alongZ)+Math.abs(alongX)*width;
        ax=across*alongZ;az=-across*alongX;bx=along*alongX;bz=along*alongZ
      }
      for(let k=0;k<4;k++){
        const x=o.x+(k&1?ax:-ax)+(k&2?bx:-bx)-lx*o.h;
        const z=o.z+(k&1?az:-az)+(k&2?bz:-bz)-lz*o.h;
        const h=height+cross*x*z;
        out[at++]=side.x*x+forward.x*z+up.x*h;
        out[at++]=side.y*x+forward.y*z+up.y*h;
        out[at++]=side.z*x+forward.z*z+up.z*h
      }
    }
    positions.needsUpdate=true
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()
  }
}
