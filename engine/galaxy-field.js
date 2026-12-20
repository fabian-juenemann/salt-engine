// One synthetic interior for a catalogue source. All structure below the
// measured morphology, size and axes is illustrative. No source pixels.
// Shapes of early types https://arxiv.org/abs/1408.1099
// Spiral segments and bars https://arxiv.org/abs/1908.04246
// Star formation complexes https://arxiv.org/abs/2212.01526
import { clamp, random, smooth, TAU } from './math.js';

// A shared resolution keeps the star sequence independent of the point budget.
export const GALAXY_FIELD_SIZE=192;
const SIZE=GALAXY_FIELD_SIZE, N=SIZE*SIZE;
const families=['elliptical','lenticular','spiral','barred','irregular'];
const square=x=>x*x;
const pack=x=>Math.round(clamp(x,-1,1)*32767);
const byte=x=>Math.round(255*clamp(x));

export function galaxyParameters({seed,type=null,early=null,thickness=null,family=null}){
  if(!Number.isSafeInteger(seed)||type!==null&&!Number.isInteger(type)||
     early!==null&&typeof early!=='boolean'||family!==null&&!families.includes(family)||
     thickness!==null&&!(Number.isFinite(thickness)&&thickness>0&&thickness<=1)){
    throw new RangeError('Invalid galaxy description');
  }
  const next=random(seed^0x23756c6a);
  const choice=next(),bar=next();
  // The T code constrains a broad family. A bar is a model choice when
  // only the spiral type is supplied. An unknown type has its own prior.
  if(!family){
    if(type!==null&&type>=-7&&type<=-5)family='elliptical';
    else if(type!==null&&type>=-4&&type<=0)family='lenticular';
    else if(type>=1&&type<=9||type===20)family='spiral';
    else if(type===10||type===11||type===16)family='irregular';
    else if(early===true)family=choice<.46?'elliptical':'lenticular';
    else if(early===false)family=choice<.84?'spiral':'irregular';
    else family=choice<.17?'elliptical':choice<.33?'lenticular':choice<.90?'spiral':'irregular';
  }
  if(family==='spiral'&&bar<.39)family='barred';
  const elliptical=family==='elliptical',lens=family==='lenticular',irregular=family==='irregular';
  const late=type>=1&&type<=9?(type-1)/8:next();
  const q=thickness??(elliptical?.51+.42*next():lens?.20+.15*next():irregular?.24+.26*next():.11+.10*next());
  const h=clamp(q*(.144+.062*next()),.010,.084);
  const bend=(2*next()-1)*(irregular?.15:lens?.018:.063);
  const bulge=irregular?0:lens?.82+.74*next():(1.14-.95*late)*(.66+.57*next());
  const warm=next();
  return {seed,family,elliptical,lens,irregular,late,q,h,bend,bulge,
    tint:[1,.745+.135*warm,.51+.215*warm],scale:.84+.30*next(),phase:next()*TAU};
}

// Smooth, compact footprints in the same XY coordinates as the point cloud.
// Multiple widths build the broad light, split lanes and small associations.
function daub(field,x,y,radius,old,young,dust,gas){
  const u=(x+1)*SIZE*.5-.5,v=(y+1)*SIZE*.5-.5,r=radius*SIZE*.5;
  const left=Math.max(0,Math.ceil(u-r)),right=Math.min(SIZE-1,Math.floor(u+r));
  const top=Math.max(0,Math.ceil(v-r)),bottom=Math.min(SIZE-1,Math.floor(v+r));
  const inv=1/(r*r);
  for(let j=top;j<=bottom;j++){
    const row=1-square(j-v)*inv;
    for(let i=left;i<=right;i++){
      const q=row-square(i-u)*inv;
      if(q<=0)continue;
      const k=4*(i+j*SIZE),w=q*q*q;
      field[k]+=w*old;field[k+1]+=w*young;field[k+2]+=w*dust;field[k+3]+=w*gas;
    }
  }
}

function association(field,next,x,y,width,light){
  daub(field,x,y,width,.025*light,.14*light,.031*light,.011*light);
  const a=next()*TAU,count=3+Math.floor(8*next());
  for(let i=0;i<count;i++){
    const angle=a+i*2.4,r=width*.43*next();
    const u=x+r*Math.cos(angle),v=y+r*Math.sin(angle);
    const size=.012+.34*width*next();
    daub(field,u,v,size,0,.32*light,.028*light,.044*light);
    daub(field,u+.42*size,v-.25*size,.86*size,0,0,.17*light,0);
  }
}

// S4G resolves segments with different pitch along the same arm. Vary the
// pitch in log radius and let each branch grow, split and fade independently.
// In a barred system two inner segments start at opposite ends of the bar.
// Compare the dust offsets and detached ridges in the PHANGS view of NGC 1300
// https://esawebb.org/images/weic2403e/
function arms(field,next,p,bar){
  const turn=next()<.5?-1:1;
  const count=bar?2:2+Math.floor(4*next()**2);
  const pitch=.21+.15*p.late+.11*next();
  const loose=next()<.40;
  const base=bar||.07+.065*next();
  for(let j=0;j<count;j++){
    const start=base*(bar?1:.87+.28*next());
    const end=.64+.29*next(),phase=p.phase+j*TAU/count+(bar?0:.32*(next()-.5));
    const rate=turn*(.89+.22*next())/Math.tan(pitch);
    const wave=next()*TAU,width=.056+.066*next();
    const fork=.39+.23*next(),outer=.77+.19*next();
    const step=.016*Math.abs(1/rate);
    for(let r=start,tick=0;r<end;r+=step,tick++){
      const u=Math.log(r/start);
      const a=phase+rate*(u+.062*(Math.sin(2.7*u+wave)-Math.sin(wave)))+
        .033*Math.sin(16*u)+.014*Math.sin(37*u);
      const c=Math.cos(a),s=Math.sin(a);
      const drift=.017*Math.sin(r*32+wave)+.013*Math.sin(61*r-wave);
      const x=r*c*(1+drift),y=r*s*(1-drift);
      const w=width*(.60+.81*r+.19*Math.sin(31*r+wave));
      const knots=.5+.5*Math.sin(39*r+wave+2.3*Math.sin(16*r)+1.4*Math.cos(81*r));
      const fade=smooth(start-.012,start+.045,r)*(1-smooth(end-.16,end,r));
      const strength=fade*(loose?.038+1.23*knots*knots:.20+.87*knots)*(.59+.89*next());
      const mass=strength*.016/w;
      if(!(tick%3))daub(field,x,y,1.54*w,.205*mass,.126*mass,.044*mass,0);
      daub(field,x,y,w,.146*mass,.174*mass,.056*mass,0);
      daub(field,x,y,w*.42,.015*mass,.18*mass,.044*mass,.002*mass);
      const d=r-w*(.27+.11*Math.sin(45*r+wave));
      daub(field,d*c,d*s,w*.42,0,0,1.11*mass,0);
      if(r>fork&&r<outer){
        const off=r+.37*(r-fork)+.018*Math.sin(43*r);
        const b=mass*smooth(fork,fork+.044,r)*(1-smooth(outer-.1,outer,r));
        daub(field,off*c,off*s,w*.86,.066*b,.17*b,.43*b,.003*b);
      }
      if(next()<.40*strength){
        const off=r+(next()-.34)*w*1.56;
        association(field,next,off*c,off*s,.019+.074*next(),.14+.62*next());
      }
    }
    if(bar)association(field,next,start*Math.cos(phase),start*Math.sin(phase),.081,.68);
  }
}

// NGC 4449 shows star formation offset from a more diffuse old population.
// https://esahubble.org/images/heic0711a/
function patches(field,next,p){
  const n=9+Math.floor(10*next());
  const c=Math.cos(p.phase),s=Math.sin(p.phase);
  for(let j=0;j<n;j++){
    const u=(next()-.50)*1.28,v=(next()-.50)*.51+.16*u+.09;
    const x=c*u-s*v,y=s*u+c*v,extent=.18+.27*next();
    daub(field,x,y,extent,.075,.038,.045,0);
    const angle=TAU*next();
    for(let i=0;i<8;i++){
      const d=extent*(next()-.5)*1.57,a=angle+1.17*(next()-.5);
      association(field,next,x+d*Math.cos(a),y+d*Math.sin(a),.023+.15*next(),.14+.74*next());
    }
  }
}

function grain(noise,x,y){
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  const a=i&63,b=(i+1)&63,c=(j&63)*64,d=((j+1)&63)*64;
  return (1-v)*((1-u)*noise[a+c]+u*noise[b+c])+v*((1-u)*noise[a+d]+u*noise[b+d]);
}

// The four floating point channels are temporary. Reuse channel R for a
// cumulative distribution once that texel has been encoded in the atlas.
function atlas(field,noise,pixels,p){
  field.fill(0);
  if(p.elliptical){pixels.fill(0);return;}
  const next=random(p.seed^0x6370bc39);
  for(let i=0;i<noise.length;i++)noise[i]=next();
  const bar=p.family==='barred'?.20+.17*next():0;
  if(p.irregular)patches(field,next,p);
  else if(!p.lens)arms(field,next,p,bar);
  const c=Math.cos(p.phase),s=Math.sin(p.phase);
  const width=bar*(.19+.23*next());
  const scale=p.scale*(p.lens?.187:p.irregular?.297:.229);
  const ring=.26+.32*next(),band=.027+.083*next();
  const veil=p.lens?.06+.63*next()**2:.57+.87*next();
  const patch=p.irregular?.64:p.lens?.049:.38;
  const ringLight=.063*next()**2;
  let total=0;
  for(let j=0;j<SIZE;j++){
    const y=(j+.5)*2/SIZE-1;
    for(let i=0;i<SIZE;i++){
      const x=(i+.5)*2/SIZE-1,r2=x*x+y*y,k=4*(i+j*SIZE);
      if(r2>=.985){
        field[k]=total;
        pixels[k]=pixels[k+1]=pixels[k+2]=pixels[k+3]=0;
        continue;
      }
      const r=Math.sqrt(r2),u=c*x+s*y,v=c*y-s*x;
      const grain1=grain(noise,i*.083,j*.083),grain2=grain(noise,i*.32,j*.32);
      const f=grain1+grain2+.58*noise[(i&63)+64*(j&63)]-1.29;
      const texture=Math.max(.08,1+patch*f);
      const radius=p.irregular?Math.sqrt(square(.89*u)+square(v*1.78))*(1+.18*f):r*(1+patch*(.097*f+.21*u-.095*v));
      const density=Math.exp(-radius/scale);
      let old=(p.irregular?.42:p.lens?.95:.64)*density*texture;
      let dust=.16*density,young=(p.lens?.002:p.irregular?.26:.082)*density;
      if(p.lens){
        // An optional ring and a thin narrow dust band within a smooth
        // stellar lens. Compare https://esahubble.org/images/opo0624a/
        const annulus=1/square(1+square((r*(1+.024*f+.081*u)-ring)/band));
        old+=ringLight*annulus;
        dust=.53*density+.14*annulus;
        young+=.009*annulus;
      }else if(bar){
        const along=u/bar,side=v/width;
        const axis=square(along)+square(side);
        old+=.88*square(Math.max(0,1-axis))+.27*Math.max(0,1-axis*.58);
        const lane=side-.62*along*(2.-along*along);
        dust+=.47*Math.max(0,1-along*along)/square(1+21*lane*lane);
      }
      const window=1-smooth(.57,.991,r);
      old=window*(old+field[k]*texture);
      young=window*(young+field[k+1])*Math.max(.05,1+1.05*f);
      dust=window*(dust+field[k+2])*veil*Math.max(.06,1+.84*f);
      const emission=window*field[k+3]*Math.max(.12,1+f);
      pixels[k]=byte(Math.sqrt(old/(1+.53*old)));
      pixels[k+1]=byte(Math.sqrt(young/(1+.67*young)));
      pixels[k+2]=byte(dust/(1+.68*dust));
      pixels[k+3]=byte(.55*emission/(1+emission));
      total+=square(pixels[k])*.85+square(pixels[k+1])*1.63;
      field[k]=total;
    }
  }
}

function pick(field,value){
  let a=0,b=N-1;
  while(a<b){
    const i=(a+b)>>>1;
    if(field[4*i]>value)b=i;
    else a=i+1;
  }
  return a;
}

// The same two streams run for every point budget. There are no rejected
// slots, so each shorter draw is an exact prefix of each longer one.
function population(field,pixels,p,xyz,light){
  const next=random(p.seed^0x358c3775);
  const total=field[4*(N-1)],bulge=p.elliptical?1:.21*p.bulge;
  let x=0,y=0,z=0,companions=0;
  for(let i=0;i<xyz.length/3;i++){
    let hot=false,bright;
    if(companions>0){
      const size=.0025+.014*next();
      x+=size*(next()-next());y+=size*(next()-next());z+=size*.59*(next()-next());
      companions--;hot=true;bright=.13+.63*next()**3;
    }else if(next()<bulge){
      // A mixture of oblate bodies gives the extended envelope and core.
      const k=next(),a=p.elliptical?(k<.42?.40:k<.83?.175:k<.98?.064:.017)*p.scale:.099;
      const u=next()/(1+a*a)**1.5;
      const r=a/Math.sqrt(Math.max(.0001,u**(-2/3)-1));
      const h=2*next()-1,xy=r*Math.sqrt(1-h*h),angle=next()*TAU;
      x=xy*Math.cos(angle);y=xy*Math.sin(angle);z=r*h*(p.elliptical?p.q:.69);
      bright=.072+.76*next()**5;
    }else{
      const k=pick(field,total*next());
      x=2*(k%SIZE+next())/SIZE-1;
      y=2*(Math.floor(k/SIZE)+next())/SIZE-1;
      const old=pixels[4*k],young=pixels[4*k+1];
      hot=next()*(.85*old*old+1.63*young*young)<1.63*young*young;
      const r2=x*x+y*y,centre=p.bend*(r2-.18)*(.74*x-.67*y);
      z=centre+(next()+next()+next()+next()-2)*p.h*(hot?.53:1.55)*(.93+.47*r2);
      bright=.082+(hot?.91:.75)*next()**(hot?3.5:5);
      if(hot&&young>85&&r2<.75&&next()<.27)companions=1+Math.floor(4*next());
    }
    xyz[3*i]=pack(x);xyz[3*i+1]=pack(y);xyz[3*i+2]=pack(z);
    light[2*i]=byte(bright);
    light[2*i+1]=byte(hot?.63+.37*next():.055+.48*next());
  }
}

// Include both the catalogue hint and the chosen morphology. A prepared
// field from another seed, generator version or quality must be discarded.
const VERSION=1;
function complete(view,Type,count){
  return view instanceof Type&&view.length===count&&view.buffer instanceof ArrayBuffer&&
    view.buffer.detached!==true&&
    view.byteOffset===0&&view.buffer.byteLength===view.byteLength;
}

export function isGalaxyField(record,field,{lean=false,count=lean?9600:24000}={}){
  if(!record||!field||typeof lean!=='boolean'||!Number.isInteger(count)||count<0||
     count>250000||field.version!==VERSION||field.size!==SIZE||
     field.lean!==lean||field.count!==count||field.seed!==record.seed||
     field.type!==(record.type??null)||field.early!==(record.early??null)||
     field.thickness!==(record.thickness??null)||field.sourceFamily!==(record.family??null))return false;
  try {
    if(field.family!==galaxyParameters(record).family)return false;
  } catch(error) {
    if(error instanceof RangeError)return false;
    throw error;
  }
  return complete(field.pixels,Uint8Array,4*N)&&complete(field.position,Int16Array,3*count)&&
    complete(field.light,Uint8Array,2*count);
}

/** Keep scratch space in the worker. Only the three finished arrays travel. */
export function createGalaxyFieldBuilder(){
  const field=new Float32Array(4*N),noise=new Float32Array(4096);
  return function build(record,{lean=false,count=lean?9600:24000}={}){
    if(typeof lean!=='boolean'||!Number.isInteger(count)||count<0||count>250000)
      throw new RangeError('Invalid galaxy point budget');
    const p=galaxyParameters(record);
    const pixels=new Uint8Array(4*N),position=new Int16Array(3*count),light=new Uint8Array(2*count);
    atlas(field,noise,pixels,p);
    population(field,pixels,p,position,light);
    return {version:VERSION,size:SIZE,seed:p.seed,type:record.type??null,early:record.early??null,
      thickness:record.thickness??null,sourceFamily:record.family??null,family:p.family,lean,count,
      pixels,position,light};
  };
}

export function buildGalaxyField(record,options){
  return createGalaxyFieldBuilder()(record,options);
}
