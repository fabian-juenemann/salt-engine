// Three original coachworks. All dimensions in meters, forward along +Z.
// Each detail level is a complete indexed skin with one material and draw.
import {
  AdditiveBlending,Box3,BufferGeometry,Color,Float32BufferAttribute,Group,
  Matrix4,MeshStandardMaterial,
  Ray,ShaderMaterial,Vector3
} from 'three';
import {View} from '../engine/visibility.js';
import {indicatorPulse} from '../engine/cabin-cues.js';
import {plateDigitsGLSL} from '../engine/instruments.js';
import {packWheelSignal,trafficRigGLSL} from '../engine/vehicle-rig.js';
import {coachFinish as tint,coachSkin,coachGLSL} from '../engine/packed-shell.js';
import {InstanceStream,LodQueue} from '../engine/instance-stream.js';
import {Suspension} from '../engine/suspension.js';
import {createCoat} from './quay-coat.js';

const {PI,sin,cos,sqrt,abs,min,max}=Math;
const tau=2*PI,lerp=(a,b,t)=>a+(b-a)*t,sat=x=>min(1,max(0,x));
const X=s=>[s,0,0],Z=s=>[0,0,s],up=[0,1,0];
const shift=(p,x=0,y=0,z=0)=>[p[0]+x,p[1]+y,p[2]+z];
const blend=(a,b,t)=>[lerp(a[0],b[0],t),lerp(a[1],b[1],t),lerp(a[2],b[2],t)];
const enamel=tint(0xffffff,.236,.38,1),flank=tint(0xcfd4d9,.275,.4,1),windowPane=tint(0x12212a,.115,.22,2);
const trim=tint(0x182128,.34,.31),seal=tint(0x101419,.62,.03),jet=tint(0x070b0e,.82);
const chrome=tint(0xcedeeb,.205,.85),alloy=tint(0xa6aeb9,.275,.79),darkAlloy=tint(0x56606b,.295,.73);
const blackChrome=tint(0x1d2730,.175,.64),mirror=tint(0x8496ab,.11,.93),rotor=tint(0x666462,.51,.72);
const rubber=tint(0x202126,.755),edge=tint(0x303035,.65),caliper=tint(0x912f20,.54,.32);
const head=tint(0xffefd7,.17,.08,3),tail=tint(0xac0c06,.21,.23,4),brake=tint(0x6a0503,.22,.21,5);
const plate=tint(0xdcded8,.37,.09,6),intake=tint(0x0d1218,.65,.1,7),amber=tint(0xf07619,.27,.12,8);
const blue=tint(0x274686,.4,.06),redLens=tint(0x611016,.19,.32);
const shapes=[
  {name:'Sportback',height:1.425,width:.907,radius:.339,axle:1.361,track:.766,front:1.01,back:-1.71,nose:.366,tail:-.919,roof:.635},
  {name:'Estate',height:1.49,width:.892,radius:.333,axle:1.326,track:.751,front:1.114,back:-2.034,nose:.438,tail:-1.645,roof:.664},
  {name:'Crossover',height:1.625,width:.921,radius:.367,axle:1.344,track:.779,front:1.096,back:-1.94,nose:.469,tail:-1.424,roof:.665}
];
const colors=[0xb13b26,0x354956,0x788681,0x31343b,0xe5ddd1,0x35668a,0x64666a,0x253936,0x773330,0xc49b67,0x234949,0x394768,0xb3bab6,0x463b3b].map(c=>new Color(c));

function coachwork(style,lod,denseDoors=false){
  const g=coachSkin({rotor:style+1,carrier:style+4}),{patch,ellipsoid}=g,b=shapes[style],near=lod===0,mid=lod===1,far=lod===2;
  const r=b.radius,arch=r+(style===0?.054:style===1?.066:.083),clearance=style===2?.194:.144;
  const belt=z=>.965+(style===2?.119:style===1?.018:0)-.033*z-.015*z*z-.078*sat((z-1.42)/.83)**2;
  const width=z=>b.width-.118*sat((abs(z)-1.53)/.72)**2+.013*Math.exp(-((abs(z)-b.axle)**2)/.096);
  function sideX(z,y){
    const h=belt(z),t=sat((h-y)/(h-clearance));
    const cut=.021*Math.exp(-((t-.665)**2)/.033);
    const lip=.014*Math.exp(-((t-.917)**2)/.004);
    const shoulder=sat(1-(h-y)/.061);
    return width(z)-.049*(1-sqrt(1-shoulder*shoulder))-.044*t*t-cut+lip
  }
  const wrap=(z,y,f)=>z-Math.sign(z)*sat((abs(z)-1.66)/.59)**2*(.041+.141*f*f+.042*f**6+.155*(y-.49)**2);
  function side(s,z,y,offset=0){return [s*(sideX(z,y)+offset),y,wrap(z,y,1)]}
  function end(s,f,y,offset=0){
    const z=s*2.25;
    return [sideX(z,y)*f,y,wrap(z,y,f)+s*offset]
  }
  function deck(z,f){
    const h=belt(z),x=f*sideX(z,h);
    const crown=(1-f*f)*(.047+.033*sat((z-.8)/.7));
    const rib=.014*Math.exp(-((abs(f)-.696)**2)/.0025)*sat((z-.954)/.47)*sat((2.25-z)/.22);
    return [x,h+crown+rib,wrap(z,h,f)]
  }
  // The wheel apertures are cut into the side skin. Backed inner arches
  // leave a real gap around the independently rotating tire.
  const stations=[[-2.25,clearance],[-2.09,clearance]];
  const steps=near?18:mid?8:5;
  function opening(z,i,lip=0){
    const sill=i===0||i===steps+2;
    const t=PI*sat((i-1)/steps);
    return [z-(arch+lip+(sill?.012:0))*cos(t),sill?clearance:r+(arch+lip)*sin(t)]
  }
  for(const z of [-b.axle,b.axle]){
    for(let i=0;i<=steps+2;i++)stations.push(opening(z,i));
    if(z<0&&denseDoors){
      // A single deformable car needs closer longitudinal samples at the
      // doors. Traffic keeps its original support points and index layout.
      const sill=b.axle-arch-.012;
      for(let j=-6;j<=6;j++)stations.push([j*sill/7,clearance])
    }else if(z<0)stations.push([-.55,clearance],[0,clearance],[.55,clearance])
  }
  stations.push([2.09,clearance],[2.25,clearance]);
  // A shoulder of constant physical radius carries its highlights across
  // both fenders without compressing the roll above a wheel opening.
  const bands=near?[0,.06,.14,.27,.39,.57,.67,.75,.822,.884,.914,.94,.962,.979,.991,.998,1]:
    mid?[0,.13,.53,.87,.94,.983,1]:[0,.34,.921,1];
  function panelHeight(y,h,t){
    const depth=min(.117,(h-y)*.77);
    return t<.8?lerp(y,h-depth,t/.8):h-depth*(1-t)*5
  }
  for(const s of [-1,1]){
    patch(enamel,stations.length-1,bands.length-1,(u,v,i,j)=>{
      const [z,y]=stations[i],t=bands[j];
      const p=side(s,z,panelHeight(y,belt(z),t));
      p[3]=.56+.44*sat(t*3);return p
    },X(s));
    for(const z of [-b.axle,b.axle]){
      // The well shares every boundary vertex with the sill. The lining
      // faces down and in, with a solid vertical panel behind the tire.
      patch(jet,steps+2,1,(t,v,i)=>{
        const [q,y]=opening(z,i);
        const p=side(s,q,y);p[0]=lerp(p[0],s*.545,v);p[3]=.43;return p
      },s<0);
      if(!far)patch(style===2?trim:flank,steps+2,near?3:2,(t,v,i)=>{
        const [q,y]=opening(z,i,lerp(-.005,style===2?.043:.023,v));
        return side(s,q,y,.002+.006*sin(v*PI))
      },s>0);
      patch(jet,steps+2,1,(t,v,i)=>{
        const [q,y]=opening(z,i);
        return [s*.545,lerp(clearance-.001,y,v),wrap(q,y,1),.43]
      },s>0)
    }
    if(!far){
      patch(style===2?trim:flank,denseDoors?14:7,2,(u,v)=>side(s,lerp(-b.axle+arch+.014,b.axle-arch-.014,u),
        clearance+v*.071,.003+.009*sin(PI*v)),X(s));
      patch(trim,denseDoors?14:8,1,(u,v)=>side(s,lerp(-b.axle+arch+.015,b.axle-arch-.015,u),
        clearance+v*.018,.006),X(s))
    }
  }
  patch(jet,1,1,(u,v)=>[lerp(-.546,.546,u),clearance,lerp(-2.14,2.14,v)],[0,-1,0]);
  for(const s of [-1,1])patch(jet,5,1,(u,v)=>{
    const z=lerp(-b.axle+arch+.012,b.axle-arch-.012,u);
    return [s*lerp(.545,sideX(z,clearance),v),clearance,z]
  },[0,-1,0]);
  const deckCols=near?26:mid?10:6;
  for(const s of [-1,1]){
    patch(enamel,deckCols,near?8:mid?3:2,(u,v)=>deck(s*lerp(s>0?b.front-.1:-b.back-.13,2.25,v),u*2-1),up);
    const h=belt(s*2.25);
    // Cap rings meet the exact side and deck sample points.
    patch(enamel,deckCols,bands.length-1,(u,v,i,j)=>{
      const t=bands[j],f=u*2-1,a=end(s,f,panelHeight(clearance,h,t)),p=deck(s*2.25,f);
      return [a[0],a[1]+(p[1]-h)*t**5,a[2],.56+.44*sat(3*t)]
    },Z(s));
    if(near)for(const edge of [-1,1])patch(seal,10,1,(u,v)=>{
      const p=deck(s*lerp(s>0?b.front:-b.back,2.224,u),edge*(.714+.011*u+.005*v));
      p[1]+=.003;return p
    },up)
  }
  function ledge(side,t,v){return deck(lerp(b.front,b.back,t),side*lerp(1,.943,v))}
  for(const s of [-1,1])patch(enamel,near?16:mid?8:4,1,(t,v)=>ledge(s,t,v),up);
  function roof(f,t){
    const z=lerp(b.nose+.046*(1-f*f),b.tail-.046*(1-f*f),t);
    const y=b.height-.058*f*f-.036*(2*t-1)**2-(style===0?.025*t*t:0);
    const x=(b.roof-.014*(2*t-1)**2)*f;
    return [x,y,z]
  }
  function sideCab(s,t,v,d=0){
    const a=ledge(s,t,1),p=blend(a,roof(s,t),v);
    p[0]+=s*(.026*sin(PI*v)+d);
    p[2]+=.022*sin(PI*v)*(1-2*t);
    return p
  }
  function pane(s,f,v,d=0){
    const toe=s>0?b.front:b.back,t=s>0?0:1;
    const a=deck(toe+s*.088*(1-f*f),f*.943),p=blend(a,roof(f,t),v);
    p[0]+=f*.026*sin(PI*v);
    p[2]+=s*(.022*sin(PI*v)+d);
    return p
  }
  patch(enamel,near?12:mid?7:4,near?8:mid?4:3,(u,t)=>roof(2*u-1,t),up);
  for(const s of [-1,1]){
    patch(windowPane,near?14:mid?7:4,near?6:mid?3:2,(u,v)=>pane(s,u*2-1,v),Z(s));
    if(!far){
      for(const sign of [-1,1])patch(seal,1,near?7:3,(u,v)=>pane(s,sign*(.965+.035*u),v,.002),Z(s));
      patch(seal,near?14:6,1,(u,v)=>pane(s,u*2-1,v*.049,.004),Z(s));
      patch(blackChrome,near?14:6,1,(u,v)=>pane(s,u*2-1,.962+.038*v,.003),Z(s))
    }
    if(far)patch(enamel,5,2,(t,v)=>sideCab(s,t,v),X(s))
  }

  // Flush glazing, sloped pillars and a rear quarter light. All three
  // window openings use the same roof and belt curves as the body.
  const length=v=>lerp(b.front-b.back,b.nose-b.tail,v);
  const post=(z,v)=>(lerp(b.front,b.nose,v)-z)/length(v);
  for(const s of [-1,1]){
    const first=v=>(.071+.018*v)/length(v),last=v=>style===0?.926-.083*v:style===1?.96-.026*v:.947-.049*v;
    const B=v=>post(-.058-.025*v,v);
    const C=v=>style===0?.735+.012*v:post(-1.106-.11*v,v);
    const base=t=>.054+(style===0?.19:style===1?.035:.14)*sat((t-.668)/.265)**2;
    const top=t=>.932-(style===0?.078:.034)*sat((t-.758)/.152)**2;
    const sidePane=(a,b,u,v,d)=>{
      const x=lerp(a(v),b(v),u),h=lerp(base(x),top(x),v);
      return sideCab(s,x,h,d)
    };
    // Form a real opening between the sill, roof and end pillars. Only
    // narrow seam allowances overlap at the black window gaskets.
    const pieces=near?5:mid?3:2,across=near?20:10;
    if(!far){
      for(const hi of [false,true]){
        patch(enamel,across,2,(u,v)=>{
          const y=hi?lerp(top(u)-.022,1,v):lerp(0,base(u)+.022,v);
          return sideCab(s,u,y)
        },X(s));
        patch(enamel,near?3:2,pieces,(u,v)=>{
          const t=hi?lerp(last(v)-.015,1,u):u*(first(v)+.015);
          return sideCab(s,t,lerp(base(t),top(t),v))
        },X(s))
      }
    }
    if(far)patch(seal,6,pieces,(u,v)=>sidePane(first,last,u,v,.018),X(s));
    const panes=far?[[first,last]]:[
      [v=>first(v)+.012,v=>B(v)-.06/length(v)],
      [v=>B(v)+.065/length(v),v=>C(v)-.029/length(v)],
      [v=>C(v)+.023/length(v),v=>last(v)-.012]
    ];
    if(!far){
      const strip=(a,b)=>patch(seal,2,pieces,(u,v)=>sidePane(a,b,u,v,.009),X(s));
      strip(first,v=>panes[0][0](v)+.009);
      strip(v=>panes[0][1](v)-.01,v=>panes[1][0](v)+.01);
      strip(v=>panes[1][1](v)-.01,v=>panes[2][0](v)+.01);
      strip(v=>panes[2][1](v)-.012,last);
      for(const hi of [false,true]){
        patch(seal,across,1,(u,v)=>sidePane(first,last,u,hi?1-v*.067:v*.064,.009),X(s))
      }
    }
    for(const [a,b] of panes){
      patch(windowPane,near?9:mid?5:6,pieces,(u,v)=>{
        const round=far?0:.012*(1-sin(PI*v))**3;
        const t=lerp(round,1-round,u);
        return sidePane(a,b,t,far?v:.024+.947*v,far?.03:.011)
      },X(s))
    }
    if(far)patch(trim,1,2,(u,v)=>sidePane(B,B,u,v,.033).map((x,i)=>i===2?x+lerp(-.066,.066,u):x),X(s));
    if(!far){
      patch(blackChrome,2,pieces,(u,v)=>sidePane(v=>B(v)-.052/length(v),v=>B(v)+.052/length(v),u,v,.014),X(s));
      for(const hi of [false,true]){
        patch(style===2?blackChrome:chrome,near?22:mid?12:6,1,(u,v)=>{
          const p=sidePane(first,last,u,hi?1:0,.009);
          p[1]+=(hi?1:-1)*.012*v;return p
        },X(s))
      }
      // The A-pillar turns towards the windshield, creating a readable rim.
      patch(enamel,2,7,(u,v)=>{
        const a=pane(1,s*.987,v,.008),b=sideCab(s,first(v)-.006,v,.004),p=blend(a,b,u);
        p[0]+=s*.012*sin(PI*u);
        p[2]+=.012*sin(PI*u);return p
      },[s,0,1]);
      if(style!==0){
        const y=style===1?.047:.037;
        for(const k of [.1,.82])patch(trim,2,1,(u,v)=>shift(roof(s*.86,k+u*.077),.0,y*v),X(s));
        patch(darkAlloy,8,2,(u,v)=>shift(roof(s*.86,.106+u*.787),s*.013*sin(v*PI),y-.021+.028*v),X(s));
        patch(chrome,8,1,(u,v)=>shift(roof(s*.86,.106+u*.787),s*(v-.5)*.032,y+.008),up)
      }
      // Door gaps, lower blade and two flush pulls.
      for(const [j,z] of [[0,.923],[1,-.06],[2,-1.07]]){
        patch(seal,1,bands.length-1,(u,t,i,k)=>{
          const v=bands[k],x=z+(j===2?.25*(1-v*v)**2:j===0?-.067*(1-v):0)+(u-.5)*(denseDoors?.008:near?.005:.009);
          const y=panelHeight(clearance+.043,belt(x)-.005,v);
          return side(s,x,y,.004)
        },X(s))
      }
      for(const z of [.068,-.929]){
        patch(seal,5,2,(u,v)=>{
          const t=z+(u-.5)*.168;
          return side(s,t,belt(t)-.117+(.75+.25*sin(PI*u))*.042*(v-.5),.004)
        },X(s));
        patch(style===0?chrome:enamel,4,2,(u,v)=>{
          const t=z+(u-.5)*.154;
          return side(s,t,belt(t)-.111+.025*(v-.5),.015+.009*sin(u*PI)*sin(v*PI))
        },X(s))
      }
      patch(style===1?chrome:flank,10,2,(u,v)=>{
        const z=lerp(-.876,.889,u);
        return side(s,z,clearance+.074+.03*(2*u-1)**2+.021*v,.003+.009*sin(PI*v))
      },X(s))
    }
    if(!far){
      // A folded black stalk and separate reflective rear face.
      const spot=sideCab(s,.085,.138),c=[s*.885,spot[1]+.015,spot[2]-.033];
      ellipsoid(trim,[s*.819,c[1]-.036,c[2]+.029],[.088,.03,.046],near?10:5,near?4:2);
      ellipsoid(enamel,c,[.088,.061,.099],near?12:6,near?5:2,0,PI*.5);
      ellipsoid(trim,c,[.088,.047,.099],near?12:6,near?4:2,-PI*.5,0);
      if(near){
        ellipsoid(mirror,shift(c,0,.005,-.083),[.068,.038,.019],12,5);
        patch(head,8,1,(u,v)=>shift(c,s*.089*sin(u*1.52),.004+.007*v,.101*cos(u*1.52)),[s,0,1])
      }
    }
  }
  if(near){
    for(const dx of [-.98,-.21]){
      patch(seal,10,1,(u,v)=>pane(1,dx+u*.97,.079+.032*u+.018*v,.009),[0,1,1]);
      patch(blackChrome,4,1,(u,v)=>pane(1,dx+.32+u*.45,.09-.08*u+.014*v,.012),[0,1,1])
    }
    if(style!==0)patch(seal,10,1,(u,v)=>pane(-1,lerp(-.1,.71,u),.109+.025*v,.008),[0,1,-1]);
    if(style!==2){
      const edge=style===0?.79:.723,last=style===0?.668:.521;
      patch(seal,12,6,(u,v)=>shift(roof(lerp(-edge-.017,edge+.017,u),lerp(.059,last+.013,v)),0,.004),up);
      patch(windowPane,12,6,(u,v)=>shift(roof(lerp(-edge,edge,u),lerp(.072,last,v)),0,.006),up)
    }else{
      for(const f of [-.66,-.352,.352,.66])patch(flank,3,8,(u,v)=>{
        return shift(roof(f+.053*(u-.5),.09+.781*v),0,.012*sin(PI*u)*sin(PI*v))
      },up)
    }
  }
  if(style!==0&&!far){
    patch(flank,14,1,(u,v)=>shift(roof(u*2-1,.999),0,.005*v,-.127*v),up);
    patch(trim,14,1,(u,v)=>shift(roof(u*2-1,.999),0,.005-.035*v,-.127),Z(-1));
    patch(jet,14,1,(u,v)=>shift(roof(u*2-1,.999),0,-.035,-.127*v),[0,-1,0]);
    if(near){
      for(const s of [-1,1])patch(flank,1,1,(u,v)=>shift(roof(s,.999),0,-.035*v,-.127*u),X(s));
      patch(brake,10,1,(u,v)=>shift(roof((u-.5)*.782,.999),0,-.022+.012*v,-.129),Z(-1));
      patch(style===1?alloy:blackChrome,14,1,(u,v)=>end(-1,(u*2-1)*.774,belt(-2.25)-.061+.009*v,.012),Z(-1))
    }
  }
  if(style===0||!near)patch(brake,near?14:mid?6:3,1,(u,v)=>pane(-1,(u-.5)*.964,.86+v*.046,.009),Z(-1));

  // Swept lamps wrap onto the corners. The daylight guides, projector
  // lenses and brake signatures use distinct emission controls.
  const frontH=belt(2.25),backH=belt(-2.25);
  for(const s of [-1,1]){
    const hb=s===1?frontH:backH;
    patch(trim,near?18:mid?9:4,2,(u,v)=>end(s,2*u-1,clearance+.067*v,.007),Z(s));
    if(!far){
      patch(blackChrome,16,1,(u,v)=>end(s,2*u-1,clearance+.065+.012*v,.012),Z(s));
      patch(seal,near?22:14,1,(u,v)=>end(s,2*u-1,hb-.043+.005*v,.009),Z(s));
      patch(enamel,near?20:12,2,(u,v)=>{
        const x=2*u-1;
        return end(s,x,hb-.04+.028*v,(.009+.002*sin(PI*v))*(1-abs(x)**12))
      },Z(s));
      if(near){
        for(const x of [-.923,-.565,.565,.923]){
          // Small flush parking sensors pressed into the bumper.
          patch(trim,10,1,(u,v)=>{
            const a=u*tau,d=lerp(.013,.009,v);
            return end(s,x+cos(a)*d*1.24,clearance+(s>0?.184:.27)+sin(a)*d,.01)
          },s<0)
        }
      }
    }
    const y=s===1?clearance+.232:backH-.367;
    const platePart=(mat,f,h,d)=>patch(mat,near?6:2,2,(u,v)=>end(s,s*f*(u-.5),y+h*(v-.5),d),Z(s));
    if(s<0&&!far){
      patch(flank,12,4,(u,v)=>{
        const x=u*2-1;
        return end(s,x*(.36+.056*v),y+(v-.41)*.229+.019*x*x,.009+.011*v*v)
      },Z(s));
      patch(blackChrome,8,2,(u,v)=>end(s,(2*u-1)*.349,y+.082+.013*v,.023),Z(s));
      for(const x of [-.16,.16])patch(chrome,2,1,(u,v)=>end(s,x+u*.036,y+.082+.006*v,.025),Z(s))
    }
    platePart(trim,.651,.133,.037);
    platePart(plate,.614,.11,.041);
    if(!far)patch(blue,1,1,(u,v)=>end(s,s*(-.307+.045*u),y+(v-.5)*.11,.047),Z(s))
  }
  // Body-specific cooling intakes. The estate uses a narrow upright
  // grille and horizontal chrome. The crossover has a broad lower guard.
  function grille(u,v,d){
    const x=2*u-1,k=2*v-1,rx=abs(x)**10;
    const a=style===0?.728:style===1?.637:.691,b=style===0?.598:style===1?.665:.684;
    const f=lerp(a,b,v)-.035*k**6;
    const y=lerp(clearance+(style===2?.117:.087),frontH-(style===1?.217:.222),v)
      -.014*x*x-.027*rx*k;
    return end(1,x*f,y,d)
  }
  patch(intake,near?20:mid?10:5,near?6:3,(u,v)=>grille(u,v,.009),Z(1));
  if(!far){
    const lines=near?(style===1?4:5):2;
    for(let i=0;i<lines;i++){
      const v=i/(lines-1);
      const mat=i===0||i===lines-1?style===1?chrome:darkAlloy:style===2?darkAlloy:blackChrome;
      patch(mat,near?18:10,1,(u,t)=>grille(u,v+(t-.5)*.024,.016),Z(1))
    }
    if(style===1&&near)for(let i=1;i<13;i++){
      patch(darkAlloy,1,3,(u,v)=>grille(i/13+(u-.5)*.011,v,.018),Z(1))
    }
    for(const s of [0,1]){
      patch(style===1?chrome:blackChrome,1,6,(u,v)=>grille(s+(u-.5)*.012,v,.017),Z(1))
    }
    if(style!==2){
      patch(blackChrome,14,2,(u,v)=>end(1,(2*u-1)*.48,frontH-.146+.031*v,.009),Z(1));
      patch(style===1?chrome:darkAlloy,8,1,(u,v)=>end(1,(2*u-1)*.381,frontH-.119+.01*v,.014),Z(1))
    }else{
      patch(alloy,14,2,(u,v)=>{
        const x=2*u-1;
        return end(1,x*.742,clearance+.038+.053*v+.036*x*x,.014+.01*sin(PI*v))
      },Z(1))
    }
    patch(trim,12,1,(u,v)=>end(-1,(u*2-1)*.75,backH-.236+.013*v,.008),Z(-1));
    patch(blackChrome,16,2,(u,v)=>end(-1,u*2-1,clearance+.06+.108*v+.014*cos(PI*2*u),.005),Z(-1));
    patch(alloy,12,1,(u,v)=>end(-1,(2*u-1)*.696,clearance+.09+.016*v,.012),Z(-1));
    if(near)for(const f of [-.47,-.29,0,.29,.47])patch(trim,1,2,(u,v)=>end(-1,f+(u-.5)*.032,clearance+.093*v,.016),Z(-1))
  }
  for(const s of [-1,1]){
    function lamp(front,u,v,d){
      const h=front?frontH:backH;
      const a=front?(style===0?.296:style===1?.351:.223):(style===1?.348:.218);
      const inset=(1-u)*((front?.033:.016)*(2*v-1)**6+(front?.026:.012)*(1-v));
      const x=lerp(a,1,u)+inset;
      const rise=front?(style===1?.024:.065):style===2?.016:.035;
      const lift=rise*(u-.399)-.018*sin(u*PI);
      const span=front?(style===0?.122:style===1?.137:.103):style===1?.165:.132;
      const size=span*(1-.241*u-.176*abs(2*u-1)**7);
      return end(front?1:-1,s*x,h-(front?.129:.148)+lift+size*(v-.5),d)
    }
    const face=(mat,front,a,c,w,h,d)=>patch(mat,near&&c-a>.6?10:mid&&c-a>.5?5:3,
      near&&h-w>.5?3:1,(u,v)=>lamp(front,lerp(a,c,u),lerp(w,h,v),d),Z(front?1:-1));
    face(trim,true,0,1,0,1,.014);
    face(blackChrome,false,0,1,0,1,.012);
    face(redLens,false,.018,1,.033,.966,.018);
    face(head,true,.045,1,.726,far?.995:.885,.024);
    face(tail,false,.025,1,.637,.887,.026);
    face(brake,false,.308,1,.166,.527,.027);
    if(!far){
      face(head,true,style===0?.923:.887,.969,style===1?.089:.283,.754,.025);
      face(chrome,true,.041,.087,.146,.707,.022);
      face(amber,true,.968,.995,.345,.713,.023);
      face(tail,false,.94,.998,.086,.738,.025);
      face(amber,false,.123,.272,.278,.405,.024);
      if(style===1){
        face(head,true,.083,.941,.089,.161,.025);
        face(tail,false,.062,.132,.095,.657,.025);
        face(tail,false,.116,.972,.091,.146,.026)
      }else if(style===2){
        face(head,true,.107,.232,.201,.677,.024);
        face(head,true,.26,.374,.201,.677,.024);
        face(tail,false,.048,.253,.479,.586,.026)
      }
      const guide=style===0?[.243,.559]:style===1?[.276,.61]:[.535,.753];
      for(const x of guide){
        if(!near){face(head,true,x-.07,x+.07,.243,.527,.027);continue}
        const lens=(mat,d,r,inner)=>{
          patch(mat,12,1,(u,v)=>{
            const a=tau*u,t=lerp(r,inner,v),w=style===2?.088:.124;
            return lamp(true,x+w*cos(a)*t,.40+.266*sin(a)*t,d+.004*v)
          },s<0)
        };
        lens(darkAlloy,.018,1,.766);
        lens(mirror,.022,.78,.524);
        lens(head,.026,.555,.008)
      }
      const vent=(u,v,d)=>{
        const x=style===0?.709-.065*v:style===1?.701:.754;
        const f=lerp(x,.968,u)+.018*(2*v-1)**4*(1-2*u);
        const y=lerp(clearance+.092,frontH-.238,v)+.021*u-.025*(2*u-1)**4*(2*v-1);
        return end(1,s*f,y,d)
      };
      patch(trim,6,4,(u,v)=>vent(u,v,.014),Z(1));
      patch(jet,4,3,(u,v)=>vent(.067+u*.851,.086+v*.853,.019),Z(1));
      patch(style===1?chrome:darkAlloy,6,1,(u,v)=>vent(.053+.882*u,.126+v*.046,.022),Z(1));
      if(near){
        for(const y of [.29,.53,.77])patch(blackChrome,4,2,(u,v)=>vent(.073+.846*u,y+.057*v,.023+.008*v),Z(1));
        patch(style===2?head:alloy,3,1,(u,v)=>vent(.74+u*.059,.294+.529*v,.03),Z(1))
      }
      patch(redLens,5,1,(u,v)=>end(-1,s*lerp(.704,.947,u),clearance+.226+.034*v+.015*u,.008),Z(-1));
      for(const dir of [-1,1]){
        const front=dir===1;
        const wing=(u,v,d)=>{
          const anchor=lamp(front,1,v,0);
          const z=dir*(2.25-(front?.247:.347)*u);
          const center=lamp(front,1,.5,0)[1];
          return side(s,z,lerp(anchor[1],center,u*.96)+.026*u,d)
        };
        const corner=(mat,a,b,d)=>{
          patch(mat,near?7:4,1,(u,v)=>wing(u,lerp(a,b,v),d),X(s));
          patch(mat,2,1,(u,v)=>{
            const f=lerp(a,b,v);
            const p=blend(lamp(front,1,f,d),wing(0,f,d),u);
            p[0]+=s*.004*sin(PI*u);p[2]+=dir*.004*sin(PI*u);
            return p
          },[s,0,dir])
        };
        corner(front?trim:redLens,0,1,.013);
        corner(front?head:tail,front?.726:.637,.886,.024)
      }
    }
  }
  if(style!==1){
    patch(redLens,12,2,(u,v)=>end(-1,(u-.5)*.49,backH-.163+.038*v,.011),Z(-1));
    patch(tail,12,1,(u,v)=>end(-1,(u-.5)*.498,backH-.151+.016*v,.026),Z(-1))
  }
  if(near){
    const hatch=(u,v,inset,d)=>{
      const w=.074-inset-.012*abs(2*v-1)**6,z=-1.47+(2*u-1)*w;
      return side(-1,z,belt(z)-.157+inset+v*(.105-2*inset),d)
    };
    patch(seal,3,6,(u,v)=>hatch(u,v,0,.005),X(-1));
    patch(enamel,3,6,(u,v)=>hatch(u,v,.003,.007),X(-1));
    ellipsoid(blackChrome,shift(roof(0,.808),0,.003,0),[.031,.057,.086],9,4,0,PI*.5)
  }
  for(const s of [-1,1])for(const axis of [-b.axle,b.axle])wheel(g,s,axis,b,style,lod);
  return g.geometry()
}

function wheel(g,s,z,b,style,lod){
  const {patch,pivot}=g,r=b.radius,x=b.track,near=lod===0,mid=lod===1,n=near?32:mid?14:10;
  const rim=r*(style===1?.68:style===2?.692:.728);
  const p=(a,d,h)=>[s*(x+h),r+cos(a)*d,z+sin(a)*d];
  function spin(mat,profile,segments=n){
    patch(mat,segments,profile.length-1,(u,v,i,j)=>p(u*tau,profile[j][1],profile[j][0]),s<0)
  }
  pivot();
  if(lod===2){
    spin(rubber,[[-.093,r],[.098,r],[.107,rim]]);
    spin(darkAlloy,[[.103,rim],[.103,.001]]);
    spin(alloy,[[.108,rim],[.108,.82*rim]]);
    for(let i=0;i<5;i++)patch(alloy,1,1,(u,v)=>p(i*tau/5+.28*(u-.5),rim*lerp(.082,.841,v),.112),X(s));
    return
  }
  spin(rubber,near?[
    [-.109,rim],[-.113,r-.04],[-.103,r-.014],[-.086,r],[-.056,r],[.058,r],[.086,r],
    [.105,r-.012],[.113,r-.033],[.114,r-.056],[.108,rim+.006],[.101,rim]
  ]:[[-.102,r-.017],[-.083,r],[.085,r],[.111,r-.022],[.112,rim]]);
  spin(blackChrome,near?[[.102,rim],[.099,rim-.019],[.043,rim-.025],[.04,.002]]:[[.102,rim],[.045,.002]]);
  spin(alloy,near?[[.111,rim+.002],[.117,rim-.004],[.116,rim-.016],[.094,rim-.02]]:[[.114,rim],[.114,rim-.022]]);
  if(near){
    spin(edge,[[.114,r-.035],[.115,r-.041]]);
    spin(edge,[[.113,rim+.021],[.114,rim+.016]]);
    for(const h of [-.041,.041])spin(seal,[[h-.005,r+.0008],[h+.005,r+.0008]]);
    spin(rotor,[[.049,rim*.807],[.059,rim*.807],[.059,rim*.373]],22);
    spin(trim,[[.064,rim*.402],[.064,.001]],16);
    pivot(true);
    patch(style===0?caliper:darkAlloy,7,2,(u,v)=>p(lerp(1.11,2.025,u),rim*lerp(.58,.87,v),.069+.004*sin(PI*u)),X(s));
    pivot()
  }
  const arms=style===0?5:style===1?10:6;
  for(let i=0;i<arms;i++){
    const a=i*tau/arms;
    const spoke=(u,t,d=0)=>{
      const h=style===1?.14:style===2?.28:.34;
      const spin=a+(u-.5)*lerp(h*1.52,h*.81,t)+(style===2?.226:.096)*t;
      return p(spin,lerp(rim*.193,rim*.961,t),.093+.017*t+.009*sin(u*PI)+d)
    };
    patch(style===1?alloy:blackChrome,near?2:1,near?3:1,(u,v)=>spoke(u,v),X(s));
    if(style!==1){
      patch(alloy,1,near?3:1,(u,v)=>spoke(.02+.296*u,v,.002),X(s));
      if(style===0)patch(chrome,1,near?3:1,(u,v)=>spoke(.73+.238*u,v,.003),X(s))
    }
    if(near){
      for(const h of [0,1])patch(darkAlloy,1,2,(u,v)=>spoke(h,v,-.024*u),s>0?!!h:!h)
    }
  }
  spin(alloy,[[.09,rim*.285],[.108,rim*.239],[.108,.001]],near?20:10);
  spin(blackChrome,[[.111,.031],[.112,.001]],near?16:8);
  if(near)for(let i=0;i<5;i++){
    const a=i*tau/5;
    patch(trim,6,1,(u,v)=>{
      const q=p(a,.044,.111),d=lerp(.008,.0003,v);
      return shift(q,0,d*cos(u*tau),d*sin(u*tau))
    },s<0)
  }
}


// Preserve the street's ordinary Three lighting, fog and PMREM. Per-vertex
// finish and attachment labels let bodywork, rims and lamps share one draw.
const shaderV=coachGLSL+trafficRigGLSL+`
const vec3 pivots[3]=vec3[3](${shapes.map(b=>'vec3('+b.track+','+b.radius+','+b.axle+')').join(',')});
attribute vec4 carPaint,carRide;
uniform float quayEvening;
varying vec4 vTrim,vLocal;
varying vec3 vSight;
varying vec3 vPatch;
`;
export const plateHeader=plateDigitsGLSL+`
float seat(vec3 p,vec3 v,vec3 center){
  // The headrest tapers into the top of the seat. A vertical silhouette
  // stays connected to the parcel shelf when viewed from above.
  vec3 u=p-center;
  float t=dot(u.xz,v.xz)/max(.08,dot(v.xz,v.xz));
  vec3 d=u-v*t;
  float shoulder=1.-smoothstep(-.109,-.052,d.y);
  vec2 size=vec2(.107,.081)+vec2(.096,.058)*shoulder;
  vec3 q=max(vec3(abs(d.xz)-size,d.y-.064)+.034,0.);
  float silhouette=1.-smoothstep(.012,.065,length(q));
  return smoothstep(.015,.12,t)*silhouette*(1.-smoothstep(.28,.65,abs(v.y)));
}
`;
const shaderF=`
varying vec4 vTrim,vLocal;
varying vec3 vSight;
varying vec3 vPatch;
uniform float quayEvening;
uniform float quayWet;
uniform vec3 quaySignal;

// Two neighboring posts on the occupied side of the road. Finite lamp
// width and the derivative-filtered finish widen reflected highlights.
vec3 quayPost(vec3 d,vec3 N,vec3 V,vec3 base,float width){
  float r2=dot(d,d);
  if(r2>=312.)return vec3(0.);
  vec3 L=d*inversesqrt(max(r2,.01));
  float nl=max(0.,dot(N,L));
  vec3 H=normalize(L+V);
  float nh=max(dot(N,H),0.);
  float a2=width*width;
  float term=1.+nh*nh*(a2-1.);
  float gloss=min(2.4,.022*a2/(term*term));
  float atten=(1.-smoothstep(165.,312.,r2))/(8.+r2);
  return (base*(.167+.833*nl)+gloss*(.28+.72*nl))*atten;
}
vec3 quayStreet(vec3 P,vec3 N,vec3 V,vec3 base,float rough,float cover){
  float side=P.z<0.?-1.:1.;
  float x0=clamp(24.*floor((P.x-12.)/24.)+12.,-60.,36.);
  vec3 d=vec3(x0,5.451,5.32*side)-P;
  float width=max(.069,rough*rough+.037);
  vec3 warm=quayPost(d,N,V,base,width);
  warm+=quayPost(d+vec3(24.,0.,0.),N,V,base,width);
  vec3 light=vec3(21.3,12.7,6.45)*warm;
  if(abs(P.x)<18.){
    vec3 signal=vec3(-3.4*side,3.225,6.95*side)-P;
    light+=quaySignal*7.35*quayPost(signal,N,V,base,width);
    signal+=vec3(0.,1.718,-3.7*side);
    light+=quaySignal*5.58*quayPost(signal,N,V,base,width);
  }
  if(cover>0.){
    vec3 roof=vec3(sign(P.x)*71.,4.7,side*3.25)-P;
    vec3 pair=quayPost(roof,N,V,base,width)+quayPost(roof+vec3(sign(P.x)*7.,0.,0.),N,V,base,width);
    light+=vec3(19.,14.6,9.3)*pair*cover;
  }
  return light+base*vec3(.087,.113,.154)*(.39+.61*max(N.y,0.));
}
`+plateHeader;
const deflect=`
  objectNormal=saltCoachNormal(normal.xy);
  vec2 panelUV=vec2(vColor.a,coach.w/255.);
  vColor=vec4(vColor.rgb*vColor.rgb,1.);
  vec3 q=position;
  int joint=int(coach.z)>>4;
  bool wheel=joint!=0;
  vec3 center=vec3(0.,.525,0.);
  if(wheel)center=pivots[(joint-1)%3]*vec3(sign(position.x),1.,sign(position.z));
  float indicator=saltRide(q,objectNormal,center,wheel,joint<=3,carRide);
  float cover=smoothstep(66.,70.,abs(instanceMatrix[3].x));
  float night=max(cover*.9,quayEvening);
  float k=mod(coach.z,16.);
  if(k==1.)vColor.rgb*=carPaint.rgb;
  vec3 signal=saltWheelSignal(carPaint.a);
  float braking=signal.z;
  float light=k==3.?1.25+3.75*night:k==4.?.8+1.85*night+braking*1.23:
              k==5.?.08+braking*10.8:k==6.?night*(position.z<0.?.185+.16*panelUV.y:.028):k==8.?(indicator*position.x>0.?7.2:.21):0.;
  // Bay cars (IDs 64 and above) have unlit lenses even at night.
  vTrim=vec4(coach.xy/255.,k,light*(1.-step(64.,signal.x)));
  if(wheel&&joint<=3&&coach.y>40.){
    // Fade the finest polished streaks above the rotational sampling
    // limit. Rims, brakes and real angular positions remain distinct.
    float radius=length(position.yz-center.yz)/center.y;
    float softness=signal.y*(1.-smoothstep(.59,.76,radius));
    vColor.rgb=mix(vColor.rgb,vec3(.139,.15,.166),softness*.77);
    vTrim.x=mix(vTrim.x,.49,softness);
    objectNormal=normalize(mix(objectNormal,vec3(sign(position.x),0.,0.),softness*.46));
  }
  float serial=mod(1701.+1237.*signal.x,10000.)+10000.*step(64.,signal.x);
  vLocal=vec4(position,cover);vPatch=vec3(panelUV,serial);
  vSight=transpose(mat3(instanceMatrix))*(cameraPosition-instanceMatrix[3].xyz)-q;
`;
const finishes=`
  roughnessFactor=vTrim.x;
  metalnessFactor=vTrim.y;
  if(abs(vTrim.z-7.)<.1){
    vec2 g=vLocal.xy*vec2(31.,40.);
    g.x+=.5*mod(floor(g.y),2.);
    vec2 cell=abs(fract(g)-.5);
    float ed=max(cell.x,cell.y*.92+cell.x*.52);
    float line=smoothstep(.32,.44,ed);
    diffuseColor.rgb*=mix(1.,.31+2.6*line,1.-smoothstep(.32,.85,fwidth(g.y)));
  }
  if(abs(vTrim.z-6.)<.1){
    vec2 col=(vPatch.xy-vec2(.132,.5))*vec2(8.27,1.173);
    int slot=int(floor(col.x));
    float aa=clamp(fwidth(col.y)*.71,.003,.12);
    float ink=0.;
    if(slot>=0&&slot<7&&slot!=2){
      float serial=mod(floor(vPatch.z+.5),10000.);
      int digit=slot==0?10:slot==1?11:int(floor(mod(serial/pow(10.,clamp(6.-floor(col.x),0.,3.)),10.)));
      vec2 pen=vec2((fract(col.x)-.5)*.674,col.y);
      ink=1.-smoothstep(.045-aa,.045+aa,saltPlateDigit(digit,pen));
    }
    float disc=length((vPatch.xy-vec2(.416,.5))*vec2(4.5,1.));
    diffuseColor.rgb*=1.-.89*ink*(1.-smoothstep(.17,.55,fwidth(col.y)));
    diffuseColor.rgb*=mix(vec3(.33,.51,.47),vec3(1.),smoothstep(.119,.143,disc));
  }
`;
const gleam=`
  if(abs(vTrim.z-2.)<.1){
    vec3 eye=normalize(vViewPosition);
    vec3 ray=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
    float edge=pow(1.-clamp(dot(normal,eye),0.,1.),3.);
    float horizon=1.-smoothstep(.02,.16,abs(ray.y-.16));
    float day=mix(1.,.58,quayEvening);
    // Parallax from four headrests and the top of the dashboard behind
    // smoked glazing. Surface reflections use the shared projection atlas.
      vec3 p=vLocal.xyz,v=normalize(vSight);
      float shade=max(max(seat(p,v,vec3(.36,1.126,-.158)),seat(p,v,vec3(-.36,1.126,-.158))),
                      max(seat(p,v,vec3(.36,1.116,-1.07)),seat(p,v,vec3(-.36,1.116,-1.07))));
      float band=.42+.58*smoothstep(.01,.216,vPatch.y)*(1.-smoothstep(.755,.998,vPatch.y));
      float sheen=.137+.31*max(0.,ray.y)+.25*horizon+.43*edge;
      float sideShade=.36+.64*band;
      outgoingLight=outgoingLight*sideShade*(1.-.104*shade)+day*vec3(.059,.096,.138)*sheen*band*(1.-.237*shade);
      if(p.z<-.96&&p.y>1.&&abs(v.x)<.72){
        float wire=abs(fract(vPatch.y*19.)-.5);
        outgoingLight+=vec3(.013,.005,.002)*(1.-smoothstep(.008,.04,wire))*(1.-smoothstep(.07,.53,fwidth(vPatch.y)*19.));
      }
  }
  float evening=max(quayEvening,vLocal.w);
  if(evening>.001&&(vTrim.z<2.1)){
    vec3 toView=(vec4(vViewPosition,0.)*viewMatrix).xyz;
    vec3 P=cameraPosition-toView;
    vec3 V=normalize(toView);
    vec3 N=(vec4(normal,0.)*viewMatrix).xyz;
    // Metallic paint returns less diffuse energy than glass trim.
    vec3 base=diffuseColor.rgb*(abs(vTrim.z-1.)<.1?.71:1.);
    vec3 spill=quayStreet(P,N,V,base,material.roughness,vLocal.w);
    if(vTrim.z>.9&&vLocal.z<-1.95&&vPatch.z<10000.){
      vec2 lamp=vec2(abs(vLocal.x)-.53,vLocal.y-.797);
      spill+=vec3(.129,.002,.001)*exp(-dot(lamp,lamp)*68.);
    }
    outgoingLight+=evening*spill;
  }
  outgoingLight=mix(outgoingLight,totalEmissiveRadiance,.54*vLocal.w);
`;
function paintMaterial(evening,wet,signal,coat){
  const m=new MeshStandardMaterial({name:'Quay clear enamel and glass',vertexColors:true,metalness:.2,roughness:.31});
  m.onBeforeCompile=shader=>{
    shader.uniforms.quayEvening=evening;shader.uniforms.quayWet=wet;shader.uniforms.quaySignal=signal;
    shader.vertexShader=shaderV+shader.vertexShader
      .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n'+deflect)
      .replace('#include <begin_vertex>','vec3 transformed=q;');
    shader.fragmentShader=shaderF+shader.fragmentShader
      .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\n'+finishes)
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\n totalEmissiveRadiance+=diffuseColor.rgb*vTrim.w;')
      .replace('#include <opaque_fragment>',gleam+'\n#include <opaque_fragment>');
    coat.patch(shader)
  };
  m.customProgramCacheKey=()=> 'quay-coachwork-v5-'+coat.key;return m
}


// Instanced ground receiver and lamp cards. They neither cast into the
// street shadow cache nor turn each vehicle into another dynamic light.
function cards(lamps){
  const pos=[],uv=[],index=[],g=new BufferGeometry();
  function quad(x,y,z,w,d,mode){
    const i=pos.length/3;
    for(const a of [-1,1])for(const b of [-1,1]){
      pos.push(x+a*w,y,z+b*d);uv.push(a,b,mode)
    }
    if(abs(mode)===2)index.push(i,i+2,i+1,i+1,i+2,i+3);
    else index.push(i,i+1,i+2,i+1,i+3,i+2)
  }
  if(lamps){
    quad(0,.019,6.69,2.77,4.49,1);
    quad(0,.019,-3.18,1.56,1,-1);
    for(const s of [-1,1]){
      quad(s*.49,.607,2.19,0,0,2);
      quad(s*.518,.79,-2.165,0,0,-2)
    }
  }else quad(0,.013,0,2.63,3.98,0);
  g.setAttribute('position',new Float32BufferAttribute(pos,3));
  g.setAttribute('card',new Float32BufferAttribute(uv,3));g.setIndex(index);
  return g
}
function shadeMaterial(evening){
  return new ShaderMaterial({name:'Quay tire contact and projected shade',transparent:true,depthWrite:false,
    uniforms:{quayEvening:evening},vertexShader:`
    attribute vec4 carCast;
    varying vec4 vCast;varying vec2 vGround;
    void main(){
      vGround=position.xz;vCast=carCast;
      gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
    }`,
    fragmentShader:`
    uniform float quayEvening;
    varying vec4 vCast;varying vec2 vGround;
    float box(vec2 p,vec2 size,float blur){
      vec2 q=abs(p)-size+.28;
      float d=min(max(q.x,q.y),0.)+length(max(q,0.))-.28;
      return 1.-smoothstep(-blur,blur,d);
    }
    void main(){
      vec2 p=vGround,q=(abs(p)-vCast.zw)*vec2(4.4,3.35);
      float body=.64*box(p,vec2(.938,2.157),.322);
      float roof=box(p-vCast.xy,vec2(.765,1.681),.198);
      float casting=max(roof,box(p-.56*vCast.xy,vec2(.91,2.103),.13));
      float a=mix(.286,.09,quayEvening)*casting;
      a+=body+.47*exp(-dot(q,q)*1.48);
      gl_FragColor=vec4(.008,.009,.014,min(.93,a));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`})
}
function beamMaterial(evening){
  return new ShaderMaterial({name:'Quay headlight spill and lens glints',transparent:true,depthWrite:false,
    blending:AdditiveBlending,uniforms:{quayEvening:evening},vertexShader:`
    attribute vec3 card;attribute vec4 carLamp;
    uniform float quayEvening;
    varying vec3 vSurface;varying vec2 vPower;
    void main(){
      float dir=sign(card.z);
      float tunnel=smoothstep(66.,70.,abs(instanceMatrix[3].x));
      float dusk=max(tunnel*.94,quayEvening);
      vec3 p=position;
      if(abs(card.z)>1.5)p.y+=carLamp.x-p.z*carLamp.z+p.x*carLamp.w;
      vec4 world=instanceMatrix*vec4(p,1.);
      vec4 view=modelViewMatrix*world;
      vSurface=vec3(position.xz,card.z);
      vPower=vec2(dusk,carLamp.y);
      if(abs(card.z)>1.5){
        float facing=dot(normalize(cameraPosition-world.xyz),normalize(instanceMatrix[2].xyz))*dir;
        view.xy+=card.xy*(dir>0.?vec2(.476,.314):vec2(.407,.224));
        vSurface.xy=card.xy;vPower.x=(.21+.79*dusk)*smoothstep(.06,.68,facing);
      }
      gl_Position=projectionMatrix*view;
      if(vPower.x<=.002)gl_Position=vec4(2.,2.,2.,1.);
    }`,
    fragmentShader:`
    varying vec3 vSurface;varying vec2 vPower;
    void main(){
      vec2 p=vSurface.xy;
      float strength=vPower.x,brake=vPower.y;
      vec3 c;float a;
      if(abs(vSurface.z)>1.5){
        float d=dot(p,p);
        float b=.45*exp(-8.*d)+.45*exp(-53.*d)+.13*exp(-4.*p.x*p.x-340.*p.y*p.y);
        a=b*strength*(vSurface.z>0.?1.:.22+.69*brake);
        c=vSurface.z>0.?vec3(1.,.817,.542):vec3(1.,.026,.006);
      }else if(vSurface.z>0.){
        float z=p.y-2.19,side=(abs(p.x)-.554-.025*z)/(.35+.245*z);
        float edge=1.-smoothstep(1.82,2.76,abs(p.x));
        float beam=exp(-1.68*side*side)*smoothstep(.03,1.55,z)*(1.-smoothstep(2.07,8.94,z));
        a=.44*beam*edge*strength*strength;c=vec3(1.,.46,.136);
      }else{
        float d=abs(p.x)-.56,z=p.y+2.42;
        a=strength*(.033+.21*brake)*exp(-d*d*5.2-z*z*1.67)*(1.-smoothstep(-2.31,-2.21,p.y));
        c=vec3(.95,.021,.003);
      }
      gl_FragColor=vec4(c,a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`})
}


function batch(group,name,g,material,capacity,columns,order=0){
  const stream=new InstanceStream(g,material,{name,capacity,columns,order});
  group.add(stream.mesh);
  return stream
}

// Eight vehicles per approach. Keep neighboring columns distinct even
// when two equal-speed queues line up before the crossing.
const palette=[0,1,8,2,10,3,12,5, 4,13,11,6,9,10,1,8,
               5,11,2,10,7,6,4,9, 12,9,5,8,3,2,11,13];
function appearance(id,seed){
  const style=id%3,b=shapes[style];
  const hash=(Math.imul(id+17,2654435761)^Math.imul(seed,2246822507))>>>0;
  const offset=(((seed|0)%13)+2+13)%13;
  const color=id===0?colors[0]:colors[1+((palette[id]??(id*7)%13+1)-1+offset)%13];
  const rig=new Suspension({radius:b.radius,wheelbase:2*b.axle,phase:tau*hash/4294967296});
  return {style,color,rig,pose:{},car:null,frame:-1,transform:new Matrix4()}
}
const sunDefault=new Vector3(.55,.56,.62);

export class QuayCars{
  constructor({scene,traffic,seed=1701,lighting,lean=false,motion=null,sky,parked=[]}){
    this.motion=motion;
    this._states=new Map();this._frame=0;
    this.traffic=traffic;this.hero=0;this.seed=seed;this.lean=lean;this.lighting=lighting;
    this._evening={value:0};this._clip=new View();this._projection=new Matrix4();
    this._center=new Vector3();
    this.group=new Group();this.group.name='Quay road vehicles';
    this._wet={value:0};this._signal={value:new Color(0)};
    this.coat=createCoat({lighting,lean,sky});this.uniforms=this.coat.uniforms;
    this._paint=paintMaterial(this._evening,this._wet,this._signal,this.coat);
    this._parked=parked.map(({x,z,yaw},i)=>{
      const state=appearance(64+i,seed);
      state.transform.makeRotationY(yaw).setPosition(x,0,z);
      state.car={id:64+i,speed:0,yaw,dx:sin(yaw),dz:cos(yaw)};
      return state
    });
    this._rear=new View();this._sample={};this.occupied=false;
    const capacity=32+parked.length;
    this._body=[];
    for(let i=0;i<3;i++)for(let lod=0;lod<3;lod++){
      this._body.push(batch(this.group,shapes[i].name+' '+lod,coachwork(i,lod),this._paint,
        capacity,['carPaint','carRide']))
    }
    this._shadow=batch(this.group,'Road contact',cards(false),shadeMaterial(this._evening),capacity,['carCast'],1);
    this._lamps=batch(this.group,'Lamp spill',cards(true),beamMaterial(this._evening),32,['carLamp'],2);
    this._batches=[...this._body,this._shadow,this._lamps];
    const costs=shapes.map((_,i)=>this._body.slice(3*i,3*i+3).map(b=>b.triangles));
    this._queue=new LodQueue(costs,lean?{near:8,mid:23,limit:92000}:undefined);
    const stats=this._stats={active:0,visible:0,near:0,mid:0,far:0,draws:0,triangles:0,
      meshBytes:0,instanceBytes:0,uploadBytes:0,profile:lean?'lean':'full'};
    for(const b of this._batches){stats.meshBytes+=b.staticBytes;stats.instanceBytes+=b.instanceBytes}
    scene.add(this.group)
  }
  // A diagnostic snapshot only. Frame updates and picking consume the
  // queue in place, without cloning visible state or adding car fields.
  get _visible(){return this._queue.entries.map(({item,lod,range})=>({...item,lod,range}))}
  get traffic(){return this._traffic}
  set traffic(value){
    this._traffic=value;this._states.clear();if(this._queue)this._queue.entries.length=0;this.resetRear()
  }
  resetRear(){this._queue?.resetSecondary()}
  // A tap selects the last presented pose, including its lateral movement.
  // The bonnet and the cabin use different footprints. A nearer parked car
  // occludes traffic behind it and reports its own stationary ID.
  pick(worldRay){
    const inverse=this._projection,local=new Ray(),box=new Box3(),hit=new Vector3();
    let closest=Infinity,id=-1;
    for(const {item:state} of this._queue.entries){
      const {transform,style,car}=state;
      if(abs(transform.elements[12])>65)continue;
      const shape=shapes[style];
      local.copy(worldRay).applyMatrix4(inverse.copy(transform).invert());
      for(let cabin=0;cabin<2;cabin++){
        const w=cabin?.81:shape.width;
        box.min.set(-w,cabin?.86:0,cabin?shape.back:-2.25);
        box.max.set(w,cabin?shape.height:.86,cabin?shape.front:2.25);
        if(!local.intersectBox(box,hit))continue;
        const d=worldRay.origin.distanceToSquared(hit.applyMatrix4(transform));
        if(d<closest){closest=d;id=car.id}
      }
    }
    return id
  }
  // Update the occupied chassis before placing the camera. The render loop
  // then reuses exactly this pose, including at a lane join or at high Hz.
  seat(dt,lag){
    return this._place(dt,this.traffic.sample(this.hero,this._sample),lag,this._frame+1)
  }
  _place(dt,raw,lag,frame){
    let state=this._states.get(raw.id);
    if(!state){
      state=appearance(raw.id,this.seed);this._states.set(raw.id,state)
    }
    if(state.frame===frame)return state;
    const p=this.motion?this.motion(raw,lag,state.pose):raw;
    const residual=this.motion?0:lag;
    if(state.frame!==frame-1)state.rig.reset();
    state.frame=frame;state.car=p;
    state.rig.update(dt,p,residual);
    const d=p.length*.5+p.speed*residual,k=p.length/4.5;
    const c=cos(p.yaw),s=sin(p.yaw);
    state.transform.set(c,-s*p.dy,p.dx*k,p.x+p.dx*d,0,cos(p.pitch),p.dy*k,p.y+p.dy*d,
      -s,-c*p.dy,p.dz*k,p.z+p.dz*d,0,0,0,1);
    return state
  }
  update(dt,camera,evening=0,alphaSeconds=0,rear=null){
    if(this.disposed)return;
    const frame=++this._frame,stats=this._stats,traffic=this.traffic,list=this._queue.entries;
    const pulse=2*indicatorPulse(1,this.time||0);
    stats.active=min(32,traffic.activeCount);
    stats.near=stats.mid=stats.far=stats.draws=stats.triangles=stats.uploadBytes=0;
    stats.parked=this._parked.length;stats.rearOnly=stats.visibleParked=0;
    this.coat.update();
    this._evening.value=sat(evening);
    this._wet.value=sat(this.lighting?.uniforms?.saltWet?.value??0);
    this._signal.value.setHex(this.signal==='green'?0x48f8b8:this.signal==='amber'?0xffb84a:this.signal==='red'?0xff4326:0);
    const clip=this._clip.update(camera,1),eye=clip.eye;
    const lamps=this.streetLights?.begin(eye);
    if(rear)this._rear.update(rear,1);
    const scale=2.23/clip.factor;
    const sun=this.lighting?.uniforms?.saltSun?.value??sunDefault;
    const inv=-1/max(.4,sun.y,.70*Math.hypot(sun.x,sun.z));
    for(const b of this._batches)b.begin();
    this._queue.begin();
    let cost=0,back=0;
    for(let i=0;i<stats.active+stats.parked;i++){
      const parked=i>=stats.active;
      const state=parked?this._parked[i-stats.active]:this._place(dt,traffic.at(i),alphaSeconds,frame);
      const {style,rig,car:p,transform}=state,b=shapes[style],m=transform.elements;
      const x=m[12],y=m[13],z=m[14],c=m[0],s=-m[2];
      const visible=clip.coverage(x,y+.78,z,-2.66)>=-2.66;
      lamps?.offer(p.id,m,visible);
      const behind=!visible&&rear&&this._rear.coverage(x,y+.78,z,-2.66)>=-2.66;
      if((visible||behind)&&!(this.occupied&&p.id===this.hero)){
        const range=visible?this._center.set(x,y+.78,z).distanceTo(eye)*scale:Infinity;
        const low=this._queue.add(state,style,range,p.id===this.hero);
        if(behind){stats.rearOnly++;back+=low+(parked?2:14)}
        if(parked)stats.visibleParked++
      }
      if(visible||behind||clip.coverage(x,y,z,-3.67)>=-3.67){
        this._shadow.place(transform);
        this._shadow.write(1,(sun.x*c-sun.z*s)*inv,(sun.x*s+sun.z*c)*inv,b.track,b.axle);
        cost+=2
      }
      if(parked)continue;
      if(visible||behind||(evening>.002||abs(x)>66)&&clip.coverage(x+4*p.dx,y,z+4*p.dz,-8.52)>=-8.52){
        this._lamps.place(transform);
        this._lamps.write(1,style===2?.119:style===1?.018:0,rig.brake,rig.pitch,rig.roll);cost+=12
      }
    }
    lamps?.end(dt,this.streetWeight);
    stats.visible=list.length;
    this._queue.resolve(cost,rear||!this.occupied?back:null);
    for(let i=0;i<list.length;i++){
      const {item:state,lod}=list[i],{style,color,rig}=state;
      const detail=this._body[style*3+lod];
      if(lod===0)stats.near++;else if(lod===1)stats.mid++;else stats.far++;
      detail.place(state.transform);
      // ID bits and six spoke-filter bits above a continuous brake
      // value share the fourth paint component without another GPU stream.
      const arms=style===0?5:style===1?10:6;
      const signal=packWheelSignal(state.car.id,rig.brake,state.car.speed,shapes[style].radius,arms,dt);
      detail.write(1,color.r,color.g,color.b,signal);
      detail.write(2,rig.pitch,rig.roll,rig.wheel,rig.steer+pulse*(state.car.indicator||0))
    }
    for(const b of this._batches)b.commit(stats)
  }
  report(){
    const state=this._states.get(this.hero);
    let hero=null;
    if(state&&state.frame===this._frame){
      const {car,style,rig,transform}=state,m=transform.elements;
      hero={id:this.hero,style:shapes[style].name,x:m[12],y:m[13],z:m[14],
        frontX:m[12]+2.25*m[8],frontZ:m[14]+2.25*m[10],speed:car.speed,braking:car.braking,
        brake:rig.brake,pitch:rig.pitch,roll:rig.roll,wheel:rig.wheel,steer:rig.steer}
    }
    return {...this._stats,hero}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.group.removeFromParent();
    for(const b of this._batches)b.dispose()
    this.coat.dispose();this._parked.length=0;this._paint.dispose();this._shadow.mesh.material.dispose();this._lamps.mesh.material.dispose();
    this.group.clear();this._queue.entries.length=0;this._states.clear()
  }
}

export {coachwork as buildQuayCoachwork,shaderF as quayCoachFragment};
