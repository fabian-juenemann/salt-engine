import {
  AdditiveBlending,BufferGeometry,Color,DataTexture,DoubleSide,Float32BufferAttribute,FloatType,
  FrontSide,GLSL3,Group,InstancedBufferGeometry,InstancedInterleavedBuffer,InterleavedBufferAttribute,
  Matrix3,Matrix4,Mesh,NearestFilter,OrthographicCamera,RGBAIntegerFormat,Scene,ShaderMaterial,Sphere,
  UnsignedShortType,Vector2,Vector3,Vector4,WebGLRenderTarget
} from 'three';
import {TAU,clamp,random,smooth} from './math.js';
import {View} from './visibility.js';
import {fishShape,wakeShape,swimVertex,fishFragment,wakeFragment,poseFragment} from './fish.js';

const forms={ring:[.205,.19,.038,.053],ribbon:[.154,.114,.116,.232],vortex:[.16,.411,.087,.028]};
const u=value=>({value});
const duration=1.84,attack=.56;
function range(label,v,a=0,b=1e6){
  if(!Number.isFinite(v)||v<a||v>b)throw RangeError('Invalid '+label);
  return v
}
function point(p){
  if(!p||![p.x??p[0],p.y??p[1],p.z??p[2]].every(n=>Number.isFinite(n)&&Math.abs(n)<1e9))
    throw TypeError('Expected a finite local point');
  return p
}
function shape(name,spread){
  if(!Object.hasOwn(forms,name))throw RangeError('Unknown school formation');
  const [x,y,z,w]=forms[name];
  return new Vector4(x*spread,y*spread,z,w)
}

// Bound each pulse only over the distances this sector can reach. Its lateral
// displacement is at most 2.65 * d * (1-d)^2 in softened radius units, with
// a peak at d = 1/3. Account for the 1/16 core. Following pulses operate
// on the displaced positions, so expand the sphere in shader order.
function displacedReach(reach,x,y,z,q){
  for(let i=0;i<3;i++){
    const power=q.force.value.getComponent(i);
    if(!power)continue;
    const a=q.source.value[i],r=a.w,d=Math.hypot(x-a.x,y-a.y,z-a.z);
    if(d>=reach+r)continue;
    const t=clamp(1/3,(d-reach)/r,Math.hypot((d+reach)/r,.0625));
    reach+=2.65*r*power*t*(1-t)*(1-t)
  }
  return reach
}

// The sorted phase intervals give conservative moving sector bounds. A low-discrepancy
// disk spreads neighbors across lanes without per-frame sorting or a neighbor search.
function spawn(count,seed,capacity){
  const next=random(seed),data=new Uint16Array(capacity*8);
  const a=next(),b=next();
  const pack=x=>Math.round(x*65535);
  for(let i=0;i<count;i++){
    const j=i*8,t=TAU*((i*.7548776662+a)%1);
    const r=i?Math.sqrt((i*.5698402910+b)%1):0;
    data[j]=i?pack((i+.31*(next()-.5))/count):0;
    data[j+1]=pack(.5+.5*r*Math.cos(t));
    data[j+2]=pack(.5+.5*r*Math.sin(t));
    data[j+3]=pack(i?next():.82);
    for(let k=4;k<8;k++)data[j+k]=pack(next())
  }
  return data
}

function materials(uniforms,step=0,sectors=0){
  const blocks=[],programs=[];
  for(let tier=0;tier<=3;tier++){
    const wake=tier===3,split=step&&tier===2;
    const block=step?new Float32Array(sectors*4):null;
    blocks.push(block);
    const state={...uniforms,block:u(block),maskRange:u(new Vector2(0,1)),trailPower:u(0)};
    const make=(mask=false,side=DoubleSide)=>new ShaderMaterial({
      name:wake?'Salt caudal wake':'Salt school '+tier,side,forceSinglePass:true,
      defines:{...(wake?{WAKE:1}:{LEVEL:tier}),...(step?{SECTOR_SIZE:step,SECTORS:sectors}:{}),...(mask?{COVERAGE:1}:{})},
      uniforms:state,vertexShader:swimVertex,fragmentShader:wake?wakeFragment:fishFragment,
      ...(wake?{transparent:true,blending:AdditiveBlending,depthWrite:false}:{})
    });
    // The usual opaque draw contains no discard. The complementary coverage
    // shader is used only while two detail meshes overlap. Both can prewarm.
    programs.push(wake?[make()]:split?[make(false,FrontSide),make(),make(true,FrontSide),make(true)]:[make(),make(true)])
  }
  return {blocks,programs}
}

function bind(mesh,tier,fade){
  const groups=mesh.geometry.groups,offset=fade&&tier!==3?groups.length:0;
  for(let i=0;i<groups.length;i++)groups[i].materialIndex=i+offset
}
function beforeDraw(renderer,scene,camera,geometry,material){
  const uniforms=material.uniforms;
  if(material.defines.SECTOR_SIZE){
    // Use the active camera, including sub-views and projection jitter.
    uniforms.projectView.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    uniforms.worldNormal.value.getNormalMatrix(this.matrixWorld)
  }else if(material.defines.COVERAGE||material.defines.WAKE){
    const mask=this.userData.coverage;
    if(material.defines.WAKE)uniforms.trailPower.value=mask.x;
    else uniforms.maskRange.value.copy(mask);
    material.uniformsNeedUpdate=true
  }
}

function makeMesh(shape,buffer,programs,bounds){
  const g=new InstancedBufferGeometry();
  g.setIndex(shape.index);g.attributes={...shape.attributes};
  if(buffer){
    g.setAttribute('schoolA',new InterleavedBufferAttribute(buffer,4,0,true));
    g.setAttribute('schoolB',new InterleavedBufferAttribute(buffer,4,4,true))
  }
  g.instanceCount=buffer?.count??0;g.boundingSphere=bounds;
  // Closed body first, open fins second. Only the large cached far batch
  // amortizes the second draw for back-face rejection on the body.
  if(programs.length===4){
    let cut=0;
    while(cut<g.index.count&&!g.attributes.mark.getX(g.index.array[cut]))cut+=3;
    g.addGroup(0,cut,0);g.addGroup(cut,g.index.count-cut,1)
  }else g.addGroup(0,g.index.count,0);
  const mesh=new Mesh(g,programs);
  mesh.name=programs[0].name;mesh.frustumCulled=false;mesh.visible=false;
  mesh.userData.noBake=true;mesh.userData.coverage=new Vector2(0,1);
  mesh.onBeforeRender=beforeDraw;
  return mesh
}

function packet(root,shapes,data,start,end,raw){
  const first=data[start*8]*TAU/65535,last=data[(end-1)*8]*TAU/65535;
  const bounds=new Sphere();
  let meshes=null;
  if(raw){
    const buffer=new InstancedInterleavedBuffer(data.subarray(start*8,end*8),8,1);
    meshes=shapes.map((g,i)=>makeMesh(g,buffer,raw.programs[i],bounds));root.add(...meshes)
  }
  return {start,count:end-start,bounds,center:.5*(first+last),width:.5*(last-first),meshes,
    weights:[0,0,0],from:[0,0,0],tier:-1,elapsed:0}
}

// Optional for dense schools. One texture lookup pair per animal in a small
// full-precision pose pass, then one sector descriptor per emitted block.
// No per-fish JS loop, compaction buffer or readback. The renderer is borrowed.
class PoseCache{
  constructor(renderer,data,uniforms,shapes,root,step,sectors){
    this.renderer=renderer;this.step=step;
    const rows=data.length/(256*4);
    const starts=this.starts=new DataTexture(data,256,rows,RGBAIntegerFormat,UnsignedShortType);
    starts.internalFormat='RGBA16UI';starts.needsUpdate=true;
    const target=this.target=new WebGLRenderTarget(128,rows,{count:3,type:FloatType,depthBuffer:false,
      minFilter:NearestFilter,magFilter:NearestFilter});
    this.scene=new Scene();this.camera=new OrthographicCamera(-1,1,1,-1,.1,10);
    const g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
    const compose=new ShaderMaterial({name:'Salt school pose cache',glslVersion:GLSL3,depthWrite:false,
      depthTest:false,uniforms:{...uniforms,starts:u(starts)},fragmentShader:poseFragment,
      vertexShader:'void main(){gl_Position=vec4(position,1.);}'});
    this.tri=new Mesh(g,compose);this.tri.frustumCulled=false;this.scene.add(this.tri);
    const bindings={...uniforms,worldNormal:u(new Matrix3()),projectView:u(new Matrix4())};
    for(let i=0;i<3;i++)bindings['pose'+i]=u(target.textures[i]);
    this.palette=materials(bindings,step,sectors);
    this.meshes=shapes.map((shape,k)=>makeMesh(shape,null,this.palette.programs[k],new Sphere()));
    root.add(...this.meshes);
    this.used=new Int32Array(4);this.fading=new Uint8Array(4);
    this.dirty=true;
    // Stage can draw a paused view from its own restored event handler,
    // registered before this school. Invalidate as soon as the context is lost.
    this.invalidate=()=>{this.dirty=true};
    renderer.domElement.addEventListener('webglcontextlost',this.invalidate)
  }
  clear(){this.used.fill(0);this.fading.fill(0)}
  queue(k,p,start,end,fade){
    const data=this.palette.blocks[k],i=this.used[k]++*4;
    data[i]=p.start;data[i+1]=p.count;data[i+2]=start;data[i+3]=end;
    if(fade)this.fading[k]=1
  }
  finish(stats){
    let padding=0;
    for(let k=0;k<4;k++){
      const m=this.meshes[k],g=m.geometry;
      m.visible=!!this.used[k];g.instanceCount=this.used[k]*this.step;
      if(!m.visible)continue;
      bind(m,k,this.fading[k]);
      stats.draws+=g.groups.length;stats.triangles+=g.index.count*g.instanceCount/3;
      padding+=g.instanceCount
    }
    stats.padding=padding-stats.submitted-stats.wakes;
    if(!stats.visible||!this.dirty)return;
    const r=this.renderer;
    if(r.getContext().isContextLost())return;
    const prior=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
    const auto=r.autoClear,xr=r.xr.enabled;
    try{
      r.xr.enabled=false;r.autoClear=false;r.setRenderTarget(this.target);
      r.render(this.scene,this.camera);
      stats.posePasses=1;stats.draws++;stats.triangles++;this.dirty=false
    }finally{
      r.setRenderTarget(prior,face,mip);r.autoClear=auto;r.xr.enabled=xr
    }
  }
  dispose(){
    this.renderer.domElement.removeEventListener('webglcontextlost',this.invalidate);
    this.starts.dispose();this.target.dispose();this.tri.geometry.dispose();this.tri.material.dispose();
    for(const mesh of this.meshes){mesh.removeFromParent();mesh.geometry.dispose()}
  }
}

function blend(p,tier,dt,fade,cut){
  if(p.tier!==tier){
    if(p.tier===-1)cut=true;
    p.tier=tier;p.elapsed=0;
    for(let k=0;k<3;k++)p.from[k]=p.weights[k]
  }
  p.elapsed=cut?fade:Math.min(fade,p.elapsed+dt);
  const t=p.elapsed===fade?1:smooth(0,fade,p.elapsed);
  for(let k=0;k<3;k++)p.weights[k]=p.from[k]*(1-t)+(k===tier?t:0)
}

// One bounded analytic flow field per school. Local coordinates, right-handed,
// Y up. pose() mirrors just the requested animal for cameras or gameplay probes.
export class FishSchool{
  #data;#view=new View();#sectors=[];#uniforms;#levels;#spread;#phase;#omega;#hz;#fade;#wake;
  #start;#goal;#at=0;#duration=0;#times=new Float64Array(3).fill(-Infinity);
  #slope=new Vector4(0,0,0,0);#taperStart;#taperEnd;#taperSlope=0;
  #disposed=false;#hadCamera=false;#initial;#cache=null;#palette;
  constructor({
    count=512,seed=70,radius=4.5,size=.28,speed=.65,beatHz=clamp(.82*speed/size,.58,3.8),spread=1,phase=0,
    formation='ring',sectors=Math.min(40,Math.ceil(count/56)),lodPixels=[226,48],fade=.19,
    wake=0,back=0x136382,stripe=0xffbd30,fin=0xec7218,haze=0x145471,turbidity=.066,
    sun=[-.32,.82,.49],lightPower=1,caustics=1,cacheRenderer=null
  }={}){
    if(!Number.isInteger(count)||count<1||count>65536)throw RangeError('Expected 1 to 65536 fish');
    if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw RangeError('Expected a uint32 seed');
    if(!Number.isInteger(sectors)||sectors<1||sectors>Math.min(96,count))throw RangeError('Invalid sector count');
    this.radius=range('radius',radius,.001);
    this.size=range('size',size,.0001,radius*2);
    this.#omega=range('speed',speed,.00001,radius*20)/radius;
    this.#hz=range('beat rate',beatHz,.01,25);
    this.#spread=range('spread',spread,0,1.6);this.#phase=range('phase',phase,-1e9,1e9)%TAU;
    this.#fade=range('fade',fade,0,4);this.wake=wake;
    this.#goal=shape(formation,spread);this.#start=this.#goal.clone();
    this.#taperStart=this.#taperEnd=formation==='vortex' ? .226*spread : 0;
    this.formation=this.#initial=formation;
    if(!Array.isArray(lodPixels)||lodPixels.length!==2||!(lodPixels[0]>lodPixels[1]))throw RangeError('Expected two decreasing pixel thresholds');
    this.#levels=[{minPixels:range('near threshold',lodPixels[0])},{minPixels:range('middle threshold',lodPixels[1])},{minPixels:0}];
    point(sun);
    const light=new Vector3(sun.x??sun[0],sun.y??sun[1],sun.z??sun[2]);
    if(light.lengthSq()<1e-12)throw RangeError('Expected a light direction');
    const uniforms=this.#uniforms={
      course:u(new Vector4(radius,size,this.#omega,spread)),clockPhase:u(new Vector4()),
      form:u(this.#goal.clone()),formRate:u(new Vector4(0,0,0,0)),taper:u(new Vector2()),
      source:u(Array.from({length:3},()=>new Vector4(0,0,0,1))),force:u(new Vector3()),forceRate:u(new Vector3()),
      backColor:u(new Color(back)),stripeColor:u(new Color(stripe)),finColor:u(new Color(fin)),
      sun:u(light.normalize()),haze:u(new Color(haze)),turbidity:u(range('turbidity',turbidity)),
      lightPower:u(range('light power',lightPower,0,100)),caustics:u(range('caustics',caustics,0,2))
    };
    this.root=new Group();this.root.name='FishSchool';this.root.userData.noBake=true;
    this.count=count;this.elapsed=0;
    const caps=cacheRenderer?.capabilities;
    const cache=!!(cacheRenderer?.isWebGLRenderer&&caps?.isWebGL2&&caps.maxVertexTextures>=3&&
      caps.maxVertexUniforms>=128&&caps.maxTextureSize>=512&&cacheRenderer.extensions.has('EXT_color_buffer_float'));
    const capacity=cache?128*Math.ceil(count/128):count;
    const data=this.#data=spawn(count,seed,capacity),shapes=[fishShape(0),fishShape(1),fishShape(2),wakeShape()];
    if(cache)this.#cache=new PoseCache(cacheRenderer,data,uniforms,shapes,this.root,Math.ceil(count/sectors),sectors);
    this.#palette=this.#cache?.palette??materials(uniforms);
    let shapeBytes=0;
    for(const g of shapes){
      shapeBytes+=g.index.array.byteLength;
      for(const a of Object.values(g.attributes))shapeBytes+=a.array.byteLength
    }
    for(let i=0;i<sectors;i++){
      const lo=Math.floor(count*i/sectors),hi=Math.floor(count*(i+1)/sectors);
      this.#sectors.push(packet(this.root,shapes,data,lo,hi,cache?null:this.#palette))
    }
    this.stats={count,sectors,cached:cache,seedBytes:data.byteLength,shapeBytes,poseBytes:cache?capacity*48:0,
      visible:0,submitted:0,near:0,middle:0,far:0,wakes:0,culledSectors:0,transitions:0,triangles:0,
      draws:0,padding:0,posePasses:0};
    if(cache)this.#motion(0);else this.seek(0)
  }
  get wake(){return this.#wake}
  set wake(value){this.#wake=range('wake opacity',value,0,1)}
  #assert(){if(this.#disposed)throw Error('FishSchool is disposed')}
  setFormation(name,seconds=2){
    this.#assert();
    const target=shape(name,this.#spread);
    this.#duration=range('formation time',seconds,0,1e4);
    const q=this.#uniforms;
    this.#start.copy(q.form.value);this.#goal.copy(target);
    this.#taperStart=q.taper.value.x;this.#taperEnd=name==='vortex' ? .226*this.#spread : 0;
    // Retain tangential velocity when the user interrupts a change. Bound its
    // influence when a very short transition is followed by a much longer one.
    const speed=Math.hypot(q.formRate.value.length(),q.taper.value.y);
    const gain=.62/Math.max(.62,speed*seconds);
    this.#slope.copy(q.formRate.value).multiplyScalar(gain);
    this.#taperSlope=q.taper.value.y*gain;
    this.#at=this.elapsed;this.formation=name;
    this.#motion(this.elapsed);
    return this
  }
  setLight(direction,power=this.#uniforms.lightPower.value,caustics=this.#uniforms.caustics.value){
    this.#assert();point(direction);
    const x=direction.x??direction[0],y=direction.y??direction[1],z=direction.z??direction[2];
    if(x*x+y*y+z*z<1e-12)throw RangeError('Expected a light direction');
    range('light power',power,0,100);range('caustics',caustics,0,2);
    const q=this.#uniforms;
    q.sun.value.set(x,y,z).normalize();q.lightPower.value=power;q.caustics.value=caustics;
    return this
  }
  // Reject a fourth simultaneous pulse instead of snapping an active displacement.
  disturb(localPoint,radius=this.radius*.44){
    this.#assert();point(localPoint);range('disturbance radius',radius,.0001,10*this.radius);
    const slot=this.#times.findIndex(t=>t+duration<=this.elapsed||t>this.elapsed);
    if(slot<0)return false;
    const p=localPoint;this.#times[slot]=this.elapsed;
    this.#uniforms.source.value[slot].set(p.x??p[0],p.y??p[1],p.z??p[2],radius);
    return true
  }
  #motion(time){
    if(this.#cache)this.#cache.dirty=true;
    this.elapsed=time;
    const q=this.#uniforms,w=this.#omega*time;
    q.clockPhase.value.set((this.#phase+w)%TAU,(2.7*w)%TAU,(time*this.#hz%32)*TAU,(time*.75)%TAU);
    const dt=this.#duration,f=dt?clamp((time-this.#at)/dt):1;
    const t=f*f*(3-2*f),rate=dt?6*f*(1-f)/dt:0;
    const h=f*(1-f)*(1-f)*dt,dh=time>=this.#at?(1-f)*(1-3*f):0;
    q.form.value.lerpVectors(this.#start,this.#goal,t).addScaledVector(this.#slope,h);
    q.formRate.value.subVectors(this.#goal,this.#start).multiplyScalar(rate).addScaledVector(this.#slope,dh);
    const width=this.#taperEnd-this.#taperStart;
    q.taper.value.set(this.#taperStart+width*t+this.#taperSlope*h,width*rate+this.#taperSlope*dh);
    for(let i=0;i<3;i++){
      const age=time-this.#times[i];
      const rise=age<attack,period=rise?attack:duration-attack;
      const t=clamp(rise?age/period:(duration-age)/period),u=t*(1-t);
      q.force.value.setComponent(i,t*t*t*(10+t*(6*t-15)));
      q.forceRate.value.setComponent(i,30*u*u*(rise?1:-1)/period);
    }
  }
  pose(index,out={position:new Vector3(),direction:new Vector3()},{unperturbed=false}={}){
    this.#assert();
    if(!Number.isInteger(index)||index<0||index>=this.count)throw RangeError('Invalid fish index');
    const a=this.#data,j=8*index,q=this.#uniforms;
    const f=q.form.value,g=q.formRate.value,clock=q.clockPhase.value,radius=this.radius;
    const drift=clock.y+TAU*a[j+6]/65535,sw=Math.sin(drift),cw=Math.cos(drift);
    const phi=clock.x+TAU*a[j]/65535+.021*sw*this.#spread;
    const s=Math.sin(phi),c=Math.cos(phi),s2=2*s*c,c2=c*c-s*s;
    const x=a[j+1]*2/65535-1+.085*sw,y=a[j+2]*2/65535-1+.075*cw,r=1+f.x*x+q.taper.value.x*y;
    const p=out.position,v=out.direction;
    p.set(s*r+f.z*s2,y*f.y+f.w*s2,c*r+f.z*c2).multiplyScalar(radius);
    const dw=this.#omega*2.7,rate=this.#omega+.021*dw*cw*this.#spread;
    const dr=g.x*x+.085*dw*cw*f.x+q.taper.value.y*y-.075*dw*sw*q.taper.value.x;
    const tx=c*r+2*f.z*c2,ty=2*f.w*c2,tz=-s*r-2*f.z*s2;
    v.set(tx*rate+s*dr+g.z*s2,ty*rate+g.y*y-.075*dw*sw*f.y+g.w*s2,tz*rate+c*dr+g.z*c2).multiplyScalar(radius);
    for(let i=0;!unperturbed&&i<3;i++){
      const force=q.force.value.getComponent(i);
      if(!force)continue;
      const source=q.source.value[i],dx=p.x-source.x,dy=p.y-source.y,dz=p.z-source.z;
      const reach=source.w,core=.0625*reach,d2=dx*dx+dy*dy+dz*dz+core*core;
      if(d2>=reach*reach)continue;
      // Escape across lanes instead of reversing the longitudinal velocity
      // on a head-on hit. A stable individual bias breaks the symmetry. Both
      // the lateral shift and its rotating basis contribute to the derivative.
      const d=Math.sqrt(d2),u=1-d/reach,k=2.65*u*u*force;
      const speed=(v.x*dx+v.y*dy+v.z*dz)/d;
      const b=2.65*u*(u*q.forceRate.value.getComponent(i)-2*speed/reach*force);
      const hand=a[j+4]<32768?-.34:.34;
      const shift=.66*(dx*s+dz*c)+hand*d;
      const change=.66*(v.x*s+v.z*c+(dx*c-dz*s)*rate)+hand*speed;
      const move=k*shift,slope=k*change+b*shift;
      p.x+=s*move;p.y+=.66*k*dy;p.z+=c*move;
      v.x+=s*slope+c*rate*move;v.y+=.66*(k*v.y+b*dy);v.z+=c*slope-s*rate*move
    }
    out.speed=v.length();
    v.set(v.x+.000001*tx,v.y+.000001*ty,v.z+.000001*tz).normalize();
    out.size=this.size*(.76+.48*a[j+3]/65535);
    return out
  }
  #select(camera,height,dt,cut){
    const view=this.#view,stats=this.stats,q=this.#uniforms;
    if(camera){
      this.root.updateWorldMatrix(true,false);view.update(camera,height,this.root.matrixWorld)
    }
    if(!this.#hadCamera)cut=true;
    this.#hadCamera=!!camera;
    stats.visible=stats.submitted=stats.culledSectors=stats.transitions=stats.draws=stats.triangles=0;
    stats.near=stats.middle=stats.far=stats.wakes=stats.padding=stats.posePasses=0;
    this.#cache?.clear();
    const f=q.form.value,r=this.radius;
    const spread=Math.hypot(1.085*Math.abs(f.x)+1.075*Math.abs(q.taper.value.x),1.075*f.y);
    const second=Math.hypot(f.z,f.w),disturbed=q.force.value.lengthSq()>0;
    for(const p of this.#sectors){
      const theta=q.clockPhase.value.x+p.center,s=Math.sin(theta),c=Math.cos(theta);
      const x=r*(s+2*f.z*s*c),y=r*2*f.w*s*c,z=r*(c+f.z*(c*c-s*s));
      const span=p.width+.021*this.#spread;
      // Chord lengths of first and second harmonics, lane variation, impact and body.
      const base=r*(2*Math.sin(Math.min(Math.PI,span)*.5)+2*second*Math.sin(Math.min(Math.PI*.5,span))+spread);
      const reach=disturbed?displacedReach(base,x,y,z,q):base;
      const bound=reach+this.size*(this.#wake?3.9:.94);
      p.bounds.center.set(x,y,z);p.bounds.radius=bound;
      if(camera&&(!(view.scale>0)||view.coverage(x,y,z,-bound)<-bound)){
        if(p.meshes)for(const m of p.meshes)m.visible=false;
        p.tier=-1;stats.culledSectors++;continue
      }
      const depth=camera&&!view.ortho?Math.max(view.near,view.distance(x,y,z)-reach*view.scale*.56):1;
      const pixels=camera ? .62*this.size*view.factor/depth : 0;
      const tier=camera?view.level(pixels,this.#levels,cut?-1:p.tier,.11):1;
      blend(p,tier,dt,this.#fade,cut);
      if(p.elapsed<this.#fade)stats.transitions++;
      stats.visible+=p.count;
      if(tier===0)stats.near+=p.count;else if(tier===1)stats.middle+=p.count;else stats.far+=p.count;
      let start=0;
      for(let k=0;k<4;k++){
        const wake=k===3;
        const weight=wake?this.#wake*(p.weights[0]+p.weights[1]*.46):p.weights[k];
        const active=weight>(wake ? .0001 : 0),m=p.meshes?.[k];
        if(m)m.visible=active;
        if(!active)continue;
        if(wake)stats.wakes+=p.count;else stats.submitted+=p.count;
        const lower=wake?weight:start,upper=start+weight,fade=!wake&&p.elapsed<this.#fade;
        if(m){
          m.userData.coverage.set(lower,upper);bind(m,k,fade);
          stats.draws++;stats.triangles+=m.geometry.index.count*p.count/3
        }else this.#cache.queue(k,p,lower,upper,fade);
        start=upper
      }
    }
    this.#cache?.finish(stats);
    return this
  }
  advance(dt){
    this.#assert();range('delta time',dt,0,1e9);
    if(dt)this.#motion(this.elapsed+dt);
    return this
  }
  update(dt,camera,pixelHeight=1080,{cut=false,viewDt=dt}={}){
    this.#assert();range('delta time',dt,0,1e9);range('view time',viewDt,0,1e9);
    range('pixel height',pixelHeight,1);
    if(dt)this.#motion(this.elapsed+dt);
    return this.#select(camera,pixelHeight,viewDt,cut||!viewDt)
  }
  reset(camera,pixelHeight=1080){
    this.#assert();this.#times.fill(-Infinity);
    this.setFormation(this.#initial,0);
    return this.seek(0,camera,pixelHeight)
  }
  seek(seconds,camera,pixelHeight=1080){
    this.#assert();range('time',seconds,0,1e9);range('pixel height',pixelHeight,1);
    this.#motion(seconds);
    return this.#select(camera,pixelHeight,0,true)
  }
  dispose(){
    if(this.#disposed)return;
    this.#disposed=true;this.root.removeFromParent();
    if(this.#cache){this.#cache.dispose();this.#cache=null}
    else for(const p of this.#sectors)for(const m of p.meshes){
      m.removeFromParent();m.geometry.dispose()
    }
    for(const row of this.#palette.programs)for(const material of row)material.dispose();
    this.#data=this.#palette=null;this.#sectors.length=0
  }
}
