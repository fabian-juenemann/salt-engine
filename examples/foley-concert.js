import {SpaceAudio,SoundOrbit} from '../engine/space-audio.js';
import {synthesize} from '../engine/synthesis.js';

const labels=new Map([
  ['ir-karlskirche','Wien'],['ir-cathedral','Kathedrale'],['ir-chapel','Kapelle'],
  ['ir-passage','Passage'],['ir-garage','Parkhaus'],['ir-deck','Parkdeck'],['ir-forest','Wald']
]);
const prefer=['score-determined-pursuit','score-taiko','score-fantasy','score-exploration','score-hot-roadway','score-underwater'];
const priority=(id,list)=>list.includes(id)?list.indexOf(id):list.length;
const time=seconds=>{
  const t=Math.floor(seconds);
  return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
};
const $=id=>document.getElementById(id);
const set=(id,content)=>{if($(id).textContent!==content)$(id).textContent=content};
const deg=Math.PI/180;
const round=n=>Math.round(n*100)/100;
function credit(id,row,caption){
  const link=$(id);
  link.hidden=!row;
  if(!row)return;
  link.querySelector('span').textContent=caption;
  link.title=row.title+' · '+row.author+' · '+row.license;
  if(/^https:\/\//.test(row.source))link.href=row.source;
  else link.removeAttribute('href')
}

// Reuse the editor's one master, mute, analyser and bounded SoundLibrary. Only
// a measured room response enters the PCM cache. Songs stay media streams.
export function concertDesk(rows,audio,query,{wake,status,drawer,pressed,icon,symbol,range,describe,decimal,bytes}){
  const songs=rows.filter(s=>s.category==='music').sort((a,b)=>priority(a.id,prefer)-priority(b.id,prefer));
  const order=[...labels.keys()];
  const halls=rows.filter(s=>s.category==='impulse').sort((a,b)=>priority(a.id,order)-priority(b.id,order));
  if(!songs.length||!halls.length)return null;
  const stages=[null,...['ir-passage','ir-chapel','ir-cathedral','ir-karlskirche'].map(id=>halls.find(r=>r.id===id)).filter(Boolean)];
  let step=-1,stepTime=0,previous=0,interval=4;
  $('compare').hidden=stages.length<2;
  $('concert').hidden=false;
  const duration=document.querySelector('.duration'),program=$('program'),rooms=$('rooms'),dial=$('orbit');
  const seek=$('musicSeek'),knobs=['reverb','distance','height'];
  let song=songs.find(t=>t.id===query.get('music'))??songs[0];
  let room=query.get('room')==='dry'?null:halls.find(r=>r.id===query.get('room'))??halls[0];
  let active=false,playing=false,pending=false,repeat=false,space,job=0,request=0,tail=0;
  const offset=Number(query.get('offset'));
  let elapsed=offset>=0&&offset<song.duration?offset:0;
  let level=0,spin=query.get('spin')==='1',prevAngle,note=0,life=0;
  const orbit=new SoundOrbit();
  for(const key of knobs)if(query.has(key)&&Number.isFinite(+query.get(key)))$(key).value=query.get(key);
  if(query.has('angle'))orbit.angle=Math.max(-180,Math.min(180,+query.get('angle')||0));
  const source=()=>orbit.position(+$('distance').value,+$('height').value);
  const gains=()=>{
    const k=room?+$('reverb').value/100:0;
    return {dry:round(1-.62*k**1.5),wet:k}
  };
  function placement(){
    if(space?.ready)space.place(source(),.085);
    const a=Math.round(orbit.angle);
    if(prevAngle===a)return;
    prevAngle=a;
    $('beacon').setAttribute('transform','rotate('+a+' 60 60)');
    const label=a<0?'Links':a>0?'Rechts':'Vorne';
    const direction=Math.abs(a)===180?'Hinten':label;
    set('angle',direction+(a&&Math.abs(a)<180?' '+Math.abs(a)+'°':''));
    dial.setAttribute('aria-valuenow',a);
    dial.setAttribute('aria-valuetext',$('angle').textContent)
  }
  function controls(){
    $('reverb').disabled=!room;
    for(const key of knobs)range($(key));
    set('amount',(room?$('reverb').value:0)+' %');
    set('meters',decimal(+$('distance').value)+' m');
    set('altitude',decimal(+$('height').value)+' m');
    pressed($('spin'),spin);
    placement()
  }
  function rotate(value){
    spin=false;orbit.angle=value;pressed($('spin'),false);placement();wake()
  }
  function pointer(e){
    const rect=dial.getBoundingClientRect(),x=e.clientX-rect.x-rect.width*.5,y=rect.height*.5-e.clientY+rect.y;
    rotate(Math.hypot(x,y)<5?0:Math.atan2(x,y)/deg)
  }
  dial.onpointerdown=e=>{
    if(e.button||!e.isPrimary)return;
    dial.setPointerCapture(e.pointerId);pointer(e)
  };
  dial.onpointermove=e=>{if(dial.hasPointerCapture(e.pointerId))pointer(e)};
  dial.onkeydown=e=>{
    const d={ArrowLeft:-1,ArrowRight:1,ArrowUp:1,ArrowDown:-1}[e.key];
    if(!d&&!['Home','End'].includes(e.key))return;
    e.preventDefault();rotate(d?orbit.angle+d*(e.shiftKey?1:10):e.key==='End'?180:0)
  };
  $('front').onclick=()=>rotate(0);
  $('spin').onclick=()=>{
    spin=!spin;orbit.reset(audio.context?.currentTime??0);pressed($('spin'),spin);
    status(spin?'Die Bühne wandert einmal in 20 Sekunden um dich.':'Die Bühne bleibt jetzt an dieser Stelle.')
  };
  for(const key of knobs)$(key).oninput=()=>{
    controls();
    if(key==='reverb'&&space?.ready)space.mix(gains(),.075)
  };
  function clock(t){
    const maximum=song.duration;
    elapsed=Math.max(0,Math.min(t,maximum));
    const label=time(elapsed)+','+Math.floor(elapsed*10)%10;
    if($('clock').textContent===label&&+seek.max===maximum)return;
    set('clock',label);duration.textContent='/ '+time(Math.round(maximum));
    seek.max=String(maximum);seek.value=String(elapsed);range(seek);
    seek.setAttribute('aria-valuetext',time(elapsed)+' von '+time(Math.round(maximum)))
  }
  function move(t){
    if(pending)return;
    clock(t);
    const s=space?.report();
    if(s?.ready&&s.streams&&s.track===song.id)space.seek(Math.min(elapsed,s.duration??song.duration));
    wake()
  }
  seek.oninput=()=>move(seek.valueAsNumber);
  function roomName(){
    return room?(labels.get(room.id)??room.title.split(' · ')[0]):'Ohne Hall'
  }
  function refresh(){
    if(!active)return;
    const live=pending||playing;
    icon($('play'),live?'pause':'play');describe($('play'),live?'Musik pausieren':'Musik abspielen');
    $('play').title+=' · Leertaste';
    $('play').disabled=false;seek.disabled=pending;
    pressed($('repeat'),repeat);
    set('title',song.title.split(' · ')[0]);
    set('subtitle',song.author+' · '+(room?.id==='ir-karlskirche'?'Karlskirche, Wien':roomName()));
    set('musicTitle',song.title);
    set('musicDetails',time(Math.round(song.duration))+' · '+bytes(song.bytes)+' · '+(song.channels===2?'Stereo':'Mono'));
    credit('musicLink',song,song.author);set('musicLicense',song.license);
    credit('impulseLink',room,room?.title);
    for(const b of rooms.children)pressed(b,b.dataset.room===(room?.id??'dry'));
    for(const b of program.children){
      const on=b.dataset.music===song.id;
      pressed(b,on);icon(b,on&&live?'pause':'play');
      describe(b,(on&&live?'Pausieren · ':'Abspielen · ')+b.querySelector('strong').textContent)
    }
    clock(elapsed);controls();wake()
  }

  async function changeRoom(){
    if(!space?.ready)return;
    audio.idle?.cancel();
    const token=++request,id=room?.id??null;
    try{
      const audible=playing||audio.context.currentTime<tail;
      await space.room(id,{seconds:audible?.58:0});
      if(request!==token)return;
      space.mix(gains(),audible?.5:0);
      status(room?room.title+' · '+decimal(room.duration,2)+' s Impulsantwort':'Nur das direkte Signal. Wähle einen Raum zum Vergleich.')
    }catch(error){
      if(request!==token||error.name==='AbortError')return;
      room=halls.find(h=>h.id===space.report().impulse)??null;
      status('Der Raum ließ sich nicht laden. Die Musik läuft mit der bisherigen Akustik weiter.',true);
      refresh()
    }finally{if(request===token)wake()}
  }
  function compare(value){
    step=value;stepTime=0;previous=audio.context?.currentTime??0;
    pressed($('compare'),step>=0);icon($('compare'),step>=0?'stop':'play')
  }
  $('compare').onclick=()=>{
    if(step>=0){compare(-1);status('Der Raum bleibt jetzt gleich.');return}
    if(song.duration-elapsed<6)move(0);
    interval=Math.min(4,(song.duration-elapsed)/stages.length);
    compare(0);selectRoom(stages[0],true);
    if(!playing&&!pending)play()
  };
  function selectRoom(next,automatic=false){
    if(!automatic)compare(-1);
    room=next;
    refresh();
    if(space?.ready)changeRoom();
    else status('Gong anschlagen oder Musik abspielen.')
  }
  async function unlock(){
    const epoch=life;
    await audio.unlock();
    if(life!==epoch||!active)return false;
    space??=new SpaceAudio(audio.sounds,{...gains(),music:.95,volume:.9,transientImpulses:true,onError:failure});
    if(!await space.unlock())throw new DOMException('Audio','NotAllowedError');
    return life===epoch&&active
  }
  // One short strike gives the listener a gap in which to hear the tail.
  // It also works without requesting or starting a music stream.
  function damp(){
    space?.stopStrike();pressed($('gong'),false)
  }
  $('gong').onclick=async()=>{
    const key=++note;
    try{
      if(!await unlock()||note!==key)return;
      const state=space.report();
      if(state.impulse!==(room?.id??null))await changeRoom();
      if(note!==key||!space?.ready)return;
      const ctx=audio.context;
      const bell=synthesize(ctx,{kind:'cue',voice:'bell',notes:[[35,42,49]],sampleRate:16000,volume:.63});
      space.strike(bell,{position:source(),onEnded:()=>{pressed($('gong'),false);wake()}});
      pressed($('gong'),true);
      tail=ctx.currentTime+bell.duration+(room?.duration??0);
      status('Gong · '+roomName()+' · '+$('angle').textContent);wake()
    }catch(error){
      if(key===note&&error.name!=='AbortError')status('Der Gong konnte nicht abgespielt werden.',true)
    }
  };
  function failure(error){
    if(!active||error.name==='AbortError')return;
    pending=false;
    const s=space?.report();
    playing=!!s?.streams&&!s.paused;
    if(playing)song=songs.find(row=>row.id===s.track)??song;
    status(error.name==='NotAllowedError'?'Zum Hören die Wiedergabetaste drücken.':'Die Musik konnte nicht geladen werden. Versuche ein anderes Stück.',true);
    refresh()
  }
  async function play(){
    if(!active)return;
    const token=++job;
    pending=true;tail=0;status('Musik wird geladen …');refresh();
    try{
      if(!await unlock()||token!==job)return;
      const s=space.report();
      const resume=s.streams&&s.track===song.id&&s.paused&&!s.ended;
      if(elapsed>=song.duration-.08||s.ended&&s.track===song.id&&elapsed>=s.duration-.08)clock(0);
      if(!playing)space.mix(gains(),0);
      const start=resume?space.pause(false):space.stream(song.id,{
        offset:elapsed,loop:false,width:1.04,position:source(),seconds:s.streams?.72:.22
      });
      if(s.impulse!==(room?.id??null)||s.loading)changeRoom();
      await start;
      if(token!==job)return;
      pending=false;playing=true;level=0;previous=audio.context.currentTime;orbit.reset(previous);
      status(step>=0?'Rundgang · Die Akustik wechselt bei laufender Musik.':'„Ohne Hall“ spielt die Musik ohne Raumantwort.');
      refresh()
    }catch(e){if(token===job)failure(e)}
  }
  function pause(){
    job++;
    const s=space?.report();
    if(s?.track===song.id&&s.mediaTime!=null)clock(s.mediaTime);
    space?.pause(true);
    pending=playing=false;
    tail=room?(audio.context?.currentTime??0)+room.duration:0;
    status('Angehalten');refresh()
  }
  function toggle(){if(pending||playing)pause();else play()}
  function pick(row){
    if(row===song){toggle();return}
    compare(-1);song=row;clock(0);play()
  }
  function stop(){
    ++life;++job;++request;++note;damp();compare(-1);
    pending=playing=false;tail=0;level=0;
    space?.dispose();space=null;wake();
    if(active)refresh()
  }
  function frame(){
    const snapshot=space?.report(),now=audio.context?.currentTime??0;
    if(playing&&!pending){
      if(snapshot?.track===song.id&&snapshot.mediaTime!=null)clock(snapshot.mediaTime);
      if(snapshot?.ended){
        playing=false;compare(-1);
        if(repeat){clock(0);play()}
        else{
          tail=room?now+room.duration:0;
          status('Am Ende. Leertaste spielt das Stück erneut.');refresh()
        }
      }else if(snapshot?.paused){
        playing=false;status('Angehalten');refresh()
      }
      if(step>=0&&playing){
        stepTime+=now-previous;previous=now;
        if(stepTime>=interval){
          compare(step+1);selectRoom(stages[step],true);
          if(step===stages.length-1)compare(-1)
        }
      }
      if(spin&&orbit.advance(now))placement()
    }
    const ir=snapshot?.impulseBytes??0;
    const irLabel=ir?bytes(ir)+' Hall':room?'Hall beim Start':'Ohne Hall';
    set('usage',(snapshot?.streams?'Stream · ':'')+irLabel+(snapshot?.strikeBytes?' · '+bytes(snapshot.strikeBytes)+' Gong':''));
    const live=playing||pending||tail>now&&audio.context?.state==='running';
    const graph=live?audio.levels(true):null;
    if(graph)level=Math.max(level,graph.energy);
    return {live,graph,time:elapsed,loading:snapshot?.loading}
  }
  function enter(row){
    if(!active){
      active=true;document.body.classList.add('concert');
      set('libTitle','Musik');set('found',String(songs.length));
      $('usage').title='Aktive Impulsantworten in PCM. Musik wird als Stream abgespielt.';
      $('shelf').lastChild.textContent='Musik';
      $('view').setAttribute('aria-label','Konzert abspielen oder pausieren');
      for(const b of $('scenes').children)pressed(b,b=== $('concert'));
      $('clock').textContent='';
      status('Musik starten oder den Raum mit dem Gong anhören.')
    }
    if(row?.category==='music'&&row!==song){song=row;clock(0)}
    if(row?.category==='impulse')room=row;
    refresh();
    if(row)play()
  }
  function leave(){
    if(!active)return;
    active=false;stop();document.body.classList.remove('concert');
    set('libTitle','Bibliothek');
    $('shelf').lastChild.textContent='Ton';
    $('view').setAttribute('aria-label','Stereobühne mit Lautstärkeverlauf');
    duration.textContent='/ 00:12'
  }
  function url(){
    const url=new URL(location.href);
    url.search=new URLSearchParams({scene:'concert',music:song.id,room:room?.id??'dry',angle:Math.round(orbit.angle),spin:+spin});
    if(elapsed>0&&elapsed<song.duration-.08)url.searchParams.set('offset',round(elapsed));
    for(const id of knobs)url.searchParams.set(id,$(id).value);
    return url.href
  }
  function script(){
    return [
      "import {SoundLibrary} from 'saltkit-webgl/sound-library'",
      "import {SpaceAudio} from 'saltkit-webgl/space-audio'",
      '',
      "const sounds = await SoundLibrary.open('../sounds/catalog.json')",
      'const room = new SpaceAudio(sounds, '+JSON.stringify({...gains(),music:.95,volume:.9,transientImpulses:true})+')',
      '',
      '// Im Klick auf die Wiedergabetaste aufrufen.',
      'async function play(){',
      '  if(!await room.unlock()) return',
      '  await Promise.all([',
      '    room.stream('+JSON.stringify(song.id)+', '+JSON.stringify({position:source().map(round),width:1.04,offset:elapsed<song.duration-.08?round(elapsed):0,loop:false})+'),',
      '    room.room('+JSON.stringify(room?.id??null)+')',
      '  ])',
      '}',
      '',
      '// Die Position ist eine Momentaufnahme. room.place([x,y,z]) bewegt sie.',
      '// Beim Verlassen zuerst room.dispose(), dann sounds.dispose() aufrufen.'
    ].join('\n')
  }
  for(const row of [null,...halls]){
    const b=document.createElement('button'),title=document.createElement('strong'),meta=document.createElement('small');
    b.dataset.room=row?.id??'dry';
    title.textContent=row?(labels.get(row.id)??row.title.split(' · ')[0]):'Ohne Hall';
    meta.textContent=row?decimal(row.duration,2)+' s':'Direkt';
    b.title=row?row.title+' · Länge der Impulsantwort '+meta.textContent:'Direkter Klang ohne Raumantwort';
    b.onclick=()=>selectRoom(row);b.append(title,meta);rooms.append(b)
  }
  for(const row of songs){
    const b=document.createElement('button'),text=document.createElement('span'),t=document.createElement('time');
    const title=document.createElement('strong'),author=document.createElement('small');
    b.dataset.music=row.id;title.textContent=row.title.split(' · ')[0];author.textContent=row.author;
    t.textContent=time(Math.round(row.duration));text.append(title,author);
    b.append(symbol('play'),text,t);program.append(b);
    b.onclick=()=>{drawer(false);pick(row)}
  }
  function report(){
    const snapshot=space?.report();
    return {...snapshot,selected:song.id,room:room?.id??null,playing,pending,elapsed,level,spin,
      angle:orbit.angle,tracks:songs.length,rooms:halls.length,gongBytes:snapshot?.strikeBytes??0,compare:step}
  }
  return {get active(){return active},enter,leave,toggle,stop,frame,refresh,report,url,script,rewind:()=>move(0),
    repeat(){repeat=!repeat;pressed($('repeat'),repeat)}}
}
