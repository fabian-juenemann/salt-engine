import {
  Bone, Box3, BufferAttribute, BufferGeometry, Color, DataTexture, Group,
  LinearFilter, LinearMipmapLinearFilter, Matrix4, MeshStandardMaterial,
  Quaternion, RepeatWrapping, Skeleton, SkinnedMesh, Sphere,
  Vector3
} from 'three';
import {solveTwoBone} from './models.js';
import {makeGeometry} from './asset-geometry.js';
import {clamp,lerp,random,smooth,TAU} from './math.js';

const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const forward=vec(0,0,1),up=vec(0,1,0);
const {sin,cos,sqrt,atan2,abs}=Math;
const stride=1.28,stance=.58;
const shell=0x251d19,thorax=0x32241b,limb=0x3e2c1f,joint=0x57361d;
const gum=0x190f0c,bristle=0x796044;
const polished=.66,matte=.79,gloss=.92;

// One UV atlas. Its lower half holds tiny irregular cuticle pits. Three
// constant strips keep hairs, polished joint rims and lenses independent.
function cuticle(rng){
  const n=256,field=new Float32Array(n*n),normal=new Uint8Array(n*n*4),rough=new Uint8Array(n*n*4);
  const at=(x,y)=>(x&255)+n*(y&255);
  for(let i=0;i<field.length;i++)field[i]=rng()*.05;
  for(let y=0;y<132;y+=3)for(let x=0;x<n;x+=3){
    const u=x+rng()*2,v=y+rng()*2;
    for(let i=x-1;i<x+4;i++)for(let j=y-1;j<y+4;j++){
      field[at(i,j)]-=.16*Math.exp(-((i-u)**2+(j-v)**2)*1.7)
    }
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=at(x,y),k=i*4;
    normal[k]=128+(y<140?80*(field[at(x-1,y)]-field[at(x+1,y)]):0);
    normal[k+1]=128+(y<140?80*(field[at(x,y-1)]-field[at(x,y+1)]):0);
    normal[k+2]=normal[k+3]=255;
    rough[k+1]=y<140?98+26*rng()-120*field[i]:y<186?85:y<218?153:51;
    rough[k+3]=255
  }
  return cuticleMaterial(normal,rough)
}
function cuticleMaterial(normal,rough){
  function map(data){
    const t=new DataTexture(data,256,256);
    t.wrapS=RepeatWrapping;t.magFilter=LinearFilter;t.minFilter=LinearMipmapLinearFilter;
    t.generateMipmaps=true;t.needsUpdate=true;
    return t
  }
  return new MeshStandardMaterial({vertexColors:true,normalMap:map(normal),roughnessMap:map(rough)})
}

// Rigid cuticle plates are authored in their own joint spaces. Skin indices
// let all pieces, down to the last claw, share a single indexed draw.
class Sculpt{
  bones=[];count=0;cursor=0;seams=[];balls=new Map();
  constructor(rigOnly){
    this.rigOnly=rigOnly;
    if(rigOnly)return;
    this.geometry=plateGeometry();
    this.tri=this.geometry.index.array
  }
  rng=random(0x1a51);
  color=new Color();
  bone(name,parent){
    const b=new Bone();
    b.name=name;b.userData.slot=this.bones.length;
    this.bones.push(b);parent?.add(b);return b
  }
  vertex(b,p,color,k,u,v){
    const c=this.color;
    if(this.lastColor!==color){c.setHex(color);this.lastColor=color}
    const i=this.count++,a=this.geometry.attributes;
    a.position.setXYZ(i,p.x,p.y,p.z);
    a.color.setXYZ(i,c.r*k,c.g*k,c.b*k);
    a.uv.setXY(i,u,v);
    a.skinWeight.setX(i,1);a.skinIndex.setX(i,b.userData.slot)
  }
  ball(b,center,size,color,finish=polished,n=10){
    if(!this.balls.has(n))this.balls.set(n,makeGeometry({shape:'sphere',segments:n,radius:1}));
    const g=this.balls.get(n),base=this.count,attr=g.attributes.position,p=vec();
    for(let i=0;i<attr.count;i++){
      p.fromBufferAttribute(attr,i).multiply(size).add(center);
      this.vertex(b,p,color,1,.5,finish);
      if(i%(n+1)===0)this.seams.push([base+i,base+i+n])
    }
    for(const i of g.index.array)this.tri[this.cursor++]=base+i
  }
  face(a,b,c,d,e,f){
    const t=this.tri;
    let i=this.cursor;
    t[i++]=a;t[i++]=b;t[i++]=c;
    if(d!==undefined){t[i++]=d;t[i++]=e;t[i++]=f}
    this.cursor=i
  }
  // Tapered ridges and shafts. A zero end radius makes one shared tip.
  rod(b,a,end,ra,rb,color,finish=polished,n=7){
    const d=end.clone().sub(a).normalize();
    const x=vec().crossVectors(d,abs(d.y)>.9?forward:up).normalize();
    const y=vec().crossVectors(d,x),base=this.count,p=vec(),v=vec();
    for(let j=0;j<n;j++){
      v.copy(x).multiplyScalar(cos(j*TAU/n)).addScaledVector(y,sin(j*TAU/n));
      this.vertex(b,p.copy(a).addScaledVector(v,ra),color,.74,.5,finish);
      if(rb)this.vertex(b,p.copy(end).addScaledVector(v,rb),color,1,.5,finish)
    }
    if(!rb)this.vertex(b,end,color,1.3,.5,finish);
    for(let j=0;j<n;j++){
      const i=base+(rb?2:1)*j,k=base+(rb?2:1)*((j+1)%n);
      if(rb)this.face(i,k,i+1,i+1,k,k+1);
      else this.face(i,k,base+n)
    }
  }
  // Rows specify longitudinal station, transverse and vertical radii,
  // then optional vertical centre, albedo factor and transverse centre.
  loft(b,rows,color,{n=24,steps=2,hairs=0,length=.049,power=1,finish,repeat=2,flow=-1}={}){
    const grid=[],base=this.count,first=rows[0][0],last=rows.at(-1)[0];
    const p=vec(),r=this.rng;
    function value(i,j){return rows[i][j]??(j===4?1:0)}
    for(let i=0;i<rows.length-1;i++)for(let j=0;j<steps;j++){
      const t=j/steps,l=rows[i][0],h=rows[i+1][0]-l,row=[l+t*h];
      for(let k=1;k<6;k++){
        const a=value(i,k),c=value(i+1,k),diff=c-a;
        const slope=(j0,j1)=>h*(value(j1,k)-value(j0,k))/(rows[j1][0]-rows[j0][0]);
        const limit=s=>Math.sign(diff)*clamp(Math.sign(diff)*s,0,1.5*abs(diff));
        const m=limit(slope(Math.max(0,i-1),i+1)),q=limit(slope(i,Math.min(rows.length-1,i+2)));
        row.push(a+diff*t*t*(3-2*t)+t*(1-t)*(m*(1-t)-q*t))
      }
      grid.push(row)
    }
    grid.push(rows.at(-1));
    const curve=x=>Math.sign(x)*abs(x)**power;
    function point(row,a){
      const [z,w,h,y=0,,x=0]=row;
      return p.set(x+w*curve(cos(a)),y+h*curve(sin(a)),z)
    }
    for(let i=0;i<grid.length;i++){
      const row=grid[i],start=this.count;
      for(let j=0;j<=n;j++){
        const a=(j%n)*TAU/n;
        const fade=(row[4]??1)*(.94+.08*sin(a)+.03*cos(7*a+row[0]*9));
        this.vertex(b,point(row,a),color,fade,j/n*repeat,finish??(.035+.435*(row[0]-first)/(last-first)));
        if(j<n&&i){
          const c=start+j,a=c-n-1;
          this.face(a,a+1,c,c,a+1,c+1)
        }
      }
      this.seams.push([start,start+n])
    }
    const top=base+(grid.length-1)*(n+1);
    for(let j=1;j<n-1;j++)this.face(base,base+j+1,base+j,top,top+j,top+j+1);
    // Fine recumbent hairs follow the surface tangent. Less common erect
    // setae pick up rim light at the silhouette, particularly on the tibiae.
    const tangent=vec(),around=vec(),normal=vec(),root=vec(),tip=vec();
    for(let i=0;i<hairs;i++){
      const j=Math.floor(r()*(grid.length-1)),row=grid[j],a=TAU*r();
      root.copy(point(row,a));tangent.copy(point(grid[j+1],a)).sub(root);
      around.copy(point(row,a+.015)).sub(root).normalize();
      root.addScaledVector(tangent,r());
      tangent.normalize();normal.crossVectors(around,tangent).normalize();
      const erect=r()<.103,len=length*(erect ? .98+r()*.37:.41+r()*.41);
      const lift=erect ? .70+r()*.27:.21+.21*r();
      tip.copy(root).addScaledVector(normal,len*lift)
        .addScaledVector(tangent,len*flow*sqrt(1-lift*lift)).addScaledVector(around,len*(r()-.5)*.49);
      this.rod(b,root.addScaledVector(normal,-.002),tip,.00112+r()*.00081,0,bristle,matte,3)
    }
  }
  finish(){
    for(const g of this.balls.values())g.dispose();
    const geom=this.geometry;
    if(this.count!==vertexCount||this.cursor!==this.tri.length)
      throw RangeError('Update Ant sculpt capacities to '+this.count+' vertices, '+this.cursor/3+' triangles');
    geom.computeVertexNormals();
    const n=geom.attributes.normal,p=vec(),q=vec();
    for(const [a,b] of this.seams){
      p.fromBufferAttribute(n,a).add(q.fromBufferAttribute(n,b)).normalize();
      n.setXYZ(a,p.x,p.y,p.z);n.setXYZ(b,p.x,p.y,p.z)
    }
    return new SkinnedMesh(geom,cuticle(this.rng))
  }
  bind(data){
    const mesh=data?restore(data,this.bones):this.finish();
    mesh.name='Lasius niger';
    for(const b of this.bones)if(!b.parent)mesh.add(b);
    mesh.bind(new Skeleton(this.bones,this.bones.map(()=>new Matrix4())),new Matrix4());
    mesh.boundingSphere=new Sphere(vec(0,.8,0),4.4);
    mesh.boundingBox=new Box3(vec(-3.5,-1,-3),vec(3.5,3,4));
    mesh.castShadow=mesh.receiveShadow=true;
    return mesh
  }
}

// Proportions from longitudinal sections of Antscan CASENT0745067.
// The walking posture and overlapping tergites are reconstructed separately.
function carapace(s){
  const body=s.bone('Mesosoma'),gaster=s.bone('Gaster',body),head=s.bone('Head',body);
  gaster.position.set(0,-.013,-.558);
  if(s.rigOnly)return {body,head,gaster};
  s.loft(body,[
    [-.49,.07,.07,-.074,.44],[-.41,.163,.148,-.032],
    [-.31,.219,.246,.01],[-.209,.25,.304,.046],[-.112,.256,.295,.052],
    [-.044,.24,.25,.043],[.034,.23,.237,.015,.67],[.051,.222,.237,.011,.41],
    [.075,.239,.242,.021,.9],[.209,.273,.271,.039],
    [.287,.294,.265,.025],[.316,.289,.264,.021,.53],[.331,.30,.275,.023,.82],
    [.444,.322,.292,.012],[.52,.325,.28,.014],[.594,.295,.255,.016],
    [.686,.195,.184,-.016],[.758,.10,.10,-.036,.55]
  ],thorax,{n:40,steps:3,hairs:610,length:.061});
  s.loft(body,[[-.70,.086,.084,-.057],[-.591,.119,.099,-.064],[-.52,.147,.132,-.068],[-.44,.107,.099,-.059],[-.38,.096,.083,-.07]],limb);
  s.loft(body,[[-.61,.136,.109],[-.568,.185,.217,.092],[-.536,.186,.23,.102],[-.5,.168,.192,.069],[-.464,.122,.093]],thorax,{n:28,hairs:30});
  s.loft(gaster,[
    [-1.57,.026,.027,-.116],[-1.535,.125,.124,-.109],
    [-1.456,.254,.215,-.089],[-1.424,.292,.257,-.071,.61],
    [-1.407,.327,.282,-.064,1.18],[-1.365,.373,.319,-.052],
    [-1.24,.47,.401,-.035],[-1.204,.486,.415,-.03,.66],
    [-1.19,.483,.409,-.027,.39],[-1.176,.514,.435,-.025,1.4],
    [-1.11,.548,.469,-.022],[-.971,.593,.499,-.012],[-.918,.596,.514,-.01,.71],
    [-.905,.595,.502,-.008,.37],[-.889,.622,.527,-.004,1.22],
    [-.797,.636,.542,.003],[-.666,.651,.549,.015],[-.589,.643,.549,.023],
    [-.567,.631,.535,.026,.42],[-.55,.65,.559,.031,1.36],
    [-.471,.64,.553,.036],[-.352,.602,.511,.047],[-.244,.529,.446,.051],
    [-.142,.406,.337,.044],[-.06,.27,.217,.021],[-.001,.151,.117,.00,.79],
    [.02,.098,.091,-.011,.51]
  ],shell,{n:58,steps:3,hairs:1750,length:.055,repeat:4});
  s.ball(body,vec(0,-.043,.727),vec(.175,.151,.142),gum);
  s.loft(head,[
    [-.463,.062,.054,-.02],[-.43,.235,.139,-.021],[-.373,.335,.23,-.032],
    [-.296,.405,.30,-.025],[-.217,.436,.33,-.011],[-.142,.452,.34,-.006],
    [-.069,.458,.351,.005],[.016,.449,.353,.011],[.136,.433,.350,.014],
    [.231,.412,.331,.017],[.310,.382,.301,.014],[.385,.336,.248,.007],
    [.443,.296,.21,-.007],[.476,.217,.168,-.022],[.494,.154,.118,-.04,.74],
    [.506,.083,.061,-.053,.59]
  ],shell,{n:54,steps:3,hairs:1280,length:.048,power:.915,repeat:3});
  // Convex clypeus above a darker oral opening.
  s.loft(head,[[.318,.10,.043,.249],[.379,.15,.051,.217],[.43,.178,.068,.168],
    [.472,.193,.065,.115],[.508,.138,.04,.063],[.524,.083,.012,.048]],shell,
    {n:24,hairs:135,length:.037,flow:1});
  s.ball(head,vec(0,-.065,.463),vec(.225,.135,.087),gum);
  for(const side of [-1,1]){
    s.ball(body,vec(.219*side,.052,-.311),vec(.018,.031,.023),gum);
    s.loft(head,[[.053,.009,.009,.347,.81,.083*side],[.168,.021,.022,.334,1,.093*side],
      [.247,.022,.024,.307,1,.105*side],[.321,.015,.021,.266,.85,.093*side],
      [.375,.008,.01,.238,.9,.085*side]],shell,{n:10,steps:3});
    eye(s,head,side)
  }
  return {body,head,gaster}
}

function eye(s,head,side){
  const x=.425*side,y=.094,z=-.016;
  s.ball(head,vec(x,y,z),vec(.056,.118,.126),gum,polished,22);
  s.ball(head,vec(x+.009*side,y,z),vec(.056,.106,.114),0x0d0a09,gloss,30);
  // Individual convex lenses in staggered rows, clipped to the eye dome.
  for(let i=-6;i<=6;i++)for(let j=-7;j<=7;j++){
    const u=i*.0145,v=(j+.5*(i&1))*.0164,r2=(u/.106)**2+(v/.114)**2;
    if(r2>.90)continue;
    const px=x+side*(.006+.056*sqrt(1-r2));
    s.ball(head,vec(px,y+u,z+v),vec(.005,.009,.009),s.rng()<.5?0x171514:0x101010,gloss,6)
  }
}

function jaw(s,head,side){
  const b=s.bone('Mandible '+side,head);
  b.position.set(.212*side,-.043,.418);
  if(s.rigOnly)return b;
  s.loft(b,[
    [-.046,.043,.039,0,.68],[.018,.083,.085],[.092,.105,.092,-.008],
    [.156,.095,.081,-.016,1,-.027*side],[.211,.073,.06,-.024,.88,-.082*side],
    [.259,.049,.043,-.021,.76,-.15*side],[.289,.014,.017,-.017,.49,-.205*side]
  ],0x53331c,{n:19,steps:3,hairs:44,length:.039,flow:1});
  for(let i=0;i<8;i++){
    const t=i/7,z=.073+.188*t,x=-side*(.079+.099*t*t);
    s.rod(b,vec(x,-.018,z),vec(x-side*(.047+.015*t),-.02,z+.019),.016+.006*t,0,limb,polished)
  }
  // Jointed palps below the mouth.
  let p=vec(.112*side,-.161,.402);
  for(let i=0;i<6;i++){
    const q=p.clone().add(vec(side*(.018-i*.005),-.036+.011*i,.041));
    s.rod(head,p,q,.017,.013,0x765034);s.ball(head,q,vec(.014,.014,.018),joint,matte,6);p=q
  }
  return b
}

const flagLengths=[.145,.093,.092,.093,.093,.092,.094,.097,.104,.11,.143];
const flagLength=flagLengths.reduce((a,b)=>a+b,0),scapeLength=.892;
function antenna(s,head,side){
  const socket=vec(.143*side,.265,.298);
  const base=s.bone('Scape '+side);
  const segments=flagLengths.map((_,i)=>s.bone('Flagellum '+side+'.'+(i+1)));
  const rig={base,socket,segments,side,tip:vec()};
  if(s.rigOnly)return rig;
  s.ball(head,socket,vec(.072,.059,.063),gum,polished,16);
  s.ball(head,socket.clone().add(vec(0,.022,.02)),vec(.049,.04,.043),limb,polished,16);
  s.loft(base,[[0,.027,.027],[.058,.031,.03,.004],[.22,.029,.03,.013],
    [.58,.035,.036,.023],[.79,.042,.041,.013],[.859,.041,.041,.006],[scapeLength,.028,.028]],
    0x603e21,{n:14,steps:3,hairs:125,length:.041,repeat:1,flow:1});
  s.ball(base,vec(0,0,scapeLength),vec(.038,.041,.045),limb,polished,16);
  for(let i=0;i<flagLengths.length;i++){
    const b=segments[i],l=flagLengths[i],r=.031+.0014*i;
    const end=i===10;
    s.loft(b,[[0,r*.68,r*.68,0,.56],[l*.19,r*.86,r*.86],[l*.64,r,r],
      [l*.91,r*.95,r*.95,0,1.11],[l,end ? .009:r*.69,end ? .009:r*.69,0,.74]],
      i<6?joint:0x56391e,{n:12,steps:2,hairs:19,length:.023,flow:1,finish:matte});
  }
  return rig
}

// Proximal and distal contacts have different reaches. Measurements in mm.
// shoulder z, hip z, resting foot x/z, femur, tibia, tarsus, knee pole z.
const legs=[
  [.411,.561,1.083,1.58,.778,.734,.535,.41],
  [.045,.053,1.72,-.016,.826,.743,.54,-.22],
  [-.231,-.363,1.355,-1.705,1.012,.929,.73,-.55]
];
function leg(s,body,pair,side){
  const [z,hipZ,x,reach,a,b,c,poleZ]=legs[pair],name=(side<0?'L':'R')+(pair+1);
  const coxa=s.bone(name+' coxa',body),femur=s.bone(name+' femur');
  const tibia=s.bone(name+' tibia'),foot=s.bone(name+' tarsus');
  const hip=vec(.348*side,-.243,hipZ);
  coxa.position.set(.128*side,-.138,z);
  const offset=hip.clone().sub(coxa.position),l=offset.length();
  coxa.quaternion.setFromUnitVectors(forward,offset.normalize());
  const rig={pair,side,group:(pair+(side>0?1:0))%2,hip,restX:side*x,restZ:reach,
    footAngle:atan2(side*x,reach-hipZ),pole:vec(side*(pair===2 ? .86:.40),1,poleZ),
    femur,tibia,foot,a,b,c,contact:vec(),planted:true,reachable:true};
  if(s.rigOnly)return rig;
  s.loft(coxa,[[-.024,.084,.085],[.06,.124,.116],[l*.67,.11,.094],[l*.91,.074,.071],[l,.04,.045]],thorax,{n:14});
  s.ball(coxa,vec(0,0,l),vec(.068,.063,.071),joint);
  s.loft(femur,[[-.019,.05,.05],[.046,.054,.058,0,.78],[.111,.069,.073,.009],
    [a*.37,.091,.091,.024],[a*.62,.09,.088,.025],[a*.86,.062,.069,.014],
    [a*.96,.058,.062,.005,1.14],[a,.046,.048,0,1.4],[a+.018,.025,.024]],
    limb,{n:14,hairs:98,length:.052,repeat:1,flow:1});
  s.ball(femur,vec(0,0,a),vec(.047,.046,.042),joint,matte,12);
  s.loft(tibia,[[-.021,.03,.033],[-.008,.044,.045,0,1.24],[.072,.038,.039,.006],
    [b*.43,.047,.052,.016],[b*.8,.054,.059,.011],[b*.95,.058,.061,.002,1.15],[b,.038,.044,0,1.41]],
    limb,{n:14,hairs:129,length:.054,repeat:1,flow:1});
  s.rod(tibia,vec(0,0,b-.057),vec(.056*side,0,b+.088),.021,0,joint);
  s.ball(tibia,vec(0,0,b),vec(.040,.042,.043),joint,matte,12);
  const spans=[0,.47,.648,.775,.87,.976];
  for(let i=0;i<5;i++){
    const start=c*spans[i],end=c*spans[i+1],r=.032-i*.0029;
    s.loft(foot,[[start,r*.75,r*.74,0,.67],[(start+end)*.5,r,r],[end-.007,1.08*r,r],[end+.004,.76*r,.72*r]],
      i<2?limb:joint,{n:9,steps:1,hairs:5,length:.031,finish:polished})
  }
  for(const sign of [-1,1]){
    s.rod(foot,vec(0,0,c-.04),vec(sign*.024,.004,c-.012),.013,.009,joint);
    s.rod(foot,vec(sign*.024,.004,c-.012),vec(sign*.025,-.009,c),.009,0,thorax)
  }
  s.ball(foot,vec(0,0,c-.011),vec(.018,.014,.017),limb,polished,8);
  return rig
}

// The solver walks one unparented two-link chain, in millimetres. Its
// transforms never enter the scene graph. Only rotations and translations
// change, so this adapter needs neither an Euler mirror nor a tree traversal.
function chain(){
  const p=vec(),scale=vec(),one=vec(1,1,1);
  const upper={position:vec(),quaternion:new Quaternion(),matrixWorld:new Matrix4(),
    getWorldQuaternion(q){
      upper.matrixWorld.decompose(p,q,scale);
      return q
    }};
  const lower={parent:upper,position:vec(),quaternion:new Quaternion(),matrixWorld:new Matrix4()};
  const tip={parent:lower,position:vec(),matrixWorld:new Matrix4(),
    updateWorldMatrix(){
      upper.matrixWorld.compose(upper.position,upper.quaternion,one);
      lower.matrixWorld.compose(lower.position,lower.quaternion,one).premultiply(upper.matrixWorld);
      this.matrixWorld.makeTranslation(this.position).premultiply(lower.matrixWorld)
    }};
  return {upper,lower,tip}
}

// The native path brakes to a whole-stride pause, then starts again.
// Integrate cubic speed ramps analytically, without dependence on frame rate.
const duration=.15,pause=.32;
function integral(u){return duration*u*u*u*(1-.5*u)}
function walk(t,speed,stop){
  if(!speed)return 0;
  const start=stop-duration*.5,release=start+duration+pause;
  let progress;
  if(t<start)progress=t;
  else if(t<start+duration)progress=t-integral((t-start)/duration);
  else if(t<release)progress=stop;
  else if(t<release+duration)progress=stop+integral((t-release)/duration);
  else progress=t-duration-pause;
  return progress*speed
}
function valid(sample){
  if(!Number.isFinite(sample?.x)||!Number.isFinite(sample.z)||!Number.isFinite(sample.yaw)||!Number.isFinite(sample.distance))
    throw RangeError('Ant path needs finite x, z, yaw and distance');
  return sample
}

function point(){return {x:0,z:0,yaw:0,distance:0,s:0,c:1}}
function copy(out,p){
  out.x=p.x;out.z=p.z;out.yaw=p.yaw;out.distance=p.distance
}
function tripod(){
  return {start:point(),end:point(),angle:0,weight:0,lift:0}
}

// Both tripods probe the same powers of two around time t. Retain the
// bracket samples for this call only. A path may return one mutable object.
function anchor(out,path,t,current,d,probes){
  if(!path){out.z=d;return}
  const delta=d-current.distance;
  if(abs(delta)<1e-10){copy(out,current);return}
  const sign=Math.sign(delta);
  let a=current.distance,ta=t,b,tb;
  for(let i=0;i<8;i++){
    tb=t+sign*.063*(1<<i);
    const j=i+(sign<0?8:0),bit=1<<j;
    b=probes.points[j];
    if(!(probes.mask&bit)){
      copy(b,valid(path(tb)));
      probes.mask|=bit
    }
    if((b.distance-a)*sign< -1e-8)throw RangeError('Ant path distance must be nondecreasing');
    if((b.distance-d)*sign>=0)break;
    a=b.distance;ta=tb
  }
  if((b.distance-d)*sign<0){
    // A clamped start/end has no inverse. Extend its tangent by a partial step.
    const extra=d-b.distance;
    out.x=b.x+extra*sin(b.yaw);out.z=b.z+extra*cos(b.yaw);out.yaw=b.yaw;
    return
  }
  // The lower bound only needs a scalar distance. Copy the upper bound
  // whenever it changes so no caller-owned sample can overwrite the result.
  copy(out,b);
  for(let i=0;i<28;i++){
    const fraction=(d-a)/(out.distance-a);
    const tm=lerp(ta,tb,i<3?fraction:.5),m=valid(path(tm));
    if(abs(m.distance-d)<1e-10){copy(out,m);return}
    if((m.distance-d)*sign<0){a=m.distance;ta=tm}
    else {copy(out,m);tb=tm}
  }
}
function mark(spot,leg,out){
  return out.set(spot.x+spot.c*leg.restX+spot.s*leg.restZ,0,spot.z-spot.s*leg.restX+spot.c*leg.restZ)
}
function sampleTripod(g,path,t,current,group,pace,probes){
  const offset=.04+.5*group,q=current.distance/stride+offset,i=Math.floor(q);
  const distance=(i+stance/2-offset)*stride,phase=q-i;
  const u=clamp((phase-stance)/(1-stance));
  const {start,end}=g;
  anchor(start,path,t,current,distance,probes);
  start.s=sin(start.yaw);start.c=cos(start.yaw);
  g.weight=u*u*u*(10+u*(6*u-15));
  if(u){
    anchor(end,path,t,current,distance+stride,probes);
    end.s=sin(end.yaw);end.c=cos(end.yaw);
    g.angle=start.yaw+atan2(sin(end.yaw-start.yaw),cos(end.yaw-start.yaw))*g.weight
  }else g.angle=start.yaw;
  g.lift=sin(Math.PI*u)**2*pace
}

function finite(value,key){
  if(!Number.isFinite(value))throw RangeError('Ant '+key+' must be finite');
  return value
}
function zero(){return 0}

// Only deterministic geometry crosses threads. Local transforms, callbacks
// and IK stay with the caller. A mismatched cached worker must not silently
// bind a vertex to the wrong plate.
const prepared=Symbol(),incompatible=Symbol();
// Fixed capacities for this procedural asset. Sculpt.finish reports both new
// counts if a change to the profile, hair density or sphere tessellation alters them.
const vertexCount=59296,triangleCount=72569;
const attributes={position:3,uv:2,color:3,skinWeight:4,skinIndex:4,normal:3};
function plateGeometry(a){
  const g=new BufferGeometry();
  for(const [key,size] of Object.entries(attributes)){
    if(!a&&key==='normal')continue;
    const Type=key==='skinIndex'?Uint8Array:Float32Array,n=vertexCount*size;
    const row=a?a[key]:new Type(n);
    if(!(row instanceof Type)||row.length!==n)throw incompatible;
    // Keep transferred storage. Specialized attribute constructors copy it.
    g.setAttribute(key,new BufferAttribute(row,size))
  }
  g.setIndex(new BufferAttribute(a?a.index:new Uint16Array(triangleCount*3),1));
  return g
}
function restore(packet,bones){
  const a=packet.arrays;
  if(packet.version!==1||!(a?.index instanceof Uint16Array)||a.index.length!==triangleCount*3||
      !(a.bumps instanceof Uint8Array)||!(a.rough instanceof Uint8Array)||
      a.bumps.length!==256*256*4||a.rough.length!==a.bumps.length||
      packet.bones?.length!==bones.length||bones.some((b,i)=>b.name!==packet.bones[i]))
    throw incompatible;
  return new SkinnedMesh(plateGeometry(a),cuticleMaterial(a.bumps,a.rough))
}

function offload(url,signal,timeoutMs){
  return new Promise((resolve,reject)=>{
    let worker,timer,done=false;
    const finish=(data,error)=>{
      if(done)return;
      done=true;clearTimeout(timer);
      signal?.removeEventListener('abort',cancel);
      globalThis.removeEventListener?.('pagehide',hide);
      if(worker){
        worker.onmessage=worker.onmessageerror=worker.onerror=null;
        worker.terminate()
      }
      if(error!==undefined)reject(error);else resolve(data)
    };
    const cancel=()=>finish(null,signal.reason);
    const hide=e=>{if(!e.persisted)finish(null,new DOMException('Page closed','AbortError'))};
    try{
      worker=new Worker(url,{type:'module',name:'salt-ant-v1'});
      worker.onmessage=e=>finish(e.data);
      worker.onerror=worker.onmessageerror=e=>{e.preventDefault?.();finish(null)};
      if(signal?.aborted){cancel();return}
      signal?.addEventListener('abort',cancel,{once:true});
      globalThis.addEventListener?.('pagehide',hide);
      timer=setTimeout(()=>finish(null),timeoutMs);
      worker.postMessage(null)
    }catch{finish(null)}
  })
}

function checkOptions({speed=5.5,path,yAt=zero}){
  if(finite(speed,'speed')<0)throw RangeError('Ant speed must be nonnegative');
  if(typeof yAt!=='function'||path!==undefined&&typeof path!=='function')throw TypeError('Expected Ant path and yAt functions')
}

export class Ant{
  root=new Group();
  head=vec();
  feet=[];
  planted=[];
  reachable=[];
  tips=[];
  #sides=[];#legs=[];#mesh;#body;#head;#gaster;
  #speed;#path;#yAt;#stop;#probes;
  #chain=chain();#current=point();#tripods=[tripod(),tripod()];
  #p=vec();#q=vec();
  #axis=vec();#normal=vec();#shaft=vec();#basis=new Matrix4();
  #sin=0;#cos=1;
  #workerBuilt=false;
  get workerBuilt(){return this.#workerBuilt}
  static async create({workerURL,signal,timeoutMs=12000,...options}={}){
    signal?.throwIfAborted();
    checkOptions(options);
    if(!Number.isFinite(timeoutMs)||timeoutMs<=0||timeoutMs>2147483647)
      throw RangeError('Invalid Ant worker deadline');
    if(workerURL&&typeof Worker==='function'){
      const data=await offload(workerURL,signal,timeoutMs);
      signal?.throwIfAborted();
      if(data){
        try{return new Ant({...options,[prepared]:data})}
        catch(error){if(error!==incompatible)throw error}
      }
    }
    return new Ant(options)
  }
  constructor({speed=5.5,path,yAt=zero,[prepared]:data}={}){
    checkOptions({speed,path,yAt});
    this.#speed=speed;this.#path=path;this.#yAt=yAt;
    this.#stop=speed?Math.max(1,Math.round(1.46*speed/stride))*stride/speed:0;
    if(path)this.#probes={points:Array.from({length:16},point),mask:0};
    this.#workerBuilt=!!data;
    const s=new Sculpt(this.#workerBuilt);
    const {body,head,gaster}=carapace(s);
    this.#body=body;this.#head=head;this.#gaster=gaster;
    for(const side of [-1,1]){
      const a=antenna(s,head,side);
      a.jaw=jaw(s,head,side);
      this.#sides.push(a);this.tips.push(a.tip);
      for(let pair=0;pair<3;pair++){
        const l=leg(s,body,pair,side);
        this.#legs.push(l);this.feet.push(l.contact)
      }
    }
    this.root.name='Garden ant';
    this.#mesh=s.bind(data);this.root.add(this.#mesh);
    try{this.sample(0)}catch(error){this.dispose();throw error}
  }
  #height(x,z){return finite(this.#yAt(x,z),'yAt result')}
  #ground(x,z){
    if(this.#yAt===zero)return 0;
    const c=this.#cos,s=this.#sin,p=this.root.position;
    return this.#height(p.x+x*c+z*s,p.z-x*s+z*c)
  }
  #scene(p){return p.applyQuaternion(this.root.quaternion).add(this.root.position)}
  #local(p){
    p.sub(this.root.position);
    return p.set(p.x*this.#cos-p.z*this.#sin,p.y,p.z*this.#cos+p.x*this.#sin)
  }
  #step(leg,gait){
    const {upper,lower,tip}=this.#chain;
    const {pole,femur,tibia,foot,contact,c,pair}=leg;
    const p=this.#p,q=this.#q;
    mark(gait.start,leg,contact);
    if(gait.weight)contact.lerp(mark(gait.end,leg,q),gait.weight);
    const angle=gait.angle+leg.footAngle,x=sin(angle),z=cos(angle);
    const ground=this.#height(contact.x,contact.z);
    const rise=this.#height(contact.x-x*c,contact.z-z*c)-ground;
    const pitch=.432+atan2(rise,c)+.27*gait.lift;
    contact.y=ground+gait.lift*(pair===0 ? .254:.203);
    leg.planted=gait.lift<1e-8;
    this.#local(q.copy(contact));q.y+=.013;
    const heading=angle-this.root.rotation.y,cp=cos(pitch);
    p.copy(q).addScaledVector(this.#axis.set(sin(heading)*cp,-sin(pitch),cos(heading)*cp),-c);
    upper.position.copy(leg.hip).applyQuaternion(this.#body.quaternion).add(this.#body.position);
    lower.position.z=leg.a;tip.position.z=leg.b;
    upper.quaternion.identity();lower.quaternion.identity();
    leg.reachable=solveTwoBone(upper,lower,tip,p,pole);
    femur.position.copy(upper.position);
    tibia.position.setFromMatrixPosition(lower.matrixWorld);
    foot.position.setFromMatrixPosition(tip.matrixWorld);
    // Both cuticle plates rotate about the same hinge. The pole and the
    // hip-to-ankle vector span its plane even at full extension. This also
    // keeps the spur on the tibia from twisting around the leg during a turn.
    const axis=this.#axis,normal=this.#normal,shaft=this.#shaft,basis=this.#basis;
    axis.crossVectors(pole,shaft.subVectors(foot.position,femur.position));
    if(axis.lengthSq()>1e-10){
      axis.normalize();
      shaft.subVectors(tibia.position,femur.position).normalize();
      femur.quaternion.setFromRotationMatrix(basis.makeBasis(axis,normal.crossVectors(shaft,axis),shaft));
      shaft.subVectors(foot.position,tibia.position).normalize();
      tibia.quaternion.setFromRotationMatrix(basis.makeBasis(axis,normal.crossVectors(shaft,axis),shaft))
    }else{
      femur.quaternion.copy(upper.quaternion);
      tibia.quaternion.copy(upper.quaternion).multiply(lower.quaternion)
    }
    // Keep an out-of-range target attached, and report it to the caller.
    if(!leg.reachable){
      q.sub(foot.position);
      foot.scale.z=q.length()/c;
      foot.quaternion.setFromUnitVectors(forward,q.normalize())
    }else{
      foot.scale.z=1;
      foot.rotation.set(pitch,heading,0,'YXZ')
    }
  }
  #feel(a,t,attention){
    const {side,base,socket,segments,tip}=a;
    const phase=t*5.61+side*1.76,slow=sin(2.26*t+side);
    const sweep=side*(1.025+.294*sin(phase)+.125*slow)+this.#head.rotation.y;
    const elevation=.258+.151*cos(phase*.79)+.10*attention;
    const p=this.#p;
    base.position.copy(socket).applyQuaternion(this.#head.quaternion).add(this.#head.position)
      .applyQuaternion(this.#body.quaternion).add(this.#body.position);
    base.rotation.set(-elevation,sweep,0,'YXZ');
    base.quaternion.premultiply(this.#body.quaternion);
    p.copy(forward).multiplyScalar(scapeLength).applyQuaternion(base.quaternion).add(base.position);
    const yaw=side*(-.122+.361*sin(phase*.92+.53)+.139*cos(t*3.82))+this.#head.rotation.y;
    const target=.065+(.5+.5*sin(phase*1.13+.34))*(.64-.37*attention);
    const sy=sin(yaw),cy=cos(yaw);
    // A flat floor needs no iterative terrain correction.
    const probes=this.#yAt===zero?1:3;
    let pitch=0;
    for(let i=0;i<probes;i++){
      const dz=flagLength*cos(pitch);
      const floor=this.#ground(p.x+sy*dz,p.z+cy*dz)-this.root.position.y;
      // Fade the last few degrees of reach. A hard stop near a vertical
      // flagellum would cause a jump in angular velocity on the next frame.
      const drop=(p.y-floor-target)/flagLength;
      const limited=drop<=.871?drop:.974-.103*Math.exp((.871-drop)/.103);
      pitch=Math.asin(Math.max(-.68,limited))
    }
    for(let i=0;i<segments.length;i++){
      const b=segments[i],u=i/(segments.length-1);
      const angle=yaw+.27*side*(u-.5)+.058*sin(phase-u*2.52);
      b.position.copy(p);
      b.rotation.set(pitch+.31*(u-.5),angle,0,'YXZ');
      p.addScaledVector(this.#q.copy(forward).applyQuaternion(b.quaternion),flagLengths[i])
    }
    this.#scene(tip.copy(p));
    a.jaw.rotation.y=side*(.04+.033*sin(t*4.64)+.095*attention*(.5+.5*sin(t*12.18)))
  }
  #distance(t){
    const path=this.#path;
    return path?valid(path(t)).distance:walk(t,this.#speed,this.#stop)
  }
  #velocity(t,half){
    return (this.#distance(t+half)-this.#distance(t-half))/(2*half)
  }
  sample(t){
    if(!this.#mesh)throw Error('Ant is disposed');
    finite(t,'time');
    const path=this.#path,current=this.#current,probes=this.#probes;
    if(path){
      copy(current,valid(path(t)));
      probes.mask=0
    }else current.z=current.distance=walk(t,this.#speed,this.#stop);
    const {x,z,yaw,distance}=current;
    this.root.position.set(x,0,z);this.root.rotation.y=yaw;
    this.#sin=sin(yaw);this.#cos=cos(yaw);
    const pace=smooth(0,.68,this.#velocity(t,.044));
    const phase=distance*TAU/stride,attention=1-smooth(0,3.8,this.#velocity(t,.105));
    // A broad terrain footprint suppresses high-frequency chatter in the
    // shell and camera target. Actual toes still use the unsmoothed surface.
    const lf=this.#ground(-.8,1.06),rf=this.#ground(.8,1.06);
    const lb=this.#ground(-.8,-1.06),rb=this.#ground(.8,-1.06);
    const f=this.#ground(0,1.05),b=this.#ground(0,-1.05);
    const centre=this.#ground(0,0);
    this.root.position.y=(lf+rf+lb+rb+2*(f+b)+4*centre)/12;
    const pitch=-atan2(lf+rf-lb-rb+2*(f-b),8.44);
    const roll=atan2(rf+rb-lf-lb,3.2);
    this.#body.rotation.set(pitch,0,roll,'ZXY');
    this.#scene(this.head.set(0,.692,1.159).applyQuaternion(this.#body.quaternion));
    const bob=.014*cos(phase*2+.17)*pace;
    this.#body.position.set(.017*sin(phase-.4)*pace,.807+bob+.004*sin(t*3.27),0);
    this.#body.rotation.set(pitch+.009*sin(2*phase)*pace,.018*cos(phase)*pace,roll+.025*sin(phase)*pace,'ZXY');
    const look=.077*sin(t*3.23)+.045*sin(t*4.53+1)+.09*attention*sin(t*4.2);
    this.#head.rotation.set(.351+.059*sin(t*4.04)+.076*attention,look,.028*cos(t*2.17),'YXZ');
    this.#head.position.set(0,0,.442).applyQuaternion(this.#head.quaternion);
    this.#head.position.z+=.741;this.#head.position.y+=.018;
    this.#gaster.rotation.set(.089+.018*cos(phase*2-.55)*pace+.026*sin(t*3.27),-.025*sin(phase)*pace,0);
    const tripods=this.#tripods;
    sampleTripod(tripods[0],path,t,current,0,pace,probes);
    sampleTripod(tripods[1],path,t,current,1,pace,probes);
    for(let i=0;i<6;i++){
      const l=this.#legs[i];
      this.#step(l,tripods[l.group]);
      this.planted[i]=l.planted;this.reachable[i]=l.reachable
    }
    this.#feel(this.#sides[0],t,attention);
    this.#feel(this.#sides[1],t,attention);
    this.root.updateMatrixWorld(true);
    return this
  }
  dispose(){
    if(!this.#mesh)return;
    const {material,skeleton,geometry}=this.#mesh;
    this.root.removeFromParent();this.root.clear();
    material.normalMap.dispose();material.roughnessMap.dispose();material.dispose();
    skeleton.dispose();geometry.dispose();
    // A Bone keeps a reference to its parent mesh. Drop those references as
    // well so retaining a disposed actor does not pin the static CPU geometry.
    this.#legs.length=this.#sides.length=0;
    this.#body=this.#head=this.#gaster=this.#mesh=null;
    this.#path=this.#yAt=this.#probes=this.#chain=this.#tripods=null
  }
}
