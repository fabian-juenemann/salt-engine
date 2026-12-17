import {
  Color,DataTexture,DoubleSide,LinearFilter,LinearMipmapLinearFilter,
  ShaderMaterial,SRGBColorSpace,Vector4
} from 'three';
import {clamp,lerp,TAU} from './math.js';
import {displayLightGLSL} from './cabin-light.js';
import {instrumentAtlas} from './instruments.js';
import {skin,finish} from './packed-parts.js';

const {PI,min,max,cos,sin,abs,round}=Math;
export const flightHeading=p=>((180-(p.yaw??0)*180/PI)%360+360)%360;

// Keep HUD text independent of frame rate. The cockpit shader below still
// follows every rendered pose. Pass milliseconds from a monotonic clock.
export class FlightReadout{
  constructor(interval=.068){
    if(!Number.isFinite(interval)||interval<0)throw RangeError('Expected HUD interval in seconds');
    this.interval=interval;this.reset()
  }
  reset(){
    this.next=0;this.wall=null;this.frames=this.elapsed=0;this.fps=null;
    this.speed=this.altitude=this.climb=this.heading=this.throttle=this.flaps=0;
    this.warning=''
  }
  invalidate(){this.next=0}
  update(p,dt,paused=false,now=performance.now()){
    if(!Number.isFinite(dt)||dt<0||!Number.isFinite(now))throw RangeError('Invalid HUD clock');
    if(!paused&&dt>0){
      const ms=now-this.wall;
      if(this.wall!==null&&ms>0&&ms<1500){this.frames++;this.elapsed+=ms*.001}
      this.wall=now
    }else this.wall=null;
    this.fps=null;
    if(this.elapsed>.51&&this.frames){
      this.fps=round(this.frames/this.elapsed);
      this.frames=this.elapsed=0
    }
    this.next-=dt;
    if(this.next>0&&dt>0)return false;
    this.next=this.interval;
    this.speed=round(1.943844*(p.airspeed??0));
    this.altitude=round(3.28084*(p.altitude??p.y??0));
    this.climb=round((p.vy??p.verticalSpeed??0)*19.685)*10;
    this.heading=flightHeading(p);
    this.throttle=round((p.throttle??0)*100);this.flaps=round((p.flaps??0)*100);
    this.warning=p.grounded?'':p.stalled||p.stall>.52?'stall':
      p.agl<27&&(p.vy??p.verticalSpeed)<-3.5?'terrain':'';
    return true
  }
}

// A north-up overview is built once, optionally from the actual terrain.
// The aircraft marker is projected in the shader. Flying never uploads a map.
export function createFlightMap({waypoints=[],runway={},terrainHeight:height,seaLevel=0,lean=false}={}){
  if(!Array.isArray(waypoints)||waypoints.some(p=>!Number.isFinite(p?.x)||!Number.isFinite(p?.z)))
    throw RangeError('Invalid aircraft waypoint');
  if(!Number.isFinite(seaLevel))throw RangeError('Expected finite sea level');
  if(height!=null&&typeof height!=='function')throw TypeError('Expected terrainHeight callback');
  for(const key of ['x','z','yaw','length','width'])if(runway[key]!=null&&
      (!Number.isFinite(runway[key])||(key==='length'||key==='width')&&runway[key]<=0))
    throw RangeError('Invalid runway.'+key);
  const w=lean?112:152,h=lean?70:96;
  const {x=0,z=0,length=1100,width=32,yaw=0}=runway;
  const m=length*.5;
  let west=x-m,east=x+m,north=z-m,south=z+m;
  for(const p of waypoints){
    west=min(west,p.x);east=max(east,p.x);north=min(north,p.z);south=max(south,p.z)
  }
  const cx=(west+east)/2,cz=(north+south)/2;
  const pitch=1.27*max((south-north)/h,(east-west)/w,21),dx=w*pitch,dz=h*pitch;
  const data=new Uint8Array(w*h*4),relief=new Float32Array(w*h);
  if(height)for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const a=height(cx+(i+.5-w/2)*pitch,cz-(j+.5-h/2)*pitch);
    relief[j*w+i]=Number.isFinite(a)?a-seaLevel:0
  }
  const point=p=>[(p.x-cx)/pitch+w/2,h/2-(p.z-cz)/pitch];
  const route=waypoints.map(point);
  const c=cos(yaw),s=sin(yaw);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const p=j*w+i,k=p*4,y=relief[p];
    const gradient=(relief[i?p-1:p]-y+.59*(relief[j?p-w:p]-y))/pitch;
    const shade=clamp(1+.48*gradient,.55,1.52);
    const hill=clamp(y/590),snow=clamp((y-516)/300);
    let r=17,g=58,b=86;
    if(y>0){
      const contour=y>60&&y%90<11?.81:1;
      r=(63+118*hill+43*snow)*shade*contour;
      g=(124+13*hill+78*snow)*shade*contour;
      b=(99-17*hill+139*snow)*shade*contour
    }else if(height){
      const shore=clamp(1+y/55);
      r=15+11*shore;g+=55*shore;b+=48*shore
    }
    const a=cx+(i+.5-w/2)*pitch-x,d=cz-(j+.5-h/2)*pitch-z;
    if(abs(c*a-s*d)<max(width*.5,.92*pitch)&&abs(s*a+c*d)<m){r=245;g=239;b=196}
    data[k]=min(255,r);data[k+1]=min(255,g);data[k+2]=min(255,b);data[k+3]=255
  }
  function dot(x,y,r,colour){
    for(let j=max(0,Math.floor(y-r));j<=min(h-1,y+r);j++)
      for(let i=max(0,Math.floor(x-r));i<=min(w-1,x+r);i++){
        const d=(i+.5-x)**2+(j+.5-y)**2;
        if(d>r*r)continue;
        const k=(j*w+i)*4;
        for(let l=0;l<3;l++)data[k+l]=colour[l]
      }
  }
  const path=[245,116,211];
  for(let i=1;i<route.length;i++){
    const a=route[i-1],b=route[i],n=Math.ceil(2*Math.hypot(a[0]-b[0],a[1]-b[1]));
    for(let j=0;j<n;j++)
      dot(lerp(a[0],b[0],j/n),lerp(a[1],b[1],j/n),.67,path)
  }
  for(const [a,b] of route){
    dot(a,b,1.93,[240,243,216]);dot(a,b,1.16,[126,42,128])
  }
  const map=new DataTexture(data,w,h);
  map.name='Flight plan relief';map.colorSpace=SRGBColorSpace;
  map.generateMipmaps=true;map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return {map,cx,cz,dx,dz}
}

const vertexShader=`
varying vec2 tile;
varying float panel;
void main(){
  tile=uv;
  panel=color.r+2.*color.g;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const fragmentShader=`
varying vec2 tile;
varying float panel;
uniform sampler2D lettersMap,navMap;
uniform vec3 accent;
uniform vec4 flight,attitude,motor,track,cabinSun;
const vec3 ink=vec3(.007,.017,.024);
const vec3 white=vec3(.9,1.,1.);
const vec3 gold=vec3(1.,.57,.087);
float aa;
float line(float d,float w){return 1.-smoothstep(w-aa,w+aa,abs(d));}
float digit(vec2 q,float value,float count,float h){
  vec2 p=q*vec2(2.26,1.)/h+vec2(.5*count,.5);
  if(p.x<0.||p.x>=count||p.y<0.||p.y>=1.)return 0.;
  float n=floor(abs(value)+.5);
  float id=mod(floor(n/pow(10.,count-1.-floor(p.x))),10.);
  return texture2D(lettersMap,(vec2(mod(id,8.),floor(id/8.))+fract(p))/vec2(8.,6.)).r;
}
vec3 tape(vec2 p,bool speed){
  float value=speed?flight.x:flight.y;
  float stepSize=speed?10.:100.;
  float count=speed?3.:5.;
  float centre=speed?.084:.913;
  float delta=p.y-.506;
  if(abs(delta)<.087){
    float border=line(abs(delta)-.081,.004);
    float text=digit(vec2(p.x-centre,delta),value,count,speed?.115:.076);
    return mix(ink,white,max(text,border));
  }
  float number=value/stepSize+delta*5.7;
  float nearest=floor(number+.5);
  vec2 label=vec2(p.x-centre,(number-nearest)/5.7);
  float marks=line(fract(number*2.+.5)-.5,.034)*step(speed?.13:0.,speed?p.x:.871-p.x);
  float txt=nearest<0.?0.:digit(label,nearest*stepSize,count,speed?.069:.054);
  vec3 bg=vec3(.017,.046,.069);
  if(speed&&p.x>.154)bg=number<4.2?vec3(.76,.035,.01):number>13.?gold:vec3(.05,.61,.34);
  return mix(bg,white,max(txt,.8*marks));
}
vec3 primary(vec2 p){
  if(p.y>.88){
    vec3 c=ink+.35*accent*line(p.y-.887,.004);
    c=mix(c,white,digit(p-vec2(.5,.943),attitude.z,3.,.101));
    float a=fract((p.x-.5)*16.+attitude.z*.2);
    return c+accent*.61*line(a-.5,.043)*step(p.y,.922)*step(.094,abs(p.x-.5));
  }
  if(p.y<.122){
    vec3 c=ink;
    float climb=clamp(flight.z/1800.,-1.,1.);
    float x=(p.x-.52)*4.;
    c+=mix(vec3(.05,.08,.09),climb<0.?gold:accent,
      step(0.,x*climb)*step(abs(x),abs(climb)))*line(p.y-.06,.017)*step(abs(x),1.);
    c+=white*line(x,.019)*line(p.y-.06,.039);
    float signum=line(p.x-.775,.018)*line(p.y-.061,.006)*step(.5,abs(flight.z));
    signum=max(signum,line(p.x-.775,.005)*line(p.y-.061,.024)*step(.5,flight.z));
    float rate=digit(p-vec2(.871,.061),flight.z,4.,.082);
    c=mix(c,climb<0.?gold:white,max(rate,signum));
    return mix(c,vec3(.86,.06,.02),step(.49,attitude.w)*step(p.x,.172));
  }
  if(p.x<.17||p.x>.823)return tape(p,p.x<.5);
  vec2 q=(p-vec2(.5,.506))*vec2(1.64,1.);
  float s=sin(attitude.x),a=cos(attitude.x);
  vec2 k=mat2(a,-s,s,a)*q;
  k.y-=attitude.y*.92;
  float h=k.y;
  vec3 sky=mix(vec3(.096,.43,.78),vec3(.015,.139,.388),smoothstep(0.,.39,h));
  vec3 land=mix(vec3(.57,.231,.071),vec3(.16,.05,.016),smoothstep(0.,.42,-h));
  vec3 c=mix(land,sky,smoothstep(-aa,aa,h));
  float ladder=h/.0803,major=mod(floor(ladder+.5),2.);
  float marks=line((fract(ladder+.5)-.5)*.0803,.0036)
    *step(abs(k.x),mix(.146,.073,major))*step(.031,abs(k.x));
  c=mix(c,white,max(line(h,.0046),marks));
  float ang=atan(k.x,k.y+attitude.y*.92),radius=length(q);
  float ring=line(radius-.32,.0036)*step(abs(ang),1.06);
  float ticks=line(fract(ang*3.8197+.5)-.5,.048)*line(radius-.303,.019)*step(abs(ang),1.06);
  c=mix(c,white,max(ring,ticks));
  vec2 a0=vec2(abs(q.x),q.y);
  float marker=max(line(a0.y,.009)*step(.076,a0.x)*step(a0.x,.237),
    line(a0.y+.025,.031)*line(a0.x-.079,.008));
  marker=max(marker,max(line(radius,.012),step(abs(q.x)+abs(q.y-.326)*.64,.027)));
  return mix(c,gold,marker);
}
vec3 chart(vec2 p){
  vec3 c=ink;
  if(p.y>.872){
    c=mix(c,accent,digit(p-vec2(.805,.936),motor.x,4.,.093));
    return c;
  }
  if(p.y<.119){
    c=mix(c,white,digit(p-vec2(.875,.061),track.w,3.,.085));
    return c;
  }
  if(p.x<.231){
    vec3 v=vec3(motor.x/2850.,motor.y,motor.z);
    float col=clamp(floor(p.x*13.),0.,2.);
    float amount=col<.5?v.x:col>1.5?v.z:v.y;
    float t=(p.y-.152)/.68;
    float mask=line(fract(p.x*13.)-.5,.233)*line(fract(t*18.)-.5,.418)*line(t-.5,.50);
    return c+mask*mix(vec3(.04,.081,.099),col>1.5?gold:accent,step(t,amount));
  }
  vec2 mapUV=(p-vec2(.231,.119))/vec2(.769,.753);
  c=texture2D(navMap,mapUV).rgb;
  vec2 grid=abs(fract(mapUV*vec2(8.,5.))-.5);
  c+=line(min(grid.x,grid.y),.012)*vec3(.028,.052,.061);
  vec2 d=(mapUV-clamp(track.xy,.04,.96))*vec2(1.60,1.);
  float a=track.z;
  vec2 r=mat2(cos(a),sin(a),-sin(a),cos(a))*d;
  float plane=max(line(r.x,.008)*line(r.y,.062),
    line(r.y-.011-.2*abs(r.x),.008)*line(r.x,.055));
  plane=max(plane,line(r.y+.041,.007)*line(r.x,.025));
  c*=1.-.56*line(length(d),.042);
  return mix(c,gold,plane);
}
vec3 tach(vec2 p){
  vec2 r=p-.5;
  float d=length(r);
  if(d>.50)discard;
  float a=atan(r.x,r.y);
  float ticks=line(fract(a*6.3662+.5)-.5,.060)*line(d-.419,.043)*step(abs(a),2.42);
  vec3 c=mix(ink,a>1.82?gold:white,ticks);
  float n=mix(-2.3562,2.3562,clamp(motor.x/3000.,0.,1.));
  vec2 u=vec2(sin(n),cos(n));
  c=mix(c,gold,line(dot(vec2(u.y,-u.x),r),.009)*step(0.,dot(u,r))*step(d,.382));
  c=mix(c,accent,digit(vec2(r.x,r.y+.192),motor.x,4.,.173));
  return mix(c,white,line(d,.031));
}
void main(){
  aa=clamp(length(fwidth(tile))*.49,.001,.018);
  vec3 c;
  if(panel<.5)c=primary(tile);
  else if(panel<1.5)c=chart(tile);
  else c=tach(tile);
  ${displayLightGLSL}
  gl_FragColor=vec4(c,1.);
  #include <colorspace_fragment>
}`;

const panels=['primary','chart','tach'];
const flat=(x,y,z)=>[x,y,z];

// A board can be mounted on a single rigid panel independently of the
// aircraft model. A supplied atlas or route map stays caller-owned.
export function createFlightInstruments({lean=false,accent=0x64ead4,atlas,routeMap,
  waypoints,runway,terrainHeight,seaLevel}={}){
  if(atlas&&!atlas.isTexture)throw TypeError('Expected instrument atlas');
  if(routeMap&&(!routeMap.map?.isTexture||
     ![routeMap.cx,routeMap.cz,routeMap.dx,routeMap.dz].every(Number.isFinite)||routeMap.dx<=0||routeMap.dz<=0))
    throw TypeError('Expected a flight map with finite bounds');
  const route=routeMap??createFlightMap({waypoints,runway,terrainHeight,seaLevel,lean});
  const glyph=atlas??instrumentAtlas('Aircraft legends');
  const channel=[finish(0),finish(0xff0000),finish(0x00ff00)];
  let screens=null,mesh=null,disposed=false;
  const uniform=value=>({value});
  const u={cabinSun:uniform(new Vector4(0,1,0,0)),lettersMap:uniform(glyph),navMap:uniform(route.map),accent:uniform(new Color(accent)),
    flight:uniform(new Vector4()),attitude:uniform(new Vector4()),
    motor:uniform(new Vector4()),track:uniform(new Vector4())};
  const display=new ShaderMaterial({name:'Flight instruments',vertexShader,fragmentShader,
    uniforms:u,vertexColors:true,side:DoubleSide,toneMapped:false});
  function screen(frame,kind,x=0,y=0,z=0,w=1,h=.625){
    if(disposed||mesh)throw Error('Add screens before mounting');
    const i=typeof kind==='string'?panels.indexOf(kind):kind;
    if(!Number.isInteger(i)||!channel[i]||![x,y,z,w,h].every(Number.isFinite)||w<=0||h<=0)
      throw RangeError('Expected a flight panel and finite dimensions');
    const f=frame??flat;
    if(typeof f!=='function')throw TypeError('Expected a panel frame');
    screens??=skin(lean,true);
    screens.grid(channel[i],1,1,(u,v)=>f(x+(u-.5)*w,y+(v-.5)*h,z))
  }
  function mount(parent){
    if(!screens||disposed||mesh)throw Error('Add one or more screens before mounting once');
    mesh=screens.mesh(parent,display,'Flight displays');mesh.castShadow=false;
    screens=null;
    return mesh
  }
  function update(p){
    if(disposed)return;
    const a=PI-(p.yaw??0);
    const heading=round((a*360/TAU%360+360)%360)%360;
    u.flight.value.set((p.airspeed??0)*1.94384449,(p.altitude??p.y??0)*3.28084,
      (p.verticalSpeed??p.vy??0)*196.85039,p.agl??0);
    u.attitude.value.set(p.roll??0,p.pitch??0,heading,p.stall??0);
    u.motor.value.set(p.rpm??0,p.throttle??0,p.flaps??0,p.trim??0);
    u.track.value.set(.5+((p.x??0)-route.cx)/route.dx,.5-((p.z??0)-route.cz)/route.dz,
      a,(p.groundSpeed??0)*1.94384449)
  }
  function dispose(){
    if(disposed)return;
    disposed=true;screens=null;
    mesh?.removeFromParent();mesh?.geometry.dispose();display.dispose();
    if(!atlas)glyph.dispose();if(!routeMap)route.map.dispose()
  }
  return {screen,mount,update,dispose,atlas:glyph,routeMap:route,material:display,get mesh(){return mesh}}
}
