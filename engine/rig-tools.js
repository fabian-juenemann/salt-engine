import {BufferAttribute,Cache,MathUtils,Vector3} from 'three';

// These two functions operate on the loader's disposable JSON before any
// dependent clips are loaded. Keep a complete set or omit the set entirely.
export function retainRigMorphs(mesh,names){
  const list=mesh.extras?.targetNames??[],ids=names.map(name=>list.indexOf(name));
  if(!ids.length||ids.some(i=>i<0||mesh.primitives.some(p=>p.targets?.[i]?.POSITION===undefined))){
    delete mesh.weights;
    if(mesh.extras)delete mesh.extras.targetNames;
    for(const p of mesh.primitives)delete p.targets;
    return false
  }
  mesh.weights=names.map(()=>0);mesh.extras.targetNames=names.slice();
  for(const p of mesh.primitives)p.targets=ids.map(i=>({POSITION:p.targets[i].POSITION}));
  return true
}

export function configureRigBake(loader,{morphs=[],baseOnly=true}={}){
  if(!Array.isArray(morphs)||new Set(morphs).size!==morphs.length||morphs.some(n=>typeof n!=='string'||!n))
    throw TypeError('Expected distinct morph names');
  return loader.register(parser=>({
    name:'SaltRigBake',beforeRoot(){
      const d=parser.json;
      d.animations=[];
      if(baseOnly)for(const m of d.materials??[]){
        delete m.normalTexture;delete m.occlusionTexture;delete m.emissiveTexture;
        if(m.pbrMetallicRoughness)delete m.pbrMetallicRoughness.metallicRoughnessTexture
      }
      for(const m of d.meshes??[])retainRigMorphs(m,morphs);
      for(const node of d.nodes??[])delete node.weights
    }
  }))
}

// Move base texture ownership out of a private bake before disposing its GLB.
export function takeRigMaps(root,into=new Set()){
  function take(m){if(m?.map){into.add(m.map);m.map=null}}
  root.traverse(node=>{
    if(Array.isArray(node.material))node.material.forEach(take);
    else take(node.material)
  });
  return into
}

export async function resizeRigMap(map,limit=512,signal){
  if(!Number.isSafeInteger(limit)||limit<=0)throw RangeError('Bad texture limit');
  signal?.throwIfAborted();
  const original=map?.image,extent=Math.max(original?.width,original?.height);
  if(!original||Cache.enabled||typeof globalThis.createImageBitmap!=='function'||!(extent>limit))return false;
  const scale=limit/extent,image=await globalThis.createImageBitmap(original,{
    resizeWidth:Math.max(1,Math.round(original.width*scale)),
    resizeHeight:Math.max(1,Math.round(original.height*scale)),resizeQuality:'high'
  });
  if(signal?.aborted||map.image!==original){
    image.close?.();signal?.throwIfAborted();return false
  }
  map.image=image;map.needsUpdate=true;original.close?.();
  return true
}

export function rigBakePause(signal,budgetMs=12){
  if(!(budgetMs>0&&Number.isFinite(budgetMs)))throw RangeError('Bad bake budget');
  let limit=performance.now()+budgetMs;
  return async()=>{
    signal?.throwIfAborted();
    if(performance.now()<limit)return;
    if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();
    else await new Promise(resolve=>setTimeout(resolve,0));
    signal?.throwIfAborted();limit=performance.now()+budgetMs
  }
}

// Reuse one flat snapshot over a whole bake. Restore in the caller's finally.
export function saveRig(root,skin){
  const bones=skin.bones.slice(),state=new Float64Array(10*bones.length);
  for(let i=0;i<bones.length;i++){
    const b=bones[i],o=10*i;
    b.position.toArray(state,o);b.quaternion.toArray(state,o+3);b.scale.toArray(state,o+7)
  }
  return ()=>{
    for(let i=0;i<bones.length;i++){
      const b=bones[i],o=10*i;
      b.position.fromArray(state,o);b.quaternion.fromArray(state,o+3);b.scale.fromArray(state,o+7)
    }
    root.updateMatrixWorld(true);skin.update()
  }
}

// Multiple disjoint relative shapes can share a channel. Packed deltas
// are signed normalized bytes and can be copied to repeated mesh sections.
export function packRigMorph(vertices,source,{range=.02,count=vertices.length,offsets=[]}={}){
  if(!Number.isSafeInteger(count)||count<vertices.length||!Number.isFinite(range)||range<=0)
    throw RangeError('Invalid morph size or range');
  const bytes=new Int8Array(count*3),scale=127/range;
  for(let i=0;i<vertices.length;i++){
    const id=vertices[i],a=typeof source==='function'?source(id):source;
    if(!Number.isInteger(id)||id<0||!a||id>=a.count||a.itemSize!==3)
      throw RangeError('Missing source morph vertex');
    for(let k=0;k<3;k++)bytes[3*i+k]=Math.min(127,Math.max(-127,Math.round(scale*a.getComponent(id,k))))
  }
  for(const start of offsets){
    if(!Number.isInteger(start)||start<vertices.length||start+vertices.length>count)
      throw RangeError('Bad target morph offset');
    bytes.copyWithin(start*3,0,vertices.length*3)
  }
  return new BufferAttribute(bytes,3,true)
}

export function rigProjection(root){
  const nodes=[],parents=new Map(),p=new Vector3();
  root.traverse(bone=>{
    if(!bone.isBone)return;
    const node={bone,parent:parents.get(bone.parent),x:NaN,y:NaN,changed:false};
    nodes.push(node);parents.set(bone,node)
  });
  function update(camera,width,height){
    if(!(Number.isFinite(width)&&width>0&&Number.isFinite(height)&&height>0))
      throw RangeError('Expected positive viewport dimensions');
    let changes=0;
    for(const node of nodes){
      p.setFromMatrixPosition(node.bone.matrixWorld).project(camera);
      const x=Math.round(width*.5*(1+p.x)),y=Math.round(height*.5*(1-p.y));
      node.changed=x!==node.x||y!==node.y;
      if(node.changed){node.x=x;node.y=y;changes++}
    }
    return changes
  }
  return {nodes,update}
}

// Set shot targets in metres and radians, then follow a moving focus. A
// zero delta means a cut or explicit seek. Lane and orbit angles may wrap.
export class RigView{
  constructor(camera,{speed=2.48,turnResponse=5.4,floor=.09}={}){
    if(!camera?.isPerspectiveCamera||!Number.isFinite(floor)||!(Number.isFinite(speed)&&speed>0)||
      !(Number.isFinite(turnResponse)&&turnResponse>0))throw TypeError('Invalid portrait camera');
    this.camera=camera;this.speed=speed;this.turnResponse=turnResponse;this.floor=floor;
    this.height=0;this.heading=0;this._center=0;this._depth=0;this._bank=0;
    this.fov=camera.fov;this.response=9;this.center=1;this.span=2;this.depth=0;
    this.yaw=0;this.pitch=0;this.bank=0;this.ignoreBank=false;this.ignoreDepth=false;
    this.destination=0;this.anchor=0;this._fixation=new Vector3()
  }
  follow(dt,subject){
    if(!Number.isFinite(dt)||dt<0||!(this.span>0&&Number.isFinite(this.span))||
      !(this.fov>0&&this.fov<180)||!(this.response>0))throw RangeError('Bad rig view targets');
    const k=dt&&this.height?1-Math.exp(-this.response*dt):1;
    const diff=this.destination-this.heading,turn=Math.atan2(Math.sin(diff),Math.cos(diff));
    this.heading+=dt?MathUtils.clamp(turn*(1-Math.exp(-this.turnResponse*dt)),-this.speed*dt,this.speed*dt):turn;
    this.height+=k*(this.span-this.height);
    this._center+=k*(this.center-this._center);this._depth+=k*(this.depth-this._depth);
    this._bank+=k*(this.bank-this._bank);
    const camera=this.camera;
    if(camera.fov!==this.fov){camera.fov+=k*(this.fov-camera.fov);camera.updateProjectionMatrix()}
    const radius=.5*this.height/Math.tan(MathUtils.degToRad(camera.fov*.5))*camera.zoom;
    const pitch=this.pitch+(this.ignoreBank?0:this._bank),d=radius*Math.cos(pitch);
    const depth=this.ignoreDepth?0:this._depth;
    const x=subject.x+depth*Math.sin(this.anchor),z=subject.z+depth*Math.cos(this.anchor);
    camera.position.set(x+d*Math.sin(this.heading+this.yaw),Math.max(this.floor,this._center+radius*Math.sin(pitch)),
      z+d*Math.cos(this.heading+this.yaw));
    camera.lookAt(x,this._center,z);
    return this.height
  }
  gaze(x,y){
    return this._fixation.set(x,y,0).applyQuaternion(this.camera.quaternion).add(this.camera.position)
  }
}

// Inline fragment body. Cell coordinates should be continuous UVs. Keeping
// the derivative before the threshold avoids unstable subpixel spots.
export const pigmentGLSL=`
  vec2 k=floor(cell);
  vec3 noise=fract(vec3(k.xyx)*vec3(.1031,.1030,.0973));
  noise+=dot(noise,noise.yzx+33.33);
  vec3 u=fract((noise.xxy+noise.yzz)*noise.zyx);
  float footprint=clamp(fwidth(cell.x)+fwidth(cell.y),.015,.4);
  float radius=clamp(u.z-.665,0.,.29)*.64;
  float pigment=1.-smoothstep(max(.0,radius-footprint*.38),radius+.88*footprint,
      length(fract(cell)-.5-(u.xy-.5)*.51));
  pigment*=u.z>.67?1.:0.;
`;
