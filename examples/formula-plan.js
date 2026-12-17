import {FormulaTrack} from './formula-track.js';
import {checkLivery,liveryHelp} from './formula-car-plan.js';
import {checkHarbour,harbourHelp} from './formula-harbour-plan.js';

const fail=(p,s)=>{throw new RangeError(p+' '+s)};
const number=(lo,hi,integer=false)=>(v,p)=>{
  if(!Number.isFinite(v)||integer&&!Number.isSafeInteger(v)||v<lo||v>hi)
    fail(p,'must be '+(integer?'an integer':'a number')+' from '+lo+' to '+hi)
};
const one=(...values)=>(v,p)=>{if(!values.includes(v))fail(p,'must be one of '+values.join(', '))};
const yes=one(true,false),unit=number(0,1);
const color=(v,p)=>{if(typeof v!=='string'||!/^#[a-f0-9]{6}$/i.test(v))fail(p,'must be #rrggbb')};
const label=(v,p)=>{if(typeof v!=='string'||!v.trim()||v.length>42||/[<>\x00-\x1f]/.test(v))fail(p,'requires 1 to 42 printable characters')};
const id=kind=>(v,p)=>{if(typeof v!=='string'||!v.startsWith(kind+'/')||!/^[a-z]+\/[a-z0-9][a-z0-9_-]{0,95}$/.test(v))fail(p,'must be a '+kind+'/id from salt_assets')};
const array=(min,max,rule)=>(v,p)=>{
  if(!Array.isArray(v)||v.length<min||v.length>max)fail(p,'requires '+min+' to '+max+' entries');
  for(let i=0;i<v.length;i++)rule(v[i],p+'['+i+']',i)
};
const tuple=(...rules)=>array(rules.length,rules.length,(v,p,i)=>rules[i](v,p));
const object=rules=>(v,p)=>{
  if(!v||typeof v!=='object'||Array.isArray(v))fail(p,'must be an object');
  for(const key of Object.keys(v))if(!Object.hasOwn(rules,key))fail(p+'.'+key,'is unknown');
  for(const key of Object.keys(rules))rules[key](v[key],p+'.'+key)
};
const interval=(v,p)=>{
  tuple(unit,unit)(v,p);
  if(v[1]-v[0]<.006)fail(p,'requires increasing lap fractions separated by at least 0.006')
};
const check=object({
  version:one(1),kit:one('formula'),name:label,
  environment:object({
    sun:tuple(number(-2,2),number(.05,2),number(-2,2)),sunColor:color,sunPower:number(.3,5),
    sky:color,horizon:color,sea:color,deep:color,haze:color,density:number(.0004,.004),
    cloud:unit,wetness:unit,wind:number(0,12),glare:number(0,2),exposure:number(.5,2)
  }),
  vehicle:object({
    drive:one('rwd','awd','fwd'),mass:number(620,1300),wheelbase:number(3.15,3.68),track:number(1.5,1.78),
    radius:number(.32,.37),cg:number(.3,.43),front:number(.44,.5),torque:number(220,780),
    brakeForce:number(.9,2.9),steering:number(.35,.61),steerFalloff:number(.003,.018),
    frequency:number(1.6,3),damping:number(.4,1.1),travel:number(.07,.17),grip:number(.85,2.5),
    drag:number(.25,1.4),downforce:number(0,5),gearing:number(.6,2.7),redline:number(5500,15000,true),
    abs:yes,traction:yes,livery:checkLivery
  }),
  world:object({
    seed:number(0,4294967295,true),
    course:object({
      knots:array(12,64,tuple(number(-1100,250),number(4,110),number(-860,850),number(-10,10))),
      width:number(10,18),curb:number(.6,1.8),runoff:number(3,10),gravel:array(0,14,interval),
      tunnel:interval,bridge:interval
    }),
    sections:array(2,32,object({at:unit,name:label})),
    pits:object({from:number(-180,-35),to:number(35,130),garages:number(6,24,true)}),
    stands:array(0,8,tuple(unit,unit,one(-1,1))),
    trees:number(0,2200,true),shrubs:number(0,3500,true),flags:number(0,160,true),harbour:checkHarbour
  }),
  controls:object({
    camera:one('chase','cockpit','nose'),assist:unit,deadzone:number(0,.5),follow:number(4.5,8),
    eye:number(1.3,3.7),fov:number(45,76),cockpitFov:number(48,76),shake:unit,guide:yes,sound:yes
  }),
  race:object({laps:number(1,12,true),sectors:tuple(number(.15,.55),number(.45,.87)),
    grid:number(12,55),pace:number(.7,1.12),ghost:yes}),
  identity:object({series:label,meeting:label,primary:color,ink:color,dark:color,sponsors:array(1,12,label)}),
  materials:object({road:id('material'),rock:id('material'),grass:id('material'),gravel:id('material')}),
  sounds:array(0,1,id('sound')),volume:unit
});

export function plan(scene){
  check(scene,'scene');
  const {world,race,vehicle}=scene,{course,sections,stands}=world,{knots,tunnel,bridge}=course;
  const path='scene.world.course';
  for(let i=0;i<knots.length;i++){
    const a=knots[i],b=knots[(i+1)%knots.length],d=Math.hypot(a[0]-b[0],a[2]-b[2]);
    if(d<22||d>265)fail(path+'.knots['+i+']','must be 22 to 265 horizontal metres from the next knot')
  }
  if(sections[0].at!==0)fail('scene.world.sections[0].at','must start the lap at 0');
  for(let i=1;i<sections.length;i++)if(sections[i].at<=sections[i-1].at||sections[i].at>=1)
    fail('scene.world.sections['+i+'].at','must increase and stay below 1');
  for(let i=0;i<stands.length;i++){
    const [a,b]=stands[i];
    if(b-a<.004||b-a>.075)fail('scene.world.stands['+i+']','must span 0.004 to 0.075 of a lap')
  }
  if(race.sectors[1]-race.sectors[0]<.12)fail('scene.race.sectors','must leave at least 0.12 lap between splits');
  if(tunnel[0]<.06||tunnel[1]>.93||tunnel[1]-tunnel[0]>.16)fail(path+'.tunnel','keep the tunnel between .06 and .93 and under .16 lap');
  if(bridge[0]<.06||bridge[1]>.93||bridge[1]-bridge[0]>.25||bridge[0]<tunnel[1]&&bridge[1]>tunnel[0])
    fail(path+'.bridge','keep the bridge between .06 and .93, under .25 lap and clear of the tunnel');
  const t=new FormulaTrack(course),n=t.nodes;
  if(t.length<1300||t.length>6100)fail(path+'.knots','must describe a lap between 1300 and 6100 metres');
  let low=Infinity,high=-Infinity,curve=0,grade=0;
  for(let i=0;i<n.length;i++){
    const p=n[i];
    grade=Math.max(grade,Math.abs(p.grade));curve=Math.max(curve,Math.abs(p.curve));
    low=Math.min(low,p.y);high=Math.max(high,p.y);
    if(i%5===0)for(let j=i+35;j<n.length&&j-i<n.length-35;j+=5){
      const a=n[j];
      if((p.x-a.x)**2+(p.z-a.z)**2<(2*t.wall+3)**2)
        fail(path+'.knots','road overlaps near metre '+Math.round(p.s)+' and '+Math.round(a.s))
    }
  }
  if(!Number.isFinite(curve)||curve*(t.wall+8)>.96)fail(path+'.knots','increase the minimum bend radius around the tightest corner');
  if(grade>.19)fail(path+'.knots','keep the interpolated grade below 19%');
  const harbour=checkHarbour(world.harbour),assets=[...new Set([
    ...Object.values(scene.materials),vehicle.livery.weave,...harbour.assets,...scene.sounds
  ])];
  return {kit:scene.kit,name:scene.name,assets,
    course:{metres:Math.round(t.length),rise:Math.round(high-low),minRadius:Math.round(1/curve),gradePercent:+(100*grade).toFixed(1),
      sectors:race.sectors.map(f=>Math.round(f*t.length)),laps:race.laps},
    counts:{knots:knots.length,stations:t.count,garages:world.pits.garages,stands:stands.length,
      houses:harbour.houses,sailboats:harbour.sailboats,trees:world.trees,shrubs:world.shrubs,flags:world.flags},
    costs:{simulationHz:120,contactsPerStep:4,foliageTexels:1048576,foliageCards:world.trees+world.shrubs,
      harbourBudget:harbour.budget}}
}

export function help(){
  return {
    goal:'Make an original coastal time trial. Edit the existing JSON scene, run plan, build, drive a lap and inspect the timing and telemetry.',
    course:'world.course.knots are closed [x,height,z,bankDegrees] in metres. +Z is forward at the sample grid. +X is left. Positive bank lifts the left edge. Keep a straight approach at knot zero and 22 to 265 m between neighbours.',
    track:'width 10..18 m, curb .6..1.8 m per side, runoff 3..10 m. Use lap fractions for gravel intervals, tunnel, bridge, two sector splits and ordered world.sections. Stands are [start,end,side], +1 left. Pits use metres around the finish.',
    identity:'name, identity.series, meeting and sponsors are printed at the circuit. primary, ink and dark set the racing palette. Use six-digit hex colors.',
    car:'vehicle contains physical SI tuning. For recovery lower torque or pace and raise grip. More downforce adds high-speed load. Higher steerFalloff reduces steering at speed.',
    livery:liveryHelp(),harbour:harbourHelp(),
    weather:'environment.sun points toward the sun. Independent sky, horizon, haze, sea, deep and sunColor. Wetness 0..1 changes tyre contact. Use cloud, glare, wind and exposure for the mood.',
    scene:'world.seed fixes the tree placement. trees 0..2200, shrubs 0..3500, flags 0..160. The packaged tree atlas is baked from Tevy plant models.',
    controls:'camera chase, cockpit or nose. follow and eye in metres. fov and cockpitFov in degrees. assist, shake, guide and sound tune the experience.',
    assets:'Use salt_assets to choose material/id keys. sounds is empty or contains a single loopable sound/id ambience. Keep the vehicle audio procedural. volume is 0..1.',
    race:'race.laps 1..12, grid 12..55 m before the line. pace .7..1.12 sets the guided lap speed. ghost toggles best-lap comparison.'
  }
}
