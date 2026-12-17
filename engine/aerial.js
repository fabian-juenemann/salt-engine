// RGB aerial perspective shared by every surface that shows distance: the LensPass final pass, the
// SoftGlow extract, planar mirror captures and water. One GLSL chunk and one set of uniform objects
// (owned by a SkyLUT), so the three paths can never disagree on colour or density.
//
// The aerial image is 32 x 64 texels: four tiles of 16 elevation rows each (transmittance, Rayleigh
// in-scatter, Mie in-scatter, multiple scattering), all per unit sun illuminance and without phase.
// Phases are applied per pixel with the true view-sun angle, so the lookup needs no azimuth axis.
// Physical model after Hillaire 2020 (reference only; own code).

/** Texels of the aerial image: distance columns, rows per tile, tiles. */
export const AERIAL_LAYOUT = Object.freeze({ columns: 32, rows: 16, tiles: 4 });

/**
 * GLSL ES 3.00 chunk: saltPhaseR, saltPhaseM and vec3 saltAerial(vec3 color, vec3 dir, float distance).
 * dir is the world-space unit ray from the eye, distance is in world units. Needs the uniforms of
 * SkyLUT.aerialUniforms and, for an 8-bit fallback, the SKY_LOW define of SkyLUT.defines.
 */
export const AERIAL_GLSL = `
uniform sampler2D saltAerialLUT;
// x: aerial lookup per world unit (sqrt domain), y: strength, z: sun illuminance, w: Mie g.
uniform vec4 saltAerialInfo;
// xyz: unit vector towards the sun, w: 1 while the aerial image is valid.
uniform vec4 saltAerialSun;
float saltPhaseR(float nu){return .0596831*(1.+nu*nu);}
float saltPhaseM(float nu,float g){
  float g2=g*g;
  return .1193662*(1.-g2)*(1.+nu*nu)/((2.+g2)*pow(max(1.+g2-2.*g*nu,1.e-4),1.5));
}
vec3 saltSkyDecode(vec3 v){
  #ifdef SKY_LOW
    return v*v*4.;
  #else
    return v;
  #endif
}
vec3 saltAerial(vec3 c,vec3 dir,float dist){
  if(saltAerialSun.w<.5||saltAerialInfo.y<=0.)return c;
  float x=(sqrt(clamp(dist*saltAerialInfo.x,0.,1.))*31.+.5)/32.;
  float dy=clamp(dir.y,-1.,1.);
  float s=.5+.5*sign(dy)*sqrt(abs(dy));
  float y=(s*15.+.5)/64.;
  // The transmittance tile is stored undecoded (0..1) on every format.
  vec3 T=textureLod(saltAerialLUT,vec2(x,y),0.).rgb;
  vec3 R=saltSkyDecode(textureLod(saltAerialLUT,vec2(x,y+.25),0.).rgb);
  vec3 M=saltSkyDecode(textureLod(saltAerialLUT,vec2(x,y+.5),0.).rgb);
  vec3 S=saltSkyDecode(textureLod(saltAerialLUT,vec2(x,y+.75),0.).rgb);
  float nu=clamp(dot(dir,saltAerialSun.xyz),-1.,1.);
  vec3 inscatter=(R*saltPhaseR(nu)+M*saltPhaseM(nu,saltAerialInfo.w)+S)*saltAerialInfo.z;
  // Strength k scales the optical depth (Beer-Lambert): T^k, and the in-scatter by (1 - T^k) / (1 - T),
  // which tends to k where the medium is thin. k above 1 never goes negative.
  float k=saltAerialInfo.y;
  // Default k = 1: T^k = T and the in-scatter factor is exactly 1, so skip the pow.
  if(abs(k-1.)<1.e-4)return c*T+inscatter;
  vec3 Tk=pow(max(T,vec3(1.e-5)),vec3(k));
  vec3 dT=vec3(1.)-T;
  vec3 sIn=mix(vec3(k),(vec3(1.)-Tk)/max(dT,vec3(1.e-5)),step(vec3(1.e-4),dT));
  return c*Tk+inscatter*sIn;
}
`;

/** True when a material (or uniforms object) already carries the aerial uniforms. */
export function hasAerialUniforms(uniforms) {
  return !!(uniforms && uniforms.saltAerialLUT && uniforms.saltAerialInfo && uniforms.saltAerialSun);
}
