import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {ceramicTiles} from '../engine/ceramics.js';
import {staticBatch} from '../engine/batches.js';
import {random,TAU} from '../engine/math.js';
import {panels,boundary,bay,arch,roseY,radius,endWall,stair} from './bath-layout.js';
import {enamel,sideGlass} from './bath-glass.js';

// Decorative tile courses share material coordinates, even over separate charts.
const border=`
float bathStripe(float x,float w){
  float dx=max(fwidth(x)*.5,.0001);
  // Width-integrated stripe. A distant line keeps only its actual coverage.
  return clamp((min(x+dx,w)-max(x-dx,-w))/(2.*dx),0.,1.);
}
`;
const basin=border+`
vec3 glazeBottom(vec3 P,vec3 N){
  float lane=abs(abs(P.x)-1.5);
  float marker=max(bathStripe(lane,.093),bathStripe(abs(P.z)-6.65,.098)*bathStripe(lane,.47));
  float floorMask=max(marker,bathStripe(abs(P.x)-3.945,.042));
  float turning=max(bathStripe(lane,.093),bathStripe(lane,.48)*bathStripe(P.y+1.,.092));
  float endMask=turning*step(.9,abs(N.z));
  float mark=mix(endMask,floorMask,step(.92,N.y));
  float trim=bathStripe(P.y+.098,.106)*step(N.y,.9);
  return mix(vec3(1.),vec3(.022,.12,.224),max(mark,trim));
}
`;
const terrazzo=`
float dx=abs(P.x)-4.25,dz=abs(P.z)-7.5,d=max(dx,dz);
float axis=dx>dz?P.z:P.x;
float detail=bathStripe(d-.585,.064)+bathStripe(d-.91,.031)+bathStripe(d-.99,.014);
float diamond=abs(fract(axis*3.1)-.5)*.24+abs(d-.766);
float blur=max(.002,.5*fwidth(diamond));
float gold=1.-smoothstep(.064-blur,.064+blur,diamond);
vec3 design=mix(base,vec3(.012,.065,.063),clamp(detail+gold,0.,1.));
design=mix(design,vec3(.62,.27,.078),1.-smoothstep(.032-max(.007,blur),.032+max(.007,blur),diamond));
base=mix(base,design,tileFace);
float damp=smoothstep(.72,.93,noiseAt(P.xz*.052)+.25*noiseAt(P.xz*.122));
rough=mix(rough,.109,tileFace*damp);
vec2 shadowGap=abs(vec2(abs(P.x)-6.285,mod(P.z+1.46875,2.9375)-1.46875))-vec2(.407,.431);
float pied=length(max(shadowGap,vec2(0.)));
ao*=1.-.84*exp2(-pied*19.);
ao*=.59+.41*smoothstep(.33,.51,d);
`;
const dado=`
float lower=1.-smoothstep(1.48,1.51,P.y);
float trim=max(bathStripe(P.y-1.42,.066),bathStripe(P.y-1.69,.035));
base*=mix(vec3(1.),vec3(.064,.27,.244),tileFace*lower);
base=mix(base,vec3(.55,.28,.066),trim*tileFace);
base=mix(base,vec3(.024,.068,.071),tileFace*(1.-smoothstep(.39,.405,P.y)));
`;
const midnight=`
  float wallD=min(7.35-abs(P.x),11.75-abs(P.z));
  vec3 toBulb=vec3(4.69*sign(P.x)-P.x,4.29-P.y,1.46875-P.z);
  toBulb.z+=clamp(floor(.5-toBulb.z/5.875),-2.,1.)*5.875;
  float d2=dot(toBulb,toBulb),invB=inversesqrt(max(d2,.015));
  vec3 bL=toBulb*invB,bh=normalize(bL+V);
  float nearBulb=sq(clamp(1.-d2*.029,0.,1.));
  float lit=nearBulb/(.16+d2);
  vec3 warm=vec3(1.,.559,.267)*mix(4.93,2.95,saltDay);
  vec3 portLight=vec3(.026,.044,.054)*(.51+.52*max(N.y,0.))*(.34+.66*saltDay);
  color+=base*portLight*(1.-metal*.9)*ao;
  if(lit>0.)color+=directBRDF(base,f0,metal,min(1.,rough+.126*invB),nv,max(dot(N,bL),0.),
    sat(dot(N,bh)),sat(dot(bL,bh)))*warm*lit*ao;
  color+=base*max(0.,1.-abs(P.y-4.88)*.33)*exp2(-2.2*max(wallD,0.))*vec3(.039,.08,.096)*(.14+.86*saltDay);
`;

function bentRail(lean){
  const count=lean?12:20,turns=lean?18:32,g=new T.BufferGeometry();
  const p=[],n=[],ix=[],uv=[];
  function section(x,y,a){
    const row=p.length/3,dx=Math.cos(a),dy=Math.sin(a);
    for(let i=0;i<count;i++){
      const c=Math.cos(TAU*i/count),s=Math.sin(TAU*i/count);
      const j=row+i,k=row+(i+1)%count;
      p.push(x+.027*dx*c,y+.027*dy*c,.027*s);
      n.push(c*dx,c*dy,s);uv.push(i/count,row/(count*(turns+12)));
      if(row)ix.push(j-count,j,k-count,k-count,j,k)
    }
  }
  section(4.564,.28,0);
  for(let i=0;i<=turns;i++){
    const a=i/turns*Math.PI;section(4.264+.3*Math.cos(a),.731+.3*Math.sin(a),a)
  }
  for(let i=0;i<=8;i++){
    const a=Math.PI*(1+i/16);section(4.07+.106*Math.cos(a),-1.602+.106*Math.sin(a),a)
  }
  section(4.253,-1.708,1.5*Math.PI);
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(n,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(ix);
  return g
}
const gold=0xc58a44,verdigris=0x1e5251,bronze=0x655137,ink=0x143444,bone=0xf0dfbb,wood=0x965130,cream=0xe0c9a3;
export function bathHall({light,windowMap,water,focus,lm,probe,lean,stone,cedar}){
  const root=new T.Group(),dry=new T.Group(),wet=new T.Group(),cross=new T.Group(),glass=new T.Group();
  root.add(dry,wet,cross,glass);
  const own=[],borrow=o=>{own.push(o);return o};
  const exposed=o=>light.surface({wet:false,soft:lean?false:'pcf',...o});
  const base=(o={})=>exposed({shade:midnight,...o});
  const glazed=(o={})=>base({roughness:.245,reflector:probe,...o});
  const plate=base({roughness:.48,grain:.044}),brass=glazed({metalness:.83,roughness:.229});
  const oxidised=glazed({metalness:.37,roughness:.355}),porcelain=glazed({roughness:.138});
  const boards=base({map:cedar.map,normalMap:cedar.normalMap,normalScale:.235,roughness:.47,tile:[1.15,.22]});
  const plaster=base({map:stone.map,normalMap:stone.normalMap,normalScale:.21,roughness:.73,tile:[6,5],
    paint:'base=mix(base,baseColor*vTint,.44);'});
  const lit=exposed({shadow:false,probes:false,filter:false,lamp:false,
    shade:'color=base*(1.48+1.15*(1.-saltDay))*(.38+.96*nv)*(1.-.34*sq(N.y));'});
  const submerged=(opt)=>exposed(water.surface(focus.surface(opt)));
  const ladder=submerged({metalness:.82,roughness:.177,reflector:probe,shade:midnight});
  const ledges=submerged(ceramicTiles({roughness:.29,shade:midnight},{size:[.1515,.1],grout:0x497e7f}));
  const masonry={};
  for(const p of panels){
    const key=p.finish+p.color;
    let mat=masonry[key];
    if(!mat){
      const pool=p.finish==='basin',deck=p.finish==='deck';
      const opts=ceramicTiles({name:'Bath '+p.finish,color:p.color,roughness:pool?.255:deck?.305:.29,
        reflector:pool?null:probe,reflection:pool?.24:deck?1.26:.87,
        fragmentHeader:pool?basin:border,shade:midnight,paint:pool?'base*=mix(vec3(1.),glazeBottom(P,geometricNormal),tileFace);':deck?terrazzo:dado},
        pool?{size:[.1,.1],origin:[-.05,-.05],grout:0x557270,bevel:.0021,bow:.024,joint:.003}:
         deck?{size:[.197,.197],grout:0x665d49,bevel:.0048,variation:.115,joint:.0042}:
          {size:[.15,.148],origin:[0,.25],grout:0x596152,variation:.134});
      const area=lm.surface(opts);
      mat=masonry[key]=pool?submerged(area):exposed(area)
    }
    const o=boundary(p,mat);lm.assign(o,p.id);
    (p.id==='bottom'?wet:p.finish==='basin'?cross:dry).add(o)
  }
  const elbow=bentRail(lean),sq=new T.BoxGeometry(),tube=new T.CylinderGeometry(.5,.5,1,lean?10:16,1),
    oval=new T.SphereGeometry(.5,lean?10:18,lean?7:11),
    pane=new T.PlaneGeometry(),ring=new T.TorusGeometry(1,.048,7,lean?34:52),
    thin=new T.TorusGeometry(1,.013,6,lean?60:96);
  const air=staticBatch(dry),under=staticBatch(cross),entire=staticBatch(wet);
  const place=(g,m,x,y,z,w,h,d,c,rx,ry,rz)=>air.stamp(g,m,x,y,z,w,h,d,c,rx,ry,rz);
  const box=(...args)=>place(sq,...args),rod=(...args)=>place(tube,...args),bulb=(...args)=>place(oval,...args);
  const shapes=new Map();
  function eased(m,x,y,z,w,h,d,c,bevel=.014){
    const key=w+"/"+h+"/"+d+"/"+bevel;
    let g=shapes.get(key);
    if(!g)shapes.set(key,g=new RoundedBoxGeometry(w,h,d,1,bevel));
    place(g,m,x,y,z,1,1,1,c)
  }
  const arc=(g,m,d,x,y,z,c,rx,ry)=>place(g,m,x,y,z,d,d,d,c,rx,ry);
  const bar=(a,b,d,c,m=brass)=>air.beam(tube,m,a,b,d,c);
  const piece=(parent,g,m,x,y,z,ry=0)=>{
    const o=new T.Mesh(g,m);o.position.set(x,y,z);o.rotation.y=ry;parent.add(o);return o
  };
  const emissive=(map,scale=.65)=>exposed({map,shadow:false,filter:false,probes:false,lamp:false,wet:false,
    uniforms:{paneGain:{value:scale}},
    fragmentHeader:'uniform float paneGain;',
    shade:'color=base*paneGain*(.032+saltDay*.968);'});
  const texture=(map)=>base({map:borrow(map),roughness:.34,shadow:false,reflection:.68,filter:false});
  const disc=piece(glass,new T.CircleGeometry(radius+.03,96),emissive(windowMap,2.35),0,roseY,-11.785);
  disc.name='Sonnenaufgang';
  const side=emissive(borrow(sideGlass()),.875);
  // Two arched gables and the high clerestory.
  for(const s of [-1,1]){
    const z=s*11.75;
    const g=endWall(s<0),uv=g.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)/14+.5,uv.getY(i)/10);
    piece(dry,g,plaster,0,0,z,s<0?0:Math.PI);
    for(const [y,h,c,d] of [[.42,.34,ink,.18],[1.26,1.33,verdigris,.102],[1.96,.156,gold,.19],[2.12,.112,cream,.151]]){
      box(plate,0,y,s*(11.75-d*.5),14.7,h,d,c)
    }
    for(let i=-21;i<=21;i++){
      const x=i*.34;
      box(oxidised,x,1.19,s*11.626,.017,1.36,.039,bronze)
    }
    const x=s*7.35;
    for(const [y,h,d,c,m] of [[.33,.16,.18,ink,plate],[1.55,.09,.13,bronze,brass],
      [3.58,.116,1.35,ink,plate],[3.72,.19,1.51,cream,plate],[3.85,.055,1.54,gold,brass],
      [3.945,.12,1.47,verdigris,oxidised],[5.49,.182,.49,cream,plate],[5.63,.085,.455,bronze,brass]]){
      box(m,x-s*d*.5,y,0,d,h,23.5,c)
    }
    for(let i=0;i<8;i++){
      const z=bay*(i-3.5);
      const xo=s*7.284;
      place(pane,side,xo,4.71,z,2.77,1.395,1,0xffffff,0,-s*Math.PI/2);
      for(let j=-3;j<=3;j++)box(oxidised,xo-.046*s,4.712,z+j*.44,.114,1.42,j%3===0?.108:.036,verdigris);
      box(brass,xo-s*.074,4.63,z,.095,.044,bay,gold);
      for(let j=0;j<13;j++){
        const zp=z+(j-6)*.218;
        rod(brass,s*6.085,4.33,zp,.032,.776,.032,bronze);
        if(j%2===0)bulb(oxidised,s*6.085,4.4,zp,.068,.138,.068,gold)
      }
      box(oxidised,s*6.085,4.78,z,.103,.119,bay,verdigris);
      box(brass,s*6.085,4.87,z,.068,.067,bay,gold)
    }
  }
  for(const [r,m,c,z] of [[radius+.093,plate,cream,-11.64],[radius+.21,oxidised,verdigris,-11.71]]){
    arc(ring,m,r,0,roseY,z,c)
  }
  for(const [r,c] of [[radius-.014,bronze],[radius+.112,gold],[radius+.32,gold]])arc(thin,brass,r,0,roseY,-11.48,c);
  for(let i=0;i<64;i++){
    const a=TAU*i/64,r=radius+.211;
    bulb(brass,r*Math.cos(a),roseY+r*Math.sin(a),-11.506,.079,.079,.059,gold)
  }
  // The concrete barrel and the fluted, riveted transverse roof ribs.
  const steps=lean?32:48;
  for(let i=0;i<steps;i++){
    const t=i*Math.PI/steps,v=(i+1)*Math.PI/steps;
    function segment(inset,z,depth,thick,c,m){
      const [x,y]=arch(t,inset),[a,b]=arch(v,inset);
      box(m,(x+a)*.5,(y+b)*.5,z,Math.hypot(x-a,y-b)+.02,thick,depth,c,0,0,Math.atan2(b-y,a-x))
    }
    segment(0,0,23.58,.136,i%2?0xa9b8a7:0xbac0ac,plate);
    const [x,y]=arch(t,.126);
    if(i>0)box(oxidised,x,y,0,.068,.088,23.5,i%4===0?gold:0x637b70);
    for(let j=0;j<=8;j++){
      const z=(j-4)*bay;
      segment(.201,z,.31,.351,cream,plate);
      segment(.403,z,.239,.079,verdigris,oxidised);
      if(!lean)segment(.445,z,.065,.055,gold,brass)
    }
  }
  // Twin rows of glazed pilasters, timber doors and changing benches.
  const words=['GARDEROBEN','BRAUSE','DAMEN','HERREN'];
  const plaques=words.map(name=>texture(enamel(name)));
  const mark=texture(enamel('FLUTBAD   7'));
  const two=texture(enamel('2,35 M',320));
  const rng=random(838);
  for(const s of [-1,1]){
    for(let j=0;j<=8;j++){
      const z=(j-4)*bay,x=s*6.285;
      for(const [y,w,h,d,c,m] of [[.39,.814,.28,.862,ink,plate],[.563,.737,.09,.793,bronze,brass],
        [1.035,.651,.873,.696,verdigris,oxidised],[1.53,.715,.097,.746,bone,plate],
        [1.605,.647,.063,.663,gold,brass],[2.43,.501,1.62,.525,cream,plate],[3.22,.58,.087,.595,gold,brass],
        [3.34,.717,.177,.687,bone,plate],[3.49,.83,.135,.82,verdigris,oxidised],[4.735,.341,1.97,.378,bone,plate],
        [5.47,.743,.16,.629,cream,plate]]){
        (lean||h<.151?box:eased)(m,x,y,z,w,h,d,c)
      }
      for(const q of [-1,1]){
        box(brass,x-s*.261,2.412,z+q*.134,.031,1.545,.025,bronze);
        bar([x,3.23,z],[x,3.586,z+.93*q],.083,bronze);
      }
      const [,joint]=arch(Math.acos(5.49/(7.35-.403)),.403);
      bar([s*6.294,5.51,z],[s*5.49,joint,z],.075,verdigris,oxidised);
      rod(brass,s*6.294,5.56,z,.161,.204,.161,gold);
      bulb(brass,s*5.49,joint-.059,z,.157,.175,.157,gold);
      if(j===8)break;
      const center=z+bay*.5;
      if(j%3===1){
        box(plate,s*7.305,1.584,center,.186,2.705,2.32,ink);
        for(const q of [-1,1]){
          const offset=center+q*.49;
          box(boards,s*7.139,1.565,offset,.12,2.595,.958,0xe3b48b);
          box(oxidised,s*7.039,1.561,offset,.061,2.341,.801,0x204649);
          box(boards,s*6.99,1.03,offset,.047,.961,.663,0xd4ac84);
          arc(ring,brass,.286,s*6.98,2.048,offset,gold,0,Math.PI/2);
          rod(porcelain,s*6.996,2.048,offset,.548,.016,.548,0x426064,0,0,Math.PI/2);
          bar([s*6.91,1.16,center+q*.147],[s*6.91,1.55,center+q*.147],.046,gold)
        }
        place(pane,plaques[(j+(s<0?0:2))%4],s*7.108,3.21,center,1.473,.37,1,0xffffff,0,-s*Math.PI/2)
      }else{
        for(let a=0;a<5;a++){
          box(boards,s*(6.64+a*.119),.714,center,.102,.069,2.14,0xecc39b);
          box(boards,s*7.168,.84+a*.108,center,.066,.094,2.148,0xd8ad7b)
        }
        for(const q of [-1,1]){
          box(oxidised,s*6.951,.484,center+q*.82,.498,.467,.116,verdigris);
          box(brass,s*7.232,1.083,center+q*.82,.065,.98,.054,bronze)
        }
        if(j%2===0){
          for(let a=0;a<3;a++)rod(plate,s*6.924,a===2?.987:.839,center-.43+(a===2?.105:a*.216),.195,.446,.195,
            a===0?0xeed7b8:a===1?0x628185:0xd19a69,0,0,Math.PI/2)
        }
        box(boards,s*7.226,2.385,center,.085,.18,2.21,0xc48e63);
        for(let a=0;a<5;a++){
          const dz=center+(a-2)*.433;
          box(brass,s*7.116,2.374,dz,.208,.04,.036,gold);
          bulb(brass,s*7.016,2.414,dz,.065,.084,.063,gold)
        }
      }
      if(j%2===0){
        const x=s*4.69,[,y]=arch(Math.acos(4.69/7.35),.184);
        bar([x,4.647,center],[x,y+.16,center],.029,bronze);
        rod(brass,x,4.617,center,.328,.169,.328,bronze);
        bulb(lit,x,4.29,center,.453,.581,.453,0xffdc92);
        for(const y of [4.11,4.24,4.37])rod(brass,x,y,center,y===4.11?.39:.49,.016,y===4.11?.39:.49,gold);
        rod(brass,x,3.987,center,.179,.077,.179,gold);
      }
    }
    place(pane,mark,0,1.134,s*11.487,3.33,.827,1,0xffffff,0,s<0?0:Math.PI);
    for(const z of [-5.8,5.8]){
      place(pane,two,s*4.82,.256,z,.764,.301,1,0xffffff,-Math.PI/2,-s*Math.PI/2)
    }
  }
  // Copper clock and a painted chapter ring at the rear of the hall.
  rod(plate,0,5.32,11.548,4.27,.39,4.27,verdigris,Math.PI/2);
  rod(plate,0,5.32,11.317,3.825,.081,3.825,bone,Math.PI/2);
  arc(ring,brass,2.025,0,5.32,11.293,gold);
  arc(thin,brass,1.525,0,5.32,11.258,bronze);
  for(let i=0;i<60;i++){
    const a=TAU*i/60,major=i%5===0,r=major?1.665:1.757;
    box(oxidised,-Math.sin(a)*r,5.32+Math.cos(a)*r,11.235,major?.094:.037,major?.367:.127,.043,ink,0,0,a)
  }
  for(const [a,d,c,w,z] of [[.898,.894,ink,.12,11.126],[-1.126,1.225,ink,.085,11.052],[2.65,1.583,0xb54929,.027,10.99]]){
    box(plate,-Math.sin(a)*d*.374,5.32+Math.cos(a)*d*.374,z,w,d*1.235,.06,c,0,0,a)
  }
  bulb(brass,0,5.32,10.95,.23,.23,.15,gold);
  // Flush skimmer grilles, cream coping pieces, lane markers and submerged steps.
  const steel=0xdedbc8;
  for(const s of [-1,1]){
    for(let i=0;i<52;i++){
      const c=rng()<.5?0xeed7b6:0xe9d2b4;
      eased(porcelain,s*4.406,.24,7.51-(i+.5)*(15.02/52),.371,.082,15.02/52-.0058,c,.008)
    }
    for(let i=0;i<32;i++)eased(porcelain,4.592-(i+.5)*9.184/32,.24,s*7.655,9.184/32-.006,.082,.391,0xf2dab5,.008);
    for(let j=0;j<2;j++){
      const range=j?9.32:15.72,k=j?s*7.936:s*4.674,n=Math.round(range/(lean?.112:.065));
      box(plate,j?0:k,.251,j?k:0,j?range:.108,.006,j?.11:range,ink);
      for(let i=0;i<n;i++){
        const a=(i+.5)*range/n-range*.5;
        box(brass,j?a:k,.255,j?k:a,j?.013:.12,.009,j?.12:.013,bronze)
      }
    }
    // A red and ivory cork life ring in front of the end wall.
    const hoop=new T.TorusGeometry(.396,.114,lean?8:12,48);
    place(hoop,porcelain,s*4.89,1.66,-11.43,1,1,1,0xc43e17);
    for(let j=0;j<4;j++){
      const a=j*TAU/4+TAU/8;
      box(porcelain,s*4.89+.398*Math.cos(a),1.66+.398*Math.sin(a),-11.426,.235,.164,.229,0xeee4cd,0,0,a)
    }
    arc(thin,brass,.55,s*4.89,1.66,-11.43,cream);
    for(const z of [-4.94,4.22]){
      if(s===-1&&z>0)continue;
      for(const q of [-1,1]){
        const dz=z+q*.272;
        under.stamp(elbow,ladder,0,0,dz,1,1,1,steel,0,s===1?0:Math.PI);
        rod(oxidised,s*4.564,.285,dz,.161,.017,.161,0x0d1a1b);
        rod(brass,s*4.564,.304,dz,.142,.025,.142,steel);
        rod(brass,s*4.564,.329,dz,.079,.048,.079,steel);
        for(let i=-1;i<=1;i+=2)rod(oxidised,s*4.564,.321,dz+i*.055,.014,.011,.014,bronze)
      }
      for(let j=0;j<6;j++){
        const y=-j*.309;
        under.beam(tube,ladder,[s*3.966,y,z-.278],[s*3.966,y,z+.278],.068,steel);
        under.stamp(sq,ledges,s*3.966,y+.024,z,.108,.026,.441,ink)
      }
    }
  }
  for(let i=1;i<=12;i++){
    const [x,y,z]=stair(i),h=y+2.35;
    const batch=i===1?under:entire;
    batch.stamp(sq,ledges,x,y-h*.5,z,1.5,h,.303,0xbeddcf);
    batch.stamp(sq,ledges,x,y-.007,z-.126,1.503,.026,.059,0x165474)
  }
  for(const x of [-3.65,-2.39]){
    const a=[x,1.104,7.85],b=[x,1.104,7.32],c=[x,-1.17,3.887];
    under.beam(tube,ladder,a,b,.059,steel);
    under.beam(tube,ladder,b,c,.059,steel);
    for(const e of [a,b,c])under.stamp(oval,ladder,...e,.06,.06,.06,steel);
    for(const [end,y] of [[a,.25],[b,-.1],[c,-2.35]])under.beam(tube,ladder,end,[end[0],y,end[2]],.052,steel)
  }
  air.finish();entire.finish();under.finish();
  wet.traverse(o=>{if(o.isMesh)o.layers.set(2)});
  cross.traverse(o=>{if(o.isMesh)o.layers.enable(2)});
  light.shadow?.cast(dry);light.shadow?.cast(cross);
  if(focus.underwaterShadow)focus.underwaterShadow.cast(cross).cast(wet);
  root.updateMatrixWorld(true);
  root.traverse(o=>{o.matrixAutoUpdate=false});
  return {root,glass,disc,dry,wet,cross,dispose(){
    const seen=new Set();
    root.traverse(o=>{
      if(o.isInstancedMesh)o.dispose();
      if(o.geometry&&!seen.has(o.geometry)){seen.add(o.geometry);o.geometry.dispose()}
    });
    for(const item of own)item.dispose()
  }}
}
