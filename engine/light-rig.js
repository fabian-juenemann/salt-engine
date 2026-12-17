import {
  BackSide,Color,CubeCamera,HalfFloatType,Mesh,PMREMGenerator,Scene,ShaderMaterial,SphereGeometry,Vector3,
  WebGLCubeRenderTarget
} from 'three';
import {smooth} from './math.js';
import {Lighting} from './lighting.js';
import {LightControl} from './light-control.js';
import {directLight} from './light-direction.js';
import {directScene} from './light-director.js';
import {LightCues} from './light-cues.js';
import {scheduleLight} from './light-scheduler.js';

export {INTENTS} from './light-direction.js';

const luma=c=>.2126*c.r+.7152*c.g+.0722*c.b;
const tintOf=new Color();
const mix=(a,b,t)=>t===1?b:a+(b-a)*t;
// Sun energy before and after the warm tint of a look. A light that nothing
// writes each frame would otherwise receive the tint again and again.
const TINTED=new WeakMap();

// Mirror Salt's live daylight and sky uniforms onto standard Three.js lights,
// fog and optional LensGlare descriptors without allocating per frame.
export function syncThreeLights(source,targets={},options={}){
  const lighting=source?.light?.uniforms?source.light:source;
  const u=lighting?.uniforms;
  if(!u?.saltSun||!u.saltEnergy||!u.saltZenith||!u.saltHorizon||!u.saltGround)
    throw TypeError('Expected a LightRig or Lighting instance');
  const distance=options.distance??60;
  const sunScale=options.sunScale??1;
  const hemiScale=options.hemiScale??1;
  const glareScale=options.glareScale??1;
  const exposure=u.saltExposure?.value??1;
  const sunDir=u.saltSun.value;
  const energy=u.saltEnergy.value,tinted=TINTED.get(energy);
  if(tinted&&energy.equals(tinted.after))energy.copy(tinted.before);
  const sunMax=Math.max(energy.r,energy.g,energy.b,0);
  const lookLights=source?._saltLookLights??lighting?._saltLookLights??null;
  let sunIntensity=sunMax*exposure*sunScale;
  if(targets.sun){
    const sun=targets.sun;
    const tx=sun.target?.position?.x??0,ty=sun.target?.position?.y??0,tz=sun.target?.position?.z??0;
    // A mood fades an override in or out with these weights. A plain look has none.
    const weight=lookLights?.sunWeight??1;
    const minY=lookLights?.minSunIntensity?mix(sunDir.y,Math.max(sunDir.y,0.34),weight):sunDir.y;
    const dLen=Math.hypot(sunDir.x,minY,sunDir.z)||1;
    sun.position.set(tx+(sunDir.x/dLen)*distance,ty+(minY/dLen)*distance,tz+(sunDir.z/dLen)*distance);
    if(sunMax>1e-5)sun.color.setRGB(energy.r/sunMax,energy.g/sunMax,energy.b/sunMax);
    else sun.color.setRGB(1,1,1);
    if(lookLights?.sunColor!==undefined&&weight>0){
      tintOf.set(lookLights.sunColor);
      if(weight===1)sun.color.copy(tintOf);else sun.color.lerp(tintOf,weight);
      sunIntensity=mix(sunIntensity,Math.max(sunIntensity,lookLights.minSunIntensity??0),weight);
      // Warm the light in the air too, so sun shafts match nights lit by practical lamps.
      const night=weight*(1-smooth(0.4,0.8,sunMax));
      if(energy?.lerp&&night>0){
        const memory=tinted??{before:new Color(),after:new Color()};
        memory.before.copy(energy);tintOf.multiplyScalar(0.55);
        if(night===1)energy.copy(tintOf);else energy.lerp(tintOf,night);
        memory.after.copy(energy);
        if(!tinted)TINTED.set(energy,memory);
      }
    }
    sun.intensity=sunIntensity;
  }
  const zenith=u.saltZenith.value,horizon=u.saltHorizon.value,ground=u.saltGround.value;
  const skyR=zenith.r*.55+horizon.r*.45,skyG=zenith.g*.55+horizon.g*.45,skyB=zenith.b*.55+horizon.b*.45;
  const skyMax=Math.max(skyR,skyG,skyB,ground.r,ground.g,ground.b,0);
  let hemiIntensity=skyMax*exposure*hemiScale;
  if(targets.hemi){
    const hemi=targets.hemi;
    const inv=skyMax>1e-5?1/skyMax:0;
    const weight=lookLights?.hemiSkyColor!==undefined?lookLights.hemiWeight??1:0;
    if(weight===1){
      hemi.color.set(lookLights.hemiSkyColor);
      if(lookLights.groundColor!==undefined)hemi.groundColor.set(lookLights.groundColor);
      hemiIntensity=Math.max(hemiIntensity,lookLights.minHemiIntensity??0);
    }else if(inv){
      hemi.color.setRGB(skyR*inv,skyG*inv,skyB*inv);
      hemi.groundColor.setRGB(ground.r*inv,ground.g*inv,ground.b*inv);
    }else{
      hemi.color.setRGB(0,0,0);hemi.groundColor.setRGB(0,0,0);
    }
    if(weight>0&&weight<1){
      hemi.color.lerp(tintOf.set(lookLights.hemiSkyColor),weight);
      if(lookLights.groundColor!==undefined)hemi.groundColor.lerp(tintOf.set(lookLights.groundColor),weight);
      hemiIntensity=mix(hemiIntensity,Math.max(hemiIntensity,lookLights.minHemiIntensity??0),weight);
    }
    hemi.intensity=hemiIntensity;
  }
  if(targets.fog&&u.saltAir){
    if(targets.fog._saltLookFogColor&&options.syncFogColor!==true){
      const lc=targets.fog._saltLookFogColor;
      targets.fog.color.setRGB(lc.r,lc.g,lc.b);
    }else{
      const air=u.saltAir.value;
      targets.fog.color.setRGB(air.r,air.g,air.b);
    }
    if(options.syncFogDensity&&typeof targets.fog.density==='number'&&u.saltHaze){
      targets.fog.density=u.saltHaze.value*(options.fogScale??1);
    }
  }
  if(targets.glare){
    const g=targets.glare;
    if(g.direction?.copy)g.direction.copy(sunDir);
    else g.direction=[sunDir.x,sunDir.y,sunDir.z];
    if(g.color?.copy)g.color.copy(energy);
    else g.color=[energy.r,energy.g,energy.b];
    g.intensity=glareScale*(luma(energy)>1e-5?1:0);
  }
  return {sunIntensity,hemiIntensity};
}

const envVertex=`
varying vec3 vDir;
void main(){
  vDir=position;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}
`;
const envFragment=`
uniform vec3 uZenith,uHorizon,uGround,uSun,uEnergy;
uniform float uExposure,uSunLobe;
varying vec3 vDir;
void main(){
  vec3 d=normalize(vDir);
  float h=d.y;
  vec3 col=h>=0.
    ?mix(uHorizon,uZenith,pow(clamp(h,0.,1.),0.55))
    :mix(uHorizon*0.85,uGround,pow(clamp(-h,0.,1.),0.45));
  float sd=max(0.,dot(d,normalize(uSun)));
  vec3 sunC=min(uEnergy,vec3(6.));
  col+=uSunLobe*sunC*(pow(sd,48.)*0.45+pow(sd,8.)*0.08);
  gl_FragColor=vec4(max(col*uExposure,vec3(0.)),1.);
}
`;

// Reflections for Three.js materials from Salt's live sky. One cube and one PMREM
// target are drawn again in place. scene.environment keeps the same texture, so a
// light change neither allocates textures nor touches any material.
export function syncThreeEnvironment(source,target,options={}){
  const lighting=source?.light?.uniforms?source.light:source;
  const u=lighting?.uniforms;
  if(!u?.saltSun||!u.saltEnergy||!u.saltZenith||!u.saltHorizon||!u.saltGround)
    throw TypeError('Expected a LightRig or Lighting instance');
  const renderer=target?.renderer,scene=target?.scene;
  if(!renderer||!scene)throw TypeError('Expected a Stage or { renderer, scene } target');
  const threshold=options.threshold??0.05;
  const cut=options.cut??0.35;
  const minInterval=options.minInterval??0.15;
  const size=options.size??256;
  const intensity=options.intensity;
  if(!(minInterval>=0&&cut>0&&Number.isInteger(size)&&size>=16&&size<=2048))throw RangeError('Invalid environment options');
  const pmrem=new PMREMGenerator(renderer);
  const cubeTarget=new WebGLCubeRenderTarget(size,{type:HalfFloatType});
  cubeTarget.texture.name='Salt sky cube';
  const cube=new CubeCamera(.1,options.far??2000,cubeTarget);
  const envScene=new Scene();
  const uniforms={
    uZenith:{value:new Color()},uHorizon:{value:new Color()},uGround:{value:new Color()},
    uSun:{value:new Vector3(0,1,0)},uEnergy:{value:new Color()},uExposure:{value:1},
    uSunLobe:{value:options.envSunLobe===false?0:1}
  };
  const geometry=new SphereGeometry(8,16,12);
  const material=new ShaderMaterial({vertexShader:envVertex,fragmentShader:envFragment,uniforms,side:BackSide,depthTest:false,depthWrite:false,toneMapped:false});
  envScene.add(new Mesh(geometry,material));
  const lastZ=new Color(),lastH=new Color(),lastG=new Color(),lastSun=new Vector3();
  let rt=null,lastExp=-1,lastTime=-Infinity,lastCall=NaN,lastFrame=-1,still=false,lastChange=0,stale=false,disposed=false,paused=false,sky=null,count=0;
  const now=()=>Number.isFinite(target.time)?target.time:performance.now()/1000;

  const colorDiff=(a,b)=>Math.max(Math.abs(a.r-b.r),Math.abs(a.g-b.g),Math.abs(a.b-b.b));
  function draw(){
    const clear=renderer.autoClear,color=renderer.autoClearColor,depth=renderer.autoClearDepth;
    renderer.autoClear=renderer.autoClearColor=renderer.autoClearDepth=true;
    try{
      if(sky){
        sky.updateWorldMatrix(true,false);
        cube.position.setFromMatrixPosition(sky.matrixWorld)
      }else cube.position.set(0,0,0);
      cube.update(renderer,sky??envScene);
    }finally{
      renderer.autoClear=clear;renderer.autoClearColor=color;renderer.autoClearDepth=depth
    }
    const first=!rt;
    rt=pmrem.fromCubemap(cubeTarget.texture,rt);
    // Keep an environment that the scene has chosen for itself.
    if(first)scene.environment=rt.texture
  }
  function update(force=false){
    if(disposed||paused)return false;
    const z=u.saltZenith.value,h=u.saltHorizon.value,g=u.saltGround.value,s=u.saltSun.value;
    const exp=u.saltExposure?.value??1,time=now();
    const change=rt?Math.max(colorDiff(z,lastZ),colorDiff(h,lastH),colorDiff(g,lastG),
      s.distanceTo(lastSun)/1.5,Math.abs(exp-lastExp)):Infinity;
    // Demand rendering draws single frames and then rests, so there is no later
    // frame that could show a step which waits for its turn.
    if(target.frame!==lastFrame){
      still=time===lastCall;lastFrame=target.frame;lastCall=time
    }
    const last=still||target.continuous===false&&!target.remaining;
    if(!force){
      // Small steps wait for their turn and large cuts are shown at once. The last
      // remainder of a slow change is drawn when the light has come to rest.
      const rest=last||change===lastChange;
      lastChange=change;
      if(!(change>cut)&&(!last&&Math.abs(time-lastTime)<minInterval||
        !(stale||change>threshold||rest&&change>threshold*.1)))return false;
    }
    stale=false;lastTime=time;lastChange=0;count++;
    uniforms.uZenith.value.copy(z);uniforms.uHorizon.value.copy(h);uniforms.uGround.value.copy(g);
    uniforms.uSun.value.copy(s);uniforms.uEnergy.value.copy(u.saltEnergy.value);uniforms.uExposure.value=exp;
    draw();
    if(intensity!==undefined&&'environmentIntensity' in scene)scene.environmentIntensity=intensity;
    lastZ.copy(z);lastH.copy(h);lastG.copy(g);lastSun.copy(s);lastExp=exp;
    return true;
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    if(rt&&scene.environment===rt.texture)scene.environment=null;
    rt?.dispose();rt=sky=null;
    cubeTarget.dispose();geometry.dispose();material.dispose();pmrem.dispose();
  }
  const controller={
    get texture(){return rt?.texture??null},
    get disposed(){return disposed},
    /** Number of times the map was drawn. */
    get count(){return count},
    /** An own sky dome to reflect instead of Salt's sky, or null. */
    get sky(){return sky},
    set sky(object){
      if(object!=null&&!object.isObject3D)throw TypeError('Expected a sky object or null');
      sky=object??null;if(!disposed)update(true)
    },
    get paused(){return paused},
    set paused(flag){paused=!!flag},
    get sunLobe(){return uniforms.uSunLobe.value>0.5},
    set sunLobe(flag){uniforms.uSunLobe.value=flag?1:0;stale=true},
    /** Draw the map again soon, for example after an own sky has changed. */
    invalidate(){stale=true;return controller},
    update,
    dispose
  };
  update(true);
  if(typeof target.own==='function'&&options.own!==false)target.own(controller);
  return controller;
}

// One driver per stage. Leave the game's step, the render pass and the
// animation clock intact. A zero-dt calibration draw must still apply light.
export function directLighting(stage,options={}){
  if(!stage?.use||!stage.own||stage.disposed)throw TypeError('Expected an active Stage');
  if(stage.lightControl)throw Error('Stage already has a light control');
  const {light,weather,night=weather?.night,intent='natural',scheduler,
    cues,prepare,env=false,...settings}=options;
  if((weather!=null&&typeof weather.sample!=='function')||
      (prepare!=null&&typeof prepare!=='function'))throw TypeError('Bad lighting source');
  if(stage.lightScheduler&&scheduler)
    throw Error('Stage already has a light scheduler');
  const seed=directLight({intent});
  const track=cues==null||cues instanceof LightCues?cues:new LightCues(cues);
  const source=light??new Lighting();
  let control,studio,clock,remove,envRig=null,last=null,current=seed.intent,disposed=false;
  let fixedWeatherTime=null,lastFrame=-1;
  const borrowed=stage.lightScheduler;
  function dispose(){
    if(disposed)return;
    disposed=true;
    remove?.();
    try{envRig?.dispose();envRig=null}
    finally{
      try{if(clock!==borrowed)clock?.dispose()}
      finally{
        control?.dispose();
        if(light==null)source.dispose();
        last=null;
      }
    }
  }
  function apply(s,dt){
    control.beginFrame();
    const wTime=fixedWeatherTime!==null?fixedWeatherTime:s.time;
    const frame=weather?.sample(wTime,source,s.time);
    if(!weather)source.setTime(s.time);
    prepare?.(source,dt,s.time,frame);
    control.update(frame,dt);
    // A restored graphics context starts again at frame one with empty targets.
    envRig?.update(s.frame<lastFrame);
    lastFrame=s.frame;
  }
  function active(){
    if(disposed||stage.disposed||control.disposed||stage.lightControl!==control)
      throw Error('Inactive light rig');
  }
  try{
    control=new LightControl({...settings,night,light:source,stage});
    studio=control.studio.set(seed.settings);
    clock=scheduler===false?null:borrowed??scheduleLight(stage,scheduler);
    if(env&&!stage.renderer.isCanvasRenderer){
      envRig=syncThreeEnvironment(source,stage,{...(typeof env==='object'?env:{}),own:false});
    }
    remove=stage.use(apply);
    const rig={
      light:source,control,studio,scheduler:clock,cues:track,
      get environment(){return envRig},
      get weatherTime(){return fixedWeatherTime},
      get disposed(){return disposed},
      get intent(){return current},
      get weight(){return disposed?0:(clock?.weight??1)},
      setWeatherTime(seconds){
        active();
        if(seconds===null||seconds===undefined){fixedWeatherTime=null;return rig}
        if(!Number.isFinite(seconds))throw RangeError('Expected finite weather seconds or null');
        fixedWeatherTime=seconds;
        if(weather){
          const frame=weather.sample(seconds,source,stage.time);
          control.update(frame,0);
          envRig?.update();
        }
        return rig;
      },
      transition(target,seconds=0){
        active();
        const plan=typeof target==='string'?directLight({intent:target,scene:control.report()}):null;
        studio.transition(plan?.settings??target,seconds);
        if(plan)current=plan.intent;
        return rig;
      },
      cue(seconds){
        active();
        if(!track?.length)throw Error('No light cues configured. Pass cues: [...] to directLighting(), or use rig.setWeatherTime(sec) to scrub WeatherCycle time directly.');
        track.apply(studio,seconds);
        return rig;
      },
      calibrate(opts={}){
        active();
        last=directScene(stage,{...opts,intent:opts.intent??current});
        current=last.intent;
        return last;
      },
      report(){
        active();
        return {intent:current,light:control.report(),budget:clock?.report()??null,calibration:last};
      },
      dispose
    };
    return stage.own(rig);
  }catch(err){
    dispose();
    throw err;
  }
}
