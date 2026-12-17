import {AdditiveBlending,DataTexture,LinearFilter,Mesh,MeshBasicMaterial,
  PCFShadowMap,PlaneGeometry,PMREMGenerator,Vector3} from 'three';
import {clamp,damp,TAU} from './math.js';
import {fitPixels} from './render-size.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';

// Fixed row height. Do not assign a distant image URL just to mark it lazy.
// A focused tile can be kept separately, without widening the requested range.
export function previewWindow(count,columns,pitch,height,scrollTop,{overscan=1,reveal}={}){
  if(!Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(columns)||columns<1||
    !Number.isSafeInteger(overscan)||overscan<0||!Number.isFinite(pitch+height+scrollTop)||pitch<=0||height<0)
    throw RangeError('Invalid preview layout');
  const total=Math.ceil(count/columns)*pitch;
  if(reveal!==undefined){
    if(!Number.isInteger(reveal)||reveal<0||reveal>=count)throw RangeError('Invalid preview index');
    const y=Math.floor(reveal/columns)*pitch;
    if(y<scrollTop)scrollTop=y;
    else if(y+pitch>scrollTop+height)scrollTop=y+pitch-height
  }
  scrollTop=Math.max(0,Math.min(scrollTop,total-height));
  const start=Math.floor(scrollTop/pitch),end=Math.ceil((scrollTop+height)/pitch);
  const lo=Math.max(0,(start-overscan)*columns),hi=height?Math.min(count,(end+overscan)*columns):lo;
  return {start,end,lo,hi,scrollTop,total}
}

// The root holds only preview tiles. Retain the focused DOM node across a
// scroll, but tell the caller it is offscreen so it can detach rich content.
export class PreviewGrid{
  #root;
  #make;
  #update;
  #key;
  #last;
  #pinned;
  #items;
  constructor(root,{make,key=(_,i)=>i,update}){
    this.#root=root;this.#make=make;this.#key=key;this.#update=update;
    this.tiles=new Map()
  }
  render(items,{columns,pitch,height,scrollTop,cell,gap=0,overscan=1,mountAll=false}){
    if(!Number.isFinite(cell+gap)||cell<0||gap<0)throw RangeError('Invalid tile size');
    const range=previewWindow(items.length,columns,pitch,height,scrollTop,{overscan});
    const {lo,hi,start,end}=range;
    const signature=[columns,pitch,cell,gap,lo,hi,start,end,+mountAll].join(':');
    const root=this.#root,focus=root.ownerDocument.activeElement,tiles=this.tiles;
    if(this.#items===items&&this.#last===signature&&(!this.#pinned||this.#pinned.contains(focus)))return range;
    this.#pinned=null;
    const live=new Set(),order=[];
    const place=i=>{
      const item=items[i],key=this.#key(item,i);
      if(live.has(key))throw Error('Duplicate preview key '+key);
      live.add(key);
      const near=i>=lo&&i<hi;
      let node=tiles.get(key);
      if(!node){node=this.#make(item,i);tiles.set(key,node)}
      order.push(node);
      const style=node.style,y=Math.floor(i/columns)*pitch+'px',x=i%columns*(cell+gap)+'px';
      if(style.top!==y)style.top=y;
      if(style.left!==x)style.left=x;
      if(style.width!==cell+'px')style.width=cell+'px';
      this.#update?.(node,item,near,i)
    };
    for(let i=mountAll?0:lo;i<(mountAll?items.length:hi);i++)place(i);
    for(const [key,node] of tiles)if(!live.has(key)){
      if(node.contains(focus)){
        const index=items.findIndex((item,i)=>this.#key(item,i)===key);
        if(index>=0){this.#pinned=node;place(index);continue}
      }
      node.remove();tiles.delete(key)
    }
    // Moving a focused subtree through insertBefore can blur its input.
    // Reorder only the other tiles around it, including on filtered lists.
    let next=null;
    for(let i=order.length-1;i>=0;i--){
      const node=order[i];
      if((node.parentElement!==root||node.nextElementSibling!==next)&&!node.contains(focus))
        root.insertBefore(node,next);
      next=node
    }
    this.#last=signature;this.#items=items;
    return range
  }
  clear(){
    for(const node of this.tiles.values())node.remove();
    this.tiles.clear();this.#items=this.#last=this.#pinned=undefined
  }
}

// Preserve the requested pixel ratio below budget. Rounding can overshoot the
// cap, in which case use the engine's even-size fitting rule.
export function previewSize(width,height,{pixelRatio=1,maxDpr=2,pixels=2400000}={}){
  if(![width,height,pixelRatio,maxDpr].every(Number.isFinite)||Math.min(width,height,pixelRatio,maxDpr)<=0||
    !Number.isSafeInteger(pixels)||pixels<4)throw RangeError('Invalid preview size');
  const scale=Math.min(pixelRatio,maxDpr,Math.sqrt(pixels/(width*height)));
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
  return w*h<=pixels&&Math.max(w,h)<=4096?[w,h]:fitPixels(width,height,pixels)
}

// Camera faces the centre of an axis-aligned box from a fixed spherical view.
// Fit once per asset/resize. Orbiting afterwards does not pump the zoom.
export function previewDistance(size,camera,{azimuth=0,elevation=0,padding=1}={}){
  const {x,y,z}=size,{fov,aspect,zoom=1}=camera;
  if(![x,y,z,fov,aspect,zoom,azimuth,elevation,padding].every(Number.isFinite)||
     Math.min(x,y,z)<0||x+y+z===0||!(fov>0&&fov<180)||Math.min(aspect,padding,zoom)<=0)
    throw RangeError('Invalid preview bounds or camera');
  const co=Math.cos(azimuth),si=Math.sin(azimuth),s=Math.sin(elevation),c=Math.cos(elevation);
  const scale=padding*zoom/Math.tan(fov*Math.PI/360);
  let extent=0;
  for(let i=0;i<8;i++){
    const u=i&1?x/2:-x/2,v=i&2?y/2:-y/2,w=i&4?z/2:-z/2;
    const horizontal=u*co-w*si,along=u*si+w*co;
    const vertical=v*c-s*along,forward=v*s+c*along;
    extent=Math.max(extent,Math.max(Math.abs(horizontal)/aspect,Math.abs(vertical))*scale+forward)
  }
  return extent
}

// Camera controls for an inspection view. The optional fourth component
// drives exploded spacing more slowly than the yaw, pitch and zoom.
export class PreviewOrbit{
  #last;
  aim=new Vector3();
  target=new Vector3();
  constructor([yaw=0,pitch=0,zoom=1,spread=0]=[]){
    if(!Number.isFinite(yaw+pitch+zoom+spread)||zoom<=0)throw RangeError('Invalid view');
    this.state=[yaw,pitch,zoom,spread];this.goal=this.state.slice()
  }
  turn(x,y,low=-1.47,high=1.47){
    if(!Number.isFinite(x+y+low+high)||low>high)throw RangeError('Invalid orbit range');
    const {state,goal}=this;
    goal[0]+=x;goal[1]=clamp(goal[1]+y,low,high);
    if(Math.abs(goal[0])>TAU){
      const jump=Math.round(goal[0]/TAU)*TAU;
      state[0]-=jump;goal[0]-=jump
    }
  }
  step(seconds,instant=false){
    if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid orbit step');
    const {state,goal,aim,target}=this;
    let moving=false;
    for(let i=0;i<4;i++){
      const delta=Math.abs(state[i]-goal[i]);
      if(delta<.00022||instant)state[i]=goal[i];
      else{state[i]=damp(state[i],goal[i],i===3?4.7:7.8,seconds);moving=true}
    }
    if(instant||aim.distanceToSquared(target)<.000001)aim.copy(target);
    else{aim.lerp(target,1-Math.exp(-7*seconds));moving=true}
    return moving
  }
  // The host may still draw for audio meters or mesh edits with a fixed eye.
  pose(camera,distance,minY=-Infinity){
    const {aim,state:[yaw,pitch]}=this,p=this.#last;
    if(p&&p.camera===camera&&p.distance===distance&&p.yaw===yaw&&p.pitch===pitch&&
      p.minY===minY&&p.aim.equals(aim))return false;
    previewPose(camera,aim,distance,yaw,pitch,minY);
    const last=this.#last??={aim:new Vector3()};
    last.aim.copy(aim);last.camera=camera;last.distance=distance;last.yaw=yaw;last.pitch=pitch;last.minY=minY;
    return true
  }
}
export function previewPose(camera,center,distance,yaw,elevation,minY=-Infinity){
  if(!Number.isFinite(distance+yaw+elevation)||distance<=0||!(minY<Infinity))
    throw RangeError('Invalid orbit pose');
  const radius=distance*Math.cos(elevation);
  camera.position.set(radius*Math.sin(yaw),Math.sin(elevation)*distance,radius*Math.cos(yaw)).add(center);
  camera.position.y=Math.max(minY,camera.position.y);camera.lookAt(center)
}

export function previewHit(hits,minOpacity=.15){
  return hits.find(h=>{
    const materials=h.object.material,m=Array.isArray(materials)?materials[h.face?.materialIndex??0]:materials;
    if(!m?.visible||!(m.opacity>minOpacity))return false;
    for(let o=h.object;o;o=o.parent)if(!o.visible)return false;
    return true
  })
}

// A parser that has been cancelled may still own its pool reservation. Wait
// for it to drain before starting the latest selection, skipping stale requests.
export class ModelPreview{
  #catalog;
  #active;
  #pending;
  #queued;
  #closed=false;
  constructor(catalog){this.#catalog=catalog}
  get actor(){return this.#active?.actor}
  get entry(){return this.#active?.entry}
  get memory(){return this.#active?.lease.value?.memory}
  #drop(){
    const active=this.#active;
    if(!active)return;
    this.#active=undefined;
    try{active.actor.dispose()}finally{active.lease.release()}
  }
  #cancel(){
    const job=this.#pending;
    if(!job||job.cancelled)return;
    job.cancelled=true;job.resolve(null);
    if(this.#active?.lease!==job.lease)job.lease?.release()
  }
  async select(key,options){
    if(this.#closed)throw Error('Model preview disposed');
    const entry=this.#catalog.get(key);
    return new Promise((resolve,reject)=>{
      this.#queued?.resolve(null);
      this.#queued={entry,options,resolve,reject};
      if(this.#pending)this.#cancel();else this.#drain()
    })
  }
  // Exactly one waiter on the native parser, however many choices arrive.
  // Leave the pending job visible during disposal, which can run user code.
  async #drain(){
    while(this.#queued){
      const job=this.#pending=this.#queued;this.#queued=undefined;
      try{job.resolve(await this.#load(job))}
      catch(error){job.reject(error)}
      finally{this.#pending=undefined}
    }
  }
  async #load(job){
    const {entry,options}=job;
    if(this.#active&&this.entry.key!==entry.key){
      const {limit,protectedBytes,reserved}=this.#catalog.report();
      if(entry.memory<=limit&&entry.memory>limit-protectedBytes-reserved)this.#drop()
    }
    if(job.cancelled)return null;
    const lease=job.lease=this.#catalog.acquire(entry.key);
    let next;
    try{
      if(job.cancelled)return null;
      const data=await lease.ready;
      if(job.cancelled)return null;
      next=data.instantiate(options);
      if(job.cancelled)return null;
      this.#drop();
      if(job.cancelled)return null;
      this.#active={actor:next,entry,lease};
      return next
    }finally{
      if(this.#active?.lease!==lease){
        try{next?.dispose()}finally{lease.release()}
      }
    }
  }
  release(){
    this.#queued?.resolve(null);this.#queued=undefined;
    this.#cancel();this.#drop()
  }
  dispose(){
    if(this.#closed)return;
    this.#closed=true;this.release()
  }
}

// Dedicated preview renderer. Camera-only changes reuse the last shadow map.
export function previewShadows(renderer,light,{size=1024,frame,normalBias=0,bias=0,radius=1}={}){
  if(!light?.isDirectionalLight||!renderer?.shadowMap)throw TypeError('Expected directional shadow renderer');
  const map=light.shadow,c=map.camera;
  const [left,right,bottom,top,near,far]=frame??[c.left,c.right,c.bottom,c.top,c.near,c.far];
  if(!Number.isInteger(size)||size<1||![left,right,bottom,top,near,far,bias,normalBias,radius].every(Number.isFinite)||
    left>=right||bottom>=top||near<0||near>=far||radius<0)throw RangeError('Invalid shadow frame');
  light.castShadow=true;map.mapSize.setScalar(size);
  Object.assign(c,{left,right,bottom,top,near,far});c.updateProjectionMatrix();
  Object.assign(map,{normalBias,bias,radius});
  Object.assign(renderer.shadowMap,{enabled:true,type:PCFShadowMap,autoUpdate:false,needsUpdate:true});
  return map
}

// Share the filtered target across separate scenes on one renderer. Context
// restoration rebuilds it for every attached scene without changing their yaw.
let rooms,lit;
export function studioEnvironment(renderer,scene,{size=256,blur=.03,intensity=1,rotation=scene.environmentRotation.y}={}){
  if(!Number.isInteger(size)||size<16||size>1024||(size&(size-1))||
     ![blur,intensity,rotation].every(Number.isFinite)||blur<0||intensity<0)
    throw RangeError('Invalid environment settings');
  // Three r187 rounds every smaller PMREM face up to 256. Match its key.
  size=Math.max(256,size);
  rooms??=new WeakMap();lit??=new WeakSet();
  if(lit.has(scene))throw Error('Scene already using a studio environment');
  const registry=rooms.get(renderer)??new Map(),key=size+':'+blur;
  const previous=scene.environment,level=scene.environmentIntensity,yaw=scene.environmentRotation.y;
  let slot=registry.get(key),closed=false;
  function generate(){
    const room=new RoomEnvironment(),generator=new PMREMGenerator(renderer);
    try{return generator.fromScene(room,blur,.1,100,{size})}
    finally{generator.dispose();room.dispose()}
  }
  if(!slot){
    slot={target:generate(),scenes:new Set()};
    registry.set(key,slot);rooms.set(renderer,registry)
  }
  slot.scenes.add(scene);lit.add(scene);
  scene.environment=slot.target.texture;scene.environmentIntensity=intensity;scene.environmentRotation.y=rotation;
  return {
    refresh(){
      if(closed)throw Error('Environment disposed');
      const old=slot.target;slot.target=generate();
      for(const s of slot.scenes)if(s.environment===old.texture)s.environment=slot.target.texture;
      old.dispose()
    },
    dispose(){
      if(closed)return;
      closed=true;slot.scenes.delete(scene);lit.delete(scene);
      if(scene.environment===slot.target.texture){
        scene.environment=previous;scene.environmentIntensity=level;scene.environmentRotation.y=yaw
      }
      if(!slot.scenes.size){registry.delete(key);slot.target.dispose()}
    }
  }
}

// A depth-tested local glow for small planar emitters, with no screen pass.
export function lampSpill(size=48){
  if(!Number.isInteger(size)||size<2||size>256)throw RangeError('Invalid glow texture size');
  const data=new Uint8Array(size*size*4).fill(255);
  for(let i=0;i<size*size;i++){
    const x=(i%size+.5)*2/size-1,y=((i/size|0)+.5)*2/size-1;
    data[4*i+3]=Math.round(255*Math.max(0,1-x*x-y*y)**3)
  }
  const map=new DataTexture(data,size,size),quad=new PlaneGeometry(1,1),meshes=[];
  map.magFilter=map.minFilter=LinearFilter;map.needsUpdate=true;
  let closed=false;
  return {
    make(w,h,color,opacity){
      if(closed)throw Error('Glow disposed');
      if(![w,h,opacity].every(Number.isFinite)||w<=0||h<=0||opacity<0||opacity>1)throw RangeError('Invalid emitter');
      const material=new MeshBasicMaterial({color,map,transparent:true,opacity,
        toneMapped:false,blending:AdditiveBlending,depthWrite:false});
      const mesh=new Mesh(quad,material);mesh.renderOrder=1;mesh.scale.set(w,h,1);meshes.push(mesh);
      return mesh
    },
    dispose(){
      if(closed)return;
      closed=true;
      for(const m of meshes){m.removeFromParent();m.material.dispose()}
      meshes.length=0;map.dispose();quad.dispose()
    }
  }
}
