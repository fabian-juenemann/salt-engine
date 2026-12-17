import { impostorSystems, impostorSettings, ringView, displayParameters } from './impostor-settings.js'
export {
  impostorSystems,
  impostorSettings,
  impostorDefaults,
  diagnosticViews,
} from './impostor-settings.js'
import * as T from 'three'
import { captureVertex, captureFragment, resolveFragment, dilateFragment, viewVertex, viewFragment } from './shaders.js'
import { SUN_SHADOW_GLSL } from '../../sun-shadows.js'

// The crossfade uniform as a class instance: `value` stays a double field and setImpostorFade() writes in place
// (a { value: 0 } literal shares the hidden class of object-valued uniforms and boxes every written double).
class FloatUniform { constructor(value) { this.value = value } }

const up = new T.Vector3(0, 1, 0)
export function captureDirection(i, j, grid, system = 'depth', { yaw = 0, pitch = 0 } = {}) {
  const turn = (yaw * Math.PI) / 180
  if (system === 'billboard' || grid === 1 || ringView(system) || system === 'latitude') {
    const latitude = system === 'latitude'
    const a =
      turn +
      (system === 'billboard' || grid === 1
        ? 0
        : 2 * Math.PI * (latitude ? i / grid : (i + grid * j) / (grid * grid)))
    const e = latitude && grid > 1 ? Math.PI * (j / (grid - 1) - 0.5) : (pitch * Math.PI) / 180
    return new T.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e))
  }
  let x = (i + j) / (grid - 1) - 1,
    z = (i - j) / (grid - 1)
  if (system === 'sphere') {
    x = (2 * i) / (grid - 1) - 1
    z = (2 * j) / (grid - 1) - 1
  }
  const y = 1 - Math.abs(x) - Math.abs(z)
  // Unfold the four corner triangles onto the lower hemisphere.
  if (system === 'sphere' && y < 0) {
    x += Math.sign(x) * y
    z += Math.sign(z) * y
  }
  const d = new T.Vector3(x, system === 'sphere' ? y : Math.max(0, y), z).normalize()
  return turn ? d.applyAxisAngle(up, turn) : d
}
export function atlasInfo(options = {}) {
  const { system = 'depth' } = options
  const settings = impostorSettings(options)
  let { grid, tile, supersample } = settings
  if (!impostorSystems.includes(system)) throw RangeError('Unknown impostor system')
  if (system === 'billboard') grid = 1
  if (
    !Number.isInteger(grid) ||
    (grid < 3 && system !== 'billboard') ||
    grid > 13 ||
    !Number.isInteger(tile) ||
    tile < 32 ||
    tile > 1024
  )
    throw RangeError('Choose 3-13 views per axis and 32-1024 pixels per tile')
  const size = grid * tile,
    bytes = size * size * 8
  // Temporary colour, surface and depth buffers are reused between views.
  const scratchBytes = 12 * (tile * supersample) ** 2
  // Salt 2.0: the edge padding ping-pongs through a second atlas-sized target.
  const paddingBytes = paddingOptions(options).edgePadding ? bytes : 0
  return {
    grid,
    tile,
    size,
    system,
    views: grid * grid,
    bytes,
    scratchBytes,
    paddingBytes,
    peakBytes: bytes + scratchBytes + paddingBytes,
  }
}
function captureMaterial(mesh, settings, unlit) {
  const m = mesh.material
  return new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    side: T.DoubleSide,
    vertexColors: true,
    uniforms: {
      albedo: { value: m.map },
      normals: { value: m.normalMap },
      orm: { value: m.aoMap },
      leaf: { value: mesh.name === 'leaf' },
      leafOpacity: { value: m.opacity },
      captureCutoff: { value: settings.captureCutoff },
      normalStrength: { value: settings.normalStrength },
      occlusion: { value: unlit ? 0 : settings.occlusion },
    },
    vertexShader: captureVertex,
    fragmentShader: captureFragment,
  })
}
// ---------------------------------------------------------------------------------------------------------------
// Salt 2.0 (Stage 4B) additions: edge padding, cutout polygon, photoreal lighting and the LOD crossfade.

// Options of the bake-time edge padding. edgePadding true (default) stores the atlas in straight alpha and grows
// every view's colour and surface by paddingPasses texels (default 4) into its empty texels, clamped to its tile.
// paddingPasses 0 is the same as edgePadding false: a premultiplied atlas, no dilation and no ping-pong target.
function paddingOptions(options) {
  const passes = options.paddingPasses ?? 4
  if (!Number.isInteger(passes) || passes < 0 || passes > 64)
    throw RangeError('paddingPasses must be an integer in [0, 64]')
  return { edgePadding: options.edgePadding !== false && passes > 0, passes }
}

/**
 * The capture frame of a tree, exactly as the bake uses it: the pivot centre and the orthographic half-size
 * (the farthest vertex, widened by padding texels of the tile).
 */
export function captureFrame(tree, options = {}) {
  const settings = options.tile && options.padding !== undefined ? options : impostorSettings(options)
  const center = tree.bounds.getCenter(new T.Vector3())
  if (settings.pivot === 'trunk') center.set(0, center.y, 0)
  const pos = new T.Vector3()
  let radius = 0
  for (const mesh of tree.children) {
    if (!mesh.geometry?.index?.count) continue
    const attr = mesh.geometry.attributes.position
    for (let i = 0; i < attr.count; i++)
      radius = Math.max(radius, center.distanceToSquared(pos.fromBufferAttribute(attr, i)))
  }
  const content = Math.sqrt(radius)
  return { center, radius: (content * settings.tile) / (settings.tile - 2 * settings.padding), content }
}

// GPU edge padding: one straighten pass, then `passes` one-texel growth passes, ping-ponging between the atlas
// and a second target of the same size. Returns the target that holds the result; the other one is freed.
function dilateAtlas(renderer, target, camera, size, tile, passes) {
  const other = new T.WebGLRenderTarget(size, size, { depthBuffer: false, count: 2 })
  const material = new T.ShaderMaterial({
    glslVersion: T.GLSL3,
    defines: { STRAIGHTEN: 1 },
    depthTest: false,
    depthWrite: false,
    uniforms: { base: { value: null }, surface: { value: null }, tileSize: { value: tile } },
    vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: dilateFragment,
  })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material)
  quad.frustumCulled = false
  // The whole renderer state the passes touch is restored, also on an error (as the capture's draw does).
  const oldTarget = renderer.getRenderTarget(),
    oldFace = renderer.getActiveCubeFace(),
    oldLevel = renderer.getActiveMipmapLevel(),
    oldAuto = renderer.autoClear,
    oldXr = renderer.xr.enabled
  let src = target,
    dst = other
  try {
    renderer.xr.enabled = false
    renderer.autoClear = false
    for (let k = 0; k <= passes; k++) {
      if (k === 1) {
        delete material.defines.STRAIGHTEN
        material.needsUpdate = true
      }
      material.uniforms.base.value = src.textures[0]
      material.uniforms.surface.value = src.textures[1]
      dst.viewport.set(0, 0, size, size)
      renderer.setRenderTarget(dst)
      renderer.render(quad, camera)
      ;[src, dst] = [dst, src]
    }
  } catch (error) {
    other.dispose()
    throw error
  } finally {
    renderer.setRenderTarget(oldTarget, oldFace, oldLevel)
    renderer.autoClear = oldAuto
    renderer.xr.enabled = oldXr
    quad.geometry.dispose()
    material.dispose()
  }
  dst.dispose()
  return src
}

// CPU twins of oct() and unfold() in shaders.js (octahedral normal code in 0..1).
const signGL = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0)
export function octEncodeCPU(n) {
  const l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) || 1
  let x = n[0] / l,
    y = n[1] / l
  if (n[2] / l < 0) {
    const ox = x
    x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1)
    y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1)
  }
  return [x * 0.5 + 0.5, y * 0.5 + 0.5]
}
export function octDecodeCPU(u, v) {
  const px = u * 2 - 1,
    py = v * 2 - 1
  const z = 1 - Math.abs(px) - Math.abs(py),
    t = Math.max(0, -z)
  const x = px - signGL(px) * t,
    y = py - signGL(py) * t
  const l = Math.hypot(x, y, z) || 1
  return [x / l, y / l, z / l]
}

/**
 * CPU mirror of the bake-time edge padding over a whole atlas (Float32Array or Uint8Array RGBA, size x size,
 * values 0..1 or 0..255, each array scaled by its own type). straighten (default true) divides colour and surface
 * by coverage first, as the GPU pass does on a premultiplied resolve, and keeps a covered texel's depth >= 1/255.
 * The normals of the neighbours are averaged decoded and re-encoded (the octahedral fold seam stays intact).
 * Returns new Float32Arrays { pigment, details } in 0..1. Empty texels keep a == 0.
 */
export function dilateAtlasTileCPU({ pigment, details, size, tile, passes = 4, straighten = true }) {
  if (!Number.isInteger(size) || !Number.isInteger(tile) || tile < 1 || size % tile)
    throw RangeError('dilateAtlasTileCPU needs an integer size that is a multiple of tile')
  if (pigment.length !== size * size * 4 || details.length !== size * size * 4)
    throw RangeError('dilateAtlasTileCPU: pigment and details must be size * size * 4 values')
  const scaleC = pigment instanceof Uint8Array ? 1 / 255 : 1,
    scaleS = details instanceof Uint8Array ? 1 / 255 : 1
  let c = Float32Array.from(pigment, (v) => v * scaleC)
  let s = Float32Array.from(details, (v) => v * scaleS)
  if (straighten) {
    for (let i = 0; i < size * size; i++) {
      const a = c[4 * i + 3]
      if (a <= 0) continue
      for (let k = 0; k < 3; k++) c[4 * i + k] = Math.min(c[4 * i + k] / a, 1)
      for (let k = 0; k < 4; k++) s[4 * i + k] = Math.min(s[4 * i + k] / a, 1)
      s[4 * i + 2] = Math.max(s[4 * i + 2], 1 / 255)
    }
  }
  const o4 = [[1, 0], [-1, 0], [0, 1], [0, -1]]
  const o8 = [[1, 1], [-1, 1], [1, -1], [-1, -1]]
  for (let pass = 0; pass < passes; pass++) {
    const nc = c.slice(),
      nextS = s.slice()
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = 4 * (y * size + x)
        if (c[i + 3] > 0 || s[i + 2] > 0) continue
        const lx = Math.floor(x / tile) * tile,
          ly = Math.floor(y / tile) * tile
        const sum = [0, 0, 0, 0, 0, 0, 0],
          ns = [0, 0, 0]
        let n = 0
        for (const ring of [o4, o8]) {
          for (const [dx, dy] of ring) {
            const qx = x + dx,
              qy = y + dy
            if (qx < lx || qy < ly || qx >= lx + tile || qy >= ly + tile) continue
            const j = 4 * (qy * size + qx)
            if (!(c[j + 3] > 0 || s[j + 2] > 0)) continue
            for (let k = 0; k < 3; k++) sum[k] += c[j + k]
            for (let k = 0; k < 4; k++) sum[3 + k] += s[j + k]
            const q = octDecodeCPU(s[j], s[j + 1])
            ns[0] += q[0]
            ns[1] += q[1]
            ns[2] += q[2]
            n++
          }
          if (n) break
        }
        if (!n) continue
        for (let k = 0; k < 3; k++) nc[i + k] = sum[k] / n
        nc[i + 3] = 0
        for (let k = 0; k < 4; k++) nextS[i + k] = sum[3 + k] / n
        if (ns[0] * ns[0] + ns[1] * ns[1] + ns[2] * ns[2] > 1e-6) {
          const e = octEncodeCPU(ns)
          nextS[i] = e[0]
          nextS[i + 1] = e[1]
        }
      }
    }
    c = nc
    s = nextS
  }
  return { pigment: c, details: s }
}

// 2D helpers for the cutout polygon.
const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
// Monotone chain. Non-finite points are dropped, and a NaN turn pops (!(x > 0)), so the chain always terminates.
function hull2(points) {
  const p = points
    .filter((q) => Number.isFinite(q[0]) && Number.isFinite(q[1]))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (p.length < 3) return p
  const lower = [],
    upper = []
  for (const q of p) {
    while (lower.length >= 2 && !(cross2(lower[lower.length - 2], lower[lower.length - 1], q) > 0)) lower.pop()
    lower.push(q)
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]
    while (upper.length >= 2 && !(cross2(upper[upper.length - 2], upper[upper.length - 1], q) > 0)) upper.pop()
    upper.push(q)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}
export function polygonArea(poly) {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i],
      q = poly[(i + 1) % poly.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}
// Intersection of the line through a, b with the line through c, d; t along a->b, u along c->d.
function meet(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]],
    s = [d[0] - c[0], d[1] - c[1]]
  const den = r[0] * s[1] - r[1] * s[0]
  if (Math.abs(den) < 1e-12) return null
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den
  return { point: [a[0] + t * r[0], a[1] + t * r[1]], t, u }
}
// Remove edges of a convex CCW polygon until it has at most k vertices: each step extends the two neighbours of
// the edge that adds the least area until they meet. The result always contains the input.
function reducePolygon(poly, k, bound = Infinity) {
  let p = poly.slice()
  while (p.length > k) {
    const n = p.length
    let best = null
    for (let i = 0; i < n; i++) {
      const a = p[(i - 1 + n) % n],
        b = p[i],
        c = p[(i + 1) % n],
        d = p[(i + 2) % n]
      const m = meet(a, b, d, c)
      if (!m || m.t <= 1 || m.u <= 1) continue
      const x = m.point
      if (Math.abs(x[0]) > bound + 1e-9 || Math.abs(x[1]) > bound + 1e-9) continue
      const added = Math.abs(cross2(b, x, c)) / 2
      if (!best || added < best.added) best = { i, x, added }
    }
    if (!best) return null
    const i = best.i
    if (i === n - 1) p = [best.x].concat(p.slice(1, n - 1))
    else p.splice(i, 2, best.x)
  }
  return p
}
// Move every edge of a convex CCW polygon outward by delta.
function offsetPolygon(poly, delta) {
  const n = poly.length,
    lines = []
  for (let i = 0; i < n; i++) {
    const a = poly[i],
      b = poly[(i + 1) % n]
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      l = Math.hypot(dx, dy) || 1
    const nx = dy / l,
      ny = -dx / l
    lines.push([[a[0] + nx * delta, a[1] + ny * delta], [b[0] + nx * delta, b[1] + ny * delta]])
  }
  const out = []
  for (let i = 0; i < n; i++) {
    const L0 = lines[(i - 1 + n) % n],
      L1 = lines[i]
    const m = meet(L0[0], L0[1], L1[0], L1[1])
    out.push(m ? m.point : L1[0])
  }
  return out
}
// Sutherland-Hodgman clip of a CCW polygon against the square [-b, b]^2.
function clipSquare(poly, b = 1) {
  let out = poly
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
    const input = out
    out = []
    for (let i = 0; i < input.length; i++) {
      const p = input[i],
        q = input[(i + 1) % input.length]
      const pin = sign * p[axis] <= b,
        qin = sign * q[axis] <= b
      if (pin) out.push(p)
      if (pin !== qin) {
        const t = (sign * b - p[axis]) / (q[axis] - p[axis])
        out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])])
      }
    }
  }
  return out
}

/** Perspective zoom of the impostor quad (viewVertex): 1 for an orthographic or infinitely far eye. */
export function impostorZoom(radius, distance) {
  if (!Number.isFinite(distance)) return 1
  return 1 / Math.sqrt(Math.max(0.5, 1 - (radius * radius) / (distance * distance)))
}

/**
 * Cutout polygon of an impostor (Salt 2.0). The tree's vertices are reduced to their profile (horizontal distance
 * from the pivot axis, height); the convex hull of that profile, turned around the axis, is a convex solid S that
 * contains the tree for every yaw, so one polygon serves every azimuth (the quad's right axis is always
 * horizontal). S is projected into the basis(d) plane of view directions with elevations in [min, max] degrees,
 * from eyes at distance >= distance (in perspective, divided by the quad's zoom) and at infinity, in units of
 * the capture radius ([-1, 1]^2). The union is hulled, reduced to at most maxVertices by edge extension (only
 * ever grows), moved outward by 2 * padding / tile + margin, and clipped to the quad. Returns
 * { polygon: [[x, y], ...] CCW, areaRatio: area / 4, vertices, elevation, distance }.
 */
export function computeImpostorCutout(
  tree,
  {
    center = null,
    radius = 0,
    tile = 192,
    padding = 2,
    distance = 0,
    elevation = [-45, 90],
    maxVertices = 8,
    margin = 0.01,
    segments = 96,
  } = {},
) {
  if (!center || !(radius > 0)) ({ center, radius } = captureFrame(tree, { tile, padding, pivot: 'bounds' }))
  if (!(maxVertices >= 3)) throw RangeError('maxVertices must be at least 3')
  const square = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  // A degenerate tree (no extent, one vertex, NaN positions) keeps the full quad.
  if (!(radius > 0) || !Number.isFinite(radius) || !center || ![center.x, center.y, center.z].every(Number.isFinite))
    return { polygon: square, areaRatio: 1, vertices: 4, distance: 0, elevation }
  // The eye never comes closer than just outside the capture sphere (the zoom is capped at sqrt(2) anyway).
  const D = Math.max(distance > 0 ? distance : 6 * radius, 1.05 * radius)
  const profile = []
  const pos = new T.Vector3()
  for (const mesh of tree.children) {
    if (!mesh.geometry?.index?.count) continue
    const attr = mesh.geometry.attributes.position
    for (let i = 0; i < attr.count; i++) {
      pos.fromBufferAttribute(attr, i).sub(center)
      const r = Math.hypot(pos.x, pos.z)
      profile.push([r, pos.y], [-r, pos.y])
    }
  }
  if (profile.length < 2) return { polygon: square, areaRatio: 1, vertices: 4, distance: D, elevation }
  const rim = hull2(profile).filter((q) => q[0] >= 0)
  if (!rim.length) return { polygon: square, areaRatio: 1, vertices: 4, distance: D, elevation }
  // Circumscribed segments-gon of every rim circle: the polygon contains the circle.
  const grow = 1 / Math.cos(Math.PI / segments)
  const solid = []
  for (const [r, y] of rim) {
    for (let k = 0; k < segments; k++) {
      const a = (2 * Math.PI * k) / segments
      solid.push([r * grow * Math.cos(a), y, r * grow * Math.sin(a)])
    }
  }
  const [e0, e1] = elevation
  const steps = 61
  const eyes = [D, 1.5 * D, 2 * D, 4 * D, Infinity]
  let union = []
  for (let s = 0; s < steps; s++) {
    const e = ((e0 + ((e1 - e0) * s) / (steps - 1)) * Math.PI) / 180
    const d = [0, Math.sin(e), Math.cos(e)]
    // basis(d): right = normalize(cross(up, d)) = +x for every d in the y-z plane, up = cross(d, right).
    const upv = [0, d[2], -d[1]]
    for (const eye of eyes) {
      const zoom = impostorZoom(radius, eye)
      const pts = []
      for (const p of solid) {
        const z = p[1] * d[1] + p[2] * d[2]
        const f = Number.isFinite(eye) ? eye / (eye - z) : 1
        const x = p[0],
          y = p[1] * upv[1] + p[2] * upv[2]
        pts.push([(x * f) / zoom / radius, (y * f) / zoom / radius])
      }
      union = hull2(union.concat(hull2(pts)))
    }
  }
  let poly = union.length >= 3 ? reducePolygon(union, maxVertices) : null
  if (poly) poly = clipSquare(offsetPolygon(poly, (2 * padding) / tile + margin), 1)
  if (poly && poly.length > maxVertices) poly = reducePolygon(poly, maxVertices, 1)
  if (!poly || poly.length < 3) poly = square
  poly = poly.map(([x, y]) => [Math.min(1, Math.max(-1, x)), Math.min(1, Math.max(-1, y))])
  const area = Math.abs(polygonArea(poly))
  return { polygon: poly, areaRatio: area / 4, vertices: poly.length, distance: D, elevation: [e0, e1] }
}

/**
 * Indexed cutout geometry in the PlaneGeometry(2 radius, 2 radius) convention: position.xy in [-radius, radius],
 * z 0, normal +z, uv = xy * .5 + .5. A fan of polygon.length - 2 triangles (6 for 8 vertices).
 */
export function cutoutGeometry(polygon, radius) {
  const n = polygon.length
  const position = new Float32Array(3 * n),
    normal = new Float32Array(3 * n),
    uv = new Float32Array(2 * n)
  const ccw = polygonArea(polygon) > 0
  const pts = ccw ? polygon : polygon.slice().reverse()
  pts.forEach(([x, y], i) => {
    position.set([x * radius, y * radius, 0], 3 * i)
    normal.set([0, 0, 1], 3 * i)
    uv.set([x * 0.5 + 0.5, y * 0.5 + 0.5], 2 * i)
  })
  const index = []
  for (let i = 1; i < n - 1; i++) index.push(0, i, i + 1)
  const geometry = new T.BufferGeometry()
  geometry.setIndex(index)
  geometry.setAttribute('position', new T.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  return geometry
}

// Defines the Salt additions keep on top of displayParameters (updateImpostor must not drop them).
function saltDefines(material, base) {
  const out = { ...base }
  for (const key of ['STRAIGHT_ATLAS', 'SALT_PHOTOREAL', 'SALT_IMPOSTOR_SH', 'SALT_SUN_VIS'])
    if (material?.defines?.[key] !== undefined) out[key] = material.defines[key]
  return out
}

/** Dithered LOD crossfade of an impostor (colour and shadow pass): fade in [-1, 1], 0 opaque. Uniform write. */
export function setImpostorFade(mesh, fade) {
  const u = mesh?.material?.uniforms?.saltLodFade
  if (!u) return false
  const f = typeof fade === 'number' && Number.isFinite(fade) ? fade : 0
  u.value = f < -1 ? -1 : f > 1 ? 1 : f
  return true
}

/**
 * Photoreal lighting of an impostor inside the Salt 2.0 pipeline: the IndirectLight SH9 instead of the ambient
 * and hemisphere lights it silences, the sun cascades of SunShadows (or vis.shadows) at the reconstructed hit
 * point, an energy-conserving wrap, toneMapped false (the LensPass tone maps the HDR target) and fog off (the
 * LensPass adds the aerial perspective from the impostor's own depth). Texture units: pigment and details (2)
 * plus 2 for the sun cascades. Returns { material, units, remove() }; remove() restores the legacy shader.
 */
export function bindPhotorealImpostor(meshOrMaterial, { shadows = null, indirect = null, vis = null } = {}) {
  const material = meshOrMaterial?.isMesh ? meshOrMaterial.material : meshOrMaterial
  if (!material?.isShaderMaterial || !material.uniforms?.pigment)
    throw TypeError('bindPhotorealImpostor expects an impostor mesh or its material (createImpostor)')
  const known = material.userData.saltPhotoreal
  if (known) return known
  const sun = shadows ?? vis?.shadows ?? null
  const before = {
    fragmentShader: material.fragmentShader,
    toneMapped: material.toneMapped,
    fog: material.fog,
  }
  const defines = { ...material.defines, SALT_PHOTOREAL: 1 }
  const uniforms = material.uniforms
  // Uniform entries this bind sets, with what stood there before (undefined: added), for remove().
  const replaced = new Map()
  const setUniform = (key, value) => {
    if (!replaced.has(key)) replaced.set(key, Object.prototype.hasOwnProperty.call(uniforms, key) ? uniforms[key] : undefined)
    uniforms[key] = value
  }
  if (indirect?.uniforms?.saltIndSH) {
    defines.SALT_IMPOSTOR_SH = 1
    setUniform('saltIndSH', indirect.uniforms.saltIndSH)
    setUniform('saltIndMix', indirect.uniforms.saltIndMix)
  }
  if (sun?.uniforms?.saltSunStatic) {
    defines.SALT_SUN_VIS = 1
    for (const [key, value] of Object.entries(sun.uniforms)) setUniform(key, value)
    material.fragmentShader = SUN_SHADOW_GLSL + material.fragmentShader
  }
  material.defines = defines
  material.toneMapped = false
  material.fog = false
  material.needsUpdate = true
  const handle = {
    material,
    id: 'salt-impostor-photoreal-v1',
    units: 2 + (defines.SALT_SUN_VIS ? 2 : 0),
    remove: () => {
      if (material.userData.saltPhotoreal !== handle) return false
      delete material.userData.saltPhotoreal
      material.fragmentShader = before.fragmentShader
      // The current defines minus this bind's own: updateImpostor may have changed the others since.
      const kept = { ...material.defines }
      delete kept.SALT_PHOTOREAL
      delete kept.SALT_IMPOSTOR_SH
      delete kept.SALT_SUN_VIS
      material.defines = kept
      for (const [key, old] of replaced) {
        if (old === undefined) delete uniforms[key]
        else uniforms[key] = old
      }
      material.toneMapped = before.toneMapped
      material.fog = before.fog
      material.needsUpdate = true
      return true
    },
  }
  material.userData.saltPhotoreal = handle
  return handle
}

// Render into one reusable supersampled tile. The persistent MRT has no depth attachment.
function beginBake(renderer, tree, options) {
  if (renderer.capabilities.reversedDepthBuffer || renderer.capabilities.logarithmicDepthBuffer)
    throw Error('Use a standard WebGL depth buffer')
  const info = atlasInfo(options),
    { grid, tile, size, bytes } = info
  const settings = impostorSettings(options)
  const ss = settings.supersample
  if (
    tile * ss > renderer.capabilities.maxTextureSize ||
    info.peakBytes > (options.maxPeakBytes ?? 256 * 1024 * 1024)
  )
    throw RangeError('Impostor scratch buffer exceeds memory or GPU size limit')
  if (size > renderer.capabilities.maxTextureSize || bytes > (options.maxBytes ?? 128 * 1024 * 1024))
    throw RangeError('Atlas exceeds memory or GPU size limit')
  // Salt 2.0: info.peakBytes includes the ping-pong target of the edge padding.
  const { edgePadding, passes } = paddingOptions(options)
  const { center, radius } = captureFrame(tree, settings)
  const capture = new T.Scene()
  const camera = new T.OrthographicCamera(-radius, radius, radius, -radius, radius, 3 * radius)
  let temp = null,
    target = null,
    resolve = null
  // A failure while setting up (a bad material, a lost context) frees what was already created.
  try {
    for (const mesh of tree.children) {
      if (!mesh.geometry?.index?.count) continue
      capture.add(
        new T.Mesh(mesh.geometry, captureMaterial(mesh, settings, tree.recipe?.shader?.output?.unlit)),
      )
    }
    temp = new T.WebGLRenderTarget(tile * ss, tile * ss, {
      count: 2,
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter,
    })
    target = new T.WebGLRenderTarget(size, size, { depthBuffer: false, count: 2 })
    resolve = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        glslVersion: T.GLSL3,
        defines: { SS: ss },
        depthTest: false,
        depthWrite: false,
        uniforms: { base: { value: temp.textures[0] }, surface: { value: temp.textures[1] } },
        vertexShader: 'out vec2 tex;void main(){tex=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: resolveFragment,
      }),
    )
    resolve.frustumCulled = false
  } catch (error) {
    for (const mesh of capture.children) mesh.material.dispose()
    temp?.dispose()
    target?.dispose()
    if (resolve) {
      resolve.geometry.dispose()
      resolve.material.dispose()
    }
    throw error
  }
  let cursor = 0
  function draw(count) {
    const end = Math.min(info.views, cursor + count)
    const oldTarget = renderer.getRenderTarget(),
      oldFace = renderer.getActiveCubeFace(),
      oldLevel = renderer.getActiveMipmapLevel()
    const auto = renderer.autoClear,
      clear = renderer.getClearColor(new T.Color()),
      alpha = renderer.getClearAlpha(),
      xr = renderer.xr.enabled
    try {
      renderer.xr.enabled = false
      renderer.autoClear = false
      renderer.setClearColor(0, 0)
      for (; cursor < end; cursor++) {
        const i = cursor % grid,
          j = Math.floor(cursor / grid)
        const d = captureDirection(i, j, grid, info.system, settings)
        camera.position.copy(center).addScaledVector(d, 2 * radius)
        camera.up.copy(Math.abs(d.y) > 0.99999 ? new T.Vector3(0, 0, -Math.sign(d.y)) : up)
        camera.lookAt(center)
        renderer.setRenderTarget(temp)
        renderer.clear()
        renderer.render(capture, camera)
        target.viewport.set(i * tile, j * tile, tile, tile)
        renderer.setRenderTarget(target)
        renderer.render(resolve, camera)
      }
    } finally {
      renderer.setRenderTarget(oldTarget, oldFace, oldLevel)
      renderer.autoClear = auto
      renderer.setClearColor(clear, alpha)
      renderer.xr.enabled = xr
    }

    return cursor
  }
  function release(complete) {
    for (const mesh of capture.children) mesh.material.dispose()
    resolve.geometry.dispose()
    resolve.material.dispose()
    temp.dispose()
    if (!complete) {
      target.dispose()
      if (result !== target) result.dispose()
    }
  }
  let result = target
  function finish() {
    target.viewport.set(0, 0, size, size)
    if (edgePadding) result = dilateAtlas(renderer, target, camera, size, tile, passes)
    const cut =
      options.cutout === false
        ? null
        : computeImpostorCutout(tree, {
            center,
            radius,
            tile,
            padding: settings.padding,
            ...(typeof options.cutout === 'object' ? options.cutout : {}),
          })
    return {
      target: result,
      center,
      radius,
      ...info,
      settings,
      unlit: !!tree.recipe?.shader?.output?.unlit,
      alpha: edgePadding ? 'straight' : 'premultiplied',
      edgePadding: edgePadding ? passes : 0,
      cutout: cut ? cut.polygon : null,
      cutoutAreaRatio: cut ? cut.areaRatio : 1,
      dispose: () => result.dispose(),
    }
  }
  return { draw, release, finish, views: info.views }
}

export function bakeImpostor(renderer, tree, options = {}) {
  const job = beginBake(renderer, tree, options)
  let result
  try {
    job.draw(job.views)
    return (result = job.finish())
  } finally {
    job.release(!!result)
  }
}

// Restore all renderer state before yielding. A cancelled or failed bake frees
// both the scratch target and the partially drawn atlas.
export async function bakeImpostorAsync(renderer, tree, options = {}) {
  const job = beginBake(renderer, tree, options)
  const batch = Math.max(1, Math.min(job.views, Math.floor(options.viewsPerFrame) || 2))
  let result
  try {
    let done = 0
    while (done < job.views) {
      options.signal?.throwIfAborted()
      done = job.draw(batch)
      options.onProgress?.(done, job.views)
      if (done < job.views) await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    options.signal?.throwIfAborted()
    return (result = job.finish())
  } finally {
    job.release(!!result)
  }
}

// The same textures serve every placement. Transforms may use different scale factors along each axis.
// Salt 2.0: cutout true (default) draws the atlas's cutout polygon instead of the full quad when the atlas has one
// (bakeImpostor computes it; a loaded atlas without it keeps the quad); photoreal binds bindPhotorealImpostor.
export function createImpostor(
  atlas,
  {
    matrices,
    fast = false,
    castShadow = false,
    adaptive = false,
    debug = 'lit',
    cutout = true,
    photoreal = null,
    fade = 0,
  } = {},
) {
  const { center, radius, target, grid, tile } = atlas
  const useCutout = cutout && Array.isArray(atlas.cutout) && atlas.cutout.length >= 3
  const geometry = useCutout
    ? cutoutGeometry(atlas.cutout, radius)
    : new T.PlaneGeometry(2 * radius, 2 * radius)
  geometry.boundingSphere = new T.Sphere(center.clone(), radius * 1.08)
  geometry.boundingBox = geometry.boundingSphere.getBoundingBox(new T.Box3())
  const { defines, uniforms } = displayParameters(atlas.system ?? 'depth', atlas.settings, {
    fast,
    adaptive,
    debug,
  })
  const straight = atlas.alpha === 'straight' ? { STRAIGHT_ATLAS: 1 } : {}
  const material = new T.ShaderMaterial({
    lights: true,
    toneMapped: !atlas.unlit,
    fog: true,
    defines: { ...defines, ...straight },
    uniforms: {
      ...Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
      ...T.UniformsUtils.clone(T.UniformsLib.lights),
      ...T.UniformsUtils.clone(T.UniformsLib.fog),
      graphUnlit: { value: !!atlas.unlit },
      pigment: { value: target.textures[0] },
      details: { value: target.textures[1] },
      center: { value: center },
      radius: { value: radius },
      grid: { value: grid },
      tile: { value: tile },
      saltLodFade: new FloatUniform(0),
    },
    vertexShader: viewVertex,
    fragmentShader: viewFragment,
  })
  const packed = matrices instanceof Float32Array
  const mesh = matrices
    ? new T.InstancedMesh(geometry, material, packed ? matrices.length / 16 : matrices.length)
    : new T.Mesh(geometry, material)
  if (matrices) {
    if (packed) mesh.instanceMatrix.array = matrices
    else matrices.forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.instanceMatrix.needsUpdate = true
  }
  mesh.name = 'Tree impostor'
  mesh.userData.saltImpostor = true
  material.userData.saltImpostor = true
  mesh.userData.cutout = useCutout ? atlas.cutout.length : 0
  material.shadowSide = T.DoubleSide
  mesh.castShadow = castShadow
  mesh.customDepthMaterial = new T.ShaderMaterial({
    uniforms: material.uniforms,
    defines: { ...defines, ...straight, DEPTH_ONLY: 1 },
    vertexShader: viewVertex,
    fragmentShader: viewFragment,
  })
  setImpostorFade(mesh, fade)
  if (photoreal) bindPhotorealImpostor(mesh, photoreal === true ? {} : photoreal)
  // Change the reconstruction for this placement without recapturing the source.
  // Shadow and colour passes always share the same coverage and depth settings.
  mesh.updateImpostor = (values, view = 'lit') => {
    const next = displayParameters(
      atlas.system ?? 'depth',
      { ...atlas.settings, ...values },
      { fast, adaptive, debug: view },
    )
    const kept = saltDefines(material, next.defines)
    if (JSON.stringify(material.defines) !== JSON.stringify(kept)) {
      material.defines = kept
      mesh.customDepthMaterial.defines = { ...next.defines, ...straight, DEPTH_ONLY: 1 }
      material.needsUpdate = mesh.customDepthMaterial.needsUpdate = true
    }
    for (const [key, value] of Object.entries(next.uniforms)) material.uniforms[key].value = value
  }
  const release = mesh.dispose?.bind(mesh)
  mesh.dispose = () => {
    material.userData.saltPhotoreal?.remove()
    geometry.dispose()
    material.dispose()
    mesh.customDepthMaterial.dispose()
    release?.()
  }
  return mesh
}
export function createTreeLOD(
  tree,
  atlas,
  distance = (tree.parameters ?? tree.recipe).height * 6,
  options = {},
) {
  const lod = new T.LOD()
  lod.addLevel(tree, 0)
  lod.addLevel(createImpostor(atlas, options), distance, 0.1)
  return lod
}

// Reuse editor exports in a forest without generating or retaining the source mesh.
export function loadAtlas(metadata, colour, surface) {
  const settings = impostorSettings({ ...metadata.settings, grid: metadata.grid, tile: metadata.tile })
  const info = atlasInfo({ ...settings, system: metadata.system })
  if (
    metadata.version !== 1 ||
    !Number.isFinite(metadata.radius) ||
    metadata.radius <= 0 ||
    !Array.isArray(metadata.center) ||
    metadata.center.length !== 3 ||
    !metadata.center.every(Number.isFinite)
  )
    throw Error('Invalid atlas metadata')
  const textures = [colour, surface].map((data) => {
    if (!(data instanceof Uint8Array) || data.byteLength !== info.bytes / 2)
      throw Error('Invalid atlas byte length')
    const texture = new T.DataTexture(data, info.size, info.size)
    texture.minFilter = texture.magFilter = T.LinearFilter
    texture.needsUpdate = true
    return texture
  })
  return {
    ...info,
    settings,
    target: { textures },
    center: new T.Vector3().fromArray(metadata.center),
    radius: metadata.radius,
    unlit: !!metadata.recipe?.shader?.output?.unlit,
    // Salt 2.0: atlases exported after edge padding say so; older ones are premultiplied and have no cutout.
    alpha: metadata.alpha === 'straight' ? 'straight' : 'premultiplied',
    cutout: validCutout(metadata.cutout) ? metadata.cutout.map((p) => [p[0], p[1]]) : null,
    cutoutAreaRatio: validCutout(metadata.cutout) ? Math.abs(polygonArea(metadata.cutout)) / 4 : 1,
    dispose: () => textures.forEach((t) => t.dispose()),
  }
}

export function validCutout(c) {
  return (
    Array.isArray(c) &&
    c.length >= 3 &&
    c.length <= 64 &&
    c.every(
      (p) =>
        Array.isArray(p) &&
        p.length >= 2 &&
        typeof p[0] === 'number' &&
        typeof p[1] === 'number' &&
        Number.isFinite(p[0]) &&
        Number.isFinite(p[1]) &&
        Math.abs(p[0]) <= 1 &&
        Math.abs(p[1]) <= 1,
    ) &&
    Math.abs(polygonArea(c)) > 1e-6
  )
}
