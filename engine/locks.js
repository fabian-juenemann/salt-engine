import {Vector2,Vector3,InstancedBufferAttribute,InstancedInterleavedBuffer,
        InterleavedBufferAttribute,Data3DTexture,RedFormat,LinearFilter} from 'three';
import {Fibres} from './fibres.js';

const sq=x=>x*x;
// Deposit projected fibre area into a 4 mm lattice in local space. Integrate
// this field in the shader so that self-shadowing follows both studio lights.
function opacityVolume(min){
  const X=min.x*250,Y=min.y*250,Z=min.z*250;
  const density=new Uint8Array(64*64*64);
  const texture=new Data3DTexture(density,64,64,64);
  texture.format=RedFormat;
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.needsUpdate=true;
  const stamp=(i,d)=>{if(d>=.5)density[i]=Math.min(255,density[i]+d+.5)};
  function deposit(x,y,z,mass){
    if(mass<.5)return;
    x=x*.25-(X+.5);y=y*.25-(Y+.5);z=z*.25-(Z+.5);
    if(x<0||y<0||z<0||x>=63||y>=63||z>=63)return;
    const i=(x|0)+64*(y|0)+4096*(z|0);
    x-=x|0;y-=y|0;z-=z|0;
    const a=mass*(1-x),b=mass*x;
    const u=(1-y)*(1-z),v=y*(1-z),s=(1-y)*z,t=y*z;
    stamp(i,a*u);stamp(i+1,b*u);stamp(i+64,a*v);stamp(i+65,b*v);
    stamp(i+4096,a*s);stamp(i+4097,b*s);stamp(i+4160,a*t);stamp(i+4161,b*t)
  }
  return {texture,deposit}
}

// Bake a broad contact term from the local fibre volume into the sparse
// surface vertices. Three taps across a widening cone soften the contribution
// of overhanging locks. Exclude sensitive regions with accept.
function contact(g,texture,min,accept){
  const dx=min.x*250,dy=min.y*250,dz=min.z*250;
  const {position,normal,hairMask}=g.attributes;
  if(!(hairMask?.array instanceof Uint8Array)||!hairMask.normalized||hairMask.itemSize!==1||
    hairMask.isInterleavedBufferAttribute||position?.itemSize!==3||normal?.itemSize!==3||
    hairMask.count!==position.count||normal.count!==position.count||accept&&typeof accept!=='function')
    throw TypeError('Expected normalized byte hairMask and matching surface attributes');
  const mask=hairMask.array;
  const density=texture.image.data;
  const sample=(x,y,z)=>{
    const i=Math.floor(x*.25-dx),j=Math.floor(y*.25-dy),k=Math.floor(z*.25-dz);
    return i<0||j<0||k<0||i>63||j>63||k>63?0:density[i+64*j+4096*k]
  };
  const n=new Vector3();
  for(let i=0;i<mask.length;i++){
    if(mask[i]===255)continue;
    const x=position.getX(i)*1000,y=position.getY(i)*1000,z=position.getZ(i)*1000;
    if(accept&&!accept(i))continue;
    n.fromBufferAttribute(normal,i).normalize();
    let sum=0;
    for(let d=3;d<29;d=d*1.52+1){
      const X=x+d*n.x,Y=y+d*(n.y+.41),Z=z+d*n.z;
      const a=.39*d*n.z,b=.39*d*n.x;
      sum+=2*sample(X,Y,Z)+sample(X-a,Y,Z+b)+sample(X+a,Y,Z-b)
    }
    const occlusion=.19*(1-Math.exp(-sum*.00075));
    mask[i]+=Math.round((255-mask[i])*occlusion)
  }
  hairMask.needsUpdate=true
}

// Store the final byte layout immediately. Only the height bucket and
// destination are temporary. Cycle swaps keep a full layer in one buffer.
function guideBook(count,origin){
  const data=new Int16Array(count*16),outward=new Int8Array(count*3),style=new Uint8Array(count*4);
  const bins=new Uint8Array(count),offsets=new Uint32Array(64);
  const f=Math.fround;
  function put(p,x,y,z,w){
    data[p]=Math.round(x*262144);data[p+1]=Math.round(y*262144);
    data[p+2]=Math.round(z*262144);data[p+3]=w<0?w-.5:w+.5
  }
  function record(i,r,A,B,C,N,unit,width,wave,turn,tone,phase,edge,fine,variation){
    const p=i*3,q=i*4,t=i*16;
    const ax=f(A.x*unit),ay=f(A.y*unit),az=f(A.z*unit);
    const bx=f(B.x*unit),by=f(B.y*unit),bz=f(B.z*unit);
    const cx=f(C.x*unit),cy=f(C.y*unit),cz=f(C.z*unit);
    put(t,f(r.x)-origin.x,f(r.y)-origin.y,f(r.z)-origin.z,f(width*unit)*16777216);
    put(t+4,ax,ay,az,f(wave*unit)*2097152);
    put(t+8,bx,by,bz,f(turn)*2048);
    put(t+12,cx,cy,cz,f(tone)*32767);
    outward[p]=Math.round(N.x*127);outward[p+1]=Math.round(N.y*127);outward[p+2]=Math.round(N.z*127);
    style[q]=Math.round(phase*255);style[q+1]=Math.round(edge*255);
    style[q+2]=fine?255:0;style[q+3]=Math.round(variation*255);
    // Rank at t = 0.6 against a local 83 mm osculating sphere. Use the
    // unquantized handles so packing cannot reorder neighbouring strands.
    const x=.288*ax+.432*bx+.216*cx,y=.288*ay+.432*by+.216*cy,z=.288*az+.432*bz+.216*cz;
    const n=x*outward[p]/127+y*outward[p+1]/127+z*outward[p+2]/127;
    const h=n+6*(x*x+y*y+z*z-n*n);
    const bin=Math.max(0,Math.min(63,Math.round(h*1000)+3+(fine?2:0)));
    bins[i]=bin;offsets[bin]++
  }
  function install(g,n){
    if(n>count)throw RangeError('Lock capacity exceeded');
    const to=new Uint16Array(n),controls=new Uint32Array(data.buffer),tint=new Uint32Array(style.buffer);
    for(let i=0,sum=0;i<64;i++){
      const count=offsets[i];offsets[i]=sum;sum+=count
    }
    for(let i=0;i<n;i++)to[i]=offsets[bins[i]]++;
    for(let i=0;i<n;i++)while(to[i]!==i){
      const j=to[i];
      for(let k=0;k<8;k++){
        const a=i*8+k,b=j*8+k,v=controls[a];controls[a]=controls[b];controls[b]=v
      }
      for(let k=0;k<3;k++){
        const a=i*3+k,b=j*3+k,v=outward[a];outward[a]=outward[b];outward[b]=v
      }
      const v=tint[i];tint[i]=tint[j];tint[j]=v;
      to[i]=to[j];to[j]=j
    }
    const trim=(a,stride)=>n===count?a:a.slice(0,n*stride);
    const buffer=new InstancedInterleavedBuffer(trim(data,16),16);
    for(let k=0;k<4;k++)g.setAttribute('control'+k,new InterleavedBufferAttribute(buffer,4,4*k));
    g.setAttribute('outward',new InstancedBufferAttribute(trim(outward,3),3,true));
    g.setAttribute('style',new InstancedBufferAttribute(trim(style,4),4,true));
    g.instanceCount=n
  }
  return {record,install}
}

const next=n=>(Math.imul(n,1664525)+1013904223)|0;
const unit=n=>(n>>>0)/4294967296;
export function strandRandom(seed=0){
  if(!Number.isSafeInteger(seed))throw RangeError('Expected an integer seed');
  return ()=>unit(seed=next(seed))
}

// A jittered polar chart keeps neighbouring roots in the same lock through
// UV seams. Shape, lift, curl and pigment are correlated within each lock.
export function lockField(scale,salt){
  if(!range(scale,.01,64)||!Number.isSafeInteger(salt))throw RangeError('Invalid lock field');
  // The maximum polar radius is pi times scale. Include a neighbouring
  // cell on each side so every lookup stays inside a dense table.
  const radius=Math.ceil(Math.PI*scale)+2,span=radius*2;
  const cells=new Array(span*span);
  const steps=[0,-1,1];
  return (P,x,y)=>{
    if(!vector(P))throw TypeError('Expected a local root');
    if(!range(x,-Math.PI,Math.PI)||!range(y,-Math.PI,Math.PI))throw RangeError('Expected polar coordinates in radians');
    const u=x*scale,v=y*scale;
    const a=Math.floor(u),b=Math.floor(v);
    let slot,state,best=Infinity;
    // Probe the containing cell first. Compute its two jitter samples
    // directly. Allocate a lock only when a root actually chooses it.
    for(let o=0;o<3;o++){
      const i=a+steps[o],dx=o===0?0:sq(i<a?u-a+.09:a+1.09-u);
      if(dx>=best)continue;
      for(let q=0;q<3;q++){
        const j=b+steps[q];
        if(q&&dx+sq(j<b?v-b+.09:b+1.09-v)>=best)continue;
        const id=scale<=30?(i+64)*128+j+64:(i+256)*512+j+256;
        const x=next(Math.imul(16933,id)^salt),y=next(x);
        const d=sq(i+.09+.82*unit(x)-u)+sq(j+.09+.82*unit(y)-v);
        if(d<best){best=d;slot=(i+radius)*span+j+radius;state=y}
      }
    }
    let closest=cells[slot];
    if(!closest){
      const r=strandRandom(state);
      closest={x:r()-.5,y:r()-.5,z:r()-.5,phase:r(),turn:r(),tone:r(),ax:P.x,ay:P.y,az:P.z};
      cells[slot]=closest
    }
    return closest
  }
}

function anchor(point){
  if(point?.length!==3||!point.every(Number.isFinite))throw RangeError('Expected a finite local triplet');
  return new Vector3(...point)
}
const vector=v=>v?.isVector3&&Number.isFinite(v.lengthSq());
function range(x,a,b){return Number.isFinite(x)&&x>=a&&x<=b}

// Author compact guides and discard the temporary sort tables. Sharing
// the Fibres strip keeps projection and render-target sizing in one place.
export class CubicLocks extends Fibres{
  #volume;#book;#count=0;#unit;#root=new Vector3();#scratch=new Vector3();#closed=false;#contacts;
  constructor(light,{count,segments=16,msaa=true,origin=[0,0,0],minimum,pivot=origin,guard,
                     millimetres=false,sweep,dark,lightest}={}){
    if(!Number.isInteger(count)||count<1||count>65535||!Number.isInteger(segments)||
       segments<4||segments>64||segments%2||segments*count>1048576)
      throw RangeError('Invalid cubic lock budget');
    const center=anchor(origin),min=minimum?anchor(minimum):center.clone().addScalar(-.128),joint=anchor(pivot);
    if(guard&&(guard.length!==2||!guard.every(Number.isFinite)))throw RangeError('Expected guard Y and Z');
    if(sweep&&!vector(sweep.value))throw TypeError('Expected a Vector3 sweep uniform');
    super(light,{count:1,segments,msaa,dark,lightest,minPixels:1,clumps:false});
    for(const key of ['root','guide','bow','spec','outward'])this.geometry.deleteAttribute(key);
    this.capacity=count;this.geometry.instanceCount=0;this.#book=guideBook(count,center);
    this.#unit=millimetres ? .001 : 1;
    this.#volume=opacityVolume(min);
    const m=this.material;
    m.precision='highp';m.transparent=true;m.depthWrite=msaa;m.forceSinglePass=true;m.name='Salt cubic locks';
    Object.assign(m.uniforms,{fleece:{value:this.#volume.texture},lockOrigin:{value:center},fleeceMin:{value:min},
      locksPivot:{value:joint},locksLimit:{value:guard?new Vector2(...guard):new Vector2(-1e6,-1e6)}});
    if(sweep){m.uniforms.lockSweep=sweep;m.defines.LOCK_SWEEP=1}
    m.vertexShader=vertex;m.fragmentShader=fragment
  }
  get strandCount(){return this.#count}
  get volume(){return this.material.uniforms.fleece.value}
  get packed(){return !this.#volume&&!this.#closed}
  // The maximum second derivative of the cubic occurs at an endpoint.
  // Reserve the finer grid for bends and fast or high-amplitude curls.
  gentle(A,B,C,wave,turn){
    const a=this.#scratch;
    const d0=a.copy(B).addScaledVector(A,-2).lengthSq();
    const d1=a.copy(C).addScaledVector(B,-2).add(A).lengthSq();
    return (6*Math.sqrt(Math.max(d0,d1))+wave*(1.86+3.44*turn+.8*turn*turn))*(this.#unit*1000)<165
  }
  set(){throw TypeError('Use append for cubic guides')}
  append(P,A,B,C,N,{width,wave=0,turn=6,tone=.5,phase=0,edge=1,fine=false,variation=.5,
                    inset=0,steps=12,gentle}={}){
    const i=this.strandCount,unit=this.#unit;
    if(this.#closed||this.packed||i>=this.capacity)throw RangeError('No free lock slots');
    if(!vector(P)||!vector(A)||!vector(B)||!vector(C)||!vector(N)||A.lengthSq()<1e-14||
       Math.abs(N.lengthSq()-1)>.0001||!Number.isFinite(width)||!Number.isFinite(wave)||
       !range(width*unit,1/16777216,32767/16777216)||
       !range(wave*unit,0,32767/2097152)||!(turn===0&&!wave||range(turn,1,32767/2048))||
       !range(tone,0,1)||!range(phase,0,1)||!range(edge,0,1)||!range(variation,0,1)||
       !Number.isFinite(inset)||!Number.isInteger(steps)||steps<1||steps>128)
      throw RangeError('Invalid cubic guide');
    // Reject unrepresentable offsets before writing to the density grid.
    const r=this.#root.copy(P).addScaledVector(N,-inset).multiplyScalar(unit);
    const o=this.material.uniforms.lockOrigin.value;
    if(Math.max(Math.abs(Math.fround(r.x)-o.x),Math.abs(Math.fround(r.y)-o.y),Math.abs(Math.fround(r.z)-o.z),
      unit*Math.max(Math.abs(A.x),Math.abs(A.y),Math.abs(A.z),Math.abs(B.x),Math.abs(B.y),Math.abs(B.z),
        Math.abs(C.x),Math.abs(C.y),Math.abs(C.z)))>32767/262144)
      throw RangeError('Control outside cubic lock range');
    // Keep a signed turn even for straight strands to retain the grid flag.
    if(!turn)turn=1;
    gentle??=this.gentle(A,B,C,wave,turn);
    const volume=this.#volume,mm=unit*1000;
    const {x,y,z}=P;
    let px=x,py=y,pz=z;
    for(let j=1;j<=steps;j++){
      const t=j/steps,u=1-t,a=3*t*u*u,b=3*t*t*u,c=t*t*t;
      const X=x+a*A.x+b*B.x+c*C.x,Y=y+a*A.y+b*B.y+c*C.y,Z=z+a*A.z+b*B.z+c*C.z;
      const ds=Math.sqrt(sq(X-px)+sq(Y-py)+sq(Z-pz));
      volume.deposit((px+X)*.5*mm,(py+Y)*.5*mm,(pz+Z)*.5*mm,4.7*ds*width*(1-.83*t*t)*mm*mm);
      px=X;py=Y;pz=Z
    }
    this.#book.record(i,r,A,B,C,N,unit,width,wave,gentle?-turn:turn,tone,phase,edge,fine,variation);
    this.bounds.expandByPoint(r);
    this.reach=Math.max(this.reach,(Math.sqrt(Math.max(A.lengthSq(),B.lengthSq(),C.lengthSq()))+wave+width)*unit);
    this.#count++;
    return this
  }
  commit({padding=.035}={}){
    if(this.#closed||this.packed||!this.strandCount||!Number.isFinite(padding)||padding<0)
      throw RangeError('Expected unfinished locks and a nonnegative margin');
    this.#book.install(this.geometry,this.strandCount);
    this.#book=this.#volume=null;
    return super.commit({padding})
  }
  contact(geometry,accept){
    if(!this.packed||this.#closed)throw Error('Commit the locks first');
    const mask=geometry?.attributes?.hairMask;
    if(this.#contacts?.has(mask))throw Error('Contact already baked on this mask');
    contact(geometry,this.volume,this.material.uniforms.fleeceMin.value,accept);
    (this.#contacts??=new WeakSet()).add(mask);
    return this
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;this.#book=this.#volume=null;this.volume.dispose();super.dispose()
  }
}

// The low backlight should not catch the inside of a nostril or an eyelid
// through the cheek. Project the second depth cache at vertices and soften
// the return across neighbouring comparison-filtered texels.
export function lockShadows(material,cache,locks,{minY=0}={}){
  const valid=layer=>layer?.packed&&layer.volume?.isData3DTexture;
  if(!valid(locks)||!material?.defines?.SKIN||material.uniforms.forelock||
     !cache?.uniforms?.saltDepth||!material.vertexShader.includes('posW=p.xyz;')||
     !['vec3 light=lobe(','float shade=visibility(G);','edgeLux,dye,rough,1.,pass,.032']
       .every(s=>material.fragmentShader.includes(s)))throw TypeError('Expected an unpatched PortraitLight skin, rim cache and committed locks');
  if(!range(minY,0,1))throw RangeError('Invalid density threshold');
  Object.assign(material.uniforms,{
    forelock:{value:locks.volume},forelockMin:{value:locks.material.uniforms.fleeceMin.value},
    forelockStart:{value:minY},rimDepth:cache.uniforms.saltDepth,rimVP:cache.uniforms.saltShadowVP,
    rimStep:cache.uniforms.saltShadowStep,rimBias:cache.uniforms.saltShadowBias
  })
  material.vertexShader=`
    uniform mat4 rimVP;
    uniform vec3 forelockMin;
    uniform vec3 mainDir,edgeDir;
    varying vec3 hairPoint,hairKey,hairEdge;
    varying vec3 rimPoint;
  `+material.vertexShader.replace('posW=p.xyz;',`
    posW=p.xyz;
    rimPoint=(rimVP*p).xyz*.5+.5;
    hairPoint=(position-forelockMin)/.256;
    hairKey=mainDir*mat3(modelMatrix);
    hairEdge=edgeDir*mat3(modelMatrix);
  `)
  material.fragmentShader=`
    uniform highp sampler2DShadow rimDepth;
    uniform float rimBias;
    uniform highp sampler3D forelock;
    uniform float forelockStart;
    uniform vec3 forelockMin;
    varying vec3 hairPoint,hairKey,hairEdge;
    float throughHair(vec3 dir){
      if(hairPoint.y<forelockStart)return 1.;
      vec3 step4=dir*.015625;
      float density=textureLod(forelock,hairPoint+.86*step4,0.).r;
      density+=textureLod(forelock,hairPoint+1.93*step4,0.).r;
      density+=textureLod(forelock,hairPoint+3.22*step4,0.).r;
      density+=textureLod(forelock,hairPoint+4.74*step4,0.).r*.86;
      density+=textureLod(forelock,hairPoint+6.46*step4,0.).r*.67;
      density+=textureLod(forelock,hairPoint+8.45*step4,0.).r*.49;
      return .21+.79*exp2(-2.51*density);
    }
    uniform vec2 rimStep;
    varying vec3 rimPoint;
    float backVis(float incidence){
      float slope=1.1+1.94*(1.-smoothstep(.0,.48,incidence));
      vec3 point=rimPoint-vec3(0.,0.,rimBias*slope);
      vec2 s=rimStep*1.33;
      return .25*(texture(rimDepth,point+vec3(s.x,s.y,0.))+
        texture(rimDepth,point+vec3(-s.x,s.y,0.))+
        texture(rimDepth,point+vec3(-s.x,-s.y,0.))+
        texture(rimDepth,point+vec3(s.x,-s.y,0.)));
    }
  `+material.fragmentShader
    .replace('vec3 light=lobe(', 'float edgeVis=backVis(dot(edgeDir,G))*throughHair(hairEdge);vec3 light=lobe(')
    .replace('float shade=visibility(G);','float shade=visibility(G)*throughHair(hairKey);')
    .replace('edgeLux,dye,rough,1.,pass,.032',
      'edgeLux,dye,rough,edgeVis,pass,.032')
  material.needsUpdate=true
  return next=>{
    if(!valid(next))throw TypeError('Commit the replacement locks first');
    material.uniforms.forelock.value=next.volume;
    material.uniforms.forelockMin.value=next.material.uniforms.fleeceMin.value
  }
}

// Keep the shared Fibres strip and projection scale.
// A third handle lets the fringe roll forward and then tuck back at the tips.
// The strand response follows the path terminology in PBRT 4e, section 9.9,
// and the GPU discussion by Tafuri, SIGGRAPH 2019. Independent approximation.
// https://pbr-book.org/4ed/Reflection_Models/Scattering_from_Hair
// https://advances.realtimerendering.com/s2019/hair_presentation_final.pdf
const vertex=`
  attribute vec4 control0,control1,control2,control3,style;
  attribute vec3 outward;
  uniform vec3 mainDir,mainLux,edgeDir,edgeLux,skyLux,groundLux,color0,color1;
  uniform vec3 lockOrigin,fleeceMin;
  #ifdef LOCK_SWEEP
    uniform vec3 lockSweep;
  #endif
  uniform highp sampler3D fleece;
  uniform float px;
  varying vec4 ribbon;
  varying vec3 pigment;
  varying vec3 detail;
  float sat(float x){return clamp(x,0.,1.);}
  vec3 unitSafe(vec3 v){return v*inversesqrt(max(dot(v,v),1.e-14));}
  float transmission(vec3 p,vec3 sun){
    vec3 d=(sun*mat3(modelMatrix))*.015625;
    float s=textureLod(fleece,p+.55*d,0.).r;
    s+=textureLod(fleece,p+1.68*d,0.).r;
    s+=.86*textureLod(fleece,p+3.06*d,0.).r;
    return .08+.92*exp2(-2.68*s);
  }
  // Cheap far-field approximation. The projected light and view yield their
  // azimuth around each fibre. The longitudinal half-angle is recovered from
  // their sines, avoiding inverse trigonometry even at grazing incidence.
  vec3 scatter(vec3 V,vec3 T,vec3 N,vec3 L,vec3 dye,float vis,float bend,float sharpness){
    float vi=dot(T,V),li=dot(T,L);
    float cv=sqrt(max(0.,1.-vi*vi)),cl=sqrt(max(0.,1.-li*li));
    float az=clamp((dot(V,L)-vi*li)/max(.025,cv*cl),-1.,1.);
    float halfSin=(vi+li)*inversesqrt(max(.05,2.*(1.+cv*cl+vi*li)));
    float forward=.5-.5*az,back=sqrt(1.-forward);
    // Offset R, TT and TRT lobes. Only surface reflection is unpigmented.
    vec3 tilt=vec3(.066,-.029,-.142)+bend;
    vec3 d=(vec3(halfSin)-tilt)*(vec3(6.7,4.4,3.8)*sharpness);
    vec3 shape=exp2(-d*d);
    float grazing=1.-sqrt(sat(.5+.5*dot(V,L)));
    float fresnel=.021+.062*grazing*grazing*grazing;
    float angular=sat(.42+.64*dot(N,L));
    float surface=back*fresnel*shape.x*(.69+1.26*style.w);
    vec3 path=sqrt(dye);
    float crossLit=forward*forward*forward;
    vec3 tt=path*shape.y*crossLit*vec3(.75,.68,.57);
    vec3 trt=dye*shape.z*(.47+.71*back);
    vec3 direct=(vec3(surface)+tt+trt)*(vis*angular*(.37+.63*cl));
    // Broad local return softens dark temples. Through-light keeps its hue.
    float local=(.28+.72*angular)*(.31+.69*cl)*sqrt(vis);
    return direct+dye*local*.59;
  }
  void main(){
    // Signed turn encodes the step count. Short strips end in a single
    // vertex and all subsequent triangles are degenerate.
    float t=position.x*(control2.w<0.?2.:1.);
    if(t>1.){
      ribbon=vec4(0.);detail=vec3(0.);pigment=vec3(0.);
      gl_Position=vec4(0.,0.,2.,1.);return;
    }
    vec3 root=lockOrigin+control0.xyz/262144.;
    vec3 guide=control1.xyz/262144.,bow=control2.xyz/262144.,tip=control3.xyz/262144.;
    vec4 spec=vec4(control0.w,control1.w,abs(control2.w),control3.w)/vec4(16777216.,2097152.,2048.,32767.);
    float u=1.-t;
    vec3 n=normalize(outward);
    vec3 side=cross(n,guide);
    side*=inversesqrt(max(dot(side,side),1.e-12));
    float phi=t*spec.z+style.x*6.2831853;
    float c=cos(phi),s=sin(phi);
    vec3 wave=c*side+.77*s*n;
    float amp=spec.y*t*(1.72-.93*t);
    vec3 curve=t*(3.*u*(u*guide+t*bow)+t*t*tip);
    vec3 p=root+curve+amp*wave;
    vec3 tangent=3.*(u*u*guide+2.*u*t*(bow-guide)+t*t*(tip-bow));
    tangent+=spec.y*(1.72-1.86*t)*wave+amp*spec.z*(.77*c*n-s*side);
    // LOCKS_BEND
    vec4 P=modelMatrix*vec4(p,1.);
    vec3 T=unitSafe(mat3(modelMatrix)*tangent);
    vec3 V=unitSafe(cameraPosition-P.xyz);
    vec3 W=cross(V,T);
    W*=inversesqrt(max(dot(W,W),1.e-9));
    float rootWidth=mix(.16,.76,style.y*style.y);
    float width=spec.x*length(modelMatrix[0].xyz)*(1.-.946*t*t)
              *mix(rootWidth,1.,smoothstep(0.,.21,t));
    float pixel=max(1.e-9,px*max(1.e-4,-(viewMatrix*P).z)/max(1.e-6,abs(projectionMatrix[1][1])));
    float w=t>=1.?0.:width+pixel;
    gl_Position=projectionMatrix*viewMatrix*vec4(P.xyz+W*(w*.5*position.y),1.);
    ribbon=vec4(position.y*.5*w/pixel,t,.5*width/pixel,style.w);
    detail=vec3(style.y,style.z,s);
    vec3 N=unitSafe(mat3(modelMatrix)*(n+curve*10.+side*(.21*s+.15*(style.w-.5))));
    vec3 uvw=(p-fleeceMin)/.256;
    float sharpness=.78+.44*style.w+.075*s;
    float bend=(style.w-.5)*.084+.023*c;
    vec3 tint=mix(color0,color1,.08+.92*spec.w*spec.w);
    vec3 diffuse=mix(groundLux,skyLux,.5+.5*N.y);
    vec3 key=scatter(V,T,N,mainDir,tint,transmission(uvw,mainDir),bend,sharpness);
    vec3 edge=scatter(V,T,N,edgeDir,tint,transmission(uvw,edgeDir),bend,sharpness);
    float rise=.42+.65*smoothstep(0.,.51,t);
    float top=smoothstep(.55,.93,N.y);
    float edgeLight=1.01+1.09*top+.31*style.z;
    // A long highlight travels along the bright outer fibres, in front of
    // the darker, more absorptive body of each lock.
    float flash=dot(T,unitSafe(V+vec3(-.25,.84,.16)))-.046+bend;
    float sheen=exp2(-68.*flash*flash)*(.18+.82*style.w)*top;
    pigment=(tint*diffuse*1.08+mainLux*(key+.036*sheen)+edgeLux*edge*edgeLight)*rise;
    #ifdef LOCK_SWEEP
    float line=p.x-lockOrigin.x+.37*(p.y-lockOrigin.y)-lockSweep.x;
    pigment+=lockSweep.y*(1.-smoothstep(.006,.055,abs(line)))*sheen*vec3(.195,.09,.037);
    #endif
  }`;

const fragment=`
  varying vec4 ribbon;
  varying vec3 pigment;
  varying vec3 detail;
  void main(){
    float hw=ribbon.z;
    float x=clamp(.5+ribbon.x/max(.001,2.*hw),0.,1.);
    float t=ribbon.y,h=ribbon.w;
    float density=1.64+1.39*h;
    float k=x*density+h*9.+detail.z*.21+t*(.9*h-.42);
    float stripe=abs(fract(k)-.5);
    #ifdef COVERAGE
      float split=(1.-detail.y)*(1.-smoothstep(.25,1.05,density/max(.001,2.*hw)));
    #else
      // Wider bundles in the small profile still resolve a few highlights.
      float split=(1.-detail.y)*(1.-smoothstep(.33,1.51,density/max(.001,2.*hw)));
    #endif
    float streak=mix(.74,.04+1.08*(1.-smoothstep(.16,.49,stripe)),split);
    float stagger=fract(floor(k)*.61803+h*7.3);
    float start=mix(.006,.068*stagger,split);
    float body=smoothstep(.51,.91,detail.x)*(1.-detail.y);
    // Exact overlap of a one-pixel box and the projected fibre interval.
    float cover=max(0.,min(ribbon.x+.5,hw)-max(ribbon.x-.5,-hw));
    cover=min(1.,cover*(1.16+.23*body))*mix(.55+.55*streak,.92+.16*streak,body);
    cover*=mix(.045+.39*detail.x+.31*body,1.,smoothstep(start,start+.135,t));
    cover*=1.-smoothstep(.75-.05*stagger,1.,t);

    #ifdef COVERAGE
      // The MSAA sample mask and source-over blending both apply alpha.
      // Split the weight so that fine strands still resolve at a distance.
      cover=sqrt(clamp(cover,0.,1.));
    #endif
    // Resolve the rounded bundle and a few fine streaks when it is wide
    // enough. Fade both into the integrated return at subpixel diameters.
    float curve=1.25*x*(1.-x)-.21;
    vec3 color=pigment*((.46+.72*streak)*(1.+split*curve));
    gl_FragColor=vec4(color,cover);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
