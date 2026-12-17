/*!
 * Renderer visibility gate adapted from Galacean Engine v1.6.13, Animator.update.
 * https://github.com/galacean/engine/blob/39dcd8a49db3b1f01286b2bf0ec982662aa69a78/packages/core/src/animation/Animator.ts#L175-L187
 *
 * The MIT License
 *
 * Copyright (c) 2020 - present Ant Group
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
import {Frustum,Matrix4,PropertyBinding,Quaternion,Sphere} from 'three';

function visiblePath(node,root){
  while(node!==root){
    if(!node?.visible)return false;
    node=node.parent
  }
  return true
}
function drawables(root){
  const list=[];
  root.traverse(node=>{
    if(node.isMesh||node.isSprite||node.isPoints||node.isLine)list.push({node,isCulled:false})
  });
  if(!list.length)list.push({node:root,isCulled:false});
  return list
}

// The common conservative motion sphere has already passed the frustum.
// Complete culling also needs every controlled renderer to be hidden.
function anyRenderer(controlledRenderers,camera,root){
  let animationUpdate = false;
  for (let i = 0, n = controlledRenderers.length; i < n; i++) {
    const view=controlledRenderers[i];
    view.isCulled=!view.node.layers.test(camera.layers)||!visiblePath(view.node,root);
    if (!controlledRenderers[i].isCulled) {
      animationUpdate = true;
      break;
    }
  }
  return animationUpdate
}

// Buffer only standard glTF TRS and morph channels touched by the clips.
// Restore exact mixer outputs before each evaluation, including constant tracks.
const temp=new Float64Array(4);
// Close quaternion keys can use a normalized chord. Larger turns retain
// constant angular velocity and shortest-path handling via Three slerp.
function rotate(q,a,b,i,t){
  const x=a[i],y=a[i+1],z=a[i+2],w=a[i+3];
  const u=b[i],v=b[i+1],s=b[i+2],r=b[i+3];
  if(x*u+y*v+z*s+w*r>.995){
    const l=x+(u-x)*t,m=y+(v-y)*t,n=z+(s-z)*t,p=w+(r-w)*t;
    const k=1/Math.sqrt(l*l+m*m+n*n+p*p);
    q.set(l*k,m*k,n*k,p*k)
  }else{
    Quaternion.slerpFlat(temp,0,a,i,b,i,t);
    q.fromArray(temp)
  }
}
class Pose{
  channels=[];active=[];alpha=1;period=0;
  constructor(actor){
    const used=new Set(),paths=new Set();
    let size=0;
    for(const clip of actor.clips)for(const track of clip.tracks){
      if(paths.has(track.name))continue;
      paths.add(track.name);
      const path=PropertyBinding.parseTrackName(track.name),key=path.propertyName;
      if(path.objectName||path.propertyIndex!==undefined)continue;
      if(key!=='quaternion'&&key!=='position'&&key!=='scale'&&key!=='morphTargetInfluences')continue;
      const node=PropertyBinding.findNode(actor.root,path.nodeName),value=node?.[key];
      if(!value||used.has(value))continue;
      const length=value.isQuaternion?4:value.isVector3?3:value.length;
      used.add(value);this.channels.push({value,offset:size,length});size+=length
    }
    this.from=new Float64Array(size);this.to=new Float64Array(size)
  }
  save(buffer){
    for(const c of this.channels){
      if(c.value.toArray)c.value.toArray(buffer,c.offset);
      else buffer.set(c.value,c.offset)
    }
  }
  begin(period,coverage){
    const a=this.from,b=this.to,active=this.active;
    this.save(b);active.length=0;
    // Tiny rotation arcs can stay at the exact sampled pose. The projected
    // motion estimate uses one model radius as a representative lever arm.
    const threshold=Math.min(.01,.00024/coverage)**2;
    for(const c of this.channels){
      const i=c.offset;
      if(c.value.isQuaternion){
        const x=a[i]-b[i],y=a[i+1]-b[i+1],z=a[i+2]-b[i+2],w=a[i+3]-b[i+3];
        if(x*x+y*y+z*z+w*w<threshold)continue
      }
      active.push(c)
    }
    this.period=period;this.alpha=active.length?0:1
  }
  restore(){
    if(this.alpha===1)return;
    for(const {value,offset,length} of this.active){
      if(value.fromArray)value.fromArray(this.to,offset);
      else for(let j=0;j<length;j++)value[j]=this.to[offset+j]
    }
    this.alpha=1
  }
  step(dt){
    if(this.alpha===1)return false;
    const t=this.alpha+dt/this.period,a=this.from,b=this.to;
    if(t>=1-1e-8){this.restore();return false}
    this.alpha=t;
    for(const {value,offset:i,length} of this.active){
      if(value.isQuaternion){
        rotate(value,a,b,i,t)
      }else if(value.isVector3){
        value.set(a[i]+(b[i]-a[i])*t,a[i+1]+(b[i+1]-a[i+1])*t,a[i+2]+(b[i+2]-a[i+2])*t)
      }else for(let j=0;j<length;j++)value[j]=a[i+j]+(b[i+j]-a[i+j])*t
    }
    return true
  }
}

const ownership=new WeakMap();
const priority=(a,b)=>b.priority-a.priority||a.order-b.order;
const tolerance=1e-9;
function positive(value){
  if(!Number.isFinite(value)||value<=0)throw RangeError('Expected positive finite number');
  return value
}
function tier(size,level,full,mid){
  // A 10 percent hysteresis band avoids repeated switches at a boundary.
  if(size>=full*(level==='full' ? .9 : 1))return 'full';
  if(size>=mid*(level==='far'||level==='off' ? 1 : .9))return 'mid';
  return 'far'
}

function flush(entry,now){
  entry.pose?.restore();
  const elapsed=now-entry.last;
  entry.last=now;
  if(elapsed>0)entry.actor.update(elapsed)
}
function sample(entry,now,dt,stats){
  if(entry.period&&entry.smooth&&entry.actor.clips?.length){
    // Do not pay for interpolation buffers on hidden or full-rate actors.
    const pose=new Pose(entry.actor);
    if(pose.channels.length){entry.pose=pose;stats.poseBytes+=pose.to.byteLength*2}
    entry.smooth=false
  }
  const period=entry.period,pose=entry.pose;
  const blend=pose&&entry.ready&&dt>0&&period>dt+tolerance&&now-entry.last<3*period;
  if(blend)pose.save(pose.from);
  flush(entry,now);
  // Finished handlers may remove or disable a track synchronously.
  if(!entry.actor||entry.actor.disposed||!entry.enabled)return;
  if(blend)pose.begin(period,entry.coverage);
  if(!period)entry.next=now;
  else if(!entry.ready||period!==entry.previous){
    // Offset first deadlines so a group entering together does not keep
    // requesting all its keyframes on the same display frame.
    entry.next=now+period*(.5+entry.phase)
  }else{
    const missed=Math.max(0,Math.floor((now-entry.next+tolerance)/period));
    entry.next+=period*(1+missed)
  }
  entry.previous=period;entry.wait=0;entry.ready=true;
  entry.actor.root.visible=true
}

function remove(entries,entry){
  if(!entries.delete(entry))return;
  entry.pose?.restore();entry.actor.root.visible=entry.original;
  ownership.delete(entry.actor);entry.level='off';entry.actor=null;entry.pose=null;entry.renderers=null
}
function track(entries,entry,clock){
  const current=()=>{
    if(!entries.has(entry)||entry.actor.disposed)throw Error('Animation track is detached')
  };
  return {
    get level(){return entry.level},
    get pending(){return entries.has(entry)?clock.time-entry.last:0},
    get enabled(){return entry.enabled},
    set enabled(value){
      current();entry.enabled=Boolean(value);
      if(!entry.enabled){
        entry.pose?.restore();entry.ready=false;entry.wait=0;entry.level='off';entry.actor.root.visible=false
      }
    },
    sync(){current();flush(entry,clock.time);return this},
    play(clip,options){this.sync();current();entry.actor.play(clip,options);return this},
    dispose(){remove(entries,entry)}
  }
}

// One scheduler per view. Bounds are actor-root local motion envelopes.
export class AnimationLOD{
  #entries=new Set();#queue=[];#clock={time:0};#order=0;
  #frustum=new Frustum();#clip=new Matrix4();#world=new Sphere();
  #full;#mid;#midPeriod;#farPeriod;#budget;#smooth;
  #stats={full:0,mid:0,far:0,culled:0,updated:0,deferred:0,interpolated:0,poseBytes:0};
  constructor({full=.3,mid=.08,midHz=30,farHz=12,maxUpdates=Infinity,smooth=true}={}){
    this.#full=positive(full);this.#mid=positive(mid);
    this.#midPeriod=1/positive(midHz);this.#farPeriod=1/positive(farHz);
    if(full<=mid||midHz<farHz)throw RangeError('Expected decreasing level thresholds and rates');
    if(maxUpdates!==Infinity&&(!Number.isSafeInteger(maxUpdates)||maxUpdates<1))
      throw RangeError('Expected positive integer maxUpdates');
    this.#budget=maxUpdates;this.#smooth=smooth
  }
  get size(){return this.#entries.size}
  get stats(){return this.#stats}

  add(actor,bounds,{smooth=this.#smooth}={}){
    if(!actor?.root?.isObject3D||actor.disposed||typeof actor.update!=='function')
      throw TypeError('Expected live actor');
    if(ownership.has(actor))throw Error('Actor already scheduled');
    if(!bounds?.isSphere||!bounds.center.toArray().every(Number.isFinite))
      throw TypeError('Expected a finite root-local Sphere');
    positive(bounds.radius);
    const order=this.#order++;
    const entry={
      actor,bounds:bounds.clone(),renderers:drawables(actor.root),
      enabled:actor.root.visible,original:actor.root.visible,ready:false,level:'off',
      last:this.#clock.time,next:0,previous:0,period:0,wait:0,priority:0,coverage:0,
      order,phase:(order*.6180339887498949)%1,smooth,pose:null
    };
    this.#entries.add(entry);ownership.set(actor,entry);
    return track(this.#entries,entry,this.#clock)
  }

  update(dt,camera){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected non-negative frame seconds');
    if(!camera?.isPerspectiveCamera&&!camera?.isOrthographicCamera)
      throw TypeError('Expected perspective or orthographic camera');
    const now=this.#clock.time+=dt,stats=this.#stats,queue=this.#queue,world=this.#world;
    stats.full=stats.mid=stats.far=stats.culled=stats.updated=stats.deferred=stats.interpolated=stats.poseBytes=0;
    queue.length=0;
    camera.updateWorldMatrix(true,false);
    this.#clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.#frustum.setFromProjectionMatrix(this.#clip,camera.coordinateSystem,camera.reversedDepth);
    const height=Math.abs(camera.projectionMatrix.elements[5]);
    for(const entry of this.#entries){
      if(entry.actor.disposed){remove(this.#entries,entry);continue}
      const root=entry.actor.root;
      if(entry.pose)stats.poseBytes+=entry.pose.to.byteLength*2;
      let visible=entry.enabled&&visiblePath(root.parent,null);
      if(visible){
        root.updateWorldMatrix(true,false);
        world.copy(entry.bounds).applyMatrix4(root.matrixWorld);
        // Pre-roll before silhouettes meet the screen edge.
        world.radius*=1.2;
        visible=this.#frustum.intersectsSphere(world)&&anyRenderer(entry.renderers,camera,root)
      }
      if(!visible){
        entry.pose?.restore();entry.ready=false;entry.wait=0;entry.level='off';
        root.visible=false;stats.culled++;continue
      }
      const depth=camera.isOrthographicCamera?1:Math.max(tolerance,-world.center.applyMatrix4(camera.matrixWorldInverse).z);
      const size=entry.coverage=world.radius*height/(1.2*depth);
      const level=entry.level=tier(size,entry.level,this.#full,this.#mid);
      stats[level]++;
      const period=entry.period=level==='full'?0:level==='mid'?this.#midPeriod:this.#farPeriod;
      if(entry.ready&&period>=entry.previous&&now+tolerance<entry.next){
        if(entry.pose?.step(dt))stats.interpolated++;
        continue
      }
      // Age eventually outweighs every bonus. New or near entries take
      // precedence, without starving distant ones under a sustained cap.
      entry.priority=++entry.wait+(entry.ready?0:2)+(level==='full'?2:level==='mid'?1:0)+Math.min(size,1)*.5;
      queue.push(entry)
    }
    const count=Math.min(this.#budget,queue.length);
    if(queue.length>count)queue.sort(priority);
    for(let i=0;i<queue.length;i++){
      const entry=queue[i];
      if(!entry.actor||entry.actor.disposed||!entry.enabled)continue;
      if(i<count){sample(entry,now,dt,stats);stats.updated++}
      else{entry.actor.root.visible=entry.ready;stats.deferred++}
      if(entry.pose?.step(dt))stats.interpolated++
    }
    queue.length=0;
    return stats
  }

  dispose(){
    for(const entry of this.#entries)remove(this.#entries,entry);
    this.#queue.length=0
  }
}
