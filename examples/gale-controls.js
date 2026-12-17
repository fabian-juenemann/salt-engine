import {StormAudio} from '../engine/storm-audio.js';
import {VortexAudio} from '../engine/vortex-audio.js';
import {clamp} from '../engine/math.js';

const $=id=>document.getElementById(id);
const press=(o,yes)=>o.setAttribute('aria-pressed',String(yes));
const ms=v=>v?v.mean.toFixed(2).replace('.',',')+' ms':'k. A.';
const modes={
  calm:'calm',
  squall:'thunderstorm',
  spout:{wind:.96,cloud:1,thunder:.92,mist:.48,snow:0,rain:.45}
};
function select(id,key){
  const list=$(id).querySelectorAll('[data-k]');
  if(![...list].some(b=>b.dataset.k===key))throw RangeError('Unbekannte Auswahl');
  for(const b of list)press(b,b.dataset.k===key)
}
export function controls({stage,front,ocean,vortex,boat,lean,reduced}){
  let ctx,sound,roar,mute=true,last=-1,hold=null;
  const canvas=stage.canvas;
  const state={weather:'spout',camera:'deck',spin:1,x:14,z:-83,launch:-100,roll:0,slam:0};
  const frame={intensity:1,wet:1,speed:40,pan:0,distance:85};
  function mode(k,dt=2){
    select('weather',k);state.weather=k;
    front.set(modes[k],dt);
    if(!dt)state.spin=k==='spout'?1:0;
    $('hint').textContent=k==='spout'?'Ziehen lenkt die Wasserhose. H blendet die Bedienung aus.':
      'Die Welle trifft zuerst auf den Schlepper, dann auf die Kamera.';
    stage.request()
  }
  function camera(k){select('camera',k);state.camera=k;stage.request()}
  function launch(){
    if(stage.paused||ocean.time-state.launch<11)return false;
    state.launch=ocean.time;
    ocean.launch({x:-10,z:-76,bearing:1.55,width:5.7,reach:68,height:reduced?1.26:2.86,speed:10.4,steepness:.73});
    $('swell').disabled=true;stage.request();return true
  }
  for(const b of $('weather').querySelectorAll('button'))b.onclick=()=>mode(b.dataset.k);
  for(const b of $('camera').querySelectorAll('button'))b.onclick=()=>camera(b.dataset.k);
  $('swell').onclick=launch;
  $('wind').oninput=e=>{front.windScale=Number(e.target.value)/100;stage.request()};
  canvas.onpointerdown=e=>{
    if(e.button!==0||hold!==null||stage.paused)return;
    if(state.weather!=='spout')mode('spout');
    hold={id:e.pointerId,x:e.clientX,y:e.clientY,h:state.x,d:state.z};
    canvas.setPointerCapture(hold.id)
  };
  canvas.onpointermove=e=>{
    if(hold?.id!==e.pointerId)return;
    state.x=clamp(hold.h+105*(e.clientX-hold.x)/canvas.clientWidth,-55,55);
    state.z=clamp(hold.d+109*(e.clientY-hold.y)/canvas.clientHeight,-144,-39)
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{if(hold?.id===e.pointerId)hold=null};
  function visibility(){
    if(!ctx||ctx.state==='closed')return;
    if(mute||stage.paused||stage.hidden||stage.outside||stage.lost)ctx.suspend().catch(()=>{});
    else ctx.resume().catch(()=>{})
  }
  stage.onVisibility=visibility;
  $('sound').onclick=()=>{
    try{
      if(!ctx){
        ctx=new AudioContext();
        sound=stage.own(new StormAudio(ctx,{seed:133,volume:.47}));
        roar=stage.own(new VortexAudio(ctx,{seed:18,volume:.26}));
        sound.start();roar.start();stage.own({dispose:()=>ctx.close().catch(()=>{})})
      }
      mute=!mute;press($('sound'),!mute);visibility()
    }catch{mute=true;press($('sound'),false);$('hint').textContent='Audio ist hier nicht verfügbar.'}
  };
  $('pause').onclick=()=>{
    hold=null;stage.pause(!stage.paused);visibility();
    const label=stage.paused?'Weiter':'Pause';
    $('pause').title=label;$('pause').setAttribute('aria-label',label);
    $('icon').setAttribute('d',stage.paused?'M4 2l10 6-10 6z':'M3 2h3v12H3zm7 0h3v12h-3z')
  };
  $('meter').onclick=()=>{const v=$('values');v.hidden=!v.hidden;press($('meter'),!v.hidden);last=-1};
  addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.target===canvas&&e.code.startsWith('Arrow')){
      state.x=clamp(state.x+3*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),-55,55);
      state.z=clamp(state.z+4*((e.key==='ArrowDown')-(e.key==='ArrowUp')),-144,-39);
      e.preventDefault();return
    }
    if(e.repeat)return;
    if(e.code==='KeyH')document.body.classList.toggle('clean');
    if(e.code==='Escape')document.body.classList.remove('clean');
    if(e.code==='KeyP')$('pause').click();
    if(e.code==='KeyW')launch()
  });
  const report=()=>({...stage.report(),lean,reduced,weather:state.weather,camera:state.camera,
    x:vortex.x,z:vortex.z,spin:state.spin,roll:state.roll,slam:state.slam,
    sound:ctx?.state??'off',muted:mute,boat:boat.report()});
  function update(f,t){
    const c=stage.camera.position;
    frame.distance=Math.hypot(vortex.x-c.x,vortex.z-c.z,c.y);
    if(!mute){
      frame.intensity=state.spin;frame.speed=vortex.speed;
      frame.pan=clamp((vortex.x-c.x)/Math.max(1,frame.distance)*1.8,-1,1);
      sound.update(f);roar.update(t,frame)
    }
    if(t-last<.25)return;
    last=t;
    $('speed').textContent=Math.round(3.6*f.speed)+' km/h';
    const remains=11-(ocean.time-state.launch);
    $('swell').disabled=remains>0;
    $('swell').textContent=remains>0?Math.ceil(remains)+' s':'Welle';
    if($('values').hidden)return;
    const r=report();
    $('values').textContent=[
      r.fps.toFixed(1)+' FPS   '+r.width+' × '+r.height,
      'CPU pro Bild     '+ms(r.cpu),'GPU pro Bild     '+ms(r.gpu),
      'Zeichenaufrufe   '+r.draws,'Dreiecke         '+r.triangles.toLocaleString('de-DE'),
      'Krängung         '+(r.roll*180/Math.PI).toFixed(1)+'°',
      ...(r.spin>.05?['Wirbelabstand    '+Math.round(frame.distance)+' m']:[]),
      ...(f.strike>=0?['Letzter Blitz    '+Math.round(f.distance)+' m','Schalllaufzeit   '+f.thunderDelay.toFixed(2).replace('.',',')+' s']:[])
    ].join('\n')
  }
  return {state,mode,camera,launch,visibility,update,report}
}
