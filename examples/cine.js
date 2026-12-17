import {ringReflectionGLSL,sphereReflections} from '../engine/studio-light.js';
import * as T from 'three';
import {createPortableStage} from '../engine/fallback.js';
import {CameraTrack,CameraHandoff,Director} from '../engine/director.js';
import {TimeTrack} from '../engine/time.js';
import {pickView} from '../engine/views.js';
import {optics} from './cine-optics.js';
import {Input,CameraRig} from '../engine/input.js';
import {Lighting} from '../engine/lighting.js';
import {SunCache} from '../engine/sun.js';
import {PanelLight} from '../engine/fixtures.js';
import {LocalLights} from '../engine/local-lights.js';
import {WeatherCycle,Snow} from '../engine/weather.js';
import {Physics} from '../engine/physics.js';
import {bakeImpacts,impactTimes,ImpactRings} from '../engine/impact-cues.js';
import {Mixer} from '../engine/audio.js';
import {CanvasClip,clipSupport} from '../engine/clip.js';
import {score,carillon} from './cine-score.js';
import {clamp,smooth,lerp,random,TAU} from '../engine/math.js';
import {morpho} from './cine-morpho.js';
import {atrium} from './cine-atrium.js';
import {clockwork,handWind} from './cine-clock.js';
import {inlays,paintedSky} from './cine-inlay.js';

const $=id=>document.getElementById(id),canvas=$('view');
const query=new URLSearchParams(location.search),native=query.has('native'),medium=matchMedia('(prefers-reduced-motion: reduce)');
const {stage,backend,caps,profile}=createPortableStage({canvas,measure:true,continuous:false,
  mode:query.has('low')?'low':'auto',adaptive:!native,antialias:false});
const {renderer,scene,camera}=stage,gpu=backend==='webgl2',low=!gpu||profile.name==='low';
if(native&&gpu){stage.maxPixels=2304000;stage.resize()}
const {sin,cos,PI}=Math,center=new T.Vector3(0,2.7,0),second=new T.PerspectiveCamera(43,1,.08,300);
if(gpu)renderer.info.autoReset=false;
camera.far=350;second.far=350;
const geometry=new Set(),materials=new Set();
function put(geo,material,parent=scene,count){
  const mesh=count?new T.InstancedMesh(geo,material,count):new T.Mesh(geo,material);
  geometry.add(geo);materials.add(material);parent.add(mesh);
  if(count)stage.own(mesh);
  return mesh
}

// A short deterministic recording, including actual contact events. Both
// branches use these same samples. No solver work while seeking or waiting.
const balls=[
  // radius, starting position, velocity, finish
  [.86,[0,1.79,.55],[0,3.14,.043],0],
  [.395,[-2.25,4.27,-.11],[-.27,2.4,.15],1],
  [.346,[2.39,3.42,-.49],[-.12,3.82,-.28],2],
  [.312,[-1.85,1.58,.08],[-.53,3.16,.47],3],
  [.222,[1.26,5.17,-.37],[.54,2.51,-.26],3],
  [.213,[2.69,2.48,.57],[-.57,2.64,.32],1],
  [.186,[-.54,5.45,.31],[.73,2.7,.32],2],
  [.253,[.91,1.03,-.83],[-.61,3.19,.25],1],
  [.163,[-2.45,3.09,-.34],[.51,2.85,.29],2],
  [.289,[1.79,1.2,.39],[.22,2.65,-.18],3],
  [.154,[-1.19,2.36,.71],[-.32,2.85,.32],1]
];
const hz=90,seconds=7;
const bakeStart=performance.now();
function bake(){
  const p=new Physics({hz,maxSteps:3,restitution:.54,friction:.29,threshold:1.55});
  p.add({shape:'plane'});
  for(let i=0;i<24;i++){
    const a=TAU*i/24;
    p.add({size:[1.28,.6,.16],position:[4.35*sin(a),.2,4.35*cos(a)],quaternion:[0,sin(a/2),0,cos(a/2)]})
  }
  const rng=random(90),bodies=balls.map(([radius,position,velocity],i)=>p.add({
    shape:'sphere',radius,position,velocity,mass:6*radius**3,linearDamping:.12,angularDamping:.32,
    angularVelocity:i?[(rng()-.5)*5,(rng()-.5)*6,(rng()-.5)*7]:[.34,-.6,.33]
  }));
  try{return bakeImpacts(p,bodies,{seconds,maxBytes:256*1024})}
  finally{p.dispose()}
}
const {poses,hits,dropped}=bake(),bakeMs=performance.now()-bakeStart;
stage.own(poses);

// A single weather curve ties light, sky, snow, surface water and wind sound
// together. The cloud advection clock runs much slower than the sun.
const weather=new WeatherCycle({duration:86400,haze:.00225,yaw:.261,keys:[
  {at:0,hour:17.42,cloud:.42,wind:.33},
  {at:.13,hour:18.55,cloud:.53,wind:.58},
  {at:.27,hour:21.45,cloud:.12,wind:.19},
  {at:.43,hour:4.85,cloud:.08,wind:.22},
  {at:.58,hour:7.15,cloud:.96,snow:.94,wind:1,wet:.9},
  {at:.73,hour:11.35,cloud:.73,snow:.19,wind:.67,wet:.47},
  {at:.86,hour:14.25,cloud:.25,wind:.4}
]});
const sun=gpu?stage.own(new SunCache({size:profile.shadowSize,span:16.5,depth:60,interval:Infinity,bias:.00038})):null;
const panel=gpu?new PanelLight({position:[-3.6,4.7,4.7],target:[0,2.5,0],up:[-.18,1,.26],
  width:1.31,height:3.64,power:8.1,color:0xffedd7}):null;
const spot=gpu&&!low?new LocalLights(1,{spot:true}).set(0,[6.7,9.2,-4],0xffd294,155,25,.45)
  .cone(0,[-6.3,-6.14,5.06],.138,.081):null;
const practical=spot?{header:panel.header+spot.header,apply:panel.apply+spot.apply,
  uniforms:{...panel.uniforms,...spot.uniforms}}:panel;
const light=gpu?stage.own(new Lighting({shadow:sun,exposure:1.1})):null;
const snow=gpu?stage.own(new Snow({count:low?750:2750,min:[-9,-6],max:[9,10],bottom:0,height:7})):null;
const fill=gpu?null:new T.HemisphereLight(0xfffaff,0x897260,.71);
const side=gpu?null:new T.DirectionalLight(0xffeed9,3.8);
if(gpu)scene.add(stage.own(light.sky()),snow.mesh);
else{scene.background=new T.Color(0x9caecc);scene.add(fill,side)}

// Analytical reflection of bright panels, stage and distant ridge. Extra
// roughness broadens highlights. No mirrored scene or per-sphere cubemap.
const polish={header:`
vec3 polished(vec3 r,float gloss){
  vec3 c=skyColor(r);
  float skyline=.09+.055*sin(13.*r.x+7.*r.z)+.018*cos(38.*r.z);
  float band=smoothstep(-.4,.02,r.y)*(1.-smoothstep(-gloss*.43,gloss*.37,r.y-skyline));
  c=mix(c,saltAir*.23,band);
  c=mix(c,saltHorizon*.26,smoothstep(.15,.83,-r.y));
  // Match the angular rhythm and height of the observatory in the
  // reflection lobes. Wide microfacet cones soften the brass mullions.
  float span=abs(fract(atan(r.x,-r.z)*2.228169-.33+.5)-.5);
  float row=smoothstep(.03,.07+gloss*.11,r.y+.14)*(1.-smoothstep(.24,.36+gloss*.14,r.y+span*span*.8));
  float pane=(1.-smoothstep(.27,.39+gloss*.22,span))*row;
  float flare=pow(max(0.,dot(r,saltSun)),8.);
  c=mix(c*.21,c*1.83+vec3(3.21,1.43,.39)*flare,pane);
  float bandLight=1.-smoothstep(.016,.03+gloss*.12,abs(r.y+.107));
  c+=vec3(.96,.41,.068)*bandLight*(.53+.47*cos(span*16.));
  c+=vec3(.017,.046,.09)*(1.-saltDay);
  c+=vec3(1.,.51,.21)*pow(max(0.,dot(r,vec3(-.86,.19,-.47))),26.)*.46;
  return c;
}
`,sample:'polished(R,rough)'};
function surface(color,roughness=.35,metalness=.5,opts={}){
  return gpu?light.surface({color,roughness,metalness,reflector:polish,wet:false,...opts}):
    new T.MeshStandardMaterial({color,roughness,metalness,side:opts.side??T.FrontSide,vertexColors:!!opts.vertexColors})
}
const charcoal=surface(0x162023,.39,.61),brass=surface(0xefaa50,.24,.89,{lamp:practical,grain:.11}),
  frost=surface(0x2a5759,.31,.52),edge=surface(0xbb772e,.26,.81,{lamp:panel}),
  line=surface(0xfde5cd,.32,.11,{emission:0xffb35d,intensity:3.25});
const ringNormalA=new T.Vector3(),ringNormalB=new T.Vector3(),machineCenter=new T.Vector3(0,3.57,-2.61);
const mirrored=low?polish:{
  uniforms:{ringAxisA:{value:ringNormalA},ringAxisB:{value:ringNormalB},rigCenter:{value:machineCenter}},
  header:polish.header+ringReflectionGLSL+`
uniform vec3 ringAxisA,ringAxisB,rigCenter;
vec3 machine(vec3 p,vec3 r,float gloss){
  vec3 c=polished(r,gloss);
  float cone=.68*gloss*gloss;
  if(r.y<-.01){
    float t=-p.y/r.y;
    float d=length(p.xz+r.xz*t);
    float spread=max(.035,cone*t);
    float stage=1.-smoothstep(6.7-spread,6.7+spread,d);
    vec3 floorTint=mix(vec3(.018,.056,.076),vec3(.091,.161,.16),saltDay);
    float theta=atan(p.z+r.z*t,p.x+r.x*t);
    float fold=abs(fract(theta*2.546479+.5)-.5);
    float petal=1.24+pow(max(0.,1.-fold*1.72),4.)*(1.17+.58*cos(8.*theta));
    float gilt=1.-smoothstep(.007,.03+spread,min(abs(d-petal),abs(d-3.54)));
    floorTint+=vec3(.38,.17,.047)*gilt*.045/(.045+spread);
    float rail=abs(d-4.47);
    floorTint+=vec3(1.3,1.,.72)*(1.-smoothstep(.03,.12+spread,rail))*.1/(.1+spread);
    c=mix(c,floorTint,stage);
  }
  c=mix(c,vec3(.12,.068,.025),saltRingHit(p,r,rigCenter,ringAxisA,3.22,.215,cone));
  c+=vec3(1.54,1.21,.85)*saltRingHit(p,r,rigCenter,ringAxisA,3.015,.042,cone);
  c=mix(c,vec3(.69,.31,.06),saltRingHit(p,r,rigCenter,ringAxisB,3.59,.094,cone));
  return c;
}
`,sample:'machine(P,R,rough)'};
const ceramic={reflector:mirrored,lamp:practical};
const coated=surface(0x073948,.235,.36,{...ceramic,
  paint:`
    float h=vUV.y;
    float f=noiseAt(vUV*.089)+.31*noiseAt(vUV*.34)+.07*noiseAt(vUV*1.95);
    float bands=.5+.5*cos(h*18.+f*4.+sin(vUV.x*18.85));
    float crack=1.-smoothstep(.0,.105+fwidth(f)*2.,abs(f-.64-.18*h));
    base=mix(vec3(.006,.013,.028),vec3(.016,.14,.12),.36*bands+.62*f);
    base+=vec3(.003,.051,.035)*crack;
    float lat=abs(fract(h*8.+.5)-.5);
    float lon=abs(fract(vUV.x*12.+.5)-.5);
    float grid=1.-smoothstep(.004,.012+fwidth(h)*8.,min(lat,lon));
    float belt=abs(h-.5);
    float strip=1.-smoothstep(.021,.022+fwidth(h),belt);
    float rim=1.-smoothstep(.001,.002+fwidth(h),abs(belt-.032));
    float tick=1.-smoothstep(.027,.073+fwidth(vUV.x)*96.,abs(fract(vUV.x*96.)-.5));
    vec2 polar=vec2(fract(vUV.x*6.+.25)-.5,(abs(h-.5)-.164)*3.24);
    float d=length(polar),theta=atan(polar.x,polar.y);
    float compass=.036+.166*pow(abs(cos(theta*4.)),9.)*(.71+.29*cos(theta*4.));
    float aa=max(.0014,fwidth(d));
    float needle=1.-smoothstep(compass-aa,compass+aa,d);
    float rimGold=1.-smoothstep(.004,.006+aa,abs(d-.176));
    float star=sat(needle*(.61+.36*sign(sin(8.*theta)))+rimGold);
    float filigree=1.-smoothstep(.002,.012+aa,abs(d-.117));
    float gold=sat(.64*grid+strip*(1.-tick*.77)+rim+.35*filigree+star);
    emit+=vec3(.69,.31,.05)*star;
    base=mix(base,vec3(.91,.42,.094),gold);
    metal=mix(metal,.92,gold);
    rough+=.038*f;
  `});
const finishes=[coated,surface(0xf8b565,.21,.94,ceramic),
  surface(0xffe6bc,.19,.3,ceramic),surface(0x114755,.2,.77,ceramic)];
const positions=balls.map(([r])=>new T.Vector4(0,0,0,r));
const sphere=new T.SphereGeometry(1,...(!gpu?[12,8]:low?[28,20]:[48,32]));
const bead=gpu?new T.SphereGeometry(1,...(low?[20,14]:[32,24])):sphere;
const orbs=balls.map(([r,,,m])=>{
  const ball=put(m?bead:sphere,finishes[m]);ball.scale.setScalar(r);return ball
});

const tiles=gpu?null:inlays(stage),colorSky=gpu?null:paintedSky(put);
if(tiles){coated.map=tiles.orb;coated.color.setHex(0xffffff)}
const insect=morpho({scene,put,surface,panel,gpu,low,sun,tiles});

// Machine the base and the suspended gimbal from bevelled lathe profiles.
const echoes=new ImpactRings(hits.filter(hit=>hit.position[1]<.93&&hit.speed>2));
const disks=sphereReflections(positions,{reflect:!low,color:[.31,.18,.063],accent:[.009,.058,.055],indices:[0,9]});
const platform=surface(0x14404a,.275,.48,{wet:true,lamp:spot,
  uniforms:{...disks.uniforms,rings:{value:echoes.rings}},
  fragmentHeader:disks.fragmentHeader+'uniform vec4 rings[3];',
  paint:`
    float r=length(P.xz);
    float ring=abs(fract(r*.68+.03)-.5);
    float etch=1.-smoothstep(.004,.004+fwidth(r)*.75,ring);
    float hub=1.-smoothstep(1.38,1.39,r);
    base=mix(base,vec3(.16,.18,.18),hub*.51);
    base*=1.-.72*etch;
    float st=atan(P.z,P.x)/6.283185;
    float joint=1.-smoothstep(.001,.002+fwidth(st)*12.,abs(fract(st*12.)-.5));
    base*=1.-joint*smoothstep(.04,.33,r)*.54;
    float grain=noiseAt(P.xz*1.25);
    rough+=.047*grain; base*=.98+.04*grain;
    float fold=abs(fract(st*16.+.5)-.5);
    float pick=pow(max(0.,1.-fold*1.72),4.);
    float ray=1.24+pick*(1.17+.58*cos(st*50.26548));
    float outline=1.-smoothstep(.007,.02+fwidth(r)*2.,abs(r-ray));
    float rosette=1.-smoothstep(.013,.022+fwidth(r),abs(r-3.54));
    float scale=sat(.73*outline+.78*rosette+.39*etch);
    base=mix(base,vec3(.68,.28,.039),scale);
    metal=mix(metal,.83,scale);
    emit+=vec3(.48,.195,.037)*scale*.47;
    for(int k=0;k<3;k++){
      vec4 echo=rings[k];
      float offset=abs(length(P.xz-echo.xy)-echo.z);
      float wave=1.-smoothstep(.016,.054+echo.z*.026,offset);
      emit+=echo.w*vec3(2.45,.884,.18)*(wave+.16*exp(-offset*7.));
    }
    if(r>3.74&&r<3.96){
      float i=abs(fract(st*120.)-.5);
      base=mix(base,vec3(.8,.35,.08),1.-smoothstep(.015,.052+fwidth(st)*123.,i));
    }
  `,
  shade:disks.shade});
if(tiles){platform.map=tiles.platform;platform.color.setHex(0xffffff)}
const box=new T.BoxGeometry(1,1,1);
function rim(parent,r,w,h,y,material,bevel=Math.min(w,h)*.19){
  const a=r-w*.5,b=r+w*.5,j=h*.5,k=bevel;
  const section=[[a,-j+k],[a+k,-j],[b-k,-j],[b,-j+k],[b,j-k],[b-k,j],[a+k,j],[a,j-k],[a,-j+k]];
  const mesh=put(new T.LatheGeometry(section.map(([x,y])=>new T.Vector2(x,y)),gpu?100:38),material,parent);
  mesh.position.y=y;return mesh
}
function ticks(parent,n,r,y,w,h,d,m){
  if(!gpu)return;
  const mesh=put(box,m,parent,n),temp=new T.Object3D();
  for(let i=0;i<n;i++){
    const a=TAU*i/n;
    temp.position.set(r*sin(a),y,r*cos(a));temp.rotation.y=a;
    temp.scale.set(w,h,d);temp.updateMatrix();
    mesh.setMatrixAt(i,temp.matrix)
  }
}
function foundation(){
  const drum=put(new T.CylinderGeometry(4.35,4.35,.72,gpu?100:38),platform);
  drum.position.y=-.36;
  rim(scene,4.38,.21,.53,.18,charcoal);
  rim(scene,4.39,.17,.041,.453,brass);
  rim(scene,4.47,.07,.031,.24,line);
  rim(scene,4.8,.56,.27,-.11,frost);
  rim(scene,5.08,.12,.17,-.18,edge);
  ticks(scene,96,4.78,.023,.042,.016,.32,charcoal);
  ticks(scene,24,4.78,.028,.093,.017,.54,edge);
  if(gpu){
    rim(scene,5.89,1.5,.4,-.54,charcoal);rim(scene,6.65,.18,.38,-.4,brass);
    ticks(scene,72,5.86,-.24,.31,.29,1.47,frost);
    ticks(scene,36,6.42,-.19,.21,.32,.23,charcoal);
    rim(scene,6.59,.07,.06,-.07,line)
  }
}
foundation();
const mounting=new T.Group(),dial=new T.Group();
mounting.position.copy(machineCenter);mounting.rotation.set(PI*.489,-.078,-.059,'YZX');
scene.add(mounting);mounting.add(dial);
const brace=new T.Group();
brace.position.copy(mounting.position);brace.rotation.set(1.505,0,.071,'ZXY');scene.add(brace);
ringNormalA.set(0,1,0).applyQuaternion(mounting.quaternion);
ringNormalB.set(0,1,0).applyQuaternion(brace.quaternion);
const advanceClock=(gpu?clockwork:handWind)({stage,low,mounting,dial,brace,rim,ticks,put,surface,panel,brass,edge,line,charcoal});
if(!gpu){
  rim(dial,3.19,.33,.31,0,brass);
  rim(dial,3.37,.11,.44,0,charcoal);
  rim(dial,3.055,.084,.396,0,edge);
  rim(dial,3.206,.148,.026,.156,charcoal);
  rim(dial,3.008,.022,.085,0,line);
  rim(brace,3.56,.127,.212,0,frost);rim(brace,3.66,.08,.168,0,edge)
}

// Generate a surrounding mountain chain from a ridge field. Its near slopes
// are geometry, including the snow line, so the two views have real parallax.
function landscape(){
  const rng=random(33),n=!gpu?120:low?220:425,m=!gpu?15:low?36:66;
  const heights=new Float32Array(128*128);
  for(let i=0;i<heights.length;i++)heights[i]=rng();
  function noise(x,z){
    const i=Math.floor(x),j=Math.floor(z);
    const u=smooth(0,1,x-i),v=smooth(0,1,z-j);
    const a=i&127,b=(i+1)&127,c=(j&127)*128,d=((j+1)&127)*128;
    return lerp(lerp(heights[c+a],heights[c+b],u),lerp(heights[d+a],heights[d+b],u),v)
  }
  const pos=new Float32Array(n*(m+1)*3),indices=[];
  let k=0;
  for(let j=0;j<=m;j++)for(let i=0;i<n;i++){
    const layer=Math.min(2,Math.floor(j*3/m)),q=j*3/m-layer;
    const r=layer===0?17+32*q:layer===1?49+45*q:94+87*q,theta=TAU*i/n;
    const x=r*sin(theta),z=-r*cos(theta);
    const peak=.76+.54*noise(x*.022,z*.022)-smooth(.75,1,cos(theta-.58))*.39;
    let u=x*.035,v=z*.035,amp=1,sum=0;
    for(let o=0;o<6;o++){
      const ridge=1-Math.abs(2*noise(u,v)-1);
      sum+=amp*ridge*ridge;
      amp*=.45;const tmp=u*1.77+v*1.03;
      v=v*1.77-u*1.03;u=tmp
    }
    // Break the near ridge into uneven spurs at bake time. The mesh budget
    // and draw count stay the same as for the more distant mountain bands.
    const spur=layer===0?noise(x*.093+12,z*.093-7)-.5:0;
    const band=q+.16*(noise(x*.05,z*.05)-.5)+.22*spur;
    const shape=smooth(.04,.71,band)*(1-smooth(.77,1.09,band));
    const h=layer===0?3.9:layer===1?11.8:26;
    const y=-8+shape*(7+h*peak*(.43+.56*sum)+2.65*spur);
    pos[k++]=x;pos[k++]=y;pos[k++]=z;
    if(j){
      const a=i+(j-1)*n,b=(i+1)%n+(j-1)*n;
      indices.push(a,b,a+n,b,b+n,a+n)
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.BufferAttribute(pos,3));g.setIndex(indices);g.computeVertexNormals();
  const rock=surface(0x415767,.91,.01,{reflector:null,shadow:false,reflection:.22,side:T.DoubleSide,
    paint:`
      vec3 face=normalize(cross(dFdx(P),dFdy(P)));
      N=normalize(mix(face,N,.83));
      vec2 uvRock=P.xz+vec2(.56,.85)*P.y;
      float a=noiseAt(uvRock*.007);
      float b=noiseAt((uvRock+P.yy*.37)*.036);
      float c=noiseAt(uvRock*.11);
      float ridge=a*.45+b*.33+c*.22;
      float slope=1.-sat(N.y);
      float altitude=P.y*.048-.31;
      float frost=smoothstep(.11,.24,altitude-.52*slope+.55*ridge);
      float strata=sin(14.*(P.y*.36+ridge*.27+.15*P.x));
      base=mix(base,vec3(.76,.81,.9),frost);
      base*=.42+.71*ridge+.057*strata;
      ao*=.68+.29*sat(altitude+ridge);
    `,shade:`
      float haze=smoothstep(36.,195.,dist);
      vec3 airFog=mix(vec3(.088,.185,.27),vec3(.45,.52,.62),haze);
      airFog*=mix(.12,1.,saltDay);
      color=mix(color,airFog,.24+.37*haze);
      float valley=noiseAt(P.xz*.0014+vec2(.52,.39))-.5;
      float mist=(1.-smoothstep(-2.,4.,P.y+ridge*2.35+valley*4.3))*.67;
      color=mix(color,saltAir*.69,mist);
    `});
  if(!gpu){
    const shades=new Float32Array(pos.length);
    for(let i=0;i<pos.length;i+=3){
      const h=smooth(-4,17,pos[i+1]),depth=smooth(22,140,Math.hypot(pos[i],pos[i+2]));
      const snow=smooth(4,17,pos[i+1])*Math.max(0,g.attributes.normal.getY(i/3));
      shades[i]=.32+depth+h*.71+snow*2.7;
      shades[i+1]=.42+depth+h*.58+snow*1.82;
      shades[i+2]=.57+depth+h*.52+snow*1.53
    }
    g.setAttribute('color',new T.BufferAttribute(shades,3));
    rock.vertexColors=true
  }
  put(g,rock);
  const sea=put(new T.CircleGeometry(185,64),surface(0xcfd7de,.96,.01,{shadow:false,side:T.DoubleSide,
    paint:`
      float puff=.48*noiseAt(P.xz*.003)+.31*noiseAt(P.xz*.011)+.21*noiseAt(P.xz*.045);
      base*=.53+.65*puff;
    `}));
  sea.rotation.x=-PI/2;sea.position.y=-6
}
landscape();
const motes=gpu?atrium({scene,stage,surface,light,sun,low,geometry,materials}):null;
for(const obj of [mounting,brace,...orbs])sun?.cast(obj);
const views=[{camera},{camera:second}],wide=[[0,0,.5,1],[.5,0,.5,1]],tall=[[0,0,1,.5],[0,.5,1,.5]];

const glass=gpu?optics({stage,light,spot,low,insect,orbs,mounting,views,aa:!query.has('noaa')}):null;

// Shot time always advances at normal speed. The world, the moving sky
// and the listener's sound-rate controls use three independent envelopes.
const splitAt=6,end=18,opening=[
  {at:0,world:.067,sound:.49},
  {at:1.9,world:.19,sound:.63,ramp:.72},
  {at:4.7,world:0,sound:.28,ramp:.65}
];
const clocks={
  day:new TimeTrack([...opening,
    {at:6.25,environment:15500,ramp:1},{at:11.5,environment:1,ramp:1},
    {at:12.45,world:.39,sound:.62,ramp:.54},{at:14.1,world:1,sound:1,ramp:.65}]),
  fall:new TimeTrack([...opening,
    {at:6.32,world:.115,sound:.42,ramp:.66},{at:11,world:.58,sound:.72,ramp:.75},
    {at:14.2,world:1,sound:1,ramp:.6}])
};
function shot(at,eye,look,focalLength,extra={}){
  return {at,eye,look,focalLength,curve:'paced',ease:'linear',...extra}
}
const target=[0,3.02,0],rest=[0,2.1,.72];
const open=shot(0,[-2.62,3.47,11.02],[-.19,3.02,.92],44);
const gatePose=shot(0,[5.83,4.12,10.72],[0,3.15,.85],29,{ease:'smooth'});
const tracks={
  start:new CameraTrack([
    open,shot(1.34,[-.57,3.15,10.81],[.12,3.23,.83],44.5),
    shot(2.6,[1.81,2.89,10.35],[.36,3.55,.97],46),
    shot(2.63,[-2.15,3.66,4.04],[-.73,3.94,1.84],36,{cut:true,roll:7}),
    shot(3.63,[-.39,3.51,4.88],[.17,3.85,1.58],39,{roll:2}),
    shot(4.29,[.93,3.67,5.46],[.18,3.87,1.71],34,{ease:'out',roll:-1}),
    {...gatePose,at:6}
  ]),
  day:new CameraTrack([
    gatePose,shot(2.6,[1.38,2.14,12.42],[0,3.24,.62],31),
    shot(5.3,[-4.53,3.02,10.74],[0,3.17,.82],32.5,{ease:'out'}),
    shot(7.21,[-6.3,3.85,10.52],target,28.5),
    shot(7.25,[3.64,1.04,6.42],[0,1.34,.7],31,{cut:true,ease:'smooth'}),
    shot(8.42,[.88,.96,6.8],[.08,1.47,.74],28.5),
    shot(9.2,[-1.64,.95,7.28],[.29,1.96,.94],26),
    shot(9.25,[2.55,7.27,9.7],[-.16,2.06,1.4],31,{cut:true,ease:'smooth'}),
    shot(10.11,[1.12,6.45,11.48],[-.81,2.67,1.93],28),
    shot(10.95,[-2.19,4.41,11.25],[.13,2.28,1.22],34),
    shot(12,[-3.4,3.19,11.42],rest,41)
  ]),
  fall:new CameraTrack([
    gatePose,shot(2.09,[-.46,5.95,9.8],[0,2.59,.66],29),
    shot(2.12,[1.39,3.98,4.92],[.08,1.02,.61],29,{cut:true,roll:4}),
    shot(4.9,[-2.8,1.02,5.9],[.16,1.16,.48],28,{ease:'out'}),
    shot(6.6,[-4.16,1.55,7.18],[.6,2.19,.89],26),
    shot(6.65,[-2.65,7.17,8.74],[.05,2.25,.88],29,{cut:true,ease:'smooth'}),
    shot(8.42,[2.62,5.65,11.9],[-.78,2.75,2.16],27),
    shot(9.65,[3.92,4.63,10.28],[.01,2.34,1.36],34,{ease:'smooth'}),
    shot(12,[-2.02,2.87,10.96],rest,39)
  ])
};
const steady=new CameraTrack([open]);
const shotCam=new T.PerspectiveCamera(42,16/9,.08,350),handoff=new CameraHandoff();
const io=stage.own(new Input(canvas,{label:'Kamera drehen, mit zwei Fingern zoomen'}));
const orbit={minDistance:5.35,maxDistance:18,damping:13,sensitivity:.005,
  collide:(from,to)=>{to.y=Math.max(.56,to.y)}};
const rig=new CameraRig(camera,{...orbit,target:center.clone()});
const overhead=new CameraRig(second,{...orbit,target:new T.Vector3(0,1.58,-.26)});
let motion=medium.matches,branch='day',split=false,controlSecond=false,recordRoute='';
function resetSecond(){
  second.position.set(-6.6,10.45,5.6);second.lookAt(overhead.target);
  overhead.sync();controlSecond=split
}
resetSecond();
let t=0,frame=clocks.day.sample(0),sky=weather.state,owner=true,override=false,free=false;
let started=false,ended=false,muted=false,lost=false,restoring=false,opened=false,dirtySun=true;
let looping=false,rewind=false,autoRoute='';
let cuts=0,impactCalls=0,actualViews=1,run=0,timeOfFirstFrame=0,lastWorld=NaN;
const basis=new T.Vector3(),desired=new T.Vector3();
function sceneTime(seconds,route){
  t=seconds;frame=clocks[route].sample(seconds);
  poses.sample(frame.world.time);
  for(let i=0;i<orbs.length;i++){
    const o=orbs[i];poses.read(i,o.position,o.quaternion);
    positions[i].set(o.position.x,o.position.y,o.position.z,balls[i][0])
  }
  insect.pose(frame.world.time,orbs[0].position,motion);
  if(glass?.mode===5&&!insect.guest.visible){glass.select(0);focusLabel()}
  motes?.(t,frame.world.time,motion,insect.puppet.position);
  dial.rotation.y=.27+frame.world.time*.47;
  sky=weather.sample(frame.environment.time,light,motion?0:t+frame.environment.time*.0016);
  advanceClock(frame.world.time,motion?17.42:sky.hour,motion?1:frame.environment.scale);
  if(gpu){
    echoes.seek(frame.world.time,motion);
    ringNormalB.set(0,1,0).applyQuaternion(brace.quaternion);
    panel.power=lerp(6.65,8.35,sky.day);
    const u=light.uniforms;
    u.saltZenith.value.r*=.29;u.saltZenith.value.g*=.65;u.saltZenith.value.b*=.98;
    u.saltHorizon.value.b*=.79;u.saltHorizon.value.g*=.73;
    u.saltAir.value.r*=.45;u.saltAir.value.g*=.76;u.saltAir.value.b*=1.09;
    u.saltEnergy.value.r*=1.31;u.saltEnergy.value.b*=.8;
    const phase=t/snow.period%1;
    snow.update(((1+phase-snow.phase)%1)*snow.period,motion?0:sky.snow,sky.flow,stage.dimensions.y)
  }else{
    scene.background.copy(sky.horizon);colorSky(sky);
    side.position.set(-sky.sun.x,.55+sky.sun.y,.7);side.color.copy(sky.energy);
    side.intensity=1.1;fill.intensity=.33+.35*sky.day
  }
  if(motion)steady.sample(shotCam,0);
  dirtySun||=lastWorld!==frame.world.time;lastWorld=frame.world.time
}

// Bind each contact to the first instant the monotone world clock reaches it.
// Seeking restores active intervals, never the one-shot counter.
function collisionCues(track){
  const cues=[];
  for(const {hit,at,soundScale} of impactTimes(track,hits,splitAt,end)){
    const pitch=soundScale*(.61+hit.speed*.04);
    cues.push({at,sound:'contact',duration:.25/pitch,
      options:{position:hit.position,refDistance:5,volume:Math.min(.6,.063*hit.speed),pitch},
      fire(){impactCalls++}})
  }
  return cues
}
function continuation(route){
  const day=route==='day',collisions=collisionCues(clocks[route]),at=collisions[0]?.at??8;
  return {duration:end-splitAt,camera:tracks[route],sample:seconds=>sceneTime(seconds+splitAt,route),
    cues:[{at:.16,sound:day?'pressure':'brake',duration:1.35,options:{volume:.45}},
      carillon(1.6,day?.74915:.8909,.36),...collisions,carillon(8.43,1.12246,.56)],
    captions:[{at:.16,end:1.51,text:day?'[Ein Windstoß zieht vorbei]':'[Die Bremse löst sich]'},
      ...(day?[{at:3.64,end:5.58,text:'[Der Wind wird stärker]'}]:[]),
      {at,end:Math.min(11.9,at+2.55),text:'[Die Kugeln prallen auf die Plattform]'},
      {at:9.78,end:11.42,text:'[Die Spieluhr klingt aus]'}]}
}
const clips={
  start:{duration:splitAt,camera:tracks.start,sample:seconds=>sceneTime(seconds,branch),
    cues:[{at:.18,sound:'pressure',duration:1.35,options:{volume:.46}},
      carillon(1.58,1,.48),
      {at:2.63,sound:'brake',duration:1.4,options:{volume:.43,position:[1.55,3,0],refDistance:4}}],
    captions:[{at:.18,end:1.53,text:'[Luft zischt]'},
      {at:1.58,end:2.61,text:'[Eine Spieluhr setzt ein]'},
      {at:2.63,end:4.03,text:'[Eine Metallbremse greift]'}],
    gates:[{id:'route',at:splitAt,choices:{day:'day',fall:'fall'}}]},
  day:continuation('day'),fall:continuation('fall')
};
const d=new Director(clips,{camera:shotCam,
  onControl:enabled=>{owner=enabled},
  onCaption:text=>{$('captions').textContent=text;$('captions').hidden=!text},
  onCut:(_id,_t,reason)=>{
    if(reason==='cut')cuts++;
    glass?.cut();
    if(reason==='seek')dirtySun=true;
    if(reason!=='play')handoff.cancel()
  },
  onFinish:id=>{
    if(id==='start')return;
    ended=true;override=false;silence();
    rewind=looping&&!recordRoute
  }
});

// Local procedural sound only. No AudioContext until a user gesture.
// The signal meter precedes the browser's physical output.
let mix,ctx,meter,air,motor,meterData,peak=0,soundFailure='';
function silence(){
  if(!mix)return;
  mix.stopAll().pause();air=motor=null;peak=0
}
function sound(){
  if(lost||restoring||document.hidden||!caps.audio||soundFailure||muted&&!mix)return;
  try{
    if(!mix){
      ctx=new AudioContext({latencyHint:'interactive'});meter=ctx.createAnalyser();
      meter.fftSize=1024;meterData=new Float32Array(meter.fftSize);meter.connect(ctx.destination);
      mix=new Mixer({context:ctx,output:meter,maxVoices:10,maxStreams:0,bytes:1024*1024,
        wetGroups:['world','cinema'],onError:e=>{soundFailure=String(e)}});
      score(ctx,mix);
      d.mixer=mix;
      if(started&&d.running&&!d.waiting)d.seek(d.time)
    }
    mix.mute(muted).pause(false);
    mix.unlock().catch(e=>{soundFailure=String(e)});
    if(!air?.active)air=mix.play('wind',{group:'sky',loop:true,volume:.26,fade:.35,priority:3,occlusion:.15});
    if(!motor?.active)motor=mix.play('clock',{group:'world',loop:true,volume:.13,fade:.17,
      position:orbs[0],refDistance:7.5,priority:3});
  }catch(e){soundFailure=String(e);$('sound').disabled=true}
}
let audioOrigin,filmOrigin,clockKind,drift=0,syncSum=0,syncMax=0,syncCount=0;
function anchor(resuming=false){
  // resume() settles asynchronously. Keep the pre-resume source timestamp
  // if the context becomes active by the next frame.
  clockKind=ctx?.state==='running'||resuming&&ctx?.state==='suspended'?'audio':'wall';
  audioOrigin=clockKind==='audio'?ctx.currentTime:performance.now()*.001;
  filmOrigin=d.time
}
function tickClock(){
  if(lost||restoring||document.hidden||!d.running||d.paused||d.waiting)return;
  if((ctx?.state==='running')!==(clockKind==='audio'))anchor();
  const elapsed=(clockKind==='audio'?ctx.currentTime:performance.now()*.001)-audioOrigin;
  const target=filmOrigin+elapsed;
  d.advance(Math.max(0,target-d.time));
  if(!d.waiting&&d.running)drift=Math.max(drift,Math.abs(d.time-target))
}
let airLevel=-2,motorLevel=-2;
function listen(){
  if(!mix||mix.closed)return;
  const a=.15+.49*sky.wind,b=.19+.43*Math.sqrt(frame.world.scale);
  if(air&&Math.abs(a-airLevel)>.014){air.fade(a,.13).occlude(.45-.39*sky.wind);airLevel=a}
  if(motor&&Math.abs(b-motorLevel)>.014){motor.fade(b,.07);motorLevel=b}
  mix.update(camera,frame.sound.scale)
}

const press=(id,value)=>{const a=$(id);if(a.getAttribute('aria-pressed')!==String(value))a.setAttribute('aria-pressed',String(value))};
function label(id,text){const el=$(id);if(el.textContent!==text)el.textContent=text}
function two(n){return String(n).padStart(2,'0')}
function toClock(hour){const minutes=Math.floor(hour*60);return two(Math.floor(minutes/60))+':'+two(minutes%60)}
function info(){
  const m=stage.report(),hasRate=m.frame?.samples>8,fmt=x=>x==null?'n. v.':x.toFixed(2)+' ms';
  label('rate',hasRate?Math.round(m.fps)+' FPS':gpu?'WebGL 2':'Canvas');
  if(!$('data').hidden){
    label('data',[
      (gpu?'WebGL 2':'Canvas')+' · '+profile.name,
      'Ausgabe    '+Math.round(stage.width)+' × '+Math.round(stage.height),
      'Puffer     '+m.width+' × '+m.height,
      'CPU Ø      '+fmt(m.cpu?.mean),
      'GPU Ø      '+fmt(m.gpu?.mean),
      'Bild p95   '+fmt(m.frame?.p95),
      'Draws      '+m.draws,
      'Posen      '+(poses.bytes/1024).toFixed(1)+' KiB',
      'Welt       '+frame.world.time.toFixed(2)+' s',
      'Wetter     '+Math.round(frame.environment.scale)+'×',
      'Ton        '+frame.sound.scale.toFixed(2)+'×',
      'Stimmen    '+(mix?.report().voices??0)
    ].join('\n'))
  }
}
let scrubbing=false,restorePlay=false,holdUntil=0,displayTime=-1,immediate=false,freeFov=42,hud=-1;
function refresh(){
  const active=d.running&&!d.paused&&!d.waiting,ready=!started||ended;
  const mask=+started+2*ended+4*active+8*!!d.waiting+16*motion+32*free+64*owner+128*split+256*muted+512*controlSecond;
  if(mask!==hud){
    hud=mask;
    $('title').hidden=!ready||split;
    $('gate').hidden=!d.waiting;
    $('play').dataset.playing=String(active);
    $('play').dataset.waiting=String(!!d.waiting);
    $('play').title=d.waiting?'Zur Auswahl (Leertaste)':'Start oder Pause (Leertaste)';
    label('playtext',!started?'Film starten':ended?'Erneut starten':d.waiting?'Wahl treffen':active?'Pause':'Weiter');
    $('play').setAttribute('aria-label',$('playtext').textContent);
    label('subtitle',ended?'Film beendet. Drehe die Kamera oder starte neu.':
      motion?'Ruhige Ansicht ohne Kamerafahrten.':'Ein Flügelschlag. Zwei Wege durch die Zeit.');
    label('freeText',free&&!owner&&started?'Zur Filmkamera':'Freie Kamera');
    press('free',free);press('split',split);press('sound',!muted);
    $('free').disabled=owner||!started;
    $('focus').disabled=split;
    $('skip').disabled=ended;
    $('divider').hidden=$('marks').hidden=!split;
    if(split){
      label('primary',free?'01 · Frei':'01 · Film');
      $('marks').dataset.focus=controlSecond?'second':free?'first':'none'
    }
    canvas.style.cursor=free||split?'grab':'default'
  }
  label('hint',split?(free?'Ansicht ziehen · V wechselt die Tastatursteuerung':'Ziehe in Ansicht 02 zum Drehen'):
    free?(gpu&&!started?'Drehen durch Ziehen · Motiv antippen zum Fokussieren':'Ziehen zum Drehen · Scrollen zum Zoomen'):
    motion?'Reduzierte Bewegung':branch==='day'&&t>=6&&t<12.5?'Zeitraffer · Das Licht wandert':
    d.paused?'Film pausiert':frame.world.scale<.99?'Zeitlupe · Die Kamera fährt weiter':'Wiedergabe in Echtzeit');
  label('world',frame.world.scale.toFixed(2).replace('.',',')+'×');
  label('hour',toClock(sky.hour));label('lens',Math.round(viewLens())+' mm');
  if(t!==displayTime){
    displayTime=t;
    label('elapsed','00:'+two(Math.floor(t)));
    if(!scrubbing)$('seek').value=String(t);
    $('seek').style.setProperty('--progress',t/end*100+'%')
  }
}
function wake(grace=0){
  holdUntil=Math.max(holdUntil,performance.now()+grace);
  if(!lost)stage.request()
}
// Use the shot's fixed film gate even on a portrait screen, but the currently
// displayed field of view, including manual takeover and handoff.
function viewLens(){return .5*shotCam.getFilmHeight()/Math.tan(PI*camera.fov/360)}
function updateCamera(dt){
  const next=owner||override||!started;
  if(free!==next||immediate&&next&&!override){
    free=next;
    if(free){
      handoff.cancel();
      freeFov=override?camera.fov:shotCam.fov;
      if(!override){
        camera.position.copy(shotCam.position);camera.quaternion.copy(shotCam.quaternion)
      }else if(!motion&&!immediate)handoff.capture(camera,.22);
      camera.getWorldDirection(basis);
      const distance=camera.position.distanceTo(center);
      rig.minDistance=Math.min(5.35,distance);
      desired.copy(camera.position).addScaledVector(basis,distance);
      rig.target.copy(desired);rig.sync()
    }else handoff.capture(camera,motion||immediate?0:.53)
  }
  immediate=false;
  const aspect=stage.width/stage.height,tallView=aspect<=.8;
  const layout=tallView?tall:wide;
  views[0].rect=layout[0];views[1].rect=layout[1];
  const screenAspect=aspect*(split?(tallView?2:.5):1);
  const zoom=clamp(screenAspect/(split?1.26:.994),.34,1);
  // Sample once even if two cameras are visible. A drag belongs to the
  // view where it started, including when it crosses the divider.
  const interactive=free||split;
  if(io.paused===interactive)io.pause(!interactive);
  if(interactive)io.frame();
  if(free){
    if(!controlSecond)rig.update(io,dt);
    if(camera.zoom!==zoom||camera.fov!==freeFov){
      camera.fov=freeFov;camera.zoom=zoom;camera.updateProjectionMatrix()
    }
  }else{
    camera.position.copy(shotCam.position);camera.quaternion.copy(shotCam.quaternion);
    if(camera.fov!==shotCam.fov||camera.zoom!==zoom){
      camera.fov=shotCam.fov;camera.zoom=zoom;camera.updateProjectionMatrix()
    }
  }
  handoff.apply(camera,dt);
  if(split){
    if(controlSecond)overhead.update(io,dt);
    if(second.zoom!==zoom){second.zoom=zoom;second.updateProjectionMatrix()}
  }
}
function update(dt){
  if(rewind){
    const repeat=branch;
    start();autoRoute=repeat
  }
  tickClock();
  if(d.waiting&&(recordRoute||autoRoute))choose(recordRoute||autoRoute);
  updateCamera(dt);listen();refresh();
  if(stage.frame%15===0)info()
}
if(gpu){
  stage.use(()=>{
    sun.update(renderer,scene,light.uniforms.saltSun.value,center,t,dirtySun);dirtySun=false
  });
  stage.pass={main:glass.lens.main,render(){
    actualViews=glass.expose(t,branch,d.paused||d.waiting||ended,motion,split)
  }}
}
stage.afterDraw=()=>{
  // The driver can relink many shaders in the first restored draw. Keep
  // the timeline and the transport held until that draw actually returns.
  if(restoring&&!lost){
    restoring=false;
    $('status').hidden=true;
    suspend();anchor(true);wake(90)
  }
  if(!opened){
    timeOfFirstFrame=performance.now();
    if(snow)snow.mesh.visible=false;
    $('status').hidden=true;$('play').disabled=false;opened=true;canvas.dataset.ready='true';info()
  }
  if(!d.paused&&!d.waiting&&!ended&&clockKind==='audio'){
    const gap=Math.abs((ctx.currentTime-audioOrigin)-(d.time-filmOrigin))*1000;
    syncCount++;syncSum+=gap;syncMax=Math.max(syncMax,gap)
  }
  if(rewind||!d.paused&&!d.waiting&&!ended||handoff.active||performance.now()<holdUntil)stage.request()
};
stage.onResize=()=>{dirtySun=true;wake(50)};
function suspend(){
  if(!mix||mix.closed)return;
  mix.pause(!!(document.hidden||lost||restoring||d.paused||ended));anchor()
}
stage.onContext=flag=>{
  lost=flag;dirtySun=true;
  if(lost){
    restoring=true;
    $('status').hidden=false;label('status','Grafik wird wiederhergestellt …');
    suspend();glass?.cut()
  }else wake(100)
};
stage.onVisibility=()=>{suspend();anchor();if(!document.hidden)wake(40)};

function start(){
  rewind=false;autoRoute='';
  silence();started=false;sound();started=true;ended=false;branch='day';override=false;cuts=impactCalls=drift=0;run++;
  syncCount=syncSum=syncMax=0;stage.stats.reset();
  airLevel=motorLevel=-2;handoff.cancel();free=false;io.pause();resetSecond();
  d.play('start');anchor(true);wake()
}
function pause(flag){
  if(!started||ended){start();return}
  if(flag)tickClock();else sound();
  d.pause(flag);anchor(!flag);wake()
}
function choose(next){
  if(!d.waiting)return;
  branch=next;override=false;sound();d.pause(false);
  d.release('route',next);anchor(true);wake()
}
function seek(seconds){
  rewind=false;autoRoute='';
  const held=d.paused||!started||ended;
  const id=seconds<=splitAt?'start':branch,local=id==='start'?seconds:seconds-splitAt;
  started=true;ended=false;immediate=true;handoff.cancel();
  if(!d.running||id!==d.key)d.play(id,local);
  else d.seek(local);
  if(held)d.pause();
  anchor();wake()
}
function skip(){
  if(ended)return;
  started=true;override=false;free=false;immediate=true;handoff.cancel();
  if(d.key==='start')d.play(branch);
  d.skip();rewind=false;wake()
}
function toggleMute(){
  muted=!muted;
  if(!muted&&d.running&&!d.paused&&!mix){sound();anchor()}
  else mix?.mute(muted);
  refresh()
}
function cameraMode(){
  if(owner||!started)return;
  override=!override;controlSecond=false;
  if(override)canvas.focus({preventScroll:true});
  wake(620)
}
function focusLabel(){
  const names=['Auto','Falter','Kugel','Uhr','Perle','Gold'];
  label('focusText',names[glass.mode]);
  $('focus').dataset.locked=String(!!glass.mode);
  $('focus').setAttribute('aria-label','Fokus wechseln, aktuell '+names[glass.mode]);
  wake()
}
const events=new AbortController();
const on=(el,event,handler,options={})=>el.addEventListener(event,handler,{...options,signal:events.signal});
on($('play'),'click',()=>{
  if(d.waiting)$('day').focus({preventScroll:true});
  else pause(!d.paused)
});
on($('restart'),'click',start);
on($('loop'),'click',()=>{
  looping=!looping;press('loop',looping);
  if(!looping){rewind=false;autoRoute=''}
});
if(glass){
  $('focus').hidden=false;
  label('routeHint','Ziehe zum Drehen. Tippe dein Motiv an, um es scharf zu stellen.');
  on($('focus'),'click',()=>{glass.select(glass.mode>=3?0:glass.mode+1);focusLabel()});
  // A tap on an actual mesh selects its focus plane. Two fingers or a
  // camera drag cancel the candidate before pointer release.
  let aim=null;
  on(canvas,'pointerdown',e=>{
    aim=e.isPrimary&&!split&&e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.altKey?
      {id:e.pointerId,x:e.clientX,y:e.clientY}:null
  });
  const moved=e=>Math.hypot(e.clientX-aim.x,e.clientY-aim.y)>6;
  on(canvas,'pointermove',e=>{if(aim&&moved(e))aim=null});
  on(canvas,'pointercancel',()=>{aim=null});
  on(canvas,'pointerup',e=>{
    if(aim&&e.pointerId===aim.id&&!split&&!moved(e)){
      const rect=canvas.getBoundingClientRect();
      glass.pick((e.clientX-rect.left)*2/rect.width-1,1-(e.clientY-rect.top)*2/rect.height);
      focusLabel()
    }
    aim=null
  })
}
on($('skip'),'click',skip);
on($('sound'),'click',toggleMute);
on($('day'),'click',()=>choose('day'));on($('fall'),'click',()=>choose('fall'));
on($('split'),'click',()=>{split=!split;controlSecond=split&&!free;wake(50)});
on($('free'),'click',cameraMode);
on($('fps'),'click',()=>{
  $('data').hidden=!$('data').hidden;$('fps').setAttribute('aria-expanded',String(!$('data').hidden));info()
});
on($('full'),'click',async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen()
  }catch{$('full').disabled=true}
});
on($('seek'),'pointerdown',()=>{
  scrubbing=true;restorePlay=started&&!ended&&!d.paused&&!d.waiting;
  if(restorePlay)pause(true)
});
on($('seek'),'input',e=>seek(Number(e.target.value)));
function endSeek(){
  if(!scrubbing)return;
  scrubbing=false;if(restorePlay&&!ended)pause(false);
  wake()
}
on(window,'pointerup',endSeek);on(window,'pointercancel',endSeek);
function focusView(e){
  if(e.type==='wheel'&&(free||split)&&!e.ctrlKey&&!e.metaKey&&!e.altKey)canvas.focus({preventScroll:true});
  if(!split||e.isPrimary===false||e.ctrlKey||e.altKey||e.metaKey)return;
  const r=canvas.getBoundingClientRect();
  controlSecond=pickView(views,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height)===views[1]
}
on(canvas,'pointerdown',focusView);on(canvas,'wheel',focusView,{capture:true,passive:true});
on(canvas,'pointermove',e=>{if((free||split)&&e.buttons)wake(500)});
for(const type of ['pointerdown','pointerup','wheel','keydown','keyup'])on(canvas,type,()=>{if(free||split)wake(520)});
on(window,'keydown',e=>{
  if(!opened||restoring||$('clipDialog').open)return;
  if(recordRoute){if(e.code==='Escape')recorder?.cancel();return}
  if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
  if(e.code==='KeyV'&&split){
    controlSecond=!free||!controlSecond;canvas.focus({preventScroll:true});wake(50);return
  }
  if(e.code==='Space'&&e.target.tagName==='BUTTON')return;
  const action={Space:'play',KeyM:'sound',KeyC:'free',KeyB:'split',KeyE:'skip',KeyR:'restart',KeyF:'full',
    Digit1:'day',Digit2:'fall',KeyL:'loop',KeyQ:'focus'}[e.code];
  if(action&&!$(action).disabled&&!$(action).hidden){e.preventDefault();$(action).click()}
});
on(medium,'change',()=>{
  motion=medium.matches;handoff.cancel();
  if(d.running&&!d.waiting)d.sample();
  wake(60)
});

// Capture the original drawing buffer. HTML overlays and browser chrome are
// outside the video. No encoder or audio connection until the second click.
const dialog=$('clipDialog'),preview=$('preview'),download=$('download');
const support=clipSupport(canvas);
let recorder,clipURL='',resumeClip=false;
function releasePreview(){
  if(!clipURL)return;
  preview.pause();preview.removeAttribute('src');preview.load();
  download.removeAttribute('href');URL.revokeObjectURL(clipURL);clipURL=''
}
function showClip(view,message){
  $('clipSetup').hidden=view!=='setup';$('clipPreview').hidden=view!=='preview';
  $('clipProblem').hidden=view!=='problem';
  label('clipHeading',view==='setup'?'Film sichern':view==='preview'?'Vorschau':'Aufnahme beendet');
  if(message)label('clipProblem',message);
  if(!dialog.open)dialog.showModal()
}
function lockControls(lock){
  document.body.classList.toggle('capturing',lock);
  for(const node of document.querySelectorAll('main,header,footer'))node.inert=lock;
  $('recording').hidden=!lock;
  if(lock)$('stopClip').focus({preventScroll:true})
}
async function record(event){
  if(recordRoute||!dialog.open||$('clipSetup').hidden)return;
  const withAudio=$('clipAudio').checked,previousMute=muted,adaptive=stage.adaptive;
  recordRoute=$('clipDay').checked?'day':'fall';resumeClip=false;
  dialog.close();lockControls(true);stage.adaptive=false;
  let clip,problem;
  try{
    muted=!withAudio;start();
    if(withAudio&&(!mix||soundFailure))throw Error('audio');
    // A small phone view needs less bandwidth than native desktop output.
    const bitrate=Math.round(clamp(canvas.width*canvas.height*4.5,480000,6000000));
    recorder?.dispose();recorder=new CanvasClip(canvas,{videoBitsPerSecond:bitrate});
    clip=await recorder.start(event,withAudio?mix:undefined)
  }catch(error){
    problem=error.name==='QuotaExceededError'?'Das Video überschreitet 20 MiB. Nimm einen kürzeren Ausschnitt auf.':
      error.name==='InvalidStateError'?'Halte das Fenster während der Aufnahme in derselben Größe.':
      'Die Aufnahme ist fehlgeschlagen. Versuche es mit einem kleineren Bild oder ohne Spielton.'
  }finally{
    recordRoute='';stage.adaptive=adaptive;
    if(!events.signal.aborted){
      if(!ended&&!d.paused)pause(true);
      muted=previousMute;mix?.mute(muted);
      lockControls(false);wake()
    }
  }
  if(events.signal.aborted||document.hidden)return;
  if(problem)return showClip('problem',problem);
  if(!clip){$('save').focus({preventScroll:true});return}
  clipURL=URL.createObjectURL(clip.blob);
  download.href=preview.src=clipURL;
  download.download='schwebepunkt.'+clip.extension;
  label('clipInfo',clip.width+' × '+clip.height+' · '+clip.duration.toFixed(1).replace('.',',')+' s · '+
    (clip.bytes/1048576).toFixed(2).replace('.',',')+' MiB · '+(clip.extension==='webm'?'WebM':'MP4')+
    ' · '+(clip.audio?'Mit Spielton':'Ohne Ton'));
  showClip('preview')
}
// Canvas fallback has its own CPU resolution controller, which may change the
// buffer size during capture. Keep that route focused on interactive playback.
if(gpu&&support.supported&&typeof dialog.showModal==='function'){
  $('save').hidden=false;
  on($('save'),'click',()=>{
    if(recordRoute||dialog.open||!opened)return;
    resumeClip=started&&!ended&&!d.paused;
    if(resumeClip)pause(true);
    const soundAvailable=!!(support.audio&&caps.audio&&!soundFailure);
    $('includeSound').hidden=!soundAvailable;$('clipAudio').checked=soundAvailable&&!muted;
    $(branch==='day'?'clipDay':'clipFall').checked=true;
    showClip('setup')
  });
  on($('record'),'click',record);
  on($('stopClip'),'click',()=>recorder?.stop());
  on($('cancelClip'),'click',()=>recorder?.cancel());
  for(const id of ['closeClip','discard'])on($(id),'click',()=>dialog.close());
  on(dialog,'close',()=>{
    if(dialog.open)return;
    releasePreview();
    if(resumeClip){resumeClip=false;pause(false)}
    if(!recordRoute)$('save').focus({preventScroll:true})
  })
}
on(window,'pagehide',e=>{
  recorder?.cancel();releasePreview();
  if(dialog.open){resumeClip=false;dialog.close()}
  if(e.persisted)return;
  events.abort();recorder?.dispose();d.dispose();mix?.dispose();meter?.disconnect();
  if(ctx&&ctx.state!=='closed')ctx.close();
  for(const geo of geometry)geo.dispose();for(const m of materials)m.dispose();
  stage.dispose()
});
$('split').hidden=!gpu;$('sound').disabled=!caps.audio;$('full').hidden=!document.fullscreenEnabled;
d.play('start').pause();
// Submit the zero-density snow once with the first frame. Its shader and
// geometry are then ready before the short weather transition starts.
if(snow&&!motion)snow.mesh.visible=true;
// Ask the graphics driver to link the HDR scene and its actual output
// shaders together. If a browser cannot prewarm, the first draw still
// takes the normal renderer path.
function begin(){
  if(!stage.disposed)stage.start(update)
}
if(glass&&caps.parallelCompile)Promise.all([stage.warmup(),glass.lens.warmup(stage)]).then(begin,begin);
else begin();

// Read-only laboratory instrumentation, not a second playback interface.
export function cineFrame(){return stage.frame}
export function cineReport(){
  if(meter){
    meter.getFloatTimeDomainData(meterData);peak=0;
    for(const n of meterData)peak=Math.max(peak,Math.abs(n))
  }
  return {backend,profile:profile.name,motion,native,started,ended,paused:d.paused,waiting:d.waiting,free,branch,
    frameLimit:stage.pacer.fps,refreshMs:stage.pacer.refresh,recording:recorder?.state??'idle',lost,restoring,
    looping,autoRoute,focusMode:glass?.mode,samples:glass?.lens.main.samples,
    t,key:d.key,caption:d.caption,world:frame.world.time,rate:frame.world.scale,environment:frame.environment.time,
    weatherRate:frame.environment.scale,snow:sky.snow,wind:sky.wind,hour:sky.hour,daylight:sky.day,
    lens:viewLens(),focus:glass?.lens.focus,aperture:glass?.lens.aperture,subject:insect.puppet.position.toArray(),
    guest:insect.guest.visible?insect.guest.position.toArray():null,
    camera:camera.position.toArray(),quaternion:camera.quaternion.toArray(),
    second:second.position.toArray(),controlSecond,
    poses:orbs.map(o=>o.position.toArray()),bake:{ms:bakeMs,hz,seconds,dropped,frames:poses.count,
      bytes:poses.bytes,contacts:hits.length},timeOfFirstFrame,stage:stage.report(),frame:stage.frame,
    asleep:stage.remaining===0,views:actualViews,run,cuts,impactCalls,handoff:handoff.active,
    canvas:gpu?undefined:renderer.report(),
    audio:{state:ctx?.state??'idle',peak,muted,scale:mix?.scale??1,...mix?.report(),error:soundFailure,
      clock:clockKind,drift,syncCount,syncMax,syncMean:syncSum/(syncCount||1),
      origin:audioOrigin,offset:filmOrigin,time:ctx?.currentTime}}
}
