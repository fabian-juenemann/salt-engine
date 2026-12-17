import {Shape,Path,ShapeGeometry,Mesh,MeshBasicMaterial,PlaneGeometry,Group,BoxGeometry} from 'three';

export const pool=[-4.25,-7.5,4.25,7.5],room=[-7.35,-11.75,7.35,11.75];
export const sunlight=[-.222,.436,-.884],sunEnergy=[9.4,8.15,6.65];
export const roseY=5.28,radius=3.36,shoulder=5.6,crown=9.67;
export const bay=23.5/8;
export function arch(t,inset=0){
  return [(7.35-inset)*Math.cos(t),shoulder+(crown-shoulder-inset)*Math.sin(t)]
}
export function endWall(hole=true){
  const s=new Shape();
  s.moveTo(-7.35,.17);s.lineTo(7.35,.17);
  for(let i=0;i<=56;i++)s.lineTo(...arch(i*Math.PI/56));
  s.closePath();
  if(hole){
    const p=new Path();p.absarc(0,roseY,radius,0,Math.PI*2,true);
    s.holes.push(p)
  }
  return new ShapeGeometry(s,48)
}
// Boundary charts use the same positions and directions as the visible slabs.
export const panels=[];
function panel(id,origin,u,v,color,finish,density=15){
  const dimension=a=>Math.ceil(Math.hypot(...a)*density/4)*4;
  panels.push({id,origin,u,v,color,finish,width:dimension(u),height:dimension(v)})
}
panel('bottom',[-4.25,-2.35,7.5],[8.5,0,0],[0,0,-15],0x91cfcd,'basin',19);
panel('north',[-4.25,-2.35,-7.5],[8.5,0,0],[0,2.6,0],0x9acaC6,'basin');
panel('south',[4.25,-2.35,7.5],[-8.5,0,0],[0,2.6,0],0x9acaC6,'basin');
panel('west',[-4.25,-2.35,7.5],[0,0,-15],[0,2.6,0],0xa7d7ca,'basin');
panel('east',[4.25,-2.35,-7.5],[0,0,15],[0,2.6,0],0xa7d7ca,'basin');
panel('front',[-7.35,.25,-7.5],[14.7,0,0],[0,0,-4.25],0xc6b68e,'deck',20);
panel('back',[-7.35,.25,11.75],[14.7,0,0],[0,0,-4.25],0xc6b68e,'deck',20);
panel('port',[-7.35,.25,7.5],[3.1,0,0],[0,0,-15],0xc6b68e,'deck',20);
panel('starboard',[4.25,.25,7.5],[3.1,0,0],[0,0,-15],0xc6b68e,'deck',20);
for(const s of [-1,1]){
  const dir=s===-1?'left':'right';
  panel(dir,[s*7.35,.25,-s*11.75],[0,0,s*23.5],[0,5.35,0],0x93aa94,'dado',16)
}
export function boundary(p,material,detail=1){
  const g=new PlaneGeometry(1,1,detail,detail),o=new Mesh(g,material);
  const a=g.attributes.position,n=g.attributes.normal;
  const [x,y,z]=p.origin,[a1,a2,a3]=p.u,[b1,b2,b3]=p.v;
  for(let i=0;i<a.count;i++){
    const u=a.getX(i)+.5,v=a.getY(i)+.5;
    a.setXYZ(i,x+u*a1+v*b1,y+u*a2+v*b2,z+u*a3+v*b3)
  }
  if(n)g.computeVertexNormals();
  o.name=p.id;return o
}
export function stair(i){
  // Thirteen treads in the near left corner, rising towards the deck.
  return [-3.02, .25-.2*i,7.5-(i-.5)*.303]
}
export function proxy(){
  const root=new Group();
  const mat=color=>new MeshBasicMaterial({color});
  const box=(x,y,z,w,h,d,c,rot=0)=>{
    const o=new Mesh(new BoxGeometry(w,h,d),mat(c));o.position.set(x,y,z);o.rotation.z=rot;root.add(o)
  };
  for(const p of panels)root.add(boundary(p,mat(p.color)));
  for(const s of [-1,1]){
    const a=new Mesh(endWall(s<0),mat(0xe4cfad));
    a.position.z=s*11.75;root.add(a);
    for(let i=0;i<=8;i++){
      const z=bay*i-11.75;
      box(s*6.28,2.8,z,.42,5.5,.5,0x89a796);
      box(s*6.28,.6,z,.74,.7,.76,0x276873);
      if(i<8){
        box(s*6.91,.73,z+bay*.5,.6,.16,2.05,0xa26b47);
        box(s*7.09,1,z+bay*.5,.23,.7,1.8,0x794936)
      }
    }
    box(s*6.8,3.8,0,1.33,.27,23.5,0xc8ab88);
    box(s*4.44,.25,0,.37,.09,15.2,0xffffee);
    box(0,.25,s*7.68,9.24,.09,.38,0xffffee)
  }
  for(let i=1;i<=12;i++){
    const [x,y,z]=stair(i),h=y+2.35;
    box(x,y-h*.5,z,1.5,h,.303,0xaed1c8)
  }
  for(let j=0;j<20;j++){
    const [x,y]=arch(Math.PI*j/20),[a,b]=arch(Math.PI*(j+1)/20);
    box((x+a)*.5,(y+b)*.5,0,Math.hypot(x-a,y-b)+.02,.08,23.5,0xddcfa9,Math.atan2(b-y,a-x))
  }
  return root
}
