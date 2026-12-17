// The waterfront privately parses the local MIT Rocketbox and CC0 Mint lab GLBs.
// At startup bake a walk into shared half-float vertex textures. No per-walker
// skeleton, animation mixer, skin upload, texture copy or frame loop is needed.
import {
  BufferAttribute,Cache,Color,DoubleSide,Float32BufferAttribute,Group,InstancedBufferGeometry,
  Matrix4,Mesh,Quaternion,ShaderMaterial,Vector3
} from 'three';
import {loadModel,solveTwoBone} from '../engine/models.js';
import {simplifySkin,createPoseAtlas,poseAtlasGLSL,poseMesh} from '../engine/crowd-pose.js';
import {
  CrowdView,crowdBudget,crowdMaskGLSL,crowdTransformGLSL,instanceColumns,flushInstances as upload,
  putRaw4 as put,copyRaw4 as move4
} from '../engine/crowd-stream.js';
import {buildDiners} from './quay-diners.js';
import {expressions,faceHeader,expressionNames} from './quay-person-face.js';
import {configureRigBake,resizeRigMap,rigBakePause,takeRigMaps} from '../engine/rig-tools.js';
import {Gait} from '../engine/gait.js';
import {LaneSweep,laneFootGLSL} from '../engine/crowd-motion.js';
import {advance,bakePhase,dialogue,footFrame,packMotion,passing,phaseGLSL,posePhase,promenade,pulse,stride} from './quay-person-motion.js';
import {TAU,lerp,random,smooth} from '../engine/math.js';

// The coat palette has one decimal place. Store tenths as bytes and
// decode its original linear factors with 255 / 10 in the vertex shader.
const coats=[
  [24,38,66],[72,21,13],[16,47,39],[63,44,26],[16,15,16],
  [51,56,67],[34,22,35],[19,21,26],[98,73,47],[35,42,28]
];
const silk=[0x243345,0x293d35,0x742f2a,0x36333d,0x1d2126,0x8e7040]
  .map(rgb=>new Color(rgb).toArray().map(c=>Math.round(c*255)));
function trim(loader){configureRigBake(loader,{morphs:expressionNames})}

function reduce(mesh,target,M,guest=false){
  const p=mesh.geometry.attributes.position;
  const seams=new Uint8Array(p.count);
  if(mesh.name==='Wardrobe'){
    // Keep the folded lining, hem and cuff edges of this particular jacket.
    // Heel, ball and toe support points from the source walk stay locked
    // in both detail levels so mesh reduction cannot raise a planted shoe.
    for(let i=0;i<p.count;i++){
      const y=p.getY(i),z=p.getZ(i),x=Math.abs(p.getX(i));
      const sole=y<.009&&(z<-.071||z>.2||z>.068&&(x>.198||x<.103||z>.112&&z<.118));
      if(sole||y>.775&&y<.946&&Math.abs(z)>.067||y>.84&&y<.97&&x>.28)seams[i]=1
    }
  }
  if(guest){
    // Retain the rigid boot's support hull, including the short toe roll.
    // These few points prevent both simplification passes lifting the sole.
    for(const side of [-1,1])for(const tilt of [-.22,-.11,-.03,0,.03,.15,.37,.77,1.12]){
      let h=Infinity,id=-1;
      for(let i=0;i<p.count;i++){
        const x=p.getX(i)*side,y=p.getY(i);
        if(y>.06||x<0)continue;
        const d=y-tilt*(p.getZ(i)+.08*x);
        if(d<h){h=d;id=i}
      }
      if(id>=0)seams[id]=1
    }
    // Preserve the contour of the face and the original coloured features.
    for(let i=0;i<p.count;i++){
      const y=p.getY(i);
      if(y>1.63&&y<1.838&&p.getZ(i)>.02&&Math.abs(p.getX(i))<.095)seams[i]=1;
    }
  }
  if(!guest&&mesh.name==='Body'){
    const blink=mesh.geometry.morphAttributes.position?.[mesh.morphTargetDictionary?.Blink];
    if(blink)for(let i=0;i<p.count;i++)if(Math.abs(blink.getY(i))>.0086)seams[i]=1
  }
  const w=mesh.name==='Wardrobe'?.027:guest?.022:.005;
  const u=guest?.091:.058;
  const farLocks=seams.slice();
  if(guest||mesh.name==='Wardrobe'){
    for(let i=0;i<seams.length;i++)if(p.getY(i)>.06)farLocks[i]=0
  }else farLocks.fill(0);
  return simplifySkin(mesh,target,M,{normalWeight:w,uvWeight:u,locks:seams,farLocks,
    permissive:!guest&&mesh.name!=='Wardrobe',farRatio:.356})
}

function buildAtlas(parts,steps,arm=false,mint=false){
  const count=parts.reduce((sum,p)=>sum+p.vertices.length,0);
  if(!count||count>4096)throw Error('Unexpected crowd vertex budget');
  const leg=new Float64Array(count),cloth=new Float32Array(count);
  // Only vertices weighted to the right arm need the rain pose. Give each
  // one an extra column. All other vertices share the original walk.
  const reach=arm?new Uint8Array(count):null,swing=new Float32Array(count);
  let offset=0;
  for(const part of parts){
    const {mesh,vertices}=part,a=mesh.geometry.attributes;
    const moved=mesh.skeleton.bones.map(b=>{
      while(b&&b.name!=='RightArm'&&b.name!=='LeftArm')b=b.parent;
      return b?b.name==='LeftArm'?1:-1:0
    });
    for(const i of vertices){
      const x=a.position.getX(i),y=a.position.getY(i);
      const u=a.uv.getX(i),v=a.uv.getY(i);
      leg[offset]=Math.sign(x)*smooth(.795,.207,y);
      if(mesh.name==='Wardrobe'&&y>.21){
        const jacket=y>1.085||y>.64&&(v>.436||u>.306&&u<.694);
        cloth[offset]=jacket?1:.24
      }
      for(let k=0;k<4;k++){
        swing[offset]+=a.skinWeight.getComponent(i,k)*moved[a.skinIndex.getComponent(i,k)]
      }
      if(arm&&swing[offset]<0)reach[offset]=1;
      offset++
    }
  }
  const atlas=createPoseAtlas(parts,steps,{
    positionW:leg,normalW:swing,variantMask:reach,variantAttribute:'reach'
  });
  const g=atlas.geometry;
  g.setAttribute('cloth',new BufferAttribute(cloth,1));
  if(parts[0].mesh.name==='Body')expressions(g,parts[0],mint);
  return atlas
}


// The same anatomical solver handles the two rigs independently, including
// the rigid boot on Mint. Keep only the meshes, colour and tiny socket track.
async function secondFigure(target,steps,M,signal){
  const body=target.root.getObjectByName('Body');
  const parts=[reduce(body,3000,M,true)],atlas=buildAtlas(parts,steps,false,true);
  const shirt=body.material.map;
  try{
    if(shirt?.image?.width===1024)await resizeRigMap(shirt,512,signal)
  }catch(error){atlas.dispose();throw error}
  return {atlas,shirt,parts}
}

// Uniform socket record for both rigs. Crown, pressure centres + sole lift,
// open and closed hand grips, then the two rolling support stations.
const vectors=19;
async function bindPose(actor,atlases,steps,guest,pause){
  const object=name=>actor.root.getObjectByName(name);
  const gait=new Gait(actor.root);
  const hand=object('RightHand'),arm=object('RightArm'),elbow=object('RightForeArm');
  const head=object('Head'),skeleton=object('Body').skeleton;
  const left=object('LeftHand');
  const gripBasis=new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(
    new Vector3(0,0,1),new Vector3(1,0,0),new Vector3(0,1,0)));
  const digits=guest?[]:skeleton.bones.filter(b=>/^RightHand(Index|Middle|Ring|Pinky)[12]$/.test(b.name));
  const resting=digits.map(b=>b.quaternion.clone());
  const target=new Vector3(),pole=new Vector3(-.84,-1,-.38),p=new Vector3();
  const crown=head.worldToLocal(guest?new Vector3(0,1.828,.018):new Vector3(0,1.738,.022));
  const samples=new Float32Array(vectors*(steps+1));
  const pressure=new Float64Array(8);
  function support(slot,x,y,z,X,Y,Z){
    if(y>=.113)return;
    const k=x>0?0:4,w=1/(.012+Math.max(0,Y))**2;
    pressure[k]+=w*X;pressure[k+1]+=w*Z;
    pressure[k+2]=Math.min(pressure[k+2],Y);pressure[k+3]+=w
  }
  for(let i=0;i<steps;i++){
    if(i%3===0)await pause();
    const j=i*vectors;
    // The street sound track marks heel strikes at phases 1/3 and 5/6.
    gait.sample({phase:bakePhase(i/steps),stride});
    // Mint has one rigid joint per palm. Let the wrist trail each arm
    // and turn the palm slightly inward as the forearm swings forward.
    if(guest){
      const swing=Math.sin(TAU*(gait.phase-.11));
      left.rotateY(-.166-.086*swing).rotateX(.052*swing);
      hand.rotateY(.166-.086*swing).rotateX(-.052*swing)
    }
    actor.root.updateMatrixWorld(true);
    p.copy(crown).applyMatrix4(head.matrixWorld).toArray(samples,j);
    pressure.fill(0);pressure[2]=pressure[6]=Infinity;
    for(let raised=0;raised<=(guest?0:1);raised++){
      if(raised){
        const wave=TAU*(gait.phase-.082);
        target.set(-.316+.013*Math.sin(wave),1.319+.011*Math.cos(2*wave+.2),.147+.014*Math.sin(wave-.8));
        solveTwoBone(arm,elbow,hand,target,pole);
        elbow.getWorldQuaternion(hand.quaternion).invert().multiply(gripBasis)
      }
      if(!guest){
        digits.forEach((b,k)=>{
          b.quaternion.copy(resting[k]);
          b.rotateZ(b.name.endsWith('1')?(raised?.85:.70):(raised?1.04:.94))
        });
        actor.root.updateMatrixWorld(true);
        p.set(.073,.029,-.004).applyMatrix4(hand.matrixWorld).toArray(samples,j+9+3*raised)
      }
      skeleton.update();
      for(const atlas of atlases)atlas.encode(i,!!raised,raised?undefined:support);
      digits.forEach((b,k)=>b.quaternion.copy(resting[k]))
    }
    for(let k=0;k<2;k++){
      const n=k*4,w=pressure[n+3];
      if(!(w>0))throw Error('Missing shoe support');
      samples[j+3+3*k]=pressure[n]/w;samples[j+4+3*k]=pressure[n+1]/w;
      samples[j+5+3*k]=Math.max(0,pressure[n+2]);
      samples[j+15+k]=gait.legs[k].ground.z;
      samples[j+17+k]=gait.legs[k].ground.x
    }
  }
  samples.copyWithin(vectors*steps,0,vectors);
  for(const a of atlases)a.finish();
  return samples
}

// A single transform and phase stream drives bodies, fabric, props and contacts.
// The primary draws share their instanced attributes.
const crowdHeader=crowdTransformGLSL+`
  attribute vec4 crowdCoat,crowdMove,crowdFace;
  attribute vec4 crowdLeft,crowdRight;
  ${laneFootGLSL}
  vec2 footDelta(vec2 p,vec4 arc){return footDelta(p,arc,crowdScale.wz);}
  // Style varies the arm arc around the shoulder. The umbrella socket uses
  // the same transform as the right hand and eases to a steady rain grip.
  vec3 armArc(vec3 p,float weight){
    float angle=(p.z-.03)*(.5-crowdFace.w)*.55*weight;
    p.yz+=angle*vec2(.03-p.z,p.y-1.42);
    return p;
  }
  vec3 shoulder(vec3 p){
    vec2 lean=crowdMove.xy*smoothstep(.72,1.04,p.y);
    p.xz+=lean*(p.y-.84);
    p.y-=dot(p.xz,lean);
    return p;
  }
  vec2 nod(vec2 p){return p+crowdMove.z*vec2(-p.y,p.x);}
`;
// The same nearest lamps as the pavement. An interval touches at most two
// pools of light, so crossing a lamp post never swaps a visible contributor.
function quayLights(lighting){
  const lamps={value:0},crossing={value:new Color()};
  const header=`
    uniform float quayLamps;
    uniform vec3 quayCrossing;
    vec3 quayBulb(vec3 delta,vec3 lux,vec3 N,vec3 V,vec3 base,float rough){
      float d2=dot(delta,delta);
      if(d2>=310.)return vec3(0.);
      vec3 L=delta*inversesqrt(max(1.,d2));
      float diffuse=.20+.8*max(dot(N,L),0.);
      float shine=pow(max(0.,dot(N,normalize(L+V))),mix(48.,9.,rough));
      return (base*diffuse+shine*(.023+.019*saltWet))*lux*(1.-smoothstep(154.,310.,d2))/(5.+d2);
    }
  `;
  const addLight=`
    if(quayLamps>.001){
      float side=sign(P.z);
      float x0=24.*floor((P.x-12.)/24.)+12.;
      vec3 lamp=vec3(x0,5.6,side*5.32)-P;
      vec3 warm=vec3(28.,17.,9.);
      vec3 fill=base*vec3(.134,.168,.226)+vec3(.013,.019,.027)*pow5(1.-nv);
      fill+=quayBulb(lamp,warm,N,V,base,rough);
      fill+=quayBulb(lamp+vec3(24.,0.,0.),warm,N,V,base,rough);
      fill+=quayBulb(vec3(-3.*side,2.95,6.95*side)-P,quayCrossing*4.8,N,V,base,rough);
      color+=quayLamps*fill*ao;
    }
  `;
  return {
    uniforms:lighting.uniforms,lamps,
    update(evening,signal){
      lamps.value=evening;
      crossing.value.setHex(signal==='green'?0x48f8b8:signal==='amber'?0xffb84a:0xff4326)
    },
    surface(o){
      return lighting.surface({...o,uniforms:{...o.uniforms,quayLamps:lamps,quayCrossing:crossing},
        fragmentHeader:(o.fragmentHeader||'')+header,shade:(o.shade||'')+addLight})
    }
  }
}

function walking(light,map,albedo,steps,cloth,single=false){
  const arm=cloth&&!single;
  return light.surface({
    name:cloth?'Wool and linen':'Shared head',map:albedo,
    uniforms:{walkAtlas:{value:map}},
    wet:false,soft:false,roughness:cloth?.79:.61,reflection:.24,
    vertexHeader:crowdHeader+`
      uniform highp sampler2D walkAtlas;
      attribute float cloth;
      attribute vec4 crowdLift,crowdCap;
      ${arm?'':faceHeader}
      varying vec4 tailoring;
      varying float lodBlend;
      ${single?'varying vec3 crowdRest;varying vec2 crowdHeading;':''}
      ${arm?'attribute float reach;':''}
      ${phaseGLSL}
      ${poseAtlasGLSL(map,steps)}
    `,
    deform:`
      float phase=posePhase(crowdRoot.w);
      vec2 texel=poseTexel(float(gl_VertexID),phase);
      vec4 samplePose=textureLod(walkAtlas,texel,0.);
      pos=samplePose.xyz;
      lodBlend=crowdMove.w;
      vec4 frameNormal=textureLod(walkAtlas,texel+normalRow,0.);
      nor=frameNormal.xyz;
      ${arm?`
      if(reach>0.&&crowdCoat.a>0.){
        vec2 wetTexel=poseTexel(reach,phase);
        pos=mix(pos,textureLod(walkAtlas,wetTexel,0.).xyz,crowdCoat.a);
        nor=mix(nor,textureLod(walkAtlas,wetTexel+normalRow,0.).xyz,crowdCoat.a);
      }`:''}
      ${cloth?`
      float amount=frameNormal.w<0.?-frameNormal.w*(1.-crowdCoat.a):frameNormal.w;
      if(amount>0.)pos=armArc(pos,amount);
      `:''}
      if(samplePose.w!=0.){
        vec4 arc=samplePose.w>0.?crowdLeft:crowdRight;
        pos.xz+=abs(samplePose.w)*footDelta(pos.xz,arc);
        vec2 n=nor.xz/crowdScale.wz;
        nor.xz+=abs(samplePose.w)*(footRotationDelta(arc)*n)*crowdScale.wz;
      }
      ${arm?`
      // Broader or shorter coats on the same shoulders. Preserve the cuffs
      // and the line of the walking trousers below the jacket.
      float panel=step(.9,cloth)*(1.-smoothstep(.19,.28,abs(position.x)));
      float border=panel*(1.-smoothstep(.89,1.18,position.y));
      pos.xz+=position.xz*border*.15*(crowdFace.w-.32);
      pos.y-=border*.052*(crowdFace.w-.4);
      `:`
      if(position.y>1.53){
        float mouth=${single?'crowdFace.z':'position.y<1.674?crowdFace.z:crowdFace.x'};
        pos+=.02*(mouth*expression+crowdFace.y*cheek);
        float jaw=smoothstep(${single?'1.592,1.64':'1.54,1.583'},position.y)*
          (1.-smoothstep(${single?'1.671,1.803':'1.594,1.69'},position.y));
        pos.x+=jaw*position.x*(crowdFace.w-.5)*.167;
      }
      `}
      // Turn the head around the current crown, with a soft transition
      // through the neck. Use rest height to keep the shoulders stable.
      float neck=smoothstep(${single?'1.535,1.682':'1.496,1.574'},position.y);
      if(neck>0.){
        mat2 gaze=mat2(crowdLift.w,-crowdLift.z,crowdLift.z,crowdLift.w);
        vec3 delta=pos-crowdCap.xyz;
        delta.yz=nod(delta.yz);
        delta.xz=gaze*delta.xz;
        pos=mix(pos,crowdCap.xyz+delta,neck);
        nor.yz=mix(nor.yz,nod(nor.yz),neck);
        nor.xz=mix(nor.xz,gaze*nor.xz,neck);
      }
      vec2 lean=crowdMove.xy*smoothstep(.72,1.04,pos.y);
      nor.xz+=lean*nor.y;nor.y-=dot(lean,nor.xz);
      pos=crowdPoint(shoulder(pos));nor=crowdNormal(nor);
      tailoring=vec4(crowdCoat.rgb*25.5,${arm?'cloth':'crowdFace.x'});
      ${single?'crowdRest=position;crowdHeading=crowdScale.xy;':''}
    `,
    fragmentHeader:crowdMaskGLSL+'varying float lodBlend; varying vec4 tailoring;'+(single?'varying vec3 crowdRest;varying vec2 crowdHeading;':''),
    paint:`
      if(crowdDiscard(lodBlend))discard;`+(single?`
      // Mint has hundreds of tiny UV islands. Reconstruct wool and
      // trousers in rest space, keeping the original face and hand colour.
      float x=abs(crowdRest.x),y=crowdRest.y;
      float sleeve=smoothstep(.216,.255,x)*smoothstep(.713,.754,y);
      float hand=sleeve*(1.-smoothstep(.946,.958,y));
      float seam=1.573+.049*smoothstep(.056,.118,x);
      float neck=smoothstep(seam-.004,seam+.002,y);
      float skin=max(hand,neck);
      // The pullover crosses several UV seams at the shoulder. Soften the
      // interpolated normal with an elliptical torso in rig space. Leave
      // sleeve folds and the colour texture untouched.
      float torso=smoothstep(1.09,1.29,y)*(1.-smoothstep(1.49,1.599,y))*
        (1.-smoothstep(.17,.254,x));
      vec3 wrap=vec3(crowdRest.x,.012+.64*max(0.,y-1.46),(crowdRest.z+.029)*2.1);
      wrap.xz=mat2(crowdHeading.y,-crowdHeading.x,crowdHeading.x,crowdHeading.y)*wrap.xz;
      N=normalize(mix(N,normalize(wrap),.64*torso));
      // Mint has no occlusion map. Attenuate the unoccluded sky at the
      // hands, chin and cheeks while preserving the original skin hue.
      ao*=1.-skin*(.24+.17*(1.-smoothstep(-.25,.54,N.y)));
      float y0=.96+.011*cos(14.*x)-.014*sleeve;
      float top=smoothstep(y0-.004,y0+.004,y);
      float rim=1.-smoothstep(.012,.036,abs(y-y0));
      float collar=1.-smoothstep(.006,.021,abs(y-seam));
      float woven=1.-smoothstep(.002,.012,fwidth(crowdRest.y));
      float rib=.025*sin(y*670.)*woven;
      vec3 jersey=(vec3(.044,.040,.035)+.019*tailoring.rgb)*(1.-.27*rim-.31*collar+rib);
      float breton=step(4.5,tailoring.r)*smoothstep(1.10,1.103,y)*(1.-smoothstep(1.38,1.383,y));
      jersey+=vec3(.103,.087,.067)*breton*smoothstep(.21,.56,cos(152.*y))*smoothstep(.0,.3,woven);
      vec3 jeans=vec3(.016,.022,.032)+.002*tailoring.rgb;
      jeans=mix(vec3(.013,.010,.008),jeans,smoothstep(.095,.106,y));
      if(y>1.55&&y<1.628)base=mix(.78*jersey,base,1.-smoothstep(.53,.80,base.b));
      base=mix(mix(jeans,jersey,top)*(1.-.19*saltWet),base,skin);
      // Mint has a recessed painted eye socket and no separate eyeballs.
      // Resolve an almond-shaped eye and pupil only at close range. At
      // distance the footprint of one fragment suppresses the small glint.
      vec2 eye=vec2(x-.032,y-1.765);
      float aa=max(.00065,.64*length(fwidth(crowdRest.xy)));
      if(crowdRest.z>.078&&abs(eye.x)<.023&&abs(eye.y)<.015&&aa<.01){
        float lid=.0051-.0051*pow(abs(eye.x)/.014,2.);
        float d=abs(eye.y-.103*eye.x)-lid;
        float iris=length(eye);
        float glint=length(eye-vec2(.0016*sign(crowdRest.x),.0015));
        vec3 whites=vec3(.39,.352,.332)*(.71+.23*smoothstep(-.004,.003,eye.y));
        vec3 brown=mix(vec3(.008,.006,.005),vec3(.084,.049,.021),smoothstep(.0024,.0046,iris));
        vec3 eyeColor=mix(brown,whites,smoothstep(.0054-aa,.0054+aa,iris));
        eyeColor+=.47*(1.-smoothstep(.0001,.0011+aa,glint))*(1.-smoothstep(.0012,.0038,aa));
        float clarity=1.-smoothstep(.006,.010,aa);
        base*=1.-.56*(1.-smoothstep(-aa,.0023+aa,d))*clarity;
        base=mix(base,eyeColor,(1.-smoothstep(-aa,aa,d+.010*tailoring.a))*clarity);
      }
    `:cloth?`
      float wool=tailoring.a*(1.-smoothstep(.056,.16,max(base.r,max(base.g,base.b))));
      base*=mix(vec3(1.),vec3(.78)+tailoring.rgb*1.29,wool);
      base+=vec3(.008,.007,.006)*wool;
      base*=1.-.17*saltWet*wool;
      rough-=.14*saltWet*wool;
    `:`
      // The adult's rotating eye islands occupy this inset of the atlas.
      if(uv0.x>.864&&uv0.y>.795){
        base*=1.-.52*tailoring.a;
        rough=.29;
      }
    `)
  })
}

// Closed rings with shared seams. Three radii across each canopy panel keep
// rain out at the centre, with shallow scallops between supporting ribs.
function lathe(n,profiles){
  const g=new InstancedBufferGeometry(),p=[],index=[],colour=[],fold=[];
  for(const rows of profiles){
    // The thin shaft needs fewer radial slices than the canopy.
    const slices=rows[0][0]<.02?6:n;
    let prev=-1;
    for(const [r,y,t=1,crimp=0] of rows){
      const offset=p.length/3;
      for(let i=0;i<slices;i++){
        const a=TAU*i/slices,k=i&1;
        p.push(r*Math.cos(a),y+k*crimp,r*Math.sin(a));
        colour.push(t*(1-.085*k));
        fold.push(r>.08?.051:1,r>.08?.752-r*.98:y);
        if(prev>=0){
          const j=(i+1)%slices;
          index.push(prev+i,offset+i,prev+j);
          if(r)index.push(prev+j,offset+i,offset+j)
        }
      }
      prev=offset
    }
  }
  g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setAttribute('fabric',new Float32BufferAttribute(colour,1));
  g.setAttribute('fold',new Float32BufferAttribute(fold,2));
  g.setIndex(index);g.computeVertexNormals();
  return g
}
function umbrella(light){
  const g=lathe(16,[
    [[.012,-.049,.45],[.012,.052,.45],[.006,.055,.25],[.006,.792,.34]],
    [[.587,.565,.53,-.021],[.584,.575,.93,-.016],[.446,.666,1,-.011],[.228,.734,1,-.004],[0,.753,.84]]
  ]);
  const material=light.surface({
    name:'Panelled rain silk',roughness:.54,side:DoubleSide,soft:false,reflection:.48,
    vertexHeader:crowdHeader+`
      attribute vec4 crowdGrip,crowdSilk;
      attribute float fabric;
      attribute vec2 fold;
    `,
    deform:`
      float opening=crowdGrip.w;
      vec3 closed=vec3(pos.x*fold.x,fold.y*.887,pos.z*fold.x-.048*smoothstep(-.033,.061,fold.y));
      closed.y*=mix(crowdSilk.w,1.,smoothstep(.07,.53,opening));
      pos=mix(closed,pos,smoothstep(.57,1.,opening));
      float a=3.14159265*(1.-smoothstep(.02,.74,opening))-.13*smoothstep(.54,.91,opening);
      a+=.086*sin(crowdRoot.w*6.283-.48)*(1.-smoothstep(.0,.32,opening));
      float c=cos(a),s=sin(a);
      mat2 swing=mat2(c,s,-s,c);
      pos.yz=swing*pos.yz;
      nor.yz=swing*nor.yz;
      pos.x+=pos.y*mix(.047,.142,opening);
      vec2 gust=mat2(crowdScale.y,crowdScale.x,-crowdScale.x,crowdScale.y)*saltWind.xz;
      pos.xz-=gust*(opening*pos.y*.096);
      pos=crowdPoint(shoulder(armArc(crowdGrip.xyz,1.-opening))+pos*step(.01,crowdSilk.w));
      nor=crowdNormal(nor);
      tint=crowdSilk.rgb*fabric;
    `
  });
  return {g,material}
}
function hat(light){
  const g=lathe(12,[
    [[.075,-.009,.72],[.126,0,.91],[.092,.006,.6],[.092,.025,.32],[.087,.077,.84],[0,.082,.92]]
  ]);
  const material=light.surface({
    name:'Felt hats',roughness:.9,wet:false,soft:false,side:DoubleSide,reflection:.13,
    vertexHeader:crowdHeader+'attribute vec4 crowdCap,crowdLift;attribute float fabric;',
    deform:`
      pos.x*=.91;
      pos.y*=.9+.08*25.5*crowdCoat.x;
      pos.z*=1.24;
      if(crowdCap.w<.955){
        pos.y=pos.y*.785-.079*pos.z+.011;
        pos.z+=.015*smoothstep(.105,.156,pos.z);
        pos.x*=.93;
      }
      mat2 gaze=mat2(crowdLift.w,-crowdLift.z,crowdLift.z,crowdLift.w);
      pos.yz=nod(pos.yz);nor.yz=nod(nor.yz);
      pos.xz=gaze*pos.xz;nor.xz=gaze*nor.xz;
      pos=crowdPoint(shoulder(crowdCap.xyz+pos*crowdCap.w));
      nor=crowdNormal(nor);tint=vec3(.026,.023,.021)*fabric*(crowdCoat.rgb*25.5*.66+1.4);
    `
  });
  return {g,material}
}

function contact(light){
  const g=new InstancedBufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([-1,0,-1,-1,0,1,1,0,1,1,0,-1],3));
  g.setIndex([0,1,2,0,2,3]);
  const material=new ShaderMaterial({
    name:'Footfall and cast shadow',transparent:true,depthWrite:false,polygonOffset:true,
    polygonOffsetFactor:-1,polygonOffsetUnits:-2,toneMapped:false,
    uniforms:{saltSun:light.uniforms.saltSun,saltDay:light.uniforms.saltDay,
      saltRain:light.uniforms.saltRain,streetEvening:light.lamps},
    vertexShader:crowdHeader+`
      attribute vec4 crowdFeet,crowdLift;
      varying vec4 feet;
      varying vec2 lift,stepPoint,shadowRun;
      varying float castPower;
      uniform vec3 saltSun;
      uniform float saltDay,saltRain,streetEvening;
      void main(){
        vec2 s=-saltSun.xz*1.41/max(.55,saltSun.y),h=crowdScale.xy;
        // At night a local cast tapers out before the nearest lamp changes.
        vec2 post=vec2(24.*floor(crowdRoot.x/24.)+12.,5.32*sign(crowdRoot.z));
        vec2 away=crowdRoot.xz-post;
        float pool=1.-smoothstep(4.,11.5,length(away));
        s=mix(s,away*.29*pool,streetEvening);
        castPower=mix(saltDay*(1.-.86*saltRain),.68*pool,streetEvening);
        shadowRun=vec2(s.x*h.y-s.y*h.x,s.x*h.x+s.y*h.y);
        vec2 halfCast=shadowRun*.5;
        stepPoint=position.xz*(.69+abs(halfCast))+halfCast;
        feet=crowdFeet+vec4(footDelta(crowdFeet.xy,crowdLeft),footDelta(crowdFeet.zw,crowdRight));
        lift=crowdLift.xy;
        vec3 p=crowdPoint(vec3(stepPoint.x,.006,stepPoint.y));
        gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec4 feet;
      varying vec2 lift,stepPoint,shadowRun;
      varying float castPower;
      float leg(vec2 foot){
        vec2 d=.48*shadowRun-foot;
        float k=clamp(dot(stepPoint-foot,d)/max(.001,dot(d,d)),0.,1.);
        vec2 r=stepPoint-foot-d*k;
        return (.36-.15*k)*exp2(-dot(r,r)*mix(141.,44.,k));
      }
      float sole(vec2 foot,float h){
        vec2 d=(stepPoint-foot)/vec2(.114+h,.199+h);
        return .72*exp2(-1.21*dot(d,d))/(1.+29.*h);
      }
      void main(){
        float q=clamp(dot(stepPoint,shadowRun)/max(.001,dot(shadowRun,shadowRun)),0.,1.);
        vec2 d=stepPoint-shadowRun*q;
        float shade=.252*exp2(-8.1*dot(stepPoint,stepPoint));
        float lower=max(leg(feet.xy),leg(feet.zw));
        vec2 torso=d+min(0.,q-.53)*shadowRun;
        float castBody=max(lower,.455*exp2(-dot(torso,torso)*mix(28.,15.,q)));
        shade+=castBody*castPower;
        float a=max(sole(feet.xy,lift.x),sole(feet.zw,lift.y));
        gl_FragColor=vec4(0.,0.,0.,a+shade*(1.-a));
      }`
  });
  return {g,material}
}

function tracks(seed,total){
  const variants=[],next=random(seed);
  let companionTime=0;
  for(let id=0;id<total;id++){
    const v=promenade(id,total,next);
    if(v.partner===1)v.delay=companionTime+.00115;
    if(v.partner===-1)companionTime=v.delay;
    v.width=v.height*(.91+.22*next());v.offset=next();
    v.coat=coats[Math.floor(next()*coats.length)];
    v.silk=silk[Math.floor(next()*silk.length)];
    v.hat=next()<.55?.92+.16*next():0;v.carry=next()<.68?1:0;
    v.threshold=.045+.14*next();
    v.layer=0;v.blend=0;v.y=0;v.guest=false;v.speaking=v.reply=0;
    v.transition=43+.72*((id*5)%13);
    variants.push(v)
  }
  // Avoid long runs of identical silhouettes along one pavement.
  let run=0;
  for(const v of variants){
    if(v.partner)v.carry=v.partner<0?1:0;
    if(!v.carry||++run>4&&!v.partner){v.carry=0;run=0}
    v.lengthProp=v.carry*(v.offset>.47?255:111)
  }
  return variants
}

const poseKeys=['Root','Scale','Coat','Cap','Lift','Move','Left','Right','Face'];
function stream(total,names=[...poseKeys,'Grip','Silk','Feet']){
  const layout={},track=[];
  for(const name of names){
    layout[name]=['Face','Coat','Silk'].includes(name)?'unorm8':
      ['Left','Right','Move','Lift','Feet'].includes(name)?'snorm16':'f32';
    if(['Scale','Coat','Silk','Face','Left','Right'].includes(name))track.push(name)
  }
  const attrs=instanceColumns(total,layout,{track});
  for(const name of names)attrs[name].adult=['Grip','Silk','Cap','Coat','Face','Move'].includes(name);
  return attrs
}

// The audio listener may retain nearest() after teardown. Keep the public
// handle outside the baking scope, and detach all simulation callbacks so
// neither the atlases nor the caller's terrain and lighting stay reachable.
function handle(group,live){
  let final;
  return {
    group,
    update(dt,options){live?.update(dt,options)},
    nearest(x,z,out){return live?.nearest(x,z,out)??null},
    setTime(t){live?.setTime(t)},
    reset(){live?.setTime(0)},
    report(){return live?live.report():{...final}},
    dispose(){
      if(!live)return;
      const previous=live;live=null;
      final={...previous.report(),active:0,draws:0,triangles:0,atlasBytes:0,
        instanceBytes:0,distant:0,second:0,blending:0,open:0,carrying:0,hats:0};
      previous.dispose()
    }
  }
}

// Ground is sampled on the two sidewalks only. The cached orthographic
// depth pass does not know the vertex animation, so do not register these
// meshes as static casters. Their contacts use the baked feet instead.
export async function createQuayPeople({
  ground=()=>.15,weather,lighting,seats,seed=72,url='../actor/actors/adult.glb',signal,lean=false,
  guestUrl=/adult\.glb$/.test(url)?String(url).replace(/adult\.glb$/,'person.glb'):null
}={}){
  lighting=quayLights(lighting);
  const {MeshoptSimplifier:M}=await import('three/addons/libs/meshopt_simplifier.module.js');
  await M.ready;
  signal?.throwIfAborted();
  const total=lean?18:26,steps=lean?16:24;
  const variants=tracks(seed,total),pause=rigBakePause(signal);
  const group=new Group(),resources=new Set(),a=stream(total);
  const paint=new Set(),closeImages=!Cache.enabled;
  group.name='Quay pedestrians';
  let closed=false,diners;
  const own=r=>{resources.add(r);return r};
  const dispose=()=>{
    if(closed)return;closed=true;diners?.dispose();group.removeFromParent();group.clear();
    for(const r of resources)r.dispose();
    for(const t of paint){t.dispose();if(closeImages)t.image?.close?.()}
    resources.clear();paint.clear()
  };
  function add(g,material,stream=a){
    own(g);own(material);
    for(const [name,b] of Object.entries(stream))g.setAttribute('crowd'+name,b);
    g.instanceCount=0;
    const mesh=new Mesh(g,material);
    mesh.name=material.name;mesh.frustumCulled=false;group.add(mesh);return mesh
  }
  let asset,visitor,actor,other;
  try{
    asset=await loadModel(url,{signal,configure:trim,closeImages});
    await pause();
    actor=asset.instantiate();
    actor.root.updateMatrixWorld(true);
    const body=actor.root.getObjectByName('Body'),clothing=actor.root.getObjectByName('Wardrobe');
    const hands=actor.root.getObjectByName('Hands');
    const headParts=[reduce(body,lean?660:1055,M)];
    const head=own(buildAtlas(headParts,steps));
    await pause();
    const suitParts=[reduce(clothing,lean?1190:1740,M),reduce(hands,lean?146:307,M)];
    const suit=own(buildAtlas(suitParts,steps,true));
    let guest=null,visitors=0;
    if(!lean&&guestUrl){
      visitor=await loadModel(guestUrl,{signal,configure:trim,closeImages});
      await pause();
      other=visitor.instantiate();
      guest=await secondFigure(other,steps,M,signal);
      own(guest.atlas);
      signal?.throwIfAborted();
      for(const v of variants){
        if(!v.carry){v.guest=true;v.hat=0;visitors++}
      }
    }
    if(seats?.length){
      diners=await buildDiners({lighting,lean,seed,seats,adult:actor,guest:other,headParts,suitParts,guestParts:guest?.parts,pause});
      group.add(diners.group)
    }
    const main=await bindPose(actor,[head,suit],steps,false,pause);
    if(guest){
      guest.samples=await bindPose(other,[guest.atlas],steps,true,pause);
      guest.parts=null
    }
    const atlasBytes=head.map.image.data.byteLength+suit.map.image.data.byteLength+
      (guest?.atlas.map.image.data.byteLength??0);
    const coatParts=[[head,walking(lighting,head.map,body.material.map,steps,false)],
      [suit,walking(lighting,suit.map,clothing.material.map,steps,true)]];
    const dayParts=guest?[[guest.atlas,walking(lighting,guest.atlas.map,guest.shirt,steps,true,true)]]:null;
    function layer(parts,capacity,distant,attrs=stream(capacity,poseKeys)){
      const meshes=parts.map(([atlas,material])=>{
        const mesh=poseMesh(atlas,material,attrs,{distant,prefix:'crowd'});
        own(mesh.geometry);own(material);group.add(mesh);
        return mesh
      });
      return {attrs,attributes:Object.values(attrs),meshes,count:0,triangles:meshes.reduce((n,m)=>n+m.geometry.index.count/3,0)}
    }
    const coats=total-visitors;
    const layers=[layer(coatParts,coats,false,a),layer(coatParts,coats,true)];
    if(guest)layers.push(layer(dayParts,visitors,false),layer(dayParts,visitors,true));
    takeRigMaps(actor.root,paint);if(other)takeRigMaps(other.root,paint);
    const props=[hat,umbrella,contact].map(make=>{
      const {g,material}=make(lighting);return add(g,material)
    });
    const accessories=(props[0].geometry.index.count+props[1].geometry.index.count)/3;
    const capacity=Math.min(90000,(layers[0].triangles+layers[1].triangles+accessories)*coats+
      (visitors?(layers[2].triangles+layers[3].triangles)*visitors:0)+2*total);
    const instances=layers.reduce((sum,l)=>sum+l.attributes.reduce((n,a)=>n+a.array.byteLength,0),0);
    const view=new CrowdView({range:200,radius:2.76,center:1.02,depthCenter:.95,focal:2.29,band:2.18});
    const {eye,active}=view,attributes=Object.values(a);
    const budget=crowdBudget(layers,capacity),sweep=new LaneSweep();
    let terrain=ground,samples=main,blending=0;
    let elapsed=0,slot=0,second=0,open=0,carrying=0,hats=0,frac=0,i=0;
    const read=n=>lerp(samples[i+n],samples[i+n+vectors],frac);
    const grip=(n,k)=>k?lerp(read(n+9),read(n+12),k):read(n+9);
    function copyPose(out,k,slot){
      move4(out.Root,k,a.Root,slot);
      move4(out.Scale,k,a.Scale,slot);
      move4(out.Coat,k,a.Coat,slot);
      move4(out.Cap,k,a.Cap,slot);
      move4(out.Lift,k,a.Lift,slot);
      move4(out.Move,k,a.Move,slot);
      move4(out.Left,k,a.Left,slot);
      move4(out.Right,k,a.Right,slot);
      move4(out.Face,k,a.Face,slot);
    }
    function update(dt,o={}){
      if(closed)return;
      const {camera,time=elapsed+dt,weather:state=weather}=o;
      terrain=typeof o.height==='function'?o.height:ground;
      if(!Number.isFinite(time)||time<0)throw RangeError('Bad waterfront clock');
      elapsed=time;
      lighting.update(o.evening??(1-(state?.day??1)),o.signal);
      const rain=state?.rain??0;
      if(!view.begin(camera,time,rain,terrain))return;
      slot=second=open=carrying=hats=blending=0;
      // The 16 mm rest-mesh bound subtends under half a pixel at 1080p.
      // Blend both index sets only inside that small projected depth band.
      budget.reset();
      for(const v of variants){
        if(view.timeChanged)advance(v,time);
        if(view.track(v,v.transition,v.guest?2:0))budget.reserve(v.layer,(v.guest?0:accessories)+2)
      }
      const peers=active.length<sweep.threshold?active:sweep.update(active);
      for(const l of layers)l.count=0;
      for(let j=0;j<layers.length;j++)for(const v of active){
        if(v.layer!==j)continue;
        const {x,y,z,sin,cos,phase,partner,turn}=v,kind=j>=2;
        samples=kind?guest.samples:main;
        const frame=steps*posePhase(phase),idx=Math.min(steps-1,Math.floor(frame));
        frac=frame-idx;i=vectors*idx;
        const cover=v.carry&&rain?Math.round(255*smooth(v.threshold,.57+v.threshold,
          rain*(.98+.14*Math.sin(.28*x+.53*z+v.offset)))):0;
        const raised=cover/255;
        const dx=eye.x-x,dz=eye.z-z,front=dx*sin+dz*cos;
        const d2=dx*dx+dz*dz;
        const glance=front<=.24||d2>=37?0:(1-smooth(5,37,d2))*smooth(.24,1.4,front);
        const pass=passing(v,peers);
        let cue=0;
        if(partner){
          const beat=(.95*time+(partner>0?4.4:0)+.41)%8.8;
          dialogue(v,beat);
          cue=pulse(beat,.12,.58,1.78,2.69)+pulse(beat,6.15,6.79,7.69,8.47)
        }
        const glanceTime=.61*time+17*v.offset;
        const gaze=.33*turn+partner*.53*cue+.245*pass+
          .14*Math.sin(glanceTime)+.068*Math.sin(.38*time+29*v.offset)+
          (glance?.31*glance*Math.tanh((dx*cos-dz*sin)*1.6):0);
        const nod=.014*Math.sin(glanceTime*2.7)+.043*glance+.104*v.reply-.042*v.speaking+.042*Math.abs(pass);
        const lean=.025*(v.speed-1)+.032*(v.offset-.5)+.026*raised;
        const l=layers[j],out=l.attrs,k=l.count++;
        const fade=budget.blend(j,v.blend);
        put(a.Root,slot,x,y,z,phase);
        put(a.Scale,slot,sin,cos,v.height,v.width);
        put(a.Coat,slot,v.coat[0],v.coat[1],v.coat[2],cover);
        put(a.Cap,slot,read(0),read(1),read(2),v.hat);
        packMotion(a.Move,slot,.058*turn-.018*pass,lean,nod,fade);
        const blink=time*(.221+.058*v.offset)+v.offset*7;
        const speech=v.speaking&&v.speaking*(.17+.116*Math.sin(16*time+partner));
        put(a.Face,slot,Math.round(255*(1-smooth(.002,.021,Math.abs(blink%1-.5)))),
          Math.round(255*(.086+.34*cue+.113*glance)),Math.round(255*speech),Math.round(255*v.offset));
        const cycle=phase+1/6;
        footFrame(v,read(15),a.Left,slot,cycle%1,samples[15],samples[17]-read(17));
        footFrame(v,read(16),a.Right,slot,(cycle+.5)%1,samples[15],samples[18]-read(18));
        packMotion(a.Feet,slot,read(3),read(4),read(6),read(7));
        packMotion(a.Lift,slot,read(5),read(8),Math.sin(gaze),Math.cos(gaze));
        if(kind)second++;
        else{
          put(a.Grip,slot,grip(0,raised),grip(1,raised),grip(2,raised),raised);
          put(a.Silk,slot,v.silk[0],v.silk[1],v.silk[2],v.lengthProp)
        }
        if(j)copyPose(out,k,slot);
        if(fade){
          const far=layers[j+1],n=far.count++;
          copyPose(far.attrs,n,slot);
          far.attrs.Move.array[4*n+3]*=-1;
          blending++
        }
        slot++;if(raised>.66)open++;carrying+=v.carry;if(v.hat)hats++
      }
      diners?.update(time);
      group.visible=slot>0||!!diners;
      props[0].geometry.instanceCount=props[1].geometry.instanceCount=slot-second;
      props[2].geometry.instanceCount=slot;
      for(const l of layers){
        for(const m of l.meshes){m.geometry.instanceCount=l.count;m.visible=l.count>0}
        if(l.count&&l.attrs!==a)for(const attr of l.attributes)upload(attr,l.count)
      }
      if(slot)for(const b of attributes)upload(b,b.adult?slot-second:slot)
    }
    // The sound listener shares the camera's active population. Even a
    // walker behind the lens remains audible inside the twelve metre ring.
    function nearest(x,z,out){
      const p=view.nearest(x,z,12);
      if(!p||closed)return null;
      out.x=p.x;out.z=p.z;out.y=terrain(p.x,p.z);out.id=p.id;
      out.phase=p.phase;out.speed=p.speed;
      const dx=x-p.x,dz=z-p.z;
      out.distance=Math.sqrt(dx*dx+dz*dz);
      return out
    }
    const report=()=>({population:total,active:slot,lean,
      diners:diners?.report(),draws:group.children.filter(m=>m.geometry?.instanceCount>0).length,
      triangles:layers.reduce((n,l)=>n+l.triangles*l.count,accessories*(slot-second)+2*slot),
      capacityTriangles:capacity,steps,atlasBytes,distant:layers[1].count+(layers[3]?.count??0),
      visitors,second,blending,instanceBytes:instances,open,carrying,hats,time:elapsed});
    function setTime(t){
      if(!Number.isFinite(t)||t<0)throw RangeError('Bad waterfront clock');
      elapsed=t
    }
    return handle(group,{update,report,dispose,nearest,setTime})
  }catch(error){dispose();throw error}
  finally{
    actor?.dispose();other?.dispose();asset?.dispose();visitor?.dispose()
  }
}
