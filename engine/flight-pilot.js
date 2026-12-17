import {Aircraft} from './aircraft.js';
import {clamp,damp,smooth} from './math.js';

// Runway-local coordinates. +Z points along the centreline and +X to port.
function runwayFrame(r,paved){
  const c=Math.cos(r.yaw),s=Math.sin(r.yaw),half=r.length*.5;
  const lateral=(x,z)=>c*(x-r.x)-s*(z-r.z);
  const along=(x,z)=>s*(x-r.x)+c*(z-r.z);
  return {lateral,along,half,c,s,
    asphalt:(x,z)=>Math.abs(lateral(x,z))<=r.width*.5&&Math.abs(along(x,z))<=half||!!paved?.(x,z,r.width)}
}
function groundAt(heightAt,asphalt,elevation,sea){
  return (x,z,out)=>{
    if(asphalt(x,z)){
      out.height=elevation;out.material='asphalt'
    }else{
      const h=heightAt(x,z);
      if(h<=sea){
        out.height=sea;out.material='mud';out.water=.18;out.rolling=.8;out.wetness=1;
      }else{
        out.height=h;
        // A broad contact footprint avoids sampling tiny procedural details
        // as a vertical wall when a wheel meets the rough hillside.
        out.dx=(heightAt(x+2,z)-heightAt(x-2,z))*.25;
        out.dz=(heightAt(x,z+2)-heightAt(x,z-2))*.25;
        out.material=h<2?'sand':h>210?'gravel':'grass'
      }
    }
    return out
  }
}
function windAt(w){
  return (x,y,z,t,out)=>{
    const a=x*.0022+z*.0033-t*.49;
    const b=z*.0014-x*.0009+t*.17;
    const amp=w.gusts*(.24+.76*smooth(8,160,y));
    out.x=w.x+amp*(.67*Math.sin(a)+.33*Math.cos(b));
    out.y=amp*(.32*Math.sin(b*2.7)+.15*Math.sin(a*1.6));
    out.z=w.z+amp*(.72*Math.cos(a)-.28*Math.sin(b*.75));
    return out
  }
}
const angle=(x,z)=>Math.atan2(x,z);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const flat=(p,s)=>Math.hypot(p.x-s.x,p.z-s.z);
const zero=Object.freeze({});

// The optional tour sends exactly the same stick, rudder, throttle and
// flap commands as a pilot. It never writes the aircraft pose in flight.
export class FlightPilot{
  constructor({vehicle={},route=[],presets,start=0,runway,obstacles=[],wind,paved,
    heightAt,seaLevel=null,onImpact,sensitivity=1,invertPitch=false}={}){
    const r={x:0,y:0,z:0,yaw:0,width:32,length:1100,...runway};
    if(![r.x,r.y,r.z,r.yaw,r.width,r.length].every(Number.isFinite)||r.width<=0||r.length<=0)
      throw RangeError('Expected finite runway coordinates and positive size');
    if(!Number.isFinite(sensitivity)||sensitivity<=0||typeof invertPitch!=='boolean'||
       seaLevel!==null&&!Number.isFinite(seaLevel))throw RangeError('Invalid pilot options');
    for(const fn of [heightAt,onImpact,paved])if(fn!==undefined&&typeof fn!=='function')
      throw TypeError('Expected flight callbacks');
    if(!Array.isArray(route)||route.length===1||route.some(p=>![p?.x,p?.y,p?.z].every(Number.isFinite)))
      throw TypeError('Expected zero or two or more XYZ waypoints');
    const air={x:0,z:0,gusts:0,...wind};
    if(![air.x,air.z,air.gusts].every(Number.isFinite)||air.gusts<0)throw RangeError('Invalid wind');
    this.runway=r;this.frame=runwayFrame(r,paved);
    this.route=route;this.sensitivity=sensitivity;this.invertPitch=invertPitch;
    this.presets=presets??[{mode:'start',flaps:.25}];
    if(!Array.isArray(this.presets)||!this.presets.length||this.presets.some(p=>!p||
      !['start','approach','tour','free'].includes(p.mode)||p.mode==='tour'&&!route.length))
      throw RangeError('Expected flight presets, with waypoints for a tour');
    this.heightAt=heightAt??(()=>r.y);
    this.seaLevel=seaLevel??-Infinity;
    this.onImpact=onImpact;
    const {mass,power,assist=true,hardLanding}=vehicle;
    this.sim=new Aircraft({mass,power,assist,hardLanding,
      ground:groundAt(this.heightAt,this.frame.asphalt,r.y,this.seaLevel),
      wind:windAt(air),obstacles,onImpact:e=>this._contact(e)});
    this.input={};this.state={};this.assist=assist;
    this.reset(start)
  }
  reset(index=this.index){
    if(!Number.isInteger(index)||!this.presets[index])throw RangeError('Bad flight preset');
    const preset=this.presets[index],r=this.runway,offset=preset.mode==='start'?-.46*r.length:0;
    const p={x:r.x+offset*this.frame.s,z:r.z+offset*this.frame.c,yaw:r.yaw,flaps:0,throttle:0,trim:0,...preset};
    const surface=this.frame.asphalt(p.x,p.z)?r.y:Math.max(this.seaLevel,this.heightAt(p.x,p.z));
    this.sim.reset({...p,y:p.mode==='start'?undefined:Math.max(p.y??surface+3,surface+3)});
    this.index=index;
    this.mode=p.mode;
    this.auto=p.mode==='tour'?'tour':'';
    this.course=0;this.completed=0;this._approach=false;
    this.failure='';this.damage=0;this.crashTime=0;this.last=null;this.touch=null;
    Object.assign(this.input,{pitch:0,roll:0,yaw:0,brake:0,flaps:p.flaps,throttle:p.throttle,trim:p.trim,assist:this.assist});
    this.sim.sample(this.state);
    return this.state
  }
  _contact(e){
    if(this.failure)return;
    const sea=!this.frame.asphalt(e.x,e.z)&&this.heightAt(e.x,e.z)<=this.seaLevel;
    const hard=e.type==='hard-landing',collision=e.type==='collision';
    if(collision&&e.speed<.5&&!sea)return;
    if(!collision)this.touch={...e};
    if(hard||collision||sea)this.damage=Math.max(this.damage,clamp(e.speed*.074,.18,.93));
    if(sea||collision&&e.speed>2||hard&&e.speed>7.5){
      this.failure=sea?'sea':collision?'collision':'gear';this.auto='';this.damage=1;
      this.crashTime=e.time;
    }
    this.last={...e,sea};
    this.onImpact?.(this.last)
  }
  setAuto(enable=!this.auto){
    if(!enable||this.failure){
      this.auto='';return false
    }
    const s=this.sim.state;
    const f=this.frame;
    const approach=this.mode==='approach'&&Math.abs(f.lateral(s.x,s.z))<Math.max(80,this.runway.width)&&
      f.along(s.x,s.z)<f.half-20;
    if(!approach&&!s.grounded&&!this.route.length)return false;
    this.auto=approach?'approach':s.grounded?'start':'tour';
    this._approach=!!(approach&&s.grounded);
    if(this.auto==='tour'){
      let best=Infinity;
      for(let i=0;i<this.route.length;i++){
        const p=this.route[i],delta=wrap(angle(p.x-s.x,p.z-s.z)-s.yaw);
        const score=flat(p,s)+Math.abs(delta)*910;
        if(score<best){best=score;this.course=i}
      }
    }
    return true
  }
  cycleFlaps(){
    if(this.failure)return;
    this.auto='';
    const c=this.input;
    c.flaps=c.flaps<.2?.25:c.flaps<.6?.7:c.flaps<.9?1:0
  }
  _tour(c,s){
    let target=this.route[this.course],dist=flat(target,s);
    const next=this.route[(this.course+1)%this.route.length];
    const a=angle(target.x-s.x,target.z-s.z);
    const turn=Math.abs(wrap(angle(next.x-target.x,next.z-target.z)-a));
    const radius=clamp(s.groundSpeed**2/6.4,110,610);
    const advance=clamp(radius*Math.tan(Math.min(turn,2.1)*.5)+90,100,650);
    if(dist<advance){
      this.course=(this.course+1)%this.route.length;
      this.completed++;
      target=next;dist=flat(target,s)
    }
    const dx=target.x-s.x,dz=target.z-s.z;
    const head=angle(dx,dz);
    const crab=Math.asin(clamp((s.windZ*Math.sin(head)-s.windX*Math.cos(head))/Math.max(20,s.airspeed),-.42,.42));
    const heading=wrap(head+crab-s.yaw);
    const maxBank=.39+.24*smooth(30,41,s.airspeed);
    const bank=clamp(heading*1.36,-maxBank,maxBank);
    c.roll=clamp(bank*1.3+.82*(s.roll+bank)+.21*s.rollRate,-.92,.92);
    c.yaw=0;c.brake=0;c.trim=0;c.flaps=0;
    // Keep a forward clearance margin even if an author moves a ridge
    // through the otherwise static route. Speed takes priority over climb.
    const ahead=Math.sin(s.yaw),along=Math.cos(s.yaw);
    let floor=Math.max(40,this.seaLevel+40);
    for(let i=1;i<=5;i++){
      const d=i*210;
      floor=Math.max(floor,this.heightAt(s.x+d*ahead,s.z+d*along)+145-d*.072)
    }
    const goal=Math.max(target.y,floor);
    const vy=clamp((goal-s.y)*Math.max(.052,1.3*s.groundSpeed/Math.max(120,dist)),-6.8,7.6);
    c.throttle=clamp(.634+.033*(48-s.airspeed)+vy*.049+.19*s.roll*s.roll,.24,1);
    c.pitch=clamp(vy*.030+.042*(vy-s.vy)+.18*s.pitchRate-.15*s.stall,-.41,.4)*smooth(27,36,s.airspeed)
  }
  _guide(c,s){
    c.assist=true;c.trim=0;
    if(this.auto==='start'){
      c.brake=0;c.throttle=1;c.roll=0;c.yaw=0;
      c.flaps=s.agl<21?.25:0;
      c.pitch=s.agl<4?(s.airspeed>=27?.62:0):clamp(.28+.049*(5-s.vy),.02,.52);
      if(s.agl>70){this.auto=this.route.length?'tour':'';this.course=0}
    }else if(this.auto==='approach'){
      this._approach||=s.grounded;
      c.flaps=.7;c.brake=this._approach?.76:0;
      c.throttle=s.agl>3&&!this._approach?clamp(.25+.035*(33-s.airspeed),.17,.37):0;
      const f=this.frame,r=this.runway,x=f.lateral(s.x,s.z),z=f.along(s.x,s.z);
      const vx=f.c*s.vx-f.s*s.vz,yaw=r.yaw===0?s.yaw:wrap(s.yaw-r.yaw);
      const touchdown=-f.half+Math.min(138,r.length*.25);
      const descend=-clamp((s.y-(r.y+1.15))*Math.max(.056,s.groundSpeed/Math.max(30,touchdown-z)),.55,2.15);
      c.pitch=this._approach?0:clamp(.061*(descend-s.vy)+.041*(descend+1.6),-.13,.12);
      c.roll=this._approach?0:clamp(-.0038*x-.036*vx+.48*s.roll,-.12,.12);
      c.yaw=this._approach?clamp(-.05*x-.56*yaw,-.45,.45):0
    }else this._tour(c,s)
  }
  advance(dt,raw=zero){
    if(!Number.isFinite(dt)||dt<0||dt>1e6||!Number.isFinite((raw.pitch??0)+(raw.roll??0)+
       (raw.yaw??0)+(raw.thrust??0)+(raw.trim??0)+(raw.brake??0)+(raw.throttle??0)))
      throw RangeError('Expected finite flight controls and nonnegative time step');
    const c=this.input,s=this.sim.state;
    const k=this.sensitivity;
    const direct=raw.pitch||raw.roll||raw.yaw||raw.thrust||raw.trim||raw.brake||raw.throttle!==undefined;
    if(direct)this.auto='';
    if(this.failure){
      c.throttle=c.roll=c.pitch=c.yaw=0;c.brake=1
    }else if(this.auto)this._guide(c,s);
    else{
      c.assist=this.assist;
      c.pitch=damp(c.pitch,clamp((raw.pitch||0)*k*(this.invertPitch?-1:1),-1,1),7.8,dt);
      c.roll=damp(c.roll,clamp((raw.roll||0)*k,-1,1),8.6,dt);
      const yaw=(raw.yaw||0)+(s.grounded?.53*(raw.roll||0):0);
      c.yaw=damp(c.yaw,clamp(yaw*k,-1,1),10,dt);
      c.throttle=clamp(raw.throttle??c.throttle+(raw.thrust||0)*dt*.48);
      c.trim=clamp(c.trim+(raw.trim||0)*dt*.41,-1,1);
      c.brake=clamp(raw.brake||0)
    }
    this.sim.advance(dt,c);
    return this.sim.sample(this.state)
  }
}
