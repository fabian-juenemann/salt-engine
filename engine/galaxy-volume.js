// A compact stellar volume in local coordinates. Atlas channels encode old
// light, young associations, extinction and emission. No camera-facing sheets.
import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry,
  CustomBlending, DataTexture, Group, LinearFilter, LinearMipmapLinearFilter,
  Mesh, OneFactor, OneMinusSrcAlphaFactor, Points, ShaderMaterial, Vector3
} from 'three';
import { clamp, random, smooth } from './math.js';
import { WorldInverse } from './world-inverse.js';

const vertexShader = `
varying vec3 vLocal;
void main(){
  vLocal=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;

const fragmentShader = `
varying vec3 vLocal;
uniform sampler2D uDisc;
uniform vec3 uEye;
uniform vec4 uProfile; // height scale, distortion, bulge luminosity, depth limit
uniform vec4 uLight;   // opacity, angular radius in px, atlas side, sample budget
uniform vec4 uTint;    // unresolved light from old (RGB) and young (A) stars
uniform float uShare;  // share of the steps, 1 for all of them
float square(float x){return x*x;}
float ridge(float x){return 1./square(1.+x*x);}
float warp(vec2 p){
  return uProfile.y*(dot(p,p)-.18)*(p.x*.74-p.y*.67);
}
// Projection of a triaxial luminosity distribution along a half-line.
float column(vec3 o,vec3 d,vec3 radii){
  vec3 p=o/radii,q=d/radii;
  float s=inversesqrt(dot(q,q));
  vec3 v=q*s;
  float t=-dot(p,v);
  vec3 m=p+t*v;
  return exp2(-dot(m,m))*s/radii.x*smoothstep(-1.7,1.7,t);
}
void main(){
  vec3 o=uEye;
  vec3 ray=vLocal-o;
  vec3 d=normalize(ray);
  vec3 box=vec3(1.,1.,uProfile.w);
  vec3 safe=mix(vec3(.000001),d,greaterThan(abs(d),vec3(.000001)));
  vec3 lo=(-box-o)/safe,hi=(box-o)/safe;
  vec3 front=min(lo,hi),back=max(lo,hi);
  float nearT=max(0.,max(front.x,max(front.y,front.z)));
  float farT=min(back.x,min(back.y,back.z));
  if(farT<=nearT)discard;
  float centre=-dot(o,d);
  float h=uProfile.x;
  vec3 light=vec3(0.);
  float veil=0.;
  float trans=1.;
  float span=farT-nearT;
  float edge=1.-smoothstep(.019,.26,abs(d.z));
  float mid=clamp(-o.z/safe.z,nearT,farT);
  float hit=clamp((warp(o.xy+d.xy*mid)-o.z)/safe.z,nearT,farT);
  float focus=mix((hit-nearT)/span,.5,edge);
  float raw=mix(10.,uLight.w,smoothstep(8.,128.,uLight.y))*(.69+.31*(1.-smoothstep(.20,.64,abs(d.z))));
  float full=floor(raw+.5);
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
  // Between half and all of the steps, some pixels take all and the others half.
  // While the share rises, each pixel changes once. A rising number of steps would
  // move the samples of every pixel in every frame, and a dust lane would waver.
  // A small disc keeps its steps: it covers few pixels.
  bool whole=grain<2.*uShare-1.;
  float n=whole?full:max(min(full,13.),.5*raw);
  float inv=1./n;
  // A bulge can make the enclosing box much taller than a thin disc.
  float coreStep=min(.116,2.4*h/uProfile.w);
  float t=nearT;
  float texels=.5*uLight.z;
  float pixel=max(1.,texels/max(1.,uLight.y));
  float stride=length(d.xy)*texels*.13;
  float spread=1.04*texels;
  // The youngest associations and gas occupy a thinner layer than the
  // evolved population. Scale the amplitude with the inverse thickness
  // to conserve the column integral for a uniform, face-on patch.
  float thin=1.+min(1.1,9.*h)*clamp((full-8.)*.125,0.,1.);
  vec3 youngColour=thin*vec3(.245,.343,.605)*uTint.a;
  vec3 emission=thin*vec3(1.05,.17,.35);
  float dust=2.72*thin;
  // Once individual clusters resolve, the near camera magnifies the
  // sampling grain of the surrounding gas. Reduce the jitter in that view.
  // With half of the steps it would show as dots at the edge of a dust lane.
  float jitter=whole?.50+.135*uTint.a*(grain-.5):.50;
  for(int i=0;i<42;i++){
    if(float(i)>=n)break;
    float u=min(1.,float(i+1)*inv);
    float a=u-focus;
    float s=a/max(.0001,a<0.?focus:1.-focus);
    float b=focus+a*mix(coreStep,1.,s*s);
    float nextT=nearT+span*mix(b,u,edge*.94);
    float stepT=max(0.,nextT-t);
    float at=t+jitter*stepT;
    vec3 p=o+at*d;
    t=nextT;
    float r2=dot(p.xy,p.xy);
    if(r2>=1.)continue;
    float scale=h*(.93+.47*r2);
    float dz=p.z-warp(p.xy);
    float z=dz/scale;
    if(abs(z)>6.)continue;
    // Fine associations have a short vertical extent. Widen the filter
    // with physical distance from the local disc so a single bright texel
    // cannot project as a column through the full depth of the galaxy.
    float footprint=max(pixel,max(stride*stepT,spread*abs(dz)-.6));
    float lod=min(8.,log2(footprint));
    vec4 lane=textureLod(uDisc,.5+.5*p.xy,lod);
    // Radial emissivity is stored with a square-root transfer curve.
    float old=ridge(z*.77)*lane.r*lane.r;
    float plane=thin*z;
    float young=ridge(plane*1.72)*lane.g*lane.g;
    float gas=ridge(plane*2.35);
    float lengthH=stepT/scale;
    float tau=lane.b*gas*lengthH*dust;
    float tr=exp2(-tau);
    float emit=trans*(1.+tr)*.5*lengthH;
    vec3 source=old*.27*uTint.rgb+young*youngColour+gas*lane.a*emission;
    light+=source*vec3(1.,sqrt(trans),trans)*emit;
    veil+=tau*smoothstep(-.058,.058,centre-at);
    trans*=tr;
    if(trans<.005||u>=1.)break;
  }
  if(uProfile.z>0.){
    float wide=column(o,d,vec3(.139,.121,.092));
    float inner=column(o,d,vec3(.056,.05,.04));
    float core=column(o,d,vec3(.012,.012,.01));
    light+=vec3(1.,.759,.524)*(.185*wide+.65*inner+1.45*core)*uProfile.z
       *exp2(-vec3(1.,1.43,2.1)*veil);
  }
  gl_FragColor=uLight.x*vec4(light,1.-trans*sqrt(trans));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const starVertex = `
attribute vec2 aStar;
uniform vec4 uLight;
varying vec3 vRadiance;
void main(){
  vec4 v=modelViewMatrix*vec4(position,1.);
  gl_Position=projectionMatrix*v;
  float mag=aStar.x;
  float hot=aStar.y;
  // The field populations leave an unused interval between .38 and .62.
  // In that interval the packed byte describes a resolved hot association.
  float weight=1.;
  if(hot>.39&&hot<.61){
    hot=.76+1.2*(hot-.4);
    weight=uLight.z;
  }
  vec3 tint=mix(vec3(1.,.78,.53),vec3(.44,.67,1.),hot);
  float fade=smoothstep(12.,112.,uLight.y);
  float scale=clamp(sqrt(uLight.y/275.),.45,1.65);
  gl_PointSize=clamp((2.04+mag*1.41)*scale,1.45,4.7);
  vRadiance=tint*(.007+mag*mag*.47)*uLight.x*fade*weight;
}`;
const starFragment = `
varying vec3 vRadiance;
void main(){
  vec2 q=gl_PointCoord*2.-1.;
  float r=dot(q,q);
  gl_FragColor=vec4(vRadiance*(exp2(-7.3*r)+.033*exp2(-2.2*r)),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const pack=x=>Math.round(clamp(x,-1,1)*32767);
const localVector=v=>v&&[v.x,v.y,v.z].every(n=>Number.isFinite(n)&&Math.abs(n)<=1);
function validCluster(c){
  return c&&localVector(c.centre)&&(c.extension===undefined||localVector(c.extension))&&
    Number.isInteger(c.count)&&c.count>0&&c.count<=250000&&
    Number.isFinite(c.radius)&&c.radius>0&&c.radius<=1&&
    Number.isFinite(c.peak)&&c.peak>0&&c.peak<=1;
}

// The star shader reads the colour bytes 98 to 157 as members of a cluster.
const reserved=(x,i)=>i%2===1&&x>97&&x<158;
function validCatalogue({position,light},count){
  return position instanceof Int16Array&&light instanceof Uint8Array&&
    light.length>0&&light.length%2===0&&position.length===1.5*light.length&&light.length<=2*count&&
    !light.some(reserved);
}

// Concentrate faint samples near a star-forming region after the general
// population has been packed. Keep both the draw count and the original
// random sequence outside the region. No extra vertex attributes are needed.
// Behind a catalogue the groups take free slots instead, and no star moves.
function concentrate(clusters,data,size,seed,position,colour,placed,known){
  const next=random(seed^0x5d6e93),end=known?colour.length/2:placed;
  let slot=known,core=null;
  for(const {centre,radius,count,peak,extension} of clusters){
    for(let i=0;i<count;i++){
      // Sample a compact 3D population, optionally along a short filament.
      const z=2*next()-1,phi=2*Math.PI*next();
      const r=radius*Math.sqrt((i+next())/count),xy=r*Math.sqrt(1-z*z);
      const along=extension?Math.sqrt(next()):0;
      const x=centre.x+xy*Math.cos(phi)+along*(extension?.x??0);
      const y=centre.y+xy*Math.sin(phi)+along*(extension?.y??0);
      const depth=centre.z+r*z+along*(extension?.z??0);
      if(Math.max(Math.abs(x),Math.abs(y),Math.abs(depth))>=1)continue;
      const texel=Math.floor((x+1)*size*.5)+size*Math.floor((y+1)*size*.5);
      if(!data[4*texel+1])continue;
      // Only reassign dim points within 8% of the disc radius. The cursor
      // visits each existing point at most once, even in a sparse field.
      for(;;slot++){
        if(slot>=end)return {core,slot};
        if(known)break;
        if(colour[2*slot]>51)continue;
        const dx=position[3*slot]/32767-centre.x,dy=position[3*slot+1]/32767-centre.y;
        const dz=position[3*slot+2]/32767-centre.z;
        if(dx*dx+dy*dy+dz*dz<=.08*.08)break;
      }
      if(!core)core={centre:new Vector3().copy(centre),radius};
      position[3*slot]=pack(x);position[3*slot+1]=pack(y);position[3*slot+2]=pack(depth);
      // A few bright stars carry the light when the group is unresolved.
      colour[2*slot]=Math.round(255*peak*(i===0?1:.28+.64*next()**2));
      colour[2*slot+1]=Math.round(255*(.4+.2*next()));
      slot++;
    }
  }
  return {core,slot};
}

function makePopulation(data,size,count,seed,height,bend,clusters,catalogue) {
  const next=random(seed);
  // Catalogued stars replace the synthetic population. Nothing invented is
  // mixed in, except the groups that the caller asks for by name.
  const known=catalogue ? catalogue.light.length/2 : 0;
  const slots=known ? Math.min(count,(clusters??[]).reduce((n,c)=>n+c.count,known)) : count;
  const position=new Int16Array(slots*3), colour=new Uint8Array(slots*2);
  const youngHeight=.57*height/Math.min(2.1,1+9*height);
  const spread=clamp(.14*height,.003,.012);
  if(known){position.set(catalogue.position);colour.set(catalogue.light)}
  let placed=known,companions=0,cx,cy,cz;
  for(let i=0;i<count&&!known;i++){
    let x,y,j,young,old;
    const grouped=companions>0;
    if(grouped){
      // Spend part of the existing point budget on loose associations.
      // Only accept neighbours where the atlas also contains young light.
      companions--;
      x=cx+spread*(next()+next()-1);
      y=cy+spread*(next()+next()-1);
      if(Math.abs(x)>=1||Math.abs(y)>=1)continue;
      j=4*(Math.floor((x+1)*size*.5)+size*Math.floor((y+1)*size*.5));
      young=data[j+1]/255;old=data[j]/255;
      if(young<.14)continue;
    }else{
      let k=0;
      for(;k<64;k++){
        x=2*next()-1;y=2*next()-1;
        j=4*(Math.floor((x+1)*size*.5)+size*Math.floor((y+1)*size*.5));
        young=data[j+1]/255;old=data[j]/255;
        if(old*old+1.28*young*young>next()*.85)break;
      }
      // Exhausting the attempts must not light a blank texel.
      if(k===64)continue;
    }
    const hot=grouped||next()*(old+young)<young;
    const z=grouped ? cz+spread*(next()+next()-1)
      : bend*(x*x+y*y-.18)*(.74*x-.67*y)
        +(hot?youngHeight:height*1.55)*(next()+next()+next()+next()-2);
    if(!grouped&&hot&&young>.40&&young>old){
      cx=x;cy=y;cz=z;
      companions=next()<.5?1:2;
    }
    position[3*placed]=pack(x);position[3*placed+1]=pack(y);position[3*placed+2]=pack(z);
    colour[2*placed]=Math.round(255*clamp((old+young)*(.12+1.33*next()**5)/(1+data[j+2]/132)));
    colour[2*placed+1]=Math.round(255*(hot?.62+.38*next():.38*next()));
    placed++;
  }
  let core=null;
  if(clusters?.length&&placed){
    const groups=concentrate(clusters,data,size,seed,position,colour,placed,known);
    core=groups.core;
    if(known)placed=groups.slot;
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(position,3,true));
  g.setAttribute('aStar',new BufferAttribute(colour,2,true));
  g.setDrawRange(0,placed);
  return {geometry:g,core};
}

/** A unit disc in XY, with thickness along Z. Position and rotate its root in world space. */
export function buildStellarDisc({pixels,size,seed=1,height=.03,bend=.04,bulge=.2,
    tint=[1,.87,.74],count=16000,samples=32,clusters,catalogue}={}){
  if(!(pixels instanceof Uint8Array)||!Number.isInteger(size)||size<4||size>4096||pixels.length!==size*size*4)
    throw RangeError('Expected a square RGBA8 stellar atlas');
  if(!Number.isSafeInteger(seed)||!Number.isInteger(count)||count<0||count>250000||
     !Number.isFinite(height)||!(height>=.005&&height<=.3)||!Number.isFinite(bend)||Math.abs(bend)>.25||
     !Number.isInteger(samples)||samples<12||samples>42||!Number.isFinite(bulge)||!(bulge>=0&&bulge<=4)||
     !tint||tint.length!==3||!tint.every(x=>Number.isFinite(x)&&x>=0&&x<=3))throw RangeError('Invalid stellar profile');
  if(clusters!==undefined){
    if(!Array.isArray(clusters))throw RangeError('Invalid stellar clusters');
    for(const c of clusters)if(!validCluster(c))throw RangeError('Invalid stellar cluster');
  }
  if(catalogue!==undefined&&!validCatalogue(catalogue??{},count))
    throw RangeError('Invalid stellar catalogue');
  const root=new Group();
  const map=new DataTexture(pixels,size,size);
  map.minFilter=LinearMipmapLinearFilter;map.magFilter=LinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  const inverseRoot=new WorldInverse();
  const eye=new Vector3(),light=new Float32Array([1,1,size,samples]);
  const depth=Math.max(bulge>0?.36:0,6.1*height+Math.abs(bend));
  const field=new Float32Array([tint[0],tint[1],tint[2],1]);
  const uniforms={uEye:{value:eye},uDisc:{value:map},uProfile:{value:[height,bend,bulge,depth]},
    uLight:{value:light},uTint:{value:field},uShare:{value:1}};
  const volume=new Mesh(new BoxGeometry(2,2,2*depth),new ShaderMaterial({
    name:'Stellar volume',uniforms,vertexShader,fragmentShader,side:BackSide,
    transparent:true,depthWrite:false,blending:CustomBlending,blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor
  }));
  const {geometry,core}=makePopulation(pixels,size,count,seed,height,bend,clusters,catalogue);
  const stellar=core?new Float32Array([1,1,1,0]):light;
  const stars=new Points(geometry,new ShaderMaterial({
    name:'Stellar associations',uniforms:{uLight:core?{value:stellar}:uniforms.uLight},
    vertexShader:starVertex,fragmentShader:starFragment,
    transparent:true,depthWrite:false,blending:AdditiveBlending
  }));
  volume.renderOrder=1;stars.renderOrder=2;
  root.add(volume,stars);
  let closed=false;
  function sample(cameraPosition,focalPixels,opacity=1){
    if(closed)return;
    if(!(Number.isFinite(focalPixels)&&focalPixels>0)||!Number.isFinite(opacity))throw RangeError('Invalid stellar view');
    eye.copy(cameraPosition);
    inverseRoot.toLocal(root,eye);
    const radius=focalPixels/Math.max(.15,eye.length());
    light[0]=clamp(opacity)*smooth(.18,.95,radius);
    light[1]=radius;
    if(core){
      // Shift contrast from the unresolved stellar field to the cluster as
      // its angular size grows. Leave gas emission and extinction alone.
      // The display weights are continuous and independent of pixel density.
      const distance=eye.distanceTo(core.centre)/core.radius;
      const resolved=1-smooth(65,1800,distance);
      const fieldWeight=1-.865*resolved*resolved;
      field[0]=tint[0]*fieldWeight;field[1]=tint[1]*fieldWeight;
      field[2]=tint[2]*fieldWeight;
      // Much of the young association still lies below the point budget.
      field[3]=1-.76*resolved*resolved;
      stellar[0]=light[0];stellar[1]=radius;
      stellar[2]=.20+2.45*(1-smooth(32,900,distance))**2;
    }
    root.visible=light[0]>.0001;
    stars.visible=radius>12&&stars.geometry.drawRange.count>0;
  }
  function dispose(){
    if(closed)return;
    closed=true;root.removeFromParent();root.clear();
    map.dispose();volume.geometry.dispose();volume.material.dispose();stars.geometry.dispose();stars.material.dispose();
  }
  return {root,volume,stars,sample,dispose,atlasBytes:pixels.byteLength,pointBytes:8*geometry.attributes.position.count,
    get stepShare(){return uniforms.uShare.value},
    set stepShare(share){
      if(!(Number.isFinite(share)&&share>=.5&&share<=1))throw RangeError('Expected a share of the steps from .5 to 1');
      uniforms.uShare.value=share
    }};
}
