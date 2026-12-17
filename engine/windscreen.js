// The glass, the two shoes and their displaced water share a local chart in metres.
// The camera can turn independently of the car. Nothing here uses screen UVs.
import {
  BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Float32BufferAttribute,Group,
  InstancedBufferAttribute,InstancedBufferGeometry,Mesh,ShaderMaterial,
  Vector3,Vector4
} from 'three';
import {TAU,clamp,lerp,random} from './math.js';

const attr=(size,n)=>new InstancedBufferAttribute(new Float32Array(size*n),size);
const output=`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

// phase.x is time since departure from the cowl, y the duration of both strokes.
// z is time parked between this cycle and the last, w the previous stroke duration.
// Keeping this information across gear changes avoids moving an old wipe mark.
function motor(phase,slip){
  let wait=0;
  return (dt,rain)=>{
    const delay=(phase.y ? .145 : .32)+(phase.y?4.7:1.75)*(1-rain)**2;
    if(rain<.035){wait=0;phase.x=Math.min(32,phase.x+dt)}
    else while(dt>0){
      const remaining=Math.max(0,phase.y-phase.x),pause=(1-wait)*delay;
      if(dt<remaining+pause){
        wait+=Math.max(0,dt-remaining)/delay;
        phase.x+=dt;break
      }
      dt-=remaining+pause;wait=0;slip.w+=2;
      phase.set(0,1.405-.49*rain,phase.x+remaining+pause-phase.y,phase.y)
    }
    const p=phase.y?Math.min(1,phase.x/phase.y):1;
    return .5-.5*Math.cos(TAU*p)
  }
}

const wipe=`
uniform vec4 chart,phase,driver,passenger;
uniform float water;
// time of first contact as a fraction of a full cycle, clearance, arc radius
vec3 contact(vec2 p,vec4 shoe){
  float rest=chart.w;
  vec2 d=p-vec2(shoe.x,chart.z);
  float r=length(d),a=atan(d.y,-d.x);
  float margin=min(min(r-shoe.y,shoe.z-r),r*min(a-rest,shoe.w-a));
  float t=acos(clamp(1.-2.*(a-rest)/(shoe.w-rest),-1.,1.))*.15915494;
  return vec3(t,margin,r);
}
float since(vec3 hit){
  float outTime=phase.y*hit.x, backTime=phase.y-outTime;
  return phase.x>=backTime ? phase.x-backTime :
    (phase.x>=outTime ? phase.x-outTime : phase.x+phase.z+phase.w*hit.x);
}`;

// Clear glass has a faint cooler sun band and a feathered black ceramic edge.
// Interpolate the two angular coordinates across the glass. Only evaluate the
// time and fine concentric residue per fragment in wet weather.
const filmVertex=wipe+`
varying vec3 first,second;
varying vec4 tint;
uniform vec3 saltHorizon;
void main(){
  vec2 p=uv*vec2(2.*chart.x,chart.y)-vec2(chart.x,0.);
  first=contact(p,driver);second=contact(p,passenger);
  float band=smoothstep(.78,1.,uv.y);
  float dist=min(chart.x-abs(p.x),min(p.y,chart.y-p.y));
  float edge=1.-smoothstep(.007,.027,dist);
  vec3 blue=saltHorizon*vec3(.29,.50,.61);
  tint=vec4(mix(blue,vec3(.005,.007,.008),edge),.009+.083*band+.92*edge);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`;
const filmFragment=wipe+`
varying vec3 first,second;
varying vec4 tint;
vec2 trail(vec3 hit){
  float fresh=1.-smoothstep(.01,.63,since(hit));
  float arc=smoothstep(-.003,.003,hit.y);
  float boundary=1.-smoothstep(.001,.008,abs(hit.y));
  float fine=1.-smoothstep(.0008,.0022,fwidth(hit.z));
  float comb=.50+.24*sin(hit.z*516.)+.26*fine*sin(hit.z*2426.);
  return vec2(arc*fresh*(.015+.074*comb*comb),boundary*(.022+.063*fresh));
}
void main(){
  vec4 c=tint;
  if(water>.001){
    vec2 residue=max(trail(first),trail(second));
    float haze=water*(.009+residue.x+residue.y);
    c.rgb=mix(c.rgb,vec3(.55,.65,.71),haze*2.);
    c.a+=haze*(1.-c.a);
  }
  gl_FragColor=c;
  ${output}
}`;

function glass(lean,sample){
  const nx=lean?36:68,ny=lean?20:36;
  const g=new BufferGeometry(),uv=[],indices=[];
  // Extra rings at the border keep the black edge thin even on the lean path.
  const pad=(i,n)=>i===0?-.006:i===n?1.006:lerp(.011,.989,(i-1)/(n-2));
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const a=uv.length/2,b=a+nx+1;
    uv.push(pad(i,nx),pad(j,ny));
    if(i<nx&&j<ny)indices.push(a,b,a+1,b,b+1,a+1)
  }
  g.setIndex(indices);g.setAttribute('uv',new Float32BufferAttribute(uv,2));
  const pos=new BufferAttribute(new Float32Array(uv.length/2*3),3),p=new Vector3();
  g.setAttribute('position',pos);
  return {g,fit(style){
    for(let i=0;i<pos.count;i++){
      sample(style,uv[i*2]*2-1,uv[i*2+1],p);p.toArray(pos.array,i*3)
    }
    pos.needsUpdate=true;g.computeBoundingSphere()
  }}
}

// A tangent frame per bead is sampled on a model change only. A quad covers
// just the cap and its tail. Wind varies the slip velocity continuously, so a
// change in speed cannot jump all the water back to the start of its travel.
const beadsVertex=wipe+`
attribute vec3 centre,across,upGlass;
attribute vec4 bead;
uniform vec4 slip;
varying vec3 inWater,axisX,axisY;
varying vec4 lens;
varying vec3 effect;
void main(){
  float seed=bead.w;
  vec3 hash=fract(seed*vec3(19.49,67.17,143.29));
  float heavy=smoothstep(.0022,.0049,bead.z);
  float wind=slip.z;
  float life=fract(seed+slip.x*(.09+.28*hash.x));
  float grow=smoothstep(0.,.042,life)*(1.-smoothstep(.88,1.,life));
  float wobble=sin(seed*58.+slip.x*3.1);
  float run=fract(hash.z+slip.y*(.33+.94*hash.x));
  float edge=smoothstep(.0,.13,run)*(1.-smoothstep(.87,1.,run));
  float rolling=heavy*heavy;
  vec2 shift=vec2(.00033*wind*wobble+.0022*rolling*sin(run*8.+seed*21.),
                  (run-.5)*(.00065+.062*rolling));
  vec2 p=bead.xy+shift;
  vec3 a=contact(p,driver),b=contact(p,passenger);
  float age=min(a.y>0.?since(a):32.,b.y>0.?since(b):32.);
  // Keep the previous return's impact pattern until the outward lip arrives.
  // Each half-stroke seeds new landings. The seed is stable throughout parking.
  float stroke=slip.w-(age>phase.x?2.:(phase.x-age<.5*phase.y?1.:0.));
  vec2 landing=fract(hash.xy+vec2(.5823,.8511)*stroke*(.28+hash.z));
  float swept=1.-step(32.,age);
  shift+=(landing-.5)*.0046*swept;
  float delay=mix(hash.y,landing.y,swept);
  float start=(.035+1.39*delay*delay+.42*heavy)/(.25+.75*water);
  float refill=smoothstep(start,start+.075,age);
  float live=grow*mix(1.,edge,rolling)*refill*smoothstep(hash.z*.94,hash.z*.94+.06,water);
  float radius=bead.z*(.67+.33*water)*sqrt(live);
  float margin=min(chart.x-abs(p.x),min(p.y,chart.y-p.y));
  if(radius<.00012||margin<.003+1.7*radius){gl_Position=vec4(2.,2.,2.,1.);return;}

  float tail=rolling*(3.3+6.4*hash.y)*abs(1.-1.86*wind);
  float facing=wind>.5376?-1.:1.;
  float room=facing>0.?chart.y-p.y:p.y;
  tail=min(tail,max(0.,room/(radius*(1.16+.54*heavy))-1.25));
  vec2 q=vec2(position.x*1.25,position.y*1.25+tail*(position.y*.5+.5));
  vec2 cap=q*vec2(.97-.14*heavy,facing*(1.16+.54*heavy));
  vec2 delta=shift+cap*radius;
  vec3 world=(modelMatrix*vec4(centre+across*delta.x+upGlass*delta.y,1.)).xyz;
  axisX=normalize(mat3(modelMatrix)*across);
  vec3 normalOut=normalize(cross(axisX,mat3(modelMatrix)*upGlass));
  axisY=cross(normalOut,axisX);
  inWater=refract(normalize(world-cameraPosition),-normalOut,.7502);
  lens=vec4(q,tail,facing);
  effect=vec3(hash.x,.82+.18*seed,smoothstep(.00024,.0013,radius));
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;
const beadsFragment=`
varying vec3 inWater,axisX,axisY;
varying vec4 lens;
varying vec3 effect;
uniform vec3 saltSun,saltEnergy,saltHorizon,saltZenith,saltGround;
uniform float evening;
#ifdef PICTURE
  uniform sampler2D saltEnv;
  uniform float saltEnvTurn;
#endif

vec3 outside(vec3 ray){
  vec3 sky=mix(saltHorizon,saltZenith,smoothstep(0.,.82,ray.y));
  vec3 c=mix(.37*saltGround,sky,smoothstep(-.058,.09,ray.y));
  #ifdef PICTURE
    vec2 uv=vec2(.5+saltEnvTurn+.15915494*atan(ray.z,ray.x),.5+.31830989*asin(clamp(ray.y,-1.,1.)));
    c=mix(c,textureLod(saltEnv,uv,2.).rgb,.46-.29*evening);
  #endif
  return c+saltEnergy*pow(max(0.,dot(ray,saltSun)),126.)*.42;
}

void main(){
  vec2 q=lens.xy;
  q.x-=sin(q.y*1.53+effect.x*27.)*.081*clamp(q.y,0.,1.3);
  float d=length(q),aa=clamp(.65*fwidth(d),.045,.52);
  float body=1.-smoothstep(1.-aa,1.+aa,d);
  float width=(1.-smoothstep(.0,max(.01,lens.z),q.y))*smoothstep(.37,.95,q.y);
  float thread=width*(1.-smoothstep(.065,.16+aa*.65,abs(q.x)));
  if(body+thread<.012)discard;

  // Refraction through a flat inner surface and a convex water/air interface.
  // Outside the critical angle the dark rim catches an internal reflection.
  vec3 normalOut=cross(axisX,axisY);
  vec2 n=q*min(.88,.965/max(.001,d))*vec2(1.,lens.w);
  vec3 cap=normalOut*sqrt(1.-dot(n,n))+n.x*axisX+n.y*axisY;
  vec3 outgoing=refract(inWater,-cap,1.333);
  float trans=step(.5,dot(outgoing,outgoing))*step(0.,dot(inWater,cap));
  vec3 ray=mix(reflect(inWater,cap),outgoing,trans);
  vec3 c=outside(ray)*mix(.09,.84,trans);

  // The lower caustic, sharp sky pin and occasional sodium reflection are
  // intentionally smaller than the drop. Keep its central lens transparent.
  vec2 l=vec2(q.x,q.y*lens.w);
  vec2 h=l-vec2(-.26+.26*effect.x,.49);
  float pin=exp2(-dot(h,h)*mix(12.,44.,effect.z));
  float arc=smoothstep(.19,.62,-l.y)*exp2(-61.*(d-.73)*(d-.73));
  float lamp=evening*smoothstep(.72,.99,effect.x);
  c+=mix(vec3(.81,1.,1.15),vec3(1.,.51,.17),lamp)*
     ((2.65+lamp*3.)*pin+(.28+lamp*.46)*arc);
  float rim=smoothstep(.54,.91,d);
  float alpha=body*(.17+.28*rim+.16*(1.-trans)+.47*pin+.19*arc);
  c=mix(c,vec3(.36,.48,.54),thread);
  gl_FragColor=vec4(c,min(.93,alpha+.28*thread)*effect.y);
  ${output}
}`;

function drops(lean,pane,half,height,n,seed){
  const large=Math.round(n/40),rand=random(seed);
  const g=new InstancedBufferGeometry(),centres=attr(3,n),across=attr(3,n),along=attr(3,n),beads=attr(4,n);
  g.setIndex([0,2,1,0,3,2]);
  g.setAttribute('position',new Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
  g.setAttribute('centre',centres);g.setAttribute('across',across);
  g.setAttribute('upGlass',along);g.setAttribute('bead',beads);g.instanceCount=n;
  for(let i=0;i<n;i++){
    const r=i<large ? .00325+.002*rand():(.00068+.00265*rand()**2.5)*(lean?1.12:1);
    beads.setXYZW(i,(rand()*2-1)*(half-.009),.008+rand()*(height-.016),r,rand())
  }
  const p=new Vector3(),t=new Vector3();
  return {g,fit(style){
    for(let i=0;i<n;i++){
      const x=beads.getX(i),y=beads.getY(i);
      pane(style,x,y,p);p.toArray(centres.array,i*3);
      pane(style,x+.001,y,t).sub(p).multiplyScalar(1000).toArray(across.array,i*3);
      pane(style,x,y+.001,t).sub(p).multiplyScalar(1000).toArray(along.array,i*3)
    }
    centres.needsUpdate=across.needsUpdate=along.needsUpdate=true
  }}
}

// One opaque draw for both wipers. Sweep the sprung strip, end caps, hinge,
// dogleg and spindle along the same curved pane as the water above.
const bladeVertex=`
attribute float coat;
varying float finish;
varying vec3 world;
void main(){
  finish=coat;
  world=(modelMatrix*vec4(position,1.)).xyz;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;
const bladeFragment=`
varying float finish;
varying vec3 world;
uniform vec3 saltHorizon,saltZenith;
void main(){
  vec3 n=normalize(cross(dFdx(world),dFdy(world)));
  vec3 ray=reflect(normalize(world-cameraPosition),n);
  float glint=smoothstep(.57,.98,ray.y);
  vec3 sky=mix(saltHorizon,saltZenith,glint);
  gl_FragColor=vec4(vec3(.002)+sky*finish*(.3+1.6*glint),1.);
  ${output}
}`;
function blades(lean,pane,shoes,park,base,lift){
  const g=new BufferGeometry(),sections=[],coat=[],index=[],offsets=[];
  // Section layout: radius, lateral offset, half width, inner and outer relief.
  function rail(shade,profile){
    let a=coat.length;
    index.push(a,a+2,a+1,a,a+3,a+2);
    for(const [r,w,d,h,H] of profile){
      const b=coat.length;
      sections.push(r,w-d,h,r,w+d,h,r,w+d,H,r,w-d,H);coat.push(shade,shade,shade,shade);
      if(b>a)for(let k=0;k<4;k++){
        const c=b+k,e=b+(k+1)%4;index.push(c-4,e-4,e,c-4,e,c)
      }
    }
    a=coat.length-4;index.push(a,a+1,a+2,a,a+2,a+3)
  }
  for(const shoe of shoes){
    const from=shoe.y,to=shoe.z,m=(from+to)/2,n=lean?9:15;
    const lip=[],spine=[],edge=[];
    for(let i=0;i<=n;i++){
      const r=lerp(from,to,i/n),arch=Math.sin(Math.PI*i/n);
      lip.push([r,0,.00185,.001,.008]);
      spine.push([r,0,.0048+.0016*arch,.007,.012+.005*arch]);
      edge.push([r,.0052+.0016*arch,.00053,.009,.011])
    }
    rail(.005,lip);rail(.018,spine);rail(.12,edge);
    for(const r of [from+.007,to-.007]){
      rail(.009,[[r-.007,0,.0056,.005,.014],[r+.007,0,.0056,.005,.014]])
    }
    rail(.012,[[m-.042,0,.007,.011,.021],[m-.029,0,.009,.011,.028],
      [m+.021,0,.009,.011,.028],[m+.038,0,.006,.011,.019]]);
    rail(.023,[[.001,0,.012,.011,.032],[.052,0,.012,.014,.032],
      [.105,-.004,.008,.014,.026],[m-.124,-.012,.005,.013,.024],
      [m-.076,-.013,.005,.015,.025],[m-.019,-.002,.005,.021,.029]]);
    rail(.009,[[-.012,0,.010,.005,.034],[0,0,.016,.005,.036],[.019,0,.012,.005,.034]]);
    rail(.084,[[m-.014,0,.0097,.019,.024],[m-.005,0,.0097,.019,.024]]);
    offsets.push(coat.length)
  }
  const pos=new BufferAttribute(new Float32Array(sections.length),3).setUsage(DynamicDrawUsage);
  g.setIndex(index);g.setAttribute('position',pos);g.setAttribute('coat',new Float32BufferAttribute(coat,1));
  const p=new Vector3();
  return {g,fit(style,t){
    let i=0;
    for(let k=0;k<shoes.length;k++){
      const shoe=shoes[k],a=lerp(park,shoe.w,t),s=Math.sin(a),c=Math.cos(a);
      for(;i<offsets[k];i++){
        const r=sections[i*3],w=sections[i*3+1],h=sections[i*3+2];
        const x=shoe.x-r*c+w*s,y=base+r*s+w*c;
        pane(style,x,y,p);
        lift(p,h,x,y,style);
        pos.setXYZ(i,p.x,p.y,p.z)
      }
    }
    pos.needsUpdate=true
  }}
}

const forward=(p,h)=>{p.z+=h};

// Metres, +Y up, +Z ahead. Dimensions describe the chart on the glass,
// not necessarily its projected outer bounds. Mounts are copied once.
export function createWindscreen({
  root,lighting,lean=false,width=1.5,height=.84,base=.017,park=.038,
  pane:sample,lift=forward,wipers,count=lean?3776:7376,seed=0xd09,style:initial=0
}={}){
  if(root!=null&&!root.isObject3D)throw TypeError('Expected an Object3D root');
  if(![width,height,base,park].every(Number.isFinite)||width<.8||height<.5||
    base<0||base>=height||park<0||park>=Math.PI)
    throw RangeError('Invalid windscreen dimensions or park angle');
  if(!Number.isInteger(count)||count<1||count>65536||!Number.isInteger(seed))
    throw RangeError('Expected 1..65536 drops and an integer seed');
  const half=width*.5,span=Math.min(.48*width,.89*(height-base));
  if(sample===undefined)sample=(_,u,v,p)=>p.set(half*u,height*v,0);
  if(typeof sample!=='function'||typeof lift!=='function')
    throw TypeError('Expected a pane sampler and blade offset function');
  if(wipers===undefined)wipers=[[.4*width,.092,span,1.654],[-.06*width,.096,.84*span,1.835]];
  if(!Array.isArray(wipers)||wipers.length!==2)throw RangeError('Expected two wiper mounts');
  const shoes=Array.from(wipers,w=>{
    if(!Array.isArray(w)||w.length!==4||![...w].every(Number.isFinite)||
      Math.abs(w[0])>half||w[1]<0||w[2]-w[1]<.04||w[3]<=park||w[3]>=Math.PI)
      throw RangeError('Invalid wiper pivot, radii or angle');
    return new Vector4(...w)
  });
  const pane=(style,x,y,out)=>{sample(style,x/half,y/height,out);return out};
  const glasswork=new Group(),film=glass(lean,sample),spray=drops(lean,pane,half,height,count,seed);
  const pair=blades(lean,pane,shoes,park,base,lift);
  glasswork.name='Windscreen';
  const env=lighting?.uniforms,phase=new Vector4(32,0,32,0),slip=new Vector4(0,0,0,0),drive=motor(phase,slip);
  const U=value=>({value}),uniforms={
    chart:U(new Vector4(half,height,base,park)),
    phase:U(phase),driver:U(shoes[0]),passenger:U(shoes[1]),slip:U(slip),
    water:U(0),evening:U(0),saltEnv:env?.saltEnv??U(null),saltEnvTurn:env?.saltEnvTurn??U(0),
    saltSun:env?.saltSun??U(new Vector3(0,1,0)),saltEnergy:env?.saltEnergy??U(new Vector3(.9,.9,.8)),
    saltGround:env?.saltGround??U(new Vector3(.37,.31,.32)),saltZenith:env?.saltZenith??U(new Vector3(.31,.53,.74)),
    saltHorizon:env?.saltHorizon??U(new Vector3(.86,.95,1.04))
  };
  function add(name,g,vertexShader,fragmentShader,order,defines={}){
    const material=new ShaderMaterial({name,vertexShader,fragmentShader,defines,uniforms,
      transparent:order>0,depthWrite:order===0,side:DoubleSide,forceSinglePass:true});
    const mesh=new Mesh(g,material);mesh.name=name;mesh.renderOrder=order;mesh.frustumCulled=false;
    glasswork.add(mesh);return mesh
  }
  const arms=add('Wipers',pair.g,bladeVertex,bladeFragment,0);
  const windowMesh=add('Glass',film.g,filmVertex,filmFragment,81);
  const rainMesh=add('Raindrops',spray.g,beadsVertex,beadsFragment,82,
    uniforms.saltEnv.value&&!lean?{PICTURE:1}:{});
  let body,last=-1,previous,disposed=false;
  function update({time,dt,style=initial,speed=0,evening=0,rain=0}={}){
    if(disposed)return;
    const step=dt??(time===undefined||previous===undefined?0:time-previous);
    if((time!==undefined&&!Number.isFinite(time))||!Number.isFinite(step)||!Number.isFinite(style)||!Number.isFinite(+evening)||
       !Number.isFinite(speed)||!Number.isFinite(rain))throw RangeError('Invalid windscreen frame');
    const elapsed=clamp(step,0,1);
    previous=time;
    const changed=body!==style;
    if(changed){
      body=style;film.fit(style);spray.fit(style);
      pair.g.boundingSphere=film.g.boundingSphere.clone();spray.g.boundingSphere=film.g.boundingSphere.clone()
    }
    rain=clamp(rain);
    const t=drive(elapsed,rain);
    if(changed||last!==t){pair.fit(style,t);last=t}
    uniforms.evening.value=clamp(+evening);
    uniforms.water.value=Math.max(rain,uniforms.water.value-elapsed*.53);
    rainMesh.visible=uniforms.water.value>.001;
    if(rainMesh.visible){
      const wind=clamp(Math.abs(speed)/22);
      slip.x+=elapsed;slip.y+=elapsed*(-1+1.86*wind);slip.z=wind
    }
  }
  function dispose(){
    if(disposed)return;
    disposed=true;glasswork.removeFromParent();
    for(const mesh of [arms,windowMesh,rainMesh]){mesh.geometry.dispose();mesh.material.dispose()}
    glasswork.clear()
  }
  update();root?.add(glasswork);
  return {group:glasswork,update,dispose,
    clear(){uniforms.water.value=0;rainMesh.visible=false},
    get wet(){return rainMesh.visible},
    get stroke(){return phase.x>=phase.y?0:phase.x<.5*phase.y?1:-1},
    get strokeDuration(){return phase.y*.5}
  }
}
