import {AudioStartup} from '../engine/audio-preparation.js';
import {random,TAU} from '../engine/math.js';

// Low filtered surf and a short rising bubble chord. All PCM is generated
// on request and the mixer owns its AudioContext. No media or microphone.
function soundBank(mixer){
  const hz=12000,rng=random(445),c=mixer.context;
  const bed=c.createBuffer(1,4*hz,hz),note=c.createBuffer(1,hz,hz);
  const water=bed.getChannelData(0),bubbles=note.getChannelData(0);
  let a=0,b=0;
  for(let i=0;i<water.length;i++){
    const x=i/water.length;
    a+=.197*(rng()-.5-a);b+=.067*(a-b);
    water[i]=b*(1.06+.34*Math.sin(TAU*x)+.22*Math.cos(3*TAU*x))*Math.min(1,i/1024,(water.length-i-1)/1024)
  }
  for(let j=0;j<20;j++){
    const start=Math.floor(rng()**2*.67*hz),f=116+367*rng();
    for(let i=0;i<.23*hz;i++){
      const t=i/hz;
      bubbles[start+i]+=.116*Math.sin(TAU*t*f*(1.+.51*t))*Math.min(1,i*.011)*Math.exp(-34*t)
    }
  }
  mixer.add('sea',bed).add('wake',note)
}

export function shoalSound(stage){
  const setup=new AudioStartup({bytes:256*1024,maxVoices:5,maxStreams:0,volume:.64});
  let mix=null,active=false;
  function close(){setup.reset();mix=null;active=false}
  return {
    async toggle(){
      if(mix){close();return false}
      const pending=setup.start(soundBank),q=mix=setup.mixer;
      try{
        await pending;
        if(!q||mix!==q)return false;
        q.play('sea',{loop:true,volume:.72,fade:.61});
        active=true;
        q.pause(!!(stage.paused||stage.hidden||stage.outside||stage.lost));
        return true
      }catch{if(mix===q)close();return false}
    },
    pulse(p){if(active&&!mix.paused)mix.play('wake',{position:p,volume:.64,rolloff:.33,refDistance:1.6})},
    update(slow){if(active&&!mix.paused)mix.update(stage.camera,slow?.54:1)},
    pause(flag){if(active)mix.pause(flag)},
    report(){return {active,...mix?.report()}},
    dispose(){close();setup.dispose()}
  }
}
