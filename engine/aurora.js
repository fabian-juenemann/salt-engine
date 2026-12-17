import {
  BackSide, BoxGeometry, Color, DataTexture, LinearFilter, Mesh,
  RepeatWrapping, ShaderMaterial, Vector3
} from 'three';
import {random} from './math.js';

// Periodic azimuth and time. The first two channels are independent broad
// displacements. The last two carry individual rays and scatter.
function striations(seed){
  const next=random(seed),w=1024,h=64,bytes=new Uint8Array(w*h*4);
  function paint(channel,width,height,amount){
    const knots=Float32Array.from({length:width*height},()=>next());
    for(let j=0;j<h;j++){
      const fy=j*height/h,y=Math.floor(fy),row=y*width,below=((y+1)%height)*width;
      const t=fy-y,b=t*t*(3-2*t);
      for(let i=0;i<w;i++){
        const fx=i*width/w,x=Math.floor(fx),q=(x+1)%width;
        const u=fx-x,a=u*u*(3-2*u);
        const p=knots[row+x]*(1-a)+knots[row+q]*a;
        const r=knots[below+x]*(1-a)+knots[below+q]*a;
        bytes[(j*w+i)*4+channel]+=amount*((1-b)*p+b*r);
      }
    }
  }
  paint(0,14,4,185);paint(0,53,9,65);
  paint(1,42,6,171);paint(1,162,20,78);
  paint(2,493,9,123);paint(2,w,20,132);
  paint(3,w,h,255);
  const texture=new DataTexture(bytes,w,h);
  texture.wrapS=texture.wrapT=RepeatWrapping;
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.name='Aurora ray profiles';texture.needsUpdate=true;
  return texture
}

const fragment=`
  uniform sampler2D profileMap;
  uniform vec3 lowerLight,upperLight,horizon,zenith,moon;
  uniform float power,clock,heading,starPower,moonRadius;
  varying vec3 skyRay;
  const float tau=6.28318530718;
  // Altitude is the slope of a sight line. A bright lower edge and a longer
  // extinction tail separate short green rays from the high violet canopy.
  vec3 arc(float az,float slope,float phase,float distanceScale){
    float angle=az*tau;
    vec3 fold=texture2D(profileMap,vec2(az+phase*.033,.07+phase*.19)).rgb;
    float foot=.228+.086*sin(angle*5.+.8+phase*.72)
      +.033*cos(angle*12.-.43-phase)+.15*(fold.r-.5)+.043*(fold.g-.5);
    float h=slope*distanceScale-foot;
    float scroll=az+.019*sin(angle*8.+phase)+.0065*fold.x+.024*phase;
    vec3 bars=texture2D(profileMap,vec2(scroll+h*.014,.46+phase*.26)).rgb;
    float shade=clamp(.17+1.04*fold.r+.92*bars.g-.27,.13,1.42);
    float beams=(.37+bars.b*1.14)*(.49+.87*bars.g);
    float start=smoothstep(-.021,.021,h);
    float fade=max(h,0.)/(.55+.53*fold.r+.75*bars.g);
    float body=start*exp2(-fade*19.)*beams;
    float halo=exp2(-abs(h)*18.)*.127;
    float veil=start*exp2(-fade*6.8)*smoothstep(.033,.26,h)*(.31+1.14*bars.b)*(.41+.74*bars.g);
    return shade*(lowerLight*(body+halo)+upperLight*veil);
  }
  vec3 stars(vec2 p,float period,float energy){
    vec2 cell=floor(p);
    cell.x=mod(cell.x,period);
    vec2 uv=(cell+vec2(.5))*vec2(1./1024.,1./64.);
    float tag=texture2D(profileMap,uv).a;
    vec2 jitter=texture2D(profileMap,uv+vec2(.391,.43)).ba-.5;
    float r=length(fract(p)-.5-jitter*.65);
    float width=clamp(.065+.12*fwidth(p.y),.06,.22);
    float dotLight=1.-smoothstep(.0,width,r);
    return mix(vec3(.48,.69,1.),vec3(1.,.89,.71),jitter.y+.5)
      *energy*dotLight*smoothstep(.72,1.,tag);
  }
  void main(){
    vec3 d=normalize(skyRay);
    float longitude=atan(d.x,d.z+1.e-7)/tau;
    float y=max(.0,d.y),slope=y/max(.06,length(d.xz));
    vec3 radiance=mix(horizon,zenith,1.-exp2(-10.*y));
    vec2 canvas=vec2(longitude,asin(clamp(d.y,-1.,1.))/tau);
    float night=smoothstep(.005,.2,y)*(1.-smoothstep(.86,1.,y));
    radiance+=starPower*night*(stars(canvas*470.,470.,.95)+stars(canvas*829.+.3,829.,.27));
    float az=longitude-heading/tau;
    float t=clock*.093;
    vec3 curtains=arc(az,slope,t,1.)+.46*arc(az+.312,slope,t*.73+1.5,1.45);
    radiance+=power*curtains*smoothstep(.0,.125,y)*(1.-smoothstep(.74,.97,y));
    float radius=max(moonRadius,.0001);
    float r=length(d-moon)/radius,aa=max(fwidth(r),.001);
    float maria=texture2D(profileMap,canvas*6.).g;
    float disc=1.-smoothstep(1.-aa,1.+aa,r);
    vec3 halo=vec3(.39,.66,1.)*(.46*exp2(-r*.96)+.08*exp2(-r*.21));
    if(moonRadius>0.)radiance+=halo+disc*vec3(1.13,1.06,.91)*(.82+.24*maria);
    gl_FragColor=vec4(radiance,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const slot=value=>({value});
function exposure(value){
  if(!Number.isFinite(value)||value<0)throw RangeError('Expected non-negative radiance');
  return value
}
export class Aurora{
  constructor({
    seed=8621,lower=0x40f9ba,upper=0xad72fa,horizon=0x466ba5,zenith=0x070b29,
    heading=0,moon=[-.235,.205,1],moonRadius=.025,stars=1,power=.93
  }={}){
    if(!Number.isInteger(seed)||!Number.isFinite(heading)||!Number.isFinite(moonRadius)||
       moonRadius<0||moonRadius>.5||moon?.length!==3||
       !moon.every(Number.isFinite)||Math.hypot(...moon)<1e-8)throw RangeError('Bad aurora options');
    exposure(stars);exposure(power);
    this.profile=striations(seed);
    const uniforms=this.uniforms={
      lowerLight:slot(new Color(lower)),upperLight:slot(new Color(upper)),
      zenith:slot(new Color(zenith)),horizon:slot(new Color(horizon)),
      heading:slot(heading),moon:slot(new Vector3(...moon).normalize()),
      moonRadius:slot(moonRadius),starPower:slot(stars),
      clock:slot(0),power:slot(power),profileMap:slot(this.profile)
    };
    const material=new ShaderMaterial({
      name:'Salt aurora',uniforms,side:BackSide,depthWrite:false,
      vertexShader:`
        varying vec3 skyRay;
        void main(){
          skyRay=position;
          vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
          gl_Position=p.xyww;
        }`,
      fragmentShader:fragment
    });
    this.mesh=new Mesh(new BoxGeometry(2,2,2),material);
    this.mesh.name='Polar sky';this.mesh.renderOrder=9000;
    this.mesh.frustumCulled=false;this.mesh.userData.noBake=true;
    this.disposed=false
  }
  seek(seconds,power=this.uniforms.power.value){
    if(this.disposed)throw Error('Aurora disposed');
    if(!Number.isFinite(seconds))throw RangeError('Expected a finite time');
    this.uniforms.power.value=exposure(power);
    this.uniforms.clock.value=seconds;
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.mesh.removeFromParent();
    this.mesh.material.dispose();this.mesh.geometry.dispose();this.profile.dispose()
  }
}
