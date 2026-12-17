import {ShaderMaterial} from 'three';
import {WakePool} from '../engine/wake-pool.js';
import {clamp,random} from '../engine/math.js';

// Fixed working set. Dormant on the whole cruise. Touchdown, hillside
// strikes and water displacement share a single animated point batch.
export function createFlightWake(stage,weather,lean){
  const count=lean?80:150,rand=random(3291);
  const spray=new ShaderMaterial({
    name:'Flight spray, dust and touchdown',
    transparent:true,depthWrite:false,
    uniforms:{fScreen:{value:300},fWeather:weather.uniforms.fWeather,fSky:weather.uniforms.fSky,fEnergy:weather.uniforms.fEnergy},
    vertexShader:`
      attribute vec4 plume;
      uniform float fScreen;
      varying vec4 vState;
      void main(){
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
        gl_PointSize=clamp(fScreen*plume.x/max(.1,gl_Position.w),1.,156.);
        vState=plume;
      }`,
    fragmentShader:`
      varying vec4 vState;
      uniform sampler2D fWeather;
      uniform vec3 fSky,fEnergy;
      void main(){
        vec2 uv=gl_PointCoord-.5;
        float noise=texture2D(fWeather,uv*.21+vState.w).g;
        float a=vState.y*(1.-smoothstep(.16,.51,length(uv)+.18*(noise-.5)));
        float kind=vState.z;
        vec3 c=kind<.5?vec3(.38,.4,.42):kind<1.5?vec3(.51,.68,.78):kind<2.5?vec3(.19,.128,.082):kind<3.5?vec3(.038,.044,.052):vec3(3.2,.6,.05);
        c*=.47+noise+.32*fSky+.052*fEnergy;
        gl_FragColor=vec4(c,a);
      }`
  });
  const wake=new WakePool({parent:stage.scene,capacity:count,material:spray,ownMaterial:true});
  wake.object.name='Contact wake';wake.object.renderOrder=105;
  const pool=Array.from({length:count},()=>({age:0,life:0}));
  let head=0,last=-1,tail=.0,hot=.0,used=0,dirty=false;
  function emit(x,y,z,vx,vy,vz,radius,life,kind){
    const p=pool[head];head=(head+1)%count;
    p.x=x;p.y=y;p.z=z;p.vx=vx;p.vy=vy;p.vz=vz;
    p.radius=radius;p.age=0;p.life=life;p.kind=kind;p.seed=rand();dirty=true;
    if(used<count)used++
  }
  return {
    contact(e){
      if(last>=0&&e.time-last<.085)return;
      last=e.time;
      const heavy=e.type!=='landing',sea=e.sea;
      const n=sea?count:heavy?Math.ceil(count*.61):Math.min(16,Math.ceil(e.speed*6));
      const speed=clamp(e.speed,1,13),kind=sea?1:heavy?2:0;
      for(let i=0;i<n;i++){
        const angle=rand()*6.283,v=(.8+rand()*1.9)*(1+.26*speed);
        const large=rand()<.28;
        emit(e.x,e.y+.08,e.z,
          Math.cos(angle)*v,(sea?2.16:.66)*v,Math.sin(angle)*v,
          (.5+rand())*(large?1.52:sea?.23:.74),.38+rand()*(heavy?1.46:.54),!sea&&heavy&&i%8===0?4:kind)
      }
    },
    update(dt,p,damage,sea){
      if(damage>.28&&dt>0){
        hot+=dt;
        const burning=p.time-last<11;
        for(;hot>.052;hot-=.052){
          if(!burning)continue;
          emit(p.x,p.y+.37,p.z,p.windX*.75,sea?1.5+rand()*1.2:1.75+2*rand(),p.windZ*.73,.6+rand()*1.48,1.9+rand()*1.6,sea?1:3)
        }
      }
      if(p.grounded&&p.speed>6&&(p.brake>.6||p.wheels[1].material!=='asphalt')){
        tail+=dt;
        if(tail>.046){
          tail=0;
          for(let i=1;i<=2;i++){
            const w=p.wheels[i];
            if(w.grounded)emit(w.x,w.height+.08,w.z,rand()-.5,.62+rand(),rand()-.5,.54,.69,sea?1:w.material==='asphalt'?0:2)
          }
        }
      }
      if(!dirty&&!wake.count)return;
      spray.uniforms.fScreen.value=stage.dimensions.y*.5*stage.camera.projectionMatrix.elements[5];
      if(!dirty&&dt===0)return;
      // Pack the active position and plume prefix once, in simulation order.
      dirty=false;
      const d=wake.data;
      let n=0;
      for(let i=0;i<used;i++){
        const q=pool[i];
        q.age+=dt;
        if(q.age>=q.life)continue;
        q.x+=q.vx*dt;q.y+=q.vy*dt;q.z+=q.vz*dt;
        if(q.kind===1||q.kind===4)q.vy-=dt*9.81;
        if(q.y<0)continue;
        const f=q.age/q.life,spark=q.kind===4;
        const size=spark?.108:q.radius*(.22+f*(q.kind===1?1.1:2.9));
        const alpha=spark?1-f:(q.kind===1?.7:.37)*(1-f*f);
        const k=7*n++;
        d[k]=q.x;d[k+1]=q.y;d[k+2]=q.z;
        d[k+3]=size;d[k+4]=alpha;d[k+5]=q.kind;d[k+6]=q.seed
      }
      wake.flush(0,n)
    },
    clear(){
      head=tail=hot=used=0;dirty=false;last=-1;wake.clear()
    },
    dispose(){wake.dispose()}
  }
}
