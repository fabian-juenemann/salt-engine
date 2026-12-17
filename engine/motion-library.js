import {AnimationClip,AnimationMixer,LoopOnce,NormalAnimationBlendMode,InterpolateLinear,QuaternionKeyframeTrack,VectorKeyframeTrack,Vector3} from 'three'

const sides=['Left','Right']
function joints(detailed){
  const list=['Hips','Spine',...(detailed?['Spine1','Spine2']:['Chest']),'Neck','Head']
  for(const side of sides){
    for(const joint of ['Shoulder','Arm','ForeArm','Hand','UpLeg','Leg','Foot'])list.push(side+joint)
    if(detailed){
      list.push(side+'ToeBase')
      for(const finger of ['Index','Middle','Ring','Pinky','Thumb'])
        for(let i=1;i<=3;i++)list.push(side+'Hand'+finger+i)
    }
  }
  return Object.freeze(list)
}
const rigs=Object.freeze({adult:joints(true),person:joints(false)})
const MAX_BYTES=160*1024
export function motionJoints(rig='adult'){
  if(!Object.hasOwn(rigs,rig))throw RangeError('Choose adult or person')
  return rigs[rig]
}
function check(test,field){
  if(!test)throw RangeError('Invalid motion '+field)
}
function xyz(v){return Array.isArray(v)&&v.length===3&&v.every(n=>Number.isFinite(n)&&Math.abs(n)<=32)}
function validate(v,id,rig,duration){
  check(typeof id==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(id),'id')
  motionJoints(rig)
  check(Number.isFinite(duration)&&duration>0&&duration<=9,id+'.duration')
  check(v&&v.file===id+(rig==='adult'?'':'.person')+'.motion',id+'.file')
  check(Number.isInteger(v.bytes)&&v.bytes>0&&v.bytes<=MAX_BYTES,id+'.bytes')
  check(typeof v.sha256==='string'&&/^[a-f0-9]{64}$/.test(v.sha256),id+'.sha256')
  check(xyz(v.rootDelta)&&xyz(v.hipDelta),id+'.rootDelta or hipDelta')
  if(v.seatHeight!==undefined)check(Number.isFinite(v.seatHeight)&&v.seatHeight>0&&v.seatHeight<2,id+'.seatHeight')
  if(v.reach!==undefined)check(v.reach?.joint==='LeftHand'&&xyz(v.reach.at)&&Number.isFinite(v.reach.time)&&v.reach.time>=0&&v.reach.time<=duration,id+'.reach')
  check(Array.isArray(v.contacts)&&v.contacts.length<=64&&v.contacts.every(c=>
    c&&(c.foot==='left'||c.foot==='right')&&Number.isFinite(c.start)&&Number.isFinite(c.end)&&
    c.start>=0&&c.start<=c.end&&c.end<=duration+1e-6&&Number.isFinite(c.height)),id+'.contacts')
}

// All variants use the same timeline. No clip fetch occurs during lookup.
export function motionVariant(entry,rig='adult'){
  motionJoints(rig)
  if(entry.rig===rig)return entry
  const alt=entry.variants?.[rig]
  if(!alt)throw RangeError('Missing '+rig+' variant for '+entry.id)
  return {...entry,...alt,rig,variants:undefined}
}
const words=s=>String(s).toLowerCase().replace(/\u00df/g,'ss').normalize('NFD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9]+/).filter(Boolean)
export function indexMotions(entries){
  const rows=new Map(),docs=[]
  for(const e of entries){
    check(e&&e.key==='motion/'+e.id,'entry.id or key')
    check(!rows.has(e.id),e.id+' duplicate')
    check(e.rig==='adult'&&e.inPlace===true&&typeof e.loop==='boolean',e.id+'.timeline')
    check(typeof e.name==='string'&&typeof e.category==='string'&&Array.isArray(e.tags)&&e.tags.every(s=>typeof s==='string'),e.id+'.tags')
    validate(e,e.id,'adult',e.duration)
    if(e.variants?.person)validate(e.variants.person,e.id,'person',e.duration)
    rows.set(e.id,e)
    docs.push([e,words([e.id,e.name,e.category,...e.tags].join(' '))])
  }
  // Remember just one short, unfiltered miss. Negative searches never
  // retain returned arrays or change the result of a less restrictive query.
  let absent
  return {size:rows.size,
    get(key,rig='adult'){
      const e=rows.get(String(key).replace(/^motion\//,''))
      if(!e)throw RangeError('Unknown motion '+key)
      return motionVariant(e,rig)
    },
    search(query='',{category,loop,rig='adult',limit=12}={}){
      motionJoints(rig)
      check(Number.isInteger(limit)&&limit>=0,'limit')
      const raw=String(query)
      if(limit===0||raw===absent)return []
      const tokens=words(raw.replace(/^motion\//,'')),hits=[]
      for(const [e,t] of docs){
        if(hits.length===limit)break
        if(category!==undefined&&e.category!==category||loop!==undefined&&loop!==e.loop)continue
        if(tokens.every(x=>t.some(w=>w.startsWith(x))))hits.push(motionVariant(e,rig))
      }
      if(!hits.length&&category===undefined&&loop===undefined&&raw.length<=128)absent=raw
      return hits
    }
  }
}

// MOT1 uses a bounded joint dictionary. No user-supplied property paths.
export function decodeMotion(input,entry){
  const b=ArrayBuffer.isView(input)?new DataView(input.buffer,input.byteOffset,input.byteLength):new DataView(input)
  check(b.byteLength>=10&&b.byteLength<=MAX_BYTES&&b.getUint32(0)===0x4d4f5431,'header')
  const rig=['adult','person'][b.getUint8(4)],n=b.getUint8(5),h=b.getUint8(6),rate=b.getUint8(7)
  check(rig&&n>=2&&rate>=30&&rate%30===0&&h>=1&&h<=63&&b.byteLength>=8+h+12*n,'layout')
  const id=new TextDecoder().decode(new Uint8Array(b.buffer,b.byteOffset+8,h))
  check(/^[a-z][a-z0-9-]*$/.test(id),'id')
  const duration=(n-1)/rate,base='motion/'+id
  if(entry)check(entry.rig===rig&&entry.key===base&&entry.bytes===b.byteLength&&Math.abs(entry.duration-duration)<1e-6,'catalog match')
  let p=8+h
  const pos=new Float32Array(3*n),times=new Float32Array(n)
  for(let i=0;i<pos.length;i++,p+=4){
    pos[i]=b.getFloat32(p,true)
    check(Math.abs(pos[i])<=32,'hip position')
  }
  for(let i=0;i<n;i++)times[i]=i/rate
  const tracks=[new VectorKeyframeTrack('Hips.position',times,pos)]
  for(const joint of rigs[rig]){
    check(p<b.byteLength,'truncated track')
    const count=b.getUint8(p++)
    check(count>0&&count<=n&&p+9*count<=b.byteLength,'track size')
    const t=new Float32Array(count),q=new Float32Array(4*count)
    let last=-1
    for(let i=0;i<count;i++){
      const frame=b.getUint8(p++)
      check(frame>last&&frame<n&&(i||frame===0),'key time')
      last=frame;t[i]=times[frame]
      let norm=0
      for(let j=0;j<4;j++,p+=2){
        const x=b.getInt16(p,true)/32767
        q[4*i+j]=x;norm+=x*x
      }
      check(Math.abs(norm-1)<0.0002,'quaternion')
      const factor=1/Math.sqrt(norm)
      for(let j=0;j<4;j++)q[4*i+j]*=factor
    }
    check(count===1||last===n-1,'last key')
    tracks.push(new QuaternionKeyframeTrack(joint+'.quaternion',t,q))
  }
  check(p===b.byteLength,'trailing data')
  return new AnimationClip(base,duration,tracks)
}

export async function loadMotion(catalogUrl,entry,{signal}={}){
  validate(entry,entry.id,entry.rig,entry.duration)
  const url=new URL(entry.file,new URL(catalogUrl,globalThis.document?.baseURI))
  const response=await fetch(url,{signal,redirect:'error'})
  if(!response.ok||!response.body){
    await response.body?.cancel()
    throw Error('Could not load '+entry.key+' (HTTP '+response.status+')')
  }
  const bytes=new Uint8Array(entry.bytes),reader=response.body.getReader()
  let offset=0
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      check(offset+value.length<=bytes.length,'response size')
      bytes.set(value,offset);offset+=value.length
    }
  }catch(error){await reader.cancel().catch(()=>{});throw error}
  check(offset===bytes.length,'response length')
  if(!globalThis.crypto?.subtle)throw Error('Use HTTPS or localhost for motion integrity checks')
  const hash=new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes))
  signal?.throwIfAborted()
  check(Array.from(hash,x=>x.toString(16).padStart(2,'0')).join('')===entry.sha256,entry.id+'.sha256')
  return decodeMotion(bytes,entry)
}

// An exclusive MOT1 action has unit weight and linear channels. Reuse
// Three's interpolants and their Float64 output precision, without paying
// for a property mixer, additive blending or property lookup on every bone.
function bindPose(root,clip,joints,bones){
  const tracks=clip.tracks
  const canonical=!root.skeleton&&clip.blendMode===NormalAnimationBlendMode&&tracks.every((t,i)=>
    t.name===(i?joints[i-1]+'.quaternion':'Hips.position')&&
    t.constructor===(i?QuaternionKeyframeTrack:VectorKeyframeTrack)&&
    t.getInterpolation()===InterpolateLinear&&t.createInterpolant===t.InterpolantFactoryMethodLinear&&
    t.getValueSize()===(i?4:3))
  if(!canonical){
    const mixer=new AnimationMixer(root),action=mixer.clipAction(clip).setLoop(LoopOnce,1).play()
    action.clampWhenFinished=true;action.paused=true
    return {
      sample(t){action.time=t;mixer.update(0)},
      dispose(){mixer.stopAllAction();mixer.uncacheRoot(root)}
    }
  }
  const initial=new Float64Array(4*tracks.length),out=new Float64Array(4)
  const rows=tracks.map((track,i)=>{
    const bone=bones[i?i-1:0],property=i?bone.quaternion:bone.position
    property.toArray(initial,i*4)
    return {bone,property,values:track.values,
      curve:track.times.length>1?track.createInterpolant(out):null}
  })
  // Keep the previous output separate from the skeleton so downstream
  // IK corrections survive on unchanged channels, as they do in Three.
  const last=initial.slice()
  return {
    sample(t){
      for(let i=0;i<rows.length;i++){
        const r=rows[i],v=r.curve?r.curve.evaluate(t):r.values,k=i*4
        if(last[k]===v[0]&&last[k+1]===v[1]&&last[k+2]===v[2]&&(!i||last[k+3]===v[3]))continue
        last[k]=v[0];last[k+1]=v[1];last[k+2]=v[2]
        if(i)last[k+3]=v[3]
        r.property.fromArray(v)
        r.bone.matrixWorldNeedsUpdate=true
      }
    },
    dispose(){
      for(let i=0;i<rows.length;i++){
        const r=rows[i]
        r.property.fromArray(initial,i*4)
        r.bone.matrixWorldNeedsUpdate=true
      }
    }
  }
}

// Bind one absolute sampler. For blends use the returned AnimationClip in
// the host AnimationMixer instead and drive its clock exactly once.
export function bindMotion(actor,clip,entry,{loop=entry.loop,inPlace=false}={}){
  validate(entry,entry.id,entry.rig,entry.duration)
  const root=actor.root,joints=motionJoints(entry.rig)
  check(!actor.disposed&&clip.name===entry.key&&clip.tracks.length===joints.length+1&&
    Math.abs(clip.duration-entry.duration)<1e-6&&xyz(entry.rootDelta),'clip or actor')
  const bones=joints.map(name=>{
    const bone=root.getObjectByName(name)
    check(bone?.isBone,'rig. Missing '+name)
    return bone
  })
  const origin=root.position.clone()
  const step=new Vector3().fromArray(entry.rootDelta).multiply(root.scale).applyQuaternion(root.quaternion)
  let pose=bindPose(root,clip,joints,bones)
  return {time:0,cycles:0,left:false,right:false,
    sample(seconds){
      if(!pose||actor.disposed)throw Error('Motion sampler disposed')
      check(Number.isFinite(seconds)&&seconds>=0&&seconds/clip.duration<=Number.MAX_SAFE_INTEGER,'seconds')
      const d=clip.duration
      this.cycles=loop?Math.floor(seconds/d+1e-10):0
      this.time=loop?Math.max(0,seconds-this.cycles*d):Math.min(d,seconds)
      if(!inPlace)root.position.copy(origin).addScaledVector(step,this.cycles+this.time/d)
      this.left=this.right=false
      for(const c of entry.contacts)if(this.time>=c.start-1e-7&&this.time<=c.end+1e-7){
        if(c.foot==='left')this.left=true
        else this.right=true
      }
      pose.sample(this.time)
      return this
    },
    dispose(){
      if(!pose)return
      const active=pose;pose=null
      active.dispose()
      if(!inPlace)root.position.copy(origin)
    }
  }
}
