import {AdditiveBlending,BufferAttribute,BufferGeometry,Points,ShaderMaterial} from 'three';
import {random,TAU} from './math.js';

// Illustrative 3D filaments. Small knots have a normalized point spread.
// Resolved sources include an inclined stellar disc, dust lanes and a bulge.
const vs=`
attribute vec4 shape;
attribute vec4 colour;
uniform vec2 lens;
varying vec4 light;
varying vec4 tilt;
void main(){
 vec4 eye=modelViewMatrix*vec4(position,1.);
 gl_Position=projectionMatrix*eye;
 float d=max(.00001,-eye.z);
 float s=shape.x*lens.x*projectionMatrix[1][1]/d;
 float radius=clamp(s,1.3,188.);
 float nearFade=1.-smoothstep(80.,225.,s);
 float l=clamp(s/radius,.06,1.);
 gl_PointSize=ceil(radius*2.);
 tilt=vec4(shape.yz,shape.w,radius);
 light=vec4(colour.rgb*lens.y*nearFade*l*l,colour.a);
 gl_Position.z=gl_Position.w;
 if(s<.035||s>=225.||eye.z>=0.)gl_Position=vec4(0.,0.,-2.,1.);
}`;
const fs=`
varying vec4 light;
varying vec4 tilt;
void main(){
 vec2 uv=gl_PointCoord*2.-1.;
 float rr=dot(uv,uv);
 if(rr>=1.)discard;
 vec3 rgb;
 if(tilt.z<0.){
   rgb=light.rgb*exp2(-rr*7.9);
 }else{
   vec2 q=vec2(dot(uv,tilt.xy),dot(uv,vec2(-tilt.y,tilt.x)));
   q.y/=mix(1.,tilt.z,smoothstep(1.4,6.,tilt.a));
   float r=length(q);
   float disc=exp2(-r*7.7);
   float core=exp2(-rr*min(370.,tilt.a*tilt.a*.4+1.6));
   float arm=1.;
   if(tilt.a>3.){
     float phi=atan(q.y,q.x+.00001)*2.+log(.065+r)*(5.+light.a*2.7);
     float n=fract(52.982*fract(dot(floor(q*63.),vec2(.06711,.005837))));
     float strand=.5+.5*sin(phi+sin(q.y*21.)*.45+.25*n);
     float knots=pow(strand,4.)*(.46+n)*2.1;
     arm=mix(1.,.34+knots,smoothstep(3.,11.,tilt.a)*smoothstep(.0,.13,r)*light.a);
   }
   vec3 tint=mix(vec3(1.,.76,.49),vec3(.48,.74,1.),smoothstep(.06,.46,r)*light.a);
   rgb=light.rgb*(disc*arm*tint*1.67+vec3(1.,.88,.72)*core*.64+.006*exp2(-rr*6.));
 }
 gl_FragColor=vec4(rgb*(1.-smoothstep(.71,1.,rr)),1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;

function strands(rnd){
 const nodes=[[-.064,.021,.371],[.113,-.058,.29],[.041,.03,.20],[-.125,-.044,.188],
   [-.045,-.012,.076],[.038,.017,.082],[-.012,.011,.036],[.008,-.007,.019],[0,0,0]];
 for(let j=0;j<533;j++)nodes.push([rnd()*1.08-.54,rnd()*.74-.37,rnd()*.92-.58]);
 const edges=[],dist=new Float64Array(4),nearest=new Int32Array(4);
 for(let k=0;k<nodes.length;k++){
   const [x,y,z]=nodes[k];dist.fill(Infinity);
   for(let j=0;j<nodes.length;j++){
     if(k===j)continue;
     const t=nodes[j],d=(x-t[0])**2+(y-t[1])**2+(z-t[2])**2;
     if(d>=dist[3])continue;
     let i=3;
     while(i&&dist[i-1]>d){dist[i]=dist[i-1];nearest[i]=nearest[i-1];i--}
     nearest[i]=j;dist[i]=d
   }
   for(const j of nearest)if(k<j)edges.push([nodes[k],nodes[j],.1+.83*rnd()])
 }
 return edges
}
export class DeepField{
 constructor({seed=148,count=34000,span=1}={}){
   if(!Number.isSafeInteger(seed)||!Number.isInteger(count)||count<64||count>250000||!(span>0&&span<=1e20))throw RangeError('Bad deep field dimensions');
   const rnd=random(seed),pos=new Float32Array(count*3),shape=new Float32Array(count*4),light=new Float32Array(count*4);
   const dice=()=>rnd()+rnd()+rnd()+rnd()-2;
   let i=0;
   const source=(x,y,z,size,lum,heat,gas=false,flat=.19+.81*rnd(),angle=rnd()*TAU)=>{
     const j=i*4;
     pos[3*i]=x*span;pos[3*i+1]=y*span;pos[3*i+2]=z*span;
     shape[j]=size*span;shape[j+1]=Math.cos(angle);shape[j+2]=Math.sin(angle);shape[j+3]=gas?-1:flat;
     light[j]=lum*(.33+heat*.9);light[j+1]=lum*(.57+heat*.27);light[j+2]=lum*(1.15-.78*heat);
     light[j+3]=rnd()<.17?.02:.66+.34*rnd();
     ++i
   };
   const edges=strands(rnd);
   source(-.044,.021,.37,.017,.71,.3,false,.52,.52);
   source(.063,-.018,.382,.019,.53,.44,false,.25,-.6);
   source(-.015,-.011,.303,.007,.57,.45,false,.87,.8);
   source(.025,.013,.277,.009,.64,.26,false,.28,-1.34);
   while(i<count){
     if(i<count*.21){
       const r=rnd();
       source(rnd()-.5,rnd()*.8-.4,rnd()-.6,.00045+.0028*r**8,.22+.38*r,rnd());continue
     }
     const e=edges[Math.floor(rnd()*edges.length)],a=e[0],b=e[1],s=e[2];
     const t=rnd(),u=1-t,w=t*u*4,wide=rnd()>.81,jitter=(wide?.022:.0026)*(.58+rnd()*1.96)*s;
     const x=a[0]*u+b[0]*t+jitter*dice()+.003*w*s;
     const y=a[1]*u+b[1]*t+jitter*dice()+.008*w*(s-.5);
     const z=a[2]*u+b[2]*t+jitter*dice();
     if(x*x+y*y+z*z<.00014)continue;
     const r=rnd(),heat=Math.min(1,.08+.57*rnd()+.31*(1-w));
     if(wide&&rnd()<.69)source(x,y,z,.009+rnd()*.024,.00039*s,heat*.41,true);
     else source(x,y,z,(.00051+.00248*r**7)*(.3+s),s*(.12+.55*r),heat)
   }
   const g=new BufferGeometry();
   g.setAttribute('position',new BufferAttribute(pos,3));
   g.setAttribute('shape',new BufferAttribute(shape,4));g.setAttribute('colour',new BufferAttribute(light,4));
   const m=new ShaderMaterial({vertexShader:vs,fragmentShader:fs,blending:AdditiveBlending,depthWrite:false,
     uniforms:{lens:{value:new Float32Array([450,1])}}});
   this.root=new Points(g,m);this.root.name='Deep field';this.root.frustumCulled=false;this.root.renderOrder=9998;
   this.bytes=pos.byteLength+light.byteLength+shape.byteLength
 }
 sample(height,intensity=1){
   if(!Number.isFinite(height)||height<=0||!Number.isFinite(intensity)||intensity<0)throw RangeError('Invalid deep field sample');
   const v=this.root.material.uniforms.lens.value;v[0]=height*.5;v[1]=intensity;this.root.visible=intensity>0;return this
 }
 dispose(){
   this.root.removeFromParent();this.root.geometry.dispose();this.root.material.dispose()
 }
}
