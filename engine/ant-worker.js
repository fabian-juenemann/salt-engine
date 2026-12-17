import {Ant} from './ant.js';

// Serve the private transfer protocol once on a dedicated worker or port.
// A shared worker can hand each Ant request its own MessagePort.
export function installAntWorker(port){
  if(typeof port?.postMessage!=='function'||typeof port.close!=='function'||
      (typeof document!=='undefined'&&port===globalThis))
    throw TypeError('Expected a dedicated worker scope or MessagePort');
  function serve(){
    if(port.onmessage!==serve)return;
    port.onmessage=null;
    let ant;
    try{
      ant=new Ant();
      const [{geometry,material,skeleton}]=ant.root.children;
      const arrays={
        index:geometry.index.array,
        bumps:material.normalMap.image.data,
        rough:material.roughnessMap.image.data
      };
      for(const [name,attribute] of Object.entries(geometry.attributes))arrays[name]=attribute.array;
      const bones=skeleton.bones.map(b=>b.name);
      port.postMessage({version:1,arrays,bones},Object.values(arrays).map(a=>a.buffer))
    }catch{
      port.postMessage(null,[])
    }finally{
      ant?.dispose();
      port.close()
    }
  }
  port.onmessage=serve
}

// Importing the package on a page or in an unrelated worker is inert.
if(typeof document==='undefined'&&typeof self!=='undefined'&&self.name==='salt-ant-v1')
  installAntWorker(self);
