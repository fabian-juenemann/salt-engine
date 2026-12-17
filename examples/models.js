import {PreviewGrid,previewWindow} from '../engine/asset-preview.js';
import {bindSwimmer} from '../engine/swim-motion.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createStudio} from './model-stage.js';
import {indexAssets} from '../engine/asset-search.js';

const $=id=>document.getElementById(id),canvas=$('model'),room=$('room'),list=$('list'),pane=$('scroller');
const proof=$('provenance');
const featured=['marine/clownfish','ichthys/lionfish','marine/sea-turtle','props/vintage-pocket-watch','haven/lantern-01',
  'ichthys/medaka','ichthys/stripey',
  'tevy/city-bicycle','haven/ship-pinnace','props/armchair-01','marine/great-white-shark','props/seadogs-compass',
  'props/vintage-microscope','haven/coffeecart-01','marine/humpback-whale','haven/potted-plant-04','props/brass-vase-02',
  'haven/carrot-cake','tevy/acoustic-guitar','props/bronze-whale-statue','khronos/khronos-corset','props/vintage-binocular'];
const swimmers=new Set(['clownfish','great-white-shark','humpback-whale','sea-turtle','dolphin'].map(name=>'marine/'+name));
const animates=row=>!!(row&&(row.clips.length||swimmers.has(row.key)));
const params=new URLSearchParams(location.search);
const selected=params.get('id')||featured[0];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const small=matchMedia('(max-width:760px)').matches;
const format=n=>n.toLocaleString('de-DE',{maximumFractionDigits:2});
const size=n=>n>=1048576?format(n/1048576)+' MiB':format(Math.max(1,Math.round(n/1024)))+' KiB';
const setPressed=(id,value)=>$(id).setAttribute('aria-pressed',String(value));
const isOn=id=>$(id).getAttribute('aria-pressed')==='true';
let studio,controls,search,all,shown=[],index=0,current,selectedTile,latest=0,raf=0,previous=0;
let ready=false,destroyed=false,lost=false,restoring=false,copyTimer,turn=0;
let catalog,rows,monitor,swimmer,fixed,elapsed=0,observer,shelfObserver;
function request(){
  if(!raf&&ready&&!lost&&!document.hidden&&!destroyed&&!proof.open)raf=requestAnimationFrame(draw)
}
function draw(time){
  raf=0;
  if(!ready||document.hidden||lost||destroyed||proof.open)return;
  const dt=previous?Math.min(.08,(time-previous)*.001):0;
  previous=time;
  const moving=isOn('spin');
  const playing=animates(current)&&isOn('play');
  if(monitor?.enabled)monitor.begin();
  if(swimmer&&playing){
    elapsed+=dt;
    swimmer.sample(elapsed);
    studio.renderer.shadowMap.needsUpdate=true
  }
  if(moving){controls.autoRotate=true;controls.update(dt);controls.autoRotate=false}
  studio.draw(playing?dt:0,false,true);
  if(monitor?.enabled)monitor.end();
  if(moving||playing)request();else previous=0
}
function fit(){
  if(!studio||lost)return;
  const full=canvas.hasAttribute('data-salt-screen');
  studio.resize(full?innerWidth:room.clientWidth,full?innerHeight:room.clientHeight,fixed);
  if(!ready)return;
  controls.minDistance=studio.distance/5.6;controls.maxDistance=studio.distance/.48;
  controls.target.set(0,0,0);controls.update();controls.saveState();request()
}
function transport(){
  setPressed('spin',false);setPressed('play',!reduce);
  $('light').value='0';turn=0;
  $('play').hidden=!animates(current);
  elapsed=0;
  if(swimmer){swimmer.sample(0);studio.renderer.shadowMap.needsUpdate=true}
  if(studio&&ready){studio.reset();fit()}
}
function activate(){
  const wanted=$('list').querySelector('[data-index="'+index+'"]');
  if(wanted!==selectedTile){
    selectedTile?.setAttribute('aria-pressed','false');
    selectedTile=wanted;
    selectedTile?.setAttribute('aria-pressed','true')
  }
}
const terms={
  'CC0-1.0':['CC0 1.0','https://creativecommons.org/publicdomain/zero/1.0/'],
  'CC-BY-4.0':['CC BY 4.0','https://creativecommons.org/licenses/by/4.0/']
};
const secure=url=>typeof url==='string'&&/^https:\/\/[^\s]+$/.test(url);
function link(id,url,label){
  const a=$(id);
  if(label)a.textContent=label+' ↗';
  if(secure(url))a.href=url;
  else a.removeAttribute('href');
  return a
}
function evidence(row){
  // A downloadable UTF-8 notice accompanies each GLB, including the
  // separate database credit for archival models. Never insert markup.
  const [name,license]=terms[row.license]??[row.license];
  const licenseUrl=row.licenseUrl||license,work=row.sourceTitle||row.title;
  const changes=row.changes||'Für die WebGL-Bibliothek aufbereitet und für die Übersicht gerendert.';
  const lines=[row.key,row.title,row.scientificName,work===row.title?'':work,row.author,row.source,
    row.license,licenseUrl,changes,row.archive];
  $('work').textContent=row.title;
  $('species').hidden=!row.scientificName;
  $('species').textContent=row.scientificName||'';
  $('maker').textContent=row.author;
  link('original',row.source,work);
  link('work-license',licenseUrl,name);
  $('changes').textContent=changes;
  link('archive',row.archive).hidden=!secure(row.archive);
  $('dataset').hidden=!row.collection;
  const source='Objaverse 1.0 · Matt Deitke et al. · Allen Institute for AI';
  link('collection',row.collection,source);
  link('data-license',row.collectionLicenseUrl,'Datenbank unter ODC-By 1.0');
  if(row.collection)lines.push(source,row.collection,'ODC-By 1.0',row.collectionLicenseUrl);
  const model=$('model-download'),note=$('note-download');
  model.href=$('file').href;model.download=$('file').download;
  note.href='data:text/plain;charset=utf-8,'+encodeURIComponent(lines.filter(Boolean).join('\n')+'\n');
  note.download=model.download.replace(/\.glb$/,'.txt')
}
function info(row){
  const [license,url]=terms[row.license]??[row.license];
  $('title').textContent=row.title;
  $('category').textContent=row.category+'  /  '+(row.grade==='A'?'Detailauswahl':row.grade==='B'?'Umgebung':'Realistisch');
  link('origin',row.source,row.author).title=row.sourceTitle||row.author;
  link('terms',row.licenseUrl||url,license);
  $('stats').textContent=format(row.triangles)+' Dreiecke · '+size(row.bytes);
  $('file').href=new URL(row.file,catalog.base).href;
  $('file').download=row.key.split('/').pop()+'.glb';
  $('file').title='GLB herunterladen · '+license;
  $('evidence').disabled=false;
  if(proof.open)evidence(row);
  $('copy').title=row.key+' kopieren';
  $('copy').lastElementChild.textContent='ID kopieren';
  document.title=row.title+' · Schaukasten';
  const qs=new URLSearchParams();
  qs.set('id',row.key);
  for(const key of ['group','style','find','sort'])if($(key).value)qs.set(key,$(key).value);
  history.replaceState(null,'','?'+qs.toString().replace('%2F','/'))
}
async function choose(i,reveal=false){
  if(!shown.length||destroyed)return;
  const label=++latest;
  index=(i+shown.length)%shown.length;
  const row=shown[index];
  if(reveal)jump(index);
  activate();
  if(reveal&&selectedTile)selectedTile.scrollIntoView({block:'nearest'});
  if(row===current&&ready){info(row);return}
  swimmer?.dispose();swimmer=null;
  current=row;ready=false;previous=0;
  info(row);
  $('status').textContent='Modell wird geladen …';
  $('stage').setAttribute('aria-busy','true');
  $('still').hidden=true;canvas.hidden=false;
  try{
    if(!studio||lost)throw Error('WebGL');
    if(!await studio.show(row)||destroyed||label!==latest)return;
    if(swimmers.has(row.key)){
      swimmer=bindSwimmer(studio.model,{species:row.key.slice(7),lean:small});
      studio.floor.position.y=row.key==='marine/sea-turtle'?-.97:Math.min(-.62,studio.floor.position.y)
    }
    $('status').textContent='';
    ready=true;transport()
  }catch(e){
    if(destroyed||label!==latest)return;
    canvas.hidden=true;$('still').src=new URL(row.preview,catalog.base).href;$('still').hidden=false;
    $('status').textContent='Vorschaubild · 3D derzeit nicht verfügbar';
    if(studio&&!lost)console.warn(row.key,e.message)
  }finally{
    if(label===latest){
      $('stage').setAttribute('aria-busy','false');
      document.querySelector('.toolbar').hidden=!ready
    }
  }
}
// Keep only the viewport and one row either side, plus at most one
// keyboard-focused tile. Jumping to the last item must not fetch the rest.
const grid=new PreviewGrid(list,{make(row,i){
  const b=document.createElement('button'),pic=new Image(320,256),title=document.createElement('span');
  b.className='tile';b.dataset.index=String(i);b.title=row.title+' · '+row.key;
  b.setAttribute('aria-pressed',String(i===index));if(i===index)selectedTile=b;
  pic.alt='';pic.decoding='async';pic.loading='lazy';pic.fetchPriority='low';
  pic.src=new URL(row.preview,catalog.base).href;
  title.textContent=row.title;
  b.append(pic,title);return b
}});
let cols=0,pitch=0,cell=0,gap=0;
function layout(reveal=false){
  if(!list.clientWidth||!pane.clientHeight)return;
  const css=getComputedStyle(list);
  cols=css.gridTemplateColumns.split(' ').length;
  gap=parseFloat(css.columnGap);
  cell=(list.clientWidth-(cols-1)*gap)/cols;
  pitch=Math.ceil(cell*.8)+27+parseFloat(css.rowGap);
  list.style.height=Math.ceil(shown.length/cols)*pitch+'px';
  if(reveal===true)jump(index);else paintTiles()
}
function jump(i){
  if(!pitch)return;
  if(shown.length)pane.scrollTop=previewWindow(shown.length,cols,pitch,pane.clientHeight,pane.scrollTop,{reveal:i}).scrollTop;
  paintTiles()
}
function paintTiles(){
  if(!pitch||!pane.clientHeight)return;
  grid.render(shown,{columns:cols,pitch,height:pane.clientHeight,scrollTop:pane.scrollTop,cell,gap});
  if(selectedTile&&!selectedTile.isConnected)selectedTile=null
}
function filter(first=false){
  const group=$('group').value,grade=$('style').value,sort=$('sort').value;
  const query=$('find').value.trim(),key=first?selected:current?.key;
  let found=all.filter(r=>(!group||r.category===group)&&(!grade||grade===r.grade)&&(sort!=='clips'||animates(r)));
  if(sort==='scans')found=found.filter(r=>r.key.startsWith('ichthys/'));
  if(query){
    search??=indexAssets({models:all});
    const hits=search.search(query,{limit:all.length,kind:'model',category:group||undefined,style:'realistic'});
    const byKey=new Map(hits.map((h,i)=>[h.key,i]));
    const term=query.toLocaleLowerCase('de');
    found=found.filter(r=>byKey.has(r.key)||r.title.toLocaleLowerCase('de').includes(term)||r.key.includes(term))
      .sort((a,b)=>(byKey.get(a.key)??Infinity)-(byKey.get(b.key)??Infinity))
  }
  if(sort==='title')found.sort((a,b)=>a.title.localeCompare(b.title,'de'));
  if(sort==='bytes'||sort==='triangles')found.sort((a,b)=>a[sort]-b[sort]);
  shown=found;grid.clear();selectedTile=null;pane.scrollTop=0;
  const pos=shown.findIndex(r=>r.key===key);
  index=pos<0?0:pos;
  $('count').textContent=found.length===all.length?format(all.length):format(found.length)+' / '+format(all.length);
  $('empty').hidden=!!shown.length;
  $('prev').disabled=$('next').disabled=shown.length<2;
  layout(true);
  if(shown.length)choose(index,false)
}
function destroy(){
  if(destroyed)return;destroyed=true;
  cancelAnimationFrame(raf);observer?.disconnect();shelfObserver?.disconnect();grid.clear();monitor?.dispose();swimmer?.dispose();controls?.dispose();studio?.dispose()
}
async function main(){
  const url=new URL('../assets/catalog.json',location.href);
  try{
    if(!canvas.getContext('webgl2',{alpha:true,antialias:true,powerPreference:'low-power'}))throw Error('WebGL unavailable');
    studio=createStudio(canvas,{mobile:small});
    controls=new OrbitControls(studio.camera,canvas);
    controls.enablePan=false;controls.enableDamping=false;controls.autoRotateSpeed=2.6;
    controls.minPolarAngle=.14;controls.maxPolarAngle=Math.PI-.14;
    controls.addEventListener('change',request);
    controls.addEventListener('start',()=>{setPressed('spin',false);request()});
    fit()
  }catch{studio?.dispose();studio=null}
  if(studio){
    catalog=await studio.open(url);rows=catalog.entries;
    observer=new ResizeObserver(fit);observer.observe(room);observer.observe(canvas);
    monitor=globalThis.__engineMeter?.custom({
      renderer:studio.renderer,canvas,pools:[catalog.pool],cap:0,measureMemory:()=>studio.stats.memory,
      setResolution(mode){fixed=mode==='fhd'?globalThis.__engineMeter.fit:null;fit()}
    });
  }else{
    const reply=await fetch(url);if(!reply.ok)throw Error('Katalog nicht erreichbar');
    rows=new Map((await reply.json()).entries.map(e=>[e.key,e]));
    catalog={base:new URL('.',url)}
  }
  if(!rows.size)throw Error('Katalog leer');
  all=[...new Set([...featured.map(k=>rows.get(k)).filter(Boolean),...rows.values()])].filter(r=>r.style==='realistic');
  if(!all.some(animates))$('sort').querySelector('[value=clips]').remove();
  if(!all.some(r=>r.key.startsWith('ichthys/')))$('sort').querySelector('[value=scans]').remove();
  for(const c of [...new Set(all.map(r=>r.category))].sort((a,b)=>a.localeCompare(b,'de')))$('group').add(new Option(c,c));
  $('style').hidden=!all.some(e=>e.grade);
  for(const key of ['group','style','find','sort']){
    if(params.get(key)&&(!$(key).options||[...$(key).options].some(o=>o.value===params.get(key))))$(key).value=params.get(key);
    $(key).addEventListener(key==='find'?'input':'change',()=>filter())
  }
  pane.addEventListener('scroll',paintTiles,{passive:true});
  shelfObserver=new ResizeObserver(()=>layout());shelfObserver.observe(pane);
  list.onclick=e=>{const b=e.target.closest('button');if(b)choose(+b.dataset.index)};
  $('clear').onclick=()=>{for(const k of ['group','style','find','sort'])$(k).value='';filter();$('find').focus()};
  $('next').onclick=()=>choose(index+1,true);
  $('prev').onclick=()=>choose(index-1,true);
  $('evidence').onclick=()=>{evidence(current);proof.showModal();proof.scrollTop=0};
  proof.onclose=()=>{previous=0;request()};
  $('focus').onclick=()=>setPressed('focus',document.body.classList.toggle('large'));
  for(const id of ['spin','play'])$(id).onclick=()=>{setPressed(id,!isOn(id));request()};
  $('reset').onclick=transport;
  $('light').oninput=e=>{const angle=e.target.valueAsNumber*Math.PI/180;studio?.light(angle-turn);turn=angle;request()};
  $('copy').onclick=async()=>{
    const k=current.key,span=$('copy').lastElementChild;
    try{await navigator.clipboard.writeText(k);span.textContent='Kopiert'}
    catch{window.prompt('Modell-ID kopieren',k)}
    clearTimeout(copyTimer);copyTimer=setTimeout(()=>{span.textContent='ID kopieren'},1700)
  };
  window.addEventListener('keydown',e=>{
    if(proof.open)return;
    if(e.key==='Escape'&&isOn('focus'))$('focus').click();
    if(e.altKey||e.ctrlKey||e.metaKey||e.target.matches('input,select'))return;
    if(e.key==='Home'||e.key==='End'){
      if(e.target!==canvas){e.preventDefault();choose(e.key==='Home'?0:shown.length-1,true);return}
    }
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      e.preventDefault();choose(index+(e.key==='ArrowRight'?1:-1),true)
    }else if(e.key==='Home'&&e.target===canvas){e.preventDefault();transport()}
    else if(e.key===' '&&e.target===canvas){e.preventDefault();$('spin').click()}
    else if(e.key==='/'){e.preventDefault();$('find').focus()}
  });
  document.addEventListener('visibilitychange',()=>{
    previous=0;
    if(document.hidden){cancelAnimationFrame(raf);raf=0}else request()
  });
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();lost=true;ready=false;$('status').textContent='Grafik wird wiederhergestellt …'
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    if(restoring||destroyed)return;
    restoring=true;location.reload()
  });
  window.addEventListener('pagehide',e=>{if(!e.persisted)destroy()});
  window.addEventListener('pageshow',()=>{previous=0;request()});
  window.shelf={get current(){return current?.key},get stats(){return studio?.stats},
    get ready(){return ready},get motion(){return swimmer?.report()},get count(){return shown.length},get total(){return all.length},
    async select(key){const i=shown.findIndex(r=>r.key===key);if(i<0)throw RangeError('Unbekanntes Modell');await choose(i)}};
  filter(true)
}
main().catch(e=>{$('status').textContent='Modelle konnten nicht geladen werden. '+e.message;console.error(e)});
