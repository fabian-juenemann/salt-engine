import * as T from 'three';
import {previewShadows,studioEnvironment,lampSpill,PreviewOrbit,previewHit} from '../engine/asset-preview.js';
import {studioBackdrop} from '../engine/studio-light.js';
import {Stage} from '../engine/runtime.js';
import {makeSurface} from '../engine/surface-recipe.js';
import {clamp,lerp} from '../engine/math.js';

// Low-cost studio cyclorama with a diffuse window projected across it.
const wall=`
  float scatter(vec2 p) {
    return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));
  }
  vec3 wallLight(vec2 uv) {
    vec2 p=uv-vec2(.38,.56);
    float d=dot(p,p*vec2(1.6,.68));
    float glow=exp(-d*3.1);
    float x=uv.x+.31*uv.y;
    float bars=.55+.45*sin(uv.y*26.-uv.x*10.);
    float window=(1.-smoothstep(.15,.42,abs(x-.39)))*smoothstep(.37,.99,uv.y);
    vec3 outLight=mix(vec3(.006,.011,.014),vec3(.034,.083,.086),glow);
    outLight+=window*vec3( .173,.095,.032)*(.51+.49*bars);
    return outLight*(.983+.034*scatter(gl_FragCoord.xy));
  }
`;
function bench(stage){
  const scene=stage.scene;
  const back=studioBackdrop(stage,{name:'Workshop wall',
    vertexShader:`varying vec2 vUV;
      void main(){vUV=uv;gl_Position=vec4(position.xy,1.,1.);}`,
    fragmentShader:`varying vec2 vUV;
      ${wall}
      void main(){
        gl_FragColor=vec4(wallLight(vUV),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  scene.add(back);

  const top=stage.own(makeSurface({
    kind:'wood',size:[256,192],color:'#6e432d',accent:'#271b16',roughness:.48,
    seed:97,repeat:[4,7],relief:.49
  },{anisotropy:4}));
  const aperture=new T.Vector2(),shade={value:1};
  top.material.customProgramCacheKey=()=> 'salt-bench-1';
  top.material.onBeforeCompile=shader=>{
    shader.uniforms.benchSize={value:aperture};
    shader.uniforms.frameSize={value:stage.dimensions};
    shader.uniforms.shade=shade;
    shader.vertexShader='varying vec2 bench;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nbench=vec2(position.x,-position.y);');
    shader.fragmentShader=`
      varying vec2 bench;
      uniform vec2 frameSize,benchSize;
      uniform float shade;
      ${wall}
      `+shader.fragmentShader.replace('#include <opaque_fragment>',`
        vec2 st=gl_FragCoord.xy/frameSize;
        float z=dot(bench,normalize(cameraPosition.xz));
        vec2 delta=max(abs(bench)-benchSize,0.);
        float ao=1.-.86*exp(-7.*dot(delta,delta))*shade;
        float spot=exp(-.073*dot(bench,bench));
        float bar=sin(4.6*bench.x+8.2*bench.y+.65)*.5+.5;
        float sun=smoothstep(.03,1.,abs(bench.x)-.95)*(.48+.84*bar);
        float edge=smoothstep(-3.1,-1.32,z);
        outgoingLight*=ao*spot*(.38+.76*sun);
        outgoingLight=mix(wallLight(st),outgoingLight,edge);
        #include <opaque_fragment>
      `)
  };
  const plane=new T.Mesh(stage.own(new T.PlaneGeometry(22,22)),top.material);
  plane.rotation.x=-Math.PI*.5;plane.receiveShadow=true;scene.add(plane);
  return {aperture,shade}
}

function lamps(stage){
  const {scene,renderer}=stage;
  const key=new T.DirectionalLight(0xffe5c4,2.53);
  const rim=new T.DirectionalLight(0xffca98,2.14);
  const sky=new T.HemisphereLight(0xd4e7ff,0x383023,.29);
  key.position.set(-3.85,4.1,3.8);key.target.position.set(0,.63,0);
  stage.own(previewShadows(renderer,key,{size:stage.width<650?1024:1536,frame:[-2.75,2.75,-2.3,2.4,.7,12],
    normalBias:.0016,bias:-.00014,radius:3.1}));
  rim.position.set(2.4,2.8,-3.3);scene.add(key,key.target,rim,sky);
  const env=stage.own(studioEnvironment(renderer,scene,{blur:.023,intensity:.48,rotation:.23}));
  return ()=>{env.refresh();renderer.shadowMap.needsUpdate=true}
}

function spill(stage){
  const lamps=stage.own(lampSpill());
  return {eye:lamps.make(.132,.132,0x24ffc9,.19),scale:lamps.make(.508,.152,0xff8829,.108)}
}
const homes={studio:[-.44,.209,1,0],detail:[.21,.097,2.1,0],parts:[-.96,.31,.81,1]};
const radioDepth=[-.186,-.094,.020,.132,.231];

export function createView(canvas,{onContext,onActivity,onSample}={}){
  const dpr=clamp(devicePixelRatio||1,1,2);
  const stage=new Stage({canvas,antialias:true,continuous:false,offscreen:true,measure:true,
    maxScale:dpr,scale:dpr,minScale:.75,minFps:36});
  const {camera,renderer,scene}=stage;
  renderer.toneMappingExposure=.796;
  camera.fov=27;camera.near=.03;camera.far=60;camera.updateProjectionMatrix();
  const pivot=new T.Group();scene.add(pivot);
  const desk=bench(stage),restore=lamps(stage),glow=spill(stage);
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const ray=new T.Raycaster(),base=new T.Vector3(),size=base.clone();
  const local=new T.Vector3(),tmp=new T.Matrix4(),center=new T.Vector3();
  const orbit=new PreviewOrbit(homes.studio),{target,state,goal}=orbit;
  let model,positions=[],mode='studio',scale=1,current,focusPoint=null,initial=true,rig=null;
  let previous=-1,travel=false,travelTime=0,sector=null,zero=0,aperture=1;
  function location(row,out){
    const m=row.mesh;m.geometry.boundingBox.getCenter(out);
    if(m.isInstancedMesh){m.getMatrixAt(row.instance,tmp);out.applyMatrix4(tmp)}
    return out.applyMatrix4(m.matrixWorld)
  }
  function focus(row){
    current=row;
    if(mode==='detail'&&row){
      pivot.updateMatrixWorld(true);
      location(row,target);
      if(focusPoint)target.copy(focusPoint);
      else if(state[3]){
        const pos=positions.find(p=>p.m===row.mesh);
        if(pos)target.addScaledVector(pos.delta,-state[3]*scale)
      }
      const m=row.mesh;
      const radius=m.geometry.boundingSphere?.radius??0;
      const span=radius*m.matrixWorld.getMaxScaleOnAxis()*(m.isInstancedMesh?tmp.getMaxScaleOnAxis():1);
      goal[2]=clamp(2.6-span*.58,1.8,2.52);
      if(!m.isInstancedMesh&&m.material.side===T.FrontSide&&m.geometry.type==='PlaneGeometry'){
        const toward=m.getWorldDirection(local);
        if(toward.z<-.6)goal[0]=Math.PI-.21
      }
      if(target.z<-.39*size.z)goal[0]=Math.PI-.21;
      else if(target.z>.39*size.z&&Math.cos(goal[0])<0)goal[0]=.21
    }
    stage.request()
  }
  function view(name,instant=false){
    mode=name;travel=false;canvas.parentElement.dataset.mode=mode;
    const preset=homes[name];
    for(let i=0;i<4;i++)goal[i]=preset[i];
    target.copy(base);
    if(mode==='detail'&&current){
      focus(current);
      target.z=clamp(target.z,-size.z/2,size.z/2)
    }
    if(instant||motion.matches)orbit.step(0,true);
    stage.request()
  }
  function attach(next,selected,keep=false){
    model=next;
    const {min,max}=model.stats.bounds;
    base.set(0,0,0);size.fromArray(max).sub(center.fromArray(min));
    scale=3.45/Math.max(size.x,size.y,size.z);size.multiplyScalar(scale);
    base.y=.505*size.y;
    desk.aperture.set(.415*size.x,.335*size.z);
    const root=model.asset.root;
    pivot.clear();pivot.add(root);pivot.scale.setScalar(scale);
    pivot.position.set(-.5*(max[0]+min[0])*scale,-min[1]*scale+(size.y<.03?.004:0),-.5*(max[2]+min[2])*scale);
    pivot.updateMatrixWorld(true);
    positions=[];previous=-1;
    const radio=model.receiver;
    const named=name=>model.meshRefs.find(r=>r.name===name&&!r.mesh.isInstancedMesh)?.mesh;
    rig=radio?named('Zeiger'):null;
    sector=radio?named('Fächer'):null;
    if(rig)zero=rig.position.x;
    if(sector)aperture=sector.scale.x;
    const unique=new Set();
    for(const row of model.meshRefs){
      const m=row.mesh;
      if(unique.has(m))continue;unique.add(m);
      const n=Number(row.path.match(/\d+/)[0]);
      const origin=m.position.clone(),delta=new T.Vector3();
      if(radio&&radioDepth[n]!==undefined){
        delta.set(0,n===4?.037:0,radioDepth[n])
      }else{
        location(row,delta).sub(base).multiplyScalar(.62/scale);
        if(m.parent!==root)delta.set(0,0,0)
      }
      positions.push({m,origin,delta});
      if(radio&&m.parent===root&&m.material.emissive?.getHex()&&m.material.emissiveIntensity){
        const lamp=row.name==='Magisches Auge'?glow.eye:row.name==='Senderskala'?glow.scale:null;
        if(lamp&&!lamp.parent){
          const at=origin.clone();at.z+=lamp===glow.eye?.0064:.0043;
          pivot.add(lamp);positions.push({m:lamp,origin:at,delta})
        }
      }
    }
    current=selected;focusPoint=null;
    if(!keep){
      view('studio',true);
      if(initial&&!motion.matches){state[0]=-.81;state[1]=.31;state[2]=.84}
    }else if(mode==='detail')focus(current);
    initial=false;
    renderer.shadowMap.needsUpdate=true;stage.request()
  }
  function pose(dt){
    if(!model)return;
    const seconds=dt||.016;
    if(travel){
      travelTime+=seconds;
      goal[0]=-.32+Math.sin(travelTime*.58)*.76;
      goal[1]=.165+.07*Math.cos(travelTime*.9)
    }
    const moving=orbit.step(seconds,motion.matches)||travel;
    const [,,zoom,spread]=state;
    if(spread!==previous){
      previous=spread;
      for(const row of positions)row.m.position.copy(row.origin).addScaledVector(row.delta,spread);
      if(rig)rig.position.x=rig.userData.tune??rig.position.x;
      desk.shade.value=1-.77*spread;renderer.shadowMap.needsUpdate=true
    }
    const a=stage.width/stage.height,k=Math.tan(camera.fov*Math.PI/360);
    const wantW=Math.max(.55,Math.min(1.04*size.x+.42*size.z,4.14));
    const wantH=Math.max(size.y+.186*size.z,Math.min(1.36,.62*size.z),.42);
    const framing=lerp(.966,.84,clamp((a-.68)/.65));
    const distance=Math.max(wantW/(a*framing),wantH/.799)/(2*k*zoom)+.41*size.z;
    orbit.pose(camera,distance,.07);
    if(moving)stage.request();
    onSample?.({moving,mode,spread,travel})
  }
  stage.onContext=lost=>{if(!lost)restore();onContext?.(lost)};
  stage.onActivity=onActivity;
  stage.start(pose);
  const turn=(x,y)=>{
    travel=false;orbit.turn(x,y,-.06,1.27);
    stage.request()
  };
  const zoom=factor=>{goal[2]=clamp(goal[2]*factor,.65,4.35);stage.request()};
  function pick(x,y){
    if(!model)return;
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera({x:(x-rect.left)*2/rect.width-1,y:1-(y-rect.top)*2/rect.height},camera);
    const hit=previewHit(ray.intersectObject(model.asset.root,true));
    if(!hit)return;
    focusPoint=hit.point.clone();
    if(state[3]){
      const pos=positions.find(p=>p.m===hit.object);
      if(pos)focusPoint.addScaledVector(pos.delta,-state[3]*scale)
    }
    return model.row(hit)
  }
  function point(row){
    if(!row)return;
    location(row,local).project(camera);
    return [(.5+local.x*.5)*stage.width,(.5-local.y*.5)*stage.height]
  }
  return {
    stage,attach,view,mode:()=>mode,turn,zoom,pick,point,
    focus(row,hit=false){if(!hit)focusPoint=null;focus(row)},
    tune(dx,strength){
      if(rig){rig.position.x=zero+dx;rig.userData.tune=rig.position.x}
      if(sector)sector.scale.x=aperture*(1+(1-strength)*4.3);
      glow.eye.material.opacity=.035+.17*strength;
      if(rig||sector){renderer.shadowMap.needsUpdate=true;stage.request()}
    },
    move(flag){travel=flag;travelTime=0;stage.request()},
    report(){return {mode,view:state.slice(),moving:travel,submitted:stage.frame,...stage.report()}},
    dispose(){stage.dispose()}
  }
}
