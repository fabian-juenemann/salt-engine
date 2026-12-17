// Pure editing and validation for catalog clips. One editor can service
// multiple documents and never opens a URL or creates an audio context.
import {clamp} from './math.js';
import {estimateSound} from './sound-search.js';

const round=n=>Math.round(n*1000)/1000;
const fallback=(value,defaultValue)=>value===undefined?defaultValue:value;
const clipId=/^[a-zA-Z0-9_-]{1,96}$/;
const soundId=/^(sound\/)?[a-z0-9][a-z0-9_-]*$/;
const messages={
  object:'Expected an object',fields:'Unknown field. Allowed',number:'Expected a number in range',
  size:'Expected JSON up to 49152 characters',json:'Invalid JSON',seconds:'Expected duration in seconds',
  lists:'Provide only cues or sounds',tracks:'Expected track count',id:'Expected an id of 1 to 96 letters, digits, _ or -',
  duplicate:'Duplicate clip id',local:'Expected a local sound id',missing:'Unknown catalog recording',
  bytes:'Exceeded decoded PCM budget in bytes',loop:'Expected a boolean loop flag',
  keys:'Expected up to 16 gain keys and one final pan',order:'Key times must increase strictly after zero',
  empty:'Expected gain or pan',pan:'Pan key must be at the end of the clip'
};
export class ScoreImportError extends RangeError{
  constructor(path,issue,detail=''){
    super(path+': '+messages[issue]+(detail!==''?' '+detail:''));
    this.name='ScoreImportError';this.path=path;this.issue=issue;this.detail=String(detail)
  }
}
function fail(path,issue,detail){throw new ScoreImportError(path,issue,detail)}
function fields(value,path,allowed){
  if(!value||typeof value!=='object'||Array.isArray(value))fail(path,'object');
  for(const name of Object.keys(value)){
    if(!allowed.includes(name))fail(path+'.'+name.slice(0,80),'fields',allowed.join(', '))
  }
}
function number(value,path,lo,hi){
  if(!Number.isFinite(value)||value<lo||value>hi)fail(path,'number',lo+' ... '+hi);
  return value
}
function count(total,row,rate){
  if(total.ids.has(row.id))return;
  total.ids.add(row.id);total.pcm+=estimateSound(row,rate);total.bytes+=row.bytes
}
export function trackCost(tracks,catalog,rate=48000){
  const total={bytes:0,pcm:0,ids:new Set()};
  for(const t of tracks)if(!t.muted&&t.gain!==0)count(total,catalog.get(t.sound),rate);
  return total
}

function keyTime(t,key){
  return t.duration===t.originalDuration?key[2]:Math.min(t.duration,Math.max(.001,round(key[0]*t.duration)))
}
function keyGain(t,key){
  return t.gain===t.originalGain?key[3]:Math.min(4,round(key[1]*t.gain))
}
function fadeLimit(track){return track.duration*(track.originalDuration?1:.32)}
const fade=x=>Math.sin(Math.min(1,x)*Math.PI/2);
export function trackLevel(track,t){
  if(t<0||t>=track.duration||track.muted||!track.gain)return 0;
  let volume=track.gain,start=0;
  const curve=track.curve;
  for(let i=0;i<curve?.length;i++){
    const end=keyTime(track,curve[i]);
    while(i+1<curve.length&&keyTime(track,curve[i+1])===end)i++;
    const gain=keyGain(track,curve[i]);
    if(t<end){volume+=(gain-volume)*(t-start)/(end-start);break}
    volume=gain;start=end
  }
  const cap=fadeLimit(track),a=Math.min(cap,track.fadeIn),b=Math.min(cap,track.fadeOut);
  return volume*fade(a?t/a:1)*fade(b?(track.duration-t)/b:1)
}

// One snapshot for an entire drag. Positions and curves are values, so
// no audio nodes or decoded samples enter the bounded undo history.
export class TrackHistory{
  #max;#steps=[];#pending;
  constructor(capacity=32){
    if(!Number.isSafeInteger(capacity)||capacity<1)throw RangeError('Expected a positive history capacity');
    this.#max=capacity
  }
  get length(){return this.#steps.length}
  begin({selected,tracks}){
    this.#pending??={selected,tracks:tracks.map(t=>t.curve?{...t,curve:t.curve.map(k=>[...k])}:{...t})};
    return this
  }
  cancel(){this.#pending=null}
  commit(){
    if(!this.#pending)return false;
    if(this.#steps.length>=this.#max)this.#steps.shift();
    this.#steps.push(this.#pending);this.cancel();return true
  }
  undo(){this.cancel();return this.#steps.pop()}
  clear(){this.cancel();this.#steps.length=0}
}

export class ScoreEditor{
  #seconds;#bytes;#max;
  constructor({seconds=12,bytes=24*1024**2,maxTracks=12}={}){
    this.#seconds=number(seconds,'seconds',.05,86400);
    if(!Number.isSafeInteger(bytes)||bytes<1||bytes>128*1024**2)throw RangeError('Expected a PCM budget up to 128 MiB');
    if(!Number.isInteger(maxTracks)||maxTracks<1||maxTracks>256)throw RangeError('Expected 1 to 256 tracks');
    this.#bytes=bytes;this.#max=maxTracks
  }
  get seconds(){return this.#seconds}
  get bytes(){return this.#bytes}
  get maxTracks(){return this.#max}
  create(row,id,time=0){
    if(typeof id!=='string'||!clipId.test(id))fail('id','id');
    if(!row||typeof row.id!=='string'||!soundId.test(row.id)||!Number.isFinite(row.duration)||row.duration<=0)fail('sound','missing');
    if(!Number.isFinite(time))throw TypeError('Expected finite start time');
    const end=this.#seconds;
    time=clamp(round(time),0,end-.05);
    const left=round(end-time);
    const duration=Math.min(row.loop?end:row.duration,time+left<=end?left:end-time);
    return {id,sound:row.id.replace(/^sound\//,''),title:row.title??row.id,time,duration,gain:.72,pan:0,to:0,loop:!!row.loop,muted:false,
      fadeIn:row.loop?.2:.003,fadeOut:row.loop?.36:.009}
  }
  edit(track,field,value,catalog){
    const row=catalog.get(track.sound),end=this.#seconds;
    if(field!=='muted'&&field!=='loop'&&!Number.isFinite(value))throw TypeError('Expected a finite edit');
    switch(field){
      case 'time':track.time=clamp(round(value),0,end-Math.max(.05,track.duration));break;
      case 'duration':{
        const max=Math.min(track.loop?end:row.duration,end-track.time);
        track.duration=clamp(round(value),Math.min(.05,row.duration,max),max);break
      }
      case 'loop':
        track.loop=!!value;
        if(!value)track.duration=Math.min(track.duration,row.duration);
        break;
      case 'pan':case 'to':track[field]=round(clamp(value,-1,1));break;
      case 'gain':track.gain=value>0?round(clamp(value,.01,1.5)):0;break;
      case 'muted':track.muted=!!value;break;
      default:throw TypeError('Unknown track control')
    }
    return track
  }
  data(tracks,scene=false){
    const cues=[];
    for(const t of tracks){
      if(t.muted||!t.gain)continue;
      if(cues.length===this.#max)fail('$','tracks','0 ... '+this.#max);
      const {id,time,duration,gain,pan,loop}=t,cap=fadeLimit(t);
      const cue={id,sound:'sound/'+t.sound,time,duration,gain,pan,
        fadeIn:Math.min(t.fadeIn,cap),fadeOut:Math.min(t.fadeOut,cap)};
      if(loop)cue.loop=true;
      const keys=[];
      for(const key of t.curve??[]){
        const at=keyTime(t,key),value=keyGain(t,key);
        if(keys.at(-1)?.time===at)keys.at(-1).gain=value;
        else keys.push({time:at,gain:value})
      }
      if(pan!==t.to){
        if(keys.at(-1)?.time!==duration)keys.push({time:duration});
        keys.at(-1).pan=t.to
      }
      if(keys.length)cue.keys=keys;
      cues.push(cue)
    }
    return {duration:this.#seconds,[scene?'sounds':'cues']:cues}
  }
  parse(text,catalog,rate=48000){
    if(typeof text!=='string'||text.length>49152)fail('$','size');
    let doc;
    try{doc=JSON.parse(text)}catch(e){fail('$','json',/position (\d+)/i.exec(e.message)?.[1])}
    fields(doc,'$',['duration','cues','sounds']);
    const end=this.#seconds;
    if(doc.duration!==end)fail('$.duration','seconds',end);
    const field=doc.cues===undefined?'sounds':'cues',source=doc[field];
    if(doc.cues!==undefined&&doc.sounds!==undefined)fail('$.sounds','lists');
    if(!Array.isArray(source)||!source.length||source.length>this.#max)fail('$.'+field,'tracks','1 ... '+this.#max);
    const ids=new Set(),total={bytes:0,pcm:0,ids:new Set()};
    return source.map((c,i)=>{
      const p='$.'+field+'['+i+']';
      fields(c,p,['id','sound','time','duration','gain','pan','loop','fadeIn','fadeOut','keys']);
      const id=fallback(c.id,'cue-'+(i+1));
      if(typeof id!=='string'||!clipId.test(id))fail(p+'.id','id');
      if(ids.has(id))fail(p+'.id','duplicate');
      ids.add(id);
      if(typeof c.sound!=='string'||c.sound.length>120||!soundId.test(c.sound))fail(p+'.sound','local');
      let row;
      try{row=catalog.get(c.sound)}catch{fail(p+'.sound','missing')}
      if(!row)fail(p+'.sound','missing');
      count(total,row,rate);
      if(total.pcm>this.#bytes)fail(p+'.sound','bytes',this.#bytes);
      const loop=fallback(c.loop,false);
      if(typeof loop!=='boolean')fail(p+'.loop','loop');
      const time=number(fallback(c.time,0),p+'.time',0,end-.05);
      const longest=Math.min(end-time,loop?end:row.duration);
      const requested=number(fallback(c.duration,longest),p+'.duration',Math.min(.05,row.duration,longest),longest+1e-8);
      // Preserve exact wire timings that sum to the endpoint despite binary subtraction.
      const duration=time+requested>end||!loop&&requested>row.duration?longest:requested;
      const gain=number(fallback(c.gain,1),p+'.gain',.01,1.5);
      const pan=number(fallback(c.pan,0),p+'.pan',-1,1);
      const fadeIn=Math.min(duration,number(fallback(c.fadeIn,0),p+'.fadeIn',0,requested));
      const fadeOut=Math.min(duration,number(fallback(c.fadeOut,0),p+'.fadeOut',0,requested));
      const keys=fallback(c.keys,[]);
      if(!Array.isArray(keys)||keys.length>17||keys.length===17&&(keys[16]?.pan===undefined||keys[16]?.gain!==undefined))
        fail(p+'.keys','keys');
      let to=pan,last=0;
      const curve=[];
      for(const [j,key] of keys.entries()){
        const q=p+'.keys['+j+']';
        fields(key,q,['time','gain','pan']);
        const at=Math.min(duration,number(key.time,q+'.time',0,requested));
        if(at<=last)fail(q+'.time','order');
        last=at;
        if(key.gain===undefined&&key.pan===undefined)fail(q,'empty');
        if(key.gain!==undefined){
          const amount=number(key.gain,q+'.gain',0,4);
          curve.push([at/duration,amount/gain,at,amount])
        }
        if(key.pan!==undefined){
          if(at!==duration)fail(q+'.pan','pan');
          to=number(key.pan,q+'.pan',-1,1)
        }
      }
      return {id,sound:row.id,title:row.title,time,duration,gain,pan,to,loop,muted:false,fadeIn,fadeOut,
        curve,originalDuration:duration,originalGain:gain}
    })
  }
}
