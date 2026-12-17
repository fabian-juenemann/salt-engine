import {clamp} from './math.js';

export const flightKeys=Object.freeze({
  pull:'KeyS',push:'KeyW',left:'KeyA',right:'KeyD',rudderLeft:'KeyQ',rudderRight:'KeyE',
  power:'KeyR',idle:'KeyF',brake:'KeyB',flaps:'KeyG',trimUp:'KeyI',trimDown:'KeyK',
  view:'KeyC',pilot:'KeyP',pause:'Space'
});
const axes=new Set(['pull','push','left','right','rudderLeft','rudderRight','power','idle','trimUp','trimDown','brake']);
const aliases={ArrowDown:'pull',ArrowUp:'push',ArrowLeft:'left',ArrowRight:'right',ShiftLeft:'power',ControlLeft:'idle'};
const axis=x=>!Number.isFinite(x)||Math.abs(x)<.14?0:Math.sign(x)*clamp((Math.abs(x)-.14)/.86);
const button=b=>Number.isFinite(b?.value)?clamp(b.value):Number(!!b?.pressed);
const noop=()=>{},noModal=()=>false;
const standard=pad=>pad?.connected!==false&&pad?.mapping==='standard'&&pad.axes.length>=4&&pad.buttons.length>=8;

// Camera gestures remain live while physics is paused. Keyboard focus is
// local unless a host explicitly binds a window. All UI elements are optional.
export function bindFlightControls(canvas,{camera,keys=flightKeys,keyboard=canvas,action=noop,request=noop,
  modal=noModal,signal,stick,thumb,throttle,holds=[],gamepad}={}){
  const doc=canvas?.ownerDocument,win=doc?.defaultView;
  if(!win||!canvas?.addEventListener||!canvas.focus||keyboard!==false&&!keyboard?.addEventListener)
    throw TypeError('Expected a canvas and keyboard target');
  if([action,request,modal].some(f=>typeof f!=='function'))throw TypeError('Expected flight callbacks');
  if(gamepad!==undefined&&gamepad!==false&&(!Number.isSafeInteger(gamepad)||gamepad<0))
    throw RangeError('Expected a gamepad slot or false');
  const buttons=Array.from(holds),map=new Map(),bindings=new Map();
  if(buttons.some(b=>!axes.has(b?.dataset?.hold))||
     [stick,thumb,throttle,...buttons].some(el=>el&&el.ownerDocument!==doc))
    throw TypeError('Expected local flight controls with known hold actions');
  for(const [name,code] of Object.entries(keys)){
    if(typeof code!=='string'||!code||map.has(code))throw RangeError('Expected unique flight key codes');
    map.set(code,name)
  }
  for(const [code,name] of Object.entries(aliases))if(!map.has(code))map.set(code,name);
  for(const [code,name] of map){
    const entry=bindings.get(name);
    if(entry)entry.push(code);else bindings.set(name,[code])
  }
  const held=new Set(),pads=new Set(),raw={},drag=new Map(),captures=new Map(),off=[];
  const root=canvas.getRootNode?.()??doc;
  let sx=0,sy=0,stickId=null,power,powerId=null,lastButtons=0,padIndex=-1;
  let disposed=false,away=false,scan=gamepad!==false;
  const on=(target,type,fn,opts)=>{
    target.addEventListener(type,fn,opts);
    off.push(()=>target.removeEventListener(type,fn,opts))
  };
  function release(node,id){
    if(id!==null&&node?.hasPointerCapture?.(id))node.releasePointerCapture(id)
  }
  function clear(){
    held.clear();pads.clear();
    for(const [id,node] of captures)release(node,id);
    captures.clear();drag.clear();
    sx=sy=lastButtons=0;stickId=powerId=null;power=undefined;
    if(thumb)thumb.style.transform='';
    stick?.classList.remove('moving');
    for(const node of buttons)node.removeAttribute('data-down')
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    for(const stop of off)stop();
    off.length=0;clear()
  }
  const api={sample,clear,dispose};
  if(signal?.aborted){disposed=true;return api}
  if(signal)on(signal,'abort',dispose,{once:true});
  if(!canvas.hasAttribute('tabindex')){
    canvas.setAttribute('tabindex','0');
    off.push(()=>{if(canvas.getAttribute('tabindex')==='0')canvas.removeAttribute('tabindex')})
  }
  const blur=()=>{away=true;clear()};
  const focus=()=>{away=false;scan=gamepad!==false};
  on(win,'blur',blur);on(win,'focus',focus);
  on(win,'pagehide',blur);on(win,'pageshow',focus);
  on(doc,'visibilitychange',()=>{if(doc.hidden)clear();else focus()});
  if(keyboard){
    if(keyboard!==win)on(keyboard,'blur',clear);
    on(keyboard,'keydown',e=>{
      if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey&&!e.code.startsWith('Control')||e.metaKey||
         e.target?.isContentEditable||e.target?.matches?.('input,textarea,select')||modal())return;
      if(e.code==='Escape'){action('escape');return}
      if(e.code==='Slash'||e.key==='?'){e.preventDefault();action('help');return}
      if(e.code==='Space'&&e.target?.matches?.('button:focus-visible,a:focus-visible'))return;
      const name=map.get(e.code);if(!name)return;
      e.preventDefault();
      if(axes.has(name)){held.add(e.code);request()}
      else if(!e.repeat)action(name)
    });
    on(keyboard,'keyup',e=>held.delete(e.code))
  }
  function pointer(node,begin,move,end){
    const old=node.style.touchAction;
    node.style.touchAction='none';
    off.push(()=>{if(node.style.touchAction==='none')node.style.touchAction=old});
    on(node,'pointerdown',e=>{
      if(e.button>0||modal())return;
      try{node.setPointerCapture(e.pointerId)}catch{return}
      captures.set(e.pointerId,node);begin(e)
    });
    if(move)on(node,'pointermove',move);
    const finish=e=>{
      if(captures.get(e.pointerId)!==node)return;
      captures.delete(e.pointerId);end(e)
    };
    for(const kind of ['pointerup','pointercancel','lostpointercapture'])on(node,kind,finish)
  }
  if(camera){
    on(canvas,'contextmenu',e=>e.preventDefault());
    on(canvas,'wheel',e=>{
      if(!modal()&&!e.ctrlKey){
        const mode=e.deltaMode;
        e.preventDefault();camera.dolly(e.deltaY*(mode===1?22:mode===2?canvas.clientHeight:1))
      }
    },{passive:false});
    on(canvas,'dblclick',()=>{if(!modal())camera.reset()});
    pointer(canvas,e=>{
      canvas.focus({preventScroll:true});drag.set(e.pointerId,{x:e.clientX,y:e.clientY})
    },e=>{
      const p=drag.get(e.pointerId);if(!p||modal())return;
      if(drag.size===1)camera.drag(e.clientX-p.x,e.clientY-p.y);
      else if(drag.size===2)for(const q of drag.values())if(q!==p){
        const d=Math.hypot(p.x-q.x,p.y-q.y),d2=Math.hypot(e.clientX-q.x,e.clientY-q.y);
        if(d>8&&d2>8)camera.dolly(835*Math.log(d/d2))
      }
      p.x=e.clientX;p.y=e.clientY
    },e=>drag.delete(e.pointerId))
  }
  if(stick){
    function steer(e){
      if(e.pointerId!==stickId)return;
      const r=stick.getBoundingClientRect(),size=.36*r.width;
      if(!size)return;
      const x=(e.clientX-r.left-r.width*.5)/size,y=(e.clientY-r.top-r.height*.5)/size;
      const length=Math.max(1,Math.hypot(x,y));
      sx=x/length;sy=y/length;
      if(thumb)thumb.style.transform='translate('+sx*size+'px,'+sy*size+'px)';
      request()
    }
    pointer(stick,e=>{
      stickId=e.pointerId;stick.classList.add('moving');steer(e)
    },steer,e=>{
      if(stickId!==e.pointerId)return;
      stickId=null;sx=sy=0;stick.classList.remove('moving');
      if(thumb)thumb.style.transform=''
    })
  }
  if(throttle){
    function slide(e){
      if(e.pointerId!==powerId)return;
      const r=throttle.getBoundingClientRect();
      if(r.height<=14)return;
      power=clamp(1-(e.clientY-r.top-7)/(r.height-14));request()
    }
    pointer(throttle,e=>{powerId=e.pointerId;slide(e)},slide,e=>{
      if(powerId===e.pointerId){powerId=null;power=undefined}
    })
  }
  for(const node of buttons){
    const name=node.dataset.hold;
    const start=()=>{pads.add(name);node.dataset.down='';request()};
    const end=()=>{pads.delete(name);node.removeAttribute('data-down')};
    pointer(node,start,null,end);
    on(node,'keydown',e=>{if(e.key===' '||e.key==='Enter')start()});
    on(node,'keyup',end);on(node,'blur',end)
  }
  if(gamepad!==false){
    const rescan=()=>{scan=true;padIndex=-1;lastButtons=0};
    on(win,'gamepadconnected',rescan);on(win,'gamepaddisconnected',rescan)
  }
  const down=name=>{
    const codes=bindings.get(name);
    return Number(pads.has(name)||!!codes&&(held.has(codes[0])||held.has(codes[1])))
  };
  function poll(){
    if(gamepad===false||!scan||keyboard===canvas&&root.activeElement!==canvas)return null;
    let list;
    try{list=win.navigator?.getGamepads?.()}catch{/* Gamepad access may be restricted. */}
    if(!standard(list?.[padIndex])){
      padIndex=-1;lastButtons=0;
      if(gamepad!==undefined)padIndex=gamepad;
      else if(list)for(let i=0;i<list.length;i++)if(standard(list[i])){padIndex=i;break}
    }
    const pad=list?.[padIndex];
    if(!standard(pad)){scan=false;return null}
    return pad
  }
  function sample(dt){
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected frame time in seconds');
    if(disposed||away||doc.hidden||modal()){
      raw.pitch=raw.roll=raw.yaw=raw.trim=raw.thrust=raw.brake=0;raw.throttle=undefined;
      return raw
    }
    raw.pitch=clamp(down('pull')-down('push')+sy,-1,1);
    raw.roll=clamp(down('left')-down('right')-sx,-1,1);
    raw.yaw=down('rudderLeft')-down('rudderRight');
    raw.trim=down('trimUp')-down('trimDown');
    raw.thrust=down('power')-down('idle');
    raw.throttle=power;raw.brake=down('brake');
    const pad=poll();
    if(pad){
      const a=pad.axes,b=pad.buttons;
      raw.roll=clamp(raw.roll-axis(a[0]),-1,1);raw.pitch=clamp(raw.pitch+axis(a[1]),-1,1);
      raw.yaw=clamp(raw.yaw+Number(b[4].pressed)-Number(b[5].pressed),-1,1);
      raw.thrust=clamp(raw.thrust+button(b[7])-button(b[6]),-1,1);
      raw.brake=Math.max(raw.brake,Number(b[1].pressed));
      const lx=axis(a[2]),ly=axis(a[3]);
      if(lx||ly)camera?.drag(-lx*dt*510,ly*dt*390);
      const mask=Number(b[0].pressed)|Number(b[2].pressed)<<2|Number(b[3].pressed)<<3;
      const pressed=mask&~lastButtons;lastButtons=mask;
      if(pressed&1)action('flaps');
      if(pressed&4)action('pilot');
      if(pressed&8)action('view')
    }
    return raw
  }
  return api
}
