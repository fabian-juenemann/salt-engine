import {AdditiveBlending,InstancedBufferAttribute,Mesh,ShaderMaterial,Vector3,Vector4} from 'three';
import {random} from './math.js';
import {particleBatch} from './particles.js';

// Reuse the depth-clipped ray and the flame's periodic density tile. Only the
// portion inside the damp floor layer gets extra samples.
const floorLayer=`
  if(saltBankTint.w>0.&&fogSettings.x>0.&&airDiffuse>0.&&sourceFX.x+sourceFX.y+burst>0.){
    vec3 localEye=eyePos-saltBankCenter.xyz;
    float halfWidth=saltBankHeat.w,unit=saltBankCenter.w;
    vec2 ends=hitBox(localEye,rd,vec3(-halfWidth,.014,-halfWidth)*unit,vec3(halfWidth,.94,halfWidth)*unit);
    float low=max(.8*unit,ends.x),high=min(ds,ends.y);
    if(high>low){
      float stride=(high-low)/float(FLOOR_STEPS);
      float bank=0.,hotBank=0.;
      float pressure=burst*(1.-smoothstep(.2,2.38,phase));
      float rip=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
      float s=low+stride*(.412+.176*rip);
      for(int i=0;i<FLOOR_STEPS;i++){
        vec3 p=(localEye+rd*s)/unit;
        float radius=length(p.xz);
        float speed=radius-.84-phase*2.35;
        float frontWave=pressure/(1.+8.*speed*speed);
        float height=p.y*(1.18-.59*frontWave);
        vec3 cloudPos=vec3(p.x*.174,height*.85,p.z*.153);
        cloudPos-=vec3(.039,.016,-.024)*localTime;
        cloudPos.xz-=.056*frontWave*p.xz;
        vec4 field=textureLod(windTile,cloudPos,0.);
        float density=smoothstep(.33,.68,field.x+.38*field.y-height*.64);
        density*=smoothstep(1.09,2.36,radius)*smoothstep(.01,.132,p.y)*(1.-smoothstep(.39,.91,p.y));
        density*=attenuation(s,plume)*(.49+field.a)*(1.+frontWave);
        bank+=density;
        hotBank+=density/(1.+(radius-1.11)*(radius-1.11));
        s+=stride;
      }
      float thickness=1.-exp(-bank*stride*saltBankTint.w/unit);
      vec3 vapor=saltBankTint.rgb;
      vapor+=saltBankHeat.rgb*(sourceFX.x+.73*burst)*hotBank/max(.001,bank);
      total=mix(total,vapor,thickness);
      trans*=1.-thickness;
    }
  }
`;

const triple=v=>v?.length===3&&v.every(Number.isFinite);
const tint=v=>triple(v)&&v.every(x=>x>=0);
export function floorMist(air,{steps=6,center=[air.position.x,0,air.position.z],radius=9,scale=1,
  density=.147,color=[.065,.131,.171],heat=[.61,.116,.016]}={}){
  if(!(Number.isInteger(steps)&&steps>=1&&steps<=24&&radius>0&&scale>0&&density>=0&&
    Number.isFinite(radius+scale+density)&&triple(center)&&tint(color)&&tint(heat)))throw RangeError('Bad floor mist');
  const compose='vec3 total=mist(rd,ds,plume,trans,front)+incoming*front;';
  if(!air.shader.includes(compose)||air.defines.FLOOR_STEPS)throw Error('Expected unmodified Atmosphere composition');
  air.defines.FLOOR_STEPS=steps;
  air.uniforms.saltBankCenter={value:new Vector4(...center,scale)};
  air.uniforms.saltBankTint={value:new Vector4(...color,density)};
  air.uniforms.saltBankHeat={value:new Vector4(...heat,radius)};
  air.shader='uniform vec4 saltBankCenter,saltBankTint,saltBankHeat;\n'+air.shader.replace(compose,compose+floorLayer);
  return air
}

const fragment=`
  varying vec2 mark;
  varying vec4 shine;
  void main(){
    float d=dot(mark,mark);
    gl_FragColor=vec4(shine.rgb,shine.a*(1.-smoothstep(0.,1.,d)));
  }
`;

// Optional fourth component selects a source branch, such as a cloth panel.
// Take a snapshot before animation. Vertex motion can share the source pose.
function anchors(count,{geometry,attribute,seed=37}){
  const pos=geometry?.attributes?.position,tag=attribute?geometry?.attributes?.[attribute]:null;
  if(!pos?.count||pos.itemSize<3||attribute&&tag?.count!==pos.count)throw TypeError('Expected matching streak anchors');
  const rng=random(seed),data=new Float32Array(count*4);
  for(let i=0;i<count;i++){
    const j=i*4,k=Math.floor(rng()*pos.count);
    data[j]=pos.getX(k);data[j+1]=pos.getY(k);data[j+2]=pos.getZ(k);data[j+3]=tag?tag.getX(k):0
  }
  return new InstancedBufferAttribute(data,4)
}

export class StreakBatch{
  constructor({count,seed=197,name='Streaks',uniforms={},header='',motion,source,
    near=.08,minPixels=1.6,perspective=true,compensate=true}){
    if(!(Number.isInteger(count)&&count>0&&count<=1000000&&near>0&&minPixels>=0&&
      Number.isFinite(near+minPixels)))throw RangeError('Bad streak settings');
    if(typeof motion!=='string'||!motion.trim()||typeof header!=='string')throw TypeError('Expected streak motion GLSL');
    const perch=source&&anchors(count,source);
    const geometry=particleBatch(count,seed);
    if(perch)geometry.setAttribute('perch',perch);
    const vertexShader=`
      attribute vec4 seedA,seedB;
      ${perch?'attribute vec4 perch;':''}
      uniform float seconds,pixels;
      varying vec2 mark;
      varying vec4 shine;
      ${header}
      bool streakMotion(out vec3 p,out vec3 velocity,out float width,out float shutter,out vec4 glow){
        ${motion}
        return true;
      }
      void main(){
        gl_Position=vec4(2.,2.,2.,1.);
        vec3 p,velocity;
        float width,shutter;
        vec4 glow;
        if(!streakMotion(p,velocity,width,shutter,glow))return;
        vec4 q=modelViewMatrix*vec4(p,1.);
        if(q.z>=-float(${near})||width<=0.)return;
        vec3 speed=mat3(modelViewMatrix)*velocity;
        vec2 streak=speed.xy${perspective?'-speed.z*q.xy/q.z':''};
        float len=length(streak);
        vec2 dir=len>.001?streak/len:vec2(0.,1.);
        float radius=max(width,(-float(${2*minPixels})*q.z)/(pixels*projectionMatrix[1][1]));
        q.xy+=position.x*radius*vec2(dir.y,-dir.x)+position.y*(radius+shutter*len)*dir;
        mark=position.xy*2.;
        shine=glow;
        ${compensate?'shine.a*=width/radius;':''}
        gl_Position=projectionMatrix*q;
      }
    `;
    const material=new ShaderMaterial({name,vertexShader,fragmentShader:fragment,
      uniforms:{...uniforms,seconds:{value:0},pixels:{value:1}},
      transparent:true,blending:AdditiveBlending,depthWrite:false});
    this.mesh=new Mesh(geometry,material);this.mesh.frustumCulled=false
  }
  seek(time,height){
    if(!Number.isFinite(time)||!(Number.isFinite(height)&&height>0))throw RangeError('Bad streak time or height');
    const u=this.mesh.material.uniforms;
    u.seconds.value=time;u.pixels.value=height;return this
  }
  dispose(){
    this.mesh.removeFromParent();this.mesh.material.dispose();this.mesh.geometry.dispose()
  }
}

export function vortexStreaks({count=700,seed=3654,name='Vortex',energy={value:0},scale=[1,1,1],
  start=[5.3,1.71,.19],end=[2.46,.21,.012]}={}){
  if(!triple(scale)||!scale.every(x=>x>0)||!tint(start)||!tint(end)||!Number.isFinite(energy?.value))
    throw RangeError('Bad vortex settings');
  return new StreakBatch({name,count,seed,near:.12,
    uniforms:{energy,vortexScale:{value:new Vector3(...scale)},warm:{value:new Vector3(...start)},cool:{value:new Vector3(...end)}},
    header:`
      uniform float energy;
      uniform vec3 vortexScale,warm,cool;
      vec3 arc(float u,float time){
    float angle=6.283185*(.47*step(.5,seedA.y)+.08*(seedA.z-.5));
    angle+=time*.89+u*(4.9+1.23*seedB.w);
    float radius=.51+.59*sin(u*3.67)+.37*(seedB.y-.5)+.07*sin(8.*u+seedA.x*4.);
    radius+=.76*energy+.44*(seedB.x-.5)*u;
    return vec3(radius*cos(angle)+.23*u*u,.51+u*(2.17+1.37*seedA.w),radius*sin(angle))*vortexScale;
  }
    `,
    motion:`
      float life=1.47+.96*seedB.z;
      float u=fract(seconds/life+seedA.x);
      p=arc(u,seconds);
      velocity=(p-arc(u-.013/life,seconds-.013))/.013;
      width=.004+.019*seedB.x*seedB.x;
      shutter=.004+.014*seedB.z*seedB.z;
      float flicker=.6+.34*sin(seconds*5.2+seedB.w*31.);
      float fade=smoothstep(.01,.19,u)*(1.-smoothstep(.35,1.,u));
      glow=vec4(mix(warm,cool,u),fade*flicker*(.23+.39*energy));
    `})
}
