// A kit only receives JSON from its own document directory. Authored data
// cannot supply a loader URL, JavaScript expression or module specifier.
export async function readKit(name,plan,{signal,maxBytes=1048576}={}){
  if(typeof name!=='string'||!/^[a-z][a-z0-9-]{0,62}$/.test(name)||typeof plan!=='function')
    throw TypeError('Expected a kit name and validator');
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>4194304)throw RangeError('Invalid scene byte limit');
  const response=await fetch('./scene.json',{signal,mode:'same-origin',redirect:'error',cache:'no-cache'});
  if(!response.ok)throw Error('Missing '+name+' scene.json ('+response.status+')');
  const limit=()=>RangeError('Scene exceeds '+maxBytes+' bytes');
  if(Number(response.headers.get('Content-Length'))>maxBytes){
    await response.body?.cancel();throw limit()
  }
  const reader=response.body?.getReader();
  if(!reader)throw Error('Missing scene body');
  const decode=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,text='';
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maxBytes){await reader.cancel();throw limit()}
      text+=decode.decode(value,{stream:true})
    }
  }finally{reader.releaseLock()}
  const scene=JSON.parse(text+decode.decode(),(key,value)=>{
    if(key==='__proto__'||key==='prototype'||key==='constructor')throw Error('Invalid scene key '+key);
    if(typeof value==='number'&&!Number.isFinite(value))throw RangeError('Invalid scene value '+key);
    return value
  });
  signal?.throwIfAborted();
  if(scene?.version!==1||scene.kit!==name)throw Error('Expected '+name+' scene v1');
  await plan(scene);
  signal?.throwIfAborted();
  return scene
}
