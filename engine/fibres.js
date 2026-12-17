import {InstancedBufferAttribute,InstancedBufferGeometry,BufferAttribute,ShaderMaterial,
  Vector3,Sphere,Box3,Mesh,DoubleSide,Color} from 'three';
const vertex=`
  attribute vec3 root,guide,bow,outward;
  attribute vec4 spec;
  uniform vec3 wind;
  uniform float px;
  varying vec4 ribbon;
  varying vec3 world,hair,axis;
  void main(){
    float t=position.x,phi=t*spec.z+spec.w*35.;
    vec3 n=normalize(outward);
    vec3 across=cross(n,guide);
    across=dot(across,across)>1.e-14?normalize(across):vec3(1.,0.,0.);
    float c=cos(phi),s=sin(phi);
    vec3 curl=c*across+s*n;
    vec3 bend=bow+wind*(spec.w*dot(guide,guide));
    vec3 p=root+t*(guide+t*bend+spec.y*curl);
    vec3 tangent=guide+2.*t*bend+spec.y*(curl+t*spec.z*(c*n-s*across));
    vec4 P=modelMatrix*vec4(p,1.);
    vec3 T=normalize(mat3(modelMatrix)*tangent);
    vec3 V=normalize(cameraPosition-P.xyz);
    vec3 W=cross(V,T);
    W*=inversesqrt(max(dot(W,W),1.e-8));
    float scale=length(modelMatrix[0].xyz);
    float width=spec.x*scale*(1.-t*t*.92);
    float w=max(width,px*(-(viewMatrix*P).z)/projectionMatrix[1][1]);
    ribbon=vec4(position.y*.5+.5,t,width/max(1.e-9,w),spec.w);
    world=P.xyz;hair=T;axis=mat3(modelMatrix)*n;
    gl_Position=projectionMatrix*viewMatrix*vec4(P.xyz+W*(w*.5*position.y),1.);
  }`;
const fragment=`
  uniform vec3 mainDir,mainLux,edgeDir,edgeLux,skyLux,groundLux;
  uniform vec3 color0,color1;
  uniform float gloss;
  varying vec4 ribbon;
  varying vec3 world,hair,axis;
  float lobe(vec3 T,vec3 H,float a){
    float d=dot(T,H)-a;
    return max(0.,1.-d*d);
  }
  void main(){
    float t=ribbon.y,h=ribbon.w;
    float e=clamp(1.35*fwidth(ribbon.x),.002,1.);
    float cover=smoothstep(.0,e*1.1,min(ribbon.x,1.-ribbon.x)+.16*e)*ribbon.z;
    #ifdef CLUMP
      float k=ribbon.x*5.+sin(t*12.+h*30.)*.19;
      float groove=abs(fract(k)-.5);
      float streak=1.-smoothstep(.24,.51,groove);
      streak=mix(streak,.7,smoothstep(.06,.48,fwidth(k)));
      cover*=.65+.35*streak;
    #else
      float streak=.72;
    #endif
    cover*=1.-smoothstep(.76,1.,t);
    #ifndef COVERAGE
      if(cover<fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))))discard;
      cover=1.;
    #endif
    vec3 T=normalize(hair),N=normalize(axis),V=normalize(cameraPosition-world);
    vec3 dye=mix(color0,color1,h*h)*(.59+.56*streak);
    float f=clamp(.19+.81*t,0.,1.);
    float nl=clamp(dot(N,mainDir)*.78+.3,0.,1.);
    float nr=clamp(dot(N,edgeDir)*.7+.34,0.,1.);
    vec3 H=normalize(V+mainDir);
    float spec=.066*pow(lobe(T,H,.085),26.)+.026*pow(lobe(T,H,-.16),6.);
    float rim=pow(lobe(T,normalize(V+edgeDir),-.11),13.);
    float D=sqrt(max(.0,1.-pow(abs(dot(T,mainDir)),2.)));
    vec3 c=dye*(mix(groundLux,skyLux,.52+.48*N.y)+mainLux*nl*D+edgeLux*nr*(.64+.96*rim*gloss));
    c+=(mainLux*spec*nl+edgeLux*nr*rim*.081)*(.44+.54*streak)*gloss;
    gl_FragColor=vec4(c*(.21+.79*f),cover);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
// Quadratic guide curves with optional curls. Position values are object units.
// Widen subpixel ribbons in screen space while preserving mean projected area.
export class Fibres extends Mesh{
  constructor(light,{count,segments=8,clumps=true,msaa=true,gloss=1,minPixels=1.05,dark=[.019,.008,.004],lightest=[.13,.052,.025]}={}){
    if(!(Number.isInteger(count)&&count>0&&Number.isInteger(segments)&&segments>=2&&segments<=2048))throw RangeError('Bad curve budget');
    if(!Number.isFinite(minPixels)||minPixels<=0)throw RangeError('Expected positive fibre footprint');
    if(!Number.isFinite(gloss)||gloss<0)throw RangeError('Expected nonnegative fibre gloss');
    const g=new InstancedBufferGeometry(),a=[],i=[];
    for(let k=0;k<=segments;k++){
      a.push(k/segments,-1,0,k/segments,1,0);
      if(k){const n=k*2;i.push(n-2,n-1,n,n-1,n+1,n)}
    }
    g.setAttribute('position',new BufferAttribute(new Float32Array(a),3));g.setIndex(i);
    for(const name of ['root','guide','bow'])g.setAttribute(name,new InstancedBufferAttribute(new Float32Array(count*3),3));
    g.setAttribute('outward',new InstancedBufferAttribute(new Int8Array(count*3),3,true));
    g.setAttribute('spec',new InstancedBufferAttribute(new Float32Array(count*4),4));
    g.instanceCount=count;
    super(g,new ShaderMaterial({name:'Salt fibre ribbons',side:DoubleSide,alphaToCoverage:msaa,defines:{...(msaa?{COVERAGE:1}:{}),...(clumps?{CLUMP:1}:{})},
      uniforms:{...light.uniforms,px:{value:.002},wind:{value:new Vector3()},gloss:{value:gloss},color0:{value:new Color(...dark)},color1:{value:new Color(...lightest)}},
      vertexShader:vertex,fragmentShader:fragment}));
    this.capacity=count;this.bounds=new Box3();this.reach=0;
    this.onBeforeRender=(renderer)=>{
      const h=renderer.getRenderTarget()?.height||renderer.domElement.height;
      this.material.uniforms.px.value=2*minPixels/Math.max(1,h)
    }
  }
  set(i,root,guide,bow,normal,width,curl=0,turn=0,tone=.5){
    if(!Number.isInteger(i)||i<0||i>=this.capacity)throw RangeError('Curve outside buffer');
    const a=this.geometry.attributes;
    a.root.setXYZ(i,root.x,root.y,root.z);
    a.guide.setXYZ(i,guide.x,guide.y,guide.z);
    a.bow.setXYZ(i,bow.x,bow.y,bow.z);
    a.outward.setXYZ(i,normal.x,normal.y,normal.z);
    a.spec.setXYZW(i,width,curl,turn,tone);
    this.bounds.expandByPoint(root);
    this.reach=Math.max(this.reach,guide.length()+bow.length()+Math.abs(curl)+width);
    return this
  }
  commit({padding=.01}={}){
    const g=this.geometry;
    for(const a of Object.values(g.attributes))if(a.isInstancedBufferAttribute)a.needsUpdate=true;
    this.bounds.getBoundingSphere(g.boundingSphere??=new Sphere());
    g.boundingSphere.radius+=this.reach+padding;return this
  }
  dispose(){this.geometry.dispose();this.material.dispose()}
}
