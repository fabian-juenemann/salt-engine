import {Vector4} from 'three';

// Analytic rib, paired V-shaped loops and a broad fibre sheen. A fragment
// footprint suppresses each frequency before it reaches the Nyquist limit.
// The signed gradient is in UV space. The surface frame is reconstructed
// from screen derivatives, with no tangent allocation or texture lookup.
export const knitGLSL=`
uniform vec4 saltKnit;
float knitRib(vec2 uv,vec3 p,inout vec3 n){
  vec2 q=uv*saltKnit.xy;
  vec2 w=fwidth(q);
  vec2 band=1.-smoothstep(vec2(.18),vec2(.55),w);
  vec2 phase=q*6.28318530718;
  float wale=cos(phase.x);
  float row=phase.y-1.42*wale;
  float loops=band.y*(1.-smoothstep(.15,.43,w.x));
  float yarn=cos(row)*loops;
  float valley=sin(phase.x);
  vec2 slope=vec2(valley*(.46*band.x+.43*loops*sin(row)),.43*loops*sin(row));
  vec3 r0=cross(dFdy(p),n),r1=cross(n,dFdx(p));
  vec2 x=dFdx(uv),y=dFdy(uv);
  vec3 a=r0*x.x+r1*y.x,b=r0*x.y+r1*y.y;
  a*=inversesqrt(max(1.e-26,dot(a,a)));
  b*=inversesqrt(max(1.e-26,dot(b,b)));
  n=normalize(n+(a*slope.x+b*slope.y)*saltKnit.z);
  return 1.+.119*wale*band.x+.175*yarn;
}
float knitSheen(vec3 n,vec3 v){
  float g=1.-min(1.,abs(dot(n,v)));
  return g*g*(.36+.64*g)*saltKnit.w;
}
`;
export function knitFabric(options={},{stitches=[112,72],relief=.32,sheen=.048}={}){
  if(stitches?.length!==2||![...stitches,relief,sheen].every(Number.isFinite)||
    !(Math.min(...stitches)>0&&Math.max(...stitches)<=16384&&relief>=0&&relief<=2&&sheen>=0&&sheen<=1))
    throw RangeError('Bad knitted fabric parameters');
  return {roughness:.82,...options,
    uniforms:{...options.uniforms,saltKnit:{value:new Vector4(stitches[0],stitches[1],relief,sheen)}},
    fragmentHeader:knitGLSL+(options.fragmentHeader||''),
    coat:`base*=knitRib(uv0,P,N);`+(options.coat||''),
    shade:`color+=knitSheen(geometricNormal,V)*ao*(ambient+direct*.44);`+(options.shade||'')}
}
