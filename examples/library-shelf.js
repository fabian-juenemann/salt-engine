import {PreviewGrid,previewWindow} from '../engine/asset-preview.js';
import {indexAssets} from '../engine/asset-search.js';
import {clamp} from '../engine/math.js';

const $=id=>document.getElementById(id);
const featured=[
  'acg_metal058c','rusty_metal_04','acg_wood092','velour_velvet','marble_01','mossy_rock',
  'acg_glazedterracotta002','brown_leather','acg_metal048b','concrete_floor_worn_001',
  'oak_wood_planks','quatrefoil_jacquard_fabric','rusty_metal_05','red_brick_03',
  'acg_porcelain003','acg_fabric085','green_metal_rust','sand_03'
];
const keywords={
  Fels:'rock stone',Steinmauer:'stone wall',Schotter:'gravel',Waldboden:'forest floor soil',
  Pflanzen:'plants vegetation',Rinde:'tree bark',Winter:'winter',Küste:'coast',
  Werkstatt:'workshop',Ufer:'shore',Beton:'concrete',Fassade:'facade',Bedachung:'roof roofing',
  Ziegel:'brick',Fliesen:'tiles',Parkett:'parquet wood floor',Teppich:'carpet rug textile',
  Leder:'leather',Stoff:'fabric textile cloth',Keramik:'ceramic ceramics',Papier:'paper',
  Kunststoff:'plastic',Farbe:'paint',Sportplatz:'sports track field'
};
// Extra concepts for compound names and provider codes such as Metal058C.
// General vocabulary, normalization and ranking come from the engine index.
const tags=[
  [/kupfer/,'kupfer copper'],[/grünspan|patina/,'patina verdigris oxidation oxidiert'],
  [/stahl|blech/,'stahl steel'],[/wellblech/,'corrugated wellblech'],[/eisen/,'iron'],
  [/alumin/,'aluminium aluminum'],[/silber/,'silber silver'],[/rost|eisenoxid/,'rost rostig rust rusty'],
  [/messing/,'messing brass'],[/lack|gestrichen/,'lack lackiert paint painted'],
  [/kratzer|zerkratzt|kratz/,'zerkratzt scratched scratches'],[/geriss|riss|risse/,'risse cracked cracks'],
  [/poliert/,'poliert polished'],[/glänz/,'glänzend glossy shiny'],[/glatt/,'glatt smooth'],
  [/grob|rau[he]/,'grob rau coarse rough'],[/fein/,'fein fine'],[/gran[iy]t/,'granit granite'],
  [/kiesel/,'kiesel pebble pebbles'],[/pflaster/,'pflaster paving'],[/ziegel/,'ziegel bricks'],
  [/schiefer/,'schiefer slate'],[/sandstein/,'sandstein sandstone'],[/marmor/,'marmor marble'],
  [/moos/,'moos moss mossy'],[/eis[ ,.-]|eis$/,'eis ice'],[/porzellan/,'porzellan porcelain'],
  [/\bton\b|terrakotta/,'ton clay terracotta'],[/\bwolle\b|\bwoll/,'wolle wool'],[/baumwolle/,'baumwolle cotton'],[/samt/,'samt velvet'],
  [/leinen/,'leinen linen'],[/kork/,'kork cork'],[/gummi/,'gummi rubber'],
  [/diele|bohle|bretter/,'planken dielen boards planks'],[/holz|wood/,'holz wood timber'],
  [/kunststoff|plastik|plastic/,'kunststoff plastic polymer'],
  [/\beiche|eichen/,'eiche oak'],[/kiefer/,'kiefer pine'],[/braun/,'braun brown'],
  [/blau/,'blau blue'],[/grün/,'grün green'],[/grau/,'grau grey'],[/schwarz/,'schwarz black'],
  [/weiß/,'weiß white'],[/gelb/,'gelb yellow'],[/rot/,'rot red'],[/beige/,'beige cream'],
  [/orange/,'orange'],[/dunkel/,'dunkel dark'],[/hell/,'hell light pale']
];
const fold=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ß/g,'ss').replace(/[_-]/g,' ');
function searchable(entry){
  const title=entry.title.toLowerCase()+' '+entry.id;
  const code=(entry.sourceId||'').replace(/\d.*/,'').replace(/([a-z])([A-Z])/g,'$1 $2');
  const extra=tags.filter(([pattern])=>pattern.test(title)).map(([,s])=>s).join(' ');
  return {...entry,keywords:[keywords[entry.category]||'',code,extra]}
}
function finder(entries){
  let index,strings;
  const byId=new Map(entries.map(e=>[e.id,e]));
  return (query,category)=>{
    const term=query.trim();
    if(!term)return category?entries.filter(e=>e.category===category):entries;
    if(!index){
      const materials=entries.map(searchable);
      index=indexAssets({materials});
      strings=new Map(materials.map(m=>[m.id,fold([m.title,m.category,m.id,m.sourceId,...m.keywords,...m.authors].join(' '))]))
    }
    const hits=index.search(term,{limit:entries.length,category:category||undefined});
    // Preserve ranked exact and translated hits. Prefix matching keeps partial
    // names useful when typing, including the tail of a German compound.
    const tokens=fold(term).split(/\s+/);
    const out=new Set(hits.map(hit=>byId.get(hit.key.slice('material/'.length))));
    if(tokens[0].length>=2||!hits.length)for(const e of entries){
      if((!category||e.category===category)&&tokens.every(token=>strings.get(e.id).includes(token)))out.add(e)
    }
    return [...out]
  }
}

function tile(entry){
  const button=document.createElement('button'),frame=document.createElement('i');
  const label=document.createElement('span');
  button.type='button';button.className='tile';button.dataset.id=entry.id;
  label.textContent=entry.title;button.append(frame,label);
  button.title=entry.title+' · '+entry.category;
  return button
}

export function swatches(library,select,listen,initialId){
  const shelf=$('shelf'),filter=$('filter'),search=$('search'),rows=$('rows');
  const entries=[...library.entries.values()],mountAll=entries.length<=24;
  if(!mountAll){
    const order=new Map(featured.map((id,i)=>[id,i]));
    entries.sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity))
  }
  const find=finder(entries),quick=new Map();
  const grid=new PreviewGrid(rows,{make:tile,key:entry=>entry.id,update(b,e,near){
    const frame=b.firstElementChild;
    if(near&&!frame.firstChild){
      const image=new Image();
      image.alt='';image.decoding='async';image.loading='lazy';image.fetchPriority='low';
      image.src=library.url(e.preview);frame.append(image)
    }else if(!near&&frame.firstChild)frame.replaceChildren()
  }});
  const buttons=grid.tiles;
  const categories=[...new Set(entries.map(e=>e.category))].sort((a,b)=>a.localeCompare(b,'de'));
  for(const name of categories)filter.add(new Option(name,name));
  for(const name of ['','Holz','Stein','Metall','Stoff','Natur']){
    if(name&&!categories.includes(name))continue;
    const button=document.createElement('button');
    button.type='button';button.textContent=name||'Alle';quick.set(name,button);
    button.setAttribute('aria-controls','shelf');$('quick').append(button);
    listen(button,'click',()=>{filter.value=name;apply()})
  }
  let visible=[],active,pending,focusId=initialId;
  let cols,row,cell,picture,gap,windowKey='';
  function reflect(selected,queued){
    active=selected;pending=queued;
    for(const [id,b] of buttons){
      b.setAttribute('aria-pressed',String(id===active));
      b.setAttribute('aria-busy',String(id===pending));
      b.tabIndex=id===focusId?0:-1
    }
  }
  function layout(initial=false){
    const first=row?Math.floor(shelf.scrollTop/row)*cols:0;
    const before=cols?first+Math.ceil(shelf.clientHeight/row)*cols:0;
    const selected=first?visible.findIndex(e=>e.id===focusId):-1;
    const css=getComputedStyle(shelf),width=rows.clientWidth;
    cols=Number(css.getPropertyValue('--cols'));
    gap=Number(css.getPropertyValue('--gap'));
    cell=Math.max(0,(width-(cols-1)*gap)/cols);
    picture=Math.round(clamp(cell*.83,56,145));
    row=picture+Number(css.getPropertyValue('--labels'));
    rows.style.setProperty('--thumb',picture+'px');
    rows.style.height=Math.ceil(visible.length/cols)*row+'px';
    if(initial===true){
      const index=visible.findIndex(e=>e.id===initialId);
      if(index>=0){focusId=initialId;reveal(index);return}
    }else if(first>0){
      shelf.scrollTop=Math.floor(first/cols)*row;
      if(selected>=first&&selected<before){reveal(selected);return}
    }
    render(true)
  }
  function render(force=false){
    const {start,end}=grid.render(visible,{columns:cols,pitch:row,height:shelf.clientHeight,scrollTop:shelf.scrollTop,
      cell,gap,mountAll});
    const key=start+':'+end;
    if(!force&&key===windowKey)return;
    windowKey=key;
    if(!buttons.has(focusId))focusId=visible[start*cols]?.id??visible[0]?.id;
    reflect(active,pending)
  }
  function reveal(i){
    shelf.scrollTop=previewWindow(visible.length,cols,row,shelf.clientHeight,shelf.scrollTop,{reveal:i}).scrollTop;
    render(true)
  }
  function apply(initial=false){
    visible=find(search.value,filter.value);
    focusId=visible[0]?.id;
    for(const [name,b] of quick)b.setAttribute('aria-pressed',String(name===filter.value));
    $('count').textContent=visible.length;
    $('matches').textContent=visible.length+' Materialien';
    $('empty').hidden=!!visible.length;
    shelf.scrollTop=0;layout(initial)
  }
  listen(search,'input',apply);
  listen(filter,'change',apply);
  listen($('clear'),'click',()=>{search.value='';filter.value='';apply();search.focus()});
  listen(shelf,'scroll',()=>render());
  listen(rows,'click',e=>{
    const button=e.target.closest('.tile');
    if(button){focusId=button.dataset.id;select(focusId)}
  });
  listen(rows,'keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    const i=visible.findIndex(v=>v.id===e.target.dataset.id);
    const next={ArrowLeft:i-1,ArrowRight:i+1,ArrowUp:i-cols,ArrowDown:i+cols,Home:0,End:visible.length-1}[e.key];
    if(next===undefined)return;
    e.preventDefault();
    const index=clamp(next,0,visible.length-1);
    focusId=visible[index].id;reveal(index);
    buttons.get(focusId)?.focus({preventScroll:true})
  });
  apply(true);
  const observer=new ResizeObserver(()=>layout());observer.observe(shelf);
  return {reflect,dispose(){observer.disconnect();grid.clear()}}
}
