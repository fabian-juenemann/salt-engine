import {Color,DoubleSide,ShaderMaterial} from 'three';
import {canopyVertexGLSL,canopyFragmentGLSL} from '../engine/sprite-grove.js';
import {depthHeader} from './flight-land-height.js';

const U=value=>({value});
const irradiance=`
vec3 landFill(float y){
  return (.073+.46*fSky+.285*fHorizon)*(.68+.32*y);
}
vec3 landSun(vec3 n,float shade){
  return .34*fEnergy*max(0.,dot(n,fSun))*shade;
}`;

// Evaluate terrain horizons and cloud transmittance on the sparse fixed mesh.
// The coastal water shader reuses the same height data with the same UV warp.
const surfaceVertex=`
varying vec3 vP;
varying float vSun;
float behind(float s){
  float rise=landHeight(position.xz+s*fSun.xz)-position.y-s*fSun.y;
  return smoothstep(-.032*s,.071*s,rise);
}
void main(){
  vP=position;
  float shadow=max(behind(380.),behind(1480.));
#ifndef LAND_SMALL
  shadow=max(shadow,max(behind(112.),behind(3100.)));
#endif
  vSun=(1.-.84*shadow)*cloudSun(position);
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;
const surfaceFragment=`
varying vec3 vP;
varying float vSun;
uniform sampler2D lMoor,lCliff,lSand,lMeadow,lCover;
uniform vec3 lMoorTint,lCliffTint,lSandTint,lSnowTint,lMeadowTint,lConifer;
uniform float lSnowLine,lTreeLine,lInvSize;
float lIntensity(vec3 c){return dot(c,vec3(.30,.58,.12));}
void main(){
  vec3 p=vP;
  vec2 q=p.xz;
  vec2 slope=(texture2D(lRelief,landUV(q)).ba*255.-128.)*(1./127.);
  vec3 n=vec3(slope.x,sqrt(max(.002,1.-dot(slope,slope))),slope.y);
  float steep=1.-n.y;
  float dist=length(cameraPosition-p);
  vec2 uv=q*lInvSize+.5;
  vec4 field=texture2D(lCover,uv);
  // Prebaked plot mask, soft sunward footprint and tree contact in one map.
  vec2 line=fSun.xz*lInvSize/max(.26,fSun.y);
  float occlusion=texture2D(lCover,uv+3.1*line,.65).a;
#ifndef LAND_SMALL
  occlusion=max(occlusion,texture2D(lCover,uv+7.5*line,1.3).a*.74);
#endif
  float contact=1.-.55*field.b;
  float sunlight=(1.-.71*occlusion)*vSun;
  vec2 large=mat2(.00174,.00087,-.00087,.00174)*q;
  vec3 mottled=texture2D(lMoor,large+vec2(.31,.09)).rgb;
  float seam=clamp(4.85*lIntensity(mottled),.04,1.);
  vec2 local=mat2(.0105,-.006,.006,.0105)*q+p.y*vec2(.007,-.009);
  vec3 turf=texture2D(lMoor,local).rgb;
  // A pair of oblique projections follows steep cliff faces without
  // stretching a flat aerial photograph down the sides of the fjord.
  vec3 rock=texture2D(lCliff,vec2(p.x-.41*p.z,p.y+.13*p.z)*.021).rgb;
#ifndef LAND_SMALL
  vec3 fall=texture2D(lCliff,vec2(p.z+.54*p.x,p.y-.18*p.x)*.034).rgb;
  rock=mix(rock,fall,smoothstep(.04,.77,abs(n.x)));
#endif
  vec3 grass=texture2D(lMeadow,q*.089).rgb;
  vec3 sand=texture2D(lSand,q*.049).rgb;
  float fibers=clamp(3.2*lIntensity(grass),.015,1.3);
  float grit=clamp(5.4*lIntensity(rock),.01,1.5);
  float rift=clamp(4.9*lIntensity(turf),.02,1.32);
  float relief=seam-.43+.69*(rift-.45);
  float tree=1.-smoothstep(lTreeLine*.36,lTreeLine+1.,p.y+42.*relief);
  float bare=smoothstep(.015,.21,steep+.095*relief+.075*(1.-tree));
  float coastNoise=clamp(lIntensity(sand)*2.1,0.,1.);
  float beach=1.-smoothstep(.85,5.6,p.y+relief*2.7+steep*36.);
  float cap=smoothstep(-195.,72.,p.y-lSnowLine+225.*relief-275.*steep+140.*n.z);
  float strata=sin(p.y*.078+dot(p.xz,vec2(.014,.007))+1.8*relief);
  float sunward=dot(n.xz,vec2(fSun.z,-fSun.x));
  vec3 stone=lCliffTint*(.42+1.46*grit+.63*seam)*(.92+.18*strata);
  vec3 hill=lMoorTint*(.38+1.25*rift+.63*seam);
  vec3 meadow=lMeadowTint*(.59+fibers*.94+.43*seam);
  vec3 pale=lSandTint*(.57+.72*coastNoise);
  float valley=tree*(1.-smoothstep(20.,175.,p.y));
  vec3 ground=mix(hill,meadow,valley);
  float woods=tree*smoothstep(.21,.72,seam+.21*rift)*smoothstep(16.,65.,p.y);
  ground=mix(ground,lConifer*(.91+rift),woods*.82);
  ground=mix(ground,stone,bare);
  ground=mix(ground,pale,beach);
  ground=mix(ground,lSnowTint*(.83+.28*grit),cap);
  // Tilled strips, seams and gravel lanes remain anchored on the slopes.
  float farm=smoothstep(.02,.13,field.r)*(1.-beach);
  float rows=.5+.5*cos(dot(q,vec2(.94,.37)));
  rows=mix(rows,.5,max(smoothstep(220.,780.,dist),smoothstep(1.2,3.14,fwidth(dot(q,vec2(.94,.37))))));
  vec3 crop=mix(meadow*vec3(.62,.85,.77),hill*vec3(1.43,1.18,.81),field.r);
  ground=mix(ground,crop*(.85+.22*rows),farm);
  float road=smoothstep(.19,.68,field.g);
  ground=mix(ground,vec3(.17,.148,.115)*(.69+.72*coastNoise),road);
  float wet=1.-smoothstep(.0,1.37,p.y+.34*coastNoise);
  ground*=mix(1.,.51,wet);
  // Small roughness variations show in the grazing light of the coast.
  vec3 light=landFill(n.y)*(1.12+.59*sunward+.38*relief)+landSun(n,sunlight);
  light+=vec3(.27,.25,.24)*smoothstep(80.,560.,p.y)*max(0.,dot(n,normalize(vec3(.58,.68,-.46))));
  vec3 spec=vec3(0.);
  if(wet>.01){
    vec3 halfVector=normalize(fSun+normalize(cameraPosition-p));
    spec=.26*fEnergy*sunlight*wet*pow(max(0.,dot(n,halfVector)),29.);
  }
  float wash=1.-smoothstep(-.02,.58,p.y+.13*(coastNoise-.5));
  vec3 radiance=mix(ground*contact*light+spec,vec3(.21,.57,.53)*(.65+.31*vSun)+.13*fHorizon,.72*wash);
  gl_FragColor=vec4(cloudAir(p,radiance),1.);
}`;

export function landscapeMaterial(land,weather,depth,maps,cover,lean){
  const c=land.colors;
  return new ShaderMaterial({
    name:'Nordflug photographic slopes',defines:lean?{LAND_SMALL:1}:{},
    uniforms:{...weather.uniforms,...depth.uniforms,lCover:U(cover.map),lInvSize:U(1/cover.size),
      lMoor:U(maps.moor),lMeadow:U(maps.meadow),lCliff:U(maps.cliff),lSand:U(maps.sand),
      lMoorTint:U(new Color(c.moor)),lMeadowTint:U(new Color(c.meadow)),lCliffTint:U(new Color(c.cliff)),
      lSnowTint:U(new Color(c.snow)),lSandTint:U(new Color(c.sand)),lConifer:U(new Color(c.evergreen)),
      lSnowLine:U(land.snowLine),lTreeLine:U(land.treeLine)},
    vertexShader:weather.header+depthHeader+surfaceVertex,
    fragmentShader:weather.header+depthHeader+irradiance+surfaceFragment
  })
}

const villageVertex=`
uniform float lTime;
attribute vec3 local,pigment;
varying vec3 vP,vTint,vLocal;
varying float vShade;
void main(){
  vec3 p=position;
  if(local.z<-.5)p.y+=.078*sin(lTime*1.52+.13*p.x+.06*p.z);
  vP=p;vTint=pigment*pigment;vLocal=local;
  vShade=cloudSun(p);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const villageFragment=`
uniform float lTime;
varying vec3 vP,vTint,vLocal;
varying float vShade;
void main(){
  vec3 n=normalize(cross(dFdx(vP),dFdy(vP)));
  vec3 color=vTint;
  float k=vLocal.z;
  vec2 panel=vLocal.xy;
  vec2 aa=clamp(fwidth(panel)/2.8,.005,.5);
  vec2 q=abs(fract(panel/vec2(2.7,3.2))-.5);
  float near=1.-smoothstep(.75,2.1,aa.x+aa.y);
  if(abs(k-1.)<.1||k< -1.5){
    vec2 win=1.-smoothstep(vec2(.20,.24)-aa,vec2(.20,.24)+aa,q);
    float full=win.x*win.y*near;
    vec2 trim=1.-smoothstep(vec2(.24,.27)-aa,vec2(.24,.27)+aa,q);
    color=mix(color,vec3(.69,.66,.55),trim.x*trim.y*near);
    color=mix(color,fSky*.16+.016,full);
    color*=.68+.32*smoothstep(.0,1.43,panel.y);
  }else if(abs(k-2.)<.1){
    color*=1.-.15*near*(.5+.5*cos(panel.x*14.));
  }
  vec3 radiance=color*(landFill(n.y)+landSun(n,vShade));
  if(k>4.){
    float flash=fract(lTime/(k-4.));
    float glow=1.-smoothstep(0.,.125,min(flash,1.-flash));
    radiance+=vec3(1.,.72,.42)*(.8+44.*glow*glow);
  }
  gl_FragColor=vec4(cloudAir(vP,radiance),1.);
}`;

export function portMaterial(weather,clock){
  return new ShaderMaterial({
    name:'Nordflug fishing villages',side:DoubleSide,uniforms:{...weather.uniforms,lTime:clock},
    vertexShader:weather.header+villageVertex,fragmentShader:weather.header+irradiance+villageFragment
  })
}

// Two matching orthographic renders of each tree. Blend through a steep bank
// instead of switching impostors at a fixed altitude or removing a whole grove.
const forestVertex=canopyVertexGLSL+`
attribute vec4 tree;
varying vec3 vP;
varying vec4 vCell;
varying vec3 vLight;
uniform float lTime;
uniform vec3 lConifer;
void main(){
  float size=abs(tree.w);
  vec3 center=tree.xyz+vec3(0.,.48*size,0.);
  vec3 eye=cameraPosition-center;
  float dist=length(eye);
  eye/=max(.001,dist);
  vec3 right=canopyRight(eye);
  vec3 up=cross(eye,right);
  float top=smoothstep(.53,.92,eye.y);
  float seed=fract(tree.x*.351+tree.z*.11);
  vec2 cell=position.xy+.5;
  float sway=sin(lTime*1.5+tree.x*.16+tree.z*.08);
  vec3 p=center+1.09*size*(right*(position.x+cell.y*cell.y*.011*sway)+up*position.y);
  vP=p;
  vCell=vec4(cell.x*.5+step(tree.w,0.)*.5,cell.y*.5,top,smoothstep(580.,1900.,dist));
  float rim=max(.0,dot(-eye,fSun));
  vec3 li=landFill(.78)+fEnergy*cloudSun(center)*(.12+.15*fSun.y+.12*rim);
  vLight=li*(.62+.31*seed)*(.35+lConifer*vec3(11.,6.,11.))*mix(.89,.59,step(tree.w,.0));
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const forestFragment=canopyFragmentGLSL+`
uniform sampler2D lAtlas;
varying vec3 vP;
varying vec4 vCell;
varying vec3 vLight;
void main(){
  vec4 leaf=canopyPair(lAtlas,vCell.xy,vCell.z);
  // Subpixel trees must not alternate between an opaque texel and a hole.
  float cutoff=.32-.16*vCell.w;
  float width=clamp(.65*fwidth(leaf.a)+.11*vCell.w,.04,.22);
  float cover=smoothstep(cutoff-width,cutoff+width,leaf.a);
  if(cover<.015)discard;
  vec3 c=leaf.rgb*vLight;
  gl_FragColor=vec4(cloudAir(vP,c),cover);
}`;
export function forestMaterial(land,weather,clock,atlas){
  return new ShaderMaterial({
    name:'Nordflug orthographic tree pairs',transparent:true,depthWrite:false,
    uniforms:{...weather.uniforms,lTime:clock,lAtlas:U(atlas),lConifer:U(new Color(land.colors.evergreen))},
    vertexShader:weather.header+irradiance+forestVertex,fragmentShader:weather.header+forestFragment
  })
}
