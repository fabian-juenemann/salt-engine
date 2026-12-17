import * as T from 'three';
import {plantAvenue} from './quay-canopy.js';
import {buildBistros} from './quay-bistro.js';
import {staticBatch} from '../engine/batches.js';
import {PackedFaces} from '../engine/face-batch.js';
import {brickFinish,windowRows,dialInstances,fitStaticBounds} from '../engine/facade.js';
import {disposeTree} from '../engine/lifetime.js';
import {InteriorRooms} from '../engine/interiors.js';
import {random,TAU} from '../engine/math.js';

const {sin,cos,hypot,PI,abs}=Math;
const iron=0x304042,bronze=0x705238,brass=0xc39b64,slate=0x4b5559,stone=0xd4c0a3,ivory=0xf3e7d2;
const blockPalette=[
  // width, floors above the arcade, masonry, brick, roof, windows, shop name, enamel
  [12,3,0xC4A580,0,1,4,'WERKSTATT',0x222e39],
  [15,3,0xa65f46,1,2,5,'SEEMANNSHAUS',0x395348],
  [12,4,0xd3c79f,0,1,4,'BLUMEN',0x6a3640],
  [10,3,0x97513e,1,2,3,'LOTSENPOST',0x254751],
  [14,3,0xe3cdab,0,1,4,'CAFÉ MÖWE',0x214942],
  [12,3,0xac5941,1,3,3,'SPEICHER 17',0x25394b],
  [9,3,0xbf8156,1,2,3,'BÜCHER',0x963b2a],
  [13,4,0xbbc5b6,0,1,4,'HOTEL NORD',0x253b43],
  [16,3,0x874936,1,2,5,'RÖSTEREI',0x553836],
  [11,3,0xd6ac78,0,1,3,'ELBFISCH',0x305057],
  [12,4,0xbd6c4f,1,0,4,'KONTOR',0x493632]
];
const vec=(x,y,z)=>new T.Vector3(x,y,z);
const bright=(c,v)=>new T.Color(c).multiplyScalar(v);

// A folded semicircular voussoir. Each planar strip shares its own four
// corners, preserving hard edges. The rear stays embedded in the wall.
function arcade(){
  const shell=new PackedFaces('Arcade',{uv:1,uv16:true}),n=18;
  let previous;
  for(let i=0;i<=n;i++){
    const a=PI*i/n,x=cos(a),y=sin(a);
    const rim=[[x,y,-.5],[x,y,.5],[x*.862,y*.862,.5],[x*.862,y*.862,-.5]];
    if(i)for(let f=0;f<3;f++)shell.face(0xffffff,previous[f],rim[f],rim[f+1],previous[f+1],
      [(i-1)/n,f<2?1:.862,i/n,f<1?1:.862]);
    previous=rim
  }
  return shell.geometry()
}

// All storefront lettering is drawn into a single local atlas. Geometry has
// explicit UVs to keep cap-height, padding and mip behaviour consistent.
function letterShop(root,light,dusk,lean){
  const c=document.createElement('canvas'),s=lean?.5:1,w=c.width=1024*s,h=c.height=768*s;
  const g=c.getContext('2d',{alpha:false}),panels=new PackedFaces('Kai · Emailleschilder',{uv:1,uv16:true});
  g.scale(s,s);
  function card(i,x,y,z,width,height,enamel,label,detail){
    const u=i%2*512,v=(i>>1)*128;
    g.save();g.translate(u,v);
    g.fillStyle='#'+enamel.toString(16).padStart(6,'0');g.fillRect(0,0,512,128);
    g.lineWidth=2;g.strokeStyle='#cfae74';g.strokeRect(16,14,480,100);
    g.textAlign='center';g.textBaseline='middle';g.fillStyle='#ffedcd';
    g.font=i%2?'700 48px Georgia':'bold 47px Arial';g.letterSpacing='3px';
    g.fillText(label,256,detail?53:66,444);
    if(detail){g.font='600 15px Arial';g.fillStyle='#e7c68b';g.letterSpacing='5px';g.fillText(detail,256,93,442)}
    g.restore();
    const a=width*.5,b=height*.5;
    panels.face(0xffffff,[x-a,y-b,z],[x+a,y-b,z],[x+a,y+b,z],[x-a,y+b,z],
      [(u+8)/1024,1-(v+120)/768,(u+504)/1024,1-(v+8)/768])
  }
  function finish(){
    const atlas=new T.CanvasTexture(c);atlas.colorSpace=T.SRGBColorSpace;atlas.anisotropy=4;
    const m=light.surface({name:'Kai · Emailleschilder',color:0xffffff,map:atlas,roughness:.37,soft:false,
      uniforms:{lightsOn:dusk},fragmentHeader:'uniform float lightsOn;',
      shade:'color+=base*vec3(1.,.72,.44)*(.09+1.12*lightsOn);'});
    root.add(panels.build(m));
    return atlas
  }
  return {card,finish}
}


export class QuayBlocks{
  constructor({scene,seed=1701,lighting:light,lean=false}){
    const root=this.root=new T.Group();root.name='Nordkai';scene.add(root);
    const dusk=this.dusk={value:0},signal=this.signal={value:2};
    const rnd=random(seed+104);
    const marks=letterShop(root,light,dusk,lean);
    const {stamp:S,beam:B,finish}=staticBatch(root,{threshold:420,cell:x=>x< -21?-1:x>21?1:0});
    const cube=new T.BoxGeometry(),round=new T.CylinderGeometry(1,1,1,8),disc=new T.CylinderGeometry(1,1,1,36),
      cap=new T.ConeGeometry(1,1,6),ball=new T.SphereGeometry(1,8,6),pane=new T.PlaneGeometry(),
      arc=arcade();
    const stoneBase=`
      ao*=.52+.48*smoothstep(.15,.83,P.y);
      base*=.98+.073*(noiseAt(P.xy*.113)-.5);
    `;
    const lamplit=`
      float toPost=mod(P.x,24.)-12.;
      vec3 gap=vec3(toPost,5.32-P.y,5.32-abs(P.z));
      color+=lightsOn*base*vec3(1.,.51,.19)*2.5/(1.+.118*dot(gap,gap));
    `;
    const street={soft:false,fragmentHeader:'uniform float lightsOn;',uniforms:{lightsOn:dusk},shade:lamplit};
    const paint=light.surface({...street,name:'Kai · Holz und Kalk',roughness:.629,reflection:.52,grain:.077,coat:stoneBase});
    const metal=light.surface({...street,name:'Kai · Bronze und Schiefer',roughness:.348,reflection:1.04,metalness:.61,
      grain:.042,coat:'ao*=.51+.49*smoothstep(.15,.62,P.y);'});
    const brick=light.surface(brickFinish({...street,name:'Kai · Handstrich',reflection:.28,grain:.093,coat:stoneBase}));
    const lamps=light.surface({name:'Kai · Laternen',color:0xffffff,wet:false,shadow:false,reflection:.52,
      roughness:.25,fragmentHeader:street.fragmentHeader,uniforms:{lightsOn:dusk},
      shade:'color+=vTint*(.14+7.86*lightsOn);'});
    const bulb=light.surface({name:'Kai · Lichtzeichen',shadow:false,roughness:.25,wet:false,
      uniforms:{phase:{value:2}},fragmentHeader:'uniform float phase;',shade:`
        float id=vTint.g<.12?0.:vTint.r>.27?1.:2.;
        float on=1.-step(.25,abs(id-phase));
        color=vTint*(.068+on*(.83+.69*nv*nv));
      `});
    bulb.uniforms.phase=signal;
    const rooms=this.rooms=new InteriorRooms(light,{name:'Kai · Stadtlichter',power:1.22,depth:2.41,seed:2.61,soft:false,
      reflection:1.68,lit:.12,roughness:.173,color:0x101924,
      shade:`
        float edge=min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y));
        color*=.32+.68*smoothstep(.0,.087,edge);
      `});

    const parlour=this.parlour=new InteriorRooms(light,{name:'Kai · Ladenlokale',depth:3.37,power:.77,lit:1,
      roughness:.121,reflection:1.75,soft:false,warm:0xffb16a,cool:0xffdda0,seed:.731,
      color:0x101524,fragmentHeader:street.fragmentHeader,uniforms:{lightsOn:dusk},
      shade:`
        // Front layer for the counter, back layer for trays on shelving.
        vec3 pRoom=interiorHit(vUV,roomRay);
        vec2 s=vUV+roomRay.xy*(.148/max(roomRay.z,1.e-6));
        vec2 back=vUV+roomRay.xy*(.435/max(roomRay.z,1.e-6));
        float pixel=max(.0004,.71*fwidth(s.y));
        float farPixel=max(.001,.71*fwidth(back.y));
        float contact=smoothstep(.15,.193,pRoom.z);
        vec2 bottles=vec2(fract(back.x*14.)-.5,fract(back.y*3.)-.5);
        float thick=min(.45,farPixel*3.);
        vec3 tintLamp=vec3(1.,.51,.173);
        float tray=(1.-smoothstep(.036,.065+thick,abs(bottles.y+.451)))*step(back.y,.85);
        float pattern=step(.434,roomKey.x);
        float sector=fract(floor(back.x*14.)*.571+roomKey.x*9.31);
        float hBook=mix(.17+.16*sector,.125+.033*sector,pattern);
        float books=imStroke(bottles-vec2(0.,hBook-.396),vec2(.328,hBook),thick);
        float neck=imStroke(bottles-vec2(0.,.019),vec2(.152,.163),thick);
        books=max(books,neck*pattern);
        float front=imStroke(s-vec2(.58,.062),vec2(.531,.128),pixel);
        float counter=imStroke(s-vec2(.58,.196),vec2(.486,.014),pixel);
        float glow=imStroke(back-vec2(.5,.84),vec2(.44,.019),farPixel);
        float visibleShop=smoothstep(.45,.48,pRoom.z);
        vec3 item=mix(vec3(.016,.047,.048),vec3(.236,.079,.024),sector);
        item*=.625+roomKey.y*.88;
        color=mix(color,vec3(.038,.027,.02)+item*.46,visibleShop*books*.86);
        color=mix(color,vec3(.032,.015,.007),visibleShop*tray);
        color+=tintLamp*visibleShop*glow*.92;
        color=mix(color,vec3(.079,.041,.016),front*contact);
        color+=tintLamp*(.41+lightsOn*.34)*counter*contact;
        color*=.46+.54*smoothstep(0.,.079,min(vUV.x,1.-vUV.x));
      `});

    const win=rooms.material;
    const box=(...a)=>S(cube,paint,...a),flat=(...a)=>S(cube,metal,...a),
      rod=(...a)=>S(round,metal,...a),shaft=(...a)=>B(round,metal,...a);
    function lightPanel(x,y,z,w,h,d){
      S(cube,lamps,x,y,z,w,h,d,0xffc478)
    }
    const signDetails=['SEIT 1906','AM HAFEN','& KRÄUTER','AM WESTKAI','KONDITOREI','WESTHAFEN','& PAPIER','ZIMMER','SEIT 1911','& KRABBEN','IMPORT'];
    // Masonry windows. A dark liner behind the glazing and a deep sill supply
    // local shadows even when a facade lies outside the moving shadow map.
    function windowBay(x,y,z,w,h,trim,type,shutters=false){
      const inset=type===3?.177:.134;
      const frame=type===3?0x374443:trim;
      box(x,y,z+.046,w+.19,h+.226,.173,frame);
      box(x,y,z+.13,w+.034,h+.065,.04,0x353639);
      S(pane,win,x,y,z+inset+.03,w,h,1,0xffffff);
      const fz=z+inset+.071;
      box(x,y+h*.202,fz,w,.05,.058,frame);
      box(x,y,fz-.008,.049,h,.067,frame);
      if(type===3&&!lean){
        for(const a of [-1,1])box(x+a*w*.233,y,fz,.035,h,.048,frame);
        box(x,y-h*.204,fz,w,.035,.048,frame)
      }
      box(x,y-h*.5-.103,z+.19,w+.37,.143,.425,bright(trim,.91));
      if(type!==3)box(x,y+h*.5+.106,z+.139,w+.33,.155,.257,trim);
      if(shutters)for(const d of [-1,1]){
        const sx=x+d*(w*.5+.363);
        box(sx,y,z+.079,.416,h+.147,.102,0x446353);
        for(let l=0;l<4;l++)box(sx,y+(l-1.5)*.505,z+.146,.406,.054,.072,0x365043)
      }
    }
    function balcony(x,y,z,w,clr){
      const front=z+1.02;
      box(x,y,z+.44,w+.26,.216,1.18,clr);
      for(const d of [-1,1])B(cube,paint,[x+w*.335*d,y-.56,z+.07],[x+w*.335*d,y-.065,z+.859],.103,clr,.154);
      for(const a of [.22,.88,1.034])flat(x,y+a,front,w+.012,.044,.054,iron);
      for(let j=0;j<=12;j++)flat(x+w*(j/12-.5),y+.572,front,.028,.945,.039,iron);
      for(const q of [-1,1]){
        for(const a of [.22,1.034])flat(x+w*.5*q,y+a,front-.45,.045,.045,.95,iron);
        flat(x+w*.5*q,y+.572,front-.47,.036,.945,.039,iron);
        if(lean)continue;
        box(x+q*w*.253,y+.908,front+.14,w*.29,.215,.232,0x754231);
        for(let j=0;j<4;j++)S(ball,paint,x+q*w*.253+(j-1.5)*w*.071,y+1.054+.028*(j%2),front+.14,.12,.082,.11,j%2?0xa63928:0x5b7141)
      }
    }
    function awning(x,z,w,tone){
      const n=Math.max(9,Math.round(w/.457)|1),b=w/n;
      for(let i=0;i<n;i++){
        const sx=x-w*.5+b*(i+.5),c=i%2?ivory:tone;
        box(sx,2.964,z+.851,b+.001,.053,1.544,c,.298);
        box(sx,2.614,z+1.579,b+.001,.246,.04,c)
      }
      for(const d of [-1,1]){
        const sx=x+d*w*.481;
        shaft([sx,2.21,z+.131],[sx,2.736,z+1.56],.023,iron)
      }
    }
    const emitters=this.emitters=[];
    function shop(x,z,w,brand,i){
      const width=w-1.46,step=(width-1.33)*.5;
      box(x,1.81,z+.142,width,3.396,.379,brand);
      for(const s of [-1,1]){
        const px=x+s*(step*.5+.665);
        S(pane,parlour.material,px,1.569,z+.359,step-.283,2.127,1,0xffeddb);
        emitters.push({center:[px,1.569,z+.359],halfU:[(step-.283)*.5,0,0],halfV:[0,1.0635,0],
          color:[1,.49,.21],power:1.75})
        box(px,2.157,z+.392,step-.271,.059,.069,brand);
        for(const a of [-1,1])box(px+a*(step-.283)/6,1.566,z+.394,.057,2.125,.056,brand);
        box(px,.445,z+.401,step-.101,.123,.253,stone);
        box(px,.269,z+.352,step-.12,.17,.082,bright(brand,.64));
        for(const k of [1,2]){
          const xx=px+(k-1.5)*(step-.302)*.55;
          box(xx,2.567,z+.407,(step-.25)*.21,.029,.043,brass)
        }
      }
      // A brass threshold and a framed glazed entrance.
      box(x,1.397,z+.361,1.238,2.536,.183,0x24241e);
      box(x,1.397,z+.428,1.173,2.481,.137,brand);
      S(pane,parlour.material,x,1.482,z+.513,.91,1.885,1,0xfcebd6);
      box(x+.395,1.087,z+.603,.047,.492,.057,brass);
      box(x,.183,z+.47,1.377,.075,.675,stone);
      box(x,2.149,z+.532,.956,.071,.056,brand);
      for(const a of [-1,1])box(x+a*.623,1.428,z+.496,.075,2.531,.142,bright(brand,1.27));
      if(i!==5){
        const hung=i===1||i===4||i===6||i===9;
        if(hung)awning(x,z,width-.03,i===4?0x9b4435:i===6?0xad6a34:brand);
        const length=Math.min(5.52,width*.66);
        box(x,3.364,z+.431,length+.151,.847,.254,brand);
        marks.card(i,x,3.364,z+.568,length,.788,brand,blockPalette[i][6],signDetails[i]);
        for(const a of [-1,1]){
          const xx=x+a*(length*.5-.25);
          shaft([xx,3.79,z+.19],[xx,3.93,z+.777],.031,bronze);
          flat(xx,3.932,z+.781,.231,.104,.244,bronze);
          lightPanel(xx,3.876,z+.773,.153,.025,.165)
        }
      }else{
        box(x,3.342,z+.457,7.92,.963,.25,brand);
        marks.card(i,x,3.342,z+.598,6.014,.915,brand,blockPalette[i][6],signDetails[i]);
        for(const s of [-1,1])for(let q=0;q<3;q++)box(x+(3.262+q*.17)*s,3.342,z+.593,.076,.723,.062,brass)
      }
    }


    function mansard(x,y,z,w,n,clr){
      // A low hipped attic behind the zinc apron. Pitched seams and real
      // copper drip caps catch the sun at low angles.
      box(x,y+1.193,z-6.107,w-.31,2.38,9.82,0x535553);
      flat(x,y+1.31,z-.49,w+.06,.167,3.126,slate,-1.099);
      flat(x,y+2.688,z-5.708,w+.19,.157,9.304,slate);
      for(let j=0;j<=2*n;j++)
        flat(x+(j/(2*n)-.5)*(w-.385),y+1.39,z-.433,.043,.156,3.057,0x566967,-1.099);
      for(let a=0;a<n;a++){
        const sx=x+(a+.5-n*.5)*(w-1.566)/n;
        box(sx,y+1.081,z-.612,1.336,1.78,1.372,clr);
        windowBay(sx,y+1.083,z+.061,.835,1.24,ivory,0);
        flat(sx,y+2.04,z-.565,1.618,.147,1.942,0x4d635e);
        box(sx,y+1.919,z+.21,1.43,.123,.272,stone)
      }
    }
    function steppedRoof(x,y,z,w,clr,trim,tower=false){
      const n=tower?4:6,rise=tower?.94:.794;
      for(let j=0;j<n;j++){
        const b=tower?w-(w-4.16)*(j+1)/n:w*(1-.83*(j+1)/n);
        S(cube,brick,x,y+rise*(.5+j),z-5.28,b,rise+.016,10.56,bright(clr,.939+j*.009));
        box(x,y+rise*(j+1),z+.04,b+.22,.118,.41,trim);
        for(const d of [-1,1])flat(x+d*(b*.5-.16),y+rise*(j+.45),z+.067,.071,.32,.052,iron)
      }
      const top=y+rise*n;
      if(tower){
        const dz=z-.68,patina=0x508078;
        S(cube,brick,x,top+.033,dz-1.496,4.188,6.422,4.59,clr);
        for(const a of [-1,1]){
          box(x+a*2.087,top+.011,dz+.807,.281,6.282,.447,trim);
          box(x+a*1.912,top+3.474,dz+.828,.376,1.007,.449,trim)
        }
        for(const a of [-2.982,2.421,3.139])box(x,top+a,dz-1.46,4.795,.263,4.87,trim);
        S(round,metal,x,top+3.841,dz-1.354,1.892,1.432,1.892,patina);
        S(round,metal,x,top+4.525,dz-1.354,2.117,.151,2.117,patina);
        S(cap,metal,x,top+5.923,dz-1.354,2.429,2.927,2.429,patina,0,PI/6);
        S(round,metal,x,top+7.86,dz-1.354,.055,2.016,.055,brass);
        S(ball,metal,x,top+7.27,dz-1.354,.221,.236,.221,brass);
        S(ball,metal,x,top+8.77,dz-1.354,.121,.121,.121,brass);
        flat(x,top+8.51,dz-1.354,1.25,.04,.055,brass);
        const cy=top+.37,cz=dz+1.103;
        S(disc,metal,x,cy,cz,1.734,.382,1.734,iron,PI*.5);
        S(disc,metal,x,cy,cz+.182,1.579,.052,1.579,brass,PI*.5);
        S(disc,lamps,x,cy,cz+.235,1.496,.07,1.496,0x9b865d,PI*.5);
        for(let i=0;i<60;i++){
          const a=TAU*i/60,r=i%5?1.371:1.324;
          flat(x+sin(a)*r,cy+cos(a)*r,cz+.303,i%5?.021:.102,i%5?.082:.266,.061,iron,0,0,-a)
        }
        // Instanced hands share the same program as the ironwork and retain
        // their local axes while the sunlight and the clock advance.
        const dial=this.hands=new T.InstancedMesh(cube,metal,2);
        dial.name='Hafenuhr';dial.position.set(x,cy,cz+.386);
        dial.setColorAt(0,new T.Color(0x282e2d));dial.setColorAt(1,new T.Color(0x252928));
        root.add(dial);
        S(ball,metal,x,cy,cz+.465,.183,.183,.09,bronze);
        for(let k=-1;k<=1;k++)flat(x+.457*k,top-2.167,dz+.891,.201,.893,.193,iron)
      }else{
        const cy=y+rise*2.036;
        for(const d of [-1,1])windowBay(x+d*.944,cy,z+.035,1.019,1.427,trim,0);
        S(disc,metal,x,top-1.142,z+.092,.52,.163,.52,iron,PI*.5);
        S(disc,paint,x,top-1.142,z+.174,.426,.068,.426,0x956649,PI*.5);
        for(const j of [-2,-1,0,1,2])box(x,top-1.142+j*.136,z+.23,.665-abs(j)*.077,.049,.083,iron);
        S(ball,metal,x,top+.24,z-.016,.232,.263,.232,brass)
      }
    }
    const cornice=(x,y,z,w,c)=>{
      box(x,y,z+.12,w,.25,.49,c);
      box(x,y+.153,z+.179,w+.046,.096,.566,bright(c,.91));
      box(x,y-.176,z+.07,w-.074,.116,.351,bright(c,.83))
    };
    let edge=-68;
    for(const [i,[w,floors,wall,isBrick,roof,n,label,brand]] of blockPalette.entries()){
      const x=edge+w*.5,z=-12-(i%3)*.125,h=3.45+.254*(i%3),top=4.117+floors*h;
      edge+=w;
      const material=isBrick?brick:paint;
      const trim=i%3===0?0xc2b39c:i%3===1?0xe0d4bd:0xe9dfca;
      const cols=(w-1.457)/n;
      S(cube,material,x,top*.5-.146,z-5.587,w-.032,top+.287,11.174,wall);
      // Slabs at two heights, stepped lead cornice and stone shop plinth.
      box(x,.352,z+.15,w-.047,.616,.331,bright(stone,.657));
      cornice(x,4.053,z,w,trim);cornice(x,top,z,w,trim);
      for(let a=0;a<n*3;a++)box(x+(a+.5-n*1.5)*(w-.72)/(n*3),top-.365,z+.123,.152,.298,.257,trim);
      shop(x,z,w,brand,i);
      for(const d of [-1,1]){
        const end=x+d*(w*.5-.444);
        box(end,2.089,z+.331,.676,3.817,.679,trim);
        box(end,.454,z+.334,.839,.718,.845,bright(stone,.77));
        box(end,3.732,z+.31,.853,.435,.774,trim);
        if(!isBrick)for(let k=0;k<8;k++)box(end,.811+k*.387,z+.38,.746,.335,.674,bright(trim,.976));
        if(roof===3||!isBrick){
          const height=top-4.273;
          S(cube,material,end,4.112+height*.5,z+.155,.48,height,.367,bright(isBrick?wall:trim,.914));
          if(!lean)for(let j=0;j<Math.floor(height/.469);j++){
            const l=j%2?.593:.762;
            box(end,4.367+j*.469,z+.32,l,.408,.126,bright(trim,isBrick?.72:1.04))
          }
        }
        rod(end+d*.298,top*.5+.208,z+.475,.052,top-.216,.052,bronze);
        for(let k=0;k<floors;k++)rod(end+d*.298,4.536+k*h,z+.475,.071,.14,.071,bronze)
      }
      for(let floor=0;floor<floors;floor++){
        const y=4.144+h*(floor+.5);
        if(floor===1||roof===3)box(x,y-h*.5,z+.09,w-.193,.198,.305,trim);
        for(let k=0;k<n;k++){
          const sx=x+(k+.5-n*.5)*cols;
          const width=cols*(roof===3?.658:.527),height=h*(floor+1===floors?.532:.582);
          const isBalcony=(!isBrick&&floor===0&&k>0&&k<n-1)||(i===4&&floor===1&&(k===0||k===n-1));
          const coll=roof===3||roof===2;
          const shade=!isBrick&&i===4&&floor>0&&!isBalcony;
          windowBay(sx,y-(isBalcony?.202:0),z,width,height+(isBalcony?.405:0),isBrick?bright(trim,.91):trim,roof,shade);
          if(coll){
            const r=width*.543;
            S(arc,paint,sx,y+height*.493,z+.117,r,r*.49,.214,trim);
            box(sx,y+height*.501+r*.407,z+.21,.159,.24,.221,trim)
          }
          if(isBalcony)balcony(sx,y-height*.5-.528,z,Math.min(cols-.256,width+.843),trim);
          if(roof===3)for(const d of [-1,1]){
            S(cube,brick,sx+d*(width*.5+.465),y,z+.129,.351,h-.087,.396,bright(wall,.89))
          }
        }
      }
      if(roof===1)mansard(x,top,z,w,n,stone);
      else if(roof)steppedRoof.call(this,x,top,z,w,wall,trim,roof===3);
      else flat(x,top+.21,z-5.416,w+.273,.245,11.492,slate);
      const cx=x+w*(.141+.081*rnd()),cz=z-4.452;
      const height=roof===1?3.6:2.475;
      S(cube,brick,cx,top+height*.5,cz,.966,height,.956,wall);
      box(cx,top+height,cz,1.094,.194,1.121,stone);
      for(const a of [-1,1])rod(cx+a*.247,top+height+.307,cz,.159,.584,.159,0x866353)
    }


    function overpass(sign){
      const x=75*sign,steel=0x456360,dark=0x343d3b;
      // Riveted box girders span both sidewalks above the clear road.
      flat(x,5.697,.68,14,1.049,27.78,steel);
      flat(x,6.248,.68,14.206,.238,27.955,0x596760);
      for(const d of [-1,1]){
        const xx=x+d*6.782;
        for(const z of [-12.59,14.267]){
          box(x,2.483,z,14,5.221,1.115,0x998e7a);
          box(xx,2.685,z,.853,5.168,1.237,stone);
          box(xx,4.84,z,1.16,.452,1.875,stone);
          box(xx,.718,z,.976,1.442,1.432,0xa6987d)
        }
        for(const y of [5.176,6.293,8.67])flat(xx,y,.694,.657,.177,27.7,dark);
        for(let i=0;i<14;i++){
          const z=.685+(i-7)*1.958;
          flat(xx,6.953,z,.316,3.519,.163,steel);
          const base=i%2?8.66:6.37,tip=i%2?6.37:8.66;
          B(cube,metal,[xx,base,z],[xx,tip,z+1.958],.273,steel,.134);
          for(let k=0;k<2;k++)flat(xx+d*.203,5.713,z+k*.835,.061,1.19,.12,0x638278)
        }
        for(const y of [6.82,7.23])flat(xx,y,.65,.085,.064,27.316,iron)
      }
      for(let j=0;j<7;j++)flat(x-6+j*2,5.211,.675,.137,.216,27.64,steel);
      for(const dx of [-3.5,3.5])for(const z of [-3.25,3.25]){
        flat(x+dx,5.062,z,1.36,.231,.445,iron);
        lightPanel(x+dx,4.934,z,1.228,.046,.338)
      }
    }
    overpass(-1);overpass(1);
    // Sandstone facing of the embankment, tidal stain, bollards and quay rail.
    box(0,-1.286,13.963,136,2.743,.207,0x635f55);
    for(let i=0;i<68;i++){
      const x=-67+2*i;
      box(x,.086,13.743,1.989,.197,.747,bright(0x9b9180,.8+rnd()*.244));
      if(!lean)for(let k=0;k<5;k++)box(x+(k%2?.484:0),-.225-k*.444,14.043,1.981,.431,.135,
        bright(k>=3?0x4c5546:0x736e5f,.77+.38*rnd()));
      if(x===33)continue;
      rod(x, .685,13.77,.043,1.067,.043,iron);
      rod(x, .256,13.77,.097,.238,.097,iron);
      rod(x,1.207,13.77,.069,.079,.069,brass);
      if(i%6===1){
        rod(x,.333,13.432,.139,.385,.139,iron);
        rod(x,.54,13.432,.214,.114,.214,0x272d2d)
      }
    }
    for(const y of [.394,.677,1.124]){
      flat(-18.5,y,13.77,99,.045,.045,iron);flat(51.5,y,13.77,33,.045,.045,iron)
    }
    function bench(x,z){
      const wood=0x915c35;
      for(let j=0;j<5;j++)box(x,.62,z+.131-j*.093,1.958,.06,.081,bright(wood,.97+j*.041));
      for(let j=0;j<4;j++)box(x,.815+j*.103,z+.243+j*.026,1.958,.087,.054,bright(wood,1-j*.015),.15);
      for(const d of [-1,1]){
        const sx=x+.737*d;
        for(const a of [-1,1])flat(sx,.385,z+a*.181,.071,.472,.07,iron,a*.077);
        flat(sx,.553,z-.035,.095,.073,.556,iron);
        flat(sx,.826,z+.297,.065,.66,.067,iron,.213);
        shaft([sx,.559,z-.191],[sx,.802,z-.135],.024,iron);
        shaft([sx,.82,z-.135],[sx,.866,z+.248],.029,iron)
      }
    }
    for(const x of [-59,-42,-18,18,42,59])bench(x,12.914);
    function lamp(x,s){
      const z=7.22*s;
      rod(x,.337,z,.148,.367,.148,iron);rod(x,.892,z,.105,1.192,.105,iron);
      rod(x,3.381,z,.069,4.122,.069,iron);
      for(const y of [.503,1.36,5.065,5.36])rod(x,y,z,.114,.074,.114,bronze);
      shaft([x,5.322,z],[x,5.767,z-.71*s],.064,iron);
      shaft([x,5.767,z-.71*s],[x,5.693,z-1.9*s],.056,iron);
      shaft([x,5.033,z],[x,5.704,z-1.147*s],.032,iron);
      rod(x,5.628,5.32*s,.083,.192,.083,bronze);
      S(cap,metal,x,5.576,5.32*s,.346,.224,.346,iron);
      S(ball,lamps,x,5.451,5.32*s,.232,.149,.224,0xffc478);
      rod(x,5.474,5.32*s,.335,.043,.335,iron)
    }
    for(const x of [-60,-36,-12,12,36,60])for(const s of [-1,1])lamp(x,s);
    function signals(direction){
      const x=direction*3.4,z=-direction*6.95;
      rod(x,2.98,z,.082,5.682,.082,iron);
      rod(x,.449,z,.13,.674,.13,iron);
      rod(x,1.301,z,.09,.157,.09,0xefbf52);
      const head=(y,p)=>{
        const wash=direction*.155;
        flat(x,y,p,.253,1.452,.557,0x272a26);
        flat(x+wash*.9,y,p,.05,1.366,.476,0x171d1e);
        for(let j=0;j<3;j++){
          const cy=y+(1-j)*.426;
          S(disc,bulb,x+wash*1.25,cy,p,.166,.074,.166,[0xff0101,0xff9f03,0x00d540][j],0,0,PI*.5);
          flat(x+wash*1.63,cy+.203,p,.253,.023,.417,iron)
        }
      };
      head(3.225,z);head(4.943,-3.25*direction);
      shaft([x,5.656,z],[x,5.656,-3.02*direction],.064,iron);
      shaft([x,4.635,z],[x,5.656,-4.73*direction],.043,iron);
      // Request button on the pavement side.
      box(x,1.22,z-direction*.117,.187,.251,.17,0xeeb137)
    }
    signals(-1);signals(1);
    for(let d of [-1,1])for(let i=0;i<2;i++){
      const x=2.49*d,z=(i?1:-1)*7.08;
      rod(x,.58,z,.07,.852,.07,iron);rod(x,.929,z,.074,.074,.074,ivory)
    }
    // Uneven groups leave clear views to the clock, the terraces and the crossing.
    const trees=[
      [-64,-7.42,8.2,2,3.55],[-56,-7.42,6.7,0,2.4],[-49,-7.42,8.7,1,1.43],
      [-44,-7.42,9.3,1,1.69],[-32,-7.42,8.3,2,3.62],[-24,-7.42,7.2,0,2.54],
      [-18.7,-7.42,7.5,1,1.21],[-7.05,-7.42,6.36,0,2.26],
      [7.6,-7.42,7.52,0,2.5],[16,-7.42,8.9,1,1.53],[22.75,-7.42,8.2,2,3.61],
      [31,-7.42,7.6,0,2.93],[43.9,-7.42,9.1,1,1.56],[47.6,-7.42,9.33,1,1.46],
      [56.4,-7.42,7.4,0,2.63],[64,-7.42,8.64,2,3.23],
      [-62.6,12.94,9.51,2,3.95],[-53.1,12.99,8.2,1,1.83],[-46.7,12.96,9.42,1,1.72],
      [-37.8,12.96,7.25,0,2.82],[-28.46,12.98,7.91,2,3.07],
      [-8.98,7.5,6.41,0,2.34],[9.1,7.57,7.22,0,2.28],[16,12.96,8.5,1,1.4],
      [20.24,12.98,7.87,1,1.29],[39.22,12.97,9.02,1,1.58],
      [48.14,12.98,8.31,2,3.86],[54.62,12.93,7.2,0,2.73],[63.2,12.89,8.9,2,3.5]
    ];
    this.treeCount=trees.length;
    this.avenue=plantAvenue({root,lighting:light,lean,seed,trees,dusk});
    this.bistros=buildBistros({root,lighting:light,lean,seed,dusk,stamp:S,beam:B,cube,round,disc,ball,
      paint,metal,lamps});

    // Timber deck projecting over the water. Keep two metres clear at the gate.
    box(29.5,-.076,17.58,15.92,.424,7.22,0x44332b);
    for(let i=0;i<42;i++){
      const d=(21.17-13.98)/42;
      box(29.5,.117,13.98+(i+.5)*d,15.944,.066,d-.005,bright(0x916343,.89+.22*rnd()))
    }
    const edgeRail=(a,b)=>{
      const dx=b[0]-a[0],dz=b[1]-a[1],n=Math.ceil(hypot(dx,dz)/1.9);
      for(let j=0;j<=n;j++){
        const x=a[0]+j*dx/n,z=a[1]+j*dz/n;
        rod(x,.66,z,.043,1.034,.043,iron);
        rod(x,1.214,z,.08,.102,.08,brass);
        if(j%2===0)rod(x,-.96,z,.161,2.47,.161,0x51483c)
      }
      for(const y of [.431,.71,1.116])shaft([a[0],y,a[1]],[b[0],y,b[1]],y>1?.047:.021,y>1?bronze:iron)
    };
    edgeRail([21.64,14.01],[21.64,21.079]);edgeRail([37.38,14.01],[37.38,21.079]);
    edgeRail([21.64,21.079],[37.38,21.079]);

    // The railway crosses a second warehouse district. Layered silhouettes
    // cover the horizon beyond the quay without blocking the bridge opening.
    const muted=light.surface(windowRows({name:'Kai · Docks',roughness:.849,wet:false,shadow:false,reflection:.096,
      environment:false},{dusk}));
    // Ornamental roof lights along the far bank on the landward side.
    for(const dir of [-1,1]){
      const r=random(319+(dir===1?10:0));
      for(let j=0;j<21;j++){
        const sx=dir*(j*8.6+3),h=10.4+r()*13.7,sz=-39.179-r()*15.6;
        const tone=[0x715249,0x806454,0xa29982,0x756660,0x676064][Math.floor(r()*5)];
        S(cube,muted,sx,h*.5,sz,12.81,h,17.33,bright(tone,.69));
        S(cube,muted,sx,h+.91,sz-2.27,8.774,1.88,6.724,0x4c4947);
        if(j%4===0){
          S(round,muted,sx,h+7.82,sz,.866,15.87,.866,0x6d493e);
          S(round,muted,sx,h+15.76,sz,1.017,.424,1.017,slate)
        }
      }
      const quayColor=0x5d5a50;
      // This return wall closes the distant channel at the foot of the
      // railway. Leave the turning islands clear at |x| <= 114.
      for(let k=0;k<8;k++){
        const sx=dir*(132+14*r()),sz=-45+17*k,h=9+r()*(k%2?9.5:15.5);
        const hue=[0x8e6856,0x76513f,0x676863,0x937d68][k%4];
        S(cube,muted,sx,h*.5,sz,14.61,h,19.372,hue);
        S(cube,muted,sx,h+.191,sz,14.991,.377,19.801,slate);
        S(cube,muted,sx-.6,h+.85,sz+4.267,7.462,1.52,4.27,0x675e55);
        S(cube,muted,sx+1.642,h+2.757,sz-3.71,1.01,6.675,1.21,0x764d3c);
        S(cube,muted,sx+1.641,h+6.093,sz-3.71,1.34,.38,1.54,slate);
        if(k%2===0)for(let a=0;a<3;a++){
          const peak=sz-6.44+6.438*a;
          for(const j of [-1,1])S(cube,muted,sx,h+1.158,peak+j*1.615,14.942,.213,3.966,0x464d4b,j*.548);
          S(cube,muted,sx,h+.864,peak,14.593,1.703,3.354,0x67615a)
        }
        if(k>3){
          S(cube,muted,dir*135,-1.365,sz,37.9,5.04,17.14,quayColor);
          S(cube,muted,dir*116.434,1.154,sz,1.22,.39,17.01,0x938a7e);
          for(let l=0;l<3;l++){
            const dz=sz+(l-1)*5.666;
            S(cube,muted,dir*115.822,.44,dz,.653,2.818,.621,0x403f38)
          }
          if(k%2){
            S(round,muted,dir*121.84,4.25,sz,3.4,8.5,3.4,0x6a716c);
            S(round,muted,dir*121.84,8.48,sz,3.6,.424,3.6,slate);
            S(round,muted,dir*121.84,6.58,sz,3.58,.651,3.58,0xb9975a)
          }
        }
      }
    }

    this.atlas=marks.finish();
    this.setHours=dialInstances(this.hands);
    this.batches=finish();
    for(const mesh of this.batches)fitStaticBounds(mesh,{fresh:true});
    this.update(0,null,0,'green')
  }
  update(dt,camera,evening,signal,hour=15.5+3.6*evening,elapsed=0,weather){
    this.avenue.update(elapsed,weather);
    this.signal.value=signal==='green'?2:signal==='amber'?1:0;
    this.dusk.value=evening;this.rooms.lit=.137+.657*evening;this.parlour.lit=.87-.18*evening;
    this.setHours(hour)
  }
  dispose(){
    this.avenue.dispose();this.bistros.dispose();
    disposeTree(this.root,{maps:false});
    this.root.clear();this.batches.length=0;this.atlas.dispose()
  }
}
