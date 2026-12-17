import {
  BufferAttribute,BufferGeometry,DoubleSide,Group,Mesh,RepeatWrapping,ShaderMaterial,
  SRGBColorSpace,TextureLoader
} from 'three';
import {installSectorCulling,sectorBounds as fitSector} from '../engine/sector-culling.js';
export {seesSector} from '../engine/sector-culling.js';
import {moon} from './portal-layout.js';

// Terrain derived from ©Kartverket, CC BY 4.0, adapted. See north/CREDITS.txt.
// The polar parameterisation is only a UV chart on the ground, never a camera
// projection. Portal and water passes see the very same ridges and occlusion.
function crags(room,alpine,detail,low){
  alpine.colorSpace=SRGBColorSpace;alpine.flipY=false;
  alpine.wrapS=RepeatWrapping;alpine.anisotropy=low?2:4;
  detail.wrapS=detail.wrapT=RepeatWrapping;
  return new ShaderMaterial({
    name:'Reinefjord · dusk',
    uniforms:{alpine:{value:alpine},detail:{value:detail},clock:room.time,surge:room.pulse},
    vertexShader:`
      varying vec3 p;
      varying vec2 chart;
      void main(){
        p=position;chart=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      uniform sampler2D alpine,detail;
      uniform float clock,surge;
      varying vec3 p;
      varying vec2 chart;
      void main(){
        vec3 col=texture2D(alpine,chart).rgb;
        // Fractures and fine cornices on steep, nearly vertical faces.
        // A whole number of turns keeps the rock texture continuous at the
        // meridian and avoids stretching its grain along steep faces.
        vec2 st=vec2(47.*chart.x+.016*p.y+.009*p.z,7.3*chart.y+.14*p.y+.023*p.x);
        vec3 stone=texture2D(detail,st).rgb-vec3(.535,.502,.706);
        float frost=smoothstep(.042,.18,col.b);
        float seam=dot(stone,vec3(.79,.74,.24));
        float rime=smoothstep(.066,.213,seam+.135*frost)*smoothstep(.68,10.,p.y);
        col*=1.+mix(1.34*seam,1.14*stone.b+.28*stone.g,frost);
        col+=vec3(.05,.074,.11)*rime*(1.-frost);
        vec3 sight=p-cameraPosition;
        float distance2=dot(sight,sight);
        vec3 dir=sight*inversesqrt(max(distance2,1.e-8));
        float forward=max(0.,dot(dir,normalize(vec3(${moon.join(',')}))));
        float range=smoothstep(520.,9800.,distance2);
        float haze=exp2(-max(p.y+.58,0.)*.29)*smoothstep(600.,4500.,distance2);
        vec3 air=vec3(.039,.083,.162)+vec3(.053,.085,.108)*pow(forward,13.);
        float glow=.5+.5*sin(p.x*.081-p.z*.053+clock*.12);
        col+=vec3(.004,.023,.016)*frost*glow*(.36+.64*surge);
        gl_FragColor=vec4(mix(col,air,.36*range+.41*haze),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

function landscape(root,bytes,material){
  const words=new Uint32Array(bytes,0,5),[magic,version,count,slices,rows]=words;
  if(magic!==0x4e524654||version!==1||count!==16||slices!==2048||rows!==256)
    throw Error('Unbekannte Geländeversion');
  const sin=new Float32Array(slices+1),cos=new Float32Array(slices+1);
  for(let i=0;i<=slices;i++){
    const a=2*Math.PI*(i%slices)/slices;
    sin[i]=Math.sin(a);cos[i]=Math.cos(a);
  }
  let offset=20;
  for(let piece=0;piece<count;piece++){
    const [nodes,length]=new Uint32Array(bytes,offset,2);offset+=8;
    if(!nodes||nodes>65535||!length||length%3||length>6*nodes*2||offset+nodes*6+length*2>bytes.byteLength)
      throw Error('Fehler in den Geländeabschnitten');
    const points=new Uint16Array(bytes,offset,3*nodes);offset+=6*nodes;
    const indices=new Uint16Array(bytes,offset,length);offset+=2*length;
    offset=(offset+3)&~3;
    for(let i=0;i<length;i++)if(indices[i]>=nodes)throw Error('Fehlerhafter Geländeindex');
    const pos=new Float32Array(nodes*3),uv=new Float32Array(nodes*2);
    for(let i=0;i<nodes;i++){
      const x=points[i*3],v=points[i*3+1]/rows,r=26+88*v;
      if(x>slices||v>1)throw Error('Fehlerhafte Geländekoordinate');
      pos[3*i]=r*sin[x];pos[3*i+1]=points[i*3+2]/1536-2;pos[3*i+2]=5+r*cos[x];
      uv[2*i]=x/slices+.5/4096;uv[2*i+1]=v+.5/1024;
    }
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new BufferAttribute(pos,3));
    geometry.setAttribute('uv',new BufferAttribute(uv,2));
    geometry.setIndex(new BufferAttribute(indices,1));
    geometry.computeBoundingSphere();
    const mesh=new Mesh(geometry,material);
    mesh.name='Kjerkfjorden '+piece;mesh.renderOrder=1;root.add(mesh);
  }
  if(offset!==bytes.byteLength)throw Error('Fehler in den Geländedaten');
}

function needles(room,bough){
  bough.flipY=false;
  return new ShaderMaterial({
    name:'Windsteg · Picea',side:DoubleSide,
    uniforms:{spray:{value:bough},clock:room.time,surge:room.pulse},
    vertexShader:`
      uniform float clock;
      attribute vec4 shoot;
      varying vec2 st;
      varying vec4 f;
      varying float air;
      void main(){
        st=uv;f=shoot;
        vec3 p=position;
        p.x+=.009*shoot.w*sin(clock*.81+p.x*.72+p.z*.17);
        air=smoothstep(21.,71.,length(cameraPosition-p));
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }
    `,
    fragmentShader:`
      uniform sampler2D spray;
      uniform float surge;
      varying vec2 st;
      varying vec4 f;
      varying float air;
      void main(){
        vec4 branch=texture2D(spray,st);
        vec3 col=vec3(.013,.012,.014)*(.49+.76*f.x);
        if(f.w>.001){
          if(branch.a<.32)discard;
          vec3 mask=clamp(branch.rgb/max(.58,branch.a),0.,1.);
          float frost=smoothstep(.54,.87,mask.g+.39*f.y);
          vec3 fir=vec3(.0026,.0062,.012)+vec3(.012,.036,.041)*mask.r;
          vec3 snow=vec3(.127,.218,.323)+vec3(.16,.18,.21)*f.z;
          col=mix(fir,snow,frost)*(.21+.83*f.x);
          col+=vec3(.005,.021,.013)*frost*surge;
        }
        col=mix(col,vec3(.048,.096,.156),air*.67);
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
}

// Each tree is grown once from a seed. Short ascending top shoots, a tapered
// stem, and drooping lateral boughs occupy real positions around the trunk.
// A branch consists of two inclined sprays where parallax is strongest.
function wood(root,bytes,material){
  const plants=new Float32Array(bytes),sectors=Array.from({length:8},()=>[]);
  if(!plants.length||plants.length%6||plants.length>4096*6)throw Error('Fehler in den Baumdaten');
  const tau=Math.PI*2;
  for(let i=0;i<plants.length;i+=6){
    const x=plants[i],y=plants[i+1],z=plants[i+2],h=plants[i+3];
    const seed=plants[i+4],sun=plants[i+5];
    if(!Number.isInteger(seed)||seed<0||seed>16777215||!Number.isFinite(x+y+z+h+sun)||h<=0||h>30||sun<0||sun>1)
      throw Error('Fehlerhafter Baum');
    const sides=h>2.52?2:1,limbs=(sides===2?65:h>1.3?38:22)+(seed%9);
    const sector=Math.floor((Math.atan2(x,z-5)/tau+1)*8)%8;
    sectors[sector].push({x,y,z,h,seed,sides,limbs,sun:plants[i+5]});
  }
  for(const trees of sectors){
    const quads=trees.reduce((count,t)=>count+5+t.sides*t.limbs,0);
    const pos=new Float32Array(quads*12),uv=new Uint16Array(quads*8);
    const tint=new Uint8Array(quads*16),indices=new Uint16Array(quads*6);
    if(quads*4>65535)throw Error('Zu viele Äste im Abschnitt');
    let index=0,offset=0;
    function vertex(x,y,z,u,v,sky,snow,sun,tip){
      const i=index++;
      pos[3*i]=x;pos[3*i+1]=y;pos[3*i+2]=z;
      uv[2*i]=Math.round(65535*u);uv[2*i+1]=Math.round(65535*v);
      tint[4*i]=Math.min(255,255*sky);tint[4*i+1]=Math.min(255,255*snow);
      tint[4*i+2]=255*sun;tint[4*i+3]=255*tip;
    }
    function quad(){
      indices[offset++]=index-4;indices[offset++]=index-3;indices[offset++]=index-2;
      indices[offset++]=index-4;indices[offset++]=index-2;indices[offset++]=index-1;
    }
    for(const tree of trees){
      const {x,y,z,h,sides,limbs,sun}=tree;
      let seed=tree.seed;
      const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
      const phase=tau*rand(),girth=.011+.009*rand(),radius=h*(.137+.083*rand());
      const dx=h*(.08*rand()-.036),dz=h*(.076*rand()-.047);
      const snow=.06+.89*rand(),crown=.66+.24*rand(),density=.57+.48*rand();
      for(let j=0;j<5;j++){
        for(const k of [0,1,3,2]){
          const a=tau*(j+(k&1))/5,t=k>>1,r=(1-.92*t)*girth*h;
          vertex(x+dx*t+r*Math.sin(a),y+t*h,z+dz*t+r*Math.cos(a),0,0,.39+.53*t,0,0,0);
        }
        quad();
      }
      for(let i=0;i<limbs;i++){
        const t=(i+rand()*.78)/limbs,rise=.992-crown*t;
        const a=phase+i*2.39996+.96*rand(),s=Math.sin(a),c=Math.cos(a);
        const length=radius*(.123+.94*t**.73)*(.64+.58*rand())*(1-.13*t**9);
        const top=y+rise*h,startX=x+rise*dx,startZ=z+rise*dz;
        const end=top+length*(.41-.80*t+.27*(rand()-.5));
        const sag=.013*h+length*(.49+.34*rand());
        const brightness=density*(.38+.69*rise)*(.74+.46*rand());
        const load=snow*(.55+.47*rise)*(.66+.51*rand());
        const direct=sun*(.18+.82*Math.max(0,.981*c-.195*s));
        for(let side=0;side<sides;side++){
          const cell=(rand()*16)|0,u=(cell%4)/4,v=(cell>>2)/4;
          const wing=(side?1:sides===1&&rand()>.5?1:-1)*length*(.36+.19*rand());
          for(const k of [0,1,3,2]){
            const f=k&1,g=k>>1,reach=length*f,lateral=(g-.12)*wing;
            vertex(startX+reach*s+lateral*c,(f?end:top)+sag*(.12-g),startZ+reach*c-lateral*s,
              u+(.01+.98*f)/4,v+(.01+.98*g)/4,brightness*(f?1:.49),load,direct,.05+f*.81);
          }
          quad();
        }
      }
    }
    const geometry=new BufferGeometry();
    geometry.setAttribute('position',new BufferAttribute(pos,3));
    geometry.setAttribute('uv',new BufferAttribute(uv,2,true));
    geometry.setAttribute('shoot',new BufferAttribute(tint,4,true));
    geometry.setIndex(new BufferAttribute(indices,1));
    geometry.computeBoundingSphere();
    const mesh=new Mesh(geometry,material);
    mesh.name='Fjordfichten';geometry.boundingSphere.radius+=.013;root.add(mesh);
  }
}

// The terrain is centred five metres down the pier. Nine millimetres
// of branch sway plus the ridge seam allowance are in patch-local units.
const sector={origin:[0,5],margin:.015};
export function sectorBounds(mesh){return fitSector(mesh,sector)}

const asset=name=>new URL('./north/'+name,import.meta.url);
async function readMesh(name){
  const response=await fetch(asset(name));
  if(!response.ok)throw Error('Gelände konnte nicht geladen werden');
  return response.arrayBuffer();
}

export async function range(room,noise,low){
  const root=new Group(),resources=new Set(),loader=new TextureLoader();
  root.name='Lofoten';
  let restore;
  async function load(name){
    const map=await loader.loadAsync(asset(name).href);
    map.name=name;resources.add(map);
    return map;
  }
  function dispose(){
    restore?.();restore=null;root.removeFromParent();
    for(const mesh of root.children)mesh.geometry.dispose();
    for(const resource of resources)resource.dispose();
    resources.clear();root.clear();
  }
  try{
    const loaded=await Promise.allSettled([readMesh('range.bin'),load('ridge.webp'),load('relief.webp'),
      readMesh('spruce.bin'),load('bough.webp')]);
    for(const item of loaded)if(item.status==='rejected')throw item.reason;
    const [mesh,alpine,detail,plants,bough]=loaded.map(item=>item.value);
    const material=crags(room,alpine,detail,low);resources.add(material);
    landscape(root,mesh,material);
    const fir=needles(room,bough);resources.add(fir);
    wood(root,plants,fir);
    room.scene.add(root);restore=installSectorCulling(room.scene,root,{...sector,target:room.mirror?.target});
    return dispose;
  }catch(error){dispose();throw error}
}
