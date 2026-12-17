import {MaterialLibrary} from '../engine/material-library.js';
import {ModelCatalog} from '../engine/model-catalog.js';
import {groundModel,reduceModelImages} from '../engine/model-prep.js';
import {createLightmap} from '../engine/lightmap.js';
import {models,shelf} from './portal-layout.js';

const MiB=1024**2;
// At the closest walkable point the ornaments occupy a fraction of a
// full screen. Keep the two plants and the nearest wooden props sharp,
// but discard oversized decoded images before their first GPU upload.
const caps={boat:768,pendant:768,urn:512,cushions:640,lamp:640};
// Standalone copies may be served at the web root without the lab shelves.
// Retain the interactive walkthrough there, with the neutral base finishes.
export function hasShelves(){
  return new URL('./',import.meta.url).href!==new URL('../',import.meta.url).href
}

export class Inventory{
  maps=new Map();assets=new Map();actors=[];leases=[];
  closed=false;bytes=0;complete=false;resized=0;savedImageBytes=0;
  async load(renderer,low,signal,progress){
    if(!hasShelves())return;
    const materialURL=new URL('../materials/view.json',import.meta.url);
    const modelURL=new URL('../assets/catalog.json',import.meta.url);
    const tex=await MaterialLibrary.open(materialURL,{
      bytes:(low?32:112)*MiB,idleBytes:0,anisotropy:low?2:4,parallel:3,signal
    });
    if(this.closed){tex.dispose();return}
    this.textures=tex;
    const objects=await ModelCatalog.open(modelURL,{renderer,bytes:182*MiB,idleBytes:0,signal});
    if(this.closed){objects.dispose();return}
    this.objects=objects;
    const atlasURL=new URL('./yard.bin',import.meta.url);
    const entries=Object.entries(models);
    const take=async()=>{
      while(!this.closed&&entries.length){
        signal.throwIfAborted();
        const [name,key]=entries.shift(),entry=objects.get(key);
        if(entry?.license!=='CC0-1.0')throw Error('Missing CC0 model '+key);
        const lease=objects.acquire(key);
        this.leases.push(lease);
        const model=await lease.ready;
        if(this.closed)return;
        const limit=low?512:caps[name];
        if(limit)await this.reduce(model,limit);
        if(this.closed)return;
        this.assets.set(name,model);
        this.bytes+=entry.bytes;progress()
      }
    };
    const textures=Object.entries(shelf).map(async([name,key])=>{
      const entry=tex.entries.get(key);
      if(entry?.license!=='CC0-1.0')throw Error('Missing CC0 surface '+key);
      const full=['deck','post','wall','marble','stone'].includes(name);
      const lease=tex.acquire(key,full?(low?512:1024):(low?256:512));
      this.leases.push(lease);
      const sample=await lease.ready;
      if(this.closed)return;
      this.maps.set(name,sample);
      for(const src of Object.values(entry.maps))this.bytes+=src.bytes;
      progress()
    });
    const loadAtlas=async()=>{
      const reply=await fetch(atlasURL,{signal,redirect:'error'});
      if(!reply.ok)throw Error('Missing courtyard lighting');
      const data=await reply.arrayBuffer();
      if(this.closed)return;
      this.atlas=createLightmap(data,{maxBytes:2*MiB,maxSize:2048});
      this.bytes+=data.byteLength;progress()
    };
    await Promise.all([loadAtlas(),take(),take(),...textures]);
    this.complete=!this.closed
  }
  async reduce(model,limit){
    if(this.closed)return;
    const controller=this.resizeController??=new AbortController();
    const report=await reduceModelImages(model,limit,{signal:controller.signal});
    this.resized+=report.resized;
    this.savedImageBytes+=report.savedImageBytes
  }
  place(name,parent,x,y,z,height,yaw=0){
    const model=this.assets.get(name);
    if(!model)return null;
    const entry=this.objects.get(models[name]);
    const actor=model.instantiate({castShadow:true,receiveShadow:true});
    const {root}=actor;
    try{groundModel(root,entry.bounds,[x,y,z],height,yaw)}
    catch(error){actor.dispose();throw error}
    root.name=entry.title;
    parent.add(root);this.actors.push(actor);
    return root
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;this.resizeController?.abort();
    for(const instance of this.actors)instance.dispose();
    for(const lease of this.leases)lease.release();
    this.leases.length=this.actors.length=0;
    this.maps.clear();this.assets.clear();
    this.atlas?.dispose();this.objects?.dispose();this.textures?.dispose()
  }
}
