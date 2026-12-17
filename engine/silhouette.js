// Real-time 3D-to-2D backlit silhouette map for translucent cloth, curtains, screens and tents.
// Renders the actual posed 3D meshes (including SkinnedMeshes and alpha-cutout hair/foliage)
// from an orthographic sun/light direction into a small RGBA8 render target, then applies a
// 9-tap separable Gaussian blur for silky, zero-capsule physical light diffusion (<0.25 ms GPU).
import {
  ClampToEdgeWrapping, Color, DoubleSide, LinearFilter, Matrix4, MeshBasicMaterial,
  OrthographicCamera, RGBAFormat, ShaderMaterial, UnsignedByteType, Vector2, Vector3,
  WebGLRenderTarget
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** Dedicated Three.js layer (28 = SUN_STATIC_LAYER, 30 = LensPass SOFT_BIT). */
export const SILHOUETTE_LAYER = 29;

const BLUR_VERT = 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }';
const BLUR_FRAG = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 uInv;
uniform vec2 uDir;
void main(){
  vec2 uv = gl_FragCoord.xy * uInv;
  float s = texture2D(tSrc, uv).r * 0.227027;
  vec2 o1 = uDir * 1.384615;
  vec2 o2 = uDir * 3.230769;
  s += (texture2D(tSrc, uv + o1).r + texture2D(tSrc, uv - o1).r) * 0.316216;
  s += (texture2D(tSrc, uv + o2).r + texture2D(tSrc, uv - o2).r) * 0.070270;
  gl_FragColor = vec4(s, s, s, 1.0);
}`;

const _clearCol = new Color();
const _center = new Vector3();

function makeTarget(w, h, name, depth) {
  const rt = new WebGLRenderTarget(w, h, {
    type: UnsignedByteType,
    format: RGBAFormat,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    wrapS: ClampToEdgeWrapping,
    wrapT: ClampToEdgeWrapping,
    depthBuffer: depth,
    stencilBuffer: false,
    generateMipmaps: false
  });
  rt.texture.name = name;
  return rt;
}

/**
 * Orthographic sun-projected backlit silhouette renderer with separable Gaussian blur.
 * Sample `silhouette.texture` with `vec2 uv = (uSilVP * vec4(worldPos, 1.0)).xy * 0.5 + 0.5;`.
 */
export class BacklitSilhouette {
  constructor({
    width = 256,
    height = 384,
    bounds = [-1.55, 1.55, 2.05, -1.65],
    near = 0.2,
    far = 16,
    distance = 7.0,
    layer = SILHOUETTE_LAYER,
    alphaTest = 0.34
  } = {}) {
    this.width = width;
    this.height = height;
    this.distance = distance;
    this.layer = layer;
    this.alphaTest = alphaTest;
    this.raw = makeTarget(width, height, 'Salt silhouette raw', true);
    this.ping = makeTarget(width, height, 'Salt silhouette blur A', false);
    this.pong = makeTarget(width, height, 'Salt silhouette blur B', false);
    this.cam = new OrthographicCamera(bounds[0], bounds[1], bounds[2], bounds[3], near, far);
    this.cam.layers.set(layer);
    this.vp = new Matrix4();
    this._solidMat = new MeshBasicMaterial({
      name: 'Salt silhouette solid',
      color: 0xffffff,
      side: DoubleSide,
      fog: false,
      toneMapped: false
    });
    this._alphaMats = new WeakMap();
    this._ownedAlphaMats = [];
    this._blurU = {
      tSrc: { value: null },
      uInv: { value: new Vector2(1 / width, 1 / height) },
      uDir: { value: new Vector2() }
    };
    this._blurMat = new ShaderMaterial({
      name: 'Salt silhouette blur',
      vertexShader: BLUR_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: this._blurU,
      depthTest: false,
      depthWrite: false,
      toneMapped: false
    });
    this._quad = new FullScreenQuad(this._blurMat);
    // Reusable scratch arrays (zero per-frame allocations).
    this._savedRoots = [];
    this._savedMeshes = [];
    this._savedMats = [];
    this._savedLayers = [];
    this._savedCull = [];
  }

  /** Blurred RGBA8 coverage texture (read `.r` in [0, 1]). */
  get texture() { return this.pong.texture; }

  _matFor(orig) {
    if (!orig) return this._solidMat;
    if ((orig.alphaHash || orig.alphaTest > 0) && orig.map) {
      let cached = this._alphaMats.get(orig.map);
      if (!cached) {
        cached = new MeshBasicMaterial({
          name: 'Salt silhouette alpha-cutout',
          color: 0xffffff,
          map: orig.map,
          alphaTest: this.alphaTest,
          side: DoubleSide,
          fog: false,
          toneMapped: false
        });
        cached.customProgramCacheKey = () => 'salt-sil-alpha-v1';
        cached.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <alphatest_fragment>',
            '#include <alphatest_fragment>\ndiffuseColor.rgb = vec3(1.0);'
          );
        };
        this._alphaMats.set(orig.map, cached);
        this._ownedAlphaMats.push(cached);
      }
      return cached;
    }
    return this._solidMat;
  }

  /**
   * Project `roots` (even if currently hidden with `root.visible = false`) along `sunDir`
   * centered on `center`, then blur by `blurPx` texels. Call BEFORE `rig.warmup()` once at
   * boot (or call `warmup()`) so solid & alpha-cutout shader variants compile with `late: 0`.
   */
  render(renderer, scene, roots, sunDir, center, blurPx = 1.65) {
    const cam = this.cam;
    _center.copy(center);
    cam.position.copy(_center).addScaledVector(sunDir, this.distance);
    cam.lookAt(_center);
    cam.updateMatrixWorld(true);
    this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    const sR = this._savedRoots, sM = this._savedMeshes, sMat = this._savedMats, sL = this._savedLayers, sC = this._savedCull;
    sR.length = sM.length = sMat.length = sL.length = sC.length = 0;

    for (let i = 0; i < roots.length; i++) {
      const root = roots[i];
      if (!root) continue;
      sR.push(root, root.visible);
      root.visible = true;
      root.traverse(o => {
        if (!o.isMesh || !o.visible || !o.material) return;
        sM.push(o);
        sMat.push(o.material);
        sL.push(o.layers.mask);
        sC.push(o.frustumCulled);
        o.layers.set(this.layer);
        o.frustumCulled = false;
        if (Array.isArray(o.material)) o.material = o.material.map(m => this._matFor(m));
        else o.material = this._matFor(o.material);
      });
    }

    const oldRT = renderer.getRenderTarget();
    const oldFace = renderer.getActiveCubeFace();
    const oldMip = renderer.getActiveMipmapLevel();
    const oldAuto = renderer.autoClear;
    const oldShad = renderer.shadowMap.enabled;
    const oldAlpha = renderer.getClearAlpha();
    renderer.getClearColor(_clearCol);
    const oldBg = scene.background;
    const oldWorldAuto = scene.matrixWorldAutoUpdate;

    try {
      renderer.shadowMap.enabled = false;
      renderer.autoClear = true;
      renderer.setClearColor(0x000000, 0);
      scene.background = null;
      scene.matrixWorldAutoUpdate = false;
      renderer.setRenderTarget(this.raw);
      renderer.clear(true, true, false);
      if (sM.length > 0) renderer.render(scene, cam);
    } finally {
      scene.background = oldBg;
      scene.matrixWorldAutoUpdate = oldWorldAuto;
      for (let i = 0; i < sM.length; i++) {
        const o = sM[i];
        o.material = sMat[i];
        o.layers.mask = sL[i];
        o.frustumCulled = sC[i];
      }
      for (let i = 0; i < sR.length; i += 2) sR[i].visible = sR[i + 1];
      sR.length = sM.length = sMat.length = sL.length = sC.length = 0;
    }

    try {
      renderer.autoClear = false;
      const u = this._blurU;
      const r1 = Math.max(0.4, blurPx);
      const invW = 1 / this.width, invH = 1 / this.height;
      u.tSrc.value = this.raw.texture;
      u.uDir.value.set(r1 * invW, 0);
      renderer.setRenderTarget(this.ping);
      this._quad.render(renderer);

      u.tSrc.value = this.ping.texture;
      u.uDir.value.set(0, r1 * invH);
      renderer.setRenderTarget(this.pong);
      this._quad.render(renderer);

      if (blurPx > 3.5) {
        const r2 = r1 * 0.85;
        u.tSrc.value = this.pong.texture;
        u.uDir.value.set(r2 * invW, 0);
        renderer.setRenderTarget(this.ping);
        this._quad.render(renderer);

        u.tSrc.value = this.ping.texture;
        u.uDir.value.set(0, r2 * invH);
        renderer.setRenderTarget(this.pong);
        this._quad.render(renderer);
      }
    } finally {
      renderer.shadowMap.enabled = oldShad;
      renderer.autoClear = oldAuto;
      renderer.setClearColor(_clearCol, oldAlpha);
      renderer.setRenderTarget(oldRT, oldFace, oldMip);
    }
  }

  /** Pre-compile solid, alpha-cutout and blur silhouette shaders for all candidate roots (call before rig.warmup()). */
  warmup(renderer, scene, roots, sunDir, center) {
    this.render(renderer, scene, roots, sunDir, center, 1.5);
  }

  dispose() {
    this.raw.dispose();
    this.ping.dispose();
    this.pong.dispose();
    this._solidMat.dispose();
    for (const m of this._ownedAlphaMats) m.dispose();
    this._ownedAlphaMats.length = 0;
    this._blurMat.dispose();
    this._quad.dispose();
  }
}

export function createBacklitSilhouette(options = {}) {
  return new BacklitSilhouette(options);
}
