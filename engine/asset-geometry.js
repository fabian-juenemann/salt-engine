import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, CircleGeometry, CylinderGeometry,
  Float32BufferAttribute, PlaneGeometry, Quaternion, RingGeometry, ShapeUtils,
  TorusGeometry, TubeGeometry, Vector2, Vector3
} from 'three';

const minSize=1e-5, maxSize=100000;
const error=(field,reason)=>{throw new RangeError('makeGeometry: '+field+' '+reason)};

function number(value,field,min=minSize,max=maxSize){
  if(!Number.isFinite(value)||value<min||value>max)error(field,'must be a finite number in ['+min+', '+max+']');
  return value
}
const positiveOrZero=(v,key)=>v===0?0:number(v,key);

function tuple(input,key,n,dimensions=false){
  if(!Array.isArray(input)||input.length!==n)error(key,'must contain exactly '+n+' numbers');
  return Array.from({length:n},(_,i)=>number(input[i],key+'['+i+']',dimensions?minSize:-maxSize))
}

function points(input,key,n,min){
  if(!Array.isArray(input)||input.length<min||input.length>256)error(key,'must contain '+min+' to 256 points');
  return Array.from({length:input.length},(_,i)=>tuple(input[i],key+'['+i+']',n))
}

function count(input,key,fallback,detail,min=3,max=256){
  const n=input===undefined?fallback:input;
  if(!Number.isInteger(n)||n<min||n>max)error(key,'must be an integer in ['+min+', '+max+']');
  return Math.max(min,Math.round(n*detail))
}

// Check the actual grid size before allocating any mesh, even for scaled defaults.
function budget(vertices,triangles){
  if(vertices>65535||triangles>100000)
    error('segments','exceed the per-part limit of 65535 vertices or 100000 triangles. Lower detail or segment counts.')
}
function grid(columns,rows,faces=1){
  budget((columns+1)*(rows+1)*faces,2*columns*rows*faces)
}

function buffers(positions,normals,uv,indices){
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(positions,3));
  g.setAttribute('normal',new Float32BufferAttribute(normals,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  return g
}

// Each face owns its UV chart. Match border vertices exactly by projecting
// integer grid steps onto the corner sphere. The central strip remains flat.
function box(size,bevel,segments,detail){
  const [w,h,d]=size;
  if(bevel>=Math.min(w,h,d)/2)error('bevel','must be smaller than half the shortest size');
  const k=bevel?count(segments,'segments',2,detail,1,32):0;
  const n=k?2*k+1:count(segments,'segments',1,segments===undefined?1:detail,1,64);
  grid(n,n,6);
  const g=new BoxGeometry(1,1,1,n,n,n);
  if(!bevel)return g.scale(w,h,d);
  const {position,normal,uv}=g.attributes;
  const slope=x=>Math.round((Math.abs(x)*n-1)/2)/k;
  const component=x=>Math.sign(x)*slope(2*x);
  function arc(u,length){
    const t=2*u-1, flat=length-2*bevel;
    return .5+Math.sign(t)*(.5*flat+bevel*Math.atan(slope(t)))/(flat+bevel*Math.PI/2)
  }
  const v=new Vector3();
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    v.set(component(x),component(y),component(z)).normalize();
    uv.setXY(i,arc(uv.getX(i),normal.getX(i)?d:w),arc(uv.getY(i),normal.getY(i)?d:h));
    normal.setXYZ(i,v.x,v.y,v.z);
    position.setXYZ(i,Math.sign(x)*(w/2-bevel)+bevel*v.x,
      Math.sign(y)*(h/2-bevel)+bevel*v.y,Math.sign(z)*(d/2-bevel)+bevel*v.z)
  }
  return g
}

// Rotate a meridian around +Y. V measures profile distance, including any
// horizontal lip. Split the rings at hard corners instead of rounding a cap.
function revolve(profile,n,analytic){
  const last=profile.length-1,edges=[],distance=[0],rings=[],splits=new Set();
  for(let i=0;i<=last;i++){
    const r=analytic?profile[i][0]:positiveOrZero(profile[i][0],'profile['+i+'][0]');
    if(!r&&i&&i<last)error('profile['+i+'][0]','can be zero only at the ends');
    if(!i)continue;
    const dx=r-profile[i-1][0],dy=profile[i][1]-profile[i-1][1],len=Math.hypot(dx,dy);
    if(!analytic&&len<minSize)error('profile['+i+']','must differ from its predecessor');
    distance.push(distance[i-1]+len);
    edges.push(new Vector2(dy/len,-dx/len))
  }
  if(!profile[0][0]&&!profile[last][0]&&last===1)error('profile','needs a positive radius');
  let seam;
  if(!analytic){
    const path=profile.map(p=>new Vector2(...p)),closed=path[0].equals(path[last]);
    if(closed){
      path.pop();
      const cosine=edges[0].dot(edges.at(-1));
      if(cosine<-.999999)error('profile','cannot double back at the seam');
      if(cosine>=.5)seam=edges[0].clone().add(edges.at(-1)).normalize()
    }
    checkIntersections(path,'profile',closed)
  }
  for(let i=1;i<last;i++){
    if(analytic)continue;
    const cosine=edges[i-1].dot(edges[i]);
    if(cosine<-.999999)error('profile['+i+']','cannot double back');
    if(cosine<.5)splits.add(i)
  }
  budget((n+1)*(profile.length+splits.size),n*(2*last-Number(!profile[0][0])-Number(!profile[last][0])));
  const pos=[],norm=[],uv=[],idx=[];
  function ring(i,normal){
    const [r,y]=profile[i],start=pos.length/3;
    for(let j=0;j<=n;j++){
      const angle=(j%n)*Math.PI*2/n,s=Math.sin(angle),c=Math.cos(angle);
      pos.push(r*s,y,r*c);
      norm.push(normal.x*s,normal.y,normal.x*c);
      const offset=r?0:i===0?-.5:.5;
      uv.push(Math.max(0,Math.min(1,(j+offset)/n)),distance[i]/distance[last])
    }
    return start
  }
  for(let i=0;i<=last;i++){
    const prev=edges[i-1],next=edges[i];
    if(splits.has(i))rings.push([ring(i,prev),ring(i,next)]);
    else {
      const normal=analytic?.[i]??(prev&&next?prev.clone().add(next).normalize():seam??prev??next);
      const base=ring(i,normal);
      rings.push([base,base])
    }
    if(i)for(let j=0;j<n;j++){
      const a=rings[i-1][1]+j,b=rings[i][0]+j;
      if(profile[i-1][0])idx.push(a,a+1,b);
      if(profile[i][0])idx.push(a+1,b+1,b)
    }
  }
  return buffers(pos,norm,uv,idx)
}

function capsule(radius,length,n){
  const profile=[],normals=[],q=Math.max(2,Math.round(n/4));
  for(const side of [-1,1])for(let i=0;i<=q;i++){
    if(side===1&&!i&&!length)continue;
    const angle=Math.PI/2*(i/q+(side===1?0:-1));
    const r=Math.abs(angle)===Math.PI/2?0:Math.cos(angle),y=Math.sin(angle);
    profile.push([r*radius,side*length/2+y*radius]);
    normals.push(new Vector2(r,y))
  }
  return revolve(profile,n,normals)
}

function cross(a,b,c){
  return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
}
function intersects(a,b,c,d){
  if(Math.max(a.x,b.x)<Math.min(c.x,d.x)||Math.max(a.y,b.y)<Math.min(c.y,d.y)||
     Math.max(c.x,d.x)<Math.min(a.x,b.x)||Math.max(c.y,d.y)<Math.min(a.y,b.y))return false;
  return cross(a,b,c)*cross(a,b,d)<=0&&cross(c,d,a)*cross(c,d,b)<=0
}
function checkIntersections(poly,key,closed=true){
  const n=poly.length,edges=closed?n:n-1;
  for(let i=0;i<edges;i++){
    const a=poly[i],b=poly[(i+1)%n];
    for(let j=i+2;j<edges;j++){
      if(closed&&!i&&j===n-1)continue;
      if(intersects(a,b,poly[j],poly[(j+1)%n]))error(key,'has intersecting edges at '+i+' and '+j)
    }
  }
}

// Keep the authored footprint and depth. Round the two rim transitions
// inward, using the offset polygon as the cap and a separate perimeter chart.
function extrude(outline,depth,bevel,segments,detail){
  const poly=outline.map(p=>new Vector2(...p));
  if(poly[0].equals(poly.at(-1)))poly.pop();
  const n=poly.length;
  if(n<3)error('outline','requires at least three distinct corners');
  if(bevel>=depth/2)error('bevel','must be smaller than half the depth');
  const q=count(segments,'segments',2,detail,1,32)*Number(!!bevel);
  budget(n*(6+4*q),2*(n-2)+2*n*(2*q+1));
  checkIntersections(poly,'outline');
  if(ShapeUtils.isClockWise(poly))poly.reverse();
  const edges=[],distance=[0];
  const lo=poly[0].clone(),hi=lo.clone();
  for(let i=0;i<n;i++){
    const a=poly[i],b=poly[(i+1)%n],len=a.distanceTo(b);
    if(len<minSize)error('outline','has coincident or too close corners');
    edges.push(new Vector2((b.y-a.y)/len,(a.x-b.x)/len));
    distance.push(distance[i]+len);
    lo.min(a);hi.max(a)
  }
  const inset=poly.map((p,i)=>{
    const a=edges[(i+n-1)%n],b=edges[i],dot=a.dot(b);
    if(Math.abs(dot)>1-1e-12)error('outline','has collinear edges. Remove redundant corners.');
    return p.clone().addScaledVector(a.clone().add(b),-bevel/(1+dot))
  });
  if(bevel){
    for(let i=0;i<n;i++){
      const delta=inset[(i+1)%n].clone().sub(inset[i]);
      if(delta.y*edges[i].x-delta.x*edges[i].y<minSize)
        error('bevel','collapses an outline edge. Reduce bevel.')
    }
    checkIntersections(inset,'bevel')
  }
  const triangles=ShapeUtils.triangulateShape(inset,[]);
  if(triangles.length!==n-2)error('outline','cannot be triangulated. Check corners and bevel.');
  const pos=[],norm=[],uv=[],idx=[];
  for(const sign of [-1,1])for(const p of inset){
    pos.push(p.x,p.y,sign*depth/2);
    norm.push(0,0,sign);
    const u=(p.x-lo.x)/(hi.x-lo.x);
    uv.push(sign<0?1-u:u,(p.y-lo.y)/(hi.y-lo.y))
  }
  for(const [a,b,c] of triangles)idx.push(c,b,a,a+n,b+n,c+n);

  const extent=depth+(Math.PI-2)*bevel;
  for(let i=0;i<n;i++){
    const edge=edges[i];
    let prev=-1;
    for(const sign of [-1,1])for(let j=0;j<=q;j++){
      const angle=q?Math.PI/2*(sign<0?1-j/q:j/q):0;
      const s=Math.sin(angle),c=Math.cos(angle);
      const z=sign*(depth/2-bevel+bevel*s);
      const v=bevel*(Math.PI/2-angle)/extent;
      const start=pos.length/3;
      for(const k of [i,i+1]){
        const p=poly[k%n],b=inset[k%n];
        pos.push(b.x+(p.x-b.x)*c,b.y+(p.y-b.y)*c,z);
        norm.push(edge.x*c,edge.y*c,sign*s);
        uv.push(distance[k]/distance[n],sign<0?v:1-v)
      }
      if(prev>=0)idx.push(prev,prev+1,start,prev+1,start+1,start);
      prev=start
    }
  }
  return buffers(pos,norm,uv,idx)
}

function tube(part,detail){
  const {closed=false}=part;
  if(typeof closed!=='boolean')error('closed','must be a boolean');
  const path=points(part.path,'path',3,closed?3:2).map(p=>new Vector3(...p));
  if(closed&&path[0].equals(path.at(-1)))path.pop();
  if(closed&&path.length<3)error('path','needs three distinct points when closed');
  const spans=closed?path.length:path.length-1,directions=[];
  for(let i=0;i<spans;i++){
    const d=path[(i+1)%path.length].clone().sub(path[i]);
    if(d.length()<minSize)error('path['+i+']','must differ from its next point');
    directions.push(d.normalize())
  }
  for(let i=closed?0:1;i<spans;i++){
    if(directions[(i+spans-1)%spans].dot(directions[i])<-.999999)
      error('path['+i+']','cannot double back')
  }
  const r=number(part.radius===undefined ? .05 : part.radius,'radius');
  const steps=count(part.segments,'segments',Math.min(1024,8*spans),detail,spans,1024);
  const m=count(part.radialSegments,'radialSegments',12,detail,3,128);
  grid(steps,m);
  const curve=new CatmullRomCurve3(path,closed,'centripetal');
  // Retain every authored point. Split sharp bends locally so a long straight
  // run cannot absorb all the samples on a short elbow at coarse LOD.
  const times=[0],distances=[0];
  let last=path[0];
  function span(a,b,level){
    const mid=(a+b)/2,t=curve.getTangent(mid);
    if(level<6&&(t.dot(curve.getTangent(a))<.94||t.dot(curve.getTangent(b))<.94)){
      span(a,mid,level+1);
      span(mid,b,level+1);
      return
    }
    if(times.length>4096)error('path','needs too many steps at these bends. Simplify the path.');
    const p=curve.getPoint(b);
    times.push(b);
    distances.push(distances.at(-1)+last.distanceTo(p));
    last=p
  }
  for(let i=0;i<spans;i++){
    const stepsHere=Math.floor((i+1)*steps/spans)-Math.floor(i*steps/spans);
    for(let j=1;j<=stepsHere;j++)span(times.at(-1),(i+j/stepsHere)/spans,0)
  }
  const n=times.length-1;
  grid(n,m);
  // TubeGeometry requests points and transported frames at i / n.
  curve.getPointAt=(u,p)=>curve.getPoint(times[Math.round(u*n)],p);
  curve.getTangentAt=(u,t)=>curve.getTangent(times[Math.round(u*n)],t);
  const g=new TubeGeometry(curve,n,r,m,closed);
  for(let i=0;i<=n;i++)for(let j=0;j<=m;j++){
    g.attributes.uv.setX(i*(m+1)+j,distances[i]/distances[n])
  }
  return g
}

function build(part,detail){
  const {shape,segments}=part;
  const around=(fallback=32)=>count(segments,'segments',fallback,detail);
  const {radius=shape==='capsule' ? .25 : shape==='beam' ? .05 : .5,height=1,bevel=0}=part;
  switch(shape){
    case 'box':case 'wedge':{
      const size=tuple(part.size===undefined?[1,1,1]:part.size,'size',3,true);
      positiveOrZero(bevel,'bevel');
      if(shape==='box')return box(size,bevel,segments,detail);
      const [w,h,d]=size;
      return extrude([[-w/2,-h/2],[w/2,-h/2],[w/2,h/2]],d,bevel,segments,detail)
    }
    case 'plane':{
      const [w,h]=tuple(part.size===undefined?[1,1]:part.size,'size',2,true);
      const n=count(segments,'segments',1,segments===undefined?1:detail,1,64);
      grid(n,n);
      return new PlaneGeometry(w,h,n,n)
    }
    case 'disc':case 'ring':{
      number(radius,'radius');
      const n=around();
      if(shape==='disc')return new CircleGeometry(radius,n);
      const inner=part.inner===undefined?radius*.65:number(part.inner,'inner');
      if(inner>=radius)error('inner','must be smaller than radius');
      return new RingGeometry(inner,radius,n,1)
    }
    case 'sphere':case 'capsule':{
      number(radius,'radius');
      let length=0;
      if(shape==='capsule'){
        if(part.length!==undefined&&part.height!==undefined)error('length','and height are alternatives. Choose one.');
        if(part.height!==undefined){
          length=number(height,'height')-2*radius;
          if(length<0)error('height','must be at least twice the capsule radius')
        }else length=part.length===undefined?2*radius:positiveOrZero(part.length,'length')
      }
      return capsule(radius,length,around())
    }
    case 'cylinder':case 'cone':{
      positiveOrZero(radius,'radius');
      const {top=radius,bottom=radius}=part;
      const a=shape==='cone'?0:positiveOrZero(top,'top'),b=positiveOrZero(bottom,'bottom');
      if(!a&&!b)error('radius','or one of top and bottom must be positive');
      return new CylinderGeometry(a,b,number(height,'height'),around())
    }
    case 'beam':{
      const a=new Vector3(...tuple(part.a,'a',3)),b=new Vector3(...tuple(part.b,'b',3));
      const d=b.clone().sub(a),length=d.length();
      if(length<minSize)error('a and b','must be different points');
      const r=number(radius,'radius'),mid=a.lerp(b,.5);
      const rotation=new Quaternion().setFromUnitVectors(new Vector3(0,1,0),d.normalize());
      return new CylinderGeometry(r,r,length,around(16)).applyQuaternion(rotation).translate(mid.x,mid.y,mid.z)
    }
    case 'torus':{
      number(radius,'radius');
      const tube=part.tube===undefined?radius/4:number(part.tube,'tube');
      if(tube>=radius)error('tube','must be smaller than radius');
      const n=around(40),m=count(part.radialSegments,'radialSegments',12,detail,3,128);
      grid(n,m);
      return new TorusGeometry(radius,tube,m,n)
    }
    case 'tube':return tube(part,detail);
    case 'lathe':return revolve(points(part.profile,'profile',2,2),around());
    case 'extrude':{
      const {depth=.1}=part;
      return extrude(points(part.outline,'outline',2,3),number(depth,'depth'),positiveOrZero(bevel,'bevel'),segments,detail)
    }
    default:throw new TypeError('makeGeometry: shape must be box, sphere, cylinder, cone, torus, capsule, plane, lathe, tube, extrude, beam, disc, ring or wedge')
  }
}

// Test the delivered Float32 buffers. Valid doubles can still collapse after
// quantisation, e.g. a millimetre beam baked a hundred kilometres from zero.
function checkFaces(g,shape){
  const {position,normal,uv}=g.attributes,idx=g.index.array;
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),face=new Vector3(),n=new Vector3();
  for(let i=0;i<idx.length;i+=3){
    const x=idx[i],y=idx[i+1],z=idx[i+2];
    a.fromBufferAttribute(position,x);
    b.fromBufferAttribute(position,y).sub(a);
    c.fromBufferAttribute(position,z).sub(a);
    face.crossVectors(b,c);
    const u=uv.getX(x),v=uv.getY(x);
    const area=(uv.getX(y)-u)*(uv.getY(z)-v)-(uv.getX(z)-u)*(uv.getY(y)-v);
    if(!area||!face.lengthSq())error(shape,'has a collapsed face or UV. Increase small dimensions or move points closer to zero.');
    const alignment=face.dot(n.fromBufferAttribute(normal,x))+face.dot(n.fromBufferAttribute(normal,y))+face.dot(n.fromBufferAttribute(normal,z));
    if(!(alignment>0)){
      if(shape==='tube')error('path','folds the tube surface. Reduce radius or widen the bend.');
      error(shape,'has an inverted face. Check dimensions and point spacing.')
    }
  }
}

/** Build only local coordinates. Extra fields on the JSON part belong to its caller. */
export function makeGeometry(part,{detail=1}={}){
  if(!part||typeof part!=='object'||Array.isArray(part))throw new TypeError('makeGeometry: part must be an object');
  const source=build(part,number(detail,'detail',.125,4));
  checkFaces(source,part.shape);
  // Keep the computed buffers, not a primitive's constructor parameters.
  // This also preserves rotated beams and bevels across a Three JSON round trip.
  const g=new BufferGeometry();
  g.setIndex(source.index);
  for(const key of ['position','normal','uv'])g.setAttribute(key,source.attributes[key]);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g
}
