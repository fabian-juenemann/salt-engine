import {cabinLightGLSL,racingLightGLSL} from '../engine/cabin-light.js';
import {shellGLSL} from '../engine/packed-shell.js';
import {coatMap,carbonWeave,polishGLSL} from '../engine/vehicle-coat.js';
import {segmentGLSL} from '../engine/instruments.js';
import {
  Color,DoubleSide,Matrix4,ShaderMaterial,Vector4
} from 'three';
import {Lighting,outputGLSL} from '../engine/lighting.js';
import {clamp,tau} from './formula-car-shape.js';

const U=value=>({value});
// Roughness, metalness and the separate smooth upper lobe, by vertex finish.
const response=new Float32Array([
  .68,.01,0, .30,.33,1, .41,.18,.65, .26,.91,.15, .81,.02,0, .115,.92,1,
  .42,.02,.22, .18,.26,.88, .43,.69,0, .86,.12,0, .59,0,0, .3,0,.4,
  .74,0,0, .125,.96,1, .84,0,0, .98,0,0
]);
// A 1D profile of the coastal horizon, not a second render. R is the
// silhouette, G the sunlit fraction and B separates trees from masonry.
function coast(){
  let seed=903;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
  let height=0,light=0,kind=0;
  return coatMap(256,1,x=>{
    if((x&7)===0){height=rand();light=rand();kind=rand()}
    const a=x*tau/256,sea=Math.sin(a-.5)<-.54;
    const hill=.28+.09*Math.sin(5*a)+.11*Math.sin(2*a)+.05*Math.cos(9*a);
    const tree=kind<.46,roof=tree?rand()*.28:.06*Math.sin((x&7)*Math.PI/8);
    return [sea?6:255*clamp(hill+.21*height+roof),255*light,sea?0:tree?84:240,255]
  })
}

const vertexHeader=segmentGLSL+shellGLSL+`
uniform vec3 coatResponse[16];
uniform vec4 dialDigits, inputBars;
uniform float rotorHeat, tyreMotion;
varying vec4 vTrim;
varying vec2 vSignal;
`;
const deform=`
  int finishId=saltFinishID();
  vTrim=vec4(coatResponse[finishId],saltShellAO());
  tint=saltShellColor();
  float radiance=0.;
  if(finishId==6) radiance=1.5;
  if(finishId==7) radiance=.33+inputBars.z*5.;
  if(finishId==8) {
    radiance=rotorHeat*rotorHeat*2.7;
    tint=mix(tint,vec3(1.,.092,.006),rotorHeat);
  }
  if(finishId==10 || finishId==11){
    float on;
    if(finishId==10){
      on=saltSegment(dialDigits,uv);
      pos.z+=.003*(1.-on);
    }else{
      on=saltLevel(inputBars,uv);
    }
    tint=mix(vec3(.014,.019,.023),tint,on);
    radiance=on*(finishId==10?1.3:2.9);
  }
  if(finishId==12)tint=mix(tint,vec3(.036,.035,.034),tyreMotion*.92);
  vSignal=vec2(float(finishId),radiance);
`;
const fragmentHeader=polishGLSL+cabinLightGLSL+`
uniform mat4 saltRaceFrame;
uniform float saltRaceInside;
varying vec4 vTrim;
varying vec2 vSignal;
uniform sampler2D carCloth;
uniform float carWet, carShade, glossAmount, weaveContrast;
`;
// For a supplied HDR environment Salt already has a direction and mip-aware
// lookup. Otherwise a single fetch adds a silhouette above the horizon.
const header=`
uniform sampler2D carCoast;
vec3 reflectCoast(vec3 ray,float rough){
  vec3 sky=environmentColor(ray,rough);
  #ifdef SALT_ENV
    return sky;
  #else
    float a=ray.x/(abs(ray.x)+abs(ray.z)+.0001);
    float turn=(ray.z<0.?2.-a:a)*.25;
    vec3 p=textureLod(carCoast,vec2(turn,.5),rough*5.2).rgb;
    float w=.018+rough*rough*.48;
    float r=ray.y;
    float land=p.r*.29;
    vec3 low=mix(vec3(.018,.021,.029),saltGround*.42,sat(-r*1.6));
    vec3 trees=vec3(.054,.102,.088)*(.68+p.g);
    vec3 wall=mix(trees,vec3(.78,.51,.31)*(.15+p.g*.7),smoothstep(.41,.9,p.b));
    wall=mix(vec3(.075,.26,.32),wall,smoothstep(.04,.31,p.b));
    vec3 local=mix(low,wall,smoothstep(-.12-w,-.12+w,r));
    local+=saltHorizon*.42*(1.-smoothstep(.009,.015+w,abs(r+.099)));
    float cloud=1.-smoothstep(.035,.21,abs(r-.33+.075*ray.x));
    sky+=saltHorizon*(.12*cloud+.52*(1.-smoothstep(.0,.32,abs(r))));
    return mix(local,sky,smoothstep(land-w,land+w,r));
  #endif
}
`;
const coat=`
  float kind=vSignal.x;
  vec2 du=dFdx(uv0),dv=dFdy(uv0);
  rough=vTrim.x;metal=vTrim.y;ao*=vTrim.w;
  float topcoat=vTrim.z*glossAmount;
  if(abs(kind-2.)<.25){
    // Keep the weave close to millimetre scale on the steering wheel.
    // Matching gradients let hardware mips remove it on distant fairings.
    float weave=saltWeave(carCloth,uv0*7.,du*7.,dv*7.,weaveContrast);
    base*=1.+weave;
    rough+=.32*(1.-vTrim.w)-weave*.31;
    topcoat*=(.72+weave*.42)*vTrim.w;
  }else if(abs(kind-4.)<.25 || abs(kind-14.)<.25){
    float cover=sat(1.-max(length(du),length(dv))*18.);
    float grit=noiseAt(uv0)*2.-1.;
    base*=1.+grit*.22*cover;
    rough+=grit*.09*cover;
  }else if(abs(kind-5.)<.25){
    float curve=1.-abs(dot(N,V));
    base=mix(base,vec3(.095,.29,.45),smoothstep(.18,.9,curve));
    base+=vec3(.08,.14,.12)*(1.-smoothstep(.0,.23,abs(N.y-.07)));
  }else if(abs(kind-9.)<.25){
    vec2 grid=abs(fract(uv0*16.)-.5);
    float sharp=sat(1.2-max(length(du),length(dv))*25.);
    base*=mix(.48,.16+1.6*smoothstep(.28,.5,max(grid.x,grid.y)),sharp);
  }
  float damp=carWet*sat(.35+.85*N.y);
  rough=mix(rough,.15,damp);
  topcoat=mix(topcoat,1.,damp);
  emit+=base*vSignal.y;
`;
const shade=`
  float lit=1.-carShade, shadeSky=1.-.65*carShade;
  vec3 lightBody=direct*lit*ao+(color-direct-emit)*shadeSky;
  if(topcoat>.001){
    lightBody=saltPolish(lightBody,reflection*(ao*shadeSky),saltEnergy*(shadow*lit*ao),
                          topcoat,nv,nh,lh,nl,variance);
  }
  color=lightBody+emit;
  ${racingLightGLSL}
`;

export function coachwork(livery,{sun,light,materials}={}){
  const own=!light;
  light??=new Lighting({direction:sun?.toArray()??[.42,.315,.86],energy:[3.05,2.44,1.79],haze:.0016});
  const environment=coast(),source=materials?.[livery.weave];
  const cloth=source?.isTexture?source:carbonWeave();
  const uniforms={
    saltRaceFrame:U(new Matrix4()),saltRaceInside:U(0),
    coatResponse:U(response),dialDigits:U(new Vector4(6,0,0,63)),inputBars:U(new Vector4(0,0,0,0)),
    carCoast:U(environment),carCloth:U(cloth),carWet:U(0),carShade:U(0),rotorHeat:U(0),tyreMotion:U(0),
    glossAmount:U(livery.clearcoat),weaveContrast:U(livery.carbon)
  };
  if(sun)uniforms.saltSun=U(sun);
  const material=light.surface({name:'Lume / layered enamel',side:DoubleSide,wet:false,
    uniforms,vertexHeader,deform,fragmentHeader,coat,shade,
    reflector:{header,sample:'reflectCoast(R,rough)'}});
  return {
    material,uniforms,environment,cloth:source===cloth?null:cloth,light:own?light:null,
    dispose(){
      material.dispose();environment.dispose();
      if(source!==cloth)cloth.dispose();
      if(own)light.dispose()
    }
  }
}

export function traceFinish(livery){
  const ink=new Color(livery.ink).lerp(new Color(livery.paint),.44);
  return new ShaderMaterial({
    name:'Lume / personal best',transparent:true,depthWrite:false,forceSinglePass:true,side:DoubleSide,
    uniforms:{tint:U(ink),fade:U(1)},
    vertexShader:`
      varying float glancing;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        glancing=1.-abs(dot(normalize(normalMatrix*normal),normalize(p.xyz)));
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      varying float glancing;
      uniform vec3 tint;
      uniform float fade;
      void main(){
        gl_FragColor=vec4(tint*(.8+glancing),(.085+.23*glancing*glancing)*fade);
        ${outputGLSL}
      }`
  })
}
