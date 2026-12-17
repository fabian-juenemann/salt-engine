import * as T from 'three';
import {clamp,smooth,random,TAU} from '../engine/math.js';
import {runoffVelocity} from '../engine/runoff-wakes.js';
import {dropGeometry} from '../engine/rain-chain.js';
import {SurfaceContacts} from '../engine/surface-contacts.js';
import {channel,chain,spouts,tick} from './drainage-garden.js';

const {sin,hypot,min,max}=Math;

// Compact static contact field. The same stone footprints darken their
// immediate surroundings and intercept visible drops before they hit soil.
export function gardenContacts(){
  return new SurfaceContacts({width:456,height:336,min:[-5.7,-4.2],max:[5.7,4.2],
    mipmaps:true,name:'River stones and cedar | contact occlusion'})
}

// The bed, moving waterline and mirror remain a single opaque draw. No
// coplanar water shell, screen-space capture or alpha sorting at the edges.
export function streamSurface(rock,contacts,waves,reflection){
  return {...rock,color:0xdfd7bd,tile:[5.58,4.11],roughness:.79,normalScale:.87,
    maxDepth:.62,flowScale:.0026,reflector:reflection,reflection:1.04,
    uniforms:{gardenShade:{value:contacts.texture},poolWaves:{value:waves.texture},
      poolRect:{value:waves.map},slopeScale:{value:waves.range}},
    fragmentHeader:`
      uniform sampler2D gardenShade,poolWaves;
      uniform vec4 poolRect;
      uniform float slopeScale;
    `,
    coat:`vec3 mineral=base,stoneNormal=N;`,
    paint:`
      float contact=texture2D(gardenShade,vUV).r;
      float wetStone=sat(soak+saltWet*.17*saltSkyCover);
      float patina=noiseAt(P.xz*.0147)+.33*noiseAt(P.xz*.058);
      float moss=smoothstep(.56,.87,patina)*smoothstep(.22,.91,geometricNormal.y);
      vec3 soil=mix(mineral*vec3(.69,.66,.58),mineral*vec3(.61,1.14,.37)+vec3(.026,.054,.007),moss);
      soil*=mix(1.,.51,wetStone);
      pool=smoothstep(.00042,.00245,thick);
      vec2 flux=(water.ba*255.-128.)/127.;
      float speed=sat(length(flux));
      vec2 st=(P.xz-poolRect.xy)*poolRect.zw;
      vec4 ripple=texture2D(poolWaves,st);
      vec2 slope=(ripple.rg*255.-128.)*(slopeScale/127.);
      float rangeMask=smoothstep(.0,.032,min(min(st.x,st.y),min(1.-st.x,1.-st.y)));
      slope*=rangeMask;
      float ribbon=0.;
      N=stoneNormal;
      rough=mix(.78,.28+.28*moss,wetStone);
      ao=mix(contact,.35+.65*contact,pool);
      base=soil;
      if(pool>.001){
        // Move thin striations with the signed transfer, using two phases
        // so the pattern can wrap seamlessly even when the weir opens.
        float t=fract(saltTime*.63),u=fract(t+.5);
        vec2 stretch=vec2(1.,.39);
        vec2 p=P.xz*stretch;
        vec2 dx=flux*stretch*.87;
        vec2 q0=(p-dx*t)*.168,q1=(p-dx*u)*.168;
        vec2 wake=mix(vec2(noiseAt(q0),noiseAt(q0.yx+.28)),
          vec2(noiseAt(q1),noiseAt(q1.yx+.28)),abs(t*2.-1.));
        vec2 slip=(wake-.5)*(.012+speed*.097);
        float nearInlet=1.-smoothstep(.035,.22,length(P.xz-vec2(-.27,-.085)));
        vec2 slopeWater=slope+slip;
        N=normalize(mix(stoneNormal,vec3(slopeWater.x,1.,slopeWater.y),pool));
        float angle=sat(dot(V,N));
        float path=thick*inversesqrt(.4375+.5625*angle*angle);
        vec2 offset=(V.xz*.67-slopeWater*1.43)*min(.2,path)*.49;
        vec3 submerged=texture2D(paintMap,uv0-offset).rgb;
        float focus=1.+(.53*ripple.a-.038)*rangeMask+.17*speed*(wake.x-.5);
        vec3 bottom=submerged*vec3(.7,.82,.72)*focus*(.59+.41*contact);
        vec3 tr=exp(-path*vec3(9.4,6.1,4.95));
        vec3 deep=vec3(.019,.104,.096);
        base=mix(soil,mix(deep,bottom,tr),pool);
        // Flat reaches stay transparent, with bubbles confined to turbulent edges.
        ribbon=smoothstep(.63,.91,wake.x+.34*ripple.a)*smoothstep(.34,.95,speed);
        ribbon+=nearInlet*ripple.a*1.55;
        ribbon*=pool;
        rough=mix(rough,.048+.045*speed+.19*ribbon,pool);
      }
    `,
    shade:`
      float gloss=pool*(.156+.83*pow5(1.-nv));
      color+=reflection*(gloss*(1.-ribbon*.63))*(.74+.26*contact);
      color+=vec3(.69,.85,.82)*ribbon*.58;
      color+=reflection*wetStone*(1.-pool)*(.034+.042*pow5(1.-nv));
      color*=1.-.0891*pool*(1.-smoothstep(.0,.006,thick));
    `}
}

// Each sheet leaves the front of a real scupper, narrows under gravity,
// and fragments into droplets towards its own dynamic landing elevation.
export function roofPours(light,water,garden){
  const count=spouts.length,n=96;
  const vectors=spouts.map(()=>new T.Vector4());
  const ends=spouts.map(()=>new T.Vector4());
  const pulse=new T.Vector4(0,0,0,2);
  const uniforms={origins:{value:vectors},destinations:{value:ends},pourImpulse:{value:pulse}};
  const header=`
    uniform vec4 origins[2],destinations[2],pourImpulse;
    varying float translucency;
    vec3 fall(int i,float t,float u,float spread){
      vec4 source=origins[i],target=destinations[i];
      float h=max(.05,source.y-target.y);
      float r=target.w;
      float time=saltTime*1.41+float(i)*.83;
      float freq=t*16.-time*16.;
      float pulse=.9+.21*sin(freq)+.126*sin(freq*2.35+u*5.);
      float trail=spread*t*(.14+t);
      vec2 centre=mix(source.xz,target.xz,t);
      centre.x+=.018*t*sin(freq*.36+float(i))+.025*r*sin(time)*t;
      centre.y+=.007*sin(freq*.23)*t;
      float width=(.048*inversesqrt(1.+6.*t)+trail)*r;
      centre.x+=u*width*pulse;
      centre.y+=width*.42*sin(u*3.1+freq*.55);
      return vec3(centre.x,source.y-h*t*t,centre.y);
    }
  `;
  const glint=`
    vec3 glint=vec3(.39,.61,.7)*(.48+sat(R.y))+
      vec3(1.,.51,.18)*smoothstep(.15,.83,-R.z)*pow(sat(-R.x),2.)*1.74;
    float shine=pow(sat(dot(normalize(vec3(.32,.44,.74)),R)),18.);
    color=glint*(.64+.81*pow5(1.-nv))+vec3(3.55,3.98,4.2)*shine;
    alpha=sat(translucency*(.29+.48*pow5(1.-nv)+.44*shine));
  `;
  const material={roughness:.065,wet:false,shadow:false,reflection:.9,opacity:.8,lamp:false,
    uniforms,fragmentHeader:'varying float translucency;',shade:glint};
  const sheetMat=light.surface({...material,name:'Water across the copper lip',side:T.DoubleSide,
    vertexHeader:header,deform:`
      int i=gl_InstanceID;float t=uv.y;float u=uv.x*2.-1.;
      vec3 a=fall(i,t,u,.0);
      vec3 across=fall(i,t,u+.033,.0)-a;
      vec3 along=fall(i,t+.005,u,.0)-a;
      pos=a;
      nor=normalize(cross(across,along)+vec3(0.,0.,.00000001));
      float taper=1.-smoothstep(.16+.27*destinations[i].w,.95,t);
      translucency=destinations[i].w*(.74+.28*sin(saltTime*45.-t*49.+u*3.))*taper*1.19;
    `});
  const plane=new T.PlaneGeometry(1,1,7,90);
  const stream=new T.InstancedMesh(plane,sheetMat,count);
  const beads=dropGeometry((count+1)*n,{seed:102,segments:[5,4],attribute:'drip'});
  const beadsMat=light.surface({...material,name:'Silver spray',vertexHeader:header+'attribute vec4 drip;',
    deform:`
      int i=gl_InstanceID/96;
      float age=fract(drip.x+saltTime*(1.12+.34*drip.y));
      float r=destinations[min(i,1)].w;
      float size=(.0019+.0058*drip.z)*r;
      vec3 scale=vec3(1.);
      vec3 center;
      if(i==2){
        float life=(pourImpulse.w-.09*drip.x)/(.26+.34*drip.y);
        float t=clamp(life,0.,1.);
        float az=drip.z*6.2831853;
        center=pourImpulse.xyz;
        center.xz+=vec2(cos(az),sin(az))*(.086+t*(.21+.34*drip.w));
        center.y+=t*(1.-t)*(.53+1.23*drip.y);
        size=(.003+.009*drip.w)*smoothstep(.0,.069,t)*(1.-smoothstep(.55,1.,t));
        scale.y+=1.38*abs(t*2.-1.);
        r=1.;
      }else if(drip.w>.29){
        scale.y+=age*(1.6+drip.w*5.);
        center=fall(i,age,drip.y*2.-1.,.006+drip.w*drip.w*.074);
      }else{
        float az=drip.y*6.2831853;
        center=destinations[i].xyz;
        center.xz+=vec2(cos(az),sin(az))*(.035+age*(.13+.16*drip.z));
        center.y+=age*(1.-age)*.57*drip.z;
        size*=1.-age;
      }
      pos=center+pos*size*scale;nor/=scale;translucency=.52+1.11*r;
    `});
  const spray=new T.Mesh(beads,beadsMat);
  stream.frustumCulled=spray.frustumCulled=false;
  stream.renderOrder=9086;spray.renderOrder=9087;
  const root=new T.Group();root.add(stream,spray);
  let impactTime=0;
  return {root,splash(x,z){pulse.set(x,water.heightAt(x,z),z,0)},update(dt,waves){
    pulse.w+=dt;
    let active=pulse.w<.71;
    impactTime+=dt;
    const rings=impactTime>=.103;
    if(rings)impactTime%=.103;
    for(const [i,s] of spouts.entries()){
      const [x,z]=s.outlet;
      vectors[i].set(...s.from,1);
      const q=clamp(Math.sqrt(garden.spill[i].last/tick*1050));
      const f=ends[i].w+(q-ends[i].w)*(1-Math.exp(-dt*5.7));
      ends[i].set(x,water.heightAt(x,z),z,f);
      if(rings&&f>.05)waves.impact(x,z,.075,-.006*f);
      if(f>.015)active=true
    }
    const [x,z]=chain;
    if(rings&&garden.gutter.last)waves.impact(x,z,.096,-.009*clamp(garden.gutter.last*11000));
    root.visible=active
  },dispose(){
    root.removeFromParent();stream.dispose();plane.dispose();beads.dispose();
    sheetMat.dispose();beadsMat.dispose()
  }}
}

// A real maple leaf makes the current legible. The finite-volume solver
// supplies every horizontal velocity. A dry cell strands its leaf.
export function floatLeaves(light,geometry,water,garden,waves){
  const rand=random(508),count=18,q=new T.Object3D(),flow={x:0,z:0,depth:0};
  const material=light.surface({name:'Maple leaves on the current',side:T.DoubleSide,
    roughness:.39,wet:true,reflection:.61,shade:'color+=base*.52;'});
  const mesh=new T.InstancedMesh(geometry,material,count);
  mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const data=Array.from({length:count},(_,i)=>{
    mesh.setColorAt(i,new T.Color([0xce390e,0xffac20,0xff4a11,0xf57d0e,0xa31f08][i%5]));
    return {x:0,z:0,angle:0,age:0,s:0,top:0}
  });
  const put=(d,x,z,fall=0)=>{
    d.x=x;d.z=z;d.angle=TAU*rand();d.age=0;d.s=.041+.041*rand();d.top=fall
  };
  function reset(){
    for(const [i,d] of data.entries()){
      const z=4*(i+.22)/count;
      put(d,channel(z)+(rand()-.5)*(z>2.42?1.18:.63),z,i%5===0?1.26:0)
    }
  }
  reset();let next=0;
  return {mesh,reset,add(x,z){put(data[next++%count],x,z,.44)},update(dt){
    for(let i=0;i<count;i++){
      const d=data[i];d.age+=dt;
      runoffVelocity(garden.field,d.x,d.z,tick,flow);
      if(d.top>0){
        d.top=max(0,d.top-dt*(.53+d.s*2.1));
        if(!d.top)waves.impact(d.x,d.z,.061,-.003)
      }else if(flow.depth>.003){
        const speed=hypot(flow.x,flow.z),k=dt*min(1.4,1.3/max(.04,speed));
        const x=d.x+flow.x*k,z=d.z+flow.z*k;
        if(!garden.dam||d.z>=1.55||z<1.53){
          d.x=x;d.z=z
        }else d.x+=flow.x*k;
        d.angle+=dt*(flow.x*1.1+flow.z*.64);
      }
      if(d.z>4.10||d.age>28+i*1.12){
        put(d,-.29+rand()*.63,.14+rand()*.83,2+rand())
      }
      const y=water.heightAt(d.x,d.z);
      q.position.set(d.x+d.top*.16*sin(6.7*d.top),y+.009+d.top,d.z);
      const f=d.s*.62;
      q.rotation.set(Math.atan((water.heightAt(d.x,d.z-f)-water.heightAt(d.x,d.z+f))/(2*f))+.18*sin(d.age*4.1)*min(1,d.top),
        d.angle+.53*d.top,Math.atan((water.heightAt(d.x+f,d.z)-water.heightAt(d.x-f,d.z))/(2*f))+.43*sin(d.top*5),'XZY');
      const scale=d.s*smooth(0,.29,4.13-d.z)*smooth(0,.8,28+i*1.12-d.age);
      q.scale.set(scale,scale*.41,scale);q.updateMatrix();mesh.setMatrixAt(i,q.matrix)
    }
    mesh.instanceMatrix.needsUpdate=true
  },dispose(){mesh.removeFromParent();mesh.dispose();material.dispose()}}
}
