import {Vector2,Vector3} from 'three';
import {WaterPointer} from '../engine/dive-effects.js';
import {Stage,settled} from '../engine/runtime.js';
import {LensPass} from '../engine/lens.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {clamp} from '../engine/math.js';
import {createSea} from './shoal-water.js';
import {reef} from './shoal-reef.js';
import {shoals,plankton} from './shoal-school.js';
import {heroCount,createShoalHero} from './shoal-hero.js';
import {shoalSound} from './shoal-sound.js';

const $=q=>document.querySelector(q);
const canvas=$('#water'),state=$('#state'),metrics=$('#metrics'),rate=$('#rate');
const cameras=[...document.querySelectorAll('[data-camera]')];
const names={ring:'Ring',ribbon:'Band',vortex:'Wirbel'},moods=['Tag','Abend','Nacht'];
const fmt=n=>n.toLocaleString('de-DE');
const accessible=matchMedia('(prefers-reduced-motion: reduce)');
const set=(b,on)=>b.setAttribute('aria-pressed',String(!!on));
const query=new URLSearchParams(location.search);
const diagnostic=(typeof __SALT_SHOAL_TEST__!=='undefined'&&__SALT_SHOAL_TEST__)||query.has('messung');
// The single-page export has no neighbouring asset directory. Use the
// procedural school there. A standalone host can opt into the lab media.
const media=!query.has('solo')&&(query.has('medien')||new URL('.',location.href).pathname!=='/');
let release;

function aquarium(stage,mobile){
  const water=createSea(stage,mobile);
  const shore=stage.own(reef(stage,water,media,mobile));
  const schools=shoals(stage,water,heroCount),[leader,companion]=schools;
  const hero=media?stage.own(createShoalHero(stage,{...water,school:leader})):null;
  const motes=plankton(stage,water),sound=stage.own(shoalSound(stage));
  const {camera}=stage;
  const pose=leader.pose(0),target=new Vector3(),impulse=new WaterPointer(),ndc=new Vector2();
  const options={cut:true,low:false,reflect:false,viewDt:0};
  stage.renderer.info.autoReset=false;
  let lens;
  stage.own({dispose(){lens?.dispose()}});
  let mode='close',form='ring',yaw=0,pitch=0,zoom=1,low=false,slow=false,trail=false,cut=true;
  let time=0,tick=0,models=false;
  const total=()=>schools[0].count+schools.slice(1).reduce((n,f)=>n+(f.root.visible?f.count:0),0);
  function poseCamera(){
    const ride=mode==='ride',tracked=ride?companion:leader;
    tracked.pose(ride?5:0,pose,{unperturbed:true});
    const {position:p,direction:d,size}=pose;
    const aspect=camera.aspect,narrow=clamp((1.1-aspect)*1.6);
    const bearing=Math.atan2(-d.z,d.x);
    let a,elevation,distance;
    if(mode==='close'){
      camera.fov=55+9*narrow;
      a=bearing+.22+yaw;elevation=-.408+pitch;
      target.copy(p).addScaledVector(d,.089*size);target.y+=.078*size;
      distance=.5*size*Math.max(1.37,(2.43-.96*narrow)/aspect)/Math.tan(camera.fov*Math.PI/360)
    }else if(mode==='wide'){
      camera.fov=59+24*narrow;
      target.set(0,-.25,0);a=.26+yaw;elevation=.285+pitch;
      distance=Math.max(9.12,5.83/Math.sin(Math.atan(aspect*Math.tan(camera.fov*Math.PI/360))))
    }else if(ride){
      camera.fov=62+8*narrow;
      a=bearing-.964+yaw;elevation=-.47+pitch;
      target.copy(p).add(companion.root.position).addScaledVector(d,.057);
      target.y+=.046;
      distance=1.58*Math.max(1,.74/aspect)
    }else{
      camera.fov=87+17*narrow;
      target.set(-.21-1.68*narrow,.65,.16);a=.142+yaw;elevation=-1.145+pitch;
      distance=3.92
    }
    elevation=clamp(elevation,-1.45,1.31);distance=Math.min(15.7,distance*zoom);
    const y=clamp(target.y+distance*Math.sin(elevation),-3.04,2.52);
    const horizontal=Math.sqrt(Math.max(.001,distance*distance-(target.y-y)**2));
    camera.position.set(target.x+horizontal*Math.sin(a),y,target.z+horizontal*Math.cos(a));
    camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld();
    if(lens){
      lens.aperture=mode==='close'?(mobile?1.55:2.71):0;
      lens.focusAt(camera,target);
      if(cut)lens.cut()
    }
  }
  function frame(dt){
    tick=dt*(slow?.2:1);time+=tick;
    for(const f of schools)if(f===leader||f.root.visible)f.advance(tick);
    poseCamera();
    water.advance(time,tick,dt,low);shore.update(dt,cut);
    motes(time,low);sound.update(slow);
    options.cut=cut;options.viewDt=dt;options.low=low;options.reflect=water.mirror.enabled
  }
  // These calls issue real draws, so keep them inside the stage GPU timer.
  stage.use(()=>{
    water.project();
    const h=stage.dimensions.y;
    for(const f of schools)if(f.root.visible){
      f.setLight(water.sea.direction,.98,0);
      f.update(0,camera,h,options)
    }
    if(models)hero.frame(tick,time,camera,h,options);
    water.reflect();
    cut=false
  });
  shore.pending.then(()=>{
    if(!stage.disposed)water.mirror.invalidate();
    if(!stage.disposed&&stage.running&&stage.paused&&!stage.lost){cut=true;stage.draw(0)}
  });
  const ready=Promise.resolve(hero?.ready).then(loaded=>{
    if(stage.disposed)return false;
    if(loaded){
      // Keep the original poses, pulses and caudal filaments. Only the
      // meshes representing these seven bodies switch to measured animals.
      water.mirror.invalidate();
      models=true;leader.root.visible=trail
    }
    cut=true;
    if(stage.running&&stage.paused&&!stage.lost)stage.draw(0);
    return models
  });
  function select(name){
    mode=name;yaw=pitch=0;zoom=1;cut=true;
    for(const b of cameras)set(b,b.dataset.camera===name)
  }
  function change(name,seconds=2.6){
    form=name;
    for(const f of schools){
      if(f!==leader&&!f.root.visible)f.seek(time);
      f.setFormation(name,seconds)
    }
    $('#shape span').textContent=names[name]
  }
  function pulse(x,y){
    const horizontal=mode==='wide'||mode==='window';
    const hit=impulse.set(camera,ndc.set(2*x-1,1-2*y),lens).at(target,{horizontal,range:19});
    const radius=horizontal?3.16:mode==='close'?2.35:1.97;
    let accepted=false;
    for(const f of schools){
      if(f!==leader&&!f.root.visible)continue;
      accepted=impulse.disturb(f,radius)||accepted
    }
    if(accepted){water.pulse(hit);sound.pulse(hit)}
    return accepted
  }
  function economy(flag){
    low=flag;schools[3].root.visible=!flag;
    if(!flag){
      schools[3].seek(time);
      lens??=new LensPass(stage.renderer,{
        atmosphere:water.sea,scale:mobile?.4:.374,packed:true,
        aperture:2.71,maxBlur:5.7,taps:7,blurScale:.5,
        bloom:.158,threshold:1.04,contrast:1.075,saturation:1.092,
        warmth:.022,vignette:.285,exposure:1.13,distortion:.045,reducedMotion:accessible.matches
      })
    }else if(lens){
      lens.dispose();lens=null
    }
    stage.pass=lens??null;
    cut=true;set($('#economy'),low);$('#animals').textContent=fmt(total())+' Tiere'
  }
  function wake(flag){
    trail=flag;set($('#wake'),flag);
    if(models)leader.root.visible=flag;
    for(const f of schools)f.wake=flag?.24:0
  }
  function speed(flag){slow=flag;set($('#slow'),flag)}
  function showLight(){
    $('#light span').textContent=moods[water.mood];
    $('#light').title='Wechsel zu '+moods[(water.mood+1)%3]+' (T)';
    $('#light').dataset.mood=water.mood
  }
  function reset(){
    time=0;
    for(const f of schools)f.reset();
    water.reset();showLight();
    select('close');change('ring',0);speed(false);wake(false)
  }
  function summary(){
    const out={time,mode,form,low,slow,trail,zoom,yaw,pitch,total:total(),visible:0,submitted:0,
      near:0,middle:0,far:0,wakes:0,triangles:0,draws:0,transitions:0,seedBytes:0,shapeBytes:0,
      poseBytes:0,mood:moods[water.mood],models,heroBytes:hero?.stats.bytes??0,
      waterBytes:water.bytes,reefBytes:shore.bytes,lightSteps:low?3:water.sea.steps,mirror:water.mirror.count};
    for(const f of schools){
      out.seedBytes+=f.stats.seedBytes;out.shapeBytes+=f.stats.shapeBytes;out.poseBytes+=f.stats.poseBytes;
      if(f===leader&&models){
        const s=hero.stats;
        out.near+=s.visible;out.visible+=s.visible;out.submitted+=s.submitted;
        out.triangles+=s.triangles;out.draws+=s.draws;
        if(trail)out.wakes+=f.stats.wakes;
        continue
      }
      if(f.root.visible)for(const key of ['visible','submitted','near','middle','far','wakes','triangles','draws','transitions'])out[key]+=f.stats[key]
    }
    out.lensBytes=stage.pass?.bytes??0;
    return out
  }
  showLight();
  return {frame,select,pulse,reset,economy,summary,schools,water,shore,hero,ready,sound,
    orbit(dx,dy){yaw-=dx*4.2;pitch=clamp(pitch+dy*2.9,-1.16,1.16)},
    zoom(k){zoom=clamp(zoom*k,.69,1.65)},
    light(){water.change((water.mood+1)%3,stage.paused||accessible.matches?0:1.95);showLight()},
    shape(){change(form==='ring'?'ribbon':form==='ribbon'?'vortex':'ring',stage.paused?0:2.6)},
    wake(){wake(!trail)},slow(){speed(!slow)},
    restore(){cut=true;water.shade?.invalidate();water.focus.invalidate();water.mirror.invalidate();lens?.cut()}
  }
}

function common(){
  const full=$('#full');
  full.hidden=!document.fullscreenEnabled;
  full.onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else await document.documentElement.requestFullscreen()
    }catch{full.hidden=true}
  };
  $('#impact').onanimationend=()=>{$('#impact').hidden=true}
}
function ring(x,y){
  const indicator=$('#impact');
  indicator.style.left=x*100+'%';indicator.style.top=y*100+'%';
  indicator.hidden=false;
  for(const a of indicator.getAnimations()){a.cancel();a.play()}
}
function wire(stage,app,profile){
  const down=new Map();
  let dragged=false,span=0,low=query.has('leicht')||profile.name==='low';
  const redraw=()=>{if(!stage.lost&&stage.paused)stage.draw(0)};
  const button=(q,fn)=>{$(q).onclick=()=>{fn();redraw()}};
  const pinch=()=>{
    if(down.size<2)return 0;
    const [a,b]=down.values();return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))
  };
  const pause=flag=>{
    stage.pause(flag);$('#pause').dataset.playing=String(!flag);
    $('#pause').setAttribute('aria-label',flag?'Abspielen':'Pause');
    $('#pause').title=(flag?'Abspielen':'Pause')+' (Leertaste)'
  };
  const pulse=(x=.51,y=.55)=>{
    if(!app.pulse(x,y))return;
    if(!accessible.matches)ring(x,y);
    if(stage.paused&&!stage.lost)stage.draw(.23,0)
  };
  canvas.onpointerdown=e=>{
    if(e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);
    down.set(e.pointerId,{x:e.clientX,y:e.clientY});
    dragged=down.size>1;span=pinch()
  };
  canvas.onpointermove=e=>{
    const point=down.get(e.pointerId);
    if(!point)return;
    const dx=e.clientX-point.x,dy=e.clientY-point.y;
    if(!dragged&&dx*dx+dy*dy<20)return;
    dragged=true;point.x=e.clientX;point.y=e.clientY;
    if(down.size>1){
      const size=pinch();app.zoom(span/size);span=size
    }else app.orbit(dx/stage.width,dy/stage.height);
    redraw()
  };
  canvas.onpointerup=e=>{
    if(!down.delete(e.pointerId))return;
    if(!dragged)pulse(e.clientX/stage.width,e.clientY/stage.height)
  };
  canvas.onlostpointercapture=canvas.onpointercancel=e=>down.delete(e.pointerId);
  canvas.onwheel=e=>{e.preventDefault();app.zoom(Math.exp(clamp(e.deltaY*.0012,-.33,.33)));redraw()};
  for(const b of cameras)b.onclick=()=>{app.select(b.dataset.camera);redraw()};
  button('#light',app.light);
  const audio=$('#sound');
  audio.onclick=async()=>{
    audio.disabled=true;
    try{
      const on=await app.sound.toggle();
      set(audio,on);audio.title=on?'Ton ausschalten (M)':'Ton einschalten (M)'
    }catch{audio.title='Ton konnte nicht geladen werden'}
    finally{audio.disabled=false}
  };
  stage.onActivity=on=>app.sound.pause(!on);
  button('#shape',app.shape);button('#wake',app.wake);button('#slow',app.slow);
  button('#reset',()=>{app.reset();stage.stats.reset()});
  button('#pause',()=>pause(!stage.paused));
  $('#pulse').onclick=()=>pulse();
  $('#fps').onclick=()=>{metrics.hidden=!metrics.hidden;$('#fps').setAttribute('aria-expanded',String(!metrics.hidden));read()};
  const native=query.has('native')||query.has('fest');
  function setting(){
    app.economy(low);
    stage.maxPixels=low?921600:native?2304000:Math.max(profile.maxPixels,2073600);
    stage.quality(low ? .82 : 1,!native);stage.stats.reset()
  }
  button('#economy',()=>{low=!low;setting()});
  const keys=e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.target!==canvas&&e.target!==document.body&&!/^[1-4hmrt]$/i.test(e.key))return;
    const key=e.key;
    if(key==='ArrowLeft'||key==='ArrowRight')app.orbit(key==='ArrowLeft' ? .036 : -.036,0);
    else if(key==='ArrowUp'||key==='ArrowDown')app.orbit(0,key==='ArrowUp' ? .036 : -.036);
    else if(key==='+'||key==='-')app.zoom(key==='+' ? .89 : 1.1236);
    else if(key===' ')pause(!stage.paused);
    else if(key==='i'||key==='I'){e.preventDefault();pulse();return}
    else if(key==='r'||key==='R'||key==='Home')app.reset();
    else if(/^[1234]$/.test(key))app.select(cameras[Number(key)-1].dataset.camera);
    else if(key==='t'||key==='T')app.light();
    else if(key==='m'||key==='M'){audio.click();return}
    else if(key==='h'||key==='H')document.body.classList.toggle('clean');
    else return;
    e.preventDefault();redraw()
  };
  document.addEventListener('keydown',keys);
  canvas.ondblclick=()=>document.body.classList.remove('clean');
  function read(){
    const report=stage.report();
    $('#fps').dataset.paused=String(stage.paused);
    rate.textContent=stage.paused?'Messwerte':report.frame?Math.round(report.fps)+' FPS':'GPU';
    if(metrics.hidden)return;
    const stats=app.summary();
    const ms=n=>n===undefined?'n. v.':n.toFixed(2).replace('.',',')+' ms';
    metrics.textContent=[
      'Ansicht      '+stage.width+' × '+stage.height,
      'Renderpuffer '+report.width+' × '+report.height,
      'Bild p95     '+ms(report.frame?.p95),
      'CPU / GPU    '+ms(report.cpu?.mean)+' / '+ms(report.gpu?.mean),
      'Aufrufe      '+fmt(report.draws),
      'Dreiecke     '+fmt(report.triangles),
      'Nah · mittel · fern',
      [stats.near,stats.middle,stats.far].map(fmt).join(' · ')+' Tiere',
      'Startdaten   '+fmt(stats.seedBytes)+' Byte',
      'Wasser       '+stats.lightSteps+' Lichtproben',
      'Licht + Linse '+((stats.lensBytes+stats.waterBytes)/1048576).toFixed(1).replace('.',',')+' MiB'
    ].join('\n')
  }
  let next=0;
  stage.afterDraw=()=>{
    const now=performance.now();
    if(now>next||stage.paused){next=now+530;read()}
  };
  stage.onResize=redraw;
  stage.onContext=lost=>{
    state.hidden=!lost;
    if(lost)state.textContent='Warten auf die Grafikverbindung …';
    else{app.restore();redraw()}
  };
  const reduced=e=>{if(e.matches){pause(true);redraw()}};
  accessible.addEventListener('change',reduced);
  setting();pause(accessible.matches);
  return ()=>{
    accessible.removeEventListener('change',reduced);
    document.removeEventListener('keydown',keys);
    for(const b of document.querySelectorAll('button'))b.onclick=null;
    canvas.onpointerdown=canvas.onpointerup=canvas.onpointermove=canvas.onwheel=canvas.ondblclick=null;
    canvas.onlostpointercapture=canvas.onpointercancel=null
  }
}

// A small interactive 2D fallback for devices without WebGL 2.
function fallback(){
  const ctx=canvas.getContext('2d');
  if(!ctx){state.textContent='Dieser Browser kann keine Grafik anzeigen.';return}
  for(const q of ['.views','#shape','#wake','#slow','#fps','#economy','#light','#sound'])$(q).hidden=true;
  const fish=new Path2D('M 35 0 Q 22 -17 0 -12 L -22 -3 L -36 -13 L -31 0 L -36 13 L -22 3 Q 17 20 35 0 Z');
  $('#animals').textContent='2D · 48 Tiere';
  $('#hint').textContent='Vereinfachte Ansicht ohne WebGL 2';
  canvas.setAttribute('aria-label','Vereinfachte 2D-Ansicht. Antippen für einen Impuls.');
  let t=0,last=0,paused=accessible.matches,active=0,raf=0;
  function paint(){
    const w=canvas.width,h=canvas.height;
    const fill=ctx.createLinearGradient(0,0,0,h);
    fill.addColorStop(0,'#2ba3ab');fill.addColorStop(1,'#042034');
    ctx.fillStyle=fill;ctx.fillRect(0,0,w,h);
    for(let i=0;i<48;i++){
      const a=i*2.39996+t*.32,depth=(i+.5)/48,scale=.24+.72*depth;
      const r=.21+.14*Math.sin(i*37)+.15*active;
      const x=w*(.5+r*Math.sin(a)),y=h*(.5+.72*r*Math.cos(a)+.11*Math.sin(i*14));
      ctx.save();ctx.translate(x,y);ctx.rotate(-.27*Math.sin(a));ctx.scale((Math.cos(a)<0?-1:1)*scale,scale);
      ctx.fillStyle=depth>.8?'#efab46':'#d0efec';ctx.globalAlpha=.17+.68*depth;
      ctx.fill(fish);ctx.fillStyle='#063442';ctx.beginPath();ctx.arc(22,-2,2.4,0,6.29);ctx.fill();ctx.restore()
    }
  }
  function frame(now){
    const dt=last?Math.min(.09,(now-last)*.001):0;
    t+=dt;active=Math.max(0,active-dt);
    last=now;paint();
    raf=requestAnimationFrame(frame)
  }
  function run(){
    cancelAnimationFrame(raf);last=0;
    $('#pause').dataset.playing=String(!paused);
    $('#pause').setAttribute('aria-label',paused?'Abspielen':'Pause');
    if(!paused&&!document.hidden)raf=requestAnimationFrame(frame)
  }
  function resize(){canvas.width=innerWidth;canvas.height=innerHeight;paint()}
  $('#pause').onclick=()=>{paused=!paused;run()};
  $('#reset').onclick=()=>{t=active=0;paint()};
  canvas.onclick=$('#pulse').onclick=()=>{active=1;paint()};
  canvas.onkeydown=e=>{if(e.key===' '){e.preventDefault();$('#pause').click()}};
  const reduced=e=>{if(e.matches){paused=true;run()}};
  accessible.addEventListener('change',reduced);
  addEventListener('resize',resize);document.addEventListener('visibilitychange',run);
  release=()=>{
    cancelAnimationFrame(raf);removeEventListener('resize',resize);
    document.removeEventListener('visibilitychange',run);accessible.removeEventListener('change',reduced)
  };
  resize();run();state.hidden=true;document.body.dataset.mode='2d'
}

async function start(){
  common();
  // The lens presents a single fullscreen triangle. A multisample back
  // buffer would only resolve this same image at extra bandwidth cost.
  const context=canvas.getContext('webgl2',{alpha:false,antialias:false,stencil:false,powerPreference:'high-performance'});
  if(!context)return fallback();
  const caps=features(canvas,{context}),profile=chooseProfile(caps);
  const stage=new Stage({canvas,measure:true,adaptive:false,minFps:42,
    maxPixels:2304000,offscreen:true});
  release=()=>stage.dispose();
  stage.camera.near=.04;stage.camera.far=96;
  const app=aquarium(stage,profile.name==='low'||query.has('leicht')||Math.max(innerWidth,innerHeight)<940);
  stage.step=app.frame;
  const unwire=wire(stage,app,profile);
  release=()=>{if(!stage.disposed){unwire();stage.dispose()}};
  app.frame(0);
  await Promise.all([stage.warmup(),stage.pass?.warmup(stage)]);
  if(stage.disposed)return;
  stage.draw(0);
  const complete=await settled(stage.renderer,{timeout:2100});
  if(stage.disposed)return;
  stage.stats.reset();stage.start(app.frame);
  // While the fence was pending the bitmaps or actors could have finished
  // loading. A reduced-motion view gets no animation tick to present them.
  if(stage.paused)stage.draw(0);
  state.hidden=true;document.body.dataset.mode='3d';
  if(diagnostic)window.shoalLab={app,stage,complete,readyMs:performance.now(),close:release}
}
addEventListener('pagehide',e=>{if(!e.persisted)release?.()});
start().catch(e=>{
  release?.();
  state.hidden=false;state.textContent='Die Grafik konnte nicht gestartet werden. Bitte lade das Techniklabor neu.';
  console.error(e)
});
