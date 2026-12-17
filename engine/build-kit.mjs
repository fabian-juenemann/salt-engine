// Trusted renderer code is selected by the host. A model supplies a validated
// JSON document. Never interpolate JSON into HTML or executable sources.
import {join,resolve} from 'node:path';
import {lstat,readdir,readFile} from 'node:fs/promises';
const optional=path=>lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e});
const file=async(path,max=4*1048576)=>{
  const stat=await lstat(path);
  if(!stat.isFile()||stat.size>max)throw Error('Missing or oversized local kit file.');
  return readFile(path)
};
const mediaFile=/^[a-z0-9][a-z0-9 ._-]*\.(?:jpg|jpeg|png|bin|webp|svg|txt|json|glb|mp3|wav|woff2|ktx2|avif)$/i;
export async function buildRenderer(kit,scene,{put,signal,meter=false}={}){
  const {name,source}=kit;
  if(scene.kit!==name||!/^[a-z][a-z0-9-]{0,62}$/.test(name))throw Error('Mismatched renderer kit.');
  const template=join(source,name);
  const sceneData=Buffer.from(JSON.stringify(scene));
  if(sceneData.length>1048576)throw Error('scene.json must fit 1 MiB.');
  let html=(await file(template+'.html')).toString('utf8');
  const css=await optional(template+'.css');
  let build;
  try{({build}=await import('esbuild'))}catch{throw Error('Install esbuild to build a standalone page.')}
  const common={bundle:true,target:'es2022',write:false,format:'esm',charset:'utf8',minify:true,legalComments:'eof',logLevel:'silent'};
  const plugins=[];
  if(meter){
    const proxy=resolve(source,'meter-stage.js'),runtime=resolve(source,'../engine/runtime.js');
    plugins.push({name:'lab-stage',setup(b){
      b.onResolve({filter:/runtime\.js$/},args=>{
        if(args.importer!==proxy&&resolve(args.resolveDir,args.path)===runtime)return {path:proxy}
      })
    }});
    const compiled=await build({...common,loader:{'.css':'text'},entryPoints:[join(source,'live-meter.js')]});
    await put('meter.js',compiled.outputFiles[0].contents);
    html=html.replace(/<head>/i,'<head>\n<script type="module" src="../meter.js"></script>')
  }
  signal?.throwIfAborted();
  const result=await build({...common,plugins,entryPoints:[template+'.js'],outfile:name+'.js'});
  if(result.outputFiles.length!==1)throw Error('Expected a self-contained JavaScript module.');
  await put(name+'/'+name+'.js',result.outputFiles[0].contents);
  if(css)await put(name+'/'+name+'.css',await file(template+'.css'));
  async function media(path,rel,level){
    if(level>8)throw Error('Kit media folders are too deep.');
    for(const entry of (await readdir(path,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      const n=entry.name,from=join(path,n),dest=rel+'/'+n;
      if(entry.isDirectory()&&/^[a-z0-9][\w-]*$/i.test(n))await media(from,dest,level+1);
      else if(entry.isFile()&&mediaFile.test(n))await put(dest,await file(from,32*1048576));
      else throw Error('Unsupported media in renderer kit.')
    }
  }
  const base=join(source,'media');
  if((await optional(base))?.isDirectory()){
    for(const folder of (await readdir(base,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
      if(!folder.isDirectory()||!new RegExp('^'+name+'(?:-[a-z0-9-]+)?$').test(folder.name))continue;
      await media(join(base,folder.name),name+'/media/'+folder.name,0)
    }
  }
  await put(name+'/scene.json',sceneData);
  await put(name+'/index.html',Buffer.from(html))
}
