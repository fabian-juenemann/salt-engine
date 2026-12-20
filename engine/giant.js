import {
  Color,DataTexture,DoubleSide,Group,LinearFilter,LinearMipmapLinearFilter,
  Mesh,RingGeometry,ShaderMaterial,SphereGeometry,Vector3
} from 'three';
import {random,smooth} from './math.js';
import {WorldInverse} from './world-inverse.js';

const vertex=`
 varying vec3 vLocal;
 varying vec2 vUV;
 void main(){
   vLocal=position;vUV=uv;
   gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
 }`;
const shared=`
 varying vec3 vLocal;
 uniform vec3 sun,eye;
 uniform sampler2D strips;
 uniform float flatten;
 // Ring distance is measured in units of equatorial radius.
 vec4 ringAt(float r){
   return texture2D(strips,vec2((r-1.10)/1.26,.25));
 }
`;
const output=`
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
`;
const body=shared+`
 varying vec2 vUV;
 uniform sampler2D globe;
 uniform vec3 haze;
 uniform float drift;
 void main(){
   vec3 p=vLocal*vec3(1.,flatten,1.);
   vec3 n=normalize(vLocal*vec3(1.,1./flatten,1.)),v=normalize(eye-p);
   float view=clamp(dot(n,v),0.,1.);
   float lit=dot(n,sun);
   float slope=1.-view;
   #ifdef HAS_MAP
     vec3 col=texture2D(globe,vUV+vec2(drift,0.)).rgb;
   #else
     float theta=vUV.y+.00073*sin(vUV.x*100.53+vUV.y*100.+drift*51.);
     float lat=abs(theta-.5)*2.;
     float storm=.0148*pow(max(0.,sin(theta*533.+1.8*sin(theta*287.)+vUV.x*18.85)),3.);
     vec3 col=texture2D(strips,vec2(theta,.75)).rgb+storm;
     col=mix(col,vec3(.243,.35,.32),smoothstep(.64,.99,lat));
   #endif
   float light=1.;
   #ifdef HAS_RING
     float along=-p.y/(sun.y<0.?min(-.0001,sun.y):max(.0001,sun.y));
     float r=length(p.xz+sun.xz*along);
     float occlusion=ringAt(r).a;
     if(along>0.)light=exp2(-3.7*occlusion);
   #endif
   float wrap=smoothstep(-.094,.14,lit);
   float direct=wrap*(.139+1.6*max(lit,0.));
   float fres=exp2(-7.*view);
   float forward=.56+.57*max(0.,dot(-v,sun));
   vec3 c=col*(light*direct+.009+.022*slope*slope);
   c+=haze*light*fres*(.02+wrap*forward);
   c+=vec3(.49,.54,.73)*pow(slope,13.)*smoothstep(-.19,.25,lit)*.21;
   gl_FragColor=vec4(c,1.);
   `+output+`
 }`;
const ringsShader=shared+`
 void main(){
   vec3 p=vLocal;
   vec4 layer=ringAt(length(p.xz));
   // Shadow cone of the oblate body and longer optical paths at grazing angles.
   vec3 basis=vec3(1.,1./flatten,1.);
   vec3 d=normalize(sun*basis);
   float t=-dot(p,d);
   float edge=length(p+d*max(0.,t));
   float shadow=smoothstep(.983,1.018,edge);
   vec3 v=normalize(eye-p);
   float back=pow(max(0.,dot(-v,sun)),6.);
   float albedo=mix(.43,1.12,step(0.,v.y*sun.y));
   float density=1.-pow(max(.00001,1.-layer.a),.54/max(.08,abs(v.y)));
   vec3 c=layer.rgb*(.012+shadow*(albedo+back*.85));
   gl_FragColor=vec4(c,density);
   `+output+`
 }`;

function paint(seed){
 const rnd=random(seed),size=2048,rgba=new Uint8Array(size*8);
 const {sin}=Math;
 function band(x,left,right,gap=.0016){
   return smooth(left-gap,left+gap,x)*(1-smooth(right-gap,right+gap,x))
 }
 for(let i=0;i<size;i++){
   const u=(i+.5)/size,r=1.10+1.26*u;
   // Optical depth changes across the C, B, Cassini, A and F regions.
   let mass=.083*band(r,1.117,1.231)+.26*band(r,1.235,1.524)
     +.88*band(r,1.526,1.952)+.112*band(r,1.975,2.025)
     +.61*band(r,2.03,2.27)+.49*band(r,2.322,2.327,.0006);
   mass*=1-.96*band(r,2.21,2.216,.0007)-.81*band(r,2.264,2.266,.0006);
   mass*=1-.58*band(r,1.294,1.308)-.43*band(r,1.439,1.447);
   const spokes=.819+.09*sin(r*82.)+.057*sin(r*251.+sin(r*593.))+.086*sin(r*731.)+.15*(rnd()-.5);
   const ice=.24+.57*mass+.105*sin(r*13.4);
   const offset=i*4;
   rgba[offset]=240*ice*spokes;rgba[offset+1]=205*ice*spokes;
   rgba[offset+2]=(159*ice+8)*spokes;rgba[offset+3]=255*Math.min(.99,mass*spokes);
   const y=(u-.5)*2,l=Math.abs(y);
   const belt=.057*sin(y*31.)+.043*sin(y*72.)+.015*sin(y*321.)+.006*sin(y*1260.)+.021*(rnd()-.5);
   const a=1-.29*l+.12*band(y,-.065,.082)-.09*band(y,.22,.266)+belt;
   const o=offset+size*4;
   rgba[o]=Math.min(255,191*a);rgba[o+1]=147*a;rgba[o+2]=92*a+20*l;rgba[o+3]=255
 }
 // Put each strip on a separate vertical region to prevent the mip chain
 // from blending atmospheric colour with optical depth.
 const pixels=new Uint8Array(size*32*4);
 for(let y=0;y<32;y++){
   const i=(y>15?size*4:0);pixels.set(rgba.subarray(i,i+size*4),size*4*y)
 }
 const t=new DataTexture(pixels,size,32);t.generateMipmaps=true;
 t.minFilter=LinearMipmapLinearFilter;t.magFilter=LinearFilter;t.needsUpdate=true;return t
}
export class Giant{
 constructor({map=null,rings=false,flatten=.925,haze=0xffd791,seed=177,lean=false}={}){
   if(map&&!map.isTexture||!(Number.isFinite(flatten)&&flatten>0&&flatten<=1)||!Number.isInteger(seed))throw RangeError('Bad gas giant options');
   const root=this.root=new Group();
   this._inverseRoot=new WorldInverse();
   this.strips=!map||rings?paint(seed):null;
   const u=this.uniforms={globe:{value:map},strips:{value:this.strips},eye:{value:new Vector3(0,0,5)},
     sun:{value:new Vector3(.97,.3,.2).normalize()},flatten:{value:flatten},haze:{value:new Color(haze)},drift:{value:0}};
   const shell=this.shell=new Mesh(new SphereGeometry(1,lean?80:136,lean?56:96),
     new ShaderMaterial({vertexShader:vertex,fragmentShader:body,uniforms:u,
       defines:{...map?{HAS_MAP:1}:{},...rings?{HAS_RING:1}:{}}}));
   shell.scale.y=flatten;root.add(shell);
   if(rings){
     const geometry=new RingGeometry(1.1,2.36,lean?184:352,1).rotateX(-Math.PI/2);
     this.rings=new Mesh(geometry,new ShaderMaterial({vertexShader:vertex,fragmentShader:ringsShader,
       uniforms:u,transparent:true,side:DoubleSide,forceSinglePass:true,depthWrite:false}));
     root.add(this.rings)
   }
 }
 sample(time,camera,direction){
   const u=this.uniforms;
   if(camera.isVector3===true){
     if(!Number.isFinite(camera.x)||!Number.isFinite(camera.y)||!Number.isFinite(camera.z))throw RangeError('Invalid camera position');
     u.eye.value.copy(camera)
   }else camera.getWorldPosition(u.eye.value);
   this._inverseRoot.toLocal(this.root,u.eye.value);
   u.sun.value.copy(direction);
   if(u.sun.value.lengthSq()<1e-14||!Number.isFinite(time))throw RangeError('Invalid sun vector or time');
   // Uniform scale on root. Map the world direction into object coordinates.
   const a=u.sun.value.normalize(),m=this.root.matrixWorld.elements,x=a.x,y=a.y,z=a.z;
   a.set(x*m[0]+y*m[1]+z*m[2],x*m[4]+y*m[5]+z*m[6],x*m[8]+y*m[9]+z*m[10]).normalize();
   u.drift.value=time*.002;return this
 }
 dispose(){
   this.root.removeFromParent();this.strips?.dispose();
   for(const o of this.root.children){o.material.dispose();o.geometry.dispose()}
 }
}
