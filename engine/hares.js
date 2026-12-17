// Field hares. Metres, +Y up, +Z forward. All artwork is generated here.
import {
  Bone,BufferAttribute,BufferGeometry,Color,DataTexture,DoubleSide,DynamicDrawUsage,
  Group,LinearFilter,LinearMipmapLinearFilter,Matrix4,Mesh,RedFormat,RepeatWrapping,
  ShaderMaterial,Skeleton,SkinnedMesh,Sphere,Vector3
} from 'three';
import {clamp,damp,lerp,random,smooth,TAU} from './math.js';

const front=new Vector3(0,0,1),identity=new Matrix4();
const FUR=0,EAR=1,EYE=2,NOSE=3,LINE=4,FIBRE=5,TRUNK=6;
const BACK=0,NECK=1,HEAD=2,MUZZLE=3,JAW=4,TAIL=5;
const sides=[-1,1];
const parts=['Back','Neck','Head','Muzzle','Jaw','Tail'];
for(const side of ['Left','Right'])for(const label of [
  'Ear','Eye','Thigh','Shin','RearPaw','Arm','Wrist','ForePaw'
])parts.push(side+label);
const CROP=parts.push('ClippedGrass')-1;
const id=sign=>sign<0?6:14;
const c3=hex=>new Color(hex);
const brown=c3(0x806344),oat=c3(0xb69167),rust=c3(0xa87747),cream=c3(0xeee4cb);
const charcoal=c3(0x281e18),flax=c3(0xd3c2a8),dark=c3(0x4c3e32),rose=c3(0xac7664);
const white=c3(0xf3ecd9),black=c3(0x171516);
const scratch=new Color();
const gauss=(x,w)=>Math.exp(-x*x/(w*w));
const eulerAngle=a=>Math.atan2(Math.sin(a),Math.cos(a));
const flat=()=>0;

// Seamless, combed fibres in one byte per texel with a mip pyramid.
// Fine strokes are interleaved with darker, broader guard hairs.
function pelt(seed){
  const next=random(seed),size=256,n=size*size;
  const data=new Uint8Array(n).fill(117);
  for(let i=0;i<26000;i++){
    const x=next()*size,y=next()*size,long=next()<.13;
    const length=(long?13:5)+next()*11,slope=(next()-.5)*.49;
    const tone=long&&next()<.57?9:35+next()*210,bend=1.6*Math.sin(x*.08+y*.03);
    for(let k=0;k<length;k++){
      const t=k/length,u=x+slope*k+bend*t*t;
      const ix=Math.floor(u),row=((y+k)&255)*size;
      const al=(long ? .92:.72)*Math.min(1,t*5,(1-t)*4);
      for(let d=0;d<2;d++){
        const j=row+((ix+d)&255);
        data[j]+=(tone-data[j])*al*(1-Math.abs(u-ix-d))
      }
    }
  }
  const tex=new DataTexture(data,size,size,RedFormat);
  tex.name='Hare coat';tex.wrapS=tex.wrapT=RepeatWrapping;
  tex.magFilter=LinearFilter;tex.minFilter=LinearMipmapLinearFilter;
  tex.generateMipmaps=true;tex.needsUpdate=true;
  return tex
}

const vertexHeader=`
#include <skinning_pars_vertex>
attribute float harePart;
varying float vHare;
varying vec3 vCross;
`;
const deform=`
vHare=harePart;
vCross=vec3(pos.x*8.6,(pos.z+.68*pos.y)*6.7,normal.x*normal.x);
#ifdef USE_SKINNING
  mat4 joint=getBoneMatrix(skinIndex.x);
  if(skinWeight.y>0.)joint=joint*skinWeight.x+getBoneMatrix(skinIndex.y)*skinWeight.y;
  joint=bindMatrixInverse * joint;
  pos=(joint*vec4(pos,1.)).xyz;
  nor=unitNormal(mat3(joint),nor);
#endif
`;
function coatMaterial(lighting,texture,fibres,snow,focal){
  const resize=fibres?`
    float span=projectionMatrix[3][3]>.5?1.:max(.02,distance(cameraPosition,modelMatrix[3].xyz));
    float pixels=hareFocal*.55*length(modelMatrix[0].xyz)/span;
    float coverage=1.14*smoothstep(85.,335.,pixels);
    float density=smoothstep(0.,.14,coverage-uv.x);
    pos-=growth*.032*(1.-density);
    pos-=normal*(saltWet*uv.y*density*.0018);
  `:'';
  return lighting.surface({
    name:fibres?'Hare guard coat':'Hare fur and eyes',
    vertexColors:true,roughness:.83,reflection:.48,soft:'pcf',wet:false,
    ...(fibres?{side:DoubleSide}:{}),
    uniforms:{hareCoat:{value:texture},hareSnow:snow,hareFocal:focal},
    vertexHeader:vertexHeader+(fibres?'attribute vec3 growth; uniform float hareFocal;\n':''),
    deform:resize+deform,
    fragmentHeader:`
      uniform sampler2D hareCoat;
      uniform float hareSnow;
      varying float vHare;
      varying vec3 vCross;
    `,
    paint:fibres?`
      if(!gl_FrontFacing){N=-N;geometricNormal=N;}
      base*=1.-.27*saltWet;
      rough-=.17*saltWet;
    `:`
      if(vHare<1.5||vHare>5.5){
        float fine=texture2D(hareCoat,uv0).r;
        float tuft=texture2D(hareCoat,uv0*.39+vec2(.31,.18)).r;
        if(vHare>5.5){
          float mixUV=smoothstep(.04,.69,vCross.z);
          fine=mix(texture2D(hareCoat,vCross.xy).r,fine,mixUV);
          tuft=mix(texture2D(hareCoat,vCross.xy*.37).r,tuft,mixUV);
        }
        float pattern=clamp(-.32+1.98*fine+.77*tuft,.11,2.2);
        float pale=smoothstep(.57,.81,fine)*.27;
        base=mix(base,vec3(.62,.54,.42),pale)*pattern*(1.-.26*saltWet);
        if(vHare>5.5)base*=.74+.28*smoothstep(.16,.42,tuft);
        rough-=.18*saltWet;
      }else if(vHare<2.5){
        // The cornea is part of the rig. The pupil and limbal ring are
        // evaluated on its curved surface in local coordinates.
        vec2 st=uv0;
        float r=length(st),phi=atan(st.y,st.x);
        float spokes=texture2D(hareCoat,vec2(phi*.4774648,.14*r)).r;
        vec3 iris=mix(vec3(.082,.036,.012),vec3(.48,.244,.079),spokes);
        float pupil=1.-smoothstep(.53,.59,length(st*vec2(.88,1.16)));
        float border=smoothstep(.66,.875,r);
        base=mix(iris*(1.-.8*smoothstep(-.25,.78,st.y)),vec3(.006,.004,.003),max(pupil,border));
        rough=.155;
      }else if(vHare<3.5){
        float x=abs(uv0.x),y=uv0.y;
        float crease=abs(y+.12-.38*x+.12*sin(4.5*x));
        float nostril=(1.-smoothstep(.066,.19,crease))*smoothstep(.13,.30,x)*(1.-smoothstep(.68,.94,x));
        float split=(1.-smoothstep(.006,.079,x))*(1.-smoothstep(-.48,.11,y));
        base*=1.-.95*max(nostril,split);
        rough=.49;
      }
    `,
    shade:`
      if(vHare<1.5||vHare>4.5){
        float grazing=pow(1.-nv,2.4);
        float transmitted=max(dot(-N,saltSun),0.);
        float scatter=vHare>.5&&vHare<1.5?.19:.032;
        color+=base*(.32*grazing*ambient+saltEnergy*scatter*transmitted);
        color=mix(color,ambient*.88+saltEnergy*.23*nl*shadow,
          hareSnow*.63*smoothstep(.56,1.,N.y));
      }else if(vHare<2.5){
        float skylight=smoothstep(.10,.62,R.y);
        float sparkle=smoothstep(.984,.999,dot(R,normalize(vec3(-.44,.68,.59))));
        float pin=smoothstep(.989,.999,dot(R,normalize(vec3(.54,.64,.38))));
        color+=saltHorizon*(.082*skylight+1.07*sparkle+.84*pin);
      }
    `
  })
}

// Build a single indexed skeleton skin and a second, distance-limited coat.
// Vertex colors are linear. Tapered whiskers use the same material as skin.
class Surface{
  constructor(fibres=false){
    // Temporary fixed capacity covers this model, independent of user input.
    // Copy only the live prefix into the GPU buffers at the end of the build.
    const count=fibres?3*17300:13400;
    this.count=0;this.idx=[];
    this.p=new Float32Array(count*3);
    this.n=new Int16Array(count*3);
    this.c=new Uint8Array(count*3);
    this.uv=new Float32Array(count*2);
    this.b=new Uint8Array(count*4);
    this.w=new Uint8Array(count*4);
    this.part=new Uint8Array(count);
    if(fibres)this.growth=new Int16Array(count*3)
  }
  point(bone,p,n,c,u,v,kind){
    const i=this.count++,k=i*3;
    if(i===this.part.length)throw Error('Hare mesh capacity');
    this.p[k]=p.x;this.p[k+1]=p.y;this.p[k+2]=p.z;
    this.n[k]=Math.round(32767*n.x);this.n[k+1]=Math.round(32767*n.y);this.n[k+2]=Math.round(32767*n.z);
    this.c[k]=Math.round(255*clamp(c.r));this.c[k+1]=Math.round(255*clamp(c.g));this.c[k+2]=Math.round(255*clamp(c.b));
    this.uv[i*2]=u;this.uv[i*2+1]=v;
    this.b[i*4]=bone;this.w[i*4]=255;this.part[i]=kind;
    return i
  }
  move(index,point,anchor){
    const k=3*index;
    this.growth[k]=Math.round((point.x-anchor.x)*1023968);
    this.growth[k+1]=Math.round((point.y-anchor.y)*1023968);
    this.growth[k+2]=Math.round((point.z-anchor.z)*1023968)
  }
  finish(next){
    const g=new BufferGeometry();
    // A shuffled prefix distributes the remaining fibres across the entire
    // animal at every viewing distance. The rank drives the vertex fade.
    let order;
    if(this.growth){
      order=new Uint16Array(this.count/3);
      for(let i=0;i<order.length;i++){
        const j=Math.floor(next()*(i+1));
        order[i]=order[j];order[j]=i
      }
    }
    const attribute=(name,buffer,components,normalized=false)=>{
      let data;
      if(order){
        const width=3*components;
        data=new buffer.constructor(this.count*components);
        for(let i=0;i<order.length;i++){
          const dst=i*width,src=order[i]*width;
          for(let j=0;j<width;j++)data[dst+j]=buffer[src+j];
          if(name==='uv')data[dst]=data[dst+2]=data[dst+4]=(i+.5)/order.length
        }
      }else data=buffer.slice(0,this.count*components);
      g.setAttribute(name,new BufferAttribute(data,components,normalized))
    };
    attribute('position',this.p,3);attribute('normal',this.n,3,true);attribute('color',this.c,3,true);
    attribute('uv',this.uv,2);attribute('skinIndex',this.b,4);attribute('skinWeight',this.w,4,true);
    attribute('harePart',this.part,1);
    if(this.growth)attribute('growth',this.growth,3,true);
    else g.setIndex(this.idx);
    g.boundingSphere=new Sphere(new Vector3(0,.24,0),.61);
    return g
  }
}
// Catmull-Rom interpolation through measured cross sections.
// Profile rows hold axial position, half width, top and bottom.
function sample(rows,t,k){
  const s=clamp(t)*(rows.length-1),i=Math.min(Math.floor(s),rows.length-2),u=s-i;
  const a=rows[Math.max(i-1,0)][k],b=rows[i][k],c=rows[i+1][k],d=rows[Math.min(rows.length-1,i+2)][k];
  return .5*(2*b+u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a))))
}

// In rest space a continuous skin covers the back, shoulders, neck and
// haunches. Polynomial smooth unions let the folded thigh blend into the
// flank without hiding the change in coat direction above the knee.
function egg(x,y,z,a,b,c){
  x/=a;y/=b;z/=c;
  return (Math.sqrt(x*x+y*y+z*z)-1)*Math.min(a,b,c)
}
function union(a,b,k){
  const u=Math.max(0,1-Math.abs(a-b)/k);
  return Math.min(a,b)-.25*k*u*u
}
function torso(x,y,z,mix){
  const rump=egg(x,y-.18,z+.103,.091,.119,.133);
  const chest=egg(x,y-.17,z-.05,.071,.085,.122);
  const rib=egg(x,y-.185,z+.01,.079,.102,.164);
  const trunk=union(rump,union(chest,rib,.019),.025);
  const dy=y-.15,dz=z+.092;
  const thigh=union(
    egg(Math.abs(x)-.049,dy*.582+dz*.813,dy*.813-dz*.582,.057,.077,.117),
    egg(Math.abs(x)-.052,y-.135,z+.105,.056,.097,.097),.018);
  const flank=union(trunk,thigh,.024);
  const a=y-.147,b=z-.107;
  const arm=egg(Math.abs(x)-.046,a*.446-b*.895,a*.895+b*.446,.032,.039,.078);
  const shoulder=union(flank,arm,.015);
  const h=y-.225,q=z-.123;
  const neck=egg(x,h*.656-q*.755,h*.755+q*.656,.067-.09*h,.065,.119);
  if(mix){
    const collar=smooth(.056,-.052,neck-shoulder)*smooth(.016,.11,z)*smooth(.104,.289,y+.5*(z-.11));
    const elbow=smooth(.04,-.029,arm-flank)*(1-smooth(.11,.193,y));
    if(collar>elbow){
      mix.joint=NECK;
      mix.weight=collar
    }else if(z>.01){
      mix.joint=id(x)+5;
      mix.weight=elbow
    }else{
      mix.joint=id(x)+2;
      mix.weight=smooth(.04,-.04,thigh-trunk)*(1-smooth(.16,.27,y))
    }
  }
  return union(shoulder,neck,.034)
}

// Surface nets. A crossing cell emits one vertex at the mean of its
// edge crossings. Each sign-changing edge joins four neighbouring cells.
function surfaceNets(vertex,quad){
  const h=.0095,nx=29,ny=38,nz=55,nxy=nx*ny;
  const grid=new Float32Array(nxy*nz),cell=new Int32Array(grid.length);
  const stride=[1,nx,nxy],corner=[0,1,nx,nx+1,nxy,nxy+1,nxy+nx,nxy+nx+1];
  const edge=[];
  for(let i=0;i<8;i++)for(let j=0;j<3;j++)if(!(i&(1<<j))){
    edge.push(corner[i],corner[i]+stride[j],i&1,i>>1&1,i>>2,j===0?1:0,j===1?1:0,j===2?1:0)
  }
  for(let z=0,k=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
    grid[k++]=torso((x-14)*h,y*h,(z-27)*h)
  }
  for(let z=0;z<nz-1;z++)for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){
    const k=x+y*nx+z*nxy,inside=grid[k]<0;
    let q=1;
    while(q<8&&(grid[k+corner[q]]<0)===inside)q++;
    if(q===8)continue;
    let a=0,b=0,c=0,count=0;
    for(let i=0;i<edge.length;i+=8){
      const o=grid[k+edge[i]],r=grid[k+edge[i+1]];
      if((o<0)===(r<0))continue;
      const t=o/(o-r);
      a+=edge[i+2]+t*edge[i+5];
      b+=edge[i+3]+t*edge[i+6];
      c+=edge[i+4]+t*edge[i+7];count++
    }
    const now=cell[k]=vertex((x-14+a/count)*h,(y+b/count)*h,(z-27+c/count)*h);
    for(let j=0;j<3;j++){
      if((grid[k+stride[j]]<0)===inside)continue;
      const s=stride[(j+(inside?1:2))%3],t=stride[(j+(inside?2:1))%3];
      quad(now,cell[k-s],cell[k-s-t],cell[k-t])
    }
  }
}
function buildShapes(seed){
  const body=new Surface(),coat=new Surface(true),next=random(seed);
  const a=new Vector3(),b=new Vector3(),p=new Vector3(),n=new Vector3(),u=new Vector3(),v=new Vector3();
  const tip=new Vector3(),base=new Vector3(),axis=new Vector3(),side=new Vector3();
  function tuft(joint,c,length,scale,number){
    const value=next();
    const tone=value<.17 ? .48+next()*.20:value<.63 ? .74+next()*.36:1.15+next()*.31;
    const col=scratch.copy(c).multiplyScalar(tone);
    const length0=length*(.38+next()*.56);
    axis.copy(v).multiplyScalar(-1).addScaledVector(u,(next()-.5)*.54);
    axis.addScaledVector(n,.13+next()*.235).normalize();
    const w=scale*(.23+next()*.50);
    side.copy(u).addScaledVector(n,(next()-.5)*1.8).normalize().multiplyScalar(w);
    base.copy(p).addScaledVector(n,-.00016);
    tip.copy(base).addScaledVector(axis,length0);
    const i=coat.point(joint,a.copy(base).sub(side),n,col,0,0,FIBRE);
    coat.point(joint,b.copy(base).add(side),n,col,1,0,FIBRE);
    col.multiplyScalar(number%5===0 ? .52:1.17);
    coat.point(joint,tip,n,col,.5,1,FIBRE);
    coat.move(i,a,base);coat.move(i+1,b,base);coat.move(i+2,tip,base)
  }
  function loft(joint,rows,segments,rings,color,{kind=FUR,hairs=0,length=.011,width=.00072,shape,tiles=1,reverse=false}={}){
    const col=new Color(),start=body.count;
    function at(out,t,r){
      const x=Math.cos(r),y=Math.sin(r),top=sample(rows,t,2),bottom=sample(rows,t,3);
      out.set(x*Math.max(.00005,sample(rows,t,1)),(top+bottom+(top-bottom)*y)*.5,sample(rows,t,0));
      if(shape)shape(out,x,y,t);
      return out
    }
    function evaluate(t,r){
      at(p,t,r);
      u.subVectors(at(a,t,r+.01),at(b,t,r-.01)).normalize();
      v.subVectors(at(a,t+.003,r),at(b,t-.003,r)).normalize();
      n.crossVectors(u,v).normalize();
      color(col,p,n,t,Math.cos(r),Math.sin(r))
    }
    for(let j=0;j<=rings;j++)for(let i=0;i<=segments;i++){
      const t=j/rings,z=i/segments;evaluate(t,z*TAU);
      const k=kind===EYE?body.point(joint,p,n,col,p.x/.0128,p.y/.0108,kind)
        :kind===NOSE?body.point(joint,p,n,col,p.x/.012,(p.y-.01)/.006,kind)
        :body.point(joint,p,n,col,z*tiles,(reverse?-t:t)*tiles*.74,kind);
      if(i&&j)body.idx.push(k-segments-2,k-segments-1,k,k-segments-2,k,k-1)
    }
    const end=start+(segments+1)*rings;
    for(let i=1;i<segments-1;i++)body.idx.push(start,start+i+1,start+i,end,end+i,end+i+1);
    for(let i=0;i<hairs;i++){
      const t=.032+next()*.92;evaluate(t,next()*TAU);
      if(n.y<-.78||kind===EAR&&n.z>.23)continue;
      if(joint===HEAD&&(gauss(p.z-.022,.022)*gauss(p.y-.011,.021)>.42||p.z>.068))continue;
      if(reverse)v.negate();
      tuft(joint,col,length,width,i)
    }
  }
  const limbMix={joint:0,weight:0},col=new Color();
  function sampleTorso(){
    const {x,y,z}=p,r=.0012;
    torso(x,y,z,limbMix);
    n.set(torso(x+r,y,z)-torso(x-r,y,z),torso(x,y+r,z)-torso(x,y-r,z),
      torso(x,y,z+r)-torso(x,y,z-r)).normalize();
    const neck=smooth(.04,.18,z);
    col.copy(brown).lerp(rust,.33*gauss(y-.135,.06)+neck*.14);
    col.lerp(dark,.73*smooth(.17,.3,y)*(1-.91*neck)*gauss(x,.073));
    col.lerp(oat,neck*.28+.15*gauss(z+.055,.07));
    const outside=smooth(.024,.068,Math.abs(x));
    col.lerp(cream,.72*smooth(.135,.076,y)*smooth(.04,-.73,n.y)*(1-.57*outside)*(1-.51*smooth(-.015,-.09,z)));
    col.lerp(flax,.74*smooth(.105,.205,z)*smooth(.02,.84,n.z));
    col.multiplyScalar(.96+.12*Math.cos(45*z+56*x)*Math.sin(34*y)+.07*n.y)
  }
  function bind(surface,i){
    surface.b[i*4+1]=limbMix.joint;
    surface.w[i*4+1]=Math.round(255*limbMix.weight);
    surface.w[i*4]=255-surface.w[i*4+1]
  }
  const pa=new Vector3(),pb=new Vector3(),pc=new Vector3(),ab=new Vector3(),ac=new Vector3();
  function grow(i,j,k){
    pa.fromArray(body.p,i*3);pb.fromArray(body.p,j*3);pc.fromArray(body.p,k*3);
    const area=ab.subVectors(pb,pa).cross(ac.subVectors(pc,pa)).length()*.5;
    const count=Math.floor(area*38000+next());
    for(let q=0;q<count;q++){
      const s=Math.sqrt(next()),t=next();
      p.copy(pa).multiplyScalar(1-s).addScaledVector(pb,s*(1-t)).addScaledVector(pc,s*t);
      sampleTorso();
      if(n.y<-.78)continue;
      const neck=smooth(.06,.18,p.z),side=limbMix.joint===NECK?0:limbMix.weight;
      v.set(0,.37+.68*neck+side,1-.48*neck-1.36*side);
      v.addScaledVector(n,-n.dot(v)).normalize();
      u.crossVectors(n,v).normalize();
      tuft(BACK,col,.013,.00104,i+q);
      const end=coat.count;
      for(let o=end-3;o<end;o++)bind(coat,o)
    }
  }
  surfaceNets((x,y,z)=>{
    p.set(x,y,z);sampleTorso();
    const s=y-.39*z;
    const i=body.point(BACK,p,n,col,s*7.8,(z+.24*y)*7.3,TRUNK);
    bind(body,i);return i
  },(a,b,c,d)=>{
    body.idx.push(a,b,c,a,c,d);grow(a,b,c);grow(a,c,d)
  });
  loft(HEAD,[
    [-.068,.002,.006,.003],[-.061,.026,.037,-.021],[-.044,.042,.054,-.036],
    [-.018,.051,.058,-.048],[.006,.052,.054,-.051],[.023,.047,.046,-.048],
    [.039,.042,.032,-.044],[.06,.034,.018,-.037],[.074,.027,.009,-.03],[.083,.014,-.003,-.02]
  ],36,33,(c,p,n,t,x,y)=>{
    const rim=Math.hypot((p.z-.017)/.025,(p.y-.014+.16*(p.z-.017))/.016);
    const brow=gauss(p.y-.032+.12*(p.z-.017),.006)*gauss(p.z-.003,.047);
    const bridge=gauss(p.x,.011)*gauss(p.z-.047,.039);
    c.copy(brown).lerp(oat,.25+.18*y);
    c.lerp(flax,.6*smooth(1.49,.78,rim)+.6*brow);
    c.lerp(dark,.96*smooth(1.12,.69,rim));
    c.lerp(cream,.78*smooth(-.32,-.94,y));
    c.lerp(flax,.42*gauss(p.z-.067,.019)*smooth(.16,-.7,y));
    c.lerp(dark,.68*bridge*smooth(.32,.88,y))
  },{hairs:3640,length:.0054,width:.00061,tiles:1.55,shape:p=>{
    const d=Math.hypot((p.z-.017)/.017,(p.y-.0125)/.013);
    const cheek=gauss(p.z-.023,.037)*gauss(p.y+.025,.018);
    p.x*=1+.057*gauss(d-1,.38)-.034*gauss(d,.72)+.19*cheek
  }});
  loft(TAIL,[
    [-.045,.012,.014,-.014],[-.025,.025,.026,-.027],[.002,.027,.029,-.03],
    [.031,.019,.022,-.02],[.046,.003,.003,-.003]
  ],14,12,(c,p,n,t,x,y)=>c.copy(cream).lerp(charcoal,smooth(-.17,.54,y)),
  {hairs:570,length:.015,width:.001,reverse:true});
  // A centre crease splits the upper lip. Colour fades into the cheek
  // along its rear edge. The jaw moves independently below it.
  loft(MUZZLE,[
    [.014,.007,.004,-.002],[.018,.010,.005,-.004],[.023,.009,.004,-.004],
    [.025,.007,.003,-.003],[.026,.001,.001,-.001]
  ],23,9,(c,p,n,t,x,y)=>c.copy(charcoal).lerp(rose,.16+.15*y),
  {kind:NOSE,shape:p=>{p.y+=.008+.19*Math.abs(p.x)}});
  loft(MUZZLE,[
    [-.017,.022,.013,-.014],[.002,.027,.016,-.014],[.014,.023,.013,-.013],
    [.022,.015,.008,-.011],[.024,.001,.001,-.001]
  ],26,16,(c,p,n,t,x,y)=>{
    c.copy(brown).lerp(oat,.51+.33*t).lerp(cream,.83*smooth(.21,-.85,y));
    c.lerp(charcoal,.86*gauss(p.x,.0014)*smooth(.46,.79,t))
  },{shape:(p,x,y,t)=>{
      const pad=smooth(.19,.62,t)*gauss(Math.abs(p.x)-.011,.008);
      p.z+=.0027*pad-smooth(.33,.86,t)*.0042*gauss(p.x,.003);
      p.x*=1+.19*pad;p.y+=.0015*pad
    },
    tiles:.63,hairs:190,length:.0027,width:.00034});
  for(const sign of sides){
    for(let i=0;i<11;i++){
      const len=.033+next()*.056,dy=.035*next()-.008,dz=(next()-.67)*.051;
      const y=next()*.013-.008,z=.006+.009*next();
      const col=i%3===0?dark:flax;
      let prev=-1;
      for(let j=0;j<=4;j++){
        const t=j/4,r=.00037*(1-.89*t);
        p.set(sign*(.02+t*len),y+dy*t-.005*t*t,z+dz*t+.011*t*(1-t));
        n.set(.13*sign,.44,.89).normalize();
        const ix=body.point(MUZZLE,p,n,col,0,0,LINE);
        p.y+=r;p.z+=r*.55;
        body.point(MUZZLE,p,n,col,0,0,LINE);
        if(prev>=0)body.idx.push(prev,prev+1,ix,ix,prev+1,ix+1,ix,prev+1,prev,ix+1,prev+1,ix);
        prev=ix
      }
    }
  }
  // Two tapered tips of cropped grass pass between the lips while
  // chewing. They fold into the mouth without a separate mesh or pass.
  const sprig=new Color(0x56702c),pith=new Color(0xbbbd64),stem=new Color();
  for(let blade=0;blade<2;blade++){
    let last=-1;
    for(let i=0;i<7;i++){
      const t=i/6,r=.0018*(1-.96*t*t);
      p.set(t*(blade ? .058:.043),.011*t-.018*t*t,(blade?-.009:.009)*t);
      n.set(.13*t,.72,blade ? .75:.93).normalize();
      stem.copy(sprig).lerp(pith,(blade ? .22:.42)+.24*t);
      const ix=body.point(CROP,p,n,stem,t,0,LINE);
      p.y+=r;p.z-=r*1.23;
      body.point(CROP,p,n,stem,t,1,LINE);
      if(last>=0)body.idx.push(last,last+1,ix,ix,last+1,ix+1,ix,last+1,last,ix+1,last+1,ix);
      last=ix
    }
  }
  loft(JAW,[
    [-.029,.017,.013,-.009],[0,.023,.013,-.009],[.016,.016,.011,-.007],
    [.024,.008,.005,-.005],[.026,.001,.001,-.001]
  ],16,10,(c,p,n,t,x,y)=>c.copy(flax).lerp(cream,.73).lerp(charcoal,smooth(.13,.74,y)),{tiles:.6});
  const furLeg=(c,p,n,t,x,y)=>c.copy(brown).lerp(rust,.29)
    .lerp(oat,.32+.43*smooth(.25,.97,t)).lerp(flax,.18+.14*smooth(.5,.94,t));
  const split=(x,t)=>smooth(.48,.78,t)*gauss(Math.abs(x)-.335,.108);
  const sole=(p,x,y,t)=>{p.y-=.0026*split(x,t)*smooth(.13,.5,y)};
  for(const sign of sides){
    const j=id(sign);
    loft(j,[
      [0,.010,.008,-.007],[.021,.014,.007,-.006],[.057,.022,.006,-.005],
      [.092,.024,.005,-.004],[.119,.019,.005,-.004],[.136,.012,.004,-.0035],
      [.144,.001,.001,-.001]
    ],22,23,(c,p,n,t,x,y)=>{
      const inner=smooth(-.09,-.63,y);
      const edge=smooth(.68,.95,Math.abs(x));
      c.copy(brown).lerp(rose,inner*.75).lerp(flax,.24*inner+.35*edge);
      c.lerp(cream,.63*edge*smooth(.12,.34,t));
      c.lerp(dark,.44*smooth(.25,.68,t)*smooth(.52,.92,Math.abs(x)));
      c.lerp(brown,.86*smooth(.27,.076,t));
      const cap=smooth(.54,.737,t+.028*Math.sin(x*5));
      c.lerp(black,cap*(1-.055*inner)*(.96+.04*edge))
    },{kind:EAR,hairs:420,length:.0048,width:.00046,tiles:.91,reverse:true,
      shape:(p,x,y,t)=>p.set(p.x+sign*.003*Math.sin(3*t),p.z,-p.y+.01*x*x*Math.sin(2.8*t)-.008*t*t)});
    loft(j+1,[
      [-.005,.009,.007,-.007],[-.001,.0128,.0108,-.0108],[.003,.012,.0102,-.0102],
      [.006,.009,.008,-.008],[.008,.005,.0045,-.0045],[.00875,.0002,.0002,-.0002]
    ],24,12,c=>c.copy(white),{kind:EYE,shape:p=>{
      p.y*=.986-.44*(p.x/.0128)**2;p.z*=.72
    }});
    // The deep rim overlaps the cornea so the glint is partly shaded by
    // the upper lid. The outer edge returns into the surrounding cheek.
    const rings=[
      [.0106,.0083,.0032],[.0115,.0089,.0038],[.0124,.0099,.0026],
      [.0135,.0109,.0002],[.0142,.012,-.0024],[.015,.013,-.006]
    ];
    const rim=new Color();
    for(let k=0;k<rings.length;k++)for(let m=0;m<=30;m++){
      const r=TAU*m/30,x=Math.cos(r),y=Math.sin(r),[w,h,z]=rings[k];
      const upper=smooth(.03,.93,y);
      p.set(w*x,h*y*(1-.39*x*x)-.0011*x*sign,z-.001*x*x+.00051*upper);
      n.set(x*(k<2?-.32:.64),y*(k<2?-.37:.65),1).normalize();
      rim.copy(charcoal).lerp(rose,.16*(1-upper)).lerp(dark,.73*smooth(0,3,k));
      rim.lerp(oat,.63*smooth(2,5,k));
      const q=body.point(j+1,p,n,rim,p.x*8.6,p.y*8.6,FUR);
      if(k&&m)body.idx.push(q-32,q-1,q,q-32,q,q-31)
    }
    // Powerful folded hindquarters, long shanks and flattened hind paws.
    loft(j+3,[
      [-.021,.013,.015,-.015],[.012,.033,.039,-.038],[.057,.032,.036,-.035],
      [.095,.025,.027,-.026],[.126,.018,.021,-.018],[.146,.008,.009,-.008]
    ],14,14,furLeg,{tiles:1.42,reverse:true,hairs:244,length:.009,
      shape:(p,x,y,t)=>{p.x+=sign*.0042*Math.sin(Math.PI*t)}});
    loft(j+4,[
      [-.017,.005,.022,.009],[-.008,.015,.035,.002],[.007,.019,.041,0],
      [.043,.019,.031,0],[.084,.018,.025,0],[.111,.021,.026,0],
      [.131,.022,.023,.0003],[.143,.011,.014,.002],[.146,.001,.008,.006]
    ],26,15,(c,p,n,t,x,y)=>c.copy(brown).lerp(oat,.45).lerp(flax,.19+.27*t).lerp(dark,.39*split(x,t)).multiplyScalar(1-.63*smooth(.018,.001,p.y)),
    {tiles:1.02,shape:sole,reverse:true,hairs:112,length:.0059});
    loft(j+6,[
      [-.017,.009,.011,-.011],[-.002,.018,.021,-.021],[.015,.022,.025,-.025],
      [.051,.018,.021,-.018],[.08,.015,.016,-.016],[.104,.015,.016,-.015],[.117,.009,.009,-.007]
    ],14,10,furLeg,{tiles:1.2,reverse:true,hairs:128,length:.0067});
    loft(j+7,[
      [-.014,.004,.018,.008],[-.004,.012,.029,.001],[.009,.016,.032,0],[.031,.016,.024,0],
      [.049,.018,.023,0],[.061,.017,.019,.0002],[.069,.009,.013,.001],[.071,.001,.007,.006]
    ],26,14,(c,p,n,t,x,y)=>c.copy(rust).lerp(oat,.55).lerp(flax,.17+.28*t).lerp(dark,.39*split(x,t)).multiplyScalar(1-.62*smooth(.014,.001,p.y)),{tiles:.78,shape:sole,reverse:true,hairs:74,length:.0043})
  }
  return [body.finish(),coat.finish(next)]
}

const d=new Vector3(),tmp=new Vector3(),toe=new Vector3(),knee=new Vector3(),hip=new Vector3();
function span(bone,start,end,length){
  bone.position.copy(start);
  d.subVectors(end,start);
  const size=Math.max(.00001,d.length());
  bone.scale.z=size/length;
  bone.quaternion.setFromUnitVectors(front,d.multiplyScalar(1/size))
}
function limb(bones,joint,a,b,rear){
  const upper=rear ? .134:.091,lower=rear ? .133:.11;
  d.subVectors(b,a);
  const length=Math.max(.0001,d.length()),reach=clamp(length,.023,(upper+lower)*.987);
  d.multiplyScalar(1/length);
  const along=(reach*reach+upper*upper-lower*lower)/(2*reach);
  const bend=Math.sqrt(Math.max(0,upper*upper-along*along))*(rear?1:-1);
  // Hocks fold forwards and elbows backwards in the sagittal plane.
  tmp.set(0,d.z,-d.y).normalize();
  knee.copy(a).addScaledVector(d,along*length/reach).addScaledVector(tmp,bend);
  span(bones[joint],a,knee,rear?upper:.1);span(bones[joint+1],knee,b,lower)
}

// The continuous skin uses six rest-space joints. The separate lofts
// for eyes, ears, shanks and paws use their own joint-local coordinates.
function restInverses(){
  const rig=parts.map(()=>new Bone());
  rig[BACK].position.set(0,.171,0);rig[BACK].rotation.x=.06;
  span(rig[NECK],hip.set(0,.183,.096),toe.set(0,.281,.175),.137);
  for(const sign of sides){
    hip.set(sign*.042,.19+.113*Math.sin(.06),-.137);
    toe.set(sign*.072,.0132,-.169+sign*.009);
    limb(rig,id(sign)+2,hip,toe,true);
    hip.set(sign*.046,.193-.112*Math.sin(.06),.128);
    toe.set(sign*.049,.0112,.131-sign*.013);
    limb(rig,id(sign)+5,hip,toe,false)
  }
  return rig.map((bone,i)=>{
    if(i!==BACK&&i!==NECK&&i!==8&&i!==16&&i!==11&&i!==19)return new Matrix4();
    bone.updateMatrix();
    return bone.matrix.invert()
  })
}
function skin(geometry,material,skeleton){
  const mesh=new SkinnedMesh(geometry,material);
  mesh.name=material.name;
  mesh.bind(skeleton,identity);
  mesh.boundingSphere=geometry.boundingSphere.clone();
  return mesh
}
function bearing(x,z,point){return Math.atan2(point.x-x,point.z-z)}
function gap2(x,z,p){return (x-p.x)**2+(z-p.z)**2}


// The feeding patch uses the same metre grid as the shore scene. Check
// the four corners of the stance as well as the centre before landing.
const homes=[[.12,1.1,-.98,1.04],[-.39,-.36,.84,.93]];
function inPatch(index,x,z){
  const [hx,hz]=homes[index];
  return Math.abs(x)<=.609&&z>=-1.07&&z<=2.05&&(x-hx)**2+(z-hz)**2<=1.09**2
}
function heightAt(ground,x,z){
  const y=ground(x,z);
  if(!Number.isFinite(y))throw RangeError('Hare ground must be finite');
  return y
}
function dry(ground,x,z,yaw,scale){
  const y=heightAt(ground,x,z);
  if(y<=-.15)return false;
  const s=Math.sin(yaw)*scale,c=Math.cos(yaw)*scale;
  for(let i=0;i<4;i++){
    const dx=i&1 ? .085:-.085,dz=i<2?-.187:.215;
    const elevation=ground(x+c*dx+s*dz,z+c*dz-s*dx);
    if(!(elevation>-.15&&Math.abs(elevation-y)<.059))return false
  }
  const nose=ground(x+s*.304,z+c*.304);
  return nose>-.15&&Math.abs(nose-y)<.067
}
function starts(ground,obstacles){
  const positions=[];
  for(let i=0;i<homes.length;i++){
    const [hx,hz,yaw,scale]=homes[i];
    for(let k=0;k<=180;k++){
      const radius=k===0?0:.106*Math.ceil(k/18),angle=TAU*k/18;
      const x=hx+radius*Math.sin(angle),z=hz+radius*Math.cos(angle);
      if(!inPatch(i,x,z)||obstacles.some(o=>gap2(x,z,o)<(o.radius+.25)**2)
        ||i&&gap2(x,z,positions[0])<.56**2||!dry(ground,x,z,yaw,scale))continue;
      positions.push({x,z});break
    }
    if(!positions[i])throw RangeError('No dry stance for hare '+i)
  }
  return positions
}
function pathGap(x,z,dx,dz,px,pz){
  const t=clamp(((px-x)*dx+(pz-z)*dz)/(dx*dx+dz*dz));
  return (x+dx*t-px)**2+(z+dz*t-pz)**2
}
class Hare{
  constructor(world,index,seed,location){
    this.world=world;this.index=index;
    this.rand=random(seed);this.age=this.rand()*7;
    const bones=this.bones=parts.map(name=>{const b=new Bone();b.name=name;return b});
    const skeleton=this.skeleton=new Skeleton(bones,world.restInverses);
    const root=this.root=new Group();
    root.name='Hare '+(index+1);
    bones[HEAD].scale.set(1.04,1.025,1.004);
    root.add(...bones);
    for(const i of [MUZZLE,JAW,6,7,14,15,CROP])bones[HEAD].add(bones[i]);
    this.skin=skin(world.geometry[0],world.materials[0],skeleton);
    this.coat=skin(world.geometry[1],world.materials[1],skeleton);
    this.coat.renderOrder=1;root.add(this.skin,this.coat);
    // Geometry belongs to this pair only. Limit one draw, then restore the
    // shared range so the next animal can independently choose its density.
    this.hairCount=this.coat.geometry.attributes.position.count/3;
    this.coat.onBeforeRender=()=>this.coat.geometry.setDrawRange(0,3*this.visibleHairs);
    this.coat.onAfterRender=()=>this.coat.geometry.setDrawRange(0,Infinity);
    world.shadow?.cast(this.skin);world.group.add(root);
    this.scale=homes[index][3];root.scale.setScalar(this.scale);
    this.x=location.x;this.z=location.z;
    this.yaw=homes[index][2];
    this.toX=this.x;this.toZ=this.z;this.toYaw=this.yaw;
    this.state=index?'graze':'watch';this.duration=index?3.9:2.55;this.time=0;
    this.alert=0;this.graze=+!!index;this.heading=0;this.jumps=0;
    this.focus=new Vector3();this.attention=new Vector3();
    this.air=0;this.phase=0;this.turn=0;
    this.active=false;this.footHeight=new Float32Array(8);
    this.pawPower=new Float32Array(4);this.landed=false;
    this.lastGround=null;
    this.nextBlink=1.6+this.rand()*2;
    this.nextTwitch=.25+this.rand()*1.25;
    this.earSide=index;this.blink=-1;this.twitch=-1
  }
  set(state,duration){this.state=state;this.time=0;this.duration=duration}
  allowed(x,z,heading){
    if(!inPatch(this.index,x,z))return false;
    const w=this.world,dx=x-this.x,dz=z-this.z;
    for(const o of w.obstacles)if(pathGap(this.x,this.z,dx,dz,o.x,o.z)<(o.radius+.25)**2)return false;
    for(const o of w.animals)if(o!==this&&(
      pathGap(this.x,this.z,dx,dz,o.x,o.z)<.55**2||
      pathGap(this.x,this.z,dx,dz,o.toX,o.toZ)<.55**2))return false;
    if(Math.abs(w.ground(x,z)-w.ground(this.x,this.z))>.095)return false;
    for(let j=0;j<=4;j++)if(!dry(w.ground,this.x+.25*j*dx,this.z+.25*j*dz,heading,this.scale))return false;
    return true
  }
  plan(scare){
    const fromX=this.x,fromZ=this.z,heading=scare?bearing(this.x,this.z,this.attention)+Math.PI:this.yaw;
    for(let i=0;i<24;i++){
      const target=heading+(this.rand()-.5)*(i<7 ? .99:i<14?3.25:TAU);
      const distance=(scare ? .43:.24)+this.rand()*(scare ? .23:.18);
      const x=fromX+Math.sin(target)*distance,z=fromZ+Math.cos(target)*distance;
      if(!this.allowed(x,z,target))continue;
      this.fromX=fromX;this.fromZ=fromZ;this.fromYaw=this.yaw;
      this.toX=x;this.toZ=z;this.toYaw=this.yaw+eulerAngle(target-this.yaw);
      this.distance=distance;this.turn=this.toYaw-this.yaw;
      this.height=(scare ? .126:.075)+this.rand()*.026;
      this.flight=Math.sqrt(8*this.height/9.81);
      this.set('prepare',(scare ? .15:.26)+.17*Math.abs(this.turn));
      return
    }
    this.set('watch',1.8)
  }
  tick(dt,rain,disturbance){
    this.age+=dt;this.time+=dt;
    this.alert=Math.max(0,this.alert-dt*.42);
    this.nextTwitch-=dt;this.nextBlink-=dt;
    if(this.nextTwitch<=0){
      this.earSide=1-this.earSide;this.twitch=this.age;
      this.nextTwitch=.68+this.rand()*2.2
    }
    if(this.nextBlink<=0){
      this.blink=this.age;this.nextBlink=2.2+this.rand()*4.6
    }
    const idle=this.state==='watch'||this.state==='graze';
    if(disturbance&&gap2(this.x,this.z,disturbance)<2.4**2&&this.alert<.7){
      this.attention.copy(disturbance);this.alert=1;this.twitch=this.age;
      if(idle){
        if(gap2(this.x,this.z,disturbance)<1.17**2)this.plan(true);
        else this.set('watch',2.4)
      }
    }
    if(this.time>=this.duration){
      if(this.state==='prepare'){
        this.yaw=this.toYaw;this.set('hop',this.flight);this.jumps++
      }else if(this.state==='hop'){
        this.x=this.toX;this.z=this.toZ;this.landed=false;this.set('settle',.19)
      }else if(this.state==='settle')this.set('watch',1.4+this.rand()*2.5);
      else if(this.state==='watch')this.set('graze',2.5+this.rand()*3.8);
      else if(this.rand()>.14+.17*rain)this.plan(false);
      else this.set('watch',1.6+this.rand()*2.5)
    }
    const t=this.time/this.duration;
    this.phase=this.state==='hop'?t:this.state==='prepare'?t-1:this.state==='settle'?t+1:-2;
    if(this.state==='settle'&&!this.landed&&t>=.13){
      this.landed=true;
      this.world.onLand?.({index:this.index,x:this.x,z:this.z,yaw:this.yaw})
    }
    if(this.state==='prepare')this.yaw=this.fromYaw+this.turn*smooth(0,.82,t);
    if(this.state==='hop'){
      this.x=lerp(this.fromX,this.toX,t);this.z=lerp(this.fromZ,this.toZ,t)
    }
    this.air=this.state==='hop'?4*t*(1-t)*this.height:0;
    this.graze=damp(this.graze,this.state==='graze'?1:0,this.alert>.5?14:5.7,dt)
  }
  feet(ground,dirty,bodyY,tilt){
    const phase=this.phase;
    const moving=phase> -2;
    const rootY=this.root.position.y,scale=this.scale,bones=this.bones;
    const sy=Math.sin(this.yaw),cy=Math.cos(this.yaw);
    for(let k=0;k<4;k++){
      const sign=k<2?-1:1,back=k%2===0;
      const j=id(sign)+(back?2:5),foot=bones[j+2];
      const length=back ? .146:.071;
      let x=sign*(back ? .072:.049),z=(back?-.169:.131)+sign*(back ? .009:-.013);
      let raise=0,turn=0,flex=0;
      if(moving&&phase<-.16){
        // Large changes of direction use several alternating diagonal steps.
        const steps=1+Math.floor(Math.abs(this.turn)/.99);
        const progress=Math.min(1,(phase+1)/.82)*steps;
        const pass=Math.min(steps-1,Math.floor(progress));
        const first=k===0||k===3;
        const t=smooth(first?0:.39,first ? .61:1,progress-pass);
        turn=this.fromYaw+this.turn*smooth(0,1,(pass+t)/steps)-this.yaw;
        const cs=Math.cos(turn),sn=Math.sin(turn),xx=x*cs+z*sn;
        z=z*cs-x*sn;x=xx;
        raise=.023*Math.sin(Math.PI*t)*Math.min(1,Math.abs(this.turn)*1.46)
      }else if(moving){
        const advance=back ? .023:-.105;
        const landing=back?1.13:.936;
        const swing=clamp((phase-advance)/(landing-advance));
        const forward=clamp(phase);
        // The hock extends backwards on push-off, pitches toes down,
        // then folds back underneath the hip before the rear paws land.
        const arc=4*swing*(1-swing);
        const fold=arc*arc;
        // Outside a paw's swing interval the moving root must have no
        // horizontal influence at all on its planted world position.
        z+=(smooth(0,1,swing)-forward)*this.distance*(1-.38*fold)/scale;
        flex=fold*(back ? .64:.225);
        z+=fold*(back?-.062:.025);
        raise=arc*this.height/scale+fold*(back ? .04:.006)
      }
      const xx=this.x+(cy*x+sy*z)*scale,zz=this.z+(cy*z-sy*x)*scale;
      const index=k*2;
      if(dirty||moving){
        this.footHeight[index]=heightAt(ground,xx,zz);
        this.footHeight[index+1]=heightAt(ground,xx+Math.sin(this.yaw+turn)*length*scale,zz+Math.cos(this.yaw+turn)*length*scale)
      }
      const y=this.footHeight[index],slope=(this.footHeight[index+1]-y)/scale;
      this.pawPower[k]=1/(1+32*raise);
      foot.position.set(x,(y-rootY-.0028)/scale+raise,z);
      foot.rotation.set(flex-Math.atan2(slope,length),turn,0,'YXZ');
      foot.scale.z=Math.hypot(slope,length)/length;
      toe.copy(foot.position);toe.y+=back ? .016:.014;
      hip.set(sign*(back ? .042:.046),bodyY+(back ? .019:.022)+(back ? .113:-.112)*Math.sin(tilt),back?-.137:.128);
      limb(bones,j,hip,toe,back)
    }
  }
  pose(dt,camera,weather,ground){
    const b=this.bones,root=this.root,t=this.age,graze=this.graze;
    const moving=this.phase> -2,phase=this.phase;
    const rain=weather?.rain??0,wind=weather?.wind??0;
    const dirty=this.lastGround!==ground||moving||this.active;
    if(dirty){
      this.baseY=heightAt(ground,this.x,this.z);
      this.active=moving;this.lastGround=ground
    }
    root.position.set(this.x,this.baseY+this.air,this.z);
    root.rotation.y=this.yaw;
    const crouch=phase<0?smooth(-.52,-.16,phase)*(1-smooth(-.16,0,phase))
      :phase>=1?Math.sin((phase-1)*Math.PI):0;
    const leap=this.air/(this.height||1);
    const upright=(1-graze)*(1-leap);
    const tilt=.06+.186*graze-.147*upright+leap*(phase-.47)*1.12;
    const breath=Math.sin(t*4.3);
    const shift=phase<0&&moving?Math.sin((1+phase)*Math.PI)*Math.min(1,Math.abs(this.turn)):0;
    const bodyY=.171+.002*breath-.025*crouch-.017*graze-.009*shift;
    b[BACK].position.set(0,bodyY,0);b[BACK].rotation.x=tilt;
    b[BACK].scale.set(1+.013*breath,1-.08*leap+.012*breath,1+.065*leap);
    this.feet(ground,dirty,bodyY,tilt);
    const other=this.world.animals[1-this.index];
    const curious=other?.state==='hop'&&gap2(this.x,this.z,other)<1.9**2;
    const look=this.alert>0?this.attention:curious?other:camera&&this.world.eye;
    const toLook=look?eulerAngle(bearing(this.x,this.z,look)-this.yaw):0;
    const scan=.126*Math.sin(t*1.77)+.114*Math.sin(t*.68-.2);
    const goal=scan+clamp(toLook,-.93,.93)*(.23+.41*this.alert+(curious ? .15:0));
    this.heading=damp(this.heading,goal*(1-.57*graze),7.3,dt);
    const sniff=Math.sin(t*14.1)*.5+.5,chew=Math.sin(t*25.4)*.5+.5;
    const neckZ=.199+.026*graze+.026*leap-.025*upright;
    const ahead=graze>.01?clamp((heightAt(ground,this.x+.279*this.scale*Math.sin(this.yaw),
      this.z+.279*this.scale*Math.cos(this.yaw))-this.baseY)/this.scale,-.068,.068):0;
    const head=b[HEAD],headHeight=Math.max(.098+ahead,.29+.022*upright-(.195-ahead)*graze+.018*this.alert-.024*crouch-.022*leap-.012*rain*(1-.75*graze));
    head.position.set(.03*Math.sin(this.heading),headHeight+.004*breath+.005*sniff,neckZ);
    head.rotation.set(.078+.81*graze+.025*breath+.1*tilt,this.heading,.046*Math.sin(t*1.25),'YXZ');
    hip.set(0,bodyY+.012,.096);
    toe.set(head.position.x,head.position.y-.012,neckZ-.024);
    span(b[NECK],hip,toe,.137);
    b[MUZZLE].position.set(0,-.017+.0015*sniff,.0645+.002*sniff);
    b[JAW].position.set(.0015*graze*Math.sin(t*18),-.030-.0026*graze*chew,.049);
    const cycle=(.93*t+.2*this.index)%1;
    const bite=Math.max(.0001,smooth(.83,.988,graze)*smooth(.03,.13,cycle)*(1-smooth(.25,.91,cycle)));
    b[CROP].position.set(.0065,-.026-.0015*chew,.0805);
    b[CROP].rotation.set(.34*chew,.037-.19*chew,.068*Math.sin(16*t));
    b[CROP].scale.setScalar(bite);
    b[TAIL].position.set(0,bodyY+.027-.213*Math.sin(-tilt),-.226+.025*Math.abs(tilt));
    b[TAIL].rotation.x=.55+.13*Math.sin(5.3*t)-.45*leap;
    const blink=1-smooth(.002,.067,Math.abs(t-this.blink-.06));
    const flick=t-this.twitch;
    for(let i=0;i<2;i++){
      const sign=sides[i],j=id(sign),ear=b[j],eye=b[j+1];
      const w=i===this.earSide&&flick<.47?Math.sin(flick*29)*Math.exp(-7*flick):0;
      const swivel=.23*Math.sin(t*(i?2.16:1.49)+i)+.63*w;
      ear.position.set(.02*sign,.042,-.028);
      ear.rotation.set(-.21-.28*i-.83*graze-.31*rain-.61*leap+.13*this.alert+.27*swivel
        +wind*.052*Math.sin(6.7*t+i),.58*sign+swivel,
        -sign*(.18+.08*Math.sin(t*1.6+i)+.22*graze)-.29*w,'ZXY');
      eye.position.set(.0445*sign,.0125,.017);
      eye.rotation.set(-.056,sign*1.19+.052*Math.sin(t*1.55)+.091*clamp(toLook,-1,1),0,'YXZ');
      eye.scale.y=Math.max(.055,.949-.941*blink)
    }
    this.focus.set(.031*Math.sin(this.heading),.224+.29*(head.position.y-.23),.045)
      .multiplyScalar(this.scale).applyQuaternion(root.quaternion).add(root.position);
    const distance=camera?.isOrthographicCamera?1:Math.max(.02,this.world.eye.distanceTo(root.position));
    const pixels=this.world.focal.value*.55*this.scale/distance;
    const coverage=camera?Math.min(1,1.14*smooth(85,335,pixels)):1;
    this.visibleHairs=Math.ceil(coverage*this.hairCount);
    this.coat.visible=this.visibleHairs>0
  }
}

// A small terrain-conforming ambient attenuation remains below the paws
// on cloudy days. The sun sees the actual posed body on its caster layer.
function contacts(){
  const count=11*17;
  const g=new BufferGeometry(),positions=new Float32Array(2*count*3),uv=new Float32Array(positions.length);
  const pos=new BufferAttribute(positions,3).setUsage(DynamicDrawUsage);
  const indices=[];
  for(let k=0;k<2;k++)for(let j=0;j<=16;j++)for(let i=0;i<=10;i++){
    const n=k*count+j*11+i;
    uv[n*3]=(i-5)*.045;uv[n*3+1]=(j-8)*.043;uv[n*3+2]=k;
    if(j&&i)indices.push(n-12,n-1,n-11,n-1,n,n-11)
  }
  g.setAttribute('position',pos);g.setAttribute('harePatch',new BufferAttribute(uv,3));
  g.setIndex(indices);
  const amount=new Float32Array(2),pads=new Float32Array(8*3);
  const mat=new ShaderMaterial({name:'Soft paw contact',transparent:true,depthWrite:false,
    uniforms:{amount:{value:amount},pads:{value:pads}},
    vertexShader:`
      attribute vec3 harePatch;
      varying vec4 vContact;
      uniform float amount[2];
      void main(){
        vContact=vec4(harePatch,amount[int(harePatch.z)]);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec4 vContact;
      uniform vec3 pads[8];
      float pad(vec2 location,vec3 anchor,bool rear){
        vec2 d=(location-anchor.xy)*(rear?vec2(20.,10.4):vec2(23.,17.));
        return exp2(-1.85*dot(d,d))*anchor.z;
      }
      void main(){
        int k=int(vContact.z+.5)*4;
        vec2 p=vContact.xy;
        vec2 a=vec2(p.x*7.2,(p.y+.035)*4.17);
        float heels=max(pad(p,pads[k],true),pad(p,pads[k+2],true));
        float toes=max(pad(p,pads[k+1],false),pad(p,pads[k+3],false));
        float shade=.34*exp2(-2.2*dot(a,a))*vContact.w+.72*max(heels,toes);
        gl_FragColor=vec4(.012,.008,.006,min(.88,shade));
      }
    `});
  const mesh=new Mesh(g,mat);mesh.frustumCulled=false;
  mesh.name='Hare ambient contacts';mesh.renderOrder=2;
  const prev=[NaN,NaN,NaN,NaN,NaN,NaN];
  let last;
  return {mesh,update(animals,ground){
    let dirty=last!==ground;
    for(const a of animals){
      const k=a.index,start=k*3;
      amount[k]=1/(1+18*a.air);
      for(let j=0;j<4;j++){
        const foot=a.bones[id(j<2?-1:1)+(j%2?7:4)].position,i=(k*4+j)*3;
        pads[i]=foot.x;pads[i+1]=foot.z+(j%2 ? .034:.069);pads[i+2]=a.pawPower[j]
      }
      if(last===ground&&prev[start]===a.x&&prev[start+1]===a.z&&prev[start+2]===a.yaw)continue;
      dirty=true;
      prev[start]=a.x;prev[start+1]=a.z;prev[start+2]=a.yaw;
      const cy=Math.cos(a.yaw)*a.scale,sy=Math.sin(a.yaw)*a.scale;
      for(let i=k*count;i<(k+1)*count;i++){
        const x=uv[3*i],z=uv[3*i+1];
        const wx=a.x+cy*x+sy*z,wz=a.z+cy*z-sy*x;
        pos.setXYZ(i,wx,heightAt(ground,wx,wz)+.0026,wz)
      }
    }
    if(dirty)pos.needsUpdate=true;
    last=ground
  },dispose(){g.dispose();mat.dispose()}}
}

export class Hares{
  constructor({lighting,shadow=lighting?.shadow,ground=flat,obstacles=[],seed=1954,onLand}={}){
    if(typeof lighting?.surface!=='function'||typeof ground!=='function'||!Number.isSafeInteger(seed))throw TypeError('Expected Lighting, a ground sampler and integer seed');
    if(!Array.isArray(obstacles)||obstacles.some(o=>!(o.radius>=0&&Number.isFinite(o.radius+o.x+o.z))))throw TypeError('Invalid circular obstacle');
    if(onLand!==undefined&&typeof onLand!=='function')throw TypeError('Expected landing callback');
    if(shadow!=null&&typeof shadow.cast!=='function')throw TypeError('Expected shadow caster');
    const positions=starts(ground,obstacles);
    this.onLand=onLand;
    this.group=new Group();this.group.name='Field hares';this.group.userData.noBake=true;
    this.shadow=shadow;this.ground=ground;this.obstacles=obstacles;
    this.focal={value:1200};this.snow={value:0};this.eye=new Vector3();
    this.texture=pelt(seed);
    this.materials=[false,true].map(fibres=>coatMaterial(lighting,this.texture,fibres,this.snow,this.focal));
    this.geometry=buildShapes(seed+3);this.restInverses=restInverses();
    this.animals=[];
    for(let i=0;i<2;i++)this.animals.push(new Hare(this,i,seed+i*2971,positions[i]));
    this.contacts=contacts();this.group.add(this.contacts.mesh);
    this.target=this.animals[0].focus;this.disposed=false;
    try{this.update(0)}catch(error){this.dispose();throw error}
  }
  update(dt,{camera,weather,ground=this.ground,disturbance,height=1080}={}){
    if(this.disposed)throw Error('Hares disposed');
    if(disturbance&&!Number.isFinite(disturbance.x+disturbance.z))throw RangeError('Invalid disturbance');
    if(!Number.isFinite(dt)||dt<0||!(height>0&&Number.isFinite(height))||typeof ground!=='function')throw RangeError('Invalid hare update');
    if(!Number.isFinite((weather?.snow??0)+(weather?.cover??0)+(weather?.wind??0)+(weather?.rain??0)))throw RangeError('Invalid hare weather');
    this.ground=ground;
    this.snow.value=clamp((weather?.snow??0)*.24+(weather?.cover??0)*.17);
    this.focal.value=(camera?.projectionMatrix.elements[5]??2.3)*height*.5;
    camera?.getWorldPosition(this.eye);
    const elapsed=Math.min(dt,.25),steps=Math.max(1,Math.ceil(elapsed*60));
    for(let i=0;i<steps;i++)for(const a of this.animals)a.tick(elapsed/steps,weather?.rain??0,i===0?disturbance:null);
    for(const a of this.animals)a.pose(elapsed,camera,weather,ground);
    this.contacts.update(this.animals,ground);
    return this
  }
  report(){
    const tris=this.disposed?[0,0]:this.geometry.map(g=>(g.index?.count??g.attributes.position.count)/3);
    const bytes=this.geometry.reduce((sum,g)=>sum+(g.index?.array.byteLength??0)+
      Object.values(g.attributes).reduce((t,a)=>t+a.array.byteLength,0),0);
    return {count:this.animals.length,bodyTriangles:tris[0],guardHairs:tris[1],sharedGeometryBytes:bytes,
      agents:this.animals.map(a=>({
        x:a.x,y:a.root.position.y,z:a.z,yaw:a.yaw,state:a.state,phase:a.phase,air:a.air,
        graze:a.graze,alert:a.alert,jumps:a.jumps,fur:a.coat.visible,visibleHairs:a.visibleHairs,
        ears:[a.bones[6].rotation.x,a.bones[14].rotation.x]
      }))}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.onLand=undefined;
    this.group.removeFromParent();
    for(const a of this.animals){this.shadow?.cast(a.skin,false);a.skeleton.dispose()}
    this.animals.length=0;this.group.clear();this.contacts.dispose();
    for(const g of this.geometry)g.dispose();
    for(const m of this.materials)m.dispose();
    this.texture.dispose();this.texture=null;
    this.geometry.length=this.materials.length=0;
    this.restInverses=null;this.shadow=null;this.contacts=null;
    this.obstacles=[];this.ground=flat
  }
}
