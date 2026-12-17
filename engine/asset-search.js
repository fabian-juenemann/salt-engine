// Data only. No fetching, rendering, asset decoding or locale-dependent sorting.
import {soundTerms,estimateSound} from './sound-search.js';

const fold=s=>{
  const lower=s.toLowerCase();
  return /[^\x00-\x7f]/.test(lower)?lower.normalize('NFKD').replace(/\p{M}/gu,'').replace(/\u00df/g,'ss'):lower;
};
const words=s=>fold(s).match(/[\p{L}\p{N}]+/gu)||[];
const text=s=>typeof s==='string'?s.trim():'';
const count=n=>Number.isSafeInteger(n)&&n>=0;

// Map on-disk shelf categories (legacy German labels in salt-media) to clean canonical English names.
const CATEGORY_EN=new Map(Object.entries({
  fahrzeuge:'vehicles', hafen:'harbor', strasse:'street', pflanzen:'plants', natur:'nature',
  architektur:'architecture', mobel:'furniture', moebel:'furniture', leuchten:'lamps',
  innenraum:'interior', technik:'technology', industrie:'industry', requisiten:'props',
  kuche:'kitchen', kueche:'kitchen', beleuchtung:'lighting', lebensmittel:'food',
  tiere:'animals', textilien:'textiles', badezimmer:'bathroom', kunst:'art',
  restaurant:'restaurant', laden:'shop', musik:'music', werkstatt:'workshop',
  freizeit:'leisure', saisonal:'seasonal', garten:'garden',
  stein:'stone', metall:'metal', holz:'wood', stoff:'fabric', fassade:'facade',
  dach:'roof', fliesen:'tiles', unterwasser:'underwater', fels:'rock', parkett:'parquet',
  ufer:'shore', waldboden:'forest-floor', erde:'earth', winter:'winter', rinde:'bark',
  kuste:'coast', kueste:'coast', sportplatz:'sports', beton:'concrete', leder:'leather',
  schotter:'gravel', moos:'moss', bedachung:'roofing', ziegel:'brick',
  steinmauer:'stone-wall', teppich:'carpet', papier:'paper', keramik:'ceramic',
  putz:'plaster', kunststoff:'plastic', farbe:'paint'
}));

function englishCategory(raw){
  const clean=text(raw);
  if(!clean)return '';
  const f=fold(clean);
  return CATEGORY_EN.get(f)||clean.toLowerCase();
}

function lexicon(lines){
  const map=new Map();
  for(const line of lines.trim().split('\n')){
    const [root,...forms]=line.split(' ');
    for(const word of forms)map.set(word,root);
  }
  return map;
}
// Note: 'tier' (English word in 'two-tier-bicycle-rack' / 'two-tier-lockers') is intentionally NOT aliased to 'animal'.
// German plural 'tiere' (shelf category) still maps to 'animal'.
const aliases=lexicon(`
model models modell modelle glb gltf mesh meshes
material materials materialien texture textures textur texturen pbr
sound sounds audio sfx klang klange klaenge gerausch geraeusch gerausche geraeusche
realistic real realism photoreal photorealistic fotorealistisch fotorealistische realistisch realistische
stylized stylised toon cartoon stilisiert stilisierte lowpoly
bright light pale bleached sunbleached white hell heller weis weiss
desert arid sandy dust dusty wuste wueste
book books buch bucher buecher buchern buechern
stack stacked stapel
row reihe
bookshelf bookshelves bookcase bucherregal buecherregal bucherschrank buecherschrank
library bibliothek stadtbibliothek
bike bikes bicycle bicycles cycle fahrrad fahrrader fahrraeder rad rader raeder bicicleta
motorcycle motorbike motorrad
scooter roller motorroller
car cars auto autos pkw automobil carro
van lieferwagen transporter
truck trucks lkw lastwagen caminhao
bus busse buses omnibus onibus
train trains zug zuge zuege bahn
vehicle vehicles fahrzeug fahrzeuge verkehrsmittel
boat boats boot boote
rowboat ruderboot
ship ships schiff schiffe
trawler fischkutter kutter
tugboat schlepper hafenschlepper
yacht segelboot segeljacht jacht
canoe kanu canoa
harbor harbour port hafen porto
pier jetty steg anleger
water wasser waterplane
surface flache flaeche
sea meer ozean
river fluss
beach strand
shore ufer
coast kuste kueste
underwater unterwasser
pool swimmingpool schwimmbecken schwimmbad piscina
coral corals koralle korallen
animal animals tiere
bird birds vogel voegel
fish fishes fisch fische
shark sharks hai haie
clownfish clownfisch clownfische anemonenfisch
mackerel makrele makrelen
tuna thunfisch thunfische
sailfish segelfisch segelfische
manta mantas riffmanta teufelsrochen
ray rays rochen
whale whales wal wale buckelwal
dolphin dolphins delfin delphin delfine delphine
jellyfish qualle quallen ohrenqualle
turtle turtles schildkrote schildkroete meeresschildkrote meeresschildkroete
reef riff
nature natur
plant plants pflanze pflanzen vegetation
tree trees baum baume baeume baumen baeumen
oak eiche eichen
beech buche buchen rotbuche
chestnut kastanie rosskastanie
maple ahorn
deciduous laubbaum laubbaume laubbaeume
conifer conifers nadelbaum nadelbaume nadelbaeume
walnut nuss nussbaum walnuss
birch birke birken hangebirke
pine kiefer kiefern waldkiefer
spruce fichte fichten
palm palme
bush bushes shrub shrubs strauch busch
flower flowers blume blumen blute bluten
fern farne farn
grass gras rasen
moss mossy moos
forest wald
autumn fall herbst herbstlaub
bark rinde baumrinde
roots root wurzel wurzeln
leaves leaf laub blatter blaetter
ground soil earth boden erde
sand sandy desert wuste wueste dune duene
mud muddy schlamm matsch
snow schnee winter
stone stones stein steine steinplatten
rock rocks fels felsen
gravel kies schotter
city stadt stadte staedte town urban stadtisch staedtisch
street streets strasse strassen
road roads fahrbahn
asphalt tarmac strassenasphalt asfalto
pavement sidewalk gehweg burgersteig
paving pavingstones pavers pflaster
cobblestone cobblestones kopfsteinpflaster
bridge bridges brucke bruecke
tower towers turm turme tuerme
crane cranes kran krane turmdrehkran hafenkran
container containers schiffscontainer
barrier barriers absperrung baustelle
warehouse lagerhalle
silo silos
forklift gabelstapler
excavator bagger
loader radlader
machine machinery maschine maschinen generator turbine
light lights lamp lamps lampe lampen leuchte leuchten beleuchtung licht lichter
window windows fenster
lantern laterne laternen
traffic verkehr
signal semaforo
bench benches bank sitzbank parkbank
trash waste rubbish mull muell
bin trashcan abfalleimer mulltonne
architecture architektur
building buildings gebaude gebaeude
house houses home haus hauser haeuser casa casas
church kirche igreja
shop store laden geschaft loja
office buro buero escritorio
station bahnhof
door doors tur tuere tuer turen tueren
fence zaun
roof roofing dach dacher daecher bedachung
facade fassade
wall walls wand wande waende mauer
floor flooring fussboden
tile tiles tiled tiling fliese fliesen
brick bricks ziegel ziegelstein ziegelsteine klinker
plaster putz
concrete beton cement zement
wood wooden timber holz holzern holzerne holzernes holzerner
planks plank dielen bretter bohlen boards floorboards planken
veneer furnier furniere
parquet parkett
sandstone sandstein
limestone kalkstein
granite granit
slate schiefer
terracotta terrakotta
clay ton lehm
ceramic ceramics keramik
porcelain porzellan
rubber gummi
cork kork
plastic polymer plastik kunststoff
ice eis
carpet carpets rug rugs teppich
paper papier
linen leinen
wool wolle
cotton baumwolle
velvet samt velour
paint farbe anstrich
lacquer lack lackfarbe
aluminum aluminium
patina verdigris grunspan gruenspan
steelplate stahlblech
metal metall metallisch
steel stahl edelstahl
brass messing
copper kupfer
silver silber
iron eisen
rust rusty rost rostflecken rostspuren rostnarben durchrostet
leather leder
fabric textile cloth stoff textil
glass glas
marble marmor
interior innenraum indoor
furniture mobel moebel
chair chairs stuhl stuhle stuehle stuhlen stuehlen
stool stools hocker
shelf shelves regal regale
cup cups tasse tassen
mug mugs becher
tea tee
picture pictures photo photos image images bild bilder foto fotos
frame frames rahmen
painting paintings gemalde gemaelde olgemalde oelgemaelde
bistro bistros
garden garten gartenbereich
cafe cafes kaffeehaus
restaurant restaurants gaststatte gasthaus
bamboo bambus
armchair sessel
sofa couch
table tables tisch tische tischen
desk schreibtisch
bed bett
kitchen kuche kueche
food lebensmittel essen
coffee kaffee
step steps footsteps schritte fussschritte
ambience ambient umgebung atmo
weather wetter
technology tech technik
industry industrie industrial
props prop requisite requisiten
crate crates kiste kisten
barrel barrels fass fasser faesser
farm farming landwirtschaft
space weltraum
wet damp moist rain rainy regen regnerisch
old aged vintage historic antique weathered worn distressed
damaged broken
glossy shiny gloss
scratched scratches kratzer schrammen
cracked cracks risse rissen
corrugated wellblech
`);
const traits=lexicon(`
old alt historisch verwittert antik abgenutzt
wet nass feucht
damaged kaputt beschadigt aufgebrochen
medieval mittelalterlich
new neu modern
parked geparkt
moss moosig bemoost moosbewachsen
rust rostig verrostet durchrostet
red rot rotlich roetlich
green grun gruen
blue blau
white weiss
black schwarz
grey gray grau
brown braun
yellow gelb
gold golden
silver silbern
dark dunkel dunkl
bright hell
round rund
large big gross
small little klein
rough rau rauh grob
smooth glatt
polished poliert
glossy glanzend glaenzend
matte matt
brushed geburstet gebuerstet
scratched zerkratzt verschrammt
cracked rissig gerissen
painted gestrichen
lacquered lackiert
glazed glasiert
plaster verputzt
`);
const broader=lexicon(`
book bookshelf bookcaseopen bookcaseclosed library
bike mountainbike rennrad lastenrad
car sedan wagon kombi suv hatchback taxi
boat rowboat tugboat trawler yacht narrowboat ship pinnace canoe
water sea river shore coast underwater beach waves wellen waterfall wasserfall
fish shark clownfish mackerel tuna sailfish manta ray barramundi salmon flounder wrasse sole puffer sardine sturgeon stonefish
tree oak birch beech spruce pine cypress poplar ginkgo acacia rowan maple baobab chestnut palm bark
plant tree flower bush fern grass cactus ivy
city street architecture facade
street road asphalt sidewalk pavement paving cobblestone
light lantern
building house church tower cottage warehouse
chair armchair stool
wood planks parquet veneer
ceramic porcelain terracotta
fabric cotton linen velvet wool
paint lacquer
lacquer lacquered
steel steelplate
metal steel iron rust copper brass silver gold
restaurant bistro cafe
dark black
bright white
rock boulder cliff
wet moss
industry crane forklift excavator loader silo warehouse container machine
`);
const normal=word=>aliases.get(word)||traits.get(word)||
  (/e[rnsm]?$/.test(word)&&traits.get(word.replace(/e[rnsm]?$/,'')))||word;
const label=s=>normal(fold(s));
const compounds=lexicon(`
book-stack bucherstapel buecherstapel
book-row bucherreihe buecherreihe
picture-frame pictureframe pictureframes
city-bike stadtrad stadtfahrrad stadtrader stadtraeder
bike-rack fahrradstander fahrradstaender
street-light streetlight streetlights strassenlaterne strassenlampe strassenleuchte strassenbeleuchtung
traffic-light ampel verkehrsampel trafficlight
stone-wall steinmauer steinwand
brick-wall ziegelmauer ziegelwand
wood-floor holzboden
coffee-table couchtisch couchtische
kitchen-table kuchentisch kuechentisch
kitchen-chair kuchenstuhl kuechenstuhl
table-top tischplatte tischplatten tabletop
corrugated-steel corrugatedsteel
wood-floor woodfloor
glazed-terracotta glazedterracotta
painted-metal paintedmetal
painted-wood paintedwood
painted-plaster paintedplaster
painted-brick paintedbricks
garden-bench gartenbank gartenbanke gartenbaenke
park-bench parkbank parkbanke parkbaenke
wood-chair holzstuhl
wood-barrel holzfass
water-surface wasserflache wasserflaeche
fishing-boat fischerboot
old-city altstadt
tower-crane turmdrehkran
harbor-crane hafenkran
`);
for(const [token,pair] of compounds)compounds.set(token,pair.split('-'));
const starts=new Set('oak beech walnut birch pine wood metal steel iron brass copper gold silver glass marble picture cafe bistro tea coffee kitchen restaurant city street office wall floor table park garden'.split(' '));
const deciduous=new Set('oak birch beech chestnut maple poplar rowan ginkgo'.split(' '));
const conifers=new Set('spruce pine cypress'.split(' '));
function compound(word){
  const pair=compounds.get(word);
  if(pair)return pair;
  const m=/^(.{2,24}?)(tables?|tisch(?:en|e)?|chairs?|stuhl|stu(?:e)?hle|holz|wood|furnier|veneer|parkett|planks?|dielen|frames?|rahmen|tassen?|cups?|regal|shelf|mugs?|becher|wall|wand|lampe|leuchte|bank|bench|tur|tuer|door|zaun|fence|vase|topf|steg)$/.exec(word);
  if(!m)return;
  const head=normal(m[1]);
  if(starts.has(head))return [head,normal(m[2])];
}
const modifiers=new Set(traits.values());
for(const subject of ['plaster','moss','rust'])modifiers.delete(subject);
modifiers.add('corrugated');
const stop=new Set('3d a an the and or of for with in on at to der die das ein eine einen einem einer mit und oder von im am aus auf fur fuers furs dem den des zum zur'.split(' '));

function textureCost(maps){
  let bytes=0,memory=0;
  for(const name of ['color','normal','arm']){
    const map=maps?.[name];
    bytes+=count(map?.bytes)?map.bytes:NaN;
    let w=map?.width,h=map?.height;
    if(!count(w)||!count(h)||!w||!h){memory=NaN;continue}
    for(;;){
      memory+=w*h*4;
      if(w===1&&h===1)break;
      w=Math.max(1,Math.floor(w/2));h=Math.max(1,Math.floor(h/2));
    }
  }
  return {bytes,memory};
}

function boundsSummary(bounds){
  if(!Array.isArray(bounds)||bounds.length!==2||!Array.isArray(bounds[0])||!Array.isArray(bounds[1]))return undefined;
  const [min,max]=bounds;
  if(min.length!==3||max.length!==3||!min.every(Number.isFinite)||!max.every(Number.isFinite))return undefined;
  const r=n=>+n.toFixed(3);
  return {
    size:[r(max[0]-min[0]),r(max[1]-min[1]),r(max[2]-min[2])],
    center:[r((min[0]+max[0])/2),r((min[1]+max[1])/2),r((min[2]+max[2])/2)],
    minY:r(min[1]),
    maxY:r(max[1]),
    pivotAtGround:Math.abs(min[1])<=0.05,
    groundOffsetY:r(-min[1])
  };
}

function englishTitleFromKey(key){
  const leaf=key.slice(key.lastIndexOf('/')+1);
  return leaf.replace(/[_-]+/g,' ').replace(/\b[a-z]/g,c=>c.toUpperCase()).trim();
}

function summary(row,key,kind,rate){
  const material=kind==='material',cost=material?textureCost(row.maps):row;
  const rawTitle=text(row.title);
  const title=englishTitleFromKey(key)||rawTitle;
  const category=englishCategory(row.category);
  const hit={key,kind,title,category,bytes:count(cost.bytes)?cost.bytes:null};
  let memory=count(row.memory)?row.memory:cost.memory;
  if(kind==='sound'){
    hit.loop=row.loop===true;
    if(Number.isFinite(row.duration)&&row.duration>0){
      hit.duration=row.duration;
      if(memory===undefined&&count(row.rate)&&row.rate&&count(row.channels)&&row.channels)
        memory=estimateSound(row,rate);
    }
  }
  if(count(memory))hit.memory=memory;
  if(kind==='model'&&count(row.triangles))hit.triangles=row.triangles;
  const author=text(row.author)||(Array.isArray(row.authors)?row.authors.map(text).filter(Boolean).join(', '):'');
  if(text(row.style))hit.style=text(row.style);
  if(text(row.license))hit.license=text(row.license);
  if(author)hit.author=author;
  return hit;
}

export function indexAssets({models=[],materials=[],sounds=[],rate=48000}={}){
  if(!count(rate)||rate===0||rate>384000)throw RangeError('Expected a positive sample rate in Hz');
  if(!Array.isArray(models)||!Array.isArray(materials)||!Array.isArray(sounds))throw TypeError('Expected catalog entry arrays');
  const docs=[],keys=new Map(),index=new Map(),terms=new Map(),categories=new Set();
  const catCounts={models:new Map(),materials:new Map(),sounds:new Map()};
  let bytes=0,postings=0;
  function add(row,kind,key){
    if(!key||keys.has(key))throw TypeError('Missing or duplicate asset key: '+key);
    const id=docs.length,hit=summary(row,key,kind,rate);
    const rawCat=fold(text(row.category));
    const category=fold(hit.category),style=label(hit.style||'');
    const family=normal(category),animal=family==='animal',botanical=family==='plant'||family==='nature';
    if(category){
      categories.add(category);
      const bucket=kind==='model'?catCounts.models:kind==='material'?catCounts.materials:catCounts.sounds;
      bucket.set(hit.category,(bucket.get(hit.category)??0)+1);
    }
    if(rawCat)categories.add(rawCat);
    keys.set(key,id);bytes+=hit.bytes||0;
    docs.push({row,hit,category,rawCategory:rawCat,style,prior:style==='realistic'?14:style==='stylized'?0:kind==='sound'?3:6});
    terms.clear();
    function put(word,weight){
      if(weight>(terms.get(word)||0))terms.set(word,weight);
    }
    function field(value,weight,leaf=false){
      if(!value)return;
      if(kind==='sound'){
        for(const term of soundTerms(value)){
          put(':'+term,leaf?100:weight);
          leaf=false;
        }
        return;
      }
      const tokens=words(value);
      let head=tokens.length-1;
      while(leaf&&head>=0&&/^\d+$/.test(tokens[head]))head--;
      for(let j=0;j<tokens.length;j++){
        const source=tokens[j];
        const token=leaf?source.replace(/\d+[a-z]?$/,''):source;
        if(!token||stop.has(token)||/^\d+$/.test(token))continue;
        if(source!==token)put(source,weight);
        const parts=compound(token);
        if(parts){put(parts[0],weight);put(parts[1],weight)}
        const word=normal(token);
        const w=leaf&&j===head?100:weight;
        put(word,w);
        const extra=broader.get(word);
        if(extra&&(w>=94||!leaf&&w>=50||extra==='restaurant'||extra==='dark'||extra==='bright'||extra==='industry')){
          const tree=extra==='tree';
          if(extra==='fish'&&(kind!=='model'||!animal))continue;
          if(!tree||kind==='model'&&(botanical||!category&&leaf&&j===head)){
            put(extra,w>=94?w-18:w-24);
            if(tree&&deciduous.has(word))put('deciduous',w-20);
            if(tree&&conifers.has(word))put('conifer',w-20);
          }
        }
      }
    }
    const split=key.lastIndexOf('/');
    field(key.slice(split+1),kind==='sound'?97:76,true);
    field(hit.title,94);
    if(row.title&&text(row.title)!==hit.title)field(text(row.title),92);
    // Index both normalized English category and raw shelf category strongly so category queries match category members reliably.
    field(hit.category,90);
    if(rawCat&&rawCat!==category)field(rawCat,90);
    if(split>0&&kind==='model')field(key.slice(0,split),21);
    for(const tag of [row.tags,row.keywords,row.scientificName]){
      if(Array.isArray(tag)){for(const s of tag)field(text(s),88)}
      else if(text(tag))field(tag,88);
    }
    field(hit.author||'',18);field(text(row.provider),22);field(hit.license||'',15);
    for(const [term,weight] of terms){
      let list=index.get(term);
      if(!list)index.set(term,list=[]);
      list.push(id*256+weight);postings++;
    }
  }
  for(const row of models)add(row,'model',text(row?.key));
  for(const row of materials)add(row,'material',text(row?.id)&&'material/'+text(row.id));
  for(const row of sounds)add(row,'sound',text(row?.id)&&'sound/'+text(row.id));
  const stats={total:docs.length,models:models.length,materials:materials.length,sounds:sounds.length,terms:index.size,postings,bytes};
  const Packed=docs.length<=0x1000000?Uint32Array:Float64Array;
  const table=new Packed(index.size+postings);
  let at=0;
  for(const [term,list] of index){
    index.set(term,at);table[at++]=list.length;table.set(list,at);at+=list.length;
  }
  const scores=new Uint32Array(docs.length),covered=new Uint32Array(docs.length);
  function compare(a,b){
    const l=docs[a].hit,r=docs[b].hit;
    return scores[b]-scores[a]+docs[b].prior-docs[a].prior||
      (l.bytes??Infinity)-(r.bytes??Infinity)||(l.key<r.key?-1:l.key>r.key?1:0);
  }
  function makeSorter(sort){
    if(!sort||sort==='relevance')return compare;
    if(sort==='triangles')return (a,b)=>((docs[b].hit.triangles??-1)-(docs[a].hit.triangles??-1))||compare(a,b);
    if(sort==='bytes')return (a,b)=>((docs[a].hit.bytes??Infinity)-(docs[b].hit.bytes??Infinity))||compare(a,b);
    if(sort==='memory')return (a,b)=>((docs[b].hit.memory??-1)-(docs[a].hit.memory??-1))||compare(a,b);
    if(sort==='duration')return (a,b)=>((docs[b].hit.duration??-1)-(docs[a].hit.duration??-1))||compare(a,b);
    return compare;
  }
  const browse=docs.map((_,i)=>i).sort(compare);
  const VALID_SORTS=new Set(['relevance','triangles','bytes','memory','duration']);
  function find(query,options={},report){
    function empty(reason='invalid',ignored){
      if(report){report.reason=reason;if(ignored)report.ignored=Array.from(ignored)}
      return [];
    }
    if(typeof query!=='string'||!options||typeof options!=='object'||Array.isArray(options))return empty();
    const {limit=8,category,kind,style,sort='relevance',maxBytes,maxTriangles,maxMemory,maxDuration,loop,compact=false,strict=false}=options;
    if(!count(limit)||!limit||!VALID_SORTS.has(sort)||[maxBytes,maxTriangles,maxMemory].some(n=>n!==undefined&&!count(n))||
       [category,kind,style].some(s=>s!==undefined&&!text(s))||
       maxDuration!==undefined&&(!Number.isFinite(maxDuration)||maxDuration<0)||
       [compact,strict,loop].some(x=>x!==undefined&&typeof x!=='boolean'))return empty();
    let type=kind&&label(kind.trim()),look=style&&label(style.trim());
    const rawGroup=category&&fold(category.trim());
    const group=rawGroup&&(CATEGORY_EN.get(rawGroup)||rawGroup);
    const exact=categories.has(group)||categories.has(rawGroup);
    if(type&&type!=='model'&&type!=='material'&&type!=='sound')return empty();
    if(loop!==undefined||maxDuration!==undefined){
      if(type&&type!=='sound')return empty('filtered');
      type='sound';
    }
    function eligible({hit,category:docCat,rawCategory,style:docStyle}){
      return (!type||type===hit.kind)&&
        (!group||group===docCat||rawGroup===rawCategory||!exact&&(normal(group)===normal(docCat)||normal(rawGroup)===normal(rawCategory)))&&
        (!look||look===docStyle)&&(loop===undefined||hit.loop===loop)&&
        (maxDuration===undefined||hit.duration<=maxDuration)&&
        (maxBytes===undefined||hit.bytes!==null&&hit.bytes<=maxBytes)&&
        (maxMemory===undefined||hit.memory<=maxMemory)&&
        (maxTriangles===undefined||hit.kind!=='model'||hit.triangles<=maxTriangles);
    }
    function present(hit,score){
      if(!compact)return {...hit,score};
      const {style,author,license,...short}=hit;
      short.score=score;
      return short;
    }
    const sorter=makeSorter(sort);
    query=query.trim();
    let direct=keys.get(query);
    if(direct===undefined){
      if(query.includes('/'))return empty('unknown',[query]);
      const material=query.includes('_')||type==='material'?keys.get('material/'+query):undefined;
      const sound=query.includes('_')||query.includes('-')||type==='sound'?keys.get('sound/'+query):undefined;
      if(material===undefined||sound===undefined)direct=material??sound;
      else if(type==='material'||type==='sound')direct=type==='sound'?sound:material;
    }
    if(direct!==undefined){
      const doc=docs[direct];
      if(!eligible(doc))return empty('filtered',[query]);
      if(report)report.matched.push(doc.hit.key);
      return [present(doc.hit,1000)];
    }
    const tokens=new Set(),spoken=[];
    let filter=false;
    for(const raw of words(query.replace(/low[- ]poly/gi,'lowpoly'))){
      let word=normal(raw);
      if(word==='model'||word==='material'||word==='sound'){
        if(type&&word!==type)return empty('filtered');
        type=word;filter=true;
      }else if(word==='realistic'||word==='stylized'){
        if(look&&look!==word)return empty('filtered');
        look=word;filter=true;
      }else{
        if(stats.sounds&&raw!=='3d')spoken.push(raw);
        if(stop.has(raw))continue;
        const parts=compound(raw);
        if(parts){tokens.add(parts[0]);tokens.add(parts[1]);continue}
        if(!index.has(word)){
          const umlaut=normal(raw.replace(/([aou])e/g,'$1'));
          if(index.has(umlaut))word=umlaut;
          else if(raw.endsWith('s')){
            const singular=normal(raw.slice(0,-1));
            if(index.has(singular))word=singular;
          }
        }
        tokens.add(word);
      }
    }
    const audio=stats.sounds&&(!type||type==='sound')?soundTerms(spoken.join(' ')):null;
    const result=[];
    if(!tokens.size){
      if(query&&!filter)return empty('unknown');
      const list=sort==='relevance'?browse:browse.filter(id=>eligible(docs[id])).sort(sorter);
      for(const id of list)if(sort!=='relevance'||eligible(docs[id])){
        result.push(present(docs[id].hit,1+docs[id].prior));
        if(result.length===limit)break;
      }
      return result.length?result:empty('filtered');
    }
    const candidates=[],touched=[];
    const subject=modifiers.size+1;
    const complete=subject*(1+Math.max(tokens.size,audio?.size||0));
    let best=0,blocked=false;
    function rank(set,prefix){
      let target=0;
      for(const word of set)target+=modifiers.has(word)?1:subject;
      const minimum=strict?target:target>=subject?subject:1;
      for(const word of set){
        let p=index.get(prefix+word);
        if(p===undefined)continue;
        const value=modifiers.has(word)?1:subject;
        const end=p+1+table[p];
        while(++p<end){
          const packed=table[p];
          const id=Math.floor(packed/256);
          if(!scores[id]){
            if(!eligible(docs[id])){blocked||=value>=subject||target<subject;continue}
            touched.push(id);
          }
          scores[id]+=128+(packed&255);
          const n=covered[id]+=value;
          if(n<minimum)continue;
          let quality=n+(n===target?complete:0);
          if(set.size===1&&(packed&255)>=32)quality+=.5;
          if(quality>best){candidates.length=0;best=quality}
          if(quality===best)candidates.push(id);
        }
      }
    }
    if(type!=='sound')rank(tokens,'');
    if(audio)rank(audio,':');
    candidates.sort(sorter);
    for(let i=0;i<limit&&i<candidates.length;i++){
      const id=candidates[i];
      result.push(present(docs[id].hit,scores[id]+docs[id].prior));
    }
    for(const id of touched)scores[id]=covered[id]=0;
    if(!result.length)return empty(blocked?'filtered':'unknown',type==='sound'&&audio||tokens);
    if(report){
      const id=candidates[0],sound=result[0].kind==='sound';
      for(const word of sound?audio:tokens){
        let p=index.get(sound?':'+word:word),found=false;
        if(p!==undefined){
          const end=p+table[p];
          while(++p<=end){
            const entry=Math.floor(table[p]/256);
            if(entry>=id){found=entry===id;break}
          }
        }
        (found?report.matched:report.ignored).push(word);
      }
      if(report.ignored.length)report.reason='partial';
    }
    return result;
  }
  function listCategories(kind){
    const fmt=m=>[...m.entries()].map(([category,count])=>({category,count})).sort((a,b)=>b.count-a.count||a.category.localeCompare(b.category));
    if(kind==='model')return {models:fmt(catCounts.models)};
    if(kind==='material')return {materials:fmt(catCounts.materials)};
    if(kind==='sound')return {sounds:fmt(catCounts.sounds)};
    return {models:fmt(catCounts.models),materials:fmt(catCounts.materials),sounds:fmt(catCounts.sounds)};
  }
  return {
    search(query,options){return find(query,options)},
    explain(query,options){
      const report={matched:[],ignored:[]};
      report.hits=find(query,options,report);
      return report;
    },
    categories(kind){return listCategories(kind)},
    get(key){
      const doc=docs[keys.get(key)];
      if(!doc)return null;
      const geo=boundsSummary(doc.row.bounds);
      return {...doc.row,key:doc.hit.key,kind:doc.hit.kind,title:doc.hit.title,category:doc.hit.category,...(geo?{geometrySummary:geo}:{})};
    },
    stats:()=>({...stats})
  };
}
