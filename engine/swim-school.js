// An instanced skin for small groups of +X-facing CodePawl fish-kit models.
// A FishSchool owns the trajectories. This binding only samples those poses.
// https://pmc.ncbi.nlm.nih.gov/articles/PMC8670443/
// https://pmc.ncbi.nlm.nih.gov/articles/PMC8634626/
import {
  DoubleSide,DynamicDrawUsage,Group,InstancedMesh,Matrix3,Matrix4,Vector2,Vector3,Vector4
} from 'three';
import {View} from './visibility.js';
import {clamp,smooth,TAU} from './math.js';

// Configure only a privately loaded, single-texture ocean fish. Loader
// options are installed before decoding the embedded WebP so ModelAsset
// records the real decoded dimensions and no replacement bitmap is needed.
export function schoolBitmap(level=1){
  if(level!==1&&level!==2)throw RangeError('Expected one or two mip levels');
  return loader=>loader.register(parser=>({
    name:'SaltSchoolBitmap',
    beforeRoot(){
      const {json,textureLoader}=parser;
      if(!textureLoader?.isImageBitmapLoader||typeof textureLoader.setOptions!=='function')return;
      if(json.nodes?.length!==1||!json.nodes[0].extras?.swim||json.images?.length!==1||
         json.images[0].mimeType!=='image/webp'||!Number.isInteger(json.images[0].bufferView)||
         json.images[0].uri!==undefined)return;
      const draw=json.meshes?.[0]?.primitives?.[0];
      if(json.materials?.[0]?.alphaMode!=='MASK'||!['_FIN','_PIV','TEXCOORD_0'].every(k=>
        Number.isInteger(draw?.attributes?.[k])))return;
      // The unpigmented underside uses a tiny patch of clean skin. A second
      // reduction mixes neighbouring eye pigment into that patch.
      const shift=json.nodes[0].extras.swim.flat?1:level;
      textureLoader.setOptions({...textureLoader.options,premultiplyAlpha:'none',
        resizeWidth:1024>>shift,resizeHeight:640>>shift,resizeQuality:shift===2?'medium':'high'})
    }
  }))
}

// Eight actors take 120 vertex-uniform vectors. Leave room for surface,
// view and lighting transforms on WebGL2 hardware with the minimum limits.
const width=8,steps=12,anchor=5,stride=steps+3;
const vertex=`
attribute vec3 _fin,_piv;
uniform mat4 fishToBody;
uniform mat3 fishNormal;
uniform vec2 fishPivot;
uniform vec4 fishPath[${width*stride}];
varying vec3 fishSkin;

mat2 fishSwing(float sine){
  float cosine=sqrt(max(0.,1.-sine*sine));
  return mat2(cosine,sine,-sine,cosine);
}
void fishBend(inout vec3 p,inout vec3 n){
  int baseIndex=gl_InstanceID*${stride};
  vec4 fin=fishPath[baseIndex+${steps+1}],style=fishPath[baseIndex+${steps+2}];
  p=(fishToBody*vec4(p,1.)).xyz;
  n=normalize(fishNormal*n);
  float station=.5-p.x;
  float finPart=step(.5,_fin.x);
  float gill=1.-smoothstep(.01,.095,abs(station-.188));
  if(_fin.x>3.5){
    // Pivot data is authored before GLB quantization in (x,-z,y) order.
    vec3 hub=vec3(_piv.x,_piv.z,-_piv.y)*fishPivot.x;
    hub.x-=fishPivot.y;
    float phase=sign(hub.z)*_fin.y;
    mat2 sweep=fishSwing(phase*fin.x),flap=fishSwing(phase*fin.y);
    p-=hub;
    p.xz=sweep*p.xz;n.xz=sweep*n.xz;
    p.yz=flap*p.yz;n.yz=flap*n.yz;
    p+=hub;
  }else if(finPart>.5){
    // A soft trailing margin, zero at the centreline.
    float fold=smoothstep(.70,1.02,station);
    p.z+=fin.z*p.y*fold;
    n.y-=fin.z*n.z*fold;
  }else{
    p.z*=1.+.017*gill*fin.w;
    p.y*=1.+.048*(1.-smoothstep(.01,.085,station))*fin.w;
  }
  fishSkin=vec3(station,finPart,style.x);
  float u=clamp(.5-p.x,0.,1.),t=u*${steps}.;
  int i=min(${steps-1},int(t));
  t-=float(i);
  vec4 a=fishPath[baseIndex+i],b=fishPath[baseIndex+i+1];
  vec2 cs=normalize(mix(a.zw,b.zw,t));
  mat2 frame=mat2(cs.x,-cs.y,cs.y,cs.x);
  float s=1.-t;
  vec2 centre=mix(a.xy,b.xy,t*t*(3.-2.*t))
    +(a.zw*s-b.zw*t)*vec2(-1.,1.)*(s*t/${steps}.);
  p.xz=centre+frame*vec2(p.x-.5+u,p.z);
  n.xz=frame*n.xz;
}
`;
const fragment=`
varying vec3 fishSkin;
uniform vec4 fishEye;
uniform vec2 fishTilt;
uniform float fishFill,fishDetail;
`;

// Apply detail in the photographed UV frame. Fade the scalloped reflection
// before its pattern reaches the sampling limit. Never draw a second eye.
const paint=`
  float fishFin=fishSkin.y;
  vec2 fishD=uv0*vec2(1024.,640.)-fishEye.xy;
  vec2 fishIris=vec2(dot(fishD,fishTilt),dot(fishD,vec2(-fishTilt.y,fishTilt.x)))*fishEye.zw;
  float fishLens=(1.-fishFin)*(1.-smoothstep(.83,1.06,length(fishIris)));
  float fishFace=(1.-fishFin)*smoothstep(.14,.28,fishSkin.x)*(1.-smoothstep(.74,.92,fishSkin.x));
  vec2 fishCell=uv0*vec2(77.,42.);
  vec2 fishPixel=fwidth(fishCell);
  float fishFine=(1.-smoothstep(.19,.75,max(fishPixel.x,fishPixel.y)))*fishFace*fishDetail;
  float fishArc=0.;
  if(fishFine>.001){
    fishCell.x+=.5*mod(floor(fishCell.y),2.);
    vec2 scaleUV=fract(fishCell)-.5;
    float ridge=scaleUV.x+scaleUV.y*scaleUV.y*1.14-.21;
    fishArc=fishFine*(1.-smoothstep(.016,.143,abs(ridge)))*(1.-smoothstep(.33,.51,abs(scaleUV.y)));
    base*=1.-.083*fishArc;
  }
  float fishSheen=fishFace*sq(1.-sat(dot(N,V)));
  base*=mix(vec3(.972,1.,1.046),vec3(1.032,1.,.965),fishSkin.z);
  base+=vec3(.015,.048,.077)*(fishSheen+fishArc*.17);
  rough=mix(rough+.12*fishFin-.096*fishArc,.17,fishLens);
  metal+=fishFace*.089;
`;

const shade=`
  vec3 fishSun=saltSun;
  #ifdef SALT_UNDERWATER_FIELD
    fishSun=saltUL;
  #endif
  float fishFront=fishFill*(1.-smoothstep(2.,6.,dist));
  float fishBack=max(0.,-dot(fishSun,V));
  // Transmitted rim light on membranes. Retain the photographed colour.
  color+=base*fishFin*(.052+.25*fishBack*sq(1.-abs(dot(N,fishSun))));
  color+=base*vec3(1.,.87,.75)*fishFront*(.23+.6*nv);
  color+=reflection*(.068*fishSheen+.051*fishArc+.096*fishLens);
  vec3 fishSoft=normalize(V+vec3(.16,.29,.08));
  float fishSpark=pow(sat(dot(fishSoft,N)),146.);
  color+=vec3(.85,.96,1.)*fishSpark*fishLens*(.33+fishFront);
`;

// For a faster burst, increase frequency more than amplitude. A rigid
// anterior section keeps the mouth and eye socket on the same heading.
function anatomy(swim){
  const wavelength=clamp(swim.lambda,.66,1.52),table=new Float32Array(2*(steps+1));
  for(let i=0;i<=steps;i++){
    const u=i/steps,t=smooth(.22,.96,u),lag=TAU*(Math.max(.25,u)-.25)/wavelength;
    const amplitude=(.038+.606*t*t)*clamp(swim.amp/.70,.53,1.38);
    table[2*i]=amplitude*Math.cos(lag);table[2*i+1]=amplitude*Math.sin(lag)
  }
  return table
}

function motion(index,phase,hz){
  const offset=(phase+index*2.39996323)%TAU;
  return {index,offset,hz:hz*(1+.064*Math.sin(1.81*index)),at:-1,phase:offset,
    x:0,z:0,turn:0,drive:1,variation:.5+.5*Math.sin(index*3.79+.41)}
}
function step(anim,pose,time){
  const dt=time-anim.at,d=pose.direction;
  const speed=clamp(pose.speed/pose.size,0,3.8);
  const target=.72+.32*speed;
  if(anim.at<0||dt<0||dt>.5){
    anim.phase=(anim.offset+TAU*time*anim.hz)%TAU;
    anim.turn=0;anim.drive=target
  }else if(dt>0){
    const yaw=(anim.z*d.x-anim.x*d.z)/dt;
    anim.turn+=(clamp(yaw/Math.max(.52,speed),-1,1)-anim.turn)*(1-Math.exp(-11*dt));
    anim.drive+=(target-anim.drive)*(1-Math.exp(-7*dt));
    anim.phase=(anim.phase+TAU*anim.hz*anim.drive*dt)%TAU
  }
  anim.at=time;anim.x=d.x;anim.z=d.z
}

// Transport the chord in equal arclength steps from the centre of mass.
// The normalized average tangent is the exact midangle for two headings.
function path(data,offset,table,a){
  const s=Math.sin(a.phase),c=Math.cos(a.phase),power=clamp(.19+.71*a.drive,.52,1.31);
  for(let j=0;j<=steps;j++){
    const k=offset+4*j;
    const wave=power*(s*table[j*2]-c*table[j*2+1]);
    const angle=wave+(.392-j/steps)*a.turn*.84;
    data[k+2]=Math.cos(angle);data[k+3]=Math.sin(angle)
  }
  const mid=offset+4*anchor;
  data[mid]=.5-anchor/steps;data[mid+1]=0;
  for(let k=offset;k<offset+4*steps;k+=4){
    // Visit both branches outwards. No accumulated scaling at the tail.
    const from=k<mid?mid-(k-offset):k,sign=k<mid?-1:1,to=from+sign*4;
    const x=data[from+2]+data[to+2],z=data[from+3]+data[to+3];
    const inv=sign/(steps*Math.hypot(x,z));
    data[to]=data[from]-x*inv;data[to+1]=data[from+1]+z*inv
  }
  const v=offset+4*(steps+1);
  data[v]=.071*Math.sin(a.at*4.44+a.offset)-.044*(a.drive-1);
  data[v+1]=.196*Math.cos(a.at*4.44+a.offset+.18)-.044*a.turn;
  data[v+2]=.108*s*power;
  data[v+3]=Math.sin(a.at*5.61+a.offset);
  data[v+4]=a.variation
}

function validateMesh(actor){
  let base;
  actor.root.traverse(n=>{
    if(!n.isMesh)return;
    if(base||n.isInstancedMesh||n.isSkinnedMesh||n.morphTargetInfluences?.length)
      throw TypeError('Expected one static fish mesh');
    base=n
  });
  const rig=base?.userData?.swim,geo=base?.geometry,attributes=geo?.attributes;
  if(!rig||![rig.length,rig.lambda,rig.freq,rig.amp].every(v=>Number.isFinite(v)&&v>0)||
    !Number.isFinite(rig.snout)||typeof rig.flat!=='boolean'||!geo.index||geo.index.count%3||
    !base.material?.map?.isTexture||!(base.material.alphaTest>0&&base.material.alphaTest<1))
    throw TypeError('Expected a masked fish-kit model with swim metadata');
  for(const name of ['position','normal','_piv','_fin','uv']){
    const a=attributes[name];
    if(!a||a.itemSize!==(name==='uv'?2:3)||!a.count||a.count!==attributes.position.count)
      throw TypeError('Missing fish attribute '+name)
  }
  actor.root.updateMatrixWorld(true);
  const scale=1/rig.length,origin=rig.snout-.5*rig.length;
  const rest=new Matrix4().makeScale(scale,scale,scale)
    .multiply(new Matrix4().makeTranslation(-origin,0,0)).multiply(base.matrixWorld);
  const normal=new Matrix3().getNormalMatrix(rest);
  if(!geo.boundingBox)geo.computeBoundingBox();
  const box=geo.boundingBox.clone().applyMatrix4(rest);
  if(Math.abs(box.min.x+.5)>.08||Math.abs(box.max.x-.5)>.08||
    !(rest.determinant()>0)||!rest.elements.every(Number.isFinite))
    throw RangeError('Expected a +X fish with consistent body length');
  const radius=Math.max(box.min.length(),box.max.length())+.24;
  return {base,rig,rest,normal,pivot:new Vector2(scale,origin*scale),radius,table:anatomy(rig)}
}

const U=value=>({value});
function batch(spec,items,{light,sea,eye,fill}){
  const {base,rest,normal,pivot}=spec;
  const [u,v,w,h,angle=0]=eye||[-10000,-10000,1,1,0];
  const data=new Float32Array(4*width*stride);
  const uniforms={fishToBody:U(rest),fishNormal:U(normal),fishPivot:U(pivot),fishPath:U(data),
    fishEye:U(new Vector4(u,v,1/w,1/h)),fishTilt:U(new Vector2(Math.cos(angle),Math.sin(angle))),
    fishFill:U(fill),fishDetail:U(1)};
  const options={name:'Swimming '+spec.rig.name,uniforms,map:base.material.map,wet:false,
    roughness:.376,metalness:.043,side:DoubleSide,vertexColors:!!base.geometry.attributes.color,
    alphaTest:base.material.alphaTest,vertexHeader:vertex,deform:'fishBend(pos,nor);',fragmentHeader:fragment,
    paint,shade};
  const material=light.surface(sea?sea.surface(options):options);
  const mesh=new InstancedMesh(base.geometry,material,items.length);
  mesh.name=options.name;mesh.frustumCulled=false;mesh.userData.noBake=true;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);mesh.count=0;mesh.visible=false;
  return {mesh,items,data}
}

const defaults={};
function inRange(value,a,b){return Number.isFinite(value)&&value>=a&&value<=b}

/**
 * Bind selected trajectories of a FishSchool to one photo-based ModelAsset.
 * Attach root beside school.root. The caller advances the clock. Each binding
 * pins its borrowed buffers and owns only its instancing and surface resources.
 */
export function bindSchoolModels(school,model,{
  light,sea=null,indices=[0],scale=1,tempo=1,phase=0,eye=null,fill=.38
}={}){
  if(typeof school?.pose!=='function'||!school.root?.isObject3D||!Number.isInteger(school.count)||
    typeof model?.instantiate!=='function'||typeof light?.surface!=='function'||
    (sea!==null&&typeof sea?.surface!=='function'))
    throw TypeError('Expected a school, a model and shared lighting');
  if(!Array.isArray(indices)||!indices.length||indices.length>school.count||
    new Set(indices).size!==indices.length||!indices.every(i=>Number.isInteger(i)&&i>=0&&i<school.count))
    throw RangeError('Expected unique school indices');
  if(!inRange(scale,.001,100)||!inRange(tempo,.01,8)||!inRange(phase,-1e9,1e9)||!inRange(fill,0,2))
    throw RangeError('Invalid swim settings');
  if(eye!==null&&(!Array.isArray(eye)||![4,5].includes(eye.length)||!eye.every(Number.isFinite)||
    !inRange(eye[0],0,1024)||!inRange(eye[1],0,640)||!(eye[2]>0&&eye[3]>0)))
    throw RangeError('Expected eye position and radii on a 1024 x 640 atlas');
  const root=new Group(),view=new View(),batches=[],actor=model.instantiate();
  root.name='School models';root.matrixAutoUpdate=false;root.userData.noBake=true;
  const stats={count:indices.length,visible:0,submitted:0,draws:0,triangles:0,
    bytes:model.memory.total,buffers:0};
  let spec,closed=false;
  try{
    spec=validateMesh(actor);
    const hz=clamp(spec.rig.freq,.31,3.8)*tempo;
    for(let i=0;i<indices.length;i+=width){
      const items=indices.slice(i,i+width).map(k=>motion(k,phase,hz));
      const b=batch(spec,items,{light,sea,eye,fill});
      batches.push(b);root.add(b.mesh);
      stats.buffers+=b.data.byteLength+b.mesh.instanceMatrix.array.byteLength
    }
    stats.bytes+=stats.buffers
  }catch(error){dispose();throw error}
  const matrix=new Matrix4(),side=new Vector3(),up=new Vector3(),size=new Vector3();
  const pose={position:new Vector3(),direction:new Vector3()};
  function update(camera,height=1080,{cull=true,detail=1} = defaults){
    if(closed)throw Error('School binding disposed');
    if(!inRange(height,1,1e8)||!inRange(detail,0,1)||typeof cull!=='boolean'||
      (camera!==undefined&&!camera?.isCamera))throw RangeError('Invalid school view');
    const src=school.root;
    src.updateWorldMatrix(true,false);
    if(root.parent&&root.parent!==src.parent){
      root.parent.updateWorldMatrix(true,false);
      root.matrix.copy(root.parent.matrixWorld).invert().multiply(src.matrixWorld)
    }else root.matrix.copy(root.parent?src.matrix:src.matrixWorld);
    root.matrixWorldNeedsUpdate=true;
    const test=!!camera&&cull;
    if(test)view.update(camera,height,src.matrixWorld);
    stats.visible=stats.submitted=stats.draws=stats.triangles=0;
    for(const {mesh,items,data} of batches){
      let used=0;
      for(const a of items){
        const {position:p,direction:d,size:length}=school.pose(a.index,pose);
        step(a,pose,school.elapsed);
        const unit=length*scale,bound=spec.radius*unit;
        if(test&&(!(view.scale>0)||view.coverage(p.x,p.y,p.z,-bound)<-bound))continue;
        // Right-handed frame, dorsal +Y and snout +X. Bank inward on turns.
        side.set(-d.z,0,d.x);
        if(side.lengthSq()<1e-10)side.set(0,0,1);else side.normalize();
        const roll=-.24*a.turn+.028*Math.sin(a.phase-.7);
        up.crossVectors(side,d).normalize().multiplyScalar(Math.cos(roll)).addScaledVector(side,Math.sin(roll));
        side.crossVectors(d,up).normalize();
        matrix.makeBasis(d,up,side).scale(size.setScalar(unit)).setPosition(p);
        mesh.setMatrixAt(used,matrix);
        path(data,4*stride*used,spec.table,a);
        used++
      }
      mesh.visible=used>0;mesh.count=used;
      if(!used)continue;
      mesh.material.uniforms.fishDetail.value=detail;
      mesh.instanceMatrix.needsUpdate=true;
      stats.visible+=used;stats.submitted+=used;stats.draws++;
      stats.triangles+=used*mesh.geometry.index.count/3
    }
    return stats
  }
  function dispose(){
    if(closed)return;
    closed=true;root.removeFromParent();
    for(const {mesh} of batches){mesh.removeFromParent();mesh.dispose();mesh.material.dispose()}
    batches.length=0;spec=null;actor.dispose();
    stats.visible=stats.submitted=stats.draws=stats.triangles=stats.bytes=stats.buffers=0
  }
  return {root,stats,update,dispose}
}
