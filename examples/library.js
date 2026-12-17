import {Mesh} from 'three';
import {cyclorama,finish} from './library-studio.js';
import {materialForms,MaterialLight} from '../engine/material-preview.js';
import {swatches} from './library-shelf.js';
import {contact} from './library-contact.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {Lighting} from '../engine/lighting.js';
import {Stage} from '../engine/runtime.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {clamp,MiB} from '../engine/math.js';

const $=id=>document.getElementById(id);
const $$=selector=>Array.from(document.querySelectorAll(selector));
const pressed=(button,value)=>button.setAttribute('aria-pressed',String(value));
const number=(n,d=1)=>n.toFixed(d).replace('.',',');
const mib=bytes=>number(bytes/MiB)+' MiB';
const tilt=.184,yaw=-.20;
const initial={x:-.71,y:.58};

function fit(stage,name){
  const {width:w,height:h,camera}=stage;
  const narrow=h<=330&&w<=650,short=h<=405&&w<=515;
  const fraction=Math.min(w/h*(narrow?.43:.85),narrow?.545:short?.55:h<=300?.55:w<=650?.63:w/h<1.32?.675:.722);
  const target=narrow?.84:short?1.26:h<=300?1.08:w<=650?1.15:name==='knot'?1.015:1.045;
  const f=1/(fraction*Math.tan(camera.fov*Math.PI/360));
  const distance=name==='plate'?f+.38:name==='knot'?f+.10:Math.sqrt(f*f+1);
  const offset=narrow?.10:h<=560&&w>515?.06:0;
  if(offset)camera.setViewOffset(w,h,-offset*w,0,w,h);else camera.clearViewOffset();
  camera.position.set(0,target+distance*Math.sin(tilt),distance*Math.cos(tilt));
  camera.lookAt(0,target,0)
}

function studio(stage,library,low,listen,painted){
  const light=stage.own(new Lighting({haze:0,energy:[6.5,5.86,5.05]}));
  const u=light.uniforms;
  u.saltZenith.value.setRGB(.24,.305,.399);u.saltGround.value.setRGB(.097,.074,.051);
  u.saltHorizon.value.setRGB(.25,.221,.209);
  const {forms,proxy,place}=stage.own(materialForms({lean:low})),formId={value:2};
  const channel={value:0},comparison={value:.5};
  const slot=library.slot(light,{renderer:stage.renderer,settleMs:90,wet:false,...finish(proxy,comparison,channel)});
  const sound=contact($('sound'),listen);stage.own(sound);
  cyclorama(stage,light,proxy,formId,yaw,low);
  const lamp=new MaterialLight(u.saltSun.value,initial),{aim}=lamp;
  const offset={x:0,y:0};
  const canvas=stage.canvas,reduce=matchMedia('(prefers-reduced-motion: reduce)');
  let sample,auto=false,angle=0,grab=null,opening=false,elapsed=0,shape='knot';
  const request=()=>{if(!stage.running)stage.start(update)};
  function configure(){
    if(!slot.material)return;
    const uniforms=slot.material.uniforms;
    const tile=10/Number($('zoom').value);
    uniforms.saltTile.value.setScalar(tile);
    uniforms.saltOffset.value.set(.5-.5*tile+offset.x,.5-.5*tile+offset.y);
    uniforms.saltNormalScale.value=Number($('relief').value)*.01;
    uniforms.ormBlend.value=+($('arm').getAttribute('aria-checked')==='true');
    request()
  }
  function update(dt){
    if(opening){
      elapsed+=dt;
      const t=reduce.matches?1:clamp(elapsed/2.1);
      const k=t*t*(3-2*t);
      aim.x=.99+(initial.x-.99)*k;
      aim.y=.09+.49*k-.125*Math.sin(Math.PI*k);
      if(t>=1){opening=false;Object.assign(aim,initial)}
    }else if(auto){
      angle+=dt*.80;
      aim.x=Math.sin(angle)*.997;aim.y=.45+.36*Math.sin(angle*2.0+.37)
    }
    const moving=lamp.step(dt,opening||reduce.matches);
    if(!opening&&!auto&&!moving)stage.stop()
  }
  function form(name){
    if(!Object.hasOwn(forms,name))return;
    shape=name;formId.value=name==='sphere'?0:name==='plate'?1:2;
    if(sample)place(sample,name,{tilt,yaw});
    for(const button of $$('[data-form]'))pressed(button,button.dataset.form===name);
    fit(stage,shape);request()
  }
  function show(){
    if(!sample){
      sample=new Mesh(forms[shape],slot.material);stage.scene.add(sample);
      form(shape);opening=!reduce.matches
    }
    sound.sample(slot.active.entry);
    configure()
  }
  function play(flag){
    opening=false;auto=flag;pressed($('play'),flag);
    if(auto){angle=Math.asin(clamp(aim.x,-1,1));stage.stats.reset()}
    request()
  }
  function slider(id,value){
    const range=$(id);range.value=value;
    range.style.setProperty('--value',100*(range.value-range.min)/(range.max-range.min)+'%');
    const text=id==='zoom'?number(range.value/10)+'×':range.value+' %';
    $(id==='zoom'?'scale':'depth').value=text;
    range.setAttribute('aria-valuetext',text)
  }
  function reset(){
    play(false);Object.assign(aim,initial);offset.x=offset.y=0;
    slider('zoom',10);slider('relief',100);$('arm').setAttribute('aria-checked','true');
    $('channel').value='0';inspect();setSplit(.5);
    form('knot');configure()
  }
  function pointer(e){
    const box=canvas.getBoundingClientRect();
    opening=false;aim.x=clamp(2*(e.clientX-box.left)/box.width-1,-1,1);
    aim.y=clamp(1-(e.clientY-box.top)/box.height);
    request()
  }
  function down(e){
    if(!e.isPrimary||e.button!==0)return;
    play(false);canvas.setPointerCapture(e.pointerId);
    sound.tap(clamp(e.offsetX/stage.width));
    grab={lastX:e.clientX,lastY:e.clientY,x:e.clientX,y:e.clientY,u:offset.x,v:offset.y,id:e.pointerId,moved:false}
  }
  function move(e){
    if(!e.isPrimary)return;
    if(!grab){if(!auto&&e.pointerType!=='touch')pointer(e);return}
    const dx=e.clientX-grab.x,dy=e.clientY-grab.y;
    if(!grab.moved&&Math.hypot(dx,dy)<4)return;
    grab.moved=true;
    sound.tap(clamp(e.offsetX/stage.width),Math.hypot(e.clientX-grab.lastX,e.clientY-grab.lastY));
    grab.lastX=e.clientX;grab.lastY=e.clientY;
    const scale=10/($('zoom').value*Math.min(stage.width,stage.height)*.72);
    offset.x=(grab.u-dx*scale)%1;offset.y=(grab.v+dy*scale)%1;
    configure()
  }
  function end(e){
    if(grab?.id!==e.pointerId)return;
    if(e.type==='pointerup'&&!grab.moved)pointer(e);
    grab=null
  }
  function keyboard(e){
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    const direction={ArrowUp:[0,1],ArrowDown:[0,-1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];
    if(direction){
      const [x,y]=direction;
      if(e.shiftKey){offset.x-=x*.04;offset.y-=y*.04;configure()}
      else{
        play(false);aim.x=clamp(aim.x+x*.12,-1,1);aim.y=clamp(aim.y+y*.1)
      }
    }else if(e.key==='Home')reset();
    else if(e.key===' '){if(!e.repeat)play(!auto)}
    else return;
    e.preventDefault()
  }
  const split=$('split');
  const defaultGesture=$('gesture').textContent,defaultDrag=$('drag').textContent;
  function setSplit(fraction){
    comparison.value=clamp(fraction);
    const value=Math.round(comparison.value*100);
    split.style.left='clamp(17px, '+value+'%, 100% - 17px)';
    split.setAttribute('aria-valuenow',String(value));
    split.setAttribute('aria-valuetext',value+' % Material');
    request()
  }
  function inspect(){
    channel.value=Number($('channel').value);
    $('channel').options[0].textContent=channel.value?'Material':'Karten';
    const label=$('channel').selectedOptions[0].textContent;
    $('gesture').textContent=channel.value?'Material links · '+label+' rechts':defaultGesture;
    $('drag').textContent=channel.value?'Trennlinie ziehen':defaultDrag;
    split.hidden=channel.value===0;request()
  }
  function scrub(e){
    if(!split.hasPointerCapture(e.pointerId))return;
    const box=canvas.getBoundingClientRect();
    setSplit((e.clientX-box.left)/box.width)
  }
  listen($('channel'),'change',inspect);
  listen(split,'pointerdown',e=>{if(e.isPrimary&&e.button===0){split.setPointerCapture(e.pointerId);scrub(e)}});
  listen(split,'pointermove',scrub);
  listen(split,'keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    const f=comparison.value;
    const target={ArrowLeft:f-.05,ArrowDown:f-.05,ArrowRight:f+.05,ArrowUp:f+.05,Home:0,End:1}[e.key];
    if(target===undefined)return;
    setSplit(target);e.preventDefault()
  });
  listen(reduce,'change',()=>{if(reduce.matches&&opening)request()});
  for(const button of $$('[data-form]'))listen(button,'click',()=>{form(button.dataset.form);sound.tap()});
  listen($('play'),'click',()=>play(!auto));
  listen($('reset'),'click',reset);
  for(const id of ['relief','zoom']){
    slider(id,$(id).value);
    listen($(id),'input',()=>{slider(id,$(id).value);configure()})
  }
  listen($('arm'),'click',()=>{
    $('arm').setAttribute('aria-checked',String($('arm').getAttribute('aria-checked')!=='true'));configure()
  });
  listen(canvas,'pointerdown',down);listen(canvas,'pointermove',move);
  for(const event of ['pointerup','pointercancel','lostpointercapture'])listen(canvas,event,end);
  listen(canvas,'keydown',keyboard);
  listen(canvas,'wheel',e=>{
    if(e.ctrlKey||!e.deltaY)return;
    e.preventDefault();slider('zoom',Number($('zoom').value)-Math.sign(e.deltaY));configure()
  });
  stage.onResize=()=>{fit(stage,shape);request()};
  stage.onVisibility=visible=>{if(visible)request()};
  stage.onContext=lost=>{
    $('status').hidden=!lost;
    if(lost)$('status').textContent='Grafik wird wiederhergestellt …';
    else request()
  };
  stage.afterDraw=painted;
  return {slot,light,show,form,play,get moving(){return auto||opening},get shape(){return shape},get channel(){return channel.value},get comparison(){return comparison.value},get aim(){return aim},get offset(){return offset}}
}

const methods={
  'surface-photogrammetry':'Fotogrammetrie',
  'surface-photometric-stereo':'Fotometrisches Stereo',
  'surface-fully-procedural':'Prozedural',
  'surface-approximated':'Näherung',
  'surface-procedural-bitmap-elements':'Prozedural mit Bildelementen'
};
const dimensions=meters=>meters.slice(0,2).map(m=>Number(m.toFixed(3)).toLocaleString('de-DE')).join(' × ')+' m';
function credit(entry,app){
  $('name').textContent=entry.title;$('name').title=entry.title;
  $('info-title').textContent=entry.title;
  const scale=entry.meters?dimensions(entry.meters):'';
  const hint=entry.meterSource==='placement-hint';
  $('category').textContent=entry.category.toLocaleUpperCase('de-DE');
  if(scale){
    const tile=document.createElement('span');
    tile.textContent=' · '+(hint?'Richtwert ':'Kachel ')+scale;
    $('category').append(tile)
  }
  $('authors').textContent=[...new Set([...entry.authors,entry.provider])].join(' · ');
  if(/^https:\/\/(?:polyhaven\.com\/a\/|ambientcg\.com\/)/i.test(entry.source))$('source').href=entry.source;
  else $('source').removeAttribute('href');
  $('license').textContent=entry.license.replace('-',' ');
  $('technique').textContent=methods[entry.technique]||'';
  $('method').hidden=!methods[entry.technique];
  $('measure').textContent=scale||'Keine Angabe';
  $('measure-type').textContent=hint?'Richtwert je Kachel':'Größe je Kachel';
  $('measure-note').textContent=hint?'Geschätzte Größe für die Platzierung. Eine Messung liegt nicht vor.':
    entry.meterSource?'Größenangabe von '+entry.meterSource+'.':'Größenangabe aus dem Materialkatalog.';
  const link=new URL(location.href);link.searchParams.set('id',entry.id);
  $('direct').href=link.href;$('direct').textContent=entry.id;
  const maps=app?.slot.active?.maps;
  for(const key of ['color','normal','arm']){
    const e=$(key+'-pixels');
    e.parentElement.hidden=!maps&&key!=='color';
    const {width,height}=maps?.[key].image||entry.maps[key];
    e.textContent=width+' × '+height+' px'
  }
  $('open-info').disabled=false;
  document.querySelector('.credit').hidden=false
}
function info(listen){
  const button=$('open-info'),panel=$('info');
  const display=show=>{panel.hidden=!show;button.setAttribute('aria-expanded',String(show))};
  listen(button,'click',()=>display(panel.hidden));
  listen($('close-info'),'click',()=>{display(false);button.focus()});
  listen(document,'pointerdown',e=>{if(!panel.hidden&&!panel.contains(e.target)&&!button.contains(e.target))display(false)});
  listen(document,'keydown',e=>{if(e.key==='Escape'&&!panel.hidden){display(false);button.focus()}})
}
function memory(stage,library,listen){
  const button=$('budget'),details=$('details');
  const update=()=>{
    const r=library.report();
    const active=number(r.used/MiB)+' / '+r.limit/MiB+' MiB';
    $('usage').textContent=active;
    button.setAttribute('aria-label','Texturspeicher und Leistung, '+active);
    for(const [id,bytes] of [['pinned',r.pinned],['idle',r.idleBytes],['reserved',r.reserved]])
      $(id).style.width=100*bytes/r.limit+'%';
    if(details.hidden)return;
    $('used').textContent=mib(r.pinned);$('cache').textContent=mib(r.idleBytes);
    $('claim').textContent=mib(r.reserved);$('limit').textContent=mib(r.limit);
    $('trim').disabled=!r.idle;
    const m=stage.report(),timing=x=>x?number(x.p50,2):'…';
    $('buffer').textContent=m.width+' × '+m.height;
    $('draws').textContent=m.draws;
    $('fps').textContent=stage.running&&m.fps?number(m.fps)+' FPS':'Ruhe';
    $('times').textContent=timing(m.gpu)+' / '+timing(m.cpu)+' ms'
  };
  const display=show=>{details.hidden=!show;button.setAttribute('aria-expanded',String(show));update()};
  listen(button,'click',()=>display(details.hidden));
  listen($('trim'),'click',()=>{library.pool.trim(0);update()});
  listen(document,'pointerdown',e=>{if(!details.hidden&&!details.contains(e.target)&&!button.contains(e.target))display(false)});
  listen(document,'keydown',e=>{if(e.key==='Escape'&&!details.hidden){display(false);button.focus()}});
  return update
}

export let libraryLab;
async function setup(){
  const controller=new AbortController(),{signal}=controller;
  const listen=(target,type,fn)=>target.addEventListener(type,fn,{signal});
  const canvas=$('view'),params=new URLSearchParams(location.search);
  // Select native edge smoothing before the first context request. Dense
  // displays, touch and low-memory profiles keep the cheaper single sample.
  const smooth=!params.has('low')&&devicePixelRatio<=1.5&&!navigator.maxTouchPoints&&
    (navigator.deviceMemory??4)>2&&(navigator.hardwareConcurrency||4)>3;
  let context;
  if(smooth)try{context=canvas.getContext('webgl2',{alpha:false,antialias:true,stencil:false})||undefined}catch{}
  const caps=features(canvas,{context});
  const low=chooseProfile(caps).name==='low'||params.has('low');
  const scale=clamp(caps.pixelRatio,1,low?1.5:2);
  let stage=null;
  if(caps.webgl2)try{
    stage=new Stage({canvas,measure:true,scale,maxScale:scale,antialias:!!context,
      maxPixels:(low?921600:2304000)/(scale*scale),adaptive:low,minFps:36})
  }catch{ /* The local color browser also works without a renderer. */ }
  let library,shelf,app,active,queued,loadingImage,ticket=0,paintedId,drawnAt,last=0;
  let updateMemory=()=>{};
  const dispose=()=>{
    if(signal.aborted)return;
    controller.abort();ticket++;
    if(loadingImage)loadingImage.removeAttribute('src');
    $('flat').replaceChildren();shelf?.dispose();library?.dispose();stage?.dispose()
  };
  listen(window,'pagehide',event=>{if(!event.persisted)dispose()});
  try{
    library=await MaterialLibrary.open('../materials/catalog.json',{
      signal,bytes:(low?8:32)*MiB,idleBytes:(low?0:16)*MiB,parallel:low?2:3,anisotropy:low?1:2
    });
    if(!library.entries.size)throw Error('Empty catalog');
    if(signal.aborted){library.dispose();return}
    const sizeButtons=$$('[data-size]');
    let size=low?512:1024,lastChoice=-Infinity;
    const request=params.get('id');
    const initialId=library.entries.has(request)?request:
      ['acg_metal058c','rusty_metal_04'].find(id=>library.entries.has(id))||library.entries.keys().next().value;
    shelf=swatches(library,select,listen,initialId);info(listen);
    function painted(){
      if(queued&&!app?.slot.active)return;
      if(active&&paintedId!==ticket&&!queued){
        paintedId=ticket;drawnAt=performance.now();
        canvas.dataset.ready='true';$('studio').setAttribute('aria-busy','false');
        $('status').hidden=true;updateMemory()
      }else if(!stage?.running||(!$('details').hidden&&stage.time-last>.4)){
        last=stage?.time||0;updateMemory()
      }
    }
    if(stage){
      if(caps.touch)$('gesture').textContent='Tippen für Licht · Ziehen fürs Muster';
      app=studio(stage,library,low,listen,painted);
      updateMemory=memory(stage,library,listen);
      for(const id of ['budget','controls','shape','transport','inspect'])$(id).hidden=false;
      if(low){
        $('low-note').hidden=false;
        $('resolution').querySelector('.segment').setAttribute('aria-describedby','low-note')
      }
      for(const button of sizeButtons){
        const n=Number(button.dataset.size);
        if(n>512&&low){button.disabled=true;button.title='Für 1K sind 32 MiB Wechselbudget nötig.'}
        listen(button,'click',()=>select(queued?.id||active?.id||initialId,n))
      }
    }else{
      document.body.classList.add('flat');canvas.hidden=true;
      $('flat').hidden=false;$('gesture').textContent='Farbkarte · 3D benötigt WebGL 2'
    }
    $('full').hidden=!document.fullscreenEnabled;
    listen($('full'),'click',async()=>{
      try{
        if(document.fullscreenElement)await document.exitFullscreen();
        else await (stage?$('studio'):document.documentElement).requestFullscreen()
      }catch{$('announce').textContent='Vollbild ist hier nicht verfügbar.'}
    });
    listen($('leave'),'click',()=>document.exitFullscreen());
    listen(document,'fullscreenchange',()=>{
      pressed($('full'),!!document.fullscreenElement);
      $('leave').hidden=!document.fullscreenElement
    });
    function reflect(){
      shelf.reflect(active?.id,queued?.id);
      for(const button of sizeButtons)pressed(button,Number(button.dataset.size)===size);
      updateMemory()
    }
    async function select(id,requested=queued?.size??size,delay){
      const entry=library.entries.get(id);
      if(!entry||signal.aborted)return false;
      const serial=++ticket;
      queued={id,size:requested};
      $('studio').setAttribute('aria-busy','true');
      $('status').textContent=entry.title+' wird geladen …';$('status').hidden=!!active;
      const timer=setTimeout(()=>{if(ticket===serial&&queued)$('status').hidden=false},320);
      try{
        if(stage){
          // A deliberate click starts immediately. Keep the slot's short
          // settling window for repeated choices in a burst.
          const now=performance.now();
          if(delay===undefined&&now-lastChoice>=250)delay=0;
          lastChoice=now;
          const ready=app.slot.select(id,requested,delay);reflect();
          const value=await ready;
          if(!value||ticket!==serial)return false;
          app.show()
        }else{
          if(loadingImage)loadingImage.removeAttribute('src');
          const image=loadingImage=new Image();
          image.alt=entry.title+' · Farbkarte';image.src=library.url(entry.maps.color.file);
          reflect();await image.decode();
          if(ticket!==serial)return false;
          $('flat').replaceChildren(image);loadingImage=null
        }
        active=entry;size=requested;queued=null;
        credit(entry,app);reflect();
        $('announce').textContent=entry.title+(stage?', '+requested+' Pixel':'');
        if(!stage)painted();
        return true
      }catch(error){
        if(ticket!==serial)return false;
        queued=null;reflect();paintedId=serial;
        $('studio').setAttribute('aria-busy','false');$('status').hidden=false;
        $('status').textContent=error instanceof RangeError?'Speicherbudget erreicht. Kleinere Auflösung wählen.':
          entry.title+' fehlt. Bitte erneut wählen.';
        return false
      }finally{clearTimeout(timer)}
    }
    libraryLab={library,stage,app,select,dispose,low,
      get active(){return active?.id},get pending(){return queued?.id},get size(){return size},get drawnAt(){return drawnAt}
    };
    await select(initialId)
  }catch(error){
    dispose();
    $('status').hidden=false;$('status').textContent='Die lokale Materialbibliothek ist nicht verfügbar.'
  }
}
setup();
