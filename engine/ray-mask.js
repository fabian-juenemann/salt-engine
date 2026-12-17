import {
  ClampToEdgeWrapping, DataTexture, LinearFilter, NoColorSpace,
  RedFormat, RGFormat, RGBAFormat, UnsignedByteType, Vector4
} from 'three';

const SWIZZLE = ['x', 'y', 'z', 'w'];
const FORMATS = [RedFormat, RGFormat, RGBAFormat, RGBAFormat];
const MAX_SIZE = 16384;

function readVec3(v, label) {
  if (!v || typeof v !== 'object') throw TypeError(`Expected ${label} vector`);
  const x = v.x ?? v[0], y = v.y ?? v[1], z = v.z ?? v[2];
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw RangeError(`Expected finite ${label} coordinates`);
  }
  return [x, y, z];
}

function smooth01(x) {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}

function checkChannel(index, channels) {
  if (!Number.isInteger(index) || index < 0 || index >= channels) {
    throw RangeError(`Bad channel index: ${index}`);
  }
}

function packTexture(data, width, height, channels) {
  const stride = channels === 3 ? 4 : channels;
  let pixels;
  if (channels === 3) {
    // Expand 3-channel charts to RGBA for WebGL2 compatibility.
    pixels = new Uint8Array(width * height * 4);
    for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
      pixels[j] = data[i]; pixels[j + 1] = data[i + 1]; pixels[j + 2] = data[i + 2]; pixels[j + 3] = 255;
    }
  } else {
    pixels = data;
  }
  const texture = new DataTexture(pixels, width, height, FORMATS[channels - 1], UnsignedByteType);
  texture.colorSpace = NoColorSpace;
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return { texture, pixels, stride };
}

function buildBasis(origin, u, v) {
  const o = readVec3(origin, 'origin'), a = readVec3(u, 'u'), b = readVec3(v, 'v');
  const nx = a[1] * b[2] - a[2] * b[1], ny = a[2] * b[0] - a[0] * b[2], nz = a[0] * b[1] - a[1] * b[0];
  const lenU2 = a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
  const lenV2 = b[0] * b[0] + b[1] * b[1] + b[2] * b[2];
  const area2 = nx * nx + ny * ny + nz * nz;
  if (!(lenU2 > 0 && lenV2 > 0 && Number.isFinite(area2) && area2 > 1e-12 * lenU2 * lenV2)) {
    throw RangeError('Degenerate planar chart basis');
  }
  const invA = 1 / Math.sqrt(area2), invA2 = 1 / area2;
  // Dual vectors handle arbitrary world-space rotation, scale and shear.
  const uDual = [(b[1] * nz - b[2] * ny) * invA2, (b[2] * nx - b[0] * nz) * invA2, (b[0] * ny - b[1] * nx) * invA2];
  const vDual = [(ny * a[2] - nz * a[1]) * invA2, (nz * a[0] - nx * a[2]) * invA2, (nx * a[1] - ny * a[0]) * invA2];
  const nUnit = [nx * invA, ny * invA, nz * invA];
  if (![...uDual, ...vDual, ...nUnit].every(Number.isFinite)) throw RangeError('Non-finite chart basis');
  return { origin: o, uDual, vDual, nUnit };
}


// One projection and fetch can control up to four independent light sources.
// This chunk can be shared by a directional filter and a local lamp.
const header=`
#ifndef SALT_RAY_MASK
#define SALT_RAY_MASK
uniform sampler2D saltRayMap;
uniform vec4 saltRayO,saltRayU,saltRayV,saltRayN;
vec4 saltRayVisibility(vec3 p){
  vec3 d=p-saltRayO.xyz;
  vec2 uv=vec2(dot(d,saltRayU.xyz),dot(d,saltRayV.xyz));
  vec2 edge=smoothstep(vec2(0.),vec2(1.),min(uv,1.-uv)*vec2(saltRayU.w,saltRayV.w));
  float off=abs(dot(d,saltRayN.xyz))*saltRayN.w;
  float blend=edge.x*edge.y*(1.-smoothstep(0.,1.,off));
  return mix(vec4(saltRayO.w),textureLod(saltRayMap,uv,0.),blend);
}
#endif
`;

export class RayMask {
  constructor(chart, options = {}) {
    if (!chart || typeof chart !== 'object') throw TypeError('Expected chart object');
    if (!options || typeof options !== 'object') throw TypeError('Expected options object');
    const { width, height, data } = chart;
    const channels = chart.channels === undefined ? 1 : chart.channels;
    const { outside = 1, distance = 0.25 } = options;
    if (!Number.isInteger(width) || width < 1 || width > MAX_SIZE) throw RangeError('Bad chart width');
    if (!Number.isInteger(height) || height < 1 || height > MAX_SIZE) throw RangeError('Bad chart height');
    if (!Number.isInteger(channels) || channels < 1 || channels > 4) throw RangeError('Bad chart channels');
    if (!(data instanceof Uint8Array)) throw TypeError('Expected Uint8Array chart data');
    if (data.length !== width * height * channels) throw RangeError('Chart data length mismatch');
    if (typeof outside !== 'number' || !Number.isFinite(outside) || outside < 0 || outside > 1) {
      throw RangeError('Bad outside visibility');
    }
    if (typeof distance !== 'number' || Number.isNaN(distance) || distance <= 0) {
      throw RangeError('Bad plane distance');
    }
    const basis = buildBasis(chart.origin, chart.u, chart.v);
    const { texture, pixels, stride } = packTexture(data, width, height, channels);
    const invDistance = distance === Infinity ? 0 : 1 / distance;
    this.bytes=pixels.byteLength;
    this.rays=chart.stats?.rays??0;
    this.header=header;
    this._pixels = pixels;
    this._stride = stride;
    this._basis = basis;
    this._invDistance = invDistance;
    this.width = width;
    this.height = height;
    this.channels = channels;
    this.outside = outside;
    this.distance = distance;
    this.texture = texture;
    this.disposed = false;
    this.uniforms={
      saltRayMap:{value:texture},
      saltRayO:{value:new Vector4(...basis.origin,outside)},
      saltRayU:{value:new Vector4(...basis.uDual,2*width)},
      saltRayV:{value:new Vector4(...basis.vDual,2*height)},
      saltRayN:{value:new Vector4(...basis.nUnit,invDistance)}
    }
  }

  filter(index=0){
    if(this.disposed)throw Error('RayMask is disposed');
    checkChannel(index,this.channels);
    return {uniforms:this.uniforms,header:header+`vec3 tintAt(vec3 p){return vec3(saltRayVisibility(p).${SWIZZLE[index]});}\n`}
  }

  // LocalLights owns the emitter slots and the BRDF. Only gate its static
  // direct contribution. A mapping of -1 keeps a moving light unmasked.
  lamp(lights,channels){
    if(this.disposed)throw Error('RayMask is disposed');
    const slots=lights?.positions?.length;
    if(!slots||!lights.header?.includes('vec3 radiance=vec3(0.);')||
       !lights.header.includes('radiance+=em.rgb*value'))throw TypeError('Expected LocalLights');
    const use=channels??Array.from({length:slots},(_,i)=>i<this.channels?i:-1);
    if(!Array.isArray(use)||use.length!==slots)throw RangeError('Expected one channel per light');
    let body='float visibility=1.;';
    for(let i=0;i<slots;i++){
      const channel=use[i];
      if(channel===-1)continue;
      checkChannel(channel,this.channels);
      body+=`if(i==${i})visibility=mask.${SWIZZLE[channel]};`
    }
    const source=lights.header
      .replace('vec3 radiance=vec3(0.);','vec3 radiance=vec3(0.);vec4 mask=saltRayVisibility(p);')
      .replace('float invD=',()=>body+'if(visibility<=0.)continue;float invD=')
      .replace('radiance+=em.rgb*value','radiance+=visibility*em.rgb*value');
    return {uniforms:{...this.uniforms,...lights.uniforms},header:header+source,apply:lights.apply}
  }

  report(){
    return {rays:this.rays,bytes:this.disposed?0:this.bytes,updates:0,dirty:false,cached:!this.disposed}
  }

  visibility(index, point) {
    if(this.disposed)throw Error('RayMask is disposed');
    checkChannel(index, this.channels);
    const [px, py, pz] = readVec3(point, 'point');
    const { origin, uDual, vDual, nUnit } = this._basis;
    const dx = px - origin[0], dy = py - origin[1], dz = pz - origin[2];
    const s = dx * uDual[0] + dy * uDual[1] + dz * uDual[2];
    const t = dx * vDual[0] + dy * vDual[1] + dz * vDual[2];
    const h = dx * nUnit[0] + dy * nUnit[1] + dz * nUnit[2];
    const w = smooth01(Math.min(s, 1 - s) * 2 * this.width)
      * smooth01(Math.min(t, 1 - t) * 2 * this.height)
      * (1 - smooth01(Math.abs(h) * this._invDistance));
    if (w <= 0) return this.outside;
    const u = s < 0 ? 0 : s > 1 ? 1 : s;
    const v = t < 0 ? 0 : t > 1 ? 1 : t;
    const fx = u * this.width - 0.5, fy = v * this.height - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const ax = fx - x0, ay = fy - y0;
    const i0 = Math.max(0, Math.min(this.width - 1, x0));
    const i1 = Math.max(0, Math.min(this.width - 1, x0 + 1));
    const j0 = Math.max(0, Math.min(this.height - 1, y0));
    const j1 = Math.max(0, Math.min(this.height - 1, y0 + 1));
    const p = this._pixels, st = this._stride, r0 = j0 * this.width, r1 = j1 * this.width;
    const c00 = p[(r0 + i0) * st + index] / 255, c10 = p[(r0 + i1) * st + index] / 255;
    const c01 = p[(r1 + i0) * st + index] / 255, c11 = p[(r1 + i1) * st + index] / 255;
    const sample = (c00 + (c10 - c00) * ax) * (1 - ay) + (c01 + (c11 - c01) * ax) * ay;
    return this.outside + (sample - this.outside) * w;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.texture.dispose();this.texture.image.data=null;this._pixels=null;
  }
}
