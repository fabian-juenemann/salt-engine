// Smooth edges for a few solid objects in a picture that has none. Multisampling the whole view costs memory and time
// for every pixel. Here only the part of the picture that the objects cover is drawn with several samples, into a
// target of its own, and laid into the view with its coverage as alpha. The view itself gets the depth of the objects,
// so that everything drawn later is hidden behind them as usual.
import {
  BufferAttribute, BufferGeometry, Camera, Color, CustomBlending, DoubleSide, HalfFloatType, Mesh, NearestFilter, OneFactor,
  OneMinusSrcAlphaFactor, ShaderMaterial, Sphere, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderTarget
} from 'three';
import { beginCapture, captureDepth, endCapture } from './capture-scope.js';

const STEP = 64;       // The sides of the target are multiples of this
const ROOM = 1.5;      // Room to grow, so that an approach makes a new target only a few times
const REST = 90;       // Draws with a target four times too large until it shrinks

/**
 * The part of a view that a sphere covers. `centre` and `radius` are in the frame of the camera, which looks along -Z,
 * `projection` are the 16 elements of its matrix. Returns [left, bottom, right, top] from -1 to 1, or null when the
 * sphere is outside or has no size. A sphere around the camera covers everything.
 */
export function sphereBounds(centre, radius, projection, near = 0) {
  const p = projection, far = -centre.z, out = [-1, -1, 1, 1];
  if (!(radius > 0) || far + radius <= near) return null;
  if (p[15] === 1) {
    for (const [i, x] of [centre.x, centre.y].entries()) {
      const middle = p[5 * i] * x + p[12 + i], half = Math.abs(p[5 * i]) * radius;
      out[i] = middle - half; out[i + 2] = middle + half;
    }
  } else {
    for (const [i, x] of [centre.x, centre.y].entries()) {
      const long = Math.hypot(x, far);
      if (long <= radius) continue;
      const turn = Math.atan2(x, far), half = Math.asin(radius / long), a = turn - half, b = turn + half;
      if (a > -Math.PI / 2 && a < Math.PI / 2) out[i] = p[5 * i] * Math.tan(a) - p[8 + i];
      if (b > -Math.PI / 2 && b < Math.PI / 2) out[i + 2] = p[5 * i] * Math.tan(b) - p[8 + i];
      if (a >= Math.PI / 2 || b <= -Math.PI / 2) return null;
    }
  }
  if (out[0] >= 1 || out[1] >= 1 || out[2] <= -1 || out[3] <= -1) return null;
  return out.map(x => Math.min(1, Math.max(-1, x)));
}

// The same rule as in the renderer of Three.js
const LIT = ['isMeshLambertMaterial', 'isMeshToonMaterial', 'isMeshPhongMaterial', 'isMeshStandardMaterial', 'isShadowMaterial'];
const lit = m => LIT.some(key => m[key]) || (m.isShaderMaterial && m.lights === true);
const shown = object => { for (let o = object; o; o = o.parent) if (!o.visible) return false; return true; };

export class SmoothEdges {
  #misty = false;        // Some material wants the fog of the scene
  #device = null;        // { extensions, samples } once the device has been asked
  #laid = false;         // The picture stands for the objects, which have the material for depth

  /**
   * `root` holds the objects, `bounds` is a sphere around them in the frame of `root`. `order` is the renderOrder of the
   * finished picture: behind it belongs what stands in the background, after it what is drawn over the objects.
   */
  constructor(root, { bounds, samples = 4, order = 0, type = HalfFloatType } = {}) {
    if (!root?.isObject3D || !bounds?.isSphere) throw TypeError('SmoothEdges expects an object and { bounds: Sphere }');
    if (type !== HalfFloatType && type !== UnsignedByteType) throw TypeError('SmoothEdges expects HalfFloatType or UnsignedByteType');
    if (!Number.isInteger(samples) || samples < 0) throw TypeError('SmoothEdges expects a whole number of samples');
    this.root = root; this.bounds = bounds; this.samples = samples; this.type = type; this.target = null;
    this.enabled = true; this.detach = null;
    this.own = [];
    root.traverse(o => { if (o.isMesh) this.own.push([o, o.material]); });
    // The objects are drawn on their own, without the scene around them.
    const used = this.own.flatMap(([, material]) => material);
    if (used.some(lit)) throw TypeError('SmoothEdges draws without the lights of the scene. It takes no material that needs them');
    this.#misty = used.some(m => m.fog === true);
    this.depth = new ShaderMaterial({
      name: 'Salt smooth edges depth', side: DoubleSide, colorWrite: false,
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(0.); }'
    });
    this.uniforms = { uPicture: { value: null }, uRect: { value: new Vector4() }, uCorner: { value: new Vector2() }, uDepth: { value: 0 } };
    this.material = new ShaderMaterial({
      name: 'Salt smooth edges', transparent: true, depthWrite: false, uniforms: this.uniforms,
      blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor,
      vertexShader: `uniform vec4 uRect; uniform float uDepth;
void main() { gl_Position = vec4(mix(uRect.xy, uRect.zw, position.xy), uDepth, 1.); }`,
      fragmentShader: `uniform highp sampler2D uPicture; uniform vec2 uCorner;
void main() {
  vec4 c = texelFetch(uPicture, ivec2(gl_FragCoord.xy - uCorner), 0);
  if (c.a < .004) discard;
  gl_FragColor = vec4(c.rgb / c.a, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor *= min(c.a, 1.);
}`
    });
    const plane = this.plane = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    plane.setIndex([0, 1, 2, 0, 2, 3]);
    /** Add this mesh to the scene. It is placed on the screen, so its own position does not matter. */
    this.picture = new Mesh(plane, this.material);
    this.picture.name = 'Smooth edges'; this.picture.renderOrder = order; this.picture.frustumCulled = false; this.picture.visible = false;
    // Never drawn. It lets a scene that links its programs in advance find the one for depth as well.
    const spare = new Mesh(plane, this.depth);
    spare.name = 'Smooth edges depth'; spare.visible = false; this.picture.add(spare);
    this.eye = new Camera(); this.eye.matrixAutoUpdate = this.eye.matrixWorldAutoUpdate = false;
    this.view = new Vector4(); this.sphere = new Sphere(); this.centre = new Vector3(); this.colour = new Color(); this.idle = 0;
  }

  /** Draw the picture before every draw of `scene` and hide the objects in it. Returns a function that ends this. */
  attach(scene) {
    this.detach?.();
    const before = scene.onBeforeRender, after = scene.onAfterRender, held = [];
    // Callbacks inside those of a later helper cannot be taken out. They fall silent and let go of this object, which
    // works only as long as none of these functions says `this`: they share one scope.
    let self = this;
    const first = scene.onBeforeRender = (...list) => {
      before.apply(scene, list);
      if (!self) return;
      // A mirror drawn in the middle of the view takes the picture away. The view gets it back afterwards.
      held.push(self.#laid && captureDepth() > 0);
      // An override or fog would not reach the picture.
      if (scene.overrideMaterial) self.after(); else self.#draw(list[0], list[2], scene.fog && self.#misty);
    };
    const last = scene.onAfterRender = (...list) => {
      if (self) { self.after(); if (held.pop() && captureDepth() > 0) self.#lay(); }
      after.apply(scene, list);
    };
    return this.detach = () => {
      if (!self) return;
      if (scene.onBeforeRender === first) scene.onBeforeRender = before;
      if (scene.onAfterRender === last) scene.onAfterRender = after;
      self.after(); self.detach = null; self = null;
    };
  }

  // Samples that this device takes for the target. A half float target needs an extension, and even with it several samples
  // are optional. A target that cannot be made would leave a hole in the view, so the device is asked before. A context that
  // was lost can come back on another device. Three.js then makes a new list of extensions, and the question comes again.
  #samples(renderer) {
    const { extensions } = renderer;
    if (this.#device?.extensions === extensions) return this.#device.samples;
    const gl = renderer.getContext(), half = this.type === HalfFloatType, has = name => extensions.has(name);
    const drawn = !half || has('EXT_color_buffer_float') || has('EXT_color_buffer_half_float');
    const counts = drawn ? gl.getInternalformatParameter(gl.RENDERBUFFER, half ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES) : null;
    if (!counts && gl.isContextLost()) return 0; // No answer yet
    this.release();
    this.#device = { extensions, samples: Math.min(this.samples, Math.max(0, ...counts ?? [])) };
    return this.#device.samples;
  }

  #resize(width, height, most, samples) {
    const t = this.target, fit = (x, top) => Math.min(Math.ceil(x * ROOM / STEP) * STEP, Math.max(top, x));
    this.idle = t && t.width * t.height > 4 * width * height + 4 * STEP * STEP ? this.idle + 1 : 0;
    if (t && t.width >= width && t.height >= height && this.idle < REST) return;
    this.idle = 0;
    if (t) return void t.setSize(fit(width, most.z), fit(height, most.w));
    this.target = new WebGLRenderTarget(fit(width, most.z), fit(height, most.w), {
      type: this.type, samples, minFilter: NearestFilter, magFilter: NearestFilter, stencilBuffer: false,
      resolveDepthBuffer: false // Nothing reads the depth, and merging its samples costs time for every pixel
    });
    this.target.texture.name = 'Salt smooth edges';
    this.uniforms.uPicture.value = this.target.texture;
  }

  // Without a use for a while the target is given back.
  #rest() {
    if (this.target && ++this.idle >= REST) this.release();
    return false;
  }

  release() { this.target?.dispose(); this.target = this.uniforms.uPicture.value = null; this.idle = 0; }

  before(renderer, camera) {
    // The draw of the scene brings these matrices up to date, but only after this call. From the top, as there: an update
    // of `root` alone misses objects that place themselves by hand below a moved ancestor.
    let top = this.root;
    while (top.parent) top = top.parent;
    if (top.matrixWorldAutoUpdate) top.updateMatrixWorld();
    if (camera.matrixWorldAutoUpdate) camera.updateWorldMatrix(true, false);
    return this.#draw(renderer, camera);
  }

  #draw(renderer, camera, foggy) {
    const { root, picture, view, eye, centre, sphere, uniforms } = this;
    this.after();
    // Not the view itself: a mirror or a probe, a pass with materials of its own, a camera that does not see the picture.
    if (captureDepth() > 0 || !picture.layers.test(camera.layers) || this.own.some(([mesh, material]) => mesh.material !== material)) return false;
    if (!this.enabled || foggy || !shown(root) || !picture.parent || !shown(picture.parent) || renderer.xr?.isPresenting) return this.#rest();
    renderer.getCurrentViewport(view);
    sphere.copy(this.bounds).applyMatrix4(root.matrixWorld);
    centre.copy(sphere.center).applyMatrix4(camera.matrixWorldInverse);
    const p = camera.projectionMatrix.elements, near = camera.near ?? 0, seen = sphereBounds(centre, sphere.radius, p, near);
    if (!seen) return this.#rest();
    // Whole pixels, so that a texel of the picture is a pixel of the view.
    const x0 = Math.floor((seen[0] * .5 + .5) * view.z), x1 = Math.min(view.z, Math.ceil((seen[2] * .5 + .5) * view.z));
    const y0 = Math.floor((seen[1] * .5 + .5) * view.w), y1 = Math.min(view.w, Math.ceil((seen[3] * .5 + .5) * view.w));
    const width = x1 - x0, height = y1 - y0;
    if (width < 1 || height < 1) return this.#rest();
    const samples = this.#samples(renderer);
    if (samples < 2) return false;
    this.#resize(width, height, view, samples);
    const left = 2 * x0 / view.z - 1, right = 2 * x1 / view.z - 1, low = 2 * y0 / view.w - 1, high = 2 * y1 / view.w - 1;
    uniforms.uRect.value.set(left, low, right, high); uniforms.uCorner.value.set(view.x + x0, view.y + y0);
    // In front of all objects of `root`, behind whatever stands before them. At the near plane there is no room in front.
    const z = centre.z + sphere.radius;
    uniforms.uDepth.value = z >= -near ? (camera.reversedDepth ? 1 : -1) : Math.min(1, Math.max(-1, (p[10] * z + p[14]) / (p[11] * z + p[15])));

    // The same camera, cut to that part.
    eye.matrixWorld.copy(camera.matrixWorld); eye.matrixWorldInverse.copy(camera.matrixWorldInverse);
    eye.layers.mask = camera.layers.mask; eye._reversedDepth = camera.reversedDepth; eye.coordinateSystem = camera.coordinateSystem;
    eye.isOrthographicCamera = camera.isOrthographicCamera === true; // Shaders ask for it
    eye.near = near; eye.far = camera.far ?? 1; eye.zoom = camera.zoom ?? 1;
    const sx = 2 / (right - left), sy = 2 / (high - low), tx = -(right + left) / (right - left), ty = -(high + low) / (high - low);
    const e = eye.projectionMatrix.elements;
    for (let k = 0; k < 16; k += 4) {
      e[k] = sx * p[k] + tx * p[k + 3]; e[k + 1] = sy * p[k + 1] + ty * p[k + 3]; e[k + 2] = p[k + 2]; e[k + 3] = p[k + 3];
    }
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

    const { target } = this, old = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const { autoClear, autoClearColor, autoClearDepth } = renderer, alpha = renderer.getClearAlpha();
    renderer.getClearColor(this.colour);
    target.viewport.set(0, 0, width, height); target.scissor.set(0, 0, width, height); target.scissorTest = true;
    beginCapture();
    try {
      renderer.autoClear = renderer.autoClearColor = renderer.autoClearDepth = true; renderer.setClearColor(0, 0);
      renderer.setRenderTarget(target); renderer.render(root, eye);
    } finally {
      endCapture();
      renderer.setRenderTarget(old, face, mip); renderer.setClearColor(this.colour, alpha);
      Object.assign(renderer, { autoClear, autoClearColor, autoClearDepth });
    }
    return this.#lay();
  }

  #lay() {
    for (const [mesh] of this.own) mesh.material = this.depth;
    return this.#laid = this.picture.visible = true;
  }

  after() { this.#laid = this.picture.visible = false; for (const [mesh, material] of this.own) if (mesh.material === this.depth) mesh.material = material; }

  dispose() {
    this.detach?.(); this.after(); this.enabled = false; this.picture.removeFromParent();
    this.release(); this.depth.dispose(); this.material.dispose(); this.plane.dispose();
  }
}
