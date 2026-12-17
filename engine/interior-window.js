import { Color, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, Vector2, Vector4 } from 'three';
import { hookMaterial } from './material-hooks.js';

// Interior mapping: flat window glass that shows a furnished room behind it, with parallax and
// without geometry. A ray through each window cell is intersected with a virtual box room
// (after van Dongen 2008, "Interior Mapping"; the material-hook packaging takes ideas from
// three-fenestra, MIT, no code copied). The tangent frame comes from screen derivatives
// (cotangent frame after Schueler 2013), so any UV-mapped mesh works without tangents.
// The glass stays a MeshStandardMaterial: environment reflections, Fresnel and lights are Three's own.
// Rooms, lamps, curtains, blinds and furniture are procedural; 0 texture units unless an atlas is given.

const PARS = `
uniform vec4 saltWinRooms;      // columns, rows, depth (cell widths), seed
uniform vec4 saltWinLight;      // lights-on share, warmth, night, lamp brightness
uniform vec4 saltWinDecor;      // curtain share, blind share, furniture share, daylight
uniform vec4 saltWinShape;      // panes x, panes y, frame width, mullion width (cell units)
uniform vec3 saltWinFrameColor;
varying vec2 vSaltWinUV;
#ifdef SALT_WIN_ATLAS
uniform sampler2D saltWinAtlas;
uniform vec2 saltWinAtlasGrid;
#endif
const vec3 SALT_WIN_WALLS[6] = vec3[6](vec3(0.78, 0.74, 0.66), vec3(0.62, 0.69, 0.74), vec3(0.74, 0.60, 0.52),
  vec3(0.60, 0.66, 0.55), vec3(0.86, 0.85, 0.82), vec3(0.70, 0.55, 0.60));
const vec3 SALT_WIN_FLOORS[4] = vec3[4](vec3(0.42, 0.28, 0.18), vec3(0.55, 0.42, 0.30), vec3(0.30, 0.30, 0.32), vec3(0.60, 0.55, 0.48));
const vec3 SALT_WIN_CLOTH[4] = vec3[4](vec3(0.80, 0.76, 0.66), vec3(0.55, 0.20, 0.18), vec3(0.25, 0.32, 0.45), vec3(0.85, 0.82, 0.78));
// PCG integer hash, after Jarzynski and Olano 2020 (JCGT 9(3)).
uint saltWinPcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float saltWinRand(vec2 cell, uint salt) {
  uvec2 c = uvec2(ivec2(cell) + 65536);
  return float(saltWinPcg(c.x ^ saltWinPcg(c.y ^ saltWinPcg(salt + uint(saltWinRooms.w) * 64u)))) * (1.0 / 4294967296.0);
}
// Radiance seen through the glass of one room. local in [0,1]^2 across the cell (v up), dir.z > 0 into the room,
// x and y in cell units, z in cell widths. grad holds the screen derivatives of the cell coordinates.
vec3 saltWinRoom(vec2 local, vec3 dir, vec2 cell, vec4 grad) {
  float depth = saltWinRooms.z;
  float hShape = saltWinRand(cell, 8u);
  float on = saltWinRand(cell, 1u) < saltWinLight.x ? 1.0 : 0.0;
  float tint = clamp(saltWinLight.y + (saltWinRand(cell, 2u) - 0.5) * 0.5, 0.0, 1.0);
  vec3 lamp = mix(vec3(0.70, 0.84, 1.0), vec3(1.0, 0.70, 0.40), tint) * (on * saltWinLight.w);
  vec3 day = vec3(0.85, 0.92, 1.0) * (saltWinDecor.w * (1.0 - saltWinLight.z));
  vec3 o = vec3(local, 0.0);
  // Blinds right behind the glass, lowered to a random level.
  if (saltWinRand(cell, 6u) < saltWinDecor.y) {
    vec3 q = o + dir * (0.02 / dir.z);
    if (q.y > mix(0.3, 0.95, saltWinRand(cell, 9u)) && fract(q.y * 16.0) < 0.78) return vec3(0.75, 0.72, 0.66) * (day * 0.8 + lamp * 0.35);
  }
  // Curtains at both sides, lit from the front by day and from behind by the lamp.
  if (saltWinRand(cell, 5u) < saltWinDecor.x) {
    vec3 q = o + dir * (0.05 / dir.z);
    if (min(q.x, 1.0 - q.x) < mix(0.1, 0.32, saltWinRand(cell, 10u))) {
      vec3 cloth = SALT_WIN_CLOTH[int(saltWinRand(cell, 11u) * 3.999)];
      return cloth * (0.72 + 0.28 * sin(q.x * 70.0 + hShape * 6.0)) * (day * 0.7 + lamp * 0.45);
    }
  }
  // Exit point of the ray in the box [0,1] x [0,1] x [0,depth].
  float tx = (dir.x > 0.0 ? 1.0 - o.x : o.x) / max(abs(dir.x), 1e-5);
  float ty = (dir.y > 0.0 ? 1.0 - o.y : o.y) / max(abs(dir.y), 1e-5);
  float tz = depth / dir.z;
  float t = min(min(tx, ty), tz);
  vec3 p = o + dir * t;
  vec3 wall = SALT_WIN_WALLS[int(saltWinRand(cell, 3u) * 5.999)];
  vec3 albedo = wall * 0.92;
  if (t == ty) {
    albedo = dir.y < 0.0 ? SALT_WIN_FLOORS[int(saltWinRand(cell, 4u) * 3.999)] * (0.85 + 0.15 * step(0.5, fract(p.x * 7.0)))
      : vec3(0.82, 0.81, 0.78);
  } else if (t == tz) {
    albedo = wall;
#ifdef SALT_WIN_ATLAS
    float tiles = saltWinAtlasGrid.x * saltWinAtlasGrid.y;
    float index = min(floor(saltWinRand(cell, 14u) * tiles), tiles - 1.0);
    vec2 tile = vec2(mod(index, saltWinAtlasGrid.x), floor(index / saltWinAtlasGrid.x));
    albedo = textureGrad(saltWinAtlas, (tile + clamp(p.xy, 0.002, 0.998)) / saltWinAtlasGrid,
      grad.xy / saltWinAtlasGrid, grad.zw / saltWinAtlasGrid).rgb;
#else
    // A door or a picture on the back wall.
    bool door = hShape > 0.5;
    vec2 extent = door ? vec2(0.12, 0.31) : vec2(0.14, 0.09);
    vec2 center = vec2(mix(0.2, 0.8, fract(hShape * 7.0)), door ? 0.31 : 0.6);
    vec2 a = abs(p.xy - center) - extent;
    if (max(a.x, a.y) < 0.0) albedo = wall * (door ? 0.55 : 0.3);
#endif
  }
  // Darker corners: the middle of the three distances to the box planes is the distance to the nearest edge.
  vec3 m = min(p, vec3(1.0, 1.0, depth) - p);
  float mid = m.x + m.y + m.z - min(m.x, min(m.y, m.z)) - max(m.x, max(m.y, m.z));
  vec3 toLamp = vec3(0.5, 0.95, depth * 0.5) - p;
  vec3 color = albedo * mix(0.5, 1.0, smoothstep(0.0, 0.3, mid))
    * (lamp * (0.3 + 0.7 / (1.0 + 5.0 * dot(toLamp, toLamp))) + day / (1.0 + 1.5 * p.z));
  // One furniture silhouette standing in the room.
  float furniture = saltWinRand(cell, 7u);
  if (furniture < saltWinDecor.z) {
    float tf = depth * mix(0.35, 0.75, furniture / max(saltWinDecor.z, 1e-3)) / dir.z;
    if (tf < t) {
      vec3 q = o + dir * tf;
      float x0 = mix(0.1, 0.55, saltWinRand(cell, 12u)), kind = saltWinRand(cell, 13u), dx = q.x - x0;
      bool solid = kind < 0.4 ? dx > 0.0 && dx < 0.42 && (q.y < 0.2 || (q.y < 0.28 && (dx < 0.06 || dx > 0.36)))
        : kind < 0.7 ? dx > 0.0 && dx < 0.2 && q.y < 0.78
        : abs(dx) < 0.008 && q.y < 0.56;
      bool shade = kind >= 0.7 && q.y >= 0.55 && q.y < 0.66 && abs(dx) < 0.05 + (0.66 - q.y) * 0.3;
      if (shade) color = lamp * 1.5 + day * 0.4;
      else if (solid) color = vec3(0.10, 0.09, 0.085) * (lamp * 0.6 + day * 0.5) * (kind >= 0.4 && kind < 0.7 ? 0.8 + 0.4 * step(0.8, fract(q.y * 6.0)) : 1.0);
    }
  }
  return color;
}`;

const MAIN = `
float saltWinFrame = 0.0;
vec3 saltWinGlow = vec3(0.0);
{
  vec2 saltWC = vSaltWinUV * saltWinRooms.xy;
  vec2 saltWCell = floor(saltWC), saltWL = saltWC - saltWCell;
  vec4 saltWGrad = vec4(dFdx(saltWC), dFdy(saltWC));
  vec2 saltWAA = abs(saltWGrad.xy) + abs(saltWGrad.zw) + 1e-6;
  vec2 saltWEdge = min(saltWL, 1.0 - saltWL);
  float saltWFW = saltWinShape.z;
  float saltWOuter = 1.0 - smoothstep(saltWFW, saltWFW + saltWAA.x, saltWEdge.x) * smoothstep(saltWFW, saltWFW + saltWAA.y, saltWEdge.y);
  vec2 saltWPanes = max(saltWinShape.xy, 1.0);
  vec2 saltWLine = abs(fract(saltWL * saltWPanes + 0.5) - 0.5) / saltWPanes;
  float saltWMW = saltWinShape.w * 0.5;
  float saltWMull = max(saltWPanes.x > 1.0 ? 1.0 - smoothstep(saltWMW, saltWMW + saltWAA.x, saltWLine.x) : 0.0,
    saltWPanes.y > 1.0 ? 1.0 - smoothstep(saltWMW, saltWMW + saltWAA.y, saltWLine.y) : 0.0);
  saltWinFrame = max(saltWOuter, saltWMull);
  // Gradients of u and v on the surface: the cotangent frame, after Schueler 2013.
  vec3 saltWP = -vViewPosition;
  vec3 saltWD1 = dFdx(saltWP), saltWD2 = dFdy(saltWP);
  vec2 saltWU1 = dFdx(vSaltWinUV), saltWU2 = dFdy(vSaltWinUV);
  vec3 saltWN = normalize(cross(saltWD1, saltWD2));
  vec3 saltWC2 = cross(saltWD2, saltWN), saltWC1 = cross(saltWN, saltWD1);
  float saltWDet = dot(saltWD1, saltWC2);
  if (abs(saltWDet) > 1e-24) {
    vec3 saltWGU = (saltWC2 * saltWU1.x + saltWC1 * saltWU2.x) / saltWDet;
    vec3 saltWGV = (saltWC2 * saltWU1.y + saltWC1 * saltWU2.y) / saltWDet;
    vec3 saltWV = normalize(saltWP);
    float saltWCos = clamp(-dot(saltWN, saltWV), 0.0, 1.0);
    vec3 saltWDir = vec3(dot(saltWGU, saltWV) * saltWinRooms.x, dot(saltWGV, saltWV) * saltWinRooms.y,
      max(saltWCos * length(saltWGU) * saltWinRooms.x, 1e-4));
    float saltWF = 0.04 + 0.96 * pow(1.0 - saltWCos, 5.0);
    saltWinGlow = saltWinRoom(saltWL, saltWDir, saltWCell, saltWGrad) * ((1.0 - saltWF) * (1.0 - saltWinFrame));
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, saltWinFrameColor, saltWinFrame);
}`;

const KEYS = {
  lightsOn: ['saltWinLight', 'x'], warmth: ['saltWinLight', 'y'], night: ['saltWinLight', 'z'], brightness: ['saltWinLight', 'w'],
  curtains: ['saltWinDecor', 'x'], blinds: ['saltWinDecor', 'y'], furniture: ['saltWinDecor', 'z'], daylight: ['saltWinDecor', 'w'],
  depth: ['saltWinRooms', 'z'], seed: ['saltWinRooms', 'w'], frame: ['saltWinShape', 'z'], mullion: ['saltWinShape', 'w']
};
const UNIT = new Set(['lightsOn', 'warmth', 'night', 'curtains', 'blinds', 'furniture']);
const HANDLES = new WeakMap();

function check(name, value) {
  if (name === 'seed') {
    if (!Number.isInteger(value) || value < 0 || value > 65535) throw RangeError('seed must be an integer from 0 to 65535');
  } else if (!Number.isFinite(value) || value < 0 || (UNIT.has(name) && value > 1)) {
    throw RangeError(`${name} must be ${UNIT.has(name) ? 'from 0 to 1' : 'a finite number >= 0'}`);
  } else if (name === 'depth' && !(value > 0)) throw RangeError('depth must be positive');
  return value;
}

/**
 * Turn a MeshStandardMaterial or MeshPhysicalMaterial into window glass with procedural rooms behind it.
 * UV 0..1 is split into rooms[0] x rooms[1] windows (v up). All settings are live uniforms; an atlas
 * texture (tiles of back-wall pictures, atlasGrid [columns, rows]) costs 1 texture unit and is fixed at apply time.
 */
export function applyInteriorWindow(material, options = {}) {
  if (!material?.isMeshStandardMaterial) throw TypeError('applyInteriorWindow expects a MeshStandardMaterial or MeshPhysicalMaterial');
  const {
    rooms = [1, 1], depth = 1, seed = 0, lightsOn = 0.6, warmth = 0.7, night = 1, brightness = 1.6, daylight = 0.25,
    curtains = 0.5, blinds = 0.3, furniture = 0.8, panes = [2, 1], frame = 0.05, mullion = 0.025, frameColor = 0x2a2c30,
    atlas = null, atlasGrid = [4, 4]
  } = options;
  if (!Array.isArray(rooms) || rooms.length !== 2 || !rooms.every(n => Number.isInteger(n) && n >= 1 && n <= 4096)) throw RangeError('rooms must be [columns, rows] of integers from 1 to 4096');
  if (!Array.isArray(panes) || panes.length !== 2 || !panes.every(n => Number.isInteger(n) && n >= 1 && n <= 16)) throw RangeError('panes must be [columns, rows] of integers from 1 to 16');
  if (atlas && !atlas.isTexture) throw TypeError('atlas must be a Texture');
  if (atlas && !(Array.isArray(atlasGrid) && atlasGrid.every(n => Number.isInteger(n) && n >= 1 && n <= 64))) throw RangeError('atlasGrid must be [columns, rows] of integers from 1 to 64');
  const values = { lightsOn, warmth, night, brightness, curtains, blinds, furniture, daylight, depth, seed, frame, mullion };
  for (const [k, v] of Object.entries(values)) check(k, v);
  const uniforms = {
    saltWinRooms: { value: new Vector4(rooms[0], rooms[1], depth, seed) },
    saltWinLight: { value: new Vector4(lightsOn, warmth, night, brightness) },
    saltWinDecor: { value: new Vector4(curtains, blinds, furniture, daylight) },
    saltWinShape: { value: new Vector4(panes[0], panes[1], frame, mullion) },
    saltWinFrameColor: { value: new Color(frameColor) }
  };
  if (atlas) {
    uniforms.saltWinAtlas = { value: atlas };
    uniforms.saltWinAtlasGrid = { value: new Vector2(atlasGrid[0], atlasGrid[1]) };
  }
  HANDLES.get(material)?.remove();
  const id = atlas ? 'interior-window-atlas' : 'interior-window';
  const hook = hookMaterial(material, id, patch => {
    patch.uniforms(uniforms)
      .vertex('common', 'varying vec2 vSaltWinUV;').vertex('begin_vertex', 'vSaltWinUV = uv;')
      .fragment('common', (atlas ? '#define SALT_WIN_ATLAS\n' : '') + PARS)
      .fragment('color_fragment', MAIN)
      .fragment('roughnessmap_fragment', 'roughnessFactor = mix(roughnessFactor, 0.6, saltWinFrame);')
      .fragment('emissivemap_fragment', 'totalEmissiveRadiance += saltWinGlow;');
  });
  if (atlas) material.userData.saltUnits = { ...material.userData.saltUnits, window: 1 };
  const handle = {
    material, uniforms, id,
    get rooms() { const v = uniforms.saltWinRooms.value; return [v.x, v.y]; },
    set rooms(r) {
      if (!Array.isArray(r) || r.length !== 2 || !r.every(n => Number.isInteger(n) && n >= 1 && n <= 4096)) throw RangeError('rooms must be [columns, rows] of integers from 1 to 4096');
      uniforms.saltWinRooms.value.x = r[0]; uniforms.saltWinRooms.value.y = r[1];
    },
    get frameColor() { return uniforms.saltWinFrameColor.value; },
    set frameColor(c) { uniforms.saltWinFrameColor.value.set(c); },
    /** Change several settings at once; unknown keys throw. */
    set(patch) {
      for (const [k, v] of Object.entries(patch ?? {})) {
        if (k === 'rooms' || k === 'frameColor') this[k] = v;
        else if (KEYS[k]) this[k] = v;
        else throw RangeError(`Unknown interior window setting "${k}"`);
      }
      return this;
    },
    remove() {
      if (!hook.remove()) return false;
      if (atlas) { const units = { ...material.userData.saltUnits }; delete units.window; material.userData.saltUnits = units; }
      if (HANDLES.get(material) === handle) HANDLES.delete(material);
      return true;
    },
    toJSON() {
      const out = { kind: 'window', rooms: this.rooms, atlas: !!atlas };
      for (const k of Object.keys(KEYS)) out[k] = this[k];
      return out;
    }
  };
  for (const [k, [name, axis]] of Object.entries(KEYS)) {
    Object.defineProperty(handle, k, {
      enumerable: true,
      get: () => uniforms[name].value[axis],
      set: v => { uniforms[name].value[axis] = check(k, v); }
    });
  }
  HANDLES.set(material, handle);
  return handle;
}

/**
 * A dark, smooth glass material with interior mapping applied. physical: true builds a
 * MeshPhysicalMaterial. The handle is material.interior (not enumerable, not cloned).
 */
export function makeInteriorWindowMaterial(options = {}) {
  const { physical = false, color = 0x07090c, roughness = 0.04, envMapIntensity = 1, ...rest } = options;
  const Type = physical ? MeshPhysicalMaterial : MeshStandardMaterial;
  const material = new Type({ color, roughness, metalness: 0, envMapIntensity });
  material.name = 'Salt interior window';
  const handle = applyInteriorWindow(material, rest);
  Object.defineProperty(material, 'interior', { value: handle, enumerable: false, configurable: true });
  return material;
}

/**
 * A ready window pane: width x height metres in the XY plane facing +Z. rooms defaults to one room per
 * pane. userData.saltKind = 'window' and userData.saltHandle = the live handle, for rig inspection.
 */
export function makeInteriorWindow(options = {}) {
  const { width = 1.2, height = 1.5, ...rest } = options;
  if (!(width > 0 && height > 0)) throw RangeError('width and height must be positive');
  const material = makeInteriorWindowMaterial(rest);
  const mesh = new Mesh(new PlaneGeometry(width, height), material);
  mesh.name = 'Salt interior window';
  mesh.userData.saltKind = 'window';
  mesh.userData.saltHandle = material.interior;
  return mesh;
}
