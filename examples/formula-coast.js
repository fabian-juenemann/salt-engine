import {coastalWater} from '../engine/moving-fleet.js';
import * as T from 'three';
import {lightGLSL,outputGLSL} from '../engine/lighting.js';
import {clamp,lerp,random,smooth} from '../engine/math.js';
import {canopyMask,spriteGrove} from '../engine/sprite-grove.js';
import {Batch,local} from './formula-shape.js';

const u=value=>({value});
function water(owner,env,light){
  const g=new T.PlaneGeometry(6200,6200);
  g.rotateX(-Math.PI*.5);g.translate(-150,0,0);
  owner.mesh(g,owner.keep(coastalWater(light,env)),'Mare')
}

// A coarse grid only for the surrounding landscape. Within the track walls
// geometry and tyre contact both use the finer, banked station data.
function terrain(owner,scene,t,sun,light,maps){
  const {min,max,sin,cos,floor}=Math,w=t.wall,node=t.nodes;
  const left=min(...node.map(a=>a.x))-220,right=max(...node.map(a=>a.x))+40;
  const front=max(...node.map(a=>a.z))+170,back=min(...node.map(a=>a.z))-110;
  const step=8,n=1+Math.ceil((right-left)/step),m=1+Math.ceil((front-back)/step);
  const grove=owner.keep(canopyMask(sun,{left,back,width:step*(n-1),length:step*(m-1)}));
  const pos=new Float32Array(n*m*3),indices=[];
  const phase=scene.world.seed*.37,pt={};
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    const x=left+i*step,z=back+j*step,p=t.coarse(x,z,pt);
    const u=Math.hypot(x-p.x,z-p.z),edge=u-w;
    const c=sin(.092*x+phase)*cos(z*.073)+.44*sin(z*.194-.074*x);
    const shape=sin(.023*x+.012*z)*cos(.023*z)+.61*sin(.017*z-.019*x);
    const crest=.5+.24*shape+.23*c;
    const at=p.y+clamp(p.u,-w,w)*p.bank-1.11;
    const shoulder=smooth(3,47,edge),ridge=smooth(8,162,edge);
    const rise=17*crest*shoulder+(13+52*crest)*ridge;
    let y=at+rise+.25*c;
    if(p.s>t.tunnel[0]-25&&p.s<t.tunnel[1]+25)y+=21*smooth(3,37,edge);
    const shore=max(x-16,-393-z+.16*x+24*shape,-835-x,z-615+30*c);
    y=lerp(y,-8,smooth(-22,19,shore)*smooth(-6,13,edge));
    if(p.s>t.bridge[0]&&p.s<t.bridge[1])y=lerp(y,-10,smooth(0,22,min(p.s-t.bridge[0],t.bridge[1]-p.s)));
    if(x>26&&z> -245)y=-9;
    if(edge<4)y=min(y,at-.48);
    const base=i+n*j;
    pos.set([x,y,z],base*3);
    if(i<n-1&&j<m-1)indices.push(base,base+n,base+1,base+1,base+n,base+n+1)
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.BufferAttribute(pos,3));geo.setIndex(indices);geo.computeVertexNormals();
  const mat=owner.keep(new T.ShaderMaterial({name:'Costa | escarpment',
    uniforms:{...light.uniforms,stone:u(maps[scene.materials.rock]),grass:u(maps[scene.materials.grass]),
      shadeTile:u(grove.map),shadeRange:u(grove.offset)},
    vertexShader:`
      varying vec3 P,N;
      void main(){
        P=position;N=normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader:lightGLSL+`
      varying vec3 P,N;
      uniform sampler2D stone,grass,shadeTile;
      uniform vec4 shadeRange;
      void main(){
        vec3 n=normalize(N),V=normalize(cameraPosition-P);
        float d=distance(cameraPosition,P);
        float scrub=noiseAt(P.xz*.00072);
        vec3 rock=texture2D(stone,(P.xz+P.y*vec2(.72,.87))*.056).rgb*vec3(2.48,2.1,1.66);
        vec3 sod=texture2D(grass,P.xz*.072).rgb*mix(vec3(.33,.56,.14),vec3(.88,.81,.39),scrub);
        float slope=smoothstep(.57,.91,n.y-.15*scrub)*smoothstep(.22,4.,P.y);
        vec3 c=mix(rock,sod,slope);
        float shade=texture2D(shadeTile,(P.xz-shadeRange.xy)*shadeRange.zw).r;
        c*=.45+.32*scrub+.64*saltEnergy*max(0.,dot(n,saltSun));
        c*=1.-.7*shade;
        c*=.65+.35*smoothstep(.04,1.5,P.y);
        gl_FragColor=vec4(airPerspective(c,-V,d)*saltExposure,1.);
      `+outputGLSL+`}`
  }));
  owner.mesh(geo,mat,'Macchia mediterranea');
  // Skirt inaccessible land beneath the road, and support the elevated
  // asphalt ribbon over the water with an uninterrupted concrete deck.
  const sides=new Batch(sun),cliff=new Batch(sun),width=w+.02;
  for(let i=0;i<t.count;i+=3){
    const p=node[i],q=node[min(i+3,t.count)%t.count];
    if(p.s>t.bridge[0]-3&&p.s<t.bridge[1]+1)continue;
    for(const dir of [-1,1]){
      const x=dir*width;
      const a=local(p,x,-.06),b=local(q,x,-.06);
      sides.quad(a,b,local(q,x+dir*.94,-12),local(p,x+dir*.94,-12),'#d0b38c',dir>0 ? .71:.42,[0,0,1,1])
    }
  }
  sides.send(owner,owner.basic({map:maps[scene.materials.rock]}),'Riviera');
  // One rough shell encases the illuminated gallery. The opening remains
  // unobstructed even if a course edit moves the tunnel into a valley.
  const [a,b]=t.tunnel,count=Math.ceil((b-a)/6);
  function lid(j,k){
    const f=j/count,p=t.at(lerp(a,b,f)),h=Math.sin(Math.PI*f);
    const o=Math.abs(k),x=k*(w+12+4*h);
    const y=lerp(15.7+17*h,-1.7,o**2)+Math.sin(k*11+j*1.7)*1.31;
    return local(p,x,y)
  }
  for(let i=0;i<count;i++)for(let k=-4;k<4;k++){
    const x=k*.25,z=x+.25;
    cliff.quad(lid(i,x),lid(i,z),lid(i+1,z),lid(i+1,x),'#f1bc8f',1.62+.42*sin(i*1.3+x),[x*3,i*.42,z*3,(i+1)*.42])
  }
  cliff.send(owner,owner.basic({map:maps[scene.materials.rock]}),'Galleria');
  function height(x,z){
    const a=clamp((x-left)/step,0,n-1.001),b=clamp((z-back)/step,0,m-1.001);
    const i=floor(a),j=floor(b),f=a-i,h=b-j,k=3*(j*n+i)+1;
    const at=pos[k],d=pos[k+3*n+3];
    return f+h<1?at+(pos[k+3]-at)*f+(pos[k+3*n]-at)*h:d+(pos[k+3]-d)*(1-h)+(pos[k+3*n]-d)*(1-f)
  }
  return {height,shade:grove.shade}
}

const crops=[[0,0,128],[128,0,128],[256,0,320],[576,0,320],[896,0,128],[0,512,640],[640,512,384]];
function orchard(owner,light,scene,t,sheet,maps,{height,shade}){
  // Axial sprites keep fine canopy silhouettes while varying the side of
  // light in world space. No sorting. No distance thresholds or pop-in.
  const {world}=scene,rng=random(world.seed),p={},b={},placements=[];
  const total=world.trees+world.shrubs;
  for(let i=0;i<total;i++){
    const bush=i>=world.trees;
    for(let trial=0;trial<14;trial++){
      const s=t.length*rng(),side=rng()<.5?-1:1;
      if(s>t.bridge[0]-4&&s<t.bridge[1]+4)continue;
      if(s>t.tunnel[0]-2&&s<t.tunnel[1]+2)continue;
      const offset=side*(t.wall+2.7+rng()**1.84*(bush?34:88));
      if(offset<0&&offset> -36&&(s<world.pits.to+3||s>t.length+world.pits.from-3))continue;
      if(Math.abs(offset)<t.wall+17&&world.stands.some(([a,c,d])=>side===d&&a*t.length-3<s&&c*t.length+3>s))continue;
      t.at(s,offset,p);
      const y=height(p.x,p.z);
      if(y<.94)continue;
      t.project(p.x,p.z,b);
      if(Math.hypot(b.x-p.x,b.z-p.z)<t.wall+2.3)continue;
      const j=bush?6:rng()<.26?5:Math.floor(5*rng());
      const h=bush?1+rng()*2.9:j===5?4.7+4*rng():8+10*rng();
      const width=h*crops[j][2]/512*(.89+.19*rng());
      shade(p.x,p.z,h,width);
      placements.push({s,x:p.x,y:y-h*.052,z:p.z,tile:j,height:h,width,gain:.81+.58*rng(),flip:rng()<.5});
      if(!bush&&Math.abs(offset)<t.wall+25)sheet.cast(s,offset,h+y-p.y,.24*width,.71);
      break
    }
  }
  placements.sort((a,b)=>a.s-b.s);
  const tiles=crops.map(([x,y,w])=>[(x+2)/1024,1-(y+509)/1024,(x+w-2)/1024,1-(y+3)/1024]);
  const grove=owner.keep(spriteGrove(light,maps.foliage,tiles,placements,{name:'Pineta',pad:22}));
  for(const mesh of grove.meshes)owner.root.add(mesh);
  return placements.length
}
function peaks(owner,sun,seed){
  const distant=new Batch(sun),noise=random(seed);
  for(let row=0;row<2;row++){
    const steps=168,offset=4.5*row,range=710+267*row;
    const at=i=>{
      const a=i/steps*Math.PI*2;
      const peak=1.1+.44*Math.sin(5*a+offset)+.31*Math.sin(11*a+.5)+.19*Math.sin(29*a+offset)+noise()*.18;
      const h=(81+row*55)*peak*clamp(.65-Math.sin(a)*.58,.13,1.3);
      return [-260+Math.sin(a)*range,h,Math.cos(a)*range]
    };
    const base=at(0);
    let p=base;
    for(let i=1;i<=steps;i++){
      const q=i===steps?base:at(i);
      const g=.54+noise()*.24;
      const a=[p[0],-12,p[2]],b=[q[0],-12,q[2]],c='#7b8083';
      distant.tri(a,b,p,c,g);
      distant.tri(p,b,q,c,g+.1);
      p=q
    }
  }
  distant.send(owner,owner.basic(),'Monti')
}
export function buildCoast(owner,scene,t,sun,light,maps,sheet){
  water(owner,scene.environment,light);
  const land=terrain(owner,scene,t,sun,light,maps);
  peaks(owner,sun,scene.world.seed);
  return orchard(owner,light,scene,t,sheet,maps,land)
}
