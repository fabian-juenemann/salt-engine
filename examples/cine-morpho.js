// The jeweller's automaton. Each forewing has a separate hinge and a
// ridged enamel surface. Gold wires follow the same parameterisation as the
// cells below them, so the border never separates under a grazing view.
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {smooth,lerp,TAU} from '../engine/math.js';

const {cos,sin,PI}=Math;
const V=(x,y,z)=>new T.Vector3(x,y,z);
const contours=[
  [[.36,.62],[.77,.99],[1.23,1.21],[1.66,1.32],[1.82,1.27],[1.84,1.12],
   [1.79,.87],[1.7,.58],[1.61,.32],[1.48,.06],[1.31,-.13],[1.06,-.2],[.76,-.22]],
  [[1.05,.08],[1.29,-.06],[1.4,-.23],[1.38,-.47],[1.24,-.75],
   [1.02,-.96],[.79,-1.09],[.56,-1.14],[.35,-1.07],[.21,-.89],[.145,-.63],[.11,-.39]]
];
function skin(hind){
  const edge=new T.CatmullRomCurve3(contours[+hind].map(([x,y])=>V(x,y,0)));
  const pivot=hind?-.022:.096,cells=hind?11:12;
  return (u,v,offset=0)=>{
    const tip=edge.getPoint(v),rib=v*cells;
    const wave=sin(PI*u),hem=sin(PI*rib)**2;
    const reach=u-.017*u**6*hem*smooth(.28,.4,v);
    const x=lerp(.072,tip.x,reach);
    const y=lerp(pivot,tip.y,reach)+.071*wave*(1.-v*2);
    const z=(hind?-.085:.034)+offset+.148*wave-.047*x*x+.031*x*y+.018*hem*wave;
    return V(x,y,z)
  }
}
function patch(shape,hind,gpu,low){
  const cols=gpu?low?13:19:7,rows=(hind?11:12)*(gpu?low?3:5:2);
  const pos=[],uv=[],indices=[];
  for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
    const u=.016+.984*i/cols,v=j/rows;
    const p=shape(u,v);
    pos.push(p.x,p.y,p.z);uv.push(u,gpu?v+2*hind:(v+hind)*.5);
    const a=i+(cols+1)*j,b=a+cols+1;
    if(j<rows&&i<cols)indices.push(a,b,a+1,b,b+1,a+1)
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);geo.computeVertexNormals();
  return geo
}
function join(parts){
  const g=mergeGeometries(parts);
  for(const p of parts)p.dispose();
  return g
}
function wire(points,r,steps=12,sides=5){
  return new T.TubeGeometry(new T.CatmullRomCurve3(points),steps,r,sides)
}
function pearl(p,x,y=x,z=x,n=10){
  return new T.SphereGeometry(1,n,Math.max(4,n-3)).scale(x,y,z).translate(p.x,p.y,p.z)
}
// A cut oval stone. Each crown and pavilion facet has its own normal.
// UVs project onto the girdle. The table stays flat across its fan.
function sapphire(){
  const n=12,pos=[],uv=[];
  const point=(j,r,z)=>{
    const x=r*cos(TAU*j/n),y=r*sin(TAU*j/n);
    return [x*(1-.18*y*y),y,z]
  };
  function face(a,b,c){
    for(const [x,y,z]of [a,b,c]){
      pos.push(.075*x,.041+.162*y,.117+.076*z);
      uv.push(x*.5+.5,y*.5+.5)
    }
  }
  const rings=[[.456,.98,0],[.711,.78,.5],[1,.124,1],[.994,-.004,1],[.78,-.392,1.5]];
  const v=(j,[r,z,offset])=>point(j+offset,r,z);
  for(let i=0;i<n;i++){
    face([0,0,.98],v(i,rings[0]),v(i+1,rings[0]));
    for(let k=1;k<rings.length;k++){
      const a=rings[k-1],b=rings[k];
      face(v(i,a),v(i,b),v(i+1,a));
      face(v(i+1,a),v(i,b),v(i+1,b))
    }
    face([0,0,-1],v(i+1,rings.at(-1)),v(i,rings.at(-1)))
  }
  const cut=new T.BufferGeometry();
  cut.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  cut.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  cut.computeVertexNormals();
  return cut
}
function portrait(hind,shape,low){
  const rails=[],jewels=[],cells=hind?11:12;
  const row=fn=>Array.from({length:9},(_,i)=>fn(i/8));
  for(let j=0;j<=cells;j++){
    const thickness=j===0||j===cells?.013:j%3===0?.0085:.006;
    rails.push(wire(row(u=>shape(.025+.975*u,j/cells,.004)),thickness,low?8:17));
    if(j===cells||j<(hind?2:4))continue;
    const v=(j+.5)/cells;
    const r=hind?.915:.9+.018*cos(18*v);
    jewels.push(pearl(shape(r,v,.007),.023,.022,.019,7));
    if(!low){
      const gems=shape(r+.047,v,.003);
      rails.push(pearl(gems,.011,.011,.011,6));
      const root=.58+.083*cos(j*.96);
      rails.push(wire(row(t=>shape(root-.105*sin(t*PI), (j+t)/cells,.005)),.0047,10))
    }
  }
  for(const u of [1,.84]){
    const points=[];
    for(let i=0;i<=cells*3;i++)points.push(shape(u,i/(cells*3),.002));
    rails.push(wire(points,u===1?.013:.006,cells*(low?2:4)));
  }
  return [join(rails),join(jewels)]
}

// Angle-dependent reflected blue, warm transmitted rim and black margins.
// Texture derivatives fade the imbricated scale pattern at a distance.
const scales=`
  float hind=step(1.5,vUV.y);
  vec2 q=vec2(vUV.x,vUV.y-2.*hind);
  float r=q.x,v=q.y;
  float cell=v*(12.-hind),arc=sin(3.141593*fract(cell));
  float a=abs(dot(N,V));
  float dust=noiseAt(q*vec2(1.68,2.51));
  float wav=noiseAt(q*vec2(.085,.041));
  float grain=sin(r*1120.+4.7*arc+7.*dust);
  float weave=1.-smoothstep(.001,.006,fwidth(r));
  float band=sin(cell*6.283185*(.88+.12*r)+.75*wav);
  float incident=abs(dot(N,saltSun));
  float wave=.5+.5*cos(8.*r+1.6*arc-3.1*wav+10.*incident-10.*a);
  float prism=sat(.09+.33*a+.14*band+.27*(wav-.5)-.28*r+.49*wave);
  vec3 cobalt=mix(vec3(.026,.015,.11),vec3(.007,.08,.56),prism);
  vec3 blue=mix(cobalt,vec3(.005,.63,.52),smoothstep(.2,.94,prism));
  vec2 tiny=vec2(208.*r,184.*v);
  tiny.y+=.5*mod(floor(tiny.x),2.);
  float shingle=length((fract(tiny)-.5)*vec2(.73,1.02));
  float flake=smoothstep(.29,.55,shingle);
  blue*=.47+.31*arc+.54*dust+weave*(.12*grain-.19*flake);
  blue*=.11+.92*smoothstep(.04,.31,r);
  blue*=.48+.85*incident+.15*band;
  float border=.762+.06*arc+.017*wav-.15*(1.-smoothstep(.11,.32,v));
  float ink=smoothstep(border-.042,border+.012,r);
  float wire=1.-smoothstep(0.,.39,arc);
  float vein=smoothstep(.04,.3,r)*wire;
  vec3 night=vec3(.006,.011,.028)+vec3(.025,.037,.060)*dust;
  float seat=mix(.90+.018*cos(18.*v),.915,hind);
  vec2 p=vec2((r-seat)*28.,(fract(cell)-.5)*3.3);
  float dotField=(1.-smoothstep(.32,.68,length(p)))*smoothstep(.19,.42,v);
  float seam=sin(39.*r-1.6*arc+.7*wav);
  float glint=smoothstep(.86,1.,seam)*smoothstep(.54,.77,r)*(1.-ink);
  float small=1.-smoothstep(.035,.14,abs(r-.825-.014*arc));
  vec3 iridescence=mix(blue,night,sat(ink+.87*vein));
  base=mix(iridescence,vec3(.85,.59,.22),dotField*.8);
  base+=vec3(.02,.06,.065)*small*arc;
  rough=.212+.16*dust-.065*glint;
  metal=.42+.17*wav;
  float facet=.074*band+.085*(dust-.5);
  N=normalize(N+vec3(facet,-facet,.021*grain*weave));
  float back=sat(dot(-N,saltSun));
  float glow=(.15+.55*back+.34*(1.-saltDay))*(.63+.42*glint);
  emit=iridescence*glow+dotField*vec3(1.,.61,.21);
  if(fireOpal>.5){
    float gold=sat(1.3*iridescence.g+.62*iridescence.b);
    base=mix(night,vec3(.97,.28,.014),gold);
    emit=vec3(1.8,.51+.42*wave,.075)*(gold+.19*dotField);
  }
`;

export function morpho({scene,put,surface,panel,gpu,low,sun,tiles}){
  const puppet=new T.Group();
  scene.add(puppet);
  const gold=surface(0xf8bd68,.245,.91,{lamp:panel,grain:.11});
  const black=surface(0x153539,.247,.49,{lamp:panel,grain:.11});
  const pearlLight=surface(0xf9dda7,.15,.46,{emission:0xffbc66,intensity:.67,lamp:panel});
  const crystal=surface(0x003063,.113,.23,{lamp:panel,paint:`
    vec3 ray=refract(-V,N,.595);
    vec2 seat=vUV*2.-1.+ray.xy*.44;
    float facet=floor(atan(seat.y,seat.x)*1.909859+.5)*.5235988;
    vec2 radial=vec2(cos(facet),sin(facet));
    float path=abs(dot(seat,radial));
    float turn=dot(radial,ray.xy);
    float edge=smoothstep(.57,.98,path-.43*turn);
    float blue=.5+.5*cos(turn*5.+4.7*path+facet);
    float table=1.-smoothstep(.21,.36,path);
    float fire=pow(sat(dot(normalize(vec3(radial,.63)),-ray)),9.);
    base*=.43+.4*turn+.8*edge;
    emit=mix(vec3(.002,.021,.093),vec3(.014,.39,.61),blue)*(.29+.92*edge+.74*table);
    emit+=vec3(.18,1.,1.4)*fire+vec3(.036,.16,.29)*(1.-sat(dot(N,V)));
  `});
  const enamel=surface(0xffffff,.38,.32,{side:T.DoubleSide,paint:scales,
    uniforms:{fireOpal:{value:0}},fragmentHeader:'uniform float fireOpal;'});
  const amber=surface(0xff9a2c,.38,.32,{side:T.DoubleSide,paint:scales,
    uniforms:{fireOpal:{value:1}},fragmentHeader:'uniform float fireOpal;'});
  if(!gpu){
    enamel.map=tiles.blue;
    amber.map=tiles.gold;amber.color.setHex(0xffffff);
    crystal.color.setHex(0x41b6db)
  }
  const wings=[];
  for(let j=0;j<2;j++){
    const shape=skin(j),g=patch(shape,j,gpu,low);
    const [frame,gems]=gpu?portrait(j,shape,low):[];
    for(const sign of [-1,1]){
      const root=new T.Group();
      root.scale.x=sign;
      puppet.add(root);
      const wing=put(g,enamel,root);
      sun?.cast(wing);
      if(gpu){put(frame,gold,root);put(gems,pearlLight,root)}
      wings.push({root,sign,hind:j})
    }
  }
  const core=[pearl(V(0,.01,0),.13,.263,.124,gpu?20:7),pearl(V(0,.284,.008),.105,.115,.098,gpu?16:7)];
  const metal=[],light=[],stones=[];
  for(const side of [-1,1]){
    const tip=V(side*.406,.886,.103);
    metal.push(wire([V(side*.045,.34,.02),V(side*.089,.477,.03),V(side*.229,.716,.058),
      V(side*.34,.83,.08),tip],.01,gpu?16:6));
    light.push(pearl(tip,.024,.035,.025,gpu?11:6));
    core.push(pearl(V(side*.073,.294,.063),.056,.065,.052,gpu?14:6));
    metal.push(wire([V(0,.247,.062),V(side*.105,.126,.079),V(side*.097,-.062,.085),V(0,-.179,.092)],.021,gpu?12:6));
    if(!gpu)continue;
    light.push(pearl(V(side*.08,.317,.113),.007,.008,.006));
    metal.push(wire([V(side*.02,.282,.088),V(side*.04,.35,.08),
      V(side*.076,.358,.078),V(side*.12,.308,.085)],.007,9));
    metal.push(wire([V(side*.05,.229,.08),V(side*.08,.218,.088),
      V(side*.109,.253,.073)],.006,9));
    for(let j=0;j<3;j++){
      metal.push(wire([
        V(side*.053,.114-j*.11,-.018),V(side*(.21+j*.024),.204-j*.166,-.13),
        V(side*(.14+j*.04),-.073-j*.146,-.236),V(side*(.146+j*.077),-.28-j*.163,-.268)
      ],.009,10))
    }
  }
  for(let i=0;i<(gpu?8:5);i++){
    const step=gpu?.065:.105,y=-.19-i*step,r=.089-.006*i;
    core.push(pearl(V(0,y,-.009),r,step*.94,r,gpu?13:6));
    if(gpu){
      metal.push(new T.TorusGeometry(r*.993,.008,5,14).rotateX(PI/2).translate(0,y-.014,-.009));
      stones.push(pearl(V(0,y,r-.007),.018,.021,.014,7))
    }
  }
  const body=put(join(core),black,puppet);
  sun?.cast(body);
  put(join(metal),gold,puppet);put(join(light),pearlLight,puppet);
  put(sapphire(),crystal,puppet);
  if(gpu)put(join(stones),crystal,puppet)
  puppet.name='Der Falter';

  // At the first impact a second, smaller escapement opens. It shares
  // meshes with the first one, including its hinges, but has its own pose.
  const guest=puppet.clone();
  guest.name='Goldfalter';
  guest.traverse(mesh=>{if(mesh.material===enamel)mesh.material=amber});
  scene.add(guest);
  const perch=V(0,0,0);
  const course=new T.CatmullRomCurve3([V(-.05,3.57,-2.15),V(-1.24,3.5,-1.43),V(-1.63,2.74,.19),
    V(-.45,4.36,.55),V(1.51,4.23,1.52),V(2.04,3.15,2.31),V(1.24,3.18,2.42)]);
  const rest=V(0,0,0);
  return {puppet,guest,
    pose(w,orb,still){
      // A tiny rise, hesitation and downstroke. The wings open as the
      // escapement catches. All channels stop when the world clock stops.
      const rise=smooth(.176,.647,w),release=smooth(.68,1.18,w);
      const flight=Math.max(0,w-.68);
      const settle=smooth(2.94,4.35,w);
      const restY=orb.y+1.31;
      const x=.29*sin(w*5.2)*rise+1.65*sin(flight*1.94)*release;
      const y=lerp(restY,3.54+.36*sin(w*3.1),rise)+release*(.65*sin(flight*3.68)-.65);
      const z=lerp(orb.z+.56,1.84,rise)+release*(.53*sin(flight*3.32)+.32);
      puppet.position.set(x,y,z).lerp(rest.set(orb.x,restY,orb.z+.56),settle);
      if(still)puppet.position.copy(rest);
      const airborne=still?0:release*(1.-settle);
      const beat=TAU*(w*2.13+flight*.41);
      const flourish=sin(beat)*.43+.51;
      const spread=.48+.568*smooth(.035,.13,w)-.874*smooth(.151,.336,w)+.36*smooth(.384,.483,w)-.28*smooth(.493,.621,w);
      const angle=still?.35:lerp(lerp(spread,flourish,release),.29+.047*sin(w*7),settle);
      for(const wing of wings){
        const {root,sign,hind}=wing;
        const lag=hind?-.095-.082*cos(beat):0;
        root.rotation.set(0,-sign*(angle+(still?0:lag)),still?0:sign*.048*sin(beat-.35*hind),'YZX');
      }
      const bank=still?0:.32*sin(w*5.1)*airborne+.059*sin(w*6.17);
      puppet.rotation.set(.052+.27*airborne,-.208+.66*airborne*cos(w*3.62),-.073+bank,'YXZ');
      guest.visible=w>1.115;
      if(!guest.visible)return;
      const arrive=still?1:smooth(3.48,4.45,w);
      const pulse=still?0:sin(w*TAU*3.19);
      const open=still?.385:lerp(.57+.528*pulse,.34+.101*pulse,arrive);
      course.getPoint(smooth(1.115,4.08,w),guest.position);
      perch.set(.373,1.33,.515).applyQuaternion(puppet.quaternion).add(puppet.position);
      guest.position.lerp(perch,arrive);
      guest.scale.setScalar(.36*smooth(1.115,1.71,w));
      const yaw=still?0:sin(w*5.2)*(1.-arrive);
      guest.rotation.set(.06,-.32+.54*yaw,.297-.27*yaw,'YXZ');
      for(let j=0;j<wings.length;j++){
        const {sign,hind}=wings[j];
        guest.children[j].rotation.set(0,-sign*(open-.091*hind),sign*.047*pulse,'YZX')
      }
    }
  }
}
