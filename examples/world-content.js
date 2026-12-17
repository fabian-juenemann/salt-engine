import * as T from 'three';
import {makeAsset} from '../engine/asset-recipe.js';
import {makeSurface,surfacePixels} from '../engine/surface-recipe.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {ModelCatalog} from '../engine/model-catalog.js';
import {SceneAudio} from '../engine/scene-audio.js';
import {shapeRecipe,surfaceRecipe} from './world-plan.js';
import {glowStamp} from '../engine/scene-backdrop.js';

const path=folder=>new URL('../'+folder+'/catalog.json',document.baseURI);
export async function content(s,scene,renderer,summary,nodes={}){
  const untexturedModels=new Set(),cache=new Map();
  const textures={},materials={},sources={},handles=[],leases=[],models=[],lights={},glows=[];
  let image,library,catalog,disposed=false;
  function dispose(){
    if(disposed)return;
    disposed=true;
    for(const node of Object.values(nodes))node.removeFromParent();
    for(const light of Object.values(lights)){
      light.target?.removeFromParent();light.removeFromParent();light.dispose?.()
    }
    for(const glow of glows){renderer.glows?.delete(glow);glow.material.dispose()}
    for(const {actor} of models)actor.dispose();
    for(const h of handles.reverse())h.dispose();
    for(const lease of leases)lease.release();
    catalog?.dispose();library?.dispose();image?.dispose()
  }
  try{
    const maps=summary.assets.filter(k=>k.startsWith('material/'));
    library=maps.length?await MaterialLibrary.open(path('materials'),{bytes:24*2**20}):null;
    await Promise.all(maps.map(async key=>{
      const lease=library.acquire(key.slice(9),256);leases.push(lease);
      const sample=await lease.ready;textures[key]=sample.maps;sources[key]=surfacePixels(sample.maps)
    }))
    for(const [key,def] of Object.entries(s.materials??{})){
      const made=makeSurface(surfaceRecipe(def),{sources,maxPixels:512*512});
      handles.push(made);textures[key]=made.maps;
      const m=materials[key]=made.material;m.name=key;
      if(def.emissive)m.emissive.set(def.emissive);
      m.emissiveIntensity=def.emissiveIntensity??1;
      if(def.doubleSided)m.side=T.DoubleSide;
      if(def.opacity!==undefined){m.opacity=def.opacity;m.transparent=def.opacity<1;m.depthWrite=!m.transparent}
    }
    const ktx2=window.__saltCapture?'geometry':renderer.isWebGLRenderer?'gpu':'rgba';
    catalog=summary.costs.models?await ModelCatalog.open(path('assets'),{renderer,ktx2,bytes:72*2**20,idleBytes:0}):null;
    for(const [key,o] of Object.entries(s.objects)){
      const node=nodes[key]=new T.Group();node.name=key;node.userData.worldId=key;
      node.visible=o.visible??true;
      if(o.model){
        if(catalog.ktx2==='geometry'&&catalog.get(o.model).ktx)untexturedModels.add(o.model);
        const lease=catalog.acquire(o.model);leases.push(lease);
        const actor=(await lease.ready).instantiate({castShadow:o.castShadow??true,receiveShadow:o.receiveShadow??true});
        models.push({actor,clip:o.clip});node.add(actor.root)
      }else if(!o.group){
        const recipe=o.asset?s.assets[o.asset]:shapeRecipe(o);
        let asset=cache.get(recipe);
        if(!asset){
          asset=makeAsset(recipe,{materials,textures});
          cache.set(recipe,asset);handles.push(asset)
        }
        const root=asset.root.parent?asset.root.clone(true):asset.root;
        root.traverse(n=>{
          if(n.isMesh){n.castShadow=o.castShadow??true;n.receiveShadow=o.receiveShadow??true}
          if(root!==asset.root&&n.isInstancedMesh)handles.push(n)
        });
        node.add(root)
      }
      if(o.glow){
        const m=new T.SpriteMaterial({map:image??=glowStamp(),color:o.glow.color??'#ffe29a',transparent:true,
          blending:T.AdditiveBlending,opacity:o.glow.opacity??.7,depthWrite:false,depthTest:false,toneMapped:false});
        const glow=new T.Sprite(m);glow.scale.setScalar(o.glow.size??2);glow.renderOrder=3;
        glow.raycast=()=>{};node.add(glow);glows.push(glow);renderer.glows?.add(glow)
      }
    }
    for(const [id,o] of Object.entries(s.objects))(o.parent?nodes[o.parent]:scene).add(nodes[id]);
    for(const [id,l] of Object.entries(s.lights??{})){
      const m=l.type==='point'?new T.PointLight():l.type==='spot'?new T.SpotLight():l.type==='directional'?new T.DirectionalLight():
        l.type==='hemisphere'?new T.HemisphereLight('#fff',l.ground??'#27253d'):new T.AmbientLight();
      m.name=id;m.color.set(l.color??'#ffffff');m.intensity=l.intensity??1;
      if(m.isPointLight||m.isSpotLight)m.distance=l.distance??0;
      if(m.isSpotLight){m.angle=(l.angle??30)*Math.PI/180;m.penumbra=.62}
      if(m.target)scene.add(m.target);
      if(l.shadow){
        m.castShadow=true;m.shadow.mapSize.set(1024,1024);m.shadow.bias=-.00032;m.shadow.normalBias=.018;
        if(m.isDirectionalLight)Object.assign(m.shadow.camera,{left:-7,right:7,bottom:-7,top:7,near:.1,far:90});
        m.shadow.camera.updateProjectionMatrix()
      }
      lights[id]=m;scene.add(m)
    }
    if(!Object.keys(lights).length){
      scene.add(lights.fill=new T.HemisphereLight(0xffe6d2,0x829dd4,1.9));
      const key=lights.key=new T.DirectionalLight(0xffedcd,2.4);key.position.set(6,7,5);scene.add(key)
    }
    return {nodes,lights,untexturedModels:[...untexturedModels],animate(t){
      for(const {actor,clip} of models)if(clip)actor.sample(clip,t)
    },dispose}
  }catch(error){dispose();throw error}
}

export function music(s,objects,camera){
  const options={camera,objects,cues:s.sounds,duration:s.duration,bpm:s.bpm,silent:!!window.__saltCapture};
  const needs=s.sounds?.some(c=>c.sound)||s.events?.some(e=>e.actions.some(a=>a.sound));
  return needs?SceneAudio.open(path('sounds'),options):new SceneAudio(options)
}
