import {Color,Vector3} from 'three';
import {BoundFibres} from '../../engine/bound-fibres.js';
import {smooth,clamp} from '../../engine/math.js';

// Pixel contours on this adult's authored 1152 x 828 colour atlas.
// Match its short sides, temple corners, ear cut-outs and nape.
const hairline=[
  [0,132],[32,135],[54,144],[92,165],[123,177],[145,182],[165,211],
  [185,253],[199,296],[207,340],[220,346],[235,344],[262,330],[286,326],
  [310,331],[335,351],[358,380],[377,424],[391,482],[410,513],[454,496],
  [490,476],[540,463],[576,461]
];
const browline=[[0,294],[23,292],[49,285],[72,284],[96,288],[112,292],[141,309]];
function line(rows,x){
  for(let i=1;i<rows.length;i++){
    const [b,v]=rows[i];
    if(x<=b){
      const [a,u]=rows[i-1];
      return u+(v-u)*(x-a)/(b-a)
    }
  }
  return rows.at(-1)[1]
}
const lateral=uv=>Math.abs(uv.x-.5)*1152;
function scalp({position:p,uv,normal:n}){
  if(p.y<1.622||p.z<-.12||Math.abs(p.x)>.077&&p.y<1.715)return 0;
  const d=line(hairline,lateral(uv))-828*uv.y;
  const front=smooth(.018,.083,p.z)*smooth(1.7,1.754,p.y)*smooth(103,21,d);
  return smooth(-2,5,d)*smooth(1.622,1.655,p.y)*(.36+.24*smooth(-.3,.77,n.y)+.4*front)
}
function brow({position:p,uv,normal:n}){
  const u=lateral(uv);
  if(p.y<1.673||p.y>1.735||u<20||u>138||n.z<.24)return 0;
  const d=Math.abs(uv.y*828-line(browline,u));
  return smooth(20,32,u)*smooth(138,96,u)*smooth(11-6*smooth(50,128,u),1,d)
}
function chin({position:p,uv}){
  if(p.y<1.565||p.y>1.593||p.z<.076)return 0;
  const u=lateral(uv),v=uv.y*828;
  const d=(u/87)**2+((v-565-.12*u)/42)**2;
  const centre=smooth(5,44,u);
  return smooth(1,.55,d)*(.16+.44*centre)
}
function facialMask(s){return s.position.y<1.62?chin(s):brow(s)}
const comb=new Vector3();
function cut(s,next){
  const {position:p,uv,normal:n,guide,bow}=s;
  const edge=smooth(-1,36,line(hairline,lateral(uv))-828*uv.y);
  const top=smooth(1.696,1.783,p.y)*smooth(-.2,.52,n.y);
  const wave=Math.sin(p.x*221+p.z*114)*Math.cos(213*p.z-152*p.y);
  const slope=Math.sin(93*p.z+28*p.x)*Math.cos(84*p.x);
  const rise=.84+.26*next()+.094*wave+.082*slope;
  const length=(.0014+.002*edge+top*(.0038+.0154*edge))*rise;
  comb.set(.36+.31*wave+.44*(next()-.5),-.68+.28*slope,-.73+.39*slope+.4*(next()-.5));
  comb.addScaledVector(n,-comb.dot(n)).normalize();
  guide.copy(n).multiplyScalar(length*(.71+.71*top)).addScaledVector(comb,length*(1.06-.51*top));
  bow.copy(n).multiplyScalar(-length*(.43+.22*top)).addScaledVector(comb,length*(.55*top-.16));
  s.width=(.00029+.00102*top)*(.64+.6*next())*(.31+.69*edge);
  s.inset=.00014;
  s.curl=length*(.048+.128*top)*(.68+.56*next());
  s.turn=(next()>.37?1:-1)*(6.6+next()*3.05);
  s.spread=.00086+.00148*top;
  s.separation=-.14+.33*next();
  s.tone=clamp(.05+.76*next()+.086*wave)
}
function goatee(s,next){
  const {position:p,normal:n,uv,guide,bow}=s;
  const length=(.00235+.0024*next())*(.52+.64*chin(s));
  const swirl=Math.sin(p.x*380+p.z*145);
  comb.set(-p.x*5+.42*swirl+.7*(next()-.5),-.94+.41*next(),-.27+.33*swirl);
  guide.copy(comb).multiplyScalar(length).addScaledVector(n,length*(.53+.27*next()));
  bow.set(.00083*swirl,0,-.00092).addScaledVector(n,-.00051);
  s.inset=.00003;s.width=.000157+.00016*next();
  s.spread=.00073;s.separation=.16;s.tone=.1+next()*.81;
  s.curl=.00052;s.turn=(next()>.5?1:-1)*4.6
}
function arc(s,next){
  if(s.position.y<1.62)return goatee(s,next);
  const {position:p,normal:n,uv,guide,bow}=s;
  const q=(lateral(uv)-20)/117,sign=Math.sign(p.x);
  const length=.0031+.0021*next();
  comb.set(sign*(.45+.53*q+.27*next()),.81-1.11*q+.4*(next()-.5),0);
  comb.addScaledVector(n,-comb.dot(n)).normalize();
  guide.copy(comb).multiplyScalar(length).addScaledVector(n,.0012);
  bow.set(.0008*sign,-.0012,0).addScaledVector(n,-.00092);
  s.inset=.00002;s.width=.00011+.00008*next();
  s.spread=.00033;s.separation=.24;s.tone=.1+next()*.81
}

function studioRig({key,rim,hemisphere}){
  const dir=l=>({value:l.position.clone().sub(l.target.position).normalize()});
  const lux=(l,c=l.color)=>({value:new Color().copy(c).multiplyScalar(l.intensity/Math.PI)});
  return {uniforms:{
    mainDir:dir(key),mainLux:lux(key),edgeDir:dir(rim),edgeLux:lux(rim),
    skyLux:lux(hemisphere),groundLux:lux(hemisphere,hemisphere.groundColor)
  }}
}
export function adultCrop(body,head,lights){
  const light=studioRig(lights);
  const hair=new BoundFibres(body,head,light,{
    guides:3968,followers:2,segments:10,mask:scalp,style:cut,blend:true,coil:true,
    gloss:1.16,dark:[.022,.013,.0089],lightest:[.121,.072,.045]
  });
  let facial;
  try{facial=new BoundFibres(body,head,light,{
    guides:800,followers:1,segments:4,mask:facialMask,style:arc,padding:.024,clumps:false,dynamic:true,blend:true,
    gloss:.15,dark:[.007,.0037,.0021],lightest:[.079,.047,.03]
  })}catch(error){hair.dispose();throw error}
  hair.mesh.name='Textured crop';facial.mesh.name='Eyebrows and goatee';
  return {hair,facial,enabled:true,
    update(height,pixels,changed){
      const size=.2*pixels/height;
      // At full length, keep roughly one guide layer. Facial hairs are
      // subpixel here and would still trigger an entire root upload.
      hair.detail=this.enabled?smooth(15,76,size)*(.26+.74*smooth(85,325,size)):0;
      const active=facial.mesh.visible;
      facial.detail=this.enabled?smooth(118,235,size):0;
      if(facial.mesh.visible&&(changed||!active))facial.follow()
    },
    dispose(){facial.dispose();hair.dispose()}
  }
}
