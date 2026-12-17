// A world is JSON. The CLI, local MCP host and player share this preflight.
import {validateAsset} from '../engine/asset-recipe.js';
import {validateSurface} from '../engine/surface-recipe.js';
import {validateScore} from '../engine/score.js';

const own=(o,k)=>Object.hasOwn(o,k);
function error(path,message){throw Object.assign(new TypeError(message),{code:'world',path})}
function check(v,p,message){if(!v)error(p,message)}
function fields(x,p,keys,required=''){
  check(x&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x)),p,'Expected a JSON record');
  for(const k of Object.keys(x)){
    if(['constructor','prototype','__proto__'].includes(k)||keys&&!keys.split(' ').includes(k))error(p+'.'+k,'Unknown field '+k)
  }
  for(const k of required.split(' '))if(k&&!own(x,k))error(p+'.'+k,'Required field')
}
function text(x,p,n=140){check(typeof x==='string'&&x.trim().length&&x.length<=n&&!/[\x00-\x1f]/.test(x),p,'Expected text up to '+n+' characters')}
function id(x,p){check(typeof x==='string'&&/^[a-zA-Z][\w-]{0,62}$/.test(x),p,'Use a short identifier starting with a letter')}
function number(x,p,a=0,b=1000){check(Number.isFinite(x)&&x>=a&&x<=b,p,'Expected a number in ['+a+', '+b+']')}
function vec(x,p,a=-1000,b=1000){
  check(Array.isArray(x)&&x.length===3,p,'Expected [x,y,z]');
  x.forEach((v,i)=>number(v,p+'['+i+']',a,b))
}
function color(x,p){check(typeof x==='string'&&/^#[a-f\d]{6}$/i.test(x),p,'Expected #rrggbb')}
function flag(x,p){check(typeof x==='boolean',p,'Expected a boolean')}
function opt(x,p,rules){for(const [k,fn] of Object.entries(rules))if(own(x,k))fn(x[k],p+'.'+k)}
const range=(a,b)=>(x,p)=>number(x,p,a,b);
const count=(a,b)=>(x,p)=>{number(x,p,a,b);check(Number.isInteger(x),p,'Expected a whole number')};
const scale=(x,p)=>Array.isArray(x)?vec(x,p,.001,100):number(x,p,.001,100);
const angles=(x,p)=>vec(x,p,-36000,36000);
function rows(x,p,max,fn){
  fields(x,p,null);
  check(Object.keys(x).length<=max,p,'At most '+max+' records');
  for(const [k,v] of Object.entries(x)){id(k,p+'.'+k);fn(v,p+'.'+k,k)}
}
function list(x,p,max,fn,min=0){
  check(Array.isArray(x)&&x.length>=min&&x.length<=max,p,'Expected '+min+' to '+max+' entries');
  x.forEach((v,i)=>fn(v,p+'['+i+']',i))
}
function nested(p,fn){
  try{return fn()}catch(e){error(p+(e.path??'').replace(/^\$/,''),e.message)}
}
const common='at rotate scale parent spin float glow castShadow receiveShadow visible';
const transforms={at:vec,rotate:angles,scale};
export function shapeRecipe(o){
  return {parts:[Object.fromEntries(Object.entries(o).filter(([k])=>!common.split(' ').includes(k)))]}
}
export function surfaceRecipe({emissive,emissiveIntensity,opacity,doubleSided,...spec}){
  // Match makeSurface and salt_make for a uniform colour, including the
  // implicit solid kind. Explicit size always wins.
  if(!spec.source&&(spec.kind??'solid')==='solid'&&!spec.layers?.length)return spec;
  return {size:128,...spec}
}
export function help(){
  return {
    start:{version:1,kit:'world',name:'Dämmerung',objects:{box:{shape:'box',size:[1,1,1],material:'#fcb56e'}}},
    units:'Right handed, metres, Y up. With camera at [0,0,5] looking at the origin, +X is right and -Z is forward. XYZ Euler degrees, seconds, #rrggbb colours. Child transforms are local to the parent.',
    defaults:{camera:{at:[3,2,6],look:[0,0,0],fov:45,speed:3},object:{at:[0,0,0],rotate:[0,0,0],scale:1,visible:true,castShadow:true,receiveShadow:true},environment:{sky:'#051334',horizon:'#427990',fog:'#526485',density:.018,exposure:1.1,stars:0,dust:0,aurora:0,seed:33},materialSize:{solid:1,layeredOrTextured:128},bpm:100,duration:120},
    names:'objects is a dictionary. The key is the ID, never add name or id inside its value. Use 1 to 63 characters matching ^[A-Za-z][A-Za-z0-9_-]*$. Objects, lights and camera share one namespace. Use bare IDs in look, follow, parent, target and burst. Patch /objects/box/at. For salt_scene refs use node objects/box.',
    example:{version:1,kit:'world',name:'Beacon',camera:{at:[0,1.3,5],look:'orb'},objects:{orb:{shape:'sphere',radius:.5,material:'#fec061',at:[0,1,0]}},lights:{key:{type:'point',at:[2,3,2],intensity:25}},events:[{id:'raise',on:'tap',target:'orb',title:'Lift',actions:[{target:'orb',at:[0,2,0],duration:1},{burst:'orb'}]}],sounds:[{id:'motif',synth:{kind:'cue',notes:[60,[64,67],null,72],voice:'bell',beats:.5},gain:.25,loop:true}]},
    objects:'Dictionary. Each entry is one shape from makeAsset, {asset:id}, {model:"pack/key",clip?} or {group:true}. Add parent, at, rotate, scale, spin (degrees/s), float [amplitude,Hz,phase], glow {size,color,opacity}, visible, castShadow, receiveShadow.',
    assets:'Dictionary of makeAsset recipes {materials?,parts}. Named part materials can use scene materials. Use nested parts and repeat.',
    catalog:'Search salt_assets for model IDs. Example objects.lamp = {model:"tevy/storm-lantern",at:[0,1,0]}. The isolated preview keeps geometry and material factors for KTX2 models and reports omitted maps via scene.untexturedModels. Use the local build to see these textures.',
    materials:'Dictionary of makeSurface recipes. Use procedural kind or source material/key, size, layers, emissive, emissiveIntensity, doubleSided, opacity.',
    camera:'{at:[x,y,z],look:[x,y,z] or object ID,fov,speed}. FOV is vertical degrees (12 to 110), widened automatically on narrow screens. Speed is metres per second. Drag to orbit, wheel/pinch zoom, WASD + QE move.',
    lights:'Dictionary of {type:point/directional/spot/ambient/hemisphere,color,intensity,at,follow,target,distance,angle,ground,shadow}. With no lights, a hemisphere and key are supplied. A custom light starts white at [0,5,3], intensity 1. With follow, at is an offset defaulting to zero. At most two directional or spot shadows.',
    environment:'sky, horizon, fog, density, exposure, stars, dust, seed, aurora, title, hint, finale. Omit moon, water and islands to disable. Use water:{} for level 0, waves 0.5 and reflection 0.65. islands:{} sets radius 30 and height 5.',
    moon:'environment.moon = {at:[14,6,-70],radius:4,color:"#ffeecf"} by default when enabled. at is a world-axis direction from the viewer, independent of camera position. Angular diameter is about 2 × radius / length(at) radians. Scale both by the same factor for the same size. For camera [0,1,5] looking at [0,1,0], use [12,8,-70] to place it above and right. This sky disc emits no scene light. Add a directional light for moonlight.',
    tracks:'[{id?,target,loop?,ease?,keys:[{time:0,at},{time:4,at}]}]. Targets are object/light IDs or camera. Animate at, rotate, scale, intensity, look or fov. Ease smooth or linear.',
    events:'[{id,on:"tap",target,title,actions:[{text:"..."},{time:0.2,sound:"sound/bell-small",gain:0.4},{target:"camera",at:[1,2,6],look:[0,1,0],duration:2},{burst:"box",color:"#ffcc66"}]}]. One optional on:complete event fires after tapping all targets.',
    sounds:'Score array. Each cue has exactly one source, sound (catalog or import, e.g. sound/bell-small) or synth (an object). Use time in seconds or beat, optional loop, gain, pitch, at or follow, fadeIn, fadeOut. Top-level duration repeats the score. Sound starts on a user gesture.',
    synth:'Use synth.kind cue for music. notes contains 1 to 24 steps using MIDI 24 to 108, null rests, or chords of up to 4 MIDI notes. Voice bell or pluck. beats is step length (0.125 to 4), bpm 36 to 240. See example.sounds. Also tone, contact, ember, splash, rain, wind, fire or water. Event sound actions accept sound IDs only.',
    preview:'After salt_build, call salt_capture with id, base, at:2, trigger:"orb", after:0.6. Trigger accepts tap target or tap event ID. after advances 0 to 10 seconds. Inspect scene.activated, scene.time, scene.message and scene.audio.triggered. Capture stays silent.'
  }
}

export function plan(s){
  fields(s,'$','kit version name environment camera assets materials objects lights events tracks sounds bpm duration','kit version name objects');
  check(s.version===1&&s.kit==='world','$.kit','Expected world version 1');text(s.name,'$.name',90);
  opt(s,'$',{bpm:range(20,360),duration:range(1,3600)});
  for(const key of ['assets','materials','objects','lights','tracks','events','sounds'])
    check(s[key]!==null,'$.'+key,'Omit unused sections instead of null');
  const refs=new Set(),objects=s.objects,lights=s.lights??{},mats={},recipes=new Map(),eventIds=new Set();
  const costs={triangles:0,draws:0,instances:0,geometryBytes:0,textureBytes:0,models:0};
  function file(x,p,type){
    check(typeof x==='string'&&x.length<=160,p,'Expected a short catalog key');
    const valid=type?/^[\w-]+\/[\w-]+$/.test(x)&&x.startsWith(type+'/'):/^(?!(?:sound|material)\/)[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(x);
    check(valid,p,'Expected '+(type??'pack')+'/id from the catalog');
    refs.add(x)
  }
  function object(x,p){check(typeof x==='string'&&own(objects,x),p,'Unknown object ID')}
  function target(x,p){
    if(x==='camera')return 'camera';
    if(typeof x==='string'&&own(lights,x))return 'light';
    object(x,p);return 'object'
  }
  const look=(x,p)=>typeof x==='string'?object(x,p):vec(x,p);
  fields(objects,'$.objects',null);fields(lights,'$.lights',null);
  if(own(s,'environment')){
    const e=s.environment,p='$.environment';
    fields(e,p,'sky horizon fog density exposure stars dust seed moon water islands aurora title hint finale');
    opt(e,p,{sky:color,horizon:color,fog:color,density:range(0,.3),exposure:range(.1,5),stars:count(0,8000),dust:count(0,3000),seed:count(0,2147483647),aurora:range(0,2),title:text,hint:text,finale:text});
    for(const [k,rules] of Object.entries({
      moon:{at:vec,color,radius:range(.1,200)},water:{level:range(-100,100),color,waves:range(0,2),reflection:range(0,1)},
      islands:{color,height:range(.1,80),radius:range(8,150)}
    }))if(own(e,k)){
      fields(e[k],p+'.'+k,Object.keys(rules).join(' '));opt(e[k],p+'.'+k,rules)
    }
  }
  if(own(s,'camera')){
    fields(s.camera,'$.camera','at look fov speed');
    opt(s.camera,'$.camera',{at:vec,look,fov:range(12,110),speed:range(.05,100)})
  }
  rows(s.materials??{},'$.materials',32,(m,p,k)=>{
    fields(m,p,null);opt(m,p,{emissive:color,emissiveIntensity:range(0,20),opacity:range(0,1),doubleSided:flag});
    const info=nested(p,()=>validateSurface(surfaceRecipe(m),{maxPixels:512*512}));
    costs.textureBytes+=info.bytes;
    info.sources.forEach(x=>file(x,p+'.source','material'));
    mats[k]={isMaterial:true}
  });
  const inspect=(recipe,p)=>{
    const info=nested(p,()=>validateAsset(recipe,{materials:mats,maxTriangles:250000,maxDraws:256}));
    for(const k of info.textures)if(!own(mats,k))file(k,p+'.materials','material');
    costs.geometryBytes+=info.bytes;
    check(costs.geometryBytes<=28*2**20,p,'Geometry pool exceeds 28 MiB');
    return info
  };
  rows(s.assets??{},'$.assets',64,(recipe,p,k)=>recipes.set(k,inspect(recipe,p)));
  rows(objects,'$.objects',256,(o,p,k)=>{
    check(k!=='camera'&&!own(lights,k),p,'Object, light and camera IDs must be unique');
    fields(o,p,null);
    check(['shape','asset','model','group'].filter(key=>own(o,key)).length===1,p,'Choose shape, asset, model or group');
    opt(o,p,{...transforms,parent:object,spin:angles,float:vec,castShadow:flag,receiveShadow:flag,visible:flag});
    if(o.glow!==undefined){
      fields(o.glow,p+'.glow','color size opacity');
      opt(o.glow,p+'.glow',{color,size:range(.01,100),opacity:range(0,1)})
    }
    let report;
    if(own(o,'shape'))report=inspect(shapeRecipe(o),p);
    else if(own(o,'asset')){
      fields(o,p,common+' asset');
      check(recipes.has(o.asset),p+'.asset','Unknown asset ID');report=recipes.get(o.asset)
    }else if(own(o,'model')){
      fields(o,p,common+' model clip');file(o.model,p+'.model');costs.models++;
      if(o.clip!==undefined)text(o.clip,p+'.clip')
    }else{fields(o,p,common+' group');check(o.group===true,p+'.group','Expected true')}
    if(report)for(const key of ['triangles','draws','instances'])costs[key]+=report[key]
  });
  for(const key of Object.keys(objects)){
    let o=objects[key];
    for(let i=0;o.parent;i++){
      check(i<32,'$.objects.'+key+'.parent','Cyclic or too deep hierarchy');o=objects[o.parent]
    }
  }
  check(costs.draws<=750&&costs.triangles<=600000&&costs.instances<=8192&&costs.models<=24,'$.objects','Scene exceeds geometry budget');
  check(costs.textureBytes<=32*2**20,'$.materials','Surfaces exceed 32 MiB');
  let shadows=0;
  rows(lights,'$.lights',12,(l,p,k)=>{
    fields(l,p,'type at color intensity distance follow target angle shadow ground','type');
    check(k!=='camera'&&['point','directional','spot','ambient','hemisphere'].includes(l.type),p+'.type','Choose point, directional, spot, ambient or hemisphere');
    opt(l,p,{at:vec,color,intensity:range(0,10000),distance:range(0,2000),follow:object,target:look,angle:range(1,89),shadow:flag,ground:color});
    if(l.shadow)check(++shadows<=2&&['directional','spot'].includes(l.type),p+'.shadow','Use at most two directional or spot shadows')
  });
  function frame(x,p,name,extra,animated=false){
    const type=target(name,p+'.target');
    const rules=type==='camera'?{at:vec,look:animated?vec:look,fov:range(12,110)}:
      type==='light'?{at:vec,intensity:range(0,10000)}:transforms;
    fields(x,p,extra+' '+Object.keys(rules).join(' '));
    const keys=Object.keys(rules).filter(k=>own(x,k));
    check(keys.length,p,'Supply at least one animatable property');opt(x,p,rules);
    return keys.sort().join(',')
  }
  const channels=new Set();
  list(s.tracks??[],'$.tracks',48,(t,p)=>{
    fields(t,p,'id target loop ease keys','target keys');
    opt(t,p,{id,loop:flag});
    check(t.ease===undefined||['linear','smooth'].includes(t.ease),p+'.ease','Choose linear or smooth');
    let time=-1,previous;
    list(t.keys,p+'.keys',64,(key,q,i)=>{
      const keys=frame(key,q,t.target,'time',true);
      number(key.time,q+'.time',0,3600);
      check(i?key.time>time:key.time===0,q+'.time','Start at 0 and increase time');
      check(!i||previous===keys,q,'Each key must animate the same properties');
      if(!i)for(const prop of keys.split(',')){
        const channel=t.target+'/'+prop;
        check(!channels.has(channel),q,'A track already controls '+channel);channels.add(channel)
      }
      previous=keys;time=key.time
    },2)
  });
  const targets=new Set();
  list(s.events??[],'$.events',24,(ev,p)=>{
    fields(ev,p,'id on target title actions','id on actions');id(ev.id,p+'.id');
    check(!eventIds.has(ev.id),p+'.id','Duplicate event');eventIds.add(ev.id);
    if(ev.on==='tap'){object(ev.target,p+'.target');if(ev.title!==undefined)text(ev.title,p+'.title',40)}
    else check(ev.on==='complete'&&ev.target===undefined,p+'.on','Use tap or complete');
    check(!targets.has(ev.target),p+'.target','Duplicate event target');targets.add(ev.target);
    list(ev.actions,p+'.actions',32,(a,q)=>{
      fields(a,q,null);opt(a,q,{time:range(0,120)});
      if(own(a,'text')){fields(a,q,'time text');text(a.text,q+'.text')}
      else if(own(a,'sound')){
        fields(a,q,'time sound gain pitch follow');
        file(a.sound,q+'.sound','sound');
        opt(a,q,{gain:range(0,2),pitch:range(.25,4),follow:object})
      }else if(own(a,'burst')){
        fields(a,q,'time burst color');object(a.burst,q+'.burst');opt(a,q,{color})
      }else{
        frame(a,q,a.target,'time target duration');
        opt(a,q,{duration:range(0,60)})
      }
    },1)
  });
  const score=nested('$.sounds',()=>validateScore(s.sounds??[],{duration:s.duration??120,bpm:s.bpm??100}));
  for(const [i,c] of (s.sounds??[]).entries()){
    if(c.follow!==undefined)object(c.follow,'$.sounds['+i+'].follow');
    if(c.sound!==undefined)file(c.sound,'$.sounds['+i+'].sound','sound')
  }
  check(refs.size<=64,'$','At most 64 external media IDs');
  return {kit:'world',version:1,name:s.name,objects:Object.keys(objects).length,lights:Object.keys(lights).length,
    shadows,materials:Object.keys(mats).length,recipes:recipes.size,tracks:s.tracks?.length??0,events:[...eventIds],
    sounds:score.cues,costs,assets:[...refs].sort()}
}
