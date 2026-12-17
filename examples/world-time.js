import * as T from 'three';
import {smooth} from '../engine/math.js';
import {blendChannel,KeyChannels} from '../engine/key-channels.js';
const rad=Math.PI/180,zero=[0,0,0],one=[1,1,1];
const animated=['at','rotate','scale','look','fov','intensity'];
export function timeline(s,objects,camera,controls,fx,audio,ui){
  const nodes=objects.nodes,lights=objects.lights,origin=new T.Vector3(),v=new T.Vector3();
  const values={},tracks=new KeyChannels(s.tracks),overrides=new Map(),future=[],done=new Set();
  const bodyEntries=Object.entries(s.objects),lightEntries=Object.entries(s.lights??{}),pointBuffer=[0,0,0];
  const e=s.environment??{};
  const dynamic=!!(e.stars||e.aurora||e.dust||tracks.looping||bodyEntries.some(([,o])=>o.spin||o.float||o.clip));
  const events=s.events??[],taps=events.filter(e=>e.on==='tap'),final=events.find(e=>e.on==='complete');
  const cameraData=s.camera??{},activeKeys=new Set();
  let time=0,free=false,movingUntil=tracks.duration;
  const point=key=>typeof key==='string'?nodes[key].getWorldPosition(origin).toArray(pointBuffer):key;
  for(const [id,d] of bodyEntries)values[id]={at:d.at??zero,rotate:d.rotate??zero,scale:d.scale??one};
  for(const [id,d] of lightEntries)values[id]={at:d.at??(d.follow?zero:[0,5,3]),intensity:d.intensity??1};
  values.camera={at:cameraData.at??[3,2,6],look:cameraData.look??[0,0,0],fov:cameraData.fov??45};
  const source=structuredClone(values);
  function sample(t){
    tracks.sample(t,values);
    for(const {target,k,start,end,from,to,out} of overrides.values())
      values[target][k]=blendChannel(from,point(to),smooth(start,end,t),out)
  }
  function apply(t,dt){
    for(const [id,d] of bodyEntries){
      const n=nodes[id],x=values[id],spin=d.spin??zero;
      n.position.fromArray(x.at);
      if(d.float)n.position.y+=d.float[0]*Math.sin(t*6.283185*d.float[1]+d.float[2]);
      n.rotation.set((x.rotate[0]+spin[0]*t)*rad,(x.rotate[1]+spin[1]*t)*rad,(x.rotate[2]+spin[2]*t)*rad);
      if(typeof x.scale==='number')n.scale.setScalar(x.scale);else n.scale.fromArray(x.scale)
    }
    objects.animate(t);
    for(const [id,d] of lightEntries){
      const n=lights[id],x=values[id];
      n.position.fromArray(x.at);
      if(d.follow)n.position.add(nodes[d.follow].getWorldPosition(origin));
      n.intensity=x.intensity;
      if(n.target)n.target.position.fromArray(point(d.target??zero))
    }
    const c=values.camera;
    if(!free){
      camera.position.fromArray(c.at);controls.target.fromArray(point(c.look));
      camera.lookAt(controls.target)
    }
    if(activeKeys.size){
      const axis=k=>activeKeys.has('Key'+k)?1:0;
      const speed=(cameraData.speed??3)*dt;
      camera.getWorldDirection(v).multiplyScalar(axis('W')-axis('S'));
      v.addScaledVector(origin.setFromMatrixColumn(camera.matrixWorld,0),axis('D')-axis('A'));
      v.y+=axis('E')-axis('Q');v.normalize().multiplyScalar(speed);
      camera.position.add(v);controls.target.add(v)
    }
    if(free)controls.update();
    const fov=2*Math.atan(Math.tan(c.fov*rad/2)*Math.max(1,1.05/camera.aspect))/rad;
    if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix()}
    camera.updateMatrixWorld()
  }
  function queue(ev){
    for(const a of ev.actions)future.push({t:time+(a.time??0),a});
    future.sort((x,y)=>x.t-y.t)
  }
  function execute(a,t){
    if(a.text)ui.message(a.text);
    else if(a.sound)audio.play(a,t);
    else if(a.burst)fx.burst(nodes[a.burst].getWorldPosition(origin),a.color,t);
    else{
      const target=a.target;
      if(target==='camera'&&free){
        values.camera.at=camera.position.toArray();values.camera.look=controls.target.toArray();free=false
      }
      for(const k of animated)if(k in a){
        const start=point(values[target][k]),from=Array.isArray(start)?start.slice():start;
        const end=t+(a.duration??1);
        movingUntil=Math.max(movingUntil,end);
        if(!dynamic&&target!=='camera')fx.invalidate?.();
        overrides.set(target+'/'+k,{target,k,start:t,end,from,to:a[k],out:[0,0,0]})
      }
    }
  }
  function update(t,dt){
    const previous=time;time=t;
    while(future.length&&future[0].t<=t){
      const next=future.shift();sample(next.t);execute(next.a,next.t)
    }
    if(!dynamic&&previous<movingUntil&&t>=movingUntil)fx.invalidate?.();
    sample(t);apply(t,dt);audio.tick(t)
  }
  function release(){free=true}
  controls.addEventListener('start',release);
  return {
    taps,activeKeys,release,update,
    get animated(){return dynamic||time<movingUntil},
    done:()=>[...done],
    activate(id){
      const event=taps.find(e=>e.target===id);
      if(!event)return false;
      const first=!done.has(id);
      // Repeated clicks retrigger audio but cannot flood the timeline.
      if(future.length>=96)return false;
      queue(event);done.add(id);
      if(first&&done.size===taps.length){
        if(final)queue(final);
        if(s.environment?.finale){
          future.push({t:Math.max(time+1,...future.map(x=>x.t))+.35,a:{text:s.environment.finale}});
          future.sort((a,b)=>a.t-b.t)
        }
      }
      ui.mark(done);return true
    },
    reset(t=0){
      free=false;movingUntil=tracks.duration;future.length=0;overrides.clear();done.clear();activeKeys.clear();fx.reset();audio.clear?.();
      Object.assign(values,structuredClone(source));ui.mark(done);ui.message(s.environment?.hint??'');
      update(t,0)
    }
  }
}
