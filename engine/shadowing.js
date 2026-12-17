// Shared contact-hardening filter for sunlit surfaces and the portrait studio.
export const contactFilter=`
  uniform sampler2D saltBlocker;
  uniform vec2 saltPenumbra;
  vec2 blockerGap(vec3 q,vec2 g,vec2 delta){
    vec2 p=(floor(q.xy/saltShadowStep+delta)+.5)*saltShadowStep;
    float z=dot(textureLod(saltBlocker,p,0.).rg,vec2(255./256.,1./256.));
    float diff=q.z+dot(p-q.xy,g)-z;
    float hit=step(.00002,diff);
    return vec2(diff*hit,hit);
  }
  float penumbraFilter(vec3 q,vec2 g){
    // Nine taps in two rings estimate the receiver to blocker separation.
    vec2 gap=blockerGap(q,g,vec2(0.));
    vec2 m=saltPenumbra.yy*.29;
    gap+=blockerGap(q,g,vec2(m.x,0.))+blockerGap(q,g,vec2(-m.x,0.));
    gap+=blockerGap(q,g,vec2(0.,m.x))+blockerGap(q,g,vec2(0.,-m.x));
    m*=1.98;
    gap+=blockerGap(q,g,m)+blockerGap(q,g,-m);
    m.x=-m.x;
    gap+=blockerGap(q,g,m)+blockerGap(q,g,-m);
    float lit=1.;
    if(gap.y>.5){
      float radius=clamp(.65+saltPenumbra.x*gap.x/gap.y,.65,saltPenumbra.y);
      if(gap.y>=9.&&radius<2.)lit=0.;
      else{
        const vec2 taps[16]=vec2[16](
          vec2(.084,.16),vec2(-.298,-.026),vec2(.284,-.278),vec2(-.021,.469),
          vec2(-.334,-.405),vec2(.581,.069),vec2(-.498,.391),vec2(.096,-.68),
          vec2(.404,.607),vec2(-.747,-.193),vec2(.72,-.366),vec2(-.297,.796),
          vec2(-.326,-.822),vec2(.81,.432),vec2(-.93,.19),vec2(.573,-.8));
        lit=0.;
        vec2 o;
        #pragma unroll_loop_start
        for ( int i = 0; i < 16; i ++ ) {
          o=taps[ i ]*radius*saltShadowStep;
          lit+=textureLod(saltDepth,q+vec3(o,dot(o,g)),0.);
        }
        #pragma unroll_loop_end
        lit*=.0625;
      }
    }
    return lit;
  }
`;
