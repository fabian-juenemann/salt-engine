import {Vector4} from 'three';

// A broad, short-lived distant emitter shared by any Lighting.surface.
// A single uniform branch keeps the dormant path free of BRDF evaluations.
// It can be layered over an existing set of finite point or spot lights.
const header='\nuniform vec4 saltStormKey;\n';
const apply=`
if(saltStormKey.w>0.0001){
  vec3 keyL=saltStormKey.xyz;
  vec3 keyH=V+keyL;
  keyH*=inversesqrt(max(1.e-6,dot(keyH,keyH)));
  vec3 flashBRDF=directBRDF(base,f0,metal,max(.135,rough),nv,
    max(0.,dot(N,keyL)),sat(dot(N,keyH)),sat(dot(keyL,keyH)));
  color+=(flashBRDF+.053*base*ao)*vec3(.69,.832,1.12)*saltStormKey.w;
}
`;
export class StormLight {
  constructor({lamp=null,power=5.8,elevation=.42}={}){
    if(!Number.isFinite(power)||power<0||!Number.isFinite(elevation)||elevation<0||elevation>Math.PI*.5)
      throw RangeError('Bad storm light settings');
    this.power=power;this.sine=Math.sin(elevation);this.cosine=Math.cos(elevation);
    this.key=new Vector4(0,1,0,0);
    this.uniforms={...lamp?.uniforms,saltStormKey:{value:this.key}};
    this.header=(lamp?.header??'')+header;
    this.apply=(lamp?.apply??'')+apply
  }
  update({flash,strikeX,strikeZ}){
    if(!(flash>0)||!Number.isFinite(flash)){this.key.w=0;return this}
    const len=Math.hypot(strikeX,strikeZ);
    const strength=this.power*Math.min(1,flash);
    if(!(len>.001)||!Number.isFinite(len))this.key.set(0,1,0,strength);
    else this.key.set(this.cosine*strikeX/len,this.sine,this.cosine*strikeZ/len,strength);
    return this
  }
}
