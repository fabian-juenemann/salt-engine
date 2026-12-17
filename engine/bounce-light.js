import {Color,Vector4} from 'three';
import {hookMaterial} from './material-hooks.js';

// Diffuse fill from an artist-placed disk or sphere. No extra pass or texture.
// This represents a single bounce. AO can attenuate it but thin walls cannot
// block it. Choose a short range to avoid leakage into adjacent rooms.
// The loop over the sources adds irradiance to incomingBounce from P and N (world space).
const loop=(capacity,sat)=>`  for(int i=0;i<${capacity};i++){
    vec4 lightColor=saltBounceCol[i];
    vec4 pos=saltBouncePos[i];
    vec3 delta=P-pos.xyz;
    float d2=dot(delta,delta), q=d2*pos.w;
    if(lightColor.w>0. && q<1.){
      vec4 dir=saltBounceDir[i];
      float radius=dir.w, r2=radius*radius;
      bool disk=dot(dir.xyz,dir.xyz)>.5;
      vec3 toSource=-delta;
      float h=dot(delta,dir.xyz);
      if(disk){
        vec3 onPlane=delta-dir.xyz*h;
        toSource+=onPlane*min(1.,.7*radius*inversesqrt(max(1.e-6,dot(onPlane,onPlane))));
      }
      float spot2=dot(toSource,toSource);
      float sinAngle=radius*inversesqrt(spot2+r2);
      float emitFactor=disk?smoothstep(0.,max(.01,.38*radius),h):1.;
      toSource-=dir.xyz*(.12*radius);
      float cosine=dot(N,toSource)*inversesqrt(max(1.e-6,dot(toSource,toSource)));
      float wrap=.06+.48*sinAngle;
      float form=${sat}((cosine+wrap)/(1.+wrap));
      float att=sinAngle*(1.-q*q);
      incomingBounce+=lightColor.rgb*(att*att*emitFactor*form/(1.+wrap));
    }
  }
`;
const apply=capacity=>`
{
  vec3 incomingBounce=vec3(0.);
  float visibility=sat(ao);
${loop(capacity,'sat')}  color+=incomingBounce*base*(1.-metal)*visibility;
}
`;

function check(i,n){
  if(!Number.isInteger(i)||i<0||i>=n)throw RangeError('Bad bounce index');
}
function finite3(x,y,z){
  return Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(z)&&Number.isFinite(Math.fround(x))&&Number.isFinite(Math.fround(y))&&Number.isFinite(Math.fround(z))
}

export class BounceLight {
  constructor({lamp=null,capacity=2}={}){
    if(!Number.isInteger(capacity)||capacity<1||capacity>4)
      throw RangeError('Expected one to four bounce sources');
    this.capacity=capacity;
    const vectors=()=>Array.from({length:capacity},()=>new Vector4(0,0,0,0));
    this._pos=vectors();this._dir=vectors();this._col=vectors();
    const own={
      saltBouncePos:{value:this._pos},
      saltBounceDir:{value:this._dir},
      saltBounceCol:{value:this._col}
    };
    for(const key of Object.keys(own)){
      if(lamp?.uniforms?.[key])throw Error('Repeated bounce uniform '+key)
    }
    this.uniforms={...lamp?.uniforms,...own};
    this.header=(lamp?.header??'')+`\nuniform vec4 saltBouncePos[${capacity}],saltBounceDir[${capacity}],saltBounceCol[${capacity}];\n`;
    this.apply=(lamp?.apply??'')+apply(capacity);
  }

  set(index,position,normal,linearRGB,power,radius,range){
    check(index,this.capacity);
    if(!Number.isFinite(power)||power<0||!Number.isFinite(radius)||radius<0||
       !Number.isFinite(range)||range<1e-4)throw RangeError('Invalid bounce settings');
    if(power===0||radius===0)return this.clear(index);
    const x=position.x??position[0],y=position.y??position[1],z=position.z??position[2];
    const nx=normal==null?0:normal.x??normal[0],ny=normal==null?0:normal.y??normal[1],nz=normal==null?0:normal.z??normal[2];
    const r=linearRGB.r??linearRGB[0],g=linearRGB.g??linearRGB[1],b=linearRGB.b??linearRGB[2];
    if(!finite3(x,y,z)||!finite3(nx,ny,nz)||!finite3(r,g,b)||r<0||g<0||b<0||
      !finite3(r*power,g*power,b*power))throw RangeError('Invalid bounce vector');
    const scale=1/(Math.hypot(nx,ny,nz)||1);
    this._pos[index].set(x,y,z,1/(range*range));
    this._dir[index].set(nx*scale,ny*scale,nz*scale,Math.max(radius,.001));
    this._col[index].set(r*power,g*power,b*power,1);
    return this
  }

  clear(index){
    check(index,this.capacity);
    this._col[index].set(0,0,0,0);
    return this
  }
  dispose(){for(let i=0;i<this.capacity;i++)this.clear(i)}
}

// ---------------------------------------------------------------------------------------------------------------------
// AutoColorBounce (Salt 2.0 M3): sunlit or glowing objects tint their surroundings. A CPU tracker picks the 1..4
// sources that matter most near the camera (bright, close, in range) and writes their exitance into bounce slots
// every frame: M = albedo * E_sun * max(0, n.l) + PI * emissive, all linear. PI turns Three's emissive radiance into
// exitance, so an emissive patch bounces like a lit patch of the same on-screen brightness. A source without a
// normal is a sphere: its mean cosine to the sun is 1/4. apply() wraps RE_IndirectDiffuse (the chain pattern of
// material-hooks.js): the wrapper adds the bounce (the BounceLight loop) to the irradiance it is handed and calls the
// previous RE_IndirectDiffuse. So IndirectLight, which zeroes the summed irradiance before lights_fragment_end, cannot
// erase it in either hook order, and the VisBuffer AO (its own wrapper, saltVisAoTerm, outside or inside this one)
// and Three's aoMap (aomap_fragment, on reflectedLight.indirectDiffuse) darken it like any other indirect light.
// 0 texture units, 0 passes.
// The slots live in Float32Arrays (Three uploads a flat array as is): a double written to a Three vector can be a
// new heap number in V8, a typed array store never is. The BounceLight (the bounce getter, for lighting.js and
// lightMaterials) is synced only once it is asked for, and only values that changed are written.
const AUTO_ID='salt-auto-bounce';
const AUTO_TAIL='const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, '+
  'const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight';
const AUTO_CALL='geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight';
const SPHERE_COS=.25;
const OWNERS=new WeakMap();
// Per source: position (0-2), world normal (3-5), exitance (6-8), fade (9), score (10).
const REC=11;
const now=()=>globalThis.performance?.now?.()??0;
function colorOf(value,name){
  if(value==null)return null;
  if(value.isColor)return value.clone();
  if(Array.isArray(value)||ArrayBuffer.isView(value)){
    if(value.length!==3||![...value].every(v=>Number.isFinite(v)&&v>=0))throw RangeError(`Bad ${name}`);
    return new Color().setRGB(value[0],value[1],value[2]);
  }
  if(typeof value==='number'||typeof value==='string')return new Color(value);
  throw TypeError(`Expected a Color, a linear [r, g, b] or a hex value for ${name}`);
}

export class AutoColorBounce{
  constructor({capacity=4,range=8,power=.8,bounce=null}={}){
    if(!Number.isInteger(capacity)||capacity<1||capacity>4)throw RangeError('Expected one to four bounce sources');
    if(!(Number.isFinite(range)&&range>0))throw RangeError('Bad bounce range');
    if(!(Number.isFinite(power)&&power>=0))throw RangeError('Bad bounce power');
    if(bounce!=null&&!(bounce instanceof BounceLight))throw TypeError('Expected a BounceLight');
    if(bounce&&bounce.capacity<capacity)throw RangeError('The BounceLight has fewer slots than capacity');
    this._bounce=bounce;this.capacity=capacity;this.range=range;this.power=power;this.disposed=false;
    this._sources=[];this._records=new Map();this._materials=new Map();
    this._top=new Int32Array(capacity);this._score=new Float64Array(capacity);
    this._pos=new Float32Array(4*capacity);this._dir=new Float32Array(4*capacity);this._col=new Float32Array(4*capacity);
    this._stats=new Float64Array(1);
    this.active=0;this.updates=0;
    this.materialUniforms={saltBouncePos:{value:this._pos},saltBounceDir:{value:this._dir},saltBounceCol:{value:this._col}};
    this._pars=`
uniform vec4 saltBouncePos[${capacity}],saltBounceDir[${capacity}],saltBounceCol[${capacity}];
#if defined( RE_IndirectDiffuse )
void saltAutoBounceIndirectDiffuse( const in vec3 irradiance, ${AUTO_TAIL} ) {
  vec3 P=(geometryPosition-viewMatrix[3].xyz)*mat3(viewMatrix);
  vec3 N=normalize(geometryNormal*mat3(viewMatrix));
  vec3 incomingBounce=vec3(0.);
${loop(capacity,'saturate')}  RE_IndirectDiffuse( irradiance+incomingBounce, ${AUTO_CALL} );
}
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse saltAutoBounceIndirectDiffuse
#endif
`;
  }
  /** The BounceLight these slots drive (for lighting.js surfaces and lightMaterials); synced from its first use. */
  get bounce(){
    if(!this._bounce){this._bounce=new BounceLight({capacity:this.capacity});this._sync()}
    return this._bounce
  }
  get sources(){return this._sources.length}
  /** CPU time of a recent update in milliseconds (every 32nd update is timed). */
  get lastMs(){return this._stats[0]}

  /**
   * Track an object as a bounce source. albedo and emissive default to its material (color, emissive *
   * emissiveIntensity, read every update); radius to its bounding sphere; normal (object space) null is a sphere.
   * reach is how far its light goes, in metres (default 6 radii, at least 1).
   */
  add(object,{albedo=null,emissive=null,radius,normal=null,reach,power=1}={}){
    if(this.disposed)throw Error('AutoColorBounce was disposed');
    if(!object?.isObject3D)throw TypeError('AutoColorBounce.add expects an Object3D');
    if(radius===undefined){
      const g=object.geometry;
      if(g&&!g.boundingSphere)g.computeBoundingSphere?.();
      radius=g?.boundingSphere?.radius||.5;
    }
    if(!(Number.isFinite(radius)&&radius>0))throw RangeError('Bad bounce radius');
    reach??=Math.max(1,6*radius);
    if(!(Number.isFinite(reach)&&reach>=1e-4)||!(Number.isFinite(power)&&power>=0))throw RangeError('Bad bounce reach or power');
    let n=null;
    if(normal!=null){
      const x=normal.x??normal[0],y=normal.y??normal[1],z=normal.z??normal[2],l=Math.hypot(x,y,z);
      if(!(Number.isFinite(l)&&l>0))throw RangeError('Bad bounce normal');
      n=new Float64Array([x/l,y/l,z/l]);
    }
    const a=colorOf(albedo,'albedo'),e=colorOf(emissive,'emissive');
    let rec=this._records.get(object);
    if(!rec){
      rec={object,albedo:null,emissive:null,normal:null,radius,reach,power,f:new Float64Array(REC)};
      this._records.set(object,rec);this._sources.push(rec);
    }
    rec.albedo=a;rec.emissive=e;rec.normal=n;rec.radius=radius;rec.reach=reach;rec.power=power;
    return this
  }
  remove(object){
    const rec=this._records.get(object);
    if(!rec)return false;
    this._records.delete(object);this._sources.splice(this._sources.indexOf(rec),1);
    return true
  }

  /** Pick the top sources near the camera and write the bounce slots. No allocation. */
  update(camera,sunLight=null){
    if(this.disposed)return this;
    // performance.now() returns a fresh heap number: time one update in 32.
    const timed=(this.updates&31)===0,t0=timed?now():0;
    let er=0,eg=0,eb=0,lx=0,ly=0,lz=0;
    if(sunLight&&sunLight.visible!==false&&sunLight.intensity>0){
      let s=sunLight.matrixWorld.elements,t=sunLight.target?.matrixWorld.elements;
      lx=s[12]-(t?t[12]:0);ly=s[13]-(t?t[13]:0);lz=s[14]-(t?t[14]:0);
      let len=(lx*lx+ly*ly+lz*lz)**.5;
      if(len===0){
        // Frame 0: no render has updated the world matrices yet (a target outside the scene never gets one).
        sunLight.updateWorldMatrix?.(true,false);sunLight.target?.updateWorldMatrix?.(true,false);
        s=sunLight.matrixWorld.elements;t=sunLight.target?.matrixWorld.elements;
        lx=s[12]-(t?t[12]:0);ly=s[13]-(t?t[13]:0);lz=s[14]-(t?t[14]:0);
        len=(lx*lx+ly*ly+lz*lz)**.5;
      }
      if(len>0){
        lx/=len;ly/=len;lz/=len;
        const k=sunLight.intensity,c=sunLight.color;er=c.r*k;eg=c.g*k;eb=c.b*k;
      }
    }
    let cx=0,cy=0,cz=0;
    if(camera?.matrixWorld){const m=camera.matrixWorld.elements;cx=m[12];cy=m[13];cz=m[14]}
    const cap=this.capacity,top=this._top,score=this._score,range=this.range,list=this._sources;
    let chosen=0;
    for(let i=0;i<list.length;i++){
      const rec=list[i],obj=rec.object,f=rec.f;
      f[10]=0;
      if(obj.visible===false)continue;
      const m=obj.matrixWorld.elements;
      const px=m[12],py=m[13],pz=m[14],r=rec.radius;
      const dx=px-cx,dy=py-cy,dz=pz-cz,d2=dx*dx+dy*dy+dz*dz,dist=d2**.5;
      if(dist-r>range)continue;
      const mat=Array.isArray(obj.material)?obj.material[0]:obj.material;
      const a=rec.albedo??mat?.color,e=rec.emissive??mat?.emissive,ek=rec.emissive?1:mat?.emissiveIntensity??1;
      let cos=SPHERE_COS,nx=0,ny=0,nz=0;
      const nl=rec.normal;
      if(nl){
        // transformDirection: the upper 3x3 of matrixWorld, normalized.
        nx=m[0]*nl[0]+m[4]*nl[1]+m[8]*nl[2];ny=m[1]*nl[0]+m[5]*nl[1]+m[9]*nl[2];nz=m[2]*nl[0]+m[6]*nl[1]+m[10]*nl[2];
        const nn=(nx*nx+ny*ny+nz*nz)**.5;
        if(nn>0){nx/=nn;ny/=nn;nz/=nn}
        cos=nx*lx+ny*ly+nz*lz;if(cos<0)cos=0;
      }
      const ar=a?a.r:.5,ag=a?a.g:.5,ab=a?a.b:.5,pe=e?Math.PI*ek:0;
      const mr=ar*er*cos+(e?e.r*pe:0),mg=ag*eg*cos+(e?e.g*pe:0),mb=ab*eb*cos+(e?e.b*pe:0);
      const lum=.2126*mr+.7152*mg+.0722*mb;
      if(!(lum>0))continue;
      // Fade out over the last quarter of the range (no pop at the edge).
      let fade=(dist-r-.75*range)/(.25*range);
      fade=fade<0?0:fade>1?1:fade;fade=1-fade*fade*(3-2*fade);
      const s=lum*rec.power*fade*r*r/(d2>r*r?d2:r*r);
      if(!(s>0))continue;
      f[0]=px;f[1]=py;f[2]=pz;f[3]=nx;f[4]=ny;f[5]=nz;f[6]=mr;f[7]=mg;f[8]=mb;f[9]=fade;f[10]=s;
      // Insertion into the sorted top list (descending).
      let at=chosen<cap?chosen:cap-1;
      if(chosen===cap&&s<=score[at])continue;
      while(at>0&&score[at-1]<s){score[at]=score[at-1];top[at]=top[at-1];at--}
      score[at]=s;top[at]=i;
      if(chosen<cap)chosen++;
    }
    const P=this._pos,D=this._dir,C=this._col;
    for(let k=0;k<chosen;k++){
      const rec=list[top[k]],f=rec.f,o=4*k,g=this.power*rec.power*f[9],reach=rec.reach;
      P[o]=f[0];P[o+1]=f[1];P[o+2]=f[2];P[o+3]=1/(reach*reach);
      D[o]=f[3];D[o+1]=f[4];D[o+2]=f[5];D[o+3]=rec.radius>.001?rec.radius:.001;
      C[o]=f[6]*g;C[o+1]=f[7]*g;C[o+2]=f[8]*g;C[o+3]=g>0?1:0;
    }
    for(let k=chosen;k<cap;k++){const o=4*k;C[o]=0;C[o+1]=0;C[o+2]=0;C[o+3]=0}
    this.active=chosen;this.updates++;
    if(this._bounce)this._sync();
    if(timed)this._stats[0]=now()-t0;
    return this
  }
  // Copy the slots into the BounceLight, writing only changed values.
  _sync(){
    const b=this._bounce,P=this._pos,D=this._dir,C=this._col;
    // Slots past this.capacity of a larger shared BounceLight stay the caller's.
    for(let k=0;k<this.capacity;k++){
      const o=4*k,p=b._pos[k],d=b._dir[k],c=b._col[k];
      if(p.x!==P[o])p.x=P[o];if(p.y!==P[o+1])p.y=P[o+1];if(p.z!==P[o+2])p.z=P[o+2];if(p.w!==P[o+3])p.w=P[o+3];
      if(d.x!==D[o])d.x=D[o];if(d.y!==D[o+1])d.y=D[o+1];if(d.z!==D[o+2])d.z=D[o+2];if(d.w!==D[o+3])d.w=D[o+3];
      if(c.x!==C[o])c.x=C[o];if(c.y!==C[o+1])c.y=C[o+1];if(c.z!==C[o+2])c.z=C[o+2];if(c.w!==C[o+3])c.w=C[o+3];
    }
  }
  /** The object in slot k after the last update, or null. */
  slot(k){return k>=0&&k<this.active?this._sources[this._top[k]]?.object??null:null}

  /**
   * Add the bounce to a MeshStandardMaterial or MeshPhysicalMaterial: 0 texture units. apply() twice returns the
   * same handle.
   */
  apply(material){
    if(this.disposed)throw Error('AutoColorBounce was disposed');
    if(!material?.isMeshStandardMaterial)throw TypeError('AutoColorBounce.apply expects a MeshStandardMaterial or MeshPhysicalMaterial');
    const known=this._materials.get(material);
    if(known)return known;
    const owner=OWNERS.get(material);
    if(owner&&owner!==this)throw Error('AutoColorBounce.apply: the material already reads another bounce tracker');
    const hook=hookMaterial(material,AUTO_ID,patch=>patch.uniforms(this.materialUniforms)
      .fragment('lights_physical_pars_fragment',this._pars));
    const handle={material,id:AUTO_ID,
      get active(){return hook.active},
      remove:()=>{
        if(this._materials.get(material)!==handle)return false;
        this._materials.delete(material);OWNERS.delete(material);
        return hook.remove()
      }};
    this._materials.set(material,handle);OWNERS.set(material,this);
    return handle
  }
  unapply(material){return this._materials.get(material)?.remove()??false}
  report(){
    const slots=[];
    for(let k=0;k<this.active;k++){
      const rec=this._sources[this._top[k]],o=4*k;
      slots.push({object:rec.object,score:rec.f[10],color:[this._col[o],this._col[o+1],this._col[o+2]]});
    }
    return {capacity:this.capacity,range:this.range,power:this.power,sources:this._sources.length,active:this.active,
      materials:this._materials.size,units:0,ms:this.lastMs,updates:this.updates,slots,disposed:this.disposed}
  }
  dispose(){
    if(this.disposed)return;
    for(const handle of [...this._materials.values()])handle.remove();
    this._col.fill(0);
    if(this._bounce)for(let k=0;k<this.capacity;k++)this._bounce.clear(k);
    this._sources.length=0;this._records.clear();this.active=0;this.disposed=true;
  }
}
export function createAutoColorBounce(options){return new AutoColorBounce(options)}
export const AUTO_BOUNCE_ID=AUTO_ID;
