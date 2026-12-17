import * as T from 'three';
import {TAU,lerp,smooth} from '../engine/math.js';

const {sin,cos,PI}=Math;

// The twelve-hour chapter ring is one wrapped mask. Draw the lettering
// locally, then use its coverage to cut the brass through the enamel.
function engraving(low,compact=false){
  const c=document.createElement('canvas');
  const w=c.width=compact?768:low?1024:2048,h=c.height=compact?32:w/16;
  const g=c.getContext('2d',{alpha:false});
  g.fillStyle=compact?'#0c1826':'black';g.fillRect(0,0,w,h);
  g.fillStyle=compact?'#ffcd79':'white';g.textAlign='center';g.textBaseline='middle';
  g.font='bold '+h*.49+'px Georgia, serif';
  const marks=['XII','I','II','III','IV','V','VI','VII','VIII','IX','X','XI'];
  for(let i=0;i<60;i++){
    const x=(i+2.5)*w/60;
    const length=i%5?h*.063:h*.14;
    g.fillRect(x-h*.012,h*.947-length,h*.024,length);
    if(!(i%5))g.fillText(marks[i/5],x,h*.46,w/15);
    else g.fillRect(x-h*.007,h*.038,h*.014,h*.054)
  }
  for(let i=0;i<12;i++){
    const x=(i+1)*w/12;
    g.save();g.translate(x,h*.47);g.scale(.6,1);
    g.rotate(PI*.25);
    g.fillRect(-h*.064,-h*.064,h*.128,h*.128);g.restore()
  }
  // Three strips let the Canvas renderer keep 64 pixels per numeral
  // inside the 256-pixel texture limit. The rim has a seam at each strip.
  let atlas=c;
  if(compact){
    atlas=document.createElement('canvas');
    atlas.width=w/3;atlas.height=h*3;
    const out=atlas.getContext('2d',{alpha:false});
    for(let i=0;i<3;i++)out.drawImage(c,i*w/3,0,w/3,h,0,i*h,w/3,h)
  }
  const map=new T.CanvasTexture(atlas);
  map.wrapS=T.RepeatWrapping;
  map.anisotropy=2;
  map.name='Chapter ring';
  return map
}
function band(inside,outside,strips=1){
  const geo=new T.BufferGeometry(),n=Math.ceil(128/strips),pos=[],uv=[],index=[];
  for(let strip=0;strip<strips;strip++)for(let i=0;i<=n;i++){
    const a=TAU*((strip+i/n)/strips-1/24),j=pos.length/3;
    for(const r of [inside,outside]){
      pos.push(r*sin(a),0,-r*cos(a));uv.push(i/n,1-(strip+Number(r===inside))/strips)
    }
    if(i<n)index.push(j,j+2,j+1,j+1,j+2,j+3)
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(index);geo.computeVertexNormals();
  return geo
}
function pivot(parent,x,y,z){
  const o=new T.Group();
  parent.add(o);o.position.set(x,y,z);return o
}

// Complementary pitch radii fit the separation of the two bearings.
// Webs and pinion teeth are holes and cut-outs, including on the rear.
function cog(count,low){
  const r=count*.021,tip=.024;
  const shape=new T.Shape();
  for(let i=0;i<count;i++){
    const a=TAU*i/count;
    for(const [u,k] of [[-.36,-1],[-.18,1],[.18,1],[.36,-1]]){
      const theta=a+TAU*u/count,x=(r+k*tip)*cos(theta),y=(r+k*tip)*sin(theta);
      if(!i&&u===-.36)shape.moveTo(x,y);else shape.lineTo(x,y)
    }
  }
  shape.closePath();
  const spokes=count===36?6:5;
  for(let k=0;k<spokes;k++){
    const a=k*TAU/spokes,b=(k+1)*TAU/spokes;
    const hole=new T.Path();
    const p=(angle,factor)=>hole.lineTo(cos(angle)*factor*r,sin(angle)*factor*r);
    hole.moveTo(cos(a+.23)*r*.32,sin(a+.23)*r*.32);
    for(let i=0;i<=5;i++)p(lerp(a+.075,b-.075,i/5),.791);
    for(let i=0;i<=3;i++)p(lerp(b-.23,a+.23,i/3),.32);
    hole.closePath();shape.holes.push(hole)
  }
  return new T.ExtrudeGeometry(shape,{depth:.077,bevelEnabled:!low,bevelSegments:1,
    bevelSize:.006,bevelThickness:.007,curveSegments:4}).rotateX(-PI/2)
}
function needle(length){
  const shape=new T.Shape();
  shape.moveTo(-.029,-.72);shape.lineTo(-.047,length-.65);
  shape.lineTo(-.102,length-.49);shape.lineTo(0,length);
  shape.lineTo(.102,length-.49);shape.lineTo(.047,length-.65);
  shape.lineTo(.029,-.72);shape.lineTo(0,-.8);shape.closePath();
  return new T.ExtrudeGeometry(shape,{depth:.031,bevelSize:.008,bevelThickness:.008,bevelSegments:1}).rotateX(-PI/2)
}

// A 256-pixel chapter ring, two moving hands and a single pair of
// meshing gears keep the CPU path inside its texture and triangle limits.
export function handWind({stage,mounting,brace,put,brass,edge}){
  const map=stage.own(engraving(true,true));
  map.colorSpace=T.SRGBColorSpace;
  const chapter=put(band(2.94,3.41,3),new T.MeshStandardMaterial({map,roughness:.36,metalness:.61}),mounting);
  chapter.position.y=.23;
  const minute=put(needle(2.82),brass,mounting);
  const hour=put(needle(2.12),edge,mounting);
  hour.position.y=.079;
  const hub=put(new T.SphereGeometry(.227,8,6),brass,mounting);
  hub.position.y=.12;
  const wheels=[put(cog(36,true),brass,mounting),put(cog(22,true),edge,mounting)];
  wheels[0].position.set(-2.01,-.16,-.76);
  wheels[1].position.set(-2.01,-.16,.458);
  const bridge=put(new T.BoxGeometry(.114,.077,4.59),edge,mounting);
  bridge.position.set(-2.01,-.215,0);
  const cap=new T.SphereGeometry(.096,7,5);
  for(const wheel of wheels){
    const pin=put(cap,edge,mounting);
    pin.position.set(wheel.position.x,-.081,wheel.position.z)
  }
  return (world,hours,rate)=>{
    brace.rotation.y=.058+world*.34;
    hour.rotation.y=-TAU*hours/12;
    minute.rotation.y=-TAU*hours;
    minute.visible=rate<3500;
    wheels[0].rotation.y=world*2.03;
    wheels[1].rotation.y=-world*2.03*36/22
  }
}

export function clockwork({stage,low,mounting,dial,brace,rim,ticks,put,surface,panel,brass,edge,line,charcoal}){
  const chapter=stage.own(engraving(low));
  const insert=surface(0x102225,.295,.46,{
    uniforms:{inscription:{value:chapter}},fragmentHeader:'uniform sampler2D inscription;',
    paint:`
      float score=texture2D(inscription,vUV).r;
      float brassDust=noiseAt(vUV*vec2(4.,.082));
      float relief=smoothstep(.03,.58,score);
      base=mix(base,vec3(.95,.58,.21),score)*(.76+.41*brassDust);
      metal=mix(metal,.88,score);
      rough+=brassDust*.125;
      emit+=vec3(.82,.43,.14)*relief;
    `});
  rim(mounting,3.027,.641,.353,0,edge);
  const plate=put(band(2.741,3.34),insert,mounting);plate.position.y=.185;
  rim(mounting,2.77,.062,.105,.2,brass);
  rim(mounting,3.328,.064,.082,.2,brass);
  rim(mounting,2.738,.012,.026,.243,line);
  rim(mounting,3.43,.167,.432,0,charcoal);
  rim(mounting,3.52,.083,.324,0,brass);
  rim(dial,2.676,.063,.165,.085,charcoal);
  rim(dial,2.642,.028,.115,.121,brass);
  ticks(dial,120,2.68,.176,.022,.023,.082,brass);
  ticks(dial,12,2.69,.184,.023,.026,.158,line);
  rim(brace,3.65,.145,.153,0,edge);
  ticks(brace,180,3.734,0,.074,.142,.094,brass);
  const stud=new T.SphereGeometry(1,10,7),shaft=new T.CylinderGeometry(1,1,1,12);
  const pin=(parent,r,y,height,m)=>{
    const mesh=put(shaft,m,parent);
    mesh.scale.set(r,height,r);mesh.position.y=y;return mesh
  };
  const bolts=put(stud,brass,mounting,60),dummy=new T.Object3D();
  for(let i=0;i<60;i++){
    const a=i/60*TAU;
    dummy.position.set(3.43*sin(a),.21,3.43*cos(a));
    dummy.scale.setScalar(i%5?.033:.076);dummy.updateMatrix();
    bolts.setMatrixAt(i,dummy.matrix)
  }
  const bronzed=surface(0xe4a153,.325,.85,{lamp:panel,grain:.135});
  const jewel=surface(0x983513,.19,.56,{lamp:panel,emission:0xf54b17,intensity:.37});
  const large=cog(36,low),small=cog(22,low),wheels=[];
  const dist=(36+22)*.021;
  for(const [x,z,a]of [[-2.03,-.35,-1.47],[2.12,-.36,1.67],[-1.28,1.65,.065]]){
    const support=pivot(mounting,x,-.186,z);
    support.rotation.y=-a;
    const strut=put(new T.BoxGeometry(dist+.34,.107,.166),bronzed,support);
    strut.position.set(dist*.5,-.172,0);
    for(let j=0;j<2;j++){
      const axle=pivot(support,dist*j,0,0);
      const wheel=put(j?small:large,j?brass:bronzed,axle);
      wheel.position.y=-.062;
      pin(axle,.135,-.031,.368,charcoal);
      pin(axle,.091,.156,.036,brass);
      const ruby=put(stud,jewel,axle);ruby.position.y=.195;ruby.scale.set(.052,.073,.052);
      wheels.push(wheel)
    }
  }
  const hands=pivot(mounting,0,.015,0);
  pin(hands,.264,.07,.45,charcoal);
  pin(hands,.21,.301,.083,brass);pin(hands,.124,.367,.085,jewel);
  const slender=surface(0xd89648,.31,.81,{lamp:panel,transparent:true});
  const minute=put(needle(2.76),slender,hands);
  const hour=put(needle(1.95),edge,hands);hour.position.y=.104;
  const drum=new T.TorusGeometry(.298,.033,6,36).rotateX(-PI/2);
  const trim=put(drum,brass,hands);trim.position.y=.173;
  // A pair of pierced circular bridges supports the central arbor.
  const bridge=new T.TorusGeometry(1.327,.049,7,48).rotateX(-PI/2);
  for(const sign of [-1,1]){
    const hoop=put(bridge,edge,mounting);
    hoop.position.set(sign*1.327,-.237,0)
  }
  const ruby=new T.Color(0xff6d21);
  return (world,hours,rate)=>{
    brace.rotation.y=.058+world*.34;
    // Keep actual solar time, including the wrap at midnight. The narrow
    // minute hand loses contrast during the simulated long exposure.
    hour.rotation.y=-TAU*hours/12;
    minute.rotation.y=-TAU*hours;
    slender.uniforms.saltFactors.value[3]=1.-.84*smooth(50,6300,rate);
    const release=smooth(.91,1.26,world)*(1.-smooth(1.33,1.97,world));
    jewel.uniforms.emission.value.copy(ruby).multiplyScalar(.39+3.16*release);
    for(let i=0;i<wheels.length;i++){
      const sign=i===2||i===3?-1:1;
      const spin=sign*world*(2.03+.29*Math.floor(i/2));
      wheels[i].rotation.y=i%2?(PI-spin*36)/22:spin
    }
  }
}
