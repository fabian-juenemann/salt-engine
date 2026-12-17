import {clamp} from './math.js';

const GRAVITY = 9.81;
const TWO_PI = Math.PI * 2;
const KELVIN_TAN = 1 / Math.sqrt(8); // tan(arcsin(1/3)), ~19.47 deg Kelvin half-angle

// Distance-driven Kelvin wake emitter for RippleField's shared height buffers.
// Emits a leading bow crest, hull drawdown trough, and twin diverging stern trains.
export class HullWake {
  constructor(field, {beam = 1.5, length = 4, power = .02, spacing = .21, maxSamples = 12} = {}) {
    if (!field || typeof field.impact !== 'function' || typeof field.displace !== 'function' ||
      !field.map || !(field.span > 0 && field.cell > 0)) {
      throw RangeError('Bad ripple field');
    }
    if (!(beam > 0 && length > 0 && power > 0 && spacing > 0 &&
      Number.isInteger(maxSamples) && maxSamples > 0 && maxSamples<=512 &&
      Number.isFinite(beam + length + power + spacing))) {
      throw RangeError('Bad hull wake');
    }
    this.field = field;
    this.beam = beam;
    this.length = length;
    this.power = power;
    this.spacing = spacing;
    this.maxSamples = maxSamples;
    // Recover local solver wave speed c = sqrt(factor) * cell / step when present.
    this.waveSpeed = field.factor > 0 && field.step > 0
      ? Math.sqrt(field.factor) * field.cell / field.step
      : .84;
    this.reset();
  }

  reset() {
    this.ready = false;
    this.hasHeading = false;
    this.x = 0; this.z = 0;
    this.hx = 0; this.hz = -1;
    this.speed = 0; this.carry = 0; this.phase = 0;
    return this;
  }

  // Smooth cubic radial attenuation inside the RippleField sponge border.
  _fade(x, z, cx, cz, invHalf, rIn2, rOut2, rOut, invBand) {
    const ex = (x - cx) * invHalf, ez = (z - cz) * invHalf;
    const r2 = ex * ex + ez * ez;
    if (r2 >= rOut2) return 0;
    if (r2 <= rIn2) return 1;
    const t = (rOut - Math.sqrt(r2)) * invBand;
    return t * t * (3 - 2 * t);
  }

  // Inject the local height change and spread its low-frequency component into
  // the previous step. For interior drag D the constant mode decays when
  // previous = height / D. The remaining discrete Laplacian drives the wake.
  _stamp(x,z,radius,amplitude,drawdown=false){
    const f=this.field,{size:n,height:a,previous:b,drag,cell,heightRange:cap}=f;
    if(!a||!b||!drag)return drawdown?f.displace(x,z,radius,amplitude):f.impact(x,z,radius,amplitude);
    const cx=(x-f.map.x)/cell-.5,cz=(z-f.map.y)/cell-.5,r=Math.max(1.05,radius/cell);
    const l=Math.max(1,Math.ceil(cx-r)),right=Math.min(n-2,Math.floor(cx+r));
    const top=Math.max(1,Math.ceil(cz-r)),end=Math.min(n-2,Math.floor(cz+r));
    const r2=r*r,k=Math.PI/r;
    const c=Math.min(6,(n-1)>>1),d=drag[c*n+c];
    // Avoid amplifying a nearly extinguished wave on highly damped grids.
    const inv=1/Math.max(.5,d),w=drawdown?Math.min(.25,d*f.factor/Math.max(1e-6,1-d)):.25;
    const side=inv*w,center=inv*(1-4*w);
    let hit=false;
    for(let j=top;j<=end;j++){
      const dz2=(j-cz)*(j-cz);
      for(let i=l;i<=right;i++){
        const d2=(i-cx)*(i-cx)+dz2;
        if(d2>=r2)continue;
        const id=j*n+i,h=a[id],s=amplitude*(.5+.5*Math.cos(Math.sqrt(d2)*k));
        a[id]=clamp(h+s,Math.min(-cap,h),Math.max(cap,h));
        const dh=a[id]-h;
        if(!dh)continue;
        const split=dh*side;
        if(center)b[id]+=dh*center;
        if(i>1)b[id-1]+=split;
        if(i<n-2)b[id+1]+=split;
        if(j>1)b[id-n]+=split;
        if(j<n-2)b[id+n]+=split;
        hit=true
      }
    }
    if(hit){f.awake=f.queued=true;f.quiet=0}
    return hit
  }

  move(x, z, dt) {
    if (!Number.isFinite(x + z + dt) || dt < 0) return 0;
    if (!this.ready) {
      this.x = x; this.z = z; this.ready = true;
      return 0;
    }

    const px = this.x, pz = this.z;
    const dx = x - px, dz = z - pz;
    const dist = Math.hypot(dx, dz);
    if (dist <= 1e-6) {
      this.x = x; this.z = z;
      if (dt > 0) this.speed = this.speed * Math.exp(-dt * 10);
      if (this.speed < 1e-3) this.speed = 0;
      return 0;
    }

    const field = this.field, span = field.span, cell = field.cell;
    const hullSpeed = Math.sqrt(GRAVITY * this.length);
    const maxJump = Math.max(this.length * 4, this.spacing * this.maxSamples * 4, span * 1.5);
    const maxSpeed = Math.max(30, this.waveSpeed * 35, hullSpeed * 6);

    // Teleport guard: snap state without smearing wake across discontinuities.
    if (dt === 0 || dist > maxJump || dist / dt > maxSpeed) {
      this.x = x; this.z = z;
      this.carry = 0; this.speed = 0; this.hasHeading = false;
      return 0;
    }

    const fx = dx / dist, fz = dz / dist;
    const rx = -fz, rz = fx;
    const rawSpeed = dist / dt;
    const speed = this.speed > 1e-3
      ? this.speed + (rawSpeed - this.speed) * (1 - Math.exp(-dt * 14))
      : rawSpeed;

    // Weight outer stern quarter on curved turns based on path curvature.
    let turn = 0;
    if (this.hasHeading && this.hx * fx + this.hz * fz > -.5) {
      turn = clamp(((this.hx * fz - this.hz * fx) * this.beam * .5) / dist, -.35, .35);
    }

    this.x = x; this.z = z;
    this.hx = fx; this.hz = fz;
    this.hasHeading = true;
    this.speed = speed;

    const map = field.map, half = span * .5;
    const cx = map.x + half, cz = map.y + half;
    const minR = cell * 1.35, maxR = Math.max(minR, span * .18);
    const bowR = clamp(Math.min(this.beam * .3, this.length * .32), minR, maxR);
    const hullR = clamp(Math.min(this.beam * .44, this.length * .42), minR, maxR);
    const sternR = clamp(Math.min(this.beam * .26, this.length * .28), minR, maxR);

    // Fast off-grid skip for the full swept hull footprint.
    const margin = .5 * Math.hypot(this.length, this.beam) + hullR;
    if (Math.max(px, x) + margin < map.x || Math.min(px, x) - margin > map.x + span ||
      Math.max(pz, z) + margin < map.y || Math.min(pz, z) - margin > map.y + span) {
      this.carry = 0;
      return 0;
    }

    // Distance-based sampling keeps wake spacing independent of variable dt.
    const total = this.carry + dist;
    const todo = Math.floor(total / this.spacing + 1e-8);
    if (todo <= 0) { this.carry = total; return 0; }

    const capped = todo > this.maxSamples;
    const samples = capped ? this.maxSamples : todo;
    const first = capped ? 0 : this.spacing - this.carry;
    const sampleStep = capped ? dist / samples : this.spacing;
    const density = capped ? Math.sqrt(Math.min(2.25, sampleStep / this.spacing)) : 1;
    this.carry = capped ? 0 : Math.max(0, total - todo * this.spacing);

    // Kelvin wake scaling: Froude narrowing and deep-water cusp wavelength.
    const uRef = Math.max(this.waveSpeed, hullSpeed * .28);
    const s = speed / uRef;
    const heightLimit = field.heightRange > 0 ? field.heightRange : .06;
    const amp = Math.min(this.power * ((s * s) / (.35 + s * s)) * density, heightLimit * .85);
    if (amp < 1e-6) return 0;

    const excessFr = Math.max(0, speed / hullSpeed - .6);
    const wakeTan = KELVIN_TAN / Math.sqrt(1 + .22 * excessFr * excessFr);
    const minLambda = Math.max(this.spacing * 2.8, this.beam * .75, cell * 8);
    const maxLambda = Math.max(minLambda, this.length * 1.4, this.beam * 2.5);
    const wavelength = clamp((4 * Math.PI * speed * speed) / (3 * GRAVITY), minLambda, maxLambda);
    const dPhase = (TWO_PI * sampleStep) / wavelength;

    const hl = this.length * .5, hb = this.beam * .5;
    const bowDist = hl * .82, midDist = hl * .12, sternBack = hl * .76;
    const sternLat = hb * .52 + sternBack * wakeTan * .26;
    const featherScale = sternR * .22;

    const rOut = 1 - Math.min(.2, (3 * cell) / half);
    const rIn = rOut * .72;
    const rOut2 = rOut * rOut, rIn2 = rIn * rIn;
    const invHalf = 1 / half, invBand = 1 / (rOut - rIn);

    let emitted = 0;
    for (let i = 0; i < samples; i++) {
      const t = capped ? (i + 1) / samples : clamp((first + i * this.spacing) / dist);
      const sx = px + dx * t, sz = pz + dz * t;
      this.phase = (this.phase + dPhase) % TWO_PI;
      const osc = Math.cos(this.phase);
      let hit = false;

      // Leading bow crest.
      const bx = sx + fx * bowDist, bz = sz + fz * bowDist;
      const bFade = this._fade(bx, bz, cx, cz, invHalf, rIn2, rOut2, rOut, invBand);
      if (bFade > 0 && this._stamp(bx, bz, bowR, amp * (.52 + .08 * osc) * bFade)) hit = true;

      // Midships hull displacement trough for volume balance and crest relief.
      const mx = sx - fx * midDist, mz = sz - fz * midDist;
      const mFade = this._fade(mx, mz, cx, cz, invHalf, rIn2, rOut2, rOut, invBand);
      if (mFade > 0 && this._stamp(mx, mz, hullR, -amp * .46 * mFade, true)) hit = true;

      // Twin diverging stern wave trains modulated by Kelvin cusp phase.
      const sternBase = amp * .44 * (.22 + .78 * osc);
      if (Math.abs(sternBase) > 1e-6) {
        const lat = sternLat + featherScale * Math.sin(this.phase);
        const stx = sx - fx * sternBack, stz = sz - fz * sternBack;
        const px0 = stx - rx * lat, pz0 = stz - rz * lat;
        const pFade = this._fade(px0, pz0, cx, cz, invHalf, rIn2, rOut2, rOut, invBand);
        if (pFade > 0 && this._stamp(px0, pz0, sternR, sternBase * (1 + turn) * pFade)) hit = true;

        const px1 = stx + rx * lat, pz1 = stz + rz * lat;
        const sFade = this._fade(px1, pz1, cx, cz, invHalf, rIn2, rOut2, rOut, invBand);
        if (sFade > 0 && this._stamp(px1, pz1, sternR, sternBase * (1 - turn) * sFade)) hit = true;
      }

      if (hit) emitted++;
    }
    return emitted;
  }
}
