#!/usr/bin/env node
// Local command line adapter. Never import this file into a browser bundle.
import {parseArgs} from 'node:util';
import {resolve,dirname,join,extname,relative} from 'node:path';
import {existsSync} from 'node:fs';
import {mkdir,open,readdir,readFile,stat,writeFile} from 'node:fs/promises';
import {serveMcp} from './mcp-stdio.mjs';
import {openLibrary} from './ai-library.mjs';
import {editDistance} from './knowledge.js';
import {packAssets} from './ai-pack.mjs';
import {initStarter} from './ai-init.mjs';
import {listSceneAssets,SCENE_ASSETS} from './scene-assets.js';
import {SALT_TOOLS_SDK,createCodeModeMcpTools,runSaltCode} from './tools.mjs';

const help=`Salt CLI for local WebGL2 world building (English-only)

  salt init [blank|interactive|narrative|minimal] [--mechanic dial|rail|path|button|draw] [--look NAME] [--scale tabletop|human|monument] [--force]
                                       scaffold ready-to-run HTML, src/main.js (from saltkit-webgl/create) & playtest.json
  salt guide                           discover topics and usage
  salt guide "screen shake"            search modules, recipes & troubleshooting
  salt guide "black model"             search by rendering/audio/runtime symptom
  salt guide --group light             enumerate a topic
  salt guide --within director         list one module's recipes
  salt get performance-cinematic-lens  read code, limitations and verification
  salt get Mixer                       inspect a module with quickStart snippet
  salt types director                  exact TypeScript declarations (--text / --find)
  salt docs audio --text               readable numbered documentation with TOC
  salt docs audio --find duck          search inside one module's docs
  salt docs --all --find "duck"        search across all documentation files
  salt examples "captions"             search playable showcase examples
  salt examples --key cine --doc 0     read an example source file
  salt assets --categories             list all local catalog categories & counts
  salt assets --kind model --sort triangles --limit 25
                                       browse top hero GLB models by detail
  salt assets "concrete" --kind material --sheet work/candidates.jpg
                                       search & render visual thumbnail contact sheet
  salt assets "crane" --kind model --category industry
                                       search local models, PBR materials & sounds
  salt assets --kind scene [query]     search curated salt-media/scenes assets (adult.glb, person.glb, NASA space, portraits, fish) with exact licenses
  salt inspect-glb tevy/tower-crane    inspect GLB size in meters, pivot & parts
  salt sculta create --file work/prop.sculta --out public/assets/prop.glb [--dry-run]
                                       compile parametric hard-surface CAD to GLB (no Blender)
  salt pack --out public --materials id1,id2 --models k1,k2 --sounds s1 --scenes adult-actor --max-size 1024
                                       copy selected offline assets, write minimal
                                       catalogs, update CREDITS.txt & GPU budgets
  salt size [public]                   report bundle & asset size breakdown by type with budget warnings
  salt plan "bloom" "daylight" "voice" [--out work/engine-choices.md]
                                       batch-search building blocks & write plan table
  salt light golden                    plan cinematic lighting (dusk/sunset/night ok)
  salt light practical review.json     judge measured analyzeLightFrame data
  salt camera                          cinematography cheat sheet (scales, moves, rules)
  salt camera frame --center 0,1.5,0 --size 1.8,3,1.8 --scale ms --composition left-third
  salt camera frame --model tevy/tower-crane --scale ws --angle hero --composition right-third
                                       solve exact [eye, look, fov] + framing check
  salt camera pair --file work/pair.json
                                       180-degree two-shot, OTS or shot-reverse pair
  salt camera plan work/shots.json     compile storyboard into CameraKey[] + audit
  salt camera audit work/track.json    audit speed, 30/180-deg rules & subject framing
  salt motion walk --rig person        search MOT1 skeletal motions
  salt diagnose report.json            inspect a trace or application budget
  salt call salt_guide '{}'            pass raw JSON like an MCP client (or --file req.json)
  salt code "return salt.sceneAssets({category:'actor'}).map(a=>a.id)"
                                       Code-Mode runner: execute multi-step JS against \`salt.*\` in 1 call (--file / -)
  salt sdk                             print compact <2 KB TypeScript SDK for Code Mode
  salt tools                           list tool input schemas
  salt mcp [--legacy-tools]            run stdio MCP server (Code Mode by default: salt_sdk + salt_code; --legacy-tools adds all classic schemas)

Options:
  --pretty         indent JSON output
  --text           render docs/types/--find as plain numbered text
  --find TERM      search text inside docs/types (combine with --all for every doc)
  --file PATH      read JSON args (for call) or .sculta script (for sculta create)
  --sheet FILE     save labeled thumbnail contact sheet for assets search hits
  --dry-run        preview sculta create without writing files
  --force          overwrite existing files in salt init
  --limit N        page size (values above max are clamped and reported, never fatal)
  --offset N       continuation offset
  --catalog DIR    local media shelf root (assets, materials, sounds)
  --root DIR       enable private project tools
`;
const alias={get:'guide',types:'guide',docs:'guide',search:'assets'};
const options={};
for(const name of ['help','pretty','strict','loop','meter','text','all','categories','force','dry-run','scene-list','code-mode','legacy-tools'])options[name]={type:'boolean'};
for(const name of ['catalog','root','project','kind','group','within','scope','license','key','rig','category','style','sort','query','limit','offset','doc','find','out','file','id','title','sheet','look','mechanic','center','size','materials','models','sounds','scenes','max-size','maxBytes','maxMemory','maxTriangles','maxDuration','minFps','model','modelScale','subject','a','b','modelA','modelB','at','atA','atB','scale','fill','angle','composition','screen','facing','azimuth','pitch','roll','fov','focalLength','aspect','anchor','minY','mode','side','continuity','maxAngularSpeed','timeout'])
  options[name]={type:'string'};

async function readJson(path){
  if(!path)throw Error('Supply a JSON file or - for stdin');
  const file=path==='-'?null:await open(path,'r');
  try{
    if(file&&!(await file.stat()).isFile())throw Error('Expected a regular file');
    const data=[];let total=0;
    for await(const part of file?file.createReadStream({autoClose:false}):process.stdin){
      total+=part.length;if(total>2*1024*1024)throw Error('Input exceeds 2 MiB');
      data.push(part);
    }
    return JSON.parse(Buffer.concat(data,total).toString('utf8').replace(/^\uFEFF/,''));
  }finally{await file?.close()}
}

function formatDocsText(data){
  const lines=[];
  if(data.matches&&data.totalFiles!==undefined){
    lines.push(`# Docs search for "${data.query}" (${data.matchedFiles} of ${data.totalFiles} files matched)`);
    for(const m of data.matches){
      lines.push(`\n## ${m.file} (${m.hits} matches)`);
      for(const hit of m.matches){
        for(const c of hit.context){
          const mark=c.match?'>':' ';
          lines.push(`${mark} ${String(c.line).padStart(4)}: ${c.text}`);
        }
        lines.push('  ---');
      }
    }
    return lines.join('\n')+'\n';
  }
  if(data.matches){
    lines.push(`# ${data.file} - ${data.totalMatches} match(es) for "${data.query}"`);
    for(const hit of data.matches){
      lines.push('');
      for(const c of hit.context){
        const mark=c.match?'>':' ';
        lines.push(`${mark} ${String(c.line).padStart(4)}: ${c.text}`);
      }
      lines.push('  ---');
    }
    return lines.join('\n')+'\n';
  }
  if(typeof data.text==='string'){
    const raw=data.text.split('\n');
    const start=(data.offset??0)+1;
    const end=start+raw.length-1;
    lines.push(`# ${data.file} (lines ${start}-${end} of ${data.total})`);
    if(data.toc?.length){
      lines.push('TOC: '+data.toc.map(t=>`L${t.line} ${t.heading}`).join(' | '));
    }
    lines.push('');
    for(let i=0;i<raw.length;i++){
      lines.push(`${String(start+i).padStart(4)}: ${raw[i]}`);
    }
    if(data.continueWith){
      lines.push('');
      lines.push(`--- Truncated at line ${end} of ${data.total}. Continue with: ${data.continueWith} --text (or pass --find TERM to search the entire file!) ---`);
    }
    return lines.join('\n')+'\n';
  }
  return JSON.stringify(data,null,2)+'\n';
}

function makeValidationError(msg,detail={}){
  const err=new Error(msg);
  err.detail=detail;
  return err;
}

function fuzzyPick(value,allowed){
  const q=String(value??'').toLowerCase();
  return allowed.map(a=>({a,d:editDistance(q,a.toLowerCase())})).filter(x=>x.d<=3).sort((a,b)=>a.d-b.d).map(x=>x.a).slice(0,4);
}

function escXml(s){
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

async function renderAssetSheet(hits,getAssets,catalogRoot,sheetPath){
  if(!hits?.length||!catalogRoot)return null;
  let sharp;
  try{sharp=(await import('sharp')).default}catch{return {error:'sharp package unavailable for --sheet'}}
  const tiles=[];
  for(const hit of hits.slice(0,16)){
    if(hit.kind==='sound')continue;
    const row=getAssets().get(hit.key);
    if(!row)continue;
    const rel=hit.kind==='model'?row.preview:(row.preview||row.maps?.color?.file);
    if(!rel)continue;
    const imgPath=join(catalogRoot,hit.kind==='model'?'assets':'materials',rel);
    const meta=hit.kind==='model'
      ? `${hit.category||'model'} | ${hit.triangles??'?'} tris`+(row.geometrySummary?.size?` | ${row.geometrySummary.size.map(n=>n.toFixed(1)).join('x')}m`:'')
      : `${hit.category||'material'}`+(row.meters?` | ${row.meters[0]}x${row.meters[1]}m`:'');
    tiles.push({key:hit.key,meta,imgPath});
  }
  if(!tiles.length)return null;
  const cols=tiles.length<=2?tiles.length:tiles.length<=4?2:tiles.length<=9?3:4;
  const rows=Math.ceil(tiles.length/cols);
  const tw=320,th=220,lh=42,pad=10;
  const cw=tw+pad,ch=th+lh+pad;
  const totalW=cols*cw+pad,totalH=rows*ch+pad;
  const composites=[];
  let placed=0;
  for(const t of tiles){
    let buf;
    try{
      buf=await sharp(t.imgPath).resize(tw,th,{fit:'cover'}).jpeg({quality:86}).toBuffer();
    }catch{continue}
    const col=placed%cols,rowIdx=Math.floor(placed/cols);
    const left=pad+col*cw,top=pad+rowIdx*ch;
    composites.push({input:buf,left,top});
    const svg=Buffer.from(
      `<svg width="${tw}" height="${lh}" xmlns="http://www.w3.org/2000/svg">`+
      `<rect width="${tw}" height="${lh}" fill="#14171c"/>`+
      `<text x="8" y="17" fill="#f3f6fa" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="700">${escXml(t.key.slice(0,38))}</text>`+
      `<text x="8" y="34" fill="#9fb0c2" font-family="Segoe UI,Arial,sans-serif" font-size="11">${escXml(t.meta.slice(0,46))}</text>`+
      `</svg>`
    );
    composites.push({input:svg,left,top:top+th});
    placed++;
  }
  if(!placed)return null;
  const dest=resolve(sheetPath);
  await mkdir(dirname(dest),{recursive:true});
  await sharp({create:{width:totalW,height:totalH,channels:3,background:{r:10,g:12,b:15}}})
    .composite(composites).jpeg({quality:88}).toFile(dest);
  return {file:sheetPath,count:placed};
}

let isMcpMode=false;

const subHelp={
  init:`salt init [blank|interactive|narrative|minimal] [--mechanic dial|rail|path|button|draw] [--look NAME] [--scale tabletop|human|monument] [--force] [--out DIR]
  Scaffolds public/index.html (Start/Pause/Mute/Restart/Fullscreen/Captions), src/main.js and work/playtest.json in <20ms.
  Templates: blank (default - lean 55-line createStageRig + Mixer + QA hooks, zero pre-decided objects!), interactive (pre-wired mechanic + Director + Foley), narrative (multi-act gates), minimal.
  Mechanics (--mechanic, for interactive): dial, rail, path, button, draw.
  Looks (--look): overcast-studio (default), bleached-noon, golden-hour, sodium-industrial, midnight-cyan, monochrome-ink.
  Scale (--scale): human (default, +-24m shadows), tabletop (+-10m), monument (+-72m shadows, 420m ground, 2800m far clip).\n`,
  sculta:`salt sculta [info|list|read <id>|create --file work/prop.sculta --out public/assets/prop.glb [--dry-run]]
  Built-in offline parametric hard-surface CAD CLI (sculta-3d). Dimensions in meters; Z-up exports as Y-up GLB.
  Example .sculta script:
    base = box(0.6, 0.4, 0.2, at=(0,0,0.1)) | mat("steel", color=(0.5,0.52,0.55), metallic=0.8, roughness=0.35)
    dial = cyl(0.08, 0.04, at=(0.12,0,0.22)) | mat("brass", color=(0.82,0.62,0.3), metallic=0.9, roughness=0.28)
  Compile directly to standalone GLB:
    node salt.mjs sculta create --file work/prop.sculta --dry-run
    node salt.mjs sculta create --file work/prop.sculta --out public/assets/prop.glb\n`,
  assets:`salt assets [query] [--kind model|material|sound|scene] [--category NAME] [--sort relevance|triangles|bytes|duration] [--limit N] [--categories] [--sheet work/candidates.jpg]
  Search local offline GLB models, PBR materials, sounds, or indexed salt-media/scenes assets (--kind scene). Pass --sheet FILE to render a labeled thumbnail contact sheet in <1s.\n`,
  camera:`salt camera [guide|frame|pair|plan|audit]
  guide: cinematography cheat sheet (shot scales ews..ecu, compositions, angles, moves, 30/180-deg rules)
  frame: --model <key> OR --center x,y,z --size w,h,d (PowerShell-safe) OR --file req.json --scale ws --angle hero --composition right-third --azimuth 35
  pair:  --file work/pair.json OR --mode two-shot|ots|shot-reverse --a '{...}' --b '{...}' --side right
  plan:  work/shots.json  (compile storyboard -> CameraKey[] + framing audit)
  audit: work/track.json  (audit speed, 30/180-deg rules & framing)\n`,
  pack:`salt pack --out public [--materials id1,id2] [--models k1,k2] [--sounds s1] [--max-size 1024]
  Copies only selected offline assets + basis/ KTX2 transcoder, writes minimal catalog.json files, updates CREDITS.txt & prints exact load snippets + GPU budgets.\n`,
  code:`salt code "<async js>" | --file script.mjs | - [--timeout 30000] [--maxBytes 65536]
  Programmatic Code-Mode runner with all 50 \`salt.*\` methods pre-injected (run \`node salt.mjs sdk\` for the full typed API).\n`
};

async function main(){
  const {values:v,positionals:[cmd,...args]}=parseArgs({options,allowPositionals:true});
  if(v.help&&cmd&&Object.hasOwn(subHelp,cmd)){process.stdout.write(subHelp[cmd]);return}
  if(!cmd||cmd==='help'||v.help){process.stdout.write(help);return}
  isMcpMode=cmd==='mcp';
  const out=data=>process.stdout.write(JSON.stringify(data,null,v.pretty?2:0)+'\n');

  if(cmd==='sdk'){
    process.stdout.write(SALT_TOOLS_SDK+'\n');
    return;
  }

  // Fast starter scaffolder: node salt.mjs init [blank|interactive|narrative|minimal] [--mechanic ...] [--look NAME] [--scale ...] [--force]
  if(cmd==='init'||cmd==='new'){
    const template=args[0]||(v.mechanic?'interactive':'blank');
    const res=await initStarter({template,mechanic:v.mechanic,look:v.look,scale:v.scale,dir:v.out||'.',force:!!v.force});
    out(res);
    return;
  }

  // Direct pack command (no need to load full knowledge graph)
  if(cmd==='pack'){
    const catalogRoot=v.catalog?resolve(v.catalog):null;
    const res=await packAssets({
      catalogRoot,
      outDir:v.out||'public',
      materials:v.materials,
      models:v.models,
      sounds:v.sounds,
      scenes:v.scenes,
      maxSize:v['max-size']??1024
    });
    out(res);
    return;
  }

  // Indexed salt-media/scenes/ & salt-actors/ catalog (115 Rocketbox actors w/ thumbnails, Tevy humans/animals, fish, NASA space)
  if(cmd==='assets'&&(v['scene-list']||v.kind==='scene'||v.kind==='scenes'||v.scenes)){
    const q=args.join(' ')||v.query||v.scenes||'';
    const allHits=listSceneAssets({category:v.category,query:q});
    const lim=v.limit?Math.max(1,Number(v.limit)):allHits.length;
    const hits=allHits.slice(0,lim);
    const categories={};
    for(const a of SCENE_ASSETS)categories[a.category]=(categories[a.category]||0)+1;
    let sheetInfo=null;
    if(v.sheet&&hits.length){
      const actorsRoot=[
        v.catalog?join(dirname(resolve(v.catalog)),'salt-actors'):null,
        resolve('salt-actors'),
        resolve('..','salt-actors'),
        resolve('..','..','salt-actors')
      ].filter(Boolean).find(p=>existsSync(p));
      if(actorsRoot){
        let sharp;
        try{sharp=(await import('sharp')).default}catch{sharp=null}
        const tiles=hits.filter(h=>h.thumb&&h.source==='salt-actors').slice(0,24).map(h=>({
          key:h.id,
          meta:`${h.gender||h.category} | ${h.profession||(h.age==='child'?'child':'adult')}${h.triangles?` | ${h.triangles} tris`:''}`,
          imgPath:join(actorsRoot,h.thumb)
        })).filter(t=>existsSync(t.imgPath));
        if(sharp&&tiles.length){
          const cols=tiles.length<=2?tiles.length:tiles.length<=4?2:tiles.length<=9?3:4;
          const rows=Math.ceil(tiles.length/cols);
          const tw=240,th=280,lh=42,pad=10,cw=tw+pad,ch=th+lh+pad;
          const composites=[];let placed=0;
          for(const t of tiles){
            try{
              const buf=await sharp(t.imgPath).trim({threshold:10}).resize(tw-16,th-16,{fit:'contain',background:{r:16,g:19,b:25,alpha:1}}).extend({top:8,bottom:8,left:8,right:8,background:{r:16,g:19,b:25,alpha:1}}).jpeg({quality:88}).toBuffer();
              const left=pad+(placed%cols)*cw,top=pad+Math.floor(placed/cols)*ch;
              composites.push({input:buf,left,top});
              composites.push({input:Buffer.from(`<svg width="${tw}" height="${lh}" xmlns="http://www.w3.org/2000/svg"><rect width="${tw}" height="${lh}" fill="#14171c"/><text x="8" y="17" fill="#f3f6fa" font-family="Segoe UI,Arial,sans-serif" font-size="13" font-weight="700">${escXml(t.key.slice(0,34))}</text><text x="8" y="34" fill="#9fb0c2" font-family="Segoe UI,Arial,sans-serif" font-size="11">${escXml(t.meta.slice(0,42))}</text></svg>`),left,top:top+th});
              placed++;
            }catch{}
          }
          if(placed){
            const dest=resolve(v.sheet);
            await mkdir(dirname(dest),{recursive:true});
            await sharp({create:{width:cols*cw+pad,height:rows*ch+pad,channels:3,background:{r:10,g:12,b:15}}}).composite(composites).jpeg({quality:88}).toFile(dest);
            sheetInfo={file:v.sheet,count:placed};
          }
        }
      }
    }
    if(v.text){
      const lines=[`# Salt Scene Assets (${hits.length} of ${allHits.length} matched; ${SCENE_ASSETS.length} total indexed)`];
      if(sheetInfo)lines.push(`Casting Sheet: ${sheetInfo.file} (${sheetInfo.count} portraits)`);
      for(const h of hits){
        const rootLabel=h.source==='salt-actors'?'salt-actors':'salt-media/scenes';
        lines.push(`- **${h.id}** [${h.category}/${h.format}] (${h.license}${h.attributionRequired?', attribution required':''}): ${h.summary}`);
        lines.push(`  path: ${rootLabel}/${h.path}  |  pack: node salt.mjs pack --out public --scenes ${h.id}`);
      }
      process.stdout.write(lines.join('\n')+'\n');
    }else{
      out({total:allHits.length,returned:hits.length,categories,...(sheetInfo?{sheet:sheetInfo}:{}),hits});
    }
    return;
  }

  // Bundle & asset size breakdown report: node salt.mjs size [public]
  if(cmd==='size'){
    const dir=resolve(args[0]||v.out||'public');
    const files=[];
    const walk=async d=>{
      for(const ent of await readdir(d,{withFileTypes:true})){
        const full=join(d,ent.name);
        if(ent.isDirectory())await walk(full);
        else if(ent.isFile()){
          const st=await stat(full);
          files.push({file:relative(dir,full).replaceAll('\\','/'),bytes:st.size,ext:extname(ent.name).toLowerCase()});
        }
      }
    };
    await walk(dir);
    const byKind={js:0,glb:0,textures:0,audio:0,other:0};
    for(const f of files){
      if(f.ext==='.js'||f.ext==='.mjs'||f.ext==='.wasm')byKind.js+=f.bytes;
      else if(f.ext==='.glb'||f.ext==='.gltf'||f.ext==='.bin')byKind.glb+=f.bytes;
      else if(['.webp','.jpg','.jpeg','.png','.ktx2','.avif','.hdr'].includes(f.ext))byKind.textures+=f.bytes;
      else if(['.mp3','.ogg','.wav','.m4a','.opus'].includes(f.ext))byKind.audio+=f.bytes;
      else byKind.other+=f.bytes;
    }
    const totalBytes=files.reduce((s,f)=>s+f.bytes,0);
    files.sort((a,b)=>b.bytes-a.bytes);
    const warnings=[];
    const appJs=files.find(f=>f.file==='app.js');
    if(appJs&&appJs.bytes>1.5*1048576)warnings.push(`app.js is ${(appJs.bytes/1048576).toFixed(2)} MB (>1.5 MB). Keep optional heavy modules like saltkit-webgl/flora out unless used.`);
    if(totalBytes>45*1048576)warnings.push(`Total public/ size is ${(totalBytes/1048576).toFixed(1)} MB (>45 MB). Downscale textures via --max-size 512 or trim unused media.`);
    const mb=b=>+(b/1048576).toFixed(2);
    const payload={
      dir:args[0]||v.out||'public',
      files:files.length,
      totalBytes,
      totalMiB:mb(totalBytes),
      byKindMiB:{js:mb(byKind.js),glb:mb(byKind.glb),textures:mb(byKind.textures),audio:mb(byKind.audio),other:mb(byKind.other)},
      largest:files.slice(0,10).map(f=>({file:f.file,miB:mb(f.bytes),bytes:f.bytes})),
      ...(warnings.length?{warnings}:{})
    };
    if(v.text){
      const lines=[
        `# Bundle Size Report (${payload.dir}): ${payload.totalMiB} MiB across ${payload.files} files`,
        `  js=${payload.byKindMiB.js}MiB  glb=${payload.byKindMiB.glb}MiB  textures=${payload.byKindMiB.textures}MiB  audio=${payload.byKindMiB.audio}MiB  other=${payload.byKindMiB.other}MiB`,
        '  Largest files:',
        ...payload.largest.slice(0,6).map(f=>`    - ${f.file}: ${f.miB} MiB`),
        ...(warnings.length?['  Warnings:',...warnings.map(w=>'    ! '+w)]:[])
      ];
      process.stdout.write(lines.join('\n')+'\n');
    }else{
      out(payload);
    }
    return;
  }

  const settings={};
  if(v.catalog)settings.catalogRoot=resolve(v.catalog);
  const library=await openLibrary(settings);
  if(v.project&&!v.root)throw makeValidationError('Choose a private --root DIR before enabling --project');
  if(v.root){
    const {attachProject}=await import('./ai-project.mjs');
    await attachProject(library,{meter:v.meter,root:resolve(v.root),project:v.project?resolve(v.project):null});
  }
  const {tools,resources,instructions}=library;
  const codeModeTools=createCodeModeMcpTools({library,catalogRoot:v.catalog?resolve(v.catalog):library.catalogRoot});
  if(cmd==='code'){
    let src=args.join(' ').trim();
    if(v.file)src=await readFile(resolve(v.file),'utf8');
    else if(src==='-'){
      const chunks=[];
      for await(const part of process.stdin)chunks.push(part);
      src=Buffer.concat(chunks).toString('utf8');
    }
    if(!src.trim())throw makeValidationError('Provide JS code, --file PATH, or - for stdin',{try:'node salt.mjs code "return salt.sceneAssets({category:\'actor\'}).map(a=>a.id)"'});
    const res=await runSaltCode(src,{
      library,
      catalogRoot:v.catalog?resolve(v.catalog):library.catalogRoot,
      timeoutMs:v.timeout?Number(v.timeout):30000,
      maxOutputBytes:v.maxBytes?Number(v.maxBytes):65536
    });
    out(res);
    return;
  }
  if(cmd==='mcp'){
    const useLegacy=!!v['legacy-tools']&&!v['code-mode'];
    const mcpTools=useLegacy?[...tools,...codeModeTools]:codeModeTools;
    const mcpInstructions=useLegacy
      ? instructions
      : 'Salt 2.0 Code Mode (default): call `salt_sdk` once for the compact typed `salt.*` API, then batch multi-step discovery, filtering, sculta CAD, camera math, asset packing, build & live browser checks inside `salt_code`, returning only concise summaries.';
    return serveMcp({tools:mcpTools,resources,instructions:mcpInstructions,name:'salt',version:library.guide.overview().version});
  }
  if(cmd==='tools'){out([...tools,...codeModeTools].map(({run,...entry})=>entry));return}

  // inspect-glb convenience command
  if(cmd==='inspect-glb'){
    if(args.length!==1)throw makeValidationError('Provide one model key, e.g. tevy/tower-crane',{try:'node salt.mjs inspect-glb tevy/tower-crane'});
    const assetTool=tools.find(t=>t.name==='salt_assets');
    const res=await assetTool.run({key:args[0]},{signal:new AbortController().signal});
    if(res.isError){
      process.exitCode=2;
      out(res.structuredContent);
      process.stderr.write('Error: '+(res.structuredContent?.error||'Unknown model')+'\n');
      return;
    }
    const row=res.structuredContent;
    if(row.kind!=='model'){
      throw makeValidationError('Key "'+args[0]+'" is a '+row.kind+', not a GLB model.',{try:'node salt.mjs assets --kind model --limit 10'});
    }
    out({
      key:row.key,title:row.title,category:row.category,file:row.file,
      triangles:row.triangles,vertices:row.vertices,draws:row.draws,textures:row.textures,
      bytes:row.bytes,memory:row.memory,ktx:row.ktx,meshopt:row.meshopt,
      bounds:row.bounds,geometrySummary:row.geometrySummary,
      parts:row.parts??[],clips:row.clips??[],skins:row.skins??0,
      author:row.author,license:row.license
    });
    return;
  }

  // plan convenience command: batch-query building blocks and optionally write work/engine-choices.md
  if(cmd==='plan'){
    if(!args.length)throw makeValidationError('Provide 1 to 12 building-block queries, e.g. node salt.mjs plan "hdr bloom" "voiced story" "screen shake" --out work/engine-choices.md',{try:'node salt.mjs plan "hdr bloom" "voiced story" "screen shake"'});
    const guideTool=tools.find(t=>t.name==='salt_guide');
    const rows=[];
    for(const q of args.slice(0,12)){
      const res=await guideTool.run({query:q,limit:3,...(v.all?{all:true}:{})},{signal:new AbortController().signal});
      const d=res.structuredContent??{};
      const top=d.hits?.[0];
      const weakTop=d.weak?.[0];
      const trimWords=(s,max)=>{const t=String(s??'').trim();if(t.length<=max)return t;const cut=t.slice(0,max);const sp=cut.lastIndexOf(' ');return (sp>max*0.5?cut.slice(0,sp):cut)+'\u2026';};
      const topLabel=top
        ? (top.id??top.key)+' ('+trimWords(top.title??top.summary,92)+')'
        : weakTop
          ? 'Possible: '+(weakTop.id??weakTop.key)+' ('+trimWords(weakTop.title??weakTop.summary,72)+') - weak match, or build custom'
          : '(none - build custom)';
      const alt=[];
      if(d.elsewhere?.assets?.count)alt.push('assets:'+d.elsewhere.assets.count);
      if(d.elsewhere?.tools?.length)alt.push(...d.elsewhere.tools.map(t=>t.tool));
      rows.push({block:q,topMatch:topLabel,hits:d.hits??[],...(d.weak?.length?{weak:d.weak}:{}),reason:d.reason??'ok',elsewhere:alt});
    }
    if(v.out){
      const outPath=resolve(v.out);
      await mkdir(dirname(outPath),{recursive:true});
      const md=[
        '# Engine Choices',
        '',
        '| Building block | Top Salt match | Elsewhere | Used? | Why |',
        '| --- | --- | --- | --- | --- |',
        ...rows.map(r=>`| ${r.block} | ${r.topMatch.replaceAll('|','/')} | ${r.elsewhere.join(', ')||'-'} | TBD | |`),
        ''
      ].join('\n');
      await writeFile(outPath,md);
    }
    if(v.text){
      const lines=['# Salt Plan Summary'+(v.out?` (written to ${v.out})`:''), ''];
      for(const r of rows)lines.push(`- **${r.block}** -> ${r.topMatch}`+(r.elsewhere.length?` [${r.elsewhere.join(', ')}]`:''));
      process.stdout.write(lines.join('\n')+'\n');
      return;
    }
    out({blocks:rows.length,...(v.out?{written:v.out}:{}),rows});
    return;
  }

  // First-class sculta CLI (avoids Windows PowerShell JSON quoting and supports direct --file & --out GLB export)
  if(cmd==='sculta'){
    const sub=args[0]||'info';
    const scultaTool=tools.find(t=>t.name==='salt_sculta');
    if(!scultaTool)throw makeValidationError('sculta requires --root DIR (passed automatically by local salt.mjs).');
    if(sub==='info'||sub==='list'){
      const res=await scultaTool.run({action:sub},{signal:new AbortController().signal});
      out(res.structuredContent??res);
      return;
    }
    if(sub==='read'){
      const id=v.id||args[1];
      if(!id)throw makeValidationError('Provide a model id: node salt.mjs sculta read <id>');
      const res=await scultaTool.run({action:'read',id},{signal:new AbortController().signal});
      if(res.isError){process.exitCode=2;out(res.structuredContent);return}
      out(res.structuredContent);
      return;
    }
    if(sub==='create'){
      const scriptPath=v.file||args[1];
      if(!scriptPath)throw makeValidationError('Provide a .sculta script file via --file work/prop.sculta',{try:'node salt.mjs sculta create --file work/prop.sculta --out public/assets/prop.glb'});
      const script=await readFile(resolve(scriptPath),'utf8');
      const dryRun=!!v['dry-run'];
      const id=v.id||scriptPath.replace(/^.*[\\/]/,'').replace(/\.[^.]+$/,'').toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-|-$/g,'')||'prop';
      const title=v.title||id.replace(/-/g,' ');
      if(v.out&&!dryRun){
        const {runSculta}=await import('./sculta-cli.mjs');
        const glb=await runSculta(script,{scene:true,signal:new AbortController().signal});
        const dest=resolve(v.out);
        await mkdir(dirname(dest),{recursive:true});
        await writeFile(dest,glb);
        // Also inspect via dryRun so the caller gets exact bounds/triangles/materials!
        const check=await scultaTool.run({action:'create',id,title,script,scene:true,dryRun:true},{signal:new AbortController().signal});
        const info=check.structuredContent??{};
        const relUrl='./'+v.out.replace(/^public[\\/]/,'').replaceAll('\\','/');
        out({
          ok:true,action:'create',out:v.out,bytes:glb.byteLength,entry:info.entry??null,
          usage:`import { loadModel } from 'saltkit-webgl/create'; const actor = stage.own((await loadModel('${relUrl}')).instantiate({ castShadow: true, receiveShadow: true })); stage.scene.add(actor.root);`
        });
        return;
      }
      const res=await scultaTool.run({action:'create',id,title,script,scene:true,dryRun},{signal:new AbortController().signal});
      if(res.isError){process.exitCode=2;out(res.structuredContent);process.stderr.write('Error: '+(res.structuredContent?.error||'sculta failed')+'\n');return}
      out(res.structuredContent);
      return;
    }
    throw makeValidationError('Unknown sculta subcommand "'+sub+'".',{allowed:['info','list','read','create'],try:'node salt.mjs sculta create --file work/prop.sculta --out public/assets/prop.glb'});
  }

  let name='salt_'+(Object.hasOwn(alias,cmd)?alias[cmd]:cmd),input={};
  if(cmd==='call'){
    [name]=args;
    const value=args[1];
    if(args.length>2)throw makeValidationError('Expected one tool name and one JSON object, -, or --file PATH');
    input=v.file?await readJson(v.file):!value?{}:value==='-'?await readJson('-'):JSON.parse(value);
  }else{
    const parseJsonFlag=(flagName,raw)=>{
      try{return JSON.parse(raw)}catch{
        // Windows PowerShell 5.1 strips inner double quotes from single-quoted JSON strings ({center:[0,1,0]}).
        const relaxed=String(raw).replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g,'$1"$2":').replace(/:\s*'([^']*)'/g,':"$1"');
        try{return JSON.parse(relaxed)}catch{
          throw makeValidationError('Invalid JSON for --'+flagName+': '+raw,{try:'Use flat flags (--center 0,1.5,0 --size 1.8,3,1.8) or --file req.json'});
        }
      }
    };
    const parseVec3Flag=(flagName,raw)=>{
      const parts=String(raw).trim().replace(/^\[|\]$/g,'').split(',').map(s=>Number(s.trim()));
      if(parts.length!==3||parts.some(n=>!Number.isFinite(n))){
        throw makeValidationError('Expected 3 comma-separated numbers for --'+flagName+' (e.g. 0,1.5,0): '+raw);
      }
      return parts;
    };
    const parseNumFlag=(flagName,raw)=>{
      const n=Number(raw);
      if(!Number.isFinite(n))throw makeValidationError('Expected a number for --'+flagName+': '+raw);
      return n;
    };
    if(cmd==='camera'){
      const subCmd=args[0]||'guide';
      const validSubs=['guide','frame','pair','plan','audit'];
      if(!validSubs.includes(subCmd)){
        throw makeValidationError('Unknown camera subcommand "'+subCmd+'".',{allowed:validSubs,didYouMean:fuzzyPick(subCmd,validSubs),try:'node salt.mjs camera'});
      }
      input.action=subCmd;
      if(subCmd==='plan'){
        const doc=await readJson(v.file||args[1]);
        input.plan=doc?.plan&&Array.isArray(doc.plan.shots)?doc.plan:doc;
      }else if(subCmd==='audit'){
        const doc=await readJson(v.file||args[1]);
        if(Array.isArray(doc))input.keys=doc;
        else Object.assign(input,doc);
      }else if((subCmd==='frame'||subCmd==='pair')&&(v.file||args[1])){
        Object.assign(input,await readJson(v.file||args[1]));
      }
      const numFlags=new Set(['fill','azimuth','pitch','roll','fov','focalLength','aspect','minY','modelScale','maxAngularSpeed']);
      const jsonFlags=new Set(['subject','a','b','at','atA','atB','screen','facing','continuity']);
      const strFlags=new Set(['model','modelA','modelB','scale','angle','composition','anchor','mode','side']);
      for(const [k,value] of Object.entries(v)){
        if(numFlags.has(k))input[k]=parseNumFlag(k,value);
        else if(jsonFlags.has(k)){
          const targetKey=k==='a'?'subjectA':k==='b'?'subjectB':k;
          if((k==='at'||k==='atA'||k==='atB'||k==='facing')&&!String(value).trim().startsWith('[')){
            input[targetKey]=parseVec3Flag(k,value);
          }else{
            input[targetKey]=parseJsonFlag(k,value);
          }
        }else if(strFlags.has(k)){
          input[k]=value;
        }
      }
      if(v.center||v.size){
        const center=v.center?parseVec3Flag('center',v.center):[0,1,0];
        const size=v.size?parseVec3Flag('size',v.size):[2,2,2];
        input.subject={...(input.subject??{}),center,size};
      }
    }else{
      for(const [k,value] of Object.entries(v)){
        if(['catalog','root','project','pretty','help','meter','text','all','out','file','id','title','sheet','look','mechanic','center','size','force','dry-run','materials','models','sounds','scenes','scene-list','max-size'].includes(k))continue;
        input[k]=/^(?:limit|offset|doc|maxBytes|maxMemory|maxTriangles|maxDuration|minFps)$/.test(k)?Number(value):value;
      }
      if(cmd==='light'){
        if(args.length<1||args.length>2)throw makeValidationError('Use: node salt.mjs light INTENT [review.json or -]',{try:'node salt.mjs light golden'});
        input.intent=args[0];
        if(args[1])input.metrics=await readJson(args[1]);
      }else if(cmd==='diagnose'){
        input.metrics=await readJson(args[0]);
      }else if(cmd==='get'||cmd==='types'||cmd==='docs'){
        if(cmd==='docs'&&v.all&&v.find){
          input.allDocs=true;
        }else if(cmd==='docs'&&args.length===0){
          const ov=library.guide.overview();
          const pillars=[
            'staging  | createStageRig, air:shafts/haze/mist, makeMirrorFloor, makeDoorPortal',
            'light-sculpt | sculptLight (3-point/rembrandt/chiaroscuro/gobo/practicals), lightTrack',
            'looks    | applyLook (6 film looks), setSunSide',
            'camera-guide | standAt, frameShot, framePair, storyTrack, choreograph, solveWarpCamera',
            'grab     | GrabRig (rail/dial/path/button + GroundCanvas carve)',
            'stroke   | StrokePad (freehand 3D drawing/cutting)',
            'director | Director, CameraTrack | reactor (Reactor) | presence (PresenceRig)',
            'surfaces | procedural PBR, makeLivingCanvas, makeStencilDecal | ground-canvas | type3d | sculpt',
            'nature   | makeLivingSky, makeStorm, makeWindy, makeWaterPlane, makeTerrain',
            'world-warp | WorldWarp, warpBox | reality-swap | assembler | populate',
            'audio    | Mixer | foley (FoleySynth / IndustrialFoley) | rhythm'
          ];
          if(v.text){
            process.stdout.write(`# Salt Tier-1 Documentation Index (${ov.modules} total modules)\nRead any module: node salt.mjs docs <module> --text  |  Search all docs: node salt.mjs docs --all --find "<term>" --text\n\n`+pillars.map(p=>'  '+p).join('\n')+'\n');
          }else{
            out({modules:ov.modules,usage:'node salt.mjs docs <module> --text',searchAll:'node salt.mjs docs --all --find "<term>" --text',tier1Docs:pillars});
          }
          return;
        }else if(args.length!==1){
          throw makeValidationError('Provide one module key (or run "node salt.mjs docs --text" to list topics, or "docs --all --find TERM").',{try:'node salt.mjs docs --text'});
        }else{
          input.id=args[0];if(cmd!=='get')input.read=cmd;
        }
      }else if(args.length){
        input.query=args.join(' ');
      }
      if(cmd==='guide'&&v.all)input.all=true;
    }
  }
  const tool=tools.find(t=>t.name===name);
  if(!tool){
    const validCmds=['init','guide','get','docs','types','examples','assets','inspect-glb','pack','size','plan','light','camera','sculta','motion','find','diagnose','call','code','sdk','tools','mcp'];
    throw makeValidationError('Unknown command or tool "'+cmd+'".',{
      allowed:validCmds,
      didYouMean:fuzzyPick(cmd,validCmds),
      try:'node salt.mjs help'
    });
  }
  if(!input||typeof input!=='object'||Array.isArray(input))throw makeValidationError('Expected a JSON object');
  const {required,properties}=tool.inputSchema;
  for(const key of required??[])if(!Object.hasOwn(input,key))throw makeValidationError('Missing required input "'+key+'" for '+name,{required});
  for(const [k,value] of Object.entries(input)){
    const s=properties[k];
    if(!Object.hasOwn(properties,k)){
      throw makeValidationError('Unsupported input "'+k+'" for '+name,{allowed:Object.keys(properties),didYouMean:fuzzyPick(k,Object.keys(properties))});
    }
    if(s.enum&&!s.enum.includes(value)){
      const hints=fuzzyPick(String(value),s.enum);
      throw makeValidationError('Invalid input "'+k+'" ("'+value+'") for '+name,{allowed:s.enum,didYouMean:hints,try:'Allowed values for '+k+': '+s.enum.join(', ')});
    }
    if((s.type==='integer'?!Number.isSafeInteger(value):s.type==='array'?!Array.isArray(value):
        s.type==='object'?!value||Array.isArray(value)||typeof value!=='object':typeof value!==s.type)||
      typeof value==='string'&&value.length>s.maxLength||
      typeof value==='number'&&(!Number.isFinite(value)||(k!=='limit'&&(value<s.minimum||value>s.maximum)))){
      const bounds=s.type==='integer'||s.type==='number'?{minimum:s.minimum,maximum:s.maximum}:{};
      throw makeValidationError('Invalid input "'+k+'" for '+name,{expected:s.type,...bounds});
    }
  }
  const result=await tool.run(input,{signal:new AbortController().signal});
  const payload=result.structuredContent??result;
  if(result.isError){
    process.exitCode=2;
    if(!v.text)out(payload);
    process.stderr.write('Error: '+(payload?.error||'Tool failed')+(payload?.try?' | Try: '+payload.try:'')+'\n');
    return;
  }
  if(cmd==='assets'&&v.sheet&&payload?.hits?.length){
    const sheetInfo=await renderAssetSheet(payload.hits,library.getAssets,library.catalogRoot,v.sheet);
    if(sheetInfo)payload.sheet=sheetInfo;
  }
  if(v.text){
    if(cmd==='docs'||cmd==='types'){
      process.stdout.write(formatDocsText(payload));
    }else if(cmd==='get'&&payload){
      const lines=[`# ${payload.id??payload.key} - ${payload.title??payload.summary??''}`];
      if(payload.path){
        const canonical=payload.tier===1?`saltkit-webgl/create (or ${payload.path})`:payload.path;
        lines.push(`Import: ${canonical}`);
      }
      if(payload.symbolDeclaration)lines.push(`\nExact TypeScript Declaration (${payload.matchedSymbol}):\n\`\`\`ts\n${payload.symbolDeclaration}\n\`\`\``);
      if(payload.when)lines.push(`\nWhen: ${payload.when}`);
      if(payload.do)lines.push(`\nDo: ${payload.do}`);
      if(payload.code)lines.push(`\n\`\`\`js\n${payload.code}\n\`\`\``);
      if(payload.quickStart?.code)lines.push(`\nQuickStart (${payload.quickStart.recipe??payload.quickStart.fromDoc}):\n\`\`\`js\n${payload.quickStart.code}\n\`\`\``);
      if(payload.tradeoff)lines.push(`\nTradeoff: ${payload.tradeoff}`);
      if(payload.verify)lines.push(`Verify: ${payload.verify}`);
      if(payload.exports?.length)lines.push(`\nExports: ${payload.exports.join(', ')}`);
      process.stdout.write(lines.join('\n')+'\n');
    }else if(cmd==='guide'&&payload){
      if(payload.firstSteps?.whatAreYouBuilding){
        const lines=[
          `# Salt Engine ${payload.version} - Curated Tier-1 Surface (${payload.modules} total modules, ${payload.tips} recipes)`,
          `Import once: \`import { createStageRig, Director, GrabRig, ... } from 'saltkit-webgl/create';\``,
          '',
          '## The 8 Creative Pillars'
        ];
        for(const [k,desc] of Object.entries(payload.firstSteps.whatAreYouBuilding)){
          lines.push(`- **${k}**: ${desc}`);
        }
        lines.push('\nSearch: node salt.mjs guide "<query>" --text (pass --all for Tier-3 internals) | Plan: node salt.mjs plan "block1" "block2" --text --out work/engine-choices.md');
        process.stdout.write(lines.join('\n')+'\n');
      }else if(Array.isArray(payload.hits)){
        const lines=[`# Guide Search (${payload.total} hits, reason: ${payload.reason??'ok'})`];
        for(const h of payload.hits){
          lines.push(`- **${h.id??h.key}** (${h.score??''}): ${h.title??h.summary??''}`);
        }
        if(!payload.hits.length&&payload.weak?.length){
          lines.push('Weak candidates (custom build appropriate):');
          for(const w of payload.weak)lines.push(`- ${w.id??w.key}: ${w.title??w.summary??''}`);
        }
        if(payload.note)lines.push('\nNote: '+payload.note);
        process.stdout.write(lines.join('\n')+'\n');
      }else{
        process.stdout.write(JSON.stringify(payload,null,2)+'\n');
      }
    }else if(cmd==='light'&&payload){
      const lines=[`# Light Plan: ${payload.intent}`,`Settings: ${JSON.stringify(payload.settings)}`,`Weather: ${JSON.stringify(payload.recommendedWeather)}`,`Next: ${payload.next}`];
      process.stdout.write(lines.join('\n')+'\n');
    }else if(cmd==='examples'&&payload){
      const hits=payload.hits??[];
      const lines=[
        `# Salt Reference Experiences (${payload.total??hits.length} cataloged - offline recipe index)`,
        ...hits.map(h=>{
          const label=h.title?`${h.title} (${h.id??h.entry??''})`:(h.id??h.key??h.name??'experience');
          return `- **${label}**: ${h.summary??''}`+(h.modules?.length?` [modules: ${h.modules.slice(0,5).join(', ')}]`:'');
        }),
        '',
        'Tip: In offline runs, inspect runnable module snippets directly via `node salt.mjs get <module> --text` or `node salt.mjs types <Symbol> --text`.'
      ];
      process.stdout.write(lines.join('\n')+'\n');
    }else if(cmd==='camera'&&payload){
      if(payload.shotScales){
        const lines=[
          '# Salt Camera Guide Cheat Sheet',
          '\n## Shot Scales:',
          ...Object.entries(payload.shotScales).map(([k,s])=>`  ${k.padEnd(4)} | fill ${Math.round(s.fill*100)}% | ${s.focalLength}mm | ${s.name} - ${s.use}`),
          '\n## Compositions: '+Object.keys(payload.compositions??{}).join(', '),
          '## Angles: '+Object.entries(payload.angles??{}).map(([k,a])=>`${k}(${a.pitch}deg)`).join(', '),
          '## Moves: '+(payload.moves??[]).join(', '),
          '\n## Copy-Paste Recipes (import from "saltkit-webgl/create"):',
          '  // 1. Fixed human eye-level monumental awe (single hero):',
          '  applyCameraPose(camera, standAt({ eye: [0, 1.7, 12], subject: heroMesh, dominance: 0.72 }));',
          '',
          '  // 2. Dual-subject opening (keeps BOTH foreground handle AND taller background hero cleanly inside frame!):',
          '  applyCameraPose(camera, frameForegroundHero(foregroundHandle, backgroundMonument, { side: "right", foregroundFill: 0.34 }));',
          '',
          '  // 3. Exact shot scale + framing (returns eye, look, fov, groundBounds):',
          '  applyCameraPose(camera, frameShot(heroMesh, { scale: "mws", angle: "low-angle", composition: "right-third", azimuth: 25 }));',
          '',
          '  // 4. Progress-driven scrubbable camera story (walkPast / turnToFind / lookUpAlong / punchIn):',
          '  const camStory = storyTrack(camera, [{ at: 0, pose: frameForegroundHero(fg, bg) }, { at: 0.65, lookUpAlong: warp, pitch: 0.35 }, { at: 1, turnToFind: target }], { warp });',
          '  camStory.sample(progress, dt); // reversible & scrub-safe!',
          '\n## Also Available:',
          '  framePair(a, b, opts) | frameLiveBounds(objs) | solveRevealShot(...) | solveWarpCamera(...) | choreograph({ shots })'
        ];
        process.stdout.write(lines.join('\n')+'\n');
      }else if(payload.pose){
        const p=payload.pose;
        const lines=[
          `# Framed Pose (${p.scale}, ${p.angle})`,
          `  eye:  [${p.eye.join(', ')}]`,
          `  look: [${p.look.join(', ')}]`,
          `  fov:  ${p.fov}deg (${p.focalLength}mm) | distance: ${p.distance}m | screen: [${p.screen.join(', ')}]`,
          ...(p.groundBounds?.visible?[`  groundBounds (y=0): x=[${p.groundBounds.minX}..${p.groundBounds.maxX}], z=[${p.groundBounds.minZ}..${p.groundBounds.maxZ}]`]:[]),
          ...(payload.snippet?[`\nSnippet:\n${payload.snippet}`]:[])
        ];
        process.stdout.write(lines.join('\n')+'\n');
      }else{
        process.stdout.write(JSON.stringify(payload,null,2)+'\n');
      }
    }else{
      process.stdout.write(JSON.stringify(payload,null,2)+'\n');
    }
  }else{
    out(payload);
  }
}

main().catch(e=>{
  const payload={error:e.message,...(e.detail??{}),...(e.didYouMean?{didYouMean:e.didYouMean}:{})};
  if(!isMcpMode){
    process.stdout.write(JSON.stringify(payload)+'\n');
  }
  process.stderr.write('Error: '+e.message+(payload.try?' | Try: '+payload.try:'')+'\n');
  process.exitCode=e.code===2?2:1;
});
