import {BackSide,BoxGeometry,Color,Mesh,ShaderMaterial,Vector2,Vector3,Vector4} from 'three';
import {cloudMap} from './clouds.js';
import {turbulenceVolume} from './turbulence.js';
import {clamp,smooth} from './math.js';
import {VIEW_GLSL} from './view-rect.js';

const u=value=>({value});

// The same moving density field drives the cloud shell, cirrus, projected
// shadows on mountains and water, and sunlight on a moving subject.
const header=`
#ifndef SALT_CLOUD_LAYER
#define SALT_CLOUD_LAYER
uniform vec3 fSun,fEnergy,fAir,fSky,fHorizon;
uniform vec4 fDeck;
uniform vec2 fFlow;
uniform float fHaze;
uniform sampler2D fWeather;
vec2 fCloudUV(vec2 p){return (p-fFlow)*.000067;}
float fCoverage(vec3 c){return dot(c,vec3(.75,.18,.07));}
float fShadowAt(vec2 xz){
  float shape=fCoverage(textureLod(fWeather,fCloudUV(xz),1.85).rgb);
  return smoothstep(.70,.89,shape+fDeck.z*.49);
}
float cloudSun(vec3 p){
  if(fDeck.z<=0.)return 1.;
  float dy=fDeck.x+.35*fDeck.y-p.y;
  vec2 proj=p.xz+max(0.,dy)*fSun.xz/max(.055,fSun.y);
  return 1.-.61*fShadowAt(proj)*smoothstep(-.33,.23,dy/fDeck.y)*smoothstep(0.,.21,fDeck.z);
}
vec3 fInscatter(vec3 v){
  float mu=max(0.,dot(v,fSun));
  float m=mu*mu;m*=m;m*=m;
  return mix(fAir*.78,fHorizon*.88,clamp(.12+.46*m-.65*v.y,0.,.92))+.093*fEnergy*m*m;
}
vec3 cloudAir(vec3 p,vec3 color){
  vec3 d=p-cameraPosition;
  float dist=length(d);
  vec3 ray=d/max(dist,.001);
  float nearSea=exp2(-.00058*max(0.,p.y+cameraPosition.y));
  float path=fHaze*dist*(.000054+.000121*nearSea);
  vec3 transmission=exp2(-path*vec3(1.,1.15,1.35));
  return mix(fInscatter(ray),color,transmission);
}
#endif
`;

// O-02: a 16-bin horizon ring (EnvLight or SkyLUT, bin k starts at atan(z,x)=-pi+2pi k/16) tints
// the horizon band so the cloud sky meets the lit environment without a seam.
const sky=`
varying vec3 vRay;
${header}
uniform vec3 fRing[16];
uniform float fRingMix;
vec3 fRingAt(vec3 ray){
  // Straight up or down has no azimuth: atan(0,0) is undefined, so bin 0. The mask keeps any index in range.
  float az=dot(ray.xz,ray.xz)>1.e-12?atan(ray.z,ray.x):0.;
  float f=(az/6.2831853+.5)*16.-.5,i=floor(f);
  int a=int(mod(i,16.))&15,b=int(mod(i+1.,16.))&15;
  return mix(fRing[a],fRing[b],f-i);
}
void main(){
  vec3 ray=normalize(vRay);
  float dh=sqrt(.00000031*max(0.,cameraPosition.y));
  float h=max(0.,ray.y+dh);
  float sun=clamp(dot(ray,fSun),0.,1.);
  float r=length(fSun-ray);
  float k=1./(1.+r*r*31.);
  vec3 horizon=mix(fAir*.89,fHorizon,.56+.42*sun*sun);
  if(fRingMix>0.)horizon=mix(horizon,fRingAt(ray),fRingMix);
  vec3 c=mix(horizon,fSky*.71,1.-exp2(-8.6*h));
  // A thin high veil survives when the observer climbs above the low banks.
  vec2 q=(cameraPosition.xz+ray.xz*(max(200.,5900.-cameraPosition.y)/(h+.085)))*vec2(.000033,.000011);
  vec3 field=texture2D(fWeather,q+fFlow*.000012).rgb;
  float cirrus=smoothstep(.57,.84,dot(field,vec3(.56,.26,.18)))*smoothstep(0.,.18,h);
  c=mix(c,fHorizon*.92+fEnergy*.06,.40*cirrus);
  c+=fEnergy*(.036*sun*sun*sun*sun+.115*k+.46*k*k*k+.00053/(.0013+r*r));
  float w=max(fwidth(r),.00065);
  c+=fEnergy*8.*(1.-smoothstep(.0084-w,.0084+w,r));
  c=mix(c,fInscatter(ray),1.-smoothstep(-.022,.0,ray.y+dh));
  gl_FragColor=vec4(c,1.);
}`;

// The shell is integrated in the LensPass scattering target, never at the
// full screen resolution. Integrate only the visible interval in metres.
// Expensive 3D reads stay inside weather cells. Distances use reciprocal
// depth so that a nearby object and a far ridge can share a single pass.
const shader=`
precision highp sampler3D;
${VIEW_GLSL}
varying vec2 vUV;
uniform sampler2D sceneZ;
uniform sampler3D fNoise;
uniform vec4 lens;
uniform vec3 eyePos,fSide,fUp,fForward;
${header}
float fProfile(float h){
  return 1.17*(h-.33)*(h-.33)+.28*(1.-smoothstep(.0,.125,h));
}
void main(){
  vec2 n=vUV*2.-1.;
  vec3 ray=fForward+n.x*fSide+n.y*fUp;
  // Subrect resolution: the depth of this frame fills only the lower left corner of sceneZ.
  float z=textureLod(sceneZ,SV_CLAMP(sceneZ,vUV),0.).r;
  // A pixel at the far plane (sky, z = 1) marches the whole deck: no surface ends its ray.
  float end=z>=1.?24500.:min(24500.,length(ray)/max(mix(lens.z,lens.w,z),.000001));
  ray=normalize(ray);
  float y=abs(ray.y)<.00001?(ray.y<0.?-.00001:.00001):ray.y;
  vec2 hit=(vec2(fDeck.x,fDeck.x+fDeck.y)-eyePos.y)/y;
  float start=max(0.,min(hit.x,hit.y));
  float stop=min(end,max(hit.x,hit.y));
  float forward=max(0.,dot(ray,fSun));
  float lobe=1./(1.+(1.-forward)*33.);
  vec3 glow=fInscatter(ray);
  vec3 scattered=vec3(0.);
  float tr=1.;
  if(stop>start&&fDeck.z>.001){
    // Increase the stride as the sample footprint recedes. A cap on
    // slant depth avoids visible slicing across nearly horizontal rays.
    float len=min(10600.,stop-start);
    // Grow only the last interval as the ray length crosses a step.
    // Rounding the count first would shift every sample at once.
    float steps=clamp(len*.021,8.,float(CLOUD_STEPS));
    float invSteps=1./steps;
    float phase=texelFetch(fWeather,ivec2(gl_FragCoord.xy)&ivec2(255),0).a-.5;
    float t0=start;
    float threshold=.805-.54*fDeck.z;
    vec3 advect=vec3(fFlow.x,0.,fFlow.y);
    for(int i=0;i<CLOUD_STEPS;i++){
      if(float(i)>=steps||tr<.018)break;
      float u=min((float(i)+1.)*invSteps,1.);
      float jump=max(0.,start+len*u*(.39+.61*u)-t0);
      float t=t0+jump*(.5+.11*phase);
      vec3 p=eyePos+t*ray;
      float h=(p.y-fDeck.x)/fDeck.y;
      vec2 uv=fCloudUV(p.xz);
      float lod=clamp(log2(max(1.,t*.00044+jump*.009)),0.,3.45);
      vec3 field=textureLod(fWeather,uv,lod).rgb;
      float cell=fCoverage(field)-threshold-fProfile(h+.21*(field.g-.5));
      if(cell>-.16){
        vec3 q=(p-advect)*vec3(.00065,.00115,.00065);
        vec4 n0=textureLod(fNoise,q,0.);
        float detail=1.-.86*smoothstep(82.,420.,jump);
        float body=cell+(.51*(n0.r-.50)+.13*(n0.g-.5))*detail;
        if(body>-.09&&t<3600.)body+=.138*detail*(1.-smoothstep(3000.,3600.,t))*(textureLod(fNoise,q*3.82,0.).b-.5);
        float density=smoothstep(-.055+.022*detail,.208,body)*smoothstep(.0,.06,h)*(1.-smoothstep(.78,.99,h));
        if(density>.0001){
          // A single slanted probe plus the cached vertical derivative
          // catches both lit edges and cool cloud bases at low sun angles.
          vec3 beam=p+fSun*184.;
          float lh=(beam.y-fDeck.x)/fDeck.y;
          float d=fCoverage(textureLod(fWeather,fCloudUV(beam.xz),lod+.45).rgb)-threshold-fProfile(lh);
          d+=.48*detail*(textureLod(fNoise,q+fSun*vec3(.120,.212,.120),0.).r-.5);
          float lit=exp2(-max(d+.22*body,0.)*12.)*(.95+detail*.41*(n0.a-.5));
          float edge=1.-smoothstep(.02,.24,body);
          vec3 fill=mix(fAir*.20+fSky*.10,fHorizon*.64,smoothstep(.0,.84,h));
          vec3 light=fEnergy*(.015+.17*lit+.105*edge*lit+.31*lobe*edge);
          vec3 color=mix(glow,fill+light,exp2(-fHaze*t*.000085));
          float alpha=1.-exp2(-jump*density*.010);
          alpha*=1.-smoothstep(10500.,22500.,t);
          scattered+=tr*alpha*color;
          tr*=1.-alpha;
        }
      }
      t0+=jump;
    }
  }
  // Three low-frequency samples of the *same* cloud projection under the
  // deck carve light shafts into distant haze. No extra screen buffer.
  float span=min(9600.,min(end,y>0.?(fDeck.x-eyePos.y)/y:9600.));
  if(fDeck.z>.04&&span>64.&&eyePos.y<fDeck.x&&forward>.39){
    vec3 d=ray*span;
    float shaft=.50*cloudSun(eyePos+d*.24)+.32*cloudSun(eyePos+d*.52)+.18*cloudSun(eyePos+d*.81);
    scattered+=fEnergy*(.11*lobe+.016)*smoothstep(.39,1.,forward)*(shaft-.37)*(1.-exp2(-.00039*span))*smoothstep(0.,64.,fDeck.x-eyePos.y);
  }
  gl_FragColor=vec4(scattered*HDR_ENCODE,tr);
}`;

function skyMesh(uniforms){
  const material=new ShaderMaterial({name:'Atmospheric horizon',uniforms,side:BackSide,depthWrite:false,
    vertexShader:`varying vec3 vRay;
    void main(){
      vRay=position;
      gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
    }`,fragmentShader:sky});
  // A clay or depth override must never turn the far-plane box into a 2 m cube at the origin.
  material.allowOverride=false;
  const mesh=new Mesh(new BoxGeometry(2,2,2),material);
  mesh.name='High cirrus and horizon';
  mesh.frustumCulled=false;mesh.renderOrder=9000;
  // Part of the sky: the ground-contact audit (photoreal-audit.js) never judges it.
  mesh.userData.saltSky=true;
  return mesh
}

// A small moving subject fits within a single shadow cell. Sample one
// bilinear footprint on the CPU, avoiding the same lookup on every rivet.
function coverage(tile,x,z){
  const {data,width:w}=tile.image,m=w-1;
  x=x*w*.000067-.5;z=z*w*.000067-.5;
  const i=Math.floor(x),j=Math.floor(z);
  x-=i;z-=j;
  let c=0;
  for(let k=0;k<4;k++){
    const a=4*(((i+(k&1))&m)+w*((j+(k>>1))&m));
    c+=(k&1?x:1-x)*(k&2?z:1-z)*(data[a]*.75+data[a+1]*.18+data[a+2]*.07)
  }
  return c/255
}

const daylight={
  sun:[-.32,.58,.76],tint:0xfff0df,energy:4.2,sky:0x337bbe,horizon:0xc2dcf3,air:0x9ac4e6,haze:.9,exposure:1
};
function prepareLight(config){
  const p={...daylight,...config};
  if(!Array.isArray(p.sun)||p.sun.length!==3||!p.sun.every(Number.isFinite)||p.sun[1]<=0||
    !Number.isFinite(p.haze)||p.haze<0||!Number.isFinite(p.exposure)||p.exposure<=0||
    !Number.isFinite(p.energy)||p.energy<0)throw RangeError('Invalid daylight preset');
  return {
    sun:new Vector3(...p.sun).normalize(),energy:new Color(p.tint).multiplyScalar(p.energy),sky:new Color(p.sky),
    air:new Color(p.air),horizon:new Color(p.horizon),haze:p.haze*.72,exposure:p.exposure
  }
}

// All distances in metres. Only the small sun filter follows the given
// subject. The sky, ground and sea share a world-anchored density field.
// A ring source: a Float32Array of 48 numbers, or an object with a horizon getter of that shape
// (EnvLight, SkyLUT). A SkyLUT's version, an EnvLight's new array, refresh the copy in update().
function ringOf(source){
  const ring=source?.length===48?source:source?.horizon;
  return ring?.length===48?ring:null
}

// volume false: the layer is only the horizon sky mesh, the cloud shadows and the subject shade. The
// 3D noise of the volumetric deck is not made (active is false), for a lens whose atmosphere slot
// holds something else (photoreal30 keeps the haze Atmosphere there for the lamp airlight).
export function createCloudLayer(scene,light,{clouds,wind:windOptions,lean=false,
  lights=[daylight],startLight=0,glare=.55,horizonRing=null,volume=true}={}){
  const c={base:780,depth:680,cover:.43,seed:917,...clouds},wind={x:.4,z:-1.6,...windOptions};
  if(!scene?.isObject3D||!light?.uniforms?.saltSun||typeof light.setTime!=='function')throw TypeError('Expected a scene root and Lighting');
  if(!Array.isArray(lights)||!Number.isInteger(startLight)||!lights[startLight])throw RangeError('Invalid light selection');
  if(!Number.isInteger(c.seed)||![c.base,c.depth,c.cover,wind.x,wind.z,glare].every(Number.isFinite)||
    c.depth<=0||c.cover<0||c.cover>1||glare<0)throw RangeError('Invalid cloud layer');
  const presets=lights.map(prepareLight),l=light.uniforms;
  const tile=cloudMap(256,c.seed),noise=volume&&c.cover>.001?turbulenceVolume(lean?32:48,c.seed+101):null;
  const uniforms={
    fSun:l.saltSun,fEnergy:l.saltEnergy,fSky:l.saltZenith,fHorizon:l.saltHorizon,fAir:l.saltAir,
    fDeck:u(new Vector4(c.base,c.depth,c.cover,0)),fFlow:u(new Vector2()),fHaze:u(1),
    fWeather:u(tile),fNoise:u(noise),fSide:u(new Vector3()),fUp:u(new Vector3()),fForward:u(new Vector3())
  };
  // Only the horizon mesh reads the ring; the shared header and its consumers stay unchanged.
  const ringUniforms={fRing:u(Array.from({length:16},()=>new Vector3())),fRingMix:u(0)};
  const ringState={source:null,mix:0,scale:1,stamp:null,version:-1};
  function copyRing(){
    const s=ringState.source,ring=s&&ringOf(s);
    if(!ring){ringUniforms.fRingMix.value=0;ringState.stamp=null;return}
    const version=typeof s.version==='number'?s.version:-1;
    if(ring===ringState.stamp&&version===ringState.version)return;
    ringState.stamp=ring;ringState.version=version;
    for(let k=0;k<16;k++)ringUniforms.fRing.value[k].set(ring[3*k],ring[3*k+1],ring[3*k+2]).multiplyScalar(ringState.scale);
    ringUniforms.fRingMix.value=ringState.mix
  }
  function setHorizon(source,{mix=1,scale=1}={}){
    if(source!==null&&(typeof source!=='object'||(source.length!==48&&!('horizon' in source))))
      throw TypeError('setHorizon expects a 48-number ring, an EnvLight, a SkyLUT or null');
    if(!(mix>=0&&mix<=1)||!(scale>=0&&Number.isFinite(scale)))throw RangeError('setHorizon: mix in [0,1], scale finite and nonnegative');
    ringState.source=source;ringState.mix=mix;ringState.scale=scale;ringState.stamp=null;ringState.version=-1;
    copyRing()
  }
  const sun=l.saltSun.value,flow=uniforms.fFlow.value;
  const disc={direction:sun,color:l.saltEnergy.value,angularRadius:.0084,minLuminance:1.55,intensity:1};
  const shade=u(1);
  const sky=skyMesh({...uniforms,...ringUniforms});
  scene.add(sky);
  if(horizonRing!==null)setHorizon(horizonRing);
  l.saltWind.value.set(wind.x,0,wind.z);l.saltCloud.value=c.cover;
  let index=startLight,exposure=presets[index].exposure,disposed=false,_lockedLight=false;
  const subject=new Vector3();
  function lighting(f){
    const p=presets[index];
    // A locked light leaves the sun to its owner (rig.setSunSide, rig.tune, a mood) as well.
    if(!_lockedLight){
      sun.lerp(p.sun,f).normalize();
      l.saltEnergy.value.lerp(p.energy,f);
      l.saltZenith.value.lerp(p.sky,f);
      l.saltHorizon.value.lerp(p.horizon,f);
      l.saltAir.value.lerp(p.air,f);
      l.saltGround.value.copy(l.saltHorizon.value).multiplyScalar(.22).lerp(l.saltZenith.value,.24);
    }
    uniforms.fHaze.value+=f*(p.haze-uniforms.fHaze.value);
    exposure+=f*(p.exposure-exposure)
  }
  lighting(1);
  return {
    active:c.cover>.001&&!!noise,shader,uniforms,header,defines:{CLOUD_STEPS:lean?14:22},
    seed:c.seed,mesh:sky,bytes:349524+(noise?.image.data.byteLength??0),
    filter:{uniforms,header:header+'vec3 tintAt(vec3 p){return vec3(cloudSun(p));}'},
    sources:[disc],subjectFilter:{uniforms:{fSubjectSun:shade},header:'uniform float fSubjectSun;vec3 tintAt(vec3 p){return vec3(fSubjectSun);}'},
    get index(){return index},get exposure(){return exposure},get shade(){return shade.value},
    get lockLight(){return _lockedLight},set lockLight(v){_lockedLight=!!v},
    /** The source and strength of the O-02 horizon ring, null without one. */
    get horizonRing(){return ringState.source?{source:ringState.source,mix:ringState.mix,scale:ringState.scale}:null},
    setHorizon,
    setLight(i,instant=false){
      if(!Number.isInteger(i)||!presets[i])throw RangeError('Bad light index');
      index=i;if(instant)lighting(1)
    },
    update(time,dt,camera,p){
      if(disposed)return;
      if(!Number.isFinite(time)||!Number.isFinite(dt)||dt<0)throw RangeError('Expected finite time and a nonnegative delta');
      camera.updateWorldMatrix(true,false);
      p??=subject.setFromMatrixPosition(camera.matrixWorld);
      lighting(1-Math.exp(-dt*2.7));
      if(ringState.source)copyRing();
      flow.set(time*(wind.x*1.6+.82),time*(wind.z*1.6-.61));
      light.setTime(time);
      const dy=c.base+.35*c.depth-p.y,project=Math.max(0,dy)/Math.max(.055,sun.y);
      const density=c.cover>0?coverage(tile,p.x+sun.x*project-flow.x,p.z+sun.z*project-flow.y):0;
      const obscured=smooth(.70,.89,density+c.cover*.49)*smooth(-.33,.23,dy/c.depth)*smooth(0,.21,c.cover);
      shade.value=clamp(1-.61*obscured);
      disc.intensity=glare*(1-.98*obscured);
      const m=camera.matrixWorld,a=camera.projectionMatrix.elements;
      uniforms.fSide.value.setFromMatrixColumn(m,0).multiplyScalar(1/a[0]);
      uniforms.fUp.value.setFromMatrixColumn(m,1).multiplyScalar(1/a[5]);
      uniforms.fForward.value.setFromMatrixColumn(m,2).negate()
        .addScaledVector(uniforms.fSide.value,a[8]).addScaledVector(uniforms.fUp.value,a[9])
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      sky.removeFromParent();sky.material.dispose();sky.geometry.dispose();
      tile.dispose();noise?.dispose();
      ringState.source=null;ringState.stamp=null
    }
  }
}
