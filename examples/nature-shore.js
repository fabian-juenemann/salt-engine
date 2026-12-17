import * as T from 'three';
import {random,TAU} from '../engine/math.js';
import {SurfaceContacts} from '../engine/surface-contacts.js';
import {terrainSpan,trimSubmerged} from '../engine/terrain-grid.js';
import {VegetationShadows} from '../engine/vegetation-shadows.js';
import {WaterWindow} from '../engine/water-window.js';

const vec=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const {sin,cos}=Math;

// The upper blades of wood small-reed bend outwards. Spikelets sit on
// progressively shorter branchlets and light passes through their awns.
function panicle(painter,lean){
  const g=painter(),rng=random(630),twig=0x9f974d;
  const stem=(t,dx=0,dz=0)=>vec(.121*t*t+dx,t-.047*t*t*t,.067*sin(3.21*t)*t+dz);
  function put(p,tint,hot,exposure){
    return g.add(p.x,p.y,p.z,tint,hot,p.y,exposure)
  }
  function blade(base,tip,w,angle,tint,hot,curve=.003){
    const c=cos(angle),s=sin(angle);
    const mid=base.clone().lerp(tip,.51);
    mid.y+=curve;
    const start=put(base,tint,hot,.68);
    put(mid.clone().add(vec(c*w,0,s*w)),tint,hot,.99);
    put(tip,tint,hot,1.31);
    put(mid.add(vec(-c*w,0,-s*w)),tint,hot,1.08);
    g.quad(start,start+1,start+2,start+3)
  }
  const rings=lean?6:9;
  for(let i=0;i<=rings;i++){
    const t=i/rings,r=.0037-.0027*t;
    for(let k=0;k<3;k++){
      const a=k*TAU/3,ix=put(stem(t,r*cos(a),r*sin(a)),twig,t*.31,.47+.69*t);
      if(i){
        const next=k===2?ix-2:ix+1;
        g.quad(ix,next,next-3,ix-3)
      }
    }
  }
  for(let i=0;i<4;i++){
    const a=2.4*i,pos=stem(.16+.125*i);
    blade(pos,pos.clone().add(vec(.143*cos(a),.059+.071*rng(),.143*sin(a))),.009,a+.72,0x598040,.21,.062)
  }
  const count=lean?13:23;
  for(let j=0;j<count;j++){
    const t=j/count,a=j*2.39996+.26*rng(),s=.691+.295*t;
    const d=(.043+.042*rng())*(1.-t*.71),base=stem(s);
    const end=base.clone().add(vec(d*cos(a),.014+.91*d,d*sin(a)));
    blade(base,end,.0019,a+.78,twig,.51);
    const hue=j%4?0xdbb87c:0xdf9357;
    for(let k=0;k<(lean?1:2);k++){
      const at=base.clone().lerp(end,k?.63:1);
      const dir=a+(k?-.63:.13);
      const grain=at.clone().add(vec(.024*cos(dir),.039+.017*rng(),.024*sin(dir)));
      blade(at,grain,.0045,a+1.6,hue,.95);
      if(!lean&&!k)blade(at,grain.lerp(end,-.53),.0014,dir+.32,0xffffbf,1)
    }
  }
  return g.build()
}

function reedBed({stage,light,weather,low,floor,add,painter,obstacles,brush}){
  const rng=random(6962),poses=[],dummy=new T.Object3D(),tint=new T.Color();
  const stems=low?86:151;
  for(let i=0;i<stems;i++){
    const side=i%2?-1:1;
    const x=side*(.805+3.8*rng()**1.59),z=-1.85+5.9*rng();
    // Preserve the open lens corridor to the two landing flowers.
    if(side<0&&x> -1.32&&z>1.91||x>0&&x<1.53&&z>2.46)continue;
    const y=floor(x,z);
    if(y<-.106||obstacles.some(o=>(x-o.x)**2+(z-o.z)**2<o.radius**2*.91))continue;
    const h=.52+rng()*.409;
    for(let j=0;j<(i%3?2:1);j++){
      const ax=x+.081*rng(),az=z+.086*rng(),scale=h*(1.-.18*j);
      dummy.position.set(ax,floor(ax,az)-.042,az);
      dummy.rotation.set(.16*(rng()-.5),rng()*TAU,.18*(rng()-.5));
      dummy.scale.setScalar(scale);dummy.updateMatrix();
      tint.setRGB(.63+.45*rng(),.71+.36*rng(),.56+.21*rng());
      poses.push([dummy.matrix.clone(),tint.clone()])
    }
  }
  const g=panicle(painter,low);
  const material=light.surface(weather.surface({name:'Silberrispen',vertexColors:true,side:T.DoubleSide,soft:false,
    reflection:.16,wet:false,roughness:.82,
    uniforms:{reedBrush:{value:brush}},vertexHeader:'uniform vec4 reedBrush;',
    world:`
      vec2 root=instanceMatrix[3].xz;
      float phase=dot(root,vec2(2.83,-3.14));
      float gust=.17+.068*sin(saltTime*3.1+phase)+.073*cos(1.97*saltTime-phase*.53);
      vec2 reach=root-reedBrush.xy;
      float r=length(reach);
      float press=(1.-smoothstep(.0,reedBrush.z,r))*reedBrush.w;
      vec2 lean=(gust*saltWind.xz+.19*press*reach/max(.028,r))*uv.y*uv.y;
      worldPos.xz+=lean;
      worldPos.y-=.53*dot(lean,lean)+.064*saltWet*uv.y*uv.y;
    `,
    shade:`
      float forwardGlow=pow5(sat(dot(-V,saltSun)));
      float downy=.13+.87*pow(sat(vUV.x),2.);
      color+=base*saltEnergy*vec3(1.,.876,.63)*downy*(.061+.178*forwardGlow)*
        (.37+.63*shadow)*(1.-.86*saltCover);
    `}));
  const bed=add(stage,g,material,poses.length);
  for(const [index,[matrix,color]] of poses.entries()){
    bed.setMatrixAt(index,matrix);
    bed.setColorAt(index,color)
  }
  bed.computeBoundingSphere();bed.boundingSphere.radius+=.54;
  return bed
}

// Small fern fronds root in the damp gaps between stones. Opposite
// pinnae share one arched rachis. The distal pinnae curl towards its tip.
function fern(painter,low){
  const b=painter(),rng=random(925);
  for(let i=0;i<(low?5:7);i++){
    const a=i*2.39996,c=cos(a),s=sin(a),len=.21+.23*rng(),lift=.28+.38*rng();
    const n=low?10:15;
    function put(t,f,d,tint,k){
      const x=len*(t*t*.72+t*.28+f*.42),y=len*(t*lift+.52*sin(Math.PI*t*.96))+f*.24+.21*d;
      return b.add(x*c-d*s,y,x*s+d*c,tint,t,f,k)
    }
    for(let j=0;j<=n;j++){
      const t=j/n,w=.0029-.0022*t;
      const k=put(t,0,-w,0x9caf51,.77);put(t,0,w,0x9caf51,.86);
      if(!j)continue;
      b.quad(k-2,k-1,k+1,k);
      if(j<2||j===n)continue;
      const tint=j%4?0x3c7c40:0x578238;
      for(const sign of [-1,1]){
        const spread=(.073+.028*rng())*Math.pow(sin(Math.PI*t),.78);
        const a=put(t-.04,0,0,tint,.58),u=t-.026;
        put(u,spread*.36,sign*spread*.47,tint,1.11);
        put(u+.051,spread,sign*spread,tint,1.47);
        put(u+.052,spread*.42,sign*spread*.43,tint,.93);
        put(u+.021,spread*.54,sign*spread*.44,0x99a34d,.94);
        for(let l=0;l<4;l++)b.tri(a+l,a+(l+1)%4,a+4)
      }
    }
  }
  return b.build()
}
function ferns({painter,low,light,weather,floor,add,stage}){
  const locations=[[-1.42,2.1,1.39],[-1.32,1.55,1.05],[1.24,2.12,1.18],[1.5,2.21,1.01],
    [-2.7,.24,1.45],[2.12,1.89,1.27],[1.77,.57,1.52],[-.96,.21,.87],[1.06,-.34,1.16],
    [-1.4,-1.7,1.54],[.85,-1.39,1.1],[2.84,-1.37,1.84],[-3.97,1.02,1.46],[-1.27,3.54,1.36],[1.12,3.35,1.62]];
  const mat=light.surface(weather.surface({name:'Wurmfarn',vertexColors:true,side:T.DoubleSide,reflection:.18,
    roughness:.74,soft:false,wet:true,world:`
      float sway=.31+.23*sin(saltTime*2.87+worldPos.x*3.96-worldPos.z*2.17);
      worldPos.xz+=sway*saltWind.xz*uv.x*.08;
    `,
    shade:`
      color+=base*saltEnergy*(.05+.122*pow5(sat(dot(-V,saltSun))))*(.17+.83*shadow);
    `}));
  const mesh=add(stage,fern(painter,low),mat,locations.length),pose=new T.Object3D();
  for(const [i,[x,z,r]] of locations.entries()){
    pose.position.set(x,floor(x,z)-.025,z);
    pose.rotation.y=i*2.4;pose.scale.setScalar(r);pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix)
  }
  light.shadow.cast(mesh);return mesh
}

// Sunlit willow seeds drift in world space. Their apparent size is clamped
// at distance and their energy fades with their projected area.
function seeds({stage,low,light}){
  const n=low?146:346,rng=random(3571),g=stage.own(new T.BufferGeometry());
  const data=new Float32Array(3*n);
  for(let i=0;i<n;i++){
    data[i*3]=rng();data[i*3+1]=rng();data[i*3+2]=rng()
  }
  g.setAttribute('position',new T.BufferAttribute(data,3));
  const size={value:1080},drift={value:new T.Vector2()};
  const material=stage.own(new T.ShaderMaterial({name:'Weidensamen',transparent:true,depthWrite:false,
    uniforms:{...light.uniforms,seedHeight:size,seedDrift:drift},
    vertexShader:`
      uniform vec3 saltSun,saltWind;
      uniform float saltTime,seedHeight;
      uniform vec2 seedDrift;
      varying vec3 vSeed;
      void main(){
        float phase=position.x*11.+position.y*31.;
        vec2 loc=fract(position.xz+seedDrift);
        vec2 edge=min(loc,1.-loc);
        float fill=smoothstep(.0,.08,min(edge.x,edge.y));
        vec3 p=vec3(loc.x*10.-5.,.28+position.y*2.39,loc.y*8.-4.);
        float breeze=min(1.,length(saltWind.xz)*3.);
        p.xz+=breeze*vec2(.03*sin(phase+2.6*saltTime),.13*cos(phase+.67*saltTime));
        p.y+=.179*sin(phase+saltTime*.92);
        vec3 rel=p-cameraPosition;
        float d=max(.001,length(rel));
        vec3 n=rel/d;
        float forward=max(.0,dot(n,saltSun));
        float w=sin(phase+saltTime*(1.+position.z))*.5+.5;
        float lit=.017+.41*pow(forward,9.)+.36*w;
        float diameter=(.0023+.004*position.x)*seedHeight*projectionMatrix[1].y/d;
        gl_PointSize=clamp(diameter,1.66,18.);
        vSeed=vec3(fill*smoothstep(.19,.62,d)*min(1.,diameter/gl_PointSize),lit,phase+saltTime*.87);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform vec3 saltHorizon,saltEnergy;
      uniform float saltRain,saltDay;
      varying vec3 vSeed;
      void main(){
        float c=cos(vSeed.z),s=sin(vSeed.z);
        vec2 p=mat2(c,s,-s,c)*(gl_PointCoord*2.-1.);
        float dist=dot(p,p*vec2(2.2,1.));
        float a=(1.-smoothstep(.0,1.,dist))*vSeed.x*(1.-saltRain)*saltDay;
        vec3 rgb=saltHorizon*.39+saltEnergy*vSeed.y*vec3(1.,1.16,1.51);
        gl_FragColor=vec4(rgb,a*.78);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`}));
  const cloud=new T.Points(g,material);
  cloud.frustumCulled=false;cloud.renderOrder=9040;stage.scene.add(cloud);
  function update(dt,state,height,active){
    cloud.visible=active&&state.day>.31&&state.wind>.01&&state.rain<.91&&state.snow<.32;
    if(!cloud.visible)return;
    const q=drift.value;
    q.x+=dt*state.flow.x*.123;q.x-=Math.floor(q.x);
    q.y+=dt*state.flow.z*.15;q.y-=Math.floor(q.y);
    size.value=height
  }
  return {update}
}
export function growShore(options){
  const beds=[reedBed(options),ferns(options)],dust=seeds(options);
  return {beds,update(dt,state,height,plants,wide){
    for(const bed of beds)bed.visible=plants;
    dust.update(dt,state,height,plants&&wide)
  }}
}

// Mark the shallow rim in world space. Wave normals vanish right at the
// shoreline, avoiding a strip of sky reflected through the bank.
export function shallows(stage,floor,lake,low){
  const n=low?96:192;
  const field=stage.own(new SurfaceContacts({width:n,height:n,min:[-32,-44],max:[32,2],
    name:'Flachwasser',exposure:(x,z)=>(lake-floor(x,z))/.4}));
  return {value:field.texture}
}
export function submerged(g,lake){
  return trimSubmerged(g,lake-.002,[-62.48,-73.48,62.48,-1.22])
}
export function grassShadow(stage,field,shadow,center){
  return stage.own(new VegetationShadows(field,shadow,center,{name:'Ufer · Gräser im Sonnenlicht'}))
}

// The highest water roughness including screen derivatives is bounded by
// sqrt(.229^2 + .19). Wind and shore impulses affect the surface slope.
class ShoreWindow extends WaterWindow{
  fit(camera,wind,impulse){
    const speed=Math.max(1,Math.ceil(Math.hypot(wind.x,wind.z)));
    return super.fit(camera,.87*(.076+.11*speed)+(impulse?.31:0))
  }
}
export function reflectionRows(mirror,lake,front){
  return new ShoreWindow(mirror,{front,maxRoughness:Math.sqrt(.243)})
}

// Trail height ranges from -31 to +6 mm. Add 2 mm at both limits.
export function soilSpan(grid,width){
  return terrainSpan(grid,width,{down:.033,up:.008})
}
