import * as T from 'three';
import {random,TAU} from '../engine/math.js';
import {skin,finish} from '../engine/packed-parts.js';
import {PackedFaces} from '../engine/face-batch.js';

const {sin,cos,hypot,PI}=Math;
const iron=0x293334,ink=0x1d343c,brass=0xc39657,china=0xfff2d9,cream=0xefe1c1;
const teak=0x985732,oak=0xb17a4f,straw=0xe6b46f,crust=0xae6329;
const blue=0x214e68,brick=0xb0402f,sea=0x277569,honey=0xdb9039,flame=0xffc478;
const lids=[brick,0x593a2c,blue,sea];
const placeY=.9,seatY=.605;
const point=(x,y,z,angle,r)=>[x+sin(angle)*r,y,z+cos(angle)*r];

// Pack all the opaque settings together. UV.x flags linen, UV.y records
// the local table light so it can fade at dusk without rebuilding geometry.
function surfaces(lean){
  const parts=skin(lean,true),colors=new Map();
  let warmth=.3;
  function paint(color,rough,metal){
    const key=color+16777216*(Math.round(rough*255)+256*Math.round(metal*255));
    let m=colors.get(key);
    if(!m)colors.set(key,m=finish(color,rough,metal));
    return m
  }
  function face(a,b,d,e,col,rough=.52,metal=0,cloth=0,light=warmth){
    const points=e?[a,b,d,e]:[a,b,d];
    parts.face(paint(col,rough,metal),points.map(p=>[...p,1,cloth,light]))
  }
  function lathe(x,y,z,rows,sides,rough=.4,metal=0,stretch=1,angle=0){
    parts.profile([x,y,z],rows.map(([r,h,c])=>[r,h,c===undefined?null:paint(c,rough,metal),0,warmth]),
      sides,stretch,angle)
  }
  function rod(a,b,r,col,n=5,metal=.35){
    const dir=new T.Vector3().subVectors(new T.Vector3(...b),new T.Vector3(...a)).normalize();
    const u=new T.Vector3().crossVectors(dir,Math.abs(dir.y)<.9?new T.Vector3(0,1,0):new T.Vector3(0,0,1)).normalize();
    const v=new T.Vector3().crossVectors(dir,u);
    parts.grid(paint(col,.41,metal),n,1,(t,h)=>{
      const q=h?b:a,c=r*cos(t*TAU),s=r*sin(t*TAU);
      return [q[0]+u.x*c+v.x*s,q[1]+u.y*c+v.y*s,q[2]+u.z*c+v.z*s,1,0,warmth]
    },true)
  }
  return {face,lathe,rod,mesh:parts.mesh,setWarmth:w=>{warmth=w}}
}

// Coordinates in the local frame of each table or chair. Forward is +Z.
function frame(x,z,yaw){
  const c=cos(yaw),s=sin(yaw);
  return (u,y,v)=>[x+c*u+s*v,y,z-s*u+c*v]
}

// Keep disposal separate from construction so the material handles do not
// retain temporary vertex lists or the caller's static batch builder.
function releaseBistros(pieces,atlas){
  return ()=>{
    if(!pieces.length)return;
    for(const m of pieces){
      m.removeFromParent();m.geometry.dispose();m.material.dispose()
    }
    atlas.dispose();atlas=null;pieces.length=0
  }
}

export function buildBistros({root,lighting,lean=false,seed=1701,dusk,stamp:S,beam:B,cube,round,disc,ball,paint,metal,lamps}){
  const seats=[],lights=[],pieces=[];
  const set=random(seed+825),rnd=random(seed+131),jitter=()=>rnd()-.5;
  const detail=surfaces(lean),glass=surfaces(lean);
  const {face,rod,lathe}=detail;
  const box=(...args)=>S(cube,paint,...args);
  const fitting=(...args)=>S(cube,metal,...args);
  const rail=(a,b,w,col,d=w)=>B(cube,metal,a,b,w,col,d);
  const place=(x,z,yaw)=>frame(x,z,yaw);
  const lamp=(x,y,z,radius)=>lights.push({x,y,z,radius});
  const settings=lean?6:10;
  const metalN=lean?4:6;
  function lightbulb(x,y,z,r){
    const small=lean||r<.03;
    S(small?round:ball,lamps,x,y,z,r,small?r*1.72:r*1.26,r,flame)
  }

  function flower(x,y,z,r,col,angle){
    // A small cup of overlapping petals, with a bright centre.
    const n=lean?4:6;
    for(let k=0;k<n;k++){
      const a=angle+k*TAU/n,h=y+r*(.26+sin(5*a)*.24);
      face([x,y,z],point(x,h,z,a-.56,r*.68),point(x,h+.16*r,z,a,r),
        point(x,h,z,a+.56,r*.68),col,.69)
    }
    face([x-r*.28,y+.002,z],[x,y+.004,z+r*.28],[x+r*.28,y+.002,z],[x,y+.004,z-r*.28],0xffca43)
  }
  function leaf(x,y,z,a,h,r,w,col){
    const b=[x,y,z],t=point(x,y+h,z,a,r),m=point(x,y+h*.81,z,a,.46*r);
    const l=point(...m,a-PI*.5,w),q=point(...m,a+PI*.5,w);
    if(lean){face(b,l,t,q,col,.84);return}
    m[1]+=.37*w;
    face(b,l,t,m,col,.84);
    face(b,m,t,q,col,.81)
  }
  function garden(x,z,length,tone,yaw=0){
    const pt=place(x,z,yaw),h=.386;
    box(...pt(0,.15+h*.5,0),length,h,.324,tone,0,yaw);
    box(...pt(0,.15+h+.012,0),length-.039,.031,.299,0x41332b,0,yaw);
    for(const s of [-1,1]){
      box(...pt(0,.15+h-.017,s*.168),length+.031,.055,.035,oak,0,yaw);
      if(!lean){
        box(...pt(0,.228,s*.166),length+.016,.041,.02,teak,0,yaw);
        for(const j of [-1,1])fitting(...pt(j*(length*.5-.057),.343,s*.171),.033,.385,.012,iron,0,yaw)
      }
    }
    const n=Math.ceil(length*(lean?2.45:3.24));
    for(let j=0;j<n;j++){
      const [u,,v]=pt((j+.5-n*.5)*(length-.12)/n,0,.053*jitter());
      const a=rnd()*TAU;
      for(let k=0;k<(lean?10:17);k++){
        const p=a+k*2.4,r=.086+rnd()*.115;
        leaf(u,.557,v,p,.056+rnd()*.317,r,.029+rnd()*.031,
          [0x345533,0x547534,0x6a873e,0x839644][k%4])
      }
      const col=[0xf04838,0xf2e5ad,0xb85c92,0xe03132][(j+Math.floor(x+60))%4];
      for(let k=0;k<(lean?2:5);k++){
        const q=point(u,.724+.138*rnd(),v,a+k*2.24,.061+.055*rnd());
        if(!lean)rod([u,.57,v],q,.004,0x47692d,3,0);
        flower(...q,.043+rnd()*.022,col,k)
      }
    }
  }

  function chair(x,z,yaw,style){
    const pt=place(x,z,yaw),wood=[0x963c2b,teak,0x2a5c66,0x9b5935][style];
    const trim=[0x473929,iron,cream,ink][style];
    const tint=style===3&&set()<.41?0x2c6265:wood;
    const leg=(a,b,r=.028)=>rail(pt(...a),pt(...b),r,trim);
    for(const s of [-1,1]){
      leg([s*.189,.153,.167],[s*.158,.588,.123]);
      leg([s*.193,.153,-.186],[s*.163,.588,-.136]);
      leg([s*.163,.571,-.134],[s*.184,1.052,-.235],.027);
      if(!lean)leg([s*.182,.341,-.162],[s*.175,.341,.148],.019);
      if(style===3){
        leg([s*.207,.592,.142],[s*.207,.806,.116],.021);
        box(...pt(s*.207,.804,-.04),.048,.033,.365,tint,0,yaw)
      }
    }
    if(style===0){
      lathe(x,seatY,z,[[.207,-.047,trim],[.214,-.036,tint],[.214,0,tint],[0,0]],lean?9:15);
      // Bentwood crown and the smaller steam-bent hoop beneath it.
      for(let loop=0;loop<(lean?1:2);loop++){
        const n=lean?4:7,r=loop?.173:.181;
        let last;
        for(let i=0;i<=n;i++){
          const a=i*PI/n,q=pt(cos(a)*r,(loop?.811:.982)+sin(a)*(loop?.146:.111),
            (loop?-.184:-.22)-.026*sin(a));
          if(i)rod(last,q,loop?.012:.017,tint,metalN,.03);
          last=q
        }
      }
    }else{
      const slats=lean?1:4;
      for(let i=0;i<slats;i++)box(...pt(0,seatY-.021,(i+.5-slats*.5)*.394/slats),.424,.042,.394/slats-.008,
        i%2?tint:wood,0,yaw);
      if(style===1){
        box(...pt(0,1.017,-.229),.427,.118,.043,tint,-.16,yaw);
        for(const s of [-1,1])rail(pt(s*.158,.685,-.177),pt(-s*.154,.96,-.223),.023,trim)
      }else{
        const count=lean?2:3;
        for(let i=0;i<count;i++){
          const y=.833+(i+.5)*.231/count;
          box(...pt(0,y,-.208-(y-.94)*.183),.429,.228/count-.011,.034,
            i===1&&style===3?cream:tint,-.18,yaw)
        }
      }
    }
    seats.push({x,z,yaw,tableY:placeY,seatY})
  }

  function plate(x,y,z,r,trim){
    lathe(x,y,z,lean?[[r,0,china],[r,.019,china],[0,.019]]:
      [[r*.66,.001,china],[r,.024,trim],[r*.923,.025,china],[r*.696,.012,china],[0,.012]],
      lean?8:13,.234)
  }
  function bread(x,y,z,a){
    lathe(x,y,z,[[.029,0,crust],[.037,.018,straw],[.028,.04,0xde8d39],[0,.049]],
      lean?5:8,.75,0,1.53,a);
    if(!lean){
      const pt=place(x,z,a);
      for(const s of [-1,0,1]){
        const v=s*.019;
        face(pt(v-.009,.039+y,-.018),pt(v-.004,.047+y,0),pt(v+.013,.039+y,.018),pt(v+.003,.049+y,0),0xffcf7c)
      }
    }
  }
  function porcelain(x,y,z,a,tone){
    lathe(x,y,z,[[.032,0,tone],[.046,.067,china],[.04,.069,china],[.039,.061,0x4a2d21],[0,.061]],settings,.21);
    const pt=place(x,z,a);
    const ears=[[.043,.056],[.062,.056],[.068,.04],[.063,.028],[.039,.015]];
    if(!lean)for(let k=1;k<ears.length;k++)
      rod(pt(ears[k-1][0],y+ears[k-1][1],0),pt(ears[k][0],y+ears[k][1],0),.005,china,4,0)
  }
  function wine(x,y,z,kind){
    const wine=kind?0xc38d34:0x9d443b,sky=0xdaefe8;
    const steps=lean?6:9;
    glass.lathe(x,y,z,[[.034,0,sky],[.005,.009,sky],[.004,.074,sky],[.037,.102,sky],[.041,.124,sky],[.032,.176]],steps);
    lathe(x,y,z,[[.006,.078,wine],[.035,.103,wine],[.037,.12,kind?0xffdc87:0xeb9788],[0,.12]],steps,.13,.09);
    if(!lean){
      lathe(x,y,z,[[.032,.174,0xf5ebd7],[.032,.177]],steps,.138,.371);
      rod([x+.019,y+.098,z+.026],[x+.026,y+.141,z+.023],.0023,china,3,.36)
    }
  }
  function cutlery(pt,edge){
    for(const s of [-1,1]){
      const x=s*.127;
      const y=placeY+.006;
      rail(pt(x,y,edge-.084),pt(x,y,edge+.028),.009,0xb7b8b2,.006);
      rail(pt(x,y,edge+.025),pt(x,y,edge+.088),s===1?.018:.016,0xe6e1d7,.005);
      if(!lean&&s<0)for(let j=-1;j<=1;j++){
        const a=x+j*.006;
        rod(pt(a,y,edge+.083),pt(a,y,edge+.109),.0019,0xcacacc,3,.71)
      }
    }
  }
  function napkin(pt,edge,tone){
    const y=placeY+(lean?.022:.015);
    const a=pt(-.053,y,edge-.061),b=pt(.049,y,edge-.053),c=pt(.054,y,edge+.062);
    const d=pt(-.049,y,edge+.053);
    const m=pt(-.015,y+.026,edge-.058),n=pt(.016,y+.026,edge+.058);
    face(a,m,n,d,cream,.81,0,1);
    face(m,b,c,n,tone,.81,0,1);
    if(!lean){
      face(a,b,m,null,tone,.81,0,1);
      face(c,d,n,null,tone,.81,0,1)
    }
  }
  function cover(x,z,yaw,style,distance){
    const pt=place(x,z,yaw),y=placeY+.002;
    const base=distance-(distance>.72?.307:.195);
    const at=(u,h,v)=>pt(u,y+h,v);
    if(style<2){
      plate(...at(.085,0,base+.029),.083,style?copper:brick);
      porcelain(...at(.085,lean?.02:.013,base+.029),yaw,style?ink:china);
      plate(...at(-.109,0,base),.091,style?sea:brick);
      bread(...at(-.109,lean?.02:.013,base),yaw+.52);
      const q=at(-.096,.006,base+.127);
      box(...q,.144,.009,.061,lids[style],0,yaw+.11);
      if(!lean)rail(at(.154,.007,base-.047),at(.168,.007,base+.068),.012,0xc2bdb2,.006)
    }else{
      plate(...at(0,0,base),.111,style===3?sea:blue);
      napkin(pt,base,lids[style]);
      cutlery(pt,base);
      wine(...at(.168,0,base+.102),rnd()<.63)
    }
  }
  function bouquet(x,z,style){
    const y=placeY+.002;
    const glaze=[0x4c8384,cream,blue,0x67a294][style];
    lathe(x,y,z,[[.038,0,glaze],[.054,.079,glaze],[.026,.117,brass],[.026,.136,ink],[0,.136]],
      lean?6:10,.217);
    for(let i=0;i<(lean?2:4);i++){
      const a=i*2.39+style;
      const q=point(x,y+.22+rnd()*.066,z,a,.036+.038*rnd());
      rod([x,y+.128,z],q,.004,0x63733e,3,0);
      leaf(x,y+.143,z,a,.046,.078,.016,0x6a863a);
      flower(...q,.031,i%2===0?0xda4442:0xffe6be,a)
    }
  }
  function lantern(x,z){
    const h=placeY+.001;
    lathe(x,h,z,[[.061,0,iron],[.061,.014,brass],[.053,.028,ink],[0,.028]],lean?6:9,.302,.52);
    S(round,lamps,x,h+.078,z,.039,.096,.039,flame);
    lathe(x,h,z,[[.059,.124,iron],[.028,.165,brass],[0,.169]],lean?6:9,.334,.638);
    if(!lean)for(let j=0;j<4;j++)rod(point(x,h+.014,z,j*PI*.5,.05),point(x,h+.126,z,j*PI*.5,.05),.005,iron,4);
    lamp(x,h+.084,z,.86)
  }
  function stand(x,z,a,r,style){
    const pt=place(x,z,a);
    // Pedestal foot and raised brass collar, no legs across the guest's knees.
    S(round,metal,x,.191,z,.181,.076,.181,iron);
    S(round,metal,x,.534,z,.041,.65,.041,iron);
    if(!lean){
      lathe(x,.217,z,[[.148,0,iron],[.061,.042,brass],[.053,.069,iron],[.045,.176]],8,.32,.54);
      S(round,metal,x,.821,z,.137,.073,.137,iron)
    }
    if(style===0){
      S(lean?round:disc,paint,x,.876,z,r-.003,.048,r-.003,china);
      lathe(x,placeY,z,[[r+.001,-.043,brass],[r+.001,-.009,ink],[r+.001,.001,lids[0]],[r-.012,.001]],lean?8:36,.29,.45)
    }else{
      const tone=style===1?teak:style===2?0xa57455:oak;
      const n=lean?3:style===1?5:7,step=2*r/n;
      for(let j=0;j<n;j++){
        const color=new T.Color(tone).multiplyScalar(1+jitter()*.215);
        box(...pt((j+.5-n*.5)*step,.875,0),step-.003,.05,2*r,color,0,a)
      }
      for(const s of [-1,1])box(...pt(0,.837,s*r*.826),r*1.891,.036,.046,style===1?iron:teak,0,a);
      // A folded linen runner follows the tabletop over both edges.
      const tone2=style===1?0x9c6c54:style===2?0x32556b:0x33675e;
      const edge=r+.003;
      for(const [u,w,col] of [[0,.078,cream],[-.086,.008,tone2],[.086,.008,tone2]]){
        const left=u-w,right=u+w,y=placeY+.001;
        face(pt(left,y,-edge),pt(left,y,edge),pt(right,y,edge),pt(right,y,-edge),col,.78,0,1);
        for(const s of [-1,1]){
          const v=s*edge;
          face(pt(left,y,v),pt(right,y,v),pt(right+.008,y-.117,v+s*.009),pt(left+.008,y-.115,v+s*.009),col,.77,0,1)
        }
      }
    }
  }

  const copper=0xac6342;
  function table(x,z,style,number=2,shade=0){
    const terrace=style===3,four=number===4;
    const r=four?.512:terrace?.401:.372;
    const distance=four?.785:terrace?.65:.62;
    const a=(set()-.5)*(terrace?.194:.081);
    const pt=place(x,z,a);
    detail.setWarmth(terrace?.59:style===0?.37:.3);
    stand(x,z,a,r,style);
    for(let i=0;i<number;i++){
      const turn=[-PI*.5,PI*.5,PI,0][i]+a+(set()-.5)*.084;
      const [u,,v]=point(x,seatY,z,turn,distance);
      const yaw=Math.atan2(x-u,z-v);
      chair(u,v,yaw,style);
      cover(u,v,yaw,style,distance)
    }
    if(style<2)bouquet(x,z,style);
    else{
      // On the narrow two-tops the pitcher and lantern sit across the
      // axis of the place settings, leaving both plates unobstructed.
      const [u,,v]=four?pt(.105,0,.001):pt(.009,0,-.116);
      const [q,,s]=four?pt(-.112,0,-.013):pt(-.009,0,.117);
      bouquet(u,v,style);
      lantern(q,s);
      const [b,,c]=four?pt(.005,0,.123):pt(.232,0,.224);
      bread(b,placeY+.003,c,a+.31);
      if(!lean&&four)bread(...pt(.018,placeY+.006,-.131),a-.24)
    }
    if(shade)umbrella(x,z,shade,a)
  }

  function umbrella(x,z,id,turn){
    const [r,peak,sides,col,edge]=[
      [1.435,2.978,12,brick,0x762d23],[1.314,2.853,10,sea,0x174d45],
      [1.478,3.051,12,blue,0x244755],[1.286,2.957,10,honey,0xa35d2c]
    ][id-1];
    const top=peak-.39,step=TAU/sides,base=turn+step*.24;
    const canvas=0xffebcb;
    detail.setWarmth(.082);
    S(round,metal,x,(peak+placeY)*.5,z,.031,peak-placeY,.031,brass);
    lathe(x,peak,z,[[.089,-.024,cream],[.089,.018,brass],[.04,.063,teak],[0,.089]],10,.39,.45);
    lathe(x,top-.475,z,[[.052,0,brass],[.056,.081,iron],[.041,.103,oak],[.035,.166]],8,.3,.43);
    for(let i=0;i<sides;i++){
      const a=i*step+base,b=a+step;
      // The slight catenary between ribs repeats as a deeper scalloped hem.
      const cloth=(u,k)=>{
        const arc=sin(PI*u);
        return [x+r*k*(sin(a)*(1-u)+sin(b)*u),
          peak-.39*k**1.36-k*(.048-.022*k)*arc,
          z+r*k*(cos(a)*(1-u)+cos(b)*u)]
      };
      const rib=cloth(0,1),hinge=cloth(0,.543);
      const n=lean?2:4,m=lean?2:3;
      const color=id===2?canvas:id===3?(i%3?canvas:col):i%2?canvas:col;
      for(let j=0;j<n;j++){
        const u=j/n,v=(j+1)/n;
        for(let l=0;l<m;l++){
          const lo=l/m,hi=(l+1)/m;
          face(cloth(u,lo),cloth(u,hi),cloth(v,hi),l?cloth(v,lo):null,color,.815,0,1)
        }
        const hem=(q,k)=>{const a=cloth(q,1);a[1]-=k+.076+.045*sin(q*PI);return a};
        face(cloth(u,1),hem(u,0),hem(v,0),cloth(v,1),id===2?col:color,.788,0,1);
        face(hem(u,0),hem(u,.018),hem(v,.018),hem(v,0),id===2?cream:edge,.73,0,1)
      }
      if(!lean){
        for(let j=0;j<m;j++)rod(cloth(0,j/m),cloth(0,(j+1)/m),.0075,cream,3,.02);
        rod([x,peak-.029,z],[hinge[0],hinge[1]-.018,hinge[2]],.012,oak,4,.11);
        rod([hinge[0],hinge[1]-.018,hinge[2]],rib,.012,oak,4,.11)
      }
      if(lean)rod([x,peak-.018,z],rib,.011,oak,4,.11);
      if(!lean||i%2===0)rod([x,top-.388,z],hinge,.011,teak,4,.17);
      if(i%2===0||!lean){
        const [u,y,v]=cloth(0,.53);
        if(!lean)rod([u,y,v],[u,y-.089,v],.009,ink,4);
        lightbulb(u,y-.102,v,.027)
      }
    }
    lamp(x,top-.353,z,r*1.29)
  }

  function string(a,b,sag,n){
    const knot=t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t-4*t*(1-t)*sag,a[2]+(b[2]-a[2])*t];
    for(let i=1;i<=n;i++){
      const p=knot(i/n);
      rail(knot((i-1)/n),p,.014,iron);
      if(i===n)continue;
      if(!lean)fitting(p[0],p[1]-.029,p[2],.03,.062,.03,iron);
      lightbulb(p[0],p[1]-(lean?.034:.079),p[2],.041)
    }
  }
  function post(x,z,h){
    S(round,metal,x,(h+.15)*.5,z,.039,h-.15,.039,iron);
    S(round,metal,x,h,z,.064,.043,.064,brass);
    if(!lean)S(round,metal,x,.328,z,.063,.355,.063,iron);
    return [x,h-.058,z]
  }
  const boards=[];
  function menu(x,z,a,id){
    const pt=place(x,z,a),sign=id===3?sea:teak;
    const w=.557,h=.782,y=.735;
    // The front slate and the folding leg meet on a brass hinge.
    const edge=(u,y)=>pt(u,y,.225*(1.203-y));
    for(const s of [-1,1]){
      B(cube,paint,edge(s*.3,.158),edge(s*.3,1.237),.049,sign,.055);
      B(cube,paint,pt(s*.3,.158,-.246),pt(s*.3,1.201,.001),.044,oak);
      if(!lean)rail(edge(s*.3,.443),pt(s*.3,.443,-.176),.013,brass)
    }
    for(const v of [.309,1.157])box(...edge(0,v),.589,.057,.057,sign,-.221,a);
    B(round,metal,pt(-.346,1.197,0),pt(.346,1.197,0),.017,brass);
    box(...edge(0,y),w,.81,.029,ink,-.221,a);
    const corner=(s,d)=>{
      const height=y+h*.5*d;
      return pt(w*.494*s,height,.225*(1.203-height)+.019)
    };
    boards.push([id,corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1)])
  }

  // Starting at x=-68, the block widths put these doors at -12, 37 and 50.5.
  // Leave their brass thresholds and the footway at z=-9.25 unobstructed.
  const fronts=[
    [-12,[-4.4,-2.05,2.08,4.41]],
    [37,[-5.75,-3.77,-1.78,1.78,3.77,5.74]],
    [50.5,[-3.57,-1.73,1.75,3.6]]
  ];
  for(const [style,[door,offsets]] of fronts.entries()){
    for(const u of offsets)table(door+u,-10.69+(set()-.5)*.167,style);
    detail.setWarmth(.31);
    const color=[sea,teak,blue][style];
    const span=[5.7,6.967,4.531][style];
    for(const d of [-1,1]){
      const x=door+d*span;
      garden(x,-10.635,.94,color,PI/2)
    }
    menu(door+(style===0?-1.075:1.079),-10.126,style===0?.178:-.123,style);
    if(style===1){
      // The roastery has no projecting awning, so it can carry a festoon.
      for(const d of [-1,1]){
        const a=post(door+span*d,-10.355,2.857),b=[door+1.414*d,2.77,-10.726];
        rail([b[0],3.08,-11.451],b,.042,iron);
        string(a,b,.321,lean?7:8);
        lamp(door+4*d,2.347,-10.558,2.29)
      }
    }else{
      // Small enamel pendant shades tucked under the awning.
      for(const d of [-1,1]){
        const x=door+d*(style===0?3.16:2.637),z=-10.89;
        rod([x,2.844,z],[x,2.508,z],.012,ink,5);
        lathe(x,2.451,z,[[.159,0,color],[.052,.088,brass],[0,.124]],lean?7:12,.335,.331);
        lightbulb(x,2.419,z,.066);
        lamp(x,2.419,z,1.873)
      }
    }
  }

  // Two rows frame the central aisle. Keep the whole approach at x=32..34
  // open, including the extent of the parasols and all planter foliage.
  for(const [x,z,n,shade] of [
    [23.95,16.06,4,1],[27.02,16.14,2,0],[30.3,16.05,4,2],[35.54,16.28,4,0],
    [23.9,19.15,4,0],[27.17,19.2,4,3],[30.22,19.12,4,0],[35.52,19.11,2,4]
  ])table(x,z,3,n,shade);
  detail.setWarmth(.21);
  for(const z of [15.689,19.395]){
    garden(22.401,z,1.326,sea,PI/2);
    garden(36.726,z,1.323,ink,PI/2)
  }
  for(const x of [25.421,28.695,31.378,34.65])garden(x,20.449,.824,x<30?ink:sea);
  for(const x of [25.466,28.612])garden(x,14.982,.978,sea);
  menu(34.637,15.087,PI+.115,3);
  const a=post(22.354,14.962,3.53),b=post(22.353,20.484,3.49);
  const c=post(26.964,20.484,3.456),d=post(31.664,20.484,3.48),e=post(31.664,14.962,3.531);
  const f=post(34.284,20.484,3.42),g=post(36.761,20.484,3.36),h=post(36.761,14.971,3.462);
  string(a,b,.39,lean?5:7);string(b,c,.334,lean?6:7);string(c,d,.376,lean?6:7);
  string(d,e,.372,lean?5:7);string(f,g,.255,lean?4:6);string(g,h,.327,lean?6:7);

  const props=lighting.surface({name:'Kai · Gedecke und Schirme',vertexColors:true,packed:true,deform:'tint*=tint;',
    soft:false,side:T.DoubleSide,roughness:.46,uniforms:{bistroDusk:dusk},
    fragmentHeader:'uniform float bistroDusk;',
    coat:`
      if(vUV.x>.5){
        float weave=noiseAt(P.xz*1.81+P.y*.62);
        base*=.95+.1*weave;
      }
    `,
    shade:`
      color+=base*vec3(1.,.51,.19)*bistroDusk*vUV.y;
      if(vUV.x>.5)color+=base*saltEnergy*.089*max(0.,-dot(N,saltSun));
    `});
  const stemware=lighting.glass({name:'Kai · Weingläser',tint:0xd9e8dc,side:T.DoubleSide,
    opacity:.2,edge:.8,roughness:.09});
  pieces.push(detail.mesh(root,props,props.name),glass.mesh(root,stemware,stemware.name));
  const atlas=chalkboards(lean);
  const labels=lighting.surface({name:'Kai · Tageskarten',map:atlas,roughness:.8,grain:.11,soft:false,
    uniforms:{bistroDusk:dusk},fragmentHeader:'uniform float bistroDusk;',
    shade:'color+=base*vec3(1.,.73,.49)*(.142+.75*bistroDusk);'});
  const signs=new PackedFaces(labels.name,{uv:1,uv16:true});
  for(const [id,a,b,c,d] of boards)
    signs.face(0xffffff,a,b,c,d,[(id+.012)*.25,.99,(id+.988)*.25,.01]);
  const menus=signs.build(labels);root.add(menus);pieces.push(menus);

  return {seats,lights,dispose:releaseBistros(pieces,atlas)}
}

// Original chalk lettering. Each pair is a point on a 6 by 10 grid. Small
// shifts of the strokes keep the four slates from looking like printouts.
const chalk={
  A:'0915314569 1555',B:'09015162645505 5566685909',C:'6202210307194968',
  D:'090131526467493909',E:'61010969 0545',F:'090161 0545',G:'62022103071949686535',
  H:'0109 6169 0565',I:'1151 3139 1959',J:'1161 616749291807',
  K:'0109 0661 2469',L:'010969',M:'0901366169',N:'09016961',
  O:'11030719294967635111',Ö:'11030719294967635111 1a1b 5a5b',
  P:'09015162645505',Q:'11030719294967635111 3769',R:'09014152634405 3569',
  S:'62511103256567491908',T:'0161 3139',U:'010719496761',Ü:'010719496761 1a1b 5a5b',
  V:'0116395661',W:'0119365961',X:'0169 6109',Y:'013561 3539',Z:'01610969',
  0:'11030719294967635111',1:'133139 1959',2:'03114162630969',3:'02115163446667491908 2544',
  4:'510767 5159',5:'6101044466683908',6:'5211030719496765541405',7:'016119 1555',
  8:'150402115162645515 1506081959686655',9:'150402115162645515 64675919',
  ',':'48492c','-':'1555'
};

function chalkboards(lean){
  const k=lean?.625:1,w=288*k,h=400*k,width=w*4;
  const pixels=new Uint8Array(width*h*4),rnd=random(740);
  const chalkWhite=[255,245,219],yellow=[255,200,102];
  const cards=[
    ['MÖWE',[86,206,191],['Butterkuchen','3,60','Apfeltarte','4,80','Kaffee','3,20','Tee','3,50'],'Ofenfrisch'],
    ['RÖSTEREI',[255,164,101],['Espresso','2,80','Filter','3,60','Milchkaffee','4,20','Zimtschnecke','3,40'],'Seit 1911'],
    ['ELBFISCH',[129,211,239],['Matjes','12,50','Fischbrötchen','6,50','Kutterscholle','19,80','Krabbenbrot','15,40'],'Frisch vom Kai'],
    ['DECK 17',[255,151,119],['Fischsuppe','9,40','Flammkuchen','13,80','Riesling','6,00','Apfelschorle','4,20'],'Guten Appetit']
  ];
  for(let n=0;n<pixels.length;n+=4){
    const c=rnd()*12;
    pixels[n]=19+c;pixels[n+1]=35+c;pixels[n+2]=36+c;pixels[n+3]=255
  }
  for(const [id,[name,accent,items,footer]] of cards.entries()){
    function line(x,y,u,v,size,color){
      x*=k;y*=k;u*=k;v*=k;
      const r=size*k*.5,dx=u-x,dy=v-y,len=dx*dx+dy*dy||1;
      const lo=Math.max(0,Math.floor(Math.min(x,u)-r-1)),hi=Math.min(w,Math.ceil(Math.max(x,u)+r+1));
      for(let j=Math.max(0,Math.floor(Math.min(y,v)-r-1));j<Math.min(h,Math.ceil(Math.max(y,v)+r+1));j++){
        for(let i=lo;i<hi;i++){
          const a=Math.max(0,Math.min(1,((i-x)*dx+(j-y)*dy)/len));
          const d=Math.sqrt((x-i+dx*a)**2+(y-j+dy*a)**2);
          const f=Math.min(1,r+.62-d)*(.77+.23*rnd());
          if(f<=0)continue;
          const n=((j*width+id*w+i)*4);
          for(let t=0;t<3;t++)pixels[n+t]+=(color[t]-pixels[n+t])*f
        }
      }
    }
    function stroke(c,s,...p){
      for(let i=2;i<p.length;i+=2)line(p[i-2],p[i-1],p[i],p[i+1],s,c)
    }
    function label(str,x,y,height,align,color,limit=247){
      const size=height/8,step=Math.min(8.7*size,limit/str.length);
      const start=x-(str.length-.26)*step*align;
      for(const [j,glyph] of [...str.toUpperCase()].entries()){
        const paths=chalk[glyph];
        if(!paths)continue;
        const baseline=y+size*(rnd()-.55)*.34,points=[];
        for(const path of paths.split(' ')){
          points.length=0;
          for(let i=0;i<path.length;i+=2){
            const u=+path[i],v=path[i+1]==='a'?-1:path[i+1]==='b'?-1.27:path[i+1]==='c'?10.5:+path[i+1];
            points.push(start+j*step+(u+(9-v)*.047)*step/8.7+(.5-rnd())*.59,baseline+size*(v-1)+(.5-rnd())*.57)
          }
          stroke(color,Math.max(1.65,size*.93),...points)
        }
      }
    }
    stroke(accent,2,12,16,274,14,276,384,13,386,12,16);
    stroke(chalkWhite,1,18,21,269,20,270,378,18,379,18,21);
    label(name,144,42,26,.5,chalkWhite);
    stroke(accent,2.4,49,82,151,78,243,83);
    if(id===0){
      stroke(chalkWhite,4,70,119,89,116,111,118,136,127,162,108,193,101,211,102,192,109,169,121,139,145,116,131,92,123,70,119);
      stroke(yellow,3,121,135,105,141,128,139);
      stroke(accent,2,89,151,133,153,187,145);
      stroke(chalkWhite,2,54,102,65,108,78,100,88,99)
    }else if(id===1){
      stroke(chalkWhite,3,99,117,185,118,180,140,165,152,121,152,107,141,99,117);
      stroke(accent,3,184,121,201,119,207,129,195,139,181,137);
      stroke(yellow,3,82,152,117,158,174,157,212,150);
      for(const x of [126,142,158])stroke(chalkWhite,2.1,x,111,x+4,104,x-3,99,x,92)
    }else if(id===2){
      stroke(chalkWhite,3,63,131,88,114,124,104,161,111,193,126,222,107,216,130,224,151,190,134,160,146,115,149,82,140,63,131);
      stroke(accent,3,99,112,106,127,99,145,104,131);
      stroke(accent,3,121,105,138,95,162,110,148,104);
      stroke(yellow,5,84,125,86,125);
      for(const x of [127,143,159])stroke(accent,2,x,118,x+6,127,x,134)
    }else{
      stroke(chalkWhite,3,139,95,139,134,97,135,139,95);
      stroke(accent,3,145,106,146,133,188,132,145,106);
      stroke(yellow,4,83,141,201,139,175,151,106,151,83,141);
      stroke(chalkWhite,2,181,97,196,104,214,99)
    }
    for(let i=0;i<13;i++)stroke(accent,2,27+i*18,174,36+i*18,170,45+i*18,174);
    for(let i=0;i<4;i++){
      const y=197+i*36;
      label(items[2*i],28,y,14,0,chalkWhite,156);
      label(items[2*i+1],258,y,14,1,yellow,61)
    }
    stroke(accent,1.8,29,333,264,331);
    label(footer,144,347,15,.5,accent,225)
  }
  const map=new T.DataTexture(pixels,width,h);
  map.generateMipmaps=true;map.anisotropy=4;map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;map.colorSpace=T.SRGBColorSpace;map.needsUpdate=true;
  return map
}
