// HSRD-100 by Digital Reality Lab (www.digitalrealitylab.com), licensed under CC BY 4.0.
// HSR0040-Body-004 LOD0. Cropped, simplified and retextured in tools/scan.mjs.
import {Vector3,TextureLoader,SRGBColorSpace} from 'three';
import {previewPose} from '../engine/asset-preview.js';
import {decodeScanGzip} from '../engine/scan-geometry.js';
import {scanStudio} from './scan-light.js';
import {scanSound} from './scan-sound.js';
import {Stage,settled} from '../engine/runtime.js';

const $=id=>document.getElementById(id);
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));

// Fine spikes in the captured curls and brows turn into dark wedges under
// moving light. Relax these strands after reconstructing the original UVs.
function hairMask(x,y,z){
  x=Math.abs(x+.005);
  const hair=clamp((y-.053)*51,0,1);
  const brow=clamp((.011-Math.abs(y-.028))*225,0,1)*clamp((z-.07)*100,0,1)*
    clamp((x-.004)*130,0,1)*clamp((.066-x)*92,0,1);
  const side=clamp((x-.068)*100,0,1)*clamp((z-.002)*95,0,1)*
    clamp((y-.002)*62,0,1)*clamp((.078-z)*105,0,1);
  return Math.max(hair,brow*.86,side*.73)
}

async function geometry(){
  const response=await fetch('./bust.bin');
  if(!response.ok)throw Error('Scandatei fehlt');
  const {geometry:bust,positions:xyz}=await decodeScanGzip(response.body,{mask:hairMask});
  return {bust,xyz}
}

async function studio(){
  const canvas=$('view'),state=$('state');
  const scale=Math.min(devicePixelRatio||1,1.65);
  const stage=new Stage({canvas,opaque:false,antialias:true,linear:true,continuous:false,
    adaptive:true,minFps:36,measure:true,scale,maxScale:scale,maxPixels:3200000/(scale*scale)});
  const {camera,renderer}=stage;
  addEventListener('pagehide',e=>{if(!e.persisted)stage.dispose()});
  const [{bust,xyz},photo]=await Promise.all([geometry(),new TextureLoader().loadAsync('./bust.webp')])
    .catch(error=>{stage.dispose();throw error});
  if(stage.disposed){bust.dispose();photo.dispose();return}
  stage.own(bust);stage.own(photo);
  photo.colorSpace=SRGBColorSpace;photo.flipY=false;
  photo.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
  const lighting=scanStudio(stage,bust,photo,xyz);
  camera.fov=20;camera.near=.04;camera.far=4;camera.updateProjectionMatrix();
  const deg=Math.PI/180;
  const presets=[[19,1,.367],[88,0,.389],[-19,2,.604],[0,0,.198]];
  let yaw,elevation,span,active,shadowUpdates=0,dirty=false,stale=false;
  const target=new Vector3();
  const views=[...document.querySelectorAll('[data-view]')];
  const controls=['az','alt','shade','rim'].map($);
  // Finish texture upload and shader compilation before the first timed draw.
  // The GPU fence yields to the browser. No synchronous readback.
  if(!stage.lost&&!stage.disposed){
    try{
      renderer.initTexture(photo);
      await stage.warmup();await settled(renderer)
    }catch(error){if(!stage.lost){stage.dispose();throw error}}
  }
  if(stage.disposed)return;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const sound=scanSound(stage,$('sound'));
  const line=$('line'),scrub=$('scrub');
  const pressed=(id,state)=>$(id).setAttribute('aria-pressed',String(state));
  const ease=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
  let clay=false,arc=null,sweep=null;
  let az,alt,shade,edge;
  function frame(){
    // Shift the focus down as the shoulders enter the frame.
    target.set(0,Math.max(-.115,.01-.56*Math.max(0,span-.34)),0);
    const distance=span/(2*Math.tan(camera.fov*deg*.5))+.064;
    previewPose(camera,target,distance,yaw*deg,elevation*deg)
  }
  function updateShadow(){
    dirty=true;stale=false;renderer.shadowMap.needsUpdate=true
  }
  function sync(el,value){
    const text=String(Math.round(value));
    if(el.value!==text)el.value=text;
    const label=text+(el.id==='az'||el.id==='alt'?'°':' %');
    const out=$(el.id+'Out');
    if(out.textContent!==label){out.textContent=label;el.setAttribute('aria-valuetext',label)}
  }
  function aim(x,y){
    lighting.light(x,y,shade,edge);
    if(shade)updateShadow();
    else stale=true;
    sync(controls[0],x);sync(controls[1],y)
  }
  function stopArc(){
    if(!arc)return;
    arc=null;pressed('arc',false);sound.motion(false)
  }
  function finish(complete=false){
    if(!sweep)return;
    if(sweep.auto){
      [yaw,elevation,span]=sweep.camera;aim(az,alt);frame()
    }
    if(!sweep.pinned)sound.scan(false,complete);
    sweep=null;scrub.hidden=true;
    lighting.sweep(0,0);lighting.relief=+clay;
    pressed('sweep',false)
  }
  function select(index){
    if(sweep?.auto)finish();
    active=index;
    views.forEach((v,i)=>v.setAttribute('aria-pressed',String(i===index)));
    if(index>=0){
      [yaw,elevation,span]=presets[index];
      sound.click(.94+.09*index)
    }
    frame();stage.request()
  }
  function orbit(dx,dy,ratio=1){
    if(sweep?.auto)finish();
    yaw=(yaw+dx)%360;
    span=clamp(span*ratio,.163,.61);
    // Keep the open crop below the frame, even when viewing the back.
    const limit=16-4*clamp((span-.54)/.07,0,1);
    elevation=clamp(elevation+dy,-limit,limit);
    if(active>=0)select(-1);
    else {frame();stage.request()}
  }
  function home(){
    finish();stopArc();clay=false;lighting.relief=0;pressed('relief',false);
    [az,alt,shade,edge]=controls.map(el=>Number(el.defaultValue));
    sync(controls[2],shade);sync(controls[3],edge);
    select(0);aim(az,alt)
  }
  function begin(auto=false){
    stopArc();pressed('sweep',true);sound.scan(true);
    sweep={auto,time:0,pinned:false,camera:[yaw,elevation,span]};
    scrub.hidden=auto;line.value='0';stage.request()
  }
  function pin(){
    if(!sweep||sweep.auto)return;
    if(!sweep.pinned){sweep.pinned=true;sweep.span=span;sound.scan(false)}
    stage.request()
  }
  line.onpointerdown=line.oninput=pin;
  line.onkeydown=e=>{
    if(e.key==='Escape'||e.key.toLowerCase()==='s'){
      e.preventDefault();finish();stage.request();$('sweep').focus()
    }
  };
  function animate(dt){
    if(sweep){
      const t=sweep.pinned?line.valueAsNumber/1000:(sweep.time+=dt)/2.74;
      if(!sweep.pinned&&t>=1){finish(true);return}
      if(!sweep.auto){
        // A manually parked section stays in object space while orbiting.
        if(!sweep.pinned){line.valueAsNumber=Math.round(t*1000);stage.request()}
        lighting.sweep(.171-t*(.437+Math.max(0,(sweep.span??span)-.34)),1-ease((t-.94)/.06));
        return
      }
      const drift=1-ease(t);
      const [x,y,z]=sweep.camera;
      yaw=x-34*drift;elevation=y+3*drift;
      span=Math.max(.163,z*(1-.38*drift));frame();
      const f=1-ease((t-.05)/.93);
      aim(az+(-96-az)*f,alt+(12-alt)*f);
      lighting.relief=clay?1:1-ease((t-.21)/.52);
      lighting.sweep(.194-.51*t,1-ease((t-.74)/.22));
      stage.request()
    }else if(arc){
      const t=arc.time+=dt,phase=arc.phase+t*.71,k=ease(t/.86);
      az=arc.x+(111*Math.sin(phase)-arc.x)*k;
      alt=arc.y+(25+12*Math.cos(2*phase)-arc.y)*k;
      aim(az,alt);stage.request()
    }
  }
  $('sweep').onclick=()=>{
    if(sweep){finish();stage.request()}
    else begin()
  };
  $('arc').onclick=()=>{
    finish();sound.click(.86);
    if(arc)stopArc();
    else {
      arc={time:0,x:az,y:alt,phase:Math.asin(clamp(az/111,-1,1))};
      pressed('arc',true);sound.motion(true)
    }
    stage.request()
  };
  $('relief').onclick=()=>{
    if(sweep?.auto)finish();
    clay=!clay;pressed('relief',clay);lighting.relief=+clay;
    sound.click(clay ? .76 : 1.26);stage.request()
  };
  reduced.addEventListener('change',()=>{
    if(reduced.matches){finish();stopArc();stage.request()}
  });
  controls.forEach((el,i)=>el.addEventListener('input',()=>{
    const value=el.valueAsNumber;
    if(sweep?.auto)finish();
    if(i<2){
      stopArc();
      if(i===0)az=value;
      else alt=value;
      aim(az,alt)
    }else{
      if(i===2)shade=value;
      else edge=value;
      sync(el,value);lighting.light(az,alt,shade,edge);
      if(shade&&stale)updateShadow()
    }
    stage.request()
  }));
  views.forEach((v,i)=>v.addEventListener('click',()=>select(i)));
  $('home').onclick=home;
  $('closer').onclick=()=>orbit(0,0,.85);
  $('away').onclick=()=>orbit(0,0,1/.85);
  $('full').hidden=!document.fullscreenEnabled;
  $('full').onclick=async()=>{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen()
  };
  document.addEventListener('fullscreenchange',()=>{
    $('full').setAttribute('aria-label',document.fullscreenElement?'Vollbild beenden':'Vollbild')
  });
  const pointers=new Map();
  const separation=()=>{
    const [p,q]=pointers.values();
    return Math.max(12,Math.hypot(p[0]-q[0],p[1]-q[1]))
  };
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||pointers.size>=2)return;
    if(sweep?.auto){finish();stage.request()}
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,[e.clientX,e.clientY])
  });
  canvas.addEventListener('pointermove',e=>{
    const p=pointers.get(e.pointerId);
    if(!p)return;
    const dx=e.clientX-p[0],dy=e.clientY-p[1];
    const distance=pointers.size===2?separation():0;
    p[0]=e.clientX;p[1]=e.clientY;
    if(distance)orbit(0,0,distance/separation());
    else{
      const k=160/Math.min(canvas.clientHeight,canvas.clientWidth);
      if(e.shiftKey){
        stopArc();az=clamp(az+dx*k*1.6,-160,160);alt=clamp(alt-dy*k*.6,2,78);
        aim(az,alt);stage.request()
      }else orbit(-dx*k,dy*k*.48)
    }
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])
    canvas.addEventListener(name,e=>pointers.delete(e.pointerId));
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    const dy=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1);
    orbit(0,0,Math.exp(clamp(dy*(e.ctrlKey ? .006 : .0011),-.38,.38)))
  },{passive:false});
  canvas.addEventListener('dblclick',()=>select(0));
  document.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||e.target instanceof HTMLInputElement)return;
    if(/^[1-4]$/.test(e.key))select(+e.key-1);
    else if(e.key==='Home')home();
    else if(e.key==='Escape'&&(sweep||arc)){finish();stopArc();stage.request()}
    else if(/^[slrm]$/i.test(e.key)){
      if(!e.repeat)$(({s:'sweep',l:'arc',r:'relief',m:'sound'})[e.key.toLowerCase()]).click()
    }
    else if(e.key==='ArrowLeft')orbit(-6,0);
    else if(e.key==='ArrowRight')orbit(6,0);
    else if(e.key==='ArrowUp')orbit(0,3);
    else if(e.key==='ArrowDown')orbit(0,-3);
    else if(e.key==='+'||e.key==='=')orbit(0,0,.9);
    else if(e.key==='-')orbit(0,0,1/.9);
    else return;
    e.preventDefault()
  });
  const data=$('data');
  function stats(){
    if(data.hidden)return;
    const info=stage.report(),gpu=info.gpu?.p50;
    data.textContent=[
      'Statischer Scan · HSR0040',
      (xyz.length/3).toLocaleString('de-DE')+' Netzpunkte',
      (bust.index.count/3).toLocaleString('de-DE')+' Dreiecke',
      photo.image.width+' × '+photo.image.height+' Textur',
      info.width+' × '+info.height+' Ausgabe',
      'Schattenkarte '+shadowUpdates+'× gezeichnet',
      'GPU-Median '+(gpu?gpu.toFixed(2)+' ms':'noch offen')
    ].join('\n')
  }
  $('fps').onclick=()=>{
    data.hidden=!data.hidden;
    $('fps').setAttribute('aria-expanded',String(!data.hidden));
    stats()
  };
  stage.onContext=lost=>{
    state.textContent='Grafik wird wiederhergestellt …';state.hidden=!lost;
    if(!lost){updateShadow();stage.request()}
  };
  const test=new URLSearchParams(location.search).has('test');
  const times=test?[]:null;
  if(test){
    window.scanMeasure=()=>{stage.stats.reset();times.length=0};
    window.scanTimings=()=>times.slice()
  }
  function report(){
    return {yaw,elevation,span,active,frames:stage.frame,shadowUpdates,
      camera:{targetY:target.y,fov:camera.fov,distance:camera.position.distanceTo(target)},
      triangles:bust.index.count/3,skin:lighting.skin,points:xyz.length/3,clay,
      uvBytes:bust.attributes.uv.array.byteLength,
      arc:!!arc,sweeping:!!sweep,pinned:!!sweep?.pinned,sound:sound.report(),
      vertices:bust.attributes.position.count,report:stage.report()}
  }
  stage.afterDraw=()=>{
    if(dirty){shadowUpdates++;dirty=false}
    state.hidden=true;
    if(!sweep&&!canvas.dataset.ready){
      canvas.dataset.ready='true';
      if(test)window.scanReport=report
    }
    if(times&&times.length<1200)times.push(performance.now());
    sound.update(lighting.axis);stats()
  };
  addEventListener('pageshow',e=>{if(e.persisted)stage.request()});
  home();
  if(!reduced.matches)begin(true);
  stage.start(animate)
}

studio().catch(e=>{
  $('state').textContent='Der 3D-Scan konnte nicht geladen werden. WebGL 2 und ein aktueller Browser werden benötigt.';
  console.error(e)
})
