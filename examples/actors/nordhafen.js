// Nordhafen. Build once from original vector artwork and instanced timber,
// ironwork and rolling stock. All measurements are in metres.
import {
  AdditiveBlending,BoxGeometry,CanvasTexture,Color,CylinderGeometry,DoubleSide,
  Group,PlaneGeometry,Scene,ShaderMaterial,SphereGeometry,SRGBColorSpace
} from 'three';
import {staticBatch} from '../../engine/batches.js';
import {noiseMap} from '../../engine/lighting.js';
import {random,smooth,TAU} from '../../engine/math.js';
import {Rain} from '../../engine/rain.js';

export function paint(stage,w,h,draw){
  const c=document.createElement('canvas');
  c.width=w;c.height=h;
  const g=c.getContext('2d');
  draw(g,w,h);
  const texture=stage.own(new CanvasTexture(c));
  texture.colorSpace=SRGBColorSpace;
  texture.anisotropy=Math.min(4,stage.renderer.capabilities.getMaxAnisotropy());
  return texture
}

function band(g,top,base,stops){
  const grad=g.createLinearGradient(0,top,0,base);
  for(const [p,c] of stops)grad.addColorStop(p,c);
  return grad
}

function rounded(g,x,y,w,h,r,c){
  g.fillStyle=c;g.beginPath();g.roundRect(x,y,w,h,r);g.fill()
}

function coach(g,w,h){
  const rnd=random(235);
  const gold='#bb9556',dark='#0b161b';
  g.fillStyle=band(g,0,h,[[0,'#071e21'],[.084,'#265155'],[.09,'#162a31'],[.10,'#947b50'],[.12,'#b79564'],
    [.56,'#dac399'],[.593,'#ae9063'],[.596,'#0e2429'],[.613,'#264e52'],[.65,'#143640'],[.966,'#0b2228'],[1,'#111a22']]);
  g.fillRect(0,0,w,h);
  for(const y of [26,35,286,310,317,481]){g.fillStyle=gold;g.fillRect(0,y,w,2)}
  // Each window has its own blind, interior cast, velvet seats and occasional traveller.
  for(let i=0;i<8;i++){
    const x=216+i*208;
    const a=132+rnd()*95,b=a-17-rnd()*53;
    const tone=g.createLinearGradient(0,76,0,267);
    tone.addColorStop(0,'#99532b');tone.addColorStop(.21,'#ffe9b0');
    tone.addColorStop(.68,'rgb(251,'+a+','+b+')');tone.addColorStop(1,'#bb5929');
    rounded(g,x-4,63,184,218,14,'#483128');rounded(g,x-4,59,184,218,14,dark);
    g.save();
    rounded(g,x+3,66,170,203,10,tone);g.clip();
    g.fillStyle='#b46932';g.fillRect(x+16,107,140,4);
    rounded(g,x+39,75,86,8,4,'#ffffe4');
    let u=x+10;
    for(let n=0;n<3;n++,u+=63){
      rounded(g,u,124,54,102,6,'#cb823fa6');rounded(g,u+2,126,50,98,6,'#ffc980a6');
      if(rnd()<.42){
        g.fillStyle='#612816ad';g.beginPath();g.arc(u+24,183,16,0,TAU);g.fill();
        rounded(g,u,201,57,51,13,'#592619a0')
      }
    }
    for(let j=0;j<2;j++){
      rounded(g,x+j*119-14,191,67,133,16,'#552721');
      rounded(g,x+j*119-14,195,66,132,16,'#372023')
    }
    if(i===2||i===5||i===7){
      g.save();g.translate(x+54+(i===5?60:0),202);if(i===5)g.scale(-1,1);
      const profile=new Path2D('M-42 75 Q-42 30 -3 25 L-9 5 C-55 -45 15 -75 20 -29 L19 -18 L26 -7 L21 -4 Q24 17 10 14 L11 22 Q39 35 41 75 Z');
      g.fillStyle=i===5?'#462527':'#271d22';g.fill(profile);
      g.restore()
    }
    if(i===4||i===0)rounded(g,x+3,53,170,i===4?204:68,4,'#b88c57');
    for(let j=0;j<8;j++){
      const v=x+(j>3?168:0)+6*(j%4)-4;
      g.fillStyle=j%2?'#833e2bb8':'#5f2b1c8b';
      g.beginPath();g.moveTo(v,60);g.lineTo(v+6,60);g.lineTo(v-4,213);g.lineTo(v,275);g.lineTo(v-9,275);g.fill()
    }
    g.fillStyle='#50829633';g.fillRect(x,62,177,218);
    g.fillStyle='#120e158a';g.fillRect(x,62,177,8);
    g.fillStyle='#fff2bc42';g.beginPath();g.moveTo(x,62);g.lineTo(x+66,62);g.lineTo(x+116,276);g.lineTo(x+96,276);g.fill();
    g.fillStyle='#462f23';g.fillRect(x,116,178,4);
    g.fillStyle='#e7aa65';g.fillRect(x,120,178,2);
    g.restore()
  }
  g.textAlign='center';
  for(const x of [100,1948]){
    rounded(g,x-75,47,150,443,8,dark);rounded(g,x-70,52,140,438,5,'#183338');
    rounded(g,x-55,62,110,211,12,'#0a1a22');
    rounded(g,x-47,68,94,199,8,band(g,55,266,[[0,'#fff6bd'],[.5,'#e99955'],[1,'#7c3e2d']]));
    for(const s of [-1,1])rounded(g,x+81*s-4,216,8,153,4,'#c49d6e');
    g.fillStyle=gold;g.font='600 54px Georgia';g.fillText('II',x,361);
    rounded(g,x+34,309,29,6,3,'#e5af5d')
  }
  rounded(g,753,353,542,73,3,'#b3844c');rounded(g,757,357,534,65,2,'#192429');
  g.font='600 32px Georgia';g.fillStyle='#f0da9c';g.fillText('NORDHAFEN  ·  KÜSTENBAD',1024,401);
  g.font='600 22px Georgia';g.fillText('N. B.     427',345,455);g.fillText('SPEISEWAGEN',1673,449);
  for(let i=0;i<32000;i++){
    const x=rnd()*w,y=rnd()*h;
    g.fillStyle=i%3?'#10151f10':'#fffad61a';
    g.fillRect(x,y,rnd()*2+.7,1+rnd()*4)
  }
  for(let y of [20,303,329,468])for(let x=14;x<w;x+=26){
    g.fillStyle='#01131ea1';g.fillRect(x,y,3,4);g.fillStyle='#dbb78399';g.fillRect(x,y,3,1)
  }
}

function cab(g,w,h){
  const rnd=random(429);
  const gold='#c3a36a',black='#0c191f';
  g.fillStyle=band(g,0,h,[[0,'#1d3037'],[.084,'#1d4045'],[.116,'#9b7955'],
    [.44,'#e1ba7d'],[.52,'#907256'],[.524,'#112931'],[.65,'#1b4754'],[1,'#0c2229']]);
  g.fillRect(0,0,w,h);
  rounded(g,177,20,414,75,10,black);
  rounded(g,183,26,402,63,8,'#deaa66');
  g.textAlign='center';g.fillStyle='#19282b';g.font='600 43px Georgia';g.fillText('KÜSTENBAD',384,72);
  for(const s of [-1,1]){
    const x=s>0?398:55;
    rounded(g,x,115,315,226,19,'#2d2926');rounded(g,x+4,119,307,218,17,black);
    g.save();
    rounded(g,x+12,127,291,202,15,band(g,127,329,
      [[0,'#567788'],[.38,'#244554'],[.5,'#4c6571'],[.75,'#ad7652'],[1,'#422a26']]));
    g.clip();
    for(let i=0;i<8;i++){
      const u=x+i*53-46;
      rounded(g,u,176,40,67,3,'#b7836044');rounded(g,u+12,171,18,3,1,'#ffdea488')
    }
    if(s<0){
      g.fillStyle='#182529';g.beginPath();g.ellipse(x+152,255,31,38,-.16,0,TAU);g.fill();
      rounded(g,x+127,264,49,46,7,'#182529');
      rounded(g,x+85,291,145,86,33,'#182529')
    }
    g.fillStyle='#b8ebee36';g.beginPath();g.moveTo(x+25,127);g.lineTo(x+168,127);
    g.lineTo(x+235,335);g.lineTo(x+173,335);g.fill();
    g.restore();
    g.strokeStyle='#191920';g.lineWidth=7;g.beginPath();g.moveTo(x+41,332);g.lineTo(x+212,273);
    g.moveTo(x+93,283);g.lineTo(x+263,261);g.stroke();
    rounded(g,x-21,253,8,121,3,gold);
    rounded(g,x+328,253,8,121,3,gold)
  }
  g.fillStyle=gold;
  for(const y of [114,354,383,391,628])g.fillRect(0,y,w,4);
  rounded(g,255,449,258,123,8,gold);rounded(g,260,454,248,113,5,black);
  g.fillStyle='#f9ca71';g.font='bold 54px Georgia';g.fillText('427',384,504);
  for(let i=0;i<5;i++)rounded(g,282,519+i*9,205,4,2,'#34515b');
  for(let i=0;i<5800;i++){
    g.fillStyle=i%2?'#b4ddef1c':'#0e29331f';
    g.fillRect(rnd()*w,rnd()*h,1.3,1+rnd()*7)
  }
}

function arcade(g,w,h){
  const rnd=random(531);
  const stone=band(g,0,h,[[0,'#375464'],[.45,'#264253'],[.7,'#162c38'],[.704,'#604339'],[.718,'#493531'],[1,'#271d1b']]);
  g.fillStyle=stone;g.fillRect(0,0,w,h);
  for(let i=0;i<2200;i++){g.fillStyle=i%2?'#031d2822':'#a3b8c315';g.fillRect(w*rnd(),h*rnd(),32,13)}
  for(let i=0;i<4;i++){
    const x=256*i+22;
    rounded(g,x,36,212,296,106,'#1a2636');rounded(g,x+9,50,194,249,97,'#8baabc');
    const light=band(g,70,261,[[0,'#90b3ca'],[.46,'#598396'],[.80,'#8cacb0'],[1,'#4e6469']]);
    g.fillStyle=light;g.fillRect(x+10,146,192,154);
    for(let u=x+23;u<x+200;u+=27)rounded(g,u,103,4,201,1,'#21313e');
    for(let y of [131,167,207,250,284])rounded(g,x+10,y,192,5,0,'#1c2a36');
    rounded(g,x-6,304,224,208,2,'#141921');
    const lamp=band(g,308,475,[[0,'#644736'],[.18,'#ffdea4'],[.23,'#faca80'],[.63,'#ab5a33'],[1,'#392420']]);
    g.fillStyle=lamp;g.fillRect(x+2,318,208,176);
    for(let j=0;j<6;j++){
      const u=x+16+j*32;
      if(rnd()<.62)rounded(g,u,347,25,142,3,'#ffd89966');
      if(rnd()<.25)rounded(g,u,395,35,103,10,'#301d1ebd');
      rounded(g,u,319,5,180,0,'#38241d')
    }
    for(let y of [350,432,472])rounded(g,x+2,y,208,5,0,'#261e22');
    rounded(g,x+73,360,68,125,1,'#241922');rounded(g,x+77,363,59,97,1,'#954e2f');
    rounded(g,x+103,360,6,125,1,'#241922');
    rounded(g,x,466,212,48,1,'#261b1c')
  }
}


// The end lights of the shed. A distant industrial skyline sits behind the
// fanlight and iron ribs at the vanishing point of the two straight runs.
function fanlight(g,w,h){
  const rnd=random(291);
  g.fillStyle=band(g,0,h,[[0,'#1a344b'],[.45,'#618696'],[.78,'#f3bf83'],[1,'#a45a39']]);
  g.fillRect(0,0,w,h);
  for(let i=0;i<42;i++){
    const x=i*26-14,y=h-88-rnd()*45;
    g.fillStyle='#19414e';
    g.fillRect(x,y,28,h-y);
    g.beginPath();g.moveTo(x,y);g.lineTo(x+14,y-11-rnd()*16);g.lineTo(x+28,y);g.fill();
    if(rnd()<.18)g.fillRect(x+5,y-63,8,66);
    g.fillStyle='#ffc37a';
    for(let n=0;n<3;n++)for(let k=0;k<4;k++)if(rnd()<.38)g.fillRect(x+4+k*6,y+5+n*17,4,8)
  }
  g.fillStyle='#203b46b6';
  for(let j=0;j<20;j++)g.fillRect(0,j*26,w,2);
  for(let i=0;i<48;i++)g.fillRect(i*w/48,0,2,h);
  g.fillStyle='#112531';
  for(let j=0;j<13;j++)g.fillRect(w*j/12,0,7,h);
  for(const z of [.397,.71,.793,.942])g.fillRect(0,h*z,w,9);
  g.strokeStyle='#132530';g.lineWidth=7;
  g.save();g.translate(w/2,h*.768);g.scale(1,.788);
  for(const radius of [93,104,224,381,478]){
    g.beginPath();g.arc(0,0,radius,Math.PI,TAU);g.stroke()
  }
  for(let i=0;i<=18;i++){
    g.save();g.rotate(i*Math.PI/18);g.fillRect(-508,-2,508,5);g.restore()
  }
  g.restore()
}

function enamel(g,w,h,text){
  rounded(g,0,0,w,h,8,'#080f15');rounded(g,6,6,w-12,h-12,7,'#e2cb94');
  rounded(g,11,11,w-22,h-22,5,'#172933');
  g.fillStyle='#f5ecd0';g.textAlign='center';g.textBaseline='middle';
  g.font='600 '+Math.floor(h*(text.length<3?.69:.52))+'px Georgia';
  g.fillText(text,w/2,h*.536,w*.9)
}

function face(g,w,h){
  const r=w*.5;
  g.translate(r,r);g.fillStyle='#efda9c';g.beginPath();g.arc(0,0,r,0,TAU);g.fill();
  g.fillStyle='#16171d';
  for(let i=0;i<60;i++){
    g.fillRect(i%5?-2:-6,22-r,i%5?4:12,i%5?16:56);
    g.rotate(TAU/60)
  }
  for(let i=0;i<2;i++){
    g.save();g.rotate(i===0?TAU*.81:TAU*.16);g.fillRect(-8,0,16,i?-185:-120);g.restore()
  }
  g.fillStyle='#7d1d19';
  g.beginPath();g.arc(0,0,16,0,TAU);g.fill()
}

// Linear HDR colours distinguish lit glass from polished metal. Shading the
// small ribs in the vertex shader keeps the cost proportional to their length.
const surfaceVertex=`
  varying vec2 tex;
  varying vec3 world;
  varying vec3 tint;
  varying float veil;
  void main(){
    vec4 P=modelMatrix*instanceMatrix*vec4(position,1.);
    vec3 n=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal);
    vec3 eye=cameraPosition-P.xyz;
    vec3 L=normalize(vec3(-.25,.78,.62));
    vec3 spec=normalize(normalize(eye)+L);
    float d=length(eye);
    tex=uv;world=P.xyz;
    veil=1.-exp2(-.063*max(0.,d-3.));
    float warm=pow(max(0.,dot(n,spec)),25.);
    vec3 sky=mix(vec3(.39,.27,.25),vec3(.69,1.,1.26),.64+.35*n.y);
    tint=instanceColor*(sky+vec3(.55,.28,.14)*max(dot(n,L),0.))
      +vec3(.19,.16,.12)*warm;
    if(max(instanceColor.r,instanceColor.b)>1.01)tint=instanceColor;
    if(instanceColor.r>4.)tint*=.56+.48*max(0.,dot(n,normalize(eye)));
    gl_Position=projectionMatrix*viewMatrix*P;
  }
`;
const surfaceFragment=`
  uniform sampler2D ink;
  uniform float glazing;
  uniform float seconds;
  varying vec3 world;
  varying vec2 tex;
  varying vec3 tint;
  varying float veil;
  void main(){
    vec3 c=tint;
    #if defined(ART)
      vec4 f=texture2D(ink,tex);
      if(f.a<.42)discard;
      #if defined(LAMPS)
        // Amber windows and cool skylight hold their punch through the fog.
        c=f.rgb*(tint+vec3(2.42,1.58,1.31)*smoothstep(.42,.82,f.r));
        if(glazing>.5){
          vec3 ray=normalize(world-cameraPosition);
          vec2 wall=world.xy+ray.xy*(6.4-world.z)/max(.22,abs(ray.z));
          float slat=abs(fract(wall.x*.51+.37)-.5);
          float lamp=1.-smoothstep(.0,.081,slat);
          float beam=1.-smoothstep(.038,.39,slat);
          float vertical=smoothstep(.15,1.04,wall.y)*(1.-smoothstep(2.7,4.36,wall.y));
          vec2 p=vec2(mod(tex.x*2048.-216.,208.),(1.-tex.y)*512.);
          float pane=step(.104,tex.x)*step(tex.x,.903)*step(6.,p.x)*step(p.x,172.)*step(68.,p.y)*step(p.y,268.);
          float e=1.-abs(ray.z);
          float fresnel=.026+.72*e*e*e;
          c*=1.-pane*(.092+.18*step(.59,fract(tex.x*8.13)));
          c+=vec3(.088,.171,.224)*(fresnel+.073*beam)*(.61+pane);
          c+=vec3(1.,.51,.207)*(.037+fresnel)*(.3*beam+.75*lamp)*vertical*(.23+pane);
        }
      #else
        c*=f.rgb;
        if(seconds>=0.){
          float t=seconds*.104719755;
          vec2 pos=tex-.5;
          vec2 needle=vec2(sin(t),cos(t));
          float d=length(pos-needle*clamp(dot(pos,needle),-.063,.425));
          float halfWidth=max(.004,.6*fwidth(d));
          c=mix(c,vec3(.238,.015,.008),1.-smoothstep(.0,halfWidth,d));
        }
      #endif
    #endif
    gl_FragColor=vec4(mix(c,vec3(.086,.181,.239),veil),1.);
  }
`;

function kit(stage,root,clock,compact){
  const basic=stage.own(new ShaderMaterial({name:'Enamel and iron',side:DoubleSide,
    vertexShader:surfaceVertex,fragmentShader:surfaceFragment}));
  const crate=stage.own(new BoxGeometry()),card=stage.own(new PlaneGeometry());
  const post=stage.own(new CylinderGeometry(1,1,1,compact?8:10));
  const bezel=stage.own(new CylinderGeometry(1,1,1,compact?24:40));
  const ball=stage.own(new SphereGeometry(1,compact?10:14,compact?7:9));
  const layers=new Map();
  function batch(parent=root){
    const b=staticBatch(parent);layers.set(parent,b);
    return {
      box:(...p)=>b.stamp(crate,basic,...p),
      tube:(...p)=>b.stamp(post,basic,...p),
      ring:(...p)=>b.stamp(bezel,basic,...p),
      beam:(...p)=>b.beam(crate,basic,...p),
      orb:(...p)=>b.stamp(ball,basic,...p),
      sign:(ink,...p)=>b.stamp(card,ink,...p)
    }
  }
  function ink(w,h,draw,lamps=false){
    return stage.own(new ShaderMaterial({name:'Lettering and glass',side:0,
      uniforms:{ink:{value:paint(stage,w,h,draw)},glazing:{value:draw===coach?1:0},
        seconds:draw===face?clock:{value:-1}},defines:lamps?{ART:1,LAMPS:1}:{ART:1},
      vertexShader:surfaceVertex,fragmentShader:surfaceFragment}))
  }
  function bake(){for(const b of layers.values())for(const mesh of b.finish())stage.own(mesh)}
  return {batch,ink,bake}
}

const iron=0x20323a,ebony=0x14222a,rust=0x57413a,bronze=0xad8251;
const filament=new Color(7,3.8,1.3);
function atrium(kit,lamps,compact){
  const {box,beam,tube,sign,orb,ring}=kit.batch(),pi=Math.PI;
  const wall=kit.ink(1024,512,arcade,true);
  const end=kit.ink(1024,512,fanlight,true);
  sign(end,-29,4.5,-2.31,19.5,10,1,0xeedcbd,0,pi*.5);
  sign(end,35,4.5,-2.31,19.5,10,1,0xeedcbd,0,-pi*.5);
  const plate=kit.ink(1024,208,(g,w,h)=>enamel(g,w,h,'NORDHAFEN'));
  const platform=kit.ink(256,256,(g,w,h)=>enamel(g,w,h,'3'));
  const clock=kit.ink(512,512,face);
  const green=new Color(.18,.37,.45);
  box(0,-.7,0,94,.12,46,0x231e21);
  box(0,-.045,2,80,.075,9.742,0x3a4850);
  const inner=-2.87;
  box(0,-.3,inner+.16,80,.59,.32,0x463c35);
  box(0,-.12,-9,80,.22,4,0x494447);
  for(const z of [-5.47,-4.04]){
    box(0,-.47,z,81,.16,.084,iron);box(0,-.38,z,81,.032,.085,0x7d8480)
  }
  for(let i=-54;i<=54;i++)box(.63*i,-.583,-4.75,.22,.102,2.52,0x33302c);
  for(const [z,yaw] of [[-11.45,0],[6.9,pi]]){
    for(let i=-2;i<=2;i++)sign(wall,16*i,4,z,16.02,8,1,0xf5ebca,0,yaw);
    for(const y of [.23,2.45,3.27,5.04])box(0,y,z,78,.15,.76,ebony);
    for(let i=-9;i<=9;i++){
      const x=4*i;
      box(x,3.5,z,.33,7.08,.82,iron);
      box(x,.52,z,.47,1.04,.98,0x322c27);
      box(x,3.11,z,.55,.49,1.22,rust)
    }
  }
  function lamp(x,y,z,chain){
    tube(x,y+.22+chain*.5,z,.017,chain,.017,ebony);
    tube(x,y+.197,z,.145,.096,.145,rust);
    tube(x,y+.17,z,.18,.019,.18,bronze);
    orb(x,y,z,.157,.21,.157,filament);
    tube(x,y-.209,z,.047,.097,.047,bronze);
    lamps.push([x,y,z])
  }
  // Cambered transverse trusses. The web alternates direction at each panel.
  const shape=(x,t,h=0)=>[x,4.35+(4.65+h)*Math.sin(t),-2.28+(9.21+h)*Math.cos(t)];
  const bays=compact?5:6,segments=compact?14:20,longitudinal=compact?26:36;
  for(let i=-bays;i<=bays;i++){
    const x=-2.98+5.6*i;
    for(let j=0;j<segments;j++){
      const a=pi*j/segments,b=pi*(j+1)/segments;
      beam(shape(x,a),shape(x,b),.16,iron,.12);
      beam(shape(x,a,.36),shape(x,b,.36),.104,ebony);
      beam(shape(x,a,j%2?.36:0),shape(x,b,j%2?0:.36),.053,0x254652)
    }
    for(const z of [inner,-7.51,5.12]){
      const high=z===-7.51?7.51:z>0?7:8.91;
      tube(x,high*.5,z,.116,high,.116,iron);
      tube(x,.49,z,.202,.98,.202,ebony);
      for(const [y,r,d] of [[.094,.254,.188],[.82,.21,.073],[.98,.166,.11],[1.08,.151,.049],[3.1,.139,.025],[3.64,.179,.062],[4.02,.198,.103],[4.29,.245,.113]])
        tube(x,y,z,r,d,r,y===1.08||y===3.64?bronze:iron);
      for(const s of [-1,1]){
        beam([x,3.94,z],[x+s*1.54,5.62,z],.085,iron);
        beam([x+s*.43,4.4,z],[x+s*1.63,4.4,z],.035,bronze)
      }
      if(z!==-7.51){
        lamp(x+.92,2.75,z,1.46);lamp(x-.92,2.75,z,1.46);
        if(i%2!==0){
          sign(platform,x,2.83,z+.162,.72,.72,1,0xffddb4);
          sign(platform,x,2.83,z-.162,.72,.72,1,0xfadcb7,0,pi)
        }
      }else lamp(x,3.04,z,1.64)
    }
    if(i%2===0)for(const z of [-7.3,6.18]){
      sign(plate,x+2.8,2.94,z,3.72,.756,1,new Color(1.38,1.19,.9),0,z<0?0:pi);
      for(const dx of [1.32,4.28])box(x+dx,4.38,z,.022,2.15,.022,ebony)
    }
  }
  for(let j=0;j<longitudinal;j++){
    const a=pi*j/longitudinal,b=pi*(j+1)/longitudinal;
    const A=shape(0,a,.46),B=shape(0,b,.46);
    box(0,A[1],A[2],77,.072,.076,ebony);
    const d=Math.hypot(B[1]-A[1],B[2]-A[2]);
    box(0,(B[1]+A[1])*.5+.068,(B[2]+A[2])*.5,77,d+.03,.037,j%3?green:0x688190,
      Math.atan2(B[2]-A[2],B[1]-A[1]))
  }
  for(const z of [inner,-7.51,5.12]){
    box(0,4.51,z,77,.18,.24,iron);box(0,5.68,z,77,.22,.225,iron);
    for(let j=-38;j<38;j++)beam([j,4.55+(j&1),z],[j+1,5.55-(j&1),z],.052,iron)
  }
  for(const [x,z] of [[1.12,-2.62],[3.77,4.89],[-6.2,-2.75],[8.46,-2.73]]){
    const y=2.86;
    tube(x,y+.93,z,.036,1.45,.036,iron);
    ring(x,y,z,.464,.185,.464,ebony,pi*.5);
    ring(x,y,z,.436,.198,.436,bronze,pi*.5);
    ring(x,y,z,.417,.205,.417,iron,pi*.5);
    for(const s of [-1,1])sign(clock,x,y,z+s*.104,.814,.814,1,new Color(1.77,1.41,.84),0,s===1?0:pi)
  }
  // Benches on this and the opposite platform. Leave the walking lane clear.
  for(let i=-4;i<=4;i++)for(const [z,s] of [[4.39,-1],[-8.23,1]]){
    const x=i*6-.7;
    box(x,-.004,z,2.52,.008,.63,0x24343d);
    for(let j=0;j<5;j++)box(x,.455,z+(j-2)*.094,2.42,.062,.081,0x7e4527);
    for(let j=0;j<4;j++)box(x,.59+j*.099,z-s*(.23+j*.011),2.42,.082,.063,0x824927,-s*.13);
    for(const dx of [-.97,.97]){
      box(x+dx,.225,z,.065,.445,.069,iron);box(x+dx,.05,z,.094,.069,.55,iron);
      box(x+dx,.41,z,.074,.061,.55,iron);box(x+dx,.69,z-s*.28,.067,.59,.047,iron,-s*.08)
    }
  }
}

function express(kit,parent){
  const {box,tube,sign,orb}=kit.batch(parent);
  const livery=kit.ink(2048,512,coach,true),pi=Math.PI;
  const steel=0x142c33,rain=0x39464d;
  const front=kit.ink(768,672,cab,true);
  sign(front,-.057,1.46,0,2.88,2.707,1,0xd3cbb9,0,-pi*.5);
  for(let i=0;i<4;i++){
    const x=6.4+13.22*i;
    box(x,1.469,0,12.77,2.73,2.9,steel);
    box(x,.064,0,12.84,.182,2.88,ebony);
    box(x,2.84,0,12.89,.111,3.021,rain);
    for(let j=0;j<12;j++){
      const a=pi*(j+.5)/12;
      const span=pi/12*Math.hypot(.469*Math.cos(a),1.49*Math.sin(a));
      box(x,2.87+.469*Math.sin(a),1.49*Math.cos(a),12.83,span+.036,.055,0x3c474c,
        Math.atan2(-1.49*Math.sin(a),.469*Math.cos(a)))
    }
    for(let j=0;j<8;j++){
      const u=x+(j-3.5)*1.61;
      tube(u,3.354,0,.089,.092,.089,rain);tube(u,3.412,0,.128,.045,.128,ebony)
    }
    for(const s of [-1,1]){
      const z=1.455*s;
      sign(livery,x,1.464,z,12.8,2.67,1,0xd1d4de,0,s===1?0:pi);
      for(const y of [.183,.984,1.21,2.601,2.782])box(x,y,z,12.796,y===1.21?.044:.019,.058,y===.984?bronze:steel);
      for(const end of [-1,1]){
        const u=x+5.793*end;
        for(const m of [-1,1])tube(u+m*.525,1.325,z+s*.048,.013,.74,.014,bronze);
        box(u,.024,z,.85,.042,.173,rust);
        for(let j=0;j<2;j++){
          const a=x+end*(3.81+j*1.08);
          tube(a,-.127,s*1.07,.277,.112,.277,ebony,pi*.5);
          tube(a,-.127,s*1.14,.127,.123,.127,rust,pi*.5)
        }
        box(x+4.33*end,-.113,z*.882,1.88,.18,.156,ebony)
      }
    }
    box(x+6.6,1.385,0,.499,2.43,2.19,ebony)
  }
  for(const s of [-1,1]){
    box(-.071,1.832,s*1.375,.034,.69,.035,bronze);
    box(-.132,.17,s*.744,.181,.085,.89,steel);
    box(-.117,.99,s*.755,.088,.055,1.45,0x9b7853);
    tube(-.036,.528,s*.827,.187,.219,.187,ebony,0,0,pi*.5);
    orb(-.145,.528,s*.827,.062,.139,.139,filament)
  }
  orb(-.043,2.678,0,.052,.11,.11,filament)
}

function atmosphere(stage,room,lamps,clock,train,compact){
  const veil=stage.own(new ShaderMaterial({
    name:'Warm lamp scatter',depthWrite:false,transparent:true,blending:AdditiveBlending,side:DoubleSide,forceSinglePass:true,
    vertexShader:`
      varying vec2 q;
      void main(){
        vec4 p=modelViewMatrix*instanceMatrix[3];
        q=position.xy*2.;
        p.xy+=position.xy*instanceMatrix[0].x;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      varying vec2 q;
      void main(){
        float r=dot(q,q);
        float glow=.34*exp2(-9.*r)+.82*exp2(-56.*r)+.049*(1.-smoothstep(.0,1.,r));
        gl_FragColor=vec4(1.,.452,.153,glow);
      }`
  }));
  const time={t:clock,cloud:{value:stage.own(noiseMap(128,299))}};
  const plume=stage.own(new ShaderMaterial({
    name:'Condensation',depthWrite:false,transparent:true,uniforms:time,side:DoubleSide,forceSinglePass:true,
    vertexShader:`
      uniform float t;
      varying vec2 q;
      varying vec3 v;
      void main(){
        vec3 p=instanceMatrix[3].xyz;
        float age=fract(.154*t+instanceColor.r);
        p+=vec3(-age*(1.9+instanceColor.b)+.34*sin(4.*age),age*(1.+instanceColor.g),.37*cos(age*4.));
        vec4 c=modelViewMatrix*vec4(p,1.);
        q=position.xy*2.;
        c.xy+=position.xy*instanceMatrix[0].x*(.58+2.*age);
        v=vec3(instanceColor.r,age,instanceColor.b);
        gl_Position=projectionMatrix*c;
      }`,
    fragmentShader:`
      varying vec2 q;
      varying vec3 v;
      uniform sampler2D cloud;
      void main(){
        float f=max(0.,1.-dot(q,q));
        vec2 st=q*.028+vec2(v.x,v.y*.036);
        float a=texture2D(cloud,st).r;
        float b=texture2D(cloud,st*2.7+v.z).r;
        float alpha=f*f*.28*smoothstep(.15,.83,a*.66+b*.34)*sin(v.y*3.14159);
        gl_FragColor=vec4(mix(vec3(.32,.54,.67),vec3(.69,.53,.44),v.z),alpha);
      }`
  }));
  const b=staticBatch(room),sheet=stage.own(new PlaneGeometry()),rnd=random(922);
  for(const [x,y,z] of lamps)b.stamp(sheet,veil,x,y,z,2.4,1,1,0xffffff);
  const lampsAtNose=staticBatch(train);
  for(const s of [-1,1])lampsAtNose.stamp(sheet,veil,-.213,.53,s*.827,2.1,1,1,0xffffff);
  for(const headlight of lampsAtNose.finish()){
    headlight.frustumCulled=false;headlight.renderOrder=1;stage.own(headlight)
  }
  for(let i=0;i<(compact?42:62);i++){
    const x=(i%5)*4.7-8.3+rnd()*.81;
    b.stamp(sheet,plume,x,-.32,-3.04,.99+rnd()*.75,1,1,new Color(rnd(),rnd(),rnd()))
  }
  for(const mesh of b.finish()){
    mesh.frustumCulled=false;mesh.renderOrder=mesh.material===veil?1:2;stage.own(mesh)
  }
}

export function terminus(stage){
  const room=new Scene(),train=new Group(),lamps=[],clock={value:0};
  room.name='Nordhafen';train.name='Küstenexpress';
  const compact=stage.width<=680;
  const parts=kit(stage,room,clock,compact);
  atrium(parts,lamps,compact);express(parts,train);parts.bake();
  room.add(train);
  atmosphere(stage,room,lamps,clock,train,compact);
  const rain=stage.own(new Rain({count:compact?860:1600,min:[-9,-3.07],max:[12,-1.69],height:6,
    period:.74,tilt:[-.056,.031],halfLength:.036,color:0x9ed7f2}));
  room.add(rain.mesh);
  // Brake into the station, dwell, then depart. Reset only outside the hall.
  let ready=false,skip=0,last=0;
  const state={room,train,level:0,speed:0,light:0,phase:0,
    dispatch(){ready=true},
    reset(){ready=false;skip=0;last=0},
    update(time,passenger){
    let phase=((time-2.21+skip)%37+37)%37;
    // Once the card has been punched, shorten this stop. Only the stationary
    // part of the timetable changes. Rail motion stays continuous at both ends.
    if(ready&&phase>=7&&phase<15){
      const cut=Math.min(Math.max(0,14.22-phase),Math.max(0,time-last)*4);
      phase+=cut;skip+=cut;
      if(phase>=14.22)ready=false
    }
    last=time;
    const t=phase>31?phase-37:phase;
    const inbound=Math.max(0,7-t),outbound=Math.max(0,t-15);
    const x=-19.64+.326*inbound*inbound-.346*outbound*outbound;
    train.position.set(x,0,-4.76);
    state.phase=t;state.speed=.652*inbound+.692*outbound;
    const d=passenger.x-x;
    const active=smooth(-4,3,d)*smooth(56,48,d);
    const panel=(d+13.22)%13.22;
    const window=smooth(.98,1.42,panel)*smooth(11.9,11.44,panel);
    state.light=active*(.21+window*(.38+.41*Math.cos(TAU*(panel-1.9)/1.3)));
    state.level=active;clock.value=time;rain.phase=(time/rain.period)%1;rain.update(0,.67,null,stage.dimensions.y*.65)
  }};
  return state
}
