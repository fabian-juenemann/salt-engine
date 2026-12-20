import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, DynamicDrawUsage,
  Mesh, Points, ShaderMaterial, Sphere, Vector3
} from 'three';
import { clamp, smooth } from './math.js';
import { buildStellarDisc } from './galaxy-volume.js';
import {
  GALAXY_FIELD_SIZE as SIZE, createGalaxyFieldBuilder, galaxyParameters, isGalaxyField
} from './galaxy-field.js';
export { buildGalaxyField, isGalaxyField } from './galaxy-field.js';

// Ray integral of a finite oblate Plummer component, from the eye to the
// surface. The two endpoints coalesce on the silhouette. This also covers
// a camera within the body and a sightline pointing away from its centre.
const spheroidFragment=`
  varying vec3 vLocal;
  uniform vec3 uEye;
  uniform vec3 uBody;
  uniform vec4 uTint;
  float primitive(float v){return v*(.75-.25*v*v);}
  float column(float b2,float start,float end,float radius){
    float r2=radius*radius;
    float k=r2/(r2+b2);
    float a=start*inversesqrt(r2+b2+start*start);
    float b=end*inversesqrt(r2+1.);
    return k*k*(primitive(b)-primitive(a));
  }
  void main(){
    vec3 scale=vec3(1.,1.,1./uBody.x);
    vec3 o=uEye*scale;
    vec3 d=normalize(vLocal-uEye);
    vec3 n=normalize(d*scale);
    vec3 b=cross(o,n);
    float b2=dot(b,b);
    if(b2>=1.)discard;
    float lim=sqrt(1.-b2);
    float start=max(-lim,dot(o,n));
    if(start>=lim)discard;
    float r=uBody.y;
    float outer=.064*column(b2,start,lim,.40*r);
    float inner=.39*column(b2,start,lim,.175*r)+.91*column(b2,start,lim,.064*r);
    float core=1.6*column(b2,start,lim,.017*r);
    vec3 colour=(inner+core)*uTint.rgb+outer*mix(uTint.rgb,vec3(uTint.r),.43);
    gl_FragColor=vec4(colour*uBody.z/(uBody.x*length(d*scale)),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// Attribute values are normalised from signed shorts and unsigned bytes.
// A single lookup at the closest approach to the midplane estimates the
// absorption of resolved stars. The diffuse field uses full ray integration.
const stellarVertex=`
  attribute vec2 aStar;
  varying vec3 vEnergy;
  uniform vec3 uEye;
  uniform vec4 uStars;
  uniform sampler2D uDisc;
  uniform vec4 uProfile;
  float midplane(vec2 p){
    return uProfile.y*(dot(p,p)-.18)*(.74*p.x-.67*p.y);
  }
  void main(){
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    vec3 ray=position-uEye;
    float d=length(ray);
    float mag=aStar.x,hot=aStar.y;
    float near=1.-smoothstep(.012,.28,d);
    float resolved=smoothstep(38.,420.,uStars.y);
    float radius=(1.34+2.42*mag)*(1.+near*(.44+mag*.74));
    gl_PointSize=clamp(radius*(.65+.46*resolved),1.25,7.);
    vec3 tint=mix(vec3(1.,.69,.44),vec3(.39,.66,1.),hot);
    float trans=1.;
    if(uStars.w>0.){
      float a=uEye.z-midplane(uEye.xy);
      float b=position.z-midplane(position.xy);
      float t=clamp(a/(abs(a-b)>.00001?a-b:.00001),0.,1.);
      vec3 p=uEye+t*ray;
      float z=abs(p.z-midplane(p.xy))/uProfile.x;
      float tau=textureLod(uDisc,.5+.5*p.xy,1.3).b;
      float path=min(7.,d/(abs(a-b)+uProfile.x));
      trans=exp2(-tau*path*2.7/(1.+8.*z*z));
    }
    float light=(.009+.45*mag*mag)*(.24+.76*resolved);
    light*=1.+near*(1.+2.*mag);
    float fade=smoothstep(12.,102.,uStars.y)*smoothstep(.0008,.011,d);
    vEnergy=tint*vec3(trans,trans*sqrt(trans),trans*trans)*light*fade*uStars.x*uStars.z;
  }`;

const stellarFragment=`
  varying vec3 vEnergy;
  void main(){
    vec2 p=gl_PointCoord*2.-1.;
    float d=dot(p,p);
    float psf=exp2(-9.8*d)+.107*exp2(-3.85*d);
    gl_FragColor=vec4(vEnergy*psf,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Reuse one local stellar volume. Set the root transform before sampling. */
export function createResolvedGalaxy({lean=false,count=lean?9600:24000}={}){
  if(typeof lean!=='boolean'||!Number.isInteger(count)||count<0||count>250000)throw new RangeError('Invalid galaxy point budget');
  const options={lean,count};
  let fallback;
  const pixels=new Uint8Array(4*SIZE*SIZE),xyz=new Int16Array(3*count),light=new Uint8Array(2*count);
  // Reuse the warped disc integrator and its optical depth, mipmaps, eye
  // transform and atlas. Fixed bounds enclose the thickest model disc.
  const disc=buildStellarDisc({pixels,size:SIZE,count:0,height:.10,bend:.06,samples:lean?24:34});
  const {root,volume}=disc;
  const shared=volume.material.uniforms;
  const eye=shared.uEye.value,profile=shared.uProfile.value,tint=shared.uTint.value;
  const body=new Float32Array(3),gain=new Float32Array(4);
  const spheroid=new Mesh(new BoxGeometry(2,2,2),new ShaderMaterial({
    name:'Oblate stellar envelope',vertexShader:volume.material.vertexShader,fragmentShader:spheroidFragment,
    transparent:true,depthWrite:false,side:BackSide,blending:AdditiveBlending,
    uniforms:{uBody:{value:body},uEye:shared.uEye,uTint:shared.uTint}
  }));
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(xyz,3,true).setUsage(DynamicDrawUsage));
  geometry.setAttribute('aStar',new BufferAttribute(light,2,true).setUsage(DynamicDrawUsage));
  geometry.boundingSphere=new Sphere(new Vector3(),1.15);
  const stars=new Points(geometry,new ShaderMaterial({
    name:'Model stellar populations',vertexShader:stellarVertex,fragmentShader:stellarFragment,
    transparent:true,depthWrite:false,blending:AdditiveBlending,
    uniforms:{uStars:{value:gain},uEye:shared.uEye,uDisc:shared.uDisc,uProfile:shared.uProfile}
  }));
  spheroid.renderOrder=volume.renderOrder;stars.renderOrder=disc.stars.renderOrder;
  root.add(spheroid,stars);
  root.name='Model galaxy';
  let active=null,closed=false;
  function clear(){
    active=null;
    root.visible=volume.visible=spheroid.visible=stars.visible=disc.stars.visible=false;
    geometry.setDrawRange(0,0);
  }
  clear();
  function resolve(record,field){
    if(closed)throw new Error('Galaxy has been disposed');
    const p=galaxyParameters(record);
    if(field===undefined)field=(fallback??=createGalaxyFieldBuilder())(record,options);
    else if(!isGalaxyField(record,field,options))throw new RangeError('Mismatched galaxy field');
    // Keep attribute and texture identities across visits. The transferred
    // buffers can be collected immediately or used to prepare a second view.
    pixels.set(field.pixels);xyz.set(field.position);light.set(field.light);
    profile[0]=p.h;profile[1]=p.bend;profile[2]=p.bulge;
    body[0]=p.q;body[1]=p.scale;
    shared.uDisc.value.needsUpdate=true;
    geometry.attributes.position.needsUpdate=geometry.attributes.aStar.needsUpdate=true;
    volume.visible=!p.elliptical;
    spheroid.visible=p.elliptical;
    root.visible=false;
    active=p;
  }
  function sample(cameraPosition,focalPixels,opacity=1,budget=count){
    if(!active)return;
    if(!Number.isFinite(budget))throw new RangeError('Invalid visible point count');
    disc.sample(cameraPosition,focalPixels,opacity);
    const n=clamp(Math.floor(budget),0,count);
    const view=shared.uLight.value;
    const inside=1-smooth(.12,1.08,eye.length());
    // Ease the unresolved light down for the interior. Preserve a clear
    // foreground, even when the sightline traverses the entire dust layer.
    const diffuse=1-(active.elliptical?.59:.84)*inside;
    for(let i=0;i<3;i++)tint[i]=active.tint[i]*diffuse;
    tint[3]=1-.72*inside;
    body[2]=view[0]*.78;
    gain[0]=view[0];gain[1]=view[1];
    gain[2]=.87+.34*inside;
    gain[3]=active.elliptical?0:1;
    view[0]*=.86-.37*inside;
    stars.visible=view[1]>12&&n>0;
    geometry.setDrawRange(0,n);
  }
  function dispose(){
    if(closed)return;
    closed=true;fallback=null;clear();
    spheroid.material.dispose();spheroid.geometry.dispose();
    stars.material.dispose();geometry.dispose();
    disc.dispose();
  }
  return {root,stars,resolve,sample,clear,dispose,count,atlasBytes:pixels.byteLength,
    pointBytes:xyz.byteLength+light.byteLength,get family(){return active?.family??null;}};
}
