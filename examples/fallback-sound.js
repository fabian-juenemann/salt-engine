import {Mixer} from '../engine/audio.js';
import {AudioIdle,fadeVoice} from '../engine/audio-controls.js';
import {Haptics} from '../engine/haptics.js';
import {TAU,clamp,random} from '../engine/math.js';
import {bladeCount} from './fallback-machine.js';

// The sound clock runs at the indicated shaft speed. At 720 rpm a two
// second loop spans exactly 24 revolutions and 24 * bladeCount pulses.
function wind(context){
  const n=context.sampleRate*2,buffer=context.createBuffer(1,n,context.sampleRate);
  const x=buffer.getChannelData(0),rand=random(248);
  let low=0,air=0;
  for(let i=0;i<n;i++){
    const a=24*TAU*i/n,b=bladeCount*a;
    const noise=2*rand()-1;
    low+=.032*(noise-low);air+=.21*(noise-air);
    const rush=(.44*low+.145*air)*(1+.23*Math.cos(a)+.11*Math.sin(b));
    const motor=.049*Math.sin(b+.17*Math.sin(a))+.013*Math.sin(2*b)+.018*Math.cos(4*a);
    x[i]=motor+rush*clamp(Math.min(i,n-1-i)/512)
  }
  return buffer
}
function latch(context){
  const n=Math.floor(.24*context.sampleRate),buffer=context.createBuffer(1,n,context.sampleRate);
  const x=buffer.getChannelData(0),rand=random(809);
  for(let i=0;i<n;i++){
    const t=i/context.sampleRate;
    x[i]=(.21*Math.sin(TAU*312*t)+.065*Math.sin(TAU*954*t))*Math.exp(-34*t)+
      .31*(rand()-.5)*Math.exp(-204*t)+.092*Math.sin(TAU*142*t)*Math.exp(-24*t)
  }
  return buffer
}

// Constructed only from a deliberate press of the sound button. Mixer owns
// the context, the spatial voices and both small, local mono buffers.
export function workshopSound(event,source,withTouch){
  const mixer=new Mixer({volume:.72,maxVoices:4,maxStreams:0,scaledGroups:['motor']});
  const haptics=new Haptics({gamepad:false,gain:.48});
  const idle=new AudioIdle(mixer);
  let voice=null,volume=-1;
  function dispose(){idle.dispose();haptics.dispose();mixer.dispose()}
  try{
    mixer.add('shaft',wind(mixer.context)).add('latch',latch(mixer.context));
    if(withTouch)haptics.enable(event);
    const ready=mixer.unlock();
    return {ready,dispose,
      update(camera,rpm,opened){
        if(mixer.closed)return;
        if(rpm>0){
          idle.wake(!document.hidden);
          mixer.update(camera,Math.max(.09,rpm/720));
          const gain=Math.round((.23+.61*rpm/1800)*(1-.64*opened)*100)/100;
          if(!voice)voice=mixer.play('shaft',{group:'motor',position:source,refDistance:6.3,probe:false,
            loop:true,volume:gain,fade:.16,priority:5});
          else fadeVoice(voice,volume,gain,.045,0);
          volume=gain
        }else if(voice){
          voice.stop(.18);voice=null;idle.rest()
        }else if(!mixer.paused)mixer.update(camera)
      },
      lock(opening=false){
        if(mixer.closed||document.hidden)return;
        idle.wake(!document.hidden);
        mixer.play('latch',{group:'sfx',position:source,refDistance:6.3,probe:false,
          volume:opening?.52:.7,pitch:opening?1.31:.87});
        haptics.impact(opening?2:4,'metal');haptics.frame();
        if(!voice)idle.rest()
      },
      hide(hidden){
        if(hidden||voice)mixer.pause(hidden);
        haptics.pause(hidden)
      },
      report(){
        return {state:mixer.context.state,voices:mixer.report().voices,haptics:haptics.enabled,
          pitch:mixer.scale,paused:mixer.paused}
      }
    }
  }catch(error){dispose();throw error}
}
