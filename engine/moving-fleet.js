import * as T from 'three';
import {clamp} from './math.js';
import {lightGLSL,outputGLSL} from './lighting.js';

const sailing=`
  vec2 pivot=vec2(abs(uv.x)+harbourOrigin,uv.y);
  float phase=harbourTime*1.17+dot(pivot,vec2(.132,.071));
  float roll=(.019*sin(phase)+.006*sin(2.31*phase))*harbourBreeze;
  float surge=.014*cos(phase*.83)*harbourBreeze;
  vec2 lever=position.xz-pivot;
  transformed.y+=.072*sin(phase*.79)*harbourBreeze+dot(lever,vec2(roll,surge));
  transformed.xz-=(position.y-harbourLevel)*vec2(roll,surge);
  vFabric=1.-step(0.,uv.x);
`;
const glints=`
  vec2 dir=cameraPosition.xz-uv;
  float reach=max(.01,length(dir));
  vec2 eye=dir/reach;
  vec2 offset=position.xz-uv;
  float phase=harbourTime*1.6+uv.x*.18;
  float pitch=clamp(.092*reach/max(1.,abs(cameraPosition.y-harbourLevel)),.62,1.7);
  offset.x+=harbourBreeze*(.27*sin(offset.y*2.9+phase)+.12*cos(offset.y*1.3-phase));
  offset.y=offset.y*pitch/(.85+.15*harbourBreeze)+.12*sin(phase+offset.y*1.1);
  transformed.xz=uv+vec2(eye.y,-eye.x)*offset.x+eye*offset.y;
  vRibbon=vec3(offset.x+phase,offset.y*3.2-phase,sign(position.x-uv.x));
`;

// A two-sided sail transmits warm light on the side facing away from the sun.
// Use the existing light direction, without adding a shadow map or another pass.
const transmission=`
  vec3 ray=mat3(viewMatrix)*harbourSun;
  float backlight=max(0.,dot(-normal,ray))*vFabric;
  outgoingLight+=diffuseColor.rgb*vec3(.46,.29,.145)*backlight;
  #include <opaque_fragment>
`;
const shimmer=`
  float chop=sin(vRibbon.y+1.6*sin(vRibbon.x*.72));
  float feather=1.-smoothstep(.42+.23*chop,1.,abs(vRibbon.z));
  diffuseColor.a*=feather*(.76+.24*chop);
  #include <opaque_fragment>
`;

function animate(material,uniforms,fabric){
  const varyings=fabric?'varying float vFabric;\n':'varying vec3 vRibbon;\n';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader=varyings+'uniform float harbourTime,harbourBreeze,harbourOrigin,harbourLevel;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\n'+(fabric?sailing:glints));
    shader.fragmentShader=varyings+(fabric?'uniform vec3 harbourSun;\n':'')+shader.fragmentShader
      .replace('#include <opaque_fragment>',fabric?transmission:shimmer);
  };
  material.customProgramCacheKey=()=>fabric?'harbour/fleet-v3':'harbour/glints-v3';
  return material;
}

export class MovingFleet {
  constructor({sun=new T.Vector3(.42,.315,.86).normalize(),wind=2.4,originX=0,level=0}={}){
    if(!sun?.isVector3||!Number.isFinite(sun.x+sun.y+sun.z+wind+originX+level))
      throw RangeError('Invalid fleet lighting');
    this.uniforms={harbourTime:{value:0},harbourSun:{value:sun},harbourBreeze:{value:clamp(.2+wind/3,.2,2.1)},
      harbourOrigin:{value:originX},harbourLevel:{value:level}}
  }
  get time(){return this.uniforms.harbourTime.value}
  update(dt=0,time){
    if(Number.isFinite(time))this.uniforms.harbourTime.value=time;
    else if(Number.isFinite(dt))this.uniforms.harbourTime.value+=dt;
    return this.time
  }
  // Encode the thin fabric flag in the sign of the unused X coordinate.
  pivot(x,z,fabric=false){
    const dx=x-this.uniforms.harbourOrigin.value;
    if(!Number.isFinite(dx+z)||dx<=0)throw RangeError('Place originX left of every encoded pivot');
    const u=fabric?-dx:dx;
    return [u,z,u,z]
  }
  bodies(material){return animate(material,this.uniforms,true)}
  ribbons(material){return animate(material,this.uniforms,false)}
}

// A small depth-tested halo, rendered just in front of the lantern glass.
// No full-screen pass, sprite atlas or additional light in the scene.
export function createBeacon(point,{diameter=13,depth=2.31,color=0xffc674,name='Beacon'}={}){
  if(!Number.isFinite(diameter+depth+point[0]+point[1]+point[2])||diameter<=0||depth<0)
    throw RangeError('Invalid halo dimensions');
  const mat=new T.MeshBasicMaterial({color,transparent:true,depthWrite:false,
    blending:T.AdditiveBlending,opacity:0});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.lensDepth={value:depth};
    shader.vertexShader='varying vec2 vHalo;\nuniform float lensDepth;\n'+shader.vertexShader
      .replace('#include <project_vertex>',`
        vHalo=uv*2.-1.;
        vec4 mvPosition=modelViewMatrix[3];
        mvPosition.z+=lensDepth;
        mvPosition.xy+=position.xy;
        gl_Position=projectionMatrix*mvPosition;
      `);
    shader.fragmentShader='varying vec2 vHalo;\n'+shader.fragmentShader
      .replace('#include <opaque_fragment>',`
        float r2=dot(vHalo,vHalo);
        diffuseColor.a*=max(0.,exp2(-7.*r2)-.009)+.66*exp2(-41.*r2);
        #include <opaque_fragment>
      `);
  };
  mat.customProgramCacheKey=()=>'harbour/beacon-v1';
  const halo=new T.Mesh(new T.PlaneGeometry(diameter,diameter),mat);
  halo.geometry.computeBoundingSphere();
  halo.geometry.boundingSphere.radius+=depth;
  halo.name=name;
  halo.position.fromArray(point);
  halo.updateMatrix();
  halo.matrixAutoUpdate=false;
  return halo;
}


// Single surface draw, no reflection target. Use world-space plane vertices.
const surfaceVertex=`
  varying vec3 P;
  void main(){
    P=position;
    gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
  }`;
export function coastalWater(light,{sea=0x21818c,deep=0x062b37}={}){
  const fragment=lightGLSL+`
    varying vec3 P;
    uniform vec3 shoal,deepColor;
    void main(){
      vec3 V=normalize(cameraPosition-P);
      float d=distance(cameraPosition,P);
      vec2 p=P.xz,t=saltTime*vec2(.00067,-.00059)*(.53+saltWind.x*.21);
      float a=noiseAt(p*vec2(.008,.025)+t*7.);
      float b=noiseAt(p*vec2(.015,.006)-t*4.);
      float c=noiseAt(p*vec2(.0021,.0027)+t);
      float band=sin(dot(p,vec2(.12,.77))+saltTime*.83+3.*c);
      vec3 N=normalize(vec3((b-.5)*.11+.018*band,1.,(a-.5)*.115+.022*band));
      vec3 R=reflect(-V,N);
      float f=pow5(1.-sat(dot(V,N)));
      float l=sat(dot(R,saltSun));
      float e=clamp(.05+.82*c+.06*band,.0,1.);
      vec3 body=mix(deepColor,shoal,e)*(1.+a*.22+.15*band);
      vec3 color=mix(body,skyColor(R),.045+.32*f);
      color+=saltEnergy*(.085*pow(l,52.)+.83*pow(l,640.)+1.6*pow(l,2900.));
      color+=vec3(.11,.18,.18)*smoothstep(.85,1.,a)*smoothstep(.55,1.,b);
      color=airPerspective(color,-V,d);
      gl_FragColor=vec4(color*saltExposure,1.);
    `+outputGLSL+`}`;
  return new T.ShaderMaterial({name:'Coastal water',vertexShader:surfaceVertex,fragmentShader:fragment,
    uniforms:{...light.uniforms,shoal:{value:new T.Color(sea)},deepColor:{value:new T.Color(deep)}}})
}
