import {Vector3} from 'three';
import {TAU,random} from '../engine/math.js';
import {CanvasLayer} from '../engine/canvas-layer.js';
import {sineWindow} from '../engine/audio-scope.js';

// Low-resource version. Keep the score, all controls, cloth and room model.
// Draw the same instrument as a finely lined front elevation of the hall.
export function flatHall({view,signals:s,update,ready}){
  const c=view.getContext('2d',{alpha:false}),v=new Vector3(),rng=random(837);
  const stars=Array.from({length:149},()=>[rng()*10-5,rng()*5-4,.002+.007*rng()]);
  const {width,height,cloth}=s;
  const layer=new CanvasLayer(hall,{alpha:false});
  const strandWindow=sineWindow(49,.19);
  let w,h,unit,center,px,frame=0,last=0,raf=0,dead=false;
  function request(){
    if(!raf&&!dead&&!document.hidden)raf=requestAnimationFrame(draw)
  }
  function resize(){
    w=view.clientWidth;h=view.clientHeight;
    layer.invalidate();px=Math.min(1.5,devicePixelRatio||1,Math.sqrt(1760000/Math.max(1,w*h)));
    view.width=Math.ceil(w*px);view.height=Math.ceil(h*px);
    unit=Math.min(w/4.18,h/3.62);center=h*.455;
    c.setTransform(px*unit,0,0,px*unit,px*w*.5,px*center);
    request()
  }
  const obs=new ResizeObserver(resize);obs.observe(view);resize();
  function visible(){
    last=0;
    if(document.hidden){cancelAnimationFrame(raf);raf=0;layer.invalidate(true)}
    else request()
  }
  document.addEventListener('visibilitychange',visible);
  function brush(c){
    function paint(x,y,X,Y,...colors){
      const g=c.createLinearGradient(x,y,X,Y);
      colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));
      return g
    }
    function fill(color,x,y,w,h){c.fillStyle=color;c.fillRect(x,y,w,h)}
    function oval(color,x,y,r){
      c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,TAU);c.fill()
    }
    function glow(x,y,r,color){
      const g=c.createRadialGradient(x,y,0,x,y,r);
      g.addColorStop(0,color);g.addColorStop(1,'#0a1e2600');fill(g,x-r,y-r,2*r,2*r)
    }
    return {paint,fill,oval,glow}
  }
  const {paint,fill,oval,glow}=brush(c);
  function hall(c){
    const {paint,fill,oval,glow}=brush(c);
    c.setTransform(px*unit,0,0,px*unit,px*w*.5,px*center);
    fill(paint(0,-2.61,0,1.3,'#060819','#0e3544','#09212f'),-20,-20,40,40);
    glow(0,-.55,2.1,'#18757d83');
    for(let i=-38;i<=38;i++)fill('#0002',.073*i,-4,.021,5.25);
    if(s.open>.001){
      c.save();c.beginPath();c.rect(-s.open*5,-16,s.open*10,17.4);c.clip();
      fill(paint(0,-2.35,0,.33,'#040f29','#143e70','#e07862'),-7,-16,14,18);
      for(const [x,y,r] of stars)oval('#c2dfe5bc',x,y,r);
      glow(.33,-1.47,1.6,'#7ae6ffca');oval('#d1f6fc',.33,-1.47,.236);
      for(let j=0;j<3;j++){
        c.beginPath();c.moveTo(-6,1.6);
        for(let i=-120;i<=120;i++){
          const t=i*.05;
          c.lineTo(t,.09+j*.18+.21*Math.cos(2.6*t+j)+.091*Math.sin(6.7*t+j)+.038*Math.cos(13.71*t))
        }
        c.lineTo(6,1.6);c.fillStyle=['#494966','#253455','#0e1e32'][j];c.fill()
      }
      c.restore()
    }
    for(let i=0;i<4;i++){
      const radius=1.94+i*.43;
      c.beginPath();c.arc(0,.37,radius,Math.PI,TAU);
      c.strokeStyle='#191c21';c.lineWidth=.117;c.stroke();
      c.strokeStyle='#bf7c42';c.lineWidth=.04;c.stroke();
      c.strokeStyle='#ffe2a9';c.lineWidth=.011;c.stroke()
    }
    for(const sign of [-1,1]){
      glow(sign*2.35,.2,1.2,'#ed833783');
      for(let i=0;i<19;i++){
        const x=sign*(2.08+i*.113),y=-.3-.091*i-.4*Math.sin(.93+i*.5);
        fill(paint(x-.05,0,x+.05,0,'#2d1f16','#c49b71','#5c331e','#1c191a'),x-.05,y,.1,1.46-y)
      }
    }
    fill(paint(0,1.2,0,3.8,'#103a42','#07111c','#060e1a'),-20,1.15,40,19);
  }
  function draw(now){
    raf=0;
    if(update(last?Math.min(.1,(now-last)*.001):0))request();
    last=now;frame++;
    layer.draw(c,s.open,s.open===0||s.open===1);
    for(let i=0;i<36;i++){
      const x=Math.sin(i*12.01)*2.71+.08*Math.sin(s.clock+i);
      fill(i%2?'#e79c5433':'#6ffde722',x,1.23+i*.042,.15+Math.abs(x)*.2,.009)
    }
    const gold=paint(-1.9,0,1.9,0,'#ffdea3','#965926','#fff2c7','#bb7131','#ffdf94');
    for(const sign of [-1,1]){
      c.beginPath();c.moveTo(sign*1.35,1.18);c.bezierCurveTo(sign*2.31,.53,sign*1.42,-.75,sign*1.84,-1.18);
      c.strokeStyle='#4b2f26';c.lineWidth=.17;c.stroke();
      c.strokeStyle=gold;c.lineWidth=.09;c.stroke();
      c.strokeStyle='#54311d';c.lineWidth=.044;c.stroke()
    }
    c.beginPath();c.moveTo(-1.84,-1.18);c.bezierCurveTo(-.77,-.61,-.17,-1.52,1.84,-1.12);
    c.strokeStyle='#402219';c.lineWidth=.126;c.stroke();
    c.strokeStyle=gold;c.lineWidth=.081;c.stroke();
    fill('#142228',-1.6,.905,3.2,.231);
    fill(gold,-1.646,.9,3.292,.028);fill(gold,-1.657,1.112,3.314,.031);
    fill('#131717',-1.77,1.15,3.54,.1);
    fill(gold,-1.78,1.251,3.56,.017);
    c.font='.085px Arial';c.textAlign='center';
    for(let i=0;i<8;i++){
      const x=width*((i+.5)/8-.5),y=(.5-s.strings[i].z)*height,active=i===s.note;
      const tension=s.strings[i].x,u=(i+.5)/8,z=1-u;
      const top=-1.18*z*z*z-1.83*z*z*u-4.56*z*u*u-1.12*u*u*u;
      c.beginPath();c.moveTo(x,top);c.lineTo(x+s.strings[i].w,y);c.lineTo(x,.9);
      c.lineWidth=Math.max(.006,1/unit);
      c.strokeStyle=active||i===s.hover?'#ffc664':'#dfebeeb2';c.stroke();
      oval('#bd8551',x,top,.061);oval('#ffedbf',x,top,.032);oval('#fac486',x,.89,.036);
      c.fillStyle=active?'#ffbf6a':'#d5e0dc';c.fillText(i+1+' '+s.names[i],x,1.042);
      if(active||tension>.02){
        glow(x,y,.41,'#ffc25288');oval('#feaf3d',x,y,.054);oval('#ffedc8',x,y,.032)
      }
    }
    c.lineWidth=Math.max(.008,1/unit);
    const t=s.clock;
    c.globalCompositeOperation='lighter';
    for(let j=0;j<24;j++){
      c.beginPath();c.strokeStyle=j<12?'#3ce7dee8':'#ff964893';
      const offset=(j%12-5.5)*.032;
      for(let i=0;i<=48;i++){
        cloth.point(cloth.index(i,j),v);
        const y=.32*Math.sin(v.x*3.2+t*.9+j*.085)+.137*Math.sin(v.x*5.-t*.52);
        c.lineTo(v.x,(offset+y)*strandWindow[i]-v.z*.67)
      }
      c.stroke()
    }
    c.globalCompositeOperation='source-over';
    const x=s.micX;
    fill('#131718',-1.81,1.459,3.62,.074);fill(gold,-1.81,1.459,3.62,.018);
    if(s.cover>.025){
      const base=1.435-s.cover*s.screenH;
      fill('#303535',x-.54,base,1.08,s.screenH*s.cover);
      fill('#c76523',x-.54,base,1.08,.023)
    }
    fill('#c38557',x-.122,1.402,.244,.08);
    fill('#9c988b',x-.037,1.108,.074,.304);fill('#85ffd4',x-.051,1.163,.102,.018);
    c.beginPath();c.roundRect(x-.083,.934,.166,.216,.083);
    c.fillStyle=paint(x-.08,0,x+.08,0,'#716154','#d6d3c7','#67665e');c.fill();
    if(frame===1)ready()
  }
  return {
    request,
    point(x,y,out){
      const X=(x-.5)*w/unit,Y=(center-y*h)/unit;
      out.set(.5+X/width,.5+Y/height,X,1.53+Y);return true
    },
    report:()=>({renderer:'canvas2d',frame,layerBytes:layer.bytes}),
    dispose(){
      dead=true;cancelAnimationFrame(raf);obs.disconnect();layer.dispose();
      document.removeEventListener('visibilitychange',visible)
    }
  }
}
