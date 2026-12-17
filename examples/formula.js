import * as T from 'three';
import {Stage} from '../engine/runtime.js';
import {readKit} from '../engine/kit-runtime.js';
import {DriverInput,touchAvailable} from '../engine/driver-input.js';
import {memoryOf} from '../engine/lifetime.js';
import {plan} from './formula-plan.js';
import {FormulaSession,recordKey} from './formula-race.js';
import {loadFormulaMaps,RaceSound} from './formula-media.js';
import {FormulaView} from './formula-view.js';
import {RacePanel} from './formula-panel.js';

const $=id=>document.getElementById(id);
const progress=text=>{$('progress').textContent=text};
const capture=globalThis.__saltCapture===true;
const cancel=new AbortController(),{signal}=cancel;
let stage;
function shutdown(){
  cancel.abort();stage?.dispose()
}
addEventListener('pagehide',e=>{if(!e.persisted)shutdown()},{signal});

async function boot(){
  const began=performance.now(),scene=await readKit('formula',plan,{signal});
  const warnings=[],key=recordKey(scene);
  let best=null,stored=0;
  if(!capture)try{
    const text=localStorage.getItem(key);
    if(text&&text.length<720000)best=JSON.parse(text)
  }catch{warnings.push('Kein Zugriff auf die gespeicherte Runde.')}
  const race=new FormulaSession(scene,best);
  const canvas=$('scene'),cfg=scene.controls;
  if(capture)document.body.classList.add('capture');
  stage=new Stage({canvas,camera:new T.PerspectiveCamera(cfg.fov,1,.095,2100),
    fps:0,minFps:36,measure:true,adaptive:!capture,minScale:.49,maxPixels:1920*1080,
    offscreen:true,continuous:!capture});
  stage.renderer.info.autoReset=false;
  progress('Asphalt, Meer und Karosserie');
  const [media,audio]=await Promise.all([
    loadFormulaMaps(scene).then(v=>stage.own(v)),
    RaceSound.prepare(scene,warnings).then(v=>stage.own(v)),
    document.fonts.load('italic 800 48px "Barlow Condensed"'),
    document.fonts.load('600 16px Barlow')
  ]);
  if(signal.aborted){media.dispose();audio.dispose();signal.throwIfAborted()}
  const view=new FormulaView(stage,scene,race,media);
  const memory=memoryOf(stage.scene);
  const panel=new RacePanel(scene,race,view,audio,memory,signal);
  const touch=touchAvailable(canvas);
  document.body.toggleAttribute('data-drive-touch',touch);
  const driver=stage.own(new DriverInput(canvas,{touch:touch?$('touch'):false,deadzone:cfg.deadzone}));
  const controls={};
  let paused=false,manualFrame=capture,clock=0,startupMS;
  const focus=()=>canvas.focus({preventScroll:true});
  function hold(value){
    paused=value;
    driver.pause(paused||race.guided||manualFrame);audio.hold(paused||manualFrame);
    stage.continuous=!paused&&!manualFrame;
    if(!paused&&!manualFrame){stage.start();stage.request();focus()}
  }
  function launch(guided=false){
    if(capture)return;
    manualFrame=false;clock=0;
    panel.close();race.launch(guided);panel.stateTo(guided?'guided':'drive');
    hold(false);audio.unlock();stage.stats.reset()
  }
  function menu(reason){
    if(capture||manualFrame)return;
    hold(true);panel.open(reason)
  }
  function resume(){
    if(!panel.menu.open)return;
    if(race.mode==='finished'){home();return}
    panel.close();hold(false);audio.unlock()
  }
  function home(){
    panel.close();manualFrame=false;
    race.reset();driver.reset();panel.stateTo('ready');
    clock=0;hold(false)
  }
  function action(name){
    if(capture)return;
    switch(name){
      case 'drive':launch(false);break;
      case 'tour':launch(true);break;
      case 'restart':launch(race.guided);break;
      case 'resume':resume();break;
      case 'home':home();break;
      case 'pause':if(paused)resume();else if(race.mode!=='ready')menu('pause');break;
      case 'help':if(paused)resume();else menu('help');break;
      case 'recover':
        if(!race.guided&&!paused&&race.mode==='running'){
          race.recover();driver.reset();panel.notice('Wagen zurückgesetzt')
        }
        break;
      case 'sound':audio.toggle();break;
      case 'metrics':panel.metrics();break;
      case 'camera':view.camera.cycle();break;
      case 'assist':
        race.assist=race.assist?0:(cfg.assist||.49);
        panel.notice('Lenkhilfe '+(race.assist?'an':'aus'));break;
      case 'guide':
        view.guide=!view.guide;panel.notice('Ideallinie '+(view.guide?'an':'aus'));break;
      default:return
    }
    panel.labels();
    if(!paused)focus();
    stage.request()
  }
  $('overlay').addEventListener('click',e=>{
    const button=e.target.closest('button[data-action]');
    if(button)action(button.dataset.action)
  },{signal});
  panel.menu.addEventListener('cancel',e=>{e.preventDefault();resume()},{signal});
  const shortcuts={KeyC:'camera',KeyH:'help',KeyM:'sound',KeyF:'assist',KeyL:'guide',KeyR:'recover',F2:'metrics',Escape:'pause'};
  addEventListener('keydown',e=>{
    if(capture||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return;
    if(panel.menu.open){
      if(e.code==='Escape'){e.preventDefault();resume()}
      return
    }
    if(race.mode==='ready'&&(e.code==='KeyW'||e.code==='ArrowUp'||e.code==='Enter'&&e.target===canvas)){
      e.preventDefault();launch(false);return
    }
    const key=shortcuts[e.code];
    if(key){e.preventDefault();action(key)}
  },{signal});
  const pauseOnLeave=()=>{
    if(!paused&&!manualFrame&&race.mode!=='ready'&&race.mode!=='finished')menu('pause')
  };
  addEventListener('blur',pauseOnLeave,{signal});
  stage.onVisibility=visible=>{
    if(!visible)pauseOnLeave();
    audio.hold(!visible||paused||manualFrame)
  };
  stage.onContext=lost=>{
    $('loading').hidden=!lost;
    if(lost){progress('Grafik wird wiederhergestellt');pauseOnLeave()}
    else{view.camera.nextCut=true;stage.request()}
  };
  stage.step=dt=>{
    const advance=!paused&&!manualFrame;
    if(advance){
      clock+=dt;
      driver.sample(controls);
      if(race.mode==='ready'&&controls.throttle>.35)launch(false);
      race.advance(dt,controls);
      if(race.changed!==stored){
        stored=race.changed;
        try{localStorage.setItem(key,JSON.stringify(race.best))}
        catch{if(warnings.length<8)warnings.push('Bestzeit nur für diese Sitzung verfügbar.')}
      }
    }
    const pose=view.update(advance?dt:0,clock);
    if(!capture){
      panel.update(clock);
      if(advance)audio.update(pose,stage.camera,view.camera.view==='cockpit',view.shade,view.signal);
      if(advance&&race.mode==='finished')menu('finished')
    }
  };
  progress('Licht und Instrumente');
  view.update(0,0);
  await stage.warmup();
  if(signal.aborted)signal.throwIfAborted();
  stage.draw(0);
  startupMS=Math.round(performance.now()-began);
  $('loading').hidden=true;
  if(capture)hold(true);
  else{stage.start();focus()}

  function report(){
    const a=view.report(),state=race.report(),p=view.pose;
    return {kit:'formula',name:scene.name,time:clock,phase:race.mode,camera:a.camera,
      paused,manualFrame,controls:panel.state,menu:panel.reason||null,assist:race.assist,
      visible:[a.camera==='nose'?'front-wing':a.camera==='cockpit'?'instruments':'car','circuit',
        ...(view.shade>.8?['tunnel']:['sky','landscape']),...(a.visibleGhost?['ghost']:[])],
      counts:{stations:race.track.count,trees:a.vegetation,sailboats:a.harbour.sailboats,
        garages:scene.world.pits.garages,flags:scene.world.flags},
      race:state,vehicle:{x:p.x,y:p.y,z:p.z,yaw:p.yaw,throttle:p.throttle,brake:p.brake,steer:p.steer,
        speedKmh:p.speed*3.6,tyres:p.wheels.map(w=>w.material),grip:p.wheels[0].grip},
      frame:stage.report(),view:a,memory,audio:audio.report(),startupMS,warnings:warnings.slice(-6)}
  }
  // Inspect the real car, track and environment. The DOM is optional for
  // capture, and ray coordinates are normalized against the visible viewport.
  function hit(x,y){
    if(![x,y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))throw RangeError('Expected normalized coordinates.');
    const node=document.elementFromPoint(x*innerWidth,y*innerHeight)?.closest('button[data-action]');
    if(node)return {kind:'control',id:node.dataset.action,label:node.getAttribute('aria-label')||node.textContent.trim()};
    const picker=new T.Raycaster(),ndc=view.lens.sourceNDC(new T.Vector2(x*2-1,1-y*2));
    picker.setFromCamera(ndc,stage.camera);
    const intersection=picker.intersectObject(stage.scene,true).find(rec=>{
      if(!rec.object.isMesh||rec.object.name==='Sky'||rec.object.material.transparent)return false;
      for(let o=rec.object;o;o=o.parent)if(!o.visible)return false;
      return true
    });
    if(!intersection)return {kind:'sky',id:'sky',label:'Cielo'};
    const {object,point}=intersection,label=object.name||scene.name;
    let kind=object.name?.startsWith('Circuit ')?'road':label==='Mare'?'water':'world';
    for(let o=object;o;o=o.parent)if(o===view.car.root)kind='car';
    return {kind,id:kind==='car'?String(scene.vehicle.livery.number):label,label,
      world:point.toArray().map(n=>Math.round(n*100)/100)}
  }
  function seek(at){
    if(!Number.isFinite(at)||at<0||at>720)throw RangeError('Expected preview seconds in [0,720].');
    manualFrame=true;stage.stop();hold(true);panel.close();driver.reset();
    view.camera.mode=cfg.camera;view.camera.nextCut=true;
    race.reset();clock=0;
    if(at>0){
      race.launch(true);
      const n=Math.floor(at*60);
      let i=0;
      for(;i<n&&race.mode!=='finished';i++)race.advance(1/60,controls);
      if(race.mode!=='finished'&&at-n/60>1e-8)race.advance(at-n/60,controls);
      clock=race.mode==='finished'?2.5+race.elapsed:at
    }
    panel.stateTo(at?'guided':'ready');
    stage.time=clock;view.update(0,clock);
    stage.scene.updateMatrixWorld();
    return {time:clock}
  }
  return {report,hit,seek,
    frame(){stage.draw(0);return {time:clock}},
    start:launch,pause:()=>action('pause'),home,resetMetrics(){stage.stats.reset()},
    view(mode){
      if(!['chase','cockpit','nose'].includes(mode))throw RangeError('Unknown camera');
      view.camera.mode=mode;view.camera.nextCut=true;panel.labels();stage.request()
    },dispose:shutdown}
}

const ready=boot().then(api=>{globalThis.formula=api;return true});
globalThis.saltKit={
  ready,
  async seek(at){await ready;return globalThis.formula.seek(at)},
  async frame(){await ready;return globalThis.formula.frame()},
  async report(){await ready;return globalThis.formula.report()},
  async hit(x,y){await ready;return globalThis.formula.hit(x,y)}
};
ready.catch(error=>{
  if(signal.aborted)return;
  console.error(error);
  $('loading').hidden=false;
  progress('Start fehlgeschlagen. WebGL 2 und die lokalen Streckendaten werden benötigt.');
  shutdown()
});
