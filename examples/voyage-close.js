// The last camera move keeps a single perspective, with a second coordinate
// system for the last few centimetres. The ant, its IK contacts and the grit
// share the same height field, measured in millimetres.
import * as T from 'three';
import {Ant} from '../engine/ant.js';
import {ScaleTrack} from '../engine/scale-track.js';
import {smooth,lerp,clamp} from '../engine/math.js';
import {monument} from './voyage-gate.js';
const origin=new T.Vector3(21,0,-2.4);
const {sin,cos,hypot}=Math;
// The same joint as the tile grid at the gate. The paver stays above the
// street plane until the large-scale backdrop is out of the picture.
const seam=(x,z)=>.108983*x+.99404*z+7.647+.092*sin(1.7*x)+.047*cos(x*3.1);
const height=(x,z)=>.068+.038*sin(1.37*x+.27*z)*sin(1.31*z)+.011*cos(5.4*z-1.6*x)+.012*sin(3.21*x+.63*z)+.23*smooth(1.1,2.38,Math.abs(seam(x,z)));
const journey=new ScaleTrack([[87,-27],[92,-7.2],[94,-1.4],[96.6,7.2],[99,15.2],
  [101,19.71],[102.22,20.36],[106,20.42],[108,20.58],[110,20.84]],{rest:true});
const lane=new Float64Array(1),pose={x:0,z:0,yaw:0,distance:0};
function path(t){
  const z=journey.sample(t,lane)[0],x=.46*sin(.22*z-.34);
  pose.x=x;pose.z=z;pose.yaw=Math.atan(.1012*cos(.22*z-.34));pose.distance=z+28+.00256*z;
  return pose
}
// Camera coordinates and subject offset in the moving ant frame. At the end
// the ant tests a tiny bead of water and the view travels down to eye level.
const track=new ScaleTrack([
 [91.2,96,52,10,0,.03,4.8,41,0],
 [92.22,27,14,6,0,.38,3,38,-.022],
 [94,10.8,4.63,3.8,0,.64,1,34,-.014],
 [95.9,8.48,1.66,1.34,0,.73,.11,32,.008],
 [98.6,7.13,1.09,-1.66,0,.76,.35,34,.022],
 [100.4,6.52,1.58,.95,0,.87,1.02,36,.01],
 [102.2,5.78,1.47,4.43,0,.88,2.1,34,-.027],
 [104.22,4.1,1.33,5.25,.04,.74,1.67,30,-.014],
 [106.9,3.67,1.41,3.77,.16,.66,1.4,27,0],
 [110,2.95,1.28,3.14,.20,.625,1.31,24,.018]
],{log:[1],rest:true});

function pavement(ctx,root,fade,random,slab){
 const {lean,own}=ctx;
 const g=own(new T.PlaneGeometry(72,91,lean?91:134,lean?109:166).rotateX(-Math.PI/2));
 const a=g.attributes.position;
 for(let i=0;i<a.count;i++){
   const x=a.getX(i),z=a.getZ(i)+10;
   a.setXYZ(i,x,height(x,z),z)
 }
 g.computeVertexNormals();
 const mat=own(new T.MeshStandardMaterial({roughness:.78,map:slab}));
 // A two-scale mineral surface with an analytic underbody penumbra. The
 // dynamic shadow pass handles the moving toes and antennae.
 const worker=new T.Vector2();
 mat.onBeforeCompile=shader=>{
   shader.uniforms.uAnt={value:worker};shader.uniforms.uFade=fade;
   shader.vertexShader='varying vec3 vGround;\n'+shader.vertexShader.replace('#include <begin_vertex>',
     '#include <begin_vertex>\nvGround=position;');
   shader.fragmentShader=`
    varying vec3 vGround;
    uniform vec2 uAnt;uniform float uFade;
    float numberAt(vec2 p){
      vec3 a=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
      a+=dot(a,a.yzx+19.19);
      return fract((a.x+a.y)*a.z);
    }
    float crystals(vec2 p){
      vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(numberAt(i),numberAt(i+vec2(1.,0.)),f.x),
                 mix(numberAt(i+vec2(0.,1.)),numberAt(i+1.),f.x),f.y);
    }
   `+shader.fragmentShader.replace('#include <color_fragment>',`
     vec2 q=vGround.xz;
     float d=length(vec2(q.x/36.,(q.y-10.)/45.5));
     float edge=crystals(q*.153)*.14;
     float progress=smoothstep(.015,.64,uFade-.14*d+edge*.22)*(1.-smoothstep(.52,.98,d+edge-.06));
     if(progress<.999&&progress<fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))))discard;
     float mask=crystals(q*1.72+.1*crystals(q*8.));
     float w=clamp(1.2-15.*length(fwidth(q)),0.,1.);
     float grit=mix(.5,crystals(q*13.),w);
     float speck=mix(.53,crystals(q*49.),clamp(1.25-64.*length(fwidth(q)),0.,1.));
     vec2 grid=mat2(.99404,.108983,-.108983,.99404)*q;
     vec2 tile=vec2(.689834725,.00420165)+grid/1820.;
     vec3 base=texture2D(map,tile).rgb;
     float joint=abs(grid.y+7.647+.092*sin(1.7*q.x)+.047*cos(q.x*3.1))+.16*(grit-.5);
     float bevel=smoothstep(1.08,2.3,joint);
     // Reuse a joint-free patch of the original granite as a macro
     // mineral layer. This also cuts two procedural noise evaluations.
     vec3 mineral=texture2D(map,vec2(.5,.75)+grid*.00393).rgb;
     float crystal=clamp(.19+dot(mineral,vec3(.39,1.08,.72)),0.,1.);
     vec3 stone=mix(vec3(.13,.105,.093),vec3(.398,.37,.354),smoothstep(.14,.79,crystal));
     stone=mix(stone,vec3(.491,.439,.406),smoothstep(.55,.74,mask));
     stone*=1.-.68*smoothstep(.67,.81,grit+.12*(crystal-.5));
     stone*=.38+.78*speck+.42*grit;
     stone=mix(stone,vec3(.075,.067,.06)*(.33+1.23*grit),1.-bevel);
     vec2 body=(q-uAnt)*vec2(1.87,.658);
     float occ=1.-.75*exp(-dot(body,body));
     vec3 granite=mix(stone*vec3(.727,.635,.613),mineral*vec3(.84,.923,.988),.49*bevel)*(.75+.97*base);
     granite*=.84+.27*speck;
     diffuseColor.rgb=mix(base*vec3(.78,.83,.88),granite,smoothstep(.31,1.,uFade))*occ;
   `).replace('#include <map_fragment>','').replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=clamp(.97-.48*smoothstep(.57,.84,grit),.31,.96);')
 };
 const floor=new T.Mesh(g,mat);floor.receiveShadow=true;floor.renderOrder=4;root.add(floor);
 const count=lean?620:1420;
 const geom=own(new T.IcosahedronGeometry(1,0)),stoneMat=own(new T.MeshStandardMaterial({roughness:.65}));
 const chips=own(new T.InstancedMesh(geom,stoneMat,count));
 const o=new T.Object3D(),color=new T.Color(),stone=[0x242429,0x554f50,0x6b6661,0xaca19e,0xa6a39f,0x837c77,0xe3ddd9,0x413b3b];
 for(let i=0;i<count;i++){
   const x=(random()-.5)*(i>count*.77?4.8:28),z=i%4?random()*51-17:-7.68-.11*x+(random()-.5)*3.2;
   let r=.013+.065*random()**3;
   if(Math.abs(seam(x,z))<1.6)r*=2.6;
   if(Math.abs(x)>5&&random()<.071)r*=1.8;
   o.position.set(x,height(x,z)-r*.155,z);
   o.scale.set(r*(1+random()),r*(.55+random()*.32),r);
   o.rotation.set(random(),random()*3,random()*.65);o.updateMatrix();
   chips.setMatrixAt(i,o.matrix);
   color.setHex(stone[(random()*stone.length)|0]);
   chips.setColorAt(i,color.multiplyScalar(Math.abs(seam(x,z))<1.6?.31:.74))
 }
 root.add(chips);chips.receiveShadow=true;
 return worker
}

function drops(ctx,root,random){
 const geometry=ctx.own(new T.SphereGeometry(1,ctx.lean?14:22,16));
 const material=ctx.own(new T.ShaderMaterial({
   vertexShader:`varying vec3 V,N;void main(){
     vec4 p=modelMatrix*instanceMatrix*vec4(position,1.);
     V=cameraPosition-p.xyz;
     N=mat3(modelMatrix)*mat3(instanceMatrix)*normal;
     gl_Position=projectionMatrix*viewMatrix*p;
   }`,
   fragmentShader:`varying vec3 V,N;
   vec3 field(vec3 r){
     float band=sin(r.x*12.+sin(r.z*17.)+2.*r.y);
     float edge=smoothstep(-.23,.38,r.y-.21*band);
     vec3 shade=mix(vec3(.063,.061,.071),vec3(.32,.288,.253),smoothstep(-.65,.43,band));
     return mix(shade,mix(vec3(1.65,1.55,1.37),vec3(.35,.68,1.17),smoothstep(.15,.83,r.y)),edge);
   }
   void main(){
     vec3 n=normalize(N),v=normalize(V);
     vec3 r=reflect(-v,n);
     float f=.024+.976*pow(1.-clamp(dot(n,v),0.,1.),5.);
     vec3 t=refract(-v,n,.7502);
     vec3 b=normalize(n-t*2.*dot(t,n));
     vec3 c=field(refract(t,-b,1.333))*.69;
     c+=vec3(.91,.76,.62)*pow(max(0.,dot(n,normalize(vec3(.59,-.41,.7)))),28.);
     c=mix(c,field(r),f)+24.*pow(max(0.,dot(r,normalize(vec3(-.57,.79,.43)))),280.);
     gl_FragColor=vec4(c,1.);
   }`
 }));
 const beads=ctx.own(new T.InstancedMesh(geometry,material,17));
 const tmp=new T.Object3D();
 for(let i=0;i<beads.count;i++){
   const x=i?-4-random()*14:-.89,z=i?random()*42-12:23.1;
   const r=i?.023+random()**3*.36:.473;
   tmp.position.set(x,height(x,z)+r*.5,z);
   tmp.scale.set(r,r*.871,r*.98);tmp.updateMatrix();
   beads.setMatrixAt(i,tmp.matrix)
 }
 root.add(beads)
}

export async function closeUp(ctx){
 const gate=await monument(ctx);
 await ctx.cooperate?.();
 const {scene,own,renderer,lean}=ctx;
 const square=scene.children.slice();
 const root=new T.Group();
 root.position.copy(origin);root.scale.setScalar(.001);scene.add(root);
 let seed=87369;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const slab=await ctx.load('gate/granite_tile_03-color.webp',true,ctx.small?512:1024);
 const fade={value:0},worker=pavement(ctx,root,fade,random,slab);
 drops(ctx,root,random);
 await ctx.cooperate?.();
 const ant=own(await Ant.create({path,yAt:height,signal:ctx.signal,
   workerURL:new URL('./ant-worker.js',document.baseURI)}));
 root.add(ant.root);
 await ctx.cooperate?.();
 const sun=own(new T.DirectionalLight(0xffedda,3.65));
 const fill=own(new T.HemisphereLight(0xe3efff,0x998e84,1.33));
 const rim=own(new T.DirectionalLight(0xd3e5ff,2.76));
 scene.add(sun,sun.target,rim,rim.target,fill);
 sun.castShadow=true;
 const {shadow}=sun;
 shadow.mapSize.setScalar(lean?512:1024);
 shadow.bias=-.00043;shadow.normalBias=.000009;
 Object.assign(shadow.camera,{near:.001,far:.044,left:-.005,right:.005,top:.005,bottom:-.005});
 shadow.camera.updateProjectionMatrix();shadow.radius=2;
 const bg=own(new T.MeshBasicMaterial({side:T.BackSide,depthWrite:false,transparent:true}));
 const sphere=new T.Mesh(own(new T.SphereGeometry(2,20,12)),bg);
 bg.onBeforeCompile=s=>{
   s.vertexShader='varying vec3 vS;\n'+s.vertexShader.replace('#include <begin_vertex>',
     '#include <begin_vertex>\nvS=position;');
   s.fragmentShader='varying vec3 vS;\n'+s.fragmentShader.replace('#include <color_fragment>',`
     vec3 d=normalize(vS);
     // Defocused openings between sandstone columns, sky and forecourt.
     float x=d.z/max(.22,abs(d.x))*.9;
     float phase=x*11.4-.34;
     float column=smoothstep(.14,.66,abs(sin(phase)));
     float edge=.5+.5*sin(phase*2.-.63);
     float arc=.5+.5*sin(x*9.+.8);
     float windows=.5+.5*cos(x*77.+.4)*sin(d.y*73.);
     float sun=pow(max(0.,dot(d,normalize(vec3(-.72,.24,-.63)))),12.);
     float buildings=smoothstep(.14,.33,d.y+.022*sin(11.*x));
     vec3 gap=mix(vec3(.079,.093,.074),vec3(.253,.303,.32)+.28*windows,smoothstep(-.05,.17,d.y+.07*arc));
     vec3 pillar=mix(vec3(.298,.231,.189),vec3(.74,.632,.502),edge);
     vec3 horizon=mix(gap,pillar,column);
     horizon=mix(horizon,vec3(.66,.83,1.05),buildings);
     diffuseColor.rgb=mix(vec3(.22,.211,.201),horizon,smoothstep(-.046,.043,d.y))
       +vec3(1.,.817,.62)*sun*(.23+.46*column);
   `)
 };
 sphere.position.copy(origin);sphere.renderOrder=-5;scene.add(sphere);
 const offset=new T.Vector3(),eye=new T.Vector3(),aim=new T.Vector3(),q=new T.Quaternion(),m=new T.Matrix4();
 const row=new Float64Array(track.size);
 shadow.autoUpdate=false;
 let macro=false,hidden=false;
 const stored=new Map();
 return {
  shadows:true,
  camera(t,ctx){
   const {camera,lens,portrait}=ctx;
   const close=t>=92.19;
   if(!close&&hidden){for(const [o,v] of stored)o.visible=v;stored.clear();hidden=false}
   if(!hidden)gate.camera(t,ctx);
   macro=t>=89.87;
   root.visible=macro;
   bg.opacity=smooth(91.59,92.19,t);
   sphere.visible=bg.opacity>.00001;
   if(close&&!hidden){for(const o of square){stored.set(o,o.visible);o.visible=false}hidden=true}
   // Preserve the compiled light topology. The distant square uses its own
   // illumination. The insect shadow updates only during the macro shot.
   renderer.shadowMap.enabled=true;
   shadow.autoUpdate=macro;
   if(!macro)return;
   fade.value=smooth(90.85,92.64,t);
   ant.sample(t);
   const p=ant.root.position;
   worker.set(p.x,p.z);
   sun.target.position.copy(origin).addScaledVector(p,.001);
   sun.position.set(.011,.018,.012).add(sun.target.position);
   rim.target.position.copy(sun.target.position);
   rim.position.set(-.018,.012,-.014).add(rim.target.position);
   const k=smooth(91.12,92.17,t);
   const [x,y,z,tx,ty,tz,fov,roll]=track.sample(t,row);
   const v=smooth(92,94,t);
   const a=1+portrait*v*.39;
   offset.copy(origin).addScaledVector(p,.001);
   eye.set(x*a,y*a,z*a).multiplyScalar(.001).add(offset);
   aim.set(tx,ty,tz).multiplyScalar(.001).add(offset);
   camera.up.set(0,1,0);m.lookAt(eye,aim,camera.up);
   q.setFromRotationMatrix(m);
   camera.position.lerp(eye,k);camera.quaternion.slerp(q,k);
   camera.rotateZ(k*roll);
   camera.near=lerp(camera.near,.00045,k);camera.far=lerp(camera.far,3,smooth(91.65,92.19,t));
   camera.fov=lerp(camera.fov,fov+portrait*11,k);
   lens.aperture=lerp(lens.aperture,2.9+v*(lean?4.7:6.4),k);
   lens.focus=lerp(lens.focus,eye.distanceTo(aim),k);
   lens.exposure=lerp(lens.exposure,.762,k);
   lens.grade.set(1.048,.991,.018,.12);
   lens.uniforms.knee.value=.93;lens.sharpness=lean?.2:.31;
   lens.bloom=lerp(lens.bloom,.123,k)
  },
  before(t,ctx){
    if(!hidden)gate.before?.(t,ctx)
  },
  invalidate:()=>gate.invalidate?.(),
  report:()=>({...gate.report(),macro,hidden,workerBuilt:ant.workerBuilt,head:macro?ant.head.toArray():null,
    stance:macro?ant.planted.filter(Boolean).length:0,reachable:macro?ant.reachable.filter(Boolean).length:0})
 }
}
