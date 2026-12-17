import {RunoffField} from '../engine/runoff.js';
import {pourRunoff} from '../engine/runoff-film.js';
import {WeatherFronts} from '../engine/fronts.js';
import {smooth,clamp} from '../engine/math.js';

const {sin,cos,hypot,abs,min,max}=Math;
export const roof=[-5.2,-4.15,.08,-.18],chain=[-.27,-.085],outlet=[-.46,4.14];
export const leaf=[1.57,.82,.22];
// The front eave has two copper scuppers next to the main rain chain.
// Each receives a fraction of the projected roof. Outlets are grid coordinates.
export const spouts=[
  {from:[-.97,3.073,.024],outlet:[-.787,.228],cover:.15,film:.000195},
  {from:[.092,3.073,.026],outlet:[.217,.143],cover:.105,film:.00025}
];
export function channel(z){
  return -.27+.43*sin(1.71*z+.11)+.16*sin(z*3.23)
}
export function ridge(x,z){
  return 4.12-.46*abs(z+2.165)+.087*Math.pow((x+2.56)/2.64,4)
}
export function gardenHeight(x,z){
  const r=abs(x-channel(z)),bowl=hypot((x+.27)*.86,z-.08),pool=hypot((x+.05)*.69,z-2.96);
  const ripple=.032*sin(z*9.2)+.028*sin(3.2*z+.54);
  const groove=min(smooth(.365,.72,r+ripple),smooth(.61,.96,bowl),smooth(.83,1.21,pool));
  const lip=smooth(.17,.57,-z);
  const noise=sin(x*3.5+z*2.7)*.044+sin(x*7.4+sin(z*3.2))*cos(z*5.7)*.021+.014*sin(x*11+z)*cos(z*15);
  const shelf=.234-.068*z+.016*smooth(.8,.21,abs(z-1.6));
  const cut=shelf-.114*smooth(.835,.36,bowl)-.115*smooth(1.05,.64,pool);
  const rise=.28*lip+.33*smooth(1.85,4,abs(x))+.27*smooth(1.4,3.8,-z);
  return cut+rise+(groove*(.154+noise)+.009*sin(z*6.8)+.005*sin(x*6.7))+
    .55*smooth(2,3.4,x)*smooth(.09,3,-z)
}
export function skyContact(x,z,bed=gardenHeight){
  if(x>=roof[0]&&x<=roof[2]&&z>=roof[1]&&z<=roof[3])return ridge(x,z)+.08;
  const u=(x-leaf[0])/.5,v=(z-leaf[2])/.544,r=hypot(u,v);
  if(r<1.12){
    const a=Math.atan2(u,v),rib=Math.pow(.5+.5*cos(a*9),2.6);
    const edge=.976+.073*sin(9*a)+.024*cos(26*a)+.014*cos(49*a)-.56*Math.pow(max(0,-cos(a)),17);
    if(r<=edge)return leaf[1]+.124-.126*r*r+.04*rib*r-.072*Math.pow(1-r/edge,4)+.011*sin(a*22)*r*r-.043*cos(a)*r
  }
  return bed(x,z)
}

export const tick=1/30;
const rainRate=.00035;
export function makeGarden(){
  const width=114,height=84,n=width*height,size=.1;
  const field=new RunoffField({width,height,cellSize:size,origin:[-5.7,-4.2],diffusion:6.7,velocity:2.39});
  const base=new Float64Array(n),rain=new Float32Array(n),dry=new Float32Array(n),cover=new Float32Array(n);
  const gate=[];
  for(let i=0;i<n;i++){
    const x=-5.7+(i%width+.5)*size,z=-4.2+(Math.floor(i/width)+.5)*size;
    field.terrain[i]=base[i]=gardenHeight(x,z);
    if(abs(z-1.6)<.082&&abs(x-channel(1.6))<.64)gate.push(i)
  }
  const fraction=1-spouts.reduce((s,j)=>s+j.cover,0);
  const gutter=field.catchment({bounds:roof,cover:fraction,outlet:chain,film:.000135,delay:.23});
  const spill=spouts.map(({outlet,cover,film})=>field.catchment({bounds:roof,cover,outlet,film,delay:.086}));
  const petal=field.catchment({bounds:[1.11,-.23,2.01,.71],cover:.73,outlet:[1.57,.762],film:.00009,delay:.087,drip:.00001});
  for(let n=0;n<width;n++)field.drain(-5.65+n*.1,4.14,.02,.004);
  // Overflow grates on each level keep the catchment bounded under a sustained storm.
  for(let n=-2;n<=2;n++){
    field.drain(-.27+n*.1,-.28,.012,.22);
    field.drain(channel(3.21)+n*.1,3.21,.012,.23)
  }
  const front=new WeatherFronts({min:[field.x,field.z],max:[5.7,4.2],resolution:33,
    shelters:[{x:-2.56,z:-2.165,height:3.26,width:5.28,depth:3.97,porosity:.24,roof:1}],
    rainRate,dryRate:.00012,
    cells:[{x:-10,z:-1.6,radius:5.8,depth:8.1,yaw:.77,vx:1.04,vz:.22,rain:.91,gust:.49},
           {x:-16,z:4.7,radius:4.2,depth:6.2,vx:1.04,vz:-.3,rain:.71,gust:.55}]});
  const ambient={flow:{x:.48,z:-.17},rain:.54,cloud:.89,humidity:.88,day:.73};
  let mode=0,dam=false,pass=0,step=0,rainMax=0;
  function barrier(flag,lift=flag?1:0){
    dam=flag;
    for(const i of gate)field.terrain[i]=base[i]+(.447-base[i])*clamp(lift);
    field.invalidate()
  }
  function pour(x,z,litres=28){
    // A disk-shaped source avoids a single metre-high column in a ten-centimetre cell.
    pourRunoff(field,clamp(x,-5.43,5.43),clamp(z,-3.93,3.93),.001*litres,2,'disk')
  }
  function setMode(m){
    mode=m;pass=4;step=0;
    ambient.rain=[.54,.02,.99,0][m];
    ambient.humidity=m===3?.16:.93;ambient.cloud=m===3?.22:.91;
    ambient.flow.x=m===2?.8:.48
  }
  function advance(){
    if(step++%3===0){
      rainMax=0;
      if(mode===1){pass=(pass+.1)%25;front.update(pass,ambient);front.force(field,rain,dry);
        for(let i=0;i<n;i++){const f=cover[i]=clamp(rain[i]/rainRate);if(f>rainMax)rainMax=f}
      }else{
        front.update(0,ambient);rainMax=ambient.rain;
        cover.fill(rainMax)
      }
    }
    const local=mode===1;
    field.step(tick,local?rain:rainMax*rainRate,local?dry:mode===3?.0011:.000005,mode===3?.00066:.000032)
  }
  function prime(){
    field.reset();pass=4;step=0;
    // Pre-fill two stone hollows. All of this water is tracked as added volume.
    for(let i=0;i<n;i++){
      const x=-5.7+(i%width+.5)*size,z=-4.2+(Math.floor(i/width)+.5)*size;
      const level=z<.63?.273:z>2.12&&z<3.86?.082:z<2.15?.325-.079*z:-1;
      if(base[i]<level&&abs(x)<1.9)field.pour(x,z,(level-base[i])*field.area)
    }
    pour(-.17,.23,19);for(let n=0;n<6;n++)advance()
  }
  setMode(0);prime();
  return {field,front,gutter,spill,petal,cover,advance,barrier,setMode,pour,prime,
    get roofFlow(){return (gutter.last+spill[0].last+spill[1].last)/tick},
    get mode(){return mode},get dam(){return dam},get rain(){return rainMax},
    get surface(){return field.depth[field.index(chain[0],chain[1])]},
    get lip(){return field.depth[field.index(channel(1.46),1.46)]}}
}
