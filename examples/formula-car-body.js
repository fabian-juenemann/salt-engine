// Costa Lume. The tub is open, both radiators and the rollover intake have
// recesses, the front wing has separate foils. The floor is 74 mm above a
// level road at rest. Reference axle stations are 1.836 m and -1.564 m.
import {Shell,clamp,mix,oval,profile,power,tau} from './formula-car-shape.js';
import {word,crest} from './formula-car-type.js';
import {cabin} from './formula-car-cabin.js';

const nose=[
  [.535,0,.446,.379,.262,.67],[.74,0,.461,.349,.248,.68],
  [1.035,0,.469,.293,.207,.68],[1.435,0,.459,.229,.161,.72],
  [1.836,0,.418,.191,.132,.71],[2.133,0,.367,.157,.111,.68],
  [2.463,0,.296,.136,.081,.68],[2.736,0,.226,.113,.063,.76],
  [2.899,0,.191,.097,.045,.85],[2.952,0,.181,.069,.032,.88],[2.97,0,.18,.01,.006,1]
];
const pod=[
  [-1.395,.247,.233,.068,.071,.88],[-1.217,.271,.236,.166,.094,.72],
  [-.945,.332,.253,.254,.123,.68],[-.642,.397,.318,.316,.169,.68],
  [-.27,.477,.398,.303,.201,.64],[.071,.511,.428,.278,.199,.65],
  [.269,.526,.439,.249,.171,.6],[.415,.538,.449,.209,.132,.61],
  [.486,.534,.46,.184,.107,.63]
];
const cover=[
  [-2.006,0,.302,.073,.105,.76],[-1.786,0,.328,.169,.182,.7],
  [-1.436,0,.352,.22,.215,.73],[-1.068,0,.383,.243,.269,.8],
  [-.629,0,.443,.287,.342,.82],[-.323,0,.481,.352,.388,.79],
  [-.18,0,.462,.383,.33,.68]
];
const engine=[
  [-1.761,0,.456,.064,.043,.6],[-1.37,0,.543,.089,.147,.74],
  [-.98,0,.671,.123,.233,.81],[-.697,0,.811,.145,.257,.8],
  [-.481,0,.916,.151,.22,.74],[-.346,0,.973,.13,.157,.72],
  [-.278,0,.994,.114,.117,.78]
];

function band(b,m,rows,track,width,pad=.003,from=0,to=1,n=36){
  if(width===0)return;
  // A ribbon traces the section itself, so the stripe bends with the panel.
  b.grid(m,Math.ceil(width/.1),n,(u,v)=>{
    const t=mix(from,to,v);
    return oval(profile(rows,t),track(t)+u*width,pad)
  })
}
function cap(b,m,row,shift=0,n=28){
  const uv=([x,y,z])=>[x,y,z,x*7,y*7];
  const center=uv([row[1],row[2],row[0]+shift]);
  for(let i=0;i<n;i++)b.panel(m,center,uv(oval(row,i*tau/n)),uv(oval(row,(i+1)*tau/n)))
}
function scoop(b,p,edge,scale=1){
  const [z,x,y,w,h,e]=edge;
  const inner=[z+.009*scale,x,y,w-.022*scale,h-.016*scale,e];
  const throat=[z-.091*scale,x,y-.007,w-.04*scale,h-.031*scale,e];
  b.loft(p.edge,[edge,[z+.008*scale,x,y,w-.008*scale,h-.004*scale,e],inner],28,1);
  b.loft(p.coal,[inner,throat],28,1);
  cap(b,p.vent,throat);
  const a=oval(throat,Math.PI),c=oval(inner,0);
  b.rod(p.dark,a,c,.006,.003,6)
}

function tub(b,p){
  // Outer sill and a separate cockpit lining. The opening tapers round the
  // steering column. Raised lips let the viewer see the scale of the shell.
  const stations=[
    [-.314,.378,.202,.848],[-.23,.397,.244,.837],[-.14,.404,.265,.788],
    [.042,.406,.273,.724],[.254,.4,.261,.701],[.397,.394,.22,.694],
    [.516,.389,.15,.687],[.592,.377,.018,.679]
  ];
  const sample=(t,offset=0)=>{
    const [z,w,r,y]=profile(stations,t);
    return [r+offset,y,z]
  };
  b.box(p.hole,[0,.303,.139],[.56,.184,.92]);
  for(const s of [-1,1]){
    b.side=s;
    const ring=(u,v)=>{
      const [z,w,r,y]=profile(stations,v),a=u*Math.PI*.5;
      return [mix(r,w,Math.cos(a)),.298+(y-.298)*power(Math.sin(a),.58),z]
    };
    b.grid(p.paint,12,22,ring);
    b.grid(p.coal,2,22,(u,v)=>{
      const [x,y,z]=sample(v);
      return [mix(x,x*.78,u),mix(y,.298,u),z,v*4,u*2,1-u*.77]
    });
    b.grid(p.ink,1,22,(u,v)=>ring(.75+u*.077,v).map((x,i)=>x+(i===1?.0015:0)));
    b.tube(p.seal,stations.map(([z,w,r,y])=>[r,y,z]),.012,8,2);
    b.tube(p.gloss,stations.map(([z,w,r,y])=>[r+.018,y+.001,z]),.006,6,2)
  }
  b.side=1;
  b.loft(p.coal,[[-1.65,0,.158,.23,.084,.5],[-.58,0,.249,.394,.17,.48],
    [.376,0,.259,.408,.181,.5],[.704,0,.286,.368,.165,.58],
    [1.152,0,.332,.258,.108,.7],[1.548,0,.392,.193,.068,.8]],20,2)
}

function spine(b,p,l){
  b.loft(p.paint,nose,36,3);
  b.loft(p.paint,cover,28,3);b.loft(p.paint,engine,28,3);
  cap(b,p.coal,nose[0]);cap(b,p.paint,nose.at(-1));cap(b,p.coal,cover[0]);
  scoop(b,p,engine.at(-1),.85);
  // Upper racing number. Intersect the actual crown instead of projecting a
  // square decal through the narrowing nose.
  word(b,p.ink,String(l.number),(u,v)=>{
    const row=profile(nose,.493-.119*v);
    const x=(u-.5)*(l.number<10?.142:.249);
    return oval(row,Math.asin(power(clamp(x/row[3],-.98,.98),1/row[5])),.0036)
  },1.72,.16,2.8,8);
  crest(b,p.edge,(u,v)=>oval(profile(nose,.59-.034*v),(u-.5)*.48,.0028));
  for(const s of [-1,1]){
    const path=t=>s*(.925+.118*Math.sin(5.3*t)-.43*t*t);
    const width=.348*l.stripe;
    band(b,p.ink,nose,t=>path(t)-(s<0?.009:.049),.058,.003,.035,.905);
    band(b,p.edge,nose,t=>path(t)+(s<0?-width-.011:.011),width,.004,.014,.904);
    band(b,p.coal,nose,t=>s*(2.18-.08*t)-.29,.58,.002,.055,.82,28);
    band(b,p.edge,engine,t=>s*(.69+.67*t)-.197*l.stripe,.394*l.stripe,.003,.04,.992);
    band(b,p.ink,engine,t=>s*(.69+.67*t+.23)-.024,.048,.004,.12,.986);
    b.side=s;
    // A fin carries the race number on both flanks of the rollover intake.
    b.plate(p.paint,[[-1.53,.61],[-1.49,.834],[-1.37,.888],[-.733,1.072],[-.45,1.118],[-.511,.82]],
      (z,y,d)=>[.011-d,y,z],.011,p.coal);
    b.rod(p.edge,[.012,.887,-1.371],[.012,1.071,-.733],.007,.007,6);
    word(b,p.ink,String(l.number),(u,v)=>{
      const r=profile(engine,.69+s*(.5-u)*.181);
      const a=1.89-.71*(v-.5);
      return oval(r,a,.005)
    },1.52,.15,2.6,6);
    b.side=1
  }
  // Slim radio and camera housing at the top of the engine scoop.
  b.rod(p.coal,[0,1.115,-.451],[0,1.184,-.451],.026,.018,10);
  b.loft(p.coal,[[-.498,0,1.185,.113,.013],[-.454,0,1.19,.145,.022],[-.398,0,1.19,.137,.018]],14,1);
  b.rod(p.coal,[0,.692,.872],[0,.887,.84],.0042,.0023,6);
  b.rod(p.edge,[0,.879,.841],[0,.901,.838],.0026,.0023,5);
  for(const s of [-1,1]){
    b.sphere(p.cap,[s*.116,1.19,-.434],[.033,.021,.047],12,5);
    b.rod(p.gloss,[s*.114,1.19,-.401],[s*.114,1.19,-.385],.013,.014,10,true)
  }
}

function sidepod(b,p,l,s){
  b.side=s;
  b.loft(p.paint,pod,36,3);
  scoop(b,p,pod.at(-1));
  // Swept shoulder. Its width is a livery parameter shared with the nose.
  const path=t=>.28+.58*t+.21*Math.sin(t*5.2);
  band(b,p.edge,pod,t=>path(t)-.44*l.stripe,.44*l.stripe,.003,.035,.998);
  band(b,p.ink,pod,t=>path(t)+.018,.052,.003,.112,.994);
  band(b,p.coal,pod,t=>2.22+.27*Math.sin(5.2*t),.63,.002,.07,.974);
  word(b,p.ink,'LUME',(u,v)=>oval(profile(pod,.632+s*(.5-u)*.213),1.443+(.5-v)*.381,.0046),1.26,.19,2.6,2);
  crest(b,p.ink,(u,v)=>oval(profile(pod,.827+s*(.5-u)*.084),1.46+(.5-v)*.42,.0045));
  // Recessed cooling slots. Pitch the lips toward the trailing edge.
  for(let i=0;i<8;i++){
    const t=.26+i*.041;
    b.grid(p.seal,6,1,(u,v)=>oval(profile(pod,t+.024*v+.017*u),-.49+.71*u,.004));
    b.grid(p.rib,6,1,(u,v)=>oval(profile(pod,t+.01*v+.017*u),-.49+.71*u,.006+.007*v))
  }
  // Inlet lip, outboard turning vane and floor dam.
  b.tube(p.coal,[[.419,.322,.487],[.539,.325,.532],[.695,.336,.555],[.784,.41,.497],
    [.807,.496,.318],[.805,.512,.083]],.014,8,2);
  b.plate(p.rib,[[.602,.097],[.612,.174],[.439,.238],[.284,.369],[.188,.407],
    [-.117,.351],[-.34,.185],[-.497,.146],[-.528,.096]],(z,y,d)=>[.794+.045*y+d,y,z],.009,p.edge);
  b.tube(p.edge,[[.858,.108,.577],[.854,.112,.231],[.833,.128,-.206],[.855,.128,-.64],[.83,.125,-.983]],.007,6,2);
  b.side=1
}

function underbody(b,p){
  b.loft(p.coal,[[-1.765,0,.159,.319,.071,.39],[-1.142,0,.158,.48,.071,.42],
    [-.38,0,.211,.537,.133,.53],[.48,0,.209,.439,.136,.6],[.781,0,.211,.298,.103,.58]],16,2);
  const rail=[[-2.219,.334,.171],[-2.089,.507,.126],[-1.85,.539,.088],[-1.31,.543,.074],
    [-1.108,.744,.074],[-.923,.848,.074],[-.245,.861,.074],[.52,.865,.081],
    [.732,.797,.096],[.838,.608,.105],[.961,.385,.124]];
  for(const s of [-1,1]){
    b.side=s;
    b.grid(p.coal,6,24,(u,v)=>{
      const [z,w,h]=profile(rail,v);
      return [u*w,h+.055*(1-u)**2,z,u*4,v*19,.12+.43*u*u]
    });
    b.grid(p.dark,1,24,(u,v)=>{
      const [z,w,h]=profile(rail,v);
      return [w,h-.014*u,z]
    });
    b.panel(p.coal,[0,.112,-2.14],[0,.087,-.71],[.534,.074,-.71],[.51,.13,-2.14],8,3);
    b.tube(p.rib,[[.51,.155,-2.103],[.565,.107,-1.24],[.849,.128,-.955],[.854,.121,-.63]],.012,7,3);
    // Fences ahead of the side inlet, swept away from the contact patch.
    for(let i=0;i<4;i++){
      const x=.378+.105*i;
      b.plate(i===3?p.edge:p.coal,[[.31,.086],[.45,.237],[.62,.31],[.82-i*.041,.193],[.79-i*.044,.098]],
        (z,y,d)=>[x+.176*(.844-z)+d,y,z],.011,p.dark)
    }
    b.side=1
  }
  // Deep, open diffuser and tail. The rear suspension travels above it.
  for(let i=-3;i<=3;i++){
    b.plate(p.coal,[[-2.229,.063],[-2.211,.233],[-1.887,.162],[-1.614,.121],[-1.56,.082]],
      (z,y,d)=>[.139*i*(1-.18*(z+2.18))-.004+d,y,z],.008,p.rib)
  }
  b.panel(p.coal,[-.505,.225,-2.217,0,0,.61],[.505,.225,-2.217,5,0,.61],
    [.48,.142,-1.865,5,2,.29],[-.48,.142,-1.865,0,2,.29]);
  b.box(p.dark,[0,.293,-2.143],[.146,.179,.157]);
  b.box(p.seal,[0,.292,-2.231],[.122,.158,.035]);
  for(let i=-1;i<=1;i++)for(let j=-2;j<=2;j++)
    b.rod(p.lamp,[i*.032,.29+j*.029,-2.247],[i*.032,.29+j*.029,-2.257],.012,.011,7,true);
  b.lathe(p.dark,[0,.514,0],2,[[-1.585,.067],[-1.891,.081],[-2.083,.062],[-2.144,.064]],28);
  b.lathe(p.rim,[0,.514,0],2,[[-2.139,.065],[-2.166,.066],[-2.166,.059]],28);
  b.lathe(p.hole,[0,.514,0],2,[[-2.166,.059],[-1.997,.057],[-1.991,0]],28);
  for(const s of [-1,1])b.rod(p.dark,[s*.101,.499,-1.701],[s*.101,.505,-2.026],.029,.026,10,true)
}

// A cambered wing spans the X axis. sample(x,t) gives its centerline at
// chord fraction t. The return skin tapers gently to a finite trailing edge.
function foil(b,p,width,sample,thick,n=28){
  const point=(u,t,sign)=>{
    const x=(u*2-1)*width,[y,z]=sample(x/width,t);
    return [x,y+sign*thick*(.05+Math.sqrt(4*t*(1-t))*(1.12-.49*t)),z,u*11,t*2]
  };
  for(const side of [-1,1])b.grid(p,n,6,(u,v)=>point(u,v,side));
  for(const t of [0,1])b.grid(p,n,1,(u,v)=>point(u,t,2*v-1));
  return (u,v,sign=1)=>point(u,v,sign)
}
function noseWing(b,p){
  const sweep=(z,h,chord,rise)=> (x,t)=>{
    const a=Math.abs(x),q=x*x;
    const dip=.07*q-.037*Math.sin(tau*q*.75);
    return [h+dip+rise*(.42*t+.58*t*t)+.012*Math.sin(Math.PI*t)*a,
      z-.163*q-chord*t*(1-.36*q)]
  };
  const main=sweep(2.998,.116,.369,.041),middle=sweep(2.722,.186,.265,.073);
  const upper=sweep(2.589,.266,.211,.088);
  foil(b,p.coal,.979,main,.019);
  foil(b,p.paint,.979,middle,.013);
  const lip=foil(b,p.edge,.979,upper,.011);
  b.grid(p.ink,28,1,(u,v)=>{
    const q=lip(u,.811+.075*v);q[1]+=.002;return q
  });
  for(const s of [-1,1]){
    b.side=s;
    b.plate(p.coal,[[2.864,.129],[2.811,.303],[2.598,.365],[2.556,.154]],(z,y,d)=>[.079+d,y,z],.013,p.dark);
    const end=[[2.272,.12],[2.281,.242],[2.292,.398],[2.352,.442],[2.42,.435],
      [2.598,.322],[2.791,.291],[2.853,.239],[2.878,.116],[2.584,.095],[2.253,.092]];
    b.plate(p.paint,end,(z,y,d)=>[.971+d-.024*y,y,z],.021,p.coal);
    b.plate(p.edge,[[2.283,.241],[2.292,.4],[2.352,.443],[2.441,.425],[2.598,.324],[2.719,.293],
      [2.561,.279],[2.394,.32],[2.309,.322]],(z,y)=>[.994-.024*y,y,z]);
    crest(b,p.ink,(u,v)=>[1-.024*v*.125,.158+v*.108,2.52+s*(.5-u)*.229]);
    b.tube(p.coal,[[.995,.098,2.258],[1.003,.094,2.392],[1.01,.094,2.736],[.989,.122,2.878]],.013,7,3);
    for(const x of [.393,.745,.887]){
      const a=main(x,.65),c=upper(x,.71);
      b.rod(p.coal,[x*.979,a[0],a[1]],[x*.979,c[0],c[1]],.009,.007,7)
    }
    b.side=1
  }
}

function rearWing(b,p,l){
  const main=(x,t)=>[.652+.071*x*x+.092*t+.016*t*t,-1.908-.349*t-.022*x*x];
  const upper=(x,t)=>[.798+.027*x*x+.237*t+.009*t*t,-2.302-.147*t+.017*x*x];
  foil(b,p.coal,.635,main,.021,24);
  const blade=foil(b,p.paint,.63,upper,.015,24);
  for(const side of [-1,1]){
    const mark=(u,v)=>{
      const a=blade(u,v,side);a[1]+=.0025*side;a[2]+=.0022*side;return a
    };
    b.grid(p.edge,24,1,(u,v)=>mark(u,.901+.097*v));
    b.grid(p.ink,24,1,(u,v)=>mark(u,.851+.026*v));
    word(b,p.ink,'COSTA LUME',(u,v)=>mark(.5+side*(u-.5)*.864,.148+.654*v),1.45,.136,2.2,3)
  }
  foil(b,p.rib,.517,(x,t)=>[.324+.062*x*x+.081*t,-2.014-.243*t],.011,18);
  for(const s of [-1,1]){
    b.side=s;
    b.plate(p.rib,[[-2.304,.253],[-2.205,.39],[-2.127,.709],[-2.192,.812],[-2.116,.911],
      [-1.97,.931],[-1.972,.884],[-2.049,.847],[-2.044,.722],[-1.882,.399],[-1.805,.257]],
      (z,y,d)=>[.13+d,y,z],.024,p.coal);
    b.plate(p.paint,[[-2.527,.615],[-2.502,.89],[-2.48,1.055],[-2.406,1.074],[-2.158,1.034],
      [-1.941,.952],[-1.887,.804],[-1.919,.606],[-2.082,.362],[-2.311,.331],[-2.398,.562]],
      (z,y,d)=>[.609+.038*(y-.52)+d,y,z],.021,p.coal);
    b.plate(p.edge,[[-2.527,.612],[-2.5,.885],[-2.483,1.056],[-2.408,1.076],[-2.157,1.036],
      [-1.94,.952],[-2.18,.974],[-2.366,.969],[-2.425,.886],[-2.48,.68]],
      (z,y)=>[.634+.038*(y-.52),y,z]);
    b.plate(p.coal,[[-2.367,.58],[-2.297,.333],[-2.09,.361],[-1.921,.607],[-1.889,.765]],
      (z,y)=>[.633+.038*(y-.52),y,z]);
    word(b,p.ink,String(l.number),(u,v)=>{
      const y=.635+.26*v;
      return [.636+.038*(y-.52),y,-2.179+s*(.5-u)*(l.number<10?.17:.349)]
    },1.72,.19);
    for(let i=0;i<3;i++){
      const z=-2.47+.053*i;
      b.rod(p.lamp,[.615,.623,z],[.619,.87,z],.004,.003,5)
    }
    const fastener=(z,y)=>b.rod(p.bright,[.622+.038*(y-.52),y,z],[.638+.038*(y-.52),y,z],.008,.009,7,true);
    fastener(-2.427,.746);fastener(-1.975,.872);fastener(-2.17,.476);
    b.rod(p.dark,[.559,.395,-1.874],[.622,.522,-2.039],.017,.017,7);
    b.side=1
  }
  b.rod(p.dark,[0,.777,-2.081],[0,.899,-2.264],.014,.011,9);
  b.rod(p.bright,[0,.899,-2.264],[0,.933,-2.391],.007,.008,7)
}

export function aerodynamics(p,l){
  const b=new Shell();
  tub(b,p);spine(b,p,l);underbody(b,p);
  for(const s of [-1,1])sidepod(b,p,l,s);
  noseWing(b,p);rearWing(b,p,l);cabin(b,p);
  return b.build('Costa Lume / monocoque')
}

// A single hollow silhouette for lap replays. No cabin, lighting maps,
// moving suspension or extra transparent passes.
export function ghostShape(p,radius,trackScale,lengthScale){
  const b=new Shell({surface:false}),m=p.paint;
  b.loft(m,nose.filter((_,i)=>!(i%2)),8,1);
  b.loft(m,cover,8,1);b.loft(m,engine,6,1);
  b.box(m,[0,.381,.13],[.675,.501,1.33]);
  b.sphere(m,[0,.86,0],[.155,.178,.161],7,4);
  b.box(m,[0,.148,2.59],[1.96,.13,.511]);
  b.box(m,[0,.858,-2.218],[1.264,.185,.446]);
  b.box(m,[0,.594,-2.056],[.24,.561,.135]);
  for(const s of [-1,1]){
    b.side=s;
    b.loft(m,pod.filter((_,i)=>!(i%2)),8,1);
    b.box(m,[.624,.743,-2.216],[.036,.531,.512]);
    b.rod(m,[.14,.36,1.66],[.82,.35,1.836],.048,.041,4);
    b.rod(m,[.14,.36,-1.52],[.82,.35,-1.564],.064,.052,4);
    for(const z of [-1.564,1.836]){
      const w=radius*(z>0?.419:.527)/trackScale;
      b.grid(m,14,3,(u,v,i,j)=>{
        const r=j===1||j===2?radius:0;
        return [.825+(j>=2?w:-w),radius+r*Math.cos(u*tau),z+r*Math.sin(u*tau)/lengthScale]
      },true)
    }
  }
  return b.build('Costa Lume / replay')
}
