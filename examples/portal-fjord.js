import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, Matrix4, Vector4,
  Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry,
  ShaderMaterial, SRGBColorSpace
} from 'three';
import {Aurora} from '../engine/aurora.js';
import {ParticleCloud} from '../engine/particles.js';
import {ApertureWindow} from '../engine/aperture.js';
import {waterRows as horizonRows} from '../engine/water-window.js';
import {PlanarReflection} from '../engine/planar.js';
import {Batch,brass,bronze,clearShapes,edge,flares,height as archHeight,pi,random,sin,cos,teal,turn,vec} from './portal-art.js';
import {shoulderLight} from './portal-light.js';
import {moon,moonRadius,postZ} from './portal-layout.js';
import {arcade} from './portal-palace.js';
import {range} from './portal-range.js';
import {port} from './portal-port.js';

const level=-.54;
const peak=(a,angle,width)=>Math.max(0,1-Math.abs(Math.atan2(sin(a-angle),cos(a-angle)))/width);
function peaks(scene,noise,low){
  const pos=[],uv=[],ids=[];
  const samples=low?384:620,rows=low?17:24;
  for(let j=0;j<3;j++){
    const start=pos.length/3,depth=[68,42,26][j];
    for(let i=0;i<samples;i++){
      const a=i*turn/samples,phase=a+.821*j;
      const ridge=x=>Math.abs(sin(x));
      const height=(.058+.091*ridge(phase*4)+.036*ridge(phase*9.5)+.023*sin(phase*46)+.01*sin(phase*119));
      const defile=peak(a,0,1.3);
      let h=depth*(height*(1.9-j*.42)*(1.-defile*.93));
      if(j===0)h+=depth*(.04+peak(a,-.08,.32)*.078+peak(a,.18,.19)*.176+peak(a,.56,.47)*.31+peak(a,-.40,.26)*.289);
      if(j===1)h+=depth*(peak(a,.43,.5)*.177+peak(a,-.362,.42)*.133);
      if(j===2)h+=depth*(peak(a,.77,.45)*.13+peak(a,-.96,.41)*.098);
      h+=depth*(.0075*sin(a*173+1.1*j)+.007*sin(a*81+.9*j)+.013*sin(a*37+.8*j));
      h=Math.max(.5,h);
      const base=depth+depth*(.082*cos(phase*4)+.028*sin(phase*9)+.012*sin(phase*29));
      for(let k=0;k<=rows;k++){
        const f=k/rows,fuzz=phase-.08*f;
        const rib=ridge(19*fuzz)*.071+ridge(53*fuzz+.45*sin(f*9))*.031+ridge(146*fuzz+f*2.7)*.012;
        const d=base+depth*(f*.29+rib+f*(1.-f)*.029*sin(67*f+47*phase));
        const y=-1.24+(h+1.82)*f;
        pos.push(d*sin(a),y,5+d*cos(a));
        uv.push(depth/68,h);
        if(k<rows){
          const left=start+i*(rows+1)+k,right=start+((i+1)%samples)*(rows+1)+k;
          ids.push(left,left+1,right,right,left+1,right+1)
        }
      }
    }
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new BufferAttribute(new Float32Array(pos),3));
  geo.setAttribute('uv',new BufferAttribute(new Float32Array(uv),2));geo.setIndex(ids);
  geo.computeVertexNormals();
  const mat=new ShaderMaterial({
    side:DoubleSide,uniforms:{grain:{value:noise}},
    vertexShader:`
      varying vec3 pos,vn;
      varying vec2 ridge;
      void main(){
        pos=position;vn=normal;ridge=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      uniform sampler2D grain;
      varying vec3 pos,vn;
      varying vec2 ridge;
      void main(){
        vec3 n=normalize(vn);
        if(dot(n,pos-cameraPosition)>0.)n=-n;
        vec2 st=vec2(pos.x-.61*pos.z,.58*pos.y+pos.z*.043);
        vec3 chips=texture2D(grain,st*vec2(.17,.18)).rgb;
        float fault=texture2D(grain,st*vec2(.032,.026)+chips.r*.013).r;
        vec3 flatN=normalize(cross(dFdx(pos),dFdy(pos)));
        float slope=mix(flatN.y,n.y,.79)+.39*(chips.r-.5);
        float cover=smoothstep(.22,.62,slope+smoothstep(2.,11.,pos.y)*.4+.84*(fault-.5));
        float light=max(0.,dot(n,normalize(vec3(-.72,.23,-.52))));
        float base=smoothstep(-.8,1.06,pos.y);
        vec3 rock=mix(vec3(.006,.009,.021),vec3(.044,.094,.167),light);
        vec3 snow=mix(vec3(.044,.102,.194),vec3(.30,.46,.59),light);
        vec3 col=mix(rock,snow,cover*base*smoothstep(.8,2.1,pos.y+ridge.x));
        col*=.77+.43*chips.r+.08*chips.g;
        float haze=.14*ridge.x+.54*exp2(-max(pos.y,0.)*.64);
        col=mix(col,vec3(.068,.135,.214)*(.52+.49*ridge.x),haze);
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`
  });
  const result=new Mesh(geo,mat);result.name='Snow line';scene.add(result)
}

// The crown is a stack of drooping branch fans. The angle, reach and frost
// line vary independently, so the far shore breaks up against the snow.
function spruce(b,r,x,y,z,h,low){
  const layers=low?8:11,lean=(r()-.5)*.084,phase=r()*turn;
  const cold=.52+r()*.68;
  b.post(0x142438,x,y+h*.45,z,h*.018,h*.93,.25,5);
  for(let i=0;i<layers;i++){
    const t=i/layers,arms=4+Math.floor(t*4);
    const top=1.09-t*.83;
    const root=vec(x+lean*h*(1-t),y+h*top,z);
    for(let j=0;j<arms;j++){
      const a=phase+i*2.39+turn*(j+r()*.37)/arms;
      const span=(.036+.157*t)*h*(.74+.46*r());
      const drop=(.117+r()*.098-.075*t)*h;
      const spot=(f,spread,sag)=>vec(
        root.x+span*(sin(a)*f-cos(a)*spread),root.y-drop*sag,
        z+span*(cos(a)*f+sin(a)*spread)
      );
      const tip=spot(1,0,1.08+r()*.19);
      const left=spot(.52,-.58,.91+r()*.41),right=spot(.64,.53,.98+r()*.24);
      const light=.5+.4*cos(a-1.6)+.25*r();
      const tone=new Color(0x162c41).multiplyScalar(light);
      if(r()>.46+.32*t)tone.lerp(new Color(0x6490af),cold*(1.-t)*(.21+.41*light));
      b.triangle(tone,root,left,tip);
      tone.multiplyScalar(.45+.35*r());
      b.triangle(tone,root,tip,right);
      if(!low&&i%2===0)b.triangle(0x0d1b32,left,tip,spot(.85,-.37,1.36))
    }
  }
}

function inlet(room,noise,low){
  const {scene}=room;
  function simpleRange(){
    peaks(scene,noise,low);
    const trees=new Batch(),branch=random(71821);
    for(const sign of [-1,1])for(let i=0;i<80;i++){
      const a=(.28+i/32)*sign,d=25+branch()*1.14;
      spruce(trees,branch,sin(a)*d,.31,5+cos(a)*d,1.3+branch()*3.24,low)
    }
    trees.mesh(scene,new MeshBasicMaterial({vertexColors:true,side:DoubleSide}),false)
  }
  if(room.inventory.complete){
    room.loading=range(room,noise,low).catch(()=>{
      if(!room.inventory.closed){simpleRange();room.rangeFallback=true;clearShapes()}
      return null
    })
  }else simpleRange();
  port(room,noise,low);
  const cliff=room.part('cliff'),rng=random(56743);
  for(const sign of [-1,1])for(let i=0;i<19;i++){
    const x=sign*(5.68+rng()*2.57),z=3.63+rng()*8.9,h=rng()*.66;
    cliff.rock(0xb8c5cb,x,level-.18,z,.54+rng(),h,.52+rng(),0,rng()*turn,0,2)
  }
}

// .024 * 1.03 horizontal motion, .081 * 1.28 vertical motion, plus filtering.
const archWindow=new ApertureWindow({
  size:[edge*2,archHeight],flipX:true,pad:[.025,.104],
  matrix:new Matrix4().makeTranslation(0,archHeight*.5,0)
});
export function waterRows(camera,rows){return horizonRows(camera,rows,.104)}
export function reflectionWindow(out,camera,w,h,opening){
  const rows=waterRows(camera,h);
  if(opening)return archWindow.fit(out,camera,w,h,rows);
  out.set(0,0,w,rows);return rows>0
}

function inletWater(room,noise,low){
  const {scene}=room;
  const mirror=room.mirror=new PlanarReflection({
    point:[0,level,0],width:low?448:768,height:low?280:416,
    hdr:false,mips:false,exclude:[room.anchor]
  });
  const eye=new PerspectiveCamera(),rect=new Vector4();
  mirror.target.texture.colorSpace=SRGBColorSpace;
  const mat=new ShaderMaterial({
    uniforms:{...mirror.uniforms,pool:{value:noise},time:room.time,pulse:room.pulse,travel:room.travel},
    vertexShader:`
      varying vec3 pos;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.);
        pos=p.xyz;
        gl_Position=projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader:`
      varying vec3 pos;
      uniform sampler2D planarView,pool;
      uniform float time,pulse,travel;
      uniform mat4 planarVP;
      void main(){
        vec3 eye=normalize(cameraPosition-pos);
        float dist=length(cameraPosition-pos);
        vec2 uv=pos.xz;
        vec2 p=uv*vec2(.132,.42),shift=vec2(time*.013,-time*.044);
        vec2 r=texture2D(pool,p+shift).rg;
        vec2 q=vec2(.204*uv.x+.14*uv.y,.46*uv.y-.1*uv.x);
        vec2 s=texture2D(pool,q-shift*.92+vec2(.21,r.r*.16)).rg;
        float rip=texture2D(pool,p*2.9+shift*1.7+vec2(s.r,r.r)*.15).r;
        vec2 n=vec2(s.r-rip,r.r+rip-.96);
        vec4 projected=planarVP*vec4(pos,1.);
        vec2 mirror=projected.xy/max(.01,projected.w)*.5+.5;
        float waveDistance=length(pos.xz-vec2(0.,8.42));
        float surge=travel*.96-waveDistance;
        float crest=exp2(-abs(surge)*.58)*pulse;
        n+=vec2(.03,.24)*crest*sin(surge*5.);
        float nearby=1.-smoothstep(15.,69.,dist);
        vec2 warped=mirror+n*vec2(.024,.081)*nearby;
        vec3 glass=texture2D(planarView,clamp(warped,.002,.998)).rgb;
        // Refraction is weakest by the edge. Keep a finite reflected
        // footprint when a ripple would otherwise sample out of frame.
        vec2 bounds=min(warped,1.-warped);
        float edge=smoothstep(.0,.034,min(bounds.x,bounds.y));
        glass=mix(vec3(.006,.039,.083),glass,.36+.64*edge);
        float fresnel=pow(1.-clamp(eye.y,.0,1.),3.);
        vec3 c=mix(vec3(.002,.021,.043),glass,.31+.57*fresnel);
        float shine=dot(reflect(-eye,normalize(vec3(n.x*.16,1.,n.y*.32))),normalize(vec3(${moon.join(',')})));
        c+=vec3(.44,.77,1.)*pow(max(0.,shine),191.)*(.29+1.24*r.g);
        float light=dot(pos.xz-vec2(0.,5.),pos.xz-vec2(0.,5.));
        c+=vec3(.02,.38,.31)*(pulse*.076+crest*.49)*(.26+s.r)*(.26+.75*fresnel);
        // As the pulse leaves the pier, tiny breaking crests catch the
        // moon briefly. Their world-space seeds stay fixed under yaw.
        float foam=smoothstep(.34,.72,n.y*.76+r.g*.51)*smoothstep(.04,.93,crest);
        c+=vec3(.16,.33,.41)*foam*nearby;
        c+=vec3(.023,.055,.091)*nearby*max(0.,rip-.41);
        c*=.81+.19*smoothstep(0.,18.,light);
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`
  });
  const water=new Mesh(new PlaneGeometry(184,184),mat);
  room.probe.exclude(water);
  water.rotation.x=-pi*.5;water.position.y=level;water.renderOrder=2;
  scene.add(water);mirror.exclude(water);
  // A full camera projection is needed for water, even when the final portal
  // is cropped. Use the same entry-to-exit transform as the walk handoff.
  room.reflect=(renderer,camera,gate)=>{
    eye.projectionMatrix.copy(camera.projectionMatrix);
    eye.near=camera.near;eye.far=camera.far;
    if(gate){
      eye.matrix.multiplyMatrices(gate.transform,camera.matrixWorld);
      eye.matrix.decompose(eye.position,eye.quaternion,eye.scale)
    }else{
      eye.position.copy(camera.position);eye.quaternion.copy(camera.quaternion)
    }
    eye.updateMatrixWorld(true);
    const target=mirror.target,scissor=target.scissor;
    if(!reflectionWindow(rect,eye,target.width,target.height,gate))return;
    if(target.scissorTest&&(rect.x<scissor.x||rect.y<scissor.y||
      rect.x+rect.z>scissor.x+scissor.z||rect.y+rect.w>scissor.y+scissor.w))mirror.invalidate();
    scissor.copy(rect);
    target.scissorTest=scissor.z!==target.width||scissor.w!==target.height;
    mirror.capture(renderer,scene,eye,room.epoch)
  }
}

function sailWheel(room){
  const bronzeFrame=new Batch('bronze'),cloth=new Batch('sail');
  const glow=new Batch(),frameColor=0xd1a96b;
  for(let i=0;i<12;i++){
    const a=turn*i/12;
    const at=(t,f)=>{
      const theta=a+.318*t+f*(.041+.137*Math.sqrt(t));
      const r=.34+1.562*t;
      return vec(r*sin(theta),r*cos(theta),f*(.043+.122*t)-.164*sin(t*pi))
    };
    bronzeFrame.link(frameColor,vec(),at(1.02,-1),.023,.63);
    for(let j=0;j<12;j++){
      const lo=j/12,hi=(j+1)/12;
      const col=j===11?0x89351c:(i%3===0?0xb96236:0xffdfae);
      for(let f=-1;f<1;f+=.5){
        const v=at(lo,f),u=at(hi,f),w=at(hi,f+.5),q=at(lo,f+.5);
        cloth.quad(col,v,u,w,q)
      }
      bronzeFrame.link(0xb17a36,at(lo,1),at(hi,1),.011,.98,5);
      bronzeFrame.link(bronze,at(lo,-1),at(hi,-1),.014,.99,5)
    }
    bronzeFrame.oval(0xffe5a4,...at(1,-1).toArray(),.049,.049,.049,0,0,0,1)
  }
  for(const [r,t] of [[1.958,.014],[.412,.041],[.61,.011],[1.624,.022]])bronzeFrame.ring(frameColor,0,0,.146,r,t,0,0,0,84);
  bronzeFrame.post(0x1e454d,0,0,-.116,.367,.437,1,36,pi/2);
  bronzeFrame.post(brass,0,0,-.35,.298,.117,1,36,pi/2);
  glow.oval(0xffdd94,0,0,-.404,.198,.198,.211,0,0,0,3);
  for(let i=0;i<16;i++){
    const a=turn*i/16;
    bronzeFrame.post(0xc59961,.261*sin(a),.261*cos(a),-.417,.024,.024,1,6,pi/2)
  }
  const wheel=room.wheel=bronzeFrame.mesh(room.scene,room.finish('bronze'),false);
  wheel.position.set(0,3.18,8.437);
  const fabric=room.inventory.maps.get('sail');
  const clothStyle={
    name:'Linen sails',side:DoubleSide,vertexColors:true,normalScale:.62,
    reflector:room.probe,uniforms:{charge:room.pulse},
    vertexHeader:'uniform float charge;',fragmentHeader:'uniform float charge;',
    deform:`
      float r=length(position.xy);
      pos.z+=.024*sin(r*6.8+saltTime*3.1)*charge;
    `,
    coat:`
      float r=length(P.xy-vec2(0.,3.18));
      float warp=sin(r*18.+P.z*53.);
      base*=vec3(1.59,1.34,1.1)*(1.+warp*.037);
      rough=.83;
      float sun=sat(dot(-N,saltSun));
      float wire=1.-smoothstep(.0,.012+fwidth(r),abs(r-1.656));
      emit+=base*(.185+.16*sun+.17*charge);
      emit+=vec3(.86,.43,.105)*wire*(.24+.52*charge);
      emit+=vec3(.93,.22,.043)*exp2(-2.87*r)*(.11+.38*charge);
    `,
    medium:shoulderLight
  };
  const sail=room.rig.surface(fabric?fabric.options(clothStyle):clothStyle);
  cloth.mesh(wheel,sail,false);
  glow.mesh(wheel,new MeshBasicMaterial({vertexColors:true}),false);
  room.flare=flares(room.scene,[[0,3.18,7.972,1,.46,.088,1.421]]);
  // The sparks are a short, world-space burst. They remain behind the rails.
  room.burst=new ParticleCloud({
    count:540,seed:2374,burst:true,life:[1.14,3.78],speed:[1.6,6.65],
    extent:[.16,.16,.17],wind:[0,-.51,0],swirl:.053,rise:.87,delay:.62,
    start:0xffe6b1,end:0x42dbcb,opacity:.91,size:[.015,.043],stretch:.024
  });
  room.burst.mesh.position.set(0,3.18,8.052);room.scene.add(room.burst.mesh)
}

function railLights(room){
  const lamps=new Batch(),b=room.part('bronze'),list=[];
  for(const s of [-1,1])for(let i=0;i<7;i+=2){
    const x=3.332*s,y=1.168+(i>4?.435:0),z=postZ(i);
    b.post(0x84705c,x,y-.113,z,.136,.021,.9,18);
    if(i===2&&room.place('lamp',x,y-.09,z,.509,s*.62)){
      lamps.post(0xffbe71,x,y+.095,z,.044,.155,.73,10);
      list.push([x,y+.094,z,1,.48,.136,.717]);continue
    }
    b.post(0x8e7048,x,y-.024,z,.139,.162,.81,12);
    lamps.post(0xffcd72,x,y+.183,z,.094,.246,1,8);
    b.post(0x653425,x,y+.331,z,.142,.118,.41,8);
    for(let k=0;k<4;k++)b.post(0x6a462a,x+.105*cos(k*pi/2),y+.183,z+.105*sin(k*pi/2),.009,.276,1,7);
    list.push([x,y+.183,z,1,.48,.136,.74])
  }
  room.mirror.exclude(lamps.mesh(room.scene,new MeshBasicMaterial({vertexColors:true}),false));
  flares(room.scene,list)
}

// Parallel copper feeds bend over each stair nosing. A short packet travels
// out of the socket. Only the thin core remains warm under sustained load.
function filament(room){
  const rails=new Batch('bronze'),clamps=room.part('bronze');
  const begin=3.45;
  for(const sign of [-1,1]){
    let previous;
    const point=(z,height)=>{
      const t=(z-begin)/4.86;
      const x=-1.08+(1.08+sign*.136)*t+sign*.099*(1.-t)+.175*sin(t*turn);
      const next=vec(x,height+.0125,z);
      if(previous)rails.link(0xcc8048,previous,next,.009,1,7);
      previous=next
    };
    for(let i=0;i<4;i++){
      const lo=i?5.4+i*.6+.016:begin;
      const hi=i<3?6+i*.6-.015:8.31;
      const height=i*.145;
      const count=Math.ceil((hi-lo)/.107);
      for(let j=0;j<=count;j++){
        point(lo+j*(hi-lo)/count,height);
        if(j>0&&j<count&&j%6===0){
          clamps.box(0x5c4231,previous.x,height+.014,previous.z,.057,.024,.016)
        }
      }
      if(i<3){
        point(hi+.001,height+.126);
        point(hi+.006,height+.141)
      }
    }
  }
  const material=room.rig.surface({
    name:'Copper feed',vertexColors:true,uniforms:{travel:room.travel,pulse:room.pulse},
    fragmentHeader:'uniform float travel,pulse;',metalness:.78,roughness:.32,reflector:room.probe,
    coat:`
      float d=travel-(P.z-3.45);
      float open=smoothstep(-.13,.0,d);
      float wave=exp2(-abs(d)*3.2);
      emit=vec3(.28,.11,.015)*open*pulse+vec3(3.2,1.67,.448)*wave;
    `,medium:shoulderLight
  });
  const result=rails.mesh(room.scene,material,false);room.probe.exclude(result);room.mirror.exclude(result)
}

export function harbour(room,noise,low){
  const {scene,block}=room,b=room.part('post'),stone=room.batch,metal=room.part('bronze'),cliff=room.part('cliff');
  room.aurora=new Aurora({power:.291,moon,moonRadius,stars:.65,lower:0x42d99a,upper:0x8b77df,horizon:0x183359,zenith:0x050c25});
  scene.add(room.aurora.mesh);
  arcade(room);inlet(room,noise,low);inletWater(room,noise,low);
  for(const s of [-1,1]){
    b.box(0x8d6755,s*3.395,-.32,4.784,.146,.65,9.58);
    for(let i=0;i<7;i++){
      const z=postZ(i),x=3.332*s,h=i>4?.435:0;
      b.post(0xe9c9ad,x,.023+h/2,z,.114,2.05+h,.96,18,0,i*1.349);
      metal.post(0x7d6554,x,1.013+h,z,.121,.092,1,18);
      b.post(0xe4cabc,x,1.088+h,z,.116,.113,.944,18,0,i*1.349);
      for(const az of [.73,2.31,4.14,5.51])metal.oval(0xc19873,x+.121*sin(az),1.013+h,z+.121*cos(az),.012,.011,.012);
      for(let j=0;j<2;j++)for(let k=0;k<3;k++){
        b.ring(0xffe9bd,x,.495+j*.404+h+k*.022,z,.119,.012,pi/2,0,0,22)
      }
      room.dark(x,z,.202,.202,.74);
      if(i===6)continue;
      for(let j=0;j<2;j++){
        const point=t=>vec(x-.113*s,.52+j*.404+h-(.154+.037*sin(i+j))*sin(pi*t)+(i===4?t*.435:0),z+1.448*t);
        for(let l=0;l<10;l++)b.link(0xffe3bd,point(l/10),point((l+1)/10),.018,.968,7)
      }
    }
    block(s*2.72,7.92,.93,2.026);
    if(!room.place('barrel',s*2.73,.435,8.48,.913,s*.82)){
      b.post(0xcc9f78,s*2.73,.876,8.48,.371,.884,.96,24)
    }
    if(!room.place('crate',s*2.724,.435,7.683,.381,s*1.37)){
      b.box(0xd0a47b,s*2.72,.632,7.683,.589,.396,.947)
    }
    room.dark(s*2.72,7.92,.86,1.695,.81);
    for(let j=0;j<12;j++){
      const x=s*(4.46+room.rng()*1.34),z=5.56+room.rng()*8;
      cliff.rock(j%2?0xadbed1:0xdddad1,x,-.62,z,.61+room.rng(),.39+room.rng()*.75,.65,0,room.rng()*turn,0,2)
    }
  }
  b.box(0x936b52,0,-.074,9.43,6.821,1.055,.391);
  for(const x of [-3.34,-2.16,-1.13,0,1.13,2.16,3.34]){
    b.post(0xb98869,x,.14,9.398,.103,2.59);
    metal.post(0x786250,x,1.437,9.398,.127,.164)
  }
  b.box(teal,0,1.231,9.436,6.772,.096,.137);
  block(0,8.86,4.52,1.55);
  stone.post(0xf2e5c4,0,.775,8.962,.998,.677,.83,42);
  metal.post(0x688582,0,1.12,8.962,.893,.141,1,42);
  metal.post(0xa18b66,0,2.034,9.157,.183,2.21,.744,22);
  for(const s of [-1,1]){
    metal.link(0xd9a666,vec(s*.63,1.143,9.23),vec(s*.04,3.192,9.23),.065);
    b.link(0x64645b,vec(s*2.95,.04,10.11),vec(0,3.083,9.377),.014)
  }
  room.boat=room.place('boat',-11.82,-1.37,10.06,4.16,.83,true);
  if(room.boat)room.waterline=room.boat.position.y;
  railLights(room);sailWheel(room);filament(room);
  room.dust=new ParticleCloud({
    count:low?430:980,seed:1043,speed:[.024,.084],rise:-.42,
    size:[.006,.023],life:[5.5,10.8],extent:[8.4,4.7,9.3],wind:[.21,0,.056],
    swirl:.099,opacity:.76,start:0xd9fbff,end:0x649ad9,power:1.04
  });
  room.dust.mesh.position.set(-1.3,4.73,7.23);scene.add(room.dust.mesh);
  room.mirror.exclude(room.dust.mesh,room.burst.mesh,room.wheel)
}
