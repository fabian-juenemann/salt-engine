import * as T from 'three';
import {random,clamp,lerp} from '../engine/math.js';

// Three elevations of one conifer. Draw the branches in layers from the
// shaded inner whorls to the drooping, irregular fans at the silhouette.
// Coverage, pigment and exposed upper surfaces survive mip filtering.
function forestAtlas(low){
  const n=low?86:144,h=2*n,w=3*n,data=new Uint8Array(w*h*4);
  const rnd=random(771);
  for(let sheet=0;sheet<3;sheet++){
    function line(x,y,end,height,radius,tint,top,wood=0){
      const dx=end-x,dy=height-y,count=Math.max(1,Math.ceil(Math.hypot(dx,dy)*1.13));
      for(let j=0;j<=count;j++){
        const s=j/count,r=Math.max(.56,radius*(1.-s*.58));
        const X=x+dx*s,Y=y+dy*s;
        for(let l=Math.floor(Y-r);l<=Y+r;l++)for(let k=Math.floor(X-r);k<=X+r;k++){
          if(k<1||l<0||k>=n-1||l>=h-1||(k-X)**2+(l-Y)**2>r*r)continue;
          const i=4*((l*w)+k+sheet*n);
          data[i]=255*clamp(tint);data[i+1]=255*clamp(top);data[i+2]=255*wood;data[i+3]=255
        }
      }
    }
    const skew=.037*(rnd()-.5);
    function branch(f,dir,pale){
      const x=n*(.5+skew*f),y=h*f;
      const span=n*.49*(1.-f)**.71*(.56+.51*rnd())*dir*(pale?.79:1);
      const bend=(.042+.144*rnd())*h*(1-f);
      const slope=n*(rnd()-.47)*.087;
      const level=(pale?.55:.32)+.33*f+.13*rnd();
      const depth=Math.floor(3+Math.abs(span)*.29);
      let prevX=x,prevY=y;
      for(let j=1;j<=depth;j++){
        const t=j/depth,X=x+span*t,Y=y-bend*t*(1.71-.93*t)+slope*t;
        line(prevX,prevY,X,Y,1.52,level*.63,.43);
        prevX=X;prevY=Y;
        const length=(1.-t*.79)*(.032+.053*rnd())*h*(.21+.79*(1-f));
        for(let a=0;a<3;a++){
          const side=(.34+.5*rnd())*length;
          const ex=X+side*dir,ey=Y-length*(a===2?-.25:.51+rnd()*.54);
          line(X,Y,ex,ey,(.005+(.017-.012*t)*(1-f))*n,level*(.65+.21*rnd()),a===2?.94:.05);
          for(let k=0;k<4;k++){
            const along=.13+k*.212;
            const tx=lerp(X,ex,along),ty=lerp(Y,ey,along);
            const reach=(.004+.028*rnd())*n*(1.-f*.56);
            line(tx,ty,tx+reach*dir,ty+reach*(k%2?1.32:-1.8),.0062*n,level*(.87+.28*rnd()),k%2?.91:.085)
          }
        }
      }
    }
    line(n*.5,-3,n*(.5+skew*.44),h*.44,n*.026,.49,.01,1);
    line(n*(.5+skew*.44),h*.44,n*(.5+skew),h-6,n*.012,.57,.02,1);
    for(let i=0;i<55;i++){
      const f=.203+.761*(i+rnd()*.81)/55;
      if(rnd()<.086)continue;
      branch(f,i%2?1:-1,i%4===0||i%5===1)
    }
    line(n*(.5+skew),h*.943,n*(.5+skew),h-2,n*.012,.96,.93)
  }
  const map=new T.DataTexture(data,w,h,T.RGBAFormat);
  map.name='Nadelbüschel';
  map.generateMipmaps=true;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  return map
}

// Taper the silhouette to reduce alpha-tested fragments. Each crown section
// bends in two axes. The geometry is fixed in world space even during orbit.
export function spruce(painter,coarse){
  const b=painter();
  const tiers=coarse?[[0,.062],[.18,.49],[.61,.39],[1,.09]]:
    [[0,.057],[.11,.42],[.25,.5],[.47,.454],[.7,.32],[.861,.21],[1,.071]];
  const panels=coarse?2:3;
  for(let sheet=0;sheet<panels;sheet++){
    const a=sheet*Math.PI/panels,c=Math.cos(a),s=Math.sin(a);
    for(const [index,[t,r]] of tiers.entries()){
      for(let u=-1;u<=1;u++){
        const side=u*r*.344,bend=(1.-Math.abs(u))*.027*Math.sin(t*7.+sheet);
        const x=side*c-s*bend+.014*t,z=side*s+c*bend;
        const k=b.add(x,-.036+1.052*t,z,0x3e614e,(sheet+.5+u*r*.996)/3,t,.73+.37*t);
        if(u>-1&&index)b.quad(k-4,k-3,k,k-1)
      }
    }
  }
  return b.build()
}

export function spruceLight(stage,light,weather,low){
  const map=stage.own(forestAtlas(low));
  return light.surface({name:'Nadelwald',vertexColors:true,side:T.DoubleSide,
    roughness:.96,wet:false,shadow:false,reflection:.018,filter:null,
    map,alphaTest:.32,uniforms:weather.uniforms,fragmentHeader:'uniform float saltCover;',
    world:`
      vec2 origin=instanceMatrix[3].xz;
      float wave=sin(saltTime*1.22+dot(origin,vec2(.45,.89)));
      worldPos.xz+=saltWind.xz*(uv.y*uv.y)*(.079+.056*wave);
      vec2 radial=worldPos.xz-origin;
      worldNormal=normalize(vec3(radial.x,.094+.146*uv.y,radial.y));
    `,
    coat:`
      vec3 twig=texel.rgb/max(.09,texel.a);
      vec3 wood=vec3(.087,.054,.03);
      base=mix(vTint*(.21+1.12*twig.r),wood,twig.b);
      float powder=smoothstep(.15,.83,saltCover*(.37+.74*twig.g)-.19*(1.-twig.r));
      base=mix(base,vec3(.53,.61,.66),powder);
      N=normalize(vec3(N.x,abs(N.y),N.z));
    `,
    shade:`
      vec3 canopyNormal=normalize(vNorm);
      float sideLight=sat(dot(canopyNormal,saltSun));
      float translucent=.011+.043*twig.g*pow5(sat(dot(-V,saltSun)));
      color=base*(ambient*(.5+.37*vUV.y)+saltEnergy*(translucent+.16*sideLight));
    `})
}
