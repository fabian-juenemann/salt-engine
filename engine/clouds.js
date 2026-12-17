import {BackSide,BoxGeometry,DataTexture,LinearFilter,LinearMipmapLinearFilter,Mesh,RepeatWrapping,
 RGBAFormat,ShaderMaterial,UnsignedByteType,Vector3,Vector4} from 'three';
import {clamp,random} from './math.js';
import {combineSun,lightGLSL,outputGLSL} from './lighting.js';

const slot=value=>({value});
const fract=x=>x-Math.floor(x);

// A seamless height field, billow and fine erosion in one sample. The fourth
// byte is independent starlight. Repeated tiling has equal first derivatives.
export function cloudMap(size=256,seed=917){
 if(!Number.isInteger(size)||size<32||size>1024||(size&(size-1)))throw RangeError('Cloud tile must be a power of two from 32 to 1024');
 const data=new Uint8Array(size*size*4),rand=random(seed),source=new Float32Array(size*size);
 const field=new Float32Array(size*size);
 function layer(dst,octaves,start,channel){
   dst.fill(0);let total=0;
   for(let j=0,m=start;j<octaves&&m<=size;j++,m*=2){
     const weight=.52**j,mask=m-1;total+=weight;
     for(let i=0;i<m*m;i++)source[i]=rand();
     const du=m/size,ox=rand(),oy=rand();
     for(let z=0,k=0;z<size;z++){
       const s=z*du+oy,r=s|0,b=s-r,h=b*b*(3-2*b),row=m*(r&mask),next=m*((r+1)&mask);
       for(let x=0;x<size;x++){
         const y=x*du+ox,c=y|0,a=y-c,w=a*a*(3-2*a),i=c&mask,l=(c+1)&mask;
         dst[k++]+=weight*((1-h)*((1-w)*source[row+i]+w*source[row+l])+h*((1-w)*source[next+i]+w*source[next+l]))
       }
     }
   }
   for(let i=0;i<dst.length;i++)data[i*4+channel]=Math.round(255*clamp((dst[i]/total-.5)*1.33+.5))
 }
 layer(field,6,4,0);layer(field,4,16,1);layer(field,3,32,2);
 for(let i=3;i<data.length;i+=4)data[i]=rand()*256;
 const tile=new DataTexture(data,size,size,RGBAFormat,UnsignedByteType);
 tile.name='Cloud banks and fine detail';tile.wrapS=tile.wrapT=RepeatWrapping;
 tile.magFilter=LinearFilter;tile.minFilter=LinearMipmapLinearFilter;tile.generateMipmaps=true;tile.needsUpdate=true;
 return tile
}

const projection=`
uniform sampler2D bankField;
uniform vec4 bankMotion;
uniform vec3 bankSun;
uniform vec4 bankShape;
uniform float bankCover;
float pathToBank(vec3 p,float y,float height){
  float h=max(.01,height-p.y);
  float k=max(y,0.)*60000.;
  return h*(120000.+h)/(sqrt(k*k+h*(120000.+h))+k);
}
vec2 bankUv(vec3 p,vec3 d){
  return (p.xz+d.xz*pathToBank(p,d.y,bankShape.x))*bankShape.y+bankMotion.xy;
}
float bankBody(vec3 n){
  float relief=n.x+.23*(n.y-.5)+.12*(n.z-.5);
  return smoothstep(.645,.86,relief+bankCover*.57-.08);
}
`;
const shadowHeader=projection+`
uniform vec3 bankOffset;
vec3 tintAt(vec3 p){
  if(bankCover<=.001||bankShape.z<=0.)return vec3(1.);
  vec3 n=textureLod(bankField,bankUv(p+bankOffset,bankSun),bankShape.w).rgb;
  float cloud=bankBody(n)*smoothstep(.0,.13,bankCover);
  float amount=cloud*bankShape.z*smoothstep(-.012,.11,bankSun.y);
  return vec3(1.)-amount*vec3(1.,.98,.93);
}
`;
const skyVertex=`
varying vec3 bankRay;
void main(){
  bankRay=position;
  vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
  gl_Position=p.xyww;
}`;
const skyFragment=lightGLSL+projection+`
varying vec3 bankRay;
uniform float bankGrid;
uniform vec3 bankOffset;
void main(){
  vec3 d=normalize(bankRay),p=cameraPosition+bankOffset;
  float up=max(d.y,0.);
  float lightCos=clamp(dot(d,bankSun),0.,1.);
  float r2=max(0.,2.-2.*lightCos);
  float phase=1./(1.+24.*r2);
  float horizon=smoothstep(.0,.16,up);
  float day=saltDay;
  float diskWidth=max(fwidth(r2),.0000006);
  float radius=mix(.00010,.000032,day);
  float disk=1.-smoothstep(radius-diskWidth,radius+diskWidth,r2);
  vec3 base=skyColor(d);
  base+=saltEnergy*(.047*phase+.20*phase*phase);
  float dusk=day*(1.-smoothstep(.035,.33,bankSun.y));
  base+=vec3(.39,.091,.022)*dusk*(1.-smoothstep(.0,.42,up))*(.21+lightCos*lightCos);
  #ifdef BANK_STARS
  if(day<.997&&up>0.){
    vec2 grid=d.xz*(462./max(1.+up,.25));
    vec4 s=textureLod(bankField,(floor(grid)+.5)/bankGrid,0.);
    vec2 diff=fract(grid)-.23-.54*s.xy;
    float bright=smoothstep(.972,1.,s.a);
    float star=max(0.,1.-dot(diff,diff)*18.);
    base+=mix(vec3(.69,.85,1.),vec3(1.,.8,.47),s.z)*bright*(star*star*2.7)*horizon*(1.-day);
  }
  #endif
  vec3 sky=base+saltEnergy*disk*mix(3.,16.,day);
  if(d.y>0.&&bankCover>.001){
    vec2 uv=bankUv(p,d);
    float horizonLod=2.2*(1.-smoothstep(.0,.16,up));
    vec3 n=textureLod(bankField,uv,horizonLod).rgb;
    float body=bankBody(n);
    vec2 toLight=bankSun.xz*(.018+.016*(1.-up));
    float other=bankBody(textureLod(bankField,uv+toLight,1.+horizonLod).rgb);
    float silver=clamp(.6+1.24*(body-other)-.42*other+.18*(n.y-.5),0.,1.);
    #ifdef BANK_DETAIL
      vec3 ridge=textureLod(bankField,uv*4.+bankMotion.zw,horizonLod).rgb;
      float tower=bankBody(textureLod(bankField,uv-.67*toLight,.5+horizonLod).rgb);
      float rim=clamp(4.*body*(1.-body),0.,1.);
      body=clamp(body+rim*(ridge.x-.5)*.49,0.,1.);
      silver=clamp(silver+.26*(tower-other)+.21*(ridge.g-.5),0.,1.);
      vec2 veil=(p.xz+d.xz*pathToBank(p,d.y,bankShape.x*2.38))*bankShape.y;
      vec3 wisps=textureLod(bankField,vec2(.31*veil.x,.89*veil.y-.44*veil.x)+bankMotion.zw,horizonLod).rgb;
      float cirrus=smoothstep(.55,.88,wisps.x+.27*(wisps.g-.5)+.16*(wisps.b-.5));
      sky=mix(sky,saltHorizon*1.05+saltEnergy*.065,cirrus*horizon*.48*smoothstep(.0,.37,bankCover));
    #endif
    float dark=body*(.44+.45*other);
    vec3 shadow=mix(saltAir,saltGround,.32)*(.64+.37*silver);
    vec3 lit=shadow+saltEnergy*(.038+.235*silver)*(1.-.52*dark);
    lit+=saltEnergy*(phase*phase*(.04+silver*.39))*max(0.,1.-body*.95);
    lit=mix(lit,shadow*.81,saltRain*.66);
    float opacity=smoothstep(.0,.12,bankCover)*smoothstep(.0,.058,up)*body;
    sky=mix(sky,mix(saltHorizon,lit,.20+.80*horizon),opacity);
  }
  sky=mix(sky,saltAbyss*(.25+.8*up),saltDeep);
  gl_FragColor=vec4(max(vec3(0.),sky*saltExposure),1.);
`+outputGLSL+'}';

export class CloudSky{
 constructor(lighting,{size=256,seed=917,map=null,altitude=320,tile=1380,speed=14,shadows=true,strength=.55,stars=true,detail=true,origin=[0,0,0]}={}){
   if(!(Number.isFinite(altitude+tile+speed+strength)&&altitude>0&&tile>0&&speed>=0&&strength>=0&&strength<=1))throw RangeError('Bad sky dimensions');
   const U=lighting.uniforms;
   this.lighting=lighting;this.map=map||cloudMap(size,seed);this.owned=!map;
   this.origin=new Vector3(...origin);this.offset=new Vector4(0,0,.4,.017);this.speed=speed;
   this.shape=new Vector4(altitude,1/tile,strength,Math.max(0,Math.log2(this.map.image.width/96)));
   this.uniforms={bankField:slot(this.map),bankMotion:slot(this.offset),bankSun:U.saltSun,
    bankCover:U.saltCloud,bankShape:slot(this.shape),bankOffset:slot(this.origin),bankGrid:slot(this.map.image.width)};
   this.header=shadowHeader;
   this.previous=lighting.filter;
   if(shadows)lighting.filter=this.filter=combineSun(lighting.filter,this);
   const material=new ShaderMaterial({name:'Moving clouds and sky',uniforms:{...U,...this.uniforms},
    defines:{...(detail&&{BANK_DETAIL:1}),...(stars&&{BANK_STARS:1})},vertexShader:skyVertex,fragmentShader:skyFragment,
    side:BackSide,depthTest:true,depthWrite:false});
   const mesh=this.mesh=new Mesh(new BoxGeometry(2,2,2),material);
   mesh.name='Cloud sky';mesh.frustumCulled=false;mesh.renderOrder=9000;mesh.userData.noBake=true
 }
 get bytes(){
   let {width:w,height:h}=this.map.image,total=w*h;
   if(this.map.generateMipmaps)while(w>1||h>1){
     w=Math.max(w>>1,1);h=Math.max(h>>1,1);total+=w*h
   }
   return total*4
 }
 update(dt,weather){
   const wind=weather?.flow||this.lighting.uniforms.saltWind.value;
   if(!Number.isFinite(dt+wind.x+wind.z))throw RangeError('Invalid sky step');
   const q=this.offset,s=dt*this.speed*this.shape.y;
   q.x=fract(q.x-wind.x*s);q.y=fract(q.y-wind.z*s);
   q.z=fract(q.z-wind.x*s*1.42);q.w=fract(q.w-wind.z*s*1.87);
   return this
 }
 dispose(){
   if(this.lighting.filter===this.filter)this.lighting.filter=this.previous;
   this.shape.z=0;this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
   if(this.owned)this.map.dispose()
 }
}
