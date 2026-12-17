// Small optical details live on the existing meshes. Keep both portrait
// renditions compatible with the optional skinLighting material clone.
import {Color,Vector3,Vector4} from 'three';
import {BoundFibres} from '../../engine/bound-fibres.js';
import {knitGLSL} from '../../engine/knit.js';
import {noiseMap} from '../../engine/lighting.js';
import {clamp,smooth} from '../../engine/math.js';

const adultEyes=`
  // The mapped eyes are actual rotating balls. Keep the original sclera
  // variation and replace the texture's baked white spots by room reflections.
  if(vMapUv.x>.864&&vMapUv.y>.795){
    vec2 p=(vMapUv-vec2(.929,.8997))*vec2(54.,40.5);
    float r=length(p);
    float px=clamp(fwidth(r)*.59,.036,.38);
    float pupil=1.-smoothstep(.392-px,.392+px,r);
    float ring=1.-smoothstep(.965-px,1.008+px,r);
    vec3 vein=min(vec3(.69,.649,.62),outgoingLight*.63);
    vec3 iris=vec3(.084,.035,.017);
    float spoke=atan(p.y,p.x+.00001)*39.+4.*sin(4.5*r);
    iris*=1.+(.5*cos(spoke)+.27*cos(spoke*3.1))*(1.-smoothstep(.018,.135,px));
    iris*=.78+.49*smoothstep(-.17,.92,p.y);
    iris*=1.-.86*smoothstep(.72,.969,r);
    iris=mix(iris,vec3(.002,.0014,.0024),pupil);
    // The skylight runs the length of the platform. A small near-camera
    // fill keeps a cool glint visible when looking away from the lamps.
    vec3 fill=reflect(-normalize(vViewPosition),normal);
    vec3 R=inverseTransformDirection(fill,viewMatrix);
    float aa=clamp(length(fwidth(fill))*.34,.022,.23);
    vec2 shine=fill.xy-vec2(-.21,.163);
    float high=1.-smoothstep(.098-aa,.098+aa,length(shine*vec2(.88,1.11)));
    vec2 bulbAt=vec2(min(abs(R.x),abs(R.z)),R.y);
    float bulb=1.-smoothstep(.075-aa,.075+aa,length(bulbAt-vec2(.39,.17)));
    float glass=smoothstep(.07,.38,R.y)*(1.-smoothstep(.48,.79,R.y));
    vec3 bounce=vec3(.119,.158,.216)*glass+vec3(1.31,1.46,1.53)*high+vec3(.44,.248,.096)*bulb;
    vec3 live=mix(vein,iris,ring)+bounce*smoothstep(.12,.77,fill.z);
    outgoingLight=mix(outgoingLight,live,.94);
  }else if(vMapUv.y<.69){
    float pore=texture2D(grain,vMapUv*3.4).r;
    float subtle=1.-smoothstep(.0008,.0029,fwidth(vMapUv.y));
    outgoingLight*=1.+(pore-.5)*.11*subtle;
  }
`;

const knit=`
  float x=abs(origin.x);
  float sleeve=smoothstep(.212,.252,x);
  float neck=1.575+.048*smoothstep(.056,.118,x);
  float hem=.965+.008*cos(x*15.)-.018*sleeve;
  float rib=1.-smoothstep(.006,.019,min(abs(origin.y-hem),abs(origin.y-neck)));
  float shirt=(1.-smoothstep(neck+.007,neck+.028,origin.y))*smoothstep(hem-.009,hem+.006,origin.y);
  shirt*=smoothstep(.133,.378,diffuseColor.b);
  vec3 wool=vec3(.045,.126,.131);
  float panel=smoothstep(1.153,1.168,origin.y)*(1.-smoothstep(1.459,1.469,origin.y));
  float yarn=1.-smoothstep(.004,.012,fwidth(origin.y));
  wool+=vec3(.35,.293,.204)*smoothstep(.48,.72,cos(origin.y*117.))*yarn*panel;
  wool*=1.-.44*max(rib,1.-smoothstep(.001,.012,abs(x-.187)));
  diffuseColor.rgb=mix(diffuseColor.rgb,wool*(.42+.66*diffuseColor.g),shirt);
`;

const guestEyes=`
  // Bring the recessed socket forwards to the tear film. Its edges, brows
  // and cheeks still use the authored blend shapes and the normal map.
  vec2 e=vec2(abs(origin.x)-.032,origin.y-1.765);
  float pixel=clamp(.54*length(fwidth(e)),.0002,.006);
  if(origin.z>.077&&abs(e.x)<.027&&abs(e.y)<.022){
    float side=sign(origin.x);
    float u=clamp(e.x/.0142,-1.,1.);
    float edge=max(0.,1.-u*u);
    float close=gaze.z;
    float y=e.y-.093*e.x;
    float lid=.0002-.00193*edge;
    float top=mix(.0047*edge,lid,close);
    float base=mix(-.00424*edge,lid,close);
    float d=max(abs(e.x)-.0142,max(y-top,base-y));
    float socket=1.-smoothstep(.43,1.,length(e*vec2(38.,48.)));
    vec3 skin=mix(outgoingLight,vec3(.382,.199,.138)*(.71+.22*u),socket*.84);
    skin*=1.-.35*(1.-smoothstep(.0003,.0013+pixel,abs(y-top-.0032*edge)))*edge;
    vec2 p=vec2(e.x-side*gaze.x,y-gaze.y-.0006);
    float r=length(p);
    float pupil=1.-smoothstep(.0021-pixel,.0021+pixel,r);
    vec3 iris=mix(vec3(.038,.063,.071),vec3(.108,.065,.037),1.-smoothstep(.002,.004,r));
    iris*=1.-.82*smoothstep(.0041,.0055,r);
    iris=mix(iris,vec3(.004,.003,.003),pupil);
    float glint=length(p-vec2(-.00167*side,.00149));
    float lash=(1.-smoothstep(.00026,.00142+pixel,abs(top-y)))*smoothstep(0.,.26,edge);
    float rim=(1.-smoothstep(.0002,.00115+pixel,abs(y-base)))*edge;
    vec3 white=vec3(.321,.282,.258)*(.68+.32*edge);
    vec3 eye=mix(iris,white,smoothstep(.0059-pixel,.0059+pixel,r));
    eye*=.53+.47*smoothstep(.0,.0048,top-y);
    eye+=.82*(1.-smoothstep(.00043,.00104+pixel,glint))*(1.-smoothstep(.0013,.0032,pixel));
    float open=(1.-smoothstep(-pixel,pixel,d))*(1.-smoothstep(.83,1.,close));
    skin=mix(skin,eye,open);
    skin=mix(skin,vec3(.038,.012,.008),lash*.94);
    skin*=1.-.281*rim;
    outgoingLight=mix(outgoingLight,skin,smoothstep(.0,.14,socket));
  }
  outgoingLight+=knitSheen(normal,normalize(vViewPosition))*shirt*vec3(.69,.87,1.);
`;

const comb=new Vector3();
function hairline({position:p}){
  const front=smooth(-.087,.085,p.z);
  const a=1.69+.154*front-.031*smooth(.068,.092,Math.abs(p.x));
  return smooth(a,a+.024,p.y)
}
function style(s,rnd){
  const {guide,bow,normal:n,position:p}=s;
  const up=smooth(1.79,1.89,p.y),edge=hairline(s);
  const length=(.004+up*.02)*(.75+.47*rnd())*edge;
  comb.set(.22+.39*up,-.68+.03*rnd(),-.74+.13*Math.cos(p.x*134));
  comb.addScaledVector(n,-comb.dot(n)).normalize();
  guide.copy(comb).multiplyScalar(length).addScaledVector(n,length*.46);
  bow.copy(n).multiplyScalar(-length*.48);
  s.width=.00035+.00052*up;s.inset=.00011;
  s.turn=3+5*rnd();s.curl=.002*rnd();s.spread=.0013;s.separation=.027;s.tone=.1+.76*rnd()
}

function fibreLight(lights){
  const {key,rim,hemisphere}=lights;
  const dir=l=>({value:l.position.clone().sub(l.target.position).normalize()});
  const lux=(l,c=l.color)=>({value:new Color().copy(c).multiplyScalar(l.intensity/Math.PI)});
  return {uniforms:{mainDir:dir(key),mainLux:lux(key),edgeDir:dir(rim),edgeLux:lux(rim),
    skyLux:lux(hemisphere),groundLux:lux(hemisphere,hemisphere.groundColor)}}
}

function scatter(mesh,key,rim){
  if(!mesh?.visible)return;
  const u=mesh.material.uniforms;
  u.mainLux.value.copy(key.color).multiplyScalar(key.intensity/Math.PI);
  u.edgeLux.value.copy(rim.color).multiplyScalar(rim.intensity/Math.PI)
}

export function complexion(stage,body,head,lights,crop,guest){
  const material=body.material,look=new Vector3(),target=new Vector3();
  const grain=guest?null:stage.own(noiseMap(256,1658));
  const strands=guest?stage.own(new BoundFibres(body,head,fibreLight(lights),{
    guides:2064,followers:1,segments:6,blend:true,coil:true,mask:hairline,style,gloss:.78,
    dark:[.019,.009,.0054],lightest:[.151,.083,.045]})):null;
  material.customProgramCacheKey=()=>guest?'salt-mentor-1':'salt-commuter-1';
  material.onBeforeCompile=shader=>{
    const f='#include <opaque_fragment>',map='#include <map_fragment>';
    const normal='#include <normal_fragment_maps>',v='#include <begin_vertex>';
    if(!guest){
      shader.uniforms.grain={value:grain};
      shader.fragmentShader='uniform sampler2D grain;\n'+shader.fragmentShader.replace(f,adultEyes+f);
      return
    }
    shader.uniforms.gaze={value:look};
    shader.uniforms.saltKnit={value:new Vector4(158,167,.18,.066)};
    shader.vertexShader='varying vec3 origin;\n'+shader.vertexShader.replace(v,v+`
      origin=position;
      vec2 e=vec2(abs(position.x)-.032,position.y-1.765);
      float socket=(1.-smoothstep(.72,1.16,length(e*vec2(49.,74.))))*smoothstep(.07,.091,position.z);
      float target=.105-dot(e,e)*17.-.115*e.x;
      transformed.z+=max(.0,target-position.z)*socket;
    `);
    shader.fragmentShader='varying vec3 origin;\nuniform vec3 gaze;\n'+knitGLSL+shader.fragmentShader
      .replace(map,map+knit)
      .replace(normal,normal+`
        vec3 stitchN=normal;
        float fibre=knitRib(origin.xy,-vViewPosition,stitchN);
        normal=normalize(mix(normal,stitchN,shirt));
        diffuseColor.rgb*=1.+(fibre-1.)*shirt;
      `)
      .replace(f,guestEyes+f)
  };
  return (time,height,pixels,attention)=>{
    if(guest){
      if(attention)head.worldToLocal(target.copy(attention));else target.set(0,.112,1);
      const d=Math.max(.31,Math.hypot(target.x,target.z));
      look.set(clamp((target.x/d)*.008,-.0046,.0046)+.00031*Math.sin(time*3.7),
        clamp((target.y-.112)/d*.008,-.0027,.0027),body.morphTargetInfluences[0]);
      strands.detail=smooth(18,184,.2*pixels/height)
    }
    const {key,rim}=lights;
    scatter(strands?.mesh,key,rim);scatter(crop?.hair.mesh,key,rim);scatter(crop?.facial.mesh,key,rim)
  }
}
