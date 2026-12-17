import {Raycaster,Vector2} from 'three';
import {SnowBrush} from '../engine/snow-brush.js';
import {SnowWalk,bootPrint} from '../engine/snow-walk.js';
import {StormAudio} from '../engine/storm-audio.js';
import {iceCrack} from '../engine/ice-crack.js';

const $=key=>document.getElementById(key);
const press=(o,yes)=>o.setAttribute('aria-pressed',String(yes));
const hints={
  walk:'Eine Spur ziehen oder einzelne Abdrücke setzen.',
  push:'Über den Schnee ziehen, um ihn zur Seite zu schieben.',
  sweep:'Durch den Schnee ziehen, um das Eis freizulegen.',
  deposit:'Über das Ufer ziehen, um frischen Schnee aufzuhäufen.'
};
function select(id,key){
  const list=$(id).querySelectorAll('[data-k]');
  if(![...list].some(b=>b.dataset.k===key))throw RangeError('Unbekannte Auswahl');
  for(const b of list)press(b,b.dataset.k===key)
}
export function controls({stage,front,bed,climate,cover,props,lean,reduced}){
  const canvas=stage.canvas,ray=new Raycaster(),cursor=new Vector2();
  const brush=new SnowBrush(bed,{radius:.322,depth:.19});
  const walk=new SnowWalk(bed,{scale:1.26,width:.158,depth:.094,stride:.465});
  const original=bed.snow.slice(),pack=bed.pack.slice();
  let selected='push',weather='flurry',held=null,last=0;
  let ctx,sound,mute=true,lastCrack=-10,stamp=0;
  const hit={x:0,z:0},initial={x:0,z:0};
  const reset=()=>{
    climate.clear();bed.snow.set(original);bed.pack.set(pack);bed.mark(0,0,bed.cells,bed.cells);
    held=null;walk.reset();brush.reset();stage.request()
  };
  const mode=(key,duration=1.65)=>{
    select('weather',key);front.set(key,duration);weather=key;stage.request()
  };
  const tool=key=>{
    select('tools',key);selected=key;held=null;brush.reset();walk.reset();
    if(key!=='walk'){brush.mode=key;brush.radius=key==='sweep'?.357:.316}
    $('hint').textContent=hints[key]
  };
  for(const b of $('weather').querySelectorAll('button'))b.onclick=()=>mode(b.dataset.k);
  for(const b of $('tools').querySelectorAll('[data-k]'))b.onclick=()=>tool(b.dataset.k);
  $('reset').onclick=reset;
  $('wind').oninput=e=>{front.windScale=Number(e.target.value)*.01;stage.request()};
  function contact(e){
    const rect=canvas.getBoundingClientRect();
    cursor.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
    ray.setFromCamera(cursor,stage.camera);
    const {origin:o,direction:d}=ray.ray;
    if(d.y>=-.025)return false;
    const half=bed.size*.5;
    let lo=0,hi=Math.min(18,o.y/-d.y+.01);
    const delta=bed.step*.94;
    // March only while editing. Find the first hit on a raised bank, then bisect.
    for(let t=delta;t<=hi+delta;t+=delta){
      const x=o.x+t*d.x,z=o.z+t*d.z;
      if(Math.abs(x-bed.x)>half||Math.abs(z-bed.z)>half)continue;
      if(o.y+t*d.y>bed.height(x,z)){lo=t;continue}
      hi=t;
      for(let j=0;j<7;j++){
        const a=(lo+hi)*.5;
        if(o.y+a*d.y>bed.height(o.x+a*d.x,o.z+a*d.z))lo=a;else hi=a
      }
      hit.x=o.x+hi*d.x;hit.z=o.z+hi*d.z;return true
    }
    return false
  }
  function apply(){
    if(selected==='walk')stamp+=walk.move(hit.x,hit.z);
    else stamp+=brush.move(hit.x,hit.z);
    if(!mute&&ctx&&ctx.state==='running'&&bed.height(hit.x,hit.z)<.024&&ctx.currentTime-lastCrack>.43){
      lastCrack=ctx.currentTime;
      iceCrack(ctx,ctx.destination,{seed:bed.revision+31,volume:.22,thickness:.18,pan:cursor.x*.9})
    }
  }
  canvas.onpointerdown=e=>{
    if(held!==null||stage.paused||e.button!==0||!contact(e))return;
    held=e.pointerId;canvas.setPointerCapture(held);initial.x=hit.x;initial.z=hit.z;
    walk.reset();brush.reset();stamp=0;apply()
  };
  canvas.onpointermove=e=>{if(held===e.pointerId&&contact(e))apply()};
  canvas.onpointerup=e=>{
    if(held!==e.pointerId)return;
    held=null;
    if(contact(e))apply();
    if(!stamp){
      if(selected==='walk')bootPrint(bed,initial.x,initial.z,{angle:-1.55,width:.18,length:.359,depth:.084});
      else{brush.reset();brush.move(initial.x,initial.z);brush.move(initial.x,initial.z-.01)}
    }
  };
  canvas.onpointercancel=canvas.onlostpointercapture=e=>{if(e.pointerId===held)held=null};
  function visibility(){
    if(!ctx||ctx.state==='closed')return;
    if(mute||stage.paused||stage.hidden||stage.outside||stage.lost)ctx.suspend().catch(()=>{});
    else ctx.resume().catch(()=>{})
  }
  stage.onVisibility=visibility;
  $('sound').onclick=async()=>{
    try{
      if(!ctx){
        ctx=new AudioContext();sound=stage.own(new StormAudio(ctx,{seed:72,volume:.47}));
        sound.start();stage.own({dispose:()=>ctx.close().catch(()=>{})})
      }
      mute=!mute;press($('sound'),!mute);visibility()
    }catch{mute=true;press($('sound'),false);$('hint').textContent='Audio ist hier nicht verfügbar.'}
  };
  $('pause').onclick=()=>{
    held=null;stage.pause(!stage.paused);visibility();
    const label=stage.paused?'Weiter':'Pause';
    $('pause').title=label;$('pause').setAttribute('aria-label',label);
    $('icon').setAttribute('d',stage.paused?'M4 2l10 6-10 6z':'M3 2h3v12H3zm7 0h3v12h-3z')
  };
  $('meter').onclick=()=>{const v=$('values');v.hidden=!v.hidden;press($('meter'),!v.hidden);last=-1};
  addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code==='KeyH')document.body.classList.toggle('clean');
    if(e.code==='Escape')document.body.classList.remove('clean');
    if(e.code==='KeyP')$('pause').click()
  });
  const report=()=>({...stage.report(),lean,reduced,weather,tool:selected,stamp,revision:bed.revision,
    volume:bed.volume(),gridBytes:bed.bytes+cover.bytes+original.byteLength+pack.byteLength,
    sound:ctx?.state??'off',muted:mute,assets:props.report()});
  const ms=v=>v?v.mean.toFixed(2).replace('.',',')+' ms':'k. A.';
  function update(f,t){
    if(!mute)sound?.update(f);
    if(t-last<.33)return;
    last=t;
    $('speed').textContent=Math.round(3.6*f.speed)+' km/h';
    if($('values').hidden)return;
    const r=report();
    $('values').textContent=[
      r.fps.toFixed(1)+' FPS   '+r.width+' × '+r.height,
      'CPU pro Bild     '+ms(r.cpu),'GPU pro Bild     '+ms(r.gpu),
      'Zeichenaufrufe   '+r.draws,'Dreiecke         '+r.triangles.toLocaleString('de-DE'),
      'Schneeraster     '+(r.gridBytes/1048576).toFixed(2)+' MiB',
      'Schneevolumen    '+r.volume.toFixed(2)+' m³',
      'Luftdruck        '+Math.round(f.pressure)+' hPa',
      ...(f.strike>=0?['Letzter Blitz    '+Math.round(f.distance)+' m','Schalllaufzeit   '+f.thunderDelay.toFixed(2).replace('.',',')+' s']:[])
    ].join('\n')
  }
  return {tool,mode,reset,visibility,update,report}
}
