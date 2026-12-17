// The sample is a swept, closed trefoil. Its rounded-square profile shows a
// broad face, tight shoulders and a recessed turn in the same patch of light.
import {BufferGeometry,Float32BufferAttribute,Vector3,SphereGeometry} from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

import {synthesize} from './synthesis.js';
import {clamp,damp} from './math.js';

const tau=2*Math.PI;
const points=48;
const V=(x,y,z)=>new Vector3(x,y,z);

function trefoil(low){
  const steps=points*(low?3:5),sides=low?28:40,ring=sides+1;
  const spine=[],arc=[0],xyz=[],uv=[],faces=[];
  // Clearance at each crossing exceeds the diagonal of the rounded section.
  const spread=.88,depth=1.34,radius=.625;
  for(let i=0;i<=steps;i++){
    const t=tau*(i/steps+.25);
    const c=V(spread*Math.sin(t)+2*Math.sin(2*t),2*Math.cos(2*t)-spread*Math.cos(t),depth*Math.sin(3*t));
    spine.push(c);
    if(i)arc[i]=arc[i-1]+c.distanceTo(spine[i-1])
  }
  for(let i=0;i<=steps;i++){
    const t=tau*(i/steps+.25);
    const tangent=V(spread*Math.cos(t)+4*Math.cos(2*t),spread*Math.sin(t)-4*Math.sin(2*t),3*depth*Math.cos(3*t)).normalize();
    const out=V(tangent.y,-tangent.x,0).normalize(),top=V().crossVectors(tangent,out);
    for(let j=0;j<=sides;j++){
      // Start both cuts on the back of the piece, including at noninteger zoom.
      const a=tau*(j/sides+.25),x=Math.cos(a),y=Math.sin(a);
      const r=radius/Math.pow(Math.pow(Math.abs(x),3.25)+Math.pow(Math.abs(y),3.25),1/3.25);
      const q=spine[i].clone().addScaledVector(out,x*r).addScaledVector(top,y*r);
      xyz.push(q.x,q.y,q.z);
      uv.push(7*arc[i]/arc[steps],j/sides);
      if(i&&j){
        const d=i*ring+j,b=d-ring;
        faces.push(b-1,b,d-1,d-1,b,d)
      }
    }
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  g.setIndex(faces);g.computeBoundingBox();
  const center=g.boundingBox.getCenter(V()),scale=2/g.boundingBox.getSize(V()).y;
  g.translate(-center.x,-center.y,-center.z);g.scale(scale,scale,scale);
  g.computeVertexNormals();
  // Weld normals across the two UV seams without welding texture coordinates.
  const n=g.attributes.normal,a=V(),b=V();
  function weld(i,j){
    a.fromBufferAttribute(n,i).add(b.fromBufferAttribute(n,j)).normalize();
    n.setXYZ(i,a.x,a.y,a.z);n.setXYZ(j,a.x,a.y,a.z)
  }
  for(let i=0;i<=steps;i++)weld(i*ring,i*ring+sides);
  for(let j=0;j<=sides;j++)weld(j,steps*ring+j);
  const centers=[];
  for(let i=0;i<points;i++){
    const c=spine[i*steps/points].clone().sub(center).multiplyScalar(scale);
    c.y+=1;centers.push(c)
  }
  return {geometry:g,centers,radius:scale*radius*1.04}
}

function sampleSphere(low){
  const sphere=new SphereGeometry(1,low?80:144,low?52:92);
  // Azimuthal equal-area UVs put the projection seam behind the visible hemisphere.
  const {position,uv}=sphere.attributes;
  for(let i=0;i<position.count;i++){
    const scale=.54/Math.sqrt(Math.max(.05,1+position.getZ(i)));
    uv.setXY(i,.5+position.getX(i)*scale,.5+position.getY(i)*scale)
  }
  return sphere
}

// The knot supplies the contact proxy for the optional floor shader.
// The sphere and plate allocate their buffers only on first access.
export function materialForms({lean=false}={}){
  const {geometry,centers,radius}=trefoil(lean);
  const proxy=tubeShadow(centers,radius);
  let sphere,plate,closed=false;
  function check(){if(closed)throw Error('Material forms disposed')}
  const forms={
    get knot(){check();return geometry},
    get sphere(){check();return sphere??=sampleSphere(lean)},
    get plate(){check();return plate??=new RoundedBoxGeometry(1.96,1.96,.135,4,.034)}
  };
  return {
    forms,proxy,
    place(mesh,name,{tilt=0,yaw=0}={}){
      check();
      if(!Object.hasOwn(forms,name)||!Number.isFinite(tilt+yaw))throw RangeError('Invalid sample form');
      mesh.geometry=forms[name];
      mesh.position.y=name==='plate'?.98:1;
      mesh.rotation.set(name==='sphere'?-tilt:0,name==='plate'?yaw:0,0);
      proxy.uniforms.tubeEnabled.value=name==='knot'
    },
    dispose(){
      if(closed)return;
      closed=true;geometry.dispose();sphere?.dispose();plate?.dispose()
    }
  }
}

// Integrate the angular size of the other turns against the normal and moving
// key. Evaluate on vertices only. The floor uses the very same local proxy.
export function tubeShadow(centers,radius){
  if(!Array.isArray(centers)||!centers.length||centers.length>64||!Number.isFinite(radius)||radius<=0||
    centers.some(v=>!v?.isVector3||!Number.isFinite(v.x+v.y+v.z)))throw RangeError('Invalid tube proxy');
  const points=centers.length;
  const header=`
  uniform vec3 centers[${points}];
  uniform float tube;
  uniform bool tubeEnabled;
  vec3 tubeLight(vec3 P,vec3 N,vec3 L){
    float shadow=0.,block=0.,dist=99.;
    for(int i=0;i<${points};i++){
      vec3 q=centers[i]-P;
      float rr=dot(q,q);dist=min(dist,rr);
      float facing=max(dot(q,N)+tube*.34,0.);
      block+=facing*inversesqrt(max(.002,rr))*tube*tube/(rr+.4*tube*tube);
      float t=max(dot(q,L),0.);
      float edge=sqrt(max(0.,rr-t*t));
      float blur=.028+.29*t;
      shadow=max(shadow,(1.-smoothstep(tube-blur,tube+blur,edge))*smoothstep(.0,.11,t));
    }
    return vec3(1./(1.+.61*block),1.-.94*shadow,sqrt(dist)-tube);
  }
`;
  return {header,uniforms:{centers:{value:centers},tube:{value:radius},tubeEnabled:{value:true}}}
}

// A softly lit wall of frosted glass, dark flags and a long cool strip, in
// reflection space. Width increases and luminance falls with perceptual roughness.
const panels=`
  float softBox(vec2 R,vec2 size,float blur){
    vec2 k=1.-smoothstep(size-blur,size+blur,abs(R));
    return k.x*k.y;
  }
  vec3 panels(vec3 R,float r){
    float blur=.018+.67*r*r;
    vec3 side=abs(saltSun.y)>.99999?vec3(1.,0.,0.):normalize(vec3(saltSun.z,0.,-saltSun.x));
    vec3 across=cross(saltSun,side);
    vec2 ray=vec2(dot(side,R),dot(across,R));
    float face=smoothstep(.35,.8,dot(saltSun,R));
    float key=softBox(ray,vec2(.17,.55),blur)*face;
    float strip=softBox(ray-vec2(-.28,0.),vec2(.025,.55),blur)*face;
    float right=softBox(R.zy-vec2(-.26,.14),vec2(.105,.74),blur)*smoothstep(.24,.78,R.x);
    float upper=softBox(R.xz-vec2(.04,-.35),vec2(.79,.19),blur)*smoothstep(.5,.8,R.y);
    float banner=smoothstep(-.8-blur,-.45+blur,R.x)*(1.-smoothstep(-.35-blur,-.25+blur,R.x))
                  *smoothstep(.0,.33,R.z);
    vec3 studio=mix(vec3(.077,.059,.046),vec3(.18,.22,.28),smoothstep(-.1-blur,.2+blur,R.y));
    studio*=.2+.8*smoothstep(-.84,.16,R.z);
    vec3 boxes=vec3(3.9,3.54,2.93)*(key+.57*strip)
              +vec3(2.45,3.05,3.61)*(right+.48*upper)+vec3(.33,.25,.19)*banner;
    return studio+boxes*(1.-r*.84);
  }
`;

export function materialPreview({proxy,comparison={value:.5},channel={value:0},reflector=true,source='library'}={}){
  if(source!=='library'&&source!=='recipe')throw RangeError('Invalid preview source');
  if(!Number.isInteger(channel.value)||channel.value<0||channel.value>6||
    !Number.isFinite(comparison.value)||comparison.value<0||comparison.value>1)
    throw RangeError('Invalid comparison channel');
  return {
    uniforms:{...proxy?.uniforms,comparison,channel},
    reflector:reflector?{header:panels,sample:'panels(R,rough)'}:null,
    vertexHeader:(proxy?.header||'')+`
      uniform vec3 saltSun;
      varying vec2 visibility;
      varying float screenX;
    `,
    world:`
      visibility=${proxy?'tubeEnabled?tubeLight(worldPos,worldNormal,saltSun).xy:vec2(1.)':'vec2(1.)'};
      vec4 clip=projectionMatrix*viewMatrix*vec4(worldPos,1.);
      screenX=clip.x*.5+clip.w*.5;
    `,
    fragmentHeader:`
      varying vec2 visibility;
      varying float screenX;
      uniform int channel;
      uniform float comparison;
    `,
    // Raw channel inspection uses the three already bound maps. Only the
    // albedo was sampled as sRGB. Numeric data goes straight to the display.
    coat:`
      if(channel>0&&screenX*gl_FragCoord.w>=comparison){
        if(channel==1){
          gl_FragColor=vec4(texel.rgb,1.);
          #include <colorspace_fragment>
        }else{
          vec3 raw=channel==2?texture2D(saltNormal,uv0).rgb:${source==='recipe'?'texture2D(recipeARM,uv0).rgb':'layerData'};
          if(channel==4)raw=raw.rrr;
          if(channel==5)raw=raw.ggg;
          if(channel==6)raw=raw.bbb;
          gl_FragColor=vec4(raw,1.);
        }
        return;
      }
    `,
    shade:'color=(color-direct)*visibility.x+direct*visibility.y;'
  }
}

// Pointer-driven light on a shallow dome. Stop requesting frames when settled.
export class MaterialLight{
  constructor(direction,{x=0,y=.5}={}){
    if(!direction?.isVector3||!Number.isFinite(x+y))throw TypeError('Expected a light vector and finite aim');
    this.direction=direction;
    this.aim={x,y};this.current={x,y}
  }
  step(seconds,instant=false){
    if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid light step');
    const {aim,current,direction}=this;
    const snap=instant||Math.abs(aim.x-current.x)+Math.abs(aim.y-current.y)<.001;
    current.x=snap?aim.x:damp(current.x,aim.x,24,seconds);
    current.y=snap?aim.y:damp(current.y,aim.y,24,seconds);
    direction.set(current.x*1.45,.055+current.y*1.35,1.-current.x*current.x*.88).normalize();
    return !snap
  }
}

export function contactMaterial(entry){
  const id=entry.id.toLowerCase();
  if(/leather|carpet|fabric|cotton|moss|grass|snow/.test(id))return 'cloth';
  if(/metal|iron|steel/.test(id))return 'metal';
  if(/wood|planks|bark/.test(id))return 'wood';
  switch(entry.category){
    case 'Metall':return 'metal';
    case 'Rinde':case 'Holz':case 'Parkett':case 'Kunststoff':return 'wood';
    case 'Keramik':case 'Fliesen':return 'glass';
    case 'Stoff':case 'Teppich':case 'Leder':case 'Papier':case 'M\u00f6bel':
    case 'Moos':case 'Pflanzen':case 'Waldboden':case 'Winter':case 'Erde':return 'cloth';
    default:return 'stone'
  }
}

// Borrow a mixer and optional haptics only after the user opts in.
// At most five taps and one rub buffer are cached by that mixer.
export function materialContact(mixer,{haptics,interval=75}={}){
  if(!Number.isFinite(interval)||interval<0)throw RangeError('Invalid contact interval');
  let last=-Infinity;
  return (entry,position=.5,stroke=0,time=performance.now())=>{
    if(!Number.isFinite(position+stroke+time)||stroke<0)throw RangeError('Invalid sample gesture');
    if(stroke&&time-last<interval)return null;
    last=time;position=clamp(position);
    const type=contactMaterial(entry);
    const surface=type==='cloth'?'carpet':type==='glass'?'stone':type;
    haptics?.impact(stroke?2.3:5,surface);haptics?.frame();
    const key='salt/preview/'+(stroke?'rub':type);
    if(!mixer.has(key))mixer.add(key,synthesize(mixer.context,{kind:'contact',seed:33,
      material:stroke?'cloth':type,size:stroke?.63:1.55,strength:.89,volume:.84}));
    const pitch=stroke?({wood:1,metal:1.35,glass:1.6,cloth:.64,stone:1.12}[type]):1;
    return mixer.play(key,{volume:stroke?clamp(stroke*.013,.08,.28):.72,pitch:pitch*(.9+.2*position)})
  }
}
