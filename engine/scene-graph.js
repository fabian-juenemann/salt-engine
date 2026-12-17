// JSON is the source of truth. This module owns no files, renderer, timer or history.
const maxOps=256,maxDepth=48,maxFields=8192,maxNodes=65536,maxText=2**21;
const maxPointer=4096,maxPaths=65536,maxEdges=16384;
const has=(x,key)=>Object.prototype.hasOwnProperty.call(x,key);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const safe=s=>s!=='__proto__'&&s!=='prototype'&&s!=='constructor';
const esc=s=>String(s).replaceAll('~','~0').replaceAll('/','~1');
const child=(p,k)=>p+'/'+esc(k);
const union=(a,b)=>new Set([...a,...b]);
const count=x=>Number.isSafeInteger(x)&&x>=0;

export class SceneGraphError extends Error{
  constructor(code,path,message,index=null){
    super((index===null?'':'Operation '+index+' ')+(path||'<root>')+': '+message);
    this.name='SceneGraphError';this.code=code;this.path=path;this.index=index
  }
  toJSON(){
    const {name,code,path,index,message}=this;
    return {name,code,path,index,message}
  }
}
function fail(code,p,why,i){throw new SceneGraphError(code,p,why,i)}

// No getters, holes, inherited fields or implicit toJSON coercions. Arrays
// enumerate their own indices in ascending order, then their length.
function keys(x,p,i=null){
  if(!x||typeof x!=='object')fail('data',p,'expected JSON data',i);
  const array=Array.isArray(x),proto=Object.getPrototypeOf(x);
  if(array?proto!==Array.prototype:proto!==Object.prototype&&proto!==null)
    fail('data',p,'use a plain object or array',i);
  if(array&&x.length>maxFields)fail('limit',p,'too many array entries',i);
  const list=Reflect.ownKeys(x);
  if(array&&(list.length!==x.length+1||list.pop()!=='length'))
    fail('data',p,'use a dense array without extra properties',i);
  if(list.length>maxFields)fail('limit',p,'too many object fields',i);
  for(let n=0;n<list.length;n++){
    const k=list[n];
    if(typeof k!=='string'||array&&k!==String(n))fail('data',p,'expected ordinary JSON keys',i);
    if(k.length>256)fail('limit',p,'key exceeds 256 characters',i);
    if(!safe(k))fail('path',child(p,k),'reserved key',i);
    const d=Object.getOwnPropertyDescriptor(x,k);
    if(!d.enumerable||!has(d,'value'))fail('data',child(p,k),'use an enumerable data field',i)
  }
  return list
}
function budget(){return {nodes:0,text:0,paths:0}}
function copy(x,p='',b=budget(),depth=0,i=null,mode='copy'){
  if(++b.nodes>maxNodes||depth>maxDepth)fail('limit',p,'JSON exceeds node or depth limit',i);
  if(x===null||typeof x==='boolean'||Number.isFinite(x))return x;
  if(typeof x==='number')fail('data',p,'expected a finite number',i);
  if(typeof x==='string'){
    if(x.length>65536||(b.text+=x.length)>maxText)fail('limit',p,'too much text',i);
    return x
  }
  const out=mode==='check'?x:Array.isArray(x)?[]:{};
  for(const k of keys(x,p,i)){
    if((b.text+=k.length)>maxText)fail('limit',child(p,k),'too much text in keys',i);
    const v=copy(x[k],child(p,k),b,depth+1,i,mode);
    if(out!==x)out[k]=v
  }
  return mode==='freeze'?Object.freeze(out):out
}
function snapshot(input,mode='copy',b=budget()){
  if(!object(input))fail('data','','expected a scene object');
  return copy(input,'',b,0,null,mode)
}
function settings(o,allowed){
  if(!object(o))fail('data','','expected options');
  for(const k of keys(o,''))if(!allowed.includes(k))fail('data',child('',k),'unknown option');
  return o
}
function sync(result,code){
  if(typeof result?.then==='function'){
    Promise.resolve(result).catch(()=>{});
    fail(code,'','expected a synchronous callback')
  }
}
function same(x,y){
  if(x===y)return true;
  if(!x||!y||typeof x!=='object'||typeof y!=='object'||Array.isArray(x)!==Array.isArray(y))return false;
  const fields=Object.keys(x);
  if(fields.length!==Object.keys(y).length)return false;
  for(const k of fields)if(!has(y,k)||!same(x[k],y[k]))return false;
  return true
}

function pointer(path,i){
  if(typeof path!=='string'||path.length>maxPointer)
    fail('path','','expected a JSON Pointer of at most '+maxPointer+' characters',i);
  if(!path)return [];
  if(!path.startsWith('/'))fail('path',path,'start the pointer with /',i);
  const tokens=path.slice(1).split('/');
  if(tokens.length>maxDepth)fail('limit',path,'pointer is too deep',i);
  return tokens.map(s=>{
    if(/~(?![01])/.test(s))fail('path',path,'escape ~ as ~0 and / as ~1',i);
    const k=s.replaceAll('~1','/').replaceAll('~0','~');
    if(k.length>256||!safe(k))fail('path',path,'reserved or oversized path token',i);
    return k
  })
}
function address(parent,k,path,i,insert){
  if(Array.isArray(parent)){
    if(insert&&k==='-')return parent.length;
    if(!/^(?:0|[1-9]\d*)$/.test(k))fail('path',path,'use an array index without leading zeros',i);
    if(+k>=parent.length+Number(insert))fail('path',path,'array index out of bounds',i);
    return +k
  }
  if(!object(parent))fail('path',path,'cannot descend into a scalar',i);
  if(!insert&&!has(parent,k))fail('path',path,'no own field '+JSON.stringify(k)+'. Add it first',i);
  return k
}
// RFC 7396 semantics inside an existing object. A literal null can still be
// assigned with add or replace.
function merge(target,delta){
  for(const [k,v] of Object.entries(delta)){
    if(v===null)delete target[k];
    else if(object(v)){
      if(!has(target,k)||!object(target[k]))target[k]={};
      merge(target[k],v)
    }else target[k]=v
  }
}
function apply(root,op,i,b){
  if(!object(op))fail('operation','','expected an operation object',i);
  const names=keys(op,'',i);
  if(!has(op,'op')||!has(op,'path'))fail('operation','','expected op and path',i);
  const {path,op:kind}=op,tokens=pointer(path,i);
  if((b.paths+=path.length)>maxPaths)fail('limit',path,'too much pointer text',i);
  if(!['add','replace','remove','test','merge'].includes(kind))
    fail('operation',path,'use add, replace, remove, test or merge',i);
  const remove=kind==='remove',add=kind==='add';
  if(names.some(k=>!['op','path','value'].includes(k))||has(op,'value')===remove)
    fail('operation',path,remove?'remove takes only op and path':'supply exactly op, path and value',i);
  const value=remove?undefined:copy(op.value,path,b,tokens.length,i);
  let parent=root,k,old=root;
  if(tokens.length){
    for(let n=0;n<tokens.length-1;n++)
      parent=parent[address(parent,tokens[n],path,i,false)];
    k=address(parent,tokens.at(-1),path,i,add);
    if(!add)old=parent[k]
  }
  if(kind==='test'){
    if(!same(old,value))fail('test',path,'value differs. Read the current scene and retry',i)
    return root
  }
  if(b.edits)mark(b,tokens);
  if(kind==='merge'){
    if(!object(old)||!object(value))fail('operation',path,'merge requires an existing object and an object value',i);
    b.review=true;merge(old,value)
  }else if(!tokens.length){
    if(remove||!object(value))fail('operation',path,'the scene root must stay an object',i);
    return value
  }else if(Array.isArray(parent)&&(add||remove)){
    if(add){
      if(parent.length>=maxFields)fail('limit',path,'too many array entries',i);
      parent.splice(k,0,value)
    }else parent.splice(k,1)
  }else if(remove)delete parent[k];
  else{
    // Inverting a rename can reinsert the old key before removing the new one.
    if(add&&!has(parent,k)&&Object.keys(parent).length>=maxFields)b.review=true;
    parent[k]=value
  }
  return root
}

// Compare the two endpoints once. Undo never stores every intermediate
// version of a large edited branch. Long inverse patches collapse to one
// root replacement that fits the same input budget as the original.
function delta(before,after,edits){
  let paths=0,large=false;
  const ops=[];
  function emit(op,path,value){
    if(ops.length>=maxOps||path.length>maxPointer||(paths+=path.length)>maxPaths){large=true;return}
    ops.push(op==='remove'?{op,path}:{op,path,value})
  }
  function visit(a,b,p){
    if(large||a===b)return;
    if(Array.isArray(a)&&Array.isArray(b)){
      let i=0,end=a.length,old=b.length;
      while(i<end&&i<old&&same(a[i],b[i]))i++;
      while(end>i&&old>i&&same(a[end-1],b[old-1])){end--;old--}
      for(;i<Math.min(end,old)&&!large;i++)visit(a[i],b[i],child(p,i));
      for(let n=old-1;n>=end&&!large;n--)emit('remove',child(p,n));
      for(;i<end&&!large;i++)emit('add',child(p,i),a[i]);
      return
    }
    if(object(a)&&object(b)){
      for(const k of Object.keys(b))if(!has(a,k))emit('remove',child(p,k));
      for(const k of Object.keys(a)){
        if(large)return;
        if(!has(b,k))emit('add',child(p,k),a[k]);
        else visit(a[k],b[k],child(p,k))
      }
    }else emit('replace',p,a)
  }
  const changed=[];
  function compare(a,b,k,p){
    if(large||!has(a,k)&&!has(b,k))return;
    if(!has(a,k))emit('remove',p);
    else if(!has(b,k))emit('add',p,a[k]);
    else visit(a[k],b[k],p)
  }
  const touched=edits??Array.from(union(Object.keys(before),Object.keys(after)),k=>[k,null]);
  for(const [section,ids] of touched){
    const a=has(before,section)?before[section]:undefined,b=has(after,section)?after[section]:undefined;
    const base=esc(section);
    if(ids&&object(a)&&object(b)){
      for(const key of ids){
        if(has(a,key)===has(b,key)&&(!has(a,key)||same(a[key],b[key])))continue;
        const id=child(base,key);
        changed.push(id);
        compare(a,b,key,'/'+id)
      }
    }else if(!same(a,b)){
      const start=changed.length,left=members(before,section),right=members(after,section);
      for(const id of union(left.keys(),right.keys())){
        const x=left.get(id),y=right.get(id);
        if(!x||!y||x.path!==y.path||!same(x.value,y.value))changed.push(id)
      }
      if(start===changed.length)changed.push(base);
      compare(before,after,section,'/'+base)
    }
  }
  if(large)return {changed:changed.sort(),inverse:[{op:'replace',path:'',value:copy(before)}]};
  for(const op of ops)if(has(op,'value'))op.value=copy(op.value);
  return {changed:changed.sort(),inverse:ops}
}

const tables=['objects','lights','assets','materials'];
const lists=['sounds','shots','events','tracks'];
function members(scene,k){
  const rows=new Map(),base=esc(k);
  if(!has(scene,k))return rows;
  const section=scene[k];
  function put(id,path,value){
    if(rows.has(id))fail('id',path+'/id','duplicate or ambiguous node '+id);
    rows.set(id,{id,path,value,section:k})
  }
  if(tables.includes(k)&&object(section)){
    for(const key of Object.keys(section)){
      const id=child(base,key);
      put(id,'/'+id,section[key])
    }
  }else if(lists.includes(k)&&Array.isArray(section)){
    for(const [i,v] of section.entries()){
      const path='/'+base+'/'+i,name=object(v)&&has(v,'id')?v.id:undefined;
      if(name!==undefined&&(typeof name!=='string'||!name.length||name.length>256))
        fail('id',path+'/id','expected a nonempty string of up to 256 characters');
      put(child(base,name??i),path,v)
    }
  }else put(base||'/','/'+base,section);
  return rows
}
// Keyed collections can compare just the touched records. Arrays need
// their enclosing section because insertions can shift every pointer.
function mark(b,tokens){
  const [section,id]=tokens;
  if(!tokens.length)b.edits=null;
  else if(tokens.length===1||!tables.includes(section))b.edits.set(section,null);
  else{
    if(!b.edits.has(section))b.edits.set(section,new Set());
    b.edits.get(section)?.add(id)
  }
}

export function patchScene(scene,operations,options={}){
  const {revision=0,expectedRevision,validate}=settings(options,['revision','expectedRevision','validate']);
  if(!count(revision)||expectedRevision!==undefined&&!count(expectedRevision))
    fail('revision','','use nonnegative safe integer revisions');
  if(expectedRevision!==undefined&&revision!==expectedRevision)
    fail('revision','','expected revision '+expectedRevision+', found '+revision+'. Read the current scene and retry');
  if(validate!==undefined&&typeof validate!=='function')fail('validation','','expected a validation function');
  if(!Array.isArray(operations))fail('operation','','expected an array of operations');
  if(operations.length>maxOps)fail('limit','','at most '+maxOps+' operations');
  keys(operations,'');
  const base=budget(),b={...budget(),edits:new Map()};
  let draft=snapshot(scene,'copy',base);
  for(let i=0;i<operations.length;i++)draft=apply(draft,operations[i],i,b);
  const wrote=b.edits?.size!==0;
  // Ordinary edits only remove previous nodes or install checked values.
  // Reserve path text and four digits for an inserted array index. Scan a
  // second time on merge, near a limit, or to isolate a domain validator.
  if(validate){
    const result=validate(snapshot(draft,'freeze'));
    sync(result,'validation');
    if(result===false)fail('validation','','the final scene failed validation')
  }else if(wrote&&(b.review||base.nodes+b.nodes>maxNodes||
      base.text+b.text+b.paths+operations.length*4>maxText))snapshot(draft,'check');
  if(!wrote)return {scene:draft,revision,changed:[],inverse:[]};
  const {changed,inverse}=delta(scene,draft,b.edits);
  if(inverse.length&&revision===Number.MAX_SAFE_INTEGER)fail('revision','','revision would overflow');
  return {scene:inverse.length?draft:snapshot(scene),revision:revision+Number(!!inverse.length),changed,inverse}
}

// Explicit fields only. An artist's string label, GLB material selector or
// comment that happens to match a catalog key creates no dependency.
const mapNames=['map','normalMap','aoMap','roughnessMap','metalnessMap','emissiveMap','orm'];
function* rows(scene){
  for(const key of Object.keys(scene))yield* members(scene,key).values()
}
function collect(scene,add,declared){
  const local=(kind,x)=>child(kind,x);
  const target=x=>local(has(scene.lights??{},x)&&!has(scene.objects??{},x)?'lights':'objects',x);
  const resource=(kind,x)=>x.includes('/')&&!has(scene[kind]??{},x)?x:local(kind,x);
  const surface=x=>x.startsWith('#')?null:resource('materials',x);
  for(const {section,id,path,value} of rows(scene)){
    declared?.add(id);
    if(!tables.includes(section)&&!lists.includes(section)&&section!=='camera'&&section!=='environment')continue;
    const palette=section==='assets'&&object(value?.materials)?value.materials:{};
    function scan(v,p,edit=false){
      if(!object(v))return;
      for(const k of Object.keys(v)){
        const x=v[k];
        if(typeof x==='string'&&x){
          let to;
          if(mapNames.includes(k))to=surface(x);
          else if(edit)continue;
          else if((k==='material'&&!has(palette,x))||k==='texture'||k==='source')to=surface(x);
          else if(k==='model')to=x;
          // Custom players may declare MOT1 dependencies. A GLB clip name
          // remains a model-local selector, even if it looks like a key.
          else if(k==='motion'&&/^motion\/[a-z][a-z0-9-]{0,62}$/.test(x))to=x;
          else if(k==='asset')to=local('assets',x);
          else if(k==='parent')to=local('objects',x);
          else if(['follow','target','look'].includes(k))to=target(x);
          else if(k==='sound')to=resource('sounds',x);
          else if(k==='shot')to=local('shots',x);
          if(to)add(id,to,child(p,k))
        }else if(!edit&&Array.isArray(x)&&['parts','actions','layers','edits','keys'].includes(k)){
          for(let i=0;i<x.length;i++)scan(x[i],p+'/'+k+'/'+i,k==='edits')
        }else if(!edit&&k==='materials'&&object(x)){
          for(const [name,m] of Object.entries(x)){
            const at=child(p+'/materials',name);
            if(typeof m==='string'&&m.startsWith('material/'))add(id,m,at);
            else scan(m,at)
          }
        }
      }
    }
    if(typeof value==='string'&&(section==='sounds'||section==='materials')&&value.includes('/'))
      add(id,value,path);
    else scan(value,path)
  }
}

export function gatherScene(scene,add){
  if(typeof add!=='function')fail('gather','','expected an edge callback');
  collect(snapshot(scene),add)
}

function identifier(id,p=''){
  if(typeof id!=='string'||!id||id.length>1024)fail('id',p,'expected an ID of 1 to 1024 characters')
}
function page(o,extra=''){
  const {offset=0,limit=maxNodes+2*maxEdges}=settings(o,extra?['offset','limit',extra]:['offset','limit']);
  if(!count(offset)||!count(limit))fail('query','','limit and offset must be nonnegative safe integers');
  return [offset,offset+limit]
}
function link(map,id,edge){
  let list=map.get(id);
  if(!list)map.set(id,list=[]);
  list.push(edge)
}
const cmp=(a,b)=>a===b?0:a<b?-1:1;
function queries(ids,edges){
  const declared=ids.size,forward=new Map(),reverse=new Map();
  edges.sort((a,b)=>cmp(a.from,b.from)||cmp(a.to,b.to)||cmp(a.path,b.path));
  let n=0;
  for(const edge of edges){
    const {from,to,path}=edge,prev=edges[n-1];
    if(prev&&prev.from===from&&prev.to===to&&prev.path===path)continue;
    edges[n++]=edge;
    ids.add(from);ids.add(to);
    link(forward,from,edge);link(reverse,to,edge)
  }
  edges.length=n;
  const names=[...ids].sort();
  function walk(id,o,adj,side){
    identifier(id);
    const [start,end]=page(o,'transitive');
    if(o.transitive!==undefined&&typeof o.transitive!=='boolean')fail('query','','transitive must be a boolean');
    const seen=new Set([id]),result=[];
    let level=[id];
    while(level.length&&result.length<end){
      const next=[];
      for(const v of level)for(const edge of adj.get(v)??[]){
        const other=edge[side];
        if(!seen.has(other)){seen.add(other);next.push(other)}
      }
      next.sort();
      for(const v of next)result.push(v);
      if(!o.transitive)break;
      level=next
    }
    return result.slice(start,end)
  }
  return {
    usedBy:(id,o={})=>walk(id,o,reverse,'from'),
    uses:(id,o={})=>walk(id,o,forward,'to'),
    refs(id,o={}){
      const range=page(o,'direction');
      if(o.direction!==undefined&&!['in','out'].includes(o.direction))fail('query','','direction must be in or out');
      if(id!==undefined)identifier(id);
      const list=id===undefined?edges:(o.direction==='out'?forward:reverse).get(id)??[];
      return list.slice(...range).map(edge=>({...edge}))
    },
    ids:(o={})=>names.slice(...page(o)),
    stats:()=>({declared,nodes:names.length,edges:edges.length})
  }
}

export function indexScene(scene,options={}){
  const {gather=gatherScene}=settings(options,['gather']);
  if(typeof gather!=='function')fail('gather','','expected a gather function');
  const custom=gather!==gatherScene,ids=new Set(),edges=[];
  const input=snapshot(scene,custom?'freeze':'check');
  let chars=0,open=true;
  function add(from,to,path){
    if(!open)fail('gather','','add is only valid during gather');
    if(custom){
      let node=input;
      for(const key of pointer(path))node=node[address(node,key,path,null,false)]
    }else if(path.length>maxPointer)fail('limit','','reference pointer is too long');
    identifier(from,path);identifier(to,path);
    if(edges.length>=maxEdges||(chars+=from.length+to.length+path.length)>maxText)
      fail('limit',path,'too many references or too much reference text');
    edges.push({from,to,path})
  }
  try{
    if(!custom)collect(input,add,ids);
    else{
      for(const row of rows(input))ids.add(row.id);
      sync(gather(input,add),'gather')
    }
  }finally{open=false}
  return queries(ids,edges)
}
