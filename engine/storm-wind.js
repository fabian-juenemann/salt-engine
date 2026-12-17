// GPU vertex wind deformation for Salt Lighting.surface materials.
// Pure ALU (4 scalar sin calls, zero texture reads, zero per-plant CPU updates).

export const stormWindGLSL = `
vec2 saltWindHash(vec2 p){
  vec3 q=fract(vec3(p.x+17.13,p.y+31.7,p.x+17.13)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.xx+q.yz)*q.zy);
}
// Smooth C1 periodic wave in [-1, 1] using radians, zero trig instructions.
float saltWindWave(float x){
  float t=abs(fract(x*.15915494)*2.-1.);
  return t*t*(3.-2.*t)*2.-1.;
}
void saltWindEval(vec3 p,vec3 root,vec3 wind,float time,float height,float flex,out vec3 offset,out vec2 slope){
  offset=vec3(0.);
  slope=vec2(0.);
  float speed2=dot(wind.xz,wind.xz);
  float fl=clamp(flex,0.,1.);
  float relY=p.y-root.y;
  if(speed2<1e-6||fl<1e-4||relY<=0.)return;

  float H=max(height,1e-3);
  float invH=1./H;
  float h=min(relY*invH,1.25);
  float h2=h*h;
  float bendW=h2*(.45+.55*h);
  float dBendDy=(.9*h+1.65*h2)*invH;

  float speed=sqrt(speed2);
  vec2 dir=wind.xz/speed;
  vec2 side=vec2(-dir.y,dir.x);
  // Aerodynamic v^2 drag with smooth streamlining saturation at storm speeds.
  float drag=speed2/(speed2+80.);
  float windOn=speed/(speed+2.5);
  vec2 seed=saltWindHash(root.xz);

  // Coherent world-space travelling gust fronts (1 trig + 1 trig-free harmonic).
  float along=dot(root.xz,dir);
  float across=dot(root.xz,side);
  // A changing wind speed must never multiply elapsed time.
  float gustRate=3.45;
  float g1=sin(along*.22+across*.06-time*gustRate);
  float g2=saltWindWave(along*.11-across*.15-time*gustRate*.63+1.7);
  float gust=.5+.5*(g1*.68+g2*.32);
  gust*=gust;

  // Trunk inertia: tall plants sway slower; lateral vortex sway adds figure-8 motion.
  float omega=(.95+2.8/(sqrt(max(H,.2))+.35))*(.86+.28*seed.y);
  float mainPhase=time*omega+seed.x*6.283185;
  float sway=sin(mainPhase+gust*.6)*(.26+.34*gust);
  float crossSway=sin(mainPhase*.73+seed.y*6.283185+1.3)*(.20+.22*gust);

  float trunkAmp=H*.40*fl*drag;
  float steady=mix(.18,.55,drag);
  vec2 bendDir=dir*(steady+.62*gust+sway)+side*crossSway;
  vec2 dispXZ=bendDir*(trunkAmp*bendW);
  slope=bendDir*(trunkAmp*dBendDy);

  // Arc-length preservation: drop along Y as the stem bends, never past root.y.
  float yDrop=min(.55*dot(dispXZ,dispXZ)/max(relY,.15*H+.05),.42*relY);

  // High-frequency outer foliage flutter anchored per vertex (1 trig + 1 harmonic).
  vec2 rad=p.xz-root.xz;
  float r2=dot(rad,rad);
  float edge=r2/(r2+.04*H*H+.02);
  float lm=min(h,1.);
  float leafMask=lm*lm*(.3+.7*edge);
  float fPhase=dot(p,vec3(3.1,2.3,2.7))+seed.x*6.283185-time*11.3;
  float flt1=sin(fPhase);
  float flt2=saltWindWave(fPhase*1.37+1.1);
  float leafScale=min(H,2.5);
  float leafAmp=windOn*(.012+.042*drag*(.45+.75*gust))*leafScale*fl*leafMask;
  vec2 leafXZ=side*(flt1*leafAmp)+dir*(flt2*leafAmp*.65);
  float leafY=flt2*leafAmp*.45;

  offset=vec3(dispXZ.x+leafXZ.x,leafY-yDrop,dispXZ.y+leafXZ.y);
  slope+=leafXZ*(1.2/max(leafScale,.1));
}
vec3 saltWindOffset(vec3 p,vec3 root,vec3 wind,float time,float height,float flex){
  vec3 off;
  vec2 sl;
  saltWindEval(p,root,wind,time,height,flex,off,sl);
  return off;
}
// Exact shortest-arc rotation from +Y to bent stem tangent; strictly stable (u.y > 0).
vec3 saltWindNormal(vec3 n,vec2 slope){
  if(dot(slope,slope)<1e-8)return n;
  vec3 u=normalize(vec3(slope.x,1.,slope.y));
  float s=dot(u.xz,n.xz);
  float c=n.y-s/(1.+u.y);
  return normalize(vec3(n.x+u.x*c,u.y*n.y-s,n.z+u.z*c));
}
`;

const windUniformDecl = 'uniform float saltWindGround,saltWindHeight,saltWindFlex;\n';

const windWorldHook = `{
#ifdef USE_INSTANCING
  vec3 saltRoot=(modelMatrix*vec4(instanceMatrix[3].xyz,1.)).xyz;
#else
  vec3 saltRoot=modelMatrix[3].xyz;
#endif
  saltRoot.y+=saltWindGround;
  vec3 saltOff;
  vec2 saltSlope;
  saltWindEval(worldPos,saltRoot,saltWind,saltTime,saltWindHeight,saltWindFlex,saltOff,saltSlope);
  worldPos+=saltOff;
  worldNormal=saltWindNormal(worldNormal,saltSlope);
}`;

const isUniform = v => Boolean(v && typeof v === 'object' && 'value' in v);

function floatUniform(v, fallback, min, max){
  if(v == null)return {value: fallback};
  if(isUniform(v))return v;
  const n = Number(v);
  return {value: Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback};
}

// Wrap Salt Lighting.surface options with shared-uniform storm wind deformation.
export function bendInWind(options = {}, settings = {}){
  const opts = options || {};
  if(opts.world?.includes('saltWindEval'))throw new TypeError('Wind is already active');
  const cfg = settings || {};
  const {
    ground: optGround,
    height: optHeight,
    flex: optFlex,
    vertexHeader: optHeader = '',
    world: optWorld = '',
    uniforms: optUniforms,
    ...rest
  } = opts;

  const uniforms = {...(optUniforms || {})};
  if(cfg.wind != null){
    uniforms.saltWind = isUniform(cfg.wind) ? cfg.wind : {value: cfg.wind};
  }
  if(cfg.time != null){
    uniforms.saltTime = isUniform(cfg.time) ? cfg.time : {value: Number(cfg.time) || 0};
  }
  uniforms.saltWindGround = floatUniform(cfg.ground ?? optGround, 0, -1e6, 1e6);
  uniforms.saltWindHeight = floatUniform(cfg.height ?? optHeight, 1, 1e-3, 1e4);
  uniforms.saltWindFlex = floatUniform(cfg.flex ?? optFlex, 0.5, 0, 1);

  const prefix = (optHeader.includes('saltWindEval')?'':stormWindGLSL) + (optHeader.includes('saltWindGround')?'':windUniformDecl);
  const vertexHeader = prefix + optHeader;
  const world = optWorld ? `${optWorld}\n${windWorldHook}` : windWorldHook;

  return {...rest, vertexHeader, world, uniforms};
}
