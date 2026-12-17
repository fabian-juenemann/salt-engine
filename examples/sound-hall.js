import {
  BoxGeometry,Color,CylinderGeometry,Mesh,Plane,PlaneGeometry,Raycaster,
  TorusGeometry,Vector2,Vector3,Vector4
} from 'three';
import {frontToBack,Stage} from '../engine/runtime.js';
import {LensPass} from '../engine/lens.js';
import {Lighting} from '../engine/lighting.js';
import {Atmosphere} from '../engine/atmosphere.js';
import {PlanarReflection} from '../engine/planar.js';
import {staticBatch} from '../engine/batches.js';
import {buildHarp} from './sound-instrument.js';

// The brightest strips in polished brass are the ceiling, the two rails of
// sidelights and the cool lift from the pool below. The pool uses live rays.
const studio={
  header:`
vec3 studioReflection(vec3 r,float rough){
  vec3 c=mix(vec3(.026,.034,.044),vec3(.16,.27,.39),smoothstep(-.4,.75,r.y));
  c+=vec3(.83,.57,.24)*exp(-23.*sq(r.x+.46*r.y+.11)-4.*sq(r.y-.17));
  float blur=.014+.23*rough;
  float ceiling=1.-smoothstep(.10,.10+blur,abs(r.y-.67));
  float edge=1.-smoothstep(.036,.036+blur,abs(abs(r.x)-.83));
  float rail=1.-smoothstep(.006,.006+blur,abs(r.y+.18));
  return c+vec3(3.2,3.8,4.2)*ceiling+mix(vec3(5.4,2.61,.62),vec3(.6,2.,2.8),step(0.,r.x))*edge+vec3(.44,.77,.91)*rail;
}`,
  sample:'studioReflection(R,rough)'
};

const roomHeader=`
  uniform float aperture,meter,motion;
  uniform vec4 ripple;
  uniform vec2 struck,microphone;
  uniform vec4 threads[8];
`;
const brassShade=`
  float h=abs(P.x);
  float nearStage=1.-smoothstep(.0,3.2,abs(P.z));
  float directStrike=exp(-3.9*abs(P.x-(struck.x-.5)*3.2));
  color*=.72+.28*smoothstep(.04,.31,P.y);
  color+=base*(.138+.23*sq(1.-nv))*(.36+.64*nearStage);
  color+=vec3(.027,.119,.158)*exp(-1.6*abs(P.z))*max(N.y,.25)*(.72+meter*.36);
  color+=vec3(.80,.31,.033)*nearStage*directStrike*exp(-1.81*ripple.z)*abs(N.y);
  color*=.944+.106*noiseAt(vec2(P.x*.018,P.y*.53));
  color*=1.-.65*exp(-8.*abs(P.y-.12)-16.*length((P.xz-vec2(microphone.x,1.25))*vec2(.55,1.)));
`;
const pipeShade=`
  float height=smoothstep(.085,.67,P.y);
  float slot=clamp(floor((-P.z-.766)*.486),0.,3.);
  vec4 vibration=threads[int(P.x<0.?slot:7.-slot)];
  float response=vibration.x*motion;
  float echo=exp(-19.*sq(P.y-vibration.y*5.));
  float facing=sq(sat(N.z));
  float edge=sat(abs(N.x)*.84);
  color*=vec3(.69,.75,.91)*(.041+.097*edge)*(.17+height*.83);
  color+=vec3(.12,.078,.031)*facing*exp(-.51*P.y)*height;
  color+=mix(vec3(.132,.53,.73),vec3(.91,.42,.14),step(0.,P.x))*response*height*(.18+echo*1.52)*edge;
  color+=vec3(.006,.041,.067)*edge*(.4+aperture);
  float inset=abs(vUV.y-.881);
  float pipeMouth=abs(P.y-.52);
  color*=1.-.91*smoothstep(.0,.004,.046-pipeMouth)*smoothstep(.0,.025,.13-abs(vUV.x-.25));
  color+=vec3(.45,.24,.093)*smoothstep(.0,.003,.0045-inset)*(.35+.65*N.z);
  color+=vec3(.021,.065,.076)*pow(max(N.z,0.),37.)*(.25+.73*response);
`;
const woodShade=`
  float grain=.53*noiseAt(vec2(P.x*.65,P.y*.025))+.47*noiseAt(vec2(P.x*2.7,P.y*.058));
  float polish=.70+.30*cos(grain*18.+1.2*P.y);
  color+=base*.084;
  color*=(.71+.52*polish)*(.14+.86*smoothstep(-6.,-.3,P.z));
  color*=.43+.57*smoothstep(.12,.49,P.y);
`;
const lampShade=`
  float lane=abs(P.x);
  float note=threads[int(clamp(floor(2.5*P.x+4.),0.,7.))].x;
  float arch=1.-smoothstep(-2.,-.3,P.z);
  float arrival=exp(-27.*sq(.27*abs(P.z)-ripple.z*2.9));
  float energy=.25+.92*meter+.96*note*motion;
  energy+=arrival*1.7*exp(-.23*abs(P.z));
  if(P.z>1.17)energy=.54+2.55*meter;
  color=base*mix(1.32+energy,.23+energy*.51,arch);
  if(lane>2.65&&P.z>-3.)color*=.48;
`;
const pedals=`
  vec2 flatPoint=P.xz;
  float depth=length(P.xz-cameraPosition.xz);
  vec2 offset=vec2(.015,-.03)*saltTime;
  vec2 a=vec2(noiseAt(flatPoint*vec2(.009,.051)+offset),noiseAt(flatPoint*.033-offset));
  vec2 b=vec2(noiseAt(flatPoint*.103+offset),noiseAt(flatPoint*vec2(.024,.135)-offset));
  vec2 d=(a-.5)*.033+(b-.5)*.023;
  vec2 center=flatPoint-vec2((ripple.x-.5)*3.2,0.);
  float radius=length(center);
  float delta=radius-2.24*ripple.z;
  float rippleWave=sin(38.*delta)*exp(-3.1*delta*delta-1.6*ripple.z);
  d+=center/max(.0001,radius)*.121*rippleWave;
  d.x+=.006*sin(P.z*26.+saltTime*.76)*sin(P.x*5.-saltTime);
  d.y*=1.24;
  d*=1.-smoothstep(8.,23.,depth);
  N=normalize(vec3(d.x,1.,d.y));
  rough=.084+.04*a.x;
`;
const pool=`
  float footprint=abs(P.x);
  float contact=exp(-10.*max(0.,footprint-1.84)-14.*max(0.,abs(P.z)-.26));
  float f=.20+.73*pow5(1.-nv);
  color=mix(vec3(.002,.014,.021),reflection,f)*(.98-.9*contact);
  color+=vec3(.003,.028,.032)*smoothstep(.0,.63,P.z);
  color+=vec3(.116,.073,.035)*max(.0,rippleWave);
  color+=vec3(.015,.074,.071)*sat(rippleWave)*sat(1.-abs(P.x)*.35);
  color*=1.-.91*exp(-10.*max(0.,footprint-1.735)-15.*max(0.,abs(P.z-1.25)-.124));
`;

// A split acoustic shell. Mill shallow grooves by changing the shading normal
// at each slat. The screen slides in world space, carrying its material.
const shutterPaint=`
  float fringe=length(vec2(P.x,max(.0,P.y-.61)));
  if(P.z< -11.04&&fringe<3.96)discard;
  vec2 at=vec2((vUV.x-.5)*18.,vUV.y*16.);
  float slat=fract(at.x*6.2);
  float edge=smoothstep(.015,.16,slat)*(1.-smoothstep(.94,.99,slat));
  float fine=noiseAt(at*vec2(.124,.014));
  base*=edge*(.44+fine*.60);
  N=normalize(N+vec3((slat-.5)*.81,0.,0.));
`;
const shutterShade=`
  
  float column=abs(P.x);
  float halo=length(vec2(column,P.y-1.04));
  float focus=exp(-1.32*sq(halo-3.98));
  color*=.15+.10*focus;
  color+=vec3(.008,.025,.042)*exp(-.25*sq(column))*edge;
  color+=vec3(.107,.036,.009)*focus*(.32+.68*edge);
  color+=vec3(.17,.043,.005)*exp(-4.3*P.y)*exp(-.46*column);
  if(P.z< -11.04){
    color=vec3(.013,.009,.008)*(.24+.54*fine)+vec3(.103,.047,.018)*exp(-2.*abs(fringe-4.));
  }
`;

// A nocturne behind the shell. The moon is a lit sphere in angular space,
// not pinned to the screen. The far ridges have their own parallax.
const evening=`
  vec3 ray=-V;
  vec2 sky=ray.xy/max(.02,-ray.z);
  float k=sat(sky.y*2.);
  vec3 skyLight=mix(vec3(.77,.325,.154),vec3(.098,.23,.47),smoothstep(-.044,.086,sky.y));
  skyLight=mix(skyLight,vec3(.004,.012,.056),smoothstep(.023,.40,sky.y));
  vec2 cloud=sky*vec2(.026,.092)+vec2(.00023*saltTime,.049);
  float mist=noiseAt(cloud)+noiseAt(cloud*2.9)*.58+noiseAt(cloud*7.1)*.27;
  skyLight+=mix(vec3(.43,.201,.135),vec3(.041,.064,.126),smoothstep(.0,.12,sky.y))*smoothstep(.86,1.50,mist);

  vec2 m=(sky-vec2(.057,.098))/.034;
  float d=length(m);
  vec3 moonlight=vec3(.93,1.29,1.51);
  skyLight+=moonlight*(.117*exp(-.83*d)+.014*exp(-.19*d));
  vec3 normal=vec3(m,sqrt(max(0.,1.-d*d)));
  float lit=sat(dot(normal,vec3(-.69,.34,.64)));
  float craters=noiseAt(m*.033)+.45*noiseAt(m*.087)+.25*noiseAt(m*.20);
  vec3 orb=moonlight*(.20+1.7*lit)*(.67+.38*craters);
  skyLight=mix(skyLight,orb,1.-smoothstep(.987,1.012,d));

  vec2 grid=sky*125.+.1;
  float star=noiseAt((floor(grid)+.5)/128.);
  float pin=exp(-38.*dot(fract(grid)-.5,fract(grid)-.5));
  skyLight+=pin*smoothstep(.925,.992,star)*step(1.,d)*smoothstep(.035,.18,sky.y);
  color=skyLight;
`;
function landscape({stage,scene,light,attach}){
  const sky=attach(new PlaneGeometry(190,116),light.surface({wet:false,shade:evening}),0,16,-56);
  sky.renderOrder=10;
  const ridges=staticBatch(scene);
  const plane=stage.own(new PlaneGeometry());
  const ridge=light.surface({wet:false,shade:`
    float layer=floor((P.z+46.)/7.+.5);
    float v=P.x*.112+layer*7.;
    float slope=sin(v*.89)+.62*cos(v*1.78)+.43*sin(5.2*v)+.19*sin(12.58*v)+.1*cos(23.8*v);
    float h=-P.z*(.061-.013*layer+.023*slope)+.36;
    float relief=noiseAt(P.xy*.018)+.42*noiseAt(P.xy*.055);
    h+=.24*(relief-.70);
    if(P.y>h)discard;
    color=base*(.32+.34*relief)+vec3(.056,.097,.141)*exp(-.74*P.y);
    color+=vec3(.231,.114,.074)*smoothstep(.82,1.,P.y/h)*smoothstep(1.0,1.24,relief);
  `});
  for(let k=0;k<4;k++){
    // Limit rasterization of the four cutout ridges to the opening's
    // cone. Include both ends of the microphone's parallax path.
    const depth=46-7*k,roof=depth*(.128-.013*k)+.68;
    ridges.stamp(plane,ridge,0,roof*.5-.25,-depth,depth*.74,roof+.5,1,[0x614e72,0x423e60,0x20324c,0x13233a][k])
  }
  const hills=stage.own(ridges.finish()[0]);
  return value=>{sky.visible=hills.visible=value}
}

function vault(kit){
  const {stage,box,rod,light,attach,metal,wood,lamp,scene,U,flush,mirror}=kit;
  // Three planes, one draw. Keep the rear arch still and move the two
  // front shutters on the GPU. Their groove pattern travels with them.
  const blade=light.surface({color:0x275457,roughness:.58,metalness:.18,wet:false,reflector:studio,
    uniforms:U,vertexHeader:'uniform float aperture;',world:`
      if(worldPos.z> -11.04)worldPos.x+=9.*aperture*sign(instanceMatrix[3].x);
    `,paint:shutterPaint,shade:shutterShade});
  const shutters=staticBatch(scene),leaf=stage.own(new PlaneGeometry());
  for(const x of [-9,9])shutters.stamp(leaf,blade,x,8,-11,18,16,1,0xffffff);
  shutters.stamp(leaf,blade,0,8,-11.08,36,16,1,0xffffff);
  flush(shutters);
  const pipes=light.surface({roughness:.33,metalness:.91,wet:false,reflector:studio,uniforms:U,
    fragmentHeader:roomHeader,shade:pipeShade});
  const plates=staticBatch(scene),flute=stage.own(new CylinderGeometry(1,1,1,8,1,true));
  const gold=0xc38549,oak=0x87523b,glow=0xffad48;
  const arch=stage.own(new TorusGeometry(4,.158,5,32,Math.PI));
  const inlay=stage.own(new TorusGeometry(3.915,.022,4,36,Math.PI));
  for(let n=0;n<4;n++){
    const z=-2.9-2.48*n,y=.91-.092*n;
    plates.stamp(arch,wood,0,y,z,1,1,1,oak);
    plates.stamp(inlay,lamp,0,y,z+.155,1,1,1,glow);
    for(const side of [-1,1]){
      plates.stamp(box,wood,4*side,y*.5,z,.28,y,.37,oak);
      plates.stamp(box,lamp,3.915*side,y*.5,z+.19,.045,y,.028,glow)
    }
  }
  const banks=staticBatch(scene),glints=staticBatch(scene);
  for(const sign of [-1,1]){
    plates.stamp(box,wood,4.83*sign,5.15,-5,.23,10.48,12.1,oak);
    for(let i=0;i<32;i++){
      const phase=i/31,z=-.81-i*.257;
      const x=sign*(3.74+.61*Math.cos(phase*6.28));
      const height=3.35+.68*Math.sin(phase*10.36)+1.08*Math.cos(phase*5.87);
      banks.stamp(flute,pipes,x,height*.5,z,.121,height,.121,i%3?0xd3a368:0x82a5aa);
      if(i%4===0){
        glints.stamp(box,lamp,x-sign*.16,.73,z,.024,.98,.031,glow);
        glints.stamp(rod,metal,x-sign*.16,.17,z,.088,.32,.088,gold)
      }
    }
    plates.stamp(box,lamp,sign*2.95,.066,-5.58,.023,.042,8.85,glow);
    plates.stamp(box,metal,sign*3.58,.041,-5.58,1.24,.088,8.85,0x34281a)
  }
  flush(plates);flush(banks);mirror.exclude(...flush(glints));
  const sky=landscape(kit);
  return t=>sky(t>.0001||stage.frame===1)
}

// Preserve gesture positions at any viewport. A small horizontal head motion
// follows the microphone. Only the sound strings move under a finger.
export function buildHall({view,signals:s,update,ready,context}){
  const scale=Math.min(1.6,devicePixelRatio||1);
  const profile=new URLSearchParams(location.search).get('profile');
  const stage=new Stage({canvas:view,scale,maxScale:scale,minScale:.64,minFps:42,opaqueSort:frontToBack,
    adaptive:profile!=='native',
    maxPixels:2073600/(scale*scale),measure:true,offscreen:true,continuous:false});
  const {scene,camera,renderer}=stage;
  renderer.info.autoReset=false;
  scene.background=new Color(0x051323);
  const light=stage.own(new Lighting({direction:[-.56,.78,-.29],energy:[4.1,3.8,3.6],haze:.0007}));
  const L=light.uniforms;
  L.saltZenith.value.setRGB(.29,.50,.66);
  L.saltHorizon.value.setRGB(.22,.24,.21);
  L.saltGround.value.setRGB(.059,.086,.093);
  L.saltAir.value.setRGB(.009,.021,.029);
  const air=stage.own(new Atmosphere({lighting:light,smoke:0,flame:0,size:8,lightSteps:1,steps:1,
    density:.012,shafts:3,forward:.32,haze:[.035,.055,.071],range:24,
    skylights:{height:5.8,panes:[[-6.85,-6.25,-6.17,-3.18],[-5.65,-4.76,-5.43,-3.15],
      [-4.02,-7.77,-3.15,-3.40],[-2.81,-7.5,-2.61,-3.7],[-.44,-7.6,.41,-4.5]]}}));
  const lens=stage.pass=stage.own(new LensPass(renderer,{atmosphere:air,scale:.265,hdr:true,packed:true,
    bloom:.485,threshold:.55,contrast:1.09,saturation:1.08,vignette:.36,aperture:0,
    temporal:{history:.88,jitter:.85},sharpness:.09}));
  const mirror=stage.own(new PlanarReflection({hdr:lens.hdr,mips:true,width:640,height:360,power:1,distortion:.51}));
  stage.use(({renderer,scene,camera,frame})=>mirror.capture(renderer,scene,camera,frame));

  const U={time:L.saltTime,aperture:{value:0},meter:{value:0},ripple:{value:new Vector4()},
    struck:{value:s.selected},microphone:{value:new Vector2()},hover:{value:-1},
    threads:{value:s.strings},px:{value:800},motion:{value:1}};
  const surface=(roughness,metalness,shade)=>light.surface({roughness,metalness,wet:false,reflector:studio,
    uniforms:U,fragmentHeader:roomHeader,shade});
  const metal=surface(.26,.86,brassShade),wood=surface(.36,.20,woodShade),lamp=surface(.3,.4,lampShade);
  const box=stage.own(new BoxGeometry()),rod=stage.own(new CylinderGeometry(1,1,1,10));
  const attach=(geometry,material,x=0,y=0,z=0,parent=scene)=>{
    if(geometry!==s.cloth.geometry)stage.own(geometry);
    const obj=new Mesh(geometry,material);obj.position.set(x,y,z);parent.add(obj);return obj
  };
  const flush=batch=>{
    const objects=batch.finish();
    for(const obj of objects)stage.own(obj);
    return objects
  };
  const floor=attach(new PlaneGeometry(160,160),light.surface({wet:false,roughness:.16,
    reflector:mirror,uniforms:U,fragmentHeader:roomHeader,paint:pedals,shade:pool}));
  floor.rotation.x=-Math.PI*.5;mirror.exclude(floor);
  const kit={stage,s,light,scene,attach,box,rod,metal,wood,lamp,mirror,U,flush};
  const move=vault(kit),play=buildHarp(kit);

  const picker=new Raycaster(),plane=new Plane(new Vector3(0,0,1),0);
  const hit=new Vector3(),ndc=new Vector2();
  const trace=profile===null?null:[],sizes=trace&&[];
  let portrait=0;
  function fit(){
    const w=stage.width,h=stage.height;
    const unit=Math.min(w/4.23,h/3.98),span=h/unit;
    portrait=Math.max(0,Math.min(1,(1.48-w/h)*1.3));
    camera.fov=2*Math.atan(span/(2*5.25))*180/Math.PI;
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    U.px.value=stage.dimensions.y*5.25/span;
    const scale=Math.min(1,Math.sqrt(235000/(stage.dimensions.x*stage.dimensions.y)));
    mirror.setSize(Math.ceil(stage.dimensions.x*scale),Math.ceil(stage.dimensions.y*scale));
    if(sizes&&sizes.length<64)sizes.push({frame:stage.frame,w:stage.dimensions.x,h:stage.dimensions.y});
    lens.cut()
  }
  stage.onResize=fit;fit();
  function draw(dt){
    if(update(dt))stage.request();
    light.setTime(s.clock);
    U.ripple.value.set(s.pulse.x,s.pulse.y,s.age,1);
    U.microphone.value.set(s.micX,s.cover);
    U.aperture.value=s.open;U.meter.value=s.level;U.hover.value=s.hover;U.motion.value=+!s.reduced;
    const night=s.open;
    L.saltEnergy.value.setRGB(3.71-night*2.35,2.38+night*.05,1.3+night*2.56);
    air.fog.set(.013-.009*night,7.4-6.65*night,.32,24);
    air.uniforms.hazeColor.value.setRGB(.046-.02*night,.059,.074+.088*night);
    move(night);play();
    camera.position.set(.13-.18*s.micX,1.905+.035*night,5.23);
    camera.lookAt(0,1.16+.26*portrait,0)
  }
  stage.afterDraw=()=>{
    if(trace&&trace.length<2048)trace.push(performance.now());
    if(stage.frame===1)ready()
  };
  stage.onContext=lost=>{context(lost);mirror.invalidate();lens.cut()};
  stage.start(draw);
  return {
    request:()=>stage.request(),
    point(x,y,out){
      ndc.set(2*x-1,1-2*y);picker.setFromCamera(ndc,camera);
      if(!picker.ray.intersectPlane(plane,hit))return false;
      const t=(s.micZ-camera.position.z)/picker.ray.direction.z;
      out.set(.5+hit.x/s.width,(hit.y-s.bottom)/s.height,
        camera.position.x+t*picker.ray.direction.x,camera.position.y+t*picker.ray.direction.y);
      return true
    },
    report:()=>({renderer:'webgl2',...stage.report(),frame:stage.frame,mirrorBytes:mirror.bytes,lensBytes:lens.bytes,
      hdr:lens.hdr,times:trace||undefined,sizes:sizes||undefined}),
    dispose:()=>stage.dispose()
  }
}
