// Optional additions to the Salt dermis shaders. Install on private
// materials before warmup. No extra render pass, render target or map.
import {Vector2,Vector3} from 'three';

const triplet=x=>x?.length===3&&[...x].every(Number.isFinite);
function patchable(m){
  if(!m?.isShaderMaterial||m.defines.CORNEA||!m.vertexShader.includes('mapUV=uv;')||
     !m.fragmentShader.includes('gl_FragColor=vec4(color,1.);')||!m.uniforms.gloss)
    throw TypeError('Expected an unpatched PortraitLight.eye material')
}

// Supply trusted GLSL for a local scalar mask in PortraitLight.skin's
// variation hook. Keep the temporary symbols local to the layer.
export function freckleLayer(mask='1.',density=[107,136]){
  if(typeof mask!=='string'||!mask.trim()||density?.length!==2||
     ![...density].every(n=>Number.isFinite(n)&&n>=1&&n<=4096))throw RangeError('Invalid freckle mask or density');
  return `{
  vec2 freckles=mapUV*vec2(${density[0]},${density[1]});
  freckles+=.73*sin(109.*mapUV.yx+sin(mapUV*67.));
  vec2 cell=floor(freckles);
  vec3 nHash=fract(vec3(cell.xyx)*vec3(.1031,.1030,.0973));
  nHash+=dot(nHash,nHash.yzx+33.33);
  vec3 sel=fract((nHash.xxy+nHash.yzz)*nHash.zyx);
  float aa=clamp(.65*fwidth(freckles.x)+.32*fwidth(freckles.y),.016,.26);
  float r=.035+.155*sel.z*sel.z;
  float spot=1.-smoothstep(max(.001,r*.6-aa),r+aa,length(fract(freckles)-.5-(sel.xy-.5)*.49));
  float dots=spot*smoothstep(.35,.76,sel.z)*(${mask});
  dye*=1.-vec3(.29,.48,.56)*dots;
  }`
}

// Keep the lens, limbus and measured fibre pattern of the corneal shader.
// The iris has a warm inner ring and receives a crescent of redirected light.
export function irisDetail(material,{ring=[2.42,1.31,.45],sweep}={}){
  if(!material?.uniforms?.lens||material.uniforms.irisRing||
     !['iris*=rim*(1.+arc);','sclera*=socket;','vec2 box=abs((R-card).xy)*vec2(.91,1.24);',
       'vec3 second=normalize(card+vec3(.255,-.093,.037));','color+=lens.w*']
        .every(s=>material.fragmentShader.includes(s)))throw TypeError('Expected an unpatched cornealEye material');
  if(!triplet(ring)||ring.some(c=>c<0)||sweep&&(!sweep.value?.isVector3||!Number.isFinite(sweep.value.lengthSq())))
    throw RangeError('Invalid iris detail');
  material.uniforms.irisRing={value:new Vector3(...ring)};
  if(sweep)material.uniforms.irisSweep=sweep;
  material.fragmentShader='uniform vec3 irisRing;\n'+(sweep?'uniform vec3 irisSweep;\n':'')+material.fragmentShader
    .replace('iris*=rim*(1.+arc);',`
      vec2 irisDir=P/max(.001,r);
      float caustic=max(.0,dot(irisDir,-mainDir.xy));
      float gold=1.-smoothstep(lens.z+.025,lens.z+.235,r);
      iris*=mix(vec3(1.),irisRing,gold);
      iris*=rim*(.79+arc+1.54*caustic*caustic);
      iris*=.84+.19*smoothstep(.04,.31,r-lens.z);
    `)
    .replace('sclera*=socket;',`
      sclera*=socket*vec3(.69,.679,.675);
      sclera*=1.-.26*smoothstep(.45,.82,abs(G.x));
    `)
    .replace('vec2 box=abs((R-card).xy)*vec2(.91,1.24);',`
      vec2 section=R.xy-card.xy;
      vec2 box=abs(section)*vec2(.89,1.41);
    `)
    .replace('vec3 second=normalize(card+vec3(.255,-.093,.037));',`
      glint*=mix(.48,1.,smoothstep(.007,.015+w*.46,abs(section.x-.031)));
      vec3 second=normalize(card+vec3(-.269,.012,.037));
    `)
    .replace('color+=lens.w*',`
      float softbox=catchLight(length(R-normalize(vec3(-.45,.17,.86))),.127,w+.047);
      color+=lens.w*vec3(.108,.138,.185)*softbox;
      ${sweep?`vec2 arrival=R.xy-vec2(-.64+irisSweep.x*2.,.135);
      float flash=catchLight(max(abs(arrival.x)*1.17,abs(arrival.y)*.71),.079,w+.061);
      color+=lens.w*irisSweep.y*vec3(1.,.72,.44)*flash;`:''}
      color+=lens.w*`)
  material.needsUpdate=true;
  return material
}

// Blend paired tear ducts at mirrored local X, fading with the upper lid.
export function eyeCorner(corner,center){
  patchable(corner);
  if(center?.length!==2||![...center].every(Number.isFinite))throw RangeError('Expected local duct X,Y');
  corner.uniforms.ductCenter={value:new Vector2(...center)};
  corner.transparent=true;corner.depthWrite=false;
  corner.vertexShader='varying vec3 duct;\n'+corner.vertexShader.replace('mapUV=uv;','mapUV=uv; duct=position;');
  corner.fragmentShader='varying vec3 duct; uniform float lidOpen; uniform vec2 ductCenter;\n'+corner.fragmentShader.replace('gl_FragColor=vec4(color,1.);',`
      vec2 xy=(vec2(abs(duct.x),duct.y)-ductCenter)*1000.;
      float raised=exp(-dot(xy*vec2(.73,.85),xy*vec2(.73,.85)));
      float roll=smoothstep(.35,2.25,xy.x);
      float flesh=.3+.38*raised+.064*roll;
      vec3 wet=color*flesh+vec3(.014,.0013,.0009);
      vec3 H=normalize(V+mainDir);
      wet+=mainLux*vis*pow(limit(dot(N,H)),170.)*.39;
      float edge=1.-smoothstep(-.6,3.75,xy.x);
      gl_FragColor=vec4(wet,edge*lidOpen);
  `);
  corner.uniforms.lidOpen={value:1};
  corner.needsUpdate=true;
  return corner
}

// An open-jaw target identifies moving lower teeth once, without an
// additional per-frame blend, texture or skeleton query.
export function upperArcade(morph,channel,drop=.002){
  const {base,deltas,stride,flags,scales,weights}=morph;
  if(!Number.isInteger(channel)||channel<0||channel>=weights?.length||
     !Number.isFinite(drop)||drop<0)throw RangeError('Invalid jaw target');
  const upper=new Uint8Array(base.length/3).fill(1),key=4+3*channel;
  for(let i=channel?flags[key-3]*stride:0;i<flags[key]*stride;i+=stride){
    if(deltas[i+2]*scales[key+1]<-drop)upper[deltas[i]&65535]=0
  }
  return upper
}

export function mouthLight(teeth,origin){
  patchable(teeth);
  if(!triplet(origin))throw RangeError('Expected the local dental origin');
  teeth.uniforms.toothOrigin={value:new Vector3(...origin)};
  teeth.vertexShader='varying vec3 jawPoint; varying float upper; attribute float arcade;\n'+
   teeth.vertexShader.replace('mapUV=uv;','mapUV=uv; jawPoint=position;upper=arcade;');
  teeth.fragmentShader='varying vec3 jawPoint; varying float upper; uniform vec3 toothOrigin;\n'+teeth.fragmentShader.replace('gl_FragColor=vec4(color,1.);',`
    float center=1.-smoothstep(.007,.028,abs(jawPoint.x-toothOrigin.x));
    float front=smoothstep(0.,.026,jawPoint.z-toothOrigin.z);
    float openLight=front*center;
    float tilt=.24+.76*pow(limit(dot(N,V)),2.68);
    float enamel=pow(limit(dot(N,normalize(V+mainDir*.52))),39.);
    float crown=1.-smoothstep(0.,.008,jawPoint.y-toothOrigin.y);
    vec3 ivory=albedo*vec3(.139,.102,.088)
      +upper*albedo*(vec3(.76,.725,.68)*(.67+.33*crown)+.119*enamel);
    color=((.092+.348*upper)*color+ivory*tilt)*mix(.045,.92,openLight);
    gl_FragColor=vec4(color+vec3(.007,.0015,.0011),1.);
  `);
  teeth.needsUpdate=true;
  return teeth
}
