import {stationAudio} from './actors/chime.js';
import {complexion} from './actors/complexion.js';
import {wardrobe} from './actors/wardrobe.js';
import {fare} from './actors/ticket.js';
import {passenger} from './actors/stride.js';
import {Vector3,MathUtils} from 'three';
import {RigView,rigProjection} from '../engine/rig-tools.js';
import {platform} from './actors/platform.js';
import {Stage} from '../engine/runtime.js';
import {loadModel,LookAt} from '../engine/models.js';
import {skinLighting} from '../engine/skin.js';
import {adultCrop} from './actors/crop.js';
import {personMask} from './actors/mask.js';
import {portraitLight,portraitMotion,streamFace} from './actors/portrait.js';

const $=selector=>document.querySelector(selector);
const canvas=$('canvas'),status=$('#status'),play=$('#play'),time=$('#time');
const query=new URLSearchParams(location.search),light=query.has('leicht');
const phase=$('#phase'),slip=$('#slip'),slipLabel=$('#slip span'),rate=$('#rate');
if(light){
  $('#variant').href=location.pathname;
  $('#hair').parentElement.remove();
  $('#variant span').textContent='Porträtfigur';
  $('#size').textContent='1,01 MB';
  $('#metrics').textContent='19 Gelenke · 4 Gesichtsformen · 19.602 Dreiecke';
  $('#credits').href='https://mint.gg/free-3d-models/realistic-human';
  $('#credits span').textContent='Basismodell von Mint · CC0';
  $('#motions').replaceChildren();
  for(const [clip,label] of [['Idle','Ruhe'],['Greet','Winken'],['Listen','Zuhören'],['Walk','Gehen'],['Run','Laufen'],['Jump','Springen']]){
    const button=document.createElement('button');
    button.dataset.clip=clip;button.textContent=label;$('#motions').append(button)
  }
  $('#motions').append(slip);
  $('[data-morph="JawOpen"]').parentElement.remove()
}
const clipButtons=[...document.querySelectorAll('[data-clip]')];
const sliders=[...document.querySelectorAll('[data-morph]')];
const follow=$('#follow'),clock=$('.time'),hint=$('.hint');
const pressed=(button,active)=>button.setAttribute('aria-pressed',String(active));
const number=x=>x.toFixed(2).replace('.',',');
const progress=(input,v)=>input.style.setProperty('--p',v+'%');
const abort=new AbortController();
let stage;
addEventListener('pagehide',event=>{
  if(!event.persisted){abort.abort();stage?.dispose()}
});

function rigOverlay(root){
  const svg=$('#bones'),rig=$('#rig');
  const projection=rigProjection(root),{nodes}=projection;
  function add(tag){
    const el=document.createElementNS('http://www.w3.org/2000/svg',tag);
    svg.append(el);return el
  }
  for(const node of nodes){
    const {bone}=node;
    const face=/^Bip01|Eye$/.test(bone.name),fine=face||/Hand.+/.test(bone.name);
    node.line=!face&&node.parent?add('line'):null;node.r=fine?2:4
  }
  for(const node of nodes){
    node.dot=add('circle');node.dot.setAttribute('r',node.r)
  }
  let visible=false;
  rig.onclick=()=>{
    visible=!visible;svg.style.display=visible?'block':'none';pressed(rig,visible);redraw()
  };
  return camera=>{
    if(!visible)return;
    if(!projection.update(camera,stage.width,stage.height))return;
    // The renderer has already updated the hierarchy. Visit parents first.
    for(const node of nodes){
      const {x,y,dot,line,parent}=node;
      if(node.changed){
        dot.setAttribute('cx',x);dot.setAttribute('cy',y);
        if(line){line.setAttribute('x1',x);line.setAttribute('y1',y)}
      }
      if(line&&parent.changed){
        line.setAttribute('x2',parent.x);line.setAttribute('y2',parent.y)
      }
    }
  }
}

function redraw(){
  if(stage.paused&&!stage.lost)stage.draw(0)
}

function fullView(stage,scale){
  const root=document.documentElement,expand=$('#expand'),drawer=$('#drawer');
  const normal=stage.maxPixels;
  let full=false,open=false;
  function showPanel(value){
    open=value;
    root.classList.toggle('panel',value);drawer.setAttribute('aria-expanded',String(value));
    drawer.textContent=value?'Schließen':'Bedienung'
  }
  function apply(value){
    full=value;
    root.classList.toggle('cinema',value);
    expand.title=value?'Vollbild verlassen (F)':'Vollbild (F)';
    expand.setAttribute('aria-label',expand.title);pressed(expand,value);
    stage.maxPixels=value?Math.round(1920*1080/(scale*scale)):normal;
    showPanel(false);
    if(value)canvas.focus({preventScroll:true})
  }
  expand.onclick=()=>{
    if(full){
      if(document.fullscreenElement===root)document.exitFullscreen?.().catch(()=>{});
      apply(false)
    }else{
      // CSS also gives embedded browsers without the native API a large view.
      root.requestFullscreen?.().catch(()=>{});
      apply(true)
    }
  };
  drawer.onclick=()=>showPanel(!open);
  document.addEventListener('fullscreenchange',()=>{
    if(!document.fullscreenElement&&full)apply(false)
  },{signal:abort.signal});
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat)return;
    if(e.key==='Escape'&&full){if(open)showPanel(false);else expand.click()}
    else if(e.key.toLowerCase()==='f'){e.preventDefault();expand.click()}
    else if(full&&/^[1-9]$/.test(e.key)&&!e.target.matches('input')){
      const button=clipButtons[Number(e.key)-1];
      if(button){button.click();showPanel(false)}
    }
  },{signal:abort.signal});
  expand.disabled=false
}

function frameCamera(camera,act){
  const viewButtons=[$('#portrait'),$('#medium'),$('#whole')].filter(Boolean);
  const angle=light ? .13:.29;
  let mode='portrait',manual=false,yaw=angle,tilt=0,drag,clip;
  camera.near=.035;camera.far=60;camera.fov=24;camera.updateProjectionMatrix();
  function select(id){
    mode=id;
    for(const button of viewButtons)pressed(button,button.id===id);
    hint.hidden=id==='whole'
  }
  function direct(name){
    clip=name;
    if(manual)return;
    if(clip==='Walk'||clip==='Run'||clip==='Jump'||clip==='Fall')select('whole');
    else if(clip==='Wave'||clip==='Greet'||clip==='Think'||clip==='Shrug'||clip==='Ticket')select('medium');
    else select('portrait')
  }
  const shot=new RigView(camera);
  let px=0,py=0,lastPoint=-10;
  function notice(e){
    px=e.offsetX/stage.width-.5;py=.5-e.offsetY/stage.height;lastPoint=stage.time
  }
  function gaze(dt,phase){
    const moving=clip==='Walk'||clip==='Run'||clip==='Fall';
    const age=stage.time-lastPoint;
    const attention=dt&&age<1.6&&!moving?Math.min(1,2*(1.6-age)):0;
    const glance=dt&&clip==='Idle'?Math.exp(-((phase+.28)**2)*4.7):0;
    const eyeX=px*.72*attention-.52*glance,eyeY=py*.51*attention+.035*glance;
    return shot.gaze(eyeX,eyeY)
  }
  function position(dt,ride,root){
    const whole=mode==='whole',medium=mode==='medium';
    const wave=clip==='Wave'||clip==='Greet',jump=clip==='Jump',ticket=clip==='Ticket';
    const slip=clip==='Fall',low=slip?ride.low:0,subject=slip?(whole?ride.focus:ride.face):root.position;
    const h=whole?(jump?2.53:slip?2.43-.68*low:light?2.43:2.28):medium?(wave?1.56:ticket?.782:1.18):ticket?.602:light?.583:.521;
    const minWidth=whole?(slip?1.72+.75*low:1.65):medium?(wave?1.5:ticket?.795:1.04):ticket?.638:light?.492:.455;
    const target=Math.max(h,minWidth/camera.aspect);
    const top=medium?(wave?2.16:ticket?1.877:1.925):light?1.983:1.872;
    const center=whole?(jump?1.096:(light?1.022:.954)-.73*low):slip?
      subject.y-(medium?.235:.01)*(1-low):Math.max(.92,top-.5*target)+ride.headHeight;
    // The full shot follows the centre of mass during a slip. The two
    // tighter views stay with the eyes as the traveller leans back.
    shot.destination=ride.moving&&whole?-.895+.15*Math.sin(ride.heading):ride.heading;
    shot.anchor=ride.heading;shot.yaw=yaw;
    shot.span=target;shot.center=center;shot.depth=whole?0:ticket?.15:.062;
    shot.response=slip?14:9;shot.fov=whole?34:medium?30:24;
    shot.bank=slip?MathUtils.clamp(ride.pitch*(medium?.67:.86),-.155,1.29):0;
    shot.pitch=whole?Math.max(-.131,-.036+tilt+.45*low):.013+tilt;
    shot.ignoreDepth=slip;shot.ignoreBank=whole;
    return shot.follow(dt,subject)
  }
  for(const button of viewButtons)button.onclick=()=>{
    manual=true;select(button.id);redraw()
  };
  $('#center').onclick=()=>{yaw=angle;tilt=0;manual=false;direct(clip);redraw()};
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,tilt};canvas.setPointerCapture(e.pointerId)
  };
  canvas.onpointermove=e=>{
    if(drag?.id!==e.pointerId){
      if(!e.buttons&&e.isPrimary&&!stage.paused)notice(e);
      return
    }
    yaw=drag.yaw-(e.clientX-drag.x)*Math.PI*1.6/stage.width;
    if(e.pointerType!=='touch')tilt=MathUtils.clamp(drag.tilt+(e.clientY-drag.y)/stage.height,-.22,.29);
    redraw()
  };
  canvas.onpointerup=e=>{
    if(drag?.id===e.pointerId&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6&&!act(e))notice(e)
  };
  canvas.onlostpointercapture=()=>{drag=null};
  canvas.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight')yaw+=e.key==='ArrowLeft' ? .15:-.15;
    else if(e.key==='ArrowUp'||e.key==='ArrowDown')tilt=MathUtils.clamp(tilt+(e.key==='ArrowUp' ? .05:-.05),-.22,.29);
    else if(e.key===' ')play.click();
    else if(e.key==='Enter'&&clip==='Ticket')$('#validate').click();
    else if(e.key==='Home')$('#center').click();
    else return;
    e.preventDefault();redraw()
  };
  return {position,direct,gaze}
}

function surface(mesh){
  const toggle=$('#skin');
  const skin=light?skinLighting(mesh,{mask:personMask(mesh)}):portraitLight(mesh);
  function fallback(){
    skin?.dispose();toggle.disabled=true;toggle.checked=false;
    toggle.nextElementSibling.textContent='Hautlicht nicht verfügbar'
  }
  if(!skin){fallback();return}
  stage.own(skin);
  toggle.onchange=()=>{skin.amount=toggle.checked?1:0;redraw()};
  stage.afterDraw=()=>{
    if(skin.applied===false&&!toggle.disabled)fallback()
  }
}

async function start(){
  const inspect=query.has('pruefen');
  const boot=inspect?{start:performance.now()}:null;
  const scale=Math.min(devicePixelRatio,1.8);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const surfaceBudget={maxPixels:1900000};
  stage=new Stage({canvas,antialias:true,opaque:true,adaptive:!reduced,minFps:37,scale,maxScale:scale,
    maxPixels:Math.round(surfaceBudget.maxPixels/(scale*scale))});
  const {scene,camera}=stage;
  const frame=frameCamera(camera,e=>ticket?.hit(e.clientX,e.clientY));
  let ride;
  // Release the physical rig while the model still owns its skeleton.
  stage.own({dispose:()=>ride?.dispose()});
  const asset=stage.own(await loadModel(light?'./actors/person.glb':'./actors/adult.glb',{
    signal:abort.signal,onProgress({loaded,total}){
      if(total)status.textContent=loaded<total?'Figur wird geladen · '+Math.floor(loaded*100/total)+' %':'Licht wird vorbereitet …'
    }
  }));
  if(boot)boot.modelReady=performance.now();
  const actor=stage.own(asset.instantiate({castShadow:true,receiveShadow:light}));
  // Closing the factory pins this sole live actor until disposal and
  // prevents a second instance from sharing its mutable face buffers.
  asset.dispose();
  const face=light?null:streamFace(asset,actor);
  scene.add(actor.root);
  const station=platform(stage,actor,light),lights=station.lights,lastCamera=new Vector3();
  const mesh=actor.root.getObjectByName('Body'),head=actor.root.getObjectByName('Head');
  const coat=light?null:wardrobe(stage,actor);
  const motion=light?null:stage.own(portraitMotion(actor));
  const gaze=light?new LookAt(head,{yaw:.74,pitch:.42}):null,base=head.quaternion.clone();
  const overlay=rigOverlay(actor.root);
  const audio=stage.own(stationAudio(stage,$('#sound')));
  const ticket=light?null:stage.own(fare(stage,actor,$('#validate'),refresh,()=>{
    station.hall.dispatch();audio.punch()
  }));
  ride=passenger(actor,light,ticket);
  const crop=light?null:stage.own(adultCrop(mesh,head,lights));
  if(crop)$('#hair').onchange=()=>{
    crop.enabled=$('#hair').checked;redraw()
  };
  const finishLight=complexion(stage,mesh,head,lights,crop,light);
  surface(mesh);
  const fallback=stage.afterDraw;
  stage.afterDraw=()=>{fallback?.();overlay(camera)};
  const hud=sliders.map(el=>({el,output:el.nextElementSibling,index:mesh.morphTargetDictionary[el.dataset.morph],last:-1}));
  let duration=-1,endLabel='',lastTime=-1,dirty=true;
  function refresh(){dirty=true;redraw()}
  const preview={Idle:1.12,Greet:1.12,Listen:1.1,Wave:1.18,Talk:3.47,Think:4,Shrug:.86,Walk:.33,Run:.23,Jump:1.036,Ticket:2.43,Fall:2.17};
  const requested=query.get('motion')?.toLowerCase();
  const initial=clipButtons.find(b=>b.dataset.clip.toLowerCase()===requested);
  let follows=false,playback=1,clip=initial?.dataset.clip??(light?'Greet':'Idle'),held=false;
  if(clip==='Fall'&&!await enableFall())clip='Idle';
  let elapsed=clip==='Fall'&&!reduced?0:preview[clip];
  function release(){
    motion?.restore();
    if(follows){head.quaternion.copy(base);follows=false}
  }
  function step(dt){
    dt*=playback;release();elapsed+=dt;
    ride.apply(dt);
    const height=frame.position(dt,ride,actor.root);
    const attention=ticket?.attention?ticket.target(camera):frame.gaze(dt,station.hall.phase);
    const tracking=follow.checked&&!ride.moving;
    if(motion){
      motion.apply(attention,dt,elapsed,tracking);
      if(ticket.smile&&motion.manual.Smile===undefined){
        const i=mesh.morphTargetDictionary.Smile;
        mesh.morphTargetInfluences[i]=Math.min(1,mesh.morphTargetInfluences[i]+ticket.smile)
      }
    }
    else if(tracking){
      base.copy(head.quaternion);gaze.rest.copy(base);gaze.update(attention,.67);follows=true
    }
    if(clip==='Fall'){
      const a=ride.slip,b=ride.brace;
      const map=mesh.morphTargetDictionary,values=mesh.morphTargetInfluences;
      if(motion){
        if(motion.manual.Smile===undefined)values[map.Smile]*=1-.96*a;
        if(motion.manual.Blink===undefined)values[map.Blink]=Math.max(values[map.Blink],b);
        if(motion.manual.BrowRaise===undefined)values[map.BrowRaise]=.11+.54*a-.35*b;
        if(motion.manual.JawOpen===undefined)values[map.JawOpen]=.025+.21*a-.13*b;
        values[map.Focus]=.08+.36*a;
        values[map.Squint]=.07+.59*b;
        values[map.Frown]=.24*a
      }else if(auto.getAttribute('aria-pressed')==='true'){
        values[map.Smile]=.11-.09*a;values[map.Blink]=b;values[map.BrowRaise]=.12+.48*a
      }
      if(phase.textContent!==ride.phase){
        phase.textContent=ride.phase;
        phase.dataset.active=String(ride.phase==='Ragdoll')
      }
      if(ride.finished&&!stage.paused){
        if(queued){
          const next=queued,order=request;
          queueMicrotask(()=>{if(request===order&&!abort.signal.aborted)choose(next)})
        }else pause(true)
      }
      const text=ride.finished?'Wiederholen':'Ausrutschen';
      if(slipLabel.textContent!==text)slipLabel.textContent=text
    }
    const changed=face?.update();
    crop?.update(height,stage.dimensions.y,changed??true);
    station.update(elapsed,height,dirty||dt>0||changed||follow.checked&&lastCamera.distanceToSquared(camera.position)>1e-10,ride);
    coat?.update(dt,elapsed,ride,station.hall);
    finishLight(elapsed,height,stage.dimensions.y,tracking?attention:null);
    audio.update(dt,station.hall,ride,actor.root);
    dirty=false;lastCamera.copy(camera.position);
    const t=ride.time,d=ride.duration;
    if(duration!==d){duration=d;time.max=d;endLabel=' / '+number(d)+' s';lastTime=-1}
    if(t!==lastTime){
      time.value=t;progress(time,100*t/d);lastTime=t;
      clock.textContent=number(t)+endLabel
    }
    for(const entry of hud){
      const value=Math.round(100*mesh.morphTargetInfluences[entry.index]);
      if(value===entry.last)continue;
      entry.last=value;entry.el.value=value;progress(entry.el,value);
      entry.output.textContent=value+' %'
    }
  }
  function pause(paused){
    stage.pause(paused);
    play.dataset.playing=String(!paused);
    play.setAttribute('aria-label',paused?'Abspielen':'Pausieren')
  }
  function updatedClip(){
    frame.direct(clip);
    for(const b of clipButtons)pressed(b,b.dataset.clip===clip);
    phase.hidden=clip!=='Fall';follow.disabled=ride.moving;
    if(phase.hidden&&ride.doll)slipLabel.textContent='Ausrutschen';
    const params=new URLSearchParams(location.search);
    if(light)params.delete('leicht');else params.set('leicht','1');
    if(['Fall','Walk','Run','Jump'].includes(clip))params.set('motion',clip.toLowerCase());
    else params.delete('motion');
    $('#variant').href=location.pathname+(params.size?'?'+params:'')
  }
  play.onclick=()=>{
    if(stage.paused&&clip==='Fall'&&ride.finished){
      release();elapsed=0;ride.cut('Fall',0);coat?.reset();held=false
    }else if(stage.paused&&held){
      release();ride.resume();held=false
    }
    pause(!stage.paused)
  };
  rate.onclick=()=>{
    playback=playback===1?.5:playback===.5?.25:1;
    pressed(rate,playback!==1);
    rate.textContent='Tempo '+(playback===1?'1×':playback===.5?'½×':'¼×')
  };
  let request=0,queued;
  async function enableFall(){
    if(ride.doll)return true;
    slip.disabled=true;slip.setAttribute('aria-busy','true');
    slipLabel.textContent='Lädt …';
    try{
      const {falling}=await import('./actors/balance.js');
      if(abort.signal.aborted)return false;
      ride.install(falling);
      slipLabel.textContent='Ausrutschen';
      return true
    }catch{
      slipLabel.textContent='Erneut laden';
      slip.title='Physik konnte nicht geladen werden. Noch einmal versuchen';
      return false
    }finally{
      slip.disabled=false;slip.removeAttribute('aria-busy')
    }
  }
  async function choose(name){
    const id=++request;
    // Finish standing before starting another action. A paused cut remains
    // an immediate preview, just like every other pose in the inspector.
    if(clip==='Fall'&&name!=='Fall'&&!stage.paused&&!ride.finished&&ride.time>=1.56){
      queued=queued===name?null:name;
      for(const b of clipButtons)b.toggleAttribute('data-next',b.dataset.clip===queued);
      return
    }
    queued=null;
    for(const b of clipButtons)b.removeAttribute('data-next');
    if(name==='Fall'&&!ride.doll&&(!await enableFall()||id!==request))return;
    if(name==='Fall'&&clip===name&&ride.finished){play.click();return}
    release();clip=name;
    held=stage.paused;
    if(held){elapsed=preview[clip];coat?.reset();station.hall.reset()}
    ride.cut(clip,held?elapsed:null);
    updatedClip();refresh()
  }
  for(const button of clipButtons)button.onclick=()=>choose(button.dataset.clip);
  document.addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.target.matches('input')||e.key.toLowerCase()!=='r')return;
    e.preventDefault();slip.click()
  },{signal:abort.signal});
  time.oninput=()=>{
    pause(true);release();held=true;elapsed=time.valueAsNumber;
    ride.seek(elapsed);coat?.reset();station.hall.reset();refresh()
  };
  function setPose(key,value){
    if(motion)motion.manual[key]=value;
    else actor.pose(key,value)
  }
  const auto=$('#auto');
  function automatic(active){
    pressed(auto,active);auto.textContent=active?'Automatik':'Automatik starten'
  }
  for(const entry of hud)entry.el.oninput=()=>{
    entry.last=-1;setPose(entry.el.dataset.morph,entry.el.valueAsNumber/100);automatic(false);refresh()
  };
  auto.onclick=()=>{
    const active=auto.getAttribute('aria-pressed')!=='true';
    if(active){
      if(motion)motion.reset();
      else for(const input of sliders)actor.pose(input.dataset.morph,null)
    }else for(const input of sliders)setPose(input.dataset.morph,input.valueAsNumber/100);
    automatic(active);refresh()
  };
  follow.onchange=refresh;
  ride.cut(clip,elapsed);ride.resume();updatedClip();
  step(0);
  status.textContent='Bahnsteig und Licht werden vorbereitet …';
  if(boot)boot.built=performance.now();
  await station.warmup();
  await stage.warmup();
  if(boot)boot.linked=performance.now();
  await station.prime(abort.signal);
  if(boot)boot.prime=performance.now();
  if(abort.signal.aborted)return;
  stage.onResize=redraw;
  stage.onContext=lost=>{if(!lost)refresh()};
  stage.start(step);pause(reduced);
  stage.draw(0);
  $('fieldset').disabled=false;
  fullView(stage,scale);
  $('#sound').disabled=false;
  $('#rig').disabled=false;$('#center').disabled=false;
  if(inspect){
    boot.ready=performance.now();
    window.actorReview={actor,stage,station,crop,ride,ticket,coat,audio,boot}
  }
  status.hidden=true
}

start().catch(error=>{
  if(abort.signal.aborted)return;
  stage?.dispose();
  status.textContent='Die Figur konnte nicht geladen werden. Öffne das Labor über den lokalen Server mit aktiviertem WebGL 2.';
  console.error(error)
});
