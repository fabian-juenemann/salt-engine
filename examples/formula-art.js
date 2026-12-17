import * as T from 'three';
import {random} from '../engine/math.js';
import {paintCanvas} from './formula-shape.js';

const stripe=(g,x,w,h,lean,color)=>{
  g.fillStyle=color;g.beginPath();g.moveTo(x,0);g.lineTo(x+w,0);g.lineTo(x+w-lean,h);g.lineTo(x-lean,h);g.fill()
};
function text(g,label,x,y,max,size,color){
  g.fillStyle=color;g.textAlign='center';g.textBaseline='middle';
  g.font='italic 800 '+size+'px "Barlow Condensed",sans-serif';
  g.fillText(label,x,y,max)
}
function wordmark(g,x,y,w,color){
  g.save();g.translate(x,y);g.scale(w/180,w/180);
  for(let i=0;i<3;i++){
    g.fillStyle=color;g.beginPath();g.moveTo(8+20*i,25-i*23);g.lineTo(120+26*i,-34-i*9);
    g.lineTo(90+26*i,8-i*8);g.lineTo(20+20*i,46-i*16);g.fill()
  }
  g.restore()
}
const columns=4,rows=8;
export function tile(index){
  const u=(index%columns)/columns,v=1-(Math.floor(index/columns)+1)/rows;
  return [u+.0016,v+.003,u+1/columns-.0016,v+1/rows-.003]
}
export function boardArt(scene){
  const {identity:id}=scene;
  return paintCanvas(2048,1024,g=>{
    for(let i=0;i<32;i++){
      const label=id.sponsors[i%id.sponsors.length];
      g.save();g.translate(i%4*512,Math.floor(i/4)*128);
      const cream=id.ink,deep='#062d35',red=id.primary,dark=id.dark;
      if(i<12){
        const paper=[deep,red,cream,dark][i%4];
        const ink=i%4===2?dark:cream;
        g.fillStyle=paper;g.fillRect(0,0,512,128);
        stripe(g,480,28,128,50,ink);stripe(g,512,10,128,50,ink);
        wordmark(g,-1,65,112,i%4===1?cream:red);
        text(g,label.toUpperCase(),270,67,314,79,ink)
      }else if(i===12||i===13){
        g.fillStyle=deep;g.fillRect(0,0,512,128);
        stripe(g,23,48,128,52,red);stripe(g,87,9,128,52,cream);
        stripe(g,480,45,128,52,red);stripe(g,540,36,128,52,red);
        text(g,(i===12?id.series:scene.name).toUpperCase(),252,67,358,98,cream)
      }else if(i<17){
        g.fillStyle=cream;g.fillRect(0,0,512,128);
        g.fillStyle=deep;g.fillRect(0,109,512,19);
        text(g,String((17-i)*50),256,59,295,122,deep);
        for(let j=0;j<17-i;j++)stripe(g,26+28*j,19,108,0,red)
      }else if(i===17||i===18){
        g.fillStyle=deep;g.fillRect(0,0,512,128);
        if(i===18){g.translate(512,0);g.scale(-1,1)}
        for(let k=0;k<4;k++){
          g.fillStyle=cream;g.beginPath();
          const x=k*128;
          for(const [a,b] of [[16,6],[66,6],[112,64],[66,122],[16,122],[62,64]])g.lineTo(x+a,b);
          g.fill()
        }
      }else if(i===19){
        g.fillStyle='#061f26';g.fillRect(0,0,512,128);
        for(let k=0;k<12;k++){
          g.fillStyle='#132e32';g.fillRect(4+k*43,4,36,120);
          g.fillStyle='#82c0c3';g.fillRect(4+k*43,6,36,4)
        }
      }else{
        g.fillStyle=i%2?deep:'#143c43';g.fillRect(0,0,512,128);
        g.fillStyle=red;g.fillRect(0,0,128,128);
        text(g,String(i-19).padStart(2,'0'),63,65,104,104,cream);
        text(g,label.toUpperCase(),309,67,310,73,cream)
      }
      g.restore()
    }
  })
}

export function crowdArt(seed){
  const rnd=random(seed),pick=a=>a[Math.floor(rnd()*a.length)];
  const shirts=['#e84435','#ee573d','#fec535','#347688','#fff5dc','#f3eacc','#c7ddde','#134654','#3e8682','#45596b','#172e36'];
  const skin=['#d89061','#c07e59','#edb78f','#8a5843','#e5a078','#714532'];
  return paintCanvas(2048,256,g=>{
    const oval=(x,y,w,h,paint)=>{
      g.fillStyle=paint;g.beginPath();g.ellipse(x,y,w,h,0,0,Math.PI*2);g.fill()
    };
    for(let row=0;row<2;row++)for(let i=0;i<28;i++){
      const x=35+i*73+(rnd()-.5)*8,y=row*128+41+rnd()*19;
      const cloth=pick(shirts),face=pick(skin),hair=pick(['#352524','#2c2327','#705340','#a16e45','#dcba87','#131a22']);
      g.save();g.beginPath();g.rect(i*73,row*128,73,128);g.clip();
      const tone=g.createLinearGradient(x-34,y,x+30,y);
      tone.addColorStop(0,cloth);tone.addColorStop(.4,cloth);tone.addColorStop(1,'#17242d');
      g.fillStyle=tone;g.beginPath();g.roundRect(x-31,y+23,62,85,[21,20,3,3]);g.fill();
      g.fillStyle=face;g.fillRect(x-8,y+12,16,19);oval(x,y,15,22,face);
      oval(x+1,y-11,16,14,hair);oval(x+11,y-4,5,12,hair);
      g.fillStyle='#492e26';g.fillRect(x-9,y,4,2);g.fillRect(x+4,y,4,2);g.fillRect(x-5,y+11,8,2);
      if(rnd()<.42){
        const cap=pick(shirts);
        oval(x,y-16,16,11,cap);oval(x-6,y-9,21,4,cap);
        g.fillStyle='#081820';g.fillRect(x-16,y-3,28,8)
      }
      if(rnd()<.25){
        g.strokeStyle=face;g.lineWidth=7;g.beginPath();g.moveTo(x+24,y+38);g.lineTo(x+31,y-13);g.stroke();
        oval(x+31,y-18,5,9,face)
      }
      g.fillStyle='rgba(16,30,40,.35)';g.fillRect(x-29,y+55,58,27);
      g.restore()
    }
  })
}

export function netArt(){
  const texture=paintCanvas(128,128,g=>{
    g.lineWidth=2;g.strokeStyle='#465656';
    for(let i=-4;i<=4;i++)for(const d of [-1,1]){
      g.beginPath();g.moveTo(i*32,0);g.lineTo(i*32+d*128,128);g.stroke()
    }
  });
  texture.wrapS=texture.wrapT=T.RepeatWrapping;
  return texture
}

export function startArt(){
  let current=-2;
  const canvas=paintCanvas(512,80,()=>{}),g=canvas.image.getContext('2d');
  function set(red){
    if(red===current)return;
    current=red;
    g.fillStyle='#101719';g.fillRect(0,0,512,80);
    for(let i=0;i<5;i++){
      const x=55+i*100;
      const gradient=g.createRadialGradient(x,40,4,x,40,39);
      gradient.addColorStop(0,red===-1?'#96ffc0':i<red?'#fff5b0':'#501b1c');
      gradient.addColorStop(.45,red===-1?'#42d78e':i<red?'#ff3e1f':'#38191b');
      gradient.addColorStop(.74,red===-1?'#133e32':i<red?'#b21f1c':'#231923');
      gradient.addColorStop(1,'#070e14');
      g.fillStyle=gradient;g.beginPath();g.arc(x,40,37,0,2*Math.PI);g.fill()
    }
    canvas.needsUpdate=true
  }
  set(0);return {canvas,set}
}
