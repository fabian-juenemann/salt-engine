import {clamp,smooth} from './math.js';

// Contact events for a depth-encoded Rain volume. Iterate only the phases
// crossed by this frame. No GPU readback, duplicate seeds, or second clock.
export class RunoffWakes {
  constructor(rain,layer,waves,{minDepth=.0015,amplitude=.0017,radius=waves.cell*1.35}={}){
    const {field,texture,maxDepth}=layer;
    const rect=rain.rect;
    if(rain.field!==texture||rain.depthScale!==maxDepth||!rain.onTerrain||
      Math.abs(rect.x-field.x)>1e-6||Math.abs(rect.y-field.z)>1e-6||
      Math.abs(rect.z-field.width*field.cellSize)>1e-6||Math.abs(rect.w-field.height*field.cellSize)>1e-6)
      throw RangeError('Rain and runoff must share a rectangle, depth scale, contact mask and field');
    if(!(minDepth>=0&&amplitude>=0&&radius>0&&Number.isFinite(minDepth+amplitude+radius)))
      throw RangeError('Bad runoff wake parameters');
    this.rain=rain;this.layer=layer;this.waves=waves;
    this.minDepth=minDepth;this.amplitude=amplitude;this.radius=radius;
    this.contacts=0
  }
  // Replaces rain.update for this volume. Other sources can still add
  // impulses before the owner advances the shared wave field once.
  update(dt,intensity,pixels=1080){
    const {rain,layer,waves}=this,from=rain.phase;
    const {seeds:a,rect:r,count:n}=rain;
    const end=Math.floor((from+dt*(1-(rain.freeze??0))/rain.period)*n+1e-8);
    if(!(dt>=0&&Number.isFinite(dt+intensity+pixels+rain.period)&&rain.period>0&&Number.isSafeInteger(end)))
      throw RangeError('Bad rain step');
    intensity=clamp(intensity);
    rain.update(dt,intensity,null,pixels);
    if(!intensity||!dt||!this.amplitude)return 0;
    const start=Math.max(Math.floor(from*n+1e-8)+1,end-Math.ceil(n*.15)+1);
    const {width:w,height:h,data}=layer.texture.image;
    let hits=0;
    for(let i=start;i<=end;i++){
      const k=i%n*4;
      if(a[k+2]&32768)continue;
      const u=a[k]/65535,v=a[k+1]/65535;
      const x=r.x+u*r.z,z=r.y+v*r.w;
      // Use the same triangle and decoded G heights as the rain vertex shader.
      if(layer.heightAt(x,z)-layer.heightAt(x,z,false)<this.minDepth)continue;
      // Bilinear red channel, clamped to texel centres at the boundary.
      const tx=clamp(u*w-.5,0,w-1),tz=clamp(v*h-.5,0,h-1);
      const ix=Math.min(w-2,Math.floor(tx)),iz=Math.min(h-2,Math.floor(tz));
      const fx=tx-ix,fz=tz-iz,j=4*(ix+w*iz);
      const level=((1-fz)*((1-fx)*data[j]+fx*data[j+4])+fz*((1-fx)*data[j+w*4]+fx*data[j+w*4+4]))/255;
      const weight=a[k+3]/65535,threshold=weight*.93;
      const amount=smooth(threshold,threshold+.07,level*intensity);
      if(amount&&waves.impact(x,z,this.radius,-this.amplitude*(.55+weight)*amount))hits++
    }
    this.contacts+=hits;return hits
  }
}

// Convert the last signed edge transfers in metres of water to a depth-
// weighted tracer velocity in metres per second. Staggered linear sampling
// uses the two faces on the corresponding axis of each control volume.
export function runoffVelocity(field,x,z,step,out){
  if(!(step>0&&Number.isFinite(step+x+z)))throw RangeError('Bad runoff velocity sample');
  const {width:w,height:h,x:x0,z:z0,flowX:u,flowZ:v,cellSize:s,depth:d}=field;
  const px=(x-x0)/s,pz=(z-z0)/s;
  const i=Math.floor(px),j=Math.floor(pz);
  if(i<0||j<0||i>=w||j>=h){out.x=out.z=out.depth=0;return out}
  const k=j*w+i,a=px-i,b=pz-j;
  out.depth=d[k];
  const kx=out.depth>1e-6?s/(step*out.depth):0;
  out.x=((i?(1-a)*u[k-1]:0)+a*u[k])*kx;
  out.z=((j?(1-b)*v[k-w]:0)+b*v[k])*kx;
  return out
}
