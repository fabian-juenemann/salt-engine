import {clamp,lerp,random,smooth,TAU} from './math.js';

// Grid nodes hold eight floats in this order. The last four start each update
// as transmission factors and are resolved only after all shelters contribute.
const WX=0,WZ=1,CLOUD=2,SKY=3,RAIN=4,LEE=5,WAVE=6,DRY=7,STRIDE=8;
const finite=Number.isFinite;
const positive=n=>finite(n)&&n>0&&finite(1/n);
const fraction=n=>finite(n)&&n>=0&&n<=1;
const rate=n=>finite(n)&&n>=0;

function location(item,field){
  const yaw=item?.yaw??0;
  if(!finite(item?.x)||!finite(item.z)||!finite(yaw))throw RangeError('Bad front geometry');
  const x=item.x-field.minX,z=item.z-field.minZ;
  if(!finite(x)||!finite(z))throw RangeError('Front outside coordinate range');
  return {x,z,c:Math.cos(yaw),s:Math.sin(yaw)}
}
function cell(item,field,rng){
  const at=location(item,field),{radius,depth=radius,vx=0,vz=0,rain=1,cloud=1,gust=.3*rain}=item;
  if(!positive(radius)||!positive(depth)||!finite(vx)||!finite(vz)||
    !fraction(rain)||!fraction(cloud)||!fraction(gust))throw RangeError('Bad weather cell');
  const speed=Math.hypot(vx,vz),phase=rng()*TAU;
  return {...at,rain,cloud,gust,vx,vz,phase,ux:speed?vx/speed:0,uz:speed?vz/speed:0,
    rx:1/radius,rz:1/depth,ex:Math.hypot(radius*at.c,depth*at.s),ez:Math.hypot(radius*at.s,depth*at.c)}
}
function shelter(item,field){
  const at=location(item,field),{width,depth,height,porosity=0,roof=1-porosity}=item;
  if(!positive(width)||!positive(depth)||!positive(height)||!fraction(porosity)||!fraction(roof))
    throw RangeError('Bad weather shelter');
  const hx=width*.5,hz=depth*.5,c=Math.abs(at.c),s=Math.abs(at.s);
  // Project one sample footprint into the shelter's local axes. Coverage
  // near a roof edge varies smoothly even when the obstacle is subgrid.
  const du=c*field.stepX+s*field.stepZ,dv=s*field.stepX+c*field.stepZ;
  const reach=7*height,extent=Math.hypot(hx,hz)+reach+Math.max(du,dv);
  if(!finite(extent)||!positive(du)||!positive(dv))throw RangeError('Shelter outside coordinate range');
  const n=field.resolution-1;
  const roofRadius=Math.hypot(hx+.5*du,hz+.5*dv);
  const crossLimit=Math.max(roofRadius,Math.hypot(hx,hz)+.82*height);
  return {...at,hx,hz,height,roof,block:1-porosity,reach,du:1/du,dv:1/dv,
    roof2:roofRadius*roofRadius,cross2:crossLimit*crossLimit,
    maxU:Math.min(1,width/du),maxV:Math.min(1,depth/dv),
    left:Math.max(0,Math.ceil((at.x-extent)/field.stepX)),right:Math.min(n,Math.floor((at.x+extent)/field.stepX)),
    top:Math.max(0,Math.ceil((at.z-extent)/field.stepZ)),bottom:Math.min(n,Math.floor((at.z+extent)/field.stepZ))}
}

// A compact cloud deck encloses a smaller, seed-shaped rain core. Absolute
// world time lets replay, scrubbing and paused scenes all use the same path.
function paintCell(field,a,t,windX,windZ){
  const x=a.x+a.vx*t,z=a.z+a.vz*t,n=field.resolution,dx=field.stepX,dz=field.stepZ;
  const left=Math.max(0,Math.ceil((x-a.ex)/dx)),right=Math.min(n-1,Math.floor((x+a.ex)/dx));
  const top=Math.max(0,Math.ceil((z-a.ez)/dz)),bottom=Math.min(n-1,Math.floor((z+a.ez)/dz));
  if(left>right||top>bottom)return;
  const grid=field._grid,p=Math.sin(t*.21+a.phase),q=Math.cos(t*.17+a.phase);
  const gust=a.gust*(.86+.14*Math.sin(t*.81+a.phase));
  let ux=a.ux,uz=a.uz;
  if(!ux&&!uz){
    const speed=Math.sqrt(windX*windX+windZ*windZ);
    const blend=smooth(0,.15,speed),factor=speed?blend/speed:0;
    ux=(1-blend)*Math.cos(a.phase)+windX*factor;
    uz=(1-blend)*Math.sin(a.phase)+windZ*factor
  }
  for(let j=top;j<=bottom;j++){
    const zz=j*dz-z;
    for(let i=left,k=(j*n+left)*STRIDE;i<=right;i++,k+=STRIDE){
      const xx=i*dx-x,u=(xx*a.c-zz*a.s)*a.rx,v=(xx*a.s+zz*a.c)*a.rz;
      const r=u*u+v*v;
      if(r>=1)continue;
      const d=r*(1+(1-r)*(.42*(u*p+v*q)+.48*u*v*(p-q)));
      const deck=1-smooth(.10,1,d),core=1-smooth(.012,.56,d);
      grid[k+CLOUD]+=(1-grid[k+CLOUD])*a.cloud*deck;
      grid[k+SKY]+=(1-grid[k+SKY])*a.rain*core;
      const pulse=gust*deck,turn=.34*(u*q-v*p);
      grid[k+WX]+=pulse*(ux-uz*turn);
      grid[k+WZ]+=pulse*(uz+ux*turn)
    }
  }
}

// Directional wakes use the unoccluded local wind. Multiplying transmission
// keeps overlapping obstacles independent of insertion order up to rounding.
function paintShelter(field,a){
  const grid=field._grid,n=field.resolution,dx=field.stepX,dz=field.stepZ;
  for(let j=a.top;j<=a.bottom;j++){
    const zz=j*dz-a.z;
    for(let i=a.left,k=(j*n+a.left)*STRIDE;i<=a.right;i++,k+=STRIDE){
      const xx=i*dx-a.x,wx=grid[k+WX],wz=grid[k+WZ];
      // The wake cannot reach farther across the wind than the shelter
      // radius plus its maximum spread. Reject before rotating or normalizing.
      const speed2=wx*wx+wz*wz,cross=xx*wz-zz*wx;
      if(cross*cross>speed2*a.cross2)continue;
      const downstream=xx*wx+zz*wz;
      if((!speed2||!a.block)?xx*xx+zz*zz>a.roof2:
        downstream<0&&downstream*downstream>speed2*a.roof2)continue;
      const u=xx*a.c-zz*a.s,v=xx*a.s+zz*a.c;
      const du=Math.abs(u)-a.hx,dv=Math.abs(v)-a.hz;
      const cover=clamp(.5-du*a.du,0,a.maxU)*clamp(.5-dv*a.dv,0,a.maxV);
      let wake=0,slant=0,fetch=0;
      if(a.block&&cover<1){
        const bx=Math.sign(u)*Math.max(0,du),bz=Math.sign(v)*Math.max(0,dv);
        const length2=bx*bx+bz*bz;
        const ax=wx*a.c-wz*a.s,az=wx*a.s+wz*a.c;
        // A node straddling the downwind face includes both the roof and
        // the start of the wake. Use its outward normal at zero distance.
        const along=length2?bx*ax+bz*az:
          (du*a.du>=dv*a.dv?Math.sign(u)*ax:0)+(dv*a.dv>=du*a.du?Math.sign(v)*az:0);
        if(along>0&&length2<a.reach*a.reach){
          const distance=Math.sqrt(length2),speed=Math.sqrt(speed2);
          const across=Math.abs(cross)/speed;
          const half=(Math.abs(ax)*a.hz+Math.abs(az)*a.hx)/speed;
          const spread=.12*a.height+.1*distance;
          if(!cover&&across>=half+spread)continue;
          const side=1-smooth(half-Math.min(.6*half,spread),half+spread,across);
          const face=smooth(0,.35*(distance||1)*speed,along)*smooth(0,.06,speed);
          const shadow=face*side*half/(half+.12*distance);
          fetch=shadow*(1-smooth(0,a.reach,distance));
          wake=fetch*(.94-.4*distance/a.reach);
          const tilt=1.3*a.height*Math.min(1,speed);
          if(distance<tilt)slant=.84*shadow*(1-smooth(0,tilt,distance))
        }
      }
      if(!cover&&!fetch&&!slant)continue;
      const gap=(1-cover)*a.block;
      if(cover||slant)grid[k+RAIN]*=Math.max(0,1-cover*a.roof-gap*slant);
      grid[k+LEE]*=Math.max(0,1-cover*a.block-gap*wake);
      grid[k+WAVE]*=Math.max(0,1-cover*a.block-gap*fetch);
      if(cover)grid[k+DRY]*=1-cover*a.roof
    }
  }
}

function floatGrid(a,size){return (a instanceof Float32Array||a instanceof Float64Array)&&a.length===size}
function maxValue(a){return a instanceof Float32Array?3.4028234663852886e38:Number.MAX_VALUE}
function overlaps(a,b){
  return a.buffer===b.buffer&&a.byteOffset<b.byteOffset+b.byteLength&&b.byteOffset<a.byteOffset+a.byteLength
}
function bilinear(g,i,j,x,z){
  const a=g[i],b=g[i+STRIDE],left=a+(g[j]-a)*z,right=b+(g[j+STRIDE]-b)*z;
  return left+(right-left)*x
}

export class WeatherFronts{
  constructor({min=[-32,-32],max=[32,32],resolution=33,seed=42,cells=[],shelters=[],rainRate=.00002,dryRate=.000001}={}){
    if(!Number.isInteger(resolution)||resolution<2||resolution>513||!Number.isSafeInteger(seed)||
      !finite(min?.[0])||!finite(min[1])||!finite(max?.[0])||!finite(max[1])||
      !Array.isArray(cells)||!Array.isArray(shelters)||!rate(rainRate)||!rate(dryRate))
      throw RangeError('Bad weather grid');
    this.minX=min[0];this.minZ=min[1];this.resolution=resolution;
    this.stepX=(max[0]-min[0])/(resolution-1);this.stepZ=(max[1]-min[1])/(resolution-1);
    if(!positive(this.stepX)||!positive(this.stepZ))throw RangeError('Bad weather bounds');
    this.rainRate=rainRate;this.dryRate=dryRate;
    const rng=random(seed);
    this._cells=[];this._shelters=[];
    for(const source of cells)this._cells.push(cell(source,this,rng));
    for(const source of shelters)this._shelters.push(shelter(source,this));
    this._grid=new Float32Array(resolution*resolution*STRIDE);
    this.bytes=this._grid.byteLength;this.revision=0;
    this._atX=this._atZ=this._scaled=NaN;
    this._out={windX:NaN,windZ:NaN,wind:NaN,cloud:NaN,skyRain:NaN,rain:NaN,
      shelter:NaN,wave:NaN,drying:NaN,skyRainRate:NaN,rainRate:NaN,evaporation:NaN};
    this.update(0);this.sample(this.minX,this.minZ)
  }
  update(seconds,weather){
    const flow=weather?.flow,rain=weather?.rain??0,cloud=weather?.cloud??rain;
    const day=weather?.day??1,humidity=weather?.humidity??0;
    let x=flow?.x??0,z=flow?.z??0;
    if(!finite(seconds)||!finite(x)||!finite(z)||!fraction(rain)||!fraction(cloud)||!fraction(day)||!fraction(humidity))
      throw RangeError('Bad local weather');
    const scale=Math.max(1,Math.abs(x),Math.abs(z));
    x/=scale;z/=scale;
    const norm=Math.max(1,Math.sqrt(x*x+z*z));
    x/=norm;z/=norm;
    const cells=this._cells,shelters=this._shelters,g=this._grid;
    if((!cells.length||seconds===this.time)&&x===this._x&&z===this._z&&rain===this._rain&&
      cloud===this._cloud&&day===this._day&&humidity===this._humidity){
      this.time=seconds;return this
    }
    for(let i=0;i<g.length;i+=STRIDE){
      g[i+WX]=x;g[i+WZ]=z;g[i+CLOUD]=cloud;g[i+SKY]=rain;
      g[i+RAIN]=g[i+LEE]=g[i+WAVE]=g[i+DRY]=1
    }
    for(let i=0;i<cells.length;i++)paintCell(this,cells[i],seconds,x,z);
    for(let i=0;i<shelters.length;i++)paintShelter(this,shelters[i]);
    for(let i=0;i<g.length;i+=STRIDE){
      const wx=g[i+WX],wz=g[i+WZ],length=Math.sqrt(wx*wx+wz*wz);
      const transmission=g[i+LEE],factor=transmission/Math.max(1,length);
      const wind=length*factor,sun=day*(1-.83*g[i+CLOUD])*g[i+DRY];
      g[i+WX]=wx*factor;g[i+WZ]=wz*factor;
      g[i+RAIN]*=g[i+SKY];g[i+LEE]=1-transmission;
      g[i+WAVE]*=wind*(.45+.55*wind);
      g[i+DRY]=(.06+.55*sun+.39*wind)*(1-.9*g[i+SKY])*(1-humidity)
    }
    this.time=seconds;this._x=x;this._z=z;this._rain=rain;this._cloud=cloud;
    this._day=day;this._humidity=humidity;this.revision++;
    return this
  }
  // Small entry points let V8 pass world coordinates through reusable
  // numeric slots without boxing each component in a tight sampling loop.
  sample(x,z,out){
    this._atX=x;this._atZ=z;
    return this._lookup(out??this._out)
  }
  dry(x,z,materialFactor){
    this._atX=x;this._atZ=z;
    this._lookup(null,materialFactor);
    return this._scaled
  }
  _lookup(out,materialFactor=1){
    const x=this._atX,z=this._atZ;
    if(!finite(x)||!finite(z))throw RangeError('Bad sample position');
    const n=this.resolution,g=this._grid;
    const u=clamp((x-this.minX)/this.stepX,0,n-1),v=clamp((z-this.minZ)/this.stepZ,0,n-1);
    const ix=Math.min(n-2,Math.floor(u)),iz=Math.min(n-2,Math.floor(v));
    const a=(iz*n+ix)*STRIDE,b=a+n*STRIDE,fx=u-ix,fz=v-iz;
    const drying=bilinear(g,a+DRY,b+DRY,fx,fz);
    if(out===null){
      if(!rate(materialFactor)||!finite(materialFactor*this.dryRate))throw RangeError('Bad drying input');
      this._scaled=drying*this.dryRate*materialFactor;
      return
    }
    const wx=bilinear(g,a+WX,b+WX,fx,fz),wz=bilinear(g,a+WZ,b+WZ,fx,fz);
    out.windX=wx;out.windZ=wz;out.wind=Math.min(1,Math.sqrt(wx*wx+wz*wz));
    out.cloud=bilinear(g,a+CLOUD,b+CLOUD,fx,fz);
    out.skyRain=bilinear(g,a+SKY,b+SKY,fx,fz);
    out.rain=bilinear(g,a+RAIN,b+RAIN,fx,fz);
    out.shelter=bilinear(g,a+LEE,b+LEE,fx,fz);
    out.wave=bilinear(g,a+WAVE,b+WAVE,fx,fz);
    out.drying=drying;
    out.skyRainRate=this.rainRate*out.skyRain;out.rainRate=this.rainRate*out.rain;
    out.evaporation=this.dryRate*out.drying;
    return out
  }
  // Evaluate only the two channels needed by a cell-centred RunoffField.
  // Rain arrives before roof interception. RunoffField accounts for that
  // water exactly once when filling its own catchment reservoirs.
  force(field,rainOut,evaporationOut,materialFactor=1){
    const w=field?.width,h=field?.height,size=field?.cellSize,total=w*h;
    if(!Number.isSafeInteger(w)||w<1||!Number.isSafeInteger(h)||h<1||!positive(size)||
      !finite(field.x)||!finite(field.z)||!floatGrid(rainOut,total)||!floatGrid(evaporationOut,total)||
      overlaps(rainOut,evaporationOut))throw RangeError('Bad forcing grid');
    const mapped=typeof materialFactor!=='number',maxDry=maxValue(evaporationOut);
    if(this.rainRate>maxValue(rainOut))throw RangeError('Rain exceeds output precision');
    if(mapped){
      if(!floatGrid(materialFactor,total)||overlaps(materialFactor,rainOut)||overlaps(materialFactor,evaporationOut))
        throw RangeError('Bad drying map');
      for(let i=0;i<total;i++)if(!rate(materialFactor[i])||materialFactor[i]*this.dryRate>maxDry)
        throw RangeError('Bad drying factor')
    }else if(!rate(materialFactor)||materialFactor*this.dryRate>maxDry)throw RangeError('Bad drying factor');
    const g=this._grid,n=this.resolution,row=n*STRIDE,dx=field.x-this.minX,dz=field.z-this.minZ;
    const offset=(dx+.5*size)/this.stepX,pitch=size/this.stepX;
    if(!finite(offset)||!finite(pitch*w)||!finite(dz)||!finite(size*h))throw RangeError('Forcing coordinates overflow');
    // Two vertical samples span each horizontal interval. Its right endpoint
    // becomes the next left endpoint when the target grid is finer.
    for(let j=0,k=0;j<h;j++){
      const v=clamp((dz+(j+.5)*size)/this.stepZ,0,n-1),iz=Math.min(n-2,Math.floor(v));
      const line=iz*row,fz=v-iz;
      let prev=-2,ra=0,rb=0,ea=0,eb=0;
      for(let i=0;i<w;i++,k++){
        const u=clamp(offset+i*pitch,0,n-1),ix=Math.min(n-2,Math.floor(u));
        if(ix!==prev){
          const a=line+ix*STRIDE,b=a+row;
          if(ix===prev+1){ra=rb;ea=eb}
          else{
            ra=lerp(g[a+SKY],g[b+SKY],fz);
            ea=lerp(g[a+DRY],g[b+DRY],fz)
          }
          rb=lerp(g[a+STRIDE+SKY],g[b+STRIDE+SKY],fz);
          eb=lerp(g[a+STRIDE+DRY],g[b+STRIDE+DRY],fz);
          prev=ix
        }
        rainOut[k]=lerp(ra,rb,u-ix)*this.rainRate;
        // Separate scalar and array stores keep mixed-material hot loops numeric.
        const dry=lerp(ea,eb,u-ix)*this.dryRate;
        if(mapped)evaporationOut[k]=dry*materialFactor[k];
        else evaporationOut[k]=dry*materialFactor
      }
    }
    return this
  }
}
