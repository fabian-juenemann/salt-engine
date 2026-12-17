import {
  BackSide, BoxGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial, QuadraticBezierCurve3,
  ShaderMaterial, TubeGeometry
} from 'three';
import {pots,lamps,colonnade,gantryZ,roofPitch} from './portal-layout.js';
import {ParticleCloud} from '../engine/particles.js';
import {
  Batch, bone, brass, bronze, clamp, edge, flares, height, navy, pi, rust, shoulder,
  sin, cos, shafts, teak, teal, turn, vec, width
} from './portal-art.js';

// A round-headed door surrounds the planar aperture. The spring line stays
// higher than the walker, including at the two extreme lateral crossings.
export function arcade(room){
  const {batch:b,sea}=room,metal=room.part('bronze'),patina=room.part('patina');
  const ivory=sea?0xb7b9b8:0xffe6c1,band=sea?0x81b3af:0x679894;
  const at=(r,t,z)=>vec(r*sin(t),shoulder+r*cos(t),z);
  const arc=(r,thick,z,depth,c,sections=64)=>{
    const b=c===band?patina:c===bronze||c===brass||c===0xf5c371?metal:room.batch;
    for(let i=0;i<sections;i++){
      const a=pi*(i/sections-.5),h=a+pi/sections;
      const col=Array.isArray(c)?c[i% c.length]:c;
      b.quad(col,at(r,a,z),at(r,h,z),at(r+thick,h,z),at(r+thick,a,z));
      b.quad(col,at(r,h,z),at(r,a,z),at(r,a,z-depth),at(r,h,z-depth));
      b.quad(col,at(r+thick,a,z),at(r+thick,h,z),at(r+thick,h,z-depth),at(r+thick,a,z-depth))
    }
    for(const sign of [-1,1])b.box(Array.isArray(c)?c[0]:c,sign*(r+thick*.5),shoulder*.5,z-depth*.5,thick,shoulder,depth)
  };
  if(!sea){
    for(let i=0;i<64;i++){
      const a=pi*(i/64-.5),h=a+pi/64;
      const r=at(edge,a,-.005),q=at(edge,h,-.005);
      room.part('wall','front').quad(0xffffff,q,r,vec(r.x,height,-.005),vec(q.x,height,-.005))
    }
  }
  arc(edge,.051,.157,.29,bronze);
  arc(edge+.015,.025,.184,.035,0xf5c371);
  arc(edge+.05,.136,.248,.42,ivory);
  arc(edge+.08,.042,.269,.128,0xffdeb0);
  arc(edge+.175,.32,.187,.308,band);
  arc(edge+.187,.02,.205,.064,brass);
  arc(edge+.45,.024,.205,.064,brass);
  arc(edge+.484,.092,.225,.301,ivory);
  arc(edge+.556,.122,.121,.25,[ivory,0xad7751,0xcfa26e],50);
  // Hand-set lozenges at the foot of the arch continue up its curve.
  const stone=(x,y,t,k)=>{
    const point=(a,d,z=.232)=>vec(x+a*cos(t)+d*sin(t),y-a*sin(t)+d*cos(t),z);
    for(let i=0;i<4;i++){
      const a=pi*.5*i;
      metal.triangle(i%2?0xf9bd72:0xfff8b8,point(0,0,.255),point(.09*cos(a),.106*sin(a)),point(-.09*sin(a),.106*cos(a)))
    }
    patina.oval(k%3?0x37797c:0xace5c2,x,y,.254,.028,.028,.014,0,0,0,1)
  };
  const n=33;
  for(let i=0;i<n;i++){
    const a=pi*((i+.5)/n-.5),r=edge+.327;
    stone(r*sin(a),shoulder+r*cos(a),a,i)
  }
  for(const sign of [-1,1]){
    for(let i=0;i<10;i++)stone(sign*(edge+.327),shoulder-(i+.5)*.226,0,i);
    b.soft(ivory,sign*(edge+.362),.151,.12,.713,.302,.44,.03);
    metal.soft(0xffcc79,sign*(edge+.362),.314,.12,.736,.045,.468,.011);
    b.soft(ivory,sign*(edge+.365),shoulder-.034,.097,.714,.135,.44,.012)
  }
  metal.box(0xe4c389,0,.007,.08,width,.014,.16);
  for(let i=-9;i<=9;i++)b.box(bronze,i*.19,.016,.083,.023,.004,i%3?.04:.09)
}

function skylight(scene){
  const material=new ShaderMaterial({
    vertexShader:`
      varying vec3 v;
      void main(){v=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}`,
    fragmentShader:`
      varying vec3 v;
      void main(){
        vec3 ray=normalize(v);
        vec3 sky=mix(vec3(1.,.72,.38),vec3(.043,.37,.69),smoothstep(.0,.89,ray.y));
        sky+=vec3(3.,1.7,.76)*pow(max(0.,dot(ray,normalize(vec3(-.72,.77,.48)))),23.);
        gl_FragColor=vec4(sky,1.);
        #include <colorspace_fragment>
      }`,side:BackSide,depthWrite:false
  });
  const shell=new Mesh(new BoxGeometry(2,2,2),material);
  shell.frustumCulled=false;shell.renderOrder=9000;scene.add(shell)
}

// Each leaf is a small folded, pointed surface with a darker stem and tip.
function citrus(room,x,z,k,tall,leaves){
  const {rng:r,batch:b}=room;
  room.block(x,z,k*.92,k*.92);
  b.post(0x9b4428,x,.34*k,z,.31*k,.68*k,1.42,32);
  b.post(0xbf663d,x,.675*k,z,.48*k,.143*k,.965,32);
  b.post(0x2d1f17,x,.736*k,z,.436*k,.016*k,1,32);
  for(const at of [.19,.32,.61,.725])b.ring(at===.32?navy:0xe79860,x,at*k,z,(.303+at*.231)*k,.018*k,pi/2);
  if(tall){
    const base=vec(x,k*.71,z),fork=vec(x-.17*k,1.71*k,z+.075*k);
    b.link(0x563325,base,fork,.093*k,.63,11);
    for(let i=0;i<20;i++){
      const a=i*2.3999,rad=(.26+r()*.94)*k;
      const top=vec(x+cos(a)*rad,k*(2.18+r()*1.38),z+sin(a)*rad);
      const mid=vec().lerpVectors(fork,top,.41);mid.y-=.151*k;
      b.link(0x573623,fork,mid,.037*k,.66);b.link(0x693d23,mid,top,.025*k,.45);
      for(let j=0;j<4;j++){
        const tip=vec(top.x+(r()-.5)*.69*k,top.y+(r()-.47)*.98*k,top.z+(r()-.5)*.78*k);
        b.link(0x564633,top,tip,.01*k,.27,5);
        for(let l=0;l<17;l++){
          const leaf=vec().lerpVectors(top,tip,r());
          leaf.x+=(r()-.5)*.35*k;leaf.z+=(r()-.5)*.35*k;leaf.y+=r()*.22*k;
          const c=[0x304429,0x546c27,0x829138,0x999638,0x214834][l%5];
          const shade=new Color(c).multiplyScalar(.56+.38*r());
          const f=r()*turn,v=vec(cos(f),r()*.91-.5,sin(f)).multiplyScalar((.122+.154*r())*k);
          const n=vec(-sin(f),0,cos(f)).multiplyScalar(.044*k);
          const center=leaf.clone().addScaledVector(v,.48);
          const end=leaf.clone().add(v);end.y-=r()*.081;
          const lo=center.clone().sub(n),hi=center.clone().add(n);
          center.y+=.018*k;
          for(const [side,h] of [[lo,c],[hi,shade]]){
            leaves.triangle(h,leaf,side,center).triangle(h,center,side,end)
          }
        }
        if((i+j)%3===0){
          b.oval(0xf49612,tip.x,tip.y-.094,tip.z,.094*k,.088*k,.094*k,0,0,0,2);
          b.oval(0x3a411e,tip.x,tip.y-.006,tip.z,.019*k,.012*k,.019*k)
        }
      }
    }
  }
  for(let i=0;i<42;i++){
    const a=2.3999*i,rad=k*(.29+r()*.72),rise=k*(.63+r()*1.05)*(tall?.29:1);
    const tone=[0x254828,0x678438,0x4c732d,0x7d9835,0x2f5136][i%5];
    const point=(t,q)=>vec(
      x+(.104*k+rad*t*t)*sin(a)+q*cos(a),
      .67*k+rise*(1.9*t-.99*t*t)-Math.abs(q)*.61,
      z+(.104*k+rad*t*t)*cos(a)-q*sin(a)
    );
    for(let u=0;u<6;u++){
      const t=u/6,v=(u+1)/6;
      for(const q of [-1,1])leaves.quad(tone,point(t,0),point(v,0),point(v,q*.095*sin(pi*v)*k),point(t,q*.095*sin(pi*t)*k))
    }
  }
}

function lattices(room){
  const {lights,scene}=room,b=room.part('post'),metal=room.part('bronze');
  const ivory=0xffdf98;
  const light=new Batch();
  for(const s of [-1,1]){
    const x=s*3.59;
    // Carved upper window, recessed fret and the lantern in front of it.
    b.soft(0x773421,x,2.77,.056,1.43,3.54,.191,.043);
    b.box(0x212126,x,2.82,.156,1.24,3.19,.078);
    for(let i=0;i<8;i++){
      const y=1.44+i*.39;
      for(let j=0;j<3;j++){
        const a=x+(j-1)*.39;
        b.soft(i%2?0xd4a573:0xcc9558,a,y,.229,.284,.284,.076,.013,0,0,pi/4);
        b.box(0x242022,a,y,.268,.208,.208,.018,0,0,pi/4);
        for(let l=0;l<4;l++){
          const theta=pi*.5*l;
          metal.box(0xe1b772,a+.178*sin(theta),y+.178*cos(theta),.268,.065,.065,.04)
        }
      }
    }
    for(const n of [-1,1])b.soft(0xc8783d,x+n*.67,2.8,.263,.083,3.56,.127);
    b.soft(0xe4a364,x,1.109,.296,1.51,.125,.212);
    b.soft(0xc0804a,x,4.528,.296,1.57,.156,.223);
    const [,y,z]=lamps[s<0?0:1];
    metal.link(0x754421,vec(x,4.52,.23),vec(x,4.52,z),.032);
    if(room.place('pendant',x,y-.358,z,.885,s*.32)){
      const top=y+.522,links=Math.ceil((4.52-top)/.067);
      for(let i=0;i<links;i++)metal.ring(0xa5663a,x,top+(i+.5)*(4.52-top)/links,z,.036,.006,0,i%2?1.57:0,0,10);
      lights.push([x,y,z+.156,1,.436,.116,.713]);
      continue
    }
    b.link(bronze,vec(x,4.52,z),vec(x,y+.32,z),.014);
    b.post(bronze,x,y+.31,z,.197,.159,.3,8);
    b.post(brass,x,y+.217,z,.213,.057,1,8);
    b.post(bronze,x,y-.285,z,.066,.132,2.88,8);
    b.oval(brass,x,y-.379,z,.052,.096,.052,0,0,0,1);
    light.post(ivory,x,y,z,.164,.427,1,8);
    for(let k=0;k<8;k++){
      const dir=turn*k/8,xx=x+sin(dir)*.172,zz=z+cos(dir)*.172;
      b.post(bronze,xx,y,zz,.015,.44);
      b.box(brass,xx,y,zz,.048,.155,.037,0,dir,0)
    }
    lights.push([x,y,z+.109,1,.436,.116,.87])
  }
  if(light.count)light.mesh(scene,new MeshBasicMaterial({vertexColors:true}),false)
}

// Hanging lights against the fountain wall. The two leaves of the shutter
// sit behind the arch. Their brass studs catch grazing light from the lamps.
function niches(room){
  const planks=room.part('post'),metal=room.part('bronze'),stone=room.batch;
  for(const [x,y,z] of lamps.slice(2)){
    const side=Math.sign(x);
    planks.box(0x754128,x,2.025,11.148,1.278,2.354,.121);
    for(let i=0;i<10;i++){
      const dx=(i-4.5)*.123,top=3.128+Math.sqrt(.391-dx*dx);
      planks.box(i%3?0x428e87:0x478c82,x+dx,(top+.883)*.5,11.087,.119,top-.883,.076);
      for(const h of [1.328,2.962])metal.oval(0xf2bc73,x+dx,h,11.004,.016,.018,.012)
    }
    for(const h of [1.328,2.962])planks.box(0x9d542c,x,h,11.028,1.297,.067,.032);
    for(const d of [-1,1]){
      const xx=x+d*.69;
      stone.box(0xe4b883,xx,2.026,11.051,.131,2.25,.25);
      stone.soft(0xe0a963,xx,3.126,11.032,.221,.092,.271,.016);
      metal.ring(brass,x+d*.187,2.15,10.991,.075,.009,0,0,0,18)
    }
    for(let i=0;i<24;i++){
      const a=pi*(i+.5)/24;
      stone.box(i%3?0xf5c290:0xd4975b,x+.69*cos(a),3.124+.69*sin(a),11.041,.131,.091,.245,0,0,a)
    }
    stone.soft(0xd29666,x,.903,11.006,1.57,.156,.37,.025);
    metal.link(0x824e29,vec(x,4.192,11.2),vec(x,4.192,z-.085),.036);
    metal.link(0x9b5932,vec(x,3.991,11.2),vec(x,4.18,10.673),.023);
    if(room.place('pendant',x,y-.358,z,.885,side*.682)){
      const top=y+.522,links=Math.ceil((4.192-top)/.067);
      for(let i=0;i<links;i++)metal.ring(0xc49255,x,top+(i+.5)*(4.192-top)/links,z,.036,.006,0,i%2?1.57:0,0,10);
      room.lights.push([x,y,z-.155,1,.43,.115,.757])
    }else{
      metal.link(bronze,vec(x,4.192,z),vec(x,y+.199,z),.011);
      metal.post(brass,x,y,z,.139,.422,1.04,8)
    }
    room.place('urn',x+side*.382,.978,10.935,side>0?.437:.359,-side*.44)
  }
  planks.box(0x975133,0,5.356,11.15,11.28,.256,.237);
  planks.box(0xc09762,0,5.198,11.117,11.28,.069,.254);
  for(let i=-21;i<=21;i++)planks.box(0xaa7144,i*.244,5.046,11.149,.119,.23,.164,-.14)
}

function spring(room){
  const water=new Batch(),stream=new Batch();
  water.soft(0x237464,0,.81,10.37,4.657,.043,1.052,.012);
  for(let i=-1;i<=1;i++){
    const x=i*.82;
    const jet=new QuadraticBezierCurve3(vec(x,1.213,10.542),vec(x,1.213,10.392),vec(x,.81,10.243));
    const tube=new TubeGeometry(jet,26,.026,10);
    stream.add(tube,0x88e3ef,0,0,0);tube.dispose()
  }
  for(const [batch,flow] of [[water,false],[stream,true]]){
    const material=new ShaderMaterial({
      name:'Copper fountain',side:DoubleSide,
      uniforms:{time:room.time,saltLocal:room.probe.uniforms.saltLocal,flowNoise:room.rig.uniforms.saltNoise},
      vertexShader:`
        uniform float time;
        varying vec3 pos,N;
        void main(){
          pos=position;N=normal;
          `+(flow?`
            float t=clamp((10.54-pos.z)/.3,0.,1.);
            float a=3.1*position.x+17.*t+time*4.;
            pos+=normal*(.0028*sin(a)-.008*t);
            pos.x+=.004*sin(a*.6);
          `:'')+`
          gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.);
        }`,
      fragmentShader:`
        varying vec3 pos,N;
        uniform float time;
        uniform sampler2D flowNoise;
        uniform samplerCube saltLocal;
        void main(){
          vec3 n=normalize(N);
          vec3 V=normalize(cameraPosition-pos);
          vec2 offset=vec2(pos.x-.82*clamp(floor(pos.x/.82+.5),-1.,1.),pos.z-10.24);
          float d=length(offset);
          vec2 rip=texture2D(flowNoise,vec2(pos.x+pos.y,pos.z)*1.31+vec2(.031,.102)*time).rg;
          vec3 base=vec3(.008,.139,.151);
          float foam=.0;
          `+(flow?`
            n=normalize(n+vec3(rip.r-.5,rip.g-.5,rip.r-.5)*.212);
            base=vec3(.063,.184,.198);
            foam=.12+(.5+.5*sin(197.*pos.y+time*19.))*.135*rip.r;
          `:`
            float k=sin(d*84.-13.*time)*.082+sin(d*164.-21.*time)*.026;
            n.xz+=offset/max(.001,d)*exp2(-d*4.8)*k;
            n.xz+=(rip-.5)*vec2(.073,.017);
            n=normalize(n);
            float edge=min(2.327-abs(pos.x),.526-abs(pos.z-10.37));
            base*=.32+.68*smoothstep(.0,.17,edge);
            float shade=sin((9.96*pos.x+3.1*pos.z)+rip.r*.91+time*.7);
            base*=.77+.99*pow(.5+.5*shade,9.)*rip.r;
            foam=(.43+.75*rip.g)*exp2(-18.*d);
          `)+`
          vec3 R=reflect(-V,n);
          vec3 reflected=textureCube(saltLocal,R).rgb;
          float edgeF=pow(1.-clamp(abs(dot(n,V)),0.,1.),4.);
          vec3 c=mix(base,reflected,.27+.57*edgeF);
          c+=pow(max(.0,dot(R,normalize(vec3(.71,.74,-.54)))),47.)*vec3(.74,.67,.42);
          c+=vec3(.69,.93,1.)*foam;
          gl_FragColor=vec4(c,1.);
          #include <colorspace_fragment>
        }`
    });
    const mesh=batch.mesh(room.scene,material,false);
    room.probe.exclude(mesh)
  }
}

function fountain(room){
  const {batch:b,tiles,block}=room,metal=room.part('bronze'),patina=room.part('patina');
  // A fan of staggered flutes and two raised arcs frame running copper spouts.
  const x=0,y=2.61,z=11.102;
  b.post(0x60271c,x,y,z,2.35,.143,1,84,pi/2);
  tiles.post(0x247674,x,y,z-.111,2.201,.082,1,84,pi/2);
  for(const radius of [1.71,2.2,2.34])metal.ring(0xffce81,x,y,z-.183,radius,.045,0,0,0,88);
  for(let i=0;i<40;i++){
    const a=turn*i/40,r=i%2?.91:1.55;
    const c=vec(x+.58*cos(a),y+.58*sin(a),z-.238);
    metal.triangle(i%2?0xe9a954:0xffe6ad,c,
      vec(x+r*cos(a-.055),y+r*sin(a-.055),z-.203),
      vec(x+r*cos(a+.055),y+r*sin(a+.055),z-.203));
    b.oval(bone,x+1.968*cos(a),y+1.968*sin(a),z-.24,.034,.034,.047,0,0,0,1)
  }
  patina.post(0x77989a,0,y,10.816,.525,.12,1,48,pi/2);
  metal.oval(0xffdc91,0,y,10.765,.451,.451,.165,0,0,0,6);
  for(const radius of [.071,.211,.326,.466,.544]){
    metal.ring(0xf6d580,0,y,10.741-.145*Math.sqrt(Math.max(0,1-(radius/.451)**2)),radius,.021,0,0,0,64)
  }
  for(let k=0;k<36;k++){
    const a=turn*k/36;
    metal.oval(0xf5c384,.387*cos(a),y+.387*sin(a),10.674,.021,.021,.032)
  }
  block(0,10.37,4.87,1.26);
  b.soft(bone,0,.369,10.37,4.87,.738,1.26,.045);
  tiles.box(teal,0,.383,9.727,4.63,.546,.057);
  b.soft(0xffdb94,0,.763,10.37,4.98,.12,1.345,.035);
  for(const side of [-1,1]){
    b.soft(0xffe9cf,0,.844,10.37+side*.596,4.98,.096,.156,.016);
    b.soft(0xffe9cf,side*2.412,.844,10.37,.154,.095,1.037,.016)
  }
  for(let i=-1;i<=1;i++){
    const x=i*.82;
    metal.post(0x996c42,x,1.23,10.763,.093,.233,1,12,pi/2);
    metal.post(0xf5c899,x,1.224,10.587,.087,.148,.91,12,pi/2);
    metal.ring(0x985b32,x,1.224,10.507,.076,.013)
  }
  spring(room)

}

export function palace(room,noise,low){
  const {batch:b,block,scene}=room;
  const wall=0xffffff,post=room.part('post'),metal=room.part('bronze');
  const front=room.part('wall','front'),rear=room.part('wall','rear');
  room.lights=[];
  const tiles=room.tiles=room.part('tile'),leaves=new Batch();
  skylight(scene);arcade(room);
  for(const s of [-1,1]){
    front.box(wall,s*(edge+5.68)/2,3.2,-.26,5.68-edge,6.4,.51);
    room.part('wall',s<0?'left':'right').box(wall,s*5.87,3.2,5.55,.56,6.4,11.67);
    tiles.box(teal,s*5.55,.466,5.55,.15,.932,11.5);
    tiles.box(teal,s*4.116,.476,.066,2.98,.952,.151);
    b.soft(0xf0af79,s*4.097,.986,.139,3.022,.088,.12);
    b.box(0x9e5032,s*4.099,.098,.141,3.011,.196,.181);
    for(const z of [1.71,5.4,9.12]){
      post.box(0xca8956,s*5.522,2.52,z,.17,3.31,2.44);
      post.box(0x284345,s*5.404,2.5,z,.12,3.18,2.25);
      for(let i=0;i<24;i++)post.box(0x599a98,s*5.32,1.02+i*.129,z,.148,.073,2.23,0,0,s*.37);
      for(const j of [-1,0,1])post.box(0x377b79,s*5.309,2.48,z+j*1.12,.19,3.27,.064)
    }
    for(const z of colonnade){
      const x=4.72*s;
      block(x,z,.87,.87);
      b.soft(0xc69b71,x,.21,z,.94,.42,.94,.035);
      b.post(bone,x,.45,z,.49,.113,.92,32);
      b.post(0xffebce,x,2.85,z,.371,4.76,.83,32);
      b.post(bone,x,5.18,z,.412,.197,1.09,32);
      for(const h of [.72,.79,4.58,4.67,4.8])metal.post(h===.72?0xecbe76:0x718078,x,h,z,.398,.042,1,32);
      b.soft(0xf6d8ad,x,5.39,z,.957,.26,.957);
      b.box(rust,x,5.78,z,.986,.51,1.028)
    }
    b.box(0xdd7a52,4.72*s,5.86,5.55,1.13,.65,11.36);
    b.box(bone,4.72*s,5.56,5.55,1.24,.103,11.36);
    block(s*4.74,5.39,.92,2.55);
    for(const q of [-1,1])b.box(0xc79168,s*4.74,.22,5.39+q*1.08,.76,.44,.28);
    for(let k=0;k<6;k++)post.box(0xe7b690,s*(4.41+k*.137),.49,5.39,.124,.114,2.62);
    room.place('cushions',s*4.86,.544,5.39+s*.474,.438,-s*(pi/2+.088));
    b.soft(0xffc475,s*3.38,4.98,.153,4.26,.17,.415,.035)
  }
  front.box(wall,0,(height+6.4)*.5,-.26,width,6.4-height,.51);
  b.box(0xd38c5d,0,5.47,.07,11.41,.2,.29);
  b.box(0x9e502d,0,5.353,.058,11.41,.072,.16);
  rear.box(wall,0,3.2,11.47,11.34,6.4,.54);
  for(let i=0;i<8;i++){
    const z=gantryZ(i);
    post.box(0x9e6841,0,6.28,z,10.27,.38,.215,0,roofPitch);
    post.box(0xcd956c,0,6.05,z,10.27,.11,.286,0,roofPitch)
  }
  for(const s of [-1,1]){
    b.box(0xde985a,s*3.1,6.62,5.4,.121,.27,11.3);
    b.box(0x541e12,s*4.28,5.08,5.4,.22,.21,11.3)
  }
  fountain(room);lattices(room);niches(room);
  for(const [key,x,z,h,yaw,r] of pots){
    if(room.place(key,x,key==='palm'?-h*.025:-.009,z,h,yaw)){
      const foot=(key==='palm'?.231:.245)*h;
      block(x,z,2*r,2*r,false);room.dark(x,z,foot,foot,.94,true)
    }else citrus(room,x,z,h*.39,key==='lemon',leaves)
  }
  if(leaves.count)leaves.mesh(scene,room.plain);
  flares(scene,room.lights);
  shafts(room,noise,[
    [-.4,6.12,3.98,-3.82,-6.02,-3.24,.235,.73,0xffcf79,.194],
    [.34,6.18,4.07,-3.84,-6.08,-3.29,.126,.42,0xffdf8b,.084],
    [1.71,6.18,5.48,-3.84,-6.08,-3.29,.202,.54,0xffd57f,.115],
    [3.98,6.12,6.89,-3.82,-6.02,-3.24,.32,.66,0xffcd6b,.11]
  ]);
  const dust=room.dust=new ParticleCloud({
    count:low?320:720,seed:193,speed:[.024,.084],rise:.053,
    size:[.005,.014],life:[3.8,8.6],extent:[4,2.4,5.4],wind:[.06,.02,.031],
    swirl:.036,opacity:.53,start:0xffe6a3,end:0xffdc89,power:1.31
  });
  dust.mesh.position.set(0,2.36,5.53);scene.add(dust.mesh)
}
