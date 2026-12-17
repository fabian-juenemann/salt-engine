import { leafCoverage } from './leaf-opacity.js'
const encodeNormal = `vec2 oct(vec3 n){
 n/=dot(abs(n),vec3(1));
 if(n.z<0.)n.xy=(1.-abs(n.yx))*mix(vec2(-1),vec2(1),step(vec2(0),n.xy));
 return n.xy*.5+.5;
}
`
const decodeNormal = `vec3 unfold(vec2 p){
 p=p*2.-1.;
 vec3 n=vec3(p,1.-abs(p.x)-abs(p.y));
 n.xy-=sign(n.xy)*max(0.,-n.z);
 return normalize(n);
}
`
export const captureVertex = `
out vec2 tex;out vec3 N, tint,point;
void main(){
 tex=uv;N=normal;tint=color.rgb;point=position;
 gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`
export const captureFragment = `
uniform sampler2D albedo,normals,orm;
uniform bool leaf;
uniform float captureCutoff,normalStrength,occlusion,leafOpacity;
in vec2 tex;in vec3 N,tint,point;
layout(location=0) out vec4 baseOut;
layout(location=1) out vec4 dataOut;
${encodeNormal}
void main(){
 vec4 c=texture(albedo,tex);
 vec3 map=texture(normals,tex).xyz*2.-1.;
 vec2 prop=texture(orm,tex).rg;
 vec3 n=normalize(N);
 vec3 dx=dFdx(point),dy=dFdy(point);
 vec2 u=dFdx(tex),v=dFdy(tex);
 vec3 tx=cross(dy,n),ty=cross(n,dx);
 vec3 t=tx*u.x+ty*v.x,b=tx*u.y+ty*v.y;
 float inv=inversesqrt(max(1e-9,max(dot(t,t),dot(b,b))));
 n=normalize(n*max(map.z,.01)+(t*map.x+b*map.y)*inv*normalStrength);
 if(leaf&&c.a<captureCutoff)discard;
 if(leaf){ ${leafCoverage} }
 baseOut=vec4(sqrt(c.rgb*tint*mix(1.,prop.r,occlusion)),1.);
 dataOut=vec4(oct(n),gl_FragCoord.z,prop.g);
}`
export const resolveFragment = `
${encodeNormal}
${decodeNormal}
in vec2 tex;uniform sampler2D base,surface;
layout(location=0) out vec4 a;
layout(location=1) out vec4 b;
void main(){
 ivec2 px=ivec2(tex*vec2(textureSize(base,0))/float(SS))*SS;
 a=vec4(0);b=vec4(0);vec3 n=vec3(0.);
 for(int i=0;i<SS;i++)for(int j=0;j<SS;j++){
  vec4 c=texelFetch(base,px+ivec2(i,j),0);
  vec4 s=texelFetch(surface,px+ivec2(i,j),0);
  a+=c;b+=s;n+=unfold(s.xy)*c.a;
 }
 if(dot(n,n)>.00001)b.xy=oct(n)*a.a;
 a/=float(SS*SS);b/=float(SS*SS);
}`
// Salt 2.0 edge padding (bake time). STRAIGHTEN turns the premultiplied resolve into straight alpha (colour and
// surface divided by coverage). Every later pass grows the filled region by one texel: an empty texel (a == 0, no
// stored depth) takes the mean of its filled 4-neighbours, else of its filled diagonal neighbours, and keeps a == 0.
// Neighbours outside the texel's own tile are never read, so nothing bleeds between views. A filled texel is one
// with coverage or a stored depth (captured depth lies strictly inside (0, 1)).
export const dilateFragment = `${encodeNormal}${decodeNormal}
uniform sampler2D base,surface;
uniform int tileSize;
layout(location=0) out vec4 a;
layout(location=1) out vec4 b;
bool inside(ivec2 q,ivec2 lo){return all(greaterThanEqual(q,lo))&&all(lessThan(q,lo+tileSize));}
void main(){
 ivec2 px=ivec2(gl_FragCoord.xy);
 vec4 c=texelFetch(base,px,0),s=texelFetch(surface,px,0);
 #ifdef STRAIGHTEN
 // A covered texel keeps a stored depth of at least 1/255, so it counts as filled after an 8-bit store too.
 if(c.a>0.){c.rgb=min(c.rgb/c.a,vec3(1.));s=min(s/c.a,vec4(1.));s.b=max(s.b,1./255.);}
 a=c;b=s;
 #else
 if(c.a>0.||s.b>0.){a=c;b=s;return;}
 ivec2 lo=(px/tileSize)*tileSize;
 // Normals are averaged decoded (unit vectors), not as octahedral codes: codes across the fold seam (z < 0)
 // are far apart although their normals are close.
 vec4 ca=vec4(0),sa=vec4(0);vec3 ns=vec3(0);float n=0.;
 ivec2 o4[4]=ivec2[4](ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));
 ivec2 o8[4]=ivec2[4](ivec2(1,1),ivec2(-1,1),ivec2(1,-1),ivec2(-1,-1));
 for(int k=0;k<4;k++){
  ivec2 q=px+o4[k];
  if(!inside(q,lo))continue;
  vec4 cq=texelFetch(base,q,0),sq=texelFetch(surface,q,0);
  if(cq.a>0.||sq.b>0.){ca+=cq;sa+=sq;ns+=unfold(sq.rg);n+=1.;}
 }
 if(n<.5)for(int k=0;k<4;k++){
  ivec2 q=px+o8[k];
  if(!inside(q,lo))continue;
  vec4 cq=texelFetch(base,q,0),sq=texelFetch(surface,q,0);
  if(cq.a>0.||sq.b>0.){ca+=cq;sa+=sq;ns+=unfold(sq.rg);n+=1.;}
 }
 if(n>.5){a=vec4(ca.rgb/n,0.);b=sa/n;if(dot(ns,ns)>1e-6)b.rg=oct(ns);}
 else{a=vec4(0);b=vec4(0);}
 #endif
}`
const common = `
uniform float grid,tile,radius;
varying vec3 point;
flat varying vec3 towardEye;
flat varying vec3 localEye;
#ifdef ADAPTIVE_VIEW
flat varying float detail;
#endif
flat varying mat3 rotation;
flat varying vec3 eyeCenter;
flat varying float extent;
flat varying vec3 tint;
mat3 basis(vec3 d){
 vec3 right=abs(d.y)>.99999?vec3(1,0,0):normalize(cross(vec3(0,1,0),d));
 return mat3(right,cross(d,right),d);
}`
export const viewVertex =
  common +
  `
uniform vec3 center;
#include <fog_pars_vertex>
void main(){
 tint=vec3(1.);
 #if defined(USE_INSTANCING_COLOR) && !defined(DEPTH_ONLY)
 tint=instanceColor;
 // A near tree is rendered as a mesh, retaining the atlas for its shadow.
 if(tint.g==0.){gl_Position=vec4(2.,2.,2.,1.);return;}
 #endif
 mat4 mv=modelViewMatrix;
 #ifdef USE_INSTANCING
 mv=mv*instanceMatrix;
 #endif
 eyeCenter=(mv*vec4(center,1)).xyz;
 float scale=length(mv[0].xyz);
 extent=scale*radius;
 rotation=mat3(mv)/scale;
 #ifdef USE_FOG
 vFogDepth=-eyeCenter.z;
 #endif
 // Transform the eye into this tree's capture space, including its yaw
 // and non-uniform scale. An orthographic pass has parallel view rays.
 localEye=inverse(rotation)*(isOrthographic?vec3(0,0,1):-eyeCenter);
 towardEye=normalize(localEye);
 #ifdef ADAPTIVE_VIEW
 float size=radius*max(scale,max(length(mv[1].xyz),length(mv[2].xyz)));
 float fraction=size*projectionMatrix[1][1]/(isOrthographic?1.:max(.001,length(eyeCenter)));
 detail=smoothstep(.055,.115,fraction);
 #endif
 // The zoom is a capture-space quantity: |localEye| is the eye distance in units of the scale, so a non-uniform
 // scale (a stretched tree) still gets the quad that covers its tangent cone.
 float zoom=isOrthographic?1.:inversesqrt(max(.5,1.-extent*extent/max(dot(localEye,localEye),1e-8)));
 point=basis(towardEye)*vec3(position.xy*zoom/radius,0.);
 gl_Position=projectionMatrix*vec4(eyeCenter+rotation*point*extent,1.);
}`
export const viewFragment =
  common +
  `
#include <fog_pars_fragment>
uniform sampler2D pigment,details;
uniform float yaw,pitch,parallaxScale,cutoff,softness,brightness,saturation,backlight,specularScale,roughnessBias;
uniform int diagnostic;
uniform bool graphUnlit;
uniform mat4 projectionMatrix;
uniform vec3 ambientLightColor;
// Salt 2.0: dithered LOD crossfade in [-1, 1], 0 opaque (+f incoming, -f outgoing: complementary pixels).
uniform float saltLodFade;
#ifdef SALT_IMPOSTOR_SH
uniform vec3 saltIndSH[9];
uniform vec4 saltIndMix;
vec3 saltImpostorSH(vec3 n){
 return saltIndSH[0]*.886227+saltIndSH[1]*(1.023328*n.y)+saltIndSH[2]*(1.023328*n.z)+saltIndSH[3]*(1.023328*n.x)
  +saltIndSH[4]*(.858086*n.x*n.y)+saltIndSH[5]*(.858086*n.y*n.z)+saltIndSH[6]*(.743125*n.z*n.z-.247708)
  +saltIndSH[7]*(.858086*n.x*n.z)+saltIndSH[8]*(.429043*(n.x*n.x-n.y*n.y));
}
#endif
#if NUM_DIR_LIGHTS > 0
struct DirectionalLight {vec3 direction; vec3 color;};
uniform DirectionalLight directionalLights[NUM_DIR_LIGHTS];
#endif
#if NUM_HEMI_LIGHTS > 0
struct HemisphereLight {vec3 direction;vec3 skyColor;vec3 groundColor;};
uniform HemisphereLight hemisphereLights[NUM_HEMI_LIGHTS];
#endif
${decodeNormal}
vec2 coord(vec2 id,vec2 xy){
 vec2 uv=xy*.5+.5;
 return (id+clamp(uv,vec2(.5/tile),vec2(1.-.5/tile)))/grid;
}
vec3 rotateY(vec3 d,float angle){
 float c=cos(angle),s=sin(angle);
 return vec3(d.x*c+d.z*s,d.y,d.z*c-d.x*s);
}
vec3 orbit(float a,float elevation){
 return vec3(sin(a)*cos(elevation),sin(elevation),cos(a)*cos(elevation));
}
vec3 normalSum=vec3(0),colorSum=vec3(0),frameSum=vec3(0);
float depthSum=0.,coverage=0.,roughSum=0.,rawDepth=0.;
void tap(vec2 id,float weight,vec3 ray){
 if(weight<.001)return;
 #ifdef SINGLE_VIEW
 vec3 d=towardEye;
 #elif defined(RING_VIEW)
 float angle=6.28318530718*(id.x+grid*id.y)/(grid*grid);
 vec3 d=orbit(angle+yaw,pitch);
 #elif defined(LAT_VIEW)
 id.x=mod(id.x,grid);
 vec3 d=orbit(yaw+6.28318530718*id.x/grid,3.14159265359*(id.y/(grid-1.)-.5));
 #elif defined(OCT_VIEW)
 vec3 d=rotateY(unfold(id/(grid-1.)).xzy,yaw);
 #else
 vec2 k=id/(grid-1.);
 vec2 h=vec2(k.x+k.y-1.,k.x-k.y);
 vec3 d=rotateY(normalize(vec3(h.x,max(0.,1.-abs(h.x)-abs(h.y)),h.y)),yaw);
 #endif
 mat3 frame=transpose(basis(d));
 vec3 q=frame*point,v=frame*ray;
 vec2 uv=coord(id,q.xy);
 vec4 c=texture2D(pigment,uv),s=texture2D(details,uv);
 float denom=max(.35,v.z);
 #if PARALLAX_STEPS > 0
 #ifdef ADAPTIVE_VIEW
 if(detail>0.){
 #endif
 // Follow the eye ray through the stored depth field. Stop on disocclusion
 // and keep the last valid sample rather than jumping across empty texels.
 vec2 probe=q.xy;
 for(int stepIndex=0;stepIndex<PARALLAX_STEPS;stepIndex++){
   #ifdef STRAIGHT_ATLAS
   float z=c.a>.06?1.-2.*s.b:0.;
   #else
   float z=c.a>.06?1.-2.*s.b/c.a:0.;
   #endif
   vec2 next=q.xy+v.xy*(parallaxScale*(z-q.z)/denom);
   if(stepIndex>0){
     if(length(next-probe)*tile<.5)break;
     next=mix(probe,next,.65);
   }
   probe=next;
   vec2 corrected=coord(id,next);
   vec4 cc=texture2D(pigment,corrected),ss=texture2D(details,corrected);
   if(cc.a<=.05){
     #ifdef ADAPTIVE_VIEW
     if(stepIndex==0)weight*=1.-.28*detail;
     #else
     if(stepIndex==0)weight*=.72;
     #endif
     break;
   }
   #ifdef ADAPTIVE_VIEW
   c=mix(c,cc,detail);s=mix(s,ss,detail);
   #else
   c=cc;s=ss;
   #endif
 }
 #ifdef ADAPTIVE_VIEW
 }
 #endif
 #endif
 if(c.a<.004)return;
 #ifndef STRAIGHT_ATLAS
 s/=c.a;
 #endif
 float w=c.a*weight;
 #ifdef SINGLE_VIEW
 normalSum+=basis(towardEye)*transpose(basis(orbit(yaw,pitch)))*unfold(s.rg)*w;
 #else
 normalSum+=unfold(s.rg)*w;
 depthSum+=clamp((1.-2.*s.b-q.z)/denom,-1.,1.)*w;
 #endif
 #ifdef STRAIGHT_ATLAS
 vec3 albedo=c.rgb;
 #else
 vec3 albedo=c.rgb/c.a;
 #endif
 colorSum+=albedo*albedo*w;
 roughSum+=s.a*w;coverage+=w;
 if(diagnostic!=0){
  rawDepth+=s.b*w;
  frameSum+=vec3(mod(id.x,2.),mod(id.y,2.),mod(id.x+id.y,2.))*w;
 }
}
vec2 ringId(float index){
 float wrapped=mod(index,grid*grid);
 return vec2(mod(wrapped,grid),floor(wrapped/grid));
}
float bayer2(vec2 p){
 vec2 i=mod(floor(p),2.);
 return 2.*i.x+3.*i.y-4.*i.x*i.y;
}
void main(){
 if(saltLodFade!=0.){
  float g=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
  if(saltLodFade>0.?g>=saltLodFade:g< -saltLodFade)discard;
 }
 vec3 local=rotateY(towardEye,-yaw);
 #ifdef OCT_VIEW
 vec3 d=local/dot(abs(local),vec3(1.));
 vec2 fOct=d.xz;
 if(d.y<0.)fOct=(1.-abs(fOct.yx))*mix(vec2(-1.),vec2(1.),step(vec2(0.),fOct));
 vec2 p=clamp(.5+.5*fOct,0.,1.)*(grid-1.);
 #elif defined(LAT_VIEW)
 vec2 p=vec2(fract(atan(local.x,local.z+1e-7)/6.28318530718)*grid,
   (asin(clamp(local.y,-1.,1.))/3.14159265359+.5)*(grid-1.));
 #else
 vec3 d=normalize(vec3(local.x,max(0.,local.y),local.z)+vec3(0,.00001,0));
 d/=dot(abs(d),vec3(1));
 vec2 p=(.5+.5*vec2(d.x+d.z,d.x-d.z))*(grid-1.);
 #endif
 vec3 ray=isOrthographic?towardEye:normalize(localEye-point*extent);
 #ifdef SINGLE_VIEW
 tap(vec2(0),1.,ray);
 #elif defined(RING_VIEW)
 float index=atan(local.x,local.z+1e-7)*(grid*grid)/6.28318530718;
 #ifdef FAST_VIEW
 tap(ringId(floor(index+.5)),1.,ray);
 #else
 tap(ringId(floor(index)),1.-fract(index),ray);
 tap(ringId(floor(index)+1.),fract(index),ray);
 #endif
 #elif defined(FAST_VIEW)
 tap(floor(p+.5),1.,ray);
 #else
 #ifdef ADAPTIVE_VIEW
 if(detail<=0.){tap(floor(p+.5),1.,ray);}
 else {
 #endif
 vec2 a=min(floor(p),vec2(grid-2.));
 #ifdef LAT_VIEW
 a.x=floor(p.x);
 #endif
 vec2 f=clamp(p-a,0.,1.);
 #ifdef ADAPTIVE_VIEW
 f=mix(floor(f+.5),f,detail);
 #endif
 #ifdef BILINEAR_VIEW
 tap(a,(1.-f.x)*(1.-f.y),ray);
 tap(a+vec2(1,0),f.x*(1.-f.y),ray);
 tap(a+vec2(0,1),(1.-f.x)*f.y,ray);
 tap(a+1.,f.x*f.y,ray);
 #else
 tap(a,1.-max(f.x,f.y),ray);
 tap(a+(f.x>f.y?vec2(1,0):vec2(0,1)),abs(f.x-f.y),ray);
 tap(a+1.,min(f.x,f.y),ray);
 #endif
 #ifdef ADAPTIVE_VIEW
 }
 #endif
 #endif
 float threshold=cutoff;
 #ifdef DITHER_VIEW
 vec2 pixel=floor(gl_FragCoord.xy);
 float rank=4.*bayer2(pixel)+bayer2(floor(pixel*.5));
 threshold=clamp(cutoff+softness*((rank+.5)/16.-.5),.005,.995);
 #endif
 if(coverage<.004)discard;
 #ifdef DEPTH_ONLY
 if(coverage<threshold)discard;
 #else
 if(diagnostic!=2&&coverage<threshold)discard;
 #endif
 vec3 hit=eyeCenter+extent*rotation*(point+ray*(depthSum/coverage));
 vec4 clip=projectionMatrix*vec4(hit,1.);
 #ifndef DEPTH_ONLY
 vec3 V=normalize(rotation*ray);
 vec3 rawN=transpose(inverse(rotation))*normalSum;
 // A degenerate normal sum (no texel coverage of the normal) falls back to the view vector, never vec3(0).
 vec3 n=dot(rawN,rawN)>1e-8?rawN*inversesqrt(dot(rawN,rawN)):V;
 float rough=clamp(roughSum/coverage+roughnessBias,.12,1.);
 vec3 light=vec3(0),spec=vec3(0);
 #ifdef SALT_IMPOSTOR_SH
 // Salt 2.0 photoreal: the IndirectLight SH9 replaces the ambient and hemisphere lights it silences.
 vec3 nwRaw=(vec4(n,0.)*viewMatrix).xyz;
 light+=max(saltImpostorSH(dot(nwRaw,nwRaw)>1e-8?nwRaw*inversesqrt(dot(nwRaw,nwRaw)):vec3(0.,1.,0.)),vec3(0.))*saltIndMix.z;
 #else
 light+=ambientLightColor;
 #if NUM_HEMI_LIGHTS > 0
 for(int i=0;i<NUM_HEMI_LIGHTS;i++){
  HemisphereLight l=hemisphereLights[i];
  light+=mix(l.groundColor,l.skyColor,.5+.5*dot(n,l.direction));
 }
 #endif
 #endif
 #if NUM_DIR_LIGHTS > 0
 #ifdef SALT_SUN_VIS
 // Salt 2.0 photoreal: the sun shadow cascades at the reconstructed hit (world space), picked by direction.
 vec3 saltP=((vec4(hit,1.)-viewMatrix[3])*viewMatrix).xyz;
 vec3 saltNw=(vec4(n,0.)*viewMatrix).xyz;
 vec3 saltN=dot(saltNw,saltNw)>1e-8?saltNw*inversesqrt(dot(saltNw,saltNw)):vec3(0.,1.,0.);
 float saltIgn=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 float saltSunVis=saltSunVisibility(saltP,saltN,saltIgn,1.);
 vec3 saltSunView=normalize((viewMatrix*vec4(saltSunDir,0.)).xyz);
 #endif
 for(int i=0;i<NUM_DIR_LIGHTS;i++){
  DirectionalLight l=directionalLights[i];
  float vis=1.;
  #ifdef SALT_SUN_VIS
  if(dot(l.direction,saltSunView)>.99996)vis=saltSunVis;
  #endif
  float nlr=dot(n,l.direction);
  float nl=max(0.,nlr);
  #ifdef SALT_PHOTOREAL
  // Energy-conserving wrap (w = .5) of a canopy volume plus diffuse transmission from behind.
  // The transmitted share comes out of the wrap, so backlight 1 does not add energy.
  light+=l.color*vis*((1.-backlight)*max(nlr+.5,0.)/2.25+backlight*max(0.,-nlr));
  #else
  light+=l.color*(.125+.74*nl+backlight*max(0.,-nlr));
  #endif
  // V == -L (backlit, looking at the sun) gives a zero half vector: no highlight instead of NaN.
  vec3 hv=V+l.direction;
  float h2=dot(hv,hv);
  if(h2>1e-8)spec+=l.color*vis*.014*nl*pow(max(0.,dot(n,hv*inversesqrt(h2))),2./pow(rough,4.));
 }
 #endif
 #endif
 #ifdef PLANE_DEPTH
 gl_FragDepth=gl_FragCoord.z;
 #else
 gl_FragDepth=clamp(.5+.5*clip.z/clip.w,0.,1.);
 #endif
 #ifdef DEPTH_ONLY
 gl_FragColor=vec4(vec3(gl_FragDepth),1.);
 #else
 vec3 base=tint*colorSum/coverage;
 float grey=dot(base,vec3(.2126,.7152,.0722));
 base=max(vec3(0.),mix(vec3(grey),base,saturation))*brightness;
 if(diagnostic!=0){
   vec3 debugColor=diagnostic==1?sqrt(base):diagnostic==2?vec3(coverage):
    diagnostic==3?.5+.5*(dot(normalSum,normalSum)>1e-8?normalize(normalSum):vec3(0.,1.,0.)):diagnostic==4?vec3(rawDepth/coverage):
    diagnostic==5?vec3(rough):frameSum/coverage;
   gl_FragColor=vec4(debugColor,1.);return;
 }
 gl_FragColor=vec4(graphUnlit?base:base*light*.31831+spec*specularScale,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
 #include <fog_fragment>
 #endif
}`
