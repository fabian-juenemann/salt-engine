// Static +Z marine meshes. All dimensions below are measured in a frame
// where the longest nose-to-tail chord runs from z = -1 to z = +1.
// Only the station frames are sampled on the CPU. The mesh remains shared.
import {
  Box3,Euler,Matrix4,MeshDepthMaterial,MeshDistanceMaterial,Quaternion,
  Sphere,Vector3,Vector4
} from 'three';
import {clamp,lerp,smooth,TAU} from './math.js';

const {sin,cos,floor,max}=Math;
const stations=17,step=1/8;
const occupied=new WeakSet();
const idle=Object.freeze({});
const types={
  clownfish:{
    hz:1.88,bend:.53,base:.43,hinge:-.47,lag:2.79,blade:.38,look:.109,
    spine:[-.036,-.036,-.036,-.036,-.029,-.021,-.013,-.009,.0,.015,.022,.024,.021,.013,.002,-.013,-.038]
  },
  'great-white-shark':{
    hz:.44,bend:.577,base:.19,hinge:-.645,lag:2.71,blade:.36,look:.052,
    spine:[-.014,-.014,-.014,-.016,-.023,-.026,-.036,-.041,-.044,-.047,-.049,-.051,-.05,-.05,-.054,-.057,-.039]
  },
  dolphin:{
    hz:.94,bend:.623,base:.362,hinge:-.737,lag:2.61,blade:.325,look:.086,
    spine:[-.206,-.157,-.119,-.092,-.074,-.052,-.034,-.026,-.022,-.021,-.023,-.012,.003,.018,.032,.012,-.025]
  },
  'humpback-whale':{
    hz:.249,bend:.498,base:.34,hinge:-.846,lag:2.22,blade:.282,look:.052,
    spine:[.223,.13,.062,.025,.005,.002,.003,.009,.014,.024,.042,.063,.091,.126,.159,.18,.204]
  },
  'sea-turtle':{hz:.394}
};

// One asymmetric front-flipper stroke. Values are original pose keys in
// radians for elevation, sweep, feather and wrist flexion. A short power
// stroke is followed by folding, the longer recovery and a high catch.
const stroke=[
  [1.052,-.4,.119,.021], [.41,-.162,-.31,.158],
  [-.266,.098,-.272,.057],[-.348,.237,.048,-.093],
  [-.241,.295,.33,-.184],[.077,.106,.461,-.225],
  [.714,-.192,.448,-.164],[1.04,-.398,.337,-.079]
];
function key(cycle,axis){
  const k=cycle*8,f=floor(k),u=k-f;
  const a=stroke[(f-1)&7][axis],b=stroke[f&7][axis],c=stroke[(f+1)&7][axis],d=stroke[(f+2)&7][axis];
  return b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)))
}

// Expand sin(beat - lag) once per anatomical station. The phase offsets
// and the neutral spine belong to the species and are common to its school.
function anatomy(profile,whale,dolphin){
  const {base,hinge,lag,blade}=profile;
  return Array.from({length:stations},(_,i)=>{
    const z=i*step-1,along=clamp((base-z)/(base-hinge));
    const tail=smooth(0,1,(hinge-z)/(hinge+1));
    const wave=profile.bend*along*along*(1.4-.4*along);
    const travel=-lag*along,tip=-lag-1.09-.38*tail;
    // The dolphin and whale scans have opposite bends at the peduncle.
    const offset=(dolphin?.237:whale?-.411:0)*smooth(.406,.94,-z);
    // Run the turning curvature out before the eyes. The whole skull
    // then looks in one direction, including the unmodified eye UVs.
    const arc=z<.3125?z:z>=.625?.46875:z-(z-.3125)**2/.625;
    return {
      offset,arc,head:smooth(.122,whale?.5:.621,z),
      waveS:lerp(wave*cos(travel),blade*cos(tip),tail),
      waveC:lerp(wave*sin(travel),blade*sin(tip),tail),
      rollS:.027*along*cos(travel-.73),rollC:.027*along*sin(travel-.73)
    }
  })
}

function movement(species,phase,tempo){
  const profile=types[species],clown=species==='clownfish',turtle=species==='sea-turtle';
  const whale=species==='humpback-whale',dolphin=species==='dolphin',vertical=whale||dolphin;
  const segments=turtle?null:(profile.segments??=anatomy(profile,whale,dolphin));
  const flap=new Float32Array(turtle?28:clown||whale?24:16),drift=new Vector4();
  const bone=turtle?null:new Float32Array(4*stations),line=turtle?null:new Float32Array(4*stations);
  const frames=Array.from({length:turtle?1:stations},()=>new Quaternion());
  const positions=Array.from({length:turtle?0:stations},()=>new Vector3());
  const shell=frames[0],angles=new Euler(),rotation=new Quaternion(),bend=new Quaternion();
  const vector=new Vector3(),wingAxis=new Vector3(.56,-.44,-.311).normalize();
  const pose={time:0,beat:0,effort:0,amount:0};
  const u={swPose:{value:drift},swFins:{value:flap}};
  if(turtle)u.swHull={value:shell};
  else{u.swAxes={value:bone};u.swPath={value:line}}
  function orient(dst,pitch,yaw,roll){
    return dst.setFromEuler(angles.set(pitch,yaw,roll,'YXZ'))
  }
  function joint(i,pitch,yaw,roll){
    const a=pose.amount;
    orient(rotation,a*pitch,a*yaw,a*roll).toArray(flap,i*4)
  }
  function fore(i,cycle,drive,turn,dive,hover){
    const side=1-i*2;
    const power=(drive-.5*max(0,drive-.98))*(1-.16*max(0,turn*side));
    const elevation=power*key(cycle,0)+.084*hover+.132*side*turn-.131*dive;
    const sweep=power*key(cycle,1)+.129*turn*side+.047*hover;
    const feather=power*key(cycle,2)+.087*dive;
    const a=pose.amount;
    orient(rotation,0,sweep*a,elevation*a);
    bend.setFromAxisAngle(wingAxis,feather*a);
    rotation.multiply(bend).toArray(flap,i*4);
    joint(2+i,-.123*power*sin(TAU*cycle),power*(.079*cos(TAU*cycle+.24)-.117),power*key(cycle,3));
    // A hind foot steers and brakes around its hip while the other recovers.
    const scull=sin(TAU*cycle-.82+side*.37);
    joint(4+i,(.042+.111*power)*scull+.211*side*turn+.22*dive,
      -.153*turn*side+.094*hover,-.103*scull+.06*turn)
  }
  function trim(i,t,beat,power,turn,dive,hover){
    const side=1-2*i;
    const phase=beat+.223*side;
    if(clown){
      const oar=beat*.76+i*Math.PI+.22*hover;
      const sweep=(.295-.089*power)*sin(oar)+.121*turn*side;
      joint(i,.175*cos(oar)-.128*dive,sweep,.154*cos(oar+.26)+.081*hover);
      joint(2+i,.111*cos(phase)+.163*dive,.104*sin(phase),.142*sin(phase-.76)-.094*side*turn);
      // The soft dorsal and anal rays trail the body in opposite directions.
      joint(4+i,0,0,(.037+.044*power)*sin(beat*1.14+.52*i))
    }else if(vertical){
      const sweep=(whale?.116:.086)*cos(phase*.67+.22);
      const roll=(whale?.214:.134)*sin(.61*phase+.3)+.179*turn*side-.149*dive;
      joint(i,.14*hover+.116*dive,sweep+.105*turn*side,roll);
      joint(2+i,.049*power*cos(phase-3.1),0,.074*power*sin(phase-2.74));
      if(whale)joint(4+i,-.069*hover,.046*cos(phase),.098*sin(.61*phase-.81))
    }else{
      joint(i,.066*hover+.156*dive,.047*cos(phase*.57)+.051*turn*side,
        .15*turn*side-.13*dive+.069*sin(.57*phase));
      joint(2+i,.04*sin(t),0,.052*sin(phase-.36))
    }
  }

  // Transport the measured rest chord using the mean orientation of each
  // adjacent pair. This keeps length even at the reversals of the tail.
  function extend(i,j){
    // Adjacent quaternions stay in the same hemisphere. Their normalized
    // sum gives the exact spherical midpoint without an inverse cosine.
    const a=frames[j],b=frames[i];
    rotation.set(a.x+b.x,a.y+b.y,a.z+b.z,a.w+b.w).normalize();
    vector.set(0,profile.spine[i]-profile.spine[j],(i-j)*step).applyQuaternion(rotation);
    positions[i].copy(positions[j]).add(vector)
  }
  function sample(time,options){
    const {amount=1,rest=0,speed=1,turn=0,dive=0,gaze=0}=options;
    if(!Number.isFinite(time)||!Number.isFinite(amount)||!Number.isFinite(speed)||!Number.isFinite(rest)||
       !Number.isFinite(turn)||!Number.isFinite(dive)||!Number.isFinite(gaze))throw RangeError('Expected finite swim controls');
    const a=clamp(amount),yaw=clamp(turn,-1,1),pitch=clamp(dive,-1,1);
    const t=tempo===0||time===0?0:time*tempo,clock=TAU*t*profile.hz+phase;
    if(!Number.isFinite(2*clock))throw RangeError('Swim clock overflow');
    const beat=clock+.178*sin(.41*clock+.19)+.083*sin(.73*clock);
    const hover=sin(.47*beat+.431);
    const effort=(1-clamp(rest))*(.81*smooth(0,1,speed)+.19*clamp(speed,0,2));
    const glide=clown?.62:whale?.8:dolphin?.73:turtle?.32:.126;
    const coast=smooth(.41,.961,.72*cos(.283*beat+.79)+.28*sin(.183*beat-.24));
    const power=effort*(1-glide*coast);
    const look=clamp(gaze,-1,1)+.243*sin(.381*beat+.33)+.114*sin(.691*beat);
    const bank=-.282*yaw+.029*hover+.016*power*sin(beat-.331);
    const nose=.203*pitch+.021*sin(.311*beat-.15);
    const sway=.088*yaw+.022*sin(beat*.293);
    pose.time=time;pose.amount=a;pose.effort=power;pose.beat=beat;
    drift.set(a*((vertical||turtle?.007:.021)*power*sin(beat-.72)+.006*hover),
      a*(.011*hover+(turtle?.026:vertical?.022:.008)*power*cos(beat+.31)),
      a*(.008*power*sin(2*beat-.71)),a);

    if(turtle){
      orient(shell,a*(nose+.031*power*sin(beat+.31)),a*sway,a*bank);
      fore(0,beat/TAU+.008,power,yaw,pitch,hover);
      fore(1,beat/TAU-.008,power,yaw,pitch,hover);
      joint(6,.122*pitch+.059*hover,.283*look+.19*yaw,-.053*look);
      return
    }
    for(let i=0;i<2;i++)trim(i,t,beat,power,yaw,pitch,hover);
    const bob=(vertical?.049:.029)*power*sin(beat+.38);
    const s=power*sin(beat),c=power*cos(beat);
    for(let i=0;i<stations;i++){
      const {arc,head,offset,waveS,waveC,rollS,rollC}=segments[i];
      const wave=s*waveS+c*waveC+bob;
      const lift=nose+offset*(.42+.58*power)+(vertical?wave:0)+head*(.049*pitch+.013*hover);
      const steer=sway+(vertical?0:wave)+yaw*.322*arc+profile.look*head*look;
      orient(frames[i],a*lift,a*steer,a*(bank+s*rollS+c*rollC));
      frames[i].toArray(bone,4*i)
    }
    positions[8].set(0,profile.spine[8],0);
    for(let i=9;i<stations;i++)extend(i,i-1);
    for(let i=7;i>=0;i--)extend(i,i+1);
    for(let i=0;i<stations;i++){
      positions[i].toArray(line,i*4);line[4*i+3]=profile.spine[i]
    }
  }
  return {sample,pose,uniforms:u}
}

// Inverse-transpose of a rank-one deformation. If a centre rotates by
// angle theta(w), the derivative in its local frame is I + v grad(w)^T.
// Transport the tangent in the forward direction and covectors backwards.
const helpers=`
struct SwPoint{vec3 p;vec3 n;vec3 t;vec4 guide;};
uniform vec4 swPose;
vec3 swRotate(vec4 q,vec3 v){
  return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);
}
void swDerivative(inout SwPoint s,vec3 v,vec3 g){
  #ifndef SWIM_FAST
    vec3 slope=g/max(.16,1.+dot(v,g));
    s.n-=slope*dot(v,s.n);
    s.guide.xyz-=slope*dot(v,s.guide.xyz);
    s.t+=v*dot(g,s.t);
  #endif
}
void swTurn(inout SwPoint s,vec4 q){
  s.p=swRotate(q,s.p);
  s.n=swRotate(q,s.n);
  s.t=swRotate(q,s.t);
  s.guide.xyz=swRotate(q,s.guide.xyz);
}
void swReflect(inout SwPoint s,float signX){
  s.p.x*=signX;s.n.x*=signX;s.t.x*=signX;s.guide.x*=signX;
}
// A spanwise mask is measured on the folded asset, before the rotation.
// On the distal side of a shoulder the entire flipper follows one station.
void swArc(inout SwPoint s,vec4 rotation,vec3 hinge,vec3 axis,float lo,float hi,bool shoulder,vec3 span){
  float u=clamp((dot(s.p,axis)-lo)/(hi-lo),0.,1.);
  if(u<=0.)return;
  float weight=u*u*(3.-2.*u);
  vec3 gradient=axis*(6.*u*(1.-u)/(hi-lo));
  if(shoulder){
    s.guide.xyz=(1.-weight)*s.guide.xyz+gradient*(hinge.z-s.guide.w);
    s.guide.w=mix(s.guide.w,hinge.z,weight);
  }
  vec4 q=mix(vec4(0.,0.,0.,1.),rotation,weight);
  float scale=1./dot(q,q);
  q*=sqrt(scale);
  hinge+=span*(weight-1.);
  s.p-=hinge;
  vec3 velocity=cross(2.*scale*rotation.xyz,s.p);
  velocity+=swRotate(vec4(-q.xyz,q.w),span)-span;
  swDerivative(s,velocity,gradient);
  swTurn(s,q);
  s.p+=hinge;
}
void swJoint(inout SwPoint s,vec4 rotation,vec3 hinge,vec3 axis,float lo,float hi,bool shoulder){
  swArc(s,rotation,hinge,axis,lo,hi,shoulder,vec3(0.));
}
`;

const neck=`
uniform vec4 swFins[7],swHull;
void swMove(inout SwPoint s){
  int i=s.p.x<0.?1:0;
  float side=i==0?1.:-1.;
  swReflect(s,side);
  if(s.p.z>0.&&s.p.x>.155&&dot(s.p,vec3(1.,-.18,.75))>.5){
    // The oblique plane cuts through the gap under the shell. Let the
    // shoulder pivot travel along the upper arm to spread the bend.
    swJoint(s,swFins[2+i],vec3(.553,-.214,.302),vec3(1.,0.,0.),.536,.724,false);
    swArc(s,swFins[i],vec3(.362,-.053,.345),vec3(1.,-.35,0.),.311,.576,false,vec3(.091,-.049,0.));
  }else if(s.p.z<-.5&&s.p.x>.09){
    swJoint(s,swFins[4+i],vec3(.197,.153,-.665),vec3(.65,-.29,-1.),.72,.915,false);
  }
  swReflect(s,side);
  if(s.p.z>.41&&abs(s.p.x)<.155)
    swJoint(s,swFins[6],vec3(0.,.109,.427),vec3(0.,0.,1.),.455,.683,false);
  swTurn(s,swHull);
}
`;

const fins={
  clownfish:`
  if(s.p.x>.267)
    swJoint(s,swFins[i],vec3(.311,-.096,.549),vec3(1.,0.,0.),.267,.404,true);
  else if(s.p.x>.065&&s.p.y<-.31&&s.p.z>.31)
    swJoint(s,swFins[i+2],vec3(.146,-.375,.454),vec3(.175,-1.,0.),.363,.524,true);
  `,
  'great-white-shark':`
  if(s.p.z>.123)
    swJoint(s,swFins[i],vec3(.193,-.16,.378),vec3(1.,-.16,0.),.231,.334,true);
  else if(s.p.z<-.057&&s.p.y<-.12)
    swJoint(s,swFins[i+2],vec3(.098,-.127,-.144),vec3(1.,-.56,0.),.213,.278,true);
  `,
  dolphin:`
  if(s.p.z>.185)
    swJoint(s,swFins[i],vec3(.177,-.172,.488),vec3(1.,-.54,0.),.247,.371,true);
  else if(s.p.z<-.667)
    swJoint(s,swFins[i+2],vec3(.048,-.149,-.819),vec3(1.,0.,0.),.046,.179,true);
  `,
  'humpback-whale':`
  if(s.p.z>0.){
    swJoint(s,swFins[i+4],vec3(.381,-.082,.29),vec3(1.,0.,0.),.342,.488,false);
    swJoint(s,swFins[i],vec3(.224,.004,.326),vec3(1.,-.06,0.),.196,.331,true);
  }else if(s.p.z<-.824)
    swJoint(s,swFins[i+2],vec3(.047,.154,-.895),vec3(1.,0.,0.),.043,.193,true);
  `
};
const rays=`
  if(s.p.z>-.434&&s.p.y>.205)
    swJoint(s,swFins[4],vec3(0.,.292,0.),vec3(0.,1.,-.26),.334,.458,false);
  if(s.p.z>-.434&&s.p.z<.216&&s.p.y<-.139)
    swJoint(s,swFins[5],vec3(0.,-.223,0.),vec3(0.,-1.,-.25),.336,.44,false);
`;

function spine(species){
  return `
uniform vec4 swFins[${species==='clownfish'||species==='humpback-whale'?6:4}],swAxes[17],swPath[17];
#ifndef SWIM_FAST
vec4 swCurve(vec4 prev,vec4 a,vec4 b,vec4 next,float t,vec2 slopes,out vec4 derivative){
  vec4 start=(b-prev)*slopes.x;
  vec4 end=(next-a)*slopes.y;
  vec4 p=3.*(b-a)-2.*start-end;
  vec4 q=start+end-2.*(b-a);
  derivative=(start+t*(2.*p+3.*t*q))*8.;
  return a+t*(start+t*(p+t*q));
}
#endif
void swMove(inout SwPoint s){
  int i=s.p.x<0.?1:0;
  float side=i==0?1.:-1.;
  swReflect(s,side);
  `+fins[species]+`
  swReflect(s,side);
  `+(species==='clownfish'?rays:'')+`
  float z=clamp(s.guide.w,-1.,1.);
  float coordinate=(z+1.)*8.;
  int j=min(int(coordinate),15);
  float t=coordinate-float(j);
  #ifdef SWIM_FAST
    vec4 q=mix(swAxes[j],swAxes[j+1],t);
    vec4 c=mix(swPath[j],swPath[j+1],t);
  #else
    int j0=max(0,j-1),j3=min(16,j+2);
    vec2 ends=vec2(j==0?1.:.5,j==15?1.:.5);
    vec4 dq,dc;
    vec4 q=swCurve(swAxes[j0],swAxes[j],swAxes[j+1],swAxes[j3],t,ends,dq);
    vec4 c=swCurve(swPath[j0],swPath[j],swPath[j+1],swPath[j3],t,ends,dc);
  #endif
  float inv=1./dot(q,q);
  vec4 unitQ=q*sqrt(inv);
  s.p-=vec3(0.,c.w,z);
  #ifndef SWIM_FAST
    vec3 spin=2.*inv*(q.w*dq.xyz-dq.w*q.xyz-cross(q.xyz,dq.xyz));
    vec3 slope=swRotate(vec4(-unitQ.xyz,unitQ.w),dc.xyz)-vec3(0.,dc.w,1.);
    swDerivative(s,cross(spin,s.p)+slope,s.guide.xyz);
  #endif
  swTurn(s,unitQ);
  s.p+=c.xyz;
}
`
}

// One material-local injection for colour, depth and point-light distance.
// Keep Three's tangent handedness, UVs, draw groups and material chunks.
function vertexCode(species,lean,direct){
  return (lean?'#define SWIM_FAST 1\n':'')+(direct?'#define SWIM_DIRECT 1\n':'')+
    helpers+(species==='sea-turtle'?neck:spine(species))+`
#ifndef SWIM_DIRECT
uniform mat4 swToRig,swToMesh;
#endif
void swPoseVertex(inout vec3 p,inout vec3 n,inout vec3 tangentVector){
  if(swPose.w<=0.)return;
  #ifndef SWIM_DIRECT
    p=(swToRig*vec4(p,1.)).xyz;
    n=transpose(mat3(swToMesh))*n;
    tangentVector=mat3(swToRig)*tangentVector;
  #endif
  SwPoint v=SwPoint(p,n,tangentVector,vec4(0.,0.,1.,p.z));
  swMove(v);
  p=v.p+swPose.xyz;n=v.n;tangentVector=v.t;
  #ifndef SWIM_DIRECT
    p=(swToMesh*vec4(p,1.)).xyz;
    n=transpose(mat3(swToRig))*n;
    tangentVector=mat3(swToMesh)*tangentVector;
  #endif
}
`
}
const start=`
  vec3 swPosition=position,swNormal=normal;
  #ifdef USE_TANGENT
    vec3 swTangent=tangent.xyz;
  #else
    vec3 swTangent=vec3(0.);
  #endif
  swPoseVertex(swPosition,swNormal,swTangent);
`;
const normals=`
  objectNormal=swNormal;
  #ifdef USE_TANGENT
    objectTangent=swTangent;
  #endif
`;

const main=/\bvoid\s+main\s*\(\s*(?:void)?\s*\)\s*\{/;
const begin='#include <begin_vertex>';
const normal='#include <beginnormal_vertex>';
function install(material,prior,code,uniforms,key){
  const before=prior.onBeforeCompile;
  const prefix=prior.customProgramCacheKey();
  material.customProgramCacheKey=()=>prefix+key;
  material.onBeforeCompile=function(shader,renderer){
    before.call(this,shader,renderer);
    const v=shader.vertexShader;
    if(!main.test(v)||!v.includes(begin))throw Error('Swimming requires Three mesh vertex chunks');
    shader.vertexShader=v.replace(main,code+'\n$&\n'+start)
      .replace(normal,normal+normals).replace(begin,begin+'\n  transformed=swPosition;');
    Object.assign(shader.uniforms,uniforms)
  };
  return material
}

// Work in the actor's rest space. In particular neither a scaled parent
// nor a later camera-facing turn is folded into the internal body axes.
function inspect(root){
  const bounds=new Box3(),box=new Box3(),local=new Matrix4(),parts=[];
  root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    if(occupied.has(mesh))throw Error('Swimmer already bound');
    if(mesh.isSkinnedMesh||mesh.isInstancedMesh||mesh.isBatchedMesh||mesh.morphTargetInfluences?.length)
      throw TypeError('Swimming requires static meshes without skin or morph targets');
    const g=mesh.geometry,list=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    const {position,normal}=g.attributes;
    if(!position?.count||position.itemSize!==3||normal?.itemSize!==3||normal.count!==position.count||!list.length||
       list.some(m=>!m?.isMaterial||m.isShaderMaterial||m.isNodeMaterial))
      throw TypeError('Swimming requires positions, normals and built-in Three materials');
    if(mesh.customDepthMaterial?.isShaderMaterial||mesh.customDistanceMaterial?.isShaderMaterial)
      throw TypeError('Swimming requires built-in shadow materials');
    const matrix=new Matrix4();
    for(let n=mesh;n!==root;n=n.parent){
      if(n.matrixAutoUpdate)local.compose(n.position,n.quaternion,n.scale);
      else local.copy(n.matrix);
      matrix.premultiply(local)
    }
    if(!matrix.determinant())throw RangeError('Degenerate swimmer transform');
    // GLTFLoader supplies this from accessor metadata, including quantization.
    if(!g.boundingBox)g.computeBoundingBox();
    if(g.boundingBox.isEmpty())throw RangeError('Empty swimmer geometry');
    bounds.union(box.copy(g.boundingBox).applyMatrix4(matrix));
    parts.push({mesh,matrix})
  });
  const center=bounds.getCenter(new Vector3()),unit=2/(bounds.max.z-bounds.min.z);
  if(!parts.length||unit<=0||!Number.isFinite(unit)||!center.toArray().every(Number.isFinite))
    throw RangeError('Expected a non-empty swimmer facing +Z');
  const rig=new Matrix4().makeScale(unit,unit,unit)
    .multiply(new Matrix4().makeTranslation(-center.x,-center.y,-center.z));
  for(const part of parts)part.matrix.premultiply(rig);
  return parts
}

// Bound the stretch of the inverse rest matrix, including possible shears.
function radius(m){
  const e=m.elements.map(Math.abs);
  const a=max(e[0]+e[4]+e[8],e[1]+e[5]+e[9],e[2]+e[6]+e[10]);
  const b=max(e[0]+e[1]+e[2],e[4]+e[5]+e[6],e[8]+e[9]+e[10]);
  return 1.48*Math.sqrt(a*b)
}

function restore({mesh,bound,saved}){
  if(!bound||!saved)return;
  for(const field of Object.keys(bound)){
    if(mesh[field]!==bound[field])continue;
    if(Object.hasOwn(saved,field))mesh[field]=saved[field];
    else delete mesh[field]
  }
  occupied.delete(mesh)
}

/** Bind one static actor. Sample absolute seconds before drawing the scene. */
export function bindSwimmer(root,{species,phase=0,tempo=1,lean=false}={}){
  if(!root?.isObject3D||typeof species!=='string'||!Object.hasOwn(types,species))
    throw TypeError('Expected a Three actor and a supported marine species');
  if(typeof lean!=='boolean')throw TypeError('Expected a boolean lean option');
  if(!Number.isFinite(phase)||!Number.isFinite(tempo)||tempo<0)
    throw RangeError('Expected a finite swim phase and non-negative tempo');
  const parts=inspect(root),motion=movement(species,phase,tempo);
  motion.sample(0,idle);
  const owned=new Set(),identity=new Matrix4().elements;
  let closed=false;
  try{
    for(const part of parts){
      const {mesh,matrix}=part,back=matrix.clone().invert();
      const direct=matrix.elements.every((x,i)=>Math.abs(x-identity[i])<1e-6);
      const uniforms=direct?motion.uniforms:{...motion.uniforms,swToRig:{value:matrix},swToMesh:{value:back}};
      const code=vertexCode(species,lean,direct),key='|swim:1:'+species+':'+Number(lean)+':'+Number(direct);
      const copies=new Map();
      function copy(source){
        if(copies.has(source))return copies.get(source);
        const m=source.clone();
        owned.add(m);
        m.onBeforeRender=source.onBeforeRender;
        copies.set(source,install(m,source,code,uniforms,key));
        return m
      }
      function shadow(source,fallback){
        if(source)return copy(source);
        const m=fallback();
        owned.add(m);
        return install(m,m,code,uniforms,key)
      }
      part.bound={
        material:Array.isArray(mesh.material)?mesh.material.map(copy):copy(mesh.material),
        customDepthMaterial:shadow(mesh.customDepthMaterial,()=>new MeshDepthMaterial()),
        customDistanceMaterial:shadow(mesh.customDistanceMaterial,()=>new MeshDistanceMaterial()),
        boundingSphere:new Sphere(new Vector3().applyMatrix4(back),radius(back))
      };
      part.saved={};
      for(const field of Object.keys(part.bound))if(Object.hasOwn(mesh,field))part.saved[field]=mesh[field]
    }
    for(const {mesh,bound} of parts){
      occupied.add(mesh);
      Object.assign(mesh,bound)
    }
  }catch(error){
    for(const part of parts)restore(part);
    for(const m of owned)m.dispose();
    throw error
  }
  const controller={
    sample(time,controls=idle){
      if(closed)throw Error('Swimmer disposed');
      motion.sample(time,controls);
      return controller
    },
    report(){
      return {species,lean,meshes:parts.length,materials:owned.size,closed,
        stations:species==='sea-turtle'?0:stations,...motion.pose}
    },
    dispose(){
      if(closed)return;
      closed=true;
      for(const part of parts)restore(part);
      for(const m of owned)m.dispose();
      owned.clear();
      parts.length=0
    }
  };
  return controller
}
