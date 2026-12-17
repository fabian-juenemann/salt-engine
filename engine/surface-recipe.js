// One-time CPU authoring. Top-left RGBA8 in and out, OpenGL tangent normals.
// No image decoder, filesystem or renderer is needed to bake the maps.
import {MeshStandardMaterial,SRGBColorSpace} from 'three';
import {dataMap} from './detail.js';
import {materialSize} from './material-library.js';
import {clamp,lerp,smooth,TAU} from './math.js';

const presets={
  // Main and secondary colors, perceptual roughness, metallic.
  solid:['#ffffff','#ffffff',.56,0],
  wood:['#b9865d','#47271b',.48,0],
  stone:['#c3baac','#5d5a58',.76,0],
  marble:['#e4e0d9','#595f63',.23,0],
  metal:['#c9cbcd','#8c8f95',.33,1],
  paint:['#396663','#1c4646',.37,0],
  fabric:['#6d8794','#283c53',.88,0]
};
const patterns=['wear','flecks','noise','scratches','grid','stripes','checker','bricks','dots'];
const range=(minimum,maximum,type='number')=>({type,minimum,maximum});
const pair=items=>({type:'array',minItems:2,maxItems:2,items});
const axes=q=>({oneOf:[q,pair(q)]});
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const one=(...keys)=>({anyOf:keys.map(k=>({required:[k]}))});
const unit=range(0,1),point=pair(unit),side=range(1,2048,'integer');
const color={type:'string',pattern:'^#([a-fA-F0-9]{3}|[a-fA-F0-9]{6})$'};
const source={type:'string',minLength:1,maxLength:256,pattern:'^\\S(?:.*\\S)?$'};
const seed=range(0,4294967295,'integer');
const effects={color,roughness:unit,metalness:unit,height:range(-1,1)};
const mix={...effects,opacity:unit};
const procedural={
  ...object({pattern:{enum:patterns},...mix,scale:axes(range(1,2048,'integer')),
    amount:unit,offset:pair(range(-64,64)),seed},['pattern']),
  ...one(...Object.keys(effects))
};
const place={at:point,size:axes(range(1/4096,1)),repeat:axes(range(1,256,'integer'))};
const row={type:'string',minLength:1,maxLength:128,pattern:'^[ .#Xx0-9]+$'};
const rows={type:'array',minItems:1,maxItems:128,items:row};
const formats=new Map([color,source,row].map(q=>[q,new RegExp(q.pattern)]));
const stamp={...object({pattern:{enum:['stamp']},...mix,...place,rows},['pattern','rows']),...one(...Object.keys(effects))};
const decal=object({pattern:{enum:['image']},...mix,...place,source,mask:{enum:['alpha','luma']}},['pattern','source']);
const fields={
  size:axes(side),seed,kind:{enum:Object.keys(presets)},source,color,accent:color,scale:range(1,16,'integer'),
  tint:color,exposure:range(-8,8),contrast:range(0,4),saturation:range(0,4),roughness:unit,metalness:unit,
  roughnessScale:range(0,4),ao:range(0,4),relief:range(0,8),heightFromColor:range(-1,1),
  repeat:axes(range(1/4096,4096)),alphaTest:unit,
  layers:{type:'array',maxItems:16,items:{oneOf:[procedural,decal,stamp]}}
};
const generatedOnly=['kind','color','accent','scale'];
function freeze(o){
  if(typeof o==='object'&&!Object.isFrozen(o)){
    for(const child of Object.values(o))freeze(child);
    Object.freeze(o)
  }
  return o
}
/** Draft 7 schema for code generation. Resource budgets and pixel buffers are checked separately. */
export const surfaceSchema=freeze({
  $schema:'http://json-schema.org/draft-07/schema#',title:'Salt surface',
  ...object(fields),if:{required:['source']},then:{not:one(...generatedOnly)}
});

export class SurfaceRecipeError extends RangeError{
  constructor(path,reason,code='INVALID'){
    super(path+': '+reason);this.name='SurfaceRecipeError';this.path=path;this.code=code
  }
}
function fail(path,reason,code){throw new SurfaceRecipeError(path,reason,code)}
function record(o,path){
  if(!o||typeof o!=='object'||![null,Object.prototype].includes(Object.getPrototypeOf(o)))
    fail(path,'expected a plain object')
}
function check(v,q,path){
  if(q.oneOf)return check(v,q.oneOf[+Array.isArray(v)],path);
  if(q.enum){
    if(!q.enum.includes(v))fail(path,'use '+q.enum.join(' | '))
  }else if(q.type==='array'){
    if(!Array.isArray(v)||v.length<q.minItems||v.length>q.maxItems)
      fail(path,q===rows?'expected 1 to 128 rows':'expected a pair');
    for(let i=0;i<v.length;i++){
      const at=path+'['+i+']';check(v[i],q.items,at);
      if(q===rows&&v[i].length!==v[0].length)fail(at,'expected '+v[0].length+' characters like row 0')
    }
  }else if(q.type==='string'){
    if(typeof v!=='string'||v.length>(q.maxLength??7)||!formats.get(q).test(v))
      fail(path,q===color?'use #RGB or #RRGGBB':q===row?'use 1 to 128 characters from . # X x 0-9 or space':
        'expected a nonempty source key up to 256 characters')
  }else if(!Number.isFinite(v)||v<q.minimum||v>q.maximum||q.type==='integer'&&!Number.isInteger(v))
    fail(path,'expected '+q.type+' in ['+q.minimum+', '+q.maximum+']')
}
function props(row,keys,path){
  record(row,path);
  for(const name of Object.keys(row)){
    if(!Object.hasOwn(keys,name))fail(path+'.'+name,'unknown field','UNKNOWN');
    if(keys[name]!==fields.layers)check(row[name],keys[name],path+'.'+name)
  }
}
function samples(src,path){
  record(src,path);
  for(const key of ['width','height'])check(src[key],range(1,4096,'integer'),path+'.'+key);
  for(const key of ['albedo','normal','orm','heightMap']){
    const a=src[key],n=src.width*src.height*(key==='heightMap'?1:4);
    if(key!=='albedo'&&a===undefined)continue;
    if(!(a instanceof Uint8Array||a instanceof Uint8ClampedArray)||a.length!==n)
      fail(path+'.'+key,'expected '+n+' unsigned bytes','PIXELS')
  }
}
const xy=x=>Array.isArray(x)?x:[x,x];
function prepare(recipe,options,resolve){
  props(recipe,fields,'$');record(options,'options');
  const {sources,anisotropy=1,maxBytes=Number.MAX_SAFE_INTEGER,maxPixels=2048**2}=options;
  for(const key of Object.keys(options))if(!['sources','anisotropy','maxPixels','maxBytes'].includes(key))
    fail('options.'+key,'unknown field','UNKNOWN');
  check(anisotropy,range(1,16),'options.anisotropy');
  check(maxBytes,range(1,Number.MAX_SAFE_INTEGER,'integer'),'options.maxBytes');
  check(maxPixels,range(1,2048**2,'integer'),'options.maxPixels');
  if(sources!==undefined&&!(sources instanceof Map))record(sources,'options.sources');
  const inputs=new Map(),footprints=[];
  function use(id,path,repeat=1){
    const src=sources instanceof Map?sources.get(id):sources&&Object.hasOwn(sources,id)?sources[id]:undefined;
    if(src===undefined){
      if(resolve||sources!==undefined)fail(path,'missing decoded source '+id,'SOURCE')
    }else{
      samples(src,'options.sources['+JSON.stringify(id)+']');
      const [x,y]=xy(repeat);footprints.push([path,src.width*x,src.height*y])
    }
    inputs.set(id,src);return src
  }
  if(recipe.source)for(const key of generatedOnly)if(Object.hasOwn(recipe,key))
    fail('$.'+key,'use tint or a layer to edit a source');
  const base=recipe.source?use(recipe.source,'$.source'):undefined;
  const layers=Object.hasOwn(recipe,'layers')?recipe.layers:[];
  if(!Array.isArray(layers)||layers.length>16)fail('$.layers','expected up to 16 layers');
  for(let i=0;i<layers.length;i++){
    const layer=layers[i],path='$.layers['+i+']',image=layer?.pattern==='image';
    const glyph=layer?.pattern==='stamp';
    props(layer,image?decal.properties:glyph?stamp.properties:procedural.properties,path);
    if(glyph&&!layer.rows)fail(path+'.rows','expected rows of coverage characters');
    if(!layer.pattern)fail(path+'.pattern','expected a layer pattern');
    if(image){
      if(!layer.source)fail(path+'.source','a decal needs a source key');
      use(layer.source,path+'.source',layer.repeat)
    }else if(!Object.keys(effects).some(k=>Object.hasOwn(layer,k)))fail(path,'set color, roughness, metalness or height')
  }
  const kind=recipe.kind??'solid';
  const fallback=recipe.source?[base?.width??null,base?.height??null]:kind==='solid'&&!layers.length?1:256;
  const [width,height]=xy(recipe.size??fallback);
  let bytes=null,cpuBytes=null;
  if(width!==null){
    const count=width*height;
    if(width>2048||height>2048||count>maxPixels)
      fail('$.size','request a smaller size. Limit 2048 per axis and '+maxPixels+' pixels','BUDGET');
    if(count*(layers.length+1)>16777216)fail('$.layers','reduce size or layer count to 16777216 samples','BUDGET');
    // A very tall image stretched across a wide output can read the entire
    // input column once per destination column. Charge each axis separately.
    let reads=0;
    for(const [path,x,y] of footprints){
      reads+=Math.max(x,width)*Math.max(y,height);
      if(reads>33554432)fail(path,'reduce source dimensions or repeats to 33554432 filter samples','BUDGET')
    }
    const d={width,height};
    bytes=materialSize({maps:{color:d,normal:d,arm:d}},Math.max(width,height)).bytes;
    if(bytes>maxBytes)fail('$.size','requires '+bytes+' GPU texture bytes including mipmaps, limit '+maxBytes,'BUDGET');
    cpuBytes=count*12
  }
  return {kind,base,inputs,layers,report:{width,height,bytes,cpuBytes,sources:[...inputs.keys()],layers:layers.length}}
}
export function validateSurface(recipe,options={}){return prepare(recipe,options,false).report}

// Keep authored colors, exposures and translucent mixtures in linear light.
const linear=new Float32Array(256),srgb=new Uint8Array(4097);
for(let i=0;i<256;i++){
  const t=i/255;linear[i]=t<=.04045?t/12.92:((t+.055)/1.055)**2.4
}
for(let i=0;i<srgb.length;i++){
  const t=i/4096;srgb[i]=Math.round(255*(t<=.0031308?12.92*t:1.055*t**(1/2.4)-.055))
}
const encode=v=>srgb[Math.round(clamp(v)*4096)];
const byte=v=>Math.round(clamp(v)*255);
function rgb(hex){
  const n=parseInt(hex.length===4?hex.slice(1).replace(/./g,'$&$&'):hex.slice(1),16);
  return [linear[n>>16],linear[n>>8&255],linear[n&255]]
}
const fract=x=>x-Math.floor(x);
const center=x=>fract(x+.5)-.5;
function hash(x,y,key){
  let k=Math.imul(x,165667919)^Math.imul(y,1013904223)^key;
  k=Math.imul(k^k>>>16,0x21f0aaad);k=Math.imul(k^k>>>15,0x735a2d97);
  return ((k^k>>>15)>>>0)/4294967296
}
// Limit the lattice itself to one tile. Even a domain warp can cross a seam.
function noise(u,v,nx,ny,key){
  const a=fract(u)*nx,b=fract(v)*ny,x=a|0,y=b|0;
  const X=x+1<nx?x+1:0,Y=y+1<ny?y+1:0;
  const dx=a-x,dy=b-y,t=dx*dx*(3-2*dx);
  return lerp(lerp(hash(x,y,key),hash(X,y,key),t),lerp(hash(x,Y,key),hash(X,Y,key),t),dy*dy*(3-2*dy))
}
// A fixed-size sample shared by procedural bases, decoded pictures and decals.
function pixel(){
  return {r:0,g:0,b:0,a:1,rough:0,metal:0,ao:1,x:128,y:128,z:255,h:0}
}
function generator(kind,recipe,width,height){
  const [base,dark,rough,metal]=presets[kind],A=rgb(recipe.color??base);
  const B=recipe.accent?rgb(recipe.accent):recipe.color?A.map(c=>c*.26):rgb(dark);
  const key=recipe.seed??17,scale=recipe.scale??1,X=hash(37,71,key),Y=hash(67,83,key);
  const freq=Math.max(2,Math.min(256,Math.floor(Math.min(width,height)/scale)));
  const weave=Math.min(48,Math.max(1,Math.floor(freq/10)))*2;
  return (p,s,t)=>{
    const u=s*scale,v=t*scale;
    let mix=0,h=0,light=1,grain=0;
    if(kind==='wood'){
      const dx=center(u-X),dy=center(v-Y),d=dx*dx*24+dy*dy*99;
      const knot=Math.max(0,1-d)**3;
      const warp=noise(u,v,3,4,key)-.5;
      const q=v+.016*warp+.004*noise(u,v,5,11,key+1)-dy*knot*.84;
      // A section through curved growth rings. The long fibers diverge by
      // the knot, with dark, narrow latewood bands at uneven intervals.
      const plane=Math.sin(Math.PI*(q-Y));
      const fiber=noise(u,q,5,Math.min(89,freq),key+3);
      const pore=noise(u,q,25,freq,key+4);
      const r=Math.sqrt(plane*plane+.075+.068*warp)*19+noise(u,q,3,17,key+2)*.87;
      const late=1-smooth(.012,.19,Math.abs(center(r+.11*pore+.08*fiber)));
      const dark=smooth(.74,.98,pore);
      mix=.28+.38*(fiber-.5)+.19*warp+.17*late+.43*knot+.16*dark;
      light=1+.22*(pore-.5)-.27*smooth(.79,1,knot);
      grain=.047*(1-fiber)+.044*dark-.033*late;
      h=.021*(fiber-.5)-.028*dark-.012*late-.026*knot
    }else if(kind==='stone'||kind==='marble'){
      const a=noise(u,v,3,4,key),b=noise(u,v,9,7,key+1),c=noise(u,v,21,24,key+2);
      const chips=noise(u,v,Math.min(74,freq),Math.min(67,freq),key+3);
      const dust=noise(u,v,freq,freq,key+4),pits=smooth(.74,.97,dust+.22*(chips-.5));
      if(kind==='stone'){
        mix=clamp(.47+.57*(a-.5)+.32*(b-.5)+.28*(c-.5)+.34*(chips-.5)+.25*pits);
        light=.84+.32*dust;
        h=.28*a+.16*b+.086*c+.026*chips+.017*dust-.08*pits;
        grain=(chips-.5)*.24+.13*pits
      }else{
        const q=noise(u+.16*c,v+.45*a+.07*c+.013*chips,4,3,key+5);
        const rock=a*.52+b*.27+q*.17+c*.08+chips*.031+dust*.012;
        const vein=Math.abs(center(u-v+rock)),streak=Math.abs(center(2*u-v+.7*rock+.15*q));
        const core=1-smooth(.001,.016,vein),halo=1-smooth(.003,.145,vein);
        const edge=(1-smooth(.001,.009,streak))*smooth(.37,.8,b);
        mix=.13*a+.08*b+.08*c+.21*halo+.43*core*(.32+.92*q)+.25*edge;
        light=.967+.067*dust+.09*(chips-.5);grain=.08*mix+.05*(chips-.5);
        h=.019*q+.005*dust-.018*mix
      }
    }else if(kind==='metal'){
      const band=noise(u,v,4,16,key),brush=noise(u,v,5,freq,key+1);
      const dust=noise(u,v,37,freq,key+2),scratch=smooth(.78,.93,dust)*smooth(.45,.7,brush);
      mix=.14+.25*brush+.12*dust+.19*scratch;
      light=.968+.065*band;grain=.21*(brush-.5)+.14*(dust-.5)-.087*scratch;
      h=.021*brush+.013*dust-.028*scratch
    }else if(kind==='paint'){
      const orange=noise(u,v,Math.min(62,freq),Math.min(62,freq),key);
      const speck=noise(u,v,freq,freq,key+1),base=noise(u,v,5,4,key+2);
      mix=.025+.085*base+.049*orange;
      grain=.058*(orange-.5)+.04*(speck-.5);h=.017*orange+.006*speck
    }else if(kind==='fabric'){
      const a=u*weave,b=v*weave,warp=(((a|0)^(b|0))&1)===1;
      const x=fract(warp?a:b),y=fract(warp?b:a);
      const thread=Math.sqrt(4*x*(1-x)),lift=Math.sin(Math.PI*y);
      const fiber=warp?noise(u,v,freq,22,key):noise(v,u,freq,22,key+1);
      const ridges=.5+.5*Math.sin(TAU*(3*x+y));
      mix=(warp?.47:.21)+.36*(1-thread*lift)+.2*(fiber-.5);
      light=.73+.34*thread+.082*ridges;
      grain=.085*(1-lift)-.08*(fiber-.5);
      h=.105*thread*(.22+.78*lift)+.019*fiber+.006*ridges
    }
    mix=clamp(mix);
    p.r=light*lerp(A[0],B[0],mix);p.g=light*lerp(A[1],B[1],mix);p.b=light*lerp(A[2],B[2],mix);
    p.a=p.ao=1;p.h=h;p.rough=clamp((recipe.roughness??rough)+grain);p.metal=recipe.metalness??metal;
    p.x=p.y=128;p.z=255
  }
}

// An exact box footprint for shrinking. Below one source texel this becomes
// bilinear sampling. The sampler interpolates unassociated alpha using coverage.
function picture(src,w,h,wrap){
  const {width:W,height:H,albedo:c,normal:n,orm:o,heightMap:z}=src;
  const dx=Math.max(1,W/w),dy=Math.max(1,H/h);
  if(W===w&&H===h&&wrap)return (p,u,v,i)=>{
    const k=4*i;
    p.r=linear[c[k]];p.g=linear[c[k+1]];p.b=linear[c[k+2]];p.a=c[k+3]/255;
    p.ao=o?o[k]/255:1;p.rough=o?o[k+1]/255:.56;p.metal=o?o[k+2]/255:0;
    p.x=n?n[k]:128;p.y=n?n[k+1]:128;p.z=n?n[k+2]:255;p.h=z?z[i]/255:0
  };
  return (p,u,v)=>{
    const x0=u*W-.5*dx,x1=x0+dx,y0=v*H-.5*dy,y1=y0+dy;
    let R=0,G=0,B=0,A=0,O=0,T=0,M=0,X=0,Y=0,Z=0,D=0;
    for(let j=Math.floor(y0);j<y1;j++){
      const row=(wrap?(j+H)%H:clamp(j,0,H-1))*W,wy=Math.min(y1,j+1)-Math.max(y0,j);
      for(let i=Math.floor(x0);i<x1;i++){
        const index=row+(wrap?(i+W)%W:clamp(i,0,W-1)),k=index*4;
        const weight=wy*(Math.min(x1,i+1)-Math.max(x0,i))*c[k+3]/255;
        R+=weight*linear[c[k]];G+=weight*linear[c[k+1]];B+=weight*linear[c[k+2]];A+=weight;
        if(o){O+=weight*o[k];T+=weight*o[k+1];M+=weight*o[k+2]}
        if(n){X+=weight*n[k];Y+=weight*n[k+1];Z+=weight*n[k+2]}
        if(z)D+=weight*z[index]
      }
    }
    const a=1/(A||1),scale=a/255;
    p.r=R*a;p.g=G*a;p.b=B*a;p.a=A/(dx*dy);
    p.ao=o?O*scale:1;p.rough=o?T*scale:.56;p.metal=o?M*scale:0;
    p.x=n?X*a:128;p.y=n?Y*a:128;p.z=n?Z*a:255;p.h=z?D*scale:0
  }
}

// Integral of a periodic bar. Exact fractional coverage keeps a seam thinner
// than one pixel visible, including when a pixel spans several whole repeats.
const integral=(x,d)=>Math.floor(x)*d+Math.min(fract(x),d);
function bar(q,step,d){
  if(d===0||d===1)return d;
  const a=q+.5*(d-step);return clamp((integral(a+step,d)-integral(a,d))/step)
}
function stencil(layer,w,h,seed){
  const k=layer.pattern,[U,V]=xy(layer.scale??(k==='flecks'?46:k==='scratches'?58:k==='wear'?6:4));
  const [ox,oy]=layer.offset??[0,0],dw=U/w,dh=V/h;
  const amount=layer.amount??({grid:.07,bricks:.05,wear:.18,scratches:.24,flecks:.38}[k]??.5);
  const key=layer.seed??seed;
  return (s,t)=>{
    const u=s-ox,v=t-oy,x=u*U,y=v*V;
    if(k==='stripes')return bar(x,dw,amount);
    if(k==='grid'||k==='checker'){
      const a=bar(x,dw,amount),b=bar(y,dh,amount);
      return a+b-(k==='grid'?1:2)*a*b
    }
    if(k==='bricks'){
      // Two offset courses each period. Clip the stagger at the mortar.
      const a=bar(y-.25,dh,(1-amount)*.5),b=bar(y-.75,dh,(1-amount)*.5);
      return clamp(1-a*(1-bar(x,dw,amount))-b*(1-bar(x+.5,dw,amount)))
    }
    if(k==='dots'||k==='flecks'){
      if(!amount)return 0;
      let a=fract(x)-.5,b=fract(y)-.5,r=amount*.5;
      if(k==='dots'&&(Math.min(dw,dh)>2*r||Math.max(dw,dh)>=1)){
        // An equal-area box preserves the ink of subpixel dots.
        const side=Math.sqrt(Math.PI)*r;
        return bar(x-.5,dw,side)*bar(y-.5,dh,side)
      }
      if(k==='flecks'){
        const i=Math.floor(fract(u)*U),j=Math.floor(fract(v)*V);
        a+=.48*(hash(i,j,key)-.5);b+=.48*(hash(i,j,key+1)-.5);
        r*=.13+.85*hash(i,j,key+2)**2
      }
      const d=Math.sqrt(a*a+b*b),aa=Math.max(dw,dh);
      return Math.min(1,2*r/aa)*clamp(.5+(r-d)/aa)
    }
    if(k==='scratches'){
      const count=Math.max(1,U>>3),px=fract(u)*count;
      const j=Math.floor(fract(v)*V),i=px|0;
      if(hash(i,j,key)>=amount)return 0;
      const along=fract(px)-.5,cut=hash(i,j,key+1)-.5;
      const across=fract(y)-.5-.46*cut-along*(hash(i,j,key+2)-.5);
      const f=1-smooth(.08,.47,Math.abs(along));
      return f*bar(across,dh,.05+.045*cut)
    }
    const a=noise(u,v,U,V,key);
    if(k==='noise')return clamp(a+amount*2-1);
    const b=noise(u,v,U*3,V*3,key+1),c=noise(u,v,U*11,V*11,key+2);
    const wear=.45*a+.32*b+.23*c;
    return smooth(.96,1.04,wear+.5+(amount-.5)*1.12)
  }
}
// A summed-area table makes arbitrary-sized, antialiased glyphs constant
// work per output pixel. The integral continues over every repeated tile.
function glyph(layer,w,h){
  const grid=layer.rows,H=grid.length,W=grid[0].length,stride=W+1;
  const sum=new Uint32Array(stride*(H+1));
  for(let y=0;y<H;y++){
    let row=0;
    for(let x=0;x<W;x++){
      const ch=grid[y][x],i=y*stride+x+1;
      row+=ch==='.'||ch===' '?0:ch>='0'&&ch<='9'?Number(ch):9;
      sum[i+stride]=sum[i]+row
    }
  }
  const [a,b]=xy(layer.size??1),[U,V]=xy(layer.repeat??1),[u,v]=layer.at??[.5,.5];
  const dx=U/w,dy=V/h,gain=a*b/(W*H*dx*dy*9),total=sum[H*stride+W];
  function area(s,t){
    const c=Math.floor(s),r=Math.floor(t);
    const x=clamp((s-c-.5)/a+.5)*W,y=clamp((t-r-.5)/b+.5)*H;
    const i=Math.min(x|0,W-1),j=Math.min(y|0,H-1)*stride;
    const f=x-i,g=y-j/stride,l=j+i;
    return c*r*total+c*lerp(sum[j+W],sum[j+W+stride],g)+r*lerp(sum[H*stride+i],sum[H*stride+i+1],f)+
      lerp(lerp(sum[l],sum[l+1],f),lerp(sum[l+stride],sum[l+stride+1],f),g)
  }
  return (s,t,i)=>{
    // Reduce in integer texels before division for identical repeated edges.
    const x=(i%w*U%w)/w-u+.5,y=((i/w|0)*V%h)/h-v+.5;
    const alpha=(area(x+dx,y+dy)-area(x,y+dy)-area(x+dx,y)+area(x,y))*gain;
    return clamp(Math.round(alpha*1e9)*1e-9)
  }
}
function overlay(layer,index,plan,seed){
  const {width:w,height:h}=plan.report;
  const col=layer.color?rgb(layer.color):null,src=plan.inputs.get(layer.source);
  const weight=layer.opacity??1;
  let coverage;
  const ink=src?pixel():null;
  if(src){
    const [u,v]=layer.at??[.5,.5],[a,b]=xy(layer.size??1);
    const [U,V]=xy(layer.repeat??1);
    const get=picture(src,Math.max(1,w*a/U),Math.max(1,h*b/V),a===1&&b===1&&u===.5&&v===.5&&U===1&&V===1);
    coverage=(s,t,i)=>{
      const x=center(s*U-u),y=center(t*V-v),c=bar(x,U/w,a)*bar(y,V/h,b);
      if(!c)return 0;
      get(ink,clamp(x/a+.5),clamp(y/b+.5),i);
      return c*ink.a*(layer.mask==='luma'?luma(ink):1)
    }
  }else coverage=layer.pattern==='stamp'?glyph(layer,w,h):stencil(layer,w,h,seed+707*(index+1));
  const apply=(p,s,t,i)=>{
    const m=coverage(s,t,i)*weight;
    if(!m)return;
    if(col||src){
      p.r=lerp(p.r,col?col[0]:ink.r,m);p.g=lerp(p.g,col?col[1]:ink.g,m);p.b=lerp(p.b,col?col[2]:ink.b,m)
    }
    if(src?.orm)p.ao=lerp(p.ao,ink.ao,m);
    if(src?.normal){
      p.x=lerp(p.x,ink.x,m);p.y=lerp(p.y,ink.y,m);p.z=lerp(p.z,ink.z,m)
    }
    p.rough=lerp(p.rough,layer.roughness??(src?.orm?ink.rough:p.rough),m);
    p.metal=lerp(p.metal,layer.metalness??(src?.orm?ink.metal:p.metal),m);
    p.h+=m*(layer.height??ink?.h??0)
  };
  if(src||layer.pattern==='stamp'){
    // A single, contained mark can reject samples outside its footprint.
    // Repeated and edge-crossing layers keep their exact periodic coverage.
    const [u,v]=layer.at??[.5,.5],[a,b]=xy(layer.size??1),[U,V]=xy(layer.repeat??1);
    if(U===1&&V===1&&a*b<.75&&u>=a/2&&u<=1-a/2&&v>=b/2&&v<=1-b/2){
      const dx=(a+1/w)*.5,dy=(b+1/h)*.5;
      return (p,s,t,i)=>{if(Math.abs(s-u)<=dx&&Math.abs(t-v)<=dy)apply(p,s,t,i)}
    }
  }
  return apply
}

const luma=p=>p.r*.2126+p.g*.7152+p.b*.0722;
// Keep the first two rows for the wrapped top edge. Rotate the next three
// so row y-1 can be shaded as soon as its lower neighbour arrives.
const depthRow=(y,w)=>(y<2?y:2+(y-2)%3)*w;
const ambientRow=(y,w)=>(y?1+(y-1)%2:0)*w;
function finishRow(y,{width:w,height:h,normal,orm},depth,ambient,relief,ao,preserve){
  // Texture rows run down the image. Positive normal Y points up the image.
  const kx=w*.025,ky=h*.025,row=depthRow(y,w),red=ambientRow(y,w);
  const prev=depthRow(y?y-1:h-1,w),next=depthRow(y+1<h?y+1:0,w);
  for(let x=0,k=y*w*4;x<w;x++,k+=4){
    let a=0,b=0;
    if(depth){
      const l=depth[row+(x?x-1:w-1)],r=depth[row+(x+1<w?x+1:0)];
      const u=depth[prev+x],d=depth[next+x];
      a=(l-r)*kx;b=(d-u)*ky;
      const cavity=clamp(((l+r+u+d)*.25-depth[row+x])*2.4*relief,0,.7);
      const base=ambient?ambient[red+x]:1;
      orm[k]=byte(1-ao*(1-base*(1-cavity)))
    }
    const nx=normal[k]-128,ny=normal[k+1]-128,nz=normal[k+2];
    if(!a&&!b){
      if(!nx&&!ny&&nz===255)continue;
      if(preserve&&normal[k]===preserve[k]&&normal[k+1]===preserve[k+1]&&nz===preserve[k+2])continue
    }
    const z=Math.max(1,nz-127.5),vx=(nx+a*z)*relief,vy=(ny+b*z)*relief;
    const inv=.5/Math.sqrt(vx*vx+vy*vy+z*z);
    normal[k]=byte(.5+vx*inv);normal[k+1]=byte(.5+vy*inv);normal[k+2]=byte(.5+z*inv)
  }
}

// No resampling, no height blend: preserve compressed normals byte for byte
// and skip floating point work on untouched channels.
function editPhoto(base,recipe,maps,tint,pivot){
  const {albedo,normal,orm}=maps;
  albedo.set(base.albedo);normal.set(base.normal);orm.set(base.orm);
  const {contrast=1,roughness,metalness,roughnessScale=1,ao=1}=recipe;
  for(let c=0;c<3;c++){
    if(contrast===1&&tint[c]===1)continue;
    const table=new Uint8Array(256);
    for(let i=0;i<256;i++)table[i]=encode(tint[c]*(pivot+contrast*linear[i]));
    for(let i=c;i<albedo.length;i+=4)albedo[i]=table[albedo[i]]
  }
  if(roughness!==undefined||metalness!==undefined||roughnessScale!==1||ao!==1){
    const metal=metalness===undefined?null:byte(metalness),red=new Uint8Array(256),green=new Uint8Array(256);
    for(let i=0;i<256;i++){
      red[i]=byte(1-ao*(1-i/255));green[i]=byte((roughness??i/255)*roughnessScale)
    }
    for(let i=0;i<orm.length;i+=4){
      orm[i]=red[orm[i]];orm[i+1]=green[orm[i+1]];
      if(metal!==null)orm[i+2]=metal
    }
  }
  return maps
}

function bake(recipe,plan){
  const {base,kind,report:{width:w,height:h}}=plan;
  const n=w*h,albedo=new Uint8Array(4*n),normal=new Uint8Array(4*n),orm=new Uint8Array(4*n);
  const {relief=1,ao=1,roughnessScale=1,exposure=0,saturation=1,contrast=1,heightFromColor=0}=recipe;
  const tint=rgb(recipe.tint??'#fff').map(v=>v*2**exposure),pivot=.18*(1-contrast);
  const maps={width:w,height:h,albedo,normal,orm};
  if(base?.orm&&base.normal&&base.width===w&&base.height===h&&!base.heightMap&&!heightFromColor&&
    saturation===1&&relief===1&&!plan.layers.length)return editPhoto(base,recipe,maps,tint,pivot);
  const get=base?picture(base,w,h,true):generator(kind,recipe,w,h);
  const effects=plan.layers.map((l,i)=>l.opacity!==0&&overlay(l,i,plan,recipe.seed??17)).filter(Boolean);
  const depth=relief>0&&(kind!=='solid'||base?.heightMap||heightFromColor||
    plan.layers.some(l=>l.opacity!==0&&(l.height||plan.inputs.get(l.source)?.heightMap)))?new Float32Array(w*Math.min(h,5)):null;
  const shade=depth||relief!==1||base?.normal&&(base.width!==w||base.height!==h)||
    plan.layers.some(l=>l.opacity!==0&&plan.inputs.get(l.source)?.normal);
  const preserve=relief===1&&base?.width===w&&base.height===h&&base.normal;
  // Only scanned AO needs carrying to the next row. Retain the filtered
  // value until cavity and strength are applied, then round exactly once.
  const ambient=depth&&(base?.orm||plan.layers.some(l=>l.opacity!==0&&plan.inputs.get(l.source)?.orm))?
    new Float64Array(w*Math.min(h,3)):null;
  const finish=y=>finishRow(y,maps,depth,ambient,relief,ao,preserve);
  const p=pixel();
  for(let y=0;y<h;y++){
    const v=(y+.5)/h,elevation=depthRow(y,w),red=ambientRow(y,w);
    for(let x=0;x<w;x++){
      const u=(x+.5)/w,i=x+y*w,k=4*i;
      get(p,u,v,i);
      if(base){p.rough=recipe.roughness??p.rough;p.metal=recipe.metalness??p.metal}
      const gray=luma(p);
      p.h+=gray*heightFromColor;
      p.r=tint[0]*(pivot+contrast*lerp(gray,p.r,saturation));
      p.g=tint[1]*(pivot+contrast*lerp(gray,p.g,saturation));
      p.b=tint[2]*(pivot+contrast*lerp(gray,p.b,saturation));
      for(let j=0;j<effects.length;j++)effects[j](p,u,v,i);
      albedo[k]=encode(p.r);albedo[k+1]=encode(p.g);albedo[k+2]=encode(p.b);albedo[k+3]=byte(p.a);
      if(depth){
        depth[elevation+x]=p.h;
        if(ambient)ambient[red+x]=p.ao
      }else orm[k]=byte(1-ao*(1-p.ao));
      normal[k]=Math.round(clamp(p.x,0,255));normal[k+1]=Math.round(clamp(p.y,0,255));normal[k+2]=Math.round(clamp(p.z,0,255));
      orm[k+1]=byte(p.rough*roughnessScale);orm[k+2]=byte(p.metal);
      normal[k+3]=orm[k+3]=255
    }
    if(depth){if(y>=2)finish(y-1)}
    else if(shade)finish(y)
  }
  if(depth){finish(0);if(h>1)finish(h-1)}
  return maps
}

export function composeSurface(recipe,options={}){return bake(recipe,prepare(recipe,options,true))}

// Encode RGBA8 without Canvas premultiplication or color conversion. A small
// stream of Sub-filtered rows limits scratch space for offline GLB export.
let crc;
async function png(data,w,h){
  if(typeof CompressionStream==='undefined'||typeof Response==='undefined')
    fail('images','PNG needs CompressionStream and Response. Pass images(encoder) instead','ENCODER');
  if(!crc){
    crc=new Uint32Array(256);
    for(let i=0;i<256;i++){
      let k=i;
      for(let j=0;j<8;j++)k=(k>>>1)^(k&1?0xedb88320:0);
      crc[i]=k
    }
  }
  let y=0;
  const stride=w*4,rows=Math.max(1,Math.floor(65536/(stride+1)));
  const filtered=new ReadableStream({pull(controller){
    const end=Math.min(h,y+rows),band=new Uint8Array((end-y)*(stride+1));
    let out=0;
    for(;y<end;y++){
      band[out++]=1;
      const start=stride*y;
      for(let k=0;k<stride;k++)band[out++]=data[start+k]-(k<4?0:data[start+k-4])
    }
    controller.enqueue(band);if(y>=h)controller.close()
  }});
  const payload=new Uint8Array(await new Response(filtered.pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const out=new Uint8Array(57+payload.length),view=new DataView(out.buffer);
  out.set([137,80,78,71,13,10,26,10]);view.setUint32(16,w);view.setUint32(20,h);out[24]=8;out[25]=6;
  out.set(payload,41);
  function chunk(start,type,length){
    view.setUint32(start,length);view.setUint32(start+4,type);
    let sum=-1;
    for(let p=start+4;p<start+8+length;p++)sum=crc[(sum^out[p])&255]^(sum>>>8);
    view.setUint32(start+8+length,~sum)
  }
  chunk(8,0x49484452,13);chunk(33,0x49444154,payload.length);chunk(out.length-12,0x49454e44,0);
  return out
}

export function makeSurface(recipe,options={}){
  const plan=prepare(recipe,options,true);
  return bind(bake(recipe,plan),plan.report,recipe.source??plan.kind,[...xy(recipe.repeat??1)],
    recipe.alphaTest??0,options.anisotropy??1)
}
// Do not retain source buffers in the closures of the finished handle.
function bind(pixels,report,label,repeat,alphaTest,anisotropy){
  const {width:w,height:h}=pixels,{bytes}=report;
  function texture(data,name){
    const t=dataMap(data,w,h,{anisotropy});
    t.name=label+' '+name;t.flipY=true;t.repeat.set(...repeat);
    if(name==='color')t.colorSpace=SRGBColorSpace;
    return t
  }
  const maps={color:texture(pixels.albedo,'color'),normal:texture(pixels.normal,'normal'),arm:texture(pixels.orm,'arm')};
  const material=new MeshStandardMaterial({
    map:maps.color,normalMap:maps.normal,aoMap:maps.arm,roughnessMap:maps.arm,metalnessMap:maps.arm,
    roughness:1,metalness:1,alphaTest
  });
  let disposed=false;
  function active(){if(disposed)fail('surface','already disposed','DISPOSED')}
  return {
    material,maps,pixels,bytes,
    report(){return {...report,sources:[...report.sources]}},
    // Salt ShaderMaterial for runtime effects. Ownership stays with the caller.
    surface(light,{uniforms={},fragmentHeader='',coat='',...settings}={}){
      active();
      return light.surface({tile:repeat,alphaTest,roughness:1,metalness:1,...settings,map:maps.color,normalMap:maps.normal,
        uniforms:{...uniforms,recipeARM:{value:maps.arm}},
        fragmentHeader:'uniform sampler2D recipeARM;\n'+fragmentHeader,
        coat:'{vec3 v=texture2D(recipeARM,uv0).rgb;ao*=v.r;rough*=v.g;metal*=v.b;}\n'+coat})
    },
    async images(encoder=png){
      active();
      if(typeof encoder!=='function')fail('images','expected an encoder function','ENCODER');
      const files=new Map();
      for(const [name,map] of Object.entries(maps)){
        const encoded=await encoder(map.image.data,w,h,name);active();
        if(!(encoded instanceof Uint8Array)||!encoded.length)fail('images.'+name,'expected encoded Uint8Array','ENCODER');
        files.set(map,encoded)
      }
      return files
    },
    dispose(){
      if(disposed)return;disposed=true;
      material.dispose();for(const t of Object.values(maps))t.dispose()
    }
  }
}

// MaterialLibrary preflips decoded pixels and sets flipY=false. Restore file
// order on extraction. Generated DataTextures are already in top-left order.
export function surfacePixels(maps){
  const w=maps?.color?.image?.width,h=maps?.color?.image?.height;
  check(w,side,'maps.color.image.width');check(h,side,'maps.color.image.height');
  function read(name){
    const tex=maps[name],image=tex?.image,path='maps.'+name;
    if(!tex?.isTexture||!image)fail(path,'expected a decoded texture','PIXELS');
    check(image.width,side,path+'.image.width');check(image.height,side,path+'.image.height');
    if(image.data){
      if(image.width!==w||image.height!==h||image.data.length!==w*h*4||
        !(image.data instanceof Uint8Array||image.data instanceof Uint8ClampedArray))
        fail(path+'.image.data','expected same-size RGBA8','PIXELS');
      const out=new Uint8Array(w*h*4);
      if(tex.flipY)out.set(image.data);
      else for(let y=0;y<h;y++)out.set(image.data.subarray(4*w*y,4*w*(y+1)),4*w*(h-1-y));
      return out
    }
    const canvas=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(w,h):globalThis.document?.createElement('canvas');
    if(!canvas)fail(path,'pass decoded RGBA8 outside a browser','PIXELS');
    try{
      canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      if(!ctx)fail(path,'unavailable 2D context','PIXELS');
      if(!tex.flipY)ctx.setTransform(1,0,0,-1,0,h);
      ctx.drawImage(image,0,0,w,h);
      const data=ctx.getImageData(0,0,w,h).data;
      return new Uint8Array(data.buffer,data.byteOffset,data.byteLength)
    }finally{canvas.width=canvas.height=0}
  }
  return {width:w,height:h,albedo:read('color'),normal:read('normal'),orm:read('arm')}
}
