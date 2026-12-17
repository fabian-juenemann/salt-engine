import {Mixer} from '../engine/audio.js';
import {pcmBuffer,registerSounds} from '../engine/audio-preparation.js';
import {renderSound} from '../engine/synthesis.js';
import {random,TAU} from '../engine/math.js';

// Low downstroke followed by the shorter hiss of the trailing feathers.
function beat(){
  const sampleRate=24000,rng=random(521);
  const channel=new Float32Array(sampleRate*.78);
  let low=0,air=0,phase=0;
  for(let i=0;i<channel.length;i++){
    const t=i/channel.length,noise=2*rng()-1;
    const hit=Math.exp(-((t-.35)**2)*31);
    const tail=Math.exp(-((t-.61)**2)*63);
    low+=(noise-low)*.042;
    air+=(noise-air)*(.076+.24*hit);
    phase+=TAU*(53+79*(1.-t)**4)/sampleRate;
    channel[i]=Math.sin(Math.PI*t)*((low*.91+.16*Math.sin(phase))*hit+(air-low)*(.38*hit+.12*tail))
  }
  return {sampleRate,channels:[channel]}
}

export function foundryScore(stage,button,action,flightPosition){
  // Precompute PCM with the other assets. No AudioContext before a user gesture.
  let pcm={
    fire:renderSound({kind:'fire',seconds:4.7,density:.73,seed:2178}),
    draft:renderSound({kind:'wind',seconds:6.1,density:.37,seed:5344}),
    bell:renderSound({kind:'contact',material:'metal',size:2,strength:.65}),
    flight:renderSound({kind:'cue',notes:[[50,57],62,69,[74,81]],bpm:92,beats:.86,voice:'bell'}),
    sweep:beat()
  };
  const events=new AbortController(),canvas=stage.canvas;
  let mixer,enabled=false,chosen=false,visible=true,fire=true,frozen=false,previous=-1;
  let down;
  function show(){
    button.setAttribute('aria-pressed',String(enabled));
    button.title=enabled?'Ton ausschalten':'Ton einschalten';
  }
  function toggle(on){
    chosen=true;
    try{
      if(!mixer){
        mixer=new Mixer({volume:.62,maxVoices:10,wetGroups:['score','sfx']});
        registerSounds(mixer,pcm,{render:pcmBuffer});pcm=null;
        mixer.environment(.63);
        mixer.play('fire',{group:'hearth',position:[0,.95,0],refDistance:4,rolloff:.72,loop:true,volume:.47,fade:.45});
        mixer.play('draft',{group:'room',loop:true,volume:.19,fade:.85});
        mixer.fade('hearth',fire?1:0,0);
      }
      enabled=on;
      if(!enabled){mixer.stopGroup('sfx');mixer.stopGroup('score')}
      mixer.mute(!enabled);
      mixer.pause(!visible||frozen||!enabled);
      if(enabled)mixer.unlock().catch(unavailable)
    }catch{unavailable()}
    show()
  }
  function unavailable(){
    mixer?.dispose();mixer=null;enabled=false;
    show();button.disabled=true;button.title='Audio ist hier nicht verfügbar';
  }
  function listen(el,name,fn){el.addEventListener(name,fn,{signal:events.signal})}
  function first(e){if(!chosen&&e.isTrusted)toggle(true)}
  listen(button,'click',e=>{if(e.isTrusted)toggle(!enabled)});
  listen(action,'click',first);
  listen(canvas,'keydown',e=>{if(['Space','Enter','NumpadEnter'].includes(e.code))first(e)});
  listen(canvas,'pointerdown',e=>{down=e.isPrimary&&e.button===0?e:null});
  listen(canvas,'pointercancel',()=>{down=null});
  listen(canvas,'pointerup',e=>{
    if(down&&down.pointerId===e.pointerId&&Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)<6)first(e);
    down=null;
  });
  return stage.own({
    update(t,flags,rate){
      frozen=flags.freeze;
      if(fire!==flags.fire){fire=flags.fire;if(mixer&&!mixer.closed)mixer.fade('hearth',fire?1:0,.14)}
      if(!mixer||mixer.closed){previous=t;return}
      mixer.pause(!visible||frozen||!enabled);
      if(t<0&&previous>=0&&mixer.paused){mixer.stopGroup('sfx');mixer.stopGroup('score')}
      if(mixer.paused){previous=t;return}
      mixer.update(stage.camera,Math.max(.41,rate));
      if(t>=0){
        if(previous<0){
          mixer.play('bell',{volume:.43,pitch:.5,position:[0,2.9,-4.85],refDistance:8});
          mixer.play('flight',{volume:.28,group:'score'});
        }
        if((previous<.04&&t>=.04)||(previous<1.035&&t>=1.035)||(previous<2.037&&t>=2.037)){
          mixer.play('sweep',{volume:.83,position:flightPosition,refDistance:5,pitch:t<.9?.84:t<2?.92:1.04});
        }
      }else if(previous>=0&&previous<3.12){
        mixer.stopGroup('sfx',.12);
        mixer.stopGroup('score',.19);
      }
      previous=t
    },
    visibility(active){visible=active;mixer?.pause(!visible||frozen||!enabled)},
    report(){return {state:mixer?.context.state||'inactive',voices:mixer?.report().voices||0,enabled}},
    dispose(){events.abort();mixer?.dispose()}
  })
}
