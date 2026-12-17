import * as T from 'three';
import {random,clamp,smooth,TAU} from '../engine/math.js';
import {channel,gardenHeight as Y,leaf,chain,spouts} from './drainage-garden.js';
import {plantBanks} from './runoff-planting.js';

const {sin,cos,hypot,abs,max,min,PI}=Math;
const v=(...p)=>new T.Vector3(...p);
const color=(c,n=1)=>new T.Color(c).multiplyScalar(n);
// All copies of each ceramic, bronze, timber or rock share an immutable mesh.
import {staticBatch} from '../engine/batches.js';
import {RainChain,dropGeometry} from '../engine/rain-chain.js';
const forestCell=(x,y,z)=>x*x+z*z>32?1+Math.floor((Math.atan2(z,x)+Math.PI)*1.2732395):0;
function distort(g,amp){
  const p=g.attributes.position;
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i),k=1+amp*(sin(x*4.4+z*2.7)*cos(y*4.8-z*2.6)+.5*sin(y*5+x-z));
    p.setXYZ(i,x*k,y*k,z*k)
  }
  // Finite differences of the radial displacement give a continuous normal
  // even where the spherical UV unwrap splits a shared vertex.
  const norm=g.attributes.normal;
  const scale=(x,y,z)=>1+amp*(sin(x*4.4+z*2.7)*cos(y*4.8-z*2.6)+.5*sin(y*5+x-z));
  const q=v(),s=v(),w=v();
  for(let i=0;i<p.count;i++){
    q.fromBufferAttribute(p,i).normalize();
    const {x,y,z}=q,r=scale(x,y,z),h=.0001;
    s.set(scale(x+h,y,z)-r,scale(x,y+h,z)-r,scale(x,y,z+h)-r).divideScalar(h);
    s.addScaledVector(q,-s.dot(q));w.copy(q).addScaledVector(s,-1/r).normalize();
    norm.setXYZ(i,w.x,w.y,w.z)
  }
  return g
}
// A fan of lobes with a depressed navel. Top material has radial and branching veins.
function petasites(rows=17,n=95){
  const p=[],uv=[],idx=[];
  for(let y=0;y<=rows;y++)for(let x=0;x<=n;x++){
    const a=TAU*(x/n-.5),f=(.0001+y/rows),q=sin(9*a),rib=Math.pow(.5+.5*cos(a*9),2.6);
    const r=f*(.976+.073*q+.024*cos(26*a)+.014*cos(49*a)-.56*Math.pow(max(0,-cos(a)),17));
    p.push(r*sin(a)*.5,.124-.126*r*r+.04*rib*r-.072*Math.pow(1-f,4)+.011*sin(a*22)*r*r-.043*cos(a)*r,r*.544*cos(a));
    uv.push(x/n,y/rows);
    if(x&&y){const k=y*(n+1)+x;idx.push(k-n-2,k-n-1,k,k-n-2,k,k-1)}
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(idx);g.computeVertexNormals();return g
}
function star(){
  const p=[0,0,0],idx=[];
  // Seven palmate lobes with recessed sinuses and serrated margins.
  const radii=[.22,.55,1,.48];
  for(let j=0;j<7;j++)for(let k=0;k<4;k++){
    const a=(j-3+(k-2)*.154)*.7854;
    const r=radii[k]*[.46,.69,.906,1,.88,.72,.44][j];
    p.push(sin(a)*r,.105*sin(a*3.1)*r+.26*r*r,cos(a)*r);
    const m=j*4+k;idx.push(0,m+1,(m+1)%28+1)
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setIndex(idx);g.computeVertexNormals();return g
}
export function generateTeaHouse(light,images,lean,{wet,reflection,contacts,pressLeaf}){
  const root=new T.Group(),{stamp:S,beam:B,finish}=staticBatch(root,{threshold:65,cell:forestCell});
  const rand=random(829),s=()=>rand()*2-1;
  const cube=new T.BoxGeometry(),stone=distort(new T.IcosahedronGeometry(1,3),.084);
  const pebble=distort(new T.IcosahedronGeometry(1,0),.14),reed=new T.CylinderGeometry(.68,1,1,6,1,true);
  const round=new T.CylinderGeometry(1,1,1,14),ring=new T.TorusGeometry(1,.13,6,16),clay=new T.CylinderGeometry(1,1,1,10);
  const wood=light.surface({name:'Charred cedar',...images.cedar,roughness:.48,wet:false,grain:.124,reflection:.76,
    paint:`
      float exterior=smoothstep(-.39,.24,P.z);
      float wetCedar=saltWet*exterior*(.44+.51*max(0.,geometricNormal.y));
      base*=mix(vec3(1.02,.92,.79),vec3(.46,.395,.32),wetCedar);
      rough=mix(rough,.147,wetCedar);
      ao*=.38+.62*smoothstep(.04,1.,P.y);
    `,shade:`
      vec2 px=min(vUV,1.-vUV)/max(fwidth(vUV),vec2(.00003));
      float bevel=1.-smoothstep(.0,.87,min(px.x,px.y));
      color+=base*vec3(.24,.18,.09)*ao;
      color+=vec3(.098,.063,.029)*bevel*(.36+.64*sat(dot(V,N)));
    `});
  const rock=light.surface(wet.surface({name:'Wet basalt and moss',...images.rock,grain:.143,roughness:.84,
    normalScale:.84,reflector:reflection,reflection:1.35,
    paint:`
      float speck=noiseAt(P.xz*.169+P.yy*.094);
      float lichens=smoothstep(.39,.76,noiseAt(P.xz*.039+P.yy*.026)+.19*speck);
      float carpet=lichens*smoothstep(.08,.84,geometricNormal.y);
      base*=mix(vec3(.64,.62,.65),vec3(.69,1.29,.35),carpet);
      base+=carpet*speck*vec3(.042,.083,.012);
      ao*=.49+.51*smoothstep(-.67,.67,geometricNormal.y);
      rough=max(.28,rough);
    `,
    shade:`
      float veil=wetState.x*(1.-.77*carpet)*sat(geometricNormal.y*1.6+.48);
      color+=reflection*(.057+.174*pow5(1.-nv))*veil;
    `}));
  const slate=light.surface({name:'Glazed roof tile',roughness:.42,grain:.18,reflection:1.12,metalness:.15});
  const bronze=light.surface({name:'Patinated copper',metalness:.79,roughness:.31,grain:.24,reflection:1.29,
    paint:`
      float patina=smoothstep(.604,.91,noiseAt(P.xy*1.78+P.zz*.39)*.58+noiseAt(P.zy*.21)*.58);
      base=mix(base*vec3(.94,.83,.77),vec3(.044,.144,.103),patina*.64);
      rough+=patina*.079+.068*noiseAt(P.xy*.867);
    `,
    shade:`
      color+=vec3(.67,.285,.093)*(.29*pow5(1.-nv)+.076)*(1.-patina);
      color+=vec3(.76,.38,.16)*pow(sat(dot(R,normalize(vec3(-.67,.23,.47)))),39.);
    `});
  const lacquer=light.surface({name:'Vermilion',color:0xb62413,roughness:.49,grain:.11});
  const paper=light.surface({name:'Rice paper',color:0xf9cb72,shadow:false,reflection:.1,lamp:false,wet:false,roughness:.9,
    fragmentHeader:`
      float reedShadow(vec2 p,float side){
        p.x+=.014*sin(saltTime*1.41+.84*p.y)*p.y;
        float stem=1.-smoothstep(.007,.031,abs(p.x-p.y*.27));
        float joint=floor(p.y*4.)*.25;
        vec2 q=vec2(p.x-.27*joint,p.y-joint);
        float dir=side*(mod(joint*4.,2.)*2.-1.);
        q.x*=dir;
        float fan=0.;
        for(int i=0;i<3;i++){
          float t=float(i)*.46+.1;
          vec2 n=vec2(cos(t),sin(t));
          vec2 a=vec2(dot(q,n),dot(q,n.yx*vec2(-1.,1.)));
          a.y+=.39*a.x*a.x;
          vec2 b=(a-vec2(.159,.019))*vec2(7.3,36.);
          fan+=1.-smoothstep(.43,1.58,length(b));
        }
        return sat(stem+fan);
      }
    `,
    shade:`float pool=1.-smoothstep(.0,1.82,abs(P.y-1.6)+.55*abs(sin(P.x*2.)));
      float fleck=.84+.19*noiseAt(uv0*2.)+.07*noiseAt(uv0*vec2(.72,4.));
      float smallLamp=step(-.84,P.z);
      float falloff=.69+.39*max(0.,dot(N,V));
      float poolGlow=.37+.63*smoothstep(.0,.8,1.-abs(P.x+1.43)*.67);
      float lightEdge=.55+.45*smoothstep(1.25,1.9,P.y)*(1.-smoothstep(2.29,2.95,P.y));
      float warmth=1.0-.52*(1.-saltCloud);
      float flicker=1.+.014*sin(saltTime*3.4+P.x)+.009*sin(saltTime*6.7);
      color=mix((vec3(.49,.121,.026)+pool*vec3(2.38,.865,.24))*poolGlow*lightEdge,
        vec3(3.1,1.78,.71)*flicker,smallLamp)*fleck*vTint*falloff*warmth;
      if(smallLamp<.5){
        float veil=reedShadow(P.xy+vec2(1.41,-1.23),1.);
        veil+=reedShadow((P.xy+vec2(3.064,-1.13))*vec2(-.9,1.268),-1.);
        color*=1.-.33*sat(veil);
      }else{
        float fiber=.76+.24*noiseAt(P.xy*1.67+P.zz*.71);
        color*=fiber*(.694+.29*nv);
      }`});
  const foliage=light.surface({name:'Bamboo',side:T.DoubleSide,roughness:.76,reflection:.24,lamp:false,shadow:false,wet:false,
    world:`worldPos.x+=min(.14,.009*max(worldPos.y,0.))*sin(worldPos.z*.74+worldPos.x+.97*saltTime);`});
  const tintBark=0xa79e92;
  // Foundation, wraparound veranda and recessed sliding screens.
  S(cube,rock,-2.62,.49,-2.16,4.52,.83,2.78,0x928e87);
  S(cube,wood,-2.62,.965,-2.13,4.86,.138,3.37,0xfac7a2);
  for(let i=0;i<6;i++)S(cube,wood,-4.85+i*.9,.636,-.58,.155,.715,.171,0x897163);
  S(cube,wood,-2.62,.806,-.531,4.78,.191,.184,0x77634e);
  S(cube,rock,-1.47,.371,-.682,2.38,.644,.363,0x70695e);
  S(cube,wood,-1.47,.734,-.572,2.65,.093,.21,0x6a4830);
  S(cube,wood,-2.62,1.993,-2.29,4.37,2.14,2.46,0x755e57);
  for(let i=0;i<21;i++)S(cube,wood,-2.62,1.062,-3.74+.16*i,4.92,.068,.154,color(0xe4ccaa,.74+rand()*.37));
  for(let s=0;s<4;s++){
    const x=-4.23+s*1.07;
    S(cube,paper,x,2.018,-1.035,1.028,1.75,.034,color(0xffeed2,.54+rand()*.34));
    S(cube,wood,x,1.232,-.982,1.041,.245,.09,0xbca888);
    for(let i=-3;i<=3;i++)S(cube,wood,x+i*.172,2.12,-.994,abs(i)===3?.036:.016,1.575,.062,tintBark);
    for(let i=0;i<9;i++)S(cube,wood,x,1.38+.188*i,-.98,1.058,i%4?.013:.034,.046,tintBark)
  }
  for(const z of [-3.675,-.624])for(let i=0;i<4;i++){
    const x=-4.8+i*1.46;
    S(cube,wood,x,2.023,z,.141,2.4,.15,0x9b8169);
    S(cube,wood,x,1.28,z,.153,.032,.17,0xba9971);
    S(cube,wood,x,2.791,z,.163,.047,.18,0xba9971);
    S(cube,bronze,x,1.21,z,.153,.14,.164,0x5b625b);
    S(cube,lacquer,x,2.88,z,.29,.097,.238,0xbc8e7c);
    S(cube,wood,x,3.01,z,.45,.17,.4,tintBark)
  }
  for(let i=0;i<2;i++){
    const z=-2.785+i*.98;
    S(cube,paper,-.405,2.016,z,.08,1.58,.85,0xcfa77a);
    for(let j=0;j<7;j++)S(cube,wood,-.345,2.084,z-.426+j*.142,.09,1.758,.029,tintBark);
    for(let j=0;j<7;j++)S(cube,wood,-.332,1.3+.24*j,z,.073,.022,.86,tintBark)
  }
  for(const z of [-3.72,-.63])S(cube,wood,-2.56,3.045,z,4.96,.237,.19,0xc8afa0);
  const angle=Math.atan(.46);
  for(const side of [-1,1]){
    const z=-2.165+side*.9925,ax=angle*side;
    S(cube,wood,-2.56,3.526,z,5.29,.119,2.194,tintBark,ax);
    S(cube,slate,-2.56,3.633,z,5.29,.115,2.192,0x191d1b,ax);
    for(let i=0;i<35;i++){
      const x=-5.17+i*5.22/34,bend=.087*Math.pow((x+2.56)/2.64,4);
      const H=3.695+bend;
      S(clay,slate,x,H,z,.067,2.22,.067,color(0x474949,.83+.27*rand()),PI/2+ax);
      S(clay,slate,x,H-.456,z+.9925*side,.076,.084,.076,0x4b514c,PI/2+ax);
      S(clay,slate,x,H-.476,z+1.027*side,.041,.045,.041,0x1c2427,PI/2+ax);
      if(i%2===0)S(cube,wood,x,3.442,z,.088,.085,2.22,0xc6ae93,ax)
    }
    for(let i=0;i<8;i++){
      const q=(i+.25)/8;
      S(cube,slate,-2.56,4.172-.913*q,-2.165+q*1.985*side,5.3,.048,.095,0x202826,ax)
    }
  }
  S(clay,slate,-2.56,4.224,-2.165,.124,5.7,.124,0x40473e,0,0,PI/2);
  S(cube,bronze,-2.53,3.099,-.101,5.32,.109,.133,0x786146);
  for(const {from:[x,y,z]} of spouts){
    S(cube,bronze,x,y+.015,z-.074,.116,.031,.167,0xaa6540);
    for(const dir of [-1,1])S(cube,bronze,x+dir*.053,y+.052,z-.074,.013,.081,.167,0x9b5031)
  }
  for(let i=0;i<16;i++)S(cube,bronze,-4.99+i*.33,3.101,-.101,.022,.128,.145,0xa47249);
  // A kusari-doi catches overflow in a stack of flared copper cups.
  const [X,Z]=chain;
  const bell=new T.CylinderGeometry(.086,.029,.114,12,1,true);
  bronze.side=T.DoubleSide;
  for(let i=0;i<13;i++){
    const y=2.973-i*.211;
    S(bell,bronze,X,y,Z,1,1,1,0xb78050);
    S(ring,bronze,X,y+.054,Z,.083,.083,.046,0xe8a970,PI/2);
    S(ring,bronze,X,y-.094,Z,.036,.101,.05,0xca874d,0,i%2*PI/2+.24);
    S(ring,bronze,X,y-.171,Z,.027,.059,.044,0xb9835e,0,i%2*PI/2+1.5)
  }
  // Old stone lantern and two porch lanterns.
  function toro(x,y,z,k){
    for(const [h,r,thick,c] of [[.09,.312,.18,0xa19a85],[.21,.23,.087,0xa7a090],[.4,.125,.4,0xbebcad],
      [.58,.26,.092,0xaca68e],[.645,.31,.06,0x989784],[1.04,.367,.082,0xc4b893],[1.12,.29,.105,0xb2b49a],[1.2,.195,.09,0xc9c9b3]]){
      S(round,rock,x,y+h*k,z,r*k,thick*k,r*k,c)
    }
    S(stone,rock,x,y+1.331*k,z,.102*k,.135*k,.106*k,0x878675);
    S(cube,paper,x,y+.818*k,z,.324*k,.357*k,.324*k,0xffdb9c);
    for(const i of [-1,1])for(const j of [-1,1])
      S(cube,rock,x+i*.17*k,y+.83*k,z+j*.17*k,.063*k,.389*k,.063*k,0x99977e)
  }
  const lantern=[-1.153,1.03],base=Y(...lantern)-.057;
  toro(lantern[0],base,lantern[1],.872);
  contacts.stamp(lantern[0],base+.67,lantern[1],.334,.52,.33,.92);
  for(const x of [-4.085,-1.514]){
    S(round,bronze,x,2.862,-.434,.009,.47,.009,0x826957);
    S(round,paper,x,2.454,-.434,.156,.417,.156,0xffbe73);
    for(let i=0;i<10;i++)S(round,bronze,x,2.24+i*.047,-.434,.162,i%9===0?.049:.006,.162,0x744e24)
  }
  for(let i=0;i<6;i++)S(cube,wood,-2.34,.9-i*.122,-.341+i*.22,1.418,.139,.23,0xba9873);
  for(const x of [-2.88,-1.80])S(cube,wood,x,.472,.209,.091,.147,1.49,0x76513a,Math.atan(.122/.22));
  // Share the warmed instanced cedar shader with the veranda. A regular Mesh
  // would otherwise compile its first program when the sluice closes.
  const gate=new T.InstancedMesh(cube,wood,3);
  for(let i=0;i<3;i++){
    gate.setMatrixAt(i,new T.Matrix4().makeScale(1.238,.1,.152).setPosition(0,.054+i*.101,0));
    gate.setColorAt(i,color(0xe4ccaa,.81+i*.094))
  }
  gate.position.set(channel(1.6),.158,1.6);
  for(const dx of [-.61,.61]){
    const x=channel(1.6)+dx;
    S(cube,wood,x,.326,1.6,.115,.484,.181,0xb2ac9a);
    S(cube,bronze,x,.579,1.6,.122,.043,.19,0xcd975e);
    S(cube,bronze,x,.498,1.691,.086,.102,.017,0x876b43);
    S(round,bronze,x,.502,1.709,.021,.027,.021,0xd5905f,PI*.5);
    S(ring,bronze,x,.46,1.735,.033,.049,.03,0xb36a43);
    for(let i=0;i<4;i++)S(cube,bronze,x,.246+i*.042,1.693,.053,.006,.009,0xcdab6d);
    contacts.stamp(x,.315,1.6,.107,.27,.15,.86);
  }

  // Split pavers, fluvial stones, gravel and isolated moss hummocks.
  const path=[];
  for(let n=0;n<12;n++){
    const x=-2.32+.54*sin(n*.53),z=.52+n*.34,h=Y(x,z);
    path.push([x,z]);S(stone,rock,x,h+.037,z,.412+rand()*.136,.118,.254,color(0xe4e1d7,.68+rand()*.33),.068*s(),s()*.24,.054*s())
    contacts.stamp(x,h+.027,z,.47,.105,.244,.78)
  }
  for(const side of [-1,1])for(let n=0;n<27;n++){
    const z=-.43+n*.169,r=.47+rand()*.196+.433*smooth(.65,.16,abs(z))+.615*smooth(1,.41,abs(z-2.95));
    const x=channel(z)+side*r,k=.083+rand()*.116;
    if(abs(z-1.6)<.2)continue;
    if(z<-.19)continue;
    const h=Y(x,z)-k*.407;
    S(stone,rock,x,h,z,k*.912,k*(.55+.45*rand()),k*1.48,color(0xe9ebd2,.45+.6*rand()),s()*.31,s()*2,.14*s());
    contacts.stamp(x,h,z,k,k*.73,k*1.25)
  }
  for(let i=0;i<320;i++){
    const x=5.81*s(),z=4.34*s();
    if(x>=-3.68&&x<2.77&&z>-.95||x<.02&&z<-.84)continue;
    const k=.112+rand()**2*.618;
    const h=k*(.73+.37*rand()),c=color(0xecf5db,.44+.72*rand()),rx=s()*.4,ry=s()*2,rz=.21*s();
    if(x>-.37&&x<3.86&&z>-.84&&z<3.5)continue;
    S(stone,rock,x,Y(x,z)-k*.435,z,k,h,k*1.18,c,rx,ry,rz);
    contacts.stamp(x,Y(x,z)-k*.435,z,k,h,k*1.14)
  }
  for(let i=0;i<(lean?605:1460);i++){
    const x=.4+3.712*s(),z=1.56+2.56*s(),k=.018+.044*rand()**2;
    if(z<-.09)continue;
    S(pebble,rock,x,Y(x,z)-k*.42,z,k,k*.72,k*1.46,color(0xfffbe0,.37+.91*rand()),s(),s()*2,s());
    contacts.stamp(x,Y(x,z)-k*.42,z,k,k*.72,k*1.2,.58)
  }
  plantBanks(light,S,lean,contacts);
  // Bamboo leaf sprays in the middle distance.
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute([-.17,0,0,.17,0,0,.126,.42,.172,0,.74,.54,-.093,.44,.187,0,.415,.088],3));
  g.setIndex([0,5,1,1,5,2,2,5,3,3,5,4,4,5,0]);g.computeVertexNormals();
  const broad=petasites(),hero=petasites(37,226);
  const green=light.surface({name:'Butterbur',roughness:.43,wet:false,reflection:.68,side:T.DoubleSide,
    uniforms:{pressLeaf},vertexHeader:'uniform vec3 pressLeaf;',
    world:`
      float dist=length(worldPos.xz-pressLeaf.xy);
      worldPos.y-=pressLeaf.z*(1.-smoothstep(.0,.68,dist))*(.21+.79*uv.y);
    `,
    paint:`
      vec2 st=vec2((uv0.x-.5)*9.,uv0.y);
      vec2 plane=P.xz+P.yy*.135;
      float epidermis=noiseAt(plane*.86);
      float cells=noiseAt(plane*2.7+.011*epidermis);
      float fleck=noiseAt(plane*6.34);
      float blotch=noiseAt(plane*.144);
      float pore=smoothstep(.72,.93,epidermis*.67+cells*.33);
      float mid=(fract(st.x+.5)-.5)*max(.024,st.y);
      float side=abs(mid);
      float twig=st.y-side*(.521+.13*blotch)-side*side*.46+.011*epidermis;
      float branches=abs(fract(twig*11.4)-.5);
      float fine=(1.-smoothstep(.0,.011+fwidth(side),side))*(1.-st.y*.37);
      float fine2=1.-smoothstep(.0,.048+fwidth(branches),branches);
      float fine3=1.-smoothstep(.0,.077+fwidth(st.y),abs(fract(twig*39.-.78*branches+mid*21.)-.5));
      float relief=(.78*fine+.29*fine2+.115*fine3)*(.72+.42*blotch);
      float edge=smoothstep(.939,.995,st.y);
      vec3 veins=vec3(.286,.398,.087);
      base*=vec3(.93,1.,1.23)*(.451+.35*blotch+.258*epidermis+.19*cells+.073*fleck);
      base=mix(base,veins,relief*.604);
      base=mix(base,vec3(.196,.194,.019),pore*.36+edge*(.2+.67*pore));
      float coat=saltWet*(.82+.18*blotch);
      vec2 wrinkled=vec2(cells+fleck-1.,epidermis+blotch-1.);
      N=normalize(N+vec3(wrinkled.x,.0,wrinkled.y)*(.053+.09*(1.-coat)));
      rough=mix(.53,.194+cells*.052,coat)+.067*fine;
    `,
    shade:`
      float under=max(0.,dot(-N,saltSun));
      color+=base*(.162+under*.871);
      color+=reflection*(.042+.084*pow5(1.-nv))*coat;
    `});
  for(let i=0;i<14;i++){
    const [X,H,Z]=leaf,a=i*2.398,k=i?.358+rand()*.374:1,r=i?.44+rand()*.63:0;
    const x=X+r*sin(a),z=Z+r*cos(a),y=i?Y(x,z)+.13+rand()*.148:H;
    B(reed,green,[X,Y(X,Z)-.2,Z],[x,y+.034*k,z],.019*k,0x709a3c);
    S(i?broad:hero,green,x,y,z,k,k,k,color(i?0x629536:0x669732,i?.56+rand()*.6:1.074),i?.271*s():0,i?a:0,i?.31*s():0)
  }
  // Bamboo forest, at a distance only a trunk and a few leaf sprays each.
  const grass=[0x47632e,0x536e37,0x7d8b3a,0x75823f,0x536943];
  for(let n=0;n<(lean?144:295);n++){
    const a=TAU*rand(),r=5.53+rand()**1.5*15,x=sin(a)*r,z=cos(a)*r;
    const y=n%3?-.52:-1.6,d=.04+rand()*.096,h=13+rand()*9.68,leanX=s()*1.27,leanZ=s()*.83;
    const c=color(grass[n%5],.26+rand()*.74);
    B(reed,foliage,[x,y,z],[x+leanX,y+h,z+leanZ],d,c);
    if(r>13.5)continue;
    for(let j=0;j<9;j++){
      const t=.148+.063*j,p=x+leanX*t,q=z+leanZ*t,b=y+h*t;
      S(reed,foliage,p,b,q,d*1.037,.044,d*1.037,color(0x939d61,.6));
      if(j%2===0)continue;
      const a=rand()*TAU,D=.6+rand()*.49,x1=p+D*sin(a),z1=q+D*cos(a);
      B(reed,foliage,[p,b,q],[x1,b+.48,z1],.012,c);
      for(let i=0;i<8;i++)S(g,foliage,x1+.348*s(),b+.45+.095*s(),z1+.22*s(),.249,.43,.69,color(0x81963b,.39+rand()*.49),-2+rand(),a+s(),s())
    }
  }
  // Low branches carry a red maple canopy backlit against the weather.
  const maple=star();
  const leafMat=light.surface({name:'Maple',side:T.DoubleSide,roughness:.69,wet:false,reflection:.19,lamp:false,
    world:`worldPos+=.035*sin(saltTime*1.247+worldPos.x*1.46+worldPos.z)*saltWind;`,
    shade:`color+=.63*base*(.4+max(0.,dot(-N,saltSun)));`});
  const red=[0xef3521,0xaf1d0d,0xda2b0d,0xff621d,0x8b1315,0xd5350e,0x763221,0xff8f1b];
  const bark=light.surface({name:'Maple bark',...images.cedar,roughness:.88,grain:.38,reflection:.25});
  const branch=(start,end,k)=>B(reed,bark,start,end,k,0x635d5c);
  const pivot=[2.511,2.31,-1.62];
  branch([3.647,.085,-1.663],[3.14,1.655,-1.858],.275);branch([3.14,1.655,-1.858],pivot,.216);
  for(let i=0;i<7;i++){
    const a=i*TAU/7,b=[2.29+sin(a)*1.421,2.49+rand()*.756,-1.68+cos(a)*1.21];
    branch(pivot,b,.115);
    for(let j=0;j<6;j++){
      const angle=a+s(),q=.84+rand()*.74;
      const end=[b[0]+sin(angle)*q,max(2.16,b[1]+s()*.89),b[2]+cos(angle)*q];branch(b,end,.036);
      for(let k=0;k<4;k++){
        const f=[end[0]+.59*s(),end[1]+.28*s(),end[2]+.59*s()];branch(end,f,.012);
        for(let l=0;l<(lean?12:19);l++){
          const r=.083+rand()*.096;
          S(maple,leafMat,f[0]+.31*s(),f[1]+.163*s(),f[2]+.312*s(),r*.856,r,r,
            color(red[~~(rand()*red.length)],.52+rand()*.8),s()*.9,s()*PI,s()*.78)
        }
      }
    }
  }
  for(let i=0;i<64;i++){
    let x=2.953*s(),z=3.123*rand()+.39;
    if(abs(x-channel(z))<.523)continue;
    S(maple,leafMat,x,Y(x,z)+.035,z,.067,.041,.087,red[i%7],s()*.29,s()*3,s()*.163)
  }
  // A continuous distant ground surface closes the horizon below the canopies.
  const distant=light.surface({color:0x213a2f,roughness:1,shadow:false,reflection:.17,lamp:false,wet:false,side:T.DoubleSide});
  S(cube,distant,0,-.489,0,78,.56,78,0x728350);
  for(let n=0;n<63;n++){
    const a=TAU*n/63,r=9.8+rand()*4.82;
    S(stone,distant,sin(a)*r,-.49,cos(a)*r,3.8,1.3+rand()*3.43,4.2,0x99ac8a)
  }
  const built=finish();
  return {root,gate,maple,blade:built.find(obj=>obj.geometry===hero),point:[lantern[0]+.032,base+.717,lantern[1]+.016],
    dispose(){const seen=new Set();for(const obj of [root,gate])obj.traverse(o=>{
      if(o.isInstancedMesh)o.dispose();
      if(o.geometry&&!seen.has(o.geometry)){seen.add(o.geometry);o.geometry.dispose()}
    })}}
}

export function catchDrops(light,garden,pressLeaf){
  // One analytic chain draw and a single deterministic four-group bead pool.
  const thread=new RainChain(light,{origin:[chain[0],2.93,chain[1]],links:13,
    shade:`vec3 sky=vec3(.39,.58,.68)+vec3(.87,.75,.49)*pow(max(0.,-R.x),4.);
      color=color*.36+sky*(.16+.68*pow5(1.-nv))+.67*sky*pow(sat(dot(R,normalize(vec3(.24,.81,.45)))),12.);
      alpha=.48+.44*pow5(1.-nv);`});
  const bursts=thread.flow,rainAt=new T.Vector4();
  const a=dropGeometry([176,68,308,19],{seed:69});
  const m=light.surface({name:'Catchment drops',roughness:.082,wet:false,metalness:.34,shadow:false,reflection:2.22,opacity:.86,
    color:0x5d888f,uniforms:{flowIn:{value:bursts},wetAt:{value:rainAt},pressLeaf},
    vertexHeader:`attribute vec4 drop;uniform vec4 flowIn,wetAt;uniform vec3 pressLeaf;varying float onLeaf;`,
    fragmentHeader:'varying float onLeaf;',
    deform:`vec3 p=vec3(0.); float r=.0021+.007*drop.y,elong=1.;
      onLeaf=0.;
      if(drop.w<.5){
        float age=fract(drop.x+saltTime*(1.16+.38*drop.z));
        float angle=drop.y*6.2831853;
        p=vec3(-.27,3.073-age*(3.073-flowIn.z),-.085);
        float shift=.015+.034*drop.z+.009*sin(73.*p.y+angle);
        p.xz+=shift*vec2(cos(angle),sin(angle));
        r*=1.-smoothstep(flowIn.x-.06,flowIn.x+.01,drop.y);
        r*=.48;elong=1.3+drop.z*1.7;
      }else if(drop.w<1.5){
        float age=fract(drop.x+saltTime*(2.25+1.3*drop.y));
        float angle=drop.z*6.2831853;
        p=vec3(-.27,flowIn.z+.80*age*(1.-age)*drop.z,-.085);
        p.xz+=(.036+age*(.13+.14*drop.y))*vec2(cos(angle),sin(angle));
        r*=(1.-age*.68)*flowIn.x;elong=1.6;
      }else if(drop.w<2.5){
        float angle=(drop.x-.5)*5.92;
        float age=fract(drop.z+wetAt.w*(.024+.206*drop.y*drop.y));
        angle+=.013*sin(age*12.566+drop.x*24.);
        float rib=pow(.5+.5*cos(angle*9.),2.6);
        float travel=age+.036*sin(age*25.133);
        float f=.163+.837*min(1.,travel*1.065);
        float rad=f*(.976+.073*sin(9.*angle)+.024*cos(26.*angle)+.014*cos(49.*angle)-.56*pow(max(0.,-cos(angle)),17.));
        float y=.124-.126*rad*rad+.04*rib*rad-.072*pow(1.-f,4.)+.011*sin(angle*22.)*rad*rad-.043*cos(angle)*rad;
        p=vec3(1.57+.5*rad*sin(angle),.82+y,.22+.544*rad*cos(angle));
        r=(.0013+.003*drop.x+.0102*pow(drop.y,4.))*smoothstep(.0,.105,age)*wetAt.x;
        float free=smoothstep(.913,1.,age);
        p.y+=r*.25-.45*free*free;
        p.y-=pressLeaf.z*(1.-smoothstep(.0,.68,length(p.xz-pressLeaf.xy)))*(.21+.79*f);
        p.xz+=vec2(sin(angle),cos(angle))*free*.062;
        elong=.66+.232*drop.x+free*1.68;
        onLeaf=1.-free;
      }else{
        float age=fract(drop.x+saltTime*3.18);
        p=vec3(1.57+(drop.y-.5)*.045,.826-.46*age*age,.731+.065*age);
        r*=flowIn.y*step(drop.z,.23);elong=1.+1.8*age;
      }
      pos=p+pos*r*vec3(1.,elong,.76+.42*drop.z);
      if(r<.00008)pos=vec3(0.,-6.,0.);
      nor.y/=elong;`,
    shade:`
      float rim=pow5(1.-nv);
      vec3 direction=refract(-V,N,.7519);
      float glint=pow(sat(dot(R,normalize(vec3(-.41,.84,.43)))),22.);
      float opening=smoothstep(-.043,.31,R.y)*(.26+.97*noiseAt(R.xz*.083));
      float window=smoothstep(.27,.64,-R.x)*smoothstep(-.43,.44,-R.z);
      vec3 sky=vec3(.49,.84,1.12)*opening+vec3(1.28,.72,.24)*window;
      vec3 refracted=mix(vec3(.036,.088,.085),vec3(.024,.135,.023),onLeaf);
      float crescent=pow(sat(dot(N,normalize(vec3(.12,-.67,.62)))),5.);
      float focus=pow(sat(dot(-direction,normalize(vec3(.65,.39,.61)))),22.);
      refracted+=onLeaf*vec3(.152,.377,.032)*(crescent*1.41+focus*.85);
      color=refracted*(.6+.81*nv)+sky*(.16+.86*rim)+vec3(3.1,3.54,3.84)*glint;
      color+=vec3(.96,.81,.39)*crescent*.61;
      alpha=sat(.49+rim*.81+glint+onLeaf*.18);
    `});
  const drops=new T.Mesh(a,m);drops.frustumCulled=false;drops.renderOrder=9090;
  const mesh=new T.Group();mesh.add(thread.mesh,drops);
  return {mesh,update(dt){
    const c=garden.gutter,d=garden.petal;
    const index=garden.field.index(...chain);
    thread.update(dt,Math.sqrt(c.last*3800),garden.field.terrain[index]+garden.surface,Number(d.last>0));
    rainAt.x=d.basin.fill;rainAt.w+=dt*(clamp(garden.cover[garden.field.index(leaf[0],leaf[2])]*1.8)+abs(pressLeaf.value.z)*75);
    mesh.visible=thread.mesh.visible||bursts.y>.004||rainAt.x>.001
  },dispose(){a.dispose();m.dispose();thread.dispose()}}
}
