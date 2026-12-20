import test from 'node:test';
import assert from 'node:assert/strict';
import { FramePacer, Stage } from '../engine/runtime.js';

function measuredStage(t) {
  const ext = { TIME_ELAPSED_EXT:1, GPU_DISJOINT_EXT:2 };
  const state = { frame:0, available:0, checks:0, flags:0, reads:0, disjoint:false, missing:0 };
  const live = new Set();
  const gl = {
    QUERY_RESULT_AVAILABLE:3, QUERY_RESULT:4,
    getExtension:() => ext, isContextLost:() => false,
    createQuery() { const q = {}; live.add(q); return q; },
    deleteQuery(q) { assert.ok(live.delete(q)); },
    beginQuery(_, q) { q.frame = state.frame; }, endQuery() {},
    getQueryParameter(q, key) {
      if (key === this.QUERY_RESULT_AVAILABLE) {
        state.checks++;
        return q.frame < state.available;
      }
      assert.equal(key, this.QUERY_RESULT);
      assert.ok(q.frame < state.available, 'reading an unfinished query would block');
      assert.equal(state.disjoint, false);
      if (++state.reads === state.missing) return null;
      // Two segments per draw, setup and scene.
      return (q.frame + 1) * 500000;
    },
    getParameter(key) {
      assert.equal(key, ext.GPU_DISJOINT_EXT);
      state.flags++;
      return state.disjoint;
    }
  };
  const renderer = {
    domElement:new EventTarget(), getContext:() => gl, info:{render:{}},
    setPixelRatio() {}, setSize() {}, render() {}
  };
  const stage = new Stage({ renderer, width:64, height:64, autoResize:false, autoHide:false,
    adaptive:false, measure:true });
  t.after(() => { stage.dispose(); assert.equal(live.size, 0); });
  function draw(frame, available) {
    state.frame = frame;
    state.available = available;
    state.checks = state.flags = state.reads = 0;
    stage.draw(1 / 60);
  }
  return { stage, state, draw };
}

test('every pending prefix and ring position respects query order and uses one disjoint check', t => {
  const { stage, state, draw } = measuredStage(t);
  draw(0, 0);
  assert.equal(state.checks + state.flags + state.reads, 0);
  for (let start = 0; start < 8; start++) {
    for (let queued = 1; queued <= 8; queued++) {
      for (let done = 0; done <= queued; done++) {
        stage.timer.dispose();
        stage.stats.reset();
        for (let i = 0; i < start; i++) draw(i, i);
        for (let i = 0; i < queued; i++) draw(start + i, start);
        assert.equal(stage.stats.j, start);
        draw(start + queued, start + done);
        assert.equal(state.flags, Number(done > 0));
        assert.equal(state.reads, 2 * done);
        assert.equal(stage.stats.j, start + done);
        for (let i = 0; i < done; i++) assert.equal(stage.stats.gpu[start + i], start + i + 1);
        // The previous loop checked each result and its disjoint flag,
        // followed by the first incomplete result if one remained.
        assert.ok(state.checks + state.flags <= done * 2 + Number(done < queued));
        if (queued === 8 && done === 8) assert.equal(state.checks + state.flags, 4);
      }
    }
  }
});

test('a disjoint or absent flag drops a full batch before any duration is read', t => {
  const { stage, state, draw } = measuredStage(t);
  for (const value of [true, null]) {
    stage.timer.dispose();
    for (let i = 0; i < 8; i++) draw(i, 0);
    const epoch = stage.stats.epoch;
    state.disjoint = value;
    draw(8, 8);
    assert.equal(state.checks, 1);
    assert.equal(state.flags, 1);
    assert.equal(state.reads, 0);
    assert.notEqual(stage.stats.epoch, epoch);
    assert.equal(stage.stats.lastGpu, 0);
  }
});

test('a missing segment cannot produce a plausible partial frame during context loss', t => {
  const { stage, state, draw } = measuredStage(t);
  draw(0, 0);
  const epoch = stage.stats.epoch;
  state.missing = 2;
  draw(1, 1);
  assert.equal(state.reads, 2);
  assert.notEqual(stage.stats.epoch, epoch);
  assert.equal(stage.stats.j, 0);
  assert.equal(stage.stats.lastGpu, 0);
  state.missing = 0;
  draw(2, 2);
  draw(3, 3);
  assert.equal(stage.stats.j, 1);
  assert.equal(stage.stats.lastGpu, 3);
});

test('uncapped pacing advances the display clock without redundant panel lookups', () => {
  class Counted extends FramePacer {
    reads = 0;
    get period() { this.reads++; return super.period; }
  }
  for (const flags of [false, true]) {
    const p = new Counted(0);
    p.locked = p.divisor = flags;
    let now = 0, previous = NaN;
    for (const hz of [60, 120, 59.94, 144, 75, 90]) {
      for (let i = 0; i < 204; i++) {
        if (i === 130) { p.resync(); previous = NaN; }
        now += 1000 / hz + (i % 43 === 0 ? 1000 / hz : 0) + (i % 2 ? .13 : -.13);
        assert.equal(p.tick(now), Number.isFinite(previous) ? now - previous : 0);
        assert.equal(p.interval, 0);
        previous = now;
      }
    }
    assert.equal(p.reads, 0);
    assert.ok(p.period > 0);
  }
});

test('fixed deadlines still consult the panel when deciding whether to draw', () => {
  const p = new FramePacer(30);
  for (const mode of ['unlocked', 'locked', 'divisor']) {
    p.reset();
    p.locked = mode === 'locked';
    p.divisor = mode === 'divisor';
    assert.equal(p.tick(0), 0);
    assert.equal(p.tick(1000 / 60), -1);
    assert.equal(p.tick(1000 / 30), 1000 / 30);
    assert.equal(p.tick(50), -1);
    assert.equal(p.tick(2000 / 30), 1000 / 30);
  }
});

test('a failed new query cannot discard a completed and delivered measurement',t=>{
  const {stage,state,draw}=measuredStage(t);
  draw(0,0);
  state.available=1;
  let received;
  stage.timer.sink=(_segments,ms)=>{ received=ms; };
  stage.timer.gl.createQuery=()=>null;
  assert.equal(stage.timer.begin(),1);
  assert.equal(received,1);
  assert.equal(stage.timer.active,null);
  assert.equal(stage.timer.begin(),0);
});
