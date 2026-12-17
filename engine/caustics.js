import {
  AddEquation,BufferAttribute,Color,CustomBlending,DoubleSide,InstancedBufferGeometry,
  LinearFilter,LinearMipmapLinearFilter,Mesh,OneFactor,OrthographicCamera,RedFormat,RGFormat,
  RGBAFormat,Scene,ShaderMaterial,Vector3,Vector4,WebGLRenderTarget
} from 'three';
import {TAU,clamp} from './math.js';

const slot=value=>({value});
const phase=[.17,3.8,1.4,5.1,2.3,1.92,4.47,.62];
const poolFrequencies=[.96,1.09,1.19,1.3,1.46,1.64,1.99,2.47];
const waveBand=`
uniform mat4 saltBandA,saltBandB;
vec3 saltWaveBand(vec2 p,mat4 m){
  vec4 a=m[0]*p.x+m[1]*p.y+m[3],g=m[2]*cos(a);
  return vec3(-dot(g,m[0]),-dot(g,m[1]),dot(m[2],sin(a)));
}
vec3 saltWaveNormal(vec4 w){return normalize(vec3(w.x,1.,w.y));}
`;
// Each matrix packs four waves as kx, kz, amplitude and phase. CPU and
// shaders both use the same rounded coefficients and packed ripple texture.
export class WaterWaves{
  constructor({wind=[1,.35],amplitude=.034,wavelength=.75,speed=1,ripples=null,spectrum='pool'}={}){
    if(!(Number.isFinite(amplitude+wavelength+speed)&&amplitude>=0&&wavelength>0&&
      amplitude<=1e6&&wavelength>=1e-5&&wavelength<=1e7&&Math.abs(speed)<=1e5))throw RangeError('Bad water waves');
    if(spectrum!=='pool'&&spectrum!=='wind')throw RangeError('Bad water spectrum');
    this.spectrum=spectrum;this.ripples=ripples;this.amplitude=amplitude;this.wavelength=wavelength;this.speed=speed;
    this.a=new Float32Array(16);this.b=new Float32Array(16);this.rates=new Float64Array(8);
    this.uniforms={saltBandA:slot(this.a),saltBandB:slot(this.b)};
    let declarations='',read='';
    if(ripples){
      const r=ripples;
      if(!r.texture?.isDataTexture||!r.map?.isVector4||![2,4].includes(r.channels))throw TypeError('Expected a RippleField');
      this.uniforms.saltWaveMap=slot(r.map);this.uniforms.saltWaveRipples=slot(r.texture);
      this.uniforms.saltWaveDecode=slot(new Float32Array([r.range/127,r.heightRange/127]));
      declarations='uniform sampler2D saltWaveRipples; uniform vec4 saltWaveMap; uniform vec2 saltWaveDecode;\n';
      read=`
  vec4 s=textureLod(saltWaveRipples,(p-saltWaveMap.xy)*saltWaveMap.zw,0.);
  w.xy+=(s.xy*255.-128.)*saltWaveDecode.x;
  ${r.channels===4?'w.z+=(s.z*255.-128.)*saltWaveDecode.y;w.w=s.w;':''}`
    }
    this.header='#ifndef SALT_WAVES\n#define SALT_WAVES\n'+waveBand+declarations+`
vec4 saltWave(vec2 p){
  vec4 w=vec4(saltWaveBand(p,saltBandA)+saltWaveBand(p,saltBandB),0.);
  ${read}
  return w;
}
#endif
`;
    this.revision=0;this.time=0;this.setWind(...wind)
  }
  setWind(x,z){
    if(!(Number.isFinite(x+z)&&Math.hypot(x,z)>0))throw RangeError('Invalid wave direction');
    // Distribute pool waves around a circle, with inverse-square amplitudes
    // so the short waves contribute similar curvature to the long waves.
    const wind=Math.atan2(z,x),pool=this.spectrum==='pool';
    const invSum=pool?1/poolFrequencies.reduce((s,k)=>s+1/(k*k),0):1;
    for(let i=0;i<8;i++){
      const m=i<4?this.a:this.b,j=i&3;
      const theta=wind+(pool?2.39996323*i:[-.23,.41,1.45,-1.08,.88,-2.01,-.53,2.31][i]);
      const f=pool?poolFrequencies[i]:[.59,.83,1.05,1.32,1.58,1.9,2.15,2.54][i];
      const k=TAU*f/this.wavelength;
      m[j]=Math.cos(theta)*k;m[j+4]=Math.sin(theta)*k;
      m[j+8]=this.amplitude*(pool?invSum/(f*f):[.232,.207,.158,.121,.092,.075,.061,.054][i]);
      this.rates[i]=Math.sqrt(9.81*k)*this.speed
    }
    this.revision++;return this.setTime(this.time)
  }
  setTime(seconds){
    if(!Number.isFinite(seconds)||Math.abs(seconds)>1e12)throw RangeError('Bad wave time');
    for(let i=0;i<8;i++)(i<4?this.a:this.b)[12+(i&3)]=phase[i]-seconds*this.rates[i]%TAU;
    this.time=seconds;return this
  }
  sample(x,z,out=new Vector4()){
    out.set(0,0,0,0);
    for(let i=0;i<8;i++){
      const m=i<4?this.a:this.b,j=i&3,a=x*m[j]+z*m[j+4]+m[j+12],s=m[j+8]*Math.cos(a);
      out.x-=m[j]*s;out.y-=m[j+4]*s;out.z+=m[j+8]*Math.sin(a)
    }
    const r=this.ripples;
    if(r){
      const n=r.size,m=r.map,k=r.channels;
      const a=clamp((x-m.x)*m.z*n-.5,0,n-1),b=clamp((z-m.y)*m.w*n-.5,0,n-1);
      const ix=Math.floor(a),iy=Math.floor(b);
      for(let j=0;j<2;j++)for(let i=0;i<2;i++){
        const w=(i?a-ix:1-a+ix)*(j?b-iy:1-b+iy);
        if(!w)continue;
        const h=((j+iy)*n+ix+i)*k,d=r.data;
        out.x+=(d[h]-128)*w*r.range/127;out.y+=(d[h+1]-128)*w*r.range/127;
        if(k===4){out.z+=(d[h+2]-128)*w*r.heightRange/127;out.w+=w*d[h+3]/255}
      }
    }
    return out
  }
}

function dimensions(value,w,h,min,max){
  const pair=typeof value==='number'?[value,value]:value;
  if(!Array.isArray(pair)||pair.length!==2||[...pair].some(v=>!Number.isInteger(v)||v<min||v>max))
    throw RangeError('Bad caustic dimensions');
  if(typeof value==='number'){
    const scale=value/Math.max(w,h);
    return [Math.max(min,Math.round(w*scale)),Math.max(min,Math.round(h*scale))]
  }
  return pair.slice()
}

// One indexed grid for all slices. Derive UVs from gl_VertexID instead of
// uploading positions or UVs. 0xffff is reserved for primitive restart.
function gridGeometry([nx,nz],layers){
  const Index=(nx+1)*(nz+1)>65535?Uint32Array:Uint16Array;
  const indices=new Index(6*nx*nz);
  let i=0;
  for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
    const a=z*(nx+1)+x,b=a+nx+1;
    indices[i++]=a;indices[i++]=a+1;indices[i++]=b;
    indices[i++]=b;indices[i++]=a+1;indices[i++]=b+1
  }
  const geo=new InstancedBufferGeometry();
  geo.setIndex(new BufferAttribute(indices,1));geo.instanceCount=layers;
  return geo
}

function depthUniforms(cache,prefix){
  if(!cache)return {};
  const u=cache.uniforms;
  return {[prefix+'VP']:u.saltShadowVP,[prefix+'Depth']:u.saltDepth,
    [prefix+'X']:u.saltShadowX,[prefix+'Y']:u.saltShadowY,[prefix+'Step']:u.saltShadowStep,
    [prefix+'Bias']:u.saltShadowBias,[prefix+'Power']:u.saltShadowPower}
}
function depthShader(prefix,receiver=false){
  return `
precision highp sampler2DShadow;
uniform mat4 ${prefix}VP;
uniform sampler2DShadow ${prefix}Depth;
uniform float ${prefix}Bias,${prefix}Power;
${receiver?`uniform vec3 ${prefix}X,${prefix}Y; uniform vec2 ${prefix}Step;`:''}
float ${prefix}Visibility(vec3 p${receiver?',vec3 n,vec3 l':''}){
  vec3 q=(${prefix}VP*vec4(p,1.)).xyz*.5+.5;
  vec3 d=abs(q-.5);
  float e=max(d.x,max(d.y,d.z));
  if(e>=.5)return 1.;
  q.z-=${prefix}Bias;
  ${receiver?`
  vec2 slope=vec2(dot(${prefix}X,n),dot(${prefix}Y,n))/max(.075,dot(l,n));
  q.z-=.64*dot(abs(slope),${prefix}Step);`:''}
  return 1.-(1.-textureLod(${prefix}Depth,q,0.))*${prefix}Power*(1.-smoothstep(.41,.5,e));
}
`
}

// Adapted from the refracted grid and fragment-derivative focusing in WebGL
// Water by Evan Wallace, Copyright 2011, MIT. See NOTICE.txt. In this version
// an exact 2D Jacobian preserves sheared area. Additive folds and multiple
// reference depths share a single draw and an 8-bit channel per depth.
function focusMaterial(c){
  const [nx,nz]=c.grid,{waves,layers,shadow}=c;
  const curve=c._focusCurve?.();
  const varying=`
varying vec2 incomingUV;
varying vec4 channel;
${shadow?'varying vec3 entry;':''}
${curve?.varying||''}
`;
  return new ShaderMaterial({
    name:'Salt refracted light grid',
    transparent:true,blending:CustomBlending,blendEquation:AddEquation,blendSrc:OneFactor,blendDst:OneFactor,
    side:DoubleSide,forceSinglePass:true,depthTest:false,depthWrite:false,toneMapped:false,
    uniforms:{...waves.uniforms,...depthUniforms(shadow,'focusAir'),focusScale:c.uniforms.saltCScale,
      focusSun:slot(c.sun),focusL:slot(c.direction),focusBox:c.uniforms.saltCBox,
      focusPlane:slot(new Vector3(c.level,c.depth,1/c.ior))},
    vertexShader:waves.header+varying+`
uniform vec4 focusBox;
uniform float focusScale;
uniform vec3 focusSun,focusL,focusPlane;
${curve?.header||''}
void main(){
  vec2 uv=vec2(gl_VertexID%${nx+1},gl_VertexID/${nx+1})/vec2(${nx}.,${nz}.);
  vec2 xz=focusBox.xy+uv/focusBox.zw;
  vec4 w=saltWave(xz);
  vec3 n=saltWaveNormal(w);
  vec3 ray=refract(-focusSun,n,focusPlane.z);
  float layer=float(gl_InstanceID);
  float depth=focusPlane.y*(layer+.25)/${layers-.75};
  ${curve?.vertex||''}
  // Subtract the displacement of flat water. All planes now share one UV.
  vec2 delta=ray.xz*(depth+w.z)/max(.08,-ray.y)+focusL.xz*depth/focusL.y;
  gl_Position=vec4((uv+delta*focusBox.zw)*2.-1.,0.,1.);
  incomingUV=uv*vec2(${c.target.width}.,${c.target.height}.);
  float projected=max(0.,dot(n,focusSun))/(max(.05,focusSun.y)*max(.05,n.y));
  channel=max(vec4(0.),1.-abs(layer-vec4(0.,1.,2.,3.)))*(projected*focusScale);
  ${shadow?'entry=vec3(xz.x,focusPlane.x+w.z,xz.y);':''}
}`,
    fragmentShader:varying+(shadow?depthShader('focusAir'):'')+`
void main(){
  float concentration=abs(determinant(mat2(dFdx(incomingUV),dFdy(incomingUV))));
  ${curve?.fragment||''}
  ${shadow?'concentration*=focusAirVisibility(entry);':''}
  gl_FragColor=channel*min(concentration,128.);
}`
  })
}

function receiverHeader(layers,underwaterShadow,waterline){
  return (underwaterShadow?depthShader('saltCSub',true):'')+`
uniform sampler2D saltCFocus;
uniform vec3 saltCL,saltCAbsorption;
uniform vec4 saltCBox,saltCParams;
uniform float saltCFlux,saltCScale;
${waterline?'uniform float saltCBand;':''}
float saltCausticCoverage(vec3 p){
  vec2 uv=(p.xz-saltCBox.xy)*saltCBox.zw;
  float h=saltCParams.x-p.y;
  ${waterline?'float edge=min(.02,.5*fwidth(p.y));':''}
  if(saltCParams.w<.5||max(abs(uv.x-.5),abs(uv.y-.5))>.50001)return 0.;
  ${waterline?`
  if(h>saltCBand+edge)return 1.;
  if(h< -saltCBand-edge)return 0.;
  h+=saltWave(p.xz).z;
  if(edge>.00001)return smoothstep(-edge,edge,h);`:''}
  return h>0.?1.:0.;
}
bool saltCausticWet(vec3 p){return saltCausticCoverage(p)>.5;}
vec3 saltCausticEntry(vec3 p){
  return p+saltCL*(max(0.,saltCParams.x-p.y)/saltCL.y);
}
vec3 saltCausticLight(vec3 p,vec3 n,float cover){
  float depth=max(0.,saltCParams.x-p.y);
  vec2 uv=(saltCausticEntry(p).xz-saltCBox.xy)*saltCBox.zw;
  // Differentiate the interpolated position directly. Differentiating the
  // clamped entry UV can select a coarse mip in mixed wet and dry quads.
  vec3 px=dFdx(p),py=dFdy(p);
  vec2 slope=depth>0.?saltCL.xz/saltCL.y:vec2(0.);
  vec2 dx=(px.xz-slope*px.y)*saltCBox.zw,dy=(py.xz-slope*py.y)*saltCBox.zw;
  if(cover<=0.)return vec3(1.);
  if(max(abs(uv.x-.5),abs(uv.y-.5))>.50001)return vec3(0.);
  vec4 focus=textureGrad(saltCFocus,uv,dx,dy);
  ${layers===1?'float gain=focus.r;':`
  float slice=clamp(depth*saltCParams.y*${layers-.75}-.25,0.,${layers-1}.);
  vec4 weights=max(vec4(0.),1.-abs(slice-vec4(0.,1.,2.,3.)));
  float gain=dot(weights,focus);`}
  ${underwaterShadow?'gain*=saltCSubVisibility(p,n,saltCL);':''}
  return exp(-saltCAbsorption*(depth/saltCL.y))*(gain*saltCFlux*saltCParams.z/saltCScale);
}
vec3 saltCaustic(vec3 p,vec3 n){
  float cover=saltCausticCoverage(p);
  return mix(vec3(1.),saltCausticLight(p,n,cover),cover);
}
vec3 saltCaustic(vec3 p){return saltCaustic(p,saltCL);}
`
}

function replaceDirect(filter){
  return `
  float wetCoverage=saltCausticCoverage(P);
  vec3 wetLight=saltCausticLight(P,geometricNormal,wetCoverage);
  if(wetCoverage>0.){
    vec3 ch=V+saltCL;ch*=inversesqrt(max(.0000001,dot(ch,ch)));
    vec3 cd=directBRDF(base,f0,metal,rough,nv,max(0.,dot(N,saltCL)),
      sat(dot(N,ch)),sat(dot(saltCL,ch)))*saltEnergy*wetLight;
    ${filter?'cd*=tintAt(saltCausticEntry(P));':''}
    cd=mix(direct,cd,wetCoverage);
    color+=cd-direct;
    direct=cd;
  }
`
}

function strengthValue(n){
  if(!(n>=0&&n<=32&&Number.isFinite(n)))throw RangeError('Bad caustic intensity');
  return n
}
function timeInterval(n){
  if(typeof n!=='number'||!(n>=0))throw RangeError('Bad caustic interval');
  return n
}
function checkShadow(cache){
  if(cache&&!cache.uniforms?.saltDepth?.value?.isDepthTexture)throw TypeError('Expected a SunCache');
  return cache||null
}

export class Caustics{
  constructor(lighting,{waves=new WaterWaves(),level=0,bounds=[-4,-4,4,4],depth=2,
    size=384,grid=128,layers=2,ior=1.333,absorption=[.32,.095,.045],strength=1,
    interval=0,enabled=true,shadow=lighting?.shadow,underwaterShadow=null,waterline=false,
    mipmaps=true,samples=0,range=16,maxBytes=16*1024**2}={}){
    if(!lighting?.uniforms?.saltSun?.value?.isVector3||!(waves instanceof WaterWaves))
      throw TypeError('Caustics need Lighting and WaterWaves');
    if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||
      !Number.isFinite(level+depth+ior)||depth<1e-5||ior<1.01||ior>3||!Number.isInteger(layers)||layers<1||layers>4)
      throw RangeError('Bad caustic volume');
    const [x,z,r,b]=bounds,w=r-x,h=b-z;
    if(!(w>1e-5&&h>1e-5&&Number.isFinite(w+h)))throw RangeError('Invalid caustic bounds');
    if(!Array.isArray(absorption)||absorption.length!==3||![...absorption].every(a=>a>=0&&Number.isFinite(a)))
      throw RangeError('Bad water absorption');
    if(![0,4].includes(samples)||![4,8,16,32].includes(range))throw RangeError('Bad caustic encoding');
    this.lighting=lighting;this.level=level;this.depth=depth;this.waves=waves;this.ior=ior;
    this.layers=layers;this.grid=dimensions(grid,w,h,4,512);
    this.shadow=checkShadow(shadow);this.underwaterShadow=checkShadow(underwaterShadow);
    this.box=new Vector4(x,z,1/w,1/h);this.absorption=new Vector3(...absorption);
    this.params=new Vector4(level,1/depth,strengthValue(strength),0);
    this._interval=timeInterval(interval);this._enabled=!!enabled;
    const [width,height]=dimensions(size,w,h,8,4096);
    let texels=0;
    for(let i=width,j=height;;i=Math.max(1,i>>1),j=Math.max(1,j>>1)){
      texels+=i*j;
      if(!mipmaps||i+j===2)break
    }
    const [gx,gz]=this.grid;
    this.indexBytes=gx*gz*6*((gx+1)*(gz+1)>65535?4:2);
    this.samples=samples;this.range=range;
    this.textureBytes=texels*(layers===3?4:layers);
    this.sampleBytes=width*height*samples*(layers===3?4:layers);
    this.bytes=this.textureBytes+this.indexBytes+this.sampleBytes;
    if(!Number.isSafeInteger(maxBytes)||this.bytes>maxBytes)throw RangeError('Caustics exceed byte budget');
    const sun=lighting.uniforms.saltSun.value;
    if(!(sun.lengthSq()>0&&Number.isFinite(sun.lengthSq())))throw RangeError('Bad caustic sun');
    this.sun=sun.clone().normalize();this.direction=new Vector3();this.pending=new Vector3();
    this.target=new WebGLRenderTarget(width,height,{depthBuffer:false,stencilBuffer:false,samples,
      format:layers===1?RedFormat:layers===2?RGFormat:RGBAFormat,generateMipmaps:!!mipmaps,
      minFilter:mipmaps?LinearMipmapLinearFilter:LinearFilter,magFilter:LinearFilter});
    this.texture=this.target.texture;this.texture.name='Salt projected caustics';
    this.uniforms={saltCFocus:slot(this.texture),saltCL:slot(this.direction),saltCFlux:slot(0),saltCScale:slot(256/(255*range)),
      saltCParams:slot(this.params),saltCBox:slot(this.box),saltCAbsorption:slot(this.absorption),
      ...depthUniforms(this.underwaterShadow,'saltCSub')};
    this.waterline=!!waterline;
    if(waterline){
      Object.assign(this.uniforms,waves.uniforms);
      this.uniforms.saltCBand=slot(waves.amplitude+(waves.ripples?.channels===4?waves.ripples.heightRange:0))
    }
    this.header=(waterline?waves.header:'')+receiverHeader(layers,this.underwaterShadow,waterline);
    this.scene=new Scene();this.camera=new OrthographicCamera(-1,1,1,-1,.1,2);
    this.mesh=new Mesh(gridGeometry(this.grid,layers),focusMaterial(this));
    this.mesh.frustumCulled=false;this.scene.add(this.mesh);
    this.lastTime=-Infinity;this.count=0;this.closed=false;this.dirty=true;this.ready=false;
    this.clear=new Color();this._beam()
  }
  get enabled(){return this._enabled}
  set enabled(v){
    this._enabled=!!v;this.params.w=+(this._enabled&&this.ready);
    if(this._enabled)this.dirty=true
  }
  get strength(){return this.params.z}
  set strength(v){this.params.z=strengthValue(v)}
  get interval(){return this._interval}
  set interval(v){this._interval=timeInterval(v)}
  invalidate(){this.dirty=true;return this}
  _beam(){
    const {sun,direction:l,ior}=this;
    l.set(sun.x/ior,0,sun.z/ior);
    l.y=Math.sqrt(1-l.lengthSq());
    // Snell direction toward the source. Horizontal irradiance is conserved
    // through the change in angle, apart from the reflected fraction.
    const cos=clamp(sun.y),f0=((ior-1)/(ior+1))**2;
    this.uniforms.saltCFlux.value=(1-f0)*(1-(1-cos)**5)*cos/l.y
  }
  update(renderer,seconds=this.lighting.uniforms.saltTime.value,force=false){
    if(this.closed)throw Error('Caustics disposed');
    const waves=this.waves;
    waves.setTime(seconds);
    if(!this.enabled)return false;
    const sun=this.pending.copy(this.lighting.uniforms.saltSun.value);
    if(!(sun.lengthSq()>0&&Number.isFinite(sun.lengthSq())))throw RangeError('Bad caustic sun');
    sun.normalize();
    const version=waves.ripples?.texture.version,captures=this.shadow?.count;
    const elapsed=seconds-this.lastTime;
    if(!this.dirty&&!force&&elapsed>=0&&this.sun.distanceToSquared(sun)<1e-12&&this.captures===captures&&this.revision===waves.revision){
      if(elapsed+1e-9<this.interval)return false;
      if(this.version===version&&(elapsed===0||!waves.amplitude||!waves.speed))return false
    }
    this.sun.copy(sun);this._beam();
    if(sun.y<=0){
      this.ready=true;this.params.w=1;this.dirty=true;
      return false
    }
    if(this.samples&&!this.checked){
      this.target.samples=0;
      if((renderer.capabilities?.maxSamples??4)>=this.samples){
        const gl=renderer.getContext(),format=this.layers===1?gl.R8:this.layers===2?gl.RG8:gl.RGBA8;
        const allowed=gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES);
        if(allowed?.includes(this.samples))this.target.samples=this.samples
      }
      this.checked=true
    }
    const target=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel(),
      auto=renderer.autoClear,xr=renderer.xr.enabled,alpha=renderer.getClearAlpha();
    renderer.getClearColor(this.clear);
    this.ready=false;this.params.w=0;this.dirty=true;
    try{
      renderer.xr.enabled=false;renderer.autoClear=false;
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0,0);renderer.clear(true,false,false);renderer.render(this.scene,this.camera);
      this.count++;this.lastTime=seconds;this.captures=captures;this.version=version;this.revision=waves.revision;
      this.dirty=false;this.ready=true;this.params.w=1;
      return true
    }finally{
      renderer.setClearColor(this.clear,alpha);renderer.setRenderTarget(target,face,mip);
      renderer.autoClear=auto;renderer.xr.enabled=xr
    }
  }
  project(point,out=new Vector3()){
    const b=this.box,l=this.direction,d=(this.level-point.y)/l.y;
    const u=(point.x-b.x)*b.z,v=(point.z-b.y)*b.w;
    if(d<0||u<0||v<0||u>1||v>1)return null;
    const x=u+d*l.x*b.z,y=v+d*l.z*b.w;
    return x>=0&&x<=1&&y>=0&&y<=1?out.set(x,y,d):null
  }
  surface(options={}){
    if(this.closed)throw Error('Caustics disposed');
    const filter=options.filter===undefined?this.lighting.filter:options.filter;
    return {...options,uniforms:{...options.uniforms,...this.uniforms},
      fragmentHeader:this.header+(options.fragmentHeader||''),
      shade:replaceDirect(filter)+(options.shade||'')}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.ready=false;this.params.w=0;
    this.mesh.geometry.dispose();this.mesh.material.dispose();this.target.dispose()
  }
}

// Interpolate the signed area Jacobian at grid vertices. Its inverse
// smooths the triangle boundaries. Limit corrections around folds, where
// the interpolated determinant crosses zero. Only this subclass carries
// the extra shader. The receiver and storage layout stay unchanged.
export class SmoothCaustics extends Caustics{
  _focusCurve(){
    const r=this.waves.ripples;
    return {
      varying:'varying float focusArea;',
      header:`
// Derivative of the negative height gradient, the negated Hessian.
vec3 curvature(vec2 p,mat4 m){
  vec4 a=m[2]*sin(m[0]*p.x+m[1]*p.y+m[3]);
  return vec3(dot(a,m[0]*m[0]),dot(a,m[0]*m[1]),dot(a,m[1]*m[1]));
}
// Differentiate normalize(slope.x,1,slope.y), then Snell's law, then
// the horizontal ray advance divided by its downward component.
vec2 slopeChange(vec2 g,vec3 n,vec2 q,vec3 e,float t){
  vec3 dn=vec3(g.x,0.,g.y);
  dn=(dn-n*dot(n,dn))*n.y;
  vec3 dr=t*(dn-n*dot(e,dn));
  return dr.xz+q*dr.y;
}
`,
      vertex:`
  vec4 change=(curvature(xz,saltBandA)+curvature(xz,saltBandB)).xyyz;
  ${r?`
  vec2 cuv=(xz-saltWaveMap.xy)*saltWaveMap.zw;
  vec2 stepInv=vec2(textureSize(saltWaveRipples,0))*saltWaveMap.zw*(.5*255.*saltWaveDecode.x);
  change.xy+=stepInv.x*(textureLodOffset(saltWaveRipples,cuv,0.,ivec2(1,0)).rg-
    textureLodOffset(saltWaveRipples,cuv,0.,ivec2(-1,0)).rg);
  change.zw+=stepInv.y*(textureLodOffset(saltWaveRipples,cuv,0.,ivec2(0,1)).rg-
    textureLodOffset(saltWaveRipples,cuv,0.,ivec2(0,-1)).rg);`:''}
  vec2 slope=${r?.channels===2?'saltWaveBand(xz,saltBandA).xy+saltWaveBand(xz,saltBandB).xy':'w.xy'};
  float eta=focusPlane.z,c=dot(n,focusSun);
  float k=sqrt(1.-eta*eta*(1.-c*c)),invY=1./max(.08,-ray.y);
  vec2 q=ray.xz*invY;
  vec3 e=focusSun*(eta/k);
  float t=(eta*c-k)*(depth+w.z)*invY;
  vec2 x=vec2(1.,0.)-q*slope.x+slopeChange(change.xy,n,q,e,t);
  vec2 z=vec2(0.,1.)-q*slope.y+slopeChange(change.zw,n,q,e,t);
  focusArea=determinant(mat2(x,z));`,
      fragment:'concentration=clamp(1./max(.0078125,abs(focusArea)),.5*concentration,2.*concentration);'
    }
  }
}
