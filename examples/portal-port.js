// Stave boathouses on piles, each assembled in a local shoreline frame.
// One timber batch. One instanced draw for all furnished cabin windows.
import {Color,DoubleSide,InstancedBufferAttribute,InstancedMesh,MeshBasicMaterial,Object3D,
  PlaneGeometry,ShaderMaterial} from 'three';
import {WindowDepth} from '../engine/window-depth.js';
import {shoulderLight} from './portal-light.js';
import {Batch,flares,pi,random,sin,cos,shafts,turn,vec} from './portal-art.js';
import {moon} from './portal-layout.js';

const tar=0x49332b,beam=0x815e47,trim=0xe6d6c1,snow=0xf2f9ff,slate=0x373c46;
const houses=[
  // Angle from the view axis, radius, turn, sill, width, eaves, length, paint, doors.
  [ 13.7,23.71,-.06,.22,3.04,2.38,4.21,0xc45c33,false],
  [ 37.6,22.26, .08,.09,3.54,2.27,4.75,0xc53921,true],
  [ 49.8,23.92,-.31,.43,4.08,3.25,3.54,0xe89c43,false],
  [ 60.2,22.67, .21,.21,2.58,2.18,3.95,0xc64827,false],
  [-13.9,22.78,-.18,.37,3.57,2.61,4.46,0xb63821,false],
  [-24.8,22.52, .03,.24,2.86,2.32,4.54,0xc54527,false],
  [-34.6,23.21, .29,.25,3.19,2.96,4.65,0xaf341e,true],
  [-51.8,22.49,-.16,.11,3.59,2.14,4.41,0xe3aa54,true],
  [-61.6,23.48, .19,.35,3.03,2.48,3.78,0xc4482e,false],
  [-74.8,23.06, .48,.22,4.17,2.34,4.57,0xae3826,false]
];

function villageMaterial(room,noise){
  const wood=room.inventory.maps.get('post')?.maps.color;
  return new ShaderMaterial({
    vertexColors:true,side:DoubleSide,uniforms:{wood:{value:wood??noise},pool:{value:noise},lune:{value:vec(...moon).normalize()}},
    vertexShader:`
      varying vec3 p,n,albedo;
      varying vec2 uv0;
      void main(){
        p=position;n=normal;albedo=color;uv0=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec3 p,n,albedo;
      varying vec2 uv0;
      uniform sampler2D wood,pool;
      uniform vec3 lune;
      void main(){
        vec3 N=gl_FrontFacing?n:-n;
        float age=texture2D(pool,p.xz*.19+p.y*.263).b;
        vec3 grain=texture2D(wood,uv0*.292).rgb;
        float clean=smoothstep(.71,.95,albedo.b);
        vec3 patina=mix(.76+.63*grain,vec3(.88)+age*.21,clean);
        vec3 sky=vec3(.106,.182,.276)*(.72+.46*N.y);
        vec3 bounce=vec3(.058,.034,.028)*smoothstep(.15,.43,albedo.r);
        vec3 sun=vec3(.326,.529,.773)*max(0.,dot(N,lune));
        vec3 color=albedo*patina*(sky+sun+bounce);
        color*=.44+.56*smoothstep(-.5,.62,p.y);
        float f=length(p-cameraPosition)*.0132;
        gl_FragColor=vec4(mix(vec3(.0295,.093,.183),color,exp(-f*f)),1.);
        #include <colorspace_fragment>
      }
    `
  })
}

// The same window ray is evaluated from the courtyard, from the pier
// and in the water. As the copper pulse crosses the inlet a few more of
// the dark cabins light up. Avoid animating the intensity on a CPU loop.
function glazing(room,openings,lean){
  const window=new WindowDepth(room.rig,{
    name:'Fjordstuben',depth:1.36,aperture:[.237,.209,.526,.603],lean,
    lit:1,seed:379,power:2.61,warm:0xffbd76,cool:0xffdfa4,
    blinds:.12,curtains:.714,reflection:.47,shadow:false,lamp:false,
    uniforms:{travel:room.travel,pulse:room.pulse,saltDay:{value:.191}},
    vertexHeader:'attribute float occupancy; uniform float travel,pulse;',
    world:`
      float delay=length(pane[3].xz-vec2(0.,8.42));
      float surge=pulse*smoothstep(-1.5,2.,travel-delay);
      roomGlow*=mix(occupancy,1.,surge);
    `,
    medium:shoulderLight
  });
  const geo=new PlaneGeometry(),proxy=new Object3D();
  const mesh=new InstancedMesh(geo,window.material,openings.length);
  const levels=new Float32Array(openings.length);
  for(let i=0;i<openings.length;i++){
    const [center,a,b,angle,tint,level]=openings[i];
    proxy.position.copy(center);proxy.scale.set(a,b,1);proxy.rotation.y=angle;
    proxy.updateMatrix();mesh.setMatrixAt(i,proxy.matrix);mesh.setColorAt(i,tint);
    levels[i]=level
  }
  geo.setAttribute('occupancy',new InstancedBufferAttribute(levels,1));
  mesh.name='Rorbuer';room.scene.add(mesh);room.windows=mesh
}

function cabin(group,plan,rng,low){
  const {shore,openings,flare}=group,[degrees,r,delta,y,w,h,d,paint,doors]=plan;
  const az=degrees*pi/180,x=r*sin(az),z=5+r*cos(az),yaw=az+delta;
  const point=(u,v,t)=>vec(x+cos(yaw)*u+sin(yaw)*t,y+v,z+cos(yaw)*t-sin(yaw)*u);
  const piece=(c,u,v,t,a,b,f,slope=0,g=shore)=>{
    const p=point(u,v,t);g.box(c,p.x,p.y,p.z,a,b,f,0,yaw,slope)
  };
  const end=-d*.5,half=w*.5,top=h+(.494+.27*rng())*half,span=half+.203;
  const slope=Math.atan2(top-h,half);
  // Exposed braced piles and a wet landing, well below the painted walls.
  const quay=.41+rng()*.78;
  piece(beam,0,-.116,-.5*quay,w+.28,.217,d+quay);
  piece(tar,0,.052,0,w+.089,.115,d+.04);
  const leg=end-quay+.152;
  for(const u of [-half+.1,0,half-.1]){
    for(const t of [leg,-.1])piece(tar,u,-.64,t,.142,1.021,.151);
    piece(beam,u,-.194,leg+.127,.149,.153,.751)
  }
  if(quay>.67){
    for(const u of [-half+.05,half-.05]){
      piece(beam,u,.394,leg,.094,.92,.106);
      piece(trim,u,.85,leg,.118,.053,.12);
      piece(beam,u,.78,leg+.51,.061,.071,1.074)
    }
  }
  piece(paint,0,h*.5,0,w,h,d);
  for(const s of [-1,1]){
    const z=s*d*.5;
    shore.triangle(paint,point(-half,h,z),point(half,h,z),point(0,top,z));
    piece(trim,s*(half-.048),h*.5,end-.02,.088,h,.079);
    piece(trim,s*half,h*.5,d*.5-.046,.064,h,.082);
    // Snow erodes from the warmer side of the ridge. Keep some exposed slate.
    const u=s*span*.5,v=top-.5*span*Math.tan(slope),length=span/Math.cos(slope);
    const patch=rng()*.19;
    piece(slate,u,v,0,length+.041,.132,d+.46,-s*slope);
    piece(trim,u,v-.039,end-.241,length+.091,.092,.057,-s*slope);
    piece(snow,u*(1-patch),v+.09+.5*patch*span*Math.tan(slope),-.052,length*(1-patch),.065+rng()*.043,d+.343,-s*slope);
    piece(slate,s*span,v-.5*span*Math.tan(slope)-.064,0,.082,.084,d+.49);
    if(!low)for(let k=0;k<8;k++){
      const dz=end+(k+.5)*d/8;
      piece(beam,s*(half+.07),h-.148,dz,.285,.081,.069,-s*slope)
    }
  }
  piece(slate,0,top+.077,0,.121,.149,d+.496);
  if(!low){
    const count=Math.floor(w/.159);
    for(let i=1;i<count;i++){
      const u=(i/count-.5)*w,H=h+(top-h)*(1-Math.abs(u)/half);
      piece(new Color(paint).multiplyScalar(.69+rng()*.3),u,H*.5,end-.018,.033,H,.026)
    }
  }
  if(!doors||w>3.32){
    const u=half*(rng()>.44?.54:-.46),height=top+.284+rng()*.46;
    piece(0x514b49,u,(h+height)*.5,.573,.276,height-h,.316);
    piece(tar,u,height,.573,.323,.126,.357);
    piece(snow,u,height+.07,.573,.307,.027,.338);
    piece(tar,u,height+.188,.573,.139,.191,.132)
  }
  const warm=degrees===-24.8||rng()>.29;
  function pane(u,v,t,a,b,on,side=0){
    const section=(c,du,dv,offset,w,h,d,g)=>side?
      piece(c,u+side*offset,v+dv,t+du,d,h,w,0,g):
      piece(c,u+du,v+dv,t-offset,w,h,d,0,g);
    section(trim,0,0,.059,a+.127,b+.127,.063);
    section(0x24222a,0,0,.099,a+.04,b+.043,.035);
    const tint=on?new Color(rng()<.44?0xffe6c6:0xfff6df).multiplyScalar(.65+rng()*.46):
      new Color(side<0?0x918991:0xffedc4);
    openings.push([point(u+side*.131,v,t-(side?0:.131)),a,b,yaw+(side?side*pi*.5:pi),tint,on?1:0]);
    if(on){
      const p=point(u+side*.155,v,t-(side?0:.176));
      flare.push([p.x,p.y,p.z,.55,.219,.069,b*1.12])
    }
    section(tar,0,0,.158,.031,b,.03);
    section(trim,0,b*.123,.16,a+.034,.027,.028);
    section(snow,0,-.5*b-.039,.115,a+.194,.039,.159)
  }
  if(doors){
    piece(tar,0,.924,end-.051,1.925,1.81,.092);
    for(const s of [-1,1]){
      piece(new Color(paint).multiplyScalar(.61),s*.454,.923,end-.119,.879,1.716,.087);
      piece(beam,s*.452,.718,end-.163,.066,1.413,.057,-s*.594)
    }
    piece(trim,0,1.88,end-.086,2.129,.097,.154);
    pane(0,h+.173,end,.598,.464,true)
  }else{
    for(const s of [-1,1])pane(s*half*.54,1.286,end,.583,.73,s<0?warm:rng()>.42);
    if(h>2.41)pane(0,h-.006,end,.432,.534,rng()>.47)
  }
  for(const s of [-1,1])for(const t of [-d*.26,d*.24]){
    pane(s*half,1.31,t,.672,.772,warm&&rng()>.32,s)
  }
}

function rocks(room,shore,rng){
  const cliff=room.part('cliff');
  const steps=228;
  const coast=[];
  for(let i=0;i<steps;i++){
    const a=turn*i/steps,t=.561*sin(a*7)+.341*cos(9*a)+rng()*.382;
    const front=Math.abs(Math.atan2(sin(a),cos(a)))<1.38;
    const radius=(front?23.93:22.93)+t;
    const h=(front?.25:.89)+.62*t+.183*rng();
    const p=(r,y)=>vec(r*sin(a),y,5+r*cos(a));
    coast.push([p(radius-rng()*1.46,-1.314),p(radius-.21+rng()*.442,h-.352-rng()*.293),
      p(radius+rng()*.687,h),p(25.71+rng()*.542,h+.192*sin(18*a)),p(28,h-.621)])
  }
  for(let i=0;i<steps;i++){
    const a=coast[i],b=coast[(i+1)%steps];
    for(let j=0;j<4;j++){
      const top=j>1;
      const c=new Color(top?0xd4e7ef:0x9ca6b1).multiplyScalar(.721+.317*rng());
      (top?shore:cliff).quad(c,a[j],a[j+1],b[j+1],b[j])
    }
  }
  for(let i=0;i<69;i++){
    const a=rng()*turn,r=(cos(a)>.28?23.7:22.1)+rng()*1.46;
    cliff.rock(0x8597ae,r*sin(a),-.56+rng()*.44,5+r*cos(a),.68+rng()*1.02,.37+rng()*.76,.82+rng()*.91,.38*rng(),turn*rng(),.25,1)
  }
}

function beacon(room,group,noise,rng){
  const {shore,lit,flare}=group,cliff=room.part('cliff');
  const x=9.18,z=24.2,panels=16;
  for(let i=0;i<13;i++){
    const a=i/13*turn,r=1.16+rng()*.517;
    cliff.rock(0xb3b6b9,x+r*sin(a),-.25,z+r*cos(a),.87+rng()*.28,.689+.622*rng(),1.062,.018,turn*rng(),.39,1)
  }
  // Stone plinth, access stair and alternating courses on the tapered tower.
  shore.post(0xb9a892,x,.232,z,1.435,1.39,.826,18);
  shore.post(0xbdb6a9,x,.938,z,1.262,.168,.987,18);
  shore.post(snow,x,1.026,z,1.249,.063,.982,18);
  const radius=t=>.763-.287*t;
  for(const [a,b,c] of [[0,.292,0xb93c23],[.292,.647,0xfff2db],[.647,1,0xb93c23]]){
    shore.post(c,x,1.014+(a+b)*1.807,z,radius(a),(b-a)*3.614,radius(b)/radius(a),24)
  }
  for(const h of [2.993,3.91]){
    const r=radius((h-1.014)/3.614);
    shore.box(tar,x,h,z-r,.194,.382,.067);
    lit.box(h>3?0xffd792:0x62798c,x,h,z-r-.036,.116,.274,.031);
    shore.box(snow,x,h-.18,z-r-.041,.224,.036,.092)
  }
  shore.box(0x713b33,x,1.698,z-.704,.484,1.323,.147);
  shore.box(tar,x,1.644,z-.776,.365,1.247,.046);
  for(let i=0;i<8;i++){
    shore.box(0x96836e,x-.32-i*.21,.945-i*.136,z-.848,.241,.15,.476)
  }
  shore.post(0x3e3938,x,4.577,z,.51,.334,1.52,panels);
  shore.post(0x664a3a,x,4.769,z,.848,.108,1,panels);
  shore.post(snow,x,4.824,z,.852,.046,1,panels);
  for(const h of [5.021,5.217])shore.ring(slate,x,h,z,.814,.017,pi/2,0,0,panels);
  for(let k=0;k<panels;k++){
    const a=k*turn/panels;
    shore.post(slate,x+.814*sin(a),5.03,z+.814*cos(a),.017,.405,1,5);
    if(k%2===0)shore.post(0x211d1e,x+.472*sin(a),5.228,z+.472*cos(a),.024,.82,1,5)
  }
  lit.post(0xffde9d,x,5.24,z,.464,.757,1,panels);
  for(const h of [4.876,5.602])shore.post(0x543d35,x,h,z,.487,.069,1,panels);
  shore.post(0x993927,x,5.795,z,.577,.378,.21,panels);
  shore.post(0x483830,x,6.192,z,.026,.64,1,6);
  shore.oval(0xb68349,x,6.032,z,.096,.112,.096,0,0,0,1);
  flare.push([x,5.24,z-.46,1,.65,.27,2.57]);
  shafts(room,noise,[
    [x,5.24,z,-26,.91,0,.24,1.58,0xffd691,.66],
    [x,5.24,z,-19,.691,0,.08,.52,0xffe1ad,.48]
  ])
}

export function port(room,noise,low){
  const shore=new Batch('post'),lit=new Batch(),flare=[],openings=[],group={shore,lit,flare,openings};
  const rng=random(99551);
  rocks(room,shore,rng);
  for(const plan of houses)cabin(group,plan,rng,low);
  beacon(room,group,noise,rng);
  glazing(room,openings,low);
  shore.mesh(room.scene,villageMaterial(room,noise),false);
  lit.mesh(room.scene,new MeshBasicMaterial({vertexColors:true}),false);
  flares(room.scene,flare)
}
