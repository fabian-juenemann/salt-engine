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
// Every level is averaged here and rounded once. Drivers may round each level
// down, which made the coarse levels darker than the fine ones.
let weatherLevels;
function weatherDetail(){
  const n=128;
  if(!weatherLevels){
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
    weatherLevels=[{data:new Uint8Array(data.buffer),width:n,height:n}];
    let fine=Float32Array.from(data);
    for(let w=n/2;w>=1;w/=2){
      const level=new Float32Array(w*w*4),row=w*8;
      for(let i=0;i<level.length;i++){
        const x=(i>>2)%w,p=((i>>2)-x)*16+x*8+(i&3);
        level[i]=(fine[p]+fine[p+4]+fine[p+row]+fine[p+row+4])/4
      }
      fine=level;
      weatherLevels.push({data:Uint8Array.from(level,Math.round),width:w,height:w})
    }
  }
  const t=new DataTexture(weatherLevels[0].data,n,n,RGBAFormat,UnsignedByteType);
  t.mipmaps=weatherLevels.slice();
  t.wrapS=t.wrapT=RepeatWrapping;
  t.minFilter=LinearMipmapLinearFilter;t.magFilter=LinearFilter;
  t.generateMipmaps=false;t.name='Globe.WeatherDetail';t.needsUpdate=true;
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
uniform float cloudLevel,cloudAlbedo;
uniform vec2 latitude;
uniform mat3 toPin;
uniform float heightProduct;
uniform vec4 cloudGap;
uniform vec2 gapEdge;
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
// The derivative of atlas() at p for a small step d on the sphere. The step
// itself has no date line and no pole, where differences of longitude jump and
// pick a wrong mip level. Within 3.6 degrees of a pole the footprint in
// longitude stops growing. The meridians crowd there, so neighbouring texels
// repeat each other, and 16 samples along a longer footprint would come from a
// coarser level that blurs the latitudes. tests/globe-clouds.test.mjs compares.
vec2 slope(vec3 p,vec3 d){
  float q=dot(p.xz,p.xz);
  if(q<1.e-10)return vec2(0.,length(d.xz)*invPi); // at a pole every step leads away from it
  return vec2((d.x*p.z-d.z*p.x)*invTau/max(q,.0039),
    (q*d.y-p.y*dot(p.xz,d.xz))*inversesqrt(q)*invPi);
}

float depthAt(float travel,float invRay){return depthProjection.y+depthProjection.z/(travel*invRay*depthProjection.x);}
// The ground or the air, at the distance travel, decides alone whether the
// pixel lies between the clipping planes. A cloud before it, at the distance
// front, only brings the written depth nearer, at most to the near plane.
void emit(vec3 rgb,float alpha,float travel,float front,float invRay){
  if(alpha<.0005||travel<=0.)discard;
  float depth=depthAt(travel,invRay);
  if(depth<0.||depth>1.)discard;
  gl_FragDepth=max(0.,depthAt(front,invRay));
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
// Past the terminator only air above the Earth's shadow is lit. Its lower edge
// is R q^2/2 up, so a column that starts at the given floor thins with the 8 km
// scale height, while the light has grazed the lower air and arrives reddened.
vec3 grazing(float ground,float q){
  float dusk=max(0.,.5*R*sq(min(q,0.))-ground);
  return path(ground+15000.+dusk,q)*exp(-dusk*.000125);
}
vec3 skyPath(vec3 n,vec3 V,float mu,float f,vec3 trans,vec3 sunCloud,float clear){
  float mid=lift(.00251014,mu),high=lift(.00470809,mu);
  vec3 over=path(8000.,(mu+mid)*.998747);
  vec3 sunHigh=grazing(0.,dot(n+V*high,light)*.997654);
  vec3 low=clear*max(vec3(0.),over-trans);
  return phase(f)*((1.-over)*sunHigh+low*sunCloud);
}
// Uniforms alone decide this, so derivatives stay defined behind it.
bool cloudy(){return loaded.z*control.y*cloudLevel>0.;}
// The share of the cloud layer that is drawn at the point p of the layer.
float cloudShare(vec3 p){
  vec3 away=p-cloudGap.xyz;
  float ramp=sat((dot(away,away)-gapEdge.x)*gapEdge.y);
  return control.y*cloudLevel*(1.-cloudGap.w*(1.-ramp*ramp*(3.-2.*ramp)));
}
// What a pixel covers of the cloud map around the point p of the layer: x and y
// for a pixel to the right, z and w for one above.
vec4 footprint(vec3 p,vec3 right,vec3 above){
  #ifdef CLOUD_ALBEDO
    return vec4(slope(p,right),slope(p,above));
  #else
    return vec4(right.xz,above.xz)*vec4(.26,.39,.26,.39); // the patch at the poles
  #endif
}
#ifdef CLOUD_ALBEDO
// The drawn share of the reflectance at p. Nothing is read inside a gap.
// Linear when it arrives. An sRGB map is decoded before it is filtered.
float reflectance(float share,vec2 p,vec4 grad){
  if(share<=0.)return 0.;
  return share*cloudAlbedo*textureGrad(cloudMap,p,grad.xy,grad.zw).r;
}
// The reflectance at the point p of the layer and the relief of its tops there.
// Thicker cloud is taken to rise higher, 12 km for full reflectance. The step
// is 17 km along the light and lands on the sphere, because an offset in the
// map cannot cross a pole. A high Sun shortens it by the same cosine that
// weights a slope in its light, so .7 per unit holds at any height. The disk
// and the rim both ask here, so a bank keeps its lit flank across the
// silhouette.
// Past the terminator cloudLight() gives the relief no light, so nothing is read.
// Nothing is added to the map, however near the camera comes.
vec2 bank(float share,vec3 p,vec2 wind,vec4 grad){
  float cloud=reflectance(share,atlas(p)+wind,grad),edge=0.;
  #ifndef GLOBE_LEAN
    if(cloud>0.&&dot(p,light)>-.03)edge=.7*(cloud-reflectance(share,atlas(normalize(p+.0027*light))+wind,grad));
  #endif
  return vec2(cloud,edge);
}
// Light from a unit of cloud. The tops keep the last grazing light. Droplets
// scatter forwards, seen as a mild gain in thin cloud when the view turns
// towards the Sun (g=.85). The air above 6 km dims the way to the camera.
// No flank gets more direct light than a surface that faces the Sun.
vec3 cloudLight(vec3 roof,vec3 V,float cLight,vec3 sunCloud,float day,float f,float clear,float edge){
  float top=.5*(cLight+sqrt(cLight*cLight+.0036))+edge*smoothstep(-.03,.12,cLight);
  float glow=1.7225-1.7*f;
  glow=min(6.,.2775/(glow*sqrt(glow)));
  vec3 white=vec3(.003,.005,.010)+day*vec3(.056,.085,.14);
  white+=lighting.x*sunCloud*sat(top)*(1.+.25*clear*glow);
  return white*path(6000.,dot(roof,V));
}
#endif
// Both halves of a ray that misses the ground, with the two layers of skyPath
// for a horizontal view. The limb therefore continues the disk at the tangent.
// The far half fades in over the lowest 5 km. The ground hides it from every
// ray below, and near the ground haze and terrain make a level ray opaque.
// Only the near crossing of the cloud layer is drawn. It dims what lies behind
// it once.
// Above the haze the colour turns to the blue of the rim. Air has the depth of
// the tangent, cloud the depth where the ray enters the layer, up to 277 km
// nearer.
vec4 limb(vec3 closest,vec3 V,float disc,float f,float aa,vec3 roof,vec4 grad,inout float travel){
  float h=max(-disc,0.)/(1.+sqrt(max(1.-disc,0.))),low=h*R;
  float q=dot(closest,light)/(1.+h);
  vec3 t=path(low,0.),over=path(low+8000.,.050039);
  vec3 under=max(vec3(0.),over-t);
  vec2 high=(q+f*vec2(-.068616,.068616))*.997654,mid=(q+f*vec2(-.043386,.043386))*.999060;
  float clear=1.;
  vec3 veil=vec3(0.);
  #ifdef CLOUD_ALBEDO
    // Seen across the edge of the ground, the near side of the cloud layer
    // stands up to 6 km above it. Real tops differ in height, so the strip thins
    // out upwards. An even shell would end in a bright line.
    float stand=smoothstep(-aa,max(aa,.7*cloudShell),disc+cloudShell);
    if(cloudy()&&stand>0.){
      vec2 top=bank(stand*cloudShare(roof),roof,vec2(control.z*2.7e-7,0.),grad);
      float cloud=top.x;
      if(cloud>0.){
        travel-=sqrt(max(disc+cloudShell,0.));
        clear=1.-cloud;
        float cLight=dot(roof,light);
        veil=cloud*cloudLight(roof,V,cLight,path(6000.,cLight),smoothstep(-.18,.12,q),f,clear,top.y);
      }
    }
  #endif
  vec3 front=(1.-over)*grazing(low,high.x)+clear*under*path(low+6000.,mid.x);
  vec3 back=(1.-over)*grazing(low,high.y)+under*path(low+6000.,mid.y);
  vec3 rim=mix(vec3(1.),vec3(.64,1.,1.61),sat(low*.0001));
  float far=clear*smoothstep(0.,5000.,low);
  float alpha=1.-clear*dot(t*t,vec3(.2126,.7152,.0722));
  return vec4(phase(f)*(front+far*t*back)*rim+veil,alpha);
}

// Small-angle cloud displacement avoids two full equirectangular transforms.
// Longitude is singular at the poles. Crossfade the cloud proxy to an
// orthogonal patch of the same imagery over the last degrees of latitude. The
// patch has gradients of its own.
float cloudDensity(vec2 p,vec2 dx,vec2 dy,vec3 location,vec4 patchGrad,vec2 wind,float cap){
  float c=textureGrad(cloudMap,p+wind,dx,dy).r;
  if(cap>0.){
    vec2 polar=location.xz*vec2(.26,.39)+vec2(.37,location.y>0.?.72:.27);
    float d=textureGrad(cloudMap,polar+wind,patchGrad.xy,patchGrad.zw).r;
    c=mix(c,d,cap);
  }
  return c;
}

// The mean of the red, green and blue weather detail. Counted from there, the
// detail leaves the mean wind at its setting.
const vec3 EVEN=vec3(.3976,.5,.5);

// Isotropic Gaussian wave slopes with the summed Cox-Munk variance for the wind
// speed, and Schlick water Fresnel. The first map read varies the wind in broad
// patches, mostly by a third: calmer water is brighter near the mirror point and
// darker around it, but no patch may break the glint apart.
// The second is ripple texture. Both fade out with the pixel footprint and
// towards the poles, where the map projection would draw them as rays.
float glitter(vec3 n,vec3 V,float mu,float f,vec2 uv,vec2 dx,vec2 dy){
  vec3 h=(V+light)*inversesqrt(max(2.-2.*f,1.e-6));
  float c=max(dot(n,h),.07);
  float slope=max(0.,1./(c*c)-1.);
  float speed=lighting.z,modulation=1.;
  if(slope>.03+.09*speed)return 0.;
  #ifndef GLOBE_LEAN
    vec2 broad=vec2(7.,5.),scale=vec2(79.,62.);
    vec2 drift=vec2(.006,-.011)*control.z;
    float gust=textureGrad(weatherMap,uv*broad+vec2(.31,.12),dx*broad,dy*broad).r-EVEN.r;
    vec4 waves=textureGrad(weatherMap,uv*scale+drift,dx*scale,dy*scale)-vec4(EVEN,.5);
    float fade=smoothstep(.1,.45,length(n.xz));
    speed*=clamp(1.+fade*(.8*gust+.8*waves.r),.25,2.2);
    modulation+=.10*fade*(waves.b+waves.a);
  #endif
  float variance=.003+.00508*speed;
  float fresnel=.02037+.97963*fifth(sat(1.-dot(V,h)));
  float d=fresnel*exp(-slope/variance)/(variance*sq(c*c));
  return modulation*d/(4.*max(.14,mu)+.35*d);
}

// roof is the point where the view ray enters the cloud layer, eave the one
// where the ray from the ground to the Sun leaves it. Each brings its own
// footprint() and is asked for its own share of a gap.
vec3 landscape(vec3 n,vec3 V,vec3 base,vec2 uv,vec2 dx,vec2 dy,float mu,float f,
  vec3 roof,vec4 roofGrad,vec3 eave,vec4 eaveGrad){
  #ifdef CLOUD_ALBEDO
    // One reflectance for the ground, also between ground and cloud.
    base=min(base,vec3(1.));
  #endif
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
  float cLight=dot(roof,light);
  vec3 sunCloud=path(6000.,cLight);
  float cloud=0.,shadow=0.,above=0.,edge=0.;
  if(cloudy()){
    // Below the horizon no direct light is left to block.
    float cloudScale=cloudShare(roof),shadowScale=nl>0.?cloudShare(eave):0.;
    vec2 wind=vec2(control.z*2.7e-7,0.);
    #ifdef CLOUD_ALBEDO
      // The reflectance of the cloud alone, three times: where the view crosses
      // the layer, where the ray to the Sun does, and straight above the
      // ground. All points are exact, also when a low ray crosses a pole.
      vec2 top=bank(cloudScale,roof,wind,roofGrad);
      cloud=top.x;edge=top.y;
      shadow=reflectance(shadowScale,atlas(eave)+wind,eaveGrad);
      above=reflectance(cloudShare(n),uv+wind,vec4(dx,dy));
    #else
      // The view and the shadow each read the map only for their own share.
      float cLat=max(.12,length(n.xz));
      vec3 east=vec3(n.z,0.,-n.x)/cLat;
      vec3 north=cross(n,east);
      vec2 deltaL=vec2(dot(east,light)/cLat,2.*dot(north,light));
      vec2 deltaV=vec2(dot(east,V)/cLat,2.*dot(north,V));
      float cap=smoothstep(.958,.990,abs(n.y));
      #ifndef GLOBE_LEAN
        float close=1.-smoothstep(.20,1.05,heightProduct);
        vec2 stretch=vec2(128.,73.);
      #endif
      if(cloudScale>0.){
        vec2 layer=uv+deltaV*(lift(cloudShell,mu)*invTau);
        float c=cloudDensity(layer,dx,dy,roof,roofGrad,wind,cap);
        #ifndef GLOBE_LEAN
          if(close>0.){
            vec3 noise=textureGrad(weatherMap,(layer+wind)*stretch,dx*stretch,dy*stretch).rgb-.5;
            float fine=textureGrad(weatherMap,(layer+wind)*stretch*3.17,dx*stretch*3.17,dy*stretch*3.17).r-.5;
            c+=close*c*(1.-c)*(2.65*noise.r+1.35*fine);
            edge=close*clamp(-dot(noise.gb,deltaL)*.35,-.3,.3);
          }else{
            float upper=textureGrad(cloudMap,layer+wind+.00043*deltaL,dx,dy).r;
            edge=clamp(c-upper,-.30,.30)*(1.-cap);
          }
        #endif
        cloud=cloudScale*smoothstep(.025,.96,c);
      }
      if(shadowScale>0.){
        vec2 shade=uv+deltaL*(lift(cloudShell,nl)*invTau);
        float s=cloudDensity(shade,dx,dy,eave,eaveGrad,wind,cap);
        #ifndef GLOBE_LEAN
          if(close>0.){
            float projectedNoise=textureGrad(weatherMap,(shade+wind)*stretch,dx*stretch,dy*stretch).r-.5;
            s+=close*s*(1.-s)*(2.65*projectedNoise);
          }
        #endif
        shadow=shadowScale*smoothstep(.06,.91,s);
      }
    #endif
  }
  float day=smoothstep(-.18,.12,nl);
  vec3 exposed=base*control.w,direct=lighting.x*solar;
  vec3 ambient=vec3(.013,.023,.052)+vec3(.069,.122,.21)*day;
  vec3 ocean=vec3(.0014,.005,.015)*water*(1.+2.*fifth(1.-mu));
  float shine=0.;
  if(water>.001&&nl>0.)shine=glitter(n,V,mu,f,uv,dx,dy)*water*smoothstep(0.,.09,nl);
  float night=field.r*(.4+1.1*field.r)*(1.-smoothstep(-.19,.035,nl));
  vec3 lamps=lighting.w*night*mix(vec3(1.,.38,.10),vec3(1.,.74,.44),field.r);
  #ifdef CLOUD_ALBEDO
    // Sunlight reaches the ground through the cloud on the Sun side, the light
    // of the sky through the cloud overhead. Both leave through the cloud in the
    // view, with the reflections between it and the ground. Over an even layer
    // this is the two-stream albedo above a bright surface.
    float open=1.-shadow,clear=1.-cloud;
    ambient-=(1.-day)*vec3(.010,.018,.042);
    vec3 beam=direct*diffuse,down=beam*open+ambient*(1.-above);
    vec3 lit=(exposed+day*ocean/(beam+ambient))*down;
    // A mirror image needs the unscattered beam, so thin cloud already dims it.
    lit+=direct*shine*exp(-3.*(cloud/(clear*max(.2,mu))+shadow/(open*max(.2,sunCos))));
    vec3 haze=skyPath(n,V,mu,f,sky,sunCloud,clear);
    // The layer is even around a sunlit place, but not around a lamp. What it
    // throws back from a lamp lands elsewhere, so lamps only pass it once.
    vec3 seen=(lit/(1.-cloud*base)+lamps)*sky*clear;
    if(cloud>0.)seen+=cloud*cloudLight(roof,V,cLight,sunCloud,day,f,clear,edge);
    return seen+haze;
  #else
    vec3 haze=skyPath(n,V,mu,f,sky,sunCloud,1.);
    direct*=1.-.78*shadow;
    vec3 lit=exposed*(direct*diffuse+ambient)+day*ocean+direct*shine;
    lit+=(1.-day)*vec3(.001,.002,.006)+lamps;
    float cloudSun=smoothstep(-.075,.05,cLight);
    vec3 white=vec3(.004,.008,.02)+day*vec3(.062,.092,.146);
    white+=lighting.x*sunCloud*cloudSun*(.17+.77*max(cLight,0.))*(.77+.68*edge);
    white+=.14*lamps;
    return mix(lit*sky,white*sqrt(sky),cloud)+haze;
  #endif
}

void main(){
  float invRay=inversesqrt(dot(sight,sight));
  vec3 ray=sight*invRay,V=-ray;
  float t=dot(eye,V),f=dot(ray,light);
  vec3 side=cross(eye,ray);
  float disc=1.-dot(side,side),aa=max(1.e-7,.58*fwidth(disc));
  vec3 closest=cross(ray,side);
  float mu=sqrt(max(disc,0.));
  // Derivatives come before the first branch on a pixel. Past the edge of the
  // ground n is the point where the ray comes closest.
  vec3 n=closest+V*mu,right=dFdx(n),above=dFdy(n);
  // The cloud layer is met by its own ray, so it continues past the edge of
  // the ground.
  vec3 roof=normalize(closest+V*sqrt(max(disc+cloudShell,0.))),eave=roof;
  vec3 roofRight=vec3(0.),roofAbove=roofRight,eaveRight=roofRight,eaveAbove=roofRight;
  if(cloudy()){
    eave=normalize(n+light*lift(cloudShell,dot(n,light)));
    roofRight=dFdx(roof);roofAbove=dFdy(roof);
    eaveRight=dFdx(eave);eaveAbove=dFdy(eave);
  }
  if(t<=0.||disc<=-hazeLimit||heightProduct<=0.)discard;
  // The sky beside the globe has left. The rim needs no shadow, the night side neither.
  vec4 roofGrad=vec4(0.),eaveGrad=vec4(0.);
  if(cloudy()){
    roofGrad=footprint(roof,roofRight,roofAbove);
    if(disc>-aa&&dot(n,light)>0.)eaveGrad=footprint(eave,eaveRight,eaveAbove);
  }
  float travel=heightProduct/max(.000001,t+mu),rim=t;
  vec4 air=vec4(0.);
  if(disc<aa)air=limb(closest,V,disc,f,aa,roof,roofGrad,rim);
  if(disc<=-aa){
    emit(air.rgb,air.a,t,rim,invRay);
    return;
  }
  // The maps of the ground take steps on the sphere too. Differences of uv span
  // half a map where neighbouring rays pass a pole on either side.
  vec2 uv=atlas(n),dx=slope(n,right),dy=slope(n,above);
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
  vec3 radiance=base*control.w;
  if(flatten<1.)radiance=mix(landscape(n,V,base,uv,dx,dy,mu,f,roof,roofGrad,eave,eaveGrad),radiance,flatten);
  travel=mix(travel,plane,flatten);
  float alpha=1.,front=travel;
  if(disc<aa){
    float cover=smoothstep(-aa,aa,disc);
    radiance=mix(air.rgb,radiance,cover);
    alpha=mix(air.a,1.,cover);
    front=mix(rim,travel,cover);
    travel=mix(t,travel,cover);
  }
  emit(radiance,alpha,travel,front,invRay);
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
    wind=4.5,nightPower=1,cloudAlbedo=0,cloudGap=null,lean=false}={}){
    if(cloudAlbedo!==0)number(cloudAlbedo,'cloud albedo',.001,.98);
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
      cloudLevel:U(1),cloudAlbedo:U(cloudAlbedo),
      cloudGap:U(new Vector4()),gapEdge:U(new Vector2(0,1)),
      ...tileUniforms(),
      airMap:U(transmission()),weatherMap:U(lean?null:weatherDetail())
    };
    super(boundsTriangle(),new ShaderMaterial({
      name:'Globe',uniforms,vertexShader:vertex,fragmentShader:fragment,
      defines:{...(lean&&{GLOBE_LEAN:1}),...(cloudAlbedo&&{CLOUD_ALBEDO:1})},
      transparent:true,premultipliedAlpha:true,depthWrite:true
    }));
    this.name='Globe';this.frustumCulled=false;this.renderOrder=-200;
    this.frame=frame;this.sun=sun;
    this._inverse=new Matrix4();this._pose=new Matrix4();
    this._tiles=[];this._assign(init);
    this._gap=false;this.setCloudGap(cloudGap);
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
  // Thin the clouds around one place, so that a map drawn there stays readable.
  // Radii are degrees of arc. Amount 0 or null restores the whole layer.
  // Squared chords keep small radii apart whose cosines round to one. At .01
  // degrees between the radii 32 bits still draw a ramp.
  setCloudGap(gap){
    const u=this.material.uniforms;
    if(!gap){this._gap=false;u.cloudGap.value.w=0;return this}
    const {latitude,longitude,inner=16,outer=32,amount=1}=gap;
    number(outer,'outer radius',.01,90);number(inner,'inner radius',0,90);
    if(outer-inner<.01-1e-9)throw RangeError('The outer radius must exceed the inner radius by .01 degrees');
    number(latitude,'latitude',-90,90);number(longitude,'longitude',-180,180);
    const up=globeFrame({latitude,longitude}).up,chord=a=>4*Math.sin(a*degree/2)**2;
    number(amount,'cloud gap amount',0,1);
    u.cloudGap.value.set(up.x,up.y,up.z,amount);
    u.gapEdge.value.set(chord(inner),1/(chord(outer)-chord(inner)));
    this._gap=true;
    return this
  }
  get cloudGapAmount(){return this.material.uniforms.cloudGap.value.w}
  set cloudGapAmount(x){
    x=number(x,'cloud gap amount',0,1);
    this.material.uniforms.cloudGap.value.w=this._gap?x:0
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
    // The cloud layer is a shell 6 km up, drawn as seen from above. It fades out
    // while the camera sinks from 30 to 10 km, before that would become wrong.
    const near=Math.min(1,Math.max(0,((eye.length()-1)*radius-10000)/20000));
    u.cloudLevel.value=near*near*(3-2*near);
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
