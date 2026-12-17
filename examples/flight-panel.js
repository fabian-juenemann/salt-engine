import {keyLabel} from './flight-controls.js';
import {flightHeading as heading,FlightReadout} from '../engine/flight-instruments.js';

const $=id=>document.getElementById(id);
const show=(id,text)=>{const el=$(id);if(el.textContent!==text)el.textContent=text};
const press=(node,x)=>{
  const v=String(!!x);if(node.getAttribute('aria-pressed')!==v)node.setAttribute('aria-pressed',v)
};
const fmt=x=>Math.round(x).toString();
const headings=['chase','cockpit','orbit'];
const labels={
  tour:'Geführte Runde über Inseln und Berge',
  start:'Auf der Bahn zum Abheben bereit',
  approach:'Stabiler Endanflug auf die Landebahn',
  free:'Freier Flug über den Wolken'
};
export {heading};
export function createFlightPanel({profile,stage,pilot,camera,weather,audio,action,signal}){
  const menu=$('menu'),keys=profile.controls.keys,field=profile.world.field;
  const key=name=>keyLabel(keys[name]);
  const readout=new FlightReadout();
  let ttl=0,stamp=0,message='',previousPilot,previousCrash='';
  const views=Array.from(document.querySelectorAll('[data-view]'));
  show('name',profile.name);show('region',field.region+'\n'+field.name+' · 18');
  $('scene').setAttribute('aria-label',profile.name+', frei steuerbarer Flug');
  $('full').hidden=!document.fullscreenEnabled;
  const elem=(tag,text)=>{
    const node=document.createElement(tag);node.textContent=text;return node
  };
  const presets=profile.world.presets.map((p,i)=>{
    const btn=document.createElement('button');
    btn.dataset.start=i;
    btn.append(elem('b',p.name),elem('span',fmt(p.y*3.28084)+' ft'),elem('small',labels[p.mode]));
    $('presets').append(btn);return btn
  });
  const guide=[
    ['Nase heben / senken','pull','push'],['Links / rechts rollen','left','right'],
    ['Seitenruder und Lenkung','rudderLeft','rudderRight'],['Schub erhöhen / senken','power','idle'],
    ['Trimmung hoch / tief','trimUp','trimDown'],['Bremse / Klappen','brake','flaps'],
    ['Ansicht / Licht','view','light'],['Autopilot / Pause','pilot','pause'],
    ['Neustart / Nächster Flug','restart','preset'],['Ton / Anzeigen','sound','hide']
  ];
  for(const [text,...a] of guide){
    const row=document.createElement('dd');
    for(const k of a)row.append(elem('kbd',key(k)));
    $('shortcuts').append(elem('dt',text),row)
  }
  show('tutorial','Für den Start den Schub mit '+key('power')+' erhöhen. Bei 53 kt mit '+key('pull')+
    ' sanft ziehen. Im Anflug die Bahn mit kleinen Korrekturen mittig halten. Kurz vor dem Aufsetzen Schub wegnehmen und nach Bodenkontakt mit '+key('brake')+' bremsen.');
  for(const btn of document.querySelectorAll('[data-action]')){
    const name=btn.dataset.action;
    if(btn.title&&keys[name])btn.title+=' · '+key(name)
  }
  const on=(node,type,fun)=>node.addEventListener(type,fun,{signal});
  on(document,'click',e=>{
    const button=e.target.closest('button');
    if(!button)return;
    const d=button.dataset;
    if(d.action)action(d.action);
    else if(d.view)action('view',d.view);
    else if(d.start!==undefined)action('start',Number(d.start))
  });
  on(menu,'cancel',e=>{e.preventDefault();action('close')});
  on(menu,'click',e=>{
    const r=menu.getBoundingClientRect();
    if(e.target===menu&&(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom))action('close')
  });
  on(document,'fullscreenchange',()=>press($('full'),document.fullscreenElement));
  on(stage.canvas,'click',()=>{if(document.body.classList.contains('clean')&&!globalThis.__saltCapture)action('hide')});
  function refresh(){
    press($('pilot'),pilot.auto);press($('assist'),pilot.assist);press($('sound'),audio.enabled);
    for(const el of views)press(el,el.dataset.view===camera.mode);
    presets.forEach((b,i)=>b.setAttribute('aria-current',String(i===pilot.index)));
    const light=profile.environment.lights[weather.index];
    show('lightName',light.name);$('light').title=light.name+' · '+key('light');
    show('presetName',profile.world.presets[pilot.index].name);
    $('sound').disabled=audio.loading;
    $('metrics').title=stage.dimensions.x+' × '+stage.dimensions.y+' · F2';
    $('pause').title=($('pause').getAttribute('aria-pressed')==='true'?'Weiter':'Pause')+' · '+key('pause')
  }
  function toast(text,seconds=2.2){
    message=text;ttl=seconds;stamp=performance.now();readout.invalidate();
    show('banner',message);$('banner').hidden=!message;$('banner').classList.remove('warn')
  }
  function reset(){
    previousPilot=pilot.auto;previousCrash='';
    $('event').hidden=true;$('banner').hidden=true;
    message='';ttl=0;readout.reset();
    refresh()
  }
  function draw(dt,p,paused){
    if(previousPilot!==pilot.auto||previousCrash!==pilot.failure)readout.invalidate();
    const changed=readout.update(p,dt,paused);
    if(readout.fps!==null)show('fps',String(readout.fps));
    if(!changed)return;
    if(previousPilot!==pilot.auto){
      if(!pilot.failure)toast(pilot.auto?'Autopilot aktiv':'Du steuerst');
      previousPilot=pilot.auto;refresh()
    }
    if(previousCrash!==pilot.failure){
      previousCrash=pilot.failure;
      $('event').hidden=!pilot.failure;
      if(pilot.failure){
        show('eventTitle',pilot.failure==='sea'?'Wasserlandung':pilot.failure==='gear'?'Fahrwerk beschädigt':'Bodenkontakt');
        show('eventDetail',fmt(pilot.last.speed*3.6)+' km/h Aufpralltempo · '+key('restart')+' zum Neustart')
      }
    }
    const gas=readout.throttle+' %',flap=readout.flaps+' %';
    show('speed',String(readout.speed));show('altitude',String(readout.altitude));
    const rate=readout.climb;
    show('climb',(rate>0?'+':'')+String(rate));show('gas',gas);show('flap',flap);
    show('percent',gas);show('mobileFlaps','Klappen '+flap);
    $('bar').style.transform='scaleX('+p.throttle.toFixed(3)+')';
    $('lever').style.bottom='calc(7px + '+(p.throttle*100).toFixed(2)+'% - '+(p.throttle*14).toFixed(1)+'px)';
    const track=readout.heading;
    $('ticks').style.transform='translateX('+(-((track*1.8+22.5)%45)+22.5).toFixed(2)+'px)';
    show('compass',String(Math.round(track)%360).padStart(3,'0')+'°');
    $('bank').style.transform='rotate('+p.roll.toFixed(3)+'rad)';
    $('attitude').style.transform='translateY('+(-Math.max(-1,Math.min(1,p.pitch))*23).toFixed(2)+'%)';
    let hint;
    if(pilot.auto==='tour'){
      const point=pilot.route[pilot.course];
      const dist=Math.hypot(p.x-point.x,p.z-point.z);
      hint=point.label+' · '+(dist/1000).toFixed(1).replace('.',',')+' km';
      if(p.time<8)hint='Mit '+[key('push'),key('left'),key('pull'),key('right')].join(' ')+' übernehmen · Ziehen zum Umsehen'
    }else if(pilot.mode==='start'&&p.grounded){
      hint=p.airspeed<27?key('power')+' für Schub · Abheben bei 53 kt':key('pull')+' sanft ziehen'
    }else if(p.grounded)hint=p.groundSpeed>1?key('brake')+' bremsen':key('restart')+' neu starten';
    else if(pilot.mode==='approach')hint='Bahn 18 · '+fmt(p.agl*3.28084)+' ft über Grund';
    else hint='Trimmung '+(p.trim>0?'+':'')+fmt(100*p.trim)+' % · '+key('pilot')+' Autopilot';
    show('hint',hint);
    const warn=!pilot.failure&&(readout.warning==='stall'?'Strömungsabriss · Nase senken':
      readout.warning==='terrain'?'Boden voraus':'');
    const active=warn||((performance.now()-stamp)*.001<ttl?message:'');
    $('banner').hidden=!active||paused||!!pilot.failure;
    if(active){show('banner',active);$('banner').classList.toggle('warn',!!warn)}
  }
  reset();
  return {
    refresh,toast,draw,reset,
    cycleView(){return headings[(headings.indexOf(camera.mode)+1)%headings.length]},
    get modal(){return menu.open},
    menu(mode){
      if(mode){
        const flight=mode==='choose';
        $('flights').hidden=!flight;$('guide').hidden=flight;
        show('menuTitle',flight?'Flug wählen':'Steuerung');
        if(!menu.open)menu.showModal();menu.scrollTop=0
      }else if(menu.open)menu.close();
      refresh()
    },
    pause(flag){
      press($('pause'),flag);$('resume').hidden=!flag||!!pilot.failure;
      if(flag)show('fps','·');refresh()
    }
  }
}
