import {
  BufferAttribute,BufferGeometry,DataTexture,InstancedBufferAttribute,InstancedBufferGeometry,
  LinearFilter,LinearMipmapLinearFilter,RGBAFormat,UnsignedByteType
} from 'three';
import {clamp,random,TAU} from '../engine/math.js';

const rad=Math.PI/180;
const approach=(x,z)=>Math.abs(x)<218&&Math.abs(z)<2020||x>0&&x<242&&Math.abs(z)<640;

// One local RGBA field contains field tint, gravel roads, contact occlusion and
// the height-weighted shadow footprint. This avoids thousands of decal quads.
function parcels(land,ground,lean){
  const n=lean?768:1024,routes=land.roads;
  let radius=2048;
  for(const path of routes)for(const [x,z] of path)radius=Math.max(radius,Math.abs(x)+48,Math.abs(z)+48);
  const size=radius*2,scale=n/size,px=1/scale;
  const bytes=new Uint8Array(4*n*n);
  function paint(x,z,w,d,a,channel,v,feather=px){
    if(Math.abs(x)>radius+w+d||Math.abs(z)>radius+w+d)return;
    const c=Math.cos(a),s=Math.sin(a),l=(w*Math.abs(c)+d*Math.abs(s)+feather)*.5;
    const b=(d*Math.abs(c)+w*Math.abs(s)+feather)*.5;
    const lo=Math.max(2,Math.floor((x-l+radius)*scale)),hi=Math.min(n-3,Math.ceil((x+l+radius)*scale));
    const top=Math.max(2,Math.floor((z-b+radius)*scale)),bot=Math.min(n-3,Math.ceil((z+b+radius)*scale));
    for(let j=top;j<=bot;j++)for(let i=lo;i<=hi;i++){
      const u=(i+.5)*px-radius-x,y=(j+.5)*px-radius-z;
      const edge=Math.min(w*.5-Math.abs(u*c-y*s),d*.5-Math.abs(u*s+y*c));
      const k=(i+j*n)*4+channel;
      bytes[k]=Math.max(bytes[k],Math.round(v*clamp(.5+edge/feather)))
    }
  }
  function road(path,width=6.5){
    for(let i=1;i<path.length;i++){
      const [x,z]=path[i-1],[u,v]=path[i],dx=u-x,dz=v-z;
      const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/px));
      for(let j=0;j<=steps;j++){
        const X=x+dx*j/steps,Z=z+dz*j/steps;
        if(!approach(X,Z)&&ground(X,Z)>.55)paint(X,Z,width,width,0,1,255,px*1.18)
      }
    }
  }
  function vacant(x,z){
    if(Math.abs(x)>=radius||Math.abs(z)>=radius)return true;
    const k=4*(Math.floor((x+radius)*scale)+Math.floor((z+radius)*scale)*n);
    return bytes[k+1]<24&&bytes[k+2]<57
  }
  const map=new DataTexture(bytes,n,n,RGBAFormat,UnsignedByteType);
  map.name='Nordflug fields, roads, canopy and ambient occlusion';
  map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return {map,size,paint,road,vacant}
}

function batch(){
  const p=[],t=[],c=[],indices=[];
  function face(a,b,d,e,color,kind=0,w=1,h=1){
    const first=p.length/3,red=color>>16,green=(color>>8)&255,blue=color&255;
    function put(v,u,y){p.push(...v);t.push(u,y,kind);c.push(red,green,blue)}
    put(a,0,0);put(b,w,0);put(d,e?w:w*.5,h);
    indices.push(first,first+1,first+2);
    if(e){put(e,0,h);indices.push(first,first+2,first+3)}
  }
  function block(x,y,z,w,h,d,a,color,kind=0,roof=0){
    const cs=Math.cos(a),sn=Math.sin(a),xw=w*.5,zd=d*.5;
    const v=(u,l,b)=>[x+u*cs+l*sn,y+b,z-u*sn+l*cs];
    const corners=b=>[v(-xw,-zd,b),v(xw,-zd,b),v(xw,zd,b),v(-xw,zd,b)];
    const low=corners(0),cap=corners(h);
    for(let j=0;j<4;j++){
      const k=(j+1)&3;
      face(low[j],low[k],cap[k],cap[j],color,kind,j%2?d:w,h)
    }
    if(!roof){face(cap[0],cap[1],cap[2],cap[3],color,kind<0?-1:0);return}
    const rise=w*.31,r0=v(0,-zd,h+rise),r1=v(0,zd,h+rise);
    face(cap[0],cap[1],r0,null,color);face(cap[2],cap[3],r1,null,color);
    const m=v(0,-zd-.38,h+rise+.08),n=v(0,zd+.38,h+rise+.08);
    for(const s of [-1,1]){
      const u=s*(xw+.35);
      face(v(u,-zd-.38,h-.14),v(u,zd+.38,h-.14),n,m,roof,2,d,w*.62)
    }
  }
  function frustum(x,y,z,r,h,top,color,kind=0){
    const pt=(a,r,y)=>[x+Math.cos(a)*r,y,z+Math.sin(a)*r];
    for(let i=0;i<12;i++){
      const a=i*TAU/12,b=(i+1)*TAU/12;
      face(pt(a,r,y),pt(b,r,y),pt(b,top,y+h),pt(a,top,y+h),color,kind)
    }
  }
  function finish(){
    const g=new BufferGeometry();
    g.setAttribute('position',new BufferAttribute(new Float32Array(p),3));
    g.setAttribute('local',new BufferAttribute(new Float32Array(t),3));
    g.setAttribute('pigment',new BufferAttribute(new Uint8Array(c),3,true));g.setIndex(indices);
    if(p.length)g.computeBoundingSphere();
    return g
  }
  return {face,block,frustum,finish}
}

function harbor(v,ground,cover,b,colors,rng){
  const [x,z]=v.at;
  let dist=490,angle=0;
  for(let i=0;i<48;i++){
    const a=TAU*i/48,dx=Math.sin(a),dz=Math.cos(a);
    for(let d=20;d<dist;d+=8){
      if(approach(x+dx*d,z+dz*d))break;
      if(ground(x+dx*d,z+dz*d)>0)continue;
      if(ground(x+dx*(d+51),z+dz*(d+51))< -2&&ground(x+dx*(d+23),z+dz*(d+23))< -1.2&&
        !approach(x+dx*(d+74),z+dz*(d+74))){
        dist=d;angle=a
      }
      break
    }
  }
  if(dist===490)return false;
  const sn=Math.sin(angle),cs=Math.cos(angle);
  const pt=(u,d)=>[x+(dist+d)*sn+cs*u,z+(dist+d)*cs-sn*u];
  const block=(u,d,y,w,h,l,color,kind=0,roof=0)=>{
    const [X,Z]=pt(u,d);b.block(X,y,Z,w,h,l,angle,color,kind,roof)
  };
  cover.road([v.at,pt(0,-2)],5.4);
  block(0,15,.82,8,.95,55,0x645343);
  block(-3,41,.82,51,.93,6,0x81766b);
  for(let i=-1;i<=1;i++){
    block(15*i,29,1,1.8,.63,26,0x776252);
    for(const j of [16,30,40])block(15*i,j,-1,.88,2.77,.88,0x423930);
    // White wheelhouse and tapered bow, stationary against the quay.
    const u=i*15+4,z=22+rng()*10,len=8+rng()*4;
    const hull=i===1?0x325363:i===0?0xab4231:0xe0d4c7;
    block(u,z,-.11,3.8,1.56,len,hull,-1);block(u,z,1.2,3.96,.28,len,0xede4d6,-1);
    block(u,z+1,1.48,2.9,1.94,3.3,0xe7dcd0,-2);
    block(u,z+1,3.42,3.2,.22,3.55,0x535553,-1);block(u,z,3.53,.14,4,.14,0xd1d2c9,-1);
    const boat=(w,d,y)=>{const [X,Z]=pt(u+w,z+d);return [X,y,Z]};
    const tip=boat(0,-len/2-2.8,1.55),a=boat(-1.9,-len/2,1.45),d=boat(1.9,-len/2,1.45);
    b.face(a,d,tip,null,0xe9e5d7,-1);
    for(const side of [-1,1])b.face(boat(1.9*side,-len/2,-.12),side===1?d:a,tip,boat(0,-len/2-1,-.12),hull,-1)
  }
  for(const side of [-1,1]){
    block(9*side,-1,-1,10,2.8,17,0x70695e);
    block(9*side,-1,1.8,8,4.7,14,colors[side<0?0:1%colors.length],1,0x414047)
  }
  return true
}

function village(v,ground,cover,b,palette,rng){
  const a=v.yaw*rad,c=Math.cos(a),s=Math.sin(a),[x,z]=v.at;
  const point=(u,d)=>[x+u*c+d*s,z-u*s+d*c];
  const curve=t=>13*Math.sin(.014*t)+6*Math.sin(.031*t);
  const half=Math.ceil(v.houses/2)*v.spacing/2,path=[];
  for(let t=-half;t<=half;t+=14)path.push(point(curve(t),t));
  cover.road(path);
  const roof=parseInt(palette.roof.slice(1),16),siding=palette.siding.map(v=>parseInt(v.slice(1),16));
  let houses=0;
  for(let i=0;i<v.houses;i++){
    const side=i%2?1:-1,d=Math.floor(i/2)*v.spacing-half+v.spacing*.5;
    const w=6.8+3.7*rng(),l=9+5*rng(),h=rng()<.41?7.4:4.7;
    const yaw=a+.12*Math.cos(.014*d)+(rng()-.5)*.24;
    const color=siding[Math.floor(rng()*siding.length)];
    let at;
    for(let j=0;j<4;j++){
      const u=curve(d)+side*(19+rng()*7+j*19);
      const [X,Z]=point(u,d+(rng()-.5)*6);
      if(approach(X,Z)||!cover.vacant(X,Z))continue;
      const y=ground(X,Z),grade=Math.abs(ground(X+6,Z)-ground(X-6,Z))+Math.abs(ground(X,Z+6)-ground(X,Z-6));
      if(y<1.6||y>175||grade>4.5)continue;
      at=[X,Z,y];break
    }
    if(!at)continue;
    const [X,Z,y]=at;
    b.block(X,y-2.85,Z,w+.22,3.71,l+.22,yaw,0x77736a);
    b.block(X,y+.86,Z,w,h,l,yaw,color,1,rng()<.82?roof:0x894435);
    if(rng()<.68)b.block(X+.98,y+h+1.6,Z,1,w*.26,.91,yaw,0x664238);
    cover.paint(X,Z,w+6,l+6,yaw,2,218,8);cover.paint(X,Z,w+1,l+1,yaw,3,242);
    cover.road([point(curve(d),d),[X,Z]],3.1);
    houses++
  }
  const port=v.harbor&&harbor(v,ground,cover,b,siding,rng);
  return {houses,port}
}

function beacon({at:[x,z],height:h,period},ground,cover,b){
  const y=ground(x,z),r=Math.max(2,Math.min(4.5,h*.165));
  const ring=(t,a,bottom,top,color,kind)=>b.frustum(x,y+t*h,z,r*bottom,a*h,r*top,color,kind);
  b.frustum(x,y-4,z,r*1.35,4.4,r*1.26,0x64625a);
  ring(0,.37,1,.84,0xf2eee3);ring(.37,.23,.84,.74,0xa5392d);
  ring(.6,.21,.74,.62,0xf2eee3);ring(.81,.026,.85,.85,0x30383a);
  ring(.836,.091,.54,.54,0xffdb94,4+period);ring(.927,.073,.68,.03,0x8c3328);
  cover.paint(x,z,3*r,3*r,0,2,225,10);cover.paint(x,z,2*r,2*r,0,3,255)
}

function conifers(land,ground,cover,rng){
  const trees=new Float32Array(land.trees*4);
  let count=0,x=0,z=0,radius=0,cluster=0;
  if(land.treeLine>3)for(let attempt=0;attempt<land.trees*9&&count<land.trees;attempt++){
    if(cluster--<=0){
      const v=land.villages[Math.floor(rng()*land.villages.length)];
      const local=v&&rng()<.61;
      x=local?v.at[0]+(rng()-.5)*760:(rng()-.5)*6500;
      z=local?v.at[1]+(rng()-.5)*760:(rng()-.5)*7300;
      const h=ground(x,z);
      if(h<2||h>land.treeLine||approach(x,z))continue;
      radius=23+100*rng();cluster=15+Math.floor(58*rng())
    }
    const a=TAU*rng(),r=radius*Math.sqrt(rng()),X=x+Math.sin(a)*r,Z=z+Math.cos(a)*r;
    if(approach(X,Z)||!cover.vacant(X,Z))continue;
    const h=ground(X,Z);
    if(h<2.8||h>land.treeLine||Math.abs(ground(X+4,Z)-h)+Math.abs(ground(X,Z+4)-h)>3.55)continue;
    const size=(5.4+12.9*rng())*(1-.52*h/land.treeLine);
    trees[4*count]=X;trees[4*count+1]=h-.28;trees[4*count+2]=Z;
    trees[4*count+3]=(rng()<.18?-1:1)*size;
    const w=2+size*.39;
    cover.paint(X,Z,w+3,w+3,0,2,154,w);cover.paint(X,Z,w,w,0,3,Math.min(255,size*19),w*.68);
    count++
  }
  const g=new InstancedBufferGeometry();
  g.setAttribute('position',new BufferAttribute(new Float32Array([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,.5,0]),3));
  g.setIndex([0,1,2,0,2,3]);g.instanceCount=count;
  g.setAttribute('tree',new InstancedBufferAttribute(count===land.trees?trees:trees.slice(0,4*count),4));
  return g
}

export function portLandscape(land,{heightAt:ground},lean){
  const cover=parcels(land,ground,lean),b=batch(),rng=random(land.seed+17);
  let houses=0,ports=0;
  for(const path of land.roads)cover.road(path);
  for(const v of land.villages){
    const a=v.yaw*rad;
    // Ribbons of hayfields follow the bearing of each lane. Keep openings for
    // paths and isolated clumps of birch beside the small fishing hamlets.
    for(let i=0;i<23;i++){
      const side=i%2?1:-1,d=(rng()-.5)*530,w=52+rng()*134;
      const x=v.at[0]+Math.cos(a)*side*(70+w*.55)+Math.sin(a)*d;
      const z=v.at[1]-Math.sin(a)*side*(70+w*.55)+Math.cos(a)*d;
      if(approach(x,z)||ground(x,z)<2||ground(x,z)>34)continue;
      cover.paint(x,z,w,33+rng()*68,a+(rng()-.5)*.24,0,52+Math.round(rng()*194),6)
    }
    const r=village(v,ground,cover,b,land.colors,rng);houses+=r.houses;if(r.port)ports++
  }
  for(const entry of land.beacons)beacon(entry,ground,cover,b);
  const canopy=conifers(land,ground,cover,random(land.seed+193));
  return {cover,blocks:b.finish(),canopy,houses,ports,boats:ports*3,trees:canopy.instanceCount}
}
