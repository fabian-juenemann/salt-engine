// Build this entry only when the app should always use Canvas 2D.
import { PerspectiveCamera } from 'three';
import { CanvasRenderer } from 'saltkit-webgl/fallback';
import { chooseProfile, features } from 'saltkit-webgl/capabilities';
import { connectControls, fitCamera, shapeGame } from './quickstart-shapes.js';

const canvas = document.querySelector('canvas');
const caps = features(canvas, { context: null });
const profile = chooseProfile(caps, { mode: 'canvas', qualityBias: .75 });
export const renderer = new CanvasRenderer({ canvas, maxPixels: profile.maxPixels });
const camera = new PerspectiveCamera(38, 1, .08, 300);
export const game = shapeGame(draw);
let frame, previous;

export function draw() {
  if (game.scene) renderer.render(game.scene.root, camera);
}
function resize() {
  fitCamera(camera, canvas);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  draw();
}
function tick(now) {
  game.update(Math.min((now - (previous ?? now)) / 1000, .12));
  previous = now;
  draw();
  frame = requestAnimationFrame(tick);
}
function schedule() {
  cancelAnimationFrame(frame);
  previous = undefined;
  if (game.scene && !game.paused && !document.hidden) frame = requestAnimationFrame(tick);
}
export function dispose() {
  cancelAnimationFrame(frame);
  observer.disconnect();
  document.removeEventListener('visibilitychange', schedule);
  canvas.removeEventListener('contextrestored', draw);
  controls.dispose();
  game.dispose();
  renderer.dispose();
}

const observer = new ResizeObserver(resize);
observer.observe(canvas);
resize();
document.addEventListener('visibilitychange', schedule);
canvas.addEventListener('contextrestored', draw);
const controls = await connectControls(game, schedule, dispose);
schedule();
