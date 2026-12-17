// RVM1. Store the chart axes as float32 and visibility as linear UNORM8.
// Most texels are open. RLE compresses same-byte runs. Raw is the upper bound.
const header=64,magic=0x314d5652;
function validate(w,h,c,maxBytes){
  const n=w*h*c;
  if(![w,h,c,maxBytes].every(Number.isSafeInteger)||w<1||w>16384||h<1||h>16384||c<1||c>4||n>maxBytes)
    throw RangeError('Invalid ray chart size or budget');
  return n
}
export function encodeRayMask(chart,{maxBytes=64*1048576}={}){
  const {width:w,height:h,channels:c,data}=chart;
  const n=validate(w,h,c,maxBytes);
  if(!(data instanceof Uint8Array)||data.length!==n)throw RangeError('Bad ray chart data');
  const bytes=new Uint8Array(n+header),view=new DataView(bytes.buffer);
  view.setUint32(0,magic,true);view.setUint16(4,w,true);view.setUint16(6,h,true);
  bytes[8]=c;
  const rays=chart.stats?.rays??0;
  if(!Number.isSafeInteger(rays)||rays<0)throw RangeError('Bad ray count');
  view.setFloat64(12,rays,true);
  let b=20;
  for(const field of [chart.origin,chart.u,chart.v]){
    for(const n of [field?.x??field?.[0],field?.y??field?.[1],field?.z??field?.[2]]){
      if(!Number.isFinite(n)||!Number.isFinite(Math.fround(n)))throw RangeError('Bad ray chart axis');
      view.setFloat32(b,n,true);b+=4
    }
  }
  let p=header,i=0;
  while(i<n&&p+2<bytes.length){
    const value=data[i],start=i++;
    while(i<n&&i-start<255&&data[i]===value)i++;
    bytes[p++]=i-start;bytes[p++]=value
  }
  if(i===n){bytes[9]=1;return bytes.slice(0,p)}
  bytes.set(data,header);return bytes
}

export function decodeRayMask(source,{maxBytes=64*1048576}={}){
  if(!(source instanceof ArrayBuffer||source instanceof Uint8Array))throw TypeError('Expected RVM1 bytes');
  const bytes=source instanceof Uint8Array?source:new Uint8Array(source);
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length<header||view.getUint32(0,true)!==magic||bytes[9]>1)throw Error('Unsupported RVM1 input');
  const width=view.getUint16(4,true),height=view.getUint16(6,true),channels=bytes[8];
  const n=validate(width,height,channels,maxBytes),rays=view.getFloat64(12,true);
  if(!Number.isSafeInteger(rays)||rays<0||bytes.length>n+header)throw RangeError('Bad RVM1 payload');
  function vector(at){
    const a=[view.getFloat32(at,true),view.getFloat32(at+4,true),view.getFloat32(at+8,true)];
    if(!a.every(Number.isFinite))throw RangeError('Invalid RVM1 vector');
    return a
  }
  const origin=vector(20),u=vector(32),v=vector(44);
  let data;
  if(bytes[9]){
    if(bytes.length%2)throw RangeError('Partial RVM1 run');
    let i=0;
    for(let p=header;p<bytes.length;p+=2){
      if(!bytes[p]||(i+=bytes[p])>n)throw RangeError('Invalid RVM1 run')
    }
    if(i!==n)throw RangeError('Truncated RVM1 image');
    data=new Uint8Array(n);i=0;
    for(let p=header;p<bytes.length;p+=2){data.fill(bytes[p+1],i,i+bytes[p]);i+=bytes[p]}
  }else{
    if(bytes.length!==n+header)throw RangeError('Bad RVM1 image length');
    data=bytes.subarray(header)
  }
  return {origin,u,v,width,height,channels,data,stats:{rays}}
}
