import {
  BufferGeometry,DataTexture,Float32BufferAttribute,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping,Matrix3,Matrix4,Mesh,
  Quaternion,RGBAFormat,ShaderMaterial,UnsignedByteType,Vector2,Vector3,Vector4
} from 'three';

const radius=6378137,airHeight=100000,degree=Math.PI/180;
const U=value=>({value});
function number(x,name,low=-Infinity,high=Infinity){
  if(!Number.isFinite(x)||x<low||x>high)throw RangeError('Invalid '+name);
  return x
}
function map(value,name){
  if(value!=null&&!value.isTexture)throw TypeError(name+' must be a Three texture or null');
  return value??null
}
function direction(value){
  if(!value?.isVector3||!Number.isFinite(value.lengthSq())||value.lengthSq()<1e-14)
    throw TypeError('sun must be a finite nonzero Three.Vector3');
  return value
}
const defaultSun=()=>new Vector3(.94,.32,.72).normalize();

// SphereGeometry at identity. The frame maps local X east, Y up, Z south.
// The radius converts local Mercator metres to dimensionless globe units.
export function globeFrame({latitude=0,longitude=0}={}){
  const phi=number(latitude,'latitude',-90,90)*degree;
  const lam=number(longitude,'longitude',-180,180)*degree;
  const c=Math.cos(phi),s=Math.sin(phi),a=Math.cos(lam),b=Math.sin(lam);
  const east=new Vector3(-b,0,-a),up=new Vector3(c*a,s,-c*b);
  const south=new Vector3(s*a,-c,-s*b);
  const quaternion=new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(east,up,south));
  return {east,up,south,quaternion,radius}
}

// Incoming solar transmittance in a spherical atmosphere. A squared parameter
// concentrates samples near grazing incidence and the denser lower atmosphere.
// Midpoint integration happens once on the CPU. Data is shared, textures are not.
const W=160,H=40;
let transmittance;
function transmission(){
  if(!transmittance){
    const data=new Uint8Array(W*H*4);
    const top=radius+airHeight;
    for(let y=0;y<H;y++){
      const alt=airHeight*(y/(H-1))**2,r=radius+alt;
      const horizon=-Math.sqrt(alt*(2*radius+alt))/r;
      for(let x=0;x<W;x++){
        const f=2*x/(W-1)-1,mu=f*Math.abs(f),j=4*(y*W+x);
        if(mu<horizon)continue;
        const b=r*mu,d=Math.sqrt(b*b+(top-r)*(top+r))-b;
        let rayleigh=0,aerosol=0,ozone=0;
        // Grazing paths at altitude can pass the density peak half-way.
        const n=mu<0?32:16;
        for(let i=0;i<n;i++){
          const start=i/n,end=(i+1)/n;
          const dt=mu<0?d/n:d*(end*end-start*start);
          const t=mu<0?d*(i+.5)/n:d*.5*(start*start+end*end);
          const h=Math.sqrt(r*r+t*(2*b+t))-radius;
          rayleigh+=Math.exp(-h/8000)*dt;
          aerosol+=Math.exp(-h/1200)*dt;
          ozone+=Math.max(0,1-Math.abs(h-25000)/15000)*dt
        }
        // Square-root encoding helps resolve the dim red light near sunset.
        const common=aerosol*4.44;
        data[j]=Math.round(255*Math.exp(-.5e-6*(5.802*rayleigh+common+.650*ozone)));
        data[j+1]=Math.round(255*Math.exp(-.5e-6*(13.558*rayleigh+common+1.881*ozone)));
        data[j+2]=Math.round(255*Math.exp(-.5e-6*(33.100*rayleigh+common+.085*ozone)));
        data[j+3]=255
      }
    }
    transmittance=data
  }
  const texture=new DataTexture(transmittance,W,H,RGBAFormat,UnsignedByteType);
  texture.minFilter=texture.magFilter=LinearFilter;
  texture.name='Globe.OpticalPath';
  texture.needsUpdate=true;
  return texture
}

// Periodic, mip-filtered weather detail. The broad placement of each cloud
// still comes from the user's map. Green/blue hold the elevation gradient.
let weatherData;
function weatherDetail(){
  const n=128;
  if(!weatherData){
    const sum=new Float32Array(n*n);
    const lattice=new Float32Array(n*n);
    let seed=21716839;
    for(let i=0;i<lattice.length;i++){
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      lattice[i]=(seed>>>0)/4294967296-.5
    }
    let scale=.72;
    for(let size=4;size<=n;size*=2){
      const mask=size-1;
      for(let y=0;y<n;y++){
        const v=y*size/n,j=v|0,y0=j*n,y1=((j+1)&mask)*n;
        const b=(v-j)**2*(3-2*(v-j));
        for(let x=0;x<n;x++){
          const u=x*size/n,i=u|0,k=(i+1)&mask;
          const a=(u-i)**2*(3-2*(u-i));
          const lo=lattice[y0+i]*(1-a)+lattice[y0+k]*a;
          const hi=lattice[y1+i]*(1-a)+lattice[y1+k]*a;
          sum[y*n+x]+=scale*(lo*(1-b)+hi*b)
        }
      }
      scale*=.71
    }
    const data=new Uint8ClampedArray(n*n*4),m=n-1;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const i=y*n+x,p=i*4;
      data[p]=128+sum[i]*255;
      data[p+1]=128+720*(sum[y*n+((x+1)&m)]-sum[y*n+((x-1)&m)]);
      data[p+2]=128+720*(sum[((y+1)&m)*n+x]-sum[((y-1)&m)*n+x]);
      data[p+3]=128+255*lattice[i]
    }
    weatherData=new Uint8Array(data.buffer)
  }
  const t=new DataTexture(weatherData,n,n,RGBAFormat,UnsignedByteType);
  t.wrapS=t.wrapT=RepeatWrapping;
  t.minFilter=LinearMipmapLinearFilter;t.magFilter=LinearFilter;
  t.generateMipmaps=true;t.name='Globe.WeatherDetail';t.needsUpdate=true;
  return t
}

function boundsTriangle(){
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  return g
}
const vertex=`
uniform vec4 projected;
uniform mat3 toGlobe;
varying vec3 sight;
void main(){
  vec2 p=projected.xy+position.xy*projected.zw;
  vec2 a=(p+projectionMatrix[2].xy)/vec2(projectionMatrix[0].x,projectionMatrix[1].y);
  sight=toGlobe*vec3(a,-1.);
  gl_Position=vec4(p,0.,1.);
}`;

const fragment=`
varying vec3 sight;
uniform vec3 eye,light,pinEye,depthProjection;
uniform vec4 control,lighting;
uniform vec3 loaded;
uniform vec2 latitude;
uniform mat3 toPin;
uniform float heightProduct;
uniform sampler2D colourMap,surfaceMap,cloudMap,airMap;
uniform sampler2D weatherMap;
uniform sampler2D tile0,tile1,tile2;
uniform vec3 geo0,geo1,geo2;
const float R=6378137.;
const float invTau=.15915494309189535;
const float invPi=.3183098861837907;
const float halo=100000./R;
const float hazeLimit=halo*(2.+halo);
const float cloudShell=.00188231;
float sat(float v){return clamp(v,0.,1.);}
float sq(float v){return v*v;}
float fifth(float v){return v*v*v*v*v;}
vec2 atlas(vec3 n){
  return .5+vec2(atan(-n.z,n.x)*invTau,asin(clamp(n.y,-1.,1.))*invPi);
}
vec2 adjust(vec2 d){
  d.x-=floor(d.x+.5);
  return d;
}
vec3 path(float altitude,float mu){
  float t=sign(mu)*sqrt(abs(mu))*.5+.5;
  vec2 texel=vec2(1./160.,1./40.);
  vec2 uv=vec2(t,sqrt(sat(altitude*.00001)));
  vec3 transmission=textureLod(airMap,uv*(1.-texel)+.5*texel,0.).rgb;
  return transmission*transmission;
}
// Positive ray distance to the outer surface of a shell of squared radius
// 1+k. The rationalized root retains precision as incidence approaches 1.
float lift(float k,float mu){return k/(sqrt(mu*mu+k)+mu);}

void emit(vec3 rgb,float alpha,float travel,float invRay){
  if(alpha<.0005||travel<=0.)discard;
  float z=travel*invRay*depthProjection.x;
  float depth=depthProjection.y+depthProjection.z/z;
  if(depth<0.||depth>1.)discard;
  gl_FragDepth=depth;
  gl_FragColor=vec4(max(vec3(0.),rgb)/alpha,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb*=alpha;
}

// atan and atanh lose precision near zero on some WebGL implementations.
// Work in the pin frame, subtracting the origin on the CPU before float upload.
vec2 mercator(vec3 p){
  float c=latitude.x,s=latitude.y;
  float a=p.x/max(.0001,p.y*c+p.z*s);
  float dh=-s*dot(p.xz,p.xz)/max(1.+p.y,.001)-p.z*c;
  float b=clamp(dh/max(c*c-s*dh,.0001),-.99999,.99999);
  float ax=abs(a)<.09?a*(1.+a*a*(-.3333333333+a*a*.2)):atan(a);
  float by=abs(b)<.09?b*(1.+b*b*(.3333333333+b*b*.2)):.5*log((1.+b)/(1.-b));
  return vec2(ax,by)*(R*c);
}
float coverage(vec2 p,vec3 info){
  vec2 a=abs(p*info.x);
  return info.z*(1.-smoothstep(.32,.5,max(a.x,a.y)));
}
vec3 localColour(vec2 uv,vec2 gx,vec2 gy,vec2 p){
  float c=coverage(p,geo2),b=coverage(p,geo1),a=coverage(p,geo0);
  vec2 dx=dFdx(p),dy=dFdy(p);
  b*=1.-c;
  a*=1.-b-c;
  float rest=1.-a-b-c;
  vec3 rgb=vec3(0.);
  if(rest>0.)rgb=rest*textureGrad(colourMap,uv,gx,gy).rgb*loaded.x;
  if(a>0.)rgb+=a*geo0.y*textureGrad(tile0,.5+p*geo0.x,dx*geo0.x,dy*geo0.x).rgb;
  if(b>0.)rgb+=b*geo1.y*textureGrad(tile1,.5+p*geo1.x,dx*geo1.x,dy*geo1.x).rgb;
  if(c>0.)rgb+=c*geo2.y*textureGrad(tile2,.5+p*geo2.x,dx*geo2.x,dy*geo2.x).rgb;
  return rgb;
}

// Two moments of the incoming path approximate the source term. The table
// supplies the extinction of the lower and upper parts of the view path.
vec3 phase(float f){
  float base=1.5776-1.52*f;
  float forward=.0031/(base*sqrt(base));
  return lighting.y*((.116+.116*f*f)*vec3(.62,.87,1.21)+forward*vec3(1.,.92,.8));
}
vec3 skyPath(vec3 n,vec3 V,float mu,float f,vec3 trans,vec3 sunCloud){
  float mid=lift(.00251014,mu),high=lift(.00470809,mu);
  vec3 over=path(8000.,(mu+mid)*.998747);
  vec3 sunHigh=path(15000.,dot(n+V*high,light)*.997654);
  vec3 low=max(vec3(0.),over-trans);
  return phase(f)*((1.-over)*sunHigh+low*sunCloud);
}
vec4 limb(vec3 closest,vec3 V,float disc,float f){
  float h=max(-disc,0.)/(1.+sqrt(max(1.-disc,0.)));
  vec3 t=path(h*R,0.);
  vec3 n=closest/(1.+h);
  float q=dot(n,light),offset=.045*f;
  vec3 front=path(h*R+6500.,q-offset),back=path(h*R+6500.,q+offset);
  vec3 scatter=(1.-t)*(front+t*back);
  float alpha=1.-dot(t*t,vec3(.2126,.7152,.0722));
  return vec4(phase(f)*scatter*vec3(.64,1.,1.61),alpha);
}

// Small-angle cloud displacement avoids two full equirectangular transforms.
// Longitude is singular at the poles. Crossfade the cloud proxy to an
// orthogonal patch of the same imagery over the last degrees of latitude.
float cloudDensity(vec2 p,vec2 dx,vec2 dy,vec3 location,vec2 wind,float cap){
  float c=textureGrad(cloudMap,p+wind,dx,dy).r;
  if(cap>0.){
    vec2 polar=location.xz*vec2(.26,.39)+vec2(.37,location.y>0.?.72:.27);
    float d=textureGrad(cloudMap,polar+wind,dFdx(polar),dFdy(polar)).r;
    c=mix(c,d,cap);
  }
  return c;
}

// Isotropic Cox-Munk slope distribution, Schlick water Fresnel and a
// footprint-limited surface modulation. No per-pixel stochastic samples.
float glitter(vec3 n,vec3 V,float mu,float f,vec2 uv,vec2 dx,vec2 dy){
  vec3 h=(V+light)*inversesqrt(max(2.-2.*f,1.e-6));
  float c=max(dot(n,h),.07);
  float slope=max(0.,1./(c*c)-1.);
  float variance=.003+.00512*lighting.z;
  if(slope>10.*variance)return 0.;
  float modulation=1.;
  #ifndef GLOBE_LEAN
    vec2 drift=vec2(.006,-.011)*control.z;
    vec2 scale=vec2(79.,62.);
    vec4 waves=textureGrad(weatherMap,uv*scale+drift,dx*scale,dy*scale)-.5;
    variance*=1.+.62*waves.r+.19*waves.g;
    modulation+=.14*waves.b+.15*waves.a;
  #endif
  float fresnel=.02037+.97963*fifth(sat(1.-dot(V,h)));
  float distribution=exp(-slope/variance)/max(variance*sq(c*c),.00001);
  float d=fresnel*distribution;
  return modulation*d/(4.*max(.14,mu)+1.55*d);
}

vec3 landscape(vec3 n,vec3 V,vec3 base,vec2 uv,vec2 dx,vec2 dy,float mu,float f){
  vec3 field=textureGrad(surfaceMap,uv,dx,dy).rgb*loaded.y;
  float water=field.g,nl=dot(n,light);
  float sunCos=max(0.,nl);
  float diffuse=sunCos;
  #ifndef GLOBE_LEAN
    vec3 displaced=n*(1.+.00225*field.b);
    vec3 normal=cross(dFdx(displaced),dFdy(displaced));
    normal*=inversesqrt(max(1.e-24,dot(normal,normal)));
    float fill=smoothstep(.08,.38,mu)*smoothstep(.0,.08,nl)*(1.-water);
    diffuse=mix(sunCos,max(0.,dot(normal,light)),.85*fill);
  #endif
  vec3 sky=path(0.,mu);
  vec3 solar=path(0.,nl);
  float viewLift=lift(cloudShell,mu);
  vec3 viewCloud=(n+V*viewLift)*.999060;
  float cLight=dot(viewCloud,light);
  vec3 sunCloud=path(6000.,cLight);
  float cloud=0.,shadow=0.,edge=0.;
  float cloudScale=loaded.z*control.y;
  if(cloudScale>0.){
    vec2 wind=vec2(control.z*2.7e-7,0.);
    float cLat=max(.12,length(n.xz));
    vec3 east=vec3(n.z,0.,-n.x)/cLat;
    vec3 north=cross(n,east);
    vec2 deltaV=vec2(dot(east,V)/cLat,2.*dot(north,V));
    vec2 deltaL=vec2(dot(east,light)/cLat,2.*dot(north,light));
    vec2 layer=uv+deltaV*(viewLift*invTau);
    float sunLift=lift(cloudShell,sunCos);
    vec2 shade=uv+deltaL*(sunLift*invTau);
    float cap=smoothstep(.958,.990,abs(n.y));
    float c=cloudDensity(layer,dx,dy,viewCloud,wind,cap);
    float s=cloudDensity(shade,dx,dy,n+light*sunLift,wind,cap);
    #ifndef GLOBE_LEAN
      float close=1.-smoothstep(.20,1.05,heightProduct);
      if(close>0.){
        vec2 stretch=vec2(128.,73.);
        vec3 noise=textureGrad(weatherMap,(layer+wind)*stretch,dx*stretch,dy*stretch).rgb-.5;
        float fine=textureGrad(weatherMap,(layer+wind)*stretch*3.17,dx*stretch*3.17,dy*stretch*3.17).r-.5;
        float projectedNoise=textureGrad(weatherMap,(shade+wind)*stretch,dx*stretch,dy*stretch).r-.5;
        c+=close*c*(1.-c)*(2.65*noise.r+1.35*fine);
        s+=close*s*(1.-s)*(2.65*projectedNoise);
        edge=close*clamp(-dot(noise.gb,deltaL)*.35,-.3,.3);
      }else{
        float upper=textureGrad(cloudMap,layer+wind+.00043*deltaL,dx,dy).r;
        edge=clamp(c-upper,-.30,.30)*(1.-cap);
      }
    #endif
    cloud=cloudScale*smoothstep(.025,.96,c);
    shadow=cloudScale*smoothstep(.06,.91,s);
  }
  float day=smoothstep(-.18,.12,nl);
  vec3 haze=skyPath(n,V,mu,f,sky,sunCloud);
  vec3 direct=lighting.x*solar*(1.-.78*shadow);
  vec3 ambient=vec3(.013,.023,.052)+vec3(.069,.122,.21)*day;
  vec3 ocean=vec3(.0014,.005,.015)*water*(1.+2.*fifth(1.-mu));
  float shine=0.;
  if(water>.001&&nl>0.)shine=glitter(n,V,mu,f,uv,dx,dy)*water*smoothstep(0.,.09,nl);
  vec3 lit=base*(direct*diffuse+ambient)+day*ocean+direct*shine;
  lit+=(1.-day)*vec3(.001,.002,.006);
  float night=field.r*(.4+1.1*field.r)*(1.-smoothstep(-.19,.035,nl));
  vec3 lamps=lighting.w*night*mix(vec3(1.,.38,.10),vec3(1.,.74,.44),field.r);
  lit+=lamps;
  float cloudSun=smoothstep(-.075,.05,cLight);
  vec3 white=vec3(.004,.008,.02)+day*vec3(.062,.092,.146);
  white+=lighting.x*sunCloud*cloudSun*(.17+.77*max(cLight,0.))*(.77+.68*edge);
  white+=.14*lamps;
  vec3 ground=lit*sky;
  vec3 cover=white*sqrt(sky);
  return mix(ground,cover,cloud)+haze;
}

void main(){
  float invRay=inversesqrt(dot(sight,sight));
  vec3 ray=sight*invRay,V=-ray;
  float t=dot(eye,V),f=dot(ray,light);
  vec3 side=cross(eye,ray);
  float disc=1.-dot(side,side),aa=max(1.e-7,.58*fwidth(disc));
  if(t<=0.||disc<=-hazeLimit||heightProduct<=0.)discard;
  vec3 closest=cross(ray,side);
  float mu=sqrt(max(disc,0.));
  float travel=heightProduct/max(.000001,t+mu);
  if(disc<=-aa){
    vec4 air=limb(closest,V,disc,f);
    emit(air.rgb,air.a,t,invRay);
    return;
  }
  vec3 n=closest+V*mu;
  vec2 uv=atlas(n);
  vec2 dx=adjust(dFdx(uv)),dy=adjust(dFdy(uv));
  vec3 base;
  vec3 localRay=toPin*ray;
  vec3 local=pinEye+localRay*travel;
  float flatten=local.y>-.8&&localRay.y<-.01?control.x:0.;
  float plane=-pinEye.y/min(-.00001,localRay.y);
  if(plane<=0.)flatten=0.;
  if(geo0.z+geo1.z+geo2.z>0.&&local.y>-.8){
    vec2 p=mercator(local+vec3(0.,1.,0.));
    vec2 planeMeters=(pinEye.xz+localRay.xz*plane)*vec2(R,-R);
    base=localColour(uv,dx,dy,mix(p,planeMeters,flatten));
  }else base=textureGrad(colourMap,uv,dx,dy).rgb*loaded.x;
  base*=control.w;
  vec3 radiance=base;
  if(flatten<1.)radiance=mix(landscape(n,V,base,uv,dx,dy,mu,f),base,flatten);
  float alpha=1.;
  travel=mix(travel,plane,flatten);
  if(disc<aa){
    vec4 air=limb(closest,V,disc,f);
    float cover=smoothstep(-aa,aa,disc);
    radiance=mix(air.rgb,radiance,cover);
    alpha=mix(air.a,1.,cover);
  }
  emit(radiance,alpha,travel,invRay);
}`;

function tileSet(tiles,frame){
  if(!Array.isArray(tiles)||tiles.length>3)throw RangeError('Expected zero to three globe tiles');
  if(tiles.length&&frame&&Math.abs(frame.up.y)>Math.sin(85.05112878*degree))
    throw RangeError('Pin outside Web Mercator');
  let previous=Infinity;
  return Array.from(tiles,({texture,meters,gain=1,mix=1})=>{
    if(number(meters,'tile metres',.001)>=previous)throw RangeError('Use largest tile first');
    previous=meters;
    return {texture:map(texture,'tile'),meters,gain:number(gain,'tile gain',.000001),mix:number(mix,'tile mix',0,1)}
  })
}

function tileUniforms(){
  return {
    tile0:U(null),tile1:U(null),tile2:U(null),
    geo0:U(new Vector3()),geo1:U(new Vector3()),geo2:U(new Vector3())
  }
}
function bindTiles(uniforms,tiles){
  for(let i=0;i<3;i++){
    const t=tiles[i];
    uniforms['tile'+i].value=t?.texture??null;
    const info=uniforms['geo'+i].value;
    if(t?.texture)info.set(1/t.meters,1/t.gain,t.mix);
    else info.set(0,0,0)
  }
}
function mixTile(uniforms,tiles,index,mix){
  const t=tiles[index];
  if(!Number.isInteger(index)||!t)throw RangeError('Tile index out of range');
  t.mix=number(mix,'tile mix',0,1);
  uniforms['geo'+index].value.z=t.texture?t.mix:0
}

// The outer image covers the whole plane. Omit unused samplers altogether
// when borrowing this fragment on an already textured surface.
function groundHeader(count){
  return `
uniform sampler2D tile0;
uniform vec3 geo0;
${count>1?'uniform sampler2D tile1; uniform vec3 geo1;':''}
${count>2?'uniform sampler2D tile2; uniform vec3 geo2;':''}
uniform float tileGain,tileMist,tileEdge,tileCore;
uniform vec3 tileHaze;
float saltTileWeight(vec2 p,vec3 level,float core){
  vec2 d=abs(p*level.x);
  return level.z*(1.-smoothstep(core,.498,max(d.x,d.y)));
}
vec3 saltGroundColour(vec2 p,vec2 dx,vec2 dy){
  float k=${count>2?'saltTileWeight(p,geo2,tileCore)':'0.'};
  float j=${count>1?'saltTileWeight(p,geo1,.325)*(1.-k)':'0.'};
  float i=max(0.,1.-k-j);
  vec3 colour=vec3(0.);
  if(i>.00001)colour+=i*geo0.y*textureGrad(tile0,.5+p*geo0.x,dx*geo0.x,dy*geo0.x).rgb;
  ${count>1?'if(j>.00001)colour+=j*geo1.y*textureGrad(tile1,.5+p*geo1.x,dx*geo1.x,dy*geo1.x).rgb;':''}
  ${count>2?'if(k>.00001)colour+=k*geo2.y*textureGrad(tile2,.5+p*geo2.x,dx*geo2.x,dy*geo2.x).rgb;':''}
  float haze=tileMist*smoothstep(tileEdge*.21,tileEdge*.49,length(p));
  return mix(colour*tileGain,tileHaze,haze);
}
`
}
function flatTiles(tiles){
  const list=tileSet(tiles);
  if(!list[0]?.texture||list[0].mix!==1)throw RangeError('Expected an opaque outer tile');
  return list
}

// Local XZ in metres, +X east, -Z north. The plane and any 3D surfaces
// borrowing the sampler can share the very same changing uniform objects.
export class GroundTiles extends ShaderMaterial{
  constructor({tiles,cameraGain=1,mist=0,mistColor=new Vector3(.59,.84,1.04),innerCore=.325}={}){
    const layers=flatTiles(tiles),header=groundHeader(layers.length);
    if(!mistColor?.isVector3||!Number.isFinite(mistColor.lengthSq()))
      throw TypeError('Expected finite linear mist RGB');
    const uniforms={
      ...tileUniforms(),tileEdge:U(layers[0].meters),
      tileGain:U(number(cameraGain,'camera gain',0)),tileMist:U(number(mist,'mist',0,1)),
      tileHaze:U(mistColor.clone()),tileCore:U(number(innerCore,'inner core',0,.497))
    };
    bindTiles(uniforms,layers);
    super({name:'GroundTiles',uniforms,vertexShader:`
      varying vec2 groundPoint;
      void main(){
        groundPoint=position.xz*vec2(1.,-1.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader:header+`
      varying vec2 groundPoint;
      void main(){
        gl_FragColor=vec4(saltGroundColour(groundPoint,dFdx(groundPoint),dFdy(groundPoint)),1.);
      }`
    });
    this.fragmentHeader=header;
    this._tiles=layers;
    this.disposed=false
  }
  get meters(){return this.uniforms.tileEdge.value}
  get cameraGain(){return this.uniforms.tileGain.value}
  set cameraGain(x){this.uniforms.tileGain.value=number(x,'camera gain',0)}
  get mist(){return this.uniforms.tileMist.value}
  set mist(x){this.uniforms.tileMist.value=number(x,'mist',0,1)}
  get innerCore(){return this.uniforms.tileCore.value}
  set innerCore(x){this.uniforms.tileCore.value=number(x,'inner core',0,.497)}
  setTileMix(index,mix){
    if(index===0&&mix!==1)throw RangeError('The outer tile must stay opaque');
    mixTile(this.uniforms,this._tiles,index,mix);
    return this
  }
  setTiles(tiles){
    const layers=flatTiles(tiles);
    if(layers.length!==this._tiles.length)throw RangeError('Keep the same tile count');
    this._tiles=layers;
    this.uniforms.tileEdge.value=layers[0].meters;
    bindTiles(this.uniforms,layers);
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    this._tiles=[];
    bindTiles(this.uniforms,[]);
    super.dispose()
  }
}

// Project the enclosing atmosphere. Clip the screen primitive to the analytic
// tangent bounds to avoid shading the entire sky when the Earth is distant.
function bounds(v,Q,eye,P){
  const r=1+airHeight/radius,q=Q.elements;
  const d=eye.x*q[6]+eye.y*q[7]+eye.z*q[8];
  if(d<=-r)return v.set(2,2,0,0);
  if(d<=r)return v.set(0,0,1,1);
  const x=-(eye.x*q[0]+eye.y*q[1]+eye.z*q[2]);
  const y=-(eye.x*q[3]+eye.y*q[4]+eye.z*q[5]);
  const z=d*d-r*r;
  const cx=P[0]*x*d/z-P[8],cy=P[5]*y*d/z-P[9];
  const w=Math.abs(P[0])*r*Math.sqrt(z+x*x)/z+.002;
  const h=Math.abs(P[5])*r*Math.sqrt(z+y*y)/z+.002;
  const l=Math.max(-1,cx-w),b=Math.max(-1,cy-h),right=Math.min(1,cx+w),top=Math.min(1,cy+h);
  if(l>=right||b>=top)return v.set(2,2,0,0);
  return v.set((l+right)*.5,(b+top)*.5,(right-l)*.5,(top-b)*.5)
}

export class Globe extends Mesh{
  constructor({day=null,surface=null,clouds=null,sun=defaultSun(),projection={},tiles=[],
    cameraGain=1,groundMix=0,cloudOpacity=1,time=0,sunPower=2.1,airPower=1,
    wind=4.5,nightPower=1,lean=false}={}){
    const frame=globeFrame(projection),{east:E,up:N,south:S}=frame;
    const init=tileSet(tiles,frame);
    direction(sun);
    const uniforms={
      colourMap:U(map(day,'day')),surfaceMap:U(map(surface,'surface')),cloudMap:U(map(clouds,'clouds')),
      loaded:U(new Vector3(+!!day,+!!surface,+!!clouds)),
      light:U(new Vector3()),eye:U(new Vector3()),pinEye:U(new Vector3()),heightProduct:U(0),
      toGlobe:U(new Matrix3()),projected:U(new Vector4()),depthProjection:U(new Vector3()),
      toPin:U(new Matrix3().set(E.x,E.y,E.z,N.x,N.y,N.z,S.x,S.y,S.z)),
      latitude:U(new Vector2(Math.hypot(N.x,N.z),N.y)),
      control:U(new Vector4(number(groundMix,'ground mix',0,1),number(cloudOpacity,'cloud opacity',0,1),
        number(time,'time'),number(cameraGain,'camera gain',0))),
      lighting:U(new Vector4(number(sunPower,'sun power',0),number(airPower,'air power',0),
        number(wind,'wind',0,60),number(nightPower,'night power',0))),
      ...tileUniforms(),
      airMap:U(transmission()),weatherMap:U(lean?null:weatherDetail())
    };
    super(boundsTriangle(),new ShaderMaterial({
      name:'Globe',uniforms,vertexShader:vertex,fragmentShader:fragment,
      defines:lean?{GLOBE_LEAN:1}:{},
      transparent:true,premultipliedAlpha:true,depthWrite:true
    }));
    this.name='Globe';this.frustumCulled=false;this.renderOrder=-200;
    this.frame=frame;this.sun=sun;
    this._inverse=new Matrix4();this._pose=new Matrix4();
    this._tiles=[];this._assign(init);
    this.disposed=false
  }
  get groundMix(){return this.material.uniforms.control.value.x}
  set groundMix(x){this.material.uniforms.control.value.x=number(x,'ground mix',0,1)}
  get cloudOpacity(){return this.material.uniforms.control.value.y}
  set cloudOpacity(x){this.material.uniforms.control.value.y=number(x,'cloud opacity',0,1)}
  get time(){return this.material.uniforms.control.value.z}
  set time(x){this.material.uniforms.control.value.z=number(x,'time')}
  get cameraGain(){return this.material.uniforms.control.value.w}
  set cameraGain(x){this.material.uniforms.control.value.w=number(x,'camera gain',0)}
  get wind(){return this.material.uniforms.lighting.value.z}
  set wind(x){this.material.uniforms.lighting.value.z=number(x,'wind',0,60)}
  get sunPower(){return this.material.uniforms.lighting.value.x}
  set sunPower(x){this.material.uniforms.lighting.value.x=number(x,'sun power',0)}
  get airPower(){return this.material.uniforms.lighting.value.y}
  set airPower(x){this.material.uniforms.lighting.value.y=number(x,'air power',0)}
  get nightPower(){return this.material.uniforms.lighting.value.w}
  set nightPower(x){this.material.uniforms.lighting.value.w=number(x,'night power',0)}
  setMaps({day,surface,clouds}={}){
    const u=this.material.uniforms;
    const d=day===undefined?u.colourMap.value:map(day,'day');
    const s=surface===undefined?u.surfaceMap.value:map(surface,'surface');
    const c=clouds===undefined?u.cloudMap.value:map(clouds,'clouds');
    u.colourMap.value=d;u.surfaceMap.value=s;u.cloudMap.value=c;
    u.loaded.value.set(+!!d,+!!s,+!!c);
    return this
  }
  setTiles(tiles){return this._assign(tileSet(tiles,this.frame))}
  _assign(tiles){
    this._tiles=tiles;
    bindTiles(this.material.uniforms,tiles);
    return this
  }
  setTileMix(index,mix){
    mixTile(this.material.uniforms,this._tiles,index,mix);
    return this
  }
  onBeforeRender(renderer,scene,camera){
    if(!camera.isPerspectiveCamera)throw TypeError('Globe needs a perspective camera');
    const inv=this._inverse.copy(this.matrixWorld).invert();
    const pose=this._pose.multiplyMatrices(inv,camera.matrixWorld);
    const u=this.material.uniforms,eye=u.eye.value.setFromMatrixPosition(pose);
    u.pinEye.value.copy(eye).applyMatrix3(u.toPin.value);
    u.pinEye.value.y-=1;
    u.heightProduct.value=eye.lengthSq()-1;
    u.light.value.copy(direction(this.sun)).transformDirection(inv);
    const scale=this.matrixWorld.getMaxScaleOnAxis();
    const p=camera.projectionMatrix.elements;
    u.toGlobe.value.setFromMatrix4(pose).multiplyScalar(scale);
    u.depthProjection.value.set(scale,.5-.5*p[10],.5*p[14]);
    bounds(u.projected.value,u.toGlobe.value,eye,p);
    this.material.uniformsNeedUpdate=true
  }
  // The actual surface is analytic. Never expose the screen-space triangle.
  raycast(raycaster,hits){
    const inv=this._inverse.copy(this.matrixWorld).invert();
    const ray=raycaster.ray.clone().applyMatrix4(inv);
    const along=-ray.origin.dot(ray.direction);
    const d=1-ray.direction.clone().cross(ray.origin).lengthSq();
    if(d<0||along<=0||ray.origin.lengthSq()<=1)return;
    const n=ray.at(along-Math.sqrt(d),new Vector3()).normalize();
    const point=n.clone().applyMatrix4(this.matrixWorld);
    const distance=point.distanceTo(raycaster.ray.origin);
    if(distance<raycaster.near||distance>raycaster.far)return;
    const uv=new Vector2(.5+Math.atan2(-n.z,n.x)/(2*Math.PI),.5+Math.asin(n.y)/Math.PI);
    hits.push({distance,point,object:this,normal:n,uv})
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.visible=false;
    this.setMaps({day:null,surface:null,clouds:null});
    this._assign([]);
    this.material.uniforms.airMap.value.dispose();
    this.material.uniforms.weatherMap.value?.dispose();
    this.geometry.dispose();this.material.dispose()
  }
}

const lunarVertex=`
varying vec3 eyeRay,localNormal,lightRay;
varying vec2 lunarUV;
uniform vec3 sunlight;
void main(){
  vec4 world=modelMatrix*vec4(position,1.);
  mat3 inverseRotation=transpose(mat3(modelMatrix));
  eyeRay=inverseRotation*(cameraPosition-world.xyz);
  lightRay=normalize(inverseRotation*sunlight);
  localNormal=normal;
  lunarUV=uv;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const lunarFragment=`
uniform sampler2D lunarDay,lunarHeight;
uniform vec2 bound;
uniform vec3 lunarLight;
varying vec3 eyeRay,localNormal,lightRay;
varying vec2 lunarUV;
void main(){
  vec3 n=normalize(localNormal),V=normalize(eyeRay),L=normalize(lightRay);
  float unperturbed=dot(n,L);
  if(bound.y>0.){
    vec2 stepUV=1./vec2(textureSize(lunarHeight,0));
    vec2 u=vec2(stepUV.x,0.),v=vec2(0.,stepUV.y);
    float h=texture(lunarHeight,lunarUV+u).r-texture(lunarHeight,lunarUV-u).r;
    float k=texture(lunarHeight,lunarUV+v).r-texture(lunarHeight,lunarUV-v).r;
    vec3 e=vec3(n.z,0.,-n.x);
    float c=max(.05,length(e));
    e/=c;
    float a=lunarLight.z*(22000./1737400.)*.5;
    n=normalize(n-a*(e*h/(6.2831853*c*stepUV.x)+cross(n,e)*k/(3.14159265*stepUV.y)));
  }
  float m=max(0.,dot(n,L)),view=max(.01,dot(n,V));
  float disk=mix(m,2.*m/(m+view),.67);
  float f=clamp(dot(V,L),-1.,1.);
  float phase=.66+.24*f+.24*exp((f-1.)*65.);
  float power=phase*disk*lunarLight.x*smoothstep(-.075,.055,unperturbed);
  vec3 colour=mix(vec3(.25),texture(lunarDay,lunarUV).rgb,bound.x);
  vec3 fill=vec3(.39,.62,1.)*lunarLight.y*(.28+.72*view);
  gl_FragColor=vec4(colour*(power+fill),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class MoonMaterial extends ShaderMaterial{
  constructor({day=null,height=null,sun=defaultSun(),sunPower=2,earthshine=.03,relief=1.35}={}){
    const uniforms={
      lunarDay:U(map(day,'day')),lunarHeight:U(map(height,'height')),
      bound:U(new Vector2(+!!day,+!!height)),sunlight:U(direction(sun)),
      lunarLight:U(new Vector3(number(sunPower,'sun power',0),number(earthshine,'earthshine',0),
        number(relief,'relief',0)))
    };
    super({name:'MoonMaterial',uniforms,vertexShader:lunarVertex,fragmentShader:lunarFragment});
    this.disposed=false
  }
  get sun(){return this.uniforms.sunlight.value}
  set sun(x){this.uniforms.sunlight.value=direction(x)}
  get sunPower(){return this.uniforms.lunarLight.value.x}
  set sunPower(x){this.uniforms.lunarLight.value.x=number(x,'sun power',0)}
  get earthshine(){return this.uniforms.lunarLight.value.y}
  set earthshine(x){this.uniforms.lunarLight.value.y=number(x,'earthshine',0)}
  get relief(){return this.uniforms.lunarLight.value.z}
  set relief(x){this.uniforms.lunarLight.value.z=number(x,'relief',0)}
  setMaps({day,height}={}){
    const u=this.uniforms;
    const d=day===undefined?u.lunarDay.value:map(day,'day');
    const h=height===undefined?u.lunarHeight.value:map(height,'height');
    u.lunarDay.value=d;u.lunarHeight.value=h;
    u.bound.value.set(+!!d,+!!h);
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.setMaps({day:null,height:null});
    super.dispose()
  }
}
