import {WalkWorld} from '../engine/walk.js';
import {smooth} from '../engine/math.js';
import {bay,stair} from './bath-layout.js';

export const sensitivity=.0037;
export const locations=[
  [-2.01,.25,9.12,-.139,.024],
  [.76,-1.44,4.62,.077,.055],
  [1.64,-2.295,6.28,-.212,.31]
];
export function solidHall(){
  const world=new WalkWorld({ground:-2.35,surface:'tile'}),rails=[];
  let n=0;
  const block=(x,y,z,a,b,c)=>world.block(n++,{min:[x,y,z],max:[a,b,c]},'tile');
  for(const s of [-1,1]){
    const a=4.25*s,z=s*7.5;
    block(s<0?-8:a,-2.8,-12,s<0?a:8,.25,12);
    block(-4.25,-2.8,s<0?-12:z,4.25,.25,s<0?z:12);
    block(s*7.31-.33,-2,-12,s*7.31+.33,6,12);
    block(-8,-2,s*11.74-.21,8,7.8,s*11.74+.21);
    for(let i=0;i<9;i++){
      const dz=(i-4)*bay;
      block(s*6.285-.356,.25,dz-.389,s*6.285+.356,3.54,dz+.389);
      if(i<8&&i%3!==1)block(s*7.085-.47,.25,dz+.37,s*7.085+.47,1.32,dz+bay-.37)
    }
    for(const k of [-4.94,4.22])if(s>0||k<0){
      rails.push({bottom:[s*3.63,-1.44,k],top:[s*4.78,.25,k],pass:[n],speed:1.55});
      block(s*4.187-.271,-1.715,k-.31,s*4.187+.271,1.063,k+.31)
    }
  }
  for(let i=1;i<=12;i++){
    const [x,y,z]=stair(i);
    block(x-.75,-2.45,z-.1515,x+.75,y,z+.1515)
  }
  for(const x of [-3.65,-2.39])block(x-.037,-2.46,3.883,x+.037,1.12,7.865);
  return {world,rails}
}

export const vertical=[1.55,-2.295,6.14,-.15,.305];

// A scripted pair of virtual sticks. The swimmer still owns inertia, buoyancy,
// collisions, footfalls and the wake. Release it at any point without a camera cut.
export function descent(){
  const span=14.8;
  let time=0,ahead=0,right=0,active=false,phone=0;
  return {
    delta:{x:0,y:0},
    get time(){return time},
    get progress(){return time/span},
    get active(){return active},
    down(key){return key==='dive'&&time>=2.67&&time<12.04},
    pressed(){return false},
    axis(a,b){return b==='forward'?ahead:b==='right'?right:0},
    start(){active=true;time=0},
    stop(){active=false},
    update(rig,dt,portrait){
      if(!active||!dt)return;
      // Ease orientation changes instead of jumping to the other framing.
      const target=portrait?1:0;
      phone=time?phone+Math.max(-dt,Math.min(dt,target-phone)):target;
      time=Math.min(span,time+dt);
      const t=time,entry=smooth(0,1.37,t),float=smooth(1.33,2.38,t),drop=smooth(2.42,4.38,t);
      const window=smooth(4.23,7.23,t),glance=smooth(6.91,10.38,t),out=smooth(10.73,13.43,t);
      const yaw=-.139-.092*entry+.116*float-(.228+.242*phone)*drop+.11*phone*window+
        (.478+.088*phone)*glance;
      const pitch=.024-.247*entry+.293*float+.143*drop+.057*window+.601*glance-.574*out-.089*smooth(13,span,t);
      this.delta.x=(rig.yaw-yaw)/sensitivity;
      this.delta.y=(rig.pitch-pitch)/sensitivity;
      const walk=1.-smooth(.72,1.96,t),glide=smooth(4.99,7.05,t)-smooth(8.43,10.76,t);
      const stop=1.-smooth(10.62,13.07,t);
      const x=(.256*walk+.115+.177*glide)*stop;
      const z=(.678*walk+.164+.284*glide)*stop;
      const a=.5*(rig.yaw+yaw),c=Math.cos(a),s=Math.sin(a);
      right=c*x+s*z;ahead=c*z-s*x;
      rig.update(this,dt);
      if(time===span)active=false
    }
  }
}
