import {
  InstancedBufferGeometry,InstancedBufferAttribute,Float32BufferAttribute,Mesh,ShaderMaterial,
  DoubleSide,Vector3,Vector2,Vector4,Sphere,Color
} from 'three';
import {random,clamp,smooth} from './math.js';
import {hookMaterial} from './material-hooks.js';
import {weatherShared} from './surface-detail.js';
const u=value=>({value});

// Based on Three.js r187 webgpu_compute_particles_rain (MIT). WebGL2 adaptation:
// one 8-byte seed instead of position/velocity/time storage buffers, analytic time,
// and both surface rings and splash billboards share the original drop's contact.
// Vesper Street's particleLight, adapted under MIT (see NOTICE.txt).
// Reuse Salt's existing finite light + spot slots. Evaluate at the drop
// centre, once per vertex, with no extra targets or fragment light loops.
function litVertex(lights,field,depth,soil){
  let terms='';
  if(lights)terms+=`
#define WET_LIGHTS ${lights.positions.length}
uniform vec4 saltEmitterPos[WET_LIGHTS],saltEmitterColor[WET_LIGHTS];
${lights.cones?'uniform vec4 saltEmitterCone[WET_LIGHTS];':''}
varying vec3 rainGlow;
vec3 particleLight(vec3 p){
  vec3 acc=vec3(0.);
  for(int i=0;i<WET_LIGHTS;i++){
    vec4 lamp=saltEmitterPos[i];
    vec3 d=p-lamp.xyz;
    float d2=dot(d,d),gate=max(0.,1.-d2*lamp.w);
    float flux=gate*gate/(1.+.35*d2);
    ${lights.cones?'flux*=smoothstep(0.,1.,dot(saltEmitterCone[i],vec4(d*inversesqrt(max(d2,1.e-6)),1.)));':''}
    acc+=saltEmitterColor[i].rgb*flux;
  }
  return acc;
}
`;
  if(field)terms+='uniform sampler2D saltRainField;\n';
  if(depth)terms+='uniform float saltWaterRange;\n';
  if(soil)terms+='uniform float soilSplash;\n';
  return terms+vertex.replace('/* WEATHER */',field?'vec2 sky=textureLod(saltRainField,seed.xy,0.).rg;':'')
     .replace('/* AMOUNT */',field?'* sky.x':'')
     .replace('/* HIT */',depth?`
  float code=floor(seed.z*65535.+.5);
  float exposed=1.-step(32768.,code);
  // Decode before interpolation, on the same diagonal as RunoffLayer.
  ivec2 cells=textureSize(saltRainField,0);
  vec2 q=clamp(seed.xy*vec2(cells)-.5,vec2(0.),vec2(cells-1));
  ivec2 lo=max(ivec2(0),min(ivec2(q),cells-2)),hi=min(lo+1,cells-1);
  vec2 f=q-vec2(lo);
  float d=1.-f.x-f.y;
  vec3 H=vec3(texelFetch(saltRainField,d>=0.?lo:hi,0).g,
    texelFetch(saltRainField,ivec2(hi.x,lo.y),0).g,texelFetch(saltRainField,ivec2(lo.x,hi.y),0).g);
  float waterDepth=dot(H*H,vec3(abs(d),d>=0.?f:1.-f.yx))*saltWaterRange*exposed;
  if(ring&&waterDepth<.0015)return;
  hit.y=rainInfo.x+mod(code,32768.)*(rainInfo.y/32767.)+waterDepth;
  `:'')
     .replace('/* SCALE */',soil?'float contactScale=seed.z>0.?soilSplash:1.; if(splash)alpha*=contactScale;':'const float contactScale=1.;')
     .replace('/* LIGHT */',lights?'rainGlow=particleLight(contact);':'')
}
const vertex=`
attribute vec4 seed;
uniform vec4 rainRect,rainInfo;
uniform vec3 rainPhase;
uniform vec2 rainTilt;
uniform float rainFreeze;
varying vec2 vUV;
varying vec3 vLife;
void main(){
  gl_Position=vec4(2.,2.,2.,1.);
  bool ring=gl_VertexID>=4;
  float life=fract(rainPhase.x-float(gl_InstanceID)*rainPhase.z);
  bool splash=life<.175;
  if(ring&&!splash)return;
  /* WEATHER */
  float strength=smoothstep(seed.w*.93,seed.w*.93+.07,rainPhase.y /* AMOUNT */);
  if(strength<.001)return;
  vec3 hit=vec3(rainRect.xy+seed.xy*rainRect.zw,rainInfo.x+seed.z*rainInfo.y).xzy;
  /* HIT */
  float depth=length(hit.xz-cameraPosition.xz);
  if(ring&&depth>=10.)return;
  float rnd=fract(seed.w*23.827+seed.x*11.782);
  float age=life/.175;
  vUV=position.xy;
  float alpha=strength*(.55+.45*rnd);
  /* SCALE */
  vec4 p;vec3 contact=hit;
  if(ring){
    float size=.069+rnd*.081;
    hit.xz+=position.xy*(size*contactScale);
    hit.y+=.003;
    p=viewMatrix*vec4(hit,1.);
    vLife=vec3(2.,age,alpha*(1.-smoothstep(3.,10.,depth)));
  }else if(splash){
    if(age>.65||depth>9.)return;
    p=viewMatrix*vec4(hit,1.);
    p.x+=position.x*contactScale*.083*(.35+age)*(.78+.36*rnd);
    p.y+=(position.y+1.)*contactScale*.024*(.42+.58*rnd);
    vLife=vec3(1.,age,alpha*(1.-smoothstep(3.,9.,depth)));
  }else{
    vec3 incline=vec3(rainTilt.x,1.,rainTilt.y);
    float h=(1.-life)*(rainInfo.y/.825);
    vec3 pos=hit+incline*h;
    contact=pos;
    p=viewMatrix*vec4(pos,1.);
    if(p.z>-.25)return;
    vec3 dir=mat3(viewMatrix)*incline;
    vec2 side=vec2(dir.y*p.z-dir.z*p.y,dir.z*p.x-dir.x*p.z);
    float length2=dot(side,side);
    side=length2>1.e-8?side*inversesqrt(length2):vec2(1.,0.);
    float pixel=(-2.*p.z)/(projectionMatrix[1][1]*rainInfo.z);
    float r=.0026+.0032*rnd;
    // TAA-resilient streak floor (>=1.65px) prevents temporal anti-aliasing from averaging thin fast rain into invisibility!
    float w=max(r,1.65*pixel);
    float taaBoost=max(.42,min(1.,(r*2.4)/w));
    p.xy+=side*position.x*w;
    // A streak is one drop smeared over the exposure, so its length follows the
    // speed. Freezing time collapses the trail into a bead of the same width:
    // a camera-facing square around the drop centre whose second axis is the
    // projected fall direction (side turned by -90 degrees). The axes keep their
    // handedness, so the quad never folds while the trail shortens.
    vec3 trail=dir*(position.y+1.)*rainInfo.w*(.85+.75*rnd);
    p.xyz+=rainFreeze>0.?mix(trail,vec3(vec2(side.y,-side.x)*position.y*w,0.),rainFreeze):trail;
    vLife=vec3(0.,age,alpha*taaBoost*smoothstep(.35,1.3,-p.z)*smoothstep(.175,.22,life));
  }
  /* LIGHT */
  gl_Position=projectionMatrix*p;
}
`;
const fragment=`
varying vec2 vUV;
varying vec3 vLife;
uniform vec3 rainTint;
uniform float rainFreeze;
void main(){
  float t=vLife.y,alpha=vLife.z,lift=1.;
  if(vLife.x<.5){
    float strip=1.-abs(vUV.x);
    float streak=strip*(.42+.58*strip)*(.68-.32*vUV.y)*(1.-smoothstep(.76,1.,abs(vUV.y)));
    if(rainFreeze>0.){
      // A suspended drop is a small ball lens: a nearly clear body, a Fresnel
      // rim, a broad specular highlight towards the sky (+y points back up the
      // fall direction) and the bright caustic that the sphere focuses on its
      // opposite, lower rim. Both highlights exceed 1 for HDR bloom.
      float d=length(vUV);
      float disc=1.-smoothstep(.8,1.,d);
      float rim=smoothstep(.5,.92,d)*disc;
      float spec=1.-smoothstep(0.,.44,length(vUV-vec2(-.24,.36)));
      spec*=spec*disc;
      float glint=rim*smoothstep(.25,.9,-vUV.y/max(d,.001))*(1.-smoothstep(0.,.55,abs(vUV.x-.16)));
      float lens=disc*(.14+.4*rim)+.6*spec+.85*glint;
      alpha*=mix(streak,lens,rainFreeze);
      lift=mix(1.,.8+.35*rim+1.1*spec+1.8*glint,rainFreeze);
    }else alpha*=streak;
  }else if(vLife.x<1.5){
    vec2 p=vec2(vUV.x,vUV.y*.5+.5);
    float d=abs(p.x)-(.20+.42*t+p.y*.47);
    float y=p.y-3.85*t*(.65-t);
    float crown=(1.-smoothstep(.015,.115,abs(d)))*(1.-smoothstep(.0,.27,abs(y)));
    float mist=(1.-smoothstep(.08,.84,length(vec2(p.x,p.y-.18))))*.25;
    alpha*=(crown+mist)*.39*(1.-smoothstep(.2,.65,t));
  }else{
    // Narrow band following the same expanding front as the original rippleEffect().
    float d=length(vUV);
    float a=max(.025,.66*fwidth(d));
    float front=1.-smoothstep(.012,.012+a,abs(d-.11-.81*t));
    float inner=1.-smoothstep(.012,.012+a,abs(d+.08-.81*t));
    alpha*=min(1.,.11/a)*(.176*front+.062*inner)*(1.-t);
  }
  gl_FragColor=vec4(rainTint,clamp(alpha,0.,.9));
  gl_FragColor.rgb*=lift;
  #include <colorspace_fragment>
}
`;
// For a stationary area the optional ground callback runs only at creation or rebind.
// (x,z) is the contact at floor, before the trajectory is traced upward to a roof.
export class Rain{
  constructor({count=6500,min=[-8,-6],max=[8,10],bottom=0,height=7,period=1,tilt=[-.095,.035],
    seed=414,color=0xdcedff,halfLength=.085,ground=null,lights=null,field=null,depthScale=0,onTerrain=null,soilSplash=1,freeze=0}={}){
    const w=max[0]-min[0],h=max[1]-min[1];
    if(!(Number.isInteger(count)&&count>=1&&count<=1000000&&height>0&&period>0&&w>0&&h>0&&halfLength>0))throw RangeError('Bad rain volume');
    if(!Number.isFinite(soilSplash)||soilSplash<0||soilSplash>1)throw RangeError('Bad soil splash multiplier');
    if(!Number.isFinite(depthScale)||depthScale<0||depthScale>0&&!field||onTerrain&&typeof onTerrain!=='function')
      throw RangeError('Bad rain depth settings');
    this.depthScale=depthScale;this.onTerrain=onTerrain;
    const g=new InstancedBufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0,-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
    g.setIndex([0,1,2,2,3,0,4,5,6,6,7,4]);g.instanceCount=count;
    const a=this.seeds=new Uint16Array(count*4);this.seed=seed;
    g.setAttribute('seed',new InstancedBufferAttribute(a,4,true));
    this.rect=new Vector4(min[0],min[1],w,h);this.bottom=bottom;this.height=height;this.period=period;
    this.count=count;this.phase=0;this.tint=new Color(color);this.tilt=new Vector2(...tilt);this.impacts=0;
    this.uniforms={rainInfo:u(new Vector4(bottom,height,1080,halfLength)),rainTint:u(this.tint),rainRect:u(this.rect),
      rainPhase:u(new Vector3(0,0,1/count)),rainTilt:u(this.tilt),rainFreeze:u(0)};
    this.freeze=freeze;
    if(lights)Object.assign(this.uniforms,lights.uniforms);
    if(field)this.uniforms.saltRainField=u(field);
    if(soilSplash!==1)this.uniforms.soilSplash=u(soilSplash);
    if(depthScale)this.uniforms.saltWaterRange=u(depthScale);
    this.field=field;
    const glow=lights?'varying vec3 rainGlow;\n'+fragment.replace('vec4(rainTint,','vec4(rainTint+rainGlow*.25,'):fragment;
    const material=new ShaderMaterial({name:'Salt rain and impacts',vertexShader:litVertex(lights,field,depthScale,soilSplash!==1),fragmentShader:glow,
      uniforms:this.uniforms,side:DoubleSide,forceSinglePass:true,transparent:true,depthWrite:false,toneMapped:false});
    this.mesh=new Mesh(g,material);this.mesh.name='Rain';this.mesh.renderOrder=9100;this.mesh.visible=false;
    this.mesh.userData.noBake=true;this.bind(ground)
  }
  // Time freeze in [0,1]. Shapes streaks into suspended lens beads and slows the
  // fall by the same factor, so 1 holds every drop, splash and ring in place
  // even while the clock runs. dt=0 already pauses deterministically.
  get freeze(){return this.uniforms.rainFreeze.value}
  set freeze(v){
    if(typeof v!=='number'||!Number.isFinite(v))throw RangeError('Bad rain freeze');
    this.uniforms.rainFreeze.value=clamp(v)
  }
  bind(ground){
    const {seeds:a,rect:r,bottom,height,tilt}=this,rnd=random(this.seed);
    for(let i=0;i<a.length;i+=4){
      a[i]=rnd()*65536;a[i+1]=rnd()*65536;a[i+3]=rnd()*65536;
      const x=r.x+r.z*a[i]/65535,z=r.y+r.w*a[i+1]/65535;
      const y=ground?clamp(ground(x,z,tilt.x,tilt.y),bottom,bottom+height):bottom;
      // Optional depth uses a separate shelter bit in the existing normalised
      // seed. 15 bits resolve 0.18 mm at 6 m, with zero recurring CPU traffic.
      const shelter=this.depthScale&&this.onTerrain&&!this.onTerrain(x,z,y);
      a[i+2]=Math.round((this.depthScale?32767:65535)*clamp((y-bottom)/height))+(shelter?32768:0);
      a[i]=Math.round(65535*clamp((x-r.x+tilt.x*(y-bottom))/r.z));
      a[i+1]=Math.round(65535*clamp((z-r.y+tilt.y*(y-bottom))/r.w))
    }
    const g=this.mesh.geometry;g.getAttribute('seed').needsUpdate=true;
    g.boundingSphere=new Sphere(new Vector3(r.x+r.z*.5,bottom+height,r.y+r.w*.5),
      Math.hypot(r.z*.5+height*Math.abs(tilt.x),height,r.w*.5+height*Math.abs(tilt.y))+1);
    return this
  }
  // Emit only impacts that actually crossed the floor this tick, in chronological
  // order. No full particle scan in JS and no per-frame instance uploads.
  update(dt,intensity,waves=null,pixels=1080,levelAt=null){
    intensity=clamp(intensity);
    this.mesh.visible=intensity>0;
    if(!this.mesh.visible||!Number.isFinite(dt)||dt<0)return 0;
    const from=this.phase,to=from+dt*(1-this.uniforms.rainFreeze.value)/this.period,n=this.count;
    this.phase=to%1;
    this.uniforms.rainInfo.value.z=Math.max(1,pixels);this.uniforms.rainPhase.value.set(this.phase,intensity,1/n);
    let landed=0;
    if(waves){
      const a=this.seeds,r=this.rect,end=Math.floor(to*n+1e-8),start=Math.max(Math.floor(from*n+1e-8)+1,end-Math.ceil(n*.15)+1);
      for(let j=start;j<=end;j++){
        const i=(j%n)*4;if(a[i+2])continue;
        const x=r.x+r.z*a[i]/65535,z=r.y+r.w*a[i+1]/65535;
        const weight=a[i+3]/65535*.93,power=smooth(weight,weight+.07,levelAt?intensity*clamp(levelAt(x,z)):intensity);
        if(power===0)continue;
        if(waves.impact(x,z,waves.cell*1.35,-(.00125+.0016*weight)*power))landed++
      }
    }
    this.impacts+=landed;return landed
  }
  dispose(){this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()}
}

// ---------------------------------------------------------------------------------------------------------------------
// Rain film graft (Salt 2.0 Stage 3B) for MeshStandardMaterial and MeshPhysicalMaterial: porosity darkening after the
// porosity idea in Lagarde's water notes (2013), puddles whose roughness drops toward 0.06, animated rain rings on
// faces with world normal y above 0.6 and runoff streaks on faces with |y| below 0.5. Procedural (integer hash and value
// noise from surface-detail.js WEATHER_GLSL): 0 texture units, 2 uniform vectors. It sits in the surfaceDetail slot of
// the canonical hook order; see the weather notes in surface-detail.js for where its code runs.

/** Hook id of the rain film graft (surfaceDetail family). */
export const RAIN_FILM_ID='salt-detail-rainfilm-v1';

/**
 * GLSL of the rain film (fragment, after common, needs WEATHER_GLSL first): uniforms saltRainFilmA (wetness, puddles,
 * rings, streaks) and saltRainFilmB (porosity, time in seconds, puddle noise scale per metre, puddle roughness), the
 * gates and the ring and streak patterns.
 */
export const RAIN_FILM_GLSL=/* glsl */`
uniform vec4 saltRainFilmA;
uniform vec4 saltRainFilmB;
float saltRainPuddle( float up, float field, float amount ) {
  return smoothstep( 0.9, 0.98, up ) * smoothstep( 1.0 - amount * 1.08, 1.06 - amount * 1.08, field ) * saturate( amount * 8.0 );
}
float saltRainRingGate( float up ) { return smoothstep( 0.6, 0.75, up ); }
float saltRainStreakGate( float up ) { return 1.0 - smoothstep( 0.3, 0.5, abs( up ) ); }
// One expanding ring per cell, kept inside its cell. Slope of the water height in cell units.
vec2 saltRainRings( vec2 p, float time ) {
  vec4 r = saltWeatherRandom( p );
  float t = fract( time * ( 0.55 + 0.5 * r.w ) + r.x * 7.0 );
  vec2 d = fract( p ) - 0.5 - ( r.xy - 0.5 ) * 0.24;
  float dist = length( d );
  float x = ( dist - t * 0.3 ) * 30.0;
  float slope = ( 1.0 - t ) * ( 1.0 - t ) * exp( - x * x * 0.5 ) * cos( x * 2.2 ) * 0.9;
  return dist > 1e-4 ? d / dist * slope : vec2( 0.0 );
}
// Runoff: thin columns along the wall whose bright heads run down with time.
float saltRainStreaks( vec3 p, vec3 n, float time, float amount ) {
  vec2 t = vec2( - n.z, n.x );
  t *= inversesqrt( max( dot( t, t ), 1e-6 ) );
  float u = dot( p.xz, t ) * 18.0;
  vec4 r = saltWeatherRandom( vec2( floor( u ), 3.7 ) );
  if ( r.z > amount ) return 0.0;
  float x = abs( fract( u ) - 0.5 );
  float width = 1.0 - smoothstep( 0.08, 0.12 + 0.2 * r.x, x );
  float phase = fract( p.y * ( 0.6 + r.y ) + time * ( 0.35 + 0.5 * r.w ) + r.x * 7.0 );
  return width * smoothstep( 0.0, 0.06, phase ) * ( 1.0 - smoothstep( 0.3, 1.0, phase ) );
}
`;

const RAIN_FILM_MAIN=/* glsl */`if ( max( max( saltRainFilmA.x, saltRainFilmA.y ), max( saltRainFilmA.z, saltRainFilmA.w ) ) > 0.0 ) {
  vec3 saltRfN = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
  vec3 saltRfP = vSaltWeatherPos;
  float saltRfPorous = saltRainFilmB.x * ( 1.0 - metalnessFactor );
  float saltRfPool = saltRainFilmA.y > 0.0 ? saltRainPuddle( saltRfN.y, saltWeatherField( saltRfP.xz * saltRainFilmB.z ), saltRainFilmA.y ) : 0.0;
  float saltRfWater = max( saltRainFilmA.x, saltRfPool );
  #ifndef SALT_PREPASS_PBR
  // Porosity darkening: porous, rough dielectrics darken most; a pool darkens a little more.
  diffuseColor.rgb *= 1.0 - saltRfWater * saltRfPorous * ( 0.25 + 0.3 * saturate( roughnessFactor ) );
  diffuseColor.rgb *= 1.0 - saltRfPool * 0.2 * saltRfPorous;
  #endif
  roughnessFactor = mix( roughnessFactor, 0.18, saltRainFilmA.x * 0.8 );
  roughnessFactor = mix( roughnessFactor, saltRainFilmB.w, saltRfPool );
  metalnessFactor = mix( metalnessFactor, 0.0, saltRfPool );
  // Rain rings on up-facing water (world normal y above 0.6).
  float saltRfRing = saltRainRingGate( saltRfN.y ) * saltRainFilmA.z * saltRfWater;
  vec2 saltRfSlope = vec2( 0.0 );
  if ( saltRfRing > 0.0 ) {
    saltRfSlope = ( saltRainRings( saltRfP.xz * 3.0, saltRainFilmB.y )
      + saltRainRings( saltRfP.xz * 4.1 + 7.3, saltRainFilmB.y * 1.13 + 0.5 ) ) * saltRfRing;
  }
  if ( saltRfPool > 0.0 ) {
    vec3 saltRfWaterN = normalize( ( viewMatrix * vec4( normalize( vec3( - saltRfSlope.x, 1.0, - saltRfSlope.y ) ), 0.0 ) ).xyz );
    normal = normalize( mix( normal, saltRfWaterN, saltRfPool ) );
  }
  if ( saltRfRing > 0.0 && saltRfPool < 1.0 ) {
    normal = normalize( normal + ( viewMatrix * vec4( - saltRfSlope.x, 0.0, - saltRfSlope.y, 0.0 ) ).xyz * ( 0.5 * ( 1.0 - saltRfPool ) ) );
  }
  // Runoff streaks on walls (|world normal y| below 0.5).
  float saltRfGate = saltRainStreakGate( saltRfN.y ) * saltRainFilmA.w;
  if ( saltRfGate > 0.0 ) {
    float saltRfStreak = saltRainStreaks( saltRfP, saltRfN, saltRainFilmB.y, saltRainFilmA.w ) * saltRfGate;
    #ifndef SALT_PREPASS_PBR
    diffuseColor.rgb *= 1.0 - saltRfStreak * 0.25 * saltRfPorous;
    #endif
    roughnessFactor = mix( roughnessFactor, 0.08, saltRfStreak );
  }
  roughnessFactor = clamp( roughnessFactor, 0.0, 1.0 );
}`;

const smooth01=(a,b,x)=>{const t=Math.min(Math.max((x-a)/(b-a),0),1);return t*t*(3-2*t)};
const unit01=v=>Math.min(Math.max(Number(v)||0,0),1);
/**
 * CPU mirror of the rain film's per-pixel factors. up is the world normal's y, field the puddle value noise in [0, 1],
 * albedo a scalar albedo. Returns pool, water, the resulting albedo, roughness and metalness (before streaks) and the
 * ring and streak weights (gate times amount; rings also times water).
 */
export function rainFilmSurface({wetness=0,puddles=0,rings=0,streaks=0,porosity=1,puddleRoughness=.06}={},{up=1,field=.5,albedo=1,roughness=1,metalness=0}={}){
  const porous=porosity*(1-metalness);
  const pool=smooth01(.9,.98,up)*smooth01(1-puddles*1.08,1.06-puddles*1.08,field)*Math.min(Math.max(puddles*8,0),1);
  const water=Math.max(wetness,pool);
  let a=albedo*(1-water*porous*(.25+.3*unit01(roughness)));a*=1-pool*.2*porous;
  let r=roughness+(.18-roughness)*wetness*.8;r=r+(puddleRoughness-r)*pool;
  return {pool,water,albedo:a,roughness:Math.min(Math.max(r,0),1),metalness:metalness*(1-pool),
    ring:smooth01(.6,.75,up)*rings*water,streak:(1-smooth01(.3,.5,Math.abs(up)))*streaks}
}

const FILM_HANDLES=new WeakMap();
const FILM_OPTIONS=new Set(['wetness','puddles','rings','streaks','porosity','time','scale','puddleRoughness']);
const FILM_WRAP=3600;

/**
 * Rain film on a MeshStandardMaterial or MeshPhysicalMaterial. Amounts 0..1: wetness (film on every face), puddles
 * (share of flat up-facing ground), rings, streaks, porosity (how much a porous dielectric darkens). scale is puddle
 * noise per metre (default 0.35), puddleRoughness the roughness in a pool (default 0.06), time seconds.
 * 0 texture units. update(time) takes the absolute time in seconds. Calling it again on the same material replaces the
 * earlier film. Throws on unknown options.
 */
export function applyRainFilm(material,options={}){
  if(!material?.isMeshStandardMaterial)throw TypeError('applyRainFilm expects a MeshStandardMaterial or MeshPhysicalMaterial');
  options??={};
  for(const key of Object.keys(options))if(!FILM_OPTIONS.has(key))throw TypeError(`applyRainFilm: unknown option "${key}"`);
  FILM_HANDLES.get(material)?.dispose();
  const u={saltRainFilmA:{value:new Vector4(.6,.3,.5,.5)},saltRainFilmB:{value:new Vector4(1,0,.35,.06)}};
  let disposed=false;
  const hook=hookMaterial(material,RAIN_FILM_ID,patch=>{
    weatherShared(patch.uniforms(u))
      .fragment('lights_physical_pars_fragment',RAIN_FILM_GLSL)
      .fragment('clearcoat_normal_fragment_begin',RAIN_FILM_MAIN,'before')
  });
  const handle={
    material,id:RAIN_FILM_ID,uniforms:u,
    get active(){return !disposed&&hook.active},
    /** Change any amount, porosity, scale, puddleRoughness or time live. */
    set(values={}){
      const a=u.saltRainFilmA.value,b=u.saltRainFilmB.value;
      if(values.wetness!==undefined)a.x=unit01(values.wetness);
      if(values.puddles!==undefined)a.y=unit01(values.puddles);
      if(values.rings!==undefined)a.z=unit01(values.rings);
      if(values.streaks!==undefined)a.w=unit01(values.streaks);
      if(values.porosity!==undefined)b.x=unit01(values.porosity);
      if(values.time!==undefined)handle.update(values.time);
      if(values.scale!==undefined)b.z=Math.max(Number(values.scale)||0,1e-4);
      if(values.puddleRoughness!==undefined)b.w=unit01(values.puddleRoughness);
      return handle
    },
    /** Set the ring and streak clock to the absolute time in seconds (wrapped every hour). */
    update(time){const t=Number(time)||0;u.saltRainFilmB.value.y=t>=0?t%FILM_WRAP:FILM_WRAP+t%FILM_WRAP;return handle},
    dispose(){
      if(disposed)return;
      disposed=true;
      if(FILM_HANDLES.get(material)===handle)FILM_HANDLES.delete(material);
      hook.remove()
    }
  };
  handle.set(options);
  FILM_HANDLES.set(material,handle);
  return handle
}
