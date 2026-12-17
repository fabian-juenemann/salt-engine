import {DataTexture,DoubleSide,LinearMipmapLinearFilter,LinearFilter,Vector2,Vector3,Vector4,Matrix4,Sphere} from 'three';
import {PackedFaces} from './face-batch.js';
import {TAU} from './math.js';

const {sin,cos,abs}=Math;
const slot=value=>typeof value==='number'?{value}:value;

// Draw each tile into the same scratch buffer. Extend the interior edges
// before reduction. In particular, keep the energy of one-pixel mortar
// instead of choosing one sample phase for the whole wall.
export function facadeAtlas({columns=1,rows=1,tile=64,padding=3,lean=false,authoredEdges=false,paint,name='Facade masks'}={}){
  if(typeof paint!=='function')throw TypeError('Expected a synchronous RGBA tile painter');
  if(typeof authoredEdges!=='boolean'||typeof lean!=='boolean')throw TypeError('Expected boolean facade options');
  if(![columns,rows,tile,padding].every(Number.isSafeInteger)||columns<1||rows<1||tile<2||tile>1024||
    padding<0||2*padding>tile-2||lean&&tile%2||Math.max(columns,rows)*tile>4096)
    throw RangeError('Bad facade atlas dimensions or border');
  const step=lean?2:1,span=tile/step,w=span*columns,h=span*rows;
  const rgba=new Uint8Array(4*w*h),tmp=new Uint8Array(4*tile*tile),uv=new Map();
  const edge=new Uint16Array(tile);
  for(let i=0;i<tile;i++)edge[i]=authoredEdges?i:Math.max(padding,Math.min(tile-padding-1,i));
  for(let id=0;id<rows*columns;id++){
    const x=(id%columns)*span,y=Math.floor(id/columns)*span;
    tmp.fill(0);
    if(paint(id,tmp,tile,padding)?.then)throw TypeError('Facade painting must be synchronous');
    for(let j=0;j<span;j++){
      const lo=4*tile*edge[j*step],hi=lean?4*tile*edge[j*step+1]:lo;
      let dst=4*((y+j)*w+x);
      for(let i=0;i<span;i++){
        const a=4*edge[i*step],b=lean?4*edge[i*step+1]:a;
        for(let k=0;k<4;k++)rgba[dst++]=lean?
          (tmp[lo+a+k]+tmp[lo+b+k]+tmp[hi+a+k]+tmp[hi+b+k]+2)>>2:tmp[lo+a+k]
      }
    }
  }
  const texture=new DataTexture(rgba,w,h);
  texture.name=name;texture.magFilter=LinearFilter;texture.minFilter=LinearMipmapLinearFilter;
  texture.generateMipmaps=true;texture.anisotropy=2;texture.needsUpdate=true;
  let closed=false;
  return {texture,columns,rows,crop(id){
    if(!Number.isInteger(id)||id<0||id>=columns*rows)throw RangeError('Unknown facade tile '+id);
    let rect=uv.get(id);
    if(!rect){
      const x=(id%columns)*span,y=Math.floor(id/columns)*span,inset=(padding+.5)/step;
      uv.set(id,rect=Object.freeze([(x+inset)/w,(y+inset)/h,(x+span-inset)/w,(y+span-inset)/h]))
    }
    return rect
  },dispose(){if(!closed){closed=true;texture.dispose()}}}
}

// A stretched beam can have a very loose transformed sphere. A second
// conservative enclosure from the transformed boxes can tighten it once,
// with no callback or camera-specific visibility state at render time.
export function fitStaticBounds(mesh,{fresh=false}={}){
  if(!mesh?.isInstancedMesh||typeof fresh!=='boolean'||mesh.morphTexture)
    throw TypeError('Expected rigid instances with no morph targets');
  if(!mesh.count)return false;
  if(!fresh||!mesh.boundingSphere)mesh.computeBoundingSphere();
  mesh.computeBoundingBox();
  const candidate=mesh.boundingBox.getBoundingSphere(new Sphere());
  candidate.radius*=1.000001;
  if(!(candidate.radius>=0&&Number.isFinite(candidate.radius)))
    throw RangeError('Expected finite static bounds');
  if(candidate.radius>=mesh.boundingSphere.radius)return false;
  mesh.boundingSphere.copy(candidate);return true
}

// One static batch per independently culled district. Side faces take
// the supplied mask and caps use the base mask. Posts are open at the foot.
export function facadeBatch(atlas,{flatTile=null}={}){
  const packed=new PackedFaces('',{uv:1,uv16:true});
  if(!atlas?.crop)throw TypeError('Expected a facade atlas');
  let flat;
  if(flatTile!==null){
    const [u,v]=atlas.crop(flatTile);
    flat=[u,v,u,v]
  }
  function face(a,b,c,d,color,tile=0,flip=false){
    packed.face(color,a,b,c,d,tile===flatTile?flat:atlas.crop(tile),flip)
  }
  function panel(x,y,z,w,h,color,tile=0,axis=0){
    const dx=w*.5*cos(axis),dz=w*.5*sin(axis);
    face([x+dx,y,z+dz],[x-dx,y,z-dz],[x-dx,y+h,z-dz],[x+dx,y+h,z+dz],color,tile)
  }
  function box(x,y,z,w,h,d,color,tile=0){
    const a=x-w/2,b=x+w/2,l=z-d/2,r=z+d/2,u=y+h/2,v=y-h/2;
    const A=[a,v,l],B=[b,v,l],C=[b,v,r],D=[a,v,r],E=[a,u,l],F=[b,u,l],G=[b,u,r],H=[a,u,r];
    face(B,A,E,F,color,tile);face(A,D,H,E,color,tile);face(C,B,F,G,color,tile);
    face(D,C,G,H,color,tile);face(F,E,H,G,color);face(A,B,C,D,color)
  }
  function round(x,y,z,r,h,top,color,steps=12,cap=true,tile=0){
    if(!Number.isInteger(steps)||steps<3||steps>4096)throw RangeError('Expected 3..4096 sides');
    const mid=[x,y+h,z];
    for(let i=0;i<steps;i++){
      const a=i/steps*TAU,b=(i+1)/steps*TAU;
      const A=[x+r*cos(a),y,z+r*sin(a)],B=[x+r*cos(b),y,z+r*sin(b)];
      const C=[x+top*cos(b),y+h,z+top*sin(b)],D=[x+top*cos(a),y+h,z+top*sin(a)];
      face(A,B,C,top?D:null,color,tile,true);
      if(cap&&top)face(D,C,mid,null,color,0,true)
    }
  }
  const along=new Vector3(),v=new Vector3(),w=new Vector3();
  function bar(a,b,width,color,depth=width){
    along.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]).normalize();
    if(abs(along.z)<.94)v.set(along.y,-along.x,0);
    else v.set(0,along.z,-along.y);
    v.normalize();w.crossVectors(along,v).multiplyScalar(depth*.5);v.multiplyScalar(width*.5);
    function corner(q,u,s){return [q[0]+u*v.x+s*w.x,q[1]+u*v.y+s*w.y,q[2]+u*v.z+s*w.z]}
    const A=corner(a,1,1),B=corner(a,1,-1),C=corner(a,-1,-1),D=corner(a,-1,1);
    const E=corner(b,1,1),F=corner(b,1,-1),G=corner(b,-1,-1),H=corner(b,-1,1);
    face(A,B,F,E,color,0,true);face(B,C,G,F,color,0,true);
    face(C,D,H,G,color,0,true);face(D,A,E,H,color,0,true)
  }
  function finish(root,material,name=material.name){
    const mesh=packed.build(material);
    mesh.name=name;mesh.geometry.computeBoundingBox();
    root.add(mesh);packed.clear();return mesh
  }
  return {face,panel,box,round,bar,finish}
}

// RGB modulates pigment, stone and sky. The fourth channel is emitted
// light, deliberately independent of the opacity used by the depth pass.
export function facadeFinish(options={}, {atlas,dusk=0,edit=''}={}){
  const light=slot(dusk);
  if(!atlas?.texture?.isTexture||!Number.isFinite(light?.value)||typeof edit!=='string')
    throw TypeError('Expected a facade atlas, finite dusk and optional mask edit');
  return {vertexColors:true,side:DoubleSide,soft:false,shadow:false,reflection:.19,environment:false,
    wet:false,filter:false,lamp:false,...options,
    uniforms:{...options.uniforms,saltFacade:{value:atlas.texture},saltFacadeDusk:light},
    fragmentHeader:'uniform sampler2D saltFacade;\nuniform float saltFacadeDusk;\n'+(options.fragmentHeader||''),
    paint:`
      vec4 facadeMask=texture2D(saltFacade,vUV);
      `+edit+`
      base=base*(facadeMask.r*1.342)+facadeMask.g*vec3(.76,.625,.43);
      base+=facadeMask.b*vec3(.09,.185,.23);
      float facadeLights=smoothstep(.03,.94,saltFacadeDusk);
      float facadeWarm=facadeMask.a*(.012+2.42*facadeLights+.092*saltRain);
      emit+=facadeWarm*vec3(1.,.51,.185)*mix(vec3(1.),vTint,step(.91,facadeMask.a));
      rough=mix(.72,.31,facadeMask.b);
    `+(options.paint||''),
    shade:'color+=facadeMask.b*(saltHorizon*vec3(.13,.21,.29)+saltZenith*.065);\n'+(options.shade||'')}
}

// Fade the far skyline into the same sky used by Lighting. Preserve the
// unmodified range if a local shader scales atmospheric distance.
export function skyFade(options={},near=195,far=261){
  if(!(Number.isFinite(near)&&near>=0&&Number.isFinite(far)&&far>near))
    throw RangeError('Expected an increasing sky fade range');
  return {...options,uniforms:{...options.uniforms,saltSkyRange:{value:new Vector2(near,far)}},
    fragmentHeader:'uniform vec2 saltSkyRange;\n'+(options.fragmentHeader||''),
    shade:'float skyEdge=smoothstep(saltSkyRange.x,saltSkyRange.y,dist);\n'+(options.shade||'')+
      '\ndist*=1.-skyEdge; color=mix(color,skyColor(-V),skyEdge);\n'}
}

// Widths are half widths, in the same units as d or the repeated cell.
export const coverageGLSL=`
  float saltStripe(float d,float halfWidth){
    float px=max(.001, .56*fwidth(d));
    return 1.-smoothstep(halfWidth-px,halfWidth+px,abs(d));
  }
  float saltSeam(vec2 c,float width){
    vec2 gap=abs(fract(c+.5)-.5);
    vec2 aa=max(vec2(.001),fwidth(c)*.56);
    vec2 pen=(1.-smoothstep(vec2(width)-aa,vec2(width)+aa,gap))*min(vec2(1.),vec2(width*2.)/aa);
    return max(pen.x,pen.y);
  }
`;

// A running brick bond uses separate head and bed joint widths. Integrate
// each over the footprint before blending rough clay and mortar.
const masonry=`
  uniform vec4 saltBrick;
  float saltMortarBand(float x,float w,float m){
    vec2 a=x+vec2(-.5,.5)*w;
    vec2 s=floor(a)*m+min(fract(a),m);
    return clamp((s.y-s.x)/max(.0001,w),0.,1.);
  }
`;
const bond=`
  vec2 ddX=max(fwidth(vec2(P.x,P.y)*saltBrick.xy),.0001);
  vec2 ddZ=max(fwidth(vec2(P.z,P.y)*saltBrick.xy),.0001);
  bool zFace=abs(N.z)>.55;
  vec2 faceUV=vec2(zFace?P.x:P.z,P.y);
  vec2 tile=faceUV*saltBrick.xy;
  vec2 dd=zFace?ddX:ddZ;
  tile.x+=.5*mod(floor(tile.y),2.);
  float joint=max(saltMortarBand(tile.x,dd.x,saltBrick.z),saltMortarBand(tile.y,dd.y,saltBrick.w));
  float close=1.-smoothstep(.42,1.3,dd.y);
  float q=noiseAt((floor(tile)+.5)/128.)-.5;
  vec2 bevel=fract(tile-saltBrick.zw*.5)-.5;
  bevel*=smoothstep(vec2(.37,.26),vec2(.5,.5),abs(bevel));
  N=normalize(N+vec3(N.z*bevel.x,bevel.y,-N.x*bevel.x)*close*.39);
  base*=.98+.54*q*close+.112*(noiseAt(faceUV*.71)-.5);
  base=mix(base,vec3(.385,.31,.25),joint*.69);
  ao*=.97-.31*joint;
`;

function pitch(p){
  if(p?.length!==2||!Number.isFinite(p[0])||!Number.isFinite(p[1])||
    !Number.isFinite(1/p[0]+1/p[1])||p[0]<=0||p[1]<=0)throw RangeError('Bad wall pitch')
}
export function brickFinish(options={}, {size=[1/3.88,.08],joint=[.046,.125]}={}){
  pitch(size);
  if(joint?.length!==2||!Array.from(joint).every(n=>Number.isFinite(n)&&n>=0&&n<1))
    throw RangeError('Expected horizontal and vertical joint fractions');
  return {roughness:.754,...options,fragmentHeader:masonry+(options.fragmentHeader||''),
    uniforms:{...options.uniforms,saltBrick:{value:new Vector4(1/size[0],1/size[1],joint[0],joint[1])}},
    coat:bond+(options.coat||'')}
}

// A single world-projected grid supplies inexpensive windows on distant
// buildings that have no atlas or individual opening geometry.
export function windowRows(options={}, {size=[1/.287,1/.302],dusk=0}={}){
  pitch(size);
  const light=slot(dusk);
  if(!Number.isFinite(light?.value))throw RangeError('Expected finite dusk');
  return {...options,uniforms:{...options.uniforms,saltRows:{value:new Vector2(1/size[0],1/size[1])},saltRowDusk:light},
    fragmentHeader:'uniform vec2 saltRows;\nuniform float saltRowDusk;\n'+(options.fragmentHeader||''),
    shade:`
    {
      vec2 uv=vec2(abs(N.z)>.5?P.x:P.z,P.y)*saltRows;
      vec2 f=abs(fract(uv)-.5);
      float lit=smoothstep(.76,.94,noiseAt((floor(uv)+.5)/128.));
      float windows=(1.-smoothstep(.195,.31,max(f.x,f.y)))*step(.5,abs(N.z)+abs(N.x));
      float deck=smoothstep(.87,.981,abs(fract(P.y*saltRows.y)-.5)*2.);
      color*=1.-.49*windows-.156*deck;
      color*=.538+.462*smoothstep(-1.5,3.43,P.y);
      color+=windows*vec3(.41,.226,.103)*lit*saltRowDusk;
    }
    `+(options.shade||'')}
}

// Both representations take fractional civil hours. A distant dial only
// needs two 2D endpoints and a close dial needs two instance transforms.
export function dialHands(hour,out=new Vector4(),short=.215,long=.315){
  if(!Number.isFinite(hour+short+long)||short<0||long<0)throw RangeError('Expected finite hours and hand lengths');
  const h=TAU*hour/12,m=TAU*hour;
  return out.set(short*sin(h),short*cos(h),long*sin(m),long*cos(m))
}
export function dialInstances(mesh,{hour=[.103,.968,.298],minute=[.064,1.341,.463],depth=.064,gap=.076}={}){
  if(!mesh?.isInstancedMesh||mesh.count!==2)throw TypeError('Expected a two-instance unit box mesh');
  if(![hour,minute].every(a=>a?.length===3&&a[0]>0&&a[1]>0&&Number.isFinite(a[0]+a[1]+a[2]))||
    !Number.isFinite(depth)||depth<=0||!Number.isFinite(gap))throw RangeError('Bad clock hand dimensions');
  const hands=[hour.slice(),minute.slice()],m=new Matrix4(),scale=new Vector3();
  // One fixed bound contains every angle. A sphere derived from one time
  // would otherwise clip the tips near the edge of the view.
  mesh.boundingSphere=new Sphere(new Vector3(),1.000001*Math.max(...hands.map(([w,h,r],i)=>
    Math.hypot(w*.5,h*.5+abs(r),depth*.5+i*abs(gap)))));
  let previous;
  return time=>{
    if(!Number.isFinite(time))throw RangeError('Expected finite hours');
    if(time===previous)return false;
    for(let k=0;k<2;k++){
      const angle=TAU*time/(k?1:12),[w,h,r]=hands[k];
      m.makeRotationZ(-angle).scale(scale.set(w,h,depth));
      m.setPosition(sin(angle)*r,cos(angle)*r,k*gap);
      mesh.setMatrixAt(k,m)
    }
    mesh.instanceMatrix.needsUpdate=true;
    previous=time;return true
  }
}
