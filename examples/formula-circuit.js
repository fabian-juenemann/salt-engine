import {Batch,local,spot} from './formula-shape.js';
import {tile,boardArt,netArt,crowdArt,startArt} from './formula-art.js';

const grey='#9ea8aa',steel='#668087',shadow='#18323a',dark='#101f25',cream='#efdfc4';
const range=(s,p)=>s>p[0]&&s<p[1];
function front(batch,p,x,y,z,w,h,paint,tex,light=1){
  batch.quad(local(p,x+w*.5,y,z),local(p,x-w*.5,y,z),
    local(p,x-w*.5,y+h,z),local(p,x+w*.5,y+h,z),paint,light,tex)
}
function side(batch,t,a,b,u,y,h,paint,tex,gain=1){
  if(u<0)[a,b]=[b,a];
  batch.quad(spot(t,a,u,y),spot(t,b,u,y),spot(t,b,u,y+h),spot(t,a,u,y+h),paint,gain,tex)
}
function gantry(ctx,s,start){
  const {t,id,art,basic,sheet}=ctx,p=t.at(s),w=t.wall+1.18,bottom=start?6.1:5.8;
  for(const sign of [-1,1]){
    const x=sign*w;
    basic.box(p,x,3.8,0,1.08,7.8,1.07,shadow);
    basic.box(p,x,3,-.56,.76,5.8,.1,id.primary);
    basic.beam(local(p,x,4,0),local(p,x*.74,bottom+.25,0),.21,steel);
    sheet.cast(s,x,7,.62,.94)
  }
  basic.box(p,0,bottom+1.16,0,2*w+1.65,2.4,1.5,id.dark);
  basic.box(p,0,bottom-.09,0,2*w+1.4,.15,1.74,cream);
  basic.box(p,0,bottom+2.42,0,2*w+1.64,.18,1.77,id.primary);
  front(art,p,0,bottom,-.77,11.8,2.4,0xffffff,tile(start?12:13),1.42);
  for(const k of [-1,1]){
    front(art,p,(w+6.6)*.5*k,bottom,-.77,w-5.3,2.4,0xffffff,tile(start?1:2),1.23)
  }
  const sun=ctx.sun,y=(bottom+1.12)/Math.max(.15,sun.y);
  sheet.stamp(s-y*(p.tx*sun.x+p.tz*sun.z),-w-y*(p.tz*sun.x-p.tx*sun.z),2*w,0,1.65,.96);
  if(start){
    basic.box(p,0,bottom-.53,0,6.1,.94,.71,dark);
    front(ctx.lights,p,0,bottom-.99,-.38,6,.94,0xffffff,null,2.15)
  }
}

function barriers(ctx){
  const {owner,t,basic,id,art,fence,sheet,net,ad,solid}=ctx;
  let section=0;
  for(let i=0;i<t.count;i+=3){
    const j=Math.min(i+3,t.count),a=t.nodes[i],b=t.nodes[j%t.count];
    const start=a.s,end=j*t.ds,m=(start+end)*.5,p=t.at(m);
    const sea=p.x>-45&&p.z> -300&&p.z<264;
    const tunnel=range(m,t.tunnel),bridge=range(m,t.bridge);
    if(!tunnel)for(const dir of [-1,1]){
      const x=dir*t.wall;
      const ocean=sea&&dir>0||bridge;
      const flat=sea&&dir<0||bridge||Math.abs(p.curve)>.013;
      const A=(u,h)=>local(a,x+dir*u,h),B=(u,h)=>local(b,x+dir*u,h);
      const h=flat&&!ocean?1.13:.77;
      const paint=flat?(Math.floor(i/9)%2?id.primary:id.ink):grey;
      basic.quad(A(0,-.16),B(0,-.16),B(0,h),A(0,h),flat?paint:steel,flat ? .77:.71);
      basic.quad(A(-.01,h),B(-.01,h),B(.47,h),A(.47,h),flat?cream:grey,1.18);
      basic.quad(A(-.016,.03),B(-.016,.03),B(-.016,.15),A(-.016,.15),dark,.85);
      if(!flat){
        for(const y of [.36,.65]){
          basic.quad(A(0,y-.12),B(0,y-.12),B(-.09,y),A(-.09,y),steel,.75);
          basic.quad(A(-.09,y),B(-.09,y),B(0,y+.105),A(0,y+.105),grey,1.32)
        }
      }
      if(flat&&i%3===0&&Math.floor(i/18)%3!==2){
        const q=tile(Math.floor(i/18)%ctx.sponsors);
        if(dir>0)art.quad(A(-.033,.16),B(-.033,.16),B(-.033,h-.05),A(-.033,h-.05),0xffffff,.99,q);
        else art.quad(B(-.033,.16),A(-.033,.16),A(-.033,h-.05),B(-.033,h-.05),0xffffff,.99,q)
      }
      if(!ocean&&(sea||Math.abs(p.curve)>.009||m/t.length>.91)){
        const high=sea?3.5:3.;
        fence.quad(A(.26,h),B(.26,h),B(.26,high),A(.26,high),0xffffff,.95,[start*.63,0,end*.63,(high-h)*.63]);
        basic.beam(A(.26,h),A(.26,high+.11),.04,steel);
        basic.quad(A(.24,high-.09),B(.24,high-.09),B(.24,high),A(.24,high),steel,1.37);
        if(i%9===0)sheet.cast(start,x,high,.115,.39)
      }else if(i%6===0){
        basic.beam(A(.15,h),A(.15,h+.32),.057,grey);
        basic.quad(A(.04,h+.2),A(.22,h+.2),A(.22,h+.34),A(.04,h+.34),id.primary,1.57)
      }
      if(dir*(p.tz*ctx.sun.x-p.tx*ctx.sun.z)>0)
        sheet.stamp(m-(end-start)*.55,x-dir*.32,0,(end-start)*1.12,1.18,.59)
    }
    if(i>=(section+1)*t.count/7||j===t.count){
      basic.send(owner,solid,'Guardrail '+section);art.send(owner,ad,'Barriers '+section);
      fence.send(owner,net,'Fencing '+section);section++
    }
  }
}

function trackSigns(ctx){
  const {t,basic,art,id,sheet}=ctx;
  let last=-1000;
  for(let i=0;i<t.count;i++){
    const p=t.nodes[i],k=Math.abs(p.curve);
    if(p.s-last<187||p.s<250||k<.0115)continue;
    let peak=true;
    for(let n=-18;n<=18;n++)if(Math.abs(t.nodes[(i+n+t.count)%t.count].curve)>k)peak=false;
    if(!peak)continue;
    last=p.s;
    const sign=-Math.sign(p.curve);
    for(let j=0;j<3;j++){
      const s=p.s-150+50*j;
      const q=t.at(s),u=(t.wall+1.27)*sign;
      if(range(s,t.tunnel))continue;
      basic.box(q,u,1.53,0,.115,3.5,.15,steel);
      basic.box(q,u,2.51,0,2.57,1.3,.16,shadow);
      front(art,q,u,1.92,-.1,2.49,1.21,0xffffff,tile(14+j),1.2);
      sheet.cast(s,u,3,.18,.52)
    }
    if(!range(p.s,t.tunnel)){
      const u=sign*(t.wall+2.68);
      basic.box(p,u,2.05,0,5.34,1.7,.32,shadow);
      front(art,p,u,1.25,-.2,5.23,1.6,0xffffff,tile(sign>0?17:18),1.5)
    }
  }
  gantry(ctx,0,true);
  for(const f of ctx.scene.race.sectors){
    const s=f*t.length;
    if(!range(s,t.tunnel))gantry(ctx,s,false)
  }
  for(let i=0;i<ctx.scene.world.flags;i++){
    const s=(i+.13)*t.length/ctx.scene.world.flags,p=t.at(s),dir=i%4<2?-1:1;
    if(range(s,t.tunnel)||range(s,t.bridge)||p.x> -28&&p.z<91&&p.z> -112&&dir<0)continue;
    const u=(t.wall+.94)*dir;
    basic.beam(local(p,u,0,0),local(p,u,5.8,0),.047,cream);
    const shade=i%3===0?id.primary:i%3===1?id.dark:id.ink;
    for(let k=0;k<3;k++){
      const z=dir*(.08+k*.39),u1=u+dir*Math.sin(k*1.65)*.17,u2=u+dir*Math.sin((k+1)*1.65)*.17;
      ctx.flags.quad(local(p,u1,2.35,z),local(p,u2,2.35,z+.39*dir),
         local(p,u2,5.64-.15*k,z+.39*dir),local(p,u1,5.79-.15*k,z),shade,.85+.15*k,[k/3,0,(k+1)/3,1])
    }
    sheet.cast(s,u,5.8,.15,.46)
  }
}

function paddock(ctx){
  const {scene,id,t,basic,art,people,sheet}=ctx;
  const {from,to,garages}=scene.world.pits,u=-t.wall-3,d=(to-from)/garages;
  for(let i=0;i<garages;i++){
    const a=from+i*d,b=a+d,p=t.at(a+d*.5);
    basic.box(p,u-6,3.8,0,12,8,d+.1,cream);
    basic.box(p,u+.28,2.1,0,.4,4.22,d-.68,shadow);
    side(art,t,a+.36,b-.36,u+.52,.16,3.93,0xffffff,tile(19));
    basic.box(p,u+.78,4.64,0,1.8,1.3,d,steel);
    side(art,t,a+.06,b-.06,u+1.72,4.02,1.2,0xffffff,tile(20+i%12),1.26);
    basic.box(p,u+.41,6.51,0,1.2,2.32,d-.14,'#33575e',.78);
    side(art,t,a+.12,b-.12,u+1.03,5.51,2.1,0xffffff,tile(19),2.1);
    basic.box(p,u-5,8,0,14.4,.51,d+.08,cream);
    basic.box(p,u+2.25,8,0,.14,.27,d,id.primary);
    for(let n=0;n<3;n++)basic.box(p,u+.68,9.12,-d*.5+n*d/3,.07,2,.07,cream);
    basic.box(p,u+.69,9.97,0,.07,.07,d,steel);
    if(i%4!==1)side(people,t,a,b,u+.23,8.24,1.62,0xffffff,[.05,0,.76,.49],1.22);
    if(i===Math.floor(garages*.59)){
      basic.box(p,u-6,12.5,0,9,10,d,cream);
      for(let j=0;j<3;j++){
        basic.box(p,u-6,10.5+2.7*j,0,10,2.1,d+1,shadow);
        basic.box(p,u-6,11.72+2.7*j,0,10.8,.33,d+1.72,cream)
      }
      front(art,p,u-6,14.89,-d*.5-.52,9.89,2.08,0xffffff,tile(12),1.8);
      for(const z of [-2,1.85])basic.box(p,u-5,19,z,.1,4.4,.1,cream)
    }
  }
  for(const [f,g,dir] of scene.world.stands){
    const len=(g-f)*t.length,n=Math.ceil(len/13);
    for(let i=0;i<n;i++){
      const a=f*t.length+len*i/n,b=a+len/n;
      const A=(u,h)=>spot(t,a,dir*(t.wall+u),h),B=(u,h)=>spot(t,b,dir*(t.wall+u),h);
      basic.quad(A(3,0),B(3,0),B(3,2.4),A(3,2.4),steel);
      basic.quad(A(3,2.4),B(3,2.4),B(14,8),A(14,8),shadow);
      basic.quad(A(14,-2),B(14,-2),B(14,8),A(14,8),dark);
      for(let k=0;k<8;k++){
        const x=3.1+1.34*k,y=2.39+k*.68,r=(k+i)%2;
        people.quad(A(x,y),B(x,y),B(x,y+1.52),A(x,y+1.52),0xffffff,.94-.035*k,[0,.5*r+.004,1,.5*r+.492])
      }
      basic.beam(A(14,0),A(14,12),.21,cream);
      basic.beam(A(14,8),A(6,11.2),.15,steel);
      basic.quad(A(1.7,11.1),B(1.7,11.1),B(15,12),A(15,12),cream,.65);
      basic.quad(A(1.7,11),B(1.7,11),B(1.7,11.83),A(1.7,11.83),i%4?id.primary:cream);
      side(art,t,a,b,dir*(t.wall+2.96),.54,1.76,0xffffff,tile(i%5));
      sheet.cast(a,dir*(t.wall+4),11,3.9,.75)
    }
  }
}
function viaduct(ctx){
  const {t,id,basic,sheet}=ctx,[a,b]=t.bridge,w=t.wall+.42;
  for(let s=a;s<b;s+=6){
    const p=t.at(s),q=t.at(Math.min(s+6,b));
    for(const dir of [-1,1]){
      basic.quad(local(p,dir*w,-2),local(q,dir*w,-2),local(q,dir*w,.15),local(p,dir*w,.15),cream,.68)
    }
    if(Math.round((s-a)/6)%5===0){
      basic.box(p,0,-p.y*.5-1.6,0,11,p.y-1.4,2.45,grey);
      basic.box(p,0,-1.82,0,2*w,.91,3.8,cream,.72)
    }
  }
  for(const f of [.28,.72]){
    const s=a+(b-a)*f,p=t.at(s);
    for(const k of [-1,1]){
      basic.beam(local(p,k*(w+1),-3),local(p,k*6,39),.72,cream,1.3);
      basic.beam(local(p,k*6,39),local(p,k*5.58,42),.72,id.primary,1.4);
      for(let i=1;i<=5;i++)for(const d of [-1,1]){
        basic.beam(local(p,k*(6+i*.54),39-i*2),spot(t,s+i*d*8,k*(w+.2),.19),.08,id.primary,1.5)
      }
      sheet.cast(s,k*w,36,.94,.87)
    }
    basic.beam(local(p,-7.5,34),local(p,7.5,34),.6,cream)
  }
}
function vault(ctx){
  const {t,basic,id}=ctx,[a,b]=t.tunnel,w=t.wall+.12;
  const profile=[[-w,-1],[-w,4.3],[-w*.67,8.1],[0,9.4],[w*.67,8.1],[w,4.3],[w,-1]];
  for(let s=a,n=0;s<b;s+=5,n++){
    const p=t.at(s),q=t.at(Math.min(b,s+5));
    for(let i=0;i<profile.length-1;i++){
      const [x,y]=profile[i],[u,h]=profile[i+1];
      basic.quad(local(p,x,y),local(q,x,y),local(q,u,h),local(p,u,h),i===0||i===5?'#5c5b56':'#272c31',n%2 ? .82:.74);
      if(!(n%2))basic.beam(local(p,x,y),local(p,u,h),.17,steel,.55);
      if(s===a||s+5>=b){
        const end=s===a?p:q;
        basic.quad(local(end,x,y),local(end,u,h),local(end,u*1.12,h+2.6),local(end,x*1.12,y+2.6),cream,.9)
      }
    }
    for(const k of [-1,1]){
      basic.box(p,k*(w-.2),.6,2.48,.36,1.3,5.2,grey,.71);
      basic.box(p,k*(w-.2),1.31,2.48,.38,.07,5.2,id.primary,3.4);
      basic.box(p,k*(w-.23),3,1,.36,.19,1.8,'#ffb465',5.5);
      if(n%2)basic.box(p,k*6,8.21,2.2,.43,.16,3.3,'#ffdb98',7)
    }
  }
}
export function buildCircuit(owner,scene,t,sun,sheet){
  const ctx={t,owner,sun,sheet,scene,id:scene.identity,sponsors:scene.identity.sponsors.length,
    solid:owner.basic(),ad:owner.basic({map:owner.keep(boardArt(scene))}),
    net:owner.basic({map:owner.keep(netArt()),alphaTest:.3})};
  for(const key of ['art','people','lights','flags','fence','basic'])ctx[key]=new Batch(sun);
  barriers(ctx);trackSigns(ctx);paddock(ctx);viaduct(ctx);vault(ctx);
  ctx.basic.send(owner,ctx.solid,'Paddock, tribune e ponte');
  ctx.art.send(owner,ctx.ad,'Segnaletica');
  ctx.people.send(owner,owner.basic({map:owner.keep(crowdArt(scene.world.seed)),alphaTest:.45}),'Tifosi');
  const signal=startArt();
  ctx.lights.send(owner,owner.basic({map:owner.keep(signal.canvas)}),'Partenza');
  const flag=owner.basic(),phase={value:0};
  flag.onBeforeCompile=shader=>{
    shader.uniforms.uWind=phase;
    shader.vertexShader='uniform float uWind;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\ntransformed.x += .15*uv.x*sin(position.z*1.98+position.y*.7+uWind);')
  };
  ctx.flags.send(owner,flag,'Bandiere');
  return (time,red)=>{phase.value=time*scene.environment.wind*1.35;signal.set(red)}
}
