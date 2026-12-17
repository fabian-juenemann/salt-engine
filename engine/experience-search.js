// Deterministic offline full-text search for English showcase metadata rows.
const STOP = new Set("the a an and or of to in on into for with by at from is are be as this that".split(" "));
const SYN_RAW = [
  "water|ocean sea|river stream|wave waves|rain|snow|storm|weather",
  "light lights lighting|shadow shadows|fog mist haze|cloud clouds|sky atmosphere",
  "fire flame|smoke|dust|particle particles|terrain landscape|ground floor|forest|world",
  "tree trees|island|grass foliage vegetation|physics|cloth fabric|collision|camera",
  "destruction fracture demolition shatter|dof depth|sharp sharpness|blur|motion|refraction",
  "reflection reflections mirror|glass|ice|surface|metal|skin|texture textures material materials",
  "post postprocessing|audio sound|music|color colour grading|reverb echo|ai|map",
  "crowd school flock boids|menu ui hud|pathfinding navigation|character figure|skeleton rig|city",
  "building buildings|street road|vehicle car|day|night|sun|star stars|time cycle|performance optimization",
  "trail trails|mountain mountains|procedural|volumetric|realtime|effect effects vfx|glow bloom|occlusion ao ssao",
  "caption captions subtitle subtitles|story narrative cinema cinematic cutscene director|portal doorway"
].join("|");
const fields=[['id',6],['title',5],['tags',4],['modules',3],['summary',2],['example',1]];
function words(text){
  return String(text??'').toLowerCase().replaceAll('\u00e4','ae').replaceAll('\u00f6','oe')
    .replaceAll('\u00fc','ue').replaceAll('\u00df','ss').normalize('NFD').replace(/[\u0300-\u036f]/g,'').match(/[a-z0-9]+/g)??[];
}
const short=xs=>Array.from(new Set(xs));
export function indexExperiences(rows){
  const synonyms=new Map();
  for(const entry of SYN_RAW.split('|')){
    const parts=words(entry);
    for(const word of parts)synonyms.set(word,parts);
  }
  const exact=new Map();
  const index=rows.map(row=>{
    if(!row?.id||!row.title||!row.summary||exact.has(row.id))throw new TypeError('Invalid or duplicate experience');
    const terms=new Map();
    for(const [key,weight] of fields)for(const token of words(row[key])){
      if(!terms.has(token))terms.set(token,weight);
    }
    const hit=Object.freeze({id:row.id,title:row.title,summary:row.summary});
    exact.set(row.id,hit);
    return {hit,terms};
  });
  function rank(terms,word){
    if(terms.has(word))return terms.get(word);
    let best=0;
    for(const s of synonyms.get(word)??[])best=Math.max(best,(terms.get(s)??0)*.85);
    if(word.length>=4)for(const [token,w] of terms){
      if(token.startsWith(word)||(word.startsWith(token)&&token.length>=4))best=Math.max(best,w*.66);
    }
    return best;
  }
  function search(query='',{limit=8,offset=0}={}){
    if(typeof query!=='string'||query.length>256)throw new TypeError('Expected up to 256 characters');
    if(!Number.isSafeInteger(limit)||!Number.isSafeInteger(offset)||limit<1||limit>64||offset<0)throw new RangeError('Invalid page');
    const tokens=short(words(query)).filter(w=>!STOP.has(w));
    const key=query.trim().toLowerCase();
    const scored=[];
    for(const {hit,terms} of index){
      let score=key===hit.id?1000:0;
      for(const token of tokens){const value=rank(terms,token);if(value)score+=value+1}
      if(score||!tokens.length)scored.push({score,hit});
    }
    scored.sort((a,b)=>b.score-a.score);
    const total=scored.length,next=offset+limit<total?offset+limit:null;
    return {total,offset,next,hits:scored.slice(offset,offset+limit).map(r=>r.hit)};
  }
  return {search,get:id=>exact.get(id)??null};
}
