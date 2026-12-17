import {Color,Mesh,PlaneGeometry,ShaderMaterial} from 'three';
import {releaseSlopeMap,slopeMap} from './slope-map.js';

// The sea texture stores E[slope] and E[|slope|^2] together (slope-map.js,
// profile 'open'). The mip chain retains subpixel slope variance at altitude.
// Shift highlights into a broad sun path instead of letting distant wavelets
// turn into flickering points. Equal seeds share one texture.

const vertexShader=`
uniform float seaLevel;
varying vec3 vSea;
void main(){
  vSea=vec3(position.x+cameraPosition.x,seaLevel,position.y+cameraPosition.z);
  gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*vec3(position.x,seaLevel-cameraPosition.y,position.y),1.);
}`;

const ocean=`
uniform vec3 fDeep,fShelf,fShore;
uniform float fWaves,fClock;
uniform sampler2D fSea;
varying vec3 vSea;
void main(){
  vec3 p=vSea;
  vec3 eye=cameraPosition-p;
  float dist=length(eye);
  vec3 V=eye/max(dist,.001);
  vec2 q=p.xz;
  #ifndef WATER_NO_RELIEF
  float bottom=landHeight(q)-p.y;
  float depth=max(.0,-bottom);
  #endif
  vec2 drift=fClock*vec2(.042,-.011);
  vec4 a=texture2D(fSea,q*.024-drift);
  vec4 b=texture2D(fSea,mat2(.041,.105,-.105,.041)*q+drift.yx*2.7);
  vec4 swell=texture2D(fSea,q*.0036-drift*.28);
  vec2 sa=2.*a.rg-1.,sb=2.*b.rg-1.,sc=2.*swell.rg-1.;
  // Transform gradients back from the rotated wave field. Weight each
  // unresolved variance by its squared amplitude relative to the first.
  float variance=max(.0,a.b-dot(sa,sa))+.758*max(.0,b.b-dot(sb,sb))+.324*max(.0,swell.b-dot(sc,sc));
  vec2 slope=fWaves*(.116*sa+.101*(mat2(.3637,-.9315,.9315,.3637)*sb)+.066*sc);
  vec3 N=normalize(vec3(slope.x,1.,slope.y));
  vec3 R=reflect(-V,N);
  float light=cloudSun(p);
  float shine=max(.0,R.y);
  vec2 cloud=fCloudUV(q+R.xz*max(0.,(fDeck.x-p.y)/max(.07,shine)));
  float veil=smoothstep(.72,.93,fCoverage(textureLod(fWeather,cloud,2.7).rgb)+fDeck.z*.49);
  vec3 reflectSky=mix(fHorizon,fSky,sqrt(shine));
  reflectSky=mix(reflectSky,fHorizon+.065*fEnergy,.42*veil);
  #ifndef WATER_LEAN
  // Local ridge occlusion in the reflection. The three broad footprints
  // are intentionally diffuse and do not imply a second terrain rendering.
  if(shine<.38&&dist<3900.){
    float rock=max(landHeight(q+R.xz*330.)-p.y-R.y*330.,landHeight(q+R.xz*980.)-p.y-R.y*980.);
    rock=max(rock,landHeight(q+R.xz*2400.)-p.y-R.y*2400.);
    reflectSky=mix(reflectSky,vec3(.066,.14,.16),.63*smoothstep(0.,80.,rock)*(1.-smoothstep(2050.,3900.,dist))*(1.-smoothstep(.29,.38,shine)));
  }
  #endif
  float nv=clamp(dot(N,V),0.,1.);
  float r=1.-nv;
  float fresnel=.022+.88*r*r*r*r*r;
  vec3 H=normalize(V+fSun);
  float nh=max(.0,dot(N,H));
  float sigma=.0005+(.0006+.020*variance)*fWaves*fWaves;
  float d=1.-nh*nh+nh*nh*sigma;
  float glare=.0027*sigma/(d*d*max(.1,nv));
  float streak=clamp(.78+.36*swell.a+.25*a.a,0.,1.4);
  float variation=texture2D(fWeather,q*.0004).g-.5;
  #ifdef WATER_NO_RELIEF
  vec3 water=fDeep;
  #else
  float shelf=exp2(-depth*.032);
  float sand=exp2(-depth*.217);
  vec3 water=mix(fDeep,fShelf,shelf);
  water=mix(water,fShore,sand*(.86+.25*variation));
  #endif
  water*=.56+.51*light+.19*variation;
  water+=fSky*.037*(.4+swell.a);
  vec3 color=mix(water,reflectSky,fresnel)+fEnergy*min(11.,glare*streak)*light;
  float white=0.;
  #ifndef WATER_NO_RELIEF
  // The derivatives must be evaluated before branching at the shoreline.
  vec2 dx=dFdx(q)*.0042,dy=dFdy(q)*.0042;
  float shoreAA=1.-smoothstep(1.,3.14159,fwidth(depth)*4.7);
  if(depth<3.8){
    float eddies=textureGrad(fWeather,q*.0042+drift*.019,dx,dy).g;
    float lap=.5+.4*shoreAA*sin(depth*4.7-fClock*1.52+swell.a*4.16+4.4*eddies);
    float backwash=smoothstep(.24,1.03,lap+.67*eddies+.26*b.a-.43*depth);
    white=backwash*(1.-smoothstep(.0,3.8,depth))*(.34+.48*eddies);
  }
  #endif
  float spray=smoothstep(.69,.97,a.a*.7+b.a*.3)*smoothstep(.72,1.97,fWaves)*.42;
  color=mix(color,fHorizon*.69+.084*fEnergy*light,.81*white+spray);
  gl_FragColor=vec4(cloudAir(p,color),1.);
}`;

// Provide an optional signed world elevation function in metres. No terrain
// texture, shoreline branch or ridge lookups are needed for open ocean.
export function createOpenWater(scene,weather,{lean=false,level=0,depth=null,
  deep=0x103245,shelf=0x226972,shore=0x7ab7aa,waves:strength=.84,seed=weather?.seed??917}={}){
  if(!scene?.isObject3D||!weather?.uniforms||typeof weather.header!=='string')throw TypeError('Expected scene root and cloud layer');
  if(!Number.isFinite(level)||!Number.isFinite(strength)||strength<0||!Number.isInteger(seed))throw RangeError('Invalid water options');
  if(depth&&(!depth.header?.includes('landHeight')||!depth.uniforms))throw TypeError('Expected a terrain elevation shader');
  const map=slopeMap({profile:'open',size:lean?128:256,seed:seed+41});
  const height=depth?.header??'';
  // Keep the near coast precise without an extra draw or a larger near
  // plane near close objects. The central 156 m cells grow toward the horizon.
  const geometry=new PlaneGeometry(160000,160000,16,16);
  const position=geometry.attributes.position.array;
  for(let i=0;i<position.length;i+=3){
    position[i]*=(position[i]/80000)**2;
    position[i+1]*=(position[i+1]/80000)**2
  }
  const material=new ShaderMaterial({
    name:'Open water',defines:!depth?{WATER_LEAN:1,WATER_NO_RELIEF:1}:lean?{WATER_LEAN:1}:{},
    uniforms:{...weather.uniforms,...depth?.uniforms,seaLevel:{value:level},
      fSea:{value:map},fClock:{value:0},fDeep:{value:new Color(deep)},
      fShelf:{value:new Color(shelf)},fShore:{value:new Color(shore)},fWaves:{value:strength}},
    vertexShader,fragmentShader:weather.header+height+ocean
  });
  // PlaneGeometry is XY with +Z front. Reversing its index winding faces
  // the sky when the shader places the grid on XZ.
  const indices=geometry.index.array;
  for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  const mesh=new Mesh(geometry,material);
  mesh.name='Open water';mesh.frustumCulled=false;mesh.renderOrder=4000;
  scene.add(mesh);
  let disposed=false;
  return {
    mesh,bytes:(lean?87380:349524)+indices.byteLength+Object.values(geometry.attributes).reduce((sum,a)=>sum+a.array.byteLength,0),
    update(time){material.uniforms.fClock.value=time},
    dispose(){if(disposed)return;disposed=true;mesh.removeFromParent();geometry.dispose();material.dispose();releaseSlopeMap(map)}
  }
}
