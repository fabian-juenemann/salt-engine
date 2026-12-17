import {Color,DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping,Vector3,Vector4} from 'three';
import {random} from './math.js';

function dimensions(w,h){
  if(!(Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&w<=2048&&h<=2048))
    throw RangeError('Expected texture dimensions in 1..2048')
}

// Raw linear channels. Allocate once and let hardware mips filter the fields.
export function coatMap(w,h,source,{repeat=true,name='Finish map'}={}){
  dimensions(w,h);
  let pixels=source;
  if(typeof source==='function'){
    pixels=new Uint8Array(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const rgba=source(x,y);
      if(rgba?.length!==4)throw RangeError('Expected RGBA values');
      pixels.set(rgba,4*(x+y*w))
    }
  }
  if(!(pixels instanceof Uint8Array)||pixels.length!==w*h*4)throw RangeError('Expected RGBA8 map');
  const t=new DataTexture(pixels,w,h);
  t.name=name;
  if(repeat)t.wrapS=t.wrapT=RepeatWrapping;
  t.generateMipmaps=true;t.minFilter=LinearMipmapLinearFilter;t.magFilter=LinearFilter;
  t.needsUpdate=true;
  return t
}

export function carbonWeave(){
  // Mean linear reflectance of a dark twill. No external catalog required.
  return coatMap(32,32,(x,y)=>{
    const a=x+y,b=x-y,warp=((Math.floor(a/4)+Math.floor(b/4))&1)===1;
    const k=warp?a:b,s=(warp?1.1:.88)*(7+4*Math.sin((k+.5)*Math.PI/4)**2);
    return [s,s,s*1.12,255]
  })
}

// R and G are the slope of a water cap, B is coverage and A is a dry
// metallic grain. A single filtered lookup supplies both layers. The tile
// wraps at droplet boundaries as well as between the bodies of two cars.
export function coatBeads({size=256,count=884,seed=16091,name='Clear coat'}={}){
  if(!Number.isInteger(size)||size<32||size>1024||(size&(size-1))||
     !Number.isInteger(count)||count<0||count>16384||!Number.isInteger(seed))
    throw RangeError('Expected a power-of-two size from 32 to 1024, 0..16384 drops and an integer seed');
  const buf=new Uint8Array(size*size*4),rnd=random(seed);
  for(let i=0;i<buf.length;i+=4){
    buf[i]=buf[i+1]=128;
    buf[i+3]=rnd()*256
  }
  for(let i=0;i<count;i++){
    const u=rnd()*size,v=rnd()*size;
    const r=(.85+4.8*rnd()**4)*size/256,h=r*(.94+.5*rnd());
    for(let y=Math.floor(v-h);y<=v+h;y++)for(let x=Math.floor(u-r);x<=u+r;x++){
      const a=(x+.5-u)/r,b=(y+.5-v)/h,d=a*a+b*b;
      if(d>=1)continue;
      const j=4*((y&(size-1))*size+(x&(size-1)));
      const alpha=Math.min(1,(1-d)*2.1)*Math.min(1,r*.83);
      if(alpha*255<=buf[j+2])continue;
      buf[j]=128+125*a*alpha;
      buf[j+1]=128+125*b*alpha;
      buf[j+2]=255*alpha
    }
  }
  return coatMap(size,size,buf,{name})
}

// Independent vertical bands for layered reflection cards. Start and rows
// are fractions of texture height. Positions and sizes are in scene units.
export function coatBands(w,h){
  dimensions(w,h);
  const data=new Uint8Array(w*h*4);
  let u,v,origin,limit;
  function layer(start,rows,span,height){
    if(![start,rows,span,height].every(Number.isFinite)||start<0||rows<=0||start+rows>1||
      span<=0||height<=0||!Number.isInteger(start*h)||!Number.isInteger(rows*h))
      throw RangeError('Expected a positive band aligned to texel rows');
    origin=start*h;limit=(start+rows)*h;
    u=w/span;v=rows*h/height
  }
  function rect(x,y,width,height,col){
    if(!u)throw Error('Choose an elevation band before painting');
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(width)||!Number.isFinite(height)||
      width<=0||height<=0||!col||col.length<2)throw RangeError('Invalid elevation rectangle');
    const l=Math.max(0,Math.round((x-width*.5)*u+w*.5));
    const r=Math.min(w,Math.max(l+1,Math.round((x+width*.5)*u+w*.5)));
    const lo=Math.max(origin,Math.round(y*v)+origin);
    const hi=Math.min(limit,Math.max(lo+1,origin+Math.round((y+height)*v)));
    if(l>=w||x+width*.5<-.5*w/u)return;
    for(let j=lo;j<hi;j++)for(let i=l;i<r;i++){
      const k=(j*w+i)*4;
      data[k]=col[0];data[k+1]=col[1];data[k+2]=col[2]||0;data[k+3]=255
    }
  }
  function bar(x,y,z,t,width,color){
    const n=Math.max(1,Math.ceil(Math.hypot((z-x)*u,(t-y)*v)));
    if(!Number.isFinite(n)||n>65536)throw RangeError('Invalid stroke length or missing elevation band');
    for(let i=0;i<=n;i++)rect(x+(z-x)*i/n,y+(t-y)*i/n,width,width,color)
  }
  return {layer,rect,bar,finish:name=>coatMap(w,h,data,{repeat:false,name})}
}

// Inputs are object-space derivatives captured before divergent branches.
// Return the absolute area vector for optional flow decisions.
export const coatFilmGLSL=`
vec3 saltFilmPlane(vec3 pointLocal,vec3 lx,vec3 ly,float threshold,
    out bool roof,out bool flank,out vec2 uv,out vec2 du,out vec2 dv){
  vec3 an=abs(cross(lx,ly));
  flank=an.x>an.z;
  roof=an.y>max(an.x,an.z)*threshold;
  uv=roof?pointLocal.xz:(flank?pointLocal.zy:pointLocal.xy);
  du=roof?lx.xz:(flank?lx.zy:lx.xy);
  dv=roof?ly.xz:(flank?ly.zy:ly.xy);
  return an;
}
vec2 saltFilmSlope(vec4 cap,vec2 uv,vec2 warp){
  vec2 slope=(cap.rg*255.-128.)/125.;
  return slope+2.*uv*warp.yx*slope.yx;
}
vec3 saltFilmLift(vec3 n,vec3 dx,vec3 dy,vec2 du,vec2 dv,vec2 slope){
  vec3 a=cross(dy,n),b=cross(n,dx);
  vec3 T=a*du.x+b*dv.x,B=a*du.y+b*dv.y;
  return (slope.x*T+slope.y*B)*inversesqrt(max(1.e-20,max(dot(T,T),dot(B,B))));
}`;

// A second smooth dielectric lobe above an already lit base. Explicit
// gradients filter a woven substrate even within per-material branches.
export const polishGLSL=`
float saltWeave(sampler2D cloth,vec2 uv,vec2 du,vec2 dv,float contrast){
  float yarn=textureGrad(cloth,uv,du,dv).g;
  return clamp((yarn-.031)*18.,-.55,.66)*contrast;
}
vec3 saltPolish(vec3 body,vec3 reflected,vec3 radiance,float amount,float nv,float nh,float lh,float nl,float variance){
  float f=1.-nv,g=1.-lh;
  float fc=.04+.96*(f*f*f*f*f);
  float branch=amount*fc;
  float alpha2=.0015+min(.19,variance*.24);
  float d=nh*nh*(alpha2-1.)+1.;
  float D=.3183099*alpha2/max(.000003,d*d);
  float F=.04+.96*(g*g*g*g*g);
  float glint=F*D*nl/max(.15,4.*nl*nv);
  return body*(1.-branch)+reflected*branch+radiance*(amount*min(glint,4.));
}`;

// One filtered sample of the same curved cloud bank used by CloudSky.
// Call for upward unit rays. XYZ carry horizon weight, body and silver lining.
export const reflectedBankGLSL=`
vec3 saltReflectedBank(sampler2D field,vec3 p,vec3 ray,vec4 shape,vec4 motion,float spread,float cover){
  float h=max(.01,shape.x-p.y),k=ray.y*60000.;
  float term=h*(120000.+h);
  float path=term/(sqrt(k*k+term)+k);
  vec2 uv=(p.xz+ray.xz*path)*shape.y+motion.xy;
  float horizon=smoothstep(.0,.16,ray.y);
  float footprint=spread*path*shape.y*float(textureSize(field,0).x);
  float lod=max(2.2*(1.-horizon),log2(max(.01,footprint)));
  vec3 n=textureLod(field,uv,lod).rgb;
  float body=smoothstep(.645,.86,n.x+.23*(n.y-.5)+.12*(n.z-.5)+cover*.57-.08);
  float silver=clamp(1.03-.81*body+.36*(n.y-.5),0.,1.);
  return vec3(horizon,body,silver);
}`;

// Slopes are mapped through a cotangent frame derived from the unposed
// body. Gravity acts along local Y on glazing. Roof beads remain pinned.
// The derivative footprint fades unresolved flecks before they shimmer.
const header=coatFilmGLSL+`
uniform sampler2D qcWater;
uniform float qcWet;
uniform vec3 qcSun,qcEnergy,qcZenith,qcHorizon;
uniform vec4 qcWeather;
float qcHash(float x){
  float n=fract(x*.1031); n*=n+33.33; return fract(n*(n+n));
}
float qcLobe(float x){float q=1.-clamp(x,0.,1.);return q*q*q*q*q;}
`;

const prepare=`
  bool qcMirror=qcTrim.z<.1&&qcTrim.y>.90;
  bool qcSkin=(qcTrim.z>.9&&qcTrim.z<2.1)||qcMirror;
  bool qcWindow=qcTrim.z>1.5;
  float qcDistance=length(vViewPosition);
  vec3 qcSurface=normal;
  vec4 qcFilm=vec4(0.);
  // Keep the quad derivatives outside distance and material branches.
  vec3 qcLx=dFdx(qcLocal.xyz),qcLy=dFdy(qcLocal.xyz);
  vec3 qcDx=-dFdx(vViewPosition),qcDy=-dFdy(vViewPosition);
  if(qcSkin){
    float rain=qcWeather.y*(1.-qcLocal.w);
    float wet=clamp(max(qcDamp,.94*rain)*(1.-.41*qcLocal.w),0.,1.);
    qcFilm.w=wet;
    float nearPanel=1.-smoothstep(QC_DETAIL*.55,QC_DETAIL,qcDistance);
    if(nearPanel>.001){
      bool roof,flank;
      vec2 uv,du,dv;
      vec3 an=saltFilmPlane(qcLocal.xyz,qcLx,qcLy,1.25,roof,flank,uv,du,dv);
      float footprint=max(length(du),length(dv));
      float seed=fract(qcSeed*.0187);
      float lod=max(0.,log2(max(.01,footprint*QC_TILE)));
      // Break up the tile's repetition across wide roofs with a smooth
      // local warp. Its Jacobian brings the slopes back to panel space.
      vec2 bend=vec2(.041,-.055);
      vec2 grainUv=uv+bend*uv.yx*uv.yx;
      vec4 cap=textureLod(qcWater,grainUv*1.704+vec2(seed,.61*seed),lod);
      float flake=(cap.a-.5)*nearPanel;
      qcFilm.z=flake;
      if(wet>.006){
        float moving=rain*nearPanel;
        vec2 slope=saltFilmSlope(cap,uv,bend);
        float bead=cap.b;
        float onWall=roof&&(!qcWindow||an.y>4.*max(an.x,an.z))?0.:1.;
        float stream=0.;
        #ifndef QC_LEAN
          if(onWall>.5&&moving>.001){
            float column=uv.x*13.7+seed*3.1;
            float cell=floor(column);
            float k=qcHash(cell+seed*11.);
            float rate=.076+.241*k;
            float down=roof?-sign(qcLocal.z):1.;
            float route=uv.y*16.+k*81.;
            float phase=fract(uv.y*down*.97+qcWeather.x*rate+k*7.3);
            float u=fract(column)-.5+.25*(k-.5)+.053*sin(route)+.017*sin(2.83*route);
            float t=phase-.135;
            float alpha=1.-smoothstep(.032,.21,t);
            float aa=min(.117,.006+5.73*footprint);
            float width=.028+.019*k;
            float streak=(1.-smoothstep(width-aa,width+aa,abs(u)))*alpha*smoothstep(-.009,.007,t);
            vec2 bulb=vec2(u,t*9.1);
            float head=1.-smoothstep(.067-aa,.079+aa,length(bulb));
            stream=moving*max(.65*streak,head);
            slope+=moving*(vec2(clamp(u*23.,-1.,1.),0.)*streak*.56+vec2(bulb.x,bulb.y*down)*head*10.);
          }
        #endif
        float waterDetail=nearPanel*wet*(1.-smoothstep(.004,.015,footprint));
        qcFilm.x=max(stream,bead)*waterDetail;
        qcFilm.y=clamp((.88*slope.y-.64*slope.x)*waterDetail,-1.,1.);
        vec3 lift=saltFilmLift(normal,qcDx,qcDy,du,dv,slope);
        qcSurface=normalize(normal+lift*(.41*waterDetail));
        normal=normalize(normal+lift*(.072*waterDetail));
        diffuseColor.rgb*=1.-.34*qcFilm.x;
      }
    }
    if(!qcWindow&&!qcMirror){
      // A rougher coloured base returns a broad, tinted metallic lobe.
      // The dielectric layer is applied after the standard direct lighting.
      roughnessFactor=clamp(qcTrim.x*.963+.025+qcFilm.z*.082-.06*wet,.145,.38);
      metalnessFactor=clamp(qcTrim.y+.077+qcFilm.z*.159,.2,.65);
      diffuseColor.rgb*=(1.-wet*.115)*(1.+qcFilm.z*.16);
    }else{
      roughnessFactor=mix(qcTrim.x,.072,wet);
    }
  }
`;

const shine=`
  if(qcSkin){
    vec3 toView=(vec4(vViewPosition,0.)*viewMatrix).xyz;
    vec3 P=cameraPosition-toView,V=normalize(toView);
    vec3 N=normalize((vec4(qcSurface,0.)*viewMatrix).xyz);
    vec3 R=reflect(-V,N);
    float cover=clamp(qcLocal.w,0.,1.);
    float wet=qcFilm.w;
    float nv=clamp(dot(N,V),0.,1.);
    float detail=1.-smoothstep(QC_FAR*.52,QC_FAR,qcDistance);
    float spread=clamp(.004+.00039*qcDistance+.58*geometryRoughness+.006*(1.-wet),.005,.115);
    vec3 scene=qcScene(P,R,cover,spread,detail);
    float f0=qcMirror?.74:(qcWindow?.183:.073)+(qcWindow?.116:.065)*wet;
    float f=mix(f0,.95,qcLobe(nv))*(.51+.49*detail);
    vec3 enamel=max(vec3(0.),outgoingLight-reflectedLight.indirectSpecular*(.31*detail*(1.-.52*cover)));
    outgoingLight=mix(enamel,scene,f);
    if(detail>.001&&cover<.999){
      // A capped microfacet glint over the broad base. Reuse the standard
      // material's lit diffuse term to attenuate the sun in cast shadows.
      float width=.0022+.0029*(1.-wet)+.127*min(.42,geometryRoughness);
      float distanceToSun=1.-min(1.,dot(R,qcSun));
      float taper=width/(width+distanceToSun);
      vec3 direct=reflectedLight.directDiffuse+reflectedLight.directSpecular;
      float lit=clamp(dot(direct,vec3(12.)),.0,1.);
      float spark=qcWindow||qcMirror?0.:max(0.,qcFilm.z-.12);
      float sun=taper*taper*1.41+spark*(.059+.658*sqrt(taper));
      outgoingLight+=qcEnergy*sun*lit*detail*(1.-cover);
    }
    if(qcFilm.x>0.){
      // Each meniscus catches the bright sky along one lip and occludes
      // the substrate along the other. The signed slope also displaces R.
      float lightEdge=max(0.,qcFilm.y);
      float darkEdge=max(0.,-qcFilm.y);
      float key=.20+.58*qcWeather.z+.08*qcEvening;
      vec3 tint=mix(vec3(.81,.939,1.),vec3(1.,.759,.505),cover);
      outgoingLight*=1.-.16*qcFilm.x-.49*darkEdge;
      outgoingLight+=tint*key*(.016*qcFilm.x+lightEdge*(.153+lightEdge*.941));
    }
  }
`;

const normalHook='#include <normal_fragment_maps>';
const lightHook='#include <opaque_fragment>';
const positionHook='#include <begin_vertex>';
const main=/void\s+main\s*\(\s*\)\s*\{/;
const unit=n=>Number.isFinite(n)?Math.min(1,Math.max(0,n)):0;
const fallback=`
vec3 qcScene(vec3 P,vec3 R,float cover,float spread,float detail){
  vec3 sky=mix(qcHorizon,qcZenith,sqrt(clamp(R.y,0.,1.)));
  vec3 earth=qcHorizon*vec3(.11,.095,.081)*(.22+.78*qcWeather.z);
  return mix(earth,sky,smoothstep(-.075-spread,.055+spread,R.y))*(1.-.72*cover);
}`;

// Keep a clean template per hooked shader. A material may be rebound to
// a different budget or sky after its prior textures have been released.
const applied=new WeakMap();

export function createVehicleCoat({lighting,lean=false,projection=fallback,fields={},uniforms:extra={}}={}){
  const source=lighting?.uniforms??{},point=fields.local===undefined;
  const {local='vec4(qcPoint,0.)',trim='vec4(roughnessFactor,metalnessFactor,1.,0.)',
    seed='0.',wet='qcWet',evening='1.-qcWeather.z'}=fields;
  const uniforms={
    qcWeather:{value:new Vector4()},qcWet:source.saltWet??{value:0},
    qcSun:source.saltSun??{value:new Vector3(.55,.56,.62).normalize()},
    qcEnergy:source.saltEnergy??{value:new Color(4.1,3.8,3.45)},
    qcZenith:source.saltZenith??{value:new Color(.37,.58,.95)},
    qcHorizon:source.saltHorizon??{value:new Color(.94,1.03,1.12)}
  };
  if(typeof projection!=='string'||!projection.includes('qcScene')||
     ![local,trim,seed,wet,evening].every(s=>typeof s==='string'&&s.trim()))
    throw TypeError('Expected a qcScene projection and GLSL expressions');
  for(const [k,v] of Object.entries(extra)){
    if(k in uniforms||k==='qcWater'||!v||typeof v!=='object'||!('value' in v))
      throw TypeError('Invalid or reserved coat uniform '+k);
    uniforms[k]=v
  }
  uniforms.qcWater={value:coatBeads({size:lean?128:256})};
  const flags=lean?
    '#define QC_LEAN 1\n#define QC_DETAIL 13.0\n#define QC_TILE 218.112\n#define QC_FAR 30.0\n':
    '#define QC_DETAIL 20.0\n#define QC_TILE 436.224\n#define QC_FAR 50.0\n';
  const varying=point?'varying vec3 qcPoint;\n':'';
  const layer=`
  vec4 qcLocal=${local},qcTrim=${trim};
  float qcSeed=${seed},qcDamp=${wet},qcEvening=${evening};
`;
  let hash=2166136261;
  const code=flags+varying+projection+layer;
  for(let i=0;i<code.length;i++)hash=Math.imul(hash^code.charCodeAt(i),16777619);
  const key='salt-coat-'+(hash>>>0).toString(36);
  function update(time=source.saltTime?.value,weather){
    uniforms.qcWeather.value.set(
      Number.isFinite(time)?time:0,unit(weather?.rain??source.saltRain?.value??0),
      unit(weather?.day??source.saltDay?.value??1),unit(weather?.cloud??source.saltCloud?.value??0))
  }
  function patch(shader){
    if(!uniforms.qcWater.value)throw Error('Vehicle coat already disposed');
    const prior=applied.get(shader);
    const reuse=prior&&shader.fragmentShader===prior.result&&shader.vertexShader===prior.transformed;
    const frag=reuse?prior.frag:shader?.fragmentShader,vertex=reuse?prior.vertex:shader?.vertexShader;
    if(frag?.includes(header))throw Error('Reapply the coat to an unmodified material template');
    if(!frag?.includes(normalHook)||!frag.includes(lightHook)||!main.test(frag)||!shader.uniforms||
      point&&!vertex?.includes(positionHook))throw Error('Missing standard material hooks');
    if(reuse)for(const k of Object.keys(prior.uniforms))
      if(!(k in uniforms)&&shader.uniforms[k]===prior.uniforms[k])delete shader.uniforms[k];
    Object.assign(shader.uniforms,uniforms);
    if(reuse&&prior.key===key){prior.uniforms=uniforms;return}
    const result=frag
      .replace(main,entry=>flags+varying+header+projection+'\n'+entry)
      .replace(normalHook,()=>normalHook+layer+prepare)
      .replace(lightHook,shine+'\n'+lightHook);
    const transformed=point?varying+vertex.replace(positionHook,positionHook+'\n qcPoint=position;'):vertex;
    shader.fragmentShader=result;shader.vertexShader=transformed;
    applied.set(shader,{frag,vertex,result,transformed,key,uniforms});
    if(shader.isShaderMaterial)shader.needsUpdate=true
  }
  function dispose(){
    uniforms.qcWater.value?.dispose();uniforms.qcWater.value=null
  }
  update();
  return {patch,update,dispose,uniforms,key}
}
