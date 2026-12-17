import {Vector2,Vector4} from 'three';
import {clamp} from './math.js';
import {StripMask} from './strip-mask.js';

// Work in integer cells so a source on a grid line cannot hit the same
// cell twice. Renormalize a clipped footprint to retain the whole volume.
export function pourRunoff(field,x,z,volume,radius=1,profile='soft'){
  const at=field.index(x,z);
  if(at<0||!Number.isFinite(volume)||volume<0||volume>1e15||!Number.isInteger(radius)||radius<0||radius>128||
     profile!=='soft'&&profile!=='disk')throw RangeError('Bad runoff source or footprint');
  if(!volume)return;
  const {width:w,height:h,cellSize:cell}=field,a=at%w,b=Math.floor(at/w);
  const x0=Math.max(-a,-radius),x1=Math.min(w-1-a,radius),z0=Math.max(-b,-radius),z1=Math.min(h-1-b,radius);
  let total=0;
  for(let pass=0;pass<2;pass++)for(let i=x0;i<=x1;i++)for(let j=z0;j<=z1;j++){
    const weight=profile==='soft'?(radius+1-Math.abs(i))*(radius+1-Math.abs(j)):+(i*i+j*j<=radius*(radius+.5));
    if(!pass)total+=weight;
    else if(weight)field.pour(field.x+(a+i+.5)*cell,field.z+(b+j+.5)*cell,volume*weight/total)
  }
}

const header=`
  uniform sampler2D saltFilmMap;
  uniform vec4 saltFilmArea;
  uniform vec2 saltFilmWet;
`;
// Two offset phases keep tiny glints moving along local downhill flux
// without discontinuities at the wrapping point. Retained water is still.
const film=`
  float saltFilmPool=0.,saltFilmFlow=0.;
  if(saltFilmWet.x>0.){
    vec2 uv=(P.xz-saltFilmArea.xy)*saltFilmArea.zw;
    float border=max(abs(.5-uv.x),abs(.5-uv.y));
    if(border<.5){
      vec4 basin=texture2D(saltFilmMap,uv);
      float mask=saltFilmWet.x*(1.-smoothstep(.39,.5,border));
      vec2 velocity=basin.gb*2.-1.;
      vec2 drift=velocity*.036;
      float levelY=saltFilmWet.y+(basin.a*255.-128.)*.001;
      float relief=smoothstep(-.0014,.0028,levelY-P.y);
      float film=smoothstep(.094,.41,basin.r);
      float speed=smoothstep(.32,.79,length(velocity));
      float age=fract(.97*saltTime);
      float a=noiseAt(P.xz*.164-drift*age);
      float b=noiseAt(P.xz*.164-drift*fract(age+.5));
      float splash=mix(a,b,abs(2.*age-1.));
      saltFilmFlow=mask*speed*(.32+.68*relief)*smoothstep(.44,.84,splash);
      saltFilmPool=mask*film*relief;
      vec3 level=normalize(vec3(drift.x,1.,drift.y));
      N=normalize(mix(N,level,.82*saltFilmPool));
      base*=1.-.39*saltFilmPool;
      rough=mix(rough,.17,.89*saltFilmPool);
    }
  }
`;
const sheen=`
  color=mix(color,color*.71+skyColor(R)*(.113+.22*pow5(1.-nv)),saltFilmPool);
  color+=saltHorizon*.092*saltFilmFlow;
`;

// Add shallow puddles to an existing Lighting surface, without another
// mesh or a second set of runoff elevations unless the bed can deform.
export class RunoffFilm{
  constructor(field,{trails=null,interval=.061,rainRate=.0000139,dryRate=.0000024,infiltration=.0000008,
    maxDepth=.002,flowScale=9.4e-6,level=0,maxTexture=2048,name='Runoff film'}={}){
    const {width:w,height:h,x,z,cellSize:cell}=field;
    if(!field.terrain||typeof field.step!=='function'||trails&&typeof trails.applyToRunoff!=='function')
      throw TypeError('Expected a runoff field and optional trails');
    if(![interval,rainRate,dryRate,infiltration,maxDepth,flowScale].every(n=>Number.isFinite(n)&&n>=0)||
       !maxDepth||!flowScale||Math.max(rainRate,dryRate,infiltration)>1e6||interval>86400||!Number.isFinite(level)||w>maxTexture||h>maxTexture)
      throw RangeError('Invalid film cadence, rates, depth, flow or texture range');
    const mask=this._mask=new StripMask({width:w,height:h,channels:4,maxTexture,name});
    this.field=field;this.texture=mask.texture;this._trails=trails;
    this._rest=trails?field.terrain.slice():null;
    this._interval=interval;this._rain=rainRate;this._dry=dryRate;this._soil=infiltration;
    this._depth=maxDepth;this._flow=flowScale;
    this._wet=new Vector2(0,level);
    this._uniforms={saltFilmMap:{value:this.texture},saltFilmArea:{value:new Vector4(x,z,1/(w*cell),1/(h*cell))},
      saltFilmWet:{value:this._wet}};
    this.active=false;
    this._elapsed=this._input=this._held=this._peak=this._flowing=this._uploads=this._changes=0;
    this._revision=field.rainfall||field.added||field.depth.some(d=>d>0)?-1:field.revision
  }
  surface(options={}){
    return {...options,uniforms:{...options.uniforms,...this._uniforms},
      fragmentHeader:(options.fragmentHeader||'')+header,paint:(options.paint||'')+film,shade:(options.shade||'')+sheen}
  }
  _bed(){
    const t=this._trails;
    if(!t)return;
    const erosion=t.uniforms.saltErosion.value;
    if(this._erosion===erosion&&this._version===t.texture.version)return;
    this._changes+=t.applyToRunoff(this.field,this._rest);
    this._version=t.texture.version;this._erosion=erosion
  }
  _publish(substep=0){
    const {depth,flowX:u,flowZ:v,width:w,area,terrain}=this.field,pixels=this._mask.data;
    let peak=0,held=0,flowing=0,changed=false;
    for(let i=0,k=0;i<depth.length;i++,k+=4){
      const d=depth[i],qx=substep?u[i]+(i%w?u[i-1]:0):0,qz=substep?v[i]+(i>=w?v[i-w]:0):0;
      const flux=Math.abs(qx)+Math.abs(qz);
      held+=d;peak=Math.max(peak,d);
      // Count each interface once. Flow is depth exchanged per substep.
      flowing+=Math.abs(u[i])+Math.abs(v[i]);
      const scale=127/(flux+this._flow);
      const r=Math.round(255*Math.sqrt(Math.min(1,d/this._depth)));
      const g=Math.round(128+qx*scale),b=Math.round(128+qz*scale);
      const a=clamp(Math.round(128+1000*(terrain[i]+d-this._wet.y)),0,255);
      if(r===pixels[k]&&g===pixels[k+1]&&b===pixels[k+2]&&a===pixels[k+3])continue;
      changed=true;pixels[k]=r;pixels[k+1]=g;pixels[k+2]=b;pixels[k+3]=a
    }
    this._held=held*area;this._peak=peak;this._flowing=substep?flowing*area/substep:0;
    this._revision=this.field.revision;
    if(changed){this._mask.invalidate();this._uploads++}
  }
  activate(){
    if(this._mask.disposed)return;
    this.active=true;
    if(this._revision!==this.field.revision){this._bed();this._publish();this._wet.x=+(this._held>1e-11)}
  }
  pour(x,z,volume){
    if(this._mask.disposed)return;
    pourRunoff(this.field,x,z,volume);this.activate()
  }
  update(dt,{rain=0,cover=0}={}){
    if(!this.active)return;
    if(!(Number.isFinite(dt+rain+cover)&&dt>=0&&dt+this._elapsed<=86400&&rain>=0&&rain<=1&&cover>=0&&cover<=1))
      throw RangeError('Expected finite runoff time and rain and cover fractions');
    const field=this.field;
    // A paused bed can move while the water columns keep their volumes.
    if(!dt&&this._held)this._bed();
    if(this._revision!==field.revision)this._publish();
    let wetBed=this._held||rain||this._input;
    if(!wetBed&&dt)for(const c of field.catchments)if(c.basin.volume){wetBed=true;break}
    if(dt&&wetBed){
      this._elapsed+=dt;this._input+=dt*rain;
      if(this._elapsed>=this._interval){
        this._bed();
        const wet=clamp(this._input/this._elapsed);
        const steps=field.step(this._elapsed,this._rain*wet,this._dry*(1-wet),this._soil);
        if(this._revision!==field.revision)this._publish(steps?this._elapsed/steps:0);
        this._elapsed=this._input=0
      }
    }
    this._wet.x=this._held>1e-11?1-cover:0
  }
  report(){
    return {active:this.active,uploads:this._uploads,changes:this._changes,held:this._held,peak:this._peak,
      flowing:this._flowing,bytes:this.field.bytes+this._mask.data.byteLength+(this._rest?.byteLength||0)+
        (this._trails?.runoffBytes||0),seconds:this.field.seconds,balance:this.field.balance()}
  }
  dispose(){this.active=false;this._mask.dispose()}
}
