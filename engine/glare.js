import {Color,Vector2,Vector3,Vector4,WebGLCoordinateSystem} from 'three';
import {smooth} from './math.js';
import {VIEW_GLSL} from './view-rect.js';
import {POINT_SPREAD_GLSL,veilReach} from './point-spread.js';

// Projection, element spacing and vertex visibility adapted from Three.js
// r187 Lensflare (MIT, copyright 2010-2026 three.js authors, see NOTICE.txt).
// Reuse Salt's active depth attachment after the scene has been drawn.
// The final triangle evaluates visibility three times per source per frame.
const U=value=>({value});
const common=`
uniform vec4 saltGlareSource[4],saltGlareLight[4];
uniform vec2 saltGlareJitter;
uniform int saltGlareCount;
uniform bool saltGlareLean;
varying vec4 saltGlareSeen;
`;
const vertex=common+VIEW_GLSL+`
uniform sampler2D sceneZ,beauty;
uniform vec2 pixel;
float saltGlareOpen(vec2 p,float z,ivec2 edge){
  // Filter the four depth comparisons. A filtered depth could invent an
  // opening between two opaque surfaces, especially at subpixel diameters.
  vec2 f=fract(p);
  ivec2 a=ivec2(floor(p));
  ivec2 b=clamp(a+1,ivec2(0),edge);
  a=clamp(a,ivec2(0),edge);
  vec4 d=vec4(texelFetch(sceneZ,a,0).r,texelFetch(sceneZ,ivec2(b.x,a.y),0).r,
              texelFetch(sceneZ,ivec2(a.x,b.y),0).r,texelFetch(sceneZ,b,0).r);
  vec4 w=step(vec4(z),d);
  return mix(mix(w.x,w.y,f.x),mix(w.z,w.w,f.x),f.y);
}
float saltGlareVisibility(vec4 src,float floorLight){
  ivec2 size=SV_SIZE(sceneZ);
  vec2 center=src.xy*vec2(size)-saltGlareJitter-.5;
  float radius=min(src.z*float(size.y),48.);
  float weight=0.,openArea=0.;
  int span=saltGlareLean?1:2;
  for(int j=-span;j<=span;j++)for(int i=-span;i<=span;i++){
    vec2 d=vec2(float(i),float(j))/(float(span)+.53);
    float w=clamp(1.34-dot(d,d),0.,1.);
    openArea+=w*saltGlareOpen(center+d*radius,src.w,size-1);
    weight+=w;
  }
  float seen=smoothstep(.055,.945,openArea/weight);
  // Optional radiance confirmation for clouds and blended lamp covers
  // that attenuate the light but have no opaque depth of their own.
  if(floorLight>0.&&seen>0.){
    vec2 delta=pixel*radius*.43;
    vec2 x=vec2(delta.x,0.),y=vec2(0.,delta.y);
    vec3 c=textureLod(beauty,SV_CLAMP(beauty,src.xy),0.).rgb*.40;
    c+=.15*(textureLod(beauty,SV_CLAMP(beauty,src.xy-x),0.).rgb+textureLod(beauty,SV_CLAMP(beauty,src.xy+x),0.).rgb+
            textureLod(beauty,SV_CLAMP(beauty,src.xy-y),0.).rgb+textureLod(beauty,SV_CLAMP(beauty,src.xy+y),0.).rgb);
    seen*=smoothstep(floorLight*.4,floorLight,dot(c,vec3(.2126,.7152,.0722)));
  }
  return seen;
}
`;
const sample=`
  saltGlareSeen=vec4(0.);
  for(int g=0;g<saltGlareCount;g++)
    saltGlareSeen[g]=saltGlareVisibility(saltGlareSource[g],saltGlareLight[g].w);
`;

// Aspect-correct aperture ghosts. A displaced edge in each channel gives
// the image-side and object-side reflections different coloured coatings.
const fragment=common+`
vec3 saltGlareGhost(vec2 sensor,vec2 origin,float distanceAlong,float radius,vec3 coating){
  vec2 q=sensor-origin*(1.-2.*distanceAlong);
  if(dot(q,q)>1.78*radius*radius)return vec3(0.);
  q/=radius;
  vec2 p=abs(q);
  float r=mix(length(q),max(p.y,dot(p,vec2(.8660254,.5))),.68);
  float split=.038*dot(q,origin)*inversesqrt(.005+dot(origin,origin));
  vec3 rim=r-.889+vec3(split,0.,-split);
  float softness=min(.28,pixel.y/radius);
  vec3 film=exp2(-rim*rim/(.006+softness*softness));
  float disk=1.-smoothstep(.72,1.065+softness,r);
  return coating*(film*.74+disk*.36);
}
vec3 saltGlareImage(vec2 uv){
  vec2 metric=vec2(pixel.y/pixel.x,1.);
  vec2 sensor=(uv-.5)*metric;
  vec3 sum=vec3(0.);
  for(int g=0;g<saltGlareCount;g++){
    float seen=saltGlareSeen[g];
    if(seen<=.0001)continue;
    vec4 src=saltGlareSource[g];
    vec3 power=saltGlareLight[g].rgb;
    float peak=max(power.r,max(power.g,power.b));
    vec2 origin=(src.xy-.5)*metric;
    vec2 delta=sensor-origin;
    float d2=dot(delta,delta);
    float core=clamp(src.z,pixel.y*.91,max(.019,pixel.y));
    float reach=.075+.104*peak+1.6*core;
    if(d2<reach*reach){
      float d=sqrt(d2),t=d/reach;
      float fall=1.-smoothstep(.53,1.,t);
      // A soft local veil, never a scene-wide exposure increase.
      float base=1./(1.+d2/(core*core+.000010));
      float glow=.068/(1.+18.*t*t)+.64*base;
      if(d<core*1.28){
        // The clipped core follows the silhouette even under partial cover.
        float z=textureLod(sceneZ,SV_CLAMP(sceneZ,uv-pixel*saltGlareJitter),0.).r;
        glow+=1.75*step(src.w,z)*(1.-smoothstep(.50,1.25,d/core));
      }
      // Six long rays, plus a fainter rotated star for the full profile.
      vec2 p=abs(mat2(.9928,.1197,-.1197,.9928)*delta);
      float line=min(p.y,abs(.8660254*p.x-.5*p.y));
      float width=max(.00049,.68*pixel.y)+.010*d;
      float star=exp2(-line*line/(width*width))/(1.+88.*t*t);
      if(!saltGlareLean){
        float crossLine=min(p.x,abs(.8660254*p.y-.5*p.x));
        star+=.42*exp2(-1.5*crossLine*crossLine/(width*width))/(1.+238.*t*t);
      }
      sum+=power*(seen*fall*(glow+1.28*star));
    }
    float offAxis=smoothstep(.006,.085,dot(origin,origin));
    float strength=offAxis*seen*smoothstep(.055,.47,peak);
    float r=.0125+.008*peak+.56*core;
    float crossAxis=dot(sensor,vec2(-origin.y,origin.x));
    if(strength>.0001&&crossAxis*crossAxis<14.*r*r*dot(origin,origin)){
      vec3 ghosts=saltGlareGhost(sensor,origin,.608,r*.74,vec3(.39,.91,.72));
      ghosts+=saltGlareGhost(sensor,origin,.937,r*2.7,vec3(.22,.35,.55));
      if(!saltGlareLean){
        ghosts+=saltGlareGhost(sensor,origin,.276,r*1.48,vec3(.31,.19,.09));
        ghosts+=saltGlareGhost(sensor,origin,.766,r*.47,vec3(.93,.43,.20));
      }
      sum+=ghosts*mix(power,vec3(peak),.42)*(.126*strength);
    }
  }
  return sum;
}
`;

// The other response: the veil of point-spread.js. It needs no strength for each scene, no core and no ghosts.
const spread=common+`
uniform vec4 saltGlareEye;
uniform vec4 saltGlareAngle;
${POINT_SPREAD_GLSL}
vec3 saltGlareImage(vec2 uv){
  if(saltGlareCount<=0)return vec3(0.);
  // The exposure of the lens comes after this.
  float gain=timeExposure;
  #ifdef METER
    if(hasExposure)gain*=exp2(unpackEV(texelFetch(exposureEV,ivec2(0),0).rg));
  #endif
  vec2 metric=vec2(pixel.y/pixel.x,1.)*saltGlareEye.x;
  vec3 ray=normalize(vec3((uv-.5)*metric,1.)),sum=vec3(0.);
  float soft=.5*saltGlareEye.x*pixel.y*57.29578,e=.0004+soft*soft;
  for(int g=0;g<saltGlareCount;g++){
    if(saltGlareSeen[g]<=.0001)continue;
    vec3 power=saltGlareLight[g].rgb*(saltGlareSeen[g]*saltGlareEye.y);
    vec2 origin=(saltGlareSource[g].xy-.5)*metric;
    float x=57.29578*length(ray-normalize(vec3(origin,1.)));
    // Ends where the veil is darker than one step of the screen.
    float reach=saltGlareEye.w*sqrt(gain*max(power.r,max(power.g,power.b)));
    if(x>=reach)continue;
    float veil=saltDiscVeil(x,saltGlareAngle[g],e)*(1.-smoothstep(.5,1.,x/reach));
    if(saltGlareEye.z>0.)veil*=mix(1.,saltGlareRays((uv-.5)*metric-origin,x,saltGlareAngle[g],e),saltGlareEye.z);
    sum+=power*veil;
  }
  return sum;
}
`;

const begin='void main(){',beforeGrade='c*=vec3(1.+grade.z*.12,1.,1.-grade.z*.12);';
const apply='c+=saltGlareImage(uv);\n  ';
function patch(material,uniforms,lens,fragment){
  const vs=material?.vertexShader,fs=material?.fragmentShader,u=material?.uniforms;
  if(!u?.sceneZ||!u.beauty||!u.pixel||!vs?.includes(begin)||!fs?.includes('float invZ(float raw)')||!fs.includes(beforeGrade))
    throw TypeError('Expected the final material of a Salt LensPass');
  if(vs.includes('saltGlare')||fs.includes('saltGlare')||Object.keys(uniforms).some(name=>name in u))
    throw Error('Lens glare already attached or shader name collision');
  // Give only this final material the extra uniforms. LensPass can share
  // its original dictionary with the atmosphere and highlight passes.
  const next={...u,...uniforms};
  const write=(vertexShader,fragmentShader)=>{
    lens._edited?.(material.vertexShader,vertexShader);lens._edited?.(material.fragmentShader,fragmentShader);
    material.vertexShader=vertexShader;material.fragmentShader=fragmentShader
  };
  return {
    material,
    install(){
      material.uniforms=next;
      write(vertex+vs.replace(begin,begin+sample),fs.replace(beforeGrade,apply+beforeGrade)
        .replace('float invZ(float raw)',fragment+'float invZ(float raw)'));
      material.needsUpdate=true
    },
    remove(){
      write(material.vertexShader.replace(vertex,'').replace(sample,''),material.fragmentShader.replace(fragment,'').replace(apply,''));
      if(material.uniforms===next&&Object.keys(next).length===Object.keys(u).length+Object.keys(uniforms).length&&
         Object.keys(u).every(name=>u[name]===next[name]))material.uniforms=u;
      else for(const [name,value] of Object.entries(uniforms))if(material.uniforms[name]===value)delete material.uniforms[name];
      material.needsUpdate=true
    }
  }
}

function positive(value,name){
  if(!(Number.isFinite(value)&&value>=0))throw RangeError('Bad glare '+name);
  return value
}
function vector(out,v){
  if(v?.isVector3)out.copy(v);
  else if(Array.isArray(v)&&v.length===3)out.fromArray(v);
  else throw TypeError('Expected glare position or direction');
  if(!Number.isFinite(out.x)||!Number.isFinite(out.y)||!Number.isFinite(out.z))
    throw RangeError('Bad glare coordinates');
  return out
}
function axis(out,v){
  const n=vector(out,v).length();
  if(!(n>0&&Number.isFinite(n)))throw RangeError('Bad glare direction');
  return out.divideScalar(n)
}
function tint(out,color=0xffffff){
  if(color?.isColor)out.copy(color);
  else if(Number.isInteger(color)&&color>=0&&color<=0xffffff)out.setHex(color);
  else if(Array.isArray(color)&&color.length===3)out.fromArray(color);
  else throw TypeError('Expected linear glare colour or a hexadecimal number');
  if(!Number.isFinite(out.r+out.g+out.b)||Math.min(out.r,out.g,out.b)<0)throw RangeError('Bad glare colour');
  return Math.max(out.r,out.g,out.b)
}
const slot=()=>({source:new Vector4(),light:new Vector4(),angle:0,score:0,key:null,gain:0});

export class LensGlare{
  constructor({lean=false,maxLights=lean?2:4,strength=1,response='image',scatter=1,rays=.3}={}){
    if(!Number.isInteger(maxLights)||maxLights<1||maxLights>4)throw RangeError('Bad glare capacity');
    this._maxLights=maxLights;
    this._color=new Color();this._view=new Vector3();this._screen=new Vector3();
    this._eye=new Vector3();this._axis=new Vector3();this._zero=new Vector2();
    this._rank=Array.from({length:maxLights},slot);this._candidate=slot();
    this._keys=[];this._gains=[];
    this.uniforms={
      saltGlareSource:U(Array.from({length:4},()=>new Vector4())),
      saltGlareLight:U(Array.from({length:4},()=>new Vector4())),
      saltGlareJitter:U(this._zero),saltGlareCount:U(0),saltGlareLean:U(false)
    };
    this.response=response;this.lean=lean;this.strength=strength;this.scatter=scatter;this.rays=rays
  }
  get maxLights(){return this._maxLights}
  get count(){return this.uniforms.saltGlareCount.value}
  get lean(){return this.uniforms.saltGlareLean.value}
  set lean(value){this.uniforms.saltGlareLean.value=!!value}
  get strength(){return this._strength}
  set strength(value){this._strength=positive(value,'strength')}
  /** image: the aperture star with a bounded gain. eye: the veil that follows from the light of the source. */
  get response(){return this._response}
  set response(value){
    if(value===this._response)return;
    if(value!=='image'&&value!=='eye')throw RangeError('Unknown glare response '+value);
    const lens=this._lens,materials=(this._changes??[]).map(change=>change.material),u=this.uniforms;
    this.detach();this._response=value;
    if(value==='eye'){u.saltGlareEye=U(new Vector4(1,this._scatter??1,this._rays??0,veilReach(1)));u.saltGlareAngle=U(new Vector4())}
    else{delete u.saltGlareEye;delete u.saltGlareAngle}
    if(lens)this._install(lens,materials)
  }
  /** Share of the light an eye would scatter. One value for a camera, not for a scene. */
  get scatter(){return this._scatter}
  set scatter(value){
    this._scatter=positive(value,'scatter');
    if(this.uniforms.saltGlareEye)this.uniforms.saltGlareEye.value.y=value
  }
  /** Part of the veil that gathers in six rays, 0 to 1. The veil keeps its mean. */
  get rays(){return this._rays}
  set rays(value){
    if(!(value>=0&&value<=1))throw RangeError('Bad glare rays');
    this._rays=value;
    if(this.uniforms.saltGlareEye)this.uniforms.saltGlareEye.value.z=value
  }
  attach(lens){
    if(this._lens&&lens===this._lens)return this;
    if(this._lens)throw Error('Detach lens glare before switching cameras');
    return this._install(lens,[lens?.final,lens?.standardFinal].filter((m,i)=>m||!i))
  }
  _install(lens,materials){
    const text=this._response==='eye'?spread:fragment;
    const changes=materials.map(m=>patch(m,this.uniforms,lens,text));
    for(const change of changes)change.install();
    this._changes=changes;this._lens=lens;
    this._shift();
    return this
  }
  // Temporal antialiasing shifts the frame while it is on, else a still image may.
  _shift(){
    const lens=this._lens;
    this.uniforms.saltGlareJitter.value=(lens?.temporal?.enabled?lens.temporal.offset:lens?.jitter)??this._zero
  }
  detach(){
    for(const change of this._changes??[])change.remove();
    this._changes=null;this._lens=null;this._shift();
    return this.cut()
  }
  dispose(){this.detach()}
  cut(){
    this._camera=null;this._keys.length=this._gains.length=0;
    this.uniforms.saltGlareCount.value=0;
    return this
  }
  _project(camera,l,key,damping){
    const c=this._color,v=this._view,p=this._screen,slot=this._candidate;
    const peak=tint(c,l.color),intensity=positive(l.intensity??1,'intensity');
    const threshold=positive(l.minLuminance??0,'confirmation threshold');
    const {near,far,projectionMatrix:projection,matrixWorldInverse:view}=camera;
    const local=l.position!=null;
    let emitted=peak*intensity*this._strength,gate=1,radius,z=1;
    if(!local){
      const angle=positive(l.angularRadius??.00465,'angular radius');
      if(angle>=Math.PI*.5)throw RangeError('Bad glare angular radius');
      radius=Math.tan(angle);
      axis(v,l.direction).transformDirection(view)
    }else{
      radius=positive(l.radius??.075,'radius');
      const range=positive(l.range??0,'range'),bias=positive(l.depthBias??0,'depth bias');
      vector(v,l.position);
      p.subVectors(this._eye,v);
      const d2=p.lengthSq();
      if(l.direction!=null||l.outer!=null||l.inner!=null){
        const {outer,inner=.74*outer}=l;
        if(!(outer<=Math.PI*.5&&inner>=0&&Math.cos(inner)-Math.cos(outer)>1e-7&&inner<outer))
          throw RangeError('Bad glare spot cone');
        const cone=axis(this._axis,l.direction);
        gate*=smooth(Math.cos(outer),Math.cos(inner),cone.dot(p.normalize()))
      }
      // Salt LocalLights falloff with 8 metres as the reference distance.
      const fade=range?Math.max(0,1-d2/(range*range)):1;
      emitted*=64*fade*fade/(d2+radius*radius);
      v.applyMatrix4(view);
      const depth=-v.z,front=depth-radius-bias;
      if(front<=near||depth>=far||gate===0)return false;
      gate*=smooth(near,near+Math.max(radius,.08),front)*(1-smooth(.94*far,far,depth));
      // Compare to the near face of an emitter, allowing one D24 quantum.
      z=Math.max(0,1-near*(far-front)/((far-near)*front)-1/16777215)
    }

    // Reject the back hemisphere before projecting. The lens distortion
    // maps the frame edge inwards along each ray from the optical centre.
    if(v.z>=-1e-7||!(emitted>0))return false;
    p.copy(v).applyMatrix4(projection);
    const edge=Math.max(Math.abs(p.x),Math.abs(p.y));
    if(!(edge<1))return false;
    let border=1;
    const k=this._lens?.distortion??0;
    if(k&&edge>0){
      const a=camera.aspect*camera.aspect;
      const r2=(a*p.x*p.x+p.y*p.y)/((1+a)*edge*edge);
      border=(1+k*r2)/(1+Math.max(0,k))
    }
    gate*=smooth(0,.115,1-edge/border);
    const footprint=.5*projection.elements[5]*radius/-v.z;
    if(!(gate>0&&Number.isFinite(footprint)))return false;

    const prev=this._keys.indexOf(key);
    // Compress only the effect. The original source is already in beauty.
    const eye=this._response==='eye';
    let gain=eye?emitted:(local?1.24:1.9)/(1+4/emitted)/(1+.17/emitted);
    if(prev>=0)gain+=(this._gains[prev]-gain)*damping;
    const level=gate*gain;
    if(!(level>1e-5))return false;
    slot.source.set(.5+.5*p.x,.5+.5*p.y,Math.min(.1,footprint),z);
    slot.light.set(c.r/peak*level,c.g/peak*level,c.b/peak*level,Math.min(65504,threshold));
    if(eye)slot.angle=(local?Math.atan2(radius,v.length()):Math.atan(radius))*180/Math.PI;
    slot.score=level*(prev>=0?1.12:1);slot.key=key;slot.gain=gain;
    return true
  }
  update(camera,lights,dt=0){
    if(!camera?.isPerspectiveCamera||camera.coordinateSystem!==WebGLCoordinateSystem||
       camera.reversedDepth||!(camera.near>0&&camera.far>camera.near&&Number.isFinite(camera.far)))
      throw TypeError('LensGlare requires a conventional perspective camera');
    if(!Array.isArray(lights))throw TypeError('Expected glare sources');
    positive(dt,'time step');
    this._shift();
    if(this._camera!==camera||dt>.2)this.cut();
    // Empty frames still clear the previous ranking below.
    let damping=0;
    if(lights.length){
      camera.updateWorldMatrix(true,false);this._eye.setFromMatrixPosition(camera.matrixWorld);
      if(dt>0)damping=Math.exp(-20*dt)
    }
    const rank=this._rank;
    let n=0;
    for(let i=0;i<lights.length;i++){
      const l=lights[i];
      if(l==null||!this._project(camera,l,l.id??i,damping))continue;
      // Stable top-N with hysteresis for candidates near the slot boundary.
      let j=n;
      while(j>0&&this._candidate.score>rank[j-1].score)j--;
      if(j>=this.maxLights)continue;
      const end=Math.min(n,this.maxLights-1),free=rank[end];
      for(let k=end;k>j;k--)rank[k]=rank[k-1];
      rank[j]=this._candidate;this._candidate=free;
      n=Math.min(n+1,this.maxLights)
    }
    const u=this.uniforms;
    this._keys.length=this._gains.length=n;
    for(let i=0;i<n;i++){
      const r=rank[i];this._keys[i]=r.key;this._gains[i]=r.gain;
      u.saltGlareSource.value[i].copy(r.source);u.saltGlareLight.value[i].copy(r.light);
      if(u.saltGlareAngle)u.saltGlareAngle.value.setComponent(i,r.angle)
    }
    if(u.saltGlareEye)u.saltGlareEye.value.set(2/camera.projectionMatrix.elements[5],this._scatter,this._rays,veilReach(1));
    u.saltGlareCount.value=n;this._camera=camera;
    return this
  }
}
