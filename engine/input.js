import {Euler,Raycaster,Vector2,Vector3} from 'three';
import {clamp,damp} from './math.js';

export const defaultBindings=Object.freeze({
  forward:['KeyW','ArrowUp','PadAxis1-','TouchY-'], back:['KeyS','ArrowDown','PadAxis1+','TouchY+'],
  left:['KeyA','ArrowLeft','PadAxis0-','TouchX-'], right:['KeyD','ArrowRight','PadAxis0+','TouchX+'],
  lookLeft:['KeyJ','PadAxis2-'], lookRight:['KeyL','PadAxis2+'],
  lookUp:['KeyI','PadAxis3-'], lookDown:['KeyK','PadAxis3+'],
  zoomIn:['Equal','NumpadAdd','PadButton6'], zoomOut:['Minus','NumpadSubtract','PadButton7'],
  select:['Enter','NumpadEnter','Tap','PadButton0'], jump:['Space','PadButton1'],
  run:['ShiftLeft','ShiftRight','PadButton10'], pause:['Escape','PadButton9']
});
for(const tokens of Object.values(defaultBindings))Object.freeze(tokens);

const buttons=['Mouse0','Mouse2','Mouse1','Mouse3','Mouse4'];
const shortcut=e=>e.altKey||e.ctrlKey||e.metaKey;
const motion=()=>({x:0,y:0,wheel:0,pinch:0});
function clear(d){d.x=d.y=d.wheel=d.pinch=0}
function scale(x,y,deadzone){
  const n=Math.hypot(x,y);
  return n>deadzone?(Math.min(n,1)-deadzone)/((1-deadzone)*n):0
}
function codes(name,tokens){
  const list=Array.isArray(tokens)?[...new Set(tokens)]:[tokens];
  if(typeof name!=='string'||!name.trim()||list.some(t=>typeof t!=='string'||!t.trim()))
    throw TypeError('Expected action and control names');
  return list
}

// Device events write to the next sample. Aggregate *before* recording edges:
// replacing one binding with another held binding must not retrigger an action.
export class Input{
  constructor(canvas=null,{bindings=defaultBindings,replaceBindings=false,deadzone=.16,gamepad,touch='orbit',touchRadius=56,hover=true,preventDefault=true,label}={}){
    if(!(Number.isFinite(deadzone)&&deadzone>=0&&deadzone<1&&Number.isFinite(touchRadius)&&touchRadius>0))
      throw RangeError('Expected 0 <= deadzone < 1 and a positive touch radius');
    if(gamepad!==undefined&&gamepad!==false&&!(Number.isInteger(gamepad)&&gamepad>=0))throw RangeError('Invalid gamepad index');
    if(!['orbit','split',false].includes(touch))throw TypeError('Invalid touch mode');
    this.canvas=canvas;this.deadzone=deadzone;this._pad=gamepad;this._touch=touch;this._radius=touchRadius;
    this.paused=this.disposed=false;this._actions=new Map();this._held=new Map();
    this._byToken=new Map();this._pads=[];this._unlisten=[];
    this._first={id:null};this._second={id:null};this._changes=[];this._active=0;
    this.pointer={x:0,y:0,u:0,v:0,ndc:new Vector2(),inside:false,tap:null,press:null,pressX:null,pressY:null,cancelled:false};
    this._tap=new Vector2();this._press=new Vector2();
    this.delta=motion();this._pending=motion();
    const hasCustomTouch=Object.values(bindings).some(t=>(Array.isArray(t)?t:[t]).some(x=>typeof x==='string'&&x.startsWith('Touch')));
    const touchDefaults={forward:'TouchY-',back:'TouchY+',left:'TouchX-',right:'TouchX+'};
    for(const [name,tokens] of Object.entries(bindings)){
      const list=codes(name,tokens);
      if(!replaceBindings&&!hasCustomTouch&&touch!==false&&touchDefaults[name]&&!list.includes(touchDefaults[name])){
        list.push(touchDefaults[name])
      }
      this._actions.set(name,{tokens:list,next:0,value:0,edges:0,pending:0})
    }
    this._index();
    if(canvas)this._attach(canvas,preventDefault,label,hover)
  }
  get active(){return this._active>0}
  get bindings(){return Object.fromEntries([...this._actions].map(([name,a])=>[name,a.tokens.slice()]))}
  bind(name,tokens){
    const list=codes(name,tokens),a=this._actions.get(name);
    if(a)a.tokens=list;
    else this._actions.set(name,{tokens:list,next:0,value:0,edges:0,pending:0});
    this._index();return this
  }
  _index(){
    this._byToken.clear();this._pads.length=0;this._scan=true;
    for(const a of this._actions.values()){
      for(const token of a.tokens){
        if(!this._byToken.has(token)){
          this._byToken.set(token,[]);
          const m=/^Pad(?:Button(\d+)|Axis(\d+)([+-]))$/.exec(token);
          if(m)this._pads.push({token,index:Number(m[1]??m[2]),sign:m[1]?0:m[3]==='+'?1:-1})
        }
        this._byToken.get(token).push(a)
      }
      this._read(a)
    }
    this._mouseBits=0;
    for(let i=0;i<buttons.length;i++)if(this._byToken.has(buttons[i]))this._mouseBits|=1<<i;
    for(const token of this._held.keys())if(!this._byToken.has(token))this._held.delete(token)
  }
  _read(a){
    let n=0;
    for(const token of a.tokens)n=Math.max(n,this._held.get(token)||0);
    if(n===a.next)return;
    if(!a.next){a.pending|=1;this._active++}
    if(!n){a.pending|=2;this._active--}
    if(!a.queued){a.queued=true;this._changes.push(a)}
    a.next=n
  }
  set(token,value){
    const targets=this._byToken.get(token);
    if(this.paused||!targets)return this;
    const v=Number.isFinite(value)?clamp(value):0;
    if((this._held.get(token)||0)!==v){
      this._held.set(token,v);
      for(const a of targets)this._read(a)
    }
    return this
  }
  pulse(token){return this.set(token,1).set(token,0)}
  value(name){return this._actions.get(name)?.value??0}
  axis(negative,positive){return this.value(positive)-this.value(negative)}
  down(name){return this.value(name)>0}
  pressed(name){return !!(this._actions.get(name)?.edges&1)}
  released(name){return !!(this._actions.get(name)?.edges&2)}
  _poll(pads){
    if(pads===undefined){
      try{pads=this._win?.navigator.getGamepads?.()}catch{/* A permissions policy may block Gamepad. */}
    }
    let pad;
    if(this._pad!==undefined)pad=pads?.[this._pad];
    else if(pads)for(const p of pads)if(p&&p.connected!==false){pad=p;break}
    this._scan=!!pad&&pad.connected!==false;
    let changed=false;
    for(const {token,index,sign} of this._pads){
      let v=0;
      if(this._scan){
        if(sign){
          const x=pad.axes[index]||0,y=index<4?(pad.axes[index^1]||0):0;
          v=Math.max(0,sign*x*scale(x,y,this.deadzone))
        }else{
          const button=pad.buttons[index];
          v=clamp(button?.value||Number(!!button?.pressed))
        }
      }
      if((this._held.get(token)||0)!==v){this._held.set(token,v);changed=true}
    }
    // A single gamepad sample may transfer an action between buttons.
    if(changed)for(const a of this._actions.values())this._read(a)
  }
  frame(pads){
    if(this.paused)return this;
    if((this._scan||pads!==undefined)&&this._pads.length&&this._pad!==false&&(!this.canvas||this._focused()))this._poll(pads);
    // Keep an edge queued for one extra sample to expire it. Idle frames
    // touch no actions, regardless of the number of registered bindings.
    const changes=this._changes;
    for(let i=changes.length-1;i>=0;i--){
      const a=changes[i];a.value=a.next;a.edges=a.pending;a.pending=0;
      if(!a.edges){a.queued=false;changes[i]=changes[changes.length-1];changes.pop()}
    }
    const d=this.delta,pending=this._pending;
    d.x=pending.x;d.y=pending.y;d.wheel=pending.wheel;d.pinch=pending.pinch;clear(pending);
    this.pointer.tap=this._tapX==null?null:this._tap.set(this._tapX,this._tapY);
    this._tapX=null;
    this.pointer.press=this._pressNdcX==null?null:this._press.set(this._pressNdcX,this._pressNdcY);
    this.pointer.pressX=this._pressClientX??null;
    this.pointer.pressY=this._pressClientY??null;
    this._pressNdcX=this._pressNdcY=this._pressClientX=this._pressClientY=null;
    this.pointer.cancelled=!!this._cancelled;this._cancelled=false;
    if(this._dirty){
      this._dirty=false;
      const r=this.canvas.getBoundingClientRect(),p=this.pointer,center=this.locked;
      p.x=center?r.width/2:this._x-r.left;p.y=center?r.height/2:this._y-r.top;
      p.u=r.width?p.x/r.width:0;p.v=r.height?p.y/r.height:0;
      p.ndc.set(2*p.u-1,1-2*p.v);
      p.inside=r.width>0&&r.height>0&&p.u>=0&&p.u<=1&&p.v>=0&&p.v<=1
    }
    return this
  }
  _focused(){return !this.paused&&!this._away&&!this._doc.hidden&&this._root.activeElement===this.canvas}
  _aim(e){this._dirty=true;this._x=e.clientX;this._y=e.clientY}
  _mouse(p,mask){
    // A real mouse and a pen may hold independent buttons concurrently.
    p.buttons=mask;
    let bits=this._mouseBits;
    if(!bits)return;
    const q=this._other(p);
    if(q.id!==null&&!q.touch)mask|=q.buttons;
    for(let i=0;bits;i++,bits>>=1)if(bits&1)this.set(buttons[i],(mask>>i)&1)
  }
  _stick(x,y){
    const f=scale(x,y,this.deadzone);
    this.set('TouchX-',-x*f).set('TouchX+',x*f).set('TouchY-',-y*f).set('TouchY+',y*f)
  }
  _contact(id){
    return this._first.id===id?this._first:this._second.id===id?this._second:null
  }
  _other(p){return p===this._first?this._second:this._first}
  _start(e){
    const touch=e.pointerType==='touch';
    if(this.paused||this._doc.hidden||e.defaultPrevented||e.target!==this.canvas||(!this._touch&&touch)||shortcut(e))return;
    if(!touch&&e.button!==0&&!this._byToken.has('Mouse'+e.button))return;
    this.canvas.focus({preventScroll:true});
    if(!this._focused())return;
    const id=e.pointerId,x=e.clientX,y=e.clientY;
    const old=this._contact(id);
    if(old)this._drop(old,true);
    const p=this._first.id===null?this._first:this._second,q=this._other(p);
    if(p.id!==null)return;
    let stick=false;
    if(touch&&this._touch==='split'&&!this._joystick){
      const r=this.canvas.getBoundingClientRect();stick=x<r.left+r.width/2
    }
    const primary=!stick&&e.button===0;
    p.id=id;p.x=p.x0=x;p.y=p.y0=y;p.touch=touch;p.stick=stick;p.primary=primary;
    p.tap=primary&&!this.locked&&(q.id===null||!!this._joystick);
    if(!stick)q.tap=false;
    if(primary){
      this.set('Pointer',1);
      // Latch press position at event time so slow frames never miss where the user clicked.
      const r=this.canvas.getBoundingClientRect();
      if(r.width>0&&r.height>0){
        const px=this.locked?r.width/2:x-r.left,py=this.locked?r.height/2:y-r.top;
        this._pressClientX=px;this._pressClientY=py;
        this._pressNdcX=2*(px/r.width)-1;this._pressNdcY=1-2*(py/r.height)
      }
    }
    if(stick)this._joystick=p;
    else this._aim(e);
    if(!touch)this._mouse(p,e.buttons||1<<buttons.indexOf('Mouse'+e.button));
    p.fallback=!this.locked;
    // hasPointerCapture() can be true for a pending request that never wins.
    // Keep window movement until the browser delivers gotpointercapture.
    if(p.fallback)try{this.canvas.setPointerCapture?.(id)}catch{/* Window fallback. */}
    this._watch()
  }
  _move(e){
    const p=this._contact(e.pointerId),d=this._pending;
    if(this.paused||this._doc.hidden||this._away||(!p&&e.pointerType==='touch'))return;
    if(!p?.stick)this._aim(e);
    if(p&&!p.touch&&e.type==='pointermove'){
      if(e.buttons===0){this._drop(p,true);return}
      this._mouse(p,e.buttons);
      if(e.buttons!==1)p.tap=false
    }
    if(this.locked){
      if(e.type==='pointermove'){d.x+=e.movementX;d.y+=e.movementY}
      return
    }
    if(!p)return;
    const x=e.clientX,y=e.clientY,dx=x-p.x,dy=y-p.y;
    if((x-p.x0)**2+(y-p.y0)**2>64)p.tap=false;
    if(p.stick)this._stick((x-p.x0)/this._radius,(y-p.y0)/this._radius);
    else if(this._other(p).id!==null&&!this._joystick){
      const q=this._other(p);
      const a=Math.max(64,(p.x-q.x)**2+(p.y-q.y)**2),b=Math.max(64,(x-q.x)**2+(y-q.y)**2);
      d.pinch+=Math.log(b/a)*.5;d.x+=dx*.5;d.y+=dy*.5
    }else{d.x+=dx;d.y+=dy}
    p.x=x;p.y=y
  }
  _end(e){
    const p=this._contact(e.pointerId);
    if(!p)return;
    // The browser can surrender capture during a drag. Keep tracking on the
    // window without interpreting that interrupted drag as a tap.
    if(e.type==='lostpointercapture'&&e.isTrusted&&e.buttons&&!this.locked){
      p.fallback=true;p.tap=false;this._watch();return
    }
    if(e.type==='pointerup'){
      this._move(e);
      if(p.tap){
        // Keep the release location even if the mouse moves again before frame().
        const r=this.canvas.getBoundingClientRect(),u=(p.x-r.left)/r.width,v=(p.y-r.top)/r.height;
        if(u>=0&&u<=1&&v>=0&&v<=1){
          this._tapX=2*u-1;this._tapY=1-2*v;this.pulse('Tap')
        }
      }
    }
    this._drop(p,e.type!=='pointerup')
  }
  _drop(p,cancelled){
    const q=this._other(p);p.id=null;
    if(p.primary&&(q.id===null||!q.primary)){
      this._cancelled=cancelled;this.set('Pointer',0)
    }
    if(p.stick){this._joystick=null;this._stick(0,0)}
    if(!p.touch)this._mouse(p,0);
    this._watch()
  }
  _attach(canvas,prevent,label,hover){
    const doc=this._doc=canvas.ownerDocument,win=this._win=doc.defaultView;
    this._root=canvas.getRootNode();
    const on=(target,type,fn,opts)=>{
      target.addEventListener(type,fn,opts);
      this._unlisten.push(()=>target.removeEventListener(type,fn,opts))
    };
    const add=(name,value)=>{
      if(canvas.hasAttribute(name))return;
      canvas.setAttribute(name,value);
      this._unlisten.push(()=>{if(canvas.getAttribute(name)===value)canvas.removeAttribute(name)})
    };
    add('tabindex','0');
    if(label&&!canvas.hasAttribute('aria-labelledby'))add('aria-label',label);
    if(this._touch&&prevent){
      const old=canvas.style.touchAction;
      this._captureTouch=active=>{
        if(canvas.style.touchAction===(active?old:'none'))canvas.style.touchAction=active?'none':old
      };
      this._captureTouch(true)
    }
    const key=e=>{
      if(!this._focused()||e.target!==canvas||!this._byToken.has(e.code))return;
      const down=e.type==='keydown';
      if(!down)this.set(e.code,0);
      if(e.isComposing||e.defaultPrevented||shortcut(e)||e.code==='Tab')return;
      if(prevent&&e.code!=='Escape')e.preventDefault();
      if(down&&!e.repeat)this.set(e.code,1)
    };
    on(canvas,'keydown',key);on(canvas,'keyup',key);
    const passive={passive:true},capture={capture:true,passive:true};
    const move=e=>this._move(e),finish=e=>this._end(e);
    const outside=e=>{
      if(e.target!==canvas&&this._contact(e.pointerId)?.fallback&&
        (this._root===doc||e.composedPath()[0]!==canvas))this._move(e)
    };
    const leave=e=>{if(!e.relatedTarget&&this._contact(e.pointerId)?.fallback)this._end(e)};
    const stop=e=>{if(e.target!==canvas)this._end(e)};
    let watching=false,dragging=false,fallback=false;
    this._watch=()=>{
      const active=!this.paused&&(this._first.id!==null||this._second.id!==null);
      const watch=active||!this.paused&&(hover||this.locked);
      if(watch!==watching){
        canvas[watch?'addEventListener':'removeEventListener']('pointermove',move,passive);
        watching=watch
      }
      const a=this._first,b=this._second;
      const outsideNeeded=active&&(a.id!==null&&a.fallback||b.id!==null&&b.fallback);
      if(outsideNeeded!==fallback){
        const method=outsideNeeded?'addEventListener':'removeEventListener';
        win[method]('pointermove',outside,capture);win[method]('pointerout',leave,capture);
        fallback=outsideNeeded
      }
      if(active===dragging)return;
      const listen=active?'addEventListener':'removeEventListener';
      canvas[listen]('pointerup',finish,passive);
      canvas[listen]('pointercancel',finish,passive);
      canvas[listen]('lostpointercapture',finish,passive);
      win[listen]('pointerup',stop,capture);
      win[listen]('pointercancel',stop,capture);
      dragging=active
    };
    this._watch();
    on(canvas,'pointerdown',e=>this._start(e),passive);
    on(canvas,'gotpointercapture',e=>{
      const p=this._contact(e.pointerId);
      if(p&&canvas.hasPointerCapture?.(e.pointerId)){p.fallback=false;this._watch()}
    },passive);
    on(canvas,'pointerleave',e=>{
      if(!this.locked&&!this._contact(e.pointerId)&&e.pointerType!=='touch')this._dirty=this.pointer.inside=false
    },passive);
    on(canvas,'contextmenu',e=>{if(prevent&&this._focused()&&this._byToken.has('Mouse2')&&!shortcut(e))e.preventDefault()});
    on(canvas,'wheel',e=>{
      if(!this._focused()||shortcut(e)||e.defaultPrevented)return;
      // Some engines supply compatibility pixels until the unit is read.
      const mode=e.deltaMode,dy=e.deltaY;
      if(!dy)return;
      if(prevent)e.preventDefault();
      this._aim(e);
      this._pending.wheel+=dy*(mode===1?16:mode===2?canvas.getBoundingClientRect().height:1);
      this.pulse(dy<0?'WheelUp':'WheelDown')
    },{passive:!prevent});
    const reset=()=>{this.reset();this.unlock()};
    on(canvas,'blur',reset);
    on(win,'pagehide',reset);
    on(canvas,'focus',()=>{this._root=canvas.getRootNode();this._scan=true});
    on(win,'blur',()=>{this._away=true;reset()});
    on(win,'focus',()=>{this._away=false;this._scan=true});
    on(win,'gamepadconnected',()=>{this._scan=true});
    on(doc,'visibilitychange',()=>{if(doc.hidden)reset();else this._scan=true});
    on(doc,'pointerlockchange',()=>{
      if(this.locked){
        if(this.paused){this.unlock();return}
        this.reset();this._dirty=true;this._wasLocked=true
      }
      else if(this._wasLocked){this._wasLocked=false;this.reset()}
      this._lockDone?.(this.locked)
    });
    on(doc,'pointerlockerror',()=>this._lockDone?.(false))
  }
  get locked(){return !!this.canvas&&(this._virtualLock||this._root.pointerLockElement===this.canvas)}
  async lock(){
    if(!this.canvas?.requestPointerLock||this.paused||this._doc.hidden||this._lockDone)return false;
    // Never invoke native OS pointer lock (Win32 ClipCursor) inside automated headless/WebDriver browsers.
    if(this._win?.navigator?.webdriver){
      this.canvas.focus({preventScroll:true});
      this._virtualLock=true;this.reset();this._dirty=true;this._wasLocked=true;
      return true;
    }
    if(this._root.pointerLockElement)return this.locked;
    this.canvas.focus({preventScroll:true});
    // Older implementations only dispatch pointerlockchange / pointerlockerror.
    return new Promise(resolve=>{
      const done=this._lockDone=ok=>{if(this._lockDone===done){this._lockDone=null;resolve(ok)}};
      try{
        this.canvas.requestPointerLock()?.then(()=>{
          if(this.paused)this.unlock();
          done(this.locked)
        },()=>done(false))
      }catch{done(false)}
    })
  }
  unlock(){this._lockDone?.(false);if(this._virtualLock){this._virtualLock=false;this._wasLocked=false;this.reset();return}if(this.locked)this._doc.exitPointerLock?.()}
  reset(){
    this._held.clear();this._scan=true;
    this._active=this._changes.length=0;
    for(const a of this._actions.values()){a.next=a.value=a.pending=a.edges=0;a.queued=false}
    clear(this._pending);clear(this.delta);this._dirty=this.pointer.inside=false;
    this._tapX=this.pointer.tap=null;
    this._pressNdcX=this._pressNdcY=this._pressClientX=this._pressClientY=null;
    this.pointer.press=this.pointer.pressX=this.pointer.pressY=null;
    this._cancelled=this.pointer.cancelled=false;
    for(const p of [this._first,this._second]){
      if(p.id===null)continue;
      const id=p.id;p.id=null;
      try{if(this.canvas.hasPointerCapture?.(id))this.canvas.releasePointerCapture(id)}catch{/* Already lost. */}
    }
    this._joystick=null;this._watch?.();return this
  }
  pause(flag=true){
    this.paused=this.disposed||flag;
    this._captureTouch?.(!this.paused);
    if(this.paused){this.reset();this.unlock()}
    else this._watch?.();
    return this
  }
  /** Trigger haptic dual-rumble on the active Gamepad (safe no-op if unavailable). */
  rumble(intensity=.6,durationMs=120,weakIntensity=intensity*.5){
    if(this.paused||this.disposed||this._pad===false)return false;
    const pads=this._win?.navigator?.getGamepads?.();
    if(!pads)return false;
    const pad=typeof this._pad==='number'?pads[this._pad]:Array.from(pads).find(p=>p&&p.connected);
    const act=pad?.vibrationActuator;
    if(!act?.playEffect)return false;
    try{
      act.playEffect('dual-rumble',{
        startDelay:0,
        duration:Math.max(10,Math.min(2000,Number(durationMs)||120)),
        strongMagnitude:Math.max(0,Math.min(1,Number(intensity)||0)),
        weakMagnitude:Math.max(0,Math.min(1,Number(weakIntensity)||0))
      }).catch(()=>{});
      return true
    }catch{return false}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.pause();
    for(const off of this._unlisten)off();
    this._unlisten.length=0;this._watch=null
  }
  pick(camera,roots,ndc=this.pointer.tap){
    if(this.paused||(!ndc&&!this.pointer.inside))return null;
    const ray=this._ray??=new Raycaster(),items=Array.isArray(roots)?roots:[roots];
    camera.updateWorldMatrix(true,false);ray.layers.mask=camera.layers.mask;
    ray.setFromCamera(ndc??this.pointer.ndc,camera);
    for(const obj of items)obj.updateWorldMatrix(true,true);
    for(const hit of ray.intersectObjects(items,true)){
      const m=hit.object.material;
      if((Array.isArray(m)?m[hit.face?.materialIndex]:m)?.visible===false)continue;
      if(Math.abs((this._clip??=new Vector3()).copy(hit.point).project(camera).z)>1)continue;
      let node=hit.object;
      while(node?.visible)node=node.parent;
      if(!node)return hit
    }
    return null
  }
}

const limit=Math.PI*.5-.001;
function ease(from,to,rate,dt){
  const next=rate?damp(from,to,rate,dt):to;
  return Math.abs(next-to)<1e-6?to:next
}
// Y-up, unparented camera. No listeners, timers or frame allocation in the rig.
export class CameraRig{
  constructor(camera,{mode='orbit',target=new Vector3(),speed=4,sensitivity=.004,turnSpeed=2,
    minDistance=.3,maxDistance=200,damping=14,collide}={}){
    if(mode!=='orbit'&&mode!=='explore')throw TypeError('Expected orbit or explore');
    if(!(minDistance>0&&maxDistance>=minDistance&&[minDistance,maxDistance,damping,speed,sensitivity,turnSpeed]
      .every(n=>Number.isFinite(n)&&n>=0)))throw RangeError('Invalid camera rig options');
    this.camera=camera;this.mode=mode;this.target=target;this.collide=collide;
    this.minDistance=minDistance;this.maxDistance=maxDistance;this.damping=damping;
    this.speed=speed;this.turnSpeed=turnSpeed;this.sensitivity=sensitivity;
    this._angles=new Euler(0,0,0,'YXZ');this._to=new Vector3();this.sync()
  }
  get moving(){
    return this.yaw!==this._yaw||this.pitch!==this._pitch||this.mode==='orbit'&&this._distance!==this.distance
  }
  sync(){
    const d=this._to.subVectors(this.camera.position,this.target),radius=d.length();
    this.distance=this._distance=clamp(radius||3,this.minDistance,this.maxDistance);
    if(this.mode==='explore'||!radius)d.set(0,0,1).applyQuaternion(this.camera.quaternion);
    this._yaw=this.yaw=Math.atan2(d.x,d.z);
    this._pitch=this.pitch=clamp(-Math.atan2(d.y,Math.hypot(d.x,d.z)),-limit,limit);
    return this
  }
  update(input,dt){
    if(input.paused)return this;
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected nonnegative seconds');
    const orbit=this.mode==='orbit',d=input.delta,eye=this.camera.position,to=this._to;
    const x=input.axis('left','right'),z=input.axis('back','forward');
    this.yaw-=d.x*this.sensitivity+(input.axis('lookLeft','lookRight')+(orbit?x:0))*this.turnSpeed*dt;
    this.pitch=clamp(this.pitch-d.y*this.sensitivity+input.axis('lookDown','lookUp')*this.turnSpeed*dt,-limit,limit);
    this._yaw=ease(this._yaw,this.yaw,this.damping,dt);
    this._pitch=ease(this._pitch,this.pitch,this.damping,dt);
    this.camera.quaternion.setFromEuler(this._angles.set(this._pitch,this._yaw,0,'YXZ'));
    if(orbit){
      const zoom=d.wheel*.0015-d.pinch+(input.axis('zoomIn','zoomOut')-z)*1.5*dt;
      this.distance=clamp(this.distance*Math.exp(zoom),this.minDistance,this.maxDistance);
      this._distance=ease(this._distance,this.distance,this.damping,dt);
      to.set(0,0,this._distance).applyQuaternion(this.camera.quaternion).add(this.target)
    }else{
      const k=dt*this.speed*(input.down('run')?2:1)/Math.max(1,Math.hypot(x,z));
      const s=Math.sin(this._yaw),c=Math.cos(this._yaw);
      to.set(eye.x+(c*x-s*z)*k,eye.y,eye.z-(s*x+c*z)*k)
    }
    this.collide?.(orbit?this.target:eye,to);
    eye.copy(to);
    if(orbit&&this.collide)this.camera.lookAt(this.target);
    return this
  }
}
