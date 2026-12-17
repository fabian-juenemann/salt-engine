import {Color,Vector2,Vector3,Vector4,ShaderMaterial} from 'three';
import {contactFilter} from './shadowing.js';
const u=value=>({value});
const headVertex=`
  varying vec2 mapUV;
  varying vec3 posW,nrmW;
  #ifdef SKIN
    attribute vec4 tangent;
    attribute float ambient;
    attribute float hairMask;
    varying float roots;
    varying vec4 tanW;
    varying float occ;
  #endif
  void main(){
    mapUV=uv;
    vec4 p=modelMatrix*vec4(position,1.);
    posW=p.xyz;
    nrmW=normalize(vec3(vec4(normalMatrix*normal,0.)*viewMatrix));
    #ifdef SKIN
      tanW=vec4(normalize(mat3(modelMatrix)*tangent.xyz),tangent.w);
      occ=ambient;roots=hairMask;
    #endif
    gl_Position=projectionMatrix*viewMatrix*p;
  }
`;
const output=`
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
`;
const direct=`
  varying vec2 mapUV;
  varying vec3 posW,nrmW;
  uniform vec3 mainDir,mainLux,edgeDir,edgeLux,skyLux,groundLux;
  uniform float area,smoothLight;
  #ifdef SHADOW_KEY
    uniform highp sampler2DShadow saltDepth;
    uniform mat4 saltShadowVP;
    uniform vec2 saltShadowStep;
    uniform float saltShadowBias;
    #ifdef STUDIO_PENUMBRA
      uniform vec3 saltShadowX,saltShadowY;
      ${contactFilter}
    #endif
  #endif
  float limit(float x){return clamp(x,0.,1.);}
  float sq(float x){return x*x;}
  vec3 indirect(vec3 N){return mix(groundLux,skyLux,N.y*.5+.5);}
  float visibility(vec3 G){
    #ifdef SHADOW_KEY
      vec4 c=saltShadowVP*vec4(posW,1.);
      vec3 p=c.xyz/c.w*.5+.5;
      if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;
      #ifdef STUDIO_PENUMBRA
        float gl=dot(G,mainDir);
        vec2 grad=vec2(dot(saltShadowX,G),dot(saltShadowY,G))/max(.24,gl);
        p.z-=saltShadowBias+.67*dot(abs(grad),saltShadowStep);
        if(gl<-.29)return .2;
        return mix(.21,1.,penumbraFilter(p,grad));
      #else
      p.z-=saltShadowBias*(1.55-.9*limit(dot(G,mainDir)));
      vec2 a=saltShadowStep*smoothLight,b=vec2(-a.y,a.x);
      float v=.23*texture(saltDepth,p);
      v+=.125*(texture(saltDepth,p+vec3(a.x,.4*a.y,0.))+texture(saltDepth,p-vec3(a.x,.4*a.y,0.))
      +texture(saltDepth,p+vec3(-.4*a.x,a.y,0.))+texture(saltDepth,p-vec3(-.4*a.x,a.y,0.)));
      v+=.0675*(texture(saltDepth,p+vec3(a*1.41,0.))+texture(saltDepth,p-vec3(a*1.41,0.))
      +texture(saltDepth,p+vec3(b*1.41,0.))+texture(saltDepth,p-vec3(b*1.41,0.)));
      return v;
      #endif
    #else
      return 1.;
    #endif
  }
  float specularLobe(float nh,float a2){
    float r=nh*nh*(a2-1.)+1.;
    return a2/max(1.e-6,r*r);
  }
  float fresnel(float f0,float d){
    float k=1.-d; return f0+(1.-f0)*sq(k*k)*k;
  }
`;
const skin=direct+`
  varying vec4 tanW;
  varying float occ;
  varying float roots;
  uniform sampler2D baseColor,dermis;
  uniform vec3 tint;
  uniform vec2 complexion;
  uniform float scatter,oil;
  // Integral of a cosine smoothed over a short surface arc. Diffusion
  // extends red further than green and blue. Cap the area at the terminator.
  vec3 diffusion(float d, float amount){
    vec3 width=vec3(.39,.21,.14)*amount+.021;
    vec3 t=max(width-abs(d),vec3(0.));
    return max(0.,d)*(1.-width*width/3.)+.25*t*t/width;
  }
  vec3 lobe(vec3 N,vec3 G,vec3 V,vec3 L,vec3 C,vec3 dye,float rough,float vis,float pass,float softness){
    float gl=dot(G,L),nl=dot(N,L),nv=max(.04,dot(N,V));
    float nd=.55*gl+.45*nl;
    vec3 d=diffusion(nd,scatter);
    float shadow=vis;
    vec3 tr=vec3(1.,.34,.16)*pass*scatter*max(0.,-gl)*(.22+.78*sq(max(0.,-dot(V,L))));
    vec3 diff=d*mix(vec3(vis),vec3(sqrt(max(.0,vis)),vis,vis),scatter)+tr;
    vec3 H=normalize(V+L);
    float nh=limit(dot(H,N)),vh=limit(dot(V,H));
    float f=fresnel(.028,vh);
    float a=rough*rough;
    float fine=specularLobe(nh,a*a+softness);
    float wide=specularLobe(nh,sq(min(1.,a+.235))+softness);
    float k=a*.5;
    float masking=limit(nl)/max(.001,mix(limit(nl),1.,k)*mix(nv,1.,k));
    float spec=min(2.5,mix(fine,wide,.39)*f*.25*masking)*oil;
    return C*(dye*diff*(1.-f)+spec*shadow);
  }
  void main(){
    vec3 G=normalize(nrmW),V=normalize(cameraPosition-posW);
    vec3 T=normalize(tanW.xyz-G*dot(tanW.xyz,G)),B=cross(G,T)*tanW.w;
    vec3 detail=texture2D(dermis,mapUV).rgb;
    vec2 n=(detail.rg*2.-1.)*complexion.x;
    vec3 N=normalize(G*sqrt(max(.025,1.-dot(n,n)))+T*n.x+B*n.y);
    float rough=clamp(.24+.38*detail.b+complexion.y,.26,.7);
    vec3 dye=texture2D(baseColor,mapUV).rgb*tint;
    // LOCAL_SKIN
    dye*=mix(vec3(1.),vec3(.072,.048,.045),roots);
    float warm=limit((dye.r-dye.g)*2.1-.12);
    float pass=warm*(.038+.235*(1.-occ));
    float shade=visibility(G);
    vec3 light=lobe(N,G,V,mainDir,mainLux,dye,rough,shade,pass,area*area);
    light+=lobe(N,G,V,edgeDir,edgeLux,dye,rough,1.,pass,.032);
    vec3 hemi=indirect(N);
    light+=dye*hemi*mix(.08,1.,occ);
    light+=indirect(reflect(-V,N))*fresnel(.024,limit(dot(N,V)))*.52*occ;
    light*=(.32+.68*occ)*(1.-.82*roots);
    // LOCAL_OCCLUSION
    gl_FragColor=vec4(light,1.);
`+output+'}';

const eyes=direct+`
 uniform sampler2D baseColor;
 uniform vec3 tint;
 uniform float gloss;
 void main(){
   vec3 N=normalize(nrmW),V=normalize(cameraPosition-posW);
   float vis=visibility(N);
   #ifdef CORNEA
    vec3 R=reflect(-V,N);
    float h=max(0.,dot(R,mainDir));
    float glint=smoothstep(.954,.967,h)*.15+smoothstep(.976,.99,h)*.8;
    glint+=.6*smoothstep(.996,.9995,dot(R,normalize(mainDir+vec3(.45,-.04,.04))));
    float edge=pow(max(0.,dot(R,edgeDir)),85.);
    vec3 color=indirect(R)*fresnel(.022,limit(dot(V,N)))+mainLux*(glint*vis*.55)+edgeLux*edge*.31;
    gl_FragColor=vec4(color,limit(gloss*(glint+.7*edge+.065)));
   #else
    vec3 albedo=tint;
    #ifdef MAP
      albedo*=texture2D(baseColor,mapUV).rgb;
    #endif
    float nl=dot(N,mainDir);
    vec3 color=albedo*(indirect(N)+mainLux*(max(0.,.76*nl+.24)*vis)+edgeLux*(.49*max(0.,dot(N,edgeDir))));
    color+=mainLux*pow(limit(dot(N,normalize(mainDir+V))),105.)*vis*gloss;
    gl_FragColor=vec4(color,1.);
   #endif
`+output+'}';

// Two direct lights with calibrated half-width and hemispheric fill. All maps
// use the same UV set. Store tangent-space XY in RG and roughness in B.
export class PortraitLight{
  constructor({shadow=null,key=[-.57,.66,.55],rim=[.74,.22,-.63],
    intensity=[2.6,2.24,2.04],edge=[1.54,1.9,2.27],sky=[.35,.44,.55],ground=[.24,.16,.12],size=.145,softness=3.1}={}){
    this.shadow=shadow;
    this.uniforms={...shadow?.uniforms,mainDir:u(new Vector3(...key).normalize()),edgeDir:u(new Vector3(...rim).normalize()),
      mainLux:u(new Color(...intensity)),edgeLux:u(new Color(...edge)),skyLux:u(new Color(...sky)),groundLux:u(new Color(...ground)),
      area:u(size),smoothLight:u(softness)};
    this.header=direct;
    this.defines=shadow?{SHADOW_KEY:1,...(shadow.contact?{STUDIO_PENUMBRA:1}:{})}:{}
  }
  skin({albedo,normalRoughness,tint=[1,1,1],scatter=1,oil=1,bump=1,roughness=0,variation="",attenuation=""}={}){
    return new ShaderMaterial({name:'Salt dermis',defines:{...this.defines,SKIN:1},vertexShader:headVertex,fragmentShader:skin.replace('// LOCAL_SKIN',variation).replace('// LOCAL_OCCLUSION',attenuation),
      defaultAttributeValues:{tangent:[1,0,0,1],ambient:[1],hairMask:[0]},uniforms:{...this.uniforms,baseColor:u(albedo),dermis:u(normalRoughness),
        tint:u(new Color(...tint)),scatter:u(scatter),oil:u(oil),complexion:u(new Vector2(bump,roughness))}})
  }
  eye({albedo,cornea=false,tint=[1,1,1],gloss=0}={}){
    return new ShaderMaterial({name:cornea?'Salt wet cornea':'Salt iris',defines:{...this.defines,...(cornea?{CORNEA:1}:albedo?{MAP:1}:{})},
      vertexShader:headVertex,fragmentShader:eyes,transparent:cornea,depthWrite:!cornea,uniforms:{...this.uniforms,
        baseColor:u(albedo||null),tint:u(new Color(...tint)),gloss:u(gloss)}})
  }
}

const corneaVS=`
 varying vec3 posW,nrmW,localRay,localPoint;
 varying vec2 mapUV;
 void main(){
   vec4 p=modelMatrix*vec4(position,1.);
   posW=p.xyz;
   nrmW=normalize(mat3(modelMatrix)*normal);
   localPoint=position;
   localRay=(vec4(cameraPosition-p.xyz,0.)*modelMatrix).xyz;
   mapUV=uv;
   gl_Position=projectionMatrix*viewMatrix*p;
 }`;
const corneaFS=direct+`
 uniform sampler2D irisMap,veinMap;
 uniform vec3 tint;
 uniform vec4 lens;
 varying vec3 localRay,localPoint;
 // Unit sphere, local +Z is the gaze axis. The iris is a recessed disk
 // intersected by the ray after entering the moist outer layer.
 float catchLight(float d,float angle,float pixel){
   return (1.-smoothstep(max(.0,angle-pixel),angle+pixel,d))*min(1.,sq(angle/pixel));
 }
 void main(){
   vec3 G=normalize(localPoint),N=normalize(nrmW);
   vec3 V=normalize(cameraPosition-posW),L=normalize(localRay);
   vec3 bent=refract(-L,G,.741);
   float path=(lens.x-G.z)/min(-.008,bent.z);
   vec2 P=(G.xy+bent.xy*max(.0,path))/lens.y;
   float r=length(P),aa=clamp(fwidth(r)*.74,.005,.22);
   float ring=1.-smoothstep(.962-aa,.995+aa,r);
   ring*=smoothstep(.46,.79,G.z);
   float pupil=1.-smoothstep(lens.z-aa,lens.z+aa,r);
   float rr=.153+.847*clamp((r-lens.z)/(1.-lens.z),.0,1.);
   vec2 q=.5+vec2(.5,-.5)*(rr*P/max(r,.0001));
   vec3 iris=texture2D(irisMap,q).rgb*tint;
   float rim=1.-.86*smoothstep(.71,.972,r);
   float arc=clamp(-dot(mainDir,N)*.26+.26,.0,.35);
   iris*=rim*(1.+arc);
   iris=mix(iris,vec3(.0011,.00096,.0016),pupil);
   vec3 sclera=texture2D(veinMap,vec2(.5)+vec2(.34,-.34)*G.xy).rgb;
   sclera=mix(vec3(.23,.143,.116),sclera,.68)*vec3(.82,.871,.91);
   float socket=1.-.33*smoothstep(.22,.64,abs(G.x))-.27*smoothstep(-.25,.25,G.y);
   sclera*=socket;
   float limbus=1.-.68*exp(-abs(r-.994)*12.);
   vec3 dye=mix(sclera*limbus,iris,ring);
   float vis=visibility(N),nl=limit(dot(mainDir,N));
   vec3 R=reflect(-V,N);
   float w=clamp(length(fwidth(R))*.43,.005,.32);
   vec3 fill=indirect(N);
   vec3 color=dye*(fill+mainLux*(.27+.73*nl)*vis+edgeLux*max(.0,dot(N,edgeDir))*.7);
   // A diffusing card in front of the key, plus a small wall reflection.
   // Fixed to the studio rather than the gaze, so it travels on the cornea.
   vec3 card=normalize(mainDir*vec3(.74,.37,.87)+vec3(0.,-.015,.44));
   vec2 box=abs((R-card).xy)*vec2(.91,1.24);
   float glint=catchLight(max(box.x,box.y)*.65+length(box)*.35,.109,max(.052,w))*smoothstep(.0,.65,R.z);
   vec3 second=normalize(card+vec3(.255,-.093,.037));
   float sparkle=catchLight(length(R-second),.035,w);
   float grazing=catchLight(length(R-edgeDir),.18,w);
   vec3 sheen=indirect(R)*(.053+.16*smoothstep(.25,.36,R.y));
   float ceiling=.079*smoothstep(.08,.27,R.y)*(1.-smoothstep(.32,.54,R.y));
   sheen+=ceiling*(.54+.46*R.x)*mainLux;
   color*=(.8+.2*vis)*mix(1.,.44,smoothstep(.015,.39,G.y));
   color+=lens.w*((1.15*glint+.17*sparkle)*mainLux*(.62+.38*vis)+grazing*edgeLux*.63+sheen*.32);
   gl_FragColor=vec4(color,1.);
`+output+'}';

// One depth-writing surface for both the sclera and the iris. Use a uniform
// sphere and rotate its +Z axis toward the target. Radii are normalized.
export function cornealEye(light,{iris,sclera,tint=[1.43,2.4,2.15],depth=.78,radius=.455,pupil=.34,gloss=1}={}){
  if(!(radius>0&&radius<1&&pupil>=.01&&pupil<.96&&depth>0&&depth<1&&gloss>=0))throw RangeError('Bad eye parameters');
  return new ShaderMaterial({name:'Salt iris optics',vertexShader:corneaVS,fragmentShader:corneaFS,
    defines:light.defines,uniforms:{...light.uniforms,irisMap:u(iris),veinMap:u(sclera),tint:u(new Color(...tint)),
      lens:u(new Vector4(depth,radius,pupil,gloss))}})
}
