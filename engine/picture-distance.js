// How far is one picture from another, the way an eye would judge it? Salt's own code.
//
// The map follows FLIP: P. Andersson, J. Nilsson, T. Akenine-Moeller, M. Oskarsson, K. Astroem, M. D. Fairchild,
// "FLIP: A Difference Evaluator for Alternating Images", Proc. ACM Comput. Graph. Interact. Tech. 3(2), 2020,
// doi 10.1145/3406183. All constants below come from that paper. It filters both pictures with the contrast
// sensitivity of the eye, compares the colours that remain and raises the difference where an edge or a point is in
// one picture only. So a lost star counts, and noise too fine to see does not.
//
// Pictures are {width, height, data} with linear light in data, three floats per pixel, 0 to 1.
// No WebGL here: the module runs in Node, in a worker and in a page.

/** Pixels per degree of the setup in the paper: a 0.69 m wide 4K display seen from 0.70 m. */
export const PIXELS_PER_DEGREE=67;

const decode=new Float32Array(65536);
let decoded=false;
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const encoded=v=>v<=0?0:v>=1?1:v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055;

/** A picture from display values (sRGB) with 8 or 16 bits, as readPixels and image files give them. */
export function pictureFrom(values,width,height,{channels=4,flip=false}={}){
  if(!(values instanceof Uint8Array||values instanceof Uint8ClampedArray||values instanceof Uint16Array))
    throw TypeError('Expected display values of 8 or 16 bits');
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||!(channels===3||channels===4)||
    values.length!==width*height*channels)throw RangeError('Expected width x height x channels values');
  if(!decoded){for(let i=0;i<65536;i++)decode[i]=linear(i/65535);decoded=true}
  const step=values.BYTES_PER_ELEMENT===2?1:257,data=new Float32Array(3*width*height);
  for(let y=0,o=0;y<height;y++){
    let i=(flip?height-1-y:y)*width*channels;
    for(let x=0;x<width;x++,i+=channels){data[o++]=decode[values[i]*step];data[o++]=decode[values[i+1]*step];data[o++]=decode[values[i+2]*step]}
  }
  return {width,height,data}
}
/** RGB bytes in sRGB, for an image file. */
export function pictureBytes({data}){
  const out=new Uint8Array(data.length);
  for(let i=0;i<out.length;i++)out[i]=Math.round(encoded(data[i])*255);
  return out
}
function check(a,b){
  for(const p of [a,b]){
    if(!(p?.data instanceof Float32Array)||p.data.length!==3*p.width*p.height)throw TypeError('Expected pictures with linear light');
    if(!Number.isInteger(p.width)||!Number.isInteger(p.height)||p.width<1||p.height<1)throw RangeError('Expected pictures of whole pixels');
  }
  if(a.width!==b.width||a.height!==b.height)throw RangeError('Expected two pictures of one size');
}

// One pass of a separable filter with repeated borders. Rows first, then columns.
function across(src,w,h,kernel){
  const r=kernel.length>>1,out=new Float32Array(src.length);
  for(let y=0;y<h;y++){
    const row=y*w;
    for(let x=0;x<w;x++){
      let s=0;
      if(x>=r&&x<w-r)for(let k=-r,i=row+x-r;k<=r;k++,i++)s+=kernel[k+r]*src[i];
      else for(let k=-r;k<=r;k++)s+=kernel[k+r]*src[row+(x+k<0?0:x+k>=w?w-1:x+k)];
      out[row+x]=s
    }
  }
  return out
}
function down(src,w,h,kernel){
  const r=kernel.length>>1,out=new Float32Array(src.length);
  for(let y=0;y<h;y++)for(let k=-r;k<=r;k++){
    const g=kernel[k+r],from=(y+k<0?0:y+k>=h?h-1:y+k)*w,to=y*w;
    if(g)for(let x=0;x<w;x++)out[to+x]+=g*src[from+x]
  }
  return out
}
const blur=(src,w,h,kernel)=>down(across(src,w,h,kernel),w,h,kernel);
function gaussian(sigma,radius=Math.ceil(3*sigma)){
  const k=new Float64Array(2*radius+1);let sum=0;
  for(let i=-radius;i<=radius;i++)sum+=k[i+radius]=Math.exp(-i*i/(2*sigma*sigma));
  return k.map(v=>v/sum)
}

// Section 4.1.1: the contrast sensitivity as sums of a*exp(-b f^2), one row per opponent channel.
const SENSITIVITY=[[[1,.0047]],[[1,.0053]],[[34.1,.04],[13.5,.025]]];
// The factor of each part is sqrt(pi / b), as in the published code of FLIP, also for two dimensions.
function eyeFilters(ppd){
  const radius=Math.ceil(3*Math.sqrt(.04/(2*Math.PI**2))*ppd);
  return SENSITIVITY.map(parts=>{
    const list=parts.map(([a,b])=>{
      const k=new Float64Array(2*radius+1);let sum=0;
      for(let i=-radius;i<=radius;i++)sum+=k[i+radius]=Math.exp(-(Math.PI**2)*(i/ppd)**2/b);
      return {kernel:k.map(v=>v/sum),weight:a*Math.sqrt(Math.PI/b)*sum*sum}
    }),total=list.reduce((s,p)=>s+p.weight,0);
    for(const p of list)p.weight/=total;
    return list
  })
}
// Section 4.2.1: first and second derivative of a Gaussian. Positive weights sum to 1, negative ones to -1.
function featureFilters(ppd){
  const sigma=.5*.082*ppd,radius=Math.ceil(3*sigma),even=gaussian(sigma,radius),balance=k=>{
    let plus=0,minus=0;for(const v of k)if(v>0)plus+=v;else minus-=v;
    return k.map(v=>v>0?v/plus:v/minus)
  };
  return {even,edge:balance(even.map((g,i)=>-(i-radius)*g)),point:balance(even.map((g,i)=>((i-radius)**2/sigma**2-1)*g))}
}
// Linear sRGB to XYZ over the D65 white, and back.
const M=[.4123908/.9504559,.3575843/.9504559,.1804808/.9504559,.2126390,.7151687,.0721923,.0193308/1.0890578,.1191948/1.0890578,.9505322/1.0890578];
const INVERSE=(()=>{
  const [a,b,c,d,e,f,g,h,i]=M,t=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
  return [e*i-f*h,c*h-b*i,b*f-c*e,f*g-d*i,a*i-c*g,c*d-a*f,d*h-e*g,b*g-a*h,a*e-b*d].map(v=>v/t)
})();
const curve=t=>t>216/24389?Math.cbrt(t):t*(841/108)+4/29;
const unit=v=>v<0?0:v>1?1:v;
function hunt(r,g,b,out,o){
  const x=curve(M[0]*r+M[1]*g+M[2]*b),y=curve(M[3]*r+M[4]*g+M[5]*b),z=curve(M[6]*r+M[7]*g+M[8]*b),L=116*y-16;
  out[o]=L;out[o+1]=.01*L*500*(x-y);out[o+2]=.01*L*200*(y-z)
}
const QC=.7,PC=.4,PT=.95,QF=.5;
const LARGEST=(()=>{const c=new Float64Array(6);hunt(0,1,0,c,0);hunt(0,0,1,c,3);return (Math.abs(c[0]-c[3])+Math.hypot(c[1]-c[4],c[2]-c[5]))**QC})();

function prepare({width:w,height:h,data},ppd){
  const n=w*h,Y=new Float32Array(n),X=new Float32Array(n),Z=new Float32Array(n);
  for(let i=0,j=0;i<n;i++,j+=3){
    const r=unit(data[j]),g=unit(data[j+1]),b=unit(data[j+2]),y=M[3]*r+M[4]*g+M[5]*b;
    Y[i]=y;X[i]=M[0]*r+M[1]*g+M[2]*b-y;Z[i]=y-(M[6]*r+M[7]*g+M[8]*b)
  }
  // The opponent channels are linear in Y, X-Y and Y-Z. Their offsets and gains cancel in a filter of sum 1.
  const filters=eyeFilters(ppd),[fy,fx,fz]=[Y,X,Z].map((channel,c)=>{
    const parts=filters[c].map(p=>{const out=blur(channel,w,h,p.kernel);if(p.weight!==1)for(let i=0;i<n;i++)out[i]*=p.weight;return out});
    if(parts[1])for(let i=0;i<n;i++)parts[0][i]+=parts[1][i];
    return parts[0]
  });
  const lab=new Float32Array(3*n);
  for(let i=0;i<n;i++){
    const y=fy[i],x=fx[i]+y,z=y-fz[i];
    hunt(unit(INVERSE[0]*x+INVERSE[1]*y+INVERSE[2]*z),unit(INVERSE[3]*x+INVERSE[4]*y+INVERSE[5]*z),unit(INVERSE[6]*x+INVERSE[7]*y+INVERSE[8]*z),lab,3*i)
  }
  // Yy = 116 Y - 16. The paper adds 16 and divides by 100 to reach 0..1. That gives 1.16 for white, so this divides by 116.
  const {even,edge,point}=featureFilters(ppd),smooth=across(Y,w,h,even),size=k=>{
    const a=down(across(Y,w,h,k),w,h,even),b=down(smooth,w,h,k);
    for(let i=0;i<n;i++)a[i]=Math.hypot(a[i],b[i]);
    return a
  };
  return {lab,edges:size(edge),points:size(point)}
}

/** The FLIP map: for every pixel 0 (no visible difference) to 1. */
export function flipMap(reference,test,{pixelsPerDegree=PIXELS_PER_DEGREE}={}){
  check(reference,test);
  if(!(pixelsPerDegree>=10&&pixelsPerDegree<=400))throw RangeError('Expected 10 to 400 pixels per degree');
  const a=prepare(reference,pixelsPerDegree),b=prepare(test,pixelsPerDegree),n=reference.width*reference.height,out=new Float32Array(n);
  for(let i=0,j=0;i<n;i++,j+=3){
    const e=(Math.abs(a.lab[j]-b.lab[j])+Math.hypot(a.lab[j+1]-b.lab[j+1],a.lab[j+2]-b.lab[j+2]))**QC;
    const colour=e<PC*LARGEST?e*PT/(PC*LARGEST):PT+(e-PC*LARGEST)/(LARGEST-PC*LARGEST)*(1-PT);
    const feature=(Math.max(Math.abs(a.edges[i]-b.edges[i]),Math.abs(a.points[i]-b.points[i]))/Math.SQRT2)**QF;
    out[i]=Math.min(1,colour)**(1-Math.min(1,feature))
  }
  return out
}

/** One number per question. mean: how much of the picture differs. worst: how clear the clearest spot is, as the mean of
 *  the highest `spot` pixels. visible: the share of pixels above 0.1. distance: the fourth-power mean, which keeps small clear faults. */
export function poolMap(map,{spot=64}={}){
  if(!map?.length)throw RangeError('Expected a map with pixels');
  if(!Number.isInteger(spot)||spot<1)throw RangeError('Expected a spot of at least one pixel');
  let sum=0,fourth=0,seen=0;
  // The weight of a bin is the sum of its values. Its middle would drop the many values that round to zero.
  const bins=new Uint32Array(1001),mass=new Float64Array(1001);
  for(const v of map){const b=Math.round(unit(v)*1000);sum+=v;fourth+=v**4;if(v>.1)seen++;bins[b]++;mass[b]+=v}
  let left=Math.min(spot,map.length),top=0;const all=left;
  for(let i=1000;i>=0&&left>0;i--){const n=Math.min(left,bins[i]);top+=n*i/1000;left-=n}
  let half=sum/2,at=0;
  for(;at<1000&&(half-=mass[at])>0;at++);
  return {distance:(fourth/map.length)**.25,mean:sum/map.length,median:sum?at/1000:0,worst:top/all,visible:seen/map.length}
}

// Black, violet, red, orange, pale yellow. The lightness rises with the value, as the paper asks of its colours.
const RAMP=[[0,0,3],[60,15,110],[140,41,129],[222,73,104],[254,159,109],[252,253,191]];
/** RGB bytes of a map: dark where the pictures agree, bright where they differ. */
export function heatMap(map,{full=1}={}){
  const out=new Uint8Array(3*map.length);
  for(let i=0,o=0;i<map.length;i++){
    const x=unit(map[i]/full)*(RAMP.length-1),k=Math.min(RAMP.length-2,x|0),f=x-k;
    for(let c=0;c<3;c++)out[o++]=Math.round(RAMP[k][c]*(1-f)+RAMP[k+1][c]*f)
  }
  return out
}

const luminance=({data})=>{const y=new Float32Array(data.length/3);for(let i=0,j=0;i<y.length;i++,j+=3)y[i]=.2126390*data[j]+.7151687*data[j+1]+.0721923*data[j+2];return y};
// Light of a point above the ring around it. Nine by nine pixels hold a star that is up to four pixels wide.
function light(Y,w,x,y){
  let ring=0,sum=0;
  for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const v=Y[(y+dy)*w+x+dx];if(Math.abs(dx)===4||Math.abs(dy)===4)ring+=v;else sum+=v}
  return sum-49*ring/32
}
/** Small lights of a picture, brightest first: {x, y, light}. */
export function findStars(picture,{limit=400,contrast=.02}={}){
  check(picture,picture);
  return stars(luminance(picture),picture.width,picture.height,limit,contrast)
}
function stars(Y,w,h,limit,contrast){
  const soft=blur(Y,w,h,gaussian(.7)),found=[];
  for(let y=6;y<h-6;y++)for(let x=6;x<w-6;x++){
    const i=y*w+x,v=soft[i];
    if(v<contrast||v<=soft[i-1]||v<soft[i+1]||v<=soft[i-w]||v<soft[i+w]||v<=soft[i-w-1]||v<=soft[i-w+1]||v<soft[i+w-1]||v<soft[i+w+1])continue;
    // The ring at four pixels must be much darker. The limb of a planet and a cloud fail here.
    let ring=0;
    for(let k=-4;k<=4;k++)ring=Math.max(ring,soft[i-4*w+k],soft[i+4*w+k],soft[i+k*w-4],soft[i+k*w+4]);
    if(v-ring<contrast||ring>.6*v)continue;
    const amount=light(Y,w,x,y);
    if(amount>contrast)found.push({x,y,light:amount})
  }
  return found.sort((a,b)=>b.light-a.light).slice(0,limit)
}
/** Lost, new and changed small lights. gain is the median light of the test over the reference. */
export function compareStars(reference,test,options={}){
  check(reference,test);
  const {width:w,height:h}=reference,{limit=400,contrast=.02}=options;
  const A=luminance(reference),B=luminance(test),a=stars(A,w,h,limit,contrast),b=stars(B,w,h,limit,contrast);
  const ratios=a.map(s=>Math.max(0,light(B,w,s.x,s.y))/s.light),lost=a.filter((s,i)=>ratios[i]<.5),extra=b.filter(s=>light(A,w,s.x,s.y)<.5*s.light);
  const sorted=[...ratios].sort((x,y)=>x-y);
  return {count:a.length,lost:lost.length,extra:extra.length,gain:sorted.length?sorted[sorted.length>>1]:null,lostAt:lost.slice(0,20),extraAt:extra.slice(0,20)}
}

/** How far the test picture sits to the right of and below the reference, in pixels. Finds shifts up to about two pixels. */
export function pictureShift(reference,test){
  check(reference,test);
  const {width:w,height:h}=reference,soft=gaussian(1.2),shown=p=>{const y=luminance(p);for(let i=0;i<y.length;i++)y[i]=encoded(y[i]);return blur(y,w,h,soft)};
  const a=shown(reference),b=shown(test);
  let x=0,y=0;
  // Least squares on the slopes of the reference. Each round looks at the test picture where the last round found it.
  for(let round=0;round<6;round++){
    let xx=0,xy=0,yy=0,xe=0,ye=0;
    for(let v=4;v<h-4;v++)for(let u=4;u<w-4;u++){
      const i=v*w+u,sx=.5*(a[i+1]-a[i-1]),sy=.5*(a[i+w]-a[i-w]);
      if(sx*sx+sy*sy<1e-7)continue;
      const fx=u+x,fy=v+y,p=Math.floor(fx),q=Math.floor(fy),s=fx-p,t=fy-q,j=q*w+p;
      const e=(b[j]*(1-s)+b[j+1]*s)*(1-t)+(b[j+w]*(1-s)+b[j+w+1]*s)*t-a[i];
      xx+=sx*sx;xy+=sx*sy;yy+=sy*sy;xe+=sx*e;ye+=sy*e
    }
    const det=xx*yy-xy*xy;
    if(!(det>1e-9*(xx+yy)**2)||xx+yy===0)break;
    const dx=(yy*xe-xy*ye)/det,dy=(xx*ye-xy*xe)/det;
    x=Math.max(-2,Math.min(2,x-dx));y=Math.max(-2,Math.min(2,y-dy));
    if(Math.hypot(dx,dy)<.002)break
  }
  return {x,y}
}
// Moves a picture by a part of a pixel with a windowed sinc, which keeps small lights sharp.
function moved({width:w,height:h,data},x,y){
  const n=w*h,out=new Float32Array(3*n),kernel=d=>{
    // Five to each side hold all of the sinc, which reaches 4 pixels from d, for shifts up to 2.
    const k=new Float64Array(11);let sum=0;
    for(let i=-5;i<=5;i++){const t=Math.PI*(i-d);sum+=k[i+5]=Math.abs(i-d)>=4?0:Math.abs(t)<1e-9?1:Math.sin(t)/t*Math.sin(t/4)/(t/4)}
    return k.map(v=>v/sum)
  },kx=kernel(x),ky=kernel(y);
  for(let c=0;c<3;c++){
    let one=new Float32Array(n);
    for(let i=0;i<n;i++)one[i]=data[3*i+c];
    if(x)one=across(one,w,h,kx);
    if(y)one=down(one,w,h,ky);
    for(let i=0;i<n;i++)out[3*i+c]=unit(one[i])
  }
  return {width:w,height:h,data:out}
}

/**
 * The whole comparison of two pictures: pooled FLIP values, small lights, and the map.
 * Nobody sees that a whole picture sits half a pixel further left, yet every edge differs. So a common shift is
 * measured, taken back before the comparison and given as `shift`. Pass align:false to leave the pictures alone.
 */
export function pictureDistance(reference,test,options={}){
  const shift=options.align===false?{x:0,y:0}:pictureShift(reference,test);
  const same=Math.hypot(shift.x,shift.y)<.02,set=same?test:moved(test,shift.x,shift.y);
  const map=flipMap(reference,set,options);
  return {...poolMap(map,options),shift,stars:compareStars(reference,set,options.stars),map}
}

const detail=(Y,w,h,kernel)=>{const s=blur(Y,w,h,kernel);for(let i=0;i<s.length;i++)s[i]=Y[i]-s[i];return s};
const median=list=>{const s=[...list].sort((a,b)=>a-b);return s.length?s.length%2?s[s.length>>1]:(s[s.length/2]+s[s.length/2-1])/2:null};
const quantile=(list,q)=>{const s=[...list].sort((a,b)=>a-b);return s.length?s[Math.min(s.length-1,Math.floor(q*s.length))]:null};

/**
 * Compares consecutive frames of a moving picture with the reference of each frame. Add them in order, then read().
 * sharpness: detail of the reference that the frame has, 1 is all of it. false: detail beyond the reference or against it, as a share.
 * flicker: change of the error from frame to frame, in steps of 255. shimmer: change of the light of a star that the
 * reference does not have, 0.1 is ten percent. lag: how many frames the picture trails behind.
 */
export class MotionDistance{
  constructor({stars:limit=300,contrast=.02}={}){
    this.limit=limit;this.contrast=contrast;this.kernel=gaussian(1.5);this.wide=gaussian(4);this.frames=[];
    this.last=null;this.tracks=[];this.trail=[0,0]
  }
  add(reference,test){
    check(reference,test);
    const {width:w,height:h}=reference,shown=p=>{const y=luminance(p);for(let i=0;i<y.length;i++)y[i]=encoded(y[i]);return y};
    const A=shown(reference),B=shown(test),n=A.length;
    if(this.last&&(this.last.w!==w||this.last.h!==h))throw RangeError('Expected frames of one size');
    const a=detail(A,w,h,this.kernel),b=detail(B,w,h,this.kernel);
    let ab=0,aa=0,over=0,change=0;
    // Softer detail lies between nothing and the reference. Only what goes past either end is false.
    for(let i=0;i<n;i++){const p=a[i],q=b[i],hi=p>0?p:0,lo=p<0?p:0;ab+=p*q;aa+=p*p;if(q>hi)over+=(q-hi)**2;else if(q<lo)over+=(lo-q)**2}
    const frame={sharpness:aa?ab/aa:1,false:aa?Math.sqrt(over/aa):0,flicker:null};
    if(this.last){
      const p=this.last;
      for(let i=0;i<n;i++)change+=(B[i]-A[i]-p.B[i]+p.A[i])**2;
      frame.flicker=255*Math.sqrt(change/n/2);
    }
    // A picture that trails by one frame equals the reference of the frame before. The blur makes the step of a
    // small star between two frames a smooth slope.
    const softA=blur(A,w,h,this.wide),softB=blur(B,w,h,this.wide),q=this.last;
    if(q?.before)for(let i=0;i<n;i++){const slope=.5*(q.before[i]-softA[i]);this.trail[0]+=(q.softB[i]-q.softA[i])*slope;this.trail[1]+=slope*slope}
    const Ya=luminance(reference),Yb=luminance(test),found=stars(Ya,w,h,this.limit,this.contrast);
    this._follow(found,s=>Math.max(.02*s.light,light(Yb,w,s.x,s.y))/s.light);
    this.last={w,h,A,B,softA,softB,before:q?.softA??null};
    this.frames.push(frame);
    return frame
  }
  // Stars of one frame and the next belong together when they moved like most others and kept their light.
  _follow(found,ratio){
    const open=this.tracks.filter(t=>t.at===this.frames.length-1),votes=new Map();
    for(const t of open)for(const s of found){
      const dx=s.x-t.x,dy=s.y-t.y;
      if(Math.abs(dx)>40||Math.abs(dy)>40||s.light>1.6*t.light||t.light>1.6*s.light)continue;
      const key=dx+','+dy;votes.set(key,(votes.get(key)||0)+1)
    }
    let best=0,mx=0,my=0;
    for(const key of votes.keys()){
      const [x,y]=key.split(',').map(Number);let sum=0;
      for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++)sum+=votes.get((x+i)+','+(y+j))||0;
      if(sum>best||sum===best&&Math.hypot(x,y)<Math.hypot(mx,my)){best=sum;mx=x;my=y}
    }
    const taken=new Set();
    for(const t of open){
      let near=null,d=3.1;
      for(const s of found)if(!taken.has(s)){const e=Math.hypot(s.x-t.x-(t.dx??mx),s.y-t.y-(t.dy??my));if(e<d&&s.light<1.6*t.light&&t.light<1.6*s.light){d=e;near=s}}
      if(near){taken.add(near);t.dx=near.x-t.x;t.dy=near.y-t.y;t.x=near.x;t.y=near.y;t.light=near.light;t.at=this.frames.length;t.ratio.push(ratio(near))}
    }
    for(const s of found)if(!taken.has(s))this.tracks.push({x:s.x,y:s.y,light:s.light,at:this.frames.length,ratio:[ratio(s)]})
  }
  read(){
    const f=this.frames,shake=[],need=Math.max(3,Math.ceil(.6*f.length));
    for(const t of this.tracks)if(t.ratio.length>=need){
      const log=t.ratio.map(Math.log);let s=0;for(let i=1;i<log.length;i++)s+=(log[i]-log[i-1])**2;
      shake.push(Math.sqrt(s/(log.length-1)/2))
    }
    return {frames:f.length,sharpness:median(f.map(v=>v.sharpness)),false:median(f.map(v=>v.false)),flicker:median(f.slice(1).map(v=>v.flicker)),
      stars:shake.length,shimmer:median(shake),shimmer95:quantile(shake,.95),lag:this.trail[1]?this.trail[0]/this.trail[1]:null}
  }
}
