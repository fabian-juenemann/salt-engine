import {Vector3} from 'three';
import {SourceFocus} from '../engine/source-focus.js';
import {Director,CameraHandoff} from '../engine/director.js';
import {clamp,damp,lerp,random,smooth,TAU} from '../engine/math.js';

const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z);

export function shoreView(eye,look,aspect){
  const margin=clamp((1.37-aspect)/.48),portrait=clamp(.78-aspect,0,.33);
  const back=clamp((.57-aspect)*8,0,1.03);
  eye.set(0,1.53+.15*margin,4.67+1.61*margin+back);
  look.set(.33*portrait*(eye.z+2.5),.56,-2.5);
  return 46+10*margin+34*portrait+4*back
}

// The director times the take-off cue and the reveal. The rig always follows
// the simulated bird, even when it happens to be flying past at the start.
export function followBird({stage,bird,rig,input,reduceMotion,finish,emit}){
  const {camera}=stage;
  const handoff=new CameraHandoff(),home=vec(),shore=vec(),previous=vec(),direction=vec();
  const turn=vec(),offset=vec(),look=vec(),startle=vec();
  let elapsed=0,airborne=false,launches=0,tilt=0,shift=0,zoom=1,heading=0,run=0;
  let previousStroke=0,lastBeat=-1,beats=0;
  function launch(){
    startle.copy(bird.target);startle.x+=.109;startle.z+=.063;
    bird.startle(startle,.29);launches++;
    emit('kingfisher',bird.target,.17,1.055)
  }
  const director=stage.own(new Director({flight:{
    duration:11.4,cues:[{at:1.28,fire:launch}]
  }},{onFinish:finish}));
  function play(){
    previous.copy(bird.target);direction.set(0,0,0);
    elapsed=tilt=shift=heading=run=previousStroke=0;lastBeat=-1;zoom=1;
    airborne=bird.inspect(0).state!=='perched';
    handoff.capture(camera,reduceMotion?0:airborne?.42:.93);
    director.play('flight')
  }
  function stop(){
    director.stop();handoff.cancel()
  }
  function pace(){
    if(!director.running)return 1;
    if(reduceMotion)return .73;
    const t=director.time;
    const launch=airborne?.25:1.09;
    return 1.-.84*smooth(launch-.37,launch+.052,t)+.48*smooth(2.16,4.83,t)+.36*smooth(5.2,8.35,t)
  }

  function update(dt,delta){
    director.advance(dt);
    if(!director.running)return;
    const t=elapsed=director.time;
    const pose=bird.inspect(0),p=bird.target;
    if(pose.open>.55&&pose.stroke<0&&previousStroke>=0&&t-lastBeat>.087){
      lastBeat=t;
      emit('wing',p,.17+.092*(1.-smooth(5,9,t)),.63+pace()*.39);beats++
    }
    previousStroke=pose.stroke;
    if(delta>0){
      turn.subVectors(p,previous).multiplyScalar(1/delta);
      direction.lerp(turn,1.-Math.exp(-dt*5.2));
      run+=p.distanceTo(previous);
      previous.copy(p)
    }
    const narrow=camera.aspect<.93;
    const finish=smooth(8.13,11.4,t),hand=1.-finish;
    const fly=airborne?1:smooth(1.13,2.77,t),pass=smooth(2.09,5.63,t);
    const glance=smooth(4.01,6.42,t);
    const scale=reduceMotion?.16:1;
    const deltaInput=input.delta;
    shift=clamp(shift-.004*deltaInput.x+1.14*dt*input.axis('right','left'),-1.42,1.42);
    tilt=clamp(tilt+.003*deltaInput.y+.58*dt*input.axis('forward','back'),-.36,.85);
    zoom=clamp(zoom*Math.exp(.0016*deltaInput.wheel-deltaInput.pinch),.74,2.2);
    const drift=-.23*Math.tanh(direction.x*.49);
    heading=damp(heading,drift,3.8,dt);
    const yaw=shift-.16+fly*scale*(heading+.56-.87*pass);
    const pull=reduceMotion?.684:.241+.19*fly+.071*pass+.201*glance;
    const radius=pull*zoom*(narrow?1.26:1);
    const above=tilt+.161+scale*fly*(.109-.43*pass+.27*glance);
    offset.set(Math.sin(yaw)*Math.cos(above),Math.sin(above),Math.cos(yaw)*Math.cos(above)).multiplyScalar(radius);
    look.copy(p).addScaledVector(direction,(.006+.012*glance)*fly);
    camera.position.copy(p).add(offset);
    const farFov=shoreView(home,shore,camera.aspect);
    camera.position.lerp(home,finish);
    look.lerp(shore,finish*finish);
    camera.position.y+=scale*4.32*finish*hand;
    rig.collide?.(look,camera.position);
    rig.target.copy(look);
    camera.fov=lerp((narrow?45:33.5)+scale*(2.6*fly+9.4*glance),farFov,finish);
    camera.lookAt(look);
    if(!reduceMotion)camera.rotateZ(clamp(pose.bank,-.61,.61)*.12*hand);
    camera.updateProjectionMatrix();handoff.apply(camera,dt);
    camera.updateMatrixWorld(true);
    rig.sync()
  }
  function report(){return {running:director.running,seconds:elapsed,launches,beats,travel:run}}
  return {play,stop,update,pace,report,get active(){return director.running},get elapsed(){return elapsed}}
}

// Short, non-looping air and droplet sounds. The spatial mixer follows the
// moving source and retains the listener's real distance from each impact.
export function shoreSounds(mixer){
  const rate=24000,rng=random(445);
  function add(name,duration,wave){
    const b=mixer.context.createBuffer(1,Math.ceil(duration*rate),rate),a=b.getChannelData(0);
    for(let i=0;i<a.length;i++){
      const t=i/rate,x=i/a.length;
      a[i]=wave(t,x)*smooth(0,.044,x)*(1.-smooth(.78,1,x))
    }
    mixer.add(name,b)
  }
  let fast=0,slow=0;
  add('wing',.122,(t,x)=>{
    const noise=rng()-.5;
    fast+=.37*(noise-fast);slow+=.093*(noise-slow);
    return 1.65*(fast-slow)*Math.exp(-6.3*x)*Math.sin(4.67*x+.23)
  });
  add('dew',.106,(t,x)=>{
    const f=TAU*t*(873+323*x);
    return (.23*Math.sin(f)+.15*Math.sin(1.69*f)+.17*(rng()-.5))*Math.exp(-7.3*x)
  })
}

// One continuous moving source, even in a dense group. The closest flying
// bee keeps the voice to a wider release distance. Landing fades it out.
export function visitorWings(mixer){
  const rate=24000,n=rate*2,buffer=mixer.context.createBuffer(1,n,rate),pcm=buffer.getChannelData(0);
  // Integer cycle counts keep value and slope continuous across the seam.
  for(let i=0;i<n;i++){
    const a=TAU*i/n;
    const phase=421*a+.93*Math.sin(5*a)+.19*Math.sin(19*a)+.58*Math.sin(a);
    const amplitude=.75+.086*Math.sin(11*a)+.093*Math.sin(4*a)+.06*Math.sin(21*a);
    pcm[i]=amplitude*(.22*Math.sin(phase)+.133*Math.sin(phase*2)+
      .073*Math.sin(phase*3)+.052*Math.sin(phase*5)+.011*Math.sin(phase*9))
  }
  mixer.add('visitor',buffer);
  let holder=null,voice=null,cooldown=0;
  const focus=new SourceFocus({radius:.71,release:1.12,
    accept:a=>a.species==='bee'&&(a.state==='fly'||a.state==='approach'||a.state==='evade')});
  return function update(sound,dt,agents,eye,enabled){
    cooldown=Math.max(0,cooldown-dt);
    if(voice){
      if(enabled&&voice.active&&focus.keeps(holder,eye))return;
      if(voice.active)voice.stop(.068);
      holder=voice=null
    }
    if(!enabled||cooldown>0)return;
    holder=focus.choose(agents,eye);
    if(!holder)return;
    voice=sound.emit('visitor',{position:holder.position,loop:true,pitch:.965+.018*(holder.id%5),
      volume:.126,refDistance:.23,rolloff:1.09,fade:.105});
    if(!voice){holder=null;cooldown=.19}
  }
}
