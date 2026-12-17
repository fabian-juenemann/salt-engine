import * as T from 'three';
import {ModelCatalog} from '../engine/model-catalog.js';
import {modelStand} from '../engine/model-stand.js';
import {bendInWind} from '../engine/storm-wind.js';
import {HaloVolume} from '../engine/halo-volume.js';
import {SnowBed} from '../engine/snow-bed.js';
import {SnowWalk} from '../engine/snow-walk.js';

const {sin,cos,exp,hypot,abs,min,max}=Math;
const sat=x=>x<0?0:x>1?1:x;
const s5=x=>{const t=sat(x);return t*t*t*(t*(6*t-15)+10)};
const trailX=z=>-.58+.344*sin(.79*z)+.055*z;

// Smooth snow mounds and shallow tree wells anchor trunks into drifted banks.
const mounds=[
  [-4.6,-4.2,.22,1.8],[4.3,-3.3,.25,1.9],[4.55,-1.05,.21,1.6],
  [-2.4,-4,.15,1.2],[-2.8,-7.2,.18,1.5],[6,-7,.20,1.7],[-6,-9,.22,1.8]
];
function margin(x,z){
  const u=x-2.3-.22*sin(z*1.35)-.09*cos(z*2.6),v=z+.96;
  return hypot(u*.42,v*.259)-1+.026*sin(x*2.4-z*1.7)+.012*cos(x*4.1+z*3.2)
}
function snow(x,z){
  const drift=.042*sin(1.45*x+.62*z+.6*sin(z*.7))+.026*cos(x*2.05-z*1.75)+.012*sin(.85*x+2.4*z);
  let root=0,well=0;
  for(let i=0;i<mounds.length;i++){
    const [mx,mz,mh,mr]=mounds[i],dx=x-mx,dz=z-mz,r2=dx*dx+dz*dz,d2=r2/(mr*mr);
    if(d2<6){root+=mh*exp(-d2);well+=.055*exp(-r2/.34)}
  }
  const a=s5(.23+(margin(x,z)+root*.72)*3.1);
  return max(0,a*(.20+drift+.14*sat(-.29*x)+.22*exp(-((x+1.87)**2+(z-.2)**2))+root-well))
}
function outHeight(x,z){
  const r=hypot(max(0,abs(x)-6.5),max(0,abs(z+2)-6.5));
  const fade=s5(r/18),valley=.34+.66*sat(abs(x+2.5*sin(z*.045))*.038);
  const hills=(1.35*sin(.065*x+.048*z+.7)+.82*cos(.11*x-.085*z+.4)+.30*sin(.21*x+.19*z))*valley;
  const rise=.92*sat((r-4)/48)*valley,roll=s5((r-58)/62);
  return snow(x,z)-.01*(1-fade)+fade*(hills+rise)-4.8*roll*roll
}
const groundAt=(x,z)=>abs(x)<=6.5&&z>=-8.5&&z<=4.5?snow(x,z):outHeight(x,z);

const groundGLSL=`
float wlMargin(vec2 p){
  float u=p.x-2.3-.22*sin(p.y*1.35)-.09*cos(p.y*2.6);
  return length(vec2(u*.42,(p.y+.96)*.259))-1.+.026*sin(p.x*2.4-p.y*1.7);
}
float wlGround(vec2 p){
  float t=clamp(.23+wlMargin(p)*3.1,0.,1.);
  float a=t*t*t*(t*(6.*t-15.)+10.);
  float d=.042*sin(1.45*p.x+.62*p.y)+.026*cos(p.x*2.05-p.y*1.75);
  vec2 q=p-vec2(-1.87,.2);
  return a*(.20+d+.14*clamp(-.29*p.x,0.,1.)+.22*exp(-dot(q,q)));
}
`;

export function winterBed(lean){
  const bed=new SnowBed({size:13,cells:lean?160:240,z:-2,base:-.18,ice:.18,depth:snow});
  const walk=new SnowWalk(bed,{scale:1.28,width:.15,depth:.088,stride:.465,compact:.63});
  for(let i=0;i<80;i++){const z=3.63-i*.15;walk.move(trailX(z),z)}
  return bed
}

// Radial far snowfield with smooth valley contours and atmospheric horizon rolloff.
export function outskirts(stage,light,bed,normalMap){
  const m=14,inner=16,stations=[];
  for(let i=m;i>=1;i--)stations.push(-6.5-(i/m)**2.35*115);
  for(let i=0;i<=inner;i++)stations.push(-6.5+i*(13/inner));
  for(let i=1;i<=m;i++)stations.push(6.5+(i/m)**2.35*115);
  const w=stations.length,g=new T.BufferGeometry(),p=[],idx=[],uv=[];
  for(let j=0;j<w;j++)for(let i=0;i<w;i++){
    const x=stations[i],z=stations[j]-2;
    p.push(x,outHeight(x,z),z);uv.push(x,z);
    if(i===w-1||j===w-1)continue;
    if(i>=m&&i<m+inner&&j>=m&&j<m+inner)continue;
    const a=j*w+i;idx.push(a,a+w,a+1,a+1,a+w,a+w+1)
  }
  g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeVertexNormals();
  const far=new T.Mesh(g,light.surface({
    name:'Outskirts',color:0xc4d1de,normalMap,normalScale:.20,tile:[.34,.34],roughness:.84,wet:false,
    coat:`float dCam=length(P.xz-vec2(.03,4.14));
    float nDrift=noiseAt(P.xz*.11);
    float slope=smoothstep(.88,.995,geometricNormal.y);
    base=mix(base*vec3(.88,.93,1.02),base*vec3(1.03,1.03,1.02),slope*.65+nDrift*.35);
    float tao=mix(.56,1.,smoothstep(.3,2.6,length(P.xz-vec2(-6.,-9.))));
    tao*=mix(.58,1.,smoothstep(.4,3.1,length(P.xz-vec2(-8.,-11.))));
    tao*=mix(.58,1.,smoothstep(.4,3.4,length(P.xz-vec2(7.3,-14.5))));
    tao*=mix(.62,1.,smoothstep(.4,2.8,length(P.xz-vec2(-10.9,-9.6))));
    ao*=tao;
    float haze=smoothstep(24.,108.,dCam);
    float horizon=haze*haze*(.72+.28*(1.-smoothstep(0.,.28,abs(V.y))));
    base=mix(base,vec3(.68,.75,.83),horizon*.68);
    rough=mix(.84,.96,haze);`
  }));
  stage.scene.add(far);stage.own(g)
}

export async function loadProps(renderer){
  const catalog=await ModelCatalog.open(new URL('../assets/catalog.json',location.href),
    {renderer,workers:1,bytes:64*1024*1024,idleBytes:0});
  const items={},holds=[],actors=[],stands=[];
  const dispose=()=>{
    for(const stand of stands)stand.dispose();
    for(const actor of actors)actor.dispose();
    for(const hold of holds)hold.release();
    catalog.dispose()
  };
  try{
    await Promise.all(['norway-spruce','granite-boulder','storm-lantern'].map(async name=>{
      const key='tevy/'+name,lease=catalog.acquire(key);holds.push(lease);
      items[name]={asset:await lease.ready,bounds:catalog.get(key).bounds}
    }))
  }catch(e){dispose();throw e}
  function place(name,placements,surface){
    const {asset,bounds}=items[name],actor=asset.instantiate();actors.push(actor);
    const stand=modelStand(actor.root,bounds,placements.map(([x,y,z,height,yaw])=>({x,y,z,height,yaw})),surface);
    stands.push(stand);return stand.group
  }
  return {place,dispose,report:()=>catalog.report()}
}

// Break up repeated boulder silhouettes via per-instance proportions and tilt around base pivot.
function reshape(group,specs){
  const m=new T.Matrix4(),t=new T.Matrix4(),r=new T.Matrix4(),s=new T.Matrix4();
  const q=new T.Quaternion(),e=new T.Euler();
  group.traverse(o=>{
    if(!o.isInstancedMesh||o.count!==specs.length)return;
    for(let i=0;i<specs.length;i++){
      const [x,y,z,,yaw,sx=1,sy=1,sz=1,rx=0,rz=0]=specs[i];
      if(sx===1&&sy===1&&sz===1&&rx===0&&rz===0)continue;
      o.getMatrixAt(i,m);
      t.makeTranslation(-x,-y,-z);m.premultiply(t);
      r.makeRotationY(-yaw);m.premultiply(r);
      s.makeScale(sx,sy,sz);m.premultiply(s);
      e.set(rx,0,rz,'XYZ');q.setFromEuler(e);r.makeRotationFromQuaternion(q);m.premultiply(r);
      r.makeRotationY(yaw);m.premultiply(r);
      t.makeTranslation(x,y,z);m.premultiply(t);
      o.setMatrixAt(i,m)
    }
    o.instanceMatrix.needsUpdate=true;
    if(o.boundingSphere)o.boundingSphere.radius+=2
  })
}

// Low-poly faceted fracture shard (80 tris) with box-projected UVs for crag bases and scree.
function screeGeo(){
  const g=new T.IcosahedronGeometry(1,1),pos=g.attributes.position,n=pos.count;
  const planes=[[.72,.58,.38,.74],[-.68,.52,.52,.76],[.18,.88,-.44,.72],[-.42,-.36,.83,.82],[.64,-.24,-.73,.80],[0,-1,0,.62]];
  const v=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),fn=new T.Vector3(),rn=new T.Vector3();
  for(let i=0;i<n;i++){
    v.fromBufferAttribute(pos,i);
    let r=1+.14*sin(v.x*3.1+v.z*2.7)+.10*cos(v.y*3.7-v.x*2.3);
    for(let k=0;k<planes.length;k++){
      const p=planes[k],d=v.x*p[0]+v.y*p[1]+v.z*p[2];
      if(d>0)r=min(r,p[3]/d)
    }
    v.multiplyScalar(r);pos.setXYZ(i,v.x,v.y,v.z)
  }
  const uv=new Float32Array(n*2),norm=new Float32Array(n*3);
  for(let i=0;i<n;i+=3){
    a.fromBufferAttribute(pos,i);b.fromBufferAttribute(pos,i+1);c.fromBufferAttribute(pos,i+2);
    fn.subVectors(b,a).cross(v.subVectors(c,a)).normalize();
    const ax=abs(fn.x),ay=abs(fn.y),az=abs(fn.z);
    for(let k=0;k<3;k++){
      const j=i+k;v.fromBufferAttribute(pos,j);
      uv[j*2]=(ay>=ax&&ay>=az?v.x:ax>=az?v.z:v.x)*.55+.5;
      uv[j*2+1]=(ay>=ax&&ay>=az?v.z:v.y)*.55+.5;
      rn.copy(v).normalize().multiplyScalar(.22).addScaledVector(fn,.78).normalize();
      norm[j*3]=rn.x;norm[j*3+1]=rn.y;norm[j*3+2]=rn.z
    }
  }
  g.setAttribute('uv',new T.BufferAttribute(uv,2));
  g.setAttribute('normal',new T.BufferAttribute(norm,3));
  g.boundingSphere=new T.Sphere(new T.Vector3(0,0,-2),15);
  return g
}

function addScree(stage,material,crags,bed,lean){
  let seed=4219;
  const rnd=()=>(seed=(seed*1664525+1013904223)>>>0)/4294967296;
  const list=[],put=(x,z,sx,sy,sz)=>{
    if(z>-8&&z<3.8&&abs(x-trailX(z))<.42)return;
    const y=(abs(x)<6.4&&z>-8.4&&z<4.4?bed.height(x,z):groundAt(x,z))+sy*.06;
    list.push([x,y,z,sx,sy,sz,(rnd()-.5)*.9,rnd()*6.283,(rnd()-.5)*.9])
  };
  // Broken-up base blocks around every crag (keep lamp rock collar low and clear).
  for(let i=0;i<crags.length;i++){
    const [cx,,cz,h]=crags[i],count=i===0?3:lean?2:(h>.9?4:3);
    for(let k=0;k<count;k++){
      const ang=(k/count)*6.283+rnd()*1.1,rad=i===0?.44+rnd()*.18:(.34+rnd()*.38)*max(.45,h);
      const w=i===0?.12+rnd()*.09:(.15+rnd()*.22)*min(1.05,max(.45,h));
      put(cx+cos(ang)*rad,cz+sin(ang)*rad,w,w*(.42+rnd()*.36),w*(.65+rnd()*.55))
    }
  }
  // Shoreline talus pebbles and root-collar stones.
  const hubs=[[-1.62,-.76],[-2.4,-4],[3.48,-3.28],[2.97,.59],[4.3,-3.3],[4.55,-1.05],[1.73,2.74],[-1.95,1.14]];
  for(let k=0;k<(lean?14:32);k++){
    const [hx,hz]=hubs[k%hubs.length],ang=rnd()*6.283,rad=.35+rnd()*1.25,w=.05+rnd()*.095;
    put(hx+cos(ang)*rad,hz+sin(ang)*rad,w,w*(.38+rnd()*.42),w*(.65+rnd()*.55))
  }
  const geo=screeGeo(),mesh=new T.InstancedMesh(geo,material,list.length);
  const pos=new T.Vector3(),q=new T.Quaternion(),e=new T.Euler(),sc=new T.Vector3(),m=new T.Matrix4();
  for(let i=0;i<list.length;i++){
    const [x,y,z,sx,sy,sz,rx,ry,rz]=list[i];
    pos.set(x,y,z);e.set(rx,ry,rz);q.setFromEuler(e);sc.set(sx,sy,sz);
    m.compose(pos,q,sc);mesh.setMatrixAt(i,m)
  }
  mesh.instanceMatrix.needsUpdate=true;
  stage.scene.add(mesh);stage.own(mesh);stage.own(geo)
}

export function woodland(stage,props,light,sun,wind,bed,lean){
  const {scene}=stage;
  const treeData=[
    [-4.6,-.22,-4.2,9.1,2.1],[4.3,-.18,-3.3,8.35,1.3],
    [6,-.24,-7,7.9,.26],[-6,groundAt(-6,-9)-.55,-9,10.05,3.8],[-2.8,-.20,-7.2,5.2,.3],
    [-2.4,-.18,-4,3.4,1.89],[4.55,-.12,-1.05,3.8,2.88],
    [-8,groundAt(-8,-11)-.58,-11,11.3,.74],[7.3,groundAt(7.3,-14.5)-.60,-14.5,12.5,3.22],
    [-10.9,groundAt(-10.9,-9.6)-.55,-9.6,8.47,2.7]];
  const trees=props.place('norway-spruce',treeData.slice(0,lean?7:10),({material:m})=>{
    const bark=/bark|trunk|wood|stem/i.test(m.name||'')&&!/needle|leaf|foliage|branch|frond/i.test(m.name||'');
    return light.surface(bendInWind({
      name:bark?'SpruceBark':'Spruce',map:m.map,normalMap:m.normalMap,
      normalScale:bark?.88:.58,color:m.color,side:bark?(m.side??T.FrontSide):T.DoubleSide,
      roughness:bark?.88:.76,alphaTest:bark?(m.alphaTest||0):(m.alphaTest||.29),
      fragmentHeader:groundGLSL,
      coat:`float hTree=P.y-wlGround(P.xz);
      float nMac=noiseAt(P.xz*.16+vec2(P.y*.09,-P.y*.07));
      float nF=noiseAt(vec2((P.x+P.z)*7.5,P.y*1.9));
      float nT=noiseAt(P.xz*1.45+vec2(P.y*.8,-P.y*.6));
      float needle=${bark?'0.':'smoothstep(-.015,.055,base.g-base.r*.98)'};
      vec3 barkCol=base*mix(vec3(.58,.50,.44),vec3(.92,.86,.80),smoothstep(.20,.82,nF*.65+nT*.35));
      float lichen=smoothstep(.64,.88,nT*.6+nMac*.4)*smoothstep(.35,2.2,hTree)*(1.-needle);
      barkCol=mix(barkCol,vec3(.52,.56,.54),lichen*.24);
      vec3 pineCol=base*mix(vec3(.68,.78,.72),vec3(1.02,1.06,.98),smoothstep(.15,.85,nT));
      base=mix(barkCol,pineCol,needle);
      float boughSnow=smoothstep(.24,.90,N.y*.78+geometricNormal.y*.22+.42*(nMac-.46)+.22*(nT-.5));
      float barkDust=smoothstep(.42,.86,N.y+.24*(nF-.5))*.45;
      float collar=(1.-smoothstep(.16,.44,hTree+.08*(nT-.5)))*(1.-needle)*.72;
      float woodSnow=clamp(mix(max(barkDust,collar),boughSnow*.93,needle),0.,1.);
      base=mix(base,vec3(.69,.74,.80),woodSnow);
      rough=mix(mix(.89,.76,needle),.87,woodSnow);
      float trunkAO=mix(.38,1.,smoothstep(.08,.92,hTree));
      float canopyAO=mix(.64,1.,smoothstep(-.35,.55,geometricNormal.y));
      ao*=mix(trunkAO,mix(.58,1.,smoothstep(.05,1.8,hTree))*canopyAO,needle);`
    },{wind,height:7.4,flex:.37}))
  });
  scene.add(trees);

  const lamp=[-1.25,bed.height(-1.25,1.54)+.298,1.54],rockY=lamp[1]-.59;
  const crags=[
    [lamp[0],rockY,lamp[2],.614,2.68,1,1,1,0,0],
    [-1.95,.00,1.14,.46,.52,1.24,.82,.94,.14,-.18],
    [-1.84,.15,1.88,.25,1.9,1.35,.74,.88,-.12,.22],
    [-1.62,-.02,-.76,1.18,1.37,.86,1.12,1.26,.16,-.22],
    [-2.70,-.08,-.53,1.52,2.84,1.28,.92,.84,-.14,.18],
    [-2.18,-.04,-.95,.64,.72,1.32,.68,.95,.24,-.15],
    [-.04,-.09,-2.36,.39,.38,1.38,.66,.92,.12,.16],
    [2.77,-.10,.99,.42,4.1,1.34,.72,.88,-.16,-.20],
    [2.97,-.20,.59,.62,2.77,1.22,.80,.94,.18,.24],
    [3.68,-.24,-2.42,1.02,.48,.84,1.06,1.24,.18,-.24],
    [3.48,-.28,-3.28,1.28,2.74,1.32,.78,.88,-.22,.26],
    [3.08,-.22,-2.88,.68,1.82,1.36,.66,.90,-.15,.28],
    [2.50,-.15,-3.42,.54,.93,1.28,.72,.96,.14,-.18],
    [-3.59,-.52,-6.8,1.68,1.22,1.26,.88,.92,.16,-.14],
    [1.73,-.11,2.74,.42,2.91,1.34,.68,.92,.18,-.16],
    [2.22,-.12,2.94,.62,1.72,1.28,.70,.90,-.20,.24],
    [1.29,-.05,2.98,.28,.60,1.32,.64,.88,.10,.18]
  ];
  let rockMat=null;
  const rocks=props.place('granite-boulder',crags,({material:m})=>(rockMat=light.surface({
    name:'Granite',color:0x848b98,map:m.map,normalMap:m.normalMap,normalScale:.92,roughness:.74,wet:false,
    fragmentHeader:groundGLSL,
    coat:`float mDist=wlMargin(P.xz),hAbove=P.y-wlGround(P.xz);
    float nMac=noiseAt(P.xz*.34+vec2(P.y*.22,-P.y*.18));
    float nMed=noiseAt(P.xz*1.45+vec2(P.y*.9,-P.y*.7));
    float nFin=noiseAt(P.xz*5.4+vec2(P.y*3.8,-P.y*2.9));
    base*=mix(vec3(.56,.60,.66),vec3(1.04,1.02,.98),smoothstep(.18,.84,nMac*.65+nMed*.35));
    float strata=smoothstep(.35,.72,noiseAt(vec2(P.x*.8-P.z*.6,P.y*4.2+nMac*1.4)));
    base*=mix(.80,1.06,strata);
    float lichen=smoothstep(.58,.86,nMed*.6+nFin*.4)*smoothstep(.15,.72,geometricNormal.y)*smoothstep(.12,.45,P.y);
    base=mix(base,base*vec3(.78,.74,.65),lichen*.28);
    float wetBand=(1.-smoothstep(-.02,.13,P.y-.025*(nMed-.5)))*(1.-smoothstep(-.06,.24,mDist));
    base*=mix(1.,.46,wetBand);
    float upG=geometricNormal.y,upN=N.y;
    float snowCap=smoothstep(.42,.86,upG*.76+upN*.24+.36*(nMac-.48));
    float pocket=smoothstep(.04,.32,upN-upG*.58)*smoothstep(.10,.68,upN)*smoothstep(.30,.76,nFin*.62+nMed*.38);
    float rim=smoothstep(.12,.58,upN)*smoothstep(.64,.90,nFin)*(1.-smoothstep(.05,.38,hAbove))*.35;
    float stoneSnow=clamp(max(snowCap*.94,pocket*.68+rim),0.,1.)*(1.-wetBand*.92);
    base=mix(base,mix(vec3(.65,.71,.78),vec3(.76,.80,.85),smoothstep(.2,.85,snowCap)),stoneSnow);
    rough=mix(mix(mix(.78,.58,nMed),mix(.86,.91,snowCap),stoneSnow),.22,wetBand);
    ao*=mix(.48,1.,smoothstep(-.04,.24,hAbove))*mix(.68,1.,smoothstep(-.42,.38,upG))*mix(.84,1.,smoothstep(.15,.75,nMed*.5+strata*.5));`
  })));
  reshape(rocks,crags);scene.add(rocks);sun.cast(rocks);
  if(rockMat)addScree(stage,rockMat,crags,bed,lean);

  const lantern=props.place('storm-lantern',[[lamp[0],lamp[1],lamp[2],.525,-.29]],({material:m})=>{
    const glass=m.transparent||m.transmission>0||/glass|glas|bulb/i.test(m.name);
    if(glass)return light.glass({tint:0xffc78d,opacity:.32,roughness:.19,emission:0xffac45,intensity:.66});
    return light.surface({name:m.name,color:m.color,map:m.map,normalMap:m.normalMap,metalness:m.metalness??.43,
      alphaTest:m.alphaTest,roughness:.39,side:m.side,lamp:false,
      uniforms:{wick:{value:new T.Vector3(lamp[0],lamp[1]+.227,lamp[2])}},
      fragmentHeader:'uniform vec3 wick;',
      coat:`vec3 p=P-wick;
      float glowWick=smoothstep(.08,.106,p.y+.154)*(1.-smoothstep(.102,.134,p.y))*(1.-smoothstep(.092,.12,length(p.xz)));
      emit+=glowWick*vec3(3.2,1.11,.24);
      base*=.69;`})
  });
  scene.add(lantern);sun.cast(lantern);
  const point=new T.Vector3(lamp[0],lamp[1]+.227,lamp[2]);
  const halo=stage.own(new HaloVolume({position:point,color:0xffae52,radius:.83,power:.88}));
  halo.mesh.position.z+=.116;scene.add(halo.mesh);
  return {point,halo,lantern,rocks,trees}
}
