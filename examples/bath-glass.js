import {CanvasTexture,SRGBColorSpace} from 'three';
import {random,TAU} from '../engine/math.js';

function sheet(w,h,draw){
  const c=document.createElement('canvas');c.width=w;c.height=h;
  const g=c.getContext('2d',{alpha:false});
  g.lineJoin='round';g.lineCap='round';draw(g);
  const texture=new CanvasTexture(c);texture.colorSpace=SRGBColorSpace;
  texture.anisotropy=4;return texture
}

// A leaded sunrise. The same panes form the visible window and the incident
// spectral filter for the pool floor, the changing surface and the haze.
export function roseGlass(lean=false){
  const seed=random(1932),n=lean?512:1024;
  return sheet(n,n,g=>{
    g.scale(n/1024,n/1024);g.translate(512,512);
    const lead='#0d2026',bone='#fffbd6';
    g.fillStyle=lead;g.fillRect(-512,-512,1024,1024);
    function spread(a,r,x=0,y=0){return [x+r*Math.cos(a),y+r*Math.sin(a)]}
    function paint(c,k=4){
      g.fillStyle=c;g.fill();g.lineWidth=k;
      g.strokeStyle=lead;g.stroke()
    }
    function circle(x,y,r,c,k){g.beginPath();g.arc(x,y,r,0,TAU);paint(c,k)}
    function tile(pts,c,k=4){
      g.beginPath();g.moveTo(...pts[0]);
      for(let j=1;j<pts.length;j++)g.lineTo(...pts[j]);
      g.closePath();paint(c,k)
    }
    function ring(r,t,m,colors,off=0,k=4){
      for(let i=0;i<m;i++){
        const a=off+TAU*i/m,b=off+TAU*(i+1)/m;
        g.beginPath();g.arc(0,0,t,a,b);g.arc(0,0,r,b,a,true);g.closePath();
        paint(colors[i%colors.length],k)
      }
    }
    ring(479,510,64,['#154263','#2b89a0','#1b637f','#1e728d']);
    ring(467,480,32,['#f9c673','#fff0b0','#ffde91']);
    ring(398,467,32,['#24497e','#177290','#0d6583','#348ca2']);
    for(let i=0;i<32;i++){
      const a=i/32*TAU;
      tile([spread(a,403),spread(a+.092,435),spread(a,466),spread(a-.092,435)],
        i%4===0?'#ffc751':i%2?'#8dcfc3':'#fbe7ad');
      circle(...spread(a,435),i%4?7:13,i%4?'#277e87':'#cf4d21',3)
    }
    ring(382,401,32,['#92dcdb','#edf9c7','#cdebe1']);
    circle(0,0,385,'#cee5d1',6);g.save();
    g.beginPath();g.arc(0,0,381,0,TAU);g.clip();
    const fills=['#ffe9a4','#f39b45','#fabe71','#fffab7','#f7a256','#e8672f','#ffdea0'];
    for(let i=0;i<30;i++){
      let a=i/30*TAU,b=a+TAU/30;
      for(let j=0;j<3;j++){
        const r=[86,202,314,485],q=(j%2?.053:0),p=(j%2?0:.053);
        tile([spread(a+q,r[j],0,-32),spread(b+q,r[j],0,-32),
          spread(b+p,r[j+1],0,-32),spread(a+p,r[j+1],0,-32)],
          fills[(i*3+j+Math.floor(seed()*2))%fills.length],3.7)
      }
    }
    circle(0,-32,145,'#e87224',7);circle(0,-32,134,'#ffb631',3);
    circle(0,-32,123,'#fff797',5);circle(0,-32,113,'#ffffde',2.8);
    const sea=['#e9ffff','#50caca','#0087a1','#306392','#133f6d','#165569','#2c9ca3','#8de0c2','#f8eab9'];
    for(let j=0;j<9;j++){
      function wave(x){
        return 34+j*42+Math.sin(x*.022+1.6*j)*11+Math.cos(x*.0109-.42*j)*17
      }
      const dx=105+j%2*34;
      for(let x=-510;x<480;x+=dx){
        const pts=[];
        for(let i=0;i<=12;i++)pts.push([x+i*dx/12,wave(x+i*dx/12)]);
        pts.push([x+dx,wave(x+dx)+96],[x,wave(x)+96]);
        tile(pts,Math.abs(x+dx/2)<74&&j%2===0?'#ffcd72':sea[(j+(seed()>.81?2:0))%sea.length])
      }
    }
    for(const [x,y,k,r] of [[-176,-169,1.08,-.29],[-248,-97,.62,-.13],[197,-106,.73,.27]]){
      g.save();g.translate(x,y);g.rotate(r);g.scale(k,k);
      g.beginPath();g.moveTo(-92,-13);g.quadraticCurveTo(-52,-34,0,2);
      g.quadraticCurveTo(58,-48,107,-27);g.quadraticCurveTo(39,-24,8,19);
      g.lineTo(-8,21);g.quadraticCurveTo(-44,-14,-92,-13);g.closePath();paint(bone,5);g.restore()
    }
    g.restore();
    // Fine load-bearing came and ties across the lead field.
    for(const y of [-310,-143,136,310]){
      const x=Math.sqrt(474*474-y*y);
      g.fillStyle='#19282d';g.fillRect(-x,y-3,x*2,6)
    }
    for(const x of [-219,219])g.fillRect(x-3,-408,6,816);
    g.globalAlpha=.064;
    for(let i=0;i<6200;i++){
      const a=seed()*TAU,r=Math.sqrt(seed())*502;
      g.fillStyle=seed()<.4?'#fff':'#372a12';
      g.beginPath();g.ellipse(...spread(a,r),.72+seed()*5.4,.4+seed()*1.7,a*.73,0,TAU);g.fill()
    }
  })
}
export function sideGlass(){
  return sheet(256,256,g=>{
    g.fillStyle='#fff7d5';g.fillRect(0,0,256,256);
    for(let i=0;i<4;i++)for(let j=0;j<4;j++){
      const x=i*64,y=j*64;
      g.lineWidth=3;g.strokeStyle='#293e41';
      g.fillStyle=['#a4d3d5','#dceae0','#8fc4cf','#efdfba'][(i*9+j*5)%4];
      g.fillRect(x,y,64,64);g.strokeRect(x,y,64,64);
      g.beginPath();g.moveTo(x,y+32);g.lineTo(x+32,y);g.lineTo(x+64,y+32);
      g.lineTo(x+32,y+64);g.closePath();
      g.fillStyle=i%2===j%2?'#eff4eb':'#ffe6b7';g.fill();g.stroke()
    }
  })
}

export function enamel(label,w=512){
  return sheet(w,128,g=>{
    g.fillStyle='#164551';g.fillRect(0,0,w,128);g.strokeStyle='#edcf85';
    g.lineWidth=4;g.strokeRect(7,7,w-14,114);
    g.lineWidth=1;g.strokeRect(15,15,w-30,98);
    g.font='bold 54px Arial';g.letterSpacing='8px';g.textAlign='center';g.textBaseline='middle';
    g.fillStyle='#fff7ca';g.fillText(label,w/2+4,68,w-50)
  })
}
