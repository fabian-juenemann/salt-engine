import {
  Box3, DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, ShaderMaterial, Sphere, Vector3, Vector4
} from 'three';
import {lightGLSL,outputGLSL} from './lighting.js';
import {StripMask} from './strip-mask.js';

// Mask chart coordinates refer to world XZ. The sun projects a single
// soft capsule per plant. The texture and all its mipmaps upload once.
const density=(coverage,at)=>Math.floor(coverage*(187+58*Math.cos(at*6.28)));
export function canopyMask(sun,{left,back,width,length,maxWidth=1024,maxHeight=1280}){
  if(![sun.x,sun.y,sun.z,left,back,width,length].every(Number.isFinite)||width<=0||length<=0)
    throw RangeError('Invalid canopy bounds');
  const w=Math.min(maxWidth,Math.ceil(width)),h=Math.min(maxHeight,Math.ceil(length));
  const mask=new StripMask({width:w,height:h,mipmaps:true});
  const sx=mask.width/width,sz=mask.height/length;
  function shade(x,z,height,span){
    const scale=-height*.73/Math.max(.22,sun.y);
    mask.capsule((x-left)*sx,(z-back)*sz,sun.x*scale*sx,sun.z*scale*sz,Math.max(1.6,span*.54),density,.01)
  }
  return {map:mask.texture,shade,offset:new Vector4(left,back,1/width,1/length),dispose(){mask.dispose()}}
}

// Shared with dual-view atlases. At the pole there is no horizontal
// bearing, so the fallback supplies a finite perpendicular direction.
export const canopyVertexGLSL=`
vec3 canopyRight(vec3 eye){
  vec3 right=vec3(eye.z,0.,-eye.x);
  return dot(right,right)>.00001?normalize(right):vec3(1.,0.,0.);
}
`;
export const canopyFragmentGLSL=`
vec4 canopyPair(sampler2D atlas,vec2 uv,float top){
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  if(top>=1.)return textureGrad(atlas,uv,dx,dy);
  vec4 side=textureGrad(atlas,uv+vec2(0.,.5),dx,dy);
  if(top<=0.)return side;
  return mix(side,textureGrad(atlas,uv,dx,dy),top);
}
`;

const noPick=()=>{};
function material(light,atlas,cutoff){
  return new ShaderMaterial({name:'Axial canopy cards',
    side:DoubleSide,uniforms:{...light.uniforms,leaves:{value:atlas},cutoff:{value:cutoff}},
    vertexShader:canopyVertexGLSL+`
      attribute vec3 anchor,sizeGain;
      attribute vec4 crop;
      uniform float saltTime;
      uniform vec3 saltSun,saltWind;
      varying vec3 vTint,vWorld;
      varying vec2 vUV;
      void main(){
        vec3 right=canopyRight(cameraPosition-anchor);
        vec2 face=vec2(-right.z,right.x);
        vec2 span=position.xy*sizeGain.xy;
        vec2 width=right.xz*span.x;
        float bend=.0033*clamp(saltWind.x,-5.,5.)*sin(2.1*saltTime+.4*anchor.x+.51*anchor.z);
        vWorld=anchor+vec3(width.x+span.y*bend,span.y,width.y);
        float edge=clamp(dot(face,saltSun.xz),-1.,1.);
        vTint=vec3(sizeGain.z*(.87+.34*edge+.41*step(.01,span.y)));
        vTint+=vec3(.69,.46,.095)*pow(max(0.,-edge),6.)*step(.01,span.y);
        vUV=mix(crop.xy,crop.zw,position.xy+vec2(.5,0.));
        gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
      }`,
    fragmentShader:lightGLSL+`
      uniform sampler2D leaves;
      uniform float cutoff;
      varying vec3 vTint,vWorld;
      varying vec2 vUV;
      void main(){
        vec4 c=texture2D(leaves,vUV);
        if(c.a<cutoff)discard;
        vec3 ray=vWorld-cameraPosition;
        vec3 result=airPerspective(c.rgb*vTint,normalize(ray),length(ray));
        gl_FragColor=vec4(result*saltExposure,1.);
      `+outputGLSL+`}`
  })
}

// Caller supplies spatially ordered anchors. Each chunk has one shared
// quad and 40 bytes per plant, independent of the number of views.
export function spriteGrove(light,atlas,crops,plants,{chunk=440,cutoff=.32,pad=0,name='Grove'}={}){
  if(!Number.isInteger(chunk)||chunk<1||!Number.isFinite(cutoff+pad)||cutoff<0||cutoff>1||pad<0||
     !light?.uniforms||!atlas?.isTexture)throw RangeError('Invalid grove settings');
  for(const crop of crops)if(!crop||crop.length!==4||!crop.every(x=>Number.isFinite(x)&&x>=0&&x<=1))
    throw RangeError('Expected normalized atlas crops');
  for(const p of plants)if(!crops[p.tile]||!Number.isInteger(p.tile)||!Number.isFinite(p.x+p.y+p.z+p.width+p.height+(p.gain??1))||
     p.width<=0||p.height<=0)throw RangeError('Invalid card');
  const meshes=[],mat=plants.length?material(light,atlas,cutoff):null;
  const point=new Vector3();
  for(let start=0;start<plants.length;start+=chunk){
    const n=Math.min(chunk,plants.length-start),g=new InstancedBufferGeometry();
    g.setAttribute('position',new Float32BufferAttribute([-.5,0,0,.5,0,0,.5,1,0,-.5,1,0],3));
    g.setIndex([0,1,2,0,2,3]);g.instanceCount=n;
    const anchors=new InstancedBufferAttribute(new Float32Array(3*n),3);
    const sizes=new InstancedBufferAttribute(new Float32Array(3*n),3);
    const uv=new InstancedBufferAttribute(new Float32Array(4*n),4);
    let extent=pad;
    for(let i=0;i<n;i++){
      const p=plants[start+i],c=crops[p.tile];
      anchors.setXYZ(i,p.x,p.y,p.z);sizes.setXYZ(i,p.width,p.height,p.gain??1);
      uv.setXYZW(i,p.flip?c[2]:c[0],c[1],p.flip?c[0]:c[2],c[3]);
      extent=Math.max(extent,Math.hypot(p.width*.5+.0165*p.height,p.height))
    }
    g.setAttribute('anchor',anchors);g.setAttribute('sizeGain',sizes);g.setAttribute('crop',uv);
    const box=g.boundingBox=new Box3().setFromBufferAttribute(anchors);
    const sphere=g.boundingSphere=new Sphere();
    box.getCenter(sphere.center);
    let radius2=0;
    for(let i=0;i<n;i++)radius2=Math.max(radius2,point.fromBufferAttribute(anchors,i).distanceToSquared(sphere.center));
    sphere.radius=Math.sqrt(radius2)+extent;box.expandByScalar(extent);
    const tree=new Mesh(g,mat);
    tree.name=name+' '+start;tree.matrixAutoUpdate=false;tree.renderOrder=2;
    tree.raycast=noPick;meshes.push(tree)
  }
  let disposed=false;
  return {meshes,count:plants.length,bytes:40*plants.length+60*meshes.length,
    dispose(){
      if(disposed)return;disposed=true;
      for(const tree of meshes){tree.removeFromParent();tree.geometry.dispose()}
      mat?.dispose();meshes.length=0
    }}
}
