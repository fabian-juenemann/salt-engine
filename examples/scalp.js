import {Vector3,BufferAttribute} from 'three';
import {CubicLocks,lockField,strandRandom} from '../engine/locks.js';
import {weightedSurface} from '../engine/skin-pins.js';

import {clamp,smooth as curve,lerp as mix} from '../engine/math.js';
const smooth=x=>curve(0,1,x);
const sq=x=>x*x;

// All cutting lines and guide handles are in millimetres on the sculpted head.
// These half-planes enclose both ear UV islands including the tragus.
// For a line segment, both ends must clear the same supporting plane.
function pinna(y,z,Y=y,Z=z){
  return Math.max(Math.min(y,Y)-1639,1573.6-Math.max(y,Y),-56.6-Math.max(z,Z),Math.min(z,Z)+7.2,
    .72*(Math.min(y-z,Y-Z)-1682),
    Math.min(.9*(-z-53.6)+.36*(y-1626),.9*(-Z-53.6)+.36*(Y-1626)),
    Math.min(.55*(y-1632)+.835*(z+17.6),.55*(Y-1632)+.835*(Z+17.6)),
    Math.min(.95*(z+15.4)+.30*(y-1623),.95*(Z+15.4)+.30*(Y-1623)),
    .72*(1541-Math.max(y+z,Y+Z)))
}
function taper(x,y,z,clearance=pinna(y,z)){
  // Ease the density into the skin near both sideburns and the upper ear.
  const temporal=smooth((z+31)/19)*smooth((Math.abs(x)-52)/14);
  const clipped=1-smooth((clearance-1.5)/13);
  return Math.max(clipped*.7,temporal*(1-smooth((y-1609)/31)))
}
// The ear term affects density and length only up to 14.5 mm.
function edgeClearance(y,z){
  return y>=1654||z<=-72||z>=8?15:pinna(y,z)
}
function border(x,y,z,clearance=pinna(y,z),saturate=false){
  const u=Math.abs(x);
  const temple=Math.min(.57*(y-1671)-.84*(z-21),
    .7*(y-1654)-.71*(z-14),.36*(y-1648)-.93*(z-10));
  const burn=Math.min(y-1614-.043*sq(z+4),.98*(6-z)+.14*(y-1627));
  const nape=Math.min(y-1548-.0045*u*u,.88*(-68-z)+.44*(y-1596));
  let line=Math.max(temple,burn,nape);
  // The maximum upward perturbation of the forehead plane is 3.96 mm.
  if(line<y-1690){
    const lift=2.5*Math.exp(-sq((u-42)/12))-2.36*Math.exp(-sq((x+4)/17));
    line=Math.max(line,y-1694-lift-1.6*Math.sin(x*.122+.2))
  }
  // The maximum perturbation is 2.68 mm. At this distance all root
  // probabilities and width envelopes are already saturated.
  if(saturate&&line>13&&clearance>12)return 10;
  const irregular=1.24*Math.sin(.28*x+.16*y+.12*z)+1.08*Math.cos(.58*z-.45*x+.25*y)+.36*Math.sin(.82*x-.64*z);
  return Math.min(line+irregular,clearance-1.4)
}

// Area-weighted sampling with a short local walk in a cumulative table.
// Bias towards the visible hairline, temples and sideburns where tufts are finer.
function surface(g,cropped){
  const p=g.attributes.position.array;
  const edge=new Float32Array(p.length/3),mask=new Uint8Array(edge.length);
  for(let i=0;i<edge.length;i++){
    const x=p[3*i]*1000,y=p[3*i+1]*1000,z=p[3*i+2]*1000;
    const d=edge[i]=border(x,y,z);
    if(d<=-1.1)continue;
    const part=smooth((z+17)/43)*smooth((y-1687)/14)*smooth(1-Math.abs(parting(x,y,z))/6);
    const coverage=cropped ? .63+.37*fade(y,z):1-.32*part;
    mask[i]=Math.round(255*coverage*(1-.62*taper(x,y,z))*smooth((d+1.1)/12)*smooth((pinna(y,z)-1)/5))
  }
  g.setAttribute('hairMask',new BufferAttribute(mask,1,true));
  return weightedSurface(g,(j,k,l,x,y,z)=>{
    if(Math.max(edge[j],edge[k],edge[l])<-3)return 0;
    const detail=smooth((z+.088)/.105);
    const thin=1-smooth((edge[j]+edge[k]+edge[l])/56);
    const short=1-smooth((y-1.615)/.071);
    return (cropped?1.50-.5*fade(y*1000,z*1000):1)*(.42+.59*detail+thin*(.5+.81*detail)+short*(.23+1.5*detail))
  })
}

// Cubic control offsets from the part across the swept fringe. A separated
// left bank turns down towards the ear, the longer bank rolls to the right.
const banks=[
  [-70,-11,5,4, -15,0,-12, -16,-20,-26],
  [-56,-15,14,9, -23,10,-10, -27,-16,-31],
  [-42,-16,28,14, -33,17,-8, -39,-11,-29],
  [-39,2,45,17, 40,79,23, 80,28,8],
  [-21,9,38,18, 47,68,21, 75,14,-10],
  [0,16,30,18, 47,50,13, 65,-3,-23],
  [22,23,21,16, 47,32,1, 56,-8,-36],
  [41,23,14,12, 38,17,-8, 38,-18,-39],
  [56,17,10,9, 28,1,-17, 29,-19,-42],
  [75,9,4,3, 12,-3,-12, 14,-21,-31]
];
function fringe(x,a,b,c){
  x=Math.max(-70,Math.min(75,x));
  let i=1;while(banks[i][0]<x)i++;
  const l=banks[i-1],r=banks[i];
  const t=(x-l[0])/(r[0]-l[0]);
  a.set(mix(l[1],r[1],t),mix(l[2],r[2],t),mix(l[3],r[3],t));
  b.set(mix(l[4],r[4],t),mix(l[5],r[5],t),mix(l[6],r[6],t));
  c.set(mix(l[7],r[7],t),mix(l[8],r[8],t),mix(l[9],r[9],t))
}

// A few loose locks turn down across the forehead instead of following the
// brushed-back crown. Influence falls off over an ellipse in the front view.
// Each row holds centre XY, radii, and three local control offsets.
const falls=[
  [-56,1691,7,12, -9,7,13, -17,-10,15, -12,-30,4],
  [-45,1699,6,9, -11,12,17, -23,0,23, -18,-21,14],
  [-31,1698,6,13, 1,23,20, 50,12,28, 43,-21,5],
  [-17,1696,8,11, 6,26,18, 54,16,31, 48,-36,8],
  [-4,1698,10,14, 17,26,17, 58,11,27, 44,-37,4],
  [17,1703,10,13, 29,24,17, 64,18,8, 41,-31,-7],
  [36,1699,8,12, 21,16,10, 48,3,-7, 37,-36,-18]
];
function loose(P,A,B,C,temp,tuft){
  if(P.z<29||P.y<1681||P.y>1718)return 0;
  let amount=0;
  for(const row of falls){
    const u=(P.x+2*tuft.x-row[0])/row[2],v=(P.y+2*tuft.z-row[1])/row[3];
    const weight=smooth(1.57-u*u-v*v)*smooth((tuft.turn+.026)/.56);
    if(!weight)continue;
    A.lerp(temp.fromArray(row,4),weight);
    B.lerp(temp.fromArray(row,7),weight);
    C.lerp(temp.fromArray(row,10),weight);
    amount=Math.max(amount,weight)
  }
  return amount
}
function parting(x,y,z){
  return x+38-.135*(y-1696)+2.7*Math.sin((z-41)*.098)+.91*Math.cos(y*.44)
}

function clipped(P,A,B,C,width,wave,segments){
  const reach=width*.51+wave+1.79;
  if(P.y+Math.min(0,A.y,B.y,C.y)>1639+reach||
    P.z+Math.max(0,A.z,B.z,C.z)<-56.6-reach||
    P.z+Math.min(0,A.z,B.z,C.z)>-7.2+reach)return false;
  let Y=P.y,Z=P.z;
  for(let i=1;i<=segments;i++){
    const t=i/segments,u=1-t,a=3*t*u*u,b=3*t*t*u,c=t*t*t;
    const y=P.y+a*A.y+b*B.y+c*C.y,z=P.z+a*A.z+b*B.z+c*C.z;
    if(pinna(y,z,Y,Z)<reach)return true;
    Y=y;Z=z
  }
  return false
}

// The shorter cut turns the forehead curls forwards. Temple and nape lengths
// blend into a close clip without moving the underlying hairline.
function fade(y,z){
  return smooth((y-1612+56*smooth((-z-36)/55))/59)
}
function crop(P,N,A,B,C,D,S,lock,tuft,turn,length){
  const flank=smooth((Math.abs(P.x)-34)/34);
  const forward=smooth((P.z+92)/85)*(turn*(1-.42*flank)+.25*flank);
  D.set(.18+.41*lock.x+.29*flank*Math.sign(P.x)+.27*forward-.11*Math.sin(.071*P.x),
    -1+.58*turn*(1-.74*flank)+.18*tuft.z,-.23+1.22*forward+.29*lock.z);
  D.addScaledVector(N,-D.dot(N)).normalize();
  S.crossVectors(N,D).normalize();
  const lift=(.18+.59*turn*(1-.45*flank)+.17*lock.y)*length;
  const bend=length*length*.0047;
  A.copy(D).multiplyScalar(.20*length).addScaledVector(N,.91*lift)
    .addScaledVector(S,.44*lock.z*length*turn);
  B.copy(D).multiplyScalar(.64*length).addScaledVector(N,lift-.28*bend)
    .addScaledVector(S,-.59*lock.x*length*turn);
  C.copy(D).multiplyScalar((.69+.18*tuft.z)*length).addScaledVector(N,.36*lift-bend)
    .addScaledVector(S,.38*lock.x*length*turn);
  C.y-=1.5*turn
}

export function scalp(g,light,{count=6200,msaa=true,cut='swept'}={}){
  const cropped=cut==='crop';
  if(!cropped&&cut!=='swept')throw RangeError('Unknown haircut');
  const r=strandRandom(23719),sample=surface(g,cropped),guide=lockField(cropped?8.21:9.7,35128),children=lockField(29,65983);
  // Keep the ear clearance test independent of the display grid.
  // Its envelope includes half the width, the wave and a reserve.
  const clearanceSteps=msaa?(cropped?16:14):(cropped?11:9);
  const cap=new CubicLocks(light,{count,segments:msaa?20:14,msaa,millimetres:true,
    origin:[0,1.65,-.032],minimum:[-.128,1.536,-.16],pivot:[0,1.548,-.046],
    guard:[1.639,-.0072],sweep:light.uniforms.rail,
    dark:[.0021,.00072,.00051],lightest:[.044,.013,.0057]});
  const V=Vector3,P=new V(),N=new V(),A=new V(),B=new V(),C=new V();
  const a=new V(),b=new V(),c=new V(),D=new V(),S=new V(),F=new V();
  const thickness=Math.min(1.6,Math.sqrt(14900/count));
  function sweep(lock,tuft,top,front,feather,length){
    const {x,y,z}=P;
    const side=1-smooth((y-1612)/61);
    const line=parting(x,y,z)+3*lock.x+1.9*tuft.z;
    const part=smooth((line+5)/10);
    const lift=(.18+.1*top+.19*lock.y+.042*r())*length;
    // Lay the sides down behind the temple and wrap the crown backwards.
    D.set((part*1.25-.52)*top+.15*lock.x,
      -1+.79*top+.11*lock.z,-.21-.61*(1-side)+.21*lock.y);
    if(feather>.03){
      D.z+=feather*(tuft.y*1.04+.75*(r()-.5));
      D.y+=feather*(tuft.x*.87+.34*(r()-.5))
    }
    D.addScaledVector(N,-D.dot(N)).normalize();
    S.crossVectors(N,D).normalize();
    const bend=-length*length*(.0047-.001*side);
    A.copy(D).multiplyScalar(.32*length).addScaledVector(N,lift);
    B.copy(D).multiplyScalar(.73*length).addScaledVector(N,lift+.46*bend)
      .addScaledVector(S,(.29*lock.z+.072*(r()-.5))*length);
    C.copy(D).multiplyScalar(length).addScaledVector(N,.36*lift+bend)
      .addScaledVector(S,(.22*lock.z+.062*(r()-.5))*length);
    if(front>0){
      const bank=line+(r()-.5)*5.1<0?Math.min(x,-42):Math.max(x,-39);
      fringe(bank,a,b,c);
      const raised=smooth((y-1690)/42);
      a.y*=1-.38*raised;b.y*=1-.41*raised;
      c.y-=14*raised;
      b.z-=9*raised;c.z-=15*raised;
      a.x+=7*lock.x;b.x+=13*lock.x;c.x+=11*lock.x;
      a.y+=11*lock.y;b.y+=25*lock.y;c.y+=31*lock.y;
      a.z+=8*lock.z;b.z+=20*lock.z;c.z+=26*lock.z;
      A.lerp(a,front);B.lerp(b,front);C.lerp(c,front)
    }
  }
  let placed=0;
  for(let tries=0;placed<count&&tries<count*9;tries++){
    sample(P,N,r);P.multiplyScalar(1000);
    const {x,y,z}=P,clearance=edgeClearance(y,z),margin=border(x,y,z,clearance,true);
    if(margin< -2.7||y<1545||y<1643&&clearance<1.9)continue;
    const edge=smooth((margin+2.7)/12.6);
    if(r()>.12+.88*smooth((margin+2.8)/6.7))continue;
    const radius=Math.sqrt(sq(x)+sq(z+35)),polar=Math.atan2(radius,y-1654)/Math.max(.001,radius);
    const u=x*polar,v=(z+35)*polar;
    const lock=guide(P,u,v),tuft=children(P,u,v),top=smooth((y-1659)/72);
    const front=smooth((z+Math.abs(x)*.27-13)/38)*smooth((y-1668)/21);
    const baby=r()<.88*(1-edge)*(.47+.53*(1-edge))+.049;
    const fly=!baby&&r()<.072;
    const variation=fly?1.14+.41*r():1;
    const feather=Math.max(taper(x,y,z,clearance),.87*taper(x,y-15,z-8,edgeClearance(y-15,z-8)));
    if(feather>.6&&r()<.19*feather)continue;
    const trim=1-feather*(.36-.47*tuft.x-.36*(r()-.5));
    const coverage=cropped?fade(y,z):1;
    const roll=cropped?smooth((y-1648)/59)*smooth((86-Math.abs(x))/25):0;
    const nominal=cropped?5.7+13*coverage+18.6*roll+6.6*front:9+18*smooth((y-1616)/53)+36*top;
    const length=nominal*(1+.44*lock.x+.22*(r()-.5))*trim;
    if(cropped)crop(P,N,A,B,C,D,S,lock,tuft,roll,length);
    else sweep(lock,tuft,top,front,feather,length);
    const looseWeight=baby||cropped?0:loose(P,A,B,C,a,tuft);
    if(looseWeight>.01){
      const shape=looseWeight*(.51+tuft.turn);
      B.y+=shape*4.6*tuft.y;
      C.y+=shape*8*tuft.z;
      C.x+=shape*10*tuft.x;
      C.z+=shape*6*tuft.y
    }
    const size=baby ? (.12+.25*r())*(cropped?1:1-.38*front*(1-edge)):.88+.20*r()+.11*tuft.turn;
    const pull=baby ? .16:fly ? .08:(cropped ? .81:.75)+.24*r();
    F.set(lock.ax-x,lock.ay-y,lock.az-z).clampLength(0,8).multiplyScalar(.69);
    F.addScaledVector(a.set(tuft.ax-x,tuft.ay-y,tuft.az-z),.41);
    F.addScaledVector(N,-F.dot(N));
    const spread=(r()-.5+tuft.x*.69)*variation*(cropped?1+1.25*top+1.28*front:1+3.4*top+3*front);
    const loft=(r()-.4+tuft.y*.95)*(1.2+top*3+front*2.7)+(fly?5*top+6*front:0);
    if(baby){
      // These short hairs bend along the margin, with independent directions.
      S.crossVectors(N,A).normalize();
      const sway=tuft.z*.44+(r()-.5)*1.45;
      A.addScaledVector(S,A.length()*sway);
      B.addScaledVector(S,B.length()*sway*.68);
      C.addScaledVector(S,C.length()*(sway*.32+.31*lock.x));
      // Near the forehead, fine regrowth springs up before curling.
      if(!cropped&&front>0){
        const spring=front*(1-edge)*(.72+.24*tuft.turn);
        A.y+=spring*Math.max(0,1.04*Math.abs(A.x)-A.y);
        B.y+=spring*Math.max(0,.37*Math.abs(B.x)-B.y)
      }
    }
    A.addScaledVector(S,spread*.43).addScaledVector(N,loft*.61).multiplyScalar(size);
    B.addScaledVector(F,pull*.54).addScaledVector(S,spread).addScaledVector(N,loft).multiplyScalar(size);
    C.addScaledVector(F,pull).addScaledVector(S,-spread*.31).addScaledVector(N,loft*.61).multiplyScalar(size);
    // A coherent forelock peels away from the rising bank, then turns
    // inward in front of the forehead. Its handles are in absolute space
    // so the tips converge even along the curved crown.
    const fall=!cropped&&!baby&&z>32&&y>1693&&
      sq((x+25)/14.6)+sq((y-1702)/12.1)<1&&tuft.phase>.097;
    if(fall){
      const cross=(x+25)/14,layer=(y-1702)/12;
      const strip=tuft.turn-.5,airy=fly?2.16:1;
      const bank=tuft.ax< -30?-1:tuft.ax< -22?0:1;
      A.set(x+4*cross-3,1721+11*layer+5*strip,76+layer*6+5*tuft.z).sub(P);
      B.set(40+cross*9+strip*12,1695+layer*9+4*bank,97+layer*5+5*strip).sub(P);
      C.set(13+cross*3+7*bank+6*strip*airy,1663+7*cross+9*bank+7*tuft.z*airy,81+layer*4+8*strip*airy).sub(P);
      C.addScaledVector(S,spread*.38)
    }
    const fine=baby||fly||r()<.23+.32*looseWeight+.53*feather;
    const bundle=fine ? .096+.13*r() : (fall?.28:.37)+.39*r();
    const fill=cropped?1+.42*coverage*(1-.73*front):1;
    const width=thickness*fill*(.81+.19*coverage)*(1-.53*feather)*(1-.28*looseWeight)*bundle*(.53+.47*edge);
    const wave=(fall?2.16:cropped ? .22+3.54*roll:.29+.48*feather+2.21*top+2.88*front)*(.34+.68*r()+.39*lock.turn)*size*variation;
    const turn=cropped?4.1+2.6*lock.turn+1.32*r()+1.92*roll:4.7+4.4*lock.turn+1.32*r()+1.25*feather;
    const phase=(lock.phase+(.19*(r()-.5)+.29*tuft.x)*(cropped ? .41:.81)+1)%1;
    const gentle=cap.gentle(A,B,C,wave,turn);
    // Test the inset centreline while the volume follows the outer skin.
    D.copy(P).addScaledVector(N,-.09-.15*coverage);
    if(clipped(D,A,B,C,width,wave,clearanceSteps)){
      const trim=.49+.24*tuft.turn;
      A.multiplyScalar(trim);B.multiplyScalar(trim);C.multiplyScalar(trim);
      if(clipped(D,A,B,C,width,wave,clearanceSteps))continue
    }
    const tone=clamp(.005+.11*feather+.48*lock.tone+.23*tuft.tone+.29*r()+(fly ? .12:0));
    cap.append(P,A,B,C,N,{width,wave,turn,tone,phase,fine,gentle,variation:r(),
      edge:edge*(.66+.34*coverage)*(1-.47*feather),inset:.09+.15*coverage,
      steps:6+Math.round(9*top+11*front)});
    placed++
  }
  cap.material.name=cropped?'Salt tapered curls':'Salt swept locks';
  const p=g.attributes.position.array;
  return cap.commit().contact(g,i=>{
    const x=p[3*i]*1000,y=p[3*i+1]*1000,z=p[3*i+2]*1000;
    return y>=1608&&(y>=1657||Math.abs(x)>=53)&&pinna(y,z)>=2
  })
}
