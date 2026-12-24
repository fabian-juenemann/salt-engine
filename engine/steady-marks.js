// Points and thin lines that keep their light while they move by parts of a pixel. Salt's own code.
//
// A small sprite is a narrow light profile that is read once per pixel, at its centre. With a width of a third
// of a pixel the sum over the pixels then depends on where between them the star lies: a pan makes it flicker,
// although its light is constant. The remedy is the integral over each pixel. Two changes to the shader do it:
//
// 1. Four places are read in each pixel, half a pixel apart, so the first harmonic of the pixel grid cancels in both
//    axes. That widens the light by a quarter of a pixel. The sprite is drawn narrower by the same amount, so the
//    star stays as sharp and as bright as before.
// 2. A profile narrower than NARROW cannot be sampled. It is drawn at that width with the same total light.
//
// A Gaussian of a third of a pixel varies by 46 per cent before and by 0.2 per cent after that. From BROAD on one
// reading is exact, and the sprite is drawn as before. Just below, the four places move together, without a step.
//
// The frames of a StillImage are averaged over the pixel afterwards. Points and lines are then read once, as they
// are, or the picture at rest would be smoothed twice. Only the smallest width stays, for the few samples of the mean.
//
// Many points pay for every value that their vertex shader hands on, and for four readings. evenPoints() does the same in the vertex
// shader alone. What the pixel grid adds to a Gaussian or takes from it is known from its width and its place, so the light
// is divided by it. The fragment shader stays as it is.
//
// A line of the graphics interface lights one pixel per step, in stairs that crawl when the camera moves. steadyLine()
// draws the same line as a band and gives every pixel the part of it that the band covers.
//
// What the module promises, and tests/steady-rules.test.mjs checks over tables of cases:
// 1. The light stays, at any size and place of a point, and no visible piece of a line is missing.
// 2. Nothing outside its own material changes. Added uniforms go into a map of its own, their values and callbacks stay shared.
// 3. A picture at rest is the one of the plain material, from the width on that its frames can sample.
// 4. All this holds at any precision of the material, any size of the picture and any distance.
import {AdditiveBlending,BufferAttribute,BufferGeometry,DoubleSide,GLSL3,InstancedBufferGeometry,Mesh,NormalBlending,Vector2,Vector4} from 'three';

// Standard deviations of the light in pixels.
const NARROW=.3,BROAD=.6;
/** 1 while a frame for the mean of a StillImage is drawn, else 0. One uniform for all steady materials. StillImage sets it. */
export const settling={value:0};
const MAIN=/\bvoid\s+main\s*\(\s*(?:void)?\s*\)/g;
const done=new WeakMap(),bands=new WeakSet();
// Shader text without its comments, so that a word in one of them is not taken for code.
const code=text=>text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,' ');
const once=(text,what,name)=>{
  if(text.match(MAIN)?.length!==1)throw TypeError(`Expected one main() in the ${what} shader`);
  return text.replace(MAIN,`void ${name}()`)
};
// The text before and after main().
const outside=text=>{
  const start=text.indexOf('{',text.search(MAIN));let end=start,depth=0;
  do{const c=text[end++];depth+=(c==='{')-(c==='}')}while(depth>0&&end<text.length);
  return text.slice(0,start)+text.slice(end)
};
// The name of the one colour output, or nothing. fragment: the text without comments. A parameter of a function ends with a bracket.
const output=(material,fragment)=>{
  if(material.glslVersion!==GLSL3)return material.isRawShaderMaterial?null:'gl_FragColor';
  const all=[...fragment.matchAll(/\bout\s+(?:(?:low|medium|high)p\s+)?(\w+)\s+([^;(){}]*);/g)],name=all[0]?.[2].trim();
  return all.length===1&&all[0][1]==='vec4'&&/^\w+$/.test(name)?name:null
};
const number=n=>{const text=String(n);return /[.e]/.test(text)?text:text+'.'};
// The text of one GLSL value, chosen for each point.
const value=(core,type)=>{const text=code(core).trim();if(!text||/[;{}]/.test(text))throw TypeError(`Expected one ${type} as the core`);return text};
// Another material may share the map of the uniforms, so what is added goes into a copy.
const add=(material,uniforms)=>{material.uniforms={...material.uniforms,...uniforms};material.needsUpdate=true};
// The size of the picture in pixels, sent before the material draws where it changed.
const seen=material=>{
  const view=new Vector4(),size=new Vector2(1,1),before=material.onBeforeRender;
  material.onBeforeRender=function(renderer,...rest){
    before.call(this,renderer,...rest);renderer.getCurrentViewport(view);
    // A picture without pixels has no size to divide by.
    if(view.z>0&&view.w>0&&(size.x!==view.z||size.y!==view.w)){size.set(view.z,view.w);material.uniformsNeedUpdate=true}
  };
  return {value:size}
};

/**
 * Change the shaders of a point material so that small sprites keep their light under subpixel motion. The profile and its total
 * light stay as the material wrote them. core: standard deviation of the bright core as a part of the sprite's radius, for
 * exp(-k * r * r) that is 1 / sqrt(2 * k), for exp2(-k * r * r) 0.849 / sqrt(k). Text is the value of a float that the vertex
 * shader may choose for each point, and 1 leaves a point from 1.2 pixels on alone. Call it before the first draw.
 *
 * A small sprite runs main() four times. For many small sprites or a long main() take evenPoints().
 */
export function steadyPoints(material,{core=.3}={}){
  if(!material?.isShaderMaterial)throw TypeError('Expected a ShaderMaterial for points');
  const own=typeof core==='string',part=own?`clamp(${value(core,'float')},.05,1.)`:number(core);
  if(!own&&!(core>=.05&&core<=1))throw RangeError('Bad core of a steady point');
  if(material.blending!==AdditiveBlending&&material.blending!==NormalBlending)throw TypeError('Steady points add light or cover it');
  // three blends added light in any case, but covering light only where the material is transparent.
  if(material.blending===NormalBlending&&!material.transparent)throw TypeError('Steady points that cover need a transparent material');
  if(done.has(material))return material;
  const vertex=code(material.vertexShader),fragment=code(material.fragmentShader);
  if(!/\bgl_PointSize\b/.test(vertex)||!/\bgl_PointCoord\b/.test(fragment))throw TypeError('Expected shaders of point sprites');
  const modern=material.glslVersion===GLSL3,out=output(material,fragment);
  if(!out)throw TypeError('Expected one colour output');
  const vertexShader=`flat ${modern?'out':'varying'} highp vec3 vSaltPoint;\nuniform highp float saltSettling;\n${once(vertex,'vertex','saltPointMain')}
void main(){
  saltPointMain();
  highp float saltSize=gl_PointSize;
  vSaltPoint=vec3(saltSize,1.,0.);
  if(saltSize<=0.)return;
  highp float saltPart=${part},saltSigma=.5*saltSize*saltPart,saltApart=.25*clamp((${number(BROAD)}-saltSigma)*10.,0.,1.);
  if(saltApart<=0.)return;
  if(saltSettling>.5)saltApart=0.;
  highp float saltWide=2./saltPart*max(${number(NARROW)},sqrt(max(0.,saltSigma*saltSigma-saltApart*saltApart)));
  vSaltPoint=vec3(saltWide,saltSize*saltSize/(saltWide*saltWide),saltApart);
  gl_PointSize=saltWide+2.*saltApart;
}`;
  // A discarded place adds no light. The other places of the pixel may. A pixel without any light is thrown away at the end.
  const wrapped=once(fragment,'fragment','saltPointMain');
  if(/\bdiscard\b/.test(outside(fragment)))throw TypeError('Steady points need discard inside main()');
  const body=wrapped.replace(/\bgl_PointCoord\b/g,'saltPointAt').replace(/\bdiscard\s*;/g,`{${out}=vec4(0.);return;}`);
  const premultiplied=material.premultipliedAlpha,adds=material.blending===AdditiveBlending;
  // A sprite drawn narrower is brighter, so the sum can pass an alpha of 1. A target of eight bits would cut that off, and cover beyond 1
  // turns the picture behind it negative. Light that is added keeps its amount, what covers keeps its colour.
  const result=premultiplied?adds?'saltSum':'saltSum/max(1.,saltSum.a)':`saltSum.a>0.?vec4(saltSum.rgb/${adds?'min(saltSum.a,1.)':'saltSum.a'},min(saltSum.a,1.)):vec4(0.)`;
  const drop=light=>`if(${premultiplied?`all(equal(${light},vec4(0.)))`:`${light}.a<=0.`})discard;`;
  const fragmentShader=`flat ${modern?'in':'varying'} highp vec3 vSaltPoint;\nhighp vec2 saltPointAt;\n${body}
void main(){
  highp float saltSize=vSaltPoint.x,saltApart=vSaltPoint.z;
  if(saltApart<=0.){saltPointAt=gl_PointCoord;saltPointMain();${out}${premultiplied?'':'.a'}*=vSaltPoint.y;${drop(out)}return;}
  highp vec2 saltAt=(gl_PointCoord-.5)*(saltSize+2.*saltApart);
  highp vec4 saltSum=vec4(0.);
  for(int saltI=0;saltI<4;saltI++){
    saltPointAt=(saltAt+saltApart*vec2((saltI&1)*2-1,(saltI&2)-1))/saltSize+.5;
    if(any(greaterThan(abs(saltPointAt-.5),vec2(.5))))continue;
    ${out}=vec4(0.);saltPointMain();
    saltSum+=${premultiplied?out:`vec4(${out}.rgb*${out}.a,${out}.a)`};
  }
  saltSum*=.25*vSaltPoint.y;
  ${drop('saltSum')}
  ${out}=${result};
}`;
  material.vertexShader=vertexShader;material.fragmentShader=fragmentShader;add(material,{saltSettling:settling});
  done.set(material,own?0:core);
  return material
}
// The place and the light along one axis. f: from the middle of the pixel to the point. wide, deep: standard deviations. All in pixels.
// Three readings of a Gaussian have their centre at f when it is drawn at v * log(u). Half of that way and SOFTER, a little width in
// square pixels, move a point as evenly as four readings do and keep the same peak. All of it would dim the peaks by a fifth.
// The light on the pixels is 1 plus its harmonics.
// The narrowest part of a light that is not one Gaussian is not drawn narrower than THIN either, and one reading of it is exact
// from EXACT on. Below a seventh of a pixel the two harmonics no longer describe it.
// RESTED: what the mean of a still image adds to the width itself, in square pixels, as far as the peak shows it.
const SOFTER=.02,THIN=.27,EXACT=.58,RESTED=.05;
const evenAxis=`highp float saltEvenPlace(highp float saltF,highp float saltWide){
  highp float saltV=saltWide*saltWide,saltQ=exp(-.5/saltV),saltG=abs(saltF),saltU=(saltG+sqrt(saltG*saltG+4.*saltQ*saltQ*(1.-saltG*saltG)))/(2.*saltQ*(1.-saltG));
  return sign(saltF)*saltV*log(saltU);
}
highp float saltEvenLight(highp float saltF,highp float saltDeep){
  highp float saltA=exp(-19.739209*saltDeep*saltDeep),saltC=cos(6.2831853*saltF);
  return 1.+2.*saltA*saltC+2.*saltA*saltA*saltA*saltA*(2.*saltC*saltC-1.);
}`;
/**
 * Keep the light of small points constant with the vertex shader alone, for layers with many points or a long fragment shader. light:
 * name of the varying that multiplies the whole light of a point. core: as for steadyPoints, but for the whole light and not only its
 * bright middle. For light that is not one Gaussian name several as [share, core]. Text is the value of a vec4 (share, core, share, core)
 * that the vertex shader may choose for each point. least: a sprite smaller than this, in pixels, is drawn at this size with the same light.
 * Call it before the first draw.
 */
export function evenPoints(material,{light,core=.3,least=0}={}){
  if(!material?.isShaderMaterial)throw TypeError('Expected a ShaderMaterial for points');
  const own=typeof core==='string',shape=own?value(core,'vec4'):'';
  if(!(least>=0&&least<=64)||typeof least!=='number')throw RangeError('Bad smallest size of an even point');
  const parts=own?[[1,1]]:Array.isArray(core)?core:[[1,core]],shares=parts.reduce((sum,[share])=>sum+share,0);
  if(!parts.length||!parts.every(([share,c])=>share>0&&c>=.05&&c<=1)||!(Math.abs(shares-1)<1e-6))throw RangeError('Bad core of an even point');
  if(material.blending!==AdditiveBlending)throw TypeError('Even points add light');
  if(done.has(material))return material;
  const vertex=code(material.vertexShader);
  if(!/\bgl_PointSize\b/.test(vertex))throw TypeError('Expected shaders of point sprites');
  if(!/^\w+$/.test(light??'')||!new RegExp(`\\b(?:varying|out)\\s+(?:(?:low|medium|high)p\\s+)?(?:float|vec3)\\s[^;(){}]*\\b${light}\\b[^;(){}]*;`).test(vertex))throw TypeError('Expected the varying that carries the light');
  const whole=Math.sqrt(parts.reduce((sum,[share,c])=>sum+share*c*c,0)),thin=Math.min(...parts.map(([,c])=>c))/whole,floor=Math.max(NARROW,THIN/thin,.5*least*whole);
  // The same as numbers and, where each point has a shape of its own, as text for the shader.
  const now=own?{half:'.5*saltWhole',floor:'saltFloor',drawn:'2.*saltFloor/saltWhole',end:`max(max(.65,${number(EXACT)}/saltThin),saltFloor)`,rest:`sqrt(max(${number(NARROW**2)},saltFloor*saltFloor-${number(RESTED)}))`}
    :{half:number(whole/2),floor:number(floor),drawn:number(2*floor/whole),end:number(Math.max(.65,EXACT/thin,floor)),rest:number(Math.sqrt(Math.max(NARROW**2,floor**2-RESTED)))};
  const waves=(share,wide)=>`${share}*saltEvenLight(saltTo.x,${wide})*saltEvenLight(saltTo.y,${wide})`;
  material.vertexShader=`uniform highp float saltSettling;
uniform highp vec2 saltPointView;
${once(vertex,'vertex','saltPointMain')}
${evenAxis}
void main(){
  saltPointMain();
  if(gl_PointSize<=0.||gl_Position.w<=0.)return;
${own?`  highp vec4 saltShape=${shape};
  // A part without a share of the light has no say in the width.
  if(saltShape.x<=0.)saltShape.y=saltShape.w;
  if(saltShape.z<=0.)saltShape.w=saltShape.y;
  highp float saltWhole=sqrt(saltShape.x*saltShape.y*saltShape.y+saltShape.z*saltShape.w*saltShape.w),saltThin=min(saltShape.y,saltShape.w)/saltWhole,saltFloor=max(max(${number(NARROW)},${number(THIN)}/saltThin),${number(least/2)}*saltWhole);
`:''}  highp float saltSigma=gl_PointSize*${now.half};
  // Wide points need nothing. Points that reach no pixel of the picture would only cost time.
  if(saltSigma<=0.||saltSigma>=${now.end}||any(greaterThan(abs(gl_Position.xy),(1.+(max(gl_PointSize,${now.drawn})+2.)/saltPointView)*gl_Position.w)))return;
  // The mean of a still image covers the pixel. Its few frames only need a width that they can sample.
  if(saltSettling>.5){highp float saltRest=max(saltSigma,${now.rest});gl_PointSize*=saltRest/saltSigma;${light}*=saltSigma*saltSigma/(saltRest*saltRest);return;}
  highp float saltNear=clamp((.5-saltSigma)*12.,0.,1.),saltWide=max(${now.floor},sqrt(saltSigma*saltSigma+${number(SOFTER)}*saltNear));
  highp vec2 saltAt=fract((gl_Position.xy/gl_Position.w*.5+.5)*saltPointView)-.5,saltTo=saltAt;
  // The way back to the place holds for narrow points. A sharp part may make a small one wide.
  highp float saltBack=.5*clamp((.5-saltWide)*12.,0.,1.);
  if(saltBack>0.)saltTo+=saltBack*(vec2(saltEvenPlace(saltAt.x,saltWide),saltEvenPlace(saltAt.y,saltWide))-saltAt);
  highp float saltSum=${own?waves('saltShape.x','saltWide*saltShape.y/saltWhole')+'+'+waves('saltShape.z','saltWide*saltShape.w/saltWhole'):parts.map(([share,c])=>waves(number(share),`saltWide*${number(c/whole)}`)).join('+')};
  gl_Position.xy+=(saltTo-saltAt)*2.*gl_Position.w/saltPointView;
  gl_PointSize*=saltWide/saltSigma;
  ${light}*=saltSigma*saltSigma/(saltWide*saltWide*saltSum);
}`;
  add(material,{saltSettling:settling,saltPointView:seen(material)});
  done.set(material,own?0:whole);
  return material
}
/** The core a material was made steady or even with, 0 if each point has its own, or null. */
export const steadyCore=material=>done.get(material)??null;

// Where the vertex shader of a line reads its place. A name in a struct is another one.
const PLACE=/\bstruct\s+\w+\s*\{[^}]*\}|(?<!\.\s*)\bposition\b/g;
// Runs the vertex shader of the line for both ends of a piece and moves the corner sideways from there. The band is flat in the
// coordinates before the division by w, also behind the eye. So the card cuts it as it cuts any mesh, and all values along it stay right.
// With one end behind the eye one of the two triangles reaches beside the band too. The fragment shader leaves that part empty.
const lineVertex=(text,modern)=>`${modern?'in':'attribute'} highp vec3 saltLineEnd;
${modern?'in':'attribute'} highp vec2 saltLineSide;
uniform highp vec2 saltLineView;
uniform highp float saltLineWidth;
${modern?'out':'varying'} highp vec2 vSaltLine;
highp vec3 saltLineAt;
${once(text,'vertex','saltLineMain').replace(PLACE,found=>found==='position'?'saltLineAt':found)}
void main(){
  saltLineAt=saltLineEnd;saltLineMain();highp vec4 saltQ=gl_Position;
  saltLineAt=position;saltLineMain();highp vec4 saltP=gl_Position;
  // With both ends far out on opposite sides, the card would round off the little that makes the width. Both come nearer by the same
  // factor, towards the place where the line crosses the middle of the picture. That place keeps its light and all other values.
  int saltAxis=abs(saltP.x-saltQ.x)>abs(saltP.y-saltQ.y)?0:1;
  highp float saltA=saltP[saltAxis],saltB=saltQ[saltAxis];
  if(saltA*saltB<0.&&abs(saltA)>256.*saltP.w&&abs(saltB)>256.*saltQ.w){
    highp vec4 saltMiddle=mix(saltP,saltQ,saltA/(saltA-saltB));
    if(saltMiddle.w>0.){
      highp float saltPart=min(1.,256.*saltMiddle.w/min(abs(saltA),abs(saltB)));
      saltP=mix(saltMiddle,saltP,saltPart);saltQ=mix(saltMiddle,saltQ,saltPart);
    }
  }
  // The way to the other end in the picture, times both w. Seen from that end it runs the other way.
  highp vec2 saltWay=(saltQ.xy*saltP.w-saltP.xy*saltQ.w)*saltLineView;
  highp float saltFar=max(abs(saltWay.x),abs(saltWay.y)),saltReach=.5*max(1.,saltLineWidth)+.5;
  saltWay=saltFar>0.?saltWay/saltFar:vec2(1.,0.);saltWay/=length(saltWay);
  saltP.xy+=vec2(-saltWay.y,saltWay.x)*(saltLineSide.x*saltLineSide.y*2.*saltReach*saltP.w)/saltLineView;
  gl_Position=saltP;
  // Divided in the fragment shader, this runs evenly over the picture.
  vSaltLine=vec2(saltLineSide.x*saltReach*saltP.w,saltP.w);
}`;
const lineFragment=(text,modern,own)=>`${modern?'in':'varying'} highp vec2 vSaltLine;
uniform highp float saltLineWidth,saltSettling;
${once(text,'fragment','saltLineMain')}
void main(){
  saltLineMain();
  // A band thinner than a pixel would slip between the pixels, and between the shifted frames of a still image. It is drawn one pixel wide and fainter.
  highp float saltAway=abs(vSaltLine.x/vSaltLine.y),saltHalf=.5*max(1.,saltLineWidth);
  highp float saltCover=min(1.,saltLineWidth)*(saltSettling>.5?step(0.,saltHalf-saltAway):clamp(saltHalf+.5-saltAway,0.,1.));
  if(saltCover<=0.)discard;
  ${own}.a*=saltCover;
}`;
/**
 * A mesh that draws a Line, LineLoop or LineSegments as a smooth band, width in pixels of the target. It takes over the material:
 * a transparent ShaderMaterial with straight alpha whose vertex shader reads the place from `position`. Other attributes of the
 * vertices and of instances, uniforms, the name, the order, the callbacks and the place in the scene stay. The line itself is not
 * changed. It draws the part of the geometry that the line draws now.
 */
export function steadyLine(line,{width=1}={}){
  const {geometry,material}=line??{};
  if(!line?.isLine||!geometry?.attributes?.position)throw TypeError('Expected a Line with positions');
  if(!material?.isShaderMaterial||!material.transparent||material.premultipliedAlpha)throw TypeError('Expected a transparent ShaderMaterial with straight alpha');
  // The cover of a pixel goes into the alpha. Only these two multiply the light by it.
  if(material.blending!==NormalBlending&&material.blending!==AdditiveBlending)throw TypeError('Steady lines add light or cover it');
  // A raw material declares its own attributes. This one adds some and moves the place.
  if(material.isRawShaderMaterial||done.has(material))throw TypeError('Expected a material without attributes or points of its own');
  // three adds the text of an include later. This one reads the place where nobody could change it.
  const vertexText=code(material.vertexShader);
  if(!bands.has(material)&&(!(vertexText.match(PLACE)??[]).includes('position')||/#include\s*<begin_vertex>/.test(vertexText)))throw TypeError('Expected a vertex shader that reads the place from position itself');
  if(!(width>0&&width<=64))throw RangeError('Bad width of a line');
  if(bands.has(material)&&material.uniforms.saltLineWidth.value!==width)throw RangeError('Lines that share a material share its width');
  const modern=material.glslVersion===GLSL3,own=output(material,code(material.fragmentShader));
  if(!own)throw TypeError('Expected one colour output');
  const from=geometry.attributes,index=geometry.index,{start,count:most}=geometry.drawRange,at=i=>index?index.getX(start+i):start+i;
  const count=Math.max(0,Math.min(most,(index??from.position).count-start));
  const pairs=[];
  if(line.isLineSegments)for(let i=0;i+1<count;i+=2)pairs.push(at(i),at(i+1));
  else{for(let i=0;i+1<count;i++)pairs.push(at(i),at(i+1));if(line.isLineLoop&&count>2)pairs.push(at(count-1),at(0))}
  const pieces=pairs.length/2,corners=pieces*4,out=geometry.isInstancedBufferGeometry?new InstancedBufferGeometry():new BufferGeometry();
  if(!pieces)throw RangeError('A line needs two points');
  if(out.isInstancedBufferGeometry)out.instanceCount=geometry.instanceCount;
  for(const [name,a] of Object.entries(from)){
    if(a.isInstancedBufferAttribute||a.data?.isInstancedInterleavedBuffer){out.setAttribute(name,a);continue}
    const Type=a.array.constructor,copy=new Type(corners*a.itemSize),end=name==='position'?new Float32Array(corners*3):null;
    for(let i=0;i<corners;i++){
      const piece=i>>2,mine=pairs[2*piece+(i>>1&1)],other=pairs[2*piece+(i>>1&1^1)];
      for(let c=0;c<a.itemSize;c++)copy[i*a.itemSize+c]=a.array[(a.data?a.data.stride*mine+a.offset:a.itemSize*mine)+c];
      if(end){end[3*i]=a.getX(other);end[3*i+1]=a.getY(other);end[3*i+2]=a.itemSize>2?a.getZ(other):0}
    }
    out.setAttribute(name,new BufferAttribute(copy,a.itemSize,a.normalized));
    if(end)out.setAttribute('saltLineEnd',new BufferAttribute(end,3));
  }
  const side=new Float32Array(corners*2),order=corners>65535?new Uint32Array(pieces*6):new Uint16Array(pieces*6);
  for(let i=0;i<pieces;i++){side.set([1,1,-1,1,1,-1,-1,-1],8*i);order.set([0,1,2,2,1,3].map(k=>4*i+k),6*i)}
  out.setAttribute('saltLineSide',new BufferAttribute(side,2));out.setIndex(new BufferAttribute(order,1));
  if(!bands.has(material)){
    const vertex=lineVertex(vertexText,modern),fragment=lineFragment(code(material.fragmentShader),modern,own);
    material.vertexShader=vertex;material.fragmentShader=fragment;
    add(material,{saltLineView:seen(material),saltLineWidth:{value:width},saltSettling:settling});
    material.side=DoubleSide;bands.add(material)
  }
  const mesh=new Mesh(out,material);
  mesh.name=line.name;mesh.renderOrder=line.renderOrder;mesh.visible=line.visible;mesh.layers.mask=line.layers.mask;
  mesh.position.copy(line.position);mesh.quaternion.copy(line.quaternion);mesh.scale.copy(line.scale);
  // The band is wider than the points of the line, and the vertex shader may move them.
  mesh.frustumCulled=false;
  mesh.onBeforeRender=line.onBeforeRender;mesh.onAfterRender=line.onAfterRender;
  return mesh
}
