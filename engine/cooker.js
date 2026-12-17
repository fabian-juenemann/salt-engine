// Offline only. Verify each candidate at original texel centers in display
// bytes. Preserve the source when quality or the supplied budget is missed.
import {clamp} from './math.js';
import {stampMask} from './detail.js';

const srgb=new Float32Array(256),encode=new Uint8Array(65536);
for(let i=0;i<256;i++){const c=i/255;srgb[i]=c<=.04045?c/12.92:((c+.055)/1.055)**2.4}
for(let i=0;i<encode.length;i++){const c=i/65535;encode[i]=Math.round(255*(c<=.0031308?c*12.92:1.055*c**(1/2.4)-.055))}
const byte=c=>encode[clamp(Math.round(c*65535),0,65535)];
export function textureBytes(width,height=width,channels=4){
  if(![width,height,channels].every(n=>Number.isSafeInteger(n)&&n>0))throw RangeError('Invalid texture dimensions');
  let sum=0;
  while(true){
    sum+=channels*width*height;
    if(!Number.isSafeInteger(sum))throw RangeError('Texture byte count out of range');
    if(width===1&&height===1)return sum;
    width=Math.max(1,Math.floor(width/2));height=Math.max(1,Math.floor(height/2))
  }
}
function image(width,height,channels=4,fill=true){
  const data=new Uint8Array(width*height*channels);
  if(fill)data.fill(255);
  return {width,height,channels,data}
}
function exactTile(data,w,h,mask=false){
  // Remove prime factors independently. Compare every texel, including
  // alpha, even for an odd number of periods or an unaligned byte view.
  const pixels=!mask&&data.byteOffset%4===0?new Uint32Array(data.buffer,data.byteOffset,w*h):null;
  const view=pixels||mask?null:new DataView(data.buffer,data.byteOffset,data.byteLength);
  function same(start,end,step){
    if(mask){
      // This branch only finds an ink silhouette for later RGB verification.
      for(let i=start;i<end;i++)if((data[i]^data[i-step])&128)return false
    }else if(pixels){
      for(let i=start;i<end;i++)if(pixels[i]!==pixels[i-step])return false
    }else{
      for(let i=start;i<end;i++)if(view.getUint32(i*4)!==view.getUint32((i-step)*4))return false
    }
    return true
  }
  function period(size,repeats){
    let remaining=size;
    for(let factor=2;remaining>1;factor++){
      if(factor*factor>remaining)factor=remaining;
      if(remaining%factor)continue;
      while(remaining%factor===0)remaining/=factor;
      while(size%factor===0&&repeats(size/factor,size))size/=factor
    }
    return size
  }
  const v=period(h,(step,size)=>same(step*w,size*w,step*w));
  const u=period(w,(step,size)=>{
    for(let y=0;y<v;y++)if(!same(y*w+step,y*w+size,step))return false;
    return true
  });
  return u===w&&v===h?null:[u,v]
}
function axis(inSize,outSize){
  const first=new Int32Array(outSize),second=first.slice(),t=new Float32Array(outSize);
  for(let i=0;i<outSize;i++){
    const uv=(i+.5)*inSize/outSize-.5,k=Math.floor(uv);t[i]=uv-k;
    first[i]=Math.max(0,k);second[i]=Math.min(k+1,inSize-1)
  }
  return {first,second,t}
}
function downColor(src,w,h,u,v){
  const tile=image(u,v),dx=w/u,dy=h/v;
  for(let y=0,j=0;y<v;y++)for(let x=0;x<u;x++,j+=4){
    let r=0,g=0,b=0;
    for(let k=0;k<dy;k++){
      let i=4*((y*dy+k)*w+x*dx);
      for(let m=0;m<dx;m++,i+=4){r+=srgb[src[i]];g+=srgb[src[i+1]];b+=srgb[src[i+2]]}
    }
    const a=tile.data,n=dx*dy;a[j]=byte(r/n);a[j+1]=byte(g/n);a[j+2]=byte(b/n)
  }
  return tile
}
function foldGrain(src,w,h,base,size){
  // Divide by the same bilinear macro sample used in verification and on GPU.
  // A nearest sample here would bake a grid-shaped error into the phase tile.
  const tile=image(size,size),sum=new Float64Array(size*size*3);
  const u=base.width,ax=axis(u,w),ay=axis(base.height,h),count=w*h/(size*size),a=base.data;
  for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i+=4){
    const r=ay.first[y]*u,s=ay.second[y]*u,p=3*((y%size)*size+x%size);
    const l=ax.first[x],right=ax.second[x];
    for(let c=0;c<3;c++){
      const m=bilinear(srgb[a[(r+l)*4+c]],srgb[a[(r+right)*4+c]],
        srgb[a[(s+l)*4+c]],srgb[a[(s+right)*4+c]],ax.t[x],ay.t[y]);
      sum[p+c]+=(srgb[src[i+c]]+.0003)/(m+.0003)
    }
  }
  for(let i=0,k=0;i<sum.length;i+=3,k+=4)
    for(let c=0;c<3;c++)tile.data[k+c]=clamp(Math.round(sum[i+c]*128/count),0,255);
  return tile
}
function stamps(src,w,h,u,v,maxError){
  // Find two dominant display colors, then estimate coverage along their
  // segment in linear space. A photographic third color fails verification.
  if(w/u!==h/v||w/u<2)return null;
  const table=new Map();
  for(let i=0;i<src.length;i+=4*43){
    const code=(src[i]<<16)+(src[i+1]<<8)+src[i+2];table.set(code,(table.get(code)||0)+1);
    if(table.size>4096)return null
  }
  const common=[...table.entries()].sort((a,b)=>b[1]-a[1]);
  if(common.length<2)return null;
  const rgb=k=>[(k>>16)&255,(k>>8)&255,k&255],color=rgb(common[0][0]);
  let norm,d,ink;
  for(let i=1;i<common.length;i++){
    if(common[i][1]*43<w*h*.002)return null;
    ink=rgb(common[i][0]);d=ink.map((x,j)=>srgb[x]-srgb[color[j]]);
    norm=d[0]**2+d[1]**2+d[2]**2;
    if(norm>=.003)break
  }
  if(!(norm>=.003))return null;
  // Every encoded ink value lies between the two endpoints in each color
  // channel. One sampled violation suffices to rule out both stroke modes.
  for(const [code] of common){
    const sample=rgb(code);
    for(let i=0;i<3;i++)if(sample[i]<Math.min(color[i],ink[i])-maxError||
       sample[i]>Math.max(color[i],ink[i])+maxError)return null
  }
  const mask=new Uint8Array(w*h);
  const [red,green,blue]=color.map((x,c)=>Float64Array.from(srgb,v=>(v-srgb[x])*d[c]));
  for(let i=0,j=0;i<src.length;i+=4,j++){
    const f=(red[src[i]]+green[src[i+1]]+blue[src[i+2]])/norm;
    mask[j]=Math.round(clamp(f)*255)
  }
  return {color,ink,mask}
}
// Find a repeating ink silhouette, then average the original coverage
// values by phase, one row at a time. Verify every RGB texel before use.
function coverageTile(mask,w,h,limit){
  const period=exactTile(mask,w,h,true);
  if(!period)return null;
  const [u,v]=period;
  if(textureBytes(u,v,1)>limit)return null;
  const paint=image(u,v,1,false),sum=new Uint32Array(u),count=w*h/(u*v);
  for(let y=0,k=0;y<v;y++){
    sum.fill(0);
    for(let j=y;j<h;j+=v)for(let i=j*w,end=i+w;i<end;i+=u)
      for(let x=0;x<u;x++)sum[x]+=mask[i+x];
    for(let x=0;x<u;x++)paint.data[k++]=Math.round(sum[x]/count)
  }
  return {paint,repeat:[w/u,h/v]}
}
// Between two adjacent samples of a distance field, a horizontal or vertical
// slice is affine. Clamping, mixing two fixed inks and encoding it preserve
// monotonicity in each channel. A bright or dark turn can disprove the fit.
function distanceConflict(src,w,h,step,maxError){
  if(step<4)return null;
  const margin=2*maxError+1;
  for(let vertical=0;vertical<2;vertical++){
    const along=vertical?h:w,across=vertical?w:h;
    for(let i=0;i<across;i+=8)for(let j=step/2;j+step<=along;j+=step){
      const start=vertical?j*w+i:i*w+j,stride=vertical?w:1;
      const end=start+(step-1)*stride,mid=start+step/2*stride;
      for(let c=0;c<3;c++){
        const a=src[start*4+c],b=src[mid*4+c],d=src[end*4+c];
        if(b>Math.max(a,d)+margin||b<Math.min(a,d)-margin)
          return {kind:'ink-turn',channel:c,texels:[start,mid,end]}
      }
    }
  }
  return null
}
function distanceStamp(mask,w,h,u,v,scalar){
  const edges=stampMask(mask,w,h,w/u);
  if(scalar)return {width:u,height:v,channels:1,data:edges};
  const paint=image(u,v);
  for(let i=0;i<edges.length;i++){
    const j=i*4;paint.data[j]=edges[i];paint.data[j+1]=paint.data[j+2]=edges[i]
  }
  return paint
}
// An 8-bit coverage map with repeated 16 x 16 neighborhoods. A four-texel
// border keeps bilinear filtering and the first two mip levels inside the
// measured source neighborhood. Use a separate coverage mip chain at distance.
function labelTiles(mask,w,h,limit){
  const u=w/16,v=h/16,columns=32,cell=24;
  const fixed=textureBytes(w/8,h/8,1)+u*v*2;
  const table=image(u,v,2,false),tiles=[],heads=new Map(),next=new Int32Array(columns*128);
  const data=table.data,stamp=new Uint8Array(cell*cell),words=new Uint32Array(stamp.buffer);
  // Hashing only selects a bucket. Compare the entire neighborhood, including
  // gutters, before reusing a tile. Insertion order is independent of byte order.
  function equal(other){
    for(let i=0;i<words.length;i++)if(other[i]!==words[i])return false;
    return true
  }
  for(let y=0,k=0;y<v;y++)for(let x=0;x<u;x++,k+=2){
    let offset=0;
    for(let j=-4;j<20;j++){
      const row=clamp(y*16+j,0,h-1)*w;
      for(let i=-4;i<20;i++)stamp[offset++]=mask[row+clamp(x*16+i,0,w-1)]
    }
    let key=2166136261;
    for(let i=0;i<words.length;i++)key=Math.imul(key^words[i],16777619);
    const head=heads.get(key)??-1;
    let n=head;
    while(n>=0&&!equal(tiles[n]))n=next[n];
    if(n<0){
      n=tiles.length;
      if(n%columns===0){
        const rows=1+n/columns;
        if(rows>128||fixed+textureBytes(columns*cell,rows*cell,1)>limit)return null
      }
      heads.set(key,n);next[n]=head;tiles.push(words.slice())
    }
    data[k]=n%columns;data[k+1]=Math.floor(n/columns)
  }
  const atlas=image(columns*cell,Math.ceil(tiles.length/columns)*cell,1);
  for(let n=0;n<tiles.length;n++){
    const tile=new Uint8Array(tiles[n].buffer);
    const base=(Math.floor(n/columns)*atlas.width+n%columns)*cell;
    for(let i=0;i<cell;i++)atlas.data.set(tile.subarray(i*cell,(i+1)*cell),base+i*atlas.width)
  }
  const paint=image(w/8,h/8,1,false);
  for(let y=0,k=0;y<h;y+=8)for(let x=0;x<w;x+=8,k++){
    let sum=0;
    for(let j=y;j<y+8;j++)for(let i=x;i<x+8;i++)sum+=mask[j*w+i];
    paint.data[k]=Math.round(sum/64)
  }
  return {paint,table,atlas,unique:tiles.length}
}

// Keep rare high-contrast marks literally. A value of 255 in the first
// lookup channel means the ordinary macro sample already passed the gate.
function sparseTiles(src,w,h,paint,blocks,limit){
  const u=w/16,v=h/16,columns=16;
  const fixed=textureBytes(paint.width,paint.height)+u*v*2;
  const minimumRows=Math.ceil(blocks.size/columns),minimum=fixed+textureBytes(columns*24,minimumRows*24);
  if(minimumRows>128||minimum>limit)return {required:minimum,exceptions:blocks.size};
  // Fill a neighboring ring where possible, so a moving sample cannot reveal
  // a faint outline baked into the macro by an isolated bright original.
  const extra=new Set();
  for(const block of blocks){
    const x=block%u,y=Math.floor(block/u);
    for(let j=Math.max(0,y-1);j<=Math.min(v-1,y+1);j++)
      for(let i=Math.max(0,x-1);i<=Math.min(u-1,x+1);i++)extra.add(j*u+i)
  }
  const extended=Math.ceil(extra.size/columns);
  if(extended<=128&&fixed+textureBytes(columns*24,extended*24)<=limit)blocks=extra;
  const rows=Math.ceil(blocks.size/columns);
  const table=image(u,v,2),atlas=image(columns*24,rows*24);
  let k=0;
  for(const block of blocks){
    const tx=k%columns,ty=Math.floor(k/columns),x=block%u*16,y=Math.floor(block/u)*16;
    table.data[block*2]=tx;table.data[block*2+1]=ty;k++;
    for(let j=0;j<24;j++)for(let i=0;i<24;i++){
      const a=4*(clamp(y+j-4,0,h-1)*w+clamp(x+i-4,0,w-1));
      const b=4*((ty*24+j)*atlas.width+tx*24+i);
      atlas.data[b]=src[a];atlas.data[b+1]=src[a+1];atlas.data[b+2]=src[a+2]
    }
  }
  return {paint,table,atlas,exceptions:blocks.size}
}

// Low-contrast photographs. Project 8 x 8 luminance onto low-frequency
// orthonormal cosine functions. Split by measured energy into three or seven
// independent vector dictionaries. No runtime transform or external model.
function photoCoefficients(src,w,h,groupsCount){
  const modes=[];
  for(let s=1;s<=(groupsCount===7?6:5);s++)for(let i=0;i<=s;i++){
    const j=s-i;
    modes.push(Float64Array.from({length:64},(_,k)=>
      Math.cos((k%8+.5)*Math.PI/8*i)*Math.cos(((k>>3)+.5)*Math.PI/8*j)*
      (i?Math.SQRT2:1)*(j?Math.SQRT2:1)/8))
  }
  const stride=3+modes.length,records=new Float32Array(w*h/64*stride);
  const energy=modes.map(()=>0),values=new Float64Array(64);
  const priorEnergy=new Float64Array(modes.length);
  const pixels=src.byteOffset%4===0?new Uint32Array(src.buffer,src.byteOffset,w*h):null;
  function sameBlock(start){
    for(let i=start;i<start+w*8;i+=w)
      for(let j=i;j<i+8;j++)if(pixels[j]!==pixels[j-8])return false;
    return true
  }
  for(let y=0,b=0;y<h;y+=8)for(let x=0;x<w;x+=8,b+=stride){
    // Reuse a transform only after all 64 texels match. Keep the unrounded
    // coefficient energies, including the original accumulation order.
    if(x&&pixels&&sameBlock(y*w+x)){
      records.copyWithin(b,b-stride,b);
      for(let i=0;i<modes.length;i++)energy[i]+=priorEnergy[i];
      continue
    }
    let r=0,g=0,blue=0;
    for(let j=y,k=0;j<y+8;j++)for(let i=x*4+j*w*4,t=i+32;i<t;i+=4,k++){
      r+=src[i];g+=src[i+1];blue+=src[i+2];
      values[k]=.299*src[i]+.587*src[i+1]+.114*src[i+2]
    }
    records[b]=r/64;records[b+1]=g/64;records[b+2]=blue/64;
    for(let i=0;i<modes.length;i++){
      const basis=modes[i];let a=0;
      for(let t=0;t<64;t++)a+=values[t]*basis[t];
      records[b+3+i]=a;priorEnergy[i]=a*a;energy[i]+=priorEnergy[i]
    }
  }
  const order=modes.map((_,i)=>i).sort((a,b)=>energy[b]-energy[a]);
  const groups=[[0,1,2],...Array.from({length:groupsCount},()=>[])];
  for(let i=0;i<order.length;i++)groups[1+i%groupsCount].push(order[i]+3);
  return {modes,stride,records,groups}
}

function photoCodes({records,stride,groups},group,color){
  // Bound offline memory even for a poor candidate. The fit may sample block
  // statistics but the quality gate always visits every single input pixel.
  const bins=new Map(),scale=color?1:groups.length===8?3:4,size=color?256:32,offset=color?0:16;
  const step=Math.ceil(records.length/stride/65536)*stride;
  for(let k=0;k<records.length;k+=step){
    let key=0;
    for(const i of group)key=key*size+clamp(Math.round(records[k+i]/scale)+offset,0,size-1);
    const bin=bins.get(key);
    if(!bin)bins.set(key,{n:1,value:group.map(i=>records[k+i])});
    else{bin.n++;for(let j=0;j<group.length;j++)bin.value[j]+=records[k+group[j]]}
  }
  return [...bins.values()].sort((a,b)=>b.n-a.n).slice(0,255)
    .map(({n,value})=>value.map(v=>v/n))
}

// Sort once on the leading component of each group. Its squared error is
// a lower bound for all remaining codes on that side. Keep the earlier
// dictionary entry on ties. The input records already use Float32.
function nearestIndex(records,stride,group,codes,out,p){
 const n=codes.length,m=group.length;
 if(n===1){for(;p<out.length;p+=4)out[p]=0;return}
 const order=Uint8Array.from({length:n},(_,i)=>i).sort((a,b)=>codes[a][0]-codes[b][0]);
 const values=Float64Array.from(Array.from(order,i=>codes[i]).flat()),point=new Float32Array(m);
 for(let k=0;k<records.length;k+=stride,p+=4){
   if(k&&point[0]===records[k+group[0]]){
     let j=1;while(j<m&&point[j]===records[k+group[j]])j++;
     if(j===m){out[p]=out[p-4];continue}
   }
   for(let j=0;j<m;j++)point[j]=records[k+group[j]];
   let lo=0,hi=n;
   while(lo<hi){
     const mid=(lo+hi)>>1;
     if(values[mid*m]<point[0])lo=mid+1;else hi=mid
   }
   let best=Infinity,index=0;
   for(let step=1;step>=-1;step-=2){
     for(let i=step===1?lo:lo-1;i>=0&&i<n;i+=step){
       const q=i*m,x=point[0]-values[q];let cost=x*x;
       if(cost>best)break;
       for(let j=1;j<m;j++){
         const d=point[j]-values[q+j];cost+=d*d
       }
       if(cost<best||cost===best&&order[i]<index){best=cost;index=order[i]}
     }
   }
   out[p]=index
 }
}

function photoTables(src,w,h,gate,limit,wide,quick){
  // One or two RGBA8 indices per block. An sRGB atlas holds the palette at all
  // possible signed offsets (rows 0..96) and literal RGB patches below. The
  // dictionaries share the same storage in the linear alpha channel.
  const count=wide?7:3,bookHeight=wide?588:192;
  const factor=wide?32:16;
  const fixed=textureBytes(w/factor,h/factor)+w*h/16*(wide?2:1);
  if(fixed+bookHeight*1024>limit)return {required:fixed+bookHeight*1024};
  const paint=downColor(src,w,h,w/factor,h/factor);
  const info=photoCoefficients(src,w,h,count),{modes,stride,records,groups}=info;
  const table=image(w/8,h/8),book=image(256,bookHeight),extra=wide?image(w/8,h/8):undefined;
  for(let c=0;c<=count;c++){
    const group=groups[c],codes=photoCodes(info,group,c===0);
    for(let n=0;n<codes.length;n++){
      const values=codes[n];
      if(c===0){
        for(let d=-48;d<=48;d++)for(let i=0;i<3;i++)
          book.data[((d+48)*256+n)*4+i]=clamp(Math.round(values[i])+d,0,255)
      }else{
        const base=(c-1)*64*256+((n>>5)*256+(n&31))*8;
        for(let k=0;k<64;k++){
          let residual=0;
          for(let j=0;j<group.length;j++)residual+=values[j]*modes[group[j]-3][k];
          const index=4*(base+(k&7)+(k>>3)*256)+3;
          book.data[index]=clamp(Math.round(residual*8)+128,0,255)
        }
        if(wide)for(const step of [2,4]){
          const edge=8/step,columns=256/edge;
          const y0=(step===2?448:560)+(c-1)*edge*edge+Math.floor(n/columns)*edge;
          const x0=n%columns*edge;
          for(let y=0;y<edge;y++)for(let x=0;x<edge;x++){
            let sum=0;
            for(let j=0;j<step;j++)for(let i=0;i<step;i++)
              sum+=book.data[(base+(y*step+j)*256+x*step+i)*4+3];
            book.data[((y0+y)*256+x0+x)*4+3]=Math.round(sum/(step*step))
          }
        }
      }
    }
    nearestIndex(records,stride,group,codes,(c<4?table:extra).data,c>=4?c-4:(c+3)%4);
  }
  // Protect atypical marks. A bad block must fit as a literal source patch.
  // Compute the required size before allocating it, then verify the final bytes.
  const bad=[];
  const candidate={mode:'basis',paint,table,extra,atlas:book};
  const sample=readNative(w,h,candidate),out=new Uint8Array(3);
  // A small absolute error can flicker if its sign reverses within a
  // feature. Protect blocks with a large signed span in any one channel.
  const span=gate.maxError*4/3,low=new Int16Array(3),high=new Int16Array(3);
  function reverses(block,peak){
    if(!peak||peak*2<span)return false;
    const u=(block%table.width)*8,v=Math.floor(block/table.width)*8;
    low.fill(255);high.fill(-255);
    for(let y=v;y<v+8;y++)for(let x=u;x<u+8;x++){
      sample(x,y,out);
      for(let c=0;c<3;c++){
        const d=out[c]-src[4*(y*w+x)+c];
        low[c]=Math.min(low[c],d);high[c]=Math.max(high[c],d);
        if(high[c]-low[c]>=span)return true
      }
    }
    return false
  }
  const priority=Array.from({length:256},()=>[]),edgeLimit=Math.max(0,gate.maxError-.5);
  let candidates=0;
  function edgeRisk(block){
    const u=(block%table.width)*8,v=Math.floor(block/table.width)*8;
    let corner=0;
    for(let i=0;i<32;i++){
      const x=u+(i<16?i&7:i<24?0:7),y=v+(i>=16?i&7:i<8?0:7);
      if(i<8?y===0:i<16?y===h-1:i<24?x===0:x===w-1)continue;
      const a=4*(y*w+x),b=a+4*(i<8?-w:i<16?w:i<24?-1:1);
      const dy=i<16?0:(i&7)===0&&y>0?-4*w:(i&7)===7&&y<h-1?4*w:0;
      sample(x,y,out);
      for(let c=0;c<3;c++){
        const mid=(srgb[src[a+c]]+srgb[src[b+c]])*.5;
        if(Math.abs(out[c]-byte(mid))>edgeLimit)return true;
        if(dy){
          const other=(srgb[src[a+dy+c]]+srgb[src[b+dy+c]])*.5;
          corner=Math.max(corner,Math.abs(out[c]-byte((mid+other)*.5)))
        }
      }
    }
    if(corner>span)return true;
    if(corner>edgeLimit){priority[corner].push(block);candidates++}
    return false
  }
  // Place each resolution in its own strip to avoid unused holes in a
  // rectangular atlas. The offset rows and pitches also drive the shader.
  const regions=[1,2,4,8].map(step=>{
    const pitch=8/step+2,columns=Math.floor(256/pitch);
    return {step,pitch,columns,row:0}
  });
  function layout(count){
    let end=97;
    for(const slot of regions){
      slot.row=end;end+=slot.pitch*Math.ceil(count/slot.columns)
    }
    return Math.max(bookHeight,end)
  }
  const room=Math.min(4096,Math.floor((limit-fixed)/1024));
  const measured=measure(src,w,h,candidate,(block,q,peak)=>{
    if(q<gate.minBlock||peak>gate.maxError||reverses(block,peak)||edgeRisk(block)){
      bad.push(block);
      if(quick&&bad.length%8===0){
        const minimumRows=layout(bad.length);
        if(minimumRows>room)return {kind:'atlas-capacity',blocks:block+1,mandatory:bad.length,
          minimumRows,minimumBytes:fixed+minimumRows*1024}
      }
    }
  });
  if(measured.proof)return measured;
  // Four-way bilinear corners can differ even when each horizontal and
  // vertical edge passes. Protect the largest remaining errors first.
  const mandatory=bad.length;
  outer:for(let i=255;i>0;i--)for(const block of priority[i]){
    if(layout(bad.length+1)>room)break outer;
    bad.push(block)
  }
  const height=layout(bad.length),required=fixed+height*1024;
  if(required>limit||height>4096)return {required,exceptions:bad.length,unpatched:measured};
  // With no patches this exact book has already been checked at every texel.
  if(!bad.length)return {paint,table,extra,atlas:book,exceptions:0,optionalCorners:{candidates,stored:0},verified:measured};
  const atlas=image(256,height);
  atlas.data.set(book.data);
  // The four source-derived resolutions each include a one-texel gutter.
  // Do not disturb the alpha book.
  for(let k=0;k<bad.length;k++){
    const block=bad[k],x=(block%table.width)*8,y=Math.floor(block/table.width)*8;
    table.data.set([k&255,k>>8,0,255],block*4);
    for(const {step,pitch,columns,row} of regions){
      const ox=1+k%columns*pitch,oy=1+row+Math.floor(k/columns)*pitch;
      for(let j=-1;j<=8/step;j++)for(let i=-1;i<=8/step;i++){
        const a=4*((oy+j)*256+ox+i);
        const sx=clamp(x+i*step,0,w-step),sy=clamp(y+j*step,0,h-step);
        for(let c=0;c<3;c++){
          let sum=0;
          for(let row=sy;row<sy+step;row++)for(let col=sx;col<sx+step;col++)sum+=srgb[src[(row*w+col)*4+c]];
          atlas.data[a+c]=byte(sum/(step*step))
        }
      }
    }
  }
  return {paint,table,extra,atlas,exceptions:bad.length,optionalCorners:{candidates,stored:bad.length-mandatory}}
}
function bilinear(a,b,c,d,tx,ty){return (a+(b-a)*tx)*(1-ty)+(c+(d-c)*tx)*ty}
function inkPalette(color,ink){
  const palette=new Uint8Array(3*256);
  for(let i=0;i<256;i++){
    const f=i/255;
    for(let c=0;c<3;c++)palette[i*3+c]=byte(srgb[color[c]]*(1-f)+srgb[ink[c]]*f)
  }
  return (value,out)=>{
    const p=value*3;out[0]=palette[p];out[1]=palette[p+1];out[2]=palette[p+2]
  }
}
function readNative(w,h,{mode,paint,grain,color,ink,table,extra,atlas,repeat}){
  const u=paint.width,v=paint.height,data=paint.data;
  if(mode==='basis'){
    const book=atlas.data,ind=table.data;
    const offsets=Int32Array.from({length:256},(_,i)=>4*((i>>5)*256+(i&31))*8+3);
    return (x,y,out)=>{
      const p=((y>>3)*table.width+(x>>3))*4,k=((y&7)*256+(x&7))*4;
      let j=ind[p+3]*4;
      if(j===1020){
        const id=ind[p+1]*256+ind[p];
        j=4*((98+Math.floor(id/25)*10)*256+id%25*10+1)+k
      }
      else{
        let sum=book[offsets[ind[p]]+k]+book[offsets[ind[p+1]]+k+65536]+book[offsets[ind[p+2]]+k+131072];
        if(extra)for(let c=0;c<4;c++)sum+=book[offsets[extra.data[p+c]]+k+(3+c)*65536]-128;
        j+=clamp(Math.round(sum/8),0,96)*1024
      }
      out[0]=book[j];out[1]=book[j+1];out[2]=book[j+2]
    }
  }
  if(mode==='label'||mode==='sparse'){
    const book=atlas.data,ind=table.data;
    const mix=mode==='label'?inkPalette(color,ink):null;
    const macro=mode==='sparse'?readNative(w,h,{paint}):null;
    const read=(x,y,out)=>{
      const i=((y>>4)*table.width+(x>>4))*2;
      if(ind[i]===255)return macro(x,y,out);
      const k=(ind[i+1]*24+4+(y&15))*atlas.width+ind[i]*24+4+(x&15);
      if(macro){out[0]=book[k*4];out[1]=book[k*4+1];out[2]=book[k*4+2];return}
      mix(book[k],out)
    };
    if(macro?.flatAcross)read.flatAcross=(x,y)=>
      ind[((y>>4)*table.width+(x>>4))*2]===255&&macro.flatAcross(x,y);
    return read
  }
  if(mode==='stamp'&&repeat){
    const mix=inkPalette(color,ink);
    return (x,y,out)=>mix(data[(y%v)*u+x%u],out)
  }
  if(mode==='repeat'||(!grain&&repeat))return (x,y,out)=>{
    const i=((y%v)*u+x%u)*4;
    out[0]=data[i];out[1]=data[i+1];out[2]=data[i+2]
  };
  const ax=axis(u,w),ay=axis(v,h),S=grain?.width||1,g=grain?.data,stride=paint.channels??4;
  const read=(x,y,out)=>{
    const y0=ay.first[y]*u,y1=ay.second[y]*u,ty=ay.t[y];
    const x0=ax.first[x],x1=ax.second[x],tx=ax.t[x],A=(y0+x0)*stride,B=(y0+x1)*stride,C=(y1+x0)*stride,D=(y1+x1)*stride;
    const l=((y%S)*S+(x%S))*4;
    const stroke=ink?clamp((bilinear(data[A],data[B],data[C],data[D],tx,ty)/255-.5)*3.3*(w/u)+.5):0;
    for(let c=0;c<3;c++){
      const rgb=ink?srgb[color[c]]*(1-stroke)+srgb[ink[c]]*stroke:
        bilinear(srgb[data[A+c]],srgb[data[B+c]],srgb[data[C+c]],srgb[data[D+c]],tx,ty);
      out[c]=byte(g?rgb*g[l+c]/128:rgb)
    }
  };
  // If each macro row is horizontally constant across the whole 8 x 8
  // window, bilinear filtering has no X dependence. Still read each Y
  // separately and compare every source pixel, including isolated marks.
  if(!g&&!ink&&stride===4&&data.byteOffset%4===0){
    const pixels=new Uint32Array(data.buffer,data.byteOffset,u*v);
    read.flatAcross=(x,y)=>{
      const left=ax.first[x],right=ax.second[Math.min(w-1,x+7)],last=ay.second[Math.min(h-1,y+7)];
      for(let j=ay.first[y];j<=last;j++){
        const k=j*u,value=pixels[k+left];
        for(let i=left+1;i<=right;i++)if(pixels[k+i]!==value)return false
      }
      return true
    }
  }
  return read
}

// One integer gain per channel must work at all positions with the same
// phase. The measured display byte is monotone in this gain. Find the first
// integer that reaches both lower bounds. If it exceeds either upper bound
// the whole layer mode is impossible, irrespective of how the gain is fitted.
function gainConflict(src,w,h,paint,size,maxError){
  const grain=image(1,1),read=readNative(w,h,{paint,grain}),out=new Uint8Array(3);
  const tolerance=Math.floor(maxError);
  function value(x,y,c,gain){
    grain.data[c]=gain;read(x,y,out);return out[c]
  }
  for(let i=0;i<32;i++){
    const x=Math.floor((i%8)*(w-size-1)/7),y=Math.floor((i%5)*(h-size-1)/4);
    const u=x+(i%2?size:0),v=y+(i%2?0:size);
    for(let c=0;c<3;c++){
      const a=src[4*(y*w+x)+c],b=src[4*(v*w+u)+c];
      let lo=0,hi=256;
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(value(x,y,c,mid)<a-tolerance||value(u,v,c,mid)<b-tolerance)lo=mid+1;
        else hi=mid
      }
      if(lo>255||value(x,y,c,lo)>a+tolerance||value(u,v,c,lo)>b+tolerance)
        return {kind:'gain-phase',channel:c,first:[x,y],second:[u,v],minimumGain:lo}
    }
  }
  return null
}

// Display-domain RGB errors and nonoverlapping 8 x 8 luminance SSIM.
// A single fine feature can reject a candidate with an excellent global score.
function measure(source,w,h,candidate,visit,stop){
  const read=readNative(w,h,candidate),out=new Uint8Array(3);
  const samples=w*h*3,ceiling=stop?stop.maxRMS**2*samples:Infinity;
  let min=1,ssim=0,count=0,peak=0,square=0,large=0,worst=0;
  for(let by=0;by<h;by+=8)for(let bx=0;bx<w;bx+=8){
    const flat=read.flatAcross?.(bx,by);
    let u=0,v=0,uu=0,vv=0,uv=0,n=0,err=0,local=0;
    for(let y=by;y<Math.min(by+8,h);y++)for(let x=bx;x<Math.min(bx+8,w);x++){
      const i=4*(y*w+x);if(!flat||x===bx)read(x,y,out);
      const a=.2126*out[0]+.7152*out[1]+.0722*out[2];
      const b=.2126*source[i]+.7152*source[i+1]+.0722*source[i+2];
      for(let c=0;c<3;c++){
        const d=Math.abs(source[i+c]-out[c]);
        square+=d*d;err+=d;local=Math.max(local,d);large+=d>12?1:0
      }
      u+=a;v+=b;uu+=a*a;vv+=b*b;uv+=a*b;n++
    }
    const a=u/n,b=v/n;
    const q=clamp(((2*a*b+6.5025)*(2*(uv/n-a*b)+58.5225))/
      ((a*a+b*b+6.5025)*((uu+vv)/n-a*a-b*b+58.5225)),-1,1);
    const proof=visit?.(count,q,local);
    if(proof)return {proof};
    if(stop){
      if(local>stop.maxError||q<stop.minBlock)return {proof:{kind:'block',index:count,ssim:q,peak:local}};
      // Even if all remaining pixels are exact, the RMS can never recover.
      if(square>ceiling){
        const minimumRMS=Math.sqrt(square/samples);
        if(minimumRMS>stop.maxRMS)return {proof:{kind:'rms-floor',minimumRMS,blocks:count+1}}
      }
    }
    peak=Math.max(peak,local);ssim+=q;count++;min=Math.min(q,min);worst=Math.max(worst,err/(3*n))
  }
  return {ssim:ssim/count,minBlock:min,peak,rms:Math.sqrt(square/(w*h*3)),large:large/(w*h*3),worstBlockMAE:worst}
}
function verifySource(source,w,h){
  const bytes=textureBytes(w,h);
  if(!(source instanceof Uint8Array)||source.length!==w*h*4)throw TypeError('Expected RGBA8 data');
  return bytes
}
export function checkTexture(source,w,h,candidate){
  verifySource(source,w,h);
  if(!candidate?.paint)throw TypeError('A cooked image candidate is required');
  return measure(source,w,h,candidate)
}
function costOf(mode,{paint,grain,table,extra,atlas}){
  let bytes=textureBytes(paint.width,paint.height,paint.channels);
  if(grain)bytes+=textureBytes(grain.width,grain.height);
  if(table)bytes+=table.data.length;
  if(extra)bytes+=extra.data.length;
  if(atlas)bytes+=mode==='basis'?atlas.data.length:textureBytes(atlas.width,atlas.height,atlas.channels);
  return bytes
}

export function cookTexture(source,w,h,{
  kind='color',macroSize=512,detailSize=256,minSSIM=.99,minBlock=.94,maxError=12,maxRMS=2,
  exactOnly=false,tables=true,fullTrials=false,budgetBytes=textureBytes(620)
}={}){
  const bytes=verifySource(source,w,h);
  if(![macroSize,detailSize,budgetBytes].every(n=>Number.isSafeInteger(n)&&n>=1))throw RangeError('Invalid texture limit');
  if(!['color','data'].includes(kind))throw TypeError('Expected color or data');
  if(![minSSIM,minBlock].every(n=>n>=-1&&n<=1&&Number.isFinite(n))||
     ![maxError,maxRMS].every(n=>n>=0&&n<=255&&Number.isFinite(n)))throw RangeError('Invalid quality threshold');
  if([exactOnly,tables,fullTrials].some(b=>typeof b!=='boolean'))throw TypeError('Expected boolean cooking options');
  const limit=Math.min(bytes-1,budgetBytes),gate={minSSIM,minBlock,maxError,maxRMS};
  const result={version:1,width:w,height:h,kind,mode:'original',sourceBytes:bytes,bytes,budgetBytes,
    withinBudget:bytes<=budgetBytes,gate,trials:[]};
  const exact=exactTile(source,w,h);
  if(exact){
    const [u,v]=exact,cost=textureBytes(u,v);
    if(cost<=limit){
      const paint=image(u,v,4,false);
      for(let y=0;y<v;y++)paint.data.set(source.subarray(y*w*4,(y*w+u)*4),y*u*4);
      return {...result,mode:'repeat',paint,repeat:[w/u,h/v],bytes:cost,withinBudget:true}
    }
    result.trials.push({mode:'repeat',bytes:cost,ok:false,reason:'budget'})
  }
  if(exactOnly||kind!=='color'||Math.max(w,h)<=macroSize)return result;
  for(let i=3;i<source.length;i+=4)if(source[i]!==255)return result;
  let u=w,v=h;
  while((u>macroSize||v>macroSize)&&!(u%2)&&!(v%2)){u/=2;v/=2}
  if(u>macroSize||v>macroSize||u<2||v<2)return result;
  const blocked=tables&&!(w%16||h%16)&&w<=4096&&h<=4096;
  const large=blocked&&w*h>=2048**2;
  const quick=!fullTrials&&w*h>=2048**2;
  // A poor smooth fit can still seed sparse repairs or a photo book. Stop
  // only above the larger of the two limits, keeping those modes reachable.
  const smoothLimit=large?{minBlock:-1,maxError:255,maxRMS:Math.max(maxRMS,5)}:gate;
  const bad=new Set();
  const visit=(index,q,peak)=>{
    if(q<minBlock||peak>maxError){
      const x=index%(w/8),y=Math.floor(index/(w/8));
      bad.add((y>>1)*(w/16)+(x>>1))
    }
  };
  const test=(mode,params,verified)=>{
    const cost=costOf(mode,params);
    const trial={mode,bytes:cost};
    if(mode==='stamp')trial.stampMethod=params.repeat?'coverage':'distance';
    if(cost>limit){result.trials.push({...trial,ok:false,reason:'budget'});return null}
    const stop=quick?(mode==='smooth'?smoothLimit:gate):null;
    const score=verified??measure(source,w,h,{...params,mode},large&&mode==='smooth'?visit:null,stop);
    if(score.proof){
      result.trials.push({...trial,ok:false,reason:'quality',proof:score.proof});
      return null
    }
    const ok=score.ssim>=minSSIM&&score.minBlock>=minBlock&&score.peak<=maxError&&score.rms<=maxRMS;
    result.trials.push({...trial,score,ok,...(ok?{}:{reason:'quality'})});
    return ok?{...result,...params,mode,score,bytes:cost,withinBudget:true}:null
  };
  const smoothCost=textureBytes(u,v);
  let paint,pass;
  if(smoothCost<=limit){
    paint=downColor(source,w,h,u,v);
    pass=test('smooth',{paint});if(pass)return pass
  }else result.trials.push({mode:'smooth',bytes:smoothCost,ok:false,reason:'budget'});
  const smooth=result.trials.find(t=>t.mode==='smooth')?.score;
  if(large&&bad.size&&smooth?.ssim>=minSSIM&&smooth.rms<=maxRMS){
    const sparse=sparseTiles(source,w,h,paint,bad,limit);
    if(sparse.required)result.trials.push({mode:'sparse',...sparse,ok:false,reason:'budget'});
    else{pass=test('sparse',sparse);if(pass)return pass}
  }
  const stamp=stamps(source,w,h,u,v,maxError);
  if(stamp){
    const {mask,color,ink}=stamp,scalar=tables&&w<=4096&&h<=4096;
    const tile=scalar&&coverageTile(mask,w,h,Math.min(limit,textureBytes(u,v,1)));
    if(tile){pass=test('stamp',{...tile,color,ink});if(pass)return pass}
    const cost=textureBytes(u,v,scalar?1:4);
    const proof=cost<=limit&&quick&&distanceConflict(source,w,h,w/u,maxError);
    if(cost>limit||proof){
      result.trials.push({mode:'stamp',stampMethod:'distance',bytes:cost,ok:false,
        ...(proof?{reason:'quality',proof}:{reason:'budget'})})
    }else{
      pass=test('stamp',{paint:distanceStamp(mask,w,h,u,v,scalar),color,ink});if(pass)return pass
    }
    if(blocked){
      const label=labelTiles(mask,w,h,limit);
      if(label){
        pass=test('label',{...label,color:stamp.color,ink:stamp.ink});if(pass)return pass
      }else result.trials.push({mode:'label',ok:false,reason:'budget'})
    }
  }
  const size=detailSize;
  if(!(w%size||h%size)&&w/size>=2&&h/size>=2){
    const cost=smoothCost+textureBytes(size);
    if(cost>limit)result.trials.push({mode:'layers',bytes:cost,ok:false,reason:'budget'});
    else{
      const proof=quick&&gainConflict(source,w,h,paint,size,maxError);
      if(proof)result.trials.push({mode:'layers',bytes:cost,ok:false,reason:'quality',proof});
      else{
        const grain=foldGrain(source,w,h,paint,size);
        pass=test('layers',{paint,grain,repeat:[w/size,h/size]});if(pass)return pass
      }
    }
  }
  // Restrict the optional photo search to large, opaque, low-energy inputs.
  // Busy pictures and small maps keep the original without training a book.
  if(large&&smooth?.rms<=5){
    const wide=limit>=textureBytes(1102,620)&&smooth.rms>2&&!(w%32||h%32);
    const {verified,...photo}=photoTables(source,w,h,gate,limit,wide,quick);
    if(photo.required||photo.proof)result.trials.push({mode:'basis',...photo,ok:false,reason:'budget'});
    else{pass=test('basis',photo,verified);if(pass)return pass}
  }
  return result
}

// Separate opt-in path for two opaque, non-color maps. Do not evaluate
// tangent vectors or roughness with the color texture's luminance metric.
export function cookNormalArm(normal,arm,w,h,{maxAngle=.5,maxAngleRMS=.1,exactOnly=false}={}){
  const bytes=verifySource(normal,w,h);
  verifySource(arm,w,h);
  if(![maxAngle,maxAngleRMS].every(n=>Number.isFinite(n)&&n>=0&&n<=180)||typeof exactOnly!=='boolean')
    throw RangeError('Invalid normal quality gate');
  const result={version:1,width:w,height:h,kind:'normal-arm',mode:'original',
    sourceBytes:bytes*2,bytes:bytes*2,gate:{maxAngle,maxAngleRMS}};
  if(exactOnly)return {...result,reason:'exact'};
  if(w>4096||h>4096)return {...result,reason:'dimensions'};
  const metal=arm[2],n=w*h;
  for(let i=0;i<normal.length;i+=4){
    if(normal[i+3]!==255||arm[i+3]!==255)return {...result,reason:'alpha'};
    if(arm[i+2]!==metal)return {...result,reason:'varying-metal'};
    if(normal[i+2]<128)return {...result,reason:'negative-z'}
  }
  // Quantized tangent vectors recur on flatter surfaces. Probe dispersed
  // positions before committing memory and hash work to a noisy normal map.
  let keys;
  if(n>=32768){
    const seen=new Uint32Array(16384);
    let hits=0;
    for(let i=0;i<8192;i++){
      const p=4*Math.floor((Math.imul(i,0x9e3779b1)>>>0)*n/4294967296);
      const key=(normal[p]<<16)|(normal[p+1]<<8)|normal[p+2],slot=Math.imul(key,0x9e3779b1)>>>18;
      if(seen[slot]===key)hits++;
      seen[slot]=key
    }
    if(hits>=1024)keys=seen.fill(0)
  }
  // Serialize planes separately for compression. The browser uploads a
  // single RGBA8 map in XY normal, ambient occlusion, roughness order.
  const planes=new Uint8Array(n*4);
  function project(i,j){
    const x=normal[i]/127.5-1,y=normal[i+1]/127.5-1,z=normal[i+2]/127.5-1;
    const length=Math.sqrt(x*x+y*y+z*z);
    const a=planes[j]=Math.round((1+x/length)*127.5);
    const b=planes[n+j]=Math.round((1+y/length)*127.5);
    const u=a/127.5-1,v=b/127.5-1,zz=1-u*u-v*v;
    return zz<=0?-1:Math.acos(clamp((x*u+y*v+z*Math.sqrt(zz))/length,-1,1))*180/Math.PI
  }
  let peak=0,square=0;
  if(keys){
    const codes=new Uint16Array(keys.length),angles=new Float64Array(keys.length);
    for(let i=0,j=0;i<normal.length;i+=4,j++){
      const key=(normal[i]<<16)|(normal[i+1]<<8)|normal[i+2],slot=Math.imul(key,0x9e3779b1)>>>18;
      // Only a full RGB match may reuse the vector. Zero is impossible
      // here because the positive-Z gate already checked the blue channel.
      if(keys[slot]===key){
        planes[j]=codes[slot]&255;planes[n+j]=codes[slot]>>8
      }else{
        const e=project(i,j);
        if(e<0)return {...result,reason:'grazing-normal'};
        keys[slot]=key;codes[slot]=planes[j]|(planes[n+j]<<8);angles[slot]=e
      }
      planes[2*n+j]=arm[i];planes[3*n+j]=arm[i+1];
      const e=angles[slot];peak=Math.max(peak,e);square+=e*e
    }
  }else{
    for(let i=0,j=0;i<normal.length;i+=4,j++){
      const e=project(i,j);
      if(e<0)return {...result,reason:'grazing-normal'};
      planes[2*n+j]=arm[i];planes[3*n+j]=arm[i+1];
      peak=Math.max(peak,e);square+=e*e
    }
  }
  const score={maxDegrees:peak,rmsDegrees:Math.sqrt(square/n),peakAO:0,peakRoughness:0,peakMetal:0};
  if(peak>maxAngle||score.rmsDegrees>maxAngleRMS)return {...result,score,reason:'angle'};
  return {...result,mode:'xyar',score,metal,planes,bytes}
}
