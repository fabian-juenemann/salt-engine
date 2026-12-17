import {
  Color, DirectionalLight, DoubleSide, FogExp2, Group, HemisphereLight,
  MeshLambertMaterial, PerspectiveCamera, Quaternion,
  Scene, Shape, ShapeGeometry, SRGBColorSpace, WebGLRenderer
} from 'three';
import {SurfaceContacts} from '../engine/surface-contacts.js';
import {Input, defaultBindings} from '../engine/input.js';
import {Walk, WalkWorld} from '../engine/walk.js';
import {Hands} from '../engine/interaction.js';
import {Portal} from '../engine/portal.js';
import {NavGrid} from '../engine/navigation.js';
import {Mixer} from '../engine/audio.js';
import {Soundscape} from '../engine/soundscape.js';
import {synthesize} from '../engine/synthesis.js';
import {ResolutionBudget} from '../engine/runtime.js';
import {memoryOf} from '../engine/lifetime.js';
import {compileForTarget,releaseForLoss,trackForLoss} from '../engine/context.js';
import {FrameAudit} from '../engine/frame-audit.js';
import {
  bone,brass,bronze,clamp,clearShapes,cos,edge,grain,height,kernel,pi,random,
  shoulder,sin,teal,turn,vec,width
} from './portal-art.js';
import {Inventory} from './portal-shelf.js';
import {fittings} from './portal-light.js';
import {station,entryDistance,models,shelf} from './portal-layout.js';
import {palace} from './portal-palace.js';
import {harbour} from './portal-fjord.js';

const $=id=>document.getElementById(id);
const names=['Sonnenhof','Windsteg'];
// Match the visible and pickable surface to the curved frame. Portal still
// crops conservatively to its bounding rectangle. The spring line is higher
// than the walking capsule, so its horizontal crossing test stays exact.
function arch(){
  const path=new Shape();
  path.moveTo(-edge,-height/2);path.lineTo(edge,-height/2);
  for(let i=0;i<=64;i++){
    const a=pi*i/64;
    path.lineTo(edge*cos(a),shoulder-height/2+edge*sin(a))
  }
  path.closePath();
  return new ShapeGeometry(path)
}

function courtyard(sea,noise,plain,low,inventory){
  const scene=new Scene(),world=new WalkWorld({surface:sea?'wood':'stone'});
  const grid=new NavGrid({width:140,depth:140,x:-7,z:-1,cellSize:.1,radius:.24});
  const anchor=new Group(),rng=random(sea?381:64);
  const contacts=new SurfaceContacts({width:384,height:384,min:[-7,-1],max:[7,13]});
  const mask=contacts.texture,dark=contacts.dark.bind(contacts);
  const states={sea,orb:{value:vec(0,-100,0)},pulse:{value:0},time:{value:0},travel:{value:-4}};
  const limit=sea?3.4:5.6,end=sea?9.5:11.2;
  const pedestal=sea?vec(-1.08,0,3.45):vec(station[0],0,station[1]);
  function block(x,z,w,d,ao=true){
    const id=world.size,lo=x-w/2,hi=x+w/2,near=z-d/2,far=z+d/2;
    world.block(id,{min:[lo,-1,near],max:[hi,5,far]},'stone');
    grid.block(id,{minX:lo,maxX:hi,minZ:near,maxZ:far});
    if(ao)dark(x,z,w,d)
  }
  anchor.position.y=height/2;scene.add(anchor);
  scene.fog=new FogExp2(sea?0x315879:0xf9d9ba,sea?.0147:.017);
  const sun=new DirectionalLight(sea?0x86c8f9:0xffe6bf,sea?1.27:3.26);
  sun.position.set(sea?-6:6.34,sea?7.2:10,sea?10.3:10.1);sun.target.position.set(0,0,4.7);
  scene.add(sun,sun.target,new HemisphereLight(sea?0x82bded:0xc2e2f6,sea?0x497699:0xf49159,sea?.74:1.04));
  const room={...states,scene,world,grid,anchor,sun,contacts,mask,plain,pedestal,block,dark,rng,epoch:1};
  fittings(room,inventory,noise,low);
  const b=room.batch,floor=sea?room.part('deck'):room.part('marble','floor');
  for(const s of [-1,1]){
    block(s*(limit+.22),end/2,.48,end+1,!sea);
    block(s*(edge+3),-.12,6,.6)
  }
  block(0,end+.17,2*limit+.5,.4,!sea);
  if(sea){
    for(let i=0;i<48;i++){
      const rise=i<30?0:Math.min(3,1+Math.floor((i-30)/3))*.145;
      const seam=i%4===0?-1.731:i%4===2?1.731:0;
      const spans=seam?[[-3.4,seam],[seam,3.4]]:[[-3.4,3.4]];
      for(const [a,b] of spans){
        const shade=new Color(0xfffaf3).multiplyScalar(.82+.24*rng());
        const h=.181+rng()*.003;
        floor.soft(shade,(a+b)*.5,rise-h*.5,i*.2+.1,b-a-.007,h,.195,.0055)
      }
      const iron=room.part('bronze');
      for(const s of [-1,1])for(const x of [1.73,3.25]){
        const shift=seam===s*x?.052:0;
        iron.post(0x513b2b,s*x+shift,rise+.001,i*.2+.087,.012,.003,1,7)
      }
    }
    for(let i=0;i<3;i++)world.block('step'+i,{min:[-3.4,-1,6+i*.6],max:[3.4,(i+1)*.145,9.6]},'wood')
  }else{
    floor.box(0xffffff,0,-.116,5.6,11.2,.232,11.2);
    const trim=room.part('bronze');
    for(const s of [-1,1]){
      trim.box(0xffdb94,s*1.09,.002,5.6,.026,.004,11.2);
      trim.box(0xbb966f,s*1.14,.001,5.6,.061,.003,11.2)
    }
    for(let i=0;i<5;i++){
      const z=1.12*(i+1);
      trim.box(0xeebb86,0,.003,z,.083,.005,.083,0,.785)
    }
  }
  block(pedestal.x,pedestal.z,.69,.69,false);
  dark(pedestal.x,pedestal.z,.954,.954,.93,true);
  if(sea)harbour(room,noise,low);else palace(room,noise,low);
  stand(room,pedestal);
  room.build();
  room.probe.exclude(room.dust.mesh);
  if(sea)room.probe.exclude(room.burst.mesh);
  return room
}

function stand(room,p){
  const {x,z}=p,b=room.batch,metal=room.part('bronze'),patina=room.part('patina');
  b.post(0xe4c89e,x,.074,z,.472,.148,.95,36);
  metal.post(0xb49675,x,.145,z,.408,.044,.98,36);
  patina.post(0x9ccbcb,x,.545,z,.37,.784,.85,36);
  for(let i=0;i<28;i++){
    const a=turn*i/28;
    metal.link(0x977044,vec(x+.367*sin(a),.18,z+.367*cos(a)),vec(x+.312*sin(a),.916,z+.312*cos(a)),.016,.86,6)
  }
  metal.post(0xffdea6,x,.939,z,.37,.041,1.06,36);
  b.post(bone,x,.993,z,.413,.084,.945,36);
  metal.post(0x755349,x,1.047,z,.249,.025,1,36);
  metal.ring(0xffdea6,x,1.063,z,.246,.024,pi/2);
  for(let i=0;i<16;i++){
    const a=turn*i/16;
    metal.box(0x662f18,x+.319*sin(a),1.037,z+.319*cos(a),.013,.005,i%4?.032:.081,0,a)
  }
}

// The shore is a source in the second world. In the yard, first unfold it into
// yard coordinates, then bend its last audible leg through the doorway.
function acoustics(rooms,camera,notify){
  let mixer,ambience,active=false,busy=false,closed=false,stopped=false,powered=false,rotor;
  const water={position:vec(),volume:1.12,refDistance:5,rolloff:1.05,loop:true,fade:.35};
  const wind={position:vec(),volume:.73,refDistance:4,rolloff:.96,loop:true,fade:.4};
  const spring={position:vec(),volume:.81,pitch:1.41,refDistance:2.56,rolloff:1.18,loop:true,fade:.38};
  const surf=vec(-4.4,.15,4.91),hub=rooms[1].wheel.position,pool=vec(0,.957,10.18);
  const returnVia={position:rooms[1].anchor,open:.78};
  const via={position:rooms[0].anchor,open:.93};
  const button=$('sound');
  function place(id,spinning){
    powered=spinning;
    for(const [src,pos] of [[water,surf],[wind,hub]]){
      if(id)src.position.copy(pos);else rooms[1].gate.point(pos,src.position);
      src.portal=id?null:via
    }
    if(id)rooms[0].gate.point(pool,spring.position);else spring.position.copy(pool);
    spring.portal=id?returnVia:null;
    if(!ambience?.running||mixer.paused)return;
    if(powered&&!rotor?.active)rotor=ambience.emit('wheel',wind);
    if(!powered&&rotor){rotor.stop(.32);rotor=null}
    mixer.environment(id?.042:.19)
  }
  async function toggle(id){
    if(closed||busy||stopped)return;
    if(active){
      active=false;mixer.mute(true).pause(true)
    }else{
      busy=true;
      try{
        if(!mixer){
          mixer=new Mixer({volume:.38,maxVoices:16});
          ambience=new Soundscape(mixer,{id:'coast',material:'stone',seed:284});
          ambience.update(0,{listener:camera})
        }
        mixer.pause(false).mute(false);
        if(!await mixer.unlock()||!await ambience.start())throw Error('Sound unavailable');
        if(closed)return;
        if(!mixer.has('shore')){
          mixer.add('shore',synthesize(mixer.context,{kind:'water',seconds:5.7,seed:87}));
          mixer.add('wheel',synthesize(mixer.context,{kind:'wind',seconds:3.64,seed:960}));
          mixer.add('sunrise',synthesize(mixer.context,{kind:'cue',notes:[48,55,62,64,[67,71],74,[76,79]],voice:'bell',bpm:132,beats:.5}));
          mixer.add('open',synthesize(mixer.context,{kind:'cue',notes:[72,79,84],voice:'pluck',bpm:146,beats:.5}));
          mixer.add('arch',synthesize(mixer.context,{kind:'wind',seconds:1.55,seed:572}));
          mixer.add('handle',synthesize(mixer.context,{kind:'contact',material:'metal',size:.72,seed:38}));
          mixer.add('spring',synthesize(mixer.context,{kind:'water',seconds:4.15,density:.94,seed:278}));
          place(id,powered);
          ambience.emit('shore',water);ambience.emit('spring',spring)
        }
        active=true;place(id,powered);mixer.pause(stopped)
      }catch{
        ambience?.dispose();mixer?.dispose();ambience=mixer=rotor=null;
        if(!closed)notify('Raumklang ist hier nicht verfügbar.')
      }finally{busy=false}
    }
    button.setAttribute('aria-pressed',String(active));button.title=active?'Ton ausschalten':'Raumklang einschalten'
  }
  return {
    toggle,place,
    step(surface,side,w){
      if(!active)return;
      const p=w.feet.clone(),s=side==='left'?-.155:.155;
      p.x+=s*cos(w.yaw);p.z-=s*sin(w.yaw);
      ambience.step({material:surface,strength:.37,position:p})
    },
    crossing(id){
      if(active)ambience.emit('arch',{position:rooms[id].anchor,volume:.76,pitch:id?.88:1.12,refDistance:2.5})
    },
    contact(point,taken,onPier){
      if(!active)return;
      ambience.emit('handle',{position:point,volume:.24,pitch:taken?1.31:.87,refDistance:2.5});
      if(taken)ambience.emit('open',{position:point,volume:.27,refDistance:2.5});
      else if(onPier)ambience.emit('sunrise',{position:hub,volume:.61,refDistance:8})
    },
    update(dt,id){
      if(active)ambience.update(dt,{listener:camera,material:id?'wood':'stone',wind:id?.17:.05})
    },
    pause(flag){
      stopped=flag;
      if(active)mixer.pause(flag)
    },
    report(){return {active,through:!!water.portal,steps:ambience?.steps??0,emitters:ambience?.report().emitters??0}},
    dispose(){closed=true;ambience?.dispose();mixer?.dispose()}
  }
}

async function walkthrough(){
  const startup={entry:performance.now()};
  const view=$('view'),main=view.parentNode,notice=$('notice');
  const low=Math.min(innerWidth,innerHeight)<600||(navigator.deviceMemory??8)<=4;
  const renderer=new WebGLRenderer({canvas:view,antialias:true,alpha:false});
  renderer.info.autoReset=false;
  const hooks=new AbortController(),inventory=new Inventory();
  const buttons=document.querySelectorAll('button');
  for(const button of buttons)button.disabled=true;
  const cancel=event=>{if(!event.persisted){hooks.abort();inventory.dispose()}};
  window.addEventListener('pagehide',cancel,{signal:hooks.signal});
  let done=0;
  const total=Object.keys(shelf).length+Object.keys(models).length+1;
  try{
    await inventory.load(renderer,low,hooks.signal,()=>{
      notice.textContent='Sonnenhof wird aufgebaut … '+Math.round(100*++done/total)+' %'
    });
    notice.textContent='Licht wird berechnet …'
  }catch(error){
    inventory.dispose();renderer.dispose();
    if(hooks.signal.aborted)return null;
    notice.textContent='Die lokale Bibliothek konnte nicht geladen werden.';
    throw error
  }
  if(inventory.closed){renderer.dispose();return null}
  startup.shelf=performance.now();
  // Stay below the 22 mm crossing tolerance. Distant depth is resolved by
  // the cropped, oblique projection of the remote scene.
  const camera=new PerspectiveCamera(59,1,.012,138);
  const controls=new Input(view,{touch:'split',hover:false,bindings:{
    ...defaultBindings,left:['KeyA','PadAxis0-','TouchX-'],right:['KeyD','PadAxis0+','TouchX+'],
    forward:['KeyW','PadAxis1-','TouchY-'],back:['KeyS','PadAxis1+','TouchY+'],
    lookLeft:[...defaultBindings.lookLeft,'ArrowLeft'],lookRight:[...defaultBindings.lookRight,'ArrowRight'],
    lookUp:[...defaultBindings.lookUp,'ArrowUp'],lookDown:[...defaultBindings.lookDown,'ArrowDown'],
    use:['KeyE','Enter','Space','PadButton0']
  }});
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const on=(obj,name,fn)=>obj.addEventListener(name,fn,{signal:hooks.signal});
  const map=grain(),plain=new MeshLambertMaterial({vertexColors:true,side:DoubleSide});
  const rooms=[courtyard(false,map,plain,low,inventory),courtyard(true,map,plain,low,inventory)];
  startup.rooms=performance.now();
  if(rooms[1].loading){
    rooms[1].releaseRange=await rooms[1].loading;
    rooms[1].loading=null
  }
  startup.landscape=performance.now();
  const holding=new Scene(),socket=new Group();
  holding.add(camera,new HemisphereLight(0xfff0d7,0xf2bb85,1.84));
  const top=new DirectionalLight(0xffefcf,2.4);top.position.set(-4,8,-2);holding.add(top);
  camera.add(socket);
  const solar=kernel(rooms[0].scene,map),{ball,shell}=solar;
  for(const room of rooms)room.probe.exclude(ball);
  rooms[1].mirror.exclude(ball);
  const hands=new Hands({right:socket},{world:null}).add(ball);
  clearShapes();
  let id=0,room=rooms[0],ballAt=0,carriedFrom=0,walk,last,paused=false,lost=false,disposed=false;
  let frames=0,firstDrawMS=0,request=0,hops=0,clock=0,guide=null,lifting=null,expire=0,spin=0;
  let monitor,fixed=false,prepared=false,generation=0;
  const sea=rooms[1],meter=new FrameAudit(4800);
  let budget=new ResolutionBudget({target:38,minScale:.64}),drawScale=1,actualTime=0;
  let draws=0,triangles=0,oldYaw=0,oldPitch=0,inserted=-Infinity;
  const credits=$('credits');
  $('credit').hidden=!inventory.complete;
  const live=()=>prepared&&!paused&&!lost&&!document.hidden&&!disposed&&!credits.open;
  const message=(text,ms=2500)=>{
    notice.textContent=text;notice.hidden=!text;expire=performance.now()+ms
  };
  const audio=acoustics(rooms,camera,message);
  const speed=2.24,turnSpeed=2.73;
  for(let i=0;i<2;i++){
    const r=rooms[i],other=rooms[1-i];
    r.gate=new Portal({
      // Only the projected opening allocates pixels. Keep one texel per
      // output pixel close to the rim so crossing has no sharpness jump.
      entry:r.anchor,exit:other.anchor,size:[width,height],width:1920,height:1920,
      resolution:low?1:1.08,exclude:[other.anchor],fallback:0xc2ded3
    });
    r.gate.mesh.geometry.dispose();r.gate.mesh.geometry=arch();
    r.gate.mesh.renderOrder=-4;
    r.gate.target.texture.colorSpace=SRGBColorSpace;
    r.walk=new Walk(camera,{world:r.world,feet:{x:0,z:3},radius:.244,eyeHeight:1.602,
      speed,runSpeed:3.74,turnSpeed,bob:.018,stepLength:.736,lean:.029,
      sensitivity:low?.0057:.0039,onStep:audio.step,reducedMotion:motion.matches})
  }
  window.removeEventListener('pagehide',cancel);
  const task=$('task'),hint=$('hint'),visit=$('visit'),take=$('take'),pause=$('pause'),route=$('route');
  const caption=(element,value)=>{if(element.textContent!==value)element.textContent=value};
  const focus=()=>view.focus({preventScroll:true});
  const holdingBall=()=>hands.held('right')===ball;
  const canReach=()=>walk.feet.distanceToSquared(room.pedestal)<2.79**2;
  const marker=vec(),source=vec(),destination=vec();
  const screenSize=vec(),lastProjection=vec(99,99,99);
  function resize(){
    const w=view.clientWidth,h=view.clientHeight;
    if(!w||!h)return;
    drawScale=fixed?1:budget.scale;
    if(fixed){
      const [width,height]=globalThis.__engineMeter?.fit?.(w,h)??(w>=h?[1920,1080]:[1080,1920]);
      renderer.setPixelRatio(1);renderer.setSize(width,height,false);
      camera.aspect=width/height
    }else{
      const pixelRatio=drawScale*Math.min(devicePixelRatio,low?1.8:1.45,Math.sqrt((low?720000:1890000)/(w*h)));
      renderer.setPixelRatio(pixelRatio);renderer.setSize(w,h,false);
      camera.aspect=w/h
    }
    camera.fov=Math.max(59,Math.min(111,Math.atan(.735/camera.aspect)*360/pi));
    camera.updateProjectionMatrix();screenSize.set(w,h,Math.tan(camera.fov*pi/360));
    socket.position.set(Math.min(.55,.54*camera.aspect*screenSize.z),-.834*screenSize.z,-1.045);
    lastProjection.z=99;
    for(const r of rooms)r.gate.invalidate()
  }
  function status(){
    const held=holdingBall(),next=id?'Zum Hof':'Zum Steg';
    const available=held||ballAt===id;
    const label=held?'Kugel einsetzen':'Kugel nehmen';
    caption($('number'),'0'+(id+1));caption($('place'),names[id]);
    caption(task,held?(id?'Setze die Kugel in den Sockel am Steg.':'Trag die Kugel durch das Portal.') :
      ballAt===1?(id?'Die Kugel treibt das Windrad an.':'Das Windrad am Steg dreht sich.') :
      id?'Hol die Kugel aus dem Sonnenhof.':'Bring die Kugel zum Windrad am Steg.');
    caption(take.firstElementChild.nextElementSibling,!available?'Zur Kugel':canReach()?label:'Zum Sockel');
    caption(visit.firstElementChild,guide?'Anhalten':next);visit.classList.toggle('stop',!!guide);
    caption(route,guide?'Geführter Weg':'' );
    if(hint.getAttribute('aria-label')!==label)hint.setAttribute('aria-label',label);
    let shown=live()&&available&&canReach()&&!guide&&!lifting&&(!held||id!==carriedFrom)&&
      walk.feet.distanceToSquared(room.pedestal)>.6;
    if(shown){
      marker.copy(room.pedestal);marker.y=held?1.16:1.585;marker.project(camera);
      const x=(marker.x+1)*screenSize.x*.5,y=(1-marker.y)*screenSize.y*.5-48;
      shown=marker.z<1&&marker.z>-1&&x>30&&x<screenSize.x-30&&y>27&&y<screenSize.y-32;
      if(shown&&(Math.abs(x-lastProjection.x)>.2||Math.abs(y-lastProjection.y)>.2||lastProjection.z===99)){
        hint.style.transform='translate('+Math.round(x-22)+'px,'+Math.round(y-22)+'px)';
        lastProjection.set(x,y,0)
      }
    }
    if(hint.hidden===shown)hint.hidden=!shown
  }
  function dock(r){
    ball.position.copy(r.pedestal);ball.position.y=1.305;ball.quaternion.identity()
  }
  function interact(){
    if(!live()||lifting)return;
    if(!holdingBall()&&ballAt!==id){travel();return}
    if(!canReach()){approach();return}
    guide=null;
    const taking=!holdingBall();
    if(taking){carriedFrom=id;hands.trigger(ball,'pickup')}
    else{hands.drop('right');room.scene.attach(ball)}
    lifting={from:ball.position.clone(),q:ball.quaternion.clone(),to:vec(),elapsed:0};
    if(!taking){lifting.to.copy(room.pedestal);lifting.to.y=1.305}
    ballAt=taking?-1:id;
    inserted=ballAt===1?clock:-Infinity;
    room.epoch++;audio.contact(room.pedestal,taking,id===1);audio.place(id,ballAt===1);
    notice.hidden=true;main.classList.add('used');focus()
  }
  let stride=0,load=0;
  function animate(dt){
    if(lifting){
      const f=motion.matches?1:Math.min(1,(lifting.elapsed+=dt)/.39),t=f*f*(3-2*f);
      ball.position.lerpVectors(lifting.from,lifting.to,t);
      ball.position.y+=.214*sin(f*pi);ball.quaternion.identity().slerp(lifting.q,1-t);
      if(f>=1)lifting=null
    }
    const frozen=motion.matches,time=frozen?0:clock;

    if(!lifting&&holdingBall()){
      const speed=Math.min(3.2,walk.velocity.length());
      load=frozen?0:load+(Math.min(1,speed*.45)-load)*(1-Math.exp(-dt*12));
      stride+=dt*speed*4.11;
      ball.position.set(.018*sin(stride)*load,.012*sin(stride*2.)*load,-.007*cos(stride)*load);
      ball.rotation.z=-.048*sin(stride)*load
    }
    const running=ballAt===1,age=running?(frozen?9:Math.max(0,clock-inserted)):0;
    // The amber sphere is a light as well as an object. Its position in
    // either space follows the same transform as the observer. The source
    // can clear the threshold before the eye during the final metre.
    const host=rooms[ballAt]??room,remote=host===sea?rooms[0]:sea;
    ball.getWorldPosition(host.orb.value);
    const origin=host.orb.value;
    const aperture=Math.hypot(origin.x,Math.max(0,origin.y-shoulder));
    const spill=clamp((edge+.073-aperture)*6.85,0,1);
    host.gate.point(origin,remote.orb.value);
    for(const r of rooms){
      if(r.time.value!==time||lifting||r===room&&holdingBall()&&!frozen){
        r.time.value=time;r.epoch++
      }
      r.lamp.set(0,r.orb.value,0xffb358,(r===host?1:spill)*1.28,2.38,.202);
      r.rig.setTime(time);r.dust.seek(time,view.height)
    }
    const ramp=running?clamp((age-.12)*1.02,0,1):0;
    const pulse=ramp*ramp*(3-2*ramp);
    sea.travel.value=running?(age-.22)*7.01:-4;
    sea.pulse.value=pulse;
    if(sea.boat){
      sea.boat.position.y=sea.waterline+.036*sin(time*1.63)+.015*sin(time*3.12);
      sea.boat.rotation.z=.027*sin(time*.95)+.011*sin(time*2.15+.82);
      sea.boat.rotation.x=.014*sin(time*1.45)
    }
    sea.flare.value=.47+.61*pulse;
    sea.lamp.set(9,[0,3.18,7.88],0xffb358,.38+pulse*5.4,4.76,.398);
    sea.burst.seek(running&&!frozen?age-.91:-1,view.height);
    sea.aurora.seek(time,.291+pulse*(.236+.498*Math.exp(-((age-2.22)**2)*.57)));
    solar.animate(time,holdingBall(),holdingBall()?room:rooms[ballAt]);
    if(frozen)return;
    spin+=(Number(running)*.92-spin)*(1-Math.exp(-dt*1.7));
    sea.wheel.rotation.z-=spin*dt
  }
  function reset(){
    controls.reset();guide=lifting=null;
    if(holdingBall())hands.drop('right');
    stride=load=id=ballAt=hops=clock=spin=0;room=rooms[0];walk=room.walk;
    room.scene.add(ball);dock(room);
    shell.rotation.y=sea.wheel.rotation.z=0;inserted=-Infinity;
    const scaled=drawScale!==1;
    budget=new ResolutionBudget({target:38,minScale:.64});if(scaled)resize();
    for(const r of rooms){r.walk.stop();r.gate.invalidate();r.epoch++}
    rooms[1].gate.trim();
    walk.teleport({x:0,z:entryDistance},0,.047);
    audio.place(id,false);notice.hidden=true;main.classList.remove('used');focus()
  }

  function switchRoom(x,z,yaw,pitch,walking=false){
    const target=rooms[1-id];
    const ok=walking?target.walk.handoff(walk,{x,z},yaw,pitch):target.walk.teleport({x,z},yaw,pitch);
    if(!ok)return false;
    room.gate.trim();
    id=1-id;room=target;walk=target.walk;hops++;
    audio.place(id,ballAt===1);audio.crossing(id);notice.hidden=true;
    return true
  }
  function crossing(){
    // Predict the last two centimetres so the near plane cannot erase the
    // window for a frame. The capsule centre, not the swaying eye, is tested.
    if(source.z<=.022||walk.feet.z>.022)return;
    const aperture=room.gate;
    destination.copy(walk.feet);destination.y+=walk.height/2;destination.z-=.022;
    if(!aperture.crosses(source,destination,walk.radius-.003))return;
    aperture.point(walk.feet,destination);
    if(!switchRoom(destination.x,Math.max(.034,destination.z),walk.yaw+pi,walk.pitch,true))return;
    if(guide)guide={mode:'exit',points:[{x:0,z:1.415}],index:0,stall:0}
  }
  function plan(mode,x,z){
    const path=room.grid.find(walk.feet,{x,z});
    const points=path.points.slice(1);
    if(!points.length)points.push({x,z});
    if(mode==='cross')points.push({x:0,z:-.82});
    guide={mode,points,index:0,stall:0};focus()
  }
  function travel(){
    if(!live())return;
    focus();main.classList.add('used');notice.hidden=true;
    if(guide){guide=null;walk.stop();return}
    if(motion.matches){switchRoom(0,1.42,pi,.022);return}
    plan('cross',0,.67)
  }
  function approach(){
    const goal=room.pedestal,sign=walk.feet.z<goal.z?-1:1;
    const x=0,z=goal.z+sign*1.53;
    if(motion.matches)walk.teleport({x,z},Math.atan2(-goal.x,z-goal.z),-.085);
    else plan('stand',x,z)
  }

  // Both the guided route and manual controls feed the same swept capsule.
  const agent={
    delta:{x:0,y:0},down:()=>false,pressed:()=>false,
    axis(negative){
      return negative==='left'?this.strafe:negative==='back'?this.forward:
        negative==='lookLeft'?this.turn:this.tilt
    }
  };
  function navigate(dt){
    if(!guide)return controls;
    const g=guide,p=walk.feet;
    if(controls.delta.x||controls.delta.y||controls.down('Pointer')||controls.axis('left','right')||
       controls.axis('back','forward')||controls.axis('lookLeft','lookRight')||controls.axis('lookDown','lookUp')){
      guide=null;return controls
    }
    const blocked=walk.blocked&&walk.velocity.lengthSq()<.013;
    g.stall=blocked?g.stall+dt:0;
    if(g.stall>.49){
      guide=null;walk.stop();message('Weg versperrt. Geh einen Schritt zur Seite.');
      return controls
    }
    let goal=g.points[g.index],dx=goal.x-p.x,dz=goal.z-p.z,len=Math.hypot(dx,dz);
    if(len<.222){
      if(++g.index===g.points.length){
        guide=null;return controls
      }
      goal=g.points[g.index];dx=goal.x-p.x;dz=goal.z-p.z;len=Math.hypot(dx,dz)
    }
    const theta=Math.atan2(-dx,-dz)-walk.yaw;
    const yaw=Math.atan2(sin(theta),cos(theta));
    const rate=turnSpeed*Math.max(.001,dt);
    agent.turn=-clamp(yaw/rate,-1,1);
    agent.tilt=clamp((.033-walk.pitch)/rate,-.51,.51);
    agent.strafe=0;agent.forward=Math.abs(yaw)<.36?1:0;
    return agent
  }
  // Cinema hides the controls. Keep the receiver touchable on the actual
  // canvas even on a narrow phone, independent of render resolution.
  function receiver(){
    if(!holdingBall()||lifting||!canReach())return null;
    marker.copy(room.pedestal);marker.y=1.04;
    marker.applyMatrix4(camera.matrixWorldInverse);
    if(marker.z>=-camera.near)return null;
    const radius=Math.max(24,.18*screenSize.y/(-marker.z*screenSize.z));
    marker.applyMatrix4(camera.projectionMatrix);
    return marker.set((1+marker.x)*.5*screenSize.x,(1-marker.y)*.5*screenSize.y,radius)
  }
  function sample(dt){
    controls.frame();
    if(controls.pressed('use'))interact();
    else if(controls.pointer.tap){
      const tap=controls.pointer.tap,target=receiver();
      const place=target&&Math.hypot((1+tap.x)*.5*screenSize.x-target.x,(1-tap.y)*.5*screenSize.y-target.y)<=target.z;
      const hit=place?null:controls.pick(camera,ballAt===id?[ball,room.gate.mesh]:[room.gate.mesh],tap);
      if(place||hit?.object?.parent===ball&&ballAt===id)interact();
      else if(hit?.object===room.gate.mesh)travel()
    }
    const device=navigate(dt);
    source.copy(walk.feet);source.y+=walk.height/2;
    const oldRoom=id;
    walk.update(device,dt);crossing();
    const moved=id!==oldRoom||source.x!==walk.feet.x||source.z!==walk.feet.z||
      source.y!==walk.feet.y+walk.height*.5||oldYaw!==walk.yaw||oldPitch!==walk.pitch;
    if(moved&&frames>1)main.classList.add('used');
    oldYaw=walk.yaw;oldPitch=walk.pitch;
    return moved
  }

  let lastRoom=-1,epoch=-1,otherEpoch=-1,refresh=true;
  const previousEye=vec(),previousRotation=new Quaternion();
  // Three compiles distinct output programs for the linear texture and the
  // canvas. Draw each reverse view once before showing the forward view.
  // Otherwise the first physical step across the threshold can stall.
  let cold=true;
  function prepareReverse(){
    const eye=camera.clone(false);
    eye.position.set(0,1.58,.5);eye.rotation.set(0,pi,0);
    for(const r of rooms)r.anchor.visible=false;
    try{
      renderer.setRenderTarget(rooms[1].gate.target);
      renderer.render(rooms[0].scene,eye);
      renderer.setRenderTarget(null);
      renderer.setScissor(0,0,2,2);renderer.setScissorTest(true);
      renderer.render(sea.scene,eye);cold=false
    }finally{
      renderer.setRenderTarget(null);renderer.setScissorTest(false);
      for(const r of rooms)r.anchor.visible=true
    }
  }
  function draw(){
    const other=rooms[1-id],gate=room.gate;
    renderer.info.reset();
    monitor?.begin();
    if(!frames)startup.begin=performance.now();
    if(cold)for(const r of rooms)r.bake(renderer);
    if(!frames)startup.probes=performance.now();
    // The pier is wider than the aperture. A mirror is useful on the pier
    // and when a walker is close enough to see the sea through the sides.
    if(id===1||!sea.mirror.ready||refresh||(gate.ready&&(walk.feet.z<3.12||Math.abs(walk.feet.x)>.42))||
       previousEye.distanceToSquared(camera.position)>.000001||1-Math.abs(previousRotation.dot(camera.quaternion))>1.e-7)
      sea.reflect(renderer,camera,id?null:gate);
    if(!frames)startup.mirror=performance.now();
    if(cold)prepareReverse();
    if(!frames)startup.reverse=performance.now();
    gate.capture(renderer,other.scene,camera,other.epoch);
    if(!frames)startup.doorway=performance.now();
    renderer.render(room.scene,camera);
    if(holdingBall()){
      // A carried object stays visible as the doorway passes the camera.
      renderer.autoClear=false;renderer.clearDepth();renderer.render(holding,camera);renderer.autoClear=true
    }
    monitor?.end();
    if(!frames)firstDrawMS=performance.now();
    frames++;draws=renderer.info.render.calls;triangles=renderer.info.render.triangles;
    previousEye.copy(camera.position);previousRotation.copy(camera.quaternion);
    lastRoom=id;epoch=room.epoch;otherEpoch=other.epoch;refresh=false
  }
  function frame(now){
    request=0;
    if(!live())return;
    const duration=now-last,start=performance.now();
    const dt=Math.max(.0001,Math.min(.075,duration/1000));
    last=now;clock+=dt;
    if(!fixed&&drawScale!==budget.scale){resize();refresh=true}
    const moved=sample(dt),action=!!lifting;
    animate(dt);camera.updateMatrixWorld(true);
    const before=frames;
    if(refresh||moved||action||id!==lastRoom||room.epoch!==epoch||
      (room.gate.ready&&rooms[1-id].epoch!==otherEpoch)||
      previousEye.distanceToSquared(camera.position)>1e-10||1-Math.abs(previousRotation.dot(camera.quaternion))>1e-11)draw();
    if(frames!==before){
      meter.tick(now);
      if(!fixed&&actualTime&&now-actualTime<220&&!motion.matches&&frames>5)
        budget.sample(now-actualTime,0,performance.now()-start);
      actualTime=now
    }
    audio.update(dt,id);status();
    if(!notice.hidden&&now>expire)notice.hidden=true;
    request=requestAnimationFrame(frame)
  }
  function sync(){
    const stopped=!live();
    audio.pause(stopped);controls.pause(stopped);walk.pause(stopped);
    actualTime=0;meter.reset();budget.clear();
    if(request)cancelAnimationFrame(request);
    request=0;
    if(stopped){hint.hidden=true;return}
    refresh=true;last=performance.now();request=requestAnimationFrame(frame)
  }
  function toggle(flag){
    paused=flag;
    pause.setAttribute('aria-pressed',String(flag));pause.title=flag?'Weitergehen (P)':'Pause (P)';
    $('paused').hidden=!flag;
    for(const element of [take,visit,$('sound')])element.disabled=flag;
    if(flag)$('resume').focus({preventScroll:true});else focus();
    sync()
  }
  function release(){
    if(disposed)return;
    disposed=true;hooks.abort();observer.disconnect();
    cancelAnimationFrame(request);monitor?.dispose();audio.dispose();controls.dispose();hands.dispose();
    inventory.dispose();
    const resources=new Set([plain,map]);
    for(const r of rooms){
      r.gate.dispose();r.walk.dispose();r.world.clear();r.grid.dispose();
      r.aurora?.dispose();r.mirror?.dispose();r.dust.dispose();r.burst?.dispose();r.windows?.dispose();
      r.releaseRange?.();r.shadow.dispose();r.probe.dispose();
      for(const material of r.paintCache.values())if(material.isMeshBasicMaterial)resources.add(material);
      resources.add(r.contacts)
    }
    for(const root of [rooms[0].scene,rooms[1].scene,ball])root.traverse(o=>{
      if(o.isMesh){resources.add(o.geometry);resources.add(o.material)}
    });
    for(const resource of resources)resource.dispose();
    for(const r of rooms)r.rig.dispose();
    renderer.dispose()
  }
  on($('credit'),'click',()=>{credits.showModal();sync()});
  on(credits,'close',()=>{if(!paused)focus();sync()});
  on($('sound'),'click',()=>{audio.toggle(id);focus()});
  on(pause,'click',()=>toggle(!paused));on($('resume'),'click',()=>toggle(false));
  on($('reset'),'click',()=>{reset();toggle(false)});
  on(take,'click',()=>{focus();interact()});on(hint,'click',interact);
  on(visit,'click',travel);
  on(window,'keydown',e=>{
    if(!prepared||e.repeat||e.altKey||e.ctrlKey||e.metaKey||credits.open)return;
    if(e.code==='KeyP'){e.preventDefault();toggle(!paused)}
    if(e.code==='KeyR'){e.preventDefault();reset();toggle(false)}
    if(e.code==='Escape'&&!document.fullscreenElement){guide=null;walk.stop()}
  });
  const full=$('full');full.hidden=!document.fullscreenEnabled;
  on(full,'click',async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
      focus()
    }catch{message('Vollbild ist hier nicht verfügbar.')}
  });
  on(document,'fullscreenchange',()=>full.setAttribute('aria-pressed',String(!!document.fullscreenElement)));
  on(motion,'change',()=>{
    for(const r of rooms)r.walk.reducedMotion=motion.matches;
    refresh=true
  });
  // Three installs fresh GPU cleanup handlers after context restore. Drop
  // only our old generation, keeping shared CPU assets for the next draw.
  const owned=new Set([map,ball]);
  for(const r of rooms){
    owned.add(r.scene).add(r.gate.target).add(r.shadow).add(r.probe);
    if(r.mirror)owned.add(r.mirror)
  }
  // Queue matching target and canvas programs together. First-use linking
  // inside six probe faces would serialize dozens of long driver stalls.
  async function prepare(){
    const token=++generation,jobs=[];
    trackForLoss(renderer,owned);
    message('Licht und Wasser werden vorbereitet …',Infinity);
    for(const r of rooms){
      jobs.push(compileForTarget(renderer,r.scene,camera,r.scene,r.gate.target));
      jobs.push(renderer.compileAsync(r.scene,camera))
    }
    await Promise.all(jobs);
    if(disposed||token!==generation)return;
    if(!frames){
      startup.prepared=performance.now();
      for(const button of buttons)button.disabled=false;
      if(paused)for(const button of [take,visit,$('sound')])button.disabled=true
    }
    prepared=true;notice.hidden=true;sync()
  }
  on(view,'webglcontextlost',e=>{
    e.preventDefault();lost=true;prepared=false;generation++;
    releaseForLoss(holding,owned);message('Grafik wird wiederhergestellt …',Infinity);sync()
  });
  on(view,'webglcontextrestored',()=>{
    lost=false;
    for(const r of rooms){r.gate.invalidate();r.shadow.invalidate();r.probe.invalidate()}
    sea.mirror.invalidate();cold=true;
    prepare()
  });
  on(document,'visibilitychange',sync);
  on(window,'pagehide',e=>{if(e.persisted)toggle(true);else release()});
  monitor=globalThis.__engineMeter?.custom({
    renderer,get scene(){return room.scene},canvas:view,backend:'WebGL 2',cap:0,
    get adaptive(){return !fixed},get scale(){return drawScale},
    pools:[inventory.objects,inventory.textures].filter(Boolean),
    measureMemory:()=>memoryOf({traverse(visitor){
      // A carried orb and shared textures are counted once. Both worlds
      // remain resident even when the opening is outside the viewport.
      for(const r of rooms)r.scene.traverse(visitor);
      holding.traverse(visitor)
    }}),
    setResolution(mode){
      if(disposed)return;
      fixed=mode==='fhd';budget.clear();actualTime=0;
      resize();refresh=true
    }
  });
  const observer=new ResizeObserver(()=>{resize();refresh=true});
  if(inventory.closed){release();return null}
  observer.observe(view);resize();reset();await prepare();
  return {
    timing(reset=false){
      const report=meter.report();if(reset)meter.reset();
      return report
    },
    read(){
      return {id,shadowPasses:[rooms[0].shadow.count,rooms[1].shadow.count],mirror:sea.mirror.count,
        probes:rooms.map(r=>r.probe.count),models:inventory.assets.size,maps:inventory.maps.size,atlas:inventory.atlas?.bytes??0,
        compact:low,sources:inventory.bytes,range:!!sea.releaseRange,windows:sea.windows?.count??0,
        aurora:sea.aurora.uniforms.power.value,adaptive:!fixed,scale:drawScale,held:holdingBall(),ballAt,passing:!!guide,hops,at:walk.feet.toArray(),yaw:walk.yaw,
        resized:inventory.resized,savedImageBytes:inventory.savedImageBytes,
        mirrorScissor:sea.mirror.target.scissor.toArray(),
        receiver:receiver()?.toArray()??null,firstDrawMS,startup,programs:renderer.info.programs?.length,
        paused,disposed,frames,draws,triangles,spin,ready:room.gate.ready,sound:audio.report(),
        textures:renderer.info.memory?.textures,geometries:renderer.info.memory?.geometries,
        buffer:[view.width,view.height],target:[room.gate.target.width,room.gate.target.height],
        targetBytes:rooms[0].gate.bytes+rooms[1].gate.bytes,reduced:motion.matches}
    },
    dispose:release
  }
}

function open(){
  if(!$('view').getContext('webgl2',{antialias:true})){
    $('notice').textContent='Für den Rundgang brauchst du WebGL 2.';
    for(const button of document.querySelectorAll('button'))button.disabled=true;
    return null
  }
  return walkthrough()
}
export const tour=await open();
