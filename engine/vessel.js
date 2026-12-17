import {
  BufferGeometry,DoubleSide,DynamicDrawUsage,Float32BufferAttribute,Mesh,Sphere,Vector3,Vector4
} from 'three';
import {outputGLSL} from './lighting.js';
import {GlassVolume} from './refract.js';

const bounded=(n,a,b)=>Number.isFinite(n)&&n>=a&&n<=b;
const validFill=(height,index,radius,inner,cut)=>bounded(index,1,3)&&
  (height===null||bounded(height,-inner+.002*radius,cut-.002*radius));
const air=0,glass=1,liquid=2;
const names=['air','glass','liquid'],faces=['outer','inner','rim','surface'];

// A real open mesh keeps the cavity visible from above with ordinary depth.
// Duplicate seams to give the four interfaces constant part identifiers.
function shellGeometry(radius,inner,cut,level,segments){
  const pos=[],norm=[],uv=[],part=[],tri=[];
  const point=(x,y,z,nx,ny,nz,u,v,id)=>{
    pos.push(x,y,z);norm.push(nx,ny,nz);uv.push(u,v);part.push(id)
  };
  function join(offset,reverse,pole){
    const row=segments+1;
    for(let i=0;i<segments;i++){
      const a=offset+i,b=a+1,c=a+row,d=c+1;
      if(reverse){
        if(!pole)tri.push(a,c,b);
        tri.push(b,c,d)
      }else{
        if(!pole)tri.push(a,b,c);
        tri.push(b,d,c)
      }
    }
  }
  function sphere(r,id){
    const angle=Math.acos(-cut/r),rows=Math.max(8,Math.ceil(segments*angle/(2*Math.PI)));
    const side=id?-1:1;
    for(let j=0;j<=rows;j++){
      const a=angle*j/rows,y=-Math.cos(a),r0=Math.sin(a),start=part.length;
      for(let i=0;i<=segments;i++){
        const f=2*Math.PI*i/segments,x=Math.sin(f)*r0,z=Math.cos(f)*r0;
        point(x*r,y*r,z*r,x*side,y*side,z*side,i/segments,j/rows,id)
      }
      if(j<rows)join(start,!!id,j===0)
    }
  }
  function ring(y,inside,outside,id){
    const start=part.length;
    for(const r of [inside,outside])for(let i=0;i<=segments;i++){
      const angle=2*Math.PI*i/segments,x=Math.sin(angle)*r,z=Math.cos(angle)*r;
      point(x,y,z,0,1,0,.5+.5*x/radius,.5+.5*z/radius,id)
    }
    join(start,true,inside===0)
  }
  const span=(r,h)=>Math.sqrt(Math.max(0,r*r-h*h));
  sphere(radius,0);sphere(inner,1);
  ring(cut,span(inner,cut),span(radius,cut),2);
  const shellCount=tri.length;
  ring(level??0,0,span(inner,level??0),3);
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(pos,3).setUsage(DynamicDrawUsage));
  g.setAttribute('normal',new Float32BufferAttribute(norm,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2).setUsage(DynamicDrawUsage));
  g.setAttribute('bowlPart',new Float32BufferAttribute(part,1));
  g.setIndex(tri);g.setDrawRange(0,level===null?shellCount:tri.length);
  g.boundingSphere=new Sphere(new Vector3(),radius);
  return g
}

// Keep a disk at the end of the two buffers. Level changes touch only
// these vertices and never reallocate a target, mesh or index buffer.
function moveSurface(g,segments,radius,inner,y){
  g.setDrawRange(0,g.index.count-(y===null?segments*3:0));
  if(y===null)return;
  const r=Math.sqrt(inner*inner-y*y),row=segments+1;
  const {position,uv}=g.attributes,offset=position.count-2*row;
  for(let i=0;i<row;i++){
    const angle=2*Math.PI*i/segments,x=Math.sin(angle)*r,z=Math.cos(angle)*r;
    position.setXYZ(offset+i,0,y,0);
    position.setXYZ(offset+row+i,x,y,z);
    uv.setXY(offset+row+i,.5+.5*x/radius,.5+.5*z/radius)
  }
  position.clearUpdateRanges();position.addUpdateRange(offset*3,row*6);position.needsUpdate=true;
  uv.clearUpdateRanges();uv.addUpdateRange((offset+row)*2,row*2);uv.needsUpdate=true
}

function phaseAt(q,b){
  const s=q.lengthSq();
  if(q.y>b.y||s>=1)return air;
  if(s>=b.x*b.x)return glass;
  return q.y<b.z?liquid:air
}
function adjacent(id,q,b){
  return id===1&&q.y<b.z?liquid:air
}
function boundary(b,point,ray,m,transpose){
  const q=point.clone().applyMatrix4(m),e=m.elements;
  const v=new Vector3(e[0]*ray.x+e[4]*ray.y+e[8]*ray.z,e[1]*ray.x+e[5]*ray.y+e[9]*ray.z,
    e[2]*ray.x+e[6]*ray.y+e[10]*ray.z);
  const a=v.lengthSq(),d=q.dot(v),s=q.lengthSq(),eps=1e-8/Math.sqrt(a);
  let length=Infinity,id=-1;
  for(let i=0;i<2;i++){
    const r=i===0?1:b.x,k=d*d-a*(s-r*r);
    if(k<=0)continue;
    const root=Math.sqrt(k);
    for(const t of [(-d-root)/a,(-d+root)/a]){
      if(t>eps&&t<length&&q.y+t*v.y<=b.y+1e-9){length=t;id=i}
    }
  }
  if(Math.abs(v.y)>1e-12){
    for(let i=2;i<4;i++){
      if(i===3&&b.z<=-1)continue;
      const t=((i===2?b.y:b.z)-q.y)/v.y;
      if(t<=eps||t>=length)continue;
      const r2=q.clone().addScaledVector(v,t).lengthSq();
      if(i===2?r2<=1+1e-9&&r2>=b.x*b.x-1e-9:r2<=b.x*b.x+1e-9){length=t;id=i}
    }
  }
  if(id<0)return null;
  q.addScaledVector(v,length);
  const n=id>=2?new Vector3(0,1,0):q.clone().multiplyScalar(id?-1:1);
  n.transformDirection(transpose);
  const outside=adjacent(id,q,b),inside=id===3?liquid:glass;
  const front=ray.dot(n)<0;
  if(!front)n.negate();
  return {length,id,n,from:front?outside:inside,to:front?inside:outside}
}

function traceBowl(c,origin,ray,m,transpose,transmit){
  const b=c._profile,initial=phaseAt(origin.clone().applyMatrix4(m),b);
  const p=origin.clone(),entry=p.clone(),interfaces=[],index=[1,c.ior,c.fillIor];
  let distance=0,liquidDistance=0,bounces=0,transmission=1,state=initial;
  function result(through){
    const a=c.absorption,l=c.fillAbsorption;
    const weight=new Vector3(
      Math.exp(-distance*a.x-liquidDistance*l.x),
      Math.exp(-distance*a.y-liquidDistance*l.y),
      Math.exp(-distance*a.z-liquidDistance*l.z)
    ).multiplyScalar(through?transmission:0);
    return {entry,exit:p,direction:through?ray:null,inside:initial!==air,bounces,distance,liquidDistance,
      interfaces,transmission:weight}
  }
  for(let i=0;i<6+2*c.internalBounces;i++){
    const hit=boundary(b,p,ray,m,transpose);
    if(!hit)return interfaces.length?result(state===air):null;
    p.addScaledVector(ray,hit.length);
    if(i===0&&initial===air)entry.copy(p);
    if(state===glass)distance+=hit.length;
    else if(state===liquid)liquidDistance+=hit.length;
    const t=transmit(ray,hit.n,index[state]/index[hit.to]);
    interfaces.push({point:p.clone(),face:faces[hit.id],from:names[state],neighbor:names[hit.to],reflected:t===0});
    if(t>0){state=hit.to;transmission*=t}
    else{
      if(bounces>=c.internalBounces)return result(false);
      ray.reflect(hit.n);bounces++
    }
  }
  return result(false)
}

const vertex=`
attribute float bowlPart;
varying float bowlID;
varying vec3 glassWorld;
uniform float glassReady;
void main(){
  vec4 p=modelMatrix*vec4(position,1.);
  bowlID=bowlPart;
  glassWorld=p.xyz;
  gl_Position=projectionMatrix*viewMatrix*p;
  if(glassReady>.5)gl_Position.z=max(gl_Position.z,-gl_Position.w);
}
`;

// profile = inner radius, rim height, fill height, fill index, all lengths
// normalized by the outer radius. State 0 is air, 1 glass and 2 liquid.
const header=`
varying float bowlID;
uniform vec4 bowlProfile;
uniform vec3 bowlExtinction;
bool enclosed(vec3 x){
  return x.y<=bowlProfile.y+.0001&&dot(x,x)<=bowlProfile.x*bowlProfile.x+.0001;
}
int bowlState(vec3 x){
  float r=dot(x,x);
  if(x.y>bowlProfile.y||r>=1.)return 0;
  if(r>=bowlProfile.x*bowlProfile.x)return 1;
  return x.y<bowlProfile.z?2:0;
}
float bowlIndex(int m){return m==0?1.:(m==1?glassOpts.x:bowlProfile.w);}
vec3 bowlFilter(int m,float t){
  return m==0?vec3(1.):exp(-t*(m==1?glassAbsorb:bowlExtinction));
}
int bowlOutside(int id,float y){return id==1&&y<bowlProfile.z?2:0;}
int bowlInside(int id){return id==3?2:1;}
vec3 bowlNormal(int id,vec3 x,vec3 ray){
  vec3 n=id==0?x:(id==1?-x:vec3(0.,1.,0.));
  n=normalize(n*mat3(glassLocal));
  return dot(ray,n)<0.?n:-n;
}
vec2 bowlNext(vec3 p,vec3 ray){
  vec3 x=(glassLocal*vec4(p,1.)).xyz,v=mat3(glassLocal)*ray;
  float a=dot(v,v),d=dot(x,v),s=dot(x,x),eps=.00004*inversesqrt(a);
  float limit=1.e18;
  int id=-1;
  for(int i=0;i<2;i++){
    float r=i==0?1.:bowlProfile.x,k=d*d-a*(s-r*r);
    if(k>0.){
      float g=sqrt(k);
      vec2 t=(vec2(-g,g)-d)/a;
      if(t.x>eps&&t.x<limit&&x.y+t.x*v.y<=bowlProfile.y+.000005){limit=t.x;id=i;}
      if(t.y>eps&&t.y<limit&&x.y+t.y*v.y<=bowlProfile.y+.000005){limit=t.y;id=i;}
    }
  }
  if(abs(v.y)>1.e-10){
    float r=bowlProfile.x*bowlProfile.x;
    float t=(bowlProfile.y-x.y)/v.y;
    if(t>eps&&t<limit){
      vec3 q=x+v*t;
      float q2=dot(q,q);
      if(q2>=r-.000005&&q2<=1.000005){limit=t;id=2;}
    }
    t=(bowlProfile.z-x.y)/v.y;
    if(bowlProfile.z>-1.&&t>eps&&t<limit){
      vec3 q=x+v*t;
      if(dot(q,q)<=r+.000005){limit=t;id=3;}
    }
  }
  return vec2(limit,float(id));
}
`;
function path(c){
  const limit=6+2*c.internalBounces;
  return `
void main(){
  vec3 eye=(glassLocal*vec4(cameraPosition,1.)).xyz;
  vec3 p=glassWorld,ray=normalize(p-cameraPosition);
  vec3 x=(glassLocal*vec4(p,1.)).xyz;
  int id=int(bowlID+.5),state=bowlState(eye);
  if(id<2){
    vec3 v=mat3(glassLocal)*ray;
    float a=dot(v,v),b=dot(x,v),r=id==0?1.:bowlProfile.x;
    float t=((b<0.?-1.:1.)*sqrt(max(0.,b*b-a*(dot(x,x)-r*r)))-b)/a;
    x+=t*v;p+=t*ray;
  }
  if((gl_FrontFacing?bowlOutside(id,x.y):bowlInside(id))!=state)discard;
  float front=(glassVP*vec4(p,1.)).w;
  vec3 sum=vec3(0.),weight=bowlFilter(state,length(p-cameraPosition));
  int bounces=0;
  for(int walk=0;walk<${limit};walk++){
    vec3 n=bowlNormal(id,x,ray);
    int target=state==bowlInside(id)?bowlOutside(id,x.y):bowlInside(id);
    vec3 bent=ray;
    float f=splitGlass(ray,n,bowlIndex(state)/bowlIndex(target),bent);
    if(f<1.){
      vec3 reflected=reflect(ray,n);
      sum+=weight*f*roomGlass(p,reflected);
      ${c.panel?'if(walk==0&&lampPower>0.)sum+=weight*panelResponse(p,n,reflected,vec3(f),vec3(0.),glassOpts.y,0.)*saltExposure;':''}
      weight*=1.-f;state=target;
    }else{
      if(bounces>=${c.internalBounces}){sum+=weight*roomGlass(p,bent);break;}
      bounces++;
    }
    ray=bent;
    vec2 hit=bowlNext(p,ray);
    if(hit.y<0.||walk==${limit-1}){
      float traveled=0.;
      vec4 view=vec4(0.);
      if(hit.y<0.&&state==0)view=castGlass(p,ray,glassOpts.z,false,front,traveled);
      vec3 color=view.rgb;
      if(view.a<.9999)color=mix(roomGlass(p,ray),color,view.a);
      sum+=weight*color;
      break;
    }
    ${c.interior?`
    if(state!=1){
      float traveled=0.;
      vec4 item=castGlass(p,ray,hit.x,true,front,traveled);
      if(item.a>0.){
        sum+=weight*bowlFilter(state,traveled)*item.rgb*item.a;
        if(item.a>.9999)break;
        weight*=1.-item.a;
      }
    }`:''}
    weight*=bowlFilter(state,hit.x);
    p+=ray*hit.x;x=(glassLocal*vec4(p,1.)).xyz;
    id=int(hit.y+.5);
  }
  gl_FragColor=vec4(max(vec3(0.),sum),1.);
  `+outputGLSL+`
}
`
}

// The generated mesh and fallback material belong to this controller.
// Supply application-owned lights, probes and external contents separately.
export class GlassBowl extends GlassVolume{
  constructor(light,{
    radius=1,thickness=.075*radius,cut=0,segments=96,fillHeight=null,
    fillIor=1.333,fillAbsorption=[.13,.052,.026],...options
  }={}){
    const inner=radius-thickness;
    if(!bounded(radius,1e-4,1e5)||!bounded(thickness,.004*radius,.45*radius)||
      !bounded(cut,-.97*inner,.97*inner)||!Number.isInteger(segments)||!bounded(segments,24,256)||
      !validFill(fillHeight,fillIor,radius,inner,cut)||!Array.isArray(fillAbsorption)||fillAbsorption.length!==3||
      ![...fillAbsorption].every(x=>bounded(x,0,1e6)))throw RangeError('Bad vessel dimensions or medium');
    if(options.shape!==undefined||options.contents!=null||options.contentSize!==undefined)
      throw TypeError('An open bowl uses ordinary scene objects in its cavity');
    const profile=new Vector4(inner/radius,cut/radius,fillHeight===null?-2:fillHeight/radius,fillIor);
    const extinction=new Vector3(...fillAbsorption);
    const original=light.glass({side:DoubleSide,ior:options.ior,reflector:options.probe,opacity:.055});
    const geometry=shellGeometry(radius,inner,cut,fillHeight,segments);
    const mesh=new Mesh(geometry,original);mesh.name='Salt open bowl';
    try{
      super(light,mesh,options,{
        shape:'bowl',sphere:new Sphere(new Vector3(),radius),planes:null,vertex,header,path,trace:traceBowl,
        uniforms:{bowlProfile:{value:profile},bowlExtinction:{value:extinction}}
      })
    }catch(error){geometry.dispose();original.dispose();throw error}
    this._profile=profile;this._geometry=geometry;
    this.radius=radius;this.cut=cut;this.thickness=thickness;this.segments=segments;
    this.fillHeight=fillHeight;this.fillIor=fillIor;this.fillAbsorption=extinction
  }
  setFill(height,index=this.fillIor){
    if(this.closed)throw Error('Glass disposed');
    const inner=this.radius-this.thickness;
    if(!validFill(height,index,this.radius,inner,this.cut))throw RangeError('Bad vessel fill');
    if(height!==this.fillHeight)moveSurface(this._geometry,this.segments,this.radius,inner,height);
    this.fillHeight=height;this.fillIor=index;
    this._profile.z=height===null?-2:height/this.radius;
    this._profile.w=index;
    return this
  }
  dispose(){
    if(this.closed)return;
    super.dispose();this.mesh.removeFromParent();this._geometry.dispose();this.original.dispose()
  }
}

export function createGlassBowl(light,options){return new GlassBowl(light,options)}
