import {ImageBank} from '../engine/image-bank.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {loadMaterialSet,materialChannel} from '../engine/material-set.js';
import {SoundLibrary} from '../engine/sound-library.js';
import {VehicleSound} from '../engine/vehicle-sound.js';
import {clamp,smooth} from '../engine/math.js';

const raw=id=>id.slice(id.indexOf('/')+1);
const url=path=>new URL(path,document.baseURI).href;

export async function loadFormulaMaps(scene){
  const library=await MaterialLibrary.open('../materials/catalog.json'),bank=new ImageBank();
  try{
    const jobs=[];
    for(const id of Object.values(scene.materials))jobs.push(materialChannel(library,id,'color',384));
    jobs.push(materialChannel(library,scene.materials.road,'color',1024),
      materialChannel(library,scene.vehicle.livery.weave,'color',256));
    for(const id of Object.values(scene.world.harbour.materials))jobs.push(materialChannel(library,id,'color',384));
    jobs.push(materialChannel(library,scene.materials.road,'normal',512,'asphaltNormal'),
      materialChannel(library,scene.materials.road,'arm',384,'asphaltSurface'),
      {key:'foliage',file:url('./media/formula/foliage.webp'),width:1024});
    const set=await loadMaterialSet(bank,jobs);
    return {maps:set.maps,bytes:set.bytes,dispose(){set.dispose();bank.dispose()}}
  }catch(e){bank.dispose();throw e}
  finally{library.dispose()}
}

export class RaceSound {
  static async prepare(scene,warnings){
    const location=url('../sounds/catalog.json'),opts={volume:scene.volume,bytes:12*1024*1024,wetGroups:['motor']};
    let library;
    if(scene.sounds.length){
      try{library=await SoundLibrary.open(location,opts);library.get(raw(scene.sounds[0]))}
      catch(e){warnings.push(e.message);library?.dispose();library=null}
    }
    const sound=new RaceSound();
    sound.enabled=scene.controls.sound;sound.warnings=warnings;
    sound.ambient=library?raw(scene.sounds[0]):null;
    sound.library=library||new SoundLibrary({version:1,entries:[]},location,opts);
    sound.paused=false;sound.inside={interior:false};sound.lastSignal=0;
    sound.lastLevel=sound.lastRoom=-1;
    return sound
  }
  async unlock(){
    if(!this.enabled||this.pending||this.disposed)return;
    this.pending=true;
    try{
      if(!await this.library.unlock())return;
      if(this.disposed)return;
      const mixer=this.library.mixer;
      if(!this.motor){
        this.motor=new VehicleSound(mixer.context,{destination:mixer.bus('motor'),volume:.7,idleRpm:1450});
        if(this.ambient)this.library.loop(this.ambient,{group:'coast',volume:.5,fade:1}).then(v=>this.surf=v)
          .catch(e=>{if(!this.disposed)this.warnings.push(e.message)})
      }
      this.hold(this.paused)
    }catch(e){this.warnings.push(e.message);this.enabled=false}
    finally{this.pending=false}
  }
  hold(paused){
    this.paused=paused;
    this.motor?.pause(paused||!this.enabled);
    this.library.mixer?.mute(paused||!this.enabled,.065)
  }
  toggle(){
    this.enabled=!this.enabled;this.hold(this.paused);
    if(this.enabled)this.unlock()
  }
  ping(green){
    const mixer=this.library.mixer,ctx=mixer.context;
    const oscillator=ctx.createOscillator(),gain=ctx.createGain(),now=ctx.currentTime;
    oscillator.frequency.value=green?1180:770;
    gain.gain.setValueAtTime(.0001,now);gain.gain.exponentialRampToValueAtTime(.085,now+.004);
    gain.gain.exponentialRampToValueAtTime(.0001,now+(green ? .41:.145));
    oscillator.connect(gain);gain.connect(mixer.bus('lights'));
    oscillator.onended=()=>{oscillator.disconnect();gain.disconnect()};
    oscillator.start();oscillator.stop(now+.46)
  }
  update(pose,camera,cockpit,shade,signal){
    if(!this.motor||!this.enabled||this.paused)return;
    if(signal!==this.lastSignal&&signal)this.ping(signal<0);
    this.lastSignal=signal;
    this.inside.interior=cockpit;
    this.motor.update(pose,this.inside);
    const room=Math.round(shade*8)/8;
    if(this.lastRoom!==room){
      this.library.mixer.environment(room*.74,.16);this.lastRoom=room
    }
    if(this.surf){
      const coast=clamp(smooth(-168,-22,pose.x)+1-smooth(-440,-340,pose.z));
      const level=Math.round(12*coast*(1-.86*smooth(0,23,Math.abs(pose.speed))))/12;
      if(level!==this.lastLevel){this.surf.fade(.52*level,.34);this.lastLevel=level}
    }
    this.library.update(camera)
  }
  report(){
    const a=this.motor?.report();
    return {enabled:this.enabled,ready:this.library.ready,paused:this.paused,
      voices:a?.voices??0,shifts:a?.shifts??0,impacts:a?.impacts??0,pcm:a?.pcmBytes??0}
  }
  dispose(){
    this.disposed=true;this.motor?.dispose();this.library.dispose()
  }
}
