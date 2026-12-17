import {
  AdditiveBlending,BoxGeometry,BufferGeometry,CanvasTexture,Color,CylinderGeometry,DoubleSide,
  Float32BufferAttribute,Group,Mesh,Points,ShaderMaterial,Vector2,Vector3,Vector4
} from 'three';
import {staticBatch} from '../engine/batches.js';
import {MaterialLibrary} from '../engine/material-library.js';
import {tower} from './flight-pilot.js';

const u=value=>({value});

// The runway, apron and parallel taxiway use the same material and a
// non-overlapping pavement mesh. Equal UV density on every join.
function apronGeometry(width){
  const pos=[],normal=[],uv=[],tri=[];
  const h=width*.5;
  function patch(x0,x1,z0,z1){
    const j=pos.length/3;
    for(const [x,z] of [[x0,z0],[x0,z1],[x1,z1],[x1,z0]]){
      pos.push(x,8.026,z);normal.push(0,1,0);uv.push(x,-z)
    }
    tri.push(j,j+1,j+2,j,j+2,j+3)
  }
  patch(-h,h,-550,550);
  patch(h,49,-453,-437);patch(h,49,437,453);
  patch(49,63,-453,453);patch(63,202,-205,205);
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new Float32BufferAttribute(normal,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setIndex(tri);
  return g
}

function numbers(){
  const c=document.createElement('canvas');c.width=256;c.height=512;
  const g=c.getContext('2d');
  g.fillStyle='white';g.lineCap='butt';g.lineJoin='miter';g.lineWidth=17;
  function number(x,y,d){
    const codes={1:[1,2],8:[0,1,2,3,4,5,6],3:[0,1,2,3,6],6:[0,2,3,4,5,6]};
    const segments=[[0,0,66,0],[66,-7,66,98],[66,98,66,202],[0,195,66,195],[0,98,0,202],[0,-7,0,98],[0,98,66,98]];
    g.beginPath();
    for(const k of codes[d]){
      const [a,b,c,d]=segments[k];
      g.moveTo(x+a,y+b);g.lineTo(x+c,y+d)
    }
    g.strokeStyle='#fff';g.stroke()
  }
  number(-7,29,1);number(140,29,8);number(29,285,3);number(160,285,6);
  const t=new CanvasTexture(c);t.name='18 / 36 stencil';t.anisotropy=4;return t
}

const paintHeader=`
uniform sampler2D fNumbers;
uniform float fPavement;
uniform vec3 fAsphalt,fStripe,fLine;
uniform vec4 fHangar[9];
uniform float fRoof[9];
uniform int fBuildings;
float fPaint(float d,float w,float a){return 1.-smoothstep(w-a,w+a,d);}
float fBuilding(vec2 p,vec4 box,float roof){
  vec2 q=abs(p-box.xy)-box.zw;
  float contact=exp2(-max(.0,max(q.x,q.y))*.88);
  vec2 d=fSun.xz;
  vec2 ray=1./(d+mix(vec2(-.0001),vec2(.0001),step(vec2(0.),d)));
  vec2 a=(box.xy-box.zw-p)*ray,b=(box.xy+box.zw-p)*ray;
  vec2 near=min(a,b),far=max(a,b);
  float span=min(roof/fSun.y,min(far.x,far.y))-max(.0,max(near.x,near.y));
  return max(.49*contact,smoothstep(-.4,.74,span)*.71);
}
`;
const paint=`
  float x=P.x,z=P.z,az=abs(z),ax=abs(x),w=fPavement*.5;
  vec2 aa=clamp(.51*fwidth(P.xz),vec2(.013),vec2(2.));
  float dark=.0,white=.0,gold=.0;
  vec2 grain=texture2D(fWeather,P.xz*.00089).rg;
  float saltGravel=clamp(dot(base,vec3(1.34)),.1,1.42);
  vec2 digits=vec2(.5+sign(z)*x/15.5,.5-sign(z)*(z-sign(z)*483.)/22.);
  vec2 tc=vec2(digits.x,.5*digits.y+.5*step(.0,-z));
  float stencil=texture2D(fNumbers,tc).a;
  if(ax<w+.001){
    float d=550.-az;
    white=fPaint(abs(ax-w+.78),.22,aa.x);
    float dash=fPaint(abs(mod(az+24.,48.)-24.),13.,aa.y);
    white=max(white,dash*fPaint(ax,.36,aa.x)*fPaint(az,459.,aa.y));
    float bars=fPaint(abs(mod(ax+.07,3.05)-1.525),.81,aa.x);
    bars*=fPaint(abs(ax-w*.48),w*.39,aa.x)*fPaint(abs(d-25.),15.,aa.y);
    float block=fPaint(abs(ax-w*.52),1.85,aa.x)*fPaint(abs(d-221.),20.,aa.y);
    float pair=fPaint(abs(ax-w*.56),.83,aa.x)*fPaint(abs(d-134.),12.,aa.y);
    float num=fPaint(abs(d-67.),10.9,aa.y)*fPaint(ax,7.7,aa.x)*stencil;
    white=max(white,max(bars,max(block,max(pair,num))));
    white=max(white,fPaint(abs(d-3.),.53,aa.y));
    // Parallel tyre marks concentrated around the touchdown zones.
    float rubber=exp2(-.28*(ax-2.8)*(ax-2.8))*(.36+.44*grain.y);
    rubber*=smoothstep(74.,156.,d)*(1.-smoothstep(196.,426.,d));
    dark=rubber*(.48+.38*texture2D(fWeather,P.xz*vec2(.031,.00056)).b);
    dark+=.18*smoothstep(w-2.,w,ax);
  }else{
    float taxi=fPaint(abs(x-56.),.135,aa.x)*fPaint(az,445.,aa.y);
    float cross=fPaint(abs(az-445.),.14,aa.y)*fPaint(x,56.,aa.x);
    gold=max(taxi,cross);
    if(x>65.){
      float park=fPaint(abs(mod(z+24.,48.)-24.),.108,aa.y);
      gold=max(gold,park*fPaint(abs(x-89.),23.,aa.x));
      dark+=.13*fPaint(abs(mod(x+4.,8.)-4.),.058,aa.x);
      dark+=.13*fPaint(abs(mod(z+4.,8.)-4.),.058,aa.y);
    }
    float shade=0.;
    for(int k=0;k<9;k++){
      if(k>=fBuildings)break;
      shade=max(shade,fBuilding(P.xz,fHangar[k],fRoof[k]));
    }
    ao*=1.-shade;
  }
  base=fAsphalt*(.61+.82*saltGravel)*(.79+.4*grain.x)*(1.-dark);
  base=mix(base,fStripe,white*(.73+.24*grain.y));
  base=mix(base,fLine,gold*(.78+.21*grain.x));
  rough=mix(rough,.75,max(white,gold));
`;
const common={shade:'color=cloudAir(P,color);',wet:false};
const filter=air=>air.filter;

function buildings(root,field,light,weather){
  const group=staticBatch(root);
  const mat=light.surface({...common,name:'Vika metalwork',roughness:.65,shadow:false,filter:filter(weather),
    paint:'ao*=.76+.24*smoothstep(8.,11.,P.y);'});
  const g=new BoxGeometry(1,1,1),steel='#485763',white='#e1ddc8',glass='#263b46',red='#c6533f';
  const box=(x,y,z,w,h,d,c,ax=0,ay=0,az=0)=>group.stamp(g,mat,x,8+y,z,w,h,d,c,ax,ay,az);
  for(const [i,a] of field.hangars.entries()){
    const {x,z,width:w,height:h,depth:d}=a;
    const lip=x-w*.5,roof=field.roof;
    box(x,h*.46,z,w,h*.92,d,i%2?white:'#a4adb1');
    box(x,.49,z,w+.22,.98,d+.22,steel);
    box(lip-.08,h*.37,z,.3,.74*h,d*.78,glass);
    for(const side of [-1,1]){
      box(x,h*.963,z+side*d*.248,w+1.6,.33,d*.521,roof,side*.091);
      for(let j=0;j<6;j++){
        const f=(j+.5)/6;
        box(lip-.36,h*.34,z+side*d*(.013+f*.364),.3,h*.646,d*.057,i%2?'#b4b4aa':'#89939b')
      }
      box(lip-.27,h*.805,z+side*d*.23,.41,.92,d*.404,glass);
      for(let j=0;j<8;j++)box(lip-.51,h*.8,z+side*d*(.025+j*.055),.115,1.27,.14,white);
      box(lip-.19,h*.43,z+side*d*.43,.56,h*.86,.7,steel);
      box(lip-.4,1.49,z+side*d*.43,.35,2.95,.84,red)
    }
    box(lip-.6,h*.68,z,1.25,.25,d*.81,white);
    for(let n=0;n<3;n++)box(x+(n-1)*w*.22,h+.43,z,2.6,.6,3.1,steel)
  }
  const {x,z}=tower;
  box(x,7,z,6,14,7,white);
  box(x-3.1,7.2,z,.2,10.5,2.4,glass);
  for(const y of [5,8,11])box(x,y,z,6.14,.28,7.1,steel);
  box(x,13.7,z,12,.64,12,steel);
  box(x,15.78,z,9.78,3.79,9.78,glass);
  for(let i=0;i<5;i++)for(const side of [-1,1]){
    box(x+(i-2)*2.43,15.82,z+side*4.92,.17,3.83,.19,white);
    box(x+side*4.92,15.82,z+(i-2)*2.43,.19,3.83,.17,white)
  }
  box(x,17.92,z,11.3,.52,11.3,field.roof);
  box(x,18.43,z,7,.76,6.9,steel);
  for(let n=0;n<6;n++)box(x,19.65+1.32*n,z,.28,1.35,.28,n%2?white:red);
  box(x-2,20,z+2,1.9,2,1.9,white);
  // A low service truck, fuel bowsers and apron stairs.
  for(let i=0;i<3;i++){
    const dx=91+i*3.2,dz=-117+i*18;
    box(dx,1.07,dz,2.12,1.18,5.6,i===1?white:'#edb440');
    box(dx,1.84,dz+1.63,2.09,1.2,1.87,glass);
    box(dx,2.46,dz+1.63,2.19,.15,1.96,white);
    for(const side of [-1,1])for(const end of [-1,1])
      box(dx+side, .51,dz+end*1.72,.35,.82,.77,'#242931');
    box(dx,2.68,dz+1.56,.64,.31,.3,'#f9a33b')
  }
  for(const side of [-1,1]){
    box(-27,4.24,side*306,.12,8.48,.12,white);
    for(let i=0;i<6;i++)box(-27,1.33*i+.53,side*306,.18,1.25,.18,i%2?white:red)
  }
  group.finish()
}

// Runway edge lights and a four-element approach slope indicator. All lights
// share one point draw. The indicator transitions from red to white as the
// view crosses each lamp's nominal glide angle.
function lights(root,width){
  const p=[],tints=[];
  const add=(x,z,r,g,b,k=0,y=8.24)=>{p.push(x,y,z);tints.push(r,g,b,k)};
  for(const side of [-1,1]){
    for(let i=-9;i<=9;i++){
      add((width*.5+.64)*side,i*56,1.5,1.18,.78);
      if(Math.abs(i)<9)add(56+7*side,i*56,.05,.35,1.1)
    }
    for(let i=-5;i<=5;i++)add(i*(width-1)/10,side*543,.04,1.85,.64,2);
    for(let i=0;i<10;i++)add(-21-i*.14,side*(435+i*2),1.45,.76,.14)
  }
  for(let i=0;i<4;i++)add(23+i*3,-327,1.94,.37,.11,3+i,8.65);
  add(tower.x,tower.z,2.6,.045,.02,1,35.6);
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setAttribute('fTint',new Float32BufferAttribute(tints,4));
  const m=new ShaderMaterial({name:'Flight field beacons',transparent:true,blending:AdditiveBlending,
    depthWrite:false,uniforms:{fTime:u(0),fPixels:u(500)},
    vertexShader:`
      attribute vec4 fTint;
      uniform float fTime,fPixels;
      varying vec3 vTint;
      void main(){
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
        float d=distance(cameraPosition,position);
        float k=fTint.w;
        vTint=fTint.rgb;
        if(k==1.)vTint*=step(.83,fract(fTime*.77))*2.4;
        if(k==2.&&position.z*(cameraPosition.z-position.z)<0.)vTint=vec3(1.92,.048,.021);
        if(k>=3.){
          float slope=(cameraPosition.y-position.y)/max(.01,position.z-cameraPosition.z);
          vTint=mix(vec3(3.2,.044,.015),vec3(2.65,2.31,1.78),smoothstep(.043,.047,slope-.0045*(k-3.)));
          vTint*=smoothstep(0.,75.,position.z-cameraPosition.z);
        }
        vTint*=1.-smoothstep(1250.,3700.,d);
        gl_PointSize=clamp(fPixels*(k>2.?.94:.52)/max(d,1.),k>2.?4.4:2.5,24.);
      }`,
    fragmentShader:`
      varying vec3 vTint;
      void main(){
        vec2 q=gl_PointCoord*2.-1.;float r2=dot(q,q);
        gl_FragColor=vec4(vTint*(.73*exp2(-6.*r2)+1.85*exp2(-39.*r2)),1.);
      }`});
  const points=new Points(g,m);
  points.name='Vika threshold, approach and taxi lights';
  root.add(points);return m.uniforms
}
function sock(root,light,weather,z){
  const g=new CylinderGeometry(.17,.53,4.85,10,8,true);
  g.translate(0,2.425,0);
  const wind=u(new Vector3(1,0,0));
  const m=light.surface({...common,name:'Vika windsock',side:DoubleSide,filter:filter(weather),shadow:false,
    uniforms:{fSock:wind},vertexHeader:'uniform vec3 fSock;',
    deform:`
      float k=pos.y/4.85;
      vec3 along=normalize(fSock);
      vec3 across=normalize(vec3(along.z,0.,-along.x));
      vec3 down=cross(along,across);
      pos=pos.y*along+pos.x*across+pos.z*down;
      pos+=k*k*(vec3(.0,-.17,.0)+across*.13*sin(8.*saltTime-k*13.));
      nor=along*nor.y+across*nor.x+down*nor.z;
      tint=mix(vec3(.94,.11,.015),vec3(.88),step(.5,fract(k*2.39)));
    `});
  const mesh=new Mesh(g,m);mesh.position.set(-27,16.3,z);
  mesh.frustumCulled=false;root.add(mesh);return wind.value
}

export async function createFlightField(stage,{light,weather,scene,catalog,signal,lean}){
  const {world:{field},materials}=scene;
  const root=new Group();root.name='Vika airfield';
  const base=new URL('../materials/catalog.json',document.baseURI);
  const bank=new MaterialLibrary(catalog,base,{bytes:5*1024*1024,anisotropy:lean?2:4});
  const lease=bank.acquire(materials.runway,lean?256:512);
  const cancel=()=>{lease.release();bank.dispose()};
  if(signal.aborted){cancel();signal.throwIfAborted()}
  signal.addEventListener('abort',cancel,{once:true});
  let runway;
  try{runway=await lease.ready}
  catch(error){cancel();throw error}
  finally{signal.removeEventListener('abort',cancel)}
  const stencil=numbers();
  const boxes=[...field.hangars,tower];
  const plan=Array.from({length:9},(_,i)=>{
    const b=boxes[i];return b?new Vector4(b.x,b.z,b.width*.5,b.depth*.5):new Vector4()
  });
  const roofs=Float32Array.from(plan,(_,i)=>boxes[i]?.height||0);
  const material=runway.surface(light,{...common,name:'Vika runway 18 / 36',filter:filter(weather),tile:[.335,.335],
    normalScale:.42,fragmentHeader:paintHeader,paint,uniforms:{fNumbers:u(stencil),fPavement:u(field.width),
      fAsphalt:u(new Color(field.asphalt)),fStripe:u(new Color(field.markings)),fLine:u(new Color(field.line)),
      fHangar:u(plan),fRoof:u(roofs),fBuildings:u(boxes.length)}});
  material.polygonOffset=true;material.polygonOffsetFactor=-.2;material.polygonOffsetUnits=-4;
  const floor=new Mesh(apronGeometry(field.width),material);
  floor.name='Vika asphalt, markings and rubber';
  root.add(floor);
  buildings(root,field,light,weather);
  const lamps=lights(root,field.width);
  const a=sock(root,light,weather,-306),b=sock(root,light,weather,306);
  stage.scene.add(root);
  return {
    bytes:runway.bytes+699050,
    update(time){
      lamps.fTime.value=time;
      lamps.fPixels.value=.5*stage.dimensions.y*stage.camera.projectionMatrix.elements[5];
      const {x,z,gusts}=scene.environment.wind;
      a.set(x+.38*gusts*Math.sin(time*.49),-1.42,z+.24*gusts*Math.cos(time*.61));
      b.set(x+.27*gusts*Math.cos(time*.37),-1.56,z-.32*gusts*Math.sin(time*.49))
    },
    dispose(){
      root.removeFromParent();
      root.traverse(o=>{if(o.geometry){o.geometry.dispose();o.material.dispose();if(o.isInstancedMesh)o.dispose()}});
      stencil.dispose();cancel()
    }
  }
}
