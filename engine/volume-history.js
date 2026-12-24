// Interleaved ray marching for a soft, static volume that fills the view.
//
// In motion each frame marches one texel of every 2 x 2 cell. The rest comes from the previous image,
// moved with the camera by the light-weighted mean of the inverse distances in that ray and held near
// the texels marched just now. Where single marches are noisy, the dither of the steps changes with every round
// of the cells and the image keeps part of the old light, so grain and false bands average out. In a flight in and
// just above the dust that average is good enough for cells of 4 x 2 texels. A clean image hides less, so there each
// frame marches two texels of every cell, in a chequered pattern.
//
// When the history cannot help (first frame, new size, a cut or a jump of the camera) the whole image is
// marched at once, so nothing half finished and nothing of an earlier shot is ever shown.
//
// At rest the same small passes add samples with other step positions for a fixed number of frames, then
// stop. The rays stay in the texel centres. Offsets inside the texel only blurred the image.
//
// The host owns the march. Its shader includes MARCH_VERTEX and MARCH_FRAGMENT, writes light and
// coverage to location 0 and the brightness of the sum of light / distance to location 1. Divided by the
// brightness of the light, that is the light-weighted mean of the inverse distances.
import {
  HalfFloatType, Matrix3, Matrix4, Mesh, NoBlending, RedFormat, RGBAFormat,
  ShaderMaterial, Vector3, Vector4, WebGLRenderTarget
} from 'three';

const { abs, ceil, floor, max, min } = Math;
const uniform = value => ({ value });

const CELL = 2;
const FRAMES = CELL * CELL;
// Near the dust each march costs the most, and the history averages many of them. A flight has larger cells there.
const WIDE_X = 4, WIDE_Y = 2;
// The marched texel of each cell. The diagonal comes first, so two frames already cover both axes. Larger cells go on
// in the same way: any run of frames lies spread over the cell.
const order = (across, down) => {
  const rank = ([x, y]) => {
    let sum = 0;
    for (let a = across, b = down; a > 1 || b > 1; a >>= 1, b >>= 1, x >>= 1, y >>= 1) {
      sum = a > 1 && b > 1 ? 4 * sum + 2 * ((x ^ y) & 1) + (y & 1) : 2 * sum + ((a > 1 ? x : y) & 1);
    }
    return sum;
  };
  return Array.from({ length: across * down }, (_, i) => [i % across, floor(i / across)]).sort((a, b) => rank(a) - rank(b)).flat();
};
const ORDER = order(CELL, CELL), WIDE_ORDER = order(WIDE_X, WIDE_Y);
// Samples at rest, each FRAMES frames long.
export const REST_SAMPLES = 8;
export const REST_FRAMES = REST_SAMPLES * FRAMES;
// The share of each sample at rest. The moving image fades out without a visible step until about 1/16
// of it is left, and no sample counts more than 17 per cent.
const share = k => 1 / (2 + .56 * k);
// How far the changing dither spreads over a step in motion, from 0 (narrow) to 1 (the whole step).
const SPREAD = .6;
// Two images further apart than this are a pause. The volume stands still, so a rested image is a good
// history for the first small step after it, but not for a view that has moved on meanwhile.
const PAUSE_MS = 400, PAUSE_SHIFT = .1;
// A larger shift from one frame to the next is a cut, not a movement. The width of the image is 2.
const CUT_SHIFT = .5;
// A fast flight just above the disc shifts the nearest dust by more than that in every frame. As long as each step
// goes on from the one before, even after a lost frame, it is a movement: most of its light comes from this many
// times farther away.
const GOES_ON = .75, FLIGHT_REACH = 4;
// Where single marches are noisy: the share of the history in a marched texel, and of the new light between them.
const KEEP = .75, FILL = .04, FLIGHT_KEEP = .25, FLIGHT_FILL = .3;
// Two texels per cell below the first noise. A step is long when the eye moves by more than this part of the
// distance to the volume in one frame. Long steps march two texels below the second noise and larger cells above it.
// Slow views keep the small cells: a steady image would show the weave of the larger ones. From the last noise on,
// the other dither.
const CLEAN = .25, HAZY = .5, NOISY = .8, LONG_STEP = .008;
// Larger cells hold the history within this part of the contrast around the new light, so old noise and old dust
// edges leave at once. The new light between the marched texels counts more, or the image would follow too slowly.
const WIDE_FILL = .08, WIDE_ROOM = .15;
// Between the last two noises, and in fast flights, the history is a poor guide to near dust and grows too old to
// average grain. There more of the light between the texels is new. As all shares it is multiplied by the noise, so it
// is 25 to 40 per cent between those noises and up to half in a fast flight.
const SKIM_FILL = .5, SKIM_ROOM = .3;
// The first frames after a view that rested this long march one texel per cell. Their history is an average of
// several samples and hides that, and a graphics chip that was idle has not reached its full speed yet.
const RESTED = 2 * FRAMES, EASED = 2;
// The additive recurrence of the golden ratio visits a step evenly after any number of samples.
const golden = k => k * .6180339887 % 1;

const BRIGHTNESS = 'float brightness(vec3 light){return dot(light,vec3(.2126,.7152,.0722));}';
export const MARCH_VERTEX = `
uniform vec4 uRaster;
vec2 marchedPoint(vec2 ndc){return ndc*uRaster.xy+uRaster.zw;}
`;
// uPhase shifts the dither of the steps, uRefine widens it to the whole step.
export const MARCH_FRAGMENT = `
uniform vec4 uCell;
uniform float uPhase,uRefine,uNeighbours;
layout(location=1) out highp float nearness;
${BRIGHTNESS}
vec2 marchedTexel(){return floor(gl_FragCoord.xy)*uCell.xy+uCell.zw+.5;}
// The dither is made for neighbouring texels. On every second texel its diagonals show as ripples in near dust.
// There the marched texels are dithered as neighbours, elsewhere in the pattern for each place in a cell.
// Farther out the ripples are too weak to see, and this way would add a hatching of its own.
vec2 ditherTexel(){return uNeighbours>0.?gl_FragCoord.xy+uCell.zw*vec2(23.,41.):marchedTexel();}
`;

const resolveVertex = `
uniform mat3 uPast;
varying vec3 vSight,vPast;
void main(){
  vec2 slope=(position.xy+projectionMatrix[2].xy)/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vSight=transpose(mat3(modelViewMatrix))*vec3(slope,-1.);
  vPast=uPast*vSight;
  gl_Position=vec4(position.xy,0.,1.);
}`;
const resolveFragment = `
varying vec3 vSight,vPast;
uniform sampler2D uFresh,uReach,uPrior,uFresh2,uReach2;
uniform vec4 uCell,uKnown;
uniform vec3 uSecond;
uniform vec3 uShift;
uniform float uMean,uGain,uNoise;
// The share of the history in a marched texel, that of the new light between them, and the room for the history
// around the new light, in parts of the contrast there.
uniform vec3 uKeep;
${BRIGHTNESS}
const ivec2 CROSS[5]=ivec2[5](ivec2(0),ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));
// Weights and places of Catmull-Rom along one axis, in texels: the two middle texels in y, their
// neighbours in x and z. Only the texels from first to last were written, so no place lies beyond them.
void taps(float at,float first,float last,out vec3 weight,out vec3 place){
  float centre=floor(at-.5)+.5,t=at-centre,s=1.-t,before=-.5*t*s*s,after=-.5*t*t*s,middle=1.-before-after;
  weight=vec3(before,middle,after);
  place=clamp(vec3(centre-1.,centre+t*(.5+t*(2.-1.5*t))/middle,centre+2.),first,last);
}
// The filter in five bilinear taps. The four faint corners are left out.
vec4 prior(vec2 at,vec2 size){
  vec3 a,b,x,y;
  taps(at.x,uKnown.x,uKnown.z,a,x);taps(at.y,uKnown.y,uKnown.w,b,y);
  x/=size.x;y/=size.y;
  vec4 sum=textureLod(uPrior,vec2(x.y,y.y),0.)*(a.y*b.y)
    +textureLod(uPrior,vec2(x.x,y.y),0.)*(a.x*b.y)
    +textureLod(uPrior,vec2(x.z,y.y),0.)*(a.z*b.y)
    +textureLod(uPrior,vec2(x.y,y.x),0.)*(b.x*a.y)
    +textureLod(uPrior,vec2(x.y,y.z),0.)*(b.z*a.y);
  return sum/(a.y*b.y+(a.x+a.z)*b.y+(b.x+b.z)*a.y);
}
void main(){
  ivec2 texel=ivec2(gl_FragCoord.xy),stride=ivec2(uCell.xy),cell=texel/stride;
  bool marched=texel-cell*stride==ivec2(uCell.zw);
  if(uMean>0.){
    gl_FragColor=texelFetch(uPrior,texel,0);
    if(marched)gl_FragColor=mix(gl_FragColor,texelFetch(uFresh,cell,0),uMean);
    return;
  }
  // A clean march is the texel itself.
  if(uNoise<=0.){
    if(marched){gl_FragColor=texelFetch(uFresh,cell,0);return;}
    if(uSecond.z>0.&&texel-cell*stride==ivec2(uSecond.xy)){gl_FragColor=texelFetch(uFresh2,cell,0);return;}
  }
  ivec2 last=textureSize(uFresh,0)-1;
  vec2 grid=(vec2(texel)-uCell.zw)/uCell.xy,uv=(grid+.5)/vec2(last+1);
  vec4 now=textureLod(uFresh,uv,0.);
  // One large cell alone would move a dust edge in scallops. There the distance is that of the cells around as well.
  bool wide=uSecond.z<=0.&&stride.x>2;
  float reach=wide?0.:textureLod(uReach,uv,0.).r,shine=0.;
  ivec2 near=ivec2(floor(grid+.5));
  vec4 low,high;
  if(uSecond.z>0.){
    // A texel between the marched ones has two of them beside it and two above and below.
    vec2 grid2=(vec2(texel)-uSecond.xy)/uCell.xy,uv2=(grid2+.5)/vec2(last+1);
    vec4 now2=textureLod(uFresh2,uv2,0.);
    float reach2=textureLod(uReach2,uv2,0.).r;
    bool second=texel-cell*stride==ivec2(uSecond.xy);
    float part=marched?0.:second?1.:.5;
    now=mix(now,now2,part);reach=mix(reach,reach2,part);
    marched=marched||second;
    vec4 a=texelFetch(uFresh,clamp(ivec2(floor(grid)),ivec2(0),last),0),b=texelFetch(uFresh,clamp(ivec2(ceil(grid)),ivec2(0),last),0);
    vec4 c=texelFetch(uFresh2,clamp(ivec2(floor(grid2)),ivec2(0),last),0),d=texelFetch(uFresh2,clamp(ivec2(ceil(grid2)),ivec2(0),last),0);
    low=min(min(a,b),min(c,d));high=max(max(a,b),max(c,d));
  }else{
    low=high=now;
    for(int i=0;i<5;i++){
      ivec2 beside=clamp(near+CROSS[i],ivec2(0),last);
      vec4 light=texelFetch(uFresh,beside,0);
      low=min(low,light);high=max(high,light);
      if(wide){reach+=texelFetch(uReach,beside,0).r;shine+=brightness(light.rgb);}
    }
  }
  if(shine<=0.)shine=brightness(now.rgb);
  gl_FragColor=now;
  // The same point of the volume in the previous view. An infinite distance leaves the rotation. Between a
  // bright and a dark ray all the light comes from the bright one, and so does the distance.
  float inverse=reach/max(shine,.0000001);
  vec3 q=uShift*(inverse*length(vSight))+vPast;
  vec2 size=vec2(textureSize(uPrior,0)),past=(q.xy/q.z*.5+.5)*size;
  if(q.z<=0.||any(lessThan(past,uKnown.xy-.5))||any(greaterThan(past,uKnown.zw+.5)))return;
  // The limits lie around the interpolated new light, which has no steps between the cells.
  vec4 room=(high-low)*uKeep.z,old=prior(past,size);
  old.rgb*=uGain;
  old=clamp(old,max(vec4(0.),now-room),now+room);
  // A clean march replaces the texel, a noisy one is averaged. Between the marched texels the new light
  // is only interpolated and counts little.
  gl_FragColor=mix(old,now,marched?1.-uKeep.x*uNoise:uKeep.y*uNoise);
  // The filter of the history can overshoot at a hard edge. More than full cover would take light from the background.
  gl_FragColor.a=min(gl_FragColor.a,1.);
}`;

export class VolumeHistory {
  constructor({ geometry, name, vertexShader, fragmentShader, uniforms, defines = {} }) {
    const raster = this.raster = new Vector4(1, 1, 0, 0);
    const cell = this.cell = uniform(new Vector4(1, 1, 0, 0));
    this.phase = uniform(0);
    this.refine = uniform(0);
    this.neighbours = uniform(0);
    const quad = material => {
      Object.assign(material, { blending: NoBlending, depthWrite: false, depthTest: false });
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = mesh.matrixAutoUpdate = false;
      return mesh;
    };
    this.march = quad(new ShaderMaterial({
      name: name + ' / low resolution', vertexShader, fragmentShader,
      uniforms: {
        ...uniforms, uRaster: uniform(raster), uCell: cell,
        uPhase: this.phase, uRefine: this.refine, uNeighbours: this.neighbours
      },
      defines: { ...defines, INTERLEAVED: 1 }
    }));
    this.resolve = quad(new ShaderMaterial({
      name: name + ' / moved history', vertexShader: resolveVertex, fragmentShader: resolveFragment,
      uniforms: {
        uFresh: uniform(null), uReach: uniform(null), uFresh2: uniform(null), uReach2: uniform(null),
        uPrior: uniform(null), uCell: uniform(new Vector4(1, 1, 0, 0)), uSecond: uniform(new Vector3()),
        uKnown: uniform(new Vector4()), uShift: uniform(new Vector3()), uPast: uniform(new Matrix3()),
        uMean: uniform(0), uGain: uniform(1), uNoise: uniform(1), uKeep: uniform(new Vector3(KEEP, FILL, 1))
      }
    }));
    const target = (label, options) => {
      const made = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, ...options });
      made.texture.name = name + ' / ' + label;
      return made;
    };
    // The second one keeps one texel until two texels per cell are marched for the first time.
    // The third one holds the larger cells.
    this.fresh = [0, 1, 2].map(() => {
      const made = target('marched texels', { count: 2 }), reach = made.textures[1];
      reach.name = name + ' / inverse distance';
      reach.format = RedFormat;
      return made;
    });
    this.image = target('integrated light');
    this.spare = target('integrated light');
    this.eye = new Vector3();
    // The step of the eye from the image before to this one.
    this.step = new Vector3();
    // Frames with one texel per cell that are left after a view at rest.
    this.eased = 0;
    // True in a flight that shifts near dust as far as a cut would.
    this.fast = false;
    // The centres of the first and last texel the image has written, in texels: left, bottom, right, top.
    this.known = new Vector4();
    this.gain = 1;
    this.valid = this.ready = false;
    this.turn = 0;
    // True when the last image was marched whole, and the number of passes it took.
    this.whole = false;
    this.passes = 0;
    // Frames added at rest so far.
    this.added = 0;
    this.last = 0;
  }

  get texture() { return this.image.texture; }
  get refining() { return this.valid && this.added < REST_FRAMES; }
  get bytes() {
    const { image, spare, fresh } = this;
    return 8 * (image.width * image.height + spare.width * spare.height)
      + (fresh[0].textures[1].format === RedFormat ? 10 : 16) * fresh.reduce((sum, { width, height }) => sum + width * height, 0);
  }

  // The next image starts from nothing, as after a cut.
  cut() { this.valid = false; }

  // A restored context has neither the images nor the programs.
  forget() { this.valid = this.ready = false; }

  // Overlap of the two views, for rays without parallax and for rays that end at the given distance.
  // The limit is the largest allowed shift, where 2 is the width of the image.
  overlaps(sight, projection, reach, limit = Infinity) {
    const u = this.resolve.material.uniforms, past = u.uPast.value, shift = u.uShift.value;
    const m = sight.elements, p = projection.elements;
    for (const inverse of [0, 1 / reach]) {
      let inside = 0;
      for (let i = 0; i < 5; i++) {
        const x = i ? (i & 1 ? .6 : -.6) : 0, y = i ? (i & 2 ? .6 : -.6) : 0;
        const a = (x + p[8]) / p[0], b = (y + p[9]) / p[5];
        ray.set(m[0] * a + m[1] * b - m[2], m[4] * a + m[5] * b - m[6], m[8] * a + m[9] * b - m[10]);
        const length = ray.length() * inverse;
        ray.applyMatrix3(past).addScaledVector(shift, length);
        if (ray.z > 0 && max(abs(ray.x), abs(ray.y)) <= ray.z
          && max(abs(ray.x / ray.z - x), abs(ray.y / ray.z - y)) <= limit) inside++;
      }
      if (inside < 3) return false;
    }
    return true;
  }

  // view: { width, height, scissor, matrixWorld, eye, reach, gain, noise, still }. noise from 0 to 1 says
  // how much the dither of a single march shows. The host has set the renderer up for an offscreen pass
  // and restores it.
  draw(renderer, camera, view) {
    const { width, height, scissor, matrixWorld, eye, still } = view;
    const u = this.resolve.material.uniforms, { raster, cell } = this;
    moved.subVectors(eye, this.eye);
    const step = moved.length();
    const time = performance.now(), paused = time - this.last > PAUSE_MS;
    this.last = time;
    // Without an image before this one the eye has made no step. The next frame then has nothing to go on from.
    const seen = this.valid;
    this.fast = false;
    // EXT_color_buffer_half_float alone promises only RGBA16F. The distances then take four channels.
    const format = renderer.extensions.has('EXT_color_buffer_float') ? RedFormat : RGBAFormat;
    for (const made of this.fresh) if (made.textures[1].format !== format) {
      made.dispose();
      made.textures[1].format = format;
    }
    sight.multiplyMatrices(camera.matrixWorldInverse, matrixWorld);
    if (this.image.width !== width || this.image.height !== height) this.valid = false;
    if (this.valid && !still) {
      // The eye of the previous view projects to zero, so only the step between the eyes is left.
      u.uShift.value.subVectors(eye, this.eye).applyMatrix3(u.uPast.value);
      const near = reach => this.overlaps(sight, camera.projectionMatrix, reach, paused ? PAUSE_SHIFT : CUT_SHIFT);
      this.fast = !near(view.reach);
      if (this.fast && (paused || moved.distanceTo(this.step) > GOES_ON * max(step, this.step.length())
        || !near(view.reach * FLIGHT_REACH))) this.valid = this.fast = false;
    }
    for (const mesh of [this.march, this.resolve]) {
      mesh.matrix.copy(matrixWorld);
      mesh.matrixWorldNeedsUpdate = true;
    }
    this.spare.setSize(width, height);
    place(this.spare, scissor.x, scissor.y, scissor.x + scissor.z, scissor.y + scissor.w);
    this.whole = !this.valid;
    if (this.whole) {
      raster.set(1, 1, 0, 0);
      cell.value.set(1, 1, 0, 0);
      if (!this.ready) {
        // Compile the second pass now, not in the first frame that moves. One texel is enough for that.
        place(this.spare, 0, 0, 1, 1);
        u.uPrior.value = u.uFresh.value = u.uReach.value = u.uFresh2.value = u.uReach2.value = null;
        renderer.setRenderTarget(this.spare);
        renderer.render(this.resolve, camera);
        place(this.spare, scissor.x, scissor.y, scissor.x + scissor.z, scissor.y + scissor.w);
        this.ready = true;
      }
      this.phase.value = this.refine.value = this.neighbours.value = 0;
      renderer.setRenderTarget(this.spare);
      renderer.render(this.march, camera);
      this.turn = this.eased = 0;
      this.passes = 1;
      // This image is already the first complete sample of a view at rest.
      this.added = FRAMES;
    } else {
      this.eased = still ? 0 : this.added >= RESTED ? EASED : max(0, this.eased - 1);
      // The rest has marched every texel, so half a pair from before it needs no other half.
      if (!still && this.added >= RESTED) this.turn += this.turn % 2;
      if (!still) this.added = 0;
      // The diagonal pairs of ORDER are the two halves of the chequered pattern. A pair that has begun with
      // one texel is finished first. Views that change between one and two texels would leave out the rest.
      const fast = !still && this.fast;
      const long = fast || !still && step > LONG_STEP * view.reach;
      const wide = long && view.noise >= HAZY, skims = wide && (fast || view.noise < NOISY);
      const cellX = wide ? WIDE_X : CELL, cellY = wide ? WIDE_Y : CELL, frames = cellX * cellY;
      const turns = wide ? WIDE_ORDER : ORDER;
      const dense = !still && !wide && (long || view.noise < CLEAN) && this.turn % 2 === 0 && (fast || !this.eased);
      const sample = still ? floor(this.added / FRAMES) : 0;
      this.phase.value = fast ? 0 : golden(still ? sample : floor(this.turn / frames));
      this.refine.value = still ? 1 : fast ? 0 : SPREAD;
      this.neighbours.value = Number(!still && !fast && view.noise >= NOISY);
      const across = ceil(width / cellX), down = ceil(height / cellY);
      for (let k = 0; k <= Number(dense); k++) {
        const at = (still ? this.added % FRAMES : this.turn++ % frames) * 2, fresh = this.fresh[wide ? 2 : k];
        cell.value.set(cellX, cellY, turns[at], turns[at + 1]);
        raster.set(cellX * across / width, cellY * down / height,
          (cellX * (across - 1) + 2 * turns[at] + 1) / width - 1,
          (cellY * (down - 1) + 2 * turns[at + 1] + 1) / height - 1);
        fresh.setSize(across, down);
        // The resolve reads one cell beyond each texel it writes.
        place(fresh, floor(scissor.x / cellX) - 2, floor(scissor.y / cellY) - 2,
          ceil((scissor.x + scissor.z) / cellX) + 2, ceil((scissor.y + scissor.w) / cellY) + 2);
        renderer.setRenderTarget(fresh);
        renderer.render(this.march, camera);
        if (k) u.uSecond.value.set(turns[at], turns[at + 1], 1);
        else u.uCell.value.copy(cell.value);
      }
      if (!dense) u.uSecond.value.z = 0;
      this.passes = dense ? 3 : 2;
      [u.uFresh.value, u.uReach.value] = this.fresh[wide ? 2 : 0].textures;
      [u.uFresh2.value, u.uReach2.value] = this.fresh[1].textures;
      u.uPrior.value = this.image.texture;
      u.uKnown.value.copy(this.known);
      u.uGain.value = view.gain / this.gain;
      u.uNoise.value = view.noise;
      // A clean image needs the limits only at a real change. Near dust they also hold the bands of single marches.
      u.uKeep.value.set(fast ? FLIGHT_KEEP : KEEP, skims ? SKIM_FILL : fast ? FLIGHT_FILL : wide ? WIDE_FILL : FILL,
        skims ? SKIM_ROOM : wide ? WIDE_ROOM : 4 - 3.25 * view.noise);
      u.uMean.value = still ? share(sample) : 0;
      renderer.setRenderTarget(this.spare);
      renderer.render(this.resolve, camera);
      // A host that draws a finished view again, to time it, gets the same work and keeps the image.
      if (still && this.added >= REST_FRAMES) return;
      if (still) this.added++;
    }
    // Only a finished pair of passes becomes the history of the next frame.
    [this.image, this.spare] = [this.spare, this.image];
    const { x, y, z, w } = scissor;
    this.known.set(x + .5, y + .5, x + z - .5, y + w - .5);
    // Both shaders turn a ray with the transpose of the view, so the way back is the inverse of that. A
    // host may scale the volume, and then the view itself is another matrix.
    const e = camera.projectionMatrix.elements;
    u.uPast.value.getNormalMatrix(sight).premultiply(lens.set(e[0], e[4], e[8], e[1], e[5], e[9], e[3], e[7], e[11]));
    if (seen) this.step.copy(moved);
    else this.step.set(0, 0, 0);
    this.eye.copy(eye);
    this.gain = view.gain;
    this.valid = true;
  }

  dispose() {
    this.valid = false;
    for (const mesh of [this.march, this.resolve]) mesh.material.dispose();
    for (const target of [...this.fresh, this.image, this.spare]) target.dispose();
  }
}

const ray = new Vector3(), moved = new Vector3(), sight = new Matrix4(), lens = new Matrix3();

function place(target, left, bottom, right, top) {
  const { width, height } = target, x = max(0, left), y = max(0, bottom);
  target.scissor.set(x, y, min(width, right) - x, min(height, top) - y);
  target.scissorTest = target.scissor.z < width || target.scissor.w < height;
}
