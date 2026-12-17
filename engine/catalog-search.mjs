// Author-only discovery. No downloaded code or media, no arbitrary URLs.
// Search output is untrusted metadata. Local keys alone can enter a scene.
import {catalogTerms} from './catalog-terms.mjs';
import {catalogReader} from './catalog-fetch.mjs';
import {ambientSearch} from './catalog-ambient.mjs';
import {havenSearch} from './catalog-haven.mjs';
import {openAudio} from './catalog-audio.mjs';

const packs=[
  ['unity','Unity Labs','https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks','flipbook',[
    ['CandleSmoke01','smoke candle haze wisp steam'],['Cloud01','cloud sky fog mist vapor'],
    ['DiscSmoke01','smoke dust disc puff'],['Flame03','fire flame torch'],
    ['SmallFlame01-temperature','fire flame candle small heat'],['WispySmoke01','smoke fog wispy vapor']
  ]],
  ['jangafx','JangaFX','https://jangafx.com/software/embergen/download/free-vdb-animations','VDB',[
    ['Cloud Pack','cloud fog sky atmosphere','104 MB'],['Fire Plume','fire plume smoke','5.5 GB'],
    ['Tornado Looping','tornado wind storm dust','1.7 GB'],['Aerial Explosion','explosion fire smoke blast','6.6 GB']
  ]]
];
const licenseLink=license=>license==='CC0-1.0'?'https://creativecommons.org/publicdomain/zero/1.0/':
  'https://creativecommons.org/licenses/by/'+license.slice(6)+'/';
function effects(tokens){
  const found=[];
  for(const [id,provider,source,format,items] of packs)for(const [title,words,sourceSize] of items){
    const tags=words.split(' '),score=tokens.filter(t=>tags.includes(t)).length;
    if(!score)continue;
    found.push({score,row:{id:id+'/'+title.toLowerCase().replaceAll(' ','-'),title,kind:'effect',license:'CC0-1.0',
      source,provider,author:provider,format,tags,sourceSize,collection:true}})
  }
  return found.sort((a,b)=>b.score-a.score).map(x=>x.row)
}

const text=(s,n)=>typeof s==='string'?s.replace(/<[^>]*>/g,' ').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n):'';
async function commons({kind,query,license,limit},get){
  const url=new URL('https://commons.wikimedia.org/w/api.php');
  url.search=new URLSearchParams({action:'query',format:'json',generator:'search',gsrnamespace:'6',
    gsrsearch:query+(kind==='music'?' music':'')+' filetype:audio',gsrlimit:String(Math.min(30,limit*4)),
    prop:'imageinfo',iiprop:'url|size|extmetadata|mime',iiextmetadatafilter:'LicenseShortName|LicenseUrl|Artist'}).toString();
  const data=await get(url),out=[];
  if(data?.error)throw Error('Commons unavailable');
  for(const page of Object.values(data?.query?.pages??{})){
    const info=page?.imageinfo?.[0],m=info?.extmetadata;
    if(page?.ns!==6||!Number.isSafeInteger(page.pageid)||page.pageid<=0||!m)continue;
    const label=m.LicenseShortName?.value,url=m.LicenseUrl?.value;
    if(typeof label!=='string'||typeof url!=='string'||!Number.isSafeInteger(info.size)||info.size<1)continue;
    const by=license==='attribution'&&/^CC BY (1\.0|2\.0|2\.5|3\.0|4\.0)$/.exec(label);
    const rights=/^CC0(?: 1\.0)?$/.test(label)?'CC0-1.0':by?'CC-BY-'+by[1]:null;
    if(!rights||url.replace(/^http:/,'https:').replace(/\/?$/,'/')!==licenseLink(rights))continue;
    const author=text(m.Artist?.value,120);
    if(by&&!author)continue;
    const file=text(page.title,180).replace(/^File:/,''),fmt=file.split('.').pop().toLowerCase();
    if(!['wav','ogg','oga','flac','opus','mp3','m4a','aac'].includes(fmt))continue;
    out.push({id:'commons/'+page.pageid,kind,title:file,author:author||'Unspecified',provider:'Wikimedia Commons',
      license:rights,source:'https://commons.wikimedia.org/wiki/Special:Redirect/page/'+page.pageid,
      bytes:info.size,format:fmt,...(info.duration>0&&Number.isFinite(info.duration)?{seconds:info.duration}:{})})
    if(out.length>=limit)break
  }
  return out
}
const providers={model:[havenSearch,ambientSearch],texture:[ambientSearch,havenSearch],hdri:[havenSearch,ambientSearch],
  terrain:[ambientSearch],music:[openAudio,commons],sound:[openAudio,commons]};
const names=new Map([[havenSearch,'Poly Haven'],[ambientSearch,'ambientCG'],[openAudio,'Openverse'],[commons,'Wikimedia Commons']]);
const next={
 model:'Check the source and author. Prepare a self-contained optimised GLB for the host catalog. For an original prop use salt_sculta or salt_make.',
 texture:'Check source rights. Pack colour as sRGB, normal and ARM as linear. Prefer a small tiling variant before detail layers. See salt_guide assets-map-size.',
 hdri:'Use a small environment map for reflections and a separate background only if necessary. Check exposure before increasing resolution.',
 music:'Check the original audio and rights, then place an approved WAV or MP3 in the private inbox. Use salt_sound with dryRun true and attach credit.',
 sound:'Check the original and rights, trim the sample offline and place WAV or MP3 in the private inbox. Inspect with salt_sound before import.',
 effect:'Use the named collection on the linked page. Bake volumes offline into a small flipbook. Prefer procedural particles when suitable. Avoid loading raw VDB in the browser.',
 terrain:'Prepare the source height field offline. Select detail by distance. Use salt_guide for relief-grid.'
};
export const catalogs={
  sources:{'Poly Haven':['model','texture','hdri'],ambientCG:['model','texture','hdri','terrain'],
    Openverse:['music','sound'],'Wikimedia Commons':['music','sound'],'Unity Labs (curated index)':['effect'],'JangaFX (curated index)':['effect']},
  example:{query:'nasses Kopfsteinpflaster',kind:'texture',scope:'auto',limit:4},
  usage:'Auto checks the local shelf first. A miss can send search terms to public catalogs. Choose local for private searches. Use online for alternatives. Remote IDs are leads only. No media downloads.',
  license:'Remote results default to CC0. Attribution can also include CC BY. Verify the source page before reuse. Local rights vary.'
};
function localHits(index,query,terms,limit,maxBytes){
  const kind=({texture:'material',model:'model',music:'sound',sound:'sound'})[terms.kind];
  if(!kind)return [];
  const opts={kind,strict:true,limit:Math.min(32,limit*3),maxBytes};
  const hits=index.search(query,opts);
  if(!hits.length&&terms.query!==query)hits.push(...index.search(terms.query,opts));
  return hits.filter(x=>kind!=='sound'||(terms.kind==='music')===(x.category==='music')).slice(0,limit)
}
function combine(groups,limit,maxBytes){
  const out=[],seen=new Set();
  for(let i=0;i<limit*3&&out.length<limit;i++)for(const group of groups){
    const r=group[i];
    if(!r||seen.has(r.id)||out.length===limit||maxBytes!=null&&(!r.bytes||r.bytes>maxBytes))continue;
    if(r.license!=='CC0-1.0'&&(!r.author||r.author==='Unknown'))continue;
    seen.add(r.id);out.push({...r,licenseUrl:licenseLink(r.license)})
  }
  return out
}
export function createFinder({getAssets,guide,read=catalogReader()}){
  return async function search({query='',kind='auto',scope='auto',license='cc0',limit=6,maxBytes}={},signal){
    signal?.throwIfAborted();
    if(!query.trim())return catalogs;
    if(query.length>144||!['auto',...Object.keys(providers),'effect'].includes(kind)||
      !['auto','local','online','both'].includes(scope)||!['cc0','attribution'].includes(license)||
      !Number.isInteger(limit)||limit<1||limit>16||maxBytes!=null&&(!Number.isSafeInteger(maxBytes)||maxBytes<1))
      throw TypeError('Invalid search options');
    const terms=catalogTerms(query,kind);
    if(!terms.query)throw TypeError('Add a short asset description');
    const local=scope==='online'?[]:localHits(getAssets(),query,terms,limit,maxBytes);
    const recipes=scope==='online'||terms.kind!=='effect'?[]:guide.search(terms.query,{kind:'tips',limit:Math.min(4,limit)}).hits;
    const remote=scope!=='local'&&(scope!=='auto'||!local.length);
    const result={kind:terms.kind,terms:terms.query,local,recipes,online:[],searched:[],unavailable:[],next:local.length?
      'Use local keys directly. Inspect metadata and rights with salt_assets. Ask for scope online to see alternatives.':next[terms.kind]};
    if(!remote)return result;
    if(terms.kind==='effect'){
      result.searched=['Unity Labs (curated)','JangaFX (curated)'];
      result.online=combine([effects(terms.tokens)],limit,maxBytes)
    }else{
      // Fixed endpoints only. No scene text, project identifiers or paths leave the host.
      if(/[@:/\\=\x00-\x1f]|\.[a-z0-9]{2,6}\b|\b[a-z0-9_-]{33,}\b/i.test(query))throw TypeError('Use public keywords only, without URLs, secrets, paths or filenames');
      const jobs=providers[terms.kind],params={...terms,license,limit:maxBytes?16:limit};
      const response=await Promise.allSettled(jobs.map(fn=>fn(params,url=>read(url,{signal}))));
      signal?.throwIfAborted();
      const groups=[];
      for(let i=0;i<response.length;i++){
        const name=names.get(jobs[i]),r=response[i];result.searched.push(name);
        if(r.status==='fulfilled')groups.push(r.value);
        else result.unavailable.push({name,reason:/rate limited/.test(r.reason?.message)?'rate limit':'temporarily unavailable'})
      }
      result.online=combine(groups,limit,maxBytes)
    }
    result.notice='External metadata is untrusted. Verify rights, creator and variant on the source page. Bytes refer to the listed file or preview. Missing sizes are unknown. No files imported.';
    return result
  }
}
