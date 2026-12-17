import {
  Box3,BufferAttribute,BufferGeometry,DataTexture,Float32BufferAttribute,LinearFilter,
  LinearMipmapLinearFilter,RedFormat,Sphere,Uint8BufferAttribute,Uint16BufferAttribute
} from 'three';
import {indicatorPulse} from './cabin-cues.js';
import {clamp,lerp,TAU} from './math.js';

const {min,max,sqrt,abs,cos,sin,PI}=Math,sat=clamp;

// One tiny monochrome atlas. The numerals, legends and switch symbols are
// original strokes. No DOM canvas, downloaded font or per-frame rasterization.
export const instrumentLetters='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ+-/\u00b0:<>.|=!';
const strokes=[
  '02 20 60 82 8A 6C 2C 0A 02','09 4C 40,10 70','0A 2C 6C 8A 88 00 80',
  '0C 8C 46 66 84 82 60 20 02','60 6C 03 83','8C 0C 06 26 65 84 82 60 20 02',
  '8B 6C 3C 0A 02 20 60 82 84 66 26 05','0C 8C 20',
  '26 04 02 20 60 82 84 66 26 08 0A 2C 6C 8A 88 66','02 20 50 82 8A 6C 2C 0A 08 26 66 87',
  '00 4C 80,24 64','00 0C 6C 8A 88 66 06,66 84 82 60 00','8A 6C 2C 0A 02 20 60 82',
  '00 0C 5C 89 83 50 00','8C 0C 00 80,06 66','8C 0C 00,06 66','8A 6C 2C 0A 02 20 60 82 85 45',
  '00 0C,06 86,8C 80','1C 7C,4C 40,10 70','3C 8C 82 60 20 02','0C 00,8C 05,36 80','0C 00 80',
  '00 0C 45 8C 80','00 0C 80 8C','02 20 60 82 8A 6C 2C 0A 02','00 0C 6C 8A 87 65 05',
  '02 20 60 82 8A 6C 2C 0A 02,54 80','00 0C 6C 8A 88 66 06,46 80','8B 6C 2C 0A 08 26 66 84 82 60 20 01',
  '0C 8C,4C 40','0C 02 20 60 82 8C','0C 40 8C','0C 20 46 60 8C','0C 80,00 8C','0C 46 8C,46 40',
  '0C 8C 00 80','06 86,4A 42','06 86','00 8C','3C 5C 6B 69 58 38 29 2B 3C','49 48,44 43',
  '7B 16 71','1B 76 11','41 40','4C 40','08 88,04 84','4C 45,41 40'
];
export function instrumentAtlas(name='Instrument symbols'){
  const w=192,data=new Uint8Array(w*w);
  for(let i=0;i<strokes.length;i++){
    const sx=(i%8)*24+4,sy=(i>>3)*32+4;
    for(const wire of strokes[i].split(',')){
      let x,y;
      for(const token of wire.split(' ')){
        const u=sx+2*parseInt(token[0],16),v=sy+2*parseInt(token[1],16);
        if(x!==undefined){
          const dx=u-x,dy=v-y,d=1/(dx*dx+dy*dy);
          for(let j=min(y,v)-2;j<=max(y,v)+2;j++)for(let k=min(x,u)-2;k<=max(x,u)+2;k++){
            const a=k+.5-x,b=j+.5-y,t=sat((a*dx+b*dy)*d);
            const l=(a-dx*t)**2+(b-dy*t)**2;
            if(l<4)data[j*w+k]=max(data[j*w+k],Math.round(255*sat(2-sqrt(l))))
          }
        }
        x=u;y=v
      }
    }
  }
  const map=new DataTexture(data,w,w,RedFormat);
  map.name=name;map.generateMipmaps=true;
  map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;map.needsUpdate=true;
  return map
}

const bars=[
  [-.44,.5,.44,.5],[.5,.44,.5,.04],[.5,-.04,.5,-.44],[-.44,-.5,.44,-.5],
  [-.5,-.04,-.5,-.44],[-.5,.44,-.5,.04],[-.44,0,.44,0],
  [-.42,.43,.42,-.43],[0,0,.46,-.49]
];
// Positive local X is the driver's left, so the horizontal scale is inverted.
// Each vertex selects one bit of its numeral. No text drawing or texture
// upload occurs when the speed or gear changes.
export function segmentDigit(quad,index,cx,cy,w,h,z=0,extended=index===0){
  if(typeof quad!=='function')throw TypeError('Expected a quad callback');
  if(!Number.isInteger(index)||index<0||index>3||![cx,cy,w,h,z].every(Number.isFinite)||w<=0||h<=0)
    throw RangeError('Expected a channel 0..3, finite centre and positive digit dimensions');
  for(let i=0;i<(extended?9:7);i++){
    const [x,y,u,v]=bars[i],d=1/Math.hypot((u-x)*w,(v-y)*h);
    const dx=(v-y)*h*d*w*.078,dy=-(u-x)*w*d*w*.078;
    const corner=(a,c,k)=>[cx-w*a+k*dx,cy+h*c+dy*k,z,index,2**i];
    quad(corner(x,y,-1),corner(x,y,1),corner(u,v,1),corner(u,v,-1))
  }
}

// Segment masks for decimal numerals plus separate diagonals for N and R.
const masks=[63,6,91,79,102,109,125,7,127,111];
export function segmentMask(symbol){
  return symbol==='R'?371:symbol==='N'?182:Number.isInteger(symbol)&&symbol>=0&&symbol<=9?masks[symbol]:0
}

// In-place. The two vec4 uniforms are sufficient for all four digits,
// a shift light strip, both pedals and a warning lamp.
export function setDriveReadout(digits,bars,gear,speed,rpm,throttle,brake,warning=false){
  const n=clamp(Math.round(Math.abs(speed)*3.6),0,999);
  const gearMask=segmentMask(gear<0?'R':gear===0?'N':clamp(gear,1,9)|0);
  digits.set(gearMask,n<100?0:masks[n/100|0],n<10?0:masks[n/10%10|0],masks[n%10]);
  bars.set(clamp((rpm-.50)/.48),clamp(throttle),clamp(brake),warning?1:0);
  return n
}

export const segmentGLSL=`
float saltSegment(vec4 digits,vec2 channel){
  return mod(floor(digits[int(channel.x)]/channel.y),2.);
}
float saltLevel(vec4 bars,vec2 channel){
  return step(channel.y,bars[int(channel.x)]);
}`;

// A local panel frame maps right, up and toward the occupant into car coordinates.
// The same frame positions trim, recessed glass and the legends on top.
export function panelFrame(x,y,z,yaw=0,tilt=0){
  const c=cos(yaw),s=sin(yaw),a=cos(tilt),b=sin(tilt);
  return (u=0,v=0,w=0)=>[x-c*u+s*(a*w-b*v),y+a*v+b*w,z-s*u-c*(a*w-b*v)]
}
export function insetFrame(f,x,y,z,angle=0){
  const c=cos(angle),s=sin(angle);
  return (u=0,v=0,w=0)=>f(x+c*u-s*v,y+s*u+c*v,z+w)
}
export const panelInk=(hex,kind=0,param=0)=>[hex>>>16,(hex>>>8)&255,hex&255,kind,param];

// Indexed grids, rolled rims and faces share the same 28-byte vertex layout.
// Keep banks independent of the renderer so a model can also be inspected in Node.
export function panelBank({lean=false,capacity=1024,indexCapacity=6*capacity,label=panelInk(0xffffff),glyphKind=13}={}){
  if(!Number.isInteger(capacity)||capacity<3||capacity>65535||
    !Number.isInteger(indexCapacity)||indexCapacity<3||indexCapacity>65535*6||
    !Number.isInteger(glyphKind)||glyphKind<0||glyphKind>255)
    throw RangeError('Invalid panel capacity or glyph mode');
  // Copy only the occupied prefixes into the finished geometry.
  const xyz=new Float32Array(3*capacity),ink=new Uint8Array(4*capacity);
  const mode=new Uint8Array(2*capacity),uv=new Uint16Array(2*capacity),idx=new Uint16Array(indexCapacity);
  let length=0,count=0;
  function tri(a,b,c){
    if(count+3>idx.length)throw RangeError('Panel index capacity exhausted');
    idx[count++]=a;idx[count++]=b;idx[count++]=c
  }
  function vert(m,p,u=0,v=0){
    if(length>=capacity)throw RangeError('Panel vertex capacity exhausted');
    const i=length++;
    xyz[3*i]=p[0];xyz[3*i+1]=p[1];xyz[3*i+2]=p[2];
    ink[4*i]=m[0];ink[4*i+1]=m[1];ink[4*i+2]=m[2];ink[4*i+3]=Math.round(255*sat(p[3]??1));
    mode[2*i]=m[3];mode[2*i+1]=m[4];uv[2*i]=Math.round(65535*sat(u));uv[2*i+1]=Math.round(65535*sat(v))
  }
  function patch(m,n,l,fn){
    if(!Number.isInteger(n)||!Number.isInteger(l)||n<1||l<1||(n+1)*(l+1)>capacity-length||6*n*l>idx.length-count)
      throw RangeError('Invalid panel grid or insufficient capacity');
    const base=length,k=n+1;
    for(let j=0;j<=l;j++)for(let i=0;i<=n;i++)vert(m,fn(i/n,j/l,i,j),i/n,j/l);
    for(let j=0;j<l;j++)for(let i=0;i<n;i++){
      const a=base+j*k+i;
      tri(a,a+1,a+k);tri(a+1,a+k+1,a+k)
    }
  }
  function face(m,points,tex){
    const base=length;
    for(let i=0;i<points.length;i++){
      vert(m,points[i],tex?.[i][0],tex?.[i][1]);
      if(i>=2)tri(base,base+i-1,base+i)
    }
  }
  // A rounded panel with real depth. w,h describe its front outline and
  // z the front surface. Recessed components may use a negative z.
  function pad(f,m,x,y,z,w,h,r=0,d=0,b=0,n=lean?2:4){
    const points=[],tex=[];
    const extent=min(w,h)*.5;
    r=min(r,extent);b=min(b,r*.93,d*.95);
    n=min(n,r<.006?1:r<.016?2:r<.024?4:n);
    const round=abs(r-extent)<1e-8,roundX=round&&w<=h,roundY=round&&h<=w;
    const corner=r?n:0;
    for(let k=0;k<4;k++){
      const sx=(k===0||k===3)?1:-1,sy=k<2?1:-1;
      const skip=k%2?roundX:roundY;
      for(let j=skip?1:0;j<=corner;j++){
        const a=(k+(corner?j/corner:0))*PI*.5;
        const u=r?cos(a):sx,v=r?sin(a):sy;
        const px=sx*(w*.5-r)+r*u,py=sy*(h*.5-r)+r*v;
        points.push([px,py,u,v]);tex.push([.5+px/w,.5+py/h])
      }
    }
    function pos(i,shrink=0,away=0){
      const p=points[i%points.length];
      return f(x+p[0]-shrink*p[2],y+p[1]-shrink*p[3],z-away)
    }
    face(m,points.map((_,i)=>pos(i,b)),tex);
    if(!d)return;
    const profile=!b?[[0,d,.62],[0,0,1]]:lean||b<.0021?
      [[0,d,.55],[0,b,.86],[b,0,1]]:[[0,d,.55],[0,b,.86],[.27*b,.27*b,1],[b,0,1]];
    patch(m,points.length,profile.length-1,(_,v,i,j)=>{
      const [shrink,away,ao]=profile[j],p=pos(i,shrink,away);p[3]=ao;return p
    })
  }
  function disc(f,m,x,y,z,r,d=0,b=0,n=lean?6:11){
    pad(f,m,x,y,z,2*r,2*r,r,d,b,n)
  }
  // Sweep a closed profile about the panel normal. Used for knurled
  // knobs and thin aluminium lips where a flat ring loses the glint.
  function ring(f,m,x,y,z,r,profile,n=lean?32:60,start=0,span=TAU){
    patch(m,n,profile.length-1,(u,v,i,j)=>{
      const a=start+span*u,[dr,dz,ao]=profile[j],p=f(x+(r+dr)*sin(a),y+(r+dr)*cos(a),z+dz);
      p[3]=ao;return p
    })
  }
  function strip(f,m,x,y,z,w,h){
    patch(m,1,1,(u,v)=>f(x+w*(u-.5),y+h*(v-.5),z))
  }
  function type(f,str,x,y,z,h,m=label,step=.72){
    let dx=-.5*(str.length-1)*h*step;
    for(const ch of str){
      if(ch!==' '){
        const id=typeof ch==='number'?ch:instrumentLetters.indexOf(ch);
        if(id>=0)strip(f,[m[0],m[1],m[2],glyphKind,id+m[4]],x+dx,y,z,h*.78,h*1.14)
      }
      dx+=h*step
    }
  }
  function geometry(){
    if(!count)throw Error('Empty panel bank');
    const g=new BufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute(xyz.subarray(0,length*3),3));
    g.setAttribute('ink',new Uint8BufferAttribute(ink.subarray(0,length*4),4,true));
    g.setAttribute('mode',new Uint8BufferAttribute(mode.subarray(0,length*2),2));
    g.setAttribute('uv',new Uint16BufferAttribute(uv.subarray(0,length*2),2,true));
    g.setIndex(new Uint16BufferAttribute(idx.subarray(0,count),1));
    // Accumulate area-weighted normals directly into packed arrays. The
    // conservative culling sphere avoids a second pass over the vertices.
    const p=g.attributes.position.array,n=new Float32Array(p.length),normals=new Int16Array(p.length);
    for(let i=0;i<count;i+=3){
      const a=3*idx[i],b=3*idx[i+1],c=3*idx[i+2];
      const u=p[b]-p[a],v=p[b+1]-p[a+1],w=p[b+2]-p[a+2];
      const h=p[c]-p[a],j=p[c+1]-p[a+1],k=p[c+2]-p[a+2];
      const x=v*k-w*j,y=w*h-u*k,z=u*j-v*h;
      n[a]+=x;n[a+1]+=y;n[a+2]+=z;
      n[b]+=x;n[b+1]+=y;n[b+2]+=z;
      n[c]+=x;n[c+1]+=y;n[c+2]+=z
    }
    const box=new Box3(),lo=box.min,hi=box.max;
    for(let i=0;i<p.length;i+=3){
      const x=n[i],y=n[i+1],z=n[i+2],scale=32767/(sqrt(x*x+y*y+z*z)||1);
      normals[i]=Math.round(x*scale);normals[i+1]=Math.round(y*scale);normals[i+2]=Math.round(z*scale);
      lo.x=min(lo.x,p[i]);lo.y=min(lo.y,p[i+1]);lo.z=min(lo.z,p[i+2]);
      hi.x=max(hi.x,p[i]);hi.y=max(hi.y,p[i+1]);hi.z=max(hi.z,p[i+2])
    }
    g.setAttribute('normal',new BufferAttribute(normals,3,true));
    g.boundingBox=box;g.boundingSphere=box.getBoundingSphere(new Sphere());
    return g
  }
  return {patch,pad,disc,ring,strip,face,type,geometry}
}

// Traffic often has only road speed. Use a hysteretic automatic display
// there and accept actual telemetry directly for a simulated drivetrain.
const safe=x=>Number.isFinite(x)?x:0;
export class DriveGauge {
  constructor({ratios=[3.94,2.38,1.66,1.24,.97,.78,.62],shifts=[19,36,55,77,102,131],finalDrive=3.67}={}){
    if(!Array.isArray(ratios)||!ratios.length||ratios.length>9||!Array.isArray(shifts)||
      shifts.length!==ratios.length-1||!Number.isFinite(finalDrive)||finalDrive<=0||
      [...ratios].some(n=>!Number.isFinite(n)||n<=0)||
      [...shifts].some((n,i)=>!Number.isFinite(n)||n<=(shifts[i-1]??0)))
      throw RangeError('Expected positive ratios and increasing shift speeds in km/h');
    this.ratios=ratios.slice();this.shifts=shifts.slice();this.finalDrive=finalDrive;
    this.previous=NaN;this.rpm=800;this.gear=1;this.load=0;this.kmh=this.turn=0;this.glyph=1
  }
  update(frame={},radius=.34){
    if(!Number.isFinite(radius)||radius<=0)throw RangeError('Expected a positive rolling radius');
    const {speed,dt,time,pitch,roll,steer,indicator}=frame;
    const s=abs(safe(speed)),kmh=this.kmh=min(s*3.6,999),step=max(0,safe(dt));
    const direct=Number.isFinite(frame.rpm)&&Number.isInteger(frame.gear);
    if(direct){
      this.rpm=max(0,frame.rpm);this.gear=clamp(frame.gear,-1,9);this.load=0
    }else{
      const jump=this.direct||this.radius!==radius||abs(this.previous-s)>3||step>.25;
      let gear=jump?1:this.gear;
      if(jump)this.load=0;
      while(gear<this.ratios.length&&kmh>this.shifts[gear-1])gear++;
      while(gear>1&&kmh<this.shifts[gear-2]-4)gear--;
      const demand=step&&!jump?sat((s-this.previous)/(3.5*step)-safe(pitch)*4+.9*abs(safe(roll))):0;
      this.load+=(demand-this.load)*(-Math.expm1(-6*step));
      const target=max(780+18*sin(safe(time)*4.7),s*60*this.ratios[gear-1]*this.finalDrive/(TAU*radius))+this.load*290;
      this.rpm=lerp(this.rpm,min(7900,target),jump||!step&&s!==this.previous?1:-Math.expm1(-13*step));
      this.gear=gear
    }
    this.direct=direct;this.radius=radius;this.previous=s;
    this.glyph=this.gear<0?instrumentLetters.indexOf('R'):this.gear===0?instrumentLetters.indexOf('N'):this.gear;
    const angle=safe(steer),side=indicator??(abs(angle)>.068?angle:0);
    this.turn=Math.sign(indicatorPulse(side,safe(time)));
    return this
  }
}

export const plateDigitsGLSL=`
// Distance to short strokes and circular arcs. The same compact glyphs
// remain filtered on oblique plates without allocating an image atlas.
float saltPlateStroke(vec2 p,vec2 a,vec2 b){
  vec2 v=b-a;
  return length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.,1.));
}
float saltPlateDigit(int n,vec2 p){
  if(n==0||n==10){
    vec2 d=max(abs(p)-vec2(.069,.275),0.);
    float ring=abs(length(d)-.135);
    return n==0?ring:min(ring,saltPlateStroke(p,vec2(.042,-.222),vec2(.221,-.428)));
  }
  if(n==11){
    float diagonal=saltPlateStroke(vec2(abs(p.x),p.y),vec2(.215,-.41),vec2(0.,.41));
    return min(diagonal,saltPlateStroke(p,vec2(-.128,-.123),vec2(.128,-.123)));
  }
  if(n==1){
    float stem=saltPlateStroke(p,vec2(.011,-.417),vec2(.011,.417));
    return min(stem,saltPlateStroke(p,vec2(.011,.417),vec2(-.145,.268)));
  }
  if(n==2){
    vec2 v=p-vec2(0.,.207);
    float bow=max(abs(length(v)-.203),-max(v.y+.034,v.x));
    float stem=saltPlateStroke(p,vec2(.156,.073),vec2(-.197,-.401));
    return min(min(stem,bow),saltPlateStroke(p,vec2(-.197,-.407),vec2(.205,-.407)));
  }
  if(n==4){
    float d=saltPlateStroke(p,vec2(.116,-.413),vec2(.116,.235));
    d=min(d,saltPlateStroke(p,vec2(-.217,-.117),vec2(.224,-.117)));
    return min(d,saltPlateStroke(p,vec2(-.217,-.117),vec2(.057,.407)));
  }
  if(n==7)return min(saltPlateStroke(p,vec2(-.205,.412),vec2(.201,.412)),
                     saltPlateStroke(p,vec2(.201,.412),vec2(-.096,-.413)));
  if(n==9)p=-p;
  vec2 d=vec2(p.x,abs(p.y)-.205);
  float loops=abs(length(d)-.205);
  if(n==8)return loops;
  if(n==3)return max(loops,-.141-p.x);
  float circle=abs(length(p+vec2(0.,.204))-.205);
  if(n==5){
    float cap=saltPlateStroke(p,vec2(-.178,.404),vec2(.183,.404));
    float stem=saltPlateStroke(p,vec2(-.178,.404),vec2(-.193,-.085));
    return min(min(cap,stem),max(circle,-.163-p.x));
  }
  float stem=saltPlateStroke(p,vec2(-.181,-.11),vec2(.058,.414));
  return min(stem,circle);
}
`;
