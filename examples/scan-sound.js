import {Mixer} from '../engine/audio.js';
import {registerSounds} from '../engine/audio-preparation.js';

// The sweep only occupies the bank after the visitor enables audio.
// Three close sounds and a low spatial wash. No microphone or remote files.
/** @type {Record<string,import('../engine/synthesis.js').SoundRecipe>} */
const score={
  dial:{kind:'contact',material:'wood',size:1.55,strength:.78},
  iris:{kind:'contact',material:'cloth',size:.75,strength:.86},
  glass:{kind:'tone',frequency:438,endFrequency:654,attack:.035,decay:.28,
    sustainLevel:.24,sustain:.1,release:.43,echo:.16,jitter:.013},
  sweep:{kind:'tone',frequency:132,endFrequency:54,attack:.31,decay:.62,
    sustainLevel:.43,sustain:.32,release:1.38,jitter:.12},
  air:{kind:'wind',seconds:2.5,density:.36,seed:173}
};

export function scanSound(stage,button){
  let mixer=null,scanning=false,moving=false,active=true;
  const emitter={x:0,y:.3,z:.2};
  function bed(){
    if(!mixer)return;
    mixer.stopGroup('world',.18);
    if(scanning||moving)mixer.play('air',{group:'world',loop:true,volume:.56,priority:3,
      refDistance:1.14,position:emitter,fade:.35})
  }
  function click(pitch=1){
    mixer?.restart('iris',{pitch,volume:.76});
    mixer?.restart('dial',{pitch,volume:.28})
  }
  function stop(){
    mixer?.dispose();mixer=null;
    button.setAttribute('aria-pressed','false');
    button.title='Klänge für Scan und Licht einschalten (M)'
  }
  button.onclick=async()=>{
    if(mixer){stop();return}
    let m;
    try{
      m=mixer=new Mixer({volume:.62,maxVoices:6,bytes:1024*1024});
      const unlocked=m.unlock();
      registerSounds(m,score,{defaults:{sampleRate:16000}});
      const playing=await unlocked;
      if(mixer!==m)return;
      if(!playing&&active)throw Error('Ton nicht verfügbar');
      m.pause(!active);
      button.setAttribute('aria-pressed','true');
      button.title='Ton ausschalten (M)';
      click(1.32);bed();stage.request()
    }catch{
      if(m&&mixer!==m)return;
      stop();button.disabled=true;button.title='Ton nicht verfügbar'
    }
  };
  if(!globalThis.AudioContext){button.disabled=true;button.title='Ton nicht verfügbar'}
  stage.onActivity=on=>{active=on;mixer?.pause(!on)};
  return stage.own({
    click,
    scan(on,finished=false){
      scanning=on;
      if(!mixer)return;
      if(on)mixer.restart('sweep',{volume:.33});
      else {
        mixer.stopGroup('sfx',.08);
        if(finished)mixer.play('glass',{volume:.14})
      }
      bed()
    },
    motion(on){moving=on;bed()},
    update(axis){
      if(!mixer||!active)return;
      emitter.x=axis.x;emitter.y=axis.y*.67;emitter.z=axis.z*.54;
      mixer.update(stage.camera,.83+Math.max(0,axis.z)*.22)
    },
    report:()=>mixer?.report()??null,
    dispose:stop
  })
}
