import {stripHighlights,studioBackdrop} from '../engine/studio-light.js';
import * as T from 'three';
import {plateMaps,plateSurface,plateGeometry} from './plate.js';
import {OrbitGlide} from '../engine/lens-views.js';
import {PanelLight} from '../engine/fixtures.js';
import {smooth,damp} from '../engine/math.js';
import {metalwork,brass,gold,bronze,steel,graphite,blue,tau,cards,finishOptions} from './lab-metalwork.js';

const {sin,cos,PI}=Math,down=[PI/2,0,0],center=[0,0,-2.4],zero=[0,0,0];
const rim=[0x434a50,.26,.91],rubber=[0x101419,.53,.19],ink=[0x090d11,.31,.41],
  red=[0xa0190a,.26,.31],enamel=[0xf8e8c1,.25,.13],sapphire=[0x1e363b,.218,.76];
const around=(a,y,r)=>[r*sin(a),y,r*cos(a)];
const cross=(a,x=0,z=0)=>[x,a,z,'YXZ'];
const cool=[0x65b9d1,.38,.43,.45];
const lensCards=cards+stripHighlights([
  {axis:[1,.43,0],offset:.27,width:.068,softness:.027,color:[.22,.6,1]},
  {axis:[1,0,.66],offset:-.19,width:.057,softness:.063,color:[1,.51,.19]}
],{mask:{axis:[0,1,0],low:.02,high:.85},strength:.79,fade:1});
export function lensLighting(){
  const lamp=new PanelLight({width:1.72,height:6.1,position:[1.76,3.8,3.84],target:[0,.11,-1],power:6.87,color:0xffe7c7});
  const basic={environment:false,wet:false,probes:false,shadow:false,filter:false,lamp};
  const label={...basic,name:'Stamped sapphire steel',metalness:.78,roughness:.31,ink:0xffdd94,slope:.7,
    paint:`
      float inlay=smoothstep(.082,.42,base.r);
      vec2 grad=vec2(dFdx(inlay),dFdy(inlay));
      vec3 emboss=vec3(grad,0.)*mat3(viewMatrix);
      N=normalize(N+.19*emboss);
      rough+=.044*inlay;
      metal-=inlay*.29;
      base*=mix(vec3(.74,.82,.86),vec3(1.),inlay);
      vec2 inset=min(uv0,1.-uv0);
      float occlusion=smoothstep(.0,.018,min(inset.x,inset.y));
      ao*=.53+.47*occlusion;
    `,shade:lensCards};
  return {basic,label,lamp}
}

export async function buildLens(stage,light,root,lean,calm,rig){
  if(stage.disposed)return;
  const a=await plateMaps(true);
  let b;
  try{
    if(stage.disposed)return;
    b=await plateMaps(false);
    if(stage.disposed)return;
    const kit=lensLighting();
    const rich=plateSurface(light,true,a,kit.label),plain=plateSurface(light,false,b,kit.label);
    const optics=objective(stage,light,root,kit,lean,calm,rig);
    const plate=new T.Mesh(stage.own(plateGeometry()),rich);root.add(plate);
    return {plate,rich,plain,optics}
  }finally{
    for(const maps of [a,b])if(maps){
      if(stage.disposed||!b){maps.paintMap.dispose();maps.micro.dispose()}
      else{stage.own(maps.paintMap);stage.own(maps.micro)}
    }
  }
}

// A slotted, domed screw and two turned washers on the curved nameplate.
// The original comparison chart remains unchanged underneath the heads.
function screw(m,u,v,s){
  const a=(u/1024-.5)*3.2/2.4,y=(.5-v/1024)*3.2,axis=cross(a,PI/2,s);
  const p=around(a,y,2.4);
  m.lathe(ink,p,[[.036,0],[.088,0],[.088,.006],[.081,.013],[.057,.013],[.054,.006]],28,axis);
  m.lathe(brass,p,[[.052,.005],[.069,.01],[.069,.014],[.064,.022],[.057,.022],[.054,.014]],28,axis);
  m.lathe(steel,p,[[.052,0],[.052,.021],[.049,.029],[.03,.035],[0,.035]],28,axis);
  m.block(ink,around(a,y,2.435),.091,.011,.002,cross(a,0,s));
  for(let i=0;i<8;i++){
    const t=i*tau/8,r=2.416;
    m.block(gold,around(a+.026*sin(t),y+.061*cos(t),r),.003,.009,.003,cross(a,0,-t))
  }
}

function tube(stage,light,root,kit,lean){
  const n=lean?80:120,m=metalwork();
  const mat=light.surface({...finishOptions,...kit.basic,name:'Turned alloy and brass',shade:lensCards});
  // True hollow barrel and a black baffled throat under the optical stack.
  m.lathe(sapphire,zero,[[2.32,-1.69],[2.375,-1.64],[2.375,1.63],[2.32,1.68],[1.75,1.68],[1.75,-1.69],[2.32,-1.69]],n);
  m.lathe(ink,zero,[[1.71,2.34],[1.71,1.75],[1.57,1.46],[1.45,.31],[0,.31]],n);
  // The inner baffles sit behind the stop. Even at full aperture their
  // exposed arcs are much smaller than the silhouette of the barrel.
  for(let i=0;i<8;i++)m.ring(rim,[0,.64+i*.172,0],1.471+i*.023,.027,down,lean?36:60,5);
  for(const s of [-1,1]){
    for(const [r,h,d,c] of [[2.391,1.617,.037,bronze],[2.41,1.66,.018,gold],[2.401,1.689,.012,ink],
      [2.364,1.73,.038,steel],[2.382,1.784,.021,rim],[2.41,2.25,.04,brass],[2.414,2.31,.016,gold]]){
      m.ring(c,[0,h*s,0],r,d,down,n,d<.021?5:6)
    }
    const a=s*.668;
    m.block(ink,around(a,0,2.386),.078,3.28,.046,cross(a));
    m.block(gold,around(a,0,2.409),.024,3.23,.019,cross(a));
    for(let i=0;i<3;i++){
      const h=s*(.15+.094*i);
      m.block(bronze,around(s*1.03,h,2.375),.162,.034,.014,cross(s*1.03))
    }
    for(let j=0;j<20;j++){
      const b=s*(.716+j*.022);
      m.block(rim,around(b,0,2.371),.029,2.88,.022,cross(b,0,.03));
    }
  }
  for(const [x,y,t] of [[145,148,.63],[879,148,-.37],[145,815,-.19],[879,815,.84]])screw(m,x,y,t);
  m.lathe(rim,zero,[[2.28,-2.76],[2.34,-2.68],[2.34,-2.39],[2.417,-2.37],[2.417,-2.33],
    [2.358,-2.29],[2.358,-1.72],[2.272,-1.64]],n);
  for(let i=0;i<3;i++)m.ring(i?graphite:steel,[0,-2.417-.07*i,0],2.326,.024,down,lean?64:96,6);
  m.lathe(brass,zero,[[1.88,-2.86],[2.18,-2.86],[2.25,-2.818],[2.25,-2.753],[2.22,-2.734],[1.89,-2.734]],n);
  m.lathe(ink,zero,[[0,-2.86],[1.93,-2.86],[1.93,-2.731],[0,-2.731]],n);
  for(let i=0;i<180;i++){
    const a=tau*i/180;
    m.block(i%10?rim:brass,around(a,-2.027,2.38),.052,.516,.12,cross(a,0,.056))
  }
  m.lathe(ink,zero,[[2.264,1.64],[2.277,2.38],[2.34,2.42],[2.34,2.5],[2.29,2.56],[2.06,2.56],
    [1.95,2.49],[1.83,2.49],[1.785,2.46],[1.785,2.28],[1.68,2.24],[1.68,1.62]],n);
  for(const [r,h,d,c] of [[2.286,2.562,.018,brass],[2.32,2.425,.032,steel],[2.26,2.57,.013,rim],
    [2.103,2.55,.018,gold],[1.92,2.487,.02,rim],[1.856,2.476,.023,blue],[1.811,2.453,.016,cool]]){
    m.ring(c,[0,h,0],r,d,down,n,d<.021?5:6)
  }
  for(let i=0;i<96;i++){
    const a=tau*i/96;
    m.block(i%8?brass:enamel,around(a,2.564,2.171),i%8?.012:.031,.009,i%8?.061:.105,cross(a))
  }
  for(const s of [-1,1]){
    const a=.894*s;
    m.block(graphite,around(a,-.88,2.367),.36,.62,.119,cross(a));
    m.lathe(brass,around(a,-.97,2.422),[[0,0],[.123,0],[.123,.062],[.103,.083],[0,.083]],34,cross(a,PI/2));
    m.sphere(red,around(a,-.97,2.474),.096,lean?12:16);
    m.block(steel,around(a,-.698,2.428),.112,.028,.023,cross(a))
  }
  m.mesh(stage,root,mat,center);
  m.lathe(rubber,zero,[[2.274,1.724],[2.358,1.78],[2.391,1.811],[2.391,2.274],[2.318,2.334],[2.274,2.334]],n);
  for(let i=0;i<160;i++){
    const a=tau*i/160;
    m.block(i%20?graphite:rim,around(a,2.058,2.402),.053,.318,.106,cross(a,0,-.074));
    m.block(i%10?steel:gold,around(a,1.855,2.39),i%10?.009:.025,i%10?.053:.104,.018,cross(a));
  }
  m.block(red,[0,1.829,2.404],.079,.122,.021);
  return m.mesh(stage,root,mat,center)
}

// One repeated, curved iris leaf. The hole is the intersection of 11
// half-planes, so its diameter stays independent of the leaf spiral.
function aperture(stage,light,root,kit){
  const count=11,iris={value:.62};
  const geo=stage.own(new T.PlaneGeometry(1,1,7,10));
  const mat=light.surface({...kit.basic,name:'Eleven iris leaves',roughness:.36,metalness:.71,
    color:0x5d7076,side:T.DoubleSide,
    uniforms:{iris},vertexHeader:'uniform float iris;',
    deform:`
      float k=1.-uv.y,theta=(uv.x-.5)*.57119866;
      float radius=mix(iris*.959493/cos(theta),1.81,k);
      float bend=theta+(1.54-.68*iris)*k*(1.09-.29*k);
      float x=sin(bend),z=cos(bend);
      pos=vec3(x*radius,.028*uv.x,z*radius);
      nor=normalize(vec3(-.052*z,1.,.052*x));
    `,
    paint:`
      float edge=smoothstep(.002,.019,uv0.x)*smoothstep(.0,.009,1.-uv0.x);
      float brim=smoothstep(.0,.028,1.-uv0.y);
      base*=mix(.12,1.,edge)*(.39+.6*uv0.x)*(1.+.118*noiseAt(uv0*vec2(4.,.12)));
      base=mix(vec3(.81,.54,.22),base,brim);
      rough+=.115*(1.-edge);
    `,shade:lensCards});
  const blades=stage.own(new T.InstancedMesh(geo,mat,count));
  blades.boundingSphere=new T.Sphere(new T.Vector3(),1.82);
  blades.position.set(0,2.218,-2.4);
  const rotate=new T.Matrix4();
  for(let i=0;i<count;i++)blades.setMatrixAt(i,rotate.makeRotationY(tau*i/count));
  root.add(blades);
  // A convex front element with violet and cyan anti-reflection colours.
  const coat=light.glass({...kit.basic,tint:0x294e6d,opacity:.07,edge:.65,roughness:.107,
    shade:`
      vec3 iridescence=.49+.47*cos(vec3(11.9,13.,14.7)*nv+vec3(3.2,.6,1.9));
      float coatGlow=smoothstep(.0,.09,R.z)*smoothstep(.43,.64,R.x);
      float curve=1.-smoothstep(.0,.16,abs(R.x-.31*R.z-.18));
      color+=iridescence*(.3+coatGlow+.68*curve);
      alpha+=.109*curve+.12*coatGlow;
    `});
  const glass=new T.Mesh(stage.own(new T.SphereGeometry(3.66,88,16,0,tau,0,Math.asin(1.787/3.66))),coat);
  glass.position.set(0,-.725,-2.4);root.add(glass);
  return {iris,blades,glass}
}

export function objective(stage,light,root,kit,lean,calm,rig){
  const grip=tube(stage,light,root,kit,lean),iris=aperture(stage,light,root,kit);
  // A seamless cove with a cool skylight and a warmer card on the right.
  root.add(studioBackdrop(stage,{name:'Optical bench cove'}));
  const {camera}=stage,aim=rig.target;
  const target=new T.Vector2(),pointer=new T.Vector2(),glide=new OrbitGlide(rig);
  let clock=0,mode='hero',open=true,ringIndex=0;
  function pose(x,y,z,px,py,pz,angle,instant=false){
    // Offset the path around the barrel on the way to and from the iris.
    glide.move([x,y,z],[px,py,pz],{roll:angle,duration:instant||calm?0:1/1.52,
      arc:mode==='iris'||aim.y>1.92?[0,1.28,1.48]:null})
  }
  function home(){
    mode='hero';
    const a=Math.max(1,.986/camera.aspect);
    pose(1.61*a,5.25*a-.25,8.35*a-.37,.03,.18,-1.34,-.192,true);
    target.set(0,0)
  }
  function macro(point){
    mode='detail';
    const p=point||new T.Vector3(-.364,.426,-.028);
    const a=Math.atan2(p.x,p.z+2.4),delta=Math.max(1.13,.91/camera.aspect);
    pose(p.x+delta*sin(a+.18),p.y+.104,p.z+delta*cos(a+.18),p.x,p.y,p.z,-.047)
  }
  function stop(){
    open=!open;
    if(mode==='iris')return;
    mode='iris';
    const a=Math.max(1,.88/camera.aspect);
    pose(.84*a,2.35+7.13*a,3.61*a-2.4,0,2.173,-2.4,-.14)
  }
  function detent(){ringIndex+=tau/8}
  function update(dt,lens,steering){
    if(!calm)clock+=dt;
    pointer.lerp(target,1-Math.exp(-dt*9.5));
    const yaw=.32+.89*sin(clock*.69)+pointer.x*.82;
    kit.lamp.position.set(4.29*sin(yaw),2.71+1.6*pointer.y+.84*sin(clock*.58),4.29*cos(yaw)-.12);
    kit.lamp.aim();
    glide.update(dt,steering);
    const start=mode==='iris'?smooth(.43,.83,glide.progress):1;
    const r=open?1.19:.236;
    iris.iris.value=calm?r:damp(iris.iris.value,r,9.3,start*dt);
    grip.rotation.y=calm?ringIndex:damp(grip.rotation.y,ringIndex,13.3,dt);
    iris.blades.rotation.y=.36*iris.iris.value;
    lens.aperture=lean?0:mode==='detail'?8.22:mode==='iris'?4.83:5.19;
    lens.focus=Math.max(.14,camera.position.distanceTo(aim)-(mode==='hero'?.31:0));
  }
  return {grip,iris:iris.iris,front:iris.glass,target,home,stop,macro,detent,update,
    get moving(){return !calm||glide.moving||pointer.distanceToSquared(target)>.000002||
      Math.abs(iris.iris.value-(open?1.19:.236))>.0001||Math.abs(grip.rotation.y-ringIndex)>.0001},
    get mode(){return mode},get open(){return open},roll(){glide.orient()}}
}
