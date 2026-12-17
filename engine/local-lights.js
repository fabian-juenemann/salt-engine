import {Color,Vector4} from 'three';
const one=`
#define SALT_LOCAL_LIGHTS %%COUNT%%
uniform vec4 saltEmitterPos[SALT_LOCAL_LIGHTS];
uniform vec4 saltEmitterColor[SALT_LOCAL_LIGHTS];
%%CONE_UNIFORM%%
vec3 localLights(vec3 p,vec3 n,vec3 v,vec3 c,vec3 f,float metal,float r,float nv){
  vec3 radiance=vec3(0.);
  for(int i=0;i<SALT_LOCAL_LIGHTS;i++){
    vec4 pos=saltEmitterPos[i],em=saltEmitterColor[i];
    vec3 delta=pos.xyz-p;
    float d2=max(dot(delta,delta),.00001);
    float gate=max(0.,1.-d2*pos.w);
    if(gate>0.&&dot(em.rgb,vec3(1.))>0.){
      float invD=inversesqrt(d2);
      vec3 l=delta*invD;
      float nl=max(0.,dot(n,l));
      vec3 h=normalize(v+l);
      float rough=min(1.,r+em.w*invD*.43);
      vec3 value=directBRDF(c,f,metal,rough,nv,nl,sat(dot(n,h)),sat(dot(l,h)));
      radiance+=em.rgb*value*(gate*gate/(d2+em.w*em.w))%%CONE%%;
    }
  }
  return radiance;
}
`;
function slot(list,i){
  if(!Number.isInteger(i)||!list?.[i])throw RangeError('Bad light slot or missing spot support');
  return list[i]
}
function xyz(pos,a){
  const x=a.x??a[0],y=a.y??a[1],z=a.z??a[2];
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw RangeError('Expected finite coordinates');
  pos.set(x,y,z,1)
}
// Finite-radius emitters sharing a fixed number of uniform slots. No shadow
// maps, suitable for animated practical lights, embers and glowing props.
export class LocalLights{
  constructor(count=1,{spot=false}={}){
    if(!(Number.isInteger(count)&&count>=1&&count<=16))throw RangeError('Bad local light count');
    this.positions=Array.from({length:count},()=>new Vector4(0,0,0,1));
    this.colors=Array.from({length:count},()=>new Vector4(0,0,0,.25));this.temp=new Color();
    this.uniforms={saltEmitterPos:{value:this.positions},saltEmitterColor:{value:this.colors}};
    if(spot){
      this.cones=Array.from({length:count},()=>new Vector4(0,0,0,1));
      this.uniforms.saltEmitterCone={value:this.cones};
      this.axis=new Vector4()
    }
    this.header=one.replace('%%COUNT%%',String(count))
      .replace('%%CONE_UNIFORM%%',spot?'uniform vec4 saltEmitterCone[SALT_LOCAL_LIGHTS];':'')
      .replace('%%CONE%%',spot?'*smoothstep(0.,1.,dot(saltEmitterCone[i],vec4(-l,1.)))':'');
    this.apply='\n color+=localLights(P,N,V,base,f0,metal,rough,nv);\n'
  }
  set(i,position,color,power=1,range=8,radius=.25){
    if(!(range>0&&radius>=0&&power>=0&&Number.isFinite(range+radius+power)))throw RangeError('Bad local light');
    const p=slot(this.positions,i),a=this.temp.set(color).multiplyScalar(power);
    xyz(p,position);p.w=1/(range*range);
    this.colors[i].set(a.r,a.g,a.b,radius);return this
  }
  // Axis points away from the source. Store the affine map from cosine
  // to [0,1] so surfaces and fog can evaluate exactly the same penumbra.
  cone(i,direction,outer,inner=.74*outer){
    const c=slot(this.cones,i),a=this.axis;
    xyz(a,direction);
    const len=Math.hypot(a.x,a.y,a.z),threshold=Math.cos(outer),width=Math.cos(inner)-threshold;
    if(!(len>0&&outer<=Math.PI*.5&&inner>=0&&inner<outer&&width>1e-7))throw RangeError('Bad cone direction or angles');
    c.set(a.x/len,a.y/len,a.z/len,-threshold).multiplyScalar(1/width);return this
  }
  point(i){slot(this.cones,i).set(0,0,0,1);return this}
  off(i){slot(this.colors,i).set(0,0,0,.25);return this}
}
