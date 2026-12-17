// Optional build-only inputs. Never imported by the browser runtime.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';

const revision='58439efd892f6738f7ffc4e7fcf3cd50ecb9a3b2';
const hashes={
  "LICENSE": "f50e32f96aacf63d90362309a85de33d133192acb3fc9178c55e23cec92bc8dc",
  "tiny_bvh.h": "3e19ae7e4dd587d6392bf0fe61cc99efac765633ec1e565689a10a494495fdb7",
  "tiny_bvh_arm_double.h": "941d0682af0c8cddc632b9284311b9b40d2bd83feeee8186059aa2a01a7075e0",
  "tiny_bvh_arm_float.h": "c6536e678bc12cb66751f77ffc939aac0b15a3fc4826beb6fc29d616fc601a86",
  "tiny_bvh_base.h": "60b9ae208661f2ec6910049678499cb00abf74fb4c7b9aa7805ff9f83879e187",
  "tiny_bvh_x86_double.h": "aed9ffa75a06f667ac33dd0d37c6f6f0860395db36c804e334d9e17734a58f5f",
  "tiny_bvh_x86_float.h": "568cb93ff178e12a29e3c3be72f818190bb338f612ed08da3992ac1d356c0734"
};
const check=process.argv.includes('--check');
const directory=resolve(process.argv.slice(2).find(a=>a!=='--check')||'build/tinybvh');
if(!check)await mkdir(directory,{recursive:true});
for(const [file,expected] of Object.entries(hashes)){
  const path=join(directory,file);
  let data=await readFile(path).catch(e=>{if(e.code!=='ENOENT'||check)throw e;return null});
  const missing=!data;
  if(missing){
    const res=await fetch('https://raw.githubusercontent.com/jbikker/tinybvh/'+revision+'/'+file,
      {signal:AbortSignal.timeout(30000),redirect:'error'});
    if(!res.ok||Number(res.headers.get('content-length'))>4*1024*1024)throw Error('Could not fetch '+file);
    data=new Uint8Array(await res.arrayBuffer())
  }
  if(createHash('sha256').update(data).digest('hex')!==expected)throw Error('Unexpected TinyBVH SHA-256 for '+file);
  if(missing)await writeFile(path,data,{flag:'wx'})
}
console.log('Verified TinyBVH '+revision+', '+Object.keys(hashes).length+' files.');
