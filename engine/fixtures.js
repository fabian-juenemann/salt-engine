import {Color,Vector2,Vector3,Vector4,DataTexture,RedFormat,UnsignedByteType,LinearFilter} from 'three';
import {clamp} from './math.js';
const u=value=>({value});
const v=p=>p?.isVector3?p.clone():new Vector3(...p);
const panel=`
uniform vec3 lampOrigin,lampDir,lampRight,lampUp,lampRGB;
uniform vec2 lampHalf;
uniform float lampPower;
#if SALT_OCCLUDERS > 0
uniform vec4 lampStops[SALT_OCCLUDERS];
#endif
vec3 panelResponse(vec3 p,vec3 n,vec3 R,vec3 F,vec3 base,float rough,float metal){
  vec3 ray=lampOrigin-p;
  float d2=max(dot(ray,ray),1.e-5);
  float inverseD=inversesqrt(d2);
  vec3 L=ray*inverseD;
  float face=max(0.,-dot(lampDir,L));
  float area=4.*lampHalf.x*lampHalf.y;
  float projected=area*face;
  float weight=projected/(3.141593*d2+projected);
  float nl=max(0.,dot(n,L));
  vec3 diffuse=base*(1.-F)*(1.-metal)*nl*weight;
  // Reflection of a rectangular source, broadened by the roughness cone.
  float incident=-dot(lampDir,R);
  float t=face/(inverseD*max(.0001,incident));
  vec3 h=R*t-ray;
  vec2 hit=vec2(dot(h,lampRight),dot(h,lampUp));
  vec2 outside=abs(hit)-lampHalf;
  float sigma=max(.002,rough*rough*.86*t);
  vec2 edge=smoothstep(vec2(-sigma),vec2(sigma),outside);
  float solid=projected/(projected+3.141593*sigma*sigma+.00001);
  float lobe=(1.-edge.x)*(1.-edge.y)*solid*step(.0001,incident);
  float visibility=1.;
  #if SALT_OCCLUDERS > 0
  for(int i=0;i<SALT_OCCLUDERS;i++){
    vec3 q=lampStops[i].xyz-p;
    float along=dot(q,L)*inverseD;
    if(along>.0001&&along<1.){
      float d=length(q-along*ray);
      float spread=max(.001,along*.85*sqrt(max(.001,projected)));
      float radius=lampStops[i].w;
      float shade=(1.-smoothstep(-spread,spread,d-radius))*min(1.,radius*radius/(spread*spread));
      visibility*=1.-shade;
    }
  }
  #endif
  return (diffuse+F*lobe)*lampRGB*(lampPower*visibility);
}
`;
// Rectangle approximation. Optional individual spherical blockers account for
// penumbrae, at one analytic distance test each. No additional light texture.
export class PanelLight{
  constructor({position=[0,3,2],target=[0,0,0],up=[0,1,0],color=0xffedd7,power=5,width=2,height=.55,blockers=[]}={}){
    if(!(width>0&&height>0&&Number.isInteger(blockers.length)&&blockers.length<=16))throw RangeError('Panel dimensions or occluder count');
    this.position=v(position);this.direction=new Vector3();this.right=new Vector3();this.up=new Vector3();
    this.reference=v(up).normalize();this.target=v(target);
    this.color=new Color(color);this.half=new Vector2(width*.5,height*.5);
    this.blockers=blockers.map(b=>b.isVector4?b:new Vector4(...b));
    this.uniforms={lampOrigin:u(this.position),lampDir:u(this.direction),lampRight:u(this.right),lampUp:u(this.up),
      lampHalf:u(this.half),lampRGB:u(this.color),lampPower:u(power),lampStops:u(this.blockers)};
    this.header='#define SALT_OCCLUDERS '+blockers.length+'\n'+panel;
    this.apply='\n if(lampPower>0.)color+=panelResponse(P,N,R,edgeF,base,rough,metal);\n';
    this.aim()
  }
  get power(){return this.uniforms.lampPower.value}
  set power(x){this.uniforms.lampPower.value=Math.max(0,x)}
  aim(target=this.target){
    if(target!==this.target)this.target.copy(target);
    this.direction.subVectors(this.target,this.position);
    if(this.direction.lengthSq()<1e-12)this.direction.set(0,-1,0);
    this.direction.normalize();
    this.right.crossVectors(this.direction,this.reference);
    if(this.right.lengthSq()<1e-8)this.right.set(1,0,0).addScaledVector(this.direction,-this.direction.x);
    if(this.right.lengthSq()<1e-8)this.right.set(0,0,1);
    this.right.normalize();this.up.crossVectors(this.right,this.direction);return this
  }
}

// Occlusion of a horizontal receiving plane by spheres, baked once to R8.
// The projected solid angle for a sphere above the horizon is pi*r^2*y/d^3.
export function contactField(spheres,{size=256,min=[-6,-4.5],max=[5,4.5],height=0,strength=.86}={}){
  const [x0,z0]=min,w=max[0]-x0,h=max[1]-z0;
  if(!Number.isInteger(size)||size<4||size>4096||!(w>0&&h>0))throw RangeError('Bad contact field');
  const bytes=new Uint8Array(size*size);
  for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++){
    const X=x0+(x+.5)*w/size,Z=z0+(y+.5)*h/size;let ao=1;
    for(const s of spheres){
      const dy=Math.max(s[1]-height,.001),d2=(s[0]-X)**2+dy*dy+(s[2]-Z)**2;
      ao*=1-clamp(strength*s[3]*s[3]*dy/(d2*Math.sqrt(d2)))
    }
    const a=clamp(Math.min(x,y,size-1-y,size-1-x)*.12);
    bytes[k++]=Math.round(255*(1-(1-ao)*a))
  }
  const texture=new DataTexture(bytes,size,size,RedFormat,UnsignedByteType);
  texture.minFilter=texture.magFilter=LinearFilter;texture.needsUpdate=true;
  const options={uniforms:{contactSheet:u(texture),contactUV:u(new Vector4(x0,z0,1/w,1/h))},
    fragmentHeader:'uniform sampler2D contactSheet; uniform vec4 contactUV;\n',
    paint:`
      float ca=texture2D(contactSheet,(P.xz-contactUV.xy)*contactUV.zw).r;
      ao*=ca; base*=mix(.67,1.,ca);
    `};
  return {texture,options,dispose(){texture.dispose()}}
}
