import {
  AddEquation, BufferAttribute, BufferGeometry, Camera, Color, CustomBlending, DataTexture, DataUtils, DoubleSide, DynamicDrawUsage, FloatType, Group, HalfFloatType,
  InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LineSegments, Matrix3, Matrix4, Mesh, NearestFilter, NoBlending, OneFactor, RGBAFormat,
  RGBAIntegerFormat, Scene, ShaderMaterial, UnsignedByteType, UnsignedShortType, Vector2, Vector4, WebGLRenderTarget, ZeroFactor
} from 'three';
import { AssetPool, BudgetError } from './lifetime.js';
import { magnitudeToLog, openStarCell, readStarHead, StarChoice, unpackStarCell } from './star-cells.js';

export { colourToKelvin, starPalette } from './star-colour.js';
export { logToMagnitude, magnitudeToLog, readStarCell, readStarHead, StarChoice } from './star-cells.js';

// The Sun gives 133334 lx outside the atmosphere (Darula, Kittler & Gueymard
// 2005, Solar Energy 79, 559) at the magnitude G = -26.90 (Casagrande &
// VandenBerg 2018, MNRAS 479, L102). A star of magnitude 0 is this much fainter.
const LUX = 133334 * 10 ** (-0.4 * 26.90);

// Magnitude of the star whose light fills one pixel with display white. The
// exposure follows photometry.js: white is 1.2 * 2 ** ev100 candela per square
// metre. pixel is the angle of a pixel in the middle of the view in radians.
export function starWhite(ev100, pixel) {
  if (!Number.isFinite(ev100) || !(pixel > 0 && pixel < Infinity)) throw RangeError('Expected an exposure value and the angle of a pixel');
  return 2.5 * Math.log10(LUX / (pixel * pixel * 1.2 * 2 ** ev100));
}

// Stars per entry of a list: an entry names the last star, and with it the first.
const DOTS = 64, DISCS = 8;
// Cells side by side in the table of the drawn cells.
const CELLS = 64;
// A faint glow keeps its digits in 16 bit numbers when it is stored this much stronger.
const GAIN = 64;
// Two rows of numbers per drawn cell. A star lies at (q - eye) * step - rest:
// both q and eye are whole steps of the cell, so nothing trembles close by.
const pull = size => `
precision highp usampler2D;
uniform usampler2D uHigh,uLow,uList;
uniform sampler2D uCells,uPalette;
uniform mat3 uTurn;
uniform mat4 uLens;
uniform vec4 uLight; // base logarithm, logarithm at 0, step, 1 / ramp
uniform float uFar;
uniform vec2 uShare; // light at which a star starts to change from dot to disc, 1 / width of the change
flat varying vec3 vLight;
float grain,shift; // smallest step of light in this cell, and where between two steps the star is rounded up
bool star(int id,out vec3 ray,out float light){
  int entry=id/${size};
  uvec4 e=texelFetch(uList,ivec2(entry&255,entry>>8),0); // cell, last star, row in the store and grain, share
  int cell=int(e.x),last=int(e.y),i=last-last%${size}+id%${size};
  if(i>last)return false;
  ivec2 row=ivec2((cell&${CELLS - 1})*2,cell/${CELLS}),at=ivec2(i,int(e.z&4095u));
  vec4 a=texelFetch(uCells,row,0),b=texelFetch(uCells,row+ivec2(1,0),0);
  uvec4 h=texelFetch(uHigh,at,0),l=texelFetch(uLow,at,0);
  vec3 p=(vec3(h.xyz*256u+l.xyz)-a.xyz)*a.w-b.xyz;
  float log2l=uLight.y+uLight.z*float(h.w);
  grain=exp2(float(e.z>>12)-15.);shift=fract(float(i)*.61803399);
  ray=uTurn*p;
  light=clamp((log2l-b.w)*uLight.w,0.,1.)*float(e.w)/65535.*min(exp2(log2l+uLight.x)/max(dot(p,p),1e-30),1e20);
  vLight=texelFetch(uPalette,ivec2(int(l.w),0),0).rgb*light;
  return ray.z<0.;
}
float share(float light){return clamp((light-uShare.x)*uShare.y,0.,1.);}
vec4 place(vec3 ray){
  float w=-ray.z;
  return vec4(uLens[0][0]*ray.x+uLens[2][0]*ray.z,uLens[1][1]*ray.y+uLens[2][1]*ray.z,uFar*w,w);
}`;
// A faint star is a line of one pixel. A point would need gl_PointSize, which
// Direct3D 11 turns into a geometry shader, and that costs half as much again.
// Both ends keep a quarter of a pixel from every place where a rule for lines
// could take the next pixel too.
// Graphics cards round down when they add to a 16 bit number. A thousand faint
// stars in one pixel would lose a third of their light. So each star is rounded
// first, some up and some down, to a step the sum of its pixel can hold exactly.
const dotVertex = pull(DOTS) + `
uniform float uPixel;
uniform vec2 uSize;
void main(){
  vec3 ray;float light;
  if(!star(gl_VertexID>>1,ray,light)||share(light)>=1.){vLight=vec3(0.);gl_Position=vec4(0.,0.,-2.,1.);return;}
  vec4 clip=place(ray);
  vec2 s=floor((clip.xy/clip.w*.5+.5)*uSize)+vec2(.25+float(gl_VertexID&1),.5);
  gl_Position=vec4((s/uSize*2.-1.)*clip.w,clip.zw);
  vLight=floor(vLight*uPixel*(1.-share(light))/grain+shift)*grain;
}`;
const dotFragment = `flat varying vec3 vLight;
void main(){gl_FragColor=vec4(vLight,1.);}`;

// One point spread for every star: a Moffat function with the exponent 2.5,
// f = (1 + r * r / core ** 2) ** -2.5, in the form of Moffat2D of astropy.
// It falls slowly enough that the brightest stars show a halo of their own.
// The edge is cut where it no longer shows, and the light lost there is put back.
// 65504 is the largest number of 16 bits. One infinite pixel would spread through
// every filter behind it.
const discVertex = pull(DISCS) + `
uniform vec4 uPort;
uniform vec4 uSpread; // core in pixels, largest radius, pixels per unit, faintest edge
flat varying vec4 vDisc;
void main(){
  vec3 ray;float light;
  if(!star(gl_VertexID/3,ray,light)||share(light)<=0.){vLight=vec3(0.);vDisc=vec4(0.);gl_Position=vec4(0.,0.,-2.,1.);return;}
  vec4 clip=place(ray);
  // The faintest discs are as wide as the dots, so nothing jumps in between.
  float core=uSpread.x*mix(1.25,1.,smoothstep(.5,2.,light)),area=core*core;
  vLight*=share(light)*1.5*uSpread.z*uSpread.z/(3.14159265*area);
  float top=max(vLight.r,max(vLight.g,vLight.b));
  float r=clamp(core*sqrt(max(0.,pow(top/uSpread.w,.4)-1.)),2.5,uSpread.y),u=1.+r*r/area;
  float f=pow(u,-1.5);
  vLight/=1.-f-1.5*(u-1.)*f/u;
  vec2 middle=(clip.xy/clip.w*.5+.5)*uPort.zw+uPort.xy;
  vDisc=vec4(middle,1./area,f/u);
  // A triangle around the disc needs one corner less than a square. Its sides
  // touch the edge, where the light ends: most discs are small, and a border of
  // empty pixels would cost as much as a third of them.
  float turn=float(gl_VertexID%3)*2.0943951;
  vec2 corner=2.*(r+.02)*vec2(cos(turn),sin(turn));
  gl_Position=vec4((clip.xy/clip.w+corner*2./uPort.zw)*clip.w,clip.zw);
}`;
const discFragment = `flat varying vec3 vLight;
flat varying vec4 vDisc;
void main(){
  vec2 d=gl_FragCoord.xy-vDisc.xy;
  float u=1./(1.+dot(d,d)*vDisc.z);
  gl_FragColor=vec4(min(vLight*max(0.,u*u*sqrt(u)-vDisc.w),65504.),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// Light of the stars that are not drawn alone, as wide as their cell on screen.
const glowVertex = `
attribute vec3 place;
attribute vec3 wide;
attribute vec3 cross_;
attribute vec3 light;
uniform mat3 uTurn;
uniform mat4 uLens;
uniform vec4 uPort; // width, height, coarseness, base light
flat varying vec3 vLight;
varying vec2 vAt;
void main(){
  vec3 ray=uTurn*place;
  float w=-ray.z;
  gl_Position=vec4(0.,0.,-2.,1.);vLight=vec3(0.);vAt=vec2(0.);
  if(w<=0.)return;
  // Far beside the view the flat image would stretch without end. A millionth of
  // the width of the cloud is close enough: nearer, 32 bits could not hold the squares.
  w=max(w,max(.05*length(ray),1e-6*sqrt(max(wide.x,max(wide.y,wide.z)))+1e-30));
  mat3 spread=mat3(wide.x,cross_.x,cross_.y,cross_.x,wide.y,cross_.z,cross_.y,cross_.z,wide.z);
  mat3 seen=uTurn*spread*transpose(uTurn);
  vec2 f=.5*uPort.xy*vec2(uLens[0][0],uLens[1][1])/w;
  vec3 jx=vec3(f.x,0.,f.x*ray.x/w),jy=vec3(0.,f.y,f.y*ray.y/w);
  // Never finer than the coarse image can hold. The shape of a cell with little
  // light of its own is a small difference, so rounding can make it negative.
  float a=max(dot(jx,seen*jx),0.)+.5*uPort.z*uPort.z,b=dot(jx,seen*jy),d=max(dot(jy,seen*jy),0.)+.5*uPort.z*uPort.z;
  float mean=.5*(a+d),gap=mean*length(vec2(.5*(a-d),b)/mean),first=mean+gap,second=max(mean-gap,.25*uPort.z*uPort.z);
  vec2 axis=abs(b)>1e-6*mean?normalize(vec2(first-d,b)/mean):a>=d?vec2(1.,0.):vec2(0.,1.);
  vec2 corner=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;
  vAt=corner*3.;
  vec2 offset=axis*sqrt(first)*vAt.x+vec2(-axis.y,axis.x)*sqrt(second)*vAt.y;
  vec2 middle=vec2(uLens[0][0]*ray.x+uLens[2][0]*ray.z,uLens[1][1]*ray.y+uLens[2][1]*ray.z)/w;
  gl_Position=vec4(middle+offset*2./uPort.xy,0.,1.);
  // The bell ends at three widths. ${(1 - 5.5 * Math.exp(-4.5)).toFixed(6)} of its volume lies above that edge.
  vLight=min(light*uPort.w/(6.28318531*${(1 - 5.5 * Math.exp(-4.5)).toFixed(6)}*sqrt(first)*sqrt(second)),1e20);
}`;
const glowFragment = `flat varying vec3 vLight;
varying vec2 vAt;
void main(){gl_FragColor=vec4(min(vLight*max(0.,exp(-.5*dot(vAt,vAt))-${Math.exp(-4.5).toFixed(8)}),65504.),1.);}`;

// Four bilinear reads make a 1 2 1 filter. It gives a point the width of the
// core and keeps a star that crosses a pixel edge from flashing.
const resolveVertex = `
uniform float uFar;
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,uFar,1.);}`;
const resolveFragment = `
uniform sampler2D uDots,uGlow;
uniform vec4 uPort;
uniform vec2 uTexel;
void main(){
  vec2 at=(gl_FragCoord.xy-uPort.xy)/uPort.zw,t=.5*uTexel;
  vec3 c=texture2D(uDots,at-t).rgb+texture2D(uDots,at+t).rgb+texture2D(uDots,at+vec2(t.x,-t.y)).rgb+texture2D(uDots,at+vec2(-t.x,t.y)).rgb;
  gl_FragColor=vec4(.25*c+texture2D(uGlow,at).rgb*${1 / GAIN},1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
// Hundreds of glows overlap. Their sum needs 32 bits, and 16 are enough to show it.
const copyFragment = `uniform highp sampler2D uImage;
void main(){gl_FragColor=min(texelFetch(uImage,ivec2(gl_FragCoord.xy),0),65504.);}`;

const table = (data, width, height, format, type) => {
  const t = new DataTexture(data, width, height, format, type);
  t.minFilter = t.magFilter = NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
};
// Every shape is made in the image, so no mirrored parent may turn its back to it.
const add = { side: DoubleSide, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor,
  blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor, depthWrite: false, transparent: true };

// A file that is read piece by piece. A server that ignores ranges sends all of
// it, and the pieces come from that one copy. It belongs to all readers, so only
// the last of them to leave stops the download.
export function rangeReader(url, fetcher = (...args) => fetch(...args)) {
  let whole;
  const share = async (start, length, signal) => {
    const copy = whole;
    let leave;
    const left = new Promise((_, no) => { leave = () => no(signal.reason); });
    signal?.addEventListener('abort', leave); copy.readers++;
    try { return (await Promise.race([copy.data, left])).slice(start, start + length); } finally {
      signal?.removeEventListener('abort', leave);
      if (!--copy.readers && !copy.done) { if (whole === copy) whole = undefined; copy.stop.abort(); }
    }
  };
  return async (start, length, signal) => {
    signal?.throwIfAborted();
    // A cell without stars can be empty, and an empty range has no notation.
    if (!length) return new ArrayBuffer(0);
    if (whole) return share(start, length, signal);
    const stop = new AbortController(), quit = () => stop.abort(signal.reason);
    signal?.addEventListener('abort', quit);
    try {
      const response = await fetcher(url, { signal: stop.signal, headers: { Range: `bytes=${start}-${start + length - 1}` } });
      if (response.status === 206) {
        const data = await response.arrayBuffer();
        if (data.byteLength !== length) throw RangeError('The server sent ' + data.byteLength + ' of ' + length + ' bytes');
        return data;
      }
      if (!response.ok) throw Error('Star cells: status ' + response.status);
      signal?.throwIfAborted();
      // Several requests can be under way before the first answer. One copy is enough.
      if (whole) stop.abort();
      else {
        const copy = whole = { stop, readers: 0, done: false, data: response.arrayBuffer() };
        copy.data.then(() => { copy.done = true; }, () => {});
      }
    } finally { signal?.removeEventListener('abort', quit); }
    return share(start, length, signal);
  };
}

export class StarField {
  // head: the parsed head from readStarHead(). read(start, length, signal)
  // returns bytes of the cell file, see rangeReader().
  constructor(head, read, {
    stars = 200000, cells = 1024, slots = Math.min(head.cells, 1024), glows = 8192, ramp = 1, white = 6, core = 1.1, reach = 96, faint = 11,
    fade = 0.5, parallel = 6, arrivals = 3, request = 262144, coarse = 8, retry = 3000, exact = 3, onError
  } = {}) {
    if (typeof read !== 'function') throw TypeError('Expected a function that reads the star cells');
    if (!Number.isInteger(slots) || slots < 1 || slots > 4096) throw RangeError('Expected 1 to 4096 slots');
    if (!(core >= 0.8 && core <= 4) || !(reach >= 4 && reach <= 512)) throw RangeError('Expected a core from 0.8 to 4 and a reach from 4 to 512 pixels');
    if (!(coarse >= 1 && coarse <= 256) || !(parallel >= 1) || !(arrivals >= 1)) throw RangeError('Expected a coarseness from 1 to 256, and at least one request and one arrival');
    this.head = head; this.read = read; this.white = white; this.core = core; this.reach = reach; this.faint = faint; this.fade = fade;
    this.parallel = parallel; this.arrivals = arrivals; this.request = request; this.coarse = coarse; this.retry = retry; this.exact = exact; this.onError = onError;
    cells = Math.min(cells, slots, head.cells);
    const wide = this.wide = Math.max(1, head.capacity), choice = this.choice = new StarChoice(head, { stars, cells, glows, ramp, hold: slots });
    this.slotOf = new Int32Array(head.cells).fill(-1); this.free = Array.from({ length: slots }, (_, i) => slots - 1 - i);
    this.placed = new Map(); this.leases = new Map(); this.waiting = new Map(); this.arrived = []; this.late = new Map(); this.active = 0;
    this.failed = 0; this.received = 0; this.disposed = false; this.changed = true; this.time = 0;
    const cost = wide * 12;
    this.pool = new AssetPool({ bytes: slots * cost, strict: true, dispose: cell => this._drop(cell) });
    this.high = table(new Uint16Array(wide * slots * 4), wide, slots, RGBAIntegerFormat, UnsignedShortType); this.high.internalFormat = 'RGBA16UI';
    this.low = table(new Uint8Array(wide * slots * 4), wide, slots, RGBAIntegerFormat, UnsignedByteType); this.low.internalFormat = 'RGBA8UI';
    this.high.unpackAlignment = 4; this.low.unpackAlignment = 4;
    const palette = new Uint16Array(1024);
    for (let i = 0; i < 256; i++) for (let k = 0; k < 3; k++) palette[4 * i + k] = DataUtils.toHalfFloat(head.palette[3 * i + k]);
    this.palette = table(palette, 256, 1, RGBAFormat, HalfFloatType);
    this.rows = table(new Float32Array(CELLS * 8 * Math.ceil(cells / CELLS)), 2 * CELLS, Math.ceil(cells / CELLS), RGBAFormat, FloatType);
    const list = n => { const t = table(new Uint16Array(256 * Math.ceil(n / 256) * 4), 256, Math.ceil(n / 256), RGBAIntegerFormat, UnsignedShortType); t.internalFormat = 'RGBA16UI'; return t; };
    this.dotList = list(Math.ceil(stars / DOTS) + cells); this.discList = list(Math.ceil(stars / DISCS) + cells);
    const shared = {
      uHigh: { value: this.high }, uLow: { value: this.low }, uCells: { value: this.rows }, uPalette: { value: this.palette },
      uTurn: { value: new Matrix3() }, uLens: { value: new Matrix4() }, uLight: { value: new Vector4() }, uFar: { value: 1 },
      uShare: { value: new Vector2() }
    };
    this.uniforms = shared;
    const empty = (n = 0) => { const g = new BufferGeometry(); g.setDrawRange(0, n); return g; }, port = { value: new Vector4(0, 0, 1, 1) };
    const material = (name, vertexShader, fragmentShader, uniforms, more) => new ShaderMaterial({ name, vertexShader, fragmentShader, uniforms, ...add, ...more });
    this.dots = new LineSegments(empty(), material('star-dots', dotVertex, dotFragment, { ...shared, uList: { value: this.dotList }, uPixel: { value: 1 }, uSize: { value: new Vector2(1, 1) } },
      { depthTest: false, toneMapped: false }));
    this.discs = new Mesh(empty(), material('star-discs', discVertex, discFragment,
      { ...shared, uList: { value: this.discList }, uPort: port, uSpread: { value: new Vector4() } }, { depthTest: true }));
    const glow = new InstancedBufferGeometry(), order = [0, 1, 2, 2, 1, 3], columns = this.columns = [];
    glow.setIndex(new BufferAttribute(new Uint16Array(order), 1)); glow.instanceCount = 0;
    // The choice writes its glows into one list, twelve numbers each.
    for (const [name, at] of [['place', 0], ['wide', 3], ['cross_', 6], ['light', 9]]) {
      const a = new InstancedBufferAttribute(new Float32Array(glows * 3), 3).setUsage(DynamicDrawUsage);
      a.onUpload(() => a.clearUpdateRanges()); glow.setAttribute(name, a); columns.push([a, at]);
    }
    this.glow = new Mesh(glow, material('star-glow', glowVertex, glowFragment,
      { uTurn: shared.uTurn, uLens: shared.uLens, uPort: { value: new Vector4() } }, { depthTest: false, toneMapped: false }));
    const target = (type, filter) => new WebGLRenderTarget(1, 1, { type, format: RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: false, generateMipmaps: false });
    this.dotImage = target(HalfFloatType, LinearFilter); this.glowImage = target(HalfFloatType, LinearFilter); this.glowSum = target(FloatType, NearestFilter);
    this.copy = new Mesh(empty(3), material('star-glow-copy', resolveVertex, copyFragment, { uImage: { value: this.glowSum.texture }, uFar: shared.uFar },
      { depthTest: false, toneMapped: false, blending: NoBlending }));
    this.resolve = new Mesh(empty(3), material('star-light', resolveVertex, resolveFragment, {
      uDots: { value: this.dotImage.texture }, uGlow: { value: this.glowImage.texture }, uPort: port, uTexel: { value: new Vector2() }, uFar: shared.uFar
    }, { depthTest: true }));
    this.group = new Group(); this.group.name = 'star-field';
    const look = new Vector4();
    for (const o of [this.resolve, this.discs]) {
      o.renderOrder = -1000;
      o.onBeforeRender = (renderer, scene, camera, geometry, own) => {
        renderer.getCurrentViewport(look); port.value.copy(look); own.uniformsNeedUpdate = true;
        shared.uFar.value = renderer.capabilities.reversedDepthBuffer ? 0 : 1;
      };
    }
    for (const o of [this.dots, this.discs, this.glow, this.copy, this.resolve]) o.frustumCulled = false;
    this.group.add(this.resolve, this.discs);
    this.scenes = [this.dots, this.glow, this.copy].map(o => { const s = new Scene(); s.add(o); return s; });
    for (const s of this.scenes) s.matrixWorldAutoUpdate = false;
    this._camera = new Camera(); this._turn = new Matrix4(); this._inverse = new Matrix4(); this._size = new Vector2(); this._clear = new Color();
    this._state = new Float64Array(22).fill(NaN); this._next = new Float64Array(22);
  }
  // True while the next frame would look different without any motion.
  get refining() { return !this.disposed && (this.changed || this.waiting.size > 0 || this.arrived.length > 0 || !this.choice.settled || this.growing); }
  get bytes() {
    const image = t => t.width * t.height * (t.texture.type === FloatType ? 16 : 8), list = t => t.image.data.byteLength;
    return image(this.dotImage) + image(this.glowImage) + image(this.glowSum) + list(this.high) + list(this.low) + list(this.rows) + list(this.dotList) + list(this.discList) +
      list(this.palette) + this.columns.length * this.columns[0][0].array.byteLength;
  }
  _error(error, id) { this.failed++; try { this.onError?.(error, id); } catch { /* An observer cannot stop the stream. */ } }
  _drop(cell) {
    const { id } = cell, at = this.arrived.indexOf(cell);
    if (at >= 0) this.arrived.splice(at, 1);
    // A cancelled job can end after a new one has brought the same cell.
    if (this.placed.get(id) !== cell) return;
    this.placed.delete(id); this.choice.loaded[id] = null; this.choice.grown[id] = 0; this.changed = true;
    this.free.push(this.slotOf[id]); this.slotOf[id] = -1;
  }

  // Neighbours in the file are neighbours in space and usually wanted together.
  _order(wanted, now) {
    const { head } = this, want = new Set();
    for (const { id } of wanted) {
      const wait = this.waiting.get(id);
      if (wait) wait.seen = now;
      else if (!this.leases.has(id) && !this.pool.has(id) && !(this.late.get(id) > now)) want.add(id);
    }
    // A view that has moved on no longer waits for what it asked before.
    for (const [id, wait] of this.waiting) if (now - wait.seen > 1000) { this.waiting.delete(id); wait.leave(); }
    for (const { id } of wanted) {
      if (this.active >= this.parallel) break;
      if (!want.has(id)) continue;
      const run = [id]; let bytes = head.length[id];
      for (const side of [1, -1]) for (let n = id + side; want.has(n) && bytes + head.length[n] <= this.request; n += side) { run.push(n); bytes += head.length[n]; }
      for (const n of run) want.delete(n);
      if (!this._fetch(run, now)) break;
    }
  }
  _fetch(run, now) {
    const { head } = this, stop = new AbortController(), got = [];
    let data, start, left = 0;
    // The first cell that loads starts one request for all of them.
    const block = () => data ??= (async () => {
      const last = Math.max(...got); start = head.offset[Math.min(...got)];
      try {
        const all = new Uint8Array(await this.read(start, head.offset[last] + head.length[last] - start, stop.signal));
        this.received += all.length; return all;
      } finally { this.active--; }
    })();
    for (const id of run) {
      let lease;
      try {
        lease = this.pool.acquire(id, async signal => {
          const all = await block(), at = head.offset[id] - start;
          signal.throwIfAborted();
          return { id, raw: await openStarCell(head, id, all.subarray(at, at + head.length[id])) };
        }, this.wide * 12);
      } catch (error) { if (error instanceof BudgetError) break; throw error; }
      // The request ends with the last cell that still waits for it. The loader
      // cannot count that: a lease that ends first never starts it.
      const wait = { lease, seen: now, leave: () => { lease.release(); if (!--left) { stop.abort(); if (!data) this.active--; } } };
      got.push(id); left++; this.waiting.set(id, wait);
      lease.ready.then(cell => {
        if (this.waiting.get(id) !== wait) return;
        this.waiting.delete(id); this.leases.set(id, lease); this.arrived.push(cell); this.late.delete(id);
      }, error => {
        if (this.waiting.get(id) !== wait) return;
        this.waiting.delete(id); lease.release(); this.late.set(id, this.time + this.retry); this._error(error, id);
      });
    }
    // It counts from now on, so that a second view in the same moment knows of it.
    if (got.length) this.active++;
    return got.length === run.length;
  }
  _place(cell) {
    const { head, wide, choice } = this, { id } = cell, star = unpackStarCell(head, id, cell.raw), slot = this.free.pop(), at = slot * wide * 4;
    cell.raw = null; this.slotOf[id] = slot; this.placed.set(id, cell);
    this.high.image.data.set(star.high, at); this.low.image.data.set(star.low, at);
    if (star.count) for (const t of [this.high, this.low]) { t.addUpdateRange(at, star.count * 4); t.needsUpdate = true; }
    star.high = this.high.image.data.subarray(at, at + star.count * 4); star.low = this.low.image.data.subarray(at, at + star.count * 4);
    choice.loaded[id] = star; choice.grown[id] = this.fade > 0 ? 0 : 1; this.changed = true;
  }

  // Chooses the stars of the next image. eye is the place of the camera in the
  // unit of the file and in double precision. Without it, the group and the
  // camera give the place. time is in milliseconds.
  update(camera, { eye, width, height, pixelRatio = 1, white = this.white, cut = false, time = performance.now() } = {}) {
    if (this.disposed) return this;
    if (!camera?.isPerspectiveCamera || !(width > 0 && height > 0 && pixelRatio > 0) || !Number.isFinite(white)) throw TypeError('Expected a perspective camera, the image size and a magnitude for white');
    const { choice, head } = this, { uTurn, uLens, uLight } = this.uniforms;
    this.group.updateWorldMatrix(true, false); camera.updateWorldMatrix(true, false);
    this._inverse.copy(this.group.matrixWorld).invert().multiply(camera.matrixWorld);
    if (!eye) { const e = this._inverse.elements; eye = [e[12], e[13], e[14]]; } else if (!Array.isArray(eye)) eye = [eye.x, eye.y, eye.z];
    if (!eye.every(Number.isFinite)) throw RangeError('Expected finite coordinates of the eye');
    // Rows of the turn are the axes of the camera in the unit of the file.
    const m = this._inverse.elements, t = uTurn.value.elements, p = camera.projectionMatrix.elements;
    for (let k = 0; k < 3; k++) { const s = 1 / Math.hypot(m[4 * k], m[4 * k + 1], m[4 * k + 2]); for (let a = 0; a < 3; a++) t[3 * a + k] = m[4 * k + a] * s; }
    uLens.value.copy(camera.projectionMatrix);
    // The four sides, moved out by the width of the largest halo.
    const edge = 2 * this.reach * pixelRatio, planes = this._planes ??= new Float64Array(15);
    const side = (k, x, y, z) => { for (let a = 0; a < 3; a++) planes[3 * k + a] = x * t[3 * a] + y * t[3 * a + 1] + z * t[3 * a + 2]; };
    const mx = 1 + edge / width, my = 1 + edge / height;
    side(0, p[0], 0, p[8] - mx); side(1, -p[0], 0, -p[8] - mx); side(2, 0, p[5], p[9] - my); side(3, 0, -p[5], -p[9] - my); side(4, 0, 0, -1);
    const step = Math.max(0, Math.min(100, time - this.time)); this.time = time;
    for (let i = 0; i < choice.drawn; i++) {
      const id = choice.id[i], g = choice.grown[id];
      if (choice.loaded[id] && g < 1) { choice.grown[id] = cut || !(this.fade > 0) ? 1 : Math.min(1, g + step / 1000 / this.fade); this.changed = true; }
    }
    for (let n = 0; this.arrived.length && (cut || n < this.arrivals);) {
      const cell = this.arrived.shift();
      if (cell.raw && this.free.length) { this._place(cell); n++; }
    }
    // A cell that has just come is not in the last choice and starts from here.
    // A cut also ends the fading of cells that the last view did not show, and so
    // does the end of all fading.
    const whole = cut || !(this.fade > 0);
    for (const id of this.placed.keys()) if (whole ? choice.grown[id] < 1 : !choice.grown[id]) choice.grown[id] = whole ? 1 : 1e-3;
    const one = magnitudeToLog(white), next = this._next, now = this._state;
    // A star below 2 ** -faint of white joins the glow. 1/2048 is less than any
    // step of an 8 bit image. Brighter than 2 ** -exact it becomes a disc.
    next.set([...eye, ...t, p[0], p[5], p[8], p[9], width, height, pixelRatio, one, this.faint, choice.threshold]);
    const moved = cut || this.changed || next.some((v, i) => v !== now[i]);
    if (moved) {
      if (this.plain) choice.select(eye, planes, one - 6, one - 6, cut);
      else choice.select(eye, planes, one - this.faint, one - this.exact, cut);
      // The limit that this choice used, not the one it began with, and a settled
      // one as it is. Otherwise the next frame at rest would do all of it again.
      now.set(next); now[21] = choice.settled ? choice.threshold : choice.used; this.changed = false; this.stale = true;
      uLight.value.set(choice.reach - one, head.logMin, head.logStep, 1 / choice.ramp);
      this._lists(eye, 2 ** (choice.reach - one) * pixelRatio * pixelRatio, (p[5] * height / 2) ** 2); this._size.set(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
      const { uSpread } = this.discs.material.uniforms;
      uSpread.value.set(this.core * pixelRatio, this.reach * pixelRatio, pixelRatio, 1 / 512);
      this.dots.material.uniforms.uPixel.value = pixelRatio * pixelRatio; this.dots.material.uniforms.uSize.value.copy(this._size);
      this.glow.material.uniforms.uPort.value.set(width, height, this.coarse, GAIN * 2 ** -one * pixelRatio * pixelRatio);
    }
    // This choice can show cells that the last one did not, so ask it and not the last.
    this.growing = choice.id.subarray(0, choice.drawn).some(id => choice.grown[id] < 1);
    // A cell out of use stays on the graphics card until its room is needed.
    const used = this._used ??= new Set(); used.clear();
    for (let i = 0; i < choice.drawn; i++) used.add(choice.id[i]);
    for (const id of choice.kept) used.add(id);
    for (const id of used) {
      if (!this.leases.has(id) && this.pool.has(id)) this.leases.set(id, this.pool.acquire(id));
    }
    for (const [id, lease] of this.leases) if (!used.has(id) && choice.loaded[id]) { this.leases.delete(id); lease.release(); }
    this._order(choice.wanted, time);
    return this;
  }
  // The step a pixel can hold when all light of this cell and of those below
  // lies where it seems to lie, with room for eight times as much from cells in
  // front and behind. 0 stands for 1/32768 of white, and 15 for white.
  _grain(id, eye, white, scale) {
    const { box, centre, light, spread } = this.head, half = box[4 * id + 3];
    let d = 0, wide = 0;
    for (let k = 0; k < 3; k++) { d += (box[4 * id + k] + centre[3 * id + k] * half - eye[k]) ** 2; wide += spread[6 * id + k] / 3; }
    d = Math.max(d, half * half / 16);
    const sum = Math.max(light[3 * id], light[3 * id + 1], light[3 * id + 2]) * white / d / (2 * Math.PI * wide * half * half * scale / d + 1);
    return sum > 0 ? Math.min(15, Math.max(0, Math.ceil(Math.log2(sum * 8)) + 4)) : 0;
  }
  // white: light of a star at one unit of the file with the logarithm 0. scale:
  // square of the pixels that an angle of 1 covers in the middle of the view.
  _lists(eye, white, scale) {
    const { choice, head } = this, rows = this.rows.image.data, dots = this.dotList.image.data, discs = this.discList.image.data;
    let a = 0, b = 0;
    for (let i = 0; i < choice.drawn; i++) {
      const id = choice.id[i], half = head.box[4 * id + 3], step = 2 * half / 16777216, o = 8 * i, n = choice.count[i], near = choice.sprites[i];
      for (let k = 0; k < 3; k++) {
        // The eye in whole steps of this cell, as the shader can hold it, and
        // the rest, which is far below one step of that number.
        const at = (eye[k] - (head.box[4 * id + k] - half)) / step, whole = Math.fround(Math.round(at));
        rows[o + k] = whole; rows[o + 4 + k] = (at - whole) * step;
      }
      rows[o + 3] = step; rows[o + 7] = Math.max(-1e6, choice.cut[i]);
      const slot = this.slotOf[id], fine = slot + 4096 * this._grain(id, eye, white, scale), share = Math.round(choice.weight[i] * 65535);
      for (let s = 0; s < near; s += DISCS, b += 4) { discs[b] = i; discs[b + 1] = Math.min(near, s + DISCS) - 1; discs[b + 2] = slot; discs[b + 3] = share; }
      for (let s = 0; s < n; s += DOTS, a += 4) { dots[a] = i; dots[a + 1] = Math.min(n, s + DOTS) - 1; dots[a + 2] = fine; dots[a + 3] = share; }
    }
    const send = (t, used) => { t.clearUpdateRanges(); const wide = t.image.width * 4; for (let at = 0; at < used; at += wide) t.addUpdateRange(at, Math.min(wide, used - at)); if (used) t.needsUpdate = true; };
    send(this.rows, 8 * choice.drawn); send(this.dotList, a); send(this.discList, b);
    this.dots.geometry.setDrawRange(0, a / 4 * DOTS * 2); this.discs.geometry.setDrawRange(0, b / 4 * DISCS * 3);
    this.discs.visible = b > 0;
    const { glow, glows } = choice;
    for (const [column, at] of this.columns) {
      const out = column.array;
      for (let i = 0, j = 0, k = at; i < glows; i++, k += 12) { out[j++] = glow[k]; out[j++] = glow[k + 1]; out[j++] = glow[k + 2]; }
      column.clearUpdateRanges(); if (glows) { column.addUpdateRange(0, 3 * glows); column.needsUpdate = true; }
    }
    this.glow.geometry.instanceCount = glows;
  }

  // Draws the many faint stars and the glow into images of their own, before the
  // scene is rendered. Small numbers would vanish next to bright ones, so these
  // images start black. A view at rest keeps them and only pays for the result.
  prepare(renderer) {
    if (this.disposed) return false;
    if (renderer.properties !== this._properties) {
      const kind = renderer.extensions, { width, height } = this.high.image, most = renderer.capabilities.maxTextureSize;
      if (Math.max(width, height) > most) throw RangeError(`The stars need an image of ${width} by ${height}, and this graphics card takes ${most}. Pack them with a smaller capacity or use fewer slots.`);
      // After a lost context every star is sent again, not only the new ones.
      if (this._properties) for (const t of [this.high, this.low, this.rows, this.dotList, this.discList]) { t.clearUpdateRanges(); t.needsUpdate = true; }
      this._properties = renderer.properties; this.stale = true;
      this.plain = !(kind.has('EXT_color_buffer_float') || kind.has('EXT_color_buffer_half_float'));
      this.changed ||= this.plain; this.resolve.visible = !this.plain;
      this.long = kind.has('EXT_color_buffer_float') && kind.has('EXT_float_blend');
      this.uniforms.uShare.value.set(this.plain ? 0 : 2 ** -this.exact, this.plain ? 1e9 : 2 ** this.exact);
    }
    if (!this.stale || this.plain || !this.group.visible || !this._size.x) return false;
    const { x: width, y: height } = this._size, last = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const xr = renderer.xr.enabled, auto = renderer.autoClear, colours = renderer.autoClearColor, shadows = renderer.shadowMap, renew = shadows.autoUpdate, dirty = shadows.needsUpdate;
    const alpha = renderer.getClearAlpha(), far = this.uniforms.uFar;
    renderer.getClearColor(this._clear);
    this.dotImage.setSize(width, height);
    const small = [width, height].map(n => Math.max(1, Math.ceil(n / this.coarse)));
    this.glowImage.setSize(...small); if (this.long) this.glowSum.setSize(...small);
    this.resolve.material.uniforms.uTexel.value.set(1 / width, 1 / height);
    try {
      renderer.xr.enabled = false; renderer.autoClear = renderer.autoClearColor = true; shadows.autoUpdate = shadows.needsUpdate = false; far.value = 0;
      renderer.setClearColor(0, 0);
      const draw = (to, scene) => { renderer.setRenderTarget(to); renderer.render(scene, this._camera); };
      draw(this.dotImage, this.scenes[0]);
      draw(this.long ? this.glowSum : this.glowImage, this.scenes[1]);
      if (this.long) draw(this.glowImage, this.scenes[2]);
      this.stale = false;
    } finally {
      renderer.setClearColor(this._clear, alpha); renderer.setRenderTarget(last, face, mip);
      renderer.autoClear = auto; renderer.autoClearColor = colours; renderer.xr.enabled = xr; shadows.autoUpdate = renew; shadows.needsUpdate = dirty;
    }
    return true;
  }
  // The stars that send most light, for LensGlare or for a click.
  brightest(eye, count = 4, inView = true) { return this.choice.brightest(eye, count, inView ? this._planes : null); }
  report() {
    const { choice } = this;
    return { stars: choice.stars, cells: choice.drawn, glows: choice.glows, passes: choice.passes, wanted: choice.wanted.length, waiting: this.waiting.size,
      loaded: this.pool.report().count, received: this.received, failed: this.failed, threshold: choice.used, bytes: this.bytes };
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.group.removeFromParent();
    for (const wait of this.waiting.values()) wait.leave();
    this.waiting.clear(); this.leases.clear(); this.pool.dispose(); this.arrived.length = 0;
    for (const o of [this.dots, this.discs, this.glow, this.copy, this.resolve]) { o.geometry.dispose(); o.material.dispose(); }
    for (const t of [this.high, this.low, this.palette, this.rows, this.dotList, this.discList, this.dotImage, this.glowImage, this.glowSum]) t.dispose();
  }
}

// Fetches the head and returns a field that loads its cells on demand. The
// integrity of the head can be given as in a script element. The head holds the
// checksum of every cell.
export async function loadStarField(url, { signal, integrity, fetcher = (...args) => fetch(...args), ...options } = {}) {
  const response = await fetcher(url + '.head', integrity ? { signal, integrity } : { signal });
  if (!response.ok) throw Error('Star head: status ' + response.status);
  const head = await readStarHead(await response.arrayBuffer());
  signal?.throwIfAborted();
  return new StarField(head, rangeReader(url + '.cells', fetcher), options);
}
