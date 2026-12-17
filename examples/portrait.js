import {
 BufferAttribute,BufferGeometry,Vector3,CatmullRomCurve3,Group,Mesh,ShaderMaterial,TextureLoader,SRGBColorSpace,DoubleSide,
 SphereGeometry,AgXToneMapping,PerspectiveCamera
} from 'three';
import {Stage,settled} from '../engine/runtime.js';
import {SunCache} from '../engine/sun.js';
import {SparseMorphs} from '../engine/morph.js';
import {ExpressionMixer,EyeAim,maskMorphs} from '../engine/face-motion.js';
import {PortraitLight,cornealEye} from '../engine/dermis.js';
import {earring} from './character.js';
import {stationside,pigment,finish,backlight} from './portrait-features.js';
import {irisDetail,eyeCorner,mouthLight,upperArcade} from '../engine/skin-detail.js';
import {stationWindow} from './portrait-window.js';
import {Encounter,PortraitOrbit,PortraitRig} from './portrait-performance.js';
import {portraitInput} from './portrait-input.js';
import {platformSound} from './portrait-sound.js';
import {deformSurface} from '../engine/sculpt.js';
import {groom} from './groom.js';
import {scalp} from './scalp.js';
import {knitFabric} from '../engine/knit.js';
import {HairMotion} from '../engine/hair-motion.js';
import {disposeTree} from '../engine/lifetime.js';
import {clamp,smooth} from '../engine/math.js';

const $=id=>document.getElementById(id);
const small=matchMedia('(max-width:680px),(pointer:coarse) and (max-height:600px)').matches||navigator.deviceMemory<=4;
const query=new URLSearchParams(location.search);
const cut=query.get('hair')==='crop'?'crop':'swept';
const low=query.has('low')||small&&!query.has('high');
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
function garment(light){
  const profile=[
   [.247,1.260,.167],[.23,1.377,.149],[.210,1.408,.126],[.186,1.425,.115],[.147,1.437,.106],
   [.109,1.452,.094],[.087,1.461,.091],[.079,1.471,.086],[.079,1.478,.085],[.076,1.489,.083],
   [.076,1.494,.083],[.075,1.502,.081],[.071,1.505,.078],[.066,1.502,.072],[.061,1.492,.067],[.052,1.486,.056],[.025,1.484,.025]
  ];
  const sections=new CatmullRomCurve3(profile.map(p=>new Vector3(...p))).getPoints(52);
  const P=[],T=[],I=[],count=128;
  let length=0;
  for(let i=0;i<sections.length;i++)for(let j=0;j<=count;j++){
    const {x:w,y:h,z:d}=sections[i],t=j/count*Math.PI*2;
    if(i&&j===0)length+=sections[i].distanceTo(sections[i-1]);
    const c=Math.cos(t),s=Math.sin(t),gain=smooth(0,1,(w-.062)/.128);
    const a=(.00023+.00137*gain)*Math.sin(t*23+h*82+.41*Math.cos(t*6))+(.00082+.00098*gain)*Math.sin(t*7+h*60);
    const y=h-.005*Math.cos(t*2)+.0023*Math.sin(t*4+h*4);
    P.push((w+a)*s,y,-.057+(d+a)*c+.012*clamp((1.45-y)*20));
    T.push(j/count,length);
    if(i&&j){const k=i*(count+1)+j;I.push(k-count-2,k-count-1,k,k-count-2,k,k-1)}
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new BufferAttribute(new Float32Array(P),3));
  geo.setAttribute('uv',new BufferAttribute(new Float32Array(T),2));geo.setIndex(I);geo.computeVertexNormals();
  const normals=geo.attributes.normal,n=new Vector3(),q=new Vector3();
  for(let i=0;i<sections.length;i++){
    const j=i*(count+1);
    n.fromBufferAttribute(normals,j).add(q.fromBufferAttribute(normals,j+count)).normalize();
    normals.setXYZ(j,n.x,n.y,n.z);normals.setXYZ(j+count,n.x,n.y,n.z)
  }
  const wool=knitFabric({},{stitches:[164,424],relief:.298,sheen:.014});
  const mat=new ShaderMaterial({name:'Merino',uniforms:{...light.uniforms,...wool.uniforms},defines:light.defines,side:DoubleSide,
   vertexShader:`varying vec3 posW,nrmW;varying vec2 mapUV;
   void main(){
     mapUV=uv;posW=(modelMatrix*vec4(position,1.)).xyz;nrmW=normalize(mat3(modelMatrix)*normal);
     gl_Position=projectionMatrix*viewMatrix*vec4(posW,1.);
   }`,
   fragmentShader:light.header+wool.fragmentHeader+`
    void main(){
      vec3 N=normalize(nrmW),V=normalize(cameraPosition-posW);
      vec3 G=N;
      float v=knitRib(mapUV,posW,N);
      vec3 dye=vec3(.007,.017,.024)*v;
      float shade=visibility(G);
      float key=max(.0,dot(N,mainDir)),edge=max(.0,dot(N,edgeDir));
      // A soft key and bounce from the backdrop fill the cloth terminator.
      vec3 light=mainLux*(key*.84+.16)*(.31+.69*shade)
                +edgeLux*(edge*.93+.07)+.94*indirect(N);
      // The turned lip on the inside of the collar sees little sky.
      float throat=smoothstep(.059,.086,length(posW.xz+vec2(.0,.057)));
      light*=mix(.22,1.,throat);
      gl_FragColor=vec4((dye+knitSheen(G,V))*light,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`});
  return new Mesh(geo,mat)
}
// The source brow targets extend to the crown. Attenuate only their
// distant scalp data in the cloned morph table, leaving the face untouched.
function pinScalp(morph){
  maskMorphs(morph,({y,z})=>{
    const top=smooth(0,1,(y-1.692)/.033);
    const side=smooth(0,1,(y-1.584)/.036)*smooth(0,1,(.034-z)/.018);
    return (1-top)*(1-side)
  })
}
async function loadHead(light,msaa,rim){
 const loader=new TextureLoader();
 async function tex(name,srgb=true){
   const t=await loader.loadAsync('./'+name+'.webp');t.flipY=false;
   if(srgb)t.colorSpace=SRGBColorSpace;
   return t
 }
 const raw=fetch('./face.bin').then(async r=>{
   if(!r.ok)throw Error('Missing model data');
   if(typeof DecompressionStream==='undefined')throw Error('DecompressionStream required');
   return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
 });
 let [data,bin,albedo,normalRoughness,white,iris,mouth]=await Promise.all([
   fetch('./face.json').then(r=>r.json()),raw,tex(low?'soft':'skin'),tex(low?'dermis512':'dermis1024',false),
   tex('white'),tex('iris'),tex('mouth')
 ]);
 const eyes={R:new Group(),L:new Group()},head=new Group(),morphs=[],items={};
 const materials={
   Skin:light.skin({albedo,normalRoughness,variation:pigment,attenuation:finish,
     bump:1.04,scatter:1,oil:.78,tint:[1.19,.932,.865]}),
   Mouth:light.eye({albedo:mouth,tint:[.65,.558,.51],gloss:.016}),
   Caruncle:light.eye({tint:[.214,.062,.047],gloss:.032}),
   Tearline:light.eye({cornea:true,gloss:.87})
 };
 // Anchor the wet margins and dental cavity in the rest pose.
 eyeCorner(materials.Caruncle,[.02184,1.63205]);
 mouthLight(materials.Mouth,[0,1.564,.045]);
 const jewel=earring(light),hinge=new Group();
 hinge.position.copy(jewel.children[1].position);
 for(const part of jewel.children)part.position.sub(hinge.position);
 hinge.add(jewel);
 head.add(eyes.L,eyes.R,hinge);
 const sphere=new SphereGeometry(.0135,48,32),cornea=cornealEye(light,{iris,sclera:white,tint:[.153,.531,1.63],radius:.472,pupil:.443,gloss:.73});
 irisDetail(cornea,{sweep:light.uniforms.rail});
 materials.Sclera=cornea;
 const view=([offset,bytes],T)=>new T(bin.slice(offset,offset+bytes));
 for(const part of data.parts){
   if(part.eye){
     if(part.mat==='Sclera'){
       eyes[part.eye].position.fromArray(part.offset).y-=.00135;
       eyes[part.eye].add(new Mesh(sphere,cornea))
     }
     continue
   }
   const g=new BufferGeometry();
   const pos=view(part.p,Float32Array),normal=part.m?new Int16Array(bin,part.n[0],part.n[1]/2):view(part.n,Int16Array);
   if(part.mat==='Skin')for(let i=0;i<pos.length;i+=3){
      const k=smooth(0,1,(1.493-pos[i+1])/.023);
      pos[i]*=1-.41*k;pos[i+2]=-.055+(pos[i+2]+.055)*(1-.28*k)
   }
   g.setAttribute('position',new BufferAttribute(pos,3));
   g.setAttribute('normal',part.m?new BufferAttribute(Float32Array.from(normal,x=>x/32767),3):new BufferAttribute(normal,3,true));
   g.setIndex(new BufferAttribute(view(part.i,Uint16Array),1));
   if(part.u)g.setAttribute('uv',new BufferAttribute(view(part.u,part.wide?Float32Array:Uint16Array),2,!part.wide));
   if(part.t)g.setAttribute('tangent',new BufferAttribute(view(part.t,Int16Array),4,true));
   if(part.a)g.setAttribute('ambient',new BufferAttribute(view(part.a,Uint8Array),1,true));
   if(part.mat==='Skin'||part.mat==='Mouth')deformSurface(g,stationside);
   if(part.m){
      const [a,b]=part.m;morphs.push(new SparseMorphs(g,bin.slice(a,a+b),{partial:part.mat==='Mouth'}));
      if(part.mat==='Skin')pinScalp(morphs.at(-1));
      if(part.mat==='Mouth'){
        // Separate the upper arch using the authored open-jaw target.
        const upper=upperArcade(morphs.at(-1),1);
        g.setAttribute('arcade',new BufferAttribute(upper,1));
        for(let i=0;i<upper.length;i++)if(upper[i]){
          const j=3*i;
          pos[j+1]-=.00051*smooth(0,1,(pos[j+2]-.047)/.019)
        }
        morphs.at(-1).position.array.set(pos)
      }
      g.computeBoundingSphere();g.boundingSphere.radius+=.05
   }
   const obj=new Mesh(g,materials[part.mat]);items[part.mat]=obj;
   head.add(obj);
 }

 // setHair survives the loader. Do not retain the unpacked copy
 // of either morph buffer through the enclosing function scope.
 bin=null;
 const skin=items.Skin.geometry,options={count:low?7200:14900,msaa};
 // Both cuts use exactly the same rest pose and share geometry for the
 // animated head. Store only a second set of guides, density and root mask.
 const second=cut==='swept'?'crop':'swept';
 const spare=scalp(skin,light,{...options,cut:second});
 const spareMask=skin.attributes.hairMask.array;
 const fuzz=groom(skin,light,{...options,cut});
 const mask=skin.attributes.hairMask;
 const cuts={[cut]:[fuzz.cap,mask.array.slice()],[second]:[spare,spareMask]};
 const bindLocks=backlight(materials.Skin,rim,fuzz.cap);
 const motion=new HairMotion(spare,fuzz.cap);
 motion.enabled=!query.has('stillHair');
 spare.visible=false;head.add(spare,fuzz.cap,fuzz.brow);
 function setHair(id){
   const next=cuts[id];if(!next||next[0]===fuzz.cap)return;
   fuzz.cap.visible=false;
   fuzz.cap=next[0];fuzz.cap.visible=true;
   bindLocks(fuzz.cap);
   mask.array.set(next[1]);mask.needsUpdate=true
 }
 const pivot=new Group();pivot.position.set(0,1.548,-.046);
 head.position.copy(pivot.position).negate();pivot.add(head);
 return {pivot,eyes,morphs,fuzz,motion,head,items,materials,hinge,names:data.names,setHair,second}
}
const frameDistance=.787,frameAngle=-.352,framePitch=.059;
async function main(){
 const camera=new PerspectiveCamera(16,1,.025,6);
 const adaptive=!query.has('fixed');
 // Start high-density phones above CSS resolution. Stage applies its
 // multiplier after the area cap, so reserve that factor on resize.
 const narrow=adaptive&&low&&Math.min(innerWidth,innerHeight)<=600;
 const scale=narrow?clamp(devicePixelRatio,1,(navigator.deviceMemory??8)<=2?1.25:1.6):1;
 const maxPixels=scale>1?921600/(scale*scale):2073600;
 const stage=new Stage({canvas:$('view'),camera,continuous:false,offscreen:true,measure:true,adaptive,antialias:!low,linear:false,scale,maxScale:scale,maxPixels});
 const {scene,renderer}=stage;
 // Stage resets counters once per draw so the panel includes both depth maps.
 renderer.info.autoReset=false;
 renderer.toneMapping=AgXToneMapping;renderer.toneMappingExposure=1.08;
 const root=new Group(),target=new Vector3(0,1.6,.01);
 const shadow=stage.own(new SunCache({size:low?512:1024,depth:.91,span:.436,bias:low?.00134:.00094,interval:Infinity,penumbra:query.has('plain')?0:.238,maxRadius:low?8:15}));
 const light=new PortraitLight({shadow,size:.108,softness:low?2.36:4.7});
 light.uniforms.rail={value:new Vector3()};
 const rim=stage.own(new SunCache({size:low?320:640,span:.386,depth:.91,bias:low?.00225:.00141,interval:Infinity}));
 const face=await loadHead(light,renderer.getContext().getContextAttributes().antialias,rim);
 const shirt=garment(light),back=stationWindow(low,stage);
 shadow.cast(face.items.Skin);shadow.cast(shirt);
 root.add(face.pivot,shirt);scene.add(root,back);
 const key=light.uniforms,eyes=Object.values(face.eyes),both=face.morphs;
 const sound=stage.own(platformSound($('sound')));
 let animated=!reduced;
 const obj=window.portrait={stage,face,light,back,low,root,shirt,shadow,sound,pose:0,freeze:reduced,
   spin:false,gaze:!reduced,surface:true,yaw:frameAngle,pitch:framePitch,distance:frameDistance,mode:0,clock:0};
 let angle=obj.yaw,tilt=obj.pitch,zoom=obj.distance,x=0,y=0;
 const expressions=new ExpressionMixer(face.names.length,{rates:{5:7.3,12:7.3,17:0,20:7.3}});
 const {weights}=expressions,goals=new Float32Array(weights.length),act=new Encounter();
 const gaze=new EyeAim(face.head,eyes,{toe:.037,lens:face.materials.Sclera.uniforms.lens.value,
   corner:face.items.Caruncle,tearline:face.items.Tearline});
 const orbit=new PortraitOrbit(),rig=new PortraitRig(key,back.material.uniforms.theme.value);
 function theme(idx){
   rig.select(idx,obj.freeze||reduced);obj.mode=idx;shadow.invalidate();stage.request()
 }
 function setPose(p){
   obj.pose=p;stage.request();
   for(const a of document.querySelectorAll('[data-pose]'))a.setAttribute('aria-pressed',+a.dataset.pose===p)
 }
 const pointer={x:0,y:0},aim=new Vector3();
 const number=new Intl.NumberFormat('de-DE');
 let textTime=-1;
 function animate(dt){
   const simulate=obj.freeze?0:dt;
   obj.clock+=simulate;
   const t=obj.clock;
   obj.yaw=orbit.step(simulate,obj.yaw,obj.spin);
   const v=Math.exp(-dt*12);
   angle=obj.yaw+(angle-obj.yaw)*v;tilt=obj.pitch+(tilt-obj.pitch)*v;
   zoom=obj.distance+(zoom-obj.distance)*v;
   const a=1.536*clamp(zoom,.25,1.45)*Math.max(1,.689/camera.aspect);
   const c=clamp(frameDistance-zoom,0,.50);
   const shift=.018*smooth(0,1,(camera.aspect-.8)/.8)*smooth(0,1,(zoom-.37)/.34);
   target.set(shift,1.613+c*.012,.026);
   act.step(t,dt,obj.pose,!animated,goals);
   sound.step(act.age);
   const {age:arrival,glow,blink,breath}=act;
   back.frame(camera.aspect,angle,tilt,zoom,t,arrival,glow);
   rig.step(simulate,glow);
   camera.position.set(a*Math.sin(angle)*Math.cos(tilt),a*Math.sin(tilt),a*Math.cos(angle)*Math.cos(tilt)).add(target);
   camera.lookAt(target);
   const pivot=face.pivot;
   const catchup=-Math.expm1(-dt*14);
   const prevX=x,prevY=y;
   x+=(clamp(obj.gaze?pointer.x:0,-1,1)-x)*catchup;
   y+=(clamp(obj.gaze?pointer.y:0,-1,1)-y)*catchup;
   pivot.position.y=1.548+breath;
   shirt.position.y=breath*.8;
   shirt.rotation.y=act.yaw*.21;
   pivot.rotation.set(act.nod-y*.097,x*.109+act.yaw,act.roll);
   face.hinge.rotation.set(-pivot.rotation.x*.87,act.tip,-act.roll+act.tip);
   if(face.motion.enabled){
     if(simulate&&act.draft)face.motion.gust(.96);
     face.motion.breeze=.027+.32*glow;
     face.motion.step(simulate,pivot)
   }
   if(obj.gaze){
     // Aim both optical axes at one world point. Transform it only once
     // after head motion so the vergence also holds during zoom and tilt.
     aim.set(a*(x*.238+act.lookX),a*(y*.138+act.lookY+.006),0);
     aim.applyQuaternion(camera.quaternion).add(camera.position);
   }else aim.set(0,1.612,4);
   gaze.aim(aim,!obj.gaze);
   goals[17]=blink;
   const settling=expressions.step(dt,goals)||act.settling;
   key.rail.value.set((arrival-1.18)*.199,glow,clamp(weights[5]*1.55+weights[20]*.79,0,1));
   const changed=both[0].apply(weights);
   if(changed)face.fuzz.refresh(blink);
   both[1].apply(weights);
   if(changed||simulate>0&&animated||Math.abs(prevX-x)+Math.abs(prevY-y)>.0000001)shadow.invalidate();
   if(!obj.freeze||settling||Math.abs(x-(obj.gaze?pointer.x:0))+Math.abs(y-(obj.gaze?pointer.y:0))>.0001||
        Math.abs(angle-obj.yaw)+Math.abs(tilt-obj.pitch)+Math.abs(zoom-obj.distance)>.00001)stage.request();
   // A dimmer fill opens the pupil. Keep the real blink response on both
   // moist margins so the glint dies away before each thin mesh disappears.
   gaze.respond(dt,blink,obj.mode===0?.428:obj.mode===1?.441:.488,reduced||obj.freeze);
   if(stage.frame>1&&stage.time-textTime>.29){
     textTime=stage.time;
     const m=stage.report();
     $('rate').textContent=m.fps>0?m.fps.toFixed(1)+' FPS':'Live';
     if(!$('data').hidden)$('data').textContent=`${m.width} × ${m.height} px\n${number.format(m.triangles)} Dreiecke\n${m.draws} Aufrufe\n${face.names.length} Gesichtsformen\n${face.fuzz.cap.geometry.instanceCount} Haarbüschel\nGPU ${m.gpu?.mean?.toFixed(2)??'…'} ms`
   }
 }
 const center=new Vector3(0,1.586,-.023);
 stage.onActivity=active=>sound.pause(!active||obj.freeze);
 stage.onContext=lost=>{if(!lost){renderer.info.autoReset=false;shadow.invalidate();rim.invalidate()}};
 stage.use(()=>{
   if(shadow.update(renderer,scene,key.mainDir.value,center,obj.clock))rim.invalidate();
   rim.update(renderer,scene,key.edgeDir.value,center,obj.clock)
 });
 stage.step=animate;
 for(const el of document.querySelectorAll('[data-pose]'))el.onclick=()=>setPose(+el.dataset.pose);
 const wake=()=>stage.request();
 document.addEventListener('click',wake);
 const switchCut=$('hair');
 function switchHair(name,persist=true){
   face.setHair(name);obj.hair=name;
   switchCut.textContent=name==='crop'?'Zurückgekämmt':'Kurzlocken';
   if(persist){
     const q=new URL(location.href);
     if(name==='crop')q.searchParams.set('hair','crop');else q.searchParams.delete('hair');
     try{history.replaceState(history.state,'',q.href)}catch{}
   }
   textTime=-1;stage.request()
 }
 switchCut.title='Frisur wechseln';
 switchCut.onclick=()=>switchHair(obj.hair==='crop'?'swept':'crop');
 switchHair(cut,false);
 $('key').onclick=()=>theme((obj.mode+1)%rig.count);
 $('closeup').onclick=()=>{obj.distance=obj.distance<.62?frameDistance:.465;$('closeup').setAttribute('aria-pressed',obj.distance<.62)};
 for(const id of ['spin','surface','gaze']){
   const b=$(id);b.setAttribute('aria-pressed',obj[id]);b.onclick=()=>{
     obj[id]=!obj[id];b.setAttribute('aria-pressed',obj[id]);
     if(id==='surface'){
       const q=face.materials.Skin.uniforms;
       q.oil.value=obj.surface?.78:.08;q.complexion.value.x=obj.surface?1.04:0;
       q.scatter.value=obj.surface?1:0
     }
   }
 }
 const gust=$('gust');
 gust.disabled=obj.freeze||query.has('stillHair');
 function arrive(){
   if(obj.freeze)return;
   if(face.motion.enabled)face.motion.gust(1);
   act.arrive(obj.clock);stage.request()
 }
 gust.onclick=arrive;
 function gustKey(e){
   if(e.code==='KeyW'&&!e.repeat&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&!gust.disabled)gust.click()
 }
 document.addEventListener('keydown',gustKey);
 function toggle(){
   obj.freeze=!obj.freeze;
   if(!obj.freeze)animated=true;
   sound.pause(obj.freeze||stage.hidden||stage.outside||stage.lost);
   gust.disabled=obj.freeze||query.has('stillHair');
   stage.request();$('hold').textContent=obj.freeze?'Weiter':'Pause'
 }
 $('hold').onclick=toggle;
 if(reduced)$('hold').textContent='Weiter';
 $('fps').onclick=()=>{textTime=-1;$('data').hidden=!$('data').hidden;$('fps').setAttribute('aria-expanded',!$('data').hidden)};
 $('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();
 $('home').onclick=()=>{
   obj.distance=frameDistance;obj.yaw=frameAngle;obj.pitch=framePitch;obj.spin=false;
   $('spin').setAttribute('aria-pressed',false);$('closeup').setAttribute('aria-pressed',false);
   pointer.x=pointer.y=0;face.motion.reset();setPose(0);theme(0)
 };
 obj.theme=theme;obj.setPose=setPose;obj.weights=weights;obj.pointer=pointer;
 stage.own(portraitInput(obj,{spin:$('spin'),arrive,closeup:$('closeup'),hold:$('hold'),home:$('home')}));
 stage.own({dispose:()=>disposeTree(root,{detach:false})});
 const leave=e=>{if(!e.persisted)obj.dispose()};
 obj.dispose=()=>{
   if(stage.disposed)return;
   document.removeEventListener('click',wake);document.removeEventListener('keydown',gustKey);
   removeEventListener('pagehide',leave);
   for(const button of document.querySelectorAll('button'))button.onclick=null;
   stage.dispose();scene.clear()
 };
 addEventListener('pagehide',leave);
 animate(.05);await stage.warmup();
 face.setHair(face.second);stage.draw();face.setHair(cut);stage.draw();await settled(renderer);stage.stats.reset();
 $('state').hidden=true;stage.start();obj.ready=true
}
main().catch(e=>{console.error(e);$('state').textContent='Das Porträt benötigt WebGL 2 und einen aktuellen Browser. '+e.message});
