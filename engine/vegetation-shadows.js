import {DynamicDrawUsage,InstancedMesh} from 'three';
import {uploadInstances} from './crowd-stream.js';

// Keep the normal per-eye LODs untouched. Compact only the existing
// animated caster, in original order, for one orthographic SunCache.
export class VegetationShadows{
  constructor(field,shadow,center,{slack=.027,name='Vegetation shadow window'}={}){
    if(!field?.group||field.closed||field.lighting.shadow!==shadow||!shadow?.camera||
       !Number.isFinite(center?.x+center?.z))throw TypeError('Expected vegetation, its SunCache and an XZ center');
    if(!Number.isFinite(slack)||slack<0||slack>1)throw RangeError('Expected angular slack from 0 to 1');
    this.field=field;this.shadow=shadow;this.center=center;this.slack=slack;
    this._name=name;this._writes=0;this._total=-1;this._mesh=null;
    const source=this._source=field.caster;
    if(!source)return;
    if(!source.visible||!source.layers.isEnabled(shadow.layer)||source.layers.isEnabled(0))
      throw Error('A visible, dedicated vegetation caster is required');
    const p=source.geometry.attributes.position;
    let radius=0;
    for(let i=0;i<p.count;i++)radius=Math.max(radius,Math.hypot(p.getX(i),p.getZ(i)));
    // Vegetation clamps wind and brush to one. The final term covers
    // normalized trail drag at full pressure, including the radial mix.
    this._reach=radius+source.material.uniforms.flex.value*(1.18+1.75+1.28);
    this._reserve(source.count);
    source.visible=false
  }
  _reserve(count){
    const src=this._source,old=this._mesh;
    const mesh=this._mesh=new InstancedMesh(src.geometry,src.material,count);
    mesh.name=this._name;mesh.frustumCulled=false;mesh.userData.noBake=true;
    mesh.layers.set(this.shadow.layer);mesh.count=0;mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    if(old){old.removeFromParent();old.dispose()}
    this.field.group.add(mesh)
  }
  update(sun){
    const source=this._source;
    if(!source||this.field.closed)return false;
    if(!Number.isFinite(sun?.x+sun?.z+sun?.y+this.center.x+this.center.z))
      throw RangeError('Expected a finite sun and shadow center');
    const group=this.field.group;
    group.updateWorldMatrix(true,false);
    const m=group.matrixWorld.elements;
    const cx=this.center.x-m[12],cz=this.center.z-m[14];
    // Near the zenith SunCache changes its up axis. Transformed root
    // groups other than translation also conservatively keep every blade.
    const norm=Math.hypot(sun.x,sun.z);
    const cull=norm>.045&&Math.abs(sun.y)<=.999&&m[0]===1&&m[5]===1&&m[10]===1&&
      !m[1]&&!m[2]&&!m[4]&&!m[6]&&!m[8]&&!m[9];
    const ax=cull?sun.z/norm:0,az=cull?-sun.x/norm:0;
    const matrix=source.instanceMatrix,slack=this.slack;
    if(this._total===source.count&&this._version===matrix.version&&cx===this._cx&&cz===this._cz&&
       (ax===this._ax&&az===this._az||Math.hypot(this._ax-ax,this._az-az)<slack))return false;
    this._ax=ax;this._az=az;this._cx=cx;this._cz=cz;
    this._total=source.count;this._version=matrix.version;
    if(source.count>this._mesh.instanceMatrix.count)
      this._reserve(Math.min(this.field.capacity,Math.ceil(source.count*1.5)));
    const src=matrix.array,dst=this._mesh.instanceMatrix;
    const clip=this.shadow.span*(.5+1/this.shadow.size);
    let used=0;
    for(let i=0;i<source.count*16;i+=16){
      const x=src[i+12]-cx,z=src[i+14]-cz;
      const r=this._reach*src[i+5]+slack*(Math.abs(x)+Math.abs(z));
      if(Math.abs(x*ax+z*az)>clip+r)continue;
      for(let j=0;j<16;j++)dst.array[used++]=src[i+j]
    }
    this._mesh.count=used/16;
    uploadInstances(dst,this._mesh.count);
    // Vegetation normally arms incremental change tracking on first GPU
    // upload. The borrowed caster is hidden, so consume its edits here.
    matrix.clearUpdateRanges();source.userData.full=false;
    this._writes++;
    return true
  }
  report(){
    return {kept:this._mesh?.count??0,total:this._source?.count??0,writes:this._writes}
  }
  dispose(){
    if(!this._mesh)return;
    this._mesh.removeFromParent();this._mesh.dispose();this._mesh=null;
    const src=this._source;
    src.visible=true;src.userData.full=true;
    src.instanceMatrix.clearUpdateRanges();src.instanceMatrix.needsUpdate=true;
    this._source=null
  }
}
