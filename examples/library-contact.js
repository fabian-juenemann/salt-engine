import {Mixer} from '../engine/audio.js';
import {Haptics} from '../engine/haptics.js';
import {materialContact} from '../engine/material-preview.js';

// A short synthesized material study, never an acoustic measurement of a scan.
// Create a mixer on explicit opt-in only. Silence and release on a second click.
export function contact(button,listen){
  const vibration=new Haptics({gamepad:false,gain:.45});
  let mixer=null,play,current;
  const set=on=>button.setAttribute('aria-pressed',String(on));
  function off(){
    vibration.disable();mixer?.dispose();mixer=play=null;set(false)
  }
  function tap(position=.5,stroke=0){
    if(current&&!document.hidden)play?.(current,position,stroke)
  }
  listen(button,'click',async e=>{
    if(mixer){off();return}
    if(!e.isTrusted)return;
    try{
      const currentMixer=mixer=new Mixer({volume:.62,maxVoices:4});
      vibration.enable(e);
      const ready=await currentMixer.unlock();
      if(mixer!==currentMixer)return;
      if(!ready){off();return}
      play=materialContact(mixer,{haptics:vibration});
      set(true);tap()
    }catch{off();button.disabled=true;button.title='Klang ist hier nicht verfügbar.'}
  });
  listen(document,'visibilitychange',()=>mixer?.pause(document.hidden));
  return {
    tap,
    sample(entry){if(current?.id!==entry.id){current=entry;tap()}},
    dispose(){off();vibration.dispose()}
  }
}
