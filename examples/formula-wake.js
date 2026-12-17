import * as T from 'three';
import {WakePool} from '../engine/wake-pool.js';
import {clamp,smooth} from '../engine/math.js';

const size=112,limit=224;
const output=`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

// Both buffers have fixed capacity. A wheel only emits during actual slip,
// when lifting water, or when displacing loose material. No new render pass.
export class TyreWake {
  constructor(scene){
    this.clock={value:0};this.scale={value:1};
    const m=new T.ShaderMaterial({
      depthWrite:false,transparent:true,
      uniforms:{time:this.clock,scale:this.scale},
      vertexShader:`
        uniform float time,scale;
        attribute vec4 plume;
        varying vec4 tint;
        void main(){
          float age=(time-plume.x)*1.32;
          if(age>=1.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;return;}
          vec3 q=position+vec3(plume.z*age,age*(.71+.5*plume.y),plume.w*age);
          vec4 view=viewMatrix*vec4(q,1.);
          gl_Position=projectionMatrix*view;
          float d=max(.4,-view.z);
          float fade=(1.-smoothstep(.15,1.,age))*smoothstep(1.,3.,d);
          float radius=(.12+age*.64)*scale/d;
          gl_PointSize=clamp(radius,1.,128.);
          vec3 color=mix(vec3(.71,.81,.89),vec3(.69,.46,.25),step(1.,plume.y));
          tint=vec4(color,fade*.34*mod(plume.y,1.));
        }`,
      fragmentShader:`
        varying vec4 tint;
        void main(){
          vec2 offset=gl_PointCoord*2.-1.;
          float v=max(0.,1.-dot(offset,offset));
          gl_FragColor=tint*vec4(1.,1.,1.,v*v);
        `+output+`}`
    });
    this.spray=new WakePool({parent:scene,material:m,ownMaterial:true,capacity:size,life:.76});
    this.cloud=this.spray.object;this.cloud.name='Spruzzi';this.cloud.raycast=()=>{};
    const mat=new T.ShaderMaterial({
      depthWrite:false,transparent:true,side:T.DoubleSide,forceSinglePass:true,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,
      uniforms:{time:this.clock},
      vertexShader:`
        uniform float time;
        attribute vec3 trace;
        varying vec2 mark;
        void main(){
          if(time-trace.x>=15.){gl_Position=vec4(2.,2.,2.,1.);return;}
          gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
          mark=vec2(trace.z,trace.y*(1.-smoothstep(10.,15.,time-trace.x)));
        }`,
      fragmentShader:`
        varying vec2 mark;
        void main(){
          float edge=1.-smoothstep(.76,1.,abs(mark.x));
          gl_FragColor=vec4(.013,.014,.017,mark.y*edge*.49);
        `+output+`}`
    });
    this.marks=new WakePool({parent:scene,material:mat,ownMaterial:true,mode:'ribbon',capacity:limit,life:15});
    this.ribbon=this.marks.object;this.ribbon.name='Frenata';
    this.previous=Array.from({length:4},()=>({armed:false}));
    this.puffDue=-Infinity
  }
  get count(){return this.spray.count}
  get lines(){return this.marks.count}
  update(p,dt,time,cut,camera,height){
    this.clock.value=time;this.scale.value=height*.5*camera.projectionMatrix.elements[5];
    if(cut!==this.cut){
      this.cut=cut;this.puffDue=-Infinity;
      this.spray.clear();this.marks.clear();
      for(const row of this.previous)row.armed=false
    }
    const speed=Math.abs(p.speed),sample=time>=this.puffDue&&dt>0;
    let emitted=false;
    const active=dt>0&&speed>3;
    for(let i=0;i<4;i++){
      const last=this.previous[i],w=p.wheels[i];
      if(!active||!w.grounded){if(dt>0)last.armed=false;continue}
      const slip=smooth(.42,.93,w.skid);
      const spray=w.wetness*smooth(8,40,speed),dust=w.loose*smooth(3,19,speed);
      const strength=clamp(Math.max(spray,dust,slip),0,.985);
      if(sample&&strength>.18&&(i>1||slip>.41)){
        const n=this.spray.head;
        this.spray.point(w.x,w.height+.08,w.z,time,strength+(dust>.18?1:0),
          Math.sin(2.4*n)*.77,Math.cos(1.7*n)*.58);
        emitted=true
      }
      if(slip<.34||w.loose>.17){last.armed=false;continue}
      const x=w.x,y=w.height+.019,z=w.z;
      const d=(x-last.x)**2+(z-last.z)**2;
      if(last.armed&&d<.0625)continue;
      const cx=Math.cos(p.yaw+w.steer)*.145,cz=-Math.sin(p.yaw+w.steer)*.145;
      if(last.armed&&d<9){
        this.marks.segment(last.x,last.y,last.z,x,y,z,last.cx,0,last.cz,cx,0,cz,time,slip)
      }
      last.armed=true;last.x=x;last.y=y;last.z=z;last.cx=cx;last.cz=cz
    }
    if(emitted)this.puffDue=time+1/29;
    this.spray.flush(time);this.marks.flush(time)
  }
  dispose(){
    this.spray.dispose();this.marks.dispose()
  }
}
