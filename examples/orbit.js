import * as T from 'three';
import {mergeSurfaceParts} from '../engine/static-surface.js';
import {Stage,settled} from '../engine/runtime.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {Input} from '../engine/input.js';
import {clamp,damp,lerp,random,smooth,TAU} from '../engine/math.js';
import {SunCache} from '../engine/sun.js';
import {FloatingOrigin,WorldPoint} from '../engine/origin.js';
import {Planet,Starfield} from '../engine/cosmos.js';
import {ScaleTrack} from '../engine/scale-track.js';

const $=id=>document.getElementById(id);
const show=(id,v)=>$(id).setAttribute('aria-pressed',String(v));
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),q=()=>new T.Quaternion(),u=value=>({value});
const params=new URLSearchParams(location.search);
const views=[...document.querySelectorAll('[data-view]')];
const worldRadius=6300000,orbitRadius=7800000;
const distances=[384400000,13900000,830000,7.8,.87,.062];
const zoomTrack=new ScaleTrack(distances.map((d,i)=>[i,d]),{log:[0]});
const zoomRow=new Float64Array(1);
const axisY=v(0,1,0),zero=v(),boltAngle=TAU/12;
const socket=v(.236*Math.cos(boltAngle),.236*Math.sin(boltAngle),.448);

const range=t=>zoomTrack.sample(t,zoomRow)[0];
function metres(m){
  const [n,unit]=m>=1000?[m/1000,'km']:m>=1?[m,'m']:[m*100,'cm'];
  return n.toLocaleString('de-DE',{maximumFractionDigits:n>=100?0:n>=10?1:2})+' '+unit
}

// One static mesh. The satellite, its optics and its controls belong to
// this example. All dimensions below are metres in the instrument frame.
function instrument(low){
  const parts=[],detail=low?64:112;
  const white=0,carbon=1,metal=2,foil=3,cell=4,lens=5,black=6,gold=7,steel=8,collar=9,cable=10,led=11;
  function add(g,k,x=0,y=0,z=0,rx=0,ry=0,rz=0){
    if(rx)g.rotateX(rx);if(ry)g.rotateY(ry);if(rz)g.rotateZ(rz);
    g.translate(x,y,z);
    parts.push({front:z,geometry:g,finish:k});return g
  }
  const box=(k,w,h,d,...args)=>add(new T.BoxGeometry(w,h,d),k,...args);
  const drum=(k,r,d,z,sides=detail,x=0,y=0,back=r,open=false)=>
    add(new T.CylinderGeometry(r,back,d,sides,1,open),k,x,y,z,Math.PI*.5);
  const ring=(k,inside,outside,z,x=0,y=0,n=detail)=>add(new T.RingGeometry(inside,outside,n),k,x,y,z);
  const torus=(k,r,d,z,x=0,y=0,n=detail)=>add(new T.TorusGeometry(r,d,low?5:8,n),k,x,y,z);
  const pipe=(k,r,...points)=>add(new T.TubeGeometry(new T.CatmullRomCurve3(points),points.length*(low?2:4),r,low?5:8),k);

  // An actual recessed hexagon with a chamfer that catches the sun. Keep
  // the creases at the six inner corners, smooth the outer turned rings.
  function fastener(x,y,segments){
    const layers=[
      [0,.438,0],[.0048,.438,1,black],[.0048,.4464,1,carbon],[.00565,.4475,1,metal],
      [.0117,.4475,0,steel],[.0134,.4468,0,steel],[.0141,.4456,0,steel],
      [.0141,.437,0,steel],[.0134,.4355,0,steel],[.0134,.431,0,carbon]
    ];
    const pos=[],nrm=[],id=[],index=[];
    for(let i=0;i<segments;i++){
      const a=i*TAU/segments,b=(i+1)*TAU/segments;
      const facet=(Math.floor(6*i/segments)+.5)*TAU/6;
      for(let j=1;j<layers.length;j++){
        const [r,z,hex]=layers[j-1],[s,h,cut,k]=layers[j];
        const slope=r===s?0:s-r;
        const offset=id.length;
        for(const [t,m,zz,isHex] of [[a,r,z,hex],[a,s,h,cut],[b,s,h,cut],[b,r,z,hex]]){
          const d=isHex?m/Math.cos(t-facet):m;
          const angle=hex&&cut?facet:t;
          pos.push(d*Math.cos(t),d*Math.sin(t),zz);
          const normal=v((z-h)*Math.cos(angle),(z-h)*Math.sin(angle),slope).normalize();
          nrm.push(normal.x,normal.y,normal.z);id.push(k)
        }
        index.push(offset,offset+1,offset+2,offset,offset+2,offset+3)
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
    g.setAttribute('normal',new T.Float32BufferAttribute(nrm,3));
    g.setIndex(index);g.translate(x,y,0);
    parts.push({front:.448,geometry:g,finish:new Uint8Array(id)})
  }

  // Foil-wrapped bus, longitudinal rails, connector banks and antenna.
  drum(foil,.556,.79,-.445,12);
  for(const z of [-.863,-.035]){
    drum(carbon,.574,.062,z,12);drum(white,.581,.026,z+.012,12)
  }
  drum(metal,.475,.13,-.94,12);
  for(let i=0;i<12;i++){
    const a=TAU*i/12,x=Math.sin(a),y=Math.cos(a);
    box(metal,.025,.02,.804,x*.554,y*.554,-.443,0,0,-a);
    box(carbon,.032,.066,.046,x*.507,y*.507,.006,0,0,-a);
    for(const z of [-.812,-.692,-.263,-.128])box(gold,.051,.035,.021,x*.555,y*.555,z,0,0,-a)
  }
  for(const side of [-1,1]){
    for(let i=0;i<6;i++)box(metal,.19,.018,.112,side*.341,-.05+i*.042,.055);
    box(carbon,.21,.122,.115,side*.22,-.325,.057);
    box(white,.19,.093,.027,side*.22,-.325,.12);
    for(let i=0;i<4;i++)drum(i===3?led:black,.012,.013,.142,12,side*(.161+i*.04),-.324);
    pipe(cable,.009,v(.24*side,-.354,.128),v(.39*side,-.3,.141),v(.50*side,-.117,.106),v(.45*side,.125,.064));
    pipe(gold,.007,v(.17*side,-.356,.126),v(.32*side,-.33,.16),v(.46*side,-.151,.12),v(.44*side,.225,.033))
  }
  for(const sign of [-1,1])pipe(metal,.019,v(-.16+sign*.16,.475,-.58),v(-.16,.736,-.547));
  drum(white,.245,.097,-.482,56,-.16,.742,.065,true);
  torus(metal,.245,.009,-.434,-.16,.742,60);
  drum(carbon,.057,.168,-.462,24,-.16,.742);
  for(let i=0;i<3;i++){
    const a=i*TAU/3+.13;
    pipe(metal,.006,v(-.16+.225*Math.cos(a),.742+.225*Math.sin(a),-.446),v(-.16,.742,-.327))
  }
  drum(gold,.032,.07,-.338,16,-.16,.742);

  // Four photovoltaic leaves with independent joints, braces and cables.
  for(const side of [-1,1]){
    add(new T.CylinderGeometry(.062,.062,.56,16),carbon,.74*side,0,-.416,0,0,Math.PI*.5);
    for(const x of [.593,.62,.74,.87])add(new T.CylinderGeometry(.076,.076,.022,20),gold,x*side,0,-.416,0,0,Math.PI*.5);
    for(const sign of [-1,1])pipe(metal,.013,v(.62*side,0,-.408),v(.908*side,.34*sign,-.407));
    pipe(cable,.012,v(.48*side,-.26,-.32),v(.73*side,-.185,-.34),v(.998*side,-.206,-.385));
    for(let i=0;i<2;i++){
      const x=side*(1.368+i*.977);
      box(carbon,.943,1.091,.039,x,0,-.416);
      box(cell,.902,1.046,.043,x,0,-.416);
      for(const s of [-1,1]){
        box(metal,.011,1.09,.047,x+s*.463,0,-.416);
        box(metal,.94,.013,.047,x,s*.538,-.416);
        box(gold,.057,.078,.056,x+.489*s,s*.37,-.416)
      }
    }
  }

  // Baffled objective, curved front glass, stepped retaining ring.
  drum(white,.365,.129,.072,48,0,0,.4);
  drum(carbon,.347,.12,.17);
  drum(foil,.325,.104,.263);
  for(let i=0;i<7;i++)drum(i%2?carbon:metal,.353-i*.004,.009,.145+i*.014);
  drum(metal,.308,.038,.325,detail,0,0,.323);
  drum(carbon,.281,.079,.379,detail,0,0,.309,true);
  for(const r of [.22,.233,.247])torus(gold,r,.004,.336);
  drum(black,.232,.054,.352,detail,0,0,.185,true);
  add(new T.SphereGeometry(.401,detail,low?10:21,0,TAU,0,.468),lens,0,0,.002,Math.PI*.5);
  for(let i=0;i<5;i++){
    const r=.177+i*.004,z=.369+i*.011;
    ring(carbon,r,r+.013,z);
    drum(black,r,.012,z-.006,detail,0,0,r-.004,true)
  }
  ring(carbon,.193,.283,.418);
  ring(collar,.201,.276,.425);
  for(const [k,r,d] of [[metal,.201,.003],[black,.21,.0018],[gold,.215,.001],[black,.261,.0012],[metal,.276,.004]])
    torus(k,r,d,.425);
  for(let i=0;i<12;i++){
    const a=i*TAU/12,x=.236*Math.cos(a),y=.236*Math.sin(a);
    const seg=i===1?detail:24;
    drum(black,.021,.002,.426,seg,x,y);
    drum(gold,.019,.005,.429,seg,x,y);
    torus(carbon,.016,.0018,.432,x,y,seg);
    fastener(x,y,i===1?(low?60:108):24)
  }
  // Start with the front layers to save fragment work at macro scale.
  return mergeSurfaceParts(parts,{dispose:true})
}

const probeVS=`
attribute float finish;
varying vec3 P,N;
varying vec2 vUV;
flat out int kind;
void main(){
  P=position;N=normal;vUV=uv;
  kind=int(finish);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const probeFS=`
uniform vec3 uSun,uNadir,uEye;
uniform sampler2D uGrain;
uniform highp sampler2DShadow saltDepth;
uniform highp sampler2DShadow closeDepth;
uniform mat4 closeMatrix;
uniform mat4 saltShadowVP;
uniform float saltShadowBias;
varying vec3 P,N;
varying vec2 vUV;
flat in int kind;
const float TAU=6.28318530718;
const float PI=3.14159265359;
float sq(float x){return x*x;}
float line(float u,float w){
  float f=max(fwidth(u),.0001);
  return (1.-smoothstep(w-f*.5,w+f*.5,abs(fract(u+.5)-.5)))*(1.-smoothstep(.2,.8,f));
}
vec3 environment(vec3 R,float rough){
  float earth=smoothstep(.57-.42*rough,.61+.42*rough,dot(R,uNadir));
  vec3 radiance=mix(vec3(.021,.031,.047),vec3(.29,.48,.68),earth);
  float strip=abs(dot(R,normalize(vec3(.03,1.,-.51))));
  radiance+=vec3(.67,.69,.76)*(.088+.4*earth)*exp(-strip*(32.-19.*rough));
  return radiance;
}
vec3 cameraGlass(vec3 V,vec3 n,vec3 R){
  // Concentric coatings, a nine-bladed aperture and a curved reflection
  // of the orbital horizon. The glass is opaque to the background pass.
  vec2 p=(P.xy-.016*V.xy)/.18;
  float r=length(p),angle=atan(p.y,p.x);
  float a=angle*9./TAU;
  float blades=cos((fract(a)-.5)*TAU/9.)*r;
  float iris=smoothstep(.294,.306,blades);
  float bands=.5+.5*cos(r*186.);
  vec3 interior=vec3(.007,.012,.018)*iris*(.48+.85*fract(a+.26*r));
  interior+=vec3(.013,.022,.03)*smoothstep(.61,.74,r)*bands;
  float rim=pow(1.-max(0.,dot(n,V)),2.);
  float blue=smoothstep(.54,.65,dot(R,uNadir));
  vec3 coating=.53+.47*cos(vec3(.3,1.8,3.8)+dot(n,V)*13.);
  vec3 c=interior+coating*vec3(.06,.12,.22)*(.17+rim*3.);
  c+=mix(vec3(.006,.011,.029),vec3(.12,.37,.45),blue)*(.58+rim);
  c+=vec3(.28,.64,1.)*exp(-abs(dot(R,uNadir)-.58)*74.);
  c+=vec3(.053,.21,.17)*exp(-sq((r-.609)*160.));
  c+=vec3(.17,.10,.46)*exp(-sq((r-.922)*120.));
  float sun=max(0.,dot(R,uSun));
  c+=vec3(.77,.95,1.)*(3.9*pow(sun,2300.)+.19*pow(sun,210.));
  c+=vec3(.013,.054,.047)*exp(-25.*length(p+.15*V.xy));
  return c*(1.-smoothstep(.9,1.12,r)*.7);
}
void main(){
  vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.),V=normalize(uEye-P);
  float radius=length(P.xy);
  vec2 uv=vec2(atan(P.y,P.x)/TAU,P.z);
  vec2 tex=P.xy+.44*P.z+vec2(.049,.064);
  vec3 g=texture2D(uGrain,tex*3.1).rgb-.5;
  vec3 base=vec3(.72,.74,.71);
  float metal=.04,rough=.39,ao=1.;
  if(kind==1){base=vec3(.036,.044,.051);metal=.67;rough=.34;}
  if(kind==2||kind==8){base=vec3(.67,.68,.69);metal=.94;rough=.22;}
  if(kind==3){
    vec3 folds=texture2D(uGrain,uv*vec2(1.13,.37)).rgb-.5;
    vec3 fine=texture2D(uGrain,uv*vec2(3.4,1.6)+folds.rg*.034).rgb-.5;
    n=normalize(n+folds*.85+fine*.55);
    base=vec3(.92,.44,.071)*(.91+.3*folds.r);
    metal=.96;rough=.26;
  }
  if(kind==4){
    vec2 grid=vUV*vec2(7.,8.);
    float bars=max(line(grid.x,.016),line(grid.y,.019));
    float thin=line(grid.x*12.,.051);
    float cell=.55+.45*cos(floor(grid.y)*17.+floor(grid.x)*8.15);
    base=mix(vec3(.009,.028,.088),vec3(.030,.064,.148),cell);
    base=mix(base,vec3(.18,.22,.33),thin*.65);
    base=mix(base,vec3(.44,.49,.51),bars);
    metal=.63;rough=.26;
  }
  if(kind==6){base=vec3(.004,.006,.009);rough=.63;ao=.53;}
  if(kind==7){base=vec3(.89,.46,.115);metal=.89;rough=.27;}
  if(kind==9){
    float angle=uv.x*144.;
    float longTick=1.-step(.25,abs(mod(round(angle)+3.,6.)-3.));
    float engraved=line(angle,.05)*smoothstep(.256-longTick*.005,.257-longTick*.005,radius);
    float marks=line(uv.x*48.,.2)*(1.-smoothstep(.221,.222,radius));
    base=mix(vec3(.23,.25,.27),vec3(.006,.009,.014),max(engraved,marks));
    metal=.84;rough=.42;
  }
  if(kind==10){base=vec3(.54,.046,.017);rough=.5;}
  if(kind==11)base=vec3(.1,.48,.59);

  // Local lathe marks stay attached to each socket, including across
  // switches of the floating origin.
  if(kind==8||kind==9||kind==7){
    float theta=TAU*round(12.*uv.x)/12.;
    vec2 local=P.xy-.236*vec2(cos(theta),sin(theta));
    float t=kind==9?radius:length(local);
    vec3 micro=texture2D(uGrain,tex*69.).rgb-.5;
    vec3 stria=texture2D(uGrain,vec2(atan(local.y,local.x)/TAU,t*74.)).rgb-.5;
    float grooves=line(t*4300.,.16);
    rough+=.063*grooves+.038*g.g+.085*micro.r+.044*stria.r;
    n=normalize(n+g*.044+micro*.064+vec3(normalize(local+vec2(.00001))*(grooves*.067+stria.g*.078),0.));
    base*=.98+.11*g.r-.18*grooves+.2*micro.g+.07*stria.b;
    if(kind==9)ao=1.-.72*(1.-smoothstep(.019,.028,length(local)));
  }
  if(P.z<.15&&P.z>-.038)ao*=.59+.41*smoothstep(.31,.43,radius);
  if(P.z<-.035&&P.z>-.847)ao*=.79+.21*smoothstep(.54,.83,radius);
  vec3 H=normalize(V+uSun),R=reflect(-V,n);
  float nl=max(0.,dot(n,uSun)),nv=max(.0001,dot(n,V));
  float nh=max(0.,dot(n,H)),vh=max(0.,dot(H,V));
  float a2=sq(rough*rough);
  float D=a2/(PI*sq(nh*nh*(a2-1.)+1.));
  float k=sq(1.+rough)*.125;
  float G=.25/((nl*(1.-k)+k)*(nv*(1.-k)+k));
  vec3 f0=mix(vec3(.04),base,metal);
  vec3 F=f0+(1.-f0)*pow(1.-vh,5.);
  vec3 envF=f0+(1.-f0)*pow(1.-nv,5.);
  vec3 point=(saltShadowVP*vec4(P+n*.002,1.)).xyz*.5+.5;
  float visibility=texture(saltDepth,vec3(point.xy,point.z-saltShadowBias));
  point=(closeMatrix*vec4(P+n*.00042,1.)).xyz*.5+.5;
  point.z-=.000071;
  float closeShadow=texture(closeDepth,point);
  if(kind==9||kind==7){
    vec3 dp=vec3(1./vec2(textureSize(closeDepth,0)),0.);
    vec3 i=vec3(.69,.31,0.)*dp,j=vec3(-.31,.69,0.)*dp;
    closeShadow=.2*(closeShadow+texture(closeDepth,point+i)+texture(closeDepth,point-i)
      +texture(closeDepth,point+j)+texture(closeDepth,point-j));
  }
  vec2 dist=abs(point.xy-.5);
  visibility=mix(closeShadow,visibility,smoothstep(.39,.49,max(dist.x,dist.y)));
  visibility*=1.-smoothstep(.57,.61,dot(uNadir,uSun));
  vec3 diffuse=base*(1.-metal);
  vec3 direct=(diffuse/PI+D*G*F)*nl*visibility*4.8*vec3(1.,.945,.84);
  vec3 ambient=environment(R,rough)*envF*(1.-.46*rough);
  ambient+=diffuse*(vec3(.07,.082,.107)+vec3(.17,.25,.37)*max(0.,dot(n,uNadir)));
  vec3 color=direct+ambient*ao;
  if(kind==5)color=cameraGlass(V,n,R);
  if(kind==11)color+=vec3(.029,.62,.94);
  gl_FragColor=vec4(color,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function grain(){
  const data=new Uint8Array(128*128*4);
  const next=random(39);
  for(let i=0;i<data.length;i++)data[i]=next()*256;
  const t=new T.DataTexture(data,128,128);
  t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=T.LinearFilter;
  t.generateMipmaps=true;t.minFilter=T.LinearMipmapLinearFilter;t.needsUpdate=true;
  return t
}

function readout(t,d){
  $('scale').value=t;
  const label=metres(d);
  $('distance').textContent=label;
  $('scale').setAttribute('aria-valuetext',label);
  for(const [i,b] of views.entries())b.setAttribute('aria-pressed',String(Math.abs(i-t)<.04))
}

// The non-WebGL route keeps the zoom ladder and the distance experiment.
function schematic(canvas){
  const c=canvas.getContext('2d');
  let t=1;
  $('state').hidden=true;$('rate').textContent='2D';
  for(const id of ['air','cloud','lights','orbit','pause','fly','fps'])$(id).disabled=true;
  function paint(value=t){
    t=clamp(value,0,5);
    const d=range(t);
    readout(t,d);
    if(!c){$('state').hidden=false;$('state').textContent='WebGL 2 fehlt. Der Abstandsregler bleibt nutzbar.';return}
    const w=canvas.width=canvas.clientWidth,h=canvas.height=canvas.clientHeight;
    const r=Math.min(w*.38,280),x=w/2-r,y=h*.49;
    c.fillStyle='#0a111c';c.fillRect(0,0,w,h);
    c.textAlign='center';c.fillStyle='#bed2ed';c.font='14px system-ui';
    c.fillText('WebGL 2 fehlt. Maßstab ohne 3D.',w/2,y-50);
    c.fillRect(x,y,2*r,1);
    for(let i=0;i<6;i++)c.fillRect(x+2*r*i/5,y-6,1,13);
    c.fillStyle='#ff6845';c.fillRect(x+2*r*t/5-2,y-14,4,29);
    c.fillStyle='#f9fbfe';c.font='600 20px system-ui';c.fillText(metres(d),w/2,y+48)
  }
  for(const [i,b] of views.entries())b.onclick=()=>paint(i);
  $('scale').oninput=e=>paint(+e.target.value);
  $('closer').onclick=()=>paint(t+.1);$('away').onclick=()=>paint(t-.1);
  $('home').onclick=()=>paint(1);
  const resize=new ResizeObserver(()=>paint());resize.observe(canvas);
  paint();window.cosmos={fallback:true}
}

async function setup(){
  const canvas=$('view');
  $('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();
  const compact=params.has('low')||navigator.connection?.saveData||(navigator.deviceMemory??8)<=2||
    (navigator.hardwareConcurrency??8)<=3||matchMedia('(pointer:coarse)').matches;
  let context;
  try{
    context=canvas.getContext('webgl2',{alpha:false,antialias:!compact&&!params.has('noaa'),
      stencil:false,powerPreference:'high-performance'})
  }catch{}
  const caps=features(canvas,{context});
  if(!caps.webgl2)return schematic(canvas);
  const low=chooseProfile(caps).name==='low'||params.has('low');
  const native=params.has('native');
  document.body.classList.toggle('clean',native);
  // Give the optics enough samples on high-density phones. Stage applies
  // its scale after the area cap, so compensate the cap on every resize.
  const narrow=!native&&compact&&Math.min(innerWidth,innerHeight)<=600;
  const scale=narrow?clamp(devicePixelRatio,1,(navigator.deviceMemory??8)<=2?1.25:1.6):1;
  const maxPixels=(low?921600:2304000)/(scale*scale);
  const stage=new Stage({canvas,maxPixels,scale,maxScale:scale,measure:true,adaptive:!native});
  const {scene,camera,renderer}=stage;
  renderer.info.autoReset=false;
  const mapSize=Math.min(caps.maxTexture,low?1024:3072);
  const planet=stage.own(new Planet({radius:worldRadius,seed:36,mapSize,lights:.73,sun:v(-.85,.46,.32).normalize()}));
  const sky=stage.own(new Starfield({count:low?22500:74000,dust:1}));
  sky.group.rotation.set(.16,.18,-.34);
  const origin=stage.own(new FloatingOrigin());
  const shadow=stage.own(new SunCache({size:low?512:1024,span:6.32,depth:9,bias:.00033,interval:Infinity}));
  const closeShadow=stage.own(new SunCache({size:low?512:1024,span:.76,depth:6,interval:Infinity}));
  const opticalCentre=v(0,0,.37);
  const shape=stage.own(instrument(low));
  const uniforms={...shadow.uniforms,closeDepth:closeShadow.uniforms.saltDepth,closeMatrix:closeShadow.uniforms.saltShadowVP,
    uEye:u(v()),uSun:u(v()),uNadir:u(v()),uGrain:u(stage.own(grain()))};
  const paint=stage.own(new T.ShaderMaterial({uniforms,vertexShader:probeVS,fragmentShader:probeFS,side:T.DoubleSide}));
  const probe=new T.Mesh(shape,paint);
  scene.add(sky.group,planet.mesh,probe);
  // Cache a shadow in instrument space. It survives every change of origin.
  const casters=new T.Scene(),copy=new T.Mesh(shape,paint);
  casters.add(copy);shadow.cast(copy);
  const input=stage.own(new Input(canvas));
  for(let i=0;i<6;i++)input.bind('view'+i,'Digit'+(i+1));
  input.bind('home','Home');

  const center=new WorldPoint(4e16,-1.3e16,2.4e16);
  const anchor=new WorldPoint(),eye=new WorldPoint(),focus=new WorldPoint();
  origin.add(planet.mesh,center).add(probe,anchor);
  const tangent=Math.sqrt(1-(worldRadius/orbitRadius)**2);
  const radial=v(.31,Math.sqrt(1-.31**2-tangent*tangent),tangent);
  const initial=q().setFromRotationMatrix(new T.Matrix4().lookAt(radial,zero,axisY)).invert();
  const mount=q().setFromEuler(new T.Euler(-.18,-.49,-.218,'YXZ'));
  const turn=q(),orbit=q(),inverse=q(),angles=new T.Euler(0,0,0,'YXZ');
  const aim=v(),offset=v(),back=v(),up=v(),normal=v();
  const controls={air:true,cloud:true,lights:true,orbit:false};
  let t=1,target=1,d=range(1),azimuth=0,elevation=0,bearing=0,pitch=0,clock=0;
  let flight=null,last=-Infinity,lastT=-1,ready=false;

  function redraw(){if(ready&&stage.paused&&!stage.lost&&!stage.hidden)stage.draw()}
  function pause(flag){
    stage.pause(flag);show('pause',flag);
    if(flag&&!stage.stats.i)$('rate').textContent='Ruhe';
    $('pause').textContent=flag?'Weiter':'Pause'
  }
  function stop(){
    flight=null;show('fly',false);$('fly').textContent='Flug starten'
  }
  function go(destination,full=false){
    stop();
    destination=clamp(destination,0,5);
    if(caps.reduceMotion&&!full){t=target=destination;redraw();return}
    if(stage.paused)pause(false);
    const span=Math.abs(t-destination);
    flight={from:t,to:destination,elapsed:0,duration:full?span*2.95:Math.min(4.5,.57+span*1.16)};
    if(full){show('fly',true);$('fly').textContent='Flug stoppen'}
  }
  function zoom(value){
    stop();target=clamp(value,0,5);
    if(stage.paused||caps.reduceMotion){t=target;redraw()}
  }
  function home(){
    stop();azimuth=elevation=bearing=pitch=clock=0;
    for(const key of Object.keys(controls)){controls[key]=key!=='orbit';show(key,controls[key])}
    lastT=-1;t=target=1;redraw()
  }
  function navigate(dt){
    input.frame();
    for(let i=0;i<6;i++)if(input.pressed('view'+i))go(i);
    if(input.pressed('home'))home();
    const m=input.delta;
    const dx=m.x*.005+dt*input.axis('left','right')*1.3;
    const dy=m.y*.005+dt*input.axis('lookUp','lookDown')*1.3;
    const dz=m.pinch*.47-m.wheel*.0014+dt*(input.axis('back','forward')+input.axis('zoomOut','zoomIn'))*.8;
    if(dx||dy){
      const local=smooth(2.5,2.94,t);
      azimuth-=dx*(1-local);
      elevation=clamp(elevation-dy*(1-local),-1.42,1.42);
      bearing=clamp(bearing-dx*local,-2.85,2.85);
      pitch=clamp(pitch-dy*local,-1.19,1.19)
    }
    if(dz)zoom((flight?t:target)+dz);
    if(flight){
      flight.elapsed+=dt;
      t=target=lerp(flight.from,flight.to,smooth(0,flight.duration,flight.elapsed));
      if(flight.elapsed>=flight.duration)stop()
    }else if(target!==t){
      t=damp(t,target,13,dt);
      if(Math.abs(target-t)<.00001)t=target
    }
    if(controls.orbit)azimuth+=dt*.106
  }
  function step(dt,now){
    navigate(dt);clock+=dt;
    d=range(t);
    const aspect=camera.aspect;
    const fov=2*Math.atan(Math.max(.376,.515/aspect))*180/Math.PI;
    const far=12+1.21*d;
    if(camera.fov!==fov||camera.far!==far){
      camera.fov=fov;camera.near=clamp(d*.065,.001,80);camera.far=far;
      camera.updateProjectionMatrix()
    }

    // All long translations stay split. The eye is offset from the same
    // anchor as the geometry, down to the centre of one specific fastener.
    orbit.setFromEuler(angles.set(elevation,azimuth,0));
    turn.copy(orbit).multiply(initial);
    normal.copy(radial).applyQuaternion(turn);
    anchor.copy(center).add(offset.copy(normal).multiplyScalar(orbitRadius));
    probe.quaternion.copy(turn).multiply(mount);
    const close=smooth(4.01,4.78,t);
    aim.set(0,0,lerp(-.36,.40,smooth(2.7,3.98,t))).lerp(socket,close);
    focus.copy(anchor).add(aim.applyQuaternion(probe.quaternion));
    const local=smooth(2.43,2.96,t),free=smooth(1.7,4.3,d);
    const arc=Math.sin(Math.PI*clamp((t-1.58)/1.42))**2;
    const yaw=local*lerp(.37*Math.sin(bearing),bearing,free)+.235*arc;
    const tilt=local*lerp(.38*Math.sin(pitch),pitch,free);
    back.set(0,0,1).applyEuler(angles.set(tilt,yaw,0));
    back.lerp(radial,1.-smooth(1,2.12,t)).normalize();
    back.applyQuaternion(turn);
    eye.copy(focus).add(offset.copy(back).multiplyScalar(d));
    origin.update(eye,camera);
    camera.up.copy(up.copy(axisY).applyQuaternion(turn));
    camera.lookAt(origin.toLocal(focus,offset));
    const pixels=camera.projectionMatrix.elements[5]*stage.dimensions.y*2.9/d;
    probe.visible=pixels>.68;
    if(lastT!==t)$('target').style.opacity=String(smooth(1.8,2.2,t)*(1-smooth(5,35,pixels)));
    if(probe.visible){
      inverse.copy(probe.quaternion).invert();
      uniforms.uEye.value.copy(probe.position).negate().applyQuaternion(inverse);
      uniforms.uSun.value.copy(planet.sun).applyQuaternion(inverse);
      uniforms.uNadir.value.copy(normal).negate().applyQuaternion(inverse)
    }
    planet.mesh.rotation.y=2.598+clock*.008;
    planet.wind=.46+clock*.00161;
    planet.clouds=controls.cloud?.91:0;
    planet.atmosphere=+controls.air;
    planet.lights=controls.lights?.73:0;
    if(lastT!==t){readout(t,d);lastT=t}
    if(now-last>.43){
      const m=stage.report();
      last=now;
      $('rate').textContent=(m.fps?m.fps.toFixed(1):'…')+' FPS';
      if(!$('data').hidden)$('data').textContent=[
        'Auflösung     '+m.width+' × '+m.height,
        'Profil        '+(low?'Sparsam':native?'Nativ':'Adaptiv'),
        'GPU · Median  '+(m.gpu?.p50.toFixed(2)??'…')+' ms',
        'CPU · Median  '+(m.cpu?.p50.toFixed(2)??'…')+' ms',
        'Aufrufe       '+m.draws,
        'Sterne        '+sky.stars.geometry.attributes.position.count.toLocaleString('de-DE'),
        'Karte         '+mapSize+' × '+mapSize/2,
        'Weltabstand   4,84 × 10¹⁶ m',
        'Zellgröße     65.536 m'
      ].join('\n')
    }
  }

  const lifetime=new AbortController();
  const listen=(target,type,fn,opts={})=>target.addEventListener(type,fn,{...opts,signal:lifetime.signal});
  stage.own({dispose:()=>lifetime.abort()});
  for(const [i,b] of views.entries())listen(b,'click',()=>go(i));
  for(const k of Object.keys(controls))listen($(k),'click',()=>{
    controls[k]=!controls[k];show(k,controls[k]);
    if(k==='orbit'&&controls[k])pause(false);else redraw()
  });
  listen($('home'),'click',home);
  listen($('pause'),'click',()=>pause(!stage.paused));
  listen($('fly'),'click',()=>{
    if($('fly').getAttribute('aria-pressed')==='true')stop();
    else go(t>4.65?0:5,true)
  });
  listen($('away'),'click',()=>zoom((flight?t:target)-.12));
  listen($('closer'),'click',()=>zoom((flight?t:target)+.12));
  listen($('scale'),'input',e=>zoom(+e.target.value));
  listen($('fps'),'click',()=>{
    $('data').hidden=!$('data').hidden;
    $('fps').setAttribute('aria-expanded',String(!$('data').hidden));
    last=-Infinity;redraw()
  });
  listen(canvas,'wheel',e=>{
    if(!e.ctrlKey&&!e.metaKey){canvas.focus({preventScroll:true});if(stage.paused)pause(false)}
  },{capture:true,passive:true});
  listen(canvas,'pointerdown',()=>{if(stage.paused)pause(false)});
  listen(canvas,'keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
    if(e.code==='Space')pause(!stage.paused);
    else if(e.code==='KeyH')document.body.classList.toggle('clean');
    else if(stage.paused&&/^(Arrow|Digit|Minus|Equal|Key[WASD])/.test(e.code))pause(false)
  });
  stage.onContext=lost=>{
    shadow.invalidate();closeShadow.invalidate();$('state').textContent='Grafik wird wiederhergestellt …';$('state').hidden=!lost;
    if(!lost)requestAnimationFrame(redraw)
  };
  stage.onResize=()=>{lastT=-1;redraw()};
  stage.step=step;
  stage.use(()=>{
    planet.prepare(renderer);
    if(probe.visible){
      shadow.update(renderer,casters,uniforms.uSun.value,zero,clock);
      closeShadow.update(renderer,casters,uniforms.uSun.value,opticalCentre,clock)
    }
  });
  const startBake=performance.now();
  planet.prepare(renderer);
  const bakeSubmitMs=performance.now()-startBake;
  step(0,0);probe.visible=true;
  await stage.warmup();
  shadow.update(renderer,casters,planet.sun,zero,0);
  closeShadow.update(renderer,casters,planet.sun,opticalCentre,0);
  stage.draw();await settled(renderer);stage.stats.reset();
  ready=true;$('state').hidden=true;
  stage.start();if(caps.reduceMotion)pause(true);
  window.cosmos={
    stage,planet,sky,probe,shadow,closeShadow,origin,center,focus,eye,anchor,controls,
    get position(){return t},get distance(){return d},get clock(){return clock},
    get moving(){return !!flight},low,mapSize,bakeSubmitMs,readyMs:performance.now(),
    pose(at=1,yaw=0,side=0,time=0){
      target=t=clamp(at,0,5);azimuth=yaw;bearing=side;clock=time;
      elevation=pitch=0
    },
    seek(...args){stop();this.pose(...args);stage.draw()},
    go,pause,home,dispose(){ready=false;stage.dispose()}
  }
}
setup().catch(e=>{
  $('state').hidden=false;
  $('state').textContent='Die 3D-Ansicht konnte nicht starten. '+e.message;
  console.error(e)
})
