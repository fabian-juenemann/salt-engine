import {
  BufferGeometry,Color,DoubleSide,Float32BufferAttribute,InstancedBufferAttribute,InstancedMesh,
  Matrix4,ShaderMaterial,Sphere,Vector2,Vector3,Vector4
} from 'three';
import {InstanceField} from './visibility.js';
import {lightGLSL,outputGLSL} from './lighting.js';
import {clamp,random,smooth,TAU} from './math.js';

const u=value=>({value});
const shape={
  rosette:{count:9,base:0x305331,tip:0x9eae43,bend:.054,detail:[[20,6],[9,2],[4,2]],pixels:[245,78,0]},
  sedge:{count:11,base:0x355623,tip:0xccad51,bend:.171,detail:[[5,1],[2,1],[1,1]],pixels:[211,75,0]}
};
function blades(kind,count,seed){
  const rnd=random(seed),items=[];
  for(let i=0;i<count;i++){
    const ring=i/count,a=.33+i*2.39996323+rnd()*.4;
    const common={sin:Math.sin(a),cos:Math.cos(a),phase:rnd()*TAU,color:rnd(),twist:rnd()*2-1};
    if(kind==='rosette'){
      items.push({...common,length:.37+rnd()*.141,spread:.88-.55*ring+rnd()*.16,
        lift:.49+.31*ring+rnd()*.12,drop:.33-.28*ring+rnd()*.09,width:.054+rnd()*.031})
    }else{
      items.push({...common,length:.29+rnd()*.24,spread:.035+rnd()*.162,offset:.019+rnd()*.077,
        width:.007+rnd()*.01,spin:rnd()*3})
    }
  }
  return items
}
// Lobed, rolled sections follow a midrib with independently controlled rise
// and tip drop. All levels evaluate the same curves, including the endpoints.
function rosette(p,t,x){
  const fan=Math.max(.004,Math.sin(Math.PI*t))**.69;
  const scallop=.971+.022*Math.cos(45*t+p.phase+x*.69)+.008*Math.cos(29*t-p.phase+x);
  const a=p.length;
  const w=x*fan*p.width*scallop;
  const curl=.18*Math.abs(x)+.22*x*x+.14*Math.sin(t*7.7+p.phase)+.081*x*Math.sin(22*t+p.phase+x*.89);
  const roll=t*(p.twist*1.12-.25);
  const front=a*(p.spread*t*(.65+.35*t)-.036*fan*x*x);
  const side=w*Math.cos(roll)+.035*p.twist*fan;
  const y=a*(p.lift*t*(1.93-.93*t)-p.drop*t*t*t)+w*Math.sin(roll)+Math.abs(w)*curl;
  return [front*p.cos-side*p.sin,y,front*p.sin+side*p.cos]
}
function sedge(p,t,x,reduction){
  const lean=p.offset+p.spread*t*t;
  const w=x*p.width*reduction*(1.-t*t)*(.8+.34*t);
  const turn=p.phase+t*p.spin;
  const side=p.twist*.048*t*t;
  return [p.cos*lean-p.sin*side+w*Math.cos(turn),
    t*(p.length-p.spread*.78*t*t),p.sin*lean+p.cos*side+w*Math.sin(turn)]
}
function geometry(items,kind,steps,cross,level){
  const pos=[],uv=[],feature=[],idx=[];
  const broad=kind==='rosette',count=broad?items.length:Math.ceil(items.length*[1,.82,.59][level]);
  for(let f=0;f<count;f++){
    const p=items[f];
    for(let i=0;i<=steps;i++){
      const t=i/steps;
      for(let j=0;j<=cross;j++){
        const x=j*2/cross-1,k=pos.length/3;
        pos.push(...(broad?rosette(p,t,x):sedge(p,t,x,[1,1.15,1.82][level])));
        uv.push(x,t);feature.push(p.phase,p.color);
        if(i<steps&&j<cross){
          const l=k+cross+1;idx.push(k,k+1,l);
          // Both vertices at a sedge tip coincide. The second triangle
          // would have zero area, even in the animated shadow pass.
          if(broad||i<steps-1)idx.push(l,k+1,l+1)
        }
      }
    }
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setAttribute('blade',new Float32BufferAttribute(feature,2));
  g.setIndex(idx);g.computeVertexNormals();g.computeBoundingSphere();
  return g
}

// Both the beauty pass and the dedicated shadow proxy use this deformation.
// Instance transforms remain static. All displacement is applied in world axes.
const vertex=`
attribute vec2 blade;
uniform vec3 foliageWind;
uniform float foliageTime,flex;
uniform vec4 brush;
#ifndef CAST_ONLY
varying vec3 vWorld,vNormalWorld;
varying vec4 vLeaf;
#ifdef PLANT_SHADOW
  uniform mat4 saltShadowVP;
  varying vec3 vLight;
#endif
#endif
void main(){
  mat4 bind=modelMatrix*instanceMatrix;
  vec3 root=bind[3].xyz;
  float scale=length(bind[1].xyz);
  vec3 local=mat3(bind)*position;
  float wave=sin(foliageTime*2.71-root.x*1.91-root.z*1.27);
  float fine=sin(foliageTime*5.31+root.z*3.13+blade.x+uv.y*1.2);
  float t=uv.y*uv.y;
  vec2 bend=foliageWind.xz*(.71+.28*wave+.19*fine);
  vec2 radial=root.xz-brush.xy;
  float d=length(radial);
  float touch=(1.-smoothstep(.0,brush.z,d))*brush.w;
  bend+=radial*(touch*1.75/max(.031,d));
  float press=.0;
  #ifdef HAS_TRAILS
    vec3 track=saltTrail(root.xz);
    press=track.z;
    if(press>0.){
      float dir=blade.x+1.6*root.x;
      vec2 drag=track.xy/max(1.,length(track.xy));
      bend+=mix(vec2(cos(dir),sin(dir)),drag,.62)*(1.28*press);
    }
  #endif
  vec2 displacement=flex*bend*t;
  local.xz+=scale*displacement;
  local.y*=1.-press*.79*uv.y;
  #ifdef HAS_TRAILS
    local.y-=saltTrailDepth*press;
  #endif
  local.y-=scale*t*flex*(abs(touch)*.38+.112*dot(foliageWind.xz,foliageWind.xz));
  vec3 P=root+local;
  #ifndef CAST_ONLY
    vec3 n=normalize(mat3(bind)*normal);
    vNormalWorld=normalize(vec3(n.x,n.y-dot(n.xz,bend)*uv.y*flex*3.,n.z));
    vWorld=P;
    vLeaf=vec4(uv,blade.y,.5+.5*sin(dot(root.xz,vec2(4.31,7.77))+blade.x*.57));
    #ifdef PLANT_SHADOW
      vLight=(saltShadowVP*vec4(P,1.)).xyz*.5+.5;
    #endif
  #endif
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}
`;
const depth=`
#ifdef PACK_SHADOW
#include <packing>
#endif
void main(){
  #ifdef PACK_SHADOW
    gl_FragColor=vec4(packDepthToRG(gl_FragCoord.z),0.,1.);
  #else
    gl_FragColor=vec4(1.);
  #endif
}
`;
const fragment=filter=>lightGLSL+(filter?.header||'')+`
varying vec3 vWorld,vNormalWorld;
varying vec4 vLeaf;
uniform vec3 bladeBase,bladeTip;
uniform float snowCover,thinness;
#ifdef PLANT_SHADOW
  precision highp sampler2DShadow;
  uniform sampler2DShadow saltDepth;
  uniform float saltShadowPower,saltShadowBias;
  varying vec3 vLight;
#endif
float occlusion(float tilt){
  #ifdef PLANT_SHADOW
    vec3 p=vLight;
    vec3 edge=abs(p-.5);
    float amount=1.-smoothstep(.42,.5,max(max(edge.x,edge.y),edge.z));
    p.z-=saltShadowBias+mix(.00086,.00011,abs(tilt));
    return 1.-(1.-textureLod(saltDepth,p,0.))*saltShadowPower*amount;
  #else
    return 1.;
  #endif
}
void main(){
  vec3 toEye=cameraPosition-vWorld;
  float dist=length(toEye);
  vec3 V=toEye/max(dist,.0001);
  vec3 N=normalize(vNormalWorld);
  N=dot(N,V)>0.?N:-N;
  float t=vLeaf.y,x=abs(vLeaf.x),age=vLeaf.z,tone=vLeaf.w;
  float dry=smoothstep(.57,.98,.44*age+.56*tone);
  vec3 base=mix(bladeBase,bladeTip,clamp(t*(.40+.24*age)+dry*.35,.0,1.));
  float ao=mix(.22,1.,smoothstep(.0,.8,t));
  float vein=.0;
  #ifdef BROAD_LEAF
    base*=.79+.41*tone;
    #ifdef CLOSE_LEAF
      float grain=noiseAt(vLeaf.xy*vec2(.51,1.91));
      float wax=noiseAt(vLeaf.xy*vec2(.083,.24)+age);
      float m=abs(vLeaf.x+.009*sin(25.*t+age));
      float d=max(.003,.71*fwidth(m));
      float mid=(.043-.039*t);
      float spine=1.-smoothstep(mid*.42,mid+d,m);
      // Secondary veins bend towards the tip. Their side branches taper
      // between adjacent ribs. Screen derivatives fade subpixel details.
      float run=t-m*(.103+.061*t)-.059*m*m;
      float branch=9.8*run+.095*sin(21.*run+age*7.)+.291*step(0.,vLeaf.x);
      float a=max(.008,.53*fwidth(branch));
      float branchDist=abs(fract(branch)-.5);
      float rib=(1.-smoothstep(.006,.021+a,branchDist))*(1.-m*m)*(1.-smoothstep(.12,.38,a));
      float root=14.1*m-2.41*branchDist+.34*sin(17.*m-branch*1.1)+.26*wax;
      float veinDist=abs(fract(root)-.5);
      float fade=1.-smoothstep(.17,.5,fwidth(root));
      float filament=(1.-smoothstep(.0,.116,veinDist))*(1.-smoothstep(.21,.5,branchDist))*fade;
      float cell=fract(5.3*branch+.85*veinDist+.21*sin(2.4*root)+grain*.19);
      float thread=(1.-smoothstep(.0,.14,abs(cell-.5)))*fade*(1.-smoothstep(.035,.12,a));
      vein=clamp(spine+rib*.69+filament*.19+thread*.095,0.,1.);
      float margin=smoothstep(.86,.998,m);
      float pleat=cos(branch*6.283)*(.6-.55*m);
      base*=.69+.24*wax+.34*grain;
      base=mix(base,vec3(.51,.48,.13),vein*.51+margin*.12);
      base*=1.-.19*pleat;
      // Procedural relief, in world units. The reciprocal tangent basis
      // follows the deforming surface without a tangent stream per blade.
      float relief=.0011*spine+.00044*rib+.00012*filament+.000082*grain-.00073*pleat;
      vec3 du=dFdx(vWorld),dv=dFdy(vWorld);
      vec3 gx=cross(dv,N),gy=cross(N,du);
      float area=dot(du,gx);
      vec3 grad=gx*dFdx(relief)+gy*dFdy(relief);
      N=normalize(N-sign(area)*grad/max(abs(area),1.e-10));
    #endif
  #else
    base=mix(base,vec3(.43,.285,.074),.45*dry);
    base*=.83+.25*tone+.22*(1.-x);
  #endif
  float powder=snowCover*smoothstep(.24,.91,abs(N.y)+.41*tone);
  base=mix(base,vec3(.76,.83,.9),powder);
  float nl=dot(N,saltSun);
  float light=occlusion(nl);
  float grazing=pow5(1.-sat(dot(V,N)));
  float forward=sat(-dot(V,saltSun));
  float trans=sat(-nl*.82+.20)*(.26+.91*sq(forward*forward))*thinness*(1.-.67*vein)*(1.-powder);
  vec3 ambient=mix(saltGround,saltZenith,.42+.45*abs(N.y))*.73+saltHorizon*.24;
  vec3 sun=saltEnergy*light;
  #ifdef PLANT_FILTER
    sun*=tintAt(vWorld);
  #endif
  vec3 lit=base*(ambient*ao+sun*((.27*sat(nl)+.034)*ao+trans*.396*ao));
  vec3 H=normalize(V+saltSun);
  float sheen=pow(sat(dot(N,H)),mix(31.,94.,saltWet));
  lit+=sun*sheen*(.023+.15*saltWet)*(1.-powder)*ao;
  lit+=grazing*(saltHorizon*.081+.057*sun*forward)*ao;
  gl_FragColor=vec4(airPerspective(lit,-V,dist)*saltExposure,1.);
`+outputGLSL+'\n}';

function makeCast(g,base,uniforms,defines,source,cache){
  const material=new ShaderMaterial({name:'Salt bent vegetation shadow',vertexShader:source,
    fragmentShader:depth,side:DoubleSide,uniforms,defines:{...defines,CAST_ONLY:1,...(cache.contact?{PACK_SHADOW:1}:{})}});
  // SunCache normally replaces the caster shader. The proxy uses its own
  // position function and never samples the depth texture being written.
  material.allowOverride=false;material.colorWrite=cache.contact;
  const mesh=new InstancedMesh(g,material,0);
  mesh.instanceMatrix=new InstancedBufferAttribute(base,16);
  mesh.userData.full=true;
  mesh.instanceMatrix.onUpload(()=>{
    mesh.userData.full=false;
    mesh.instanceMatrix.clearUpdateRanges()
  });
  mesh.layers.set(cache.layer);mesh.frustumCulled=false;mesh.userData.noBake=true;
  mesh.name='Animated foliage shadow';return mesh
}
export class Vegetation{
  constructor({lighting,kind='sedge',capacity=256,count,seed=1543,base,tip,bend,
    thinness=1,trails=null,castShadow=true,receiveShadow=true,fade=.25,minPixels=5,
    pixels,hysteresis=.13,reserve=32,filter=lighting?.filter,spatial=capacity>256}={}){
    if(!lighting?.uniforms?.saltWind||!Object.hasOwn(shape,kind))throw TypeError('Expected Lighting and a vegetation kind');
    const config=this.config=shape[kind],broad=kind==='rosette',cache=lighting.shadow;
    count??=config.count;bend??=config.bend;pixels??=config.pixels;
    if(!(Number.isInteger(capacity)&&capacity>=1&&capacity<=500000&&Number.isInteger(count)&&count>=1&&count<=48&&
      Array.isArray(pixels)&&pixels.length===3&&pixels.every((p,i)=>Number.isFinite(p)&&p>=0&&(!i||p<pixels[i-1]))&&
      [bend,thinness,fade,hysteresis,minPixels].every(n=>Number.isFinite(n)&&n>=0)&&bend<=1&&thinness<=4))
      throw RangeError('Bad vegetation options');
    this.kind=kind;this.capacity=capacity;this.lighting=lighting;this.count=count;
    this.trails=trails;this.items=blades(kind,count,seed);
    this.matrix=new Matrix4();this.bind=new Matrix4();this.root=new Vector3();this.other=new Vector3();
    this.brush=new Vector4(0,0,1,0);this.hit=-Infinity;this.power=0;
    this.wind=new Vector3();this.drag=new Vector2();this.time=0;this.closed=false;
    const uniforms=this.uniforms={...lighting.uniforms,...filter?.uniforms,...trails?.uniforms,foliageWind:u(this.wind),
      brush:u(this.brush),foliageTime:u(0),flex:u(bend),bladeBase:u(new Color(base??config.base)),
      bladeTip:u(new Color(tip??config.tip)),thinness:u(thinness),snowCover:u(0)};
    const source=(trails?.header||'')+vertex;
    const common=trails?{HAS_TRAILS:1}:{};
    const levels=config.detail.map(([steps,cross],i)=>{
      const g=geometry(this.items,kind,steps,cross,i);
      const defines={...common};
      if(broad)defines.BROAD_LEAF=1;
      if(broad&&i<2)defines.CLOSE_LEAF=1;
      if(cache&&receiveShadow)defines.PLANT_SHADOW=1;
      if(filter)defines.PLANT_FILTER=1;
      const name='Salt '+kind+' '+i;
      return {minPixels:pixels[i],name,geometry:g,material:new ShaderMaterial({
        name,uniforms,defines,side:DoubleSide,vertexShader:source,fragmentShader:fragment(filter)})}
    });
    this.levels=levels;
    // The local reach includes wind, the pressure field and an impulse at
    // their simultaneous maxima. Bending lowers the tip and never lifts it.
    const ball=this.bounds=new Sphere(new Vector3(0,.17,0),0),q=new Vector3();
    for(const level of levels){
      const attr=level.geometry.attributes.position;
      for(let j=0;j<attr.count;j++){
        q.fromBufferAttribute(attr,j);
        const radial=Math.hypot(q.x,q.z)+bend*4.22;
        const vertical=Math.max(Math.abs(q.y-.17),.17+.492*bend);
        ball.radius=Math.max(ball.radius,Math.hypot(radial,vertical))
      }
    }
    this.contactBounds=ball.clone();
    const field=this.field=new InstanceField(levels,capacity,{minPixels,hysteresis,fade,reserve,spatial});
    this.group=field.group;this.group.name='Salt '+kind;
    for(const m of field.meshes)m.userData.noBake=true;
    if(cache&&castShadow){
      this.caster=makeCast(levels[1].geometry,field.base,uniforms,common,source,cache);
      this.group.add(this.caster)
    }
  }
  get size(){return this.field.size}
  add(x,y,z,scale=1,yaw=0){
    const id=this.size;this.set(id,x,y,z,scale,yaw);return id
  }
  set(id,x,y,z,scale=1,yaw=0){
    if(this.closed)throw Error('Disposed vegetation');
    if(![x,y,z,scale,yaw].every(Number.isFinite)||scale<=0)throw RangeError('Invalid plant pose');
    this.matrix.makeRotationY(yaw).multiplyScalar(scale).setPosition(x,y,z);
    this.matrix.elements[15]=1;
    // A stationary pose is common when editor handles remain selected.
    if(Number.isInteger(id)&&id>=0&&id<this.size){
      let n=0;
      while(n<16&&this.field.base[16*id+n]===Math.fround(this.matrix.elements[n]))n++;
      if(n===16)return this
    }
    // Depth is measured in world units independently of the plant's size.
    this.contactBounds.radius=this.bounds.radius+(this.trails?.uniforms.saltTrailDepth.value||0)/scale;
    this.field.set(id,this.matrix,this.contactBounds);
    if(this.caster){
      this.caster.count=this.size;
      if(!this.caster.userData.full){
        const attr=this.caster.instanceMatrix;
        if(attr.updateRanges.length>=64){
          attr.clearUpdateRanges();
          this.caster.userData.full=true
        }else attr.addUpdateRange(id*16,16);
        attr.needsUpdate=true
      }
    }
    return this
  }
  clear(){
    this.field.clear();if(this.caster)this.caster.count=0;
    this.hit=-Infinity;this.brush.w=0;return this
  }
  disturb(x,z,radius=.85,power=1){
    if(![x,z,radius,power].every(Number.isFinite)||radius<=0)throw RangeError('Invalid brush');
    this.power=clamp(power);this.hit=this.time;this.brush.set(x,z,radius,this.power);
    return this
  }
  update(camera,height,{time=this.lighting.uniforms.saltTime.value,wind=this.lighting.uniforms.saltWind.value,
    cover=0,lodTime=time,cut=false}={}){
    if(this.closed)throw Error('Disposed vegetation');
    if(!(Number.isFinite(height)&&height>0&&Number.isFinite(time)&&Number.isFinite(lodTime)
      &&Number.isFinite(cover)&&Number.isFinite(wind.x+wind.z)))throw RangeError('Invalid vegetation frame');
    this.time=this.uniforms.foliageTime.value=time;
    this.wind.set(wind.x,0,wind.z).clampLength(0,1);
    const age=time-this.hit;
    this.brush.w=age>=0&&age<1.6?this.power*Math.exp(-3.85*age)*Math.cos(age*7.4):0;
    this.uniforms.snowCover.value=clamp(cover);
    return this.field.update(camera,height,{time:lodTime,cut})
  }
  // Interpolate a point on the finest triangular surface, including pressure
  // and wind. Mirror the GPU expression so attached beads do not float when
  // the blade bends. The caller can reuse a target for many queries.
  leafPoint(id,leaf=0,t=1,target=new Vector3(),across=0){
    if(!(Number.isInteger(id)&&id>=0&&id<this.size&&Number.isInteger(leaf)&&leaf>=0&&leaf<this.count&&
      Number.isFinite(t)&&t>=0&&t<=1&&Number.isFinite(across)&&Math.abs(across)<=1))
      throw RangeError('Unknown plant or leaf point');
    this.group.updateWorldMatrix(true,false);
    const m=this.bind.fromArray(this.field.base,id*16).premultiply(this.group.matrixWorld);
    const root=this.root.setFromMatrixPosition(m),attr=this.levels[0].geometry.attributes.position;
    const scale=Math.hypot(m.elements[4],m.elements[5],m.elements[6]);
    const [steps,cross]=this.config.detail[0],phase=this.items[leaf].phase,b=this.brush;
    const wave=Math.sin(this.time*2.71-root.x*1.91-root.z*1.27);
    const dx=root.x-b.x,dz=root.z-b.y,d=Math.hypot(dx,dz),touch=(1-smooth(0,b.z,d))*b.w;
    const press=this.trails?.sample(root.x,root.z,this.drag)||0;
    const dir=phase+1.6*root.x,flex=this.uniforms.flex.value;
    const y=t*steps,row=Math.min(steps-1,Math.floor(y)),v=y-row;
    const x=(across+1)*.5*cross,col=Math.min(cross-1,Math.floor(x)),h=x-col;
    const a=leaf*(steps+1)*(cross+1)+row*(cross+1)+col,k=a+cross+1;
    // The grid uses the same diagonal as geometry(). Horizontal samples
    // have equal deformation, so each row is transformed only once.
    const bottom=this.other;
    if(v+h<=1){
      target.fromBufferAttribute(attr,a);
      if(h>0)target.lerp(bottom.fromBufferAttribute(attr,a+1),h/(1-v));
      bottom.fromBufferAttribute(attr,k)
    }else{
      bottom.fromBufferAttribute(attr,k).lerp(target.fromBufferAttribute(attr,k+1),(v+h-1)/v);
      target.fromBufferAttribute(attr,a+1)
    }
    const bow=touch*1.75/Math.max(.031,d);
    const px=dx*bow+(.38*Math.cos(dir)+.62*this.drag.x)*1.28*press;
    const pz=dz*bow+(.38*Math.sin(dir)+.62*this.drag.y)*1.28*press;
    const fall=Math.abs(touch)*.38+.112*this.wind.lengthSq();
    const sink=press*(this.trails?.uniforms.saltTrailDepth.value||0);
    for(let i=0;i<2;i++){
      const q=(i?bottom:target).applyMatrix4(m),s=(row+i)/steps,f=scale*flex*s*s;
      const fine=Math.sin(this.time*5.31+root.z*3.13+phase+s*1.2);
      const roll=.71+.28*wave+.19*fine;
      q.x+=f*(this.wind.x*roll+px);
      q.z+=f*(this.wind.z*roll+pz);
      q.y-=(q.y-root.y)*press*.79*s+f*fall+sink
    }
    return target.lerp(bottom,v)
  }
  report(){
    return {...this.field.report(),shadowCount:this.caster?.count||0,
      triangles:this.field.meshes.reduce((sum,m)=>sum+m.count*m.geometry.index.count/3,0)}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.field.dispose();
    if(this.caster){this.caster.dispose();this.caster.material.dispose()}
    for(const level of this.levels){level.geometry.dispose();level.material.dispose()}
  }
}
