import {makeVoyage,length,times} from './voyage.js';
import {clamp} from '../engine/math.js';

const $=id=>document.getElementById(id);
const query=new URLSearchParams(location.search);
const test=query.has('test');
const display=['Galaxien','Milchstraße','Gasriesen','Sonne','Erde und Mond','Europa','Berlin','Ameise'];
const titles=['Das kosmische Netz','Die Milchstraße','Die Ringe des Saturn','Am Rand der Sonne','Der blaue Planet','Über Europa','Brandenburger Tor','Im Pflaster'];
const small=['Zwischen den Galaxien','Im Orionarm','Sonnensystem','Sonnenkorona','Erde und Mond','Im Anflug auf Berlin','Pariser Platz','Eine schwarze Wegameise'];
const starts=times.filter(t=>t<length);
const jump=[0,10,29.3,39.6,53.35,64,79,94];
$('shortcuts').textContent='1 bis '+starts.length;
const fmt=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const stage=$('view'),slider=$('seek'),play=$('play'),info=$('credits');
const status=text=>{$('state').hidden=!text;$('state').textContent=text};
const digits=n=>String(n).padStart(2,'0');
let film,current=-1,caption='',lastInput=0,timer=0,lastText='',lastSlider=-1,dragging=false,clean=false,hidden=false;
let visible=true,audible=false,nowPaused=true,temporary=false;
const chapters=starts.map((t,i)=>{
  const button=document.createElement('button');
  const label=document.createElement('i');label.textContent=digits(i+1);label.setAttribute('aria-hidden','true');
  button.append(label,display[i]);button.title=fmt(jump[i]);button.disabled=true;
  button.onclick=()=>go(jump[i]);$('route').append(button);
  if(i){
    const tick=document.createElement('b');tick.style.left=(100*t/length)+'%';$('ticks').append(tick)
  }
  return button
});
$('end').textContent=fmt(length);slider.max=length;
function fade(){
  if(!film||film.clock.paused||dragging||info.open||document.querySelector('.hud :focus-visible'))return;
  visible=false;document.body.classList.add('quiet')
}
function wake(){
  visible=true;document.body.classList.remove('quiet');
  const now=performance.now();
  if(now-lastInput<70&&timer)return;
  lastInput=now;clearTimeout(timer);timer=setTimeout(()=>{timer=0;fade()},audible?3600:5400)
}
function cleanScreen(flag){
  clean=flag;document.body.classList.toggle('clean',flag);
  if(!flag)wake()
}
function ui(clock,force){
  const t=clock.time,i=clock.index;
  const title=i===5&&t>=70.4?(t<75?'Über Berlin':'Das Regierungsviertel'):i===2&&t>=32.2?(t<35.3?'Wolken über Jupiter':'Der Asteroidengürtel'):titles[i];
  if(caption!==title){caption=title;$('where').textContent=title}
  if(current!==i){
    current=i;
    $('overline').textContent=digits(i+1)+'   /   '+small[i];
    for(const [k,b] of chapters.entries())b.setAttribute('aria-current',String(k===i));
    const b=chapters[i],rail=$('route');
    if(rail.scrollWidth>rail.clientWidth)rail.scrollLeft=b.offsetLeft-rail.offsetLeft+(b.offsetWidth-rail.clientWidth)/2;
    if(!hidden&&!clean&&!dragging&&!test)wake()
  }
  const credit=t>=65&&t<74.1?'Europäische Union, enthält veränderte Copernicus Sentinel-Daten (2026)':t>=74.1&&t<94?'Berlin · TrueDOP 2025   /   Tor © Codriver · OSM-Mitwirkende':'';
  if(credit!==lastText){lastText=credit;$('credit').textContent=credit}
  if(!visible&&!force&&!clock.paused||dragging&&!force)return;
  const pos=Math.floor(t*24);
  if(pos!==lastSlider||force){
    if(!dragging)slider.value=t;
    $('rail').style.setProperty('--progress',100*t/length+'%');
    const printed=fmt(t);
    if($('time').textContent!==printed||force){$('time').textContent=printed;slider.setAttribute('aria-valuetext',printed+' · '+display[i])}
    lastSlider=pos
  }
  if(nowPaused!==clock.paused||force){
    nowPaused=clock.paused;
    play.dataset.paused=String(nowPaused);
    const label=nowPaused?t>=length?'Erneut abspielen':'Abspielen':'Pause';
    play.setAttribute('aria-label',label);play.title=label+' (Leertaste)';
    if(nowPaused&&!dragging&&!test)wake()
  }
}
function go(t){
  if(!film)return;
  film.setView();$('focus').hidden=true;wake();
  void film.seek(t)
}
function toggle(){if(film){film.pause(!film.clock.paused);wake()}}
async function music(){
 if(!film||$('sound').disabled)return;
 $('sound').disabled=true;
 try{
   const use=!audible;
   const enabled=await film.sound(use);
   audible=!!enabled;
   $('sound').setAttribute('aria-pressed',String(audible));
   $('sound').querySelector('span').textContent=audible?'Klang aus':use?'Erneut versuchen':'Klang an';
   if(enabled&&film.clock.paused)film.pause(false)
 }finally{$('sound').disabled=false;wake()}
}
async function full(){
 try{
   if(document.fullscreenElement)await document.exitFullscreen();
   else if(document.fullscreenEnabled)await document.documentElement.requestFullscreen();
   else cleanScreen(!clean)
 }catch{cleanScreen(!clean)}
 wake()
}
play.onclick=toggle;$('home').onclick=()=>go(0);
$('info').onclick=()=>{film?.hold(true);info.showModal()};
info.onclose=()=>{film?.hold(false);wake()};
$('full').onclick=full;$('sound').onclick=music;
$('speed').onclick=()=>{
 if(!film)return;
 const speeds=[1,1.5,2,.25,.5],c=film.clock;
 c.rate=speeds[(speeds.indexOf(c.rate)+1)%speeds.length];
 $('speed').textContent=String(c.rate).replace('.',',')+'×';film.resume();wake()
};
const recenter=()=>{film?.setView();$('focus').hidden=true;wake()};
$('focus').onclick=recenter;stage.ondblclick=recenter;
const points=new Map();
let width=0;
function span(){
 const [a,b]=points.values();return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0
}
function move(yaw,pitch,zoom){
 $('focus').hidden=false;film.setView(yaw,pitch,zoom)
}
stage.addEventListener('pointerdown',e=>{
 if(!film||e.button!==0)return;
 if(clean)cleanScreen(false);
 stage.setPointerCapture(e.pointerId);points.set(e.pointerId,{x:e.clientX,y:e.clientY});width=span();wake()
});
stage.addEventListener('pointermove',e=>{
 const pt=points.get(e.pointerId);if(!pt||!film)return;
 const a=film.look,dx=e.clientX-pt.x,dy=e.clientY-pt.y;
 pt.x=e.clientX;pt.y=e.clientY;
 if(points.size===1){
   const gain=1.35/(innerHeight*a.zoom);move(a.yaw+dx*gain,a.pitch+dy*gain,a.zoom)
 }else if(points.size===2){
   const now=span();if(width>2&&now>2)move(a.yaw,a.pitch,a.zoom*now/width);
   width=now
 }
});
for(const event of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(event,e=>points.delete(e.pointerId));
stage.addEventListener('wheel',e=>{
 if(!film||e.ctrlKey)return;
 const a=film.look;e.preventDefault();move(a.yaw,a.pitch,a.zoom*Math.exp(-clamp(e.deltaY*(e.deltaMode===1?22:1),-270,270)*.0015));wake()
},{passive:false});
let scrubFrame=0;
slider.addEventListener('pointerdown',()=>{dragging=true;film?.hold(true)});
function scrub(){scrubFrame=0;go(Number(slider.value))}
slider.addEventListener('input',()=>{
 $('rail').style.setProperty('--progress',100*slider.value/length+'%');
 $('time').textContent=fmt(+slider.value);
 if(!scrubFrame)scrubFrame=requestAnimationFrame(scrub)
});
function release(){
 if(!dragging)return;
 dragging=false;
 if(scrubFrame){cancelAnimationFrame(scrubFrame);scrub()}
 film?.hold(false);wake()
}
for(const type of ['pointerup','pointercancel','blur'])window.addEventListener(type,release);
window.addEventListener('keydown',e=>{
 if(info.open||!film||e.ctrlKey||e.altKey||e.metaKey||e.defaultPrevented)return;
 if(e.target===slider&&!['Space','KeyH','KeyM','KeyR','KeyF'].includes(e.code))return;
 if(e.code==='Space'&&e.target.matches?.('button:focus-visible,a:focus-visible'))return;
 if(e.code==='Space')toggle();
 else if(e.code==='Home')go(0);
 else if(e.code==='End')go(length);
 else if(e.code==='KeyR')recenter();
 else if(e.code==='KeyM'&&!e.repeat)void music();
 else if(e.code==='KeyF'&&!e.repeat)void full();
 else if(e.code==='KeyH'&&!e.repeat)cleanScreen(!clean);
 else if(e.code==='ArrowRight'||e.code==='ArrowLeft')go((film.report().requested??film.clock.time)+(e.code==='ArrowRight'?3:-3));
 else if(+e.key>=1&&+e.key<=chapters.length)go(jump[+e.key-1]);
 else return;
 e.preventDefault()
});
for(const type of ['pointermove','pointerdown','keydown','focusin'])window.addEventListener(type,e=>{
 if(type==='focusin'&&e.target.closest?.('.hud'))cleanScreen(false);
 wake()
},{passive:true});
window.addEventListener('pagehide',e=>{
 hidden=true;clearTimeout(timer);
 if(e.persisted){temporary=true;film?.hold(true)}
 else film?.dispose()
});
window.addEventListener('pageshow',()=>{
 hidden=false;if(temporary){temporary=false;film?.hold(false);wake()}
});
const initial=Number(query.get('t'));
async function main(){
 for(const el of [play,$('sound'),slider])el.disabled=true;
 film=await makeVoyage(stage,{onChange:ui,status,start:Number.isFinite(initial)?initial:0,
   paused:test||query.has('pause'),lean:query.has('lean')});
 window.voyage=film;
 for(const el of [play,$('sound'),slider,...chapters])el.disabled=false;
 if(info.open||temporary)film.hold(true);
 ui(film.clock,true);wake();
 if(query.has('clean'))cleanScreen(true)
}
main().catch(e=>{
 window.failure=e.message;status('Der Flug konnte nicht starten. ');
 const back=document.createElement('a');back.href='../orbit/';back.textContent='Raumsonde öffnen';
 $('state').append(back);console.error(e)
})
