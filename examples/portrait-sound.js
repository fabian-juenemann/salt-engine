import {Mixer} from '../engine/audio.js'
import {synthesize} from '../engine/synthesis.js'
import {registerSounds} from '../engine/audio-preparation.js'
import {smooth,TAU} from '../engine/math.js'

// A short stereo pass built from the engine's seeded air bed. Couple the
// wheel pairs to the changing approach speed. Both traction resonances
// share the same Doppler curve. Keep it quiet against the platform.
function carriage(context){
  const buf=synthesize(context,{kind:'wind',seconds:3.37,sampleRate:16000,volume:.45,seed:129})
  const left=buf.getChannelData(0),right=buf.getChannelData(1)
  let angle=0,hub=0
  for(let i=0;i<buf.length;i++){
    const t=i/buf.sampleRate
    const u=smooth(.08,2.38,t)
    const body=smooth(0,1.05,t)*(1-smooth(1.47,buf.duration,t))
    const speed=1.09-.187*u
    angle+=TAU*63*speed/buf.sampleRate
    hub+=speed*3.13/buf.sampleRate
    const rhythm=hub%1
    const thud=Math.exp(-rhythm*17)+.7*Math.exp(-((rhythm+.72)%1)*19)
    const hum=.033*Math.sin(angle)+.016*Math.sin(2.84*angle)+.008*Math.sin(8.5*angle)
    const axle=thud*(.081*Math.sin(angle*1.52)+.016*Math.sin(angle*12.23))
    const air=.54+.33*thud
    left[i]=body*(left[i]*air+hum+axle)*(1-.8*u)
    right[i]=body*(right[i]*air+hum+axle)*(.2+.8*u)
  }
  return buf
}

export function platformSound(button){
  let mixer=null,enabled=false,suspended=false,previous=Infinity,disposed=false
  const label=()=>button.setAttribute('aria-pressed',String(enabled))
  function failed(){
    if(disposed)return
    enabled=false
    mixer?.dispose()
    mixer=null
    label()
    button.disabled=true
    button.title='Ton ist in diesem Browser nicht verfügbar.'
  }
  function toggle(){
    if(disposed)return
    try{
      if(!mixer){
        mixer=new Mixer({volume:.62,maxVoices:4,maxStreams:0,bytes:1024*1024,onError:failed})
        mixer.add('train',carriage(mixer.context))
        registerSounds(mixer,{
          platform:{kind:'wind',seconds:3.35,sampleRate:16000,volume:.23,seed:23},
          arrival:{kind:'tone',frequency:880,endFrequency:878,attack:.007,decay:.165,
            release:1.04,sustain:.031,sustainLevel:.28,volume:.124,echo:.155}
        })
        mixer.play('platform',{group:'world',volume:.22,pitch:.79,fade:.6,loop:true})
      }
      enabled=!enabled
      label()
      mixer.pause(suspended||!enabled)
      if(enabled&&!suspended){
        mixer.unlock().catch(failed)
        mixer.restart('arrival',{volume:.53})
        previous=Infinity
      }
    }catch{failed()}
  }
  button.addEventListener('click',toggle)
  return {
    get enabled(){return enabled},
    get state(){return mixer?.context.state??'off'},
    get bytes(){return mixer?.bank.used??0},
    get passing(){
      if(mixer)for(const voice of mixer.voices)if(voice.key==='train'&&voice.active)return true
      return false
    },
    pause(paused){
      suspended=paused
      mixer?.pause(suspended||!enabled)
    },
    step(age){
      if(!enabled||suspended)return
      if(age<previous&&age<3.19)mixer.restart('train',{group:'world',offset:age,fade:.065})
      previous=age
    },
    dispose(){
      disposed=true
      button.removeEventListener('click',toggle)
      mixer?.dispose()
      mixer=null
      enabled=false
    }
  }
}
