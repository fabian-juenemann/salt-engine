import * as T from 'three';
import {random,clamp,TAU} from './math.js';

// Local template in metres. The three species are
// Tilia, a narrow fastigiate oak and Platanus respectively.
const ground=.15,clearance=2.54,golden=2.39996323;
const {sin,cos,hypot,sqrt,PI,abs}=Math;
const vec=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const shift=(p,d,s)=>p.clone().addScaledVector(d,s);
const byte=x=>Math.round(255*clamp(x));
const mix=(a,b,t)=>a+(b-a)*t;
const horizon=(a,r=1)=>vec(r*cos(a),0,r*sin(a));

function texture(name,pixels,w,h,repeat=false){
  const map=new T.DataTexture(pixels,w,h,T.RGBAFormat);
  map.name=name;
  map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;
  if(repeat)map.wrapS=map.wrapT=T.RepeatWrapping;
  map.needsUpdate=true;
  return map
}

// Two twigs per species. The channels describe two small slopes, pigment
// and coverage. Filter all of them premultiplied so the masks retain their
// veins and highlights even when several leaves occupy a single pixel.
function foliageMap(n){
  const w=n*3,h=n*2,data=new Uint8Array(4*w*h);
  for(let type=0;type<3;type++)for(let variant=0;variant<2;variant++){
    const rng=random(324+type*17+variant*231),ox=type*n,oy=variant*n;
    function put(x,y,dx,dy,pigment){
      const i=4*((oy+y)*w+ox+x);
      data[i]=byte(.5+dx*.5);data[i+1]=byte(.5+dy*.5);
      data[i+2]=byte(pigment);data[i+3]=255
    }
    function twig(x,y,u,v,r){
      const dx=u-x,dy=v-y,len=hypot(dx,dy),count=Math.ceil(n*len*1.6);
      for(let j=0;j<=count;j++){
        const f=j/count,a=n*(x+dx*f),b=n*(y+dy*f),s=Math.max(.56,n*r*(1-f*.63));
        for(let l=Math.floor(b-s);l<=b+s;l++)for(let k=Math.floor(a-s);k<=a+s;k++){
          if(k<1||l<1||k>=n-1||l>=n-1||(k-a)**2+(l-b)**2>s*s)continue;
          put(k,l,-dy/len,dx/len,.105)
        }
      }
    }
    function leaf(x,y,angle,length){
      const dx=cos(angle),dy=sin(angle);
      // Leave empty texels between atlas cells and taper peripheral leaves.
      const hx=x+.59*length*dx,hy=y+.59*length*dy;
      length=Math.min(length,1.31*Math.min(hx,hy,1-hx,1-hy));
      if(length<.042)return;
      const k=n*length,lift=.49+.415*rng(),tilt=.64*(rng()-.5),twist=.63*(rng()-.5);
      const cx=n*x+.48*k*dx,cy=n*y+.48*k*dy,limit=.68*k;
      const left=Math.max(2,Math.floor(cx-limit)),right=Math.min(n-3,cx+limit);
      const bottom=Math.max(2,Math.floor(cy-limit)),top=Math.min(n-3,cy+limit);
      for(let j=bottom;j<=top;j++)for(let i=left;i<=right;i++){
        const a=(i+.5-n*x)/k,b=(j+.5-n*y)/k;
        const u=a*dx+b*dy,v=b*dx-a*dy,t=abs(v);
        if(u<=0||u>=1)continue;
        let rib=abs(((u-t*.55+1)*6.5)%1-.5)<.034||t<.015;
        if(type===0){
          // Broad, slightly asymmetric heart and a fine toothed margin.
          const radius=.553*Math.pow(sin(PI*u),.47)*(1.12-.69*u)+.011*sin(u*83);
          if(t>radius+v*.061||u<.071*Math.max(0,1-t*6))continue
        }else if(type===1){
          const radius=(.304+.065*cos(u*8.6*PI))*(.61+u*.58)*Math.pow(sin(PI*u),.44);
          if(t>radius)continue
        }else{
          const theta=Math.atan2(t,u-.389);
          const point=(1+cos(6.23*theta))*.5;
          const radius=.312+.082*cos(theta)+.213*point*point+.016*cos(31*theta);
          if(hypot(t,u-.389)>radius)continue;
          rib=abs(sin(theta*3.114))<.099&&theta<2.53
        }
        const mid=(t<.014?.12:rib?.048:0);
        const fold=Math.sign(v)*(.41-.6*t)+tilt,arch=(u-.56)*.49+twist;
        put(i,j,dx*arch-dy*fold,dy*arch+dx*fold,lift+.091*u+mid+fold*.104-t*.12)
      }
    }
    const leaves=[];
    function shoot(x,y,a,l){
      const t=.1*l,c=cos(a),s=sin(a);
      twig(x,y,x+t*c,y+t*s,.0033);
      leaves.push([x+t*c,y+t*s,a,l])
    }
    const bend=(variant?-.072:.063),mid=t=>.5+bend*sin(t*PI);
    for(let i=0;i<8;i++){
      const s=.032+.094*i,u=s+.094;
      twig(s,mid(s),u,mid(u),.012-.00082*i)
    }
    for(let i=0;i<5;i++)for(const d of [1,-1]){
      const x=.064+i*.134+(d===1?.051:0),y=mid(x);
      const dx=.132+.087*rng(),dy=d*(.184+.124*rng())*(1.-abs(i-2)*.119);
      const yaw=Math.atan2(dy,dx);
      twig(x,y,x+dx,y+dy,.0068);
      for(let j=0;j<4;j++){
        const f=.075+.207*j,turn=(j%2?1:-1)*d;
        shoot(x+dx*f,y+dy*f,yaw+turn*(.77+.43*rng()),.134+.061*rng())
      }
      shoot(x+dx*.92,y+dy*.92,yaw-.21+.42*rng(),.127+.068*rng())
    }
    shoot(.733,mid(.733),.23,.188);shoot(.761,mid(.761),-.41,.185);
    for(const args of leaves)leaf(...args)
  }
  return texture('Leaf relief and coverage',data,w,h)
}

function barkMap(n){
  const rng=random(193044),r=Float32Array.from({length:65536},rng);
  const height=new Float32Array(n*n),data=new Uint8Array(4*n*n);
  // Periodic value noise with independent horizontal and axial frequencies.
  function noise(x,y,w,h){
    const u=x*w,v=y*h,a=Math.floor(u),b=Math.floor(v);
    const dx=u-a,dy=v-b,s=dx*dx*(3-2*dx),t=dy*dy*(3-2*dy);
    const i=a&(w-1),j=(a+1)&(w-1),k=256*(b&(h-1)),l=256*((b+1)&(h-1));
    return mix(mix(r[k+i],r[k+j],s),mix(r[l+i],r[l+j],s),t)
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=i/n,y=j/n,p=j*n+i;
    const u=x+.043*noise(x,y,4,8)+.019*noise(x,y,16,16)+.006*noise(x,y,64,32);
    const grain=.45*noise(u,y,16,4)+.27*noise(u,y,32,8)+.16*noise(u,y,64,16)+.12*noise(u,y,128,64);
    const plates=.51*noise(u,y,8,16)+.27*noise(u,y,16,32)+.14*noise(u,y,32,64)+.08*noise(u,y,128,128);
    const crack=clamp(1-abs(grain-.417)*15);
    height[p]=clamp(.24+grain*.72+.16*rng()-.39*crack);
    data[4*p+2]=byte(height[p]);data[4*p+3]=byte(plates)
  }
  const m=n-1;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const p=j*n+i;
    data[4*p]=byte(.5+.97*(height[j*n+((i-1)&m)]-height[j*n+((i+1)&m)]));
    data[4*p+1]=byte(.5+.56*(height[((j-1)&m)*n+i]-height[((j+1)&m)*n+i]))
  }
  return texture('Bark slopes and plates',data,n,n,true)
}

// Use packed normal, colour and canopy UV buffers. A cell contains one
// timber/grille batch and one canopy batch regardless of the species mix.
function buffer(count,leaf,lean){
  const limit=count*(leaf?(lean?2600:4700):(lean?740:1260));
  const p=new Float32Array(limit*3),n=new Int16Array(limit*3),color=new Uint8Array(limit*3);
  const uv=leaf?new Uint16Array(limit*2):new Float32Array(limit*2),part=leaf?null:new Uint8Array(limit);
  const indices=limit<65535?new Uint16Array(limit*(leaf?2:6)):new Uint32Array(limit*(leaf?2:6));
  let used=0,cursor=0;
  function vertex(pos,normal,c,level,u,v,kind=0){
    const i=used++,j=i*3;
    if(i>=limit)throw RangeError('Tree vertex buffer exceeded');
    p[j]=pos.x;p[j+1]=pos.y;p[j+2]=pos.z;
    n[j]=Math.round(32767*normal.x);n[j+1]=Math.round(32767*normal.y);n[j+2]=Math.round(32767*normal.z);
    color[j]=byte(c.r*level);color[j+1]=byte(c.g*level);color[j+2]=byte(c.b*level);
    if(leaf){uv[2*i]=Math.round(65535*u);uv[2*i+1]=Math.round(65535*v)}
    else{uv[2*i]=u;uv[2*i+1]=v;part[i]=kind}
    return i
  }
  function triangle(a,b,c){
    if(cursor+3>indices.length)throw RangeError('Tree index buffer exceeded');
    indices[cursor++]=a;indices[cursor++]=b;indices[cursor++]=c
  }
  function quad(a,b,c,d){triangle(a,b,d);triangle(b,c,d)}
  function finish(padding){
    const g=new T.BufferGeometry();
    function attribute(name,array,size,normalized=false){
      g.setAttribute(name,new T.BufferAttribute(array.slice(0,used*size),size,normalized))
    }
    attribute('position',p,3);attribute('normal',n,3,true);attribute('color',color,3,true);
    attribute('uv',uv,2,leaf);if(part)attribute('treePart',part,1);
    g.setIndex(new T.BufferAttribute(indices.slice(0,cursor),1));
    g.computeBoundingSphere();g.boundingSphere.radius+=padding;
    return g
  }
  return {vertex,triangle,quad,finish,p,get count(){return used}}
}

// Parallel transport of the cross-section prevents twisted bark at elbows.
// Duplicate just the seam so u goes once around each trunk and side branch.
function limb(g,path,radii,sides,color,type,phase,main=false){
  const before=g.count,dir=vec(),u=vec(1,0,0),b=vec(),axis=vec(),pos=vec(),normal=vec();
  let length=0;
  for(let i=0;i<path.length;i++){
    const prev=Math.max(i-1,0),next=Math.min(i+1,path.length-1);
    dir.subVectors(path[next],path[prev]).normalize();
    if(abs(u.dot(dir))>.986)u.set(0,0,1);
    u.addScaledVector(dir,-u.dot(dir)).normalize();b.crossVectors(dir,u);
    const slope=(radii[prev]-radii[next])/Math.max(.001,path[next].distanceTo(path[prev]));
    if(i)length+=path[i].distanceTo(path[prev]);
    const knee=main?clamp(1-length*1.35):0;
    for(let k=0;k<=sides;k++){
      const a=TAU*k/sides;
      axis.copy(u).multiplyScalar(cos(a)).addScaledVector(b,sin(a));
      const d=1+.063*sin(3*a+phase+length*.89)+(.028+knee*.159)*cos(5*a+phase-length*.83);
      pos.copy(path[i]).addScaledVector(axis,radii[i]*d);
      normal.copy(axis).addScaledVector(dir,slope).normalize();
      const p=g.vertex(pos,normal,color,(main?.92:.78)+.09*sin(4*a+phase),
        k/sides+phase,length*(main?.41:.87)+phase,type);
      if(i&&k)g.quad(p-sides-2,p-sides-1,p,p-1)
    }
  }
  const last=before+(sides+1)*(path.length-1);
  for(let i=1;i<sides-1;i++)g.triangle(last,last+i,last+i+1)
}

function surround(g,rng,lean){
  const sides=lean?14:22,r=.453+.064*rng(),c=new T.Color(0x505751);
  const up=vec(0,1,0),point=vec(),normal=vec();
  const centre=g.vertex(vec(0,.176,0),up,c,.85,0,0,4);
  for(let i=0;i<=sides;i++){
    const a=TAU*i/sides,x=cos(a),z=sin(a);
    point.set(r*x,.144,r*z);normal.set(x,0,z);
    const b=g.vertex(point,normal,c,.55,x,z,3);
    normal.set(x,.39,z).normalize();point.y=.164;
    g.vertex(point,normal,c,1.12,x,z,3);
    point.set((r-.019)*x,.176,(r-.019)*z);
    g.vertex(point,up,c,1.31,x,z,4);
    if(i){g.quad(b-3,b-2,b+1,b);g.quad(b-2,b-1,b+2,b+1);g.triangle(centre,b+2,b-1)}
  }
  const phase=rng()*TAU;
  for(let i=0;i<(lean?4:6);i++){
    const start=phase+i*golden+.24*rng(),turn=i%2?-1:1;
    const tuft=horizon(start,.277+.072*rng());
    for(let j=0;j<(lean?6:11);j++){
      const a=start+turn*(rng()-.5)*5.45,w=.008+rng()*.012,h=(.089+.167*rng())*(i%3?.81:1);
      const base=tuft.clone().add(horizon(a,.044*rng()));base.y=.173;
      const tip=base.clone().add(horizon(a,h*.42));tip.y+=h;
      const across=horizon(a+PI/2,w);
      c.setHex(j%5?(j%2?0x82933e:0x5c792f):0xb39959);
      normal.set(cos(a),.58,sin(a)).normalize();
      const index=g.vertex(base.clone().sub(across),normal,c,.49,0,0,5);
      g.vertex(base.clone().add(across),normal,c,.45,1,0,5);
      if(!lean&&j%6===0){
        const mid=base.clone().lerp(tip,.39);mid.y+=h*.18;
        g.vertex(mid.clone().sub(across),normal,c,.92,0,.57,5);
        g.vertex(mid.add(across),normal,c,.86,1,.57,5);
        g.vertex(tip,normal,c,1.19,.5,1,5);
        g.quad(index,index+2,index+3,index+1);g.triangle(index+2,index+4,index+3)
      }else{
        g.vertex(tip,normal,c,1.21,.5,1,5);
        g.triangle(index,index+2,index+1)
      }
    }
  }
}

const pigments=[
  [0x625746,0x345d3d,0x769a4b],
  [0x565040,0x2a503c,0x61884b],
  [0x847964,0x355d3d,0x839d55]
];

function framework(g,rng,h,r,type,lean){
  const end=h+ground,bottom=ground+clearance,depth=end-bottom;
  const oak=type===1,plane=type===2;
  const tilt=horizon(rng()*TAU,r*(.068+rng()*(oak?.062:.119)));
  const curve=horizon(rng()*TAU,.094+.139*rng());
  const phase=rng()*TAU;
  const base=(h*.0137+.049+(plane?.015:0))*(.93+.14*rng());
  const ys=[.143,.286,.72,1.18,1.73,2.26,2.52,bottom+.17*depth,bottom+.4*depth,bottom+.64*depth,bottom+.86*depth];
  const spine=ys.map(y=>{
    const f=y/end,p=tilt.clone().multiplyScalar(f*f).addScaledVector(curve,sin(f*4)*Math.min(1,f*3));
    p.y=y;return p
  });
  const color=new T.Color(pigments[type][0]).multiplyScalar(.86+.27*rng());
  limb(g,spine,[1.46,1.24,1,.947,.985,.883,.85,.67,.47,.273,.086].map(w=>base*w),lean?8:12,color,type,phase,true);
  function centre(f){
    const y=bottom+f*depth;
    for(let i=1;i<ys.length;i++)if(y<=ys[i])
      return spine[i-1].clone().lerp(spine[i],(y-ys[i-1])/(ys[i]-ys[i-1]));
    const out=spine.at(-1).clone();out.y=y;return out
  }
  const nodes=[];
  function cluster(point,parent,size){
    nodes.push({point,axis:point.clone().sub(parent).normalize(),size})
  }
  const count=oak?10:9;
  for(let i=0;i<count;i++){
    const f=(i+.41*rng())/count;
    const angle=phase+golden*i+(rng()-.5)*(plane?.55:.39);
    const level=oak?.133+.731*f:plane?.235+.539*f:.194+.61*f;
    const envelope=oak?.79-.28*f*f:plane?.702+.164*sin(f*PI):.878-1.33*(f-.469)**2;
    const reach=r*envelope*(.89+.19*rng());
    const start=centre(.009+f*(oak?.64:plane?.39:.49));
    const elbow=start.clone().lerp(centre(level),.52).add(horizon(angle+.27,reach*(plane?.44:.31)));
    const tip=centre(level).add(horizon(angle,reach));
    const fork=elbow.clone().lerp(tip,.57).add(horizon(angle+PI/2,(rng()-.5)*.37));
    elbow.y+=r*(plane?.066:.018)*rng();fork.y-=.042*r*rng();
    const d=base*(plane?.528:oak?.29:.402)*(1-.56*f);
    const path=lean?[start,elbow,tip]:[start,elbow,fork,tip];
    limb(g,path,(lean?[1,.57,.126]:[1,.74,.38,.119]).map(w=>w*d),lean?4:6,color,type,angle);
    cluster(tip,elbow,.99);
    for(const sign of [-1,1]){
      const target=clamp(level+(sign>0?.082:-.045)+.147*(rng()-.5),.134,.869);
      const q=angle+sign*(.39+.315*rng());
      const tip2=centre(target).add(horizon(q,reach*(.54+.34*rng())));
      const branch=lean?elbow:(sign>0?elbow:fork);
      const knuckle=branch.clone().lerp(tip2,.59).add(horizon(q+.72*sign,.072));
      knuckle.y-=.065;
      limb(g,lean?[branch,tip2]:[branch,knuckle,tip2],
        (lean?[.54,.12]:[.5,.29,.089]).map(w=>w*d),lean?3:4,color,type,q);
      cluster(tip2,branch,.83+.17*rng())
    }
  }
  const apex=spine.at(-1);
  cluster(apex,spine.at(-2),1.07);
  for(let i=0;i<3;i++){
    const a=phase+i*TAU/3+.21*rng();
    const tip=centre(.784+.094*rng()).add(horizon(a,r*(oak?.195:plane?.551:.452)));
    limb(g,[spine.at(-2),tip],[base*.149,.012],lean?3:4,color,type,a);
    cluster(tip,spine.at(-2),.944)
  }
  return nodes
}

// Distribute shoots in a loose shell about each terminal bud. Orient every
// shoot once in world space, folding a fraction along their midpoints.
function foliage(g,nodes,rng,h,r,type,lean){
  const count=lean?(type===1?15:16):(type===1?26:28);
  const base=ground+clearance,depth=h-clearance,oak=type===1;
  const cool=new T.Color(pigments[type][1]),warm=new T.Color(pigments[type][2]);
  const hue=(rng()-.5)*.38;
  const scale=sqrt(r*depth)*(lean?.223:.186);
  const offset=vec(),along=vec(),across=vec(),bend=vec(),center=vec(),point=vec(),out=vec(),normal=vec();
  const c=new T.Color();
  for(const node of nodes){
    const phi=rng()*TAU;
    const turn=(rng()-.5)*.21;
    for(let j=0;j<count;j++){
      const a=phi+j*golden+.27*rng(),v=(j+.17+.66*rng())*2/count-1;
      const d=sqrt(1-v*v)*r*(.158+.116*rng());
      offset.set(cos(a)*d,v*depth*(oak?.142:.117),sin(a)*d).multiplyScalar(node.size);
      center.copy(node.point).add(offset);
      const sweep=.79*sin(phi+j*1.73)+.37*cos(phi-1.42*j);
      along.copy(offset).normalize().multiplyScalar(.38).addScaledVector(node.axis,.744);
      along.x-=sin(a)*sweep;along.z+=cos(a)*sweep;
      along.y+=oak?.46:(type===0?-.395:-.243)+.181*cos(a);
      along.normalize();
      across.set(-along.z,0,along.x).normalize().applyAxisAngle(along,(rng()-.5)*PI);
      bend.crossVectors(along,across);
      const vertical=(center.y-base)/depth,radial=hypot(center.x,center.z)/r;
      const light=.47+.23*vertical+.23*radial+.18*rng();
      const exposure=clamp(.118+.52*vertical+.14*v+.39*(rng()-.5)+hue+turn);
      c.copy(cool).lerp(warm,exposure);
      const len=scale*(.859+.324*rng())*node.size;
      const width=len*(.689+.201*rng());
      out.set(center.x/r,(vertical-.28)*1.44,center.z/r);
      normal.copy(offset).normalize().multiplyScalar(.53).add(out);
      normal.y+=.253;
      normal.normalize();
      const variant=rng()>.5?1:0;
      const folded=j%(lean?6:3)===0;
      const curve=len*(rng()-.5)*.214;
      const first=g.count;
      for(let k=0;k<=(folded?2:1);k++){
        const u=folded?k*.5:k;
        for(let l=0;l<=1;l++){
          point.copy(center).addScaledVector(along,len*(u-.5)).addScaledVector(across,width*(l-.5));
          if(u===.5)point.addScaledVector(bend,curve);
          g.vertex(point,normal,c,light*(.826+.279*u),(type+.003+.994*u)/3,(variant+.003+.994*l)/2)
        }
        const i=first+k*2;
        if(k)g.quad(i-2,i,i+1,i-1)
      }
    }
  }
}

function tree(wood,leaves,item,seed,lean,grates){
  const [x,z,height,type,radius]=item;
  // Per-tree seeds keep a neighbouring crown unchanged if trees are inserted.
  const key=seed^Math.imul(Math.round(1000*x),73856093)^Math.imul(Math.round(1000*z),19349663);
  const start=wood.count,begin=leaves.count;
  if(grates)surround(wood,random(key^721),lean);
  const trunk=wood.count;
  const nodes=framework(wood,random(key^154),height,radius,type,lean);
  foliage(leaves,nodes,random(key^7252),height,radius,type,lean);

  // Fit the natural envelope without clipping individual twigs. Carry the
  // same deformation into their supports, fading it out at the root plate.
  let low=Infinity,high=-Infinity,r2=0;
  for(let i=begin*3;i<leaves.count*3;i+=3){
    const p=leaves.p;
    low=Math.min(low,p[i+1]);high=Math.max(high,p[i+1]);
    r2=Math.max(r2,p[i]*p[i]+p[i+2]*p[i+2])
  }
  const widen=radius/sqrt(r2),rise=(height-clearance)/(high-low);
  for(const g of [wood,leaves]){
    const p=g.p;
    for(let j=g===wood?start:begin;j<g.count;j++){
      const k=j*3,y=p[k+1];
      const f=g===leaves?1:j<trunk?0:clamp((y-.55)/Math.max(1.7,low-.55));
      const scale=mix(1,widen,f);
      p[k]=x+p[k]*scale;p[k+1]=mix(y,ground+clearance+(y-low)*rise,f);p[k+2]=z+p[k+2]*scale
    }
  }
}

// Shared world-space forcing. The trunk stays rooted, while the wind
// reaches the trees along the avenue at slightly different times.
const uniformsGLSL='uniform vec4 avenueWind;\n';
const bendGLSL=`
  float phase=worldPos.x*.327+worldPos.z*.59;
  float gust=sin(avenueWind.x*1.53-phase)+.41*sin(avenueWind.x*2.83-phase*.71);
  float sway=smoothstep(2.5,8.75,position.y);
  worldPos.xz+=avenueWind.yz*(sway*(.063+.081*gust));
`;
const leavesGLSL=bendGLSL+`
  float freeTip=fract(uv.x*3.);
  float flutter=sin(avenueWind.x*4.44+dot(worldPos,vec3(3.3,1.76,2.1)));
  worldPos.xz+=avenueWind.yz*(.042*flutter*freeTip);
  worldPos.y+=(.014*flutter-.013*avenueWind.w)*freeTip*length(avenueWind.yz);
`;
const clip=.349;

function materials(light,atlas,bark,wind,dusk,shade){
  const uniforms={avenueWind:wind,avenueDusk:dusk};
  const common={vertexColors:true,soft:false,side:T.DoubleSide,environment:false,
    roughness:.74,wet:false,reflection:.17,uniforms,fragmentHeader:'uniform float avenueDusk;\n'};
  const leaves=light.surface({...common,name:'Tree crown',map:atlas,alphaTest:clip,
    vertexHeader:uniformsGLSL,world:leavesGLSL,
    coat:`
      vec3 sprig=texel.rgb/max(.08,texel.a);
      vec2 relief=sprig.rg*2.-1.;
      float blade=smoothstep(.15,.32,sprig.b);
      // The envelope provides continuous lighting over many intersecting
      // sprays. Turning the camera around a twig cannot flip this normal.
      geometricNormal=normalize(vNorm);
      N=normalize(geometricNormal+vec3(relief.x,relief.y,.39*relief.x-.31*relief.y)*.65);
      vec3 young=vTint*vec3(1.01,1.,.90);
      base=mix(vec3(.047,.031,.015),mix(vTint,young,sprig.b)*(.146+1.159*sprig.b),blade);
      base*=mix(vec3(1.),vec3(.71,.81,.94),max(avenueDusk,saltWet));
      rough-=saltWet*.22*blade;
    `,
    shade:`
      float forwardLeaf=pow5(sat(dot(-V,saltSun)));
      float backlit=sat(dot(-N,saltSun));
      float alight=(.014+.061*backlit+.155*forwardLeaf)*(.29+.71*shadow);
      color+=blade*base*saltEnergy*vec3(1.37,1.08,.61)*alight;
      color+=blade*base*vec3(.034,.051,.038)*(.49+.51*saltDay);
      alpha=1.;
    `+shade});
  const wood=light.surface({...common,name:'Trunks and grilles',
    uniforms:{...uniforms,avenueBark:{value:bark}},
    vertexHeader:uniformsGLSL+'attribute float treePart;\nvarying vec2 vStem;\n',
    world:bendGLSL+`
      vStem=vec2(treePart,position.y);
      if(treePart>4.5)worldPos.xz+=avenueWind.yz*(.012*gust+.011)*uv.y;
    `,
    fragmentHeader:common.fragmentHeader+'uniform sampler2D avenueBark;\nvarying vec2 vStem;\n',
    coat:`
      float vPart=vStem.x;
      if(vPart<2.5){
        vec2 barkUv=uv0*vec2(1.,1.47);
        vec4 fleck=texture2D(avenueBark,barkUv*vec2(3.,3.84));
        vec4 cut=texture2D(avenueBark,barkUv+vec2(fleck.a*.018,.0));
        vec2 groove=(cut.rg-.5)*2.+(fleck.rg-.5)*.49;
        vec3 across=normalize(vec3(N.z,.001,-N.x));
        // Larger lenticels and the dark lip of a healed pruning cut.
        vec2 mark=fract(uv0*vec2(2.,1.17)+vec2(.165,.23))-.5;
        float scar=length(mark*vec2(6.39,17.1))+.22*(cut.a-.5);
        float rim=(1.-smoothstep(.064,.217,abs(scar-.68)))*smoothstep(.18,.76,vStem.y);
        float patchy=step(1.5,vPart)*smoothstep(.15,1.68,vStem.y);
        float plate=smoothstep(.34,.406,cut.a)*.36+smoothstep(.525,.563,cut.a)*.64;
        vec3 flake=mix(vec3(.385,.55,.31),vec3(1.71,1.75,1.62),plate);
        float ridge=smoothstep(.264,.88,cut.b+.29*(fleck.b-.58));
        base*=mix(vec3(.17+1.27*ridge),flake*(.64+.57*ridge),patchy);
        base*=(1.-.54*rim)*(.80+.273*fleck.b);
        float moss=(1.-smoothstep(.21,.89,vStem.y))*smoothstep(.32,.68,cut.a);
        base=mix(base,vec3(.033,.043,.018),moss*.71);
        N=normalize(N+(.76-.53*patchy)*(across*groove.x+vec3(0.,groove.y,0.)));
        rough=.849-.17*saltWet;
        ao*=.38+.62*smoothstep(.16,.88,vStem.y);
      }else if(vPart<4.5){
        float rad=length(vUV);
        float slot=0.;
        if(vPart>3.5){
          float beam=abs(sin(14.*atan(vUV.y,vUV.x+.00001)));
          float angular=clamp(fwidth(beam),.032,.57);
          float angularGap=smoothstep(.46-angular,.46+angular,beam);
          float delta=min(abs(rad-.51),abs(rad-.807));
          float edge=clamp(fwidth(rad),.009,.12);
          slot=angularGap*(1.-smoothstep(.097-edge,.097+edge,delta));
          base+=vec3(.038,.025,.014)*(1.-smoothstep(.017,.039,abs(rad-.663)));
          slot=max(slot,1.-smoothstep(.31,.377,rad));
        }
        base=mix(base,vec3(.018,.012,.007),slot);
        metal=.63*(1.-slot);rough=.49+.46*slot-.14*saltWet;
        ao*=.84-.38*slot;
      }else{
        N=normalize(N+vec3(0.,.39,0.));ao*=.91;
      }
    `,shade});
  if(!light.shadow)return {wood,leaves};

  // SunCache draws an override material. Supply its existing pass with
  // the actual cut-outs and the same deformed vertices, using shared buffers.
  const contact=light.shadow.contact;
  const shadow=new T.ShaderMaterial({name:'Leaf shadow',side:T.DoubleSide,
    uniforms:{avenueWind:wind,mask:{value:atlas}},colorWrite:contact,
    vertexShader:uniformsGLSL+`
      varying vec2 vUV;
      void main(){
        vec3 worldPos=(modelMatrix*vec4(position,1.)).xyz;
        ${leavesGLSL}
        vUV=uv;
        gl_Position=projectionMatrix*viewMatrix*vec4(worldPos,1.);
      }`,
    fragmentShader:`
      #include <packing>
      uniform sampler2D mask;
      varying vec2 vUV;
      void main(){
        if(texture2D(mask,vUV).a<${clip})discard;
        gl_FragColor=${contact?'vec4(packDepthToRG(gl_FragCoord.z),0.,1.)':'vec4(0.)'};
      }`});
  shadow.allowOverride=false;
  return {wood,leaves,shadow}
}

// Stable position hashes keep existing crowns intact when another cell changes.
// Cells use real mesh bounds, so every eye, reflection and shadow pass culls
// independently. Never hide an entire cell from just one camera's frustum.
export function plantTrees({root,lighting,trees=[],seed=1701,lean=false,dusk=0,
  cell=null,cellSize=40,elevation=0,grates=false,shade='',externalMeshes=false}={}){
  if(!root?.isObject3D||!lighting?.surface||!lighting.uniforms?.saltWind)
    throw TypeError('Expected a Three root and Lighting');
  if(!Array.isArray(trees)||cell!==null&&typeof cell!=='function'||typeof shade!=='string')
    throw TypeError('Expected an array of trees, optional cell function and GLSL shade string');
  const evening=typeof dusk==='number'?{value:dusk}:dusk;
  if(!Number.isSafeInteger(seed)||!Number.isFinite(cellSize)||cellSize<=0||
    !Number.isFinite(elevation)||!Number.isFinite(evening?.value))
    throw RangeError('Invalid tree seed, cell size, elevation or dusk');
  const bins=new Map(),meshes=[];
  for(let i=0;i<trees.length;i++){
    const entry=trees[i];
    if(!Array.isArray(entry)||entry.length!==5)
      throw RangeError('trees['+i+'] requires [x,z,height,species,radius]');
    const [x,z,h,type,r]=entry;
    if(![x,z,h,r].every(Number.isFinite)||h<=clearance||r<=0||![0,1,2].includes(type))
      throw RangeError('trees['+i+'] requires finite x,z, height above 2.54, species 0..2 and positive radius');
    const key=cell?cell(x,z):Math.floor(x/cellSize)+','+Math.floor(z/cellSize);
    if(typeof key!=='string'&&!Number.isFinite(key))throw RangeError('Invalid cell for trees['+i+']');
    let items=bins.get(key);
    if(!items)bins.set(key,items=[]);
    items.push(entry)
  }
  if(!trees.length)return {count:0,cells:0,meshes,update(){},dispose(){}};
  const wind={value:new T.Vector4()},atlas=foliageMap(lean?128:256),bark=barkMap(lean?128:256);
  const mats=materials(lighting,atlas,bark,wind,evening,shade);
  const layer=lighting.shadow?.layer,crowns=[];
  let cells=0,disposed=false;
  function add(geo,material){
    const mesh=new T.Mesh(geo,material);
    mesh.name=material.name;mesh.matrixAutoUpdate=false;
    mesh.position.y=elevation-ground;mesh.updateMatrix();
    meshes.push(mesh);return mesh
  }
  function update(time,weather){
    if(disposed)return;
    const flow=weather?.flow||lighting.uniforms.saltWind.value;
    const scale=1/Math.max(1,hypot(flow.x,flow.z));
    wind.value.set(time,flow.x*scale,flow.z*scale,clamp(weather?.rain??lighting.uniforms.saltRain.value));
    // A caller can register the parent with SunCache after planting.
    // Avoid also submitting a solid rectangle for each animated cut-out.
    if(mats.shadow)for(const mesh of crowns)mesh.layers.disable(layer)
  }
  function release(){
    for(const mesh of meshes){
      mesh.removeFromParent();
      if(mesh.material!==mats.shadow)mesh.geometry.dispose()
    }
    for(const mat of Object.values(mats))mat.dispose();
    lighting.shadow?.invalidate()
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    if(!externalMeshes)release();
    atlas.dispose();bark.dispose();meshes.length=crowns.length=0
  }
  try{
    // Bound scratch allocation even if every crown falls into one cell.
    const keys=Array.from(bins.keys());
    if(cell&&keys.every(Number.isFinite))keys.sort((a,b)=>a-b);
    for(const key of keys)for(let i=0,items=bins.get(key);i<items.length;i+=64){
      const size=Math.min(items.length-i,64);
      const wood=buffer(size,false,lean),leaves=buffer(size,true,lean);
      for(let j=i;j<i+size;j++)tree(wood,leaves,items[j],seed,lean,grates);
      const trunk=add(wood.finish(.19),mats.wood);
      const geo=leaves.finish(.24);
      crowns.push(add(geo,mats.leaves));
      if(mats.shadow){
        trunk.layers.enable(layer);
        add(geo,mats.shadow).layers.set(layer)
      }
      cells++
    }
    update(0);
    for(const mesh of meshes)root.add(mesh);
    lighting.shadow?.invalidate()
  }catch(error){
    release();atlas.dispose();bark.dispose();throw error
  }
  return {count:trees.length,cells,meshes,update,dispose}
}
