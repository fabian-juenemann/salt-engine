import {answer,commonTool,fail,object,choice,int,string} from './ai-library.mjs';
import {runSculta,scultaStatus} from './sculta-cli.mjs';

const install='npm install --save-dev --save-exact sculta-3d@0.4.6';
const help={
  install,source:'https://github.com/wrong-nebula/sculta',
  usage:'Use dimensions in metres. Z up becomes Y up in GLB. Keep scene true for named parts. Save a .sculta script in work/ and compile directly to a standalone GLB with "node salt.mjs sculta create --file work/prop.sculta --out public/assets/prop.glb" (or pass --dry-run first to inspect bounds and triangles).',
  notice:'Local optional GPL-3.0-or-later CLI, installed separately. Keep your source and rights information. Check assets before distribution.',
  example:{action:'create',id:'console',title:'Desk console',dryRun:true,scene:true,
    script:'case_body = box(0.36, 0.18, 0.062, at=(0,0,0.031)) | mat("satin", color=(0.2,0.26,0.31), metallic=0.76, roughness=0.32)\ndial = cyl(0.032, 0.018, at=(0.1,0,0.071)) | mat("brass", color=(0.81,0.62,0.31), metallic=0.9, roughness=0.28)'},
  next:'Run "node salt.mjs sculta create --file work/console.sculta --dry-run" to verify bounds/triangles, then export directly with "--out public/assets/console.glb" and load via: import { loadModel } from "saltkit-webgl/create"; const actor = stage.own((await loadModel("./assets/console.glb")).instantiate({ castShadow: true, receiveShadow: true })); stage.scene.add(actor.root);'
};
function recipe(entry){return {objects:{part:{model:entry.key,at:[0,0,0]}}}}
function safeError(e){
  const msg=String(e?.message??'');
  if(e?.code==='EEXIST')return 'Model ID already exists. Choose another ID.';
  if(e?.code==='ENOENT')return 'Unknown model. Use list to inspect the project.';
  if(!msg||/file:\/\/|[a-z]:[\\/]|\\\\|(?:^|\s)\/[a-z0-9._-]+\//i.test(msg))return 'Cannot process this model. Check the script and the local installation.';
  return msg.replace(/[\u0000-\u001f]/g,' ').slice(0,480)
}
export function scultaTool(models,refresh){
  let busy=false;
  const tool=commonTool('salt_sculta',
    'Design editable hard-surface geometry with the optional local Sculta CLI. Empty arguments show syntax. Preview before creation, then use sculta/id in a World scene. Files stay in this project.',
    object({
      action:choice('Inspect the adapter, find models, recover source or compile a model.','info','list','read','create'),
      id:string('New lower-case slug or existing local id without prefix.',48),
      title:string('Display and search label.',120),
      script:string('Sculta-Pipe UTF-8 geometry, 32 KiB maximum.',32768),
      scene:{type:'boolean',description:'Keep all visible named parts. Defaults to true.'},
      dryRun:{type:'boolean',description:'Default true. Set false only to add a new unique ID.'},
      limit:int('Maximum results.',1,64),offset:int('Index of first result.',0,64)
    }),async({action='info',id,title,script,scene=true,dryRun=true,limit=12,offset=0},{signal})=>{
      try{
        if(action==='info'){
          const status=await scultaStatus();
          const {install:installCmd,...restHelp}=help;
          return answer({
            ...status,
            ready:!!status.available,
            ...(status.available
              ? {cli:'node salt.mjs sculta create --file work/console.sculta --out public/assets/console.glb [--dry-run]'}
              : {install:installCmd}),
            ...restHelp
          });
        }
        if(action==='list'){
          const rows=await models.list({signal}),next=offset+limit;
          return answer({total:rows.length,items:rows.slice(offset,next),offset,next:next<rows.length?next:null})
        }
        if(!id||!/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(id)||/^(?:con|nul|prn|aux|com\d|lpt\d|constructor|prototype)$/.test(id))
          return fail('Use a lowercase model id with digits and hyphens, 1 to 48 characters.');
        if(action==='read'){
          const record=await models.read(id,{signal});
          return answer({id,entry:record.entry,script:record.script,scene:record.scene,recipe:recipe(record.entry)})
        }
        if(action!=='create'||!script?.trim())return fail('Choose create with a geometry script, or read with an existing id.');
        if(busy)return fail('A model is compiling. Retry when the current request completes.');
        busy=true;
        try{
          if(!(await scultaStatus()).available)return fail('Install the optional Sculta CLI next to Salt first.',{install});
          const data=await runSculta(script,{scene,signal});
          const saved=await models.add({id,title,script,data,scene,dryRun},{signal});
          if(!dryRun)await refresh(signal);
          return answer({...saved,committed:!dryRun,recipe:recipe(saved.entry),notice:help.notice})
        }finally{busy=false}
      }catch(e){signal?.throwIfAborted();return fail(safeError(e))}
    });
  tool.annotations={readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:false};
  return tool
}
