import {
  AdditiveBlending, Box3, CanvasTexture, Color, CylinderGeometry, DirectionalLight, DoubleSide,
  Group, Mesh, MeshBasicMaterial, PointLight, Quaternion, ShaderMaterial, SphereGeometry,
  SpotLight, SRGBColorSpace, Vector3
} from 'three';
import { HaloVolume } from './halo-volume.js';
import { kelvinColor } from './photometry.js';
import { LOOKS } from './looks.js';
import { yawForSun } from './weather.base.js';

const tmpBox = new Box3();
const tmpVec = new Vector3();

function resolveColor(color, kelvin, fallback = 0xffffff) {
  if (color !== undefined && color !== null) return new Color(color);
  if (Number.isFinite(kelvin)) return kelvinColor(Math.max(1667, Math.min(25000, kelvin)));
  return new Color(fallback);
}

function resolveSubjectBounds(subject) {
  if (!subject) return { center: new Vector3(0, 1.5, 0), radius: 3.5 };
  if (subject.isObject3D) {
    subject.updateWorldMatrix(true, true);
    tmpBox.setFromObject(subject);
    if (!tmpBox.isEmpty()) {
      const center = tmpBox.getCenter(new Vector3());
      const size = tmpBox.getSize(new Vector3());
      return { center, radius: Math.max(1.0, size.length() * 0.5) };
    }
    return { center: subject.getWorldPosition(new Vector3()), radius: 3.0 };
  }
  const c = subject.center ? new Vector3(...subject.center) : new Vector3(0, 1.5, 0);
  const s = subject.size ? new Vector3(...subject.size) : new Vector3(3, 3, 3);
  return { center: c, radius: Math.max(1.0, s.length() * 0.5) };
}

function makeGoboTexture(kind = 'blinds', size = 256) {
  const canvas = globalThis.document?.createElement?.('canvas');
  if (!canvas) return null;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  if (kind === 'blinds') {
    const slats = 8;
    const step = size / slats;
    for (let i = 0; i < slats; i++) {
      ctx.fillRect(size * 0.06, i * step + step * 0.28, size * 0.88, step * 0.44);
    }
  } else if (kind === 'grid' || kind === 'window') {
    const pad = size * 0.1;
    const cols = kind === 'window' ? 2 : 4;
    const rows = kind === 'window' ? 2 : 4;
    const cw = (size - pad * 2) / cols;
    const ch = (size - pad * 2) / rows;
    const bar = size * 0.045;
    for (let x = 0; x < cols; x++) {
      for (let y = 0; y < rows; y++) {
        ctx.fillRect(pad + x * cw + bar * 0.5, pad + y * ch + bar * 0.5, cw - bar, ch - bar);
      }
    }
  } else if (kind === 'arch') {
    ctx.beginPath();
    ctx.arc(size * 0.5, size * 0.44, size * 0.34, Math.PI, 0, false);
    ctx.lineTo(size * 0.84, size * 0.9);
    ctx.lineTo(size * 0.16, size * 0.9);
    ctx.closePath();
    ctx.fill();
  } else {
    // 'canopy' dappled light
    let s = 4131;
    const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
    for (let i = 0; i < 48; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * size * 0.42;
      ctx.beginPath();
      ctx.ellipse(size * 0.5 + Math.cos(a) * r, size * 0.5 + Math.sin(a) * r, 8 + rnd() * 22, 6 + rnd() * 14, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

const PATTERNS = Object.freeze({
  threePoint:  { keyAz: -42, keyEl: 34, keyIntensity: 3.4, keyKelvin: 4800, ratio: 2.5, rimAz: 145, rimEl: 24, rimIntensity: 1.8, rimKelvin: 7800, bounce: 0.22, sunMul: 0.22, hemiMul: 0.32, envMul: 0.44 },
  rembrandt:   { keyAz: -54, keyEl: 38, keyIntensity: 4.2, keyKelvin: 3600, ratio: 3.6, rimAz: 138, rimEl: 26, rimIntensity: 2.1, rimKelvin: 8200, bounce: 0.12, sunMul: 0.10, hemiMul: 0.16, envMul: 0.24 },
  chiaroscuro: { keyAz: -82, keyEl: 22, keyIntensity: 5.0, keyKelvin: 3000, ratio: 5.2, rimAz: 152, rimEl: 18, rimIntensity: 2.6, rimKelvin: 9200, bounce: 0.04, sunMul: 0.05, hemiMul: 0.08, envMul: 0.14 },
  rim:         { keyAz: -120, keyEl: 22, keyIntensity: 1.6, keyKelvin: 4200, ratio: 4.0, rimAz: 170, rimEl: 18, rimIntensity: 4.4, rimKelvin: 8800, bounce: 0.08, sunMul: 0.08, hemiMul: 0.14, envMul: 0.20 },
  silhouette:  { keyAz: 178, keyEl: 16, keyIntensity: 0.0, keyKelvin: 4500, ratio: 5.5, rimAz: 175, rimEl: 18, rimIntensity: 4.8, rimKelvin: 3400, bounce: 0.02, sunMul: 0.06, hemiMul: 0.08, envMul: 0.10 },
  museum:      { keyAz: -24, keyEl: 58, keyIntensity: 3.6, keyKelvin: 3800, ratio: 2.6, rimAz: 155, rimEl: 32, rimIntensity: 1.3, rimKelvin: 6400, bounce: 0.28, sunMul: 0.16, hemiMul: 0.35, envMul: 0.50 },
  neon:        { keyAz: -68, keyEl: 24, keyIntensity: 3.8, keyColor: 0xff3b7a, ratio: 3.5, rimAz: 118, rimEl: 22, rimIntensity: 4.0, rimColor: 0x2de2ff, bounce: 0.10, sunMul: 0.05, hemiMul: 0.12, envMul: 0.16 }
});

/**
 * Cinema-grade 3-point / chiaroscuro / Rembrandt / silhouette / museum / neon light sculptor
 * for standard Three.js meshes on createStageRig() or Stage.
 * Fits tight shadow frustum to subject bounds, adds grazing rim + ground bounce approximation,
 * optional practical PointLights paired with HaloVolume mist halos, and optional SpotLight.map gobos.
 */
export function sculptLight(rigOrStage, {
  subject = null,
  style = 'chiaroscuro',
  ratio = undefined,
  key: keyOpt = {},
  fill: fillOpt = {},
  rim: rimOpt = {},
  bounce: bounceOpt = true,
  practicals: practicalSpecs = [],
  gobo = null,
  beam = null,
  dimAmbientSun = true,
  track = true
} = {}) {
  const stage = rigOrStage?.stage ?? rigOrStage;
  const scene = rigOrStage?.scene ?? stage?.scene;
  const camera = rigOrStage?.camera ?? stage?.camera;
  if (!scene?.add) throw TypeError('sculptLight requires a createStageRig() handle or Stage');

  const preset = PATTERNS[style] ?? PATTERNS.chiaroscuro;
  const { center, radius } = resolveSubjectBounds(subject);
  const group = new Group();
  group.name = 'SaltLightSculpt';
  scene.add(group);

  // Orient light rig relative to camera view direction on XZ plane
  const camToSub = new Vector3(0, 0, -1);
  if (camera) {
    camera.updateMatrixWorld?.(true);
    camToSub.subVectors(center, camera.position);
    camToSub.y = 0;
    if (camToSub.lengthSq() < 1e-4) camToSub.set(0, 0, -1);
    else camToSub.normalize();
  }
  const baseYaw = Math.atan2(-camToSub.x, -camToSub.z); // direction FROM subject TO camera
  const dirFromAngles = (azDeg, elDeg) => {
    const az = baseYaw + (azDeg * Math.PI) / 180;
    const el = (elDeg * Math.PI) / 180;
    const c = Math.cos(el);
    return new Vector3(Math.sin(az) * c, Math.sin(el), Math.cos(az) * c).normalize();
  };

  const lightDist = Math.max(8, radius * 3.8);
  const evRatio = Number.isFinite(ratio) ? ratio : preset.ratio;

  // 1. Key Light (tightly shadow-framed around subject!)
  const keyColor = resolveColor(keyOpt.color ?? preset.keyColor, keyOpt.kelvin ?? preset.keyKelvin, 0xfff0dd);
  const keyInt = keyOpt.intensity ?? preset.keyIntensity;
  const key = new DirectionalLight(keyColor, keyInt);
  const keyDir = dirFromAngles(keyOpt.azimuth ?? preset.keyAz, keyOpt.elevation ?? preset.keyEl);
  key.position.copy(center).addScaledVector(keyDir, lightDist);
  key.target.position.copy(center);
  key.castShadow = keyInt > 0.05 && keyOpt.castShadow !== false;
  key.shadow.mapSize.set(2048, 2048);
  const box = Math.max(10, radius * 2.6);
  key.shadow.camera.left = -box; key.shadow.camera.right = box;
  key.shadow.camera.top = box; key.shadow.camera.bottom = -box;
  key.shadow.camera.near = Math.max(0.5, lightDist - box * 2.2);
  key.shadow.camera.far = lightDist + box * 3.0;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.025;
  group.add(key, key.target);

  // 2. Fill Light (shadowless, scaled in EV stops below key!)
  const fillStops = Number.isFinite(fillOpt.stops) ? Math.abs(fillOpt.stops) : evRatio;
  const fillInt = fillOpt.intensity ?? (keyInt > 0 ? keyInt / (2 ** fillStops) : 0.25);
  const fillColor = resolveColor(fillOpt.color, fillOpt.kelvin ?? 7400, 0xbad2f5);
  const fill = new DirectionalLight(fillColor, fillInt);
  const fillDir = dirFromAngles(fillOpt.azimuth ?? -(keyOpt.azimuth ?? preset.keyAz) * 0.85, fillOpt.elevation ?? 22);
  fill.position.copy(center).addScaledVector(fillDir, lightDist);
  fill.target.position.copy(center);
  group.add(fill, fill.target);

  // 3. Rim / Backlight (grazing silhouette separation!)
  const rimInt = rimOpt === false ? 0 : (rimOpt.intensity ?? (Number.isFinite(rimOpt.ev) ? Math.max(0.5, keyInt) * (2 ** (rimOpt.ev - 1)) : preset.rimIntensity));
  const rimColor = resolveColor(rimOpt?.color ?? preset.rimColor, rimOpt?.kelvin ?? preset.rimKelvin, 0x8cc2ff);
  const rim = new DirectionalLight(rimColor, rimInt);
  const rimDir = dirFromAngles(rimOpt?.azimuth ?? preset.rimAz, rimOpt?.elevation ?? preset.rimEl);
  rim.position.copy(center).addScaledVector(rimDir, lightDist);
  rim.target.position.copy(center);
  group.add(rim, rim.target);

  // 4. Fake upward ground bounce fill (shadowless warm/albedo approximation)
  const bounceInt = bounceOpt === false ? 0 : (typeof bounceOpt === 'object' ? (bounceOpt.intensity ?? preset.bounce) : preset.bounce);
  const bounceCol = resolveColor(typeof bounceOpt === 'object' ? bounceOpt.color : undefined, typeof bounceOpt === 'object' ? bounceOpt.kelvin : 3400, 0xd4a472);
  const bounce = new DirectionalLight(bounceCol, bounceInt);
  bounce.position.set(center.x, center.y - lightDist * 0.6, center.z);
  bounce.target.position.copy(center);
  group.add(bounce, bounce.target);

  // 5. Optional Gobo / Sweeping Cinema Spotlight (SpotLight.map cookie!)
  let goboSpot = null;
  let goboTex = null;
  const ownedGeos = [], ownedMats = [];
  if (gobo || beam) {
    const goboKind = typeof gobo === 'string' ? gobo : (beam?.gobo ?? 'blinds');
    goboTex = makeGoboTexture(goboKind);
    const spotCol = resolveColor(beam?.color, beam?.kelvin ?? 3200, 0xffd2a0);
    goboSpot = new SpotLight(spotCol, beam?.intensity ?? 24, lightDist * 3.5, beam?.angle ?? 0.55, beam?.penumbra ?? 0.35, 1.4);
    goboSpot.position.copy(center).addScaledVector(dirFromAngles(beam?.azimuth ?? -48, beam?.elevation ?? 38), lightDist * 0.9);
    goboSpot.target.position.copy(center);
    goboSpot.castShadow = true;
    goboSpot.shadow.mapSize.set(1024, 1024);
    goboSpot.shadow.bias = -0.0005;
    if (goboTex) goboSpot.map = goboTex;
    group.add(goboSpot, goboSpot.target);
  }

  // 6. Practical Lamps (PointLight + emissive bulb + Salt raymarched HaloVolume!)
  const practicals = [];
  let shadowPracticals = 0;
  const bulbGeo = practicalSpecs?.length ? new SphereGeometry(0.11, 12, 10) : null;
  if (bulbGeo) ownedGeos.push(bulbGeo);
  for (let i = 0; i < (practicalSpecs?.length ?? 0); i++) {
    const p = practicalSpecs[i];
    const pos = Array.isArray(p.at ?? p.position) ? (p.at ?? p.position) : [0, 2.4, 0];
    const col = resolveColor(p.color, p.kelvin ?? 2300, 0xffa447);
    const baseIntensity = p.intensity ?? 14;
    const pt = new PointLight(col, baseIntensity, p.distance ?? p.range ?? 16, p.decay ?? 1.8);
    pt.position.set(pos[0], pos[1], pos[2]);
    if (p.castShadow && shadowPracticals < 2) {
      pt.castShadow = true;
      pt.shadow.mapSize.set(512, 512);
      shadowPracticals++;
    }
    group.add(pt);

    let bulb = null;
    if (p.bulb !== false && bulbGeo) {
      const bMat = new MeshBasicMaterial({ color: col.clone().multiplyScalar(2.4), toneMapped: false });
      ownedMats.push(bMat);
      bulb = new Mesh(bulbGeo, bMat);
      bulb.position.copy(pt.position);
      bulb.userData.noWarp = true;
      bulb.userData.noSwap = true;
      group.add(bulb);
    }

    let halo = null;
    if (p.halo !== false) {
      const hCfg = typeof p.halo === 'object' ? p.halo : {};
      halo = new HaloVolume({
        position: pt.position,
        color: col,
        radius: hCfg.radius ?? 1.9,
        power: hCfg.power ?? 0.85,
        seed: i + 1
      });
      halo.mesh.userData.noWarp = true;
      halo.mesh.userData.noSwap = true;
      group.add(halo.mesh);
    }
    practicals.push({ light: pt, bulb, halo, baseIntensity });
  }

  // Calm default sun, hemi AND PMREM scene.environmentIntensity so chiaroscuro/rembrandt/rim carve real dark shadow planes!
  const prevEnvIntensity = typeof scene.environmentIntensity === 'number' ? scene.environmentIntensity : 1;
  if (dimAmbientSun && 'environmentIntensity' in scene) {
    scene.environmentIntensity = prevEnvIntensity * preset.envMul;
  }
  const initSubPos = subject?.isObject3D ? subject.getWorldPosition(new Vector3()) : null;
  const baseKeyPos = key.position.clone(), baseKeyTgt = key.target.position.clone();
  const baseFillPos = fill.position.clone(), baseFillTgt = fill.target.position.clone();
  const baseRimPos = rim.position.clone(), baseRimTgt = rim.target.position.clone();
  const baseBouncePos = bounce.position.clone(), baseBounceTgt = bounce.target.position.clone();
  const baseSpotPos = goboSpot ? goboSpot.position.clone() : null;
  const baseSpotTarget = goboSpot ? goboSpot.target.position.clone() : null;
  const delta = new Vector3();

  let unsub = null;
  let practicalScale = 1;
  const sweepAmp = beam?.sweep ?? 0;
  const sweepSpeed = beam?.speed ?? 0.45;
  if (stage?.use) {
    unsub = stage.use((st) => {
      const time = Number.isFinite(st?.time) ? st.time : 0;
      if (dimAmbientSun && rigOrStage?.sun && rigOrStage?.autoSyncLights !== false) {
        rigOrStage.sun.intensity *= preset.sunMul;
        if (rigOrStage.hemi) rigOrStage.hemi.intensity *= preset.hemiMul;
      }
      // Dynamically follow a moving subject so crisp key/rim & cast shadow frustum NEVER lag behind!
      if (track && initSubPos && subject?.isObject3D) {
        subject.getWorldPosition(tmpVec);
        delta.subVectors(tmpVec, initSubPos);
        key.position.copy(baseKeyPos).add(delta);
        key.target.position.copy(baseKeyTgt).add(delta);
        fill.position.copy(baseFillPos).add(delta);
        fill.target.position.copy(baseFillTgt).add(delta);
        rim.position.copy(baseRimPos).add(delta);
        rim.target.position.copy(baseRimTgt).add(delta);
        bounce.position.copy(baseBouncePos).add(delta);
        bounce.target.position.copy(baseBounceTgt).add(delta);
        if (goboSpot && baseSpotPos) goboSpot.position.copy(baseSpotPos).add(delta);
      } else {
        delta.set(0, 0, 0);
      }
      for (const pr of practicals) {
        pr.light.intensity = pr.baseIntensity * practicalScale;
        pr.halo?.update(time, { intensity: practicalScale });
        if (pr.bulb) pr.bulb.visible = practicalScale > 0.02;
      }
      if (goboSpot && baseSpotTarget) {
        goboSpot.target.position.set(
          baseSpotTarget.x + delta.x + (sweepAmp > 0 ? Math.sin(time * sweepSpeed) * sweepAmp * radius : 0),
          baseSpotTarget.y + delta.y,
          baseSpotTarget.z + delta.z + (sweepAmp > 0 ? Math.cos(time * sweepSpeed * 0.7) * sweepAmp * radius * 0.4 : 0)
        );
      }
    });
  }

  const handle = {
    group,
    key,
    fill,
    rim,
    bounce,
    goboSpot,
    practicals,
    setPracticals(scale = 1) {
      practicalScale = Math.max(0, Number(scale) || 0);
      for (const pr of practicals) {
        pr.light.intensity = pr.baseIntensity * practicalScale;
        pr.halo?.update(0, { intensity: practicalScale });
      }
      return handle;
    },
    dispose() {
      unsub?.();
      if (dimAmbientSun && 'environmentIntensity' in scene) {
        scene.environmentIntensity = prevEnvIntensity;
      }
      for (const pr of practicals) pr.halo?.dispose();
      goboTex?.dispose();
      for (const g of ownedGeos) g.dispose();
      for (const m of ownedMats) m.dispose();
      group.removeFromParent();
    }
  };
  if (typeof stage?.own === 'function') stage.own(handle);
  return handle;
}

function easeT(u, mode = 'smooth') {
  const t = Math.max(0, Math.min(1, u));
  if (mode === 'hold') return 0;
  if (mode === 'linear') return t;
  if (mode === 'cinema') return t * t * t * (t * (t * 6 - 15) + 10);
  return t * t * (3 - 2 * t);
}

function resolveKeyState(k, fallback) {
  const preset = k.look && LOOKS[k.look] ? LOOKS[k.look] : null;
  const base = preset ?? fallback;
  return {
    at: k.at ?? 0,
    ease: k.ease ?? 'smooth',
    hour: k.hour ?? base.hour ?? 14.5,
    cloud: k.cloud ?? base.cloud ?? 0.25,
    sunSide: k.sunSide ?? base.sunSide ?? 'front-left',
    sunScale: k.sunScale ?? base.sunScale ?? 0.9,
    hemiScale: k.hemiScale ?? base.hemiScale ?? 0.75,
    exposure: k.exposure ?? base.exposure ?? 1.0,
    contrast: k.contrast ?? base.contrast ?? 1.08,
    saturation: k.saturation ?? base.saturation ?? 0.95,
    warmth: k.warmth ?? base.warmth ?? 0.0,
    vignette: k.vignette ?? base.vignette ?? 0.14,
    fogColor: new Color(k.fogColor ?? base.fogColor ?? 0xd2d8de),
    fogDensity: k.fogDensity ?? base.fogDensity ?? 0.0022,
    airDensity: k.airDensity ?? null,
    airShafts: k.airShafts ?? null,
    practicals: k.practicals ?? 1.0,
    flash: k.flash ?? 0,
    eclipse: k.eclipse ?? 0
  };
}

/**
 * Pure deterministic, seek/scrub-safe dynamic lighting timeline for createStageRig().
 * Smoothly interpolates looks, hour, cloud cover, fog (with optional maxFogDensity cap for indoor scenes),
 * volumetric shafts/density, practical lamps, deterministic storm lightning flashes, and solar eclipses.
 */
export function lightTrack(rig, keys = [], { cameraAzimuth = 14, sculpt = null, maxFogDensity = Infinity } = {}) {
  if (!rig?.weather || !rig?.lens) throw TypeError('lightTrack requires a createStageRig() handle');
  if (!Array.isArray(keys) || !keys.length) throw TypeError('lightTrack requires a non-empty keys array');

  const basePreset = LOOKS[rig.look?.key] ?? LOOKS['overcast-studio'];
  const sorted = [...keys].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const resolved = [];
  let prev = basePreset;
  for (const k of sorted) {
    const st = resolveKeyState(k, prev);
    resolved.push(st);
    prev = st;
  }

  let boundSculpt = sculpt;
  const fogCap = Number.isFinite(maxFogDensity) && maxFogDensity >= 0 ? maxFogDensity : Infinity;
  const tmpFog = new Color();

  function seek(timeSec = 0) {
    const t = Number(timeSec) || 0;
    let a = resolved[0], b = resolved[0], u = 0;
    if (t <= resolved[0].at) {
      a = b = resolved[0]; u = 0;
    } else if (t >= resolved[resolved.length - 1].at) {
      a = b = resolved[resolved.length - 1]; u = 1;
    } else {
      for (let i = 0; i < resolved.length - 1; i++) {
        if (t >= resolved[i].at && t <= resolved[i + 1].at) {
          a = resolved[i]; b = resolved[i + 1];
          const span = Math.max(1e-4, b.at - a.at);
          u = easeT((t - a.at) / span, b.ease);
          break;
        }
      }
    }
    const mix = (x, y) => x + (y - x) * u;
    const hour = mix(a.hour, b.hour);
    const cloud = mix(a.cloud, b.cloud);
    const eclipse = mix(a.eclipse, b.eclipse);

    // Deterministic lightning flash pulse near any key with flash > 0
    let flashBoost = 0;
    for (const k of resolved) {
      if (k.flash > 0) {
        const dt = t - k.at;
        if (dt >= -0.05 && dt <= 0.75) {
          const decay = dt < 0 ? 1 + dt * 20 : Math.exp(-dt * 7.5);
          const doubleStrike = dt > 0.14 && dt < 0.28 ? 0.65 : 0;
          flashBoost = Math.max(flashBoost, k.flash * (decay + doubleStrike));
        }
      }
    }

    const yawA = yawForSun({ cameraAzimuth, side: a.sunSide, hour: a.hour });
    const yawB = yawForSun({ cameraAzimuth, side: b.sunSide, hour: b.hour });
    let dYaw = yawB - yawA;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;

    rig.weather.yaw = yawA + dYaw * u;
    if (rig.weather.keys?.length) {
      rig.weather.keys[0].hour = hour;
      rig.weather.keys[0].cloud = cloud;
    }
    rig.weather.sample(0);
    rig.rig?.setWeatherTime?.(0);

    const exp = Math.max(0.15, mix(a.exposure, b.exposure) * (1 - eclipse * 0.58) + flashBoost * 0.85);
    const contrast = mix(a.contrast, b.contrast) + eclipse * 0.12;
    const saturation = mix(a.saturation, b.saturation) * (1 - eclipse * 0.25);
    const warmth = mix(a.warmth, b.warmth) - eclipse * 0.28 - flashBoost * 0.22;
    const vignette = mix(a.vignette, b.vignette) + eclipse * 0.16;

    rig.lens.exposure = exp;
    rig.lens.grade?.set?.(contrast, saturation, warmth, vignette);

    if (rig.fog) {
      tmpFog.copy(a.fogColor).lerp(b.fogColor, u);
      if (eclipse > 0.01) tmpFog.lerp(new Color(0x101829), eclipse * 0.75);
      if (flashBoost > 0.05) tmpFog.lerp(new Color(0xdcebff), Math.min(0.6, flashBoost * 0.45));
      rig.fog.color.copy(tmpFog);
      rig.fog._saltLookFogColor = tmpFog.clone();
      rig.fog.density = Math.min(fogCap, mix(a.fogDensity, b.fogDensity));
    }

    if (rig.sun) {
      if (flashBoost > 0.05) {
        rig.sun.intensity = Math.max(rig.sun.intensity, 3.5 + flashBoost * 6.0);
        rig.sun.color.setHex(0xd8ecff);
      } else if (eclipse > 0.05) {
        rig.sun.intensity *= (1 - eclipse * 0.82);
      }
    }

    if (rig.air?.fog) {
      if (a.airDensity !== null || b.airDensity !== null) {
        const dA = a.airDensity ?? rig.air.fog.x;
        const dB = b.airDensity ?? rig.air.fog.x;
        rig.air.fog.x = Math.max(0, mix(dA, dB));
      }
      if (a.airShafts !== null || b.airShafts !== null) {
        const shA = a.airShafts ?? rig.air.fog.y;
        const shB = b.airShafts ?? rig.air.fog.y;
        rig.air.fog.y = Math.max(0, mix(shA, shB));
      }
    }

    const prac = mix(a.practicals, b.practicals);
    boundSculpt?.setPracticals?.(prac);

    return { time: t, hour, cloud, exposure: exp, eclipse, flash: flashBoost, practicals: prac };
  }

  return {
    keys: resolved,
    bindSculpt(s) { boundSculpt = s; return this; },
    seek
  };
}

const UP_Y = new Vector3(0, 1, 0);

/**
 * Smog-free, ultra-fast (<0.3ms, 1 draw call) localized volumetric light beam / god-ray cone.
 * Uses analytical Fresnel edge softening + drifting procedural 3D dust striations -- zero full-screen haze!
 * Ideal for window sunbeams, desk lamps, lighthouses, doorways, and theatrical spotlights.
 */
export function makeLightBeam(rigOrScene, {
  from = [0, 6, 0],
  to = [0, 0, 0],
  radiusTop = 0.25,
  radiusBottom = 2.4,
  color = null,
  kelvin = 3400,
  intensity = 0.42,
  dust = 0.35,
  dustSpeed = 0.28,
  angleFade = 2.2,
  softEnd = 0.18,
  additive = true,
  segments = 28
} = {}) {
  const stage = rigOrScene?.stage ?? (rigOrScene?.use && rigOrScene?.own ? rigOrScene : null);
  const scene = rigOrScene?.scene ?? (rigOrScene?.isObject3D ? rigOrScene : stage?.scene);
  if (!scene?.add) throw TypeError('makeLightBeam requires a createStageRig() handle, Stage, or Scene');

  const geo = new CylinderGeometry(Math.max(0.02, radiusTop), Math.max(0.05, radiusBottom), 1.0, segments, 1, true);
  // Shift geometry so y=0 is at `from` and y=-1 is at `to` (scaled by distance)
  geo.translate(0, -0.5, 0);

  const col = resolveColor(color, kelvin, 0xffe4b8);
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: additive ? AdditiveBlending : undefined,
    uniforms: {
      uColor: { value: col },
      uIntensity: { value: Math.max(0, Number(intensity) || 0) },
      uTime: { value: 0 },
      uDust: { value: Math.max(0, Number(dust) || 0) },
      uDustSpeed: { value: Number(dustSpeed) || 0.28 },
      uAngleFade: { value: Math.max(0.5, Number(angleFade) || 2.2) },
      uSoftEnd: { value: Math.max(0.02, Math.min(0.49, Number(softEnd) || 0.18)) }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNorm = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uIntensity, uTime, uDust, uDustSpeed, uAngleFade, uSoftEnd;
      varying vec3 vWorldPos;
      varying vec3 vWorldNorm;
      varying vec2 vUv;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }
      float vnoise3(vec3 x) {
        vec3 i = floor(x), f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
              mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
              mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y), f.z);
      }

      void main() {
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 viewDir = toCam / max(camDist, 1e-4);
        // Smooth Fresnel silhouette fade + graceful near-camera fade when walking inside the beam!
        float ndv = abs(dot(normalize(vWorldNorm), viewDir));
        float radial = pow(clamp(ndv, 0.0, 1.0), uAngleFade);
        float nearSoft = smoothstep(0.2, 1.5, camDist);
        // vUv.y = 1 at source (from), 0 at target (to)
        float alongTop = smoothstep(1.0, 1.0 - min(0.15, uSoftEnd * 0.6), vUv.y);
        float alongBot = smoothstep(0.0, uSoftEnd, vUv.y);
        float falloff = pow(clamp(vUv.y, 0.0, 1.0), 0.72) * 0.78 + 0.22;
        float axial = alongTop * alongBot * falloff;
        // Subtle volumetric streaks + drifting 3D dust motes
        float rays = 0.82 + 0.18 * sin(vUv.x * 37.699 + sin(vUv.x * 12.566) * 1.4);
        float dustMod = 1.0;
        if (uDust > 0.005) {
          vec3 p = vWorldPos * 0.75 + vec3(uTime * uDustSpeed * 0.3, -uTime * uDustSpeed, uTime * uDustSpeed * 0.2);
          float n1 = vnoise3(p);
          float n2 = vnoise3(p * 2.7 + 4.3);
          float motes = smoothstep(0.74, 0.96, n2) * 0.65;
          dustMod = mix(1.0, 0.65 + n1 * 0.65 + motes, clamp(uDust, 0.0, 1.0));
        }
        float alpha = radial * nearSoft * axial * rays * dustMod * uIntensity;
        if (alpha < 0.001) discard;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `
  });

  const mesh = new Mesh(geo, mat);
  mesh.name = 'SaltLightBeam';
  mesh.userData.noWarp = true;
  mesh.userData.noSwap = true;
  mesh.renderOrder = 4;

  const pFrom = new Vector3();
  const pTo = new Vector3();
  const dir = new Vector3();
  const beamDir = new Vector3(0, -1, 0);
  const tmpPt = new Vector3();
  const q = new Quaternion();
  let curLength = 1;
  const rTop = Math.max(0.01, Number(radiusTop) || 0.25);
  const rBot = Math.max(0.05, Number(radiusBottom) || 2.2);

  function readXYZ(v, fx, fy, fz) {
    let x, y, z;
    if (Array.isArray(v)) { x = Number(v[0]); y = Number(v[1]); z = Number(v[2]); }
    else if (v && typeof v === 'object') { x = Number(v.x); y = Number(v.y); z = Number(v.z); }
    else { return [fx, fy, fz]; }
    return [Number.isFinite(x) ? x : fx, Number.isFinite(y) ? y : fy, Number.isFinite(z) ? z : fz];
  }

  function setEndpoints(a, b) {
    const [ax, ay, az] = readXYZ(a, 0, 8, 0);
    const [bx, by, bz] = readXYZ(b, ax, ay - 8, az);
    pFrom.set(ax, ay, az);
    pTo.set(bx, by, bz);
    dir.subVectors(pFrom, pTo);
    const rawLen = dir.length();
    if (!Number.isFinite(rawLen) || rawLen < 1e-5) {
      dir.set(0, 1, 0);
      curLength = 0.05;
      pTo.copy(pFrom).addScaledVector(dir, -curLength);
    } else {
      curLength = Math.max(0.05, rawLen);
      dir.divideScalar(rawLen);
    }
    beamDir.copy(dir).negate();
    mesh.position.copy(pFrom);
    q.setFromUnitVectors(UP_Y, dir);
    mesh.quaternion.copy(q);
    mesh.scale.set(1, curLength, 1);
    return handle;
  }

  function aim(origin, direction, length = 18) {
    const [ox, oy, oz] = readXYZ(origin, 0, 0, 0);
    let [dx, dy, dz] = readXYZ(direction, 0, -1, 0);
    let mag = Math.hypot(dx, dy, dz);
    if (!Number.isFinite(mag) || mag < 1e-6) {
      dx = 0; dy = -1; dz = 0; mag = 1;
    }
    const L = Math.max(0.05, Number.isFinite(Number(length)) && Number(length) > 0 ? Number(length) : 18);
    return setEndpoints([ox, oy, oz], [ox + (dx / mag) * L, oy + (dy / mag) * L, oz + (dz / mag) * L]);
  }

  function contains(point) {
    const inten = mat.uniforms.uIntensity.value;
    if (!mesh.visible || inten <= 1e-4) return 0;
    if (point?.isObject3D) point.getWorldPosition(tmpPt);
    else if (point?.isVector3) tmpPt.copy(point);
    else if (Array.isArray(point)) tmpPt.set(point[0] ?? 0, point[1] ?? 0, point[2] ?? 0);
    else if (point && typeof point === 'object') tmpPt.set(point.x ?? 0, point.y ?? 0, point.z ?? 0);
    else return 0;

    tmpPt.sub(pFrom);
    const along = tmpPt.dot(beamDir);
    if (along < 0 || along > curLength) return 0;
    const t = along / curLength;
    const rad = rTop + (rBot - rTop) * t;
    const perpSq = Math.max(0, tmpPt.lengthSq() - along * along);
    if (perpSq >= rad * rad) return 0;
    const rNorm = Math.sqrt(perpSq) / Math.max(1e-4, rad);
    const radialSoft = 1 - rNorm * rNorm;
    const axialFalloff = 1 - t * 0.65;
    return Math.max(0, Math.min(1, radialSoft * axialFalloff * Math.min(1, inten)));
  }

  scene.add(mesh);
  let unsub = null;
  if (stage?.use) {
    unsub = stage.use(({ time }) => { mat.uniforms.uTime.value = time; });
  }

  const handle = {
    mesh,
    material: mat,
    uniforms: mat.uniforms,
    get cone() {
      return {
        from: pFrom.clone(),
        to: pTo.clone(),
        dir: beamDir.clone(),
        length: curLength,
        radiusTop: rTop,
        radiusBottom: rBot,
        intensity: mat.uniforms.uIntensity.value
      };
    },
    setEndpoints,
    aim,
    contains,
    setIntensity(v) { mat.uniforms.uIntensity.value = Math.max(0, Number(v) || 0); return handle; },
    setColor(c, k) { mat.uniforms.uColor.value.copy(resolveColor(c, k, 0xffe4b8)); return handle; },
    update(timeSec) { mat.uniforms.uTime.value = Number(timeSec) || 0; return handle; },
    dispose() {
      unsub?.();
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
    }
  };
  setEndpoints(from, to);
  if (typeof stage?.own === 'function') stage.own(handle);
  return handle;
}
