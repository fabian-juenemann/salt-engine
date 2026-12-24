// Carry a camera from a framed view of a body down to its surface with one zoom value.
// The law has no state: the same zoom gives the same height, on the way in and on the way out.

import { clamp } from './math.js';

const smooth = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/**
 * Above `from` the application frames the body as before, with a distance in proportion to
 * the zoom. Below it the height above the surface shrinks by an even factor per zoom step, and
 * both parts meet with the same distance and the same speed.
 */
export function createSurfaceApproach({ from = 0.8, closest = 1.28 } = {}) {
  if (!(from > 0) || !(closest > 1) || !Number.isFinite(from) || !Number.isFinite(closest))
    throw RangeError('Expected from > 0 and closest > 1');
  let radius = 1, start = 2, power = 2, lowest = 0.28, closestZoom = from;
  const zoomAt = distance => from * Math.pow(Math.max(distance - radius, 1e-9) / start, 1 / power);
  return {
    from, closest,
    get closestZoom() { return closestZoom; },
    /** True while there is a way down below the framed view. */
    get open() { return closestZoom < from; },
    /**
     * State the body of this frame: its radius, the distance of the framed view at `from` and,
     * where the closest point lies higher than usual, that distance in radii.
     */
    set(bodyRadius, distance, radii = closest) {
      if (!(bodyRadius > 0) || ![bodyRadius, distance, radii].every(Number.isFinite)) throw RangeError('Expected a radius and a distance');
      radius = bodyRadius;
      lowest = Math.max(radii, closest) * radius - radius;
      start = Math.max(distance - radius, lowest);
      power = (radius + start) / start;
      closestZoom = start > lowest ? zoomAt(radius + lowest) : from;
      return this;
    },
    /** Distance from the centre of the body. */
    distance(zoom) {
      const z = clamp(zoom, closestZoom, from);
      return radius + Math.max(lowest, start * Math.pow(z / from, power));
    },
    zoomAt,
    /** Share of the opening height that is left. Scale turning and drift by it, so the ground passes at an even speed. */
    pace(zoom) { return clamp((this.distance(zoom) - radius) / start, 0, 1); },
    /** 0 in the framed view, 1 at the closest point, even in zoom steps. */
    progress(zoom) {
      if (start <= lowest) return 0;
      return clamp(Math.log(start / (this.distance(zoom) - radius)) / Math.log(start / lowest), 0, 1);
    },
    /**
     * Settings of `fadeNearCamera` for this zoom. Things fade between `end` and `begin` times
     * the height in front of the camera. The surface itself always stays beyond that. Keep the
     * near plane below `end` times the height, or it cuts things open before they are gone.
     */
    fade(zoom, out, { begin = 0.60, end = 0.35 } = {}) {
      if (!(begin > end)) throw RangeError('Expected begin > end');
      const reach = smooth(this.progress(zoom) * 5) * (this.distance(zoom) - radius);
      if (!(reach > 1e-6 * start)) { out.x = 0; out.y = 1; }
      else { out.x = 1 / ((begin - end) * reach); out.y = -end / (begin - end); }
      return out;
    }
  };
}

const wrapped = new WeakMap();
const MAIN = /\bvoid\s+main\s*\(\s*(?:void\s*)?\)/;

/**
 * Let a material fade where it comes close to the camera, so that no shell, cloud or body is
 * flown through. `setting` is a uniform with x and y, shared by all materials of a scene. The
 * visible share is x * depth + y. With x = 0 and y = 1 the picture stays exactly as it was.
 * See-through materials lose opacity, solid ones dissolve in a fine fixed grain. What is gone
 * costs no shading. A later call with another setting takes the place of the first one.
 */
export function fadeNearCamera(material, setting) {
  if (!setting?.value || !Number.isFinite(setting.value.x) || !Number.isFinite(setting.value.y))
    throw TypeError('Expected a uniform with x and y');
  if (material.isRawShaderMaterial || material.glslVersion) throw TypeError('Expected a material with the shader prefix of three.js');
  const link = wrapped.get(material);
  if (link?.setting === setting) return material;
  // three.js takes a linked program again without asking for its uniforms. So a built-in material gets one that looks up its setting.
  if (link) link.setting = setting;
  else wrapped.set(material, { setting, uniform: { get value() { return wrapped.get(material).setting.value; } } });
  // The copy of a custom material already carries the changed shader. That of a built-in one has lost it.
  if (material.isShaderMaterial && (link || material.fragmentShader.includes('mainBeforeFade'))) {
    material.uniforms.uNearFade = setting;
    material.uniformsNeedUpdate = true;
    return material;
  }
  material.needsUpdate = true;
  if (link) return material;
  const share = 'clamp(uNearFade.x / gl_FragCoord.w + uNearFade.y, 0.0, 1.0)';
  // A built-in material asks again for every program, so a change of its transparency is seen.
  const apply = () => !material.transparent
    ? `if (${share} <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;`
    : `gl_FragColor${material.premultipliedAlpha ? '' : '.a'} *= ${share};`;
  const wrap = source => {
    if (!MAIN.test(source)) throw Error('Expected a fragment shader with main()');
    return `uniform highp vec2 uNearFade;\n${source.replace(MAIN, 'void mainBeforeFade()')}\nvoid main() {\n  if (uNearFade.x / gl_FragCoord.w + uNearFade.y <= 0.0) discard;\n  mainBeforeFade();\n  ${apply()}\n}\n`;
  };
  if (material.isShaderMaterial) {
    material.uniforms.uNearFade = setting;
    material.fragmentShader = wrap(material.fragmentShader);
  } else {
    const { onBeforeCompile: before, customProgramCacheKey: key } = material;
    material.onBeforeCompile = function (shader, renderer) {
      before.call(this, shader, renderer);
      shader.uniforms.uNearFade = wrapped.get(material).uniform;
      shader.fragmentShader = wrap(shader.fragmentShader);
    };
    // The standard key is the text of the callback. It must stay that of the first one, or two different materials share a program.
    material.customProgramCacheKey = function () { return `${key.call(Object.create(this, { onBeforeCompile: { value: before } }))}|near-fade`; };
  }
  return material;
}
