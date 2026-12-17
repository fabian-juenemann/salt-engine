import {Color,LessEqualDepth,Mesh,PlaneGeometry,ShaderMaterial,Vector3} from 'three';
import {clamp} from './math.js';

const triple=v=>v?.length===3&&v.every(Number.isFinite);
const tint=v=>triple(v)&&v.every(x=>x>=0);
const vertex=`varying vec2 coord;
void main(){
  coord=position.xy;
  gl_Position=vec4(position.xy,1.,1.);
}`;
const cove=`
  varying vec2 coord;
  uniform vec3 wall,key,fill;
  void main(){
    vec2 p=coord*vec2(1.17,1.);
    vec2 cool=p-vec2(-.52,.36),warm=p-vec2(.65,-.39);
    vec3 c=wall+key*exp(-1.37*dot(cool,cool));
    c+=fill*exp(-1.12*dot(warm,warm));
    gl_FragColor=vec4(c,1.);
  }
`;

// At the far plane, after opaque draws in the same group and before glass.
// A custom vertex shader should still write clip Z equal to W.
export function studioBackdrop(stage,{name='Studio cove',segments=[1,1],vertexShader=vertex,
  fragmentShader=cove,uniforms={},wall=[.009,.013,.018],key=[.063,.138,.178],fill=[.074,.042,.024]}={}){
  if(!(segments?.length===2&&segments.every(n=>Number.isInteger(n)&&n>0&&n<=1024)&&
    tint(wall)&&tint(key)&&tint(fill)))throw RangeError('Bad studio backdrop');
  if(fragmentShader===cove)uniforms={
    wall:{value:new Color(...wall)},key:{value:new Color(...key)},fill:{value:new Color(...fill)},...uniforms
  };
  const geometry=stage.own(new PlaneGeometry(2,2,...segments));
  const material=stage.own(new ShaderMaterial({name,vertexShader,fragmentShader,uniforms,
    depthWrite:false,depthTest:true,depthFunc:LessEqualDepth}));
  const mesh=new Mesh(geometry,material);
  mesh.renderOrder=10000;mesh.frustumCulled=false;return mesh
}

// A fractional key selects both authored lighting and the adjacent GI maps.
// The caller may apply weather after this sample without accumulating errors.
export class LightTrack{
  constructor(light,{directions,energy,zenith,horizon,ground,air=.82,day=()=>1,
    probes=light.probes?.sample?light.probes:null}){
    const n=directions?.length;
    if(!(n>=2&&directions.every(triple)&&[energy,zenith,horizon,ground].every(row=>
      row?.length===n&&row.every(tint))&&Number.isFinite(air)&&air>=0&&typeof day==='function'&&
      (!probes||probes.fields?.length===n)))throw RangeError('Bad light track');
    this.light=light;this.air=air;this.probes=probes;this.day=day;
    this.sun=directions.map(v=>new Vector3(...v).normalize());
    for(let i=0;i<n;i++)if(!this.sun[i].lengthSq()||i&&this.sun[i].dot(this.sun[i-1])<-.9999999)
      throw RangeError('Zero or antipodal sun keys require an intermediate direction');
    const colors=row=>row.map(rgb=>new Color(...rgb));
    this.energy=colors(energy);this.zenith=colors(zenith);this.horizon=colors(horizon);this.ground=colors(ground)
  }
  sample(at){
    if(!Number.isFinite(at))throw RangeError('Bad light time');
    const end=this.sun.length-1,u=this.light.uniforms;
    at=clamp(at,0,end);
    const i=Math.min(end-1,Math.floor(at)),k=at-i,d=this.day(at);
    if(!Number.isFinite(d))throw RangeError('Bad day factor');
    this.probes?.sample(at);
    u.saltSun.value.lerpVectors(this.sun[i],this.sun[i+1],k).normalize();
    u.saltEnergy.value.lerpColors(this.energy[i],this.energy[i+1],k);
    u.saltZenith.value.lerpColors(this.zenith[i],this.zenith[i+1],k);
    u.saltHorizon.value.lerpColors(this.horizon[i],this.horizon[i+1],k);
    u.saltGround.value.lerpColors(this.ground[i],this.ground[i+1],k);
    u.saltDay.value=clamp(d);
    u.saltAir.value.copy(u.saltHorizon.value).multiplyScalar(this.air);
    return this
  }
}

const literal=n=>{
  if(!Number.isFinite(n)||Math.abs(n)>1e6)throw RangeError('Bad studio constant');
  return Number.isInteger(n)?n+'.':String(n)
};
const vector=a=>'vec3('+a.map(literal).join(',')+')';
function gate({axis,low,high,base=0}){
  if(!triple(axis)||!axis.some(Boolean)||!(high>low))throw RangeError('Bad highlight gate');
  return '('+literal(base)+'+smoothstep('+literal(low)+','+literal(high)+',dot(R,'+vector(axis)+')))'
}

// Camera-independent reflection bands for product photography. Values are
// compiled once into a material shade block, with no textures or draws.
export function stripHighlights(strips,{mask,strength=1,fade=1.25}={}){
  if(!Array.isArray(strips)||!strips.length||strips.length>12||strength<0||fade<0)
    throw RangeError('Bad highlight set');
  const terms=strips.map(({axis,offset=0,width,softness=0,color,gradient})=>{
    if(!triple(axis)||!axis.some(Boolean)||!(width>0&&softness>=0)||!tint(color))
      throw RangeError('Bad highlight band');
    return vector(color)+'*(1.-smoothstep('+literal(width)+','+literal(width+softness)+
      '+blur,abs(dot(R,'+vector(axis)+')+('+literal(offset)+'))))'+(gradient?'*'+gate(gradient):'')
  });
  return `
  {
    float blur=.009+.62*rough*rough;
    vec3 strips=${terms.join('+')};
    color+=strips*edgeF*ao*max(.0,${literal(strength)}-rough*${literal(fade)})${mask?'*'+gate(mask):''};
  }
  `
}

// Finite reflective rings need the ray's intersection with their plane,
// unlike an infinitely distant sky. The roughness cone attenuates fine rims.
export const ringReflectionGLSL=`
  float saltRingHit(vec3 p,vec3 r,vec3 center,vec3 n,float radius,float width,float cone){
    float d=dot(r,n);
    if(abs(d)<.01)return 0.;
    float t=dot(center-p,n)/d;
    if(t<=0.)return 0.;
    float edge=abs(length(p+t*r-center)-radius);
    float spread=max(.005,t*cone);
    return (1.-smoothstep(max(.001,width-spread),width+spread,edge))*width/(width+spread);
  }
`;

// Approximate a short list of moving spheres against a receiver. Borrow
// vec4 world centre and radius so one animation update feeds both effects.
export function sphereReflections(spheres,{reflect=true,color=[.18,.18,.18],accent=color,indices=[]}={}){
  const n=spheres?.length;
  if(!(n>0&&n<=32&&spheres.every(v=>v?.isVector4&&v.w>0&&Number.isFinite(v.lengthSq()))&&
    tint(color)&&tint(accent)&&indices.every(i=>Number.isInteger(i)&&i>=0&&i<n)))
    throw RangeError('Bad reflection spheres');
  const pigment=indices.length?'('+indices.map(i=>'i=='+i).join('||')+')?'+vector(accent)+':'+vector(color):vector(color);
  const reflection=reflect?`
      float t=dot(v,R);
      if(t>0.){
        float spread=.026+.16*rough*t;
        float hit=1.-smoothstep(max(.001,radius-spread),radius+spread,length(v-R*t));
        vec3 pigment=${pigment};
        color=mix(color,pigment,hit*.42/(1.+spread*1.8));
      }`:'';
  return {uniforms:{saltSpheres:{value:spheres}},fragmentHeader:'uniform vec4 saltSpheres['+n+'];',
    shade:`
    float aoDisk=1.;
    for(int i=0;i<${n};i++){
      vec3 v=saltSpheres[i].xyz-P;
      float radius=saltSpheres[i].w;
      float f2=radius*radius/max(.02,dot(v,v));
      aoDisk*=1.-min(.85,f2*f2*.98);
      ${reflection}
    }
    color*=aoDisk;
    `}
}
