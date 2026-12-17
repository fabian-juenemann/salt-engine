import * as T from 'three';
import {Stage,settled} from '../engine/runtime.js';
import {descent,solidHall,locations,vertical,sensitivity} from './pool-descent.js';
import {Swim} from '../engine/swim.js';
import {Ladder} from '../engine/ladder.js';
import {Input} from '../engine/input.js';
import {PoolSound} from './pool-sound.js';
import {capturePhoto} from '../engine/photo.js';
import {LensPass} from '../engine/lens.js';
import {damp,smooth} from '../engine/math.js';
import {SwimmerWake,WaterPointer} from '../engine/dive-effects.js';
import {makePool} from './pool-scene.js';
import {pool as bounds} from './bath-layout.js';

const $=id=>document.getElementById(id);
const pressed=(button,on)=>button.setAttribute('aria-pressed',String(!!on));
function notice(text,timeout=1850){
  const el=$('message');clearTimeout(notice.timer);el.hidden=false;el.textContent=text;
  if(timeout)notice.timer=setTimeout(()=>{el.hidden=true},timeout)
}
function save(blob,width,height){
  const a=document.createElement('a'),url=URL.createObjectURL(blob);
  a.download='Flutbad-'+Date.now()+'.jpg';a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
  notice('Foto aufgenommen · '+width+' × '+height)
}
async function photograph(stage,pool){
  const button=$('photo');
  if(button.disabled||stage.lost||stage.disposed)return;
  button.disabled=true;notice('Mehrfachbelichtung läuft',0);
  const release=stage.hold(),r=stage.renderer,live=pool.lens;
  let still;
  try{
    if(!live.hdr&&!r.extensions.has('EXT_color_buffer_half_float')){
      stage.draw();
      const blob=await new Promise(resolve=>stage.canvas.toBlob(resolve,'image/jpeg',.955));
      if(!blob)throw Error('Screenshot unavailable');
      save(blob,stage.dimensions.x,stage.dimensions.y);return
    }
    const gain=live.autoExposure?.enabled?(await live.readExposure(r)).gain:live.exposure;
    const limit=pool.lean?870000:1510000;
    const scale=Math.min(1,Math.sqrt(limit/(stage.width*stage.height)),1900/Math.max(stage.width,stage.height));
    const width=Math.round(stage.width*scale),height=Math.round(stage.height*scale);
    still=new LensPass(r,{...pool.grade,droplets:live.droplets,packed:live.packed,exposure:1,temporal:false,
      autoExposure:false,shutter:0,aperture:0});
    still.grade.copy(live.grade);
    const result=await capturePhoto(stage,{width,height,samples:pool.lean?6:12,precision:'half',bytes:58*2**20,
      type:'image/jpeg',quality:.958,focus:pool.line.underwater?2.45:7.6,aperture:.006,
      exposure:gain*(r.toneMapping===T.NoToneMapping?1:r.toneMappingExposure),
      render(view){still.render({...view,dimensions:{x:view.target.width,y:view.target.height}})}});
    save(result.blob,width,height)
  }catch(e){console.warn(e);notice('Das Foto konnte nicht gespeichert werden.')}
  finally{still?.dispose();button.disabled=false;release()}
}
async function run(){
  const canvas=$('view'),now=performance.now();
  let stage;
  try{stage=new Stage({canvas,measure:true,minFps:42,maxPixels:2304000,adaptive:!location.search.includes('fest=1')})}
  catch(e){if(!canvas.getContext('webgl2')){location.replace('../fallback/?auto=1');return}throw e}
  const {camera,renderer}=stage;
  const pool=await makePool(stage),load=performance.now()-now;
  const {world,rails}=solidHall();
  const sound=stage.own(new PoolSound(stage,camera));
  pool.onBreath=point=>sound.breathe(point);
  let paused=false,night=false,dive=false;
  const input=stage.own(new Input(canvas,{touch:'split',hover:false,label:'Gehen mit WASD, mit der Maus umsehen, C zum Tauchen'}));
  input.bind('dive',['KeyC','PadButton2','Dive']);
  const rig=stage.own(new Swim(camera,{world,feet:{x:-2.01,y:.25,z:9.12},radius:.19,level:0,
    bounds:{minX:bounds[0],minZ:bounds[1],maxX:bounds[2],maxZ:bounds[3]},floatEye:.18,
    speed:2.33,swimSpeed:1.75,runSpeed:4.29,stepHeight:.245,bob:.023,lean:.011,jumpHeight:.23,
    turnSpeed:1.9,sensitivity,reducedMotion:pool.caps.reduceMotion,
    onStep:(material,side,actor)=>sound.step(material,actor.feet),
    onCross:wet=>sound.splash(camera.position,wet?.68:.477)}));
  const ladders=rails.map(o=>stage.own(new Ladder(rig,o)));
  const buttons=Array.from($('spots').children).slice(0,3);
  const route=descent(),glide=$('glide'),keysHint=$('keys'),initialHint=[...keysHint.childNodes];
  let guiding=false,progress=-1;
  const ascent=$('climb');
  let action=null;
  function climb(){
    const next=ladders.find(l=>l.start());
    if(!next)return;
    endTour();diving(false);activate()
  }
  ascent.onclick=climb;
  function hint(){
    let mode=null;
    for(const l of ladders)if((mode=l.available))break;
    if(mode===action)return;
    action=mode;ascent.hidden=!mode;
    if(mode)ascent.textContent=mode==='up'?'E · Aussteigen':'E · Ins Wasser'
  }
  const restoreDive=()=>input.set('Dive',+dive);
  canvas.addEventListener('focus',restoreDive);window.addEventListener('focus',restoreDive);
  stage.own({dispose(){
    canvas.removeEventListener('focus',restoreDive);window.removeEventListener('focus',restoreDive)
  }});
  const activate=()=>canvas.focus({preventScroll:true});
  function diving(on){
    dive=on;input.set('Dive',+dive);pressed($('dive'),dive)
  }
  function endTour(keep=false){
    if(!guiding)return;
    guiding=false;route.stop();
    pressed(glide,false);glide.title='Tauchgang starten (4)';
    glide.setAttribute('aria-label','Tauchgang starten');
    glide.querySelector('span').textContent='Tauchgang';
    keysHint.replaceChildren(...initialHint);
    diving(keep&&route.down('dive'))
  }
  function tour(){
    if(guiding){endTour(true);activate();return}
    locationAt(0);route.start();guiding=true;
    progress=-1;glide.style.setProperty('--swim',0);
    buttons.forEach(b=>pressed(b,false));place=-1;
    pressed(glide,true);glide.title='Selbst übernehmen (4)';
    glide.setAttribute('aria-label','Übernehmen und selbst schwimmen');
    glide.querySelector('span').textContent='Übernehmen';
    keysHint.textContent='Bewegen oder ziehen zum Übernehmen · Antippen für Wellen und Luftblasen'
  }
  const trail=new SwimmerWake(pool.ripples,{bed:pool.line.level-pool.line.depth});
  let place=-1;
  function locationAt(i){
    endTour();
    const [x,y,z,yaw,pitch]=i===2&&camera.aspect<.87?vertical:locations[i];
    for(const l of ladders)l.cancel();
    input.reset();
    if(!rig.teleport({x,y,z},yaw,pitch))throw Error('Standort belegt');
    place=i;trail.reset(i>0);diving(i===2);
    buttons.forEach((b,j)=>pressed(b,i===j));pool.cut();
    if(sound.active)sound.mix.stopGroup('breath');
    if(i>0)pool.ripples.impact(x-.13,z-.52,.425,.007);
    if(stage.paused)stage.draw();
    activate()
  }
  const impulse=new WaterPointer();
  function splash(p){
    const kind=impulse.set(camera,p,pool.lens).splash(pool.line,pool.ripples,pool.wake);
    if(kind==='bubble')sound.breathe(impulse.point);
    if(kind==='wave')sound.splash(impulse.point,.762)
  }
  let soundId=0;
  async function toggleSound(){
    const id=++soundId,button=$('sound'),was=sound.enabled;
    const pending=on=>{
      button.setAttribute('aria-busy',String(on));
      button.setAttribute('aria-label',on?'Tonstart abbrechen':'Raumklang');
      button.title=on?'Tonstart abbrechen (M)':'Raumklang (M)'
    };
    if(sound.loading&&sound.cancelStart()){pressed(button,false);pending(false);return}
    try{
      if(!was)pending(true);
      const on=await sound.toggle();
      if(id!==soundId||stage.disposed)return;
      pressed(button,on);
      if(!was&&!on)notice('Ton ist im Browser derzeit gesperrt.')
    }catch(e){
      if(id===soundId&&!stage.disposed){
        pressed(button,false);console.warn(e);notice('Ton ist auf diesem Gerät nicht verfügbar.')
      }
    }finally{if(id===soundId&&!stage.disposed)pending(false)}
  }
  const hold=flag=>{
    input.pause(flag);rig.pause(flag);stage.pause(flag);
    if(!flag)input.set('Dive',+dive)
  };
  function pause(){
    paused=!paused;hold(paused);pressed($('pause'),paused);
    $('pause').querySelector('use').setAttribute('href',paused?'#resume':'#stop');
    $('pause').setAttribute('aria-label',paused?'Fortsetzen':'Pause');
    $('meter').textContent=paused?'Pause':'Live'
  }
  function guide(){
    const d=$('guide');if(d.open)return;
    $('details').textContent=(pool.lean?'Leicht':'Voll')+' · '+stage.dimensions.x+' × '+stage.dimensions.y+
      ' · '+(pool.output.active?'HDR-Ausgabe':'SDR-Ausgabe')+' · '+(pool.lens.temporal?.enabled?'Zeitliche Glättung':'Direktes Bild');
    hold(true);d.showModal()
  }
  $('guide').onclose=()=>{hold(paused);activate()};
  buttons.forEach((b,i)=>b.onclick=()=>locationAt(i));
  const controls={
    glide:tour,
    dive(){endTour(true);if(rig.mode==='dry')locationAt(2);else diving(!dive)},
    night(){night=!night;pressed($('night'),night);if(paused){pool.daylight=night?.014:1;pool.probe.invalidate()}},
    lamp(){pool.lamp=!pool.lamp;pressed($('lamp'),pool.lamp)},
    sound:toggleSound,photo:()=>photograph(stage,pool),pause,help:guide
  };
  for(const [id,fn] of Object.entries(controls))$(id).onclick=()=>{
    if(id!=='help')activate();fn();if(paused&&['lamp','night'].includes(id))stage.draw()
  };
  const keys={KeyE:ascent,Digit1:buttons[0],Digit2:buttons[1],Digit3:buttons[2],Digit4:glide,KeyF:$('lamp'),KeyM:$('sound'),
    KeyT:$('night'),KeyP:$('photo'),Escape:$('pause'),F1:$('help')};
  const shortcut=e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.repeat||$('guide').open)return;
    if(e.code==='KeyH'){$('hud').hidden=!$('hud').hidden;activate()}
    if(e.code==='KeyC'){endTour();if(dive)diving(false)}
    if(keys[e.code]){e.preventDefault();keys[e.code].click()}
  };
  document.addEventListener('keydown',shortcut);
  const hot=()=>{if($('hud').hidden){$('hud').hidden=false;activate()}};
  canvas.addEventListener('dblclick',hot);
  stage.own({dispose(){
    document.removeEventListener('keydown',shortcut);
    canvas.removeEventListener('dblclick',hot);
    for(const b of [ascent,...buttons,...Object.keys(controls).map($)]){b.onclick=null;b.disabled=true}
    $('guide').onclose=null
  }});
  stage.onContext=lost=>{
    if(lost)notice('Grafik wird wiederhergestellt',0);
    else{pool.reset();notice('Bild wiederhergestellt')}
  };
  let meterTime=0,meterFrames=0;
  stage.onActivity=on=>{
    meterTime=0;meterFrames=0;
    sound.pause(!on);if(!on)input.reset();else input.set('Dive',+dive)
  };
  function animate(dt,t){
    input.frame();
    let onSteps=false;
    for(const l of ladders)if(l.update(dt)){onSteps=true;break}
    if(guiding&&(onSteps||input.delta.x||input.delta.y||input.axis('left','right')||input.axis('back','forward')||
      input.axis('lookLeft','lookRight')||input.axis('lookDown','lookUp')||input.down('dive')||input.down('jump')))endTour(true);
    if(guiding){
      route.update(rig,dt,camera.aspect<.87);
      const n=Math.floor(100*route.progress);
      if(n!==progress){
        progress=n;glide.style.setProperty('--swim',n/100);pressed($('dive'),route.down('dive'))
      }
      if(!route.active)endTour(true)
    }else if(!onSteps)rig.update(input,dt);
    const fov=61+(pool.caps.reduceMotion?0:11*smooth(.12,1.58,-camera.position.y));
    if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix()}
    hint();
    if(input.pointer.tap)splash(input.pointer.tap);
    if(input.pressed('pause'))pause();
    const depth=rig.immersion,contact=trail.update(rig,t,dt),speed=trail.speed;
    if(place>=0&&(speed>.05||dive!==(place===2))){
      place=-1;for(const b of buttons)pressed(b,false)
    }
    if(contact<0&&dive)diving(false);
    if(contact>0)sound.splash(rig.feet,.99);
    const target=night?.014:1;
    if(pool.daylight!==target){
      let next=damp(pool.daylight,target,1.9,dt);
      if(Math.abs(next-target)<.0017){next=target;pool.probe.invalidate()}
      pool.daylight=next
    }
    sound.update(dt,{depth,speed,night,hearing:pool.line.fraction,underwater:pool.line.underwater});
    const now=performance.now();
    if(!meterTime)meterTime=now;
    else if(!stage.paused){
      meterFrames++;
      if(now-meterTime>580){
        $('meter').textContent=(pool.output.active?'HDR · ':'')+Math.round(1000*meterFrames/(now-meterTime))+' FPS';
        meterFrames=0;meterTime=now
      }
    }
  }
  locationAt(0);
  // Include the dormant breath emitter in the first compilation.
  pool.wake.mesh.visible=true;
  await Promise.all([stage.warmup(),pool.lens.warmup(stage)]);pool.wake.clear();
  const compiled=performance.now()-now;
  stage.draw();await settled(renderer,{timeout:8500});
  stage.stats.invalidate();
  $('loading').hidden=true;$('hud').hidden=false;$('meter').textContent='Live';activate();
  function close(){if(!stage.disposed){clearTimeout(notice.timer);stage.dispose()}}
  window.addEventListener('pagehide',e=>{if(!e.persisted)close()});
  window.pool={stage,rig,input,world,ladders,route,view:pool,load,compiled,first:performance.now()-now,locationAt,close,
    sound,get audio(){return sound.audio},get mix(){return sound.mix},get enabled(){return sound.enabled},get dive(){return dive}};
  stage.start(animate)
}
run().catch(e=>{console.error(e);$('progress').textContent='Die Halle konnte nicht geladen werden. Bitte WebGL 2 prüfen.'})
