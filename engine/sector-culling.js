import {Frustum,Matrix4} from 'three';

// Bound a short curved strip in its own local horizontal frame. The two
// tangent limits are cheaper to compare than angles and have no wrap seam.
export function sectorBounds(mesh,{origin=[0,0],margin=0}={}){
  const [ox,oz]=origin;
  if(!Number.isFinite(ox)||!Number.isFinite(oz)||!Number.isFinite(margin)||margin<0)
    throw RangeError('Expected a finite XZ origin and nonnegative local margin.');
  const g=mesh.geometry,p=g?.attributes?.position;
  if(!p?.count||p.itemSize<3||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||
     g.morphAttributes?.position?.length)return null;
  if(!g.boundingSphere)g.computeBoundingSphere();
  const centre=g.boundingSphere.center,mid=Math.atan2(centre.x-ox,centre.z-oz);
  const c=Math.cos(mid),s=Math.sin(mid);
  let min=Infinity,max=-Infinity,bottom=Infinity,top=-Infinity,left=Infinity,right=-Infinity;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i)-ox,y=p.getY(i),z=p.getZ(i)-oz,r=x*x+z*z;
    const axis=x*s+z*c;
    if(!(axis>0)||!Number.isFinite(y+r))return null;
    const u=(x*c-z*s)/axis;
    min=Math.min(min,r);max=Math.max(max,r);
    bottom=Math.min(bottom,y);top=Math.max(top,y);
    left=Math.min(left,u);right=Math.max(right,u)
  }
  return {mesh,ox,oz,margin,c,s,bottom,top,left,right,near:Math.sqrt(min),far:Math.sqrt(max),
    il:1/Math.sqrt(1+left*left),ir:1/Math.sqrt(1+right*right)}
}

// Test exact sector support against normalized planes in the same frame.
export function seesSector(bounds,planes){
  if(!bounds)return true;
  const {c,s,bottom,top,left,right,near,far,il,ir,ox,oz,margin}=bounds;
  for(let i=0;i<planes.length;i++){
    const plane=planes[i],{x,y,z}=plane.normal,g=x*c-z*s,h=x*s+z*c;
    const d=h>=0&&g>=h*left&&g<=h*right?Math.sqrt(g*g+h*h):
      Math.max((h+g*left)*il,(h+g*right)*ir);
    if(d*(d>0?far:near)+(y>0?top:bottom)*y+ox*x+oz*z+plane.constant< -margin)return false
  }
  return true
}

// Restrict clip space to the target scissor without changing the camera.
// An absent, empty or invalid rectangle keeps the conservative full view.
export function cropScissor(clip,target){
  if(!target?.scissorTest)return false;
  const {x,y,z:w,w:h}=target.scissor,v=target.viewport;
  const vx=v?.x??0,vy=v?.y??0,vw=v?.z??target.width,vh=v?.w??target.height;
  if(!(w>0&&h>0&&vw>0&&vh>0&&Number.isFinite(x+y+w+h+vx+vy+vw+vh)))return false;
  const a=vw/w,b=vh/h,u=a-1-2*(x-vx)/w,t=b-1-2*(y-vy)/h,e=clip.elements;
  for(let i=0;i<16;i+=4){
    e[i]=a*e[i]+u*e[i+3];
    e[i+1]=b*e[i+1]+t*e[i+3]
  }
  return true
}

// A single hook pair per scene lets independent roots detach in any order.
const active=new WeakMap();
function attach(scene,layer){
  let stack=active.get(scene);
  if(!stack){
    const layers=new Set(),before=scene.onBeforeRender,after=scene.onAfterRender;
    function reset(){for(const item of layers)item.reset()}
    function begin(renderer,world,camera){
      reset();before.apply(this,arguments);
      try{for(const item of layers)item.begin(renderer,camera)}
      catch(err){reset();throw err}
    }
    function end(){reset();after.apply(this,arguments)}
    stack={layers,before,after,begin,end};
    scene.onBeforeRender=begin;scene.onAfterRender=end;
    active.set(scene,stack)
  }
  stack.layers.add(layer);
  return ()=>{
    if(!stack.layers.delete(layer))return;
    layer.reset();
    if(stack.layers.size)return;
    if(scene.onBeforeRender===stack.begin)scene.onBeforeRender=stack.before;
    if(scene.onAfterRender===stack.end)scene.onAfterRender=stack.after;
    active.delete(scene)
  }
}

export function installSectorCulling(scene,root,options={}){
  const parts=[],hidden=[],target=options.target;
  for(const mesh of root.children){
    if(!mesh.isMesh)continue;
    const bounds=sectorBounds(mesh,options);
    if(!bounds)continue;
    const p=mesh.geometry.attributes.position;
    parts.push({bounds,p,version:p.data?.version??p.version})
  }
  if(!parts.length)return ()=>{};
  const clip=new Matrix4(),local=new Matrix4(),identity=new Matrix4();
  const main=new Frustum(),child=new Frustum();
  function reset(){
    for(let i=0;i<hidden.length;i++)hidden[i].visible=true;
    hidden.length=0
  }
  function begin(renderer,camera){
    if(!root.visible||camera.isArrayCamera)return;
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if(target?.scissorTest&&renderer?.getRenderTarget()===target)cropScissor(clip,target);
    const system=camera.coordinateSystem,reversed=camera.reversedDepth;
    main.setFromProjectionMatrix(local.multiplyMatrices(clip,root.matrixWorld),system,reversed);
    for(const {bounds,p,version} of parts){
      const mesh=bounds.mesh;
      if(!mesh.visible||mesh.castShadow||mesh.parent!==root||mesh.children.length||
        mesh.geometry.attributes.position!==p||(p.data?.version??p.version)!==version)continue;
      const frustum=mesh.matrixWorldAutoUpdate&&mesh.matrix.equals(identity)?main:
        child.setFromProjectionMatrix(local.multiplyMatrices(clip,mesh.matrixWorld),system,reversed);
      if(!seesSector(bounds,frustum.planes)){mesh.visible=false;hidden.push(mesh)}
    }
  }
  return attach(scene,{begin,reset})
}
