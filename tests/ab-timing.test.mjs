import test from 'node:test';
import assert from 'node:assert/strict';
import { abOrder, compareTimes } from '../engine/ab-timing.js';

let state = 11;
const random = () => (state = state * 16807 % 2147483647) / 2147483647;
// The clock drifts between 800 and 2150 MHz over the run. Noise is five percent per frame.
function run(factor, { rounds = 10, noise = .05, zeros = false } = {}) {
  let n = 0;
  return abOrder(rounds).map(order => {
    const round = { a: [], b: [] };
    for (const side of order) {
      const slow = 1 + 1.7 * Math.abs(Math.sin(n++ * .21)), frames = Array.from({ length: 6 }, () => 4 * slow * (side === 'b' ? factor : 1) * (1 + noise * (2 * random() - 1)));
      if (zeros) frames.push(0, 0);
      round[side].push({ frames, probe: [.25, .25, .25, .25].map(v => v * slow * (1 + .01 * (2 * random() - 1))) });
    }
    return round;
  });
}
test('a real change is found through a drifting clock, and no change is not', () => {
  const fast = compareTimes(run(.8));
  assert.equal(fast.verdict, 'faster');
  assert.ok(fast.low < -.2 + .03 && fast.high > -.2 - .03 && Math.abs(fast.change + .2) < .03, String(fast.change));
  assert.equal(compareTimes(run(1.15)).verdict, 'slower');
  assert.ok(fast.clock.high > 2 * fast.clock.low);
  assert.ok(fast.a.p95 >= fast.a.mean && Math.abs(fast.b.mean / fast.a.mean - .8) < .03);
  // One build against itself: a false alarm has to stay rare.
  let alarms = 0;
  for (let i = 0; i < 60; i++) if (['faster', 'slower'].includes(compareTimes(run(1)).verdict)) alarms++;
  assert.ok(alarms <= 3, alarms + ' false alarms of 60');
});
test('noise gives no verdict, a quiet run may say same', () => {
  assert.equal(compareTimes(run(.99, { rounds: 4, noise: .6 })).verdict, 'cannot tell');
  assert.equal(compareTimes(run(1, { noise: .001 }), { floor: .02 }).verdict, 'same');
});
test('failed readings are dropped and useless input is refused', () => {
  assert.equal(compareTimes(run(.8, { zeros: true })).verdict, 'faster');
  assert.throws(() => compareTimes(run(1, { rounds: 3 })), RangeError);
  const dead = run(1); dead[2].a[0].frames = [0, 0];
  assert.throws(() => compareTimes(dead), /round 2 a/);
  assert.throws(() => compareTimes(run(1), { confidence: 2 }), RangeError);
  assert.deepEqual(abOrder(2), [['a', 'b', 'b', 'a'], ['b', 'a', 'a', 'b']]);
  assert.throws(() => abOrder(0), RangeError);
});
// One block per side and round, so that the logarithm of B over A is known.
const known = logs => logs.map(v => ({ a: [{ frames: [1], probe: [1] }], b: [{ frames: [Math.exp(v)], probe: [1] }] }));
test('the interval is that of Student for the rounds and the confidence', () => {
  // Quantiles from the usual table, for 3, 4 and 9 degrees of freedom.
  for (const [n, confidence, t] of [[4, .95, 3.18245], [4, .99, 5.84091], [5, .95, 2.77645], [10, .95, 2.26216], [10, .99, 3.24984]]) {
    const logs = Array.from({ length: n }, (_, i) => .1 * Math.sin(5 * i + 1)), centre = logs.reduce((s, v) => s + v) / n;
    const error = Math.sqrt(logs.reduce((s, v) => s + (v - centre) ** 2, 0) / (n - 1) / n), r = compareTimes(known(logs), { confidence });
    assert.ok(Math.abs((Math.log1p(r.high) - centre) / error - t) < 1e-4 && Math.abs((centre - Math.log1p(r.low)) / error - t) < 1e-4, `${n} ${confidence}`);
  }
});
test('four rounds of pure noise raise a false alarm as often as promised', () => {
  const normal = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
  let alarms = 0;
  for (let i = 0; i < 4000; i++) if (compareTimes(known([0, 0, 0, 0].map(() => .05 * normal())), { floor: 0 }).verdict !== 'cannot tell') alarms++;
  assert.ok(alarms > 4000 * .035 && alarms < 4000 * .065, alarms + ' of 4000');
});
test('a round without blocks is refused, a very short time is not', () => {
  for (const side of ['a', 'b']) {
    const rounds = run(1); rounds[3][side] = [];
    assert.throws(() => compareTimes(rounds), new RegExp('No blocks in round 3 ' + side));
    delete rounds[3][side];
    assert.throws(() => compareTimes(rounds), RangeError);
  }
  const rounds = run(.8);
  for (const r of rounds) for (const block of [...r.a, ...r.b]) block.probe = block.probe.map(v => v / 100);
  const quick = compareTimes(rounds);
  assert.ok(quick.verdict === 'faster' && quick.clock.high < .01, JSON.stringify(quick));
});
