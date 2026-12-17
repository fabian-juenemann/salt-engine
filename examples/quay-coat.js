// This scene paints three tree lines and two waterfronts into one elevation atlas.
import {Color} from 'three';
import {random,TAU} from '../engine/math.js';
import {coatBands,coatBeads,createVehicleCoat,reflectedBankGLSL} from '../engine/vehicle-coat.js';

export function createCoatBeads(lean){
  return coatBeads({size:lean?128:256,name:'Kai · Klarlack'})
}

// A front elevation in each of five bands. Facades, the opposite harbour
// and the three rows of trees have distinct depths. The channels store red
// and blue reflectance, emissive intensity and coverage respectively.
// All samples are premultiplied so rooflines and twigs keep clean mip edges.
function elevations(lean){
  const w=lean?512:1024,rnd=random(1543);
  const {layer,rect,bar,finish}=coatBands(w,w/2);
  const shade=[9,14],cornice=[171,126],roof=[30,33],iron=[9,11],sun=[244,185,240];
  layer(0,.4375,144,33.6);
  // Same west edge, bay counts and stepped gables as QuayBlocks.
  const fronts=[
    [12,3,4,0,145,78],[15,3,5,1,81,27],[12,4,4,0,184,121],
    [10,3,3,1,77,32],[14,3,4,0,207,147],[12,3,3,2,114,42],
    [9,3,3,1,126,60],[13,4,4,0,149,137],[16,3,5,1,86,26],
    [11,3,3,0,193,119],[12,4,4,0,104,30]
  ];
  let edge=-68;
  for(const [id,[width,floors,bays,step,r,b]] of fronts.entries()){
    const x=edge+width*.5,pitch=3.45+.254*(id%3),top=4.117+floors*pitch;
    const stone=[r,b],bay=(width-1.457)/bays;
    rect(x,0,width,top,stone);
    if(step){
      for(let j=0;j<6;j++){
        const s=width-(width-(step===2?4:2))*(j+1)/6;
        rect(x,top+j*.82,s,.82,stone);rect(x,top+j*.82+.64,s+.35,.2,cornice)
      }
    }else{
      rect(x,top,width,2.4,roof);
      for(let j=0;j<bays;j++)rect(x+bay*(j+.5-.5*bays),top+.2,1.3,1.3,shade)
    }
    rect(x+width*.26,top+1.6,.9,2.67,[93,39]);
    rect(x,0,width-1.45,3.83,shade);
    for(let j=0;j<bays*2;j++){
      rect(x+(j+.5-bays)*bay*.5,.5,bay*.5-.19,2,[36,53,79+rnd()*114]);
      rect(x+(j+.5-bays)*bay*.5,2.14,bay*.5,.16,iron)
    }
    rect(x,2.97,Math.min(width*.6,5.5),.67,[76,63,109]);
    if([1,4,6,9].includes(id)){
      const n=Math.round((width-1.57)/.47);
      for(let j=0;j<n;j++)
        rect(x+.47*(j+.5-.5*n),2.44,.47,.44,j%2?[203,152,42]:id===4?[128,28]:[22,45])
    }
    for(const j of [4,top])rect(x,j-.08,width,.28,cornice);
    for(const d of [-1,1])rect(x+d*(width*.5-.42),0,.31,top,[113,95]);
    for(let j=0;j<floors;j++)for(let k=0;k<bays;k++){
      const px=x+(k+.5-.5*bays)*bay,y=4.48+j*pitch;
      const lit=rnd()<.48?52+174*rnd():0;
      rect(px,y-.08,1.86,2.39,cornice);rect(px,y,1.62,2.23,[14,31,lit]);
      rect(px,y, .11,2.24,roof);rect(px,y+1.44,1.71,.16,roof);
      rect(px,y-.21,1.88,.17,shade);
      if(step===0&&j===0&&k>0&&k<bays-1)rect(px,y+.55,bay*.91,.15,iron)
    }
    edge+=width
  }
  rect(0,20,4,9,cornice);rect(0,29,4.2,1.8,[49,74]);
  rect(0,23,3.33,3.46,[197,133,145]);rect(0,30,1,2.7,cornice);

  layer(.4375,.1875,480,60);
  for(let start=-234;start<234;){
    const width=12+15*rnd(),height=9+13*rnd(),x=start+.5*width;
    rect(x,0,width-.42,height,[73+42*rnd(),38+19*rnd()]);
    rect(x,height,width,2.71,roof);
    for(let i=0;i<4;i++)rect(x,height+2.7+i*.85,(width-.4)*(1-.24*i),1,roof);
    for(let j=3;j<height-1;j+=3.07)for(let k=start+2;k<start+width-1;k+=3.14)
      rect(k,j,1.5,2,[20,31,rnd()<.39?153:3]);
    start+=width
  }
  for(const x of [-186,-109,-58,-23,18,62,102,151,202]){
    const s=x===-109||x===62?-1:1;
    rect(x,6,1.8,24,iron);rect(x,14,9,4,[132,23]);
    bar(x-6*s,16,x+12*s,36,1.51,[132,39]);
    bar(x-6*s,16,x,29,.62,iron);bar(x+12*s,36,x,29,.67,iron);
    rect(x+12*s,18,.48,18,iron)
  }
  for(const x of [-141,130])for(let i=0;i<4;i++)rect(x+i*5,0,4.6,25+rnd()*8,[165,142]);
  rect(88,0,6,42,cornice);rect(88,42,3,8,roof);

  function tree(x,height,radius){
    const width=radius*.89;
    rect(x,0,.24,height*.76,[25,15]);
    for(let i=0;i<31+17*width;i++){
      const a=TAU*rnd(),r=Math.sqrt(rnd()),px=x+width*r*Math.cos(a);
      const py=height*(.73+r*Math.sin(a)*.247);
      if(i<6)bar(x,height*.32,px,py,.152,[29,21]);
      const green=24+61*rnd(),size=.23+.47*rnd();
      rect(px,py,size*1.52,size,[green,green*.44])
    }
  }
  // The waterfront centres near the crossing are on the pavement, the
  // others stand at the rail. Reproject each depth independently so the
  // storefronts do not slide sideways as a car approaches the crossing.
  layer(.625,.125,144,12);
  for(const group of [
    [-62.6,9.51,3.95],[-53.1,8.2,1.83],[-46.7,9.42,1.72],[-37.8,7.25,2.82],
    [-28.46,7.91,3.07],[16,8.5,1.4],[20.24,7.87,1.29],[39.22,9.02,1.58],
    [48.14,8.31,3.86],[54.62,7.2,2.73],[63.2,8.9,3.5]
  ])tree(...group);
  for(const side of [-1,1]){
    layer(side<0?.75:.875,.125,144,12);
    const trees=side<0?
      [[-64,8.2,3.55],[-56,6.7,2.4],[-49,8.7,1.43],[-44,9.3,1.69],[-32,8.3,3.62],[-24,7.2,2.54],
       [-18.7,7.5,1.21],[-7.05,6.36,2.26],[7.6,7.52,2.5],[16,8.9,1.53],[22.75,8.2,3.61],
       [31,7.6,2.93],[43.9,9.1,1.56],[47.6,9.33,1.46],[56.4,7.4,2.63],[64,8.64,3.23]]:
      [[-8.98,6.41,2.34],[9.1,7.22,2.28]];
    for(const group of trees)tree(...group);
    for(let x=-60;x<=60;x+=24){
      rect(x,0,.17,5.7,iron);rect(x,5.41,.63,.24,sun)
    }
    rect(-3.4*side,0,.16,5.8,iron)
  }
  return finish('Kai · Straßen und Speicher')
}

const reflections=`
#ifdef QC_CLOUDS
${reflectedBankGLSL}
// Intersect the same curved cloud bank as CloudSky. Only one filtered
// sample is needed here, as the finish integrates small-scale erosion.
uniform sampler2D qcBanks;
uniform vec4 qcBankShape,qcMotion;
uniform vec3 qcOffset,qcAir;
vec3 qcClouds(vec3 P,vec3 R,vec3 sky,float spread,float level){
  if(qcWeather.w<.001||R.y<=.01)return sky;
  vec3 layer=saltReflectedBank(qcBanks,P+qcOffset,R,qcBankShape,qcMotion,spread,qcWeather.w);
  float horizon=layer.x,body=layer.y,silver=layer.z;
  vec3 shade=qcAir*(.56+.24*silver);
  vec3 light=shade+qcEnergy*(.045+.171*silver)*(1.-.52*body);
  light=mix(light,shade*.81,qcWeather.y*.66);
  float opacity=level*smoothstep(.0,.12,qcWeather.w)*smoothstep(.0,.058,R.y)*body;
  return mix(sky,mix(qcHorizon,light,.2+.8*horizon),opacity);
}
#endif
vec3 qcSky(vec3 R){
  float up=clamp(R.y,0.,1.);
  float band=1.-smoothstep(.028,.155,abs(R.y-.10));
  float cloud=qcWeather.w;
  vec3 sky=mix(qcHorizon,qcZenith,sqrt(up));
  sky*=1.08+.31*band;
  sky+=qcEnergy*(.124*pow(max(0.,dot(R,qcSun)),12.)*(1.-cloud*.73));
  sky+=vec3(.034,.079,.151)*(.22+.58*up)*quayEvening;
  return mix(vec3(.108,.102,.093)*(.16+.84*qcWeather.z),sky,smoothstep(-.21,.04,R.y));
}
vec4 qcTrees(vec2 hit,float row,float span){
  if(hit.y<=.01||hit.y>=11.7||abs(hit.x)>=72.)return vec4(0.);
  vec2 uv=vec2(.5+hit.x/144.,row+hit.y/96.);
  float vis=smoothstep(.01,.22,hit.y)*(1.-smoothstep(10.,11.7,hit.y));
  vis*=1.-smoothstep(.45,.5,abs(uv.x-.5));
  float lod=clamp(log2(max(.01,span*QC_SCALE)),0.,3.2);
  return textureLod(qcStreet,uv,lod)*vis;
}
float qcStripe(float d,float radius,float width){
  return clamp((radius+width-abs(d))/(2.*width),0.,min(1.,radius/width));
}
vec3 qcExterior(vec3 P,vec3 R,vec3 sky,float spread,float level){
  // Intersect the street in world space. Explicit levels keep oblique
  // silhouettes stable even when adjacent rays hit different layers.
  float z=R.z<0.?-1.:1.;
  float invZ=1./max(.052,abs(R.z));
  float side=smoothstep(.04,.18,abs(R.z));
  bool houses=z<0.;
  float t=((houses?11.68:111.)-P.z*z)*invZ;
  vec2 hit=P.xy+R.xy*t;
  vec2 uv=houses?vec2(.5+hit.x/144.,hit.y/76.8):vec2(.5+hit.x/480.,.4375+hit.y/320.);
  float w=houses?33.6:60.;
  float inView=side*step(.01,t)*smoothstep(.0,.32,hit.y)*(1.-smoothstep(w-4.,w,hit.y));
  inView*=1.-smoothstep(.46,.5,abs(uv.x-.5));
  float daylight=.085+.915*qcWeather.z;
  float electricity=.035+quayEvening*2.08+.137*qcWeather.y;
  vec3 warm=vec3(1.,.594,.251);
  vec3 scene=sky;
  if(inView>.001){
    float scale=houses?QC_SCALE:QC_SCALE*.3;
    float span=(1.+.39*invZ)*spread*t;
    float lod=clamp(log2(max(.01,span*scale)),0.,4.);
    vec4 bank=textureLod(qcStreet,uv,lod);
    vec3 day=vec3(bank.r,mix(bank.r,bank.g,.63),bank.g);
    vec3 wall=day*daylight*vec3(1.09,1.08,1.24)+bank.b*warm*electricity;
    if(!houses)wall=mix(wall,sky*bank.a,.25);
    scene=sky*(1.-inView*bank.a)+wall*inView;
  }
  // Skip both tree layers for rays that clear the highest branches.
  if(side>.001){
    float spreadZ=spread*(1.+.3*invZ);
    t=((houses?7.42:7.52)-P.z*z)*invZ;
    vec4 twig=t>.01?qcTrees(P.xy+R.xy*t,houses?.75:.875,spreadZ*t):vec4(0.);
    if(!houses&&twig.a<.999){
      t=(12.96-P.z)*invZ;
      if(t>.01)twig+=qcTrees(P.xy+R.xy*t,.625,spreadZ*t)*(1.-twig.a);
    }
    vec3 plant=vec3(twig.r*.72,twig.r*1.14,twig.g)*daylight;
    plant+=warm*twig.b*electricity;
    scene=scene*(1.-side*twig.a)+plant*side;
  }

  // A low-angle reflection picks up wheel-height markings and the kerb.
  if(R.y<-.01){
    float floorTime=P.y/max(.018,-R.y);
    vec2 road=P.xz+R.xz*floorTime;
    float lateral=abs(road.y);
    float kerb=smoothstep(6.32,6.52,lateral);
    vec3 surface=mix(vec3(.072,.079,.084),vec3(.244,.220,.186),kerb)*daylight;
    // Match the centre lines, 5.1 m dash pitch and crossing in quay.js.
    float width=clamp(spread*floorTime,.022,.67);
    float dash=qcStripe(lateral-3.25,.067,width)*qcStripe(mod(road.x+2.55,5.1)-2.55,1.13,width);
    float paint=max(dash,max(qcStripe(lateral-.118,.051,width),qcStripe(lateral-6.16,.071,width)));
    if(abs(road.x)<5.2){
      float stop=qcStripe(road.x*sign(road.y)+4.25,.18,width)*qcStripe(lateral-3.17,2.97,width);
      float zebra=qcStripe(road.x,2.,width)*qcStripe(fract(road.y)-.5,.26,width)*qcStripe(lateral,5.95,width);
      paint=max(max(stop,zebra),paint*smoothstep(2.42,2.50,abs(road.x)));
    }
    float pool=quayEvening*(.26+.74*qcWeather.y);
    vec2 lamp=vec2(mod(road.x,24.)-12.,lateral-5.32);
    float warmth=pool/(1.+dot(lamp*lamp,vec2(.13,.62)));
    surface+=paint*(daylight+.22*pool)*vec3(.48,.44,.38)+vec3(.154,.091,.042)*warmth;
    scene=mix(scene,surface,smoothstep(.005,.086,-R.y));
  }
  // Facing the abutment at either end of the street.
  if(abs(R.x)>.16){
    float end=(68.1-P.x*sign(R.x))/abs(R.x);
    vec2 wallHit=P.yz+R.yz*end;
    float bridge=step(.02,end)*smoothstep(.0,.32,wallHit.x)*(1.-smoothstep(11.9,14.4,abs(wallHit.y)));
    float lintel=1.-smoothstep(.54,.94,abs(wallHit.x-5.73));
    float bars=1.-smoothstep(.05,.21,abs(fract(wallHit.y*.51)-.5));
    float gate=1.-smoothstep(7.7,8.85,wallHit.x);
    float opening=(1.-smoothstep(4.57,5.08,wallHit.x))*(1.-smoothstep(6.88,7.36,abs(wallHit.y)));
    vec3 girders=vec3(.064,.082,.08)*daylight*(.6+lintel+bars)*(1.-.86*opening);
    scene=mix(scene,girders,gate*bridge*(1.-smoothstep(24.,73.,end)));
  }
  return mix(sky,scene,level);
}

vec3 qcFixtures(vec3 P,vec3 R,float spread,vec3 behind){
  vec3 lamps=vec3(0.);
  if(R.y>.052){
    float t=(5.45-P.y)/R.y;
    vec2 p=P.xz+t*R.xz;
    float x=clamp(24.*floor(p.x/24.)+12.,-60.,60.);
    vec2 d=vec2(p.x-x,abs(p.y)-5.32);
    float fall=.07+min(2.,t*spread);
    float a=dot(d,d)/(fall*fall+.13);
    float warmth=.19+quayEvening*7.64+.196*qcWeather.y;
    lamps=vec3(1.,.6,.234)*warmth*(exp(-a*1.69)+.117*exp(-a*.138))/(1.+.46*fall*fall);
  }
  if(abs(P.x)<26.&&abs(P.x)>3.594&&P.x*R.x<0.){
    float s=sign(P.x);
    float t=(abs(P.x)-3.594)/max(.046,abs(R.x));
    vec2 at=P.yz+t*R.yz;
    float hue=quaySignal.g>quaySignal.r?-.426:quaySignal.g>.24?0.:.426;
    vec2 a=at-vec2(3.225,-6.95*s);
    vec2 b=at-vec2(4.943,-3.25*s);
    vec2 q=dot(a,a)<dot(b,b)?a:b;
    vec2 d=abs(q)-vec2(.698,.272);
    float blur=min(.575,.064+spread*t);
    float box=1.-smoothstep(-blur,blur,max(d.x,d.y));
    float bracket=qcStripe(at.x-5.656,.064,blur)*qcStripe(at.y+4.985*s,1.965,blur);
    float fade=1.-smoothstep(20.,26.,abs(P.x));
    lamps-=behind*(.87*max(box,bracket)*fade);
    q.x-=hue;
    float glow=dot(q,q)/(.048+blur*blur);
    lamps+=quaySignal*(5.6*exp(-1.6*glow)+.83*exp(-.173*glow))*box*fade/(1.+8.*blur*blur);
  }
  return lamps;
}

vec3 qcUnderpass(vec3 P,vec3 R,float spread){
  float t=(4.98-P.y)/max(R.y,.052);
  vec2 uv=abs(P.xz+t*R.xz);
  bool shortSpan=uv.x<82.;
  float row=shortSpan?3.25:7.;
  float gap=shortSpan?7.:4.;
  float pitch=shortSpan?71.5:85.;
  vec2 delta=abs(vec2((fract((uv.x-pitch)/gap+.5)-.5)*gap,uv.y-row));
  float blur=min(.69,.049+spread*t);
  vec2 edge=delta-(shortSpan?vec2(.66,.22):vec2(1.21,.155));
  float shape=1.-smoothstep(-blur,blur,max(edge.x,edge.y));
  float halo=exp(-dot(delta,delta)*.89);
  float visible=smoothstep(.035,.145,R.y)*smoothstep(66.,68.,uv.x)*(1.-smoothstep(115.,119.,uv.x));
  vec3 light=vec3(1.,.657,.344)*(3.24*shape+.303*halo)*visible;
  float wall=(1.-smoothstep(.06,.32,abs(R.y+.01)));
  return vec3(.034,.043,.058)+vec3(.154,.104,.052)*wall+light;
}

vec3 qcScene(vec3 P,vec3 R,float cover,float spread,float detail){
  vec3 tube=vec3(.049,.05,.058);
  vec3 outside=vec3(0.);
  if(cover<.999){
    outside=qcSky(R);
    if(detail>.001){
      #ifdef QC_CLOUDS
        outside=qcClouds(P,R,outside,spread,detail);
      #endif
      outside=qcExterior(P,R,outside,spread,detail);
      outside+=qcFixtures(P,R,spread,outside)*detail;
    }
  }
  if(cover<.001)return outside;
  if(detail>.001)tube=mix(tube,qcUnderpass(P,R,spread),detail);
  return mix(outside,tube,cover);
}
`;

// Preserve the tinted PMREM and headrests below a much sharper, colourless
// layer. The top reflection takes over at grazing angles. Under the bridge
// both the open sky and the direct sun transition to the tunnel luminaires.
const cabinPatches=new WeakMap();
const main=/void\s+main\s*\(\s*\)\s*\{/;
const mirrorHook=/\breflection\s*=\s*sky\s*\(\s*R\s*,[^;]+;/;
const cabinNames={
  qcSun:'saltSun',qcEnergy:'saltEnergy',qcHorizon:'saltHorizon',qcZenith:'saltZenith',
  quayEvening:'night',quaySignal:'roadLight',sky:'skyValue'
};
// Patch the QuayCars MeshStandardMaterial after its trim, emission and
// interior hooks. The owner includes the profile in customProgramCacheKey.
// update accepts seconds and a Weather state, or reads the Lighting clock.
export function createCoat({lighting,lean=false,sky}={}){
  const source=lighting?.uniforms??{};
  const bank=lean?null:sky?.uniforms;
  const clouds=!!(bank?.bankField?.value&&bank.bankShape&&bank.bankMotion&&bank.bankOffset);
  const extra={qcStreet:{value:elevations(lean)}};
  if(clouds)Object.assign(extra,{
    qcBanks:bank.bankField,qcBankShape:bank.bankShape,qcMotion:bank.bankMotion,qcOffset:bank.bankOffset,
    qcAir:source.saltAir??{value:new Color(.75,.82,.96)}
  });
  const flags=(clouds?'#define QC_CLOUDS 1\n':'')+'#define QC_SCALE '+(lean?'3.55556':'7.11111')+'\n';
  const base=createVehicleCoat({
    lighting,lean,uniforms:extra,
    projection:flags+'uniform sampler2D qcStreet;\n'+reflections,
    fields:{local:'vLocal',trim:'vTrim',seed:'vPatch.z',wet:'quayWet',evening:'quayEvening'}
  });
  const {patch,uniforms,update}=base;
  uniforms.qcWater.value.name='Kai · Klarlack';
  // Optional fallback for buildCockpit. Once before the first render, use
  //   cars.coat.patchCabin(cockpit)
  //   cockpit.mirrors.center.setTexture(feed)  // live camera takes priority
  //   cockpit.mirrors.center.setTexture(null)  // restore the projected view
  // The host unbinds a feed while rendering to it. The fallback projects
  // fixed scenery and animated lighting, without cars or pedestrians.
  function patchCabin(cockpit){
    if(!uniforms.qcStreet.value)throw new Error('Quay coat already disposed');
    let shader=cockpit;
    cockpit?.root?.traverse(o=>{
      if(o.material?.uniforms?.boundGlass)shader=o.material
    });
    const frag=shader?.fragmentShader,u=shader?.uniforms;
    if(!frag||!u?.boundGlass)return false;
    const previous=cabinPatches.get(shader);
    const original=previous?.result===frag?previous.original:frag;
    if(!mirrorHook.test(original)||!main.test(original))return false;
    // The cockpit already binds the sun, sky gradient, clock and signal.
    // Share their cells and keep the water tile out of the cabin shader.
    u.qcStreet=uniforms.qcStreet;u.qcWeather=uniforms.qcWeather;
    for(const k of ['qcBanks','qcBankShape','qcMotion','qcOffset','qcAir']){
      if(clouds)u[k]=uniforms[k];
      else if(previous&&u[k]===previous.uniforms[k])delete u[k]
    }
    if(previous?.result===frag&&previous.flags===flags){previous.uniforms=uniforms;return true}
    const library=reflections.replace(/\b(qcSun|qcEnergy|qcHorizon|qcZenith|quayEvening|quaySignal|sky)\b/g,
      token=>cabinNames[token]);
    shader.fragmentShader=original
      .replace(main,flags+'uniform sampler2D qcStreet;\nuniform vec4 qcWeather;\n'+library+'\n$&')
      .replace(mirrorHook,'reflection=qcScene(cabinP,R,smoothstep(66.,70.,abs(cabinP.x)),.011,1.);');
    cabinPatches.set(shader,{original,result:shader.fragmentShader,uniforms,flags});
    if(shader.isShaderMaterial)shader.needsUpdate=true;
    return true
  }
  function dispose(){
    uniforms.qcStreet.value?.dispose();uniforms.qcStreet.value=null;
    base.dispose()
  }
  return {patch,patchCabin,update,dispose,uniforms,key:lean?'lean':clouds?'sky':'full'}
}
