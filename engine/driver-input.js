// Standalone driving input. Positive steering turns toward local +X (left).
const codes={KeyW:1,ArrowUp:2,KeyS:4,ArrowDown:8,KeyA:16,ArrowLeft:32,KeyD:64,ArrowRight:128,Space:256,KeyQ:512};
const gas=3,brake=12,left=48,right=192,hand=256,gear=512;
const modified=e=>e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||e.isComposing||e.keyCode===229;
const unit=v=>Number.isFinite(v)&&v>0?Math.min(1,v):0;
const button=b=>unit(b?.value||Number(!!b?.pressed));
const axis=(v,d)=>Number.isFinite(v)&&Math.abs(v)>d?Math.sign(v)*unit((Math.abs(v)-d)/(1-d)):0;
const standard=p=>p?.mapping==='standard'&&p.connected!==false;

// On a hybrid device the primary pointer can be a mouse even when the
// display accepts touches. Keep overlay layout and mounting on one decision.
export function touchAvailable(canvas){
  const win=canvas?.ownerDocument?.defaultView;
  return !!(win?.navigator?.maxTouchPoints>0||win?.matchMedia?.('(any-pointer:coarse)').matches||
    win?.matchMedia?.('(pointer:coarse)').matches)
}

export class DriverInput{
  constructor(canvas,{touch=false,gamepad,deadzone=.14,onChange,labels={}}={}){
    const doc=canvas?.ownerDocument,win=doc?.defaultView;
    if(!win||!canvas.focus||!canvas.addEventListener||canvas.localName!=='canvas')throw TypeError('Expected a browser canvas');
    if(touch!==false&&(!touch?.append||touch.ownerDocument!==doc||touch===canvas))
      throw TypeError('Expected a separate touch container in the same document');
    if(gamepad!==undefined&&gamepad!==false&&(!Number.isSafeInteger(gamepad)||gamepad<0))
      throw RangeError('Expected a nonnegative gamepad index or false');
    if(!Number.isFinite(deadzone)||deadzone<0||deadzone>=1)throw RangeError('Expected 0 <= deadzone < 1');
    if(onChange!==undefined&&typeof onChange!=='function')throw TypeError('Expected an onChange function');
    this.canvas=canvas;this._win=win;this._doc=doc;this._change=onChange;
    this._root=canvas.getRootNode?.()??doc;
    this._pad=gamepad;this._slot=-1;this._zone=deadzone;this._blocked=this._flags=0;
    this._paused=this.disposed=this._gone=this._frozen=false;
    this._away=doc.hasFocus?.()===false;
    this._listeners=[];
    this._tab=!canvas.hasAttribute('tabindex');
    if(this._tab)canvas.setAttribute('tabindex','0');
    this.reset();
    const on=(target,events,fn)=>{
      for(const type of events.split(' ')){
        target.addEventListener(type,fn);this._listeners.push([target,type,fn])
      }
    };
    const stop=()=>{const changed=this._held()||this._reverse;this.reset();if(changed)this._change?.(this)};
    const scan=()=>{this._scan=this._pad!==false};
    try{
      on(canvas,'keydown keyup',e=>this._key(e));
      on(canvas,'pointerdown',e=>{if(e.target===canvas)this._focus(e)});
      on(canvas,'focus',()=>{
        this._root=canvas.getRootNode?.()??doc;
        if(this._held()||this._reverse)this.reset();
        scan()
      });
      on(canvas,'blur',stop);
      on(win,'blur',()=>{this._away=true;stop()});
      on(win,'focus',()=>{this._away=false;scan()});
      on(win,'pagehide',()=>{this._gone=true;stop()});
      on(win,'pageshow',()=>{this._gone=this._frozen=false;this._away=doc.hasFocus?.()===false;scan()});
      on(doc,'visibilitychange',()=>{if(doc.hidden)stop();else scan()});
      on(doc,'freeze',()=>{this._frozen=true;stop()});
      on(doc,'resume',()=>{this._frozen=false;scan()});
      if(gamepad!==false)on(win,'gamepadconnected gamepaddisconnected',e=>{
        if(e.type==='gamepaddisconnected'&&e.gamepad?.index===this._slot)this._dropPad();
        scan();if(this._ready())this._change?.(this)
      });
      if(touch)this._touch=mount(this,touch,labels,on)
    }catch(error){this.dispose();throw error}
  }
  _live(){
    return !this.disposed&&!this.paused&&!this._away&&!this._gone&&!this._frozen&&!this._doc.hidden
  }
  _ready(){return this._live()&&this._root.activeElement===this.canvas&&!this.canvas.isContentEditable}
  _focus(e){
    if(!this._live()||e.defaultPrevented||modified(e)||e.button!==0||this.canvas.isContentEditable)return false;
    if(this._root.activeElement!==this.canvas)this.canvas.focus({preventScroll:true});
    return this._ready()
  }
  _key(e){
    if(e.target!==this.canvas||!Object.hasOwn(codes,e.code))return;
    const mask=codes[e.code],down=e.type==='keydown',held=!!(this._keys&mask);
    const skip=e.defaultPrevented||modified(e)||!this._ready();
    // Always release a held key, even if a modifier was pressed afterward.
    if(down&&(skip||e.repeat&&!held))return;
    if(!skip&&(down||held))e.preventDefault();
    if(held===down)return;
    this._keys^=mask;
    if(mask===gear)this._gear();
    else if(down)this._pressed|=mask;
    else if(skip)this._pressed&=~mask;
    this._change?.(this)
  }
  _gear(){
    const down=!!((this._keys&gear)||this._touch?.reverse.value||(this._flags&16));
    if(down&&!this._gearDown){
      this._pending=true;this._reverse=!this._reverse;
      this._touch?.reverse.node.setAttribute('aria-pressed',String(this._reverse))
    }
    this._gearDown=down
  }
  _held(){return !!(this._keys||this._pressed||this._touch?.count||this._flags||this._pending)}
  get paused(){return this._paused}
  set paused(value){this.pause(!!value)}
  get active(){return this._ready()&&this._held()}
  _dropPad(){
    this._slot=-1;this._blocked=this._flags=0;
    this._gas=this._brake=this._hand=this._steer=0;this._gear()
  }
  _poll(){
    let pads;
    try{pads=this._win.navigator?.getGamepads?.()}catch{/* A permissions policy can deny gamepad access. */}
    let index=this._pad??this._slot;
    if(this._pad===undefined&&!standard(pads?.[index])){
      index=-1;
      if(pads)for(let i=0;i<pads.length;i++)if(standard(pads[i])){index=i;break}
    }
    const p=pads?.[index];
    if(!standard(p)){this._dropPad();this._scan=false;return}
    if(index!==this._slot){this._dropPad();this._slot=index}
    const b=p.buttons,gas=button(b?.[7]),brake=button(b?.[6]),hand=button(b?.[0]);
    const steer=axis(-p.axes?.[0],this._zone);
    const flags=(gas?1:0)|(brake?2:0)|(hand?4:0)|(steer?8:0)|(button(b?.[3])>=.5?16:0);
    // A held trigger cannot restart the car on tab return. Other channels
    // are immediately usable, even if the driver keeps holding that trigger.
    this._blocked&=flags;
    const previous=this._flags;
    this._flags=flags&~this._blocked;
    this._gas=this._flags&1?gas:0;this._brake=this._flags&2?brake:0;
    this._hand=this._flags&4?hand:0;this._steer=this._flags&8?steer:0;
    if((previous^this._flags)&16)this._gear()
  }
  sample(out={}){
    if(!this._ready()){
      // A detached canvas or a changed contenteditable ancestor can lose focus without blur.
      if(this._held()||this._reverse)this.reset();
      out.throttle=out.brake=out.handbrake=out.steer=0;out.reverse=false;return out
    }
    if(this._scan)this._poll();
    // Keep a key tap that began and ended between samples for one tick.
    const k=this._keys|this._pressed,t=this._touch;
    this._pressed=0;t?.flush();
    out.throttle=k&gas?1:Math.max(this._gas,t?.throttle.value||0);
    out.brake=k&brake?1:Math.max(this._brake,t?.brake.value||0);
    out.handbrake=k&hand?1:Math.max(this._hand,t?.handbrake.value||0);
    out.steer=t&&t.steer.id!==null?t.steer.value:k&(left|right)?Number(!!(k&left))-Number(!!(k&right)):this._steer;
    out.reverse=this._reverse;this._pending=false;
    return out
  }
  reset(){
    this._blocked|=this._flags;
    this._keys=this._pressed=this._flags=this._gas=this._brake=this._hand=this._steer=0;
    this._gearDown=this._pending=this._reverse=false;
    this._scan=this._pad!==false;
    this._touch?.clear();
    return this
  }
  pause(value=true){
    if(!this.disposed&&this.paused!==!!value){
      this._paused=!!value;this.reset();
      if(this._touch)this._touch.host.hidden=this.paused
    }
    return this
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.reset();
    for(const [target,type,fn] of this._listeners)target.removeEventListener(type,fn);
    this._listeners.length=0;
    if(this._tab&&this.canvas.getAttribute('tabindex')==='0')this.canvas.removeAttribute('tabindex');
    this._touch?.host.remove();this._touch=this._change=null
  }
}

// No shadow tree or pointer listeners are created until touch is requested.
function mount(driver,container,labels,on){
  const doc=driver._doc,win=driver._win,held=new Map();
  const host=doc.createElement('div'),root=host.attachShadow({mode:'open'});
  host.setAttribute('data-driver-controls','');
  const style=doc.createElement('style'),pedals=doc.createElement('div');
  style.textContent=touchStyle;root.append(style);
  const controls={host,clear,flush,get count(){return held.size}};
  function add(name,parent,label,text){
    const node=doc.createElement('button');
    node.type='button';node.tabIndex=-1;node.setAttribute('data-drive',name);
    node.setAttribute('aria-label',labels[name]??label);
    node.textContent=text??labels[name]??label;
    const c=controls[name]={node,id:null,value:0,level:0,visual:0,painted:0};
    on(node,'pointerdown',e=>press(c,e));
    // Capture can move to another element while a contact remains down.
    // The existing window listeners still observe its actual end or cancel.
    on(node,'lostpointercapture',e=>{if(c.id===e.pointerId&&(!e.isTrusted||!e.buttons))release(e)});
    parent.append(node)
  }
  add('steer',root,'Lenken','\u2039             \u203a');
  add('reverse',pedals,'R\u00fcckw\u00e4rtsgang','R');
  add('handbrake',pedals,'Handbremse','H');
  add('brake',pedals,'Bremse');
  add('throttle',pedals,'Gas');
  const reverse=controls.reverse.node;
  const indicators=[controls.steer,controls.throttle,controls.brake,controls.handbrake];
  let dirty=false;
  function flush(){
    if(!dirty)return;
    dirty=false;
    // Use the owning simulation's sample instead of scheduling another frame.
    for(const c of indicators){
      if(c.visual===c.painted)continue;
      c.painted=c.visual;
      if(c===controls.steer)c.node.style.setProperty('--shift',c.visual+'px');
      else c.node.style.setProperty('--force',String(c.visual))
    }
  }
  reverse.setAttribute('aria-pressed','false');
  root.append(pedals);
  // Supplemental controls stay out of the tab order. The canvas already
  // exposes all driving keys. Honor non-pointer activation of the gear switch.
  on(reverse,'click',e=>{
    if(e.detail!==0||controls.reverse.id!==null||!driver._focus(e))return;
    controls.reverse.value=1;driver._gear();controls.reverse.value=0;driver._gear();
    driver._change?.(driver)
  });
  const capture={capture:true,passive:true};
  function track(start){
    const method=start?'addEventListener':'removeEventListener';
    win[method]('pointermove',move,capture);
    win[method]('pointerup',release,capture);
    win[method]('pointercancel',release,capture);
    win[method]('pointerout',leave,capture);
    win[method]('resize',resize,capture);
    win[method]('scroll',resize,capture)
  }
  function resize(){for(const c of held.values())c.rect=null}
  function update(c,e){
    const steer=c===controls.steer,remeasure=steer&&!c.rect;
    let v=1;
    if(steer||c===controls.throttle||c===controls.brake){
      // A single geometry read per contact, invalidated on rotation or scroll.
      const r=c.rect??=c.node.getBoundingClientRect();
      if(steer){
        const span=Math.max(1,r.width/2-14);
        v=axis((r.left+r.width/2-e.clientX)/span,.045)
      }else v=unit(.5+1.2*(.5-(e.clientY-r.top)/r.height))
    }
    const changed=v!==c.value;
    if(!changed&&!remeasure)return false;
    c.value=v;
    if(c===controls.reverse)driver._gear();
    else{
      const level=Math.round(v*100);
      if(c.level!==level||remeasure&&level){
        c.level=level;
        c.visual=steer?-level*(c.rect.width/2-14)/100:level/100;
        dirty=true
      }
    }
    return changed
  }
  function press(c,e){
    const id=e.pointerId;
    if(c.id!==null||held.has(id)||!driver._focus(e))return;
    e.preventDefault();
    c.id=id;held.set(id,c);
    if(held.size===1)track(true);
    try{c.node.setPointerCapture?.(id)}catch{/* Window tracking still receives the contact. */}
    update(c,e);c.node.setAttribute('data-held','');
    driver._change?.(driver)
  }
  function move(e){
    const c=held.get(e.pointerId);if(!c)return;
    if(e.pointerType!=='touch'&&e.buttons===0){release(e);return}
    if(update(c,e))driver._change?.(driver)
  }
  function leave(e){
    const c=held.get(e.pointerId);
    if(c&&!e.relatedTarget&&!c.node.hasPointerCapture?.(e.pointerId))release(e)
  }
  function drop(c){
    const id=c.id;
    held.delete(id);c.id=c.rect=null;c.value=c.level=0;
    c.node.removeAttribute('data-held');
    if(c.painted)c.node.style.removeProperty(c===controls.steer?'--shift':'--force');
    c.visual=c.painted=0;
    if(!held.size){dirty=false;track(false)}
    try{c.node.releasePointerCapture?.(id)}catch{/* The browser may have cancelled first. */}
  }
  function release(e){
    const c=held.get(e.pointerId);if(!c)return;
    drop(c);if(c===controls.reverse)driver._gear();
    driver._change?.(driver)
  }
  function clear(){
    for(const c of held.values())drop(c);
    if(reverse.getAttribute('aria-pressed')!=='false')reverse.setAttribute('aria-pressed','false')
  }
  container.append(host);
  return controls
}

const touchStyle=`
:host{
  position:absolute;inset:auto 0 0;box-sizing:border-box;pointer-events:none;contain:layout style paint;
  display:flex;align-items:flex-end;justify-content:space-between;gap:8px;
  padding:0 max(10px,env(safe-area-inset-right)) max(var(--drive-bottom,10px),env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
  font:650 12px/1 system-ui,sans-serif;color:#f6faf8;user-select:none;-webkit-user-select:none
}
:host([hidden]){display:none}
div{display:grid;grid-template-columns:repeat(2,clamp(50px,15vw,70px));gap:7px}
button{
  position:relative;appearance:none;overflow:hidden;padding:0 3px;white-space:nowrap;text-overflow:ellipsis;
  color:inherit;background:#101b22d6;border:1px solid #ffffff68;border-radius:13px;
  font:inherit;min-height:44px;touch-action:none;pointer-events:auto;-webkit-touch-callout:none
}
button[data-held],button[aria-pressed=true]{border-color:currentColor;box-shadow:inset 0 0 0 1px}
button::before{
  content:"";position:absolute;inset:0;background:currentColor;opacity:.29;
  transform-origin:bottom;transform:scaleY(var(--force,0))
}
[data-drive=reverse][aria-pressed=true]{background:var(--drive-brake,#ffc183);color:#182027}
[data-drive=steer]{height:60px;width:clamp(112px,36vw,192px);font:500 24px/1 system-ui;word-spacing:clamp(58px,22vw,140px)}
[data-drive=steer]::after{
  content:"";position:absolute;left:50%;top:10px;bottom:10px;width:21px;border-radius:12px;
  background:var(--drive-accent,#baf6c5);transform:translateX(calc(-50% + var(--shift,0px)))
}
[data-drive=throttle],[data-drive=brake]{height:clamp(66px,18vw,88px)}
[data-drive=throttle]{color:var(--drive-accent,#baf6c5)}
[data-drive=brake],[data-drive=handbrake]{color:var(--drive-brake,#ffc183)}
`;
