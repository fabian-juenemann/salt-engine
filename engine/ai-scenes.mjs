// One local tool for scene discovery, inspection and guarded JSON transactions.
import {commonTool,string,choice,int,object,answer,fail} from './ai-library.mjs';
import {indexScene,patchScene,SceneGraphError} from './scene-graph.js';
import {SceneStoreError} from './scene-store.mjs';

const own=(x,k)=>Object.hasOwn(x,k);
const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const fields={
  templates:['offset','limit'],template:['template','path','offset','limit'],
  list:['offset','limit'],read:['id','path','offset','limit'],plan:['scene','id'],
  refs:['id','node','transitive','offset','limit'],
  create:['id','template','scene','dryRun'],patch:['id','ops','base','dryRun'],undo:['id','base','dryRun']
};
const schema=object({
  action:{...choice('Start with templates. Use list for saved IDs.',...Object.keys(fields)),default:'templates'},
  template:string('Exact installed template key from templates. Use for template or create.'),
  id:string('Saved scene ID. Use 1 to 64 lowercase letters, digits, underscores or hyphens.',64),
  scene:{type:'object',description:'Raw scene JSON for plan or create. Use catalog IDs for media and declarative actions.'},
  ops:{type:'array',maxItems:256,description:'One atomic patch. Put test guards before changes.',
    items:object({op:choice('JSON Patch subset with recursive object merge.','test','add','replace','remove','merge'),
      path:string('JSON Pointer. An empty string addresses the scene root.',4096),
      value:{description:'Any JSON value. Omit only for remove.'}},['op','path'])},
  base:string('Required exact token from the last read or commit for patch and undo.',64),
  dryRun:{type:'boolean',description:'Preview a write without publishing. Keep the original base for the commit.'},
  path:string('JSON Pointer in a read or template. Try /objects or /objects/desk/at.',4096),
  node:string('Exact graph ID for refs, e.g. objects/desk, assets/desk or sound/wood-tap.',1024),
  transitive:{type:'boolean',description:'Follow indirect dependencies and users. Exact reference pointers stay direct.'},
  offset:int('Start at zero or pass next from the previous page.'),
  limit:int('Maximum entries. For read or template, 0 shows child pointers only.',0,128)
});

class RequestIssue extends Error{
  constructor(code,path,message,details){super(message);this.code=code;this.path=path;this.details=details}
}
function issue(...args){throw new RequestIssue(...args)}
function check(args){
  if(!record(args))issue('input','','Send a JSON object. Start with action templates.');
  const action=own(args,'action')?args.action:'templates';
  if(typeof action!=='string'||!own(fields,action))issue('action','/action','Choose an action from tools/list.');
  for(const [k,v] of Object.entries(args)){
    if(k!=='action'&&!fields[action].includes(k))
      issue('input',own(schema.properties,k)?'/'+k:'','Use only '+fields[action].join(', ')+' with '+action+'.');
    const rule=schema.properties[k];
    if(rule.type==='integer'?(!Number.isSafeInteger(v)||v<rule.minimum||v>rule.maximum):
       rule.type==='array'?(!Array.isArray(v)||v.length>rule.maxItems):
       rule.type==='object'?!record(v):typeof v!==rule.type||
       typeof v==='string'&&(v.length>rule.maxLength||!v.length&&k!=='path'))
      issue('input','/'+k,'Invalid '+k+'. See tools/list for the accepted type and bounds.')
  }
  if(args.limit===0&&!['read','template'].includes(action))issue('input','/limit','Use 1 to 128 entries.');
  const need=k=>{
    if(own(args,k))return;
    if(k==='base')issue('input','/base','Read the current scene and pass its token as base. Keep that base after a preview.');
    if(k==='template')issue('input','/template','List templates and select an installed template key.');
    issue('input','/'+k,'Supply '+k+' for '+action+'.')
  };
  if(action==='plan'||action==='create'){
    const other=action==='plan'?'id':'template';
    if(own(args,'scene')===own(args,other))issue('input','/scene','Supply exactly one of scene or '+other+'.')
  }
  if(action==='template')need('template');
  if(['read','refs','create','patch','undo'].includes(action))need('id');
  if(action==='refs')need('node');
  if(action==='patch')need('ops');
  if(action==='patch'||action==='undo')need('base');
  return action
}

// Diagnostics expose field paths, never a native I/O message or a stack.
const privatePath=/(?:[a-z]:[\\/]|file:\/\/|\\\\|~\/|\.\.[\\/]|(?:^|[\s"'(=])\/(?:home|Users|root|tmp|private|var|etc|opt|usr|mnt|srv|Volumes|Windows|Program Files)\/|\.env\b)/i;
function problem(e){
  const local=e instanceof RequestIssue||e instanceof SceneGraphError||e instanceof SceneStoreError;
  const code=typeof e?.code==='string'&&/^[a-z][\w-]{0,47}$/i.test(e.code)?e.code:'plan';
  let path=typeof e?.path==='string'?e.path:'';
  let message=typeof e?.message==='string'?e.message:'';
  if(e?.syscall||privatePath.test(path)||privatePath.test(message))
    return fail('A local resource is unavailable. Check the scene and its catalog keys.',{code:'resource',path:''});
  if(!local&&!/^(?:\$(?:$|[.\[])|\/?(?:name|camera|environment|objects|assets|materials|lights|sounds|shots|tracks|events)(?:[.\/\[]|$))/.test(path))
    path='';
  if(e instanceof SceneGraphError)
    message=message.slice(((e.index===null?'':'Operation '+e.index+' ')+(path||'<root>')+': ').length);
  if(!local&&(!path||/(?:^|[\s"'=])\/\S+/.test(message.replaceAll(path,'<field>'))))
    message='Scene planning failed. Check object IDs, catalog keys and required fields.';
  return fail(message.slice(0,480)||'Invalid scene.',{code,path:path.slice(0,4096),
    ...(Number.isSafeInteger(e?.index)?{index:e.index}:{}),...(e instanceof RequestIssue?e.details:{})})
}

const child=(p,k)=>p+'/'+String(k).replaceAll('~','~0').replaceAll('/','~1');
function declarative(value,p=''){
  if(!value||typeof value!=='object')return value;
  const dictionary=/^\/(?:objects|assets|materials|lights|assets\/[^/]+\/materials)$/.test(p);
  for(const [key,v] of Object.entries(value)){
    if(!dictionary&&/^(?:scripts?|javascript|js|code|eval|function|execute|callback|onload|onerror|onclick|onupdate)$/i.test(key))
      issue('script',child(p,key),'Use declarative events and actions. JavaScript input is unavailable.');
    if(v&&typeof v==='object')declarative(v,child(p,key))
  }
  return value
}
const data=scene=>declarative(patchScene(scene,[]).scene);
function select(scene,path){
  if(!path)return scene;
  const keys=path.slice(1).split('/');
  if(!path.startsWith('/')||keys.length>48)
    issue('path',path,'Use an empty path for the root or a JSON Pointer starting with /.');
  let value=scene,at='';
  for(const token of keys){
    if(/~(?![01])/.test(token))issue('path',path,'Escape a slash as ~1 and a tilde as ~0.');
    const key=token.replaceAll('~1','/').replaceAll('~0','~');
    if(key.length>256||['__proto__','prototype','constructor'].includes(key))
      issue('path',path,'Reserved or oversized pointer component.');
    const array=Array.isArray(value);
    if(!(array||record(value))||!own(value,key)||array&&!/^(0|[1-9]\d*)$/.test(key))
      issue('path',path,'Missing field or invalid index. Inspect the nearest parent with limit 0.',{
        parent:at,nearby:array||record(value)?Object.keys(value).slice(0,6).map(k=>child(at,k)):[]});
    value=value[key];at=child(at,key)
  }
  return value
}

const page=(offset,n,total)=>({offset,total,next:offset+n<total?offset+n:null});
const state=({id,token,revision,canUndo,manual})=>({id,token,revision,canUndo,manual});
const kind=v=>Array.isArray(v)?'array':v===null?'null':typeof v;
function view(scene,{path='',offset=0,limit}){
  const value=select(scene,path),array=Array.isArray(value);
  if(!array&&!record(value)){
    if(typeof value==='string'&&(offset||limit!==undefined)){
      const chars=Array.from(value),part=chars.slice(offset,offset+(limit??128));
      return {path,scene:part.join(''),kind:'string',complete:part.length===chars.length,
        ...page(offset,part.length,chars.length),...(limit===0?{next:null,help:'Use a positive limit to read text.'}:{})}
    }
    return {path,scene:value,complete:true}
  }
  const keys=Object.keys(value),total=keys.length;
  if(limit===undefined&&!offset)return {path,scene:value,complete:true,total,
    ...(total>24?{help:'Use limit 0 for child pointers or a positive limit to page entries.'}:{})};
  const directory=limit===0,part=keys.slice(offset,offset+(limit||24));
  const result=array?[]:{};
  const children=part.map(key=>{
    const v=value[key],info={path:child(path,key),kind:kind(v)};
    if(Array.isArray(v))info.count=v.length;
    else if(record(v))info.count=Object.keys(v).length;
    if(!directory){if(array)result.push(v);else result[key]=v}
    return info
  });
  return {path,scene:result,kind:kind(value),complete:!directory&&part.length===total,
    ...page(offset,part.length,total),children,...(directory?{help:'Choose a child path to read its value.'}:{})}
}
function references(snapshot,{node,offset=0,limit=12,transitive=false}){
  const graph=indexScene(snapshot.scene),ids=graph.ids();
  if(!ids.includes(node)){
    const near=ids.filter(id=>id.endsWith('/'+node)||id.startsWith(node));
    issue('node','/node','Use an exact graph ID, such as objects/desk or material/oak.',{
      nearby:(near.length?near:ids).slice(0,8)})
  }
  const all={usedBy:graph.usedBy(node,{transitive}),uses:graph.uses(node,{transitive}),
    refs:graph.refs(node),outgoing:graph.refs(node,{direction:'out'})};
  const counts={},slice={};
  for(const [k,rows] of Object.entries(all)){
    counts[k]=rows.length;slice[k]=rows.slice(offset,offset+limit)
  }
  return {...state(snapshot),node,transitive,...slice,counts,...page(offset,limit,Math.max(...Object.values(counts)))}
}

export function sceneTools({store,plan,templates={}}={}){
  const keys=Object.keys(templates).filter(k=>k&&k.length<=128&&!['__proto__','constructor','prototype'].includes(k));
  function describe(template){
    if(!keys.includes(template))issue('template','/template','Unknown template. List templates to find an installed key.',{nearby:keys.slice(0,8)});
    const {title,description}=templates[template];
    return {template,title:String(title??template).slice(0,128),description:String(description??'').slice(0,480)}
  }
  function source(template){
    const meta=describe(template);
    return {...meta,scene:data(templates[template].scene)}
  }
  async function summarize(scene,signal){
    if(typeof plan!=='function')issue('plan','','Configure the scene planner in the host.');
    signal?.throwIfAborted();
    const candidate=plan(scene);
    let cancel,text;
    try{
      const result=signal&&typeof candidate?.then==='function'
        ?await Promise.race([candidate,new Promise((_,reject)=>{
          cancel=()=>reject(signal.reason);
          if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true})
        })]):await candidate;
      signal?.throwIfAborted();
      try{text=JSON.stringify(result)}catch{issue('plan','','The host planner must return JSON-safe data.')}
    }finally{if(cancel)signal.removeEventListener('abort',cancel)}
    if(!text||Buffer.byteLength(text)>65536)issue('plan','','The host planner must return a compact JSON summary.');
    return JSON.parse(text)
  }
  async function run(args,signal){
    const action=check(args);
    args={...args};
    const {id,template,base,offset=0,limit=24}=args;
    if(action==='templates'){
      const items=keys.slice(offset,offset+limit).map(describe);
      const sample=items[0]?.template??keys[0];
      return {items,...page(offset,items.length,keys.length),
        help:(sample?'Inspect a project profile with template.':'Use plan with your own scene JSON.')+
          ' Preview create with dryRun true. Commit with dryRun false. Use list for saved IDs, read with limit 0 for child pointers, then refs. Preview and commit patch with the same base token from read. Undo takes the latest token.',
        example:{action:'create',id:'my-scene',dryRun:true,...(sample?{template:sample}:{scene:{name:'First scene',objects:{box:{shape:'box'}}}})}}
    }
    if(action==='template'){
      const {scene,...meta}=source(template);
      return {...meta,...view(scene,args)}
    }
    if(action==='plan'&&own(args,'scene'))return {plan:await summarize(data(args.scene),signal)};
    if(!store)issue('store','','Configure a private scene directory in the host to use saved scenes.');
    if(action==='list'){
      const result=await store.list({offset,limit,signal});
      return {...result,...page(offset,result.items.length,result.total)}
    }
    if(action==='read'||action==='refs'||action==='plan'){
      const snapshot=await store.read(id,{signal});
      if(action==='refs')return references(snapshot,args);
      return {...state(snapshot),...(action==='read'?view(snapshot.scene,args):
        {plan:await summarize(declarative(snapshot.scene),signal)})}
    }
    // A planning error must leave the file untouched, even with a store
    // whose validator only checks the JSON structure. Reuse the original
    // base so that a concurrent change during planning fails at commit.
    const input=action==='create'?(template?source(template).scene:data(args.scene)):
      action==='patch'?structuredClone(args.ops):null;
    const write=dryRun=>action==='create'?store.create(id,input,{dryRun,signal}):
      action==='patch'?store.patch(id,input,{base,signal,dryRun}):store.undo(id,{base,signal,dryRun});
    const proposed=await write(true);
    const summary=await summarize(declarative(proposed.scene),signal);
    const result=args.dryRun?proposed:await write(false);
    return {...state(result),changed:result.changed,dryRun:result.dryRun,plan:summary,
      ...(result.dryRun?{help:'To commit, repeat with dryRun false. Keep the original base for patch or undo.'}:{})}
  }

  const tool=commonTool('salt_scene',
    'Build local worlds with JSON. Empty arguments list templates and project profiles. Use template for raw JSON, plan for a summary, create to save. Read with path and limit 0 for navigation. Query refs, preview patch with dryRun true, then commit with the original base token. Undo takes a fresh token. Only create, patch and undo can write.',
    schema,async(args,{signal})=>{
      try{return answer(await run(args,signal))}
      catch(e){signal?.throwIfAborted();return problem(e)}
    });
  return [{...tool,annotations:{readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:false}}]
}
