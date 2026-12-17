import {Mixer} from '../engine/audio.js';
import {AudioCadence} from '../engine/audio-controls.js';
import {RotorSound} from '../engine/rotor-sound.js';
import {SoundLibrary} from '../engine/sound-library.js';
import {VehicleSound} from '../engine/vehicle-sound.js';
import {clamp,MiB} from '../engine/math.js';

const interior={interior:true},outside={interior:false};

export async function createFlightAudio(ids,signal,onError){
  // Fetch only the shared index. No context or PCM exists until opt-in.
  let library;
  try{
    library=await SoundLibrary.open('../sounds/catalog.json',{signal,bytes:4*MiB,parallel:2,maxStreams:0,maxVoices:8,volume:.76,onError})
  }catch(error){if(signal.aborted)throw error;onError(error)}
  let mixer=null,engine=null,fan=null,enabled=false,active=true,disposed=false,loading=false;
  const cadence=new AudioCadence(.022,{immediate:true,carry:false}),view={};
  let revision=0,events=0;
  const sound=(id,volume,pitch=1)=>{
    if(!enabled||!active||!library?.ready)return;
    events++;
    library.play(ids[id],{volume,pitch,group:'field',signal}).catch(error=>{if(!signal.aborted&&!disposed)onError(error)})
  };
  function activity(){
    if(!mixer||disposed)return;
    const silent=!enabled||!active;
    mixer.mute(silent,.028);engine?.pause(silent);mixer.pause(silent)
  }
  return {
    get enabled(){return enabled},
    get loading(){return loading},
    setActive(x){active=!!x;activity()},
    async toggle(){
      if(disposed||loading)return enabled;
      if(enabled){enabled=false;activity();return false}
      const token=++revision;
      loading=true;
      try{
        mixer?.pause(false);
        if(!library&&!mixer)mixer=new Mixer({bytes:4*MiB,maxVoices:8,volume:.76,onError});
        const ok=await (library?library.unlock():mixer.unlock());
        if(disposed||token!==revision)return false;
        if(!ok)throw Error('Ton im Browser blockiert');
        mixer??=library.mixer;
        engine??=new VehicleSound(mixer.context,{destination:mixer.bus('piston'),volume:.7});
        fan??=new RotorSound(mixer.context,{destination:mixer.bus('airframe'),warning:mixer.bus('cockpit')});
        enabled=true;activity();sound('toggle',.21);
        return true
      }catch(error){
        enabled=false;activity();
        if(!disposed&&!signal.aborted)onError(error);
        return false
      }finally{loading=false}
    },
    click(){sound('toggle',.2)},
    flaps(){sound('rattle',.17,.82)},
    contact(e){
      if(e.sea)sound('sea',.82,.81);
      else if(e.type==='landing')sound('landing',clamp(.19+e.speed*.13),.79);
      else sound('hard',clamp(.34+e.speed*.066),.76)
    },
    update(s,camera,cockpit,damage,dt){
      if(!enabled||!active||!engine||!mixer||disposed)return;
      if(cadence.advance(dt)<0)return;
      engine.update(s,cockpit?interior:outside);
      view.camera=camera;view.interior=cockpit;view.damage=damage;
      fan.update(s,view)
    },
    report(){
      const fx=engine?.report(),s=library?.report()??mixer?.report();
      return {enabled,active,events,rpm:fx?.rpm||0,voices:(fx?.voices||0)+(s?.voices||0)+(fan?.voices??0),
        bytes:(fx?.pcmBytes||0)+(fan?.bytes||0)+(s?.used||0),context:mixer?.context.state||'off'}
    },
    dispose(){
      disposed=true;enabled=false;revision++;
      view.camera=null;fan?.dispose();engine?.dispose();library?.dispose();
      if(!library)mixer?.dispose()
    }
  }
}
