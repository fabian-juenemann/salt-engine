import {
  BoxGeometry, BufferAttribute,
  CylinderGeometry, DataTexture, Group, IcosahedronGeometry,
  LinearFilter, LinearMipmapLinearFilter, Mesh,
  RepeatWrapping, RGBAFormat, ShaderMaterial,
  TorusGeometry, Vector3
} from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {lampHalos,lampShafts} from '../engine/lamp-batch.js';
import {GeometryBatch,indexTemplate} from '../engine/geometry-batch.js';
import {gateWidth,archBase} from './portal-layout.js';

const pi=Math.PI, turn=pi*2, sin=Math.sin, cos=Math.cos;
const vec=(x=0,y=0,z=0)=>new Vector3(x,y,z);
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
function random(seed){
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216
}

// Only geometry that is not already indexed gets a fresh UV chart.
const shapes=new Map(),point=vec();
function template(raw){
  const indexed=indexTemplate(raw);
  if(indexed!==raw)raw.dispose();
  return indexed
}
function shape(name,create){
  if(!shapes.has(name))shapes.set(name,template(create()));
  return shapes.get(name)
}
// Intersect a rounded core with a few fault planes, then chip the exposed
// ridges. Recompute weighted normals on the indexed mesh. A continuous
// stereographic chart preserves the rock photograph across the upper cap.
function boulder(seed,detail){
  const g=template(new IcosahedronGeometry(1,detail));
  const p=g.attributes.position,uv=new BufferAttribute(new Float32Array(p.count*2),2);
  const rng=random(seed*260813+187),planes=[];
  for(let i=0;i<6;i++){
    const a=turn*(i+.315*rng())/6;
    planes.push(vec(sin(a),.6*rng()-.28,cos(a)).normalize().multiplyScalar(1.02+.46*rng()))
  }
  planes.push(vec(rng()*.52-.26,1.14+.27*rng(),rng()*.52-.26));
  for(let i=0;i<p.count;i++){
    point.fromBufferAttribute(p,i);
    let inverse=.932;
    for(const n of planes)inverse=Math.max(inverse,n.dot(point));
    const {x,y,z}=point,k=2/(1+Math.max(-.42,y));
    uv.setXY(i,k*x,k*z);
    const reach=(1+.043*sin(11*x+4*y+seed)*cos(14*z-4*y))/inverse;
    point.multiplyScalar(reach).toArray(p.array,i*3)
  }
  g.setAttribute('uv',uv);g.userData.boulder=true;g.computeVertexNormals();
  return g
}
class Batch extends GeometryBatch{
  constructor(mode=''){
    super({uv:mode?(out,p,n,g,id,w,h,d)=>this.project(out,p,n,g,id,w,h,d):undefined});
    this.mode=mode
  }
  project(out,p,n,g,id,w,h,d){
    const mode=this.mode;
    if(mode==='cliff'&&g?.userData.boulder){
      const uv=g.attributes.uv;
      out.set(uv.getX(id)*.42*w,uv.getY(id)*.42*d);return
    }
    if(g?.type==='CylinderGeometry'&&g.attributes.uv&&Math.abs(g.attributes.normal.getY(id))<.96){
      const uv=g.attributes.uv;
      const scale=mode==='post'?1.76:1.04;
      out.set(uv.getX(id)*turn*w*scale,uv.getY(id)*h*scale);return
    }
    const a=Math.abs(n.x),b=Math.abs(n.y),c=Math.abs(n.z);
    const top=b>Math.max(a,c);
    const u=top||c>a?p.x:p.z,v=top?-p.z:p.y;
    if(mode==='sail'){
      out.set(p.x*3.6,p.y*3.6)
    }else if(mode==='deck'){
      // Thirteen photographed planks per repeat. Preserve a matching joint
      // at each physical edge, while staggering end grain along the pier.
      out.set(p.x*.395+this.shift,(.5+(top?-p.z:p.y)*5)/13)
    }else if(mode==='post'&&top){
      out.set(p.z*1.73,p.x*1.68)
    }else{
      const k=mode==='post'?1.55:mode==='wall'?.372:mode==='marble'?.53:
        mode==='cliff'?.41:mode==='stone'?.872:1.14;
      out.set(u*k,v*k)
    }
  }
  add(g,color,x,y,z,w=1,h=1,d=1,rx=0,ry=0,rz=0){
    if(this.mode==='deck')this.shift=sin(z*168.74)*.52;
    return super.add(g,color,x,y,z,w,h,d,rx,ry,rz)
  }
  box(color,x,y,z,w,h,d,rx,ry,rz){
    return this.add(shape('box',()=>new BoxGeometry()),color,x,y,z,w,h,d,rx,ry,rz)
  }
  soft(color,x,y,z,w,h,d,r=.023,rx,ry,rz){
    const key=['soft',w,h,d,r].join('|');
    return this.add(shape(key,()=>new RoundedBoxGeometry(w,h,d,1,r)),color,x,y,z,1,1,1,rx,ry,rz)
  }
  oval(color,x,y,z,w,h,d,rx,ry,rz,detail=0){
    return this.add(shape('oval'+detail,()=>new IcosahedronGeometry(1,detail)),color,x,y,z,w,h,d,rx,ry,rz)
  }
  rock(color,x,y,z,w,h,d,rx,ry,rz,detail=1){
    const seed=Math.floor(x*13+z*29)&7;
    const g=shape('rock'+detail+'|'+seed,()=>boulder(seed,detail));
    return this.add(g,color,x,y,z,w,h,d,rx,ry,rz)
  }
  post(color,x,y,z,r,h,ratio=1,sides=20,rx,ry,rz){
    const g=shape('post'+ratio+':'+sides,()=>new CylinderGeometry(ratio,1,1,sides));
    return this.add(g,color,x,y,z,r,h,r,rx,ry,rz)
  }
  link(color,a,b,r,taper=1,n=7){
    const g=shape('post'+taper+':'+n,()=>new CylinderGeometry(taper,1,1,n));
    return super.link(g,color,a,b,r)
  }
  ring(color,x,y,z,r,t,rx=0,ry=0,rz=0,n=48){
    const k=t/r,g=shape('ring'+n+':'+k,()=>new TorusGeometry(1,k,6,n));
    return this.add(g,color,x,y,z,r,r,r,rx,ry,rz)
  }
  quad(c,a,b,d,e){
    return this.triangle(c,a,b,d).triangle(c,d,e,a)
  }
  mesh(parent,material,shade=true){
    const mesh=new Mesh(this.geometry(),material);
    mesh.castShadow=mesh.receiveShadow=shade;parent.add(mesh);
    return mesh
  }
}

function grain(){
  const size=256,n=size*size,seed=random(280),tex=new Uint8Array(n*4);
  const buffer=new Float32Array(n);
  for(let step=2;step<=size;step*=2){
    const layer=Float32Array.from({length:step*step},()=>seed()-.5);
    const w=1.65/Math.sqrt(step),stride=step/size;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const u=x*stride,v=y*stride,i=u|0,j=v|0,a=u-i,b=v-j;
      const i1=(i+1)%step,j1=(j+1)%step;
      buffer[x+size*y]+=w*((1-b)*((1-a)*layer[i+j*step]+a*layer[i1+j*step])+
        b*((1-a)*layer[i+j1*step]+a*layer[i1+j1*step]))
    }
  }
  for(let i=0;i<n;i++){
    tex[i*4]=clamp(128+buffer[i]*198,0,255);
    tex[i*4+1]=seed()*255;
    tex[i*4+2]=seed()<.047?seed()*254:0;
    tex[i*4+3]=255
  }
  const map=new DataTexture(tex,size,size,RGBAFormat);
  map.wrapS=map.wrapT=RepeatWrapping;map.generateMipmaps=true;
  map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;map.needsUpdate=true;
  return map
}

export {pi,turn,sin,cos,vec,clamp,random,Batch,grain};
export function clearShapes(){
  for(const geo of shapes.values())geo.dispose();
  shapes.clear()
}
export const width=gateWidth,edge=width*.5,shoulder=archBase,height=shoulder+edge;
export const bone=0xefd2a1, rust=0xb55530, teak=0x85432e, teal=0x19555b;
export const bronze=0x653724, brass=0xd69949, navy=0x10333d;

// Lantern placement and the lighthouse sweep belong to these rooms.
export function flares(parent,lights){
  const mesh=lampHalos(lights);
  parent.add(mesh);
  return mesh.material.uniforms.gain
}
export function shafts(room,noise,lamps){
  room.scene.add(lampShafts(lamps,{noise,time:room.time,sweep:room.sea?[.41,-.67]:undefined}))
}

export function kernel(scene,noise){
  const ball=new Group(),b=new Batch();
  scene.add(ball);
  const time={value:0},heat={value:1},room={value:null},key={value:vec()};
  const common={time,heat,room,key,noise:{value:noise}};
  const glass=`
    uniform samplerCube room;
    uniform sampler2D noise;
    uniform float time,heat;
    uniform vec3 key;
    vec3 shoulder(vec3 value){
      float hot=max(value.r,max(value.g,value.b));
      if(hot>.71)value*=(.71+.29*(1.-exp(-3.448*(hot-.71))))/hot;
      return value;
    }
  `;
  const plasma=new ShaderMaterial({
    uniforms:common,
    vertexShader:`
      varying vec3 p,n,eye;
      void main(){
        p=position;
        n=mat3(modelMatrix)*normal;
        vec4 v=modelMatrix*vec4(position,1.);
        eye=cameraPosition-v.xyz;
        gl_Position=projectionMatrix*viewMatrix*v;
      }
    `,
    fragmentShader:glass+`
      varying vec3 p,n,eye;
      void main(){
        vec3 N=normalize(n),V=normalize(eye);
        float face=clamp(dot(N,V),0.,1.);
        vec3 R=reflect(-V,N),T=refract(-V,N,.676);
        float fresnel=.041+.959*pow(1.-face,5.);
        // Bent rays pass three sheets of moving filaments inside amber glass.
        // Circumferential attenuation leaves a cooler reflective edge.
        float depth=dot(-T,N);
        vec3 a=N+T*(.61*depth),b=N+T*(1.12*depth),c=N+T*(1.61*depth);
        float fold=texture2D(noise,vec2(b.x,b.y+b.z*.47)*.34+vec2(.007,-.048)*time).r;
        vec3 wisp=texture2D(noise,vec2(a.x+a.z*.72,a.y)*.882+vec2(.034,-.037)*time+fold*.217).rgb;
        float back=texture2D(noise,vec2(c.z,c.y-c.x)*.784+vec2(.014,-.023)*time+wisp.r*.18).r;
        float arc=sin(21.*fold+4.3*back+5.9*wisp.r);
        vec3 fluid=mix(vec3(.412,.027,.005),vec3(1.46,.673,.118),wisp.r);
        fluid=mix(fluid,vec3(1.,.876,.523),smoothstep(.48,.86,fold+.29*back)*(.78+.18*arc));
        fluid+=vec3(.592,.437,.223)*smoothstep(.86,.99,arc)*(.33+.67*back);
        fluid+=vec3(.73,.58,.34)*pow(face,6.);
        vec3 env=textureCube(room,R,.61).rgb;
        vec3 polished=mix(fluid*heat*(.19+.81*pow(face,.68)),env,.031+.94*fresnel);
        polished+=vec3(1.,.91,.73)*pow(max(0.,dot(R,key)),122.);
        polished+=env*(.064+.49*pow(1.-face,2.));
        gl_FragColor=vec4(shoulder(polished),1.);
        #include <colorspace_fragment>
      }
    `
  });
  const shell=new Mesh(new IcosahedronGeometry(.194,8),plasma);ball.add(shell);
  // A pierced astrolabe. The core stays fixed inside two inclined brass orbits.
  for(const sign of [-1,1]){
    b.ring(bronze,0,0,0,.207,.007,pi*.5+sign*.17,0,.23,80);
    b.ring(brass,0,0,0,.211,.005,pi*.5+sign*.17,0,.23,80);
    b.post(bronze,0,sign*.204,0,.059,.022,1,32);
    b.post(brass,0,sign*.214,0,.043,.012,.88,32)
  }
  for(let i=0;i<6;i++)b.ring(i%2?brass:0xffd890,0,0,0,.202,.005,0,i*pi/6,0,64);
  for(let i=0;i<48;i++){
    const a=turn*i/48;
    b.oval(i%4?brass:bone,.218*sin(a),.004,.218*cos(a),.006,i%4?.008:.017,.006)
  }
  b.ring(brass,0,0,0,.218,.009,pi/2,0,0,96);
  const metal=new ShaderMaterial({
    vertexColors:true,uniforms:common,
    vertexShader:`
      varying vec3 n,tone,v,p;
      void main(){
        vec4 pos=modelMatrix*vec4(position,1.);
        n=mat3(modelMatrix)*normal;
        v=cameraPosition-pos.xyz;tone=color;p=position;
        gl_Position=projectionMatrix*viewMatrix*pos;
      }`,
    fragmentShader:glass+`
      varying vec3 n,tone,v,p;
      void main(){
        vec3 N=normalize(n),V=normalize(v);
        vec3 R=reflect(-V,N),env=textureCube(room,R,1.71).rgb;
        float rub=texture2D(noise,p.xy*6.4+p.z*2.7).r;
        // Widen the sub-pixel highlight as the polished brass recedes.
        // Match the footprint filter used on ordinary Salt surfaces.
        vec3 dx=dFdx(N),dy=dFdy(N);
        float exponent=93./(1.+23.*min(.26,max(dot(dx,dx),dot(dy,dy))));
        float keyGlint=pow(max(0.,dot(R,key)),exponent)*(exponent/93.);
        float inside=max(0.,dot(N,-normalize(p)));
        float edge=pow(1.-max(0.,dot(V,N)),4.);
        vec3 gold=mix(tone,vec3(.91,.789,.57),.086+.336*edge);
        vec3 value=gold*(.117+(env*2.47+keyGlint*1.63)*(.58+rub*.63));
        value+=gold*vec3(1.,.62,.24)*heat*(inside+.128);
        gl_FragColor=vec4(shoulder(value),1.);
        #include <colorspace_fragment>
      }`
  });
  const cage=b.mesh(ball,metal,false);
  const flare=flares(ball,[[0,0,.0,1,.32,.022,.59]]);
  return {ball,shell,animate(t,held,world){
    room.value=world.probe.uniforms.saltLocal.value;
    key.value.copy(world.rig.uniforms.saltSun.value);
    time.value=t;cage.rotation.y=t*.267;
    heat.value=1+.082*sin(t*2.7);flare.value=(held?.197:.462)*heat.value
  }}
}
