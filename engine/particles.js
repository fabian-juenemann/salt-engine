import {
  InstancedBufferGeometry,InstancedInterleavedBuffer,InterleavedBufferAttribute,
  PlaneGeometry,ShaderMaterial,AdditiveBlending,NormalBlending,Vector3,Color,Vector4,Sphere,Mesh
} from 'three';
import {random,clamp} from './math.js';
const u=value=>({value});

// The expandable interleaved layout of Three.Quarks BaseSpriteBatch (Forrest Sun,
// MIT, see NOTICE.txt) adapted for immutable 16-bit attributes on WebGL2.
// Cacheable geometry, zero particle uploads per frame. Trajectories are analytic.
export function particleBatch(count,seed=197){
  if(!Number.isInteger(count)||count<=0||count>1000000)throw RangeError('Bad particle limit');
  const g=new InstancedBufferGeometry(),quad=new PlaneGeometry(1,1);
  g.setIndex(quad.index);g.setAttribute('position',quad.getAttribute('position'));
  const a=new Uint16Array(count*8),rng=random(seed);
  for(let i=0;i<a.length;i++)a[i]=rng()*65536;
  const buffer=new InstancedInterleavedBuffer(a,8,1);
  for(const [name,offset] of [['seedA',0],['seedB',4]])g.setAttribute(name,new InterleavedBufferAttribute(buffer,4,offset,true));
  g.instanceCount=count;return g
}
const vertex=`
attribute vec4 seedA,seedB;
uniform vec4 flow,birth,pSize;
uniform vec3 wind,extent;
uniform vec3 startColor,endColor;
uniform float swirl,nearFade;
varying vec4 vLight;
varying vec2 vLocal;
#ifdef SUN_DUST
  uniform mat4 saltShadowVP;
  varying vec3 vShadow;
#endif
void main(){
  float duration=mix(birth.z,birth.w,seedB.w);
  float phase=birth.y/duration;
  #ifdef BURST
    phase-=seedA.w*flow.w/duration;
  #else
    phase=fract(phase+seedA.w);
  #endif
  gl_Position=vec4(2.,2.,2.,1.);
  if(phase<=0.||phase>=1.||birth.x<=0.)return;
  float t=duration*phase;
  // Equal solid angle, independent of the emitter extent and particle size.
  float y=seedA.x*2.-1.,a=seedA.y*6.2831853,r=sqrt(max(0.,1.-y*y));
  vec3 vel=vec3(r*cos(a),y,r*sin(a))*mix(flow.x,flow.y,seedA.z);
  vel.y+=flow.z;
  vec3 p=(seedB.xyz*2.-1.)*extent;
  #ifdef BURST
    float drag=1.-exp2(-2.2*t);
    p+=vel*(drag*.656)+.5*wind*t*t;
    vel=vel*(1.-drag)+wind*t;
    // Allow sparks to pass behind opaque floors. Clamping their height
    // left a floating curtain of vertically stretched particles.
  #else
    vel+=wind;
    p+=vel*t;
    float w=seedA.z*24.+t*2.85;
    vec2 arc=swirl*vec2(sin(w),cos(w));
    p.xz+=arc;
    vel.xz+=2.85*vec2(arc.y,-arc.x);
  #endif
  vec4 eye=modelViewMatrix*vec4(p,1.);
  if(eye.z>-.06)return;
  vec3 v=mat3(modelViewMatrix)*vel;
  vec2 slope=v.xy-v.z*eye.xy/eye.z;
  float len=length(slope);
  vec2 tangent=len>.0001?slope/len:vec2(0.,1.);
  float width=mix(pSize.x,pSize.y,fract(seedB.x*7.31+seedB.y*3.47));
  float rad=max(width,(-2.6*eye.z)/(pSize.w*projectionMatrix[1][1]));
  vec2 offset=position.xy*vec2(rad,rad+min(.32,len*pSize.z));
  eye.xy+=vec2(tangent.y,-tangent.x)*offset.x+tangent*offset.y;
  vLocal=position.xy*2.;
  float fade=birth.x*(width/rad)*smoothstep(0.,.042,phase)*(1.-smoothstep(.41,1.,phase));
  if(nearFade>0.)fade*=smoothstep(.06,.06+nearFade,-eye.z);
  #ifdef SUN_DUST
    vShadow=(saltShadowVP*modelMatrix*vec4(p,1.)).xyz*.5+.5;
  #endif
  vLight=vec4(mix(startColor,endColor,phase)*(.52+.92*seedB.y),fade);
  gl_Position=projectionMatrix*eye;
}
`;
const fragment=`
varying vec2 vLocal;
varying vec4 vLight;
#ifdef SUN_DUST
  // ANGLE D3D11 cannot translate comparison sampling to a vertex shader.
  precision highp sampler2DShadow;
  uniform sampler2DShadow saltDepth;
  uniform float ambient;
  varying vec3 vShadow;
#endif
void main(){
  float d=max(0.,1.-dot(vLocal,vLocal));
  gl_FragColor=vec4(vLight.rgb,clamp(vLight.a*d*d,0.,1.));
  #ifdef SUN_DUST
    float vis=all(lessThan(abs(vShadow-.5),vec3(.5)))?texture(saltDepth,vShadow):0.;
    gl_FragColor.a*=mix(ambient,1.,vis);
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
export class ParticleCloud{
  constructor({count=1600,seed=197,burst=false,emissive=true,extent=[.4,.15,.4],speed=[.18,.73],rise=1,
    size=[.006,.032],life=[.7,3.8],delay=.22,wind=[0,0,0],stretch=.028,start=0xffe6a3,end=0xff491b,power=3,
    opacity=1,swirl=.089,nearFade=0,shadow=null,ambient=.08}={}){
    if(!(life[0]>0&&life[1]>=life[0]&&delay>=0&&size[0]>=0&&size[1]>=size[0]&&speed[0]>=0&&speed[1]>=speed[0]&&
      stretch>=0&&opacity>=0&&power>=0&&swirl>=0&&nearFade>=0&&ambient>=0&&ambient<=1&&extent.length===3&&wind.length===3&&
      [life[1],size[1],speed[1],delay,rise,stretch,opacity,power,swirl,nearFade,...extent,...wind].every(Number.isFinite)))throw RangeError('Bad particle parameters');
    if(shadow&&(!shadow.uniforms?.saltShadowVP||!shadow.uniforms.saltDepth))throw TypeError('Expected sun shadow uniforms');
    const g=particleBatch(count,seed);
    this.count=count;this.burst=burst;this.duration=life[1]+delay;this.wind=new Vector3(...wind);
    this.extent=new Vector3(...extent);this.elapsed=burst?this.duration:0;
    this.uniforms={flow:u(new Vector4(speed[0],speed[1],rise,delay)),birth:u(new Vector4(opacity,this.elapsed,...life)),
      pSize:u(new Vector4(size[0],size[1],stretch,1080)),extent:u(this.extent),wind:u(this.wind),swirl:u(swirl),nearFade:u(nearFade),
      startColor:u(new Color(start).multiplyScalar(power)),endColor:u(new Color(end).multiplyScalar(power))};
    const defines=burst?{BURST:1}:{};
    if(shadow){
      defines.SUN_DUST=1;
      Object.assign(this.uniforms,{ambient:u(ambient),saltDepth:shadow.uniforms.saltDepth,saltShadowVP:shadow.uniforms.saltShadowVP})
    }
    const m=new ShaderMaterial({name:'Salt particle cloud',vertexShader:vertex,fragmentShader:fragment,
      uniforms:this.uniforms,defines,depthWrite:false,transparent:true,blending:emissive?AdditiveBlending:NormalBlending});
    this.mesh=new Mesh(g,m);this.mesh.name='Particles';this.mesh.userData.noBake=true;
    this.bounds();this.seek(this.elapsed)
  }
  bounds(){
    const {birth,flow,pSize,swirl}=this.uniforms,t=birth.value.w;
    const r=(Math.max(Math.abs(flow.value.x),Math.abs(flow.value.y))+Math.abs(flow.value.z))*(this.burst?.656:t)
      +this.extent.length()+this.wind.length()*(this.burst?.5*t*t:t)+pSize.value.y+swirl.value+.6;
    this.mesh.geometry.boundingSphere=new Sphere(new Vector3(),r);return this
  }
  density(share){
    if(!Number.isFinite(share))throw RangeError('Bad particle density');
    this.mesh.geometry.instanceCount=Math.round(clamp(share)*this.count);
    return this.seek(this.elapsed)
  }
  seek(elapsed,pixelHeight=this.uniforms.pSize.value.w){
    if(!Number.isFinite(elapsed)||!Number.isFinite(pixelHeight))throw RangeError('Bad particle time or viewport');
    this.elapsed=elapsed;this.uniforms.birth.value.y=elapsed;
    this.uniforms.pSize.value.w=Math.max(1,pixelHeight);
    this.mesh.visible=elapsed>=0&&(!this.burst||elapsed<this.duration)&&this.uniforms.birth.value.x>0&&this.mesh.geometry.instanceCount>0;
    return this
  }
  trigger(){return this.seek(0)}
  advance(dt,pixelHeight){return this.seek(this.elapsed+dt,pixelHeight)}
  dispose(){this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()}
}
