import {StudioBlend,blinkPulse as close} from '../engine/face-motion.js'
export {OrbitArc as PortraitOrbit} from '../engine/face-motion.js'
import {clamp,smooth} from '../engine/math.js'

// Notice a passing light, recognize the person at the lens,
// then soften into a smile. The eyes change target first, followed by the
// head, cheek and lower lip. Every value is a function of simulation time.
const rise=(x,a,b)=>smooth(a,b,x)
const peak=(x,a,b,c)=>rise(x,a,b)*(1-rise(x,b,c))
const micro=[[0,.006],[.013,.002],[-.016,-.009],[.003,.009],[.012,-.003],[-.006,-.013],[-.01,.003],[.005,-.002]]
function saccade(t,axis){
  const n=Math.floor(t),f=rise(t-n,0,.063)
  return (1-f)*micro[n&7][axis]+f*micro[(n+1)&7][axis]
}

// The same three weights drive the studio rig and the background colours.
// Retarget a fade from its current values to avoid a cut on a quick click.
const keys=[
 [[.415,.512,.744],[3.13,2.5,2.08],[-.514,.335,-.887],[3.85,1.65,.66],[.317,.46,.58],[.18,.117,.091]],
 [[-.784,.36,.509],[2.76,1.725,1.252],[.66,.26,-.77],[4.84,2.77,1.22],[.162,.184,.284],[.138,.079,.065]],
 [[-.84,.18,.36],[1.68,2.32,3.54],[.75,.285,-.58],[4.28,.94,.47],[.125,.17,.265],[.089,.062,.1]]
]
export class PortraitRig extends StudioBlend{
  constructor(key,plate){super(key,keys,{plate,boost:.59})}
}

export class Encounter{
  constructor(){
    this.shot=0
    this.manual=false
    this.roll=this.yaw=this.nod=this.breath=this.lookX=this.lookY=this.blink=0
    this.age=9
    this.glow=0
    this.tip=this.rollOffset=this.pitchOffset=0
  }
  arrive(time){this.shot=time;this.manual=true}
  step(time,dt,pose,reduced,goals){
    const t=reduced?0:time,move=reduced?0:1
    if(t<this.shot){this.shot=0;this.manual=false}
    const previous=this.age,age=this.age=reduced?10:(t-this.shot)%21.67
    // A user-triggered pass has already applied its impulse on contact.
    this.draft=!reduced&&previous<.666&&age>=.666&&(!this.manual||t-this.shot>=21.67)
    // The opening frame starts in the middle of a glance. Subsequent
    // passes turn the eyes before the head instead of cutting the pose.
    const opening=this.shot===0&&t<21.67
    const glimpse=(opening?1:rise(age,0,.086))*(1-rise(age,.37,.515))+.12*peak(age,2.01,2.076,2.44)
    const turn=(opening?1:rise(age,.049,.317))*(1-rise(age,.33,1.27))-.31*peak(age,.73,1.42,3.54)
    const settle=peak(age,.55,1.73,5.19)
    const caught=peak(age,.37,.68,1.39)
    const beam=rise(age,.34,.97)*(1-rise(age,1.15,2.55))
    this.glow=beam
    const idle=t%13.36
    const aside=rise(idle,6.81,6.89)*(1-rise(idle,7.99,8.094))
    const lean=peak(idle,6.89,7.76,8.9)
    const motion=peak(idle,8,8.73,10.48)
    const rhythm=t*.743+.19*Math.sin(t*.84)
    this.lookX=.399*glimpse+move*(saccade(rhythm,0)-.155*aside)
    this.lookY=-.105*glimpse+move*(saccade(rhythm,1)-.087*aside+.003*Math.sin(t*5.31))
    this.breath=move*(.00185*Math.sin(1.605*t)+.00032*Math.sin(3.21*t+.48))
    const blink=t%12
    this.blink=move*Math.max(close(blink,1.81),close(blink,4.84),close(blink,5.2)*.57,
      close(blink,9.63),close(age,.32)*.61,close(age,1.81))
    const smile=pose===1,consider=pose===2,surprise=pose===3
    // Allow pose changes when the clock is paused, then stop completely.
    const blend=reduced?1:1-Math.exp(-dt*8.15)
    const follow=(v,to)=>Math.abs(v-to)<.00015?to:v+(to-v)*blend
    const roll=smile?-.039:consider?.125:surprise?-.037:0
    const pitch=smile?-.029:consider?.063:surprise?-.065:0
    this.rollOffset=follow(this.rollOffset,roll)
    this.pitchOffset=follow(this.pitchOffset,pitch)
    this.settling=this.rollOffset!==roll||this.pitchOffset!==pitch
    this.nod=.006+.056*turn-.034*caught+this.pitchOffset+
      move*(.021*Math.sin(.94*t+.23)+.007*Math.sin(t*2.7+.3)+.052*lean+.03*motion)
    this.yaw=-.095+.18*turn+move*(.027*Math.sin(t*.92)-.067*lean+.013*Math.sin(t*1.6))
    this.roll=-.051+this.rollOffset+.049*turn-.039*settle+
      move*(.024*Math.sin(1.1*t+.62)+.037*motion)
    this.tip=move*(.026*Math.sin(t*2.2)+.051*peak(age,.86,1.39,1.83)-.045*peak(age,1.42,1.79,2.23))

    const sigh=move*(.5+.5*Math.sin(1.61*t+.14))
    const smileBeat=clamp(.19+.73*settle+.34*motion+.15*sigh)
    goals.fill(0)
    if(pose===0){
      goals[12]=.53+.54*smileBeat
      goals[5]=.084*smileBeat+.126*peak(age,1.18,2.52,4.14)
      goals[4]=.081+.14*smileBeat
      goals[23]=.082+.014*sigh
      goals[20]=.058+.066*smileBeat+.069*peak(age,1.17,2.6,4.07)
      goals[14]=.106+.157*caught+.107*smileBeat
      goals[15]=.094+.122*lean
      goals[18]=.22*caught
      goals[19]=.14*caught
    }else if(smile){
      goals[12]=.67+.087*sigh
      goals[5]=.56+.042*smileBeat
      goals[4]=.265+.123*sigh
      goals[3]=.195
      goals[20]=.124+.047*smileBeat
      goals[14]=.146+.091*caught
      goals[13]=.054+.042*sigh
    }else if(consider){
      goals[10]=.519+.03*sigh
      goals[14]=.794+.093*caught
      goals[15]=.67
      goals[7]=.082
      goals[20]=.122+.045*sigh
      goals[23]=.17
      goals[19]=.21
    }else{
      goals[8]=.234
      goals[1]=.049+.01*sigh
      goals[2]=.177
      goals[5]=.084+.023*caught
      goals[18]=.304+.072*caught
      goals[19]=.362+.104*caught
      goals[13]=.413+.069*sigh
      goals[14]=.52
    }
    // A downward saccade carries the upper eyelid with the iris.
    this.blink=Math.max(this.blink,-.96*this.lookY)
  }
}
