import * as T from 'three';
import {Vegetation} from '../engine/vegetation.js';
import {TAU,random,smooth} from '../engine/math.js';
import {gardenHeight,channel} from './drainage-garden.js';

const {cos,sin,abs,pow,hypot,max}=Math;
function plantMesh(p,uv,e){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(e);g.computeVertexNormals();return g
}

// Pinning every opposite pair of leaflets to the same curved rachis keeps
// the silhouette continuous even when seen from the pond side.
function fern(lean){
  const p=[],uv=[],e=[],r=random(56);
  const count=lean?6:8,divisions=lean?10:13;
  for(let f=0;f<count;f++){
    const a=2.39996*f+.16*r(),sx=sin(a),sz=cos(a);
    const k=.74+.38*r(),reach=k*(.57-.29*f/count);
    const h=k*(.25+.29*f/count),sag=k*(.23-.13*f/count);
    function point(t,lateral,lift,u){
      const offset=reach*t*(.46+.54*t),turn=lateral+.036*t*t*sin(5*t+a);
      p.push(sx*offset+sz*turn,h*t*(1.97-.97*t)-sag*t*t*t+lift,sz*offset-sx*turn);
      uv.push(u,t)
    }
    let base=p.length/3;
    for(let i=0;i<=divisions;i++){
      const t=i/divisions,b=base+2*i;
      const edge=.004*(1-.83*t);
      point(t,-edge,0,-.04);point(t,edge,0,.04);
      if(i)e.push(b-2,b,b+1,b-2,b+1,b-1)
    }
    for(let i=1;i<=divisions;i++)for(const side of [-1,1]){
      const t=.14+.834*(i-.3+.17*side)/divisions,fan=pow(sin(Math.PI*t),.77);
      const n=p.length/3;
      const width=(.055+.04*r())*k*fan*side;
      const twist=.018*(r()-.47);
      point(t,0,.001,0);
      point(t-.019,.46*width,.005+twist,1);
      point(t+.035,.5*width,.012,.02);
      point(t+.076,.53*width,.007-twist,-1);
      point(t+.105,width,(r()-.44)*.056,0);
      e.push(n,n+1,n+2,n,n+2,n+3,n+1,n+4,n+2,n+2,n+4,n+3)
    }
  }
  return plantMesh(p,uv,e)
}

function leafCloud(lean){
  const p=[],e=[],uv=[],r=random(521);
  for(let f=0;f<(lean?70:121);f++){
    const a=2.39996*f,rad=Math.sqrt(r()),h=.035+.453*Math.sqrt(1-rad*rad);
    const x=rad*sin(a)*.56,z=rad*cos(a)*.56;
    const y=h-.13*r(),l=.11+.121*r(),ax=a+(r()-.5)*1.8,bend=(r()-.56)*.83;
    const idx=p.length/3;
    for(const [u,t] of [[0,0],[-1,.35],[0,.44],[1,.35],[-.64,.78],[.64,.78],[0,1]]){
      const w=u*l*.188;
      p.push(x+sin(ax)*t*l+w*cos(ax),y+l*t*(.53-t*.56+bend)-.36*abs(w),
        z+cos(ax)*t*l-w*sin(ax));
      uv.push(u,t)
    }
    for(const m of [0,1,2,2,3,0,1,4,2,2,5,3,4,6,2,2,6,5])e.push(idx+m);
    // Narrow stem to a shared central branch, including the foliage underside.
    const sx=x*.32,sz=z*.32,sy=-.143+y*.37;
    p.push(x+.0046*cos(ax),y,z-.0046*sin(ax),sx,sy,sz,sx+.004*cos(ax),sy,sz-.004*sin(ax));
    uv.push(.36,-.5,.56,-.56,.36,-.56);
    e.push(idx,idx+7,idx+8,idx+8,idx+7,idx+9)
  }
  return plantMesh(p,uv,e)
}

export function plantBanks(light,stamp,lean,contacts){
  const r=random(419),s=()=>2*r()-1;
  const g=fern(lean),bush=leafCloud(lean);
  const green=light.surface({name:'Fern and evergreen',side:T.DoubleSide,roughness:.52,reflection:.53,
    wet:false,soft:false,lamp:false,
    world:`
      float flex=sin(worldPos.x*1.76+worldPos.z*.86+saltTime*.74);
      float quiver=.62*flex+.38*sin(saltTime*3.67+worldPos.z*6.);
      worldPos.xz+=saltWind.xz*(.0038+.009*quiver)*texcoord.y;
    `,
    paint:`
      float centre=1.-smoothstep(.0,.09+fwidth(uv0.x),abs(uv0.x));
      float stem=1.-step(.0,uv0.y);
      float tint=noiseAt(P.xz*.08+P.yz*.02);
      float cell=noiseAt(uv0*.47);
      base*=mix(vec3(.23,.36,.33),vec3(.85,.94,.71),sat(uv0.y));
      base*=.53+.47*tint+.115*cell;
      base+=vec3(.013,.029,.003)*centre;
      base=mix(base,vec3(.044,.045,.013),stem);
      rough=.46+cell*.126-saltWet*(.156+.09*tint);
    `,
    shade:`
      float back=max(0.,dot(-N,saltSun));
      color+=base*(.194+.73*back*shadow+.059*saltWet);
      color+=reflection*(.019+.061*pow5(1.-nv))*saltWet;
    `});
  const frondColor=[0x88af46,0x699641,0x99b941,0x55823e,0x69913b,0x598c35];
  const hedgeColor=[0x386231,0x3b713f,0x496b2c,0x28583b,0x639537,0x4c7435];
  const put=(x,z,scale,tree=false,offset=0)=>{
    const y=gardenHeight(x,z)+offset;
    const h=tree?.61:.82;
    stamp(tree?bush:g,green,x,y-.038*scale,z,scale*h,scale*h*(.79+.41*r()),scale*h,
      (tree?hedgeColor:frondColor)[Math.floor(r()*6)],.166*s(),r()*TAU,.153*s());
    contacts.stamp(x,y,z,.27*scale,.19*scale,.3*scale,.54)
  };
  // Foliage behind the lantern, under the eave and in both foreground corners.
  for(const [x,z,k] of [[-1.42,.51,.68],[-1.42,1.54,.46],[-.86,1.71,.53],
      [-1.22,2.38,.69],[1.08,-.28,.8],[2.46,.39,.82],[2.68,.92,1.04],[1.13,1.34,.63],
      [1.71,1.73,.91],[1.41,2.31,.69],[1.45,3.52,.88],[.79,1.78,.44],
      [-1.25,3.46,.83],[-1.64,2.58,.72],[-.72,-.245,.64],[.168,-.32,.81],
      [-3.34,.54,.88],[-3.14,.28,.97],[.79,.344,.66]])put(x,z,k);
  for(let i=0;i<(lean?33:61);i++){
    const x=s()*4.41,z=s()*2.13+1.93;
    if(abs(x-channel(z))<.93+.49*smooth(.91,.34,abs(z-2.95))||
        abs(x-1.57)<.67&&z<.84||x<-.29&&x>-3.18&&z<1.17||
        abs(x+2.32-.54*sin((z-.52)*1.56))<.56)continue;
    put(x,z,.58+r()*.73)
  }
  for(let i=0;i<48;i++){
    const x=.58+r()*4.34,z=-.91-r()*2.6,k=.85+r()*1.34;
    put(x,z,k,true,.033+r()*.16)
  }
  for(let i=0;i<25;i++){
    const x=-3.68-r()*2.09,z=s()*3.84;
    put(x,z,1.29+r()*1.22,true,.19)
  }
  for(let i=0;i<19;i++)put(3.12+r()*2.26,r()*3.91,.73+r()*1.17,true,.19);
  for(const [x,z,k] of [[-3.54,.18,1.51],[-3.38,.66,1.17],[-1.11,-.39,.67],
    [.33,-.57,.96],[.636,-.29,.87],[1.12,-.64,1.53],[2.59,-.267,.91],[2.96,2.23,1.1],
    [-1.55,3.83,.93]])put(x,z,k,true,.046)
}

export function riverGrasses(lighting,lean){
  const r=random(218),s=()=>r()*2-1;
  const lawn=new Vegetation({lighting,kind:'sedge',count:lean?12:19,capacity:442,seed:314,
    base:0x23482b,tip:0xa9bb54,thinness:.84,bend:.117,receiveShadow:true,castShadow:false,
    pixels:[180,58,0],minPixels:4,fade:.12});
  for(let i=0;i<420;i++){
    const z=.03+4*r(),side=i%2?1:-1;
    const edge=.7+.47*smooth(.97,.25,abs(z-2.95))+.19*smooth(.69,0,abs(z));
    let x=channel(z)+side*(edge+.31*r()+r()**3*1.91);
    if(abs(x+2.32-.54*sin((z-.52)*1.56))<.55||x<-.94&&x>-3.17&&z<1.65||
      x>1.16&&x<2.18&&z<.74||abs(z-1.6)<.2&&abs(x)<.87||x>0&&x<1.22&&z>3.36)continue;
    const size=.13+r()**2*.45;
    lawn.add(x,gardenHeight(x,z)-.014,z,size,r()*TAU)
  }
  return lawn
}
