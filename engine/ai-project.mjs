// Optional project capabilities. The host chooses every directory. In
// particular, no request or editable scene can choose a JS entry point.
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {lstat,readFile} from 'node:fs/promises';
import {answer,commonTool,fail,object,choice,int,string} from './ai-library.mjs';
import {scultaTool} from './ai-sculta.mjs';
import {openProjectModels} from './project-models.mjs';
import {makeTools} from './ai-make.mjs';
import {buildTools} from './project-build.mjs';
import {sceneTools} from './ai-scenes.mjs';
import {openSceneStore} from './scene-store.mjs';
import {openProjectSounds,ProjectSoundError} from './project-sounds.mjs';

const games={
  world:'Create a world from objects, editable assets, surfaces, light, animation, interaction and sound.',
  flight:'Fly above a coastal mountain range. Change terrain, wind, routes, aircraft and lighting.',
  rally:'Free driving across rough tracks. Tune traction, weather, the course and destructible props.',
  formula:'Open-wheel circuit on the Mediterranean. Author a road, livery, harbour and wet conditions.'
};
const mib=1048576;
const issue=(message,path='$')=>Object.assign(new TypeError(message),{path});
async function installKits(project){
  const kits=new Map();
  if(!project)return kits;
  for(const [name,description] of Object.entries(games)){
    const path=join(project,name+'.scene.json');
    const info=await lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e});
    if(!info)continue;
    if(!info.isFile()||info.size>mib)throw Error('Invalid template for '+name);
    const scene=JSON.parse(await readFile(path,'utf8'));
    const {plan,help}=await import(pathToFileURL(join(project,name+'-plan.js')).href);
    if(scene?.kit!==name||scene.version!==1||typeof plan!=='function'||typeof help!=='function')
      throw Error('Expected a '+name+' v1 kit');
    kits.set(name,{name,scene,plan,help,source:project,title:scene.name,description})
  }
  return kits
}

function planScene(kits,library,scene){
  const kit=kits.get(scene?.kit);
  if(!kit)throw issue('Choose an installed kit via action templates. Use its kit key and version 1.','$.kit');
  let summary;
  try{summary=kit.plan(scene)}catch(e){
    const path=String(e?.path??e?.message??'').match(/^(?:scene|\$)((?:\.[\w-]+|\[\d+\])*)/)?.[1];
    throw issue(String(e?.message??'Check scene fields and bounds.'),path===undefined?'$':'$'+path)
  }
  if(!Array.isArray(summary.assets))throw issue('Kit returned no asset list.');
  const missing=[];
  let bytes=0;
  for(const key of new Set(summary.assets)){
    const entry=library.getAssets().get(key);
    if(entry)bytes+=entry.maps?Object.values(entry.maps).reduce((sum,m)=>sum+m.bytes,0):entry.bytes;
    else missing.push(key)
  }
  if(missing.length)throw issue('Missing from salt_assets. Check --catalog or replace '+missing.slice(0,6).join(', ')+'.','$.assets');
  return {...summary,catalogBytes:bytes}
}

function soundTool(sounds,refresh){
  const schema=object({
    action:choice('Inspect the private inbox, list imports or add one named file.','inbox','list','import'),
    file:string('Filename directly in the project inbox. WAV or MP3.',256),
    id:string('New sound ID without sound/ prefix. Defaults to the basename.'),
    title:string('Display and search label.',256),category:string('Short category, e.g. music, impulse or effects.'),
    tags:{type:'array',maxItems:16,items:string('Search term',48)},
    loop:{type:'boolean',description:'Suitable for looping. Verify the seam first.'},
    license:string('Rights label, default private. Only supply rights the owner actually granted.',96),
    author:string('Creator or attribution.',128),source:string('Credit, local:filename or HTTPS. Nothing is downloaded.',512),
    dryRun:{type:'boolean',description:'Validate metadata and report costs without copying the file.'},
    limit:int('Maximum rows to return for inbox or list.',1,128),offset:int('Row index from previous next.')
  });
  const tool=commonTool('salt_sound',
    'Use your own sounds and music in this project. Empty arguments list inbox files. Preview import with dryRun true. Search imported keys via salt_assets or use sound/id in a scene. This never edits the shared shelf.',
    schema,async({action='inbox',limit,offset,...fields},{signal})=>{
      try{
        if(action==='import'){
          if(limit!==undefined||offset!==undefined)return fail('Paging applies only to inbox and list.');
          const {entry,dryRun}=await sounds.import(fields,{signal});
          if(!dryRun)await refresh(signal);
          return answer({key:'sound/'+entry.id,entry,dryRun,
            decodedFloatBytesAt48k:Math.ceil(entry.duration*48000)*entry.channels*4,
            hint:entry.duration>15?'Stream long music. Decode only for timing-critical playback or convolution.':
              'Verify level, duration and any loop seam in context.'})
        }
        if(Object.keys(fields).length)return fail('Use action import for a file or metadata.');
        const rows=action==='list'?await refresh(signal):await sounds.inbox({signal});
        const start=offset??0,items=rows.slice(start,start+(limit??24));
        return answer({action,total:rows.length,items,next:start+items.length<rows.length?start+items.length:null,
          ...(action==='inbox'?{help:'Put a WAV or MP3 in the host-selected inbox. Call import to create an independent project copy.',
            example:{action:'import',file:items[0]?.file??'theme.mp3',dryRun:true}}:{})})
      }catch(e){
        if(e instanceof ProjectSoundError)return fail(e.message,{path:e.path,code:e.code});
        throw e
      }
    });
  return {...tool,annotations:{...tool.annotations,readOnlyHint:false,idempotentHint:false}}
}

export async function attachProject(library,{root,project=null,meter=false,diskFloor=128*mib}={}){
  if(!root)throw TypeError('Expected a private project root');
  root=resolve(root);
  const kits=await installKits(project&&resolve(project));
  const store=await openSceneStore(join(root,'scenes'));
  const reserved=new Set((library.catalogs.sounds??[]).map(e=>e.id));
  const sounds=await openProjectSounds(root,{reserved,maxDuration:900,maxBytes:32*mib,maxTotalBytes:128*mib});
  const models=openProjectModels(join(root,'models'),{reserved:(library.catalogs.models??[]).map(e=>e.key)});
  let previous,previousModels,tail=Promise.resolve();
  function refresh(signal){
    const job=tail.then(async()=>{
      const [rows,entries]=await Promise.all([sounds.list({signal}),models.list({signal})]);
      const modelSignature=JSON.stringify(entries.map(e=>[e.key,e.title,e.sha256]));
      if(modelSignature!==previousModels){
        if(entries.length||previousModels)library.setProjectModels(entries);
        previousModels=modelSignature
      }
      const signature=rows.map(e=>e.id+':'+e.sha256).join(',');
      if(signature!==previous){
        if(signature||previous)library.setProjectSounds(rows);
        previous=signature
      }
      return rows
    });
    tail=job.catch(()=>{});
    return job
  }
  await refresh();
  const templates=Object.fromEntries(kits);
  const plan=scene=>planScene(kits,library,scene);
  const ctx={root,kits,store,models,sounds,reserved,refresh,library,plan,meter,diskFloor};
  const media=library.tools.find(t=>t.name==='salt_assets');
  const lookup=media.run;
  async function before(signal){
    try{await refresh(signal)}
    catch(e){if(e instanceof ProjectSoundError)return fail(e.message,{path:e.path,code:e.code});throw e}
  }
  media.run=async(...args)=>(await before(args[1]?.signal))??lookup(...args);
  const finder=library.tools.find(t=>t.name==='salt_find');
  if(finder){
    const search=finder.run;
    finder.run=async(...args)=>(args[0]?.scope==='online'?null:await before(args[1]?.signal))??search(...args)
  }
  const scenes=sceneTools({store,templates,plan});
  for(const tool of scenes){
    const run=tool.run;
    tool.run=async(...args)=>{
      const action=args[0]?.action??'templates';
      if(action==='templates'&&!kits.size)return answer({items:[],total:0,offset:0,next:null,
        help:'No trusted kits. Restart with --project DIR or use salt_sound. Existing scenes can still be inspected.'});
      if(['create','plan','patch','undo'].includes(action)){
        const error=await before(args[1]?.signal);if(error)return error
      }
      return run(...args)
    }
  }
  library.tools.push(...scenes,soundTool(sounds,refresh),scultaTool(models,refresh),...buildTools(ctx),...makeTools(ctx));
  for(const [key,kit] of kits)library.resources.push({
    uri:'salt://kit/'+key,name:'Creative controls for '+kit.title,mimeType:'application/json',
    read:async()=>JSON.stringify({kit:key,description:kit.description,controls:kit.help()})
  });
  library.instructions+=' Start a project with salt_scene, then read salt://kit/<template> for authoring controls. Use the same id and base token with salt_build and salt_capture to render and verify. Use named keys from salt_assets. For editable hard-surface models call salt_sculta for syntax, preview then create. Import personal WAV and MP3 files with salt_sound. Always preview a patch, then reuse the original token to commit.';
  return ctx
}
