import {planLand} from './flight-land-plan.js';
import {gridBilerp as bilerp} from '../engine/terrain-grid.js';
import {reliefGrid,shapeShoals} from '../engine/relief-grid.js';

// Sample every eight metres near the runway and keep a 27 km horizon.
const grid=reliefGrid([[96,8],[64,20],[64,40],[64,100],[32,512]]);
const {axis}=grid;
export const {cells,stride,extent,index:landIndex,header:depthHeader}=grid;
export const sourceBytes=640*704;
const rects={
  fjord:[0,0,639,703,243],spine:[4,3,242,594,242],
  cape:[264,0,375,483,189],reef:[310,491,329,212,121]
};
function mix(a,b,t){return a+t*(b-a)}
function smooth(t){return t<=0?0:t>=1?1:t*t*(3-2*t)}
function noiseField(seed){
  const r=new Float32Array(257*257);
  let s=seed|0;
  for(let i=0;i<r.length;i++){
    s=(Math.imul(s,1664525)+1013904223)|0;r[i]=s/2147483648
  }
  for(let i=0;i<=256;i++){r[i*257+256]=r[i*257];r[256*257+i]=r[i]}
  return (x,z)=>bilerp(r,x-256*Math.floor(x/256),z-256*Math.floor(z/256),257)
}
function stamp(a,dem,noise,row){
  const [x0,z0]=row.at,[w,d]=row.size,angle=row.yaw*Math.PI/180,cs=Math.cos(angle),sn=Math.sin(angle);
  const rx=.5*(Math.abs(cs*w)+Math.abs(sn*d)),rz=.5*(Math.abs(sn*w)+Math.abs(cs*d));
  const loX=Math.max(1,Math.floor(landIndex(x0-rx))),hiX=Math.min(cells-1,Math.ceil(landIndex(x0+rx)));
  const loZ=Math.max(1,Math.floor(landIndex(z0-rz))),hiZ=Math.min(cells-1,Math.ceil(landIndex(z0+rz)));
  const rect=rects[row.shape],height=row.height;
  const elev=new Float32Array(256);
  if(rect)for(let i=0;i<256;i++)elev[i]=(i/rect[4])**(1/.61)*height;
  for(let j=loZ;j<=hiZ;j++){
    const z=axis[j],dz=z-z0;
    for(let i=loX;i<=hiX;i++){
      const x=axis[i],dx=x-x0,u=(dx*cs-dz*sn)/w,v=(dx*sn+dz*cs)/d;
      const edge=.5-Math.max(Math.abs(u),Math.abs(v));
      if(edge<=0)continue;
      let h;
      if(rect){
        const radius=4*(u*u+v*v);
        if(radius>=1)continue;
        // A ridge tapers along irregular watersheds instead of the four
        // edges of its source tile. Overlapping ranges need no skirts.
        const margin=1-radius-.185*(1+noise(u*6+31,v*6))-.09*(1+noise(u*17,v*17-42));
        if(margin<=0)continue;
        const fx=rect[0]+(.5+u)*rect[2],fy=rect[1]+(.5-v)*rect[3];
        const e=bilerp(dem,fx,fy,640),k=e|0;
        if(!k)continue;
        // Taper the crop beneath the water. Prominent peaks survive along
        // their natural erosion lines and meet the surrounding shelves.
        h=(mix(elev[k],elev[Math.min(k+1,255)],e-k)+61)*smooth(margin*2.24)-62.6;
        if(h>0)h+=Math.min(h*.11,14)*noise(x*.011,z*.011)+Math.min(h*.09,5)*noise(x*.031,z*.031)
      }else{
        const r=1-4*(u*u+v*v);
        if(r<-.24)continue;
        const atoll=r-.24+.5*noise(x*.0037,z*.0041)+.264*noise(x*.01,z*.008)+
          .154*noise(x*.018,z*.018)+.057*noise(x*.048,z*.048);
        h=(height*(.84+.24*noise(x*.003-.26,z*.003))+4)*atoll-1.6;
        h=(h+9)*smooth(edge*16)-9
      }
      const k=i+j*stride;
      if(h>a[k])a[k]=h
    }
  }
}
function airfield(a){
  for(let j=0;j<stride;j++){
    const z=Math.abs(axis[j]);
    if(z>2310)continue;
    for(let i=0;i<stride;i++){
      const x=axis[i],dx=Math.max(0,-104-x,x-240),dz=Math.max(0,z-632);
      if(dx>340)continue;
      const k=j*stride+i,dist=Math.max(dx,dz);
      let h=a[k];
      if(dist<260)h=mix(8,Math.max(h,8-.131*dist),smooth(dist/126));
      const cap=smooth(Math.max((Math.abs(x)-224)/210,(z-2070)/208));
      if(h>8)h=mix(8,h,cap);
      a[k]=h
    }
  }
}
export function bakeLand(land,dem){
  planLand(land);
  if(!(dem instanceof Uint8Array)||dem.length!==sourceBytes)throw new RangeError('Expected the 640 x 704 local Kenai relief');
  const heights=new Float32Array(stride*stride).fill(-144);
  const noise=noiseField(land.seed);
  for(const row of land.islands)stamp(heights,dem,noise,row);
  for(const b of land.beacons)stamp(heights,dem,noise,{at:b.at,size:[133,163],yaw:18,shape:'strand',height:6});
  airfield(heights);
  const model={axis,heights,heightAt:grid.sample(heights,-144)};
  shapeShoals(model);
  return model
}
