import {CanvasTexture,LinearFilter,SRGBColorSpace} from 'three';
import {clamp} from './math.js';

// A failing application callback must not strand the other captures or hand reservations.
function settle(entries,finish){
  let error;
  for(const entry of entries)try{finish(entry)}catch(e){error??=e}
  if(error)throw error
}

function normalize(c,value){
  if(c.type!=='slider'){
    if(typeof value!=='boolean')throw TypeError('Expected a boolean for '+c.id);
    return value
  }
  if(!Number.isFinite(value))throw TypeError('Expected a finite value for '+c.id);
  if(c.step&&value>c.min&&value<c.max)value=c.min+Math.round((value-c.min)/c.step)*c.step;
  return clamp(value,c.min,c.max)
}

function paint(ctx,panel){
  const {width,height}=ctx.canvas;
  ctx.fillStyle='#101820';ctx.fillRect(0,0,width,height);
  for(const c of panel.controls){
    const [u,v,s,t]=c.rect,x=u*width,y=v*height,w=s*width,h=t*height;
    const px=Math.max(1,Math.min(w/14,h/4)),inset=px*.18;
    ctx.fillStyle=c.pressed?'#135062':'#203443';
    ctx.fillRect(x+inset,y+inset,w-inset*2,h-inset*2);
    ctx.lineWidth=Math.max(1,px*.1);
    ctx.strokeStyle=c.id===panel.focused?'#ffe39a':'#456578';
    ctx.strokeRect(x+inset,y+inset,w-inset*2,h-inset*2);
    const slider=c.type==='slider';
    if(slider){
      ctx.fillStyle='#61ebce';
      ctx.fillRect(x+inset,y+h-px*.55,(w-2*inset)*(c.value-c.min)/(c.max-c.min),px*.3)
    }
    const text=slider?String(+c.value.toPrecision(5)):c.type==='toggle'?(c.value?'ON':'OFF'):(c.value?'HELD':'HOLD');
    ctx.textBaseline='middle';ctx.font='bold '+px+'px sans-serif';ctx.textAlign='left';
    ctx.fillStyle=c.disabled?'#8ca1af':'#ffffff';
    ctx.fillText(c.label,x+px*.65,y+h*.48,w*.6);
    ctx.textAlign='right';ctx.fillText(text,x+w-px*.65,y+h*.48,w*.29)
  }
}

// Logical controls work without a DOM. Three UVs have their origin at bottom left,
// while normalized control rectangles and canvas drawing start at the top left.
export class Panel3D{
  constructor(controls,{width=512,height=256,canvas,draw=paint,onChange}={}){
    if(![width,height].every(n=>Number.isInteger(n)&&n>0))throw RangeError('Invalid panel size');
    this._byId=new Map();this._active=new Map();this._targets=[];
    this._canvas=canvas;this._width=width;this._height=height;this._draw=draw;this.onChange=onChange;
    this.texture=null;this.dirty=true;this.disposed=false;
    this.controls=controls.map((item,i)=>{
      const {id,type='toggle',min=0,max=1,step=0}=item;
      if(typeof id!=='string'||!id||this._byId.has(id))throw TypeError('Expected unique control IDs');
      if(!['toggle','momentary','slider'].includes(type))throw TypeError('Invalid control '+id);
      if(![min,max,step].every(Number.isFinite)||min>=max||step<0)throw RangeError('Invalid range for '+id);
      const rect=item.rect?[...item.rect]:[0,i/controls.length,1,1/controls.length];
      const [x,y,w,h]=rect;
      if(rect.length!==4||!rect.every(Number.isFinite)||x<0||y<0||w<=0||h<=0||x+w>1+1e-10||y+h>1+1e-10)
        throw RangeError('Invalid rectangle for '+id);
      const c={id,type,rect,min,max,step,label:item.label??id,disabled:!!item.disabled,pressed:false,onChange:item.onChange};
      c.value=normalize(c,item.value??(type==='slider'?min:false));this._byId.set(id,c);
      return c
    });
    this.focused=this.controls.find(c=>!c.disabled)?.id??null
  }
  value(id){return this._byId.get(id)?.value}
  _write(c,value,source){
    const next=normalize(c,value);
    if(c.value===next)return false;
    c.value=next;this.dirty=true;
    c.onChange?.(next,source);this.onChange?.(c.id,next,source);return true
  }
  set(id,value){
    const c=this._byId.get(id);
    return !!c&&!this.disposed&&this._write(c,value,'script')
  }
  hit(uv){
    if(!uv||this.disposed)return null;
    for(let i=this.controls.length-1;i>=0;i--){
      const c=this.controls[i],[x,y,w,h]=c.rect;
      if(!c.disabled&&uv.x>=x&&uv.x<=x+w&&1-uv.y>=y&&1-uv.y<=y+h)return c.id
    }
    return null
  }
  focus(id){
    const c=this._byId.get(id);
    if(this.disposed||!c||c.disabled)return false;
    if(id!==this.focused){this.focused=id;this.dirty=true}
    return true
  }
  captured(pointerId=0){return this._active.get(pointerId)?.id??null}
  _slide(c,uv){
    if(uv&&Number.isFinite(uv.x))this._write(c,c.min+(c.max-c.min)*(uv.x-c.rect[0])/c.rect[2],'pointer')
  }
  _press(c,key,uv){
    if(!c||c.pressed||this._active.has(key))return false;
    this.focus(c.id);this._active.set(key,c);c.pressed=this.dirty=true;c.start=c.value;
    try{
      if(c.type==='momentary')this._write(c,true,uv?'pointer':'keyboard');
      else if(c.type==='slider')this._slide(c,uv)
    }catch(error){this._release(key,false);throw error}
    return true
  }
  _release(key,commit,uv){
    const c=this._active.get(key);
    if(!c)return false;
    this._active.delete(key);c.pressed=false;this.dirty=true;
    const pointer=typeof key==='number',source=!commit?'cancel':pointer?'pointer':'keyboard';
    if(c.type==='momentary')this._write(c,false,source);
    else if(c.type==='toggle'){
      if(commit&&(!pointer||this.hit(uv)===c.id))this._write(c,!c.value,source)
    }else if(commit)this._slide(c,uv);
    else this._write(c,c.start,source);
    return true
  }
  pointer(type,uv,pointerId=0){
    if(this.disposed||!Number.isInteger(pointerId))return false;
    if(type==='down')return this._press(this._byId.get(this.hit(uv)),pointerId,uv);
    if(type==='up'||type==='cancel')return this._release(pointerId,type==='up',uv);
    const c=this._active.get(pointerId);
    if(type!=='move'||!c)return false;
    if(c.type==='slider')this._slide(c,uv);
    return true
  }
  key(code,down=true){
    if(this.disposed)return false;
    if(!down)return this._release(code,true);
    if(this._active.has(code))return true;
    if(code==='Escape')return this.cancel();
    const c=this._byId.get(this.focused);
    if(!c)return false;
    if(code==='ArrowDown'||code==='ArrowUp'){
      const step=code==='ArrowDown'?1:-1,n=this.controls.length,start=this.controls.indexOf(c);
      for(let j=1;j<=n;j++)if(this.focus(this.controls[(start+step*j+n)%n].id))return true
    }
    if(c.type!=='slider')return ['Space','Enter','NumpadEnter'].includes(code)&&this._press(c,code);
    if(c.pressed)return false;
    const step=c.step||(c.max-c.min)/100;
    if(code==='ArrowLeft'||code==='ArrowRight')this._write(c,c.value+(code==='ArrowLeft'?-step:step),'keyboard');
    else if(code==='Home'||code==='End')this._write(c,code==='Home'?c.min:c.max,'keyboard');
    else return false;
    return true
  }
  cancel(){
    const any=this._active.size>0;
    if(any)settle([...this._active.keys()],key=>this._release(key,false));
    return any
  }
  invalidate(){this.dirty=true;return this}
  render(){
    if(!this.dirty||this.disposed)return false;
    if(!this.texture){
      let canvas=this._canvas;
      if(!canvas){
        canvas=globalThis.document?.createElement('canvas');
        if(!canvas)throw Error('Supply a 2D canvas outside a browser');
        canvas.width=this._width;canvas.height=this._height
      }
      this._ctx=canvas.getContext('2d');
      if(!this._ctx)throw Error('Canvas 2D unavailable');
      this.texture=new CanvasTexture(canvas);this.texture.colorSpace=SRGBColorSpace;
      this.texture.generateMipmaps=false;this.texture.minFilter=LinearFilter
    }
    const ctx=this._ctx;
    ctx.save();
    try{ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);this._draw(ctx,this)}
    finally{ctx.restore()}
    this.dirty=false;this.texture.needsUpdate=true;return true
  }
  attach(material,slot='map'){
    if(this.disposed)throw Error('Disposed panel');
    if(!(slot in material)||(material[slot]!=null&&!material[slot].isTexture))throw TypeError('Expected a texture slot');
    this.render();
    if(material[slot]!==this.texture){
      this.detach(material,slot);
      this._targets.push({material,slot,old:material[slot]});
      material[slot]=this.texture;if(material.isMaterial)material.needsUpdate=true
    }
    return this
  }
  detach(material,slot='map'){
    const i=this._targets.findIndex(t=>t.material===material&&t.slot===slot);
    if(i>=0){
      const [{old}]=this._targets.splice(i,1);
      if(material[slot]===this.texture){material[slot]=old;if(material.isMaterial)material.needsUpdate=true}
    }
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    try{this.cancel()}finally{
      for(const {material,slot} of [...this._targets])this.detach(material,slot);
      this.texture?.dispose();this.texture=this._ctx=this._canvas=null
    }
  }
}

// An object may be registered for several actors. Only one actor can reserve or hold it.
const owners=new WeakMap();

// Object3D.attach assumes decomposable local transforms. A scaled and rotated
// parent can introduce shear. Keep the exact local matrix in that case.
function move(object,parent,grip,auto,worldAuto=true,cleanup=false){
  for(let n=parent;n;n=n.parent)if(n===object){
    if(!cleanup)throw Error('Interaction would create a scene graph cycle');
    parent=null;break
  }
  object.updateWorldMatrix(true,false);
  parent?.updateWorldMatrix(true,false);
  const local=grip??object.matrixWorld.clone();
  if(parent&&!grip){
    if(!parent.matrixWorld.determinant()){
      if(!cleanup)throw RangeError('Cannot reparent through a singular transform');
      parent=null
    }else local.premultiply(parent.matrixWorld.clone().invert())
  }
  if(!local.elements.every(Number.isFinite))throw RangeError('Invalid interaction transform');
  object.removeFromParent();
  local.decompose(object.position,object.quaternion,object.scale);
  if(object.pivot)object.position.copy(object.pivot).applyMatrix4(local).sub(object.pivot);
  object.updateMatrix();
  object.matrixAutoUpdate=auto&&object.matrix.elements.every((n,i)=>Math.abs(n-local.elements[i])<=1e-8*(1+Math.abs(n)));
  object.matrix.copy(local);object.matrixWorldAutoUpdate=true;
  parent?.add(object);
  object.updateWorldMatrix(false,true,true);object.matrixWorldAutoUpdate=worldAuto
}

// Keep one getter identity for every action. A captured accessor can stay
// reachable through engine shape metadata even after an action is dropped.
const actions=new WeakMap();
function actionState(){return actions.get(this)?.state}
function finishAction(record,commit){
  if(record.state!=='pending')return false;
  const {owner,item,action}=record,{object,kind,hand,socket}=action;
  const end=owner.onEnd;
  record.state='running';
  try{
    if(commit){
      if(kind==='pickup'){
        item.home=object.parent;item.auto=object.matrixAutoUpdate;item.worldAuto=object.matrixWorldAutoUpdate;
        move(object,socket,item.grip,item.auto);
        item.slot=hand;owner._held.set(hand,object)
      }else if(kind==='drop')owner._drop(object,item);
      else item[kind](action);
      record.state='committed'
    }
  }finally{
    if(record.state==='running')record.state='cancelled';
    owner._pending.delete(object);
    if(hand)owner._reserved.delete(hand);
    if(!item.slot&&owners.get(object)===owner)owners.delete(object);
    // Detached commit/cancel callbacks retain only the final state.
    record.owner=record.item=record.action=null;
    end?.call(owner,action)
  }
  return true
}

export class Hands{
  constructor(sockets,{world,onBegin,onEnd}={}){
    this._sockets=new Map(Object.entries(sockets));
    if(!this._sockets.size||new Set(this._sockets.values()).size!==this._sockets.size||
       [...this._sockets].some(([name,node])=>!name||!node?.isObject3D))throw TypeError('Expected distinct named hand sockets');
    if(world!=null&&!world.isObject3D)throw TypeError('Invalid drop parent');
    this.world=world;this.onBegin=onBegin;this.onEnd=onEnd;
    this._items=new Map();this._held=new Map();this._reserved=new Set();this._pending=new Map();this.disposed=false
  }
  add(object,{hand,carry=true,grip,use,alternate}={}){
    if(this.disposed)throw Error('Disposed hands');
    if(!object?.isObject3D||this._items.has(object))throw TypeError('Expected a new Object3D');
    if(hand!==undefined&&!this._sockets.has(hand))throw RangeError('Unknown hand');
    if(grip&&!grip.isMatrix4)throw TypeError('Expected a local grip matrix');
    if((use&&typeof use!=='function')||(alternate&&typeof alternate!=='function'))throw TypeError('Invalid use callback');
    this._items.set(object,{hand,carry,grip:grip?.clone(),use,alternate,slot:null});
    return this
  }
  held(hand){return this._held.get(hand)??null}
  busy(hand){return this._held.has(hand)||this._reserved.has(hand)}
  context(target,intent='auto'){
    if(this.disposed)return null;
    if(!['auto','pickup','drop','use'].includes(intent))throw TypeError('Unknown interaction');
    let object=target;
    while(object&&!this._items.has(object))object=object.parent;
    if(!object||this._pending.has(object))return null;
    const owner=owners.get(object);
    if(owner&&owner!==this)return null;
    const item=this._items.get(object),held=item.slot!==null;
    let kind=intent,hand=item.slot;
    if(kind==='auto')kind=held?(item.use?'use':'drop'):(item.carry?'pickup':'use');
    if((kind==='drop'&&!held)||(kind==='pickup'&&(held||!item.carry))||(kind==='use'&&!item.use))return null;
    if(!held){
      if(item.hand&&!this.busy(item.hand))hand=item.hand;
      else for(const name of this._sockets.keys())if(!this.busy(name)){hand=name;break}
      if(!hand){
        if(!item.alternate||intent!=='auto')return null;
        kind='alternate'
      }
    }
    return {object,kind,hand,socket:this._sockets.get(hand)??null}
  }
  _drop(object,item,cleanup=false){
    move(object,this.world===undefined?item.home:this.world,null,item.auto,item.worldAuto,cleanup);
    this._held.delete(item.slot);item.slot=null;item.home=null
  }
  // Reserve before notifying animation code. Only commit changes the scene graph.
  begin(target,intent='auto'){
    const info=this.context(target,intent);
    if(!info)return null;
    const {object,hand}=info,action=Object.defineProperty({...info},'state',{get:actionState,enumerable:true});
    const record={owner:this,item:this._items.get(object),action,state:'pending'};
    actions.set(action,record);
    action.commit=finishAction.bind(null,record,true);
    action.cancel=finishAction.bind(null,record,false);
    Object.freeze(action);
    owners.set(object,this);this._pending.set(object,action);
    if(hand)this._reserved.add(hand);
    try{this.onBegin?.(action)}catch(error){action.cancel();throw error}
    return action
  }
  trigger(target,intent='auto'){
    const action=this.begin(target,intent);
    action?.commit();
    return action?.state==='committed'?action:null
  }
  drop(hand){return this.trigger(this.held(hand),'drop')}
  cancel(){settle([...this._pending.values()],action=>action.cancel())}
  remove(object){
    const item=this._items.get(object);
    if(!item)return false;
    this._items.delete(object);
    try{this._pending.get(object)?.cancel()}finally{
      item.use=item.alternate=item.grip=undefined;
      if(item.slot!==null){this._drop(object,item,true);owners.delete(object)}
    }
    return true
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;
    try{settle([...this._items.keys()],object=>this.remove(object))}
    finally{
      this.onBegin=this.onEnd=this.world=undefined;
      this._sockets.clear()
    }
  }
}
