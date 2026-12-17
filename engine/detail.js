import {DataTexture,RepeatWrapping,RGBAFormat,UnsignedByteType,LinearFilter,LinearMipmapLinearFilter,Color,Vector2} from 'three';
import {clamp} from './math.js';

const dimension=n=>Number.isSafeInteger(n)&&n>0;
const positive=n=>Number.isFinite(n)&&n>0;

// Linear-time squared Euclidean distance via separable lower envelopes.
// Algorithm: Felzenszwalb and Huttenlocher, Theory of Computing 8 (2012).
function edt(grid,w,h){
  const n=Math.max(w,h),p=new Int32Array(n),z=new Float64Array(n+1),f=new Float64Array(n);
  function pass(start,stride,length){
    let top=-1;
    for(let i=0;i<length;i++){
      const a=f[i]=grid[start+i*stride];if(a===Infinity)continue;
      let boundary=-Infinity;
      while(top>=0){
        const j=p[top];boundary=(a-f[j]+(i-j)*(i+j))/(2*(i-j));
        if(boundary>z[top])break;
        top--
      }
      z[++top]=top===0?-Infinity:boundary;p[top]=i
    }
    if(top<0)return;
    for(let i=0,j=0;i<length;i++){
      while(j<top&&z[j+1]<i)j++;
      const d=i-p[j];grid[start+i*stride]=d*d+f[p[j]]
    }
  }
  for(let i=0;i<h;i++)pass(i*w,1,w);
  for(let i=0;i<w;i++)pass(i,w,h)
}
export function distanceMask(mask,width,height=width,radius=1.5){
  const n=width*height;
  if(mask.length!==n||!dimension(width)||!dimension(height)||!positive(radius))throw RangeError('Bad mask dimensions');
  // At a hard 0 or 255 one of the two squared distances is always zero.
  // A fractional coverage sample is its own nearest edge in both transforms
  // (distance below half a texel). This lets the two passes share one grid.
  const grid=new Float32Array(n),result=new Uint8Array(n);
  let zeros=false,ones=false;
  for(let i=0;i<n;i++){
    const a=mask[i];
    if(a===0){zeros=true;grid[i]=Infinity}
    else if(a===255)ones=true;
    else{
      const d=a/255-.5,q=Math.fround(d*d);
      if(d<0)grid[i]=q;
      result[i]=Math.round(255*clamp(.5+Math.sign(d)*Math.sqrt(q)/(2*radius)))
    }
  }
  if(zeros){
    edt(grid,width,height);
    for(let i=0;i<n;i++)if(mask[i]===0)
      result[i]=Math.round(255*clamp(.5-Math.max(.5,Math.sqrt(grid[i])-.5)/(2*radius)))
  }
  if(ones){
    for(let i=0;i<n;i++)grid[i]=mask[i]===255?Infinity:Math.max(mask[i]/255-.5,0)**2;
    edt(grid,width,height);
    for(let i=0;i<n;i++)if(mask[i]===255)
      result[i]=Math.round(255*clamp(.5+Math.max(.5,Math.sqrt(grid[i])-.5)/(2*radius)))
  }
  return result
}
export function dataMap(data,width,height=width,{repeat=true,mips=true,anisotropy=1}={}){
  if(!dimension(width)||!dimension(height)||!Number.isFinite(anisotropy)||anisotropy<1)throw RangeError('Invalid data map dimensions or anisotropy');
  if(!(data instanceof Uint8Array)||data.length!==width*height*4)throw TypeError('Expected unsigned RGBA8 pixels');
  const map=new DataTexture(data,width,height,RGBAFormat,UnsignedByteType);
  if(repeat)map.wrapS=map.wrapT=RepeatWrapping;
  map.generateMipmaps=mips;map.magFilter=LinearFilter;map.minFilter=mips?LinearMipmapLinearFilter:LinearFilter;
  map.anisotropy=anisotropy;map.needsUpdate=true;return map
}
// RG slopes, B brightness, A roughness offset. Wrap derivatives across tile seams.
export function reliefMap(height,size,{strength=1,luma=.35,rough=.3,anisotropy=1}={}){
  if(!dimension(size)||height.length!==size*size||![strength,luma,rough].every(Number.isFinite))throw RangeError('Invalid tile');
  const data=new Uint8Array(size*size*4),k=strength*.5;
  let mean=0;for(let i=0;i<height.length;i++)mean+=height[i];mean/=height.length;
  if(!Number.isFinite(mean))throw RangeError('Invalid height samples');
  for(let y=0;y<size;y++){
    const row=y*size,up=y?row-size:height.length-size,down=y+1<size?row+size:0;
    for(let x=0;x<size;x++){
      const i=row+x,j=i*4;
      const dx=height[x?i-1:row+size-1]-height[x+1<size?i+1:row];
      const dy=height[up+x]-height[down+x],d=height[i]-mean;
      data[j]=128+Math.round(clamp(dx*k*2,-1,1)*127);data[j+1]=128+Math.round(clamp(dy*k*2,-1,1)*127);
      data[j+2]=128+Math.round(clamp(d*luma*2,-1,1)*127);data[j+3]=128+Math.round(clamp(-d*rough*2,-1,1)*127)
    }
  }
  return dataMap(data,size,size,{anisotropy})
}
export function withTangents(geometry){
  if(!geometry.getAttribute('tangent')){
    if(!geometry.index||!geometry.getAttribute('normal')||!geometry.getAttribute('uv'))throw Error('Tangents require indexed geometry with normals and UVs');
    geometry.computeTangents()
  }
  return geometry
}
// Two material samples. Low-frequency unique color with optional ink in A,
// and an independently repeated slope/luma/roughness texture.
export function detailMaterial(light,{paintMap,micro,repeat=16,ink=0x20232b,marks='sdf',slope=1,radius=1.5,uniforms,...o}){
  if(!paintMap?.isTexture||!micro?.isTexture)throw TypeError('Paint and detail textures required');
  if(!positive(radius)||!Number.isFinite(slope))throw RangeError('Invalid detail radius or slope');
  const size=paintMap.image;
  if(!positive(size?.width)||!positive(size?.height))throw TypeError('Load paint before creating the detail material');
  const mask=marks==='sdf'?`
    vec2 footprint=fwidth(uv0)*saltMarkScale;
    float stroke=clamp((painted.a-.5)/clamp(max(footprint.x,footprint.y),.004,1.)+.5,0.,1.);`:marks==='mask'?'float stroke=painted.a;':'';
  return light.surface({...o,
    uniforms:{saltPaint:{value:paintMap},saltMicro:{value:micro},saltInk:{value:new Color(ink)},
      saltMarkScale:{value:new Vector2(size.width/(2*radius),size.height/(2*radius))},saltSlope:{value:slope},
      saltRepeat:{value:Array.isArray(repeat)?new Vector2(...repeat):new Vector2(repeat,repeat)},...uniforms},
    vertexHeader:`
      #ifndef USE_TANGENT
      attribute vec4 tangent;
      #endif
      varying vec3 vSurfaceT,vSurfaceB;
      varying vec2 vDetail;
      uniform vec2 saltRepeat,saltTile,saltOffset;
    `+(o.vertexHeader||''),
    world:(o.world||'')+`
      vec3 T=tangent.xyz;
      #ifdef USE_INSTANCING
        T=mat3(instanceMatrix)*T;
      #endif
      vSurfaceT=normalize(mat3(modelMatrix)*T);vSurfaceB=cross(worldNormal,vSurfaceT)*tangent.w;
      vDetail=(texcoord*saltTile+saltOffset)*saltRepeat;
    `,
    fragmentHeader:`
      uniform sampler2D saltPaint,saltMicro;
      uniform vec3 saltInk;
      uniform vec2 saltMarkScale;
      uniform float saltSlope;
      varying vec3 vSurfaceT,vSurfaceB;
      varying vec2 vDetail;
    `+(o.fragmentHeader||''),
    coat:`
    {
      vec4 painted=texture2D(saltPaint,uv0);
      vec4 grain=(texture2D(saltMicro,vDetail)*(255./127.)-128./127.);
      `+mask+`
      base*=`+(mask?'mix(painted.rgb,saltInk,stroke)':'painted.rgb')+`*(1.+.5*grain.b);
      vec2 slopes=grain.rg*saltSlope;
      N=normalize(N+vSurfaceT*slopes.x+vSurfaceB*slopes.y);
      rough=max(0.,rough+.5*grain.a);
    }
    `+(o.coat||'')
  })
}

// Bake an oversampled authoring mask into a small analytic edge field.
// Project iso-contour crossings into a bounded band on the destination grid.
// Keep this offline. Only the downsampled channel travels to the runtime.
export function stampMask(mask,width,height=width,factor=8,radius=1.5){
  const w=width/factor,h=height/factor;
  if(mask.length!==width*height||!positive(radius)||!dimension(factor)||!dimension(w)||!dimension(h))throw RangeError('Bad stamp dimensions');
  const field=new Float32Array(w*h).fill(radius*radius);
  function segment(x,y,u,v){
    x=(x+.5)/factor-.5;y=(y+.5)/factor-.5;
    u=(u+.5)/factor-.5;v=(v+.5)/factor-.5;
    const dx=u-x,dy=v-y,len=Math.max(1e-20,dx*dx+dy*dy);
    const x0=Math.max(0,Math.ceil(Math.min(x,u)-radius)),x1=Math.min(w-1,Math.floor(Math.max(x,u)+radius));
    for(let b=Math.max(0,Math.ceil(Math.min(y,v)-radius));b<=Math.min(h-1,Math.max(y,v)+radius);b++){
      for(let a=x0;a<=x1;a++){
        const t=clamp(((a-x)*dx+(b-y)*dy)/len);
        const d=(a-x-t*dx)**2+(b-y-t*dy)**2,i=b*w+a;
        if(d<field[i])field[i]=d
      }
    }
  }
  const X=new Float64Array(4),Y=new Float64Array(4);
  for(let y=0;y<height-1;y++)for(let x=0,i=y*width;x<width-1;x++,i++){
    const a=mask[i],b=mask[i+1],c=mask[i+1+width],d=mask[i+width];
    let j=0;
    if((a>127)!==(b>127)){X[j]=x+(127.5-a)/(b-a);Y[j++]=y}
    if((b>127)!==(c>127)){X[j]=x+1;Y[j++]=y+(127.5-b)/(c-b)}
    if((c>127)!==(d>127)){X[j]=x+(127.5-d)/(c-d);Y[j++]=y+1}
    if((a>127)!==(d>127)){X[j]=x;Y[j++]=y+(127.5-a)/(d-a)}
    if(j){
      const swap=j===4&&(a+b+c+d>510)!==(a>127);
      const n=swap?3:1;segment(X[0],Y[0],X[n],Y[n]);
      if(j===4)segment(X[2],Y[2],X[4-n],Y[4-n])
    }
  }
  const low=Math.floor((factor-1)*.5),high=factor-1-low,result=new Uint8Array(w*h);
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
    const k=(y*width+x)*factor;
    const a=(mask[k+low*width+low]+mask[k+low*width+high]+mask[k+high*width+low]+mask[k+high*width+high])*.25;
    const d=Math.min(radius,Math.sqrt(field[i]))*(a>127.5?1:-1);
    result[i]=Math.round(255*clamp(.5+d/(2*radius)))
  }
  return result
}
