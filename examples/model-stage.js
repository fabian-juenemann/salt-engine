import * as T from 'three';
import {ModelPreview,previewPose,previewDistance,previewSize,previewShadows,studioEnvironment} from '../engine/asset-preview.js';
import {ModelCatalog} from '../engine/model-catalog.js';

const clamp=T.MathUtils.clamp;
const MiB=1048576;
// One renderer for the shelf. Still models redraw on input or resize only.
// The exact same camera and light rig bake the offline grid.
export function createStudio(canvas,{bake=false,mobile=false}={}){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power',
    preserveDrawingBuffer:false});
  renderer.setClearColor(0,0);
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.09;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(29,1,.025,80);
  const pivot=new T.Group(),stand=new T.Group();
  scene.add(pivot);pivot.add(stand);
  const env=studioEnvironment(renderer,scene,{blur:.039,size:bake?128:256,intensity:.84});
  const floor=new T.Mesh(new T.PlaneGeometry(16,16),new T.ShadowMaterial({opacity:.213,color:0x37291e,
    depthWrite:false,transparent:true}));
  floor.receiveShadow=true;floor.rotation.x=-Math.PI*.5;scene.add(floor);
  const bounce=new T.HemisphereLight(0xfffaf0,0xc0c6d1,.47);
  const key=new T.DirectionalLight(0xffefd7,2.52),rim=new T.DirectionalLight(0xd1e4ff,1.34);
  previewShadows(renderer,key,{size:bake||mobile?512:1024,frame:[-2.06,2.06,-2.06,2.06,.2,16],
    normalBias:.007,bias:-.00042,radius:bake?5:6});
  rim.position.set(1,2,-3);scene.add(key,rim,bounce);
  const box=new T.Box3(),size=new T.Vector3(),center=new T.Vector3(),target=new T.Vector3();
  let azimuth=.85,polar=.25,initialAz=azimuth,initialP=polar,zoom=1,distance=1,spin=0;
  let catalog,slot,cancelled=false,frame=0;
  let light=0;
  function illuminate(turn){
    light=turn;
    key.position.set(4.5*Math.sin(turn-.88),5.42,4.5*Math.cos(turn-.88));
    scene.environmentRotation.y=turn;
    renderer.shadowMap.needsUpdate=true
  }
  illuminate(0);
  function pose(){
    previewPose(camera,target,distance/zoom,azimuth+spin,clamp(polar,-1.47,1.47))
  }
  function fit(){
    // Project the bounding corners once. Use a little more room for glancing
    // views and animated silhouettes. No continuous auto-zoom while dragging.
    const padding=(bake?1.13:1.215)*(slot?.entry?.clips.length?1.1:1);
    distance=size.lengthSq()?Math.max(2.07,previewDistance(size,camera,{azimuth:initialAz,elevation:initialP,padding})):2.07;
    camera.far=Math.max(80,distance*6);
    camera.updateProjectionMatrix();pose()
  }
  function reset(){
    azimuth=initialAz;polar=initialP;zoom=1;spin=0;target.set(0,0,0);
    illuminate(0);fit()
  }
  function draw(dt=0,turntable=false,manual=false){
    const actor=slot?.actor;
    if(!actor||cancelled)return;
    if(dt&&actor.clips.length)actor.update(dt);
    if(turntable)spin+=dt*.38;
    if(!manual)pose();
    if(dt&&actor.clips.length)renderer.shadowMap.needsUpdate=true;
    renderer.render(scene,camera);frame++
  }
  function resize(w,h,fixed){
    if(!Number.isFinite(w+h)||w<=0||h<=0)return;
    const [x,y]=bake?[w,h]:fixed?fixed(w,h):
      previewSize(w,h,{pixelRatio:devicePixelRatio||1,pixels:mobile?1152000:2400000});
    if(renderer.domElement.width!==x||renderer.domElement.height!==y)renderer.setSize(x,y,false);
    camera.aspect=w/h;fit()
  }
  function release(){slot?.release()}
  async function show(row){
    if(cancelled)return false;
    const actor=await slot.select(row.key,{castShadow:true,receiveShadow:true});
    if(!actor||actor!==slot.actor||cancelled)return false;
    try{
      if(actor.clips.length)actor.play(0,{fade:0});
      const obj=actor.root;
      actor.bounds(box);
      box.getSize(size);box.getCenter(center);
      if(!Number.isFinite(size.x+size.y+size.z)||size.lengthSq()<1e-14)
        throw Error('Empty model bounds '+row.key);
      const scale=2/Math.max(size.x,size.y,size.z);
      stand.add(obj);stand.scale.setScalar(scale);stand.position.copy(center).multiplyScalar(-scale);
      size.multiplyScalar(scale);floor.position.y=-size.y*.5-.008;
      initialAz=size.z>size.x*1.35?1.09:.683;
      if(row.category==='Tiere'||row.category==='Fahrzeuge')initialAz=size.z>size.x?1.157:.392;
      initialP=size.y<Math.max(size.x,size.z)*.236?.469:.217;
      if(row.category==='Tiere')initialP=.125;
      if(!bake&&row.key==='marine/sea-turtle'){initialAz=.55;initialP=.33}
      if(!bake&&row.key==='marine/clownfish')initialAz=1.026;
      reset();if(bake)draw();
      return true
    }catch(error){
      if(slot.actor===actor)release();
      throw error
    }
  }
  return {
    async open(url='../assets/catalog.json',bytes=160*MiB){
      catalog=await ModelCatalog.open(url,{renderer,bytes,idleBytes:0,workers:1});
      if(cancelled)catalog.dispose();else slot=new ModelPreview(catalog);
      return catalog
    },
    renderer,scene,floor,
    resize,show,draw,reset,release,camera,get distance(){return distance},
    light(delta){illuminate(light+delta)},
    get model(){return slot?.actor?.root},

    get entry(){return slot?.entry},
    get stats(){return {frame,triangles:renderer.info.render.triangles,draws:renderer.info.render.calls,
      geometry:renderer.info.memory.geometries,textures:renderer.info.memory.textures,
      programs:renderer.info.programs?.length,memory:slot?.memory,pool:catalog?.report()}},
    dispose(){
      if(cancelled)return;cancelled=true;slot?.dispose();catalog?.dispose();
      key.shadow.dispose();floor.geometry.dispose();floor.material.dispose();env.dispose();renderer.dispose()
    }
  }
}
