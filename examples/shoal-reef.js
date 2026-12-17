import {
  BufferGeometry,DoubleSide,Float32BufferAttribute,Mesh,PlaneGeometry,
  ShaderMaterial,Vector2
} from 'three';
import {ImageBank,mipBytes} from '../engine/image-bank.js';
import {bed} from './shoal-water.js';
import {random,TAU} from '../engine/math.js';

const height=(x,z)=>bed+.107+.046*Math.cos(.92*x+.5*z)+.039*Math.sin(1.37*z+.59*x);

// Keep the existing single reef batch. Stagger its height, wind and gaps so
// the rock ledges break into a sand channel at the centre of the shoal.
function shelves(){
  const p=[],traits=[],faces=[],rng=random(537);
  function vertex(x,y,z,kind,seed){
    traits.push(kind,seed);return p.push(x,y,z)/3-1
  }
  function rock(x,z,radius,h){
    const seed=rng(),k=height(x,z)-.13;
    for(let i=0;i<7;i++)for(let j=0;j<14;j++){
      const a=j*TAU/14,t=i/6,r=radius*(.89+.22*rng())*Math.sqrt(1-t*t);
      const n=vertex(x+.16*t+Math.cos(a)*r*1.14,k+h*t*(1+(.5-rng())*.32*(1-t)),z+Math.sin(a)*r,-1,seed);
      if(i){
        const m=j===13?n-13:n+1;
        faces.push(n-14,n,m,m,m-14,n-14)
      }
    }
  }
  function blade(x,y,z,h,a){
    const sx=Math.sin(a),sz=Math.cos(a),seed=rng(),reach=(.16+.38*rng())*h;
    for(let j=0;j<=6;j++){
      const t=j/6,dx=.12*Math.sin(5.36*t+seed*3.1)*t,w=.022*h*(1-t**4)+.0001;
      const X=x+reach*sx*t*t+dx,Z=z+reach*sz*t*t;
      const n=vertex(X-w*sz,y+t*h,Z+w*sx,t,seed);
      vertex(X+w*sz,y+t*h,Z-w*sx,t,seed);
      if(j)faces.push(n-2,n-1,n,n-1,n+1,n)
    }
  }
  for(let i=0;i<52;i++){
    const a=TAU*(i+rng()*.78)/52,r=8.74+4*rng(),x=r*Math.sin(a),z=r*Math.cos(a);
    const h=(.38+.96*rng())*(1.56+.86*Math.sin(a*7)+.63*Math.cos(a*2));
    rock(x,z,.81+.67*h,h);
    for(let k=0;k<3;k++)rock(x+2*rng()-1,z+2*rng()-1,.31+.74*rng(),h*(.21+.53*rng()));
    for(let k=0;k<17;k++)blade(x+rng()-.5,height(x,z)-.22+h*.85,z+rng()-.5,.36+1.33*rng(),TAU*rng());
    if(i%3===0)for(let k=0;k<16;k++){
      const bx=x*.67+rng()-.5,bz=z*.67+rng()-.5;
      blade(bx,height(bx,bz)-.055,bz,.21+.89*rng(),TAU*rng())
    }
  }
  const geo=new BufferGeometry();
  geo.setIndex(faces);geo.setAttribute('position',new Float32BufferAttribute(p,3));
  geo.setAttribute('trait',new Float32BufferAttribute(traits,2));geo.computeVertexNormals();
  return geo
}

const vertex=`
#ifndef SAND
  attribute vec2 trait;
  varying vec2 vStyle;
#endif
varying vec3 vPoint,vNormal;
uniform float saltWindTime;
void main(){
  vec3 p=position;
  #ifndef SAND
    if(trait.x>0.){
      float phase=saltWindTime*.92+.61*p.x+trait.y;
      p.x+=.26*trait.x*trait.x*sin(phase+.96*trait.x);
      p.z+=.13*trait.x*cos(phase-.54*trait.x);
    }
    vStyle=trait;
  #endif
  vPoint=p;vNormal=normal;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;
const fragment=`
varying vec3 vPoint,vNormal;
#ifndef SAND
  varying vec2 vStyle;
#endif
uniform sampler2D sImage;
uniform float sMapped;
void main(){
  vec3 n=vNormal*inversesqrt(max(.0001,dot(vNormal,vNormal)));
  vec3 eye=vPoint-cameraPosition;
  float d=length(eye);
  float night=saltDiveNight;
  vec3 tint;
  float diffuse;
  #ifdef SAND
    vec2 p=vPoint.xz;
    float swell=16.*p.x+5.7*p.y+3.*sin(1.4*p.y+.4*p.x)+.44*sin(3.21*p.x);
    n=normalize(n+vec3(.113,.0,.061)*sin(swell));
    vec3 sand=texture2D(sImage,p*.144).rgb;
    float grain=texture2D(saltWindMap,p*.39).b;
    tint=mix(vec3(.39,.34,.25),sand*vec3(2.1,2.4,2.6),sMapped);
    tint*=.78+.36*grain+.074*cos(swell);
    diffuse=max(.0,dot(n,saltUL));
  #else
    vec2 p=vPoint.xz+vPoint.y*vec2(.73,.65);
    vec3 mineral=texture2D(sImage,p*.45).rgb;
    float grain=texture2D(saltWindMap,p*.24).b;
    vec3 rock=mix(vec3(.17,.142,.12),mineral*vec3(.65,1.21,1.2),sMapped);
    rock*=.62+.54*grain+.26*vStyle.y;
    vec3 leaf=mix(vec3(.006,.034,.021),vec3(.21,.32,.067),vStyle.x*(.47+.53*vStyle.y));
    tint=vStyle.x<0.?rock:leaf;
    diffuse=vStyle.x<0.?max(.0,dot(n,saltUL)):.27+.65*abs(dot(n,saltUL));
  #endif
  vec3 beam=saltBottomLight(vPoint,n);
  vec3 ambient=vec3(.066,.17,.24)*(.73+.28*n.y)*(1.-.91*night);
  vec3 c=tint*(ambient+.38*beam*diffuse);
  c=saltBottomMedium(c,vPoint);
  c=mix(c,saltUFill,smoothstep(14.,21.,d));
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function reef(stage,water,media,mobile){
  const n=84,sand=new PlaneGeometry(42,42,n,n).rotateX(-Math.PI*.5);
  const a=sand.attributes.position;
  for(let i=0;i<a.count;i++)a.setY(i,height(a.getX(i),a.getZ(i)));
  sand.deleteAttribute('uv');sand.computeVertexNormals();
  const texel=mobile?256:512,ready=new Vector2(),items=[],leases=[];
  const bank=media?new ImageBank({bytes:2*mipBytes(texel,texel)}):null;
  let closed=false;
  async function load(file,index){
    const lease=bank.acquire('../materials/'+file,{width:texel,wrapX:true,wrapY:true});
    leases.push(lease);
    const texture=await lease.ready;
    if(closed)return;
    const u=items[index].material.uniforms;
    u.sImage.value=texture;ready.setComponent(index,1)
  }
  for(const [index,geo] of [sand,shelves()].entries()){
    const material=stage.own(new ShaderMaterial({
      name:index?'Reef ledges':'Sand ripples',side:DoubleSide,defines:index?{}:{SAND:1},
      uniforms:{...water.surface.receiver.uniforms,sImage:{value:water.map},sMapped:{value:0}},
      vertexShader:vertex,fragmentShader:water.surface.receiver.header+fragment
    }));
    const item=new Mesh(stage.own(geo),material);
    item.layers.enable(2);stage.scene.add(item);items.push(item);
    if(index)water.shade?.cast(item)
  }
  const pending=bank?
    Promise.allSettled(['coast_sand_01-color.webp','coral_ground_02-color.jpg'].map(load)):Promise.resolve([]);
  return {
    items,pending,
    get bytes(){return bank?.report().used??0},
    update(dt,cut){
      for(let i=0;i<2;i++){
        const gain=items[i].material.uniforms.sMapped;
        if(ready.getComponent(i))gain.value=cut?1:Math.min(1,gain.value+dt*2.7)
      }
    },
    dispose(){
      if(closed)return;
      closed=true;
      for(const lease of leases)lease.release();
      leases.length=0;bank?.dispose()
    }
  }
}
