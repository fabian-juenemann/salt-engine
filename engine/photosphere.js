/*!
 * The local ray and 3D field approach adapts Three.js r187
 * examples/webgl_volume_cloud.html (MIT, copyright 2010-2026 three.js
 * authors, see NOTICE.txt). ImprovedNoise is imported from the same package.
 * The star, its cellular structure and the magnetic strands are procedural.
 */
import {
  AdditiveBlending,BackSide,BufferAttribute,BufferGeometry,DoubleSide,Group,
  LinearMipmapLinearFilter,Matrix4,Mesh,ShaderMaterial,Sphere,SphereGeometry,Vector3
} from 'three';
import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js';
import {random,TAU} from './math.js';
import {turbulenceVolume} from './turbulence.js';
import {kelvinColor} from './photometry.js';

const U=value=>({value}),empty={};
const {sin,cos,sqrt,PI}=Math;

// The first three channels are Salt's periodic fBm. Replace the derivative
// with distance to the walls between convection cells. Evaluate the 27
// neighbours just once at load time, including a one-cell periodic apron.
function convection(size,seed){
  const field=turbulenceVolume(size,seed),bytes=field.image.data,rand=random(seed^0x20bb41);
  const n=size/8,stride=n+2,slab=stride*stride;
  const centers=new Float32Array(3*n**3),points=new Float32Array(3*stride**3);
  for(let i=0;i<centers.length;i++)centers[i]=.08+.84*rand();
  for(let z=-1,k=0;z<=n;z++)for(let y=-1;y<=n;y++)for(let x=-1;x<=n;x++){
    const i=3*((x+n)%n+n*((y+n)%n+n*((z+n)%n)));
    points[k++]=x+centers[i];points[k++]=y+centers[i+1];points[k++]=z+centers[i+2]
  }
  // Visit each seed once per row. Its shared YZ term rejects distant
  // neighbours before evaluating up to three cells along X.
  const first=new Float64Array(size),second=new Float64Array(size);
  const offsets=[1,0,2];
  const a=new Float64Array(size);for(let x=0;x<size;x++)a[x]=(x+.5)/8;
  for(let z=0,j=3;z<size;z++)for(let y=0;y<size;y++){
    first.fill(9);second.fill(9);
    const b=(y+.5)/8,c=(z+.5)/8;
    for(let k=0;k<3;k++)for(let l=0;l<3;l++){
      let m=3*(slab*((z>>3)+offsets[k])+stride*((y>>3)+offsets[l]));
      for(let i=0;i<stride;i++,m+=3){
        const py=points[m+1]-b,pz=points[m+2]-c,base=py*py+pz*pz;
        const px=points[m],end=Math.min(size,8*(i+1));
        for(let x=Math.max(0,8*(i-2));x<end;x++){
          if(base>=second[x])continue;
          const dx=px-a[x],d=base+dx*dx;
          if(d<first[x]){second[x]=first[x];first[x]=d}else if(d<second[x])second[x]=d
        }
      }
    }
    for(let x=0;x<size;x++,j+=4)
      bytes[j]=Math.min(255,Math.round((sqrt(second[x])-sqrt(first[x]))*668))
  }
  field.name='Photosphere convection';field.generateMipmaps=true;
  field.minFilter=LinearMipmapLinearFilter;
  return field
}

const settings=`
uniform highp sampler3D field;
uniform vec3 eye,tint;
uniform float time,shade,intensity,activity,frequency;
uniform bool lean,hdr;
`;
// Leave space for overlapping additive strands in half-float scene targets.
const output=ceiling=>`
  c=max(c*tint*intensity,vec3(0.));
  if(!hdr)c=c/(1.+c);
  gl_FragColor=vec4(min(c,vec3(${ceiling})),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const shellVS=`
varying vec3 localPoint;
void main(){
  localPoint=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;

// The coarse flow advects the fine cells in a continuous 3D domain.
const bodyFS=settings+`
varying vec3 localPoint;
uniform vec3 poles[8];
float pole(vec3 p,int i){
  vec3 d=p-poles[i];return dot(d,d);
}
void main(){
  vec3 n=normalize(localPoint);
  float mu=clamp(dot(n,normalize(eye-localPoint)),0.,1.);
  vec3 p=n*frequency;
  vec3 drift=vec3(.0081,-.0052,.0047)*time;
  vec4 a=texture(field,p.yzx*.84+drift);
  vec3 warp=a.rgb-.5;
  vec4 b=texture(field,p.zxy*2.53+warp*.45-drift.yzx);
  vec3 deep=p+warp*.029+(b.rgb-.5)*.021;
  vec4 c0=texture(field,deep*6.87+drift.yzx*1.8);
  vec3 flow=(b.brg-.5)*.43+(c0.rgb-.5)*.29;
  vec4 cells=texture(field,deep.yzx*22.38+flow-drift*2.1);
  vec4 fine=texture(field,p.zxy*72.91+flow.zxy+(cells.rgb-.5)*.32+drift.zxy*3.1);
  float grit=0.;
  if(!lean){
    vec4 dust=texture(field,p*153.7+(fine.gbr-.5)*.43-drift*3.5);
    grit=(dust.a-.43)*.09+(dust.r-.5)*.22;
  }
  float heat=.51+dot(warp,vec3(.52,-.17,.23))+.53*(b.g-.5)+.46*(c0.b-.5);
  heat+=.10*(b.a-.43)+.19*(c0.a-.43)+.26*(cells.a-.43)+.30*(fine.a-.43)+grit;
  // Dark downflow lanes alternate with narrow magnetic bright points.
  float knots=smoothstep(.57,.81,fine.r)*smoothstep(.48,.78,cells.g);
  heat+=.37*knots-.065*(1.-smoothstep(.043,.235,cells.a));
  vec3 q=n+(b.rgb-.5)*.027+(c0.bgr-.5)*.016+(cells.rgb-.5)*.008;
  float large=min(min(pole(q,0),pole(q,1)),min(pole(q,2),pole(q,3)));
  float small=min(min(pole(q,4),pole(q,5)),min(pole(q,6),pole(q,7)));
  float d=min(large*1080.,small*1920.);
  float halo=exp2(-.21*d);
  float umbra=1.-smoothstep(.13,.41,d);
  float penumbra=1.-smoothstep(.42,1.35,d+.40*(cells.a-.43));
  float plage=activity*halo*(.48+.85*c0.g);
  heat+=plage*(.194+.32*(cells.b-.5));
  heat=clamp(heat,.0,1.2);

  vec3 low=vec3(.27,.018,.002),mid=vec3(1.64,.316,.028);
  vec3 plasma=mix(low,mid,smoothstep(.04,.55,heat));
  plasma=mix(plasma,vec3(3.75,1.66,.214),smoothstep(.45,.87,heat));
  plasma+=vec3(4.1,3.8,1.9)*smoothstep(.785,1.125,heat);
  vec3 c=mix(vec3(6.+heat*8.)*vec3(1.,.94,.83),plasma,shade);
  float spot=clamp(activity,0.,1.)*(.65*penumbra+.285*umbra);
  c*=1.-spot;
  c+=vec3(1.8,.59,.060)*plage*plage*(1.-penumbra)*(.33+knots);
  // Wavelength-dependent limb darkening. The warm chromosphere forms a
  // separate, thin rim just before the optically thin coronal column.
  c*=mix(vec3(.43,.285,.20),vec3(1.),mu*(1.31-.31*mu));
  float rim=exp2(-mu*mu*72.);
  c+=vec3(.99,.158,.018)*rim*(.34+1.25*b.r+.52*c0.a);
  ${output('8192.')}
}`;

// Integrate two exponential scale heights along the tangent column. Samples
// on either side of the nearest point bring distinct streamers into view
// as the observer crosses the outer shell. The rear faces remain behind the
// opaque body, so the shell never lights its own far side through the disc.
const coronaFS=settings+`
varying vec3 localPoint;
void main(){
  vec3 ray=normalize(localPoint-eye);
  float offset=-dot(eye,ray);
  vec3 closest=eye+ray*max(offset,0.);
  float h=max(0.,length(closest)-1.);
  // When the observer enters the shell the minimum of the chord can lie
  // behind the eye. Use a smooth, strictly forward point for the texture
  // domain. Clamping that coordinate to the eye would project a sharp seam.
  float path=.5*(offset+sqrt(offset*offset+.138));
  vec3 strandCentre=eye+ray*path;
  vec3 radial=normalize(strandCentre);
  float column=.5+.5*offset*inversesqrt(.047+offset*offset);
  vec3 drift=vec3(.009,.004,-.007)*time;
  vec4 bank=texture(field,radial.zxy*frequency*1.19+drift);
  vec3 sweep=(bank.rgb-.5)*(.14+.83*h)+drift.yzx*.31;
  vec3 p=radial*frequency+vec3(-radial.z,.1,radial.x)*((bank.g-.46)*1.05*h);
  vec4 wind=texture(field,p*5.79+sweep);
  float eddy=wind.b;
  if(!lean){
    float wing=.042+.24*h;
    vec3 nearSide=normalize(strandCentre-ray*(wing*path/(wing+path)));
    vec3 farSide=normalize(strandCentre+ray*wing);
    eddy=.46*eddy+.27*texture(field,nearSide*frequency*5.79+sweep).b
                  +.27*texture(field,farSide*frequency*5.79+sweep).b;
  }
  vec4 fine=texture(field,p.zxy*27.4+sweep+(wind.rgb-.5)*.24);
  float stalk=smoothstep(.27,.75,bank.r+.39*(bank.g-.5));
  float thread=1.-smoothstep(.004,.166,abs(eddy-.51+(.5-fine.g)*.55));
  float jet=.32+1.62*wind.a+.84*fine.r;
  float plume=.41+.51*stalk+thread*(.05+.28*stalk)+.23*fine.g;
  // Follow the emitting footpoint on the tangent circle. A slow bend
  // with height gives the outer streamers a stronger radial coherence.
  float horizon=inversesqrt(max(1.,dot(eye,eye)));
  vec3 axis=eye*horizon;
  vec3 azimuth=ray-dot(ray,axis)*axis;
  float arc=1.-horizon*horizon;
  vec3 foot=horizon*axis+azimuth*sqrt(arc/max(1.e-7,dot(azimuth,azimuth)));
  vec3 winds=texture(field,foot*frequency*8.15+drift+(.5-bank.gbr)*(.035+.45*h)).rgb;
  float streak=smoothstep(.265,.74,winds.g+.38*(winds.r-.5)+.17*(winds.b-.5));
  plume*=mix(1.,.51+1.04*streak,smoothstep(.35,.8,arc));
  vec3 c=vec3(.94,.157,.023)*jet*exp2(-h*161.);
  c+=vec3(.43,.090,.019)*plume*exp2(-h*(37.-16.*stalk));
  c+=vec3(.115,.046,.017)*plume*plume*exp2(-h*(14.7-4.9*stalk));
  c*=column*(1.-smoothstep(.245,.39,h))*(.62+.38*activity)*mix(2.4,1.,shade);
  ${output('4096.')}
}`;

// Each magnetic strand has its own 3D path, tangent, emission and phase.
// Project a narrow cross-section toward the eye and conserve its integrated
// brightness when a strand becomes thinner than the nominal pixel footprint.
const filamentVS=settings+`
attribute vec3 rail;
attribute vec4 strand;
varying vec4 fibre;
uniform float anglePerPixel;
void main(){
  float along=strand.z,phase=abs(strand.w);
  vec3 n=normalize(position);
  float swell=sin(3.141593*along);
  float wave=sin(time*.85+phase*6.+along*8.)+.42*sin(time*1.31+phase*15.+along*21.);
  vec3 p=position+n*(wave*swell*.0028);
  vec3 line=eye-p;
  float distanceToEye=max(length(line),.00001);
  vec3 view=line/distanceToEye;
  vec3 wing=cross(rail,view);
  float facing=dot(wing,wing);
  wing*=inversesqrt(max(1.e-10,facing));
  float width=abs(strand.x);
  float visible=max(width,distanceToEye*anglePerPixel);
  float energy=strand.y*width/visible*smoothstep(.002,.135,facing);
  float limb=1.-min(1.,abs(dot(n,view)));
  energy*=strand.w<0.?limb*limb:.43+.57*limb;
  p+=wing*visible*sign(strand.x);
  fibre=vec4(sign(strand.x),along,energy,strand.w);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;
const filamentFS=settings+`
varying vec4 fibre;
void main(){
  float q=fibre.x,t=fibre.y,phase=abs(fibre.w);
  float core=exp2(-5.9*q*q);
  float energy=fibre.z*core*activity;
  float fire=.45;
  if(fibre.w<0.){
    energy*=1.-smoothstep(.02,1.,t);
    energy*=.8+.2*sin(time*1.7+phase*37.);
  }else{
    // Plasma condenses along the crest and streams towards both feet.
    float fall=abs(2.*t-1.);
    vec3 uv=vec3(fall*1.34-time*(.17+.08*phase),phase*2.7+.082*q,.071*time+t);
    vec4 gas=texture(field,uv);
    float grain=lean?gas.r:texture(field,uv.yzx*3.1+vec3(0.,q*.13,0.)).b;
    float strandLight=smoothstep(.265,.74,gas.g+.27*(gas.a-.45)+.46*(grain-.5));
    float flow=.21+1.93*strandLight*strandLight;
    float foot=smoothstep(.69,.98,fall);
    fire=clamp(.24+.54*strandLight+.31*foot,0.,1.);
    energy*=flow*(.73+.26*sin(time+phase*53.)+.68*foot);
  }
  vec3 c=mix(vec3(.88,.054,.005),vec3(2.66,.72,.066),fire)*energy;
  c+=vec3(1.,.91,.54)*energy*core*pow(fire,6.);
  c*=mix(1.95,1.,shade);
  ${output('fibre.w<0.?8.:128.')}
}`;

// Centre vector, foot separation / 2, crest height, tilt from north,
// number of strands. The most active arcades face the local +X meridian.
const belts=[
  [.925,.108,-.364,.114,.178,.225,26],
  [.94,-.155,.296,.092,.110,1.02,17],
  [.955,.296,.076,.085,.139,-.46,18],
  [-.91,.384,.119,.093,.147,.56,16],
  [.51,.213,.84,.062,.060,1.18,10],
  [-.33,-.177,.94,.096,.095,-.71,11],
  [.984,-.149,-.081,.059,.067,-.52,10],
  [-.816,-.367,-.479,.076,.093,.94,9],
  [.409,-.284,-.875,.103,.119,-1.23,11],
  [-.461,.206,-.86,.079,.119,.39,10],
  [.738,.225,.635,.066,.049,-.34,8],
  [-.948,-.332,.042,.044,.073,-.33,10],
  [.917,.148,-.376,.082,.107,-.66,11],
  [.917,-.035,-.388,.041,.092,.82,8],
  [.965,.205,-.299,.065,.082,-.21,7]
];

function filaments(lean,rand,poles){
  const spicules=lean?820:1700,noise=new ImprovedNoise();
  const samples=count=>count>17?(lean?52:84):(lean?32:42);
  let pairs=2*spicules,quads=spicules;
  for(const belt of belts){
    const count=belt[6],kept=lean?count-Math.floor(count/3):count;
    pairs+=kept*(samples(count)+1);quads+=kept*samples(count)
  }
  const pos=new Float32Array(pairs*6),rails=new Float32Array(pairs*6);
  const data=new Float32Array(pairs*8),indices=new Uint16Array(quads*6);
  let next=0,index=0;
  const north=new Vector3(0,1,0),tangent=new Vector3();
  function strip(path,width,power,phase){
    const steps=path.length-1;
    for(let i=0;i<=steps;i++){
      const p=path[i],j=next,t=i/steps;
      tangent.subVectors(path[Math.min(i+1,steps)],path[Math.max(0,i-1)]).normalize();
      const w=width*(phase<0?1.-t*.76:.83+.26*sin(t*PI)+.17*sin(t*17.+phase*17.));
      for(let edge=-1;edge<=1;edge+=2,next++){
        p.toArray(pos,3*next);tangent.toArray(rails,3*next);
        const k=4*next;
        data[k]=w*edge;data[k+1]=power;data[k+2]=t;data[k+3]=phase
      }
      if(i<steps){
        indices[index++]=j;indices[index++]=j+1;indices[index++]=j+2;
        indices[index++]=j+1;indices[index++]=j+3;indices[index++]=j+2
      }
    }
  }
  for(const [x,y,z,span,rise,angle,count] of belts){
    const center=new Vector3(x,y,z).normalize();
    const around=new Vector3().crossVectors(north,center).normalize();
    const axis=new Vector3().crossVectors(center,around).multiplyScalar(cos(angle)).addScaledVector(around,sin(angle));
    const across=new Vector3().crossVectors(center,axis);
    if(poles.length<8&&Math.abs(z)>.2){
      poles.push(center.clone().addScaledVector(axis,-span).normalize(),
        center.clone().addScaledVector(axis,span).normalize())
    }
    const steps=samples(count);
    const origin=rand()*121;
    for(let k=0;k<count;k++){
      const t=k/count,frac=.50+.56*t+.066*rand();
      const skew=.46*(rand()-.5),drift=.34*(rand()-.5),phase=rand();
      const wide=k%3===0;
      const width=rise*(wide ? .024+.036*rand():.004+.0105*rand());
      const power=(wide ? .135:.46)*(.68+.76*rand());
      // Preserve the main footpoints across profiles by consuming the same
      // seeds even when a faint secondary strand is omitted.
      if(lean&&k%3===2)continue;
      const path=[];
      for(let j=0;j<=steps;j++){
        const s=j/steps,lift=sin(PI*s),crossing=cos(PI*s);
        const kink=noise.noise(origin+t*.7,s*3.2,phase*.24);
        const fine=noise.noise(phase*7.,origin,s*9.7)*(wide ? .12:.70);
        const a=span*(crossing*(.71+.41*t)+.18*skew+lift*(.202*lift+.204*kink+.056*fine));
        const b=span*(drift*.86+crossing*skew*.46+
          lift*(.31*sin(s*5.+t*5.)+.47*skew+.091*fine));
        const h=rise*frac*lift*(1.+.11*crossing+.14*kink+.042*fine);
        const point=center.clone().addScaledVector(axis,a).addScaledVector(across,b).normalize();
        path.push(point.multiplyScalar(.998+h))
      }
      strip(path,width,power*(lean?1.26:1),phase)
    }
  }
  // Short radial spicules. The same geometry format keeps these in one draw.
  for(let i=0;i<spicules;i++){
    const y=rand()*2-1,h=sqrt(1-y*y),a=rand()*TAU;
    const n=new Vector3(cos(a)*h,y,sin(a)*h);
    const length=.004+.013*rand()**2;
    const tip=n.clone().multiplyScalar(1+length);
    tip.x+=length*sin(a)*.35;tip.y+=length*(rand()-.5)*.51;
    strip([n.multiplyScalar(.999),tip],.00045+.0012*rand(),.32+.67*rand(),-1-rand())
  }
  const g=new BufferGeometry();
  g.setIndex(new BufferAttribute(indices,1));g.setAttribute('position',new BufferAttribute(pos,3));
  g.setAttribute('rail',new BufferAttribute(rails,3));
  g.setAttribute('strand',new BufferAttribute(data,4));
  g.boundingSphere=new Sphere(new Vector3(),1.28);
  return g
}

function surface(r,n){
  return new SphereGeometry(r,n,Math.ceil(n*.55)).deleteAttribute('uv').deleteAttribute('normal')
}
function range(x,lo,hi,name){
  if(!(Number.isFinite(x)&&x>=lo&&x<=hi))throw RangeError('Bad photosphere '+name);
  return x
}
function checked(temperature,intensity,shade,activity){
  range(temperature,1667,25000,'temperature');
  range(intensity,0,65504,'intensity');
  range(shade,0,1,'shade');
  range(activity,0,2,'activity')
}

export class Photosphere{
  constructor({radius=1,temperature=5772,intensity=1,shade=1,activity=1,lean=false,seed=917,hdr=true}={}){
    range(radius,Number.MIN_VALUE,Infinity,'radius');
    if(!Number.isSafeInteger(seed))throw RangeError('Bad photosphere seed');
    checked(temperature,intensity,shade,activity);
    this.temperature=temperature;this.intensity=intensity;this.shade=shade;
    this.activity=activity;this.hdr=hdr;this.lean=lean;this.disposed=false;
    const size=lean?48:64,poles=[],g=filaments(lean,random(seed),poles);
    this.root=new Group();this.root.name='Photosphere';
    this._frame=new Group();this._frame.scale.setScalar(radius);
    this.root.add(this._frame);this._inverse=new Matrix4();
    this._temperature=temperature;
    const uniforms=this.uniforms={
      field:U(convection(size,seed)),frequency:U(64/size),poles:U(poles),time:U(0),
      eye:U(new Vector3(0,0,9)),anglePerPixel:U(.00086),tint:U(kelvinColor(temperature)),
      shade:U(shade),intensity:U(intensity),activity:U(activity),lean:U(!!lean),hdr:U(!!hdr)
    };
    const add=(name,geometry,vertexShader,fragmentShader,side)=>{
      const material=new ShaderMaterial({name,uniforms,vertexShader,fragmentShader});
      const mesh=new Mesh(geometry,material);
      if(side){
        material.side=side;material.blending=AdditiveBlending;material.transparent=true;
        material.depthWrite=false;material.forceSinglePass=true;mesh.renderOrder=17;
        mesh.raycast=()=>{}
      }
      mesh.name=name;this._frame.add(mesh);return mesh
    };
    this.body=add('Solar convection',surface(1,lean?144:216),shellVS,bodyFS);
    this.corona=add('Coronal streamers',surface(1.42,lean?44:72),shellVS,coronaFS,BackSide);
    this.loops=add('Magnetic arcades',g,filamentVS,filamentFS,DoubleSide);
    let bytes=0;
    for(const obj of this._frame.children){
      bytes+=obj.geometry.index.array.byteLength;
      for(const a of Object.values(obj.geometry.attributes))bytes+=a.array.byteLength
    }
    for(let n=size;n;n>>=1)bytes+=n**3*4;
    this.bytes=bytes
  }
  get radius(){return this._frame.scale.x}
  sample(time,camera,{temperature=this.temperature,intensity=this.intensity,shade=this.shade,
    activity=this.activity,hdr=this.hdr,lean=this.lean,height=1080} = empty){
    if(this.disposed)throw Error('Disposed photosphere');
    if(!Number.isFinite(time))throw RangeError('Bad photosphere time');
    if(!camera?.isPerspectiveCamera)throw TypeError('Expected a perspective camera');
    range(height,1,Infinity,'height');checked(temperature,intensity,shade,activity);
    const u=this.uniforms;
    this._frame.rotation.y=(time*.00175)%TAU;
    this._frame.updateWorldMatrix(true,false);camera.updateWorldMatrix(true,false);
    this._inverse.copy(this._frame.matrixWorld).invert();
    u.eye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this._inverse);
    u.anglePerPixel.value=1.77/(height*camera.projectionMatrix.elements[5]);
    u.time.value=time;
    if(this._temperature!==temperature){
      u.tint.value.copy(kelvinColor(temperature));this._temperature=temperature
    }
    u.intensity.value=intensity;u.shade.value=shade;u.activity.value=activity;
    u.lean.value=!!lean;u.hdr.value=!!hdr;
    this.loops.visible=activity>0&&intensity>0;this.corona.visible=intensity>0;
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.root.removeFromParent();this.uniforms.field.value.dispose();
    for(const mesh of [this.body,this.corona,this.loops]){
      mesh.geometry.dispose();mesh.material.dispose();mesh.removeFromParent()
    }
    this._frame.removeFromParent()
  }
}
