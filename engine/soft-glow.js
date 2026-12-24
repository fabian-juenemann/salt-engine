import {LinearFilter,Mesh,PlaneGeometry,ShaderMaterial,WebGLRenderTarget} from 'three';
import {compileForTarget} from './context.js';

// Filter in source texels. Adjacent texels have nonnegative weights, so a
// single bilinear read can evaluate each 2x2 group. A trapezoidal basis
// distributes a subpixel emitter over adjacent cells as the camera moves.
const extract=`void main(){
  const int pairs=4;
  vec2 center=vUV/pixel;
  vec2 stepSize=max(vec2(1.),vec2(dFdx(vUV.x),dFdy(vUV.y))/pixel);
  vec2 radius=min(vec2(float(pairs)),stepSize);
  vec2 rise=1./max(vec2(.001),2.*radius-stepSize);
  vec2 first=floor(center-.5-radius)+1.5;
  vec4 taps[pairs];
  vec2 norm=vec2(0.);
  for(int i=0;i<pairs;i++){
    vec2 p=first+float(i*2);
    vec2 lo=clamp((radius-abs(p-center))*rise,0.,1.);
    vec2 hi=clamp((radius-abs(p+1.-center))*rise,0.,1.);
    vec2 weight=lo+hi;
    taps[i]=vec4((p+hi/max(weight,vec2(.00001)))*pixel,weight);
    norm+=weight;
  }
  vec3 c=vec3(0.);
  for(int j=0;j<pairs;j++)for(int i=0;i<pairs;i++){
    c+=taps[i].z*taps[j].w*highlight(vec2(taps[i].x,taps[j].y));
  }
  gl_FragColor=vec4(c*(HDR_ENCODE/(norm.x*norm.y)),1.);
}`;
const reduce=`
varying vec2 vUV;
uniform sampler2D finer;
vec3 tap(vec2 p){return textureLod(finer,p,0.).rgb;}
void main(){
  vec2 texel=1./vec2(textureSize(finer,0));
#ifdef LEAN
  vec2 x=.75*texel,y=vec2(x.x,-x.y);
  vec3 c=tap(vUV+x)+tap(vUV-x);
  c+=tap(vUV+y)+tap(vUV-y);
  gl_FragColor=vec4(c*.25,1.);
#else
  // At a half-texel phase the two outer bilinear pairs and the centre
  // pair reproduce the normalized binomial [1,5,10,10,5,1] in each axis.
  vec2 x=vec2(texel.x*(5./3.),0.),y=vec2(0.,texel.y*(5./3.));
  vec3 c=tap(vUV);
  vec3 a=tap(vUV+x)+tap(vUV-x);
  a+=tap(vUV+y)+tap(vUV-y);
  vec3 b=tap(vUV+x+y)+tap(vUV-x-y);
  b+=tap(vUV+x-y)+tap(vUV-x+y);
  gl_FragColor=vec4((100.*c+30.*a+9.*b)/256.,1.);
#endif
}`;
const mix=`
varying vec2 vUV;
uniform sampler2D band0,band1,band2,band3;
// Four bilinear lookups evaluate the positive cubic B-spline in two
// dimensions. Every band uses its own actual size, including odd targets.
vec3 band(sampler2D source){
  vec2 size=vec2(textureSize(source,0));
  vec2 p=vUV*size-.5;
  vec2 f=fract(p),z=1.-f;
  vec2 left=z*z*z/6.,right=f*f*f/6.;
  vec2 w=left+(4.+f*f*(3.*f-6.))/6.;
  vec2 base=floor(p)+.5;
  vec2 a=(base-left/w)/size,b=(base+1.+right/(1.-w))/size;
  vec3 hi=mix(texture2D(source,b).rgb,texture2D(source,vec2(a.x,b.y)).rgb,w.x);
  vec3 lo=mix(texture2D(source,vec2(b.x,a.y)).rgb,texture2D(source,a).rgb,w.x);
  return mix(hi,lo,w.y);
}
void main(){
#ifdef LEAN
  vec3 c=.41*band(band0)+.36*band(band1)+.23*band(band3);
#else
  vec3 c=.40*band(band0)+.31*band(band1)+.13*band(band2)+.16*band(band3);
#endif
  gl_FragColor=vec4(c,1.);
}`;

const merged='vec3 halo=textureLod(highlights,uv,0.).rgb;';
function patch(lens,material,match,replacement){
  const found=material?.fragmentShader?.match(match);
  if(!found||found.length!==1||found[0]===replacement)throw TypeError('Expected an unmodified Salt highlight kernel');
  return reverse=>{
    const [from,to]=reverse?[replacement,found[0]]:[found[0],replacement];
    const before=material.fragmentShader;
    material.fragmentShader=before.replace(from,to);material.needsUpdate=true;
    lens._edited?.(before,material.fragmentShader)
  }
}
function target(lens,i){
  const {type,format}=lens.halo.texture;
  const t=new WebGLRenderTarget(1,1,{depthBuffer:false,stencilBuffer:false,type,format,
    minFilter:LinearFilter,magFilter:LinearFilter,generateMipmaps:false});
  t.texture.name='Salt soft glow '+i;
  return t
}
function kernel(lens,name,fragmentShader,uniforms,lean){
  return new ShaderMaterial({name,vertexShader:lens.glint.vertexShader,fragmentShader,uniforms,
    defines:lean?{LEAN:1}:{},depthTest:false,depthWrite:false,toneMapped:false})
}
const installed=new WeakSet();
export class SoftGlow{
  constructor({lean=false}={}){
    if(typeof lean!=='boolean')throw TypeError('Expected a boolean lean profile');
    this._lean=lean
  }
  get lean(){return this._lean}
  get bytes(){return this._state?.bytes??0}
  attach(lens){
    if(this._state?.lens===lens&&lens)return this;
    if(this._state)throw Error('Detach soft glow before switching cameras');
    if(!lens?.glint||!lens.final||!lens.main||!lens.halo?.texture||typeof lens._screen!=='function'||typeof lens.warmup!=='function')
      throw TypeError('Expected a Salt LensPass created with a numeric bloom setting');
    if(installed.has(lens))throw Error('Soft glow already attached');
    // With no atmosphere an 8-bit scene already fits the highlights image.
    // Keep its full range. Store the reconstructed LDR image in square-root
    // space for dark gradients and undo that transform in the display pass.
    const unpack=!lens.hdr&&!lens.air;
    const source=unpack?extract.replace('HDR_ENCODE','1.'):extract;
    const read=lens.hdr?merged:merged+(unpack?'halo*=halo*HDR_ENCODE;':'halo*=halo;');
    const changes=[patch(lens,lens.glint,/void main\(\)\{\s*vec2 s=pixel\*2\.;[^}]*\}/g,source)];
    // photoFinal (the linear photo pass of a photographic output) reads the same glow.
    for(const m of [lens.final,lens.standardFinal,lens.photoFinal])if(m){
      if(m.uniforms?.highlights?.value!==lens.halo.texture)throw TypeError('Missing Salt highlights');
      changes.push(patch(lens,m,/vec3 halo=\.38\*textureLod\(highlights,[^;]+;/g,read))
    }
    const chain=[lens.halo,...Array.from({length:4},(_,i)=>target(lens,i))];
    const mip=lens.halo.texture.mipmapsAutoUpdate;
    const input={value:chain[0].texture},bands={};
    for(let i=0;i<4;i++)bands['band'+i]={value:chain[i+1].texture};
    const down=kernel(lens,'Salt glow reduction',reduce,{finer:input},this.lean);
    const compose=lens.hdr?mix:mix.replace('vec4(c,1.)','vec4(sqrt(c),1.)');
    const blend=kernel(lens,'Salt glow reconstruction',compose,bands,this.lean);
    const state={lens,bytes:0};
    const fit=()=>{
      let {width:w,height:h}=lens.main,pixels=0;
      state.w=w;state.h=h;
      // Preserve exact 2:1 phases all the way down on odd and portrait
      // screens. Reuse the borrowed target for extraction and reconstruction.
      const short=Math.min(w,h);
      // Fit the long side to the same pixel pitch as the short side.
      const ideal=this.lean?84:80,limit=ideal+6;
      const pitch=Math.max(64,Math.min(limit,short/Math.max(1,Math.round(short/ideal))));
      w=16*Math.max(Math.ceil(w/limit),Math.round(w/pitch));
      h=16*Math.max(Math.ceil(h/limit),Math.round(h/pitch));
      for(const image of chain){
        image.setSize(w,h);
        if(image!==lens.halo)pixels+=w*h;
        w=Math.max(1,Math.round(w*.5));h=Math.max(1,Math.round(h*.5))
      }
      state.bytes=pixels*(lens.hdr&&!lens.packed?8:4)
    };
    const screen=lens._screen,warm=lens.warmup,local=Object.hasOwn(lens,'warmup');
    const run=(material,out)=>{
      if(material!==lens.glint||out!==lens.halo)return screen(material,out);
      if(state.w!==lens.main.width||state.h!==lens.main.height||
        out.width!==chain[1].width*2||out.height!==chain[1].height*2)fit();
      screen(material,chain[0]);
      for(let i=1;i<chain.length;i++){
        input.value=chain[i-1].texture;screen(down,chain[i])
      }
      screen(blend,out)
    };
    const prepare=async (stage,opts)=>{
      const g=new PlaneGeometry(2,2).deleteAttribute('normal');
      try{
        await Promise.all([warm.call(lens,stage,opts),
          compileForTarget(stage.renderer,new Mesh(g,[down,blend]),stage.camera,undefined,lens.main)])
      }finally{g.dispose()}
    };
    const clean=()=>this.detach();
    state.release=()=>{
      installed.delete(lens);
      lens.glint.removeEventListener('dispose',clean);
      if(lens._screen===run)lens._screen=screen;
      if(lens.warmup===prepare){if(local)lens.warmup=warm;else delete lens.warmup}
      for(const change of changes)change(true);
      lens.halo.texture.mipmapsAutoUpdate=mip;
      lens.halo.setSize(Math.max(1,Math.round(lens.main.width/5)),Math.max(1,Math.round(lens.main.height/5)));
      for(let i=1;i<chain.length;i++)chain[i].dispose();
      down.dispose();blend.dispose()
    };
    // With a meter the threshold acts on the fully exposed light (GLOW_METERED in the glint shader).
    // The glint gets its own defines object for that, so the shared lens defines stay untouched. Detach
    // removes only GLOW_METERED: defines added meanwhile (an aerial sky) stay.
    if(lens.autoExposure){lens.glint.defines={...lens.glint.defines,GLOW_METERED:1};lens.glint.needsUpdate=true}
    changes.push(reverse=>{
      const d=lens.glint.defines;
      if(reverse&&d&&'GLOW_METERED' in d){delete d.GLOW_METERED;lens.glint.needsUpdate=true}
    });
    lens.halo.texture.mipmapsAutoUpdate=false;
    fit();this._state=state;installed.add(lens);
    for(const change of changes)change(false);
    lens._screen=run;lens.warmup=prepare;
    lens.glint.addEventListener('dispose',clean);
    return this
  }
  detach(){this._state?.release();this._state=null;return this}
  dispose(){this.detach()}
}
