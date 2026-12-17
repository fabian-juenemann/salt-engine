import {Vector3} from 'three';
import {Mixer} from '../../engine/audio.js';
import {soundProfile} from '../../engine/soundscape.js';
import {synthesize} from '../../engine/synthesis.js';
import {TAU,clamp,random} from '../../engine/math.js';

// Low drivetrain harmonics and paired wheel impacts. The overlap uses the
// continuation of the same filtered noise to keep the loop seam quiet.
function bogie(c){
  const hz=12000,length=3*hz,cross=1200,noise=random(73);
  const buffer=c.createBuffer(1,length,hz),channel=buffer.getChannelData(0);
  let rail=0,air=0;
  for(let i=0;i<length+cross;i++){
    const t=i/hz,n=noise()-.5;
    rail+=.042*(n-rail);air+=.51*(n-air);
    const rolling=.083*Math.sin(TAU*49*t)+.056*Math.sin(TAU*67*t)+rail*1.25;
    const ring=.15*Math.sin(TAU*328*t)+.067*Math.sin(TAU*598*t);
    const phase=t%.5;
    const pair=Math.exp(-phase*51)+.74*Math.exp(-((phase+.37)%.5)*58);
    const v=rolling+air*.115+pair*(ring+air*.73);
    if(i<length)channel[i]=v;
    else{
      const k=i-length;
      channel[k]=v+(channel[k]-v)*k/cross
    }
  }
  return buffer
}

export function stationAudio(stage,button){
  let mixer=null,rolling=null,on=false,busy=false,closed=false,steps=0;
  let previous=null,lastVolume=-1,lastPitch=-1;
  const engine=new Vector3(),shoe=new Vector3();
  const ambience=soundProfile({material:'tile',shelter:.69,rain:.72,wind:.17,water:.051});
  // Build just the active sounds on opt-in. Keep individual PCM jobs small,
  // with a chance to draw the next frame between jobs.
  const next=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(!closed)));
  const label=()=>{
    button.setAttribute('aria-pressed',String(on));
    button.title=on?'Ton ausschalten':'Ton einschalten';
    button.setAttribute('aria-label',button.title)
  };
  async function sources(){
    const sample=(key,recipe)=>mixer.add(key,synthesize(mixer.context,{seed:157,sampleRate:12800,...recipe}));
    if(!await next())return;
    sample('stone',{kind:'contact',material:'stone'});
    sample('coat',{kind:'contact',material:'cloth',size:.84,strength:.78});
    sample('skid',{kind:'splash',strength:.27});
    if(!await next())return;
    sample('depart',{kind:'cue',voice:'bell',notes:[76,71,73],beats:.5,bpm:97,volume:.51});
    sample('punch',{kind:'contact',material:'metal',volume:.51});
    if(!await next())return;
    sample('whistle',{kind:'tone',frequency:537,endFrequency:522,attack:.157,decay:.238,
      jitter:.024,echo:.27,sustain:.23,sustainLevel:.68,release:.272,volume:.35});
    if(!await next())return;
    sample('rain',{kind:'rain',seconds:1.75,sampleRate:11025,density:.48});
    if(!await next())return;
    sample('wind',{kind:'wind',seconds:2.5,sampleRate:11025});
    if(!await next())return;
    mixer.add('rolling',bogie(mixer.context));
    if(!await next())return;
    mixer.environment(.26);
    for(const key of ['rain','wind'])mixer.play(key,{group:'weather',loop:true,
      volume:ambience[key],occlusion:ambience.weatherOcclusion,fade:.36,priority:2});
    rolling=mixer.play('rolling',{group:'world',position:engine,refDistance:4,rolloff:.57,
      priority:3,loop:true,volume:0,occlusion:.127})
  }
  function bell(){mixer.play('depart',{group:'world',volume:.39,priority:2})}
  stage.onActivity=active=>mixer?.pause(!active||!on);
  button.onclick=async()=>{
    if(busy||closed)return;
    if(mixer){on=!on;mixer.pause(!on||stage.paused||stage.hidden||stage.lost);label();return}
    busy=true;
    try{
      mixer=new Mixer({maxVoices:16,volume:.68});
      if(!await mixer.unlock()){
        if(!closed)throw Error('Sound unavailable');
        return
      }
      if(closed)return;
      await sources();
      if(closed)return;
      on=true;label();bell();
      mixer.pause(stage.paused||stage.hidden||stage.lost||stage.outside)
    }catch{
      if(!closed){
        mixer?.dispose();mixer=null;on=false;
        button.disabled=true;button.title='Ton nicht verfügbar';button.setAttribute('aria-label',button.title)
      }
    }finally{busy=false}
  };
  label();
  return {
    punch(){
      if(on&&!mixer.paused)mixer.play('punch',{volume:.69,pitch:1.55,priority:3})
    },
    update(dt,hall,ride,root){
      if(!on||closed||mixer.paused||dt<=0){previous=null;return}
      const x=hall.train.position.x;
      // Nearest passing bogie. Far beyond the hall its sound tapers away.
      engine.set(clamp(root.position.x,x+.32,x+52),.4,-4.76);
      const volume=(.048+.71*clamp(hall.speed/6))*clamp(1-Math.abs(engine.x-root.position.x)/19);
      const pitch=.611+clamp(hall.speed/8)*.721;
      if(rolling?.active&&Math.abs(lastVolume-volume)>.004){
        rolling.fade(volume,.09);lastVolume=volume
      }
      if(rolling?.active&&Math.abs(lastPitch-pitch)>.009){
        rolling.pitch=pitch;rolling.rate();lastPitch=pitch
      }
      if(previous!==null&&hall.phase>previous&&hall.phase-previous<1.53){
        if(previous<7&&hall.phase>=7)bell();
        if(previous<14.26&&hall.phase>=14.26){
          for(const [pitch,volume] of [[1,.49],[1.505,.19]])
            mixer.play('whistle',{volume,pitch,position:engine,refDistance:4,priority:2})
        }
      }
      previous=hall.phase;
      mixer.update(stage.camera);
      if(ride.cue){
        const position=ride.focus.clone();
        position.y=.07;
        const play=(name,volume,pitch)=>mixer.play(name,{group:'world',position,volume,pitch,refDistance:2.9,priority:2});
        if(ride.cue==='skid')play('skid',.42,1.51);
        if(ride.cue==='landing'){play('coat',.77,.76);play('stone',.23,.54)}
        if(ride.cue==='palm')play('coat',.38,1.24);
        if(ride.cue==='step')play('stone',.28,.97)
      }
      if(ride.impact>0){
        const i=ride.legs[0].phase<ride.legs[1].phase?0:1;
        shoe.copy(ride.legs[i].ground);
        mixer.play(ambience.contact,{group:'world',position:shoe.clone(),refDistance:2.68,
          pitch:ambience.pitch*(++steps%2?.966:1.034),volume:ambience.step*Math.min(1,.81*ride.impact),
          occlusion:ambience.occlusion,priority:1})
      }
    },
    report:()=>({on,ready:!!mixer&&!busy,paused:mixer?.paused,...mixer?.report(),steps}),
    dispose(){
      closed=true;button.onclick=null;
      mixer?.dispose()
    }
  }
}
