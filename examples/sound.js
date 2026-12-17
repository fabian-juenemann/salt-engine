import {Box3,Object3D,Ray,Vector2,Vector3,Vector4} from 'three';
import {PulseGate} from '../engine/rhythm.js';
import {NoteLoop} from '../engine/spatial-instrument.js';
import {LevelMeter} from '../engine/audio-scope.js';
import {Cloth} from '../engine/cloth.js';
import {clamp,damp} from '../engine/math.js';
import {soundRig,melody,answer,names,ratios,base,wireAt} from './sound-score.js';
import {buildHall} from './sound-hall.js';
import {flatHall} from './sound-fallback.js';

const $=id=>document.getElementById(id);
const view=$('view'),power=$('power'),play=$('play'),screen=$('screen'),room=$('room'),record=$('record');
const volume=$('volume'),tempo=$('tempo'),mic=$('mic'),beats=$('beats').children;
const motion=matchMedia('(prefers-reduced-motion: reduce)');
const width=3.2,height=1.78,bottom=.61,top=bottom+height;
const micZ=1.25,micY=.59,screenZ=1.10,screenW=1.09,screenH=.62;
const listener=new Object3D(),shield=new Box3(),soundRay=new Ray(),crossing=new Vector3();
listener.position.set(0,micY,micZ);
const reduced=()=>motion.matches;
let running=!reduced(),enabled=false,covered=false,cover=0,clock=0,age=10;
let held=-1,grip=-1,releaseAt=0,note=0,voice=null,audio=null,disposed=false,suspendTimer,serial=0;
let level=0,peakL=0,peakR=0,hits=0,lastDrag=0;
let outside=false,aperture=0,rest=0,hover=-1;
let micTarget=0;
const register={gut:'Warm',silk:'Sanft',wire:'Hell'};
let movingMic=false,offsetX=0,keyHeight=.5,binaural=false;
const hand=new Vector3(),source=names.map(()=>new Vector3()),indices=new Int32Array(8).fill(-1);
const selected=new Vector2(.0625,.5),pulse=new Vector2(.0625,.5),gate=new PulseGate(2.5);
const strings=names.map(()=>new Vector4(0,9,.5,0));
const cloth=new Cloth({
  cols:49,rows:25,width,height:height+.05,origin:[0,top,0],ground:null,maxSpheres:0,
  quality:view.clientWidth<700?3:4,
  wind:(t,out)=>out.set(.12,0,reduced()?.24:.86+.42*Math.sin(t*1.6)+.28*Math.sin(t*2.7))
});
for(let i=0;i<cloth.cols;i++)cloth.pin(cloth.index(i,24),[width*(i/48-.5),bottom,0]);
for(let j=4;j<24;j+=4){
  const y=top-j/24*height;
  cloth.pin(cloth.index(0,j),[-width/2,y,0]).pin(cloth.index(48,j),[width/2,y,0])
}

function obstruction(a,b){
  if(cover<.01)return 0;
  a??=listener.position;
  soundRay.origin.copy(a);soundRay.direction.subVectors(b,a).normalize();
  return soundRay.intersectBox(shield,crossing)&&crossing.distanceToSquared(a)<b.distanceToSquared(a)?1:0
}

function setPower(value){
  enabled=value;sequence.resetClock();
  power.setAttribute('aria-pressed',String(enabled));
  power.setAttribute('aria-label',enabled?'Stummschalten':'Ton einschalten');
  power.title=power.getAttribute('aria-label')
}
function setHeadphones(on){
  binaural=on;
  $('headphones').setAttribute('aria-pressed',String(on));
  $('headphones').title=on?'Zurück zu Stereo':'Raumklang für Kopfhörer einschalten';
  audio?.bus.headphones(on)
}
function mute(){
  serial++;clearTimeout(suspendTimer);setPower(false);
  if(audio){
    audio.bus.mixer.mute(true);audio.bus.fade(.03);
    suspendTimer=setTimeout(()=>{
      if(!enabled&&!disposed){audio.bus.clear();audio.bus.mixer.pause()}
    },75)
  }
  voice=null;level=peakL=peakR=0;meterL.update(0);meterR.update(0)
}
async function toggleSound(){
  if(enabled){mute();return}
  clearTimeout(suspendTimer);
  const request=++serial;
  try{
    audio??=soundRig(volume.valueAsNumber*.0045,obstruction,outside,binaural);
    audio.bus.headphones(binaural).running(running);
    const m=audio.bus.mixer;
    setPower(true);m.pause(false);
    const unlocked=await m.unlock();
    if(request!==serial||disposed)return;
    if(!unlocked)throw Error('Audio gesperrt');
    $('status').hidden=true;m.mute(false,.01);m.update(listener);audio.space(outside,0);
    strike(note,selected.y);pulseOnce();wake()
  }catch{
    if(disposed||request!==serial)return;
    mute();$('status').textContent='Audio ist nicht verfügbar. Bitte den Ton erneut einschalten.';
    $('status').hidden=false
  }
}
const [meterL,meterR]=['left','right'].map(id=>new LevelMeter($(id),{floor:-65,ceiling:-16}));
function measure(now){
  if(!enabled||!audio)return;
  if(audio.bus.context.state!=='running'){
    level=0;meterL.update(0);meterR.update(0);return
  }
  const [a,b]=audio.bus.meters;a.update(now);b.update(now);
  peakL=Math.max(peakL,a.rms);peakR=Math.max(peakR,b.rms);
  meterL.update(a.level+1e-6);meterR.update(b.level+1e-6);
  level=clamp((a.level+b.level)*22)
}

function unhook(){
  if(grip>=0)cloth.release(grip);
  grip=-1
}
function wave(){age=0;pulse.copy(selected)}
function pulseOnce(){if(gate.trigger())wave()}
function strike(i,y=.5,late=0,keep=false){
  unhook();note=i;hits++;peakL=peakR=0;
  selected.set((i+.5)/8,clamp(y,.10,.9));
  grip=indices[i]=cloth.uvIndex(selected.x,selected.y);
  cloth.point(grip,hand);hand.z=reduced()?.045:.125+.075*selected.y;
  cloth.grab(grip,hand);releaseAt=keep?Infinity:clock+.075;
  source[i].copy(hand);strings[i].set(1,0,selected.y,0);
  $('timbre').textContent=register[wireAt(selected.y)];
  $('note').textContent=names[i];$('frequency').textContent=Math.round(base*ratios[i])+' Hz';
  if(enabled&&audio)voice=audio.play(i,source[i],selected.y,late)
}
function lightBeat(index){
  for(let i=0;i<8;i++)beats[i].classList.toggle('active',i===index)
}
const sequence=new NoteLoop({length:8,gate,onPulse:wave,onStep:(e,late)=>{
  if(!e.part||sequence.complete)return;
  const n=answer(e.beat);
  if(n===undefined)return;
  const pos=source[n];
  indices[n]=cloth.uvIndex((n+.5)/8,.34);cloth.point(indices[n],pos);
  strings[n].set(.48,0,.34,0);
  if(enabled&&audio)audio.play(n,pos,.34,late,true)
},onBeat:(e,custom,late)=>{
  lightBeat(e.beat%8);
  if(!custom&&enabled&&audio&&e.beat%4===0)audio.bass(e.beat);
  strike(custom?.i??melody[e.beat%melody.length],custom?.v??.53+.22*Math.sin(e.beat*1.8),late)
}});
const phrase=sequence.notes;
function setRunning(value){
  running=value;sequence.resetClock();play.setAttribute('aria-pressed',String(running));
  play.title=running?'Tonfolge pausieren':'Tonfolge abspielen';play.setAttribute('aria-label',play.title);
  if(enabled)audio?.bus.running(running);
  if(!running)audio?.bus.fade(.08)
}
function scoreReadout(){
  const n=phrase.length,recording=sequence.recording;
  $('track').textContent=n===8?'Deine Folge':recording?'Einspielen':'Tonfolge';
  $('recordLabel').textContent=recording?n+'/8 · Abbruch':n===8?'Folge löschen':'Folge einspielen';
  record.setAttribute('aria-pressed',String(recording));
  record.title=recording?'Einspielen abbrechen':n===8?'Originale Tonfolge wiederherstellen':'Acht Töne als Schleife spielen';
  record.setAttribute('aria-label',record.title);
  for(let i=0;i<8;i++){
    const slot=phrase[i];
    beats[i].classList.toggle('taken',!!slot);beats[i].style.height=slot?6+slot.i*1.4+'px':''
  }
}
function manual(i,v,keep=false){
  if(running)setRunning(false);
  // Damp the previous hand-played string without cutting its room tail.
  else voice?.fade(i===note?.05:.18,.046);
  strike(i,v,0,keep);pulseOnce();
  let label=names[i]+', '+Math.round(base*ratios[i])+' Hertz, '+register[wireAt(selected.y)]+(enabled?'':'. Ton ausgeschaltet.');
  if(sequence.recording){
    sequence.record({i,v:selected.y});lightBeat(phrase.length-1);
    if(sequence.complete){
      setRunning(true);
      label+=' Deine Folge läuft.'
    }else label+=' Ton '+phrase.length+' von acht.';
    scoreReadout()
  }
  $('announce').textContent=label;wake()
}
function toggleRecord(){
  release();
  if(sequence.recording||phrase.length){
    sequence.clear();lightBeat(-1);
    $('announce').textContent='Die ursprüngliche Tonfolge ist wieder verfügbar.'
  }else{
    setRunning(false);sequence.begin();lightBeat(-1);
    $('announce').textContent='Acht Töne spielen. Die Folge wiederholt sich automatisch.'
  }
  scoreReadout();wake()
}
function setScreen(value){
  covered=value;screen.setAttribute('aria-checked',String(value));
  $('path').textContent=value?'Tiefpass 650 Hz':'Direktschall'
}
function setRoom(open){
  outside=open;room.setAttribute('aria-pressed',String(open));
  $('roomLabel').textContent=open?'Saal schließen':'Saal öffnen';
  $('roomName').textContent=open?'Am See':'Kuppelsaal';
  if(enabled)audio?.space(open,reduced()?.07:1.04)
}
function fillBar(slider){
  const progress=(slider.valueAsNumber-slider.min)/(slider.max-slider.min);
  slider.style.setProperty('--value',100*progress+'%')
}
// In particular, dragging the pickup must not reschedule the mixer gain.
function controls(changed){
  if(!changed||changed===volume){
    fillBar(volume);
    volume.title=volume.value+' %';volume.setAttribute('aria-valuetext',volume.value+' Prozent');
    if(audio)audio.bus.mixer.volume(volume.valueAsNumber*.0045)
  }
  if(!changed||changed===tempo){
    fillBar(tempo);sequence.bpm=tempo.valueAsNumber;
    $('bpm').textContent=tempo.value+' BPM';tempo.setAttribute('aria-valuetext',tempo.value+' Schläge pro Minute')
  }
  if(!changed||changed===mic){
    fillBar(mic);micTarget=mic.valueAsNumber*.01;
    const label=!micTarget?'Mitte':Math.abs(micTarget).toFixed(2).replace('.',',')+' m '+(micTarget<0?'links':'rechts');
    $('position').textContent=label;mic.setAttribute('aria-valuetext',label)
  }
}
function release(){
  if(held!==-1&&view.hasPointerCapture(held))view.releasePointerCapture(held);
  held=-1;movingMic=false;unhook()
}
function reset(){
  release();mute();setHeadphones(false);setScreen(false);setRoom(false);tempo.value='96';volume.value='28';mic.value='0';controls();
  setRunning(!reduced());clock=aperture=0;age=10;sequence.clear();
  listener.position.x=cover=0;hover=-1;keyHeight=.5;scoreReadout();
  for(const row of strings)row.set(0,9,.5,0);
  cloth.sleep().wake();strike(0);lightBeat(0);wake()
}
function wake(){rest=0;display.request()}
function screenY(){return -.34+.98*cover}
const signals={strings,selected,pulse,cloth,screenZ,screenW,screenH,micZ,width,height,bottom,top,names};
function update(dt){
  clock+=dt;age+=dt;rest+=dt;
  const now=performance.now()*.001,still=reduced();
  for(const row of strings){
    row.x*=Math.exp(-2.2*dt);row.y=Math.min(9,row.y+dt);row.w*=Math.exp(-13*dt)
  }
  if(running)sequence.advance(dt,now,enabled?audio?.bus.context:null);
  if(grip>=0&&clock>=releaseAt)unhook();
  if(grip>=0&&held>=0)strings[note].w=hand.x-width*(selected.x-.5);
  listener.position.x=still||movingMic?micTarget:damp(listener.position.x,micTarget,14,dt);
  cover=still?Number(covered):damp(cover,Number(covered),12,dt);
  aperture=still?Number(outside):clamp(aperture+dt*(outside?.72:-.72));
  const mx=listener.position.x,y=screenY();
  shield.min.set(mx-screenW*.5,y-screenH*.5,screenZ-.026);
  shield.max.set(mx+screenW*.5,y+screenH*.5,screenZ+.026);
  cloth.advance(dt);
  if(audio&&enabled){
    for(let i=0;i<8;i++)if(indices[i]>=0)cloth.point(indices[i],source[i]);
    audio.bus.mixer.update(listener);measure(now)
  }
  signals.micX=mx;signals.screenY=y;signals.cover=cover;signals.note=note;signals.hover=hover;
  signals.clock=still?0:clock;signals.reduced=still;signals.level=still?0:level;
  signals.open=aperture*aperture*(3-2*aperture);signals.age=still?8:age;
  return running||rest<(still?.15:3.85)||enabled&&(voice?.active||level>.0001)
}

const uv=new Vector4();
function onRail(){
  return uv.w>=-.068&&(
    uv.w<.232&&Math.abs(uv.z)<1.86||
    uv.w<.768&&Math.abs(uv.z-listener.position.x)<.17
  )
}
function moveMic(){
  const cm=clamp(Math.round((uv.z-offsetX)*20)*5,-140,140);
  if(cm===mic.valueAsNumber)return;
  mic.valueAsNumber=cm;controls(mic);wake()
}
function readPointer(event){
  const r=view.getBoundingClientRect();
  return display.point((event.clientX-r.left)/r.width,(event.clientY-r.top)/r.height,uv)
}
function down(e){
  if(e.button!==0||held!==-1||!readPointer(e))return;
  movingMic=onRail();
  if(!movingMic&&(uv.x<0||uv.x>1||uv.y<-.12||uv.y>1.1))return;
  held=e.pointerId;view.setPointerCapture(held);lastDrag=performance.now();
  if(movingMic){
    offsetX=Math.abs(uv.z-listener.position.x)<.17?uv.z-listener.position.x:0;
    moveMic();return
  }
  manual(Math.min(7,Math.floor(uv.x*8)),uv.y<0||uv.y>1?.5:uv.y,true)
}
function drag(e){
  if(!readPointer(e))return;
  if(held===-1){
    view.classList.toggle('rail',onRail());
    const i=uv.x>=0&&uv.x<=1&&uv.y>=0&&uv.y<=1?Math.min(7,Math.floor(uv.x*8)):-1;
    if(i!==hover){hover=i;display.request()}
    return
  }
  if(held!==e.pointerId)return;
  if(movingMic){moveMic();return}
  const i=clamp(Math.floor(uv.x*8),0,7),y=clamp(uv.y,.1,.9),now=performance.now();
  if((i!==note||Math.abs(y-selected.y)>.12)&&now-lastDrag>=70){
    manual(i,y,true);lastDrag=now
  }else if(grip>=0){
    hand.x=width*(selected.x-.5)+clamp((uv.x-selected.x)*width,-.06,.06);
    hand.y=bottom+selected.y*height+clamp((y-selected.y)*height,-.06,.06)
  }
}
function up(e){if(e.pointerId===held){release();wake()}}
function keydown(e){
  if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
  if(/^[1-8]$/.test(e.key)){e.preventDefault();manual(+e.key-1,keyHeight);return}
  if(e.target!==view)return;
  if(e.key==='ArrowUp'||e.key==='ArrowDown'){
    e.preventDefault();
    keyHeight=clamp(keyHeight+(e.key==='ArrowUp'?.25:-.25),.25,.75);
    manual(note,keyHeight);return
  }
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'||e.key==='Enter'||e.key===' '){
    e.preventDefault();manual((note+(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?7:0))%8,keyHeight)
  }
}
function ready(){
  power.disabled=false;$('status').hidden=true;view.dataset.ready='true'
}
function dispose(){
  if(disposed)return;
  disposed=true;serial++;clearTimeout(suspendTimer);release();
  display.dispose();cloth.dispose();audio?.bus.dispose()
}
function reduceChange(){if(reduced())setRunning(false);wake()}

controls();setRunning(running);setPower(false);setScreen(false);setRoom(false);scoreReadout();
const params={view,signals,update,ready,context(lost){
  if(lost){release();mute();$('status').textContent='Grafik wird wiederhergestellt …'}
  power.disabled=lost;$('status').hidden=!lost
}};
const display=view.getContext('webgl2',{alpha:false,antialias:false,stencil:false})?buildHall(params):flatHall(params);
power.addEventListener('click',toggleSound);
$('headphones').addEventListener('click',()=>{
  setHeadphones(!binaural);
  $('announce').textContent=binaural?'Die nächsten Töne verwenden Raumklang für Kopfhörer.':'Die nächsten Töne verwenden Stereo.';
  if(enabled&&!running&&audio){strike(note,selected.y);pulseOnce();wake()}
});
play.addEventListener('click',()=>{
  if(sequence.recording)toggleRecord();
  if(!running){release();sequence.seek(Math.ceil(sequence.phase),true)}
  setRunning(!running);wake()
});
screen.addEventListener('click',()=>{setScreen(!covered);wake()});
record.addEventListener('click',toggleRecord);
room.addEventListener('click',()=>{
  setRoom(!outside);
  $('announce').textContent=outside?'Am See. Kurzer Nachhall.':'Im Kuppelsaal. Langer Nachhall.';
  wake()
});
$('reset').addEventListener('click',reset);
for(const slider of [volume,tempo,mic])slider.addEventListener('input',()=>{controls(slider);wake()});
view.addEventListener('pointerdown',down);view.addEventListener('pointermove',drag);
view.addEventListener('pointerleave',()=>{hover=-1;display.request()});
for(const event of ['pointerup','pointercancel','lostpointercapture'])view.addEventListener(event,up);
window.addEventListener('keydown',keydown);
window.addEventListener('blur',()=>{if(held!==-1){release();wake()}});
motion.addEventListener('change',reduceChange);
document.addEventListener('visibilitychange',()=>{if(document.hidden){release();mute()}});
window.addEventListener('pagehide',e=>{if(e.persisted){release();mute()}else dispose()});

// Read-only measurements used by the local smoke test.
export function soundReport(){
  return {...display.report(),enabled,running,note,hits,grip,contact:selected.y,movingMic,tempo:tempo.valueAsNumber,
    audio:audio?.bus.context.state??'idle',binaural,panner:voice?.panner?.panningModel,voices:audio?.bus.mixer.report().voices??0,
    peakL,peakR,micX:listener.position.x,cover,occlusion:voice?.occlusion??0,cutoff:voice?.filter?.frequency.value??null,level,
    open:aperture,outside,room:audio?.bus.room.report(),recording:sequence.recording,phrase:phrase.map(e=>e.i),
    audioBytes:audio?.bus.mixer.report().used,sheet:cloth.report(),depth:cloth.geometry.boundingBox.max.z}
}
