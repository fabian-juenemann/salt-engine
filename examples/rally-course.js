import * as T from 'three';
import {routeAt} from './rally-land-plan.js';
import {BreakawayParts} from '../engine/breakaway.js';

// Gate poles, timber rails, deformable strips and parts share just one box
// buffer. A broken rail stays at rest after the short local simulation.
export class Course{
 constructor({scene,profile,lighting,sky,ground,contacts}){
   const {world,barriers}=profile,posts=world.path.length*2;
   const boxes=new T.BoxGeometry(1,1,1);
   const mat=lighting.surface({name:'Cut timber',vertexColors:true,roughness:.71,filter:sky,
     paint:`vec2 fiber=vec2(dot(P,vec3(.143,1.42,.093)),P.y*9.7+P.x*.42);
       float dry=.65*texture2D(saltNoise,fiber*.044).r+.35*texture2D(saltNoise,fiber*.009).r;
       base*=.69+.55*dry;ao*=.90+.10*smoothstep(-.21,.2,N.y);
     `});
   const batch=this.mesh=new T.InstancedMesh(boxes,mat,posts*5+barriers.length*6);
   const dummy=new T.Object3D(),color=new T.Color(),board=new Map();
   let index=0;
   const box=(x,y,z,angle,w,h,l,c,roll=0)=>{
     dummy.position.set(x,y,z);dummy.scale.set(w,h,l);
     dummy.rotation.set(0,angle,roll,'YXZ');dummy.updateMatrix();
     batch.setMatrixAt(index,dummy.matrix);batch.setColorAt(index,color.setHex(c));return index++
   };
   const sample={};
   this.contacts=contacts;
   for(let i=0;i<world.path.length;i++){
     const [x,z]=world.path[i],{yaw}=routeAt(world,z);
     const width=world.width*.5+.42;
     for(const side of [1,-1]){
       const u=x+side*Math.cos(yaw)*width,v=z-side*Math.sin(yaw)*width,y=ground.sample(u,v,sample).height;
       const start=i===0||i===world.path.length-1;
       const coat=start?0xefe9db:0xe49936;
       box(u,y+.92,v,yaw,.082,2.1,.115,0x735132);
       box(u,y+1.235,v,yaw,.231,1.533,.134,0x161b18);
       box(u,y+1.725,v,yaw,.24,.46,.151,coat);
       box(u,y+1.351,v,yaw,.24,.062,.157,coat);
       box(u,y+.751,v,yaw,.24,.071,.157,0xe4ddca);
     }
   }
   for(const {z,side,gap} of barriers){
     const {x,yaw}=routeAt(world,z),w=world.width*.5+.6-gap,mid=side*(w*.5+gap);
     const c=Math.cos(yaw),s=Math.sin(yaw),u=x+mid*c,v=z-mid*s;
     const h=ground.sample(u,v,sample).height;
     const id=contacts.add({x:u,z:v,width:w,length:.29,yaw,minY:h-.26,maxY:h+1.22,breakSpeed:3.34,damping:.154});
     const pieces=[];
     for(const j of [-1,1]){
       const a=j*(w/2-.155);
       pieces.push(box(u+c*a,h+.5,v-s*a,yaw,.098,1.16,.124,0x7d684b));
       const d=j*w*.25;
       pieces.push(box(u+c*d,h+.52,v-s*d,yaw,w*.506,.115,.1,0xa88258));
       pieces.push(box(u+c*d,h+.916,v-s*d,yaw,w*.506,.212,.127,j===1?0xebdfc5:0xb53f23))
     }
     board.set(id,pieces)
   }
   batch.count=index;batch.name='Checkpoints and breakable rails';
   this.parts=new BreakawayParts(batch,ground);
   for(const [id,pieces] of board)this.parts.bind(id,pieces);
   batch.frustumCulled=false;scene.add(batch)
 }
 get hits(){return this.parts.hits}
 get broken(){return this.parts.broken}
 get moving(){return this.parts.moving}
 hit(e){this.parts.hit(e)}
 step(dt){this.parts.step(dt)}
 reset(){this.contacts.reset();this.parts.reset()}
 dispose(){
   this.parts.dispose();
   this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.dispose()
 }
}
