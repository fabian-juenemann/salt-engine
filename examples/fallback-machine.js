import {
  BoxGeometry,BufferGeometry,Color,CylinderGeometry,DataTexture,DirectionalLight,
  DoubleSide,Float32BufferAttribute,Group,HemisphereLight,InstancedMesh,Matrix4,
  Mesh,MeshBasicMaterial,MeshStandardMaterial,PlaneGeometry,PointLight,RepeatWrapping,SRGBColorSpace
} from 'three';
import {TAU,clamp,smooth,random} from '../engine/math.js';

export const bladeCount=11;

// A stationary, softly lit cyclorama. The tiny fixed grain breaks up banding
// in the dark end of the ramp without flickering during a camera move.
export function studio(data,w,h){
  let seed=2147483647;
  for(let y=0;y<h;y++){
    const v=(y+.5)/h,fall=(v-.39)*(v-.39)*4,ledge=smooth(.52,.92,v);
    for(let x=0;x<w;x++){
      const u=(x+.5)/w-.5,l=u+.14,r=u-.25;
      const blue=1/(1+19*l*l+fall*2),warm=1/(1+31*r*r+fall*2.7);
      const floor=ledge/(1+u*u*10+(v-.82)*(v-.82)*65);
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      const base=3+(seed&255)*.012,i=(y*w+x)*4;
      data[i]=base+blue*21+warm*28+floor*62;
      data[i+1]=base+blue*55+warm*18+floor*56;
      data[i+2]=base+blue*74+warm*11+floor*54;
      data[i+3]=255
    }
  }
}

function bitmap(w,h,pixel){
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=4*(x+y*w);pixel(x,y,data,i)
  }
  const map=new DataTexture(new Uint8Array(data.buffer),w,h);
  map.colorSpace=SRGBColorSpace;map.needsUpdate=true;
  return map
}

// Five bands in one 48 Ki-pixel atlas. Cylindrical UVs on the shell,
// instrument scale, nose, pivot collars and turned rim share one texture.
function makeFinish(){
  const grain=random(651);
  const texture=bitmap(256,192,(x,y,d,i)=>{
    const noise=(grain()-.5)*8,brush=Math.sin(6*x)*3+noise;
    let c=233+brush,r,g,b;
    if(y<90){
      // Recessed cooling slots with a tiny lip on the illuminated side.
      const a=Math.abs((x%32)-15.5)-3,t=Math.abs(y-44.5)-24;
      const s=Math.hypot(Math.max(0,a),Math.max(0,t))-4;
      if(s<=0)c=18+noise+(a>2?15:0)+(y<23?0:4)+(y%7===0?32:0);
      else if(s<2)c=x%32<16?88:253;
      else if(y===4||y===5||y===84||y===85)c=87;
      else if(y===7||y===87)c=254;
    }else if(y<120){
      // A repeated graduation around the inlet. Longer amber marks
      // indicate the position of each recessed mounting bolt.
      const dx=x%16,q=x%64;
      c=42+noise;
      if(y<92||y>117)c=146+noise;
      if(dx<2&&y>=(q<2?95:102)&&y<114)c=203;
      if(x<4&&y>=94&&y<116){r=255;g=130;b=35}
    }else if(y<156){
      c=203+noise+16*Math.sin(y*3.4);
      if((x%32)<4&&y>128&&y<149)c=28+noise;
      if(y===125||y===151)c=104+noise
    }else if(y<168){
      c=138+noise+Math.sin((x+.4)*TAU/8)*61;
      if(y<158||y>165)c=232+noise
    }else{
      c=238+noise+Math.sin(y*4.4)*7+Math.sin(y*.85+x*.04)*4;
      if(y===174||y===186)c=200+noise;
      if(y===175||y===187)c=255
    }
    d[i]=r??c;d[i+1]=g??c;d[i+2]=b??c;d[i+3]=255
  });
  texture.wrapS=RepeatWrapping;
  return texture
}

function shadow(x,y,d,i){
  const u=Math.abs((x-63.5)/64)*2.65,v=Math.abs((y-63.5)/64)*1.47;
  const broad=.46*Math.exp(-(u*u*.5+v*v*2.7));
  const contact=.43*Math.exp(-(Math.max(0,u-1.42)**2*23+Math.max(0,v-.37)**2*14));
  const feet=.59*Math.exp(-((u-1.45)**2*22+(v-.43)**2*31));
  d[i]=2;d[i+1]=4;d[i+2]=6;d[i+3]=255*clamp(broad+contact+feet)
}

function surface(position,index,normals,colors,uv){
  const g=new BufferGeometry();
  g.setIndex(index);g.setAttribute('position',new Float32BufferAttribute(position,3));
  if(normals)g.setAttribute('normal',new Float32BufferAttribute(normals,3));
  else g.computeVertexNormals();
  if(colors)g.setAttribute('color',new Float32BufferAttribute(colors,3));
  if(uv)g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  return g
}

// Revolve a measured section about Z. Each station specifies radius,
// depth, normal angle from the radial axis, contact attenuation and atlas row.
// Independently set normals let a .01-unit chamfer catch the key light.
function turned(profile,n,tiles=1){
  const p=[],normal=[],color=[],uv=[],index=[];
  for(let j=0;j<profile.length;j++){
    const [r,z,angle,ao=1,row=0]=profile[j],k=angle*TAU/360;
    const radial=Math.cos(k),axial=Math.sin(k);
    for(let i=0;i<=n;i++){
      const a=i*TAU/n,c=Math.cos(a),s=Math.sin(a);
      p.push(r*c,r*s,z);normal.push(c*radial,s*radial,axial);
      color.push(ao,ao,ao);uv.push(i*tiles/n,(row+.5)/192);
      if(i&&j){
        const q=j*(n+1)+i;
        index.push(q-n-2,q-n-1,q,q-n-2,q,q-1)
      }
    }
  }
  return surface(p,index,normal,color,uv)
}

// Vary chord, pitch, camber and sweep along each blade. A folded leading
// edge and narrow contrasting tip remain legible as the impeller rotates.
function blade(compact){
  const p=[],color=[],index=[];
  const root=new Color(0x244456),steel=new Color(0x9dbcca),edge=new Color(0xd5e4e6);
  const copper=new Color(0xff7731),black=new Color(0x1b2b30),v=new Color();
  const rows=compact?[0,.22,.45,.68,.85,.872,.93,.95,1]:[0,.09,.24,.42,.59,.74,.85,.872,.93,.95,1];
  const cols=compact?[0,.032,.31,.68,1]:[0,.024,.087,.23,.47,.71,.93,1],n=cols.length;
  for(let j=0;j<rows.length;j++)for(let i=0;i<n;i++){
    const t=rows[j],u=cols[i],k=u-.5;
    const r=.302+.867*t-.079*Math.pow(Math.abs(2*k),5)*t**4;
    const a=-.69*t*t+(.655-.15*t)*k;
    const z=.09+.008*t+(.39-.14*t)*k+.083*Math.sin(u*Math.PI)-.016*Number(i===0);
    p.push(r*Math.cos(a),r*Math.sin(a),z);
    v.copy(root).lerp(steel,.23*t+.6*u);
    if(u<.03)v.copy(edge);
    if(t>=.872&&t<=.93)v.copy(copper);
    if(t===1)v.copy(black);
    v.multiplyScalar((.1+.9*smooth(0,.27,t))*(1-.63*smooth(.87,1,t)));
    color.push(v.r,v.g,v.b);
    if(i&&j){
      const q=j*n+i;
      index.push(q-n-1,q-1,q,q-n-1,q,q-n)
    }
  }
  return surface(p,index,null,color)
}

// Octagonal castings with a rolled edge at top and bottom, in Y-up space.
function casting(w,h,d,r){
  const a=w/2,b=d/2,t=Math.min(.025,h*.18,r*.56);
  const corners=[[-a+r,b],[a-r,b],[a,b-r],[a,-b+r],[a-r,-b],[-a+r,-b],[-a,-b+r],[-a,b-r]];
  const p=[],index=[],n=[],color=[];
  for(let j=0;j<4;j++)for(let i=0;i<8;i++){
    const [x,z]=corners[i],xAxis=i===2||i===3||i===6||i===7;
    const ny=[-1,-.14,.14,1][j],s=(j===0||j===3)?t:0;
    p.push(x-Math.sign(x)*s,[0,t,h-t,h][j]-.5*h,z-Math.sign(z)*s);
    n.push(Math.sign(x)*(xAxis?1:.24),ny,Math.sign(z)*(xAxis?.24:1));
    const ao=h>.5?[.1,.26,.84,.38][j]:[.42,.66,1,1][j];
    color.push(ao,ao,ao)
    if(j){
      const k=(j-1)*8+i,l=(j-1)*8+(i+1)%8;
      index.push(k,l,l+8,k,l+8,k+8)
    }
  }
  for(const [y,dir] of [[-.5*h,-1],[.5*h,1]]){
    const offset=p.length/3;
    for(const [x,z] of corners){
      p.push(x-Math.sign(x)*t,y,z-Math.sign(z)*t);n.push(0,dir,0)
      color.push(1,1,1)
    }
    for(let i=1;i<7;i++){
      if(dir>0)index.push(offset,offset+i,offset+i+1);
      else index.push(offset,offset+i+1,offset+i)
    }
  }
  return surface(p,index,n,color)
}

// The mounting plate receives a contact gradient from the cylinder and
// two darker pads under the support castings.
function deck(){
  const p=[],tint=[],index=[],n=8;
  for(let j=0;j<=2;j++)for(let i=0;i<=n;i++){
    const x=(i/n-.5)*2.87,z=(.5-j/2)*1.067;
    const support=smooth(1.02,1.44,Math.abs(x));
    const falloff=.25+.75*smooth(.28,1.02,Math.abs(x));
    const k=(.16+.84*falloff)*(.53+.47*Math.abs(z)*1.7)*(1-.94*support);
    p.push(x,0,z);tint.push(k,k,k);
    if(i&&j){
      const a=j*(n+1)+i;
      index.push(a-n-2,a-n-1,a,a-n-2,a,a-1)
    }
  }
  return surface(p,index,null,tint)
}

// Helical stream traces in physical space. Each tapered strip is depth-tested
// against the casing and rotor. No postprocessing pass or image readback.
function streamlines(frame,compact){
  const count=compact?6:8,steps=compact?10:14;
  const g=new BufferGeometry(),a=new Float32BufferAttribute(new Float32Array(count*(steps+1)*6),3);
  const indices=[];
  for(let j=0;j<count;j++)for(let k=0;k<steps;k++){
    const i=2*(j*(steps+1)+k);indices.push(i,i+1,i+2,i+1,i+3,i+2)
  }
  g.setIndex(indices);g.setAttribute('position',a);
  const m=new MeshBasicMaterial({color:0x9fe5ff,transparent:true,side:DoubleSide,depthWrite:false});
  const traces=new Mesh(g,m);traces.frustumCulled=false;traces.visible=false;frame.add(traces);
  const xyz=a.array;
  return (turn,open,weight,camera)=>{
    m.opacity=.6*weight*(1-smooth(0,.35,open));
    traces.visible=m.opacity>.01;
    if(!traces.visible)return;
    const c0=Math.cos(frame.rotation.y),s0=Math.sin(frame.rotation.y);
    const x0=camera.position.x-frame.position.x,z0=camera.position.z;
    const ex=c0*x0-s0*z0,ey=camera.position.y,ez=s0*x0+c0*z0;
    for(let j=0,i=0;j<count;j++){
      const phase=((turn/TAU)*4+j*.382)%1,angle=j*TAU*.618;
      const radius=.49+.56*((j*.338)%1);
      const envelope=smooth(0,.13,phase)*(1-smooth(.86,1,phase));
      for(let k=0;k<=steps;k++){
        const u=k/steps,z=2.39-4.78*u;
        const t=Math.max(0,.23-z),theta=angle+t*t*.19;
        const r=radius*(1+.098*z*z);
        const pulse=envelope*Math.max(0,1-Math.abs(phase-u)*6.7);
        const width=(compact?.012:.0066)*(1+1.85*pulse)*Math.min(1,Math.sin(u*Math.PI)*2.8);
        const c=Math.cos(theta),s=Math.sin(theta),x=r*c,y=r*s;
        // Cross the tangent with the eye vector to keep the width legible
        // when a stream bends towards the viewer.
        const dr=.196*radius*z,da=-.38*t,dx=dr*c-r*s*da,dy=dr*s+r*c*da;
        const nx=dy*(ez-z)-(ey-y),ny=ex-x-dx*(ez-z),nz=dx*(ey-y)-dy*(ex-x);
        const w=width/Math.sqrt(nx*nx+ny*ny+nz*nz+1e-10);
        xyz[i++]=x-w*nx;xyz[i++]=y-w*ny;xyz[i++]=z-w*nz;
        xyz[i++]=x+w*nx;xyz[i++]=y+w*ny;xyz[i++]=z+w*nz
      }
    }
  }
}

export function machine(scene,compact){
  const detail=n=>compact?Math.min(n,Math.max(8,Math.round(n*.5))):n;
  const group=parent=>{const g=new Group();parent.add(g);return g};
  const frame=group(scene),body=group(frame),front=group(frame),wheel=group(frame);
  const cap=group(frame),rear=group(frame);
  const finish=makeFinish(),contact=bitmap(128,128,shadow);
  const paint=(color,roughness=.4,metalness=.6,map=null)=>{
    const m=new MeshStandardMaterial({color,roughness,metalness,map});
    m.vertexColors=true;return m
  };
  const alloy=paint(0xc5cace,.255,.89),brass=paint(0xf29543,.24,.84);
  const orange=paint(0xff5810,.28,.48),iron=paint(0x536171,.3,.76);
  const steel=paint(0x8996a2,.235,.84,finish);
  const resin=paint(0x1a232a,.52,.06),slate=paint(0x344351,.31,.73),ink=paint(0x0d1218,.68,.08);
  const panel=paint(0xbfc6bf,.42,.67,finish),scale=paint(0xe4eff7,.44,.28,finish);
  const grooved=paint(0xb1bdc6,.35,.76,finish);
  const add=(parent,g,m,x=0,y=0,z=0)=>{
    g.computeBoundingSphere();
    const mesh=new Mesh(g,m);mesh.position.set(x,y,z);parent.add(mesh);return mesh
  };
  const ring=(parent,points,mat,n=48,tiles=1)=>add(parent,turned(points,detail(n),tiles),mat);
  const axis=(r,h,n=24)=>new CylinderGeometry(r,r,h,detail(Math.min(20,n))).rotateX(Math.PI/2);
  const array=(parent,g,m,count,rad,z,a0=0)=>{
    const mesh=new InstancedMesh(g,m,count),matrix=new Matrix4();
    g.computeBoundingSphere();
    for(let i=0;i<count;i++){
      const a=i*TAU/count+a0;
      matrix.makeRotationZ(a).setPosition(rad*Math.cos(a),rad*Math.sin(a),z);
      mesh.setMatrixAt(i,matrix)
    }
    parent.add(mesh);return mesh
  };

  // Inlet, machined lip, reference scale and twelve captive screw heads.
  ring(front,[[1.384,.256,-65,.38],[1.45,.27,-25],[1.469,.29,0],[1.472,.4,8],
    [1.459,.433,37],[1.431,.462,73],[1.396,.468,87],[1.291,.468,90],
    [1.254,.463,108],[1.219,.444,132],[1.193,.412,155],[1.174,.34,171,.47],
    [1.174,.258,184,.22],[1.384,.256,265,.45]].map(([r,z,a,ao],i)=>
      [r,z,a,ao,[168,169,170,174,175,177,179,187,189,190,191,191,191,191][i]]),steel,64,8);
  ring(front,[[1.472,.336,0,.8],[1.478,.345,5],[1.478,.392,5],[1.472,.399,65,.4]],orange,64);
  ring(front,[[1.397,.469,75,1,90],[1.343,.47,90,1,119]],scale,64,8);
  ring(front,[[1.255,.466,109],[1.206,.447,127],[1.176,.388,160,.5]],orange,64);
  array(front,turned([[.045,-.004,0,.35],[.044,.004,62],[.035,.007,85],[.026,0,145,.24]],compact?5:7),alloy,12,1.314,.469);
  array(front,new CylinderGeometry(.0265,.025,.016,6).rotateX(Math.PI/2),ink,12,1.314,.473);

  // The stationary casing, intake liner and bolted rear spider.
  ring(body,[[1.28,-.603,-50,.42],[1.37,-.576,-32],[1.398,-.53,-6],[1.416,.172,3],
    [1.429,.204,14],[1.424,.252,64,.55],[1.174,.249,100,.32],[1.173,.132,179,.35],
    [1.19,-.533,187,.09],[1.253,-.61,228,.32],[1.28,-.603,270,.45]],slate);
  ring(body,[[1.398,-.517,-19,.43,0],[1.418,-.483,0,.85,4],
    [1.442,.101,1,1,84],[1.421,.149,57,.49,89]],panel,56,8);
  ring(body,[[1.433,.143,0,.22],[1.449,.156,9],[1.449,.223,12],[1.433,.248,75,.22]],resin);
  ring(rear,[[1.229,-.724,-70],[1.345,-.708,-40],[1.382,-.638,-5],[1.353,-.568,57],
    [1.167,-.562,116,.68],[1.167,-.67,198,.56],[1.229,-.724,245]],iron,48);
  array(rear,new BoxGeometry(.834,.066,.138).rotateX(.31),iron,9,.786,-.656);
  ring(rear,[[.064,-.888,-90],[.295,-.888,-82],[.362,-.842,-27],[.381,-.758,0],
    [.381,-.35,0],[.294,-.26,76],[.063,-.26,90]],slate,32);
  array(rear,new BoxGeometry(.054,.032,.376),iron,compact?10:16,.382,-.53);
  array(rear,new BoxGeometry(.049,.048,.155),brass,compact?8:14,.371,-.346);
  add(rear,axis(.262,.059,32),orange,0,0,-.897);
  add(rear,axis(.203,.023),alloy,0,0,-.933);
  add(rear,axis(.141,.03,16),resin,0,0,-.947);
  add(body,axis(.082,1.084,20),alloy,0,0,-.16);

  // Twisted impeller, thrust collar and separate nose assembly.
  const blades=paint(0xffffff,.325,.8);blades.side=DoubleSide;
  array(wheel,blade(compact),blades,bladeCount,0,0);
  ring(wheel,[[.105,-.143,-95],[.289,-.143,-80],[.339,-.094,-28],[.345,.237,4],
    [.321,.292,48],[.285,.31,90],[.102,.31,90,.5],[.102,-.143,180,.2]],slate,36);
  ring(wheel,[[.347,.191,0],[.354,.237,9],[.335,.28,31],[.321,.293,54]],brass,36);
  ring(cap,[[.094,.307,-110,.36],[.305,.309,-65,.6],[.326,.337,-16],[.317,.4,25],
    [.277,.45,62],[.248,.459,83],[.199,.46,87],[.174,.441,151,.56],[.092,.442,91]],alloy,40);
  ring(cap,[[.32,.391,14,1,120],[.29,.442,47,1,155]],grooved,40,4);
  ring(cap,[[.249,.463,87],[.242,.475,88],[.192,.474,97],[.174,.444,145,.52]],orange,32);
  add(cap,axis(.172,.069,32),ink,0,0,.447);
  add(cap,axis(.143,.039,32),brass,0,0,.471);
  add(cap,turned([[.123,.481,0,.42],[.124,.499,17],[.113,.51,45],[.064,.51,90]],6),slate);
  add(cap,axis(.067,.026,16),alloy,0,0,.51);
  add(cap,new CylinderGeometry(.033,.033,.014,6).rotateX(Math.PI/2),ink,0,0,.519);

  // A low, chamfered plinth with rubber isolators and two pivot yokes.
  add(body,casting(3.355,.166,1.197,.164),slate,0,-1.642,-.056);
  add(body,casting(3.309,.047,1.17,.145),iron,0,-1.547,-.056);
  add(body,deck(),iron,0,-1.522,-.056);
  add(body,casting(3.245,.034,1.136,.14),orange,0,-1.729,-.056);
  for(const sign of [-1,1]){
    const x=sign*1.516;
    add(body,casting(.264,1.538,.438,.073),iron,x,-.762,-.06);
    add(body,casting(.145,1.129,.043,.019),slate,x,-.845,.156);
    add(body,casting(.281,.105,.76,.074),resin,x,-1.491,-.06);
    for(const z of [-.459,.348]){
      add(body,new CylinderGeometry(.146,.151,.078,detail(16)),resin,x,-1.775,z);
      add(body,new CylinderGeometry(.057,.062,.032,6),alloy,x,-1.507,z)
    }
    const hub=group(body);hub.position.set(1.401*sign,0,-.06);hub.rotation.y=sign*Math.PI/2;
    ring(hub,[[.242,0,-60,.54],[.274,.033,-7],[.274,.241,0],[.245,.27,61],[.06,.27,90]],slate,20);
    ring(hub,[[.275,.153,0,1,156],[.276,.226,0,1,167]],grooved,24);
    add(hub,axis(.205,.042,24),orange,0,0,.277);
    add(hub,axis(.158,.04,24),resin,0,0,.294);
    add(hub,new CylinderGeometry(.109,.109,.064,6).rotateX(Math.PI/2),alloy,0,0,.302);
    add(hub,new CylinderGeometry(.054,.054,.037,6).rotateX(Math.PI/2),ink,0,0,.319)
  }
  const shade=new MeshBasicMaterial({map:contact,transparent:true,side:DoubleSide,depthWrite:false});
  const floor=add(body,new PlaneGeometry(5.3,2.94).rotateX(-Math.PI/2),shade,0,-1.815,-.056);
  wheel.traverse(o=>{o.renderOrder=10});

  const sky=new HemisphereLight(0xb5d8ff,0xd58455,.28);
  const key=new PointLight(0xffebce,95,11,2),rim=new DirectionalLight(0x80dbff,6.8);
  const edge=new DirectionalLight(0xffb169,3.8);
  scene.add(sky,key,rim,edge);
  const fixed=[body,front,cap,rear],flow=streamlines(frame,compact);
  return {fixed,floor,wheel,
    pose(turn,open,side,start=0,air=0,camera){
      frame.rotation.y=-.49*open;frame.position.x=.28*open;
      flow(turn,open,air,camera);
      // The nut unlocks first. Separate the rotor and the two castings in
      // order. Scrubbing back through the same positions reverses each step.
      body.position.z=-.49*smooth(.12,.98,open);rear.position.z=-1.24*smooth(.12,1,open);
      front.position.z=.19*smooth(.22,.88,open)+.117*start;
      wheel.position.z=1.19*smooth(.13,.96,open);
      cap.rotation.z=.82*smooth(0,.27,open);cap.position.z=2*smooth(.025,.85,open)+.25*start;
      wheel.rotation.z=turn;
      key.position.set(-1.9+6.6*side+5.6*start,2.32-1.6*side,3.48-2.34*side);
      key.intensity=93+31*side;sky.intensity=.28-.17*side;
      rim.position.set(-4,1.45,-1.7+1.23*side);
      edge.position.set(2,.16, -1.32+2.4*side);
      edge.intensity=3.8-1.6*side
    },
    dispose(){
      const items=new Set([finish,contact]);
      frame.traverse(o=>{if(o.isMesh){items.add(o.geometry);items.add(o.material);if(o.isInstancedMesh)items.add(o)}});
      for(const item of items)item.dispose();
      scene.clear()
    }
  }
}
