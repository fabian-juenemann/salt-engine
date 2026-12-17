import {
  CapsuleGeometry,CanvasTexture,CatmullRomCurve3,Group,MeshBasicMaterial,
  PlaneGeometry,SRGBColorSpace,TubeGeometry,Vector3,DoubleSide,AdditiveBlending,
  Points,BufferAttribute,BufferGeometry,ShaderMaterial
} from 'three';
import {staticBatch} from '../engine/batches.js';
import {random} from '../engine/math.js';

function labelTexture(names){
  const c=document.createElement('canvas');c.width=1536;c.height=64;
  const g=c.getContext('2d');g.textAlign='center';g.textBaseline='middle';
  names.forEach((key,i)=>{
    const x=(i+.5)*c.width/8;
    g.font='600 32px Arial';g.fillStyle='#ffae73';g.fillText(String(i+1),x-30,33);
    g.font='600 38px Arial';g.fillStyle='#f0eee3';g.fillText(key,x+14,33)
  });
  const map=new CanvasTexture(c);map.colorSpace=SRGBColorSpace;return map
}

// Warp and weft are on a deformable 49 by 25 mesh. Use the same coordinates
// for sounding, sliding and picking. A travelling wave bends all filaments.
const warp=`
uniform vec4 threads[8],ripple;
uniform vec2 struck;
uniform float meter,hover,motion;
float sq(float x){return x*x;}
float thread(float a,float w){
  float fw=max(.00001,fwidth(a)),d=abs(fract(a+.5)-.5);
  float aa=1.-smoothstep(w-.48*fw,w+.48*fw,d);
  return mix(aa,2.*w,smoothstep(.35,1.,fw));
}
float ribbon(float y,float n){
  float edge=smoothstep(.0,.48,1.-abs(y));
  return .093*exp(-2.2*y*y)+edge*(.035+1.23*thread(n*y,.066));
}
`;
const voice=`
  float x=q.x,y=q.y,t=time*.69;
  float u=x*8.,index=min(7.,floor(u));
  vec4 a=threads[int(index)];
  float activeNote=1.-step(.4,abs(index+.5-8.*struck.x));
  float over=1.-step(.4,abs(index-hover));
  float ring=length((q-ripple.xy)*vec2(3.2,1.78))-ripple.z*1.35;
  float weight=motion*(1.-exp(-22.*ripple.z))*exp(-1.85*ripple.z);
  float flutter=sin(21.*ring)*exp(-9.*ring*ring)*weight;
  float span=sin(x*3.14159265),bias=.044*flutter+.024*sin(15.*x+.48*t);
  float center=.525+span*(.142*sin(7.7*x-.62*t)+.101*sin(13.*x+t*.61)+bias);
  float swell=.051+span*(.122+.085*cos(9.*x+t*.57)+.036*sin(16.*x-.77*t)+.045*meter);
  float field=(y-center)/max(swell,.039);
  float part=(y-.495-span*(.168*cos(9.8*x+.74*t)-.110*sin(6.7*x-.52*t)-bias))/
             (.038+span*(.121+.086*sin(11.*x-.57*t)));
  vec3 silk=mix(vec3(.045,.72,1.71),vec3(.18,1.65,1.15),.5+.5*cos(6.*x-1.8*y+t*.25));
  vec3 wire=mix(vec3(1.46,.24,.046),vec3(3.31,1.50,.39),.5+.5*cos(x*8.+t*.4));
  float shine=.65+.35*abs(normalize(woven).z);
  vec3 emission=shine*(silk*ribbon(field,9.)+wire*.68*ribbon(part,6.))*(.91+.26*meter);
  emission+=mix(wire,silk,x)*weight*(.36*exp(-290.*ring*ring)+.09*exp(-20.*ring*ring));
  emission*=smoothstep(.0,.035,min(x,1.-x))*smoothstep(.0,.08,min(y,1.-y));

  float energy=a.x*motion;
  float dx=(u-index-.5)*.4-.012*sin(y*3.14159265)*sin(a.y*51.+y*4.7)*energy;
  float dy=(y-a.z)*1.78;
  float aa=max(fwidth(x)*3.2,.001);
  float core=(1.-smoothstep(.0,.0048+.68*aa,abs(dx)))*min(1.,.0049/aa);
  float front=energy*exp(-120.*sq(abs(dy)-1.9*a.y));
  vec3 gold=vec3(1.32,.56,.14);
  vec3 strand=mix(vec3(.42,.60,.63),gold,max(activeNote,energy));
  emission+=strand*(core*(1.15+energy*3.+over*.83)+(.043+.41*front+.29*energy+.09*over)*exp(-sq(dx*36.)));
  float d=length(vec2(dx,dy));
  float disk=(1.-smoothstep(.024-aa,.024+aa,d));
  float lens=1.-smoothstep(.002,.006+.4*aa,abs(d-.052-.014*energy));
  emission+=gold*(disk*3.+lens+.45*exp(-110.*d*d)+.13*exp(-46.*d*d))*max(activeNote,energy);
  gl_FragColor=vec4(emission,1.);
`;
function strings({stage,attach,s,U}){
  const mat=stage.own(new ShaderMaterial({
    name:'Resonant silk',uniforms:U,transparent:true,side:DoubleSide,
    depthWrite:false,forceSinglePass:true,blending:AdditiveBlending,
    vertexShader:`
      varying vec2 q;
      varying vec3 woven;
      void main(){
        q=uv;woven=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:'varying vec2 q; varying vec3 woven; uniform float time;\n'+warp+'void main(){'+voice+'}'
  }));
  const net=attach(s.cloth.geometry,mat);net.renderOrder=1
}

// Same draw covers the fine specks of dust lit by the roof and the droplets
// of light travelling up the eight active strings. No per-frame CPU uploads.
function sparks({stage,scene,mirror,U}){
  const rng=random(914),n=1760,d=new Float32Array(3*n);
  for(let i=0;i<d.length;i++)d[i]=rng();
  const g=stage.own(new BufferGeometry());
  g.setAttribute('position',new BufferAttribute(d,3));
  const m=stage.own(new ShaderMaterial({
    name:'Harmonics',uniforms:U,transparent:true,depthWrite:false,blending:AdditiveBlending,
    vertexShader:`
      uniform vec4 threads[8];
      uniform float time,motion,px;
      varying vec3 tint;
      void main(){
        vec3 a=position,p;
        float phase=a.y*6.2831853+a.z*13.83;
        float size;
        if(gl_VertexID<640){
          int n=gl_VertexID%8;
          vec4 s=threads[n];
          float t=s.y*(.72+a.z*.5);
          float drift=(a.x-.5)*.35;
          p=vec3((float(n)-3.5)*.4+s.w+drift*t,
            .61+s.z*1.78+mix(-1.,1.,step(.5,a.x))*a.y*t*1.7-t*t*.22,
            .14+.16*sin(phase)*t);
          float k=s.x*motion*(1.-smoothstep(1.1,1.8,t))*smoothstep(.53,.73,p.y)*(1.-smoothstep(2.28,2.52,p.y));
          tint=mix(vec3(.26,1.94,1.54),vec3(3.,1.23,.21),a.z)*k;
          size=.019+a.x*.017;
          if(k<.005){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;return;}
        }else{
          p=vec3((a.x-.5)*12.+.2*sin(phase+time*.34),
            .12+5.*fract(a.y+.012*time)+.06*sin(time+phase),2.85-a.z*10.);
          float glint=.5+.5*sin(a.x*112.+time*(1.+a.z));
          tint=mix(vec3(.34,.7,.87),vec3(2.,1.04,.46),a.x)*(.046+.88*glint*glint*glint);
          size=.012+.041*a.x*a.y;
        }
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        gl_PointSize=clamp(px*size/gl_Position.w,1.,11.);
      }
    `,
    fragmentShader:`
      varying vec3 tint;
      void main(){
        vec2 p=gl_PointCoord*2.-1.;
        float d=dot(p,p);
        gl_FragColor=vec4(tint*(exp(-10.*d)+.14*max(0.,1.-d)),1.);
      }
    `
  }));
  const motes=new Points(g,m);motes.frustumCulled=false;motes.renderOrder=2;
  scene.add(motes);mirror.exclude(motes)
}

export function buildHarp(kit){
  const {s,stage,scene,light,box,rod,attach,metal,lamp,wood,mirror,flush}=kit;
  const gold=0xf5bd69,brass=0xb77436,black=0x232524,steel=0xc4d1ce;
  const trim=staticBatch(scene),body=staticBatch(scene);
  const piece=(x,y,z,w,h,d,c,m=metal)=>body.stamp(box,m,x,y,z,w,h,d,c);
  const peg=(x,y,z,r,h,c,parent=trim)=>parent.stamp(rod,metal,x,y,z,r,h,r,c);
  // A pair of sweep-bent wooden cheeks. Form all rails from the same
  // spline so the metal inlays follow the grain along the lyre's contour.
  function rail(points,r,segments,n=6){
    const curve=new CatmullRomCurve3(points.map(v=>new Vector3(...v)));
    const shape=stage.own(new TubeGeometry(curve,segments,r,n,false));
    return {shape,curve}
  }
  const cheek=rail([[1.22,.20,0],[1.56,.36,0],[1.79,.74,0],[1.84,1.22,0],
    [1.73,1.97,0],[1.74,2.38,0],[1.85,2.68,0]],.100,20,8);
  const vein=stage.own(new TubeGeometry(cheek.curve,20,.022,5,false));
  const tracer=stage.own(new TubeGeometry(cheek.curve,20,.007,4,false));
  const neck=rail([[-1.88,2.69,0],[-1.47,2.55,0],[-.87,2.50,0],[-.19,2.62,0],[.45,2.74,0],[1,2.70,0],[1.78,2.53,0]],.079,30,8);
  body.stamp(neck.shape,metal,0,0,0,1,1,1,gold);
  trim.stamp(stage.own(new TubeGeometry(neck.curve,30,.012,4,false)),metal,0,.014,.077,1,1,1,brass);
  for(const sign of [-1,1]){
    const angle=sign<0?Math.PI:0;
    body.stamp(cheek.shape,wood,0,0,0,1,1,1,0x793312,0,angle);
    for(const d of [-1,1])trim.stamp(vein,metal,.075*d,0,.075,1,1,1,d<0?brass:gold,0,angle);
    trim.stamp(tracer,lamp,0,0,.101,1,1,1,0xff9635,0,angle);
    for(const y of [.27,.38])peg(sign*1.39,y,0,.183,.054,gold,body);
    peg(sign*1.39,.31,0,.136,.14,black,body);
    peg(sign*1.85,2.707,0,.108,.085,gold);
    peg(sign*1.85,2.756,0,.068,.025,black)
  }
  // Staggered pin heights follow the upper rail. All wire extensions are
  // the same gauge and continue the lower strings without a rectangular rim.
  for(let i=0;i<8;i++){
    const x=(i-3.5)*.4;
    let lo=0,hi=1;
    for(let j=0;j<14;j++){
      const mid=(lo+hi)*.5;
      if(neck.curve.getPoint(mid).x<x)lo=mid;else hi=mid
    }
    const y=neck.curve.getPoint(lo).y;
    peg(x,y-.054,0,.063,.17,black,body);peg(x,y-.113,0,.049,.05,gold);
    peg(x,.568,0,.05,.101,brass);peg(x,.608,0,.034,.026,gold);
    trim.stamp(rod,metal,x,y,.078,.051,.056,.051,brass,Math.PI*.5);
    trim.stamp(box,metal,x,y,.108,.056,.008,.006,black,0,0,i*.7);
    trim.stamp(box,lamp,x,(s.top+y)*.5,0,.004,y-s.top,.004,0x97a59b);
    piece(x,.336,.104,.288,.009,.01,brass)
  }
  piece(0,.448,0,3.14,.176,.196,black);
  piece(0,.545,0,3.23,.026,.228,gold);
  piece(0,.350,0,3.24,.032,.221,gold);
  piece(0,.29,0,3.30,.073,.265,0x4a1f0c,wood);
  piece(0,.233,0,3.39,.047,.30,brass);
  piece(0,.157,0,3.61,.111,.52,black);
  piece(0,.101,0,3.73,.021,.542,gold);
  const typeface=stage.own(labelTexture(s.names));
  const labels=stage.own(new MeshBasicMaterial({map:typeface,transparent:true,depthWrite:false}));
  mirror.exclude(attach(new PlaneGeometry(s.width,.142),labels,0,.444,.102));
  const marker=attach(new PlaneGeometry(.229,.011),lamp,0,.341,.118);
  mirror.exclude(marker);
  // Delicate graduations on the microphone's brass track, on a dark bridge.
  piece(0,.059,s.micZ,3.47,.112,.236,black);
  for(const side of [-1,1])piece(0,.115,s.micZ+side*.082,3.49,.017,.024,brass);
  for(let i=-40;i<=40;i++)trim.stamp(box,metal,i*.035,.118,s.micZ,.006,.003,i%4?.03:.078,gold);
  flush(body);mirror.exclude(...flush(trim));
  const mic=new Group();scene.add(mic);
  const pickup=staticBatch(mic);
  peg(0,.157,0,.130,.066,black,pickup);
  peg(0,.194,0,.13,.012,gold,pickup);
  peg(0,.224,0,.035,.057,steel,pickup);
  peg(0,.335,0,.063,.17,black,pickup);
  peg(0,.417,0,.068,.025,gold,pickup);
  pickup.stamp(rod,lamp,0,.441,0,.072,.016,.072,0x5effc3);
  peg(0,.459,0,.082,.022,brass,pickup);
  peg(0,.595,0,.088,.012,brass,pickup);
  const grille=light.surface({color:0xe6d7c6,roughness:.36,metalness:.78,wet:false,paint:`
    vec2 grid=vUV*vec2(34.,23.);
    float hole=1.-smoothstep(.15,.43,length(fract(grid)-.5));
    base*=1.-.91*hole;ao*=1.-.61*hole;emit=base*(.18+.16*N.y);`});
  attach(new CapsuleGeometry(.084,.086,4,16),grille,0,.591,0,mic);
  flush(pickup);
  const screenFace=light.surface({color:0x57493c,roughness:.86,metalness:.12,wet:false,paint:`
    vec2 grid=vUV*vec2(48.,26.);
    grid.x+=.5*mod(floor(grid.y),2.);
    vec2 cell=fract(grid)-.5;
    float hole=1.-smoothstep(.16,.42,length(cell));
    float lip=(1.-smoothstep(.01,.12,abs(length(cell)-.32)))*max(.0,cell.y);
    float edge=smoothstep(.0,.045,min(min(vUV.x,1.-vUV.x),min(vUV.y,1.-vUV.y)));
    base*=1.-.88*hole;ao*=1.-.62*hole;
    emit=edge*(base*(.22+.57*vUV.y)+vec3(.11,.091,.071)*lip);`});
  const panel=new Group(),baffle=staticBatch(panel);scene.add(panel);
  baffle.stamp(box,metal,0,0,0,s.screenW,s.screenH,.052,0xb8773c);
  baffle.stamp(box,screenFace,0,0,.028,s.screenW-.038,s.screenH-.038,.013,0xffffff);
  baffle.stamp(box,lamp,0,.27,.035,s.screenW-.10,.009,.013,0xfe7830);
  for(const x of [-.42,.42])baffle.stamp(box,metal,x,-.447,0,.048,.329,.046,brass);
  flush(baffle);
  strings(kit);sparks(kit);
  return ()=>{
    mic.position.set(s.micX,0,s.micZ);
    panel.position.set(s.micX,s.screenY,s.screenZ);panel.visible=s.cover>.032||stage.frame===1;
    marker.position.x=s.width*(s.selected.x-.5)
  }
}
