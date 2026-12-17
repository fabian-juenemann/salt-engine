import {
  DirectionalLight,HemisphereLight,Mesh,MeshStandardMaterial,Vector3
} from 'three';
import {scanGradientGLSL,scanPoints} from '../engine/scan-geometry.js';
import {previewShadows} from '../engine/asset-preview.js';
import {skinLighting} from '../engine/skin.js';
import {kelvinColor} from '../engine/photometry.js';

const rad=Math.PI/180;
const u=value=>({value});
const common=`
  varying vec3 vSurface;
  varying vec4 vField;
  uniform vec3 keyAxis;
  uniform float readPlane,readPower,clay,edgePower;
  float ramp(float a,float b,float x){return smoothstep(a,b,x);}
  float brightness(vec3 x){return sqrt(max(.000001,dot(vec3(.25,.62,.13),x)));}
  ${scanGradientGLSL}
  // Estimate the front of the tear film for one small, moving reflection.
  // The actual iris, pupil, brow and lids are always those of the scan.
  vec2 catchLight(vec3 p,vec3 v){
    vec2 center=p.x<-.008?vec2(-.04165,.01312):vec2(.02542,.01337);
    vec2 q=p.xy-center;
    float eye=1.-ramp(.82,1.,length((q+vec2(.0,.00115))*vec2(80.,234.)));
    eye*=ramp(.064,.08,p.z)*ramp(.03,.38,v.z);
    vec2 offset=normalize(v+keyAxis+vec3(0.,0.,.002)).xy*vec2(.0105,.0051);
    vec2 d=(q-offset)*vec2(1460.,1610.);
    float w=.3+min(1.8,fwidth(d.x)+fwidth(d.y))*.28;
    float hot=1.-smoothstep(.72-w,.72+w,max(abs(d.x),abs(d.y)));
    float bounce=1.-smoothstep(.13,.5+w*.4,length(d+vec2(1.14,.11)));
    float halo=1.-smoothstep(.3,3.8,length(d));
    return vec2(eye,eye*ramp(-.18,.3,keyAxis.z)*(hot+halo*.08+bounce*.24));
  }
`;
const pigment=`
  vec3 p=vSurface;
  vec3 toView=normalize(cameraPosition-p);
  vec2 eye=catchLight(p,toView);
  float nearEye=eye.x;
  vec3 paint=diffuseColor.rgb;
  float luma=brightness(paint);
  vec3 low=texture2D(map,vMapUv,1.47).rgb;
  float relief=luma-brightness(low);
  float bend=(vField.w*255.-128.)/127.;
  float groove=max(0.,-bend),ridge=max(0.,bend);
  float face=ramp(-.145,-.101,p.y);
  float silver=face*(1.-ramp(.024,.121,paint.r-paint.b))*
    max(ramp(.048,.087,p.y),ramp(.003,.026,p.y)*(1.-ramp(.047,.079,p.z)));
  float cheeks=face*(1.-silver)*ramp(.008,.074,paint.r-paint.b);
  float ear=cheeks*ramp(.069,.085,abs(p.x-.004))*(1.-ramp(.026,.049,p.y));
  // A low-frequency channel stays smooth while captured fine detail survives.
  float develop=p.y+.16*p.x+.055*p.z-readPlane;
  float exposed=mix(1.,ramp(.004,.051,develop),readPower);
  float emulsion=exposed*(1.-clay);
  float polished=1.-emulsion;
  vec3 photoColor=max(paint+(paint-low)*(.36+.2*silver),vec3(.0004));
  photoColor*=mix(vec3(.86,.87,.94),vec3(.955,.976,1.035),face);
  photoColor*=1.+nearEye*.22;
  vec3 plaster=vec3(.49,.474,.421)*(1.+ridge*.19-groove*.36);
  diffuseColor.rgb=mix(plaster,photoColor,emulsion);
  roughnessFactor=mix(.56,clamp(.7-.126*face-silver*.05+groove*.1-.052*ridge,.36,.78),emulsion);
`;
const finish=`
  vec3 smoothN=normalize(vField.xyz);
  float diffuseMix=mix(.44,.8,silver*emulsion)*(1.-.68*polished);
  normal=normalize(mix(normal,smoothN,diffuseMix));
  float height=relief*(.00076+silver*.0013+.00095*(1.-face))*emulsion;
  normal=uneven(-vViewPosition,normal,height);
`;
const output=`
  vec3 worldN=normalize(vec3(vec4(normal,0.)*viewMatrix));
  float nv=clamp(dot(toView,worldN),0.,1.);
  float fringe=1.-nv;
  // Cool strip illuminates the fibres, diffuse floor bounces back into shadows.
  vec3 hemi=mix(vec3(.051,.034,.023),vec3(.027,.048,.083),.5+.5*worldN.y);
  outgoingLight+=diffuseColor.rgb*hemi;
  outgoingLight*=1.-groove*(.22+.25*polished);
  outgoingLight+=vec3(.43,.65,.95)*fringe*fringe*fringe*(.023+.065*silver*emulsion+.031*(1.-face))*
    edgePower*ramp(-.35,.8,worldN.x);
  outgoingLight+=vec3(.22,.031,.009)*ear*fringe*emulsion*(.5+.5*edgePower);
  outgoingLight+=vec3(1.,.96,.89)*eye.y*1.53*emulsion;
  outgoingLight*=1.-.26*ramp(.13,.36,-p.y);
  // A narrow moving band develops the final photo from the relief.
  if(readPower>0.){
    float rawSide=1.-ramp(-.062,-.018,develop);
    outgoingLight=mix(outgoingLight,outgoingLight*vec3(.019,.059,.093)+
      vec3(.005,.011,.018)*fringe,readPower*rawSide);
    float dist=abs(develop);
    float stripe=1.-smoothstep(.00022,.0007+fwidth(develop),dist);
    outgoingLight+=vec3(.67,.87,1.)*readPower*(stripe*.83+.098*exp(-dist*235.));
  }
  // Filmic shoulder and black level. Work in linear light until the final conversion.
  vec3 c=max(vec3(0.),outgoingLight);
  outgoingLight=c*(1.12*c+.46)/(c*(1.085*c+.49)+.39);
`;

function patch(material,control){
  material.customProgramCacheKey=()=> 'salt-captured-portrait-1';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,control);
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>',`#include <common>
        attribute vec4 saltRelief;
        varying vec3 vSurface;
        varying vec4 vField;`)
      .replace('#include <project_vertex>',`#include <project_vertex>
        vSurface=position;
        vField=vec4(normalMatrix*(saltRelief.xyz*2.-1.),saltRelief.a);`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\n'+common)
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n'+pigment)
      .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+finish)
      .replace('#include <opaque_fragment>',output+'\n#include <opaque_fragment>');
  }
}

export function scanStudio(stage,bust,photo,xyz){
  const {scene,renderer}=stage;
  const control={keyAxis:u(new Vector3()),readPlane:u(.2),readPower:u(0),
    clay:u(0),edgePower:u(1),pointScale:u(1)};
  const mat=stage.own(new MeshStandardMaterial({map:photo,roughness:.65}));
  patch(mat,control);
  const model=new Mesh(bust,mat);
  model.castShadow=model.receiveShadow=true;
  const skin=skinLighting(model,{amount:.92,mask:p=>{
    const a=Math.max(0,Math.min(1,(p.y+.143)*32));
    return a*Math.max(0,Math.min(1,(.126-p.y)*27))
  }});
  if(skin)stage.own(skin);
  const dots=stage.own(scanPoints(xyz,{axis:[.16,1,.055],plane:control.readPlane,power:control.readPower,
    scale:control.pointScale}));
  dots.visible=false;scene.add(dots);
  const key=new DirectionalLight(kelvinColor(4475),3.35);
  const rim=new DirectionalLight(kelvinColor(10600),2.6);
  const sky=new HemisphereLight(0xc9d7ea,0xe2c0a2,.29);
  key.target.position.set(0,-.18,0);rim.target.position.set(0,-.05,0);
  const shadow=stage.own(previewShadows(renderer,key,{size:stage.width<650?1024:1536,
    frame:[-.44,.44,-.44,.44,.8,2.6],bias:-.00009,normalBias:.00048,radius:3.15}));
  scene.add(model,sky,key,rim,key.target,rim.target);
  rim.position.setFromSphericalCoords(1.7,66*rad,137*rad).add(rim.target.position);
  return {
    light(az,alt,shade,edge){
      control.keyAxis.value.setFromSphericalCoords(1,(90-alt)*rad,az*rad);
      key.position.copy(control.keyAxis.value).multiplyScalar(1.7).add(key.target.position);
      shadow.intensity=shade/100;
      rim.intensity=edge*.058;
      control.edgePower.value=edge/42
    },
    set relief(value){control.clay.value=value},
    sweep(height,power){
      control.readPlane.value=height;control.readPower.value=power;
      control.pointScale.value=stage.dimensions.y*stage.camera.projectionMatrix.elements[5]*.5;
      dots.visible=power>0
    },
    get axis(){return control.keyAxis.value},
    get skin(){return skin?.applied??false}
  }
}
