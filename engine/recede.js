// Lets part of a scene step back so that the rest can be read. Every object keeps
// its place, its depth and its blending. Only the light it adds is scaled, so a body
// still hides what is behind it, nothing is drawn twice, and no extra pass is needed.
//
// The scene pays for this only while something steps back. Until then each material
// runs its own untouched program. prepare() links the second set of programs ahead of
// time and draws each of them once, so that the first focus finds them ready.
import { BackSide, DoubleSide, FrontSide, GLSL3, MultiplyBlending, SubtractiveBlending } from 'three';
import { compileForTarget, drawForTarget, passTarget, pixelFor } from './context.js';

const MAIN = /\bvoid\s+main\s*\(\s*(?:void\s*)?\)/g, NAME = 'uSaltPresence', KEY = '|salt-recede';
// With a precision of its own, for a raw shader that gives one to each variable and none to all.
const TAIL = `
uniform mediump float ${NAME};
void main(){saltRecedeMain();gl_FragColor.rgb*=${NAME};}
`;

/** The fragment shader with its light under one uniform, or null if it has no main function. */
export function recedeFragment(source) {
  if (source.includes(NAME)) return source;
  const text = source.replace(MAIN, 'void saltRecedeMain()');
  return text === source ? null : text + TAIL;
}

// Coverage stays as it is: alpha still blends out what lies behind. These two blend
// modes darken the picture, where less colour would not mean less effect. A material
// whose callbacks are locked cannot take a second program either.
const open = (material, name) => Object.getOwnPropertyDescriptor(material, name)?.configurable ?? Object.isExtensible(material);
const fits = material => material?.isMaterial && !material.isNodeMaterial && material.glslVersion !== GLSL3 &&
  material.blending !== MultiplyBlending && material.blending !== SubtractiveBlending &&
  open(material, 'onBeforeCompile') && open(material, 'customProgramCacheKey');
// A group has no material, and a list of materials may have gaps.
const listOf = object => [object.material].flat().filter(fits);
// Three draws the back and the front of a transparent double-sided material one after the other, each with a program of its own.
const sidesOf = ({ transparent, side, forceSinglePass }) => transparent && side === DoubleSide && !forceSinglePass ? [BackSide, FrontSide] : [side];
// Materials may share one list of uniforms, as a globe and its rings do, and still need a light
// each. So the list stays as it is, and each material reads it through one more entry.
const withLight = (uniforms, slot) => uniforms[NAME] === slot ? uniforms : Object.create(uniforms, { [NAME]: { value: slot, enumerable: true } });

// The key of the second program that belongs to a program, or its own key if it is one.
const second = mark => mark.endsWith(KEY) ? mark : mark + KEY;

// Points that attachPointTriangles has taken over are on no layer any more. A child with the same material draws for them.
const drawn = object => object.layers?.mask === 0 && object.children.find(child => child.material === object.material) || object;

// Even steps for the eye, not for the light meter.
const seen = light => light ** (1 / 2.2);

export class Recede {
  /** floor: linear light that remains of a receded group. seconds: length of the fade. */
  constructor({ floor = .1, seconds = .45 } = {}) {
    Object.assign(this, { floor, seconds, moving: false });
    this._low = this._aim = seen(floor); // the floor in use, and the one it moves to
    this._stride = 0;
    this._objects = new Map();  // object -> group
    this._steps = new Map();    // group -> 0 receded to 1 full, linear in time
    this._hooks = new Map();    // material -> what to put back
    this._slots = new WeakMap(); // material -> the uniform with its light
    this._seen = new WeakMap(); // material -> what prepare found out about it
    this._judged = new WeakMap(); // second program -> whether the driver took it
    this._focus = null;
    this._run = 0;
  }

  /** Which group each object belongs to, as pairs of object and group. Replaces the list before. */
  assign(entries) {
    this._objects = new Map(entries);
    const groups = new Set(this._objects.values());
    for (const group of [...this._steps.keys()]) if (!groups.has(group)) this._steps.delete(group);
    for (const group of groups) {
      if (!this._steps.has(group)) this._steps.set(group, this._focus === null || group === this._focus ? 1 : 0);
    }
  }

  get floor() { return this._floor; }
  set floor(light) {
    if (!(light >= 0 && light <= 1)) throw RangeError('Recede needs a floor from 0 to 1');
    this._floor = light;
  }
  get seconds() { return this._seconds; }
  set seconds(length) {
    if (!(length >= 0 && length < Infinity)) throw RangeError('Recede needs a fade of 0 seconds or more that ends');
    this._seconds = length;
  }
  get focus() { return this._focus; }
  /** Whether a group is chosen or a fade is under way. Without either, every material runs its own program. */
  get active() { return this._hooks.size > 0 || this._focus !== null || this.moving; }

  /** The light left of a group, from the floor to 1. */
  presence(group) {
    const s = this._steps.get(group) ?? 1, t = s * s * (3 - 2 * s);
    return s === 1 ? 1 : (this._low + (1 - this._low) * t) ** 2.2;
  }

  /** One group keeps its light and all others step back. null brings everything back. */
  setFocus(group = null) {
    this._focus = group;
    this.moving = [...this._steps].some(([key, step]) => step !== this._goal(key));
  }
  _goal(group) { return this._focus === null || group === this._focus ? 1 : 0; }
  // A new floor takes one fade as well, so that what has stepped back does not jump. True while it moves.
  _settle(by) {
    const aim = seen(this.floor);
    if ([...this._steps.values()].every(step => step === 1)) this._low = aim;
    if (aim !== this._aim) { this._aim = aim; this._stride = Math.abs(aim - this._low); }
    const left = aim - this._low;
    this._low = Math.abs(left) <= by * this._stride + 1e-9 ? aim : this._low + Math.sign(left) * by * this._stride;
    return this._low !== aim;
  }

  /**
   * Call once per frame, after the last change of a material and before the draw.
   * True while the next frame will look different.
   */
  update(dt, renderer) {
    if (!this.active) return false;
    const by = this.seconds > 0 ? Math.max(0, dt || 0) / this.seconds : 1;
    this.moving = this._settle(by);
    for (const [group, step] of this._steps) {
      const goal = this._goal(group);
      if (step === goal) continue;
      const next = Math.abs(goal - step) <= by + 1e-6 ? goal : step + Math.sign(goal - step) * by;
      this._steps.set(group, next);
      if (next !== goal) this.moving = true;
    }
    if (this._focus === null && !this.moving) { this._rest(); return false; }
    // A material that several groups share keeps the light of the one that has most.
    const light = new Map();
    for (const [object, group] of this._objects) {
      const level = this.presence(group);
      for (const material of listOf(object)) light.set(material, Math.max(light.get(material) ?? 0, level));
    }
    // Only what steps back runs a second program, and only one that is known to work.
    for (const material of this._hooks.keys()) if (!(light.get(material) < 1) || !this._ready(material, renderer)) this._detach(material);
    for (const [material, level] of light) {
      if (level < 1 && this._ready(material, renderer)) (this._hooks.get(material)?.slot ?? this._attach(material, renderer)).value = level;
    }
    return this.moving;
  }

  /**
   * True if an object keeps its full light although its group steps back: one of its materials is
   * of a kind that cannot, its shader has no main function that can be found, or the driver refused
   * its second program. The last two are known once isReady is true.
   */
  keepsLight(object, renderer) {
    return [object.material].flat().some(material => material && (!fits(material) || this._ready(material, renderer) === false));
  }

  /** True once every object on screen has its second program, unless the driver refused it. With a group: all that step back for it. */
  isReady(renderer, focus) {
    for (const [object, group] of this._objects) {
      let shown = focus === undefined || group !== focus;
      for (let o = object; o && shown; o = o.parent) shown = o.visible;
      if (shown && listOf(object).some(material => this._ready(material, renderer) === undefined)) return false;
    }
    return true;
  }

  /**
   * Links the second programs in the background, one at a time, with a pause in between,
   * and draws each new one into a single pixel beside the picture if the scene is drawn into
   * a target of its own. A later call, release(), or shouldYield stops it and keeps what is
   * done. Resolves to true once nothing is left. A program that takes too long is left for the
   * next call.
   */
  async prepare(stage, options = {}) {
    const { scene = stage.scene, camera = stage.camera, target = passTarget(stage), pauseMs = 40,
      hidden = false, shouldYield, compileFn = compileForTarget, drawFn = drawForTarget } = options;
    this._stop();
    const run = this._run, { renderer } = stage;
    if (!renderer?.compileAsync || !renderer.properties) return false;
    const gl = renderer.getContext(), gone = () => run !== this._run || stage.disposed || stage.lost || gl.isContextLost?.() === true;
    const stop = () => gone() || shouldYield?.() === true;
    const pause = ms => new Promise(done => {
      const end = () => { clearTimeout(timer); done(); }, timer = setTimeout(end, ms);
      this._wake = end;
    });
    const shows = object => { for (let o = object; o; o = o.parent) if (!o.visible) return false; return true; };
    // What shares a material steps back together, and each object can need a program of its own.
    // So a material is ready only once all its objects were asked, also those that are hidden now.
    const users = new Map();
    for (const object of this._objects.keys()) for (const material of listOf(object)) {
      if (!users.has(material)) users.set(material, new Set());
      users.get(material).add(drawn(object));
    }
    let pixel = null, rest = null, all = true;
    try {
      for (const [material, objects] of users) {
        if (!hidden && ![...objects].some(shows) || this._ready(material, renderer) !== undefined) continue;
        this._seen.delete(material);
        if (this._hooks.has(material)) this._detach(material);
        const state = renderer.properties.get(material), verdicts = new Map();
        // A context that came back in a pause, or a material that was disposed, has a new record. Then nothing
        // that was found out holds, nor does the pixel, and all begins anew.
        const renewed = () => renderer.properties.get(material) !== state;
        const withSecond = (object, side, act) => {
          const own = object.material, sides = material.side;
          this._attach(material, renderer);
          try { object.material = material; material.side = side; act(); } finally { material.side = sides; object.material = own; this._detach(material); }
        };
        for (const object of objects) for (const side of sidesOf(material)) {
          if (rest !== null) await pause(rest);
          if (stop()) return false;
          if (renewed()) return this.prepare(stage, options);
          // The object alone, without its children.
          const only = { visible: true, layers: object.layers, traverse: visit => visit(object), traverseVisible() {} };
          withSecond(object, side, () => Promise.resolve(compileFn(renderer, only, camera, scene, target)).catch(() => {}));
          const { currentProgram: program } = renderer.properties.get(material), known = this._judged.has(program);
          for (let left = 400; left && program?.isReady?.() === false; left--) {
            await pause(25);
            if (stop()) return false;
            if (renewed()) return this.prepare(stage, options);
          }
          // Many materials share a program. Only a new one is work for the driver.
          rest = known ? 0 : pauseMs;
          const taken = this._judge(program, gl);
          verdicts.set(program?.cacheKey, taken);
          if (!taken || known) continue;
          // The first look at a linked program asks the driver for its inputs. Better now than in a frame.
          // _judge has asked for the uniforms. The rest of the work comes with the first draw.
          program.getAttributes?.();
          withSecond(object, side, () => drawFn(renderer, object, camera, scene, pixel ??= pixelFor(target)));
        }
        const words = [...verdicts.values()];
        if (words.includes(undefined)) all = false;
        else this._seen.set(material, { state, keys: new Set(verdicts.keys()), known: new Set(state.programs.keys()), taken: words.every(Boolean) });
      }
    } finally { pixel?.dispose(); }
    return all && !gone();
  }

  /** Puts every material back at once and ends a preparation. */
  release() {
    this._stop();
    this._rest();
  }
  _rest() {
    for (const material of [...this._hooks.keys()]) this._detach(material);
    for (const group of this._steps.keys()) this._steps.set(group, 1);
    this._focus = null;
    this.moving = false;
  }
  _stop() {
    this._run++;
    this._wake?.();
    this._wake = null;
  }

  dispose() {
    this.release();
    this._objects.clear();
    this._steps.clear();
  }

  // Three reports the end of a link, not its success, so the driver is asked. Undefined while the
  // link runs, and if there is no answer because the context or the program is gone.
  _judge(program, gl) {
    if (!this._judged.has(program)) {
      if (!program?.program || !program.cacheKey.endsWith(KEY) || program.isReady?.() === false) return undefined;
      const linked = gl.getProgramParameter(program.program, gl.LINK_STATUS);
      if (typeof linked !== 'boolean') return undefined;
      // A program without the uniform came from a shader without a main function that recedeFragment finds. It would dim nothing.
      const uniforms = linked && program.getUniforms?.()?.map;
      this._judged.set(program, linked && (!uniforms || NAME in uniforms));
    }
    return this._judged.get(program);
  }
  // Three keeps every program of a material under its key: one for each kind of object, each side
  // and each shader it had. The two of a pair differ only in the mark at the end. A restored context
  // starts a new record. True if the material can step back, false if the driver refused one of its
  // programs, undefined as long as prepare has not seen the material as it is now.
  _ready(material, renderer) {
    const state = renderer?.properties?.get(material), seen = this._seen.get(material);
    if (!seen || seen.state !== state) return undefined;
    const { currentProgram: now, programs } = state;
    // What was prepared before its first draw gets its own program only then. That is news only if the second one is missing.
    const late = seen.known.size === programs.size ? [] : [...programs.keys()].filter(mark => !seen.known.has(mark));
    const settle = () => { for (const mark of late) seen.known.add(mark); return seen.taken; };
    if (seen.keys.has(second(now.cacheKey)) && late.every(mark => seen.keys.has(second(mark)))) return settle();
    if (!this._hooks.has(material)) return undefined;
    // Its shader or an object has changed while it steps back, and the last frame has linked and drawn
    // the new program. It stays, unless the driver refused it.
    for (const [mark, program] of programs) if (mark.endsWith(KEY) && (program === now || !this._judged.has(program))) {
      const taken = this._judge(program, renderer.getContext());
      if (taken === undefined) return true;
      // The verdict holds for the shader that was refused. Any other one is asked about anew.
      if (!taken && seen.taken) { seen.keys = new Set(); seen.taken = false; }
      if (taken === seen.taken) seen.keys.add(mark);
    }
    return settle();
  }

  _attach(material, renderer) {
    const { onBeforeCompile: compile, customProgramCacheKey: key } = material;
    const slot = this._slots.get(material) ?? { value: 1 }, state = renderer?.properties?.get(material);
    this._slots.set(material, slot);
    // Programs linked before this one can bring a list of uniforms without it.
    if (state?.uniforms) state.uniforms = withLight(state.uniforms, slot);
    const mine = {
      onBeforeCompile(shader, ...rest) {
        compile.call(this, shader, ...rest);
        const text = recedeFragment(shader.fragmentShader);
        if (text) shader.fragmentShader = text;
        shader.uniforms = withLight(shader.uniforms, slot);
      },
      // The standard key is the text of the callback, and others read it too. It is a different one now.
      customProgramCacheKey() {
        return key.call(Object.create(this, { onBeforeCompile: { value: compile } })) + KEY;
      }
    };
    // Own properties hide the accessors of hookMaterial, so its effects run once and in their order.
    const kept = Object.entries(mine).map(([name, value]) => {
      const old = Object.getOwnPropertyDescriptor(material, name);
      Object.defineProperty(material, name, { value, configurable: true, enumerable: true, writable: true });
      return { name, value, old };
    });
    this._hooks.set(material, { slot, kept });
    material.needsUpdate = true;
    return slot;
  }

  _detach(material) {
    const { slot, kept } = this._hooks.get(material);
    this._hooks.delete(material);
    for (const { name, value, old } of kept) {
      if (Object.getOwnPropertyDescriptor(material, name)?.value !== value) continue;
      if (old) Object.defineProperty(material, name, old); else delete material[name];
    }
    slot.value = 1;
    material.needsUpdate = true;
  }
}
