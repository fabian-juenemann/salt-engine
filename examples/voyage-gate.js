import * as T from 'three';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {Lighting} from '../engine/lighting.js';
import {CloudSky} from '../engine/clouds.js';
import {SunCache} from '../engine/sun.js';
import {loadModel} from '../engine/models.js';
import {ScaleTrack,curveJoin} from '../engine/scale-track.js';
import {triplanarGLSL} from '../engine/static-surface.js';
import {smooth,lerp,clamp} from '../engine/math.js';
import {aim,landMap} from './voyage-city.js';
import {geoFrame} from './voyage-earth.js';
import {pariserPlatz} from './voyage-square.js';

const U=value=>({value}),axis=.1092;
// Metres above the pin, east, south, aim, FOV, roll. Slow down near the
// monument. The last approach is logarithmic so it survives a change of unit.
const entry=new ScaleTrack([
 [75.7,754,148,-21,0,0,0,47,.018],
 [77.25,242,67,-16,0,0,0,47,.002],
 [79,83,59,-9.6,0,0,0,50,0],
 [80.45,34.8,53,-3.3,1,7,.2,48,-.009],
 [82.1,13.4,47.5,6.3,2,11.4,.1,46,-.013],
 [83.9,5.25,40.5,9.1,1.3,11.8,-.4,45,.014],
 [85.46,2.4,35.8,6.1,1.7,10.8,-.4,49,.018],
 [86.8,1.25,31.4,2.3,3,9.7,-.5,54,-.003],
 [87.85,.79,27.2,-.33,10.5,5.87,-1.34,59,-.017],
 [88.67,.51,24.3,-1.55,17.4,.84,-2.61,57,.006],
 [89.46,.344,22.64,-2.16,20.68,.016,-2.45,51,.028],
 [90.2,.184,21.5,-2.34,21,.0004,-2.4,44,.022],
 [91.2,.052,21.096,-2.39,21,0,-2.402,41,0],
 [92.22,.014,21.027,-2.394,21,.00038,-2.401,38,-.022],
 [94,.005,21.011,-2.397,21,.00071,-2.4,34,-.014]
],{log:[0]});

const widthAt=t=>.45*smooth(78.3,82.1,t)*(1-smooth(86.7,89.3,t));

// At the foot of the gate the target distance shrinks from more than
// twenty metres to under two. Interpolating target positions magnifies
// small lead changes into an abrupt whip. Join the projected aim instead.
const lower=87.2,match=89.46;
function bearing(t){
 const [h,x,z,tx,ty,tz]=entry.sample(t);
 return [x-tx,x*widthAt(t),ty-h,tz-z]
}
const lowerAim=curveJoin(lower,match,bearing,.0005);
const vertical=(v,portrait)=>v[2]/(v[0]+v[1]*portrait);
const lateral=(v,portrait)=>v[3]/(v[0]+v[1]*portrait);

export function gateCamera(t,ctx,point,frame){
 const {camera,portrait,lens}=ctx;
 // Share both neighbours of the last aerial key so that the Hermite
 // tangents agree there. Do not mix in geoFrame's clamped end at 79 s.
 geoFrame(t,point);
 const [h,x,z,tx,ty,tz,fov,roll]=entry.sample(t,frame);
 const east=x*(1+portrait*widthAt(t));
 camera.position.set(east,h,z);
 let y=ty,south=tz;
 if(t>lower&&t<match){
   y=h+(east-tx)*lowerAim(t,vertical,portrait);
   south=z+(east-tx)*lowerAim(t,lateral,portrait)
 }
 aim(camera,t,tx,y,south,roll);
 const transfer=smooth(77.25,79,t);
 const near=clamp(.05*h,.00012,.26);
 // Preserve the background avenue until the lens has pitched down.
 const far=Math.max(65+344*(1-smooth(90.24,91.14,t)),1800*(1-smooth(85,90,t)));
 camera.near=transfer===1?near:lerp(h*.01,near,transfer);
 camera.far=transfer===1?far:lerp(Math.max(2700,h*16),far,transfer);
 camera.fov=fov+portrait*(11+12*smooth(79,82,t)*(1-smooth(87,89.7,t)));
 lens.exposure=1-.244*smooth(77.55,80.9,t);lens.bloom=.14-.027*smooth(80,85,t);
 lens.sharpness=lerp(.1,ctx.lean?.2:.31,transfer);
 lens.grade.set(lerp(1,1.048,transfer),lerp(1.03,.991,transfer),.012*transfer,lerp(.114,.118,transfer));
 lens.uniforms.knee.value=lerp(.90,.93,transfer);
 lens.focus=Math.max(.001,Math.hypot(east-tx,h-y,z-south));
 lens.aperture=smooth(88.5,92,t)*2.9
}

const palette={stone:0xc9b48e,trim:0xddca9f,recess:0x5b4b36,relief:0xa28e68,bronze:0x4d8177};
async function temple(ctx,map,light,shadow,fade,parallax,atlas){
 const data=ctx.own(await loadModel('gate/brandenburg-gate-near.glb',{meshopt:MeshoptDecoder,signal:ctx.signal}));
 await ctx.cooperate?.();
 const actor=ctx.own(data.instantiate()),gate=actor.root;
 gate.rotation.y=axis-96.5143014398831*Math.PI/180+Math.PI*.5;gate.position.z=-.15;
 gate.traverse(node=>{
   if(!node.isMesh)return;
   const name=node.material.name,cu=name==='bronze';
   node.material=light.surface({
     name:'Tor / '+name,color:palette[name],roughness:cu?.43:.77,metalness:cu?.51:0,ao:cu?.81:.9,wet:false,
     soft:ctx.lean?false:'pcf',side:T.DoubleSide,
     uniforms:{rock:U(map),show:fade,copper:U(+cu),parallax,...atlas.material.uniforms},
     vertexHeader:'uniform float parallax;varying vec2 originalXZ;',
     world:`
       // Begin with an orthographic footprint. Let the roof and the
       // Quadriga acquire their natural parallax only once the photo is gone.
       originalXZ=worldPos.xz;
       if(parallax<1.)worldPos.xz+=(cameraPosition.xz-worldPos.xz)*worldPos.y*(1.-parallax)/max(1.,cameraPosition.y);
     `,
     fragmentHeader:atlas.material.fragmentHeader+triplanarGLSL+'uniform sampler2D rock;uniform float show,copper;varying vec2 originalXZ;',
     shade:`
       if(show<1.){
         // Intersect this camera ray with the aerial plane. The branch
         // is uniform across the entire draw, including derivative quads.
         vec2 st=(cameraPosition.xz+(P.xz-cameraPosition.xz)*cameraPosition.y/max(1.,cameraPosition.y-P.y))*vec2(1.,-1.);
         vec3 photo=saltGroundColour(st,dFdx(st),dFdy(st));
         color=mix(photo,airPerspective(color,-V,dist),show);
         dist=0.;
       }
     `,
     paint:`
       vec2 p=vec2(dot(originalXZ,vec2(.99404,-.108983)),dot(originalXZ,vec2(.108983,.99404)));
       vec3 q=vec3(p.x,P.y,p.y);
       vec3 c=saltTriplanar(rock,q,N,.228);
       float tile=dot(c,vec3(.58,.8,.42));
       float crust=texture2D(saltNoise,q.zy*.154+q.x*.203).r;
       float dust=texture2D(saltNoise,q.xz*.049+q.y*.073).r;
       float fresh=smoothstep(.04,1.92,P.y);
       float damp=1.-smoothstep(.0,.68,P.y+.54*(dust-.43));
       base*=mix(vec3(.71,.64,.53),vec3(1.),fresh);
       base*=mix(.53+.63*tile+.12*dust, .62+.34*crust+.69*dust,copper);
       base*=1.-damp*.38;
       // Fine mortar lines between sandstone drums soften to zero
       // contrast when they fall below a pixel in the aerial view.
       float course=P.y*.829;
       float width=max(.002,fwidth(course));
       float seam=1.-smoothstep(.002,.003+width,abs(fract(course+.5)-.5));
       float wall=(1.-copper)*(1.-abs(N.y))*(1.-smoothstep(11.9,12.41,P.y));
       base*=1.-wall*(.22*seam*min(1.,.013/width)+.055*(dust-.4));
       float roof=step(.84,N.y)*max(step(19.05,P.y),step(10.7,P.y)*step(16.95,abs(p.y)));
       float verdigris=(1.-copper)*roof;
       base=mix(base,vec3(.255,.412,.362)*(.61+.51*dust+.29*crust),verdigris);
       metal+=.28*verdigris;
       float innerGate=1.-smoothstep(2.4,6.56,abs(p.x));
       float inHall=innerGate*(1.-smoothstep(13.,17.,P.y));
       ao*=1.-.44*inHall;
       ao*=mix(.76,1.,smoothstep(.0,1.1,P.y));
       rough+=.18*(crust-.5);
       N=normalize(N+.061*(vec3(crust,dust,c.r)-.5));
     `
   })
 });
 shadow.cast(gate);ctx.scene.add(gate);
 return actor
}
function square(ctx,light,small,large,atlas,stone,fade){
 // At a grazing view the two coincident planes used to produce depth
 // interference. Sample the same orthophoto on the final pavement instead.
 const material=light.surface({name:'Pariser Platz / Granit',roughness:.714,reflection:.82,wet:false,
    soft:ctx.lean?false:'pcf',uniforms:{
      pave:U(small),blocks:U(large),show:fade,gate:stone,...atlas.material.uniforms
    },
    fragmentHeader:atlas.material.fragmentHeader+`
      uniform sampler2D pave,blocks;
      uniform float show,gate;
      float insideBox(vec2 q,vec2 size,float softness){
        return 1.-smoothstep(0.,softness,max(abs(q.x)-size.x,abs(q.y)-size.y));
      }
    `,
    paint:`
      vec2 p=vec2(dot(P,vec3(.99404,0.,-.108983)),dot(P,vec3(.108983,0.,.99404)));
      vec2 q=p+vec2(.1391,.1047);
      float az=abs(p.y);
      float street=1.-smoothstep(6.91,7.,az);
      float band=1.-smoothstep(.18,.22,abs(az-7.2));
      vec3 stones=texture2D(pave,q/5.4).rgb;
      vec3 slab=texture2D(blocks,q/1.82).rgb;
      float spot=texture2D(saltNoise,p*.0071).r;
      base=mix(stones*1.12,slab*1.61,.12+.88*max(band,street));
      base*=mix(vec3(.93,.953,.972),vec3(1.07,1.011,.92),spot);
      base*=1.-.16*street;
      float column=length(vec2(abs(p.x)-5.,abs(mod(p.y+3.,6.)-3.)));
      ao=.96-.46*(1.-smoothstep(.68,3.,column))*(1.-smoothstep(14.,17.,az));
      ao*=mix(.56,1.,smoothstep(3.,7.,abs(p.x)));
      float earth=texture2D(saltNoise,q*.63).r;
      rough+=.16*(earth-.5);
      N=normalize(N+vec3(stones.r-slab.g,0.,earth-.5)*.11);

      // Curved carriageway of the Platz des 18. März leading to the
      // tree-lined Straße des 17. Juni. Close-up paving stays untouched.
      if(p.x< -15.){
        float arc=length(vec2(p.x+7.,p.y));
        float radial=abs(arc-50.);
        float bend=mix(radial,abs(p.x+22.),smoothstep(34.,62.,az));
        float d=min(bend-7.3,max(az-13.,p.x+54.));
        float boulevard=1.-smoothstep(-.05,.05,d);
        vec3 tar=vec3(.087,.091,.099)*(.8+.34*earth+.23*spot);
        float mark=step(.16,abs(fract(p.x*.101)-.5))*(1.-smoothstep(.03,.15,abs(mod(az+1.6,3.2)-1.6)));
        float curb=1.-smoothstep(.054,.14,abs(d));
        tar+=vec3(.35)*mark*step(p.x,-68.);
        tar+=vec3(.31)*(1.-smoothstep(.04,.12,abs(d+.49)));
        base=mix(base,tar,boulevard);
        base=mix(base,vec3(.48),curb);
        float grass=smoothstep(.55,1.2,-p.x-(35.+41.*(1.-smoothstep(24.,73.,az)))+spot)*smoothstep(16.,17.,az);
        float median=(1.-smoothstep(1.49,1.64,az))*smoothstep(72.,74.,-p.x);
        base=mix(base,vec3(.057,.089,.033)*(.61+spot+.37*earth),max(grass,median));
        float canopyShadow=grass*(.67-.49*smoothstep(.35,.91,spot+.24*(earth-.5)));
        base*=1.-canopyShadow;
        ao*=mix(1.,.32,grass);
      }
    `,
    shade:`
      // Clear the original roof, the photographed Quadriga and their
      // westward shadows together. Near/far photo gains match landMap.
      float footprint=insideBox(p-vec2(1.,-.6),vec2(24.,35.),3.);
      float west=insideBox(p-vec2(-172.,0.),vec2(172.,103.),43.);
      float plaza=insideBox(p-vec2(5.,0.),vec2(33.,30.),6.);
      float mix3d=max(footprint*gate,max(plaza,west)*show);
      color=mix(color,saltAir,smoothstep(220.,410.,dist)*show);
      vec2 st=P.xz*vec2(1.,-1.);
      vec2 dx=dFdx(st),dy=dFdy(st);
      if(mix3d<.99999){
        vec3 photo=saltGroundColour(st,dx,dy);
        color=mix(photo,airPerspective(color,-V,dist),mix3d);
        dist=0.;
      }
    `
 });
 atlas.ground.material=material;
 atlas.ground.renderOrder=2
}

export async function monument(ctx){
 const {scene,own,load,lean,small}=ctx;
 const shadow=own(new SunCache({size:small?1024:2048,span:68,depth:165,interval:Infinity,bias:.000115}));
 const light=own(new Lighting({shadow,direction:[.786,.813,.525],energy:[4.66,3.98,3.21],haze:.00225,reflection:.85}));
 const sky=own(new CloudSky(light,{size:small?128:256,seed:437,shadows:false,stars:false,detail:!lean}));
 scene.add(sky.mesh);
 const u=light.uniforms;
 u.saltCloud.value=.41;
 u.saltZenith.value.setRGB(.113,.324,.781);
 u.saltHorizon.value.setRGB(.85,.962,1.12);u.saltAir.value.setRGB(.85,.888,.967);
 u.saltGround.value.setRGB(.43,.354,.265);
 const atlas=own(await landMap(ctx,6));
 const [map,cobble,slab,leaves]=await Promise.all([
   load('gate/sandstone_blocks_04-color.jpg',true,small?512:1024),
   load('gate/acg_pavingstones151-color.webp',true,small?512:1024),
   load('gate/granite_tile_03-color.webp',true,small?512:1024),
   load('gate/canopy.webp',true,512)
 ]);
 for(const tex of [map,cobble,slab])tex.anisotropy=lean?1:4;
 const show=U(0),reveal=U(0),parallax=U(0);
 const actor=await temple(ctx,map,light,shadow,show,parallax,atlas);
 square(ctx,light,cobble,slab,atlas,show,reveal);
 await ctx.cooperate?.();
 const place=pariserPlatz(ctx,light,shadow,leaves,axis);
 const center=new T.Vector3(2,7,0);
 const row=new Float64Array(8),frame=new Float64Array(entry.size);
 return {
   camera(t,ctx){
     gateCamera(t,ctx,row,frame);
     light.setTime(t);
     sky.offset.set(-t*.0041,-t*.00052,.4-t*.006,.017);
     show.value=smooth(77.28,78.09,t);
     parallax.value=smooth(78.09,79.63,t);
     reveal.value=smooth(77.94,79.08,t);
     place.set(t);
     atlas.set(t,row[7]);atlas.material.mist=smooth(78.8,81.4,t);
     actor.root.visible=show.value>0
   },
   before(t,ctx){
     place.cull(t,ctx.camera);
     if(actor.root.visible&&shadow.dirty)shadow.update(ctx.renderer,scene,u.saltSun.value,center,t)
   },
   invalidate(){shadow.invalidate()},
   report:()=>({height:frame[0]||ctx.camera.position.y,stone:show.value,street:reveal.value,shadows:shadow.count,visitors:place.count,submitted:place.submitted()})
 }
}
