import {segmentDigit,setDriveReadout} from '../engine/instruments.js';
import {Shell,finish,profile,clamp,tau,DIGIT,SHIFT,LED} from './formula-car-shape.js';
import {word,crest} from './formula-car-type.js';

// The visor follows the very same horizontal sections as the helmet shell.
// Station coordinates are height, longitudinal offset and two radii.
const helmet=[
  [-.136,.018,.112,.129],[-.116,.016,.131,.163],[-.069,.018,.143,.168],
  [-.026,.007,.151,.169],[.045,.002,.148,.162],[.091,-.008,.129,.143],
  [.131,-.016,.091,.102],[.153,-.019,.044,.052],[.158,-.021,.001,.002]
];
function dome(a,t,offset=0){
  const [y,z,w,d]=profile(helmet,t);
  return [Math.sin(a)*(w+offset),y+offset*(t-.23),z+Math.cos(a)*(d+offset)]
}
export function makeHelmet(p,l){
  const b=new Shell();
  b.grid(p.cap,36,22,(u,v)=>dome(tau*u,v),true);
  // Arc and jaw seals, copper mirror and tear-off strip.
  b.grid(p.gloss,40,7,(u,v)=>dome((u-.5)*3.78,.299+.247*v,.004));
  b.grid(p.visor,44,9,(u,v)=>{
    const a=(u-.5)*3.46;
    return dome(a,.321+.192*v+.021*Math.sin(a)**2,.009)
  });
  b.grid(p.dark,34,1,(u,v)=>dome((u-.5)*3.65,.528+.015*v,.0105));
  b.grid(p.paint,36,3,(u,v)=>dome((u-.5)*tau,.063+.087*v+.119*Math.sin(u*Math.PI)**2,.004),true);
  b.grid(p.ink,36,1,(u,v)=>dome((u-.5)*tau,.163+.017*v+.119*Math.sin(u*Math.PI)**2,.004),true);
  b.grid(p.coal,32,2,(u,v)=>dome(u*tau,.066*v,.003),true);
  b.grid(p.paint,36,3,(u,v)=>dome((u-.5)*tau,.542+.087*v,.0035),true);
  word(b,p.ink,'LUME',(u,v)=>dome((u-.5)*1.31,.555+v*.061,.007),1.25,.12,2.4,3);
  for(const s of [-1,1]){
    b.grid(p.edge,9,10,(u,v)=>dome(s*(.55+1.23*v+.35*u),.614+v*.284,.0025));
    b.grid(p.ink,3,10,(u,v)=>dome(s*(.91+1.23*v+.07*u),.614+v*.284,.0035));
    b.grid(p.seal,4,1,(u,v)=>dome(s*(.16+.26*u),.21+.034*v+.029*u,.006));
    b.side=s;
    b.lathe(p.dark,[0,.004,-.027],0,[[.146,.034],[.158,.032],[.162,.014]],16);
    b.rod(p.bright,[.158,.004,-.027],[.165,.004,-.027],.012,.011,7,true);
    b.rod(p.seal,[.163,.004,-.027],[.166,.004,-.027],.005,.005,6,true);
    b.tube(p.coal,[[.103,-.063,.13],[.141,-.035,.069],[.151,-.025,.007]],.0033,5,2);
    b.side=1
  }
  word(b,p.ink,String(l.number),(u,v)=>dome(Math.PI+(u-.5)*.96,.321+v*.166,.0045),1.59,.18,2.5,4);
  b.lathe(p.cloth,[0,0,0],1,[[-.227,.092],[-.161,.11],[-.109,.104]],16);
  return b.build('Driver / copper visor')
}

function halo(b,p){
  // The driver can see under the overhead rail. A narrow central web is
  // viewed edge-on in the seat. The rear anchors terminate in the tub.
  const path=[
    [-.283,.737,-.117],[-.288,.811,-.11],[-.265,.977,-.119],[-.254,1.109,-.089],
    [-.248,1.132,.093],[-.209,1.126,.336],[-.146,1.119,.508],[-.082,1.105,.601],
    [0,1.102,.635],[.082,1.105,.601],[.146,1.119,.508],[.209,1.126,.336],
    [.248,1.132,.093],[.254,1.109,-.089],[.265,.977,-.119],[.288,.811,-.11],[.283,.737,-.117]
  ];
  b.tube(p.coal,path,t=>.021+.012*Math.max(0,1-7*Math.min(t,1-t)),10,3);
  b.tube(p.edge,path.slice(3,14).map(([x,y,z])=>[x,y+.018,z]),.005,6,3);
  const blade=[[.622,.701],[.569,1.069],[.564,1.097],[.638,1.104],[.653,1.088],[.711,.714]];
  b.plate(p.rib,blade,(z,y,d)=>[d-.009,y,z],.018,p.coal);
  b.rod(p.coal,[0,.698,.67],[0,.733,.664],.038,.023,12,true);
  b.rod(p.black,[0,1.093,.622],[0,1.11,.621],.026,.025,9,true);
  for(const s of [-1,1]){
    b.rod(p.rib,[s*.284,.736,-.117],[s*.288,.799,-.112],.053,.031,11,true);
    b.rod(p.nickel,[s*.34,.735,-.127],[s*.34,.759,-.127],.01,.01,7,true)
  }
}
function mirrors(b,p,s){
  b.side=s;
  // Raked glass and a raised rim on a two-point carbon bracket.
  b.rod(p.coal,[.328,.591,.539],[.489,.748,.636],.022,.011,8);
  b.rod(p.dark,[.331,.651,.432],[.435,.745,.635],.012,.009,7);
  const shape=[[-.088,-.018],[-.069,-.034],[.066,-.034],[.089,-.025],
    [.098,.007],[.087,.031],[.044,.039],[-.068,.039],[-.086,.027]];
  const place=(x,y,d)=>[.481+x,.776+y,.61-.34*x+.143*y+d];
  b.plate(p.black,shape,place,.039,p.coal);
  b.plate(p.edge,shape,(x,y,d)=>place(x,y,.037+d),.016,p.edge);
  // A convex glass surface broadens the field of the reflected horizon.
  b.grid(p.mirror,12,8,(u,v)=>{
    const a=2*u-1,c=2*v-1,span=.082-.009*c**6;
    return place(.005+a*span,.002+c*.028,-.0103+.005*a*a+.002*c*c)
  });
  crest(b,p.ink,(u,v)=>place((u-.5)*.067*s,(v-.5)*.036,.055));
  b.side=1
}

// Fixed parts can be merged into the body batch.
export function cabin(b,p){
  halo(b,p);mirrors(b,p,1);mirrors(b,p,-1);
  // Head support, collar and torso inside the hollow tub.
  b.loft(p.cloth,[[-.225,0,.681,.173,.166],[-.091,0,.653,.238,.15],
    [.063,0,.57,.204,.137],[.121,0,.492,.151,.064]],16,2);
  b.loft(p.coal,[[-.274,0,.735,.216,.157],[-.208,0,.743,.212,.157],[-.148,0,.724,.179,.093]],16,2);
  b.rod(p.coal,[0,.644,.709],[0,.794,.439],.043,.026,14,true);
  b.rod(p.rim,[0,.753,.515],[0,.797,.431],.034,.036,12);
  for(const s of [-1,1]){
    b.side=s;
    b.sphere(p.sleeve,[.172,.683,-.045],[.078,.075,.123],13,6);
    b.tube(p.suit,[[.106,.812,-.122],[.135,.743,.006],[.101,.56,.154]],.026,7,3);
    b.rod(p.rib,[.156,.708,.567],[.295,.633,.262],.013,.018,8);
    b.rod(p.nickel,[.233,.684,.378],[.227,.703,.369],.009,.012,8,true);
    b.side=1
  }
}

const lcd=finish(0xb7f3ff,DIGIT),green=finish(0x24ffad,SHIFT),red=finish(0xff3d1f,SHIFT);
const amber=finish(0xffbd3b,SHIFT),blue=finish(0x359dff,SHIFT);
function digit(b,m,index,cx,cy,w,h){
  segmentDigit((a,c,d,e)=>b.panel(m,a,c,d,e),index,cx,cy,w,h,-.0207)
}
function horizontal(b,m,x,y,w,h,channel,value,z=-.021){
  b.panel(m,[x-w,y-h,z,channel,value],[x+w,y-h,z,channel,value],
    [x+w,y+h,z,channel,value],[x-w,y+h,z,channel,value])
}
function instruments(b,p){
  const center=.015;
  b.box(p.dark,[0,center,-.015],[.143,.083,.005]);
  b.box(p.hole,[0,center,-.018],[.139,.079,.004]);
  digit(b,finish(0xffbf4b,DIGIT),0,.044,.019,.027,.049);
  for(let i=0;i<3;i++)digit(b,lcd,i+1,.002-i*.026,.024,.0167,.0306);
  word(b,finish(0x86d2ec,LED),'KPH',(u,v)=>[-.027-.033*u,-.002+.008*v,-.0207],1,.07,2.1);
  // Separate throttle and brake pressure strips, and a raised shift-light box.
  for(let i=0;i<11;i++){
    horizontal(b,green,.005-i*.0063,-.011,.00251,.0021,1,(i+.5)/11);
    horizontal(b,red,.063-i*.0043,-.017,.0018,.0016,2,(i+.5)/11)
  }
  b.box(p.seal,[0,.065,-.014],[.158,.016,.009]);
  for(let i=0;i<15;i++){
    const x=(7-i)*.01;
    b.rod(p.dark,[x,.065,-.017],[x,.065,-.021],.0046,.0046,8,true);
    const lamp=i<5?green:i<10?red:blue;
    horizontal(b,lamp,x,.065,.0033,.0033,0,(i+1)/15,-.0214)
  }
  for(const s of [-1,1])
    horizontal(b,amber,s*.063,.044,.003,.004,3,.5)
}
function knob(b,p,x,y,r,color,t){
  b.rod(p.dark,[x,y,-.012],[x,y,-.02],r*1.35,r*1.27,14,true);
  b.rod(color,[x,y,-.02],[x,y,-.038],r,r*.94,14,true);
  b.rod(p.black,[x,y,-.038],[x,y,-.04],r*.72,r*.71,12,true);
  const local=(k,s)=>[x+r*s*Math.sin(k),y+r*s*Math.cos(k),-.0207];
  for(let i=-4;i<=4;i++)b.panel(p.ink,local(i*.61-.061,1.08),local(i*.61+.061,1.08),
    local(i*.61+.061,1.22),local(i*.61-.061,1.22));
  b.rod(p.ink,[x,y,-.04],[x+Math.sin(t)*r*.85,y+Math.cos(t)*r*.85,-.04],r*.075,r*.088,5,true)
}
function gloves(b,p,s){
  b.side=s;
  // Segmented outer bolster and individual fingertips curving round the grip.
  b.tube(p.cloth,[[.117,.067,.004],[.149,.066,0],[.159,.038,-.002],[.157,-.025,-.002],
    [.132,-.068,.001],[.095,-.068,.002]],.015,10,3);
  b.loft(p.cloth,[[-.093,.165,-.019,.031,.034,.72],[-.057,.162,-.009,.045,.044,.76],
    [-.026,.167,.001,.038,.047,.74],[.001,.171,.002,.033,.046,.74],[.021,.17,.002,.019,.04,.77]],15,2);
  b.loft(p.suit,[[-.095,.164,-.019,.038,.04],[-.077,.163,-.015,.042,.044],[-.069,.162,-.013,.044,.046]],14,1);
  // A rounded cuff closes the sleeve at full lock. The short sleeve on the
  // forearm overlaps this cap, allowing each wrist to turn independently.
  b.sphere(p.suit,[.164,-.019,-.09],[.04,.042,.03],16,8);
  const badge=(u,v)=>{
    const x=(u-.5)*.032*s,y=(v-.5)*.015+.021;
    return [.164-x,-.019+y,-.091-.03*Math.sqrt(1-x*x/.0016-y*y/.001764)]
  };
  crest(b,p.ink,badge);
  b.grid(p.suit,6,6,(u,v)=>{
    const a=1.6*(u-.5);
    return [.163-.041*Math.cos(a)+.002*v,-.009+.044*Math.sin(a),-.068+v*.046]
  });
  for(let i=0;i<4;i++){
    const y=.035-.022*i,fall=i===3?.003:0;
    b.tube(i<2?p.sleeve:p.cloth,[[.184-fall,y,-.012],[.173-fall,y,.014],[.149,y,.019],[.134,y,.008]],
      i<2?.0115:.0108,7,2);
    b.tube(p.suit,[[.19-fall,y,-.004],[.178-fall,y,.023],[.157,y,.029]],.0021,5,2)
  }
  b.tube(p.sleeve,[[.154,-.008,-.05],[.143,.014,-.044],[.126,.031,-.032],
    [.118,.037,-.016],[.12,.044,-.006]],u=>.019-.006*u,9,3);
  b.sphere(p.sleeve,[.12,.044,-.006],[.013,.013,.013],8,5);
  b.tube(p.ink,[[.15,-.001,-.064],[.143,.023,-.053],[.13,.041,-.042],[.119,.052,-.026]],.0019,5,3);
  b.tube(p.edge,[[.191,-.033,-.071],[.201,.001,-.047],[.196,.03,-.021]],.0042,6,3);
  b.side=1
}

export function steeringWheel(p){
  const b=new Shell();
  // Chamfered carbon face, shift paddles, two thumb selectors and switches.
  const path=[[.126,.058],[.1,.075],[.061,.079],[-.061,.079],[-.1,.075],
    [-.126,.058],[-.13,-.022],[-.109,-.062],[-.078,-.084],[.078,-.084],[.109,-.062],[.13,-.022]];
  b.plate(p.rib,path,(x,y,d)=>[x,y,-.013+d],.029,p.coal);
  for(const s of [-1,1]){
    b.side=s;
    b.plate(p.dark,[[.056,.018],[.091,.056],[.139,.039],[.137,-.029],[.067,-.052]],
      (x,y,d)=>[x,y,.031+d],.007,p.bright);
    b.plate(p.coal,[[.101,.043],[.121,.069],[.151,.059],[.147,.044],[.125,.035],
      [.126,-.034],[.151,-.049],[.139,-.072],[.083,-.059]],(x,y,d)=>[x,y,-.009+d],.021,p.rib);
    for(const [x,y,key] of [[.098,.046,s>0?p.edge:finish(0x59d4f0)],
      [.113,.009,s<0?p.edge:p.cap],[.093,-.012,s>0?p.ink:finish(0x53c969)]]){
      b.rod(p.seal,[x,y,-.013],[x,y,-.021],.011,.011,10,true);
      b.rod(key,[x,y,-.021],[x,y,-.027],.0082,.0078,10,true)
    }
    for(const y of [.056,-.03])b.rod(p.bright,[.077,y,-.013],[.077,y,-.015],.0025,.0025,6,true);
    b.side=1;
    gloves(b,p,s)
  }
  instruments(b,p);
  knob(b,p,.061,-.049,.0117,finish(0x319cde),-.62);
  knob(b,p,-.061,-.049,.0117,p.cap,1.2);
  knob(b,p,0,-.054,.015,p.edge,.6);
  word(b,p.ink,'PIT',(u,v)=>[.103-.02*u,.025+.007*v,-.0135],1,.01);
  word(b,p.ink,'MAP',(u,v)=>[-.088-.023*u,.025+.007*v,-.0135],1,.01);
  return b.build('Driver / live controls')
}
export function armSleeve(p){
  const b=new Shell();
  b.lathe(p.sleeve,[0,0,0],1,[[-.033,.001],[0,.049],[.15,.058],[.52,.053],[.83,.044],[1,.038]],13);
  b.lathe(p.suit,[0,0,0],1,[[.68,.051],[.8,.047]],13);
  b.lathe(p.ink,[0,0,0],1,[[.817,.046],[.853,.045]],13);
  b.lathe(p.suit,[0,0,0],1,[[.876,.045],[.937,.043],[1,.041]],13);
  return b.build('Driver / sleeve')
}

export function readout(uniforms,gear,speed,rpm,throttle,brake,warning){
  return setDriveReadout(uniforms.dialDigits.value,uniforms.inputBars.value,gear,speed,rpm,throttle,brake,warning)
}
