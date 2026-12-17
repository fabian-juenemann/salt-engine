import {Vector3} from 'three';
import {LensPass} from '../engine/lens.js';
import {LensGlare} from '../engine/glare.js';
import {Atmosphere} from '../engine/atmosphere.js';
import {focusPull,LensViews,setLensSamples} from '../engine/lens-views.js';
import {clamp,smooth,lerp} from '../engine/math.js';

export function optics({stage,light,spot,low,insect,orbs,mounting,views,aa}){
  const {renderer,camera,scene}=stage;
  const air=stage.own(new Atmosphere({lighting:light,lightSteps:low?6:14,steps:1,
    size:16,flame:0,smoke:0,density:.0134,shafts:.72,forward:.35,
    haze:[.055,.084,.144],range:32,spot,spotSteps:24,spotPower:15}));
  const lens=stage.own(new LensPass(renderer,{
    atmosphere:air,scale:low?.2:.31,aperture:14,maxBlur:24,blurScale:.5,blurPrefilter:true,
    shutter:.27,maxMotion:15,bloom:.228,threshold:.83,taps:low?6:12,
    exposure:1.04,contrast:1.11,saturation:1.08,warmth:.05,vignette:.49
  }));
  if(aa&&!low)setLensSamples(renderer,lens);
  const glare=stage.own(new LensGlare({lean:true,maxLights:1,strength:.54})).attach(lens);
  const sun=[{direction:light.uniforms.saltSun.value,color:light.uniforms.saltEnergy.value,
    intensity:1.35,angularRadius:.014,minLuminance:.65}];
  const subject=new Vector3(),point=new Vector3(),direction=new Vector3(),target=new Vector3();
  const items=[insect.puppet,...orbs,mounting];
  let selected=null,mode=0,from=0,edge=0,t=0,day=true,paused=false,reduced=false,split=false;
  function select(index,hit=null){
    if(index===4&&!hit?.position)index=0;
    if(mode===index&&selected===hit)return;
    mode=index;selected=hit;from=lens.focus;edge=performance.now()
  }
  function pick(x,y){
    if(split)return;
    if(insect.guest.visible&&items.at(-1)!==insect.guest)items.push(insect.guest);
    else if(!insect.guest.visible&&items.at(-1)===insect.guest)items.pop();
    const hit=screen.pick(camera,items,x,y);
    if(!hit)return select(0);
    if(hit.object.parent===insect.puppet||hit.object.parent?.parent===insect.puppet)return select(1);
    if(hit.object.parent===insect.guest||hit.object.parent?.parent===insect.guest)return select(5);
    if(hit.object===orbs[0])return select(2);
    if(orbs.includes(hit.object))return select(4,hit.object);
    select(3)
  }
  function draw({camera:view,dimensions:size}){
    const first=view===camera;
    view.getWorldDirection(direction);
    subject.copy(insect.puppet.position);
    subject.z+=.105;
    const distance=p=>Math.max(.35,target.subVectors(p,view.position).dot(direction));
    const a=distance(subject),b=distance(point.copy(orbs[0].position).addScaledVector(direction,-.69));
    const c=distance(mounting.position);
    const macro=!reduced&&t>=2.63&&t<4.64;
    let focus=a;
    if(!first)focus=(a+b)*.5;
    else if(mode===2)focus=b;
    else if(mode===3)focus=c;
    else if(mode===4)focus=distance(selected.position);
    else if(mode===5&&insect.guest.visible)focus=distance(insect.guest.position);
    else if(!mode&&!reduced){
      // A mechanical focus ring travels in reciprocal distance. At the hard
      // cuts the operator starts on the foreground wing or the falling bead.
      if(macro)focus=lerp(Math.max(.5,a-.96),a,smooth(2.71,3.25,t));
      const fall=day?13.25:8.12,end=day?15.25:12.65;
      if(t>=fall&&t<end)focus=focusPull(b,a,smooth(fall+.71,end-.15,t));
      if(insect.guest.visible&&t>=end){
        const pull=smooth(end-.1,end+.94,t)*(1-smooth(17,17.92,t));
        focus=focusPull(a,distance(insect.guest.position),pull)
      }
      if(day&&t>=6.8&&t<11.15){
        const pull=smooth(6.8,7.94,t)*(1-smooth(8.42,9.58,t));
        focus=focusPull(a,c,pull)
      }
    }
    if(first&&edge&&!reduced){
      const blend=smooth(0,480,performance.now()-edge);
      focus=focusPull(from,focus,blend);
      if(blend<1)stage.request();else edge=0
    }
    lens.focus=focus;
    const radius=first?(mode?32:macro?23:14):5;
    lens.aperture=radius*clamp(Math.min(size.x,size.y)/920,.41,1.3);
    lens.reducedMotion=paused||reduced||split;
    glare.update(view,sun);
  }
  const screen=new LensViews(renderer,lens,draw);
  return {lens,air,pick,select,get mode(){return mode},
    cut(){edge=0;lens.cut();glare.cut()},
    expose(time,route,held,still,both){
      t=time;day=route==='day';paused=held;reduced=still;split=both;
      const night=1-light.uniforms.saltDay.value;
      air.seek(time);
      air.fog.y=.85+night*.32;
      if(spot)air.uniforms.spotPower.value=13+night*9;
      lens.exposure=1.04+night*.28;
      return split?screen.render(scene,views,t):screen.single(scene,camera,stage.dimensions,t)
    }
  }
}
