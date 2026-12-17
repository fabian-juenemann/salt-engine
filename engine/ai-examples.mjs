// Resolve only release metadata. No filesystem paths come from the client.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {indexExperiences} from './experience-search.js';
import {experienceURL} from './experience-route.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const json=async name=>JSON.parse(await readFile(join(root,'docs',name+'.json'),'utf8'));
const base='https://salt.invalid/';
const route=id=>experienceURL(id,{base}).slice(base.length-1);
export async function exampleLibrary(){
  const [rows,sources]=await Promise.all([json('experiences'),json('experience-files')]);
  const index=indexExperiences(rows);
  return async({query,key,doc,offset=0,limit},{guide,excerpt,answer,fail})=>{
    if(!key){
      if(doc!==undefined)return fail('Choose an example key before requesting source.');
      const page=index.search(query??'',{offset,limit:Math.min(limit??6,32)});
      page.hits=page.hits.map(hit=>({...hit,route:route(hit.id)}));
      return answer(page)
    }
    const row=rows.find(r=>r.id===key);
    if(!row)return fail('Unknown example key. Use salt_examples without key to search.');
    const {id,title,summary,modules,entry,example}=row,files=sources[entry];
    if(doc!==undefined){
      if(!Number.isSafeInteger(doc)||doc<0||doc>=files.length)return fail('Choose a valid document index.',{files});
      const file=files[doc];
      if(!/^examples\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.scene)?\.(?:js|json|html|css)$/.test(file))
        return fail('Unrecognized source file.');
      const path=join(root,file),info=await lstat(path);
      if(!info.isFile()||info.size>2000000||await realpath(path)!==path)return fail('Source is unavailable.');
      return answer({id,file,...excerpt(await readFile(path,'utf8'),offset,limit??50)})
    }
    const tip=guide.inspect(example);
    return answer({id,title,summary,route:route(id),modules,
      recipe:tip?.id?{id:tip.id,code:tip.code,tradeoff:tip.tradeoff,verify:tip.verify}:{id:example},
      files,kit:row.kit?entry:null,
      use:row.kit?'Choose this kit in salt_scene. Read the .scene.json source for a complete input.':
        'Adapt the source with your own media or mount the optional lab from the same origin.',
      embed:"import {mountExperience} from 'saltkit-webgl/experience-page'\nconst demo = mountExperience(host, '"+id+"', {base:'/lab/'})\nawait demo.ready\nconsole.log(demo.controls())\n// Call demo.dispose() on teardown"})
  }
}
