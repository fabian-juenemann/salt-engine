// The quay already owns these two GLBs. Pose their rigs before the walk is
// sampled, copy only the seated vertices, then give back the original pose.
// All distances below are in metres in chair space. +Z points to the table.
import {
  BufferGeometry,Color,Euler,Float32BufferAttribute,Group,Matrix4,Mesh,
  Quaternion,ShaderMaterial,Vector3
} from 'three';
import {expressions,faceHeader} from './quay-person-face.js';
import {dialogue,pulse} from './quay-person-motion.js';
import {solveTwoBone} from '../engine/models.js';
import {skinVertex,staticPoseGeometry} from '../engine/crowd-pose.js';
import {saveRig} from '../engine/rig-tools.js';
import {random,smooth} from '../engine/math.js';

const {sin,cos,min,max,abs}=Math;
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const at=joint=>joint.getWorldPosition(v());
const rotation=joint=>joint.getWorldQuaternion(new Quaternion());
const euler=(x,y=0,z=0)=>new Quaternion().setFromEuler(new Euler(x,y,z,'YXZ'));
function orient(joint,q){
  joint.quaternion.copy(rotation(joint.parent).invert()).multiply(q);
  joint.updateWorldMatrix(false,true)
}
function bend(joint,q){orient(joint,q.multiply(rotation(joint)))}

// Pairs across the table share the beat of a conversation, with different
// responses. A third chair on each of two terraces looks towards a neighbour.
// A is a hand on the table, L on a knee, G a small answering gesture.
const places=[
  [0,0,'AA',0x1b5062],[1,1,'LA',0x9b4830],
  [5,0,'AL',0x62704c],
  [10,1,'AA',0xd3a566],[11,0,'GA',0x45323b],
  [19,1,'LA',0x31665c],
  [24,0,'LA',0x7d4634],[25,1,'AA',0x3e526a],
  [28,1,'AL',0x993c32],[29,0,'AA',0x36554f],[31,1,'LA',0xa28971],
  [38,0,'AG',0xa27b48],[39,1,'LA',0x414655],
  [50,1,'AA',0x3b675f],[51,0,'AL',0x385475],[53,0,'AA',0x763637]
];
const optional=new Set([5,19,31,53]);

function palm(get,side,sign,mint){
  const wrist=get(side+'Hand');
  // Mint has one rigid hand joint. Rocketbox has individual fingers.
  // Build the hand frame from the knuckles instead of assuming local axes.
  const finger=id=>at(get(side+'Hand'+id+'1'));
  const z=(mint?v(.035*sign,-.195,.044):finger('Middle').sub(at(wrist))).normalize();
  const x=mint?v(.4,0,-.8*sign):finger('Pinky').sub(finger('Index')).multiplyScalar(sign);
  const y=v().crossVectors(z,x).normalize();
  x.crossVectors(y,z).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x,y,z))
    .invert().multiply(rotation(wrist))
}

function rig(actor,mint){
  actor.root.updateMatrixWorld(true);
  const get=id=>actor.root.getObjectByName(id);
  const skin=get('Body').skeleton;
  const restore=saveRig(actor.root,skin);
  const limbs=['Left','Right'].map((side,i)=>{
    const sign=i?-1:1,foot=get(side+'Foot');
    return {i,sign,ankle:rotation(foot),foot,thigh:get(side+'UpLeg'),shin:get(side+'Leg'),
      arm:get(side+'Arm'),elbow:get(side+'ForeArm'),hand:get(side+'Hand'),flat:palm(get,side,sign,mint)}
  });
  const head=get('Head'),hips=get('Hips'),chest=get(mint?'Spine':'Spine1'),upper=get(mint?'Chest':'Spine2');
  function pose(person){
    const {seatY,tableY,h,width,style,sway,lean,leanSide,gaze,down,feet,arms}=person;
    // The thighs are attached to Spine in the suit and Hips in the sweater.
    // Bend above both hip sockets so the planted legs remain independent.
    hips.position.set(0,seatY/h+(mint?.112:.121),mint?-.024:-.035);
    actor.root.updateMatrixWorld(true);
    bend(chest,euler(lean*.68,sway*.41,leanSide*.59));
    bend(upper,euler(lean*.32,sway*.59,leanSide*.41));
    bend(head,euler(down-lean,gaze-sway,-leanSide*.61));
    for(const limb of limbs){
      const {i,sign,ankle,foot,thigh,shin,arm,elbow,hand,flat}=limb;
      const shoe=feet[i];
      const aim=v(sign*shoe.x/width,.15/h+(mint?.089:.102),shoe.z/h);
      solveTwoBone(thigh,shin,foot,aim,v(sign*.115,.045,1));
      orient(foot,euler(0,sign*shoe.angle).multiply(ankle));

      const lap=style[i]==='L',gesture=style[i]==='G',pose=arms[i];
      const height=pose.rail?.821+.054*h:lap?seatY+.207*h:tableY+(gesture?.166:.054)*h;
      const handGoal=v(sign*pose.x/width,height/h,pose.z/h);
      solveTwoBone(arm,elbow,hand,handGoal,v(sign*.51,-1,-.27));
      orient(hand,euler(gesture?-.35:lap&&!pose.rail?-.03:-.105,-sign*pose.yaw,
        sign*(gesture?-.88:lap&&!pose.rail?.17:-.057)).multiply(flat));
      if(gesture)person.elbow=at(elbow).multiply(v(width,h,h))
    }
    actor.root.updateMatrixWorld(true);skin.update();
    person.headIndex=skin.bones.indexOf(head);
    person.pivot=at(head).multiply(v(width,h,h));
    person.pivot.y-=.036*h;
    return skin.boneMatrices
  }
  return {pose,restore}
}

// Meshopt's compact index stream is shared with the pedestrians. When the
// budget allows, retain the original fingers, hems and cuffs at the tables.
function sections(parts,full){
  return parts.map(({mesh,vertices,tris})=>{
    if(full)return {mesh,vertices:null,index:mesh.geometry.index.array,size:mesh.geometry.attributes.position.count};
    return {mesh,vertices,index:tris,size:vertices.length}
  })
}
function batch(parts){
  return {parts,p:[],n:[],uv:[],rest:[],turn:[],body:[],coat:[],index:[],offsets:[]}
}

// Evaluate the same four influences as the single-skeleton street meshes.
// The two local assets both have an identity mesh bind matrix.
function append(out,person,matrices){
  const skin=new Float64Array(6);
  const {p,n,uv,rest,turn,body,coat,index}=out;
  const {mint,pivot,h,width,shade,phase,seatY}=person;
  const start=p.length/3;
  if(start)out.offsets.push(start);
  const grips=[Infinity,Infinity],bottom=[Infinity,Infinity];
  for(const {mesh,vertices,size,index:triangles} of out.parts){
    const offset=p.length/3;
    const {position,normal,uv:tex,skinIndex:joints,skinWeight:weights}=mesh.geometry.attributes;
    const wool=mesh.name==='Wardrobe',hands=mesh.name==='Hands';
    for(const k of triangles)index.push(k+offset);
    for(let i=0;i<size;i++){
      const j=vertices?vertices[i]:i;
      const x=position.getX(j),y=position.getY(j),z=position.getZ(j);
      let nx=normal.getX(j),ny=normal.getY(j),nz=normal.getZ(j);
      if(mint&&y>1.09&&y<1.6){
        // Smooth the pullover's split UV normals in rest space before the
        // skin rotates the shoulders. Keep the sleeve and cuff folds.
        const panel=.58*smooth(1.09,1.29,y)*(1-smooth(1.49,1.6,y))*(1-smooth(.17,.254,abs(x)));
        const dy=.012+.64*max(0,y-1.46),dz=(z+.029)*2.1;
        const w=panel/Math.hypot(x,dy,dz);
        nx=nx*(1-panel)+x*w;ny=ny*(1-panel)+dy*w;nz=nz*(1-panel)+dz*w
      }
      const u=tex.getX(j),w=tex.getY(j);
      skinVertex(skin,matrices,joints,weights,j,x,y,z,nx,ny,nz);
      let X=skin[0],Y=skin[1],Z=skin[2],U=skin[3],V=skin[4],W=skin[5];
      X*=width;Y*=h;Z*=h;
      const side=x>0?0:1,ax=abs(x);
      if(y<.17)bottom[side]=min(bottom[side],Y);
      if(hands||mint&&ax>.262&&y<.969){
        const supported=person.arms[side].rail?abs(abs(X)-.207)<.024&&Z<.14:
          person.id<8?Math.hypot(X,Z-.62)<.37:Z>.29;
        if(supported)grips[side]=min(grips[side],Y)
      }
      // The terrace armrests slightly compress the cloth at the waist.
      if(person.id>=28&&ax<.224&&Y>.751&&Y<.865){
        const contact=smooth(.751,.786,Y)*(1-smooth(.821,.865,Y));
        X-=Math.sign(X)*max(0,abs(X)-.18)*contact
      }
      // The soft seat and coat compress at the contact patch. Preserve
      // the broken trouser crease at the knee in front of the seat.
      if(y>.52&&y<1.07&&ax<.232&&Z<.24){
        const lift=max(0,seatY-.001-Y)*(1-smooth(.2,.24,Z));
        Y+=lift
      }
      const neck=mint?smooth(1.562,1.66,y):smooth(1.526,1.595,y);
      const chest=smooth(1.05,1.36,y)*(1-smooth(.16,.29,ax))*(1-neck);
      const jacket=wool&&y>.21?(y>1.085||y>.64&&(w>.436||u>.306&&u<.694)?1:.2):0;
      const under=smooth(.19,.57,Y);
      const contact=.69+.31*under-.19*(1-smooth(0,.085,abs(Y-seatY)))*(1-smooth(.15,.31,Z));
      p.push(X,Y,Z);n.push(U/width,V/h,W/h);
      uv.push(u,w);rest.push(x,y,z,jacket);
      const reach=person.style[side]==='G'?smooth(.34,.478,ax):0;
      const centre=reach>0?person.elbow:pivot;
      turn.push(centre.x,centre.y,centre.z,neck-reach);
      body.push(phase,chest,person.s,person.c);
      coat.push(shade.r,shade.g,shade.b,contact)
    }
  }
  // Anchor the actual reduced sole and the resting palm, retaining a
  // smooth transition through each cuff. These are millimetre corrections.
  for(let i=start;i<p.length/3;i++){
    const j=i*3,k=i*4;
    const x=rest[k],y=rest[k+1],side=x>0?0:1;
    if(y<.25)p[j+1]+=(.15-bottom[side])*(1-smooth(.17,.25,y));
    const rail=person.arms[side].rail;
    if((rail||person.style[side]==='A')&&Number.isFinite(grips[side])){
      const wrist=mint?smooth(.7,.777,y)*smooth(.21,.265,abs(x))*(1-smooth(.969,1.105,y)):smooth(.414,.54,abs(x));
      p[j+1]+=wrist*((rail?.821:person.tableY)+.002-grips[side])
    }
    const {s,c}=person;
    const X=p[j],Z=p[j+2],U=n[j],V=n[j+1],W=n[j+2],length=Math.hypot(U,V,W)||1;
    p[j]=person.x+X*c+Z*s;p[j+2]=person.z+Z*c-X*s;
    n[j]=(U*c+W*s)/length;n[j+1]=V/length;n[j+2]=(W*c-U*s)/length;
    const cx=turn[k],cz=turn[k+2];
    turn[k]=person.x+cx*c+cz*s;turn[k+2]=person.z+cz*c-cx*s
  }
}

// A soft wool cap and a short peaked cap use the same head matrix and the
// same moving pivot as the portrait. The bill has a lower and upper skin.
function cap(out,person,matrices){
  const {p,n,uv,rest,turn,body,coat,index}=out;
  const {s,c,x,z,width,h,mint,phase,pivot,hat,headIndex}=person;
  const mat=new Matrix4().fromArray(matrices,headIndex*16);
  const local=v(),normal=v(),color=new Color(hat===1?0x453731:0x273b4d);
  const rows=hat===1?[
    [.86,-.003,.26],[1,.001,.57],[1.04,.018,.67],[1.02,.024,.72],
    [.95,.027,.41],[.99,.052,.85],[.82,.081,1],[.48,.101,1],[.01,.108,.97]
  ]:[
    [.83,.002,.25],[.99,.004,.52],[1.03,.026,.55],[1.39,.018,.36],
    [1.39,.023,.83],[1.03,.037,.81],[1.14,.051,.77],[1.04,.073,.93],
    [.75,.090,.95],[.34,.097,1],[.01,.097,.94]
  ];
  const count=20;
  for(let j=0;j<rows.length;j++){
    const [r,y,tone]=rows[j];
    for(let i=0;i<count;i++){
      const a=i*Math.PI*2/count,f=cos(a),l=sin(a);
      const brim=hat===2&&(j===3||j===4);
      const radius=brim?1.014+(r-1.014)*smooth(.21,.95,f):r;
      const X=radius*l*(mint?.101:.087);
      const Z=radius*f*(mint?.129:.111)+(mint?.003:.022);
      const Y=(mint?1.793:1.72)+y*(mint?1.19:1)+.012*f+.074*X;
      local.set(X,Y,Z).applyMatrix4(mat);
      local.x*=width;local.y*=h;local.z*=h;
      const pole=j===0||brim&&j===3?-1:brim?1:j/(rows.length-1);
      const a0=brim?.14:min(1,2*(1-abs(pole))+.01);
      normal.set(l*a0,pole,f*a0).transformDirection(mat);
      const k=p.length/3;
      p.push(x+local.x*c+local.z*s,local.y,z-local.x*s+local.z*c);
      n.push(normal.x*c+normal.z*s,normal.y,normal.z*c-normal.x*s);
      uv.push(.5,.5);rest.push(X,Y,Z,-1);
      turn.push(x+pivot.x*c+pivot.z*s,pivot.y,z-pivot.x*s+pivot.z*c,1);
      body.push(phase,0,s,c);
      const tint=tone*(i%5===0?.85:1.);
      coat.push(color.r*tint,color.g*tint,color.b*tint,.91);
      if(j){
        const q=k+1-(i===count-1?count:0);
        index.push(k-count,q-count,k,q-count,q,k)
      }
    }
  }
}

function geometry(batch){
  const {p,n,uv,turn,body,coat,rest,index}=batch;
  const g=staticPoseGeometry({positions:p,normals:n,uv,pivots:turn,motion:body,colors:coat,rest,indices:index},{
    padding:.13,pivotName:'dinerHead',cueName:'dinerMotion',colorName:'dinerPalette',restName:'dinerRest'
  });
  if(batch.parts[0].mesh.name==='Body')expressions(g,batch.parts[0],batch.mint,batch.offsets);
  return g
}

// A conversational turn lasts a few seconds. On the other side of a
// table the reply follows the speaker's final beat. Pauses between turns
// let both faces settle. All clocks can be scrubbed in either direction.
function conversation(people){
  const cues=people.map(({id,seed,style})=>{
    const table=id===31?28:id===53?50:id&~1;
    return {seed,tempo:.91+.14*cos(table*1.7),start:table*3.47,odd:id%2,
      blink:.243+.035*cos(seed),breath:1.55+.24*cos(seed),speaking:0,reply:0,
      glance:sin(3*seed)>.1?1:-1,lone:id===5||id===19,
      gesture:style==='GA'?1:style==='AG'?-1:0}
  });
  const pose=new Float32Array(4*places.length),arm=new Float32Array(4*places.length);
  const uniforms={dinnerTime:{value:-1},dinnerPose:{value:pose},dinnerArm:{value:arm}};
  function update(seconds){
    if(seconds===uniforms.dinnerTime.value)return;
    uniforms.dinnerTime.value=seconds;
    for(let i=0;i<cues.length;i++){
      const {seed,tempo,start,odd,glance,lone,gesture}=cues[i];
      const time=seconds*tempo+start;
      const t=(time+4.4*odd)%8.8;
      dialogue(cues[i],t);
      const {speaking:accent,reply:listen}=cues[i];
      const aside=pulse((seconds*.86+seed)%13.4,1.4,1.97,2.79,3.47);
      const weight=.78+.22*sin(.45*seconds+seed);
      const beat=sin(5.2*t+seed);
      const eyes=seconds*cues[i].blink+.32*seed;
      pose[4*i]=glance*(.26*aside+.114*accent*weight)+.036*sin(.83*seconds+seed);
      pose[4*i+1]=lone?-.32*aside+.023*sin(seconds+seed):
        .12*listen*weight-.074*accent+.043*accent*beat+.093*aside+.016*sin(1.6*seconds+seed);
      pose[4*i+2]=sin(seconds*cues[i].breath+seed);
      pose[4*i+3]=smooth(.002,.021,abs(eyes%1-.5));
      arm[4*i+2]=lone?.084:.11+.27*listen+.08*accent;
      arm[4*i+3]=lone?0:accent*(.161+.1*sin(t*16.4+seed)+.057*beat);
      if(gesture){
        arm[4*i]=gesture*accent*(.12+.071*beat);
        arm[4*i+1]=.055-accent*weight*(.278+.088*sin(5.2*t-.37))
      }
    }
  }
  update(0);
  return {uniforms,update}
}

const motion=`
  attribute vec4 dinerRest,dinerHead,dinerMotion,dinerPalette;
  varying vec4 dinnerCut,dinnerCloth;
  uniform vec4 dinnerPose[${places.length}];
  uniform vec4 dinnerArm[${places.length}];
`;
const deform=`
  dinnerCut=dinerRest;
  dinnerCloth=dinerPalette;
  int diner=int(dinerMotion.x*127.+.5);
  vec4 cues=dinnerPose[diner];
  vec2 heading=normalize(dinerMotion.zw);
  #ifdef DINNER_FACE
    float lip=dinnerArm[diner].w;
    #ifdef DINNER_EYES
      if(dinerRest.y>=1.674)lip=1.-cues.w;
    #endif
    vec3 smile=.02*(expression*lip+cheek*dinnerArm[diner].z);
    pos.xz+=mat2(heading.y,-heading.x,heading.x,heading.y)*smile.xz;
    pos.y+=smile.y;
  #endif
  float breath=cues.z;
  float chest=dinerMotion.y;
  pos+=vec3(.003*heading.x,.0037,.003*heading.y)*breath*chest;
  if(dinerHead.w!=0.){
    // Only the free elbow answers the head. All other hands remain
    // supported. A fourth-order cosine is sufficient below 0.45 radians.
    vec2 a=dinerHead.w<0.?dinnerArm[diner].xy:cues.xy;
    vec2 sq=a*a,cs=1.-sq*(.5-sq/24.),sn=a*(1.-sq/6.);
    vec3 local=2.*dinerHead.xyz+(pos-position);
    mat2 home=mat2(heading.y,heading.x,-heading.x,heading.y);
    mat2 gaze=mat2(cs.x,-sn.x,sn.x,cs.x);
    mat2 tilt=mat2(cs.y,sn.y,-sn.y,cs.y);
    vec3 q=local,r=nor;
    q.xz=home*q.xz;r.xz=home*r.xz;
    q.yz=tilt*q.yz;r.yz=tilt*r.yz;
    q.xz=transpose(home)*gaze*q.xz;
    r.xz=transpose(home)*gaze*r.xz;
    q.y+=.0037*breath;
    pos+=abs(dinerHead.w)*(q-local);
    nor=mix(nor,r,abs(dinerHead.w));
  }
`;
// The pullover has no jacket mask. Its spare channel carries a blink.
const eyelids=`
  if(dinnerCut.w>=0.)dinnerCut.w=cues.w;
`;
const suitPaint=`
  float fabric=dinnerCut.w*(1.-smoothstep(.051,.17,max(base.r,max(base.g,base.b))));
  vec3 dye=base*(1.47+18.*dinnerCloth.rgb)+.017*dinnerCloth.rgb;
  base=mix(base,dye,fabric);
  rough=mix(.62,.85,fabric);
`;
const mintPaint=`
  float x=abs(dinnerCut.x),y=dinnerCut.y;
  float sleeve=smoothstep(.211,.258,x)*smoothstep(.714,.761,y);
  float neck=1.574+.048*smoothstep(.056,.118,x);
  float skin=max(sleeve*(1.-smoothstep(.947,.961,y)),smoothstep(neck-.004,neck+.002,y));
  float hem=.965+.008*cos(x*15.)-.018*sleeve;
  float rib=1.-smoothstep(.006,.026,min(abs(y-hem),abs(y-neck)));
  vec3 wool=(dinnerCloth.rgb*.57+vec3(.023,.021,.019))*(1.-.33*rib);
  if(y>1.55&&y<1.628)base=mix(.78*wool,base,1.-smoothstep(.53,.80,base.b));
  float band=smoothstep(1.08,1.10,y)*(1.-smoothstep(1.36,1.38,y));
  float thread=1.-smoothstep(.002,.012,fwidth(y));
  wool*=1.+thread*(.022*cos(y*507.)+.019*cos(y*288.+x*14.));
  if(dinnerCloth.b>dinnerCloth.r)
    wool+=vec3(.105,.103,.08)*smoothstep(.15,.55,cos(y*149.))*band*thread;
  vec3 denim=mix(vec3(.015,.011,.008),vec3(.022,.031,.047),smoothstep(.084,.11,y));
  base=mix(mix(denim,wool,smoothstep(hem-.005,hem+.005,y)),base,skin);
  // Preserve the portrait texture around Mint's recessed sockets. Resolve
  // a narrow iris and eyelid only when their projected widths permit it.
  vec2 eye=vec2(x-.032,y-1.765);
  float aa=max(.00065,.64*length(fwidth(dinnerCut.xy)));
  if(dinnerCut.z>.078&&abs(eye.x)<.026&&abs(eye.y)<.018){
    float socket=1.-smoothstep(.48,1.,length(eye*vec2(40.,58.)));
    base*=1.-.39*socket;
    if(aa<.011){
      float lid=.0051*(1.-eye.x*eye.x/.000196);
      float d=abs(eye.y-.103*eye.x)-lid;
      float r=length(eye);
      vec3 iris=mix(vec3(.008,.006,.005),vec3(.095,.046,.017),smoothstep(.0023,.0045,r));
      vec3 white=vec3(.34,.31,.29)*(.73+.24*smoothstep(-.004,.003,eye.y));
      vec3 sclera=mix(iris,white,smoothstep(.0054-aa,.0054+aa,r));
      float glint=length(eye-vec2(.0016*sign(dinnerCut.x),.0015));
      sclera+=.47*(1.-smoothstep(.0001,.0011+aa,glint))*(1.-smoothstep(.0012,.0038,aa));
      float resolved=1.-smoothstep(.006,.011,aa);
      base*=1.-.47*(1.-smoothstep(-aa,.0023+aa,d))*resolved;
      float opening=1.-smoothstep(-aa,aa,d+(.010*(1.-dinnerCut.w)));
      base=mix(base,sclera,opening*resolved);
    }
  }
  ao*=1.-.27*skin;
`;
function material(light,map,uniforms,name,paint){
  const face=paint===suitPaint?'':faceHeader+'\n#define DINNER_FACE\n'+(paint?'':'#define DINNER_EYES\n');
  return light.surface({name,map,uniforms,wet:false,soft:false,
    roughness:.74,reflection:.21,vertexHeader:motion+face,deform:paint===mintPaint?deform+eyelids:deform,
    fragmentHeader:'varying vec4 dinnerCut,dinnerCloth;',
    paint:paint+'\n  ao*=dinnerCloth.a;\n  if(dinnerCut.w<-.5){base=dinnerCloth.rgb;rough=.86;}\n'})
}

// A single alpha batch receives the weight on the seat, each boot and
// the table-side hand. A circular tabletop clips the wrist shadow at the rim.
function contacts(people){
  const p=[],uv=[],shadow=[],index=[];
  for(const person of people){
    const {x,z,c,s,feet,arms,style,seatY,tableY,id}=person;
    function patch(u,y,w,rx,rz,a,clip=0){
      const offset=p.length/3;
      for(const [j,k] of [[-1,-1],[-1,1],[1,1],[1,-1]]){
        const X=u+j*rx,Z=w+k*rz;
        p.push(x+X*c+Z*s,y,z-X*s+Z*c);
        uv.push(j,k);shadow.push(X,Z-.62,a,clip)
      }
      index.push(offset,offset+1,offset+2,offset,offset+2,offset+3)
    }
    patch(0,seatY+.003,-.008,.202,.191,.69);
    patch(0,.153,.045,.44,.495,.21);
    for(const i of [0,1]){
      const sign=i?-1:1;
      patch(sign*feet[i].x,.154,feet[i].z+.063,.123,.193,.52);
      if(style[i]==='A')patch(sign*(arms[i].x-.015),tableY+.003,arms[i].z+.091,.094,.111,.33,id<8?1:0);
      if(arms[i].rail)patch(sign*.207,.823,.048,.023,.091,.48)
    }
  }
  const g=new BufferGeometry();
  g.setIndex(index);g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setAttribute('dinerShadow',new Float32BufferAttribute(shadow,4));
  const m=new ShaderMaterial({name:'Quay · chair and hand contacts',transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,toneMapped:false,
    vertexShader:`
      attribute vec4 dinerShadow;
      varying vec2 patchUV;
      varying vec4 shade;
      void main(){
        patchUV=uv;shade=dinerShadow;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying vec2 patchUV;
      varying vec4 shade;
      void main(){
        float rim=1.-shade.w*smoothstep(.35,.371,length(shade.xy));
        float a=(1.-smoothstep(.08,1.,dot(patchUV,patchUV)))*rim*shade.z;
        gl_FragColor=vec4(0.,0.,0.,a);
      }`
  });
  return new Mesh(g,m)
}

function choose(seats,lean,seed,canMix){
  const rand=random(seed),range=(x,y)=>x+(y-x)*rand(),people=[];
  for(const [id,kind,style,color] of places){
    if(!seats?.[id]||lean&&optional.has(id))continue;
    const {x,z,yaw,tableY=.9,seatY=.605}=seats[id];
    const mint=!!(kind&&canMix);
    const h=mint?range(.899,.956):range(.915,1.004);
    const lone=id===5||id===19,aside=id===31||id===53;
    const side=rand()<.5?-1:1;
    const arms=[],feet=[];
    for(const sign of [1,-1]){
      const lap=style[sign===1?0:1]==='L';
      const glass=sign===1&&id>=20;
      // Mint's wider palm needs room beside the cup and bread plate.
      const rail=id>=28&&lap;
      const palm=mint?range(.226,.242):range(.198,.225);
      const saucer=id<20&&!lap&&style[sign===1?0:1]==='A';
      const outside=(mint?.267:.248)+(sign<0?.024:0)+(palm-.201)*.23;
      arms.push({rail,x:rail?.207:lap?palm-.043:saucer?outside:palm,
        z:lap?range(.029,.053):glass?range(.278,.288):saucer?range(.326,.348):range(.302,.345),
        yaw:lap&&!rail?range(.45,.67):range(.01,mint||saucer?.077:.161)});
      // Splay the shoes around the flared foot of the smaller tables.
      const close=id<28||id===54||id===55;
      feet.push({x:range(.16,.18),z:close?range(.288,.307)+sign*side*.006:
        range(.292,.373)+sign*side*.021,angle:range(.027,.121)})
    }
    const seed=id%2===1&&people.at(-1)?.id===id-1?people.at(-1).seed+.94:range(0,18);
    const hat=id===0||id===39||id===53?1:id===10||id===24?2:0;
    people.push({id,hat,x,z,s:sin(yaw),c:cos(yaw),tableY,seatY,mint,style,arms,feet,h,width:h*range(.92,1.04),
      phase:people.length,seed,sway:range(-.125,.125),lean:range(.156,.322),leanSide:side*range(.006,.071),
      gaze:aside?side*.41:side*range(.016,.15),down:lone?.36:range(.044,.211),shade:new Color(color)})
  }
  return people
}

function handle(group,talk,count){
  let closed=false;
  const triangles=group.children.reduce((sum,m)=>sum+m.geometry.index.count/3,0);
  return {
    group,
    update(seconds){if(!closed)talk.update(seconds)},
    report(){return {count:closed?0:count,draws:group.children.length,triangles:closed?0:triangles}},
    dispose(){
      if(closed)return;
      closed=true;group.removeFromParent();
      for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose()}
      group.clear()
    }
  }
}

export async function buildDiners({lighting,lean=false,seed=72,seats,adult,guest,headParts,suitParts,guestParts,pause}){
  const group=new Group();
  group.name='Quay · conversations';
  const people=choose(seats,lean,seed,!!guest&&!!guestParts?.length&&!lean);
  const talk=conversation(people);
  if(!people.length)return handle(group,talk,0);
  const visitors=people.filter(p=>p.mint).length;
  const heads=sections(headParts,false),suits=sections(suitParts,false);
  const full=sections(suitParts,true),shirts=visitors?sections(guestParts,false):[];
  const cost=parts=>parts.reduce((s,p)=>s+p.index.length/3,0);
  const room=(lean?45000:95000)-people.length*12-visitors*cost(shirts)-people.filter(p=>p.hat).length*400;
  const retain=!lean&&room>(people.length-visitors)*(cost(heads)+cost(full));
  const head=batch(heads),suit=batch(retain?full:suits),shirt=batch(shirts);
  shirt.mint=true;
  const primary=rig(adult,false),secondary=visitors?rig(guest,true):null;
  try{
    for(const person of people){
      const source=person.mint?secondary:primary;
      try{
        const matrices=source.pose(person);
        if(person.mint)append(shirt,person,matrices);
        else{append(head,person,matrices);append(suit,person,matrices)}
        if(person.hat)cap(person.mint?shirt:suit,person,matrices)
      }finally{source.restore()}
      if(pause)await pause()
    }
    for(const [data,label,paint] of [
      [head,'Seated portraits',''],[suit,'Tailored jackets',suitPaint],[shirt,'Woven knits',mintPaint]
    ]){
      if(!data.p.length)continue;
      const map=data.parts[0].mesh.material.map;
      const m=material(lighting,map,talk.uniforms,'Quay · '+label,paint);
      const mesh=new Mesh(geometry(data),m);
      mesh.name=m.name;group.add(mesh)
    }
    const shade=contacts(people);shade.name=shade.material.name;group.add(shade);
    return handle(group,talk,people.length)
  }catch(error){
    handle(group,talk,0).dispose();throw error
  }
}
