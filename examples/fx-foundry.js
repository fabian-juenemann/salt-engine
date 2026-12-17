import * as T from 'three';
import {TAU,random} from '../engine/math.js';

// Register the reflection of the wheel and pilot lights to their geometry.
// Scuff and grout masks reduce the sheen outside of damp patches.
const hubY=2.91,hubZ=-4.85;
export const floorFinish=`
  float radius=length(P.xz);
  vec2 grain=P.xz*.08;
  float dust=noiseAt(grain*.21)*.51+noiseAt(grain)*.27+noiseAt(grain*3.)*.22;
  float pool=smoothstep(.45,.6,dust)*smoothstep(1.13,1.63,radius)*(1.-seam*.72);
  base*=mix(1.,.51,pool);
  rough=mix(rough,.16,pool*.83);
  vec3 ray=reflect(-V,normalize(mix(geometricNormal,N,.16)));
  float hit=($Z-P.z)/(min(-.02,ray.z));
  vec2 image=P.xy+ray.xy*hit;
  image.y+=(noiseAt(vec2(P.x*.045,P.z*.73))-.5)*.49;
  float ringDist=abs(length(image-vec2(0.,$Y))-2.28);
  float metalGlow=1./(1.+60.*ringDist*ringDist);
  emit+=vec3(.86,.24,.046)*pool*metalGlow*step(0.,hit)*step(ray.z,-.02)*(.43+solar);
  float lampHit=(-1.69-P.z)/min(-.02,ray.z);
  vec2 lampImage=P.xy+ray.xy*lampHit;
  vec2 spot=(abs(lampImage)-vec2(3.33,1.22))*vec2(5.,1.31);
  emit+=step(.01,lampHit)*step(ray.z,-.02)*vec3(1.,.23,.035)*pool/(1.+dot(spot,spot));
`.replace('$Y',hubY).replace('$Z',hubZ);

export const glazingFinish=`
  vec2 cell=P.xy*vec2(2.347,1.87);
  vec2 tile=floor(cell);
  float haze=noiseAt(P.xy*.021)*.53+noiseAt(P.xy*.065)*.28+noiseAt(P.xy*.36)*.19;
  float glass=noiseAt(tile*.23);
  float soot=.46+dot(texture2D(paintMap,uv0).rgb,vec3(.53));
  vec2 lattice=abs(fract(cell+.5)-.5);
  float bevel=smoothstep(.454,.497,max(lattice.x,lattice.y));
  float lead=1.-.44*bevel;
  float damp=1.-.48*smoothstep(.38,.72,haze);
  float sunset=smoothstep(4.05,6.6,P.y);
  vec3 sky=mix(vec3(.016,.09,.147),vec3(.76,1.29,1.66),sunset);
  vec3 dusk=vec3(.16,.27,.25)*smoothstep(3.78,4.35,P.y)*(1.-sunset);
  float occlusion=.2+.8*smoothstep(2.3,4.56,P.y);
  emit=(sky+dusk)*(.32+.91*glass)*lead*soot*damp*occlusion;
`;

export function buildFoundry({stage,add,group,geo,tube,chunk,light,trim,copper,graphite,beam,solar,low}){
  const rng=random(129),mounts=[],shafts=[],caps=[],patina=[],screws=[],lights=[],contacts=[];
  const brass=light.surface({color:0xb78953,metalness:.76,roughness:.36,reflection:1.75,wet:false,
    fragmentHeader:'uniform float solar;\n',uniforms:{solar},
    coat:`
      vec2 uv=P.xy*.18+P.z*.21;
      float fleck=noiseAt(uv*.52)*.58+noiseAt(uv*1.72)*.42;
      float verdigris=smoothstep(.48,.78,fleck);
      base=mix(base,vec3(.05,.16,.135),verdigris*.94);
      rough+=.32*verdigris;
      float edge=pow(1.-abs(dot(N,V)),2.);
      float stripe=sin(P.y*6.6+P.x*1.73+P.z*1.4);
      float brassLight=.084+.16*abs(N.y)+.08*stripe+.28*edge;
      emit+=mix(vec3(1.,.41,.13),vec3(.23,.59,.65),verdigris)*brassLight*(.59+solar);
    `});
  const lightBand=light.surface({color:0x75421d,wet:false,lamp:false,shadow:false,reflection:.08,
    fragmentHeader:'uniform float solar;\n',uniforms:{solar},
    coat:`
      vec2 p=P.xy*vec2(.11,.14);
      float variation=.4+.53*noiseAt(p)+.37*noiseAt(p*.4+saltTime*.003);
      float bias=smoothstep(3.8,5.1,P.y);
      emit+=mix(vec3(3.62,.92,.097),vec3(1.81,.38,.034),bias)*variation*(.64+1.51*solar);
    `});
  const profile=(points,m,moving=false)=>{
    const shape=stage.own(new T.LatheGeometry(points.map(([r,d])=>new T.Vector2(r,d)),low?96:144));
    shape.rotateX(Math.PI*.5);
    return add(shape,m,0,hubY,hubZ,!moving)
  };
  profile([[2.05,.08],[2.05,-.13],[2.4,-.13],[2.4,-.105],[2.5,-.105],[2.5,.1],[2.47,.15],[2.42,.15],[2.4,.11],[2.18,.11],[2.15,.16],[2.05,.16],[2.05,.08]],copper);
  profile([[2.07,.139],[2.12,.139],[2.12,.166],[2.105,.177],[2.07,.177],[2.07,.139]],brass);
  profile([[2.,.09],[2.,-.05],[2.049,-.05],[2.049,.14],[2.,.14],[2.,.09]],lightBand);
  profile([[2.412,.149],[2.444,.149],[2.444,.166],[2.412,.166],[2.412,.149]],lightBand);
  const blade=[],feet=[],bladesLit=[],rivets=[];
  // Only the static shell of the clockwork casts a sun shadow.
  for(let i=0;i<96;i++){
    const a=TAU*i/96,c=Math.cos(a),s=Math.sin(a);
    const major=i%8===0;
    blade.push([2.28*c,2.28*s,.132,.225,major?.09:.046,.039,0,a-.29]);
    if(i%2===0)bladesLit.push([2.286*c,2.286*s,.137,major?.179:.069,.018,.036,0,a-.29]);
    rivets.push([2.47*c,hubY+2.47*s,hubZ+.151,.022,.022,.029]);
    if(major){
      feet.push([2.525*c,hubY+2.525*s,hubZ,.24,.161,.418,0,a]);
      rivets.push([2.58*c,hubY+2.58*s,hubZ+.211,.056,.056,.044]);
    }
  }
  group(chunk,trim,rivets,false);group(geo,beam,feet);
  const wheel=new T.Group();wheel.position.set(0,hubY,hubZ);stage.scene.add(wheel);
  wheel.add(group(geo,brass,blade,false),group(geo,lightBand,bladesLit,false));
  const gimbal=profile([[1.79,-.025],[1.84,-.025],[1.849,.026],[1.82,.05],[1.79,.05],[1.79,-.025]],brass,true);

  // Side cradles, cable tackles and short chains tie the mechanism to the hall.
  for(const sign of [-1,1]){
    const x=sign*2.83;
    contacts.push([x,.003,hubZ,1.71,1.75,1,0,0,-Math.PI*.5]);
    caps.push([x,.29,hubZ,.61,.038,.82],[x,.135,hubZ,.6,.038,.811],
      [x-.1,1.47,hubZ+.221,.027,2.18,.025],[x+.1,1.47,hubZ+.221,.027,2.18,.025]);
    shafts.push([0,hubY+sign*1.93,hubZ,.056,.24,.056]);
    patina.push([0,hubY+sign*1.927,hubZ,.077,.118,.077]);
    mounts.push([x,1.5,hubZ,.22,3,.43],[x,.16,hubZ,.57,.32,.78],[x,.38,hubZ,.39,.14,.59],
      [x,2.86,hubZ,.39,.56,.58],[sign*2.04,4.915,hubZ,.29,.26,.38]);
    shafts.push([x+sign*.1,5.54,hubZ,.031,5.14,.031],[sign*2.04,6.52,hubZ,.021,3.07,.021],
      [x*.95,hubY,hubZ,.107,.52,.107,0,Math.PI*.5],[x,hubY,hubZ,.154,.83,.154,0,0,Math.PI*.5]);
    for(let i=0;i<6;i++)caps.push([x,.72+i*.32,hubZ+.22,.083,.05,.058]);
    screws.push([x,hubY,hubZ+.4,.13,.13,.093]);
    for(let i=0;i<24;i++)caps.push([sign*2.04,5.1+i*.125,hubZ,.066,.059,.069]);
    for(let i=0;i<3;i++){
      const side=sign*(3.33+.36*i),z=-1.69-.58*i,h=1.22+[0,.41,-.22][i];
      contacts.push([side,.003,z,.94,.71,1,0,0,-Math.PI*.5]);
      shafts.push([side,h*.5,z,.042,h,.042],[side,.157,z,.104,.315,.104],[side,.048,z,.176,.095,.176],
        [side,h-.114,z,.127,.056,.127],[side,h+.116,z,.127,.04,.127],[side,h+.17,z,.051,.058,.051]);
      patina.push([side,.295,z,.126,.041,.126],[side,h-.192,z,.072,.113,.072],
        [side,h+.14,z,.089,.028,.089],[side,.076,z,.186,.018,.186]);
      for(let j=0;j<5;j++){
        const a=j*TAU/5;
        shafts.push([side+.089*Math.cos(a),h,z+.089*Math.sin(a),.008,.231,.008]);
      }
      lights.push([side,h,z,.075,.19,.075]);
    }
    for(let i=0;i<5;i++){
      const z=1.5+i*.42;
      shafts.push([sign*9.56,3.5,z,.121,7,.121]);
      for(let j=0;j<4;j++)patina.push([sign*9.56,.63+j*1.72,z,.154,.075,.154]);
    }
  }
  for(const radius of [1.32,1.61,2.83,2.97]){
    const line=add(stage.own(new T.TorusGeometry(radius,radius<2?.023:.014,6,128)),brass,0,.001,0,false);
    line.rotation.x=Math.PI*.5;
  }
  for(let i=0;i<96;i++){
    const a=TAU*i/96,x=Math.sin(a),z=Math.cos(a),d=i%4===0?.21:.07;
    caps.push([x*1.46,.01,z*1.46,.026,.011,d,a]);
    if(i%4===0)caps.push([x*2.9,.012,z*2.9,.038,.023,.174,a]);
  }
  const debris=[];
  for(let i=0;i<220;i++){
    const d=1.15+1.44*Math.pow(rng(),2),a=TAU*rng(),size=.007+.035*rng();
    const x=d*Math.cos(a),z=d*Math.sin(a);
    debris.push([x,.29*size,z,size,.61*size,size*rng(),a,rng()*.52]);
    contacts.push([x,.002,z,3.8*size,3.33*size,1,0,0,-Math.PI*.5]);
  }
  const occlusion=stage.own(new T.ShaderMaterial({
    name:'Kontaktschatten',depthWrite:false,transparent:true,
    vertexShader:`
      varying vec2 plane;
      void main(){
        plane=position.xy*2.;
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec2 plane;
      void main(){
        float w=1.-min(1.,dot(plane,plane));
        gl_FragColor=vec4(.001,.002,.003,.86*w*w);
      }
    `
  }));
  group(stage.own(new T.PlaneGeometry()),occlusion,contacts,false).renderOrder=-1;
  group(chunk,graphite,debris,false);group(geo,beam,mounts);group(geo,brass,caps,false);
  group(chunk,brass,screws,false);group(tube,graphite,shafts);group(tube,brass,patina,false);
  group(tube,lightBand,lights,false);
  return (time,energy)=>{
    solar.value=energy;
    wheel.rotation.z=.043*time+.46*energy;
    gimbal.rotation.y=.35*Math.cos(time*.41)+.89*energy;
  }
}
