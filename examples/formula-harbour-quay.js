import {TAU,clamp} from '../engine/math.js';
import {frame,local,tint,box,turned,pole,roof} from './formula-harbour-shapes.js';
import {tree,boulder,echo} from './formula-harbour-village.js';

const {sin,cos,hypot,PI}=Math;
const iron=0x304148,slate=0x435860,stone=0xb9ac94,bronze=0x588477,timber=0x89583d;

// The pier, rock armour and keeper's house are fixed at sea level.
// Only the tower scales with the editable beacon height.
function breakwater(ctx,p,length){
  const {rock,solid,foam,rnd,palette:col}=ctx;
  box(rock,p,0,-1,-length/2,6.12,3.1,length,0xf3ebd9);
  box(solid,p,0,2.1,-length/2,6.4,.31,length+.32,stone);
  for(const s of [-1,1]){
    for(let i=4;i<length;i+=2.61){
      const q=local(p,s*(3.28+rnd()*.23),0,-i,rnd());
      boulder(ctx,q,2.6,.87+1.07*rnd(),1.72+rnd());
    }
    for(let i=9;i<=length;i+=4.5){
      box(solid,p,s*2.7,2.4,-i,.29,.69,.32,iron);
      box(solid,p,s*2.7,3.08,-i,.45,.16,.41,slate,true);
    }
    foam.face(0x153937,p(s*3,.068,-length,1,.61),p(s*3,.068,-4,1,.61),
      p(s*7.4,.068,-4,1,0),p(s*7.4,.068,-length,1,0));
  }
  turned(rock,p,[[-1,9.87],[.45,9.79,0xdac2ab],[2.5,8.74,0xffefd9]],18);
  turned(solid,p,[[2.48,8.81],[2.66,8.99,iron],[2.95,8.99,stone],[2.95,0,col.cream]],18);
  for(let i=0;i<32;i++){
    const a=TAU*i/32;
    const q=local(p,9.15*sin(a),0,9.15*cos(a),a);
    boulder(ctx,q,1.53+rnd(),.88+1.46*rnd(),1.6+rnd()*1.7);
    const w=2.14+rnd(),d=4+2*rnd();
    foam.face(0x102e33,q(-w,.066,-1,1,.72),q(w,.066,-1,1,.72),q(w,.066,d,1,0),q(-w,.066,d,1,0));
    foam.face(0xceeee2,q(-1.95,.069,2.23,1,.26),q(1.63,.069,2.26,1,.48),
      q(1.11,.069,3.12+rnd(),1,0),q(-1.83,.069,3.35,1,0));
  }

  // A run of curved rails leaves a gap for the landing steps.
  const rail=(a,y)=>p(8.43*sin(a),y,8.43*cos(a));
  for(let i=-13;i<6;i++){
    if(i===-1 || i===0) continue;
    const a=TAU*i/32,b=TAU*(i+1)/32;
    pole(solid,rail(a,2.94),rail(a,3.98),.067,iron);
    pole(solid,rail(a,3.93),rail(b,3.93),.056,iron);
    if(i===-2 || i===5) pole(solid,rail(b,2.94),rail(b,3.98),.067,iron);
  }
  for(let i=0;i<8;i++){
    box(solid,p,0,.24,8.68+i*.52,2.83,2.71-.27*i,.56,stone);
  }
  for(const s of [-1,1]){
    box(solid,p,s*1.17,.23,13.43,.35,1.98,.31,timber);
    box(solid,p,s*1.17,2.17,13.43,.45,.16,.41,stone,true);
  }
  box(solid,p,0,.89,13.34,3.49,.23,1.71,timber,true);
  const q=local(p,10.48,0,-3.3,-.08);
  box(rock,q,0,-1,0,11.3,3.65,10,0xfff5e1);
  box(solid,q,0,2.61,0,11.48,.33,10.29,stone);
  for(let i=-5;i<6;i+=2){
    boulder(ctx,local(q,i,0,5.1,rnd()),1.76+rnd(),1.6+rnd(),1.5+rnd());
    boulder(ctx,local(q,5.47,0,i,rnd()),1.73+rnd(),1.25+rnd(),1.28+rnd());
  }
  tree(ctx,local(q,4.52,2.83,-3.38),9.56);
  tree(ctx,local(q,4.71,2.83,-1.62),6.48);
  box(solid,q,0,2.92,0,7.79,4.4,5.68,col.ochre);
  box(solid,q,0,7.15,0,8.26,.24,6.1,timber,true);
  roof(ctx.roofs,q,8.47,6.27,7.37,1.51,col.roof);
  box(solid,q,2.51,7.84,-1.04,.74,1.87,.66,stone);
  box(solid,q,2.51,9.7,-1.04,.97,.21,.9,col.roof);
  box(solid,q,0,2.94,2.86,1.35,2.69,.13,col.cream);
  box(solid,q,0,2.94,2.96,1.03,2.44,.14,col.petrol);
  for(const a of [0,PI/2,-PI/2]){
    const f=local(q,0,0,0,a);
    for(const s of [-1,1]){
      const z=a?3.96:2.9,x=s*(a?1.26:2.36);
      box(solid,f,x,4.21,z,1.34,1.97,.19,col.cream);
      box(solid,f,x,4.31,z+.1,1.01,1.62,.12,iron);
      for(const b of [-1,1]) box(solid,f,x+b*.73,4.28,z+.04,.41,1.79,.16,col.petrol);
    }
  }
}

function lighthouse(ctx,p,h){
  const {solid,lens,palette:col}=ctx;
  const scale=(h-2.95)/24.05;
  const q=(x,y,z,t,a)=>p(x*scale,2.95+y*scale,z*scale,t,a);
  const c=col.cream,r=col.coral;
  const n=24;
  turned(solid,q,[[0,4.19],[.48,4.19,iron],[.79,3.86,stone],[1.14,3.86,c],
    [1.32,3.51,c],[6.06,3.24,c],[10.67,2.96,r],[15.2,2.68,c],
    [15.32,2.93,stone],[15.6,2.93,c],[16.36,3.59,c],[16.49,3.65,iron],
    [16.81,3.68,r],[16.91,3.68,stone],[16.91,0,c]],n);
  // A shaded entrance with ivory arch, then two rows of deeply set slits.
  box(solid,q,0,0,3.67,2.13,3.32,.56,stone);
  box(solid,q,0,0,4.00,1.67,3.01,.22,c);
  box(solid,q,0,0,4.17,1.34,2.77,.16,col.petrol);
  box(solid,q,0,2.96,3.87,2.28,.27,.87,c,true);
  for(const y of [4.1,8,12.42]){
    const radius=3.63-.061*y;
    for(let i=0;i<4;i++){
      const a=i*PI/2;
      const f=(x,Y,z)=>q(cos(a)*x+sin(a)*z,Y,cos(a)*z-sin(a)*x);
      box(solid,f,0,y,radius-.12,.99,1.76,.25,y===8?c:stone);
      box(solid,f,0,y+.14,radius+.03,.61,1.29,.15,iron);
      box(solid,f,0,y+.06,radius+.04,1.12,.14,.4,c,true);
    }
  }
  const corner=(a,y,radius)=>q(radius*sin(a),y,radius*cos(a));
  for(let i=0;i<n;i++){
    const a=TAU*i/n,b=TAU*(i+1)/n;
    pole(solid,corner(a,16.91,3.48),corner(a,18.05,3.48),.056*scale,iron);
    for(const y of [17.36,18.03]) pole(solid,corner(a,y,3.48),corner(b,y,3.48),.065*scale,iron);
    if(!(i%2)){
      pole(solid,corner(a,17.92,1.94),corner(a,20.64,1.94),.108*scale,iron);
      pole(solid,corner(a,15.28,2.66),corner(a,16.39,3.64),.106*scale,stone);
    }
  }
  turned(solid,q,[[16.89,2.08],[17.71,2.08,r],[17.82,2.21,c],[18.06,2.21,iron],
    [18.06,0,iron]],12);
  turned(lens,q,[[18.03,1.61],[18.34,1.64,0xab7247],[19.17,1.76,0xffce84],
    [20.41,1.64,0xffdda3],[20.67,1.54,0xad6e40]],12);
  turned(solid,q,[[20.44,2.12],[20.65,2.25,iron],[20.83,2.36,bronze],
    [21.64,1.78,bronze],[22.34,.73,bronze],[22.48,.29,bronze],[23.44,.1,iron],
    [23.67,.24,col.ochre],[24.05,0,col.ochre]],16);
  echo(ctx,p(0,0,0),3.61*scale,40*scale,c,.68);
  echo(ctx,p(0,0,0),2.86*scale,31*scale,r,.49);
  return q(0,19.24,0);
}

export function harbourLight(ctx,{lighthouse:lamp,island}){
  const dx=lamp.x-island.x,dz=lamp.z-island.z;
  const p=frame(lamp.x,lamp.z,Math.atan2(dx,dz));
  const length=clamp(hypot(dx,dz)-island.radius-18,15,51);
  breakwater(ctx,p,length);
  return lighthouse(ctx,p,lamp.height);
}

// Curved hull cross sections, a teak deck and layered cabin are baked with
// the rigging. One pivot per vertex lets the whole fleet rock in one draw.
function yacht(ctx,x,z,heading,scale,index){
  const {fleet,foam,palette:col,rnd}=ctx;
  const basis=frame(x,z,heading);
  const p=(u,y,v,t,a)=>basis(u*scale,y*scale,v*scale,t,a);
  const hullPivot=ctx.motion.pivot(x,z);
  fleet.pivot=hullPivot;
  const white=0xfff9e9,blue=0x203950;
  const hull=index%4===2?blue:white;
  const stripe=[col.petrol,blue,col.coral,col.petrol,0xd78f32][index%5];
  const cloth=index%3 ? 0xfff8e6 : 0xe9f3f5;
  const trim=index%4===2?col.cream:stripe;
  const stations=[[-5.74,1.25,1.1],[-4.77,1.54,1.02],[-3.14,1.75,.97],
    [-1.23,1.81,.94],[.59,1.72,.98],[2.25,1.37,1.05],[4.19,.8,1.17],[5.34,.34,1.29],[6,.04,1.39]];
  for(const s of [-1,1]){
    let prev;
    for(const [v,w,h] of stations){
      const cross=[p(.52*s*w,-.52,v,.3),p(.83*s*w,.15,v,.68),p(.89*s*w,.32,v,.89),
        p(s*w,h-.18,v),p(s*w,h-.05,v),p(s*w,h,v),p(0,h,v)];
      if(prev){
        const shades=[blue,trim,hull,trim,white,0xd2a477];
        for(let i=0;i<6;i++) fleet.face(shades[i],prev[i],cross[i],cross[i+1],prev[i+1]);
      }
      prev=cross;
    }
  }
  fleet.face(hull,p(-.72,-.3,-5.74),p(.72,-.3,-5.74),p(1.25,1.1,-5.74),p(-1.25,1.1,-5.74));
  box(fleet,p,0,.92,-.77,2.52,.41,4.87,white);
  box(fleet,p,0,1.31,-.87,2.27,.39,3.98,blue);
  box(fleet,p,0,1.69,-.87,2.43,.17,4.28,white,true);
  box(fleet,p,0,1.04,-4.59,1.8,.12,1.51,timber);
  for(const side of [-1,1]){
    for(const s of [-2.64,-1.02,.83]){
      box(fleet,p,side*1.14,1.34,s,.12,.43,.115,white);
    }
    const a=p(side*1.51,1.12,-4.45);
    pole(fleet,a,p(0,12.79,.25),.025*scale,iron,3);
    pole(fleet,p(side*1.71,1,.29),p(0,8.35,.25),.024*scale,iron,3);
    // Stern guard and low safety rail.
    for(const z of [-5.43,-3.22]){
      const u=(z<-4?1.32:1.67)*side;
      pole(fleet,p(u,1.01,z),p(u,1.67,z),.032*scale,slate,3);
    }
    pole(fleet,p(1.32*side,1.67,-5.43),p(1.67*side,1.67,-3.22),.031*scale,slate,3);
    // The soft waterline extends just beyond the animated hull.
    for(const [start,end] of [[-5.22,.04],[.04,5.93]]){
      const w1=start<0?1.67:2.37,w2=end<1?2.37:.46;
      foam.face(0x062b37,p(0,.071/scale,start,1,.70),p(0,.071/scale,end,1,.70),
        p(side*w2,.071/scale,end,1,.04),p(side*w1,.071/scale,start,1,.04));
      foam.face(0xd0ece4,p(side*(w1-.27),.075/scale,start,1,.37),
        p(side*(w2-.27),.075/scale,end,1,.37),p(side*(w2+.53),.075/scale,end,1,0),
        p(side*(w1+.53),.075/scale,start,1,0));
    }
  }
  pole(fleet,p(1.32,1.67,-5.43),p(-1.32,1.67,-5.43),.031*scale,slate,3);
  pole(fleet,p(.83,8.35,.25),p(-.83,8.35,.25),.038*scale,slate);
  pole(fleet,p(0,1.09,.25),p(0,14.61,.25),.089*scale,iron,6);
  pole(fleet,p(0,2.61,.25),p(.58,2.61,-5.24),.076*scale,timber);
  pole(fleet,p(0,13.54,.25),p(0,1.44,5.89),.034*scale,slate,3);
  // A negative pivot X distinguishes the thin fabric from the opaque hull.
  fleet.pivot=ctx.motion.pivot(x,z,true);
  const billow=.67+rnd()*.41;
  for(const main of [true,false]){
    const sample=(u,v)=>{
      const span=(main?-5.31:5.52)*(1-v);
      const bend=(main?1:-1)*billow*sin(PI*u)*Math.pow(1-v,.77);
      const lateral=bend+u*(1-v)*(main ? .60 : -.33);
      const y=main?2.71+11.41*v:1.55+11.63*v+u*(1-v)*.12;
      const t=(main ? .12 : .39)+u*span;
      return p(lateral,y,t,.8+.18*sin(u*PI)+.12*v);
    };
    const bands=main?[0,.041,.088,.235,.43,.61,.725,.785,.92,1]:[0,.085,.29,.51,.73,.91,1];
    const slices=main?5:4;
    for(let i=1;i<bands.length;i++){
      const lo=bands[i-1],hi=bands[i];
      for(let j=0;j<slices;j++){
        const a=j/slices,b=(j+1)/slices;
        const c=main && (i===1 || (i===7 && index%3!==1)) ? stripe :
          !main && i===1 ? stripe : i%2 ? cloth : tint(cloth,.91);
        const A=sample(a,lo),B=sample(b,lo),C=sample(b,hi);
        if(hi===1) fleet.face(c,A,B,C);
        else fleet.face(c,A,B,C,sample(a,hi));
      }
    }
  }
  fleet.pivot=hullPivot;
  fleet.face(col.coral,p(0,14.02,.25),p(.15,14.39,-1.55),p(0,14.59,.25));
  echo(ctx,[x,0,z],2.39*scale,16*scale,cloth,.54);
  echo(ctx,[x,0,z],2.86*scale,4.65*scale,trim,.49);
}

// The first anchors stay visible on approach. Extra moorings are skipped
// when a user relocates the island or the light across an anchorage.
export function flotilla(ctx,{island,lighthouse,sailboats}){
  const anchors=[
    [49,92,1.85,1.13],[45,241,1.23,1.06],[114,152,1.84,.77],[65,337,2.67,.9],
    [83,118,.95,.8],[50,-54,.26,1.12],[157,131,1.13,.97],[79,378,.54,1.09],
    [96,-92,2.25,.78],[215,104,.82,.83],[41,-138,.17,.97],[139,432,.81,.89],
    [242,155,1.22,1],[147,-33,.51,1.04],[283,82,1.23,.83],[46,27,.02,.85],
    [155,50,.92,1.26],[98,22,.58,.68],[221,-76,.4,1.07],[274,-161,2.28,.97],
    [51,420,1.42,.85],[300,-64,.96,.89],[331,141,1.8,.93],[359,-130,1.34,.88],[286,-5,1.03,.96]
  ];
  let count=0;
  for(const [x,z,a,s] of anchors){
    if(count===sailboats) break;
    if(hypot(x-island.x,z-island.z)<island.radius+14 ||
       hypot(x-lighthouse.x,z-lighthouse.z)<34 ||
       ctx.piers.some(p=>hypot(x-p[0],z-p[2])<19)) continue;
    yacht(ctx,x,z,a+(ctx.rnd()-.5)*.24,s,count++);
  }
  return count;
}
