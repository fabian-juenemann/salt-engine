import test from 'node:test';
import assert from 'node:assert/strict';
import { ScaleFlight, scaleFlightStep, scaleFlightDistance } from '../engine/scale-track.js';

function advance(d, r, amount) {
  return scaleFlightDistance(d, r, amount);
}

test('small trackpad events retrace a full wheel movement across both joins and the centre', () => {
  for (const r of [2e-8, .013, 1, 200, 1e6]) {
    for (const x of [-25,-1.01,-1,-.221,-.22,-.1,0,.1,.22,.221,1,1.01,25]) {
      for (const amount of [-19, -.96, .025, 1, 19]) {
        const d = x*r, end = advance(d, r, amount);
        let point = d;
        for (let i=0; i<128; ++i) point = advance(point, r, amount/128);
        assert.ok(Math.abs((point-end)/Math.max(r,Math.abs(end))) < 5e-11);
        const back = advance(end, r, -amount);
        assert.ok(Math.abs((back-d)/Math.max(r,Math.abs(d))) < 5e-10);
        assert.equal(Math.sign(end-d),Math.sign(amount));
        const step=scaleFlightStep(d,r,amount);
        assert.ok(Math.abs(d-step-end)<=Math.max(r,Math.abs(end),Math.abs(d))*1e-13);
      }
    }
  }
});

test('both sides have the same finite slope and retain input at a long range', () => {
  for(const x of [-1,-.22,0,.22,1]){
    const a=scaleFlightStep(x,1,1e-6);
    const b=scaleFlightStep(x,1,-1e-6);
    assert.ok(Math.abs(a/b+1)<1e-5);
  }
  assert.ok(scaleFlightStep(1e8,1e-3,-1e-6)>80);
  assert.equal(scaleFlightStep(1,1,0),0);
});

test('flight profile reuses its result, limits late approaches and permits a controlled exit', () => {
  const f=new ScaleFlight();
  for(const hz of [20,30,60,120]){
    for (const r of [1e-8,3,2000]) {
      assert.equal(f.sample(3*r,r,1/hz,.1,true),f);
      assert.equal(f.floor,0);
      f.sample(5*r,r,1/hz,1,false,12);
      assert.ok(f.limit/hz<.15*5*r);
      f.sample(0,r,1/hz,1,false);
      assert.ok(f.floor>r && f.limit>f.floor);
      f.sample(25*r,r,1/hz,1,true);
      assert.equal(f.cruise,1);
      assert.ok(f.floor>f.coast && f.limit>0);
      f.sample(3*r,r,1/hz,0,false);
      assert.equal(f.floor,0);
      assert.equal(f.cruise,0);
    }
  }
});

test('invalid input cannot poison the last usable motion profile', () => {
  const f=new ScaleFlight().sample(4,1,.05,1,true);
  const old={...f};
  for (const params of [[0,0,1],[0,-1,1],[NaN,1,0],[1,1,Infinity],[1e300,1e-200,1],[1,1,1e200]])
    assert.throws(()=>scaleFlightStep(...params),RangeError);
  const args=[2,1,.05,1,true,1,.22];
  for (const [i,v] of [[0,-1],[0,NaN],[1,0],[1,Infinity],[2,0],[2,NaN],[3,-.05],[5,NaN],[6,-1],[6,2]]){
    const bad=args.slice();bad[i]=v;
    assert.throws(()=>f.sample(...bad),RangeError);
    assert.deepEqual({...f},old);
  }
  assert.throws(()=>f.sample(1e308,1,.01,1,true),RangeError);
  assert.deepEqual({...f},old);
});

test('a bounded departure keeps moving and an immediate reversal retraces the flight',()=>{
  for(const [r,limit] of [[1,1],[.04,8],[.0000005,6.4]]) {
    let d=163;
    for(let i=0;i<140;i++) {
      const next=scaleFlightDistance(d,r,-.96,limit);
      assert.ok(next<d);
      if(d < -limit) assert.ok(d-next <= .96*limit+1e-10);
      if(d > 0) assert.equal(next,scaleFlightDistance(d,r,-.96));
      d=next;
    }
    assert.ok(d < -limit);
    for(let i=0;i<140;i++)d=scaleFlightDistance(d,r,.96,limit);
    assert.ok(Math.abs(d-163)<1e-8);
    const out=scaleFlightDistance(-limit,r,-1e-6,limit)+limit;
    const back=scaleFlightDistance(-limit,r,1e-6,limit)+limit;
    assert.ok(Math.abs(out+back)/limit<2e-12);
  }
  for(const x of [0,.9,-1,NaN,Infinity,null]) {
    assert.throws(()=>scaleFlightDistance(2,1,-1,x),RangeError);
  }
});
