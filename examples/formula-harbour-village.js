import * as T from 'three';
import {facePalette} from '../engine/face-batch.js';
import {facadeAtlas} from '../engine/facade.js';
import {random,TAU,clamp,smooth} from '../engine/math.js';
import {frame,local,tint,box,turned,pole,roof} from './formula-harbour-shapes.js';

const {sin,cos,abs,min,max,round,floor,sqrt,PI}=Math;

// Sixteen complete elevations share a linear RGBA mask. Its four channels
// separate plaster, limestone trim, shutters and light behind the windows.
// Each tile has two clamped guard texels for the oblique, mip-filtered view.
export function facades(seed){
  const noise=random(seed^24991);
  function paint(id,bytes){
    const cols=2+(id%4===0?0:id%4===3?2:1),floors=3+(id>>2);
    for(let j=0;j<64;j++) for(let i=0;i<64;i++){
      const u=clamp((i-1.5)/60),v=clamp((j-1.5)/60),s=u*cols,t=v*floors;
      const x=s-floor(s)-.5,y=t-floor(t),dx=abs(x)*(1.13+.06*(id%3)),base=t<1;
      const k=(floor(s)*73+floor(t)*19+id*13)%31;
      const arch=base && id%4!==1;
      const head=arch ? .47+.27*sqrt(max(0,1-(dx/.36)**2)):.8;
      const edge=min((arch ? .36:.17)-dx,y-(base ? .04:.22),head-y);
      let r=216+22*noise()-55*(1-smooth(0,.15,v))-75*smooth(.95,1,v);
      let g=0,b=0,a=0;
      if(u<.018 || u>.982 || v>.982 || (base && y>.94)){
        r=58; g=140;
      } else if(edge>0){
        r=8;
        b=base?24:k%5===0?102:47;
        if(!base && k%4===0){b+=30; r=j%3===0?6:23}
        else {
          if(k%11===2 || (arch && k%3===1)){ a=97+47*y; b=0 }
          if(dx<.025 || (!arch && abs(y-.52)<.034)) g=70;
        }
      } else if(edge>-.035){
        r=47; g=y<head?139:184;
      } else if(!base && y>.19 && y<.8 && dx<.365 && k%4!==0){
        b=105+15*(j%2); r=12+26*(k%3);
      } else if((!base && y>.125 && y<.19 && dx<.34) || (base && y>.83)){
        r=65; g=142;
      } else if((y<.16 && dx<.43) || (x>.30 && x<.45 && y<.79)){
        r*=.58;
      }
      const m=(j*64+i)*4;
      bytes[m]=r; bytes[m+1]=g; bytes[m+2]=b; bytes[m+3]=a;
    }
  }
  const atlas=facadeAtlas({columns:4,rows:4,tile:64,padding:2,authoredEdges:true,paint,
    name:'harbour/ligurian-windows'});
  atlas.texture.anisotropy=1;
  return atlas
}

export function paintFacades(material,palette){
  const wood=new T.Color(palette.petrol).add(new T.Color(.022,.024,.021));
  return facePalette(material,{green:palette.cream,blue:wood,alpha:new T.Color(1,.52,.23)})
}

const stone=0xd6c6ab,wood=0x613a28,slate=0x364141;

export function house(ctx,p,w,d,stories,paint,variant,street){
  const {solid,roofs,walls,palette:col,rnd}=ctx;
  const h=stories*2.9+.3+rnd()*.7,x=w/2,z=d/2;
  const front=ctx.facade.crop((stories-3)*4+variant),side=ctx.facade.crop((stories-3)*4+1);
  function wall(a,b,f,c){
    walls.face(c,p(a[0],-.38,a[1],.73),p(b[0],-.38,b[1],.73),
      p(b[0],h,b[1]),p(a[0],h,a[1]),f);
  }
  wall([-x,z],[x,z],front,paint);
  wall([x,z],[x,-z],side,paint);
  wall([x,-z],[-x,-z],front,paint);
  wall([-x,-z],[-x,z],side,paint);
  const clay=tint(col.roof,.76+rnd()*.68);
  box(solid,p,0,h-.23,0,w+.57,.26,d+.55,wood,true);
  roof(roofs,p,w+.66,d+.64,h,min(w,d)*(.13+.08*rnd()),clay);
  if(rnd()<.66){
    const u=(rnd()-.5)*w*.63;
    box(solid,p,u,h+.12,-d*.21,.65,2.1,.61,paint);
    box(solid,p,u,h+2.18,-d*.21,.91,.21,.9,clay,true);
  }
  if((street && rnd()<.73) || rnd()<.21){
    const length=w*(.46+.33*rnd());
    const height=street?2.99:h*.51;
    const c=rnd()<.42?col.petrol:col.coral;
    const count=street?9:1;
    for(let i=0;i<count;i++){
      const a=length*(i/count-.5),b=length*((i+1)/count-.5);
      const color=i%2?col.cream:c;
      solid.face(color,p(a,height-.65,z+1.55),p(b,height-.65,z+1.55),p(b,height,z),p(a,height,z));
      solid.face(color,p(a,height-.89,z+1.55,.61),p(b,height-.89,z+1.55,.61),
        p(b,height-.65,z+1.55),p(a,height-.65,z+1.55));
    }
  }
  if((street && rnd()<.57) || rnd()<.31){
    const y=h-(h+.38)/stories+.28;
    const span=.68*w;
    box(solid,p,0,y,z+.45,span,.17,1.04,stone,true);
    solid.face(slate,p(-span/2,y+.2,z+.95),p(span/2,y+.2,z+.95),
      p(span/2,y+.68,z+.95),p(-span/2,y+.68,z+.95));
    if(rnd()<.56) box(solid,p,0,y+.65,z+.78,.65*span,.37,.45,0x44623b);
  }
}

export function tree(ctx,p,h,pine=false){
  const {solid,rnd}=ctx;
  const w=h*(pine ? .41:.10);
  if(pine){
    pole(solid,p(0,0,0),p(.18,h*.78,0),h*.029,wood);
    for(let i=0;i<3;i++){
      const c=tint(0x466339,.82+rnd()*.48);
      const q=local(p,w*(i-1)*.52,h*(.65+rnd()*.15),w*(rnd()-.5));
      turned(solid,q,[[0,w*.45,null,w*.42,.52],[w*.32,w*.76,c],[w*.69,w*.58,c],[w*.79,0,c]],6);
    }
  } else {
    const c=tint(0x254437,.66+rnd()*.72);
    turned(solid,p,[[0,w*.68,null,w*.58,.56],[h*.32,w,c],[h*.72,w*.77,c],[h,0,c]],6);
  }
}

function chapel(ctx,p){
  const {solid,roofs,palette:col}=ctx;
  const plaster=0xf9dda2,bronze=0x608779;
  const q=local(p,-3,0,-1);
  box(solid,q,0,-.52,0,11,11,17,plaster);
  box(solid,q,0,10.22,0,11.67,.43,17.64,col.cream,true);
  roof(roofs,q,11.77,17.74,10.64,2.92,col.roof);
  solid.face(plaster,q(-5.4,10.65,8.5),q(5.4,10.65,8.5),q(0,13.55,8.5));
  for(const x of [-5,-2.36,2.36,5]) box(solid,q,x,0,8.62,.66,10.34,.53,col.cream);
  box(solid,q,0,0,8.51,3.11,4.1,.24,wood);
  function dial(f,y,z,r,c){
    for(let i=0;i<16;i++){
      const a=i*TAU/16,b=(i+1)*TAU/16;
      solid.face(c,f(0,y,z),f(r*cos(a),y+r*sin(a),z),f(r*cos(b),y+r*sin(b),z));
    }
  }
  dial(q,7.56,8.54,1.57,col.cream);
  dial(q,7.56,8.58,1.26,slate);
  const tower=local(p,5.07,0,3.2);
  box(solid,tower,0,-.3,0,5.28,16,5.28,0xdb9947);
  for(let i=0;i<4;i++){
    const front=local(tower,0,0,0,i*PI/2);
    for(const x of [-2.32,2.32]){
      box(solid,front,x,0,2.68,.56,15.58,.22,col.cream);
      box(solid,front,x*.9,15.58,2.11,1.1,4.6,1.1,plaster);
    }
    dial(front,12.76,2.68,1.68,wood);
    dial(front,12.76,2.71,1.46,col.cream);
    pole(solid,front(0,12.76,2.78),front(.81,13.39,2.78),.115,slate);
    pole(solid,front(0,12.76,2.78),front(-.26,13.86,2.78),.10,slate);
    for(const x of [-1,1]) solid.face(plaster,front(x*1.65,18.55,2.65),
      front(x*1.65,20,2.65),front(x*.33,20,2.65));
  }
  for(const y of [10.33,15.12,19.94]) box(solid,tower,0,y,0,6,.47,6,col.cream,true);
  turned(solid,tower,[[16.83,1.19],[17.22,.78,wood],[18.8,.61,wood]],8);
  turned(solid,tower,[[20.4,2.8],[21.5,2.86,bronze],[23.6,2.45,bronze],[25.18,.74,bronze],
    [26,.46,bronze],[27,0,col.ochre]],12);
  box(solid,tower,0,26.42,0,.19,2.1,.19,slate);
  box(solid,tower,0,27.82,0,1.16,.19,.18,slate);
}

// Faceted pale limestone with a wet, darker band at its base.
export function boulder(ctx,p,w,h,d){
  const {rock,rnd}=ctx;
  const n=5+floor(rnd()*3);
  const c=tint(0xfff2d5,.61+rnd()*.44),top=p((rnd()-.5)*w*.45,h,(rnd()-.5)*d*.45);
  const rim=Array.from({length:n},(_,i)=>{
    const a=TAU*(i+rnd()*.26)/n,x=w*(.69+rnd()*.31)*sin(a),z=d*(.71+.29*rnd())*cos(a);
    return [p(x,-1,z,.17),p(x*.97,h*.16,z*.97,.53),p(x*.77,h*(.46+.47*rnd()),z*.86)];
  });
  for(let i=0;i<n;i++){
    const [a,b,k]=rim[i],[A,B,K]=rim[(i+1)%n];
    rock.face(c,a,A,B,b);
    rock.face(c,b,B,K,k);
    rock.face(c,k,K,top);
  }
}

// Separate ribbons have a shared pivot in UV. The renderer projects them
// towards the camera, so a lighthouse can be seen from both sides of the bay.
export function echo(ctx,origin,w,length,c,alpha){
  const x=origin[0],z=origin[2],pivot=[x,z,x,z];
  const p=frame(x,z);
  for(let i=0;i<6;i++){
    const a=i/6,b=(i+.78)/6,half=w*(.93-.29*a);
    const da=(i%2 ? .17:-.19)*w;
    ctx.reflection.face(c,p(-half+da,.072,a*length,1,alpha*(1-a)),
      p(half+da,.072,a*length,1,alpha*(1-a)),p(half+da,.072,b*length,1,alpha*(1-b)),
      p(-half+da,.072,b*length,1,alpha*(1-b)),pivot);
  }
}


// Low piers interrupt the retaining wall and connect the high street to
// the boats. The little tenders are tied to the pier, not racing AI actors.
function tender(ctx,p,c){
  const {solid,foam}=ctx;
  let previous;
  for(const [z,r,h] of [[-2.67,.66,.54],[-1.85,.94,.52],[.34,1.02,.52],[1.87,.69,.64],[2.67,.04,.86]]){
    const row=[p(-.72*r,-.12,z,.47),p(-r,h-.11,z),p(-r,h,z),p(0,h-.19,z,.67),
      p(r,h,z),p(r,h-.11,z),p(.72*r,-.12,z,.47)];
    if(previous) for(let j=0;j<6;j++){
      const paint=j===0||j===5?c:j===1||j===4?0xffefcf:wood;
      solid.face(paint,previous[j],row[j],row[j+1],previous[j+1]);
    }
    previous=row;
  }
  for(const z of [-1.46,.08,1.34]) box(solid,p,0,.49,z,1.67,.12,.32,stone);
  box(solid,p,0,.15,-2.61,.58,.84,.34,slate);
  for(const s of [-1,1]) foam.face(0x0e3438,p(0,.067,-2.85,1,.65),p(0,.067,2.77,1,.65),
    p(1.38*s,.067,2.77,1,0),p(1.58*s,.067,-2.85,1,0));
  echo(ctx,p(0,0,0),1.68,4.7,c,.46);
}

function landing(ctx,p,length,boats){
  const {solid,foam,palette:col}=ctx;
  const center=p(0,0,length/2);
  ctx.piers.push(center);
  box(solid,p,0,1.04,length/2,2.84,.32,length,0xb6895c,true);
  for(let i=0;i<5;i++){
    box(solid,p,0,1.33,-.16+i*.47,2.77,1.32-.249*i,.48,stone);
  }
  for(let z=2.45;z<length;z+=.57){
    solid.face(wood,p(-1.41,1.37,z),p(1.41,1.37,z),p(1.41,1.37,z+.06),p(-1.41,1.37,z+.06));
  }
  for(const s of [-1,1]){
    for(let i=0;i<5;i++){
      const z=1+(length-1.42)*i/4;
      const q=local(p,1.23*s,0,z);
      turned(solid,q,[[-.2,.19],[.48,.19,slate],[1.95,.18,wood],[2.18,.18,col.cream],[2.18,0,stone]],6);
    }
    foam.face(0x0d3940,p(0,.072,0,1,.76),p(0,.072,length+.44,1,.65),
      p(2.46*s,.072,length+.44,1,0),p(2.46*s,.072,0,1,0));
    if(boats){
      const offset=s<0 ? .42:.73;
      tender(ctx,local(p,2.68*s,0,length*offset,.043*s),s<0?col.coral:col.petrol);
    }
  }
}

function outcrop(ctx){
  // Separate ridges, kept below the village skyline. Leave open sea on both sides.
  const {solid,rnd}=ctx;
  for(let j=0;j<2;j++){
    const n=84;
    let prev;
    for(let i=0;i<=n;i++){
      const s=i/n,x=70+395*s,z=562-j*54-105*s+16*sin(23*s+j)+rnd()*8;
      const shape=sin(PI*s)**.58;
      const h=1+shape*(j?39:73)*(1+.22*sin(14*s+j*3)+.09*sin(46*s)+.10*rnd());
      const a=[x,-1,z-18,.59],b=[x+7,h*.46,z-9,.78],c=[x,h,z];
      if(prev){
        const col=j?0x618182:0x91abb3;
        solid.face(col,prev[0],a,b);
        solid.face(col,prev[0],b,prev[1]);
        solid.face(col,prev[1],b,c);
        solid.face(col,prev[1],c,prev[2]);
      }
      prev=[a,b,c];
    }
  }
}

export function village(ctx,{island,houses,lighthouse,sailboats}){
  const {x,z,radius:R,height:H}=island;
  const {solid,rock,foam,rnd,palette:col}=ctx;
  const p=frame(x,z,-2.047);
  const base=[2.63,H*.22,H*.404,H*.593,H*.784,H];
  const radii=[.848,.684,.52,.356];
  const wall=0xbaa987;
  const cut=(a,r,y,shade=1)=>{
    const back=smooth(1.46,2.1,abs(a));
    const u=r*R*(1+back*(.032*sin(4*a)+.035*sin(11*a)));
    return p(u*sin(a)+R*.425*(1-r),y+back*.05*y*sin(5*a),.88*u*cos(a),shade);
  };
  const at=(a,r,y)=>{
    const [u,h,v]=cut(a,r,y);
    return frame(u,v,p.angle+Math.atan2(.88*sin(a),cos(a)),h);
  };
  // Terraces have thickness and flat shoulders on which buildings really stand.
  const levels=[[1,-1,.29],[.998,.57,.53],[.979,base[0],.93],[.782,base[0],1],
    [.76,base[1],.82],[.62,base[1],1],[.598,base[2],.87],[.456,base[2],1],
    [.434,base[3],.93],[.292,base[3],1],[.270,base[4],.98],[.195,base[4],1],
    [.162,H,1.05]];
  const n=72;
  let last;
  for(let i=0;i<=n;i++){
    const a=TAU*(i/n-.5);
    const ring=levels.map(([r,y,shade])=>cut(a,r,y,shade));
    if(last){
      const built=abs(a-PI/n)<1.531;
      for(let j=1;j<ring.length;j++){
        const earth=j>=3 && j%2===1;
        const masonry=built && (j===2 || j>=8);
        const batch=earth || (built && !masonry)?solid:rock;
        const paint=earth?(built?stone:0x84945a):built && !masonry?wall:0xfdf7e4;
        batch.face(paint,last[j-1],ring[j-1],ring[j],last[j]);
      }
      solid.face(stone,last.at(-1),ring.at(-1),p(R*.357,H,0));
      const q=at(a-PI/n,1.003,0),span=R*TAU/n;
      for(const s of [-1,1]){
        const b=s*span/2;
        foam.face(0x123939,q(0,.068,-.7,1,.60),q(b,.068,-.7,1,.60),
          q(b,.068,3.54,1,0),q(0,.068,3.54,1,0));
      }
      if(built){
        box(solid,q,0,base[0]-.36,-1.62,span*1.03,.39,.61,col.cream);
        box(solid,q,0,base[0],-2.37,.47,.54,.49,slate);
      } else {
        for(let k=0;k<2;k++) boulder(ctx,local(q,(rnd()-.5)*7,0,rnd()*4,rnd()*PI),
          2+rnd()*3.5,1.8+rnd()*4.6,2+rnd()*3.5);
      }
    }
    last=ring;
  }

  const pigments=[col.cream,col.ochre,col.coral,0xfacb9e,0xffdb8a,0xd6805d,
    0xecb693,0xf0cea8,0xf0dfbb,0xc0c9b3,0xe29d88,0xe7b065];
  let done=0;
  for(let row=0;row<4;row++){
    const radius=radii[row],end=round(houses*[.35,.635,.853,1][row]);
    // Keep alleys and little groves open instead of filling complete concentric rows.
    const alleys=[[.23,.69],[.06,.31,.52,.78],[.12,.41,.61,.90],[.25,.68,.84]][row];
    const slots=end-done+alleys.length,step=[2.92,3.04,2.88,2.95][row]/slots;
    const gaps=new Set(alleys.map(t=>floor(slots*t)));
    let prev;
    for(let j=0;j<slots;j++){
      const a=(j+.5)*step-[1.46,1.49,1.33,1.48][row];
      const span=radius*R*step*(1-.12*sin(a)**2);
      const w=min(12.8,span*(.81+rnd()*.064)),d=R*(.086+rnd()*.014)*(1-.398*sin(a));
      const q=at(a,radius+.019*(rnd()-.5),base[row]);
      if(gaps.has(j)){
        tree(ctx,q,14+rnd()*8);
        tree(ctx,local(q,-w*.31,0,d*.27),9+rnd()*5,true);
        tree(ctx,local(q,w*.37,0,d*.22),8+rnd()*10);
        continue;
      }
      const stories=3+min(3,floor(rnd()*(row>1?3:4)));
      const k=(floor(rnd()*(pigments.length-1))+(prev??0)+1)%pigments.length;
      prev=k;
      const variant=w<7.5?0:w>10.9?3:1+floor(2*rnd());
      house(ctx,q,w,d,stories,tint(pigments[k],.91+.09*rnd()),variant,row===0);
      if(!row){
        echo(ctx,cut(a,1,0),w*.45,10+rnd()*15,pigments[k],.32);
        if(j%3===0) tree(ctx,local(q,w*.59,0,d*.77),7+rnd()*3,true);
      }
      if(span-w>3.32 || rnd()<.23)
        tree(ctx,local(q,span*.48,0,d*.56),8+rnd()*9);
    }
    done=end;
  }

  for(let row=0;row<5;row++){
    const r=row<4?radii[row]:.236;
    for(let i=0;i<17;i++){
      const a=1.64+(TAU-3.28)*(i+rnd()*.74)/17;
      tree(ctx,at(a>PI?a-TAU:a,r,base[row]-.39),6+rnd()*(row===4?8:14),i%4===0);
    }
  }
  for(const a of [-1.47,-1.02,-.88,-.75,.12,.23,.34,.76,1.05,1.4]){
    tree(ctx,at(a,.235,base[4]-.14),9+rnd()*8);
  }
  chapel(ctx,local(p,R*.357,H,0,-.18));
  ctx.piers=[];
  for(const [a,length] of [[-.53,17],[.62,13],[1.22,15.4]]){
    const q=at(a,.975,0),tip=q(0,0,length);
    if(Math.hypot(tip[0]-lighthouse.x,tip[2]-lighthouse.z)>47) landing(ctx,q,length,sailboats>0);
  }
  outcrop(ctx);
}
