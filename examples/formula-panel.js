import {clockText} from './formula-race.js';
import {clamp} from '../engine/math.js';

const $=id=>document.getElementById(id);
const set=(id,value)=>{const node=$(id),s=String(value);if(node.textContent!==s)node.textContent=s};
const icon=(id,flag)=>$(id).setAttribute('aria-pressed',String(flag));
const ms=n=>Number.isFinite(n)?n.toFixed(2)+' ms':'n. v.';
const bytes=n=>Number.isFinite(n)?(n/1048576).toFixed(1)+' MiB':'n. v.';
const modes={chase:'Verfolgung',cockpit:'Cockpit',nose:'Front'};
const signed=d=>(d<0?'−':'+')+Math.abs(d).toFixed(3);
const km=n=>(n*.001).toFixed(2).replace('.',',')+' km';

function trackMap(t,scene){
  const n=t.nodes,x=n.map(a=>a.x),z=n.map(a=>a.z);
  const x0=Math.min(...x),x1=Math.max(...x),z0=Math.min(...z),z1=Math.max(...z);
  const scale=200/Math.max(x1-x0,z1-z0),cx=100+.5*(x1+x0)*scale,cz=100+.5*(z1+z0)*scale;
  const px=p=>cx-p.x*scale,py=p=>cz-p.z*scale;
  function path(a,b){
    let d='';
    for(let i=a;i<=b;i+=6){
      const p=n[i%t.count];
      d+=(d?'L':'M')+px(p).toFixed(1)+' '+py(p).toFixed(1)
    }
    return d
  }
  const route=path(0,t.count)+'Z';
  $('mapEdge').setAttribute('d',route);$('mapRoad').setAttribute('d',route);
  const markers=[0,...scene.race.sectors,1].map(f=>Math.floor(f*t.count));
  const sectors=markers.slice(1).map((b,i)=>path(markers[i],b));
  function mark(id,p){
    $(id).setAttribute('cx',px(p).toFixed(2));$(id).setAttribute('cy',py(p).toFixed(2))
  }
  mark('finish',n[0]);
  let last=-1;
  return (view,s)=>{
    const sector=Math.min(2,s.split);
    if(last!==sector){$('mapSector').setAttribute('d',sectors[sector]);last=sector}
    mark('driver',view.pose);
    const visible=view.ghost?.root.visible;
    $('ghost').setAttribute('visibility',visible?'visible':'hidden');
    if(visible)mark('ghost',view.trace)
  }
}

function title(scene){
  const root=document.documentElement;
  root.style.setProperty('--paper',scene.identity.ink);
  root.style.setProperty('--coral',scene.identity.primary);
  root.style.setProperty('--teal',scene.identity.dark);
  document.title=scene.name+' · '+scene.identity.series;
  set('series',scene.identity.series);set('meeting',scene.identity.meeting);
  set('number',String(scene.vehicle.livery.number).padStart(2,'0'));
  const words=scene.name.trim().split(/\s+/);
  const lines=words.length===1?words:[words.slice(0,Math.ceil(words.length/2)).join(' '),words.slice(Math.ceil(words.length/2)).join(' ')];
  for(const row of lines){
    const span=document.createElement('span');span.textContent=row;$('title').append(span)
  }
  function fit(){
    const width=innerWidth*Math.min(.82,innerWidth/innerHeight<=1.2 ? .82:.35);
    for(const node of $('title').children){
      node.style.transform='scaleX('+Math.min(1,width/Math.max(1,node.offsetWidth))+')'
    }
  }
  fit();return fit
}

export class RacePanel {
  constructor(scene,session,view,sound,memory,signal){
    this.scene=scene;this.session=session;this.view=view;this.sound=sound;this.memory=memory;
    this.map=trackMap(session.track,scene);
    this.fit=title(scene);addEventListener('resize',this.fit,{signal});
    set('spec',km(session.track.length)+'   /   '+scene.race.laps+(scene.race.laps>1?' Runden':' Runde')+'   /   Zeitfahren');
    this.state='ready';this.next=0;this.metricsAt=0;this.prevSignal=null;
    this.menu=$('menu');this.noticedUntil=-1;
    this.labels()
  }
  stateTo(next){
    document.body.dataset.state=this.state=next;
    this.next=0;this.prevSignal=null;this.noticedUntil=-1;
    if(next==='ready')this.fit();
    this.labels()
  }
  labels(){
    const {view,session,sound}=this;
    const active=session.assist>0;
    set('guide','Ideallinie '+(view.guide?'an':'aus'));
    set('assist','Lenkhilfe '+(active?'an':'aus'));
    set('camName',modes[view.camera.mode]);
    set('driveMode',session.guided?'Rundfahrt':active?'Lenkhilfe':'Manuell');
    icon('sound',sound.enabled);icon('guide',view.guide);icon('assist',active)
  }
  metrics(){
    const meter=globalThis.__engineMeter;
    if(meter){meter.active?meter.close():meter.open();return}
    const node=$('metrics');node.hidden=!node.hidden;
    $('fps').setAttribute('aria-expanded',String(!node.hidden));
    this.stats()
  }
  stats(){
    const r=this.view.stage.report();
    set('frames',r.fps>0?Math.round(r.fps):'·');
    if($('metrics').hidden)return;
    set('resolution',r.width+' × '+r.height);
    set('cpu',ms(r.cpu?.mean));set('gpu',ms(r.gpu?.mean));set('p95',ms(r.frame?.p95));
    set('draws',r.draws);set('triangles',r.triangles.toLocaleString('de-DE'));
    set('geometry',bytes(this.memory.geometry));set('images',bytes(this.memory.images));
    set('target',bytes(this.view.lens.bytes));set('heap',bytes(performance.memory?.usedJSHeapSize))
  }
  notice(text,duration=1.6){
    this.noticeText=text;this.noticedUntil=this.session.elapsed+duration;this.next=0
  }
  open(reason){
    const s=this.session,home=this.state==='ready',end=reason==='finished',help=reason==='help';
    const caption=end?(s.guided?'Ziel erreicht':'Ergebnis'):help?'Steuerung':'Pause';
    set('menuSub',this.scene.name);set('menuTitle',caption);
    $('helpList').hidden=!help;$('results').hidden=!end;
    $('resume').hidden=end;$('restart').hidden=home;$('home').hidden=home;
    $('tuning').hidden=end||s.guided;
    set('resume',home?'Zurück':'Weiter');
    set('restart',end?'Noch einmal':'Neu starten');
    if(end){
      const box=$('results');box.replaceChildren();
      for(const [i,row] of s.results.entries()){
        const p=document.createElement('p');
        p.textContent='Runde '+(i+1)+'   /   '+clockText(row.seconds)+
          (s.guided?'':row.improved?'   ·   Bestzeit':row.valid?'':'   ·   ungültig');
        box.append(p)
      }
      if(!s.guided&&s.best){
        const p=document.createElement('p');p.textContent='Persönliche Bestzeit   '+clockText(s.best.time);box.append(p)
      }
    }
    this.reason=reason;
    if(!this.menu.open)this.menu.showModal();
    (end?$('restart'):$('resume')).focus({preventScroll:true})
  }
  close(){
    if(this.menu.open)this.menu.close();
    this.reason=null
  }
  update(time){
    if(time>=this.metricsAt||time<this.metricsAt-.56){
      this.metricsAt=time+.55;this.stats()
    }
    if(this.state==='ready')return;
    const s=this.session,v=this.view,p=v.pose,lights=v.signal;
    if(lights!==this.prevSignal){
      this.prevSignal=lights;
      const holder=$('lamps');
      holder.hidden=lights===0;holder.classList.toggle('green',lights===-1);
      for(let i=0;i<5;i++)holder.children[i].classList.toggle('on',i<lights)
    }
    set('clock',clockText(s.lapTime));
    if(time<this.next&&time>this.next-.05)return;
    this.next=time+.048;
    set('laps',s.guided?'1 / 1':Math.min(s.completed+1,this.scene.race.laps)+' / '+this.scene.race.laps);
    set('best',clockText(s.best?.time));
    set('speed',Math.round(Math.abs(p.speed)*3.6));set('gear',p.gear<0?'R':p.gear||'N');
    const rev=clamp(p.rpm/this.scene.vehicle.redline);
    $('rpm').style.transform='scaleX('+rev.toFixed(3)+')';
    $('rpm').style.background=rev>.89?'var(--coral)':'var(--mint)';
    const district=this.scene.world.sections.findLast(q=>q.at<=s.projected.s/s.track.length);
    set('district',district.name);
    const delta=s.delta();
    set('delta',delta===null?'':signed(delta));
    $('delta').style.color=delta>0?'#ffba98':'var(--mint)';
    const last=s.splitNotice;
    let message='';
    if(!lights){
      if(s.backwards)message='Falsche Richtung';
      else if(this.noticedUntil>s.elapsed)message=this.noticeText;
      else if(s.impact>1)message='Kontakt mit der Leitplanke';
      else if(last&&s.elapsed-last.time<2.4)message=(last.number===3?'Runde':'S'+last.number)+'   '+clockText(last.seconds)+(last.improved?'   ·   Bestzeit':'');
      else if(!s.guided&&!s.valid)message='Runde ungültig';
    }
    $('message').hidden=!message;
    if(message)set('message',message);
    this.map(v,s)
  }
}
