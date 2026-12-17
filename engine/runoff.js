// Water in m^3, surface areas in m^2 and fluxes in m/s. A wet surface can
// retain a film at rest. Its mobile surplus drains exponentially. Fractional
// drops remain at the tip and participate in evaporation on subsequent ticks.
function positive(x){return Number.isFinite(x)&&x>=0}
export class Reservoir{
  constructor({area=1,capacity=.00012*area,delay=.16,drip=0}={}){
    if(!positive(area)||!positive(capacity)||!positive(delay)||!positive(drip))throw RangeError('Bad catchment');
    this.area=area;this.capacity=capacity;this.delay=delay;this.drip=drip;this.reset()
  }
  reset(volume=0){
    if(!positive(volume))throw RangeError('Bad initial volume');
    this.volume=volume;this.tip=0;this.evaporated=0;this.outflow=0;this.input=volume;return this
  }
  get fill(){return this.capacity>0?Math.min(1,this.volume/this.capacity):Number(this.volume>0)}
  get stored(){return Math.min(this.capacity,this.volume)}
  step(dt,rain,evaporation=0,additionalVolume=0){
    if(!positive(dt)||!positive(rain)||!positive(evaporation)||!positive(additionalVolume))throw RangeError('Bad water flux');
    const a=dt*this.area,inflow=a*rain+additionalVolume,start=this.volume;
    const wet=start+inflow,lost=Math.min(wet,evaporation*a);
    if(!Number.isFinite(wet+lost))throw RangeError('Water flux overflow');
    let volume=wet-lost;
    this.input+=inflow;this.evaporated+=lost;
    const overflow=Math.max(0,volume-this.capacity);
    let tip=Math.min(overflow,this.tip);
    if(dt>0&&overflow>tip){
      const free=overflow-tip;
      const drain=this.delay===0?1:-Math.expm1(-dt/this.delay);
      tip+=free*drain
    }
    const emitted=this.drip?Math.min(tip,Math.floor(tip/this.drip)*this.drip):tip;
    this.volume=volume-emitted;this.tip=tip-emitted;this.outflow+=emitted;
    return emitted
  }
}

// A square finite-volume grid in the XZ plane. Rain and sinks are m/s,
// injected volume is m^3, heights and cell pitch are metres. A closed
// boundary prevents accidental water loss. Drains are explicit sinks.
// Adapted from Concord Consortium's MIT flooding-model updateFlux and
// updateWaterDepth (NOTICE.txt). Each edge is shared by two columns.
// We replace inertial pipes with stable downhill relaxation. The four
// outgoing fluxes share one limit. A column updates only after all
// four surrounding edges have their final values.
const validInt=x=>Number.isSafeInteger(x)&&x>0;
function rates(x,n){
  if(positive(x)&&x<=1e6)return false;
  if(!x||x.length!==n)throw RangeError('Bad water rate');
  for(let i=0;i<n;i++)if(!positive(x[i])||x[i]>1e6)throw RangeError('Bad water rate');
  return true
}
function floorField(terrain,n){
  const z=new Float64Array(n);
  if(terrain!==undefined){
    if(terrain.length!==n)throw RangeError('Bad terrain size');
    for(let i=0;i<n;i++){
      const v=terrain[i];
      if(!Number.isFinite(v)||Math.abs(v)>1e8)throw RangeError('Bad elevation');
      z[i]=v
    }
  }
  return z
}
export class RunoffField{
  constructor({width,height,cellSize=.125,origin=[0,0],terrain,diffusion=5,velocity=2,damping=.92,maxSteps=12}={}){
    const n=width*height;
    if(!validInt(width)||!validInt(height)||n>4194304||
      !(cellSize>=.0001&&cellSize<=1e5)||!Number.isFinite(origin[0])||!Number.isFinite(origin[1])||
      !positive(diffusion)||!positive(velocity)||!positive(damping)||damping>1||
      !validInt(maxSteps)||maxSteps>4096)throw RangeError('Bad runoff grid');
    this.width=width;this.height=height;this.cellSize=cellSize;this.area=cellSize*cellSize;
    this.x=origin[0];this.z=origin[1];this.diffusion=diffusion;this.velocity=velocity;
    this.damping=damping;this.maxSteps=maxSteps;
    this.terrain=floorField(terrain,n);
    this.depth=new Float64Array(n);
    this.flowX=new Float64Array(n);this.flowZ=new Float64Array(n);
    this._sky=null;
    this.catchments=[];this.drains=[];
    this.reset()
  }
  get bytes(){
    let n=this.depth.byteLength*4+(this._sky?.byteLength||0);
    for(const c of this.catchments)n+=c.indices.byteLength+c.weights.byteLength;
    return n
  }
  /** Fraction of vertical rain left after overlapping roofs and leaves. */
  skyAt(i){
    if(!Number.isInteger(i)||i<0||i>=this.depth.length)throw RangeError('Bad runoff cell');
    return this._sky?this._sky[i]:1
  }
  // Returns -1 for a point outside the half-open cell domain.
  index(x,z){
    const col=Math.floor((x-this.x)/this.cellSize),row=Math.floor((z-this.z)/this.cellSize);
    return col>=0&&row>=0&&col<this.width&&row<this.height?col+row*this.width:-1
  }
  _at(x,z){
    const i=this.index(x,z);
    if(i<0)throw RangeError('Point outside runoff field');
    return i
  }
  // Register projected footprints from highest to lowest. Allocate
  // fractional coverage from the still exposed part of each cell.
  catchment({bounds,cover=1,outlet,film=.00012,delay=.16,drip=0}={}){
    const [x0,z0,x1,z1]=bounds??[];
    if(![x0,z0,x1,z1].every(Number.isFinite)||x0>=x1||z0>=z1||!positive(cover)||cover>1||
       !positive(film)||!positive(delay)||!positive(drip))throw RangeError('Bad catchment footprint');
    const target=this._at(outlet?.[0],outlet?.[1]),s=this.cellSize;
    const ids=[],weights=[];let area=0;
    for(let j=Math.max(0,Math.floor((z0-this.z)/s));j<this.height&&this.z+s*j<z1;j++){
      const z=this.z+s*j,h=Math.min(z1,z+s)-Math.max(z0,z);
      for(let i=Math.max(0,Math.floor((x0-this.x)/s));i<this.width&&this.x+s*i<x1;i++){
        const x=this.x+s*i,k=i+this.width*j;
        const exposed=this._sky?this._sky[k]:1;
        const f=Math.min(exposed,Math.max(0,(Math.min(x1,x+s)-Math.max(x0,x))*h*cover/this.area));
        if(f>1e-12){ids.push(k);weights.push(f);area+=f*this.area}
      }
    }
    const basin=new Reservoir({area,delay,drip,capacity:film*area});
    const c={basin,indices:Uint32Array.from(ids),weights:Float64Array.from(weights),target,last:0};
    if(area){
      this._sky??=new Float64Array(this.depth.length).fill(1);
      for(let j=0;j<ids.length;j++)this._sky[ids[j]]-=weights[j]
    }
    this.catchments.push(c);this.revision++;return c
  }
  drain(x,z,rate,lip=0){
    if(!positive(rate)||!positive(lip))throw RangeError('Bad drain');
    const d={index:this._at(x,z),rate,lip,last:0};
    this.drains.push(d);this.active=true;return d
  }
  reset(){
    this.depth.fill(0);this.flowX.fill(0);this.flowZ.fill(0);
    for(const c of this.catchments){c.basin.reset();c.last=0}
    for(const d of this.drains)d.last=0;
    this.rainfall=this.added=this.drained=this.evaporated=this.infiltrated=this.seconds=this.substeps=0;
    this.active=false;this.revision=(this.revision||0)+1;return this
  }
  pour(x,z,volume){
    if(!positive(volume)||volume>1e15)throw RangeError('Bad inflow');
    const k=this._at(x,z);
    this.depth[k]+=volume/this.area;this.added+=volume;
    if(volume)this.invalidate();
    return this
  }
  invalidate(){this.active=true;this.revision++;return this}
  balance(){
    let stored=0,reserve=0;
    for(let i=0;i<this.depth.length;i++)stored+=this.depth[i];
    stored*=this.area;
    for(const c of this.catchments)reserve+=c.basin.volume;
    const {rainfall,added,drained,evaporated,infiltrated}=this;
    const error=rainfall+added-stored-reserve-drained-evaporated-infiltrated;
    return {rainfall,added,stored,reserve,evaporated,infiltrated,drained,error}
  }
  _route(dt){
    const {width:w,depth:h,terrain:z,flowX:u,flowZ:v}=this,n=h.length;
    const mix=Math.min(.235,dt*this.diffusion);
    const rate=Math.min(1,dt*this.velocity/this.cellSize)*this.damping;
    // Each edge is scaled only by its upstream cell. Positive X/Z leave
    // this cell. Negative values wait for the cell to the right or below.
    // Thus negative left/up edges are still raw when computing the limit.
    let peak=0;
    for(let j=0;j<=n;j+=w){
      const last=Math.min(n,j+w)-1;
      let left=0;
      for(let i=j;i<=last;i++){
        const H=h[i],p=z[i]+H;
        if(!H){
          // A dry donor sends zero. Preserve the sign of a negative edge.
          if(left<0)u[i-1]=-0;
          if(j&&v[i-w]<0)v[i-w]=-0;
          u[i]=left=i<last&&h[i+1]?Math.min(0,(p-z[i+1]-h[i+1])*mix):0;
          v[i]=i+w<n&&h[i+w]?Math.min(0,(p-z[i+w]-h[i+w])*mix):0;
          continue
        }
        let x=i<last?(p-z[i+1]-h[i+1])*mix:0;
        let y=i+w<n?(p-z[i+w]-h[i+w])*mix:0;
        const up=j?v[i-w]:0;
        const out=Math.max(0,x)+Math.max(0,y)+Math.max(0,-left)+Math.max(0,-up);
        const limit=H*rate;
        if(out>limit){
          const k=limit/out;
          if(x>=0)x*=k;
          if(y>=0)y*=k;
          if(left<0)u[i-1]=left*k;
          if(up<0)v[i-w]=up*k
        }
        u[i]=left=x;v[i]=y;
      }
      // All edges touching the preceding row are now final. No later
      // exchange reads those heights. The empty last pass flushes one row.
      if(!j)continue;
      let incoming=0;
      for(let i=j-w;i<j;i++){
        const delta=incoming+(j>w?v[i-w]:0)-u[i]-v[i];
        h[i]=Math.max(0,h[i]+delta);
        peak=Math.max(peak,Math.abs(delta));
        incoming=u[i]
      }
    }
    return peak
  }
  step(dt,rain=0,evaporation=0,infiltration=0){
    if(!positive(dt)||dt>86400)throw RangeError('Bad runoff time step');
    const {depth:h,area,catchments,drains,_sky:sky}=this,n=h.length;
    const R=rates(rain,n),E=rates(evaporation,n),F=rates(infiltration,n);
    if(dt===0)return 0;
    this.seconds+=dt;
    for(const c of catchments)c.last=0;
    for(const d of drains)d.last=0;
    if(!this.active&&rain===0&&evaporation===0&&infiltration===0)return 0;
    // Limit expensive spatial propagation for large time skips. Rain,
    // reservoir discharge and sinks still account for the entire duration.
    const count=Math.max(1,Math.min(this.maxSteps,Math.ceil(dt*Math.max(this.diffusion/.235,this.velocity/this.cellSize))));
    const t=dt/count;this.substeps+=count;
    let peak=0,unsettled=false;
    for(let sub=0;sub<count;sub++){
      let total=0,lost=0,soil=0;
      for(let i=0;i<n;i++){
        const a=(R?rain[i]:rain)*t;
        total+=a;h[i]+=sky?a*sky[i]:a
      }
      this.rainfall+=total*area;
      for(const c of catchments){
        const {basin,indices,weights}=c;
        if(!basin.area)continue;
        let r=rain,e=evaporation;
        if(R||E){
          let sr=0,se=0;
          for(let j=0;j<indices.length;j++){
            const k=indices[j],f=weights[j];
            if(R)sr+=f*rain[k];if(E)se+=f*evaporation[k]
          }
          if(R)r=sr*area/basin.area;if(E)e=se*area/basin.area
        }
        const before=basin.evaporated,vol=basin.step(t,r,e);
        h[c.target]+=vol/area;c.last+=vol;
        this.evaporated+=basin.evaporated-before;
        if(basin.volume>basin.capacity+basin.tip+1e-13)unsettled=true
      }
      for(const d of drains){
        const vol=Math.min(d.rate*t,Math.max(0,h[d.index]-d.lip)*area);
        h[d.index]=Math.max(0,h[d.index]-vol/area);d.last+=vol;
        this.drained+=vol;
        if(vol)unsettled=true
      }
      if(E||F||evaporation||infiltration){
        for(let i=0;i<n;i++)if(h[i]){
          const e=Math.min(h[i],t*(E?evaporation[i]:evaporation));
          const f=Math.min(h[i]-e,t*(F?infiltration[i]:infiltration));
          h[i]=h[i]-e-f;lost+=e;soil+=f
        }
        this.evaporated+=lost*area;this.infiltrated+=soil*area
      }
      peak=this._route(t)
    }
    this.active=peak>1e-11||unsettled;
    this.revision++;
    return count
  }
}
