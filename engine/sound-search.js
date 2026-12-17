// Deterministic vocabulary over the catalog's tags (normalizes on-disk shelf tags to English concepts).
// Fold complete terms only. "air" must never match "stairs".
const ignore=new Set('a an am at by for from in into of on out the to with and or'.split(' '));
const words=new Map();
for(const line of [
  'step steps footstep footsteps schritt schritte schritten fussschritt fussschritte fussstapfen tritt tritte',
  'wood holz holzern holzerne holzboden holzdielen parkett wooden floorboards',
  'grass gras rasen', 'gravel kies schotter', 'concrete beton', 'snow schnee',
  'water wasser', 'rain regen regenfall', 'window fenster fensterscheibe',
  'leaves leaf laub blatt blatter blaetter blattern blaettern', 'forest wald walde',
  'birds bird vogel vogelstimmen vogelrufe vogelgezwitscher vogelgesang voegel birdsong',
  'rush stromt stroemt stromend stromendes stroemendes stromung stroemung rushing',
  'wind windig', 'waves wellen welle', 'ocean meer sea', 'night nachts nacht',
  'traffic verkehr', 'city stadt stadtisch', 'thunder donner gewitter',
  'engine engines motor', 'car cars auto autos pkw', 'start starts starting starten startet',
  'idle idling leerlauf', 'stop stops stopping abstellen',
  'door doors tur turen tuer tueren', 'open opens opening offnen oeffnen offnet oeffnet',
  'close closes closing schliessen schliesst zufallen', 'creak creaking knarren knarrt knarrend knarrende',
  'ambient ambience atmosphare atmosphaere atmo umgebung', 'weather wetter',
  'vehicles fahrzeuge fahrzeug', 'machinery maschinen machine maschine mechanical mechanisch factory generator',
  'industrial industrie', 'objects gegenstande', 'impacts impact aufprall crash smash collapse slam',
  'metal metall clang clash clank', 'heavy schwer deep dumpf',
  'pneumatic hydraulic druckluft', 'hiss zischen', 'valve ventil',
  'rattle clatter chain chains klappern rattern scheppern',
  'press stamping stamp punch hammer'
]){
  const [word,...forms]=line.split(' ');
  for(const form of forms)words.set(form,word);
}
const expand=new Map([
  ['stadtverkehr','city traffic'],['strassenverkehr','street traffic'],['waldvogel','forest birds'],
  ['regentropfen','rain drops'],['wasserrauschen','water rush'],['wasserspritzer','water splash'],['autotur','car door'],
  ['autotuer','car door'],['automotor','car engine'],['motorstart','engine start'],
  ['turknarren','door creak'],['tuerknarren','door creak'],['meeresrauschen','ocean waves'],
  ['stamping','machinery metal'],['press','machinery impact'],['hydraulic','pneumatic air'],
  ['chains','metal rattle'],['chain','metal rattle'],['collapse','heavy impact']
]);
export function soundTerms(s){
  if(typeof s!=='string')throw TypeError('Expected a sound search string');
  const tokens=s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu,'').replace(/\u00df/g,'ss')
    .replace(/\bgeht (auf|zu)\b/g,(_,x)=>x==='auf'?'open':'close').match(/[\p{L}\p{N}]+/gu)??[];
  const result=new Set();
  for(const token of tokens){
    if(ignore.has(token))continue;
    const pair=expand.get(token);
    if(pair)for(const part of pair.split(' '))result.add(words.get(part)??part);
    else result.add(words.get(token)??token);
  }
  return result;
}
function index(row){
  const tokens=new Map();
  for(const [text,score] of [[row.category,1],[row.tags.join(' '),2],[row.title,3],[row.id,5]]){
    for(const word of soundTerms(text))tokens.set(word,score);
  }
  return {row,tokens};
}
const positive=n=>Number.isSafeInteger(n)&&n>0;
const text=s=>typeof s==='string'&&s.trim().length>0;
function entry(raw,i){
  const {id,file,title=id,category='sfx',tags=[],loop=false,rate,channels,duration,bytes}=raw??{};
  if(typeof id!=='string'||!/^[a-z0-9][a-z0-9_-]*$/.test(id)||typeof file!=='string'||
    !/^[a-z0-9][a-z0-9_-]*\.(wav|mp3|ogg|opus|m4a|flac|webm)$/.test(file)||!file.startsWith(id+'.'))
    throw TypeError('Invalid sound entries['+i+']. Expected a local file named id.wav, id.mp3 or similar');
  if(!text(title)||!text(category)||!Array.isArray(tags)||!tags.every(text)||typeof loop!=='boolean'||
    !positive(rate)||!positive(channels)||channels>32||!positive(bytes)||!Number.isFinite(duration)||duration<=0||
    !positive(Math.round(rate*duration)*channels*4))
    throw TypeError('Invalid metadata for '+id+'. Check title, category, tags, loop, rate, channels, duration and bytes');
  return Object.freeze({...raw,title,category,loop,tags:Object.freeze([...tags])});
}
// Undo decimal rounding of catalog durations before sample-rate conversion.
export function estimateSound(e,hz=48000){
  if(!positive(hz))throw RangeError('Expected a sample rate in Hz');
  if(!positive(e?.rate)||!positive(e.channels)||!Number.isFinite(e.duration))throw TypeError('Expected sound rate, channels and duration');
  const sourceFrames=Math.round(e.duration*e.rate);
  const bytes=Math.ceil(sourceFrames*hz/e.rate)*e.channels*4;
  if(!positive(bytes))throw RangeError('Decoded sound size out of range');
  return bytes;
}

export function indexSounds(entries){
  const rows=new Map();
  let i=0,rank;
  for(const raw of entries){
    const row=entry(raw,i++);
    if(rows.has(row.id))throw TypeError('Duplicate sound id '+row.id);
    rows.set(row.id,row);
  }
  function get(id){
    if(typeof id!=='string')throw TypeError('Expected a sound id');
    const key=id.replace(/^sound\//,'');
    const row=rows.get(key);
    if(row)return row;
    const hints=search(key,{limit:3}).map(e=>e.id);
    throw RangeError('Unknown sound '+id+(hints.length?'. Try '+hints.join(', '):'. Use sounds.search(query)'));
  }
  function search(query='',{limit=12,category,loop,maxBytes,maxMemory,maxDuration,rate=48000}={}){
    if(!positive(rate)||typeof query!=='string'||!Number.isSafeInteger(limit)||limit<0||category!==undefined&&!text(category)||
      loop!==undefined&&typeof loop!=='boolean'||[maxBytes,maxMemory,maxDuration].some(x=>x!==undefined&&!(Number.isFinite(x)&&x>=0)))
      throw TypeError('Invalid sound search or filters');
    if(!limit)return [];
    const key=query.trim().toLowerCase().replace(/^sound\//,'');
    const match=soundTerms(key);
    // Browsing by category or duration needs no vocabulary index.
    const candidates=match.size?(rank??=Array.from(rows.values(),index)):rows.values();
    const hits=[];
    outer:for(const hit of candidates){
      const row=match.size?hit.row:hit;
      if(category!==undefined&&row.category!==category||loop!==undefined&&row.loop!==loop||
        row.bytes>maxBytes||row.duration>maxDuration||maxMemory!==undefined&&estimateSound(row,rate)>maxMemory)continue;
      let score=0;
      if(row.id===key)score=Infinity;
      else{
        if(key&&!match.size)continue;
        for(const term of match){
          const n=hit.tokens.get(term);
          if(!n)continue outer;
          score+=n;
        }
      }
      hits.push({row,score});
    }
    hits.sort((a,b)=>b.score-a.score||(match.size?a.row.id.length-b.row.id.length:0)||
      (a.row.id===b.row.id?0:a.row.id<b.row.id?-1:1));
    return hits.slice(0,limit).map(hit=>hit.row);
  }
  return Object.freeze({get size(){return rows.size},get entries(){return new Map(rows)},get,search});
}
