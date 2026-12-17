import {
  AdditiveBlending,BufferGeometry,CircleGeometry,DoubleSide,Float32BufferAttribute,
  Group,Matrix4,Mesh,Object3D,Points,Quaternion,ShaderMaterial,Vector3
} from 'three';
import {cabinLightGLSL,deckLightGLSL} from './cabin-light.js';
import {Lighting} from './lighting.js';
import {TAU,lerp,clamp,smooth} from './math.js';
import {X,Y,Z,skin,plane,add,sub,unit,finish} from './packed-parts.js';
import {instrumentLetters as letters} from './instruments.js';
import {createFlightInstruments} from './flight-instruments.js';

const {PI,abs,sin,cos,sqrt,min,max}=Math;
const dark=finish(0x171e24,.62,.06),voidMat=finish(0x080c10,.79,0,0,.37);
const rubber=finish(0x22262a,.85,.02),chrome=finish(0xb9c6cf,.21,.89);
const alloy=finish(0x88949b,.31,.76),steel=finish(0x49555d,.33,.72);
const lightInk=finish(0xe4e9e9,.34,.15,.13);
function palette(l){
  return {
    shell:finish(l.paint,.225,.13),shade:finish(l.paint,.30,.15,0,.76),
    stripe:finish(l.stripe,.234,.29),accent:finish(l.accent,.248,.41),
    leather:finish(l.leather,.62,.02),hide:finish(l.leather,.72,.01,0,.58),
    display:finish(l.display,.27,.11,.82)
  }
}

// The canopy, cowl, sill, fairings and markings all follow the same loft.
const signs=[1,-1],half=PI*.5;
const port=finish(0xfa301c,.18,.24,.92),starboard=finish(0x24ee83,.18,.24,.92);
const lamp=finish(0xffefd7,.16,.28,1);
const stepPad=finish(0x44484a,.82,.16);
// Nose station, half breadth, sill, keel, crown.
const sections=[
  [-5.13,.052,.194,.151,.239],[-4.82,.096,.177,.080,.285],
  [-4.18,.165,.135,-.045,.326],[-3.52,.224,.103,-.126,.364],
  [-2.84,.302,.084,-.217,.423],[-2.08,.427,.081,-.328,.514],
  [-1.40,.56,.105,-.432,.651],[-1.12,.608,.121,-.456,.705],
  [-.69,.655,.14,-.477,.778],[-.13,.687,.151,-.489,.839],
  [.21,.683,.153,-.485,.831],[.52,.665,.159,-.459,.762],
  [.81,.64,.165,-.426,.628],[1,.607,.167,-.409,.502],
  [1.16,.582,.161,-.392,.409],[1.45,.535,.146,-.359,.382],
  [1.84,.496,.126,-.314,.366],[2.12,.461,.113,-.26,.347],
  [2.28,.422,.109,-.194,.325],[2.371,.38,.112,-.128,.301],
  [2.41,.349,.115,-.098,.278]
];
function slope(i,k){
  const a=sections[max(0,i-1)],b=sections[i],c=sections[min(i+1,sections.length-1)];
  const p=(b[k]-a[k])/(b[0]-a[0]),q=(c[k]-b[k])/(c[0]-b[0]);
  return a===b?q:b===c?p:p*q<=0?0:2*p*q/(p+q)
}
const slopes=sections.map((s,i)=>s.map((_,k)=>slope(i,k)));
function section(z){
  let j=0;
  while(j+2<sections.length&&sections[j+1][0]<z)j++;
  const a=sections[j],b=sections[j+1],d=b[0]-a[0],x=clamp((z-a[0])/d),y=x*x*(3-2*x);
  function sample(k){
    return lerp(a[k],b[k],y)+d*x*(1-x)*((1-x)*slopes[j][k]-x*slopes[j+1][k])
  }
  return [sample(1),sample(2),sample(3),sample(4)]
}
function base(s,z,t,d=0){
  const [w,h,b]=section(z),a=t*half;
  return [s*(w+d)*sin(a)**.92,h-(h-b+d)*cos(a)**.9,z]
}
function crown(s,z,t,d=0){
  const [w,h,,top]=section(z),a=t*half;
  return [s*(w+d)*cos(a)**.84,h+(top-h+d)*sin(a)**.89,z]
}
function body(g,glass,ink,m,registration){
  const {lean}=g,stations=[],n=lean?2:3;
  for(let i=0;i<sections.length-1;i++)
    for(let j=0;j<n;j++)stations.push(lerp(sections[i][0],sections[i+1][0],j/n));
  stations.push(2.41);
  const mid=z=>.591+.268*smooth(-.62,-4.58,z)+.124*smooth(.72,2.41,z);
  for(const s of signs){
    // A widening diagonal colour break stays on the curved skin in all views.
    const line=(mat,a,b,count)=>g.grid(mat,count,stations.length-1,(u,v,i,j)=>{
      const z=stations[j],q=mid(z),t=lerp(a(q,z),b(q,z),u);
      const p=base(s,z,t);p[3]=.81+.19*t;return p
    });
    line(m.stripe,()=>0,q=>q,lean?5:8);
    line(m.shell,q=>q,q=>q+.025,1);
    line(m.accent,q=>q+.025,(q,z)=>q+.047+.041*smooth(-2,2,z),1);
    line(m.shell,(q,z)=>q+.047+.041*smooth(-2,2,z),()=>1,lean?4:6);
    function lid(surface,mat,from,to){
      surface.grid(mat,lean?9:14,n*(to-from),(u,v,i,j)=>crown(s,stations[n*from+j],u))
    }
    lid(g,m.shell,0,6);lid(glass,lightInk,6,14);lid(g,m.shell,14,20);
    // The forward bow curls up and aft as it reaches the centreline.
    // Leave the pilots a clear view while banking toward a sunlit ridge.
    const brow=.538;
    const roof=(z,u)=>lerp(brow-.131*smooth(-.78,-1.4,z),1,u);
    const front=t=>.277+.452*(1-t*t)**3.21;
    g.grid(m.shell,lean?6:10,lean?9:17,(u,v)=>{
      const z=lerp(-1.4,front(lerp(brow,1,u)),v);
      return crown(s,z,roof(z,u),.008)
    });
    g.grid(dark,lean?5:8,lean?8:16,(u,v)=>{
      const z=lerp(-1.4,front(lerp(brow,1,u)),v);
      return crown(s,z,roof(z,u),-.018)
    });
    const rim=(mat,z0,z1,t0,t1,offset=.003)=>
      g.grid(mat,lean?6:12,2,(u,v)=>crown(s,lerp(z0,z1,v),lerp(t0,t1,u),offset));
    rim(m.shell,-1.426,-1.372,.001,1,.005);
    rim(rubber,-1.376,-1.344,.001,.414,.004);
    rim(m.shell,1.155,1.179,.001,1,.006);
    rim(rubber,1.133,1.155,.001,1,.004);
    g.trim(rubber,lean?10:18,v=>crown(s,lerp(-1.4,1.16,v),.003),.011);
    g.trim(m.shell,lean?10:18,v=>crown(s,lerp(-1.4,1.16,v),.008,.004),.008);
    const frame=(path,r,count=lean?5:9)=>{
      g.trim(rubber,count,path,r+.006);
      g.trim(m.shell,count,u=>{
        const p=path(u);p[0]+=.009*s;p[1]+=.008;return p
      },r)
    };
    frame(t=>crown(s,front(t),t),.011,lean?11:16);
    frame(t=>crown(s,lerp(-.542,-.672,t),t*brow),.033);
    frame(t=>{
      const z=lerp(-1.4,front(brow),t);
      return crown(s,z,roof(z,0))
    },.021);
    // A charcoal inner skin and rolled leather sill hide the reverse side
    // of the painted outer panels from the seated pilot and passenger.
    const liner=(v,t,d=-.032)=>base(s,lerp(-1.39,1.15,v),t,d);
    g.grid(dark,lean?3:5,lean?8:11,(u,v)=>liner(v,.46+.54*u));
    g.grid(m.hide,1,lean?9:13,(u,v)=>liner(v,.928+.055*u,-.035));
    g.trim(rubber,lean?8:11,v=>liner(v,.996,-.017),.021);
    g.trim(m.leather,lean?9:13,v=>liner(v,.93,-.038),.0025,4);
    g.trim(rubber,lean?10:17,v=>crown(s,1.144,v,-.009),.014);
    // Door shut lines, handle pocket and body access latches.
    const door=(z,t)=>base(s,z,t,.002);
    for(const z of [-.54,.729])
      g.trim(steel,7,t=>door(z+(z>0?-.066:.09)*t**3,1-.308*t),.0025,4);
    g.trim(steel,10,t=>door(lerp(-.45,.663,t),.692),.0025,4);
    const handle=base(s,-.363,.877);
    g.bulb(dark,handle,.009,.023,.09,10,5);
    g.bulb(chrome,add(handle,s*.011,.003),.009,.013,.076,10,5);
    // Conform the registration to the changing body radius rather than
    // drawing a flat sign that disappears into the curved fuselage.
    const marks=(u,v)=>{
      const z=-2.244-s*u-.13*v,y=.117+v;
      const [,h,b,t]=section(z);
      const p=y>=h?crown(s,z,Math.asin(((y-h)/(t-h))**(1/.89))/half):
        base(s,z,Math.acos(((h-y)/(h-b))**(1/.90))/half);
      return add(p,s*.005)
    };
    ink(marks,registration,0,0,.187,m.stripe);
    for(const z of [1.33,2.301]){
      g.trim(steel,lean?9:14,t=>base(s,z,t,.002),.0028,4);
      g.trim(steel,lean?9:14,t=>crown(s,z,t,.002),.0028,4)
    }
    // Cowling vents sit against the local curved flank.
    for(let j=0;j<4;j++){
      const z=1.477+j*.084;
      g.grid(voidMat,1,4,(u,v)=>base(s,z+.043*u+.035*v,.683+.211*v,.003));
      g.trim(m.shade,5,v=>base(s,z+.044+.035*v,.683+.211*v,.004),.005,5)
    }
    if(!lean){
      for(const z of [1.384,2.21])for(const t of [.72,.91]){
        const a=base(s,z,t,.002);
        g.bulb(alloy,a,.007,.013,.022,8,4)
      }
      for(const z of [-3.88,-3.12]){
        g.trim(m.shade,10,t=>base(s,z,t,.001),.002,4);
        g.trim(m.shade,10,t=>crown(s,z,t,.001),.002,4)
      }
    }
    const exhaust=[.215*s,-.30,1.56];
    g.lathe(steel,exhaust,[0,-.8,-.6],[[0,.049],[.107,.046],[.113,.049],[.12,.041]]);
    g.lathe(voidMat,exhaust,[0,-.8,-.6],[[.117,.04],[.117,.001]])
  }
  const cap=(z,surface)=>{
    const pts=[];
    for(const s of signs){
      for(let j=0;j<14;j++)pts.push(base(s,z,s>0?j/14:1-j/14));
      if(s>0)for(let j=0;j<=14;j++)pts.push(crown(s,z,j/14));
      if(s>0)for(let j=13;j>=0;j--)pts.push(crown(-s,z,j/14))
    }
    g.face(surface,pts)
  };
  cap(-5.13,m.shade);cap(2.41,m.shell);cap(-1.399,dark);cap(1.151,dark);
  const nose=plane([0,.117,2.41],X,Y);
  for(const s of signs){
    g.pad(nose,steel,.232*s,.006,.003,.149,.143,.066,.005,.002);
    g.pad(nose,voidMat,.232*s,.006,.005,.136,.125,.055);
    if(!lean)for(let j=-2;j<=2;j++)
      g.pad(nose,dark,.232*s,.005+.02*j,.006,.119-.006*j*j,.006,.002)
  }
  g.pad(nose,voidMat,0,-.159,.003,.174,.059,.026);
  for(const z of [-1.94,-2.95]){
    const h=section(z)[3];
    g.trim(alloy,4,u=>[0,h+.179*u,z-.092*u],u=>.011-.009*u);
    g.bulb(m.shell,[0,h,z],.033,.024,.094)
  }
}

// The moving rear skins use exactly the same section law as their fairings.
// Both ends of every hinge define the pivot, including sweep and dihedral.
const thickness=t=>.2969*sqrt(t)+t*(-.126+t*(-.3516+t*(.2843-.1015*t)));
const gap=.0039,hinge=.711,tip=5.27;
function foil(s,x,t,side,offset=0){
  const c=1.65-.1035*x,v=clamp((x-tip)/(5.5-tip)),end=v*v;
  const half=.70*c*thickness(t)*sqrt(1-.98*end);
  const y=-.32+.0762*x+.073*c*t*(1-t)+.014*end+side*(half+offset);
  const z=.4125-.073*x-c*t+end*(.30*t-.136);
  return [s*x,y,z,.51+.49*smooth(.428,1.047,x)]
}
function wing(g,move,m,s){
  const lean=g.lean,n=lean?14:24,name=s>0?'Port':'Starboard';
  function leading(mat,x0,x1,k){
    g.grid(mat,n,k,(u,v)=>{
      const q=2*u-1;
      return foil(s,lerp(x0,x1,v),q*q*(hinge-gap),q<0?-1:1)
    })
  }
  function trailing(b,mat,x0,x1,k,cap){
    const from=hinge+gap;
    for(const side of signs)b.grid(mat,lean?3:5,k,(u,v)=>
      foil(s,lerp(x0,x1,v),lerp(from,1,u),side));
    b.grid(steel,1,k,(u,v)=>foil(s,lerp(x0,x1,v),from,2*u-1));
    b.grid(mat,1,k,(u,v)=>foil(s,lerp(x0,x1,v),1,2*u-1));
    if(cap)for(const x of [x0,x1])b.grid(m.shade,5,1,(u,v)=>
      foil(s,x,lerp(from,1,u),2*v-1))
  }
  leading(m.shell,.374,1.10,3);
  leading(m.shell,1.10,4.523,2);
  leading(m.stripe,4.523,4.657,1);
  leading(m.shell,4.657,4.684,1);
  leading(m.accent,4.684,4.75,1);
  leading(m.shell,4.75,5.057,1);
  leading(m.stripe,5.057,tip,1);
  leading(m.stripe,tip,5.5,lean?5:10);
  g.grid(steel,1,2,(u,v)=>foil(s,lerp(.374,tip,v),hinge-gap,2*u-1));
  g.grid(m.stripe,14,1,(u,v)=>foil(s,5.5,u,2*v-1));
  trailing(g,m.shell,.374,.787,3,true);
  trailing(g,m.stripe,tip,5.5,lean?5:10,false);
  const pivot=x=>foil(s,x,hinge,0).slice(0,3);
  const flap=skin(lean),aileron=skin(lean);
  trailing(flap,m.shell,.797,2.966,2,true);
  trailing(aileron,m.shell,2.978,4.523,1,true);
  trailing(aileron,m.stripe,4.523,4.657,1,false);
  trailing(aileron,m.shell,4.657,4.684,1,false);
  trailing(aileron,m.accent,4.684,4.75,1,false);
  trailing(aileron,m.shell,4.75,5.057,1,false);
  trailing(aileron,m.stripe,5.057,tip-.008,1,true);
  move(flap,name+' flap','flap',pivot(.797),pivot(2.966),s);
  move(aileron,name+' aileron','aileron',pivot(2.978),pivot(tip-.008),1);
  for(const x of [1.01,2.682,3.148,4.966]){
    const p=foil(s,x,hinge,-1);
    g.bulb(m.shade,add(p,0,-.013),.026,.028,.106,lean?6:9,4)
  }
  const cap=foil(s,1.432,.294,1,.004);
  g.lathe(steel,cap,Y,[[-.008,.062],[0,.065],[0,.051]],lean?12:20);
  g.lathe(alloy,cap,Y,[[0,.049],[.002,.048],[.002,0]],lean?12:20);
  g.rod(steel,add(cap,-.033,.004,0),add(cap,.033,.004,0),.005);
  g.grid(stepPad,9,2,(u,v)=>foil(s,lerp(.686,.939,v),lerp(.186,.693,u),1,.003));
  if(!lean){
    for(let i=1;i<=5;i++)g.grid(rubber,1,1,(u,v)=>
      foil(s,lerp(.691,.931,v),.215+i*.075+u*.002,1,.004));
    for(const x of [1.129,2.975,4.118])
      g.trim(m.shade,12,v=>foil(s,x,.035+.661*v,1,.0005),.0015,4);
    for(const z of [.181,.518]){
      g.trim(m.shade,12,t=>foil(s,lerp(.97,4.52,t),z,1,.001),.0017,4)
    }
  }
  g.trim(m.shell,13,t=>foil(s,.63-.136*t,.045+.78*t,1,-.027),t=>.112-.04*t);
  const nav=foil(s,5.414,.122,0);
  g.bulb(steel,nav,.079,.052,.11);
  g.bulb(s>0?port:starboard,add(nav,.024*s,0,.026),.062,.046,.09);
  g.bulb(lamp,add(nav,.018*s,0,-.073),.047,.034,.044);
  const light=foil(s,1.82,.019,0);
  g.bulb(steel,light,.118,.053,.058);
  g.bulb(lamp,add(light,0,0,.025),.092,.039,.042);
  if(s>0){
    const p=foil(s,3.759,.082,-1);
    g.rod(alloy,p,add(p,0,-.152,.073),.021,.013);
    g.rod(chrome,add(p,0,-.152,.06),add(p,0,-.152,.293),.008)
  }
}
function tail(g,move,m){
  const {lean}=g,fin=skin(lean),elevator=skin(lean);
  for(const s of signs){
    const horizontal=(x,t,side)=>{
      const lead=-3.742-.277*x,axis=-4.871;
      const z=lerp(lead,axis,(t<.7?t/.7:1))-max(0,t-.7)*(1.236-.317*x);
      return [s*x,.255+side*.588*thickness(t)*(1-.24*x),z]
    };
    for(const [x0,x1,mat] of [[.031,1.515,m.shell],[1.515,1.604,m.accent],[1.604,1.85,m.stripe]]){
      const k=1;
      g.grid(mat,lean?12:20,k,(u,v)=>{
        const q=2*u-1;
        return horizontal(lerp(x0,x1,v),.696*q*q,q<0?-1:1)
      });
      for(const side of signs)elevator.grid(mat,lean?3:5,k,(u,v)=>
        horizontal(lerp(max(x0,.143),x1,v),.706+.294*u,side))
    }
    g.grid(steel,1,2,(u,v)=>horizontal(.031+1.819*v,.696,2*u-1));
    elevator.grid(steel,1,2,(u,v)=>horizontal(.143+1.707*v,.706,2*u-1));
    for(const x of [.143,1.85])elevator.grid(steel,5,1,(u,v)=>horizontal(x,.706+.294*u,2*v-1));
    g.grid(m.stripe,12,1,(u,v)=>horizontal(1.85,.696*u,2*v-1))
  }
  // The fin rises out of the tapering rear deck. The rudder hinge rakes aft.
  const hinge=y=>[0,y,-4.669-.169*y],bottom=.185,top=1.604;
  function upright(s,t,y,offset=0){
    const f=(y-bottom)/(top-bottom);
    const lead=-3.056-1.383*f-.264*sin(PI*f);
    const axis=hinge(y)[2],rear=-5.30+.038*f**3;
    const z=t<.71?lerp(lead,axis,t/.71):lerp(axis,rear,(t-.71)/.29);
    return [s*(thickness(t)*(.844-.455*f)+offset),y,z]
  }
  for(const s of signs){
    g.grid(m.stripe,lean?8:13,lean?8:12,(u,v)=>upright(s,.706*u*u,lerp(bottom,top,v)));
    fin.grid(m.stripe,5,lean?5:9,(u,v)=>upright(s,.714+.286*u,lerp(bottom,top,v)));
    // Two climbing ribbons. Their ends follow the moving rudder.
    for(const [mat,start,h] of [[m.shell,.306,.184],[m.accent,.535,.061]]){
      for(const [b,t0,t1] of [[g,.003,.706],[fin,.714,1]])
        b.grid(mat,lean?9:13,3,(u,v)=>{
          const t=lerp(t0,t1,u);
          return upright(s,t,start+.826*t+.081*sin(t*PI)+h*v,.0045)
        })
    }
    if(!lean)for(let k=0;k<3;k++){
      g.grid(m.shell,6,2,(u,v)=>upright(s,.243+u*(.29-.047*k),
        1.171+.059*k+.145*u+.03*v*(1-u*.77),.004))
    }
  }
  for(const [b,from,to] of [[g,0,.706],[fin,.714,1]]){
    b.grid(steel,1,6,(u,v)=>upright(2*u-1,b===g?to:from,lerp(bottom,top,v)));
    for(const y of [bottom,top])b.grid(m.stripe,9,1,(u,v)=>upright(2*v-1,lerp(from,to,u),y))
  }
  g.bulb(port,[0,top+.006,-4.746],.038,.036,.059);
  fin.bulb(lamp,[0,.423,-5.27],.034,.036,.03);
  move(elevator,'Elevator','elevator',[0,.255,-4.871],[1,.255,-4.871],1);
  move(fin,'Rudder','rudder',hinge(bottom),hinge(top),1)
}

function airframe(root,paint,window,marks,m,registration,lean){
  const fixed=skin(lean),glass=skin(lean),surfaces=[];
  function move(skin,name,key,from,to,sign){
    const mesh=skin.mesh(root,paint,name,from);
    const axis=new Vector3(...unit(sub(to,from)));
    surfaces.push({mesh,key,axis,sign})
  }
  body(fixed,glass,marks,m,registration);
  for(const s of signs)wing(fixed,move,m,s);
  tail(fixed,move,m);
  const hull=fixed.mesh(root,paint,'Touring airframe');
  const canopy=glass.mesh(root,window,'Laminated canopy');canopy.renderOrder=8;
  return {hull,canopy,surfaces}
}

// Wheel pairs share their geometry. The propeller becomes a translucent
// shutter at speed, keeping high RPM independent of frame rate.
const graphite=finish(0x252c31,.26,.38);
const gearLamp=finish(0xffeed9,.22,.11,.88);
const gear=[
  [0,-.83,1.81,.21],[1.42,-.785,-.36,.255],[-1.42,-.785,-.36,.255]
];
function tire(g,r){
  const n=g.lean?20:28;
  const wall=[[-.232,.414],[-.26,.604],[-.252,.844],[-.174,.962],[-.125,1]];
  const profile=g.lean?[...wall,[0,1]]:[...wall,[-.07,1],[0,.973]];
  profile.push(...profile.slice(0,-1).reverse().map(([x,y])=>[-x,y]));
  const origin=[0,0,0];
  g.lathe(rubber,origin,X,profile.map(([x,y])=>[x*r,y*r]),n);
  for(const s of [-1,1]){
    const axis=[s,0,0];
    g.lathe(alloy,origin,axis,[[.207,.445],[.258,.438],[.257,.370],
      [.219,.332],[.217,.17],[.263,.132],[.27,0]].map(([x,y])=>[r*x,r*y]),n);
    const bolt=add(origin,s*r*.233);
    for(let i=0;i<5;i++){
      const a=i*TAU/5,p=add(bolt,0,.248*r*cos(a),.248*r*sin(a));
      g.lathe(steel,p,axis,[[-.006,.010],[.004,.011],[.004,0]],6)
    }
    const p=[s*.255*r,-.819*r,.06*r];
    g.bulb(gearLamp,p,.003,.008,.008,5,3)
  }
}
function spat(g,r,m){
  // The cut-out follows the top of the tyre, leaving the bottom free to spin.
  const n=g.lean?6:11;
  for(const s of [-1,1]){
    const section=(t,a)=>{
      const q=sin(PI*t)**.52*(.69+.51*t),z=lerp(-1.61,1.218,t);
      return [s*r*.562*q*cos(a),r*(.217-.149*t+.994*q*sin(a)),r*z]
    };
    for(const [mat,a,b,k] of [[m.stripe,-.393,-.135,2],[m.accent,-.135,-.056,1],
      [m.shell,-.056,PI*.5,g.lean?4:6]])
      g.grid(mat,k,n,(u,v)=>section(v,lerp(a,b,u)));
    g.trim(steel,n,t=>section(t,-.393),.004,4)
  }
  g.lathe(chrome,[0,.143,0],Y,[[0,.039],[.328,.039]],g.lean?8:12);
  g.lathe(steel,[0,.211,0],Y,[[0,.055],[.027,.058],[.034,.046]],10)
}
function landingGear(root,base,material,m,lean){
  const wheels=[];
  for(const [i,[x,y,z,r]] of gear.entries()){
    const name=['Nose','Port','Starboard'][i],pivot=new Group();
    pivot.name=name+' axle';pivot.position.set(x,y,z);root.add(pivot);
    const hardpoint=[x,i?-.234:-.273,z];
    base.lathe(m.shell,hardpoint,Y,[[-.248,.053],[-.228,.065],[-.087,.076],[0,.099]]);
    base.lathe(steel,hardpoint,Y,[[-.259,.041],[-.252,.061],[-.228,.064]]);
    if(i){
      const offset=x>0?1:-1;
      base.rod(m.shade,add(hardpoint,0,-.156,0),[x-.328*offset,-.260,z-.058],.039,.061);
      base.bulb(m.shade,[x,-.317,z],.129,.072,.191)
    }
    if(i===2){
      const housing=wheels[1].housing.clone();housing.name=name+' spat';pivot.add(housing);
      const roll=wheels[1].roll.clone();roll.name=name+' wheel';pivot.add(roll);
      wheels.push({pivot,housing,roll,y});
    }else{
      const cover=skin(lean),hub=skin(lean);
      spat(cover,r,m);tire(hub,r);
      const housing=cover.mesh(pivot,material,name+' spat'),roll=hub.mesh(pivot,material,name+' wheel');
      wheels.push({pivot,housing,roll,y})
    }
  }
  return wheels
}

const origin=[0,.12,2.52];
function rotor(base,blade,m){
  // The hub is rotationally symmetric. Its paint remains in the fixed skin.
  base.lathe(steel,origin,Z,[[-.107,.145],[-.079,.163],[-.069,.162]],28);
  base.lathe(m.stripe,origin,Z,[[-.073,.161],[-.008,.158],[.04,.148],[.084,.126],
    [.122,.099],[.154,.068],[.173,.037],[.18,0]],blade.lean?20:32);
  base.lathe(m.accent,origin,Z,[[.002,.16],[.015,.157]],28);
  for(let i=0;i<3;i++){
    const a=TAU*i/3+.28,c=cos(a),s=sin(a);
    function profile(t,theta){
      const r=lerp(.122,.94,t),bend=.028*t-.092*t*t;
      const twist=.56-.42*t,h=cos(twist),v=sin(twist);
      const w=.047+.033*sin(t*PI)**.63-.019*t;
      const end=1-.91*smooth(.969,1,t),u=cos(theta)*w*end,z=sin(theta)*(.016-.009*t);
      const x=bend+h*u-v*z;
      return [c*x-s*r,s*x+c*r,h*z+v*u]
    }
    for(const [mat,t0,t1,k] of [[graphite,0,.849,blade.lean?6:11],[m.shell,.849,.881,1],
      [graphite,.881,.913,1],[m.accent,.913,1,4]]){
      blade.grid(mat,blade.lean?8:12,k,(u,v)=>profile(lerp(t0,t1,v),u*TAU),true)
    }
    if(!blade.lean)blade.trim(alloy,12,t=>profile(t*.844,0),.003,5)
  }
}

function arc(root,lean,accent){
  const tipPaint=new Vector3().fromArray(accent).divideScalar(255);
  tipPaint.multiply(tipPaint);
  const state=new Vector3(),material=new ShaderMaterial({
    name:'Propeller shutter',uniforms:{spin:{value:state},tipPaint:{value:tipPaint}},
    transparent:true,depthWrite:false,forceSinglePass:true,side:DoubleSide,
    vertexShader:`
    varying vec2 rotor;
    void main(){
      rotor=position.xy/.94;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`
    uniform vec3 spin,tipPaint;
    varying vec2 rotor;
    void main(){
      float r=length(rotor);
      if(r<.15)discard;
      float theta=atan(rotor.y,rotor.x)-spin.x-1.8508;
      float fan=.5+.5*cos(3.*theta-.3*r*r);
      float soft=mix(fan*fan*fan*fan,.32+.1*fan,spin.z);
      float tip=smoothstep(.907,.94,r);
      float end=1.-smoothstep(.97,1.,r);
      vec3 color=mix(vec3(.028,.039,.049),tipPaint,tip);
      float alpha=spin.y*end*soft*(.117/max(.22,r)+.109+.126*tip);
      gl_FragColor=vec4(color,alpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  });
  const mesh=new Mesh(new CircleGeometry(.94,lean?44:72),material);
  mesh.name='Propeller arc';mesh.position.fromArray(origin);mesh.renderOrder=3;root.add(mesh);
  return {mesh,state}
}
function beacons(root){
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute([
    5.477,.109,-.126,-5.477,.109,-.126, 5.442,.118,-.238,-5.442,.118,-.238,
    0,1.65,-4.746, 1.82,-.179,.313,-1.82,-.179,.313
  ],3));
  g.setAttribute('color',new Float32BufferAttribute([
    1,.03,.01, .01,1,.46, 1,1,1, 1,1,1, 1,.03,.01, 1,.88,.72, 1,.88,.72
  ],3));
  const pulse={value:new Vector3()};
  const material=new ShaderMaterial({
    name:'Lens bloom',vertexColors:true,transparent:true,depthWrite:false,
    blending:AdditiveBlending,uniforms:{pulse},
    vertexShader:`
    uniform vec3 pulse;
    varying vec3 glow;
    void main(){
      vec4 p=modelViewMatrix*vec4(position,1.);
      gl_Position=projectionMatrix*p;
      float power=abs(position.x)>5.? (color.b>.8?pulse.x:.52):position.y>1.?pulse.y:pulse.z;
      gl_PointSize=clamp(190./max(.3,-p.z),3.,25.);
      glow=color*power;
    }`,
    fragmentShader:`
    varying vec3 glow;
    void main(){
      vec2 p=gl_PointCoord*2.-1.;
      float r=dot(p,p);
      gl_FragColor=vec4(glow,exp(-r*6.)*.73);
      #include <colorspace_fragment>
    }`
  });
  const points=new Points(g,material);points.name='Navigation lights';points.renderOrder=9;
  root.add(points);return pulse.value
}

function runningGear(root,paint,bladePaint,m,lean){
  const base=skin(lean),blade=skin(lean);
  const wheels=landingGear(root,base,paint,m,lean);
  rotor(base,blade,m);
  const fixed=base.mesh(root,paint,'Struts and spinner');
  const shaft=blade.mesh(root,bladePaint,'Variable pitch propeller');
  shaft.position.fromArray(origin);shaft.renderOrder=4;
  const blur=arc(root,lean,m.accent),lights=beacons(root);
  let wear=-1;
  function update(p,damage){
    for(let i=0;i<3;i++){
      const wheel=wheels[i],s=p.wheels?.[i];
      wheel.pivot.position.y=wheel.y+clamp(s?.compression??0,-.105,.125);
      wheel.pivot.rotation.y=s?.steer??0;
      wheel.roll.rotation.x=s?.spin??0;
      if(wear!==damage){
        wheel.housing.rotation.z=(i===1?-.113:.086)*damage;
        wheel.housing.rotation.x=(i===0?-.134:.061)*damage
      }
    }
    wear=damage;
    const rpm=p.rpm??0,angle=p.propeller??0,time=p.time??0;
    shaft.rotation.z=angle;
    const fade=smooth(130,690,rpm);
    // The flight atmosphere resolves against depth after the colour pass.
    // Parked blades occlude it. The moving shutter must remain transmissive.
    bladePaint.depthWrite=fade===0;
    bladePaint.uniforms.saltFactors.value[3]=1-fade;
    shaft.visible=fade<1;blur.mesh.visible=fade>0;
    blur.state.set(angle,fade,smooth(430,1260,rpm));
    const tick=time%1.21;
    lights.set(tick<.037||tick>.121&&tick<.161?1.7:0,
      .16+max(0,sin(time*4.86))**9,rpm>60&&(p.agl??0)<120?.73:0)
  }
  return {wheels,shaft,blur,fixed,update}
}

function legends(light,lean,board){
  const glyph=board.atlas,inside=skin(lean,true),outside=skin(lean,true);
  const inkMaterial=light.surface({
    name:'Enamel lettering',packed:true,vertexColors:true,side:DoubleSide,
    transparent:true,depthWrite:false,shadow:false,probes:false,lamp:false,wet:false,
    uniforms:{symbols:{value:glyph}},deform:'tint*=tint;',
    fragmentHeader:'uniform sampler2D symbols;',
    paint:'alpha=texture2D(symbols,uv0).r; if(alpha<.03)discard;',
    shade:'if(vPbr.z>.3)color+=base*.85;'
  });
  function letterbank(bank,rows=1){
    return function ink(f,str,x,y,h,m=lightInk,z=0){
      const advance=.69*h;
      for(let j=0;j<str.length;j++){
        const id=letters.indexOf(str[j]);
        if(id===-1)continue;
        bank.grid(m,1,rows,(u,v)=>{
          const p=f(x+advance*(j-.5*(str.length-1))+(u-.5)*.8*h,y+(v-.5)*1.12*h,z);
          p[4]=(id%8+u)/8;p[5]=((id>>3)+v)/6;
          return p
        })
      }
    }
  }
  function build(root,cabin){
    const labels=outside.mesh(root,inkMaterial,'Tail number');labels.renderOrder=5;
    const legends=inside.mesh(cabin,inkMaterial,'Console legends');legends.renderOrder=6;
    board.mount(cabin)
  }
  return {ink:letterbank(inside),marks:letterbank(outside,5),screen:board.screen,build,update:board.update}
}

// The tilted backing, legends and screens share this frame.
const toward=[-1,0,0];
const normal=[0,sin(.126),-cos(.126)];
const panel=plane([0,.222,.944],toward,[0,cos(.126),sin(.126)],normal);
const suede=finish(0x222830,.87,.04),dash=finish(0x393e43,.56,.25);
const bezel=finish(0x171c21,.42,.18),edge=finish(0x626568,.43,.45);
const backlit=finish(0xdfebed,.39,.09,.75),flax=finish(0xe6b68c,.72,.03);
const danger=finish(0xe3472f,.37,.09),amber=finish(0xffb042,.4,.06,.65);
const blue=finish(0x207fc4,.4,.25),belt=finish(0x272525,.9,.03);
const dial=(g,m,x,y,z,r,d,n=12)=>g.lathe(m,panel(x,y,z),normal,[[0,r],[d,r],[d,0]],n);
function knob(g,x,y,r){
  const at=panel(x,y,.031);
  g.lathe(chrome,at,normal,[[0,r],[.005,r],[.006,.84*r]],12);
  g.lathe(rubber,at,normal,[[.005,.84*r],[.02,r],[.022,r*.76],[.022,0]],g.lean?9:14);
  g.rod(lightInk,panel(x,y+.002,.0534),panel(x,y+.81*r,.0534),.00092,.00092,4)
}

function faceplate(g,m,inst){
  const {ink,screen}=inst;
  g.pad(panel,dash,0,-.03,.002,1.124,.35,.08,.052,.008,6);
  g.pad(panel,edge,-.015,.104,.004,1.022,.003,.001);
  for(const s of signs){
    const j=s===1?0:1,c=s===1?-.264:.198,w=.304,h=.188;
    const top=.017;
    g.pad(panel,steel,c,top,.009,w+.071,h+.083,.014,.009,.003);
    g.pad(panel,bezel,c,top,.024,w+.068,h+.079,.013,.017,.004);
    g.pad(panel,edge,c,top,.026,w+.01,h+.01,.006,.003,.002);
    g.pad(panel,voidMat,c,top,.027,w+.006,h+.006,.004);
    screen(panel,j,c,top,.028,w,h);
    for(const dir of signs){
      const x=c+dir*(w+.034)*.5;
      for(let i=0;i<5;i++){
        const y=.097-.033*i;
        g.pad(panel,dark,x,y,.031,.019,.021,.003,.008,.001,1);
        g.pad(panel,edge,x,y-.009,.0315,.014,.001,0)
      }
      knob(g,x,-.094,.0132)
    }
    const names=j?['GPS','PLAN','NRST','RNG','NAV','HOME']:['HDG','ALT','V/S','OBS','BARO','MENU'];
    for(let i=0;i<names.length;i++){
      const x=c+.0464*(i-2.5);
      g.pad(panel,dark,x,-.096,.031,.038,.018,.003,.007,.0015,1);
      ink(panel,names[i],x,-.096,.0086,lightInk,.032)
    }
    if(j){
      ink(panel,'RPM',c+.018,.099,.011,backlit,.029);
      ink(panel,'NAV',c-.117,.099,.011,m.display,.029);
      ink(panel,'PWR   FLP',c-.112,-.065,.009,backlit,.029);
      ink(panel,'GS',c+.059,-.065,.011,m.display,.029)
    }else{
      ink(panel,'KTS',c-.124,.099,.011,backlit,.029);
      ink(panel,'FT',c+.124,.099,.011,backlit,.029);
      ink(panel,'TAS',c-.125,-.065,.011,backlit,.029);
      ink(panel,'FPM',c+.058,-.065,.01,m.display,.029)
    }
    for(const v of [-1,1])for(const u of [-1,1])
      dial(g,alloy,c+u*.175,top+v*.122,.024,.0028,.001,6)
  }
  // Independent standby tachometer above a recessed radio stack.
  const x=-.032,y=.079;
  g.lathe(steel,panel(x,y,.005),normal,
    [[0,.047],[.012,.048],[.018,.046],[.021,.044],[.021,.040],[.017,.039]],g.lean?28:44);
  dial(g,voidMat,x,y,.005,.041,.013,32);
  screen(panel,2,x,y,.024,.082,.082);
  ink(panel,'RPM',x,y+.013,.008,backlit,.025);
  g.pad(panel,bezel,x,-.024,.019,.082,.109,.007,.016,.003);
  for(let i=0;i<2;i++){
    const cy=-.049+.051*i;
    g.pad(panel,voidMat,x,cy,.021,.072,.036,.003);
    ink(panel,i?'COM':'NAV',x-.016,cy+.009,.008,lightInk,.022);
    ink(panel,i?'121.85':'113.70',x,cy-.006,.013,m.display,.022)
  }
  for(const s of signs){
    knob(g,x+.022*s,-.097,.013);
    const u=s*.505;
    g.lathe(alloy,panel(u,-.04,.003),normal,
      [[0,.037],[.012,.041],[.016,.039],[.017,.034]],g.lean?14:23);
    dial(g,voidMat,u,-.04,.005,.034,.009,16);
    for(let i=-2;i<=2;i++)
      g.pad(panel,steel,u,-.04+.012*i,.022,.061-.006*i*i,.005,.001,.005,0,1)
  }
  for(let i=0;i<5;i++){
    const y=.013+i*.021;
    dial(g,chrome,-.49,y,.003,.007,.003,8);
    dial(g,i===1?amber:i===3?danger:m.display,-.49,y,.006,.004,.003,8);
    ink(panel,['ALT','OIL','BAT','PIT','NAV'][i],-.515,y,.008,lightInk,.008)
  }
  for(let row=0;row<2;row++)for(let i=0;i<6;i++){
    const x=.418+.052*row,y=.011+.017*i;
    dial(g,edge,x,y,.003,.007,.003,8);
    dial(g,rubber,x,y,.005,.005,.007,7)
  }
  for(let i=0;i<12;i++){
    const x=-.396+i*.061;
    g.pad(panel,bezel,x,-.155,.017,.047,.044,.004,.018,.002,1);
    g.pad(panel,i===1?danger:dark,x,-.15,.023,.028,.021,.003,.008,.001,1);
    g.pad(panel,i<3?amber:m.display,x,-.143,.024,.014,.002,0);
    if(!g.lean)ink(panel,['MASTER','BATT','AVION','FUEL','PITOT','LAND','TAXI','NAV','STROBE','CABIN','DEFOG','PANEL'][i],
      x,-.17,.0071,lightInk,.02)
  }
}

function liner(g,m){
  // The glare shield is slightly concave in plan so its padded lip stays
  // clear of the lower part of the windscreen, even from the side seat.
  function hood(q,t){
    const span=lerp(.569,.386,t),x=q*span;
    return [x,.412-.058*q**4-.07*t,.805+.065*q*q+.324*t]
  }
  g.grid(suede,g.lean?15:24,4,(u,v)=>hood(2*u-1,v));
  g.grid(dark,g.lean?15:24,2,(u,v)=>add(hood(2*u-1,0),0,-.029*v,.057*v));
  g.trim(rubber,22,u=>hood(2*u-1,0),.012,8);
  g.trim(m.hide,22,u=>add(hood(2*u-1,0),0,-.004,-.011),.0025,5);
  const base=plane([0,-.315,0],X,Z);
  g.pad(base,dark,0,-.123,0,.748,2.019,.055,.022);
  for(const s of signs){
    const side=(u,y,d)=>[s*(.603+.24*y-.025*abs(u)-d),y,s*u];
    g.pad(side,dark,0,-.036,.01,1.33,.304,.062,.015,.006);
    g.pad(side,m.hide,-.04,-.061,.014,.695,.112,.033,.007,.004);
    g.pad(side,dark,-.1,-.005,.054,.525,.046,.011,.05,.006);
    g.pad(side,alloy,.089,.056,.028,.138,.022,.009,.011,.003);
    g.tube(steel,[[s*.59,.06,-.22],[s*.564,.011,-.18],[s*.564,.014,-.015],[s*.59,.057,.024]],.009)
  }
  g.pad(panel,dark,0,-.081,-.001,1.08,.409,.081,.099,.006,5);
  g.pad(panel,bezel,0,-.337,-.016,.224,.30,.047,.096,.008);
  for(const x of [-.282,.282]){
    for(const d of signs){
      const pedal=x+.068*d;
      g.rod(steel,[pedal,-.304,.79],[pedal,-.162,.792],.018);
      g.pad(panel,dark,pedal,-.431,.115,.101,.117,.01,.023,.003);
      for(let j=0;j<4;j++)g.pad(panel,alloy,pedal,-.459+j*.024,.117,.076,.008,.002)
    }
  }
  // Central throttle console and cup recess behind the quadrant.
  const console=plane([0,-.089,.284],toward,Z,Y);
  g.pad(console,bezel,0,0,0,.148,.87,.048,.224,.011);
  g.pad(console,steel,0,.173,.006,.121,.297,.013,.006,.002);
  for(const x of [-.035,0,.035])g.pad(console,voidMat,x,.175,.007,.016,.246,.007);
  g.lathe(chrome,[0,-.088,.097],Y,[[0,.047],[.009,.047],[.01,.04]],18);
  g.lathe(voidMat,[0,-.082,.097],Y,[[0,.041],[0,0]],18)
}

function seats(g,m){
  for(const s of signs)for(const rear of [false,true]){
    const x=s*(rear?.216:.278),y=rear?-.229:-.198,z=rear?-.802:-.033;
    const width=rear?.369:.403,k=rear?2:3;
    const frame=plane([x,y,z],X,[0,.98,-.198],[0,.198,.98]);
    const base=plane([x,y,.165+z],X,Z,Y);
    g.pad(base,m.leather,0,0,0,width,.47,.091,.119,.025,k);
    g.pad(frame,m.hide,0,.262,.015,width,.573,.085,.084,.026,k);
    g.pad(frame,m.leather,0,.284,.042,width*.716,.491,.072,.047,.019,k);
    for(const side of signs){
      g.pad(frame,m.leather,side*width*.409,.261,.064,width*.18,.473,.041,.068,.025,k);
      if(!rear){
        const p=frame(.083*side,.59,0);
        g.rod(chrome,frame(.083*side,.504,0),p,.008);
        if(!g.lean)g.trim(flax,4,t=>frame(side*width*.326,.105+t*.31,.049),.0014,4)
      }
    }
    for(let i=0;i<4;i++)g.pad(frame,m.hide,0,.087+.105*i,.043,width*.54,.004,.001);
    g.pad(frame,m.leather,0,.627,.041,width*.61,.18,.064,.135,.036,k);
    if(!rear){
      const a=frame(-s*.212,.002,.087),b=frame(s*.188,.482,.065);
      g.grid(belt,1,7,(u,v)=>add(a,(b[0]-a[0])*v+.046*(u-.5),
        (b[1]-a[1])*v,(b[2]-a[2])*v));
      g.pad(frame,alloy,-s*.192,.021,.095,.044,.044,.008,.019,.003)
    }
  }
}

// From the chase camera the occupant is mostly a silhouette under tinted
// glass. The angular brow, headset, shoulder belt and arms read at a distance.
function occupant(g){
  const skinTone=finish(0xb57b59,.56,.05,0,.72),hair=finish(0x392b24,.85);
  const jacket=finish(0x263744,.73,.02),visor=finish(0x151f26,.16,.29);
  const x=.31,z=.205,neck=[x,.431,z-.044];
  g.bulb(jacket,[x,.228,.119],.206,.259,.129);
  g.bulb(jacket,[x,.363,.149],.239,.097,.117);
  g.rod(skinTone,[x,.404,.152],[x,.542,.184],.068);
  const section=[
    [.476,.041,.046,.017],[.512,.071,.084,.013],[.559,.081,.099,0],
    [.608,.088,.108,-.009],[.656,.083,.101,-.019],[.692,.061,.079,-.027],
    [.713,.009,.009,-.026]
  ];
  g.grid(skinTone,g.lean?12:20,section.length-1,(u,v,i,j)=>{
    const [y,a,b,k]=section[j],t=u*TAU;
    return [x+a*sin(t),y,z+k+b*cos(t)]
  },true);
  g.bulb(hair,[x,.647,z-.047],.093,.079,.102);
  g.bulb(skinTone,[x,.559,z+.091],.016,.031,.023,7,5);
  for(const s of signs){
    g.bulb(visor,[x+s*.037,.591,z+.085],.043,.026,.015);
    g.bulb(steel,[x+s*.092,.571,z-.025],.035,.058,.052);
    g.bulb(rubber,[x+s*.096,.572,z-.024],.034,.053,.044);
    const a=add(neck,s*.197,-.074),b=add(neck,s*.204,-.249,.121);
    const c=[x+s*.036,.058,.525];
    g.rod(jacket,a,b,.065,.052);
    g.bulb(jacket,b,.053,.061,.059);
    g.rod(jacket,b,c,.054,.042);
    g.bulb(skinTone,c,.041,.042,.064)
  }
  g.trim(dark,15,t=>[x-.108*cos(t*PI),.578+.16*sin(t*PI),z-.036],.015,6);
  g.tube(steel,[[x-.122,.578,z-.032],[x-.101,.521,z+.05],[x-.032,.535,z+.115]],.005);
  g.bulb(dark,[x-.02,.535,z+.115],.022,.014,.014);
  g.grid(belt,1,7,(u,v)=>[x+.172-.347*v+(u-.5)*.043,.425-.37*v,.228+.051*sin(v*PI)])
}

function controls(root,paint,m,lean){
  const sticks=skin(lean),throttle=skin(lean);
  const a=[.305,-.243,.562],b=add(a,0,.22,-.016);
  sticks.rod(steel,a,b,.018,.014);
  sticks.lathe(rubber,a,Y,[[0,.047],[.023,.047],[.034,.033],[.04,.046],[.055,.019]]);
  sticks.rod(bezel,b,add(b,0,.112,-.023),.024,.029);
  sticks.bulb(bezel,add(b,0,.12,-.018),.043,.036,.034);
  sticks.bulb(danger,add(b,.018,.131,-.046),.014,.011,.008,8,5);
  sticks.bulb(alloy,add(b,-.014,.127,-.048),.011,.008,.007,8,5);
  const stick=sticks.mesh(root,paint,'Control column',a);
  const o=[0,-.139,.471];
  for(let i=0;i<3;i++){
    const p=add(o,.035*(1-i),0,0),q=add(p,0,.16,.018-.021*i);
    throttle.rod(chrome,p,q,.007,.006);
    throttle.lathe([dark,blue,danger][i],q,X,[[-.016,0],[-.016,.021],[.015,.021],[.015,0]],10)
  }
  const lever=throttle.mesh(root,paint,'Power levers',o);
  return {stick,lever}
}

function flightDeck(root,paint,m,inst,lean){
  const cabin=new Group();cabin.name='Flight deck';root.add(cabin);
  const cockpit=new Object3D();
  cockpit.name='Pilot eye';cockpit.position.set(.31,.59,.22);
  cockpit.rotation.set(-.073,PI,0,'YXZ');root.add(cockpit);
  const trim=skin(lean),deck=skin(lean),person=skin(lean);
  liner(trim,m);seats(trim,m);faceplate(deck,m,inst);occupant(person);
  trim.mesh(root,paint,'Glare shield and cabin');
  // The roof, pilot and glare shield cast shadows. Millimetre-sized
  // switches, levers and knobs only receive them at this atlas resolution.
  deck.mesh(cabin,paint,'Avionics housings').castShadow=false;
  const pilot=person.mesh(root,paint,'Pilot with headset');
  inst.build(root,cabin);
  const updateInstruments=inst.update;
  const {stick,lever}=controls(cabin,paint,m,lean);
  stick.castShadow=lever.castShadow=false;
  function setCockpit(active){
    cabin.visible=!!active;pilot.visible=!active
  }
  function update(p){
    stick.rotation.x=-.69*(p.elevator??0);
    stick.rotation.z=-.49*(p.aileron??0);
    lever.rotation.x=lerp(-.36,.41,clamp(p.throttle??0));
    updateInstruments(p)
  }
  setCockpit(false);
  return {cabin,cockpit,pilot,setCockpit,update}
}

const defaults={
  paint:'#f5f2e9',stripe:'#16465b',accent:'#dd7b36',leather:'#a05c37',
  display:'#64ead4',registration:'SLT-04'
};
function colours(input){
  const l={...defaults,...input};
  for(const [k,v] of Object.entries(l)){
    const pattern=k==='registration'?/^[0-9A-Z-]{3,7}$/:/^#[0-9a-f]{6}$/i;
    if(!Object.hasOwn(defaults,k)||typeof v!=='string'||!pattern.test(v))
      throw RangeError('Invalid aircraft livery.'+k)
  }
  return l
}

// The glossy top layer gets a narrow solar lobe and a grazing reflection.
// On the forward wing approximate occlusion by the cabin when no sun map
// exists. The shade follows solar incidence and the *actual* aircraft pose.
const lacquer=`
if(metal>.085&&metal<.52&&rough<.341){
  float polish=.32+.68*(1.-rough);
  float edge=.046+.57*pow5(1.-nv);
  float sun=pow(nh,540.)*nl*shadow;
  color=color*(1.-.33*edge)+polish*(reflection*edge*.73+saltEnergy*sun*.39);
}`;
const wingShade=`
if(metal>.085&&metal<.53&&rough<.35){
  vec3 p=(localPlane*vec4(P,1.)).xyz;
  if(abs(p.x)>.61&&abs(p.z+.4)<.93&&abs(p.y+.32-.0762*abs(p.x))<.145){
    vec3 r=vec3(1.47,1.59,.48);
    vec3 d=localSun*r,o=(p-vec3(0.,.144,.105))*r;
    float t=max(0.,-dot(o,d)/max(.001,dot(d,d)));
    float cover=1.-smoothstep(.76,1.06,length(o+d*t));
    color-=direct*ao*(.82*cover);
  }
}`;
// A hard landing scours the belly and the wheel covers first. Sampling the
// existing light noise in airframe space keeps streaks attached through turns.
const abrasion=`
if(scuff>.001&&rough<.38&&metal<.54){
  vec3 hit=(localPlane*vec4(P,1.)).xyz;
  float low=1.-smoothstep(-.53,-.126,hit.y);
  float tip=smoothstep(4.54,5.51,abs(hit.x));
  float exposed=max(low,tip*.88);
  vec2 grain=vec2(hit.x+.83*hit.y,hit.z+.21*hit.y);
  float wear=noiseAt(grain*vec2(.51,.037))*.54+noiseAt(grain*vec2(.126,.012))*.46;
  float scar=exposed*smoothstep(.92-.68*scuff,1.08-.54*scuff,wear);
  base=mix(base,vec3(.11,.094,.079)+.32*smoothstep(.61,.8,wear),scar);
  metal=mix(metal,.64,scar);
  rough=mix(rough,.58,scar);
}
`;
function coatings(light,lean,board){
  const inside={value:0},display=board.material.uniforms;
  const analytic=!lean&&!light.shadow;
  const localSun={value:new Vector3()},localPlane={value:new Matrix4()},scuff={value:0};
  const base={packed:true,side:DoubleSide,vertexColors:true,lamp:false,
    probes:false,deform:'tint*=tint;',reflection:1.21};
  const paint=light.surface({...base,name:'Touring enamel and interior',
    uniforms:{localSun,localPlane,scuff,saltInCabin:inside,deckDisplay:display.accent},soft:lean?false:'pcf',paint:abrasion,
    fragmentHeader:cabinLightGLSL+'uniform vec3 localSun,deckDisplay; uniform mat4 localPlane; uniform float scuff,saltInCabin;',
    shade:lacquer+(analytic?wingShade:'')+deckLightGLSL});
  const blade=light.surface({...base,name:'Carbon laminate',transparent:true,shadow:false,depthWrite:false});
  const canopy=light.glass({
    name:'Smoked acrylic',tint:0x355765,opacity:.242,edge:.61,roughness:.114,
    side:DoubleSide,lamp:false,uniforms:{inside},fragmentHeader:'uniform float inside;',
    shade:`
      color=mix(color,reflection,.24);
      alpha=mix(min(.91,alpha),.018+.056*rim+.031*refl,inside);
    `
  });
  const inv=new Quaternion();
  function orient(root,damage){
    scuff.value=damage;
    if(analytic||damage>0||inside.value){
      inv.copy(root.quaternion).invert();
      localSun.value.copy(light.uniforms.saltSun.value).applyQuaternion(inv);
      if(inside.value){
        const e=light.uniforms.saltEnergy.value,s=localSun.value;
        display.cabinSun.value.set(s.x,s.y,s.z,clamp((.21*e.r+.72*e.g+.07*e.b)*.26))
      }
      localPlane.value.compose(root.position,root.quaternion,root.scale).invert()
    }
  }
  return {paint,blade,canopy,inside,orient}
}

/** A caller-owned, metre-scale visual for Aircraft.sample(). The root origin
 * is the centre of gravity. +Z points forward and +X toward the port wing.
 * The pilot mount already points a Three camera along +Z. */
export function createAircraftModel({
  environment,light,lean=false,livery,terrainHeight,seaLevel,waypoints=[],runway={},atlas,routeMap
}={}){
  const design=colours(livery);
  const board=createFlightInstruments({lean,accent:design.display,terrainHeight,seaLevel,waypoints,runway,atlas,routeMap});
  const own=!light;
  light??=new Lighting({environment,direction:[-.47,.235,.86],haze:.00008});
  const root=new Group();
  root.name=design.registration+' \u00b7 Touring aircraft';root.userData.noBake=true;
  const m=palette(design),finish=coatings(light,lean,board);
  const dials=legends(light,lean,board);
  const air=airframe(root,finish.paint,finish.canopy,dials.marks,m,design.registration,lean);
  const gear=runningGear(root,finish.paint,finish.blade,m,lean);
  const deck=flightDeck(root,finish.paint,m,dials,lean);
  const geometries=new Set(),materials=new Set();
  let stopped=false,triangles=0,bytes=0;
  root.traverse(n=>{
    if(!n.geometry)return;
    const g=n.geometry;
    if(n.isMesh)triangles+=(g.index?.count??g.attributes.position.count)/3;
    if(!geometries.has(g)){
      bytes+=g.index?.array.byteLength??0;
      for(const a of Object.values(g.attributes))bytes+=a.array.byteLength;
      geometries.add(g)
    }
    materials.add(n.material)
  });
  const stats={triangles,geometryBytes:bytes,geometries:geometries.size,materials:materials.size};
  function setCockpit(active){
    if(stopped)return;
    const entering=active&&finish.inside.value===0;
    finish.inside.value=active?1:0;
    if(entering)finish.orient(root,finish.paint.uniforms.scuff.value);
    deck.setCockpit(active);
    for(const w of gear.wheels)w.pivot.visible=!active
  }
  function update(p){
    if(stopped)return;
    const orient=p.qw!==undefined||p.qx!==undefined||p.qy!==undefined||p.qz!==undefined;
    const norm=orient?p.qx*p.qx+p.qy*p.qy+p.qz*p.qz+p.qw*p.qw:1;
    if(!Number.isFinite((p.x??0)+(p.y??0)+(p.z??0)+(p.damage??0))||
       !Number.isFinite((p.yaw??0)+(p.pitch??0)+(p.roll??0))||
       !Number.isFinite(norm)||Math.abs(1-norm)>.0001)
      throw RangeError('Invalid aircraft pose');
    root.position.set(p.x??0,p.y??0,p.z??0);
    if(orient)root.quaternion.set(p.qx,p.qy,p.qz,p.qw);
    else root.rotation.set(p.pitch??0,p.yaw??0,p.roll??0,'YXZ');
    const damage=Math.min(1,Math.max(0,p.damage??0));
    finish.orient(root,damage);
    for(const surface of air.surfaces)
      surface.mesh.quaternion.setFromAxisAngle(surface.axis,surface.sign*(p[surface.key]??0));
    gear.update(p,damage);deck.update(p)
  }
  function dispose(){
    if(stopped)return;
    stopped=true;root.removeFromParent();
    for(const g of geometries)if(g!==board.mesh.geometry)g.dispose();
    for(const m of materials)if(m!==board.material)m.dispose();
    board.dispose();
    if(own)light.dispose()
  }
  update({});
  return {root,cockpit:deck.cockpit,hull:air.hull,canopy:air.canopy,
    surfaces:air.surfaces,wheels:gear.wheels,propeller:gear.shaft,stats,instruments:board,
    update,setCockpit,dispose}
}
