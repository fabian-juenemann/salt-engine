// An optical soundtrack. The illustrated landscapes are seeded and painted once
// at the output resolution. Only live samples, moving lights and weather animate.
import {random} from '../engine/math.js';
import {fitPixels} from '../engine/render-size.js';
import {CanvasLayer} from '../engine/canvas-layer.js';
import {WaveTrace} from '../engine/audio-scope.js';
import {level} from './foley-score.js';

const tau=Math.PI*2;
export const colors=['#7ddac6','#ffba7d','#f49595','#82b9ff','#baacee','#e6ce81','#97cf92','#e5a6ca'];
function fill(c,x,y,w,h,color){
  c.fillStyle=color;c.fillRect(x,y,w,h)
}
function path(c,points,color,width){
  c.beginPath();c.moveTo(points[0],points[1]);
  for(let i=2;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);
  if(width){c.strokeStyle=color;c.lineWidth=width;c.stroke()}
  else{c.closePath();c.fillStyle=color;c.fill()}
}
function dot(c,x,y,r,color){
  c.beginPath();c.arc(x,y,r,0,tau);c.fillStyle=color;c.fill()
}
function glow(c,x,y,w,h,rgb,opacity=1){
  const g=c.createRadialGradient(0,0,0,0,0,1);
  for(const [k,a] of [[0,1],[.12,.8],[.48,.21],[1,0]])g.addColorStop(k,'rgba('+rgb+','+a*opacity+')');
  c.save();c.translate(x,y);c.scale(w,h);fill(c,-1,-1,2,2,g);c.restore()
}
function gradient(c,start,end,stops){
  const g=c.createLinearGradient(0,start,0,end);
  for(const [at,color] of stops)g.addColorStop(at,color);
  return g
}
function sky(c,rand,stops){
  fill(c,-200,-400,2000,1550,gradient(c,8,710,stops));
  for(let i=0;i<94;i++){
    const y=95+rand()*218;
    glow(c,rand()*1700-100,y,rand()*300+30,rand()*9+2,'217,224,255',rand()*.067)
  }
}
function lamp(c,x,y,s,side){
  const px=x+side*s*43,h=y-105*s;
  path(c,[x-s*2,y,x-s,h+22*s,x,h+10*s,x+s*1.6,y],'#121d2b');
  path(c,[x,h+42*s,x+side*6*s,h+17*s,px,h],'#0e1e2d',2*s);
  path(c,[px,h,px+side*15*s,h-s],'#172338',4*s);
  glow(c,px,h+3*s,52*s,38*s,'255,157,72',.43);
  glow(c,px,h+3*s,18*s,10*s,'255,186,96',.89);
  glow(c,px,h+3*s,68*s,1.4*s,'255,222,155',.27);
  fill(c,px-2*s,h,10*s,2.2*s,'#fffada');
  glow(c,x,y+3*s,55*s,7*s,'239,146,94',.32)
}
function skyline(c,r,depth){
  let x=-150;
  const dark=depth===2;
  for(;x<1630;){
    const w=10+r()*37+depth*18;
    const h=(46+r()**1.7*157)*(1.33-depth*.19)*(.38+Math.min(1,Math.abs((x-932)/235)));
    const y=350-h,b=dark?'#122136':depth?'#2a4159':'#567086';
    fill(c,x,y,w,h,b);
    fill(c,x+w*.75,y,w*.25,h,'#09162d40');
    fill(c,x+w*.14,y-r()*9,w*.48,11,b);
    if(r()>.64){
      const offset=x+w*.58;
      fill(c,offset,y-22,1,25,b);dot(c,offset,y-22,.95,'#f88683')
    }
    const step=5+depth*1.7;
    for(let i=x+3;i<x+w-4;i+=step){
      for(let j=y+8;j<346;j+=step){
        const q=r();
        if(q<.48)continue;
        c.globalAlpha=r()**1.5*(.44+depth*.22);
        fill(c,i,j,step*.51,step*.44,q<.64?'#ffcd93':'#a0def0')
      }
    }
    c.globalAlpha=1;
    if(dark&&r()>.72){
      fill(c,x+3,y+1,w*.64,2,'#90ccdd66');
      fill(c,x+4,y+1,1,h,'#a1f2fe55')
    }
    x+=w+r()*9-5
  }
}
function rain(c,r){
  sky(c,r,[[0,'#08132a'],[.18,'#1c344f'],[.4,'#56799a'],[.52,'#d49175'],[1,'#101929']]);
  glow(c,964,310,390,139,'255,177,128',.6);
  for(let d=0;d<3;d++){
    skyline(c,r,d);
    glow(c,930,341,674,148,'110,176,229',d===2?.35:.51)
  }
  // Railway, truss, and catenary overhead.
  path(c,[-160,61,1630,322,1630,334,-160,108],'#0a1422');
  for(let i=0;i<38;i++){
    let t=i/38,x=t*1790-160,y=61+t*261,h=43-31*t;
    path(c,[x,y,x+28,y+h*.68,x+47,y+7],'#2a4056',2);
    fill(c,x,y-21,1.7,22,'#1b2a3a')
  }
  path(c,[-160,40,1630,301],'#1b293e',1.8);
  for(const x of [136,578,1225,1530]){
    const y=(x+160)/1790*226+103;
    path(c,[x-42,y-10,x+43,y+1,x+13,y+20,x+10,421,x-9,421,x-15,y+18],'#0f1b2b');
    fill(c,x-7,y+24,2,190,'#7494b435')
  }
  // Street.
  const h=349,focus=926;
  fill(c,-140,h,1920,552,gradient(c,h,699,[[0,'#6088a0'],[.11,'#1e2c43'],[.42,'#233c55'],[1,'#0e1d31']]));
  path(c,[-150,h,focus-25,h,-120,636],'#0a1724');
  path(c,[1600,h,focus+25,h,1600,575],'#162131');
  for(const a of [-3.6,-1.23,.7,3.8]){
    for(let p=10;p<280;p*=1.83){
      const y=h+p,k=.022*p;
      path(c,[focus+a*p-k,y,focus+a*p+k,y,focus+a*1.47*p+k*1.5,h+p*1.47,focus+a*1.47*p-k*1.5,h+p*1.47],'#b2d8e478')
    }
  }
  for(const [x,rgb] of [[387,'204,224,255'],[568,'255,180,89'],[732,'246,82,42'],[869,'228,238,255'],[982,'230,73,55'],[1085,'255,151,92'],[1234,'130,231,255'],[1380,'254,162,100']]){
    const origin=h+Math.abs(x-focus)*.18;
    glow(c,x,origin+70,32,175,rgb,.22);
    for(let i=0;i<140;i++){
      const y=r()**2*227+(r()-.5)*21,w=1+r()*(8+.19*y);
      fill(c,x+(r()-.5)*(41+y*.33)-w*.5,origin+y,w,r()*2+.32,'rgba('+rgb+','+(r()*.62*(1-y/310))+')')
    }
  }
  for(let i=0;i<1550;i++){
    const x=r()*1600-80,y=r()*315;
    fill(c,x,y+h,r()*15+.02*y,.3+r(),r()>.56?'#a0dcff22':'#010c1c50')
  }
  for(let d=5;d>=0;d--){
    const k=1.77**(-d)*2.12;
    lamp(c,focus-165*k,h+36*k,k,1);
    lamp(c,focus+166*k,h+37*k,k,-1)
  }
  for(let i=0;i<46;i++){
    const x=focus+(r()-.5)*353,y=347+Math.abs(x-focus)*.14+r()*7;
    const rgb=x>focus?'247,100,65':'211,228,255';
    glow(c,x,y,10,9,rgb,.73);dot(c,x,y,1+r(),'rgba('+rgb+',1)')
  }
  // Tail lights and tyre spray.
  const car=(x,y,k)=>{
    c.save();c.translate(x,y);c.scale(k,k);
    path(c,[-54,0,-53,-22,-48,-29,-32,-53,31,-53,47,-28,54,-21,53,0],'#101829');
    path(c,[-43,-30,-30,-48,28,-48,39,-30],'#456078');
    fill(c,-45,-4,90,6,'#0f1822');fill(c,-11,-13,22,6,'#d9b095');
    for(const sign of [-1,1]){
      const x=sign*38;
      glow(c,x,-16,48,27,'255,47,19',.58);fill(c,x-12,-19,23,4,'#ff4323');
      fill(c,x-9,-18,18,1.7,'#ffd092');glow(c,x,33,12,56,'255,54,30',.47);
      for(let i=0;i<65;i++)fill(c,x+r()*35-20,7+r()**1.8*103,2+r()*13,.5+r()*1.5,'#ff694d65')
    }
    c.restore()
  };
  car(1009,383,.53);car(1147,427,1.09);
  glow(c,625,407,214,56,'135,189,238',.47);
  for(let i=0;i<1240;i++){
    const x=r()*1570,y=r()*740-35,dy=2+r()**2*22;
    path(c,[x,y,x-3*dy/12,y+dy],i%4?'#d7eaff14':'#d7eaff27',.55+r()*.32)
  }
  for(let i=0;i<210;i++){
    const x=r()*1500,y=r()*690,k=.3+r()**5*3.1;
    dot(c,x,y,k,'#09131e44');
    c.strokeStyle='#c9e6ff55';c.lineWidth=.25*k;c.beginPath();c.arc(x,y,k*.86,.31,2.1);c.stroke()
  }
}
function tree(c,r,x,y,h,color){
  const lean=(r()-.5)*.117*h;
  path(c,[x-h*.009,y,x+lean,y-h,x+h*.013,y],color);
  for(let i=0;i<28;i++){
    const t=.1+.83*i/27,px=x+lean*(1-t),py=y-h*(1-t),w=(t*.135+.016)*h;
    for(const sign of [-1,1]){
      const end=px+sign*w*(.62+r()*.54);
      path(c,[px,py-.08*h,end,py+h*.04,px+(end-px)*.37,py+.017*h,px,py+.06*h],color)
    }
  }
}
function wood(c,r){
  sky(c,r,[[0,'#2c5a5a'],[.31,'#afba8e'],[.57,'#ffda82'],[.8,'#1f5346'],[1,'#153f3d']]);
  glow(c,976,223,364,240,'255,218,122',.96);dot(c,976,223,43,'#fff5b4');
  for(let d=0;d<4;d++){
    const color=['#6a8a73','#4c7467','#275b51','#173e3e'][d];
    const y=324+d*37;
    for(let i=0;i<100-d*15;i++){
      const x=r()*1640-120,h=(.15+Math.min(1,Math.abs(x-920)/380))*(44+r()**2*110)*(1+d*.41);
      tree(c,r,x,y,h,color)
    }
    fill(c,-160,y,1850,440,color);
    glow(c,945,y-56,710,100,'255,220,149',.52-.07*d)
  }
  for(let i=0;i<7;i++){
    const x=r()*780+460;
    path(c,[1011,148,x,648,x-28-r()*107,648,953,148],'#ffd98110')
  }
  glow(c,979,237,182,154,'255,218,122',.8);
  const shore=y=>927+Math.sin(y*.022+1.4)*y*.31;
  for(let i=0;i<420;i++){
    const y=406+i,x=shore(i),w=24+i*1.61;
    fill(c,x-w/2,y,w,1.1,'#618581');
    for(let j=0;j<7;j++){
      const u=x+(r()-.5)*w;
      fill(c,u,y,1+r()*i*.1,1,Math.abs(u-968)<r()*174?'#ffd88f90':'#082b3077')
    }
  }
  for(let i=0;i<540;i++){
    const y=r()**.7*342,x=shore(y)+(r()>.5?1:-1)*(12+y*.8+r()*97),k=.53+r()**2*y*.04;
    glow(c,x,407+y,k*2.7,k*.75,'14,39,34',.96);
    dot(c,x,402+y,k,r()>.46?'#224738':'#0d3029');fill(c,x-k,402+y-k,k,1,'#8da065')
  }
  for(const [x,y,h] of [[425,636,620],[577,590,500],[1172,654,592],[1302,650,764],[685,620,382],[1434,702,510]])tree(c,r,x,y,h,'#102d2b');
  for(let i=0;i<380;i++){
    const x=r()*1600,h=(1.1-r())*63;
    if(Math.abs(x-916)>282)path(c,[x,590,x+r()*10-7,590-h],r()>.5?'#e1c87d':'#4c7248',1.5)
  }
  for(let i=0;i<88;i++){
    const x=610+r()*626,y=113+r()*421;
    glow(c,x,y,13,13,'255,209,94',r()*.28);
    dot(c,x,y,.55+r()*.91,'#fff1c393')
  }
}
function sea(c,r,blank){
  sky(c,r,blank?[[0,'#001524'],[.28,'#19505a'],[.55,'#549989'],[1,'#112538']]:
    [[0,'#1e2947'],[.26,'#886283'],[.47,'#ffa36e'],[.57,'#ffd080'],[1,'#425571']]);
  const sunX=878;
  glow(c,sunX,292,365,188,'255,173,85',blank?.18:.86);
  if(!blank)dot(c,sunX,319,35,'#fff4bf');
  const horizon=365;
  fill(c,-180,horizon,1880,632,gradient(c,horizon,714,[[0,blank?'#468889':'#ca7d72'],[.18,'#475977'],[.74,'#1f3a55'],[1,'#082735']]));
  for(let i=0;i<4300;i++){
    const y=horizon+r()**1.5*384,x=r()*1750-139;
    fill(c,x,y,r()*44+2,.5+r()*(y-horizon)*.01,
      !blank&&Math.abs(x-sunX)<r()*(y-horizon)*.68+17?'#ffe09e9c':r()>.48?'#81cbcc33':'#101b3855')
  }
  if(blank)return;
  // Pier receding to a lighthouse.
  path(c,[1045,377,1160,368,1670,394,1670,478,1304,405,1045,390],'#17263c');
  for(let i=0;i<16;i++){
    const x=1051+i*34,y=383+i*2.7;
    fill(c,x,y,6+i*.88,11+i*2.1,'#142335');
    fill(c,x,y-21,2.7,22,'#142335');
    fill(c,x,y-21,35,3,'#162638')
  }
  path(c,[1087,373,1099,243,1120,243,1135,373],'#dba381');
  path(c,[1109,243,1120,243,1135,373,1112,373],'#402e48');
  path(c,[1094,295,1125,295,1129,323,1091,323],'#733340');
  for(let i=0;i<3;i++)fill(c,1104,272+31*i,4,9,'#261e33');
  fill(c,1088,241,43,9,'#202136');fill(c,1097,218,24,24,'#252137');
  fill(c,1099,223,18,12,'#ffc450');
  path(c,[1090,220,1109,205,1127,220],'#251f31');fill(c,1108,194,2,18,'#2c2031');
  path(c,[1100,225,658,242,658,301,1106,232],'#ffd79324');
  glow(c,1108,229,67,62,'255,172,78',.61);dot(c,1108,229,6,'#fff4b7');
  for(let i=0;i<6;i++){
    const x=688+r()*335,y=145+r()*91,w=7+r()*8;
    path(c,[x-w,y,x-w*.4,y+1,x,y+4,x+.3*w,y,x+w,y-2],'#32283a',1.9)
  }
}
// One perspective view of the measured 8K environment, rendered offline.
// Only the 1920 x 1080 camera image enters the browser on the concert tab.
function concert(c,image,layout){
  const [x,y,scale]=layout;
  c.save();
  c.translate(x,y);c.scale(scale,scale);
  if(image.naturalWidth){
    c.drawImage(image,0,0,1920,1080);
    // Warm shafts follow the actual window openings on the left wall.
    const light=c.createLinearGradient(650,510,1430,790);
    light.addColorStop(0,'#ffecb447');light.addColorStop(.55,'#ffdf961b');light.addColorStop(1,'#ffd77c00');
    c.globalCompositeOperation='screen';
    for(const [x,y,w] of [[585,451,40],[755,511,28],[846,551,17],[902,578,9]]){
      const h=913-x*.31;
      path(c,[x,y,x+w,y+15,x+867,y+240,x+799,h+187,x-12,h],light);
      glow(c,x,y+107,w*3.1,216,'255,233,173',.27)
    }
    glow(c,1402,684,272,151,'255,196,97',.21)
  }else fill(c,0,0,1920,1080,'#141920');
  c.restore()
}
export function makeStage(canvas,redraw=()=>{}){
  const ctx=canvas.getContext('2d',{alpha:false});
  const layer=new CanvasLayer(background,{alpha:false});
  const trace=new WaveTrace({gain:3});
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let fixed=false,dirty=true,s=1,width=1,height=1;
  let unit=1,tx=0,ty=0;
  let photo,hall;
  function releaseHall(){
    if(photo)photo.onload=null;
    photo=hall=null
  }
  const setResolution=mode=>{fixed=mode==='fhd';dirty=true};
  function resize(){
    width=Math.max(1,canvas.clientWidth);height=Math.max(1,canvas.clientHeight);
    const target=fixed?fitPixels(width,height):fitPixels(width,height,Math.min(1920*1080,Math.max(4,
      Math.round(width*height*Math.min(2,devicePixelRatio||1)**2))));
    canvas.width=target[0];canvas.height=target[1];layer.invalidate();
    s=canvas.width/width;unit=Math.max(width/1400,height/650);
    tx=width*.69-933*unit;ty=height*.55-338*unit;
    dirty=false
  }
  function background(cached,mode){
    cached.setTransform(s*unit,0,0,s*unit,tx*s,ty*s);
    const r=random(629);
    if(mode==='rain')rain(cached,r);
    else if(mode==='concert'){
      if(!photo){
        photo=new Image();photo.decoding='async';
        photo.onload=()=>{layer.invalidate();redraw()};
        photo.src='./foley-hall.jpg'
      }
      const k=Math.max(width/1920,height/1080);
      hall=[Math.min(0,Math.max(width-1920*k,width*.69-1180*k)),(height-1080*k)*.51,k];
      cached.setTransform(s,0,0,s,0,0);concert(cached,photo,hall)
    }
    else if(mode==='wood')wood(cached,r);
    else sea(cached,r,mode==='new');
    if(mode!=='concert'&&photo)releaseHall();
    cached.setTransform(s,0,0,s,0,0);
    const vignette=cached.createLinearGradient(0,0,width,0);
    vignette.addColorStop(0,'#060d18ec');vignette.addColorStop(.24,'#0a1421ad');
    if(mode==='concert')vignette.addColorStop(.43,'#0d162a86');
    vignette.addColorStop(.62,'#12182a04');vignette.addColorStop(1,'#17233719');
    fill(cached,0,0,width+5,height+6,vignette);
    fill(cached,0,0,width+5,height+6,gradient(cached,0,height,[[0,'#07101b15'],[.5,'#07101b00'],[1,'#060c1ac5']]))
  }
  function draw(mode,time,tracks,voltage){
    if(dirty)resize();
    layer.draw(ctx,mode);ctx.setTransform(s,0,0,s,0,0);
    if(!motion.matches&&mode==='rain'){
      ctx.beginPath();
      for(let i=0;i<146;i++){
        const x=(i*93.17+Math.sin(232*i)*2822+4400)%width;
        const y=((i*451.58+time*(258+i%37*4))%(height+41))-22;
        ctx.moveTo(x,y);ctx.lineTo(x-3,y+12+i%7)
      }
      ctx.strokeStyle='#e1ecff25';ctx.lineWidth=.87;ctx.stroke()
    }
    if(!motion.matches&&mode==='wood'){
      for(let i=0;i<26;i++){
        const x=width*(.69+.22*Math.sin(91*i)+.052*Math.cos(time*.7+i));
        const y=height*(.45+.26*Math.cos(i)+.08*Math.sin(time+i));
        dot(ctx,x,y,.8,'#fff2bda5')
      }
    }
    if(!voltage)return;
    if(mode==='concert'&&!motion.matches){
      const [x,y,k]=hall;
      ctx.save();ctx.translate(x,y);ctx.scale(k,k);
      ctx.globalCompositeOperation='lighter';
      const bass=voltage.spectrum?.[1]??0;
      const brightness=Math.min(1,voltage.energy*4.5);
      glow(ctx,1392,702,237,101,'255,193,96',brightness*.2);
      glow(ctx,801,559,357,123,'255,218,156',bass/2110);
      for(let i=0;i<64;i++){
        const f=.5+.5*Math.sin(i*42.31+time*.22);
        const px=753+i*12+Math.sin(i*4.15+time*.34)*43;
        dot(ctx,px,488+.26*(px-756)+110*f,.6+f*1.1,'#ffe8aca8')
      }
      ctx.restore()
    }
    const full=canvas.hasAttribute('data-salt-screen'),left=full?.08:width<580?.08:.36;
    const origin=left*width,span=width*(1-left-(full?.08:.03)),base=height*(full?.81:.833);
    ctx.save();ctx.globalCompositeOperation='lighter';
    for(let i=0;i<tracks.length;i++){
      const t=tracks[i],age=time-t.time;
      if(age<0||age>=t.duration||t.muted)continue;
      const amp=level(t,age),pan=t.pan+(t.to-t.pan)*age/t.duration;
      const x=origin+span*.5*(1+pan),k=voltage.energy;
      const size=1.8+Math.min(6,k*amp*31),color=colors[i%colors.length];
      ctx.globalAlpha=Math.min(.91,.18+amp*.72);dot(ctx,x,base,size,color);
      ctx.strokeStyle=color;ctx.lineWidth=.85;ctx.globalAlpha*=.57;
      ctx.beginPath();ctx.arc(x,base,6+size*1.25,0,tau);ctx.stroke()
    }
    ctx.globalAlpha=.72;
    for(let ch=0;ch<2;ch++){
      trace.path(ctx,voltage.wave[ch],origin,base,span,Math.min(height*.14,76));
      ctx.strokeStyle=ch?'#65d8d0':'#edc691';ctx.lineWidth=full?1.5:1;ctx.stroke()
    }
    ctx.restore()
  }
  return {draw,setResolution,get scale(){return s},get fixed(){return fixed},invalidate(release=false){dirty=true;layer.invalidate(release)},
    get hallReady(){return !!photo?.naturalWidth},
    dispose(){releaseHall();layer.dispose();canvas.width=canvas.height=1}}
}
