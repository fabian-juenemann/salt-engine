import * as T from 'three';
import {random,TAU} from '../engine/math.js';
import {dialHands,facadeAtlas,facadeBatch,facadeFinish,skyFade} from '../engine/facade.js';

const {sin,cos,hypot,abs,PI}=Math;
const iron=0x293339, rail=0x4d5650, copper=0x4b7f78, wheat=0xe7d0a6, slate=0x47535d;
const zinc=0x889292, ochre=0xd67c32, brick=0xa44930, stain=0x652f23;
const quay=.92;
const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);

// Four linear masks share a mip chain. Red modulates the local pigment,
// green adds stone, blue is reflected sky and alpha records warm light.
// Each tile has a three-texel bleed so arches survive oblique views.
function paintSheet(seed,lean){
  const rnd=random(seed);
  const falloff=Float32Array.from({length:58},(_,i)=>43*(i/57)**10);
  return facadeAtlas({columns:8,rows:8,tile:64,padding:3,lean,name:'Speicherfenster und Ziegel',paint});
  function paint(id,rgba,n){
    const day=12+26*rnd(),on=id%4===0||id%7===1,lit=on?96+101*rnd():0;
    const ashlar=id>40,wide=id>32,loading=id>=17&&id<=32;
    const span=wide?24:loading?19:13,center=wide?44:34;
    const glazed=!loading||(id>=25&&id%3!==0);
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const x=Math.min(57,Math.max(0,i-3)),y=Math.min(57,Math.max(0,j-3));
      const u=abs(x-28.5),v=abs(y-28.5),line=y>>2,bond=(x+(line%2)*6)%12;
      const dust=rnd()-.5;
      let r=190,g=0,b=0,a=0;
      if(id>0&&id<49){
        const arch=wide?0:Math.min(1,u/span);
        const head=center+(wide?0:(loading?12:9)*Math.sqrt(1-arch*arch))-y;
        const sill=loading?1:wide?14:11;
        const edge=Math.min(span-u,head,y-sill);
        const stone=ashlar?0:(y%4===0||bond===0?1:0);
        r=184+18*dust-16*stone-falloff[y];
        if(!wide&&u>24)r*=u>26?1.08:.62;
        if(!wide&&y>center&&abs(head+3)<2&&u<span+5){
          g=head< -3?13:24;r*=1.24;
          if(u<2.1){r=18;g=126}
        }
        if(!loading&&y<sill&&y>=sill-3&&u<span+3){r=26;g=y===sill-3?8:135}
        if(edge>=0){
          r=16;
          if(edge>1.3){
            const shade=Math.min(1,(edge-1)*.52);
            const cross=u<1.1||abs(y-(wide?29:32))<1.25;
            if(glazed){
              r=3+6*dust;
              b=(day+17*y/57+10*dust)*shade;
              a=lit*shade*(.63+.32*y/57+((x>>3)%2)*.08);
              if(id%5===1&&y<23){r=41;a*=.36;b*=.5}
              if(cross||(wide&&((x+1)%12<1.4||y%11===0))){r=9;b=3;a=0}
            }else{
              r=(x%4===0?31:81+12*dust)*shade;
              if(id%3===0)g=10;
              if(u<1||abs(y-8)<1.4||abs(y-29)<1.4||abs(y-.75*u-11)<1.3)r=19;
              if(y>32){r=7;b=22;a=lit*.88}
            }
          }
        }
      }else if(id>=49&&id<=52){
        r=182+14*dust-(y%6===0?39:0)-((x+3*(y>>2))%6===0?19:0)
      }else if(id>=53&&id<=56){
        r=183+11*dust+31*Math.cos(x*TAU/6)-(y%17===0?42:0)
      }else if(id>=57&&id<=59){
        r=(168+38*dust)*(y%10===0||(x+9*(y>>3))%18===0?.73:1)*(.46+.62*y/57);
        if(y>46)g=26
      }else if(id===60){
        r=9;b=53;a=119
      }else if(id===61){
        const d=hypot(u,v),mark=abs(sin(Math.atan2(u,v)*6));
        r=3;g=d<24?190:0;a=d<24?156:0;
        if(d>25&&d<27)g=88;
        if((d>17&&mark<.22)||d<2){g=0;a=0}
      }else if(id===62){r=138;a=255}
      else if(id===63){r=7;b=48+1.15*y}
      const k=4*(j*n+i);
      rgba[k]=Math.min(255,r);rgba[k+1]=g;rgba[k+2]=b;rgba[k+3]=a
    }
  }
}

// Rail-mounted, double-link luffing cranes. The upper stay, forearm and
// lattice boom share pins. A paired fall passes over the head to the hook.
function crane(f,x,z,side,scale,lift,reach,paint,lean){
  const {bar,face,box}=f;
  const pt=(u,h,v=0)=>[x+side*u*scale,quay+h*scale,z+(v+u*.094)*scale];
  const beam=(a,b,w,c=paint,d=w)=>bar(a,b,w*scale,c,d*scale);
  const block=(u,y,v,a,b,c,k,tile)=>box(...pt(u,y,v),a*scale,b*scale,c*scale,k,tile);
  function truss(a,b,r0,r1,steps,thick,c=paint){
    const dx=b[0]-a[0],dy=b[1]-a[1],l=hypot(dx,dy);
    const corner=(t,s,d)=>{
      const p=mix(a,b,t),r=(r0+(r1-r0)*t)*scale;
      p[0]+=s*r*dy/l;p[1]-=s*r*dx/l;p[2]+=d*r*.82;
      return p
    };
    for(const d of [-1,1]){
      for(const s of [-1,1])beam(corner(0,s,d),corner(1,s,d),thick,c);
      if(lean&&d===1)continue;
      for(let j=0;j<steps;j++){
        const s=j%2===0?1:-1;
        beam(corner(j/steps,s,d),corner((j+1)/steps,-s,d),thick*.6,c);
        if(d<0&&j%2===0)beam(corner(j/steps,s,-1),corner(j/steps,s,1),thick*.66,c)
      }
    }
  }
  for(const a of [-1,1])for(const d of [-1,1]){
    block(3.83*a,.46,2.77*d,2.3,.86,.86,iron);
    block(3.83*a,.97,2.77*d,1.61,.3,1.05,paint);
    beam(pt(3.83*a,.91,2.77*d),pt(2.07*a,6.37,1.96*d),.78,rail,.89);
    beam(pt(3.26*a,2.12,2.48*d),pt(.43*a,6.21,1.94*d),.24,rail);
    beam(pt(2.25*a,6.37,2*d),pt(1.47*a,9.75,1.33*d),.54,rail);
    beam(pt(2.25*a,6.37,2*d),pt(-1.47*a,9.75,1.33*d),.21,rail)
  }
  block(0,6.28,0,5.9,.54,5.13,rail);
  f.round(x,quay+9.22*scale,z,2.47*scale,.72*scale,2.47*scale,iron,12,false);
  block(-1.61,10.36,0,9.06,.9,4.76,paint);
  block(-3.59,12.41,.03,5.12,3.3,4.41,paint);
  block(-3.57,14.12,0,5.41,.26,4.62,iron);
  block(-5.84,10.1,0,1.81,2.84,4.26,rail);
  block(-3.23,12.62,-2.236,3.73,1.53,.1,iron,53);
  block(-3.34,11.38,-2.219,4.01,.23,.09,wheat);
  block(.86,12.98,-1.69,2.77,3.72,2.26,wheat);
  block(.96,13.43,-1.72,2.92,1.91,2.38,iron,60);
  for(const u of [.16,1.36])block(u,13.43,-2.963,.107,1.92,.1,iron);
  block(.98,14.77,-1.72,3.23,.23,2.58,paint);
  block(2.19,11.91,-2.87,.4,.32,.28,wheat,62);
  for(const h of [10.78,11.61])beam(pt(-6.07,h,-2.58),pt(2.21,h,-2.58),.087,iron);
  for(let i=0;i<6;i++)beam(pt(-6+i*1.6,10.69,-2.58),pt(-6+i*1.6,11.62,-2.58),.087,iron);
  // The access ladder follows the sloped tower, from the maintenance
  // landing to the cab. The lower flight is tucked against a rear leg.
  for(const s of [-1,1]){
    beam(pt(-.48+s*.42,6.42,-2.55),pt(-.48+s*.42,10.76,-2.55),.107,wheat);
    beam(pt(-3.81+s*.42,1.08,-3.22),pt(-1.26+s*.42,6.41,-2.55),.092,rail)
  }
  if(!lean)for(let j=0;j<12;j++){
    const t=j/12;
    beam(pt(-.89,6.55+4*t,-2.55),pt(-.07,6.55+4*t,-2.55),.084,zinc);
    beam(pt(-4.23+t*2.55,1.22+t*5.25,-3.22+t*.67),pt(-3.39+t*2.55,1.22+t*5.25,-3.22+t*.67),.081,zinc)
  }
  const pin=pt(2.31,11.34),elbow=pt(reach,lift),peak=pt(-2.2,21.7),heel=pt(reach-5,lift+2.01);
  const nose=pt(reach+9,lift-2.66);
  for(const d of [-1,1]){
    beam(pt(-5.49,14,1.55*d),pt(-2.2,21.71,.96*d),.33);
    beam(pt(-.5,11,1.55*d),pt(-2.2,21.71,.96*d),.39);
    beam(pt(-2.2,21.71,.96*d),pt(reach-5,lift+2.01,.65*d),.174,rail);
    beam(pt(-2.2,21.71,.96*d),pt(reach,lift,.67*d),.094,iron);
    beam(pt(-5.79,14.14,1.53*d),pt(reach-5,lift+2.01,.65*d),.081,iron)
  }
  block(-2.2,21.62,0,1.06,1.07,2.56,paint);
  beam(pin,peak,.17,iron);
  truss(pin,elbow,.91,.65,9,.227);
  truss(heel,nose,.61,.29,10,.184);
  block(reach,lift,0,1.32,1.64,1.97,paint);
  block(reach-5,lift+2.01,0,1.36,1.21,1.61,paint);
  block(reach+9,lift-2.66,0,.98,1.09,1.12,rail);
  // Paired sheaves, the bearing caps and the fine top return cable.
  for(const [u,y,v,r] of [[reach,lift,-1.05,.68],[reach-5,lift+2.01,-.86,.52],[reach+9,lift-2.66,-.64,.52]]){
    const center=pt(u,y,v);
    for(let i=0;i<8;i++){
      const a=i/8*TAU,b=(i+1)/8*TAU;
      face(center,pt(u+r*cos(a),y+r*sin(a),v),pt(u+r*cos(b),y+r*sin(b),v),null,iron)
    }
    block(u,y,v-.057,r*.71,r*.71,.15,ochre)
  }
  beam(pt(reach-5,lift+2.48,-.41),pt(reach+9,lift-2.18,-.34),.097,iron);
  if(!lean){
    for(let i=0;i<5;i++)block(-4.72+i*.73,12.58,-2.309,.116,1.48,.08,rail);
    block(.94,14.01,-2.93,2.88,.099,.098,iron);
    block(.21,15.14,-1.26,.19,.54,.19,iron);
    block(.21,15.54,-1.26,.33,.32,.33,0xff5322,62)
  }
  block(reach-5,lift+2.8,0,.28,.41,.34,0xff4619,62);
  const drop=lift*.43;
  for(const s of [-1,1])beam(pt(reach+9+s*.33,lift-2.66),pt(reach+9+s*.18,drop),.071,iron);
  block(reach+9,drop,0,.99,1.18,.88,ochre);
  block(reach+9,drop+.24,0,1.04,.26,.93,iron);
  const hook=pt(reach+9,drop-.55);
  beam(hook,pt(reach+9,drop-1.42),.2,iron);
  beam(pt(reach+9,drop-1.42),pt(reach+9.45,drop-1.18),.2,iron);
  // A guard grille at the pivot, visible edge-on from the promenade.
  face(pt(1.96,9.99,-2.28),pt(3.2,10.08,-1.68),pt(3.22,11.75,-1.13),pt(2.14,11.56,-1.9),rail)
}

// The street runs along X. Bay widths and floor heights stay metric even
// on the end walls, which are the dominant faces looking along the canal.
function storehouse(f,rnd,x,z,bays,levels,type,color,lean){
  const {face,panel,box,bar}=f,win=()=>1+Math.floor(rnd()*16);
  const bay=type===3?4.16:3.18,h=type===3?3.9:3.04,w=bays*bay,d=11.6+3*rnd();
  const base=quay+.45,eaves=base+levels*h,lo=x-w/2,hi=x+w/2;
  const roof=rnd()<.42?0x5d4741:slate;
  const band=type===1?0xd4ac7d:0xbe8a5e;
  box(x,quay+.23,z+d/2,w+.42,.56,d+.46,rail);
  for(let i=0;i<levels;i++){
    const y=base+i*h;
    for(let j=0;j<bays;j++){
      const load=j===Math.floor(bays/2);
      const tile=i===0?25+(j*3%8):type===3?33+(j+i)%8:load?17+(i%7):win();
      panel(lo+(j+.5)*bay,y,z,bay,h,color,tile)
    }
    for(const a of [-1,1])for(let j=0;j<4;j++){
      panel(x+a*w/2,y,z+(j+.5)*d/4,d/4,h,color,type===3?33+(j+i)%8:win(),a*PI/2)
    }
  }
  panel(x,base,z+d,w,eaves-base,color);
  for(let i=0;i<=bays;i++)if(i===0||i===bays||i%2===0){
    const u=lo+i*bay;
    box(u,(eaves+base)/2,z-.081,.37,eaves-base,.31,color);
    if(!lean)panel(u,eaves-.71,z-.256,.46,.54,band)
  }
  box(x,eaves-.21,z-.16,w+.56,.33,.51,band);
  panel(x,eaves-.61,z-.25,w,.18,stain);
  if(levels>2){
    box(x,base+h,z-.19,w+.38,.18,.39,band);
    // Continuous loading stage with cast-iron brackets.
    if(type!==1){
      box(x,base+h-.56,z-.93,w-.13,.22,1.94,rail);
      for(let j=0;j<bays;j+=2){
        const u=lo+(j+.5)*bay;
        bar([u,base+h-.44,z-1.79],[u,base+h+.57,z],.086,iron)
      }
    }
  }
  function gable(l,r,rise,material){
    const u=(l+r)/2,b=eaves+rise;
    for(const side of [z,z+d])face([r,eaves,side],[l,eaves,side],[u,b,side],null,color);
    for(const q of [l,r]){
      face([q,eaves,z],[q,eaves,z+d],[u,b,z+d],[u,b,z],material,50);
      bar([q,eaves,z-.13],[u,b,z-.13],.31,band,.43)
    }
    panel(u,eaves+.41,z-.028,1.87,rise*.46,color,win())
  }
  if(type===0||type===1){
    const rise=Math.min(6.1,w*.369);
    gable(lo,hi,rise,roof);
    if(type===1){
      // Crow steps and a hoist under the pointed dormer.
      for(const dir of [-1,1])for(let j=0;j<4;j++){
        const a=x+dir*w*(j+.5)/8,b=eaves+rise*(1-j/4);
        panel(a,b-rise/4-.42,z-.16,w/8,rise/4+.89,color);
        box(a,b+.51,z-.16,w/8+.047,.16,.56,band)
      }
      box(x,eaves+rise+.32,z-.14,.8,1.72,.89,color);
      box(x,eaves+rise+1.23,z-.14,1.04,.2,1.06,band)
    }
    box(x,eaves+rise*.62,z-1.15,.22,.24,2.88,iron);
    bar([x,eaves+rise*.62,z-2.46],[x,eaves+rise*.81,z],.097,iron);
    bar([x,eaves+rise*.62,z-2.46],[x,eaves+.24,z-2.46],.067,iron)
  }else if(type===3){
    for(let i=0;i<bays;i+=2)gable(lo+i*bay,lo+(i+2)*bay,2.42,zinc)
  }else{
    // A folded mansard with a line of narrow copper-clad dormers.
    const y=eaves+2.67;
    for(const q of [lo,hi]){
      face([q,eaves,z],[q,eaves,z+d],[q,y,z+d-2],[q,y,z+2],color);
      face([q,y,z+2],[q,y,z+d-2],[q,y+1.67,z+d*.5],null,color)
    }
    for(const side of [-1,1]){
      const a=side<0?z:z+d,b=a-side*2;
      for(let j=0;j<bays;j++){
        const l=lo+j*bay,r=l+bay;
        face([l,eaves,a],[r,eaves,a],[r,y,b],[l,y,b],roof,49)
      }
      face([lo,y,b],[hi,y,b],[hi,y+1.67,z+d*.5],[lo,y+1.67,z+d*.5],roof)
    }
    for(let j=0;j<bays;j+=2){
      const u=lo+bay*(j+.5);
      box(u,eaves+.94,z+.77,1.49,1.9,1.45,copper);
      box(u,eaves+1.94,z+.66,1.83,.21,1.93,rail);
      panel(u,eaves+.33,z+.019,1.04,1.39,iron,win())
    }
  }
  if(type!==3){
    const a=lo+w*.197,b=eaves+(type===2?5:3.56);
    box(a,b-1.84,z+3.89,.94,3.8,1.36,color);
    box(a,b,z+3.89,1.12,.32,1.61,rail)
  }
  if(!lean&&levels>2){
    // Pale brick dentils break the shadow under the eaves. Hoist doors
    // have a timber threshold and a pair of steel balcony rails per floor.
    for(let j=0;j<2*bays;j++)panel(lo+(j+.5)*bay*.5,eaves-.71,z-.268,.35,.32,band);
    const u=lo+(Math.floor(bays/2)+.5)*bay;
    for(let j=1;j<levels;j++){
      const y=base+h*j;
      box(u,y,z-.28,2.18,.16,.68,rail);
      for(const d of [-1,1])bar([u+d*.97,y,z-.58],[u+d*.97,y+.86,z-.58],.097,iron);
      bar([u-.99,y+.86,z-.58],[u+.99,y+.86,z-.58],.103,iron)
    }
    if(type===2){
      for(const d of [-1,1]){
        const u=x+d*w*.21;
        box(u,eaves+4.18,z+d*.05+6.46,2.8,1.35,1.87,zinc);
        box(u,eaves+4.91,z+d*.05+6.46,3.04,.23,2.05,rail);
        panel(u,eaves+4.15,z+d*.05+5.51,2.36,.63,iron,53)
      }
    }
  }
}

// A stepped customs clock and a verdigris cupola, on axis with the old
// loading court. The face is part of the sheet, the hands follow the sky.
function clockTower(f,x,z){
  const {box,bar,panel,round}=f;
  box(x,11.02,z,8.48,20.2,8.48,brick);
  for(const a of [-1,1])for(const b of [-1,1]){
    box(x+a*4.05,11.24,z+b*4.05,.91,20.71,.91,0x90412b);
    box(x+a*4.05,21.82,z+b*4.05,1.09,.47,1.09,wheat);
    round(x+a*4.05,22,z+b*4.05,.7,1.93,0,copper,4)
  }
  for(const y of [5.1,14.9,20.3,21.1])box(x,y,z,8.96,.28,8.96,0xd4b689);
  box(x,23.91,z,7.53,5.63,7.53,0x833e2e);
  for(const a of [-PI/2,0,PI/2]){
    const wall=(u,y,r,w,h,c,t)=>panel(x+u*cos(a)+r*sin(a),y,z+u*sin(a)-r*cos(a),w,h,c,t,a);
    for(let i=0;i<5;i++)for(let j=-1;j<=1;j++){
      wall(2.07*j,1.22+i*3.86,4.27,2.02,3.62,brick,i===0?27:4+i+j)
    }
    wall(0,21.56,3.8,4.89,4.89,iron,61);
    for(const d of [-1,1])wall(d*3.33,21.26,3.82,.33,5.19,wheat)
  }
  box(x,26.8,z,8.29,.51,8.29,wheat);
  box(x,27.23,z,8.71,.45,8.71,rail);
  const profile=[[27.43,5.76],[28.03,4.47],[29.24,2.83],[30.13,2.54],[30.58,2.76],
    [31.06,2.31],[32.8,2.31],[33,2.85],[33.68,2.07],[34.55,1.94],[35.31,1.46],[36.51,.59],[38.27,.1]];
  for(let i=1;i<profile.length;i++){
    const [y,r]=profile[i-1],[u,q]=profile[i];
    round(x,y,z,r,u-y,q,i===6?iron:copper,8,false,i===6?60:0)
  }
  for(let i=0;i<8;i++){
    const a=i/8*TAU;
    box(x+cos(a)*2.34,31.92,z+sin(a)*2.34,.31,1.92,.31,rail)
  }
  round(x,38.04,z,.36,.56,.36,ochre,8);
  bar([x,38.51,z],[x,40.44,z],.12,iron);
  f.face([x,40.4,z],[x+2.65,40.07,z],[x,39.58,z],null,brick)
}

function grainTerminal(f,x,z,side,lean){
  const {round,box,bar,panel}=f;
  const h=side<0?21:18.5;
  for(let i=0;i<5;i++){
    const u=x+(i-2)*5.45;
    round(u,quay,z,2.79,h-quay,2.79,0xd3c6aa,lean?10:16,false,53);
    round(u,h,z,2.9,.45,2.9,rail,12,false);
    round(u,h+.45,z,2.91,1.43,.41,zinc,12);
    round(u,quay,z,2.9,1.98,2.9,rail,10);
    box(u,h+2.01,z,.6,.73,.61,iron);
    panel(u,5.46,z-2.805,1.83,6.53,0xab4431)
  }
  const u=x+side*16;
  box(u,h*.72,z,5.71,h*1.41,6.53,0xc0ad8e);
  box(u,h*1.44,z,6.28,3.98,7,0xb85e3a);
  box(u,h*1.44+2.07,z,6.7,.32,7.36,rail);
  panel(u,h*1.44-.76,z-3.54,5.81,1.91,iron,60);
  for(let j=0;j<7;j++)for(const d of [-1,1])panel(u+d*1.11,2.1+j*3,z-3.31,1.66,2.08,rail,37);
  box(x+side*2,h+2.39,z,28.41,1.19,1.62,rail);
  for(let i=0;i<9;i++){
    const a=x-12*side+i*side*3.1;
    bar([a,h+3,z-.79],[a,h+3.99,z-.79],.087,iron)
  }
  bar([x-12*side,h+3.99,z-.79],[u,h+3.99,z-.79],.09,iron);
  bar([u,h+3.93,z-2],[x,h-6.02,z-7.5],.83,zinc)
}

function chimney(f,x,z,h,bands,lean){
  const segments=lean?8:12;
  f.round(x,.88,z,2.67,6.11,2.14,stain,segments);
  const a=6.99;
  f.round(x,a,z,1.85,h-a,1.06,brick,segments,false);
  for(let i=0;i<4;i++){
    const y=h-3.14*i-1.11,r=1.113+.79*(h-y)/(h-a);
    f.round(x,y,z,r,bands?1.32:.29,r-.019,bands?0xebd2a7:rail,segments,false)
  }
  f.round(x,h,z,1.25,1.14,1.32,rail,segments);
  f.box(x,h+1.33,z,.28,.46,.28,0xff391e,62)
}

function waterline(f,l,r,lean){
  const {box,bar,panel}=f,w=r-l;
  box((l+r)/2,-.81,145.41,w,3.42,89.12,0x413b37);
  box((l+r)/2,.77,100.9,w,.44,1.1,0x958a77);
  const count=Math.floor(w/5);
  for(let i=0;i<count;i++){
    const x=l+(i+.5)*w/count;
    panel(x,-1.92,100.81,w/count,2.55,0x817566,57+i%3);
    box(x,-.35,100.44,.44,3.39,.69,iron);
    box(x,1.19,100.44,.51,.28,.78,wheat);
    if(i%3===0){
      box(x+1.44,1.24,101.26,.48,.65,.53,iron);
      box(x+1.44,1.55,101.26,.86,.27,.68,ochre)
    }
    if(i%4===0){
      const a=x+2.21;
      bar([a,.93,101.1],[a,6.35,101.1],.148,rail);
      bar([a,6.28,101.1],[a+.98,6.7,100.69],.141,rail);
      box(a+1.11,6.63,100.62,.76,.19,.52,iron);
      box(a+1.11,6.45,100.62,.55,.18,.43,wheat,62);
      if(!lean)for(const d of [-1,1])bar([a-1.03+d*.29,-1.36,100.29],[a-1.03+d*.29,1.52,100.29],.095,ochre);
      if(!lean)for(let k=0;k<8;k++)bar([a-1.33,-1.19+k*.36,100.28],[a-.73,-1.19+k*.36,100.28],.086,ochre)
    }
  }
}

function distanceRow(f,l,r,rnd,lean){
  const {box,panel,face}=f;
  for(let a=l;a<r-6;){
    const w=Math.min(r-a,10+rnd()*14),x=a+w/2;
    const z=151+rnd()*19,h=9+13*rnd();
    const c=[0x806253,0x936a54,0xad977e,0x985444][Math.floor(rnd()*4)];
    box(x,h/2+.5,z+6,w,h,12,c);
    const y=h+.5;
    for(const b of [z,z+12]){
      face([a,y,b],[a+w,y,b],[a+w,y+3.8,z+6],[a,y+3.8,z+6],slate)
    }
    for(const b of [a,a+w])face([b,y,z],[b,y,z+12],[b,y+3.8,z+6],null,c);
    for(let i=0;i+2.78<h;i+=3.11)for(let j=0;j<=4;j++){
      panel(a+(j+.5)*w/5,y-i-2.78,z-.052,w/5,2.78,c,41+Math.floor(rnd()*8))
    }
    if(!lean)box(x+1,y+3,z+4,1.23,4.6,1.46,rail);
    a+=w+.82
  }
}

// The last reach bends inland. Its top reduces to a low armoured bank,
// below the line of sight well before the perspective camera's far plane.
function headland(f,side){
  let x=side*236,z=100.85,h=.9;
  for(let i=0;i<16;i++){
    const u=x+side*11,v=z+1.5+i*.53,y=h-.075;
    f.face([x,h,z],[u,y,v],[u,-2.5,v],[x,-2.5,z],rail,59);
    f.face([x,h,z],[u,y,v],[u,y,213],[x,h,213],0x686649);
    if(i<6)f.box(x+5*side,h+.7,z+3.1,.81,1.67,.93,iron);
    x=u;z=v;h=y
  }
}

// A few partly unloaded bays. End doors face both directions along the
// railway, so the locking rods pick up light from either end of the walk.
function consignment(f,x,z,c,stack,lean){
  const {box,bar,panel}=f;
  function container(y,color){
    box(x,y+1.24,z,5.98,2.48,2.39,color,54);
    for(const dy of [.09,2.39])box(x,y+dy,z,6.09,.18,2.47,color);
    for(const d of [-1,1]){
      const a=x+d*3.018;
      for(const side of [-1,1])box(a,y+1.24,z+side*1.135,.145,2.52,.144,iron);
      if(!lean)for(let i=-1;i<=1;i++)bar([a,y+.09,z+i*.79],[a,y+2.42,z+i*.79],.085,zinc)
    }
    panel(x+2.19,y+1.53,z-1.202,.92,.44,wheat);
    if(!lean)for(let j=0;j<3;j++)panel(x+2.18,y+1.587+j*.11,z-1.216,.68,.069,iron)
  }
  container(quay,c);
  if(stack)container(quay+2.57,stack)
}

function dunnage(f,x,z,lean){
  for(let j=0;j<3;j++)for(let i=0;i<3-j;i++){
    const u=x+(i-1+j*.5)*1.48,y=quay+j*1.13;
    f.box(u,y+.54,z,1.43,1.09,1.32,j===1?0xa27246:0xbf9461);
    for(const d of [-1,1])f.panel(u+d*.49,y,z-.676,.107,1.12,rail);
    if(!lean)f.bar([u-.67,y+.08,z-.68],[u+.67,y+1,z-.68],.096,0xdfb07b)
  }
}

// Enamel letters painted on five separate bins, read from the promenade.
function mill(f,x,z,h){
  const glyphs=[
    [[0,0],[0,1],[.5,.4],[1,1],[1,0]],
    [[0,1],[0,.17],[.17,0],[.83,0],[1,.17],[1,1]],
    [[0,0],[0,1],null,[0,.5],[1,.5],null,[1,0],[1,1]],
    [[0,1],[0,0],[1,0]],
    [[1,1],[0,1],[0,0],[1,0],null,[0,.5],[.82,.5]]
  ];
  for(let i=0;i<5;i++){
    const a=x+(2-i)*5.45;
    const point=p=>[a+(0.5-p[0])*2.39,h+3.55*p[1],z-2.85];
    let last=null;
    for(const p of glyphs[i]){
      if(last&&p)f.bar(point(last),point(p),.43,0x9e3422,.1);
      last=p
    }
    if(i===1)for(const d of [-1,1])f.box(a+.78*d,h+4.18,z-2.85,.56,.52,.11,0x9e3422)
  }
}

const fronts=[
  // left edge, setback, bays, floors, gable treatment, local brick
  [-231,8,6,2,3,0x917463],[-205,3,5,4,0,brick],[-188,3,5,3,1,0xab5732],
  [-169,4,7,4,2,0xa77b58],[-144,1,6,2,3,0x9b5438],[-115,4,5,4,0,stain],
  [-98,4,5,4,1,0x99432e],[-79,9,5,3,0,0xb85c41],[-62,7,6,4,2,0xcf9769],
  [-39,4,6,2,3,0x994e37],[-11,3,5,4,1,0xb85b34],[6,3,5,4,0,0x9a4935],
  [24,5,7,3,2,0xc18452],[49,1,5,4,0,0xb05933],[66,1,5,4,1,0x9c4938],
  [95,3,7,3,2,0xcd9866],[120,6,6,2,3,0xab5839],[147,5,5,3,0,brick],
  [165,4,5,4,1,0xa05039],[183,4,7,4,2,0xac7751],[209,7,6,2,3,0x896e53]
];
const cranes=[
  [-186,1,.85,23,14,0xa44b28],[-109,-1,.86,25,11,0xd27c35],[-58,1,1.03,29,12,0xb55931],
  [-23,1,.76,26,15,0x537572],[18,1,1,26,13,0xc4652e],[62,-1,.81,27,9,0x53716d],
  [102,1,1.04,28,12,0xcc6b30],[151,1,.88,24,14,0xb55d2e],[202,-1,.94,25,11,0x51736f]
];

function district(root,material,sheet,lean,seed,lo,hi,name){
  const f=facadeBatch(sheet,{flatTile:0}),rnd=random(seed+lo),inside=x=>x>=lo&&x<hi;
  waterline(f,lo,hi,lean);
  if(lo===-236)headland(f,-1);
  if(hi===236)headland(f,1);
  distanceRow(f,lo,hi,rnd,lean);
  for(const [x,z,bays,h,type,c] of fronts)if(inside(x)){
    storehouse(f,rnd,x+bays*(type===3?2.08:1.59),112+z,bays,h,type,c,lean)
  }
  for(const [x,side,s,h,r,c] of cranes)if(inside(x))crane(f,x,106,side,s,h,r,c,lean);
  if(inside(88.5))clockTower(f,88.5,118);
  if(inside(-141))grainTerminal(f,-141,141,-1,lean);
  if(inside(130))grainTerminal(f,130,141,1,lean);
  if(inside(-29))grainTerminal(f,-29,139,1,lean);
  if(inside(-29))mill(f,-29,139,13.83);
  for(const [x,c,s] of [[-208,copper],[-165,stain,0x336071],[-158,ochre],[-132,rail],
    [-85,copper,stain],[-44,0x295363],[-37,0x914e22,copper],[-11,0xb56837],[7,copper],
    [35,stain],[42,0x345868,0x9f4d28],[79,rail],[115,0xb5662d],[122,stain,0x3e6662],
    [171,0x385569],[188,0xc16e26,rail],[215,0x8c4228]]){
    if(inside(x))consignment(f,x,104.25,c,s,lean)
  }
  for(const x of [-220,-144,-95,-69,-3,27,49,92,139,159,181,223]){
    if(inside(x))dunnage(f,x,105.12,lean)
  }
  for(const [x,z,h,bands] of [[-176,146,32,true],[-79,143,36,false],[-74,142,29,false],
    [-4,143,32,true],[48,148,25,false],[185,146,38,true]]){
    if(inside(x))chimney(f,x,z,h,bands,lean)
  }
  return f.finish(root,material,name)
}

// Preserve contrast along the first quay before the river mist gathers
// between the warehouses. All filtering and occlusion are continuous.
const fragmentHeader=`
  uniform vec4 quayHands;
  float quayHand(vec2 p,vec2 v,float width){
    vec2 d=p-v*clamp(dot(p,v)/max(dot(v,v),1.e-8),0.,1.);
    return 1.-smoothstep(width,width+.024,length(d));
  }
`;
const edit=`
  if(floor(vUV.x*8.)==5.&&vUV.y>.875){
    vec2 dial=(vUV-vec2(5.5,7.5)*.125)*(512./57.);
    float ink=max(quayHand(dial,quayHands.xy,.026),quayHand(dial,quayHands.zw,.016));
    facadeMask*=1.-ink;
  }
`;
const shade=`
  color+=base*saltDay*vec3(.12,.085,.056)*(.34+.66*abs(N.z));
  // Four fenders between each pair of lights, with a different pitch at
  // each basin. Keep the amber pools on the apron and the sheet piling.
  if(facadeLights>0.&&P.z<110.&&P.y<7.){
    vec2 spacing=P.x< -81.?vec2(-236.,5.):(P.x<78.?vec2(-81.,159./31.):vec2(78.,158./31.));
    float along=mod(P.x-spacing.x-3.32+1.5*spacing.y,4.*spacing.y)-2.*spacing.y;
    vec3 fall=vec3(along,6.45-P.y,P.z-100.62);
    color+=facadeLights*base*vec3(3.2,1.47,.53)/(1.+.093*dot(fall,fall));
  }
  float back=smoothstep(119.,181.,P.z);
  dist*=mix(.32,.94,back);
  color=mix(color,saltAir,.076*back);
`;

export function buildSkyline({root,lighting,lean=false,seed=1701,dusk={value:0}}){
  const sheet=paintSheet(seed+341,lean),hands=new T.Vector4();
  const opts=facadeFinish({name:'Speicherstadt',uniforms:{quayHands:{value:hands}},
    fragmentHeader,paint:'ao*=.53+.47*smoothstep(-1.36,2.4,P.y);',shade},
    {atlas:sheet,dusk,edit});
  const mat=lighting.surface(skyFade(opts,195,261));
  // Existing inspection handles share the same slots as the mask shader.
  mat.uniforms.quayDusk=opts.uniforms.saltFacadeDusk;
  mat.uniforms.quaySheet=opts.uniforms.saltFacade;
  const districts=[
    district(root,mat,sheet,lean,seed,-236,-81,'Kornsilos am Westkai'),
    district(root,mat,sheet,lean,seed,-81,78,'Kranbahn und Speicher'),
    district(root,mat,sheet,lean,seed,78,236,'Zollturm und Werft')
  ];
  let last;
  function update(time,weather){
    const hour=weather?.hour??15.5;
    if(hour!==last){dialHands(hour,hands);last=hour}
  }
  update(0);
  return {update,dispose(){
    if(!districts.length)return;
    for(const mesh of districts){mesh.removeFromParent();mesh.geometry.dispose()}
    districts.length=0;mat.dispose();sheet.dispose()
  }}
}
