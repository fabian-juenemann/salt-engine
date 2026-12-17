import * as T from 'three';
import {SunWindow} from '../engine/glass.js';
import {ParticleCloud} from '../engine/particles.js';
import {metalwork,brass,gold,bronze,steel,graphite,blue,tau,finishOptions} from './lab-metalwork.js';

const {cos,sin,PI}=Math,center=[-.45,.84,2.05],origin=[0,0,0];
const floor=[-PI/2,0,0];
const porcelain=[0xffe6c6,.18,.04],enamel=[0x239892,.24,.68],black=[0x060f15,.32,.5];
// The studio already has local room reflections and daylight. Reserve the
// synthetic strip cards for the separate product photography scene.
const instrument={...finishOptions,name:'Brushed brass and nickel',shade:''};
const copper=[0xb97543,.34,.86],nickel=[0xb1babc,.38,.84];
const halo=[0xd4aa74,.39,.45,.038],lamp=[0xffa636,.29,.12,.43];
const artX=-1.28,artY=2.24;

// Linear transmission of a segmented roof window. Architecture, shadowed
// shafts and the optical inserts use the same pane coordinate system.
export function roseWindow(stage,light,lean){
  const c=document.createElement('canvas'),s=lean?256:512;
  c.width=c.height=s;
  const g=c.getContext('2d',{alpha:false});
  g.scale(s/14,s/14);g.translate(7,7);
  g.fillStyle='#13262f';g.fillRect(-7,-7,14,14);
  g.rotate(-.53);
  const palette=['#129fc6','#0c476d','#ffe0ac','#da6231','#40c9a7','#faaf50'];
  for(let i=0;i<32;i++){
    const a=tau*i/32;
    const ring=(r,R,col,w)=>{
      g.beginPath();g.arc(0,0,R,a,a+tau/32);g.arc(0,0,r,a+tau/32,a,true);g.closePath();
      g.fillStyle=col;g.fill();g.lineWidth=w;g.strokeStyle='#04080c';g.stroke()
    };
    const side=sin(a-.53);
    ring(.47,1.52,palette[(i+2)%6],.048);
    ring(1.52,1.64,'#ffd58f',.035);
    ring(1.64,3.8,side>.38?palette[i%2]:palette[2+i%4],i%4===0?.12:.044);
    ring(3.8,6.8,palette[i%3===0?2:i%2],.085);
  }
  g.beginPath();g.arc(0,0,.49,0,tau);g.fillStyle='#fff5cf';g.fill();
  const map=stage.own(new T.CanvasTexture(c));
  map.name='Rose window transmission';
  return new SunWindow(light,{map,origin:[-8.06,-4.71,4.65],u:[14,0,0],v:[0,14,0],lod:.4,feather:.08})
}

export const slabFinishes=[0x5c6869,0x2d3e42,0x314349,0x354347,0x495853];
export const studioFloor=`
  {
  vec2 dial=P.xz-vec2(-.45,2.05);
  float radius=length(dial);
  vec2 grid=abs(fract((P.xz+.09)/1.5)-.5)*1.5;
  float seam=1.-smoothstep(.002,.006+.62*fwidth(radius),min(grid.x,grid.y));
  float r0=abs(radius-1.08);
  float rings=min(abs(r0-.093),min(abs(r0-.078),abs(radius-1.48)));
  float band=1.-smoothstep(.001,.0035+fwidth(radius)*.54,rings);
  float theta=atan(dial.y,dial.x)*.15915494;
  float marks=abs(fract(theta*144.+.5)-.5);
  float fw=max(.007,fwidth(radius));
  float sectors=step(abs(fract(theta*12.+.5)-.5),.036);
  float line=max(.022+.037*sectors,.0);
  float tick=(1.-smoothstep(line,line+fw*8.,marks))*(1.-smoothstep(.017+.046*sectors,.02+.046*sectors+fw,r0));
  float inlay=max(band,tick);
  base*=1.-.7*seam;
  base=mix(base,vec3(.69,.34,.085),inlay);
  rough=mix(.46,.22,inlay);
  metal=mix(.17,.95,inlay);
  float contact=smoothstep(.57,.84,radius);
  ao*=.18+.82*contact;
  base*=.43+.57*contact;
  vec2 refr=dial+saltSun.xz*.78/max(saltSun.y,.19);
  float lensArea=dot(refr,refr);
  float fringe=length(refr*vec2(1.,.62));
  float light=(.23*exp(-7.*lensArea)+.14*exp(-420.*sq(fringe-.31)));
  emit+=vec3(.93,.63,.24)*light*saltDay*sat(saltSun.y*4.)*(1.-saltRain*.69);
  }
`;

// A small mechanical sun. The ring stacks are individual rigid surfaces,
// allowing the engine to solve refraction at their real vertex positions.
function mechanism(stage,root,light,probe,lean){
  const drive={value:0};
  const mat=light.surface({...instrument,reflector:probe,shadow:false,wet:false,
    name:'Clockwork sun',uniforms:{charge:drive},fragmentHeader:'uniform float charge;',
    shade:`
      vec3 delta=vec3(-.45,.84,2.05)-P;
      float r2=max(.001,dot(delta,delta));
      vec3 L=delta*inversesqrt(r2);
      float lamp=dot(N,L)*.5+.5;
      float glint=pow(max(0.,dot(R,L)),12.);
      vec3 amber=vec3(1.,.41,.075);
      color+=amber*(base*lamp*.17+edgeF*(.037+.49*glint))*(1.+charge*2.)/(r2+.082);
      float fiery=1.-smoothstep(.024,.033,r2);
      float veins=.3+.48*noiseAt(uv0*.32)+.22*noiseAt(uv0*.081);
      color=mix(color,vec3(2.48,1.29,.21)*veins*(1.+1.78*charge)*(1.35-.98*pow5(1.-nv)),fiery);
    `});
  const m=metalwork(),segments=lean?40:64;
  m.sphere(lamp,origin,.15,lean?18:28);
  m.ring(copper,origin,.183,.004,[.39,.12,.08],segments,6);
  m.spindle(brass,[0,-.565,0],[0,.565,0],.011);
  for(const s of [-1,1]){
    m.sphere(gold,[0,s*.556,0],.038,lean?10:14);
    m.lathe(steel,[0,s*.429,0],[[0,-.045],[.021,-.039],[.021,.039],[0,.045]],16);
    m.sphere(blue,[0,s*.212,0],.044,lean?10:14);
    m.ring(gold,[0,s*.212,0],.044,.005,floor,24,5)
  }
  const knot=m.mesh(stage,root,mat,center);
  knot.rotation.z=-.42;
  const layers=[];
  for(let j=0;j<3;j++){
    const r=[.545,.443,.315][j],w=[.015,.009,.012][j];
    const c=[brass,steel,gold][j];
    m.lathe(c,origin,[[r-w,-.024],[r+w*.65,-.024],[r+w,-.017],[r+w,.017],[r+w*.65,.024],[r-w,.024],[r-w,-.024]],segments);
    for(const dy of [-.02,.02])m.ring(j===1?enamel:gold,[0,dy,0],r+w,.004,floor,segments,5);
    const count=[60,24,12][j];
    for(let i=0;i<count;i++){
      const a=i*tau/count,R=r+w+.001;
      m.block(i%5===0?copper:black,[R*sin(a),0,R*cos(a)],i%5===0?.013:.007,i%5===0?.032:.019,.003,[0,a,0])
    }
    const a=[-1.01,1.78,.66][j],p=[r*sin(a),0,r*cos(a)],b=[.076,.063,.053][j];
    m.sphere([enamel,porcelain,bronze][j],p,b,lean?12:18);
    m.ring(gold,p,b,.006,[.98,.12,.34],lean?16:24,6);
    m.sphere(gold,[-p[0],0,-p[2]],.025,lean?8:12);
    layers.push(m.mesh(stage,root,mat,center))
  }
  const objects=[knot,...layers];
  for(const o of objects)o.renderOrder=-3;
  return {objects,drive,rotate(phase){
    layers[0].rotation.set(.98,-.3+phase*.18,-.34,'ZXY');
    layers[1].rotation.set(.12+phase*.35,.46,-.39,'ZXY');
    layers[2].rotation.set(-.56,.29+phase*.46,.34,'ZYX')
  }}
}

export function observatory(stage,light,root,probe,shadow,lean){
  const rig=mechanism(stage,root,light,probe,lean);
  const m=metalwork(),mat=light.surface({...instrument,reflection:.52});
  const n=lean?48:80;
  // Pressure ring and turned foot. The diameter clears the optical sphere
  // at y=.17. Its lower dome rests inside the socket.
  const at=[center[0],0,center[2]];
  m.lathe(blue,at,[[.15,.003],[.636,.003],[.652,.012],[.652,.044],[.61,.062],[.61,.092],[.528,.121],[.48,.174],[.401,.116],[.33,.034]],n);
  for(const [r,y,t,c] of [[.644,.043,.012,gold],[.58,.102,.008,brass],[.511,.148,.014,bronze],[.487,.167,.006,gold],[.611,.072,.005,copper]]){
    m.ring(c,[at[0],y,at[2]],r,t,floor,n,t<.009?5:7)
  }
  for(let i=0;i<80;i++){
    const a=tau*i/80;
    m.block(i%5?brass:nickel,[at[0]+sin(a)*.624,.046,at[2]+cos(a)*.624],i%5?.011:.023,.04,.031,[.77,a,0,'YXZ'])
  }
  // Narrow, external carrying hoop. Two spindle bosses locate the instrument.
  const frame=[.096,-.09,.42],turn=new T.Euler(...frame);
  m.ring(bronze,center,.891,.025,frame,n,8);
  m.ring(gold,center,.917,.008,frame,n,6);
  m.ring(steel,center,.858,.005,frame,n,6);
  for(const s of [-1,1]){
    const p=new T.Vector3(0,s*.866,0).applyEuler(turn).add(new T.Vector3(...center));
    m.sphere(gold,p.toArray(),.061);
    m.ring(blue,p.toArray(),.06,.01,frame,28)
  }
  for(let i=0;i<5;i++){
    const x=-3.9+i*1.35;
    const count=lean?28:40;
    m.lathe(graphite,[x,0,.3],[[.16,.002],[.427,.002],[.424,.033],[.37,.057],[.289,.085],[.25,.056]],count);
    m.ring(gold,[x,.036,.3],.409,.007,floor,count,5);
    m.ring(nickel,[x,.075,.3],.307,.005,floor,count,5)
  }
  const plinth=m.mesh(stage,root,mat);shadow.cast(plinth);
  const rib=[0x35444a,.46,.54],stone=[0x283b3e,.58,.21];
  for(let i=0;i<=24;i++){
    const x=-4.57+i*.274;
    const ribHeight=4.75;
    m.block(i%3===0?bronze:rib,[x,2.4,-3.93],.064,ribHeight,.217,[0,-.52,0]);
    if(i%3===0)m.block(i%2?copper:nickel,[x+.05,1.61,-3.881],.014,2.94,.04)
  }
  for(let i=0;i<6;i++)m.block(blue,[artX,.32+.77*i,-3.81],6.9,.034,.14);
  for(let i=0;i<32;i++){
    const z=-3.98+i*.284;
    m.block(i%5===0?bronze:rib,[2.107,2.4,z],.081,4.76,.18,[0,.57,0]);
    if(i%4===0)m.block(copper,[2.046,1.83,z-.04],.012,3.55,.026)
  }
  for(let i=0;i<4;i++){
    const y=.18+1.18*i;
    m.block(i===0?copper:stone,[2.023,y,.37],.042,.034,8.58);
    m.block(i===0?copper:stone,[artX,y,-3.682],6.9,.034,.05)
  }
  for(let i=0;i<14;i++){
    const z=-3.67+.376*i;
    m.block(blue,[artX,4.685,z],6.99,.214,.076);
    if(i%4===0)m.block(nickel,[artX,4.568,z],6.95,.016,.047)
  }
  // Copper louvres continue around the west colonnade. Leave the openings
  // physically open to the sky so the moving sun can rake the floor.
  for(let i=0;i<25;i++){
    const z=-3.98+i*.356;
    m.block(i%4===0?bronze:stone,[-5.37,2.4,z],.41,4.75,.194,[0,-.69,0]);
    if(i%5===0)m.block(nickel,[-5.158,1.88,z+.012],.042,3.54,.034)
  }
  for(const z of [-3.34,.59,3.87]){
    m.block(blue,[-5.11,2.4,z],.32,4.8,.24);
    m.block(brass,[-4.934,2.4,z-.09],.037,4.8,.048)
  }
  for(let i=0;i<9;i++){
    m.block(i%3===0?bronze:brass,[-3.29,.21+i*.49,-1.78],.627,.031,.627);
    if(i===3||i===6)m.block(i===3?copper:nickel,[-3.29,.23+i*.49,-1.465],.616,.023,.014)
  }
  // A segmented lunar aperture in the back wall.
  const window=[artX,artY,-3.53];
  m.lathe(black,window,[[0,-.16],[1.97,-.16],[2.012,-.12],[2.012,.03],[1.9,.04],[0,.04]],n,[PI/2,0,0]);
  for(let i=0;i<36;i++){
    const a=tau*i/36,b=tau*.0265;
    m.add(new T.RingGeometry(.685,1.786,3,1,a,b),i%9===0?brass:i%3===0?enamel:rib,[artX,artY,-3.47]);
    m.block(i%3?brass:gold,[artX+cos(a)*1.334,artY+sin(a)*1.334,-3.405],1.3,.018,.116,[0,0,a])
  }
  for(const [r,w,c] of [[1.99,.031,bronze],[1.84,.025,halo],[1.57,.013,brass],[.89,.021,gold],[.705,.028,copper],[.65,.048,bronze],[.33,.017,copper]]){
    m.ring(c,[artX,artY,-3.332],r,w,origin,Math.round(n*Math.min(.94,Math.sqrt(.5*r))),6)
  }
  const walls=m.mesh(stage,root,mat);shadow.cast(walls);
  const dust=stage.own(new ParticleCloud({count:lean?420:1400,extent:[3.2,1.42,3.12],speed:[.018,.066],rise:.035,
    size:[.002,.013],life:[5,9],start:0xffe6b9,end:0xb8eef7,power:.88,opacity:.43,shadow,ambient:.12,swirl:.013}));
  dust.mesh.position.set(-1.17,1.22,1.34);root.add(dust.mesh);
  rig.rotate(0);
  return {...rig,dust}
}

export function sphereFinish(i){
  if(i===1||i===3)return {
    // Mineral inclusions in the ceramic samples follow the object in world
    // units. The same packed colour tile is already resident for the floor.
    paint:`
      vec3 q=P*1.74;
      vec2 p=vec2(dot(q,vec3(.39,.57,-.46)),dot(q,vec3(-.25,.117,.685)));
      float j=noiseAt(p*.03)+.42*noiseAt(p*.07)+.24*noiseAt(p*.15)+.115*noiseAt(p*.34);
      float vein=abs(sin((p.x+p.y*.66+j*.42)*6.));
      float ribbon=(1.-smoothstep(.0,.14,vein))+.22*(1.-smoothstep(.1,.37,vein));
      base*=.59+.42*j;
      base=mix(base,`+(i===1?'vec3(.43,.39,.17)':'vec3(.093,.143,.137)')+`,sat(.52*ribbon));
      rough+=.069*(j-.78);
    `
  };
  return {paint:i===2?`
    float grain=noiseAt(uv0*vec2(.31,3.93));
    rough+=.088*(grain-.5);
    base*=.91+.18*grain;
  `:''}
}
