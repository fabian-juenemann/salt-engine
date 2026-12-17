import * as T from 'three';
import {random} from '../engine/math.js';
import {stampMask,dataMap,reliefMap,withTangents,detailMaterial} from '../engine/detail.js';
let master;
export function plate(w,h,sdf){
 // Same vector paths in every resolution. Rasterized locally in the browser.
 const c=document.createElement('canvas');c.width=w;c.height=h;
 const g=c.getContext('2d',{willReadFrequently:true});g.setTransform(w/1024,0,0,-h/1024,0,h);
 g.fillStyle='black';g.fillRect(0,0,1024,1024);g.fillStyle='white';g.strokeStyle='white';
 const type=(x,y,n,s,weight=700)=>{g.font=weight+' '+n+'px Arial';g.fillText(s,x,y)};
 type(176,375,49,'SALT   /   OPTICS');
 type(170,587,178,'R. 064',900);
 type(187,691,36,'35 mm     •     f 1.8     •     1 : 4');
 type(193,746,20,'BRUSHED  ALLOY       04712      RESOLUTION  TEST');
 type(189,202,26,'FOCUS');type(699,202,26,'8.0');
 g.fillRect(185,396,646,5);g.fillRect(185,619,646,5);
 for(let i=0;i<61;i++){const h=i%10===0?55:i%5===0?39:19;g.fillRect(184+i*10.79,280-h,3,h)}
 for(let i=0;i<5;i++)for(let j=0;j<5;j++)if((i*3+j*5)%4)g.fillRect(764+i*13,313+j*13,10,10);
 for(let i=0;i<4;i++){const x=i%2?879:145,y=i>1?815:148;g.lineWidth=4;g.beginPath();g.arc(x,y,15,0,Math.PI*2);g.stroke();g.fillRect(x-9,y-2,18,4)}
 g.lineWidth=5;g.beginPath();g.roundRect(104,105,816,756,39);g.stroke();
 const img=g.getImageData(0,0,w,h),a=img.data,mask=w===4096?new Uint8Array(w*h):null;
 c.width=c.height=1;
 if(mask){for(let i=0;i<mask.length;i++)mask[i]=a[4*i];master=mask}
 const field=sdf?stampMask(master,4096):null;
 if(sdf)master=null;
 for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
   const j=i*4,t=(x+.5)/w,z=(y+.5)/h;
   const shift=1+(t-.5)*.24+(z-.5)*.14;
   a[j+3]=sdf?field[i]:a[j];a[j]=11*shift;a[j+1]=32*shift;a[j+2]=36*shift
 }
 return dataMap(new Uint8Array(a.buffer),w,h,{repeat:false})
}
const rand=random(31),height=new Float32Array(256*256);
for(let y=0,i=0;y<256;y++){
 const h=rand()*.32;
 for(let x=0;x<256;x++,i++)height[i]=h+.42*rand()+.065*Math.sin(6.283185*5*x/256+y)
}
export const micro=reliefMap(height,256,{strength:.36,luma:.33,rough:.24});
export function bakedMicro(w,h){
 // Bake the physical 4K grain and box-filter into ordinary low-res alternatives.
 const src=micro.image.data,data=new Uint8Array(w*h*4);
 if(w===4096&&h===w){
   for(let y=0;y<h;y++){
     const line=src.subarray((y%256)*1024,((y%256)+1)*1024);
     for(let x=0;x<w;x+=256)data.set(line,(x+y*w)*4)
   }
 }else{
   for(let y=0,j=0;y<h;y++)for(let x=0;x<w;x++,j+=4){
     const x0=x*4096/w,x1=(x+1)*4096/w,y0=y*4096/h,y1=(y+1)*4096/h;
     let r=0,g=0,b=0,a=0,sum=0;
     for(let v=Math.floor(y0);v<y1;v++)for(let u=Math.floor(x0);u<x1;u++){
       const k=((v%256)*256+u%256)*4;
       const area=(Math.min(x1,u+1)-Math.max(x0,u))*(Math.min(y1,v+1)-Math.max(y0,v));
       r+=src[k]*area;g+=src[k+1]*area;b+=src[k+2]*area;a+=src[k+3]*area;sum+=area
     }
     data[j]=Math.round(r/sum);data[j+1]=Math.round(g/sum);data[j+2]=Math.round(b/sum);data[j+3]=Math.round(a/sum)
   }
 }
 return dataMap(data,w,h)
}


export function plateGeometry(){
const panel=new T.PlaneGeometry(3.2,3.2,96,16),pos=panel.attributes.position;
for(let i=0;i<pos.count;i++){
 const a=pos.getX(i)/2.4;
 pos.setXYZ(i,2.4*Math.sin(a),pos.getY(i),2.4*(Math.cos(a)-1))
}
panel.computeVertexNormals();withTangents(panel);

return panel
}
// Authoring functions above are removed from the interactive build by tree shaking.
// Decoding without premultiplication preserves paint values where the mask is zero.
export async function plateMaps(layered=true){
 const read=async(name,repeat)=>{
   const response=await fetch('./'+name+'.png');if(!response.ok)throw Error('Missing '+name+' map');
   const blob=await response.blob();
   let data;
   if(globalThis.createImageBitmap){
     try{data=await createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'})}catch{}
   }
   if(!data){
     const u=URL.createObjectURL(blob);
     try{data=await new T.ImageLoader().loadAsync(u)}finally{URL.revokeObjectURL(u)}
   }
   const tex=new T.Texture(data);tex.flipY=false;
   if(repeat)tex.wrapS=tex.wrapT=T.RepeatWrapping;
   tex.needsUpdate=true;tex.addEventListener('dispose',()=>data.close?.());return tex
 };
 const paintMap=await read(layered?'mark':'small',false);
 try{return {paintMap,micro:layered?micro:await read('grain',true)}}
 catch(e){paintMap.dispose();throw e}
}
export function plateSurface(light,layered,maps,options={}){
 return detailMaterial(light,{...maps,marks:layered?'sdf':'mask',ink:0xf9dfaa,
   repeat:layered?16:1,slope:.53,metalness:.6,roughness:.36,wet:false,probes:false,shadow:false,lamp:false,...options})
}
