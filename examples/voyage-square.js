import * as T from 'three';
import {random,smooth} from '../engine/math.js';
import {staticBatch} from '../engine/batches.js';
import {compactInstances} from '../engine/crowd-stream.js';
import {canopyVertexGLSL,canopyFragmentGLSL} from '../engine/sprite-grove.js';
import {View} from '../engine/visibility.js';

// Local x goes east along Unter den Linden. Local z points south.
// The aerial photograph supplies the exact street layout beyond the island.
const U=value=>({value});
const dissolve=`
  if(show<.99999&&fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))>show)discard;
`;

function park(ctx,root,leaves,light,show){
 const rand=random(4569),trees=[],variety=[];
 const add=(x,z,h,conifer=false)=>{
   trees.push(x,z,h,(.88+.41*rand())*(rand()>.5?1:-1));
   variety.push(conifer?0:1,.55+.55*rand(),.76+.4*rand())
 };
 for(const s of [-1,1]){
   // Rows along the boulevard, taller stands inland and a second bank
   // of young beeches in front to break up the repeating trunk line.
   for(let x=-81;x>-347;x-=8+rand()*5){
     add(x,s*(19+rand()*3),18+rand()*9);
     add(x-rand()*6,s*(25+rand()*4),9+rand()*5)
   }
   for(let i=0;i<(ctx.lean?108:186);i++){
     const z=24+rand()*120;
     const edge=35+42*(1-smooth(24,73,z));
     add(-edge-rand()**1.6*165,s*z,12+rand()*17,rand()<.11)
   }
   for(let z=20;z<95;z+=2+rand()*4){
     const x=-35-41*(1-smooth(24,73,z));
     add(x-rand()*4,s*z,5+rand()*6);
     add(x-rand()*4,s*z,-2.8-rand()*3.8)
   }
   for(let i=0;i<(ctx.lean?45:97);i++){
     const z=21+rand()*82,edge=35+42*(1-smooth(24,73,z));
     add(-edge-rand()**1.5*39,s*z,-2.6-rand()*7.8)
   }
 }
 const plane=new T.PlaneGeometry(1,1);
 const g=ctx.own(new T.InstancedBufferGeometry().copy(plane));
 plane.dispose();
 g.instanceCount=trees.length/4;
 g.setAttribute('stand',new T.InstancedBufferAttribute(new Float32Array(trees),4));
 g.setAttribute('leaf',new T.InstancedBufferAttribute(new Float32Array(variety),3));
 const material=ctx.own(new T.ShaderMaterial({
   name:'Tiergarten / Kronen',side:T.DoubleSide,
   uniforms:{show,canopy:U(leaves),clock:light.uniforms.saltTime},
   vertexShader:canopyVertexGLSL+`
     attribute vec4 stand;
     attribute vec3 leaf;
     uniform float clock;
     varying vec2 coord;
     varying vec4 tint;
     varying float overhead;
     void main(){
       vec3 foot=(modelMatrix*vec4(stand.x,0.,stand.y,1.)).xyz;
       vec3 d=cameraPosition-foot;
       float r=length(d);
       d/=max(.001,r);
       vec3 side=canopyRight(d);
       overhead=smoothstep(.43,.88,d.y);
       vec3 up=mix(vec3(0.,1.,0.),cross(d,side),overhead);
       float u=.5+position.x*sign(stand.w);
       coord=vec2(leaf.x*.5+.004+u*.492,.004+.492*uv.y);
       float wave=.002*sin(clock*1.72+stand.x*.864)*uv.y*uv.y;
       float bush=step(stand.z,0.);
       float h=abs(stand.z)*(1.+bush*.56);
       vec3 p=foot+h*(side*(position.x*1.09*abs(stand.w)+wave)
                          +up*position.y*1.09+vec3(0.,.498+.12*overhead-.44*bush,0.));
       float shade=mix(.26,1.18,smoothstep(.2,.85,uv.y))*leaf.y;
       tint=vec4(vec3(leaf.z,1.,1.7-leaf.z)*shade*mix(1.,.51,bush),1.-exp2(-r*.00116));
       gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
     }`,
   fragmentShader:canopyFragmentGLSL+`
     uniform sampler2D canopy;
     uniform float show;
     varying vec2 coord;
     varying vec4 tint;
     varying float overhead;
     void main(){
       vec4 c=canopyPair(canopy,coord,overhead>.001?overhead:0.);
       if(c.a<.32)discard;
       ${dissolve}
       gl_FragColor=vec4(mix(c.rgb*tint.rgb,vec3(.69,.78,.85),tint.a),1.);
       #include <tonemapping_fragment>
       #include <colorspace_fragment>
     }`
 }));
 const forest=new T.Mesh(g,material);
 forest.frustumCulled=false;
 root.add(forest)
}

// All static ironwork and stonework share three draw calls, irrespective
// of the number of window bays, lamps, kerbs or bollards.
function surroundings(ctx,root,light,shadow,show){
 const rand=random(809),iron=0x29302d,base=0x424746,trim=0xc5c1ad;
 const mat=light.surface({name:'Platz / Gusseisen und Stein',wet:false,roughness:.71,soft:false,
   uniforms:{show},fragmentHeader:'uniform float show;',paint:dissolve,
   world:'if(worldPos.x< -1400.)worldPos=mix(cameraPosition,worldPos,.164);',
   shade:'if(P.x< -250.)dist*=1.24;'});
 const batch=staticBatch(root);
 const stamp=g=>(x,y,z,w,h,d,c)=>batch.stamp(g,mat,x,y,z,w,h,d,c);
 const box=stamp(ctx.own(new T.BoxGeometry()));
 const post=stamp(ctx.own(new T.CylinderGeometry(.85,1,1,8)));
 const round=stamp(ctx.own(new T.SphereGeometry(1,8,6)));
 function lantern(x,z,h){
   box(x,h+.04,z,.085,.081,1.5,iron);
   post(x,h*.5,z,.085,h,.085,iron);
   post(x,.47,z,.165,.94,.165,base);
   for(const [y,r,d] of [[.08,.22,.16],[.83,.18,.09],[1,.137,.2],[h-.52,.11,.11],[h,.14,.12]])
     post(x,y,z,r,d,r,iron);
   post(x,h+.24,z,.061,.4,.061,iron);
   round(x,h+.48,z,.106,.157,.106,iron);
   for(const side of [-.7,.7]){
     round(x,h+.38,z+side,.245,.37,.245,0xf6e8be);
     post(x,h+.704,z+side,.264,.098,.264,iron);
     round(x,h+.77,z+side,.229,.118,.229,iron);
     post(x,h+.906,z+side,.039,.18,.039,iron);
     post(x,h+.093,z+side,.153,.13,.153,iron)
   }
 }
 for(const s of [-1,1]){
   for(const [x,z,h] of [[15.8,14.4,4.7],[29.8,17.4,4.7],[-13.3,17.8,4.9],[-38,23,5.5],[-48,8.4,5.9]])
     lantern(x,z*s,h);
   for(let x=-76;x>-244;x-=30)lantern(x,s*14.3,6.6);
   // Guard posts around the western forecourt and along the two wings.
   for(let i=0;i<17;i++){
     const a=i*.068;
     const x=-7-41*Math.cos(a),z=s*(1.15+41*Math.sin(a));
     post(x,.405,z,.092,.81,.092,base);
     post(x,.774,z,.101,.046,.101,trim)
   }
   for(let i=0;i<8;i++){
     const x=10.4+i*2.7,z=s*16.5;
     post(x,.37,z,.101,.74,.101,base);
     round(x,.745,z,.105,.093,.105,iron);
     post(x,.59,z,.105,.045,.105,trim)
   }
   // The two flanking town houses. Recessed windows with lintels,
   // stone string courses, cornice and a glazed light well on the roof.
   const colour=s>0?0xc1b59e:0xd9cbb4;
   const dark=s>0?0x3e4543:0x39464d;
   box(14,9,46*s,13.3,18,26,colour);
   box(14,18.05,46*s,13.88,.45,26.6,trim);
   box(14,18.37,46*s,12.86,.24,25.48,0x848582);
   box(14,18.61,46*s,2.77,.36,16,0x607a86);
   for(let i=-6;i<=6;i++)box(14,18.82,(46+i*1.24)*s,2.82,.095,.075,base);
   for(let i=0;i<5;i++){
     const y=i*3.48+2;
     box(14,y+1.57,46*s,13.65,.18,26.38,trim);
     for(let j=0;j<4;j++){
       const x=9.74+j*2.83;
       box(x,y,32.96*s,1.42,2.13,.14,dark);
       box(x,y,32.85*s,.084,2.19,.06,colour);
       box(x,y-1.11,32.84*s,1.65,.13,.31,trim)
     }
     for(let j=0;j<9;j++){
       const z=(34.8+j*2.78)*s;
       box(20.711,y,z,.17,2.22,1.42,rand()>.22?dark:0x6c7678);
       box(20.84,y,z,.08,2.26,.085,colour);
       box(20.84,y+.55,z,.08,.096,1.44,colour);
       box(20.8,y-1.11,z,.41,.126,1.63,trim)
     }
   }
   box(41,10,72*s,70,20,25,colour);
   box(41,20.06,72*s,70.6,.57,25.7,trim);
   for(let i=0;i<5;i++)for(let j=0;j<21;j++)
     box(8.7+j*3.2,2.1+i*3.8,59.42*s,1.64,2.3,.19,dark)
 }
 // The far landmark is beyond the close-up depth range. Compress along
 // each view ray, keeping its angular scale, bearing and parallax intact.
 // Dimensions from https://www.visitberlin.de/de/siegessaeule-berlin
 const far=-1880,gold=0xe0aa3e,pillar=0xb3a38b;
 box(far,4.7,0,20,9.4,20,0x765b4a);
 post(far,14.4,0,9.1,10,9.1,pillar);
 post(far,19.5,0,9.6,1.8,9.6,trim);
 post(far,37.9,0,3.54,36,3.54,pillar);
 for(const y of [21.3,30.1,38.9,47.7,56.5])post(far,y,0,3.82,1,3.82,gold);
 post(far,57.8,0,4.55,1.8,4.55,trim);
 post(far,61.2,0,1.73,5.1,1.73,gold);
 round(far,64.9,0,1.1,2.1,1.1,gold);
 for(const s of [-1,1])round(far,64.4,s*1.72,.92,1.19,1.61,gold);
 for(const mesh of batch.finish()){ctx.own(mesh);shadow.cast(mesh)}
}

// A common silhouette for distant passers-by. Position, stride, heading,
// clothing and body proportions are per-instance and deterministic on seek.
function visitors(ctx,root,light,show){
 const position=[],parts=[],indices=[],N=ctx.lean?6:9;
 function loft(bone,cloth,z,rows){
   for(const [j,[y,rx,rz,x=0]] of rows.entries()){
     const first=position.length/3;
     for(let i=0;i<N;i++){
       const a=i*Math.PI*2/N;
       position.push(x+Math.cos(a)*rx,y,z+Math.sin(a)*rz);
       parts.push(bone,cloth);
       if(j){
         const u=first+i,v=first+(i+1)%N;
         indices.push(u-N,u,v-N,v-N,u,v)
       }
     }
   }
 }
 loft(0,0,0,[[.879,.132,.209],[.902,.141,.209],[1.044,.114,.169],[1.196,.127,.182,.013],[1.29,.135,.189,.018],[1.371,.091,.214,.018],[1.426,.066,.094,.024]]);
 loft(0,2,0,[[1.4,.064,.061],[1.477,.059,.054,.022],[1.486,.06,.052,.061],[1.533,.09,.078,.045],[1.591,.108,.086,.036],[1.685,.099,.085,.035]]);
 if(!ctx.lean)loft(0,2,0,[[1.566,.013,.019,.14],[1.58,.027,.014,.146],[1.62,0,0,.142]]);
 loft(0,3,0,[[1.523,.044,.063,-.034],[1.591,.089,.092,.002],[1.648,.109,.094,.029],[1.686,.096,.086,.027],[1.715,.057,.058,.022],[1.725,0,0,.021]]);
 loft(3,4,0,[[.963,0,.093,-.126],[.983,.082,.138,-.151],[1.247,.067,.129,-.141],[1.337,.054,.101,-.123],[1.357,0,.066,-.103]]);
 for(const s of [-1,1]){
   const hip=.093*s;
   loft(s,1,hip,[[.076,.054,.048],[.118,.059,.053],[.167,.052,.048],[.298,.062,.061,-.008],[.438,.071,.071,.013],[.505,.067,.073,.018],[.752,.098,.088],[.907,.113,.095]]);
   loft(s,4,hip,[[.002,.117,.052,.05],[.026,.125,.054,.048],[.048,.113,.054,.038],[.103,.059,.052,.002]]);
   loft(s*2,0,s*.207,[[.888,.045,.044,.058],[1.087,.059,.054,-.031],[1.323,.075,.069],[1.374,.064,.061],[1.403,0,0]]);
   loft(s*2,2,s*.207,[[.778,0,0,.08],[.812,.042,.043,.081],[.916,.034,.033,.059]])
 }
 const g=ctx.own(new T.InstancedBufferGeometry());
 g.setAttribute('position',new T.Float32BufferAttribute(position,3));
 g.setAttribute('part',new T.Float32BufferAttribute(parts,2));
 g.setIndex(indices);g.computeVertexNormals();
 const coats=[0xa54529,0x345065,0xe3ceb5,0xa9a282,0x1e2839,0x674640,0xddd5bb,0x2e4141,0x8c2635,0xc18932];
 const pants=[0x3c4653,0x252731,0x3c332c,0x384d62,0x665c4a];
 const skins=[0xf1be93,0xd18c66,0x975e44,0xd6a381,0x8d543c];
 const homes=[],steps=[],cut=[],top=[],bottom=[],flesh=[];
 const rand=random(721),tint=new T.Color();
 function add(x,z,dir,velocity=0,height=1){
   homes.push(x,z,Math.cos(dir),Math.sin(dir));
   steps.push(velocity,rand()*6.28,(.926+.155*rand())*height,.89+.22*rand());
   cut.push(rand()<.38?1:0,rand(),rand());
   for(const [list,pal] of [[top,coats],[bottom,pants],[flesh,skins]])
     list.push(...tint.setHex(pal[Math.floor(rand()*pal.length)]).toArray())
 }
 // Clear sight line from the central passage to the macro hand-off.
 add(9.1,-6.8,2.77);add(9.4,-5.84,3.8,0,.94);
 add(9.54,14.4,-1.69,.71);add(10.43,14.1,-1.69,.71,.94);
 add(10.47,5.83,Math.PI,.85);add(11.25,6.61,Math.PI,.91,.92);
 add(-.7,.74,Math.PI,1.21);add(2,-.91,Math.PI,1.16);
 add(-2.2,-6.14,0,1.18);add(2.08,11.37,Math.PI,1.14);
 add(-13.84,-13.7,.91);add(-13.06,-13.17,2.91);add(-13.66,-12.56,-1.18,0,.79);
 add(13.45,-11.27,Math.PI,.83);add(13.71,-12.17,Math.PI,.83,.9);
 add(13.94,14.46,-2.16);add(13.31,13.43,1.09);
 // Continuous closest approach between linear paths over the visible
 // interval. Keep the background walkers off each other and the lamps.
 function clear(x,z,dir,speed){
   const dx=Math.cos(dir)*speed,dz=Math.sin(dir)*speed;
   function near(px,pz,u,v){
     const a=x-px,b=z-pz;
     const t=Math.max(-6,Math.min(7,-(a*u+b*v)/(u*u+v*v+1e-8)));
     return (a+t*u)**2+(b+t*v)**2<.88
   }
   for(let i=0;i<homes.length;i+=4)
     if(near(homes[i],homes[i+1],dx-homes[i+2]*steps[i],dz-homes[i+3]*steps[i]))return false;
   for(const s of [-1,1])if(near(-13.3,s*17.8,dx,dz)||near(-38,s*23,dx,dz))return false;
   return true
 }
 for(let i=0;i<(ctx.lean?14:28);i++){
   const x=-17-rand()*23,z=(rand()-.5)*57,dir=rand()*6.28,v=rand()>.42?.82+.59*rand():0;
   if(clear(x,z,dir,v))add(x,z,dir,v)
 }
 for(let i=0;i<(ctx.lean?8:16);i++){
   const x=42.25+rand()*9,z=rand()*21-10.5;
   if(clear(x,z,0,0))add(x,z,Math.PI+rand()-.5)
 }
 // Different outerwear for nearby companions.
 top.splice(3,3,...tint.setHex(0x697363).toArray());
 top.splice(9,3,...tint.setHex(0x4c5d6e).toArray());
 cut[3]=0;cut[6]=0;
 g.instanceCount=homes.length/4;
 const pose=new T.InstancedBufferAttribute(new Float32Array(homes),4);
 const gait=new T.InstancedBufferAttribute(new Float32Array(steps),4);
 g.setAttribute('home',pose);g.setAttribute('walk',gait);
 for(const [key,list] of [['cut',cut],['jacket',top],['trousers',bottom],['skin',flesh]])
   g.setAttribute(key,new T.InstancedBufferAttribute(new Float32Array(list),3));
 const path=`
    vec2 side=vec2(-home.w,home.z);
    float elapsed=saltTime-84.;
    float phase=walk.y+elapsed*(2.5+3.08*walk.x);
    vec2 foot=home.xy+home.zw*elapsed*walk.x;
 `;
 const mat=light.surface({name:'Pariser Platz / Besucher',wet:false,roughness:.83,soft:false,
   uniforms:{show},fragmentHeader:'uniform float show;',paint:dissolve,
   vertexHeader:`
     attribute vec2 part;
     attribute vec4 home,walk;
     attribute vec3 cut,jacket,trousers,skin;
   `,
   deform:`
     ${path}
     float moving=step(.02,walk.x),leg=sign(part.x),kind=abs(part.x);
     float stride=leg*sin(phase)*moving;
     float swing=leg*cos(phase)*moving;
     float bob=.018*cos(phase*2.)*moving;
     if(kind==1.){
       float ankle=1.-smoothstep(.085,.919,pos.y);
       float rise=max(0.,swing);
       pos.x+=ankle*(stride*.298*walk.x+.131*rise*(1.-ankle));
       pos.y+=ankle*.117*rise+bob*(1.-ankle);
     }else{
       pos.y+=bob;
       if(kind==2.){
         float phone=(1.-moving)*smoothstep(.53,.69,cut.z)*(.79+.17*sin(elapsed+walk.y));
         pos.x-=(1.381-pos.y)*.322*stride;
         float bend=max(0.,1.093-pos.y);
         pos.x+=bend*phone*.61+.061*phone;
         pos.y+=bend*phone*1.98;
         pos.z-=bend*phone*leg*.51;
       }
       if(part.y==3.)pos.y-=.036*cut.y;
       if(part.y==0.&&kind==0.)pos.y-=.06*cut.z*(1.-smoothstep(.88,1.2,pos.y));
       if(kind==3.&&cut.x<.5)pos=vec3(0.,1.16,0.);
       if(pos.y>1.457){
         float turn=sin(elapsed*1.61+walk.y)*.36;
         pos.xz=mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*pos.xz;
       }
     }
     pos.z*=walk.w;
     pos.z+=mix(.008,.023,moving)*sin(phase)*smoothstep(.05,1.,pos.y);
     pos*=walk.z;
     pos.xz=foot+home.zw*pos.x+side*pos.z;
     nor.xz=home.zw*nor.x+side*nor.z;
     tint=jacket;
     if(part.y==1.)tint=trousers;
     if(part.y==2.)tint=skin;
     if(part.y==3.)tint=mix(vec3(.016,.01,.006),vec3(.31,.185,.092),pow(cut.y,3.));
     if(part.y==4.)tint=mix(vec3(.015,.016,.018),vec3(.074,.042,.026),cut.z);
     if(part.y==4.&&position.y<.03)tint+=vec3(.11)*cut.y;
     if(part.y==2.&&position.y>1.47)tint*=1.-.44*smoothstep(1.532,1.59,position.y);
     if(part.y==0.)tint*=.83+.109*sin(55.*position.y+12.*position.z);
     if(part.y==1.)tint*=.79+.134*cos(44.*position.y+16.*position.x);
   `
 });
 const people=new T.Mesh(g,mat);
 people.frustumCulled=false;root.add(people);
 // Analytic walking shadows use a single quad each. They do not dirty
 // the cached 2048-square monument depth each frame.
 const quad=new T.PlaneGeometry();
 const plane=ctx.own(new T.InstancedBufferGeometry().copy(quad));
 quad.dispose();plane.instanceCount=g.instanceCount;
 plane.setAttribute('home',pose);plane.setAttribute('walk',gait);
 const shade=ctx.own(new T.ShaderMaterial({
   name:'Besucher / Schatten',transparent:true,depthWrite:false,forceSinglePass:true,side:T.DoubleSide,
   uniforms:{show,saltTime:light.uniforms.saltTime},
   vertexShader:`
     attribute vec4 home,walk;
     uniform float saltTime;
     varying vec3 local;
     void main(){
       ${path}
       vec2 q=vec2(position.x*1.32,uv.y*2.88-.33);
       vec2 offset=vec2(.649,-.76)*q.x-vec2(.76,.649)*q.y;
       vec2 p=foot+offset*walk.z;
       local=vec3(q,.071*sin(phase)*walk.x);
       gl_Position=projectionMatrix*modelViewMatrix*vec4(p.x,.011,p.y,1.);
     }`,
   fragmentShader:`
     uniform float show;
     varying vec3 local;
     void main(){
       float y=local.y,x=local.x;
       float w=.24+.05*smoothstep(1.,1.48,y);
       float torso=length(vec2(x,y-clamp(y,1.,1.55)));
       float head=length(vec2(x,y-1.955));
       float legs=length(vec2(abs(x)-(.123+local.z)*(1.-y*.44),y-clamp(y,.0,1.)));
       float d=min(min(torso-w,head-.146),legs-.091);
       float penumbra=.055+max(0.,y)*.055;
       float a=1.-smoothstep(-penumbra,penumbra,d);
       gl_FragColor=vec4(.02,.031,.067,a*.47*show);
     }`
 }));
 const shadows=new T.Mesh(plane,shade);
 shadows.frustumCulled=false;root.add(shadows);
 // Compact only on visibility changes. Inflate by the entire projected
 // shadow, including the tallest walker's toes. Called after look/zoom.
 const sources=[pose,gait,...['cut','jacket','trousers','skin'].map(k=>g.attributes[k])];
 const selected=compactInstances(sources),count=selected.capacity,view=new View();
 root.updateWorldMatrix(true,false);
 function cull(t,camera){
   view.update(camera,1,root.matrixWorld);
   selected.reset();
   for(let i=0;i<count;i++){
     const j=i*4,travel=(t-84)*steps[j];
     const x=homes[j]+homes[j+2]*travel,z=homes[j+1]+homes[j+3]*travel;
     if(view.coverage(x,.73,z,-2.98)>=-2.98)selected.push(i)
   }
   const n=selected.commit();
   g.instanceCount=plane.instanceCount=n;
   people.visible=shadows.visible=n>0
 }
 return {count,cull,submitted:()=>g.instanceCount}
}

export function pariserPlatz(ctx,light,shadow,leaves,axis){
 const root=new T.Group(),show=U(0);
 root.rotation.y=axis;
 ctx.scene.add(root);
 park(ctx,root,leaves,light,show);
 surroundings(ctx,root,light,shadow,show);
 const crowd=visitors(ctx,root,light,show);
 const move=traffic(ctx,root,light,show);
 return {...crowd,set(t){
   show.value=smooth(77.99,79.08,t);
   root.visible=t>77.28;
   if(show.value>0)move(t)
 }}
}

// Traffic remains on the two western carriageways, behind the public
// square. The path is sampled from absolute time, including on reverse seek.
function traffic(ctx,root,light,show){
 const points=[],indices=[],colours=[],metal=[];
 const c=new T.Color(),p=new T.Vector3(),pose=new T.Object3D();
 function vertex(x,y,z,rgb){
   points.push(x,y,z);
   colours.push(...c.setHex(rgb).toArray());
   metal.push(+(rgb===0xffffff))
 }
 function body(rows,rgb){
   for(const [j,[y,a,b,w,k]] of rows.entries()){
     const q=points.length/3;
     for(const [x,z] of [[b,w-k],[b-k,w],[a+k,w],[a,w-k],[a,-w+k],[a+k,-w],[b-k,-w],[b,-w+k]])
       vertex(x,y,z,rgb);
     if(j)for(let i=0;i<8;i++){
       const u=q+i,v=q+(i+1)%8;
       indices.push(u-8,u,v-8,v-8,u,v)
     }
     if(j===rows.length-1)
       for(let i=1;i<7;i++)indices.push(q,q+i+1,q+i)
   }
 }
 body([[.018,-2.36,2.25,1.04,.28]],0x262524);
 body([[.158,-2.08,2.06,.798,.19],[.32,-2.24,2.21,.901,.19],[.76,-2.21,2.13,.916,.18],
   [.91,-2.03,1.22,.875,.15]],0xffffff);
 body([[.883,-1.74,1.19,.848,.112],[1.381,-1.157,.526,.739,.094]],0x233440);
 body([[1.351,-1.21,.581,.747,.093],[1.433,-1.103,.515,.688,.18]],0xffffff);
 const wheel=new T.CylinderGeometry(.325,.325,.206,10).rotateX(Math.PI*.5);
 for(const side of [-1,1]){
   for(const x of [-1.365,1.386]){
     const q=points.length/3;
     for(let i=0;i<wheel.attributes.position.count;i++){
       p.fromBufferAttribute(wheel.attributes.position,i);
       vertex(x+p.x,p.y+.335,p.z+.871*side,.091<Math.abs(p.z)&&Math.hypot(p.x,p.y)<.2?0x858889:0x151719)
     }
     for(const i of wheel.index.array)indices.push(i+q)
   }
   for(const back of [0,1]){
     const x=back?-2.22:2.156,z=.536*side,q=points.length/3;
     for(const y of [.551,.721])for(const w of [-.196,.196])vertex(x,y,z+w,back?0xb8220d:0xf1edcf);
     indices.push(q,q+1,q+3,q,q+3,q+2)
   }
 }
 wheel.dispose();
 const geo=ctx.own(new T.BufferGeometry());
 geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
 geo.setAttribute('color',new T.Float32BufferAttribute(colours,3));
 geo.setAttribute('metalPaint',new T.Float32BufferAttribute(metal,1));
 geo.setIndex(indices);geo.computeVertexNormals();
 const mat=light.surface({name:'Platz des 18. März / Straßenverkehr',roughness:.34,metalness:.22,
   shadow:false,wet:false,side:T.DoubleSide,vertexColors:true,
   vertexHeader:'attribute float metalPaint;',deform:'if(metalPaint<.5)tint=color.rgb;',
   uniforms:{show},fragmentHeader:'uniform float show;',paint:dissolve});
 const vehicles=[
   [47.1,-.217,4.7,0xdac6a0,1.13],[47.1,.145,4.7,0x26373e,1],
   [53.8,.29,-5.22,0x782922,.98],[53.8,-.102,-5.22,0x969da4,1.05],
   [-150,7,9,0xf5ebd1,1.14],[-101,-8,-8,0x253444,1.04],[-149,-4.7,-10,0xa9acb4,.98]
 ];
 const cars=ctx.own(new T.InstancedMesh(geo,mat,vehicles.length));
 cars.frustumCulled=false;root.add(cars);
 for(let i=0;i<vehicles.length;i++)cars.setColorAt(i,c.setHex(vehicles[i][3]));
 return t=>{
   for(let i=0;i<vehicles.length;i++){
     const [r,start,speed,,height]=vehicles[i];
     const dir=speed<0?Math.PI:0;
     if(r>0){
       const a=start+speed*(t-84)/r;
       pose.position.set(-7-r*Math.cos(a),0,r*Math.sin(a));
       pose.rotation.y=a-Math.PI*.5+dir
     }else{
       pose.position.set(r+speed*(t-84),0,start);
       pose.rotation.y=dir
     }
     pose.scale.y=height;pose.updateMatrix();
     cars.setMatrixAt(i,pose.matrix)
   }
   cars.instanceMatrix.needsUpdate=true
 }
}
