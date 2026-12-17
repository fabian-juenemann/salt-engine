import {DoubleSide,FrontSide,MeshBasicMaterial} from 'three';
import {Lighting} from '../engine/lighting.js';
import {LocalLights} from '../engine/local-lights.js';
import {SunCache} from '../engine/sun.js';
import {ReflectionProbe} from '../engine/reflections.js';
import {ceramicTiles} from '../engine/ceramics.js';
import {Batch,vec} from './portal-art.js';
import {morning,sunlight,moon,lamps,postZ,gateWidth,archBase,gantryZ,roofPitch} from './portal-layout.js';

const tile=ceramicTiles({},{
  size:[.14,.14],joint:.0036,bevel:.005,grout:0x9d7157,variation:.21,slope:.32,bow:.033
});
const facade=`
  float stamp(vec2 cell){
    vec2 a=abs(cell);
    vec2 b=abs(vec2(cell.x+cell.y,cell.x-cell.y)*.7071);
    return min(max(a.x,a.y),max(b.x,b.y));
  }
  vec3 enamel(vec2 st,vec3 tone){
    vec2 xy=fract(st/.56)-.5;
    float star=stamp(xy);
    float dw=clamp(fwidth(st.x+st.y)*1.5,.003,.085);
    float inner=stamp(fract(st/.28)-.5);
    float band=1.-smoothstep(.013,.013+dw,abs(star-.29));
    vec3 blue=mix(vec3(.006,.078,.092),vec3(.012,.221,.20),smoothstep(.12,.22,star));
    blue=mix(blue,vec3(.75,.49,.20),band);
    blue=mix(blue,vec3(.80,.67,.40),1.-smoothstep(.065,.065+dw,star));
    blue=mix(blue,vec3(.01,.033,.052),smoothstep(.31,.345,star));
    blue=mix(blue,vec3(.05,.35,.32),smoothstep(.345,.365,star)*(1.-smoothstep(.18,.22,inner)));
    return blue*(.81+.34*tone.r);
  }
`;

// Compress only the highlight shoulder. A single scale preserves hue and
// keeps the canvas and portal render targets in the same display range.
export const shoulderLight=`
  float peakLight=max(color.r,max(color.g,color.b));
  if(peakLight>.66)color*=(.66+.34*(1.-exp2(-4.24*(peakLight-.66))))/peakLight;
`;
const layer=`
  vec3 axes=abs(geometricNormal);
  vec2 st=axes.y>max(axes.x,axes.z)?P.xz:(axes.z>axes.x?P.xy:P.zy);
  float seal=dustLevel(st*.397);
  vec3 grain=texture2D(saltNoise,st*3.4).rgb;
  float wear=(seal-.5)*.198+(grain.r-.5)*.21+(grain.g-.5)*.13-grain.b*.46;
  base*=1.+wear;
  float contact=texture2D(shadowFeet,(P.xz+vec2(7.,1.))/14.).r;
  float height=P.y-localBed(P);
  ao*=mix(contact,1.,smoothstep(.0,.36,height));
  ao*=1.-.41*(1.-axes.y)*(1.-smoothstep(.0,.223,height));
`;
// The reverse light ray crosses the same aperture as the walker. Project
// the roof timbers to their rotated coordinates after the half-turn, so
// the daylight continues onto the damp deck without a second shadow map.
const dayThroughArch=`
  if(P.z<2.42){
    const vec3 sun=normalize(vec3(-${morning[0]},${morning[1].toFixed(1)},-${morning[2]}));
    vec2 throat=P.xy-P.z*sun.xy/sun.z;
    throat.y=max(0.,throat.y-${archBase});
    float width=.021+P.z*.018;
    float window=1.-smoothstep(${gateWidth*.5}-width,${gateWidth*.5}+width,length(throat));
    vec2 roof=-P.xz-sun.xz*((6.25-P.y)/sun.y);
    float slat=abs(fract((roof.y+${Math.tan(roofPitch).toFixed(6)}*roof.x-${gantryZ(0)})/${(gantryZ(1)-gantryZ(0)).toFixed(3)}+.5)-.5);
    float amount=window*mix(.19,1.,smoothstep(.059,.157,slat));
    vec3 halfRay=normalize(sun+V);
    vec3 light=directBRDF(base,f0,metal,rough,nv,max(0.,dot(N,sun)),sat(dot(N,halfRay)),sat(dot(sun,halfRay)));
    color+=light*vec3(2.03,1.51,1.045)*amount;
  }
`;
const coat={
  cliff:`
    float tide=P.y+.083*(grain.r-.5)+.19*(seal-.5);
    float wet=1.-smoothstep(-.47,-.18,tide);
    float snow=smoothstep(.43,.88,geometricNormal.y+.17*grain.r-.07)
      *smoothstep(-.19,.39,tide+.33*(seal-.5));
    float stoneGrain=clamp(base.g*2.7,.0,.76);
    base=mix(base*vec3(1.61,1.52,1.47)*(1.-.33*wet),
      vec3(.45,.53,.61)*(.48+.42*grain.r+.49*stoneGrain),snow);
    rough=mix(.72+.16*grain.r,.275+.16*stoneGrain,wet);
    metal=0.;
  `,
  deck:`
    float moisture=smoothstep(.22,.74,seal*.56+texture2D(saltNoise,P.xz*.19).r*.63);
    rough=mix(clamp(rough,.53,.78),.227,moisture*.83);
    base*=1.-moisture*.25;
    N=normalize(mix(geometricNormal,N,.96));
  `,
  post:`
    rough=mix(.41,.82,seal);
    base*=.91-.28*(1.-smoothstep(-.16,.22,height));
  `,
  bronze:`
    rough=clamp(rough*.71+.035*grain.g,.18,.58);
    metal=clamp(.65+.26*metal-.31*grain.b,.33,.92);
  `,
  patina:`
    rough=clamp(rough,.27,.68);
    metal=.53-.38*seal;
  `,
  stone:`
    rough=.47+.24*seal;
    base*=.91+.094*grain.r;
  `,
  marble:`
    rough=.24+seal*.19+grain.b*.08;
  `,
  wall:`
    base*=.74+.34*seal;
    rough=.79+.1*grain.r;
  `,
  tile:`
    base=enamel(st,base)*(1.+wear*.96);
    rough=.21+.154*seal;
  `+tile.coat
};
const header=`
  uniform sampler2D shadowFeet;
  uniform float charged;
  float dustLevel(vec2 uv){return texture2D(saltNoise,uv).r;}
`;
const changes={
  post:[1.32,1.35,1.48],deck:[1.05,1.04,1.03],stone:[1.83,1.76,1.62],
  wall:[1.13,1.04,1.02],bronze:[1.86,1.92,1.93],patina:[1.39,1.27,1.27]
};
const relief={deck:.95,post:.84,marble:.83,stone:.74,wall:1.04,cliff:1.19,bronze:.66,patina:.66};

function deckProfile(sea){
  const level=sea?'.145*clamp(floor((p.z-6.)/.6)+1.,0.,3.)':'0.';
  return 'float localBed(vec3 p){return '+level+';}\n'
}

function finish(room,name,baked=false){
  const tilework=name==='tile',sheet=room.inventory.maps.get(name);
  const correction=changes[name];
  const options={
    name:'Windwechsel '+name,vertexColors:true,
    side:['deck','marble','post','cliff'].includes(name)?FrontSide:DoubleSide,
    shadow:name!=='cliff',lamp:name==='cliff'?false:room.lamp,soft:baked||name==='stone'?true:'pcf',
    normalScale:relief[name]??.69,wet:false,roughness:.48,
    reflector:room.probe,uniforms:{shadowFeet:{value:room.mask},charged:room.pulse,...(tilework?tile.uniforms:{})},
    fragmentHeader:deckProfile(room.sea)+header+(tilework?tile.fragmentHeader+facade:''),
    coat:layer+(sheet&&correction?'base*=vec3('+correction.join(',')+');\n':'')+(coat[name]||''),
    shade:name==='deck'?dayThroughArch:'',medium:shoulderLight
  };
  let paint=sheet?sheet.options(options):options;
  if(baked&&room.inventory.atlas)paint=room.inventory.atlas.surface(paint);
  return room.rig.surface(paint)
}

// Adapt the embedded glTF maps to Salt's light rig. Clones reuse the same
// immutable texture sources and vertex buffers via ModelCatalog.
function objectPaint(room,original,name){
  const prev=room.paintCache.get(original);
  if(prev)return prev;
  const glass=/glass/i.test(original.name),bulb=/_lamp$/i.test(original.name);
  let replacement;
  if(bulb){
    replacement=new MeshBasicMaterial({color:0xffe6aa})
  }else if(glass){
    replacement=room.rig.glass({tint:0xe9a64a,opacity:.27,edge:.61,roughness:.12,
      side:DoubleSide,lamp:false,reflector:room.probe,emission:0xf8a653,intensity:.27})
  }else{
    const arm=original.roughnessMap;
    const leaf=name==='lemon'||name==='palm';
    const options={
      name:'Windwechsel '+name,side:DoubleSide,color:original.color,
      lamp:name==='boat'?false:room.lamp,shadow:name!=='boat',soft:'pcf',
      map:original.map,normalMap:original.normalMap,normalScale:.79,reflector:room.probe,
      uniforms:{ormMap:{value:arm},shadowFeet:{value:room.mask}},
      fragmentHeader:deckProfile(room.sea)+'uniform sampler2D ormMap,shadowFeet;',
      coat:`
        vec3 layer=texture2D(ormMap,uv0).rgb;
        ao*=`+(original.aoMap?'layer.r':'1.')+`;
        rough=clamp(layer.g,.22,.93);
        metal=layer.b*${(original.metalness??1).toFixed(4)};
        float contact=texture2D(shadowFeet,(P.xz+vec2(7.,1.))/14.).r;
        ao*=mix(contact,1.,smoothstep(.019,.182,P.y-localBed(P)));
      `+(leaf?`
        float blade=smoothstep(-.03,.024,base.g-base.r);
        base*=mix(vec3(1.),vec3(.75,.91,.72),blade);
        emit+=base*max(0.,dot(-N,saltSun))*.45*blade;
      `:''),
      medium:shoulderLight
    };
    replacement=room.rig.surface(options)
  }
  room.paintCache.set(original,replacement);
  return replacement
}

export function fittings(room,inventory,noise,low){
  const {sea,scene,anchor}=room;
  const shadow=room.shadow=new SunCache({
    size:low?1024:sea?1536:2048,span:sea?14:16.5,depth:34,bias:.000287,
    strength:.96,interval:Infinity,penumbra:!low&&!sea?.0077:0,maxRadius:7
  });
  const lamp=room.lamp=new LocalLights(sea?10:7);
  const probe=room.probe=new ReflectionProbe({
    size:low?96:192,position:[0,1.53,4.36],near:.045,far:138,power:sea?.89:1.02,
    ...(!sea?{min:[-5.62,0,0],max:[5.62,6.4,11.22]}:{}),exclude:[anchor]
  });
  room.inventory=inventory;
  const light=room.rig=new Lighting({
    direction:sea?moon:morning,energy:sea?[.56,.81,1.14]:sunlight,
    haze:sea?.0087:.0025,shadow,lamp,noise
  });
  const u=light.uniforms;
  if(sea){
    u.saltZenith.value.setRGB(.165,.291,.42);
    u.saltHorizon.value.setRGB(.196,.29,.39);
    u.saltGround.value.setRGB(.028,.057,.091);
    u.saltAir.value.setRGB(.044,.088,.141);
    let lampId=1;
    for(const sign of [-1,1])for(let i=0;i<7;i+=2)
      lamp.set(lampId++,[sign*3.332,1.351+(i>4?.435:0),postZ(i)],0xffa552,2.77,3.98,.158)
  }else{
    u.saltZenith.value.setRGB(.417,.552,.812);
    u.saltHorizon.value.setRGB(.541,.648,.792);
    u.saltGround.value.setRGB(.467,.261,.137);
    u.saltAir.value.setRGB(.906,.698,.462);
    for(let i=0;i<lamps.length;i++)lamp.set(i+1,lamps[i],0xffad59,1.26,3.18,.19);
    lamp.set(5,[0,1.65,.17],0x57ddfb,.96,2.55,.65);
    lamp.set(6,[.07,1.54,9.79],0xffe6be,2.53,3.98,.49)
  }
  const center=vec(0,1.54,5.32);
  room.bake=renderer=>{
    shadow.update(renderer,scene,u.saltSun.value,center);
    probe.capture(renderer,scene)
  };
  room.paintCache=new Map();
  room.place=(name,x,y,z,height,yaw=0,moving=false)=>{
    const root=inventory.place(name,scene,x,y,z,height,yaw);
    if(!root)return null;
    root.traverse(node=>{
      if(!node.isMesh)return;
      node.material=objectPaint(room,node.material,name);
      if(!node.material.transparent)node.renderOrder=-2;
      if(node.material.transparent||moving)node.castShadow=false
    });
    if(moving)probe.exclude(root);
    else if(sea)room.mirror.exclude(root);
    return root
  };
  const batches=new Map();
  room.part=(name,chart='')=>{
    const key=name+'|'+chart;
    if(!batches.has(key))batches.set(key,{name,chart,batch:new Batch(name)});
    return batches.get(key).batch
  };
  room.build=()=>{
    for(const {name,chart,batch} of batches.values()){
      if(!batch.count)continue;
      const mesh=batch.mesh(scene,finish(room,name,!!chart));
      mesh.name='Windwechsel '+name;
      if(chart)mesh.renderOrder=1;
      if(name==='cliff')mesh.castShadow=false;
      // A ray linking two points over the opaque convex deck cannot reach
      // the water below it. Only the rocks and off-pier traffic can reflect.
      else if(sea)room.mirror.exclude(mesh);
      if(chart&&inventory.atlas)inventory.atlas.assign(mesh,chart,{project:true})
    }
    scene.traverse(node=>{
      if(node.isMesh&&node.castShadow)node.layers.enable(shadow.layer)
    });
    batches.clear()
  };
  room.finish=name=>finish(room,name);
  room.batch=room.part('stone')
}
