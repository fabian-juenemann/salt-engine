import {Color,Vector3,Vector4} from 'three';
import {Lighting} from '../engine/lighting.js';
import {WaterWaves,SmoothCaustics} from '../engine/caustics.js';
import {RippleField} from '../engine/ripples.js';
import {SunCache} from '../engine/sun.js';
import {Underwater} from '../engine/underwater.js';
import {SurfaceWind,SubmergedSurface} from '../engine/submerged-surface.js';
import {DiveField} from '../engine/dive-effects.js';
import {BubbleWake} from '../engine/bubbles.js';
import {smooth} from '../engine/math.js';

export const level=3.35,bed=-4.5;
const colors=[
  // Light above the interface, diffuse sky / bottom bounce, distant water.
  [14.45,12.95,11.27, .82,.96,.96, .19,.32,.41, .32,.66,.82, .0032,.068,.126,
    1.4,1.83,1.95, .19,.65,1.06, 1.75,1.59,1.2],
  [17.6,10.6,5.1, .61,.67,.67, .22,.16,.17, .52,.42,.35, .005,.049,.090,
    2.4,.99,.38, .56,.39,.61, 2.9,1.13,.37],
  [1.01,2.1,3.54, .061,.182,.284, .011,.034,.084, .023,.109,.195, .0009,.012,.042,
    .048,.132,.209, .007,.031,.092, .15,.57,1.23]
];
const startLight=new Vector3(.249,.32,-.918).normalize();
const lateLight=new Vector3(-.25,.175,-.953).normalize();
const moonLight=new Vector3(.394,.72,-.586).normalize();

export function createSea(stage,mobile=false){
  const {camera,renderer,scene}=stage;
  const filter=stage.own(new SurfaceWind({seed:4297}));
  const phase=new Vector4(1,0,0,0);
  const light=stage.own(new Lighting({haze:0,direction:startLight.toArray(),filter,reflection:.69}));
  const ripple=stage.own(new RippleField({size:mobile?76:128,span:21,displacement:true,
    range:.55,heightRange:.075,hz:42,speed:1.8,damping:.972}));
  const waves=new WaterWaves({spectrum:'wind',wind:[.88,-.39],amplitude:.107,wavelength:2.55,speed:.58,ripples:ripple});
  const shade=mobile?null:stage.own(new SunCache({
    size:768,span:26,depth:46,layer:11,bias:.00046,interval:Infinity,strength:.78
  }));
  const center=new Vector3(0,-2.16,0);
  const focus=stage.own(new SmoothCaustics(light,{waves,level,depth:level-bed+.11,
    bounds:[-17,-17,17,17],grid:mobile?92:147,size:mobile?268:478,layers:2,mipmaps:true,
    samples:0,underwaterShadow:shade,absorption:[.243,.099,.063],strength:1.092,interval:0}));
  const sea=stage.own(new Underwater({focus,range:20,steps:mobile?11:16,jitter:mobile?.245:.391,
    strength:.054,forward:.691}));
  const field=new DiveField(sea,{slots:3}),lu=light.uniforms;
  const surface=stage.own(new SubmergedSurface(field,{
    grid:mobile?84:132,width:mobile?288:512,height:mobile?216:320
  }));
  const {mirror,mesh:waterline,sky,haze,disc}=surface;
  scene.add(waterline);
  const core={light,shade,focus,sea,waves,ripple,phase,map:filter.map,surface,field};
  const bubbles=stage.own(new BubbleWake({level,life:5,delay:.42,spread:.24,groups:3,
    particles:mobile?18:32,radius:[.0012,.0064],seed:318,absorption:sea.absorption.toArray()}));
  scene.add(bubbles.mesh);scene.background=new Color();
  let time=0,mode=0,remaining=0,span=1;
  const mixed=new Float32Array(3),goal=new Vector3();
  const previous=new Vector3(1,0,0),weights=new Vector3(1,0,0);
  const targets=[lu.saltEnergy.value,lu.saltZenith.value,lu.saltGround.value,lu.saltHorizon.value,
    sea.scatter,haze,sky,disc];
  function illuminate(){
    const a=weights.x,b=weights.y,c=weights.z;
    phase.set(a,b,c,phase.w);
    lu.saltDay.value=a+.71*b+.13*c;
    lu.saltSun.value.copy(startLight).multiplyScalar(a).addScaledVector(lateLight,b).addScaledVector(moonLight,c).normalize();
    const [day,evening,night]=colors;
    for(let i=0;i<targets.length;i++){
      const n=i*3;
      for(let j=0;j<3;j++)mixed[j]=a*day[n+j]+b*evening[n+j]+c*night[n+j];
      targets[i].fromArray(mixed)
    }
    scene.background.setRGB(sea.scatter.x,sea.scatter.y,sea.scatter.z);
    sea.strength=.05*a+.065*b+.051*c
  }
  function change(index,seconds=1.95){
    if(!Number.isInteger(index)||index<0||index>=colors.length)throw RangeError('Lichtstimmung');
    mode=index;previous.copy(weights);remaining=span=seconds;
    goal.set(+(index===0),+(index===1),+(index===2));
    if(!remaining){
      weights.copy(goal);illuminate()
    }
  }
  function advance(t,dt,realDt,low){
    phase.w=+low;time=t;
    if(remaining>0){
      remaining=Math.max(0,remaining-realDt);
      weights.lerpVectors(previous,goal,smooth(0,span,span-remaining));
      illuminate()
    }
    field.update(dt,phase.z);
    if(dt||ripple.queued)ripple.update(dt);
    light.setTime(t);
    if(bubbles.active){
      bubbles.source.copy(focus.direction);
      bubbles.update(dt,stage.dimensions.y,.23+.77*lu.saltDay.value)
    }
    surface.update(camera,time,low)
  }
  function project(){
    surface.project(renderer);
    shade?.update(renderer,scene,focus.direction,center,time)
  }
  function reflect(){
    surface.capture(renderer,scene,camera)
  }
  function pulse(point){
    field.emit(point);
    bubbles.emit(point);
    ripple.impact(point.x,point.z,.83,.021)
  }
  function reset(){
    field.clear();ripple.reset();bubbles.clear();focus.invalidate();mirror.invalidate();change(0,0)
  }
  illuminate();
  return {...core,waterline,mirror,bubbles,advance,project,reflect,pulse,reset,change,
    get mood(){return mode},get surfaceCoverage(){return surface.coverage},
    get bytes(){return filter.bytes+focus.bytes+5*(shade?.size??0)**2+ripple.bytes+surface.bytes+bubbles.bytes}}
}
