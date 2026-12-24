import test from 'node:test';
import assert from 'node:assert/strict';
import {AdditiveBlending,BufferAttribute,BufferGeometry,CustomBlending,GLSL3,InstancedBufferAttribute,InstancedBufferGeometry,Line,LineLoop,LineSegments,MultiplyBlending,NoBlending,NormalBlending,Points,RawShaderMaterial,ShaderMaterial,SubtractiveBlending} from 'three';
import {stillPattern} from '../engine/still-image.js';
import {evenPoints,settling,steadyLine,steadyPoints,steadyCore} from '../engine/steady-marks.js';
import {shader,uniforms} from './glsl.mjs';

const point=(options={})=>new ShaderMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending,
  vertexShader:'varying float v;void main(){v=1.;gl_Position=vec4(position,1.);gl_PointSize=2.;}',
  fragmentShader:'varying float v;void main(){vec2 q=gl_PointCoord*2.-1.;float r=dot(q,q);if(r>1.)discard;gl_FragColor=vec4(vec3(exp2(-11.*r)),1.);}',...options});

// The light of one sprite over all places between the pixels: the arithmetic of the shaders, on the processor.
const swing=(size,profile,core)=>{
  const sigma=.5*core*size,apart=core?.25*Math.min(1,Math.max(0,(.6-sigma)*10)):0;
  const wide=apart?2/core*Math.max(.3,Math.sqrt(Math.max(0,sigma*sigma-apart*apart))):size,span=wide+2*apart,gain=(size/wide)**2,sums=[],peaks=[];
  const places=apart?[-apart,apart]:[0];
  for(let v=0;v<16;v++)for(let u=0;u<16;u++){
    let sum=0,peak=0;
    for(let j=-9;j<=9;j++)for(let i=-9;i<=9;i++){
      const x=i+.5-(u+.5)/16,y=j+.5-(v+.5)/16;let light=0;
      if(Math.max(Math.abs(x),Math.abs(y))>.5*span)continue;
      for(const a of places)for(const b of places){
        const r=4*((x+a)**2+(y+b)**2)/wide**2;if(r<=1)light+=profile(r)*gain/places.length**2
      }
      sum+=light;peak=Math.max(peak,light)
    }
    sums.push(sum);peaks.push(peak)
  }
  const mean=a=>a.reduce((x,y)=>x+y)/a.length;
  return {mean:mean(sums),peak:mean(peaks),swing:(Math.max(...sums)-Math.min(...sums))/2/mean(sums)}
};

test('small sprites keep their light within two per cent between the pixels',()=>{
  // size, power of exp2(-k * r * r), least mean peak as a part of the peak before
  for(const [size,k,least] of [[2.58,11,.8],[2.6,7.9,.9],[1,7.2,.6],[1.3,13,.6],[4.92,24.7,.95],[3.5,32,.65]]){
    const profile=r=>2**(-k*r),before=swing(size,profile),after=swing(size,profile,.849/Math.sqrt(k));
    assert(before.swing>.08,`${size}: ${before.swing}`);assert(after.swing<.02,`${size}: ${after.swing}`);
    assert(Math.abs(after.mean/before.mean-1)<.01,`${size}: the light changed by ${after.mean/before.mean}`);
    assert(after.peak/before.peak>least,`${size}: the peak fell to ${after.peak/before.peak}`)
  }
  // A sprite that is wide enough is not touched.
  assert.deepEqual(swing(8,r=>2**(-11*r),.256),swing(8,r=>2**(-11*r)))
});

// What the last line of the shader writes for a grey sum, blended over a grey picture as three does it. bytes: a target of 0 to 1.
const blended=(material,rgb,a,under,bytes)=>{
  const text=/saltSum\*=\.25\*vSaltPoint\.y;[\s\S]*gl_FragColor=(.*);\s*\}$/.exec(material.fragmentShader)[1].replaceAll('saltSum','sum');
  const code=text.replace(/^sum\/(.*)$/,'vec4(sum.rgb/$1,sum.a/$1)').replace(/^sum$/,'vec4(sum.rgb,sum.a)').replaceAll('sum.rgb','rgb').replaceAll('sum.a','a');
  const out=Function('rgb','a',`const {min,max}=Math,vec4=(c,o=c)=>[c,o];return ${code}`)(rgb,a).map(v=>bytes?Math.min(1,Math.max(0,v)):v);
  return out[0]*(material.premultipliedAlpha?1:out[1])+under*(material.blending===AdditiveBlending?1:1-out[1])
};

test('four readings keep the light of a sprite where the target holds no alpha above one',()=>{
  let most=0;
  for(const blending of [AdditiveBlending,NormalBlending])for(const premultipliedAlpha of [false,true]){
    const m=steadyPoints(point({blending,premultipliedAlpha}));
    for(let sigma=.3;sigma<.6;sigma+=.01){
      // The middle of a sprite that writes alpha 1: the four readings add up to the brightness that the narrower sprite was given.
      const apart=.25*Math.min(1,(.6-sigma)*10),gain=sigma*sigma/Math.max(.09,sigma*sigma-apart*apart),light=.3,under=.2;most=Math.max(most,gain);
      const cover=Math.min(1,gain),right=blending===AdditiveBlending?under+light*gain:light*cover+under*(1-cover);
      for(const bytes of [true,false])assert(Math.abs(blended(m,light*gain,gain,under,bytes)-right)<1e-9,
        `${blending===AdditiveBlending?'adds':'covers'}, premultiplied ${premultipliedAlpha}, ${bytes?'bytes':'floats'}, ${sigma.toFixed(2)} pixels: ${blended(m,light*gain,gain,under,bytes)} for ${right}`)
    }
    // The edge of a sprite, with little light, is written as it was.
    assert(Math.abs(blended(m,.012,.04,.2,true)-(blending===AdditiveBlending?.212:.012+.2*.96))<1e-9);assert.equal(blended(m,0,0,.2,true),.2)
  }
  assert(most>1.6)
});

test('the shaders of a point material are wrapped once and keep the rest',()=>{
  const m=point();
  assert.equal(steadyPoints(m),m);
  assert.equal(steadyCore(m),.3);assert.equal(steadyCore(point()),null);
  assert.equal(m.fragmentShader.match(/\bvoid main\b/g).length,1);
  // The material threw empty places away. The four readings do the same at their end, once none of them has light.
  assert(!/\bdiscard\b/.test(m.fragmentShader.split(/void main\(\)/)[0]));assert.match(m.fragmentShader,/if\(saltSum\.a<=0\.\)discard;/);
  assert.equal(m.fragmentShader.match(/gl_PointCoord/g).length,2);
  const text=m.fragmentShader;assert.equal(steadyPoints(m).fragmentShader,text);
  // Wide sprites run main() once.
  assert.match(text,/if\(saltApart<=0\.\)\{saltPointAt=gl_PointCoord;saltPointMain\(\);gl_FragColor\.a\*=vSaltPoint\.y;if\(gl_FragColor\.a<=0\.\)discard;return;\}/);
  // Premultiplied light may have no alpha and still be light.
  assert.match(steadyPoints(point({premultipliedAlpha:true})).fragmentShader,/if\(all\(equal\(saltSum,vec4\(0\.\)\)\)\)discard;/);
  const modern=steadyPoints(point({glslVersion:GLSL3,vertexShader:'void main(){gl_Position=vec4(0.);gl_PointSize=1.;}',fragmentShader:'out vec4 light;void main(){light=vec4(gl_PointCoord,0.,1.);}'}));
  assert.match(modern.vertexShader,/^flat out highp vec3/);assert.match(modern.fragmentShader,/light=saltSum\.a>0\./)
});

test('shifted frames of a still image read points once and lines with a hard edge',()=>{
  const m=steadyPoints(point()),line=steadyLine(new LineLoop(path(5),strokes())).material;
  assert.equal(settling.value,0);assert.equal(m.uniforms.saltSettling,settling);assert.equal(line.uniforms.saltSettling,settling);
  // The width of a sprite that is too small for one reading stays, and so does its light.
  assert.match(m.vertexShader,/if\(saltSettling>\.5\)saltApart=0\.;\s+highp float saltWide=/);assert.match(m.fragmentShader,/saltPointMain\(\);gl_FragColor\.a\*=vSaltPoint\.y;if/);
  assert.match(line.fragmentShader,/saltSettling>\.5\?.*step\(0\.,/)
});

test('materials that steady points cannot serve are refused',()=>{
  assert.throws(()=>steadyPoints(new Points()),TypeError);
  assert.throws(()=>steadyPoints(point({blending:CustomBlending})),TypeError);
  assert.throws(()=>steadyPoints(point({fragmentShader:'void main(){gl_FragColor=vec4(1.);}'})),TypeError);
  assert.throws(()=>steadyPoints(point({fragmentShader:'void cut(){if(gl_PointCoord.x>.5)discard;}void main(){cut();gl_FragColor=vec4(1.);}'})),TypeError);
  // three does not blend a covering material that is not transparent, so its alpha would do nothing. Added light it does blend.
  assert.throws(()=>steadyPoints(point({blending:NormalBlending,transparent:false})),TypeError);assert(steadyPoints(point({transparent:false})));
  // Only main() may throw a place away: a helper after it cannot either. A comment about it is no reason to refuse.
  assert.throws(()=>steadyPoints(point({fragmentShader:'void cut();void main(){cut();gl_FragColor=vec4(gl_PointCoord,0.,1.);}void cut(){if(gl_PointCoord.x>.5)discard;}'})),TypeError);
  assert.match(steadyPoints(point({fragmentShader:'// discard is not used, void main() is\n/* discard */void main(){if(gl_PointCoord.x>.5){gl_FragColor=vec4(0.);}else{gl_FragColor=vec4(1.);}}float after(){return 1.;}'})).fragmentShader,/saltPointMain\(\)\{/);
  assert.throws(()=>steadyPoints(point(),{core:0}),RangeError);assert.throws(()=>steadyPoints(point(),{core:NaN}),RangeError)
});

const modern=fragmentShader=>point({glslVersion:GLSL3,vertexShader:'void main(){gl_Position=vec4(0.);gl_PointSize=1.;}',fragmentShader});
test('the one colour output is found in the code, and a shader with several is refused',()=>{
  // The name in a comment is none, whatever stands before the real one.
  for(const text of ['// out vec4 debug;\nout vec4 light;','/* out vec4 debug; */layout(location=0) out highp vec4 light;','out vec4 light;// out vec4 debug;\nvoid shade(out vec4 c){c=vec4(1.);}'])
    assert.match(steadyPoints(modern(text+'void main(){light=vec4(gl_PointCoord,0.,1.);}')).fragmentShader,/light=vec4\(0\.\);saltPointMain\(\);[\s\S]*light=saltSum\.a>0\./);
  const line=strokes();line.glslVersion=GLSL3;line.fragmentShader='uniform float tint;in float v;// out vec4 debug;\nout vec4 light;void main(){light=vec4(vec3(tint),v);}';
  assert.match(steadyLine(new Line(path(2),line)).material.fragmentShader,/light\.a\*=saltCover;/);
  // A second output would get the light of the last reading only.
  for(const text of ['layout(location=0) out vec4 light;layout(location=1) out vec4 extra;','out vec4 light;out float depth;','out vec4 light,extra;','out vec4 light[2];','out vec3 light;',''])
    assert.throws(()=>steadyPoints(modern(text+'void main(){light=vec4(gl_PointCoord,0.,1.);}')),TypeError,text)
});

test('the added code names its precision, so a raw material without a default one compiles',()=>{
  const raw=new RawShaderMaterial({glslVersion:GLSL3,transparent:true,blending:AdditiveBlending,vertexShader:'in vec3 position;void main(){gl_Position=vec4(position,1.);gl_PointSize=2.;}',fragmentShader:'out highp vec4 light;void main(){light=vec4(gl_PointCoord,0.,1.);}'});
  // Integers have a default in a fragment shader, floats have none.
  const bare=steadyPoints(raw).fragmentShader.match(/(?:\w+\s+)?\b(?:float|vec[234])\s+\w+\s*[=;]/g).filter(text=>!/^(?:highp|mediump|lowp)\s/.test(text));
  assert.deepEqual(bare,[])
});

const small=(options={})=>point({vertexShader:'varying vec3 vLight;void main(){vLight=vec3(1.);gl_Position=vec4(position,1.);gl_PointSize=2.;}',
  fragmentShader:'varying vec3 vLight;void main(){vec2 q=gl_PointCoord*2.-1.;gl_FragColor=vec4(vLight*exp2(-11.*dot(q,q)),1.);}',...options});
// Runs the vertex shader itself for one point: place from the middle of its pixel, size, light.
const vertex=material=>{
  const run=shader(`attribute float size;${material.vertexShader.replace('gl_PointSize=2.','gl_PointSize=size').replace('vTone=1.','vTone=tone')}attribute float tone;`),view=[64,64];
  return (fx,fy,size,settled=false,tone=1)=>{
    const position=[2*(32.5+fx)/64-1,2*(32.5+fy)/64-1,0],v=run({...uniforms(material),position,size,tone,saltPointView:view,saltSettling:Number(settled)});
    return [fx+32*(v.gl_Position[0]-position[0]),fy+32*(v.gl_Position[1]-position[1]),v.gl_PointSize,v.vLight[0]]
  }
};
const field=(size,profile,move)=>{
  const sums=[],peaks=[];let off=0;
  for(let v=0;v<16;v++)for(let u=0;u<16;u++){
    const fx=(u+.5)/16-.5,fy=(v+.5)/16-.5,[x,y,s,gain]=move?move(fx,fy,size):[fx,fy,size,1];let sum=0,peak=0,cx=0,cy=0;
    for(let j=-6;j<=6;j++)for(let i=-6;i<=6;i++){
      if(Math.max(Math.abs(i-x),Math.abs(j-y))>.5*s)continue;
      const light=gain*profile(4*((i-x)**2+(j-y)**2)/s**2);sum+=light;peak=Math.max(peak,light);cx+=i*light;cy+=j*light
    }
    sums.push(sum);peaks.push(peak);off+=Math.hypot(cx/sum-fx,cy/sum-fy)/256
  }
  const mean=a=>a.reduce((x,y)=>x+y)/a.length;
  return {mean:mean(sums),peak:mean(peaks),off,swing:(Math.max(...sums)-Math.min(...sums))/2/mean(sums)}
};

test('the vertex shader alone keeps the light of small sprites and their place',()=>{
  // size, power of exp2(-k * r * r), least mean peak as a part of the peak before
  for(const [size,k,least] of [[2.15,11,.7],[2.58,11,.8],[3,11,.85],[3.5,11,.92],[4.4,11,.99],[2.6,7.9,.85],[1.5,11,.6],[3.5,32,.65]]){
    const profile=r=>r<1?2**(-k*r):0,core=.849/Math.sqrt(k),before=field(size,profile),after=field(size,profile,vertex(evenPoints(small(),{light:'vLight',core})));
    assert(after.swing<.02&&after.swing<=before.swing,`${size}: ${before.swing} to ${after.swing}`);
    assert(Math.abs(after.mean/before.mean-1)<.01,`${size}: the light changed by ${after.mean/before.mean}`);
    assert(after.peak/before.peak>least,`${size}: the peak fell to ${after.peak/before.peak}`);
    // The middle of the light on the pixels is nearer to the place of the point than before.
    assert(after.off<before.off+.01&&after.off<.12,`${size}: ${before.off} to ${after.off}`)
  }
  // Two Gaussians, described by their shares.
  const both=r=>r<1?2**(-24*r)+.25*2**(-8*r):0,wide=1/8*.25/(1/24+.25/8),core=[[1-wide,.849/Math.sqrt(24)],[wide,.849/Math.sqrt(8)]];
  const before=field(3,both),after=field(3,both,vertex(evenPoints(small(),{light:'vLight',core})));
  assert(before.swing>.3&&after.swing<.02,`${before.swing} to ${after.swing}`);assert(Math.abs(after.mean/before.mean-1)<.01)
});

test('a narrow part of the light in a wide one stays even too',()=>{
  // The narrowest part decides how small a point may be drawn and from which width on one reading is exact.
  for(const core of [[[.6,.15],[.4,.3]],[[.7,.1],[.3,.35]],[[.5,.06],[.5,.35]]]){
    const profile=r=>r<1?core.reduce((sum,[share,c])=>sum+share/c**2*Math.exp(-r/(2*c*c)),0):0,move=vertex(evenPoints(small(),{light:'vLight',core}));
    for(let size=1;size<12;size+=.5){
      const after=field(size,profile,move);
      assert(after.swing<.02&&after.swing>=0,`${core}, ${size} pixels: ${after.swing}`);
      const before=field(size,profile);
      // A plain sprite below a pixel misses every pixel in some places, and then has no place of its own.
      assert(after.off<(before.off>.15?before.off+.01:.16),`${core}, ${size} pixels: the light lies ${after.off} pixels off its place, ${before.off} before`)
    }
  }
  // Parts of nearly the same width, as in the survey galaxies, keep the smallest width of one Gaussian.
  const near=evenPoints(small(),{light:'vLight',core:[[.57,.252],[.43,.31]]}).vertexShader,one=evenPoints(small(),{light:'vLight',core:.3}).vertexShader;
  for(const text of [near,one]){assert.match(text,/saltWide=max\(0\.3,/);assert.match(text,/saltSigma>=0\.65\|\|/)}
});

test('a layer chooses the size below which even points are drawn wider',()=>{
  const core=.2,profile=r=>r<1?Math.exp(-r/(2*core**2)):0,make=options=>vertex(evenPoints(small(),{light:'vLight',core,...options})),usual=make(),wide=make({least:4.4});
  assert.deepEqual(make({least:0})(.3,.2,1.5),usual(.3,.2,1.5));
  for(const size of [1,1.5,2.2,3]){
    const before=field(size,profile,usual),after=field(size,profile,wide),plain=field(size,profile);
    assert(Math.abs(after.mean/before.mean-1)<.01&&after.swing<.01,`${size}: ${after.mean/before.mean}, ${after.swing}`);
    // Drawn at 4.4 pixels, with a peak between that and the one of the smallest width.
    assert(Math.abs(wide(.5,.5,size)[2]-4.4)<1e-9);assert(after.peak<.85*before.peak&&after.peak>.5*before.peak,`${size}: ${after.peak/before.peak}`);
    // At rest a little narrower, as the mean covers the pixel.
    const [x,y,s]=wide(.3,.2,size,true);assert.deepEqual([x,y],[.3,.2]);assert(s>3.4&&s<4.4,`${s}`)
  }
  // Larger sprites keep their size and pass without a step.
  assert.deepEqual(wide(.3,.2,5.5),usual(.3,.2,5.5));assert.deepEqual(wide(.3,.2,7),[.3,.2,7,1]);
  const large=make({least:9});assert(Math.abs(large(.3,.2,8.999)[2]-9)<1e-9);assert(Math.abs(large(.3,.2,8.999)[3]-1)<.01);assert.deepEqual(large(.3,.2,9.01),[.3,.2,9.01,1]);
  for(const least of [-1,NaN,Infinity,'4'])assert.throws(()=>evenPoints(small(),{light:'vLight',least}),RangeError)
});

test('the shape of the light may differ from point to point',()=>{
  const shapes=[[[.88,.172],[.12,.272]],[[.64,.192],[.36,.242]],[[.5,.06],[.5,.35]]],text=([[a,b],[c,d]])=>`vec4(${a},${b},${c},${d})`;
  const vertexShader='varying vec3 vLight;varying float vTone;void main(){vTone=1.;vLight=vec3(1.);gl_Position=vec4(position,1.);gl_PointSize=2.;}';
  const m=evenPoints(small({vertexShader}),{light:'vLight',least:4.2,core:`vTone<.5?${text(shapes[0])}:vTone<1.5?${text(shapes[1])}:${text(shapes[2])}`}),chosen=vertex(m);
  // Each point is drawn as in a layer of its own shape.
  shapes.forEach((core,tone)=>{const alone=vertex(evenPoints(small(),{light:'vLight',least:4.2,core}));
    for(let size=.75;size<14;size+=.5)for(const settled of [false,true])chosen(.31,-.17,size,settled,tone).forEach((v,i)=>assert(Math.abs(v-alone(.31,-.17,size,settled)[i])<1e-6,`${core}, ${size} pixels, ${settled}`))});
  assert.equal(steadyCore(m),0);assert.equal(evenPoints(m,{light:'vLight'}),m);
  // Without a line break or a second statement in it, the text is one value.
  for(const core of ['',' ','vec4(1.);x=vec4(1.)','vec4(1.)}void f(){'])assert.throws(()=>evenPoints(small(),{light:'vLight',core}),TypeError,core)
});

test('a still image keeps the light of an even point below the size of a pixel',()=>{
  // Its 13 frames read a pixel at 13 places. They miss a point that is narrower than their distance.
  const at=stillPattern(),profile=r=>r<1?Math.exp(-r/(2*.18**2)):0,move=vertex(evenPoints(small(),{light:'vLight',core:.18}));
  const mean=(size,look)=>{const sums=[];
    for(let v=0;v<12;v++)for(let u=0;u<12;u++){let sum=0;const [,,s,gain]=look(0,0,size,true);
      for(let k=0;k<at.length;k+=2)for(let j=-4;j<=4;j++)for(let i=-4;i<=4;i++){const x=i-(u+.5)/12-at[k],y=j-(v+.5)/12-at[k+1];if(Math.max(Math.abs(x),Math.abs(y))<.5*s)sum+=gain*profile(4*(x*x+y*y)/s**2)/13}
      sums.push(sum)}
    const m=sums.reduce((a,b)=>a+b)/sums.length;return {m,wrong:Math.max(...sums.map(s=>Math.abs(s/m-1)))}};
  for(const size of [1,1.4,2,2.8,4]){
    const plain=mean(size,()=>[0,0,size,1]),even=mean(size,move);if(size===1)assert(plain.wrong>.3);
    assert(even.wrong<.02,`${size} pixels: the light of a star is wrong by ${even.wrong}`);assert(Math.abs(even.m/plain.m-1)<.01)
  }
  // From the smallest width on nothing is changed there, or the picture would be smoothed twice.
  assert.deepEqual(move(.1,.2,3.6,true).slice(0,3),[.1,.2,3.6]);assert(Math.abs(move(.1,.2,3.6,true)[3]-1)<1e-12)
});

test('even points move by a tenth of a pixel at most and never backwards',()=>{
  // A point that a sharp part makes wide stays where it is. The way back to its place has no answer for that width, and grew beyond a pixel.
  for(const core of [.295,.12,.6,[[.57,.252],[.43,.31]],[[.6,.15],[.4,.3]],[[.5,.06],[.5,.35]],[[.5,.05],[.5,1]]]){
    const move=vertex(evenPoints(small(),{light:'vLight',core}));
    for(let size=.5;size<12;size+=.25){
      let last=null;
      for(let i=0;i<=200;i++){
        const f=(i/100-1)*.4999,[x]=move(f,0,size);
        assert(Math.abs(x-f)<.105,`${core}, ${size} pixels: moved by ${x-f} pixels at ${f}`);
        assert(last===null||x>=last,`${core}, ${size} pixels: goes back at ${f}`);last=x
      }
      // The next pixel goes on where this one ends.
      assert(Math.abs(move(.4999,0,size)[0]-1-move(-.4999,0,size)[0])<.01,`${core}, ${size} pixels: jumps at the edge of a pixel`)
    }
  }
});

test('even points change the vertex shader once and hand on no new value',()=>{
  const m=small(),{fragmentShader}=m,values=m.vertexShader.match(/varying/g).length;let seen=0;m.onBeforeRender=()=>seen++;
  assert.equal(evenPoints(m,{light:'vLight',core:.256}),m);assert.equal(m.fragmentShader,fragmentShader);assert.equal(m.vertexShader.match(/varying/g).length,values);
  assert(Math.abs(steadyCore(m)-.256)<1e-12);assert.equal(m.vertexShader.match(/\bvoid main\b/g).length,1);
  const text=m.vertexShader;assert.equal(evenPoints(m,{light:'vLight'}).vertexShader,text);assert.equal(steadyPoints(m).vertexShader,text);
  // A shifted frame of a still image keeps the point in its place and only sees to its smallest width.
  assert.equal(m.uniforms.saltSettling,settling);assert.match(text,/if\(saltSettling>\.5\)\{[^}]*return;\}\s*highp float saltNear=/);
  // The size of the picture is sent when it changes, and the callback of the material still runs.
  let width=800;const renderer={getCurrentViewport:v=>v.set(0,0,width,600)};m.uniformsNeedUpdate=false;
  m.onBeforeRender(renderer);assert.deepEqual(m.uniforms.saltPointView.value.toArray(),[800,600]);assert.equal(m.uniformsNeedUpdate,true);
  m.uniformsNeedUpdate=false;m.onBeforeRender(renderer);assert.equal(m.uniformsNeedUpdate,false);
  width=400;m.onBeforeRender(renderer);assert.equal(m.uniforms.saltPointView.value.x,400);assert.equal(seen,3)
});

test('materials that even points cannot serve are refused',()=>{
  const light='vLight';
  assert.throws(()=>evenPoints(new Points(),{light}),TypeError);
  assert.throws(()=>evenPoints(small()),TypeError);assert.throws(()=>evenPoints(small(),{light:'vOther'}),TypeError);assert.throws(()=>evenPoints(small(),{light:'v.x'}),TypeError);
  // A name inside a function is no varying, also after a parameter that is handed out.
  assert.throws(()=>evenPoints(small({glslVersion:GLSL3,vertexShader:'void tint(out vec3 c){vec3 vLight=vec3(1.);c=vLight;}void main(){vec3 c;tint(c);gl_Position=vec4(c,1.);gl_PointSize=2.;}'}),{light}),TypeError);
  assert(evenPoints(small({glslVersion:GLSL3,vertexShader:'out highp vec3 vOther,vLight;void main(){vLight=vOther=vec3(1.);gl_Position=vec4(1.);gl_PointSize=2.;}'}),{light}));
  // Light that covers what is behind it lies in the alpha, which this does not touch.
  assert.throws(()=>evenPoints(small({blending:NormalBlending}),{light}),TypeError);
  assert.throws(()=>evenPoints(small(),{light,core:0}),RangeError);assert.throws(()=>evenPoints(small(),{light,core:[]}),RangeError);
  assert.throws(()=>evenPoints(small(),{light,core:[[.5,.2],[.4,.3]]}),RangeError);assert.throws(()=>evenPoints(small(),{light,core:[[1.5,.2],[-.5,.3]]}),RangeError)
});

const strokes=()=>new ShaderMaterial({name:'Orbits',transparent:true,uniforms:{tint:{value:1}},
  vertexShader:'attribute float tone;varying float v;void main(){v=tone;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform float tint;varying float v;void main(){gl_FragColor=vec4(vec3(tint),v);}'});
const path=(n,Type=BufferGeometry)=>{const g=new Type();
  g.setAttribute('position',new BufferAttribute(Float32Array.from({length:3*n},(_,i)=>i),3));g.setAttribute('tone',new BufferAttribute(Float32Array.from({length:n},(_,i)=>i/n),1));return g};

test('a loop becomes one closed band of quads with the attributes of its own ends',()=>{
  const line=new LineLoop(path(5),strokes());line.name='Moon orbits';line.renderOrder=-2;line.position.set(1,2,3);
  const mesh=steadyLine(line,{width:1.5}),g=mesh.geometry;
  assert(mesh.isMesh);assert.equal(mesh.name,'Moon orbits');assert.equal(mesh.renderOrder,-2);assert.deepEqual(mesh.position.toArray(),[1,2,3]);
  assert.equal(g.attributes.position.count,20);assert.equal(g.index.count,30);
  const last=[...Array(4)].map((_,i)=>g.attributes.position.getX(16+i)/3);assert.deepEqual(last,[4,4,0,0]);
  assert.deepEqual([...Array(4)].map((_,i)=>g.attributes.saltLineEnd.getX(16+i)/3),[0,0,4,4]);
  assert.equal(g.attributes.tone.getX(4),line.geometry.attributes.tone.getX(1));
  assert.equal(mesh.material.uniforms.saltLineWidth.value,1.5);assert.equal(mesh.material.uniforms.tint.value,1);
  assert(!/\bposition\b/.test(mesh.material.vertexShader.replace(/saltLineAt=position;/,'')))
});

// The part of its light that a line of the given width writes at a distance from its middle, by the shader itself.
const across=(material,distance,settled)=>shader(material.fragmentShader)({...uniforms(material),v:1,vSaltLine:[distance,1],saltSettling:Number(settled)})?.gl_FragColor[3]??null;

test('a thin line keeps its light in a still image, and a pixel beside the band is not drawn',()=>{
  for(const width of [.07,.18,.25,1,1.5,3]){
    const m=steadyLine(new Line(path(2),strokes()),{width}).material;
    for(const samples of [5,13])for(let shift=0;shift<1;shift+=.05){
      let light=0;for(let k=0;k<samples;k++)for(let row=-3;row<=3;row++)light+=(across(m,row+shift+(k+.5)/samples,true)??0)/samples;
      // The mean of the shifted frames counts whole rows, so it is right to one of them.
      assert(Math.abs(light-width)<=Math.min(1,width)/samples+1e-9,`${width} pixels wide, ${samples} samples: ${light}`)
    }
    for(const settled of [true,false]){assert.equal(across(m,2.1,settled),null);assert(Math.abs(across(m,0,settled)-Math.min(1,width))<1e-9)}
  }
});

test('lines share one material, which is changed once',()=>{
  const material=strokes(),first=steadyLine(new Line(path(3),material)),text=material.vertexShader,second=steadyLine(new LineLoop(path(5),material));
  assert.equal(second.material,material);assert.equal(material.vertexShader,text);assert.equal(text.match(/\bvoid main\b/g).length,1);assert.notEqual(first.geometry,second.geometry);
  const renderer={getCurrentViewport:v=>v.set(0,0,640,360)};material.onBeforeRender(renderer);assert.deepEqual(material.uniforms.saltLineView.value.toArray(),[640,360]);
  // The width belongs to the material.
  assert.throws(()=>steadyLine(new Line(path(3),material),{width:2}),RangeError);assert.equal(material.uniforms.saltLineWidth.value,1);
  assert.throws(()=>steadyLine(new Line(path(3),steadyPoints(point()))),TypeError);assert.throws(()=>steadyLine(new Line(path(3),evenPoints(small(),{light:'vLight'}))),TypeError)
});

test('only the attribute position is moved, not a member of that name',()=>{
  const m=strokes();m.vertexShader='struct Lamp{vec3 position;};uniform Lamp lamp;varying float v;void main(){v=distance(lamp.position,position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
  const text=steadyLine(new Line(path(2),m)).material.vertexShader;
  assert.match(text,/struct Lamp\{vec3 position;\}/);assert.match(text,/distance\(lamp\.position,saltLineAt\)/);assert.match(text,/vec4\(saltLineAt,1\.\)/)
});

test('open lines, pairs, indices and instances give the right number of pieces',()=>{
  assert.equal(steadyLine(new Line(path(4),strokes())).geometry.index.count,18);
  assert.equal(steadyLine(new LineSegments(path(4),strokes())).geometry.index.count,12);
  const indexed=path(4);indexed.setIndex([0,2,2,3]);assert.equal(steadyLine(new LineSegments(indexed,strokes())).geometry.attributes.position.getX(2),6);
  const many=path(3,InstancedBufferGeometry);many.setAttribute('ring',new InstancedBufferAttribute(new Float32Array(7),1));many.instanceCount=7;
  const g=steadyLine(new LineLoop(many,strokes())).geometry;
  assert.equal(g.instanceCount,7);assert.equal(g.attributes.ring,many.attributes.ring)
});

test('the size of the picture reaches the band only when it changes',()=>{
  const mesh=steadyLine(new Line(path(2),strokes())),m=mesh.material;let width=800;
  const renderer={getCurrentViewport:v=>v.set(0,0,width,600)};
  m.onBeforeRender(renderer);assert.deepEqual(m.uniforms.saltLineView.value.toArray(),[800,600]);assert.equal(m.uniformsNeedUpdate,true);
  m.uniformsNeedUpdate=false;m.onBeforeRender(renderer);assert.equal(m.uniformsNeedUpdate,false);
  width=400;m.onBeforeRender(renderer);assert.equal(m.uniforms.saltLineView.value.x,400);
  // A window that is folded away has no pixels. The shader divides by the size, so it keeps the last one.
  m.uniformsNeedUpdate=false;for(const none of [[0,0],[0,600],[400,0]]){m.onBeforeRender({getCurrentViewport:v=>v.set(0,0,...none)});assert.deepEqual(m.uniforms.saltLineView.value.toArray(),[400,600]);assert.equal(m.uniformsNeedUpdate,false)}
});

test('lines that cannot become a band are refused',()=>{
  assert.throws(()=>steadyLine(new Points(path(3),strokes())),TypeError);
  const solid=strokes();solid.transparent=false;assert.throws(()=>steadyLine(new Line(path(3),solid)),TypeError);
  // The part of a pixel that the band covers goes into the alpha. Other ways to blend do not multiply the light by it.
  for(const blending of [NoBlending,SubtractiveBlending,MultiplyBlending,CustomBlending]){const m=strokes();m.blending=blending;assert.throws(()=>steadyLine(new Line(path(3),m)),TypeError,`blending ${blending}`)}
  const added=strokes();added.blending=AdditiveBlending;assert(steadyLine(new Line(path(3),added)).isMesh);
  // A raw material declares its own attributes, among them `position`.
  const raw=new RawShaderMaterial({transparent:true,glslVersion:GLSL3,vertexShader:'in vec3 position;void main(){gl_Position=vec4(position,1.);}',fragmentShader:'precision highp float;out vec4 light;void main(){light=vec4(1.);}'});
  assert.throws(()=>steadyLine(new Line(path(3),raw)),TypeError);
  assert.throws(()=>steadyLine(new Line(path(1),strokes())),RangeError);assert.throws(()=>steadyLine(new Line(path(3),strokes()),{width:0}),RangeError)
});
