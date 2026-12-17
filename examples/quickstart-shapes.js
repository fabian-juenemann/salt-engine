import { Game } from 'saltkit-webgl/game';
import { Scene, Color, Mesh, MeshLambertMaterial, BoxGeometry, TorusGeometry,
  DirectionalLight, AmbientLight } from 'three';

const status = document.querySelector('output');
const swap = document.querySelector('#switch');
const pause = document.querySelector('#pause');

// No external assets. One renderer and camera survive every scene change.
function solid(makeGeometry, color) {
  return ({ own }) => {
    const root = new Scene();
    root.background = new Color(0xe8eee8);
    const mesh = new Mesh(own(makeGeometry()), own(new MeshLambertMaterial({ color })));
    const sun = own(new DirectionalLight(0xfff3e5, 2.4));
    sun.position.set(3, 5, 4);
    root.add(mesh, sun, new AmbientLight(0xffffff, .5));
    mesh.rotation.set(.45, .6, .1);
    return { root, update(dt) { mesh.rotation.y += dt * .7 } };
  };
}

export function shapeGame(show) {
  return new Game({
    Box: solid(() => new BoxGeometry(1.45, 1.45, 1.45), 0x32776b),
    Ring: solid(() => new TorusGeometry(.9, .34, 20, 64), 0xdb633e)
  }, {
    onChange(scene, context) {
      if (!scene) return;
      status.textContent = context.id;
      show(scene.root);
    }
  });
}

export function fitCamera(camera, canvas) {
  // CSS layout may report a fractional height even with an even pixel buffer.
  const { width, height } = canvas.getBoundingClientRect();
  camera.aspect = Math.max(1, width) / Math.max(1, height);
  camera.position.z = 5 / Math.min(1, camera.aspect);
  camera.updateProjectionMatrix();
}

export async function connectControls(game, pauseHost, dispose) {
  function setPaused(flag) {
    game.pause(flag);
    pauseHost(flag);
    pause.textContent = flag ? 'Play' : 'Pause';
  }
  setPaused(matchMedia('(prefers-reduced-motion: reduce)').matches);
  await game.go('Box');
  swap.disabled = pause.disabled = false;
  swap.onclick = () => game.go(game.id === 'Box' ? 'Ring' : 'Box');
  pause.onclick = () => setPaused(!game.paused);
  function leave(event) { if (!event.persisted) dispose(); }
  addEventListener('pagehide', leave);
  return {
    context(lost) {
      swap.disabled = pause.disabled = lost;
      status.textContent = lost ? 'Waiting for graphics' : game.id;
    },
    dispose() {
      removeEventListener('pagehide', leave);
      swap.onclick = pause.onclick = null;
      swap.disabled = pause.disabled = true;
      status.textContent = 'Closed';
    }
  };
}
