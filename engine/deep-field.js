import {AdditiveBlending,BufferAttribute,BufferGeometry,Matrix4,Points,ShaderMaterial,Sphere,Vector4} from 'three';
import {random,TAU} from './math.js';

// Illustrative 3D filaments. Small knots have a normalised point spread.
// Resolved sources include an inclined stellar disc, dust lanes and a bulge.
const vs=`
attribute vec4 shape;
attribute vec4 colour;
uniform vec2 lens;
uniform vec2 limits;
varying vec4 light;
varying vec4 tilt;
void main(){
 vec4 eye=modelViewMatrix*vec4(position,1.);
 float d=max(.00001,-eye.z);
 float s=shape.x*lens.x*projectionMatrix[1][1]/d;
 if(eye.z>=0.||s<.035||s>=225.||max(colour.r,max(colour.g,colour.b))<=0.){
   gl_Position=vec4(0.,0.,-2.,1.);
   gl_PointSize=1.;
   return;
 }
 gl_Position=projectionMatrix*eye;
 gl_Position.z=gl_Position.w;
 float radius=clamp(s,1.3,shape.w<0.?limits.y:limits.x);
 float nearFade=1.-smoothstep(80.,225.,s);
 float l=clamp(s/radius,.06,1.);
 gl_PointSize=ceil(radius*2.);
 tilt=vec4(shape.yz,shape.w<0.?-1.:mix(1.,shape.w,smoothstep(1.4,6.,radius)),radius);
 vec3 rgb=colour.rgb;
 #ifdef PACKED_COLOUR
   rgb*=rgb;
 #endif
 light=vec4(rgb*lens.y*nearFade*l*l,colour.a);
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
   q.y/=tilt.z;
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

// The shader pins depth and paints points beyond their centres. Three's
// six-plane object test knows neither the active viewport nor the sprite size.
function fieldPoints(g,material){
 const p=new Points(g,material),view=new Matrix4(),clip=new Matrix4(),viewport=new Vector4();
 const position=g.attributes.position,version=position.version;
 p.frustumCulled=false;
 let hidden=false,start,count;
 function restore(){
   if(hidden){g.setDrawRange(start,count);hidden=false}
 }
 p.onAfterRender=restore;
 p.onBeforeRender=function(renderer,scene,camera,geometry,current){
   restore();
   if(geometry!==g||g.index||!g.boundingBox||!g.drawRange.count||
      g.attributes.position!==position||position.version!==version||
      (renderer?.capabilities?.precision??'highp')!=='highp'||
      (material.precision??'highp')!=='highp'||
      current!==material||material.vertexShader!==vs||
      material.onBeforeCompile!==ShaderMaterial.prototype.onBeforeCompile||
      material.onBeforeRender!==ShaderMaterial.prototype.onBeforeRender||
      !renderer?.getCurrentViewport||!camera?.projectionMatrix||
      !camera.matrixWorldInverse||camera.isArrayCamera)return;
   renderer.getCurrentViewport(viewport);
   const w=viewport.z,h=viewport.w,limits=material.uniforms.limits?.value;
   if(!limits||!(w>0&&h>0&&Number.isFinite(w+h)))return;
   // Convert a radius in framebuffer pixels to a margin in clip space.
   // Include one pixel on each side for rasterisation and rounding.
   const diameter=Math.ceil(2*Math.max(limits[0],limits[1]))+2;
   if(!(diameter>2&&Number.isFinite(diameter)))return;
   view.multiplyMatrices(camera.matrixWorldInverse,p.matrixWorld);
   clip.multiplyMatrices(camera.projectionMatrix,view);
   const m=clip.elements,v=view.elements,proj=camera.projectionMatrix.elements;
   const {min,max}=g.boundingBox;
   const a=Math.max(Math.abs(min.x),Math.abs(max.x)),b=Math.max(Math.abs(min.y),Math.abs(max.y));
   const c=Math.max(Math.abs(min.z),Math.abs(max.z));
   // Bound floating point error before cancellation in both matrix products.
   let eye=1;
   for(let j=0;j<4;j++)eye=Math.max(eye,a*Math.abs(v[j])+b*Math.abs(v[j+4])+
     c*Math.abs(v[j+8])+Math.abs(v[j+12]));
   for(let i=0;i<4;i++){
     const row=i>>1,sign=i&1?-1:1,margin=1+diameter/(row?h:w);
     const x=sign*m[row]+margin*m[3],y=sign*m[row+4]+margin*m[7];
     const z=sign*m[row+8]+margin*m[11],d=sign*m[row+12]+margin*m[15];
     const far=d+x*(x<0?min.x:max.x)+y*(y<0?min.y:max.y)+z*(z<0?min.z:max.z);
     let magnitude=0;
     for(let j=0;j<16;j+=4)magnitude+=Math.abs(proj[j+row])+margin*Math.abs(proj[j+3]);
     if(Number.isFinite(far)&&far < -1e-5*eye*magnitude){
       start=g.drawRange.start;count=g.drawRange.count;hidden=true;
       // An empty range beyond the last vertex also skips the empty GL draw in r187.
       g.setDrawRange(g.attributes.position.count+1,0);
       return
     }
   }
 };
 g.addEventListener('dispose',restore);
 return p
}

function strands(rnd){
 const nodes=[[-.064,.021,.371],[.113,-.058,.29],[.041,.03,.20],[-.125,-.044,.188],
   [-.045,-.012,.076],[.038,.017,.082],[-.012,.011,.036],[.008,-.007,.019],[0,0,0]];
 for(let j=0;j<533;j++)nodes.push([rnd()*1.08-.54,rnd()*.74-.37,rnd()*.92-.58]);
 const n=nodes.length,edges=[],dist=new Float64Array(4*n).fill(Infinity),nearest=new Uint16Array(4*n);
 const insert=(k,j,d)=>{
   const base=k*4;
   let i=base+3;
   while(i>base&&dist[i-1]>d){dist[i]=dist[i-1];nearest[i]=nearest[i-1];i--}
   nearest[i]=j;dist[i]=d
 };
 // Visit each pair once. Both lists still receive candidates in ascending index order.
 for(let k=0;k<n;k++){
   const [x,y,z]=nodes[k];
   for(let j=k+1;j<n;j++){
     const t=nodes[j],d=(x-t[0])**2+(y-t[1])**2+(z-t[2])**2;
     if(d<dist[k*4+3])insert(k,j,d);
     if(d<dist[j*4+3])insert(j,k,d)
   }
   for(let i=k*4;i<k*4+4;i++){
     const j=nearest[i];
     if(k<j)edges.push([nodes[k],nodes[j],.1+.83*rnd()])
   }
 }
 return edges
}
export class DeepField{
 constructor({seed=148,count=34000,span=1,clearRadius=0,discLimit=188,mistLimit=188,packedColour=false}={}){
   if(!Number.isSafeInteger(seed)||!Number.isInteger(count)||count<64||count>250000||!Number.isFinite(span)||!(span>0&&span<=1e20))throw RangeError('Bad deep field dimensions');
   if(!Number.isFinite(clearRadius)||clearRadius<0||![discLimit,mistLimit].every(r=>Number.isFinite(r)&&r>=1.3&&r<=188))throw RangeError('Bad deep field limits');
   if(typeof packedColour!=='boolean')throw TypeError('Expected a boolean for packedColour');
   const fade=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
   const rnd=random(seed),pos=new Float32Array(count*3),shape=new Float32Array(count*4);
   const light=packedColour?new Uint16Array(count*4):new Float32Array(count*4);
   const dice=()=>rnd()+rnd()+rnd()+rnd()-2;
   let i=0;
   const source=(x,y,z,size,lum,heat,gas=false,flat=.19+.81*rnd(),angle=rnd()*TAU)=>{
     const j=i*4;
     pos[3*i]=x*span;pos[3*i+1]=y*span;pos[3*i+2]=z*span;
     shape[j]=size*span;shape[j+1]=Math.cos(angle);shape[j+2]=Math.sin(angle);shape[j+3]=gas?-1:flat;
     // The clearing is fixed in the source frame. Pay once when sampling the field.
     if(clearRadius>0){
       const r=Math.sqrt(x*x+y*y+z*z)*span/clearRadius;
       lum*=gas?fade((r-5/62)/(9/62)):fade((r-30/62)/(32/62));
     }
     const red=lum*(.33+heat*.9),green=lum*(.57+heat*.27),blue=lum*(1.15-.78*heat);
     const arm=rnd()<.17?.02:.66+.34*rnd();
     if(packedColour){
       // Square roots preserve faint mist. The fourth channel is a linear arm weight.
       // Limit bright channels before rounding to avoid wrapping at the upper bound.
       light[j]=65535*Math.sqrt(Math.min(1,red))+.5;
       light[j+1]=65535*Math.sqrt(Math.min(1,green))+.5;
       light[j+2]=65535*Math.sqrt(Math.min(1,blue))+.5;
       light[j+3]=65535*Math.min(1,arm)+.5
     }else{
       light[j]=red;light[j+1]=green;light[j+2]=blue;light[j+3]=arm
     }
     ++i
   };
   const edges=strands(rnd);
   source(-.044,.021,.37,.017,.71,.3,false,.52,.52);
   source(.063,-.018,.382,.019,.53,.44,false,.25,-.6);
   source(-.015,-.011,.303,.007,.57,.45,false,.87,.8);
   source(.025,.013,.277,.009,.64,.26,false,.28,-1.34);
   while(i<count){
     if(i<count*.21){
       const r=rnd(),r2=r*r,r4=r2*r2;
       source(rnd()-.5,rnd()*.8-.4,rnd()-.6,.00045+.0028*(r4*r4),.22+.38*r,rnd());continue
     }
     const e=edges[Math.floor(rnd()*edges.length)],a=e[0],b=e[1],s=e[2];
     const t=rnd(),u=1-t,w=t*u*4,wide=rnd()>.81,jitter=(wide?.022:.0026)*(.58+rnd()*1.96)*s;
     const x=a[0]*u+b[0]*t+jitter*dice()+.003*w*s;
     const y=a[1]*u+b[1]*t+jitter*dice()+.008*w*(s-.5);
     const z=a[2]*u+b[2]*t+jitter*dice();
     if(x*x+y*y+z*z<.00014)continue;
     const r=rnd(),r2=r*r,heat=Math.min(1,.08+.57*rnd()+.31*(1-w));
     if(wide&&rnd()<.69)source(x,y,z,.009+rnd()*.024,.00039*s,heat*.41,true);
     else source(x,y,z,(.00051+.00248*(r2*r2*r2*r))*(.3+s),s*(.12+.55*r),heat)
   }
   const g=new BufferGeometry();
   g.setAttribute('position',new BufferAttribute(pos,3));
   g.setAttribute('shape',new BufferAttribute(shape,4));g.setAttribute('colour',new BufferAttribute(light,4,packedColour));
   g.computeBoundingBox();
   g.boundingSphere=g.boundingBox.getBoundingSphere(new Sphere());
   const m=new ShaderMaterial({vertexShader:vs,fragmentShader:fs,blending:AdditiveBlending,depthWrite:false,
     defines:packedColour?{PACKED_COLOUR:1}:{},
     uniforms:{lens:{value:new Float32Array([450,1])},limits:{value:new Float32Array([discLimit,mistLimit])}}});
   this.root=fieldPoints(g,m);this.root.name='Deep field';this.root.renderOrder=9998;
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
