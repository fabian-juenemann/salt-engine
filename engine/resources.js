import {Group,Vector3,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking} from 'three';
import {MiB,clamp,smooth} from './math.js';
import {View,tiers,fadeMaterial} from './visibility.js';
import {AssetPool,BudgetError,disposeTree,memoryOf} from './lifetime.js';
export {View,InstanceField} from './visibility.js';
export {AssetPool,BudgetError,disposeTree,memoryOf,textureBytes,warmResources} from './lifetime.js';

const byPriority=(a,b)=>b.priority-a.priority||a.id-b.id;
const defaults={};
const abortError=()=>new DOMException('Released','AbortError');
const validSize=x=>Number.isFinite(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER;
let depth,distance;
function prepareFade(object){
  const u={value:1},clones=new Map(),swaps=[];
  const one=m=>{
    let clone=clones.get(m);
    if(!clone)clones.set(m,clone=fadeMaterial(m,null,false,u));
    return clone
  };
  function dispose(){
    for(const [o,material,depth,distance] of swaps){
      o.material=material;o.customDepthMaterial=depth;o.customDistanceMaterial=distance
    }
    let error;
    for(const m of clones.values())try{m.dispose()}catch(e){error??=e}
    if(error)throw error
  }
  try{
    object.traverse(o=>{
      if(!(o.isMesh||o.isLine||o.isPoints||o.isSprite)||!o.material)return;
      const src=o.material;
      swaps.push([o,src,o.customDepthMaterial,o.customDistanceMaterial]);
      o.material=Array.isArray(src)?src.map(one):one(src);
      if(o.castShadow){
        o.customDepthMaterial=one(o.customDepthMaterial||(depth??=new MeshDepthMaterial({depthPacking:RGBADepthPacking})));
        o.customDistanceMaterial=one(o.customDistanceMaterial||(distance??=new MeshDistanceMaterial()))
      }
    })
  }catch(e){dispose();throw e}
  return {u,dispose}
}

/*!
 * Adapted from https://github.com/ThreeNativeHQ/threenative-engine/blob/2b4d6cc959341e47c5e3cbe12953274723ae3398/packages/core/src/world-load-limiter.ts
 * MIT License
 * Copyright (c) 2026 Joao Paulo Furtado
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// One admission pump for visible, margin and future-camera work. A request
// consumes a slot through sizing, GPU preparation and even late cancellation.
// Each non-proxy root is privately owned by one cell level.
export class StreamWorld{
  constructor({parent=new Group(),bytes=64*MiB,parallel=2,perFrame=2,minPixels=2,margin=1.35,
    fade=.26,strict=true,dispose=disposeTree,onError,upgradeReserve=.12,maxIdleBytes=bytes,
    prepare,retryFrames=90,hysteresis=.12}={}){
    this.group=parent;this.fades=new WeakMap();this.roots=new WeakMap();this.fade=Math.max(0,fade);
    this.pool=new AssetPool({bytes,strict,maxIdleBytes,dispose:o=>{
      const id=this.roots.get(o);
      this._restore(o,id);
      try{dispose(o)}catch(e){this._error(e,id)}
    }});
    this.parallel=Math.max(1,parallel|0);this.perFrame=Math.max(1,perFrame|0);this.minPixels=Math.max(0,minPixels);
    this.margin=Math.max(1,margin);this.h=clamp(hysteresis,0,.49);
    this.cells=[];this.view=new View();this.queue=[];this.onError=onError;this.prepare=prepare;
    this.closed=false;this.tick=0;this.time=0;this.blocked=0;this.upgradeReserve=clamp(upgradeReserve,0,.8);
    this.visible=this.uncovered=this.ready=this.failed=this.generation=this.canceled=0;
    this.anticipated=new Map();this.pinned=new Set();this.fading=new Set();this.failures=new WeakSet();
    this.retryFrames=Math.max(1,retryFrames|0);this.nextRetry=Infinity;
    this.layout=this.dirty=true;this.prefetchPlans=this.plans=this.scans=this.peakLoading=this.revision=0;
    this.jobs=[[],[],[],[]];this.lane=this.cursor=this.remaining=0
  }
  get loading(){return this.pool.pending}
  add(center,radius,levels,proxy){
    const x=center?.x,y=center?.y,z=center?.z;
    if(this.closed||!Number.isFinite(radius)||radius<=0||!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))throw Error('Invalid cell');
    if(proxy&&(!proxy.isObject3D||proxy===this.group||this.roots.has(proxy)))throw TypeError('Expected a unique Object3D proxy');
    const id=this.cells.length;
    const defs=tiers(levels).map((l,i)=>{
      const fixed=typeof l.bytes==='number';
      if(typeof l.load!=='function'||(l.bytes!=null&&!fixed&&typeof l.bytes!=='function')||
         (fixed&&!validSize(l.bytes))||!validSize(l.estimate??0)||!validSize(l.cost??0))throw TypeError('Cell needs load(signal) and a valid optional size');
      const cost=fixed?Math.ceil(l.bytes):l.cost??(l.estimate?Math.ceil(l.estimate):null);
      return {...l,cost,key:id+':'+i,retry:0,pins:0}
    });
    this.cells.push({id,center:new Vector3(x,y,z),radius,levels:defs,active:-1,desired:-1,mode:-1,target:-1,floor:0,priority:0,
      lease:null,next:null,incoming:-1,object:null,root:null,mask:null,out:null,transition:false,proxy,inView:false,status:0});
    if(proxy){proxy.visible=false;this.roots.set(proxy,id);this.group.add(proxy)}
    this.layout=true;return id
  }
  invalidate(){this.layout=true}
  _mask(obj){
    let mask=this.fades.get(obj);
    if(!mask)this.fades.set(obj,mask=prepareFade(obj));
    return mask
  }
  _restore(o,id){
    const mask=this.fades.get(o);
    this.roots.delete(o);this.fades.delete(o);
    try{mask?.dispose()}catch(e){this._error(e,id)}
  }
  _acquire(c,l,camera){
    const d=c.levels[l],prepare=d.prepare??this.prepare;
    const bytes=typeof d.bytes==='number'?d.bytes:o=>{
      const n=d.bytes?d.bytes(o):memoryOf(o).total;
      if(validSize(n))d.cost=Math.ceil(n);
      return n
    };
    const lease=this.pool.acquire(d.key,async signal=>{
      const o=await d.load(signal);
      if(!o?.isObject3D){o?.dispose?.();throw TypeError('Cell loader must return an Object3D')}
      if(this.roots.has(o)||o===this.group)throw TypeError('Each cell must own its own root');
      this.roots.set(o,c.id);return o
    },bytes,Math.max(d.cost??0,d.estimate??0),async(o,signal)=>{
      if(this.fade)this._mask(o);
      if(prepare)await prepare(o,{signal,id:c.id,level:l,camera})
    });
    this.revision++;this.peakLoading=Math.max(this.peakLoading,this.loading);return lease
  }
  _cancel(c){
    if(!c.next)return;
    const old=c.next;c.next=null;c.incoming=-1;this.canceled++;this.revision++;old.release()
  }
  _status(c){
    const status=!c.inView||c.mode<0?0:c.object?3:c.proxy?.visible?2:1;
    if(status===c.status)return;
    this.visible+=Number(status>0)-Number(c.status>0);
    this.ready+=Number(status===3)-Number(c.status===3);
    this.uncovered+=Number(status===1)-Number(c.status===1);c.status=status
  }
  _detach(c,root,lease,mask){
    try{
      if(root===c.proxy)root.visible=false;
      else root.removeFromParent()
    }catch(error){this._error(error,c.id)}finally{
      if(mask)mask.u.value=1;
      this.dirty=true;this.revision++;lease?.release()
    }
  }
  _finish(c){
    const out=c.out;
    c.transition=false;c.out=null;this.fading.delete(c);
    if(c.mask)c.mask.u.value=1;
    if(out)this._detach(c,out.object,out.lease,out.mask);
    this.dirty=true
  }
  _step(c,reset){
    const elapsed=this.time-c.begin;
    if(reset||elapsed<0||elapsed>=this.fade){
      this._finish(c);
      if(!reset&&c.mode<0&&c.root)this._hide(c,false);
      return
    }
    // An exactly representable fraction makes both independent shader uniforms
    // use exactly the same threshold on opposite sides of the dither.
    const t=Math.round(smooth(0,this.fade,elapsed)*65536)/65536;
    if(c.mask)c.mask.u.value=c.reverse?-t:t;
    if(c.out)c.out.mask.u.value=c.reverse?1-t:t-1
  }
  _swap(c,level,root,lease,instant=false){
    if(root===c.root)return;
    const prior=c.root,held=root&&c.out?.object===root?c.out:null;
    const arriving=root&&!this.cut&&this.tick>1;
    const animate=!!(this.fade&&c.inView&&!instant&&(prior||held||arriving));
    const reverse=animate&&(held||(!root&&c.transition&&!c.out));
    const mask=root&&this.fade?this._mask(root):null;
    if(held){lease=held.lease;level=held.level;c.out=null}
    else if(root&&root!==c.proxy)this.group.add(root);
    if(!reverse&&c.transition)this._finish(c);
    if(animate){
      c.out=prior?{level:c.active,lease:c.lease,object:prior,mask:c.mask}:null;
      c.begin=reverse?this.time-this.fade+(this.time-c.begin):this.time;
      c.reverse=!!reverse&&!c.reverse;c.transition=true;this.fading.add(c)
    }else if(prior)this._detach(c,prior,c.lease,c.mask);
    c.root=root;c.object=level<0?null:root;c.mask=mask;c.active=level;c.lease=lease;
    if(root)root.visible=c.inView;
    if(animate)this._step(c,false);else if(mask)mask.u.value=1;
    this.generation++;this._status(c)
  }
  _hide(c,instant=true){
    this._cancel(c);
    if(instant&&c.transition)this._finish(c);
    // Let two changing silhouettes finish before fading the result to empty.
    if(c.root&&(!c.transition||!c.out))this._swap(c,-1,null,null,instant);
    c.desired=-1;this._status(c)
  }
  _error(error,id){
    this.failed++;
    if(this.closed)this.cleanupError??=error;
    try{this.onError?.(error,id)}catch(e){this.lastError=e}
  }
  _failure(c,l,error,job){
    if(job){if(this.failures.has(job))return;this.failures.add(job)}
    const d=c.levels[l];
    if(error instanceof BudgetError)this.blocked++;
    else{
      d.retry=this.tick+this.retryFrames;this.nextRetry=Math.min(this.nextRetry,d.retry);
      this._error(error,c.id)
    }
    this.dirty=true
  }
  _start(c,l){
    const def=c.levels[l],cold=!this.pool.items.has(def.key);
    let lease;
    try{
      lease=this._acquire(c,l,this.camera);
      if(lease.loaded){this._swap(c,l,lease.value,lease,this.cut);return false}
    }catch(error){lease?.release();this._failure(c,l,error);return false}
    c.next=lease;c.incoming=l;
    const done=(ok,error)=>{
      if(c.next===lease){
        c.next=null;c.incoming=-1;
        try{
          if(!ok)throw error;
          this._swap(c,l,lease.value,lease)
        }catch(e){lease.release();this._failure(c,l,e,lease.ready)}
      }
      this.dirty=true;this._pump()
    };
    lease.ready.then(()=>done(true),e=>done(false,e));return cold
  }
  _scan(v){
    this.scans++;this.layout=false;this.viewVersion=v.version;
    const q=this.queue;q.length=0;
    for(const c of this.cells){
      const p=c.center,r=c.radius,limit=-r*this.margin;
      const d=v.coverage(p.x,p.y,p.z,limit),last=this.cut?-1:c.mode;
      const px=d<limit?0:v.diameter(p.x,p.y,p.z,r);
      c.mode=px<this.minPixels*(last<0?1:1-this.h)?-1:v.level(px,c.levels,last,this.h);
      c.inView=d>=-r;
      if(c.mode<0){
        if(c.root||c.transition||c.next)this._hide(c,this.cut||!c.inView);
        else this._status(c);
        continue
      }
      if(this.cut&&c.out?.level===c.mode)this._swap(c,c.mode,c.out.object,c.out.lease,true);
      if(!c.root&&c.transition&&c.out&&c.inView)this._swap(c,c.out.level,c.out.object,c.out.lease);
      if(!c.root&&c.proxy&&c.inView)this._swap(c,-1,c.proxy,null,true);
      if(c.root)c.root.visible=c.inView;
      if(c.out)c.out.object.visible=c.inView;
      this._status(c);
      c.priority=(c.inView?1e7:0)+Math.min(1e6,px)*(c.active>=0&&!this.cut?1.04:1);
      q.push(c)
    }
    q.sort(byPriority)
  }
  _price(d,preload,unknown){
    if(!this.pool.strict)return 0;
    const it=this.pool.items.get(d.key);
    if(preload?it?.refs:d.pins)return 0;
    if(it)return it.loaded?it.bytes:it.claim;
    if(d.cost==null)return unknown>0?unknown:Infinity;
    return Math.max(d.cost,d.estimate??0)
  }
  _cooling(d){
    if(d.retry<=this.tick||this.pool.has(d.key))return false;
    this.nextRetry=Math.min(this.nextRetry,d.retry);return true
  }
  // Compute a steady state with coarse coverage first. Initial admission is
  // separate and charges all active, outgoing, pending and ticket leases.
  _choose(q,free,preload=false,start=0){
    for(let i=start;i<q.length;i++){
      const row=q[i],defs=row.levels;
      row.target=-1;
      for(let j=defs.length-1;j>=row.mode;j--){
        const d=defs[j];
        if(this._cooling(d))continue;
        const n=this._price(d,preload,free);
        if(n<=free){row.target=j;row.floor=n;free-=n;break}
      }
      if(row.target<0&&row.active>=0&&row.inView){
        const n=this._price(defs[row.active],false,free);
        if(n<=free){row.target=row.active;row.floor=n;free-=n}
      }
    }
    let guard=0;
    for(let i=start;i<q.length;i++){
      const row=q[i];
      if(row.target<0)continue;
      for(let j=row.mode;j<row.target;j++){
        const d=row.levels[j];
        if(this._cooling(d))continue;
        const n=this._price(d,preload,free+row.floor),delta=n-row.floor;
        const overlap=!preload&&this.upgradeReserve&&!(row.proxy&&q.length===1)?
          Math.max(guard,this.pool.limit*this.upgradeReserve,row.proxy?0:row.floor):0;
        const discovery=d.cost==null&&free>0&&(row.active>=0||preload);
        if(delta<=0||delta<=free-overlap||discovery){
          free-=delta;row.target=j;guard=overlap;break
        }
      }
    }
  }
  _plan(){
    this.plans++;this.dirty=false;this.blocked=0;
    let free=this.pool.limit;
    for(const d of this.pinned){
      const it=this.pool.items.get(d.key);
      if(it)free-=it.loaded?it.bytes:it.claim
    }
    this._choose(this.queue,Math.max(0,free));
    for(const lane of this.jobs)lane.length=0;
    this.lane=this.cursor=0;
    for(const c of this.queue){
      const l=c.target;
      c.desired=l;
      if(c.next&&l!==c.incoming&&(l<0||this.cut||c.active>=0||c.incoming<l))this._cancel(c);
      if(l<0){
        this.blocked++;
        if(!c.inView)this._hide(c);
        else if(c.proxy&&c.root!==c.proxy&&(!c.transition||c.out?.object===c.proxy))this._swap(c,-1,c.proxy,null,this.cut);
        continue
      }
      if(c.transition&&c.out?.level===l)this._swap(c,l,c.out.object,c.out.lease);
      if(c.active===l||c.next||c.transition)continue;
      if(this.pool.items.has(c.levels[l].key)){
        this._start(c,l);continue
      }
      // A prepared camera cut can already have a lower tier in memory.
      if(c.active<0){
        for(let j=l+1;j<c.levels.length;j++){
          const d=c.levels[j];
          if(!this.pool.has(d.key))continue;
          if(this.pool.strict&&!d.pins&&(d.cost??0)+(c.levels[l].cost??0)>this.pool.reclaimable)continue;
          this._start(c,j);break
        }
        if(c.transition)continue
      }
      const rank=!c.inView?3:c.active<0?1:l>c.active?0:2;
      this.jobs[rank].push(c)
    }
  }
  _admit(c){
    const l=c.desired;
    if(l<0||l===c.active||c.next||c.transition)return false;
    const d=c.levels[l],p=this.pool;
    const need=Math.max(d.cost??0,d.estimate??0,typeof d.bytes==='number'?0:1);
    if(p.strict&&!p.items.has(d.key)&&need>p.reclaimable){
      this.blocked++;
      if(c.active<0&&c.inView){
        for(let j=l+1;j<c.levels.length;j++){
          const low=c.levels[j];
          if(!this._cooling(low)&&Math.max(low.cost??1,low.estimate??0)<=p.reclaimable)return this._start(c,j)
        }
      }
      // When both levels cannot coexist, move through a caller-owned proxy.
      // Let already funded replacements finish before spending this fallback.
      if(c.active>=0&&need<=p.limit&&!c.levels[c.active].pins){
        if(!c.inView){
          this._swap(c,-1,null,null,true);
          if(need<=p.reclaimable)return this._start(c,l)
        }else if(c.proxy&&!this.loading&&!this.fading.size)this._swap(c,-1,c.proxy,null,this.cut)
      }
      return false
    }
    return this._start(c,l)
  }
  _pump(){
    if(this.closed||this.pumping)return;
    this.pumping=true;
    try{
      while(this.remaining&&this.loading<this.parallel&&this.lane<this.jobs.length){
        const lane=this.jobs[this.lane];
        if(this.cursor===lane.length){this.cursor=0;this.lane++;continue}
        if(this._admit(lane[this.cursor++]))this.remaining--
      }
      for(const ticket of this.anticipated.values()){
        if(!ticket.done&&!ticket.closed)this._advance(ticket)
      }
    }finally{this.pumping=false}
  }
  _unpin(hold){
    const d=hold.def;
    if(!--d.pins)this.pinned.delete(d);
    this.revision++;hold.lease.release();this.dirty=true
  }
  _advance(t){
    while(!t.closed&&t.index<t.todo.length){
      // Reusing the remaining plan makes a long cache hit sequence linear.
      // Replan if the camera advances, another ticket competes for entries,
      // sizing diverges from its reservation, or a cache hit is evicted.
      const pool=this.pool,free=pool.reclaimable,entry=t.todo[t.index];
      if(this.loading>=this.parallel){
        let j=entry.mode;
        while(j<entry.levels.length&&!pool.items.has(entry.levels[j].key))j++;
        if(j===entry.levels.length)break
      }
      if(t.free!==free||t.tick!==this.tick||t.evictions!==pool.evictions||t.failed!==this.failed||t.revision!==this.revision){
        this.prefetchPlans++;this._choose(t.todo,free,true,t.index);
        t.free=free;t.tick=this.tick;t.evictions=pool.evictions;t.failed=this.failed;t.revision=this.revision
      }
      const l=entry.target;
      if(l<0){
        if(this.loading)break;
        t.index++;t.skipped++;continue
      }
      const c=entry.cell,def=c.levels[l];
      if(this.loading>=this.parallel&&!pool.items.has(def.key))break;
      // A promotion cheaper than its floor may now fund another cell.
      const charge=this._price(def,true,free);
      t.free=charge>=entry.floor&&def.cost!=null?free-charge:undefined;
      t.index++;
      let lease;
      try{lease=this._acquire(c,l,t.camera)}
      catch(err){t.free=undefined;this._failure(c,l,err);t.skipped++;continue}
      t.revision=this.revision;
      const hold={def,lease};
      def.pins++;this.pinned.add(def);this.dirty=true;
      t.holds.add(hold);t.running++;
      const done=(ok,error)=>{
        if(!t.closed){
          t.running--;
          if(!ok){
            t.free=undefined;t.holds.delete(hold);this._unpin(hold);this._failure(c,l,error,lease.ready);
            if(l+1<c.levels.length)t.todo.push({...entry,mode:l+1});
            else t.skipped++
          }else t.loaded++
        }
        this.dirty=true;this._pump()
      };
      lease.ready.then(()=>done(true),e=>done(false,e))
    }
    if(!t.closed&&!t.running&&t.index===t.todo.length){
      t.done=true;t.todo.length=0;t.camera=null;
      t.resolve({loaded:t.loaded,skipped:t.skipped,release:t.release})
    }
  }
  async prefetch(camera,height,{signal,maxCells=32}={}){
    if(this.closed)throw Error('World is closed');
    if(signal?.aborted)throw abortError();
    const view=new View();this.group.updateWorldMatrix(true,false);view.update(camera,height,this.group.matrixWorld);
    const todo=[];
    for(const cell of this.cells){
      const {id,center:p,radius:r,levels}=cell;
      const px=view.pixels(p.x,p.y,p.z,r);
      if(px<this.minPixels)continue;
      const mode=view.level(px,levels);if(mode<0)continue;
      todo.push({id,cell,levels,mode,priority:px})
    }
    todo.sort(byPriority);todo.length=Math.min(todo.length,Math.max(0,maxCells|0));
    return new Promise((resolve,reject)=>{
      const t={todo,camera,resolve,index:0,loaded:0,skipped:0,running:0,holds:new Set(),done:false,closed:false};
      const release=t.release=()=>{
        if(t.closed)return;
        t.closed=true;signal?.removeEventListener('abort',release);this.anticipated.delete(release);
        for(const hold of t.holds)this._unpin(hold);
        t.holds.clear();t.todo.length=0;t.camera=null;
        if(!t.done)reject(abortError());
        this._pump()
      };
      this.anticipated.set(release,t);signal?.addEventListener('abort',release,{once:true});this._pump()
    })
  }
  update(camera,height,{time=performance.now()*.001,cut=false}=defaults){
    if(this.closed)return;
    const reset=cut||time<this.time;
    this.time=time;this.cut=reset;this.tick++;this.camera=camera;
    this.group.updateWorldMatrix(true,false);
    const v=this.view.update(camera,height,this.group.matrixWorld);
    const changed=this.layout||reset||v.version!==this.viewVersion;
    if(reset)this._scan(v);
    if(this.fading.size)for(const c of this.fading)this._step(c,reset);
    if(this.tick>=this.nextRetry){this.dirty=true;this.nextRetry=Infinity}
    if(changed&&!reset)this._scan(v);
    if(changed||this.dirty||this.free!==this.pool.reclaimable)this._plan();
    else if(this.lane===this.jobs.length||this.loading>=this.parallel){this.remaining=this.perFrame;return}
    this.remaining=this.perFrame;this._pump();this.free=this.pool.reclaimable
  }
  report(){
    return {visible:this.visible,loaded:this.ready,uncovered:this.uncovered,loading:this.loading,blocked:this.blocked,failed:this.failed,
      proxies:this.visible-this.ready-this.uncovered,fading:this.fading.size,tickets:this.anticipated.size,prefetched:this.pinned.size,
      peakLoading:this.peakLoading,canceled:this.canceled,scans:this.scans,plans:this.plans,prefetchPlans:this.prefetchPlans,...this.pool.report()}
  }
  dispose(){
    if(this.closed)return;this.closed=true;
    for(const release of this.anticipated.keys())release();
    for(const c of this.cells){
      c.mode=-1;c.inView=false;this._hide(c);
      if(c.proxy){
        this._restore(c.proxy,c.id);
        try{c.proxy.removeFromParent()}catch(e){this._error(e,c.id)}
      }
    }
    this.pool.dispose();this.cells.length=0;this.queue.length=0;
    for(const lane of this.jobs)lane.length=0;
    this.camera=null;this.blocked=0;
    if(this.cleanupError)throw this.cleanupError
  }
}
