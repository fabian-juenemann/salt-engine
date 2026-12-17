import {BackSide,BufferAttribute,CanvasTexture,MeshBasicMaterial,SphereGeometry,SRGBColorSpace} from 'three';
import {smooth,TAU} from '../engine/math.js';

// A vertex-lit sky shares the weather clock even on the Canvas path.
// Render last so the CPU skips most of it via the existing depth buffer.
export function paintedSky(put){
  const g=new SphereGeometry(212,21,9,0,TAU,0,Math.PI*.56),axis=g.attributes.normal;
  const colors=new BufferAttribute(new Float32Array(axis.count*3),3);
  g.setAttribute('color',colors);
  put(g,new MeshBasicMaterial({side:BackSide,vertexColors:true})).renderOrder=12;
  return ({sun,zenith,horizon,day})=>{
    for(let i=0;i<axis.count;i++){
      const x=axis.getX(i),y=axis.getY(i),z=axis.getZ(i);
      const warm=Math.max(0,x*sun.x+y*sun.y+z*sun.z)**26*day;
      const t=smooth(0,.37,y);
      colors.setXYZ(i,
        horizon.r*(1-t)*.87+zenith.r*t+warm*.8,
        horizon.g*(1-t)*.89+zenith.g*t+warm*.31,
        horizon.b*(1-t)+zenith.b*t+warm*.082)
    }
  }
}

// The CPU renderer has neither fragment hooks nor a post pass. Bake the
// inlays once into small, reusable sRGB maps for its lit triangle raster.
export function inlays(stage){
  function tile(height,paint){
    const c=document.createElement('canvas');
    c.width=256;c.height=height;
    paint(c.getContext('2d',{alpha:false}));
    const tex=stage.own(new CanvasTexture(c));
    tex.colorSpace=SRGBColorSpace;tex.flipY=false;
    return tex
  }
  function ring(g,x,y,r){
    g.beginPath();g.arc(x,y,r,0,TAU);g.stroke()
  }
  function wing(amber){
    return tile(256,g=>{
      const gold=amber?'#ffcf6d':'#b77c39';
      g.fillStyle=amber?'#48220e':'#101a32';g.fillRect(0,0,256,256);
      for(let j=0;j<2;j++){
        const count=12-j,dy=128/count;
        for(let i=0;i<count;i++){
          const y=j*128+dy*(i+.5),end=209-13*Math.sin(i*1.71);
          const wash=g.createLinearGradient(0,y-dy*.54,0,y+dy*.54);
          wash.addColorStop(0,amber?'#532418':'#191738');
          wash.addColorStop(.24,amber?'#f99608':'#123ea5');
          wash.addColorStop(.56,amber?'#ffed91':i%3?'#3ae0f0':'#28cdd2');
          wash.addColorStop(.84,amber?'#feab09':'#095cb1');
          wash.addColorStop(1,amber?'#a85e26':'#132349');
          g.fillStyle=wash;
          g.beginPath();g.moveTo(6,y);g.lineTo(end-35,y-dy*.47);
          g.quadraticCurveTo(end,y-dy*.43,end,y);
          g.quadraticCurveTo(end,y+dy*.49,end-38,y+dy*.46);
          g.closePath();g.fill();
          g.strokeStyle=gold;g.lineWidth=.85;
          g.beginPath();g.moveTo(0,y-dy*.5);g.lineTo(256,y-dy*.5);g.stroke();
          if(i<(j?2:4))continue;
          g.fillStyle='#ffde8a';
          g.beginPath();g.ellipse(235+2*Math.cos(i),y,5,1.94,0,0,TAU);g.fill()
        }
      }
      g.strokeStyle=gold;g.lineWidth=2;g.strokeRect(1,1,254,254)
    })
  }
  const orb=tile(128,g=>{
    const shade=g.createLinearGradient(0,0,0,128);
    shade.addColorStop(0,'#1b2435');shade.addColorStop(.45,'#176761');shade.addColorStop(1,'#0c1826');
    g.fillStyle=shade;g.fillRect(0,0,256,128);
    g.strokeStyle='#996b2e';g.lineWidth=1;
    for(let i=0;i<12;i++){
      const x=i*256/12;
      g.beginPath();g.moveTo(x,0);g.lineTo(x,128);g.stroke()
    }
    for(let i=0;i<8;i++){
      g.beginPath();g.moveTo(0,16*i+.5);g.lineTo(256,16*i+.5);g.stroke()
    }
    g.fillStyle='#e49b3f';g.fillRect(0,61,256,6);
    for(let i=0;i<96;i++){
      g.fillStyle='#673e24';g.fillRect(i*256/96,61,1,i%4?3:6)
    }
    g.strokeStyle=g.fillStyle='#ffcf73';
    for(let i=0;i<6;i++)for(const y of [43,85]){
      const x=(i+.25)*256/6;
      ring(g,x,y,7.3);
      g.beginPath();
      for(let j=0;j<16;j++){
        const a=j*TAU/16,r=j%2?1.55:j%4?6:9;
        g.lineTo(x+Math.sin(a)*r,y+Math.cos(a)*r)
      }
      g.closePath();g.fill()
    }
  });
  const platform=tile(256,g=>{
    g.fillStyle='#142c38';g.fillRect(0,0,256,256);
    g.strokeStyle='#956138';
    for(const radius of [10,23,71,107,117])ring(g,128,128,radius);
    g.translate(128,128);g.strokeStyle='#eaa94b';
    for(let i=0;i<16;i++){
      g.beginPath();g.moveTo(-8,38);g.quadraticCurveTo(-3,48,0,i%2?61:84);
      g.quadraticCurveTo(3,48,8,38);g.stroke();g.rotate(TAU/16)
    }
    g.fillStyle='#c89143';
    for(let i=0;i<120;i++){g.fillRect(-.5,109,i%5?1:2,i%5?4:8);g.rotate(TAU/120)}
  });
  return {blue:wing(false),gold:wing(true),orb,platform}
}
