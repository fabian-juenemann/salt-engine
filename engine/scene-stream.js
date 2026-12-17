// One displayed scene and one incoming scene. Share resources by acquiring
// pool leases in each loader. A canceled loader settles before its successor
// starts so that rapid seeks never fan out into unbounded concurrent builds.
const lost=()=>new DOMException('New scene requested','AbortError');
function disposeAll(list){
 let error;
 for(let i=list.length-1;i>=0;i--){
   try{list[i]()}catch(e){error??=e}
 }
 list.length=0;
 if(error)throw error
}
export class SceneStream{
 constructor(load){
   if(typeof load!=='function')throw TypeError('Expected a scene factory');
   this._load=load;
   this._tail=Promise.resolve();this._active=this._next=null;
   this.disposed=false;this.starts=this.exits=this.canceled=0;this._loadMS=0
 }
 get current(){return this._active?.value}
 get incoming(){return this._next?.value}
 get key(){return this._active?.key}
 get pending(){return this._next?.key}
 get prepared(){return !!this._next?.value}
 // Deadline work may need to start before optional streaming reopens.
 // Learn from successful loads only. Recover gradually after a slow section.
 leadMS(minimum=1300,maximum=10400){
   if(!(Number.isFinite(minimum)&&Number.isFinite(maximum)&&minimum>=0&&maximum>=minimum))
     throw RangeError('Expected ordered preparation bounds');
   return Math.min(maximum,Math.max(minimum,Math.ceil(this._loadMS*1.38+300)))
 }
 _retire(row){
   if(!row||row.closed)return;
   row.closed=true;
   if(!row.value)this.canceled++;
   row.ctrl.abort(lost());
   if(row.settled)disposeAll(row.end);
   this.exits++
 }
 _stopNext(){
   const row=this._next;this._next=null;this._retire(row)
 }
 prepare(key){
   if(this.disposed)return Promise.reject(lost());
   if(!(typeof key==='string'&&key||Number.isSafeInteger(key)))throw TypeError('Expected a scene key');
   if(this._active?.key===key)return this._active.ready;
   if(this._next?.key===key)return this._next.ready;
   this._stopNext();
   const row=this._next={key,ctrl:new AbortController(),end:[]},signal=row.ctrl.signal;
   function own(value){
     if(!value||typeof value.dispose!=='function'&&typeof value.release!=='function')
       throw TypeError('Expected an owned disposable or lease');
     const stop=()=>value.release?value.release():value.dispose();
     if(row.closed&&row.settled)stop();else row.end.push(stop);
     return value
   }
   row.ready=this._tail.then(async()=>{
     try{
       signal.throwIfAborted();this.starts++;
       const at=performance.now(),value=await this._load(key,{signal,own});
       if(!value||typeof value!=='object')throw TypeError('Scene loader must return an object');
       if(value.dispose)row.end.push(()=>value.dispose());
       signal.throwIfAborted();
       this._loadMS=Math.max(this._loadMS*.83,performance.now()-at);
       row.value=value;
       return value
     }finally{
       row.settled=true;
       if(!row.value){
         if(this._next===row)this._next=null;
         this._retire(row);disposeAll(row.end)
       }
     }
   });
   this._tail=row.ready.then(()=>{},()=>{});
   return row.ready
 }
 // No promise or additional task on a warm transition. Incoming resources
 // are already present when the previous generation releases its leases.
 activate(key){
   if(this.disposed||key==null)return false;
   if(this._active?.key===key)return true;
   if(!this.prepared||this._next.key!==key)return false;
   const old=this._active;this._active=this._next;this._next=null;
   this._retire(old);
   return true
 }
 cancel(){this._stopNext()}
 report(){return {key:this.key,pending:this.pending,prepared:this.prepared,disposed:this.disposed,
   starts:this.starts,canceled:this.canceled,exits:this.exits}}
 dispose(){
   if(!this.disposed){
     this.disposed=true;
     const a=this._active;this._active=null;
     try{this._stopNext()}finally{this._retire(a)}
   }
   return this._tail
 }
}
