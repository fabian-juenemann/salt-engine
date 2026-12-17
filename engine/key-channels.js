import {lerp,smooth} from './math.js';

const name=x=>typeof x==='string'&&/^[a-zA-Z][\w-]{0,62}$/.test(x)&&x!=='constructor'&&x!=='prototype';
const number=x=>Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER;
const value=x=>number(x)||Array.isArray(x)&&x.length===3&&number(x[0])&&number(x[1])&&number(x[2]);

// Mixed scalar/vector keys support uniform scale changing into XYZ scale.
export function blendChannel(from,to,fraction,out){
  if(typeof from==='number'&&typeof to==='number')return lerp(from,to,fraction);
  out??=[0,0,0];
  for(let i=0;i<3;i++)out[i]=lerp(typeof from==='number'?from:from[i],typeof to==='number'?to:to[i],fraction);
  return out
}

// Channels borrow read-only keys and reuse one output vector per property.
// A track with several properties only searches for its segment once.
export class KeyChannels{
  #tracks=[];#values=Object.create(null);
  constructor(tracks=[]){
    if(!Array.isArray(tracks)||tracks.length>256)throw RangeError('Expected up to 256 tracks');
    const used=new Set();
    let cells=0;
    this.duration=0;this.looping=false;
    for(const track of tracks){
      const {target,loop=false,ease='linear',keys}=track??{},path='tracks['+this.#tracks.length+']';
      if(!name(target)||typeof loop!=='boolean'||!['linear','smooth'].includes(ease))
        throw TypeError(path+' needs a named target, boolean loop and linear or smooth ease');
      if(!Array.isArray(keys)||keys.length<2||keys.length>4096)throw RangeError(path+' needs 2 to 4096 keys');
      const props=Object.keys(keys[0]??{}).filter(k=>k!=='time');
      if(!props.length||props.length>32||(cells+=props.length*keys.length)>65536)
        throw RangeError(path+' requires 1 to 32 channels and at most 65536 total values');
      for(const k of props){
        const id=target+'/'+k;
        if(!name(k)||used.has(id))throw TypeError(path+' invalid or duplicate channel '+id);
        used.add(id)
      }
      for(let j=0;j<keys.length;j++){
        const point=keys[j],time=point?.time;
        if(!number(time)||(j?time<=keys[j-1].time:time!==0))throw RangeError(path+' times must start at zero and increase');
        if(Object.keys(point).length!==props.length+1||props.some(k=>!Object.hasOwn(point,k)||!value(point[k])))
          throw TypeError(path+'.keys['+j+'] needs matching scalar or XYZ channels')
      }
      const end=keys.at(-1).time;
      this.duration=Math.max(this.duration,end);this.looping||=loop;
      this.#tracks.push({target,loop,ease,keys,props,end,i:1,out:props.map(()=>[0,0,0])})
    }
  }
  sample(seconds,values=this.#values){
    if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Expected nonnegative seconds');
    for(const track of this.#tracks){
      const {target,keys,props,loop,ease,end,out}=track;
      const t=loop?seconds%end:Math.min(seconds,end);
      let i=track.i;
      if(i>1&&t<=keys[i-1].time||t>keys[i].time){
        let lo=1,hi=keys.length-1;
        while(lo<hi){
          const mid=(lo+hi)>>1;
          if(keys[mid].time<t)lo=mid+1;else hi=mid
        }
        track.i=i=lo
      }
      const a=keys[i-1],b=keys[i];
      const f=ease==='smooth'?smooth(a.time,b.time,t):(t-a.time)/(b.time-a.time);
      const row=Object.hasOwn(values,target)?values[target]:(values[target]=Object.create(null));
      for(let j=0;j<props.length;j++){
        const k=props[j];row[k]=blendChannel(a[k],b[k],f,out[j])
      }
    }
    return values
  }
}
