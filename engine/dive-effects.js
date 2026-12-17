import {
  AdditiveBlending,BufferAttribute,BufferGeometry,Matrix4,Mesh,Plane,Points,Ray,ShaderMaterial,Vector2,Vector3,Vector4
} from 'three';
import {particleBatch} from './particles.js';
import {clamp,random} from './math.js';

const slot=value=>({value});
function checkLayer(n){
  if(!Number.isInteger(n)||n<0||n>31)throw RangeError('Water layer must be in [0,31]')
}

// A field owns only small CPU uniforms. Its filter, projected light,
// absorption and optional spotlight stay live across every consumer.
export class DiveField {
  constructor(volume,{filter=volume?.focus?.lighting?.filter,slots=0}={}){
    if(!volume?.uniforms?.saltUMap||volume.closed)throw TypeError('Expected a live Underwater volume');
    if(filter&&!/\btintAt\s*\(/.test(filter.header))throw TypeError('Expected a sun filter');
    if(!Number.isInteger(slots)||slots<0||slots>16)throw RangeError('Dive pulses need 0 to 16 slots');
    this.volume=volume;this.filter=filter||null;
    this.bursts=Array.from({length:slots},()=>new Vector4(0,0,0,-1));
    this.next=0;
    this.uniforms={...volume.uniforms,...filter?.uniforms,saltDiveNight:slot(0)};
    if(slots)this.uniforms.saltDiveBursts=slot(this.bursts);
    this.header=volume.header+'\n'+(filter?.header||'vec3 tintAt(vec3 p){return vec3(1.);}')+
      '\nuniform float saltDiveNight;\n'+(slots?`uniform vec4 saltDiveBursts[${slots}];
float saltDivePulse(vec3 p){
  float e=0.;
  for(int i=0;i<${slots};i++){
    vec4 a=saltDiveBursts[i];
    if(a.w>=0.){
      float d=distance(p,a.xyz);
      float crest=clamp(1.-abs(d-a.w*2.7)/(.41+.19*a.w),0.,1.);
      e+=crest*crest*(1.-smoothstep(.2,2.,a.w));
    }
  }
  return e;
}
`:'float saltDivePulse(vec3 p){return 0.;}\n')
  }
  emit(point){
    if(!this.bursts.length||!Number.isFinite(point?.x)||!Number.isFinite(point.y)||!Number.isFinite(point.z))return false;
    this.bursts[this.next].set(point.x,point.y,point.z,0);
    this.next=(this.next+1)%this.bursts.length;
    return true
  }
  update(dt,night=this.uniforms.saltDiveNight.value){
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(night)||night<0||night>1)throw RangeError('Invalid dive time or night fraction');
    this.uniforms.saltDiveNight.value=night;
    for(const p of this.bursts)if(p.w>=0&&(p.w+=dt)>2.25)p.w=-1;
    return this
  }
  clear(){
    for(const p of this.bursts)p.w=-1;
    this.next=0;return this
  }
}

const shared=`
uniform vec3 saltDiveMin,saltDiveMax;
uniform float drift,pixelHeight,coverage;
`;
const siltVertex=`
attribute vec4 seedA,seedB;
uniform vec4 spotPos,spotColor,spotCone;
varying vec2 disc;
varying vec3 energy;
void main(){
  gl_Position=vec4(2.,2.,2.,1.);disc=vec2(0.);energy=vec3(0.);
  vec3 p=mix(saltDiveMin,saltDiveMax,seedA.xyz);
  float t=drift*(.19+.23*seedB.w);
  p+=vec3(.143*sin(t+p.z*.8),.079*sin(.72*t+p.x),.116*cos(.63*t+p.x+p.z));
  vec4 view=viewMatrix*vec4(p,1.);
  float d=-view.z;
  if(d<.15||d>8.3)return;
  float radius=.00094+.0029*seedB.y*seedB.y;
  float pixel=(2.*d)/(projectionMatrix[1][1]*pixelHeight);
  float diameter=max(2.6*pixel,2.*radius+.004*(1.-smoothstep(.15,1.08,d)));
  vec4 clip=projectionMatrix*view;
  vec2 span=vec2(projectionMatrix[0][0],projectionMatrix[1][1])*diameter;
  if(any(greaterThan(abs(clip.xy),vec2(clip.w)+.5*abs(span))))return;
  float alpha=min(1.,radius*radius*4./(diameter*diameter))*coverage;
  alpha*=smoothstep(.15,.46,d)*(1.-smoothstep(3.1,8.3,d));
  vec3 lamp=vec3(0.);
  if(any(greaterThan(spotColor.rgb,vec3(0.)))){
    vec3 delta=p-spotPos.xyz;
    float len=max(.01,dot(delta,delta));
    float cone=smoothstep(0.,1.,dot(spotCone,vec4(delta*inversesqrt(len),1.)));
    lamp=spotColor.rgb*(cone*.12/(.57+len));
  }
  vec3 direct=saltWaterLight(p,.45)*tintAt(saltWaterEntry(p));
  vec3 tr=exp(-saltUSigma*length(view.xyz));
  float flash=sin(4.1*t+seedB.x*41.);
  vec3 diffuse=vec3(.02,.057,.082)*(.12+.099*saltUEnergy.b);
  energy=tr*(diffuse+.38*(direct+lamp))*alpha*(.42+.59*flash*flash);
  disc=position.xy*2.;
  gl_Position=clip;
  gl_Position.xy+=position.xy*span;
}`;
const siltFragment=`
varying vec2 disc;
varying vec3 energy;
void main(){
  float edge=max(0.,1.-dot(disc,disc));
  gl_FragColor=vec4(energy,edge*edge);
  #include <colorspace_fragment>
}`;
const planktonVertex=`
varying vec3 vGlow;
void main(){
  float id=fract(float(gl_VertexID)*.75487766);
  vec3 p=mix(saltDiveMin,saltDiveMax,position);
  p+=vec3(.36*sin(.34*drift+p.y),.1*sin(drift*.56+p.x),.24*cos(.32*drift+p.x));
  vec4 v=viewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*v;
  gl_PointSize=1.;vGlow=vec3(0.);
  float d=-v.z;
  if(d<=.15||d>=11.){gl_Position=vec4(2.,2.,2.,1.);return;}
  d=max(.16,d);
  float alive=saltDivePulse(p);
  float cycle=.5+.5*sin(p.z*17.+drift*1.52+12.*id);
  float rim=smoothstep(.15,.43,d)*(1.-smoothstep(3.,11.,d));
  float r=(.0028+.0064*id+.027*alive)*pixelHeight/d;
  gl_PointSize=clamp(r,1.,19.);
  vec3 ray=saltWaterLight(p,1.3)*tintAt(saltWaterEntry(p));
  vec3 star=vec3(.08,.55,.83)*(cycle*cycle*cycle*.79*saltDiveNight+alive*(1.9+3.1*saltDiveNight));
  vGlow=(ray*.098+star)*(.11+.61*id)*rim*min(r,1.)*coverage;
}`;
const planktonFragment=`
varying vec3 vGlow;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float q=max(0.,1.-dot(p,p));
  gl_FragColor=vec4(vGlow*q*q,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function points(count,seed){
  const next=random(seed),data=new Uint16Array(count*3);
  for(let i=0;i<data.length;i++)data[i]=next()*65535;
  return new BufferGeometry().setAttribute('position',new BufferAttribute(data,3,true))
}

// Six-byte point seeds for far glints, sixteen-byte instanced quads
// for flecks near the lens. Time and coverage do not dirty attributes.
export class DiveParticles {
  constructor(field,{style='silt',bounds=[-4,-3,-4,4,0,4],count=1200,seed=197,layer=0}={}){
    if(!(field instanceof DiveField)||field.volume.closed)throw TypeError('Expected a live DiveField');
    if(style!=='plankton'&&style!=='silt')throw RangeError('Unknown particle style');
    if(!Number.isInteger(count)||count<=0||count>1000000||!Number.isInteger(seed))throw RangeError('Invalid particle budget or seed');
    if(!bounds||bounds.length!==6||!bounds.every(Number.isFinite)||!(bounds[0]<bounds[3]&&bounds[1]<bounds[4]&&bounds[2]<bounds[5]))
      throw RangeError('Expected increasing XYZ bounds');
    checkLayer(layer);
    this.field=field;this.count=count;this.closed=false;
    const quad=style==='silt';
    const uniforms={...field.uniforms,drift:slot(0),pixelHeight:slot(1080),coverage:slot(1),
      saltDiveMin:slot(new Vector3().fromArray(bounds)),saltDiveMax:slot(new Vector3().fromArray(bounds,3))};
    if(quad)for(const name of ['spotPos','spotColor','spotCone'])uniforms[name]??=slot(new Vector4(0,0,0,0));
    const material=new ShaderMaterial({uniforms,name:'Salt '+style,transparent:true,blending:AdditiveBlending,
      depthWrite:false,toneMapped:!quad,vertexShader:field.header+shared+(quad?siltVertex:planktonVertex),
      fragmentShader:quad?siltFragment:planktonFragment});
    const geo=quad?particleBatch(count,seed):points(count,seed);
    this.mesh=quad?new Mesh(geo,material):new Points(geo,material);
    this.mesh.name=material.name;this.mesh.layers.set(layer);this.mesh.frustumCulled=false;
    this.bytes=quad?16*count+geo.index.array.byteLength+geo.attributes.position.array.byteLength:6*count
  }
  update(time,height,coverage=1,count=this.count){
    if(this.closed)return this;
    if(!Number.isFinite(time)||!Number.isFinite(height)||height<=0||!Number.isFinite(coverage)||coverage<0||coverage>1||
      !Number.isInteger(count)||count<0||count>this.count)throw RangeError('Invalid particle update');
    const {mesh}=this,u=mesh.material.uniforms;
    u.drift.value=time;u.pixelHeight.value=height;u.coverage.value=coverage;
    if(mesh.isPoints)mesh.geometry.setDrawRange(0,count);
    else mesh.geometry.instanceCount=count;
    mesh.visible=coverage>0&&count>0;
    return this
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()
  }
}

// The first large bubbles reach the surface before the smaller ones.
// Approximate one arrival per plume from its mean delay and terminal speed.
// Age lives in the same uniforms as the renderer, so a cut cancels the ring.
export function bubbleRings(wake,field,dt,{radius=.243,strength=.0027,speed=.33}={}){
  if(!Number.isFinite(dt)||dt<0||!(radius>0&&speed>0&&Number.isFinite(radius+speed+strength)))throw RangeError('Invalid bubble arrival');
  if(!wake.active||dt<=0)return 0;
  const u=wake.uniforms,slots=u.plumes.value,level=u.surface.value.x;
  const lag=.5*u.burst.value.z+.18;
  let rings=0;
  for(let i=0;i<slots.length;i++){
    const p=slots[i];
    if(p.w<0)continue;
    const at=lag+Math.max(0,level-p.y-.041)/speed;
    if(at<=wake.life&&p.w<at&&p.w+dt>=at&&field.impact(p.x,p.z,radius,strength))rings++
  }
  return rings
}


// Camera-relative plume source. Keep a safe clearance from the surface
// and walls. A full wake pool retries at the next simulation step.
export class DiveBreath {
  constructor(wake,line,{first=.57,period=2.76,variation=.31,offset=[.126,-.094,-.49],inset=.18,depth=.237}={}){
    if(!wake?.uniforms?.plumes||wake.closed||!line?.bounds||line.level!==wake.uniforms.surface.value.x)
      throw TypeError('Expected a live wake and matching Waterline');
    const [x,z,a,b]=line.bounds;
    if(![first,period,variation,inset,depth].every(Number.isFinite)||first<0||period<=variation||variation<0||
       inset<0||inset*2>Math.min(a-x,b-z)||depth<=0||offset?.length!==3||!offset.every(Number.isFinite))
      throw RangeError('Invalid breath timing or placement');
    this.wake=wake;this.line=line;this.point=new Vector3();this.offset=new Vector3(...offset);this.pose=new Matrix4();
    this.first=first;this.period=period;this.variation=variation;this.inset=inset;this.depth=depth;
    this.remaining=first;this.wet=false
  }
  reset(){
    this.wake.clear();this.remaining=this.first;this.wet=false;return this
  }
  update(camera,time,dt){
    if(!Number.isFinite(time)||!Number.isFinite(dt)||dt<0)throw RangeError('Invalid breath update');
    const {line,point,wake,inset}=this;
    if(!line.underwater){
      if(this.wet)this.reset();
      return false
    }
    this.wet=true;this.remaining-=dt;
    if(this.remaining>0||line.eye>=-this.depth)return false;
    const [x,z,a,b]=line.bounds;
    point.copy(this.offset).applyMatrix4(this.pose.copy(camera.matrixWorldInverse).invert());
    const pad=Math.min(line.depth*.49,.096);
    point.y=clamp(point.y,line.level-line.depth+pad,line.level-pad);
    point.x=Math.max(x+inset,Math.min(a-inset,point.x));
    point.z=Math.max(z+inset,Math.min(b-inset,point.z));
    if(!wake.emit(point))return false;
    this.remaining=this.period+this.variation*Math.sin(time*7.7);
    return true
  }
}

// Only valid if an opaque surface separates closed volumes. Leave both
// scene layers active on a crossing. Independent effects keep their bits.
export function waterlineLayers(camera,line,{dry=0,wet=2,margin=.18}={}){
  checkLayer(dry);checkLayer(wet);
  if(dry===wet||!Number.isFinite(margin)||margin<0)throw RangeError('Invalid water layer split');
  const submerged=line.underwater&&line.fraction===1&&line.eye< -margin;
  if(submerged)camera.layers.disable(dry);else camera.layers.enable(dry);
  if(!line.fraction&&line.eye>margin)camera.layers.disable(wet);else camera.layers.enable(wet);
  return submerged
}

export function waterlineDroplets(drops,line){
  if(!/\bsaltDroplets\s*\(/.test(drops?.glsl)||!/\bsaltUnder\s*\(/.test(line?.header))throw TypeError('Expected Droplets and Waterline');
  return {
    uniforms:{...drops.uniforms,...line.uniforms},
    glsl:line.header+'\n'+drops.glsl.replace(/\bsaltDroplets\s*\(/g,'saltBeads(')+`
vec4 saltDroplets(vec2 uv){
  float wet=saltUnder(uv);
  vec4 beads=saltBeads(uv);
  float edge=4.*wet*(1.-wet);
  return vec4(beads.xy*(1.-wet)+vec2(0.,edge*.005),
              mix(beads.z,.978,wet)-edge*.11,beads.w*(1.-wet)+.008*edge);
}`
  }
}

// Advance near-plane coverage once. Exposure history must not blend the
// two media. A cut seeds the state silently and does not create an exit.
export function trackWaterline(camera,line,dt,cut=false,drops=null,lens=null){
  const wet=line.underwater;
  line.update(camera,dt,cut);
  if(cut||wet===line.underwater)return false;
  lens?.temporal?.reset();
  if(drops){
    if(line.underwater)drops.clear();
    else{drops.splash(.196,.655,.96);drops.splash(.785,.358,1.37)}
  }
  return true
}

// Project display NDC back through the active lens. Reuse a world-space
// point for the wave solver, a sound event and any local schools.
export class WaterPointer {
  constructor(){
    this.point=new Vector3();this.local=new Vector3();this.normal=new Vector3();
    this.plane=new Plane();this.ray=new Ray();this.pointer=new Vector2();this.pose=new Matrix4()
  }
  set(camera,ndc,lens=null){
    if(!Number.isFinite(ndc?.x)||!Number.isFinite(ndc.y))throw RangeError('Expected finite NDC');
    if(!camera?.isPerspectiveCamera&&!camera?.isOrthographicCamera)throw TypeError('Expected a camera');
    camera.updateWorldMatrix(true,false);
    // Three removes camera scale for rendering. Use the same view to
    // unproject taps when the camera is inside a scaled model hierarchy.
    const pose=this.pose.copy(camera.matrixWorldInverse).invert();
    const p=lens?lens.sourceNDC(ndc,this.pointer):ndc;
    const {origin,direction}=this.ray,m=camera.matrixWorldInverse.elements;
    this.normal.set(-m[2],-m[6],-m[10]).normalize();
    if(camera.isPerspectiveCamera){
      origin.setFromMatrixPosition(pose);
      direction.set(p.x,p.y,.5).applyMatrix4(camera.projectionMatrixInverse).applyMatrix4(pose).sub(origin).normalize()
    }else{
      origin.set(p.x,p.y,camera.projectionMatrix.elements[14]).applyMatrix4(camera.projectionMatrixInverse).applyMatrix4(pose);
      direction.set(0,0,-1).transformDirection(pose)
    }
    return this
  }
  at(target,{horizontal=false,range=Infinity}={}){
    if(!(range>0))throw RangeError('Invalid projection range');
    const {plane,normal,point,ray}=this;
    if(horizontal)plane.normal.set(0,1,0);else plane.normal.copy(normal);
    plane.constant=-plane.normal.dot(target);
    if(!ray.intersectPlane(plane,point)||point.distanceTo(ray.origin)>range)point.copy(target);
    return point
  }
  disturb(school,radius){
    return school.disturb(school.root.worldToLocal(this.local.copy(this.point)),radius)
  }
  splash(line,ripples,wake,{distance=1.43,radius=.312,height=.034,inset=.04}={}){
    if(![distance,radius,height,inset].every(Number.isFinite)||distance<=0||radius<=0||inset<0)
      throw RangeError('Invalid water interaction');
    const [x,z,a,b]=line.bounds,{point,plane,ray}=this;
    if(line.underwater){
      const dx=Math.min(.17,(a-x)*.49),dz=Math.min(.18,(b-z)*.49),dy=Math.min(.19,line.depth*.49);
      ray.at(distance,point);
      point.set(clamp(point.x,x+dx,a-dx),clamp(point.y,line.level-line.depth+dy,line.level-dy),clamp(point.z,z+dz,b-dz));
      return wake?.emit(point)?'bubble':null
    }
    plane.normal.set(0,1,0);plane.constant=-line.level;
    if(!ray.intersectPlane(plane,point)||point.x<x+inset||point.x>a-inset||point.z<z+inset||point.z>b-inset)return null;
    return ripples.displace(point.x,point.z,radius,height)?'wave':null
  }
}

// A wading or swimming actor pushes alternating points behind its feet.
// Fade as it descends and preserve a distinct impulse on first contact.
export class SwimmerWake {
  constructor(ripples,{bed,interval=.158,radius=.258,strength=.00552,depth=.8}={}){
    if(!ripples?.impact||![bed,interval,radius,strength,depth].every(Number.isFinite)||interval<=0||radius<=0||depth<=0)
      throw RangeError('Invalid swimmer wake');
    this.ripples=ripples;this.bed=bed;this.interval=interval;
    this.radius=radius;this.strength=strength;this.depth=depth;this.reset()
  }
  reset(contact=false){
    this.contact=!!contact;this.speed=0;this.remaining=0;return this
  }
  update(rig,time,dt){
    if(!Number.isFinite(time)||!Number.isFinite(dt)||dt<0)throw RangeError('Invalid swimmer time');
    const f=rig.feet,{x:vx,z:vz}=rig.velocity;
    const wet=rig.immersion>.035,change=wet===this.contact?0:wet?1:-1;
    const speed=this.speed=Math.hypot(vx,vz);
    if(change>0)this.ripples.impact(f.x,f.z,.658,.005);
    if(wet&&speed>.14&&(this.remaining-=dt)<=0){
      const cross=.252*Math.cos(time*7.7)/speed,g=.284/speed;
      const gain=this.strength*clamp((f.y-this.bed)/this.depth);
      if(gain)this.ripples.impact(f.x-vx*g-cross*vz,f.z-vz*g+cross*vx,this.radius,gain);
      this.remaining=this.interval
    }
    this.contact=wet;
    return change
  }
}
