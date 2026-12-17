// Split the monitoring branch only. An existing output keeps its routing.
export class AudioScope{
  #source;#split;#frame;#bins;#decay;#last;#paused=false;#silent=true;
  constructor(source,{channels=2,fftSize=512,decay=.87}={}){
    if(!Number.isInteger(channels)||channels<1||channels>32)throw RangeError('Expected 1 to 32 channels');
    if(!Number.isInteger(fftSize)||fftSize<32||fftSize>32768||(fftSize&(fftSize-1)))throw RangeError('Expected a power of two from 32 to 32768');
    if(!Number.isFinite(decay)||decay<0||decay>1)throw RangeError('Expected decay from zero to one');
    const ctx=source.context,split=ctx.createChannelSplitter(channels);
    this.analysers=[];
    try{
      for(let i=0;i<channels;i++){
        const tap=ctx.createAnalyser();
        tap.fftSize=fftSize;split.connect(tap,i);this.analysers.push(tap)
      }
      source.connect(split)
    }catch(error){split.disconnect();throw error}
    this.#source=source;this.#split=split;this.#decay=decay
  }
  get paused(){return this.#paused}
  #silence(){
    if(this.#silent)return;
    this.#silent=true;this.#last=undefined;
    this.#frame.energy=0;this.#frame.levels.fill(0);this.#bins?.fill(0);
    for(const a of this.#frame.wave)a.fill(0)
  }
  pause(flag=true){
    if(!this.#source)throw Error('AudioScope disposed');
    if(typeof flag!=='boolean')throw TypeError('Expected boolean pause flag');
    if(flag===this.#paused)return this;
    if(flag){
      this.#source.disconnect(this.#split);this.#silence()
    }else this.#source.connect(this.#split);
    this.#paused=flag;
    return this
  }
  read(channel,dt){
    const taps=this.analysers;
    if(!this.#source)throw Error('AudioScope disposed');
    if(channel!==undefined&&(!Number.isInteger(channel)||channel<0||channel>=taps.length))throw RangeError('Unknown spectrum channel');
    if(dt!==undefined&&!Number.isFinite(dt))throw RangeError('Expected finite elapsed seconds');
    const frame=this.#frame??={wave:taps.map(t=>new Float32Array(t.fftSize)),levels:taps.map(()=>0),energy:0};
    frame.spectrum=channel===undefined?undefined:this.#bins??=new Uint8Array(taps[channel].frequencyBinCount);
    const {state,currentTime}=this.#source.context;
    if(this.#paused||state&&state!=='running'){this.#silence();return frame}
    if(channel!==undefined)taps[channel].getByteFrequencyData(frame.spectrum);
    const now=Number.isFinite(currentTime)?currentTime:undefined;
    dt??=this.#last===undefined||now===undefined?1/60:now-this.#last;
    this.#last=now;this.#silent=false;
    const decay=this.#decay**(Math.max(0,dt)*60);
    let peak=0;
    for(let i=0;i<taps.length;i++){
      const a=frame.wave[i];taps[i].getFloatTimeDomainData(a);
      let max=0;
      for(let j=0;j<a.length;j++){
        const v=Math.abs(a[j]);
        if(!Number.isFinite(v))a[j]=0;
        else if(v>max)max=v
      }
      frame.levels[i]=Math.max(max,frame.levels[i]*decay);peak=Math.max(peak,max)
    }
    frame.energy=peak;
    return frame
  }
  dispose(){
    if(!this.#source)return;
    try{if(!this.#paused)this.#source.disconnect(this.#split)}
    catch(e){if(e.name!=='InvalidAccessError')throw e}
    finally{
      this.#split.disconnect();this.analysers.length=0;
      this.#source=this.#split=this.#frame=this.#bins=null
    }
  }
}

// A dB display with a bounded number of distinct layout-independent styles.
export class LevelMeter{
  #style;#floor;#range;#steps;#colors;#warning;#last=-1;#color=-1;
  constructor(element,{floor=-52,ceiling=0,steps=256,colors,warning=-9}={}){
    if(!element?.style)throw TypeError('Expected an element with a style');
    if(!Number.isFinite(floor)||!Number.isFinite(ceiling)||floor>=ceiling||!Number.isFinite(warning))
      throw RangeError('Expected increasing dB limits and a finite warning threshold');
    if(colors&&(!Array.isArray(colors)||colors.length!==3))throw TypeError('Expected three meter colors');
    this.#style=element.style;this.#floor=floor;this.#range=ceiling-floor;
    this.#steps=positive(steps);this.#colors=colors;this.#warning=warning
  }
  update(amplitude){
    const db=amplitude>0?20*Math.log10(amplitude):-Infinity;
    const value=Math.min(1,Math.max(0,(db-this.#floor)/this.#range)),step=Math.round(value*this.#steps);
    if(step!==this.#last){
      this.#last=step;this.#style.transform='scaleX('+step/this.#steps+')'
    }
    if(this.#colors){
      const color=amplitude>=1?2:db>this.#warning?1:0;
      if(this.#color!==color){this.#color=color;this.#style.background=this.#colors[color]}
    }
    return value
  }
}

function positive(n){
  if(!(Number.isSafeInteger(n)&&n>0))throw RangeError('Expected a positive integer');
  return n
}

// Use one sine window for all channels or all strands of a vibrating mesh.
export function sineWindow(size,edge=0){
  if(!(edge>=0&&edge<=1&&Number.isFinite(edge)))throw RangeError('Expected edge gain in [0,1]');
  const weights=new Float64Array(positive(size));
  if(size===1)weights[0]=1;
  else for(let i=0;i<size;i++)weights[i]=edge+(1-edge)*Math.sin(Math.PI*(i/(size-1)));
  return weights
}

export class WaveTrace{
  #x;#window;#origin;#width;#edge;#gain;
  constructor({gain=1,edge=0}={}){
    if(!Number.isFinite(gain)||gain<0)throw RangeError('Expected nonnegative gain');
    if(!Number.isFinite(edge)||edge<0||edge>1)throw RangeError('Expected edge gain in [0,1]');
    this.#gain=gain;this.#edge=edge
  }
  path(ctx,samples,x,baseline,width,radius){
    const n=samples.length;
    if(this.#x?.length!==n){
      this.#window=sineWindow(n,this.#edge);this.#x=new Float64Array(n);this.#width=undefined
    }
    if(this.#width!==width||this.#origin!==x){
      for(let i=0;i<n;i++)this.#x[i]=x+width*(i/Math.max(1,n-1));
      this.#width=width;this.#origin=x
    }
    const gain=this.#gain,weights=this.#window;
    ctx.beginPath();
    for(let i=0;i<n;i++){
      const y=baseline+Math.max(-1,Math.min(1,samples[i]*gain))*weights[i]*radius;
      if(i)ctx.lineTo(this.#x[i],y);else ctx.moveTo(x,y)
    }
  }
}

// Draw a repeated, trimmed or gain-automated preview directly from peak bytes.
export function waveformBars(ctx,peaks,{sourceSeconds,seconds=sourceSeconds,level=1,
  gain=1,step=2,barWidth=1,minimum=0,maximum=1,offsetPixels=0}){
  if(!peaks?.length||!(sourceSeconds>0&&seconds>0&&step>0&&barWidth>0)||
     !Number.isFinite(sourceSeconds+seconds+step+barWidth+gain+minimum+maximum+offsetPixels)||
     gain<0||minimum<0||maximum<0||maximum>1||offsetPixels<0||
     typeof level!=='function'&&!(Number.isFinite(level)&&level>=0))throw RangeError('Invalid waveform parameters');
  const {width,height}=ctx.canvas,center=height*.5;
  if(width/step>1e6)throw RangeError('Too many waveform bars');
  for(let x=0;x<width;x+=step){
    const local=(x+offsetPixels)/width*seconds;
    const v=peaks[Math.floor(local/sourceSeconds*peaks.length)%peaks.length]/255;
    const amplitude=typeof level==='function'?level(local):level;
    if(!Number.isFinite(amplitude)||amplitude<0)throw RangeError('Expected nonnegative waveform level');
    const y=Math.max(minimum,Math.min(maximum,v*gain*Math.sqrt(amplitude))*center);
    ctx.fillRect(x,center-y,barWidth,2*y)
  }
}

// A byte per bin, square-root encoded. Use all channels so an isolated
// transient on the right or an antiphase stereo pair remains visible.
export function waveformPeaks(buffer,size){
  const length=positive(buffer.channels?.[0]?.length??buffer.length);
  const count=positive(buffer.channels?.length??buffer.numberOfChannels),bins=Math.min(positive(size),length);
  const out=new Uint8Array(bins);
  for(let ch=0;ch<count;ch++){
    const a=buffer.channels?buffer.channels[ch]:buffer.getChannelData(ch);
    if(a?.length!==length)throw RangeError('Mismatched channel lengths');
    for(let b=0,left=0;b<bins;b++){
      const end=Math.floor((b+1)*length/bins);
      let peak=0;
      for(;left<end;left++){
        const v=Math.abs(a[left]);if(v>peak&&v!==Infinity)peak=v
      }
      out[b]=Math.max(out[b],Math.min(255,Math.round(255*Math.sqrt(peak))))
    }
  }
  return out
}

export class WaveformCache{
  #rows=new Map();#limit;#capacity;#bytes=0;#captured=0;
  constructor({bytes=256*1024,capacity=256}={}){
    this.#limit=positive(bytes);this.#capacity=positive(capacity)
  }
  get bytes(){return this.#bytes}
  get size(){return this.#rows.size}
  get captured(){return this.#captured}
  #remove(id){
    const entry=this.#rows.get(id);
    this.#bytes-=entry.peaks.length;if(entry.pcm)this.#captured--;
    this.#rows.delete(id)
  }
  #find({id,sha256}){
    if(typeof id!=='string'||!id)throw TypeError('Expected a sound id');
    if(sha256!==undefined&&typeof sha256!=='string')throw TypeError('Expected a string digest');
    const row=this.#rows.get(id);
    if(!row)return;
    if(row.sha256!==sha256){this.#remove(id);return}
    this.#rows.delete(id);this.#rows.set(id,row);
    return row
  }
  #store({id,sha256},peaks,pcm){
    if(this.#rows.has(id))this.#remove(id);
    while(this.size>=this.#capacity||this.#bytes+peaks.length>this.#limit)this.#remove(this.#rows.keys().next().value);
    this.#rows.set(id,{sha256,peaks,pcm});this.#bytes+=peaks.length;if(pcm)this.#captured++;
    return peaks
  }
  hasPCM(row){return !!this.#find(row)?.pcm}
  get(row,preview){
    const hit=this.#find(row);
    if(hit)return hit.peaks;
    // Decode an optional offline thumbnail only when visible and up to date.
    if(!Array.isArray(preview)||preview.length!==2)return;
    const [prefix,data]=preview;
    if(typeof prefix!=='string'||!/^[a-f0-9]{16,64}$/i.test(prefix)||!row.sha256?.startsWith(prefix)||
       typeof data!=='string'||!data.length||data.length>4*Math.ceil(this.#limit/3))return;
    let raw;
    try{raw=atob(data)}catch{return}
    if(!raw.length||raw.length>this.#limit)return;
    return this.#store(row,Uint8Array.from(raw,c=>c.charCodeAt(0)),false)
  }
  capture(row,buffer,size){
    const hit=this.#find(row);
    if(hit?.pcm)return hit.peaks;
    const duration=buffer.duration??buffer.channels?.[0]?.length/buffer.sampleRate;
    const bins=size??Math.min(2400,Math.max(120,Math.round(duration*140)));
    return this.#store(row,waveformPeaks(buffer,Math.min(this.#limit,positive(bins))),true)
  }
  clear(){this.#rows.clear();this.#bytes=this.#captured=0}
}
