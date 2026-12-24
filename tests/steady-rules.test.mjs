// What engine/steady-marks.js promises, each promise over a table of cases. The shaders run as the material holds them.
// 1. The light stays: a point gives the pixels the light its material draws, wherever it lies between them and at any size, and no visible piece of a line is missing.
// 2. Nothing outside its own material changes: no other material, no other view, no callback of the application.
// 3. A picture at rest is the one without this module, from the width on that its frames can sample.
// 4. It holds at any precision of the material, any size of the picture and any distance of the ends of a line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {AdditiveBlending,BufferAttribute,BufferGeometry,GLSL3,InterleavedBuffer,InterleavedBufferAttribute,Line,LineLoop,LineSegments,Matrix4,NormalBlending,OrthographicCamera,PerspectiveCamera,ShaderMaterial} from 'three';
import {stillPattern} from '../engine/still-image.js';
import {evenPoints,settling,steadyLine,steadyPoints} from '../engine/steady-marks.js';
import {shader,uniforms} from './glsl.mjs';

// Runs every case and names all that fail, so that one does not hide the next. The name of a case comes first in it.
const table=(cases,run)=>{const wrong=[];for(const one of cases)try{run(...one)}catch(error){wrong.push(`${one[0]}: ${error.message.split('\n')[0]}`)}assert.equal(wrong.length,0,wrong.join(' | '))};
const spots=(options={})=>new ShaderMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending,uniforms:{wide:{value:.25},tint:{value:1}},
  vertexShader:'attribute vec4 place;attribute float size;attribute float kind;varying vec3 vLight;varying float vKind;void main(){vKind=kind;vLight=vec3(1.);gl_Position=place;gl_PointSize=size;}',
  fragmentShader:'uniform float wide,tint;varying vec3 vLight;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(vLight*tint*exp(-r/(2.*wide*wide)),1.);}',...options});
const strokes=(options={})=>new ShaderMaterial({transparent:true,uniforms:{tint:{value:1}},vertexShader:'varying float v;void main(){v=1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform float tint;varying float v;void main(){gl_FragColor=vec4(vec3(tint),v);}',...options});
// The pixels of one sprite: x, y in pixels of the picture, from its corner.
const painter=(material,view=[64,48])=>{
  const vertex=shader(material.vertexShader),fragment=shader(material.fragmentShader);
  return (x,y,size,{kind=0,rest=false}={})=>{
    const all={...uniforms(material),saltSettling:Number(rest),saltPointView:view},v=vertex({...all,size,kind,place:[2*x/view[0]-1,2*y/view[1]-1,0,1]}),light=new Map();
    const [cx,cy]=[0,1].map(k=>(v.gl_Position[k]/v.gl_Position[3]*.5+.5)*view[k]),half=.5*v.gl_PointSize;
    for(let j=Math.max(0,Math.ceil(cy-half-.5));j<view[1]&&j+.5<cy+half;j++)for(let i=Math.max(0,Math.ceil(cx-half-.5));i<view[0]&&i+.5<cx+half;i++){
      const out=fragment({...all,...v,gl_PointCoord:[(i+.5-cx+half)/(2*half),(j+.5-cy+half)/(2*half)]})?.gl_FragColor;if(out&&out[0]*out[3]>0)light.set(`${i},${j}`,out[0]*out[3])
    }
    return light
  }
};
const total=light=>[...light.values()].reduce((a,b)=>a+b,0),steps=[.06,.31,.56,.81];
// The light of the profile alone, as a mean over all places.
const whole=(size,wide)=>{let sum=0;for(let r=.0005;r<1;r+=.001)sum+=Math.exp(-r*r/(2*wide*wide))*r*.001;return 2*Math.PI*sum*size*size/4};

const kinds={
  'four readings':(m,wide)=>steadyPoints(m,{core:wide}),
  'four readings, core by point':(m,wide)=>steadyPoints(m,{core:`vKind>.5?1.:${wide}`}),
  'even':(m,wide)=>evenPoints(m,{light:'vLight',core:wide}),
  'even, two parts':(m,wide)=>evenPoints(m,{light:'vLight',core:[[.5,wide],[.5,wide+.001]]}),
  'even, core by point':(m,wide)=>evenPoints(m,{light:'vLight',core:`vec4(1.,${wide},0.,1.)`}),
  // A part without a share has no say, whatever stands there.
  'even, second part empty':(m,wide)=>evenPoints(m,{light:'vLight',core:`vec4(1.,${wide},0.,0.)`}),
  'even, second part empty and narrow':(m,wide)=>evenPoints(m,{light:'vLight',core:`vec4(1.,${wide},0.,.05)`}),
  'even, first part empty':(m,wide)=>evenPoints(m,{light:'vLight',core:`vec4(0.,0.,1.,${wide})`}),
  'even, drawn at 5 pixels':(m,wide)=>evenPoints(m,{light:'vLight',core:wide,least:5})
};

test('1. a point keeps its light, wherever it lies between the pixels and at any size',()=>{
  table(Object.entries(kinds).flatMap(([name,make])=>[.171,.25].map(wide=>[`${name}, ${wide} wide`,make,wide])),(name,make,wide)=>{
    const m=spots();m.uniforms.wide.value=wide;const draw=painter(make(m,wide)),plain=painter(Object.assign(spots(),{uniforms:{...spots().uniforms,wide:{value:wide}}}));
    for(const size of [.8,1.6,2.6,3.6,5,7,9]){
      const right=whole(size,wide),of=`${size} pixels`;let flicker=0;
      for(const y of steps)for(const x of steps){
        const light=draw(30+x,20+y,size),sum=total(light);assert(Math.abs(sum/right-1)<.02,`${of}: ${sum/right} of the light`);
        assert(Math.max(...light.values())<=1.8,`${of}: a pixel of ${Math.max(...light.values())}`);
        // As sharp as the narrowest thing that can be sampled. An empty part of the shape must not blur it.
        if(size>=5)assert(light.size<=(size+2)**2,`${of}: ${light.size} pixels`);
        flicker=Math.max(flicker,Math.abs(total(plain(30+x,20+y,size))/right-1))
      }
      if(size<2)assert(flicker>.3,`${of}: the plain one flickers`)
    }
  })
});

test('1. a wide sprite that hangs over the edge of the picture keeps the pixels it had inside',()=>{
  table([['drawn as it is',0,3],['drawn at 40 pixels',40,3],['drawn at 64 pixels',64,1.5]].flatMap(one=>[[64,48],[361,203]].map(view=>[...one,view])),(name,least,size,view)=>{
    const m=evenPoints(spots(),{light:'vLight',core:.25,least}),draw=painter(m,view),large=painter(m,[view[0]+200,view[1]]);
    // The same place in a picture with 200 more columns on the right, up to where no pixel is reached.
    for(let out=-6;out<34;out+=1.7){
      const cut=draw(view[0]+out,20.3,size),right=new Map([...large(view[0]+out,20.3,size)].filter(([at])=>Number(at.split(',')[0])<view[0]));
      assert.equal(cut.size,right.size,`${name}, ${view}, ${out} pixels outside: ${cut.size} of ${right.size} pixels`);
      for(const [at,light] of right)assert(Math.abs(cut.get(at)-light)<1e-9)
    }
  })
});

// Draws the one piece of a band as the card does: its vertex shader in single precision, both triangles cut and filled before the division
// by w, and its fragment shader. The result is the light that reaches x, y in pixels, and the value of `along` there.
const solve=(three,x,y)=>{
  const [a,b,c]=three.map(p=>{const s=Math.max(Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[3]));return [p[0]/s,p[1]/s,p[3]/s,s]}),part=(p,q)=>x*(p[1]*q[2]-p[2]*q[1])+y*(p[2]*q[0]-p[0]*q[2])+p[0]*q[1]-p[1]*q[0];
  const all=a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]);return [part(b,c)/a[3],part(c,a)/b[3],part(a,b)/c[3]].map(v=>v/all)
};
const brush=(mesh,camera,view)=>{
  const card={card:true},vertex=shader(mesh.material.vertexShader,{},card),fragment=shader(mesh.material.fragmentShader,{},card),{attributes:g}=mesh.geometry,all={...uniforms(mesh.material),saltLineView:view,projectionMatrix:camera.projectionMatrix,modelViewMatrix:new Matrix4()};
  const at=(a,i)=>Array.from({length:a.itemSize},(_,k)=>a.getComponent(i,k)),order=[...mesh.geometry.index.array],corners=[0,1,2,3].map(i=>vertex({...all,position:at(g.position,i),along:g.along.getX(i),saltLineEnd:at(g.saltLineEnd,i),saltLineSide:at(g.saltLineSide,i)}));
  return (x,y)=>{let light=0,tone=0;for(const three of [order.slice(0,3),order.slice(3)]){
    const c=three.map(i=>corners[i]),part=solve(c.map(p=>p.gl_Position),2*x/view[0]-1,2*y/view[1]-1);if(!part.every(v=>v>=0))continue;
    const sum=part[0]+part[1]+part[2],mean=of=>c.reduce((total,p,i)=>total+of(p)*part[i],0)/sum,out=fragment({...all,v:mean(p=>p.v),vSaltLine:[mean(p=>p.vSaltLine[0]),mean(p=>p.vSaltLine[1])]})?.gl_FragColor;
    if(out){light+=out[3];tone+=out[0]*out[3]}
  }return [light,tone]}
};
// The true line in the picture, in double precision: a function from 0 to 1 along what is visible, or null.
const visible=(camera,from,to,view)=>{
  const e=camera.projectionMatrix.elements.map(Math.fround),[a,b]=[from,to].map(v=>[0,1,2,3].map(r=>[...v.map(Math.fround),1].reduce((sum,x,k)=>sum+e[4*k+r]*x,0)));let first=0,last=1;
  for(let k=0;k<3;k++)for(const g of [-1,1]){const p=a[3]+g*a[k],q=b[3]+g*b[k];if(p<0&&q<0)return null;if(p<0)first=Math.max(first,p/(p-q));else if(q<0)last=Math.min(last,p/(p-q))}
  const at=t=>a.map((v,k)=>v*(1-t)+b[k]*t),px=p=>[0,1].map(k=>(p[k]/p[3]*.5+.5)*view[k]),[p,q]=[at(first),at(last)];if(!(last>first))return null;const [P,Q]=[px(p),px(q)],long=Math.hypot(Q[0]-P[0],Q[1]-P[1]);
  // What single precision leaves open of the place itself, in pixels.
  const open=2**-23*Math.max(...a.map(Math.abs),...b.map(Math.abs))/Math.min(p[3],q[3])*view[0]/2;
  return {long,open,side:[-(Q[1]-P[1])/long,(Q[0]-P[0])/long],at:s=>({x:P[0]+(Q[0]-P[0])*s,y:P[1]+(Q[1]-P[1])*s,along:first+(last-first)*s*p[3]/(s*p[3]+(1-s)*q[3])})}
};
const near=(at,far)=>{const c=new PerspectiveCamera(60,16/9,at,far);c.updateMatrixWorld();return c},flat=(at=.1,far=100)=>{const c=new OrthographicCamera(-8,8,4.5,-4.5,at,far);c.updateMatrixWorld();return c};
const piece=(...ends)=>{const g=new BufferGeometry();g.setAttribute('position',new BufferAttribute(new Float32Array(ends.flat()),3));g.setAttribute('along',new BufferAttribute(new Float32Array(ends.map((_,i)=>i)),1));return g};
const graded=()=>strokes({vertexShader:'attribute float along;varying float v;void main(){v=along;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying float v;void main(){gl_FragColor=vec4(v,0.,0.,1.);}'});
// Everywhere along the visible part: the light across the line is its width, its middle lies on the line, and a gradient along the line stays where it is.
const drawn=(camera,from,to,view,width,places=[.02,.37,.81,.98])=>{
  const line=visible(camera,from,to,view);assert(line,'nothing is in the picture');const light=brush(steadyLine(new Line(piece(from,to),graded()),{width}),camera,view),open=Math.min(1,line.open),reach=width/2+1.5+open,step=2*reach/48;
  for(const s of places){const {x,y,along}=line.at(s);let sum=0,off=0,tone=0;
    for(let o=-reach+step/2;o<reach;o+=step){const [l,t]=light(x+line.side[0]*o,y+line.side[1]*o);sum+=l*step;off+=o*l*step;tone+=t*step}
    assert(Math.abs(sum/width-1)<.05,`${(sum/width).toFixed(3)} of the light at ${s}`);assert(Math.abs(off/sum)<.1+2*open,`${(off/sum).toFixed(2)} pixels beside the line at ${s}`);assert(Math.abs(tone/sum-along)<.005,`the gradient is ${(tone/sum).toFixed(3)} for ${along.toFixed(3)} at ${s}`)
  }
};

test('1. and 4. a line keeps its light and what runs along it, wherever its ends lie',()=>{
  const eye=near(.01,1e4),even=flat(),lines=[
    ['from right before the eye far out',eye,[.01,.005,-.05],[300,40,-1000]],['a long way',near(.01,1e7),[.01,.005,-.05],[3e5,4e4,-1e6]],['from behind the eye',eye,[-3,.5,4],[300,40,-1000]],['close beside the eye',eye,[-.02,.001,2],[.05,.01,-900]],
    ['from between the eye and the near plane',near(1,1e4),[.1,.02,-.4],[30,4,-100]],['near ends',eye,[-.02,.01,-.04],[.02,-.01,-.06]],['from the plane of the eye',eye,[-3,1,0],[2,-1,-9]],['a gradient across the picture',eye,[-50,1,-5],[50,-1,-5]],
    ['from far aside to the middle',eye,[-5e4,0,-.02],[0,0,-.04]],['from behind and far aside',eye,[-2e6,0,.5],[0,0,-.05]],['across, level',eye,[-5e4,0,-.02],[5e4,0,-.02]],['across, upright',eye,[0,-5e4,-.02],[0,5e4,-.02]],
    ['across, sloping',eye,[-5e3,-3e3,-1],[5e3,3.0005e3,-1]],['across, steep and very long',near(.01,1e6),[-3e4,-5e4,-2],[3e4,5.00005e4,-2]],['across, one end much farther',near(.01,1e6),[-400,-300,-1],[4e5,3.001e5,-20]],['across, with one end behind',near(.01,1e6),[-4e3,-3e3,8],[4e3,3.001e3,-10]],
    ['even view, from far aside',even,[-1e7,0,-1],[0,0,-1]],['even view, across',even,[-3e5,-2e5,-2],[3e5,2.00001e5,-90]],['even view, through the near plane',even,[-3,1,2],[5,-2,-30]],['even view, through both planes',even,[-6,-3,90],[7,4,-400]]
  ];
  table(lines.flatMap(([name,camera,from,to])=>[[name,camera,from,to],[`${name}, turned round`,camera,to,from]]),(name,camera,from,to)=>{for(const width of [1,3])drawn(camera,from,to,[1920,1080],width)});
  // Lines at any scale through any place of any picture. The numbers are the same in each run.
  let seed=7,count=0;const next=()=>(seed=seed*48271%2147483647)/2147483647,ten=(a,b)=>10**(a+(b-a)*next()),side=()=>next()<.5?-1:1,random=[];
  while(count<60){
    const parallel=next()<.2,front=ten(-3,0),back=front*ten(3,7),camera=parallel?flat(front,back):near(front,back),view=[[1920,1080],[360,640],[3840,2160]][Math.floor(3*next())],deep=front*(parallel?ten(.1,3):ten(.05,4)),e=camera.projectionMatrix.elements;
    const middle=[0,5].map(k=>(1.6*next()-.8)*(parallel?1:deep)/e[k]).concat(-deep),way=[side()*next(),side()*next(),side()*ten(-4,0)],long=Math.hypot(...way),size=parallel?8:deep,[from,to]=[-size*ten(-1,6),size*ten(-1,6)].map(l=>middle.map((m,k)=>m+way[k]/long*l)),line=visible(camera,from,to,view);
    if(line?.long>4&&line.open<1){count++;random.push([`${parallel?'even':'eye'}, ${[...from,...to].map(v=>v.toPrecision(4))}, near ${front.toPrecision(3)}, ${view}`,camera,from,to,view,next()<.5?1:3])}
  }
  table(random,(name,camera,from,to,view,width)=>drawn(camera,from,to,view,width,[.05,.6,.97]));
  // Behind the eye there is nothing to draw, and a shader may leave the depth out.
  const behind=brush(steadyLine(new Line(piece([-1,0,3],[1,0,8]),graded())),near(.01,100),[64,48]);for(let y=.5;y<48;y++)for(let x=.5;x<64;x++)assert.equal(behind(x,y)[0],0);
  const level=graded();level.vertexShader=level.vertexShader.replace(/\}$/,'gl_Position.z=0.;}');const light=brush(steadyLine(new Line(piece([-1,.2,3],[1,.1,-8]),level)),near(.01,100),[640,360]),{at,side:n}=visible(near(.01,100),[-1,.2,3],[1,.1,-8],[640,360]),{x,y}=at(.5);assert(Math.abs(light(x+.2*n[0],y+.2*n[1])[0]-.8)<.02)
});

test('1. a line of any width gives each column of whole pixels the same light, wherever it lies between them',()=>{
  const view=[64,36],camera=flat(),px=16/view[0];
  table([.07,.2,.5,.8,1,1.5].flatMap(width=>[0,4,20,45].map(slope=>[`${width} wide at ${slope} degrees`,width,slope*Math.PI/180])),(name,width,slope)=>{
    // Moved by an eighth of a pixel each time. The light in a column is the length of the line in it times the width.
    const light=[];for(let shift=0;shift<1;shift+=.125){
      const from=[-9,-9*Math.tan(slope)+shift*px,-1],to=[9,9*Math.tan(slope)+shift*px,-1],at=brush(steadyLine(new Line(piece(from,to),graded()),{width}),camera,view);
      let sum=0;for(let y=.5;y<view[1];y++)sum+=at(32.5,y)[0];light.push(sum*Math.cos(slope)/width)
    }
    assert(light.every(v=>Math.abs(v-1)<.13),`from ${Math.min(...light).toFixed(2)} to ${Math.max(...light).toFixed(2)} of the light`)
  })
});

test('1. a band has the pieces of its line, however the places are stored',()=>{
  const places=[[0,0],[4,1],[8,-1],[12,0]],pairs=mesh=>{const g=mesh.geometry.attributes,all=[];
    for(let i=0;i<g.position.count;i+=4)all.push([g.position,g.saltLineEnd].flatMap(a=>[a.getX(i),a.getY(i),a.itemSize>2?a.getZ(i):0]).map(v=>Math.round(v*10)/10));return all};
  const right=(...of)=>of.map(([a,b])=>[...places[a],0,...places[b],0]),geometry=attribute=>{const g=new BufferGeometry();g.setAttribute('position',attribute);return g};
  const three=()=>geometry(new BufferAttribute(new Float32Array(places.flatMap(([x,y])=>[x,y,0])),3)),strip=right([0,1],[1,2],[2,3]);
  const some=three();some.setDrawRange(1,2);const listed=three();listed.setIndex([3,1,0]);const part=three();part.setIndex([3,1,0,2]);part.setDrawRange(0,3);
  table([
    ['three numbers',Line,three(),strip],['two numbers',Line,geometry(new BufferAttribute(new Float32Array(places.flat()),2)),strip],
    ['two numbers in a loop',LineLoop,geometry(new BufferAttribute(new Float32Array(places.flat()),2)),[...strip,...right([3,0])]],
    ['interleaved',Line,geometry(new InterleavedBufferAttribute(new InterleavedBuffer(new Float32Array(places.flatMap(([x,y])=>[7,x,y,0,9])),5),3,1)),strip],
    ['with an index',Line,listed,right([3,1],[1,0])],['pairs',LineSegments,three(),right([0,1],[2,3])],
    ['a part of it',Line,some,right([1,2])],['a part of an index',Line,part,right([3,1],[1,0])],['a part as a loop',LineLoop,part,right([3,1],[1,0],[0,3])]
  ],(name,Kind,g,wanted)=>assert.deepEqual(pairs(steadyLine(new Kind(g,strokes()))),wanted,'other pieces'))
});

const ways={'four readings':m=>steadyPoints(m),even:m=>evenPoints(m,{light:'vLight'}),line:(m,width=1)=>steadyLine(new Line(piece([0,0,-1],[1,0,-2]),m),{width}).material};
const screen=(width,height)=>({getCurrentViewport:v=>v.set(0,0,width,height)}),draws=(material,width,height)=>material.onBeforeRender(screen(width,height),null,null,null,null,null);

test('2. materials that share their uniforms keep what this module adds to each',()=>{
  table(Object.entries(ways),(name,make)=>{
    const shared={tint:{value:1},wide:{value:.25}},own=()=>{const m=name==='line'?strokes():spots();m.uniforms=shared;return m},[a,b,plain]=[own(),own(),own()];
    make(a);make(b,4);
    assert.equal(plain.uniforms,shared);assert.deepEqual(Object.keys(shared),['tint','wide'],`${name}: the shared map is as it was`);
    draws(a,800,600);draws(b,320,200);
    const size=m=>(m.uniforms.saltPointView??m.uniforms.saltLineView)?.value.toArray();
    if(name!=='four readings'){assert.deepEqual(size(a),[800,600],name);assert.deepEqual(size(b),[320,200],name)}
    if(name==='line'){assert.equal(a.uniforms.saltLineWidth.value,1);assert.equal(b.uniforms.saltLineWidth.value,4);assert.doesNotThrow(()=>steadyLine(new Line(piece([0,0,0],[1,0,0]),a),{width:1}))}
    // What was shared stays shared, and there is one switch for all.
    shared.tint.value=.5;assert.equal(a.uniforms.tint.value,.5);assert.equal(b.uniforms.tint,shared.tint);for(const m of [a,b])assert.equal(m.uniforms.saltSettling,settling)
  })
});

test('2. the callbacks of the application run, and a copy of a band knows its picture',()=>{
  for(const [name,make] of Object.entries(ways)){
    const m=name==='line'?strokes():spots(),seen=[];m.onBeforeRender=function(...all){seen.push([this===m,all.length])};
    make(m);draws(m,640,360);assert.deepEqual(seen,[[true,6]],name)
  }
  const line=new Line(piece([0,0,-1],[1,0,-2]),strokes()),seen=[];line.onBeforeRender=()=>seen.push('before');line.onAfterRender=()=>seen.push('after');line.userData={orbit:3};
  const places=[...line.geometry.attributes.position.array],mesh=steadyLine(line);
  // As three draws it: first the object, then its material.
  const shows=object=>{object.onBeforeRender(screen(640,360));draws(object.material,640,360);object.onAfterRender()};
  shows(mesh);assert.deepEqual(seen,['before','after']);assert.deepEqual(mesh.material.uniforms.saltLineView.value.toArray(),[640,360]);
  mesh.material.uniforms.saltLineView.value.set(1,1);shows(mesh.clone());assert.deepEqual(mesh.material.uniforms.saltLineView.value.toArray(),[640,360]);
  mesh.material.uniforms.saltLineView.value.set(1,1);mesh.onBeforeRender=()=>{};shows(mesh);assert.deepEqual(mesh.material.uniforms.saltLineView.value.toArray(),[640,360]);
  assert.deepEqual([...line.geometry.attributes.position.array],places);assert.deepEqual(Object.keys(line.geometry.attributes),['position','along'])
});

test('3. a picture at rest is the one of the plain points, from the width on that its frames can sample',()=>{
  const at=stillPattern(),wide=.2,mean=(draw,size,options)=>{const light=new Map();for(let k=0;k<at.length;k+=2)for(const [i,v] of draw(30.31+at[k],20.77+at[k+1],size,options))light.set(i,(light.get(i)??0)+v/13);return light};
  const cases=[['four readings',m=>steadyPoints(m,{core:wide}),.3],['even',m=>evenPoints(m,{light:'vLight',core:wide}),.3],['even by point',m=>evenPoints(m,{light:'vLight',core:`vec4(1.,${wide},0.,0.)`}),.3],
    // A larger smallest size holds at rest too, a little narrower because the mean adds the width of a pixel.
    ['even at 5 pixels',m=>evenPoints(m,{light:'vLight',core:wide,least:5}),Math.sqrt(.25-.05)],
    // Points that count as wide are left alone from 1.3 pixels on.
    ['counted as wide',m=>evenPoints(m,{light:'vLight',core:'vec4(1.,1.,0.,1.)'}),.13],['counted as wide, four readings',m=>steadyPoints(m,{core:'1.'}),.12]];
  table(cases,(name,make,from)=>{
    const m=spots(),n=spots();m.uniforms.wide.value=n.uniforms.wide.value=wide;const draw=painter(make(m)),plain=painter(n);
    for(const size of [1.31,2,2.9,3.1,4,4.4,4.6,5.5,8])if(size*wide/2>=from){
      const a=mean(draw,size,{rest:true}),b=mean(plain,size);assert.equal(a.size,b.size,`${name}, ${size} pixels`);
      for(const [i,v] of b)assert(Math.abs(a.get(i)-v)<1e-9,`${size} pixels, ${i}: ${a.get(i)} for ${v}`)
    }
  })
});

// What each function adds to a material, without the lines of the material itself.
const point=options=>spots({precision:'mediump',...options}),stroke=()=>strokes({precision:'mediump'}),two='vec4(1.,.2,0.,1.)';
const makes=[['four readings',spots(),()=>steadyPoints(point())],['four readings by point',spots(),()=>steadyPoints(point(),{core:'.2'})],['covering',spots(),()=>steadyPoints(point({blending:NormalBlending}))],
  ['premultiplied',spots(),()=>steadyPoints(point({premultipliedAlpha:true}))],['even',spots(),()=>evenPoints(point(),{light:'vLight'})],['even, two parts',spots(),()=>evenPoints(point(),{light:'vLight',core:[[.5,.2],[.5,.3]]})],
  ['even by point',spots(),()=>evenPoints(point(),{light:'vLight',core:two,least:3})],['line',strokes(),()=>steadyLine(new Line(piece([0,0,0],[1,0,0]),stroke())).material]];
const added=(own,made,part)=>{
  let text=made[part].replaceAll('saltPointAt*2.-1.','gl_PointCoord*2.-1.').replaceAll('{gl_FragColor=vec4(0.);return;}','discard;').replace(/\/\/[^\n]*/g,' ');
  for(const word of own[part].split(/(?<=[;{}])/))if(word.trim())text=text.replace(word.replace('void main()','void saltPointMain()'),' ').replace(word.replace('void main()','void saltLineMain()').replace('position','saltLineAt'),' ');
  return text
};

test('4. the added code names the highest precision, so a material of a lower one draws the same',()=>{
  table(makes,(name,own,make)=>{
    const made=make();for(const part of ['vertexShader','fragmentShader']){
      // Every value and every parameter, also one that the last word before it does not name.
      const bare=[...added(own,made,part).matchAll(/(\w+\s+)?\b(?:float|vec[234])\s+(?=\w+\s*[=;,()])/g)].filter(([,before])=>!/^highp\s/.test(before??'')).map(([found],i)=>`${found} (${i})`);
      assert.equal(bare.join(', '),'',part)
    }
  })
});

test('2. nothing that is added can be taken for a name of the material',()=>{
  // Words of the language, and those with which this module reaches the material.
  const known=new Set('flat varying uniform attribute highp float int vec2 vec3 vec4 void main return if else for continue discard max min sqrt clamp mix abs exp log cos sign fract length step any all equal greaterThan rgb a x y z w xy gl_PointSize gl_PointCoord gl_Position gl_FragColor position vLight'.split(' '));
  table(makes,(name,own,make)=>{const made=make();for(const part of ['vertexShader','fragmentShader'])assert.equal([...new Set(added(own,made,part).match(/(?<![\w.])[A-Za-z_]\w*/g))].filter(word=>!known.has(word)&&!/^v?salt[A-Z]/i.test(word)).join(', '),'',part)});
  // So a material may use every plain word itself, for its light and for its output.
  const draw=(m,name,rest)=>{const all={...uniforms(m),size:2.3,kind:0,place:[.013,.021,0,1],saltPointView:[64,48],saltSettling:0},v=shader(m.vertexShader)(all);return rest?shader(m.fragmentShader)({...all,...v,gl_PointCoord:[.45,.6]})?.[name]:v[name]};
  const renamed=(from,to,options)=>{const m=spots(options);for(const part of ['vertexShader','fragmentShader'])m[part]=m[part].replace(new RegExp(`\\b${from}\\b`,'g'),to);return m};
  table(['at','sum','near','to','back','sigma','whole','thin','apart','cover','away','most','way','f','v','p'].map(word=>[word]),word=>{
    const modern=name=>{const m=renamed('gl_FragColor',name,{glslVersion:GLSL3});m.fragmentShader=`out highp vec4 ${name};${m.fragmentShader}`.replace(/varying/g,'in');m.vertexShader=m.vertexShader.replace(/attribute/g,'in').replace(/varying/g,'out');return m};
    for(const core of [.3,two])assert.deepEqual(draw(evenPoints(renamed('vLight',word),{light:word,core}),word),draw(evenPoints(spots(),{light:'vLight',core}),'vLight'),'another light');
    assert.deepEqual(draw(steadyPoints(modern(word)),word,true),draw(steadyPoints(modern('light')),'light',true),'another output')
  })
});

test('2. a material that cannot be served is refused as it was',()=>{
  const shape=text=>strokes({vertexShader:text}),refused=(m,make)=>{const before=[m.uniforms,m.vertexShader,m.fragmentShader,m.side,Object.keys(m.uniforms).join()];assert.throws(make,TypeError);assert.deepEqual([m.uniforms,m.vertexShader,m.fragmentShader,m.side,Object.keys(m.uniforms).join()],before)};
  // three fills in an include later, so this module cannot move the place in it.
  table([['an include',shape('void main(){\n#include <begin_vertex>\ngl_Position=projectionMatrix*modelViewMatrix*vec4(transformed,1.);}')],['an attribute of its own',shape('attribute vec3 place;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(place,1.);}')],
    ['a field with this name',shape('struct Lamp{vec3 position;};uniform Lamp lamp;void main(){gl_Position=projectionMatrix*vec4(lamp.position,1.);}')],['only a comment',shape('void main(){gl_Position=vec4(0.);/* position */}')]],(name,m)=>refused(m,()=>steadyLine(new Line(piece([0,0,0],[1,0,0]),m))));
  const tint=spots({glslVersion:GLSL3,vertexShader:'in vec4 place;void tint(out vec3 vLight){vLight=vec3(1.);}void main(){vec3 c;tint(c);gl_Position=place;gl_PointSize=2.;}'});refused(tint,()=>evenPoints(tint,{light:'vLight'}))
});

test('2. a point that is not drawn costs nothing and stays as it is',()=>{
  // Its own values may not be set, so nothing may be calculated from them.
  const never=()=>{throw Error('calculated')},more={sqrt:never,max:never,exp:never,clamp:never};
  table([['four readings',m=>steadyPoints(m,{core:'vKind'})],['even',m=>evenPoints(m,{light:'vLight'})],['even by point',m=>evenPoints(m,{light:'vLight',core:'vec4(vKind,.2,-1.,.3)'})]],(name,make)=>{
    const m=make(spots()),out=shader(m.vertexShader,more)({...uniforms(m),size:0,kind:NaN,place:[2,2,2,1],saltPointView:[64,48],saltSettling:0});
    assert.equal(out.gl_PointSize,0);assert.deepEqual(out.gl_Position,[2,2,2,1]);assert.deepEqual(out.vLight,[1,1,1])
  });
  const m=evenPoints(spots(),{light:'vLight',core:two});assert.equal(shader(m.vertexShader,more)({...uniforms(m),size:3,kind:0,place:[0,0,0,-1],saltPointView:[64,48],saltSettling:0}).gl_PointSize,3)
});

test('4. the light does not depend on the size of the picture',()=>{
  for(const view of [[17,11],[360,640],[2049,1081],[7680,4320]]){const draw=painter(evenPoints(spots(),{light:'vLight',core:.25}),view);
    for(const x of steps)assert(Math.abs(total(draw(8+x,5.4,2.4))/whole(2.4,.25)-1)<.02,`${view}`)}
});
