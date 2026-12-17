import {AdditiveBlending,BufferAttribute,BufferGeometry,Points,ShaderMaterial} from 'three';
import {surfaceRelief} from './relief.js';
import {clamp} from './math.js';

const maxPayload=24+65535*6+200000*22;

// One scalar weight per welded vertex. Keep the original texture chart
// coordinates and clamp displacement so a thin silhouette survives.
function smooth(xyz,corners,{mask,passes=6,strength=.355,maxStep=.0008}){
  if(typeof mask!=='function'||!Number.isInteger(passes)||passes<0||passes>32||
    !Number.isFinite(strength)||strength<0||strength>.5||!Number.isFinite(maxStep)||maxStep<0)
    throw RangeError('Invalid scan smoothing');
  if(!passes||!strength||!maxStep)return;
  const n=xyz.length/3,delta=new Float32Array(xyz.length),weight=new Float32Array(n);
  for(const i of corners)weight[i]++;
  for(let i=0;i<n;i++){
    const t=mask(xyz[3*i],xyz[3*i+1],xyz[3*i+2],i);
    if(!Number.isFinite(t)||t<0||t>1)throw RangeError('Expected a scan mask in [0,1]');
    weight[i]=weight[i] ? strength*t*t*(3-2*t)/weight[i] : 0
  }
  for(let pass=0;pass<passes;pass++){
    delta.fill(0);
    for(let i=0;i<corners.length;i++){
      const j=corners[i],w=weight[j];
      if(!w)continue;
      const a=3*j,b=3*corners[i%3===2?i-2:i+1],c=3*corners[i%3===0?i+2:i-1];
      for(let k=0;k<3;k++)delta[a+k]+=w*(xyz[b+k]+xyz[c+k]-2*xyz[a+k])
    }
    for(let i=0;i<xyz.length;i++)xyz[i]+=clamp(delta[i],-maxStep,maxStep)
  }
}

function header(view){
  if(view.byteLength<24)throw RangeError('Incomplete scan header');
  const u32=i=>view.getUint32(i,true);
  const side=u32(4),scale=u32(8),vertices=u32(12),faces=u32(16),charts=u32(20);
  if(u32(0)!==0x31425353||vertices>65535||faces>200000||charts>faces||
    !side||!scale||!vertices||!faces||!charts)throw RangeError('Invalid SSB1 scan header');
  return {side,scale,vertices,faces,charts,bytes:24+vertices*6+faces*6+charts*16}
}

// SSB1 stores shared vertices in chart order. Compute normals on welded
// geometry first so changing a texture chart does not split a highlight.
export function decodeScan(buffer,options={}){
  const view=ArrayBuffer.isView(buffer)?new DataView(buffer.buffer,buffer.byteOffset,buffer.byteLength):new DataView(buffer);
  const {side,scale,vertices,faces,charts,bytes}=header(view),u16=i=>view.getUint16(i,true);
  if(view.byteLength!==bytes)throw RangeError('Invalid scan size');
  const xyz=new Float32Array(3*vertices),corners=new Uint16Array(3*faces);
  const ids=corners.length<=65535?new Uint16Array(corners.length):new Uint32Array(corners.length);
  const split=new Uint16Array(corners.length);
  // Atlas coordinates stay in [0,1]. At 2560 texels this loses under .02 texel.
  const uv=new Uint16Array(corners.length*2),seen=new Uint32Array(vertices),map=new Uint32Array(vertices);
  const prev=[0,0,0];
  let p=24,t=0,last=0,n=0;
  for(let i=0;i<xyz.length;i++,p+=2){
    const j=i%3;
    prev[j]=((prev[j]+u16(p))<<16)>>16;
    xyz[i]=prev[j]/scale
  }
  for(let chart=1;chart<=charts;chart++){
    const u=u16(p),v=u16(p+2),res=u16(p+4),count=u16(p+6);
    const x=view.getFloat32(p+8,true),y=view.getFloat32(p+12,true);
    p+=16;
    if(u>2||v>2||u===v||!count||!res||!Number.isFinite(x+y)||t+count*3>corners.length||
      p+count*6+(charts-chart)*22>view.byteLength)throw RangeError('Invalid scan chart');
    for(let i=0;i<count*3;i++,p+=2){
      last=(last+u16(p))&65535;
      if(last>=vertices)throw RangeError('Invalid scan index');
      if(seen[last]!==chart){
        seen[last]=chart;map[last]=n;split[n]=last;
        const a=Math.round(65535*(xyz[last*3+u]*res+x)/side);
        const b=Math.round(65535*(xyz[last*3+v]*res+y)/side);
        if(a<0||a>65535||b<0||b>65535)throw RangeError('Texture coordinate outside the atlas');
        uv[n*2]=a;uv[n*2+1]=b;
        n++
      }
      corners[t]=last;ids[t++]=map[last]
    }
  }
  if(t!==3*faces||p!==view.byteLength)throw RangeError('Incomplete scan');
  if(options.mask!==undefined)smooth(xyz,corners,options);
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(xyz,3));
  geometry.setIndex(new BufferAttribute(corners,1));
  geometry.computeVertexNormals();
  if(options.relief!==false)geometry.setAttribute('saltRelief',surfaceRelief(geometry,{
    passes:4,gain:2.9,...options.relief,remap:split.subarray(0,n)
  }));
  const normals=geometry.attributes.normal.array,pos=new Float32Array(n*3),nor=new Float32Array(n*3);
  for(let i=0;i<n;i++)for(let j=0;j<3;j++){
    pos[3*i+j]=xyz[3*split[i]+j];nor[3*i+j]=normals[3*split[i]+j]
  }
  geometry.setAttribute('position',new BufferAttribute(pos,3));
  geometry.setAttribute('normal',new BufferAttribute(nor,3));
  geometry.setAttribute('uv',new BufferAttribute(uv.slice(0,n*2),2,true));
  geometry.setIndex(new BufferAttribute(n<=65535&&ids.BYTES_PER_ELEMENT===4?new Uint16Array(ids):ids,1));
  geometry.computeBoundingSphere();
  return {geometry,positions:xyz}
}

// Bound the inflated payload while streaming. The caller owns fetch and cancellation.
export async function decodeScanGzip(stream,options){
  const reader=stream.pipeThrough(new DecompressionStream('gzip')).getReader();
  let total=0,data=new Uint8Array(24);
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      const end=total+value.byteLength;
      if(end>maxPayload)throw RangeError('Inflated scan exceeds SSB1 limit');
      // Read the fixed header before allocating exactly one inflated image.
      if(total<24&&end>=24){
        data.set(value.subarray(0,24-total),total);
        const {bytes}=header(new DataView(data.buffer));
        const full=new Uint8Array(bytes);
        full.set(data);data=full
      }
      if(end>data.length)throw RangeError('Inflated scan exceeds declared length');
      data.set(value,total);total=end
    }
  }catch(error){await reader.cancel().catch(()=>{});throw error}
  finally{reader.releaseLock()}
  if(!total)throw RangeError('Empty scan');
  if(total!==data.length)throw RangeError('Truncated scan stream');
  return decodeScan(data,options)
}

export const scanGradientGLSL=`
  // Reconstruct a surface gradient in metres. Clamp at the silhouette.
  vec3 uneven(vec3 p,vec3 n,float h){
    vec3 dp=dFdx(p),dq=dFdy(p);
    vec3 a=cross(dq,n),b=cross(n,dp);
    float det=dot(dp,a);
    vec3 g=dFdx(h)*a+dFdy(h)*b;
    return normalize(n-sign(det)*g/max(1e-12,abs(det)+3.6*length(g)));
  }
`;

// Keep a single point per original vertex. A moving plane suppresses the
// points behind the developed area using only one additional draw.
export function scanPoints(positions,{axis=[0,1,0],plane={value:0},power={value:0},scale={value:1}}={}){
  if(!(positions instanceof Float32Array)||!positions.length||positions.length%3||
    !Array.isArray(axis)||axis.length!==3||!axis.every(Number.isFinite)||!Math.hypot(...axis))
    throw TypeError('Expected XYZ positions and a nonzero scan direction');
  const g=new BufferGeometry();
  g.setAttribute('position',new BufferAttribute(positions,3));
  const m=new ShaderMaterial({
    uniforms:{readPlane:plane,readPower:power,pointScale:scale,planeAxis:{value:axis}},
    transparent:true,blending:AdditiveBlending,depthWrite:false,
    vertexShader:`
      uniform vec3 planeAxis;
      uniform float pointScale,readPlane,readPower;
      varying float glow;
      void main(){
        float d=dot(position,planeAxis)-readPlane;
        float gate=1.-smoothstep(-.012,.003,d);
        vec4 v=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*v;
        gl_Position.z-=.000054;
        float beam=exp(-abs(d)*62.);
        glow=gate*readPower*(.57+.43*beam);
        gl_PointSize=clamp(pointScale*(.00084+.00053*beam)/max(.01,-v.z),1.85,4.8);
      }`,
    fragmentShader:`
      varying float glow;
      void main(){
        vec2 d=gl_PointCoord*2.-1.;
        float fade=1.-smoothstep(.06,1.,dot(d,d));
        gl_FragColor=vec4(.54,.87,1.,fade*glow);
      }`
  });
  const points=new Points(g,m);
  let disposed=false;
  points.dispose=()=>{
    if(disposed)return;
    disposed=true;points.removeFromParent();g.dispose();m.dispose()
  };
  return points
}
