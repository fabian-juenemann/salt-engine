import {
  CylinderGeometry,DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,
  Mesh,SphereGeometry,Vector3,Vector4
} from 'three';
import {clamp,random} from './math.js';

function repeated(source,count){
  const g=new InstancedBufferGeometry();
  g.setIndex(source.index);
  for(const name of ['position','normal','uv'])g.setAttribute(name,source.attributes[name]);
  g.instanceCount=count;
  return g
}
function grid(segments){
  if(segments?.length!==2||!segments.every(n=>Number.isSafeInteger(n)&&n>=3&&n<=256))
    throw RangeError('Expected two segment counts from 3 to 256.')
}

// Scalar count supplies four seeds. Grouped counts reserve W for the
// branch number, e.g. falling, impact, rivulet and release in one draw.
export function dropGeometry(count,{seed=197,segments=[10,7],attribute='drop'}={}){
  const grouped=Array.isArray(count),groups=grouped?count:[count];
  const n=groups.reduce((sum,k)=>sum+k,0);
  if(!groups.every(k=>Number.isSafeInteger(k)&&k>=0)||n<1||n>1000000||!Number.isSafeInteger(seed))
    throw RangeError('Expected a positive drop budget up to one million and integer seed.');
  if(typeof attribute!=='string'||!/^[A-Za-z][A-Za-z0-9_]*$/.test(attribute)||
    ['position','normal','uv','constructor'].includes(attribute)||attribute.startsWith('gl_'))
    throw TypeError('Expected a free shader attribute name.');
  grid(segments);
  const a=new Float32Array(4*n),rand=random(seed);
  let k=0;
  for(let i=0;i<groups.length;i++)for(let j=0;j<groups[i];j++){
    a[k++]=rand();a[k++]=rand();a[k++]=rand();a[k++]=grouped?i:rand()
  }
  const g=repeated(new SphereGeometry(1,...segments),n);
  g.setAttribute(attribute,new InstancedBufferAttribute(a,4));
  return g
}

// One parametric vertical thread per outlet. gl_InstanceID selects a gap,
// eliminating per-link matrices and per-frame vertex or instance uploads.
export class RainChain{
  constructor(light,{origin=[0,3,0],links=1,spacing=.211,gap=.127,radius=.036,
    segments=[16,16],response=12.7,renderOrder=9089,shade}={}){
    grid(segments);
    if(!(origin?.length===3&&origin.every(Number.isFinite)&&Number.isSafeInteger(links)&&links>=1&&links<=4096&&
      [spacing,gap,radius,response].every(v=>v>0&&Number.isFinite(v))))throw RangeError('Invalid rain chain profile.');
    this.flow=new Vector4(0,0,0,0);this.response=response;
    const material=light.surface({name:'Rain chain overflow',roughness:.083,shadow:false,reflection:1.75,wet:false,
      color:0x50736b,opacity:.81,side:DoubleSide,
      uniforms:{flowIn:{value:this.flow},chainStart:{value:new Vector4(...origin,links-1)},
        chainProfile:{value:new Vector3(spacing,gap,radius)}},
      vertexHeader:'uniform vec4 flowIn,chainStart; uniform vec3 chainProfile;',
      deform:`float h=.5-pos.y;
        float u0=uv.x*6.2831853;
        float f=float(gl_InstanceID);
        float y=chainStart.y-f*chainProfile.x;
        float d=f==chainStart.w?max(0.,y-flowIn.z):chainProfile.y;
        float q=max(0.,flowIn.x);
        float phase=h*4.3-saltTime*27.+f*.87;
        float body=chainProfile.z*q*inversesqrt(sqrt(1.+19.62*h*d));
        float wobble=sin(u0*3.+phase)*.137+cos(phase*1.67-u0*4.)*.096;
        vec2 path=vec2(sin(phase*.42),cos(phase*.357+f))*.005*h;
        pos.xz=chainStart.xz+path+pos.xz*body*(1.+wobble);
        pos.y=y-h*d;
        nor=normalize(vec3(nor.x+wobble,sin(phase)*.39,nor.z+cos(phase-u0)*.24));`,
      shade});
    this.mesh=new Mesh(repeated(new CylinderGeometry(1,1,1,...segments,true),links),material);
    this.mesh.visible=false;this.mesh.frustumCulled=false;this.mesh.renderOrder=renderOrder
  }
  update(dt,rate,landing,spray=0){
    if(!(dt>=0&&Number.isFinite(dt+rate+landing+spray)))throw RangeError('Expected finite runoff and nonnegative seconds.');
    const k=1-Math.exp(-dt*this.response),f=this.flow;
    f.x+=(clamp(rate)-f.x)*k;f.y+=(clamp(spray)-f.y)*k;f.z=landing;
    this.mesh.visible=f.x>.014;
    return this
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose()
  }
}
