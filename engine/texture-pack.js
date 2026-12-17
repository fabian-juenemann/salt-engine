import {
  Color,Vector2,TextureLoader,DataTexture,RepeatWrapping,SRGBColorSpace,NoColorSpace,
  RGBAFormat,RGFormat,RedFormat,LinearFilter,LinearMipmapLinearFilter,NearestFilter
} from 'three';
const modes=['original','repeat','smooth','stamp','layers','label','sparse','basis'];
const rgb=c=>new Color(c[0]/255,c[1]/255,c[2]/255).convertSRGBToLinear();
const whole=n=>Number.isSafeInteger(n)&&n>0;
const tint=a=>Array.isArray(a)&&a.length===3&&a.every(x=>Number.isInteger(x)&&x>=0&&x<=255);
function validate(m){
  if(m?.version!==1||!modes.includes(m.mode)||!m.paint||!['color','data'].includes(m.kind)||
    !whole(m.width)||!whole(m.height)||!whole(m.paint.width)||!whole(m.paint.height))
    throw Error('Unsupported texture pack');
  if(m.kind==='data'&&!['original','repeat'].includes(m.mode))throw Error('Invalid data mode');
  if(m.mode==='original'&&(m.paint.width!==m.width||m.paint.height!==m.height))throw Error('Invalid original dimensions');
  if(['stamp','label'].includes(m.mode)&&(!tint(m.color)||!tint(m.ink)))throw Error('Invalid ink colors');
  if(['repeat','layers'].includes(m.mode)||m.mode==='stamp'&&m.repeat!==undefined){
    if(m.mode==='stamp'&&!m.payload)throw Error('Invalid coverage payload');
    const map=m.mode==='layers'?m.grain:m.paint;
    if(!whole(map?.width)||!whole(map.height)||!Array.isArray(m.repeat)||m.repeat.length!==2||!m.repeat.every(whole)||
       map?.width*m.repeat[0]!==m.width||map.height*m.repeat[1]!==m.height)throw Error('Invalid repeat')
  }
}
function patchLayout(count){
  if(!Number.isInteger(count)||count<0||count>65535)throw Error('Invalid patch count');
  let y=97;
  const rows=[10,6,4,3].map(pitch=>{
    const start=y;y+=pitch*Math.ceil(count/Math.floor(256/pitch));return start
  });
  return {rows,height:y}
}
function tableSize({width:w,height:h,mode,paint,table,extra,atlas,payload,exceptions,repeat}){
  const label=mode==='label',sparse=mode==='sparse',tiles=label||sparse;
  const factor=sparse?w/paint.width:label?8:extra?32:16,block=tiles?16:8;
  if(mode==='stamp'){
    const scale=w/paint.width;
    if(w>4096||h>4096||!whole(scale)||(!repeat&&(scale<2||paint.height*scale!==h))||paint.channels!==1||
       paint.file||table||extra||atlas)throw Error('Invalid stamp dimensions')
  }else if(w>4096||h>4096||w%16||h%16||
     !whole(factor)||factor<2||paint.width!==w/factor||paint.height!==h/factor||paint.channels!==(label?1:4)||
     table?.width!==w/block||table.height!==h/block||table.channels!==(tiles?2:4)||
     (extra&&(tiles||extra.width!==w/8||extra.height!==h/8||extra.channels!==4))||
     !whole(atlas?.height)||atlas.width!==(sparse?384:label?768:256)||atlas.channels!==(label?1:4)||
     (tiles?(atlas.height>3072||atlas.height%24):
       (atlas.height>4096||atlas.height!==Math.max(extra?588:192,patchLayout(exceptions).height))))
    throw Error('Invalid texture table dimensions');
  const bytes=[paint,table,atlas,extra].reduce((n,t)=>t?n+t.width*t.height*t.channels:n,0);
  if(payload?.file!=='tables.bin'||payload.rawBytes!==bytes||!['gzip','raw'].includes(payload.compression))
    throw Error('Invalid texture payload');
  return bytes
}

// Raw files can have the correct length and still reference a missing
// atlas region. Validate the indices before the first GPU upload.
function checkIndices(m,data,extra){
  if(m.mode==='basis'){
    if(extra?.includes(255))throw Error('Invalid extra dictionary index');
    for(let i=0;i<data.length;i+=4){
      const bad=data[i+3]===255?data[i+2]!==0||data[i]+data[i+1]*256>=m.exceptions:
        data[i]===255||data[i+1]===255||data[i+2]===255;
      if(bad)throw Error('Invalid photo index')
    }
  }else{
    const sparse=m.mode==='sparse',n=sparse?m.exceptions:m.unique,columns=m.atlas.width/24;
    if(!whole(n)||m.atlas.height!==Math.ceil(n/columns)*24)throw Error('Invalid patch count');
    for(let i=0;i<data.length;i+=2){
      if(sparse&&data[i]===255&&data[i+1]===255)continue;
      if(data[i]>=columns||data[i]+columns*data[i+1]>=n)throw Error('Invalid patch index')
    }
  }
}

// Bound the decoded allocation independently of the size declared by the file.
async function readPayload(m,url,signal,n,planar=false){
  const r=await fetch(new URL(m.payload.file,url),{signal});
  if(!r.ok||!r.body)throw Error('Texture tables '+r.status);
  let stream=r.body;
  if(m.payload.compression==='gzip'){
    if(typeof DecompressionStream==='undefined')throw Error('Cook with --raw for browsers without gzip streams');
    stream=stream.pipeThrough(new DecompressionStream('gzip'))
  }
  const bytes=new Uint8Array(n),reader=stream.getReader();
  let end=0;
  try{
    for(;;){
      const {value,done}=await reader.read();if(done)break;
      if(end+value.length>n)throw Error('Oversized texture payload');
      if(planar){
        // Interleave and orient each decompressed row in its final location.
        // At 4096 x 4096 this avoids a second 64 MiB staging buffer.
        const w=m.width,h=m.height;
        for(let i=0;i<value.length;){
          const x=end%w,y=Math.floor(end/w)%h,c=Math.floor(end/(w*h));
          const length=Math.min(w-x,value.length-i),stop=i+length;
          let j=((h-y-1)*w+x)*4+c;
          for(;i<stop;i++,j+=4)bytes[j]=value[i];
          end+=length
        }
      }else{bytes.set(value,end);end+=value.length}
    }
    if(end!==n)throw Error('Truncated texture payload');
    signal?.throwIfAborted?.();
    return bytes
  }finally{await reader.cancel().catch(()=>{})}
}

const header=`
  uniform sampler2D saltMacro,saltTable,saltAtlas;
  uniform vec2 saltSource;
`;
const coords=`
  vec2 tex=vec2(uv0.x,1.-uv0.y);
  vec2 grid=tex*saltSource;
  vec2 du=dFdx(grid),dv=dFdy(grid);
  float level=.5*log2(max(1.,max(dot(du,du),dot(dv,dv))));
  vec2 px=clamp(grid,vec2(.5),saltSource-.5);
`;
const labelCoat=`{
  ${coords}
  float f=0.;
  if(level<3.){
    vec2 cell=floor(px/16.);
    vec2 at=floor(texelFetch(saltTable,ivec2(cell),0).rg*255.+.5);
    vec2 p=at*24.+4.+px-cell*16.;
    f=textureLod(saltAtlas,p/vec2(textureSize(saltAtlas,0)),min(level,2.)).r;
  }
  if(level>2.)f=mix(f,textureLod(saltMacro,tex,max(0.,level-3.)).r,min(level-2.,1.));
  base*=mix(stampTint,stampInk,f);
}`;
const sparseCoat=`{
  ${coords}
  vec3 c=texture2D(saltMacro,tex).rgb;
  if(level<3.){
    vec2 cell=floor(px/16.);
    vec2 at=floor(texelFetch(saltTable,ivec2(cell),0).rg*255.+.5);
    if(at.x<255.){
      vec2 p=at*24.+4.+px-cell*16.;
      vec3 patchColor=textureLod(saltAtlas,p/vec2(textureSize(saltAtlas,0)),min(level,2.)).rgb;
      c=mix(patchColor,c,max(level-2.,0.));
    }
  }
  base*=c;
}`;
const basisHeader=`
  uniform vec4 saltRows;
  vec2 saltCode(float i,float row){
    return vec2(mod(i,32.)*8.,floor(i/32.)*8.+row);
  }
  vec2 saltRegion(float level,vec2 q,float id){
    float pitch=level<.5?10.:level<1.5?6.:level<2.5?4.:3.;
    float columns=floor(256./pitch);
    vec2 grid=vec2(mod(id,columns),floor(id/columns));
    return grid*pitch+vec2(1.,1.+saltRows[int(level)])+q*((pitch-2.)*.125);
  }
`;
const wideBasisHeader=`
  uniform sampler2D saltExtra;
  vec3 saltDC(ivec2 block){
    ivec2 last=textureSize(saltTable,0)-1;
    ivec4 ix=ivec4(texelFetch(saltTable,clamp(block,ivec2(0),last),0)*255.+.5);
    ivec2 entry=ix.w==255?ivec2(saltRegion(3.,vec2(4.),float(ix.x+ix.y*256))):ivec2(ix.w,48);
    return texelFetch(saltAtlas,entry,0).rgb;
  }
  float saltFrequency(vec3 lo,vec4 hi,vec2 q,float lod){
    float size=lod<.5?8.:lod<1.5?4.:2.;
    float row=lod<.5?0.:lod<1.5?448.:560.;
    float columns=256./size;
    vec2 p=clamp(q*(size/8.),vec2(.5),vec2(size-.5));
    vec2 inv=1./vec2(textureSize(saltAtlas,0));
    vec3 x=(mod(lo,columns)*size+p.x)*inv.x;
    vec3 y=(row+floor(lo/columns)*size+p.y+vec3(0.,1.,2.)*size*size)*inv.y;
    vec4 u=(mod(hi,columns)*size+p.x)*inv.x;
    vec4 v=(row+floor(hi/columns)*size+p.y+vec4(3.,4.,5.,6.)*size*size)*inv.y;
    float sum=textureLod(saltAtlas,vec2(x.x,y.x),0.).a+
      textureLod(saltAtlas,vec2(x.y,y.y),0.).a+textureLod(saltAtlas,vec2(x.z,y.z),0.).a+
      textureLod(saltAtlas,vec2(u.x,v.x),0.).a+textureLod(saltAtlas,vec2(u.y,v.y),0.).a+
      textureLod(saltAtlas,vec2(u.z,v.z),0.).a+textureLod(saltAtlas,vec2(u.w,v.w),0.).a;
    return sum*31.875-112.;
  }
`;
const wideSample=`
      vec3 dc=texelFetch(saltAtlas,ivec2(int(ix.w),48),0).rgb;
      c=dc;
      if(level<3.){
        vec4 hi=floor(texelFetch(saltExtra,ivec2(cell),0)*255.+.5);
        float lo=floor(level);
        float d=saltFrequency(ix.xyz,hi,q,lo);
        if(level>0.)d=mix(d,level<2.?saltFrequency(ix.xyz,hi,q,lo+1.):0.,fract(level));
        float row=clamp(floor(d+48.5001),0.,96.);
        c=texelFetch(saltAtlas,ivec2(ix.w,row),0).rgb;
      }
      if(level>1.){
        ivec2 at=ivec2(cell),adj=ivec2(sign(q-4.));
        vec2 t=abs(q-4.)/8.;
        vec3 a=mix(dc,saltDC(at+ivec2(adj.x,0)),t.x);
        vec3 b=mix(saltDC(at+ivec2(0,adj.y)),saltDC(at+adj),t.x);
        c+=(mix(a,b,t.y)-dc)*min((level-1.)*.5,1.);
      }
      blend=max(0.,level-3.);
`;
const basisCoat=wide=>`{
  ${coords}
  vec3 c=vec3(0.);
  float blend=1.;
  if(level<4.){
    vec2 cell=floor(px/8.);
    vec4 ix=floor(texelFetch(saltTable,ivec2(cell),0)*255.+.5);
    vec2 q=px-cell*8.;
    vec2 scale=1./vec2(textureSize(saltAtlas,0));
    if(ix.w==255.){
      float id=ix.x+ix.y*256.;
      float lod=floor(level);
      c=textureLod(saltAtlas,saltRegion(lod,q,id)*scale,0.).rgb;
      if(level>0.&&level<3.){
        vec3 next=textureLod(saltAtlas,saltRegion(lod+1.,q,id)*scale,0.).rgb;
        c=mix(c,next,fract(level));
      }
      blend=max(0.,level-3.);
    }else ${wide?'{'+wideSample+'}':`if(level<3.){
      q=clamp(q,vec2(.5),vec2(7.5));
      float r=textureLod(saltAtlas,(saltCode(ix.x,0.)+q)*scale,0.).a;
      float g=textureLod(saltAtlas,(saltCode(ix.y,64.)+q)*scale,0.).a;
      float b=textureLod(saltAtlas,(saltCode(ix.z,128.)+q)*scale,0.).a;
      float row=floor((r+g+b)*31.875+.5001);
      c=texelFetch(saltAtlas,ivec2(ix.w,row),0).rgb;
      blend=level/3.;
    }`}
  }
  if(blend>0.)c=mix(c,textureLod(saltMacro,tex,max(level-4.,0.)).rgb,blend);
  base*=c;
}`;

// The caller owns all returned textures. Surface materials are separately owned.
export async function texturePack(url,{signal,anisotropy=1}={}){
  if(!(Number.isFinite(anisotropy)&&anisotropy>=1))throw RangeError('Invalid anisotropy');
  const response=await fetch(url,{signal});if(!response.ok)throw Error('Texture pack '+response.status);
  const m=await response.json();validate(m);
  const loader=new TextureLoader(),textures=[];
  let disposed=false;
  function dispose(){disposed=true;for(const t of textures)t.dispose();textures.length=0}
  async function load(entry,linear,repeat){
    if(!/^(paint|grain|original)\.(?:png|jpe?g|webp|avif)$/i.test(entry?.file))throw Error('Invalid pack file');
    const t=await loader.loadAsync(new URL(entry.file,response.url).href);textures.push(t);
    if(t.image.width!==entry.width||t.image.height!==entry.height)throw Error('Texture size mismatch');
    signal?.throwIfAborted?.();
    t.colorSpace=linear?NoColorSpace:SRGBColorSpace;t.anisotropy=anisotropy;
    if(repeat)t.wrapS=t.wrapT=RepeatWrapping;
    return t
  }
  try{
    const stamp=m.mode==='stamp',layers=m.mode==='layers',tiled=m.mode==='repeat';
    const label=m.mode==='label',basis=m.mode==='basis',sparse=m.mode==='sparse';
    let map,table=null,atlas=null,grain=null,extra=null;
    if(label||basis||sparse||stamp&&m.payload){
      const data=await readPayload(m,response.url,signal,tableSize(m));
      let offset=0;
      function texture({width,height,channels},mips,linear=true){
        const n=width*height*channels;
        const t=new DataTexture(data.subarray(offset,offset+n),width,height,
          channels===4?RGBAFormat:channels===2?RGFormat:RedFormat);
        textures.push(t);offset+=n;
        t.generateMipmaps=mips;t.magFilter=linear?LinearFilter:NearestFilter;
        t.minFilter=mips?LinearMipmapLinearFilter:t.magFilter;t.needsUpdate=true;
        return t
      }
      map=texture(m.paint,true);
      if(stamp){
        // The scalar stamp and the legacy PNG use the same material UVs.
        map.flipY=true;map.anisotropy=anisotropy;
        if(m.repeat){
          if(m.repeat[0]>1)map.wrapS=RepeatWrapping;
          if(m.repeat[1]>1)map.wrapT=RepeatWrapping
        }
      }else{
        if(!label)map.colorSpace=SRGBColorSpace;
        table=texture(m.table,false,false);atlas=texture(m.atlas,!basis);
        if(!label)atlas.colorSpace=SRGBColorSpace;
        if(m.extra)extra=texture(m.extra,false,false);
        checkIndices(m,table.image.data,extra?.image.data)
      }
    }else{
      map=await load(m.paint,stamp||m.kind==='data',tiled);
      if(layers)grain=await load(m.grain,true,true);
      if(tiled)map.repeat.fromArray(m.repeat)
    }
    return {map,grain,table,atlas,extra,manifest:m,dispose,
      surface(light,options={}){
        if(disposed)throw Error('Texture pack has been disposed');
        if(m.kind!=='color')throw Error('Supply this data texture through its intended material slot');
        const {uniforms,fragmentHeader='',coat='',...o}=options;
        const common={...o,uniforms:{...uniforms},fragmentHeader,coat};
        if(layers){
          Object.assign(common.uniforms,{layerMap:{value:grain},layerCount:{value:new Vector2(...m.repeat)}});
          common.fragmentHeader='uniform sampler2D layerMap; uniform vec2 layerCount;\n'+fragmentHeader;
          common.coat='base*=texture2D(layerMap,uv0*layerCount).rgb*(255./128.);\n'+coat
        }else if(table){
          Object.assign(common.uniforms,{saltMacro:{value:map},saltTable:{value:table},saltAtlas:{value:atlas},
            saltSource:{value:new Vector2(m.width,m.height)}});
          common.fragmentHeader=header+(basis?basisHeader:label?'uniform vec3 stampTint,stampInk;\n':'')+fragmentHeader;
          if(basis)common.uniforms.saltRows={value:new Float32Array(patchLayout(m.exceptions).rows)};
          if(extra){
            common.fragmentHeader=header+basisHeader+wideBasisHeader+fragmentHeader;
            common.uniforms.saltExtra={value:extra}
          }
          common.coat=(basis?basisCoat(!!extra):label?labelCoat:sparseCoat)+'\n'+coat
        }else if(stamp){
          const scale=m.repeat??[m.paint.width,m.paint.height];
          Object.assign(common.uniforms,{stampMap:{value:map},stampSize:{value:new Vector2(...scale)}});
          common.fragmentHeader='uniform sampler2D stampMap; uniform vec2 stampSize; uniform vec3 stampTint,stampInk;\n'+fragmentHeader;
          common.coat='{'+(m.repeat?'float f=texture2D(stampMap,uv0*stampSize).r;':`
            vec2 finger=fwidth(uv0)*stampSize;
            float d=texture2D(stampMap,uv0).r-.5;
            float f=clamp(.5+d*3.3/max(.001,max(finger.x,finger.y)),0.,1.);`)+`
            base*=mix(stampTint,stampInk,f);
          }\n`+coat
        }else if(tiled){
          // Repeat only this color map. Other samplers keep their original UVs.
          Object.assign(common.uniforms,{saltRepeatMap:{value:map},saltRepeatCount:{value:map.repeat}});
          common.fragmentHeader='uniform sampler2D saltRepeatMap; uniform vec2 saltRepeatCount;\n'+fragmentHeader;
          common.coat='{vec4 t=texture2D(saltRepeatMap,uv0*saltRepeatCount);base*=t.rgb;alpha*=t.a;}\n'+coat
        }
        if(stamp||label)Object.assign(common.uniforms,{stampTint:{value:rgb(m.color)},stampInk:{value:rgb(m.ink)}});
        return light.surface({...common,map:stamp||table||tiled?null:map})
      }
    }
  }catch(e){dispose();throw e}
}

// One RGBA8 upload. The two normal channels hold normalized tangent X/Y.
// Reconstruct positive Z after filtering, using the same frame as Lighting.
const normalCoat=`{
  vec4 ar=texture2D(saltNormalArm,uv0);
  vec2 slope=ar.xy*2.-1.;
  vec3 dx=dFdx(P),dy=dFdy(P);
  vec2 du=dFdx(uv0),dv=dFdy(uv0);
  vec3 r0=cross(dy,N),r1=cross(N,dx);
  vec3 T=r0*du.x+r1*dv.x,B=r0*du.y+r1*dv.y;
  float k=inversesqrt(max(1.e-12,max(dot(T,T),dot(B,B))));
  float z=sqrt(max(0.,1.-dot(slope,slope)));
  N=normalize(N*z+(slope.x*T+slope.y*B)*k*saltXYScale);
  ao*=ar.z;rough*=ar.w;metal*=saltMetal;
}`;
const armCoat=`{
  vec3 arm=texture2D(saltNormalArm,uv0).rgb;
  ao*=arm.r;rough*=arm.g;metal*=arm.b;
}`;
export async function normalArmPack(url,{signal,anisotropy=1}={}){
  if(!(Number.isFinite(anisotropy)&&anisotropy>=1))throw RangeError('Invalid anisotropy');
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error('Normal and ARM pack '+response.status);
  const m=await response.json();
  if(m?.version!==1||m.kind!=='normal-arm'||!whole(m.width)||!whole(m.height)||!['original','xyar'].includes(m.mode))
    throw Error('Unsupported normal and ARM pack');
  const packed=m.mode==='xyar',textures=[];
  let disposed=false,normal=null,map;
  function dispose(){disposed=true;for(const t of textures)t.dispose();textures.length=0}
  async function load(key){
    const file=m[key]?.file;
    if(!/^(?:normal|arm)\.(?:png|jpe?g|webp|avif)$/i.test(file)||!file.startsWith(key+'.'))throw Error('Invalid map file');
    const t=await new TextureLoader().loadAsync(new URL(file,response.url).href);
    textures.push(t);signal?.throwIfAborted?.();
    if(t.image.width!==m.width||t.image.height!==m.height)throw Error('Texture size mismatch');
    t.anisotropy=anisotropy;t.colorSpace=NoColorSpace;return t
  }
  try{
    if(packed){
      const w=m.width,h=m.height,n=w*h;
      if(w>4096||h>4096||!Number.isInteger(m.metal)||m.metal<0||m.metal>255||
        m.payload?.file!=='xyar.bin'||m.payload.rawBytes!==4*n||!['gzip','raw'].includes(m.payload.compression))
        throw Error('Invalid packed normal data');
      const rgba=await readPayload(m,response.url,signal,n*4,true);
      map=new DataTexture(rgba,w,h);
      map.generateMipmaps=true;map.magFilter=LinearFilter;map.minFilter=LinearMipmapLinearFilter;
      map.anisotropy=anisotropy;map.needsUpdate=true;textures.push(map)
    }else{
      normal=await load('normal');map=await load('arm')
    }
    function options({normalScale=1,roughness=1,metalness=1,fragmentHeader='',uniforms,coat='',...o}={}){
      if(disposed)throw Error('Texture pack has been disposed');
      const extra={...uniforms,saltNormalArm:{value:map}};
      if(packed)Object.assign(extra,{saltXYScale:{value:normalScale},saltMetal:{value:m.metal/255}});
      return {...o,roughness,metalness,normalScale,normalMap:normal||undefined,uniforms:extra,
        fragmentHeader:'uniform sampler2D saltNormalArm;\n'+(packed?'uniform float saltXYScale,saltMetal;\n':'')+fragmentHeader,
        coat:(packed?normalCoat:armCoat)+'\n'+coat}
    }
    return {map,normal,manifest:m,dispose,options,surface:(light,o)=>light.surface(options(o))}
  }catch(e){dispose();throw e}
}
