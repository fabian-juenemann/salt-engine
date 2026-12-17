// Crossover in metres, +Z forward and +X to the driver's left. The static
// coachwork uses the same dimensions as Vehicle, including its four pivots.
import {
  Color,Euler,Group,Mesh,Quaternion,ShaderMaterial,Vector2,Vector4
} from 'three';
import {WheelSkin,wheelRigGLSL} from '../engine/vehicle-rig.js';
import {coachGLSL} from '../engine/packed-shell.js';
import {TerrainHorizon,RollingGround,VehicleProjection,terrainHorizonGLSL} from '../engine/vehicle-ground.js';
import {Dents} from 'saltkit-webgl/dents';
import {RearView} from 'saltkit-webgl/rear-view';
import {buildCockpit} from './quay-cockpit.js';
import {buildWindscreen} from './quay-windscreen.js';
import {buildQuayCoachwork,plateHeader} from './quay-cars.js';
import {coatBeads,coatFilmGLSL,reflectedBankGLSL} from '../engine/vehicle-coat.js';

const cg=.57,track=.779,axle=1.344,radius=.367;
const clamp=t=>Math.max(0,Math.min(1,t));
const four=make=>Array.from({length:4},make);
const U=value=>({value});
const attributes=`
  uniform vec4 driveWeather,driveSignal;
  varying vec4 driveLocal,driveTrim,driveFilm;
  varying vec3 driveSight;
`;
const vertexHeader=attributes+coachGLSL+wheelRigGLSL+`
  attribute float dent;
  uniform mat4 driveWheel[4];
  uniform vec4 driveSpin[4],driveRoad[4];
  uniform vec3 driveFinish;
`;
const deform=`
  nor=saltCoachNormal(nor.xy);
  texcoord=vec2(color.a,coach.w/255.);
  tint=color.rgb*color.rgb;
  int carrier=int(coach.z)>>4;
  float k=mod(coach.z,16.);
  float night=driveWeather.z,brake=driveSignal.x;
  driveLocal=vec4(position,k);
  driveTrim=vec4(coach.xy/255.,0.,0.);
  driveFilm=vec4(driveSignal.w,driveWeather.y,dent,0.);
  driveSight=vec3(0.);
  if(carrier!=0){
    int i=(position.z<0.?2:0)+(position.x<0.?1:0);
    vec3 hub=vec3(sign(position.x)*.779,.367,sign(position.z)*1.344);
    vec3 q=position-hub;
    vec4 spin=driveSpin[i],road=driveRoad[i];
    if(carrier==3){
      bool rubber=coach.y<32.;
      saltWheelDeform(q,nor,tint,driveTrim.x,spin,road.z,hub.y,sign(position.x),rubber);
      if(rubber)driveTrim.w=1.;
    }else{
      // The brake carrier follows steering and suspension without spinning.
      tint=vec3(.32,.058,.024);
    }
    driveFilm.xy=road.xy;
    driveFilm.w=spin.w;
    pos=(driveWheel[i]*vec4(q,1.)).xyz;
    nor=mat3(driveWheel[i])*nor;
  }else if(k==1.){
    tint*=driveFinish;
  }else if(k==2.){
    driveSight=transpose(mat3(modelMatrix))*(cameraPosition-modelMatrix[3].xyz)-position;
  }else if(k==3.){
    driveTrim.z=1.04+5.23*night;
  }else if(k==4.){
    driveTrim.z=.62+2.55*night+2.3*brake;
  }else if(k==5.){
    driveTrim.z=.02+brake*13.8;
  }else if(k==6.){
    driveTrim.z=night*(position.z<0.?.14+.26*texcoord.y:.025);
  }else if(k==8.){
    driveTrim.z=.12+.14*night;
  }
`;
const detail=`
  float kind=driveLocal.w;
  vec3 local=driveLocal.xyz;
  rough=driveTrim.x;metal=driveTrim.y;
  bool paint=abs(kind-1.)<.1;
  bool windowGlass=abs(kind-2.)<.1;
  bool mirrorGlass=kind<.1&&metal>.90;
  bool tire=driveTrim.w>.5;
  float moisture=driveFilm.y;
  float damage=driveFilm.z;
  if(abs(kind-6.)<.1){
    // Crisp plate outlines without a font atlas, also at oblique angles.
    vec2 column=(vUV-vec2(.132,.5))*vec2(8.27,1.173);
    int slot=int(floor(column.x));
    float aa=clamp(fwidth(column.y)*.71,.003,.12);
    if(slot>=0&&slot<7&&slot!=2){
      const int glyphs[7]=int[7](10,11,0,2,6,3,8);
      vec2 pen=vec2((fract(column.x)-.5)*.674,column.y);
      float ink=1.-smoothstep(.045-aa,.045+aa,saltPlateDigit(glyphs[slot],pen));
      base*=1.-.94*ink*(1.-smoothstep(.08,.38,aa));
    }
    float disc=length((vUV-vec2(.416,.5))*vec2(4.5,1.));
    base*=mix(vec3(.29,.48,.41),vec3(1.),smoothstep(.119,.143,disc));
  }else if(abs(kind-7.)<.1){
    vec2 g=local.xy*vec2(33.,42.);
    float edge=1.-smoothstep(.25,.87,fwidth(g.y));
    g.x+=.5*mod(floor(g.y),2.);
    vec2 h=abs(fract(g)-.5);
    float slat=smoothstep(.32,.44,max(h.x,h.y*.92+h.x*.52));
    base*=mix(1.,.26+2.7*slat,edge);
  }else if(abs(kind-4.)<.1){
    float cell=vUV.x*32.;
    float diode=(.5+.5*cos(cell*6.283))*(1.-smoothstep(.21,.62,fwidth(cell)));
    base*=.84+.37*diode;
  }else if(abs(kind-8.)<.1&&local.z< -2.05&&driveSignal.y>.001){
    // Use the two short inboard lenses for reverse lights. Leave the
    // continuous full-width light guide red.
    base=mix(base,vec3(.64,.62,.56),driveSignal.y);
    emit+=vec3(2.42,2.34,2.11)*driveSignal.y;
  }
  emit+=base*driveTrim.z;
  if(tire){
    // Shoulder cuts and chevron channels turn with the tyre. Mip-like
    // attenuation keeps the pattern from strobing at road speed.
    float across=abs(local.x)-.779;
    float arc=vUV.x*54.+2.8*abs(across);
    float clear=(1.-smoothstep(.18,.67,fwidth(arc)))*(1.-driveFilm.w);
    float line=1.-smoothstep(.016,.11,abs(fract(arc)-.5));
    float tread=line*clear*smoothstep(.012,.065,abs(across));
    base*=1.-.67*tread;
    rough=mix(rough,.32,moisture*.86);
    base=mix(base,vec3(.118,.086,.051),driveFilm.x*.65);
    base*=1.-moisture*.31;
  }
`;
const coatHeader=coatFilmGLSL+`
  uniform sampler2D driveBeads;
  #ifdef DRIVE_BANKS
    ${reflectedBankGLSL}
    uniform sampler2D driveBanks;
    uniform vec4 driveBankShape,driveBankMotion;
    uniform vec3 driveBankOffset;
    uniform float driveCover;
  #endif
  #ifdef DRIVE_RIDGE
    uniform sampler2D driveRidge;
    ${terrainHorizonGLSL}
  #endif
  float driveHash(vec2 q){
    vec3 n=fract(q.xyx*vec3(.1031,.103,.0973));
    n+=dot(n,n.yzx+33.33);
    return fract((n.x+n.y)*n.z);
  }
  vec3 driveSky(vec3 p,vec3 r,float spread,vec3 baseSky){
    vec3 view=baseSky;
    #ifdef DRIVE_BANKS
      // Match CloudSky's curved projection. One filtered sample suffices
      // for a lacquer lobe. The actual bank texture stays shared.
      if(driveCover>.001&&r.y>.008){
        vec3 layer=saltReflectedBank(driveBanks,p+driveBankOffset,r,driveBankShape,driveBankMotion,spread,driveCover);
        float horizon=layer.x,body=layer.y,silver=layer.z;
        vec3 shade=mix(saltAir,saltGround,.32)*(.64+.37*silver);
        vec3 bright=shade+saltEnergy*(.045+.171*silver)*(1.-.52*body);
        bright=mix(bright,shade*.81,driveWeather.w*.66);
        float amount=smoothstep(.0,.12,driveCover)*smoothstep(.0,.058,r.y)*body;
        view=mix(view,mix(saltHorizon,bright,.20+.80*horizon),amount);
      }
    #endif
    #ifdef DRIVE_RIDGE
      view=saltTerrainHorizon(driveRidge,r,spread,view,saltGround,saltZenith,saltAir);
    #endif
    return view;
  }
`;
const varnish=`
  // Use object metres for the enamel, independent of how each patch is
  // tessellated. Keep derivatives outside material and distance branches.
  vec3 lx=dFdx(local),ly=dFdy(local);
  vec3 px=dFdx(P),py=dFdy(P);
  vec3 surface=N;
  vec4 drops=vec4(0.);
  if(paint||windowGlass||mirrorGlass){
    bool top,side;
    vec2 uv,x,y;
    saltFilmPlane(local,lx,ly,1.24,top,side,uv,x,y);
    float footprint=max(length(x),length(y));
    float nearPanel=1.-smoothstep(8.,18.,dist);
    float grime=driveFilm.x*(1.-smoothstep(.16,1.04,local.y));
    if(nearPanel>.001){
      vec2 bend=vec2(.045,-.052);
      vec2 seeded=(uv+bend*uv.yx*uv.yx)*2.65;
      vec4 cap=textureGrad(driveBeads,seeded,x*2.65,y*2.65);
      drops.z=(cap.a-.5)*nearPanel;
      if(paint&&grime>.001){
        float dust=textureGrad(driveBeads,uv*.27,x*.27,y*.27).a;
        grime*=clamp(.19+1.04*dust+.42*drops.z,0.,1.);
        base=mix(base,vec3(.143,.086,.049),grime*.72);
      }
      if(moisture>.002){
        float amount=moisture*nearPanel*(1.-smoothstep(.003,.012,footprint));
        vec2 slope=saltFilmSlope(cap,uv,bend);
        float bead=cap.b;
        #ifndef DRIVE_LEAN
          float air=clamp(driveSignal.z*.036,-1.,1.);
          float flow=driveWeather.w*(top?smoothstep(.05,.46,abs(air)):1.);
          if(flow>.001&&amount>.001){
            float yFlow=top?uv.y*sign(air):uv.y;
            float lane=(uv.x-(side&&!top?(uv.y-1.22)*air:0.))*14.1+.63;
            float seed=driveHash(vec2(floor(lane),5.));
            float phase=fract(yFlow*.97+driveWeather.x*(.082+.19*seed)+seed*9.3);
            float curve=yFlow*13.+seed*71.;
            float along=phase-.11;
            float drift=fract(lane)-.5+.26*(seed-.5)+.043*sin(curve)+.029*sin(2.42*curve);
            float band=.026+.014*seed;
            float aa=min(.083,.006+4.8*footprint);
            float trail=(1.-smoothstep(band-aa,band+aa,abs(drift)))*
                        smoothstep(-.006,.009,along)*(1.-smoothstep(.021,.19,along));
            vec2 bulb=vec2(drift,along*8.);
            float drop=1.-smoothstep(.06-aa,.078+aa,length(bulb));
            bead=max(bead,max(.62*trail,drop)*flow);
            if(top)bulb.y*=sign(air);
            slope+=flow*(bulb*drop*10.+vec2(clamp(drift*18.,-1.,1.)*.61*trail,0.));
          }
        #endif
        vec3 height=saltFilmLift(N,px,py,x,y,slope);
        surface=normalize(N+height*(.45*amount));
        N=normalize(N+height*(.053*amount));
        drops.xy=vec2(bead,clamp(slope.y-.81*slope.x,-1.,1.))*amount;
        base*=1.-.24*drops.x;
      }
    }
    if(paint){
      rough=clamp(rough+.035+.085*drops.z-.068*moisture+.34*grime,.14,.73);
      metal=clamp(metal+.084+.15*drops.z-.29*grime,.12,.66);
      base*=(1.-.112*moisture)*(1.+.147*drops.z);
    }else{
      rough=mix(rough,.072,moisture);
    }
    drops.w=grime;
  }
`;
const impacts=`
  float abrasion=0.;
  float cracks=0.;
  if(damage>.125&&(paint||windowGlass||mirrorGlass||kind>=3.)){
    vec3 width=abs(cross(lx,ly));
    bool side=width.x>width.z,roof=width.y>max(width.x,width.z)*1.59;
    vec2 uv=roof?local.xz:side?local.zy:local.xy;
    float aa=max(length(lx),length(ly));
    if(paint){
      // A scuffed primer fringe, then exposed metal along the deepest
      // folds. Position and the damage weight both belong to the skin.
      float angle=uv.y*51.+uv.x*3.1+.13*sin(uv.x*17.);
      float stripe=1.-smoothstep(.026,.093+aa*9.,abs(fract(angle)-.5));
      float streak=stripe*(1.-smoothstep(.003,.017,aa));
      vec2 scuff=uv*vec2(.17,1.1);
      float scabs=textureLod(driveBeads,scuff,log2(max(.01,aa*174.))).a;
      float scar=damage+.36*drops.z+.18*streak+.41*(scabs-.54);
      float cut=smoothstep(.57,.93,scar);
      abrasion=smoothstep(.18,.48,damage)*mix(.12*cut,.79*cut+.18*streak,smoothstep(.33,.75,scabs));
      vec3 chip=mix(vec3(.029,.022,.018),vec3(.137,.126,.112),smoothstep(.61,.97,scar)*(.42+.58*streak));
      base=mix(base,chip,abrasion);
      rough=mix(rough,.72-.24*streak,abrasion);
      metal=mix(metal,.41,abrasion);
    }else if(windowGlass||mirrorGlass||kind<=5.){
      // Cell boundaries fracture the glass only where the dent mask was
      // displaced. No extra texture, overlay plane or transparent draw.
      vec2 q=uv*vec2(26.,29.);
      q+=vec2(.25*sin(q.y*.91)+.12*sin(q.x*1.6),.24*sin(q.x*.68));
      vec2 cell=floor(q),p=fract(q);
      #ifdef DRIVE_LEAN
        vec2 cut=abs(fract(q+sin(q.yx*2.7)*.09)-.5);
        float edge=min(cut.x,cut.y);
      #else
        vec2 closest=vec2(5.);
        for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
          vec2 offset=vec2(float(i),float(j));
          vec2 v=cell+offset;
          vec2 r=offset+.12+.76*vec2(driveHash(v),driveHash(v+vec2(13.,8.)))-p;
          float d=dot(r,r);
          closest=vec2(min(closest.x,d),min(closest.y,max(closest.x,d)));
        }
        float edge=closest.y-closest.x;
      #endif
      float cutLine=(1.-smoothstep(.012,.051+aa*16.,edge))*(1.-smoothstep(.006,.026,aa));
      float frost=smoothstep(.15,.63,damage);
      cracks=frost*(.088+cutLine*(.49+.46*driveHash(cell+7.)));
      base=mix(base,vec3(.205,.278,.309),cracks);
      rough=mix(rough,.66,cracks);
      emit*=1.-frost*.86;
    }
  }
`;
const finish=`
  if(tire)color*=.27+.73*smoothstep(-.96,-.24,N.y);
  if(paint||windowGlass||mirrorGlass){
    float facing=sat(dot(surface,V));
    float nearPanel=1.-smoothstep(27.,51.,dist);
    float slope=min(.31,sqrt(variance));
    float spread=clamp(.004+.00039*dist+.25*slope+.006*(1.-moisture),.005,.117);
    vec3 ray=reflect(-V,surface);
    #ifdef DRIVE_LEAN
      vec3 overhead=reflection;
    #else
      vec3 overhead=driveSky(P,ray,spread,environmentColor(ray,spread));
    #endif
    if(windowGlass){
      // The driver can look across the pane to both seat rows without a
      // second interior or transparent sorting in the exterior camera.
      vec3 toward=normalize(driveSight);
      float silhouettes=max(max(seat(local,toward,vec3(.36,1.27,-.158)),seat(local,toward,vec3(-.36,1.27,-.158))),
                           max(seat(local,toward,vec3(.36,1.25,-1.07)),seat(local,toward,vec3(-.36,1.25,-1.07))));
      float edge=smoothstep(.01,.17,vUV.y)*(1.-smoothstep(.83,.99,vUV.y));
      float daylight=1.-driveWeather.z*.81;
      color=color*(.41+.56*edge)*(1.-.24*silhouettes)+
            vec3(.024,.043,.058)*daylight*edge*(1.-.64*silhouettes);
      if(local.z< -1.32&&abs(toward.x)<.72){
        float wire=abs(fract(vUV.y*19.)-.5);
        color+=vec3(.021,.009,.004)*(1.-smoothstep(.009,.044,wire))*
               (1.-smoothstep(.07,.53,fwidth(vUV.y)*19.));
      }
    }
    float strength=nearPanel*(1.-abrasion*.93)*(1.-cracks*.82)*(1.-drops.w*.88)*(1.-.52*damage);
    float f=mirrorGlass?.73:windowGlass?.174+.097*moisture:.067+.079*moisture;
    float fresnel=mix(f,.95,pow5(1.-facing));
    color=mix(color,overhead,strength*fresnel);
    float directSun=shadow*smoothstep(.008,.19,nl)*(1.-saltCloud*.58);
    float width=.0018+.0029*(1.-moisture)+.021*slope;
    float glint=width/(1.-min(1.,dot(ray,saltSun))+width);
    float sparkle=paint?max(0.,drops.z-.11):0.;
    color+=saltEnergy*strength*directSun*(glint*glint*1.67+sparkle*(.049+.63*glint));
    color*=1.-.11*drops.x-.47*max(-drops.y,0.);
    float edge=max(drops.y,0.);
    color+=vec3(.81,.939,1.)*(.76-.49*driveWeather.z)*(.016*drops.x+edge*(.17+.86*edge));
    color+=cracks*vec3(.14,.21,.23)*(.46+.54*saltDay);
  }
`;
function paintMaterial(lighting,sky,u,lean){
  const clouds=sky?.uniforms;
  const bank=!lean&&clouds?.bankField?.value&&clouds.bankShape&&clouds.bankMotion&&clouds.bankOffset;
  if(bank)Object.assign(u,{
    driveBanks:clouds.bankField,driveBankShape:clouds.bankShape,
    driveBankMotion:clouds.bankMotion,driveBankOffset:clouds.bankOffset,
    driveCover:clouds.bankCover??lighting.uniforms.saltCloud
  });
  const mat=lighting.surface({
    name:'Copper · clear enamel, smoked glass and alloy',
    color:0xffffff,vertexColors:true,wet:false,soft:lean?false:'pcf',
    uniforms:u,vertexHeader,deform,fragmentHeader:attributes+plateHeader+coatHeader,
    paint:detail+varnish+impacts,shade:finish
  });
  if(lean)mat.defines.DRIVE_LEAN=1;
  if(bank)mat.defines.DRIVE_BANKS=1;
  if(u.driveRidge)mat.defines.DRIVE_RIDGE=1;
  mat.defaultAttributeValues={...mat.defaultAttributeValues,dent:[0]};
  return mat
}

function contactMaterial(u){
  return new ShaderMaterial({
    name:'Drive · contact and projected shade',transparent:true,premultipliedAlpha:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,uniforms:u,
    vertexShader:`
      uniform vec4 driveFrame;
      uniform vec2 driveGrade;
      varying vec2 ground;
      void main(){
        vec3 p=position;
        p.y+=dot(p.xz,driveGrade)+.014;
        vec4 world=modelMatrix*vec4(p,1.);
        vec2 d=world.xz-driveFrame.xy;
        ground=mat2(driveFrame.z,driveFrame.w,-driveFrame.w,driveFrame.z)*d;
        gl_Position=projectionMatrix*viewMatrix*world;
      }`,
    fragmentShader:`
      uniform vec4 driveWeather,driveSignal,driveCast,driveInset,driveAnchor;
      uniform vec3 driveContact[4];
      varying vec2 ground;
      float shadeBox(vec2 p,vec2 size,float blur){
        vec2 q=abs(p)-size+.28;
        float d=min(max(q.x,q.y),0.)+length(max(q,0.))-.28;
        return 1.-smoothstep(-blur,blur,d);
      }
      void main(){
        vec2 p=ground;
        if(dot(p,p)>15.2)discard;
        int i=(p.y<0.?2:0)+(p.x<0.?1:0);
        vec3 hub=driveContact[i];
        vec2 side=step(vec2(0.),p);
        vec2 d=p-(side*2.-1.)*vec2(.779,1.344);
        vec2 q=mat2(hub.x,hub.y,-hub.y,hub.x)*d*vec2(5.2,3.9);
        float contact=exp(-dot(q,q)*1.44)*hub.z;
        // A collapsed bumper pulls in its local shadow. Wheel contacts
        // stay where the physics reported them.
        vec2 panel=p;
        if(dot(driveInset,vec4(1.))>.005){
          vec2 inset=mix(driveInset.yw,driveInset.xz,side);
          vec2 seat=mix(driveAnchor.yw,driveAnchor.xz,side);
          panel+=(side*2.-1.)*inset*smoothstep(vec2(.42,1.24),vec2(.86,2.01),abs(p))*
                 (1.-smoothstep(vec2(.06),vec2(.89),abs(p.yx-seat)));
        }
        float chassis=shadeBox(panel,vec2(.962,2.127),.396);
        float roof=shadeBox(p-driveCast.xy+vec2(0.,.24),vec2(.763,1.32),.162);
        float body=shadeBox(panel-.53*driveCast.xy,vec2(.92,2.108),.13);
        float projected=max(roof,body)*driveCast.z;
        float shade=max(.61*driveCast.w*chassis,projected*.58)+.61*contact;
        float brake=driveSignal.x,reverse=driveSignal.y,night=driveWeather.z;
        vec2 rear=vec2(abs(p.x)-.56,panel.y+2.44);
        vec2 front=vec2(abs(p.x)-.54,panel.y-2.51);
        float apron=exp(-dot(rear*vec2(6.7,2.7),rear));
        float glow=exp(-dot(front*vec2(7.5,3.8),front));
        vec3 lights=vec3(1.,.017,.003)*(.018*night+.122*brake)*apron;
        lights+=vec3(.183,.176,.144)*reverse*apron;
        lights+=vec3(.062,.064,.057)*night*glow;
        float edge=1.-smoothstep(11.9,15.2,dot(p,p));
        gl_FragColor=vec4(lights*edge,min(.94,shade)*edge);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  })
}

class RoadPatch extends RollingGround{
  constructor(ground,u){
    const shade=new VehicleProjection({track:track*2,wheelbase:axle*2,radius});
    Object.assign(u,{
      driveFrame:U(shade.frame),driveGrade:U(ground?new Vector2():shade.grade),
      driveCast:U(shade.cast),driveContact:U(shade.contact),
      driveInset:U(shade.inset),driveAnchor:U(shade.anchor)
    });
    super(ground,contactMaterial(u));
    this.shade=shade;this.mesh.name='Drive · road contact'
  }
  update(p,sun,night,power){
    this.shade.update(p,sun,night,power);
    this.move(p.x,p.z,this.shade.level)
  }
}

function meshBytes(g){
  let bytes=g.index?.array.byteLength??0;
  for(const a of Object.values(g.attributes))bytes+=a.array.byteLength;
  return bytes
}
const empty={};
export class DriveCar{
  constructor({scene,lighting,sky,ground,lean=false}){
    this.lean=lean;this.lighting=lighting;this.disposed=false;
    const root=this.group=new Group(),rig=this.rig=new Group();
    root.name='Drive · copper crossover';rig.name='Drive · centre of gravity';
    const skin=this._skin=new WheelSkin({track:track*2,wheelbase:axle*2,radius,minDepth:.29,freeDepth:.39});
    const u=this.uniforms={
      driveWeather:U(new Vector4(0,0,0,0)),driveSignal:U(new Vector4(0,0,0,0)),
      driveFinish:U(new Color(0xad4029)),driveBeads:U(coatBeads({size:lean?128:256})),
      driveSpin:U(skin.spin),driveRoad:U(skin.road),driveWheel:U(skin.matrices)
    };
    if(ground&&!lean){
      this._ridge=new TerrainHorizon(ground);u.driveRidge=U(this._ridge.texture)
    }
    const road=this._road=new RoadPatch(ground,{
      driveSignal:u.driveSignal,driveWeather:u.driveWeather
    });
    this.contact=road.mesh;
    this.coach=buildQuayCoachwork(2,0,true);
    // Leave room for steered wheels and airborne droop in the frustum.
    this.coach.boundingSphere.radius+=.35;
    const body=this.body=new Mesh(this.coach,paintMaterial(lighting,sky,u,lean));
    body.name='Drive · chassis and independent wheels';
    body.position.y=-cg;rig.position.y=cg;
    rig.add(body);root.add(rig,road.mesh);
    const tags=this.coach.attributes.coach.array;
    this.dents=new Dents(body,{
      accept:i=>tags[i*4+2]<16,damage:true,hood:{start:1.09,end:2.21,height:1,halfWidth:.82},
      guards:four((_,i)=>({center:[i&1?-track:track,radius,i<2?axle:-axle],radius:.48,fade:.35}))
    });
    this._meshBytes=meshBytes(this.coach)+meshBytes(road.mesh.geometry);
    const size=u.driveBeads.value.image.width;
    this._textureBytes=4*(4*size*size-1)/3+(this._ridge?256:0);
    scene.add(root)
  }
  update(p,{wet=0,night=0,time=p.time??0,interior=false}=empty){
    if(this.disposed)return;
    const u=this.uniforms,light=this.lighting.uniforms;
    const rain=clamp(light.saltRain.value);
    wet=clamp(wet);night=clamp(night);
    this.rig.position.set(p.x,p.y,p.z);
    this.rig.rotation.set(p.pitch,p.yaw,p.roll,'YXZ');
    this.body.visible=!interior;
    this.body.updateWorldMatrix(true,false);
    this._skin.update(p,interior?null:this.body.matrixWorld,wet,rain,time);
    u.driveWeather.value.set(time,wet,night,rain);
    u.driveSignal.value.set(clamp(Math.max(p.brake,p.handbrake)),p.gear===-1?1:0,p.speed,this._skin.dirt);
    const sun=light.saltSun.value,energy=light.saltEnergy.value;
    const power=clamp((energy.r+energy.g+energy.b)/7)*(1-.67*clamp(light.saltCloud.value));
    this._road.update(p,sun,night,power);
    if(!interior)this._ridge?.update(p.x,p.y+.61,p.z)
  }
  impact(point,inward,severity){
    if(this.disposed||!this.dents.impact(point,inward,severity))return false;
    this._road.shade.reshape(this.coach,this.body.geometry);return true
  }
  resetDamage(){
    if(this.disposed||!this.dents.reset())return false;
    this._road.shade.reshape(this.coach,this.coach);return true
  }
  // Geometry and texel payload exclude the driver's private overhead and
  // shared sky. Uploads count dirty notifications, not a GPU readback.
  report(){
    if(this._released)return {...this._released};
    const road=this._road,ridge=this._ridge,body=this.body.visible,active=!this.disposed&&this.group.visible;
    return {
      draws:active?(body?2:1):0,triangles:active?(road.mesh.geometry.index.count+(body?this.coach.index.count:0))/3:0,
      meshBytes:this.disposed?0:this._meshBytes,textureBytes:this.disposed?0:this._textureBytes,
      grounded:this._skin.grounded,interior:!body,wet:this.uniforms.driveWeather.value.y,dirt:this._skin.dirt,
      damaged:this.dents.damaged,hits:this.dents.hits,changed:this.dents.changed,damageBytes:this.dents.bytes,
      roadSamples:road.samples,roadUploads:road.uploads,ridgeSamples:ridge?.samples??0,ridgeUploads:ridge?.uploads??0,
      lean:this.lean,disposed:this.disposed
    }
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.group.removeFromParent();
    this.dents.dispose();
    this.coach.dispose();this.body.material.dispose();this.body.removeFromParent();
    const road=this._road.mesh;
    this._road.dispose();road.material.dispose();
    this.uniforms.driveBeads.value.dispose();this._ridge?.dispose();this.rig.removeFromParent();
    // Stage.own can outlive a manually replaced car. Release the sampler,
    // typed arrays and material references while retaining its final report.
    this._released=this.report();
    this._skin=this._ridge=this._road=this.lighting=this.uniforms=this.coach=this.body=this.contact=null
  }
}

// Rig-mounted driver view. Camera offsets are in radians. A rear view is
// optional and is captured by the host just before the main stage draw.
export class DriveCockpit{
  constructor({car,lighting=car.lighting,lean=car.lean,mirrors=true}){
    this.car=car;
    this.cabin=buildCockpit({lighting,lean,quay:false});
    const root=this.root=this.cabin.root;
    root.matrix.makeTranslation(0,-cg,0);root.matrixWorldNeedsUpdate=true;
    car.rig.add(root);
    this.glass=buildWindscreen({root,lean,lighting});
    this.frame={style:2,color:0xad4029,indicator:0};
    this.cabin.update(this.frame);this.glass.update(this.frame);
    this.readout=root.children[0].material.uniforms.readout.value;
    this.glassBytes=0;this.gear=1;
    for(const part of this.glass.group.children)this.glassBytes+=meshBytes(part.geometry);
    this.euler=new Euler();this.turn=new Quaternion();
    if(mirrors){
      const feed=this.feed=new RearView({width:lean?240:416,height:lean?48:84,hz:lean?12:20,exclude:[car.group]});
      this.target=feed.target;
      feed.camera.position.set(0,1.35,-1.84);feed.camera.rotation.x=-.038;
      root.add(feed.camera);
      for(const crop of ['left','center','right'])feed.bindPanel(root,this.cabin.mirrors[crop],{crop})
    }
  }
  update(p,{camera,interior=false,night=0,rain=0,time=p.time??0,dt=0,yaw=0,pitch=0}=empty){
    if(this.disposed)return;
    const root=this.root,f=this.frame;
    if(!interior){
      if(root.visible){
        root.visible=false;this.feed?.invalidate();
      }
      return
    }
    root.visible=true;
    f.time=time;f.dt=dt;f.speed=p.speed;f.steer=p.steer;
    f.pitch=p.pitch;f.roll=p.roll;f.rain=rain;f.evening=night;
    f.gear=this.gear=p.gear;f.rpm=p.rpm;
    this.cabin.update(f);this.glass.update(f);
    root.updateWorldMatrix(true,false);
    if(camera){
      const fov=camera.aspect<1?72:67;
      if(camera.fov!==fov||camera.near!==.032){
        camera.fov=fov;camera.near=.032;camera.updateProjectionMatrix()
      }
      camera.position.set(.35,1.296,-.19).applyMatrix4(root.matrixWorld);
      camera.quaternion.setFromRotationMatrix(root.matrixWorld);
      this.turn.setFromEuler(this.euler.set(-.105+pitch,Math.PI+yaw,p.roll*.17,'YXZ'));
      camera.quaternion.multiply(this.turn);camera.updateMatrixWorld(true)
    }
  }
  capture(stage){
    if(this.disposed||!this.root.visible||!this.feed)return false;
    return this.feed.capture(stage)
  }
  warmup(stage,options){return this.feed?.warmup(stage,options)??Promise.resolve(false)}
  report(){
    const state=this.cabin.report();
    let draws=state.draws,triangles=state.triangles;
    for(const part of this.glass.group.children)if(part.visible){
      const g=part.geometry;
      draws++;triangles+=(g.index?.count??g.attributes.position.count)*(g.instanceCount??1)/3
    }
    return {...state,rpm:this.readout.y,gear:this.gear,wet:this.glass.wet,
      draws:state.visible?draws:0,triangles:state.visible?triangles:0,
      meshBytes:this.disposed?0:state.meshBytes+this.glassBytes,
      stroke:this.glass.stroke,mirrors:this.feed?.report()??null}
  }
  dispose(){
    if(this.disposed)return;
    this.disposed=true;this.feed?.dispose();
    this.glass.dispose();this.cabin.dispose()
  }
}
