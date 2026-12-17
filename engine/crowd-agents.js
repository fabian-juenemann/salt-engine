// Crowd agents: per-agent control handles, per-camera detail tiers and the motion shader of far figures.
// Nothing here builds a figure. people.js feeds positions, instance rows and colours in, and reads tiers back out.
import { Object3D, Vector3 } from 'three';
import { View } from './visibility.js';

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Detail tier of one agent for one camera. HIDDEN agents are not drawn at all. */
export const TIER = Object.freeze({ HIDDEN: -1, NEAR: 0, MID: 1, LOW: 2, FAR: 3 });

/** Motion programs of the far figure. Actions without their own program use the closest one. */
export const FAR_MOTION = Object.freeze({ stand: 0, walk: 1, pull: 2, sit: 3, cheer: 4, wave: 5, kneel: 6 });

const AGENT_KEYS = Object.freeze(['position', 'yaw', 'action', 'lookAt', 'tint', 'visible', 'speed']);

/**
 * One member of a crowd. Its fields describe the last solved frame; change the agent through set().
 * Coordinates are local to the crowd group, angles are radians around +Y with 0 facing +Z.
 */
export class CrowdAgent {
  #apply;
  constructor(index, { age, height, color, skin, phase }, apply) {
    this.index = index; this.age = age; this.height = height; this.color = color; this.skin = skin; this.phase = phase;
    this.position = new Vector3();
    this.heading = 0;
    /** Own action, or null while the agent follows crowd.setAction(). */
    this.action = null;
    this.speed = 1;
    this.visible = true;
    this.#apply = apply;
  }
  /**
   * Change this agent. Every key is optional:
   * position (group space), yaw, action (or null to follow the crowd), lookAt (world point, Object3D or null),
   * tint (garment colour), visible, speed (multiplies the crowd speed).
   */
  set(options) {
    if (!options || typeof options !== 'object') throw TypeError('agent.set expects an options object');
    for (const key of Object.keys(options)) if (!AGENT_KEYS.includes(key)) throw RangeError(`Unknown agent option "${key}". Allowed: ${AGENT_KEYS.join(', ')}`);
    const { yaw, speed, visible } = options;
    if (yaw !== undefined && !Number.isFinite(yaw)) throw TypeError('yaw expects a finite angle in radians');
    if (speed !== undefined && !(Number.isFinite(speed) && speed >= 0 && speed <= 10)) throw RangeError('speed expects a number 0..10');
    if (visible !== undefined && typeof visible !== 'boolean') throw TypeError('visible expects true or false');
    this.#apply(this, options);
    return this;
  }
}

/**
 * An empty child whose update(camera) runs while the renderer collects the scene, before any later sibling is
 * uploaded or drawn. Three.js calls update() on every object flagged as a level-of-detail switch.
 */
export function cameraHook(name, update) {
  if (typeof update !== 'function') throw TypeError('cameraHook expects a function (camera) => void');
  const hook = new Object3D();
  hook.name = name; hook.isLOD = true; hook.autoUpdate = true; hook.update = update;
  hook.layers.enableAll();
  return hook;
}

/**
 * Picks a tier for every agent and camera: close-up copies, two CPU-posed levels and a GPU-animated far figure.
 * The projected height decides first (12 % hysteresis per camera), then a triangle budget demotes the smallest
 * agents. Agents outside the view keep a cheap far figure within `margin` metres, so their shadows stay.
 */
export class CrowdTiers {
  #seen = new WeakMap(); #view = new View(); #pixels = new Float32Array(0); #order = new Uint32Array(0); #levels;
  constructor({ near = 300, mid = 110, low = 36, nearCap = 12, budget = 450000, margin = 6 } = {}) {
    if (!(near > mid && mid > low && low > 0)) throw RangeError('crowd detail expects near > mid > low > 0 pixels');
    if (!(Number.isInteger(nearCap) && nearCap >= 0)) throw RangeError('nearCap expects a whole number >= 0');
    if (!(budget > 0)) throw RangeError('budget expects a positive triangle count');
    if (!(margin >= 0)) throw RangeError('margin expects metres >= 0');
    this.near = near; this.mid = mid; this.low = low; this.nearCap = nearCap; this.budget = budget; this.margin = margin;
    this.#levels = [{ minPixels: near }, { minPixels: mid }, { minPixels: low }, { minPixels: 0 }];
    /** Agents per tier and triangles of the last assignment. */
    this.counts = [0, 0, 0, 0]; this.hidden = 0; this.triangles = 0;
  }
  /**
   * x, y, z: feet of every agent in model space. h: heights. on: 1 for agents that may be drawn.
   * cost: triangles per agent for NEAR, MID, LOW and FAR. Writes the tier of every agent into out.
   */
  assign(camera, rows, model, count, x, y, z, h, on, cost, out) {
    const view = this.#view.update(camera, rows, model), levels = this.#levels;
    this.#levels[0].minPixels = this.near; this.#levels[1].minPixels = this.mid; this.#levels[2].minPixels = this.low;
    let seen = this.#seen.get(camera);
    if (!seen || seen.length !== count) { seen = new Int8Array(count).fill(TIER.FAR); this.#seen.set(camera, seen); }
    if (this.#pixels.length < count) { this.#pixels = new Float32Array(count); this.#order = new Uint32Array(count); }
    const pixels = this.#pixels, counts = this.counts;
    counts.fill(0); this.hidden = 0;
    let spent = 0, near = 0;
    for (let i = 0; i < count; i++) {
      if (!on[i]) { out[i] = TIER.HIDDEN; this.hidden++; continue; }
      const r = 0.55 * h[i], cx = x[i], cy = y[i] + 0.5 * h[i], cz = z[i], inside = view.coverage(cx, cy, cz, -r - this.margin);
      if (inside < -r - this.margin) { out[i] = TIER.HIDDEN; this.hidden++; continue; }
      let tier = TIER.FAR;
      if (inside >= -r) {
        pixels[i] = view.diameter(cx, cy, cz, 0.5 * h[i]);
        tier = view.level(pixels[i], levels, seen[i]);
        if (tier < 0) tier = TIER.FAR;
      } else pixels[i] = 0;
      out[i] = tier; spent += cost[tier]; if (tier === TIER.NEAR) near++;
    }
    if (spent > this.budget || near > this.nearCap) {
      // Spend the budget from the largest figure down, so the smallest ones lose detail first.
      const order = this.#order; let n = 0;
      for (let i = 0; i < count; i++) if (out[i] >= 0 && out[i] < TIER.FAR) { order[n++] = i; spent -= cost[out[i]] - cost[TIER.FAR]; }
      const list = order.subarray(0, n).sort((a, b) => pixels[b] - pixels[a]);
      near = 0;
      for (const i of list) {
        let tier = out[i];
        if (tier === TIER.NEAR && near >= this.nearCap) tier = TIER.MID;
        while (tier < TIER.FAR && spent + cost[tier] - cost[TIER.FAR] > this.budget) tier++;
        out[i] = tier; spent += cost[tier] - cost[TIER.FAR]; if (tier === TIER.NEAR) near++;
      }
    }
    for (let i = 0; i < count; i++) { const t = out[i]; seen[i] = t < 0 ? TIER.FAR : t; if (t >= 0) counts[t]++; }
    this.triangles = spent;
    return counts;
  }
}

/** Colour as one exact float: 8 bits per channel of the square root, so dark tones keep their steps. */
export function packTone(color) {
  const q = v => Math.round(Math.sqrt(clamp(v, 0, 1)) * 255);
  return q(color.r) * 65536 + q(color.g) * 256 + q(color.b);
}

const glslFloat = v => (Number.isInteger(v) ? `${v}.0` : `${+v.toPrecision(6)}`);

/**
 * Vertex code of the far figure. `body` holds the joints of the unit figure (height 1): hipX, hipY, kneeY,
 * shoulderX, shoulderY and the pelvis drop of sitting and kneeling. Per vertex, `saltSeg` names the rigid segment
 * (0 trunk, 1 and 2 arms, 3 and 4 thighs, 5 and 6 shins) plus 8 on hair. Per instance, `saltMotion` holds the
 * cycle offset, cycle rate, motion program and intensity.
 */
export function farMotionGLSL({ hipX, hipY, kneeY, shoulderX, shoulderY, sitDrop, kneelDrop }) {
  const f = glslFloat;
  return /* glsl */`
attribute float saltSeg;
#ifdef USE_INSTANCING
  attribute vec4 saltMotion;
#endif
uniform float saltTime;
vec3 saltPitch( vec3 p, float a ) { float c = cos( a ), s = sin( a ); return vec3( p.x, p.y * c - p.z * s, p.y * s + p.z * c ); }
// Rigid segments turn about the shoulders, hips and knees of the unit figure. w = 1 for points, 0 for directions.
vec3 saltFarPose( vec3 p, float w ) {
  #ifdef USE_INSTANCING
    float seg = mod( floor( saltSeg + 0.5 ), 8.0 );
    float t = saltTime * saltMotion.y + saltMotion.x, act = saltMotion.z, k = saltMotion.w;
    float armL = 0.06, armR = 0.06, legL = 0.0, legR = 0.0, kneeL = 0.0, kneeR = 0.0, lean = 0.0, drop = 0.0, sway = 0.0;
    if ( act < 0.5 ) {
      float s = sin( t * 0.55 );
      sway = 0.011 * s * k; drop = - 0.005; armL += 0.03 * s; armR -= 0.03 * s;
    } else if ( act < 1.5 ) {
      float L = fract( t ), R = fract( t + 0.5 ), c = cos( 6.2831853 * L );
      legL = 0.36 * c * k; legR = - legL;
      kneeL = 0.8 * k * smoothstep( 0.55, 0.75, L ) * ( 1.0 - smoothstep( 0.8, 1.0, L ) );
      kneeR = 0.8 * k * smoothstep( 0.55, 0.75, R ) * ( 1.0 - smoothstep( 0.8, 1.0, R ) );
      armL = 0.06 - 0.45 * c * k; armR = 0.06 + 0.45 * c * k;
      drop = ( - 0.026 + 0.009 * cos( 12.5663706 * ( L - 0.3 ) ) ) * k; lean = 0.045 * k;
    } else if ( act < 2.5 ) {
      float heave = 0.5 + 0.5 * sin( t * 2.7 );
      lean = - 0.24 * k - 0.13 * heave * k; armL = armR = 1.3; legL = 0.3 * k; legR = - 0.22 * k; drop = - 0.062 * k;
    } else if ( act < 3.5 ) {
      legL = legR = 1.5; kneeL = kneeR = 1.5; drop = ${f(sitDrop)}; armL = armR = 0.6; lean = - 0.04;
    } else if ( act < 4.5 ) {
      float a = sin( t * 7.0 );
      armL = 2.75 + 0.12 * a * k; armR = 2.75 - 0.1 * a * k; drop = max( 0.0, a ) * 0.034 * k;
    } else if ( act < 5.5 ) {
      float s = sin( t * 0.55 );
      sway = 0.011 * s * k; armR = 2.6 + 0.3 * sin( t * 6.2 ) * k;
    } else {
      legL = 1.45; kneeL = 1.5; legR = - 0.12; kneeR = 1.6; drop = ${f(kneelDrop)}; lean = 0.06;
    }
    vec3 hip = vec3( 0.0, ${f(hipY)}, 0.0 ) * w;
    if ( seg > 0.5 && seg < 2.5 ) {
      float side = seg < 1.5 ? 1.0 : - 1.0;
      vec3 shoulder = vec3( side * ${f(shoulderX)}, ${f(shoulderY)}, 0.0 ) * w;
      p = saltPitch( p - shoulder, - ( side > 0.0 ? armL : armR ) ) + shoulder;
    } else if ( seg > 2.5 ) {
      float side = mod( seg, 2.0 ) > 0.5 ? 1.0 : - 1.0;
      vec3 joint = vec3( side * ${f(hipX)}, ${f(hipY)}, 0.0 ) * w;
      if ( seg > 4.5 ) {
        vec3 knee = vec3( side * ${f(hipX)}, ${f(kneeY)}, 0.0 ) * w;
        p = saltPitch( p - knee, side > 0.0 ? kneeL : kneeR ) + knee;
      }
      p = saltPitch( p - joint, - ( side > 0.0 ? legL : legR ) ) + joint;
    }
    if ( seg < 2.5 ) p = saltPitch( p - hip, lean ) + hip;
    p += vec3( sway, drop, 0.0 ) * w;
  #endif
  return p;
}
`;
}

/** Vertex colour of the far figure: garment, trousers, skin and hair per instance, mixed by per-vertex weights. */
export const FAR_TONE_GLSL = /* glsl */`
#ifdef USE_INSTANCING
  attribute vec4 saltTone;
#endif
vec3 saltUnpack( float v ) {
  float r = floor( v / 65536.0 ), g = floor( ( v - r * 65536.0 ) / 256.0 ), b = v - r * 65536.0 - g * 256.0;
  vec3 c = vec3( r, g, b ) / 255.0;
  return c * c;
}
vec3 saltFarHair( float code ) {
  if ( code < 0.5 ) return vec3( 0.010, 0.008, 0.007 );
  if ( code < 1.5 ) return vec3( 0.026, 0.015, 0.010 );
  if ( code < 2.5 ) return vec3( 0.062, 0.031, 0.016 );
  if ( code < 3.5 ) return vec3( 0.135, 0.045, 0.016 );
  if ( code < 4.5 ) return vec3( 0.340, 0.205, 0.085 );
  if ( code < 5.5 ) return vec3( 0.210, 0.200, 0.190 );
  if ( code < 6.5 ) return vec3( 0.560, 0.540, 0.510 );
  return vec3( 0.040, 0.022, 0.015 );
}
`;
