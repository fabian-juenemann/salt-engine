import {planLand,helpLand} from './flight-land-plan.js';

// One strict contract for the editor, salt_build and the browser. The author
// supplies only JSON values. Media IDs are resolved against the shared catalog.
const fail=(path,message)=>{throw new TypeError(path+' '+message)};
const check=(predicate,message)=>(x,path)=>{if(!predicate(x))fail(path,message)};
const num=(lo,hi)=>check(x=>Number.isFinite(x)&&x>=lo&&x<=hi,'must be in ['+lo+', '+hi+']');
const integer=(lo,hi)=>check(x=>Number.isInteger(x)&&x>=lo&&x<=hi,'must be an integer in ['+lo+', '+hi+']');
const oneOf=(...allowed)=>check(x=>allowed.includes(x),'must be '+allowed.join(' or '));
const label=check(x=>typeof x==='string'&&x.trim().length>0&&x.length<=34&&!/[\x00-\x1f<>]/.test(x),'needs 1 to 34 printable characters');
const token=(re,message)=>check(x=>typeof x==='string'&&re.test(x),message);
const color=token(/^#[a-fA-F0-9]{6}$/,'needs an sRGB #RRGGBB colour');
const media=token(/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/,'needs a catalog ID without a path');
const key=token(/^(?:Space|Key[A-Z]|Digit[0-9])$/,'needs a KeyboardEvent.code such as KeyR');
const unit=num(0,1),coord=num(-18000,18000),flag=oneOf(true,false);
const object=fields=>(x,path)=>{
  if(!x||typeof x!=='object'||Array.isArray(x))fail(path,'must be an object');
  for(const k of Object.keys(x))if(!Object.hasOwn(fields,k))fail(path+'.'+k,'is unknown');
  for(const k of Object.keys(fields)){
    if(!Object.hasOwn(x,k))fail(path+'.'+k,'is missing');
    fields[k](x[k],path+'.'+k)
  }
};
const array=(min,max,entry)=>(x,path)=>{
  if(!Array.isArray(x)||x.length<min||x.length>max)fail(path,'needs '+min+' to '+max+' entries');
  for(let i=0;i<x.length;i++)entry(x[i],path+'['+i+']')
};
const point={x:coord,y:num(1,6500),z:coord};
const shape=object({
  version:oneOf(1),kit:oneOf('flight'),name:label,
  environment:object({
    startLight:integer(0,7),
    lights:array(1,8,object({name:label,sun:array(3,3,num(-1,1)),tint:color,energy:num(.01,10),
      sky:color,horizon:color,air:color,haze:num(.25,3),exposure:num(.35,2.4)})),
    clouds:object({base:num(150,4500),depth:num(160,2200),cover:unit,seed:integer(1,2147483647)}),
    wind:object({x:num(-15,15),z:num(-15,15),gusts:num(0,3)}),
    water:object({deep:color,shelf:color,shore:color,waves:num(0,2)}),
    bloom:num(0,.6),glare:num(0,2)
  }),
  vehicle:object({
    mass:num(800,1400),power:num(90000,190000),hardLanding:num(1.5,8),assist:flag,
    livery:object({paint:color,stripe:color,accent:color,leather:color,display:color,
      registration:token(/^[A-Z0-9-]{3,7}$/,'needs 3 to 7 capitals, digits or hyphens')})
  }),
  world:object({
    field:object({name:label,region:label,width:num(22,42),asphalt:color,markings:color,line:color,roof:color,
      hangars:array(0,8,object({x:num(118,179),z:num(-420,420),width:num(20,66),height:num(7,22),depth:num(24,92)}))}),
    route:array(3,32,object({...point,label})),start:integer(0,11),
    presets:array(1,12,object({...point,name:label,mode:oneOf('tour','start','approach','free'),
      yaw:num(-6.284,6.284),speed:num(0,90),vy:num(-18,18),throttle:unit,trim:num(-1,1),flaps:unit})),
    land:check(x=>x&&typeof x==='object'&&!Array.isArray(x),'needs a terrain profile')
  }),
  controls:object({
    sensitivity:num(.35,1.8),look:num(.25,2.5),invertPitch:flag,
    camera:object({view:oneOf('chase','cockpit','orbit'),distance:num(12,46),fov:num(38,73),cockpitFov:num(50,90),followRoll:unit}),
    keys:object({pull:key,push:key,left:key,right:key,rudderLeft:key,rudderRight:key,power:key,idle:key,
      brake:key,flaps:key,trimUp:key,trimDown:key,view:key,pause:key,restart:key,pilot:key,sound:key,hide:key,light:key,preset:key})
  }),
  materials:object({runway:media}),
  sounds:object({toggle:media,landing:media,hard:media,sea:media,rattle:media})
});

export function plan(scene){
  shape(scene,'scene');
  const {world,environment:e,controls,materials,sounds}=scene;
  if(e.startLight>=e.lights.length)fail('scene.environment.startLight','references an absent light');
  if(world.start>=world.presets.length)fail('scene.world.start','references an absent preset');
  e.lights.forEach(({sun},i)=>{
    if(sun[1]<.03)fail('scene.environment.lights['+i+'].sun[1]','needs an upward component of at least 0.03')
  });
  const seen=new Set();
  for(const [action,code] of Object.entries(controls.keys)){
    if(seen.has(code))fail('scene.controls.keys.'+action,'duplicates '+code);
    seen.add(code)
  }
  world.route.forEach((p,i)=>{
    const q=world.route[(i+1)%world.route.length];
    if(Math.hypot(p.x-q.x,p.z-q.z)<100)fail('scene.world.route['+i+']','needs at least 100 m to the next waypoint')
  });
  world.presets.forEach((p,i)=>{
    const path='scene.world.presets['+i+']';
    if(p.mode==='start'){
      if(p.y!==8||Math.abs(p.x)>world.field.width/2-2||Math.abs(p.z)>540)fail(path,'needs a runway position on the 8 m apron');
      if(p.speed!==0||p.vy!==0)fail(path,'needs speed=0 and vy=0 for a standing start')
    }else if(p.speed<20)fail(path+'.speed','needs at least 20 m/s for an airborne start')
  });
  let land;
  try{land=planLand(world.land)}catch(error){fail('scene.world.land',error.message)}
  const {assets:terrain,...counts}=land;
  const assets=[...new Set(['material/'+materials.runway,...Object.values(sounds).map(id=>'sound/'+id),...terrain])];
  return {kit:scene.kit,name:scene.name,assets,counts:{...counts,lights:e.lights.length,waypoints:world.route.length,
    hangars:world.field.hangars.length,presets:world.presets.length},
    start:world.presets[world.start].name,light:e.lights[e.startLight].name,
    costs:{maxPixels:1920*1080,cloudSteps:22,runwayMapEdge:512,audioMiB:4}}
}

export function help(){
  return {
    summary:'Edit the flight template in place. All keys are required. Metres and seconds. Y is up, +Z is south, +X is east. Aircraft yaw uses radians, landscape yaw and camera FOV use degrees.',
    environment:'lights[] holds 1..8 presets. sun points from ground to sky with y >= 0.03. Set sRGB colours, energy 0.01..10, exposure 0.35..2.4 and haze 0.25..3. startLight is zero based. Water uses deep, shelf, shore and waves 0..2.',
    weather:'clouds.base 150..4500 m, depth 160..2200 m, cover 0..1. Keep seed fixed to compare lighting at the same time. Wind x,z in m/s, gusts 0..3. Wind also affects takeoff and landing.',
    vehicle:'mass 800..1400 kg, power 90000..190000 W, hardLanding 1.5..8 m/s, assist boolean. livery has #RRGGBB paint, stripe, accent, leather, display and 3..7 character registration.',
    world:'Vika runway centre (0,8,0), length 1100, width 22..42. Edit field colours, names and hangars. route is a closed tour of 3..32 waypoints at least 100 m apart. Check terrain clearance after editing.',
    presets:'world.start is zero based. start sits on the runway at y=8 with speed=vy=0. tour follows route, approach and free permit an airborne start with speed 20..90. yaw 0 points south. throttle and flaps 0..1, trim -1..1.',
    controls:'Unique KeyboardEvent.code values KeyA..KeyZ, Digit0..Digit9 or Space. invertPitch, sensitivity, camera view chase/cockpit/orbit, distance in metres, vertical field of view in degrees.',
    media:'Use salt_assets to select catalog IDs. Set materials.runway and sounds without the material/ or sound/ prefix. Keep short one-shots within the decoded 4 MiB budget.',
    recipes:'On the stock template, replace /world/start with 2, /environment/startLight with 1 and /controls/camera/view with cockpit for a midday approach. Use P for automatic landing. For the evening tour choose 0, 2 and chase.',
    preview:'Stock tour at 0 s shows the runway, 74 s the fjord and 130 s the pass. Call saltKit.seek(seconds) then frame() before hit(x,y). Use normalized screen coordinates from the top left. Inspect report().contact, aircraft.agl and waypoints. A valid route can still hit terrain.',
    budget:'The default is uncapped and adaptive up to 2073600 pixels. Avoid fixed FHD on slow GPUs. The lean path cuts cloud steps from 22 to 14 and runway maps from 512 to 256 px. Set /environment/clouds/cover to 0 to skip volumetric integration while retaining high cirrus. Reduce /world/land/trees to trim geometry. Land uses colour maps only.',
    checks:'Use F2 and report().frame for timing, width, height, draws and triangles. memory and resources.chargedBytes are estimates with overlapping scope. Do not add them. Compare moving runs without screenshot capture. Check the stock route and automated landing with node tools/check-aircraft-ride.mjs.',
    land:helpLand()
  }
}
