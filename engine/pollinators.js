import {
  AdditiveBlending, BufferGeometry, Color, CustomBlending, DataTexture, DoubleSide, DynamicDrawUsage, Euler,
  Group, InstancedBufferAttribute, InstancedMesh, Int8BufferAttribute,
  Int16BufferAttribute, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, OneFactor, OneMinusSrcAlphaFactor,
  PlaneGeometry, Quaternion, ShaderMaterial, Sphere,
  Uint8BufferAttribute, Uint16BufferAttribute, Vector3, Vector4
} from 'three';
import {Lighting} from './lighting.js';
import {particleBatch} from './particles.js';
import {View} from './visibility.js';
import {TAU,clamp,damp,lerp,random,smooth} from './math.js';

// Shapes are authored in millimetres. +Z points towards the head, +Y is dorsal.
// The six feet share a local contact plane. All parts go into a single indexed
// prototype per opaque species and detail tier. Only bee membranes need blending.
const up=new Vector3(0,1,0);
const um=(x)=>Math.round(65535*clamp(x));
const chroma=x=>Math.round(255*Math.sqrt(clamp(x)));
const ink=0x291e1a, umber=0x50321d, honey=0xda8d29, oat=0xffdc81;
class Form {
  constructor(){
    this.p=[];this.n=[];this.c=[];this.uv=[];this.role=[];this.idx=[];
    this.color=new Color();this.rng=random(72845);
  }
  point(x,y,z,nx,ny,nz,color,role=0,u=0,v=0,gain=1){
    const c=this.color.setHex(color),s=127/(Math.hypot(nx,ny,nz)||1);
    // Signed normalized 16-bit coordinates span 128 mm (a step below 2 um).
    this.p.push(Math.round(x*32767/64),Math.round(y*32767/64),Math.round(z*32767/64));
    this.n.push(Math.round(s*nx),Math.round(s*ny),Math.round(s*nz));
    this.c.push(chroma(c.r*gain),chroma(c.g*gain),chroma(c.b*gain));
    this.uv.push(um(u),um(v));this.role.push(role);
    return this.role.length-1
  }
  quad(a,b,c,d,flip=false){
    if(flip)this.idx.push(a,d,b,b,d,c);
    else this.idx.push(a,b,d,b,c,d)
  }
  oval(center,radii,color,m=10,n=7,role=0,profile=null){
    const [x,y,z]=center,[rx,ry,rz]=radii,base=this.role.length;
    for(let i=0;i<=n;i++){
      const lat=Math.PI*(i/n-.5),r=Math.cos(lat),k=Math.sin(lat);
      const shell=profile?profile(k):1;
      const slope=profile?(profile(k+.0001)-profile(k-.0001))*5000:0;
      const nz=(k*shell-r*r*slope)/rz;
      for(let j=0;j<m;j++){
        const a=TAU*j/m,u=Math.cos(a)*r,v=Math.sin(a)*r;
        const tint=typeof color==='function'?color(k):color;
        this.point(x+rx*u*shell,y+ry*v*shell,z+rz*k,u/rx,v/ry,nz,tint,role,j/m,i/n,.82+.18*v);
        if(i){
          const l=base+(i-1)*m+j,b=base+(i-1)*m+(j+1)%m;
          if(i>1)this.idx.push(l,b,l+m);
          if(i<n)this.idx.push(b,b+m,l+m)
        }
      }
    }
  }
  limb(path,radii,color,role=0,m=5){
    const axis=new Vector3(),u=new Vector3(),v=new Vector3(),dir=new Vector3();
    const start=this.role.length;
    for(let i=0;i<path.length;i++){
      axis.fromArray(path[Math.min(path.length-1,i+1)]).sub(dir.fromArray(path[Math.max(0,i-1)])).normalize();
      if(i===0)u.set(Math.abs(axis.x)<.75?1:0,0,Math.abs(axis.x)<.75?0:1);
      v.crossVectors(axis,u).normalize();u.crossVectors(v,axis);
      const [x,y,z]=path[i],r=radii[i];
      for(let j=0;j<m;j++){
        const angle=TAU*j/m;
        dir.copy(u).multiplyScalar(Math.cos(angle)).addScaledVector(v,Math.sin(angle));
        this.point(x+r*dir.x,y+r*dir.y,z+r*dir.z,dir.x,dir.y,dir.z,color,role,0,i/(path.length-1));
        if(i){
          const a=start+(i-1)*m+j,b=start+(i-1)*m+(j+1)%m;
          this.quad(a,b,b+m,a+m)
        }
      }
    }
  }
  // Tiny tapered tufts share the normal of the curved cuticle. No alpha cards.
  down(center,radii,count,length,palette,profile=null){
    const rand=this.rng,[x,y,z]=center,[rx,ry,rz]=radii;
    for(let i=0;i<count;i++){
      const a=TAU*rand(),q=rand()*2-1,k=Math.sqrt(1-q*q),u=k*Math.cos(a),v=k*Math.sin(a);
      if(v<-.48)continue;
      const shell=profile?profile(q):1;
      const X=x+rx*u*shell,Y=y+ry*v*shell,Z=z+rz*q,h=length*(.45+.7*rand()),w=h*.15;
      const tint=typeof palette==='function'?palette(q):palette[Math.floor(rand()*palette.length)];
      const l=this.point(X-v*w,Y+u*w,Z,u,v,q,tint,10,0,0,.54);
      this.point(X+v*w,Y-u*w,Z,u,v,q,tint,10,0,0,.63);
      this.point(X+h*u,Y+h*v,Z+h*(q*.58-.75),u,v,q,tint,10);
      this.idx.push(l,l+1,l+2)
    }
  }
  finish(){
    const g=new BufferGeometry();
    g.setAttribute('position',new Int16BufferAttribute(this.p,3,true));
    g.setAttribute('normal',new Int8BufferAttribute(this.n,3,true));
    g.setAttribute('color',new Uint8BufferAttribute(this.c,3,true));
    g.setAttribute('uv',new Uint16BufferAttribute(this.uv,2,true));
    g.setAttribute('part',new Int8BufferAttribute(this.role,1));
    g.setIndex(this.idx);return g
  }
}

// Each cubic describes part of the outer margin, from the leading to the
// trailing edge. A radial mesh gives veins a common root and a curved surface.
const outlines=[
  [[2,6],[9,14],[23,23],[33,22],[38,21],[33,9],[31,2],[29,-5],[18,-9],[11,-8],[6,-7],[3,-4],[2,1]],
  [[2,3],[9,3],[20,6],[27,2],[33,-3],[31,-13],[24,-18],[15,-25],[9,-22],[5,-15],[3,-11],[2,-7],[1.5,-4]],
  [[2,3],[5,4],[12,5],[16,3],[20,0],[16,-3],[12,-3],[6,-3],[3,0],[2,1]],
  [[2,0],[6,-1],[10,-3],[12,-5],[12,-7],[9,-7],[6,-5],[4,-4],[3,-2],[2,-1]]
];
function outline(points,t,axis){
  const n=(points.length-1)/3,j=Math.min(n-1,Math.floor(t*n)),i=j*3,s=t*n-j,r=1-s;
  return r*r*(r*points[i][axis]+3*s*points[i+1][axis])+s*s*(3*r*points[i+2][axis]+s*points[i+3][axis])
}
function wings(g,bee,detail){
  const n=bee?12:detail?48:12,m=bee?3:detail?5:2;
  for(const side of [-1,1])for(let hind=0;hind<2;hind++){
    const points=outlines[(bee?2:0)+hind],y=bee?8.3:7.7,z=hind?-.7:2.1;
    const base=g.role.length;
    for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
      const u=j/n,v=i/m;
      const dr=bee?1:1-.027*v*v*smooth(.28,.65,u)*Math.sin(17*Math.PI*u)**2;
      const x=lerp(1.25,outline(points,u,0)*dr,v),az=lerp(z,outline(points,u,1)*dr,v);
      const curve=bee?.5:1.75,h=y+curve*v*(1-v)+v*(az*.025-.4)-hind*(bee?.32:.58);
      const part=side*(bee?3:1+hind);
      g.point(x*side,h,az,side*(v-.5)*.24,1,-.025,0xffffff,part,u,v);
      if(i&&j){
        const q=base+i*(n+1)+j;
        g.quad(q-n-2,q-1,q,q-n-1,side<0)
      }
    }
  }
}
function legs(g,bee){
  for(const side of [-1,1]){
    for(let i=0;i<3;i++){
      const f=1-i,k=bee?1:.8,w=bee?1:1.14;
      const foot=(6.1+1.6*i)*side*w,shin=(5.4+1.12*i)*side*w;
      g.limb([[1.25*side,4.35,1.9*f],[3.3*side,2.7,f*3.1],[shin,5.15,f*4.8],
        [foot,.62,f*6.7],[foot+side*.8,.02,f*7.7],[foot+side*1.35,.04,f*8.15]],
        [.43*k,.35*k,.30*k,.18*k,.11*k,.04],ink,7);
      if(bee&&i===2){
        g.oval([side*8.1,2.58,-5.7],[1.04,1.65,1.14],0xe58912,9,6,9);
        for(let j=0;j<16;j++){
          const a=g.rng()*TAU,y=g.rng()*2-1;
          g.oval([side*(8.1+.94*Math.cos(a)),2.58+1.5*y,-5.7+.87*Math.sin(a)],[.18,.18,.2],
            j%3?honey:oat,4,3,9);
        }
      }
    }
    const tip=bee?[side*4.8,8.35,12.7]:[side*7.3,12.5,18.3];
    g.limb(bee?[[side*.92,7.2,6.45],[side*1.4,8.1,8.4],[side*2.7,9,9.3],tip]:
      [[side*.65,7,5.45],[side*2,8.2,8.2],[side*4.7,9.7,13.7],tip],
      [.16,.13,.09,.11],ink,6);
    g.oval(tip,bee?[.18,.17,.27]:[.30,.31,.71],bee?umber:0xd9b473,7,5,6)
  }
  // An extended feeding tube coils back towards the mouth on takeoff.
  g.limb([[0,4.1,6.4],[.16,2.75,7.6],[.26,1.5,7.42],[.07,.04,6.57]],
    [.24,.16,.12,.08],0x542711,8)
}
const band=z=>z<-.86?0x412d22:z<-.76?0xc99a58:z<-.56?ink:z<-.22?0xb46a1e:
  z<.06?0x37221c:z<.42?honey:z<.73?ink:0x9d5916;
function abdomen(z){
  const seam=Math.min(Math.abs(z+.75),Math.abs(z+.23),Math.abs(z-.4),Math.abs(z-.85));
  return 1+.115*z-.094*Math.exp(-220*seam*seam)
}
function body(species,detail){
  const g=new Form(),bee=species==='bee',m=detail?16:6,n=detail?10:4;
  if(species==='firefly'){
    g.oval([0,2,-1],[1.6,1.46,5.4],0x33231a,7,5);
    g.oval([0,2,3.8],[1.65,1.4,1.72],0xb63715,6,4);
    g.oval([0,1.7,-5.5],[1.46,1.44,2.28],0xe2ff7a,6,4,5);
    return g.finish()
  }
  if(bee){
    g.oval([0,5.9,-6.15],[3.72,3.36,6.45],band,m,detail?40:8,0,detail?abdomen:null);
    g.oval([0,6.15,.85],[3.85,3.52,4.32],honey,m,n);
    if(detail){
      g.down([0,6.13,.7],[3.79,3.46,4.25],1000,.93,[honey,honey,0xf9ca60,oat,0x96551c]);
      g.down([0,5.9,-6.15],[3.7,3.31,6.44],620,.48,band,abdomen);
    }
  }else{
    g.oval([0,5.3,-6.4],[1.55,1.64,8.1],z=>Math.sin(z*26)>0?0x392c28:0x5e4433,m,detail?18:5);
    g.oval([0,5.95,1],[2.25,2.03,4.5],0x49332b,m,n);
    if(detail)g.down([0,6,1],[2.22,2.02,4.46],450,.46,[0xc39163,0x756156,0x302525,oat]);
    wings(g,false,detail)
  }
  g.oval([0,5.83,5.13],bee?[2.98,2.85,2.68]:[2,1.86,1.7],ink,m,n);
  if(detail){
    for(const side of [-1,1]){
      g.oval([side*(bee?2.36:1.37),6.2,bee?6.05:5.82],bee?[1.39,2.08,1.43]:[1.11,1.23,1.07],0x1e1a1e,14,9,4);
      g.oval([side*.6,4.58,bee?7.2:6.25],[.64,.52,.78],umber,8,6);
      if(!bee)for(let j=0;j<6;j++)g.oval([side*1.53,5.8,-3.3-j*1.4],[.21,.19,.32],oat,6,4)
    }
    if(bee)g.down([0,6.5,5.32],[2.16,2.29,2.36],180,.49,[oat,honey,0x98621e]);
    legs(g,bee)
  }
  return g.finish()
}

// Motion varies per instance, allowing independent wing beats in one draw.
// At speed, a bee's two thin wings show a time-averaged translucent membrane
// instead of undersampling its rapid wingbeats at the display refresh rate.
const vertexHeader=`
attribute float part;
attribute vec4 motion;
varying vec3 vTrait;
mat2 wingTurn(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
`;
const deform=`
  pos*=64.;
  tint*=tint;
  float code=abs(part),side=sign(part);
  vTrait=vec3(code,motion.w,motion.y);
  if(code>0.5&&code<3.5){
    bool bee=code>2.5;
    float hind=step(1.5,code)*(1.-step(2.5,code));
    float flex=uv.y*uv.y*(.046*sin(motion.z-uv.y*1.1)-.049*hind);
    float y=bee?8.3:7.7;
    vec3 hub=vec3(1.25*side,y,bee?1.2:mix(2.1,-.7,hind));
    vec3 q=pos-hub;
    mat2 flap=wingTurn(side*(motion.x+flex));
    q.xy=flap*q.xy;nor.xy=flap*nor.xy;
    if(bee){
      mat2 tuck=wingTurn(-side*mix(1.28,.13,motion.y));
      q.xz=tuck*q.xz;nor.xz=tuck*nor.xz;
    }
    pos=hub+q;
  }else if(code>5.5&&code<6.5){
    float k=max(0.,pos.z-7.);
    pos.y+=k*.073*sin(motion.z+side*2.7);
    pos.x+=k*.092*cos(1.36*motion.z+side*1.9);
  }else if(code>6.5&&code<7.5){
    pos.y+=max(0.,3.7-pos.y)*.65*motion.y;
    pos.z-=motion.y*2.1*uv.y;
  }else if(code>8.5&&code<9.5){
    pos.y+=max(0.,3.7-pos.y)*.65*motion.y;
    pos.z-=motion.y*1.14;
  }else if(code>7.5&&code<8.5){
    pos.z-=4.6*motion.y*uv.y;
    pos.y+=motion.y*uv.y*3.4;
  }
  pos/=64.;
`;
const trait=`
varying vec3 vTrait;
float ovalMask(vec2 p,vec2 size,float aa){
  float v=length(p/size);return 1.-smoothstep(1.-aa,1.+aa,v);
}
`;
const scales=`
  if(vTrait.x>.5&&vTrait.x<2.5){
    float u=uv0.x,v=uv0.y,hind=step(1.5,vTrait.x);
    float d=clamp(fwidth(u)+fwidth(v),.0008,.16);
    float az=u*(10.-2.*hind)+.185*sin(v*4.+u*8.)+.22*hind+.06*sin(22.*u+v*3.);
    float cell=fract(az)-.5;
    float edge=.5-abs(cell);
    float scallop=.824-.057*hind-.117*cos(6.283185*(u-.21))-.086*cell*cell+.016*sin(az*8.);
    float fold=1.-smoothstep(.115,.115+d,abs(u-.19));
    float red=1.-smoothstep(.36,.9,vTrait.y);
    float blue=smoothstep(.72,1.08,vTrait.y)*(1.-smoothstep(1.45,1.95,vTrait.y));
    vec3 gold=mix(vec3(.74,.37,.056),vec3(1.,.79,.21),v);
    vec3 amber=mix(vec3(.55,.029,.003),vec3(1.,.32,.012),v);
    vec3 iris=mix(vec3(.044,.018,.21),vec3(.016,.54,.91),.22+.78*v);
    iris+=vec3(.016,.25,.24)*sq(1.-abs(dot(N,V)));
    vec3 field=mix(mix(gold,amber,red),iris,blue);
    vec3 dark=vec3(.019,.011,.014),cream=vec3(1.,.88,.59);
    float underside=gl_FrontFacing?0.:1.;
    field=mix(field,vec3(.62,.27,.078)+field*.23,underside*.58);
    field*=.72+.28*abs(sin(az*3.141593));
    field*=.96+.04*cos(27.*u+v*8.);
    float veinWidth=mix(.092,.022,v);
    float lines=1.-smoothstep(veinWidth-d*1.7,veinWidth+d*2.3,edge);
    float split=abs(cell-.46*cos(7.*(v-.54)+u));
    lines=max(lines,(1.-smoothstep(.009,.028+d*2.7,split))*smoothstep(.46,.61,v)*.84);
    float basal=1.-smoothstep(.08,.38,v+.07*sin(az*3.141593));
    float border=smoothstep(scallop-.032-d,scallop-.012+d,v);
    float band=1.-smoothstep(.035,.058+d,abs(v-(.52+.08*cos(u*8.))));
    float arc=band*fold*(1.-hind);
    float masks=max(max(border,basal*.93),max(lines*.94,arc*.98));
    vec3 pigment=mix(field,dark,masks);
    float aa=clamp(d*12.,.08,.7);
    float bead=ovalMask(vec2(cell,v-.94),vec2(.11+.045*cos(40.*u),.018),aa);
    float dash=ovalMask(vec2(cell,v-(scallop+.036)),vec2(.23+.07*sin(33.*u),.031),aa);
    vec3 rim=mix(vec3(.052,.37,.57),cream,.41+blue*.41);
    pigment=mix(pigment,rim,dash*(.77+.2*cos(u*17.))*smoothstep(.42,.82,1.-d*6.));
    pigment=mix(pigment,cream,bead*.85*(1.-smoothstep(.03,.065,d)));
    vec2 eye=(vec2(u,v)-mix(vec2(.397,.734),vec2(.53,.69),hind))*vec2(1.58,1.);
    eye*=mix(1.47,1.08,hind);
    float ring=length(eye)+.0027*sin(eye.y*104.+eye.x*36.);
    pigment=mix(pigment,dark,1.-smoothstep(.118-d,.118+d,ring));
    pigment=mix(pigment,mix(cream*.48,amber,blue),1.-smoothstep(.092-d,.092+d,ring));
    pigment=mix(pigment,dark,1.-smoothstep(.078-d,.078+d,ring));
    float crescent=(1.-smoothstep(.056-d,.056+d,ring))*smoothstep(.011,.058,eye.y+.29*eye.x+.016);
    pigment=mix(pigment,vec3(.021,.34,.64),crescent);
    pigment=mix(pigment,cream,.78*(1.-smoothstep(.009,.014+d,length(eye+vec2(.017,.013)))));
    float grain=fract(52.9829*fract(dot(floor(uv0*vec2(693.,321.)),vec2(.06711,.005837))));
    base=pigment*(1.+(grain-.5)*.36*(1.-smoothstep(.004,.018,d)));
    rough=.59-.16*blue;
  }
`;
const details=`
  if(vTrait.x>3.5&&vTrait.x<4.5){
    vec2 grid=uv0*vec2(38.,22.);
    float amount=1.-smoothstep(.26,.65,fwidth(grid.x)+fwidth(grid.y));
    grid.x+=.5*mod(floor(grid.y),2.);
    float facet=smoothstep(.33,.51,length(fract(grid)-.5))*amount;
    rough=.235+facet*.068;
    base*=1.-.21*facet;
    base+=vec3(.018,.021,.023)*pow5(1.-abs(dot(N,V)));
  }else if(vTrait.x>4.5&&vTrait.x<5.5){
    emit=vec3(.99,1.,.19)*vTrait.y*4.5;
  }else if(vTrait.x>9.5){
    N=normalize(vNorm);
  }
`;
const membrane=`
  float r=uv0.y,u=uv0.x,span=abs(fract(6.*u+.28*sin(r*4.+u*2.))-.5);
  float aa=clamp(fwidth(u)*4.,.005,.34);
  float strut=smoothstep(.41-aa,.49+aa,span);
  float joint=1.-smoothstep(.012,.025+aa*.086,abs(r-.66-.06*cos(24.*u)));
  float rib=max(strut,max(joint*.56,smoothstep(.94,.988,r)));
  float sheen=pow5(1.-abs(dot(N,V)));
  base=mix(vec3(.59,.78,.85)+sheen*.25,vec3(.18,.085,.022),rib);
  rough=.28;
  float density=clamp((.25+.46*rib+.24*sheen)*(1.-vTrait.z*(.44+.35*rib)),.08,.85);
  alpha=1.-pow(1.-density,vTrait.y);
`;
const translucent=`
  if(vTrait.x>.5&&vTrait.x<3.5)color+=base*max(0.,-dot(N,saltSun))*saltEnergy*.105;
`;
function surface(rig,kind){
  const film=kind==='film';
  return rig.surface({
    name:film?'Pollinator wing membrane':'Pollinator cuticle and scales',
    side:DoubleSide,vertexColors:true,transparent:film,depthWrite:!film,wet:false,
    roughness:.74,metalness:0,reflection:film?.48:.23,probes:false,soft:false,
    shadow:kind==='close',environment:false,lamp:false,
    vertexHeader,deform,fragmentHeader:trait,paint:film?membrane:scales+details,shade:translucent
  })
}
function gleam(){
  return new ShaderMaterial({
    name:'Firefly halo',transparent:true,blending:AdditiveBlending,depthWrite:false,
    uniforms:{imageHeight:{value:1080}},
    vertexShader:`
      attribute vec4 motion;
      uniform float imageHeight;
      varying vec2 vP; varying float intensity;
      void main(){
        vec4 p=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(0.,1.7/64.,-5.5/64.,1.);
        float d=clamp(.015*imageHeight*projectionMatrix[1][1]/max(.001,p.w),2.,24.);
        p.xy+=position.xy*vec2(projectionMatrix[0][0]/projectionMatrix[1][1],1.)*(2.*d*p.w/imageHeight);
        gl_Position=p;vP=position.xy;intensity=motion.w;
      }`,
    fragmentShader:`
      varying vec2 vP; varying float intensity;
      void main(){
        float d=dot(vP,vP);
        float glow=exp(-5.4*d)*.43+exp(-46.*d)*.8;
        gl_FragColor=vec4(vec3(.92,1.,.22),intensity*glow);
        #include <colorspace_fragment>
      }`
  })
}

function batch(group,geometry,mat,capacity){
  const mesh=new InstancedMesh(geometry,mat,capacity);
  mesh.name=mat.name;mesh.count=0;mesh.visible=false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  geometry.setAttribute('motion',new InstancedBufferAttribute(new Float32Array(4*capacity),4).setUsage(DynamicDrawUsage));
  mesh.frustumCulled=false;mesh.userData.noBake=true;mesh.matrixAutoUpdate=false;
  group.add(mesh);return mesh
}
function submit(mesh,matrix,angle,flight,phase,variant){
  const i=mesh.count++;
  mesh.setMatrixAt(i,matrix);mesh.geometry.attributes.motion.setXYZW(i,angle,flight,phase,variant)
}
function updateRange(a,n){
  a.clearUpdateRanges();a.addUpdateRange(0,n*a.itemSize);a.needsUpdate=true
}
function payload(mesh){
  let bytes=mesh.geometry.index.array.byteLength+mesh.instanceMatrix.array.byteLength;
  for(const a of Object.values(mesh.geometry.attributes))bytes+=a.array.byteLength;
  return bytes
}

const tags=['bee','butterfly','both'];
function activity(fire,bee,day,rain,snow){
  const warmth=fire?1-smooth(.09,.42,day):smooth(.11,.61,day);
  return warmth*(1-smooth(bee?.13:.07,bee?.81:.59,rain))*(1-smooth(.04,.44,snow))
}
function checkWeather(day,rain,snow,wind,flow){
  if(!Number.isFinite(day)||!Number.isFinite(rain)||!Number.isFinite(snow)||!Number.isFinite(wind)||
     (flow&&(!Number.isFinite(flow.x)||!Number.isFinite(flow.z))))throw RangeError('Invalid pollinator weather')
}
function checkPoint(v){
  if(v!=null&&(!Number.isFinite(v.x)||!Number.isFinite(v.y)||!Number.isFinite(v.z)))
    throw RangeError('Invalid pollinator position')
}
function normalizeFlowers(flowers,kinds,normals){
  return flowers.map((flower,i)=>{
    const p=flower?.isVector3?flower:flower?.position,n=flower?.normal??normals?.[i]??up;
    const k=flower?.kind??kinds?.[i]??'both';
    const kind=k==='daisy'?'bee':k==='bellflower'?'butterfly':k;
    const radius=flower?.radius??.035;
    if(!p?.isVector3||!n?.isVector3||!Number.isFinite(p.x+p.y+p.z+n.x+n.y+n.z+radius)||
      !tags.includes(kind)||radius<=0||n.lengthSq()<1e-10)throw TypeError('Invalid flower '+i);
    return {p,n,kind,radius,source:flower}
  })
}
function makeAgent(id,species,index,seed,root){
  const rand=random((seed|0)^Math.imul(id+1,0x523bfd55)),a=TAU*rand(),r=.16+rand()*.78;
  const fire=species==='firefly',bee=species==='bee';
  const position=root.clone().add(new Vector3(r*Math.cos(a),.12+rand()*.39,r*Math.sin(a)));
  return {id,species,state:fire?'hidden':'fly',flower:-1,previous:-1,visits:0,velocity:new Vector3(),
    position,aim:position.clone(),start:new Vector3(),shelter:root.clone(),normal:up.clone(),
    rand,timer:rand()*.65,elapsed:0,yaw:TAU*rand(),roll:0,phase:TAU*rand(),speed:.80+.39*rand(),
    scale:.91+.18*rand(),threshold:.13+.73*rand(),variant:index%3,
    flight:1,angle:0,glow:0,visible:false,near:false,pixels:0,rank:0,hold:0,
    radius:fire?.009:bee?.021:.042}
}

export class Pollinators {
  constructor({lighting,flowers=[],flowerKinds,flowerNormals,ground=()=>0,obstacles=[],seed=43,low=false,
    bees=low?3:6,butterflies=low?2:4,fireflies=low?7:14,maxDetail=low?3:7}={}){
    const counts=[bees,butterflies,fireflies,maxDetail];
    if(!counts.every(n=>Number.isInteger(n)&&n>=0&&n<=256)||bees+butterflies+fireflies>256||
      !Number.isInteger(seed)||!Array.isArray(flowers)||flowers.length>4096||typeof ground!=='function'||
      !Array.isArray(obstacles)||obstacles.length>1024||obstacles.some(o=>!o||!Number.isFinite(o.x+o.z+o.radius)||o.radius<0))
      throw RangeError('Invalid pollinator configuration');
    this.group=new Group();this.group.name='Pollinators';this.group.userData.noBake=true;
    this.flowers=normalizeFlowers(flowers,flowerKinds,flowerNormals);
    this.occupied=new Int16Array(flowers.length).fill(-1);
    this.obstacles=obstacles;this.ground=ground;this.low=!!low;this.maxDetail=maxDetail;
    this.target=new Vector3();this.agents=[];this.time=0;this.droppedTime=0;
    this.disposed=false;this.visits=0;this.started=false;
    this.view=new View();this.focus=-1;this.batches=[];
    const rig=lighting||new Lighting();
    this.ownRig=lighting?null:rig;
    this.materials=[];this.candidates=[];this.matrix=new Matrix4();
    this.inverse=new Matrix4();this.eye=new Vector3();this.flow=new Vector3();
    this.rot=new Quaternion();this.tilt=new Quaternion();this.euler=new Euler(0,0,0,'YXZ');
    this.size=new Vector3();this.temp=new Vector3();
    const coarse=surface(rig,'far'),fine=maxDetail?surface(rig,'close'):null;
    this.materials.push(coarse);if(fine)this.materials.push(fine);
    this.meshes={};
    for(const [species,count] of [['butterfly',butterflies],['bee',bees],['firefly',fireflies]]){
      if(!count)continue;
      this.meshes[species]=batch(this.group,body(species,false),coarse,count);
      if(species==='firefly'){
        const glow=gleam();this.materials.push(glow);
        this.halo=batch(this.group,new PlaneGeometry(2,2),glow,count)
      }else if(maxDetail){
        this.meshes[species+'Near']=batch(this.group,body(species,true),fine,Math.min(count,maxDetail));
      }
      if(species==='bee'){
        const g=new Form();wings(g,true,true);
        const mat=surface(rig,'film');this.materials.push(mat);
        this.film=batch(this.group,g.finish(),mat,count+2*Math.min(count,maxDetail))
      }
      for(let j=0;j<count;j++){
        const root=this.flowers[(this.agents.length*7+j)%Math.max(1,this.flowers.length)]?.p||new Vector3(0,.35,0);
        const a=makeAgent(this.agents.length,species,j,seed,root);
        if(species==='firefly'){
          const phi=TAU*a.rand(),r=.28+1.6*a.rand();
          a.shelter.x+=Math.cos(phi)*r;a.shelter.z+=Math.sin(phi)*r;
          a.position.copy(a.shelter)
        }
        this.agents.push(a)
      }
    }
    this.batches=this.group.children.slice();
    this.bytes=this.batches.reduce((n,b)=>n+payload(b),0);
    this.visible=this.near=this.calls=this.triangles=this.uploadBytes=0;
    // The first suitable flower of each species is already being visited.
    for(const s of ['butterfly','bee']){
      const a=this.agents.find(b=>b.species===s);
      if(!a)continue;
      for(let i=0;i<this.flowers.length;i++)if(this._available(a,i)){
        this._take(a,i);this._feed(a);a.timer=4.5+2*a.rand();a.yaw=s==='butterfly'?.44:-.91;
        a.flight=0;this._anchor(a);break
      }
    }
    this._focus();
  }
  _available(a,i){
    const f=this.flowers[i];
    return this.occupied[i]===-1&&this._open(f)&&(f.kind==='both'||f.kind===a.species)
  }
  _open(f){
    return f.source.active!==false&&Number.isFinite(f.p.x+f.p.y+f.p.z+f.n.x+f.n.y+f.n.z)
  }
  _take(a,i){a.flower=i;this.occupied[i]=a.id}
  _release(a){
    a.hold=0;
    if(a.flower>=0){this.occupied[a.flower]=-1;a.previous=a.flower;a.flower=-1}
  }
  _feed(a){
    a.state='feed';a.timer=(a.species==='bee'?1.65:2.4)+a.rand()*3.2;
    a.timer=Math.max(a.hold,a.timer);
    a.visits++;this.visits++;a.elapsed=0;a.flight=0;a.roll=0;a.velocity.set(0,0,0)
  }
  // Direct an active visitor towards a particular blossom during a macro shot.
  // This only changes its goal. Weather, obstructions and startle still apply.
  invite(index,species,hold=6){
    if(!Number.isInteger(index)||!Number.isFinite(hold)||hold<0||!['bee','butterfly'].includes(species))
      throw RangeError('Invalid pollinator invitation');
    const f=this.flowers[index];
    if(!f||!this._open(f)||(f.kind!=='both'&&f.kind!==species))return null;
    const guest=this.agents[this.occupied[index]];
    if(guest?.species===species){
      guest.hold=hold;
      if(guest.state==='feed')guest.timer=Math.max(guest.timer,hold);
      if(species==='butterfly')this.focus=guest.id;
      return guest
    }
    let best=null,score=Infinity;
    for(const a of this.agents){
      if(a.species!==species||a.state==='hidden'||a.state==='return'||a.state==='evade'||a.hold>0)continue;
      const cost=a.position.distanceToSquared(f.p)+(a.flower>=0?.04:0);
      if(cost<score){score=cost;best=a}
    }
    if(!best||guest?.hold>0)return null;
    if(guest)this._loose(guest,.8);
    this._release(best);this._take(best,index);
    best.state='fly';best.hold=hold;best.elapsed=0;
    if(species==='butterfly')this.focus=best.id;
    return best
  }
  _anchor(a){
    const f=this.flowers[a.flower];
    a.normal.copy(f.n).normalize();
    if(a.normal.lengthSq()<.5)a.normal.copy(up);
    a.position.copy(f.p)
  }
  _floor(x,z){
    const height=this.ground(x,z);
    if(!Number.isFinite(height))throw RangeError('Invalid pollinator ground height');
    return height
  }
  _pick(a){
    let best=Infinity,index=-1;
    for(let i=0;i<this.flowers.length;i++)if(this._available(a,i)){
      const f=this.flowers[i];
      const score=(a.position.distanceToSquared(f.p)+.034)*(.42+1.26*a.rand())+(i===a.previous?1.8:0);
      if(score<best){best=score;index=i}
    }
    if(index>=0)this._take(a,index);
    return index>=0
  }
  _loose(a,delay){
    this._release(a);a.state='fly';a.timer=delay;a.elapsed=0;
    const phi=a.rand()*TAU,r=.13+.33*a.rand();
    a.aim.copy(a.position);a.aim.x+=r*Math.cos(phi);a.aim.z+=r*Math.sin(phi);
    a.aim.y+=.16+.19*a.rand()
  }
  _escape(a,p){
    this._release(a);a.state='evade';a.timer=.54+.29*a.rand();a.elapsed=0;
    a.aim.copy(a.position).sub(p);
    if(a.aim.lengthSq()<.0001)a.aim.set(Math.cos(a.phase),.4,Math.sin(a.phase));
    a.aim.y=Math.max(.14,a.aim.y);
    a.aim.normalize().multiplyScalar(.51+.22*a.rand()).add(a.position)
  }
  _step(a,h,day,rain,snow,wind,flow,player,disturbance,eye){
    const fire=a.species==='firefly',bee=a.species==='bee',r=a.rand,t=this.time,p=a.position;
    const needed=activity(fire,bee,day,rain,snow);
    const hidden=a.state==='hidden',sheltering=a.state==='return';
    const active=needed>a.threshold+((hidden||sheltering) ? .045 : -.045);
    if(!active){
      if(hidden)return;
      if(!this.started){
        if(a.state==='feed'){a.visits--;this.visits--}
        this._release(a);a.state='hidden';a.glow=0;a.velocity.set(0,0,0);return
      }
      if(!sheltering){
        this._release(a);a.state='return';a.elapsed=0;
        a.aim.copy(a.shelter);a.aim.x+=Math.cos(a.phase)*.18;a.aim.z+=Math.sin(a.phase)*.18;
        a.aim.y=this._floor(a.aim.x,a.aim.z)-.07
      }
    }else if(hidden||sheltering){
      if(hidden){
        p.copy(a.shelter);
        p.y=this._floor(p.x,p.z)+(this.started?-.055:.22+r()*.54);
        a.velocity.set(0,0,0)
      }
      this._loose(a,.42+r()*.59);
      if(fire)a.state='glow'
    }
    a.timer-=h;a.elapsed+=h;
    const phase=t*a.speed+a.phase;
    if(active&&a.state!=='evade'){
      const d=(disturbance&&p.distanceToSquared(disturbance)<.19)?disturbance:
        (player&&p.distanceToSquared(player)<.115)?player:(eye&&p.distanceToSquared(eye)<.024)?eye:null;
      if(d)this._escape(a,d)
    }
    if(a.flower>=0&&!this._open(this.flowers[a.flower]))this._loose(a,.56);
    if(a.state==='feed'){
      this._anchor(a);
      a.yaw+=h*(.18*Math.cos(phase*1.63)+.079*Math.sin(phase*3.93));
      if(a.timer<=0)this._loose(a,.65+r()*1.14);
    }else if(a.state==='approach'){
      const f=this.flowers[a.flower],u=clamp(a.elapsed/a.duration);
      // The target stays live while the stalk bends. Settle the feet exactly
      // on its plane and retain the same transform throughout the feed.
      const k=smooth(0,1,u);
      p.lerpVectors(a.start,f.p,k);p.y+=.019*Math.sin(Math.PI*k);
      a.normal.copy(f.n).normalize().lerp(up,1-k).normalize();
      if(a.normal.lengthSq()<.5)a.normal.copy(up);
      if(u>=1){this._feed(a);this._anchor(a)}
    }else{
      const returning=a.state==='return';
      if(a.state==='evade'&&a.timer<=0){
        this._loose(a,.36+r()*.64);if(fire)a.state='glow'
      }
      if(a.state==='fly'&&a.flower<0&&a.timer<=0){
        if(!this._pick(a)){
          a.timer=.35+.7*r();a.aim.copy(a.shelter);
          a.aim.x+=.6*(r()-.5);a.aim.z+=.6*(r()-.5);a.aim.y+=.08+.31*r()
        }else a.elapsed=0
      }
      const aim=a.aim;
      if(a.state==='glow'){
        aim.copy(a.shelter);
        aim.x+=.32*Math.cos(phase*1.65)+.19*Math.sin(phase*.67);
        aim.z+=.29*Math.sin(phase*1.28);
        aim.y+=.09+.18*Math.sin(phase*1.55)
      }else if(a.flower>=0){
        const f=this.flowers[a.flower];
        aim.copy(f.n).normalize();
        if(aim.lengthSq()<.5)aim.copy(up);
        aim.multiplyScalar(clamp(1.7*f.radius,.05,.083)).add(f.p);
        if(p.distanceToSquared(aim)<.0025){
          a.start.copy(p);a.state='approach';a.elapsed=0;a.duration=(bee?.34:.53)+.14*r();
          a.velocity.set(0,0,0)
        }else if(a.elapsed>6)this._loose(a,.31+.57*r())
      }
      if(a.state!=='approach'){
        const v=a.velocity,goal=this.temp.subVectors(aim,p),near=a.flower>=0?smooth(.036,.16,goal.length()):1;
        const max=(a.state==='evade'?1.19:returning?.72:bee?.57:fire?.29:.437)*a.speed;
        goal.multiplyScalar(bee?5.5:4.2).clampLength(0,max);
        if(!returning){
          const drift=(fire?.045:bee?.076:.143)*near;
          goal.y+=drift*Math.sin(phase*(bee?16:9));
          goal.x+=drift*Math.cos(phase*7.1)+wind*near*flow.x*.063;
          goal.z+=drift*Math.sin(phase*4.83)+wind*near*flow.z*.063;
          const floor=this._floor(p.x,p.z);
          if(p.y<floor+.123)goal.y=Math.max(goal.y,(floor+.123-p.y)*5);
          for(const o of this.obstacles){
            const x=p.x-o.x,z=p.z-o.z,d=x*x+z*z,reach=o.radius+.115;
            if(d<reach*reach){
              if(d<1e-8){
                goal.x+=reach*9*Math.cos(a.phase);goal.z+=reach*9*Math.sin(a.phase)
              }else{
                const j=Math.sqrt(d),k=(reach-j)*9/j;
                goal.x+=x*k+z*k*.47;goal.z+=z*k-x*k*.47
              }
            }
          }
        }
        v.lerp(goal,1-Math.exp(-(bee?12:7.8)*h));p.addScaledVector(v,h);
        if(v.x*v.x+v.z*v.z>.001){
          const delta=Math.atan2(v.x,v.z)-a.yaw,turn=Math.atan2(Math.sin(delta),Math.cos(delta));
          a.yaw+=turn*(1-Math.exp(-h*7.1));a.roll=damp(a.roll,clamp(-turn*.65,-.55,.55),7,h)
        }
        a.normal.lerp(up,1-Math.exp(-h*12)).normalize();
        if(returning&&(p.distanceToSquared(aim)<.0015||a.elapsed>6)){
          a.state='hidden';a.glow=0;a.velocity.set(0,0,0)
        }
      }
    }
    a.flight=damp(a.flight,a.state==='feed'?0:a.state==='approach'?1-smooth(.37,1,a.elapsed/a.duration):1,12,h);
    if(fire)a.glow=(.23+.77*(.5+.5*Math.sin(phase*3.05+.47*Math.sin(phase)))**2)*clamp(needed*1.29);
    if(bee)a.angle=.115+.055*Math.sin(phase*5.2)+a.flight*(.22+.127*Math.sin(phase*12.7));
    else{
      const fold=.41+.28*Math.sin(phase*2.35)+.12*Math.cos(phase*3.8);
      const flutter=.55+.65*Math.sin(phase*26+.55*Math.sin(phase*4.6));
      a.angle=lerp(fold,flutter,a.flight)
    }
  }
  _focus(){
    let a=this.agents[this.focus];
    if(!a||a.state==='hidden'||a.state==='return'){
      a=this.agents.find(b=>b.state==='feed')||this.agents.find(b=>b.state!=='hidden'&&b.state!=='return');
      this.focus=a?.id??-1
    }
    if(a)this.target.copy(a.position).addScaledVector(a.normal,.006*a.scale);
    else if(this.flowers.length&&this._open(this.flowers[0]))this.target.copy(this.flowers[0].p)
  }
  _draw(camera,height){
    const view=this.view,batches=this.batches,list=this.candidates;
    for(const mesh of batches)mesh.count=0;
    list.length=0;
    for(const a of this.agents){
      const p=a.position,r=a.radius*a.scale,glow=a.species==='firefly';
      const px=camera?view.pixels(p.x,p.y,p.z,r,glow?5:1.28):48;
      a.pixels=px;
      a.visible=a.state!=='hidden'&&px>(glow?.18:a.visible?.65:1.12);
      if(!a.visible){a.near=false;continue}
      a.rank=px*(a.near?1.27:1);
      if(!glow&&this.maxDetail&&a.rank>=(this.low?69:44))list.push(a);
      a.near=false
    }
    list.sort(byRank);this.near=Math.min(this.maxDetail,list.length);
    for(let i=0;i<this.near;i++)list[i].near=true;
    if(this.halo)this.halo.material.uniforms.imageHeight.value=height;
    this.visible=0;
    for(const a of this.agents)if(a.visible){
      this.visible++;
      this.tilt.setFromUnitVectors(up,a.normal);
      this.euler.set(-clamp(a.velocity.y*.58,-.34,.34)*a.flight,a.yaw,a.roll*a.flight,'YXZ');
      this.rot.setFromEuler(this.euler).premultiply(this.tilt);
      this.size.setScalar(.064*a.scale);
      this.matrix.compose(a.position,this.rot,this.size);
      const phase=((this.time*a.speed+a.phase)*2.65)%(TAU*25);
      const mesh=this.meshes[a.near?a.species+'Near':a.species];
      const glow=a.species==='firefly';
      submit(mesh,this.matrix,a.angle,a.flight,phase,glow?a.glow:a.variant);
      if(a.species==='bee'&&a.pixels>4){
        // Three bounded exposure samples on the closest flying bees. The
        // weights sum to one in optical density, with no extra draw call.
        const outer=a.near ? .28*smooth(.18,.86,a.flight)*smooth(44,106,a.pixels) : 0;
        const spread=.37*a.flight;
        if(outer>.001){
          submit(this.film,this.matrix,a.angle-spread,a.flight,phase+.84,outer);
          submit(this.film,this.matrix,a.angle+spread,a.flight,phase-.84,outer)
        }
        submit(this.film,this.matrix,a.angle,a.flight,phase,outer>.001?1-2*outer:1);
      }
      if(glow&&a.glow>.005)submit(this.halo,this.matrix,0,0,0,a.glow)
    }
    this.triangles=this.calls=this.uploadBytes=0;
    for(const mesh of batches){
      const n=mesh.count;
      mesh.visible=n>0;
      if(!n)continue;
      updateRange(mesh.instanceMatrix,n);updateRange(mesh.geometry.attributes.motion,n);
      this.calls++;this.uploadBytes+=80*n;this.triangles+=n*mesh.geometry.index.count/3
    }
  }
  update(dt,{camera,weather={},disturbance=null,player=null,height=1080}={}){
    if(this.disposed)return this;
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(height)||height<=0)throw RangeError('Invalid pollinator step');
    const {day=1,rain=0,snow=0,wind=0,flow}=weather;
    checkWeather(day,rain,snow,wind,flow);checkPoint(disturbance);checkPoint(player);
    if(camera){
      this.group.updateWorldMatrix(true,false);
      this.view.update(camera,height,this.group.matrixWorld);
      this.eye.copy(this.view.eye).applyMatrix4(this.inverse.copy(this.group.matrixWorld).invert())
    }
    this.flow.set(flow?.x??1,0,flow?.z??0).clampLength(0,1);
    if(this.started&&dt===0){
      for(const a of this.agents)if(a.state==='feed'&&this._open(this.flowers[a.flower]))this._anchor(a);
      this._focus();this._draw(camera,height);return this
    }
    const span=Math.min(.2,dt),n=Math.max(1,Math.ceil(span*60-1e-8)),h=span/n;
    this.droppedTime+=dt-span;
    for(let k=0;k<n;k++){
      this.time+=h;
      for(const a of this.agents)this._step(a,h,clamp(day),clamp(rain),clamp(snow),clamp(wind),this.flow,player,disturbance,camera?this.eye:null);
      this.started=true
    }
    this._focus();this._draw(camera,height);return this
  }
  report(){
    let landed=0,active=0,avoiding=0,fireflies=0;
    for(const a of this.agents){
      if(a.state==='feed')landed++;
      if(a.state!=='hidden'){active++;if(a.species==='firefly')fireflies++}
      if(a.state==='evade')avoiding++
    }
    return {count:this.agents.length,visible:this.visible,near:this.near,far:this.visible-this.near,
      active,landed,avoiding,fireflies,visits:this.visits,calls:this.calls,triangles:this.triangles,
      bytes:this.bytes,uploadBytes:this.uploadBytes,droppedTime:this.droppedTime}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.group.removeFromParent();
    for(const mesh of this.batches){mesh.removeFromParent();mesh.dispose();mesh.geometry.dispose()}
    for(const m of this.materials)m.dispose();
    this.ownRig?.dispose();this.ownRig=null;this.meshes={};this.film=this.halo=null;
    this.materials.length=this.batches.length=this.agents.length=this.candidates.length=this.flowers.length=0;
    this.obstacles=[];this.ground=null;this.occupied=new Int16Array(0);
    this.visible=this.near=this.calls=this.triangles=this.bytes=this.uploadBytes=0
  }
}
function byRank(a,b){return b.rank-a.rank||a.id-b.id}

// Two 32 x 32 right-hand silhouettes. Mirror at the centreline. The painter
// resolves 16 sub-samples into each texel once, then hardware mipmaps handle
// smaller projected wings without evaluating the masks for every pixel.
function insectProfile(){
  const side=32,texels=new Uint8Array(8*side*side);
  for(let i=0;i<2*side*side;i++){
    const bee=i<side*side,off=i*4;
    let base=0,accent=0,membrane=0,coverage=0;
    for(let j=0;j<4;j++)for(let k=0;k<4;k++){
      const x=(i%side+(j+.5)/4)/(side*.9);
      const y=(Math.floor(i/side)%side+(k+.5)/4)*2/side-1;
      const body=(x*(bee?3.11:6.25))**2+(y*1.52)**2<1;
      if(body){
        if(bee&&Math.cos(17*y)>-.05&&y<.38)base++;
        coverage++
      }else if(bee){
        if(((x-.55)*1.95)**2+((y-.14-.22*x)*4.2)**2<1){
          accent++;membrane++;coverage+=.43
        }
      }else{
        const fore=((x-.54)*2.17)**2+((y-.07-.43*x)*2.4)**2;
        const hind=((x-.435)*2.61)**2+((y+.26)*2.6)**2;
        const d=Math.min(fore,hind);
        if(d>1)continue;
        if(d<.58)base++;
        else if(d<.82&&Math.sin(y*31+x*10)>.41)accent++;
        coverage++
      }
    }
    texels[off]=Math.round(255*base/16);texels[off+1]=Math.round(255*accent/16);
    texels[off+2]=Math.round(255*membrane/16);texels[off+3]=Math.round(255*coverage/16)
  }
  const map=new DataTexture(texels,side,side*2);
  map.name='Distant insect coverage';
  map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;map.generateMipmaps=true;
  map.needsUpdate=true;return map
}

// Distance tier for an optional second population. Only the atmosphere and the
// clock change each frame. Surface visitors above still own mutable flower slots.
const cloudVertex=`
  attribute vec4 seedA,seedB;
  uniform vec3 lo,span;
  uniform vec4 clockSize,activityLimit,disturbance;
  uniform vec3 windField;
  varying vec2 vLocal;
  varying vec4 vField;
  varying vec3 vMotion;
  const float tau=6.28318530718;
  // Mean of cos(theta) over a centred exposure of angular width 2*x.
  float exposure(float x){
    return abs(x)<.003?1.-x*x*(1./6.):sin(x)/x;
  }
  void main(){
    gl_Position=vec4(2.,2.,2.,1.);
    float tag=floor(seedA.w*6.);
    float species=floor(tag*.5),anchored=tag-2.*species;
    bool bee=species<.5,fire=species>1.5;
    float strength=bee?activityLimit.x:(fire?activityLimit.z:activityLimit.y);
    float threshold=.08+.72*seedB.w;
    float alpha=smoothstep(threshold,threshold+.18,strength);
    if(alpha<.001)return;
    // Integer cycles per 64 seconds keep all oscillators continuous at wrap.
    float t=clockSize.x;
    vec3 rate=floor(vec3(6.,13.,38.)+seedB.xyz*vec3(8.,19.,42.));
    vec3 phi=tau*fract(t*rate+seedB.yzw);
    float flight=1.-anchored*(1.-smoothstep(-.34,.83,cos(phi.x)));
    vec3 centre=lo+seedA.xyz*span;
    vec2 orbit=vec2(cos(phi.y)+.3*sin(phi.x),sin(phi.y)+.22*cos(phi.z));
    float sweep=mix(.068,.27,seedB.w);
    vec3 offset=vec3(orbit.x*sweep,.083+.072*sin(phi.z),orbit.y*sweep);
    offset.xz+=windField.xy*(.033+.032*cos(phi.z));
    centre+=flight*offset;
    centre.y+=.007;
    if(disturbance.w>0.){
      vec3 delta=centre-disturbance.xyz;
      float away=1.-smoothstep(.0,disturbance.w,length(delta));
      centre+=away*vec3(.58*delta.x,.17,.58*delta.z);
      flight=max(flight,away);
    }
    vec4 eye=modelViewMatrix*vec4(centre,1.);
    float diameter=(fire?.078:(bee?.032:.073))*(.86+.25*seedB.x)*clockSize.z*length(modelMatrix[0].xyz);
    if(eye.z>-.5*diameter)return;
    vec4 clip=projectionMatrix*eye;
    float pixels=diameter*.5*clockSize.y*projectionMatrix[1][1]/clip.w;
    float limit=activityLimit.w;
    if(pixels<.25||pixels>1.6*limit)return;
    float width=clamp(pixels,3.8,limit);
    alpha*=min(1.,pixels*pixels/(3.8*3.8))*(1.-smoothstep(limit,1.6*limit,pixels));
    // Blend directions as vectors, avoiding an angular jump at the cycle seam.
    vec2 from=vec2(cos(seedB.y*tau),sin(seedB.y*tau));
    vec2 facing=vec2(cos(phi.y),sin(phi.y));
    vec2 axis=mix(from,facing,.43*flight);
    axis*=inversesqrt(dot(axis,axis));
    vec2 p=position.xy*2.;
    float reach=.78,blur=0.;
    if(fire){
      alpha*=.13+.87*pow(.5+.5*cos(phi.z+.74*sin(phi.y)),3.);
    }else if(pixels>=2.6){
      float cycles=floor(bee?11300.+4100.*seedB.z:244.+211.*seedB.x);
      float angle=tau*fract(t*cycles+seedB.w);
      float halfWidth=(.5*tau/64.)*cycles*clockSize.w;
      float c=cos(angle),mean=c*exposure(halfWidth);
      float meanSquare=.5+.5*(2.*c*c-1.)*exposure(2.*halfWidth);
      float amplitude=bee?.22:.29;
      // Analytic mean and spread of *projected width*, not a swept ray volume.
      reach=mix(bee?.38:.77+.11*cos(phi.z),.67+amplitude*mean,flight);
      blur=flight*amplitude*sqrt(max(0.,meanSquare-mean*mean));
    }
    reach=min(1.,reach+.37*blur);
    float detail=fire?0.:smoothstep(2.6,4.6,pixels);
    p*=mix(vec2(1.),vec2(min(1.,1.09*reach),bee?.82:.91),detail);
    vec2 xy=mat2(axis.x,axis.y,-axis.y,axis.x)*p;
    clip.xy+=xy*vec2(projectionMatrix[0][0]/projectionMatrix[1][1],1.)*(width*clip.w/clockSize.y);
    gl_Position=clip;
    vLocal=p;
    vField=vec4(species,seedB.x,alpha,detail);
    vMotion=vec3(1./reach,blur,1./width);
  }
`;
const cloudFragment=`
  uniform sampler2D profileMap;
  varying vec2 vLocal;
  varying vec4 vField;
  varying vec3 vMotion;
  void main(){
    bool fire=vField.x>1.5,bee=vField.x<.5;
    vec2 p=vLocal;
    float r=dot(p,p);
    float a=vField.z;
    vec3 dark=vec3(.038,.021,.015),honey=vec3(.93,.43,.042);
    vec3 pigment=vField.y<.34?vec3(.009,.4,.85):(vField.y<.65?vec3(1.,.23,.019):vec3(1.,.74,.19));
    vec3 rgb=bee?mix(dark,honey,.58):pigment;
    if(fire){
      rgb=vec3(.82,1.,.12);
      a*=.52*exp(-5.4*r)+1.4*exp(-33.*r);
    }else{
      float alpha=clamp(1.13-1.3*r,0.,1.);
      if(vField.w>0.){
        vec2 q=vec2(abs(p.x)*vMotion.x*.9,p.y*.25+(bee?.25:.75));
        vec4 mask=texture2D(profileMap,q);
        vec3 detail=mix(mix(dark,bee?honey:pigment,mask.r),vec3(.71,.81,.76),mask.g);
        rgb=mix(rgb,detail,vField.w);
        alpha=mix(alpha,mask.a*(1.-1.6*vMotion.y*mask.b),vField.w);
      }
      a*=alpha;
    }
    gl_FragColor=vec4(rgb,clamp(a,0.,1.));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb*=gl_FragColor.a;
    if(fire)gl_FragColor.a=0.;
  }
`;

// Preserve particleBatch's 16-byte layout. The first 8 bytes now encode one
// position relative to the enclosing meadow and a species/anchor tag. The other
// 8 bytes retain their original per-insect random values.
function seedCloud(geometry,sources,counts,min,max){
  const lo=min.clone(),hi=max.clone(),slots={bee:[],butterfly:[],both:[]};
  for(const f of sources)if(f.source.active!==false){
    lo.min(f.p);hi.max(f.p);slots[f.kind].push(f.p)
  }
  const span=hi.sub(lo),extent=max.clone().sub(min),position=new Vector3();
  const data=geometry.attributes.seedA.data.array;
  let offset=0,anchored=0;
  for(let kind=0;kind<3;kind++){
    const preferred=slots[tags[kind]];
    for(let i=0;i<counts[kind];i++,offset+=8){
      const f=kind===2?null:(preferred.pop()||slots.both.pop());
      if(f){position.copy(f);anchored++}
      else position.set(data[offset],data[offset+1],data[offset+2]).multiplyScalar(1/65535).multiply(extent).add(min);
      position.sub(lo).divide(span);
      data[offset]=um(position.x);data[offset+1]=um(position.y);data[offset+2]=um(position.z);
      data[offset+3]=um((kind*2+(f?1.5:.5))/6)
    }
  }
  geometry.boundingSphere=new Sphere(lo.clone().addScaledVector(span,.5),span.length()*.5+1.3);
  return {lo,span,anchored}
}

export class PollinatorCloud {
  constructor({flowers=[],min=[-5,.3,-2.5],max=[5,1.05,0],seed=43,
    bees=96,butterflies=64,fireflies=72,size=1,pixelLimit=24,shutter=1/60}={}){
    const counts=[bees,butterflies,fireflies],count=bees+butterflies+fireflies;
    if(!counts.every(n=>Number.isInteger(n)&&n>=0)||count<=0||count>65535||
       !Number.isInteger(seed)||!Array.isArray(flowers)||flowers.length>65535||
       ![min,max].every(a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite))||
       !min.every((n,i)=>n<max[i])||
       !Number.isFinite(size)||size<=0||size>3||!Number.isFinite(pixelLimit)||pixelLimit<4||pixelLimit>64||
       !Number.isFinite(shutter)||shutter<0||shutter>.2)throw RangeError('Invalid pollinator cloud');
    const sources=normalizeFlowers(flowers);
    const geometry=particleBatch(count,seed);
    const {lo,span,anchored}=seedCloud(geometry,sources,counts,new Vector3(...min),new Vector3(...max));
    this.time=0;this.count=count;this.counts=counts;this.anchored=anchored;this.disposed=false;
    this.seedBytes=geometry.attributes.seedA.data.array.byteLength;
    const profile=bees+butterflies?insectProfile():null;
    this.profileBytes=profile?.image.data.byteLength??0;
    this.bytes=this.seedBytes+this.profileBytes+geometry.index.array.byteLength+geometry.attributes.position.array.byteLength;
    this.uniforms={
      profileMap:{value:profile},
      lo:{value:lo},span:{value:span},clockSize:{value:new Vector4(0,1080,size,shutter)},
      activityLimit:{value:new Vector4(1,1,0,pixelLimit)},disturbance:{value:new Vector4(0,0,0,0)},
      windField:{value:new Vector3()}
    };
    const material=new ShaderMaterial({
      name:'Distant meadow insects',uniforms:this.uniforms,vertexShader:cloudVertex,fragmentShader:cloudFragment,
      transparent:true,depthWrite:false,blending:CustomBlending,premultipliedAlpha:true,
      blendSrc:OneFactor,blendDst:OneMinusSrcAlphaFactor
    });
    this.group=new Group();this.group.name='Distant pollinators';this.group.userData.noBake=true;
    this.mesh=new Mesh(geometry,material);this.mesh.name=material.name;this.mesh.userData.noBake=true;
    this.mesh.matrixAutoUpdate=false;this.group.add(this.mesh);this.update(0)
  }
  update(dt,{weather={},disturbance=null,player=null,height=1080}={}){
    if(this.disposed)return this;
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(height)||height<=0)throw RangeError('Invalid pollinator step');
    const {day=1,rain=0,snow=0,wind=0,flow}=weather;
    checkWeather(day,rain,snow,wind,flow);checkPoint(disturbance);checkPoint(player);
    this.time=(this.time+dt%64)%64;
    const {clockSize,activityLimit,windField,disturbance:scare}=this.uniforms;
    clockSize.value.x=this.time/64;clockSize.value.y=height;
    const a=activityLimit.value;
    a.x=activity(false,true,day,rain,snow);
    a.y=activity(false,false,day,rain,snow);
    a.z=activity(true,false,day,rain,snow);
    const p=disturbance||player;
    if(p)scare.value.set(p.x,p.y,p.z,disturbance ? .44 : .34);
    else scare.value.w=0;
    windField.value.set(flow?.x??1,flow?.z??0,0).clampLength(0,1).multiplyScalar(clamp(wind));
    const n=this.counts;
    this.mesh.visible=!!(n[0]&&a.x>.08||n[1]&&a.y>.08||n[2]&&a.z>.08);
    return this
  }
  report(){
    const calls=this.mesh?.visible?1:0;
    return {count:this.count,anchored:this.anchored,bytes:this.bytes,seedBytes:this.seedBytes,profileBytes:this.profileBytes,uploadBytes:0,
      calls,triangles:calls*this.count*2}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.group.removeFromParent();this.mesh.removeFromParent();
    this.uniforms.profileMap.value?.dispose();
    this.mesh.material.dispose();this.mesh.geometry.dispose();this.mesh=null;this.uniforms=null;
    this.count=this.anchored=this.seedBytes=this.profileBytes=this.bytes=0
  }
}
