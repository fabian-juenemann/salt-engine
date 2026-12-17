import {
  BoxGeometry,BufferAttribute,BufferGeometry,Color,CylinderGeometry,DoubleSide,
  Group,IcosahedronGeometry,Mesh,PlaneGeometry,Vector4
} from 'three';
import {staticBatch} from '../engine/batches.js';
import {StripMask} from '../engine/strip-mask.js';
import {stripGeometry,stripLod,stripLineGLSL,StripVisibility} from '../engine/strip-geometry.js';
import {loadMaterialSet} from '../engine/material-set.js';
import {TerrainScars} from '../engine/terrain-scars.js';
import {StripGround,StripTrail,stripOffset as edgeDist,stripX as pointX} from '../engine/strip-ground.js';
import {imagePolicy} from '../engine/image-policy.js';
import {ImageBank} from '../engine/image-bank.js';
import {disposeTree,textureBytes} from '../engine/lifetime.js';
import {clamp,lerp,random,smooth,TAU} from '../engine/math.js';
import {planLand,routeAt} from './rally-land-plan.js';

const U=value=>({value}),trackSpan=20;
const sine=Math.sin,cosine=Math.cos;

// The road mesh, tyres, barriers and respawn points use the same height field.
// A slight crown, a drainage dip and the rolling shoulders meet without steps.
function elevation(line,d,z,half){
  const a=Math.abs(d),e=a-half;
  const crown=-.067*Math.min(1,a*a/(half*half));
  const rough=line.material==='asphalt'?.0015:.006;
  const ruts=1-smooth(.09,.44,Math.abs(a-.93));
  const y=line.y+crown+rough*(sine(z*1.1+d*.67)+sine(z*.39-d*1.4)-ruts*1.49);
  if(e<=0)return y;
  const edge=smooth(0,2.1,e),bank=smooth(.3,9,e);
  const ripple=sine(z*.13+d*.27)+.52*sine(z*.36-d*.54)+.22*sine(z*1.04+d*1.2);
  const undulation=sine(z*.021+d*.09)+.53*sine(z*.058-d*.27);
  const verge=y+edge*(.073*ripple-.13)+bank*(.43*ripple+1.17*undulation);
  if(d<0){
    const lift=smooth(1.7,23,e)*(3.45+2.28*sine(z*.033)+1.2*sine(z*.067));
    return verge+lift+smooth(9,115,e)*(26+9*sine(z*.021+d*.071)+7*cosine(z*.038)-4*undulation)
  }
  const bluff=10+16*smooth(-.52,.83,sine(z*.015-1.6))+2.6*sine(.057*z);
  return lerp(verge,-7+ripple,smooth(bluff,bluff+24,e))
}
function newRoad(world){
  return new StripGround(world,{
    height:elevation,
    material(line,d,z,half){
      const e=Math.abs(d)-half;
      return e<0?line.material:e<1.6?'gravel':e<3?'dirt':'grass'
    },
    water:(x,z,wet)=>wet>.28?wet*wet*.005*smooth(.52,.96,sine(.43*z+.2*x)*cosine(.37*x)):0
  })
}

class LooseGround extends TerrainScars{
  get wetness(){return this.ground.wetness}
  set wetness(v){
    if(!Number.isFinite(v))throw TypeError('Expected finite road wetness');
    this.ground.wetness=clamp(v)
  }
}

// One R8 strip stores tyre impressions for the entire route (512 KiB at
// full resolution). Several simulation steps share one upload before drawing.
function rubber(world,ground,maxTexture){
  const length=world.path.at(-1)[1]+128;
  const mask=new StripMask({width:128,height:4096,maxTexture,partial:true,name:'Rally tyre tracks'});
  const {width:w,height:h}=mask;
  const line={};
  let recorded=0;
  function paint(x,z,power){
    routeAt(world,z,line);
    const u=(edgeDist(line,x)/trackSpan+.5)*w,v=(z+56)/length*h;
    if(u<1.5||v<1.5||u>=w-1.5||v>=h-1.5)return;
    mask.dab(u,v,power)
  }
  const path=new StripTrail({lanes:4,stamp:paint,
    segment(x,z,toX,toZ,strength,lane,loose){
      ground.track({x,z,toX,toZ,radius:.155,depth:loose?.007:0,rim:loose?.001:0,strength,lane});
      recorded=ground.count
    }
  });
  function update(pose){
    if(!pose?.wheels)return;
    if(!ground.count&&recorded){mask.clear();path.reset();recorded=0}
    for(let i=0;i<4;i++){
      const wheel=pose.wheels[i];
      if(!wheel?.grounded){path.reset(i);continue}
      const {x,z,material}=wheel,loose=material!=='asphalt',slip=clamp(wheel.skid||0);
      const mark=(loose||slip>=.08)&&(i>=2||slip>=.32);
      path.move(i,x,z,mark?(loose?.45+.48*slip:.18+.81*slip):0,loose)
    }
  }
  return {map:mask.texture,mask,update,length}
}

// A small footprint field lets the moving sun cast overlapping canopy shadows
// across both shoulders. No per-tree light pass or framebuffer is required.
function forestFloor(world,lean,maxTexture){
  const radius=Math.max(210,...world.path.map(p=>Math.abs(p[0])+138));
  const span=world.path.at(-1)[1]+290;
  const canopy=new StripMask({width:lean?384:768,height:lean?1024:2048,maxTexture,name:'Rally canopy footprints'});
  const {width:w,height:h}=canopy;
  const rect=new Vector4(.5,142/span,1/(radius*2),1/span);
  function paint(x,z,r,strength){
    const u=(x*rect.z+rect.x)*w,v=(z*rect.w+rect.y)*h;
    canopy.ellipse(u+.5,v+.5,r*w*rect.z,r*h*rect.w,a=>255*(clamp(1.25*a)*strength))
  }
  // Root contact needs finer detail than the field spanning the whole forest.
  const roots=new StripMask({width:lean?160:256,height:lean?2048:4096,maxTexture,name:'Rally ground contact'});
  const line={},dz=roots.height/(world.path.at(-1)[1]+128);
  function stain(x,z,r,power){
    routeAt(world,z,line);
    const u=(.5+edgeDist(line,x)/56)*roots.width,v=(z+56)*dz;
    roots.ellipse(u,v,r*roots.width/56+.46,r*dz+.49,a=>a*a*power*255)
  }
  return {rect,map:canopy.texture,paint,contact:roots.texture,stain,dispose(){canopy.dispose();roots.dispose()}}
}

function roadMaterial(world,lighting,sky,maps,tracks,floor,wet,lean){
  return lighting.surface({
    name:'Rally road, gravel and wet shoulders',vertexColors:true,filter:sky,wet:false,soft:false,
    uniforms:{rAsphalt:U(maps.asphalt),rGravel:U(maps.gravel),rDirt:U(maps.dirt),rGrass:U(maps.grass),
      rRock:U(maps.rock),rNorm:U(maps.normal),rWidth:U(world.width*.5),rWet:wet,
      rMarks:U(tracks.map),rInv:U(1/tracks.length),rSunMask:U(floor.map),rContact:U(floor.contact),rRect:U(floor.rect),
      rVerge:U(new Color(world.grass)),rLine:U(new Color(world.markers))},
    vertexHeader:'attribute vec2 saltStripOffset;',
    deform:'pos.xy+=saltStripOffset*smoothstep(154.,278.,abs(cameraPosition.z-pos.z));',
    fragmentHeader:stripLineGLSL+`
uniform sampler2D rAsphalt,rGravel,rDirt,rGrass,rRock,rNorm,rMarks,rSunMask,rContact;
uniform float rWidth,rWet,rInv;
uniform vec3 rVerge,rLine;
uniform vec4 rRect;`,
    paint:`
    vec2 p=P.xz;
    float d=abs(vUV.x);
    vec2 uvMark=vec2(vUV.x*.05+.5,(p.y+56.)*rInv);
    float scars=texture2D(rMarks,uvMark).r*(1.-smoothstep(8.,9.85,d));
    vec2 work=mat2(.467,.134,-.134,.467)*p;
    vec3 chips=texture2D(rGravel,work).rgb;
    vec3 earth=texture2D(rDirt,p*.37).rgb;
    vec3 bitumen=texture2D(rAsphalt,p*.43).rgb;
    vec3 leaves=texture2D(rGrass,work*.72).rgb;
    vec3 stone=texture2D(rRock,vec2(p.y+.32*p.x,P.y+.54*p.x)*.22).rgb;
    vec3 grainN=texture2D(rNorm,work).rgb*2.-1.;
    float fleck=sat(.30+1.8*chips.r-.82*chips.b);
    float large=texture2D(saltNoise,p*.002).r;
    float chaff=texture2D(saltNoise,p*.017).r;
    float patchiness=texture2D(saltNoise,p*.00063).r;
    float rim=(d-rWidth)+.45*(chaff-.5)+.89*(large-.5)+.59*(fleck-.5);
    float path=1.-smoothstep(-.58,.69,rim);
    float asphalt=vTint.r*(1.-smoothstep(-.44,.05,rim));
    float lanes=1.-smoothstep(.10,.51,abs(d-.97+.12*sin(p.y*.067)));
    float verge=smoothstep(-.1,2.4,rim+.86*(chaff-.5)+1.62*(patchiness-.5));
    float rut=lanes*(.70+.30*large);
    float fine=sat(.23+vTint.g*.53+.21*large+.27*rut-.18*chaff);
    vec3 grit=mix(chips*.93,earth*vec3(1.06,1.12,1.19),fine);
    grit*=.74+.35*large+.17*chaff+.14*rut;
    vec3 road=mix(grit,bitumen*(.90+.17*chaff),asphalt);
    float contact=texture2D(rContact,vec2(vUV.x/56.+.5,uvMark.y)).r;
    float needles=smoothstep(.19,.83,.57*patchiness+.36*large+.23*chaff);
    vec3 turf=mix(leaves*vec3(.52,.81,.45),rVerge*.57,.21);
    vec3 litter=mix(earth*vec3(.52,.56,.47),stone*.38,large);
    turf=mix(turf,litter,needles)*(.61+.66*large);
    turf=mix(turf,stone*.62,smoothstep(.085,.38,1.-N.y+.21*(chaff-.5)));
    turf*=.66+.48*patchiness;
    base=mix(road,turf,verge);
    float widthAA=min(.45,.5*fwidth(d)+.007);
    float white=saltStripLine(d-rWidth+.31,.061,widthAA+.009)*asphalt;
    float dash=saltStripLine(d,.0525,widthAA+.0075)*step(.57,fract(p.y*.095))*asphalt;
    base=mix(base,vec3(.77,.74,.66),white*(.47+.41*chaff));
    base=mix(base,rLine,dash*(.53+.31*chaff));
    float waterMask=smoothstep(.52,.96,sin(.43*p.y+.2*p.x)*cos(.37*p.x));
    float pool=rWet*rWet*path*waterMask*(.51+.49*lanes);
    float film=sat(rWet*(.58+.22*large+.18*asphalt)+pool);
    base*=1.-.31*film-.36*scars-.22*rut;
    base*=1.-.47*contact;
    rough=mix(mix(.79,.52,asphalt),.125,film);
    rough=mix(rough,.078,pool);rough+=.09*(chaff-.5);
    N=normalize(N+vec3(grainN.x,.0,grainN.y)*(.63-.42*asphalt)*(1.-.87*pool)*(1.-smoothstep(19.,69.,dist)));
    vec2 at=p*rRect.zw+rRect.xy;
    vec2 castDir=saltSun.xz*rRect.zw/max(.28,saltSun.y);
    float root=texture2D(rSunMask,at).r;
    float canopy=texture2D(rSunMask,at+castDir*7.7).r;
    `+(lean?'':'canopy=max(canopy,texture2D(rSunMask,at+castDir*13.8).r*.92);')+`
    float shade=canopy*(.55+.45*large+.17*chaff);
    ao*=max(.22,(1.-.32*root-.21*shade)*(1.-.54*contact));
    `,
    shade:`color-=direct*clamp(.78*shade+.24*root+.69*contact,0.,.92);
      color*=1.-.07*verge-.125*shade;`
  })
}

function roadSections(root,world,mat,lean){
  const width=world.width*.5;
  const side=[.85,1.34,width-.8,width-.2,width,width+.39,width+1.12,width+2.35,
    width+3.86,width+6.3,width+9.4,width+13.8,width+18.9,width+25,width+33,width+44,width+62];
  const across=[-156,-103,...side.map(v=>-v).reverse(),0,...side];
  const end=world.path.at(-1)[1]+128,step=lean?2:1,span=96,ln={};
  for(let start=-96;start<end;start+=span){
    let z;
    const geo=stripGeometry(across.length,1+span/step,(a,j,k,{position:p,uv,color})=>{
      if(a===0){z=start+j*step;routeAt(world,z,ln)}
      const d=across[a];
      p[3*k]=pointX(ln,d);p[3*k+1]=elevation(ln,d,z,width);p[3*k+2]=z;
      uv[2*k]=d;uv[2*k+1]=z;
      color[3*k]=ln.material==='asphalt'?1:0;color[3*k+1]=ln.material==='dirt'?1:0;
      color[3*k+2]=1
    },{color:3});
    // Fold onto the distant mesh before drawing the shorter index range.
    const select=stripLod(geo,across.length,4/step);
    const mesh=new Mesh(geo,mat);mesh.name='Rally surface '+start;root.add(mesh);
    mesh.onBeforeRender=(renderer,scene,camera)=>select(Math.abs(camera.position.z-start-span*.5)>span*.5+292)
  }
}

function coast(root,world,lighting,sky,maps){
  const end=world.path.at(-1)[1],sea=new Mesh(new PlaneGeometry(4800,end+4400),lighting.surface({
    name:'Skerry sound',color:world.sea,roughness:.24,wet:false,filter:sky,shadow:false,
    paint:`
      float a=texture2D(saltNoise,P.xz*.0027+saltTime*.0036).r-.5;
      float b=texture2D(saltNoise,P.zx*.0091-saltTime*.008).r-.5;
      float wave=sin(P.x*1.12+P.z*.42+saltTime*1.9);
      N=normalize(N+vec3(a+.16*wave,0.,b*.71)*(.13+.094*exp2(-dist*.013)));
      base*=.91+.58*b+.42*a;rough=.18+.06*a;`
  }));
  sea.rotation.x=-Math.PI*.5;sea.position.z=end*.5;root.add(sea);
  const stone=lighting.surface({name:'Offshore ridges',color:0x9a9f91,map:maps.rock,
    wet:false,filter:sky,roughness:.94,shadow:false,side:DoubleSide});
  for(const sign of [-1,1]){
    const g=stripGeometry(12,240,(i,j,k,{position:p,uv})=>{
      const z=lerp(-1230,end+1250,j/239),s=i/11;
      const x=sign===1?588+s*483+41*sine(z*.013)+17*sine(z*.031):
        routeAt(world,z).x-58-s*483+13*sine(z*.013)+7*sine(z*.031);
      const height=(sign===1?108:173)+52*sine(z*.017+s*6)+35*cosine(z*.044-s*4)+13*sine(z*.127+s*21);
      p[3*k]=x;p[3*k+1]=-11+Math.sin(s*Math.PI)*height;p[3*k+2]=z;
      uv[2*k]=x*.007;uv[2*k+1]=z*.007
    });
    const m=new Mesh(g,stone);m.name='Coastal ranges';root.add(m)
  }
}


// Two different views of each real conifer cross at the physical trunk.
// Near trunks also have geometry, procedural bending stays on the branches.
function treeCards(pine,span=.32){
  const p=[],uv=[],idx=[];
  // Short dense junipers use a single curved silhouette, rotated toward the eye.
  const views=pine&&span>.4?1:2;
  for(let j=0;j<views;j++){
    const a=1.59*j,c=cosine(a),s=sine(a);
    // Split each silhouette through its midrib. Bent outer branches have
    // different depth and light directions as the car passes the tree.
    const warp=(span>.4?.29:.18)*(j?1:-1);
    for(const y of [0,1])for(const x of [-span,0,span]){
      const k=Math.abs(x)*warp*(y?1.18:.82);
      p.push(x*c-k*s,y-.047,x*s+k*c);
      uv.push(((pine?1:0)+.5+x)*.5,((1-j)+y)*.5)
    }
    for(let i=6*j;i<6*j+2;i++)idx.push(i,i+1,i+3,i+1,i+4,i+3)
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(new Float32Array(p),3));
  g.setAttribute('uv',new BufferAttribute(new Float32Array(uv),2));
  g.setIndex(idx);g.computeVertexNormals();return g
}
function plantMaterial(lighting,sky,map,floor,verge=false){
  return lighting.surface({
    name:verge?'Juniper and reeds':'Pine and spruce pairs',map,alphaTest:verge?.23:.32,side:DoubleSide,wet:false,roughness:.98,
    uniforms:{rFade:U(verge?220:785),rMask:U(floor.map),rSpan:U(floor.rect)},
    fragmentHeader:'uniform float rFade; varying float rCard; varying float rLocalLight;',
    vertexHeader:'varying float rCard; varying float rLocalLight; uniform sampler2D rMask; uniform vec4 rSpan;',
    filter:sky,shadow:false,environment:false,reflection:.08,
    world:`
      float canopy=clamp(position.y,0.,1.);
      worldPos.x+=canopy*canopy*.076*sin(saltTime*1.24+worldPos.z*.41);
      float facing=abs(dot(worldNormal,normalize(cameraPosition-worldPos)));
      rLocalLight=1.-.47*textureLod(rMask,worldPos.xz*rSpan.zw+rSpan.xy,0.).r*(1.-canopy*.76);
      rCard=smoothstep(.04,.31,facing);
      `+(verge?`
      if(texcoord.x>.5){
        vec2 center=instanceMatrix[3].xz;
        vec2 toEye=cameraPosition.xz-center;
        vec2 axis=toEye/max(.01,length(toEye));
        worldPos.xz=center+length(instanceMatrix[0].xyz)*(position.x*vec2(axis.y,-axis.x)-axis*.48*abs(position.x));
        worldNormal=normalize(vec3(axis.x,.43,axis.y)+position.x*vec3(axis.y,0.,-axis.x));
        if(instanceMatrix[0].z<0.)texcoord.y-=.5;
        rCard=1.;
      }`:'')+`
      worldNormal=normalize(vec3(worldNormal.x*.4,.79,worldNormal.z*.4));
    `,
    paint:`
      float h=fract(vUV.y*2.);
      alpha*=rCard*(1.-smoothstep(.72*rFade,rFade,dist));
      `+(verge?'':'if(vUV.x>.5)alpha*=smoothstep(.51,.61,h);')+`
      N=normalize(vec3(N.x,abs(N.y)+.4,N.z));
      float above=smoothstep(.012,.53,h);
      ao*=.18+.82*above;
      base*=.43+.58*above;
      `+(verge?`
      float needles=texture2D(saltNoise,vUV*vec2(.31,.22)).r;
      float twig=texture2D(saltNoise,vUV*vec2(1.13,.77)).r;
      float leaf=needles*.61+twig*.39;
      base*=.34+1.62*leaf;
      ao*=.52+.48*smoothstep(.22,.62,leaf);
      alpha*=smoothstep(.19,.42,leaf);
      `:'')+`
    `,
    shade:`
      float scatter=max(0.,dot(-V,saltSun));
      color+=base*saltEnergy*.085*scatter*scatter;
      color*=(.49+.43*above)*rLocalLight;
    `
  })
}

// Uneven seed heads and tapered blades form a short, genuinely 3D lower
// layer. The same compact clump is reused with independent tilt and tint.
function bentGrass(lean){
  const pos=[],rgb=[],idx=[],r=random(173);
  const blades=lean?11:17;
  for(let i=0;i<blades;i++){
    const a=TAU*r(),c=cosine(a),s=sine(a),radius=r()*.61;
    const x=radius*c,z=radius*s,lean=.19+.26*r(),height=(.38+.59*r())*(1.-radius*.56);
    const h=.012+r()*.027,g=.5+.46*r(),first=pos.length/3;
    for(const t of [0,.54,1]){
      const mid=x+c*lean*t*t,k=z+s*lean*t*t,y=height*t-.07;
      const w=h*(1.-t*.72);
      for(const q of t===1?[0]:[-1,1]){
        pos.push(mid-s*w*q,y,k+c*w*q);
        const b=g*(.27+.73*t);rgb.push(b*.94,b,b*.54)
      }
    }
    idx.push(first,first+1,first+2,first+1,first+3,first+2,first+2,first+3,first+4)
  }
  const geo=new BufferGeometry();
  geo.setAttribute('position',new BufferAttribute(new Float32Array(pos),3));
  geo.setAttribute('color',new BufferAttribute(new Float32Array(rgb),3));geo.setIndex(idx);
  geo.computeVertexNormals();return geo
}
function grove(root,world,lighting,sky,maps,floor,lean,obstacles,groups){
  const n=world.trees,half=world.width*.5,rng=random(world.seed),line={};
  const end=world.path.at(-1)[1]+96,span=152,count=Math.ceil((end+48)/span);
  const conifers=plantMaterial(lighting,sky,maps.canopy,floor);
  const shrubs=plantMaterial(lighting,sky,maps.verge,floor,true);
  const grass=lighting.surface({name:'Wild meadow grass',vertexColors:true,side:DoubleSide,wet:false,
    roughness:.94,shadow:false,reflection:.04,filter:sky,
    world:`worldPos.x+=position.y*position.y*.029*sin(saltTime*2.+worldPos.z);
      worldPos.y-=smoothstep(74.,123.,distance(worldPos,cameraPosition))*.84;`,
    paint:'N=normalize(vec3(N.x,abs(N.y)+.4,N.z));ao=.71;'
  });
  const straws=bentGrass(lean);
  const trunks=lighting.surface({name:'Pine trunks',map:maps.bark,filter:sky,tile:[1,5],roughness:.92,shadow:false,
    world:'worldPos.y-=smoothstep(585.,760.,abs(cameraPosition.z-worldPos.z))*23.;',
    paint:`
      float bark=texture2D(saltNoise,vUV*vec2(.31,1.43)).r;
      float moss=1.-smoothstep(.07,.17+.11*bark,vUV.y);
      base*=vec3(1.59,1.49,1.24)*(.72+.68*bark);
      base=mix(base,vec3(.047,.06,.025)*(.6+.84*bark),moss*.62);
      float relief=(texture2D(saltNoise,vec2(vUV.x*.93,vUV.y*.37)).r-.5);
      N=normalize(N+vec3(N.z,0.,-N.x)*relief*.44);
      ao*=.52+.48*smoothstep(.04,.18,vUV.y);
    `});
  const rock=lighting.surface({name:'Lichen and roadside scree',map:maps.rock,filter:sky,roughness:.92,shadow:false,
    world:'worldPos.y-=smoothstep(186.,250.,abs(cameraPosition.z-worldPos.z))*3.8;'});
  const pine=treeCards(true),spruce=treeCards(false),bush=treeCards(true,.49),reed=treeCards(false,.49);
  const bole=new CylinderGeometry(.13,1.36,1,8,2,true),stone=new IcosahedronGeometry(1,0);
  // Flared roots are buried below the shoulder. The canopy end tapers.
  for(let i=9;i<18;i++)bole.attributes.position.setY(i,-.31);
  bole.computeVertexNormals();
  const hue=new Color();
  let trees=0;
  for(let i=0;i<count;i++){
    const start=-48+i*span,quota=Math.floor(n*(i+1)/count)-Math.floor(n*i/count);
    const group=new Group(),near=new Group();
    group.name='Coastal forest '+i;near.name='Verge '+i;root.add(group,near);
    groups.add(group,start,start+span,850).add(near,start,start+span,268);
    const forest=staticBatch(group),verges=staticBatch(near),clumps=lean?370:680;
    for(let k=0,attempt=0;k<quota&&attempt<quota*9;attempt++){
      const z=start+span*rng(),side=rng()>.68?1:-1;
      routeAt(world,z,line);
      const verge=3.55+(side>0?24:49)*rng()**1.4;
      const d=(half+verge)*side,x=pointX(line,d),y=elevation(line,d,z,half);
      if(y<2||side>0&&sine(.016*z-.88)<-.27&&rng()<.89)continue;
      const tall=rng()<.41,angle=TAU*rng(),height=(tall?14:7)+rng()*(tall?13:12);
      const radius=.105+height*.009;
      forest.stamp(tall?pine:spruce,conifers,x,y-.3,z,height,height,height,
        hue.set(tall?0xf9f3dd:0xe9f8ef).multiplyScalar(.82+.42*rng()),0,angle);
      if(tall||verge<21){
        const depth=height*(tall?.923:.41)+1.35;
        forest.stamp(bole,trunks,x,y+depth*.5-1.28,z,radius*1.1,depth,radius*1.1,0xb7aa95,0,angle)
      }
      floor.paint(x,z,height*(tall?.25:.31),.91);
      floor.stain(x,z,tall?1.55:2.99,.86);
      floor.stain(x,z,.79,.99);
      obstacles.push({x,z,radius,minY:y-1,maxY:y+height});
      trees++;k++
    }
    let local=random(world.seed+1971+i);
    let remain=0,z0=0,side=1,lateral=0,spread=0;
    for(let k=0;k<clumps;k++){
      if(remain--<=0){
        z0=start+span*local();side=local()<.5?1:-1;
        lateral=1.28+Math.pow(local(),1.42)*11.8;spread=.74+local()*2.9;
        remain=2+Math.floor(local()*9)
      }
      const z=z0+spread*(local()-.5)*2.65;
      const lane=Math.max(.54,lateral+spread*(local()-.5)*1.46);
      const d=(half+lane)*side;
      routeAt(world,z,line);
      const x=pointX(line,d),y=elevation(line,d,z,half);
      if(y<1.6)continue;
      const large=lane>2.65&&local()<.38;
      const h=large?.46+1.6*local()**1.4:.17+.61*local()**1.42;
      const width=h*(large?1.19+local()*.9:1.05+local()*1.4);
      const tint=large?(local()<.43?0x9b9f61:0x648355):(local()<.72?0x829c59:0xa2955a);
      const depth=width*(.71+.45*local()),yaw=local()*TAU,tilt=(local()-.5)*.49,roll=(local()-.5)*.39;
      verges.stamp(large?bush:reed,shrubs,x,y-h*.13,z,width,h,depth,
        hue.set(tint).multiplyScalar(.64+.68*local()),tilt,yaw,roll);
      floor.stain(x,z,width*.72,large?.86:.58);
      if(large)floor.paint(x,z,width*.68,.56)
    }
    const grassRand=random(i+world.seed*71);
    for(let k=0;k<(lean?117:174);k++){
      if(k%7===0){
        z0=start+span*grassRand();side=grassRand()>.48?1:-1;
        lateral=.65+3.45*grassRand()**1.56
      }
      const z=z0+4.8*(grassRand()-.5),d=side*(half+Math.max(.34,lateral+1.6*(grassRand()-.5)));
      routeAt(world,z,line);
      const x=pointX(line,d),y=elevation(line,d,z,half);
      const h=.135+.32*grassRand(),w=.55+.72*grassRand();
      const yaw=TAU*grassRand();
      verges.stamp(straws,grass,x,y-.045,z,w,h,w,hue.set(world.grass).multiplyScalar(.58+.69*grassRand()),0,yaw);
      floor.stain(x,z,w*.67,.49)
    }
    local=random(world.seed+4377+i);
    for(let k=0;k<110;k++){
      const z=start+span*local(),side=local()>.54?1:-1;
      routeAt(world,z,line);
      const big=k%4===0,r=big?.45+1.83*local():.045+.23*local();
      const d=side*(half+(big?2.54+r+8*local():.22+1.77*local())),x=pointX(line,d),y=elevation(line,d,z,half);
      if(y<.3)continue;
      const yaw=local()*TAU,tilt=local(),roll=local()*.51;
      verges.stamp(stone,rock,x,y-.14*r,z,1.21*r,.75*r,.8*r,
        hue.set(0xd4cabe).multiplyScalar(.61+local()*.61),tilt,yaw,roll);
      floor.stain(x,z,1.68*r,.91);
      if(big){
        floor.paint(x,z,1.89*r,.78);
        obstacles.push({x,z,radius:r*.82,minY:y-r,maxY:y+.8*r})
      }
    }
    // Cutouts render after the opaque road and boulders, letting early depth
    // tests reject covered foliage. They never require a transparency sort.
    for(const m of forest.finish())if(m.material===conifers)m.renderOrder=3;
    for(const m of verges.finish()){
      if(m.material===shrubs)m.renderOrder=3;
      if(m.material===grass)groups.add(m,start,start+span,145)
    }
  }
  return trees
}

function guides(root,world,lighting,sky,floor){
  const end=world.path.at(-1)[1]+60,half=world.width*.5,r={},f={};
  const marker=lighting.surface({name:'Timber delineators',roughness:.8,filter:sky,shadow:false});
  const reflector=lighting.surface({name:'Amber reflectors',roughness:.38,filter:sky,shadow:false,
    shade:`color+=base*.66*pow(max(0.,dot(N,V)),6.)*(1.-saltDay);`});
  const arrow=lighting.surface({name:'Bend chevrons',filter:sky,shadow:false,roughness:.54,
    uniforms:{rInk:U(new Color(world.markers))},fragmentHeader:'uniform vec3 rInk;',
    paint:`
      float x=vTint.r<.5?1.-vUV.x:vUV.x;
      float here=x+.74*abs(vUV.y-.5);
      float edge=min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y));
      float ink=step(.51,here)*(1.-step(.81,here))*step(.04,edge);
      base=mix(rInk,vec3(.017),ink);
    `});
  const g=new BoxGeometry(),markers=staticBatch(root);
  for(let z=18;z<end;z+=21){
    routeAt(world,z,r);routeAt(world,z+36,f);
    for(const side of [-1,1]){
      const d=side*(half+1.11),x=pointX(r,d),y=elevation(r,d,z,half);
      floor.stain(x,z,.44,.78);
      markers.stamp(g,marker,x,y+.51,z,.148,1.3,.145,0xe6e1d0,0,r.yaw);
      markers.stamp(g,marker,x,y+.94,z,.155,.31,.152,0x151d22,0,r.yaw);
      markers.stamp(g,reflector,x,y+.97,z,.16,.11,.158,side<0?0xffbc53:0xf9e7ac,0,r.yaw);
      if((r.yaw-f.yaw)*side>.22){
        markers.stamp(g,marker,x,y+1,z,.114,2,.119,0x564f42,0,r.yaw);
        markers.stamp(g,arrow,x,y+1.72,z,.97,.85,.09,side<0?0xffffff:0x101010,0,r.yaw)
      }
    }
  }
  markers.finish()
}

async function photographs(world,lean,bank,catalog,signal){
  if(!catalog){
    const res=await fetch('../materials/catalog.json',{signal});
    if(!res.ok)throw Error('Missing local material shelf');
    catalog=await res.json()
  }
  const tasks=[];
  function take(role,source,channel,width){
    const row=catalog.entries.find(e=>e.id===source),file=row?.maps?.[channel]?.file;
    if(!row||row.license!=='CC0-1.0'||typeof file!=='string'||!/^[a-z0-9][a-z0-9_-]*\.(jpg|jpeg|webp|png)$/i.test(file))
      throw RangeError('scene.world.materials.'+(role==='normal'?'gravel':role)+' needs a local CC0 map');
    tasks.push({key:role,file:'../materials/'+file,width:lean?width*.625:width,
      repeat:true,srgb:channel==='color',anisotropy:lean?2:4})
  }
  for(const [role,id] of Object.entries(world.materials))
    take(role,id,'color',role==='gravel'?768:role==='bark'?384:512);
  take('normal',world.materials.gravel,'normal',512);
  tasks.push({key:'canopy',file:'./media/rally-land/canopy.webp',width:lean?512:768},
    {key:'verge',file:'./media/rally-land/verge.webp',width:lean?256:320});
  return loadMaterialSet(bank,tasks,{signal,parallel:3})
}

export class RallyLand{
  static async create({budget,caps,world,lighting,sky,scene,lean=false,contacts,catalog,signal}){
    signal?.throwIfAborted();planLand(world);
    const land=new RallyLand();
    land.root=new Group();land.root.name='Rally coastal forest';
    land.bank=new ImageBank({bytes:20*1024*1024,...(budget?imagePolicy(budget,caps):{})});
    land.groups=new StripVisibility();land.ids=[];land.contacts=contacts;
    try{
      land.materials=await photographs(world,lean,land.bank,catalog,signal);
      const {maps}=land.materials;
      signal?.throwIfAborted();
      land.ground=new LooseGround(newRoad(world),{maxScars:20480,maxLinks:86016});
      land.gates=world.path.map(([x,z])=>[x,z]);
      const maxTexture=caps?.maxTexture||2048;
      land.wet=U(land.ground.wetness);land.tracks=rubber(world,land.ground,maxTexture);
      land.floor=forestFloor(world,lean,maxTexture);
      const mat=roadMaterial(world,lighting,sky,maps,land.tracks,land.floor,land.wet,lean);
      roadSections(land.root,world,mat,lean);
      coast(land.root,world,lighting,sky,maps);
      const obstacles=[];
      land.trees=grove(land.root,world,lighting,sky,maps,land.floor,lean,obstacles,land.groups);
      guides(land.root,world,lighting,sky,land.floor);
      if(contacts?.count+obstacles.length>contacts?.maxObstacles)throw RangeError('Rally obstacle budget exhausted');
      if(contacts)for(const obstacle of obstacles)land.ids.push(contacts.add(obstacle));
      land.update({z:0},0);scene.add(land.root);return land
    }catch(error){land.dispose();throw error}
  }
  update(pose,time){
    if(this.closed)return;
    this.wet.value=this.ground.wetness;
    this.tracks.update(pose);
    this.groups.update(pose.z)
  }
  report(){
    if(this.closed)return {trees:0,obstacles:0,scars:0,scarBytes:0,textureBytes:0};
    return {decodes:this.bank.decodeReport(),trees:this.trees,obstacles:this.ids.length,scars:this.ground.count,
      scarBytes:this.ground.bytes,textureBytes:this.bank.report().used+
      textureBytes(this.tracks.map)+textureBytes(this.floor.map)+textureBytes(this.floor.contact)}
  }
  dispose(){
    if(this.closed)return;
    this.closed=true;
    if(this.contacts?.setActive)for(const id of this.ids)if(id<this.contacts.count)this.contacts.setActive(id,false);
    disposeTree(this.root,{maps:false});this.root.clear();
    this.floor?.dispose();this.tracks?.mask.dispose();
    this.materials?.dispose();this.bank.dispose();
    this.ground?.reset();this.groups.clear();this.ids.length=0;
    this.floor=this.tracks=this.contacts=null
  }
}
