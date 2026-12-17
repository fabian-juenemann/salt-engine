import {clamp,lerp} from './math.js';
import {roadContact,roadSurfaces} from './road-surface.js';

// Shape-preserving Hermite curves keep the start straight and avoid overshoot
// at the brows of hills. Every user-supplied checkpoint is on the centreline.
function slope(path,i,key){
  if(i===0||i===path.length-1)return 0;
  const a=path[i-1],b=path[i],c=path[i+1];
  const l=(b[key]-a[key])/(b[1]-a[1]),r=(c[key]-b[key])/(c[1]-b[1]);
  return l*r>0?2*l*r/(l+r):0
}
export function routeAt(world,z,out={}){
  const p=world?.path;
  if(!Array.isArray(p)||p.length<2||!Number.isFinite(z))throw RangeError('Expected a path and finite Z coordinate');
  let i=0,j=p.length-1;
  while(i+1<j){const m=(i+j)>>1;if(z<p[m][1])j=m;else i=m}
  const a=p[i],b=p[j],l=b[1]-a[1],t=Math.max(0,Math.min(1,(z-a[1])/l));
  if(!(l>0))throw RangeError('Strip coordinates must increase along Z');
  const A=t*t*(3-2*t),B=t*(t-1)*(t-1)*l,C=t*t*(t-1)*l;
  const left=slope(p,i,0),right=slope(p,j,0);
  out.x=a[0]+(b[0]-a[0])*A+B*left+C*right;
  out.y=a[2]+(b[2]-a[2])*A+B*slope(p,i,2)+C*slope(p,j,2);
  out.dx=6*t*(1-t)*(b[0]-a[0])/l+(3*t*t-4*t+1)*left+(3*t*t-2*t)*right;
  out.yaw=Math.atan(out.dx);
  out.material=z>=b[1]?b[3]:a[3];return out
}

// Signed cross-slope distance and its inverse at the same Z coordinate.
export const stripOffset=(line,x)=>(x-line.x)/Math.sqrt(1+line.dx*line.dx);
export const stripX=(line,offset)=>line.x+offset*Math.sqrt(1+line.dx*line.dx);

/** Reuse the same lateral profile for surface vertices and contact queries. */
export class StripGround{
  constructor({path,width,wetness=0},{height=p=>p.y,material=p=>p.material,water,step=.085}={}){
    if(!Array.isArray(path)||path.length<2||!(width>0&&Number.isFinite(width))||!(step>0&&Number.isFinite(step)))
      throw RangeError('Expected an increasing path, positive width and sample step');
    let last=-Infinity;
    for(const p of path){
      if(!Array.isArray(p)||!Number.isFinite(p[0])||!Number.isFinite(p[1])||!Number.isFinite(p[2])||
        p[1]<=last||!Object.hasOwn(roadSurfaces,p[3]))throw RangeError('Invalid strip point');
      last=p[1]
    }
    if(typeof height!=='function'||typeof material!=='function'||water!==undefined&&typeof water!=='function')
      throw TypeError('Expected strip profile functions');
    this.path=path;this.wetness=wetness;this._half=width*.5;this._step=step;
    this._height=height;this._material=material;this._water=water;
    this._line={};this._left={};this._right={}
  }
  get wetness(){return this._wet}
  set wetness(v){
    if(!Number.isFinite(v))throw RangeError('Expected finite wetness');
    this._wet=clamp(v)
  }
  sample(x,z,out={}){
    if(!Number.isFinite(x))throw RangeError('Expected a finite X coordinate');
    const line=routeAt(this,z,this._line),half=this._half,h=this._step,height=this._height;
    const d=stripOffset(line,x),dx=h/Math.sqrt(1+line.dx*line.dx);
    const mat=this._material(line,d,z,half),wet=this._wet;
    roadContact(mat,wet,out,this._water?.(x,z,wet)??0);
    out.height=height(line,d,z,half);
    out.dx=(height(line,d+dx,z,half)-height(line,d-dx,z,half))/(2*h);
    const left=routeAt(this,z-h,this._left),right=routeAt(this,z+h,this._right);
    out.dz=(height(right,stripOffset(right,x),z+h,half)-height(left,stripOffset(left,x),z-h,half))/(2*h);
    return out
  }
}

/** Join spatial samples without drawing through a lift, reset or teleport. */
export class StripTrail{
  constructor({lanes=1,spacing=.54,gap=6,step=.25,stamp,segment}){
    if(!Number.isSafeInteger(lanes)||lanes<1||![spacing,gap,step].every(Number.isFinite)||
      spacing<=0||gap<=spacing||step<=0||!Number.isSafeInteger(Math.ceil(gap/step)))
      throw RangeError('Expected positive trail spacing, a larger gap and positive sample step');
    if(typeof stamp!=='function'||segment!==undefined&&typeof segment!=='function')
      throw TypeError('Expected trail callbacks');
    this._previous=new Float64Array(lanes*2).fill(NaN);
    this._spacing=spacing;this._gap=gap;this._step=step;this._stamp=stamp;this._segment=segment
  }
  _index(lane){
    if(!Number.isInteger(lane)||lane<0||lane*2>=this._previous.length)throw RangeError('Invalid trail lane');
    return lane*2
  }
  reset(lane){
    if(lane===undefined)this._previous.fill(NaN);
    else this._previous[this._index(lane)]=NaN
  }
  move(lane,x,z,strength=1,tag){
    if(!Number.isFinite(x)||!Number.isFinite(z)||!Number.isFinite(strength)||strength<0||strength>1)
      throw RangeError('Expected finite coordinates and a strength in [0,1]');
    const i=this._index(lane),p=this._previous,a=p[i],b=p[i+1],distance=Math.hypot(x-a,z-b);
    if(distance<this._spacing)return 0;
    p[i]=x;p[i+1]=z;
    if(!(distance<this._gap)||!strength)return 0;
    this._segment?.(a,b,x,z,strength,lane,tag);
    const steps=Math.ceil(distance/this._step);
    for(let j=1;j<=steps;j++)this._stamp(lerp(a,x,j/steps),lerp(b,z,j/steps),strength,lane,tag);
    return steps
  }
}
