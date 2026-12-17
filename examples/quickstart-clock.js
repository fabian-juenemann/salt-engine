import { TimeDomains } from 'saltkit-webgl/time';

export const clock = new TimeDomains();
const world = document.querySelector('#world');
const camera = document.querySelector('#camera');
const freeze = document.querySelector('#freeze');
const pause = document.querySelector('#pause');
const reset = document.querySelector('#reset');
let frame, previous;

function draw() {
  world.value = clock.world.time % world.max;
  camera.value = clock.camera.time % camera.max;
}
function tick(now) {
  clock.advance(Math.min((now - (previous ?? now)) / 1000, .1));
  previous = now;
  draw();
  frame = requestAnimationFrame(tick);
}
function resumeIfVisible() {
  cancelAnimationFrame(frame);
  previous = undefined;
  pause.textContent = clock.paused ? 'Play both' : 'Pause both';
  if (!clock.paused && !document.hidden) frame = requestAnimationFrame(tick);
}
freeze.onclick = () => {
  const stop = clock.world.target !== 0;
  clock.world.to(stop ? 0 : 1, .2);
  freeze.setAttribute('aria-pressed', String(stop));
};
pause.onclick = () => {
  clock.paused = !clock.paused;
  resumeIfVisible();
};
reset.onclick = () => {
  const wasPaused = clock.paused;
  clock.reset();
  clock.paused = wasPaused;
  freeze.setAttribute('aria-pressed', 'false');
  draw();
  resumeIfVisible();
};
function leave(event) { if (!event.persisted) dispose(); }
export function dispose() {
  cancelAnimationFrame(frame);
  clock.paused = true;
  removeEventListener('pagehide', leave);
  document.removeEventListener('visibilitychange', resumeIfVisible);
  reset.onclick = freeze.onclick = pause.onclick = null;
  reset.disabled = freeze.disabled = pause.disabled = true;
}
addEventListener('pagehide', leave);
document.addEventListener('visibilitychange', resumeIfVisible);
clock.paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
resumeIfVisible();
