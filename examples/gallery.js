// The build includes only shipped routes and local, downsampled previews.
const scenes=__SALT_GALLERY__;
const trigger=document.getElementById('gallery');
const route='#szenen';
const memory='salt.gallery:'+new URL('./',location.href).pathname;

// Der Verlauf merkt sich jede Auswahl einzeln, auch ohne Webspeicher.
// Für den Rückweg über das Logo reicht die letzte Auswahl dieses Tabs.
function remember(entry){
  try{history.replaceState({...history.state,[memory]:entry},'',route)}catch{}
  try{sessionStorage.setItem(memory,JSON.stringify(entry))}catch{}
}
function recall(){
  const saved=history.state?.[memory];
  if(saved)return saved;
  let recent;
  try{recent=JSON.parse(sessionStorage.getItem(memory))}catch{}
  if(document.referrer){
    const from=new URL(document.referrer);
    if(from.origin===location.origin){
      const scene=scenes.find(s=>s.home===undefined&&new URL('./'+s.id+'/',location.href).pathname===from.pathname);
      if(scene&&scene.id!==recent?.id)return {id:scene.id};
    }
  }
  return recent;
}
function leave(){
  if(location.hash!==route)return;
  const state={...history.state};
  delete state[memory];
  try{history.replaceState(state,'',location.pathname+location.search)}catch{}
}

function make(tag,cls,text=''){
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
}

function createGallery(){
  const dialog=make('dialog','sg');
  dialog.id='sceneGallery';
  dialog.setAttribute('aria-labelledby','sg-title');
  dialog.innerHTML=`
    <div class="sg-panel">
      <div class="sg-head">
        <h2 id="sg-title">Szenen</h2>
        <span class="sg-count" role="status"></span>
        <div class="sg-filters" role="group" aria-label="Thema wählen"></div>
        <button class="sg-close" type="button" aria-label="Galerie schließen" title="Schließen (Esc)">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M5 5l14 14m0-14L5 19"/></svg>
        </button>
      </div>
      <ul class="sg-grid" aria-label="Szene öffnen"></ul>
    </div>`;
  document.body.append(dialog);
  trigger.setAttribute('aria-controls',dialog.id);
  const grid=dialog.querySelector('.sg-grid');
  const filters=dialog.querySelector('.sg-filters');
  const count=dialog.querySelector('.sg-count');
  const state=document.getElementById('state');
  const cards=scenes.map(item=>{
    const {id,group,title,detail,home,cover}=item;
    const source=home===undefined?null:document.querySelector('#nav [data-scene="'+home+'"]');
    const cell=make('li','sg-cell');
    const link=make(source?'button':'a','sg-card');
    const image=make('img','sg-cover');
    image.alt='';
    image.decoding='async';
    image.src='./'+cover;
    const copy=make('span','sg-copy');
    const caption=make('span','sg-detail',detail);
    copy.append(make('strong','sg-name',title),caption);
    link.append(image,copy);
    if(item.revised)link.append(make('span','sg-fresh','Neu'));
    if(source){
      link.type='button';
      link.addEventListener('click',()=>{
        dialog.close();
        if(source.getAttribute('aria-pressed')!=='true')source.click();
      });
      const badge=make('span','sg-current','Aktiv');
      badge.setAttribute('aria-hidden','true');
      link.append(badge);
    }else{
      link.href=item.href??'./'+id+'/';
      link.addEventListener('click',e=>{
        if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||e.button!==0)return;
        const group=filters.querySelector('[aria-pressed=true]').textContent;
        remember({id,group,top:grid.scrollTop});
      });
    }
    cell.append(link);
    return {id,cell,group,source,link,caption,detail};
  });

  function select(choice){
    for(const filter of filters.children)filter.setAttribute('aria-pressed',String(filter===choice));
    const visible=cards.filter(card=>choice===filters.firstElementChild||card.group===choice.textContent);
    grid.replaceChildren(...visible.map(card=>card.cell));
    grid.dataset.size=visible.length;
    grid.scrollTop=0;
    count.replaceChildren(String(visible.length),make('span','sg-sr',visible.length===1?' Szene':' Szenen'));
  }
  for(const name of ['Alle','Welten','Figuren','Effekte','Technik']){
    if(name!=='Alle'&&!cards.some(card=>card.group===name))continue;
    const button=make('button','sg-filter',name);
    button.type='button';
    button.addEventListener('click',()=>select(button));
    filters.append(button);
  }

  // Follow the rendered rows, including double-width and double-height cards.
  // Tab and Shift+Tab retain the native dialog order.
  dialog.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return;
    const filter=filters.contains(e.target);
    if(!filter&&!grid.contains(e.target))return;
    const entries=[...(filter?filters:grid).querySelectorAll('a,button:enabled')];
    const index=entries.indexOf(e.target);
    let dest;
    if(e.key==='Home')dest=entries[0];
    if(e.key==='End')dest=entries.at(-1);
    if(e.key==='ArrowRight')dest=entries[index+1];
    if(e.key==='ArrowLeft')dest=entries[index-1];
    if(filter&&e.key==='ArrowDown')dest=grid.querySelector('a,button:enabled');
    if(!filter&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
      const down=e.key==='ArrowDown';
      const here=e.target.getBoundingClientRect();
      const middle=here.left+here.width/2;
      let best=Infinity;
      for(const entry of entries){
        const r=entry.getBoundingClientRect();
        const gap=down?r.top-here.bottom:here.top-r.bottom;
        if(gap<0)continue;
        const score=Math.hypot(gap,Math.max(0,r.left-middle,middle-r.right));
        if(score<best){best=score;dest=entry}
      }
      if(!dest&&!down)dest=filters.querySelector('[aria-pressed=true]');
    }
    if(dest){
      e.preventDefault();
      dest.focus({preventScroll:true});
      dest.scrollIntoView({block:'nearest'});
    }
  });

  // Opening the gallery is possible even before the lab has finished loading.
  // Leave the standalone demos usable while the live lab starts or recovers.
  let release;
  function sync(){
    if(!dialog.open)return;
    const stage=window.lab?.stage;
    if(!release&&stage?.running&&!stage.disposed){
      release=stage.hold();
    }
    for(const {source,link,caption,detail} of cards){
      if(!source)continue;
      link.disabled=source.disabled||(!stage&&state&&!state.hidden);
      caption.textContent=link.disabled?'Noch nicht verfügbar':detail;
      link.setAttribute('aria-current',String(source.getAttribute('aria-pressed')==='true'));
    }
  }
  const changes=new MutationObserver(sync);
  const close=()=>dialog.close();
  dialog.querySelector('.sg-close').addEventListener('click',close);
  let outside=false;
  dialog.addEventListener('pointerdown',e=>{outside=e.target===dialog});
  dialog.addEventListener('click',e=>{if(outside&&e.target===dialog)close()});
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    changes.disconnect();
    release?.();
    release=null;
    leave();
    trigger.focus({preventScroll:true});
  });
  return entry=>{
    const card=cards.find(c=>!c.source&&c.id===entry?.id);
    const filter=card&&entry.group===card.group&&[...filters.children].find(f=>f.textContent===card.group);
    if(!dialog.open){
      select(filter||filters.firstElementChild);
      dialog.showModal();
      if(state)changes.observe(state,{attributes:true,attributeFilter:['hidden']});
      changes.observe(document.getElementById('nav'),{subtree:true,attributes:true,attributeFilter:['aria-pressed','disabled']});
    }
    sync();
    if(!card||!grid.contains(card.link))return;
    if(Number.isFinite(entry.top))grid.scrollTop=entry.top;
    card.link.focus({preventScroll:true});
    // Nach einer Drehung des Geräts kann dieselbe Zeile woanders stehen.
    const rect=card.link.getBoundingClientRect(),box=grid.getBoundingClientRect();
    if(rect.top<box.top||rect.bottom>box.bottom)card.link.scrollIntoView({block:'nearest'});
  };
}

let open;
function show(entry){
  open??=createGallery();
  open(entry);
}
if(trigger){
  trigger.addEventListener('click',()=>show());
  const restore=()=>{if(location.hash===route)show(recall())};
  addEventListener('pageshow',e=>{if(e.persisted)restore()});
  addEventListener('hashchange',e=>{
    if(new URL(e.oldURL).hash===route)document.getElementById('sceneGallery')?.close();
    else restore();
  });
  restore();
}
