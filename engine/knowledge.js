// Search a versioned Salt index without dynamic imports or network requests.
// English-first phrase, symptom, effect and exact public identifier search.
const clean=s=>s.toLowerCase().replaceAll('\u00df','ss').normalize('NFKD').replace(/\p{M}/gu,'');
const tokens=s=>clean(s).match(/[\p{L}\p{N}]+/gu)??[];

// Filler words that should never dominate or pollute search rankings.
const noise=new Set(tokens(
  'a an the and or of in on into onto out over under at to for from with without by about as ' +
  'is are be been being was were do does did can could will would should may might have has had ' +
  'make made create use using via per get got set put let want need how what when where why which who ' +
  'this that these those it its my your our their me we you i so very just some any all more much ' +
  'than then if not no only each every own off up down away back around through between before after ' +
  'during while also please better salt saltkit engine'
));

// Generic modifiers & creative flavor adjectives that carry reduced weight when paired with specific nouns/verbs.
const generic=new Set(tokens(
  'small big large huge tiny little simple basic custom normal standard general stuff whole entire object objects player user ' +
  'bleached brutalist giant monumental dramatic minimal stylized surreal stark vast raw live world interactive real time smooth ' +
  'mechanical industrial cinematic bold loud quiet heavy light fast slow'
));

// Strict English synonym groups (same meaning only - never conflate distinct concepts like shake & camera).
const rows=[
  'shader shaders glsl compilation precompile compile',
  'memory ram vram bytes mib footprint',
  'pressure budget lowmemory oom',
  'texture textures map maps',
  'compression compress',
  'resolution pixels pixel',
  'bottleneck performance optimize optimization faster speed',
  'stutter stutters hitch hitching freeze freezes stall stalls',
  'frame frames framerate fps',
  'laptop igpu integrated mobile phone device onboard',
  'scene scenes world',
  'startup boot load loading',
  'preload warmup prewarm',
  'idle background paused',
  'reflect reflection reflections mirror mirrors planar',
  'room rooms interior interiors',
  'glass window',
  'grass plants foliage meadow',
  'fog haze mist',
  'shadow shadows',
  'sun sunlight solar',
  'light lights lighting',
  'glare lensflare flare sunflare',
  'fish fishes shoal school',
  'hair hairs eyebrow eyebrows',
  'face portrait head',
  'skin complexion',
  'water puddle puddles',
  'rain rainfall raindrops',
  'wet wetness',
  'underwater submerged',
  'atmosphere atmospheric volumetric',
  'weather climate',
  'noise turbulence',
  'terrain ground floor',
  'sound audio music sfx',
  'echo reverb',
  'footsteps footfalls',
  'foot feet foothold sliding skating',
  'walk walking gait stride locomotion',
  'ragdoll ragdolls stumble fall',
  'standup getup',
  'shake shakes screenshake camerashake jitter tremor recoil',
  'godrays rays shafts',
  'environment surroundings ibl pmrem envmap',
  'blur motionblur',
  'camera',
  'dof bokeh',
  'cutscene cutscenes cinematic cinematics',
  'character characters human person figure',
  'tire tyre wheel wheels',
  'car cars vehicle vehicles',
  'drive driving rally',
  'road street gravel asphalt grip',
  'brake braking',
  'crash dents collision impact',
  'aircraft airplane flight flying propeller',
  'model models glb gltf',
  'city urban',
  'traffic',
  'physics rigidbody',
  'particles particle',
  'ant ants',
  'destroy destruction demolition shatter break breakaway fracture rubble debris fragments pieces',
  'space universe cosmos',
  'orbit moon',
  'planet sphere globe',
  'sky skydome',
  'lod distance popins popping',
  'limit cap max',
  'find search',
  'video clip record recording',
  'screenshot screenshots capture photo headless playtest',
  'caption captions subtitle subtitles dialogue speech voice narrator story narrative timeline',
  'duck ducking loudness lufs normalize mixer volume',
  'pause restart reset mute fullscreen',
  'bloom glow vignette grading tonemapping exposure postprocessing taa antialias',
  'gate gates choice wait',
  'drag grab pointer raycast mouse click interact interaction',
  'decal decals stencil handprint stamp scrape scar scars',
  'rope pendulum chain cable cloth flag ribbon',
  'beat beats rhythm percussion tempo envelope',
  'ktx2 meshopt catalog',
  'pbr material materials concrete sand metal wood stone brick',
  'instanced instancing instances thousands swarm batch batches batching',
  'sunset sunrise dusk dawn daylight timeofday',
  'hybrid meshstandardmaterial directionallight clipping clippingplanes',
  'bird birds wing wings',
  'dust puff smoke plume',
  'horizon backdrop',
  'seamless loop looping',
  'troubleshoot troubleshooting debug error broken fix'
];
const expand=new Map();
for(const row of rows){
  const group=tokens(row);
  for(const k of group)expand.set(k,[...new Set([...(expand.get(k)??[]),...group])]);
}

// High-precision intent & troubleshooting routes.
const routes=[
  // Troubleshooting symptoms (S4 & Bench-04)
  [/\b(troubleshoot\w*|debug\w*|common problems?|what went wrong|stuck)\b/,['troubleshoot-black-model','troubleshoot-invisible-model','troubleshoot-shadow-acne','troubleshoot-blown-out']],
  [/\b(black model|dark model|model(?:s)? (?:is |are )?(?:too )?(?:black|dark)|metal(?:s|lic)? (?:is |are )?(?:black|dark)|missing environment|pmrem)\b/,['troubleshoot-black-model','light-three-hybrid','light-inspect-pixels']],
  [/\b(model invisible|invisible model|mesh invisible|nothing shows|not visible|disappear\w*|frustum ?cull\w*)\b/,['troubleshoot-invisible-model','model-catalog']],
  [/\b(shadow acne|shadow strip\w*|shadow(?:s)? (?:too )?blurry|blurry shadow\w*|shadow bias|normalbias)\b/,['troubleshoot-shadow-acne','light-shadow-cache']],
  [/\b(blown ?out|overexposed|double tonemap\w*|too bright|washed out)\b/,['troubleshoot-blown-out','performance-cinematic-lens','lens']],
  [/\b(ghost\w*|smear\w*|trail(?:ing|s)? artifact|taa artifact|temporal history)\b/,['troubleshoot-ghosting','lens','velocity']],
  [/\b(no sound|no audio|audio silent|autoplay block\w*|sound not playing|mixer silent)\b/,['troubleshoot-no-audio','sound-unlock','audio']],
  [/\b(seek skips?|skip\w* event|cue\.?fire.*seek|seek.*cue|missing hud.*seek|director seek)\b/,['troubleshoot-seek-skips-events','director','performance-narrative-player']],
  [/\b(budget exceeded|resource budget|rangeerror.*budget|out of memory.*material)\b/,['troubleshoot-budget-exceeded','material-library','model-catalog']],
  [/\b(portal empty|portal black|portal blank|portal backwards|portal exit|portal \+z)\b/,['troubleshoot-portal-empty','portal-window','portal']],
  [/\b(planar.*(?:dark|unlit|black)|mirror.*(?:dark|unlit)|reflection.*layer)\b/,['troubleshoot-planar-unlit','planar-three-mirror','planar']],
  [/\b(snowball\w*|huge particle\w*|giant particle\w*|particle.*too big|near camera.*particle)\b/,['troubleshoot-particle-snowballs','particles']],
  [/\b(black screen|blank canvas|nothing renders|empty canvas)\b/,['troubleshoot-black-screen','core-start','troubleshoot-black-model']],
  [/\b(black rectangle|black box|black block|bloom.*black|nan normal|black-region)\b/,['troubleshoot-black-rectangle','world-warp','lens']],
  [/\b(ktx2 error|basis_transcoder|decoderurl|404.*basis|meshopt error|couldn'?t load texture)\b/,['troubleshoot-ktx2-meshopt','model-catalog','models']],

  // Tooling & QA routes (S5)
  [/\b(starter|scaffold|boilerplate|template|init project|new scene|salt init)\b/,['tools-init-starter','core-start','performance-narrative-player']],
  [/\b(screenshot test|headless test|headless capture|playtest|contact sheet|visual qa|capture\.mjs)\b/,['tools-capture-qa','photo','frame-audit']],
  [/\b(captions? from audio|subtitles? from audio|speech loudness|audio[- ]?prep|lufs|pause segments?|normalize audio|trim silence|audio mix|seamless loop wav)\b/,['tools-audio-captions','director','sound-voices']],
  [/\b(pack offline|offline export|export assets|minimal catalog|credits\.txt|pack assets)\b/,['tools-pack-offline','model-catalog','material-library']],
  [/\b(sculta|sculta[- ]?3d|blender|cad model|hard[- ]?surface|bespoke glb|parametric glb|boolean mesh|extrude glb)\b/,['tools-sculta-cad','asset-recipe','models']],

  // Salt 1.5 Core & Optional 0-KB Power-Subpath Routes
  [/\b(cinema30|30\s*fps|render[- ]?modes?|quality\s+mode|fsr\s*1\.0|easu|rcas|worldgrade|letterbox|lens\.fade|heightfog|sunglow)\b/,['render-modes','stage-render-modes-cinema30','lens','staging']],
  [/\b(surface[- ]?detail|surfacedetail|sharednoise|hex[- ]?tiling|rain\s+ripples?|wet\s+puddles?|specular\s+aa|snow\s+accumulation|moss\s+accumulation)\b/,['surface-detail','surface-detail-weathering-hooks','surfaces']],
  [/\b(material[- ]?hooks?|applyfabricsheen|fabric\s+sheen|velvet\s+sheen|applytranslucency|subsurface\s+translucency|applyglint|micro[- ]?glint|applyiridescence|iridescence|applysoftparticle|soft_layer|woodplanks|brickmasonry|rustedsteel|marble\s+material|woven\s+material|heighttomaps)\b/,['material-hooks','surface-detail-weathering-hooks','surfaces']],
  [/\b(light[- ]?materials?|lightmaterials|ray\s+reflections?|lamp\s+reflections?|windowlight|analytical\s+caustics?|capsule\s+shadows?|cloudshade|textureunits|16[- ]?texture[- ]?unit)\b/,['light-materials','light-materials-ray-reflections','ao']],
  [/\b(half[- ]?res\s+ao|ambient\s+occlusion|\bssao\b|\bgtao\b|contact\s+shadows?|ambientocclusion)\b/,['ao','contact-shadows','lens','stage-render-modes-cinema30']],
  [/\b(interior[- ]?window|makeinteriorwindow|applyinteriorwindow|parallax\s+window|building\s+facade\s+windows?|lit\s+apartment\s+windows?)\b/,['interior-window','light-materials']],
  [/\b(foot\s*tracks?|snow\s+tracks?|sand\s+tracks?|rg16f\s+tracks?|maketrackfield|applytracks|deformable\s+snow)\b/,['tracks','surface-ground-canvas','ground-canvas']],
  [/\b(slope[- ]?map|slopemap|bakeslopemap|slope_profiles|addwake|stepwave|shoreline\s+foam|beer[- ]?lambert\s+water)\b/,['water-plane','slope-map','nature-living-world']],
  [/\b(bakefield|field[- ]?bake|plancharts|chart[- ]?plan|slt1|probe\s+baker|lightmap\s+uv\s+charts?)\b/,['field-bake','chart-plan','light-materials']],
  [/\b(rig[- ]?inspect|rig\.inspect|rig\.tune|shaderhealth|lightmeter|sightlines|scaleaudit|memoryguard|spatialmap|materialswatch|posepreview|rig\.photo|photo\s+mode)\b/,['rig-inspect','code-mode-workflows-live-rig','staging']],
  [/\b(rocketbox|loadactor|photorealistic\s+(?:actor|human|people|doctor|pilot|chef|firefighter|police|elderly|child)|115\s+actors?|casting\s+sheet|1000\s+(?:crowd|agents?)|makehands|first[- ]?person\s+hands?|animated\s+animals?)\b/,['actor-rig','actors-rocketbox-crowd-hands','people','crowd-agents','person-hands']],
  [/\b(room[- ]?plate|createplatereverb|plate_presets|dattorro|plate\s+reverb|voice\.visemes|audio\s+occlusion|setocclusionmeshes)\b/,['room-plate','audio-plate-foley-visemes-score','audio']],
  [/\b(cinema[- ]?score|cinemascore|adaptive\s+(?:film\s+)?score|zero[- ]?sample\s+music|procedural\s+(?:score|soundtrack|music))\b/,['cinema-score','audio-plate-foley-visemes-score']],
  [/\b(rig\.mood|worldclock|shadowrig|texel\s+snap\w*|play[- ]?helpers?|createsaveslot|hitstop|dialogueshot|showcaption|showchoices|spring3|dampangle)\b/,['mood','world-clock','shadow-rig','play-helpers','spring','stage-render-modes-cinema30']],
  [/\b(procthreetree|1362\s+species|botanical\s+trees?|makefloratree|makeflorarock|oak\s+forest|pine\s+forest|saltkit[- ]?webgl\/flora)\b/,['flora','extras-0kb-power-subpaths']],
  [/\b(three[- ]?bvh[- ]?csg|boolean\s+csg|carve\s+(?:archway|doorway|tunnel|window))\b/,['csg','extras-0kb-power-subpaths']],
  [/\b(voronoi\s+(?:shatter|fracture)|fracturemesh|destructiblemesh|three[- ]?pinata)\b/,['fracture','extras-0kb-power-subpaths','breakaway']],
  [/\b(loopsubdivision|subdivision\s+surface)\b/,['subdivide','extras-0kb-power-subpaths']],
  [/\b(springbone|makespringchain|hair\s+physics|cape\s+physics|secondary\s+motion\s+chain)\b/,['springbone','extras-0kb-power-subpaths']],
  [/\b(navmesh|navcat|yuka|npc\s+pathfinding|steering\s+ai|crowd\s+pathfinding)\b/,['nav','extras-0kb-power-subpaths']],
  [/\b(inkjs|createstory|branching\s+(?:dialogue|narrative|story)|inkle\s+ink)\b/,['story','extras-0kb-power-subpaths','play-helpers']],
  [/\b(marching\s+cubes|surface\s+nets|dual\s+contouring|sdf\s+caves?|sdftomesh|biogenesis)\b/,['caves','extras-0kb-power-subpaths']],
  [/\b(wave\s+function\s+collapse|\bwfc\b|poisson\s+disk|scatterpoisson|hydraulic\s+erosion|erodeheightmap)\b/,['wfc','extras-0kb-power-subpaths','nature']],
  [/\b(troika|sdf\s+(?:3d\s+)?(?:text|typography)|woff\s+fonts?|salt_fonts|make3dtext|4k\s+(?:3d\s+)?typography)\b/,['typography','extras-0kb-power-subpaths','type3d-sign']],
  [/\b(meshwalk|character\s+controller|stairs\s+ramps|kcc\b|camera[- ]?controls)\b/,['meshwalk','extras-0kb-power-subpaths','walk']],
  [/\b(code[- ]?mode|salt_code|salt_sdk|salt\.workflows|salt\.ablate|salt\.sweep|salt\.verify|programmatic\s+tool)\b/,['tools','code-mode-workflows-live-rig']],

  // Broad single-word Pillar cards & natural-language creative intents (zero internal plumbing noise!)
  [/^(?:light|lights|lighting)$/,['looks-presets','light-three-hybrid','staging-mirror-portal','light-rig']],
  [/^(?:material|materials|surface|surfaces)$/,['surfaces-procedural-pbr','surfaces','material-library']],
  [/^(?:ground|floor)$/,['surface-ground-canvas','surfaces-procedural-pbr','ground-canvas','terrain-scars']],
  [/^(?:sound|sounds|audio)$/,['sound-voices','audio-industrial-foley','audio','foley']],
  [/^(?:text|title|typography|sign)$|\b(?:big|giant|large|glowing|neon)\s+(?:title|sign|text|letters?|headline)\b|\bneon\s+sign\b/,['type3d-sign','type3d','surfaces-procedural-pbr','surface-text-decal']],
  [/\b(?:(?:a\s+)?door(?:way)?|window)\s+(?:in)?to\s+another\s+world\b|\bportal\s+door\b/,['staging-mirror-portal','portal-window','staging','portal']],
  [/\b(?:statue|sculpture|head|creature|character|figure|robot|face)\s+(?:turns?\s+(?:its|his|her)\s+head|watches?\s+(?:the\s+)?(?:visitor|user|player|camera)|looks?\s+at\s+(?:the\s+)?(?:visitor|user|camera))\b/,['scene-presence','presence','face-motion-gaze']],
  [/\b(?:city|skyline|towers?|buildings?|pillars?|pylons?|columns?)\s+(?:around|rising|rise|erupt\w*|grow\w*|surround\w*)\b|\bcity\s+skyline\b|\bconcrete\s+towers?\b/,['scene-populate-front','populate','batches']],
  [/\b(?:day\s+night\s+mood|mood\s+lighting|lighting\s+setup|lighting\s+mood|color\s+mood)\b/,['looks-presets','light-cinema-sculpt','light-mood-blend','light-three-hybrid','looks']],
  [/\b(?:sculpt\s*light|light\s*track|makeLightBeam|light\s+beam|light\s+cone|dust\s+beam|smog[- ]?free\s+(?:beam|shafts?)|maxFogDensity|chiaroscuro|rembrandt|rim\s+light|three[- ]?point\s+light|gobo|practical\s+lamp|spotlight\s+beam|eclipse|volumetric\s+(?:god\s*rays?|shafts?|air|mist)|god\s*rays?\s+on\s+three)\b/,['light-cinema-sculpt','light-sculpt','staging-mirror-portal','atmosphere']],
  [/\b(?:living\s+sky|makeLivingSky|makeStorm|makeWindy|makeWaterPlane|makeTerrain|warpable\s+(?:ocean|water|sea)|gerstner\s+(?:ocean|waves?)|raindrop\s+(?:rings?|ripples?)|wind\s+(?:sway|grass|foliage|trees)|wet\s+puddles?|reflective\s+puddles?|sculpted\s+terrain|organic\s+terrain|desert\s+dunes|thunderstorm\s+rain|aurora\s+sky)\b/,['nature-living-world','nature','clouds','rain']],
  [/\b(?:makePerson|makeCrowd|(?:stylized|expressive|human)\s+(?:person|people|figure|figures|crowd|villagers?|workers?)|crowd\s+(?:pulling|walking|holding|gathering|sitting|cheering)|(?:gripping|holding)\s+(?:hands?|rope|cable)|two[- ]?bone\s+arm\s+ik|villagers?\s+pulling)\b/,['people-figures-crowd','people','scene-presence']],
  [/\b(?:ring\s+world|halo\s+ring|world\s+ring|curl\s+overhead|loop\s+overhead)\b/,['world-warp-space','world-warp']],

  // Walking creatures / monumental bipeds (prioritize action verb over material adjectives like "concrete"!)
  [/\b((?:walking|walker|biped|stride|step\w*).*\b(?:creature|monster|parrot|bird|robot|titan|colossus|statue|monument|giant)|(?:creature|monster|parrot|robot|titan|colossus|giant).*\b(?:walking|walker|biped|stride|steps?))\b/,['motion-biped-creature','gait','character']],

  // Reactive character/world state machines, freehand 3D drawing, persistent ground marks & drop-in staging portals/mirrors
  [/\b(strokepad|free[- ]?draw\w*|draw(?:ing)? (?:a )?(?:free )?(?:line|stroke|crease|path|shape) on|sketch(?:ing)? on (?:the )?(?:ground|floor|surface)|stroke input)\b/,['stroke-free-draw','stroke','ground-canvas']],
  [/\b(living ?canvas|makelivingcanvas|live (?:3d )?(?:screen|display|canvas|gauge|monitor)|dynamic canvas texture|projector display)\b/,['surfaces-procedural-pbr','surfaces','surface-text-decal']],
  [/\b(reactor\b|comic timing|character reaction|reactive state|hesitation|ifRushed|skip[- ]?to[- ]?latest|character responds|answers? the visitor)\b/,['scene-reactor','reactor','director','grab']],
  [/\b(ground[- ]?canvas|rake (?:sand|ground|desert)|footprints? in|persistent (?:ground|tracks?|marks?|grooves?)|tracks? on (?:concrete|sand|ground|floor)|ground remembers|draw\w*\s+(?:a\s+)?(?:picture|drawing|bird|shape|line|mark)\s+on\s+(?:the\s+)?(?:ground|floor|sand|desert)|carv(?:e|ed|ing)\s+(?:(?:a|the)\s+)?(?:concrete|sand|ground|desert|floor)?\s*(?:trail|groove|track|mark|sand|ground|desert|line)|(?:concrete|sand|ground|floor)\s+trail|burn marks?|stamp (?:ground|sand))\b/,['surface-ground-canvas','ground-canvas','terrain-scars','detail']],
  [/\b(makeMirrorFloor|makeDoorPortal|makeLiveCameraScreen|live\s+camera\s+screen|cctv\s+screen|security\s+camera\s+screen|second\s+camera\s+screen|easy mirror|easy portal|drop[- ]?in (?:mirror|portal)|alternate[- ]?reality mirror|mirror floor helper|door portal)\b/,['staging-mirror-portal','staging','planar','portal']],

  // Space-as-a-Material WorldWarp, RealitySwap, Art-Directed Looks, Procedural PBR Surfaces, Foley & Sightline Populate
  [/\b(world[- ]?warp|world curl|curl(?:ing|s)? (?:the )?(?:world|ground|desert|space|horizon)|bend(?:ing|s)? (?:the )?(?:world|ground|desert|space|horizon)|fold(?:ing|s)? (?:the )?(?:world|space|horizon)|curv(?:e|ed|ing)\s+(?:[a-z]+\s+){0,2}(?:horizon|world|ground|wall)|horizon\s+(?:wall|bend|curl|fold|arch|loop)\w*|(?:bend|curl|fold|wrap)\w*\s+(?:up\s+over|into\s+(?:a\s+)?(?:small\s+)?planet)|planet\s+wrap|horizon curl|endless horizon|deform(?:ing)? (?:world|space|vert\w*)|onbeforecompile|customdepthmaterial|inception)\b/,['world-warp-space','world-warp']],
  [/\b(reality[- ]?swap|style wipe|blueprint (?:reveal|wipe|grid)|risograph|cad[- ]?paper|wireframe (?:reveal|wipe|transition)|change (?:the )?rules|spatial wipe|laser seam)\b/,['reality-swap-wipe','reality-swap']],
  [/\b(look presets?|applylook|style frame|film look|bleached[- ]?noon|golden[- ]?hour|overcast[- ]?studio|sodium[- ]?industrial|midnight[- ]?cyan|monochrome[- ]?ink|color grade preset|(?:bleached|desert|sun[- ]?baked|scorched).*(?:stage|sun|concrete|sand|plaster|stone|look|palette|mood|grade)|(?:concrete|desert).*(?:look|palette|mood|grade))\b(?!.*\b(?:drag|grab|pull|push|carv\w*|trail|curv\w*|horizon\s+wall)\b)/,['looks-presets','staging-mirror-portal','surfaces-procedural-pbr','looks','light-mood-blend']],
  [/\b(bleached concrete|procedural pbr|procedural concrete|board[- ]?form concrete|makeconcretematerial|makebrushedmetal|makesandmaterial|makehazardmaterial|makeplastermaterial|makeceramicmaterial|brushed metal|hazard stripe|plaster wall|ceramic tile|zero[- ]?asset material)\b(?!.*\b(?:drag|grab|carv\w*|trail|stage.*sun|curv\w*|horizon\s+wall)\b)/,['surfaces-procedural-pbr','surfaces','looks-presets','surface-triplanar-dust']],
  [/\b(triplanar|stretched uvs?|top[- ]?surface dust|sand accumulation|concrete weathering)\b/,['surface-triplanar-dust','reality-swap','surfaces-procedural-pbr']],
  [/\b(industrial foley|procedural foley|procedural (?:sound|audio|percussion)|(?:industrial|mechanical|metallic|machine) percussion|(?:industrial\s+)?machines?\s+as\s+percussion|percussion.*(?:drag\w*|foley|sync\w*)|mechanical (?:foley|percussion|scrape|clank|thud|latch)|detent sound|scrape audio|anvil|piston sound|hydraulic hiss|foley)\b/,['audio-industrial-foley','foley','rhythm','audio']],
  [/\b(assembler\b|block assembly|voxel assembly|rubble.*assembl\w*|(?:made\s+of|out\s+of|from)\s+(?:blocks?|cubes?|voxels?|rubble)|(?:build|form|assembl|unfold)\w*\s+(?:itself\s+)?(?:out\s+of\s+|from\s+)?(?:blocks?|cubes?|voxels?|rubble)|monuments?\s+unfold|assembl\w*.*(?:blocks|rubble|sculpture|creature|mesh|shape)|morph(?:ing)?.*(?:blocks|voxels|sculpture|shape)|reassembl\w*|swarm of blocks)\b/,['scene-assembler','assembler','batches','world-warp']],
  [/\b(extrudeSilhouette|makeCatenary|makeRibbedBeam|makePiston|svg\s+(?:silhouette|outline|extrude|shape|mesh)|extrude\s+svg|silhouette\s+mesh|kitbash|ribbed\s+beam|i[- ]?beam|tension\s+cable|catenary|hydraulic\s+piston)\b/,['sculpt-silhouette-kitbash','sculpt','assembler']],
  [/\b(presence ?rig|creature ?rig|talking (?:creature|character|statue|head|parrot|machine)|look at (?:the )?(?:visitor|user|camera)|jaw.*(?:voice|speech|audio)|character.*(?:blink|breath\w*|flinch|react\w*))\b/,['scene-presence','presence','reactor','face-motion-gaze']],
  [/\b(createstagerig|one[- ]?line stage|stage rig helper|warpbox|bendable box)\b/,['staging-mirror-portal','staging','world-warp-space','world-warp']],
  [/\b(populate ?front|self[- ]?building (?:city|world|ruins)|rising (?:city|buildings|slabs|towers|monoliths|columns)|clear corridor|sightline corridor|colonnade|instanced (?:city|buildings|towers|slabs|ruins|pylons))\b/,['scene-populate-front','populate','batches','world-warp']],

  // Grab / Tactile 3D Manipulation & Visitor-Driven Director (boost grab-rail-drag strongly ahead of generic interaction & horizon backdrop)
  [/\b(grab slider|rail drag|path rig|drag along (?:a )?(?:path|curve|ground)|grabs?\b|rail handle|drag(?:s|ging)?\b.*\b(?:rail|handle|line|slider|lever|dial|bar|sled|slab|barrier|mesh|object|wall|block|monolith|ground|curve|path|beam|horizon)|(?:rail|handle|line|slider|lever|dial|sled|slab|barrier|beam|horizon).*\b(?:drag(?:s|ging)?|grabs?|shov\w*|push\w*)\b|drag object|drag the |drag a |drag across|interactive drag|push.*(?:line|barrier|slab|path|beam|horizon)|pull lever|turn dial|weighted drag|draggable|3d slider)\b/,['grab-rail-drag','grab','director-visitor-driver']],
  [/\b(visitor[- ]?driven|interactive timeline|scrub director|drag timeline|bidirectional timeline|driver.*director|director.*driver)\b/,['director-visitor-driver','director','grab-rail-drag']],

  // Real 3D Typography & World Signage (incl. kinetic shatter & 3D concrete lettering)
  [/\b(3d (?:[a-z]+ ){0,3}(?:text|lettering|letters|sign|signage|type|typography)|extruded\s+(?:3d\s+)?(?:[a-z]+\s+){0,2}(?:text|lettering|letters|sign|signage|type)|(?:huge|big|giant|monumental|standing|carved)\s+(?:3d\s+)?(?:lettering|letters|sign|signage|typography)|world typography|typography|monument text|standing letters|carved text|text on (?:the )?ground|shatter(?:ing)? text|makeSign3D|type3d)\b/,['type3d-sign','type3d','surfaces-procedural-pbr']],

  // Camera Guide (Framing, Choreography, 180-deg Continuity, Cinemachine FramingRig, WarpCamera, RevealShot, LiveBounds, StoryTrack, Audit)
  [/\b(storytrack|camera story|walkpast|turntofind|lookupalong|progress[- ]?driven camera)\b/,['camera-guide-choreograph','camera-guide','camera-guide-frame']],
  [/\b(standat|stand at|fixed eye|human eye height|monumental awe|close[- ]?up huge)\b/,['camera-guide-frame','camera-guide','camera-guide-choreograph']],
  [/\b(framelivebounds|reveal ?what ?they ?made|frame dynamic (?:objects|sculpture|creation)|auto[- ]?frame (?:creation|sculpture|folds))\b/,['camera-guide-choreograph','camera-guide','camera-guide-frame']],
  [/\b(reveal ?shot|solverevealshot|eye[- ]?level to (?:aerial|top[- ]?down|birds?[- ]?eye)|camera rises|rise.*(?:aerial|top[- ]?down|above)|lift.*(?:aerial|top[- ]?down)|ground ?bounds|visible ground)\b/,['camera-guide-choreograph','camera-guide','camera-guide-frame']],
  [/\b(warp ?camera|solvewarpcamera|curved.*camera|over[- ]?the[- ]?top.*camera|upside[- ]?down.*camera|foreground[- ]?hero|dual[- ]?subject)\b/,['camera-guide-choreograph','camera-guide','world-warp']],
  [/\b(two[- ]?shot|over the shoulder|\bots\b|shot[- ]?reverse|dialogue camera|180[- ]?degree|line of action)\b/,['camera-guide-pair-180','camera-guide-choreograph','camera-guide']],
  [/\b(dead ?zone|soft ?zone|framing ?rig|cinemachine|look[- ]?ahead)\b/,['camera-guide-framing-rig','camera-guide']],
  [/\b(audit ?track|camera audit|framing audit|clipped subject|offscreen subject|__saltsubjects)\b/,['camera-guide-audit','camera-guide','tools-capture-qa']],
  [/\b(camera guide|framing|frame ?shot|shot scale|rule of thirds|lead room|30[- ]?degree|jump cut|dolly[- ]?zoom|vertigo|choreograph\w*|storyboard|headroom|camera pull ?out|camera push ?in|pull[- ]?out|push[- ]?in|aerial camera|overhead camera|crane shot)\b/,['camera-guide-choreograph','camera-guide-frame','camera-guide','camera-guide-pair-180','camera-guide-framing-rig']],

  // Camera shake (S2 & F3)
  [/\b(screen ?shake|camera ?shake|shake|impact shake|camera impulse|camera recoil)\b/,['camera-impact-shake','camera-shake','vehicle-camera','flight-camera']],

  // New practical recipes (F3 & Bench-04)
  [/^(?!.*\b(?:curl|bend|fold|wrap)\b).*\b(small planet|walk on (?:a )?sphere|tiny planet|planet gravity|spherical gravity)\b/,['space-small-planet','space-gravity-zone','gravity']],
  [/\b(dust|dust puff|dust trail|sand dust|impact dust|debris burst|dust cloud|kick up dust)\b/,['fx-impact-dust-debris','particles','wake-pool-contact','atmosphere']],
  [/\b(stencil text|text on wall|decal text|text decal|paint text|wall text|signage|makeStencilDecal)\b(?!.*\b(?:3d|extruded)\b)/,['surface-text-decal','type3d','detail','terrain-scars']],
  [/\b(portal|3d window|non[- ]?euclidean|through doorway)\b/,['portal-window','portal']],
  [/\b(planar reflection|mirror floor|reflection shader|alternate reality mirror|mirror layer)\b/,['staging-mirror-portal','planar-three-mirror','staging','planar']],
  [/\b(blend.*(?:mood|lighting)|mood transition|three moods|lighting moods)\b/,['light-mood-blend','light-cue-tracks','light-three-hybrid']],
  [/\b(horizon line(?!.*(?:drag|push|pull|move|curl|bend|fold|grab|shov|beam))|distant horizon|skyline backdrop)\b/,['light-outdoor-backdrop','light-rig','scene-backdrop']],
  [/\b(hold to release|press and hold|hold button|long press)\b/,['interaction','input','game-hand-action']],
  [/\b(wait(?:ing)? (?:for )?(?:player|user|visitor)? ?(?:input|click|choice|action)|choice gate|pause (?:for|until) (?:player|user)? ?input)\b/,['performance-narrative-player','director','life-branching-dialogue']],
  [/\b(paint on ground|ground paint|ground decal|ground mask)\b/,['surface-ground-canvas','terrain-scars','ground-canvas','scars-byte-mask','detail']],
  [/\b(break.*(?:pieces|fragments|apart)|shatter|demolition|rubble|debris|breakaway)\b/,['breakaway','game-demolition','structure','physics']],
  [/\b(bird(?:s)?|wing(?:s)?|flying bird)\b/,['birds','life-bird-perch']],
  [/\b(loop sound|seamless loop|seamless audio)\b/,['sound-fade','sound-stream','audio']],
  [/^(?!.*\b(?:bleached|stage)\b).*\b(dusk sky|sunset|sunrise|dawn|time of day|day to night|noon to sunset|desert.*(?:light|sun|sky|daylight)|daylight sky|sun yaw|yawforsun|backlit)\b/,['light-three-hybrid','weather','light-rig','light-cue-tracks']],

  // Existing core routes (English)
  [/\b(foot[ -]?(?:lock|skating|sliding|contact))\b/,['life-foot-lock','life-distance-walk','life-retarget']],
  [/\b(ragdoll\w*|stumble\w*|fall over)\b/,['ragdoll','game-fixed-steps','game-impact-audio']],
  [/\b(motion[ -]?blur)\b/,['light-motion','velocity','life-cut-history']],
  [/\b(god ?rays|light shafts?)\b/,['light-shafts','weather-pool-shafts','light-glare']],
  [/\b(shaders?|glsl)\b/,['light-variants','device-shader-target','light-warmup','device-first-use']],
  [/\b(memory|ram|vram)\b/,['device-shared-memory','device-strict-pool','device-decode-peak','assets-map-size']],
  [/\b(4k|microdetail)\b/,['assets-micrograin','assets-cook-4k','life-costume-detail']],
  [/\b(hitch\w*|stutter\w*)\b/,['core-assess','device-first-use','device-worst-second','light-warmup']],
  [/\b(fps|framerate|frame ?rate)\b/,['device-uncapped','device-worst-second','core-assess']],
  [/\b(lod|pop[ -]?ins?|popping)\b/,['game-lod-fade','space-instance-fades','space-pixel-lod','game-mesh-levels']],
  [/\b(hair\w*)\b/,['life-hairline','life-ribbon-coverage','life-hair-lod']],
  [/\b(puddles?)\b/,['weather-film-first','weather-gutter','weather-ruts']],
  [/\b(sun shadow|hard shadows|desert sun)\b/,['light-shadow-cache','light-rig','light-three-hybrid','sun']],
  [/\b(underwater)\b/,['weather-pool-shafts','weather-ocean-light','weather-refraction']],
  [/\b(getting started|hello world)\b/,['core-start','core-discover']],
  [/\b(caption\w*|subtitle\w*|interactive story|narrative)\b/,['director','performance-narrative-player','sound-voices']],
  [/\b(duck\w*|loudness|normaliz\w*)\b/,['sound-voices','audio','audio-scope','performance-narrative-player']],
  [/\b(pause|restart|mute)\b/,['performance-narrative-player','director','audio','runtime']],
  [/\b(bloom|post[ -]?processing|vignette|color grading|tonemapping|lenspass)\b/,['performance-cinematic-lens','lens','glare']],
  [/\b(hybrid|meshstandardmaterial|directionallight|clipping\w*)\b/,['light-three-hybrid','performance-cinematic-lens','light-rig']],
  [/\b(drag|grab|raycast|mouse)\b/,['interaction','input','views']],
  [/\b(decal\w*|handprint\w*|stamp|scrape|scar\w*)\b/,['detail','terrain-scars','trails','weather-deep-tracks']],
  [/\b(rope|pendulum|cloth|flag|cable)\b/,['cloth','physics','bound-fibres']],
  [/\b(rhythm\w*|beat\w*|envelope)\b(?!.*\b(?:foley|industrial|mechanical|drag\w*)\b)/,['rhythm','sound-reactive','audio','audio-scope']],
  [/\b(ktx2|meshopt|glb|gltf|model[ -]?catalog)\b/,['model-catalog','models','assets-catalog-lease']],
  [/\b(pbr|material[ -]?library|(?:brutalist|industrial|poured|weathered|rough|raw) concrete|concrete (?:pbr|material|texture|surface))\b(?!.*\b(?:split|slice|cut|hinge|crease|origami|fold)\b)/,['surfaces-procedural-pbr','material-library','light-pbr','assets-stable-slot']],
  [/\b(instanced\w*|instancing|thousands|many meshes|batch\w*)\b/,['batches','instance-stream','game-street-batches','visibility']],
  [/\b(jump out of water|water splash|spray)\b/,['weather-spray','ripples','vehicle-sound-water']],
  [/\b(ocean waves|open water|sea waves)\b/,['weather-open-water','sea-rotate-surge','storm-sea']],
  [/\b(eye follows? mouse|gaze|look at mouse)\b/,['face-motion-gaze','input','interaction']],
  [/\b(integrated gpu|igpu|performance integrated)\b/,['performance-compose','performance-memory','core-assess']],
  [/\b(hint if player|idle timeout|wait.*idle|auto advance.*gate)\b/,['director','performance-narrative-player']]
];

// False-positive morphological pairs that must never match each other.
const NOT_INFLECTION=new Set([
  'build:building','building:build','build:buildings','buildings:build',
  'text:texture','texture:text','text:textures','textures:text',
  'head:headless','headless:head',
  'part:particle','particle:part','part:particles','particles:part',
  'wind:window','window:wind','wind:windows','windows:wind',
  'plan:planet','planet:plan','plan:planets','planets:plan',
  'light:lightning','lightning:light',
  'star:start','start:star','star:starts','starts:star',
  'car:carpet','carpet:car'
]);

function isInflection(a,b){
  if(a===b)return true;
  const diff=Math.abs(a.length-b.length);
  if(diff===0||diff>3||Math.min(a.length,b.length)<3)return false;
  if(NOT_INFLECTION.has(a+':'+b))return false;
  const [short,long]=a.length<b.length?[a,b]:[b,a];
  if(long.startsWith(short)){
    const tail=long.slice(short.length);
    return tail==='s'||tail==='es'||tail==='ed'||tail==='d'||tail==='ing'||tail==='er'||tail==='ers'||tail==='ly'||tail==='y';
  }
  // Handle silent-e drop (bake -> baking, move -> moving) and y -> ies/ied
  if(short.endsWith('e')&&long.startsWith(short.slice(0,-1))){
    const tail=long.slice(short.length-1);
    return tail==='ing'||tail==='ed'||tail==='er'||tail==='ers';
  }
  if(short.endsWith('y')&&long.startsWith(short.slice(0,-1))){
    const tail=long.slice(short.length-1);
    return tail==='ies'||tail==='ied'||tail==='ier';
  }
  return false;
}

// Lightweight Levenshtein distance for typo suggestions (didYouMean).
export function editDistance(a,b){
  if(a===b)return 0;
  const m=a.length,n=b.length;
  if(!m)return n;if(!n)return m;
  if(Math.abs(m-n)>4)return 5;
  let prev=new Int32Array(n+1),curr=new Int32Array(n+1);
  for(let j=0;j<=n;j++)prev[j]=j;
  for(let i=1;i<=m;i++){
    curr[0]=i;
    const ca=a.charCodeAt(i-1);
    for(let j=1;j<=n;j++){
      const cost=ca===b.charCodeAt(j-1)?0:1;
      curr[j]=Math.min(prev[j]+1,curr[j-1]+1,prev[j-1]+cost);
    }
    const tmp=prev;prev=curr;curr=tmp;
  }
  return prev[n];
}

const idOf=o=>o.id??o.key;
function words(s){
  const split=s.replace(/([a-z0-9])([A-Z])/g,'$1 $2');
  return new Set([...tokens(s),...tokens(split)]);
}
function row(entry,mod){
  const head=mod?[entry.key,...entry.exports,...entry.types]:[entry.id,entry.title];
  const tags=mod?[...entry.tags]:[...entry.tags,...entry.modules];
  const weight=new Map();
  function add(text,priority){
    for(const w of words(text))if(!weight.has(w))weight.set(w,priority);
  }
  add(head.join(' '),10);add(tags.join(' '),8);
  add(mod?entry.summary:entry.when,4);
  if(!mod)add(entry.do+' '+entry.tradeoff+' '+entry.verify+' '+entry.code,1);
  return {entry,weight,tags:tags.map(clean),head:head.map(clean)};
}
const ascending=(a,b)=>a<b?-1:a>b?1:0;
const shortTip=({id,title,modules,tier},score)=>({id,title,modules,...(tier?{tier}:{}),...(tier===1?{importFrom:'saltkit-webgl/create'}:{}),...(score!==undefined?{score}:{})});
const shortModule=({key,summary,runtime,tier,pillar},score)=>({key,summary,runtime,...(tier?{tier}:{}),...(pillar?{pillar}:{}),...(tier===1?{importFrom:'saltkit-webgl/create'}:{}),...(score!==undefined?{score}:{})});

export function indexKnowledge(reference,tips){
  if(!Array.isArray(reference?.modules)||!Array.isArray(tips))throw TypeError('Expected modules and tips');
  const modules=new Map(),entries=new Map(),areas=new Map(),byModule=new Map();
  for(const x of reference.modules){
    if(modules.has(x.key)||x.key!=='.'&&!/^[a-z][a-z0-9_-]*$/.test(x.key))throw Error('Invalid public key '+x.key);
    const tier=x.tier??3;
    modules.set(x.key,{...x,tier});byModule.set(x.key,[]);
  }
  const normalizedTips=[];
  for(const rawTip of tips){
    if(!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(rawTip.id)||entries.has(rawTip.id)||modules.has(rawTip.id))throw Error('Invalid tip key '+rawTip.id);
    if(!Array.isArray(rawTip.tags)||!Array.isArray(rawTip.modules)||!rawTip.modules.length||
      ![rawTip.title,rawTip.when,rawTip.do,rawTip.tradeoff,rawTip.verify,rawTip.code,...rawTip.tags].every(t=>typeof t==='string'&&t.trim()))throw Error('Incomplete tip '+rawTip.id);
    const area=rawTip.id.split('-')[0];
    areas.set(area,(areas.get(area)??0)+1);
    const tipTier=(area==='troubleshoot'||area==='tools')?1:Math.min(...rawTip.modules.map(k=>modules.get(k)?.tier??3));
    const x={...rawTip,tier:tipTier};
    entries.set(x.id,x);
    normalizedTips.push(x);
    for(const k of new Set(x.modules)){
      const list=byModule.get(k);if(!list)throw Error(x.id+' refers to unknown module '+k);
      list.push(x);
    }
  }
  const groups=Object.fromEntries([...areas].sort(([a],[b])=>ascending(a,b)));
  const modRows=[...modules.values()].map(x=>row(x,true)),tipsRows=normalizedTips.map(x=>row(x,false));
  const allRows=[...tipsRows,...modRows];
  const totalDocs=allRows.length;

  // Document frequency & vocabulary index for IDF and unknown-term detection.
  const df=new Map();
  for(const r of allRows){
    for(const w of r.weight.keys())df.set(w,(df.get(w)??0)+1);
  }
  const idf=w=>Math.log(1+totalDocs/(1+(df.get(w)??0)));

  const modLower=new Map(),tipLower=new Map(),symbolToMod=new Map();
  const fuzzyPool=[];
  for(const x of modules.values()){
    modLower.set(x.key.toLowerCase(),x);
    fuzzyPool.push({low:x.key.toLowerCase(),label:x.key,key:x.key,kind:'module'});
    // Skip root '.' and Tier-1 re-export barrel 'create' in symbolToMod so `get <Symbol>` always opens the owning module's full .d.ts!
    if(x.key==='.'||x.key==='create')continue;
    for(const sym of x.exports??[]){
      const low=sym.toLowerCase();
      if(!symbolToMod.has(low))symbolToMod.set(low,x);
      else if(x.fromRoot&&!symbolToMod.get(low).fromRoot)symbolToMod.set(low,x);
      fuzzyPool.push({low,label:sym+' ('+x.key+')',key:x.key,kind:'symbol'});
    }
  }
  for(const x of tips){
    tipLower.set(x.id.toLowerCase(),x);
    fuzzyPool.push({low:x.id.toLowerCase(),label:x.id,key:x.id,kind:'tip'});
  }
  const moduleAliases=new Map([['stage-rig','staging'],['stagerig','staging'],['light-sculpting','light-sculpt'],['camera','camera-guide'],['ground','ground-canvas'],['floor','ground-canvas']]);
  const module=k=>{
    const raw=String(k).trim();
    const stripped=raw.replace(/^saltkit-webgl(?:\/|$)/i,'')||'.';
    const low=stripped.toLowerCase();
    const aliased=moduleAliases.get(low);
    if(aliased&&modules.has(aliased))return modules.get(aliased);
    return modules.get(stripped)??modLower.get(low)??symbolToMod.get(low);
  };
  const tip=k=>{
    const raw=String(k).trim();
    return entries.get(raw)??tipLower.get(raw.toLowerCase());
  };
  function inspect(id){
    if(typeof id!=='string'||!id.trim())return null;
    const t=tip(id);if(t)return t;
    const m=module(id);
    if(m)return {...m,tips:byModule.get(m.key).map(t=>shortTip(t))};
    return null;
  }
  function suggest(rawId,limit=4){
    const q=clean(String(rawId??'').trim().replace(/^saltkit-webgl\//i,''));
    if(!q)return [];
    const scored=[];
    const seen=new Set();
    for(const item of fuzzyPool){
      const d=editDistance(q,item.low);
      const maxD=q.length<=4?1:q.length<=7?2:3;
      const contains=q.length>=3&&item.low.length>=3&&(item.low.includes(q)||q.includes(item.low));
      if(d<=maxD||contains){
        const rank=(contains?0.5:0)+d;
        scored.push({item,rank});
      }
    }
    scored.sort((a,b)=>a.rank-b.rank||a.item.key.length-b.item.key.length);
    const out=[];
    for(const {item} of scored){
      if(seen.has(item.key))continue;
      seen.add(item.key);
      out.push({id:item.key,label:item.label,kind:item.kind});
      if(out.length>=limit)break;
    }
    return out;
  }

  function termMatchesDoc(r,t){
    const directW=r.weight.get(t.term)??0;
    let best=directW*2;
    let strong=best>=8;
    const direct=directW>=8;
    const inHead=directW>=10;
    if(best<16){
      for(const alt of t.syn??[]){
        const w=r.weight.get(alt)??0;
        const v=w*1.35;
        if(v>best){best=v;if(v>=5.2)strong=true;}
      }
    }
    if(best<6&&t.term.length>=3){
      for(const [w,k] of r.weight){
        if(isInflection(t.term,w)){
          const v=k*1.55;
          if(v>best){best=v;if(v>=6)strong=true;}
        }
      }
    }
    return {raw:best,strong,direct,inHead};
  }

  function isTermKnown(term,syn){
    if(df.has(term))return true;
    for(const alt of syn??[])if(df.has(alt))return true;
    if(term.length>=3){
      for(const w of df.keys())if(isInflection(term,w))return true;
    }
    return false;
  }

  function search(query='',{kind='all',group,within,offset=0,limit=6,full=false,all=false}={}){
    if(typeof query!=='string'||query.length>512)throw RangeError('Expected a query up to 512 characters');
    if(!Number.isInteger(limit)||limit<1||limit>120||!Number.isInteger(offset)||offset<0||
        !['all','modules','tips'].includes(kind))throw RangeError('Invalid result range or kind');
    if(group&&!areas.has(group))throw RangeError('Unknown group. Choose '+Object.keys(groups).join(', '));
    const key=within&&module(within)?.key;
    if(within&&!key)throw RangeError('Unknown module '+within);
    const raw=query.trim();
    const explicitRoot=raw==='.'||/^saltkit-webgl(?:\/index)?$/i.test(raw);
    const explicitThree=/\bthree(?:\.?js)?\b/i.test(raw);
    const termText=raw.replace(/^saltkit-webgl\//i,'').replace(/\bp(?:l)?op[ -](ins?)\b/gi,'pop$1');
    const q=clean(termText);
    const select=[...words(termText)].filter(w=>!noise.has(w));
    const hasSpecific=select.some(w=>!generic.has(w));
    const terms=select.slice(0,20).map(term=>{
      const syn=expand.get(term);
      const known=isTermKnown(term,syn);
      const isGeneric=hasSpecific&&generic.has(term);
      const termIdf=known?Math.max(0.6,idf(term)):0;
      return {term,syn,known,isGeneric,weightMul:isGeneric?0.22:1,idf:termIdf};
    });
    const unknownTerms=terms.filter(t=>!t.known).map(t=>t.term);
    const knownTerms=terms.filter(t=>t.known);
    const coreTerms=knownTerms.filter(t=>!t.isGeneric);
    const effectiveCore=coreTerms.length?coreTerms:knownTerms;

    const candidates=[],lead=new Map();
    if(q&&!select.length)lead.set('core-start',70);
    let routed=false;
    for(const [re,ids] of routes){
      if(!re.test(q))continue;
      routed=true;
      ids.forEach((id,i)=>lead.set(id,(lead.get(id)??0)+(effectiveCore.length<=1?260:effectiveCore.length===2?250:240)-i*14));
    }

    function scoreDoc(r,mod){
      let s=0,matchedCore=0,strongCore=0,directCore=0,headCore=0;
      const matchedList=[];
      if(q&&r.head.includes(q))s+=320;
      if(q&&r.tags.includes(q))s+=55;
      for(const t of knownTerms){
        const {raw:a,strong,direct,inHead}=termMatchesDoc(r,t);
        if(a>0){
          const contrib=a*t.weightMul*(0.65+0.35*t.idf);
          s+=contrib;
          if(!t.isGeneric){
            matchedCore++;
            if(strong)strongCore++;
            if(direct)directCore++;
            if(inHead)headCore++;
          }
          matchedList.push(t.term);
        }
      }
      // Always rank documents matching ALL core terms ahead of partial matches.
      if(effectiveCore.length>1){
        if(matchedCore===effectiveCore.length){
          s+=70+24*strongCore+15*directCore;
        }else if(matchedCore>1){
          s+=18*(matchedCore-1);
        }
      }
      return {s,matchedCore,strongCore,directCore,headCore,matchedList};
    }

    function consider(r,mod){
      const x=r.entry;
      if(mod&&x.key==='.'&&q&&!explicitRoot&&!key)return;
      if(mod&&x.key==='create'&&q&&!/\b(create|barrel|all exports|entry point)\b/.test(q)&&!key)return;
      if(mod&&x.key==='three'&&q&&!explicitThree&&!key)return;
      if(group&&(mod||!x.id.startsWith(group+'-')))return;
      if(key&&(mod?x.key!==key:!x.modules.includes(key)))return;
      const leadBonus=lead.get(idOf(x))??0;
      const exactHead=!!(q&&r.head.includes(q));
      const {s,matchedCore,strongCore,directCore,headCore,matchedList}=q?scoreDoc(r,mod):{s:0,matchedCore:0,strongCore:0,directCore:0,headCore:0,matchedList:[]};
      const rank=s+leadBonus;
      if(!q||rank>0){
        candidates.push({x,mod,tier:x.tier??3,exactHead,rank,baseScore:s,leadBonus,matchedCore,strongCore,directCore,headCore,matchedList});
      }
    }
    if(kind!=='modules')for(const r of tipsRows)consider(r,false);
    if(kind!=='tips'&&!group)for(const r of modRows)consider(r,true);

    // Hard Tier 3 gate: hide internal plumbing / sub-domain helpers by default unless explicitly requested,
    // exact symbol/key matched, routed, or when zero Tier 1/2 candidates exist!
    let pool=candidates;
    if(q&&!all&&!group&&!key){
      const t12=candidates.filter(c=>c.tier<=2||c.exactHead||c.leadBonus>0);
      if(t12.length)pool=t12;
    }

    // Sort: full coverage first, then Tier-1 preference (unless Tier-2 has explicit route/exact match or +28 domain lead), then score!
    pool.sort((a,b)=>{
      const aFull=effectiveCore.length>1&&(a.matchedCore===effectiveCore.length||a.leadBonus>0)?1:0;
      const bFull=effectiveCore.length>1&&(b.matchedCore===effectiveCore.length||b.leadBonus>0)?1:0;
      if(aFull!==bFull)return bFull-aFull;
      if(q&&!all&&a.tier!==b.tier&&!a.exactHead&&!b.exactHead&&a.leadBonus===0&&b.leadBonus===0){
        if(a.tier<b.tier&&b.rank-a.rank<28)return -1;
        if(b.tier<a.tier&&a.rank-b.rank<28)return 1;
      }
      return b.rank-a.rank||a.mod-b.mod||a.tier-b.tier||ascending(idOf(a.x),idOf(b.x));
    });

    // Fold duplicate Tier-1 recipe+module pairs & collapse Tier-2/3 same-domain repeats (unless --all or filtered)
    let ranked=pool;
    if(q&&!all&&kind==='all'&&!group&&!key){
      const seenDomains=new Set();
      const coveredMods=new Set();
      const deduped=[],deferred=[];
      for(const c of pool){
        if(!c.mod&&c.x.modules?.length){
          deduped.push(c);
          if(c.x.modules[0])coveredMods.add(c.x.modules[0]);
          continue;
        }
        if(c.mod&&!c.exactHead&&c.leadBonus===0&&coveredMods.has(c.x.key)){
          deferred.push(c);
          continue;
        }
        if(c.mod&&c.tier>=2&&c.x.domain&&!c.exactHead&&c.leadBonus===0){
          if(seenDomains.has(c.x.domain)){deferred.push(c);continue;}
          seenDomains.add(c.x.domain);
        }
        deduped.push(c);
      }
      ranked=[...deduped,...deferred];
    }

    const format=({x,mod,rank})=>full?x:mod?shortModule(x,q?Math.round(rank):undefined):shortTip(x,q?Math.round(rank):undefined);

    // Browse mode (no text query)
    if(!q){
      const browsePool=all||group||key?ranked:ranked.filter(c=>c.tier===1);
      const finalBrowse=browsePool.length?browsePool:ranked;
      const total=finalBrowse.length;
      return {total,offset,next:offset+limit<total?offset+limit:null,
        hits:finalBrowse.slice(offset,offset+limit).map(format)};
    }

    // No hits at all
    if(!ranked.length){
      return {
        total:0,offset,next:null,hits:[],
        matched:[],ignored:select,
        reason:'unknown',
        note:'No matching engine module or recipe found. Building this custom is appropriate.'
      };
    }

    const top=ranked[0];
    const matchedSet=new Set(top.matchedList);
    if(top.leadBonus>0){
      for(const t of knownTerms)matchedSet.add(t.term);
    }
    const matched=select.filter(w=>matchedSet.has(w));
    const ignored=select.filter(w=>!matchedSet.has(w));

    // Detect weak matches:
    // 1. 2-term query where NO route fired AND top hit fails to strongly & directly cover both core terms
    //    (e.g. "walking building" stays honest weak!).
    // 2. 3+ term descriptive sentence where top hit covers fewer than 60% of core terms strongly.
    // 3. Single-term query whose best score is body-only noise (< 6) and unrouted.
    const minCoreNeeded=effectiveCore.length<=2?effectiveCore.length:Math.max(2,Math.ceil(effectiveCore.length*0.6));
    const weakMulti=!routed&&effectiveCore.length>=2&&(
      top.matchedCore<minCoreNeeded||
      top.strongCore<minCoreNeeded||
      (effectiveCore.length===2&&top.directCore<2&&top.headCore<2)
    );
    const weakSingle=!routed&&effectiveCore.length<=1&&top.rank<6;
    if(weakMulti||weakSingle){
      return {
        total:0,offset,next:null,hits:[],
        weak:ranked.slice(0,3).map(format),
        matched,ignored,
        reason:'weak',
        note:'No strong engine match combines all query terms; building this custom is appropriate.'
      };
    }

    const total=ranked.length;
    const out={
      total,offset,next:offset+limit<total?offset+limit:null,
      matched,ignored,
      ...(unknownTerms.length?{unknown:unknownTerms}:{}),
      hits:ranked.slice(offset,offset+limit).map(format)
    };
    if(ignored.length)out.reason='partial';
    return out;
  }
  function overview(){
    return {package:reference.package,version:reference.packageVersion,modules:modules.size,tips:entries.size,groups,
      coverage:[...byModule.values()].filter(list=>list.length).length,
      withoutTips:[...byModule].filter(([,list])=>!list.length).map(([k])=>k)};
  }
  return {overview,inspect,search,suggest,tip,module};
}
