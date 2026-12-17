import {RecipePreview,previewPart,isolatePart,readPreviewRecipe} from '../engine/recipe-preview.js';
export {maxRecipeText as maxText,partRecipe,printPreviewRecipe as printRecipe} from '../engine/recipe-preview.js';

const labels={
  length:'Höchstens 256 KiB Text einfügen',syntax:'Ungültiges JSON',object:'Ein JSON-Objekt wird erwartet',
  depth:'Zu viele Verschachtelungen',protected:'Geschützter Schlüssel',number:'Die Zahl ist zu groß',
  surfaces:'Bis zu 32 Oberflächen eintragen',name:'Kurzen Namen angeben',missing:'Lokale Oberfläche unter surfaces ergänzen',
  work:'Kleinere Texturen oder weniger Ebenen verwenden',bounds:'Die Modellgröße passt nicht in die Werkstatt',
  selection:'Ungültige Bauteilauswahl',copy:'Kopie fehlt'
};
function local(e){
  if(Object.hasOwn(labels,e.code))e.message=e.path+' · '+labels[e.code]+(e.code==='syntax'?'. '+e.message.split('Invalid JSON. ').at(-1):'');
  throw e
}
export function readRecipe(text){
  try{return readPreviewRecipe(text)}catch(e){local(e)}
}

function hex(v){
  if(typeof v==='number')return '#'+v.toString(16).padStart(6,'0');
  return v.length===4?'#'+v.slice(1).replace(/./g,'$&$&'):v
}
export const finishes={metal:'#dfb56a',solid:'#fff',wood:'#b9865d',paint:'#396663',fabric:'#6d8794',stone:'#bdb5a8',marble:'#e4e0d9'};
const motif=['....#....','...3#3...','...###...','.3#####3.','#########','.3#####3.','...###...','...3#3...','....#....'];
const mark={pattern:'stamp',color:'#f9cc7b',rows:motif,size:[.34,.49],height:.038,metalness:.89,roughness:.26};
const isMark=l=>l.pattern==='stamp'&&l.rows?.join('')===motif.join('');
export function inspectPart(recipe,source){
  try{
    const {part,key,mat,surface}=previewPart(recipe,source),kind=surface?.kind??'solid';
    return {part,key,mat,surface,kind,color:hex(surface?.color??mat.color??finishes[kind]),marked:!!surface?.layers?.some(isMark)}
  }catch(e){local(e)}
}

function editableKey(recipe,part,key){
  let uses=0;
  function walk(parts){
    for(const v of parts){if(v.material===key)uses++;if(v.parts)walk(v.parts)}
  }
  if(/^Teil_\d+$/.test(key)&&part.material===key){
    walk(recipe.parts);
    if(uses===1&&!Object.values(recipe.materials).some(v=>v?.texture===key&&v!==recipe.materials[key]))return key
  }
  let n=1;
  while(Object.hasOwn(recipe.materials,'Teil_'+n)||Object.hasOwn(recipe.surfaces,'Teil_'+n))n++;
  return 'Teil_'+n
}
export function editPart(input,source,change){
  const old=inspectPart(input,source);
  const {recipe,part,path}=isolatePart(input,source);
  recipe.materials??={};recipe.surfaces??={};
  if(change.part){
    // Parent groups retain their transforms. The editable leaf already contains
    // the selected occurrence's local step and rotation.
    for(const k of Object.keys(part))delete part[k];
    Object.assign(part,structuredClone(change.part));
    return {recipe,selected:{path,indices:[],name:part.name??part.shape}}
  }
  const key=editableKey(recipe,part,old.key);
  let mat={...old.mat},surface=old.surface&&structuredClone(old.surface);
  if(change.surface){
    surface=structuredClone(change.surface);
    if(!old.surface){delete mat.color;delete mat.metalness;delete mat.roughness}
  }else if(change.kind){
    const layers=surface?.layers?.filter(isMark);
    const color=change.color??finishes[change.kind];
    if(change.kind==='solid'&&!layers?.length){surface=null;mat={color}}
    else{
      surface={kind:change.kind,color,size:192};
      if(layers?.length)surface.layers=layers;
      mat={}
    }
  }else if(change.color){
    if(surface){surface.color=change.color;delete mat.color}
    else mat.color=change.color
  }else if(change.mark!==undefined){
    if(!surface){surface={kind:'solid',color:old.color,size:256};delete mat.color}
    if(surface.size===1||!surface.size&&(!surface.kind||surface.kind==='solid'))surface.size=256;
    const layers=surface.layers?.filter(l=>!isMark(l))??[];
    if(change.mark)layers.push(structuredClone(mark));
    surface.layers=layers
  }
  part.material=key;
  if(surface){mat.texture=key;recipe.surfaces[key]=surface}
  else delete recipe.surfaces[key];
  recipe.materials[key]=mat;
  return {recipe,selected:{path,indices:[],name:source.name}}
}

export function createWorkshop(){
  const preview=new RecipePreview();
  return {
    async build(input){
      try{
        const model=await preview.build(input),{parts}=model.recipe;
        model.receiver=parts[2]?.name==='Lautsprecher'&&parts[3]?.name==='Skala'&&
          model.meshRefs.some(row=>row.name==='Zeiger'&&!row.mesh.isInstancedMesh);
        return model
      }catch(e){local(e)}
    },
    report:()=>preview.report(),dispose:()=>preview.dispose()
  }
}
