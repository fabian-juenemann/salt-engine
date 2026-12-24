// Lazy-upgrading HDR cubemap skybox with seamless fallback to an equirectangular Panorama.
// Uses raw OpenGL ES textureCube coordinates (no Three.js envMap X-flip), column-0 #include
// directives (required by Three.js 0.187 GLSL resolver), and z = 0.9999 * w far-plane clamp.

import {
  BackSide,
  BoxGeometry,
  CubeTextureLoader,
  Euler,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  SRGBColorSpace,
  ShaderMaterial
} from 'three';

const DEFAULT_FACES = ['px.webp', 'nx.webp', 'py.webp', 'ny.webp', 'pz.webp', 'nz.webp'];
const OPTIONS = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };

// A browser decodes a loaded <img> on the page itself, which then stood still for 86 to 154 ms with 2048 x 2048 texels
// on a laptop. The same bytes come from its cache and decode on another thread.
// They come within five seconds or not at all, because the encoder takes one picture after another.
async function decode(image, signal) {
  signal.throwIfAborted();
  const request = new AbortController(), stop = () => request.abort(signal.reason), limit = setTimeout(stop, 5000);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await fetch(image.currentSrc || image.src, { cache: 'force-cache', signal: request.signal,
      referrerPolicy: image.referrerPolicy || '', credentials: image.crossOrigin === 'use-credentials' ? 'include' : 'same-origin' });
    if (response.ok) return await createImageBitmap(await response.blob(), OPTIONS);
    void response.body?.cancel().catch(() => {}); // Nobody reads the page that comes with an error.
  } catch { /* the loaded picture has to do */ } finally {
    clearTimeout(limit);
    signal.removeEventListener('abort', stop);
  }
  signal.throwIfAborted();
  return createImageBitmap(image, OPTIONS);
}

export function createCubemapSky({
  fallback = null,
  path = '',
  files = DEFAULT_FACES,
  gainScale = 1.52,
  enabled = true,
  renderOrder = -480,
  name = 'Cubemap Sky Rig',
  onUpgrade = null,
  blocks = null
} = {}) {
  const root = new Group();
  root.name = name;
  if (fallback?.root) root.add(fallback.root);

  let cubeMesh = null;
  let cubeTex = null;
  let cubeGeo = null;
  let cubeMat = null;
  let defaultFrame = null;
  let disposed = false;
  const euler = new Euler(0, 0, 0, 'YXZ');
  const closing = new AbortController();

  // The sky shows the pictures at once. Later the same texture takes over the blocks, one decoded face at a time.
  function pack(cube) {
    const { naturalWidth: width, naturalHeight: height } = cube.image?.[0] ?? {};
    if (!blocks?.supports({ width, height }) || typeof createImageBitmap !== 'function') return;
    blocks.encode(cube.image.map(image => () => decode(image, closing.signal)),
      { width, height, name, into: cube, signal: closing.signal }).catch(() => { /* the pictures stay */ });
  }

  if (enabled && path) {
    const loader = new CubeTextureLoader();
    loader.setPath(path);
    loader.load(files, cube => {
      if (disposed) {
        cube.dispose();
        return;
      }
      cube.colorSpace = SRGBColorSpace;
      cube.generateMipmaps = true;
      cube.minFilter = LinearMipmapLinearFilter;
      cube.magFilter = LinearFilter;
      cube.needsUpdate = true;
      cubeTex = cube;
      cubeGeo = new BoxGeometry(1, 1, 1);
      cubeMat = new ShaderMaterial({
        name: `${name} Material`,
        side: BackSide,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uCube: { value: cube },
          uGain: { value: 0 },
          uScale: { value: gainScale }
        },
        vertexShader: `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.9999, p.w);
}
`,
        fragmentShader: `
uniform samplerCube uCube;
uniform float uGain;
uniform float uScale;
varying vec3 vDir;
void main() {
  vec3 c = textureCube(uCube, normalize(vDir)).rgb * (uGain * uScale);
  gl_FragColor = vec4(c, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}
`
      });
      cubeMesh = new Mesh(cubeGeo, cubeMat);
      cubeMesh.name = `${name} Mesh`;
      cubeMesh.frustumCulled = false;
      cubeMesh.renderOrder = renderOrder;
      cubeMesh.visible = false;
      root.add(cubeMesh);
      if (fallback?.root) fallback.root.visible = false;
      onUpgrade?.(cube);
      if (!disposed) pack(cube);
    }, undefined, () => { /* keep fallback silently */ });
  }

  return {
    root,
    get isHiRes() { return !!cubeMesh; },
    setDefaultFrame(q) { defaultFrame = q || null; },
    set(gain, turn = 0, frame = null) {
      const f = frame || defaultFrame;
      if (cubeMesh) {
        if (fallback?.root) fallback.root.visible = false;
        cubeMesh.visible = gain > 0;
        if (cubeMesh.visible) {
          cubeMat.uniforms.uGain.value = gain;
          euler.set(0, turn, 0, 'YXZ');
          cubeMesh.quaternion.setFromEuler(euler);
          if (f) cubeMesh.quaternion.premultiply(f);
        }
      } else if (fallback?.set) {
        fallback.set(gain, turn, f);
      }
      return this;
    },
    update(cam) {
      if (cubeMesh) {
        if (!cubeMesh.visible) return this;
        cubeMesh.position.copy(cam.position);
        cubeMesh.scale.setScalar(Math.max(4, cam.far * 0.45));
      } else if (fallback?.update) {
        fallback.update(cam);
      }
      return this;
    },
    dispose() {
      disposed = true;
      closing.abort();
      fallback?.dispose?.();
      cubeGeo?.dispose();
      cubeMat?.dispose();
      cubeTex?.dispose();
    }
  };
}
