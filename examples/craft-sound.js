import {AudioQueue,audioTargets,tonePulse} from '../engine/audio-controls.js';
import {noiseBuffer} from '../engine/audio-buffers.js';

// A tiny original late-night programme. Schedule by the audio clock so an
// expensive geometry edit need not restart a note or drift with the frame rate.
/** @type {[number,number[]][]} */
const stations=[
  [88.8,[0,3,7,10,7,3,2,7,0,3,7,12,10,7,3,2]],
  [94.5,[0,7,3,10,5,8,7,3,-2,3,5,10,7,3,5,-2]],
  [98.6,[7,10,14,12,10,5,0,3,5,7,10,15,14,7,5,3]],
  [106.3,[0,12,7,10,5,12,8,10,3,14,8,7,5,10,7,3]]
];
export function radioSound(){
  let ctx,bus,carrier,hiss,noise,queue,target,enabled=false,active=true,disposed=false;
  let channel=2,mhz=98.6,beat=0;
  function level(gain,value,time=.028){target(gain.gain,value,time)}
  function tune(value){
    mhz=value;
    channel=0;
    for(let i=1;i<stations.length;i++)if(Math.abs(mhz-stations[i][0])<Math.abs(mhz-stations[channel][0]))channel=i;
    const strength=Math.exp(-((mhz-stations[channel][0])**2)*1.17);
    if(ctx){level(carrier,.009+.23*strength);level(hiss,.006+.102*(1-strength))}
    return strength
  }
  function schedule(when){
    const f=146.83*2**((stations[channel][1][beat]+channel)/12);
    tonePulse(carrier,f*2,when,1.14,.37);
    tonePulse(carrier,f*4.006,when,.39,.093,'triangle');
    if(beat%4===0)tonePulse(carrier,beat===8?130.8:110,when,1.6,.59,'triangle');
    const seconds=beat%2?.226:.372;beat=(beat+1)%16;
    return seconds
  }
  function sync(){
    if(!ctx||disposed)return;
    if(enabled&&active){
      ctx.resume().catch(()=>{});level(bus,.56);queue.start()
    }else{
      queue.stop();level(bus,0,.01);ctx.suspend().catch(()=>{})
    }
  }
  function open(){
    ctx=new AudioContext();target=audioTargets(ctx);queue=new AudioQueue(ctx,schedule);
    bus=ctx.createGain();bus.gain.value=0;bus.connect(ctx.destination);
    const filter=ctx.createBiquadFilter();filter.type='lowpass';filter.frequency.value=2650;filter.connect(bus);
    carrier=ctx.createGain();carrier.connect(filter);hiss=ctx.createGain();hiss.connect(filter);
    noise=ctx.createBufferSource();noise.buffer=noiseBuffer(ctx);noise.loop=true;noise.connect(hiss);noise.start();
    tune(mhz)
  }
  return {
    toggle(){
      if(disposed||!globalThis.AudioContext)return false;
      if(!ctx)open();
      enabled=!enabled;sync();return enabled
    },
    tune,
    click(){
      if(!enabled||!active||disposed)return;
      const t=ctx.currentTime;
      tonePulse(bus,626,t,.047,.09,'triangle');tonePulse(bus,152,t+.011,.066,.094)
    },
    active(flag){active=flag;sync()},
    report(){return {enabled,channel:stations[channel][0],mhz,state:ctx?.state??'silent'}},
    dispose(){if(disposed)return;disposed=true;queue?.dispose();noise?.stop();ctx?.close().catch(()=>{})}
  }
}
