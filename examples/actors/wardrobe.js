import {
  MeshDepthMaterial,Quaternion,RGBADepthPacking,Vector3,Vector4
} from 'three';
import {Cloth} from '../../engine/cloth.js';
import {knitGLSL} from '../../engine/knit.js';
import {clamp,smooth,TAU} from '../../engine/math.js';

const clothVertex=`
  uniform vec3 drape[9];
  varying vec3 tailoring;
  varying vec2 tieUV;
`;
const bend=`
  // In the supplied atlas only the silk occupies this strip above the shoes.
  float silk=step(.867,uv.y)*step(1.16,position.y);
  float heel=1.-step(.117,position.y);
  float weave=(1.-silk)*(1.-heel);
  tailoring=vec3(weave,silk,heel);
  tieUV=position.xy;
  if(silk>.5){
    float row=clamp((1.451-position.y)*29.3,0.,7.999);
    int j=int(row);
    vec3 fold=mix(drape[j],drape[j+1],fract(row));
    transformed+=fold;
  }
  float hem=smoothstep(.58,.71,position.y)*(1.-smoothstep(.796,.999,position.y));
  hem*=smoothstep(.115,.171,abs(position.z));
  transformed.x+=.45*hem*drape[5].x;
  transformed.z+=.84*hem*drape[6].z*sign(position.z);
`;
function tailor(stage,cloth){
  const modify=shader=>{
    const insert='#include <begin_vertex>';
    Object.assign(shader.uniforms,cloth);
    shader.vertexShader=clothVertex+shader.vertexShader.replace(insert,insert+bend)
  };
  const depth=stage.own(new MeshDepthMaterial({depthPacking:RGBADepthPacking}));
  depth.onBeforeCompile=modify;depth.customProgramCacheKey=()=> 'salt-alpaca-shadow-1';
  return {depth,apply(shader){
    modify(shader);
    const map='#include <map_fragment>',normal='#include <normal_fragment_maps>';
    const color='#include <opaque_fragment>',rough='#include <roughnessmap_fragment>';
    shader.fragmentShader='varying vec3 tailoring;\nvarying vec2 tieUV;\n'+knitGLSL+shader.fragmentShader
      .replace(map,map+`
        float woven=tailoring.x;
        float tie=tailoring.y;
        float wool=woven*(1.-smoothstep(.047,.128,diffuseColor.g));
        // Cool navy wool, existing tartan and seam shadows intact.
        diffuseColor.rgb*=mix(vec3(1.),vec3(.71,1.166,1.74),wool);
        diffuseColor.rgb+=wool*vec3(.0019,.004,.0076);
        if(tie>.5){
          float line=(tieUV.y-.46*tieUV.x)*54.;
          float span=abs(fract(line)-.5);
          float broad=(1.-smoothstep(.018,.064,span))*(1.-smoothstep(.091,.33,fwidth(line)));
          vec3 dye=mix(vec3(.133,.013,.022),vec3(.33,.178,.068),broad);
          float relief=.78+.44*clamp(diffuseColor.r*25.,0.,1.);
          diffuseColor.rgb=dye*relief;
        }
      `)
      .replace(rough,rough+'\nroughnessFactor=mix(roughnessFactor,.437,tie);')
      .replace(normal,normal+`
        vec3 stitchN=normal;
        float weave=knitRib(vMapUv,-vViewPosition,stitchN);
        normal=normalize(mix(normal,stitchN,.74*woven+.44*tie));
        diffuseColor.rgb*=1.+(weave-1.)*(.76*woven+.39*tie);
      `)
      .replace(color,`
        float nap=knitSheen(normal,normalize(vViewPosition));
        outgoingLight+=vec3(.48,.72,1.)*nap*wool;
        outgoingLight+=vec3(.9,.54,.24)*nap*tie;
      `+color)
  }}
}

// Reduced tie model on the existing garment. The 27 XPBD nodes solve in
// chest space. Only nine centreline offsets travel to the colour and depth
// shaders. They bend the authored vertices before the regular skin transform.
export function wardrobe(stage,actor){
  const mesh=actor.root.getObjectByName('Wardrobe');
  const chest=actor.root.getObjectByName('Spine2');
  const bind=chest.getWorldQuaternion(new Quaternion()),local=new Quaternion();
  const gravity=new Vector3(0,-9.81,0),wind=new Vector3();
  const cloth=stage.own(new Cloth({cols:3,rows:9,width:.029,height:.274,origin:[0,.274,0],
    sleep:false,stiffness:.92,shear:.81,bend:.19,damping:5.4,maxSteps:5,quality:'low',
    ground:null,wind,gravity,drag:.63,maxSpheres:0}));
  const rest=cloth.positions.slice(),normal=cloth.normals.slice();
  const drape=Array.from({length:9},()=>new Vector3());
  const sewn=tailor(stage,{drape:{value:drape},saltKnit:{value:new Vector4(643,558,.135,.062)}});
  mesh.material=stage.own(mesh.material.clone());
  mesh.material.onBeforeCompile=sewn.apply;
  mesh.material.customProgramCacheKey=()=> 'salt-alpaca-1';
  mesh.customDepthMaterial=sewn.depth;
  return {cloth,reset(){
    cloth.positions.set(rest);cloth.previous.set(rest);cloth.normals.set(normal);
    cloth.clock.reset();cloth.direction=1;
    for(const v of drape)v.set(0,0,0)
  },update(dt,t,body,hall){
    const slip=body.clip==='Fall',low=slip?body.low:0;
    const stride=TAU*(slip?body.distance/1.74:body.time/body.duration);
    const run=body.clip==='Run',jump=body.clip==='Jump';
    const pull=slip?.78*smooth(0,.69,body.time)*smooth(2.17,1.63,body.time):run?1:body.moving?.54:jump?.64:0;
    const wake=hall.level*Math.min(1,hall.speed*.32);
    gravity.set(-.51*wake+1.6*pull*Math.sin(stride+.34),-9.81+pull*2*Math.sin(stride*2),0);
    wind.set(0,0,.49+.38*wake+.22*Math.sin(1.47*t)+pull*(1.73+.78*Math.sin(stride*2))+.56*body.lift);
    if(slip){
      // Project world gravity into the garment's bind axes. Lying on the
      // back presses silk against the shirt and shelters it from the wind.
      chest.getWorldQuaternion(local).invert().premultiply(bind);
      gravity.applyQuaternion(local);
      wind.multiplyScalar(1-.84*low)
    }
    cloth.advance(dt);
    for(let i=1;i<9;i++){
      const n=(1+3*i)*3;
      const weight=Math.sin(Math.PI*i/8);
      drape[i].set(clamp((cloth.positions[n]-rest[n])*1.34,-.014,.014)*weight,
        clamp(cloth.positions[n+1]-rest[n+1],-.002,.004)*weight,
        clamp(cloth.positions[n+2],0,.027)*weight)
    }
  }}
}
