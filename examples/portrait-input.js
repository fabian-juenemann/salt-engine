import {clamp} from '../engine/math.js'

// A tap invites another pass. A drag rotates the camera. Two fingers
// change distance without committing a tap when either finger lifts.
export function portraitInput(scene,controls){
  const {stage,pointer}=scene
  const canvas=stage.canvas,contacts=new Map(),events=new AbortController()
  const on=(target,name,fn,options)=>target.addEventListener(name,fn,{...options,signal:events.signal})
  let start=null,pinch=null
  function rotate(yaw,pitch){
    if(scene.spin){
      scene.spin=false
      controls.spin.setAttribute('aria-pressed','false')
    }
    scene.yaw=clamp(yaw,-1.66,1.66)
    scene.pitch=clamp(pitch,-.52,.62)
    stage.request()
  }
  function zoom(next){
    scene.distance=clamp(next,.251,1.25)
    controls.closeup.setAttribute('aria-pressed',String(scene.distance<.62))
    stage.request()
  }
  function gap(){
    const [a,b]=contacts.values()
    return Math.max(12,Math.hypot(a.x-b.x,a.y-b.y))
  }
  function anchor(point,tap){
    start={...point,yaw:scene.yaw,pitch:scene.pitch,tap}
  }
  const clear=()=>{
    pointer.x=pointer.y=0
    stage.request()
  }
  on(canvas,'pointerdown',e=>{
    if(e.button!==0||contacts.size>=2)return
    const point={x:e.clientX,y:e.clientY}
    contacts.set(e.pointerId,point)
    canvas.setPointerCapture(e.pointerId)
    if(contacts.size===2){
      pinch={gap:gap(),distance:scene.distance}
      start=null
    }else anchor(point,true)
    clear()
  })
  on(canvas,'pointermove',e=>{
    const point=contacts.get(e.pointerId)
    if(point){
      point.x=e.clientX
      point.y=e.clientY
      if(pinch)return zoom(pinch.distance*pinch.gap/gap())
      if(!start)return
      const x=point.x-start.x,y=point.y-start.y
      if(start.tap&&x*x+y*y<25)return
      start.tap=false
      rotate(start.yaw-x*.006,start.pitch+y*.005)
    }else if(!contacts.size&&scene.gaze&&e.pointerType!=='touch'){
      pointer.x=e.offsetX/canvas.clientWidth*2-1
      pointer.y=1-e.offsetY/canvas.clientHeight*2
      stage.request()
    }
  })
  function release(e){
    if(!contacts.delete(e.pointerId))return
    if(e.type==='pointerup'&&start?.tap&&Math.hypot(start.x-e.clientX,start.y-e.clientY)<6)controls.arrive()
    start=pinch=null
    if(contacts.size===1)anchor(contacts.values().next().value,false)
  }
  for(const name of ['pointerup','pointercancel','lostpointercapture'])on(canvas,name,release)
  on(canvas,'pointerleave',clear)
  on(canvas,'wheel',e=>{
    e.preventDefault()
    const delta=e.deltaMode===1?e.deltaY*16:e.deltaMode===2?e.deltaY*canvas.clientHeight:e.deltaY
    zoom(scene.distance*Math.exp(delta*.0012))
  },{passive:false})
  on(canvas,'keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return
    const step=e.shiftKey?.13:.041
    switch(e.key){
      case 'ArrowLeft':rotate(scene.yaw-step,scene.pitch);break
      case 'ArrowRight':rotate(scene.yaw+step,scene.pitch);break
      case 'ArrowUp':rotate(scene.yaw,scene.pitch+step);break
      case 'ArrowDown':rotate(scene.yaw,scene.pitch-step);break
      case '+':case '=':zoom(scene.distance*.91);break
      case '-':zoom(scene.distance/.91);break
      case 'Home':controls.home.click();break
      case 'Enter':if(!e.repeat)controls.arrive();break
      case ' ':if(!e.repeat)controls.hold.click();break
      default:return
    }
    e.preventDefault()
  })
  return {dispose(){events.abort();contacts.clear()}}
}
