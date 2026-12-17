import {Vector2,Vector3,Vector4} from 'three';

// Project incoming sunlight through a rectangular or skewed pane. The same
// linear transmission field can modulate a surface and a participating medium.
const shader=`
uniform sampler2D paneMap;
uniform vec3 paneNormal,paneOrigin,paneU,paneV,paneSun;
uniform vec4 paneParams;
vec3 tintAt(vec3 P){
  vec3 p=P-paneOrigin;
  float k=dot(paneNormal,paneSun),h=-dot(paneNormal,p);
  if(abs(k)<.00001 || k*h<0. || paneParams.x<=0.)return vec3(1.);
  vec3 q=p+paneSun*(h/k);
  vec2 uv=vec2(dot(q,paneU),dot(q,paneV));
  vec2 gap=min(uv,1.-uv);
  float limit=min(gap.x,gap.y);
  if(limit<0.)return vec3(1.);
  float cover=paneParams.y>0.?smoothstep(0.,max(.000001,paneParams.y),limit):1.;
  vec4 t=textureLod(paneMap,uv,paneParams.z);
  return mix(vec3(1.),t.rgb,cover*paneParams.x*t.a);
}
`;
const v=x=>x?.isVector3?x.clone():new Vector3().fromArray(x);
const slot=value=>({value});
const paneTexture=t=>t?.isTexture&&!t.isCubeTexture&&!t.isData3DTexture&&!t.isDataArrayTexture&&!t.isCompressedArrayTexture&&!t.isDepthTexture;
function validate(strength,feather,lod){
 if(!(strength>=0&&strength<=1&&feather>=0&&feather<=.5&&lod>=0&&Number.isFinite(strength+feather+lod)))throw RangeError('Bad sun window parameters')
}
export class SunWindow{
 constructor(lighting,{origin=[0,0,0],u=[1,0,0],v:axis=[0,1,0],map,strength=1,feather=0,lod=0,index=0}={}){
   if(!paneTexture(map)||!lighting?.uniforms?.saltSun||!Number.isInteger(index)||index<0||index>63)throw TypeError('Expected a 2D glass map, light and optional index 0 through 63');
   validate(strength,feather,lod);
   this.lighting=lighting;this.origin=new Vector3();this.normal=new Vector3();
   this.du=new Vector3();this.dv=new Vector3();this.params=new Vector4(strength,feather,lod,0);
   this.place(origin,u,axis);
   const name='pane'+index;
   this.header=shader.replace(/\bpane/g,name);
   this.sampler=slot(map);
   this.uniforms={[name+'Map']:this.sampler,[name+'Sun']:lighting.uniforms.saltSun,
    [name+'Normal']:slot(this.normal),[name+'Origin']:slot(this.origin),[name+'U']:slot(this.du),
    [name+'V']:slot(this.dv),[name+'Params']:slot(this.params)}
 }
 get strength(){return this.params.x}
 set strength(s){validate(s,this.params.y,this.params.z);this.params.x=s}
 get map(){return this.sampler.value}
 set map(m){if(!paneTexture(m))throw TypeError('Expected a 2D glass map');this.sampler.value=m}
 place(origin,u,axis){
   const o=v(origin),a=v(u),b=v(axis),cross=new Vector3().crossVectors(a,b);
   const det=cross.lengthSq(),aa=a.lengthSq(),bb=b.lengthSq(),ab=a.dot(b);
   if(!(Number.isFinite(o.lengthSq()+det+aa+bb)&&det>1e-10*aa*bb&&aa>0&&bb>0))throw RangeError('Invalid glass axes');
   this.origin.copy(o);this.normal.copy(cross).normalize();
   this.du.copy(a).multiplyScalar(bb).addScaledVector(b,-ab).multiplyScalar(1/det);
   this.dv.copy(b).multiplyScalar(aa).addScaledVector(a,-ab).multiplyScalar(1/det);
   return this
 }
 project(point,out=new Vector2()){
   const d=this.lighting.uniforms.saltSun.value,n=this.normal,k=n.dot(d);
   if(Math.abs(k)<1e-5)return null;
   const x=point.x-this.origin.x,y=point.y-this.origin.y,z=point.z-this.origin.z;
   const t=-(x*n.x+y*n.y+z*n.z)/k;
   if(t < -1e-10)return null;
   const a=this.du,b=this.dv;
   const u=x*a.x+y*a.y+z*a.z+t*d.dot(a),v=x*b.x+y*b.y+z*b.z+t*d.dot(b);
   return u>=-1e-10&&v>=-1e-10&&u<=1+1e-10&&v<=1+1e-10?out.set(Math.min(1,Math.max(0,u)),Math.min(1,Math.max(0,v))):null
 }
}
