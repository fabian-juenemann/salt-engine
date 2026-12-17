import { Color, Vector3 } from 'three';
import { hookMaterial } from './material-hooks.js';

const SHAPES = Object.freeze({ sphere: 0, plane: 1, height: 2 });
const STYLES = Object.freeze({ blueprint: 0, palette: 1, thermal: 2, 'ink-hatch': 3, xray: 4, risograph: 5, 'cad-paper': 6 });
const STYLE_DEFAULTS = Object.freeze({
  blueprint:   { altColor: 0x0e2c5c, gridColor: 0x4ad4ff },
  palette:     { altColor: 0x1c2838, gridColor: 0x4ad4ff },
  thermal:     { altColor: 0x0e2c5c, gridColor: 0x4ad4ff },
  'ink-hatch': { altColor: 0xebe4d5, gridColor: 0x1c1917 },
  xray:        { altColor: 0x07131d, gridColor: 0x40f2ff },
  risograph:   { altColor: 0xf4ede0, gridColor: 0xc82b3a },
  'cad-paper': { altColor: 0xf2f0e8, gridColor: 0x242a32 }
});

function toVec3(v, fallback) {
  if (v?.isVector3) return v.clone();
  if (Array.isArray(v) && v.length === 3) return new Vector3(v[0], v[1], v[2]);
  return fallback.clone();
}

const SWAP_FRAG_HEADER = `
uniform int uSwapShape;
uniform int uSwapStyle;
uniform vec3 uSwapOrigin;
uniform vec3 uSwapNormal;
uniform float uSwapRadius;
uniform float uSwapEdgeWidth;
uniform vec3 uSwapEdgeColor;
uniform float uSwapEdgeGlow;
uniform vec3 uSwapAltColor;
uniform vec3 uSwapGridColor;
uniform float uSwapGridScale;
uniform float uSwapEnabled;
varying vec3 vSaltSwapWPos;

float saltSwapDist(vec3 wp) {
  if (uSwapEnabled < 0.5) return 1e6;
  if (uSwapShape == 0) return length(wp - uSwapOrigin) - uSwapRadius;
  if (uSwapShape == 1) return dot(wp - uSwapOrigin, normalize(uSwapNormal)) - uSwapRadius;
  return wp.y - uSwapRadius;
}

float saltSwapGrid(vec3 wp, float scale) {
  vec3 coord = wp * scale;
  vec3 fw = fwidth(coord);
  vec3 dist = abs(fract(coord - 0.5) - 0.5);
  // Ignore axes that do not vary across screen pixels (prevents flat floors at y=0 or walls at x=0/z=0 from flooding solid grid color!)
  vec3 grid = vec3(
    fw.x > 1e-4 ? dist.x / max(fw.x, 0.001) : 1.0,
    fw.y > 1e-4 ? dist.y / max(fw.y, 0.001) : 1.0,
    fw.z > 1e-4 ? dist.z / max(fw.z, 0.001) : 1.0
  );
  float line = min(min(grid.x, grid.y), grid.z);
  return 1.0 - min(line, 1.0);
}
`;

/**
 * Live spatial rule/style transition across an entire Three.js scene.
 * Wipes seamlessly between standard PBR materials and an alternate visual reality
 * (architectural blueprint wireframe grid, alternate palette, or thermal survey)
 * along an expanding sphere, moving plane, or height sweep with a glowing HDR seam edge.
 */
export class RealitySwap {
  constructor({
    shape = 'sphere',
    style = 'blueprint',
    origin = [0, 0, 0],
    normal = [0, 0, -1],
    radius = -1,
    edgeWidth = 0.5,
    edgeColor = 0xff5a2b,
    edgeGlow = 2.6,
    altColor,
    gridColor,
    gridScale = 0.8,
    enabled = true
  } = {}) {
    this._shapeName = Object.hasOwn(SHAPES, shape) ? shape : 'sphere';
    this._styleName = Object.hasOwn(STYLES, style) ? style : 'blueprint';
    const def = STYLE_DEFAULTS[this._styleName] ?? STYLE_DEFAULTS.blueprint;
    this.uniforms = {
      uSwapShape: { value: SHAPES[this._shapeName] },
      uSwapStyle: { value: STYLES[this._styleName] },
      uSwapOrigin: { value: toVec3(origin, new Vector3(0, 0, 0)) },
      uSwapNormal: { value: toVec3(normal, new Vector3(0, 0, -1)).normalize() },
      uSwapRadius: { value: radius },
      uSwapEdgeWidth: { value: Math.max(0.05, edgeWidth) },
      uSwapEdgeColor: { value: new Color(edgeColor) },
      uSwapEdgeGlow: { value: edgeGlow },
      uSwapAltColor: { value: new Color(altColor ?? def.altColor) },
      uSwapGridColor: { value: new Color(gridColor ?? def.gridColor) },
      uSwapGridScale: { value: gridScale },
      uSwapEnabled: { value: enabled ? 1.0 : 0.0 }
    };
    this._patched = new WeakSet();
  }

  get enabled() { return this.uniforms.uSwapEnabled.value >= 0.5; }
  set enabled(v) { this.uniforms.uSwapEnabled.value = v ? 1.0 : 0.0; }

  get shape() { return this._shapeName; }
  set shape(v) {
    if (!Object.hasOwn(SHAPES, v)) throw RangeError(`Unknown RealitySwap shape "${v}". Allowed: sphere, plane, height`);
    this._shapeName = v;
    this.uniforms.uSwapShape.value = SHAPES[v];
  }

  get style() { return this._styleName; }
  set style(v) {
    if (!Object.hasOwn(STYLES, v)) throw RangeError(`Unknown RealitySwap style "${v}". Allowed: blueprint, palette, thermal, ink-hatch, xray, risograph, cad-paper`);
    this._styleName = v;
    this.uniforms.uSwapStyle.value = STYLES[v];
  }

  get origin() { return this.uniforms.uSwapOrigin.value; }
  set origin(v) { this.uniforms.uSwapOrigin.value.copy(toVec3(v, this.uniforms.uSwapOrigin.value)); }

  get normal() { return this.uniforms.uSwapNormal.value; }
  set normal(v) { this.uniforms.uSwapNormal.value.copy(toVec3(v, this.uniforms.uSwapNormal.value)).normalize(); }

  get radius() { return this.uniforms.uSwapRadius.value; }
  set radius(v) { this.uniforms.uSwapRadius.value = v; }

  get edgeWidth() { return this.uniforms.uSwapEdgeWidth.value; }
  set edgeWidth(v) { this.uniforms.uSwapEdgeWidth.value = Math.max(0.05, v); }

  get edgeGlow() { return this.uniforms.uSwapEdgeGlow.value; }
  set edgeGlow(v) { this.uniforms.uSwapEdgeGlow.value = v; }

  patchMaterial(material, { highContrastSign = false } = {}) {
    if (!material || this._patched.has(material) || material.isShaderMaterial) return material;
    // Depth, normal and shadow materials have no shaded colour to swap.
    if (material.isMeshDepthMaterial || material.isMeshDistanceMaterial || material.isMeshNormalMaterial || material.isShadowMaterial) return material;
    const id = highContrastSign ? 'salt-reality-swap-sign-v2' : 'salt-reality-swap-v2';
    // One function per effect, so its trial run happens once per material type.
    this._effects ??= {};
    hookMaterial(material, id, this._effects[id] ??= patch => {
      const swapFragBody = highContrastSign
        ? `float saltSwapD = saltSwapDist(vSaltSwapWPos);
          float saltSwapMask = 1.0 - smoothstep(-uSwapEdgeWidth * 0.5, uSwapEdgeWidth * 0.5, saltSwapD);
          float saltSwapSeam = exp(-pow(saltSwapD / max(uSwapEdgeWidth * 0.32, 0.02), 2.0)) * step(-1000.0, uSwapRadius);
          if (saltSwapMask > 0.001) {
            // Keep 3D signage razor-legible: dark ink on light-paper styles (ink-hatch/risograph/cad-paper), crisp cyan on dark styles!
            vec3 hiSign = (uSwapStyle == 3 || uSwapStyle == 5 || uSwapStyle == 6)
              ? vec3(0.06, 0.05, 0.05)
              : mix(uSwapGridColor, vec3(0.16, 0.92, 1.0), 0.28) * 1.06;
            outgoingLight = mix(outgoingLight, hiSign, saltSwapMask);
          }
          outgoingLight += uSwapEdgeColor * uSwapEdgeGlow * saltSwapSeam;`
        : `float saltSwapD = saltSwapDist(vSaltSwapWPos);
          float saltSwapMask = 1.0 - smoothstep(-uSwapEdgeWidth * 0.5, uSwapEdgeWidth * 0.5, saltSwapD);
          float saltSwapSeam = exp(-pow(saltSwapD / max(uSwapEdgeWidth * 0.32, 0.02), 2.0)) * step(-1000.0, uSwapRadius);
          if (saltSwapMask > 0.001) {
            if (uSwapStyle == 0) {
              // Override lit outgoingLight cleanly so blueprint grids stay deep cobalt & razor-sharp even under blazing noon sun!
              float g = saltSwapGrid(vSaltSwapWPos, uSwapGridScale);
              float shade = clamp(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)) * 0.32 + 0.62, 0.55, 1.15);
              vec3 bp = uSwapAltColor * shade + uSwapGridColor * g * 1.35;
              outgoingLight = mix(outgoingLight, bp, saltSwapMask);
            } else if (uSwapStyle == 1) {
              float luma = clamp(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)), 0.15, 2.2);
              outgoingLight = mix(outgoingLight, uSwapAltColor * luma, saltSwapMask);
            } else if (uSwapStyle == 2) {
              float tH = clamp(vSaltSwapWPos.y * 0.08 + 0.25, 0.0, 1.0);
              vec3 therm = mix(vec3(0.08, 0.05, 0.35), mix(vec3(0.95, 0.22, 0.08), vec3(1.0, 0.95, 0.55), smoothstep(0.45, 1.0, tH)), smoothstep(0.0, 0.55, tH));
              outgoingLight = mix(outgoingLight, therm * 1.15, saltSwapMask);
            } else if (uSwapStyle == 3) {
              // Architectural charcoal cross-hatch ink drawing on warm paper
              float lum = clamp(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.5);
              vec2 hp = (vSaltSwapWPos.xz + vSaltSwapWPos.xy * 0.75) * (uSwapGridScale * 7.5);
              float line1 = 1.0 - smoothstep(0.06, 0.14, abs(fract(hp.x + hp.y) - 0.5));
              float line2 = 1.0 - smoothstep(0.06, 0.14, abs(fract(hp.x - hp.y) - 0.5));
              float hatch = (lum < 0.78 ? line1 * 0.72 : 0.0) + (lum < 0.42 ? line2 * 0.65 : 0.0);
              float contour = saltSwapGrid(vSaltSwapWPos, uSwapGridScale * 0.5) * 0.38;
              vec3 paper = uSwapAltColor * (0.85 + 0.15 * clamp(lum, 0.0, 1.0));
              vec3 ink = mix(paper, uSwapGridColor, clamp(hatch + contour, 0.0, 0.92));
              outgoingLight = mix(outgoingLight, ink, saltSwapMask);
            } else if (uSwapStyle == 4) {
              // Luminous X-ray structural scan with Fresnel edge glow + fine grid
              vec3 wn = normalize(cross(dFdx(vSaltSwapWPos), dFdy(vSaltSwapWPos)) + vec3(0.0, 1e-5, 0.0));
              vec3 vd = normalize(cameraPosition - vSaltSwapWPos);
              float rim = pow(1.0 - abs(dot(wn, vd)), 2.0);
              float g = saltSwapGrid(vSaltSwapWPos, uSwapGridScale * 1.35);
              float scan = smoothstep(0.84, 1.0, sin(vSaltSwapWPos.y * 12.0));
              vec3 xr = uSwapAltColor + uSwapGridColor * (rim * 1.45 + g * 0.9 + scan * 0.22);
              outgoingLight = mix(outgoingLight, xr, saltSwapMask);
            } else if (uSwapStyle == 5) {
              // Two-tone archival Risograph halftone print (warm paper + vermilion crimson & Prussian blue dots)
              float lum = clamp(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.5);
              vec2 screenP = (vSaltSwapWPos.xz + vSaltSwapWPos.xy * 0.65) * (uSwapGridScale * 6.5);
              vec2 cell1 = fract(screenP) - 0.5;
              vec2 cell2 = fract(screenP * 1.08 + vec2(0.37, 0.19)) - 0.5;
              float dotA = 1.0 - smoothstep(0.06, 0.14, length(cell1) - (1.0 - clamp(lum, 0.0, 1.0)) * 0.42);
              float dotB = 1.0 - smoothstep(0.06, 0.14, length(cell2) - (0.72 - clamp(lum, 0.0, 0.72)) * 0.48);
              vec3 paper = uSwapAltColor * (0.94 + 0.06 * sin(vSaltSwapWPos.x * 19.0 + vSaltSwapWPos.z * 17.0));
              vec3 blueInk = vec3(0.08, 0.24, 0.52);
              vec3 riso = mix(paper, uSwapGridColor, dotA * 0.78);
              riso = mix(riso, blueInk, dotB * 0.74);
              outgoingLight = mix(outgoingLight, riso, saltSwapMask);
            } else {
              // Crisp architectural CAD drawing on bright vellum paper with fine graphite elevation lines
              float lum = clamp(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.5);
              vec3 wn = normalize(cross(dFdx(vSaltSwapWPos), dFdy(vSaltSwapWPos)) + vec3(0.0, 1e-5, 0.0));
              vec3 vd = normalize(cameraPosition - vSaltSwapWPos);
              float edge = smoothstep(0.55, 0.92, 1.0 - abs(dot(wn, vd)));
              float gMajor = saltSwapGrid(vSaltSwapWPos, uSwapGridScale * 0.5);
              float gMinor = saltSwapGrid(vSaltSwapWPos, uSwapGridScale * 2.0) * 0.35;
              vec3 vellum = uSwapAltColor * (0.88 + 0.12 * clamp(lum, 0.0, 1.0));
              vec3 cad = mix(vellum, uSwapGridColor, clamp(gMajor * 0.72 + gMinor + edge * 0.65, 0.0, 0.92));
              outgoingLight = mix(outgoingLight, cad, saltSwapMask);
            }
          }
          outgoingLight += uSwapEdgeColor * uSwapEdgeGlow * saltSwapSeam;`;
      patch
        .uniforms(this.uniforms)
        .vertex('common', 'varying vec3 vSaltSwapWPos;')
        .vertex(worldAnchor(patch), patch.material.isSpriteMaterial ? 'vSaltSwapWPos = modelMatrix[ 3 ].xyz;' : `vec4 saltSwapWP = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            saltSwapWP = instanceMatrix * saltSwapWP;
          #endif
          saltSwapWP = modelMatrix * saltSwapWP;
          vSaltSwapWPos = saltSwapWP.xyz;`)
        .fragment('common', SWAP_FRAG_HEADER)
        .fragment('opaque_fragment', swapFragBody, 'before');
    });
    this._patched.add(material);
    return material;
  }

  /** Forgiving alias for patchMaterial(material). */
  applyToMaterial(material, options) {
    return this.patchMaterial(material, options);
  }

  apply(root, { preserveSignContrast = true } = {}) {
    if (!root?.traverse) throw TypeError('RealitySwap.apply expects a Three.js Scene, Group or Mesh');
    if (root.userData && !root.userData.noSwap) root.userData.__saltSwap = this;
    const isExcluded = obj => {
      let cur = obj;
      while (cur) {
        if (cur.userData?.noSwap) return true;
        cur = cur.parent;
      }
      return false;
    };
    root.traverse(obj => {
      if (isExcluded(obj)) return;
      if (obj.userData) obj.userData.__saltSwap = this;
      if (!obj.isMesh) return;
      const isSign = !!(preserveSignContrast && (obj.userData?.saltSign3D || obj.parent?.userData?.saltSign3D));
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && !m.isShaderMaterial) {
          this.patchMaterial(m, { highContrastSign: isSign });
          if (m.userData) m.userData.__saltSwap = this;
        }
      }
    });
    return this;
  }

  dispose() {
    // Uniform objects are lightweight plain values; nothing GPU-allocated to dispose.
  }
}

// Matcap shaders have no world position chunk. The fog chunk follows the final
// vertex position in every built-in mesh shader.
function worldAnchor(patch) {
  return patch.has('vertex', 'worldpos_vertex') ? 'worldpos_vertex' : 'fog_vertex';
}

/**
 * Patch any MeshStandardMaterial with world-space triplanar architectural surface grain
 * (eliminates stretched UVs on procedural boxes/monoliths) + automatic top-surface desert dust/sand accumulation.
 */
export function applyTriplanar(material, {
  scale = 0.65,
  contrast = 0.16,
  dustColor = 0xdccbb0,
  dustAmount = 0.35,
  dustSharpness = 3.5
} = {}) {
  if (!material || material.isShaderMaterial) return material;
  const u = {
    uTriScale: { value: scale },
    uTriContrast: { value: contrast },
    uDustColor: { value: new Color(dustColor) },
    uDustAmount: { value: dustAmount },
    uDustSharp: { value: dustSharpness }
  };
  if (material.isSpriteMaterial || material.isPointsMaterial || material.isLineBasicMaterial) {
    throw TypeError(`applyTriplanar needs the material of a surface with normals, not ${material.type}`);
  }
  // The unlit shader has no objectNormal. The mesh attribute is always there.
  const normal = material.isMeshBasicMaterial ? 'normal' : 'objectNormal';
  hookMaterial(material, 'salt-triplanar-v2', patch => patch
    .uniforms(u)
    .vertex('common', 'varying vec3 vSaltTriWPos;\nvarying vec3 vSaltTriWNorm;')
    .vertex(worldAnchor(patch), `vec4 saltTriWP = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        saltTriWP = instanceMatrix * saltTriWP;
        vSaltTriWNorm = mat3( modelMatrix ) * mat3( instanceMatrix ) * ${normal};
      #else
        vSaltTriWNorm = mat3( modelMatrix ) * ${normal};
      #endif
      vSaltTriWNorm /= max( length( vSaltTriWNorm ), 1e-6 );
      saltTriWP = modelMatrix * saltTriWP;
      vSaltTriWPos = saltTriWP.xyz;`)
    .fragment('common', `uniform float uTriScale, uTriContrast, uDustAmount, uDustSharp;
      uniform vec3 uDustColor;
      varying vec3 vSaltTriWPos, vSaltTriWNorm;
      float saltHash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float saltVNoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(saltHash21(i), saltHash21(i + vec2(1.0, 0.0)), f.x),
                   mix(saltHash21(i + vec2(0.0, 1.0)), saltHash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }`)
    .fragment('color_fragment', `// A geometry without normals gets the flat normal of each face.
      vec3 triN = dot(vSaltTriWNorm, vSaltTriWNorm) > 1e-6 ? vSaltTriWNorm : cross(dFdx(vSaltTriWPos), dFdy(vSaltTriWPos));
      triN /= max(length(triN), 1e-20);
      vec3 triW = pow(abs(triN), vec3(4.0));
      triW /= max(triW.x + triW.y + triW.z, 0.001);
      vec3 tp = vSaltTriWPos * uTriScale;
      float nXY = saltVNoise(tp.xy) * 0.65 + saltVNoise(tp.xy * 3.1) * 0.35;
      float nYZ = saltVNoise(tp.yz) * 0.65 + saltVNoise(tp.yz * 3.1) * 0.35;
      float nXZ = saltVNoise(tp.xz) * 0.65 + saltVNoise(tp.xz * 3.1) * 0.35;
      float grain = nYZ * triW.x + nXZ * triW.y + nXY * triW.z;
      diffuseColor.rgb *= 1.0 + (grain - 0.5) * 2.0 * uTriContrast;
      float topMask = pow(clamp(triN.y, 0.0, 1.0), uDustSharp);
      diffuseColor.rgb = mix(diffuseColor.rgb, uDustColor, topMask * uDustAmount * (0.65 + 0.35 * nXZ));`));
  material.userData.triplanarUniforms = u;
  return material;
}
