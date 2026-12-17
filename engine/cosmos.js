/*!
 * Atmospheric phase functions and wavelength ratios adapted from Three.js
 * r187 Sky.js (MIT, Copyright (c) 2010-2026 three.js authors, see NOTICE.txt).
 * https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Sky.js
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, CustomBlending,
  Data3DTexture, DataTexture, Group, LinearFilter, LinearMipmapLinearFilter,
  Mesh, OneFactor, OneMinusSrcAlphaFactor, OrthographicCamera, PlaneGeometry,
  Points, RepeatWrapping, ShaderMaterial, Vector2, Vector3, Vector4, WebGLRenderTarget
} from 'three';
import {random,TAU} from './math.js';

const u=value=>({value});
function positive(n){
  if(!(n>0&&Number.isFinite(n)))throw RangeError('Expected positive finite number');
  return n
}
function factor(n){
  if(!(n>=0&&n<=1&&Number.isFinite(n)))throw RangeError('Expected number in [0,1]');
  return n
}
function packedNoise(seed,size,volume=false){
  if(!Number.isSafeInteger(seed))throw RangeError('Expected integer seed');
  const next=random(seed),data=new Uint8Array(size*size*(volume?size:1)*4);
  for(let i=0;i<data.length;i++)data[i]=next()*256;
  const t=volume?new Data3DTexture(data,size,size,size):new DataTexture(data,size,size);
  t.wrapS=t.wrapT=RepeatWrapping;
  if(volume)t.wrapR=RepeatWrapping;
  t.minFilter=t.magFilter=LinearFilter;t.needsUpdate=true;
  return t
}
const farPlane=`
  #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_Position.z=0.;
  #else
    gl_Position.z=gl_Position.w;
  #endif
`;
const output=`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const ray=`
  vec2 focal=vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vec2 offset=projectionMatrix[2].xy;
`;
function background(object,order){
  object.frustumCulled=false;object.renderOrder=order;
  object.raycast=()=>{};
  return object
}

// The noise periods around longitude must be integers. Fade out at the
// poles, where longitude becomes ill-conditioned.
const galaxyVS=/* @__PURE__ */ (()=>`
varying vec3 vRay;
void main(){
  ${ray}
  vRay=transpose(mat3(viewMatrix)*mat3(modelMatrix))*vec3((position.xy+offset)/focal,-1.);
  gl_Position=vec4(position.xy,0.,1.);
  ${farPlane}
}`)();
const galaxyFS=/* @__PURE__ */ (()=>`
uniform sampler2D uNoise;
uniform float uDust;
varying vec3 vRay;
void main(){
  vec3 d=normalize(vRay);
  vec2 p=vec2(atan(d.z,d.x),d.y)*.15915494;
  vec4 a=texture2D(uNoise,p);
  vec4 b=texture2D(uNoise,p*2.+a.xy*.072);
  vec4 c=texture2D(uNoise,p*7.+b.zw*.048);
  vec4 e=texture2D(uNoise,p*19.+c.xy*.088);
  vec4 f=texture2D(uNoise,p*53.+e.zw*.068);
  float lat=d.y+(a.y-.5)*.13+(b.x-.5)*.074+(c.r-.5)*.057+(e.y-.5)*.039;
  float central=exp(-abs(lat)*10.);
  float veil=(.42*a.x+.28*b.x+.16*c.x+.09*e.r+.05*f.g);
  float dark=exp(-abs(lat+(c.g-.5)*.061)*13.)*smoothstep(.29,.66,veil+.31*(e.g-.5));
  vec3 haze=mix(vec3(.006,.011,.024),vec3(.044,.033,.026),smoothstep(.18,.85,a.b+.3*(b.r-.5)));
  haze*=central*(.38+veil*veil*8.6)*(1.-.87*dark)*(.28+.62*c.w+.53*e.b+.33*f.x);
  haze+=vec3(.005,.007,.012)*exp(-abs(d.y)*2.)*a.g;
  haze*=1.-smoothstep(.72,.93,abs(d.y));
  gl_FragColor=vec4(vec3(.0017,.0025,.0048)+uDust*haze,1.);
  ${output}
}`)();
const starVS=/* @__PURE__ */ (()=>`
attribute vec2 sparkle;
uniform float uScale;
varying vec4 vFlux;
varying vec2 vShape;
void main(){
  vec3 dir=mat3(modelViewMatrix)*position;
  gl_Position=projectionMatrix*vec4(dir,1.);
  ${farPlane}
  float m=sparkle.x;
  vec3 rgb=mix(vec3(.52,.72,1.),vec3(1.,.98,.93),smoothstep(.0,.58,sparkle.y));
  rgb=mix(rgb,vec3(1.,.58,.29),smoothstep(.60,1.,sparkle.y));
  vFlux=vec4(rgb,.055+.55*m*m+3.1*m*m*m*m);
  float r=(.58+.47*m)*uScale;
  gl_PointSize=ceil(2.8*r+1.+m*m*10.*uScale);
  vShape=vec2(gl_PointSize/r,m*m);
}`)();
const starFS=/* @__PURE__ */ (()=>`
varying vec4 vFlux;
varying vec2 vShape;
void main(){
  vec2 xy=(gl_PointCoord-.5)*vShape.x;
  float r2=dot(xy,xy);
  float profile=exp(-2.2*r2)+.014*vShape.y*exp(-.14*r2);
  gl_FragColor=vec4(vFlux.rgb*vFlux.w*profile,1.);
  ${output}
}`)();

// One opaque phase, no writes to the depth buffer. Stars add behind any
// local geometry already drawn and before the premultiplied planet disk.
export class Starfield{
  constructor({count=47000,seed=224,dust=.65}={}){
    if(!Number.isInteger(count)||count<0||count>250000)throw RangeError('Invalid star count');
    const uniforms={uDust:u(factor(dust)),uNoise:u(packedNoise(seed,32)),uScale:u(1)};
    const next=random(seed),p=new Float32Array(count*3),s=new Uint8Array(count*2);
    for(let i=0;i<count;i++){
      const a=TAU*next(),y=next()<.55?next()*2-1:(next()+next()+next()-1.5)*.24;
      const r=Math.sqrt(1-y*y);
      p[3*i]=r*Math.cos(a);p[3*i+1]=y;p[3*i+2]=r*Math.sin(a);
      s[2*i]=255*Math.pow(next(),11);s[2*i+1]=next()*256
    }
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new BufferAttribute(p,3));
    geometry.setAttribute('sparkle',new BufferAttribute(s,2,true));
    const make=(vertexShader,fragmentShader,extra={})=>new ShaderMaterial({
      uniforms,vertexShader,fragmentShader,depthWrite:false,...extra
    });
    this.group=new Group();
    this.sky=background(new Mesh(new PlaneGeometry(2,2),make(galaxyVS,galaxyFS)),10000);
    this.stars=background(new Points(geometry,make(starVS,starFS,{blending:AdditiveBlending})),10001);
    this.group.add(this.sky,this.stars);
    const viewport=new Vector4();
    this.stars.onBeforeRender=r=>{
      uniforms.uScale.value=Math.max(.78,Math.min(1.7,Math.sqrt(r.getCurrentViewport(viewport).w/980)))
    };
    this.bytes=p.byteLength+s.byteLength+uniforms.uNoise.value.image.data.byteLength
  }
  get dust(){return this.sky.material.uniforms.uDust.value}
  set dust(n){this.sky.material.uniforms.uDust.value=factor(n)}
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.group.removeFromParent();
    this.sky.material.uniforms.uNoise.value.dispose();
    for(const obj of [this.sky,this.stars]){obj.geometry.dispose();obj.material.dispose()}
  }
}

// A single immutable atlas. Evaluate the domain warps, weather systems,
// high ridges and coastal settlements once, then use hardware mip filtering.
const bakeVS=`
varying vec2 vUV;
void main(){
  vUV=uv;
  gl_Position=vec4(position.xy,0.,1.);
}`;
const bakeFS=`
uniform highp sampler3D uField;
varying vec2 vUV;
vec4 field(vec3 p){
  return texture(uField,p*(1./32.))-.5;
}
vec3 octave(vec3 p){return p.zxy*2.08+vec3(3.21,6.42,-2.36);}
vec3 spin(vec3 p,vec3 pole,float k){
  float t=dot(p,pole);
  float a=k*exp(-37.*(1.-t));
  return p*cos(a)+cross(pole,p)*sin(a)+pole*t*(1.-cos(a));
}
void main(){
  float lon=(vUV.x-.5)*6.28318531,lat=(vUV.y-.5)*3.14159265;
  vec3 n=vec3(cos(lon)*cos(lat),sin(lat),sin(lon)*cos(lat));
  vec4 warp=field(n*3.2);
  vec3 p=n*2.38+warp.xyz*.61+field(n*10.).zyx*.16;
  vec4 plate=field(p);
  float elevation=plate.r+.45*plate.b;
  float dry=plate.g+warp.w*.53;
  float ridge=0.,size=.62;
  for(int i=0;i<8;i++){
    p=octave(p);
    vec4 q=field(p);
    elevation+=size*q.x;
    dry+=size*q.w;
    ridge+=size*(.15-abs(q.y));
    size*=.59;
  }
  float mountain=smoothstep(.03,.41,elevation+ridge);
  float terrain=.46+elevation*.87+ridge*(mountain*.58+.13);
  float climate=.5+dry+sin(abs(n.y)*8.-1.9)*.26;
  // A sparse, coast-biased nocturnal layer. Smooth the pole where
  // longitude is ill-conditioned by relying only on sphere coordinates.
  float lowland=smoothstep(.48,.53,terrain)*(1.-smoothstep(.55,.76,terrain));
  vec4 towns=field(n*130.);
  float lights=smoothstep(.15,.43,field(n*630.).b+.64*towns.g);
  lights*=smoothstep(-.03,.22,field(n*24.).r)*lowland*(1.-smoothstep(.55,.86,abs(n.y)));

  vec3 c=normalize(n+.09*field(n*5.).xyz);
  c=spin(c,normalize(vec3(.44,.36,.83)),2.8);
  c=spin(c,normalize(vec3(-.84,-.43,.31)),-2.5);
  c=spin(c,normalize(vec3(.8,-.4,-.54)),-2.7);
  c=spin(c,normalize(vec3(-.52,.68,-.52)),3.6);
  float shear=.155*sin(c.y*9.+warp.z*.33);
  c.xz=mat2(cos(shear),sin(shear),-sin(shear),cos(shear))*c.xz;
  p=c*6.4+field(c*8.3).xyz*.42;
  p.y*=1.32;
  float cloud=0.;
  size=1.;
  for(int i=0;i<7;i++){
    cloud+=size*field(p).a;p=octave(p);size*=.66;
  }
  float cells=field(n*217.).b;
  float density=smoothstep(.035,.46,cloud+cells*.10);
  density*=.89+.42*cells;
  density+=.19*smoothstep(-.06,.32,field(vec3(c.x,c.y*6.,c.z)*14.).g)*smoothstep(-.34,.1,cloud);
  gl_FragColor=vec4(terrain,climate,density,lights);
}`;

// The tangent cone fits inside this conservative projected rectangle.
// Both perspective offsets and camera zoom come from the projection matrix.
const planetVS=/* @__PURE__ */ (()=>`
varying vec3 vRay,vCenter,vLight;
uniform vec3 uSun;
void main(){
  ${ray}
  float radius=length(modelViewMatrix[0].xyz);
  vec3 c=modelViewMatrix[3].xyz/radius;
  mat3 viewToLocal=transpose(mat3(modelViewMatrix)/radius);
  vCenter=viewToLocal*c;
  vLight=transpose(mat3(modelMatrix)/radius)*normalize(uSun);
  vec2 xy=position.xy;
  const float halo=1.078;
  if(-c.z>halo){
    vec2 slope=c.xy/(-c.z);
    vec2 pad=halo*(1.+abs(slope))/(-c.z-halo);
    xy=clamp(slope*focal-offset+xy*(pad*focal+.004),-1.,1.);
  }
  if(c.z>halo||length(c)<=1.)xy=vec2(-2.);
  vRay=viewToLocal*vec3((xy+offset)/focal,-1.);
  gl_Position=vec4(xy,0.,1.);
  ${farPlane}
}`)();
const planetFS=/* @__PURE__ */ (()=>`
uniform sampler2D uMap;
uniform highp sampler3D uField;
uniform vec3 uSea,uRock,uIce;
uniform float uClouds,uWind,uAtmosphere,uLights;
uniform vec2 uDrift;
varying vec3 vRay,vCenter,vLight;

vec2 sphere(vec3 n){
  return vec2(atan(n.z,n.x)*.15915494,asin(clamp(n.y,-1.,1.))*.31830989)+.5;
}
vec2 wrapDx(vec2 d){return vec2(d.x-round(d.x),d.y);}

// Three.js Sky.js phase functions. The optical path below uses an orbital
// shell and a tangent column rather than a ground observer at sea level.
float molecular(float c){return .0596831*(1.+c*c);}
float aerosol(float c,float g){
  float g2=g*g;
  return .07957747*(1.-g2)*pow(1.+g2-2.*g*c,-1.5);
}
void main(){
  vec3 rd=normalize(vRay),sun=normalize(vLight);
  // Cross products avoid subtracting two squared astronomical distances.
  vec3 axis=cross(rd,vCenter);
  float b=length(axis),edge=max(fwidth(b),.000001);
  if(dot(rd,vCenter)<=0.||b>1.075+edge)discard;
  float cosV=sqrt(max(0.,1.-b*b));
  vec3 perpendicular=cross(rd,axis);
  vec3 n=normalize(perpendicular-rd*cosV);
  float cosL=dot(n,sun),phase=dot(rd,sun);
  vec2 uv=sphere(n),dx=wrapDx(dFdx(uv)),dy=wrapDx(dFdy(uv));
  vec4 topo=textureGrad(uMap,uv,dx,dy);
  vec3 sx=dFdx(n),sy=dFdy(n);
  float footprint=max(length(sx),length(sy));
  float detail=1.-smoothstep(.0007,.003,footprint);
  vec4 mid=texture(uField,n*8.5)-.5;
  vec4 fine=texture(uField,n*23.4+mid.xyz*.05)-.5;
  float reliefDetail=detail*(mid.x+.61*fine.g);
  float h=topo.r+reliefDetail*.033,humidity=1.-topo.g;
  float inland=smoothstep(.492,.512,h);
  float shelf=smoothstep(.38,.51,h);
  float snow=smoothstep(.805,.887,abs(n.y)+.11*(humidity-.5)+.37*max(0.,h-.57));
  snow=max(snow,smoothstep(.89,.99,h)*inland);
  float coast=(1.-smoothstep(.505,.539,h));
  vec3 low=mix(uRock,vec3(.066,.145,.081),smoothstep(.13,.75,humidity));
  vec3 land=mix(low,uRock*.63,smoothstep(.65,.94,h));
  land=mix(land,vec3(.46,.36,.25),coast*.52);
  vec3 sea=mix(uSea*.42,uSea,smoothstep(.0,.42,h));
  sea=mix(sea,vec3(.016,.265,.255),shelf*shelf);
  vec3 base=mix(mix(sea,land,inland),uIce,snow);
  base*=1.+reliefDetail*mix(.09,.49,max(inland,snow));
  // A central difference over one source texel avoids staircase lighting
  // from adjacent screen pixels when the camera resolves individual texels.
  vec2 px=1./vec2(textureSize(uMap,0));
  float du=textureGrad(uMap,uv+vec2(px.x,0.),dx,dy).r-textureGrad(uMap,uv-vec2(px.x,0.),dx,dy).r;
  float dv=textureGrad(uMap,uv+vec2(0.,px.y),dx,dy).r-textureGrad(uMap,uv-vec2(0.,px.y),dx,dy).r;
  vec3 east=normalize(vec3(-n.z,0.,n.x)+vec3(1.e-8,0.,0.));
  vec3 slope=east*(du/max(.2,length(n.xz)))+cross(east,n)*dv;
  vec3 normal=normalize(n-inland*(slope*(.00105/px.x)+detail*fine.xyz*.09));
  vec3 H=normalize(sun-rd);
  float spec=max(0.,dot(H,n)),water=(1.-inland)*(1.-snow);
  float gleam=(pow(spec,94.)*.30+pow(spec,860.)*.93)*water;

  // Shift a second shell along the view ray for parallax, then intersect
  // the solar ray from the ground to get the corresponding shadow.
  const float height2=.0044;
  vec3 top=normalize(perpendicular-rd*sqrt(max(0.,1.+height2-b*b)));
  vec3 shadow=normalize(n+sun*(height2/(sqrt(cosL*cosL+height2)+abs(cosL))));
  vec2 drift=vec2(uWind,0.);
  float cloud=textureGrad(uMap,sphere(top)+drift,dx,dy).b*uClouds;
  float shade=textureGrad(uMap,sphere(shadow)+drift,dx,dy).b*uClouds;
  vec3 advected=top;
  advected.xz=mat2(uDrift.x,uDrift.y,-uDrift.y,uDrift.x)*top.xz;
  float billows=detail*(texture(uField,advected*15.).a-.5);
  float wisps=(1.-smoothstep(.00024,.0008,footprint))*(texture(uField,advected*48.).r-.5);
  cloud=clamp(cloud+cloud*(1.-cloud)*(billows*2.12+wisps*1.27),0.,1.);

  float solid=1.-smoothstep(1.-.52*edge,1.+.52*edge,b);
  float grazing=sqrt(cosV*cosV+.0032);
  float outer=max(0.,b-1.);
  float column=mix(30.*exp(-outer*108.),1./grazing,solid);
  vec3 betaR=vec3(.00580,.01356,.03027)*5.5*uAtmosphere;
  vec3 ext=exp(-column*(betaR+.009*uAtmosphere));
  vec3 direct=exp(-(betaR+.01*uAtmosphere)/sqrt(max(0.,cosL)*max(0.,cosL)+.003));
  vec3 fill=vec3(.010,.019,.042)*(.18+.82*smoothstep(-.30,.13,cosL));
  float light=max(0.,dot(normal,sun))*smoothstep(-.05,.065,cosL);
  vec3 lit=base*fill+(base*light+vec3(gleam)*max(0.,cosL))*direct*2.05*(1.-.83*shade);
  lit+=uLights*topo.a*vec3(1.,.51,.19)*(1.-smoothstep(-.32,.02,cosL));
  float vapor=max(0.,dot(top,sun)+.055);
  vec3 white=vec3(.9,.95,1.)*(fill+1.43*vapor*sqrt(direct)*(.59+.41*cloud));
  vec3 ground=mix(lit,white,cloud*.94);
  float daylight=smoothstep(-.18,.24,cosL+sqrt(outer)*.31);
  vec3 phaseColor=vec3(molecular(phase))+.18*aerosol(phase,.76);
  vec3 scatter=(1.-ext)*phaseColor*daylight*5.2*sqrt(direct);
  scatter+=daylight*vec3(.04,.18,.52)*uAtmosphere*exp(-abs(b-1.)*128.);
  float opacity=mix(1.-ext.g,1.,solid);
  gl_FragColor=vec4(ground*ext*solid+scatter,opacity)*(1.-smoothstep(.042,.073,outer));
  ${output}
}`)();

export class Planet{
  #target;#renderer;#ready=false;#disposed=false;
  #invalidate=()=>{this.#ready=false};
  constructor({
    radius=1,mapSize=2048,seed=36,sun=new Vector3(-.84,.44,.28),
    clouds=.91,atmosphere=1,lights=0,sea=0x10385e,rock=0xb5845b,ice=0xdce9ef
  }={}){
    positive(radius);
    if(!Number.isInteger(mapSize)||mapSize<256||mapSize>4096||mapSize%2)
      throw RangeError('Expected even map width from 256 to 4096');
    if(!Number.isSafeInteger(seed))throw RangeError('Expected integer seed');
    this.seed=seed;
    this.sun=new Vector3().copy(sun);
    if(!this.sun.toArray().every(Number.isFinite))throw RangeError('Expected finite sun direction');
    positive(this.sun.lengthSq());this.sun.normalize();
    const uniforms={
      uSun:u(this.sun),uClouds:u(factor(clouds)),uAtmosphere:u(factor(atmosphere)),
      uLights:u(factor(lights)),uWind:u(0),uDrift:u(new Vector2(1,0)),
      uSea:u(new Color(sea)),uRock:u(new Color(rock)),uIce:u(new Color(ice)),uField:u(packedNoise(seed,32,true))
    };
    this.#target=new WebGLRenderTarget(mapSize,mapSize/2,{
      depthBuffer:false,stencilBuffer:false,generateMipmaps:true,
      wrapS:RepeatWrapping,minFilter:LinearMipmapLinearFilter
    });
    this.#target.texture.name='Salt planetary field';
    uniforms.uMap=u(this.#target.texture);
    this.mesh=background(new Mesh(new PlaneGeometry(2,2),new ShaderMaterial({
      uniforms,vertexShader:planetVS,fragmentShader:planetFS,depthWrite:false,
      blending:CustomBlending,blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor
    })),10002);
    this.mesh.scale.setScalar(radius)
  }
  get radius(){return this.mesh.scale.x}
  get bytes(){
    let {width:w,height:h}=this.#target,n=this.mesh.material.uniforms.uField.value.image.data.byteLength;
    for(;;){
      n+=w*h*4;if(w===1&&h===1)return n;
      w=Math.max(w>>1,1);h=Math.max(h>>1,1)
    }
  }
  get clouds(){return this.mesh.material.uniforms.uClouds.value}
  set clouds(n){this.mesh.material.uniforms.uClouds.value=factor(n)}
  get atmosphere(){return this.mesh.material.uniforms.uAtmosphere.value}
  set atmosphere(n){this.mesh.material.uniforms.uAtmosphere.value=factor(n)}
  get lights(){return this.mesh.material.uniforms.uLights.value}
  set lights(n){this.mesh.material.uniforms.uLights.value=factor(n)}
  get wind(){return this.mesh.material.uniforms.uWind.value*TAU}
  set wind(angle){
    if(!Number.isFinite(angle))throw RangeError('Expected finite wind angle');
    const uniforms=this.mesh.material.uniforms;
    uniforms.uWind.value=(angle%TAU)/TAU;
    uniforms.uDrift.value.set(Math.cos(angle),Math.sin(angle))
  }
  // Call before the main draw, also after a context reset. Never from inside
  // onBeforeRender. Reuse the same small field for sub-texel detail.
  prepare(r){
    if(this.#disposed)throw Error('Disposed planet');
    if(this.#renderer&&r!==this.#renderer)throw Error('Use one renderer per planet');
    if(this.#ready)return false;
    if(this.#target.width>r.capabilities.maxTextureSize)throw RangeError('Map exceeds device limit');
    if(r.getContext().isContextLost())return false;
    if(!this.#renderer){
      this.#renderer=r;
      r.domElement.addEventListener('webglcontextlost',this.#invalidate)
    }
    const volume=this.mesh.material.uniforms.uField.value;
    const material=new ShaderMaterial({vertexShader:bakeVS,fragmentShader:bakeFS,
      uniforms:{uField:u(volume)},depthTest:false,depthWrite:false,toneMapped:false});
    const mesh=new Mesh(this.mesh.geometry,material);
    mesh.frustumCulled=false;
    const target=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
    const xr=r.xr.enabled,auto=r.autoClear,shadow=r.shadowMap.autoUpdate;
    try{
      r.xr.enabled=r.autoClear=r.shadowMap.autoUpdate=false;
      r.setRenderTarget(this.#target);
      r.render(mesh,new OrthographicCamera());
      this.#ready=true;return true
    }finally{
      r.setRenderTarget(target,face,mip);
      r.xr.enabled=xr;r.autoClear=auto;r.shadowMap.autoUpdate=shadow;
      material.dispose()
    }
  }
  dispose(){
    if(this.#disposed)return;
    this.#disposed=true;
    this.#renderer?.domElement.removeEventListener('webglcontextlost',this.#invalidate);
    this.#renderer=null;
    this.mesh.material.uniforms.uField.value.dispose();
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
    this.#target.dispose()
  }
}
