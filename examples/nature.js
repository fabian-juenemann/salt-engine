import * as T from 'three';
import {Stage,frontToBack,settled} from '../engine/runtime.js';
import {Lighting} from '../engine/lighting.js';
import {CloudSky} from '../engine/clouds.js';
import {SunCache} from '../engine/sun.js';
import {features,chooseProfile} from '../engine/capabilities.js';
import {Input,CameraRig} from '../engine/input.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {PlanarReflection} from '../engine/planar.js';
import {TimeDomains} from '../engine/time.js';
import {lakesideLight,meadowLights} from './nature-light.js';
import {growShore,shallows,submerged,grassShadow,reflectionRows,soilSpan} from './nature-shore.js';
import {spruce,spruceLight} from './nature-treeline.js';
import {followBird,shoreSounds,shoreView,visitorWings} from './nature-flight.js';
import {Rain} from '../engine/rain.js';
import {rainContact} from '../engine/surface-contacts.js';
import {terrainAxis,terrainGrid as grid,terrainSample} from '../engine/terrain-grid.js';
import {uploadInstances} from '../engine/crowd-stream.js';
import {ParticleCloud} from '../engine/particles.js';
import {Mixer} from '../engine/audio.js';
import {Soundscape} from '../engine/soundscape.js';
import {Vegetation} from '../engine/vegetation.js';
import {WeatherCycle,Snow} from '../engine/weather.js';
import {LightControl} from '../engine/light-control.js';
import {TrailField} from '../engine/trails.js';
import {Reservoir,RunoffField} from '../engine/runoff.js';
import {RunoffFilm} from '../engine/runoff-film.js';
import {Pollinators} from '../engine/pollinators.js';
import {Birds,birdCall} from '../engine/birds.js';
import {Hares} from '../engine/hares.js';
import {clamp,damp,lerp,random,smooth,TAU} from '../engine/math.js';

const $=id=>document.getElementById(id);
const show=(id,on)=>$(id).setAttribute('aria-pressed',String(on));
const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const lake=-.19,reflectionLayer=4,up=v(0,1,0);
const url=new URLSearchParams(location.search);
const table=Float32Array.from({length:16384},random(878));
function noise(x,z){
  const u=Math.floor(x),w=Math.floor(z),a=smooth(0,1,x-u),b=smooth(0,1,z-w);
  const x0=u&127,x1=(u+1)&127,z0=(w&127)*128,z1=((w+1)&127)*128;
  return lerp(lerp(table[z0+x0],table[z0+x1],a),lerp(table[z1+x0],table[z1+x1],a),b)
}
function ground(x,z){
  const shore=-2.35+.49*Math.sin(x*1.19)+.17*Math.cos(x*2.8)-.028*x*x;
  const bank=smooth(3,14,Math.abs(x))*(.32+.94*noise(.41*x,.32*z));
  const rough=.083*(noise(x*1.8,z*1.5)-.5)+.031*(noise(x*3.79,z*4)-.5)+.011*(noise(x*9,z*10)-.5);
  const submerge=smooth(7.7,17.4,-z)*smooth(11,17,Math.abs(x));
  return -.55+(.57+rough+bank)*smooth(shore-1.6,shore+.84,z)*(1.-submerge)
}
function waterline(x){
  const cove=Math.exp(-((x-2.8)**2)/24);
  return 18.3+4.3*Math.cos(.237*x)+6.8*cove+6.7*(noise(x*.16,.41)-.5)+1.4*noise(x*.89,9)
}
function terrain(x,z){
  const d=-z,reach=d-waterline(x),foothill=smooth(.15,10.8,reach);
  const crease=1-Math.abs(2*noise(.078*x,.086*z)-1);
  const face=1-Math.abs(2*noise(.17*x+1.5*crease,.19*z)-1);
  const fine=1-Math.abs(2*noise(.37*x,.41*z)-1);
  const bulk=.29+.55*noise(x*.031,d*.044)+.23*crease+.17*face+.064*fine;
  const pass=smooth(.03,.46,Math.abs(x/(4.7+d)-.396));
  const shoulder=.9+1.87*noise(.094*x,.14*z)+.27*fine;
  const ridge=1.95+smooth(27,65,d)*(10.+14.*noise(x*.047,z*.045)+3.6*crease);
  const shelf=.46+.47*noise(.51*x,.64*z);
  return -.69+smooth(-1.85,1.2,reach)*shelf+foothill*(shoulder+bulk*ridge*(.2+.8*pass)-shelf)
}
// The opposite direction of the orbit also has a shoreline and a skyline.
// This second patch intersects the lake below its reflecting plane.
function surround(x,z){
  const u=Math.abs(x),radius=Math.hypot(x,z);
  const shore=smooth(5.2,10.4,z+.9*noise(.51*x,.31*z));
  const side=smooth(9.6,18.3,u)*smooth(-21,-7,z);
  const ridge=smooth(32,57,u)*smooth(-38,-18,z);
  const rise=Math.max(shore,side,ridge);
  const ledge=.91+1.39*noise(x*.11,z*.19)+.38*noise(.67*x,.78*z);
  const peak=smooth(13,56,radius)*(4.1+12*noise(.048*x,.037*z)+3.6*noise(.151*x,.23*z));
  return -.89+rise*(ledge+peak)
}
function bands(edges,steps,low){
  return terrainAxis(edges,steps,low?.67:1)
}
function sampleGrid(xs,zs,geometry){
  return terrainSample(xs,zs,geometry,{shade:'canopyLight'})
}
const terrainAO={vertexHeader:'attribute float canopyLight;\n',deform:'tint*=canopyLight;'};
function painter(){
  const p=[],t=[],c=[],ix=[];
  const rgb=new T.Color();
  return {
    add(x,y,z,color,u=0,w=0,k=1){
      rgb.set(color);p.push(x,y,z);c.push(rgb.r*k,rgb.g*k,rgb.b*k);t.push(u,w);return p.length/3-1
    },
    tri(a,b,c){ix.push(a,b,c)},
    quad(a,b,c,d){ix.push(a,b,c,c,d,a)},
    build(){
      const g=new T.BufferGeometry();
      for(const [name,data,size] of [['position',p,3],['uv',t,2],['color',c,3]])
        g.setAttribute(name,new T.Float32BufferAttribute(data,size));
      g.setIndex(ix);g.computeVertexNormals();return g
    }
  }
}
function add(stage,g,mat,count=0,mirror=false){
  const o=count?new T.InstancedMesh(g,mat,count):new T.Mesh(g,mat);
  if(count)stage.own(o);
  if(mirror)o.layers.enable(reflectionLayer);
  stage.own(g);stage.scene.add(o);return o
}
// Overlapping lobes have dark centres and ragged sprays around the rim.
// The first UV stores the fraction of light passing between the twigs.
function shrubs(){
  const b=painter(),rnd=random(123),sides=6;
  for(let i=0;i<6;i++){
    const a=TAU*i/5,r=i===5?0:.26+.11*rnd(),x=r*Math.cos(a),z=r*Math.sin(a);
    const h=i===5?.96:.44+.36*rnd(),leaf=i%2?0x596c40:0x455b36;
    const base=b.add(x*.52,-.43,z*.52,0x293025),tip=b.add(x,h,z,leaf,.8,0,1.19);
    for(let j=0;j<sides;j++){
      const theta=TAU*j/sides+i*.71,c=Math.cos(theta),s=Math.sin(theta),radius=.18+.16*rnd();
      const p=b.add(x+c*radius,h*(.18+.31*rnd()),z+s*radius,0x2d432a,.47);
      const q=b.add(x+c*radius*.78,h*(.69+.22*rnd()),z+s*radius*.78,leaf,.82,0,.79+.37*rnd());
      const next=j+1===sides?tip+1:p+2;
      b.tri(base,p,next);b.quad(p,q,next+1,next);b.tri(tip,next+1,q)
    }
    for(let j=0;j<sides;j++){
      const theta=TAU*(j+.45)/sides+i*.71,R=.19+.18*rnd();
      const p=tip+1+2*j,next=j+1===sides?tip+1:p+2;
      const shoot=b.add(x+Math.cos(theta)*R,h*(.84+.27*rnd()),z+Math.sin(theta)*R,leaf,1,0,1.12+.33*rnd());
      b.tri(p,shoot,next+1)
    }
  }
  return b.build()
}
function woods(stage,light,weather,low,floor){
  const rnd=random(656),obj=new T.Object3D(),tint=new T.Color();
  const mat=light.surface(weather.surface({name:'Fichten und Erlen',vertexColors:true,
    side:T.DoubleSide,roughness:.99,wet:false,shadow:false,reflection:.014,ao:.75,alphaTest:.5,
    paint:`
      vec2 spray=P.xz+P.y*vec2(.34,1.25);
      float needles=noiseAt(spray*.161);
      float canopy=noiseAt(spray*.043);
      float detail=1.-smoothstep(14.,42.,dist);
      float leafGap=smoothstep(.15,.94,vUV.x)*(.68+.32*detail);
      alpha=1.-leafGap*(.15+.77*(.71*needles+.29*canopy));
      base*=.69+.52*canopy+.56*detail*(needles-.46);
    `}));
  const needles=spruceLight(stage,light,weather,low);
  function stand(geometry,total,far,bush){
    // Sort once into angular sectors. The eye and reflected camera can then
    // skip the stands behind them, without sorting tree matrices per frame.
    const blocks=Array.from({length:10},()=>[]);
    const poses=new Float32Array(total*16),colors=new Float32Array(total*3);
    let used=0;
    for(let i=0;i<total*6&&used<total;i++){
      const behind=used>=total*.86,littoral=!far&&used<total*.245;
      const x=behind?(rnd()-.5)*(far?74:36):littoral?(6.5+rnd()*18)*(i%2?-1:1):(rnd()-.5)*(far?101:69);
      const edge=waterline(x),inland=far?7+17*rnd():bush?.24+4.4*rnd():1.65+9.7*rnd();
      const z=behind?5.4+inland:littoral?-1.42-.028*x*x+rnd()*6.6:-edge-inland;
      const y=floor(x,z);
      if(y<lake+.075||y>11.4)continue;
      const patch=noise(.104*x+8.54,.133*z+.47);
      if(!littoral&&patch<.34&&rnd()>.12)continue;
      const height=(bush?.29+rnd()*.48:1.04+(far?1.61:2.58)*rnd()**1.53)*
        (littoral?1.67:1)*(.67+.57*patch);
      const width=height*(bush?.84+.73*rnd():1.06+.64*rnd());
      obj.scale.set(width,height,width*(.81+.28*rnd()));
      obj.rotation.set(rnd()*.08-.04,rnd()*TAU,rnd()*.14-.07);
      obj.position.set(x,y-(bush?.26*height+.039:.052),z);obj.updateMatrix();
      floor.shade(x,y,z,bush?.56+.62*width:.66+.22*width);
      const warm=rnd(),value=.73+.47*rnd();
      tint.setRGB(.82+.55*warm,.98+.11*warm,1.16-.24*warm).multiplyScalar(value);
      obj.matrix.toArray(poses,16*used);tint.toArray(colors,3*used);
      const sector=behind?(x<0?0:1):littoral?(x<0?2:3):4+clamp(Math.floor((Math.atan2(x,-z)+1.2)/.4),0,5);
      blocks[sector].push(used++)
    }
    for(const block of blocks){
      if(!block.length)continue;
      const trees=add(stage,geometry,bush?mat:needles,block.length,true);
      for(let i=0;i<block.length;i++){
        const id=block[i];
        trees.setMatrixAt(i,obj.matrix.fromArray(poses,id*16));
        trees.setColorAt(i,tint.fromArray(colors,id*3))
      }
      trees.matrixAutoUpdate=false;
      trees.computeBoundingSphere()
    }
  }
  stand(spruce(painter,false),low?309:635,false,false);
  stand(spruce(painter,true),low?476:818,true,false);
  stand(shrubs(),low?152:283,false,true)
}
function landscape(stage,light,weather,low,soil){
  const xs=bands([-130,-76,-32,32,76,130],[18,41,134,41,18],low);
  const zs=bands([-119,-66,-36,-8],[27,34,48],low);
  const far=grid(xs,zs,terrain);
  const mountain=light.surface({...terrainAO,name:'Grauwacke',color:0x5a695e,roughness:.92,reflection:.14,shadow:false,wet:false,
    uniforms:weather.uniforms,fragmentHeader:'uniform float saltCover;',
    paint:`
      float crag=noiseAt(P.xz*.024+P.y*.041);
      float bed=noiseAt(vec2(.0067*P.x+.002*P.z,.018*P.y+.002*P.x+.003*crag));
      float stone=smoothstep(.22,.91,1.-N.y+.37*bed+.18*crag);
      base=mix(vec3(.039,.075,.042),vec3(.132,.137,.154),stone)*(.43+.69*bed+.4*crag);
      base=mix(vec3(.127,.118,.089)*(.61+crag),base,smoothstep(-.13,.53,P.y-.16*crag));
      float cap=smoothstep(12.-saltCover*10.,18.-saltCover*10.,P.y+bed*3.+crag*4.);
      base=mix(base,vec3(.58,.68,.77),cap*smoothstep(.23,.72,N.y))*vTint;
    `});
  add(stage,submerged(far,lake),mountain,0,true);
  const xx=bands([-119,-39,-18,18,39,119],[14,16,58,16,14],low);
  const zz=bands([-38,-7,11,38,96],[14,35,21,17],low);
  const rim=grid(xx,zz,surround);
  add(stage,submerged(rim,lake),mountain,0,true);
  const distant=sampleGrid(xs,zs,far),nearby=sampleGrid(xx,zz,rim);
  const floor=(x,z)=>Math.max(soil.sample(x,z),nearby(x,z),distant(x,z));
  floor.shade=(x,y,z,radius)=>{
    soil.sample.shade(x,y,z,radius);nearby.shade(x,y,z,radius);distant.shade(x,y,z,radius)
  };
  woods(stage,light,weather,low,floor);
  const mirror=stage.own(new PlanarReflection({point:[0,lake,0],layers:1<<reflectionLayer,
    width:low?320:512,height:low?176:288,distortion:1.55,blur:.158}));
  const ripple=new T.Vector4(0,0,0,0);
  const water=light.surface({name:'Bergsee',color:0x16312c,roughness:.069,reflector:mirror,shadow:false,wet:false,
    uniforms:{uRipple:{value:ripple},shoal:shallows(stage,floor,lake,low)},
    fragmentHeader:'uniform vec4 uRipple; uniform sampler2D shoal;',
    paint:`
      vec2 Q=P.xz;
      float breeze=length(saltWind.xz);
      vec2 drift=saltTime*vec2(.014,.005);
      float a=noiseAt(Q*vec2(.057,.12)+drift);
      float b=noiseAt(Q*vec2(.043,.249)-drift*.51);
      float c=noiseAt(Q*vec2(.093,.066)+drift*.31);
      vec2 wave=vec2(c-.5,.82*a+.6*b-.71)*(.076+breeze*.11);
      float age=saltTime-uRipple.z;
      if(uRipple.w>0.&&age>=0.&&age<4.2){
        vec2 radial=Q-uRipple.xy;
        float radius=length(radial),crest=radius-2.27*age;
        float amp=(1.-smoothstep(.02,.84,abs(crest)))*(1.-smoothstep(.42,4.2,age));
        wave+=radial/max(radius,.042)*(.31*amp*cos(crest*27.));
      }
      float deep=smoothstep(.22,.91,texture2D(shoal,(Q+vec2(32.,44.))/vec2(64.,46.)).r);
      N=normalize(N+vec3(wave.x,0.,wave.y)*(.24+.76*deep));
      rough+=saltRain*.16;
    `,
    shade:`
      float fresnel=.14+.74*pow(1.-nv,3.);
      vec3 jade=mix(vec3(.114,.077,.034),vec3(.023,.126,.118),deep)*saltHorizon;
      color=mix(jade,reflection,fresnel*(.32+.68*deep));
      color+=vec3(.017,.023,.032)*saltDay*(1.-deep)*a;
      float streak=pow(sat(dot(R,saltSun)),1150.);
      color+=saltEnergy*streak*(.19+.57*deep);
    `});
  const front=-1.2,back=-73.5;
  const lakeMesh=add(stage,new T.PlaneGeometry(125,front-back),water);
  lakeMesh.rotation.x=-Math.PI*.5;lakeMesh.position.set(0,lake,(front+back)*.5);lakeMesh.renderOrder=4;
  return {mirror,lakeMesh,ripple,floor,rows:reflectionRows(mirror,lake,front)}
}
// A local catchment on the path is activated by the tracks view. Work at
// the soil cadence, never per blade, and upload one compact field for water
// depth, signed flow and water level. Other scene areas use normal weathering.
class TrackWater extends RunoffFilm{
  pour(tire){super.pour(tire?.31:.144,tire?2.54:2.68,.00003)}
}
function trackWater(stage,trails,sample,low){
  const w=low?30:48,h=low?50:80,cell=1.8/w,x=-.9,z=.48;
  const field=new RunoffField({width:w,height:h,cellSize:cell,origin:[x,z],
    diffusion:8.1,velocity:1.13,damping:.91,maxSteps:5});
  for(let i=0;i<w*h;i++){
    const X=x+(i%w+.5)*cell,Z=z+(Math.floor(i/w)+.5)*cell;
    field.terrain[i]=sample(X,Z);
    if(i<w||i>=w*(h-1)||i%w===0||i%w===w-1)field.drain(X,Z,.003)
  }
  return stage.own(new TrackWater(field,{trails,interval:low?.095:.061,name:'Wasser im Bodenprofil'}))
}
function groundPlane(stage,light,weather,trails,low,lamp){
  function axis(min,max,a,b){
    return terrainAxis([min,a,b,max],low?[27,92,27]:[38,164,38])
  }
  const xs=axis(-29,29,-2.65,2.65),zs=axis(-20,11,-1.7,4.4);
  const g=grid(xs,zs,ground);
  const options={...terrainAO,name:'Uferboden',lamp,roughness:.91,reflection:.21,normalScale:.67,tile:[.47,.47],
    paint:`
      float clay=noiseAt(P.xz*.053);
      float edge=1.-smoothstep(.0,.49,P.y+.24+.24*clay);
      base*=mix(vec3(1.43,1.55,1.53),vec3(1.37,1.06,.83),edge)*(.88+.43*clay);
      float root=smoothstep(3.9,8.4,max(abs(P.x),P.z)+clay);
      vec3 moss=mix(vec3(.021,.036,.014),vec3(.102,.097,.048),clay)*vTint;
      base=mix(base,moss*(.57+3.1*base),root*.91);
      base*=1.-.41*saltWet;
    `};
  const sample=sampleGrid(xs,zs,g),water=trackWater(stage,trails,sample,low);
  const soil=maps=>{
    const finish=weather.surface(maps?maps.options(options):{...options,color:0x705632});
    return light.surface(water.surface(trails.surface(finish)))
  };
  // A boot can push a rim up by .18 times the 31 mm trail depth.
  // Leave the entire rim in place even beneath the first few mm of water.
  const mesh=add(stage,submerged(g,lake-.006),soil());
  mesh.renderOrder=3;
  return {mesh,sample,water,update:soilSpan(g,xs.length),bind(maps){mesh.material.dispose();mesh.material=soil(maps)}}
}
function boulders(stage,light,weather,low){
  const rnd=random(882),pose=new T.Object3D();
  function shape(detail){
    const g=new T.IcosahedronGeometry(1,detail),p=g.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i),w=.78+.38*noise(x*4+y*1.6,z*4-y*2.4);
      p.setXYZ(i,x*w,Math.sign(y)*Math.abs(y)**.61*w,z*w)
    }
    g.computeVertexNormals();
    const normal=g.attributes.normal,face=v(),smoothNormal=v();
    for(let i=0;i<p.count;i++){
      const y=p.getY(i);
      smoothNormal.set(p.getX(i),Math.sign(y)*Math.abs(y)**1.62*1.38,p.getZ(i)).normalize();
      face.fromBufferAttribute(normal,i).lerp(smoothNormal,.48).normalize();
      normal.setXYZ(i,face.x,face.y,face.z)
    }
    return g
  }
  const poseList=[[-1.85,1.93,.44],[-1.68,1.35,.31],[-1.26,1.15,.24],[2.12,1.4,.51],[1.82,.76,.35],
    [1.71,1.66,.25],[-2.4,-.92,.94],[1.43,-1.95,.36],[1.78,-1.75,.56],[-.35,-1.85,.25]];
  const obstacles=poseList.map(([x,z,radius])=>({x,z,radius}));
  const n=low?112:215;
  for(let i=0;i<n;i++){
    const near=i<n*.4;
    poseList.push([(rnd()-.5)*(near?5.7:23),near?-1.5+rnd()*4.9:-1.6-.81*rnd(),near?.014+.05*rnd():.15+rnd()**3*.49])
  }
  const options={name:'Moos und Schiefer',roughness:.94,normalScale:1.25,reflection:.39,
    tile:[.82,.66],paint:'base*=.74+.39*noiseAt(P.xz*.21);'};
  const rock=maps=>light.surface(weather.surface(maps?maps.options(options):{...options,color:0x6a6952,grain:.25}));
  // Give the ten large outcrops their full relief. River gravel stays
  // faceted at a permanently lower subdivision, including in the mirror.
  const material=rock();
  const block=add(stage,shape(low?1:2),material,obstacles.length,true);
  const gravel=add(stage,shape(low?0:1),material,n,true);
  for(let i=0;i<poseList.length;i++){
    const [x,z,r]=poseList[i];
    pose.position.set(x,ground(x,z)+r*.039,z);pose.scale.set(r*1.15,r*(.5+.48*rnd()),r);
    pose.rotation.set(rnd()*.58,rnd()*TAU,rnd()*.41);pose.updateMatrix();
    if(i<obstacles.length)block.setMatrixAt(i,pose.matrix);
    else gravel.setMatrixAt(i-obstacles.length,pose.matrix)
  }
  light.shadow.cast(block);light.shadow.cast(gravel);
  return {obstacles,bind(maps){block.material.dispose();block.material=gravel.material=rock(maps)}}
}
function snag(stage,light,weather){
  const b=painter(),sides=15;
  function branch(points,radius,tip=.12,shelf=false){
    const path=new T.CatmullRomCurve3(points.map(p=>v(...p)));
    const n=(points.length-1)*5,frames=path.computeFrenetFrames(n,false);
    for(let j=0;j<=n;j++){
      const f=j/n,c=path.getPointAt(f),r=radius*lerp(1,tip,f);
      for(let i=0;i<=sides;i++){
        const a=i*TAU/sides;
        const w=r*(.94+.14*Math.cos(4*a+f*.41)+.063*Math.sin(j+2*a));
        const p=c.clone().addScaledVector(frames.normals[j],w*Math.sin(a)).addScaledVector(frames.binormals[j],w*Math.cos(a));
        if(j===n&&radius>.1){
          const breakage=.047*(.53+.39*Math.sin(6*a)+.17*Math.cos(4*a+1));
          p.addScaledVector(frames.tangents[j],breakage)
        }
        if(shelf){
          const flat=1-smooth(.047,.128,Math.hypot(p.x-1.36,p.z-2));
          p.y=lerp(p.y,Math.min(1.08,1.08+(p.y-1.076)*.68),flat)
        }
        const k=b.add(p.x,p.y,p.z,0xebd8c6,i/sides,j*.1,.87+.13*Math.sin(a*4));
        if(i&&j)b.quad(k,k-1,k-sides-2,k-sides-1)
        if(i===sides&&j===n){
          const cap=b.add(c.x,c.y,c.z,0xecc99f,.5,j*.1+.02);
          for(let q=0;q<sides;q++)b.tri(cap,k-q,k-q-1)
        }
      }
    }
  }
  branch([[2.26,-.1,1.29],[2.14,.47,1.48],[2.24,.88,1.42],[2.1,1.11,1.47],[1.96,1.49,1.52],[1.85,1.74,1.43]],.126,.21);
  branch([[2.19,.8,1.43],[2.02,.92,1.6],[1.66,1.07,1.74],[1.36,1.059,2],[1.14,1.05,2.11]],.066,.15,true);
  branch([[1.65,1.05,1.74],[1.55,1.19,1.68],[1.39,1.23,1.6]],.014);
  branch([[2.18,1.,1.4],[2.24,1.46,1.15],[2.43,1.822,.85],[2.68,1.86,.75]],.051);
  branch([[2.26,.5,1.4],[2.51,.76,1.58],[2.71,1.21,1.69]],.06);
  branch([[-2.69,.06,-1.36],[-2.67,.67,-1.17],[-2.46,.901,-.9],[-2.23,.916,-.78]],.072);
  const options={name:'Treibholz',vertexColors:true,side:T.DoubleSide,reflection:.31,tile:[.43,1.27],
    paint:`
      float bark=noiseAt(vUV*vec2(.32,.048));
      float crack=noiseAt(vUV*vec2(.76,.11));
      base*=.43+.58*bark+.62*crack;
      base=mix(base,base*vec3(.58,.91,.44),smoothstep(.23,.69,N.y)*bark);
    `};
  const timber=maps=>light.surface(weather.surface(maps?maps.options(options):{...options,color:0x9b8669}));
  const mesh=add(stage,b.build(),timber());light.shadow.cast(mesh);
  return {perches:[v(1.36,1.08,2),v(1.96,1.52,1.52),v(2.43,1.84,.85),v(-2.46,.92,-.9)],
    bind(maps){mesh.material.dispose();mesh.material=timber(maps)}}
}

function meadow(stage,light,trails,obstacles,low,floor){
  const rnd=random(71554),n=low?63:86,count=low?7:9;
  // A full orbit can expose almost the entire far tier in a few frames.
  // Reserve its measured working set before animation to avoid reallocating
  // instance buffers as the camera passes the two banks.
  const sedge=stage.own(new Vegetation({lighting:light,capacity:n*n+2430,reserve:low?4480:6720,count,trails,seed:7653,
    castShadow:!low,base:0x1b4938,tip:0x89a652,bend:.161,minPixels:15,pixels:[689,253,0]}));
  const rosette=stage.own(new Vegetation({lighting:light,kind:'rosette',capacity:181,reserve:181,trails,seed:332,
    base:0x1d582e,tip:0x9bbd49,pixels:[501,151,0]}));
  rosette.add(-.88,ground(-.88,2.77),2.77,1.18,.06);
  rosette.add(-1.34,ground(-1.34,2.43),2.43,.88,2.96);
  rosette.add(1.11,ground(1.11,2.68),2.68,.78,1.71);
  for(let i=0;i<176;i++){
    const x=(rnd()-.5)*12,z=(rnd()-.5)*6.8+1.35;
    if(Math.abs(x)<.79||ground(x,z)<lake+.052||z>2.12&&x<0&&x>-1.68)continue;
    rosette.add(x,ground(x,z)-.024,z,.4+rnd()*.69,rnd()*TAU)
  }
  for(let row=0;row<n;row++)for(let col=0;col<n;col++){
    const x=(col+rnd())/n*12-6,z=(row+rnd())/n*8-2.78;
    const y=ground(x,z);
    if(y<lake+.01||obstacles.some(o=>(x-o.x)**2+(z-o.z)**2<o.radius**2*.72))continue;
    const path=smooth(.35,.91,Math.abs(x-.16*Math.sin(z)));
    const cluster=noise(x*1.6,z*1.8);
    if(rnd()>(.51+.65*path)*(.63+.58*cluster))continue;
    const gap=smooth(.28,.62,Math.hypot(x+.82,z-2.85));
    const scale=(.41+.729*rnd())*(.56+.86*cluster)*(.17+.83*path)*(.09+.91*gap);
    sedge.add(x,y-.027,z,scale,rnd()*TAU)
  }
  for(let i=0,total=low?718:1250;i<total;i++){
    const x=(rnd()-.5)*17,z=5.1+rnd()*3;
    const y=floor(x,z);
    if(y>ground(x,z)+.3)continue;
    sedge.add(x,y-.026,z,.73+.67*rnd(),rnd()*TAU)
  }
  // Patchy edges carry the colour around both banks on a reverse orbit.
  for(let i=0,total=low?132:236;i<total;i++){
    const sign=i%2?1:-1,d=rnd()**1.8;
    const x=(5.82+4.87*d)*sign,z=-4.5+11.7*rnd();
    const scale=(1.-.51*d)*(.48+.79*noise(x*.69,z*.53));
    const radius=.07+.38*rnd();
    for(let j=0;j<5;j++){
      const a=TAU*j/5,X=x+radius*rnd()*Math.cos(a),Z=z+radius*rnd()*Math.sin(a),y=floor(X,Z);
      if(y<lake+.007||y>.98)continue;
      sedge.add(X,y-.026,Z,scale*(.78+.49*rnd()),rnd()*TAU)
    }
  }
  stage.scene.add(sedge.group,rosette.group);
  return {sedge,rosette}
}

function stemMesh(){
  const b=painter();
  for(let j=0;j<=8;j++)for(let i=0;i<6;i++){
    const t=j/8,a=i*TAU/6;
    const k=b.add(.0031*Math.cos(a)+.022*t*(1-t),t,.0031*Math.sin(a),0x637437,i/6,t);
    if(j){
      const n=k+(i===5?-5:1);
      b.quad(k,n,n-6,k-6)
    }
  }
  for(let leaf=0;leaf<5;leaf++){
    const a=2.4*leaf;
    for(let i=0;i<=7;i++){
      const t=i/7,front=.003+.103*t;
      for(let j=-1;j<=1;j++){
        const w=Math.sin(.01+3.12*t)*j*.014;
        const k=b.add(Math.cos(a)*front-Math.sin(a)*w,.18+.12*leaf+.117*t+.018*Math.sin(Math.PI*t)+.18*Math.abs(w),
          Math.sin(a)*front+Math.cos(a)*w,0x617a35,j,t,1-.15*Math.abs(j));
        if(i&&j>-1)b.quad(k-4,k-3,k,k-1)
      }
    }
  }
  return b.build()
}
function flowerMesh(blue,low,small){
  const b=painter(),rnd=random(91);
  const petals=blue?7:21,rows=small?(low?3:4):low?5:8,cols=small?1:2;
  // The head is a unit radius mesh. Its origin lies at the center of the
  // pollen dome so flight paths can use the exact same moving landing point.
  for(let j=0;j<petals;j++){
    const theta=j*TAU/petals+rnd()*.055;
    const r=.9+.14*rnd(),tilt=.12*rnd()-.06,bend=blue?.64:rnd()*.33-.095;
    for(let row=0;row<=rows;row++){
      const t=row/rows;
      for(let c=-cols;c<=cols;c++){
        const x=c/cols,w=(blue?.416:.112)*Math.max(.052,Math.sin(t*2.88+.04))**.61*x;
        const distance=.155+t*(r-.155)-.058*t*t*x*x;
        const side=w+.044*t*t;
        const y=-.176+tilt*(1-t)+bend*t*t-.15*t+.26*Math.abs(w)+.059*Math.sin(5.3*t+j*.57)*t;
        const color=blue?(t<.29?0xe8aada:0x8676df):(t<.22?0xdfac3d:0xfff9ea);
        const k=b.add(distance*Math.cos(theta)-side*Math.sin(theta),y,distance*Math.sin(theta)+side*Math.cos(theta),color,x,t,
          (1-.11*Math.abs(x))*(.8+.24*t));
        if(row&&c>-cols)b.quad(k-2-2*cols,k-1-2*cols,k,k-1)
      }
    }
  }
  const rings=small?3:6,sides=small?12:23;
  for(let j=0;j<=rings;j++)for(let i=0;i<sides;i++){
    const a=i*TAU/sides,t=j/rings,rad=.002+.327*t;
    const k=b.add(rad*Math.cos(a),-.029-.17*t*t,rad*Math.sin(a),0xcc6316,0,0,.61+.44*rnd());
    if(j){
      const n=k+(i===sides-1?1-sides:1);
      b.quad(k,n,n-sides,k-sides)
    }
  }
  const seeds=small?16:low?42:81;
  for(let i=0;i<seeds;i++){
    const t=Math.sqrt(i/seeds),a=2.39996323*i,r=.294*t;
    const x=r*Math.cos(a),z=r*Math.sin(a),y=-.134*t*t;
    const top=b.add(x,y+.018*rnd(),z,i%5?0xffbe24:0xffde56);
    for(let j=0;j<5;j++){
      const theta=j*TAU/5,k=b.add(x+.035*Math.sin(theta),y-.055,z+.035*Math.cos(theta),0xb74a09);
      b.tri(top,k,j===4?top+1:k+1)
    }
  }
  return b.build()
}
function blossoms(stage,light,weather,low,lamp){
  const rnd=random(252),points=[[-.89,.74,2.4,.044,false],[-1.005,.695,2.39,.044,false],
    [-.72,.57,2.31,.036,false],[-.81,.65,2.54,.031,true],[-1.14,.59,2.48,.046,false]];
  for(let i=0;i<(low?22:47);i++){
    const x=(i%3?-1:1)*(.78+rnd()*(i<14?.85:3.34)),z=i<14?1.18+rnd()*1.08:-.86+rnd()*3.32;
    const height=ground(x,z)+.32+rnd()*.36;
    points.push([x,height,z,.028+rnd()*.022,rnd()>.72])
  }
  const petals=light.surface(weather.surface({name:'Blütenblätter',lamp,vertexColors:true,side:T.DoubleSide,
    roughness:.74,reflection:.23,soft:false,
    paint:`
      if(vUV.y>.003){
        float t=vUV.y,u=vUV.x;
        float fibre=u*(1.+.11*t)+.019*sin(7.*u+4.3*t);
        float fold=.5+.5*cos(fibre*15.3);
        float streaks=.5+.5*sin(fibre*73.+t*.73);
        float vein=mix(.88,1.08,fold)*mix(.91,1.04,streaks);
        base*=mix(.96,vein,1.-smoothstep(.013,.083,fwidth(u)));
        base*=mix(vec3(1.,.79,.65),vec3(1.),smoothstep(.07,.53,t));
        N=normalize(N+vec3(.039*sin(fibre*15.3),.015*fold,-.017*streaks));
        rough-=.058*saltWet*fold;
      }
    `,
    shade:`
      float scatter=max(.0,-dot(N,saltSun));
      color+=base*saltEnergy*scatter*(.15+.14*pow5(sat(dot(-V,saltSun))));
    `}));
  const stalks=add(stage,stemMesh(),light.surface({name:'Blütenstiele',lamp,vertexColors:true,side:T.DoubleSide,soft:false}),points.length);
  // Keep the five landing flowers at macro resolution. On smaller heads
  // preserve the silhouette and pollen colour with fewer radial segments.
  const tier=(i,blue)=>Number(blue)+(i<5?0:2);
  const heads=[0,1,2,3].map(id=>add(stage,flowerMesh(id%2,low,id>1),petals,
    points.filter((q,i)=>tier(i,q[4])===id).length));
  const counts=[0,0,0,0],dummy=new T.Object3D(),dir=v();
  const flowers=points.map(([x,y,z,r,blue],i)=>({
    position:v(x,y,z),normal:v(i?.48*rnd()-.24:.15,1,i?.15+.54*rnd():.72).normalize(),radius:r,
    kind:'both',color:blue?0x8676df:0xfff9ea,base:v(x,ground(x,z)-.017,z),anchor:v(x,y,z),phase:rnd()*TAU,
    mesh:heads[tier(i,blue)],index:counts[tier(i,blue)]++
  }));
  for(const f of flowers)f.rest=f.normal.clone();
  let still=false,lastLoad=-1;
  function update(time,wind,brush){
    const load=.36*weather.state.rain+.82*weather.state.cover;
    const quiet=wind.lengthSq()===0&&brush.w===0;
    if(still&&quiet&&load===lastLoad)return;
    still=quiet;lastLoad=load;
    for(let i=0;i<flowers.length;i++){
      const f=flowers[i];
      const sway=(.112+.04*Math.sin(f.phase+time*3.1)+.075*Math.sin(f.anchor.x*1.4-time*2))*f.anchor.y;
      f.position.copy(f.anchor).addScaledVector(wind,sway);
      const dx=f.position.x-brush.x,dz=f.position.z-brush.y;
      const push=(1-smooth(.01,.94,Math.hypot(dx,dz)))*brush.w;
      f.position.x+=push*dx*.49+.068*load*Math.cos(f.phase);
      f.position.z+=push*dz*.49+.068*load*Math.sin(f.phase);
      const h=f.anchor.y-f.base.y,x=f.position.x-f.base.x,z=f.position.z-f.base.z;
      f.position.y=f.base.y+Math.sqrt(Math.max(.12*h*h,h*h-x*x-z*z))*(1-.091*load);
      f.normal.set(f.rest.x+.84*x/h,f.rest.y-.43*load,f.rest.z+.84*z/h).normalize();
      dir.subVectors(f.position,f.base);const height=dir.length();
      dummy.position.copy(f.base);dummy.quaternion.setFromUnitVectors(up,dir.normalize());
      dummy.scale.set(1,height-.004,1);dummy.updateMatrix();stalks.setMatrixAt(i,dummy.matrix);
      dummy.position.copy(f.position).addScaledVector(f.normal,-.0012);dummy.quaternion.setFromUnitVectors(up,f.normal);
      dummy.scale.setScalar(f.radius);dummy.updateMatrix();f.mesh.setMatrixAt(f.index,dummy.matrix)
    }
    for(const mesh of [stalks,...heads])mesh.instanceMatrix.needsUpdate=true
  }
  for(const mesh of [stalks,...heads]){light.shadow.cast(mesh);mesh.frustumCulled=false}
  return {flowers,update,meshes:[stalks,...heads]}
}

function leafWater(stage,light,plants,low,floor,emit){
  const rnd=random(212),leaves=[],falling=[],count=low?9:18;
  let initial=0;
  for(let i=0;i<count;i++){
    const bucket=new Reservoir({area:.018,capacity:(.62+rnd()*.55)*1e-6,delay:.15,drip:7e-8});
    bucket.reset(bucket.capacity*.12);initial+=bucket.volume;
    const dew=Array.from({length:i===0?18:6},()=>({side:rnd()*1.53-.765,t:.25+.64*rnd(),r:.00064+.00145*rnd()}));
    leaves.push({bucket,plant:Math.floor(i/plants.count),leaf:i%plants.count,dew,tip:v(),velocity:v(),tracked:false})
  }
  // A line of tiny residual beads follows the folded grooves of the near
  // blade. Sample a separate sequence so the other reservoir sizes stay
  // the same at each quality level.
  const spray=random(6341);
  for(let i=0;i<16;i++){
    const t=.744+.0151*i;
    leaves[0].dew.push({t,side:spray()*1.41-.67,r:.00041+.00067*spray()*Math.min(1,(1-t)*11)})
  }
  // One draw for attached beads and airborne drops. Pendants elongate along
  // gravity and narrow by the inverse square root to preserve their volume.
  const g=new T.InstancedBufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
  g.setIndex([0,1,2,2,3,0]);
  const beads=new T.InstancedBufferAttribute(new Float32Array((count*13+28)*4),4).setUsage(T.DynamicDrawUsage);
  const shapes=new T.InstancedBufferAttribute(new Uint8Array(beads.count),1,true).setUsage(T.DynamicDrawUsage);
  g.setAttribute('bead',beads);g.setAttribute('pendant',shapes);
  const material=stage.own(new T.ShaderMaterial({name:'Wassertropfen am Blatt',uniforms:light.uniforms,
    vertexShader:`
      attribute vec4 bead;
      attribute float pendant;
      varying vec2 vDisk,vNormalXY;
      varying float vLift;
      void main(){
        vec4 p=viewMatrix*vec4(bead.xyz,1.);
        vec2 axis=viewMatrix[1].xy;
        float height=1.+.44*pendant;
        float radius=inversesqrt(height);
        vec2 along=axis*dot(axis,position.xy);
        p.xy+=(position.xy*radius+along*(height-radius))*abs(bead.w);
        gl_Position=projectionMatrix*p;
        vNormalXY=position.xy/radius+along*(1./height-1./radius);
        vDisk=position.xy;vLift=step(.0,bead.w)*(1.-.91*pendant);
      }`,
    fragmentShader:`
      varying vec2 vDisk,vNormalXY;
      varying float vLift;
      uniform vec3 saltSun,saltEnergy,saltHorizon,saltZenith,saltGround;
      uniform sampler2D saltNoise;
      vec3 surroundings(vec3 ray){
        vec3 direction=(vec4(ray,0.)*viewMatrix).xyz;
        vec2 uv=direction.xz+direction.y*vec2(.31,-.069);
        float ridge=textureLod(saltNoise,uv*.041,0.).x;
        float altitude=direction.y-.18*ridge-.049;
        float cloud=textureLod(saltNoise,uv*.083,0.).x;
        vec3 sky=mix(saltHorizon,saltZenith,smoothstep(.04,.81,direction.y));
        sky=sky*(.81+.42*cloud)+saltEnergy*pow(max(.0,dot(saltSun,direction)),52.)*.72;
        vec3 bank=mix(saltGround*.53,saltZenith*.57,smoothstep(-.13,-.023,altitude));
        return mix(bank,sky,smoothstep(-.031,.02,altitude));
      }
      void main(){
        float q=dot(vDisk,vDisk);
        float coverage=1.-smoothstep(1.-clamp(fwidth(q),.001,.82),1.,q);
        if(q>=1.||coverage<.035)discard;
        vec3 n=normalize(vec3(vNormalXY,sqrt(1.-q)));
        vec3 incoming=vec3(0.,0.,-1.);
        vec3 reflection=reflect(incoming,n);
        // Trace both interfaces of an approximate sphere. Its inverted
        // horizon uses the weather palette without a framebuffer read.
        vec3 inner=refract(incoming,n,1./1.333);
        vec3 exitNormal=normalize(n-2.*dot(n,inner)*inner);
        vec3 ray=refract(inner,-exitNormal,1.333);
        vec3 L=mat3(viewMatrix)*saltSun;
        float edge=.0204+.9796*pow(max(0.,1.-n.z),5.);
        float glare=pow(max(.0,dot(L,reflection)),34.)+pow(max(.0,dot(n,normalize(vec3(-.41,.63,1.)))),103.);
        vec3 film=vec3(.071,.136,.049)*(.4+saltHorizon)*(.49+1.66*max(.0,ray.y+.33));
        vec3 rgb=mix(mix(surroundings(ray),film,vLift),surroundings(reflection)*1.72,edge);
        rgb+=glare*(saltEnergy+saltHorizon*4.6);
        float focus=1.-smoothstep(.0,.091,abs(q-.733-.071*vDisk.x));
        rgb+=saltHorizon*smoothstep(.56,.91,q)*(.21+1.16*max(0.,-vDisk.y));
        rgb+=focus*(.17+.87*max(.0,-vDisk.y))*saltHorizon;
        gl_FragColor=vec4(rgb,coverage*min(1.,.72+.24*edge+.27*glare));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,transparent:true,depthWrite:true}));
  const mesh=add(stage,g,material);mesh.frustumCulled=false;mesh.renderOrder=9050;
  let live=0,drops=0,landed=0,returned=0,added=0,pending=0;
  function wet(){
    const b=leaves[0].bucket;
    const film=Math.max(0,b.capacity-b.volume);
    b.step(0,0,0,film);added+=film;
    pending=Math.max(pending,b.drip*6.3)
  }
  const p=v();
  function place(q,r,stretch=0){
    if(live>=beads.count)return;
    beads.setXYZW(live,q.x,q.y,q.z,r);shapes.setX(live++,stretch)
  }
  function update(dt,state){
    live=0;
    for(const item of leaves){
      const {bucket,plant,leaf,dew,tip,velocity}=item;
      const before=bucket.tip;
      const sprinkle=item===leaves[0]?Math.min(pending,dt*3.1e-7):0;
      pending-=sprinkle;added+=sprinkle;
      const release=bucket.step(dt,state.rain*.0000139,(1-state.rain)*.0000028,sprinkle);
      if(!release&&bucket.fill<=.015){item.tracked=false;continue}
      plants.leafPoint(plant,leaf,1,p);
      if(item.tracked&&dt>1e-6)velocity.copy(p).sub(tip).multiplyScalar(1/dt).clampLength(0,.82);
      else velocity.set(0,0,0);
      tip.copy(p);item.tracked=true;
      if(release>0){
        // Estimate the instant when the tip overflowed within this step.
        // Start on the moving tip with its velocity, then integrate only
        // the airborne fraction of the interval, even on a long frame.
        const first=dt*clamp(bucket.tip/Math.max(1e-15,release+bucket.tip-before));
        const radius=Math.cbrt(release*.75/Math.PI);
        const origin=tip.clone().addScaledVector(velocity,-first);
        origin.y-=radius*1.04;
        falling.push({position:origin,velocity:velocity.clone(),first,age:0,radius,volume:release,close:item===leaves[0]});
        drops++
      }
      const fill=Math.sqrt(bucket.fill);
      for(const bead of dew){
        plants.leafPoint(plant,leaf,bead.t,p,bead.side);
        const r=bead.r*fill;
        p.y+=r*.67;place(p,r)
      }
      if(bucket.tip>1e-10){
        const flow=clamp(bucket.tip/bucket.drip),hang=smooth(.68,1,flow);
        plants.leafPoint(plant,leaf,.68+.32*smooth(0,.69,flow),p);
        const r=Math.cbrt(bucket.tip*.75/Math.PI);
        p.y+=r*(.72-1.76*hang);place(p,r,hang)
      }
    }
    for(let i=falling.length-1;i>=0;i--){
      const d=falling[i],q=d.position,h=d.first??dt;
      d.first=null;d.age+=h;
      q.addScaledVector(d.velocity,h);q.y-=4.905*h*h;d.velocity.y-=9.81*h;
      q.addScaledVector(state.flow,h*.061);
      const soil=floor(q.x,q.z)+plants.trails.displacement(q.x,q.z);
      if(q.y-d.radius<=soil){
        landed++;returned+=d.volume;falling.splice(i,1);
        if(d.close)emit('dew',q,.162,1.+.094*Math.cos(landed*3.87))
      }
      else place(q,-d.radius,Math.exp(-d.age*25))
    }
    mesh.visible=live>0;g.instanceCount=live;
    if(live){uploadInstances(beads,live);uploadInstances(shapes,live)}
  }
  function report(){
    let retained=0,input=0,evaporated=0,airborne=0;
    for(const {bucket} of leaves){
      retained+=bucket.volume;input+=bucket.input;evaporated+=bucket.evaporated
    }
    for(const drop of falling)airborne+=drop.volume;
    // Reservoir.input includes the film present at reset.
    const rainfall=Math.max(0,input-initial-added),error=input-retained-airborne-returned-evaporated;
    return {live,drops,landed,falling:falling.length,retained,tip:leaves[0].bucket.tip/leaves[0].bucket.drip,
      water:{initial,rainfall,added,evaporated,airborne,returned,error}}
  }
  return {update,mesh,report,wet}
}

async function setup(){
  const view=$('view'),caps=features(view);
  const lifecycle=new AbortController();
  if(!caps.webgl2){
    document.body.classList.add('unsupported');
    $('state').replaceChildren($('unsupported').content.cloneNode(true));
    for(const element of document.querySelectorAll('button,input'))element.disabled=true;
    view.hidden=true;window.nature={fallback:true};return
  }
  const low=chooseProfile(caps).name==='low'||url.has('low');
  const startup={module:performance.now()};
  const opening=MaterialLibrary.open('../materials/catalog.json',{bytes:(low?9:30)*1048576,anisotropy:low?1:2,parallel:low?2:5});
  opening.catch(()=>{});
  const stage=new Stage({canvas:view,measure:true,minFps:38,maxPixels:low?921600:2304000,opaqueSort:frontToBack});
  const {scene,camera,renderer}=stage;
  renderer.info.autoReset=false;
  camera.near=.018;camera.far=195;
  const input=stage.own(new Input(view));
  const rig=new CameraRig(camera,{minDistance:.094,maxDistance:10,
    collide(_from,to){
      let floor=Math.max(lake+.026,ground(to.x,to.z),surround(to.x,to.z));
      for(const o of obstacles){
        const d2=(to.x-o.x)**2+(to.z-o.z)**2,r=o.radius;
        if(d2<1.38*r*r)floor=Math.max(floor,ground(o.x,o.z)+.92*r*Math.sqrt(1-d2/(1.38*r*r)))
      }
      to.y=Math.max(floor+.094,to.y)
    }});
  const shadow=stage.own(new SunCache({size:low?512:1024,span:8,depth:23,bias:.00039,interval:low?.098:.056}));
  const anchor=v(0,.5,1.3);
  const light=stage.own(new Lighting({shadow,reflection:.61}));
  const moon=Number(url.get('mond')??.72);
  const weather=new WeatherCycle({duration:96,haze:.00555,night:{moon:Number.isFinite(moon)?clamp(moon):.72}});
  const sky=stage.own(new CloudSky(light,{size:low?128:256,detail:!low,shadows:!low}));
  sky.mesh.layers.enable(reflectionLayer);scene.add(sky.mesh);
  const trails=stage.own(new TrailField({size:low?256:512,span:6,center:[0,1.25],life:59,rainLife:6,snowLife:14,depth:.031}));
  if(!url.has('direct'))trails.prime(renderer);
  const glow=meadowLights();
  const soil=groundPlane(stage,light,weather,trails,low,glow.lamp),water=soil.water;
  const {mirror,lakeMesh,ripple,floor,rows}=landscape(stage,light,weather,low,soil);
  const rocks=boulders(stage,light,weather,low);
  const pickables=[soil.mesh,lakeMesh];
  const {obstacles}=rocks,wood=snag(stage,light,weather),{perches}=wood;
  const {sedge,rosette}=meadow(stage,light,trails,obstacles,low,floor);
  const shade=grassShadow(stage,sedge,shadow,anchor);
  const shore=growShore({stage,light,weather,low,floor,add,painter,obstacles,brush:sedge.brush});
  const blooms=blossoms(stage,light,weather,low,glow.lamp),flowers=blooms.flowers;
  function emit(name,position,volume,pitch){
    if(sound?.running)sound.emit(name,{position,pitch,volume,refDistance:.56,rolloff:.72})
  }
  const beads=leafWater(stage,light,rosette,low,floor,emit);
  const fauna={
    hare:stage.own(new Hares({lighting:light,shadow,ground,obstacles,seed:1954,
      onLand({x,z,yaw,index}){
        const c=Math.cos(yaw),s=Math.sin(yaw),size=index?.93:1.04;
        for(const lateral of [-.072,.072]){
          const X=x+lateral*c*size,Z=z-lateral*s*size;
          trails.stroke(X-.145*s*size,Z-.145*c*size,X-.047*s*size,Z-.047*c*size,.023*size,.61)
        }
        sedge.disturb(x,z,.37,.56);rosette.disturb(x,z,.37,.34);
        if(sound?.running)sound.step({position:[x,ground(x,z),z],strength:.12,material:'cloth'})
      }})),
    pollinators:stage.own(new Pollinators({lighting:light,ground,flowers,obstacles,seed:302,low,
      bees:low?6:14,butterflies:low?4:9,fireflies:low?26:68})),
    bird:stage.own(new Birds({lighting:light,ground,perches,obstacles,low,seed:41,
      onChirp({species,position,pitch,volume}){
        if(sound?.running)sound.emit(species,{position,pitch,volume,refDistance:2,rolloff:.55})
      }}))
  };
  for(const [name,animal] of Object.entries(fauna)){
    scene.add(animal.group);
    const button=document.querySelector('[data-view="'+name+'"]');if(button)button.hidden=false
  }
  // Rain traces upwards from the lake plane. Solve the tilted trajectory
  // against the same triangles that are drawn, including along the banks.
  const bounds={min:[-6,-6],max:[6,5.75],height:5.7,bottom:lake};
  bounds.ground=rainContact(floor,bounds);
  const snow=stage.own(new Snow({...bounds,count:low?1400:3600,radius:.0097}));
  const rain=stage.own(new Rain({...bounds,count:low?2200:5110,period:.84,halfLength:.079,tilt:[-.14,-.024],soilSplash:.26}));
  // A tapped ripple throws water upwards. The same ballistic trajectories
  // are replayed from static particle seeds, with no uploads between taps.
  const spray=stage.own(new ParticleCloud({count:low?124:326,seed:1752,burst:true,emissive:false,
    extent:[.11,.008,.11],speed:[.69,2.4],rise:2.22,delay:.071,wind:[0,-9.81,0],stretch:.016,
    size:[.008,.042],life:[.51,.79],start:0xefffff,end:0xa9d0df,power:1.55,opacity:1.08}));
  spray.mesh.position.set(0,lake,-5);spray.mesh.renderOrder=31;
  scene.add(snow.mesh,rain.mesh,spray.mesh);
  const colour=lakesideLight(stage,light,sky,low,caps.reduceMotion,lake),{lens}=colour;
  const toe=Number(url.get('toe')??2.3);
  const levels=stage.own(new LightControl({stage,light,lens,night:weather.night,
    toe:toe>0&&Number.isFinite(toe)?{lift:Math.min(6,toe)}:false}));
  const clock=new TimeDomains(),flags={plants:true,fauna:true,shadow:true,wind:true,precip:true,
    mirror:true,focus:true,aa:!low&&!url.has('noaa'),cycle:false,pause:false,slow:false,auto:true};
  let phase=0,mode='wide',markType='foot',cut=true,last=-2,library=null,sound=null,mixer=null,buzz=null,disturbance=null;
  let loaded='Lädt',disposed=false,displayPhase=-1,narrow=camera.aspect<.93,warming=false;
  const landing=v(),follow=v(),controls=[...document.querySelectorAll('button[data-view]')];
  const presets=[...document.querySelectorAll('button[data-phase]')];
  const cameraNames={wide:'Uferwiese',leaf:'Blattadern',flower:'Blütenbesuch',bird:'Am Ansitz',hare:'Im Gras',tracks:'Bodenspuren'};
  const help={
    wide:'Ziehen zum Drehen. Tiere, Erde oder Wasser antippen.',
    leaf:'Bei Regen sammeln sich Tropfen an den Spitzen.',
    flower:'Die Blüten bewegen sich mit den Böen.',
    bird:'Antippen, um den Vogel aufzuschrecken.',
    hare:'Antippen, um das Tier aufzuscheuchen.',
    tracks:'Gießen verteilt 30 ml Wasser. Regen wäscht das Profil aus.'
  };
  const actions={wide:'Mitfliegen',bird:'Mitfliegen',leaf:'Blatt benetzen',flower:'Bestäuber locken',hare:'Aufscheuchen'};
  const flight=followBird({stage,bird:fauna.bird,rig,input,emit,reduceMotion:caps.reduceMotion,
    finish(){cameraView('wide')}});
  let wantedButterfly=false,wantedBee=false,nextVisit=0;
  function invite(){
    wantedButterfly=wantedBee=true;
    nextVisit=clock.world.time
  }
  function visitors(time){
    if(mode!=='flower'||time<nextVisit||!flags.plants||!flags.fauna)return;
    const insects=fauna.pollinators;
    if(wantedButterfly&&insects.invite(0,'butterfly',11))wantedButterfly=false;
    if(wantedBee&&insects.invite(1,'bee',11))wantedBee=false;
    nextVisit=time+.36
  }
  function actionState(){
    const button=$('flight');
    const inBloom=weather.state.day>=.27&&weather.state.rain<=.53&&weather.state.snow<=.27;
    button.hidden=!(mode in actions)||(mode==='leaf'?!flags.plants:
      mode==='flower'?!flags.plants||!flags.fauna||!inBloom&&!glow.available:!flags.fauna);
    const label=flight.active?'Flug beenden':glow.active?'Zur Blüte':
      mode==='flower'&&glow.available?'Glühwürmchen folgen':actions[mode]||'';
    const name=$('eventName');
    if(name.textContent!==label)name.textContent=label;
    const on=flight.active||glow.active;
    if(button.getAttribute('aria-pressed')!==String(on))show('flight',on)
  }
  function followGlow(){
    const a=glow.watch();if(!a)return;
    if(flags.pause)pause(false);
    rig.target.copy(a.position);
    camera.position.copy(a.position).add(v(.113,.079,narrow?.72:.54));
    camera.fov=narrow?44:33;
    camera.lookAt(rig.target);camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
    rig.sync();lens.cut();cut=true;
    $('title').textContent='Glühwürmchen';
    $('help').textContent='Antippen lässt das Glühwürmchen ausweichen.';
    actionState()
  }
  function perform(){
    if(flight.active){cameraView('wide');refresh();return}
    if(mode==='wide'||mode==='bird'){
      if(flags.pause)pause(false);
      flight.play();lens.cut();mirror.invalidate();cut=true;
      $('title').textContent='Im Flug';
      $('help').textContent='Ziehen verändert den Blickwinkel. Mit dem Mausrad den Abstand wählen.';
      actionState();return
    }
    if(mode==='leaf')beads.wet();
    else if(mode==='flower'){
      if(glow.active)cameraView('flower',true);
      else if(glow.available)followGlow();
      else invite()
    }
    else if(mode==='hare')disturb(fauna.hare.target,false);
    refresh()
  }
  function leafFocus(target){
    rosette.leafPoint(0,0,.956,target);
    target.y-=.014;
    target.x+=narrow?.013+.053*Math.max(0,.61-camera.aspect):.004;
    return target
  }
  function cameraView(name,resize=false){
    if(!Object.hasOwn(cameraNames,name))return;
    flight.stop();glow.stop();mode=name;const target=rig.target;
    narrow=camera.aspect<.93;
    camera.fov=narrow?56:46;
    if(name==='wide'){
      camera.fov=shoreView(camera.position,target,camera.aspect);
    }else if(name==='leaf'){
      leafFocus(target);
      camera.position.copy(target).add(v(-.059,.024,narrow?.178:.138));camera.fov=narrow?46:37
    }else if(name==='flower'){
      if(!resize)invite();
      target.copy(flowers[0].position).add(v(-.033,-.006,0));
      camera.position.copy(target).add(v(.066,.135,.32));camera.fov=narrow?48:33
    }else if(name==='tracks'){
      target.set(0,.02,2.01);camera.position.set(.13,1.59,3.8);camera.fov=narrow?59:43;
      water.activate();
      if(!resize&&!trails.active)makeMarks('foot')
    }else{
      const bird=name==='bird';
      target.copy(fauna[name]?.target??(bird?perches[0]:v(.12,.28,1.1)));
      camera.position.copy(target).add(bird?v(-.039,.039,narrow?.284:.243):v(narrow?-.47:-.14,.186,1.19));
      camera.fov=narrow?52:35
    }
    camera.updateProjectionMatrix();camera.lookAt(target);camera.updateMatrixWorld(true);
    rig.sync();lens.cut();mirror.invalidate();cut=true;
    for(const button of controls)showView(button,button.dataset.view===mode);
    $('title').textContent=cameraNames[mode];$('help').textContent=help[mode];
    $('imprints').hidden=name!=='tracks';actionState();
    function showView(el,on){el.setAttribute('aria-pressed',String(on))}
  }
  function disturb(position,mark=true){
    disturbance=landing.copy(position);const {x,z}=landing;
    sedge.disturb(x,z);rosette.disturb(x,z);
    if(mark){
      if(ground(x,z)>lake)trails.stamp(x,z,{angle:.14});
      else{
        ripple.set(x,z,clock.world.time,1);
        spray.mesh.position.set(x,lake,z);spray.trigger();
        sound?.splash({position:landing.clone(),strength:.72})
      }
    }
    shadow.invalidate()
  }
  const focusRay=new T.Raycaster(),centre=new T.Vector2();
  const liveTargets=[[fauna.bird,.112],[fauna.hare,.26],[fauna.pollinators,.064]];
  function pick(){
    const at=input.pointer.tap||centre;
    const hit=input.pick(camera,pickables,at);
    let point=hit?.point,mark=true,nearest=hit?.distance??Infinity;
    if(mode==='wide'&&flags.fauna){
      focusRay.setFromCamera(at,camera);
      // The tap radius never shrinks below twelve CSS pixels in portrait.
      const unit=24*Math.tan(camera.fov*Math.PI/360)/stage.height;
      for(const [animal,radius] of liveTargets){
        if(animal===fauna.pollinators&&(!flags.plants||weather.state.day<.27||weather.state.rain>.7))continue;
        const p=animal.target,d=camera.position.distanceTo(p);
        if(d-radius>=nearest)continue;
        if(focusRay.ray.distanceSqToPoint(p)>Math.max(radius,d*unit)**2)continue;
        nearest=d;point=p;mark=false
      }
    }
    if(point)disturb(point,mark)
  }
  function makeMarks(kind){
    markType=kind;trails.clear();shadow.invalidate();
    if(kind==='tire'){
      for(const x of [-.358,.358])trails.tire(x-.087,3.66,x+.084,-1.27,{width:.226,pitch:.136});
    }else if(kind==='foot'){
      for(let i=0;i<13;i++){
        const side=i%2?-1:1;
        trails.stamp(side*.11+.047*Math.sin(i),3.49-.365*i,{angle:side*.093,width:.149,length:.314})
      }
    }
  }
  function setCycle(on){
    flags.cycle=on;show('cycle',on);$('cycle').textContent=on?'Anhalten':'Zeitraffer'
  }
  function seek(t){
    if(Math.abs(phase-t)>.09)lens.cut();
    phase=clamp(t);last=-2;setCycle(false);shadow.invalidate();mirror.invalidate();refresh()
  }
  function pause(on){
    flags.pause=on;show('pause',on);$('pause').textContent=on?'Weiter':'Pause';
    stage.pause(on);mixer?.pause(on);input.reset()
  }
  function refresh(){if(stage.paused&&!stage.lost){lens.cut();stage.draw(0)}}
  function opt(id,on){
    flags[id]=on;$(id).checked=on;
    if(id==='mirror')mirror.enable(on);
    if(id==='shadow')sky.shape.z=on?.55:0;
    if(id==='focus'){stage.pass=on?lens:null;$('aa').disabled=low||!on;lens.cut()}
    if(id==='aa'&&lens.temporal){lens.temporal.enabled=on;lens.cut()}
    if(id==='auto')stage.quality(1,on);
    if(id==='plants'){
      sedge.group.visible=rosette.group.visible=on;
      for(const mesh of blooms.meshes)mesh.visible=on
    }
    if(id==='fauna'){
      if(flight.active&&!on)cameraView('wide');
      for(const creature of Object.values(fauna))creature.group.visible=on
    }
    if(id==='plants'||id==='fauna'){
      if(glow.active&&!on)cameraView('flower',true);
      actionState()
    }
    shadow.invalidate();refresh()
  }
  async function toggleAudio(){
    if(!caps.audio||disposed)return;
    $('audio').disabled=true;
    try{
      if(!sound){
        mixer=stage.own(new Mixer({volume:.62,bytes:4*1024*1024,maxVoices:16}));
        for(const name of ['kingfisher','blue-tit'])mixer.add(name,birdCall(mixer.context,name));
        shoreSounds(mixer);buzz=visitorWings(mixer);
        sound=stage.own(new Soundscape(mixer,{id:'meadow'}));
        if(!await sound.start())throw Error('Sound inactive');
        if(flags.pause)mixer.pause(true)
      }else mixer.mute(!mixer.muted);
      show('audio',!mixer.muted);$('audio').textContent=mixer.muted?'Ton aus':'Ton an'
    }catch{
      sound?.dispose();mixer?.dispose();buzz=mixer=sound=null;$('audio').textContent='Ton gesperrt'
    }finally{$('audio').disabled=false}
  }
  function metrics(now,state){
    if(now-last<.38&&!stage.paused)return;
    last=now;
    const m=stage.report(),hr=Math.floor(state.hour),mm=Math.floor((state.hour-hr)*60);
    $('hour').textContent=String(hr).padStart(2,'0')+':'+String(mm).padStart(2,'0');
    $('phase').setAttribute('aria-valuetext',$('hour').textContent+' Uhr');
    $('rate').textContent=(m.fps?m.fps.toFixed(1):'…')+' FPS';
    if($('panel').hidden)return;
    const a=rosette.report(),b=sedge.report(),d=beads.report(),runoff=water.report();
    $('numbers').textContent=[
      'Bild         '+m.width+' × '+m.height,
      'GPU Median   '+(m.gpu?.p50.toFixed(2)??'…')+' ms',
      'CPU Median   '+(m.cpu?.p50.toFixed(2)??'…')+' ms',
      'Zeichenaufrufe '+m.draws,
      'Pflanzen     '+(a.visible+b.visible)+' / '+(a.total+b.total),
      'Fein/Mittel  '+(a.counts[0]+b.counts[0])+' / '+(a.counts[1]+b.counts[1]),
      'Abgetropft   '+d.drops,
      'Bodenwasser  '+(runoff.held*1e6).toFixed(1)+' ml',
      'Abfluss      '+(runoff.balance.drained*1e6).toFixed(1)+' ml',
      'Windstärke   '+Math.round(100*state.gust)+' %',
      'Material     '+loaded
    ].join('\n')
  }
  const frame={camera,ground,weather:weather.state,disturbance:null,height:1080};
  function update(dt,now){
    input.frame();
    const motion=(flags.slow?.158:1)*flight.pace();
    clock.world.to(motion*(caps.reduceMotion?.26:1));clock.environment.to(flags.cycle?1:0);
    clock.advance(dt);const delta=clock.world.delta,time=clock.world.time;
    if(flags.cycle)phase=(phase+clock.environment.delta/weather.duration)%1;
    levels.beginFrame();
    const state=weather.sample(phase*weather.duration,light,time);
    if(!flags.shadow)light.uniforms.saltShadowPower.value=0;
    if(!flags.wind){state.flow.set(0,0,0);state.wind=state.gust=0;light.uniforms.saltWind.value.set(0,0,0)}
    if(!flags.precip){state.rain=state.snow=0;light.uniforms.saltRain.value=weather.uniforms.saltSnow.value=0}
    sky.update(delta,state);colour.update(delta,state);
    if(displayPhase!==phase){
      document.body.classList.toggle('night',state.day<.27);
      displayPhase=phase;$('phase').value=String(phase);
      if(mode==='flower')actionState();
      for(const button of presets){
        const on=Math.abs((phase%1)-Number(button.dataset.phase))<.003;
        if(button.getAttribute('aria-pressed')!==String(on))show(button.id,on)
      }
    }
    if(glow.following&&!glow.active)cameraView('flower',true);
    const height=stage.dimensions.y,travelling=flight.active;
    if(travelling){
      frame.disturbance=disturbance;frame.height=height;frame.player=null;
      fauna.bird.update(delta,frame);
      flight.update(dt*(flags.slow?.41:1),delta)
    }else{
      if(fauna[mode]?.target)rig.target.lerp(fauna[mode].target,mode==='bird'||cut?1:1-Math.exp(-dt*11));
      if(mode==='leaf')rig.target.lerp(leafFocus(follow),1-Math.exp(-dt*12));
      if(glow.active){
        const a=glow.following;
        follow.copy(a.position).addScaledVector(a.velocity,delta);
        rig.target.lerp(follow,1.-Math.exp(-dt*13))
      }else if(mode==='flower'){
        follow.copy(flowers[0].position);follow.x-=.033;follow.y-=.006;
        rig.target.lerp(follow,1-Math.exp(-dt*4))
      }
      rig.update(input,dt);camera.updateMatrixWorld(true)
    }
    soil.update(camera,stage.dimensions);
    if(input.pressed('select')){
      if(flight.active)pick();
      else if(mode==='leaf'&&flags.plants)beads.wet();
      else if(mode==='flower')disturb(glow.following?.position??flowers[0].position,false);
      else if(fauna[mode])disturb(fauna[mode].target,false);
      else pick()
    }
    trails.update(delta,state.rain,state.snow);
    water.update(delta,state);
    shore.update(delta,state,height,flags.plants,mode==='wide'||warming);
    if(flags.plants){
      for(const field of [sedge,rosette])field.update(camera,height,{time,lodTime:now,cover:state.cover,cut});
      blooms.update(time,state.flow,rosette.brush);beads.update(delta,state)
    }else beads.mesh.visible=false;
    frame.disturbance=disturbance;frame.height=height;frame.player=null;
    if(flags.fauna){
      fauna.hare.update(delta,frame);visitors(time);fauna.pollinators.update(delta,frame);
      // Reproject after following the new pose, without advancing the flock twice.
      if(travelling)frame.disturbance=null;
      fauna.bird.update(travelling?0:delta,frame)
    }
    if(glow.update(fauna.pollinators,state,flags.fauna&&flags.plants,flowers[0].position)&&mode==='flower')actionState();
    disturbance=null;
    if(warming){
      // Three finalizes uniforms and attributes on the first draw. Project
      // empty batches while loading, including the distant leaf, plumage
      // and night variants. Their real counts and draw ranges stay zero.
      for(const batches of [fauna.pollinators.group.children,fauna.bird.group.children,
          sedge.field.meshes,rosette.field.meshes]){
        for(const mesh of batches)if(mesh.count===0||mesh.geometry?.drawRange.count===0)mesh.visible=true
      }
      weather.uniforms.saltCover.value=.28
    }
    if(warming)spray.seek(0,height);
    if(spray.mesh.visible){
      const {startColor,endColor}=spray.uniforms;
      startColor.value.copy(light.uniforms.saltHorizon.value).multiplyScalar(1.37);
      endColor.value.copy(light.uniforms.saltEnergy.value).multiplyScalar(.41);
      startColor.value.add(endColor.value);
      endColor.value.copy(startColor.value).multiplyScalar(.78);
      if(!warming)spray.seek(ripple.w>0?time-ripple.z:spray.duration,height)
    }
    rain.update(delta,warming?.03:state.rain,null,height);
    snow.update(delta,warming?.45:state.snow,state.flow,height);
    lens.focusAt(camera,mode==='leaf'?rosette.leafPoint(0,0,.998,follow):rig.target);
    lens.aperture=warming?8.1:flight.active?4.7*(1.-smooth(2.1,5.4,flight.elapsed)):
      mode==='wide'||mode==='tracks'?0:glow.active?4.7:mode==='flower'?8.1:5.1;
    colour.project(delta,state,flight.active?'wide':mode,cut);
    levels.update(state,dt);
    if(sound?.running)buzz(sound,dt,fauna.pollinators.agents,camera.position,
      flags.fauna&&!mixer.muted&&!mixer.paused&&state.day>.23&&mode==='flower');
    sound?.update(dt,{listener:camera,wind:state.gust,rain:state.rain,
      water:.094*state.day+(flight.active?.35*smooth(0,5,-camera.position.z):0)});
    metrics(now,state);cut=false
  }
  stage.use(()=>{
    if(flags.shadow){shade.update(weather.state.sun);shadow.update(renderer,scene,weather.state.sun,anchor,clock.world.time)}
    const time=clock.world.time;
    if(flags.mirror&&(mode==='wide'||flight.active)&&rows.fit(camera,weather.state.flow,ripple.w>0&&time-ripple.z<4.2))
      mirror.capture(renderer,scene,camera,Math.floor(time*3));
    else if(mirror.uniforms.planarFlags.value.x){mirror.uniforms.planarFlags.value.x=0;mirror.invalidate()}
  });
  async function materials(){
    try{
      const lib=await opening;
      if(disposed){lib.dispose();return}
      library=stage.own(lib);
      await Promise.all(['sparse_grass','mossy_rock','bark_brown_01'].map(async(id,i)=>{
        const maps=await lib.acquire(id,i===2?low?320:512:low?448:768).ready;
        if(!disposed){[soil,rocks,wood][i].bind(maps);refresh()}
      }));
      loaded=low?'448 px':'768 px';startup.maps=performance.now()
    }catch{loaded='Ersatz'}
  }
  function dispose(){
    if(disposed)return;disposed=true;
    lifecycle.abort();
    for(const control of document.querySelectorAll('button,input'))control.onclick=control.onchange=control.oninput=null;
    sound?.dispose();mixer?.dispose();stage.dispose()
  }
  view.addEventListener('keydown',e=>{
    if(e.code==='Space'&&!e.repeat){e.preventDefault();pause(!flags.pause)}
  },{signal:lifecycle.signal});
  $('aa').disabled=low;
  $('flight').onclick=perform;
  for(const button of controls)button.onclick=()=>{cameraView(button.dataset.view);refresh()};
  for(const button of presets)button.onclick=()=>seek(+button.dataset.phase);
  for(const name of ['foot','tire','clear'])$(name).onclick=()=>{makeMarks(name);refresh()};
  $('pour').onclick=()=>{water.pour(markType==='tire');last=-2;refresh()};
  for(const element of document.querySelectorAll('#options input')){
    element.onchange=()=>opt(element.id,element.checked);opt(element.id,flags[element.id])
  }
  $('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen?.();
  $('phase').oninput=e=>seek(Number(e.target.value));
  $('cycle').onclick=()=>{if(stage.paused)pause(false);setCycle(!flags.cycle)};
  $('pause').onclick=()=>pause(!flags.pause);
  $('slow').onclick=()=>{flags.slow=!flags.slow;show('slow',flags.slow)};
  $('audio').onclick=toggleAudio;$('audio').disabled=!caps.audio;
  $('fps').onclick=()=>{$('panel').hidden=!$('panel').hidden;$('fps').setAttribute('aria-expanded',String(!$('panel').hidden));last=-2;refresh()};
  function submitPrograms(){
    if(url.has('direct'))return;
    if(stage.pass)renderer.setRenderTarget(lens.main);
    try{renderer.compile(scene,camera)}finally{renderer.setRenderTarget(null)}
  }
  function prepareDraw(){
    if(url.has('direct'))return;
    warming=true;
    try{stage.draw()}finally{warming=false;lens.cut()}
  }
  let restoring=false,generation=0;
  async function restore(){
    const ticket=++generation,resume=stage.hold(),started=performance.now();
    restoring=true;
    try{
      // Let the other restore handlers reset their targets before drawing.
      await Promise.resolve();
      if(ticket!==generation||disposed||stage.lost)return;
      submitPrograms();prepareDraw();stage.draw();
      await settled(renderer,{signal:lifecycle.signal});
      if(ticket!==generation||disposed||stage.lost)return;
      startup.recoveryMs=performance.now()-started;
      $('state').hidden=true;
      mixer?.pause(flags.pause||stage.hidden||stage.outside)
    }catch(error){
      if(ticket===generation&&!disposed&&!stage.lost&&!renderer.getContext().isContextLost()){
        $('state').textContent='Die Grafik konnte nicht wiederhergestellt werden.';
        pause(true);console.error(error)
      }
    }finally{
      if(ticket===generation)restoring=false;
      resume()
    }
  }
  stage.onContext=lost=>{
    shadow.invalidate();mirror.invalidate();lens.cut();cut=true;
    if(lost){
      generation++;restoring=false;
      $('state').hidden=false;$('state').textContent='Grafik wird wiederhergestellt …';
      trails.invalidate();mixer?.pause(true)
    }else{
      trails.prime(renderer);
      if(stage.running)void restore();
      else refresh()
    }
  };
  stage.onVisibility=visible=>{mixer?.pause(!visible||flags.pause||stage.lost||restoring);lens.cut()};
  stage.onResize=()=>{
    if(narrow!==(camera.aspect<.93)){
      if(flight.active)narrow=camera.aspect<.93;
      else if(glow.active){
        narrow=camera.aspect<.93;camera.fov=narrow?44:33;
        camera.updateProjectionMatrix();lens.cut()
      }else cameraView(mode,true)
    }
    cut=true;refresh()
  };
  window.addEventListener('pagehide',e=>{if(!e.persisted)dispose()},{signal:lifecycle.signal});
  cameraView('wide');
  startup.geometry=performance.now();
  const readyMaps=materials();
  submitPrograms();
  startup.submitted=performance.now();
  // Decode local maps while the shader compiler works. A slow connection
  // still gets a usable scene with procedural fallback colors.
  if(!url.has('stream')){
    let timer;
    await Promise.race([readyMaps,new Promise(resolve=>{timer=setTimeout(resolve,1150)})]);
    clearTimeout(timer)
  }
  if(disposed)return;
  if(url.has('nacht'))seek(.5);
  startup.prepared=performance.now();stage.step=update;
  // Allocate the weather buffers and near-focus pass in the same browser
  // task as the first frame. Reset lens history before presenting the scene.
  prepareDraw();
  startup.warm=performance.now();stage.draw();
  startup.firstDraw=performance.now();
  try{await settled(renderer,{signal:lifecycle.signal})}
  catch(error){
    if(disposed)return;
    if(!stage.lost&&!renderer.getContext().isContextLost())throw error
  }
  if(disposed)return;
  let direction;
  if(url.has('regie')&&!stage.lost){
    const {directScene}=await import('../engine/light-director.js');
    if(disposed)return;
    const intent=phase===.5?(weather.night.moon<.2?'moonless':'moonlit'):'natural';
    direction=directScene(stage,{intent,beforeDraw:()=>mirror.invalidate()});
    stage.stats.reset()
  }
  startup.settled=performance.now();
  $('state').hidden=!stage.lost;stage.start();
  window.nature={stage,input,rig,light,levels,direction,shadow,sedge,rosette,beads,weather,trails,rain,snow,mirror,lens,flags,clock,sky,colour,flight,shade,
    cameraView,seek,makeMarks,disturb,pause,opt,dispose,readyMaps,flowers,perches,fauna,ground,floor,startup,ripple,water,rows,spray,glow,
    get loaded(){return loaded},get library(){return library},get mode(){return mode},get phase(){return phase},
    get sound(){return sound},get mixer(){return mixer},get disposed(){return disposed}}
}
setup().catch(e=>{
  $('state').hidden=false;$('state').textContent='Die Uferwiese konnte nicht geladen werden.';
  console.error(e)
})
