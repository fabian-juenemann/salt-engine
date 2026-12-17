import * as T from 'three';
import {disposeTree} from './lifetime.js';
import {RippleMirror} from './ripple-mirror.js';

export function stripEnvironment({width=256,strips=3,rotation=.48}={}){
  if(!Number.isInteger(width)||width<16||width>2048||width%2||!Number.isInteger(strips)||strips<1||
    strips>64||!Number.isFinite(rotation))throw RangeError('Bad environment dimensions or strip count');
  // Small lat-long light rig for polished materials. No network HDR file.
  const w=width,h=w/2,data=new Uint8Array(w*h*4);
  const bands=new Float64Array(w);
  for(let x=0;x<w;x++)bands[x]=Math.max(0,Math.cos(x/w*2*strips*Math.PI-rotation))**10*.66;
  for(let y=0;y<h;y++){
    const v=y/h,horizon=.47*Math.exp(-300*(v-.59)**2);
    for(let x=0;x<w;x++){
      const i=4*(y*w+x),b=.045+.2*v+bands[x]+horizon;
      data[i]=Math.min(255,b*255);data[i+1]=Math.min(255,b*223);data[i+2]=Math.min(255,(b+.12)*215);data[i+3]=255
    }
  }
  const map=new T.DataTexture(data,w,h);
  map.mapping=T.EquirectangularReflectionMapping;map.magFilter=map.minFilter=T.LinearFilter;map.needsUpdate=true;
  return map
}

export function glowStamp(n=128){
  if(!Number.isInteger(n)||n<4||n>1024)throw RangeError('Bad glow size');
  const a=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=4*(y*n+x),u=Math.abs(2*x+1-n)/n,v=Math.abs(2*y+1-n)/n,d=Math.hypot(u,v);
    a[i]=a[i+1]=a[i+2]=255;
    a[i+3]=255*Math.min(1,Math.max(0,Math.exp(-5*d)-.007+.23*Math.exp(-32*d*d)+.2*Math.exp(-75*v-4*u)))
  }
  const t=new T.DataTexture(a,n,n);t.magFilter=t.minFilter=T.LinearFilter;t.needsUpdate=true;
  return t
}


const color=x=>new T.Color(x);
export function backdropRandom(seed=33){
  if(!Number.isInteger(seed)||seed<0||seed>4294967295)throw RangeError('Bad backdrop seed');
  let x=seed|0;
  return ()=>((x=Math.imul(x,1664525)+1013904223|0)>>>0)/4294967296
}
function noiseTexture(rand){
  const n=256,a=new Uint8Array(n*n);
  for(let i=0;i<a.length;i++)a[i]=rand()*255;
  const t=new T.DataTexture(a,n,n,T.RedFormat);
  t.wrapS=t.wrapT=T.RepeatWrapping;t.magFilter=t.minFilter=T.LinearFilter;t.needsUpdate=true;
  return t
}
const includes=' \n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
const noiseFns=`
uniform sampler2D grain;
uniform float time;
float n(vec2 p){return texture2D(grain,p/256.).r;}
float f(vec2 p){return .52*n(p)+.275*n(2.07*p+19.)+.135*n(4.01*p-9.)+.07*n(8.55*p);}
`;
function sky(scene,e,uniforms){
  const moon=e.moon??{},at=new T.Vector3(...(moon.at??[14,6,-70]));
  const material=new T.ShaderMaterial({
    uniforms:{...uniforms,topColor:{value:color(e.sky??'#051334')},horizon:{value:color(e.horizon??'#427990')},
      moon:{value:at.clone().normalize()},radius:{value:e.moon?(moon.radius??4)/Math.max(1,at.length()):0},
      lightColor:{value:color(moon.color??'#ffeecf')},aurora:{value:e.aurora??0}},
    side:T.BackSide,depthWrite:false,depthTest:true,depthFunc:T.LessEqualDepth,
    vertexShader:`
      varying vec3 direction;
      void main(){
        direction=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w;
      }`,
    fragmentShader:noiseFns+`
      varying vec3 direction;
      uniform vec3 topColor,horizon,moon,lightColor;
      uniform float radius,aurora;
      void main(){
        vec3 d=normalize(direction);
        float h=max(0.,d.y);
        vec2 p=vec2(atan(d.x,-d.z),d.y);
        float dist=length(d-moon);
        float cloud=f(p*vec2(5.,14.)+vec2(time*.013,11.));
        vec3 c=mix(topColor,horizon,exp(-h*12.5)*(.31+.49*cloud));
        c+=mix(vec3(.026,.028,.09),vec3(.11,.065,.09),cloud)*(1.-smoothstep(.02,.85,h));
        if(aurora>0.){
          float ridge=.275+.073*sin(4.2*p.x-.24*time)+.1*(cloud-.5);
          float mask=exp(-abs(h-ridge)*10.)*smoothstep(.01,.19,h);
          float rays=n(vec2(p.x*92.+30.*cloud-time*.35,time*.055));
          float haze=f(vec2(p.x*8.+cloud-time*.14,h*2.7));
          c+=aurora*mask*(.3+.7*rays)*haze*haze*mix(vec3(.04,.76,.61),vec3(.28,.11,.73),smoothstep(.02,.35,h));
        }
        c+=vec3(.075,.064,.1)*pow(max(0.,cloud-.38),1.2);
        if(radius>0.){
          float r=dist/radius;
          c+=lightColor*(.5/(1.+8.*r*r)+.21*exp(-abs(r-1.)*7.));
          if(r<1.016){
            float craters=f(p*87.)*.68+f(p*200.)*.32;
            vec3 disk=lightColor*(.73+.95*craters+.36*sqrt(max(0.,1.-r*r)));
            c=mix(c,disk,1.-smoothstep(.985,1.016,r));
          }
        }
        float mist=smoothstep(.55,.83,cloud)*exp(-h*3.);
        c=mix(c,vec3(.025,.038,.102),.65*mist);
        gl_FragColor=vec4(c,1.);`+includes+'}'
  });
  const shell=new T.Mesh(new T.SphereGeometry(1,32,20),material);
  // Draw at far depth after the normal opaque queue. Covered pixels can
  // fail depth testing before cloud, aurora and moon texture lookups.
  shell.frustumCulled=false;shell.renderOrder=10000;scene.add(shell)
}

function foliage(rand){
  // A cutout for distant tree crowns. Draw it once at load time.
  const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(128,256):globalThis.document?.createElement('canvas');
  if(!canvas)throw Error('Use trees:0 without Canvas 2D');
  canvas.width=128;canvas.height=256;
  const g=canvas.getContext('2d');
  g.fillStyle='#88948c';g.fillRect(61,1,6,255);
  for(let branch=0;branch<176;branch++){
    const side=branch%2?1:-1,y=225-branch*1.25;
    const length=(2+55*(y/220)**.79)*(.61+rand()*.45);
    const value=Math.round(153+rand()*95);
    g.strokeStyle='rgb('+value+','+value+','+value+')';g.lineCap='round';
    g.lineWidth=2+rand()*3;g.beginPath();g.moveTo(64,y);
    for(let i=1;i<=16;i++){
      const d=i/16;
      const x=64+side*d*length,dy=y+length*d*.3+rand()*3;
      g.lineTo(x,dy);g.lineTo(x+side*rand()*5,dy+rand()*12*(1-d*.56));g.moveTo(x,dy)
    }
    g.stroke()
  }
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;return map
}
function cliffMap(rand){
  const n=128,rgba=new Uint8Array(4*n*n);
  for(let i=0;i<rgba.length;i+=4){
    const x=(i/4)%n,y=Math.floor(i/(4*n));
    const b=175+rand()*57+23*Math.sin((x*6+y*23)*Math.PI*2/n+Math.sin(y*.62)*2);
    rgba[i]=rgba[i+1]=rgba[i+2]=b;rgba[i+3]=255
  }
  const map=new T.DataTexture(rgba,n,n);map.wrapS=map.wrapT=T.RepeatWrapping;
  map.generateMipmaps=true;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  return map
}
export function distantTerrain(islands={},rand=backdropRandom(islands.seed??33)){
  const scene=new T.Group(),density=islands.trees??5;
  if(!Number.isInteger(density)||density<0||density>16)throw RangeError('Expected 0 to 16 tree samples');
  const radius=islands.radius??30,height=islands.height??5;
  if(!(radius>0&&height>0&&Number.isFinite(radius+height)))throw RangeError('Expected a positive terrain radius and height');
  const land=color(islands.color??'#344c44'),rock=color('#73695f'),pine=color('#183a32');
  const trees=[],map=cliffMap(rand);
  for(let layer=0;layer<2;layer++){
    const xyz=[],index=[],rgb=[],uv=[],n=layer?597:494,c=new T.Color();
    for(let i=0;i<n;i++){
      const a=i*Math.PI*2/n;
      const r=radius*(1+layer*.6+.083*Math.sin(7*a+.9*layer)+.017*Math.cos(23*a)+rand()*.012);
      const h=height*(.26+.32*layer+.16*Math.sin(9*a+layer)+.12*Math.cos(17*a)+.11*Math.sin(5*a)
        +.042*Math.sin(32*a)+.025*Math.cos(67*a)+.018*Math.sin(89*a)+.064*rand());
      const x=Math.cos(a)*r,z=Math.sin(a)*r;
      const steep=.5+.24*Math.cos(19*a+layer)+.18*Math.sin(43*a)+.08*rand();
      for(let j=0;j<4;j++){
        const d=[1.11,1.055-.028*steep,.95+.064*steep,.91][j];
        const rise=[h,h*(.74-.22*steep),h*(.09+.18*rand()),-2][j];
        xyz.push(x*d,rise,z*d);uv.push(i*23/n,rise*.14);
        c.copy(land).lerp(rock,steep*(j===1?.96:.44)).multiplyScalar((.52+.5*rand())*(j===3?.3:1));
        rgb.push(c.r,c.g,c.b);
        if(j<3){
          const k=i*4+j,b=(i+1)%n*4+j;
          index.push(k,b,k+1,b,b+1,k+1)
        }
      }
      if(!layer&&h>.1&&steep<.93){
        for(let j=0;j<density;j++){
          const d=rand()*.143;
          trees.push([x*(1.11-d)+rand()*.3,h*(.96-5.8*d),z*(1.11-d),(.24+rand()**1.3*.88)*Math.min(1.6,height/4)])
        }
      }
    }
    const geo=new T.BufferGeometry();
    geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
    geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3));geo.setIndex(index);geo.computeVertexNormals();
    const mat=new T.MeshStandardMaterial({map,bumpMap:map,bumpScale:.21,vertexColors:true,side:T.DoubleSide,roughness:.94});
    scene.add(new T.Mesh(geo,mat))
  }
  if(!trees.length)return scene;
  const canopy=foliage(rand);
  const forest=new T.InstancedMesh(new T.PlaneGeometry(1,1),
    new T.MeshBasicMaterial({map:canopy,alphaTest:.39,alphaToCoverage:true,side:T.DoubleSide}),trees.length);
  const o=new T.Object3D(),c=new T.Color();let i=0;
  for(const [x,y,z,h] of trees){
    o.scale.set(h*(.4+.22*rand()),h,1);
    o.rotation.set(0,Math.atan2(x,z)+(rand()-.5)*.8,(rand()-.5)*.14);
    o.position.set(x,y+.31*h,z);o.updateMatrix();
    c.copy(pine).lerp(land,rand()*.6).multiplyScalar(.75+rand()*1.04);
    forest.setMatrixAt(i,o.matrix);forest.setColorAt(i++,c)
  }
  scene.add(forest);
  return scene
}

export function skyPoints({kind:style='stars',count=512,seed=33,color:tint='#ffffff'}={},rand=backdropRandom(seed)){
  const kind=['stars','dust','burst'].indexOf(style),clock={value:0};
  if(kind<0||!Number.isInteger(count)||count<1||count>65536)throw RangeError('Bad sky point type or count');
  const g=new T.BufferGeometry(),pos=new Float32Array(count*3),info=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    const a=rand()*Math.PI*2,y=rand(),r=Math.sqrt(1-y*y);
    const j=i*3;
    if(!kind){pos[j]=Math.cos(a)*r*250;pos[j+1]=y*250;pos[j+2]=Math.sin(a)*r*250}
    else if(kind===2){pos[j]=Math.cos(a)*r*(.8+rand());pos[j+1]=y*2.45-.25;pos[j+2]=Math.sin(a)*r*(.8+rand())}
    else{pos[j]=(rand()-.5)*17;pos[j+1]=y*6.6;pos[j+2]=(rand()-.5)*14}
    info[j]=rand();info[j+1]=rand();info[j+2]=rand()
  }
  g.setAttribute('position',new T.BufferAttribute(pos,3));
  g.setAttribute('info',new T.BufferAttribute(info,3));
  const m=new T.ShaderMaterial({
    uniforms:{time:clock,tint:{value:color(tint)},mode:{value:kind}},
    depthWrite:false,transparent:true,blending:T.AdditiveBlending,
    vertexShader:`
      attribute vec3 info;
      uniform float time, mode;
      uniform vec3 tint;
      varying vec3 c;
      void main(){
        vec3 p=position;
        float twinkle=.63+.37*sin(time*(.6+info.y*1.3)+info.x*52.);
        c=tint*twinkle;
        if(mode<.5){
          p+=cameraPosition;
          c*=smoothstep(8.,60.,position.y);
          gl_PointSize=1.1+info.z*info.z*2.2;
        }else if(mode<1.5){
          p+=.28*sin(p.yzx*2.+time*vec3(.33,.56,.4));
          c=mix(tint,vec3(.09,.66,.97),step(.7,info.x))*twinkle*.8;
          gl_PointSize=clamp(54.*info.z/length(cameraPosition-p),1.,9.);
        }else{
          float age=time*(.75+.48*info.x);
          p=p*(1.-exp(-age*2.5))*1.6;
          p.y-=age*age*.62;
          gl_PointSize=2.+info.x*7.;
          c*=max(0.,1.-age*.5);
        }
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec3 c;
      void main(){
        float d=length(gl_PointCoord-.5)*2.;
        gl_FragColor=vec4(c,1.-smoothstep(.06,1.,d));
      }`
  });
  const cloud=new T.Points(g,m);
  cloud.frustumCulled=false;cloud.renderOrder=4;
  return cloud
}

// One group owns the sky, terrain and point buffers. The optional planar
// surface owns its own target and borrows the sky's single-channel noise.
export class SceneBackdrop{
  constructor(scene,options={}){
    if(!scene?.isScene)throw TypeError('Expected a Three scene');
    const {seed=33,stars=0,dust=0,capacity=8,burstSize=164}=options;
    const valid=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
    if(!valid(stars,0,65536)||!valid(dust,0,65536)||
      !valid(capacity,0,64)||!valid(burstSize,1,8192)||capacity*burstSize>131072)
      throw RangeError('Bad backdrop seed or particle budget');
    const {aurora=0,density=.018,moon}=options;
    const at=moon?.at,radius=moon?.radius??4;
    if(!Number.isFinite(aurora)||aurora<0||!Number.isFinite(density)||density<0||
       !Number.isFinite(radius)||radius<0||at&&!(at.length===3&&[at[0],at[1],at[2]].every(Number.isFinite)))
      throw RangeError('Bad aurora, fog density or moon');
    const group=this.group=new T.Group(),rand=this.random=backdropRandom(seed);
    this.scene=scene;this.disposed=false;this.capacity=capacity;this.burstSize=burstSize;
    this.pool=[];this.fields=[];this.previousFog=scene.fog;
    const time=this.clock={value:0},grain=noiseTexture(rand);
    try{
      sky(group,options,{time,grain:{value:grain}});
      if(options.islands)group.add(distantTerrain(options.islands,options.islands.seed===undefined?rand:undefined));
      if(stars)this.fields.push(skyPoints({kind:'stars',count:stars,color:'#dfeaff'},rand));
      if(dust)this.fields.push(skyPoints({kind:'dust',count:dust,color:'#ffb44c'},rand));
      for(const field of this.fields)group.add(field);
      if(options.water)this.water=new RippleMirror({...options.water,grain});
      if(options.fog!==false)scene.fog=this.fog=new T.FogExp2(options.fog??'#526485',options.density??.018);
      scene.add(group);if(this.water)scene.add(this.water.mesh)
    }catch(error){this.dispose();throw error}
  }
  burst(position,tint='#ffbb66',time=this.clock.value){
    if(this.disposed||!this.capacity)return false;
    if(!position?.isVector3||!Number.isFinite(time))throw TypeError('Expected Vector3 and finite burst time');
    let slot=this.pool.find(entry=>!entry.cloud.visible);
    if(!slot){
      if(this.pool.length===this.capacity)slot=this.pool.reduce((a,b)=>a.start<=b.start?a:b);
      else{
        const cloud=skyPoints({kind:'burst',count:this.burstSize},this.random);
        this.group.add(cloud);slot={cloud,start:time};this.pool.push(slot)
      }
    }
    const cloud=slot.cloud;slot.start=time;
    cloud.position.copy(position);cloud.visible=true;
    cloud.material.uniforms.tint.value.set(tint);cloud.material.uniforms.time.value=0;
    this.water?.invalidate();return true
  }
  pass(renderer,camera,seconds,animated=true){
    if(this.disposed)return false;
    if(!Number.isFinite(seconds))throw RangeError('Expected finite seconds');
    this.clock.value=seconds;
    for(const field of this.fields)field.material.uniforms.time.value=seconds;
    for(const {cloud,start} of this.pool)if(cloud.visible){
      const age=seconds-start;
      cloud.visible=age>=0&&age<=2.8;
      if(!cloud.visible&&!animated)this.invalidate();
      cloud.material.uniforms.time.value=age;animated||=cloud.visible
    }
    return this.water?.update(renderer,this.scene,camera,seconds,animated)??false
  }
  invalidate(){this.water?.invalidate()}
  reset(){for(const {cloud} of this.pool)cloud.visible=false;this.invalidate()}
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.water?.dispose();disposeTree(this.group);this.group.clear();
    this.pool.length=this.fields.length=0;
    if(this.fog&&this.scene.fog===this.fog)this.scene.fog=this.previousFog
  }
}
