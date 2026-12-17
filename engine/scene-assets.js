// Indexed catalog of reusable media assets under `salt-media/scenes/` with
// exact per-asset license and attribution notices. Never modifies `salt-media/`.

const ROCKETBOX_PROFESSION_TAGS = Object.freeze({
  Business: ['business', 'office', 'suit', 'executive', 'formal', 'manager', 'corporate'],
  Chef: ['chef', 'cook', 'kitchen', 'restaurant', 'culinary', 'baker'],
  Construction: ['construction', 'worker', 'builder', 'industrial', 'safety', 'engineer', 'hardhat'],
  Delivery: ['delivery', 'courier', 'driver', 'logistics', 'postal', 'warehouse'],
  Fire: ['fire', 'firefighter', 'rescue', 'emergency', 'first-responder'],
  Gardener: ['gardener', 'park', 'botanist', 'landscaper', 'outdoor', 'nature'],
  Medical: ['medical', 'doctor', 'nurse', 'hospital', 'scientist', 'clinic', 'lab-coat'],
  Military: ['military', 'soldier', 'officer', 'uniform', 'tactical', 'army'],
  Pilot: ['pilot', 'aviation', 'captain', 'flight', 'airline'],
  Police: ['police', 'officer', 'cop', 'detective', 'law', 'uniform'],
  Security: ['security', 'guard', 'patrol', 'uniform', 'watchman'],
  Sports: ['sports', 'athlete', 'runner', 'fitness', 'activewear', 'casual'],
  Wood: ['wood', 'carpenter', 'lumberjack', 'craftsman', 'workshop', 'outdoor']
});

// Compact full Microsoft Rocketbox Avatar Library (115 mid-LOD WebP+meshopt GLBs + 115 WebP thumbnails)
// Tuple: [rocketboxId, gender('f'|'m'), age('a'|'c'), profession, triangles, approxKB]
const ROCKETBOX_MID = [
  ["Female_Adult_01","f","a","",8732,1254],
  ["Female_Adult_02","f","a","",8940,1201],
  ["Female_Adult_03","f","a","",9208,1330],
  ["Female_Adult_04","f","a","",9284,1288],
  ["Female_Adult_05","f","a","",8288,1257],
  ["Female_Adult_06","f","a","",6992,918],
  ["Female_Adult_07","f","a","",8308,1311],
  ["Female_Adult_08","f","a","",8276,1326],
  ["Female_Adult_09","f","a","",9032,1258],
  ["Female_Adult_10","f","a","",6460,726],
  ["Female_Adult_11","f","a","",8896,1257],
  ["Female_Adult_12","f","a","",8774,1235],
  ["Female_Adult_13","f","a","",8708,1286],
  ["Female_Adult_14","f","a","",8724,1625],
  ["Female_Adult_15","f","a","",9832,1258],
  ["Female_Adult_16","f","a","",4344,382],
  ["Female_Adult_17","f","a","",8516,1224],
  ["Female_Party_01","f","a","",10254,1417],
  ["Female_Party_02","f","a","",9874,1478],
  ["Male_Adult_01","m","a","",7440,1142],
  ["Male_Adult_02","m","a","",7312,1068],
  ["Male_Adult_03","m","a","",7200,1453],
  ["Male_Adult_04","m","a","",8684,1280],
  ["Male_Adult_05","m","a","",7836,1351],
  ["Male_Adult_06","m","a","",7456,1382],
  ["Male_Adult_07","m","a","",7588,1092],
  ["Male_Adult_08","m","a","",7364,1168],
  ["Male_Adult_09","m","a","",7426,1086],
  ["Male_Adult_10","m","a","",6732,1074],
  ["Male_Adult_11","m","a","",6740,791],
  ["Male_Adult_12","m","a","",6722,973],
  ["Male_Adult_13","m","a","",6710,928],
  ["Male_Adult_14","m","a","",6842,911],
  ["Male_Adult_15","m","a","",7292,888],
  ["Male_Adult_16","m","a","",7064,834],
  ["Male_Adult_17","m","a","",7084,995],
  ["Male_Adult_18","m","a","",6434,776],
  ["Male_Adult_19","m","a","",6732,916],
  ["Male_Adult_20","m","a","",7120,849],
  ["Male_Adult_21","m","a","",6682,946],
  ["Female_Child_01","f","c","",7102,771],
  ["Female_Child_02","f","c","",6870,713],
  ["Male_Child_01","m","c","",6660,786],
  ["Male_Child_02","m","c","",7310,785],
  ["Business_Female_01","f","a","Business",8966,1191],
  ["Business_Female_02","f","a","Business",8640,1651],
  ["Business_Female_03","f","a","Business",8438,1052],
  ["Business_Female_04","f","a","Business",8270,893],
  ["Business_Male_01","m","a","Business",7435,1002],
  ["Business_Male_02","m","a","Business",7448,949],
  ["Business_Male_03","m","a","Business",7810,1051],
  ["Business_Male_04","m","a","Business",7326,856],
  ["Business_Male_05","m","a","Business",7164,843],
  ["Business_Male_06","m","a","Business",6950,740],
  ["Business_Male_07","m","a","Business",6722,971],
  ["Chef_Female_01","f","a","Chef",7460,762],
  ["Construction_Female_01","f","a","Construction",8662,882],
  ["Construction_Male_01","m","a","Construction",10260,1623],
  ["Construction_Male_02","m","a","Construction",8152,945],
  ["Construction_Male_03","m","a","Construction",9376,1158],
  ["Construction_Male_04","m","a","Construction",9988,1227],
  ["Construction_Male_05","m","a","Construction",7848,887],
  ["Construction_Male_06","m","a","Construction",9498,1129],
  ["Construction_Male_07","m","a","Construction",8058,896],
  ["Construction_Male_08","m","a","Construction",8474,935],
  ["Delivery_Male_01","m","a","Delivery",6800,1042],
  ["Fire_Female_01","f","a","Fire",11988,1782],
  ["Fire_Female_02","f","a","Fire",11932,1735],
  ["Fire_Female_03","f","a","Fire",11950,1777],
  ["Fire_Male_01","m","a","Fire",8551,1128],
  ["Fire_Male_02","m","a","Fire",8084,1329],
  ["Fire_Male_03","m","a","Fire",8645,1270],
  ["Fire_Male_04","m","a","Fire",13197,1656],
  ["Fire_Male_05","m","a","Fire",7516,1188],
  ["Fire_Male_06","m","a","Fire",7678,1212],
  ["Fire_Male_07","m","a","Fire",13053,1558],
  ["Gardener_Male_01","m","a","Gardener",7470,1226],
  ["Medical_Female_01","f","a","Medical",8328,1074],
  ["Medical_Female_02","f","a","Medical",9264,942],
  ["Medical_Female_03","f","a","Medical",7536,1256],
  ["Medical_Male_01","m","a","Medical",7581,1105],
  ["Medical_Male_02","m","a","Medical",7514,1436],
  ["Medical_Male_03","m","a","Medical",8126,813],
  ["Medical_Male_04","m","a","Medical",8240,1152],
  ["Medical_Male_05","m","a","Medical",9158,1180],
  ["Military_Female_01","f","a","Military",13015,1837],
  ["Military_Female_02","f","a","Military",12957,1870],
  ["Military_Male_01","m","a","Military",15387,2194],
  ["Military_Male_02","m","a","Military",8231,1358],
  ["Military_Male_03","m","a","Military",15517,1995],
  ["Military_Male_04","m","a","Military",14907,1888],
  ["Military_Male_05","m","a","Military",7510,1206],
  ["Military_Male_06","m","a","Military",7386,1214],
  ["Pilot_Female_01","f","a","Pilot",8288,853],
  ["Pilot_Female_02","f","a","Pilot",8458,896],
  ["Pilot_Male_01","m","a","Pilot",7664,691],
  ["Pilot_Male_02","m","a","Pilot",7798,716],
  ["Pilot_Male_03","m","a","Pilot",7816,877],
  ["Police_Female_01","f","a","Police",13514,2202],
  ["Police_Male_01","m","a","Police",8687,1237],
  ["Police_Male_02","m","a","Police",10881,1595],
  ["Police_Male_03","m","a","Police",12445,1411],
  ["Police_Male_04","m","a","Police",12858,1425],
  ["Police_Male_05","m","a","Police",7694,821],
  ["Police_Male_06","m","a","Police",7492,848],
  ["Police_Male_07","m","a","Police",7597,851],
  ["Security_Female_01","f","a","Security",8973,1150],
  ["Security_Male_01","m","a","Security",9515,1149],
  ["Sports_Female_01","f","a","Sports",8480,789],
  ["Sports_Female_02","f","a","Sports",8580,1143],
  ["Sports_Male_01","m","a","Sports",7358,802],
  ["Sports_Male_02","m","a","Sports",8146,821],
  ["Sports_Male_03","m","a","Sports",9534,1014],
  ["Sports_Male_04","m","a","Sports",7520,858],
  ["Wood_Male_01","m","a","Wood",7108,967]
];

const ROCKETBOX_ASSETS = ROCKETBOX_MID.map(([rbId, g, age, prof, tris, kb]) => {
  const gender = g === 'f' ? 'female' : 'male';
  const ageLabel = age === 'c' ? 'child' : 'adult';
  const animPair = gender === 'female' ? 'actor-anims-female' : 'actor-anims-male';
  const roleLabel = prof
    ? `${prof} ${gender === 'female' ? 'woman' : 'man'}`
    : (age === 'c' ? (gender === 'female' ? 'child girl' : 'child boy') : (gender === 'female' ? 'adult woman' : 'adult man'));
  const profTags = prof ? (ROCKETBOX_PROFESSION_TAGS[prof] || [prof.toLowerCase()]) : ['everyday', 'casual', 'civilian'];
  const genderTags = gender === 'female'
    ? (age === 'c' ? ['female', 'girl', 'child', 'kid', 'young'] : ['female', 'woman', 'adult'])
    : (age === 'c' ? ['male', 'boy', 'child', 'kid', 'young'] : ['male', 'man', 'adult']);
  return {
    id: 'rb-' + rbId.toLowerCase().replace(/_/g, '-'),
    path: 'rocketbox/' + rbId + '.mid.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/' + rbId + '.webp',
    category: 'actor',
    format: 'glb',
    triangles: tris,
    gender,
    age: ageLabel,
    ...(prof ? { profession: prof.toLowerCase() } : {}),
    summary: `Photorealistic Rocketbox ${roleLabel} (${rbId}), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, ${tris} tris, meshopt+WebP (~${kb} KB; pair with ${animPair})`,
    license: 'MIT',
    attributionRequired: true,
    credit: `${rbId}.mid.glb from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs v0.1.3 (MIT).`,
    tags: ['human', 'rocketbox', 'photorealistic', 'rigged', 'actor', 'morphs', 'arkit', 'glb', ...genderTags, ...profTags]
  };
});

export const SCENE_ASSETS = Object.freeze([
  // --- Rigged Human Actors (GLB) ---
  {
    id: 'adult-actor',
    path: 'actor/actors/adult.glb',
    category: 'actor',
    format: 'glb',
    summary: 'Rigged realistic adult human GLB with 6 animation clips and facial morph targets (~2.16 MB)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'adult.glb derived from Microsoft Rocketbox Avatar Library (marcus_formal.glb) and avatar-studio GLB conversion (MIT License).',
    tags: ['human', 'character', 'rigged', 'skinned', 'actor', 'morphs', 'clips', 'glb']
  },
  {
    id: 'person-actor',
    path: 'actor/actors/person.glb',
    category: 'actor',
    format: 'glb',
    summary: 'Rigged realistic human GLB with 3 animation clips and facial morph targets (~1.01 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'person.glb derived from Realistic Human by Mint (CC0 1.0 Universal), rigged with morphs and clips.',
    tags: ['human', 'character', 'rigged', 'skinned', 'actor', 'morphs', 'clips', 'glb']
  },
  {
    id: 'actor-woman-casual',
    path: 'woman-casual.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Female_Adult_07.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic adult woman (casual brown jacket & jeans), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, meshopt+WebP (~1.28 MB; pair with actor-anims-female)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'woman-casual.glb (Female_Adult_07) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'woman', 'female', 'casual', 'jacket', 'rigged', 'actor', 'morphs', 'arkit', 'glb']
  },
  {
    id: 'actor-man-casual',
    path: 'man-casual.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Male_Adult_17.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic adult man (everyday streetwear jacket & jeans), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, meshopt+WebP (~0.97 MB; pair with actor-anims-male)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'man-casual.glb (Male_Adult_17) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'man', 'male', 'casual', 'streetwear', 'rigged', 'actor', 'morphs', 'arkit', 'glb']
  },
  {
    id: 'actor-elderly-man',
    path: 'elderly-man.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Male_Adult_03.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic elderly man (60s-70s, silver-white hair, tweed jacket), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, meshopt+WebP (~1.42 MB; pair with actor-anims-male)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'elderly-man.glb (Male_Adult_03) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'elderly', 'older', 'senior', 'man', 'tweed', 'rigged', 'actor', 'morphs', 'arkit', 'glb']
  },
  {
    id: 'actor-elderly-woman',
    path: 'elderly-woman.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Business_Female_02.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic older woman (50s-60s, glasses, silver-blonde bob, blazer), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, meshopt+WebP (~1.61 MB; pair with actor-anims-female)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'elderly-woman.glb (Business_Female_02) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'elderly', 'older', 'senior', 'woman', 'glasses', 'rigged', 'actor', 'morphs', 'arkit', 'glb']
  },
  {
    id: 'actor-doctor-woman',
    path: 'doctor-woman.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Medical_Female_02.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic medical doctor (woman in white lab coat & stethoscope), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, meshopt+WebP (~0.92 MB; pair with actor-anims-female)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'doctor-woman.glb (Medical_Female_02) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'doctor', 'scientist', 'medical', 'lab-coat', 'woman', 'rigged', 'actor', 'morphs', 'glb']
  },
  {
    id: 'actor-worker-woman',
    path: 'worker-woman.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Construction_Female_01.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic construction/industrial worker (woman in high-vis yellow vest & hard hat), 80 Bip01 joints, 67 facial morphs (~0.86 MB; pair with actor-anims-female)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'worker-woman.glb (Construction_Female_01) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'worker', 'construction', 'industrial', 'safety', 'woman', 'rigged', 'actor', 'morphs', 'glb']
  },
  {
    id: 'actor-child-girl',
    path: 'child-girl.glb',
    source: 'salt-actors',
    thumb: 'rocketbox/thumbs/Female_Child_01.webp',
    category: 'actor',
    format: 'glb',
    summary: 'Photorealistic child (girl in pink long-sleeve & jeans), 80 Bip01 joints, 67 ARKit/Oculus facial morphs, meshopt+WebP (~0.75 MB; pair with actor-anims-female)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'child-girl.glb (Female_Child_01) from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['human', 'child', 'kid', 'girl', 'young', 'rigged', 'actor', 'morphs', 'arkit', 'glb']
  },
  {
    id: 'actor-anims-female',
    path: 'anims-female.glb',
    source: 'salt-actors',
    category: 'actor',
    format: 'glb',
    summary: '25 native Rocketbox mocap animation clips for female Bip01 actors (idle, breathe, walk, stroll, sit/stand, talk, listen, wave, phone, knock_door, work_table; ~1.32 MB)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'anims-female.glb from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['animation', 'mocap', 'clips', 'female', 'walk', 'idle', 'sit', 'talk', 'actor', 'glb']
  },
  {
    id: 'actor-anims-male',
    path: 'anims-male.glb',
    source: 'salt-actors',
    category: 'actor',
    format: 'glb',
    summary: '25 native Rocketbox mocap animation clips for male Bip01 actors (idle, breathe, walk, stroll, sit/stand, talk, listen, wave, phone, knock_door, work_table; ~1.46 MB)',
    license: 'MIT',
    attributionRequired: true,
    credit: 'anims-male.glb from Microsoft Rocketbox Avatar Library (MIT) via ch-bas/rocketbox-threejs (MIT).',
    tags: ['animation', 'mocap', 'clips', 'male', 'walk', 'idle', 'sit', 'talk', 'actor', 'glb']
  },
  {
    id: 'actor-tevy-hiker',
    path: 'tevy-woman-hiker.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'actor',
    format: 'glb',
    summary: 'Rigged outdoor woman (jacket, boots, daypack), 55 joints incl. eye_L/eye_R/jaw + 4 built-in clips (idle, look_around, walk, wave), KTX2+meshopt (~1.53 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'tevy-woman-hiker.glb from Tevy.dev (https://tevy.dev/models/hiker, CC0 1.0 Universal).',
    tags: ['human', 'woman', 'outdoor', 'jacket', 'hiker', 'animated', 'rigged', 'actor', 'cc0', 'glb']
  },
  {
    id: 'actor-tevy-older-walker',
    path: 'tevy-older-walker.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'actor',
    format: 'glb',
    summary: 'Rigged older man (waxed jacket & cap), 55 joints incl. eye_L/eye_R/jaw + 4 built-in clips (idle, look_around, walk, wave), KTX2+meshopt (~1.50 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'tevy-older-walker.glb from Tevy.dev (https://tevy.dev/models/dog-walker, CC0 1.0 Universal).',
    tags: ['human', 'older', 'elderly', 'man', 'jacket', 'cap', 'animated', 'rigged', 'actor', 'cc0', 'glb']
  },
  {
    id: 'actor-tevy-casual-hoodie',
    path: 'tevy-casual-hoodie.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'actor',
    format: 'glb',
    summary: 'Rigged everyday casual young man (grey hoodie, jeans, trainers), 55 joints incl. eye_L/eye_R/jaw + 4 built-in clips (idle, look_around, walk, wave), KTX2+meshopt (~1.71 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'tevy-casual-hoodie.glb from Tevy.dev (https://tevy.dev/models/casual-walker, CC0 1.0 Universal).',
    tags: ['human', 'man', 'casual', 'hoodie', 'jeans', 'animated', 'rigged', 'actor', 'cc0', 'glb']
  },
  ...ROCKETBOX_ASSETS,

  // --- Marine Creatures (GLB) ---
  {
    id: 'fish-sea-bass',
    path: 'shoal/media/shoal/dicentrarchus-labrax.glb',
    category: 'creature',
    format: 'glb',
    summary: 'Photorealistic European sea bass GLB with embedded photographic textures (~144 KB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'dicentrarchus-labrax.glb adapted from CodePawl (@nachat_dayo) world-fish-glb (CC0 1.0 Universal).',
    tags: ['fish', 'marine', 'ocean', 'aquarium', 'underwater', 'glb']
  },
  {
    id: 'fish-red-seabream',
    path: 'shoal/media/shoal/pagrus-major.glb',
    category: 'creature',
    format: 'glb',
    summary: 'Photorealistic red seabream GLB with embedded photographic textures (~221 KB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'pagrus-major.glb adapted from CodePawl (@nachat_dayo) world-fish-glb (CC0 1.0 Universal).',
    tags: ['fish', 'marine', 'ocean', 'aquarium', 'underwater', 'glb']
  },
  {
    id: 'fish-gilthead-bream',
    path: 'shoal/media/shoal/sparus-aurata.glb',
    category: 'creature',
    format: 'glb',
    summary: 'Photorealistic gilthead bream GLB with embedded photographic textures (~131 KB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'sparus-aurata.glb adapted from CodePawl (@nachat_dayo) world-fish-glb (CC0 1.0 Universal).',
    tags: ['fish', 'marine', 'ocean', 'aquarium', 'underwater', 'glb']
  },
  {
    id: 'animal-red-fox',
    path: 'animals/red-fox.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated red fox GLB (Tevy.dev PBR, ~1.41 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'red-fox.glb from Tevy.dev (https://tevy.dev/models/red-fox, CC0 1.0 Universal).',
    tags: ['animal', 'fox', 'wildlife', 'forest', 'mammal', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-roe-deer',
    path: 'animals/roe-deer.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated roe deer GLB (Tevy.dev PBR, ~1.16 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'roe-deer.glb from Tevy.dev (https://tevy.dev/models/roe-deer, CC0 1.0 Universal).',
    tags: ['animal', 'deer', 'wildlife', 'forest', 'mammal', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-hooded-crow',
    path: 'animals/hooded-crow.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated hooded crow GLB with idle/fly/peck clips (Tevy.dev PBR, ~0.56 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'hooded-crow.glb from Tevy.dev (https://tevy.dev/models/hooded-crow, CC0 1.0 Universal).',
    tags: ['animal', 'bird', 'crow', 'raven', 'fly', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-mountain-hare',
    path: 'animals/mountain-hare.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated mountain hare GLB with idle/hop clips (Tevy.dev PBR, ~0.53 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'mountain-hare.glb from Tevy.dev (https://tevy.dev/models/mountain-hare, CC0 1.0 Universal).',
    tags: ['animal', 'hare', 'rabbit', 'wildlife', 'winter', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-sea-turtle',
    path: 'animals/sea-turtle.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated sea turtle GLB (Tevy.dev PBR, ~1.41 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'sea-turtle.glb from Tevy.dev (https://tevy.dev/models/sea-turtle, CC0 1.0 Universal).',
    tags: ['animal', 'turtle', 'marine', 'ocean', 'swim', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-bat',
    path: 'animals/bat.glb',
    source: 'salt-actors',
    ktx: true,
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated bat GLB with fly/hang clips (Tevy.dev PBR, ~0.44 MB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'bat.glb from Tevy.dev (https://tevy.dev/models/bat, CC0 1.0 Universal).',
    tags: ['animal', 'bat', 'night', 'cave', 'fly', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-corgi',
    path: 'animals/gobkit-corgi.glb',
    source: 'salt-actors',
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated corgi dog GLB (Gobkit stylized, ~104 KB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'gobkit-corgi.glb from Gobkit Free CC0 Library (https://gobkit.com, CC0 1.0 Universal).',
    tags: ['animal', 'dog', 'corgi', 'pet', 'companion', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-eagle',
    path: 'animals/gobkit-eagle.glb',
    source: 'salt-actors',
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated eagle bird GLB (Gobkit stylized, ~88 KB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'gobkit-eagle.glb from Gobkit Free CC0 Library (https://gobkit.com, CC0 1.0 Universal).',
    tags: ['animal', 'bird', 'eagle', 'fly', 'sky', 'rigged', 'animated', 'cc0', 'glb']
  },
  {
    id: 'animal-barn-owl',
    path: 'animals/gobkit-barnowl.glb',
    source: 'salt-actors',
    category: 'creature',
    format: 'glb',
    summary: 'Rigged animated barn owl bird GLB (Gobkit stylized, ~90 KB)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'gobkit-barnowl.glb from Gobkit Free CC0 Library (https://gobkit.com, CC0 1.0 Universal).',
    tags: ['animal', 'bird', 'owl', 'night', 'fly', 'rigged', 'animated', 'cc0', 'glb']
  },

  // --- Close-Up Portrait Head & Skin Maps ---
  {
    id: 'portrait-face',
    path: 'portrait/face.bin',
    category: 'portrait',
    format: 'bin',
    summary: 'Packed close-up human portrait head geometry with facial morphs and baked occlusion (pair with portrait/face.json)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Portrait head derived from VitruvianGodot (Alex Coulombe Presents / Vitruvian by Sean Buckley & Olaf Delgado-Friedrichs, CC0 1.0).',
    tags: ['head', 'face', 'portrait', 'closeup', 'morphs', 'human']
  },
  {
    id: 'portrait-skin',
    path: 'portrait/skin.webp',
    category: 'portrait',
    format: 'webp',
    summary: 'Photorealistic human skin albedo map for close-up portraits',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Derived from VitruvianGodot portrait maps (CC0 1.0 Universal).',
    tags: ['skin', 'portrait', 'face', 'texture', 'albedo']
  },
  {
    id: 'portrait-dermis-1k',
    path: 'portrait/dermis1024.webp',
    category: 'portrait',
    format: 'webp',
    summary: '1024px high-resolution skin dermis / pore detail map',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Derived from VitruvianGodot portrait maps (CC0 1.0 Universal).',
    tags: ['skin', 'pores', 'dermis', 'portrait', 'texture']
  },
  {
    id: 'portrait-dermis-512',
    path: 'portrait/dermis512.webp',
    category: 'portrait',
    format: 'webp',
    summary: '512px lightweight skin dermis / pore detail map',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Derived from VitruvianGodot portrait maps (CC0 1.0 Universal).',
    tags: ['skin', 'pores', 'dermis', 'portrait', 'texture']
  },
  {
    id: 'portrait-iris',
    path: 'portrait/iris.webp',
    category: 'portrait',
    format: 'webp',
    summary: 'Human eye iris texture map',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Derived from VitruvianGodot portrait maps (CC0 1.0 Universal).',
    tags: ['eye', 'iris', 'portrait', 'face', 'texture']
  },
  {
    id: 'portrait-sclera',
    path: 'portrait/white.webp',
    category: 'portrait',
    format: 'webp',
    summary: 'Human eye sclera texture map',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Derived from VitruvianGodot / J Hill sclera map (CC0 1.0 Universal).',
    tags: ['eye', 'sclera', 'portrait', 'face', 'texture']
  },
  {
    id: 'portrait-mouth',
    path: 'portrait/mouth.webp',
    category: 'portrait',
    format: 'webp',
    summary: 'Human mouth interior & lips texture map',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Derived from VitruvianGodot portrait maps (CC0 1.0 Universal).',
    tags: ['mouth', 'lips', 'portrait', 'face', 'texture']
  },

  // --- Architecture & 3D Scans ---
  {
    id: 'brandenburg-gate-near',
    path: 'cosmos/gate/brandenburg-gate-near.glb',
    category: 'architecture',
    format: 'glb',
    summary: 'Near-LOD Brandenburg Gate monument GLB (~326 KB)',
    license: 'CC BY 4.0',
    attributionRequired: true,
    credit: '"Brandenburg Gate"  2026 Codriver / 9570-6198 Quebec inc. & contributors (https://3d-assets.codriver.io/, CC BY 4.0); geodata  OpenStreetMap contributors (ODbL 1.0).',
    tags: ['architecture', 'monument', 'berlin', 'gate', 'columns', 'glb']
  },
  {
    id: 'brandenburg-gate-far',
    path: 'cosmos/gate/brandenburg-gate-far.glb',
    category: 'architecture',
    format: 'glb',
    summary: 'Far-LOD Brandenburg Gate monument GLB (~99 KB)',
    license: 'CC BY 4.0',
    attributionRequired: true,
    credit: '"Brandenburg Gate"  2026 Codriver / 9570-6198 Quebec inc. & contributors (https://3d-assets.codriver.io/, CC BY 4.0); geodata  OpenStreetMap contributors (ODbL 1.0).',
    tags: ['architecture', 'monument', 'berlin', 'gate', 'lod', 'glb']
  },
  {
    id: 'scan-bust',
    path: 'scan/bust.bin',
    category: 'scan',
    format: 'bin',
    summary: 'Photogrammetric human bust 3D scan (pair with scan/bust.webp)',
    license: 'CC BY 4.0',
    attributionRequired: true,
    credit: 'Derived from HSRD-100 (HSR0040-Body-004) by Digital Reality Lab (https://www.digitalrealitylab.com/3d-human-datasets/), licensed under CC BY 4.0 (cropped to bust, simplified and reprojected).',
    tags: ['scan', 'bust', 'statue', 'human', 'photogrammetry']
  },

  // --- Space, Planets & Starfield Maps ---
  {
    id: 'space-earth-day',
    path: 'cosmos/space/earth-day.webp',
    category: 'space',
    format: 'webp',
    summary: 'High-res Earth daytime color map (also available in 2K as earth-day-2k.webp)',
    license: 'Public Domain (NASA)',
    attributionRequired: true,
    credit: 'NASA Earth Observatory, Blue Marble Next Generation (Aug 2004, Reto Stockli, NASA GSFC). Credit NASA as source; no agency endorsement implied.',
    tags: ['earth', 'planet', 'space', 'orbital', 'globe', 'texture']
  },
  {
    id: 'space-earth-night',
    path: 'cosmos/space/earth-night.webp',
    category: 'space',
    format: 'webp',
    summary: 'Earth city lights at night grayscale map',
    license: 'Public Domain (NASA)',
    attributionRequired: true,
    credit: 'NASA Earth Observatory, Black Marble 2016 (Joshua Stevens / Miguel Roman, NASA GSFC). Credit NASA as source; no agency endorsement implied.',
    tags: ['earth', 'night', 'city-lights', 'space', 'planet', 'texture']
  },
  {
    id: 'space-earth-clouds',
    path: 'cosmos/space/earth-clouds.webp',
    category: 'space',
    format: 'webp',
    summary: 'Earth global cloud opacity map',
    license: 'Public Domain (NASA)',
    attributionRequired: true,
    credit: 'NASA Earth Observatory, The Blue Marble 2002 cloud layer (Reto Stockli & Robert Simmon). Credit NASA as source.',
    tags: ['earth', 'clouds', 'atmosphere', 'space', 'texture']
  },
  {
    id: 'space-earth-surface',
    path: 'cosmos/space/earth-surface.webp',
    category: 'space',
    format: 'webp',
    summary: 'Packed RGB Earth map (R=night lights, G=water mask, B=elevation; 2K variant earth-surface-2k.webp)',
    license: 'Public Domain (NASA / NOAA / Natural Earth)',
    attributionRequired: true,
    credit: 'Packed from NASA Black Marble 2016, Natural Earth 1:10m land/lakes, and NOAA NCEI ETOPO1 (public domain; credit NASA as source).',
    tags: ['earth', 'packed', 'water', 'height', 'space', 'planet']
  },
  {
    id: 'space-moon',
    path: 'cosmos/space/moon.webp',
    category: 'space',
    format: 'webp',
    summary: '2K Lunar Reconnaissance Orbiter Moon albedo map (pair with moon-height.webp)',
    license: 'Public Domain (NASA SVS)',
    attributionRequired: true,
    credit: 'NASA Goddard Scientific Visualization Studio, CGI Moon Kit #4720 (Ernie Wright / LROC WAC, NASA & ASU). Credit NASA as source.',
    tags: ['moon', 'lunar', 'space', 'planet', 'texture']
  },
  {
    id: 'space-moon-height',
    path: 'cosmos/space/moon-height.webp',
    category: 'space',
    format: 'webp',
    summary: 'LOLA Lunar elevation heightmap',
    license: 'Public Domain (NASA SVS)',
    attributionRequired: true,
    credit: 'NASA Goddard Scientific Visualization Studio, CGI Moon Kit #4720 (LOLA team, NASA GSFC). Credit NASA as source.',
    tags: ['moon', 'lunar', 'height', 'displacement', 'space']
  },
  {
    id: 'space-sun',
    path: 'cosmos/space/sun.webp',
    category: 'space',
    format: 'webp',
    summary: 'Solar EUV composite texture map',
    license: 'Public Domain (NASA SVS)',
    attributionRequired: true,
    credit: 'NASA Goddard Scientific Visualization Studio #3851 (Tom Bridgman, STEREO/SDO). Credit NASA as source.',
    tags: ['sun', 'solar', 'star', 'space', 'texture']
  },
  {
    id: 'space-jupiter',
    path: 'cosmos/space/jupiter.webp',
    category: 'space',
    format: 'webp',
    summary: '2K Cassini cylindrical map of Jupiter',
    license: 'Public Domain (NASA/JPL)',
    attributionRequired: true,
    credit: 'Cassini Jupiter PIA07782  NASA/JPL/Space Science Institute.',
    tags: ['jupiter', 'planet', 'gas-giant', 'space', 'texture']
  },
  {
    id: 'space-galaxy',
    path: 'cosmos/space/galaxy.webp',
    category: 'space',
    format: 'webp',
    summary: '4K Deep Star Maps 2020 Milky Way starfield equirectangular map (2K variant galaxy-2k.webp)',
    license: 'Public Domain (NASA SVS)',
    attributionRequired: true,
    credit: 'NASA Goddard Scientific Visualization Studio, Deep Star Maps 2020 #4851 (Ernie Wright / Hipparcos-2, Tycho-2, Gaia DR2). Credit NASA as source.',
    tags: ['galaxy', 'stars', 'milky-way', 'skybox', 'space', 'night']
  },

  // --- Panoramas, Terrain & Stone Textures ---
  {
    id: 'panorama-winter-ridge',
    path: 'winter/ridge.webp',
    category: 'panorama',
    format: 'webp',
    summary: '3K snowy alpine hillside tone-mapped panorama (1.5K variant winter/ridge-small.webp)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Snowy Hillside by Andreas Mischok, Poly Haven (CC0 1.0 Universal).',
    tags: ['snow', 'winter', 'mountain', 'panorama', 'sky', 'backdrop']
  },
  {
    id: 'panorama-foley-hall',
    path: 'foley/foley-hall.jpg',
    category: 'panorama',
    format: 'jpg',
    summary: '1920x1080 perspective interior photograph of historic church organ gallery',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Graaff Reinet Groote Kerk by Dario Barresi, Poly Haven (CC0 1.0 Universal).',
    tags: ['church', 'hall', 'interior', 'acoustics', 'backdrop']
  },
  {
    id: 'terrain-north-fjord',
    path: 'portal/north/range.bin',
    category: 'terrain',
    format: 'bin',
    summary: 'Norwegian Lofoten fjord terrain relief mesh + ridge/relief textures (portal/north/ridge.webp, relief.webp)',
    license: 'CC BY 4.0',
    attributionRequired: true,
    credit: 'Terrain adapted from  Kartverket Norwegian Digital Terrain Model (Lofoten, CC BY 4.0); rock/snow detail from ambientCG Rock045 & Snow014 (CC0 1.0).',
    tags: ['fjord', 'mountain', 'terrain', 'norway', 'snow', 'cliff']
  },
  {
    id: 'texture-sandstone-blocks',
    path: 'cosmos/gate/sandstone_blocks_04-color.jpg',
    category: 'texture',
    format: 'jpg',
    summary: 'Light sandstone block wall color map (Poly Haven)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Sandstone Blocks 04 by Rob Tuytel, Poly Haven (CC0 1.0 Universal).',
    tags: ['stone', 'sandstone', 'wall', 'masonry', 'texture']
  },
  {
    id: 'texture-paving-stones',
    path: 'cosmos/gate/acg_pavingstones151-color.webp',
    category: 'texture',
    format: 'webp',
    summary: 'Fan-pattern plaza cobblestone paving texture (ambientCG)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'PavingStones151 by ambientCG (CC0 1.0 Universal).',
    tags: ['cobblestone', 'paving', 'plaza', 'street', 'stone', 'texture']
  },
  {
    id: 'texture-granite-tile',
    path: 'cosmos/gate/granite_tile_03-color.webp',
    category: 'texture',
    format: 'webp',
    summary: 'Fine speckled granite floor tile texture (Poly Haven)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Granite Tile 03 by Charlotte Baglioni, Poly Haven (CC0 1.0 Universal).',
    tags: ['granite', 'tile', 'floor', 'stone', 'texture']
  },
  {
    id: 'texture-granite-counter',
    path: 'cosmos/gate/acg_granite001a-color.webp',
    category: 'texture',
    format: 'webp',
    summary: 'Beige granite surface color map (ambientCG)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Granite001A by ambientCG (CC0 1.0 Universal).',
    tags: ['granite', 'stone', 'beige', 'surface', 'texture']
  },
  {
    id: 'texture-tree-canopy-impostor',
    path: 'cosmos/gate/canopy.webp',
    category: 'texture',
    format: 'webp',
    summary: 'Orthographic Norway spruce & European beech canopy impostor sheet',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Orthographic impostors rasterized from Tevy Norway Spruce & European Beech (CC0 1.0 Universal).',
    tags: ['tree', 'canopy', 'spruce', 'beech', 'impostor', 'foliage']
  },
  {
    id: 'texture-limestone',
    path: 'limestone.webp',
    category: 'texture',
    format: 'webp',
    summary: 'General-purpose limestone surface texture',
    license: 'Salt Engine bundled media',
    attributionRequired: false,
    credit: 'Salt Engine bundled scene media (see salt-media/scenes/NOTICE.txt).',
    tags: ['limestone', 'stone', 'rock', 'texture']
  },
  {
    id: 'texture-horizon',
    path: 'horizon.webp',
    category: 'texture',
    format: 'webp',
    summary: 'Distant horizon backdrop strip',
    license: 'Salt Engine bundled media',
    attributionRequired: false,
    credit: 'Salt Engine bundled scene media (see salt-media/scenes/NOTICE.txt).',
    tags: ['horizon', 'backdrop', 'sky', 'distance']
  },
  {
    id: 'texture-film-grain',
    path: 'grain.png',
    category: 'texture',
    format: 'png',
    summary: 'Tileable neutral grain / micro-noise overlay texture',
    license: 'Salt Engine bundled media',
    attributionRequired: false,
    credit: 'Salt Engine bundled scene media (see salt-media/scenes/NOTICE.txt).',
    tags: ['grain', 'noise', 'film', 'overlay']
  },

  // --- Baked Lightmaps & Pre-baked Scene Data ---
  {
    id: 'lightmap-bath',
    path: 'pool/bath.lm.bin',
    category: 'lightmap',
    format: 'bin',
    summary: 'Pre-baked directional lightmap for bathhouse scene (pair with pool/bath.bin)',
    license: 'Salt Engine bundled media',
    attributionRequired: false,
    credit: 'Salt Engine bundled scene media (see salt-media/scenes/NOTICE.txt).',
    tags: ['lightmap', 'bath', 'pool', 'interior', 'baked']
  },
  {
    id: 'lightmap-quay',
    path: 'quay/quay-light.bin',
    category: 'lightmap',
    format: 'bin',
    summary: 'Pre-baked directional lightmap for harbor quay scene',
    license: 'Salt Engine bundled media',
    attributionRequired: false,
    credit: 'Salt Engine bundled scene media (see salt-media/scenes/NOTICE.txt).',
    tags: ['lightmap', 'quay', 'harbor', 'baked']
  },
  {
    id: 'env-probes-sky',
    path: 'noon.bin',
    category: 'lightmap',
    format: 'bin',
    summary: 'Pre-baked sky SH/env probes (siblings: east.bin, west.bin, night.bin, studio.bin)',
    license: 'Salt Engine bundled media',
    attributionRequired: false,
    credit: 'Salt Engine bundled scene media (see salt-media/scenes/NOTICE.txt).',
    tags: ['probe', 'sky', 'lighting', 'noon', 'night', 'studio']
  },

  // --- Curated 2K CC0 Poly Haven Photoreal HDRIs (salt-media/hdri/) ---
  {
    id: 'hdri-photoreal-day',
    path: 'hdri/photoreal-day.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Kloofendal 48d Partly Cloudy 2K CC0 HDRI (photoreal-day scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Kloofendal 48d Partly Cloudy (Pure Sky) by Greg Zaal, Jarod Guest (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'day', 'sunny', 'sky', 'photoreal-day', 'outdoor']
  },
  {
    id: 'hdri-photoreal-golden',
    path: 'hdri/photoreal-golden.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Venice Sunset 2K CC0 HDRI (photoreal-golden scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Venice Sunset by Greg Zaal (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'golden', 'sunset', 'warm', 'photoreal-golden', 'outdoor']
  },
  {
    id: 'hdri-photoreal-overcast',
    path: 'hdri/photoreal-overcast.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Overcast Soil Pure Sky 2K CC0 HDRI (photoreal-overcast scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Overcast Soil (Pure Sky) by Jarod Guest, Sergej Majboroda (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'overcast', 'cloudy', 'soft', 'photoreal-overcast', 'outdoor']
  },
  {
    id: 'hdri-photoreal-rain',
    path: 'hdri/photoreal-rain.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Kloofendal Overcast Pure Sky 2K CC0 HDRI (photoreal-rain scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Kloofendal Overcast (Pure Sky) by Greg Zaal (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'rain', 'storm', 'wet', 'photoreal-rain', 'outdoor']
  },
  {
    id: 'hdri-photoreal-interior',
    path: 'hdri/photoreal-interior.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Lebombo 2K CC0 HDRI (photoreal-interior scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Lebombo by Greg Zaal (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'interior', 'window', 'room', 'photoreal-interior']
  },
  {
    id: 'hdri-photoreal-night',
    path: 'hdri/photoreal-night.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Dikhololo Night 2K CC0 HDRI (photoreal-night scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Dikhololo Night by Greg Zaal (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'night', 'moon', 'dark', 'photoreal-night']
  },
  {
    id: 'hdri-photoreal-studio',
    path: 'hdri/photoreal-studio.hdr',
    source: 'salt-media',
    category: 'hdri',
    format: 'hdr',
    summary: 'Studio Small 09 2K CC0 HDRI (photoreal-studio scenario IBL)',
    license: 'CC0-1.0',
    attributionRequired: false,
    credit: 'Studio Small 09 by Sergej Majboroda (Poly Haven, CC0-1.0).',
    tags: ['hdri', 'ibl', 'studio', 'portrait', 'atelier', 'photoreal-studio']
  }
]);

export function listSceneAssets(filter = {}) {
  const f = typeof filter === 'string' ? { query: filter } : (filter || {});
  const cat = f.category ? String(f.category).toLowerCase() : null;
  const fmt = f.format ? String(f.format).toLowerCase() : null;
  const gender = f.gender ? String(f.gender).toLowerCase() : null;
  const age = f.age ? String(f.age).toLowerCase() : null;
  const prof = f.profession ? String(f.profession).toLowerCase() : null;
  const tokens = f.query ? String(f.query).trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
  return SCENE_ASSETS.filter(item => {
    if (cat && item.category !== cat) return false;
    if (fmt && item.format !== fmt) return false;
    if (f.cc0Only && item.license !== 'CC0-1.0') return false;
    if (f.hasThumb && !item.thumb) return false;
    if (gender && item.gender !== gender) return false;
    if (age && item.age !== age) return false;
    if (prof && item.profession !== prof) return false;
    if (tokens.length) {
      const hay = `${item.id} ${item.path} ${item.category} ${item.summary} ${item.tags.join(' ')} ${item.license}`.toLowerCase();
      const words = new Set(hay.split(/[^a-z0-9]+/).filter(Boolean));
      if (!tokens.every(tok => (tok === 'male' || tok === 'man' || tok === 'boy' || tok === 'fire') ? words.has(tok) : hay.includes(tok))) return false;
    }
    return true;
  });
}

export function getSceneAsset(idOrPath) {
  if (!idOrPath) return null;
  const needle = String(idOrPath).replace(/^\/?media\/scenes\//, '').replace(/\\/g, '/');
  return SCENE_ASSETS.find(a => a.id === needle || a.path === needle) || null;
}

export function sceneAssetUrl(idOrPath, base = '/media/scenes') {
  const entry = getSceneAsset(idOrPath);
  if (entry?.category === 'hdri') {
    const cleanBase = String(base).replace(/\/+$/, '');
    const mediaRoot = cleanBase.endsWith('/scenes') ? cleanBase.slice(0, -7) : cleanBase;
    return `${mediaRoot}/${entry.path}`;
  }
  const rel = entry
    ? (entry.source === 'salt-actors' ? `actors/${entry.path}` : entry.path)
    : String(idOrPath).replace(/^\/+/, '');
  return `${String(base).replace(/\/+$/, '')}/${rel}`;
}

export function sceneAssetCredit(idOrPath) {
  const entry = getSceneAsset(idOrPath);
  if (!entry) return null;
  return entry.credit;
}

export function formatSceneAssetCredits(idsOrPaths = []) {
  const seen = new Set();
  const lines = [];
  for (const key of idsOrPaths) {
    const entry = getSceneAsset(key);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const req = entry.attributionRequired ? '[Attribution required]' : '[CC0 / bundled]';
    lines.push(`- ${entry.path} (${entry.license}) ${req}: ${entry.credit}`);
  }
  return lines.join('\n');
}
