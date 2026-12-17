import {
  Color, DirectionalLight, Float32BufferAttribute, Mesh, MeshDepthMaterial, MeshStandardMaterial,
  PlaneGeometry, RGBADepthPacking, Vector2, Vector3
} from 'three';
import { CloudSky } from './clouds.js';
import { Aurora } from './aurora.js';
import { Rain } from './rain.js';
import { Snow } from './weather.base.js';
import { SkyBolt } from './sky-bolt.js';
import { hookMaterial } from './material-hooks.js';

export { makeWaterPlane } from './water-plane.js';

/**
 * Swap the plain sky dome on createStageRig() for a living animated CloudSky, Storm Sky (with SkyBolt HDR lightning),
 * or Northern Lights Aurora, automatically synced to stage.use and Three.js directional lighting!
 */
export function makeLivingSky(rig, {
  mode = 'clouds',
  cover = 0.55,
  speed = 1.0,
  wind = [0.6, 0.2],
  bolts = mode === 'storm',
  stars = true,
  lower = 0x38e89e,
  upper = 0x5c38e8,
  power = 1.15
} = {}) {
  const stage = rig?.stage;
  const scene = rig?.scene ?? stage?.scene;
  const lighting = rig?.lighting ?? rig?.rig?.light;
  if (!stage?.use || !scene) throw TypeError('makeLivingSky requires a createStageRig() handle');

  if (rig.sky) rig.sky.visible = false;

  let skyObj = null;
  let bolt = null;
  let flashLight = null;
  const windVec = new Vector3(wind[0] ?? 0.6, 0, wind[1] ?? 0.2);

  if (mode === 'aurora') {
    skyObj = stage.own(new Aurora({ lower, upper, stars: stars ? 1 : 0, power }));
    skyObj.mesh.userData.noWarp = true;
    skyObj.mesh.userData.noSwap = true;
    skyObj.mesh.userData.saltSky = true;
    scene.add(skyObj.mesh);
  } else {
    if (!lighting) throw TypeError('makeLivingSky clouds/storm mode requires rig.lighting');
    skyObj = stage.own(new CloudSky(lighting, {
      speed,
      strength: Math.max(0.1, Math.min(1, cover * 1.15)),
      stars: !!stars,
      detail: true
    }));
    skyObj.mesh.userData.noWarp = true;
    skyObj.mesh.userData.noSwap = true;
    skyObj.mesh.userData.saltSky = true;
    scene.add(skyObj.mesh);
    if (rig.weather?.keys?.length) {
      rig.weather.keys[0].cloud = Math.max(0, Math.min(1, cover));
      rig.weather.sample(0);
    }
  }

  let flashTimer = -1;
  let strikeX = 0, strikeZ = -80;
  let strikeCount = 0;
  let nextAutoStrike = 4.5;
  if (bolts) {
    bolt = stage.own(new SkyBolt({ segments: 24, width: 1.4 }));
    bolt.mesh.userData.noWarp = true;
    bolt.mesh.userData.noSwap = true;
    bolt.mesh.userData.saltSky = true;
    scene.add(bolt.mesh);
    flashLight = new DirectionalLight(0xd4eaff, 0);
    flashLight.position.set(10, 45, -35);
    scene.add(flashLight);
  }

  let currentCover = Math.max(0, Math.min(1, cover));
  function strike(x = (Math.sin(++strikeCount * 2.3) * 65), z = -85 - (strikeCount % 3) * 30) {
    strikeX = x;
    strikeZ = z;
    flashTimer = 0;
  }

  const unsub = stage.use((st, dt) => {
    const clk = rig.clock;
    const time = clk ? clk.time : (Number.isFinite(st?.time) ? st.time : 0);
    const rawDt = clk ? clk.forwardDt : (Number.isFinite(dt) ? dt : 0);
    const safeDt = Math.max(0, Math.min(rawDt, 0.1));
    if (mode === 'aurora') {
      skyObj.seek(time, power);
    } else {
      skyObj.update(safeDt, { flow: windVec });
      // Subtle sun dimming under heavy overcast cloud cover on Three.js meshes
      if (rig.sun && rig.autoSyncLights !== false && currentCover > 0.35) {
        rig.sun.intensity *= (1 - (currentCover - 0.35) * 0.45);
      }
    }
    if (bolt && flashLight) {
      if (time >= nextAutoStrike) {
        strike();
        nextAutoStrike = time + 5.5 + ((strikeCount * 3.7) % 4.5);
      }
      if (flashTimer >= 0) {
        flashTimer += safeDt;
        const flash = flashTimer < 0.45 ? Math.exp(-flashTimer * 9.5) + (flashTimer > 0.12 && flashTimer < 0.22 ? 0.65 : 0) : 0;
        bolt.update({ strike: flash > 0.08 ? 1 : 0, strikeX, strikeZ, flash, distance: 120 }, { x: 0, y: 0, z: 0, height: 140 });
        flashLight.intensity = flash * 7.5;
        if (flashTimer > 0.55) { flashTimer = -1; flashLight.intensity = 0; }
      } else {
        bolt.update({ strike: 0, strikeX, strikeZ, flash: 0, distance: 120 });
      }
    }
  });

  const handle = {
    mesh: skyObj.mesh,
    sky: skyObj,
    bolt,
    flashLight,
    strike,
    setCover(c) {
      currentCover = Math.max(0, Math.min(1, Number(c) || 0));
      if (rig.weather?.keys?.length) rig.weather.keys[0].cloud = currentCover;
      return handle;
    },
    dispose() {
      unsub?.();
      skyObj?.dispose();
      bolt?.dispose();
      flashLight?.removeFromParent();
      if (rig.sky) rig.sky.visible = true;
    }
  };
  stage.own(handle);
  return handle;
}

/**
 * Drop-in GPU Rain, Snow, or Thunderstorm (Rain + SkyBolt HDR lightning) wired cleanly into createStageRig().
 * Honors optional terrain.heightAt(x, z) ground contact callback!
 */
export function makeStorm(rig, {
  kind = 'rain',
  intensity = 0.75,
  area = 46,
  height = 22,
  wind = [0.45, 0.15],
  count = 2400,
  ground = null,
  follow = false
} = {}) {
  const stage = rig?.stage;
  const scene = rig?.scene ?? stage?.scene;
  if (!stage?.use || !scene) throw TypeError('makeStorm requires a createStageRig() handle');

  const half = Math.max(6, area * 0.5);
  let level = Math.max(0, Math.min(1, intensity));
  let rain = null, snow = null, bolt = null, flashLight = null, freeze = 0;
  const windVec = new Vector3(wind[0] ?? 0.45, 0, wind[1] ?? 0.15);
  const groundFn = typeof ground === 'function' ? (x, z) => ground(x, z) : null;

  if (kind === 'snow') {
    snow = stage.own(new Snow({
      count,
      min: [-half, -half],
      max: [half, half],
      bottom: -1,
      height,
      ground: typeof ground === 'function' ? ground : undefined
    }));
    snow.mesh.userData.noWarp = true;
    snow.mesh.userData.noSwap = true;
    scene.add(snow.mesh);
  } else {
    rain = stage.own(new Rain({
      count,
      min: [-half, -half],
      max: [half, half],
      bottom: 0,
      height,
      tilt: [windVec.x * 0.14, windVec.z * 0.14],
      ground: groundFn
    }));
    rain.mesh.userData.noWarp = true;
    rain.mesh.userData.noSwap = true;
    scene.add(rain.mesh);
  }

  let flashTimer = -1, strikeX = 0, strikeZ = -70, strikeCount = 0, nextStrike = 3.8;
  if (kind === 'thunderstorm') {
    bolt = stage.own(new SkyBolt({ segments: 24, width: 1.5 }));
    bolt.mesh.userData.noWarp = true;
    bolt.mesh.userData.noSwap = true;
    scene.add(bolt.mesh);
    flashLight = new DirectionalLight(0xd8ecff, 0);
    flashLight.position.set(-15, 50, -30);
    scene.add(flashLight);
  }

  function strike(x = Math.cos(++strikeCount * 1.9) * 55, z = -75 - (strikeCount % 3) * 25) {
    strikeX = x; strikeZ = z; flashTimer = 0;
  }

  let lastFollowX = 0, lastFollowZ = 0;
  const followStep = Math.max(4, area * 0.25);

  // Rain and snow draw in world space from their rectangle uniforms and ignore
  // mesh.position, so following moves the rectangle and re-traces contacts.
  function recenter(cx, cz) {
    if (rain) {
      rain.rect.x = cx - half; rain.rect.y = cz - half;
      rain.bind(groundFn);
    }
    if (snow) {
      const r = snow.uniforms.snowRect.value, g = snow.mesh.geometry, bottom = -1;
      r.x = cx - half; r.y = cz - half;
      if (groundFn) {
        const flake = g.getAttribute('flake'), a = flake.array;
        for (let i = 0; i < a.length; i += 4) {
          const y = groundFn(r.x + r.z * a[i] / 65535, r.y + r.w * a[i + 1] / 65535);
          a[i + 2] = Math.round(65535 * Math.max(0, Math.min(1, Number.isFinite(y) ? (y - bottom) / height : 0)));
        }
        flake.needsUpdate = true;
      }
      g.boundingSphere?.center.set(r.x + r.z * 0.5, bottom + height, r.y + r.w * 0.5);
    }
  }

  const unsub = stage.use((st, dt) => {
    const clk = rig.clock;
    const time = clk ? clk.time : (Number.isFinite(st?.time) ? st.time : 0);
    const rawDt = clk ? clk.forwardDt : (Number.isFinite(dt) ? dt : 0);
    const safeDt = Math.max(0, Math.min(rawDt, 0.1));
    const pxH = st?.renderer?.domElement?.height || 1080;
    if (follow) {
      const targetObj = typeof follow === 'object' && follow?.position ? follow : (rig.camera ?? st?.camera);
      if (targetObj?.position) {
        const cx = targetObj.position.x, cz = targetObj.position.z;
        if (Math.hypot(cx - lastFollowX, cz - lastFollowZ) >= followStep) {
          lastFollowX = cx; lastFollowZ = cz;
          recenter(cx, cz);
        }
      }
    }
    // Rain scales its own fall by rain.freeze; snow and the flash use the
    // same factor, and frozen seconds postpone the next strike.
    const flow = 1 - freeze;
    if (rain) rain.update(safeDt, level, null, pxH);
    if (snow) snow.update(safeDt * flow, level, windVec, pxH);
    if (bolt && flashLight) {
      if (freeze > 0) nextStrike += Math.max(0, Number.isFinite(rawDt) ? rawDt : 0) * freeze;
      if (time >= nextStrike && level > 0.2) {
        strike();
        nextStrike = time + 4.5 + ((strikeCount * 2.9) % 4.0);
      }
      if (flashTimer >= 0) {
        flashTimer += safeDt * flow;
        const flash = flashTimer < 0.45 ? Math.exp(-flashTimer * 9.0) + (flashTimer > 0.13 && flashTimer < 0.24 ? 0.7 : 0) : 0;
        bolt.update({ strike: flash > 0.08 ? 1 : 0, strikeX, strikeZ, flash, distance: 100 }, { x: 0, y: 0, z: 0, height: 120 });
        flashLight.intensity = flash * 8.5 * level;
        if (flashTimer > 0.55) { flashTimer = -1; flashLight.intensity = 0; }
      } else {
        bolt.update({ strike: 0, strikeX, strikeZ, flash: 0, distance: 100 });
      }
    }
  });

  const handle = {
    rain,
    snow,
    bolt,
    flashLight,
    get intensity() { return level; },
    setIntensity(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); return handle; },
    get freeze() { return freeze; },
    /** 0 = live weather, 1 = time stands still: rain beads into suspended lenses, snow and lightning hold. */
    setFreeze(v) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw RangeError('Bad storm freeze');
      freeze = Math.max(0, Math.min(1, v));
      if (rain) rain.freeze = freeze;
      return handle;
    },
    get wind() { return [windVec.x, windVec.z]; },
    /** Live wind: snow drift follows at once, rain re-tilts and re-traces its contacts when the tilt changes. */
    setWind(x, z) {
      if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z))
        throw RangeError('Bad storm wind');
      windVec.set(x, 0, z);
      if (rain) {
        const tx = x * 0.14, tz = z * 0.14;
        if (Math.abs(tx - rain.tilt.x) > 1e-4 || Math.abs(tz - rain.tilt.y) > 1e-4) {
          rain.tilt.set(tx, tz);
          rain.bind(groundFn);
        }
      }
      return handle;
    },
    strike,
    dispose() {
      unsub?.();
      rain?.dispose();
      snow?.dispose();
      bolt?.dispose();
      flashLight?.removeFromParent();
    }
  };
  stage.own(handle);
  return handle;
}

const WIND_GLSL = `
uniform float uWindTime;
uniform float uWindStrength;
uniform float uWindSpeed;
uniform float uWindHeight;
uniform vec2 uWindDir;
vec3 saltWindOffset(vec3 localPos, vec3 worldPos) {
  float h = clamp(localPos.y / max(uWindHeight, 0.15), 0.0, 1.4);
  float bend = h * h;
  float phase = uWindTime * uWindSpeed + worldPos.x * 0.38 + worldPos.z * 0.31;
  float gust = 0.65 + 0.35 * sin(uWindTime * uWindSpeed * 0.37 + worldPos.x * 0.09);
  float sway = (sin(phase) * 0.7 + sin(phase * 2.3 + 1.1) * 0.3) * uWindStrength * gust * bend;
  float flutter = cos(phase * 3.1 + localPos.x * 2.5) * uWindStrength * 0.22 * bend;
  return vec3(uWindDir.x * sway + flutter, -abs(sway) * 0.16, uWindDir.y * sway);
}
`;

/**
 * Make ANY Three.js Mesh, InstancedMesh, Group or MeshStandardMaterial sway organically in wind:
 * WITH a matching swaying customDepthMaterial so PCFShadowMap shadows sway in lockstep!
 */
export function makeWindy(target, {
  stage = null,
  strength = 0.28,
  speed = 2.2,
  height = 2.0,
  direction = [1, 0.35]
} = {}) {
  const dirLen = Math.hypot(direction[0] ?? 1, direction[1] ?? 0.35) || 1;
  const uniforms = {
    uWindTime: { value: 0 },
    uWindStrength: { value: strength },
    uWindSpeed: { value: speed },
    uWindHeight: { value: Math.max(0.2, height) },
    uWindDir: { value: new Vector2((direction[0] ?? 1) / dirLen, (direction[1] ?? 0.35) / dirLen) }
  };

  // The same sway runs in the colour and the depth program, so shadows stay attached.
  const sway = patch => patch
    .uniforms(uniforms)
    .vertex('common', WIND_GLSL)
    .vertex('begin_vertex', `vec4 saltWMatPos = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        saltWMatPos = instanceMatrix * saltWMatPos;
      #endif
      saltWMatPos = modelMatrix * saltWMatPos;
      transformed += saltWindOffset(position, saltWMatPos.xyz);`);

  const depthMat = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  hookMaterial(depthMat, 'salt-wind-depth-v2', sway);

  const patched = new WeakSet();
  const hookHandles = [];
  const swappedMeshes = [];
  const patchMat = mat => {
    if (!mat || patched.has(mat) || mat.isShaderMaterial) return;
    hookHandles.push(hookMaterial(mat, 'salt-wind-v2', sway));
    patched.add(mat);
  };

  if (target?.isMaterial) {
    patchMat(target);
  } else if (target?.traverse) {
    target.traverse(obj => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) patchMat(m);
      if (obj.castShadow) {
        swappedMeshes.push([obj, obj.customDepthMaterial]);
        obj.customDepthMaterial = depthMat;
      }
    });
  }

  const realStage = stage?.stage ?? stage;
  const rigClock = stage?.clock ?? realStage?.clock ?? null;
  let unsub = null;
  if (realStage?.use) {
    unsub = realStage.use(({ time }) => { uniforms.uWindTime.value = rigClock ? rigClock.time : time; });
  }

  const handle = {
    uniforms,
    depthMaterial: depthMat,
    get strength() { return uniforms.uWindStrength.value; },
    set strength(v) { uniforms.uWindStrength.value = Number(v) || 0; },
    get speed() { return uniforms.uWindSpeed.value; },
    set speed(v) { uniforms.uWindSpeed.value = Number(v) || 0; },
    update(dtOrTime, isAbsolute = false) {
      if (isAbsolute) uniforms.uWindTime.value = Number(dtOrTime) || 0;
      else uniforms.uWindTime.value += Math.max(0, Number(dtOrTime) || 0);
      return handle;
    },
    dispose() {
      unsub?.();
      for (const h of hookHandles) { try { h.remove(); } catch {} }
      hookHandles.length = 0;
      for (const [obj, prev] of swappedMeshes) {
        if (obj.customDepthMaterial === depthMat) obj.customDepthMaterial = prev;
      }
      swappedMeshes.length = 0;
      depthMat.dispose();
    }
  };
  if (typeof realStage?.own === 'function') realStage.own(handle);
  return handle;
}

/**
 * Pure-math sculpted organic terrain mesh (dunes | hills | canyon | plateau) returning exact
 * deterministic heightAt(x, z) and normalAt(x, z) so trees, grass, rain, puddles & props ground cleanly!
 */
export function makeTerrain({
  preset = 'dunes',
  size = 240,
  height = 12,
  segments = 96,
  material = null,
  color = 0xcbbca4,
  rockColor = null,
  valleyColor = null,
  snowLine = null,
  snowColor = 0xe9eef4,
  erode = 0,
  seed = 137
} = {}) {
  const s1 = (seed * 0.013) % 6.283;
  const s2 = (seed * 0.029) % 6.283;
  const half = size * 0.5;

  function rawHeightAt(x, z) {
    const nx = x / Math.max(20, size * 0.22);
    const nz = z / Math.max(20, size * 0.22);
    if (preset === 'canyon') {
      const riverX = Math.sin(nz * 0.9 + s1) * 14;
      const dist = Math.abs(x - riverX);
      const wall = Math.min(1, Math.max(0, (dist - 10) / 26));
      const terraced = Math.floor(wall * 4) * 0.16 + wall * 0.45;
      const ridge = (Math.sin(nx * 2.4 + s1) * Math.cos(nz * 2.1 + s2) * 0.18 + 0.18) * wall;
      return (terraced + ridge) * height;
    }
    if (preset === 'plateau') {
      const r = Math.hypot(x, z) / (size * 0.35);
      const rim = Math.max(0, Math.min(1, (r - 0.35) / 0.22));
      const smooth = rim * rim * (3 - 2 * rim);
      const detail = Math.sin(nx * 3.1 + s1) * Math.cos(nz * 2.7 + s2) * 0.08;
      return (smooth * 0.85 + detail) * height;
    }
    if (preset === 'hills') {
      const w1 = Math.sin(nx * 1.15 + s1) * Math.cos(nz * 1.05 + s2);
      const w2 = Math.sin(nx * 2.3 - nz * 1.7 + s2) * 0.42;
      const w3 = Math.cos(nx * 4.1 + nz * 3.6 + s1) * 0.15;
      return (0.5 + (w1 + w2 + w3) * 0.34) * height;
    }
    // Default 'dunes': crisp asymmetric wind-sculpted desert dunes
    const ridge1 = Math.abs(Math.sin(nx * 0.85 + nz * 0.42 + Math.sin(nz * 0.5 + s1) * 0.8));
    const ridge2 = Math.abs(Math.sin(nx * 1.9 - nz * 0.9 + s2)) * 0.32;
    const smoothEdge = Math.max(0, Math.min(1, 1 - Math.hypot(x, z) / (half * 1.15)));
    return (1 - ridge1 * 0.72 + ridge2 * 0.35) * height * (0.45 + 0.55 * smoothEdge);
  }

  const segs = Math.max(4, Math.floor(Number(segments) || 64));
  const geo = new PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const gridN = segs + 1;
  const erodeDrops = erode === true ? 25000 : Math.max(0, Math.floor(Number(erode) || 0));
  let erodedGrid = null;
  let sedimentGrid = null;

  if (erodeDrops > 0) {
    // Mass-conserving droplet hydraulic erosion (ctkrug/erosion MIT) on normalized heights.
    erodedGrid = new Float32Array(gridN * gridN);
    const scaleH = Math.max(0.001, height);
    for (let i = 0; i < pos.count; i++) {
      erodedGrid[i] = rawHeightAt(pos.getX(i), pos.getZ(i)) / scaleH;
    }
    const orig = erodedGrid.slice();
    let rngState = ((seed * 2654435761) >>> 0) || 1;
    const rng = () => {
      rngState |= 0; rngState = (rngState + 0x6D2B79F5) | 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const cl = v => (v < 0 ? 0 : v >= gridN ? gridN - 1 : v);
    const sampleHG = (x, y) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const cx0 = cl(x0), cy0 = cl(y0), cx1 = cl(x0 + 1), cy1 = cl(y0 + 1);
      const h00 = erodedGrid[cy0 * gridN + cx0], h10 = erodedGrid[cy0 * gridN + cx1];
      const h01 = erodedGrid[cy1 * gridN + cx0], h11 = erodedGrid[cy1 * gridN + cx1];
      return {
        h: h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy,
        gx: (h10 - h00) * (1 - fy) + (h11 - h01) * fy,
        gy: (h01 - h00) * (1 - fx) + (h11 - h10) * fx
      };
    };
    const addD = (x, y, amt) => {
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const cx0 = cl(x0), cy0 = cl(y0), cx1 = cl(x0 + 1), cy1 = cl(y0 + 1);
      erodedGrid[cy0 * gridN + cx0] += amt * (1 - fx) * (1 - fy);
      erodedGrid[cy0 * gridN + cx1] += amt * fx * (1 - fy);
      erodedGrid[cy1 * gridN + cx0] += amt * (1 - fx) * fy;
      erodedGrid[cy1 * gridN + cx1] += amt * fx * fy;
    };
    for (let d = 0; d < erodeDrops; d++) {
      let px = rng() * (gridN - 1), py = rng() * (gridN - 1);
      let dx = 0, dy = 0, spd = 1, wat = 1, sed = 0;
      for (let st = 0; st < 30; st++) {
        const { gx, gy, h: oldH } = sampleHG(px, py);
        dx = dx * 0.05 - gx * 0.95; dy = dy * 0.05 - gy * 0.95;
        const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
        const ox = px, oy = py;
        const nx = px + dx, ny = py + dy;
        if (nx < 0 || nx >= gridN - 1 || ny < 0 || ny >= gridN - 1) break;
        const dh = sampleHG(nx, ny).h - oldH;
        const cap = Math.max(-dh * spd * wat * 3, 0.0001);
        if (dh > 0 || sed > cap) {
          const dep = Math.min(dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3, 0.015);
          sed -= dep; addD(ox, oy, dep);
        } else {
          const ero = Math.min((cap - sed) * 0.3, -dh, 0.015);
          addD(ox, oy, -ero); sed += ero;
        }
        px = nx; py = ny;
        spd = Math.min(Math.sqrt(Math.max(0, spd * spd - dh * 4)), 5);
        wat *= 0.98;
        if (wat < 0.01) break;
      }
      if (sed > 0) addD(px, py, sed);
    }
    sedimentGrid = new Float32Array(gridN * gridN);
    for (let i = 0; i < erodedGrid.length; i++) {
      sedimentGrid[i] = erodedGrid[i] - orig[i];
      erodedGrid[i] *= scaleH;
      pos.setY(i, erodedGrid[i]);
    }
  } else {
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, rawHeightAt(pos.getX(i), pos.getZ(i)));
    }
  }

  function heightAt(x, z) {
    if (!erodedGrid) return rawHeightAt(x, z);
    const u = ((x + half) / size) * segs;
    const v = ((z + half) / size) * segs;
    if (u < -1e-4 || u > segs + 1e-4 || v < -1e-4 || v > segs + 1e-4) return rawHeightAt(x, z);
    const uc = Math.max(0, Math.min(segs, u));
    const vc = Math.max(0, Math.min(segs, v));
    const x0 = Math.min(segs - 1, Math.floor(uc));
    const z0 = Math.min(segs - 1, Math.floor(vc));
    const fx = uc - x0, fz = vc - z0;
    const h00 = erodedGrid[z0 * gridN + x0], h10 = erodedGrid[z0 * gridN + x0 + 1];
    const h01 = erodedGrid[(z0 + 1) * gridN + x0], h11 = erodedGrid[(z0 + 1) * gridN + x0 + 1];
    return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
  }

  function normalAt(x, z, out = new Vector3()) {
    const eps = Math.max(0.25, size / (segments * 2));
    const hL = heightAt(x - eps, z);
    const hR = heightAt(x + eps, z);
    const hD = heightAt(x, z - eps);
    const hU = heightAt(x, z + eps);
    return out.set(hL - hR, 2 * eps, hD - hU).normalize();
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();

  const useSlopeColors = rockColor != null || valleyColor != null || snowLine != null;
  if (useSlopeColors) {
    const nrm = geo.attributes.normal;
    const baseC = new Color(color);
    const rockC = new Color(rockColor ?? 0x6c6862);
    const valC = new Color(valleyColor ?? color);
    const snowC = new Color(snowColor);
    const tmp = new Color();
    const cols = new Float32Array(pos.count * 3);
    const invH = 1 / Math.max(0.001, height);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const ny = nrm.getY(i);
      const hFrac = Math.max(0, Math.min(1, y * invH));
      tmp.copy(valC).lerp(baseC, Math.min(1, hFrac * 1.6));
      if (rockColor != null) {
        const slope = Math.max(0, Math.min(1, (0.86 - ny) / 0.28));
        tmp.lerp(rockC, slope * slope);
      }
      if (snowLine != null) {
        const snowMix = Math.max(0, Math.min(1, (y - snowLine) / Math.max(0.5, height * 0.14))) * Math.max(0, Math.min(1, (ny - 0.55) / 0.3));
        tmp.lerp(snowC, snowMix);
      }
      if (sedimentGrid) {
        const dep = sedimentGrid[i];
        if (dep > 0.002 && valleyColor != null) tmp.lerp(valC, Math.min(0.65, dep * 12));
        else if (dep < -0.002 && rockColor != null) tmp.lerp(rockC, Math.min(0.75, -dep * 14));
      }
      cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new Float32BufferAttribute(cols, 3));
  }

  const ownsMat = !material;
  const mat = material ?? new MeshStandardMaterial({
    color: useSlopeColors ? 0xffffff : color,
    vertexColors: useSlopeColors,
    roughness: 0.92,
    metalness: 0.02
  });
  const mesh = new Mesh(geo, mat);
  mesh.name = `SaltTerrain_${preset}`;
  mesh.receiveShadow = true;
  mesh.castShadow = true;

  return {
    mesh,
    heightAt,
    normalAt,
    dispose() {
      geo.dispose();
      if (ownsMat) mat.dispose();
    }
  };
}
