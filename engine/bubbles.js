import {Mesh,ShaderMaterial,Vector3,Vector4} from 'three';
import {particleBatch} from './particles.js';

const vertex=`
attribute vec4 seedA,seedB;
uniform vec4 plumes[SALT_PLUMES];
uniform vec4 surface,burst;
uniform vec3 extinction,sourceDir;
uniform float bufferHeight;
varying vec4 energy;
varying vec2 disc;
varying vec3 glint;
void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  vec4 emission=plumes[gl_InstanceID/SALT_GROUP];
  float age=emission.w-burst.z*seedA.w;
  if(age<=.0||emission.w>=burst.w)return;
  // Analytic relaxation toward a size-dependent terminal speed. Drag
  // removes the initial lateral impulse. Small bubbles trail the plume.
  float large=seedA.x*seedA.x;
  float r=mix(burst.x,burst.y,large);
  float drag=1.-exp2(-age*8.);
  float travel=mix(.16,.33,seedA.x)*(age-.18*drag)+seedB.z*.082*drag;
  vec3 p=emission.xyz;
  p.y+=travel;
  float h=surface.x-p.y;
  if(h<=.0)return;
  float a=seedA.y*6.2831853;
  float bend=age*(6.4+seedB.x*4.)+seedB.y*53.;
  p.xz+=vec2(sin(a),cos(a))*sqrt(seedA.z)*surface.y*(.46+.54*drag)
      +(.006+.019*large)*vec2(cos(bend),sin(bend*.83))*drag;
  vec4 eye=viewMatrix*vec4(p,1.);
  float distanceToEye=length(eye.xyz);
  if(eye.z>=-.05||distanceToEye>=surface.z)return;
  // A small correction for the lower pressure as an air pocket rises.
  r*=1.+.031*travel;
  float pixel=max(.000001,(-2.*eye.z)/(projectionMatrix[1][1]*bufferHeight));
  float radius=clamp(r,pixel*.78,pixel*25.);
  float area=min(1.,r*r/(radius*radius));
  float endFade=1.-smoothstep(.77,1.,emission.w/burst.w);
  float fade=area*smoothstep(0.,.09,age)*smoothstep(0.,max(.016,r*3.),h)
       *(1.-smoothstep(.66,1.,distanceToEye/surface.z))*smoothstep(.08,.26,-eye.z)*endFade;
  if(fade<.003)return;
  // Pad the billboard by the largest transition width of the AA ring.
  disc=position.xy*2.*sqrt(1.+clamp(1.42*pixel/radius,.018,.5));
  float oval=large*(.13+.075*cos(bend));
  float sway=sin(bend)*oval;
  vec2 q=vec2(disc.x*(1.+oval)+disc.y*sway,disc.y*(1.-oval));
  eye.xy+=radius*q;
  gl_Position=projectionMatrix*eye;
  vec3 L=mat3(viewMatrix)*sourceDir;
  glint=normalize(L+vec3(.001,.0,1.001));
  energy=vec4(exp(-extinction*distanceToEye)*surface.w,fade);
}`;
const fragment=`
varying vec2 disc;
varying vec4 energy;
varying vec3 glint;
void main(){
  float d=dot(disc,disc);
  float aa=clamp(fwidth(d)*.5,.018,.5);
  float rim=1.-smoothstep(1.-aa,1.+aa,d);
  float z=sqrt(max(.0,1.-d));
  float spec=pow(max(.0,dot(glint,vec3(disc,z))),52.);
  // Outer air/water ring near the critical angle, reflected skylight
  // on the top edge and a dim internal highlight on the lower side.
  float tir=smoothstep(.525-aa,.59+aa,d);
  float lower=smoothstep(.42,.91,-disc.y);
  vec3 color=vec3(.022,.082,.101)+vec3(.58,.8,.86)*tir*(.29+.17*disc.y)
       +vec3(3.2,3.8,4.)*spec+vec3(.34,.61,.8)*lower;
  float alpha=mix(.108,.68,tir)+spec*.85+.22*lower;
  gl_FragColor=vec4(color*energy.rgb,min(1.,alpha)*rim*energy.w);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const U=value=>({value});

export class BubbleWake{
  constructor({groups=6,particles=34,radius=[.0012,.0064],spread=.104,delay=.23,
    level=0,distance=7,life=5.1,absorption=[.275,.093,.05],seed=3251}={}){
    if(!Number.isInteger(groups)||groups<1||groups>32||!Number.isInteger(particles)||particles<1||groups*particles>65536||
      radius?.length!==2||absorption?.length!==3||
      ![...radius,...absorption,level,spread,delay,life,distance].every(Number.isFinite)||
      !(radius[0]>0&&radius[1]>=radius[0]&&Math.min(...absorption)>=0&&spread>=0&&delay>=0&&life>delay+.09&&distance>.1))
      throw RangeError('Bad bubble plume parameters');
    this.slots=Array.from({length:groups},()=>new Vector4(0,0,0,-1));
    this.life=life;this.active=0;this.closed=false;this.particles=particles;
    this.source=new Vector3(-.25,.84,-.48).normalize();
    const u=this.uniforms={plumes:U(this.slots),bufferHeight:U(1080),extinction:U(new Vector3(...absorption)),
      sourceDir:U(this.source),surface:U(new Vector4(level,spread,distance,1)),burst:U(new Vector4(...radius,delay,life))};
    const m=new ShaderMaterial({name:'Salt air bubbles',vertexShader:vertex,fragmentShader:fragment,
      uniforms:u,defines:{SALT_PLUMES:groups,SALT_GROUP:particles},transparent:true,depthWrite:false,forceSinglePass:true});
    const geo=particleBatch(groups*particles,seed);geo.instanceCount=0;
    this.bytes=groups*(16+16*particles)+geo.index.array.byteLength+geo.attributes.position.array.byteLength;
    this.mesh=new Mesh(geo,m);this.mesh.name='Salt bubble wake';
    this.mesh.frustumCulled=false;this.mesh.visible=false
  }
  emit(p){
    const u=this.uniforms;
    if(this.closed||this.active===this.slots.length||!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||!Number.isFinite(p.z)||p.y>=u.surface.value.x)return false;
    const n=this.slots.length;
    for(let i=0;i<n;i++){
      const v=this.slots[i];
      if(v.w<0){
        v.set(p.x,p.y,p.z,0);
        const geo=this.mesh.geometry;
        geo.instanceCount=Math.max(geo.instanceCount,(i+1)*this.particles);
        this.active++;this.mesh.visible=true;return true
      }
    }
    return false
  }
  update(dt,pixelHeight=1080,gain=1){
    if(this.closed||!this.active)return this;
    if(!(dt>=0&&pixelHeight>0&&gain>=0&&Number.isFinite(dt+pixelHeight+gain)))throw RangeError('Invalid bubble update');
    const slots=this.slots;
    let last=0;
    for(let i=0;i<slots.length;i++){
      const v=slots[i];
      if(v.w<0)continue;
      if((v.w+=dt)>=this.life){v.w=-1;this.active--}
      else last=i+1
    }
    // Reuse holes without moving live groups. Their random seeds stay stable.
    this.mesh.geometry.instanceCount=last*this.particles;
    this.uniforms.surface.value.w=gain;this.uniforms.bufferHeight.value=pixelHeight;
    this.mesh.visible=this.active>0&&gain>0;return this
  }
  clear(){
    for(const v of this.slots)v.w=-1;
    this.active=0;this.mesh.visible=false;this.mesh.geometry.instanceCount=0;return this
  }
  dispose(){
    if(this.closed)return;
    this.clear();this.closed=true;
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()
  }
}
