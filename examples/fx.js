import * as T from 'three';
import {Stage,settled,frontToBack} from '../engine/runtime.js';
import {Lighting} from '../engine/lighting.js';
import {SunWindow} from '../engine/glass.js';
import {LocalLights} from '../engine/local-lights.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {SunCache} from '../engine/sun.js';
import {Atmosphere} from '../engine/atmosphere.js';
import {LensPass} from '../engine/lens.js';
import {ParticleCloud} from '../engine/particles.js';
import {Input,CameraRig} from '../engine/input.js';
import {smooth,damp,random,TAU,MiB} from '../engine/math.js';
import {memoryOf} from '../engine/lifetime.js';
import {buildFoundry,floorFinish,glazingFinish} from './fx-foundry.js';
import {createFirebird} from './fx-firebird.js';
import {foundryScore} from './fx-score.js';
import {includeFloorMist,emberSwirl} from './fx-air.js';
const $=id=>document.getElementById(id);
const show=(id,v)=>$(id).setAttribute('aria-pressed',String(v));
const v=(x,y,z)=>new T.Vector3(x,y,z);
const qs=new URLSearchParams(location.search);
const uvWall=`
  vec3 an=abs(worldNormal);
  texcoord=an.y>.7?worldPos.xz:an.x>.7?worldPos.zy:worldPos.xy;
`;
const roof={height:8.24,panes:[[-9.85,-8.57,-8.44,-3.04],[-7.85,-8.57,-7.42,-3.04],[-4.61,-8.57,-3.25,-3.04],[-3.04,-8.57,-2.68,-3.04]]};
const flameOrigin=[0,.51,0];
const density=.039,rayPower=1.67,bloom=.274;
const state=$('state');
function status(msg){
  state.hidden=!msg;
  if(msg)state.textContent=msg
}
let stage;
async function setup(){
 const canvas=$('view');
 const caps=features(canvas);
 if(!caps.webgl2){status('Die Halle benötigt WebGL 2. Öffne das Techniklabor für weitere Beispiele.');return}
 const low=chooseProfile(caps).name==='low'||qs.has('low');
 const scale=caps.touch?T.MathUtils.clamp(caps.pixelRatio,1,low?1.12:1.55):1;
 stage=new Stage({canvas,measure:true,minFps:48,minScale:.49,scale,maxScale:scale,
   maxPixels:(low?921600:2304000)/(scale*scale),opaqueSort:frontToBack});
 const {scene,camera,renderer:r}=stage;
 r.info.autoReset=false;
 const input=stage.own(new Input(canvas,{label:'Tippen oder Leertaste für den Feuervogel. Ziehen zum Drehen, Mausrad zum Zoomen.'}));
 const rig=new CameraRig(camera,{minDistance:2.35,maxDistance:8.48,
   collide:(_,p)=>{
     p.y=T.MathUtils.clamp(p.y,.23,7.44);p.x=T.MathUtils.clamp(p.x,-6.8,6.8);
     // Keep the eye on the near side of the wheel, including its rotating inner race.
     p.z=Math.max(p.z,-3.02-5.7*smooth(2.62,5.48,Math.abs(p.x)))
   }});
 const library=stage.own(await MaterialLibrary.open('../materials/catalog.json',{bytes:(low?9:30)*MiB,anisotropy:low?1:2}));
 const leases=[['concrete_floor_02',896],['red_brick_03',640],['rusty_metal_04',640],['weathered_brown_planks',384]]
   .map(([id,size])=>library.acquire(id,low?size/2:size));
 const [stone,brick,rust,wood]=await Promise.all(leases.map(a=>a.ready));
 const shadows=stage.own(new SunCache({size:low?768:1536,span:31,depth:65,bias:.00022,interval:Infinity}));
 const lamp=new LocalLights(4,{spot:true}),fireSpot=v(0,1.08,0),cool=v(5.8,5.7,-2.5);
 lamp.set(0,fireSpot,0xff782f,13,7.8,.52).set(1,cool,0x74c9ff,0,14,.32).cone(1,[-6.4,-5.4,2.88],.235,.118);
 lamp.set(2,[-6.3,2.41,-7.23],0xff9c53,14,6,.41).set(3,[3.2,2.41,-7.23],0xc3deed,8,6,.41);
 const light=stage.own(new Lighting({shadow:shadows,lamp,haze:0,direction:[-.86,.93,-.62],energy:[3.29,6.39,8.35]}));
 // Linear RGBA transmission coefficients, shared by surfaces and the medium.
 const tints=stage.own(new T.DataTexture(new Uint8Array([
   11,127,254,255, 31,225,249,255, 253,146,34,255, 251,89,13,255,
   239,50,21,255, 234,32,14,255, 218,54,34,255, 51,122,216,255,
   35,117,246,255, 48,186,251,255, 36,71,249,255, 23,96,238,255,
   45,157,254,255, 44,216,252,255, 236,62,18,255, 252,143,41,255
 ]),16,1));
 tints.magFilter=tints.minFilter=T.LinearFilter;tints.needsUpdate=true;
 const [left,z0,,z1]=roof.panes[0],y=roof.height;
 const pane=new SunWindow(light,{map:tints,origin:[left,y,z0],u:[roof.panes.at(-1)[2]-left,0,0],v:[0,0,z1-z0],strength:0});
 light.filter=pane;
 const u=light.uniforms;
 u.saltZenith.value.setRGB(.122,.221,.28);u.saltGround.value.setRGB(.048,.042,.037);
 u.saltHorizon.value.setRGB(.078,.158,.211);
 const center=v(0,2.4,0),sky=stage.own(light.sky({clouds:false,stars:false}));scene.add(sky);
 const geo=stage.own(new T.BoxGeometry()),mat=(maps,opts)=>maps.surface(light,{wet:false,shade:'color-=direct*(1.-smoothstep(.0,.15,dot(geometricNormal,saltSun)));\n',...opts});
 const solar={value:0};
 const base=mat(stone,{tile:[4.6,4.6],normalScale:.85,roughness:.54,color:0xb8bfc3,
   fragmentHeader:'uniform float solar;\n',uniforms:{solar},coat:`
   vec2 f=abs(fract((P.xz+.6)/2.75)-.5);
   float edge=max(f.x,f.y);
   float seam=smoothstep(.494,.5,edge);
   float soot=smoothstep(1.05,2.72,length(P.xz));
   float foot=smoothstep(1.045,1.36,length(P.xz));
   base*=(1.-.6*seam)*mix(.34,.88,soot)*mix(.09,1.,foot);
   ao*=mix(.12,1.,foot)*(1.-.84*smoothstep(5.1,8.1,max(abs(P.z),abs(P.x))));
   rough=clamp(rough+.16*seam+.2*(1.-foot),.21,.78);
 `+floorFinish});
 const wall=mat(brick,{tile:[.37,.37],world:uvWall,normalScale:1.75,color:0x9ca5aa,coat:`
   float s=1.-smoothstep(.0,4.0,P.y+texture2D(ormMap,uv0).r*.5);
   base*=mix(vec3(.84,.9,.98),vec3(.21,.26,.23),s);
   ao*=.38+.62*smoothstep(0.,2.15,P.y);
 `});
 const pillar=mat(stone,{tile:[.39,.39],world:uvWall,color:0xaaa79c,normalScale:1.52,coat:`
   base*=.43+.56*smoothstep(0.,3.8,P.y);ao*=.33+.67*smoothstep(0.,1.4,P.y);
 `});
 const beam=mat(rust,{world:uvWall,tile:[.32,.32],roughness:1,color:0x696768,metalness:.73});
 const copper=mat(rust,{color:0xccaa86,tile:[2,1],roughness:.81,metalness:.65,reflection:1.55});
 const glazing=mat(stone,{tile:[1,1],color:0x362e27,roughness:.7,shadow:false,reflection:.1,coat:glazingFinish});
 const coalHeat={value:1};
 const ashCoat=`
   vec2 p=P.xz+P.y*vec2(.237,-.328);
   float tinder=noiseAt(p*.87);
   float fleck=noiseAt(p*.32);
   float ash=noiseAt(p*.047)*.74+fleck*.26;
   float hot=smoothstep(.21,.76,ash+.076*sin(saltTime*3.1+P.x*6.));
   float crack=1.-smoothstep(.0,.062,abs(.49-fleck));
   float core=1.-smoothstep(.0,.88,length(P.xz));
   emit+=coalHeat*mix(vec3(.35,.024,.002),vec3(2.9,.26,.011),core)*hot*hot*(.46+.47*tinder+crack)*(.07+core);
 `;
 const fireOpts={fragmentHeader:'uniform float coalHeat;\n',uniforms:{coalHeat}};
 const coal=mat(stone,{color:0x312c29,tile:[.29,.29],normalScale:1.75,...fireOpts,coat:ashCoat});
 const logs=mat(wood,{color:0x2a211e,tile:[.79,.21],world:'texcoord=vec2(uv.y,uv.x);',normalScale:1.96,...fireOpts,coat:ashCoat});
 const trim=light.surface({color:0xaa8660,metalness:.51,roughness:.29,wet:false});
 const graphite=light.surface({color:0x383836,metalness:.51,roughness:.44,wet:false});
 const glow=light.surface({...fireOpts,color:0x211c18,roughness:1,wet:false,coat:'emit+=coalHeat*vec3(1.09,.075,.002)*(1.2-.71*smoothstep(.25,.85,uv0.y))*(.04+noiseAt(P.xz*.028+P.y*.032));'});
 function add(geometry,m,x,y,z,cast=true){
   const o=new T.Mesh(geometry,m);o.position.set(x,y,z);scene.add(o);if(cast)shadows.cast(o);return o
 }
 function group(geometry,m,poses,cast=true){
   const mesh=new T.InstancedMesh(geometry,m,poses.length);
   const p=new T.Object3D();
   for(let i=0;i<poses.length;i++){
     const [x,y,z,w=1,h=1,d=1,ry=0,rz=0,rx=0]=poses[i];
     p.position.set(x,y,z);p.scale.set(w,h,d);p.rotation.set(rx,ry,rz,'YXZ');p.updateMatrix();mesh.setMatrixAt(i,p.matrix)
   }
   mesh.computeBoundingSphere();scene.add(mesh);if(cast)shadows.cast(mesh);stage.own(mesh);return mesh
 }
 const box=(m,x,y,z,w,h,d)=>{const a=add(geo,m,x,y,z);a.scale.set(w,h,d);return a};
 const cylinder=(r,h,y,m,x=0,z=0)=>add(stage.own(new T.CylinderGeometry(r,r,h,72)),m,x,y,z);
 const ring=(r,d,y,m)=>{const q=add(stage.own(new T.TorusGeometry(r,d,8,90)),m,0,y,0);q.rotation.x=TAU*.25};
 // The roof mesh and the analytic scattering mask share the same openings.
 box(base,0,-.12,0,22.4,.24,22.4).renderOrder=12;
 group(geo,wall,[[0,4.2,-9.8,22,8.4,.32],[-10.8,4.2,0,.4,8.4,20],[10.8,4.2,0,.4,8.4,20],[0,4.2,10,22,8.4,.4]]);
 const stonework=[],girders=[],rails=[],pipe=[],fasteners=[];
 function slab(x0,z0,x1,z1){girders.push([(x0+x1)/2,y,(z0+z1)/2,x1-x0,.065,z1-z0])}
 slab(-11,-10,11,z0);slab(-11,z1,11,10);
 let x0=-11;
 for(const [a,,b] of roof.panes){slab(x0,z0,a,z1);x0=b}slab(x0,z0,11,z1);
 for(const z of [-8.7,-.94,3.8,8.4]){
   for(const x of [-7.77,7.77]){
     stonework.push([x,3.92,z,.62,7.84,.64],[x,.18,z,.93,.36,.91],[x,.39,z,.81,.085,.83]);
     girders.push([x,7.7,z,.98,.15,1.08],[x,7.84,z,1.22,.14,1.34]);
     for(const side of [-1,1])girders.push([x+side*.8,7.23,z,.13,2.1,.16,0,-side*.9])
   }
   girders.push([0,8.1,z,21.5,.36,.12],[0,7.92,z,21.5,.058,.33])
 }
 // Recesses with masonry voussoirs and an iron walkway. Each repeating
 // material is submitted as one instanced draw, including all fasteners.
 const windowShape=new T.Shape();
 windowShape.moveTo(-2.455,.2);windowShape.lineTo(2.455,.2);windowShape.lineTo(2.455,4);
 windowShape.absarc(0,4,2.455,0,Math.PI,false);
 const glass=stage.own(new T.ShapeGeometry(windowShape,28));
 for(const side of [-1,1]){
   const z=side<0?-9.22:9.38;
   for(const x of [-6.6,0,6.6]){
     add(glass,glazing,x,0,z+side*.159,false).rotation.y=side<0?0:Math.PI;
     for(const sign of [-1,1]){
       const column=x+sign*2.7;
       stonework.push([column,1.99,z,.47,3.98,.6],[column,3.94,z,.65,.16,.79],[column,.29,z,.72,.58,.77]);
       girders.push([column,.82,z,.52,.085,.73])
     }
     for(let i=0;i<23;i++){
       const angle=(i+.5)*Math.PI/23;
       stonework.push([x+2.7*Math.cos(angle),4+2.7*Math.sin(angle),z,.46,.36,.62,0,angle])
     }
     for(let i=-5;i<=5;i++){
       const off=i*.426,h=3.98+Math.sqrt(5.9-off*off);
       rails.push([x+off,h*.5,z,.04,h,.056])
     }
     for(const h of [1.01,2.43,3.79,4.89])rails.push([x,h,z,.01+2*(h>4?2.24:2.43),.053,.066])
   }
   const catZ=z-side*.68;
   girders.push([0,3.07,catZ,21.1,.21,1.06],[0,3.28,catZ-side*.5,21.3,.14,.08]);
   for(const h of [3.71,4.19])rails.push([0,h,catZ-side*.5,21.2,.047,.046]);
   for(let i=-7;i<=7;i++){
     rails.push([i*1.36,3.71,catZ-side*.5,.047,1,.047]);
     girders.push([i*1.36,2.66,catZ,.06,1.39,.12,0,0,-side*.86])
   }
   for(const [h,r] of [[.45,.144],[.81,.088],[6.7,.136],[7.09,.075]]){
     pipe.push([0,h,catZ-.1*side,r,20.72,r,0,TAU*.25]);
     for(let x=-8.8;x<10;x+=2.2)pipe.push([x,h,catZ-.1*side,r*1.2,.084,r*1.2,0,TAU*.25]);
     pipe.push([side*7.28,h,0,r,18.3,r,0,0,TAU*.25])
   }
   for(const x of [5.1,5.55,5.83]){
     pipe.push([x*side,3.72,side*7.6,.078,7.42,.078]);
     for(let i=0;i<4;i++)pipe.push([x*side,.49+i*1.81,side*7.6,.12,.064,.12])
   }
 }
 group(geo,pillar,stonework);group(geo,beam,girders);group(geo,graphite,rails);
 const tube=stage.own(new T.CylinderGeometry(1,1,1,12));
 group(tube,beam,pipe);
 const shade=stage.own(new T.ConeGeometry(.19,.168,16)),bulbShape=stage.own(new T.SphereGeometry(1,12,8));
 for(const [x,color] of [[-6.3,0xffac69],[3.2,0xc3deed]]){
   const bulb=light.surface({emission:color,intensity:5,wet:false,lamp:false});
   add(bulbShape,bulb,x,2.486,-7.61,false).scale.set(.065,.084,.065);
   add(shade,graphite,x,2.639,-7.61,false);
   add(tube,graphite,x,2.83,-7.61,false).scale.set(.017,.43,.017)
 }
 // Heat remains visible through the gaps between the cast ribs.
 cylinder(1.13,.14,.07,graphite);cylinder(1.04,.28,.266,glow);
 cylinder(1.145,.1,.414,copper);cylinder(1.018,.032,.47,coal);
 ring(1.106,.037,.13,copper);ring(1.117,.035,.462,trim);ring(1.035,.025,.465,graphite);
 const ribs=[];
 for(let i=0;i<52;i++){
   const a=TAU*i/52,x=Math.sin(a),z=Math.cos(a);
   ribs.push([1.062*x,.259,1.062*z,.103,.26,.035,a]);
   fasteners.push([1.148*x,.415,1.148*z,.014,.014,.017,a],[1.113*x,.087,1.113*z,.022,.022,.036,a])
 }
 group(geo,copper,ribs);
 const chunk=stage.own(new T.DodecahedronGeometry(1,0));
 const foundry=buildFoundry({stage,add,group,geo,tube,chunk,light,trim,copper,graphite,beam,solar,low});
 group(chunk,trim,fasteners,false);
 const embers=[],rng=random(157);
 for(let i=0;i<154;i++){
   const a=TAU*rng(),d=.92*Math.sqrt(rng()),r=.05+.084*rng();
   embers.push([d*Math.cos(a),.475+r*.31,d*Math.sin(a),r,r*(.3+.68*rng()),r*.84,a,rng()])
 }
 group(chunk,coal,embers);
 const log=stage.own(new T.CylinderGeometry(.73,.88,2,14,6));
 const pos=log.getAttribute('position');
 for(let i=0;i<pos.count;i++){
   const k=1+.09*Math.sin(pos.getX(i)*15.9+pos.getY(i)*3.1+pos.getZ(i)*3.5);
   pos.setX(i,k*pos.getX(i));pos.setZ(i,k*pos.getZ(i))
 }
 log.computeVertexNormals();log.rotateZ(TAU*.25);
 group(log,logs,[[.12,.586,0,.743,.131,.163,.59,.071,.174],[-.17,.617,.23,.66,.147,.147,-.489,-.16,-.05],
   [.088,.686,-.12,.65,.103,.155,1.71,.155,.244],[-.39,.561,-.22,.49,.103,.138,.472,-.086,.16]]);
 const air=stage.own(new Atmosphere({lighting:light,position:flameOrigin,steps:low?30:40,lightSteps:low?9:14,
   size:low?32:48,spot:lamp,spotIndex:1,spotPower:0,spotSteps:low?9:15,skylights:roof,
   density,shafts:rayPower,haze:[.033,.073,.103],scale:1.07,forward:.39,glow:1.52,wind:[.34,0,-.074]}));
 includeFloorMist(air,low);
 const lens=stage.own(new LensPass(r,{atmosphere:air,scale:low?.43:.445,hdr:!qs.has('ldr'),bloom,exposure:1.04,
   threshold:.56,contrast:1.06,saturation:1.12,vignette:.46,focus:7,taps:low?6:10,
   blurScale:.5,nativeShutter:!low,reducedMotion:caps.reduceMotion}));
 stage.pass=lens;
 const bird=createFirebird(stage,light,low);
 const score=foundryScore(stage,$('sound'),$('burst'),bird.place);
 const swirl=emberSwirl(stage,low,solar);
 const cloud=(settings,x,y,z)=>{
    const g=stage.own(new ParticleCloud(settings));g.mesh.position.set(x,y,z);scene.add(g.mesh);return g
 };
 const sparks=cloud({count:low?150:330,life:[.39,3.54],speed:[.055,.316],rise:1.16,extent:[.38,.054,.4],wind:[.139,.04,-.035],size:[.004,.016],
   stretch:.025,start:0xffc460,end:0xff4816,power:4},0,.53,0);
 const dust=cloud({count:low?1760:5620,seed:2712,life:[5,16],extent:[6.5,3.4,6.6],speed:[0,.026],rise:.032,wind:[.039,.016,.018],
   power:1.68,stretch:.015,size:[.005,.019],start:0xffefcb,end:0xffcc9d,opacity:.68,shadow:shadows,ambient:.031,swirl:.052},0,3.5,0);
 const plume=cloud({count:low?450:1250,seed:7091,burst:true,life:[.51,2.4],speed:[1.21,6.37],rise:2.68,wind:[.24,-3.82,-.05],
   size:[.005,.022],start:0xffbd54,end:0xff3508,power:4.2,delay:.29,extent:[.24,.15,.24],stretch:.033},0,.89,0);
 const flags={fire:true,smoke:true,fog:true,diffuse:true,rays:true,glass:false,spot:false,sparks:true,motes:true,bloom:true,
   slow:caps.reduceMotion,freeze:false,move:false,motion:false,focus:false};
 const scattering=['diffuse','rays'].map(id=>[id,$(id).title]);
 let fogVisible;
 function syncFog(){
   fogVisible=flags.fog;
   for(const [id,title] of scattering){
     const button=$(id);
     button.disabled=!fogVisible;
     button.title=fogVisible?title:'Zuerst den Nebel einschalten';
     show(id,fogVisible&&flags[id])
   }
 }
 let clock=0,rate=caps.reduceMotion?.17:1,focusClock=0,last=-1,ready=false,nextBurst=-Infinity;
 // A frozen inspection can sleep once the camera settles. Wake on input
 // and keep polling if a controller is connected or a key remains held.
 const wakeups=new AbortController(),listen={signal:wakeups.signal,passive:true};
 let pad=false;
 function wake(){if(!stage.continuous)stage.request(2)}
 function controllers(){
   try{pad=!!navigator.getGamepads?.().some(Boolean)}catch{pad=false}
   wake()
 }
 controllers();
 for(const name of ['gamepadconnected','gamepaddisconnected'])window.addEventListener(name,controllers,listen);
 for(const name of ['pointerdown','pointerup','pointercancel','wheel','keydown','keyup'])
   canvas.addEventListener(name,wake,listen);
 canvas.addEventListener('pointermove',e=>{if(e.buttons)wake()},listen);
 document.addEventListener('click',wake,listen);
 stage.own({dispose:()=>wakeups.abort()});
 function home(){
   camera.position.set(-.14,1.31,camera.aspect<1?8.32:7.56);rig.target.set(0,1.78,0);camera.lookAt(rig.target);rig.sync();lens.cut();
   flags.move=false;show('move',false);wake()
 }
 home();
 function update(dt,now){
   input.frame();
   if(ready){
     const tap=input.pointer.tap;
     if(tap){
       if(playing)bird.aim(tap.x,tap.y);
       else trigger(tap.x,tap.y)
     }else if(input.pressed('jump')||input.pressed('select'))playing?cancel():trigger();
     if(input.pressed('pause')&&playing)cancel()
   }
   if(input.delta.x||input.delta.y||input.axis('left','right')){flags.move=false;show('move',false)}
   if(flags.move)rig.yaw+=dt*(caps.reduceMotion?.074:.306);
   rig.update(input,dt);
   rate=damp(rate,flags.slow?.121:1,14,dt);
   if(!flags.freeze)clock+=dt*rate;
   focusClock+=dt;
   light.setTime(clock);air.seek(clock);
   air.effects.x=+flags.fire;air.effects.y=+flags.smoke;
   if(fogVisible!==flags.fog)syncFog();
   air.fog.x=flags.fog?density:0;air.fog.y=flags.fog&&flags.rays?rayPower:0;
   pane.strength=+flags.glass;
   air.uniforms.airDiffuse.value=+(flags.fog&&flags.diffuse);
   air.uniforms.spotPower.value=flags.fog&&flags.spot?2.45:0;
   lens.bloom=flags.bloom?bloom:0;lens.shutter=flags.motion?1.27:0;
   lens.aperture=flags.focus?(low?7:13):0;
   const distance=camera.position.distanceTo(rig.target),near=Math.max(1.3,distance*.44);
   lens.focus=flags.focus?near+(distance-near)*(caps.reduceMotion?.36:.5+.5*Math.cos(focusClock*1.28)):distance;
   const s=stage.dimensions.y;
   sparks.seek(clock,s);dust.seek(clock,s);plume.seek(air.effects.z,s);
   sparks.mesh.visible=flags.sparks;dust.mesh.visible=flags.motes;plume.mesh.visible&&=flags.sparks;
   const t=air.effects.z;
   const pulse=t<0?0:smooth(0,.15,t)*(1-smooth(.2,1.54,t));
   foundry(clock,smooth(0,.88,t)*(1-smooth(1.95,3.3,t)));
   bird.seek(t,flags.freeze?0:dt*rate,flags.sparks);
   swirl(clock,flags.sparks);
   score.update(t,flags,rate);
   if(ready)burstControl();
   stage.continuous=!flags.freeze||flags.move||flags.focus||rig.moving||input.active||pad||now<nextBurst;
   const glow=flags.fire?1+.13*Math.sin(clock*4.4)+.083*Math.cos(clock*7.7):0;
   coalHeat.value=glow+pulse;
   fireSpot.set(.063*Math.sin(clock*2.4),1.29+.11*Math.cos(clock*3.2)+pulse*.62,.074*Math.sin(clock*4.27));
   fireSpot.lerp(bird.place,.81*solar.value);
   lamp.set(0,fireSpot,0xff772f,glow*16+pulse*55+48*solar.value,8.2,.43+pulse*.41+solar.value*.17);
   lamp.set(1,cool,0x68ceff,flags.spot?245:0,14,.32);
   if(now-last>.44){
     last=now;const m=stage.report();
     $('rate').textContent=(m.fps?m.fps.toFixed(1):'…')+' FPS';
     if(!$('data').hidden)$('data').textContent=[
       'Bild       '+m.width+' × '+m.height,
       'Volumen    '+lens.veil.width+' × '+lens.veil.height,
       'Farbe      '+(lens.packed?'R11G11B10F':lens.hdr?'RGBA16F':'RGBA8'),
       'GPU        '+(m.gpu?.p50.toFixed(2)??'…')+' ms',
       'CPU        '+(m.cpu?.p50.toFixed(2)??'…')+' ms',
       'Bildpuffer '+(lens.bytes/MiB).toFixed(2)+' MiB',
       'Material   '+(library.pool.used/MiB).toFixed(2)+' MiB',
       'Fokus      '+lens.focus.toFixed(2)+' m',
       'Zeichenaufrufe '+m.draws
     ].join('\n')
   }
 }
 const action=$('burst'),idleTitle=action.title;
 let playing=false;
 function burstControl(){
   const active=air.effects.z>=0;
   if(active!==playing){
     playing=active;action.textContent=playing?'Stopp':'Feuervogel';
     $('position').classList.toggle('flight',active);
     action.title=playing?'Lichteffekt abbrechen':idleTitle
   }
   const blocked=!active&&stage.time<nextBurst;
   if(action.disabled!==blocked)action.disabled=blocked
 }
 function trigger(x=0,y=0){
   if(air.effects.z>=0||stage.time<nextBurst)return;
   flags.freeze=false;show('freeze',false);
   bird.launch(x,y);wake();
   nextBurst=stage.time+1.38;air.trigger(clock);plume.trigger();burstControl()
 }
 function cancel(){air.cancel();plume.seek(-1);burstControl();wake()}
 for(const k of Object.keys(flags)){
   show(k,flags[k]);
   $(k).onclick=()=>{flags[k]=!flags[k];show(k,flags[k]);if(k==='focus')focusClock=0;
     if(k==='fog')syncFog();
     if(k==='motion'&&flags.motion){flags.move=true;show('move',true)}
   }
 }
 if(caps.reduceMotion){$('motion').disabled=true;$('motion').title='Reduzierte Bewegung ist aktiv'}
 action.onclick=()=>playing?cancel():trigger();$('home').onclick=home;
 $('fps').onclick=()=>{$('data').hidden=!$('data').hidden;$('fps').setAttribute('aria-expanded',String(!$('data').hidden));last=-1};
 $('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();
 stage.use(()=>shadows.update(r,scene,u.saltSun.value,center,clock));
 stage.onContext=lost=>{
   score.visibility(!lost&&!stage.hidden&&!stage.outside);
   lens.cut();shadows.invalidate();status(lost?'Grafikkontext wird wiederhergestellt …':'')
 };
 stage.onVisibility=visible=>{lens.cut();score.visibility(visible&&!stage.lost)};
 // Compile while the cover is still opaque, including the unique burst shader.
 update(0,0);plume.seek(.26,stage.dimensions.y);bird.seek(.8,0,true);r.setRenderTarget(lens.main);
 try{await stage.warmup()}finally{r.setRenderTarget(null)}
 shadows.update(r,scene,u.saltSun.value,center,clock);
 lens.aperture=7;lens.render(stage);
 update(0,0);lens.render(stage);await settled(r);lens.cut();
 stage.stats.reset();status('');ready=true;
 window.addEventListener('pagehide',event=>{if(!event.persisted)stage.dispose()});
 document.body.classList.add('ready');
 stage.start(update);
 window.fx={stage,rig,lens,air,flags,shadows,sparks,dust,plume,trigger,cancel,home,light,lamp,pane,low,score,bird,
   memory(){return {buffers:lens.bytes,noise:air.noise.image.data.byteLength,materials:library.report(),scene:memoryOf(scene)}},
   get clock(){return clock},set clock(t){clock=t}}
}
setup().catch(e=>{stage?.dispose();status('Die Halle konnte nicht geladen werden. Bitte prüfe WebGL 2 und die lokalen Materialien.');console.error(e)})
