import {
  DepthTexture,OrthographicCamera,WebGLRenderTarget,LinearFilter,UnsignedIntType,
  LessEqualCompare,MeshDepthMaterial,Matrix4,Vector2,Vector3,DoubleSide,RGDepthPacking,RGFormat,RedFormat,NearestFilter,Color
} from 'three';
const axisX=new Vector3(),axisY=new Vector3();

// An orthographic shadow map with an explicit caster layer. Static lights may be cached indefinitely.
// For animated/skinned alpha-tested imported assets the regular Three shadow path remains available.
export class SunCache{
  constructor({size=1024,span=18,depth=65,layer=11,bias=.00045,strength=1,interval=0,penumbra=0,maxRadius=9}={}){
    if(!(size>=16&&size<=8192&&span>0&&depth>0))throw RangeError('Invalid shadow map');
    this.size=size|0;this.span=span;this.depth=depth;this.layer=layer;this.interval=interval;
    const tex=new DepthTexture(this.size,this.size,UnsignedIntType);
    tex.compareFunction=LessEqualCompare;tex.minFilter=tex.magFilter=LinearFilter;
    this.contact=penumbra>0;this.clear=new Color();
    this.target=new WebGLRenderTarget(this.size,this.size,{depthTexture:tex,depthBuffer:true,stencilBuffer:false,generateMipmaps:false,
      format:this.contact?RGFormat:RedFormat,minFilter:NearestFilter,magFilter:NearestFilter});
    this.target.texture.name='Sun depth attachment';
    this.camera=new OrthographicCamera(-span*.5,span*.5,span*.5,-span*.5,.1,depth);
    this.camera.layers.set(layer);this.material=new MeshDepthMaterial({side:DoubleSide});
    this.material.colorWrite=this.contact;
    if(this.contact)this.material.depthPacking=RGDepthPacking;
    this.uniforms={saltDepth:{value:tex},saltShadowVP:{value:new Matrix4()},saltShadowBias:{value:bias},saltShadowPower:{value:strength},
      saltShadowStep:{value:new Vector2(1/this.size,1/this.size)},
      saltShadowX:{value:new Vector3()},saltShadowY:{value:new Vector3()}};
    if(this.contact)Object.assign(this.uniforms,{saltBlocker:{value:this.target.texture},
      saltPenumbra:{value:new Vector2(penumbra*this.size*(this.depth-.1)/this.span,maxRadius)}});
    this.penumbra=penumbra;
    this.lastTime=-Infinity;this.dirty=true;this.count=0;this.direction=new Vector3();this.anchor=new Vector3()
  }
  cast(root,enabled=true){
    root.traverse(o=>{if(o.isMesh){if(enabled)o.layers.enable(this.layer);else o.layers.disable(this.layer)}});
    this.dirty=true;return this
  }
  invalidate(){this.dirty=true;return this}
  update(renderer,scene,sun,center,time=0,force=false){
    const c=this.camera,texel=this.span/this.size;
    const moved=this.anchor.distanceToSquared(center)>texel*texel||this.direction.distanceToSquared(sun)>1e-8;
    if(!this.dirty&&!force){
      if(this.interval===Infinity&&!moved)return false;
      if(time>=this.lastTime&&time-this.lastTime<this.interval&&(!moved||this.interval!==Infinity))return false;
    }
    if(this.contact){this.uniforms.saltPenumbra.value.x=this.penumbra*this.size*(this.depth-.1)/this.span;renderer.getClearColor(this.clear)}
    const alpha=renderer.getClearAlpha(),target=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel(),
      old=scene.overrideMaterial,bg=scene.background,auto=renderer.autoClear,xr=renderer.xr.enabled;
    this.anchor.copy(center);this.direction.copy(sun);
    c.position.copy(center).addScaledVector(sun,this.depth*.46);c.up.set(0,1,0);if(Math.abs(sun.y)>.999)c.up.set(0,0,1);
    c.lookAt(center);c.updateMatrixWorld(true);
    axisX.setFromMatrixColumn(c.matrixWorld,0);axisY.setFromMatrixColumn(c.matrixWorld,1);
    const x=center.dot(axisX),y=center.dot(axisY);
    const slope=this.span/(this.depth-.1);
    this.uniforms.saltShadowX.value.copy(axisX).multiplyScalar(slope);this.uniforms.saltShadowY.value.copy(axisY).multiplyScalar(slope);
    c.position.addScaledVector(axisX,Math.round(x/texel)*texel-x);
    c.position.addScaledVector(axisY,Math.round(y/texel)*texel-y);c.updateMatrixWorld(true);
    this.uniforms.saltShadowVP.value.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
    try{
      renderer.xr.enabled=false;renderer.autoClear=false;scene.overrideMaterial=this.material;scene.background=null;
      renderer.setRenderTarget(this.target);
      if(this.contact)renderer.setClearColor(0xffffff,1);
      renderer.clear(this.contact,true,false);renderer.render(scene,c);
      this.lastTime=time;this.dirty=false;this.count++
    }finally{
      if(this.contact)renderer.setClearColor(this.clear,alpha);
      renderer.setRenderTarget(target,face,mip);scene.overrideMaterial=old;scene.background=bg;renderer.autoClear=auto;renderer.xr.enabled=xr
    }
    return true
  }
  dispose(){this.target.dispose();this.material.dispose()}
}
