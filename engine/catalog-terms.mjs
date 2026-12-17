// Bilingual German/English catalog query normalizer and asset kind classifier.

const KINDS = new Set(["model", "texture", "hdri", "music", "sound", "terrain", "effect"]);
const KIND_ALIAS = {
  audio: "sound", sfx: "sound", material: "texture", pbr: "texture",
  mesh: "model", prop: "model", vfx: "effect", fx: "effect",
  sky: "hdri", skybox: "hdri", landscape: "terrain", heightmap: "terrain",
};
const MAX_TOKENS = 5;
const UMLAUT = { \u00e4: "ae", \u00f6: "oe", \u00fc: "ue", \u00df: "ss" };
const SUFFIXES = ["es", "em", "en", "er", "e"];
const FUGEN = ["", "s", "es", "n", "en", "er"];

const FILLER = new Set((
  "the a an in on at of for to from with without by over under into onto near around through " +
  "across above below between and or but very some many like as about this that these those is " +
  "are be find search need want free file download " +
  "der die das den dem des ein eine einem einen einer eines im am an auf aus bei beim mit von " +
  "vom zu zum zur fuer ueber unter vor hinter neben zwischen durch ohne um und oder aber sehr " +
  "viel viele etwas einige wie als nach bis seit waehrend auch noch nur bitte suche datei"
).split(" "));

const TYPE_WORDS = new Set((
  "model models mesh meshes 3d object objects prop props asset assets " +
  "texture textures material materials pbr map maps " +
  "hdri hdr skybox skydome envmap " +
  "music track song bgm " +
  "sound sounds sfx audio noise " +
  "effect effects vfx fx " +
  "terrain terrains heightmap"
).split(" "));

// Deterministic German-to-English game environment dictionary (ASCII-normalized keys).
const DE = {
  __proto__:null,
  flugzeug:"airplane",passagierflugzeug:"airliner",propellerflugzeug:"propeller airplane",
  leise:"soft", langsam:"slow", leises:"soft",raumschiff:"spaceship",satellit:"satellite",
  schatten:"shadow", wirbelsturm:"tornado",pult:"desk",
  dachziegel:"roof tile",meeresbrandung:"surf",gesang:"singing",
  // Catalog type words
  modell: "model", textur: "texture", geraeusch: "sound", klang: "sound",
  effekt: "effect", soundeffekt: "sound effect", musik: "music",
  gelaende: "terrain", hoehenkarte: "heightmap",
  // Sky, weather, atmosphere, VFX
  regen: "rain", sturm: "storm", donner: "thunder", blitz: "lightning",
  wolke: "cloud", wolken: "clouds", himmel: "sky", wolkenhimmel: "cloudy sky",
  sonne: "sun", mond: "moon", sterne: "stars", sternenhimmel: "starry sky",
  nacht: "night", morgen: "morning", abend: "evening", daemmerung: "twilight",
  sonnenuntergang: "sunset", sonnenaufgang: "sunrise", bewoelkt: "overcast",
  sonnig: "sunny", stuermisch: "stormy", neblig: "foggy",
  nebel: "fog", rauch: "smoke", dampf: "steam", feuer: "fire", flamme: "flame",
  funke: "spark", funken: "sparks", feuerfunken: "fire sparks", glut: "embers",
  staub: "dust", asche: "ash", schnee: "snow", schneefall: "snowfall",
  eis: "ice", lagerfeuer: "campfire", magie: "magic",
  // Surfaces and materials
  kopfsteinpflaster: "cobblestone", pflasterstein: "cobblestone", pflaster: "pavement",
  holz: "wood", hoelzern: "wooden", stein: "stone", ziegel: "brick", backstein: "brick",
  beton: "concrete", putz: "plaster", marmor: "marble", fliese: "tile", fliesen: "tiles",
  kies: "gravel", schotter: "gravel", erde: "dirt", schlamm: "mud", matsch: "mud",
  glas: "glass", metall: "metal", eisen: "iron", kupfer: "copper", messing: "brass",
  stahl: "steel", blech: "tin", rost: "rust", rostig: "rusted", leder: "leather",
  stoff: "fabric", teppich: "carpet", rinde: "bark", moos: "moss", moosig: "mossy",
  gras: "grass", laub: "foliage", boden: "floor", mauer: "wall", waende: "walls",
  steinwand: "stone wall", holzwand: "wood wall", ziegelwand: "brick wall",
  betonwand: "concrete wall", dach: "roof", blechdach: "tin roof", fensterglas: "window glass",
  // Nature and terrain
  wald: "forest", waelder: "forest", baum: "tree", baeume: "trees", busch: "bush",
  berg: "mountain", berge: "mountains", gebirge: "mountains", tal: "valley",
  schlucht: "canyon", klippe: "cliff", huegel: "hill", wueste: "desert",
  duene: "dune", duenen: "dunes", insel: "island", vulkan: "volcano",
  wiese: "meadow", sumpf: "swamp", kueste: "coast", sandstrand: "sand beach",
  landschaft: "landscape", wasser: "water", welle: "wave", wellen: "waves",
  meer: "ocean", fluss: "river", bach: "stream", see: "lake", wasserfall: "waterfall",
  felsen: "rock", fels: "rock", hoehle: "cave", regenwald: "rainforest", weg: "path",
  // Architecture, furniture, props, vehicles
  sessel: "armchair", stuhl: "chair", tisch: "table", schrank: "cabinet",
  bett: "bed", regal: "shelf", parkbank: "park bench", sitzbank: "bench",
  lampe: "lamp", laterne: "lantern", strassenlaterne: "streetlight", kerze: "candle",
  fenster: "window", tuer: "door", tor: "gate", treppe: "stairs", bruecke: "bridge",
  haus: "house", haeuser: "houses", kirche: "church", burg: "castle", turm: "tower",
  ruine: "ruins", zaun: "fence", saeule: "pillar", statue: "statue", brunnen: "fountain",
  fass: "barrel", kiste: "crate", flasche: "bottle", buch: "book", buecher: "books",
  stadt: "city", strasse: "street", auto: "car", zug: "train", boot: "boat",
  schiff: "ship", motor: "engine",
  // Audio and music
  spieluhr: "music box", melodie: "melody", orchester: "orchestra", chor: "choir",
  klavier: "piano", geige: "violin", gitarre: "guitar", floete: "flute",
  trommel: "drums", glocke: "bell", glocken: "bells", lied: "song",
  hintergrundmusik: "ambient music", klanglandschaft: "soundscape",
  moewe: "seagull", moewen: "seagulls", schrei: "cry", schreie: "cries",
  moewenschreie: "seagull cries", vogel: "bird", voegel: "birds",
  vogelgezwitscher: "bird chirping", meeresrauschen: "ocean waves",
  donnergrollen: "thunder rumble", windgeraeusch: "wind sound",
  schritte: "footsteps", stimme: "voice", stimmen: "voices", menge: "crowd",
  verkehr: "traffic", sirene: "siren",
  // Frequent descriptors
  nass: "wet", feucht: "damp", trocken: "dry", dunkel: "dark", dunkl: "dark",
  alt: "old", alte: "old", altes: "old", alten: "old", neu: "new",
  grosse: "large", grosses: "large", grossen: "large", klein: "small",
  gruen: "green", rot: "red", blau: "blue", weiss: "white", schwarz: "black",
  braun: "brown", grau: "gray", gelb: "yellow", kaputt: "broken",
  zerbrochen: "broken", verwittert: "weathered", verschneit: "snowy",
  vereist: "icy", ruhig: "calm", laut: "loud", mittelalterlich: "medieval", antik: "antique",
};

const CUES = [
  ["hdri", 5, "hdri hdr skybox skydome ibl equirectangular panorama envmap"],
  ["hdri", 4, "sky starry nightsky"],
  ["hdri", 3, "cloudy clouds overcast sunset sunrise twilight dusk dawn daylight sunlight horizon moonlight"],
  ["music", 5, "music soundtrack bgm score song melody symphony ost lullaby orchestra orchestral choir jazz synthwave classical"],
  ["music", 3, "piano violin cello guitar flute harp organ trumpet drums synth acoustic waltz theme"],
  ["sound", 5, "sound sounds sfx audio foley ambience ambient soundscape noise hum rumble roar howl murmur footsteps siren alarm thunder creak crackle rustle chirping cries calls screech buzz whoosh gunshot applause crowd traffic bell bells chime"],
  ["sound", 4, "wind rain storm"],
  ["sound", 3, "waves ocean engine motor seagull seagulls bird birds crickets stream brook ticking voice voices horn whistle"],
  ["effect", 5, "effect effects vfx fx particle particles shader emitter decal"],
  ["effect", 4, "sparks spark embers smoke fog mist haze steam vapor flames flame explosion lightning"],
  ["effect", 3, "fire blaze dust ash snowfall splash spray ripple beam laser glow aura flare muzzle magic portal shockwave campfire"],
  ["terrain", 5, "terrain terrains heightmap landscape topography biome elevation relief"],
  ["terrain", 3, "mountain mountains valley canyon gorge cliff cliffs hill hills desert dune dunes island volcano crater ridge plateau glacier tundra meadow swamp marsh coast beach alpine highlands rainforest"],
  ["terrain", 1, "forest jungle woods lake river cave waterfall"],
  ["texture", 5, "texture textures material materials pbr albedo normal roughness metallic displacement bump tileable surface trimsheet"],
  ["texture", 3, "cobblestone pavement asphalt concrete stone brick bricks plaster stucco tile tiles marble granite slate sandstone gravel pebbles bark fabric cloth velvet wool carpet leather metal steel iron copper brass chrome tin glass plastic rubber ceramic wood wooden planks parquet mud dirt soil sand moss mossy foliage rust rusted rusty weathered cracked wet damp scratched painted polished brushed corrugated wall walls floor ground"],
  ["model", 5, "model models mesh meshes 3d prop props asset assets object objects prefab character furniture vehicle building weapon"],
  ["model", 4, "armchair chair sofa couch table desk bed cabinet wardrobe shelf bench stool lamp lantern chandelier streetlight barrel crate box chest vase pot bottle cup plate statue fountain pillar column arch bridge house houses cabin church castle tower ruins fence gate door stairs ladder car truck bus train boat ship bicycle airplane tree trees bush rock boulder stump sign sword shield axe helmet armor book books candle mirror"],
  ["model", 2, "window roof"],
].map(([k, w, s]) => [k, w, new Set(s.split(" "))]);

function norm(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[\u00e4\u00f6\u00fc\u00df]/g, (c) => UMLAUT[c])
    .replace(/[^a-z0-9-]+/g, " ")
    .replace(/-{2,}/g, " ")
    .replace(/(^|\s)-+|-+(?=\s|$)/g, "$1")
    .trim();
}

function stemDe(w) {
  if (w.length < 5) return null;
  for (const s of SUFFIXES) {
    if (w.endsWith(s) && w.length - s.length >= 4) {
      const hit = DE[w.slice(0, -s.length)];
      if (hit) return hit;
    }
  }
  return null;
}

function lookupDe(w) {
  if (DE[w]) return DE[w];
  const stemmed = stemDe(w);
  if (stemmed) return stemmed;
  if (w.length < 7) return null;
  for (let i = 3; i <= w.length - 3; i++) {
    const a = DE[w.slice(0, i)];
    if (!a) continue;
    for (const f of FUGEN) {
      if (f && !w.startsWith(f, i)) continue;
      const rest = w.slice(i + f.length);
      if (rest.length < 3) continue;
      const b = DE[rest] || stemDe(rest);
      if (b) return `${a} ${b}`;
    }
  }
  return null;
}

function translateWord(word) {
  const hit = lookupDe(word);
  if (hit) return hit.split(" ");
  if (word.includes("-")) {
    const parts = word.split("-").filter(Boolean);
    const mapped = parts.map((p) => (FILLER.has(p) ? "" : lookupDe(p)));
    if (mapped.some(Boolean)) {
      return parts.flatMap((p, i) => (mapped[i] === "" ? [] : (mapped[i] || p).split(" ")));
    }
  }
  return [word];
}

function classify(tokens) {
  const scores = { model: 0, texture: 0, hdri: 0, music: 0, sound: 0, terrain: 0, effect: 0 };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if ((t === "effect" || t === "effects") && tokens[i - 1] === "sound") {
      scores.sound += 5;
      continue;
    }
    for (const [k, w, set] of CUES) {
      if (set.has(t)) scores[k] += w;
    }
  }
  let best = "model";
  let top = 0;
  for (const k of KINDS) {
    if (scores[k] > top) {
      top = scores[k];
      best = k;
    }
  }
  return best;
}

export function catalogTerms(query, kind = "auto") {
  const expanded = [];
  for (const raw of norm(query).split(" ").filter(Boolean)) {
    if (FILLER.has(raw)) continue;
    for (const part of translateWord(raw)) {
      if (part && !FILLER.has(part)) expanded.push(part);
    }
  }

  const req = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  const resolved = KINDS.has(req)
    ? req
    : req && req !== "auto" && Object.hasOwn(KIND_ALIAS,req)
      ? KIND_ALIAS[req]
      : classify(expanded);

  const kept = expanded.filter((t, i) => !TYPE_WORDS.has(t) || (t === "music" && expanded[i + 1] === "box"));
  const tokens = [];
  const seen = new Set();
  for (const t of kept.length ? kept : expanded) {
    if (!seen.has(t)) {
      seen.add(t);
      tokens.push(t);
      if (tokens.length === MAX_TOKENS) break;
    }
  }

  return { query: tokens.join(" "), kind: resolved, tokens };
}
