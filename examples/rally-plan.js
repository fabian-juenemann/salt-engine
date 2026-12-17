import {defaultWorld,planLand,helpLand} from './rally-land-plan.js';

export const start={
  version:1,kit:'rally',name:'Küstenwald',world:defaultWorld,
  environment:{hour:16.55,rain:0,wind:.46,cloud:.39,sky:'#5484af'},
  vehicle:{paint:'#ac412b',drive:'awd',torque:336,mass:1560,grip:1.04,abs:true,traction:true},
  controls:{camera:'chase',assist:false},
  sounds:{fence:'sound/wood-crack-04',metal:'sound/metal-sheet-01',signal:'sound/switch-toggle-02'},
  barriers:[{z:66,side:-1,gap:2.16},{z:192,side:1,gap:1.84},{z:405,side:-1,gap:2.36},
    {z:792,side:1,gap:1.94},{z:1220,side:-1,gap:2.3},{z:1752,side:1,gap:2.3}]
};
function fail(p,msg){throw new RangeError(p+' '+msg)}
function check(v,base,p){
  if(v===null||typeof v!=='object'||Array.isArray(v))fail(p,'must be an object');
  for(const key of Object.keys(v))if(!Object.hasOwn(base,key))fail(p+'.'+key,'is unknown');
  for(const key of Object.keys(base))if(!Object.hasOwn(v,key))fail(p+'.'+key,'is missing')
}
function range(x,a,b,p){if(!Number.isFinite(x)||x<a||x>b)fail(p,'must be between '+a+' and '+b)}
export function plan(s){
  check(s,start,'scene');
  if(s.version!==1)fail('scene.version','must be 1');
  if(s.kit!=='rally')fail('scene.kit','must be rally');
  if(typeof s.name!=='string'||!s.name.trim()||s.name.length>34||/[<>\x00-\x1f]/.test(s.name))fail('scene.name','must have 1..34 printable characters');
  const {world,vehicle,environment:e,controls,sounds,barriers}=s;
  const land=planLand(world);
  for(const k of ['vehicle','environment','controls','sounds'])check(s[k],start[k],'scene.'+k);
  range(e.hour,0,24,'scene.environment.hour');
  for(const k of ['wind','cloud','rain'])range(e[k],0,1,'scene.environment.'+k);
  for(const [color,p] of [[e.sky,'environment.sky'],[vehicle.paint,'vehicle.paint']]){
    if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))fail('scene.'+p,'must be #rrggbb')
  }
  for(const k of ['abs','traction'])if(typeof vehicle[k]!=='boolean')fail('scene.vehicle.'+k,'must be boolean');
  if(typeof controls.assist!=='boolean')fail('scene.controls.assist','must be boolean');
  if(!['chase','cockpit','bonnet','orbit'].includes(controls.camera))fail('scene.controls.camera','must be chase, cockpit, bonnet or orbit');
  if(!['awd','fwd','rwd'].includes(vehicle.drive))fail('scene.vehicle.drive','must be awd, fwd or rwd');
  range(vehicle.torque,100,780,'scene.vehicle.torque');range(vehicle.mass,950,2450,'scene.vehicle.mass');
  range(vehicle.grip,.42,1.8,'scene.vehicle.grip');
  for(const [name,id] of Object.entries(sounds))if(typeof id!=='string'||!/^sound\/[a-z0-9][a-z0-9_-]{0,88}$/.test(id))
    fail('scene.sounds.'+name,'must be sound/id');
  if(!Array.isArray(barriers)||barriers.length>48)fail('scene.barriers','expected 0..48 timber fences');
  for(let i=0;i<barriers.length;i++){
    const b=barriers[i],p='scene.barriers['+i+']';
    check(b,start.barriers[0],p);
    range(b.z,20,world.path.at(-1)[1]-3,p+'.z');
    range(b.gap,.35,world.width*.5,p+'.gap');
    if(![-1,1].includes(b.side))fail(p+'.side','expected -1 or +1');
    for(let j=0;j<i;j++)if(Math.abs(barriers[j].z-b.z)<5)fail(p+'.z','keep fences at least 5 metres apart')
  }
  return {kit:'rally',name:s.name,assets:[...new Set([...land.assets,...Object.values(sounds)])],
    counts:{...land.counts,barriers:barriers.length},camera:controls.camera,weather:{hour:e.hour,rain:e.rain},
    costs:{simulationHz:120,contactsPerStep:4,maxPixels:2073600}}
}
export function help(){
  return {world:helpLand(),environment:'hour 0..24, rain, wind and cloud 0..1, sky #rrggbb.',
    vehicle:'paint #rrggbb. drive awd, fwd or rwd. torque 100..780 Nm. mass 950..2450 kg. grip .42..1.8. abs and traction booleans.',
    controls:'camera chase, cockpit, bonnet or orbit. assist true for a guided pass. Any steering input takes control.',
    sounds:'Three short sound/id catalog clips for hits and checkpoints. Engine and wheel noise follow the solver.',
    barriers:'Up to 48 destructible fences. z in metres along +Z, side +1 left or -1 right. gap from route centre in metres.'}
}
