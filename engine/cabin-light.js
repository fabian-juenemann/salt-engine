// Interior bounce in metres. +Z points forward. The same soft aperture and
// finite-area panel model serve the road, aircraft and open-wheel materials.
// All functions work in linear light and use already available pose data.
export const cabinLightGLSL=`
// Illuminance falloff from a forward-facing (-Z) rectangular emissive panel.
// The receiver can lie on the panel plane. Never normalize a zero vector.
float saltPanelLight(vec3 p,vec3 n,vec3 center,vec2 radius){
  vec3 d=center-p;
  d.xy-=clamp(d.xy,-radius,radius);
  float r2=dot(d,d);
  float incidence=max(dot(d,n),0.)*inversesqrt(r2+.0009);
  return (.16+.84*incidence)*smoothstep(-.012,.025,d.z)/(1.+r2*32.);
}
// Interior opening projected along a moving light. Fade to a diffuse fill
// at low angles, without a division by the sign-changing incidence cosine.
float saltCabinWindow(vec3 p,vec3 sun,vec3 roof,vec2 pane){
  float t=max(0.,roof.y-p.y)/max(.06,sun.y);
  vec2 hit=abs(p.xz+sun.xz*t);
  float front=smoothstep(pane.y-.064,pane.y+.064,hit.y);
  float side=smoothstep(pane.x-.046,pane.x+.046,hit.x);
  float pillar=(1.-smoothstep(.028,.098,abs(hit.x*roof.z-hit.y*roof.x)))*front*side;
  return max(front,side)*(1.-.84*pillar)*smoothstep(-.02,.09,sun.y);
}
`;

// Shading hook for buildCockpit. Keep emissive glyphs, mirrors and the
// external bonnet separate. The dashboard can move relative to the body.
export const roadLightGLSL=`
{
  if(kind==14||kind==25||kind==26){
    float bezel=smoothstep(.35,.50,max(abs(tile.x-.5),abs(tile.y-.5)));
    color+=mix(saltHorizon,saltZenith,sat(R.y))*(.006+.026*edge)*day*(.35+.65*bezel);
  }else if(kind<=5||kind==7||kind==8||kind==10||kind==12||kind==17||kind==18||kind==19){
    vec3 loc=vehicleP;
    vec3 ls=saltSun*mat3(cabinPose);
    vec3 ln=N*mat3(cabinPose);
    bool gloss=kind==3||kind==4||kind==5||kind==17;
    float glass=saltCabinWindow(loc,ls,vec3(.69,1.30,.40),vec2(.616,.411));
    vec3 gauge=loc-vec3(.35,.857,.565);
    vec3 dome=gauge*vec3(3.9,6.6,4.7);
    float brow=1.-smoothstep(.12,1.32,dot(dome,dome));
    float anchor=(1.-.37*brow*(1.-sat(ln.y)))*(.69+.31*smoothstep(.53,.87,loc.y));
    float aperture=glass*(1.-.7*brow*(1.-sat(ln.y)))*(kind==12?0.:1.);
    float spill=saltPanelLight(loc,ln,vec3(.35,.808,.545),vec2(.18,.064));
    float dash=saltPanelLight(loc,ln,vec3(-.036,.811,.491),vec2(.12,.059));
    float sunVis=day*(1.-tunnel)*(1.-wet*.51)*aperture;
    vec3 hue=mix(vec3(1.09,.84,.62),vec3(1.04,.98,.90),smoothstep(.08,.74,saltSun.y));
    vec3 skyFill=mix(saltHorizon,saltZenith,sat(N.y*.7+.3));
    color*=mix(.67,1.,anchor)*mix(.86,1.04,aperture);
    color+=base*skyFill*(.018+.056*aperture)*upper*day*ao;
    vec3 h=saltSun+V;
    float nh=sat(dot(N,h)*inversesqrt(max(dot(h,h),.00001)));
    float nh4=sq(sq(nh)),spec=gloss?sq(sq(nh4))*.18:nh4*.013;
    color+=hue*saltEnergy*sunVis*ao*(base*(.24*sat(dot(N,saltSun)+.07))+spec);
    float occ=sat(sq(nv+ao)-1.+ao);
    vec3 glow=mix(vec3(.33,.56,.77),trimLight,.32);
    color+=(glow*dash+mix(trimLight,vec3(.8,.87,1.),.58)*spill)
         *(.18+.82*dark)*(base*.43+vec3(gloss?.095:.017)*occ)*ao;
    color+=roadLight*aperture*(.012+.036*dark)*(base*.53+edge*.32);
    if(gloss)color+=skyFill*(.02+.1*edge)*occ*day*aperture;
    if(kind==1||kind==2||kind==12)
      color+=skyFill*sq(1.-nv)*(.006+.033*aperture)*day*ao;
  }
}
`;

// Lighting.surface shade hook, after direct light but before aerial perspective.
// Only active for the pilot's camera. Mask by cockpit volume before doing any
// panel work so wing, gear and fuselage paint keep the original response.
export const deckLightGLSL=`
if(saltInCabin>.5){
  vec3 lp=(localPlane*vec4(P,1.)).xyz;
  if(abs(lp.x)<.626&&lp.z>-.7&&lp.z<1.17&&lp.y>-.36&&lp.y<.72){
    vec3 ln=mat3(localPlane)*N;
    float wing=clamp(lp.x/.57,-1.,1.);
    float hoodY=.412-.058*wing*wing*wing*wing;
    float t=max(0.,hoodY-lp.y)/max(.065,localSun.y);
    vec2 h=lp.xz+t*localSun.xz;
    float lip=.805+.065*min(1.,h.x*h.x*3.08);
    float hood=smoothstep(lip-.034,lip+.034,h.y)*(1.-smoothstep(1.14,1.22,h.y))
              *(1.-smoothstep(.535,.60,abs(h.x)))*(1.-smoothstep(hoodY-.025,hoodY,lp.y));
    float windowLight=saltCabinWindow(lp,localSun,vec3(.55,.71,.67),vec2(.49,.53));
    float openLight=windowLight*(1.-hood);
    float indirectVis=.66+.24*smoothstep(.02,.47,lp.y)+.10*openLight;
    vec3 diffuse=max(color-emit-direct,vec3(0.));
    vec3 lit=diffuse*indirectVis+direct*(.06+.94*openLight)+emit;
    float a=saltPanelLight(lp,ln,vec3(.264,.241,.925),vec2(.151,.094));
    float b=saltPanelLight(lp,ln,vec3(-.198,.241,.925),vec2(.151,.094));
    vec3 spill=a*mix(deckDisplay,vec3(.36,.72,1.),.42)+b*mix(deckDisplay,vec3(.24,.84,.66),.48);
    float grazing=(1.-nv)*(1.-nv);
    float sunE=clamp(dot(saltEnergy,vec3(.05,.17,.018)),.0,1.3);
    lit+=spill*((.68-.45*metal)*base+.019+.092*grazing+.042*metal)*(.98-.4*min(sunE,1.))*ao;
    lit+=base*vec3(1.,.80,.60)*sunE*(.042+.085*openLight)*(.56-.44*ln.y)*ao;
    lit+=vec3(.70,.82,.96)*(.004+.024*openLight)*grazing*sunE*ao;
    color=mix(color,lit,1.-smoothstep(.57,.626,abs(lp.x)));
  }
}
`;

// Single sample display. A shallow hood masks direct sunlight above the glass.
// Limit the shoulder to the very bright part of a numeral or reflection.
export const displayLightGLSL=`
{
  float border=min(min(tile.x,tile.y),min(1.-tile.x,1.-tile.y));
  float bevel=1.-smoothstep(.002,.044,border);
  float lit=cabinSun.w*smoothstep(-.06,.28,dot(vec3(0.,.126,-.992),cabinSun.xyz));
  float visor=1.-smoothstep(.49,.97,tile.y+.39*cabinSun.y);
  float luma=dot(c,vec3(.2126,.7152,.0722));
  float lineAt=tile.y-.069*tile.x+.24*cabinSun.x;
  vec3 reflection=vec3(.59,.78,1.)*(.018+.024*smoothstep(.36,.78,lineAt))*(.35+.65*cabinSun.w);
  c*=mix(1.,1.09,cabinSun.w)*(1.-.17*bevel);
  c+=(reflection+vec3(.059,.047,.034)*lit*visor)*(1.-smoothstep(.12,.78,luma));
  c+=mix(accent,vec3(.33,.63,1.),.4)*(.025*bevel);
  vec3 excess=max(c-.88,0.);
  c=min(c,.88)+.12*excess/(.12+excess);
}
`;


// Analytic projection of the overhead rail onto the open tub, plus the
// steering wheel display. No offscreen shadow map. Frame axes are orthogonal
// but scaled independently for wheelbase/track. Preserve the digits and LEDs.
export const racingLightGLSL=`
if(saltRaceInside>.5 && dist<2.){
  mat3 axes=mat3(saltRaceFrame);
  vec3 inv=1./max(vec3(dot(axes[0],axes[0]),dot(axes[1],axes[1]),dot(axes[2],axes[2])),vec3(.0001));
  vec3 p=((P-saltRaceFrame[3].xyz)*axes)*inv;
  if(abs(p.x)<.36 && p.y>.36 && p.y<1.17 && p.z>-.34 && p.z<.78){
    float width=clamp(.278-max(p.z-.26,0.)*.45,.095,.278);
    float rim=mix(.736,.704,sat((p.z+.15)/.85));
    float low=max(0.,rim-p.y);
    float tub=1.-smoothstep(width-.026,width+.022,abs(p.x));
    float mask=max(tub,smoothstep(rim-.02,rim+.04,p.y)*(1.-smoothstep(.25,.32,abs(p.x))));
    mask*=smoothstep(-.31,-.22,p.z)*(1.-smoothstep(.65,.74,p.z));
    vec3 n=normalize(N*axes),s=(saltSun*axes)*inv;
    float t=(1.118-p.y)/max(s.y,.055);
    vec2 hit=p.xz+t*s.xz;
    vec2 e=(hit+vec2(0.,.09))*vec2(3.9683,1.3793);
    float rail=abs(dot(e,e)-1.)/max(.2,2.*length(e*vec2(3.9683,1.3793)));
    float railShadow=(1.-smoothstep(.013,.034+max(t,0.)*.012,rail))*smoothstep(-.16,-.09,hit.y)
               *smoothstep(.04,.08,t)*smoothstep(.04,.14,s.y);
    float wall=(1.-smoothstep(0.,.14,width-abs(p.x)))*smoothstep(0.,.06,low);
    float cavity=min(.62,low*1.65+wall*.23);
    vec3 body=lightBody-direct*(lit*ao*.84*railShadow);
    vec3 panel=mix(vec3(.33,.74,1.),vec3(1.,.51,.19),smoothstep(.015,.13,p.x));
    float spill=saltPanelLight(p,n,vec3(0.,.840,.418),vec2(.101,.044));
    body=max(body,vec3(0.))*(1.-cavity)+panel*(base*(1.-.82*metal)+.025)*spill*(.45-.29*lit);
    color=mix(lightBody,body,mask)+emit;
  }
}
`;
