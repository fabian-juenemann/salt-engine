import {RecipeHistory} from '../engine/recipe-preview.js';
import {composeSurface} from '../engine/surface-recipe.js';
import {radio,needleX} from './craft-radio.js';
import {createWorkshop,editPart,inspectPart,partRecipe,readRecipe,printRecipe,finishes,maxText} from './craft-object.js';
import {createView} from './craft-view.js';
import {radioSound} from './craft-sound.js';

const by=id=>document.getElementById(id);
const canvas=by('view'),editor=by('editor'),code=by('code'),scope=by('scope');
const buttons=[...document.querySelectorAll('[data-view]')],swatches=[];
const pressed=(button,flag)=>button.setAttribute('aria-pressed',String(flag));
const number=n=>n.toLocaleString('de-DE');
const ref=row=>row&&{path:row.path,indices:row.indices,name:row.name};
const same=(a,b)=>a?.path===b?.path&&a.indices.join('.')===b.indices.join('.');
const workshop=createWorkshop(),sound=radioSound(),edits=new RecipeHistory();
let view,model,selected,draft='',dirty=false,busy=false,closed=false,pan=false;
let pinTimer,stateTimer;
function notify(text,timeout=0){
  clearTimeout(stateTimer);
  const el=by('state');
  el.textContent=text;el.hidden=!text;
  if(timeout)stateTimer=setTimeout(()=>notify(''),timeout)
}
function hint(text,bad=false){
  const el=by('hint');
  el.classList.toggle('bad',bad);el.textContent=text;
  code.setAttribute('aria-invalid',String(bad))
}
function lock(){
  const blocked=!model||busy||dirty;
  for(const b of [by('part'),by('color'),by('decal'),by('reset'),scope,...swatches])b.disabled=blocked;
  for(const b of [by('save'),by('export'),by('load')])b.disabled=blocked;
  by('undo').disabled=blocked||!edits.undo;
  by('redo').disabled=blocked||!edits.redo;
  by('apply').disabled=by('cancel').disabled=!dirty||busy;
  code.readOnly=busy;by('json').disabled=busy||!model;
  by('close').disabled=busy||dirty
}
function instructions(){
  if(dirty)hint('Übernehmen mit Strg + Eingabe. Verwerfen stellt den letzten Stand wieder her.');
  else hint(scope.value==='all'?'Eigenes JSON einfügen oder dieses Modell bearbeiten. Die Vorschau läuft lokal.':'Änderungen gelten nur für dieses Bauteil.')
}
function refreshDraft(){
  if(editor.hidden||!model)return;
  const {color,mat,surface}=inspectPart(model.recipe,selected),one=scope.value!=='all';
  const fallback={kind:'solid',color,roughness:mat.roughness??.65,metalness:mat.metalness??0};
  by('where').textContent=one?by('part').selectedOptions[0].textContent+' · '+selected.path:
    model.stats.name+' · '+number(model.stats.instances)+' Bauteile';
  draft=printRecipe(!one?model.recipe:scope.value==='part'?partRecipe(model.recipe,selected):surface??fallback);dirty=false;
  code.value=draft;code.scrollTop=0;code.scrollLeft=0;instructions();lock()
}
function toggleEditor(show){
  if(!model||busy)return;
  if(dirty&&!show){instructions();code.focus();return}
  editor.hidden=!show;by('json').setAttribute('aria-expanded',String(show));
  by('pin').hidden=true;
  if(show){refreshDraft();code.focus()}else{draft='';code.value='';by('json').focus()}
}
function pin(point){
  clearTimeout(pinTimer);
  const el=by('pin');el.hidden=true;
  if(!point)return;
  el.style.left=point[0]+'px';el.style.top=point[1]+'px';el.hidden=false;
  pinTimer=setTimeout(()=>{el.hidden=true},1150)
}
function syncSelection(){
  const {color,kind,marked}=inspectPart(model.recipe,selected);
  by('part').value=String(selected.order);
  by('color').value=color;
  pressed(by('decal'),marked);
  for(const b of swatches)pressed(b,b.dataset.kind===kind);
  refreshDraft()
}
function options(){
  const counts=new Map(),sequence=new Map();
  for(const {name} of model.meshRefs)counts.set(name,1+(counts.get(name)??0));
  const rows=model.meshRefs.map((row,i)=>{
    const {name}=row,n=1+(sequence.get(name)??0);
    sequence.set(name,n);
    return new Option(name+(counts.get(name)>1?' · '+n:''),String(i))
  });
  by('part').replaceChildren(...rows)
}
function select(row,point){
  if(!row||busy||dirty)return;
  selected=row;view.focus(row,!!point);syncSelection();sound.click();
  pin(point??view.point(row))
}
function setPan(value){
  pan=value;view.move(pan);pressed(by('pan'),pan)
}
function camera(name){
  pin();setPan(false);view.view(name);
  for(const b of buttons)pressed(b,b.dataset.view===name)
}
function tune(){
  const f=by('tune').valueAsNumber;
  by('tuned').textContent=f.toFixed(1).replace('.',',')+' MHz';
  view.tune(needleX(f)-needleX(98.6),sound.tune(f))
}
// Replace the scene only after validation, baking and mesh creation succeed.
// History owns JSON strings. It never keeps old Three objects alive.
async function replace(input,selection,action='edit'){
  if(busy||closed)return;
  busy=true;lock();
  if(model)notify('Baue den Entwurf …');
  try{
    if(model)await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));
    const next=await workshop.build(input);
    if(closed){next.dispose();return}
    const row=next.meshRefs.find(m=>same(m,selection))??
      (selection&&next.meshRefs.find(m=>m.path===selection.path||m.path.startsWith(selection.path+'.'))) ??
      next.meshRefs.find(m=>m.name==='Schallwand')??next.meshRefs[0];
    const before=model;
    const keep=!!before&&action!=='reset'&&before.stats.name===next.stats.name;
    view.attach(next,row,keep);
    if(before)edits.commit(before.recipe,selected,action==='undo'||action==='redo'?action:'edit');
    selected=row;model=next;before?.retire(view.stage);pin();
    if(!keep){
      pan=false;pressed(by('pan'),false);
      for(const b of buttons)pressed(b,b.dataset.view==='studio')
    }
    dirty=false;
    const s=model.stats;
    by('title').textContent=s.name;
    by('count').textContent=number(s.instances)+(s.instances===1?' Bauteil':' Bauteile')+' · '+number(s.triangles)+' Dreiecke';
    by('station').hidden=!model.receiver;
    canvas.dataset.ready='true';
    if(by('station').hidden&&sound.report().enabled)pressed(by('listen'),sound.toggle());
    if(action==='reset')by('tune').value='98.6';
    if(!by('station').hidden)tune();
    options();syncSelection();sound.click();
    notify('');
    if(action==='apply'&&matchMedia('(max-width:740px)').matches){
      editor.hidden=true;by('json').setAttribute('aria-expanded','false');by('json').focus()
    }
  }catch(e){issue(e)}
  finally{busy=false;lock()}
}
function issue(e){
  const message=String(e.message??e).slice(0,600);
  if(!editor.hidden&&dirty){notify('');hint(message,true);code.focus()}
  else notify(message,model?5500:0)
}
function change(settings,action){
  if(busy||!model||dirty&&action!=='apply')return;
  try{
    const edited=editPart(model.recipe,selected,settings);
    return replace(edited.recipe,edited.selected,action)
  }catch(e){issue(e)}
}
function apply(){
  if(!dirty||busy)return;
  try{
    if(scope.value!=='all')change({[scope.value]:readRecipe(code.value)},'apply');
    else replace(code.value,ref(selected),'apply')
  }catch(e){issue(e)}
}
function restore(action){
  const saved=edits.peek(action);
  if(saved&&!dirty)replace(saved.input,saved.selection,action)
}
function download(data,extension,type){
  const a=document.createElement('a'),url=URL.createObjectURL(new Blob([data],{type}));
  a.href=url;a.download='entwurf.'+extension;a.click();setTimeout(()=>URL.revokeObjectURL(url),4000)
}
function makeSwatches(){
  const tiny=document.createElement('canvas'),ctx=tiny.getContext('2d');
  tiny.width=tiny.height=48;
  for(const [kind,name] of Object.entries({wood:'Holz',fabric:'Stoff',metal:'Messing',paint:'Lack',stone:'Stein',marble:'Marmor'})){
    const {albedo}=composeSurface({kind,color:finishes[kind],size:48,seed:47});
    const frame=ctx.createImageData(48,48);frame.data.set(albedo);ctx.putImageData(frame,0,0);
    const b=document.createElement('button'),icon=document.createElement('i');
    icon.style.backgroundImage='url('+tiny.toDataURL()+')';
    b.dataset.kind=kind;b.append(icon,name);b.title='Bauteil aus '+name;
    b.onclick=()=>change({kind});swatches.push(b);by('finishes').append(b)
  }
}

function controls(){
  makeSwatches();
  for(const b of buttons)b.onclick=()=>camera(b.dataset.view);
  by('part').onchange=e=>select(model.meshRefs[+e.target.value]);
  by('color').onchange=e=>change({color:e.target.value});
  by('decal').onclick=()=>change({mark:!inspectPart(model.recipe,selected).marked});
  by('json').onclick=()=>toggleEditor(editor.hidden);
  by('close').onclick=()=>toggleEditor(false);
  scope.onchange=refreshDraft;
  function updateDraft(){
    dirty=code.value!==draft;
    if(code.value.length>maxText)hint('Zu groß. Höchstens 262 144 Zeichen einfügen.',true);
    else instructions();
    lock()
  }
  code.oninput=updateDraft;
  by('load').onclick=()=>by('file').click();
  by('file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file||busy||dirty)return;
    busy=true;lock();
    try{
      if(file.size>maxText*4)throw Error('Datei ist zu groß.');
      const text=await file.text();
      if(text.length>maxText)throw Error('Höchstens 262 144 Zeichen einfügen.');
      code.value=text;updateDraft();code.scrollTop=0;code.focus()
    }catch(error){hint(error.message,true)}finally{busy=false;lock()}
  };
  code.onpaste=e=>{
    if((e.clipboardData?.getData('text')?.length??0)>maxText){
      e.preventDefault();hint('Höchstens 262 144 Zeichen einfügen.',true)
    }
  };
  by('apply').onclick=apply;by('cancel').onclick=refreshDraft;
  by('undo').onclick=()=>restore('undo');
  by('redo').onclick=()=>restore('redo');
  by('reset').onclick=()=>replace(radio(),null,'reset');
  by('save').onclick=()=>download(printRecipe(model.recipe)+'\n','json','application/json');
  by('export').onclick=async()=>{
    busy=true;lock();notify('GLB wird gepackt …');
    try{download(await model.glb(),'glb','model/gltf-binary');notify('')}
    catch(e){issue(e)}finally{busy=false;lock()}
  };
  by('listen').onclick=()=>{
    try{
      pressed(by('listen'),sound.toggle());
      if(!globalThis.AudioContext)notify('Dieser Browser bietet kein Web Audio.',3000)
    }catch(e){issue(e)}
  };
  by('tune').oninput=tune;
  by('pan').onclick=()=>setPan(!pan);
  by('in').onclick=()=>{pin();view.zoom(1.21)};
  by('out').onclick=()=>{pin();view.zoom(1/1.21)};
  window.addEventListener('keydown',e=>{
    if(e.altKey||e.defaultPrevented)return;
    if(e.key==='Escape'&&!editor.hidden){toggleEditor(false);return}
    if(e.target===code&&(e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();apply();return}
    if(/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)||busy)return;
    if(e.metaKey||e.ctrlKey){
      const k=e.key.toLowerCase();
      if(k==='z'||k==='y'){
        e.preventDefault();
        if(k==='y'||e.shiftKey)restore('redo');else restore('undo')
      }
    }else if(['1','2','3'].includes(e.key))camera(buttons[+e.key-1].dataset.view);
    else if(e.key==='Home')camera('studio');
    else if(e.key.startsWith('Arrow')){
      e.preventDefault();pin();setPan(false);
      view.turn(e.key==='ArrowRight'?.14:e.key==='ArrowLeft'?-.14:0,e.key==='ArrowUp'?.09:e.key==='ArrowDown'?-.09:0)
    }
  })
}

function pointer(){
  const held=new Map();
  let dragged=false;
  const span=()=>{
    const [a,b]=held.values();
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))
  };
  canvas.onpointerdown=e=>{
    if(e.button!==0||held.size>=2)return;
    const {pointerId:id,clientX:x,clientY:y}=e;
    canvas.setPointerCapture(id);held.set(id,{x,y});
    dragged=held.size>1;
    pin()
  };
  canvas.onpointermove=e=>{
    const a=held.get(e.pointerId);if(!a)return;
    const dx=e.clientX-a.x,dy=e.clientY-a.y;
    if(!dragged&&dx*dx+dy*dy<16)return;
    if(pan)setPan(false);
    dragged=true;
    const old=held.size===2?span():0;
    a.x=e.clientX;a.y=e.clientY;
    if(old)view.zoom(span()/old);
    else view.turn(-dx*.008,dy*.007)
  };
  canvas.onpointerup=e=>{
    if(!held.delete(e.pointerId)||dragged)return;
    const box=canvas.getBoundingClientRect();
    select(view.pick(e.clientX,e.clientY),[e.clientX-box.left,e.clientY-box.top])
  };
  canvas.onpointercancel=canvas.onlostpointercapture=e=>held.delete(e.pointerId);
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();pin();
    const dy=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1);
    view.zoom(Math.exp(-Math.max(-160,Math.min(160,dy))*.0018))
  },{passive:false})
}

function dispose(){
  if(closed)return;
  closed=true;clearTimeout(pinTimer);clearTimeout(stateTimer);
  sound.dispose();edits.clear();model?.dispose();workshop.dispose();view?.dispose()
}
function report(){
  return {
    ...view.report(),ready:!!model&&!closed,busy,dirty,
    selected:ref(selected),asset:model?.stats,textureBytes:model?.bytes,pool:workshop.report(),
    sound:sound.report(),lost:view.stage.lost,undo:edits.undo,redo:edits.redo
  }
}
try{
  view=createView(canvas,{
    onContext:lost=>notify(lost?'Grafik wird wiederhergestellt …':''),
    onActivity:active=>sound.active(active)
  });
  controls();pointer();
  window.craft={stage:view.stage,report,
    point:(name,n=0)=>view.point(model?.meshRefs.filter(r=>r.name===name)[n])};
  window.addEventListener('pagehide',e=>{
    if(e.persisted)view.stage.pause(true);else dispose()
  });
  window.addEventListener('pageshow',e=>{if(e.persisted)view.stage.pause(false)});
  replace(radio())
}catch(e){
  issue(e);dispose()
}
