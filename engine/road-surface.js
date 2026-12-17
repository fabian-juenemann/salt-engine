import {clamp,lerp} from './math.js';

// Dimensionless gameplay presets for a generic road tyre.
// Dry longitudinal, lateral, rolling, roughness, loose, soft, wet longitudinal, wet rolling.
function profile(material,grip,side,rolling,roughness,loose,softness,wetGrip,wetRolling){
  return Object.freeze({material,grip,side,rolling,roughness,loose,softness,wetGrip,wetRolling})
}
export const roadSurfaces=Object.freeze({
  asphalt: profile('asphalt', 1.00,.98,.013,.08,0,0,.72,.016),
  concrete:profile('concrete', .96,.94,.014,.12,0,0,.68,.017),
  cobble:  profile('cobble',   .82,.78,.024,.72,.03,0,.46,.028),
  paint:   profile('paint',    .87,.84,.014,.04,0,0,.42,.017),
  steel:   profile('steel',    .74,.70,.015,.05,0,0,.32,.017),
  gravel:  profile('gravel',   .69,.54,.041,.75,.86,.20,.57,.055),
  dirt:    profile('dirt',     .72,.62,.034,.51,.44,.32,.43,.075),
  grass:   profile('grass',    .55,.45,.048,.42,.24,.41,.29,.085),
  leaves:  profile('leaves',   .50,.42,.032,.24,.68,.16,.22,.043),
  sand:    profile('sand',     .43,.33,.125,.36,.95,.81,.39,.148),
  mud:     profile('mud',      .36,.27,.112,.62,.72,.89,.23,.175),
  snow:    profile('snow',     .30,.25,.066,.26,.54,.66,.20,.087),
  ice:     profile('ice',      .12,.09,.009,.03,0,0,.06,.010)
});

function number(v){
  if(!Number.isFinite(v))throw RangeError('Expected a finite surface value');
  return v
}
function positive(v){
  if(number(v)<=0)throw RangeError('Expected a positive surface dimension');
  return v
}
function lookup(name){
  if(typeof name!=='string'||!Object.prototype.hasOwnProperty.call(roadSurfaces,name))
    throw RangeError('Unknown road material');
  return roadSurfaces[name]
}
function fill(out,p,wet,water){
  // A shallow film wets the surface smoothly. Speed-dependent effects belong to the wheel.
  wet=Math.max(wet,Math.min(1,water*500));
  out.material=p.material;out.wetness=wet;out.water=water;
  const grip=lerp(p.grip,p.wetGrip,wet);
  out.grip=grip;out.side=p.side*(grip/p.grip)*(1-.04*wet);
  out.rolling=lerp(p.rolling,p.wetRolling,wet);
  out.roughness=p.roughness;out.loose=p.loose;
  out.softness=p.softness+.7*wet*p.softness*(1-p.softness);
  return out
}
export function roadContact(material='asphalt',wetness=0,out={},water=0){
  return fill(out,lookup(material),clamp(number(wetness)),Math.max(0,number(water)))
}

function blend(out,p,q,at){
  const w=at.w;
  out.material=w>=.5?q.material:p.material;
  out.grip=lerp(p.grip,q.grip,w);out.side=lerp(p.side,q.side,w);
  out.rolling=lerp(p.rolling,q.rolling,w);out.roughness=lerp(p.roughness,q.roughness,w);
  out.loose=lerp(p.loose,q.loose,w);out.softness=lerp(p.softness,q.softness,w);
  out.wetGrip=lerp(p.wetGrip,q.wetGrip,w);out.wetRolling=lerp(p.wetRolling,q.wetRolling,w);
  return out
}

function tuple(value,n){
  if(!Array.isArray(value)||value.length!==n)throw TypeError('Invalid surface coordinates');
  for(let i=0;i<n;i++)number(value[i]);
  return value
}
function grid({columns,rows,origin=[0,0],step=1,heights}){
  if(!Number.isSafeInteger(columns)||!Number.isSafeInteger(rows)||columns<2||rows<2||
    !(Array.isArray(heights)||heights instanceof Float32Array||heights instanceof Float64Array)||
    heights.length!==columns*rows)throw RangeError('Height grid dimensions do not match samples');
  const [x,z]=tuple(origin,2),data=new Float32Array(heights.length);
  for(let i=0;i<heights.length;i++)number(data[i]=number(heights[i]));
  return {x,z,columns,rows,data,scale:number(1/positive(step))}
}
function zone({rect,circle,path,width,material,wetness,water,lift=0,feather=.45,crown=0,ruts}){
  if(+(rect!==undefined)+(circle!==undefined)+(path!==undefined)!==1)
    throw TypeError('Expected one rect, circle or path per road zone');
  let x0,z0,x1,z1,r=0,segments=null,offset=0,scale=0,depth=0;
  if(rect!==undefined){
    [x0,z0,x1,z1]=tuple(rect,4);
    feather=Math.min(positive(feather),positive(x1-x0)*.5,positive(z1-z0)*.5)
  }else if(circle!==undefined){
    const [x,z,radius]=tuple(circle,3);
    r=positive(radius);x0=x-r;z0=z-r;x1=x+r;z1=z+r
  }else{
    if(!Array.isArray(path)||path.length<2)throw RangeError('Expected two or more road points');
    r=positive(width)*.5;
    segments=new Float64Array(5*(path.length-1));
    let [a,b]=tuple(path[0],2);
    x0=x1=a;z0=z1=b;
    for(let i=1,j=0;i<path.length;i++){
      const [x,z]=tuple(path[i],2),u=x-a,v=z-b;
      segments[j++]=a;segments[j++]=b;segments[j++]=u;segments[j++]=v;
      segments[j++]=number(1/positive(u*u+v*v));
      x0=Math.min(x0,x);z0=Math.min(z0,z);x1=Math.max(x1,x);z1=Math.max(z1,z);
      a=x;b=z
    }
    x0-=r;z0-=r;x1+=r;z1+=r;
    if(ruts!==undefined){
      offset=positive(ruts.spacing)*.5;scale=number(2/positive(ruts.width));depth=positive(ruts.depth);
      if(ruts.width>ruts.spacing||ruts.spacing+ruts.width>width)
        throw RangeError('Road ruts must fit inside the path without overlap')
    }
  }
  if(!segments&&(ruts!==undefined||crown!==0))throw TypeError('Crown and ruts require a road path');
  if(r)feather=Math.min(positive(feather),r);
  return {x0,z0,x1,z1,r,segments,offset,scale,depth,edge:number(1/feather),
    p:material===undefined?null:lookup(material),wet:wetness===undefined?null:clamp(number(wetness)),
    water:water===undefined?null:Math.max(0,number(water)),lift:number(lift),crown:number(crown)}
}

// Tensor-product Catmull-Rom with reflected ends. Adjacent cells share
// slopes, and the outward derivative vanishes where the grid clamps.
function cubic(a,b,c,d,t){
  return b+.5*t*(c-a+t*(2*a-5*b+4*c-d+t*(3*(b-c)+d-a)))
}
function slope(a,b,c,d,t){
  return .5*(c-a+t*(2*(2*a-5*b+4*c-d)+3*t*(3*(b-c)+d-a)))
}
function heightfield(g,at,out){
  const x=at.x,z=at.z;
  const n=g.columns,m=g.rows,v=g.data;
  const u=clamp((x-g.x)*g.scale,0,n-1),w=clamp((z-g.z)*g.scale,0,m-1);
  const i=Math.min(n-2,Math.floor(u)),j=Math.min(m-2,Math.floor(w)),s=u-i,t=w-j;
  const a=i?i-1:1,b=i,c=i+1,d=i+2<n?i+2:i;
  // Shift through four rows without allocating row vectors.
  let y0=0,y1=0,y2=0,y3=0,d0=0,d1=0,d2=0,d3=0;
  for(let row=j-1;row<=j+2;row++){
    const k=(row<0?1:row>=m?m-2:row)*n;
    const p=v[k+a],q=v[k+b],r=v[k+c],h=v[k+d];
    y0=y1;y1=y2;y2=y3;y3=cubic(p,q,r,h,s);
    d0=d1;d1=d2;d2=d3;d3=slope(p,q,r,h,s)
  }
  out.height+=cubic(y0,y1,y2,y3,t);
  out.dz+=slope(y0,y1,y2,y3,t)*g.scale;
  out.dx+=cubic(d0,d1,d2,d3,t)*g.scale
}

// Apply relief and its analytic gradient in the same pass as the contact
// weight. Rectangles use a product of ramps so the corner has no hard seam.
function coverage(q,at,out){
  const x=at.x,z=at.z;
  at.w=0;
  if(!q.r){
    const u=Math.min(1,Math.min(x-q.x0,q.x1-x)*q.edge),v=Math.min(1,Math.min(z-q.z0,q.z1-z)*q.edge);
    const a=u*u*(3-2*u),b=v*v*(3-2*v);
    if(q.lift){
      out.height+=q.lift*a*b;
      out.dx+=q.lift*b*6*u*(1-u)*q.edge*(x-q.x0<q.x1-x?1:-1);
      out.dz+=q.lift*a*6*v*(1-v)*q.edge*(z-q.z0<q.z1-z?1:-1)
    }
    at.w=a*b;return
  }
  let nx=x-q.x0-q.r,nz=z-q.z0-q.r;
  const s=q.segments;
  if(s){
    let best=q.r*q.r;
    for(let i=0;i<s.length;i+=5){
      const a=x-s[i],b=z-s[i+1],u=s[i+2],v=s[i+3];
      const t=clamp((a*u+b*v)*s[i+4]),dx=a-u*t,dz=b-v*t,d2=dx*dx+dz*dz;
      if(d2<best){best=d2;nx=dx;nz=dz}
    }
    if(best>=q.r*q.r)return
  }
  const d=Math.sqrt(nx*nx+nz*nz);
  if(d>=q.r)return;
  const t=Math.min(1,(q.r-d)*q.edge),w=t*t*(3-2*t);
  at.w=w;
  if(!q.lift&&!q.crown&&!q.depth)return;
  let h=q.lift,gradient=0;
  if(q.crown){
    const a=d/q.r,b=1-a*a;
    h+=q.crown*b*b;gradient-=4*q.crown*a*b/q.r
  }
  if(q.depth){
    const a=(d-q.offset)*q.scale,b=1-a*a;
    if(b>0){h-=q.depth*b*b;gradient+=4*q.depth*a*b*q.scale}
  }
  out.height+=h*w;
  if(d>0){
    const k=(gradient*w-h*6*t*(1-t)*q.edge)/d;
    out.dx+=nx*k;out.dz+=nz*k
  }
}

export class RoadSurface {
  constructor({material='asphalt',wetness=0,water=0,height=0,slope=[0,0],grid:field,zones=[]}={}){
    this._base=lookup(material);
    this.wetness=wetness;this._water=Math.max(0,number(water));
    this._height=number(height);
    [this._dx,this._dz]=tuple(slope,2);
    this._grid=field===undefined?null:grid(field);
    if(!Array.isArray(zones))throw TypeError('Expected road zones');
    this._zones=Array.from(zones,zone);
    this._mix={...this._base};
    // Reuse positions and weights across queries, including the grid and zone helpers.
    this._point={x:0,z:0,w:0}
  }
  get wetness(){return this._wet}
  set wetness(value){this._wet=clamp(number(value))}
  sample(x,z,out={}){
    const at=this._point;
    at.x=number(x);at.z=number(z);
    out.height=this._height+this._dx*x+this._dz*z;
    out.dx=this._dx;out.dz=this._dz;
    if(this._grid)heightfield(this._grid,at,out);
    let p=this._base,wet=this._wet,water=this._water;
    const zones=this._zones;
    for(let i=0;i<zones.length;i++){
      const q=zones[i];
      if(x<=q.x0||x>=q.x1||z<=q.z0||z>=q.z1)continue;
      coverage(q,at,out);
      const w=at.w;
      if(!w)continue;
      if(q.p&&p!==q.p)p=w===1?q.p:blend(this._mix,p,q.p,at);
      if(q.wet!==null)wet=lerp(wet,q.wet,w);
      if(q.water!==null)water=lerp(water,q.water,w)
    }
    return fill(out,p,wet,water)
  }
}
