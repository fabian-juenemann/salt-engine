// Optional, offline-only code. The render path imports engine/lightmap.js.
import {BufferAttribute,BufferGeometry,Color,DoubleSide,Matrix4,Ray,Triangle,Vector3} from 'three';
import {MeshBVH,SAH} from 'three-mesh-bvh';
import {clamp,MiB,random,TAU} from './math.js';
import {sampleField} from './probes.js';
import {planLightmap} from './lightmap.js';

function number(x,min,max,integer=false){
  if(!Number.isFinite(x)||x<min||x>max||integer&&!Number.isSafeInteger(x))throw RangeError('Bad lightmap bake parameter');
  return x
}
function triple(a,max=65504,min=0){
  if(!Array.isArray(a)||a.length!==3)throw TypeError('Expected three lightmap components');
  return [number(a[0],min,max),number(a[1],min,max),number(a[2],min,max)]
}
function rgb(value){
  if(Array.isArray(value))return triple(value);
  return triple(new Color().set(value).toArray())
}
function validateField(field){
  const {texture,size,min,scale}=field,image=texture?.image;
  const axes=['x','y','z'];
  if(field.uniforms||!texture?.isData3DTexture||!(image?.data instanceof Uint8Array)||
    !axes.every(a=>Number.isSafeInteger(size?.[a])&&size[a]>=2&&Number.isFinite(min?.[a])&&
      Number.isFinite(scale?.[a])&&scale[a]>0)||
    image.width!==size.x||image.height!==size.y||image.depth!==6*size.z||
    image.data.byteLength!==24*size.x*size.y*size.z)throw TypeError('Expected a decoded static probe field')
}
// Bake rays need only distance, face id, point and geometric normal. Flatten
// the public SAH traversal once, then reuse the hit record and scratch stack.
function flatCaster(tree,vertices,triangles){
  let count=0,maxDepth=0;
  tree.traverse(d=>{count++;maxDepth=Math.max(maxDepth,d)});
  const bounds=new Float32Array(count*8),meta=new Int32Array(bounds.buffer);
  const stack=new Int32Array(maxDepth+2),faces=new Uint32Array(triangles);
  let next=0;
  tree.traverse((depth,leaf,box,axisOrFirst,length)=>{
    const node=next;next+=8;
    bounds.set(box,node);
    // Left children immediately follow their parent. Record the right child.
    if(depth&&stack[depth-1]+8!==node)meta[stack[depth-1]+7]=node;
    stack[depth]=node;
    meta[node+6]=leaf?axisOrFirst:-1-axisOrFirst;
    if(leaf)meta[node+7]=axisOrFirst+length
  });
  for(let i=0;i<triangles;i++)faces[i]=tree.resolveTriangleIndex(i);
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),point=new Vector3();
  const hit={faceIndex:0,face:{normal:new Vector3()},distance:0,point:new Vector3()};
  function cast(ray,far=Infinity){
    const {x,y,z}=ray.origin,d=ray.direction;
    const ix=1/d.x,iy=1/d.y,iz=1/d.z;
    const sx=d.x<0?3:0,sy=d.y<0?4:1,sz=d.z<0?5:2;
    let best=-1,n=1;
    stack[0]=0;
    while(n){
      const j=stack[--n];
      let near=0,limit=far;
      if(d.x===0){if(x<bounds[j]||x>bounds[j+3])continue}
      else{near=Math.max(near,(bounds[j+sx]-x)*ix);limit=Math.min(limit,(bounds[j+3-sx]-x)*ix)}
      if(d.y===0){if(y<bounds[j+1]||y>bounds[j+4])continue}
      else{near=Math.max(near,(bounds[j+sy]-y)*iy);limit=Math.min(limit,(bounds[j+5-sy]-y)*iy)}
      if(near>limit)continue;
      if(d.z===0){if(z<bounds[j+2]||z>bounds[j+5])continue}
      else{near=Math.max(near,(bounds[j+sz]-z)*iz);limit=Math.min(limit,(bounds[j+7-sz]-z)*iz)}
      if(near>limit)continue;
      const first=meta[j+6],last=meta[j+7];
      if(first<0){
        const reverse=(first===-1?d.x:first===-2?d.y:d.z)<0;
        stack[n++]=reverse?j+8:last;stack[n++]=reverse?last:j+8;
        continue
      }
      for(let i=first;i<last;i++){
        const k=faces[i]*9;
        a.fromArray(vertices,k);b.fromArray(vertices,k+3);c.fromArray(vertices,k+6);
        if(!ray.intersectTriangle(a,b,c,false,point))continue;
        const distance=point.distanceTo(ray.origin);
        if(distance>far||distance===far&&best>=0)continue;
        best=faces[i];far=distance;hit.point.copy(point)
      }
    }
    if(best<0)return null;
    const k=best*9;
    Triangle.getNormal(a.fromArray(vertices,k),b.fromArray(vertices,k+3),c.fromArray(vertices,k+6),hit.face.normal);
    hit.faceIndex=best;hit.distance=far;return hit
  }
  return {cast,flatBytes:bounds.byteLength+stack.byteLength+faces.byteLength}
}
function occluders(root,{include,maxTriangles,traversal},contact){
  if(!root?.isObject3D)throw TypeError('Expected a lightmap scene or group');
  root.updateWorldMatrix(true,true);
  const parts=[];
  let triangles=0;
  root.traverseVisible(mesh=>{
    if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isBatchedMesh||mesh.geometry.morphAttributes.position?.length)return;
    for(let o=mesh;o;o=o.parent){if(o.userData.noBake)return;if(o===root)break}
    if(include&&!include(mesh))return;
    const g=mesh.geometry,p=g.attributes.position,index=g.index;
    if(!p||p.itemSize!==3)throw Error('Missing lightmap proxy positions');
    const n=index?.count??p.count;
    const start=number(g.drawRange.start,0,Number.MAX_SAFE_INTEGER,true);
    const end=number(Math.min(n,start+g.drawRange.count),0,n,true);
    const count=mesh.isInstancedMesh?number(mesh.count,0,mesh.instanceMatrix.count,true):1;
    const multi=Array.isArray(mesh.material);
    for(const group of multi?g.groups:[{start:0,count:n}]){
      const m=multi?mesh.material[group.materialIndex]:mesh.material;
      if(!m||m.visible===false)continue;
      const pane=mesh.userData.lightTransmission??m.userData.lightTransmission;
      if(pane!=null?contact:m.transparent&&!m.alphaTest)continue;
      const first=Math.max(start,group.start),last=Math.min(end,group.start+group.count);
      if(last<=first||!count)continue;
      if(!Number.isInteger(first)||!Number.isInteger(last)||(last-first)%3)throw Error('Bad lightmap proxy triangle range');
      triangles+=(last-first)*count/3;
      if(triangles>maxTriangles)throw RangeError('Lightmap proxy exceeds triangle budget');
      const metal=clamp(m.metalness??m.uniforms?.saltFactors?.value?.[1]??0);
      const color=pane!=null?triple(pane,1):rgb(mesh.userData.albedo??m.color??m.uniforms?.baseColor?.value??0xaaaaaa)
        .map(c=>Math.min(.99,c*(1-metal)));
      const emission=rgb(m.uniforms?.emission?.value??m.emissive??0).map(c=>c*(m.emissiveIntensity??1));
      parts.push({mesh,p,index,first,last,count,color,emission,glass:pane!=null})
    }
  });
  if(!triangles)return {triangles,cast:()=>null,flatBytes:0};
  const positions=new Float32Array(9*triangles),surfaces=new Float32Array(7*triangles);
  const local=new Matrix4(),world=new Matrix4(),q=new Vector3(),tint=new Color();
  let v=0,f=0;
  for(const {mesh,p,index,first,last,count,color,emission,glass} of parts){
    for(let j=0;j<count;j++){
      if(mesh.isInstancedMesh){mesh.getMatrixAt(j,local);world.multiplyMatrices(mesh.matrixWorld,local)}
      else world.copy(mesh.matrixWorld);
      if(mesh.instanceColor)mesh.getColorAt(j,tint);else tint.setRGB(1,1,1);
      for(let i=first;i<last;i+=3){
        for(let k=i;k<i+3;k++){
          q.fromBufferAttribute(p,index?index.getX(k):k).applyMatrix4(world).toArray(positions,v);
          if(!Number.isFinite(positions[v]+positions[v+1]+positions[v+2]))throw Error('Invalid lightmap proxy vertex');
          v+=3
        }
        surfaces[f]=clamp(color[0]*tint.r);surfaces[f+1]=clamp(color[1]*tint.g);surfaces[f+2]=clamp(color[2]*tint.b);
        surfaces.set(emission,f+3);surfaces[f+6]=+glass;
        if(!Number.isFinite(surfaces[f]+surfaces[f+1]+surfaces[f+2]+surfaces[f+3]+surfaces[f+4]+surfaces[f+5]))
          throw RangeError('Invalid lightmap proxy material');
        f+=7
      }
    }
  }
  const geom=new BufferGeometry().setAttribute('position',new BufferAttribute(positions,3));
  // Indirect traversal preserves the input face ordinal used by the material table.
  try{
    const tree=new MeshBVH(geom,{strategy:SAH,indirect:true});
    const query=traversal==='flat'?flatCaster(tree,positions,triangles):
      {cast:(ray,far)=>tree.raycastFirst(ray,DoubleSide,0,far),flatBytes:0};
    return {triangles,surfaces,geom,...query}
  }
  catch(error){geom.dispose();throw error}
}

// Any finite contact hit lies in front of the ray-origin plane, within R of
// the sample. Project every surviving triangle into dual chart coordinates,
// widen it by the projection of that sphere and mark conservative 4x4 blocks.
// Four difference updates per rectangle keep large walls cheap.
function markContacts(mask,vertices,origin,u,v,n,w,h,radius,epsilon){
  const cols=Math.ceil(w/4),rows=Math.ceil(h/4);
  mask.fill(0,0,cols*rows);
  if(!vertices)return;
  const p=origin.clone().addScaledVector(n,epsilon),q=new Vector3();
  const inv=1/q.crossVectors(u,v).length();
  const s=v.clone().cross(n).multiplyScalar(inv),t=n.clone().cross(u).multiplyScalar(inv);
  const slack=1e-7*Math.max(radius,u.length(),v.length())+64*Number.EPSILON*p.length();
  const high=radius+slack,du=high*s.length(),dv=high*t.length();
  for(let i=0;i<vertices.length;i+=9){
    let a=Infinity,b=Infinity,c=-Infinity,d=-Infinity,lo=Infinity,hi=-Infinity;
    for(let k=i;k<i+9;k+=3){
      q.fromArray(vertices,k).sub(p);
      const x=q.dot(s),y=q.dot(t),z=q.dot(n);
      a=Math.min(a,x);b=Math.min(b,y);c=Math.max(c,x);d=Math.max(d,y);
      lo=Math.min(lo,z);hi=Math.max(hi,z)
    }
    if(hi< -slack||lo>high)continue;
    const x0=Math.max(0,Math.floor((a-du)*w/4)),y0=Math.max(0,Math.floor((b-dv)*h/4));
    const x1=Math.min(cols,1+Math.floor((c+du)*w/4)),y1=Math.min(rows,1+Math.floor((d+dv)*h/4));
    if(x1<=x0||y1<=y0)continue;
    mask[x0+y0*cols]++;
    if(x1<cols)mask[x1+y0*cols]--;
    if(y1<rows){
      mask[x0+y1*cols]--;
      if(x1<cols)mask[x1+y1*cols]++
    }
  }
  for(let y=0;y<rows;y++){
    let total=0;
    for(let x=0;x<cols;x++){
      const i=x+y*cols;total+=mask[i];mask[i]=total+(y?mask[i-cols]:0)
    }
  }
}

function sampler(accel,settings,stats){
  const {cast,surfaces}=accel;
  const {sun,energy,sky,radius,epsilon,bounces,samples,field,offset,guide}=settings;
  const ray=new Ray(),shadow=new Ray(new Vector3(),sun),probe=new Float32Array(4),p=new Vector3();
  const light=new Vector3(...energy).multiplyScalar(1/Math.PI),throughput=new Vector3(),filter=new Vector3();
  const scratch=new Vector3(),skyRGB=new Vector3(...sky),normal=new Vector3();
  // Randomly shifted Halton coordinates give every bounce an independent pair
  // of dimensions. The shifts are fixed per texel, independent of path length.
  const bases=[2,3,5,7,11,13,17,19,23,29,31,37,41,43,47,53],dims=2*bounces;
  const sequence=new Float32Array(samples*dims),shift=new Float64Array(dims);
  for(let d=0;d<dims;d++){
    const base=bases[d];
    for(let i=0;i<samples;i++){
      let n=i+1,r=0,w=1;
      while(n){w/=base;r+=w*(n%base);n=Math.floor(n/base)}
      sequence[i*dims+d]=r
    }
  }
  function first(r,attenuation){
    // Thin glass is a per-crossing RGB filter. Cap coincident or nested sheets.
    for(let i=0;i<=8;i++){
      stats.rays++;
      const hit=cast(r);
      if(!hit)return null;
      const f=hit.faceIndex*7;
      if(!surfaces[f+6])return hit;
      if(i===8){attenuation.setScalar(0);stats.capped++;return null}
      attenuation.multiply(scratch.fromArray(surfaces,f));stats.transmissions++;
      r.origin.copy(hit.point).addScaledVector(r.direction,epsilon)
    }
  }
  let proximity=0;
  function trace(index,result){
    throughput.setScalar(1);
    for(let depth=0;depth<=bounces;depth++){
      const hit=first(ray,throughput);
      if(!hit){
        if(!depth&&throughput.x===1&&throughput.y===1&&throughput.z===1)return 1;
        result.addScaledVector(throughput.multiply(skyRGB),.18+.82*Math.max(0,ray.direction.y));
        break
      }
      if(!depth&&guide)proximity+=guide.area/(guide.area+hit.point.distanceToSquared(p));
      const f=hit.faceIndex*7;
      result.add(scratch.fromArray(surfaces,f+3).multiply(throughput));
      if(depth===bounces)break;
      throughput.multiply(scratch.fromArray(surfaces,f));
      if(throughput.lengthSq()<1e-8)break;
      const n=normal.copy(hit.face.normal);
      if(n.dot(ray.direction)>0)n.negate();
      ray.origin.copy(hit.point).addScaledVector(n,epsilon);
      const nl=n.dot(sun);
      if(nl>0&&light.lengthSq()){
        shadow.origin.copy(ray.origin);filter.setScalar(1);stats.shadowRays++;
        if(!first(shadow,filter))result.addScaledVector(filter.multiply(throughput).multiply(light),nl)
      }
      // Adding the normal to a uniform sphere sample gives cosine weighting.
      const d=depth*2,k=index+d;
      const phi=TAU*(sequence[k]+shift[d]),t=sequence[k+1]+shift[d+1];
      const z=2*(t-Math.floor(t))-1,r=Math.sqrt(1-z*z);
      ray.direction.set(r*Math.cos(phi),z,r*Math.sin(phi)).add(n).normalize();
      if(!ray.direction.lengthSq())ray.direction.copy(n)
    }
    return 0
  }
  const sum=new Vector3();
  return function sample(pos,x,y,n,rand,out,j,skip){
    let open=0;proximity=0;
    sum.setScalar(0);
    const phase=TAU*rand(),jitter=rand();
    for(let d=0;d<dims;d++)shift[d]=rand();
    p.copy(pos).addScaledVector(n,epsilon);
    // Keep RNG consumption identical when an empty tile skips tracing.
    if(skip){open=samples;stats.skippedTexels++}
    else for(let i=0;i<samples;i++){
      const r2=(i+jitter)/samples,r=Math.sqrt(r2),theta=phase+2.399963229728653*i;
      ray.origin.copy(p);
      ray.direction.copy(n).multiplyScalar(Math.sqrt(1-r2)).addScaledVector(x,r*Math.cos(theta)).addScaledVector(y,r*Math.sin(theta));
      if(bounces)open+=trace(i*dims,sum);
      else{
        stats.rays++;
        const hit=cast(ray,radius);
        open+=hit?1-(1-hit.distance/radius)**2:1
      }
    }
    open/=samples;
    if(field){
      sampleField(field,p.copy(pos).addScaledVector(n,offset),n,probe);
      sum.fromArray(probe).multiplyScalar(open);open*=probe[3]
    }else sum.multiplyScalar(1/samples);
    if(guide)guide.data[j>>2]=proximity/samples;
    if(settings.channels===4){sum.toArray(out,j);j+=3}
    out[j]=open
  }
}

// The optional guide is the average proximity of first opaque intersections.
// Spread later passes farther on open surfaces and protect near-field detail.
function smooth(data,out,w,h,k,guide,pass){
  const step=guide&&pass>1?1<<(pass-1):1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const j=(x+y*w)*k;
    let weight=0;
    out.fill(0,j,j+k);
    for(let b=y-step;b<=y+step;b+=step)for(let a=x-step;a<=x+step;a+=step){
      if(a<0||b<0||a>=w||b>=h)continue;
      const i=(a+b*w)*k;
      const d=data[i+k-1]-data[j+k-1];
      let penalty=1+32*d*d;
      if(guide){
        penalty+=24*(guide[i>>2]-guide[j>>2])**2;
        if(step>1)penalty+=200*((data[i]-data[j])**2+(data[i+1]-data[j+1])**2+(data[i+2]-data[j+2])**2)
      }
      const s=(x===a?2:1)*(y===b?2:1)/penalty;
      weight+=s;
      for(let c=0;c<k;c++)out[j+c]+=data[i+c]*s
    }
    const mix=guide?1/(1+step*guide[j>>2]):1;
    for(let c=0;c<k;c++)out[j+c]=out[j+c]/weight*mix+data[j+c]*(1-mix)
  }
}
const bayer=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
function store(data,tile,plan,levels,k,stats,dither){
  let {x,y,width:w,height:h}=tile,g=plan.gutter;
  const nibble=plan.format==='rgba4',split=plan.format==='split',stride=nibble?2:split?1:k;
  for(let level=0;level<levels.length;level++){
    const output=levels[level],right=Math.ceil(w/g)*g+g,bottom=Math.ceil(h/g)*g+g;
    for(let b=-g;b<bottom;b++)for(let a=-g;a<right;a++){
      const tx=clamp(a,0,w-1),ty=clamp(b,0,h-1);
      let i=(ty*w+tx)*k,j=((b+y)*output.width+a+x)*stride;
      if(k===4){
        if(!level&&a>=0&&a<w&&b>=0&&b<h&&Math.max(data[i],data[i+1],data[i+2])>plan.range)stats.clippedTexels++;
        if(split){
          // A common amplitude keeps both colored bounce and unfiltered sky
          // edges at full resolution. Only their proportions use the lower mip.
          const r=clamp(data[i]/plan.range),g=clamp(data[i+1]/plan.range),b=clamp(data[i+2]/plan.range),a=clamp(data[i+3]);
          const peak=Math.max(r,g,b,a);
          output.data[j]=Math.round(255*Math.sqrt(peak));
          if(level){
            const factor=peak>0?255/peak:0;
            j=output.width*output.height+4*j;
            output.data[j]=Math.round(r*factor);output.data[j+1]=Math.round(g*factor);
            output.data[j+2]=Math.round(b*factor);output.data[j+3]=Math.round(a*factor)
          }
          continue
        }
        if(nibble){
          // Use one threshold across RGB to preserve neutrals. Clamped indices
          // give border pixels exactly the quantization of the interior edge.
          const shift=.5+(bayer[(ty&3)*4+(tx&3)]-7.5)*dither/16;
          let word=0;
          for(let c=0;c<3;c++)word=word<<4|Math.floor(15*Math.sqrt(clamp(data[i++]/plan.range))+shift);
          word=word<<4|Math.floor(15*clamp(data[i])+shift);
          output.data[j]=word&255;output.data[j+1]=word>>8;
          continue
        }
        for(let c=0;c<3;c++)output.data[j++]=Math.round(255*Math.sqrt(clamp(data[i++]/plan.range)))
      }
      output.data[j]=Math.round(255*clamp(data[i]))
    }
    if(level===plan.maxMip)break;
    // Average in linear space before encoding. Odd final rows/columns repeat.
    const nw=Math.ceil(w/2),nh=Math.ceil(h/2);
    for(let b=0;b<nh;b++)for(let a=0;a<nw;a++){
      const i=(b*2*w+a*2)*k,j=(b*nw+a)*k;
      const dx=a*2+1<w?k:0,dy=b*2+1<h?k*w:0;
      for(let c=0;c<k;c++)data[j+c]=(data[i+c]+data[i+c+dx]+data[i+c+dy]+data[i+c+dx+dy])*.25
    }
    w=nw;h=nh;g>>=1;x>>=1;y>>=1
  }
}

function allocate(plan){
  const levels=[];
  for(let i=0;i<=plan.maxMip;i++){
    const width=plan.width>>i,height=plan.height>>i;
    const stride=plan.format==='rgba4'?2:plan.format==='split'?(i?5:1):plan.format==='r8'?1:4;
    levels.push({width,height,data:new Uint8Array(width*height*stride)})
  }
  return {...plan,levels}
}

export async function bakeLightmap(root,charts,options={}){
  options.signal?.throwIfAborted();
  const plan=planLightmap(charts,options),channels=plan.format==='r8'?1:4;
  const extra=options.extraFormats??[];
  if(!Array.isArray(extra)||extra.length>2||extra.length&&(channels===1||[...extra].some(f=>!['rgba4','rgba8','split'].includes(f))||
    new Set([plan.format,...extra]).size!==extra.length+1))throw RangeError('Expected distinct color lightmap formats');
  const alternatives=extra.map(format=>planLightmap(charts,{...options,format}));
  const outputBytes=alternatives.reduce((n,a)=>n+a.bytes,plan.bytes);
  if(outputBytes>(options.maxBytes??64*MiB))throw RangeError('Combined lightmaps exceed byte budget');
  const {field,include,signal,onProgress,traversal='flat'}=options;
  if(traversal!=='flat'&&traversal!=='library')throw RangeError('Bad lightmap traversal');
  const samples=number(options.samples??32,1,8192,true);
  const seed=number(options.seed??42,-2147483648,4294967295,true);
  const bounces=number(options.bounces??(field||channels===1?0:2),0,8,true);
  if((bounces&&(field||channels===1))||(field&&channels===1))throw Error('Choose R8 contact, probe field or diffuse bounces');
  if(field)validateField(field);
  const guided=options.guided??false;
  if(typeof guided!=='boolean'||guided&&!bounces)throw Error('Guided smoothing requires diffuse bounces');
  const denoise=number(options.denoise??(guided?4:bounces?2:0),0,4,true);
  const dither=number(options.dither??0,0,1);
  const radius=number(options.radius??1.5,1e-6,1e9),epsilon=number(options.epsilon??.002,1e-9,1e6);
  const offset=number(options.offset??.04,0,1e6);
  const sky=triple(options.sky??[.27,.39,.61]),energy=triple(options.energy??[4.1,3.8,3.45]);
  const sun=new Vector3(...triple(options.sun??[-.56,.78,.48],65504,-65504)).normalize();
  if(!sun.lengthSq())throw RangeError('Invalid lightmap sun');
  const maxTriangles=number(options.maxTriangles??250000,1,2500000,true);
  const maxPaths=number(options.maxPaths??128*MiB,1,Number.MAX_SAFE_INTEGER,true);
  const maxWorkBytes=number(options.maxWorkBytes??128*MiB,1,Number.MAX_SAFE_INTEGER,true);
  const sizes=plan.charts.map(c=>c.width*c.height),texels=sizes.reduce((a,b)=>a+b,0);
  const paths=texels*samples;
  if(paths>maxPaths)throw RangeError('Lightmap exceeds path budget');
  const scratch=denoise>0||alternatives.length>0;
  const length=Math.max(...sizes)*channels,guideSize=guided&&denoise?length/4:0;
  const baseWork=length*4*(scratch?2:1)+bounces*2*(samples*4+8)+guideSize*4;
  if(baseWork>maxWorkBytes)throw RangeError('Lightmap exceeds working tile budget');
  const blocks=Math.max(...plan.charts.map(c=>Math.ceil(c.width/4)*Math.ceil(c.height/4)));
  const mask=!bounces&&options.contactCull!==false&&baseWork+4*blocks<=maxWorkBytes?new Int32Array(blocks):null;
  const maskBytes=mask?.byteLength??0,workBytes=baseWork+maskBytes;
  const accel=occluders(root,{include,maxTriangles,traversal},!bounces);
  const stats={triangles:accel.triangles,texels,paths,samples,seed,bounces,denoise,guided:!!guideSize,workBytes,outputBytes,rays:0,traversal,
    flatBytes:accel.flatBytes,maskBytes,skippedTexels:0,
    shadowRays:0,transmissions:0,capped:0,clippedTexels:0,mode:bounces?'diffuse':field?'field':'contact'};
  try{
    const primary=allocate(plan),outputs=alternatives.map(allocate);
    let data=new Float32Array(length),tmp=scratch?new Float32Array(length):null;
    const guide=guideSize?{data:new Float32Array(guideSize),area:0}:null;
    const sample=sampler(accel,{sun,energy,sky,radius,epsilon,bounces,samples,field,offset,channels,guide},stats);
    const cooperative=!!(signal||onProgress),batch=Math.max(1,Math.floor(8192/samples));
    let done=0,left=batch;
    for(const tile of plan.charts){
      const {id,width:w,height:h}=tile;
      const a=new Vector3(...tile.u),b=new Vector3(...tile.v),origin=new Vector3(...tile.origin);
      const n=new Vector3().crossVectors(a,b).normalize(),x=a.clone().normalize(),y=n.clone().cross(x),q=new Vector3();
      if(guide)guide.area=9*q.crossVectors(a,b).length()/(w*h);
      const columns=Math.ceil(w/4),useMask=mask&&w*h*samples>accel.triangles;
      if(useMask)markContacts(mask,accel.geom?.attributes.position.array,origin,a,b,n,w,h,radius,epsilon);
      let hash=seed;
      for(let i=0;i<id.length;i++)hash=Math.imul(hash^id.charCodeAt(i),16777619);
      const rand=random(hash);
      for(let v=0;v<h;v++){
        signal?.throwIfAborted();
        for(let u=0;u<w;u++){
          q.copy(origin).addScaledVector(a,(u+.5)/w).addScaledVector(b,(v+.5)/h);
          sample(q,x,y,n,rand,data,(v*w+u)*channels,useMask&&mask[(v>>2)*columns+(u>>2)]===0)
          if(cooperative&&--left===0){
            left=batch;
            await new Promise(resolve=>setTimeout(resolve,0));
            signal?.throwIfAborted()
          }
        }
        done+=w;
        onProgress?.({id,done,texels})
      }
      for(let pass=0;pass<denoise;pass++){
        smooth(data,tmp,w,h,channels,guide?.data,pass);
        const t=data;data=tmp;tmp=t
      }
      // Reuse the denoiser's scratch tile to encode further delivery formats
      // before in-place mip generation changes the high-resolution values.
      for(const alt of outputs){
        tmp.set(data.subarray(0,w*h*channels));
        store(tmp,tile,alt,alt.levels,channels,{clippedTexels:0},dither)
      }
      store(data,tile,plan,primary.levels,channels,stats,dither)
    }
    signal?.throwIfAborted();
    return {...primary,stats,variants:Object.fromEntries(outputs.map(a=>[a.format,a]))}
  }finally{accel.geom?.dispose()}
}
