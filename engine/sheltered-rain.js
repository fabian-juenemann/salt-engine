import {Texture,Vector4} from 'three';
import {Rain} from './rain.js';
import {SurfaceContacts} from './surface-contacts.js';

// Rain is display-referred: the tint and alpha were tuned for an sRGB canvas
// blend. In a linear target (any render target, above all the LensPass HDR
// beauty) the same alpha blends in linear light and the tint is exposed again,
// so thin streaks read as solid white bars. rainHdr.x marks a linear target:
// alpha moves to the linear blend of the canvas look (a^2.2 over dark ground)
// and rgb is divided by the exposure the lens applies later (y), times the
// metered gain when z>0. The canvas path keeps x=0 and its exact output.
// The meter sampler exists only with a bound metering lens (RAIN_METER), so
// rain without one keeps its texture units. The HDR output is clamped to 6e4
// (half float stays finite); a bad exposure (0, NaN) gives y=0, not Infinity.
const HDR_HEAD=`uniform vec4 rainHdr;
#ifdef RAIN_METER
uniform sampler2D rainMeter;
float rainEV(vec2 c){return (dot(c,vec2(65280.,255.))-32768.)/2048.;}
#endif
`;
const HDR_TAIL=`gl_FragColor.rgb*=lift;
  if(rainHdr.x>.5){
    gl_FragColor.a=gl_FragColor.a>0.?pow(gl_FragColor.a,2.2):0.;
    float metered=1.;
    #ifdef RAIN_METER
      if(rainHdr.z>.5)metered=exp2(rainEV(texelFetch(rainMeter,ivec2(0),0).rg));
    #endif
    gl_FragColor.rgb=min(gl_FragColor.rgb*(rainHdr.y/max(metered,1.e-4)),vec3(6.e4));
  }`;
const EMPTY=new Texture();
const NOOP=()=>{};

function distance(value){
  if(!Number.isFinite(value)||value<0)throw RangeError('Expected nonnegative rain clearance');
  return value
}

// One registration for a stationary sky mask, world-space samples and
// ripple events. Keep the existing instanced rain path and seed layout.
export class ShelteredRain extends Rain{
  constructor({exposure,resolution=[128,128],clearance=.25,min=[-8,-6],max=[8,10],lens=null,...options}={}){
    distance(clearance);
    if(typeof exposure!=='function'||!Array.isArray(resolution)||resolution.length!==2)
      throw TypeError('Expected exposure(x,z) and a [width,height] resolution');
    if(options.field!=null||options.depthScale)
      throw RangeError('ShelteredRain owns an R8 field. Use Rain for a separate water depth channel.');
    const contacts=new SurfaceContacts({min,max,width:resolution[0],height:resolution[1],mipmaps:false,
      exposure,name:'Rain exposure'});
    try{
      super({...options,min,max,field:contacts.texture})
    }catch(error){contacts.dispose();throw error}
    this.contacts=contacts;
    this.sample=contacts.sample.bind(contacts);
    const material=this.mesh.material;
    // Install once before compilation. Switching eye position only updates
    // this uniform. Rings and splashes retain their own distance tests.
    const gate='if(p.z>-.25)return;';
    if(!material.vertexShader.includes(gate)){
      this.dispose();throw Error('Missing near rain clip in Rain')
    }
    material.vertexShader='uniform float rainClearance;\n'+material.vertexShader.replace(gate,'if(p.z>-rainClearance)return;');
    this.uniforms.rainClearance={value:clearance};
    const tail='gl_FragColor.rgb*=lift;';
    if(!material.fragmentShader.includes(tail)){
      this.dispose();throw Error('Missing rain lift in Rain')
    }
    material.fragmentShader=HDR_HEAD+material.fragmentShader.replace(tail,HDR_TAIL);
    this.uniforms.rainHdr={value:new Vector4(0,1,0,0)};
    this.uniforms.rainMeter={value:EMPTY};
    this.lens=null;
    // A bad lens must not leak the mesh and the contact field.
    if(lens)try{this.bindLens(lens)}catch(error){this.dispose();throw error}
    // Decide per draw: the same rain may reach the canvas and a LensPass target.
    this.mesh.onBeforeRender=renderer=>this._hdr(renderer)
  }
  bindLens(lens){
    if(lens!=null&&(typeof lens!=='object'||typeof lens.exposure!=='number'))
      throw TypeError('Expected a LensPass with a numeric exposure');
    this.lens=lens??null;
    // One recompile when the meter appears or goes: bind before warmup.
    const m=this.mesh.material,d=m.defines??={},meter=!!this.lens?.autoExposure;
    if(meter!==!!d.RAIN_METER){if(meter)d.RAIN_METER=1;else delete d.RAIN_METER;m.needsUpdate=true}
    return this
  }
  _hdr(renderer){
    const h=this.uniforms.rainHdr.value,target=renderer.getRenderTarget(),lens=this.lens;
    if(target===null){h.x=0;h.y=1;h.z=0;this.uniforms.rainMeter.value=EMPTY;return}
    h.x=1;h.y=1;h.z=0;
    if(!lens){this.uniforms.rainMeter.value=EMPTY;return}
    // 0, negative or NaN exposure: no light rather than Infinity (0 * Inf = NaN in the lens).
    const exp=lens.exposure;
    h.y=Number.isFinite(exp)&&exp>1e-5?Math.min(1/exp,6e4):0;
    const meter=lens.autoExposure,ev=lens.uniforms?.exposureEV?.value;
    if(meter?.enabled&&ev&&this.mesh.material.defines?.RAIN_METER){this.uniforms.rainMeter.value=ev;h.z=1}
    else this.uniforms.rainMeter.value=EMPTY
  }
  get clearance(){return this.uniforms.rainClearance.value}
  set clearance(value){this.uniforms.rainClearance.value=distance(value)}
  update(dt,intensity,waves=null,pixels=1080,levelAt=this.sample){
    return super.update(dt,intensity,waves,pixels,levelAt)
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    this.mesh.onBeforeRender=NOOP;
    this.lens=null;
    if(this.uniforms.rainMeter)this.uniforms.rainMeter.value=EMPTY;
    try{super.dispose()}finally{this.contacts.dispose()}
  }
}
