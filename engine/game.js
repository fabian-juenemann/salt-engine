function name(k){
  if(typeof k!=='string'||!k.trim())throw TypeError('Expected a nonempty name');
  return k
}
function protect(game,id,phase,fn){
  try{
    const pending=typeof fn==='function'?fn():fn.dispose();
    if(pending?.then)Promise.resolve(pending).catch(error=>game._report(error,id,phase))
  }catch(error){game._report(error,id,phase)}
}

// A scope spans asynchronous preparation, active play and the final abort.
// A late loader can still register its resources, which are released immediately.
class Scope{
  constructor(game,id,params,signal){
    this.game=game;this.id=id;this.closed=false;
    this.result=new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject});
    const scope=this;
    this.context={id,game,params,state:game.state,time:0,get signal(){return scope.signal},
      get active(){return game._live===scope},own:value=>scope.own(value)};
    if(signal){
      const abort=()=>{if(game._next===this)game.cancel()};
      signal.addEventListener('abort',abort,{once:true});
      this.unwatch=()=>{signal.removeEventListener('abort',abort);this.unwatch=null}
    }
  }
  get signal(){
    if(!this.controller){
      this.controller=new AbortController();
      if(this.closed)this.controller.abort()
    }
    return this.controller.signal
  }
  own(value){
    if(this.seen?.has(value))return value;
    if(typeof value!=='function'&&typeof value?.dispose!=='function')throw TypeError('Expected a cleanup function or disposable');
    (this.seen??=new WeakSet()).add(value);
    if(this.closed)protect(this.game,this.id,'dispose',value);
    else (this.owned??=[]).push(value);
    return value
  }
  close(){
    if(this.closed)return;
    this.closed=true;this.unwatch?.();this.resolve(false);this.controller?.abort();
    while(this.owned?.length)protect(this.game,this.id,'dispose',this.owned.pop());
    // A loader may keep its context after close. Retain the weak deduplication
    // set and signal identity for late ownership, release the scene itself.
    this.owned=this.scene=null
  }
}

export class Game{
  constructor(scenes={}, {state,onChange,onError,paused=false}={}){
    this._scenes=new Map();this._shown=this._live=this._next=null;
    this.state=state;this.onChange=onChange;this.onError=onError;this.error=null;
    this.disposed=this._updating=false;this.paused=!!paused;
    for(const [id,create] of Object.entries(scenes))this.add(id,create)
  }
  get id(){return this._live?.id??null}
  get pending(){return this._next?.id??null}
  get scene(){return this._live?.scene??null}
  get time(){return this._live?.context.time??0}
  add(id,create){
    if(this.disposed)throw Error('Disposed game');
    if(typeof create!=='function')throw TypeError('Expected a scene factory');
    if(this._scenes.has(name(id)))throw Error('Duplicate scene '+id);
    this._scenes.set(id,create);return this
  }
  _report(error,id,phase){
    this.error=error;
    try{
      const report=this.onError?.(error,id,phase);
      if(report?.then)Promise.resolve(report).catch(failure=>{this.error=failure})
    }catch(failure){this.error=failure}
  }
  go(id,params,{signal}={}){
    if(this.disposed||signal?.aborted)return Promise.resolve(false);
    const create=this._scenes.get(id);
    if(!create)return Promise.reject(Error('Unknown scene '+id));
    const previous=this._next,next=new Scope(this,id,params,signal);
    // Publish first. A previous abort handler may itself call go(), stop() or dispose().
    this._next=next;previous?.close();
    if(this._next===next)this._prepare(next,create);
    return next.result
  }
  async _prepare(next,create){
    const c=next.context;
    try{
      const scene=await create(c);
      if(scene?.dispose)next.own(scene);
      if(next.closed)return;
      if(!scene||typeof scene!=='object')throw TypeError('Expected a scene object');
      for(const key of ['enter','update','pause','dispose'])
        if(scene[key]!==undefined&&typeof scene[key]!=='function')throw TypeError('Invalid scene hook '+key);
      if(next.closed)return;
      next.scene=scene;
      if(scene.enter)await scene.enter(c);
      if(next.closed)return;
      next.unwatch?.()
    }catch(error){
      if(next.closed)return;
      this._next=null;next.reject(error);next.close();
      this._report(error,c.id,'prepare');return
    }
    const previous=this._live;
    this._next=null;this._live=next;
    previous?.close();
    if(this._live===next&&this.paused&&!next.paused)this._notifyPause(next);
    if(this._live===next){
      this._shown=next.id;
      protect(this,next.id,'change',()=>this.onChange?.(next.scene,c))
    }
    next.resolve(this._live===next)
  }
  cancel(){
    const next=this._next;
    this._next=null;next?.close();return !!next
  }
  update(dt){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected nonnegative elapsed seconds');
    const live=this._live;
    if(!live||this.paused||this._updating)return false;
    this._updating=true;
    try{
      live.context.time+=dt;
      const task=live.scene.update?.(dt,live.context);
      if(task?.then)Promise.resolve(task).catch(error=>this._report(error,live.id,'update'));
      return true
    }
    catch(error){this._report(error,live.id,'update');throw error}
    finally{this._updating=false}
  }
  _notifyPause(live){
    // The retiring scene may have already notified its successor during close().
    live.paused=this.paused;
    protect(this,live.id,'pause',()=>live.scene.pause?.(live.paused,live.context))
  }
  pause(flag=true){
    flag=!!flag;
    if(this.disposed||flag===this.paused)return this;
    this.paused=flag;
    if(this._live)this._notifyPause(this._live);
    return this
  }
  stop(){
    const next=this._next,live=this._live;
    this._next=this._live=null;
    next?.close();live?.close();
    // A pause or disposal hook can stop the incoming scene before publication.
    // Detach only a scene previously published to the rendering host.
    if(this._shown!==null&&!this._live){
      const id=this._shown;this._shown=null;
      protect(this,id,'change',()=>this.onChange?.(null,null))
    }
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this._scenes.clear();this.stop();this.onChange=undefined
  }
}

// A mutable draft only opens branches visited by the edit. The private tables
// distinguish these views and our trusted frozen copies from user input.
const frozen=new WeakSet(),views=new WeakMap();
function draft(base,notify){
  const copy=Array.isArray(base)?base.slice():{...base};
  const state={base,copy,changed:false};
  function mark(){
    if(!state.changed){state.changed=true;notify?.()}
  }
  const proxy=new Proxy(copy,{
    get(target,key,receiver){
      const value=Reflect.get(target,key,receiver);
      if(frozen.has(value)&&Object.getOwnPropertyDescriptor(target,key)?.writable)
        return target[key]=draft(value,mark);
      return value
    },
    defineProperty(t,k,d){mark();return Reflect.defineProperty(t,k,d)},
    deleteProperty(t,k){mark();return Reflect.deleteProperty(t,k)},
    setPrototypeOf(t,p){mark();return Reflect.setPrototypeOf(t,p)}
  });
  views.set(proxy,state);return proxy
}
function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
  const list=Array.isArray(a);
  if(list!==Array.isArray(b))return false;
  if(list){
    if(a.length!==b.length)return false;
    for(let i=0;i<a.length;i++)if(!same(a[i],b[i]))return false
  }else{
    const keys=Object.keys(a),other=Object.keys(b);
    if(keys.length!==other.length)return false;
    for(let i=0;i<keys.length;i++){
      const k=keys[i];
      if(k!==other[i]||!same(a[k],b[k]))return false
    }
  }
  return true
}

// Validate on the way in. Reject silent JSON changes such as NaN to null,
// dropped properties, sparse arrays, accessors and implicit class conversions.
function record(x){
  if(!x||typeof x!=='object')return false;
  const proto=Object.getPrototypeOf(x);
  return proto===Object.prototype||proto===null
}
function snapshot(x,ancestors=new Set()){
  if(x===null||typeof x==='string'||typeof x==='boolean'||Number.isFinite(x))return x===0?0:x;
  if(frozen.has(x))return x;
  const view=views.get(x);
  if(view){
    if(!view.changed)return view.base;
    x=view.copy
  }
  const list=Array.isArray(x);
  if(!list&&!record(x)||ancestors.has(x))throw TypeError('Expected acyclic JSON data');
  ancestors.add(x);
  const out=list?[]:{};
  for(const key of Reflect.ownKeys(x)){
    if(list&&key==='length')continue;
    const desc=Object.getOwnPropertyDescriptor(x,key);
    if(typeof key!=='string'||key==='__proto__'||!desc.enumerable||!Object.hasOwn(desc,'value')||
       list&&key!==String(out.length))throw TypeError('Invalid JSON property');
    out[key]=snapshot(desc.value,ancestors)
  }
  if(list&&out.length!==x.length)throw TypeError('Sparse array');
  ancestors.delete(x);frozen.add(out);return Object.freeze(out)
}
function sync(value){
  if(typeof value?.then==='function'){
    Promise.resolve(value).catch(()=>{});
    throw TypeError('World state callbacks must be synchronous')
  }
  return value
}

export class WorldState{
  constructor({key,schema=key,version=1,initial,validate,migrate,storage}){
    if(!Number.isSafeInteger(version)||version<1)throw RangeError('Expected a positive save version');
    if(validate!==undefined&&typeof validate!=='function'||migrate!==undefined&&typeof migrate!=='function')
      throw TypeError('Expected synchronous schema functions');
    this.key=name(key);this.schema=name(schema);this.version=version;
    this._validate=validate;this._migrate=migrate;this._storage=storage;
    this._base=this._data=this._initial=this._pack(initial);this._known=null;
    this._busy=false;this.revision=0;this.error=null;this._listeners=new Set();this._events=[]
  }
  get value(){return this._data}
  get dirty(){return this._dirty??=!same(this._data,this._base)}
  _pack(data){
    if(!record(data))throw TypeError('Expected a world object');
    const value=snapshot(data);
    if(this._validate&&sync(this._validate(value))!==true)throw TypeError('Invalid world data');
    return value
  }
  _begin(){
    if(this._busy)throw Error('Nested world edit');
    this._busy=true;this.error=null
  }
  _publish(data){
    if(same(data,this._data))return false;
    const previous=this.value;
    this._data=data;this._dirty=undefined;this.revision++;
    if(!this._listeners.size)return true;
    const events=this._events;
    events.push({value:this.value,previous,revision:this.revision,listeners:[...this._listeners]});
    if(events.length>1)return true;
    // A listener can commit another edit. Deliver it after the current revision.
    for(let i=0;i<events.length;i++){
      const e=events[i];
      for(const listener of e.listeners)if(this._listeners.has(listener)){
        try{sync(listener(e.value,e.previous,e.revision))}catch(error){this.error=error}
      }
    }
    events.length=0;return true
  }
  subscribe(listener){
    if(typeof listener!=='function')throw TypeError('Expected a state listener');
    this._listeners.add(listener);return ()=>this._listeners.delete(listener)
  }
  change(edit){
    this._begin();
    let next;
    try{
      const view=draft(this._data);
      sync(edit(view));next=this._pack(view)
    }finally{this._busy=false}
    return this._publish(next)
  }
  reset(){
    this._begin();this._busy=false;
    return this._publish(this._initial)
  }
  _store(){return this._storage===undefined?globalThis.localStorage:this._storage}
  load(){
    this._begin();
    let next,migrated;
    try{
      let raw;
      try{raw=this._store().getItem(this.key)}
      catch(error){this.error=error;return 'unavailable'}
      this._known=null;
      if(raw===null)return 'missing';
      let file;
      try{file=JSON.parse(raw)}
      catch(error){this.error=error;return 'corrupt'}
      if(!record(file)||typeof file.schema!=='string'||!Number.isSafeInteger(file.version)||file.version<1||!record(file.data))
        return 'corrupt';
      if(file.schema!==this.schema)return 'schema';
      migrated=file.version!==this.version;
      if(migrated&&(file.version>this.version||!this._migrate))return 'version';
      try{
        const data=migrated?sync(this._migrate(snapshot(file.data),file.version,this.version)):file.data;
        next=this._pack(data)
      }catch(error){this.error=error;return 'invalid'}
      this._known=raw;this._base=migrated?null:next;this._dirty=migrated
    }finally{this._busy=false}
    this._publish(next);return migrated?'migrated':'loaded'
  }
  save({overwrite=false}={}){
    this._begin();
    try{
      const store=this._store();
      if(!overwrite&&store.getItem(this.key)!==this._known)return 'conflict';
      const text=JSON.stringify({schema:this.schema,version:this.version,data:this.value});
      store.setItem(this.key,text);this._known=text;this._base=this._data;this._dirty=false;return 'saved'
    }catch(error){
      this.error=error;
      return error?.name==='QuotaExceededError'?'quota':'unavailable'
    }finally{this._busy=false}
  }
}
