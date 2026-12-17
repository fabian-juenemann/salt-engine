import {
  Color,DataTexture,DoubleSide,LinearFilter,LinearMipmapLinearFilter,Mesh,PlaneGeometry,
  RepeatWrapping,ShaderMaterial,Vector2
} from 'three';
import {DiveField} from './dive-effects.js';
import {PlanarReflection} from './planar.js';
import {random,smooth,TAU} from './math.js';

const slot=value=>({value});

// One repeatable 128^2 map. RG stores small capillary slopes, blue carries
// grain and alpha a broad broken cloud shadow on the wave field. Both the
// volumetric march and all receivers sample the same incident light.
function windMap(seed){
  const n=128,next=random(seed),data=new Uint8Array(n*n*4);
  const sine=new Float32Array(n);
  for(let i=0;i<n;i++)sine[i]=Math.sin(i*TAU/n);
  const sample=i=>sine[i&127];
  for(let j=0,k=0;j<n;j++)for(let i=0;i<n;i++){
    const c=sample(2*j-i+11)+.63*sample(i*4+j*3)+.49*sample(9*i-j*3+71)+.37*sample(i*13+j*2+9);
    const l=sample(17*i+5*j)+.58*sample(21*i-14*j)+.41*sample(45*i+3*j);
    const t=sample(7*i+11*j+33)+.67*sample(13*i+17*j)+.62*sample(14*j-7*i);
    data[k++]=127.5+52*l+30*(next()-.5);
    data[k++]=127.5+46*t+30*(next()-.5);
    data[k++]=255*next();
    data[k++]=255*smooth(-.69,.99,c)
  }
  const map=new DataTexture(data,n,n);
  map.name='Salt capillary wind';map.generateMipmaps=true;
  map.minFilter=LinearMipmapLinearFilter;map.magFilter=LinearFilter;
  map.wrapS=map.wrapT=RepeatWrapping;map.needsUpdate=true;
  return map
}
const windInputs=`
uniform sampler2D saltWindMap;
uniform float saltWindTime;
`;
const filterGLSL=windInputs+`
vec3 tintAt(vec3 entry){
  vec2 p=entry.xz*vec2(.058,.046)+vec2(.922,.344)+vec2(.0021,-.00165)*saltWindTime;
  return vec3(.18+1.12*textureLod(saltWindMap,p,.75).a);
}
`;

export class SurfaceWind {
  constructor({seed=4297}={}){
    if(!Number.isInteger(seed))throw RangeError('Expected an integer wind seed');
    this.map=windMap(seed);
    this.uniforms={saltWindMap:slot(this.map),saltWindTime:slot(0)};
    this.header=filterGLSL;
    this.bytes=(this.map.image.data.byteLength*4-4)/3;
    this.closed=false
  }
  seek(seconds){
    if(!Number.isFinite(seconds))throw RangeError('Invalid wind time');
    this.uniforms.saltWindTime.value=seconds;return this
  }
  dispose(){
    if(!this.closed){this.closed=true;this.map.dispose()}
  }
}

const economyBeam=`
uniform float saltQuickBeam;
// The main profile uses Underwater on the lens scattering target. In
// economy mode only the open background needs a direct approximation.
vec3 saltNearBeam(vec3 D,float lengthToFace){
  if(saltQuickBeam<.5)return vec3(0.);
  float t=min(13.,lengthToFace)*.33333;
  vec3 sum=vec3(0.);
  for(int i=0;i<3;i++){
    float s=t*(float(i)+.5);
    vec3 Q=cameraPosition+D*s;
    sum+=saltWaterLight(Q,2.)*exp(-saltUSigma*s)*tintAt(saltWaterEntry(Q));
  }
  float g=.58,q=max(.001,1.+g*g-2.*g*dot(D,saltUL));
  return sum*(.0042*t*inversesqrt(q)/q);
}
`;

const gridLight=`
vec3 saltBottomLight(vec3 p,vec3 n){
  // Fade both the footprint and the sunward projection before the edge
  // of the finite light grid. Outside it receivers only catch sky fill.
  vec3 entry=saltWaterEntry(p);
  vec2 outer=max(abs((entry.xz-saltUArea.xy)*saltUArea.zw-.5),abs((p.xz-saltUArea.xy)*saltUArea.zw-.5));
  float cover=saltCausticCoverage(p)*(1.-smoothstep(.415,.499,max(outer.x,outer.y)));
  return saltCausticLight(p,n,cover)*saltUEnergy*cover*tintAt(entry);
}
vec3 saltBottomMedium(vec3 radiance,vec3 p){
  vec3 eye=p-cameraPosition;
  float d=length(eye);
  return saltWaterMedium(radiance,cameraPosition,p)+saltNearBeam(eye/max(.00001,d),d);
}
`;

// A projected grid stays dense above the viewer. Eight long waves use the
// same phases as the light grid. The fine slope is filtered in screen space.
const waveVertex=`
varying vec3 vPoint;
varying vec2 vSlope;
uniform float sHeight;
uniform vec2 saltSpan;
void main(){
  vec2 q=position.xy;
  vec2 xz=cameraPosition.xz+q*(saltSpan.x+saltSpan.y*q*q);
  vec4 w=saltWave(xz);
  vPoint=vec3(xz.x,sHeight+w.z,xz.y);vSlope=w.xy;
  gl_Position=projectionMatrix*viewMatrix*vec4(vPoint,1.);
}`;
const waveFragment=`
varying vec3 vPoint;
varying vec2 vSlope;
uniform vec3 sSun,sHaze,sSky,sDisc;
uniform float saltExtent,saltIOR;
uniform mat4 planarVP;
uniform sampler2D planarView;
uniform vec4 planarFlags;

vec3 underGlass(vec3 p,vec3 r){
  float grazing=smoothstep(.04,.77,-r.y);
  vec3 horizon=saltUFill*mix(1.25,.62,grazing);
  if(planarFlags.x<.5)return horizon;
  float path=min(12.,4.7/max(.18,-r.y));
  vec4 clip=planarVP*vec4(p+r*path,1.);
  vec2 uv=clip.xy/max(.001,clip.w)*.5+.5;
  float m=step(.01,clip.w)*(1.-smoothstep(.42,.499,max(abs(uv.x-.5),abs(uv.y-.5))));
  return mix(horizon,textureLod(planarView,clamp(uv,.001,.999),0.).rgb,m);
}

void main(){
  vec3 toPoint=vPoint-cameraPosition;
  float d=length(toPoint);
  vec3 ray=toPoint/max(.00001,d);
  vec2 q=vPoint.xz;
  vec2 wind=vec2(.063,-.034)*saltWindTime;
  vec2 a=texture2D(saltWindMap,.264*q+wind*.45).rg-.5;
  vec2 b=texture2D(saltWindMap,.713*q.yx-wind).gr-.5;
  vec2 slope=vSlope+(.088*a+.053*b)*(1.-smoothstep(4.,19.,d));
  vec3 n=normalize(vec3(-slope.x,-1.,-slope.y));
  float c=clamp(-dot(n,ray),0.,1.);
  float eta=saltIOR;
  float k=1.-eta*eta*(1.-c*c);
  float aa=clamp(.65*fwidth(k),.007,.085);
  float u=sqrt(max(.0,k));
  float rs=(eta*c-u)/max(.0001,eta*c+u);
  float rp=(eta*u-c)/max(.0001,eta*u+c);
  float transmit=smoothstep(-aa,aa,k)*(1.-.5*(rs*rs+rp*rp));
  vec3 mirror=underGlass(vPoint,reflect(ray,n));
  vec3 sky=vec3(0.);
  if(transmit>0.){
    vec3 airRay=eta*ray+(eta*c-u)*n;
    float mu=clamp(dot(airRay,sSun),0.,1.);
    float airmass=max(.024,airRay.y);
    // Fine ripples stretch the aureole into a path of bright fragments.
    float x=1.-mu;
    float halo=.044/(.07+x*4.)+.009/(.0019+x);
    float disc=.000027/((.00075+x)*(.00075+x));
    vec2 cloud=airRay.xz/(airmass+.27)*.11+q*.0045+wind*.031;
    float edge=textureLod(saltWindMap,cloud,1.3).a;
    sky=mix(sHaze,sSky,sqrt(min(1.,airmass)));
    sky+=sHaze*(1.-edge)*(.33+.17*mu);
    sky+=sDisc*(halo+min(disc,34.))*(.31+.69*tintAt(vPoint));
  }
  vec3 L=mix(mirror,sky,transmit);
  L=mix(saltUFill,L,exp(-saltUSigma*d));
  L+=saltNearBeam(ray,d);
  L=mix(L,saltUFill,smoothstep(.74919,.97720,d/saltExtent));
  gl_FragColor=vec4(max(L,vec3(0.)),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Maximal upward displacement per metre of forward depth. A perspective
// ray at depth one is affine in NDC. The maximum over all four corners
// follows directly, including a rolled, zoomed or off-axis viewport.
function upward(camera){
  // Three removes inherited camera scale from its view. Recover the Y
  // row of the inverse view from three cofactors, including a scaled rig.
  const m=camera.matrixWorldInverse.elements,p=camera.projectionMatrix.elements;
  const a=m[9]*m[2]-m[1]*m[10],b=m[0]*m[10]-m[8]*m[2],c=m[8]*m[1]-m[0]*m[9];
  const inv=1/(m[4]*a+m[5]*b+m[6]*c),q=inv/(p[0]*p[5]-p[1]*p[4]);
  const x=(a*p[5]-b*p[1])*q,y=(b*p[0]-a*p[4])*q;
  return x*p[8]+y*p[9]-c*inv+Math.abs(x)+Math.abs(y)
}

export class SubmergedSurface {
  constructor(field,{wind=field?.filter instanceof SurfaceWind?field.filter:null,grid=132,width=512,height=320,
    reflectionLayer=2,inner=6.7,extent=30.7,interval=.069}={}){
    const focus=field?.volume?.focus;
    if(!(field instanceof DiveField)||field.volume.closed||!focus||focus.closed)throw TypeError('Expected DiveField with a live caustic grid');
    if(wind!=null&&(!(wind instanceof SurfaceWind)||wind.closed))throw TypeError('Expected a live SurfaceWind');
    if(field.uniforms.saltWindMap&&field.uniforms.saltWindMap!==wind?.uniforms.saltWindMap)throw Error('Use the same wind as the light filter');
    if(!Number.isInteger(grid)||grid<4||grid>512||!Number.isInteger(reflectionLayer)||reflectionLayer<0||reflectionLayer>31||
       !Number.isFinite(inner)||!Number.isFinite(extent)||inner<=0||extent<=inner||!Number.isFinite(interval)||interval<0)
      throw RangeError('Invalid submerged grid, extent, layer or interval');
    this.mirror=new PlanarReflection({normal:[0,-1,0],point:[0,focus.level,0],width,height,
      layers:1<<reflectionLayer,mips:false,hdr:false,bias:.001});
    this.field=field;this.focus=focus;this.closed=false;this.coverage=0;this.interval=interval;
    this.ownsWind=wind==null;this.wind=wind??new SurfaceWind();
    this.sky=new Color(.19,.65,1.06);this.haze=new Color(1.4,1.83,1.95);this.disc=new Color(1.75,1.59,1.2);
    this.uniforms={...field.uniforms,...this.wind.uniforms,sSun:focus.lighting.uniforms.saltSun,
      saltQuickBeam:slot(0),sSky:slot(this.sky),sHaze:slot(this.haze),sDisc:slot(this.disc)};
    this.header=field.header+(field.uniforms.saltWindMap?'':windInputs)+economyBeam;
    this.receiver={uniforms:{...this.uniforms,...focus.uniforms},header:this.header+focus.header+gridLight};
    const {waves,level,ior}=focus;
    const geo=new PlaneGeometry(2,2,grid,grid);
    geo.deleteAttribute('normal');geo.deleteAttribute('uv');
    const material=new ShaderMaterial({
      name:'Snell window',side:DoubleSide,forceSinglePass:true,
      uniforms:{...this.uniforms,...waves.uniforms,...this.mirror.uniforms,sHeight:slot(level),
        saltIOR:slot(ior),saltSpan:slot(new Vector2(inner,extent-inner)),saltExtent:slot(extent)},
      vertexShader:waves.header+waveVertex,fragmentShader:this.header+waveFragment
    });
    this.mesh=new Mesh(geo,material);
    this.mesh.name='Salt submerged surface';this.mesh.frustumCulled=false;this.mesh.renderOrder=5;
    this.mirror.exclude(this.mesh);
    this.gridBytes=geo.index.array.byteLength+geo.attributes.position.array.byteLength
  }
  get bytes(){return this.gridBytes+this.mirror.bytes+(this.ownsWind?this.wind.bytes:0)}
  update(camera,time,economy=false){
    if(this.closed)throw Error('Submerged surface disposed');
    if(!camera?.isPerspectiveCamera)throw TypeError('Expected a perspective camera');
    const {level,waves}=this.focus;
    const clearance=level-camera.matrixWorld.elements[13];
    const lip=waves.amplitude+(waves.ripples?.channels===4?waves.ripples.heightRange:0);
    const reach=Math.min(camera.far,this.mesh.material.uniforms.saltExtent.value);
    const coverage=upward(camera)-(clearance-lip)/reach;
    if(!Number.isFinite(coverage)||!(camera.near>0&&camera.far>camera.near))throw RangeError('Invalid camera projection or transform');
    this.wind.seek(time);
    this.uniforms.saltQuickBeam.value=+!!economy;
    this.coverage=coverage;
    this.mesh.visible=clearance>=0&&(clearance<=lip||this.coverage>=0);
    this.mirror.enable(!economy&&this.mesh.visible&&clearance>Math.max(.0001,this.mirror.bias));
    return this
  }
  project(renderer){
    if(this.closed)throw Error('Submerged surface disposed');
    const {focus}=this,base=focus.interval;
    const limit=this.uniforms.saltQuickBeam.value&&this.interval>base;
    if(limit)focus.interval=this.interval;
    try{return focus.update(renderer,this.wind.uniforms.saltWindTime.value)}
    finally{if(limit)focus.interval=base}
  }
  capture(renderer,scene,camera,epoch=this.focus.count){
    return this.mirror.enabled&&this.mirror.capture(renderer,scene,camera,epoch)
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
    this.mirror.dispose();if(this.ownsWind)this.wind.dispose()
  }
}
