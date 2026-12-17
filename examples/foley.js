import {indexSounds,estimateSound} from '../engine/sound-search.js';
import {bound,cost,createTrack,edit,level,limit,modes,preset,scoreData,seconds,importScore} from './foley-score.js';
import {makeStage,colors} from './foley-stage.js';
import {concertDesk} from './foley-concert.js';
import {RoomAudio} from './foley-player.js';
import {TrackHistory} from '../engine/score-editor.js';
import {presetPeaks} from './foley-peaks.js';
import {LevelMeter,waveformBars} from '../engine/audio-scope.js';

const $=id=>document.getElementById(id);
const canvas=$('view'),stage=makeStage(canvas,wake);
const small=matchMedia('(max-width:890px)');
const query=new URLSearchParams(location.search);
const decimal=(n,d=1)=>n.toFixed(d).replace('.',',');
const bytes=n=>n<1048576?Math.ceil(n/1024)+' KiB':decimal(n/1048576)+' MiB';
const clock=t=>'00:'+t.toFixed(1).padStart(4,'0').replace('.',',');
const side=v=>v===0?'Mitte':(v<0?'L ':'R ')+Math.round(Math.abs(v)*100);
const categories={music:'Musik',impulse:'Raumantworten',transition:'Übergänge',resonance:'Resonanzen',
  weather:'Wetter',ambience:'Umgebung',water:'Wasser',footsteps:'Schritte',vehicles:'Fahrzeuge',
  doors:'Türen',objects:'Gegenstände',machinery:'Maschinen',impacts:'Aufprall'};
function make(tag,cls='',text=''){
  const node=document.createElement(tag);node.className=cls;
  if(text)node.textContent=text;
  return node
}
function symbol(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#i-'+name);
  svg.setAttribute('aria-hidden','true');svg.append(use);return svg
}
function icon(node,name){node.querySelector('use').setAttribute('href','#i-'+name)}
function pressed(node,value){node.setAttribute('aria-pressed',String(!!value))}
function describe(node,label){node.setAttribute('aria-label',label);node.title=label}
function button(cls,name,label,click){
  const el=make('button',cls);el.append(symbol(name));describe(el,label);el.onclick=click;return el
}
function range(node){
  node.style.setProperty('--pct',(100*(+node.value-node.min)/(node.max-node.min))+'%')
}
function status(text,warn=false){
  $('status').textContent=text;$('status').title=text;$('status').classList.toggle('warn',warn);
  const show=warn&&document.body.classList.contains('browsing');
  $('libStatus').textContent=show?text:'';$('libStatus').classList.toggle('warn',show)
}
function error(e){
  if(e?.name==='AbortError'||disposed)return;
  status(e?.name==='NotAllowedError'?'Zum Hören die Wiedergabetaste drücken.':
    /PCM|budget|bytes/i.test(e?.message)?'Eine lange Spur stummschalten oder entfernen.':
    e?.code==='SCORE_SOURCE'?'Aufnahme konnte nicht geladen werden.':
    e?.message||'Die Aufnahme ließ sich nicht abspielen.',true)
}

const sessions=new Map(),lifetime=new AbortController();
const libraryRows=new Map(),visuals=[];
let catalog,audio,concert,mode=modes[0],session,rows=[],matches=[],shown=0,highlight,metrics,disposed=false,suspended=false;
let cursor=0,repeat=false,revision=0,busy='',serial=0,wants=false,buildTimer,playRun=false;
let frame=0,frames=0,needResize=true,lastClock='',lastWav=null,lastLevel=0;
let dragging=false,origin=0,sceneJSON=false,ready=false,focusBefore=null;
const uiEvents={signal:lifetime.signal};
const tracks=()=>session.tracks,selected=()=>tracks()[session.selected];
const currentData=scene=>scoreData(tracks(),scene);
const measure=()=>cost(tracks(),catalog,audio?.context?.sampleRate??48000);
const pool={limit,get reserved(){return audio?.report().reserved??0},
  report(){return audio?.report()??{used:0,limit,reserved:0,peak:0,count:0,evictions:0,pending:0}}};
const monitor=globalThis.__engineMeter?.custom({canvas,backend:'Canvas 2D',cap:0,pools:[pool],
  get adaptive(){return false},get scale(){return stage.scale},setResolution(mode){stage.setResolution(mode);wake()}});
function wake(){
  if(!frame&&!disposed&&!suspended&&!document.hidden)frame=requestAnimationFrame(paint)
}
function resized(){needResize=true;stage.invalidate();wake()}
function position(time){
  cursor=bound(time,0,seconds);
  $('cursor').style.transform='translateX('+(cursor*origin/seconds)+'px)';
  const now=clock(cursor);
  if(now!==lastClock){
    $('clock').textContent=now;
    $('seek').value=String(cursor);
    lastClock=now
  }
  for(const item of visuals){
    const t=item.t,active=playRun&&!t.muted&&cursor>=t.time&&cursor<t.time+t.duration;
    if(item.active!==active){item.row.classList.toggle('active',active);item.active=active}
  }
}
const meters=['vuL','vuR'].map(id=>new LevelMeter($(id),{colors:['#92e4cc','#f8c575','#e46868']}));
function setLevels(graph,loading=false){
  if(!graph&&!loading&&!wants&&!busy)audio?.rest();
  for(let i=0;i<2;i++)meters[i].update(graph?.levels[i]??0)
}
function paint(){
  frame=0;
  if(disposed||suspended||document.hidden)return;
  if(needResize){
    origin=document.querySelector('.rail').clientWidth;
    needResize=false;if(!concert?.active)paintTracks()
  }
  monitor?.begin();
  if(concert?.active){
    const {graph,live,time,loading}=concert.frame();
    stage.draw('concert',time,[],graph);setLevels(graph,loading);
    monitor?.end();frames++;
    if(live)wake();
    return
  }
  if(playRun&&audio.transport.current){
    position(audio.transport.time);
    if(audio.transport.current.paused){
      const e=audio.transport.current.report().error;
      if(repeat&&!e&&cursor>=seconds-.001){audio.transport.play(0);position(0)}
      else{
        wants=false;playRun=false;sync();
        status(e?'Die Wiedergabe wurde unterbrochen.':'Am Ende. Leertaste spielt die Szene erneut.',!!e)
      }
    }
  }else position(cursor);
  const live=playRun||audio?.transport.preview,graph=live?audio.levels():null;
  if(graph)lastLevel=Math.max(lastLevel,graph.energy);
  stage.draw(mode.id,audio?.transport.preview?(audio.context?.currentTime??0):cursor,playRun?tracks():[],graph);
  setLevels(graph);
  monitor?.end();frames++;
  if(live)wake()
}
function sync(){
  if(!session)return;
  if(concert?.active){concert.refresh();return}
  const listening=audio.transport.preview,on=wants||playRun;
  icon($('play'),on?'pause':'play');describe($('play'),on?'Szene pausieren':'Szene abspielen');
  $('play').title+=' · Leertaste';
  const empty=!metrics.ids.size,over=metrics.pcm>limit;
  $('play').disabled=busy==='wav'||(!on&&(empty||over));
  $('wav').disabled=empty||over||!!busy;$('json').disabled=false;
  $('undo').disabled=!session.history.length;
  $('reset').disabled=!session.history.length;
  $('count').textContent=tracks().length+(tracks().length===1?' Spur':' Spuren');
  $('empty').hidden=!!tracks().length;
  $('usage').textContent='Mix '+bytes(metrics.pcm)+' · Geladen '+decimal(audio.report().used/1048576)+' / 24 MiB';
  $('usage').title=bytes(metrics.bytes)+' Audiodateien · '+bytes(metrics.pcm)+' nach dem Dekodieren';
  $('budget').style.transform='scaleX('+Math.min(1,metrics.pcm/limit)+')';
  $('budget').style.background=over?'#ff8b76':metrics.pcm/limit>.85?'#ffca85':'';
  if(over)status('Zu groß für 24 MiB. Eine lange Spur stummschalten.',true);
  if(highlight){
    const same=listening===highlight.id;
    icon($('listen'),same?'stop':'play');
    $('listen').querySelector('span').textContent=same?'Stopp':'Vorhören';
    pressed($('listen'),same)
  }
  icon($('hear'),listening&&selected()?.sound===listening?'stop':'play');
  for(const [id,n] of libraryRows){
    const same=listening===id;
    if(same===n.playing)continue;
    n.playing=same;icon(n.play,same?'stop':'play');pressed(n.play,same);
    describe(n.play,(same?'Anhalten · ':'Vorhören · ')+catalog.get(id).title)
  }
  wake()
}

function cancel(){
  serial++;clearTimeout(buildTimer);
  if(playRun)cursor=audio.transport.time;
  wants=playRun=false;busy='';audio.transport.stop();
  position(cursor)
}
function pause(){
  cancel();status('Angehalten');sync()
}
function seek(time){
  if(!session)return;
  position(time);audio.transport.current?.seek(cursor);
  if(cursor===seconds){wants=false;playRun=false}
  sync()
}
function save(bytes,name,type){
  const url=URL.createObjectURL(new Blob([bytes],{type})),a=document.createElement('a');
  a.download=name;a.href=url;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000)
}
async function start(exporting=false){
  if(!ready||disposed||!metrics.ids.size||metrics.pcm>limit)return;
  cancel();
  const ticket=serial;
  wants=!exporting;busy=exporting?'wav':'start';
  status(exporting?'Stereomix wird geschrieben …':'Lade die Spuren …');sync();
  try{
    await audio.transport.prepare(currentData(false),revision);
    if(ticket!==serial||disposed)return;
    paintTracks();
    if(exporting){
      const {bytes,scale,...stats}=audio.transport.current.wav({seconds,sampleRate:48000});
      lastWav={...stats,scale,size:bytes.length};
      save(bytes,'hoerraum-'+mode.id+'.wav','audio/wav');
      status(scale===1?'Stereo-WAV · 48 kHz · 12 Sekunden':'WAV bei '+decimal(scale*100,0)+' % gegen Übersteuerung gespeichert.')
    }else{
      if(cursor>=seconds-.005)position(0);
      audio.transport.play(cursor);playRun=true;
      status('Leertaste pausiert · Die Linie zeigt die Abspielposition.')
    }
  }catch(e){
    if(ticket===serial){wants=playRun=false;error(e)}
  }finally{if(ticket===serial){busy='';sync()}}
}
function toggle(){
  if(concert?.active){concert.toggle();return}
  if(!ready||$('play').disabled)return;
  if(wants||playRun)pause();else start()
}
function isProgram(id){
  return concert&&['music','impulse'].includes(catalog.get(id).category)
}
function openConcert(row){
  if(!concert||concert.active)return;
  drawer(false);cancel();session.time=cursor;
  audio.transport.clear();audio.unload(rows.map(s=>s.id));
  concert.enter(row);resized()
}
function preview(id){
  if(!ready)return;
  if(isProgram(id)){openConcert(catalog.get(id));return}
  const same=audio.transport.preview===id;
  cancel();showAsset(id);sync();
  if(same){status('Vorhören beendet.');return}
  status('Vorhören · '+catalog.get(id).title);
  audio.transport.listen(id).catch(error)
}
function updateMaster(){
  range($('master'));const muted=$('mute').getAttribute('aria-pressed')==='true';
  icon($('mute'),muted?'mute':'volume');describe($('mute'),muted?'Ton einschalten':'Stummschalten');
  audio?.volume(+$('master').value/100,muted)
}

// Timeline bars contain sampled peak envelopes. A fresh, unheard recording
// gets a plain bar until its real data is available.
function paintTrack(item){
  const {t,region,wave,index}=item,source=catalog.get(t.sound);
  region.style.left=100*t.time/seconds+'%';region.style.width=100*t.duration/seconds+'%';
  region.setAttribute('aria-label',t.title+', Start '+decimal(t.time,2)+' Sekunden, Länge '+decimal(t.duration,2)+' Sekunden');
  region.title=t.title+' · Ziehen verschiebt, rechts kürzen';
  item.row.classList.toggle('quiet',!!t.muted||!t.gain);
  icon(item.mute,t.muted?'mute':'volume');pressed(item.mute,t.muted);
  describe(item.mute,(t.muted?'Einschalten · ':'Stummschalten · ')+t.title);
  const peaks=audio.waveforms.get(source,presetPeaks[source.id]);
  wave.hidden=!peaks;
  if(!peaks)return;
  const ratio=Math.min(2,devicePixelRatio||1),width=Math.max(2,Math.round(region.clientWidth*ratio));
  const height=Math.max(2,Math.round(region.clientHeight*ratio));
  wave.width=width;wave.height=height;
  const ctx=wave.getContext('2d'),stride=ratio*(width>300?2:1.55);
  ctx.fillStyle=colors[index%colors.length];ctx.globalAlpha=.87;
  waveformBars(ctx,peaks,{seconds:t.duration,sourceSeconds:source.duration,level:t.muted?.25:local=>level(t,local),
    gain:1.14/Math.sqrt(source.peak||1),offsetPixels:.2,step:stride,barWidth:Math.max(1,stride*.6),
    minimum:.65*ratio,maximum:.94})
}
function paintTracks(){for(const item of visuals)paintTrack(item)}
function select(index,jump=false){
  if(!session)return;
  session.selected=Math.max(0,Math.min(index,tracks().length-1));
  const t=selected();
  for(const it of visuals){
    const same=it.index===session.selected;
    it.row.classList.toggle('selected',same);pressed(it.region,same)
  }
  $('settings').hidden=$('strip').querySelector('.current').hidden=!t;
  $('blank').hidden=!!t;
  if(!t)return;
  $('trackTitle').style.setProperty('--color',colors[session.selected%colors.length]);
  $('trackTitle').textContent=t.title;$('trackTitle').title=t.title;
  showAsset(t.sound);
  fields();
  if(jump){
    const node=visuals[session.selected].row,list=$('tracks');
    list.scrollTop=node.offsetTop-list.offsetTop+node.offsetHeight-list.clientHeight
  }
}
function fields(){
  const t=selected();if(!t)return;
  pressed($('loop'),t.loop);
  for(const key of ['gain','pan','to']){
    const el=$(key);el.value=String(Math.round(t[key]*100));range(el);
    const value=key==='gain'?el.value+' %':side(t[key]);
    $(key+'Val').value=value;el.setAttribute('aria-valuetext',value)
  }
  const max=t.loop?seconds:catalog.get(t.sound).duration;
  $('time').max=(seconds-t.duration).toFixed(2);$('duration').max=Math.min(max,seconds-t.time).toFixed(2);
  $('duration').min=Math.min(.05,max).toFixed(2);
  for(const key of ['time','duration'])$(key).value=t[key].toFixed(2)
}
function renderTracks(){
  const list=$('tracks'),scroll=list.scrollTop,body=document.createDocumentFragment();
  visuals.length=0;
  tracks().forEach((t,index)=>{
    const row=make('div','track'),controls=make('div','controls'),lane=make('div','lane');
    row.style.setProperty('--color',colors[index%colors.length]);
    const mute=button('mute','volume','Stummschalten',()=>{select(index);change('muted',!t.muted,true)});
    const name=make('button','name',t.title);name.title=t.title;name.onclick=()=>select(index);
    controls.append(mute,name);
    const region=make('button','region'),wave=make('canvas'),trim=make('i','trim');
    wave.setAttribute('aria-hidden','true');region.append(wave,trim);lane.append(region);row.append(controls,lane);body.append(row);
    const item={t,index,row,region,wave,mute};visuals.push(item);
    lane.onclick=e=>{
      select(index);
      if(e.target===lane){
        const rc=lane.getBoundingClientRect();seek((e.clientX-rc.left)/rc.width*seconds)
      }
    };
    region.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Delete'].includes(e.key))return;
      e.preventDefault();select(index);
      if(e.key==='Delete')remove();
      else{
        const field=e.altKey?'duration':'time';
        change(field,t[field]+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?1:.1),true)
      }
    };
    region.onpointerdown=e=>{
      if(e.button!==0||dragging)return;
      select(index);region.setPointerCapture(e.pointerId);dragging=true;
      const start=e.clientX,k=seconds/lane.clientWidth,field=e.target===trim?'duration':'time',before=t[field];
      region.onpointermove=event=>{
        if(event.pointerId!==e.pointerId||Math.abs(event.clientX-start)<2)return;
        change(field,before+(event.clientX-start)*k)
      };
      region.onlostpointercapture=()=>{
        region.onpointermove=null;dragging=false;commit()
      }
    }
  });
  list.replaceChildren(body);list.scrollTop=scroll;
  select(session.selected);paintTracks();needResize=true;wake()
}
function remember(){session.history.begin(session)}
function commit(){if(session.history.commit())sync()}
function changed(rebuild=false){
  const resume=playRun||wants;
  const before=metrics.ids;
  revision++;metrics=measure();lastWav=null;
  if(rebuild)renderTracks();else{paintTrack(visuals[session.selected]);fields()}
  clearTimeout(buildTimer);
  if(busy||audio.transport.preview||!resume||metrics.pcm>limit||!metrics.ids.size){
    cancel();audio.transport.clear()
  }
  if(resume&&metrics.ids.size&&metrics.pcm<=limit){
    wants=true;
    buildTimer=setTimeout(()=>start(),72)
  }
  if(!resume)audio.unload([...before].filter(id=>!metrics.ids.has(id)));
  status('Änderung übernommen.');sync()
}
function change(field,value,done=false){
  const t=selected();if(!t)return;
  remember();edit(t,field,value,catalog);changed();if(done)commit()
}
function undo(){
  if(!session?.history.length)return;
  Object.assign(session,session.history.undo());changed(true)
}
function reset(){
  if(!session)return;
  remember();session.tracks=preset(mode,catalog);session.selected=0;
  seek(0);changed(true);commit()
}
function remove(){
  if(!selected())return;
  remember();tracks().splice(session.selected,1);changed(true);commit()
}
let clipId=100;
function add(id,copy=false){
  if(!copy&&isProgram(id)){openConcert(catalog.get(id));return}
  if(tracks().length>=12){status('Zwölf Spuren belegt. Zuerst eine entfernen.',true);return}
  let code;
  do{code='clip-'+(++clipId)}while(tracks().some(t=>t.id===code));
  const row=catalog.get(id),at=cursor>=seconds-.05?0:cursor;
  const t=copy?{...selected(),id:code}:createTrack(row,code,at);
  if(copy)t.time=t.time+2*t.duration<=seconds?t.time+t.duration:t.time;
  const next=cost([...tracks(),t],catalog,audio.context?.sampleRate);
  if(next.pcm>limit){status('Zu wenig Platz im Mix. Zuerst eine lange Spur stummschalten.',true);return}
  remember();tracks().push(t);session.selected=tracks().length-1;
  changed(true);select(session.selected,true);commit();
  if(small.matches)drawer(false);
  status(row.title+' eingefügt.')
}

function showAsset(id){
  const row=highlight=catalog.get(id);
  $('recording').closest('.info').hidden=false;
  $('recording').textContent=row.title;
  const program=isProgram(id);
  icon($('add'),program?'note':'plus');
  $('add').lastChild.textContent=program?'Konzert':'Einfügen';
  $('add').title=program?'Im Konzert abspielen':'In die Szene einfügen';
  $('technical').textContent=decimal(row.duration,2)+' s · '+bytes(row.bytes)+' · '+bytes(estimateSound(row,audio.context?.sampleRate))+' PCM';
  if(program)$('technical').textContent=decimal(row.duration,2)+' s · '+bytes(row.bytes)+(row.category==='music'?' · Stream':' · Impulsantwort');
  $('author').textContent=row.author;
  const url=new URL(row.source);
  if(url.protocol==='https:')$('source').href=url.href;
  else $('source').removeAttribute('href');
  $('source').title='Quelle · '+url.hostname;$('license').textContent=row.license;
  for(const [key,item] of libraryRows)item.row.classList.toggle('picked',key===row.id);
  $('listen').disabled=$('add').disabled=false;
  sync()
}
function appendResults(){
  const frag=document.createDocumentFragment(),n=Math.min(matches.length,shown+22);
  $('results').querySelector('.more')?.remove();
  for(;shown<n;shown++){
    const source=matches[shown],id=source.id;
    const row=make('div','row');row.setAttribute('role','listitem');row.dataset.id=id;
    const play=button('audition','play','Vorhören · '+source.title,()=>preview(id));
    const details=make('button','details'),title=make('strong','',source.title);
    details.onclick=()=>showAsset(id);describe(details,'Details · '+source.title);
    const info=make('small','',(categories[source.category]??source.category)+' · '+decimal(source.duration,2)+' s');
    if(source.loop)info.append(symbol('loop'));
    details.append(title,info);
    const program=isProgram(id);
    const insert=button('insert',program?'note':'plus',(program?'Im Konzert öffnen · ':'Einfügen · ')+source.title,()=>add(id));
    row.append(play,details,insert);
    row.classList.toggle('picked',highlight?.id===id);
    libraryRows.set(id,{row,play});frag.append(row)
  }
  if(shown<matches.length){
    const more=make('button','more','Mehr anzeigen · '+(matches.length-shown)+' weitere');
    more.onclick=appendResults;frag.append(more)
  }
  $('results').append(frag);sync()
}
function search(){
  if(!session)return;
  const category=$('category').value||undefined;
  const loop=$('loops').getAttribute('aria-pressed')==='true'?true:undefined;
  const q=$('query').value;
  matches=catalog.search(q,{limit:rows.length,category,loop});
  if(!q&&!category&&!loop){
    const favored=new Set([...tracks().map(t=>t.sound),'distant-thunder','step-wood-01','forest-birds','baltic-surf','water-splash-03']);
    matches=[...[...favored].map(id=>catalog.get(id)),...matches.filter(row=>!favored.has(row.id))]
  }
  shown=0;libraryRows.clear();
  $('results').replaceChildren();$('results').scrollTop=0;
  $('found').textContent=String(matches.length);
  if(audio.transport.preview&&matches[0]?.id!==audio.transport.preview){audio.transport.stopPreview();status('Vorhören beendet.')}
  if(matches.length){
    appendResults();
    showAsset(matches[0].id)
  }else{
    highlight=null;
    $('recording').closest('.info').hidden=true;
    $('listen').disabled=$('add').disabled=true;
    sync();
    $('results').append(make('p','','Hier passt keine Aufnahme. Versuche ein kürzeres Stichwort oder eine andere Kategorie.'))
  }
}
function drawer(show){
  if(!small.matches&&show){$('query').focus();return}
  if(!show&&!document.body.classList.contains('browsing'))return;
  document.body.classList.toggle('browsing',show);
  $('shelf').setAttribute('aria-expanded',String(show));$('veil').hidden=!show;
  document.querySelector('.mix').inert=show;
  document.querySelector('header').inert=show;
  if(show){
    focusBefore=$('shelf');
    $('libStatus').textContent='';$('hide').focus()
  }else{
    if(focusBefore?.isConnected)focusBefore.focus();else if(small.matches)$('shelf').focus();
    focusBefore=null
  }
}
function choose(next){
  const resume=playRun||wants;
  if(session){
    cancel();session.time=cursor;audio.transport.clear();audio.unload(rows.map(s=>s.id))
  }
  mode=next;
  revision++;lastWav=null;session?.history.cancel();lastLevel=0;dragging=false;
  if(!sessions.has(mode.id))sessions.set(mode.id,{tracks:preset(mode,catalog),selected:0,time:0,history:new TrackHistory()});
  session=sessions.get(mode.id);metrics=measure();cursor=session.time;
  $('title').textContent=mode.name;$('subtitle').textContent=mode.line;
  for(const b of $('scenes').children)pressed(b,b.dataset.mode===mode.id);
  $('query').value='';$('category').value='';pressed($('loops'),false);
  renderTracks();search();select(session.selected);position(cursor);sync();
  status(tracks().length?'Spur wählen und verschieben · Leertaste spielt die Szene.':'Mit + eine Aufnahme aus der Bibliothek einsetzen.');
  if(resume&&metrics.ids.size)start()
}
let draft='';
function code(scene){
  if(!$('code').readOnly)draft=$('code').value;
  const incoming=scene==='input';
  sceneJSON=scene;
  $('apply').hidden=!incoming;$('save').hidden=$('copy').hidden=incoming;
  $('code').readOnly=!incoming;
  pressed($('incoming'),incoming);
  $('copyStatus').textContent='';$('code').scrollTop=0;
  if(incoming){
    pressed($('standalone'),false);pressed($('snippet'),false);
    $('code').value=draft;
    $('code').placeholder='{"duration":12,"cues":[{"sound":"sound/bell-small","time":1}]}';
    $('codeInfo').textContent='12 Sekunden, bis zu 12 lokale Aufnahmen. Ersetzt „Eigene Szene“. Rückgängig mit Strg+Z.';
    $('code').focus();
    return
  }
  pressed($('standalone'),!scene);pressed($('snippet'),scene);
  $('codeInfo').textContent=scene?'Die Felder duration und sounds in die Szene übernehmen.':'Score erhält cues und duration. Stumme Spuren bleiben draußen.';
  $('code').value=JSON.stringify(currentData(scene),null,2);
  $('copyStatus').textContent='';$('code').scrollTop=0
}
function apply(){
  let incoming;
  try{
    incoming=importScore($('code').value,catalog,audio.context?.sampleRate);
  }catch(e){
    $('copyStatus').textContent=e.message;return
  }
  draft=$('code').value;
  if(mode.id!=='new')choose(modes.at(-1));
  session.history.cancel();remember();
  session.tracks=incoming;session.selected=0;
  seek(0);changed(true);commit();search();select(0);
  $('share').close();status('Eigene Szene eingelesen. Strg+Z macht den Import rückgängig.')
}
async function copy(){
  try{
    await navigator.clipboard.writeText($('code').value);
    $('copyStatus').textContent='Kopiert'
  }catch{
    $('code').focus();$('code').select();
    $('copyStatus').textContent='Text markiert. Strg+C kopiert.'
  }
}
function controls(){
  $('play').onclick=canvas.onclick=toggle;
  $('rewind').onclick=()=>concert?.active?concert.rewind():seek(0);
  $('seek').oninput=e=>seek(e.target.valueAsNumber);
  $('repeat').onclick=()=>concert?.active?concert.repeat():pressed($('repeat'),repeat=!repeat);
  $('master').oninput=()=>{pressed($('mute'),false);updateMaster()};
  $('mute').onclick=()=>{
    pressed($('mute'),$('mute').getAttribute('aria-pressed')!=='true');updateMaster()
  };
  $('undo').onclick=undo;$('reset').onclick=reset;
  $('duplicate').onclick=()=>add(selected().sound,true);
  $('remove').onclick=remove;
  $('loop').onclick=()=>{
    change('loop',!selected().loop,true);
    const t=selected();
    if(t.loop&&t.time+catalog.get(t.sound).duration<seconds)
      status('Spurende nach rechts ziehen, um die Aufnahme zu wiederholen.')
  };
  for(const key of ['gain','pan','to']){
    $(key).oninput=e=>change(key,e.target.valueAsNumber/100);
    $(key).onchange=$(key).onblur=commit
  }
  for(const key of ['time','duration'])$(key).onchange=e=>{
    if(Number.isFinite(e.target.valueAsNumber))change(key,e.target.valueAsNumber,true);else fields()
  };
  $('hear').onclick=()=>preview(selected().sound);
  $('listen').onclick=()=>preview(highlight.id);
  $('add').onclick=()=>add(highlight.id);
  $('shelf').onclick=$('empty').onclick=()=>drawer(true);
  $('hide').onclick=$('veil').onclick=()=>drawer(false);
  $('query').oninput=$('category').onchange=search;
  $('loops').onclick=()=>{pressed($('loops'),$('loops').getAttribute('aria-pressed')!=='true');search()};
  for(const button of $('scenes').children)button.onclick=()=>{
    if(button===$('concert')){openConcert();return}
    const next=modes.find(m=>m.id===button.dataset.mode);
    if(concert?.active){
      concert.leave();pressed($('repeat'),repeat);lastClock='';resized();choose(next)
    }else if(next!==mode)choose(next)
  };
  $('json').onclick=()=>{
    pause();$('shareTitle').textContent='Klangszene für die KI';
    code(metrics.ids.size?false:'input');$('share').showModal()
  };
  function showProgram(link=false){
    $('shareTitle').textContent=link?'Link zum Konzert':'Konzert für die Engine';
    $('codeInfo').textContent=link?'Der Link übernimmt Musik, Raum und Richtung.':'JavaScript für SpaceAudio mit dieser Akustik und Bühnenposition.';
    $('code').readOnly=true;$('code').value=link?concert.url():concert.script();
    $('save').hidden=link;$('copy').hidden=false;$('apply').hidden=true;$('copyStatus').textContent='';
    $('share').showModal();$('code').scrollTop=0
  }
  $('script').onclick=()=>showProgram();
  $('permalink').onclick=async()=>{
    try{await navigator.clipboard.writeText(concert.url());status('Link zum Konzert kopiert.')}
    catch{if(concert.active)showProgram(true)}
  };
  $('incoming').onclick=()=>code('input');$('apply').onclick=apply;
  $('wav').onclick=()=>start(true);
  $('done').onclick=()=>$('share').close();$('copy').onclick=copy;
  $('standalone').onclick=()=>code(false);$('snippet').onclick=()=>code(true);
  $('save').onclick=()=>concert?.active?save($('code').value,'hoerraum-konzert.js','text/javascript'):save($('code').value,'hoerraum-'+mode.id+(sceneJSON?'-szene':'')+'.json','application/json');
  small.addEventListener('change',()=>drawer(false),uiEvents);
  addEventListener('keydown',e=>{
    if($('share').open||e.altKey||e.defaultPrevented)return;
    if(document.body.classList.contains('browsing')){
      if(e.key==='Escape')drawer(false);return
    }
    const form=e.target.closest('input,select,textarea');
    if(form)return;
    if(!concert?.active&&e.code==='KeyZ'&&(e.ctrlKey||e.metaKey)){e.preventDefault();undo();return}
    if(e.ctrlKey||e.metaKey)return;
    if((e.code==='Space'&&!e.target.closest('button,a'))||(e.key==='Enter'&&e.target===canvas)){
      e.preventDefault();if(!e.repeat)toggle()
    }
    if(e.key==='Home'){if(concert?.active)concert.rewind();else seek(0)}
  },uiEvents);
  updateMaster()
}
function freeze(){
  stage.invalidate(true);
  if(concert?.active)concert.stop();
  if(ready){cancel();audio.transport.clear();audio.unload(rows.map(row=>row.id));sync()}
  audio?.freeze();
  cancelAnimationFrame(frame);frame=0
}
function restore(){
  suspended=false;monitor?.reset();resized()
}
function dispose(){
  if(disposed)return;
  disposed=true;wants=playRun=false;busy='';lifetime.abort();observer.disconnect();
  clearTimeout(buildTimer);cancelAnimationFrame(frame);serial++;
  concert?.leave();audio?.dispose();stage.dispose();monitor?.dispose()
}
const observer=new ResizeObserver(resized);
observer.observe(canvas);
addEventListener('resize',resized,uiEvents);
canvas.addEventListener('contextlost',e=>{e.preventDefault();suspended=true;freeze()},uiEvents);
canvas.addEventListener('contextrestored',restore,uiEvents);
document.addEventListener('visibilitychange',()=>document.hidden?freeze():restore(),uiEvents);
document.addEventListener('freeze',()=>{suspended=true;freeze()},uiEvents);
document.addEventListener('resume',restore,uiEvents);
addEventListener('pagehide',e=>{
  if(e.persisted){suspended=true;freeze()}else dispose()
},uiEvents);
addEventListener('pageshow',e=>{if(e.persisted)restore()},uiEvents);
function report(){
  const hall=concert?.active?concert.report():null;
  return {ready,disposed,mode:hall?'concert':mode.id,time:hall?.elapsed??cursor,playing:hall?.playing??playRun,
    preview:audio?.transport.preview,revision,busy:hall?.pending?'stream':busy,concert:hall,hallReady:stage.hallReady,
    frame:frames,width:canvas.width,height:canvas.height,selected:session?.selected,tracks:visuals.length,
    cost:hall?(hall.impulseBytes??0)+hall.gongBytes:metrics?.pcm,transfer:hall?undefined:metrics?.bytes,audio:audio?.report(),score:audio?.transport.current?.report(),
    waveform:audio?.waveforms.captured,level:hall?.level??lastLevel,lastWav,count:rows.length,hits:matches.length,
    status:$('status').textContent}
}
window.foley={report,get data(){return session&&currentData(false)},dispose};
wake();
async function open(){
  const r=await fetch('../sounds/catalog.json',{redirect:'error',signal:lifetime.signal});
  if(!r.ok)throw Error('Die Bibliothek konnte nicht geöffnet werden.');
  const data=await r.json();if(disposed)return;
  if(data.version!==1)throw Error('Unbekannte Katalogversion.');
  catalog=indexSounds(data.entries);rows=[...catalog.entries.values()];
  audio=new RoomAudio(data,r.url,{quiet:query.has('quiet'),refresh:()=>{paintTracks();sync()},onError:error});
  concert=concertDesk(rows,audio,query,{wake,status,drawer,pressed,icon,symbol,range,describe,decimal,bytes});
  for(const key of new Set(rows.map(s=>s.category)))$('category').append(new Option(categories[key]??key,key));
  controls();ready=true;choose(modes.find(m=>m.id===query.get('scene'))??modes[0]);
  if(query.get('scene')==='concert')openConcert()
}
open().catch(error);
