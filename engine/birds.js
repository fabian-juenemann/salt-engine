/*!
 * Wing kinematics adapted from Majid Manzarpour and contributors, threejs-procedural-animals.
 * https://github.com/majidmanzarpour/threejs-procedural-animals/blob/c95ae49346aa8e140a924376cec6cf0073d99512/src/core/rig/bird.js#L142-L178
 * Salt uses pivot matrices, a compact procedural mesh and independent real-time scheduling.
 *
 * MIT License
 *
 * Copyright (c) 2026 Majid Manzarpour and procedural-animals contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// Procedural birds. Millimetres in authoring space, metres in the scene.
// Local +Z points along the bill. Each row is a slice of the body or a
// strip of feathers. Folding changes both the surface and its normals.
import {
  BufferGeometry,BufferAttribute,Color,DoubleSide,DynamicDrawUsage,Euler,Frustum,
  Group,InstancedBufferAttribute,InstancedMesh,Matrix4,Mesh,ShaderMaterial,Sphere,Vector3
} from 'three';
import {TAU,clamp,damp,lerp,random,smooth} from './math.js';

const BODY=0,HEAD=1,EYE=2,BILL=3,FEET=4,TAIL=5,LEFT=6,RIGHT=7;
const king='kingfisher',tit='blue-tit';
const {sin,cos,sqrt,abs,min,max,PI,hypot}=Math;
const xyz=(x,y,z)=>new Vector3(x,y,z);
const color=new Color();

function template(isKing,lod){
  const high=lod===2,mid=lod===1,close=lod>0;
  const pos=[],spread=[],uv=[],colors=[],bones=[],indices=[],seams=[];
  const point=(bone,p,q,c,u,v,kind)=>{
    pos.push(...p);spread.push(...(q||p));bones.push(bone);
    color.setHex(c);
    // Linear colour. Preserve dark plumage with enough precision.
    colors.push(Math.round(65535*color.r),Math.round(65535*color.g),Math.round(65535*color.b));
    uv.push(Math.round(65535*(kind+.98*u)/8),Math.round(65535*v))
  };
  function grid(bone,m,n,kind,fn,clockwise=false){
    const first=bones.length,k=m+1;
    for(let i=0;i<=n;i++)for(let j=0;j<=m;j++){
      const u=j/m,v=i/n,[p,c,q]=fn(u,v);point(bone,p,q,c,u,v,kind);
      if(j===m&&bone<LEFT&&bone!==TAIL){
        const a=3*(first+i*k),b=a+3*j;
        if(abs(pos[a]-pos[b])+abs(pos[a+1]-pos[b+1])+abs(pos[a+2]-pos[b+2])<1e-5)
          seams.push(a,b)
      }
      if(!i||!j)continue;
      const a=first+(i-1)*k+j-1,b=a+1,d=a+k,e=d+1;
      if(clockwise)indices.push(a,d,b,b,d,e);
      else indices.push(a,b,d,b,e,d)
    }
  }
  function egg(bone,x,y,z,w,h,d,c,kind,segments=10,rows=7){
    grid(bone,segments,rows,kind,(u,v)=>{
      const a=u*TAU,b=(v-.5)*PI,t=cos(b);
      return [[x+w*sin(a)*t,y+h*sin(b),z+d*cos(a)*t],c]
    })
  }
  // A sparse second layer breaks the smooth outline at grazing angles.
  // Borrow the underlying normals so each pointed barb has a soft root.
  const fuzz=[],salt=random(isKing?781:215);
  function tuft(bone,kind,m,n,first,u,v,du,dv,drift,fn){
    const i=bones.length;
    const feather=(x,y,h)=>{
      const [p,c]=fn(x,y,h);
      fuzz.push(bones.length,first+Math.round(y*n)*(m+1)+Math.round(x*m));
      point(bone,p,null,c,x,y,kind)
    };
    feather(u-du,v,-.27);feather(u+du,v,-.27);
    feather(u+drift,v-dv,.22+.61*salt());
    if(bone===BODY)indices.push(i,i+1,i+2);
    else indices.push(i,i+2,i+1)
  }
  // Transverse profiles pass from the tail root to the throat. Keep the
  // silhouette rounded where the neck joins the chest.
  const body=[
    [-51,1.4,2,2.4],[-44,10,9,1],[-34,15.8,15.7,-1.2],[-20,20.2,20.8,-2.1],
    [-6,22.7,23.1,-2.3],[6,22.4,22.5,-1.7],[17,19.5,19.7,.3],
    [24,14.4,14.8,4.2],[27.5,8,7.8,8.5],[28.8,.8,1,11]
  ];
  const belly=isKing?0xde7726:0xefd14e,blue=isKing?0x036d88:0x29649d;
  const ringCount=high?28:mid?12:4,rows=high?18:mid?8:2;
  const torso=(u,v,h=0)=>{
    const a=TAU*u,t=v*(body.length-1),i=min(body.length-2,Math.floor(t)),f=t-i;
    const at=k=>{
      const a=body[i][k],b=body[i+1][k];
      const m=(b-body[max(0,i-1)][k])*.5,n=(body[min(i+2,body.length-1)][k]-a)*.5;
      return lerp(a,b,f*f*(3-2*f))+f*(1-f)*(m*(1-f)-n*f)
    };
    const top=cos(a);
    const c=top>.27?(isKing?(top>.86?0x28c5d3:blue):0x869246):belly;
    return [[sin(a)*(at(1)+h),at(3)+top*(at(2)+h),at(0)],c]
  };
  grid(BODY,ringCount,rows,1,torso,true);
  if(high)for(let i=0;i<206;i++){
    const u=.13+.74*salt(),v=.245+.554*salt();
    tuft(BODY,1,ringCount,rows,0,u,v,.004+.009*salt(),.034+.051*salt(),
      .012*(.5-salt())-.005*sin(TAU*u*2),torso)
  }

  const chin=isKing?0xffefd4:0xfaf0d2,black=0x142032;
  const [hw,hh,hd]=isKing?[20.3,18.3,22.6]:[19.8,19.2,20];
  const neck=isKing?4.7:1.75;
  // A low forehead and a full nape. Both eye caps follow this surface,
  // their rims close to the face even when the eyelids contract.
  const skull=(a,b,h=0)=>{
    const cy=cos(b),nz=cos(a)*cy,ny=sin(b);
    const x=sin(a)*cy*(hw*(1-.055*ny+.018*nz)+h);
    const y=ny*(hh+h)-nz*nz*(.96+.77*nz)-.37*nz;
    const z=nz*(hd+h)-neck*max(0,-nz)-1.9*ny*ny-.8*ny;
    return [x,y,z]
  };
  const crown=bones.length;
  grid(HEAD,high?36:mid?14:4,high?22:mid?8:2,2,(u,v)=>{
    const a=TAU*u,b=(v-.5)*PI,ny=sin(b),nz=cos(a)*cos(b);
    const c=ny>.32?blue:ny<-.5?chin:ny>-.06?black:isKing&&nz>-.48?0xc3611e:chin;
    return [skull(a,b),c]
  });
  if(high)for(let i=0;i<126;i++){
    const u=.205+.59*salt(),v=.41+.481*salt();
    tuft(HEAD,2,36,22,crown,u,v,.005+.011*salt(),.031+.038*salt(),
      (.5-u)*.13,(x,y,h)=>[skull(x*TAU,(y-.5)*PI,h),blue])
  }
  const nose=isKing?72:33;
  if(close)for(const s of [-1,1]){
    const eye=(u,v,h=0)=>{
      const x=.191*u,y=(isKing ? .187:.206)*v;
      return skull(s*(1.042+x),.103+y,.29+1.23*max(0,1-u*u-v*v)+h)
    };
    grid(EYE,high?20:8,high?6:3,4,(u,v)=>{
      const a=TAU*u;
      return [eye(cos(a)*v,sin(a)*v),0x111216]
    },s>0);
    if(high){
      // Soft sky and point highlights ride on the corneal bulge.
      egg(EYE,...eye(-.34,.33,.03),.44,.52,.45,0xfef5de,5,7,5);
      egg(EYE,...eye(-.03,.22,.02),.2,.22,.2,0xa0bdd3,5,5,4)
    }
  }
  // Curved culmen, separate lower mandible and a narrow gape.
  for(const upper of [true,false]){
    grid(upper?HEAD:BILL,high?10:mid?4:2,high?8:mid?2:1,3,(u,v)=>{
      const f=1-v*.987,a=(u-.5)*PI,g=upper?1:-1;
      const h=(upper?5.4:3.6)*f*(isKing?1:.87);
      const c=upper?(u<.14||u>.86?0x49555d:0x182634):0x303b43;
      return [[sin(a)*5*f,-2.8+g*(.1*f+cos(a)*h)+.9*sin(v*PI)-1.4*v,
        lerp(isKing?16:15,nose-(upper?0:.75),v)],c]
    },upper);
    if(high)grid(upper?HEAD:BILL,1,6,0,(u,v)=>
      [[(u-.5)*9.75*(1-v*.985),-2.8+(upper ? .1:-.1)*(1-v*.987)+.9*sin(v*PI)-1.4*v,
        lerp(isKing?16:15,nose-(upper?0:.75),v)],0x241919],!upper)
  }
  if(high&&isKing)for(const s of [-1,1]){
    egg(HEAD,3.54*s,-.69,25,.77,.53,1.78,0x0b1214,0,10,5)
  }

  // Open and closed wing surfaces share topology. Leading edge, coverts
  // and individual flight feathers extend from shoulder to carpus to tip.
  for(const side of [-1,1]){
    const bone=side>0?RIGHT:LEFT;
    const wing=(s,t,layer,c)=>{
      const outer=s*s*s,camber=4*t*(1-t);
      const root=1-smooth(0,.29,s),tip=smooth(.68,1,s);
      // The leading edge rolls into the mantle and the folded primaries
      // run almost parallel to the tail. Each feather has a convex vane.
      const fold=[
        side*(16.8+6.6*camber+1.7*sin(s*PI)-11.8*outer+layer
          -root*(5.6-2*camber)-1.7*(1-camber)),
        14.5+1.4*sin(s*PI)-5.9*outer-t*(26.4-21*outer)-4.5*root,
        12.5-s*65-t*(20-7*s)-2.5*root+2.9*camber*root
      ];
      const fly=[
        side*(15+(isKing?112:109)*s-6*t*s-3*tip*t*t),
        5+3.6*sin(PI*s)+3.6*camber-5.3*t*t+layer-3*tip,
        15-6*s+5*sin(PI*s)-11*outer-7*tip-t*(39+6*sin(PI*s)-14*outer-11*tip)
      ];
      return [fold,c,fly]
    };
    const flight=isKing?0x183e53:0x24374a;
    grid(bone,high?13:mid?8:3,high?5:mid?3:1,0,(s,t)=>
      wing(s*(high ? .898+.052*t:.98),.025+t*(high ? .756:.88),0,s>.65?flight:blue),side<0);
    if(close){
      const rows=high?[[16,.23,1,.47],[14,.13,.69,1.02],[13,.061,.46,1.63],[10,.015,.25,2.27]]:[[10,.19,.99,.65]];
      for(let r=0;r<rows.length;r++){
        const [n,a,b,layer]=rows[r];
        for(let j=0;j<n;j++){
          const base=(j+.53+.09*sin(j*6.79+r*.83))/n;
          const primary=r===0?smooth(.72,1,base):0;
          const root=base*(r===0 ? .84:.88),tip=base*(1-r*.076)+.053*primary;
          const shade=(j+Math.floor(j*1.632+r*.28))%3;
          const baseC=r===0?[0x143245,0x193c50,0x204256][shade]:
            isKing?[0x066786,0x0b5b77,0x086f89][shade]:
            [0x29669f,0x2a5592,0x255386][shade];
          const rim=r===0?(isKing?0x197798:0x709bc2):
            (isKing?0x209ba4:r===1?0xf9eee2:0x679ed1);
          grid(bone,high?4:2,high?6:2,r===0?6:7,(u,v)=>{
            const x=u*2-1,w=(.7+.28*sin(v*PI)-.45*v*v*v)/n;
            const ss=clamp(lerp(root,tip,v)+w*x,0,1.016);
            const end=b+.028*sin(j*2.7+r)+.018*cos(4.2*j+r)-.038*x*x*v-.285*primary;
            const vv=lerp(a,end,v);
            let tint=baseC;
            if(v>.941&&abs(x)<.75||u>.99&&r===0)tint=rim;
            else if(r===0&&v<.4)tint=blue;
            return wing(ss,vv,layer+.29*(1-x*x)+.022*j,tint)
          },side<0)
        }
      }
    }
  }

  // Tail is a fan of overlapping rectrices. The primary has a short tail.
  const n=high?10:mid?5:1;
  for(let j=0;j<n;j++){
    const s=(j+.5)/n*2-1;
    grid(TAIL,high?4:2,high?5:1,6,(u,v)=>{
      const f=2*u-1,w=19/n*(1-.36*v*v*v);
      const x=s*(7+5*v)+f*w,y=2.2+.65*v-3.8*s*s+1.8*(1-f*f);
      const z=lerp(-35,(isKing?-79:-101)+abs(s)*5+2.2*f*f+1.23*sin(5.78*j),v);
      const c=u===1?0x48839b:(j%2?blue:isKing?0x155876:0x233d61);
      return [[x,y,z],c,[x+14.3*s*v+f*16*v/n,y+9*v,z+7*s*s*v]]
    })
  }

  // Short tarsi and three forward toes curl around the perch. A rear toe
  // opposes them. The foot rests at y=0 after the body transform.
  if(close){
    const leg=isKing?0xcb5429:0x5b5550;
    const tube=(path,r,c)=>{
      const points=path.map(q=>new Vector3(...q)),dir=new Vector3(),right=new Vector3(),up=new Vector3();
      grid(FEET,high?6:4,points.length-1,0,(u,v)=>{
        const i=Math.round(v*(points.length-1)),p=points[i];
        dir.subVectors(points[min(points.length-1,i+1)],points[max(i-1,0)]).normalize();
        right.set(1,0,0).addScaledVector(dir,-dir.x).normalize();up.crossVectors(dir,right);
        const t=r*(1-.50*v),a=u*TAU;
        return [p.clone().addScaledVector(right,cos(a)*t).addScaledVector(up,sin(a)*t).toArray(),c]
      })
    };
    for(const s of [-1,1]){
      const x=6.8*s;
      tube([[x,-12,-2],[x,-27,-4],[x,-35.8,1]],2.36,leg);
      for(const f of high?[-1,0,1]:[0]){
        const end=12-abs(f)*2;
        tube([[x,-35.8,1],[x+f*2,-36.6,5],[x+f*3.5,-38,end-1],[x+f*3.5,-39,end]],1.33,leg);
        if(high)tube([[x+f*3.5,-39,end],[x+f*3.5,-40.5,end-.5],[x+f*3.5,-41,end-2]],.67,0x472920)
      }
      tube([[x,-35.8,1],[x+s,-36.5,-4],[x+s,-38,-9],[x,-39,-9]],1.38,leg)
    }
  }
  // Compute smooth normals once per pose. Three's geometry is never
  // uploaded here. The renderer receives only the compact dynamic batches.
  const g=new BufferGeometry();g.setIndex(indices);
  const surface=points=>{
    g.deleteAttribute('normal');
    g.setAttribute('position',new BufferAttribute(new Float32Array(points),3));
    g.computeVertexNormals();
    const N=g.attributes.normal.array;
    // UVs wrap around the nape, back and legs. Match the duplicated
    // boundary normals, otherwise the light draws a line down the spine.
    for(let i=0;i<seams.length;i+=2){
      const a=seams[i],b=seams[i+1];
      const x=N[a]+N[b],y=N[a+1]+N[b+1],z=N[a+2]+N[b+2];
      const inv=1/max(.000001,hypot(x,y,z));
      N[a]=N[b]=x*inv;N[a+1]=N[b+1]=y*inv;N[a+2]=N[b+2]=z*inv
    }
    for(let i=0;i<fuzz.length;i+=2){
      const a=3*fuzz[i],b=3*fuzz[i+1];
      N[a]=N[b];N[a+1]=N[b+1];N[a+2]=N[b+2]
    }
    return {p:g.attributes.position.array,n:g.attributes.normal.array}
  };
  const rest=surface(pos),fly=surface(spread);
  const runs=[];
  for(let i=0;i<bones.length;){
    const b=bones[i],start=i++;
    while(i<bones.length&&bones[i]===b)i++;
    runs.push({bone:b,start:3*start,end:3*i})
  }
  g.dispose();
  return {runs,rest,fly,colors:new Uint16Array(colors),uv:new Uint16Array(uv),
    count:bones.length,idx:g.index.array}
}


// Subpixel feather patterns fade to the local plumage colour. The same
// screen-space threshold is used by both sides of each LOD transition.
const coverage=`
  if(abs(vBirdFade)<.9999){
    float cell=fract(52.982*.999*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    if(vBirdFade>0.?cell>=vBirdFade:cell<1.+vBirdFade)discard;
  }
`;
// Coherent procedural down, fixed to the UVs so it follows the pose.
const down=`
  float plumeHash(vec2 xy){
    vec3 p=fract(xy.xyx*vec3(.1031,.103,.0973));
    p+=dot(p,p.yzx+31.71);
    return fract((p.x+p.y)*p.z);
  }
  float plumeNoise(vec2 st){
    vec2 i=floor(st),f=fract(st);
    f=f*f*(3.-2.*f);
    return mix(mix(plumeHash(i),plumeHash(i+vec2(1.,0.)),f.x),
      mix(plumeHash(i+vec2(0.,1.)),plumeHash(i+vec2(1.)),f.x),f.y);
  }
  float plumeBar(vec2 uv){
    uv.x+=.415*floor(uv.y);
    float h=plumeHash(floor(uv));
    vec2 d=fract(uv)-.5;
    d.y+=.21*(h-.5)+.22*d.x*d.x;
    return (1.-smoothstep(.17,.43,length(d*vec2(1.1-.49*h,2.1-.56*h))))*(.37+.6*h);
  }
`;
const pigment=`
  float part=floor(8.*vUV.x+.001);
  float u=clamp((8.*vUV.x-part)/.98,0.,1.), v=vUV.y;
  float az=6.2831853*u;
  vec2 feather=vec2(0.);
  if(part==1.||part==2.){
    float latitude=(v-.5)*3.14159265;
    vec3 sphere=vec3(sin(az)*cos(latitude),sin(latitude),cos(az)*cos(latitude));
    vec2 coords=part==1.?vec2(.183*sin(az),v+.041*cos(az)):
      vec2(sphere.x+.41*sphere.z,sphere.z-.44*sphere.x+1.15*sphere.y)*.18;
    float shake=plumeNoise(coords*vec2(62.,42.))-.5;
    float grain=plumeNoise(coords*vec2(186.,96.))-.5;
    if(part==1.) {
      float back=cos(az)+.055*shake+.044*grain;
      #ifdef KINGFISHER
        vec3 belly=mix(vec3(.77,.15,.014),vec3(.96,.382,.046),smoothstep(.15,.83,-back));
        vec3 mantle=mix(vec3(.003,.149,.206),vec3(.015,.66,.72),smoothstep(.71,.97,back));
        base=mix(belly,mantle,smoothstep(.03,.13,back));
        float bib=smoothstep(.733,.82,v+.04*shake+.032*grain);
        base=mix(base,vec3(.97,.84,.68),bib*(1.-smoothstep(-.64,.08,back)));
      #else
        vec3 belly=mix(vec3(.96,.726,.046),vec3(.12,.122,.089),.78*(1.-smoothstep(-.998,-.979,cos(az)+.01*shake))*(1.-smoothstep(.65,.9,v)));
        base=mix(belly,vec3(.217,.274,.041),smoothstep(.04,.36,back));
      #endif
      feather=vec2(7.13*sin(az)+.82*cos(az)*v+sin(2.*az)*v*1.6,v*9.+cos(az)*2.);
      ao*=.71+.29*smoothstep(-.35,.67,back);
      rough=.83;
    }else{
      float y=sphere.y+.057*shake+.036*grain;
      float z=sphere.z+.072*shake+.039*grain;
      vec3 ivory=vec3(.993,.916,.779);
      vec3 dark=vec3(.004,.012,.021);
      #ifdef KINGFISHER
        float cheek=1.-smoothstep(.83,1.04,length(vec2((z-.059)*1.62,(y+.111-.11*z)*3.69)));
        float band=1.-smoothstep(.054,.164,abs(y-.026-.137*z));
        float rake=mix(21.*y+4.*z,27.*z-4.4*sphere.x,smoothstep(.54,.86,y));
        vec3 cap=mix(vec3(.003,.038,.079),vec3(.011,.184,.198),.55+.24*cos(rake));
        // Interrupted turquoise bars sweeping back from the lores.
        float x=sphere.x;
        vec2 sideBars=vec2(4.84*z+.31*x,8.17*y-1.42*z+.19*shake);
        vec2 topBars=vec2(5.1*x+.35*z,8.96*z-.91*x*x+.23*grain);
        float speck=mix(plumeBar(sideBars),plumeBar(topBars),smoothstep(.62,.85,y));
        cap=mix(cap,vec3(.047,.55,.63),speck*smoothstep(.19,.32,y+.21*max(0.,-z)));
        base=mix(cap,ivory,smoothstep(.72,.83,z-y*.62)*(1.-smoothstep(-.48,-.27,y)));
        base=mix(base,ivory,(1.-smoothstep(.095,.297,abs(z+.64-.245*y)))*(1.-smoothstep(-.12,.05,y)));
        base=mix(base,vec3(.773,.181,.018),cheek);
        base=mix(base,dark,band*smoothstep(-.07,.42,z));
        float lore=(1.-smoothstep(.02,.104,abs(y-.181-.125*z)))*smoothstep(.52,.75,z);
        base=mix(base,vec3(.85,.587,.324),lore*(1.-smoothstep(.81,.939,z)));
      #else
        base=mix(ivory,vec3(.027,.154,.372),smoothstep(.44,.51,y+.12*z));
        base=mix(base,dark,(1.-smoothstep(.076,.18,abs(y-.087*z)))*smoothstep(-.93,-.62,z));
        base=mix(base,vec3(.006,.021,.061),1.-smoothstep(-.62,-.51,y+.14*z));
      #endif
      feather=vec2(6.7*(sphere.x+.35*sphere.z),4.47*(sphere.z-.85*sphere.y));
      rough=.75;
    }
    // Broad down underneath fine directional barbs. Suppress subpixel
    // strands so they don't flash when the bird turns away.
    float broad=plumeNoise(feather+vec2(.34*grain,.32*shake))-.5;
    vec2 flow=vec2(feather.x*7.+1.75*broad+shake,feather.y*1.6);
    float weight=1.-smoothstep(.35,1.37,length(fwidth(flow)));
    float fiber=plumeNoise(flow)-.5;
    base*=1.+.24*broad+.104*shake+.11*grain+weight*(.52*fiber-.05);
    vec3 dp1=dFdx(P),dp2=dFdy(P);
    vec3 s1=cross(dp2,N),s2=cross(N,dp1);
    float area=dot(dp1,s1);
    float fluff=.000108*(broad+.25*shake+weight*.69*fiber);
    vec3 ruffle=dFdx(fluff)*s1+dFdy(fluff)*s2;
    N=normalize(N-sign(area)*ruffle/max(1e-10,abs(area)));
  }
  if(part==0.&&base.r>base.b*1.3){
    float scale=1.-smoothstep(.06,.16,abs(fract(v*7.)-.5));
    base*=1.-.13*scale-.28*pow(1.-v,3.);
  }
  if(part==3.){rough=.39;base*=1.-.49*smoothstep(.37,.95,v);}
  if(part==4.){
    rough=.14;
    base=mix(vec3(.0019,.0016,.0019),vec3(.041,.019,.008),smoothstep(.53,.86,v));
    base*=1.-.92*smoothstep(.86,.99,v);
  }
  if(part==5.){rough=.11;emit+=base*.41;}
  if(part>=6.){
    float d=abs(2.*u-1.);
    float weight=1.-smoothstep(.05,.46,fwidth(u));
    float barb=sin(v*136.+d*23.+2.*sin(4.6*v));
    float shaft=1.-smoothstep(.01,.062,d+.018*v);
    base*=1.+weight*(.096*barb+.44*shaft-.19*d*d);
    #ifdef KINGFISHER
      if(part==7.){
        float tip=smoothstep(.094,.166,base.g);
        float fleck=1.-smoothstep(.078,.313,length(vec2(d*.94,(v-.786-.058*tip)*3.16)));
        base=mix(base,vec3(.034,.49,.537),fleck*(.31+.25*tip));
      }
    #endif
    rough=.61;
  }
`;
const sheen=`
  float cool=smoothstep(.026,.29,base.b-base.r);
  color+=base*(.035+.24*cool)*pow(1.-nv,2.)*(.22+.78*saltDay);
  if(part==1.)color+=base*vec3(.126,.071,.016)*smoothstep(.13,.5,base.r-base.b)*saltDay;
  if(part==2.||part>=6.)color+=base*(.037+.151*cool)*saltDay;
  if(part==4.)color*=.46;
`;

// The distant mesh keeps the same pivots as wingFK below, including
// the smooth skin across joints. Its instance supplies only the angles.
const distantVertex=`
  attribute vec4 birdOpen;
  attribute vec3 birdNormal;
  attribute vec4 birdFlow,birdBend,birdHead;
  attribute vec2 birdTail;
  mat3 avX(float a){
    float c=cos(a),s=sin(a);
    return mat3(1.,0.,0.,0.,c,s,0.,-s,c);
  }
  mat3 avY(float a){
    float c=cos(a),s=sin(a);
    return mat3(c,0.,-s,0.,1.,0.,s,0.,c);
  }
  mat3 avZ(float a){
    float c=cos(a),s=sin(a);
    return mat3(c,s,0.,-s,c,0.,0.,0.,1.);
  }
  void birdPose(inout vec3 p,inout vec3 n){
    float bank=2.*birdBend.z,fan=birdBend.w,breath=birdHead.z;
    float part=birdOpen.w;
    if(part==0.){
      p*=1.+breath*vec3(.012,.019,.006);
    }else if(part==1.||part==3.){
      if(part==3.){
        mat3 gape=avX(.125*birdHead.w);
        vec3 base=vec3(0.,-2.8,16.);
        p=base+gape*(p-base);n=gape*n;
      }
      mat3 head=avZ(-.8*bank)*avX(2.*birdHead.x)*avY(birdHead.y);
      p=head*p+vec3(0.,14.+.73*breath,20.+.16*breath);
      n=head*n;
    }else if(part==5.){
      mat3 tail=avX(.29*fan+.052*birdTail.x);
      p=tail*mix(p,birdOpen.xyz,fan);n=tail*mix(n,birdNormal,fan);
    }else if(part>=6.&&birdFlow.x>0.){
      float side=part==6.?-1.:1.,recovery=birdBend.x;
      vec3 q=birdOpen.xyz,k=birdNormal;
      float span=abs(q.x);
      vec3 elbow=vec3(43.*side,7.,0.);
      mat3 lower=avY(-side*(.19+.72*recovery));
      if(span>55.){
        vec3 hand=vec3(68.*side,7.,3.);
        mat3 wrist=avY(side*(.21+.59*recovery))*avZ(side*birdFlow.z)*avX(birdBend.y);
        float w=smoothstep(55.,81.,span);
        q=mix(q,hand+wrist*(q-hand),w);k=mix(k,wrist*k,w);
      }
      float w=smoothstep(31.,55.,span);
      q=mix(q,elbow+lower*(q-elbow),w);k=mix(k,lower*k,w);
      vec3 shoulder=vec3(15.*side,5.,3.);
      mat3 arm=avZ(side*2.*birdFlow.y+.16*bank)*avX(-birdFlow.w)*avY(side*(.095+.36*recovery));
      p=mix(p,shoulder+arm*(q-shoulder),birdFlow.x);
      n=mix(n,arm*k,birdFlow.x);
    }
  }
`;
function plumage(lighting,isKing,fine,distant=false){
  const attributes=(distant?distantVertex:'attribute float birdFade;')+'varying float vBirdFade;';
  const deform=distant?'birdPose(pos,nor);vBirdFade=birdTail.y;':'vBirdFade=birdFade;';
  const varying='varying float vBirdFade;'+(fine?down:'');
  const detail=fine?pigment:'';
  const finish=fine?sheen:'';
  const define=fine&&isKing?'\n#define KINGFISHER\n':'\n';
  if(lighting)return lighting.surface({
    name:'Avian plumage',side:DoubleSide,vertexColors:true,roughness:.72,
    reflection:.42,soft:'pcf',wet:false,probes:false,environment:false,
    vertexHeader:attributes,deform,
    fragmentHeader:varying+define,paint:coverage+detail,shade:finish
  });
  // Standalone fallback uses one neutral sky and a warm key. The regular
  // engine path above supplies the caller's daylight, sun cache and haze.
  return new ShaderMaterial({
    name:'Avian plumage',side:DoubleSide,vertexColors:true,
    vertexShader:attributes+`
      varying vec3 vNorm,vColorBird,vPoint;
      varying vec2 vUV;
      void main(){
        vec3 pos=position,nor=normal;
        `+deform+`
        #ifdef USE_INSTANCING
          nor=mat3(instanceMatrix)*nor;
          pos=(instanceMatrix*vec4(pos,1.)).xyz;
        #endif
        vNorm=normalMatrix*nor;vColorBird=color;vUV=uv;
        vPoint=(modelViewMatrix*vec4(pos,1.)).xyz;
        gl_Position=projectionMatrix*vec4(vPoint,1.);
      }`,
    fragmentShader:varying+define+`
      varying vec3 vNorm,vColorBird,vPoint;
      varying vec2 vUV;
      void main(){
        vec3 base=vColorBird,emit=vec3(0.);
        float rough=.7,ao=1.,saltDay=1.;
        vec3 P=vPoint,N=normalize(vNorm)*(gl_FrontFacing?1.:-1.);
        `+coverage+detail+`
        vec3 V=normalize(-vPoint),L=normalize(vec3(-.6,.8,.42));
        float nv=clamp(dot(N,V),0.,1.);
        vec3 color=base*(vec3(.42,.46,.54)*ao+vec3(.94,.89,.76)*max(dot(N,L),0.))+emit;
        color+=.26*(1.-rough)*pow(max(0.,dot(N,normalize(L+V))),32.);
        `+finish+`
        gl_FragColor=vec4(color,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}


// Salt adaptation of wingFK from threejs-procedural-animals.
// Bone frames are accumulated as rotations around fixed pivots in the
// extended mesh. The upper arm sweeps aft, the forearm folds forward,
// and the hand bends and twists. Both sides use one mirrored rig.
function wingFK(b,side,parent,segments,angles){
  const recovery=b.recovery;
  function hinge(i,x,y,z,rx,ry,rz,order){
    const m=segments[i].makeRotationFromEuler(angles.set(rx,ry,rz,order));
    const a=m.elements;
    m.setPosition(x-a[0]*x-a[4]*y-a[8]*z,
      y-a[1]*x-a[5]*y-a[9]*z,z-a[2]*x-a[6]*y-a[10]*z);
    m.premultiply(i?segments[i-1]:parent)
  }
  hinge(0,15*side,5,3,-b.incidence,side*(.095+recovery*.36),side*b.stroke+.16*b.bank,'ZXY');
  hinge(1,43*side,7,0,0,-side*(.19+recovery*.72),0,'YZX');
  hinge(2,68*side,7,3,b.twist,side*(.21+recovery*.59),side*b.wrist,'YZX')
}

// Reuse one set of rigid transforms while writing each visible bird.
// The distal wing rotates about the wrist after the humerus has moved.
class Rig{
  root=new Matrix4();torso=new Matrix4();head=new Matrix4();eye=new Matrix4();bill=new Matrix4();
  foot=new Matrix4();tail=new Matrix4();rot=new Euler();
  wing=Array.from({length:2},()=>Array.from({length:3},()=>new Matrix4()));
  base=[this.torso,this.head,this.eye,this.bill,this.foot,this.tail,this.root,this.root];
  set(b){
    const r=this.rot,s=b.scale*.001,root=this.root;
    this.position=b.position;
    root.makeRotationFromEuler(r.set(-b.pitch,b.yaw,b.bank,'YXZ'));
    this.torso.makeScale(1+.012*b.breath,1+.019*b.breath,1+.006*b.breath).premultiply(root);
    this.head.makeRotationFromEuler(r.set(b.pitch-b.nod,b.look,-.8*b.bank,'ZXY'))
      .setPosition(0,14+.73*b.breath,20+.16*b.breath).premultiply(root);
    this.eye.makeScale(1,1-b.blink*.969,1).setPosition(0,b.blink*1.26,0).premultiply(this.head);
    const a=b.gape*.125;
    this.bill.makeRotationX(a).setPosition(0,-2.8+2.8*cos(a)+16*sin(a),16+2.8*sin(a)-16*cos(a)).premultiply(this.head);
    this.foot.makeRotationFromEuler(r.set((1.41-b.pitch)*b.tuck,b.yaw,b.bank,'YXZ'));
    const f=this.foot.elements;
    for(let i=0;i<3;i++){f[i+4]*=1-.23*b.tuck;f[i+8]*=1-.75*b.tuck}
    this.tail.makeRotationX(b.fan*.29+.026*b.twitch).premultiply(root);
    this.size=s;this.open=b.open;this.fan=b.fan;
    if(b.open>0){
      wingFK(b,-1,root,this.wing[0],r);
      wingFK(b,1,root,this.wing[1],r)
    }
  }
}

function dynamicArray(count,size,Type=Float32Array){
  const a=new BufferAttribute(new Type(count*size),size,Type!==Float32Array).setUsage(DynamicDrawUsage);
  a.onUpload(()=>a.clearUpdateRanges());return a
}
// A simulation can advance repeatedly before the next render. Preserve
// pending subranges until Three has uploaded them, including culled draws.
function changed(a,start,end){
  const ranges=a.updateRanges;
  let i=ranges.length-1;
  while(i>=0&&ranges[i].start+ranges[i].count>=start){
    const r=ranges[i--];start=min(start,r.start);end=max(end,r.start+r.count)
  }
  if(i>=30){start=0;i=-1}
  ranges.length=i+1;a.addUpdateRange(start,end-start)
}
const span=[52,79,31,76,45,103,84,84];
// Each folded joint stays resident until its accumulated displacement
// could exceed 0.09 screen pixels. Check against the last *written* pose.
function newPose(pose,at,bone,m,pixels,force){
  let angle=0,shift=0;
  if(!force){
    for(let i=0;i<12;i++)angle+=abs(m[i]-pose[at+i]);
    for(let i=12;i<15;i++)shift+=abs(m[i]-pose[at+i]);
    if((span[bone]*angle+shift)*pixels<.09*130)return false
  }
  pose.set(m,at);return true
}
// 64 bytes of transform plus fourteen normalized 16-bit pose components.
// The mesh, normals and two wing surfaces stay resident throughout a pass.
class FarBatch{
  matrix=new Matrix4();angles=new Euler();scale=new Vector3();sphere=new Sphere();
  constructor(shape,capacity,material,group){
    const {colors,uv,count,idx,rest,fly,runs}=shape;
    const g=new BufferGeometry(),open=new Float32Array(count*4);
    for(const run of runs)for(let i=run.start;i<run.end;i+=3){
      const o=i/3*4;
      open[o]=fly.p[i];open[o+1]=fly.p[i+1];open[o+2]=fly.p[i+2];open[o+3]=run.bone
    }
    g.setIndex(new BufferAttribute(idx,1));
    g.setAttribute('position',new BufferAttribute(rest.p,3));
    g.setAttribute('normal',new BufferAttribute(rest.n,3));
    g.setAttribute('color',new BufferAttribute(colors,3,true));
    g.setAttribute('uv',new BufferAttribute(uv,2,true));
    g.setAttribute('birdOpen',new BufferAttribute(open,4));
    g.setAttribute('birdNormal',new BufferAttribute(fly.n,3));
    const instanced=(name,lanes)=>{
      const a=new InstancedBufferAttribute(new Int16Array(capacity*lanes),lanes,true);
      g.setAttribute(name,a.setUsage(DynamicDrawUsage));
      a.onUpload(()=>a.clearUpdateRanges());
      return a
    };
    this.flow=instanced('birdFlow',4);this.bend=instanced('birdBend',4);
    this.head=instanced('birdHead',4);this.tail=instanced('birdTail',2);
    const mesh=new InstancedMesh(g,material,capacity);
    mesh.name='Distant birds';mesh.userData.noBake=true;
    mesh.visible=false;mesh.frustumCulled=false;mesh.count=0;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage).onUpload(()=>mesh.instanceMatrix.clearUpdateRanges());
    g.boundingSphere=new Sphere(new Vector3(),174);
    mesh.boundingSphere=new Sphere();
    this.mesh=mesh;this.n=this.updated=0;this.shape={count,indexCount:idx.length};
    this.dynamic=[mesh.instanceMatrix,this.flow,this.bend,this.head,this.tail];
    this.slots=Array.from({length:capacity},()=>({id:-1,time:-1,mask:0}));
    this.bytes=idx.byteLength+mesh.instanceMatrix.array.byteLength;
    for(const a of Object.values(g.attributes))this.bytes+=a.array.byteLength;
    group.add(mesh)
  }
  write(_,mask,b,time){
    const i=this.n++,slot=this.slots[i],m=this.mesh;
    this.sphere.center.copy(b.position);this.sphere.radius=.174*b.scale;
    if(!i)m.boundingSphere.copy(this.sphere);
    else m.boundingSphere.union(this.sphere);
    if(slot.id===b.id&&slot.time===time&&slot.mask===mask)return;
    slot.id=b.id;slot.time=time;slot.mask=mask;
    this.matrix.makeRotationFromEuler(this.angles.set(-b.pitch,b.yaw,b.bank,'YXZ'))
      .scale(this.scale.setScalar(.001*b.scale)).setPosition(b.position);
    m.setMatrixAt(i,this.matrix);
    this.flow.setXYZW(i,b.open,.5*b.stroke,b.wrist,b.incidence);
    this.bend.setXYZW(i,b.recovery,b.twist,.5*b.bank,b.fan);
    this.head.setXYZW(i,.5*(b.pitch-b.nod),b.look,b.breath,b.gape);
    this.tail.setXY(i,.5*b.twitch,min(mask,-1/32767));
    for(const a of this.dynamic)changed(a,i*a.itemSize,(i+1)*a.itemSize);
    this.updated++
  }
  finish(){
    const m=this.mesh;
    m.count=this.n;m.visible=this.n>0;
    if(m.boundingBox)m.boundingSphere.getBoundingBox(m.boundingBox);
    const bytes=92*this.updated;
    if(this.updated)for(const a of this.dynamic)a.needsUpdate=true;
    this.updated=0;return bytes
  }
  dispose(){
    this.mesh.removeFromParent();this.mesh.dispose();this.mesh.geometry.dispose()
  }
}

class Batch{
  constructor(shape,capacity,material,group,layer){
    const {colors,uv,count,idx}=shape,n=count*capacity;
    const g=new BufferGeometry(),t=new Uint16Array(uv.length*capacity);
    const c=new Uint16Array(colors.length*capacity);
    const index=n>65535?new Uint32Array(idx.length*capacity):new Uint16Array(idx.length*capacity);
    for(let i=0;i<capacity;i++){
      t.set(uv,i*uv.length);c.set(colors,i*colors.length);
      for(let j=0;j<idx.length;j++)index[i*idx.length+j]=idx[j]+i*count
    }
    const p=dynamicArray(n,3),norm=dynamicArray(n,3,Int16Array),fade=dynamicArray(n,1,Int16Array);
    g.setIndex(new BufferAttribute(index,1));g.setAttribute('position',p);g.setAttribute('normal',norm);
    g.setAttribute('color',new BufferAttribute(c,3,true));g.setAttribute('uv',new BufferAttribute(t,2,true));
    g.setAttribute('birdFade',fade);
    g.boundingSphere=new Sphere();this.sphere=new Sphere();
    const mesh=new Mesh(g,material);mesh.visible=false;mesh.frustumCulled=false;
    mesh.name='Birds';mesh.userData.noBake=true;
    if(layer!==undefined)mesh.layers.enable(layer);
    this.shape={count,runs:shape.runs,rest:shape.rest,fly:shape.fly,indexCount:idx.length};
    this.mesh=mesh;this.capacity=capacity;
    this.slots=Array.from({length:capacity},()=>({id:-1,time:-1,rest:false,pixels:0}));
    this.poses=new Float32Array(128*capacity);
    this.n=this.motion=this.fade=0;
    this.bytes=index.byteLength+c.byteLength+t.byteLength+n*20+
      shape.rest.p.byteLength*4+this.poses.byteLength;
    group.add(mesh)
  }
  write(r,mask,bird,time){
    const {runs,count,rest,fly}=this.shape;
    const id=this.n++,slot=this.slots[id],at=id*count,a=this.mesh.geometry.attributes;
    const out=a.position.array,normal=a.normal.array,s=r.size;
    this.sphere.center.copy(bird.position);this.sphere.radius=.174*bird.scale;
    const g=this.mesh.geometry;
    if(!id)g.boundingSphere.copy(this.sphere);
    else g.boundingSphere.union(this.sphere);
    if(g.boundingBox)g.boundingSphere.getBoundingBox(g.boundingBox);
    const weight=Math.round(mask*32767)||(mask>0?1:-1);
    if(a.birdFade.array[at]!==weight){
      a.birdFade.array.fill(weight,at,at+count);
      changed(a.birdFade,at,at+count);
      this.fade+=count
    }
    const same=slot.id===bird.id;
    if(same&&slot.time===time&&bird.pixels<=slot.pixels)return;
    const folded=bird.state==='perched'&&r.open===0&&r.fan===0;
    const force=!same||!slot.rest;
    slot.rest=folded;slot.time=time;slot.id=bird.id;slot.pixels=bird.pixels;
    const p=rest.p,n=rest.n,q=fly.p,k=fly.n;
    let dirty=0,checked=0;
    for(const run of runs){
      const bone=run.bone,m=r.base[bone].elements;
      if(folded){
        const bit=1<<bone;
        if(!(checked&bit)){
          checked|=bit;
          if(newPose(this.poses,id*128+bone*16,bone,m,bird.pixels,force))dirty|=bit
        }
        if(!(dirty&bit))continue
      }
      const start=at*3+run.start,end=at*3+run.end;
      changed(a.position,start,end);changed(a.normal,start,end);
      this.motion+=end-start;
      const wing=bone>=LEFT,t=wing?r.open:bone===TAIL?r.fan:0;
      const rot=bone===BODY?r.root.elements:m;
      const u=1-t,w=bone-LEFT;
      for(let i=run.start,j=start;i<run.end;i+=3,j+=3){
        const x=p[i],y=p[i+1],z=p[i+2],a=n[i],b=n[i+1],c=n[i+2];
        let X=m[0]*x+m[4]*y+m[8]*z,Y=m[1]*x+m[5]*y+m[9]*z,Z=m[2]*x+m[6]*y+m[10]*z;
        let A=rot[0]*a+rot[4]*b+rot[8]*c,B=rot[1]*a+rot[5]*b+rot[9]*c,C=rot[2]*a+rot[6]*b+rot[10]*c;
        if(t>0){
          // Smooth the skin across each hinge. All layers share weights
          // from the extended span, including the underlying wing surface.
          const span=abs(q[i]),elbow=span<55;
          const weight=wing?(elbow?smooth(31,55,span):smooth(55,81,span)):0;
          const first=elbow?0:1,second=elbow?1:2;
          const h=wing?r.wing[w][weight===1?second:first].elements:m;
          const x=q[i],y=q[i+1],z=q[i+2],a=k[i],b=k[i+1],c=k[i+2];
          let xs=h[0]*x+h[4]*y+h[8]*z+h[12],ys=h[1]*x+h[5]*y+h[9]*z+h[13];
          let zs=h[2]*x+h[6]*y+h[10]*z+h[14];
          let nx=h[0]*a+h[4]*b+h[8]*c,ny=h[1]*a+h[5]*b+h[9]*c,nz=h[2]*a+h[6]*b+h[10]*c;
          if(weight>0&&weight<1){
            const l=r.wing[w][second].elements;
            xs=lerp(xs,l[0]*x+l[4]*y+l[8]*z+l[12],weight);
            ys=lerp(ys,l[1]*x+l[5]*y+l[9]*z+l[13],weight);
            zs=lerp(zs,l[2]*x+l[6]*y+l[10]*z+l[14],weight);
            nx=lerp(nx,l[0]*a+l[4]*b+l[8]*c,weight);
            ny=lerp(ny,l[1]*a+l[5]*b+l[9]*c,weight);
            nz=lerp(nz,l[2]*a+l[6]*b+l[10]*c,weight)
          }
          X=X*u+(xs-m[12])*t;Y=Y*u+(ys-m[13])*t;Z=Z*u+(zs-m[14])*t;
          A=A*u+nx*t;B=B*u+ny*t;C=C*u+nz*t
        }
        out[j]=r.position.x+s*(X+m[12]);
        out[j+1]=r.position.y+s*(Y+m[13]);
        out[j+2]=r.position.z+s*(Z+m[14]);
        normal[j]=A*32767;normal[j+1]=B*32767;normal[j+2]=C*32767
      }
    }
  }
  finish(){
    const n=this.n*this.shape.count,g=this.mesh.geometry;
    this.mesh.visible=n>0;g.setDrawRange(0,this.n*this.shape.indexCount);
    if(this.motion){g.attributes.position.needsUpdate=true;g.attributes.normal.needsUpdate=true}
    if(this.fade)g.attributes.birdFade.needsUpdate=true;
    const bytes=this.motion*6+this.fade*2;
    this.motion=this.fade=0;return bytes
  }
  dispose(){
    this.mesh.removeFromParent();this.mesh.geometry.dispose()
  }
}

function unpack(v,out=vector()){
  const a=Array.isArray(v),x=a?v[0]:v?.x,y=a?v[1]:v?.y,z=a?v[2]:v?.z;
  if((a&&v.length!==3)||!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z))
    throw TypeError('Expected a finite XYZ point');
  return out.set(x,y,z)
}
function weatherValue(n,fallback){
  if(n==null)return fallback;
  if(!Number.isFinite(n))throw TypeError('Expected a finite weather value');
  return clamp(n)
}
const turn=(a,b)=>Math.atan2(sin(b-a),cos(b-a));
const integer=(n,a,b)=>{if(!Number.isInteger(n)||n<a||n>b)throw RangeError('Bird budget out of range');return n};
function positive(n){
  if(!(n>0&&Number.isFinite(n)))throw RangeError('Positive finite bird parameter expected');
  return n
}
const vector=()=>new Vector3();
const levels=['far','mid','near'];
function createBird(i,home,rand,size){
  const first=i===0,k=first?king:tit,scale=(first?1:.78+.055*rand())*size;
  const phase=rand()*TAU;
  const h=home?.clone()||null;
  if(h)h.y+=.037*scale;
  return {
    id:i,species:k,home:h,position:h?.clone()||vector(),scale,
    state:h?'perched':'flight',age:0,stay:first?15:3+rand()*12,
    velocity:vector(),offset:vector(),force:vector(),prev:vector(),from:vector(),to:vector(),out:vector(),into:vector(),
    yaw:first?-1.42:rand()*TAU,pitch:h?(first ? .53:.36):0,bank:0,look:0,nod:0,twitch:0,blink:0,gape:0,
    open:h?0:1,stroke:0,wrist:0,twist:0,incidence:0,recovery:0,fan:0,tuck:h?0:1,phase,
    // Small groups move together but retain individual lanes and timing.
    orbit:first?2.45:.66*Math.floor((i-1)/5)+.095*(i%5),lane:(i%5-2)*.36,band:first?0:Math.floor((i-1)/45),
    sway:rand(),speed:first?1.22:1,flapRate:(first?9.8:8.6)+rand()*1.7,
    glanceAt:rand()*1.2,blinkAt:.4+rand()*3.2,glance:0,tilt:-.13,breath:0,
    nextCall:first?1.85:2.1+rand()*13,callAt:-1,near:0,
    pixels:0,visible:false,gliding:false,lift:0,alarm:0
  }
}

// A flock follows the shoreline in small loose groups. Position is a
// function of time, so entering the frustum does not restart a wingbeat.
function cruise(b,t,world,p){
  const a=world.rate*t*b.speed+b.orbit;
  const rear=sin(a),side=cos(a),j=b.phase,center=world.center;
  const lane=b.lane+b.band*1.7;
  const rx=b.id?world.radius+lane:world.radius*.894;
  const rz=b.id?world.radius*.57+lane:world.radius*.452;
  const x=center.x+rx*rear+.31*sin(j+2.25*t);
  const z=center.z+rz*side+.26*cos(j+1.79*t);
  const over=max(0,center.y-world.water);
  const low=b.id ? .33:.17;
  const height=low+(.51-.42*cos(2*a+.44))*over*(b.id?1:.53)+b.band*.61;
  const y=world.water+height+.32*b.sway+.22*sin(t*2.7+j)+b.lift;
  p.set(x,y,z);
  if(b.state==='flight')p.add(b.offset);
  world.clear(p,b.id ? .38:.29);
  return p
}
// Birds keep their own place in a cohort. Predict closest approach over
// the next fraction of a second and push the two flight paths apart.
// At most 128 birds. The broad phase rejects distant pairs componentwise.
function steer(flock,dt,size){
  const reach=.51*size,cutoff=reach+1.7;
  for(const bird of flock)bird.force.set(0,0,0);
  for(let i=0;i<flock.length;i++){
    const a=flock[i],ap=a.position,av=a.velocity,freeA=a.state==='flight';
    for(let j=i+1;j<flock.length;j++){
      const b=flock[j],freeB=b.state==='flight';
      if(!(freeA||freeB))continue;
      let x=ap.x-b.position.x,y=ap.y-b.position.y,z=ap.z-b.position.z;
      if(abs(x)>cutoff||abs(y)>cutoff||abs(z)>cutoff)continue;
      const vx=av.x-b.velocity.x,vy=av.y-b.velocity.y,vz=av.z-b.velocity.z;
      const ahead=clamp(-(x*vx+y*vy+z*vz)/(.15+vx*vx+vy*vy+vz*vz),0,.19);
      x+=vx*ahead;y+=vy*ahead;z+=vz*ahead;
      const d2=x*x+y*y+z*z;
      if(d2>=reach*reach)continue;
      const d=sqrt(max(d2,1e-8)),amount=1.19*(reach-d)/d;
      if(d2<1e-8)y=.0001;
      if(freeA){a.force.x+=x*amount;a.force.y+=y*amount;a.force.z+=z*amount}
      if(freeB){b.force.x-=x*amount;b.force.y-=y*amount;b.force.z-=z*amount}
    }
  }
  const response=-Math.expm1(-10*dt),maxStep=dt*2.35*size;
  for(const b of flock){
    if(b.state!=='flight'){b.offset.set(0,0,0);continue}
    const step=b.force.sub(b.offset).multiplyScalar(response);
    if(step.lengthSq()>maxStep*maxStep)step.setLength(maxStep);
    b.offset.add(step)
  }
}

function join(b,world,back,threat,elapsed=0){
  const start=world.time-elapsed;
  b.state=back?'landing':'takeoff';b.age=elapsed;
  b.from.copy(b.position);b.out.copy(b.velocity);
  if(back){
    b.to.copy(b.home);b.into.set(0,0,0);
    b.duration=clamp(b.from.distanceTo(b.to)/5+.52,.79,4.6)
  }else{
    // Match position and tangent where the bird rejoins its moving group.
    let dt=1.44;
    for(let i=0;i<3;i++){
      cruise(b,start+dt,world,b.to);
      dt=clamp(b.from.distanceTo(b.to)/6+.41,.94,4.5)
    }
    b.duration=dt;
    cruise(b,start+dt,world,b.to);
    cruise(b,start+dt+.01,world,b.into).sub(b.to).multiplyScalar(100);
    b.out.set(sin(b.yaw)*.52,1.08,cos(b.yaw)*.52);
    if(threat){
      const x=b.from.x-threat.x,z=b.from.z-threat.z,inv=1/max(.01,hypot(x,z));
      b.out.x=x*inv*2;b.out.z=z*inv*2;b.out.y=2.1
    }
  }
  world.stats[back?'approaches':'departures']++
}
function leg(b,p){
  const t=clamp(b.age/b.duration),s=1-t,w=t*t*(3-2*t);
  p.copy(b.from).lerp(b.to,w)
    .addScaledVector(b.out,s*s*t*b.duration)
    .addScaledVector(b.into,-s*t*t*b.duration);
  p.y+=16*s*s*t*t*min(.7,.23*b.duration);
  return t
}

function wingPose(b,w,brake){
  if(!b.open){
    b.stroke=b.recovery=b.incidence=b.twist=b.wrist=0;
    b.gliding=false;return
  }
  const t=w.time;
  // A short recovery stroke folds the outer primaries. Glide retains
  // a shallow dihedral and the bird banks around its velocity vector.
  const glide=b.state==='flight'?smooth(.42-.15*w.wind,.91,sin(t*3.4+b.phase))*(b.id?1:.86):0;
  const flap=b.phase+TAU*b.flapRate*t;
  b.stroke=lerp(.013+sin(flap)*.96,.14,glide)+.23*brake;
  b.recovery=max(0,cos(flap))*(1-glide);
  b.incidence=.065+.21*brake-.17*cos(flap)*(1-glide);
  b.twist=.09-.37*sin(flap-.68)*(1-glide);
  b.wrist=lerp(-.52*cos(flap)-.24*b.recovery,-.08+.08*w.wind*sin(9*t+b.phase),glide);
  b.gliding=glide>.77;
}

function step(b,w,dt){
  const t=w.time,rand=w.rand,rest=b.state==='perched',home=b.home;
  const player=w.player,limit=w.alarm;
  const near=home&&player&&home.distanceToSquared(player)<limit*limit;
  b.age+=dt;
  b.alarm=max(0,b.alarm-dt);
  b.lift=damp(b.lift,b.alarm>0 ? .76:0,5,dt);
  if(rest){
    if(near||b.age>b.stay)join(b,w,false,near?player:null,dt)
  }else if(b.state==='flight'){
    if(home&&b.age>b.stay&&!near)join(b,w,true,null,dt)
  }else if(b.state==='landing'&&near)join(b,w,false,player,dt);
  const p=b.position,v=b.velocity;
  b.prev.copy(p);
  let onFoot=0,brake=0;
  if(b.state==='perched'){
    p.copy(home);onFoot=1;
    b.breath=.69*sin(4.2*t+b.phase);
    v.set(0,0,0);
    b.bank=damp(b.bank,0,12,dt)
  }else{
    b.breath=damp(b.breath,0,14,dt);
    if(b.state==='flight')cruise(b,t,w,p);
    else{
      const k=leg(b,p),landing=b.state==='landing';
      const left=b.duration-b.age;
      if(landing){
        onFoot=1-smooth(.012,.19,left);
        brake=smooth(.98,.18,left);
      }else onFoot=1-smooth(0,.14,b.age);
      w.clear(p,.32*(1-onFoot),onFoot>.001);
      if(k>=1){
        b.age=0;
        if(landing){
          b.state='perched';b.stay=8+rand()*19;p.copy(home);w.stats.landings++
        }else{
          b.state='flight';b.stay=3.1+rand()*6.8;cruise(b,t,w,p)
        }
      }
    }
    v.subVectors(p,b.prev).multiplyScalar(1/dt);
    const speed=hypot(v.x,v.z);
    const angle=brake>.84?turn(b.yaw,b.restYaw):speed>.055?turn(b.yaw,Math.atan2(v.x,v.z)):0;
    const dy=clamp(angle,-6.8*dt,6.8*dt);
    b.yaw+=dy;
    const turnBank=clamp(-Math.atan2(speed*dy,9.81*dt),-1.08,1.08);
    b.bank=damp(b.bank,turnBank*(1-max(brake,onFoot)),8,dt)
  }
  const moving=1-onFoot;
  const speed=hypot(v.x,v.z);
  const air=clamp(Math.atan2(v.y,max(.65,speed)),-.62,.65);
  b.pitch=damp(b.pitch,lerp(air*.72+.045+brake*.38,b.id===0 ? .53:.36,onFoot),12,dt);
  b.tuck=damp(b.tuck,moving*(1-brake),16,dt);
  b.open=damp(b.open,moving,32,dt);
  if(b.open<.0004)b.open=0;
  if(b.open>.9996)b.open=1;
  b.fan=damp(b.fan,moving*clamp(.19+.48*abs(b.bank)+.68*brake),13,dt);
  if(b.fan<.0004)b.fan=0;
  b.twitch=sin(5.3*t+b.phase)+(.26+.21*w.wind)*sin(15.7*t+b.phase);
  wingPose(b,w,brake);
  if(t>b.glanceAt){
    b.glance=(rand()-.5)*(b.id?1.59:.65);b.tilt=-.32+.51*rand();b.glanceAt=t+.33+rand()*1.84
  }
  if(t>b.blinkAt+.12)b.blinkAt=t+1.7+rand()*4.6;
  b.blink=max(0,1-abs(t-b.blinkAt-.055)/.055);
  b.look=damp(b.look,lerp(-b.bank*.18,b.glance,onFoot),17,dt);
  b.nod=damp(b.nod,lerp(air*.44,b.tilt+.032*sin(3*t+b.phase),onFoot),21,dt);
  if(t>b.nextCall){
    b.nextCall=t+5.4+rand()*13;
    if(w.nextCall<=t&&w.day>.24&&w.rain<.83&&(onFoot>.8||!b.id||b.id%4===0)){
      b.callAt=t;w.nextCall=t+1.03+rand()*1.67;
      w.chirp(b)
    }
  }
  const syllable=(t-b.callAt)*8;
  b.gape=syllable>=0&&syllable<(b.id?3:2)?max(0,sin(syllable*TAU)):0
}


// Short synthetic contact calls. No audio context or voice is created
// until the host explicitly asks for a sample and plays it through its mix.
export function birdCall(context,species=tit){
  if(species!==king&&species!==tit)throw RangeError('Unknown bird call');
  const rate=24000,n=species===king?2:3;
  const buffer=context.createBuffer(1,Math.ceil(.125*n*rate),rate),dst=buffer.getChannelData(0);
  let phase=0;
  for(let i=0;i<dst.length;i++){
    const t=i/rate,k=Math.floor(t*8),u=t*8-k;
    const s=clamp(u/.8);
    const hz=species===king?3450+1160*s+160*sin(PI*2*s)-310*k:
      4120-760*s+220*k+480*sin(PI*s);
    const envelope=smooth(0,.1,s)*(1-smooth(.25,1,s));
    dst[i]=.46*envelope*(sin(phase)+.115*sin(2*phase+.3))*(1-.15*k);
    phase+=TAU*hz/rate
  }
  return buffer
}

export class Birds{
  group=new Group();target=vector();time=0;nextCall=0;
  rig=new Rig();flock=[];candidates=[];pools=[];materials=[];
  vp=new Matrix4();lastVP=new Matrix4();lastFactor=-1;inverse=new Matrix4();view=new Matrix4();frustum=new Frustum();bound=new Sphere();
  observer=vector();impact=vector();closed=false;
  stats={count:0,perched:0,flight:0,gliding:0,visible:0,near:0,mid:0,far:0,
    departures:0,approaches:0,landings:0,calls:0,draws:0,triangles:0,bytes:0,uploadBytes:0,fullUploadBytes:0,dropped:0};
  constructor({lighting,ground,perches=[],obstacles=[],seed=41,low=false,gpuFar=true,count=low?10:17,
    nearLimit=low?1:3,center=[0,2.4,-9],radius=10,size=1,waterLevel=-.19,
    startleDistance=1.1,onChirp}={}){
    this.count=integer(count,1,128);this.nearLimit=min(integer(nearLimit,0,8),count);
    this.center=unpack(center);this.radius=positive(radius);this.size=positive(size);
    this.alarm=positive(startleDistance);this.low=!!low;this.gpuFar=!!gpuFar;
    if(!Number.isFinite(waterLevel)||!Number.isSafeInteger(seed)||
      ground!=null&&typeof ground!=='function'||onChirp!=null&&typeof onChirp!=='function')
      throw TypeError('Invalid bird field, seed or chirp callback');
    this.water=waterLevel;this.ground=ground;this.onChirp=onChirp;
    this.obstacles=obstacles.map(({x,z,radius})=>{
      if(!Number.isFinite(x)||!Number.isFinite(z))throw TypeError('Invalid bird obstacle');
      return {x,z,radius:positive(radius)}
    });
    this.rate=clamp(6.7/radius,.25,1.3);
    const homes=perches.slice(0,count).map(p=>unpack(p));
    this.rand=random(seed);this.group.name='Shore birds';
    this.day=1;this.rain=0;this.wind=0;
    // Reserve each supplied branch for a single bird. A few birds may
    // also forage on dry ground, away from obstacle footprints.
    if(ground){
      const target=min(count,homes.length+Math.ceil(count/5));
      for(let i=0;homes.length<target&&i<32;i++){
        const x=this.center.x+(.5-this.rand())*radius*1.35;
        const z=this.center.z+radius*(.75+.48*this.rand());
        const y=ground(x,z);
        if(!Number.isFinite(y)||y<=this.water+.05)continue;
        if(this.obstacles.some(o=>hypot(o.x-x,o.z-z)<o.radius+.25))continue;
        const p=xyz(x,y,z);
        if(homes.every(h=>p.distanceToSquared(h)>.56))homes.push(p)
      }
    }
    for(let i=0;i<count;i++){
      const b=createBird(i,homes[i],this.rand,size);
      b.restYaw=b.yaw;
      if(!b.home){
        cruise(b,0,this,b.position);cruise(b,.01,this,b.velocity).sub(b.position).multiplyScalar(100);
        b.yaw=Math.atan2(b.velocity.x,b.velocity.z);wingPose(b,this,0)
      }
      this.flock.push(b)
    }
    this.stats.count=count;
    for(let s=0;s<min(2,count);s++){
      const n=s?count-1:1,coarse=plumage(lighting,s===0,false);
      const full=this.nearLimit?plumage(lighting,s===0,true):coarse;
      const far=this.gpuFar?plumage(lighting,s===0,false,true):coarse;
      this.materials.push(coarse);
      if(far!==coarse)this.materials.push(far);
      if(full!==coarse)this.materials.push(full);
      const levels=[];
      this.pools.push(levels);
      for(let l=0;l<(this.nearLimit?3:2);l++){
        const cap=l===2?min(n,this.nearLimit):n;
        const shape=template(s===0,l);
        const batch=l===0&&this.gpuFar?new FarBatch(shape,cap,far,this.group):
          new Batch(shape,cap,l===2?full:coarse,this.group,l===0?undefined:lighting?.shadow?.layer);
        levels.push(batch);this.stats.bytes+=batch.bytes
      }
    }
    this.update(0)
  }
  // Coordinates used by ground and obstacle callbacks are flock-local.
  clear(p,margin,arrival=false){
    const y=this.ground?.(p.x,p.z);
    const base=Number.isFinite(y)?max(this.water,y):this.water;
    p.y=max(p.y,base+margin);
    if(!arrival)for(const o of this.obstacles){
      const d=(p.x-o.x)**2+(p.z-o.z)**2,r=o.radius+.32;
      if(d<r*r)p.y=max(p.y,base+.32+1.6*o.radius*(1-smooth(0,r*r,d)))
    }
  }
  chirp(b){
    this.stats.calls++;
    this.onChirp?.({id:b.id,species:b.species,position:b.position.clone().applyMatrix4(this.group.matrixWorld),
      pitch:.96+.085*b.sway,volume:(.16+.1*b.sway)*this.day*(1-.58*this.rain)})
  }
  _alert(point,radius){
    let n=0;
    for(const b of this.flock)if(b.position.distanceToSquared(point)<=radius*radius){
      if(b.state==='perched'||b.state==='landing')join(b,this,false,point);
      b.alarm=.53;n++
    }
    return n
  }
  startle(point,radius=3.2){
    if(this.closed)return 0;
    this.group.updateWorldMatrix(true,false);this.inverse.copy(this.group.matrixWorld).invert();
    return this._alert(unpack(point).applyMatrix4(this.inverse),positive(radius))
  }
  update(dt,{camera,weather,disturbance,height=1080,player}={}){
    if(this.closed)return this.stats;
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Expected non-negative frame seconds');
    positive(height);
    const mat=this.group.matrixWorld;
    this.group.updateWorldMatrix(true,false);this.inverse.copy(mat).invert();
    if(camera)camera.updateWorldMatrix(true,false);
    this.player=player===null?null:player!==undefined?unpack(player,this.observer).applyMatrix4(this.inverse):
      camera?this.observer.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(this.inverse):null;
    this.day=weatherValue(weather?.day,1);
    this.rain=weatherValue(weather?.rain,0);
    this.wind=weatherValue(weather?.wind,0);
    if(disturbance!=null&&dt>0)this._alert(unpack(disturbance,this.impact).applyMatrix4(this.inverse),3.2);
    const elapsed=min(dt,.25),steps=Math.ceil(elapsed*60),delta=steps?elapsed/steps:0;
    this.stats.dropped+=dt-elapsed;
    for(let i=0;i<steps;i++){
      this.time+=delta;
      steer(this.flock,delta,this.size);
      for(const b of this.flock)step(b,this,delta)
    }
    this.target.copy(this.flock[0].position).applyMatrix4(mat);
    this._draw(camera,height,elapsed);
    return this.stats
  }
  _draw(camera,height,dt){
    const s=this.stats,f=this.frustum,candidates=this.candidates,ball=this.bound;
    const low=this.low,hi=low?126:88;
    s.perched=s.gliding=s.visible=s.draws=s.near=s.mid=s.far=s.triangles=s.uploadBytes=s.fullUploadBytes=0;
    candidates.length=0;
    let factor=0;
    if(camera){
      this.view.multiplyMatrices(camera.matrixWorldInverse,this.group.matrixWorld);
      this.vp.multiplyMatrices(camera.projectionMatrix,this.view);
      f.setFromProjectionMatrix(this.vp,camera.coordinateSystem,camera.reversedDepth);
      factor=height*abs(camera.projectionMatrix.elements[5])*this.group.matrixWorld.getMaxScaleOnAxis()
    }
    const frozen=dt===0&&this.lastFactor===factor&&this.vp.equals(this.lastVP);
    this.lastFactor=factor;this.lastVP.copy(this.vp);
    for(const levels of this.pools)for(const b of levels)b.n=0;
    for(const b of this.flock){
      if(b.state==='perched')s.perched++;
      if(b.gliding)s.gliding++;
      ball.center.copy(b.position);ball.radius=.174*b.scale;
      b.visible=!camera||f.intersectsSphere(ball);
      if(!b.visible){b.near=0;b.pixels=0;continue}
      const depth=!camera||camera.isOrthographicCamera?1:
        max(.0001,-ball.center.applyMatrix4(this.view).z);
      b.pixels=camera ? .13*b.scale*factor/depth:35;
      if(b.pixels<.76){b.near=0;b.visible=false;continue}
      b.rank=b.pixels*(b.near>0?1.12:1);
      candidates.push(b)
    }
    s.flight=this.count-s.perched;s.visible=candidates.length;
    if(this.nearLimit)candidates.sort(byRank);
    let used=0;
    if(!frozen)for(let i=0;i<candidates.length;i++){
      const b=candidates[i];
      const want=i<this.nearLimit?smooth(hi,hi*1.42,b.pixels):0;
      if(b.near>0&&dt>0)b.near=clamp(want,b.near-8*dt,b.near+8*dt);
      else if(b.near>0||dt===0)b.near=want;
      else b.near=0;
      if(b.near>0)used++;
    }
    for(let i=0;i<candidates.length;i++){
      const b=candidates[i],pools=this.pools[b.id?1:0];
      if(!frozen&&!b.near&&i<this.nearLimit&&used<this.nearLimit&&b.pixels>hi){
        b.near=min(smooth(hi,hi*1.42,b.pixels),dt?dt*8:1);
        used++
      }
      const mid=smooth(low?22:14,low?36:24,b.pixels);
      const t=b.near>0?b.near:mid,level=b.near>0?2:1;
      if(!this.gpuFar||level===2||t>0)this.rig.set(b);
      if(t<1)pools[level-1].write(this.rig,t-1,b,this.time);
      if(t>0)pools[level].write(this.rig,t,b,this.time);
      s[levels[t>.5?level:level-1]]++
    }
    for(const levels of this.pools)for(const b of levels){
      s.uploadBytes+=b.finish();
      if(b.n){
        s.draws++;s.triangles+=b.n*b.shape.indexCount/3;
        s.fullUploadBytes+=b.n*b.shape.count*20
      }
    }
  }
  inspect(index=0){
    const b=this.flock[integer(index,0,this.count-1)];
    if(!b)throw Error('Birds disposed');
    const {id,species,state,pixels,visible,open,bank,pitch,gliding,stroke,wrist}=b;
    this.group.updateWorldMatrix(true,false);
    const mat=this.group.matrixWorld,position=b.position.clone().applyMatrix4(mat);
    const velocity=b.position.clone().add(b.velocity).applyMatrix4(mat).sub(position);
    return {id,species,state,visible,pixels,open,bank,pitch,gliding,stroke,wrist,near:b.near,
      heading:b.yaw,tail:b.fan,beak:b.gape,blink:b.blink,position,velocity}
  }
  get disposed(){return this.closed}
  report(){return {...this.stats}}
  dispose(){
    if(this.closed)return;
    this.closed=true;this.group.removeFromParent();
    for(const levels of this.pools)for(const b of levels)b.dispose();
    for(const m of this.materials)m.dispose();
    this.pools.length=this.materials.length=this.flock.length=this.candidates.length=0;
    this.ground=this.onChirp=this.player=null
  }
}
function byRank(a,b){return b.rank-a.rank||a.id-b.id}
