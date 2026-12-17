import {DataTexture,RGBAFormat,UnsignedByteType,LinearFilter,LinearMipmapLinearFilter,Vector3,Vector4} from 'three';
import {random,clamp} from './math.js';
import {applyRainFilm} from './rain.js';

const u=value=>({value});
function terrainNoise(seed){
  const next=random(seed),table=Float32Array.from({length:65536},next);
  return (X,Z)=>{
    const x=Math.floor(X),z=Math.floor(Z),i=x&255,j=x+1&255,k=(z&255)<<8,l=((z+1)&255)<<8;
    const a=X-x,b=Z-z,t=a*a*(3-2*a),s=b*b*(3-2*b);
    return (table[k+i]*(1-t)+table[k+j]*t)*(1-s)+(table[l+i]*(1-t)+table[l+j]*t)*s
  }
}
// R is the depth threshold of a shallow depression, GB contains two slopes,
// A is sky exposure. A custom terrain or architecture can supply its own fields.
export function catchment({size=256,span=12,center=[0,0],seed=953,height,exposure}={}){
  if(!(Number.isInteger(size)&&size>=8&&size<=2048&&span>0&&Number.isFinite(span)))throw RangeError('Bad catchment size');
  const noise=height?null:terrainNoise(seed);
  const x0=center[0]-span*.5,y0=center[1]-span*.5,dx=span/size;
  const bytes=new Uint8Array(size*size*4),base=new Float32Array(size*size);
  for(let y=0,i=0;y<size;y++)for(let x=0;x<size;x++,i++){
    const X=x0+(x+.5)*dx,Z=y0+(y+.5)*dx;
    let h;
    if(height)h=height(X,Z);
    else{
      const k=X+.15*noise(1.7*X,1.3*Z),l=Z+.23*noise(1.2*Z,1.35*X);
      h=.52+1.31*(.51*noise(k*.83+4,l*1.07)+.25*noise(k*1.75,l*2.35)+.14*noise(l*4.9,k*3.8)+
         .068*noise(k*8,l*9.5)+.032*noise(l*17,k*15)-.5)
    }
    const a=exposure?exposure(X,Z):1;
    base[i]=h;bytes[i*4]=Math.round(255*clamp(h));bytes[i*4+3]=Math.round(255*clamp(a))
  }
  for(let y=0,i=0;y<size;y++)for(let x=0;x<size;x++,i++){
    bytes[i*4+1]=clamp(128.5+(base[x?i-1:i]-base[x<size-1?i+1:i])*550,1,255);
    bytes[i*4+2]=clamp(128.5+(base[y?i-size:i]-base[y<size-1?i+size:i])*550,1,255)
  }
  const texture=new DataTexture(bytes,size,size,RGBAFormat,UnsignedByteType);
  texture.name='Salt catchment';texture.magFilter=LinearFilter;texture.minFilter=LinearMipmapLinearFilter;texture.generateMipmaps=true;texture.needsUpdate=true;
  return {texture,map:new Vector4(x0,y0,1/span,1/span)}
}
const wetHeader=`
uniform sampler2D wetBasin;
uniform vec4 wetMap;
uniform vec3 wetState;
#ifdef SALT_WAVES
uniform sampler2D wetWaves;
uniform vec4 waveMap;
#endif
`;
const wetPaint=`
  vec2 groundUV=(P.xz-wetMap.xy)*wetMap.zw;
  vec4 bed=texture2D(wetBasin,groundUV);
  float exposed=bed.a*smoothstep(.72,.99,geometricNormal.y);
  float film=wetState.x*exposed;
  float level=wetState.y*exposed;
  float basin=bed.r;
  // Analytic edge widths follow projected footprint and never vanish at grazing angles.
  float fw=max(.013,.52*fwidth(basin));
  float pool=smoothstep(-fw,fw,level-basin);
  pool*=smoothstep(.0,.08,level);
  vec2 bump=(bed.gb*(255./127.)-128./127.);
  float water=max(film,pool);
  vec2 slopes=bump*mix(.048,.089,film)*water;
  base*=1.-water*(vec3(.48,.47,.45)-.11*base);
  base*=1.-.32*pool;
  vec2 liquid=.013*bump;
  #ifdef SALT_WAVES
  if(wetState.z>0.){
    vec2 waveUV=(P.xz-waveMap.xy)*waveMap.zw;
    liquid+=(textureLod(wetWaves,waveUV,0.).rg*(255./127.)-128./127.)*wetState.z;
  }
  #endif
  slopes=mix(slopes,liquid,pool);
  N=normalize(N+vec3(slopes.x,0.,slopes.y));
  rough=mix(mix(rough,.26+basin*.135,film),.049+.034*basin,pool);
`;

// Two independent reservoirs avoid filling low spots before pores darken.
// Rates are artistic time scales in seconds, not hydrological measurements.
export class WetGround{
  constructor({waves=null,soak=1.28,fill=.176,dry=.047,drain=.045,...field}={}){
    const c=catchment(field);
    this.texture=c.texture;this.map=c.map;this.waves=waves;this.state=new Vector3();
    this.soak=soak;this.fill=fill;this.dry=dry;this.drain=drain;this._films=[];
    this.uniforms={wetBasin:u(c.texture),wetMap:u(c.map),wetState:u(this.state)};
    if(waves)Object.assign(this.uniforms,{wetWaves:u(waves.texture),waveMap:u(waves.map)})
  }
  get film(){return this.state.x}
  get water(){return this.state.y/.565}
  set(film,water=film){
    this.state.set(clamp(film),clamp(water)*.565,this.waves?.awake?this.waves.range:0);
    const f=this._films;
    for(let i=0;i<f.length;i++){const a=f[i].uniforms.saltRainFilmA.value;a.x=this.film;a.y=this.water}
    return this
  }
  update(dt,rain=0){
    if(!(dt>=0&&Number.isFinite(dt)&&Number.isFinite(rain)))return this;
    rain=clamp(rain);
    const before=this.film;
    const soak=this.soak*rain,dry=this.dry*(1-rain);
    const film=clamp(before+(soak-dry)*dt);
    const avg=before===film?film:
      (before+film)*.5+(film===0||film===1?(film-before)*.5*(1-Math.min(1,Math.abs((film-before)/((soak-dry)*dt)))):0);
    const water=clamp(this.water+dt*(this.fill*rain*avg-this.drain*(1-rain)));
    return this.set(film,water)
  }
  // Returns an option set for Lighting.surface. Compose AO, albedo and custom hooks.
  surface(o={}){
    return {...o,wet:false,uniforms:{...o.uniforms,...this.uniforms},wetLayer:true,
      fragmentHeader:(this.waves?'#define SALT_WAVES\n':'')+wetHeader+(o.fragmentHeader||''),
      paint:(o.paint||'')+wetPaint}
  }
  // Rain film graft (rain.js applyRainFilm) on a material whose wetness and puddles follow this ground: set() and
  // update() write film to wetness and water to puddles. 0 texture units. The ground disposes the films it made.
  applyFilm(material,options={}){
    const handle=applyRainFilm(material,{...options,wetness:this.film,puddles:this.water});
    const f=this._films,dispose=handle.dispose;
    for(let i=f.length-1;i>=0;i--)if(f[i].material===material)f.splice(i,1);
    f.push(handle);
    handle.dispose=()=>{const i=f.indexOf(handle);if(i>=0)f.splice(i,1);dispose()};
    return handle
  }
  dispose(){
    for(const film of this._films.splice(0))film.dispose();
    this.texture.dispose()
  }
}
