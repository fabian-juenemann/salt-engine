export const TAU=Math.PI*2;
export const clamp=(n,a=0,b=1)=>n<a?a:n>b?b:n;
export const lerp=(a,b,t)=>a+(b-a)*t;
export const ramp=(a,b,x)=>a===b?Number(x>=a):clamp((x-a)/(b-a));
export function smooth(a,b,x){const t=ramp(a,b,x);return t*t*(3-2*t)}
export const damp=(a,b,k,dt)=>lerp(a,b,-Math.expm1(-k*dt));
export function random(seed=42){let n=seed|0;return ()=>{n=(n+0x6d2b79f5)|0;let k=Math.imul(n^n>>>15,1|n);k^=k+Math.imul(k^k>>>7,61|k);return ((k^k>>>14)>>>0)/4294967296}}
export const MiB=1048576;
