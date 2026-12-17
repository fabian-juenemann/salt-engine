import {BufferGeometry,BufferAttribute,DataTexture,LinearFilter,Mesh} from 'three';
import {clamp} from './math.js';

// One RGBA8 upload shares sky rain, square-root encoded depth and two
// signed flow components. Terrain and shallow water use the same mesh,
// so even a basin shallower than the depth-buffer bias cannot flicker.
const header=`
  uniform sampler2D saltRunoff;
  uniform float saltMaxDepth;
  varying float saltSkyCover;
`;
const coat=`
  vec4 water=texture2D(saltRunoff,vUV);
  float thick=water.g*water.g*saltMaxDepth;
  float pool=smoothstep(.00045,.0032,thick);
  float soak=max(saltWet*.84*saltSkyCover*min(1.,.31+water.r*2.7),smoothstep(.0,.00092,thick));
  vec2 footprint=fwidth(P.xz);
  base*=1.-.41*soak;
  rough=mix(rough,.32,soak);
  if(pool>.001){
    // Advect two phases of surface detail. A falling stream stretches the
    // pattern downhill. The oscillating phases agree at the wrap.
    vec2 channel=(water.ba*255.-128.)/127.;
    float force=sat(length(channel));
    vec2 path=channel*.47;
    float phase=fract(saltTime*.74),cycle=fract(phase+.5);
    vec2 q=P.xz*.78;
    float n0=noiseAt(q-path*phase);
    float n1=noiseAt(q-path*cycle);
    float n=mix(n0,n1,abs(phase*2.-1.));
    vec2 uv=P.xz*5.3,cell=floor(uv);
    float id=noiseAt((cell+.5)/128.);
    vec2 spot=fract(uv)-.5-.53*(fract(vec2(31.,97.)*id)-.5);
    float r=length(spot),age=fract(saltTime*1.77+id*57.);
    float band=max(.083,max(footprint.x,footprint.y)*5.3);
    float ring=(1.-smoothstep(.0,band,abs(r-.41*age)))*(.083/band)*(1.-age)*water.r*saltSkyCover;
    float foam=sat(.9*smoothstep(.11,.76,force)*smoothstep(.42,.85,n)+.18*ring);
    vec2 micro=vec2(n-.5,noiseAt(q.yx*.93+saltTime*.043)-.5)*(.028+.19*force);
    vec3 streamN=normalize(vec3(micro.x,1.,micro.y)+vec3(spot.x,0.,spot.y)*ring*2.);
    N=normalize(mix(N,streamN,pool*.964));
    float rayLength=thick*inversesqrt(.4375+.5625*sq(sat(dot(N,V))));
    vec3 transmission=exp(-rayLength*vec3(14.,8.,5.));
    base=mix(base,mix(vec3(.013,.066,.059),base,transmission),pool);
    base+=foam*vec3(.3,.4,.46)*pool;
    rough=mix(rough,.055+.09*force+.19*foam,pool);
  }
`;
export class RunoffLayer{
  constructor(field,lighting,{maxDepth=.44,flowScale=.0018,...surface}={}){
    const {width:w,height:h}=field;
    if(w<2||h<2||!(maxDepth>0&&flowScale>0&&Number.isFinite(maxDepth+flowScale)))throw RangeError('Bad runoff layer');
    const n=w*h,geometry=new BufferGeometry();
    const p=new Float32Array(n*3),uv=new Float32Array(n*2);
    const idx=new (n<=65535?Uint16Array:Uint32Array)((w-1)*(h-1)*6);
    let at=0;
    for(let i=0;i<n;i++){
      const x=i%w,z=Math.floor(i/w);
      p[i*3]=field.x+(x+.5)*field.cellSize;p[i*3+2]=field.z+(z+.5)*field.cellSize;
      uv[2*i]=(x+.5)/w;uv[2*i+1]=(z+.5)/h;
      if(x<w-1&&z<h-1){
        idx[at++]=i;idx[at++]=i+w;idx[at++]=i+1;
        idx[at++]=i+1;idx[at++]=i+w;idx[at++]=i+w+1
      }
    }
    geometry.setAttribute('position',new BufferAttribute(p,3));
    geometry.setAttribute('uv',new BufferAttribute(uv,2));
    geometry.setAttribute('skyCover',new BufferAttribute(new Uint8Array(n),1,true));
    geometry.setIndex(new BufferAttribute(idx,1));
    this.field=field;this.maxDepth=maxDepth;this.flowScale=flowScale;
    const fieldMap=this.texture=new DataTexture(new Uint8Array(n*4),w,h);
    fieldMap.magFilter=fieldMap.minFilter=LinearFilter;fieldMap.generateMipmaps=false;
    fieldMap.name='Salt runoff and rain';
    const material=lighting.surface({name:'Rainwater on terrain',...surface,wet:false,wetLayer:true,
      uniforms:{...surface.uniforms,saltRunoff:{value:fieldMap},saltMaxDepth:{value:maxDepth}},
      vertexHeader:header+'attribute float skyCover;'+(surface.vertexHeader||''),
      deform:`saltSkyCover=skyCover; float runoffG=textureLod(saltRunoff,uv,0.).g; pos.y+=runoffG*runoffG*saltMaxDepth;`+(surface.deform||''),
      fragmentHeader:header+(surface.fragmentHeader||''),coat:(surface.coat||'')+coat});
    this.mesh=new Mesh(geometry,material);
    this.uploads=0;this.bytes=fieldMap.image.data.byteLength;
    this.syncGround();this.update(0)
  }
  // Match the exact diagonal and cell centres used by the index buffer. On
  // request include the displayed quantised water height instead of raw depth.
  heightAt(x,z,water=true){
    const {width:w,height:h,x:x0,z:z0,cellSize:s}=this.field;
    const px=clamp((x-x0)/s-.5,0,w-1),pz=clamp((z-z0)/s-.5,0,h-1);
    const i=Math.min(w-2,Math.floor(px)),j=Math.min(h-2,Math.floor(pz));
    const u=px-i,v=pz-j,lo=u+v<=1,k=j*w+i;
    const a=lo?k:k+w+1,b=k+1,c=k+w;
    const p=this.mesh.geometry.attributes.position.array,m=this.texture.image.data;
    const wa=Math.abs(1-u-v),wb=lo?u:1-v,wc=lo?v:1-u;
    const y=wa*p[3*a+1]+wb*p[3*b+1]+wc*p[3*c+1];
    if(!water)return y;
    return y+this.maxDepth/65025*(wa*m[4*a+1]**2+wb*m[4*b+1]**2+wc*m[4*c+1]**2)
  }
  syncGround(){
    const geo=this.mesh.geometry,p=geo.attributes.position,data=this.field.terrain;
    for(let i=0;i<data.length;i++)p.array[3*i+1]=data[i];
    p.needsUpdate=true;geo.computeVertexNormals();geo.computeBoundingSphere();
    geo.boundingSphere.radius+=this.maxDepth;this.field.invalidate();
    return this
  }
  update(rain=0){
    const grid=this.field,n=grid.depth.length;
    const scalar=typeof rain==='number';
    if(scalar?!Number.isFinite(rain):!rain||rain.length!==n)throw RangeError('Bad rain coverage');
    if(scalar&&this.rain===rain&&this.version===grid.revision)return false;
    if(!scalar)for(let i=0;i<n;i++)if(!Number.isFinite(rain[i]))throw RangeError('Bad rain coverage');
    if(this.cachedCovers!==grid.catchments.length){
      const cover=this.mesh.geometry.attributes.skyCover;
      for(let i=0;i<n;i++)cover.array[i]=Math.round(255*grid.skyAt(i));
      cover.needsUpdate=true;this.cachedCovers=grid.catchments.length
    }
    this.rain=scalar?rain:null;this.version=grid.revision;
    const a=this.texture.image.data,f=63.5/this.flowScale,d=1/this.maxDepth,w=grid.width;
    let changed=false;
    for(let i=0;i<n;i++){
      const k=i*4;
      const r=Math.round(255*clamp(scalar?rain:rain[i]));
      const h=Math.round(255*Math.sqrt(Math.min(1,d*grid.depth[i])));
      // Centre signed edge fluxes before filtering across cells.
      const u=Math.round(clamp(128+(grid.flowX[i]+(i%w?grid.flowX[i-1]:0))*f,1,255));
      const v=Math.round(clamp(128+(grid.flowZ[i]+(i>=w?grid.flowZ[i-w]:0))*f,1,255));
      if(a[k]!==r||a[k+1]!==h||a[k+2]!==u||a[k+3]!==v){
        a[k]=r;a[k+1]=h;a[k+2]=u;a[k+3]=v;changed=true
      }
    }
    if(changed){this.texture.needsUpdate=true;this.uploads++}
    return changed
  }
  dispose(){
    this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();this.texture.dispose()
  }
}
