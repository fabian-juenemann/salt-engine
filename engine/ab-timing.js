// Is version B faster than version A? Salt's own code.
// The clock of a GPU changes with heat and load, so milliseconds measured a minute apart say nothing. Draw A and B in
// short blocks in turn (A B B A), time a small fixed drawing beside every block, and compare within each round.
//
// This module holds the arithmetic. It needs no GPU, so it also runs in Node over numbers read elsewhere.
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
const sorted=a=>[...a].sort((x,y)=>x-y);
const median=a=>{const s=sorted(a),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2};
const at=(s,q)=>s[Math.min(s.length-1,Math.max(0,Math.ceil(q*s.length)-1))];
const list=(v,name)=>{const a=Array.from(v??[]).filter(x=>Number.isFinite(x)&&x>0);if(!a.length)throw RangeError('No timer values in '+name);return a};

// Student's t with a whole number n of degrees of freedom: the chance of a value within -t to t (Abramowitz and Stegun 26.7.3).
function within(t,n){
  const angle=Math.atan(t/Math.sqrt(n)),c=Math.cos(angle),odd=n%2;let term=odd?c:1,sum=n===1?0:term;
  for(let k=odd?3:2;k<=n-2;k+=2){term*=(k-1)/k*c*c;sum+=term}
  return odd?2/Math.PI*(angle+Math.sin(angle)*sum):Math.sin(angle)*sum
}
function spread(confidence,n){
  let low=0,high=1;
  while(within(high,n)<confidence&&high<1e9)high*=2;
  for(let i=0;i<60;i++){const t=(low+high)/2;if(within(t,n)<confidence)low=t;else high=t}
  return high
}

/** The order of the blocks in `rounds` rounds: A B B A, then B A A B, so neither side is always first. */
export function abOrder(rounds){
  if(!Number.isInteger(rounds)||rounds<1)throw RangeError('Expected at least one round');
  return Array.from({length:rounds},(_,i)=>i%2?['b','a','a','b']:['a','b','b','a'])
}

/**
 * rounds: one item per round, {a:[block, ...], b:[block, ...]}. A block is {frames, probe}: GPU milliseconds of its
 * frames and of the fixed drawing beside it. Timer values of zero are dropped, they are failed readings.
 * change is B against A: -0.2 is 20 % less time. low and high hold it with the given confidence. Frames of one round share
 * their clock, so each round counts as one value, and the interval is that of Student's t for so few of them.
 */
export function compareTimes(rounds,{confidence=.95,floor=.01}={}){
  if(!Array.isArray(rounds)||rounds.length<4)throw RangeError('Expected at least four rounds');
  if(!(confidence>.5&&confidence<1)||!(floor>=0&&floor<1))throw RangeError('Invalid comparison settings');
  const probes=[],frames={a:[],b:[]},even={a:[],b:[]},noise=[];
  const logs=rounds.map((round,n)=>{
    const side={};
    for(const k of ['a','b']){
      if(!Array.isArray(round?.[k])||!round[k].length)throw RangeError(`No blocks in round ${n} ${k}`);
      const blocks=round[k].map(block=>{
        const f=list(block.frames,`round ${n} ${k}`),p=median(list(block.probe,`the probe of round ${n} ${k}`));
        probes.push(p);frames[k].push(...f);even[k].push({f,p});
        return Math.log(median(f)/p)
      });
      if(blocks.length>1)noise.push(Math.abs(blocks[0]-blocks.at(-1)));
      side[k]=mean(blocks)
    }
    return side.b-side.a
  });
  const centre=mean(logs),n=logs.length,error=Math.sqrt(logs.reduce((s,v)=>s+(v-centre)**2,0)/(n-1)/n);
  const half=spread(confidence,n-1)*error,low=centre-half,high=centre+half;
  const typical=median(probes),summary=k=>{
    // Milliseconds at one clock: every block is scaled to the middle probe of the run.
    const v=sorted(even[k].flatMap(({f,p})=>f.map(x=>x*typical/p)));
    return {mean:mean(v),p95:at(v,.95),frames:v.length,raw:mean(frames[k])}
  };
  const change=Math.expm1(centre),l=Math.expm1(low),h=Math.expm1(high);
  const verdict=h<-floor?'faster':l>floor?'slower':l>=-floor&&h<=floor?'same':'cannot tell';
  return {verdict,change,low:l,high:h,rounds:logs.length,a:summary('a'),b:summary('b'),probe:typical,
    clock:{low:Math.min(...probes),high:Math.max(...probes)},noise:noise.length?Math.expm1(median(noise)):null}
}
