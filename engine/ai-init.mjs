// Fast offline starter scaffolder: node salt.mjs init [blank|interactive|narrative|minimal] [--mechanic dial|rail|path|button|draw] [--look NAME] [--scale tabletop|human|monument] [--force]
// Generates a domain-neutral, benchmark-compliant index.html, lean single-import src/main.js (using saltkit-webgl/create + createStageRig) and work/playtest.json in <20 ms.
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { LOOK_NAMES } from './looks.js';

export const TEMPLATES = Object.freeze(['blank', 'interactive', 'narrative', 'minimal']);
export const MECHANICS = Object.freeze(['dial', 'rail', 'path', 'button', 'draw']);
export const SCALES = Object.freeze({
  tabletop: { shadowBox: 10, lightDist: 30, fogMul: 1.5, cameraNear: 0.05, cameraFar: 400, groundSize: 120, repeat: 12 },
  human:    { shadowBox: 24, lightDist: 70, fogMul: 1.0, cameraNear: 0.1,  cameraFar: 1500, groundSize: 240, repeat: 18 },
  monument: { shadowBox: 72, lightDist: 180, fogMul: 0.45, cameraNear: 0.2, cameraFar: 2800, groundSize: 420, repeat: 28 },
  vista:    { shadowBox: 96, lightDist: 260, fogMul: 0.25, cameraNear: 0.35, cameraFar: 3000, groundSize: 800, repeat: 48 }
});

const LIGHT_LOOKS = new Set(['bleached-noon', 'golden-hour', 'overcast-studio', 'monochrome-ink']);

function buildIndexHtml(mechanic = 'dial', template = 'blank', look = 'overcast-studio') {
  const isLight = LIGHT_LOOKS.has(look);
  const hintMap = {
    dial: 'Turn the dial or use Left / Right Arrow keys',
    rail: 'Drag the frame forward / back or use Up / Down Arrow keys',
    path: 'Drag the sled along the path or use Up / Down Arrow keys',
    button: 'Click the switch to advance states',
    draw: 'Click and drag across the floor to draw (press Z to undo)'
  };
  const hint = template === 'blank' || template === 'minimal'
    ? ''
    : template === 'narrative'
      ? 'Click anywhere to continue'
      : (hintMap[mechanic] ?? hintMap.dial);

  const bg = isLight ? '#ece7df' : '#111316';
  const fg = isLight ? '#181a1d' : '#f4f1ea';
  const scrim = isLight ? 'rgba(242, 238, 230, 0.72)' : 'rgba(14, 16, 19, 0.72)';
  const cardBg = isLight ? 'rgba(250, 248, 244, 0.92)' : 'rgba(18, 20, 24, 0.88)';
  const cardBorder = isLight ? 'rgba(24, 26, 29, 0.18)' : 'rgba(244, 241, 234, 0.22)';
  const btnBg = isLight ? '#181a1d' : '#e85d35';
  const btnHover = isLight ? '#31363d' : '#f26c44';
  const ctrlBg = isLight ? 'rgba(250, 248, 244, 0.82)' : 'rgba(15, 17, 20, 0.72)';
  const ctrlHover = isLight ? 'rgba(255, 255, 255, 0.96)' : 'rgba(40, 44, 52, 0.9)';
  const capBg = isLight ? 'rgba(24, 26, 29, 0.86)' : 'rgba(12, 14, 17, 0.82)';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Salt Experience</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: ${bg}; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: ${fg}; }
    #stage { display: block; width: 100%; height: 100%; }
    #start-screen { position: fixed; inset: 0; display: grid; place-items: center; background: ${scrim}; backdrop-filter: blur(6px); z-index: 20; transition: opacity 0.35s ease; }
    #start-screen.hidden { opacity: 0; pointer-events: none; }
    .start-card { text-align: center; padding: 28px 36px; border: 1px solid ${cardBorder}; background: ${cardBg}; max-width: 480px; }
    .start-card h1 { margin: 0 0 10px; font-size: 28px; letter-spacing: 0.08em; text-transform: uppercase; }
    .start-card p { margin: 0 0 20px; font-size: 14px; opacity: 0.82; line-height: 1.5; }
    #start-btn { padding: 12px 28px; font-size: 15px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; border: 0; background: ${btnBg}; color: #fff; cursor: pointer; }
    #start-btn:hover { background: ${btnHover}; }
    /* pointer-events: none on HUD text overlays so canvas drags/clicks are never blocked */
    #caption { position: fixed; left: 50%; bottom: 64px; transform: translateX(-50%); max-width: min(880px, 88vw); padding: 12px 22px; background: ${capBg}; color: #f6f4ef; font-size: 24px; font-weight: 500; line-height: 1.38; text-align: center; pointer-events: none; opacity: 0; transition: opacity 0.2s; z-index: 10; }
    #caption.show { opacity: 1; }
    #hint { position: fixed; left: 50%; bottom: 124px; transform: translateX(-50%); padding: 7px 14px; border: 1px solid ${cardBorder}; background: ${ctrlBg}; color: ${fg}; font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; pointer-events: none; opacity: 0; transition: opacity 0.3s; z-index: 10; }
    #hint.show { opacity: 1; }
    #controls { position: fixed; right: 16px; bottom: 14px; display: flex; gap: 6px; z-index: 15; }
    #controls button { padding: 7px 12px; font-size: 12px; letter-spacing: 0.05em; text-transform: uppercase; border: 1px solid ${cardBorder}; background: ${ctrlBg}; color: ${fg}; cursor: pointer; }
    #controls button:hover { background: ${ctrlHover}; }
    #boot-bar-wrap { width: 100%; height: 4px; background: ${cardBorder}; margin: 0 0 12px; overflow: hidden; display: none; }
    #boot-bar-wrap.active { display: block; }
    #boot-bar { width: 0%; height: 100%; background: ${btnBg}; transition: width 0.2s ease; }
    #boot-status { font-size: 12px; opacity: 0.72; margin: 0 0 14px; min-height: 16px; }
    #boot-fallback { display: none; margin-top: 12px; padding-top: 12px; border-top: 1px solid ${cardBorder}; font-size: 12px; }
    #boot-fallback.show { display: block; }
    #boot-fallback button { margin: 6px 4px 0; padding: 6px 12px; font-size: 11px; text-transform: uppercase; border: 1px solid ${cardBorder}; background: ${ctrlBg}; color: ${fg}; cursor: pointer; }
    #settings-panel { position: fixed; right: 16px; bottom: 56px; width: 268px; padding: 14px 16px; border: 1px solid ${cardBorder}; background: ${cardBg}; color: ${fg}; z-index: 18; display: none; font-size: 12px; }
    #settings-panel.open { display: block; }
    #settings-panel h3 { margin: 0 0 10px; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.85; }
    #settings-panel label { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin: 7px 0; }
    #settings-panel select, #settings-panel input[type="range"] { width: 132px; }
  </style>
</head>
<body>
  <canvas id="stage"></canvas>
  <div id="start-screen">
    <div class="start-card">
      <h1>Untitled Piece</h1>
      <p>Replace this neutral shell with your original world, voice and interaction.</p>
      <div id="boot-bar-wrap"><div id="boot-bar"></div></div>
      <div id="boot-status"></div>
      <button id="start-btn" type="button">Begin</button>
      <div id="boot-fallback">
        <div id="boot-error-msg">Loading is taking longer than expected.</div>
        <button id="btn-retry" type="button">Retry</button>
        <button id="btn-eco-reload" type="button">Open in Eco Mode</button>
      </div>
    </div>
  </div>
  <div id="hint">${hint}</div>
  <div id="caption"></div>
  <div id="settings-panel" aria-label="Render and Audio Settings">
    <h3>Quality &amp; Mix</h3>
    <label>Render Mode
      <select id="sel-mode">
        <option value="performance">Performance (60)</option>
        <option value="cinema">Cinema</option>
        <option value="cinema30">Cinema 30</option>
        <option value="eco">Eco (Fast)</option>
      </select>
    </label>
    <label>Master <input id="mix-master" type="range" min="0" max="1" step="0.05" value="0.85" /></label>
    <label>Voice  <input id="mix-voice" type="range" min="0" max="1" step="0.05" value="1" /></label>
    <label>Music  <input id="mix-music" type="range" min="0" max="1" step="0.05" value="1" /></label>
    <label>SFX    <input id="mix-sfx" type="range" min="0" max="1" step="0.05" value="1" /></label>
  </div>
  <div id="controls">
    <button id="btn-settings" type="button">Settings</button>
    <button id="btn-pause" type="button">Pause</button>
    <button id="btn-mute" type="button">Mute</button>
    <button id="btn-restart" type="button">Restart</button>
    <button id="btn-fullscreen" type="button">Fullscreen</button>
  </div>
  <script>
    (function () {
      const barWrap = document.getElementById('boot-bar-wrap');
      const bar = document.getElementById('boot-bar');
      const status = document.getElementById('boot-status');
      const fb = document.getElementById('boot-fallback');
      const errMsg = document.getElementById('boot-error-msg');
      let booted = false;
      window.__saltBootProgress = function (ratio, label) {
        barWrap.classList.add('active');
        const pct = Math.max(0, Math.min(100, Math.round((Number(ratio) || 0) * 100)));
        bar.style.width = pct + '%';
        if (label != null) status.textContent = label;
        if (pct >= 100) { booted = true; fb.classList.remove('show'); }
      };
      const showFallback = function (msg) {
        if (booted) return;
        errMsg.textContent = msg;
        fb.classList.add('show');
      };
      window.addEventListener('error', function (e) { showFallback('Boot error: ' + (e.message || 'WebGL unavailable')); });
      window.addEventListener('unhandledrejection', function (e) { showFallback('Boot error: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason || 'failed'))); });
      document.getElementById('stage').addEventListener('webglcontextlost', function (e) {
        e.preventDefault();
        booted = false;
        document.getElementById('start-screen').classList.remove('hidden');
        showFallback('WebGL context lost - reload or switch to Eco Mode.');
      });
      setTimeout(function () {
        if (!booted && !window.__saltReady && !window.__saltStage) showFallback('Scene is still initializing. You can retry or switch to Eco Mode.');
      }, 12000);
      document.getElementById('btn-retry').addEventListener('click', function () { location.reload(); });
      document.getElementById('btn-eco-reload').addEventListener('click', function () {
        const u = new URL(location.href);
        u.searchParams.set('mode', 'eco');
        location.href = u.toString();
      });
      const panel = document.getElementById('settings-panel');
      document.getElementById('btn-settings').addEventListener('click', function () { panel.classList.toggle('open'); });
      let hudPill = null, hudTimer = null;
      const toggleTelemetry = function () {
        if (!hudPill) {
          hudPill = document.createElement('div');
          hudPill.id = 'salt-f3-hud';
          hudPill.style.cssText = 'position:fixed;top:12px;right:12px;padding:6px 10px;border-radius:8px;background:rgba(10,12,16,.82);color:#d7efe2;font:600 12px/1.35 ui-monospace,monospace;pointer-events:none;z-index:25;border:1px solid rgba(255,255,255,.15);display:none;';
          document.body.appendChild(hudPill);
        }
        const show = hudPill.style.display === 'none';
        hudPill.style.display = show ? 'block' : 'none';
        if (hudTimer) { clearInterval(hudTimer); hudTimer = null; }
        if (show) {
          hudTimer = setInterval(function () {
            const r = window.__saltStage && window.__saltStage.report ? window.__saltStage.report() : null;
            if (!r) return;
            const g = r.gpu && r.gpu.p50 != null ? r.gpu.p50.toFixed(1) + 'ms' : 'n/a';
            const mode = (document.getElementById('sel-mode') && document.getElementById('sel-mode').value) || 'auto';
            hudPill.textContent = Math.round(r.fps || 0) + ' FPS | GPU ' + g + ' | s=' + (r.scale || 1).toFixed(2) + ' | ' + mode + ' | D:' + (r.draws || 0) + ' T:' + Math.round((r.triangles || 0) / 1000) + 'k';
          }, 350);
        }
      };
      window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') panel.classList.toggle('open');
        if (e.key === 'F3') { e.preventDefault(); toggleTelemetry(); }
        if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
          const rig = window.__saltRig;
          if (rig && typeof rig.photo === 'function') {
            e.preventDefault();
            Promise.resolve(rig.photo({ samples: 16 })).then(function (out) {
              const url = typeof out === 'string' ? out : (out && out.blob ? URL.createObjectURL(out.blob) : (out && out.dataUrl ? out.dataUrl : null));
              if (!url) return;
              const a = document.createElement('a');
              a.href = url;
              a.download = 'salt-photo-' + Date.now() + '.png';
              a.click();
              if (out && out.blob) setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
            }).catch(function () {});
          }
        }
      });
      const selMode = document.getElementById('sel-mode');
      const urlMode = new URLSearchParams(location.search).get('mode');
      if (urlMode && ['performance', 'cinema', 'cinema30', 'eco'].includes(urlMode)) selMode.value = urlMode;
      selMode.addEventListener('change', function () {
        if (window.__saltRig && typeof window.__saltRig.mode === 'function') window.__saltRig.mode(selMode.value);
        else if (window.__saltStage && typeof window.__saltStage.setMode === 'function') window.__saltStage.setMode(selMode.value);
      });
      const bindBus = function (id, groups) {
        const el = document.getElementById(id);
        el.addEventListener('input', function () {
          const v = Number(el.value);
          const set = window.__saltMixers;
          if (!set) return;
          for (const m of set) {
            if (groups === 'master') m.volume?.(v, 0.04);
            else for (const g of groups) m.fade?.(g, v, 0.04);
          }
        });
      };
      bindBus('mix-master', 'master');
      bindBus('mix-voice', ['speech', 'voice']);
      bindBus('mix-music', ['music']);
      bindBus('mix-sfx', ['sfx', 'world', 'ambience']);
    })();
  </script>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
}

function buildMainBlank(look, scaleName, scalePreset) {
  return `import { Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { createStageRig, Mixer } from 'saltkit-webgl/create';

const startScreen = document.getElementById('start-screen');
const captionEl = document.getElementById('caption');
export const showCaption = text => { captionEl.textContent = text; captionEl.classList.toggle('show', !!text); };

// One-line calibrated Stage + LensPass + Glare + CameraShake + WeatherCycle + Sky + Lights + Fog + QA globals!
const urlMode = new URLSearchParams(location.search).get('mode');
const rig = createStageRig({
  canvas: document.getElementById('stage'),
  look: ${JSON.stringify(look)},
  scale: ${JSON.stringify(scaleName)},
  ...(urlMode && ['performance', 'cinema', 'cinema30', 'eco'].includes(urlMode) ? { mode: urlMode } : {})
});
window.__saltRig = rig;
const { stage, scene, camera } = rig;
camera.position.set(0, 2.2, 10);
camera.lookAt(0, 1.8, 0);

// Clean neutral horizon floor - replace or build your original world right here!
const ground = new Mesh(
  stage.own(new PlaneGeometry(${scalePreset.groundSize}, ${scalePreset.groundSize}, 48, 48)),
  stage.own(new MeshStandardMaterial({ color: 0xd0c9be, roughness: 0.88, metalness: 0.02 }))
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const audio = stage.own(new Mixer({ volume: 0.85, duck: 0.28 }).arm());

// Register your hero objects here so capture.mjs checks framing & overlap automatically!
window.__saltSubjects = {};
window.__saltScrub = p => { void p; };

document.getElementById('start-btn').addEventListener('click', () => startScreen.classList.add('hidden'));
document.getElementById('btn-pause').addEventListener('click', () => {
  const next = !stage.paused;
  stage.pause(next);
  audio.pause(next);
  document.getElementById('btn-pause').textContent = next ? 'Resume' : 'Pause';
});
document.getElementById('btn-mute').addEventListener('click', () => {
  const next = !audio.muted;
  audio.mute(next);
  document.getElementById('btn-mute').textContent = next ? 'Unmute' : 'Mute';
});
document.getElementById('btn-restart').addEventListener('click', () => window.__saltScrub(0));
document.getElementById('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});

await rig.warmup();
rig.start(() => {
  audio.update(camera);
});
`;
}

function buildMainDraw(look, scaleName, scalePreset) {
  return `import { BoxGeometry, Group, Mesh } from 'three';
import {
  createStageRig, makePlasterMaterial, GroundCanvas, StrokePad,
  Mixer, FoleySynth, applyCameraPose, frameLiveBounds, frameShot
} from 'saltkit-webgl/create';

const canvas = document.getElementById('stage');
const startScreen = document.getElementById('start-screen');
const captionEl = document.getElementById('caption');
const hintEl = document.getElementById('hint');
const showCaption = text => { captionEl.textContent = text; captionEl.classList.toggle('show', !!text); };

const rig = createStageRig({ canvas, look: ${JSON.stringify(look)}, scale: ${JSON.stringify(scaleName)}, cameraAzimuth: 12 });
const { stage, scene, camera, shake } = rig;

const groundCanvas = stage.own(new GroundCanvas({
  size: ${Math.min(240, scalePreset.groundSize)}, resolution: 1024, segments: 64, baseColor: '#cec5b6', bumpScale: 0.2
}));
scene.add(groundCanvas.mesh);

const wallMat = stage.own(makePlasterMaterial({ color: '#ddd4c5', repeat: [2, 2] }));
const createdGroup = new Group();
scene.add(createdGroup);
const wallGeo = stage.own(new BoxGeometry(1, 2.2, 0.32));

const openPose = frameShot({ center: [0, 1.5, -6], size: [14, 4, 14] }, { scale: 'ws', angle: 'high-angle', pitch: 24, azimuth: 12 });
applyCameraPose(camera, openPose);

const audio = stage.own(new Mixer({ volume: 0.85, duck: 0.28 }).arm());
const foley = stage.own(new FoleySynth({ mixer: audio, volume: 0.6 }));

const captions = [
  'Draw freely across the floor - every stroke shapes the space.',
  'First mark laid. Keep drawing, or press Z to undo.',
  'Second mark laid. Your state history grows with each gesture.',
  'Three marks complete - framing the whole creation.'
];
showCaption(captions[0]);

let revealTrack = null, revealTime = 0;
const pad = stage.own(new StrokePad({
  camera, domElement: canvas, scene,
  planeY: 0, maxDistance: 65, straighten: true, previewColor: 0xd94b2b,
  carve: { ground: groundCanvas },
  onStart: () => hintEl.classList.remove('show'),
  onEnd(stroke) {
    const wall = new Mesh(wallGeo, wallMat);
    wall.position.set(stroke.mid.x, 1.1, stroke.mid.z);
    wall.scale.set(Math.max(0.5, stroke.length), 1, 1);
    wall.rotation.y = -Math.atan2(stroke.dir.z, stroke.dir.x);
    wall.castShadow = true; wall.receiveShadow = true;
    createdGroup.add(wall);
    shake.impact(0.18); foley.hit('concrete', 0.72);
    const n = pad.strokes.length;
    showCaption(captions[Math.min(n, captions.length - 1)]);
    if (n >= 3) {
      const framed = frameLiveBounds(createdGroup, { from: openPose, pitch: 66, duration: 2.5 });
      revealTrack = framed.reveal?.track ?? null;
      revealTime = 0;
    }
  },
  onUndo() {
    if (createdGroup.children.length) createdGroup.remove(createdGroup.children[createdGroup.children.length - 1]);
    revealTrack = null; applyCameraPose(camera, openPose);
    showCaption(captions[Math.min(pad.strokes.length, captions.length - 1)]);
  },
  onClear() {
    while (createdGroup.children.length) createdGroup.remove(createdGroup.children[0]);
    revealTrack = null; applyCameraPose(camera, openPose);
    showCaption(captions[0]);
  }
}));

window.__saltStrokes = pad;
window.__saltSubjects = { created: createdGroup };
window.addEventListener('keydown', e => { if (e.key === 'z' || e.key === 'Z') pad.undo(); });

document.getElementById('start-btn').addEventListener('click', () => { startScreen.classList.add('hidden'); hintEl.classList.add('show'); });
document.getElementById('btn-pause').addEventListener('click', () => {
  const next = !stage.paused; stage.pause(next); audio.pause(next); foley.setPaused(next);
  document.getElementById('btn-pause').textContent = next ? 'Resume' : 'Pause';
});
document.getElementById('btn-mute').addEventListener('click', () => {
  const next = !audio.muted; audio.mute(next);
  document.getElementById('btn-mute').textContent = next ? 'Unmute' : 'Mute';
});
document.getElementById('btn-restart').addEventListener('click', () => pad.clear());
document.getElementById('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});

await rig.warmup();
rig.start(dt => {
  if (revealTrack) {
    revealTime = Math.min(2.5, revealTime + dt);
    revealTrack.sample(camera, revealTime);
  }
  audio.update(camera);
});
`;
}

function buildMainInteractive(look, scaleName, scalePreset, mechanic = 'dial') {
  if (mechanic === 'draw') return buildMainDraw(look, scaleName, scalePreset);
  const isPath = mechanic === 'path';
  const isRail = mechanic === 'rail';
  const isButton = mechanic === 'button';
  const threeImports = isRail
    ? 'BoxGeometry, Group, Mesh, PlaneGeometry'
    : isPath
      ? 'BoxGeometry, Group, Mesh'
      : isButton
        ? 'BoxGeometry, CylinderGeometry, Group, Mesh, PlaneGeometry'
        : 'BoxGeometry, CylinderGeometry, Group, Mesh, PlaneGeometry, TorusGeometry';

  const saltImports = [
    'createStageRig', 'makeBrushedMetal', 'makeConcreteMaterial',
    ...(isPath ? ['GroundCanvas'] : []),
    'Director', 'Mixer', 'FoleySynth', 'choreograph', 'GrabRig', 'makeSign3D'
  ].join(', ');

  const matDecls = isRail
    ? `const floorMat = stage.own(makeConcreteMaterial({ tint: '#c4beb4', repeat: [${scalePreset.repeat}, ${scalePreset.repeat}], cracks: 0.2, wear: 0.28 }));\nconst brassMat = stage.own(makeBrushedMetal({ color: '#c4964c', roughness: 0.34, metalness: 0.86, scratches: 0.4 }));\nconst steelMat = stage.own(makeBrushedMetal({ color: '#454a52', roughness: 0.46, metalness: 0.78 }));`
    : isPath
      ? `const plinthMat = stage.own(makeConcreteMaterial({ tint: '#bcb6ad', repeat: [2, 2], panels: [2, 2], cracks: 0.15 }));\nconst brassMat = stage.own(makeBrushedMetal({ color: '#c4964c', roughness: 0.34, metalness: 0.86, scratches: 0.4 }));`
      : `const floorMat = stage.own(makeConcreteMaterial({ tint: '#c4beb4', repeat: [${scalePreset.repeat}, ${scalePreset.repeat}], cracks: 0.2, wear: 0.28 }));\nconst plinthMat = stage.own(makeConcreteMaterial({ tint: '#bcb6ad', repeat: [2, 2], panels: [2, 2], cracks: 0.15 }));\nconst brassMat = stage.own(makeBrushedMetal({ color: '#c4964c', roughness: 0.34, metalness: 0.86, scratches: 0.4 }));\nconst steelMat = stage.own(makeBrushedMetal({ color: '#454a52', roughness: 0.46, metalness: 0.78 }));`;

  const groundDecl = isPath
    ? `const groundCanvas = stage.own(new GroundCanvas({ size: ${Math.min(240, scalePreset.groundSize)}, resolution: 1024, segments: 64, baseColor: '#c9bfb0', bumpScale: 0.22 }));\nscene.add(groundCanvas.mesh);`
    : `const ground = new Mesh(stage.own(new PlaneGeometry(${scalePreset.groundSize}, ${scalePreset.groundSize}, 64, 64)), floorMat);\nground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;\nscene.add(ground);`;

  const rigDecl = isRail ? `
const railLeft = new Mesh(stage.own(new BoxGeometry(0.14, 0.14, 15)), steelMat);
const railRight = railLeft.clone();
railLeft.position.set(-2.4, 0.07, -6.5); railRight.position.set(2.4, 0.07, -6.5);
scene.add(railLeft, railRight);

const handleGroup = new Group();
handleGroup.position.set(0, 1.35, 0.5);
const postL = new Mesh(stage.own(new BoxGeometry(0.32, 2.7, 0.36)), steelMat);
const postR = postL.clone();
postL.position.x = -2.4; postR.position.x = 2.4;
const beam = new Mesh(stage.own(new BoxGeometry(5.2, 0.42, 0.42)), brassMat);
beam.position.y = 1.25;
for (const m of [postL, postR, beam]) { m.castShadow = true; m.receiveShadow = true; }
handleGroup.add(postL, postR, beam);
scene.add(handleGroup);`
    : isPath ? `
const pathCurve = [[0, 0.7, 3.5], [2.2, 0.7, -1.5], [-1.8, 0.7, -7.5], [0.6, 0.7, -13.5]];
const handleGroup = new Group();
const sled = new Mesh(stage.own(new BoxGeometry(2.8, 1.4, 0.9)), plinthMat);
const cap = new Mesh(stage.own(new BoxGeometry(2.9, 0.24, 0.96)), brassMat);
cap.position.y = 0.82;
for (const m of [sled, cap]) { m.castShadow = true; m.receiveShadow = true; }
handleGroup.add(sled, cap);
scene.add(handleGroup);`
    : isButton ? `
const plinth = new Mesh(stage.own(new BoxGeometry(2.6, 1.2, 1.6)), plinthMat);
plinth.position.set(0, 0.6, 0.6); plinth.castShadow = true; plinth.receiveShadow = true;
scene.add(plinth);
const handleGroup = new Group();
handleGroup.position.set(0, 1.45, 0.6);
const switchCap = new Mesh(stage.own(new CylinderGeometry(0.65, 0.74, 0.42, 32)), brassMat);
switchCap.castShadow = true; switchCap.receiveShadow = true;
handleGroup.add(switchCap);
scene.add(handleGroup);`
    : `
const plinth = new Mesh(stage.own(new CylinderGeometry(1.5, 1.7, 1.2, 32)), plinthMat);
plinth.position.set(0, 0.6, 0); plinth.castShadow = true; plinth.receiveShadow = true;
scene.add(plinth);

const handleGroup = new Group();
handleGroup.position.set(0, 1.85, 0.65);
const wheel = new Mesh(stage.own(new TorusGeometry(0.75, 0.11, 18, 42)), brassMat);
const hub = new Mesh(stage.own(new CylinderGeometry(0.24, 0.24, 0.22, 24)), steelMat);
hub.rotation.x = Math.PI / 2;
const pointer = new Mesh(stage.own(new BoxGeometry(0.12, 0.68, 0.12)), brassMat);
pointer.position.y = 0.36;
for (const m of [wheel, hub, pointer]) { m.castShadow = true; m.receiveShadow = true; }
handleGroup.add(wheel, hub, pointer);
scene.add(handleGroup);`;

  const grabAddCode = isRail ? `const controlHandle = grab.add(handleGroup, {
  mode: 'rail', axis: [0, 0, -1], min: 0, max: 13, weight: 0.45,
  screenAxis: 'up', pixelsPerRange: 320,
  detents: [0, 0.33, 0.66, 1.0], keys: ['ArrowUp', 'ArrowDown'],
  onStart: () => hintEl.classList.remove('show'),
  onDetent: () => { shake.impact(0.14); foley.hit('latch', 0.65); }
});`
    : isPath ? `const controlHandle = grab.add(handleGroup, {
  mode: 'path', curve: pathCurve, alignToTangent: true,
  screenAxis: 'up', pixelsPerRange: 340, weight: 0.45,
  carve: { ground: groundCanvas, width: 2.6, teeth: 5, depth: 0.85, color: '#6e5c45', opacity: 0.82 },
  detents: [0, 0.33, 0.66, 1.0], keys: ['ArrowUp', 'ArrowDown'],
  onStart: () => hintEl.classList.remove('show'),
  onDetent: () => { shake.impact(0.14); foley.hit('concrete', 0.72); }
});`
    : isButton ? `let stepProgress = 0;
const controlHandle = grab.add(handleGroup, {
  mode: 'button',
  onPress: () => {
    hintEl.classList.remove('show');
    stepProgress = stepProgress >= 0.99 ? 0 : Math.min(1, stepProgress + 0.34);
    handleGroup.position.y = 1.32;
    setTimeout(() => { handleGroup.position.y = 1.45; }, 120);
    shake.impact(0.22); foley.hit('piston', 0.78);
  }
});`
    : `const controlHandle = grab.add(handleGroup, {
  mode: 'dial', axis: [0, 0, -1], normal: [0, 0, 1],
  min: 0, max: Math.PI * 1.4, weight: 0.4,
  detents: [0, 0.33, 0.66, 1.0], keys: ['ArrowRight', 'ArrowLeft'],
  onStart: () => hintEl.classList.remove('show'),
  onDetent: () => { shake.impact(0.12); foley.hit('latch', 0.65); }
});`;

  const progressExpr = isButton ? 'stepProgress' : 'controlHandle.progress';
  const scrubBody = isButton
    ? 'stepProgress = p; film.scrub(p * 10);'
    : isPath
      ? 'controlHandle.setProgress(p, true); controlHandle.carveTo(p); film.scrub(p * 10);'
      : 'controlHandle.setProgress(p, true); film.scrub(p * 10);';
  const restartBody = isButton
    ? 'stepProgress = 0; film.seek(0);'
    : isPath
      ? 'controlHandle.setProgress(0, true); groundCanvas.clear(); film.seek(0);'
      : 'controlHandle.setProgress(0, true); film.seek(0);';
  const subjectKey = isRail ? 'frame' : isPath ? 'sled' : isButton ? 'switch' : 'dial';
  const signZ = isRail || isPath ? -11 : -2.6;
  const signY = isRail || isPath ? 5.2 : 3.6;
  const shotCenter = isRail || isPath ? '[0, 2.5, -3.2]' : '[0, 2.2, -0.6]';
  const shotSize = isRail || isPath ? '[8.5, 5.4, 9.0]' : '[6.8, 3.8, 4.5]';

  return `import { ${threeImports} } from 'three';
import { ${saltImports} } from 'saltkit-webgl/create';

const canvas = document.getElementById('stage');
const startScreen = document.getElementById('start-screen');
const captionEl = document.getElementById('caption');
const hintEl = document.getElementById('hint');

const rig = createStageRig({ canvas, look: ${JSON.stringify(look)}, scale: ${JSON.stringify(scaleName)}, cameraAzimuth: 14 });
const { stage, scene, camera, lens, glare, shake } = rig;

${matDecls}
${groundDecl}
${rigDecl}

const sign = stage.own(makeSign3D('STUDIO 01', { height: 0.9, depth: 0.22, color: 0x22252a, roughness: 0.68, style: 'condensed' }));
sign.group.position.set(0, ${signY}, ${signZ});
scene.add(sign.group);

const audio = stage.own(new Mixer({ volume: 0.85, duck: 0.28 }).arm());
const foley = stage.own(new FoleySynth({ mixer: audio, volume: 0.6 }));

const grab = stage.own(new GrabRig({
  camera, domElement: canvas, hintAfter: 4,
  onHint: () => hintEl.classList.add('show')
}));
${grabAddCode}

const seq = choreograph({
  aspect: 16 / 9, minY: 0.5,
  shots: [
    { id: 'open', duration: 5, subject: { center: ${shotCenter}, size: ${shotSize} }, scale: 'mws', angle: 'eye-level', composition: 'center', azimuth: 14, move: { type: 'push-in', toScale: 'ms' } },
    { id: 'arc', duration: 5, cut: false, subject: { center: ${shotCenter}, size: ${shotSize} }, scale: 'ws', angle: 'high-angle', pitch: 18, composition: 'center', azimuth: -18, move: 'static' }
  ]
});

const film = stage.own(new Director({
  main: {
    duration: 10,
    camera: seq.track,
    captions: [
      { at: 0, end: 3.3, text: 'State 1 - interact with the mechanism to drive the scene.' },
      { at: 3.3, end: 6.7, text: 'State 2 - visitor-driven Director responds in both directions.' },
      { at: 6.7, end: 10.1, text: 'State 3 - replace this shell with your original world.' }
    ],
    sample(t) {
      const p = t / 10;
      sign.setText(p < 0.34 ? 'STUDIO 01' : p < 0.68 ? 'STATE 02' : 'STATE 03');
    }
  }
}, {
  camera, mixer: audio,
  driver: () => ${progressExpr} * 10,
  driverDamping: 8,
  onCaption: text => { captionEl.textContent = text; captionEl.classList.toggle('show', !!text); },
  onCut: () => { lens.cut(); glare.cut(); shake.cut(); }
}));
window.__saltDirector = film;
window.__saltSubjects = { ${subjectKey}: handleGroup, sign: sign.group };
window.__saltScrub = p => { ${scrubBody} };

document.getElementById('start-btn').addEventListener('click', () => startScreen.classList.add('hidden'));
document.getElementById('btn-pause').addEventListener('click', () => {
  const next = !stage.paused;
  stage.pause(next); film.pause(next); audio.pause(next); foley.setPaused(next);
  document.getElementById('btn-pause').textContent = next ? 'Resume' : 'Pause';
});
document.getElementById('btn-mute').addEventListener('click', () => {
  const next = !audio.muted;
  audio.mute(next);
  document.getElementById('btn-mute').textContent = next ? 'Unmute' : 'Mute';
});
document.getElementById('btn-restart').addEventListener('click', () => { ${restartBody} });
document.getElementById('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});

await rig.warmup();
film.play('main');
rig.start(dt => {
  grab.update(dt);
  foley.scrape(controlHandle.speed, { material: '${isPath ? 'concrete' : 'steel'}' });
  film.advance(dt);
  audio.update(camera);
});
`;
}

function buildMainNarrative(look, scaleName) {
  return `import { BoxGeometry, Mesh, PlaneGeometry } from 'three';
import {
  createStageRig, makePlasterMaterial, Director, Mixer, choreograph, makeSign3D
} from 'saltkit-webgl/create';

const canvas = document.getElementById('stage');
const startScreen = document.getElementById('start-screen');
const captionEl = document.getElementById('caption');
const hintEl = document.getElementById('hint');

const rig = createStageRig({ canvas, look: ${JSON.stringify(look)}, scale: ${JSON.stringify(scaleName)}, cameraAzimuth: 20 });
const { stage, scene, camera, lens, glare, shake } = rig;

const ground = new Mesh(stage.own(new PlaneGeometry(260, 260)), stage.own(makePlasterMaterial({ color: '#ddd4c5', repeat: [18, 18] })));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
const monolith = new Mesh(stage.own(new BoxGeometry(3.2, 6.0, 1.4)), stage.own(makePlasterMaterial({ color: '#b5aca0', repeat: [2, 3] })));
monolith.position.set(0, 3, 0); monolith.castShadow = true; monolith.receiveShadow = true;
const sign = stage.own(makeSign3D('ACT ONE', { height: 0.9, depth: 0.2, color: 0xd94b2b }));
sign.group.position.set(0, 7.1, 0);
scene.add(ground, monolith, sign.group);

const act1Seq = choreograph({
  aspect: 16 / 9, minY: 0.5,
  shots: [
    { id: 'est', duration: 5, subject: monolith, scale: 'ws', angle: 'low-angle', composition: 'right-third', azimuth: 20, move: { type: 'push-in', toScale: 'mws' } },
    { id: 'arc', duration: 5, subject: monolith, scale: 'ms', angle: 'eye-level', composition: 'left-third', azimuth: -20, move: { type: 'orbit', degrees: 35 } }
  ]
});
const act2Seq = choreograph({
  aspect: 16 / 9, minY: 0.5,
  shots: [
    { id: 'turn', duration: 8, subject: monolith, scale: 'mws', angle: 'hero', composition: 'center', azimuth: 35, move: { type: 'dolly-zoom', fromFocalLength: 32, toFocalLength: 75 } }
  ]
});

const audio = stage.own(new Mixer({ volume: 0.85, duck: 0.28 }).arm());
const film = stage.own(new Director({
  act1: {
    duration: 10, camera: act1Seq.track,
    enter() { sign.setText('ACT ONE'); hintEl.classList.remove('show'); },
    captions: [
      { at: 0.4, end: 4.5, text: 'Act 1 establishing beat - load voice & score via Mixer.' },
      { at: 5.0, end: 9.5, text: 'Click anywhere or wait to continue to Act 2.' }
    ],
    gates: [{
      at: 6.5, id: 'act1-gate',
      hintAfter: 3, onHint: () => { hintEl.textContent = 'Click to continue'; hintEl.classList.add('show'); },
      autoAfter: 10, autoChoice: 'next', choices: { next: 'act2' }
    }],
    sample(t) { rig.rig.setWeatherTime(t * 2.5); }
  },
  act2: {
    duration: 8, camera: act2Seq.track,
    enter() { sign.setText('ACT TWO'); hintEl.classList.remove('show'); shake.impact(0.45); },
    captions: [{ at: 0.3, end: 7.2, text: 'Act 2 climax - golden hour dolly-zoom.' }],
    sample(t) { rig.rig.setWeatherTime(72 + t * 3); }
  }
}, {
  camera, mixer: audio,
  onCaption: text => { captionEl.textContent = text; captionEl.classList.toggle('show', !!text); },
  onCut: () => { lens.cut(); glare.cut(); shake.cut(); }
}));
window.__saltDirector = film;
window.__saltSubjects = { monolith, sign: sign.group };
stage.onActivity = live => { film.pause(!live); };

canvas.addEventListener('pointerdown', () => { if (film.waiting) film.release(film.waiting, 'next'); });
document.getElementById('start-btn').addEventListener('click', () => startScreen.classList.add('hidden'));
document.getElementById('btn-pause').addEventListener('click', () => {
  const next = !stage.paused; stage.pause(next); film.pause(next); audio.pause(next);
  document.getElementById('btn-pause').textContent = next ? 'Resume' : 'Pause';
});
document.getElementById('btn-mute').addEventListener('click', () => {
  const next = !audio.muted; audio.mute(next);
  document.getElementById('btn-mute').textContent = next ? 'Unmute' : 'Mute';
});
document.getElementById('btn-restart').addEventListener('click', () => film.play('act1'));
document.getElementById('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
});

await rig.warmup();
film.play('act1');
rig.start(dt => {
  film.advance(dt);
  audio.update(camera);
});
`;
}

function buildMainMinimal(look, scaleName) {
  return `import { BoxGeometry, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { createStageRig, makePlasterMaterial, frameShot, applyCameraPose } from 'saltkit-webgl/create';

document.getElementById('start-screen')?.classList.add('hidden');
const rig = createStageRig({ canvas: document.getElementById('stage'), look: ${JSON.stringify(look)}, scale: ${JSON.stringify(scaleName)}, cameraAzimuth: 25 });
const { stage, scene, camera } = rig;

const ground = new Mesh(stage.own(new PlaneGeometry(200, 200)), stage.own(makePlasterMaterial({ color: '#ddd4c5', repeat: [14, 14] })));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
const hero = new Mesh(stage.own(new BoxGeometry(2, 3, 2)), stage.own(new MeshStandardMaterial({ color: 0xd94b2b, roughness: 0.5, metalness: 0.2 })));
hero.position.set(0, 1.5, 0); hero.castShadow = true; hero.receiveShadow = true;
scene.add(ground, hero);

applyCameraPose(camera, frameShot(hero, { scale: 'ws', angle: 'eye-level', composition: 'center', azimuth: 25, aspect: 16 / 9 }));
window.__saltSubjects = { hero };

await rig.warmup();
rig.start(dt => { hero.rotation.y += dt * 0.4; });
`;
}

function buildPlaytestInteractive(mechanic = 'dial') {
  if (mechanic === 'rail') {
    return [
      { wait: 0.5 }, { click: '#start-btn' }, { wait: 0.4 }, { shot: '01-opening.jpg' },
      { dragSubject: 'frame', dx: 0, dy: -220, steps: 14 }, { wait: 0.7 },
      { expect: 'window.__saltDirector.time > 2.0', name: 'drag_advances_director' },
      { shot: '02-slid.jpg' }, { scrub: 0.85 }, { wait: 0.35 }, { shot: '03-scrubbed.jpg' }, { metrics: 'after-interaction' }
    ];
  }
  if (mechanic === 'path') {
    return [
      { wait: 0.5 }, { click: '#start-btn' }, { wait: 0.4 }, { shot: '01-opening.jpg' },
      { dragSubject: 'sled', dx: 0, dy: -220, steps: 14 }, { wait: 0.7 },
      { expect: 'window.__saltDirector.time > 2.0', name: 'drag_advances_director' },
      { shot: '02-carved.jpg' }, { scrub: 0.85 }, { wait: 0.35 }, { shot: '03-scrubbed.jpg' }, { metrics: 'after-interaction' }
    ];
  }
  if (mechanic === 'draw') {
    return [
      { wait: 0.5 }, { click: '#start-btn' }, { wait: 0.4 }, { shot: '01-opening.jpg' },
      { drag: { from: [540, 620], to: [1380, 620], steps: 14 } }, { wait: 0.4 },
      { expect: 'window.__saltStrokes.strokes.length >= 1', name: 'drag_draws_stroke' },
      { shot: '02-drawn.jpg' },
      { eval: 'window.__saltStrokes.addStroke({ start: [-5, 0, -9], end: [5, 0, -12] }); window.__saltStrokes.addStroke({ start: [4, 0, -4], end: [-4, 0, -13] }); window.__saltStrokes.strokes.length', name: 'stroke_count' },
      { wait: 1.5 }, { shot: '03-framed-reveal.jpg' }, { metrics: 'after-draw' }
    ];
  }
  if (mechanic === 'button') {
    return [
      { wait: 0.5 }, { click: '#start-btn' }, { wait: 0.4 }, { shot: '01-opening.jpg' },
      { scrub: 0.5 }, { wait: 0.35 }, { shot: '02-mid.jpg' },
      { scrub: 0.9 }, { wait: 0.35 }, { shot: '03-final.jpg' }, { metrics: 'after-interaction' }
    ];
  }
  return [
    { wait: 0.5 }, { click: '#start-btn' }, { wait: 0.4 }, { shot: '01-opening.jpg' },
    { dragSubject: 'dial', dx: 220, dy: 0, steps: 14 }, { wait: 0.7 },
    { expect: 'window.__saltDirector.time > 2.0', name: 'drag_advances_director' },
    { shot: '02-turned.jpg' }, { scrub: 0.85 }, { wait: 0.35 }, { shot: '03-scrubbed.jpg' }, { metrics: 'after-interaction' }
  ];
}

const PLAYTEST_BLANK = [
  { wait: 0.5 },
  { click: '#start-btn' },
  { wait: 0.4 },
  { shot: '01-opening.jpg' },
  { metrics: 'opening' }
];

const PLAYTEST_NARRATIVE = [
  { wait: 0.5 }, { click: '#start-btn' }, { wait: 0.4 }, { shot: '01-act1.jpg' },
  { scene: 'act2', at: 2.0 }, { wait: 0.4 }, { shot: '02-act2.jpg' }, { metrics: 'act2' }
];

const PLAYTEST_MINIMAL = [
  { wait: 0.6 }, { shot: '01-frame.jpg' }, { metrics: 'final' }
];

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

export async function initStarter({ template = 'blank', mechanic = 'dial', look = 'overcast-studio', scale = 'human', dir = '.', force = false } = {}) {
  if (!TEMPLATES.includes(template)) {
    throw Error(`Unknown starter template "${template}". Choose one of: ${TEMPLATES.join(', ')}`);
  }
  const chosenMechanic = mechanic ? String(mechanic).trim().toLowerCase() : 'dial';
  if (!MECHANICS.includes(chosenMechanic)) {
    throw Error(`Unknown mechanic "${mechanic}". Choose one of: ${MECHANICS.join(', ')}`);
  }
  const chosenLook = look ? String(look).trim().toLowerCase() : 'overcast-studio';
  if (!LOOK_NAMES.includes(chosenLook)) {
    throw Error(`Unknown look preset "${look}". Choose one of: ${LOOK_NAMES.join(', ')}`);
  }
  const chosenScale = scale ? String(scale).trim().toLowerCase() : 'human';
  if (!Object.hasOwn(SCALES, chosenScale)) {
    throw Error(`Unknown scale preset "${scale}". Choose one of: ${Object.keys(SCALES).join(', ')}`);
  }
  const scalePreset = SCALES[chosenScale];
  const base = resolve(dir);
  await mkdir(join(base, 'public'), { recursive: true });
  await mkdir(join(base, 'src'), { recursive: true });
  await mkdir(join(base, 'work'), { recursive: true });

  const mainSrc = template === 'blank'
    ? buildMainBlank(chosenLook, chosenScale, scalePreset)
    : template === 'narrative'
      ? buildMainNarrative(chosenLook, chosenScale)
      : template === 'minimal'
        ? buildMainMinimal(chosenLook, chosenScale)
        : buildMainInteractive(chosenLook, chosenScale, scalePreset, chosenMechanic);
  const playtest = template === 'blank'
    ? PLAYTEST_BLANK
    : template === 'narrative'
      ? PLAYTEST_NARRATIVE
      : template === 'minimal'
        ? PLAYTEST_MINIMAL
        : buildPlaytestInteractive(chosenMechanic);

  const files = [
    ['public/index.html', buildIndexHtml(chosenMechanic, template, chosenLook)],
    ['src/main.js', mainSrc],
    ['work/playtest.json', JSON.stringify(playtest, null, 2) + '\n']
  ];

  const written = [], skipped = [];
  for (const [rel, content] of files) {
    const abs = join(base, rel);
    if (!force && await exists(abs)) {
      skipped.push(rel);
      continue;
    }
    await writeFile(abs, content);
    written.push(rel);
  }

  return {
    ok: true,
    template,
    mechanic: template === 'interactive' ? chosenMechanic : 'none',
    look: chosenLook,
    scale: chosenScale,
    availableTemplates: [...TEMPLATES],
    availableMechanics: [...MECHANICS],
    availableLooks: [...LOOK_NAMES],
    availableScales: Object.keys(SCALES),
    written,
    ...(skipped.length ? { skipped, note: 'Existing files were kept. Pass --force to overwrite.' } : {}),
    next: [
      'node build.mjs',
      'node capture.mjs --plan work/playtest.json --out work/shots --sheet --compact'
    ]
  };
}
