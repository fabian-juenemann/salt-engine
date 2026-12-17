import {ImpactCamera} from '../engine/impact-cues.js';
import {CaptureProxy} from '../engine/capture-cache.js';
import * as T from 'three';
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {Physics} from '../engine/physics.js';
import {ImpactSounds} from '../engine/impacts.js';
import {StructureReplay} from '../engine/replay.js';
import {LocalGravity} from '../engine/gravity.js';
import {Structure,wallGrid} from '../engine/structure.js';
import {PanelLight} from '../engine/fixtures.js';
import {ContactShadows} from '../engine/contact-shadows.js';
import {ParticleCloud} from '../engine/particles.js';
import {random} from '../engine/math.js';
import {metalwork,brass,gold,bronze,steel,graphite,blue,warm,ice,tau,finishOptions} from './lab-metalwork.js';

export function buildWall(stage,light,works,shadow,groundView,lean,rock,calm){
  const sim=stage.own(new Physics({hz:45,iterations:7,maxSteps:3}));sim.add({shape:'plane'});
  const blocks=wallGrid({cols:32,rows:16,size:[.35,.214,.24],gap:.007});
  const panel=ceramicPanel(stage,light,blocks,lean),mesh=panel.mesh;
  const rnd=random(4224),color=new T.Color();
  for(let i=0;i<blocks.length;i++){
    const x=i%32,y=i>>5;
    const hot=y===0&&x>=10&&x<=21;
    color.set(hot?0xd33e20:y===0?0x242922:0xf9fcff).multiplyScalar(.82+.28*rnd());mesh.setColorAt(i,color)
  }
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);works.add(mesh);shadow.cast(mesh);
  for(let i=10;i<=21;i++)blocks[i].capacity=18;
  const wall=stage.own(new Structure(sim,blocks,{mesh,maxBodies:32,chunk:16,onRelease:releaseTile}));
  const tape=stage.own(new StructureReplay(wall,{seconds:6,hz:30,maxBytes:lean?262144:524288}));
  const impacts=stage.own(new ImpactSounds(sim,{replay:tape,material:'stone',volume:.32,roughness:.6,resonance:.55}));
  const zones=stage.own(new LocalGravity(sim));
  const fx=atrium(stage,light,works,shadow,groundView,lean,rock,panel,calm)
  return {sim,wall,tape,impacts,zones,fx}
}

// Draw the entire lustre-glaze panel once. Each loose tile retains its original
// rectangle, even when the structure solver combines it with neighbours.
function firebird(lean){
  const c=document.createElement('canvas'),s=lean?.625:1;
  c.width=1792*s;c.height=512*s;
  const g=c.getContext('2d',{alpha:false}),rand=random(76122);
  g.scale(s,s);g.translate(896,0);g.lineJoin='round';g.lineCap='round';
  const ink='#102933',gold='#e6ac50',rim='#ffe5ac',ivory='#ffefd7',blue='#186577',jade='#1c9190';
  function paint(d,body,line,w=2){
    const p=new Path2D(d);
    if(body){g.fillStyle=body;g.fill(p)}
    if(line){g.strokeStyle=line;g.lineWidth=w;g.stroke(p)}
  }
  function dot(x,y,r,body,line,w=1){
    g.beginPath();g.arc(x,y,r,0,tau);
    if(body){g.fillStyle=body;g.fill()}
    if(line){g.lineWidth=w;g.strokeStyle=line;g.stroke()}
  }
  function gradient(y,end,...cs){
    const m=g.createLinearGradient(0,y,0,end);
    cs.forEach((v,i)=>m.addColorStop(i/(cs.length-1),v));
    return m
  }
  g.fillStyle=gradient(0,511,'#0c273d','#163e51','#1e6670','#0b3145');g.fillRect(-896,0,1792,512);
  for(let i=0;i<96;i++){
    const a=tau*i/96;
    g.save();g.translate(0,245);g.rotate(a);
    g.globalAlpha=i%4?.155:.44;
    paint('M0 74L-4 930L8 930Z',i%3?jade:gold);
    g.restore()
  }
  for(let i=0;i<286;i++)dot(rand()*1780-890,rand()*512,.6+rand()*2.9,i%2?gold:rim);
  for(const r of [200,206,214,220,231,236,255,318,324,374,466])dot(0,245,r,null,r<214?gold:'#368181',r%3===0?4:1.75);
  dot(0,245,189,gradient(64,455,'#d66422','#ffbc5f','#c34706','#602522'),rim,5);
  for(let i=0;i<66;i++){
    const a=tau*i/66;dot(211*Math.cos(a),245+211*Math.sin(a),i%3?1.9:4,rim)
  }
  // Individually tapered flights, barbs and the small coverts of each wing.
  function feather(x,y,X,Y,w,k,body,lining){
    g.save();g.translate(x,y);
    const length=Math.hypot(X-x,Y-y);
    g.rotate(Math.atan2(Y-y,X-x));g.scale(length/100,1);
    const f=(t,b=0)=>t+' '+(k*(1-t/100)*t*.04+b);
    paint('M0 0Q'+f(54,-w)+' 100 0Q'+f(55,w)+' 0 0Z',body,ink,2.4);
    paint('M2 0Q'+f(52)+' 95 0',null,lining,1.3);
    for(let i=2;i<9;i++){
      const h=i*8,p=h/100;
      const edge=k*2*p*(1-p),side=.83*w*2*p*(1-p);
      paint('M'+h+' '+(edge-side)+'L'+(h+11)+' '+edge+'L'+h+' '+(edge+side),null,lining,.55)
    }
    g.restore()
  }
  for(const sign of [-1,1]){
    g.save();g.scale(sign,1);
    for(let i=0;i<9;i++){
      const x=820-i*58;
      feather(65,280,x,40+i*51,96,-115+i*4,i%2?'#a5642e':'#d09144',rim)
    }
    for(let i=0;i<9;i++){
      const x=805-i*52;
      feather(184,200+i*7,x,33+i*49,80,-47+i*3,i%2?ivory:'#dfbd7d',i%2?'#bf7623':rim)
    }
    for(let i=0;i<10;i++){
      const x=574-i*30;
      feather(35,244,x,97+i*36,68,-61,i%2?blue:jade,rim);
      dot(x-40,99+i*36,8,ink,gold,3)
    }
    paint('M25 333Q67 145 398 96Q279 139 218 222Q141 317 25 333Z',
      gradient(100,332,'#d38432',rim,gold,'#a55613'),ink,5);
    for(let i=0;i<6;i++)feather(33,278,382-i*38,95+i*43,49,-25,ivory,'#a95622');
    for(let i=0;i<4;i++)feather(8,295,181-i*17,178+i*35,39,-24,gold,ink);
    for(let i=0;i<4;i++)feather(0,317,57+i*45,498,61,24,ivory,bronzeInk);
    g.restore()
  }
  // Neck, head and crest in silhouette. Restrict dark edges to the design,
  // leaving the material shader to add individual chips and glaze variation.
  paint('M-54 216C-23 181 -8 181 0 150Q-9 135 -29 125Q6 110 52 137Q89 145 113 176Q75 183 49 186Q37 201 70 245C116 330 57 372 0 428C-83 376 -131 290 -54 216Z',
    gradient(140,391,ivory,'#e98d38','#ce4f14','#803719'),ink,6);
  paint('M60 150Q120 139 118 188L101 177L54 179Z',gold,ink,4);
  for(let i=0;i<3;i++)feather(13,145,-113+i*27,107-i*28,23,-23,rim,bronzeInk);
  paint('M-19 207Q17 193 39 186Q22 213 47 237L15 226L4 251L-10 222L-27 228Z',ivory,ink,3);
  paint('M-4 145L51 154L75 152L57 168L27 162Z',ink);
  dot(49,156,6,rim);dot(50,156,3,ink);
  for(let k=0;k<4;k++)for(let i=-2;i<=2;i++){
    const a=i*(14-k*2);
    feather(a,239+k*29,a*1.72,295+k*32-Math.abs(i)*7,22,0,k%2?gold:'#e98327',rim)
  }
  for(let k=0;k<2;k++){
    g.save();g.scale(k?-1:1,1);
    for(let i=0;i<4;i++){
      g.save();g.translate(0,i*27);
      paint('M245 512Q326 373 439 400Q534 421 663 327T899 372V524Z',
        i%2?'#143d52':'#1c7981',i%2?'#e7b45b':'#9dccba',4);
      g.restore()
    }
    g.restore()
  }
  for(let i=0;i<3;i++){
    g.lineWidth=i===2?5:1.8;g.strokeStyle=i===1?ivory:gold;
    const r=6+6*i;g.strokeRect(-896+r,r,1792-r*2,512-r*2)
  }
  const map=new T.CanvasTexture(c);map.name='Firebird glaze';
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=2;return map
}
const bronzeInk='#995123';

const ceramic=`
  float front=smoothstep(.453,.497,abs(tilePoint.z));
  float rim=max(abs(tilePoint.x),abs(tilePoint.y));
  vec2 clayUV=uv0*vec2(8.,2.8)+tilePoint.z*vec2(.215,-.129);
  float grain=noiseAt(clayUV);
  float chip=smoothstep(.449,.499,rim+.019*(grain-.5));
  float glaze=front*(1.-chip);
  float gilt=smoothstep(.29,.64,base.r)*smoothstep(.049,.47,base.g)*(1.-smoothstep(.18,.62,base.b));
  float baked=.51+.59*noiseAt(clayUV*.26)+.25*grain;
  vec3 clay=vec3(.286,.114,.05)*baked;
  float support=1.-step(.0,uv0.y);
  vec3 enamel=mix(base*(.82+.17*baked),clay,chip);
  base=mix(mix(clay,enamel,front),vTint,support);
  rough=mix(.72,.235+.125*(grain-.5),glaze);
  rough=mix(rough,.33,support);
  metal=glaze*mix(.09,.92,gilt);
  ao*=mix(.48+.19*baked,.98,smoothstep(.007,.038,.5-rim));
  float red=step(.24,vTint.r)*support;
  float pylon=(1.-smoothstep(.38,.47,rim))*red;
  emit+=vec3(.72,.034,.007)*(.38+.33*beat.x)*pylon;
  emit+=vec3(.77,.126,.024)*pylon*(1.-smoothstep(.04,.11,abs(tilePoint.y)));
  emit+=vec3(1.,.51,.12)*gilt*glaze*(.071+beat.y*.21);
  N=normalize(N+vec3(grain-.5,baked-.72,0.)*.065*glaze);
`;
export function ceramicPanel(stage,light,blocks,lean){
  const key=new PanelLight({position:[1.82,5.63,3.39],target:[0,1.56,0],width:6.7,height:2.86,color:0xffe6c6,power:8.7});
  const source=new RoundedBoxGeometry(1,1,1,1,.038),geo=stage.own(mergeVertices(source));
  source.dispose();
  const proxy=stage.own(new T.BoxGeometry()),beat=new T.Vector2();
  const rest=new Float32Array(2*blocks.length);
  for(let i=0;i<blocks.length;i++){
    rest[i*2]=blocks[i].position[0];rest[i*2+1]=blocks[i].position[1]
  }
  geo.setAttribute('tileCenter',new T.InstancedBufferAttribute(rest,2));
  proxy.setAttribute('tileCenter',geo.attributes.tileCenter);
  const map=stage.own(firebird(lean));
  const material=light.surface({name:'Cobalt and gold lustre',map,lamp:key,probes:false,filter:false,wet:false,soft:'pcf',
    reflection:.55,uniforms:{beat:{value:beat}},
    vertexHeader:'attribute vec2 tileCenter; varying vec3 tilePoint;',
    deform:`tilePoint=position;texcoord=(tileCenter+position.xy*vec2(.35,.214)+vec2(5.712,-.221))/vec2(11.424,3.315);`,
    fragmentHeader:'varying vec3 tilePoint; uniform vec2 beat;',paint:ceramic});
  const mesh=stage.own(new T.InstancedMesh(geo,material,blocks.length));
  return {mesh,beat,proxy}
}

// Impulses are fixed per structural group. Replays record only the resulting
// rigid poses. Tiny chips, dust and camera response all use that same clock.
export function releaseTile(body,ids){
  const ai=ids[0]*2.39996323;
  const {x,y}=body.position;
  body.velocity.x+=.37*Math.sin(ai*.44)+x*.135;
  body.velocity.y+=.14+.24*Math.cos(ai);
  body.velocity.z+=.32*y+1.23*Math.cos(ai*.64);
  body.angularVelocity.set(1.66*Math.sin(ai),2.16*Math.cos(ai),.82*Math.sin(ai*4))
}

function court(stage,light,root,shadow,lean){
  const m=metalwork(),b=light.surface({...finishOptions,reflection:.29,lamp:false,filter:false});
  const marble=[0x304954,.48,.21],black=[0x192527,.61,.09],bronzeDark=[0x623720,.38,.76];
  const rand=random(641);
  for(const s of [-1,1]){
    for(let i=-1;i<=5;i++){
      const x=s*7.51,z=-6.7+i*2.35;
      m.block(marble,[x,4,z],1.18,8,1.18);
      for(const j of [-1,1]){
        m.block(bronzeDark,[x+s*j*.43,3.9,z+.593],.11,7.8,.086);
        m.block(graphite,[x-s*.6,3.9,z+j*.44],.061,7.8,.058)
      }
      for(const y of [.13,.4,4.33,4.39,7.67])m.block(y===.4?brass:black,[x,y,z],1.28,y===.13?.24:.036,1.28);
      m.block(i%2?ice:warm,[x-s*.643,3.8,z+.23],.017,6.42,.032);
    }
    for(let i=0;i<11;i++){
      const x=s*(2.84+.55*i);
      m.block(i%2?black:marble,[x,4.5,-7.12],.356,9,.54,[0,-.52,0]);
      m.block(bronze,[x-.02,4.5,-6.705],.153,8.95,.047);
      if(i%3===0)m.block(ice,[x+.121,4.1,-6.64],.025,7.6,.02)
    }
    for(let i=0;i<5;i++){
      m.block(blue,[s*6.02,1.91,-.44-i*.065],.18,3.82,.14);
      m.block(i%2?gold:bronze,[s*(5.928+.018*i),1.9,-.35-i*.06],.025,3.8,.027)
    }
    for(const [w,h,d,y] of [[.62,.16,1,.08],[.48,.112,.82,.22],[.45,.09,.75,3.84]]){
      m.block(brass,[s*6.02,y,-.485],w,h,d)
    }
    for(const y of [.45,3.71])m.block(warm,[s*6.024,y,-.405],.32,.042,.46);
    for(let i=0;i<22;i++){
      const z=4.46-.49*i;
      m.block(blue,[s*(6.26+rand()*.28),.075,z],.41,.138,.456);
      if(i%3===0)m.block(ice,[s*6.086,.082,z],.023,.018,.343)
    }
  }
  // An open atrium behind the tiles. The masonry masks sunlight, causing
  // the shaft behind each moving section to widen as the wall gives way.
  for(let i=0;i<=10;i++)m.block(blue,[0,7.57,-7+i*1.52],17,.7,.52);
  const ceiling=m.mesh(stage,root,b);shadow.cast(ceiling);
  const sunrise=[0xff7834,.6,.11,.73];
  m.block([0x451c16,.55,.44],[0,3.41,-9.6],7.1,7,.31);
  for(const r of [2.91,2.77,2.68,1.84,1.74,1.04]){
    m.ring(r===2.77||r===1.74?warm:brass,[0,2.7,-9.28],r,.055,null,Math.round((lean?32:44)*Math.sqrt(r)),6)
  }
  m.add(new T.CircleGeometry(1.67,lean?48:72),sunrise,[0,2.7,-9.31]);
  for(let i=0;i<36;i++){
    const a=i*tau/36;
    m.block(i%3?bronze:gold,[Math.sin(a)*2.29,2.7+Math.cos(a)*2.29,-9.24],.064,.686,.078,[0,0,-a])
  }
  m.mesh(stage,root,b)
}

const paving=`
  vec2 q=abs(fract(P.xz*vec2(.63,.98)+.5)-.5);
  float variation=noiseAt(P.xz*vec2(.057,.104));
  float grout=1.-smoothstep(.0012,.005+.54*fwidth(q.y),min(q.x,q.y));
  vec2 rail=abs(abs(P.xz)-vec2(6.11,.68));
  float gap=min(min(rail.x,rail.y),abs(rail.y-.042));
  float trim=1.-smoothstep(.0016,.009+.23*fwidth(P.z),gap);
  trim*=1.-smoothstep(5.92,6.04,abs(P.x));
  base=mix(base*(1.-.56*grout),vec3(.65,.316,.063),trim);
  metal=mix(.27,.88,trim);
  rough=.212+.107*variation+.24*grout;
  ao*=mix(.67,1.,smoothstep(.01,.47,abs(P.z)));
  N=normalize(N+vec3(variation-.5,0.,noiseAt(P.xz*.19)-.5)*.032);
`;

export function atrium(stage,light,root,shadow,mirror,lean,rock,panel,calm){
  court(stage,light,root,shadow,lean);
  const shade=stage.own(new ContactShadows({size:lean?[128,88]:[240,160],
    min:[-7.2,-4],max:[7.2,5.6],reach:.46,softness:.162,strength:.94}));
  const floor=new T.Mesh(stage.own(new T.PlaneGeometry(72,72)),
    light.surface(shade.surface({name:'Wet slate',color:0x435758,probes:false,filter:false,lamp:false,soft:'pcf',
      wet:false,map:rock,tile:[14,14],reflector:mirror,reflection:1.04,paint:paving})));
  floor.rotation.x=-Math.PI*.5;root.add(floor);mirror.exclude(floor);
  const cloud=(opts,x,y,z)=>{
    const effect=stage.own(new ParticleCloud(opts));
    effect.mesh.position.set(x,y,z);root.add(effect.mesh);mirror.exclude(effect.mesh);return effect
  };
  const specks=cloud({shadow,count:lean?560:1900,extent:[6.5,2.13,3.8],speed:[.016,.12],rise:.19,
    size:[.005,.028],life:[3,7],start:0xffe6b9,end:0xb8eef7,power:1.56,opacity:.61,swirl:.047},0,1.76,-.28);
  const chips=cloud({count:lean?520:1152,burst:true,extent:[2.02,.37,.11],speed:[.72,5.5],rise:2.17,
    wind:[0,-9.8,1.46],delay:.39,life:[1.2,2.25],size:[.014,.055],power:1.13,opacity:.96,stretch:.015,
    start:0xffd489,end:0xf9bc69,seed:6682},0,.41,.26);
  const dust=cloud({count:lean?124:232,burst:true,emissive:false,extent:[2.01,.26,.31],
    speed:[.92,4.4],rise:.57,wind:[.148,.18,.12],power:.63,opacity:.27,life:[1.15,3.02],
    delay:.64,size:[.21,1.12],start:0xd9b690,end:0x728198,seed:8845},0,.26,.34);
  const shock=cloud({count:lean?80:157,burst:true,emissive:false,extent:[2.4,.15,.4],
    speed:[.74,2.8],rise:.14,wind:[0,.16,.36],power:.65,opacity:.27,life:[1.36,2.62],
    delay:.84,size:[.18,.92],start:0xe3c9ac,end:0x67636c,seed:6644},0,.124,1.42);
  const impulse=new ImpactCamera(stage.camera),impulses={camera:true};
  function show(t,lunar){
    const h=stage.dimensions.y,m=lunar?.69:1,el=t*m;
    shade.update(panel.mesh);
    chips.wind.y=lunar?-2.4:-9.8;
    chips.seek(t-.039,h);dust.seek(el-.096,h);shock.seek(el-.49,h);
    specks.seek(calm?0:t<0?stage.time:el,h);
    panel.beat.set(calm?.4:.5+.5*Math.sin(3.43*(t<0?stage.time:t)),el<0?0:Math.exp(-el*5.45));
    impulse.seek(el,impulses.camera&&!calm?1:0)
  }
  // A bevel is smaller than one texel of both secondary projections.
  // Keep the full geometry for the camera, picking and contact bounds.
  const secondaryView=new CaptureProxy().add(panel.mesh,{geometry:panel.proxy});
  const secondary=render=>secondaryView.run(render);
  show(-1,false);return {show,secondary,impulses,chips,dust,shock,shade}
}
