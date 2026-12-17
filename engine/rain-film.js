// Wet glass and painted-surface rain film extension for Salt Lighting.surface.
// Pure ALU droplets, stick-slip gravity streaks, cleared wakes, and horizontal ripples.

export const rainFilmGLSL = `
vec3 saltRfHash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yxz+33.33);
  return fract((q.xxy+q.yzz)*q.zyx);
}
void saltRfLayer(vec2 p,float time,float speed,float rain,float wet,float slope,float fine,out vec2 grad,out float mask,out float wake){
  grad=vec2(0.);
  mask=0.;
  wake=0.;
  float sMag=abs(slope);
  if(rain>.005&&sMag>.02){
    float vs=slope<0.?-1.:1.;
    float py=p.y*vs;
    vec2 uv=vec2(p.x,py*.24);
    float col=floor(uv.x);
    vec3 ch=saltRfHash(vec2(col,13.7));
    uv.y+=ch.x*2.5;
    vec2 id=floor(uv);
    vec2 f=fract(uv)-.5;
    vec3 h=saltRfHash(id+vec2(3.1,7.3));
    float act=smoothstep(1.-rain,1.02-rain*.65,h.z);
    if(act>.005){
      float rate=speed*(.45+.55*ch.y)*(.35+.65*sMag);
      float cyc=fract(time*rate*.24+h.y);
      // Monotonic stick-slip descent; min derivative stays strictly positive.
      float s=cyc+.07*sin(cyc*6.283185)+.04*sin(cyc*12.56637);
      float dropY=.42-.84*s;
      float life=smoothstep(0.,.14,cyc)*(1.-smoothstep(.82,1.,cyc))*act;
      float wig=(sin(py*1.45+ch.x*19.3)*.65+sin(py*3.1+ch.y*11.7)*.35)*.22;
      float dx=f.x-((h.x-.5)*.18+wig);
      float dy=(f.y-dropY)/.24;
      float rad=(.105+.045*h.x)*(.65+.35*life);
      vec2 sg=vec2(0.);
      vec2 q=vec2(dx,dy)/max(rad,1e-4);
      q.y*=.76-.16*clamp(q.y,-1.,1.);
      float r2=dot(q,q);
      if(r2<1.){
        float c=1.-r2;
        sg-=q*(c*1.35*sMag*life);
        mask=max(mask,c*life);
      }
      float behind=f.y-dropY;
      float wFade=smoothstep(0.,.04,behind)*(1.-smoothstep(.04,.56,behind))*(1.-smoothstep(.41,.5,f.y))*life*sMag;
      if(wFade>.005){
        float ax=abs(dx);
        float wBand=1.-smoothstep(rad*.45,rad*1.15,ax);
        wake=max(wake,wBand*wFade);
        float rim=(1.-smoothstep(rad*.35,rad*1.15,ax))*wFade;
        sg.x-=sign(dx)*rim*(1.-wBand)*.18;
        float ty=(fract(py*1.75+h.x*7.)-.5)/1.75;
        vec2 tq=vec2(dx,ty)/max(.052*(.55+.45*wFade),1e-4);
        float tr2=dot(tq,tq);
        if(tr2<1.){
          float tc=1.-tr2;
          sg-=tq*(tc*.85*wFade);
          mask=max(mask,tc*wFade*.85);
        }
      }
      grad+=vec2(sg.x,sg.y*vs);
    }
  }
  if(wet>.005&&fine>.005){
    vec2 bp=p*2.35;
    vec2 bf=fract(bp)-.5;
    vec3 bh=saltRfHash(floor(bp)+vec2(19.1,41.7));
    float bact=smoothstep(1.-wet*.95,1.05-wet*.55,bh.z)*(1.-wake*.88)*fine;
    if(bact>.005){
      float br=(.09+.14*fract(bh.x*11.3+bh.y*17.1))*(.88+.12*sin(time*.35+bh.x*6.283185)*rain);
      vec2 bq=(bf-(bh.xy-.5)*.42)/max(br,1e-4);
      bq.y*=1.-.16*slope*clamp(bq.y,-1.,1.);
      float br2=dot(bq,bq);
      if(br2<1.){
        float bc=1.-br2;
        grad-=bq*(bc*.92*bact);
        mask=max(mask,bc*bact);
      }
    }
  }
}
void saltRfTop(vec2 p,float time,float speed,float rain,float wet,float fine,out vec2 grad,out float mask){
  grad=vec2(0.);
  mask=0.;
  if(rain>.005){
    vec2 rp=p*.85;
    vec2 f=fract(rp)-.5;
    vec3 h=saltRfHash(floor(rp)+vec2(53.7,29.3));
    float act=smoothstep(1.-rain,1.05-rain*.5,h.y);
    if(act>.005){
      float cyc=fract(time*speed*(.7+.5*h.z)+h.x);
      vec2 d=f-(h.xy-.5)*.24;
      float dist=length(d);
      float ringR=cyc*.36;
      float w=max(1.-abs(dist-ringR)*9.5,0.);
      w=w*w*(3.-2.*w);
      float life=(1.-cyc)*(1.-cyc)*smoothstep(0.,.08,cyc)*act;
      if(w*life>.005){
        grad+=(d/max(dist,1e-4))*(cos((dist-ringR)*26.)*w*life*.34);
        mask=max(mask,w*life*.5);
      }
    }
  }
  if(wet>.005&&fine>.005){
    vec2 bp=p*2.2;
    vec2 bf=fract(bp)-.5;
    vec3 bh=saltRfHash(floor(bp)+vec2(71.3,17.9));
    float bact=smoothstep(1.-wet*.92,1.06-wet*.5,bh.z)*fine;
    if(bact>.005){
      float br=.09+.14*fract(bh.x*11.3+bh.y*17.1);
      vec2 bq=(bf-(bh.xy-.5)*.42)/max(br,1e-4);
      float br2=dot(bq,bq);
      if(br2<1.){
        float bc=1.-br2;
        grad-=bq*(bc*.85*bact);
        mask=max(mask,bc*bact);
      }
    }
  }
}
`;

const rainUniformDecl = 'uniform float saltRfScale,saltRfStrength,saltRfSpeed,saltRfCut;\n';

function buildCoatHook(useUv) {
  const deriv = useUv
    ? 'vec3 saltRfDpx=dFdx(P),saltRfDpy=dFdy(P);vec2 saltRfDux=dFdx(uv0),saltRfDuy=dFdy(uv0);'
    : 'vec3 saltRfFw3=fwidth(P);';
  const fwExpr = useUv
    ? 'length(abs(saltRfDux)+abs(saltRfDuy))*saltRfS'
    : 'length(saltRfFw3)*saltRfS';
  const body = useUv
    ? `vec3 saltRfR1=cross(saltRfDpy,N),saltRfR2=cross(N,saltRfDpx);
      float saltRfSgn=dot(saltRfDpx,saltRfR1)<0.?-1.:1.;
      vec3 saltRfT=(saltRfR1*saltRfDux.x+saltRfR2*saltRfDuy.x)*saltRfSgn;
      vec3 saltRfB=(saltRfR1*saltRfDux.y+saltRfR2*saltRfDuy.y)*saltRfSgn;
      float saltRfT2=dot(saltRfT,saltRfT),saltRfB2=dot(saltRfB,saltRfB);
      if(saltRfT2>1e-12&&saltRfB2>1e-12){
        saltRfT*=inversesqrt(saltRfT2);
        saltRfB*=inversesqrt(saltRfB2);
        float saltRfSlope=sqrt(max(1.-N.y*N.y,0.))*smoothstep(.08,.35,abs(saltRfB.y))*(saltRfB.y<0.?-1.:1.);
        float saltRfTopW=smoothstep(.45,.82,N.y);
        vec2 saltRfUv=uv0*saltRfS,saltRfG2=vec2(0.);
        if(saltRfTopW<.99){
          vec2 saltRfG1;float saltRfM1,saltRfW1;
          saltRfLayer(saltRfUv,saltTime,saltRfSpeed,saltRfHit,saltRfFilm,saltRfSlope,saltRfFine,saltRfG1,saltRfM1,saltRfW1);
          float saltRfSw=1.-saltRfTopW;
          saltRfG2+=saltRfG1*saltRfSw;saltRfMask+=saltRfM1*saltRfSw;saltRfWake+=saltRfW1*saltRfSw;
        }
        if(saltRfTopW>.01){
          vec2 saltRfGt;float saltRfMt;
          saltRfTop(saltRfUv,saltTime,saltRfSpeed,saltRfHit,saltRfFilm,saltRfFine,saltRfGt,saltRfMt);
          saltRfG2+=saltRfGt*saltRfTopW;saltRfMask+=saltRfMt*saltRfTopW;
        }
        N=normalize(N-(saltRfT*saltRfG2.x+saltRfB*saltRfG2.y)*(saltRfStrength*saltRfDet));
      }`
    : `float saltRfSlope=sqrt(max(1.-N.y*N.y,0.));
      vec3 saltRfW=max(abs(N)-.32,0.);
      saltRfW*=saltRfW;
      saltRfW/=saltRfW.x+saltRfW.y+saltRfW.z+1e-6;
      vec3 saltRfG=vec3(0.);
      vec2 saltRfP2;float saltRfM,saltRfWk;
      if(saltRfW.z>.02){
        saltRfLayer(P.xy*saltRfS,saltTime,saltRfSpeed,saltRfHit,saltRfFilm,saltRfSlope,saltRfFine,saltRfP2,saltRfM,saltRfWk);
        saltRfG.xy+=saltRfP2*saltRfW.z;saltRfMask+=saltRfM*saltRfW.z;saltRfWake+=saltRfWk*saltRfW.z;
      }
      if(saltRfW.x>.02){
        saltRfLayer(P.zy*saltRfS,saltTime,saltRfSpeed,saltRfHit,saltRfFilm,saltRfSlope,saltRfFine,saltRfP2,saltRfM,saltRfWk);
        saltRfG.zy+=saltRfP2*saltRfW.x;saltRfMask+=saltRfM*saltRfW.x;saltRfWake+=saltRfWk*saltRfW.x;
      }
      if(saltRfW.y>.02&&N.y>0.){
        saltRfTop(P.xz*saltRfS,saltTime,saltRfSpeed,saltRfHit,saltRfFilm,saltRfFine,saltRfP2,saltRfM);
        saltRfG.xz+=saltRfP2*saltRfW.y;saltRfMask+=saltRfM*saltRfW.y;
      }
      saltRfG-=N*dot(saltRfG,N);
      N=normalize(N-saltRfG*(saltRfStrength*saltRfDet));`;

  return `{
  float saltRfRain=clamp(saltRain,0.,1.);
  float saltRfWet=clamp(max(saltWet,saltRfRain),0.,1.);
  ${deriv}
  if(saltRfWet>.005){
    float saltRfUp=smoothstep(-.3,.12,N.y);
    float saltRfFilm=saltRfWet*mix(.35,1.,saltRfUp);
    float saltRfR0=rough;
    base*=1.-saltRfFilm*(1.-metal)*smoothstep(.12,.65,saltRfR0)*.26;
    float saltRfBaseR=mix(saltRfR0,min(saltRfR0,.09),saltRfFilm*.85);
    float saltRfS=saltRfScale*10.;
    float saltRfFw=${fwExpr};
    float saltRfDet=1.-smoothstep(saltRfCut*.25,saltRfCut,saltRfFw);
    float saltRfMask=0.,saltRfWake=0.;
    if(saltRfDet>.001){
      float saltRfFine=1.-smoothstep(saltRfCut*.12,saltRfCut*.45,saltRfFw);
      float saltRfHit=saltRfRain*saltRfUp;
      ${body}
    }
    float saltRfClear=clamp(saltRfMask+saltRfWake*.85,0.,1.);
    float saltRfMist=saltRfFilm*(1.-saltRfClear)*(1.-smoothstep(.03,.14,saltRfR0))*saltRfDet;
    rough=mix(saltRfBaseR+saltRfMist*.055,min(saltRfBaseR,.025),saltRfClear);
  }
}`;
}

const rainWorldHook = buildCoatHook(false);
const rainUvHook = buildCoatHook(true);

const isUniform = v => Boolean(v && typeof v === 'object' && 'value' in v);

function floatUniform(v, fallback, min, max) {
  if (v == null) return { value: fallback };
  if (isUniform(v)) return v;
  const n = Number(v);
  return { value: Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback };
}

// Wrap Salt Lighting.surface / glass options with a wet rain-film coat extension.
export function rainFilm(surface = {}, options = {}) {
  const surf = surface || {};
  if (surf.coat?.includes('saltRfLayer')) throw new TypeError('Rain film is already active');
  const cfg = options || {};
  const useUv = Boolean(cfg.uv || cfg.space === 'uv' || cfg.mode === 'uv');
  const { fragmentHeader: optHeader = '', coat: optCoat = '', uniforms: optUniforms, ...rest } = surf;

  const uniforms = { ...(optUniforms || {}) };
  if (cfg.time != null) uniforms.saltTime = floatUniform(cfg.time, 0, -1e9, 1e9);
  if (cfg.rain != null) uniforms.saltRain = floatUniform(cfg.rain, 0, 0, 1);
  const wetOpt = cfg.wet ?? cfg.wetness;
  if (wetOpt != null) uniforms.saltWet = floatUniform(wetOpt, 0, 0, 1);

  uniforms.saltRfScale = floatUniform(cfg.scale, 1, 0.05, 50);
  uniforms.saltRfStrength = floatUniform(cfg.strength, 1, 0, 3);
  uniforms.saltRfSpeed = floatUniform(cfg.speed, 1, 0, 10);
  uniforms.saltRfCut = floatUniform(cfg.cutoff, 0.28, 0.02, 2);

  const prefix =
    (optHeader.includes('saltRfLayer') ? '' : rainFilmGLSL) +
    (optHeader.includes('saltRfScale') ? '' : rainUniformDecl);
  const fragmentHeader = prefix + '\n' + optHeader;
  const hook = useUv ? rainUvHook : rainWorldHook;
  const coat = optCoat ? `${optCoat}\n${hook}` : hook;

  return { ...rest, fragmentHeader, coat, uniforms };
}
