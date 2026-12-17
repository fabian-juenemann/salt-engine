import {registerSounds} from '../engine/audio-preparation.js';
import {clamp,random} from '../engine/math.js';
import {chain,leaf,channel} from './drainage-garden.js';

// Register only after the sound gesture. Soundscape owns the spatial voices,
// Mixer owns their short PCM buffers. No scheduled callbacks survive a pause.
export function gardenSound(mixer,audio,garden){
  const r=random(837);
  registerSounds(mixer,{
    cedar:{kind:'contact',material:'wood',strength:.68,size:.91},
    copper:{kind:'contact',material:'metal',strength:.27,size:.52},
    rill:{kind:'splash',strength:.33},
    bead:{kind:'tone',frequency:498,endFrequency:1294,attack:.0018,
      decay:.026,sustain:.003,sustainLevel:.22,release:.078,volume:.52},
    warbler:{kind:'tone',frequency:2580,endFrequency:3190,attack:.037,
      decay:.062,sustain:.031,sustainLevel:.52,release:.083,volume:.42}
  },{prefix:'runoff-',defaults:{sampleRate:24000,seed:217}});
  const gate=[channel(1.6),.43,1.6],cup=[chain[0],.57,chain[1]],tip=[leaf[0],leaf[1],leaf[2]+.51];
  const forest=[3.78,4.2,-4.55],stream=[channel(2.07),.19,2.07];
  const emit=(key,position,volume,pitch,material='stone')=>audio.emit('runoff-'+key,
    {position,volume,pitch,refDistance:1.55,rolloff:.62,material,priority:1});
  let note=.17,bead=.09,bird=2.2,phrase=0,wash=0,after=-1;
  return {gate(closed){
    if(!audio.running)return;
    emit('cedar',gate,.74,closed?.81:1.06,'wood');
    emit('copper',gate,.21,closed?.54:.69,'metal');
    after=closed?.134:.232;
    wash=closed?.22:clamp(.19+garden.lip*4.04)
  },update(dt){
    if(after>0&&(after-=dt)<=0){
      emit('rill',gate,.12+wash*.52,.69);
      emit('cedar',gate,.23,.69,'wood')
    }
    const flow=clamp(garden.roofFlow/.006);
    if((note-=dt)<=0&&flow>.006){
      note=.106+r()*.266+(1.-flow)*.296;
      cup[1]=.5+.211*Math.floor(r()*11);
      emit('copper',cup,.09+.154*flow,.91+r()*.71,'metal');
      if(r()<.6)emit('rill',stream,.11+.14*flow,.85+r()*.61)
    }
    if((bead-=dt)<=0&&garden.petal.last>0){
      bead=.27+r()*.38;
      emit('bead',tip,.13+r()*.075,.71+r()*.65)
    }
    if(garden.mode===3){
      bird-=dt;
      if(bird<=0){
        emit('warbler',forest,.146,[.82,1.,.98,.91][phrase]);
        phrase=(phrase+1)%4;
        bird=phrase?.16+r()*.084:3.64+r()*4.3
      }
    }else{bird=1.48;phrase=0}
  }}
}
