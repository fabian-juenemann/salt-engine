// Metres, +Z forward. From the driver's seat +X is the left side.
// The shell follows the three roof lines and deck crowns in quay-cars.js.
import {Color,DoubleSide,Group,Mesh,ShaderMaterial,Vector3,Vector4} from 'three';
import {
  panelFrame as frame,insetFrame as inset,panelInk as tint,panelBank,instrumentAtlas,DriveGauge
} from './instruments.js';
import {cabinLightGLSL,roadLightGLSL} from './cabin-light.js';

const {PI,abs,min,max,sin,cos,sqrt}=Math,TAU=2*PI;
const seat=[0,.046,.146],toe=[1.010,1.114,1.096],rise=[0,.018,.119];
const front=[.810,.795,.822],top=[.621,.650,.651],brow=[.366,.438,.469],height=[1.425,1.49,1.625];
const mix=(a,b,t)=>a+(b-a)*t,sat=x=>min(1,max(0,x));
const body=i=>i===1||i===2?i:0;

// f across the glass (-1 right to +1 left), v from the cowl to the roof.
// A shared sampling surface keeps the independent rain and wiper rig registered.
export function cockpitPane(style,f,v,out=new Vector3()){
  const i=body(style),crown=1-f*f,arch=sin(PI*v);
  return out.set(f*(mix(front[i],top[i],v)+.026*arch),
    mix(.910+rise[i]+.047*crown,height[i]-.036-.058*f*f,v),
    mix(toe[i]+.088*crown,brow[i]+.046*crown,v)+.022*arch)
}

const frontFace=frame(0,0,0);
const add=(a,x,y,z)=>[a[0]+x,a[1]+y,a[2]+z];
const between=(a,b,t)=>[mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)];
const trim=tint(0x282e34),black=tint(0x0d1116),voidMat=tint(0x06080c,8);
const hide=tint(0x333840,1),grain=tint(0x20232b,1),grip=tint(0x25282c,2);
const metal=tint(0xa6a7a5,3),smoke=tint(0x565e66,3),chrome=tint(0xc8d3dd,4);
const piano=tint(0x12161a,5),enamel=tint(0xffffff,6),bin=tint(0x0a1018,8);
const white=tint(0xc9d8db,9),amber=tint(0xff8944,9),red=tint(0xff432b,9);
const accent=tint(0xffffff,10),ribbon=tint(0xffffff,11),headliner=tint(0x575958,12);
const route=tint(0x0c1720,14),signalLamp=tint(0xffffff,15),badge=tint(0xffffff,16);
const pleat=tint(0xffffff,17),matte=tint(0x171b22,18),cut=tint(0x161b22,19);
const needlePaint=tint(0xff9a62,20),painted=tint(0xffffff,21);

const bank=(lean,capacity)=>panelBank({lean,capacity,indexCapacity:4*capacity,label:white});

const vertexShader=`attribute vec4 ink;
uniform vec4 readout;
uniform mat4 cabinPose;
uniform float driverRise;
varying vec3 vehicleP;
attribute vec2 mode;
varying vec3 cabinP,cabinN,part;
varying vec2 tile,finish;
varying vec4 tint;
void main(){
  vec3 local=position;
  if(mode.x==13.&&mode.y>=64.&&mode.y<=66.&&readout.x<100.)local.x+=.01273;
  vec4 p=modelMatrix*vec4(local,1.);
  cabinP=p.xyz;
  vehicleP=(p.xyz-cabinPose[3].xyz)*mat3(cabinPose)-vec3(0.,driverRise,0.);
  cabinN=mat3(modelMatrix)*normal;
  tile=uv;finish=mode;part=position;tint=vec4(ink.rgb*ink.rgb,ink.a);
  #ifdef CABIN_QUAY
  // On the navigation screen, project the live vehicle transform onto the quay.
  if(mode.x==14.){
    vec2 d=(uv-vec2(.5,.39))*vec2(132.,66.);
    part.xz=modelMatrix[3].xz-modelMatrix[0].xz*d.x+modelMatrix[2].xz*d.y;
  }
  #endif
  gl_Position=projectionMatrix*viewMatrix*p;
}`;
const fragmentShader=`uniform mat4 cabinPose;
varying vec3 vehicleP;
uniform float tunnelShade;
${cabinLightGLSL}
uniform float night,wet,finishStyle,saltExposure,saltEnvTurn;
uniform vec3 paint,trimLight,roadLight,saltSun,saltEnergy,saltHorizon,saltZenith;
uniform vec4 readout;
uniform sampler2D alphabet,leftGlass,rightGlass,centerGlass,displayImage,labelsImage;
uniform vec3 boundGlass,mirrorFlip;
uniform vec4 mirrorRect[3];
uniform bool hasDisplay,hasLabels;
#ifdef CABIN_ENV
  uniform sampler2D saltEnv;
  uniform float saltEnvPower,saltEnvMax;
#endif
varying vec3 cabinP,cabinN,part;
varying vec2 tile,finish;
varying vec4 tint;
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float hash(vec3 p){
  p=fract(p*.1031);p+=dot(p,p.zyx+31.71);return fract((p.x+p.y)*p.z);
}
vec3 sky(vec3 d,float rough){
  vec3 c=mix(saltHorizon,saltZenith,sqrt(sat(d.y)));
  c=mix(c,vec3(.12,.115,.104),smoothstep(.0,.32,-d.y));
  #ifdef CABIN_ENV
    vec2 uv=vec2(atan(d.z,d.x)*.15915494+.5+saltEnvTurn,asin(clamp(d.y,-1.,1.))*.31830989+.5);
    c=mix(c,textureLod(saltEnv,uv,rough*saltEnvMax).rgb*saltEnvPower,.83-.48*night);
  #endif
  return c;
}
float line(float dist,float width,float aa){return 1.-smoothstep(width-aa,width+aa,abs(dist));}
vec3 dial(bool tach){
  vec2 p=tile*2.-1.;
  float r=length(p),a=atan(p.x,p.y+.00001),u=.5+a/4.64;
  float aa=max(.008,.53*fwidth(r)),value=tach?readout.y/8000.:readout.x/160.;
  float face=.004+.009*sat(1.-r)+.018*sq(r);
  vec3 base=vec3(.64,.84,1.)*face;
  float whole=sat((.504-abs(u-.5))*180.);
  float major=abs(fract(8.*u+.5)-.5)*.58;
  float minor=abs(fract((tach?40.:32.)*u+.5)-.5)*(tach?.116:.145);
  float strong=line(major,.014,aa)*smoothstep(.717-aa,.717+aa,r);
  float fine=line(minor,.008,aa)*smoothstep(.81-aa,.81+aa,r);
  vec3 light=tach&&u>.78?vec3(1.,.092,.036):vec3(.72,.86,.92);
  vec3 hue=tach?vec3(1.,.35,.105):trimLight;
  float mask=whole*(1.-smoothstep(.90-aa,.90+aa,r));
  base+=light*max(strong,fine*.63)*mask*(1.35-.35*night);
  base+=light*.22*line(r-.94,.009,aa)*whole;
  float litArc=whole*(1.-smoothstep(value-.002,value+.002,u));
  base+=hue*litArc*(1.75*line(r-.94,.018,aa)+.22*line(r-.898,.053,.065));
  base+=vec3(.017,.026,.027)*line(r-.495,.006,aa);
  return base;
}
#ifdef CABIN_QUAY
// The road, quay edge, riverside path and turning islands are in metres.
// Use a borrowed screen texture for a different map or the host's own UI.
vec3 chart(){
  vec2 p=part.xz;
  float aa=max(.18,.5*length(fwidth(p)));
  vec2 grid=abs(fract((p+vec2(1.5,4.))/vec2(25.,17.))-.5)*vec2(25.,17.);
  float blocks=smoothstep(.72,2.,min(grid.x,grid.y));
  vec3 c=mix(vec3(.055,.094,.119),vec3(.019,.032,.046),blocks);
  c=mix(c,vec3(.012,.097,.171),smoothstep(14.-aa,14.+aa,p.y));
  c+=vec3(.045,.127,.096)*line(p.y-10.,1.9,aa);
  float b=smoothstep(83.,101.,abs(p.x));
  float d=abs(length(vec2(max(abs(p.x)-101.,0.),p.y))-mix(3.25,10.,b));
  c=mix(c,vec3(.103,.134,.15),line(d,3.8,aa));
  c=mix(c,trimLight*.91,line(d,.69,aa));
  c=mix(c,roadLight,line(length(p),2.2,aa));
  vec2 t=(tile-vec2(.5,.39))*vec2(2.,1.);
  float arrow=max(abs(t.x)+.43*t.y-.036,abs(t.x)*.39-t.y-.037);
  float soft=max(.002,length(fwidth(t))*.55);
  c=mix(c,vec3(.004,.012,.021),1.-smoothstep(.009-soft,.009+soft,arrow));
  c=mix(c,vec3(.98,1.12,1.33),1.-smoothstep(-soft,soft,arrow));
  return c;
}
#else
// Twin segmented bars display engine speed and road speed independently.
vec3 chart(){
  vec2 p=tile*vec2(2.,1.)-vec2(1.,.5);
  float aa=max(.002,.57*length(fwidth(p)));
  vec3 c=vec3(.008,.015,.022)+vec3(.012,.023,.037)*(1.-abs(p.y));
  float col=(p.x+.85)/1.70;
  float bands=(1.-smoothstep(.85-aa,.85+aa,abs(p.x)))*line(abs(p.y)-.119,.061,aa);
  bands*=line((fract(col*24.)-.5)*.071,.029,aa);
  bool rev=p.y>0.;
  float value=rev?readout.y/8000.:readout.x/160.;
  vec3 glow=rev?mix(trimLight,vec3(1.,.24,.037),smoothstep(.65,.85,col)):vec3(.30,.64,.91);
  c+=mix(vec3(.042,.063,.078),glow,1.-smoothstep(value-aa,value+aa,col))*bands;
  c+=vec3(.09,.127,.148)*line(abs(p.y)-.274,.006,aa)*(1.-smoothstep(.84,.86,abs(p.x)));
  return c;
}
#endif
float letter(float id){
  vec2 cell=vec2(mod(id,8.),floor(id/8.));
  return texture2D(alphabet,(cell+tile)/vec2(8.,6.)).r;
}
void main(){
  int kind=int(finish.x+.5);
  vec3 N=normalize(cabinN)*(gl_FrontFacing?1.:-1.);
  vec3 V=normalize(cameraPosition-cabinP),R=reflect(-V,N);
  float nv=sat(dot(N,V)),edge=sq(sq(1.-nv));
  float tunnel=tunnelShade;
  #ifdef CABIN_QUAY
    tunnel=max(tunnel,smoothstep(67.,83.,abs(cabinP.x)));
  #endif
  float dark=max(night,.87*tunnel);
  float day=(1.-dark)*(1.-wet*.22);
  float upper=.51+.49*N.y;
  float ao=tint.a;
  float light=(.23+.82*day)*(.49+.66*upper)*ao;
  vec3 base=tint.rgb;
  vec3 color=base*light;
  vec3 silk=vec3(.93,1.,1.08);
  if(kind==9||kind==11||kind==15||kind==20||kind==27){
    vec3 lamp=kind==11?trimLight:kind==15?roadLight:base;
    float power=kind==11?.22+.8*dark:kind==20?1.65:1.04+.56*day;
    if(kind==27)power=readout.w*(finish.y*2.-1.)>.5?1.62:.049;
    color=lamp*power;
  }else if(kind==13){
    float id=floor(finish.y+.5);
    if(id>=128.){
      #ifdef CABIN_QUAY
        if(hasDisplay)discard;
        id-=128.;
      #else
        discard;
      #endif
    }
    if(id>=64.){
      if(id==64.&&readout.x<100.)discard;
      id=id==67.?readout.z:mod(floor(readout.x/(id==64.?100.:id==65.?10.:1.)),10.);
    }
    float mask=letter(id);
    if(mask<.03)discard;
    color=mix(vec3(.007,.012,.017),base*(1.62+.38*day),mask);
  }else if(kind==14){
    color=hasDisplay?texture2D(displayImage,tile).rgb:chart();
    color=color*(.66+.48*day)+vec3(.016,.022,.032)*(.8+tile.y)*day;
  }else if(kind==16){
    if(!hasLabels)discard;
    vec4 mark=texture2D(labelsImage,tile);
    if(mark.a<.36)discard;
    color=mark.rgb*(.50+.59*day);
  }else if(kind>=22&&kind<=24){
    int i=kind-22;
    vec2 uv=vec2(mix(tile.x,1.-tile.x,mirrorFlip[i]),tile.y);
    vec3 reflection;
    if(boundGlass[i]>.5){
      uv=uv*mirrorRect[i].zw+mirrorRect[i].xy;
      if(i==0)reflection=texture2D(leftGlass,uv).rgb;
      else if(i==1)reflection=texture2D(rightGlass,uv).rgb;
      else reflection=texture2D(centerGlass,uv).rgb;
    }else{
      reflection=sky(R,.06)*(.20+.78*day);
    }
    color=reflection*vec3(.70,.86,.95)*(.98-.29*dot(tile-.5,tile-.5))+vec3(.009,.016,.026);
  }else if(kind==25||kind==26){
    color=dial(kind==25);
  }else if(kind==7){
    float p=tile.x*finish.y;
    float da=clamp(fwidth(p)*.49,.018,.5);
    float thread=line(fract(p)-.5,.345,da);
    color=mix(base,trimLight,.32)*light*thread*(.87+.47*sin(3.14159*tile.y))+.003;
  }else if(kind==8){
    color=base*(.4+.68*day);
  }else{
    bool chrome=kind==4,metal=kind==3||chrome;
    bool hood=kind==6||kind==21;
    float rough=metal?.265:kind==5?.16:hood?.245:.64;
    float glint=metal?.52:kind==5?.12:hood?.15:.033;
    if(kind==1||kind==2||kind==12){
      float g=hash(floor(part*630.))-.5;
      if(finishStyle>.5&&kind==1)
        base*=finishStyle<1.5?vec3(1.43,.89,.73):vec3(.75,1.16,1.03);
      float detail=sat(1.8-length(fwidth(part*585.))*.58);
      base*=1.+g*detail*.38;
      if(kind==2){
        vec2 uv=tile*vec2(257.,26.);
        uv.x+=.5*mod(floor(uv.y),2.);
        float d=length(fract(uv)-.5);
        float mask=1.-smoothstep(.13,.29,d);
        base*=1.-.78*mask*smoothstep(.32,.68,abs(sin(tile.x*6.283185)))*detail;
      }
    }
    if(kind==10)base=mix(trimLight,paint,.47);
    if(kind==17){
      float along=part.x+part.z;
      if(finishStyle<.5){
        float weave=sin((part.y+along)*580.)*sin((part.y-along)*580.);
        base=vec3(.065,.083,.101)*(1.+.26*weave*sat(2.-fwidth(along)*580.));
      }else if(finishStyle<1.5){
        float q=part.y*625.+1.8*sin(along*11.)+.66*sin(along*46.);
        base=vec3(.198,.09,.037)*(1.+sin(q)*.14+.068*sin(q*2.7));
      }else{
        float wave=sin(part.y*292.+2.*abs(sin(along*136.)));
        base=vec3(.093,.131,.126)*(1.+.09*wave);
      }
      rough=.39;glint=.074;
    }
    if(kind==19){
      float pos=tile.x*finish.y;
      float ridge=line(fract(pos)-.5,.175,max(.02,fwidth(pos)*.45));
      base*=.26+ridge*.95;
    }
    if(hood){
      base=paint*(kind==6?1.:.77);
      rough-=wet*.115;
    }
    float nl=max(0.,dot(N,saltSun));
    float lobe=pow(sat(dot(R,saltSun)),chrome?162.:hood?103.:25.);
    vec3 spec=vec3(.71,.81,.94)*(.12+.46*sat(R.y));
    if(metal||hood||kind==5)spec=sky(R,rough);
    float bar=sq(max(0.,1.-abs(R.y-.26)*7.8));
    spec+=vec3(.88,.90,.96)*bar*(metal?.8:.18);
    float reflectivity=glint+(1.-glint)*edge*(hood?.61:.27);
    vec3 daylight=saltEnergy*(1.-tunnel)*(.09+day*.91);
    vec3 ambient=base*silk*light;
    ambient+=base*daylight*nl*ao*(hood?.19:.046);
    color=ambient*(metal?.37:1.);
    color+=spec*mix(vec3(1.),base,metal?.68:0.)*reflectivity*ao*(.22+.78*day);
    color+=daylight*lobe*glint*(metal?.38:hood?.87:.065)*ao;
    vec3 bounce=vec3(.32,.47,.74)+.68*trimLight;
    float under=1.-sat(N.y*.44+.38);
    color+=bounce*(.001+.009*dark)*under*ao;
    float lamp=pow(max(0.,cos(cabinP.x*.64+cabinP.z*.16)),4.);
    color+=(vec3(1.,.60,.31)*(.004+.059*lamp)*(metal?.92:.33))*tunnel*upper;
    if(hood){
      #ifdef CABIN_QUAY
        color+=roadLight*sq(sat(1.-abs(cabinP.x)*.088))*(.02+.082*dark);
      #endif
      #ifndef LITE_CABIN
        vec2 bead=part.xz*82.;
        float drop=smoothstep(.79,.99,hash(vec3(floor(bead),.5)));
        color+=silk*drop*line(length(fract(bead)-.5)-.2,.06,.12)*wet*.12;
      #endif
    }
  }
  ${roadLightGLSL}
  gl_FragColor=vec4(max(color,vec3(0.))*saltExposure,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function surface(lighting,lean,quay){
  const u=lighting?.uniforms??{},box=value=>({value});
  const uniforms={
    saltSun:u.saltSun??box(new Vector3(-.57,.76,-.24).normalize()),
    saltEnergy:u.saltEnergy??box(new Color(3.2,2.95,2.4)),
    saltHorizon:u.saltHorizon??box(new Color(.83,.88,.92)),
    saltZenith:u.saltZenith??box(new Color(.31,.53,.76)),
    saltEnvTurn:u.saltEnvTurn??box(0),saltExposure:u.saltExposure??box(1),
    cabinPose:box(null),driverRise:box(0),tunnelShade:box(0),finishStyle:box(0),paint:box(new Color(0xb13b26)),trimLight:box(new Color(0x73ddfc)),
    roadLight:box(new Color(0)),readout:box(new Vector4(0,800,1,0)),night:box(0),wet:box(0),
    leftGlass:box(null),rightGlass:box(null),centerGlass:box(null),mirrorFlip:box(new Vector3(1,1,1)),
    boundGlass:box(new Vector3()),alphabet:box(instrumentAtlas('Kai \u00b7 Instrumentenschrift')),
    mirrorRect:box([0,1,2].map(()=>new Vector4(0,0,1,1))),
    labelsImage:box(null),displayImage:box(null),hasLabels:box(false),hasDisplay:box(false)
  };
  const defines=lean?{LITE_CABIN:1}:{};
  if(quay)defines.CABIN_QUAY=1;
  if(u.saltEnv?.value){
    defines.CABIN_ENV=1;uniforms.saltEnv=u.saltEnv;
    uniforms.saltEnvPower=u.saltEnvPower??box(1);uniforms.saltEnvMax=u.saltEnvMax??box(5.8)
  }
  return new ShaderMaterial({name:'Kai \u00b7 Innenraum',uniforms,defines,vertexShader,fragmentShader,
    side:DoubleSide,forceSinglePass:true})
}

const glassNames=['left','right','center'];
function mirrorSpec(i,index){
  const center=index===2,s=index===0?1:-1;
  const x=center?0:s*.91;
  const y=center?1.304+seat[i]:1.029+rise[i];
  const z=center?.318:.604+(toe[i]-1.01)*.65;
  const yaw=center?.284:(index===0?-.249:.436),tilt=center?-.128:.069;
  return {x,y,z,yaw,tilt,width:center?.222:.166,height:center?.066:.083}
}
function coach(i,lean){
  const g=bank(lean,lean?3584:6144),{patch,pad,face,strip}=g;
  const vec=new Vector3(),glass=(f,v)=>cockpitPane(i,f,v,vec).toArray();
  const sides=lean?14:28,across=lean?18:32;
  // Cowl, tapered hood, paired press lines and panel gaps. The near
  // edge folds under the windscreen, the far edge follows the wheel arch.
  function hood(f,v){
    const t=abs(f),start=toe[i]+.088*(1-f*f),z=mix(start+.008,2.25,v);
    const base=.965+rise[i]-.033*z-.015*z*z-.078*sat((z-1.42)/.83)**2;
    const rib=.017*Math.exp(-((t-.69)**2)/.0025)*sat(v*3.4)*sat((1-v)*4);
    const h=base+(1-f*f)*(.047+.033*sat((z-.8)/.7))+rib;
    const w=front[i]/.943-.118*sat((z-1.53)/.72)**2+.013*Math.exp(-((z-1.35)**2)/.096);
    return [f*mix(front[i],w,sat(v*5)),mix(.898+rise[i]+.047*(1-f*f),h,sat(v*6)),
      z-sat((z-1.66)/.59)**2*(.041+.141*f*f+.042*f**6),.66+.34*sat(v*7)]
  }
  patch(enamel,across,lean?10:17,(u,v)=>hood(2*u-1,v));
  for(const s of [-1,1]){
    patch(black,1,14,(u,v)=>add(hood(s*(.718+.005*u),v),0,.002,0));
    patch(painted,1,12,(u,v)=>add(hood(s,v),s*.035*u,-u*.058,0))
  }
  patch(black,across,1,(u,v)=>glass(2*u-1,.035*v));
  patch(grain,across,2,(u,v)=>between([.82*(2*u-1),.864+seat[i],.774],glass(2*u-1,0),v));
  // Continuous padded head rail, backing and outer window gaskets.
  patch(black,sides,1,(u,v)=>glass(2*u-1,1-v*.032));
  const lip=[[0,-.008,-.004],[0,-.03,-.032],[0,-.041,-.076],[0,-.033,-.124]];
  patch(headliner,sides,3,(u,v,a,b)=>{
    const p=glass(2*u-1,1),q=lip[b];
    return add(p,0,q[1],q[2])
  });
  patch(headliner,sides,5,(u,v)=>{
    const f=2*u-1,p=glass(f,1);
    return [p[0]+.021*v*f,p[1]-.033+.027*sin(v*PI),mix(p[2]-.124,-1.05,v),.74+.26*v]
  });
  for(const s of [-1,1]){
    const profile=[[-.014,-.008,.48],[-.006,-.022,1],[.007,-.040,.94],[.019,-.084,.69],
      [.033,-.099,.71],[.055,-.083,.98],[.061,-.045,.76]];
    patch(black,1,10,(u,v)=>add(glass(s*(1-.027*u),v),0,0,-.004));
    patch(headliner,profile.length-1,10,(u,v,a)=>{
      const [x,z,ao]=profile[a],p=add(glass(s,v),s*x,0,z);p[3]=ao;return p
    });
    patch(trim,1,10,(u,v)=>add(glass(s,v),s*(.047+.017*u),.005,-.098+.029*u));
    patch(grain,1,10,(u,v)=>add(glass(s,v),s*(.009+.003*u),.002,-.051-.009*u));
    // The upper door edge and B post remain visible during a shoulder check.
    patch(headliner,6,3,(u,v)=>{
      const p=glass(s,1);
      return add(p,s*(.064-.090*v+.025*u),-.032+.031*v+.017*sin(PI*u),mix(-.058,-1.19,u))
    });
    patch(grain,3,7,(u,v)=>{
      const p=glass(s,v);
      return [p[0]*.987-.033*s*sin(PI*u),p[1]-.03,-.147-.118*u-.028*v]
    });
    const tip=glass(s,.26),heel=glass(s,0);
    const sail=[s*.773,.92+rise[i],.67];
    face(trim,[heel,tip,sail,[.774*s,.825+rise[i],.66]]);
    patch(grain,2,1,(u,v)=>between([.762*s,.821+seat[i],.412+.35*u],
      between(sail,heel,u),v));
    const h=.925+rise[i],door=frame(s*.806,h,.01,-s*PI*.5);
    pad(door,grain,0,-.337,.01,1.56,.683,.058,.068,.015);
    pad(door,hide,.05,-.105,.056,1.45,.20,.042,.063,.029);
    pad(door,black,.05,.002,.023,1.43,.026,.008,.031,.003);
    pad(door,pleat,.10,-.133,.06,1.32,.058,.024,.016,.006);
    strip(door,ribbon,.10,-.165,.059,1.26,.0026);
    pad(door,matte,.25*s,-.138,.068,.228,.049,.024,.019,.004);
    pad(door,chrome,.252*s,-.131,.079,.168,.026,.012,.014,.006);
    pad(door,grain,.034*s,-.30,.118,.63,.094,.035,.109,.024);
    pad(door,smoke,.172*s,-.264,.122,.184,.023,.011,.016,.004);
    for(let k=0;k<4;k++)pad(door,black,.11*s+s*k*.041,-.261,.13,.033,.016,.004,.012,.003,1);
    const visor=frame(.294*s,height[i]-.061,.193,0,-1.34);
    pad(visor,headliner,0,0,0,.446,.173,.027,.02,.007);
    pad(visor,trim,-s*.032,0,.003,.218,.099,.009,.006,.003);
    pad(visor,headliner,-s*.032,0,.006,.211,.092,.008,.006,.003);
    strip(visor,smoke,-s*.032,-.034,.007,.065,.003)
  }
  patch(black,1,1,(u,v)=>[1.64*u-.82,.10,1.4*v-.69]);
  // Mirrors are opaque and share the cabin shader. No render target or pass
  // is created here. A host may supply independent camera feeds at any time.
  for(let k=0;k<3;k++){
    const {x,y,z,yaw,tilt,width:w,height:h}=mirrorSpec(i,k);
    const f=frame(x,y,z,yaw,tilt),center=k===2,s=k===0?1:-1;
    if(center){
      pad(f,trim,0,.031,-.018,.042,.093,.012,.03,.004);
      pad(f,black,0,.007,-.02,.108,.051,.015,.04,.008);
      pad(f,black,0,-.041,-.01,.028,.019,.005,.012,.003)
    }else{
      const mount=frame(.82*s,y-.035,z+.046);
      pad(mount,trim,0,0,0,.189,.046,.017,.089,.009);
      face(trim,[[s*.806,y+.023,z+.032],[s*.806,y-.09,z+.032],[s*.797,y-.12,toe[i]-.108]]);
      pad(f,enamel,0,.008,-.031,w+.039,h+.038,.049,.071,.023);
      pad(f,trim,0,-.019,-.021,w+.036,h*.81,.031,.078,.018)
    }
    pad(f,grain,0,0,-.008,w+.022,h+.022,.026,.033,.009);
    pad(f,piano,0,0,-.002,w+.009,h+.010,.021,.009,.003);
    pad(f,tint(0xffffff,22+k),0,0,0,w,h,.015);
    if(center){
      strip(f,black,0,-.037,.001,.076,.008);
      strip(f,accent,.026,-.037,.002,.004,.002)
    }
  }
  return g.geometry()
}

const dashboardFace=frame(.35,.808,.545,0,.26),dialOffset=.114;
const tickAngle=value=>(value-.5)*4.64;
function instrument(g,lean){
  const {pad,patch,strip,ring,disc,type}=g,f=dashboardFace;
  // A sculpted cowl projects past the face and wraps round the two dials.
  pad(f,grain,0,0,-.004,.429,.203,.081,.099,.017);
  pad(f,smoke,0,0,.001,.405,.182,.075,.016,.004);
  pad(f,bin,0,0,.004,.398,.175,.072,.008,.003);
  const brow=(t,d,h=0)=>{
    const x=(t-.5)*.436;
    const arch=.102-.049*(2*t-1)**6+.008*sq(sin(PI*(2*t-1)));
    return f(x,arch+h-.018*d,.051-.196*d)
  };
  patch(hide,lean?14:28,4,(u,v)=>brow(u,v));
  patch(grain,lean?14:28,1,(u,v)=>brow(u,0,-v*.012));
  patch(tint(0xb7af98,7,78),lean?14:28,1,(u,v)=>brow(u,.059+v*.007,.0008));
  for(let i=0;i<2;i++){
    const x=(i?1:-1)*dialOffset;
    disc(f,piano,x,0,.012,.075,.011,.003);
    ring(f,metal,x,0,.012,.070,[[.003,0,.38],[.002,.004],[0,.006],[-.001,.005],[-.003,.001,.32]]);
    disc(f,tint(0xffffff,i===0?25:26),x,0,.014,.0668,0,0,lean?8:15);
    for(let n=0;n<=8;n++){
      const a=tickAngle(n/8);
      type(f,String(i?n*20:n),x+sin(a)*.0405,cos(a)*.0405,.0147,i?.0089:.0102)
    }
    type(f,i?'KM/H':'X1000',x,-.021,.0147,.0069,white,.70);
    disc(f,smoke,x,0,.024,.0092,.007,.002,5);
    disc(f,black,x,0,.025,.0066,.002,.001,4);
    disc(f,metal,x,0,.0258,.0028,0,0,3)
  }
  pad(f,matte,0,0,.007,.082,.14,.012,.003,.001);
  type(f,[64,65,66],0,.028,.008,.038,white,.67);
  type(f,'KM/H',-.0135,-.001,.008,.0082);
  strip(f,smoke,0,-.012,.0078,.056,.0008);
  type(f,['D',67],.0145,-.001,.008,.0105,amber);
  for(const s of [-1,1]){
    const x=s*.03;
    const arrow=tint(0x67ffbc,27,s<0?1:0);
    strip(f,arrow,x,.051,.008,.011,.0031);
    g.face(arrow,[f(x+.007*s,.051,.008),f(x+.001*s,.057,.008),f(x+.001*s,.045,.008)])
  }
}
function sq(x){return x*x}

function vent(g,f,w,h,lean){
  const {pad,strip}=g;
  pad(f,metal,0,0,0,w,h,h*.29,.064,.003);
  pad(f,black,0,0,.0014,w-.006,h-.006,h*.24,.003,.001);
  pad(f,voidMat,0,0,.002,w-.014,h-.014,h*.19);
  const n=lean?3:5;
  for(let i=0;i<n;i++){
    const y=((i+.5)/n-.5)*(h-.015),span=w-.019-.011*(2*y/h)**2;
    pad(f,trim,0,y,.006,span,.0035,.001,.009,0,1);
    strip(f,smoke,0,y+.001,.0063,span-.005,.0008)
  }
  for(const s of [-1,1])strip(f,black,s*w*.31,0,.003,.003,h-.018);
  pad(f,piano,.009,0,.014,.031,.011,.003,.012,.001);
  pad(f,chrome,.009,.001,.0147,.028,.004,.001,.003,.0007,2)
}
function consoleDeck(g,lean){
  const {pad,strip,disc,type,ring,patch}=g,f=frame(-.036,.811,.475,.214,.174);
  pad(f,grain,0,0,-.004,.302,.163,.023,.106,.011);
  pad(f,metal,0,0,0,.29,.151,.018,.009,.003);
  pad(f,piano,0,0,.003,.283,.145,.016,.009,.003);
  pad(f,route,-.011,0,.0038,.241,.124,.006);
  type(f,'KAI 17',-.104,.050,.0048,.0076,[...white.slice(0,4),128]);
  pad(f,matte,.123,.033,.004,.02,.046,.008);
  disc(f,signalLamp,.123,.046,.0047,.0048,0,0,4);
  for(let i=0;i<3;i++)strip(f,white,.123,.017+.004*i,.0047,.010,.001);
  for(let i=0;i<2;i++){
    const y=-.006-.022*i;
    disc(f,trim,.123,y,.006,.008,.002,.0008,3);
    type(f,i?'-':'+',.123,y,.0064,.010)
  }
  // Two independent vent banks and a mechanical hazard switch.
  for(const sign of [-1,1])vent(g,inset(f,.079*sign,-.118,-.005),.116,.053,lean);
  pad(f,trim,0,-.118,-.005,.035,.051,.009,.028,.003);
  const outline=[[0,.011],[-.011,-.008],[.011,-.008]];
  for(let i=0;i<3;i++){
    const [x,y]=outline[i],[a,b]=outline[(i+1)%3];
    strip(inset(f,.5*(x+a),-.118+.5*(y+b),-.004,Math.atan2(b-y,a-x)),red,0,0,0,.022,.0017)
  }
  const climate=frame(-.025,.616,.452,.196,.32);
  pad(climate,grain,0,0,-.003,.283,.085,.029,.12,.006);
  pad(climate,piano,0,0,0,.274,.078,.024,.015,.006);
  for(const side of [-1,1]){
    const x=.097*side;
    disc(climate,smoke,x,0,.007,.034,.008,.002);
    const n=lean?42:88;
    patch(metal,n,1,(u,v,i)=>{
      const r=.030+(i%2?.0008:0),a=u*TAU;
      return climate(x+r*cos(a),r*sin(a),.007+.018*v)
    });
    disc(climate,chrome,x,0,.026,.0305,.003,.0015);
    disc(climate,black,x,0,.027,.028,.003,.002);
    type(climate,side<0?'21\u00b0':'20\u00b0',x,0,.0276,.013);
    for(const s of [-1,1])ring(climate,s<0?accent:red,x,0,.028,.024,
      [[-.001,0],[.001,0]],10,s<0?-2.13:.04,2.09)
  }
  for(let i=-1;i<=1;i++){
    pad(climate,trim,i*.038,.002,.006,.034,.022,.003,.007,.002,2);
    type(climate,['A/C','AUTO','MAX'][i+1],i*.038,.002,.0065,.0074)
  }
  strip(climate,ribbon,0,-.014,.005,.021,.0017)
}

function deck(lean){
  const g=bank(lean,lean?6144:9216),{patch,pad,strip,type}=g;
  const n=lean?26:44;
  const silhouette=[[.165,.715,.34],[.49,.576,.37],[.61,.530,.62],
    [.71,.515,.78],[.754,.502,.78],[.806,.513,.85],[.844,.545,.90],
    [.867,.580,.96],[.881,.657,1],[.887,.792,.9],[.891,.882,.71]];
  function edge(u,y,z,ao=1){
    const x=1.647*(u-.5);
    const scoop=Math.exp(-(((x-.35)/.201)**6));
    const bow=x*x;
    return [x,y-.025*bow+.011*scoop,z-.204*bow+.108*scoop,ao]
  }
  patch(hide,n,silhouette.length-1,(u,v,a,b)=>edge(u,...silhouette[b]));
  function band(material,y,z,width){
    patch(material,n,1,(u,v)=>edge(u,y+width*v,z))
  }
  band(black,.701,.492,.045);band(pleat,.709,.489,.028);
  band(metal,.738,.486,.003);band(ribbon,.703,.484,.0022);
  band(tint(0xbea68d,7,233),.817,.515,.00164);
  band(tint(0xbea68d,7,233),.812,.511,.00151);
  // Long demister ducts, thick enough to hold a highlight at shallow angles.
  for(const sign of [-1,1]){
    const p=frame(.384*sign,.889,.765,0,1.52);
    pad(p,black,0,0,0,.479,.039,.017,.007,.001);
    for(let j=0;j<3;j++)strip(p,trim,0,.008*(j-1),.001,.451,.0025);
    vent(g,frame(.663*sign,.775,.384,-.315*sign,.12),.155,.077,lean)
  }
  const shelf=frame(-.415,.746,.439,.184,.12);
  pad(shelf,pleat,0,0,0,.4,.083,.024,.04,.008);
  strip(shelf,ribbon,0,-.032,.001,.374,.002);
  strip(shelf,badge,0,.002,.001,.126,.032);
  const column=frame(.35,.718,.398,0,.15);
  pad(column,grain,0,0,0,.156,.108,.053,.173,.018);
  for(const s of [-1,1]){
    const paddle=inset(column,s*.128,.045,-.014,-s*.158);
    pad(paddle,smoke,0,0,0,.030,.11,.013,.013,.004);
    type(paddle,s<0?'-':'+',0,.038,.0006,.0102);
    const stalk=inset(column,s*.146,.047,-.030,s*.108);
    pad(stalk,black,0,0,0,.164,.019,.008,.034,.003);
    pad(stalk,trim,.051*s,0,.006,.091,.033,.012,.034,.005);
    for(let j=0;j<3;j++)strip(stalk,smoke,s*(.057+j*.017),0,.0064,.001,.024);
    type(stalk,s<0?'AUTO':'INT',.032*s,0,.0065,.0073)
  }
  instrument(g,lean);consoleDeck(g,lean);
  return g.geometry()
}

function steering(lean){
  const g=bank(lean,lean?3072:6144),{patch,pad,disc,strip,type}=g,f=frontFace;
  const n=lean?68:112,m=lean?10:17;
  function rim(a,b,extra=0){
    const c=cos(a),s=sin(a),flat=sat((-c-.79)/.21);
    const thumb=Math.exp(-sq((c-.315)/.17));
    const r=.181-.004*thumb;
    const tube=.0178+.0023*s*s+.0034*thumb+extra;
    const p=f(s*(r+tube*cos(b)),c*(r+tube*cos(b))+.013*flat*flat,
      tube*1.07*sin(b)+.003*thumb);
    p[3]=.85+.15*sin(b);return p
  }
  patch(grip,n,m,(u,v)=>rim(TAU*u,TAU*v));
  for(const a of [.87,2.14,TAU-2.14,TAU-.87]){
    patch(black,1,m,(u,v)=>rim(a+(u-.5)*.021,TAU*v,.00067))
  }
  patch(accent,3,m,(u,v)=>rim((u-.5)*.056,TAU*v,.00075));
  for(const edge of [2.28,2.55]){
    patch(tint(0xccb597,7,158),n,1,(u,v)=>rim(TAU*u,edge+.103*v,.00088))
  }
  // Spokes blend into the padded rim. The underside is a separate
  // dark return behind the brushed, forked lower bridge.
  for(const s of [-1,1]){
    patch(grain,6,5,(u,v)=>{
      const h=2*v-1,span=mix(.041,.022,u);
      const p=f(s*(.041+.132*u),.005-.018*u+span*h,.002+.03*(1-u)+.005*(1-h*h));
      p[3]=.70+.3*v;return p
    });
    patch(metal,7,3,(u,v)=>f(s*(.045+.125*u),-.032+.003*u-.008*sin(u*PI)+.008*v,
      .009+.026*(1-u)+.002*sin(PI*v)));
    patch(smoke,8,4,(u,v)=>{
      const p=f(s*(.013+.018*(1-u)+.018*v),-.04-u*.125,.004+.028*(1-u)+.006*sin(v*PI));
      p[3]=.61+.39*v;return p
    });
    patch(metal,8,2,(u,v)=>f(s*(.013+.018*(1-u)+.005*v),-.04-u*.125,.007+.029*(1-u)+.004*sin(v*PI)));
    const block=inset(f,s*.108,.004,.03,-.104*s);
    pad(block,metal,0,0,-.007,.085,.064,.023,.024,.004);
    pad(block,piano,0,0,-.004,.081,.060,.022,.005,.002);
    pad(block,trim,0,0,-.002,.073,.052,.017,.007,.002);
    disc(block,smoke,s*.008,.002,.001,.018,.005,.002,lean?4:6);
    disc(block,black,s*.008,.002,.003,.016,.005,.0015,lean?4:6);
    type(block,s<0?'SET':'OK',s*.008,.002,.004,.006);
    type(block,'+',s*.008,.020,.001,.0068);
    type(block,'-',s*.008,-.017,.001,.0068);
    type(block,s<0?'<':'>',s*.030,.003,-.001,.008);
    pad(block,black,-.021*s,.0005,.002,.014,.036,.006,.007,.0015,2);
    for(let i=0;i<5;i++)strip(block,smoke,-.021*s,-.006+i*.003,.0024,.01,.0012);
    strip(block,white,-.021*s,0,.0028,.009,.0013)
  }
  pad(f,black,0,0,.035,.163,.124,.055,.056,.009,lean?4:8);
  pad(f,metal,0,.003,.039,.159,.117,.05,.009,.003,lean?4:8);
  pad(f,grain,0,.003,.048,.155,.114,.048,.019,.008,lean?4:9);
  // Subtle crown on the horn pad and a recessed, optional custom insert.
  patch(hide,lean?12:22,lean?5:9,(u,v)=>{
    const a=PI*(u-.5),t=2*v-1;
    return f(.069*sin(a)*sqrt(1-.48*t*t),.003+.048*t,.0484+.004*cos(a)*(1-t*t))
  });
  type(f,'AIRBAG',0,-.028,.0517,.0053,smoke);
  strip(f,badge,0,.009,.053,.064,.016);
  return g.geometry()
}
function hand(lean){
  const g=bank(lean,16),f=frontFace;
  g.patch(needlePaint,2,2,(u,v)=>f((u-.5)*mix(.0038,.00145,v),mix(-.013,.058,v),.001*sin(PI*u)));
  g.patch(white,1,1,(u,v)=>f((u-.5)*.00065,.01+.045*v,.0013));
  return g.geometry()
}

const palettes=[0x5fd2ee,0xffbb75,0x78edc3],radii=[.339,.333,.367];
const safe=x=>Number.isFinite(x)?x:0;

/**
 * An optional car-local interior. Set root.matrix and root.visible on the host.
 * Camera eye [.35, 1.15 + seat height, -.19], forward +Z, pitch -.105 rad.
 * Display UV covers the entire console screen. A transparent 4:1 labels texture
 * fits the two nameplates. Mirror centers, normals and up vectors are car-local.
 * Pass quay:false for location-independent light and a telemetry display.
 * External textures are borrowed. No render pass, scene lights or DOM required.
 */
export function buildCockpit({scene,lean=false,lighting,quay=false,labels=null,display=null,wheelRatio=13.4}={}){
  const root=new Group(),material=surface(lighting,lean,quay),u=material.uniforms;
  u.cabinPose.value=root.matrixWorld;
  root.name='Kai \u00b7 Innenraum';root.visible=false;root.matrixAutoUpdate=false;
  root.userData.noBake=true;
  const shells=seat.map((_,i)=>coach(i,lean)),consoleGeometry=deck(lean);
  const rim=steering(lean),needle=hand(lean),assets=[...shells,consoleGeometry,rim,needle];
  function mesh(parent,name,geometry){
    const object=new Mesh(geometry,material);
    object.name=name;object.userData.noBake=true;parent.add(object);return object
  }
  const shell=mesh(root,'Body and Mirrors',shells[0]);
  const fascia=mesh(root,'Instrumententr\u00e4ger',consoleGeometry);
  const column=new Group();column.rotation.x=.242;root.add(column);
  const wheel=mesh(column,'Lenkrad',rim);
  const hands=['Drehzahl','Geschwindigkeit'].map((name,i)=>{
    const object=mesh(fascia,name,needle);
    object.position.fromArray(dashboardFace((i?1:-1)*dialOffset,0,.020));
    object.rotation.x=.26;return object
  });
  let closed=false;
  const mirrors={};
  for(let i=0;i<3;i++){
    const name=glassNames[i];
    mirrors[name]={
      center:new Vector3(),normal:new Vector3(),up:new Vector3(),width:0,height:0,
      // UV rectangle in a shared rear target, after optional reversal.
      // Call without arguments to use the whole image again.
      setViewport(x=0,y=0,w=1,h=1){
        if(!closed)u.mirrorRect.value[i].set(x,y,w,h)
      },
      setTexture(texture,flipX=true){
        if(closed)return;
        u[name+'Glass'].value=texture??null;
        u.boundGlass.value.setComponent(i,texture?1:0);
        u.mirrorFlip.value.setComponent(i,flipX?1:0)
      }
    }
  }
  function fit(i){
    shell.geometry=shells[i];fascia.position.y=seat[i];
    column.position.set(.35,.804+seat[i],.344);
    u.driverRise.value=seat[i];u.finishStyle.value=i;u.trimLight.value.setHex(palettes[i]);
    for(let k=0;k<3;k++){
      const m=mirrors[glassNames[k]],{x,y,z,yaw,tilt,width,height}=mirrorSpec(i,k);
      m.center.set(x,y,z);
      m.normal.set(sin(yaw)*cos(tilt),sin(tilt),-cos(yaw)*cos(tilt));
      m.up.set(-sin(yaw)*sin(tilt),cos(tilt),cos(yaw)*sin(tilt));
      m.width=width;m.height=height
    }
  }
  function setDisplay(texture){
    if(closed)return;
    u.displayImage.value=texture??null;u.hasDisplay.value=!!texture
  }
  function setLabels(texture){
    if(closed)return;
    u.labelsImage.value=texture??null;u.hasLabels.value=!!texture
  }
  const gauge=new DriveGauge();
  let style=-1;
  function update(frame={}){
    if(closed)return;
    const {color,steer,evening=0,rain=0,signal}=frame;
    const i=body(frame.style);
    if(style!==i){style=i;fit(style)}
    if(color!=null)u.paint.value.set(color);
    u.tunnelShade.value=sat(+frame.tunnel||0);
    u.night.value=sat(+evening||0);u.wet.value=sat(+rain||0);
    u.roadLight.value.setHex(signal==='green'?0x43f9b9:signal==='amber'?0xffb345:signal==='red'?0xff412a:0);
    const {kmh,rpm,glyph,turn}=gauge.update(frame,radii[i]),angle=safe(steer);
    u.readout.value.set(Math.round(kmh),rpm,glyph,turn);
    wheel.rotation.z=-angle*wheelRatio;
    hands[0].rotation.z=tickAngle(sat(rpm/8000));
    hands[1].rotation.z=tickAngle(min(1,kmh/160));
    root.matrixWorldNeedsUpdate=true
  }
  function report(){
    let meshBytes=0,triangles=0;
    for(const g of assets){
      meshBytes+=g.index.array.byteLength;
      for(const a of Object.values(g.attributes))meshBytes+=a.array.byteLength;
      if(g===shell.geometry||g===consoleGeometry||g===rim||g===needle)
        triangles+=g.index.count/3*(g===needle?2:1)
    }
    return {style,gear:gauge.gear,rpm:gauge.rpm,kmh:u.readout.value.x,wheel:wheel.rotation.z,draws:5,triangles,
      meshBytes,atlasBytes:u.alphabet.value.image.data.byteLength,visible:root.visible,closed}
  }
  function dispose(){
    if(closed)return;
    for(const name of glassNames)mirrors[name].setTexture(null);
    setDisplay(null);setLabels(null);closed=true;
    root.visible=false;root.removeFromParent();root.clear();column.clear();fascia.clear();
    for(const g of assets)g.dispose();
    u.alphabet.value.dispose();material.dispose()
  }
  setDisplay(display);setLabels(labels);update();scene?.add(root);
  return {root,update,mirrors,setDisplay,setLabels,report,dispose,geometries:assets}
}
